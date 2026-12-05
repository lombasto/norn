// subfeed SUB1 (RM-b-97) on the dashboard: a run that waits on a foreground subagent. Its Runs node and its lane's row read
// "delegating (1 subagent)" (never stalled / idle) and carry a speed that counts the subagent's requests; its node lists the subagent;
// GET /api/feed?...&sub=<id> is the subagent's live feed through the main runner's own feed code, every head lists the run's
// subagents, and the feed ends when the subagent does. Sandbox only: the shared dash fixture (temp dirs), no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const DASH = { feedPollMs: 40, feedLingerMs: 150 };
const BRIEF = '# task gen S1 - relief maps\n## Checklist\n1. **Relief shading**: shade the relief\n2. **Contour labels**: label the contours\nTime budget 60 min\n';
const line = j => JSON.stringify(j) + '\n';
const settle = ms => new Promise(r => setTimeout(r, ms));
// a tiny EventSource (tests/feed-sse.test.mjs has the full one): the parsed events of the stream
function sse(url) {
  const c = { events: [], status: null, closed: false };
  let buf = '';
  const req = http.get(url, res => {
    c.status = res.statusCode; res.setEncoding('utf8');
    res.on('data', s => {
      buf += s;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const ev = { event: 'message', data: '' };
        for (const l of buf.slice(0, i).split('\n')) { const m = l.match(/^(\w+): ?(.*)$/); if (!m) continue; if (m[1] === 'data') ev.data += m[2]; else ev[m[1]] = m[2]; }
        buf = buf.slice(i + 2);
        if (ev.data) { ev.json = JSON.parse(ev.data); c.events.push(ev); }
      }
    });
    res.on('end', () => { c.closed = true; });
  });
  req.on('error', () => { c.closed = true; });
  c.close = () => req.destroy();
  c.wait = async (pred, ms = 5000) => { const t = performance.now(); while (!pred(c)) { if (performance.now() - t > ms) throw new Error('timeout: ' + JSON.stringify(c.events.map(e => [e.event, e.json?.summary ?? e.json?.state]))); await settle(15); } return c; };
  return c;
}
const heads = c => c.events.filter(e => e.event === 'head').map(e => e.json);
const evs = c => c.events.filter(e => e.event === 'ev').map(e => e.json);

// lane gen: a running Claude worker whose main transcript holds one open Agent call (no result: it waits), and the subagent's own
// transcript beside it as Claude Code writes it (<sid>/subagents/agent-<id>.jsonl + .meta.json): one model request and one open Read
async function delegatingRun(f) {
  const S = f.pa.state, brief = path.join(S, 'briefs', 'task-gen-S1-brief.md'), main = path.join(f.root, 'tx', 'sess-1.jsonl'), subs = path.join(f.root, 'tx', 'sess-1', 'subagents');
  fs.mkdirSync(path.dirname(brief), { recursive: true }); fs.mkdirSync(subs, { recursive: true }); fs.writeFileSync(brief, BRIEF);
  const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S1', brief, transcript: main, budget_min: 60 } }).id;
  await settle(120);   // the transcript's lines fall after the run's start and before the first GET
  const t0 = Date.now() - 100, at = ms => new Date(t0 + ms).toISOString();
  fs.writeFileSync(main, line({ type: 'assistant', timestamp: at(0), requestId: 'rq1', message: { id: 'm1', model: 'claude-fable-5-2', usage: { input_tokens: 10, output_tokens: 5 },
    content: [{ type: 'tool_use', id: 'toolu_A', name: 'Agent', input: { description: 'map the feed', subagent_type: 'general-purpose', run_in_background: false, prompt: 'map it' } }] } }));
  const sub = path.join(subs, 'agent-a1b2.jsonl'), meta = path.join(subs, 'agent-a1b2.meta.json');
  fs.writeFileSync(meta, JSON.stringify({ agentType: 'general-purpose', description: 'map the feed', toolUseId: 'toolu_A', requestShape: 'foreground' }));
  fs.writeFileSync(sub, line({ type: 'user', isSidechain: true, agentId: 'a1b2', timestamp: at(10), message: { role: 'user', content: 'map it' } })
    + line({ type: 'assistant', isSidechain: true, agentId: 'a1b2', timestamp: at(60), requestId: 'rq2', message: { id: 'm2', model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: 400 },
      content: [{ type: 'text', text: 'reading the feed code' }, { type: 'tool_use', id: 'toolu_S1', name: 'Read', input: { file_path: '/x/feed.mjs' } }] } }));
  return { id, main, sub, meta, at };
}

