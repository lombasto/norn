// roadmap-stages S1 (DEC-a-790): an item whose linked branches are all on main but which declares a stage no run has carried is not
// shipped / merged - a branch on main proves what was built, not that the declared stages are finished. It reads building (row 10),
// its why the stage count, the branches on main and the next stage. Pure over a synthetic world.
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, worldOf } from '../engine/lib/roadmap.mjs';

const NOW = Date.parse('2030-01-10T12:00:00Z'), DAY = 864e5;
const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const run = (id, lane, { state = 'exited', outcome = 'done', start = 2, end = 1, stage } = {}) => ({
  id, kind: 'run', state, created: iso(NOW - start * DAY), data: { lane, stage, kind: 'worker' }, ...(state === 'exited' ? { end: { outcome } } : {}),
  history: [{ ev: state === 'queued' ? 'queue' : 'start', ts: iso(NOW - start * DAY), data: {} }, ...(state === 'exited' ? [{ ev: 'end', ts: iso(NOW - end * DAY), data: { outcome } }] : [])] });
const recd = (id, kind, state) => ({ id, kind, state, created: iso(NOW - 5 * DAY), data: {}, history: [] });
const W = (o = {}) => worldOf({ now: NOW, items: Object.fromEntries((o.items || []).map(x => [x.id, x])), branches: o.branches || { 'feat/a': { exists: true, merged: true, installed: false } },
  hasInstall: !!o.install });
const node = (links, stages = []) => ({ id: 'RM-2', kind: 'item', title: 'x', note: '', links, stages, horizon: null, caveat: null, legacy: null, state: 'open', dropped: null,
  parent: 'RM-1', created: iso(NOW - 9 * DAY) });
const S1 = run('RUN-1', 'a', { stage: 'S1', start: 3, end: 2.5 }), S2 = run('RUN-2', 'a', { stage: 'S2', start: 2, end: 1 });

test('every branch on main and every declared stage ran DONE: shipped (unchanged)', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1, S2] }));
  assert.deepEqual([d.row, d.status, d.phase], [4, 'shipped', 'past']);
});

test('every branch on main, a declared stage never ran: building, the why names the done count, the branch on main and the next stage', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build', 'S3 measure']), W({ items: [S1, S2] }));
  assert.deepEqual([d.row, d.status, d.phase], [10, 'building', 'present']);
  assert.equal(d.why, '2/3 stages DONE, 1 branch on main; next: S3 measure');
  assert.deepEqual(d.progress, { done: 3, total: 4 }, 'the stages and the branch at its target, as for any item');
});

test('the newest run ended badly: row 10 keeps its words for that case', () => {
  const bad = run('RUN-3', 'a', { stage: 'S2', outcome: 'stopped', start: 1, end: 0.5 });
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build', 'S3 measure']), W({ items: [S1, bad] }));
  assert.deepEqual([d.row, d.status], [10, 'building']);
  assert.match(d.why, /^RUN-3 ended stopped/);
});

test('no run at all (a branch link only), stages declared: building, n branches on main; next: the first planned stage', () => {
  const d = derive(node(['branch:feat/a'], ['S1 plan', 'S2 build']), W());
  assert.deepEqual([d.row, d.status, d.phase], [10, 'building', 'present']);
  assert.equal(d.why, '1 branch on main; next: S1 plan');
});

test('a planned stage left and a queued run: queued wins (row 6 / 7); an open question linked: waiting', () => {
  const q = run('RUN-5', 'a', { state: 'queued', start: 0.1 });
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [q] })).row], [6]);
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1, q] }))].map(d => [d.row, d.status])[0], [7, 'building']);
  const d = derive(node(['lane:a', 'branch:feat/a', 'q:Q-1'], ['S1 plan', 'S2 build']), W({ items: [S1, recd('Q-1', 'question', 'open')] }));
  assert.deepEqual([d.row, d.status], [3, 'waiting']);
});

test('an install target: branches on main, not installed, a planned stage left: building, not merged', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1], install: true }));
  assert.deepEqual([d.row, d.status], [10, 'building']);
  assert.equal(d.why, '1/2 stages DONE, 1 branch on main; next: S2 build');
});

test('no declared stages and every branch on main: shipped (unchanged: nothing is planned)', () => {
  assert.deepEqual([derive(node(['branch:feat/a']), W())].map(d => [d.row, d.status])[0], [4, 'shipped']);
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a']), W({ items: [S1] }))].map(d => [d.row, d.status])[0], [4, 'shipped']);
});
