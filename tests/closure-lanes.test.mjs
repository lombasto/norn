// run-closure S3 (SPEC 2.3), moved to the lane's one answer (lane-state S3a): a stopped lane by where its run's work is - a reviewed one
// that left nothing off main is finished and waits for your Archive (no deliverable landed it, so no rule fact: the tick does not archive
// it), an unreviewed one waits for the controller's ruling. The rest of these lanes are rows of tests/lane-state.test.mjs: 47c (reviewed,
// no commit), 6a (unreviewed, commits on main), 9 (commits off main), 48a / 49 (no git facts read); RM-b-87 S7's lane of another home,
// never archived here, is 3 / 37a / 37b / 43 (no run known, landed there, a run queued there, its branch on main), and an empty lane of
// this home 20a. Fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { laneFixture, NOW } from './helpers/lane-fixture.mjs';
import { laneSnap, laneState, tickArchives } from '../engine/lib/lanestate.mjs';
import { cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const M = 'c'.repeat(40), said = ({ state, reason, who, group, acts, facts }) => ({ state, reason, who, group, acts, facts: facts.map(({ key, run, words }) => ({ key, run, words })) });
const stopped = (own, { review = true } = {}) => laneFixture(b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'kill criterion', branch: 'norn/b/x' });
  b.git(-5, { [r1]: own }); if (review) b.review(r1, ['DEC-7']); b.stages('x', []); });

test('a stopped, reviewed lane whose commits are on main is finished and waits for your Archive: no deliverable landed it, the tick leaves it', () => {
  const st = laneState(laneSnap(stopped({ own: 2, on_main: 'yes', how: 'on main', took: { sha: M, at: null, pr: null }, reachable: true }).world, 'x'));
  assert.deepEqual(said(st), { state: 'finished', reason: `Finished: S1 landed as ${M.slice(0, 8)} (RUN-1, stopped; DEC-7)`, who: 'you', group: 'today', acts: ['archive'],
    facts: [{ key: 'work', run: 'RUN-1', words: `landed as ${M.slice(0, 8)} (stopped; DEC-7)` }] });
  assert.equal(tickArchives(st, NOW), false, 'no rule fact: the owner archives it, never the tick');
});

test('the same lane unreviewed, its run made no commit: it waits for the controller\'s ruling, never archived', () => {
  const st = laneState(laneSnap(stopped({ own: 0, on_main: 'none', how: null, took: null, reachable: true }, { review: false }).world, 'x'));
  assert.deepEqual(said(st), { state: 'stopped', reason: 'RUN-1 stopped: kill criterion; it made no commit; waits for the controller\'s ruling', who: 'the controller', group: 'stopped', acts: [],
    facts: [{ key: 'work', run: 'RUN-1', words: 'it made no commit; waits for the controller\'s ruling' }] });
});