test('a run waiting on a foreground subagent: its Runs node and its Lanes row read delegating, its speed counts the subagent, the node lists it', { timeout: 120000 }, async () => {
  const f = await fixture({ dash: DASH });
  try {
    const { id } = await delegatingRun(f);
    const node = (await f.get('/api/agents?project=kestrel')).data.tree.find(n => n.id === id);
    assert.equal(node.progress.pace.state, 'delegating');
    assert.equal(node.progress.pace.label, 'delegating (1 subagent)');
    assert.match(node.progress.line, /delegating \(1 subagent\)$/);
    assert.deepEqual([node.progress.subagents.live, node.progress.subagents.waiting], [1, 1]);
    // the main transcript alone holds no finished request (its one call is open): the speed is the subagent's 400 tokens
    assert.ok(node.speed, 'a delegating run has a speed');
    assert.ok(node.speed.tok_s > 0, 'its tok/s counts the subagent\'s request');
    assert.match(node.speed.line, /^tok\/s \d+/);
    const [kid] = node.children;
    assert.deepEqual([kid.kind, kid.agentType, kid.description, kid.foreground, kid.tool_use_id, kid.state], ['subagent', 'general-purpose', 'map the feed', true, 'toolu_A', 'running']);
    assert.ok(kid.last, 'its last activity');
    const gen = (await f.get('/api/lanes?project=kestrel')).data.lanes.find(l => l.name === 'gen');
    assert.equal(gen.run, id);
    assert.equal(gen.progress.pace.label, 'delegating (1 subagent)');
    assert.equal(gen.progress.subagents.live, 1, 'the Lanes row: the live subagent count');
  } finally { await f.done(); }
});

test('GET /api/feed &sub=: the subagent\'s live feed by the main runner\'s feed code; each head lists the subagents; it ends with the subagent', { timeout: 120000 }, async () => {
  const f = await fixture({ dash: DASH });
  try {
    const { id, sub, meta, at } = await delegatingRun(f), url = `${f.url}/api/feed?project=kestrel&run=${id}`;
    // the main runner's feed: its own Agent call, and the run's subagents on its head
    const m = sse(url);
    await m.wait(x => heads(x).length && evs(x).some(e => e.kind === 'tool' && e.name === 'Agent'));
    assert.equal(heads(m)[0].sub, null);
    assert.deepEqual(heads(m)[0].subagents.map(s => [s.id, s.name, s.description, s.state]), [['a1b2', 'general-purpose', 'map the feed', 'running']]);
    assert.ok(Number.isFinite(Date.parse(heads(m)[0].subagents[0].last)), 'the subagent\'s last activity');
    assert.ok(!evs(m).some(e => e.name === 'Read'), 'the subagent\'s calls are not in the main feed');
    // the subagent's feed: the same events of the same kinds, from its own transcript, live
    const s = sse(`${url}&sub=a1b2&full=1`);
    await s.wait(x => heads(x).length && evs(x).some(e => e.kind === 'tool' && e.name === 'Read'));
    assert.equal(s.status, 200);
    assert.ok(evs(s).some(e => e.kind === 'text' && /reading the feed code/.test(e.summary)));
    assert.ok(!evs(s).some(e => e.name === 'Agent'), 'the main runner\'s call is not in the subagent\'s feed');
    assert.deepEqual([heads(s)[0].run, heads(s)[0].sub, heads(s)[0].state], [id, 'a1b2', 'running']);
    fs.appendFileSync(sub, line({ type: 'assistant', isSidechain: true, agentId: 'a1b2', timestamp: at(200), requestId: 'rq3', message: { id: 'm3', model: 'claude-opus-5-5', usage: { input_tokens: 120, output_tokens: 30 },
      content: [{ type: 'tool_use', id: 'toolu_S2', name: 'Grep', input: { pattern: 'feed' } }] } }));
    await s.wait(x => evs(x).some(e => e.name === 'Grep'));
    // the subagent ends (Claude Code sets finished in its meta): its feed ends, the run's own stays open and its head says finished
    fs.writeFileSync(meta, JSON.stringify({ agentType: 'general-purpose', description: 'map the feed', toolUseId: 'toolu_A', requestShape: 'foreground', finished: true }));
    await s.wait(x => x.events.some(e => e.event === 'end'));
    await m.wait(x => heads(x).at(-1).subagents[0].state === 'finished');
    assert.ok(!m.events.some(e => e.event === 'end'), 'the run still runs: its feed stays');
    m.close(); s.close();
    // an id the folder does not list is no feed (never a path)
    for (const bad of ['nope', '..%2F..%2Fsess-1']) { const r = await f.get(`/api/feed?project=kestrel&run=${id}&sub=${bad}`); assert.equal(r.status, 404, bad); }
  } finally { await f.done(); }
});
