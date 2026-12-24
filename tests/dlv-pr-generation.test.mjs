// A GitHub answer may be newer than a DONE while its head is older. No real git, GitHub or project state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { record } from '../engine/lib/records.mjs';
import { latchMerged, loadDeliverables, deliverablesView, prRows, mergeNotices } from '../engine/lib/deliverables.mjs';
import { mergeRounds, mergeNews, mergeWords } from '../engine/lib/dlvmerge.mjs';
import { workByRecords } from '../engine/lib/lanestate.mjs';
import { derive, worldOf } from '../engine/lib/roadmap.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
const t = n => new Date(Date.UTC(2026, 11, 14, 0, n));
function rig() {
  const state = mkTmp('dlv-pr-generation-'), project = { root: state }, branch = 'feat/x', lane = 'x';
  const write = (ev, data, n, id) => record(state, { kind: 'deliverable', ev, id, data, by: 'launcher' }, { views: false, now: () => t(n) });
  const id = write('create', { repo: state, branch, lane, tip: A, run: 'RUN-1' }, 1).id;
  const pr = number => write('pr', { number, url: `https://github.com/o/r/pull/${number}` }, number, id);
  const done = (tip, run) => write('done', { tip, run, done_utc: t(3).toISOString() }, 3, id);
  pr(2); done(B, 'RUN-2');
  const git = (_, a) => a[0] === 'for-each-ref' ? `${B}\trefs/heads/${branch}\t0\t1 0\tx\n`
    : a[0] === 'merge-base' && a[2] === B && a[3] === C ? '' : null;
  const latch = (head, during = () => {}) => latchMerged(state, { project, git, now: () => t(9), gh: () => {
    during(); return { code: 0, out: JSON.stringify({ state: 'MERGED', mergedAt: t(7).toISOString(), headRefOid: head }) };
  } });
  const row = () => deliverablesView({ stateDir: state, project, git, now: +t(9) }).rows[0];
  const run = { id: 'RUN-2', state: 'exited', kind: 'run', created: t(3).toISOString(), data: { lane, branch, base: A, stage: 'S2' }, end: { outcome: 'done', head: B }, history: [] };
  const road = (dlv, scan) => derive({ state: 'open', links: ['run:RUN-2'] }, worldOf({ items: { [run.id]: run }, dlv, scan, now: +t(9) })).status;
  return { state, id, done, pr, latch, row, road, where: () => workByRecords(run, [loadDeliverables(state)[id]]).where, rows: () => prRows(state)[id] };
}

test('A merges between DONE B and its push: only a later PR containing B lands the row, lane and roadmap', () => {
  const r = rig();
  assert.deepEqual(r.latch(A), []);
  assert.equal(r.where(), 'dlv'); assert.equal(r.row().state, 'done');
  assert.equal(r.row().pr, null); assert.deepEqual(r.rows(), { late: { 'https://github.com/o/r/pull/2': { at: t(7).toISOString(), head: A } } }, 'no PR for DONE B; the merge no event names is A\'s');
  assert.equal(r.row().prs[0].state, 'merged', 'A remains in history');
  assert.equal(r.road([r.row()]), 'built');
  r.pr(5); r.latch(C);
  assert.deepEqual(r.rows().late, { 'https://github.com/o/r/pull/2': { at: t(7).toISOString(), head: A } }, 'PR 5 has its merged event, PR 2 never gets one');
  assert.equal(r.row().merge_pr, 5); assert.equal(r.where(), 'landed'); assert.equal(r.road([r.row()]), 'shipped');
  // as people are told: each PR with the stage it took. "PR #5 merged: lane x, S1, S2" stood alone, and PR 2 was told nowhere
  for (const [id, stage] of [['RUN-1', 'S1'], ['RUN-2', 'S2']]) record(r.state, { kind: 'run', ev: 'start', id, data: { kind: 'worker', lane: 'x', stage }, by: 'launcher' }, { views: false, now: () => t(1) });
  assert.deepEqual(mergeNews(mergeRounds(loadDeliverables(r.state)[r.id], r.rows().late), id => ({ 'RUN-1': 'S1', 'RUN-2': 'S2' })[id]).map(mergeWords), ['PR #2 merged: lane x, S1', 'PR #5 merged: lane x, S2']);
  assert.deepEqual(mergeNotices(r.state, [{ dlv: r.id, ev: 'merged' }], { now: +t(9) }).map(n => n.title), ['PR #5 merged: lane x, S2']);
});

test('a missing head or a new DONE during the read cannot inherit the merge, even in the same second', () => {
  const r = rig();
  assert.deepEqual(r.latch(null), []);
  r.pr(4); assert.deepEqual(r.latch(B, () => r.done(C, 'RUN-3')), []);
  r.pr(5); r.latch(C); assert.equal(r.row().merge_pr, 5);
});

// a MERGE run is named by no done, only by the pr event of the PR it opened. The newest merge of its lane answered for it: 56 of one project's 65 merge runs named another PR (22 December)
test('a merge run answers with the PR it opened itself, whatever its lane has merged since', () => {
  const state = mkTmp('dlv-pr-own-'), ev = (e, data, n, id) => record(state, { kind: 'deliverable', ev: e, id, data, by: 'launcher' }, { views: false, now: () => t(n) }), url = n => `https://github.com/o/r/pull/${n}`;
  const id = ev('create', { repo: state, branch: 'feat/x', lane: 'x', tip: A, run: 'RUN-1' }, 1).id;
  ev('pr', { number: 2, url: url(2), run: 'RUN-2' }, 2, id); ev('merged', { how: 'pr', pr: 2, url: url(2), merged_at: t(3).toISOString() }, 3, id);
  ev('done', { tip: B, run: 'RUN-3', done_utc: t(5).toISOString() }, 5, id); ev('pr', { number: 7, url: url(7), run: 'RUN-4' }, 7, id); ev('merged', { how: 'pr', pr: 7, url: url(7), merged_at: t(8).toISOString() }, 8, id);
  const said = (run, stage, n, end) => workByRecords({ id: run, state: 'exited', kind: 'run', created: t(n).toISOString(), data: { lane: 'x', branch: 'feat/x', stage }, end: { outcome: 'done' }, history: [{ ev: 'end', ts: t(end).toISOString(), data: {} }] }, [loadDeliverables(state)[id]]).what;
  assert.deepEqual([said('RUN-1', 'S1', 0, 1), said('RUN-2', 'MERGE', 1, 2), said('RUN-3', 'S2', 4, 5), said('RUN-4', 'MERGE', 6, 7)], ['landed as PR #2', 'landed as PR #2', 'landed as PR #7', 'landed as PR #7']);
});

test('a later merge on the same lane for another run is not delivery of B', () => {
  const r = rig(), scan = { 'RUN-2': { own: 1, on_main: 'no' } };
  const other = { ...r.row(), state: 'merged', done_tip: A, run: 'RUN-1', merges: [t(7).toISOString()] };
  assert.equal(r.road([other], scan), 'built');
  r.latch(B); assert.equal(r.road([r.row()], scan), 'shipped');
});
