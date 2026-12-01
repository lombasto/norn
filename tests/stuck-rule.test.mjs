// stuck-rule S1 (DEC-a-808): STUCK means work was tried again and again and nothing landed; time alone never makes an item stuck.
// (1) a linked branch on main is a merge of the episode, its time read from main when the deliverable carries none; (2)
// days_without_merge fires only while the episode is alive (a round started inside the window). Pure: hand-built runs and branch rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stuckTimeline, stuckOf, mergesOf, reviewBrief, stuckWords } from '../engine/lib/stuck.mjs';
import { worldOf, reach } from '../engine/lib/roadmap.mjs';

const H = 36e5, D = 24 * H, T0 = Date.parse('2030-01-06T08:00:00Z');
const iso = t => new Date(t).toISOString();
const POL = { stopped_rounds: 3, runs_without_merge: 8, days_without_merge: 3 };
let n = 0;
/** a synthetic work run: start at h hours after T0, ends 1 h later with outcome */
const run = (h, outcome) => ({ id: `RUN-${++n}`, kind: 'run', state: 'exited', created: iso(T0 + h * H),
  data: { kind: 'worker', lane: 'water', stage: 'FIX', executor: 'claude', model: 'm-a' },
  history: [{ ev: 'start', ts: iso(T0 + h * H) }, { ev: 'end', ts: iso(T0 + (h + 1) * H) }], end: { outcome, ...(outcome === 'stopped' ? { why: `check failed at h${h}` } : {}) } });
/** a branch row as reach builds it: on main, no latched merge, no merge time on its deliverable; main got it at `at` */
const onMain = at => ({ name: 'norn/water', dlv: 'DLV-1', state: 'superseded', on_main: true, at_target: true, days: null, ts: null, merges: [], on_main_ts: at });
const node = s => ({ id: 'RM-7', title: 'water picture', stuck: s });

test('1. a merged deliverable without a merge time is not stuck: main\'s time is its merge, never "last merge never"', () => {
  const rs = [run(-40 * 24, 'done')], at = T0 - 39 * D;
  assert.deepEqual(mergesOf(rs, [onMain(at)]), [at], 'a branch on main yields the time main got it');
  const s = stuckOf(rs, mergesOf(rs, [onMain(at)]), POL, T0);
  assert.equal(s.flag, null); assert.equal(s.last_merge, iso(at));
  assert.doesNotMatch(reviewBrief('RM-7', node(s), rs), /last merge never/);
  assert.doesNotMatch(stuckWords(s), /never/);
  const none = stuckOf(rs, [], POL, T0);
  assert.match(reviewBrief('RM-7', node(none), rs), /last merge never/, 'no merge at all still says never');
});

test('2. a paused item with one old run is idle, not stuck: one round 12 days ago, nothing since, no merge', () => {
  for (const out of ['stopped', 'handoff']) {
    const rs = [run(-12 * 24, out)];
    assert.deepEqual(stuckTimeline(rs, [], POL, T0).fires, [], out);
    assert.equal(stuckOf(rs, [], POL, T0).flag, null, out);
  }
});

const spin = () => [run(0, 'stopped'), run(24, 'stopped'), run(48, 'stopped'), run(72, 'stopped')];
test('3. a real spin is stuck as today: rounds on day 0, 1, 2 and 3 with no merge fire as main does', () => {
  assert.deepEqual(stuckTimeline(spin(), [], POL, T0 + 3 * D + 2 * H).fires, [
    { ts: iso(T0 + 49 * H), threshold: 'stopped_rounds', value: 3 },
    { ts: iso(T0 + 72 * H), threshold: 'days_without_merge', value: 3 }]);
  const many = Array.from({ length: 8 }, (_, i) => run(i * 2, 'handoff'));
  assert.deepEqual(stuckTimeline(many, [], { ...POL, days_without_merge: 0 }, T0 + 20 * H).fires, [{ ts: iso(T0 + 14 * H), threshold: 'runs_without_merge', value: 8 }]);
});

test('4. an item flagged while alive keeps its flag when it goes quiet: 30 days later, no further run, same first time', () => {
  const s = stuckOf(spin(), [], POL, T0 + 33 * D);
  assert.deepEqual(s.flag, { ts: iso(T0 + 49 * H), why: ['4 stopped in a row', '3 days without a merge'] });
  const h = stuckOf(spin().map(r => ({ ...r, end: { outcome: 'handoff' } })), [], POL, T0 + 33 * D);
  assert.deepEqual(h.flag, { ts: iso(T0 + 72 * H), why: ['3 days without a merge'] }, 'the days flag alone is kept too');
});

test('5. a second stage after a pause: stage one on main on day 0, a new round on day 12, now day 12: no flag', () => {
  const rs = [run(-2, 'done'), run(12 * 24, 'handoff')], now = T0 + 12 * D + 2 * H;
  const s = stuckOf(rs, mergesOf(rs, [onMain(T0)]), POL, now);
  assert.equal(s.flag, null); assert.equal(s.runs, 1); assert.equal(s.first, iso(T0 + 12 * D)); assert.equal(s.last_merge, iso(T0));
});

test('the alive window: a second round inside d days of the first keeps the clock; one after a pause revives it at its start', () => {
  assert.deepEqual(stuckTimeline([run(0, 'handoff'), run(30, 'handoff')], [], POL, T0 + 40 * D).fires, [{ ts: iso(T0 + 72 * H), threshold: 'days_without_merge', value: 3 }]);
  assert.deepEqual(stuckTimeline([run(0, 'handoff'), run(10 * 24, 'handoff')], [], POL, T0 + 10 * D + 2 * H).fires,
    [{ ts: iso(T0 + 10 * D), threshold: 'days_without_merge', value: 3 }], 'tried again after a pause with nothing landed: alive again, 10 days without a merge');
});

test('S2 (DEC-a-812): a branch link with no deliverable, merged with its ref gone, takes the time main got it (main_ts) as its merge', () => {
  const at = T0 - 2 * D, W = worldOf({ now: T0, branches: { 'norn/water': { exists: false, merged: true, installed: false, ref_date: null, main_ts: at } } });
  const [b] = reach({ id: 'RM-7', links: ['branch:norn/water'] }, W).branches;
  assert.equal(b.dlv, null); assert.equal(b.on_main, true); assert.equal(b.on_main_ts, at, 'the branch row carries main\'s time');
  const rs = [run(-3 * 24, 'done')], s = stuckOf(rs, mergesOf(rs, [b]), POL, T0);
  assert.equal(s.last_merge, iso(at)); assert.doesNotMatch(reviewBrief('RM-7', node(s), rs), /last merge never/);
  const off = reach({ id: 'RM-7', links: ['branch:norn/water'] }, worldOf({ now: T0, branches: { 'norn/water': { exists: true, merged: false, installed: false, ref_date: at, main_ts: at } } })).branches[0];
  assert.equal(off.on_main_ts, null, 'a branch off main has no merge time');
});
