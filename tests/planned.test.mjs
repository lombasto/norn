// lanes-planned S1 (RM-a-96, notes/lanes-planned/PLAN.md 5.1 and section 6 S1): plannedRows, the planned work as rows - one per open
// roadmap item with work left and no run queued or running, in horizon then roadmap order, each with its lanes' groups and why it has
// not started. The items are in the shape roadmap.mjs derive gives (itemsOf(buildTree)), the lanes in lanesState's; nothing is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plannedRows, nextStage, pastStart, START_FREE } from '../engine/lib/planned.mjs';
import { roadmapLeft } from '../engine/lib/lanestate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const plan = key => ({ key, lane: null, runs: 0, state: 'planned' }), ran = (key, lane, state = 'done') => ({ key, lane, runs: 1, state, run: 'RUN-1' });
const item = (id, o = {}) => ({ id, title: `title of ${id}`, parent: 'RM-T', horizon: null, rev: 7, status: 'planned', why: '', links: [], stages: [], live: [], queued: [], ...o });

test('an open item with a planned stage and no run: one row, its next stage the first word of the first planned stage, with the count left', () => {
  const rows = plannedRows([item('RM-1', { horizon: 'now', stages: [ran('S1', 'x'), plan('S2 wire the reader'), plan('S3b the page')], status: 'building' })]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], { item: 'RM-1', title: 'title of RM-1', parent: 'RM-T', horizon: 'now', rev: 7, status: 'building', stage: 'S2', says: 'S2', left: 2, lanes: [{ lane: 'x', group: 'no record' }], reason: 'lane x has no record', startable: true, place: 1, next: true });
  assert.deepEqual(nextStage({ stages: [plan('  PLAN  the plan ')] }), { key: 'PLAN', left: 1 });
});

// 23 December: "Owner next, 2 stages left" stood on an item whose next stage is "Owner pastes the setup checklist"
test('a stage is said by its code; a declared line without one is said whole, in the row and in what the lane waits for, and a run is matched by its first word all the same', () => {
  const says = key => plannedRows([item('RM-1', { stages: [plan(key)] })]).map(r => [r.stage, r.says])[0];
  assert.deepEqual(['S3 the page', 'B2a', 'X8b1  parts', 'CI-507 the red', 'PLAN the plan', 'audit'].map(says), [['S3', 'S3'], ['B2a', 'B2a'], ['X8b1', 'X8b1'], ['CI-507', 'CI-507'], ['PLAN', 'PLAN'], ['audit', 'audit']]);
  assert.deepEqual(['Owner pastes the checklist ', 'A self-test of its own', 'build the fix'].map(says), [['Owner', '"Owner pastes the checklist"'], ['A', '"A self-test of its own"'], ['build', '"build the fix"']]);
  const split = item('RM-2', { links: ['lane:x'], stages: [plan('Split the panel'), plan('Split the tab'), plan('S3 the page')] });
  assert.deepEqual(roadmapLeft([split]).x.map(l => l.stage), ['"Split the panel"', '"Split the tab"', 'S3'], 'two stages that begin with one word are two');
});

test('an item with no stage, planned or an idea: one row, stage null; with no stage and another status: none', () => {
  const rows = plannedRows([item('RM-1', { horizon: 'next' }), item('RM-2', { status: 'idea' }), item('RM-3', { status: 'built' }), item('RM-4', { status: 'building' })]);
  assert.deepEqual(rows.map(r => [r.item, r.stage, r.left]), [['RM-1', null, 0], ['RM-2', null, 0]]);
});

test('an item with a queued or live run, or shipped or dropped: no row (a queued or running item is its lane\'s row)', () => {
  const st = [plan('S2')];
  const rows = plannedRows([item('RM-1', { status: 'queued', queued: ['RUN-2'], stages: st }), item('RM-2', { status: 'building', live: ['RUN-3'], stages: st }),
    item('RM-3', { status: 'building', queued: ['RUN-4'], stages: [ran('S1', 'x'), ...st] }), item('RM-4', { status: 'shipped', stages: st }), item('RM-5', { status: 'dropped', stages: st }),
    item('RM-6', { status: 'dropped' }), item('RM-7', { stages: st })]);
  assert.deepEqual(rows.map(r => r.item), ['RM-7']);
});

