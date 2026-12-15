// A follower's first sweep after a drop: no successful memo and no open row. Git and GitHub are simulated.
import test from 'node:test';
import assert from 'node:assert/strict';
import { record } from '../engine/lib/records.mjs';
import { followerPrs } from '../engine/lib/mergeland.mjs';
import { loadDeliverables } from '../engine/lib/deliverables.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40);
test('a follower opens nothing for a dropped DONE or its descendant, but can deliver independent new work', () => {
  const state = mkTmp('follower-drop-'), branch = 'feat/x', lane = 'x', project = { state, root: state, policy: { pr: { auto_merge: false } } };
  const rec = (kind, ev, data, id, by = 'launcher') => record(state, { kind, ev, data, id, by }, { views: false }).id;
  rec('lane', 'create', { name: lane, branch }, undefined, 'controller');
  const run = rec('run', 'start', { lane, worktree: state, kind: 'worker', executor: 'fake' });
  rec('run', 'end', { outcome: 'done', exit: 0, head: A, branch }, run);
  const id = rec('deliverable', 'create', { repo: state, branch, lane, tip: A, run });
  rec('deliverable', 'drop', { why: 'not wanted' }, id, 'owner');
  const calls = [], gh = a => { calls.push(a[1]); return { code: 0, out: a[1] === 'list' ? '[]' : 'https://github.com/o/r/pull/1' }; };
  const sweep = (tip, pushed = tip) => {
    const git = (_, a) => {
      if (a[0] === 'remote') return 'https://github.com/o/r.git';
      if (a[0] === 'rev-parse') return a.at(-1) === 'MERGE_HEAD' || a.at(-1).endsWith('/main') ? null : a.at(-1) === 'HEAD' ? tip : pushed;
      if (a[0] === 'merge-base') return a[2] === a[3] || (a[2] === A && a[3] === B) ? '' : null;
      return a[0] === 'rev-list' && a[1] === '--no-merges' && a.at(-1) !== tip ? tip : '';
    };
    return followerPrs(project, state, { git, gh, door: null });
  };
  sweep(A); sweep(B); sweep(C, A);
  assert.deepEqual(calls, []); assert.deepEqual(Object.keys(loadDeliverables(state)), [id]);
  assert.equal(sweep(C)[0].status, 'opened'); assert.deepEqual(calls, ['list', 'create']);
  assert.equal(Object.values(loadDeliverables(state)).at(-1).data.source, 'hand');
});
