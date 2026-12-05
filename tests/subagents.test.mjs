// subfeed SUB1 (RM-b-97): engine/lib/subagents.mjs - a run's subagents read as part of the run (their meta facts, the folds of their
// own transcripts, the run's speed with their requests counted once) - and agents.mjs's subagent facts (foreground, the launch call,
// ended with its run). Temp dirs only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { subagents, subState } from '../engine/lib/agents.mjs';
import { subListA, subOneA, subWorkA, subRows, teamFold, teamSpeedA } from '../engine/lib/subagents.mjs';
import { speedInit, onSpeed, speedOf } from '../engine/lib/speed.mjs';
import { runProgress, workInit, onWork } from '../engine/lib/progress.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const T0 = Date.parse('2026-12-05T05:00:00Z'), at = s => new Date(T0 + s * 1000).toISOString();
const line = j => JSON.stringify(j) + '\n';
const asst = (s, id, out, content, extra = {}) => ({ type: 'assistant', timestamp: at(s), requestId: `rq-${id}`, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: out }, content }, ...extra });
const user = (s, content) => ({ type: 'user', timestamp: at(s), message: { role: 'user', content } });
const use = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
const res = (id, text = 'ok') => ({ type: 'tool_result', tool_use_id: id, content: text });
// a session: the main transcript launches a foreground subagent (toolu_A, still open) and a background one (toolu_B: its launch
// result came at once); `fg` works now (a request of 600 tokens over 20 s, an edit, an open test call), `bg` finished earlier
function session() {
  const root = mkTmp('subagents-'), main = path.join(root, 'sess.jsonl'), dir = path.join(root, 'sess', 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(main, line(user(0, 'the brief')) + line(asst(10, 'm1', 50, [use('toolu_B', 'Agent', { run_in_background: true })])) + line(user(11, [res('toolu_B', 'Async agent launched successfully.')]))
    + line(asst(20, 'm2', 40, [use('toolu_A', 'Agent', { run_in_background: false })])));
  fs.writeFileSync(path.join(dir, 'agent-fg.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'map the feed', toolUseId: 'toolu_A', requestShape: 'foreground' }));
  fs.writeFileSync(path.join(dir, 'agent-fg.jsonl'), line({ ...user(21, 'map it'), isSidechain: true, agentId: 'fg' })
    + line(asst(41, 's1', 600, [use('toolu_E', 'Edit', { file_path: '/wt/engine/dash/feed.mjs' })], { isSidechain: true })) + line(user(42, [res('toolu_E')]))
    + line(asst(50, 's2', 100, [use('toolu_T', 'Bash', { command: 'node --test tests/feed.test.mjs' })], { isSidechain: true })));
  fs.writeFileSync(path.join(dir, 'agent-bg.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'find the readers', toolUseId: 'toolu_B', requestShape: 'background', finished: true }));
  fs.writeFileSync(path.join(dir, 'agent-bg.jsonl'), line({ ...user(11, 'find them'), isSidechain: true, agentId: 'bg' }) + line(asst(15, 'b1', 200, [{ type: 'text', text: 'found' }], { isSidechain: true })));
  return { root, main, dir };
}
const RUN = { id: 'RUN-1', kind: 'run', state: 'running', created: at(-60), history: [], data: { kind: 'worker', lane: 'gen', stage: 'S1' } };

test('subListA / subOneA / subRows: the meta facts of each subagent, its file and last write; an id is matched against the listing only', async () => {
  const { main, dir } = session(), list = await subListA(main);
  assert.deepEqual(list.map(s => [s.id, s.agentType, s.description, s.foreground, s.tool_use_id, s.finished]),
    [['bg', 'Explore', 'find the readers', false, 'toolu_B', true], ['fg', 'general-purpose', 'map the feed', true, 'toolu_A', false]]);
  assert.equal(list[1].file, path.join(dir, 'agent-fg.jsonl'));
  assert.ok(Number.isFinite(list[1].mtime));
  assert.equal((await subOneA(main, 'fg')).file, path.join(dir, 'agent-fg.jsonl'));
  for (const bad of ['nope', '../sess', 'fg.jsonl', '']) assert.equal(await subOneA(main, bad), null, bad);
  assert.deepEqual(subRows(list, true).map(s => [s.id, s.name, s.description, s.state]), [['bg', 'Explore', 'find the readers', 'finished'], ['fg', 'general-purpose', 'map the feed', 'running']]);
  assert.equal(subRows(list, true)[1].last, new Date(list[1].mtime).toISOString());
  assert.equal(subRows(list, false)[1].state, 'ended', 'nothing runs under an ended run');
  assert.deepEqual(await subListA(path.join(dir, 'no-such.jsonl')), [], 'a transcript with no subagents folder');
  // a meta file caught half written: the subagent is listed, unfinished
  fs.writeFileSync(path.join(dir, 'agent-fg.meta.json'), '{"agentType":"gen');
  assert.deepEqual((await subListA(main)).map(s => [s.id, s.agentType, s.finished]), [['bg', 'Explore', true], ['fg', null, false]]);
});

test('agents.mjs subagents(): foreground, the launch call and the state of each child; an ended run has no running child', () => {
  const { main } = session(), kids = subagents(main, new Map(), { now: T0 + 60000 });
  assert.deepEqual(kids.map(k => [k.id, k.kind, k.foreground, k.tool_use_id, k.state]), [['bg', 'subagent', false, 'toolu_B', 'finished'], ['fg', 'subagent', true, 'toolu_A', 'running']]);
  assert.equal(kids[1].last, at(50));
  assert.deepEqual(subagents(main, new Map(), { now: T0 + 60000, live: false }).map(k => k.state), ['finished', 'ended']);
  assert.deepEqual([subState(true, false), subState(false, true), subState(false, false)], ['finished', 'running', 'ended']);
});

test('subWorkA: each subagent with the fold of its own transcript - runProgress reads the run as delegating, its subagent\'s edit and test as its own', async () => {
  const { main } = session(), cache = new Map(), subs = await subWorkA(main, cache);
  const fg = subs.find(s => s.id === 'fg');
  assert.deepEqual([fg.first, fg.last], [at(21), at(50)]);
  assert.deepEqual(fg.work.calls.map(c => [c.kind, c.files[0]]), [['edit', '/wt/engine/dash/feed.mjs']]);
  assert.deepEqual(Object.keys(fg.work.open), ['toolu_T']);
  const work = workInit(); for (const l of fs.readFileSync(main, 'utf8').split('\n').filter(Boolean)) onWork(work, JSON.parse(l));
  // 45 min on: the main transcript is silent since its Agent call; the subagent's test still runs
  const now = T0 + 45 * 60000, g = runProgress(RUN, { work, subs, now });
  assert.equal(g.pace.state, 'delegating');
  assert.equal(g.pace.label, 'delegating (1 subagent)');
  assert.deepEqual(g.subagents, { live: 1, waiting: 1, last: at(50) });
  assert.match(g.pace.words, /^delegating \(1 subagent\) · running a test for 44 min \(feed\.test\.mjs\)/);
  assert.equal(runProgress(RUN, { work, now }).pace.state, 'stalled', 'the main transcript alone read stalled');
  // the tail cache: a second read parses only what was appended
  fs.appendFileSync(fg.file, line(user(70, [res('toolu_T', '# pass 3\n# fail 0')])));
  const again = (await subWorkA(main, cache)).find(s => s.id === 'fg');
  assert.equal(again.work, fg.work, 'the same fold, advanced');
  assert.deepEqual(again.work.calls.map(c => c.kind), ['edit', 'test']);
});

test('teamFold / teamSpeedA: the run\'s speed counts its subagents\' requests and tool time, each request once', async () => {
  const { main, dir } = session(), cache = new Map(), now = T0 + 60000, w = { from: Date.parse(RUN.created), to: now };
  const fold = f => { const c = speedInit(); for (const l of fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)) onSpeed(c, JSON.parse(l)); return c; };
  const m = fold(main), fg = fold(path.join(dir, 'agent-fg.jsonl')), bg = fold(path.join(dir, 'agent-bg.jsonl'));
  const alone = speedOf(m, w), team = speedOf(teamFold([m, fg, bg]), w);
  assert.equal(alone.out, 50 + 40, 'the main transcript alone: its own two requests');
  assert.equal(team.out, 50 + 40 + 600 + 100 + 200, 'with its subagents: every request of the session');
  assert.equal(team.requests, 5);
  // no double count: a request that sits in two files (the same message id + request id) is one request
  assert.equal(speedOf(teamFold([m, fg, bg, fg, m]), w).out, team.out);
  assert.equal(speedOf(teamFold([m, fg, bg, fg, m]), w).requests, 5);
  // the wall split: the subagent's model and tool time inside the main's open Agent call is the run's, counted once (never past 100 %)
  assert.ok(team.model_ms > alone.model_ms);
  assert.ok(team.model_ms + team.tool_ms + team.test_ms + team.idle_ms <= team.wall_ms + 1);
  assert.equal(team.test_ms, 10000, 'the subagent\'s open test call (50 s to now) is test time of the run');
  const s = await teamSpeedA({ ...RUN, data: { ...RUN.data, transcript: main } }, { cache, now });
  assert.deepEqual([s.out, s.requests, s.tok_s], [team.out, team.requests, team.tok_s]);
  assert.equal(s.last10.out, team.out, 'a live run: its last 10 min too');
  assert.equal(await teamSpeedA({ ...RUN, data: { ...RUN.data, transcript: path.join(dir, 'gone.jsonl') } }, { cache, now }), null, 'no transcript: no speed');
});