test('an item that waits for an answer or whose lane is parked: the reason names it, and the row is not startable; next is the first startable row', () => {
  const rows = plannedRows([item('RM-1', { horizon: 'now', status: 'waiting', why: 'open Q-b-9', stages: [plan('S1')] }),
    item('RM-2', { horizon: 'now', status: 'parked', why: 'x parked: tests red', links: ['lane:x'], stages: [plan('S2')] }), item('RM-3', { horizon: 'now', stages: [plan('S1')] })],
    { lanes: [{ lane: 'x', state: 'parked', group: 'parked' }] });
  assert.deepEqual(rows.map(r => [r.item, r.reason, r.startable, r.next]), [['RM-1', 'waits: open Q-b-9', false, false], ['RM-2', 'waits: x parked: tests red', false, false], ['RM-3', 'no lane yet', true, true]]);
  assert.deepEqual(plannedRows([item('RM-1', { status: 'waiting', why: 'open Q-1', stages: [plan('S1')] })]).map(r => r.next), [false], 'no startable row: none is next');
});

test('each lane link carries its lane\'s group, archived, or no record; the reason names a lane with a live record first, under this home\'s name', () => {
  const lanes = [{ lane: 'x', state: 'idle', group: 'waiting' }, { lane: 'y', state: 'archived', group: 'archived' }, { lane: 'a/z', state: 'away', group: 'away' }];
  const rows = plannedRows([item('RM-1', { links: ['lane:b/y', 'lane:x', 'doc:d', 'run:RUN-1'] }), item('RM-2', { links: ['lane:y', 'lane:gone'] }), item('RM-3', { links: ['lane:gone'] }),
    item('RM-4', { links: ['lane:a/z'] })], { lanes, here: 'b' });
  assert.deepEqual(rows.map(r => [r.lanes, r.reason]), [
    [[{ lane: 'y', group: 'archived' }, { lane: 'x', group: 'waiting' }], 'lane x is idle'],
    [[{ lane: 'y', group: 'archived' }, { lane: 'gone', group: 'no record' }], 'lane y is archived'],
    [[{ lane: 'gone', group: 'no record' }], 'lane gone has no record'],
    [[{ lane: 'a/z', group: 'away' }], 'lane a/z is away']]);
});

// 23 December: "no lane yet" on an item whose first stage two lanes had built, and "lane a/x is away" of a lane this home had taken over and finished
test('an item with no lane open for it names the lane that ran it last, not "no lane yet" and not a lane that is through', () => {
  const at = (key, lane, day) => ({ ...ran(key, lane), ts: `2030-01-0${day}T12:00:00.000Z` }), stages = [at('S1', 'x', 2), at('S1', 'y', 4), at('S0', 'a/z', 3), plan('S2 the rest')];
  const why = (links, lanes) => plannedRows([item('RM-1', { status: 'started', links, stages })], { lanes, here: 'b' }).map(r => r.reason), old = { lane: 'a/z', state: 'away', group: 'old' }, gone = { lane: 'x', state: 'archived', group: 'archived' };
  assert.deepEqual([why([], []), why(['lane:a/z', 'lane:x'], [old, gone])], [['last ran on lane y'], ['last ran on lane y']]);
  assert.deepEqual([why(['lane:a/z', 'lane:w'], [old, { lane: 'w', state: 'idle', group: 'waiting' }]), why(['lane:new'], [])], [['lane w is idle'], ['lane new has no record']], 'one that is open, or not made yet, says so');
});

test('order: horizon now, next, none, later, then the input order; place from 1', () => {
  const hz = ['later', null, 'next', 'now', 'next', 'soon', 'now', null];
  const rows = plannedRows(hz.map((h, n) => item(`RM-${n}`, { horizon: h })));
  assert.deepEqual(rows.map(r => [r.place, r.item, r.horizon]), [[1, 'RM-3', 'now'], [2, 'RM-6', 'now'], [3, 'RM-2', 'next'], [4, 'RM-4', 'next'], [5, 'RM-1', null], [6, 'RM-5', 'soon'], [7, 'RM-7', null], [8, 'RM-0', 'later']]);
  assert.deepEqual(rows.map(r => r.next), [true, false, false, false, false, false, false, false]);
  assert.deepEqual([plannedRows(null), plannedRows([])], [[], []]);
});

