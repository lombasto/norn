// lane-state S1b (RM-a-87, notes/lane-state/PLAN.md section 5): lanesState is computed once per change. On 200 lanes and 1,500 runs a
// first call visits each record once (one index, not a filter of every record per lane) and asks laneState once per open lane; a second
// call on the same world asks nothing and hands back the kept rows; a time rule due recomputes its lane only; a changed input recomputes
// all; twice the runs is twice the visits and no more calls. Counts, never wall time (docs/TESTING.md T3), in the style of
// dash-hotloops.test.mjs. The records are built in memory: no fs, no git.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lanesState, laneStateCounts } from '../engine/lib/lanestate.mjs';

const NOW = Date.parse('2026-12-03T18:00:00Z'), H = 3600e3, iso = h => new Date(NOW + h * H).toISOString();
const LANES = 200, RUNS = 1500, OPEN = LANES - LANES / 10;
// lane i is archived when i % 10 === 0; run n belongs to lane n % lanes, the last 5 are running, the others ended done or stopped with
// git facts of each kind (no commit, on main, off main)
function world(lanes, runs) {
  const items = {}, git = { at: iso(-1), runs: {}, branches: [], worktrees: [] }, ev = (e, at, by = 'launcher', data = {}) => ({ ev: e, by, ts: at, data });
  for (let i = 0; i < lanes; i++) { const gone = i % 10 === 0;
    items[`L:l${i}`] = { id: `L:l${i}`, kind: 'lane', state: gone ? 'archived' : 'active', created: iso(-100), updated: iso(-100), data: { name: `l${i}` }, history: [ev('create', iso(-100), 'controller'), ...(gone ? [ev('archive', iso(-50), 'tick', { why: 'done' })] : [])] }; }
  for (let n = 1; n <= runs; n++) {
    const id = `RUN-${n}`, lane = `l${n % lanes}`, live = n > runs - 5, at = iso(-90 + n / 100);
    const r = { id, kind: 'run', state: live ? 'running' : 'exited', created: at, updated: at, data: { kind: 'worker', executor: 'claude', lane, stage: `S${n % 4}`, worktree: `wt/${lane}` }, history: [ev('start', at)] };
    if (!live) { r.end = { outcome: n % 3 ? 'done' : 'stopped', why: 'x' }; r.history.push(ev('end', at, 'launcher', r.end)); git.runs[id] = [{ own: 0, on_main: 'none' }, { own: 2, on_main: 'yes', how: 'on main' }, { own: 3, on_main: 'no', reachable: true }][n % 3]; }
    items[id] = r;
  }
  const live = Object.fromEntries(Object.values(items).filter(r => r.state === 'running').map(r => [r.id, { hb_age_ms: 5000 }]));
  return { now: NOW, home: { id: 'b', bare_home: null }, items, dlvs: {}, dlv_rows: null, git, queue: null, pause: null, roadmap: {}, needs: {}, live, notes: {}, briefs: {} };
}
const cost = f => { Object.assign(laneStateCounts, { calls: 0, scans: 0, work: 0 }); const rows = f(); return { rows, calls: laneStateCounts.calls, scans: laneStateCounts.scans, work: laneStateCounts.work }; };
const counts = c => [c.calls, c.scans, c.work];

test('lanesState: a first call visits each record once and asks laneState once per open lane; the same world again asks nothing', () => {
  const w = world(LANES, RUNS), first = cost(() => lanesState(w));
  assert.equal(first.rows.length, OPEN); assert.equal(first.calls, OPEN, 'one laneState per open lane');
  assert.equal(first.scans, LANES + RUNS, 'each record visited once by the index, not once per lane');
  assert.ok(first.work > 0 && first.work <= 2 * RUNS, `${first.work} work answers for ${RUNS} runs (at most 2 a run)`);
  assert.ok(first.rows.every(x => x.state && x.reason && Array.isArray(x.facts) && Array.isArray(x.acts)), 'every row is a whole answer');
  assert.ok(new Set(first.rows.map(x => x.state)).size >= 4, 'the fixture spans states: ' + [...new Set(first.rows.map(x => x.state))].join(', '));
  const again = cost(() => lanesState(w)), wrapped = cost(() => lanesState({ ...w }));
  assert.deepEqual(counts(again), [0, 0, 0], 'the same world: 0 calls'); assert.equal(again.rows, first.rows, 'the kept rows, the same array');
  assert.deepEqual(counts(wrapped), [0, 0, 0], 'a new world object over the same inputs: 0 calls');
});

test('lanesState: a time rule due recomputes its lane only; a changed input recomputes every lane; archived lanes only when asked', () => {
  const w = world(LANES, RUNS), first = cost(() => lanesState(w)), later = NOW + 3 * 60000;
  const due = first.rows.filter(x => x.valid_until && Date.parse(x.valid_until) <= later).length;
  assert.ok(due > 0 && due <= 5, `${due} lanes with a running run: their heartbeat is stale by then if no beat follows`);
  const tick = cost(() => lanesState({ ...w, now: later }));
  assert.deepEqual(counts(tick).slice(0, 2), [due, 0], 'only the lanes whose valid_until passed, and no new index');
  assert.equal(tick.rows.filter((x, i) => x !== first.rows[i]).length, due, 'the other rows are the kept objects');
  assert.deepEqual(counts(cost(() => lanesState({ ...w, now: later }))), [0, 0, 0], 'then kept again');
  const items = cost(() => lanesState({ ...w, items: { ...w.items } })), git = cost(() => lanesState({ ...w, git: { ...w.git } }));
  assert.deepEqual([items.calls, items.scans], [OPEN, LANES + RUNS], 'a new fold: every lane again');
  assert.deepEqual([git.calls, git.scans], [OPEN, LANES + RUNS], 'new git facts: every lane again');
  const all = cost(() => lanesState(w, { all: true }));
  assert.deepEqual([all.rows.length, all.calls], [LANES, LANES]); assert.equal(all.rows.filter(x => x.state === 'archived').length, LANES / 10);
});

test('lanesState is linear in the records: twice the runs is twice the visits, the same calls, at most twice the work', () => {
  const one = cost(() => lanesState(world(LANES, RUNS))), two = cost(() => lanesState(world(LANES, 2 * RUNS)));
  assert.equal(two.scans - one.scans, RUNS, 'one visit a run'); assert.equal(two.calls, one.calls);
  assert.ok(two.work <= 2 * one.work + LANES, `${two.work} work answers for ${2 * RUNS} runs against ${one.work} for ${RUNS}`);
});
