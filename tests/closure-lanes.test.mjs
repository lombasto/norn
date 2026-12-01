// run-closure S3 (SPEC 2.3): a stopped lane by its closure - the tick archives a reviewed one that left nothing off main, an unreviewed one
// waits, one with commits off main stays the check-in's; the board keeps an unclosed lane in Stopped past STOPPED_DAYS. Pure: fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { laneRules } from '../engine/lib/lifecycle.mjs';
import { lanesView, boardOf } from '../engine/lib/lanes.mjs';
import { laneClosure } from '../engine/lib/closure.mjs';

const ENDED = '2026-11-20T10:00:00Z', B = 'a'.repeat(40), H = 'b'.repeat(40), M = 'c'.repeat(40);
const lane = { id: 'L:x', kind: 'lane', state: 'active', data: { name: 'x', branch: 'norn/x' }, created: '2026-11-19T00:00:00Z', updated: ENDED,
  history: [{ ev: 'create', by: 'controller', ts: '2026-11-19T00:00:00Z', data: {} }] };
// a stopped run as loadState folds it; reviewed = a review whose refs name a DEC (acted)
const run = ({ reviewed = true } = {}) => {
  const end = { outcome: 'stopped', exit: 0, head: H, branch: 'norn/x', why: 'kill criterion' };
  const r = { id: 'RUN-1', kind: 'run', state: 'exited', data: { kind: 'worker', lane: 'x', stage: 'S1', base: B }, created: '2026-11-20T09:00:00Z', updated: ENDED, end,
    history: [{ ev: 'start', by: 'launcher', ts: '2026-11-20T09:00:00Z', data: {} }, { ev: 'end', by: 'launcher', ts: ENDED, data: end }] };
  if (reviewed) { r.review = { refs: ['DEC-7'] }; r.history.push({ ev: 'review', by: 'checkin', run: 'RUN-9', ts: ENDED, data: r.review }); }
  return r;
};
const st = r => ({ items: { 'L:x': lane, 'RUN-1': r } });
const facts = own => ({ at: ENDED, worktrees: [], runs: { 'RUN-1': own } });
const NONE = { own: 0, on_main: 'none', how: null, took: null, reachable: true };
const ON_MAIN = { own: 2, on_main: 'yes', how: 'on main', took: { sha: M, at: ENDED, pr: null }, reachable: true };
const OFF = { own: 2, on_main: 'no', how: null, took: null, reachable: true };
const branch = (ahead, merged) => ({ kind: 'branch', name: 'norn/x', ahead, behind: 1, merged, last: Date.parse(ENDED), lane: { name: 'x', state: 'active' }, pr: null });
const hook = (s, f, rows = []) => n => laneClosure(n, { items: s.items, facts: f, rows, now: Date.parse(ENDED) });
const ruleOf = (s, f, rows) => laneRules(s, { now: Date.parse(ENDED) + 3600e3, closure: hook(s, f, rows) }).find(x => x.lane === 'x');

test('a stopped, reviewed lane whose run made no commit archives at the next tick, with that why', () => {
  const s = st(run()), x = ruleOf(s, facts(NONE), [branch(0, true)]);
  assert.equal(x.rule, 'stopped'); assert.equal(x.act, 'tick');
  assert.equal(x.why, 'stopped (RUN-1), made no commit');
  const y = ruleOf(s, facts(ON_MAIN), [branch(0, true)]);
  assert.equal(y.act, 'tick'); assert.equal(y.why, `stopped (RUN-1), its commits are on main (${M.slice(0, 8)})`);
});

test('the same lane unreviewed waits for the review; with commits off main it is the check-in finding, as today', () => {
  const w = ruleOf(st(run({ reviewed: false })), facts(NONE), [branch(0, true)]);
  assert.equal(w.rule, 'stopped'); assert.equal(w.act, 'wait'); assert.match(w.text, /waits for the check-in's review of RUN-1/);
  const c = ruleOf(st(run()), facts(OFF), [branch(2, false)]);
  assert.equal(c.rule, 'stopped'); assert.equal(c.act, 'checkin'); assert.match(c.why, /RUN-1 stopped: kill criterion - resume it, park it/);
  // no git facts yet (no branches.json): never archived on a guess
  assert.equal(ruleOf(st(run()), null, []).act, 'checkin');
});

test('board: a stopped lane with work off main is in Stopped on day 8; a closed one is in Old on day 8', () => {
  const day8 = Date.parse(ENDED) + 8 * 864e5;
  const row = (f, rows) => { const s = st(run()); return lanesView(s, { now: day8, closure: hook(s, f, rows) }).find(l => l.name === 'x'); };
  const open = row(facts(OFF), [branch(2, false)]);
  assert.equal(open.closure.state, 'open'); assert.equal(boardOf({ ...open, needs: 0 }, day8), 'stopped');
  const closed = row(facts(NONE), [branch(0, true)]);
  assert.equal(closed.closure.state, 'closed'); assert.equal(boardOf({ ...closed, needs: 0 }, day8), 'old');
  assert.equal(boardOf({ ...open, needs: 0 }, Date.parse(ENDED) + 2 * 864e5), 'stopped', 'inside STOPPED_DAYS as before');
});