test('the module reads no file and no clock: it imports only the records\' lane name and asks no fs, process or Date', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'engine', 'lib', 'planned.mjs'), 'utf8');
  assert.deepEqual([...src.matchAll(/^import .* from '([^']+)';$/gm)].map(m => m[1]), ['./records.mjs']);
  assert.match(src, /^import \{ laneNameIn \} from/m);
  assert.doesNotMatch(src.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ''), /\bDate\b|performance\.|process\.|\bfs\b|readFile|statSync/);
});

test('roadmapLeft names every stage left for a lane, the one plannedRows names first: one rule for the lane\'s "Awaiting queue assignment" and the Planned row', () => {
  const items = [item('RM-1', { status: 'building', links: ['lane:x', 'lane:w'], stages: [ran('S1 the reader', 'x'), plan('S2a the board'), plan('S2b the page')] }), item('RM-2', { links: ['lane:v'] })];
  assert.deepEqual(roadmapLeft(items, 'b'), { x: ['S2a', 'S2b'].map(stage => ({ item: 'RM-1', stage })), w: ['S2a', 'S2b'].map(stage => ({ item: 'RM-1', stage })), v: [{ item: 'RM-2', stage: null }] });
  assert.deepEqual(plannedRows(items).map(r => [r.item, r.stage]), [['RM-1', 'S2a'], ['RM-2', null]]);
});

// 22 December: files-view read "Finished" between two declared stages of its own and the tick archived it; RM-82 names it on each stage, no link does
test('a planned stage that names its lane is left for that lane, linked or not, whatever other lanes the item ran on; one that names none goes to the one lane that ran', () => {
  const on = (key, lane) => ({ ...plan(key), lane }), of = i => [roadmapLeft([i], 'b'), plannedRows([i], { lanes: [{ lane: 'x', state: 'idle', group: 'waiting' }], here: 'b' }).map(r => [r.stage, r.lanes.map(l => l.lane), r.reason])];
  const two = item('RM-1', { status: 'building', links: ['lane:w'], stages: [ran('S1', 'x'), ran('S2', 'y'), on('S3 the page', 'b/x'), on('S4 its test', 'x'), on('S5 the docs', 'z')] });
  assert.deepEqual(of(two), [{ w: [], x: [{ item: 'RM-1', stage: 'S3' }, { item: 'RM-1', stage: 'S4' }], z: [{ item: 'RM-1', stage: 'S5' }] }, [['S3', ['x', 'z', 'w'], 'lane x is idle']]]);
  assert.deepEqual(of(item('RM-1', { status: 'building', stages: [ran('S1', 'x'), plan('S2 the page')] })), [{ x: [{ item: 'RM-1', stage: 'S2' }] }, [['S2', ['x'], 'lane x is idle']]]);
  assert.deepEqual(of({ ...two, status: 'dropped' }), [{ w: [] }, []], 'nothing is left of an item that is over');
});

// lanes-planned S6 (PLAN 5.3 step 2, DEC-b-345): the order binds - pastStart reads the same rows: among the first three startable rows
// (a waiting row takes no place among them) an item starts freely; past them it is named with its place and the three; no row: not asked
test('pastStart: the first three startable rows start freely; past them the place and the three; a waiting row is not among them; no row: null', () => {
  const rows = plannedRows([item('RM-1', { horizon: 'now' }), item('RM-2', { horizon: 'now', status: 'waiting', why: 'Q-1 open', stages: [plan('S1')] }), item('RM-3', { horizon: 'now' }), item('RM-4', { horizon: 'next' }), item('RM-5', { horizon: 'next' }), item('RM-6', { horizon: 'later' })]);
  assert.equal(START_FREE, 3);
  for (const id of ['RM-1', 'RM-3', 'RM-4']) assert.equal(pastStart(rows, id), null, id);
  assert.deepEqual(pastStart(rows, 'RM-5'), { place: 5, first: ['RM-1', 'RM-3', 'RM-4'] });
  assert.deepEqual(pastStart(rows, 'RM-2'), { place: 2, first: ['RM-1', 'RM-3', 'RM-4'] }, 'a waiting item is past the start order');
  assert.equal(pastStart(rows, 'RM-9'), null, 'not a planned row (queued, running, no work left): not in the order');
});
