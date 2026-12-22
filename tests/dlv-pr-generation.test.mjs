// A GitHub answer may be newer than a DONE while its head is older. No real git, GitHub or project state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { record } from '../engine/lib/records.mjs';
import { latchMerged, loadDeliverables, deliverablesView, prRows } from '../engine/lib/deliverables.mjs';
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
  assert.equal(r.row().pr, null); assert.deepEqual(r.rows(), { late: { 'https://github.com/o/r/pull/2': t(7).toISOString() } }, 'no PR for DONE B; the merge no event names is A\'s');
  assert.equal(r.row().prs[0].state, 'merged', 'A remains in history');
  assert.equal(r.road([r.row()]), 'built');
  r.pr(5); r.latch(C);
  assert.deepEqual(r.rows().late, { 'https://github.com/o/r/pull/2': t(7).toISOString() }, 'PR 5 has its merged event, PR 2 never gets one');
  assert.equal(r.row().merge_pr, 5); assert.equal(r.where(), 'landed'); assert.equal(r.road([r.row()]), 'shipped');
});

test('a missing head or a new DONE during the read cannot inherit the merge, even in the same second', () => {
  const r = rig();
  assert.deepEqual(r.latch(null), []);
  r.pr(4); assert.deepEqual(r.latch(B, () => r.done(C, 'RUN-3')), []);
  r.pr(5); r.latch(C); assert.equal(r.row().merge_pr, 5);
});

test('a later merge on the same lane for another run is not delivery of B', () => {
  const r = rig(), scan = { 'RUN-2': { own: 1, on_main: 'no' } };
  const other = { ...r.row(), state: 'merged', done_tip: A, run: 'RUN-1', merges: [t(7).toISOString()] };
  assert.equal(r.road([other], scan), 'built');
  r.latch(B); assert.equal(r.road([r.row()], scan), 'shipped');
});
