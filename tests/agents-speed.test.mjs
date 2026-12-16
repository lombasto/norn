// agents-speed S1 (RM-b-82): GET /api/agents (the Runs page) - the first call after a start under 300 ms. Live on 6 Dec: 105 KB, 1.18 s
// for the first call after a restart against 166 ms warm. That first call tailed every transcript of the 2 h window whole (a JSON.parse
// per line), built the closure context (branchesView's keys: a realpath per worktree path of every run, viewKeysA) and the lanes' rows. The refresher
// now builds them once per project at boot (routes/runs.mjs warmA); a GET still builds its answer from the records and the files.
// The fixture is the live shape at scale, SYNTHETIC: 28 lanes with a worktree each and a branches.json naming them, 24 worker runs ended
// in the last 2 h and 4 running, each with a Claude transcript of 80 turns (a 2 KB tool result each), 1,500 older ended runs on 200 old
// worktree paths that are gone.
// reads: engine/dash/routes/runs.mjs, engine/dash/routes/lanes.mjs, engine/lib/agents.mjs, engine/lib/branches.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { branchesFile } from '../engine/lib/branches.mjs';

const U = '/api/agents?project=kestrel', B = BUDGETS.routes['/api/agents'], TURNS = 80;
const iso = t => new Date(t).toISOString(), words = (n, w) => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
const until = async (ok, ms) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
const sid = i => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`;
/** one assistant turn: its usage gives the run its context (input + cache read + cache creation) */
const said = (t, k, ctx) => JSON.stringify({ type: 'assistant', timestamp: iso(t), requestId: `req${k}`, message: { id: `msg${k}`, model: 'claude-opus-5-5', role: 'assistant',
  usage: { input_tokens: 10, cache_read_input_tokens: ctx - 60, cache_creation_input_tokens: 50, output_tokens: 200 }, content: [{ type: 'text', text: words(40, 'w') }, { type: 'tool_use', id: `t${k}`, name: 'Bash', input: { command: 'ls' } }] } }) + '\n';
const turnCtx = (i, k) => 20000 + i * 1000 + k * 100;
function transcript(file, i, t0) {
  let s = '';
  for (let k = 0; k < TURNS; k++) s += JSON.stringify({ type: 'user', timestamp: iso(t0 + k * 1000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${k}`, content: 'x'.repeat(2048) }] } }) + '\n' + said(t0 + k * 1000 + 500, k, turnCtx(i, k));
  fs.writeFileSync(file, s);
}
/** the live shape (above); -> { files: the transcripts, wins: the window's run ids, ctx: run id -> its context, wt: lane i's worktree } */
function shape(f, L = 28, RUNNING = 4, OLD = 1500) {
  const S = f.pa.state, wt = i => path.join(f.root, 'wt', `l${i}`).split(path.sep).join('/'), dir = path.join(f.root, 'claude-projects', 'C--fx-wt'), H = 'b'.repeat(40);
  for (let i = 0; i < L; i++) { fs.mkdirSync(wt(i), { recursive: true }); record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: `l${i}`, worktree: wt(i) } }, { views: false }); }
  const runsF = path.join(S, 'runs.jsonl'), seq0 = Math.max(...fs.readFileSync(runsF, 'utf8').trim().split('\n').map(l => JSON.parse(l).seq)), evs = [], files = [], wins = [], ctx = {};
  const now = Date.now(), t0 = now - OLD * 180000 - 3 * 3600e3;
  for (let i = 0; i < OLD; i++) { const id = `RUN-${100 + i}`, t = t0 + i * 180000;   // older than the window: no transcript read, but keyed by branchesView
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane: `old${i % 200}`, stage: 'S1', worktree: path.join(f.root, 'wt', `old${i % 200}`).split(path.sep).join('/') } });
    evs.push({ ts: iso(t + 150000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: 'done', why: 'done' } }); }
  for (let i = 0; i < L; i++) {
    const id = `RUN-${3000 + i}`, run = i >= L - RUNNING, t = now - 110 * 60000 + i * 150000, file = path.join(dir, `${sid(i)}.jsonl`), brief = path.join(f.root, `brief-${i}.md`);
    fs.writeFileSync(brief, `# l${i} S1\n## Done\n1. one\n2. two\n`); fs.writeFileSync(path.join(wt(i), 'NOTES.md'), '## S1\n- [x] 1. one\n');
    transcript(file, i, t + 1000); files.push(file); wins.push(id); ctx[id] = turnCtx(i, TURNS - 1);
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane: `l${i}`, stage: 'S1', model: 'claude-opus-5-5', effort: 'high',
      worktree: wt(i), brief, notes: path.join(wt(i), 'NOTES.md'), session_id: sid(i), dwarf: 'harvald-marblekeg' } });
    if (run) fs.writeFileSync(path.join(S, 'hb', `${id}.hb`), '{}');
    else evs.push({ ts: iso(t + 100000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: 'done', why: `done l${i}` } });
  }
  evs.sort((a, b) => a.ts.localeCompare(b.ts));
  fs.appendFileSync(runsF, evs.map((e, i) => JSON.stringify({ v: 1, seq: seq0 + 1 + i, ...e }) + '\n').join(''));
  const ref = i => ({ name: `norn/l${i}`, local: { sha: H, last: now - 3600e3 }, remote: null, ahead: 1, behind: 2, merged: false, how: null });
  fs.writeFileSync(branchesFile(S), JSON.stringify({ at: iso(now), main: 'main', refs: Array.from({ length: L }, (_, i) => ref(i)),
    worktrees: Array.from({ length: L }, (_, i) => ({ path: wt(i), branch: `norn/l${i}`, dirty: 0, missing: false, primary: false, head: H })), prs: [], runs: {} }));
  return { files, wins, ctx, L, dir };
}
/** what a request does that the boot should have done: a realpath of a worktree path keying branchesView's paths (the closure context; on
 *  fs.promises at viewKeysA since dash-process P5, no longer sync inside branchesView), a transcript opened (a tail) */
