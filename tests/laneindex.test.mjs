// lanes-speed: the lane index (lib/laneindex.mjs) - one pass over a fold's items, each lane's runs newest first and its questions.
// A hand-built items object: no temp dir, no process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { laneIndex } from '../engine/lib/laneindex.mjs';

const run = (id, lane, data = {}) => ({ id, kind: 'run', state: 'exited', data: { lane, ...data } });
const items = {
  'RUN-9': run('RUN-9', 'a'), 'RUN-12': run('RUN-12', 'a', { role: 'helper' }), 'RUN-3': run('RUN-3', 'a', { stage: 'MERGE' }), 'RUN-10': run('RUN-10', 'b'),
  'Q-4': { id: 'Q-4', kind: 'question', state: 'open', data: { lane: 'a', title: 'x' } }, 'Q-2': { id: 'Q-2', kind: 'question', state: 'answered', data: { lane: 'a', title: 'y' } },
  'Q-5': { id: 'Q-5', kind: 'question', state: 'open', data: { lane: 'b', title: 'z' } }, 'DEC-1': { id: 'DEC-1', kind: 'decision', data: { lane: 'a' } },
  'L:a': { id: 'L:a', kind: 'lane', data: {} }, 'RUN-1': { id: 'RUN-1', kind: 'run', state: 'exited', data: {} },
};

test('laneIndex: every item once; a lane\'s runs newest first (helpers and merges in, another lane\'s out); its questions; an unknown lane = empty', () => {
  const ix = laneIndex(items);
  assert.deepEqual(ix.all, Object.values(items));
  assert.deepEqual(ix.runs('a').map(r => r.id), ['RUN-12', 'RUN-9', 'RUN-3']);
  assert.deepEqual(ix.runs('b').map(r => r.id), ['RUN-10']);
  assert.deepEqual(ix.questions('a').map(q => q.id), ['Q-4', 'Q-2'], 'the items\' order: the caller sorts');
  assert.deepEqual(ix.records('a').map(q => q.id), ['RUN-9', 'RUN-12', 'RUN-3', 'Q-4', 'Q-2', 'DEC-1']);
  assert.deepEqual([ix.runs('nope'), ix.questions('nope'), ix.records('nope')], [[], [], []]);
  assert.deepEqual(laneIndex(undefined).all, []);
});

test('laneIndex is plain data of the call: items changed after it are not in it, a new index has them', () => {
  const its = { ...items }, ix = laneIndex(its);
  its['RUN-20'] = run('RUN-20', 'a');
  assert.equal(ix.runs('a')[0].id, 'RUN-12');
  assert.equal(laneIndex(its).runs('a')[0].id, 'RUN-20');
});
