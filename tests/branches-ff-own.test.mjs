// RM-b-87 S12 (CHECK-C1 round 2 R7 F16): RUN-b-1505 made no commit, but its worktree branch was fast-forwarded to origin/main during the
// run, and main stood on that very commit: scanRuns read base..head (164 of main's commits) as its own, on main, and the roadmap read the
// stage landed. Main as it was when the run ended comes from main's reflog (every fetch logs origin/main): its commits are never the run's.
// Synthetic repo in a temp dir (mkTmp), no live state.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scanRuns, gitA } from '../engine/lib/branches.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const T = 1_790_000_000;   // epoch seconds: the fetch at T+100, the runs end at T+200, main lands B's branch at T+300
// one ref move logged at epoch t (the reflog entry takes the committer date), as a fetch or a local fast-forward writes it
const move = (repo, ref, sha, t, msg) => { const r = spawnSync('git', ['update-ref', '-m', msg, ref, sha], { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: `${t} +0000` }, windowsHide: true }); assert.equal(r.status, 0, String(r.stderr)); };
const run = (id, base, head, end = T + 200) => ({ id, kind: 'run', state: 'exited', data: { lane: 'q', base }, end: { head }, history: [{ ev: 'start', ts: new Date((T + 150) * 1000).toISOString() }, { ev: 'end', ts: new Date(end * 1000).toISOString() }] });

// main: root, then 3 commits of other lanes. Both runs start on root (their base); their branch fast-forwards to main's 3rd (origin/main
// fetched at T+100). Run A stops there; run B commits twice, and main later fast-forwards to B's head (a local land at T+300).
function setup() {
  const repo = path.join(mkTmp('brffo-'), 'repo');
  const sha = fastRepo(repo, [
    { ref: 'main', msg: 'root', files: { 'r.txt': 'r\n' }, at: T },
    { ref: 'main', msg: 'feat: x1', from: 0, files: { 'x1.txt': '1\n' }, at: T + 10 },
    { ref: 'main', msg: 'feat: x2', from: 1, files: { 'x2.txt': '2\n' }, at: T + 20 },
    { ref: 'main', msg: 'Merge pull request #9 from x/norn/x', from: 2, merge: [0], files: {}, at: T + 30 },
    { ref: 'norn/q', msg: 'feat: q1', from: 3, files: { 'q1.txt': '1\n' }, at: T + 160 },
    { ref: 'norn/q', msg: 'feat: q2', from: 4, files: { 'q2.txt': '2\n' }, at: T + 170 },
  ]);
  move(repo, 'refs/remotes/origin/main', sha[3], T + 100, 'fetch origin: fast-forward');
  return { repo, sha };
}

test('a run whose branch was fast-forwarded to main and made no commit has none of its own and lands nothing', async () => {
  const { repo, sha } = setup();
  const out = await scanRuns(repo, [run('RUN-A', sha[0], sha[3])], { git: gitA, main_sha: sha[3], main_log: 'refs/remotes/origin/main' });
  assert.equal(out['RUN-A'].own, 0, 'main\'s 2 commits fast-forwarded in are not the run\'s');
  assert.equal(out['RUN-A'].on_main, 'none');
  assert.equal(out['RUN-A'].took, null, 'it landed nothing');
});

test('a run with 2 commits of its own after a fast-forward counts 2, also once main fast-forwards to its head', async () => {
  const { repo, sha } = setup(), main_log = 'refs/remotes/origin/main', memo = {};
  const before = await scanRuns(repo, [run('RUN-B', sha[0], sha[5])], { git: gitA, main_sha: sha[3], main_log, memo });
  assert.equal(before['RUN-B'].own, 2);
  assert.equal(before['RUN-B'].on_main, 'no');
  move(repo, 'refs/heads/main', sha[5], T + 300, 'merge norn/q: Fast-forward');
  move(repo, 'refs/remotes/origin/main', sha[5], T + 310, 'fetch origin: fast-forward');
  const after = await scanRuns(repo, [run('RUN-B', sha[0], sha[5])], { git: gitA, main_sha: sha[5], main_log, memo: {} });   // a cold scan: no count from before it landed
  assert.equal(after['RUN-B'].own, 2, 'main at the run\'s end held the 2 commits before it, not the run\'s');
  assert.equal(after['RUN-B'].on_main, 'yes');
  assert.equal(after['RUN-B'].took.sha, sha[5]);
});

// 23 December: 829 of 834 runs read "taken by <their own last commit>", at a time before the run had ended: the lane's next run had committed on
// top of it before the merge, and git's empty answer was read as "main took the head itself"
test('a run whose branch went on before its merge was taken by that merge, at its time, under its number; an answer git failed to give is not kept', async () => {
  const repo = path.join(mkTmp('brffo-'), 'repo');
  const sha = fastRepo(repo, [
    { ref: 'main', msg: 'root', files: { 'r.txt': 'r\n' }, at: T },
    { ref: 'norn/q', msg: 'feat: q1', from: 0, files: { 'q1.txt': '1\n' }, at: T + 10 },   // the run ends here
    { ref: 'norn/q', msg: 'feat: q2', from: 1, files: { 'q2.txt': '2\n' }, at: T + 20 },   // the lane's next run
    { ref: 'main', msg: 'fix: other work (#6)', from: 0, files: { 'x.txt': 'x\n' }, at: T + 25 },
    { ref: 'main', msg: 'Merge pull request #7 from x/norn/q', from: 3, merge: [2], files: { 'q1.txt': '1\n', 'q2.txt': '2\n' }, at: T + 30 },
    { ref: 'main', msg: 'fix: later work (#8)', from: 4, files: { 'y.txt': 'y\n' }, at: T + 40 },
  ]);
  const k = `own ${sha[0]} ${sha[1]}`, runs = [run('RUN-C', sha[0], sha[1], T + 15)], want = { own: 1, on_main: 'yes', how: 'on main', took: { sha: sha[4], at: new Date((T + 30) * 1000).toISOString(), pr: 7 }, reachable: true };
  const memo = { runs: { [k]: { v: { ...want, took: { sha: sha[1], at: null, pr: null } }, main: sha[5], r: 3 } } };   // what the rule before kept
  const deaf = (args, cwd) => (args.includes('--ancestry-path') ? Promise.resolve(null) : gitA(args, cwd));
  assert.equal((await scanRuns(repo, runs, { git: deaf, main_sha: sha[5], memo }))['RUN-C'].on_main, 'unknown');
  assert.equal(memo.runs[k].r, 3, 'nothing kept of it');
  assert.deepEqual((await scanRuns(repo, runs, { git: gitA, main_sha: sha[5], memo }))['RUN-C'], want);
});

test('a yes an older rule kept is asked again: RUN-b-1505\'s memo read 164 own, on main', async () => {
  const { repo, sha } = setup(), k = `own ${sha[0]} ${sha[3]}`;
  const memo = { runs: { [k]: { v: { own: 2, on_main: 'yes', how: 'on main', took: { sha: sha[3], at: null, pr: null }, reachable: true }, main: sha[3], r: 2 } } };
  const out = await scanRuns(repo, [run('RUN-A', sha[0], sha[3])], { git: gitA, main_sha: sha[3], main_log: 'refs/remotes/origin/main', memo });
  assert.equal(out['RUN-A'].on_main, 'none');
});