function counters(dir) {
  const orig = { rp: fs.promises.realpath, open: fs.promises.open, rf: fs.promises.readFile }, c = { keyed: 0, opened: new Set(), mine: p => String(p).startsWith(dir) && String(p).endsWith('.jsonl') };
  fs.promises.realpath = function (p, ...a) { if (String(p).split('\\').join('/').includes('/wt/') && /at viewKeysA /.test(new Error().stack)) c.keyed++; return orig.rp.call(this, p, ...a); };
  fs.promises.open = function (p, ...a) { if (c.mine(p)) c.opened.add(String(p)); return orig.open.call(this, p, ...a); };
  fs.promises.readFile = function (p, ...a) { if (c.mine(p)) c.opened.add(String(p)); return orig.rf.call(this, p, ...a); };
  c.reset = () => { c.keyed = 0; c.opened.clear(); };
  c.off = () => Object.assign(fs.promises, { realpath: orig.rp, open: orig.open, readFile: orig.rf });
  return c;
}
/** a dashboard on the shape, restarted (a start, as `norn dash restart`), once its boot build tailed every transcript and built the closure context */
async function started(t, L) {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), c = counters(path.join(f.root, 'claude-projects'));
  try {
    const ex = shape(f, L); c.reset(); await f.restart();
    const ok = await until(() => c.keyed >= ex.L && ex.files.every(x => c.opened.has(x)), 20000);
    assert.ok(ok, `the boot built the Runs answer: ${c.keyed} worktree realpaths at viewKeysA, ${ex.files.filter(x => c.opened.has(x)).length}/${ex.files.length} transcripts tailed`);
    await new Promise(r => setTimeout(r, 300));   // its last steps after the closure context (the lane states, the nodes)
    c.reset(); return { f, c, ex };
  } catch (e) { c.off(); await f.done(); throw e; }
}

// the Runs page's fields (taken on main before S1 with this shape): the answer's, a running worker run's, an ended one's; runs-size S1:
// + dwarves (a node names its dwarf by id, the answer each dwarf once); runs-size S2b: an ended row carries what the closed row paints
// (ENDED) - its Facts keys, speed and the rest are GET /api/run's; a running row stays whole; runs-size S2c: + lane_cards (each lane's card
// once), no node carries lane_card
const TOP = 'at,counts,dwarves,lane_cards,queue,tree,window';
// Audit finding 27: report the run's resolved harness, or 'unknown' when its records cannot identify it.
const NODE = 'acts,agent,budget_min,burn30,cacheR,children,critique,ctx,ctx_hard,ctx_limit,ctx_peak,ctx_role,dod,dod_ready,dwarf,effort,ended,executor,handoff,harness,id,kind,kind_word,lane,model,outcome,priority,progress,project,ran_min,speed,stage,started,state,stop,tokens,tokens_src';
const ENDED = 'acts,agent,children,closure,dod,dod_ready,dwarf,effort,ended,executor,handoff,id,kind,kind_word,lane,model,outcome,priority,progress,project,stage,started,state,stop', LIVE = [...NODE.split(','), 'pause'].sort().join(',');
const keys = x => Object.keys(x).sort().join(',');

