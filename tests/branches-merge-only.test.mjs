// RM-b-87 S11 (solve-shack, 2026-12-03): a branch whose only commits ahead of main are merge commits (the merge queue's "merge: main into
// <lane>") read "archived and its work is not on main": git cherry leaves merges out, so its answer was empty. The branch scan now counts
// such a tip merged when merging it into main changes nothing; an evil merge (a change of its own main lacks) stays unmerged. The run
// reader (scanRuns) keeps its answers for the same repo. Synthetic repo in a temp dir (mkTmp), no live state.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { scanBranches, scanRuns, gitA } from '../engine/lib/branches.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
// main: root, the PR merge of norn/mo's one commit, then main moves. norn/mo: that commit, then main merged in (its tree = main's).
// norn/evil: the same merge with a file main lacks. norn/open: an ordinary commit main lacks.
function setup() {
  const repo = path.join(mkTmp('brmo-'), 'repo'), M = { 'r.txt': 'r\n', 'a.txt': 'a\n', 'm.txt': 'm\n' };
  const sha = fastRepo(repo, [
    { ref: 'main', msg: 'root', files: { 'r.txt': 'r\n' } },
    { ref: 'norn/mo', msg: 'feat: a', from: 0, files: { 'a.txt': 'a\n' } },
    { ref: 'main', msg: 'Merge pull request #44 from x/norn/mo', from: 0, merge: [1], files: { 'a.txt': 'a\n' } },
    { ref: 'main', msg: 'main moves', from: 2, files: { 'm.txt': 'm\n' } },
    { ref: 'norn/mo', msg: 'merge: main into norn/mo (mergeq update)', from: 1, merge: [3], files: M },
    { ref: 'norn/evil', msg: 'merge: main into norn/evil', from: 1, merge: [3], files: { ...M, 'evil.txt': 'a fix main lacks\n' } },
    { ref: 'norn/open', msg: 'feat: o', from: 3, files: { 'o.txt': 'o\n' } },
  ]);
  return { repo, sha };
}

test('scanBranches: a merge-only branch whose merge changes nothing is merged; an evil merge and an ordinary branch are not; the answer is memoised', async () => {
  const { repo } = setup(), memo = {};
  const by = f => Object.fromEntries(f.refs.map(r => [r.name, r]));
  const r = by(await scanBranches(repo, { git: gitA, gh: null, memo }));
  assert.equal(r['norn/mo'].ahead, 1, 'one merge commit ahead of main');
  assert.equal(r['norn/mo'].merged, true, 'merging it into main gives main\'s own tree');
  assert.equal(r['norn/mo'].how, 'merge commits only, main unchanged');
  assert.equal(r['norn/evil'].merged, false, 'the evil merge carries a change main lacks');
  assert.equal(r['norn/open'].merged, false, 'an ordinary unmerged branch');
  assert.equal(memo.merged[r['norn/mo'].local.sha], 'merge commits only, main unchanged', 'kept per tip (main only grows)');
  assert.equal(memo.not[r['norn/evil'].local.sha], memo.not[r['norn/open'].local.sha], 'asked again only when main moves');
  // a warm scan asks git nothing for these tips: no cherry, no merge-tree
  const asked = [], spy = (a, c) => { asked.push(a[0]); return gitA(a, c); };
  const again = by(await scanBranches(repo, { git: spy, gh: null, memo }));
  assert.equal(again['norn/mo'].how, 'merge commits only, main unchanged');
  assert.equal(again['norn/evil'].merged, false);
  assert.deepEqual(asked.filter(a => a === 'cherry' || a === 'merge-tree'), []);
});

test('scanRuns keeps its answers for the same repo: a merge-only run made none of its own, an ordinary one is not on main', async () => {
  const { repo, sha } = setup(), main_sha = sha[3];
  const run = (id, base, head) => ({ id, kind: 'run', state: 'exited', data: { lane: id.toLowerCase(), base }, end: { head } });
  const out = await scanRuns(repo, [run('RUN-mo', sha[1], sha[4]), run('RUN-evil', sha[1], sha[5]), run('RUN-open', sha[3], sha[6])], { git: gitA, main_sha });
  assert.equal(out['RUN-mo'].on_main, 'none');
  assert.equal(out['RUN-evil'].on_main, 'none', 'merges are never a run\'s own commits');
  assert.equal(out['RUN-open'].on_main, 'no');
  assert.equal(out['RUN-open'].own, 1);
});
