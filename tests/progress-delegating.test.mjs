// A run that waits on its foreground subagents reads "delegating (n subagents)", not stalled, and a subagent's commit / edit / test
// counts as the run's own move (engine/lib/progress.mjs runProgress subs). Hand-made transcripts, pure: no fs, a fixed clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { workInit, onWork, runProgress } from '../engine/lib/progress.mjs';

const NOW = Date.parse('2026-12-04T12:00:00Z'), T = m => new Date(NOW - m * 60000).toISOString();
const use = (m, id, name, input = {}) => ({ type: 'assistant', timestamp: T(m), message: { content: [{ type: 'tool_use', id, name, input }] } });
const res = (m, id, content = 'ok') => ({ type: 'user', timestamp: T(m), message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
const fold = (...recs) => { const w = workInit(); for (const r of recs) onWork(w, r); return w; };
const edit = (m, id = 'e' + m) => [use(m + 1, id, 'Edit', { file_path: 'engine/lib/x.mjs' }), res(m, id)];
const run = (age = 45, o = {}) => ({ id: 'RUN-1', kind: 'run', state: 'running', created: T(age), updated: T(age), history: [], data: { lane: 'l', stage: 'S1', kind: 'worker' }, ...o });
const sub = (work, o = {}) => ({ id: 'a1', foreground: true, finished: false, tool_use_id: 'tu1', first: work.first, last: work.last, work, ...o });
const prog = (r, work, subs) => runProgress(r, { runs: { [r.id]: r }, work, subs, now: NOW });

test('a run waiting on one foreground subagent reads delegating, not stalled', () => {
  const p = prog(run(), fold(use(40, 'tu1', 'Agent', { prompt: 'x' })), [sub(fold(...edit(2)))]);
  assert.equal(p.pace.state, 'delegating');
  assert.equal(p.pace.label, 'delegating (1 subagent)');
  assert.equal(p.pace.subagents, 1);
  assert.equal(p.pace.still_min, null);
  assert.match(p.pace.words, /^delegating \(1 subagent\)/);
  assert.equal(p.line, 'no numbered items in the brief, delegating (1 subagent)');
  assert.equal(p.now, null);
  assert.equal(p.subagents.live, 1); assert.equal(p.subagents.waiting, 1);
});

test('two open Agent calls and two subagents: delegating (2 subagents)', () => {
  const main = fold(use(40, 'tu1', 'Agent'), use(39, 'tu2', 'Task'));
  const p = prog(run(), main, [sub(fold(...edit(2))), sub(fold(...edit(3, 'e9')), { id: 'a2', tool_use_id: 'tu2' })]);
  assert.equal(p.pace.label, 'delegating (2 subagents)');
  assert.match(p.line, /delegating \(2 subagents\)$/);
  assert.deepEqual([p.subagents.live, p.subagents.waiting], [2, 2]);
});

test('a finished subagent: not delegating, its edit is the run\'s move (5 min ago: not stalled; 50 min ago: stalled)', () => {
  const main = fold(use(40, 'tu1', 'Agent'), res(1, 'tu1'));
  const p = prog(run(), main, [sub(fold(...edit(5)), { finished: true })]);
  assert.notEqual(p.pace.state, 'stalled'); assert.notEqual(p.pace.state, 'delegating');
  assert.equal(p.pace.label, p.pace.state);
  const q = prog(run(120), fold(use(101, 'tu1', 'Agent'), res(1, 'tu1')), [sub(fold(use(100, 'r1', 'Read'), res(99, 'r1'), ...edit(50)), { finished: true })]);
  assert.equal(q.pace.state, 'stalled');
  assert.equal(q.pace.still_min, 50);
});

test('a background subagent with a recent edit: live, not waited on, not stalled', () => {
  const main = fold(use(40, 'tu1', 'Agent', { run_in_background: true }), res(39, 'tu1', 'Async agent launched'));
  const p = prog(run(), main, [sub(fold(...edit(2)), { foreground: false })]);
  assert.notEqual(p.pace.state, 'delegating'); assert.notEqual(p.pace.state, 'stalled');
  assert.deepEqual([p.subagents.live, p.subagents.waiting], [1, 0]);
});

test('an unfinished subagent that started before the run (an earlier session\'s) is never counted', () => {
  const p = prog(run(), fold(use(40, 'tu1', 'Agent')), [sub(fold(use(50, 'r1', 'Read'), res(49, 'r1'), ...edit(2)))]);
  assert.equal(p.pace.state, 'stalled');
  assert.equal(p.subagents.live, 0);
});

test('a delegating run whose subagent runs a test says so', () => {
  const p = prog(run(), fold(use(40, 'tu1', 'Agent')), [sub(fold(use(3, 'b1', 'Bash', { command: 'node --test tests/x.test.mjs' })))]);
  assert.equal(p.pace.state, 'delegating');
  assert.match(p.pace.words, /running a test/);
});

test('a delegating run whose subagents went quiet: still delegating, "no subagent output for 40 min"', () => {
  const p = prog(run(), fold(use(42, 'tu1', 'Agent')), [sub(fold(...edit(40)))]);
  assert.equal(p.pace.state, 'delegating');
  assert.match(p.pace.words, /no subagent output for 40 min/);
});

test('an ended run has no live or waiting subagents', () => {
  const r = run(45, { state: 'exited', updated: T(5), history: [{ ev: 'end', ts: T(5) }], end: { outcome: 'done' } });
  const p = prog(r, fold(use(40, 'tu1', 'Agent')), [sub(fold(...edit(2)))]);
  assert.deepEqual(p.subagents, { live: 0, waiting: 0, last: null });
});