test('the first GET /api/agents after a start: the boot built it - no transcript read, no closure context, no process start, no sync log read; inside the time and the KB', { timeout: 180000 }, async t => {
  const { f, c, ex } = await started(t);
  try {
    const t0 = performance.now(), r = await fetch(f.url + U), text = await r.text(), ms = performance.now() - t0;
    assert.equal(r.status, 200, text.slice(0, 300));
    assert.equal(c.keyed, 0, `the first call built the closure context (${c.keyed} worktree realpaths at viewKeysA)`);
    assert.deepEqual([...c.opened], [], 'the first call read a transcript the boot had tailed (none grew)');
    const d = JSON.parse(text), byId = new Map(d.tree.map(n => [n.id, n]));
    // a running row's context and an ended row's counts are its transcript's (an ended row's context is GET /api/run's: runs-size S2b)
    assert.deepEqual(ex.wins.filter(id => { const n = byId.get(id); return n?.state === 'running' ? n.ctx !== ex.ctx[id] : n?.acts?.tools !== TURNS; }), [], 'every run of the window with its context or its counts from its transcript');
    const kb = Buffer.byteLength(text) / 1024;
    assert.ok(kb <= B.kb, `${kb.toFixed(0)} KB > the budget's ${B.kb} KB`);
    const cs = (await f.get('/api/speed')).data.census?.['/api/agents'] ?? {};   // a route with nothing to name has no census row
    assert.deepEqual(cs.starts ?? [], [], 'no process start in the request');
    assert.deepEqual((cs.log_reads ?? []).filter(x => /^sync /.test(x.path ?? x)), [], 'no sync log read in the request');
    const warm = []; for (let i = 0; i < 6; i++) { const w0 = performance.now(); await (await fetch(f.url + U)).arrayBuffer(); warm.push(performance.now() - w0); }
    warm.sort((a, b) => a - b);
    t.diagnostic(`first call after the boot build: ${Math.round(ms)} ms, ${kb.toFixed(0)} KB; warm ${warm.map(Math.round).join(' ')} ms`);
    // the target is 300 ms for the first call and the p95 (200 ms) warm on the owner's machine; a CI runner is several times slower: 3x
    // the first, 4x the warm median as the bounds (NOTES has the local numbers)
    assert.ok(ms <= 900, `first call ${Math.round(ms)} ms`);
    assert.ok(warm[3] <= B.p95_ms * 4, `warm median ${warm[3].toFixed(0)} ms (all: ${warm.map(Math.round).join(' ')})`);
  } finally { c.off(); await f.done(); }
});

test('the Runs page\'s fields are the ones it had: the first answer after the boot build is the steady one', { timeout: 180000 }, async t => {
  const { f, c, ex } = await started(t, 12);
  try {
    const a = (await f.get(U)).data, b = (await f.get(U)).data, run = id => a.tree.find(n => n.id === id);
    assert.equal(keys(a), TOP, 'the answer\'s fields');
    const ended = run(ex.wins[0]), live = run(ex.wins.at(-1));
    assert.equal(keys(ended), ENDED, 'an ended worker run\'s fields'); assert.equal(keys(live), LIVE, 'a running one\'s fields');
    assert.equal(live.state, 'running'); assert.equal(ended.state, 'exited');
    assert.deepEqual(ended.acts, { tools: TURNS, words: TURNS * 40, commits: 0 }, 'the counts from the whole transcript');
    // what each node shows from its records and its transcript (the minutes, the pace, the rolling speed and the ages move with the clock)
    const shown = d => d.tree.map(n => ({ id: n.id, keys: keys(n), state: n.state, outcome: n.outcome, lane: n.lane, stage: n.stage, model: n.model, effort: n.effort, ctx: n.ctx, ctx_peak: n.ctx_peak, cacheR: n.cacheR, acts: n.acts, tokens: n.tokens, closure: n.closure?.state ?? null, card: !!d.lane_cards?.[n.project]?.[n.lane] }));
    assert.deepEqual(shown(a), shown(b), 'a second answer shows the same');
  } finally { c.off(); await f.done(); }
});

test('no answer is stale after a write: a transcript\'s new turn, a run\'s end and a new run are in the next GET', { timeout: 180000 }, async t => {
  const { f, c, ex } = await started(t, 12);
  try {
    const live = ex.wins.slice(-4), S = f.pa.state;
    assert.equal((await f.get(U)).data.tree.find(n => n.id === live[0]).ctx, ex.ctx[live[0]]);
    fs.appendFileSync(path.join(ex.dir, `${sid(8)}.jsonl`), said(Date.now(), 999, 77777));   // live[0] is lane 8's run
    record(S, { kind: 'run', ev: 'end', id: live[1], by: 'launcher', data: { exit: 0, outcome: 'done', why: 'finished' } }, { views: false });
    const fresh = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'l0', stage: 'S2' } }, { views: false }).id;
    const d = (await f.get(U)).data, n = id => d.tree.find(x => x.id === id);
    assert.equal(n(live[0]).ctx, 77777, 'the transcript\'s new turn');
    assert.equal(n(live[1]).state, 'exited'); assert.equal(n(live[1]).outcome, 'done');
    assert.equal(n(fresh)?.state, 'running', 'the new run');
  } finally { c.off(); await f.done(); }
});
