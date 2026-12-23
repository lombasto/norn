// git-perf S1: engine/lib/gitfacts.mjs answers the hot paths' git questions without a process where it can: a worktree's HEAD and a
// ref's sha from the files (loose, packed-refs, detached, a linked worktree), sha facts memoized in <common>/norn-memo.json, and the
// queue walk's touched list reused inside its TTL for the same (tip, base). Synthetic repos in temp dirs only; no live state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { headOf, shaOf, mergeBase, saveMemos, worktreeFacts, isAncestorOf, sizeOnly, dirtyLines, dirtyLinesAsync, gitOut } from '../engine/lib/gitfacts.mjs';
import * as gf from '../engine/lib/gitfacts.mjs';
import { pathKey } from '../engine/lib/config.mjs';
import { workOnMain } from '../engine/lib/dlvgit.mjs';
import { laneConflicts } from '../engine/lib/overlap.mjs';
import { landCheck } from '../engine/lib/deliverables.mjs';
import { scanBranches } from '../engine/lib/branches.mjs';
import { classify } from '../engine/lib/slop/sweep.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };

// main (2 commits, "pushed" as origin/main) + a linked worktree on feat/x with one commit of its own
function setup() {
  const repo = mkTmp('meta-gf-repo-');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'a.txt', 'a\n', 'a');
  const m = commit(repo, 'b.txt', 'b\n', 'b');
  g(repo, 'update-ref', 'refs/remotes/origin/main', m);
  const wt = path.join(mkTmp('meta-gf-wt-'), 'x');
  g(repo, 'worktree', 'add', '-q', '-b', 'feat/x', wt, 'main');
  const x = commit(wt, 'x.txt', 'x\n', 'x');
  return { repo, wt, m, x };
}

test('headOf / shaOf read HEAD and refs from the files: loose, packed-refs, a linked worktree, detached - the same answers as git', () => {
  const s = setup();
  assert.deepEqual([headOf(s.repo).branch, headOf(s.repo).sha], ['main', s.m]);
  assert.deepEqual([headOf(s.wt).branch, headOf(s.wt).sha], ['feat/x', s.x], 'a linked worktree: its own HEAD, the common refs');
  assert.equal(pathKey(headOf(s.wt).common), pathKey(path.join(s.repo, '.git')), 'any spelling (8.3 short name)');
  assert.equal(shaOf(s.wt, 'refs/remotes/origin/main'), s.m);
  g(s.repo, 'pack-refs', '--all');
  assert.ok(!fs.existsSync(path.join(s.repo, '.git', 'refs', 'heads', 'feat', 'x')), 'packed: no loose ref left');
  assert.equal(headOf(s.wt).sha, s.x, 'from packed-refs');
  assert.equal(shaOf(s.repo, 'refs/remotes/origin/main'), s.m);
  assert.equal(shaOf(s.repo, 'refs/heads/none'), null);
  g(s.wt, 'checkout', '-q', '--detach', 'HEAD~1');
  assert.deepEqual([headOf(s.wt).branch, headOf(s.wt).sha], ['HEAD', s.m], 'detached: as `rev-parse --abbrev-ref HEAD`');
  assert.equal(headOf(mkTmp('meta-gf-none-')), null, 'no checkout');
});

// a trial merge stores its tree and every file with conflict marks, the squash check a commit: 102 MB of such files and 10,000 such commits lay in one PC's two repos
test('no trial merge and no squash check leaves an object in the repo', async () => {
  const { repo } = setup(), objects = () => fs.readdirSync(path.join(repo, '.git', 'objects'), { recursive: true }).length, on = (b, from) => g(repo, 'checkout', '-q', '-b', b, from);
  on('one', 'main~1'); const one = commit(repo, 'c.txt', 'one\n', 'one');
  on('two', 'main~1'); const two = commit(repo, 'c.txt', 'two\n', 'two');
  on('squashed', 'main'); commit(repo, 'd.txt', '1\n', 'd1'); const squashed = commit(repo, 'd.txt', '1\n2\n', 'd2');
  on('merges', 'main~1'); g(repo, 'merge', '-q', '--no-ff', '-m', 'merge: main into merges', 'main'); const merges = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--squash', 'squashed'); g(repo, 'commit', '-q', '-m', 'squashed (#1)'); commit(repo, 'a.txt', 'next\n', 'next');
  const n = objects(), state = mkTmp('meta-gf-state-');
  assert.deepEqual([squashed, merges, one].map(t => workOnMain(repo, t)), [true, true, false]);
  assert.deepEqual(Object.values(laneConflicts(state, repo, [[one, two]], { now: 1 })), [{ ts: 1, conflict: true, files: ['c.txt'] }]);
  assert.deepEqual(landCheck(repo, two, { ref: 'main', ahead: [{ dlv: 'DLV-1', lane: 'one', tip: one }] }), { main: [], after: [{ dlv: 'DLV-1', lane: 'one', files: ['c.txt'] }] });
  assert.equal((await scanBranches(repo, { gh: null })).refs.find(r => r.name === 'merges').how, 'merge commits only, main unchanged');
  assert.deepEqual(classify(repo, 'one', g(repo, 'rev-parse', 'one^{tree}'), two), { kind: 'real', conflicts: true });
  assert.equal(objects(), n);
});

test('mergeBase is memoized by sha in <common>/norn-memo.json; worktreeFacts reuses the touched list inside its TTL only', () => {
  const s = setup(), common = headOf(s.wt).common;
  assert.equal(mergeBase(s.wt, common, s.x, s.m), s.m);
  saveMemos();
  const file = path.join(common, 'norn-memo.json'), memo = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(memo[`mb ${[s.x, s.m].sort().join(' ')}`].v, s.m, 'the answer is in the file, keyed by the two shas');
  const f0 = worktreeFacts(s.wt, { ttlMs: 60000 });
  assert.deepEqual([f0.branch, f0.tip, f0.base, f0.touched, f0.commits], ['feat/x', s.x, s.m, ['x.txt'], 1]);
  fs.writeFileSync(path.join(s.wt, 'a.txt'), 'edited\n');   // an uncommitted tracked edit
  assert.deepEqual(worktreeFacts(s.wt, { ttlMs: 60000 }).touched, ['x.txt'], 'inside the TTL, same tip and base: reused');
  assert.deepEqual(worktreeFacts(s.wt, { ttlMs: 60000, now: Date.now() + 120000 }).touched, ['a.txt', 'x.txt'], 'past the TTL: read again');
  fs.writeFileSync(path.join(s.wt, 'b.txt'), 'edited\n');
  assert.deepEqual(worktreeFacts(s.wt).touched, ['a.txt', 'b.txt', 'x.txt'], 'no TTL (the claim door): always fresh');
  const y = commit(s.wt, 'y.txt', 'y\n', 'y');
  const f1 = worktreeFacts(s.wt, { ttlMs: 60000 });
  assert.deepEqual([f1.tip, f1.commits, f1.touched.includes('y.txt')], [y, 2, true], 'a new tip: read again, inside the TTL too');
});

test('isAncestorOf keeps only git\'s own yes / no: a sha the repo does not have yet reads false and is asked again once it is fetched', () => {
  const s = setup(), common = headOf(s.repo).common, other = mkTmp('meta-gf-other-');
  g(other, 'clone', '-q', s.repo, '.'); g(other, 'config', 'commit.gpgsign', 'false');
  const c = commit(other, 'c.txt', 'c\n', 'c');   // a child of main, only in the other clone
  assert.equal(isAncestorOf(s.repo, common, s.m, c), false, 'git exits 128 (no such commit here): no answer, false now');
  g(s.repo, 'fetch', '-q', other, 'main');
  assert.equal(isAncestorOf(s.repo, common, s.m, c), true, 'asked again: the two shas were never memoized as "no"');
});

test('worktreeFacts ahead: a worktree 0 commits ahead of main starts no diff (touched []); one commit ahead is diffed as before', () => {
  const s = setup(), common = headOf(s.wt).common, file = path.join(common, 'norn-memo.json'), key = `wt ${pathKey(s.wt)}`;
  g(s.wt, 'reset', '-q', '--hard', s.m);   // the recent lane's branch is back on main: 0 commits ahead
  fs.writeFileSync(path.join(s.wt, 'a.txt'), 'edited\n');   // an uncommitted tracked edit a diff would report
  assert.deepEqual(worktreeFacts(s.wt, { ahead: true }), { branch: 'feat/x', tip: s.m, base: s.m, touched: [], commits: 0 });
  saveMemos();
  assert.ok(!(key in JSON.parse(fs.readFileSync(file, 'utf8'))), 'no diff ran: the touched list was never read, so none is memoized');
  assert.deepEqual(worktreeFacts(s.wt).touched, ['a.txt'], 'without ahead (the other callers): diffed as today');
  const y = commit(s.wt, 'y.txt', 'y\n', 'y'), f = worktreeFacts(s.wt, { ahead: true });
  assert.deepEqual([f.tip, f.commits, f.touched], [y, 1, ['a.txt', 'y.txt']], 'ahead and 1 commit: the same diff');
});

// stat-dirty S1 (RUN-b-2687): a file committed with CRLF under `eol=lf`, then turned back to LF, is ` M` to `git status` (the index holds
// the CRLF size) beside an empty `git diff`: sizeOnly names it, through the caller's git, so the path to main and the end record count it clean
function sizeRepo() {
  const repo = mkTmp('meta-gf-size-');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, '.gitattributes', '* text=auto eol=lf\n', 'attrs'); commit(repo, 'g.txt', 'g\n', 'g');
  commit(repo, 'f.txt', 'a\r\nb\r\n', 'crlf'); fs.writeFileSync(path.join(repo, 'f.txt'), 'a\nb\n');
  return repo;
}
const status = (repo, ...a) => execFileSync('git', ['-C', repo, 'status', ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).split('\n').filter(Boolean);
const runOf = repo => { const run = args => { run.calls.push(args); return gitOut(repo, args); }; run.calls = []; return run; };

test('stat-dirty: a size-only file - `git status --porcelain` names it and sizeOnly gives it back, for v1 lines and for v2 lines', () => {
  const repo = sizeRepo(), v1 = status(repo, '--porcelain'), v2 = status(repo, '--porcelain=v2', '--branch'), run = runOf(repo);
  assert.deepEqual(v1, [' M f.txt'], 'git calls it modified'); assert.equal(g(repo, 'diff', '--name-only'), '', 'its content is the index blob');
  assert.deepEqual([...sizeOnly(v1, run)], ['f.txt']);
  assert.deepEqual([...sizeOnly(v2, run, { v2: true })], ['f.txt']);
  assert.equal(run.calls.length, 2, 'one second call per read');
});

test('stat-dirty: a file whose content changed is not given back', () => {
  const repo = sizeRepo(); fs.writeFileSync(path.join(repo, 'f.txt'), 'a\nc\n');
  assert.deepEqual([...sizeOnly(status(repo, '--porcelain'), runOf(repo))], []);
  assert.deepEqual([...sizeOnly(status(repo, '--porcelain=v2'), runOf(repo), { v2: true })], []);
});

test('stat-dirty: a staged change, a deleted file and an untracked file never reach the second call; no ` M` entry, no second call', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.repo, 'a.txt'), 'a2\n'); g(s.repo, 'add', 'a.txt'); fs.rmSync(path.join(s.repo, 'b.txt')); fs.writeFileSync(path.join(s.repo, 'u.txt'), 'u');
  for (const [lines, v2] of [[status(s.repo, '--porcelain'), false], [status(s.repo, '--porcelain=v2', '--branch'), true]]) {
    assert.equal(lines.filter(l => !l.startsWith('#')).length, 3, lines.join('|'));
    const run = runOf(s.repo); assert.deepEqual([...sizeOnly(lines, run, { v2 })], []); assert.equal(run.calls.length, 0, lines.join('|'));
  }
  const run = runOf(s.wt);
  assert.deepEqual([...sizeOnly(status(s.wt, '--porcelain'), run)], [], 'a clean worktree'); assert.deepEqual([...sizeOnly(['MM f.txt'], run)], [], 'staged and changed');
  assert.equal(run.calls.length, 0);
});

test('stat-dirty: the second call fails (a non-zero exit, a timeout, no answer) - an empty Set: never clean on a failed read', () => {
  const repo = sizeRepo();
  assert.deepEqual([...sizeOnly(status(repo, '--porcelain'), () => null)], []);
  assert.deepEqual([...sizeOnly(status(repo, '--porcelain=v2'), () => null, { v2: true })], []);
});

// stat-dirty S2: the readers that only judge "is this worktree dirty" (the archive's verdict, the stale test, the branch scan, the Done
// check) take the status lines less the size-only ones; a file whose content changed and an untracked file stay
test('stat-dirty S2: dirtyLines drops the size-only line and keeps a content change and an untracked file - v1, v2 and `-z` lines', () => {
  const repo = sizeRepo(), run = runOf(repo); fs.writeFileSync(path.join(repo, 'g.txt'), 'changed\n'); fs.writeFileSync(path.join(repo, 'u.txt'), 'u');
  assert.deepEqual(dirtyLines(status(repo, '--porcelain'), run), [' M g.txt', '?? u.txt']);
  assert.deepEqual(dirtyLines(status(repo, '--porcelain=v2'), run, { v2: true }).map(l => l.split(' ').pop()), ['g.txt', 'u.txt']);
  const z = status(repo, '--porcelain', '-z', '--untracked-files=all').join('\n').split('\0').filter(Boolean);
  assert.deepEqual(z, [' M f.txt', ' M g.txt', '?? u.txt'], 'the Done check\'s `-z` entries: v1 lines, NUL-split');
  assert.deepEqual(dirtyLines(z, run), [' M g.txt', '?? u.txt']);
  assert.equal(run.calls.length, 3, 'one second call per read');
  assert.deepEqual(dirtyLines(z, () => null), z, 'a failed second call drops nothing');
  const none = runOf(repo); assert.deepEqual(dirtyLines(['?? u.txt', 'A  n.txt'], none), ['?? u.txt', 'A  n.txt']); assert.equal(none.calls.length, 0, 'no ` M` line, no second call');
});

test('stat-dirty S2: dirtyLinesAsync is the same rule through an async git (the branch scan\'s)', async () => {
  const repo = sizeRepo(); fs.writeFileSync(path.join(repo, 'g.txt'), 'changed\n');
  const calls = [], run = async args => { calls.push(args); return gitOut(repo, args); };
  assert.deepEqual(await dirtyLinesAsync(status(repo, '--porcelain'), run), [' M g.txt']);
  assert.deepEqual(await dirtyLinesAsync(status(repo, '--porcelain=v2'), run, { v2: true }).then(ls => ls.map(l => l.split(' ').pop())), ['g.txt']);
  assert.equal(calls.length, 2);
  assert.deepEqual(await dirtyLinesAsync(status(repo, '--porcelain'), async () => null), [' M f.txt', ' M g.txt'], 'a failed second call drops nothing');
  assert.deepEqual(await dirtyLinesAsync(['?? u.txt'], run), ['?? u.txt']); assert.equal(calls.length, 2, 'no ` M` line, no second call');
});

test('stat-dirty S2: gitOut with trim: false keeps the first status line\'s leading space - trimmed, ` M f.txt` reads `M f.txt` and is never asked', () => {
  const repo = sizeRepo(), raw = gitOut(repo, ['status', '--porcelain'], { trim: false }), cut = gitOut(repo, ['status', '--porcelain']);
  assert.equal(raw, ' M f.txt\n'); assert.equal(cut, 'M f.txt');
  assert.deepEqual(dirtyLines(raw.split('\n').filter(Boolean), runOf(repo)), [], 'untrimmed: the size-only file is clean');
  const run = runOf(repo); assert.deepEqual(dirtyLines([cut], run), ['M f.txt'], 'trimmed: a staged change to git\'s letters'); assert.equal(run.calls.length, 0);
});

// run-own-commits S3: a run's stored diff is the lines its own commits changed (ownRevs), each commit's numstat summed - never what a
// merge of main brought in. The runner is the caller's git (args -> stdout | null), here gitOut in the worktree.
const ownOf = wt => args => gitOut(wt, args), OM = 'refs/remotes/origin/main';
const mainMoves = (s, file, text) => { g(s.repo, 'checkout', '-q', 'main'); const m = commit(s.repo, file, text, file); g(s.repo, 'update-ref', OM, m); return m; };

test('ownDiff: a run that merged main and then committed counts its own commit\'s lines, not main\'s', () => {
  const s = setup(), base = headOf(s.wt).sha;
  mainMoves(s, 'm.txt', '1\n2\n3\n');
  g(s.wt, 'merge', '-q', '--no-edit', OM);
  commit(s.wt, 'y.txt', 'y\nz\n', 'y');
  assert.deepEqual(gf.ownDiff(ownOf(s.wt), 'HEAD', base, shaOf(s.wt, OM)), { files: 1, added: 2, removed: 0 });
  assert.match(g(s.wt, 'diff', '--shortstat', `${base}..HEAD`), /^2 files changed/, 'what is stored today: main\'s file too');
});

test('ownDiff: a run that only took main, by a merge commit or by a fast-forward, has no line of its own', () => {
  const s = setup(), base = headOf(s.wt).sha;
  const wt2 = path.join(mkTmp('meta-gf-wt-'), 'y');
  g(s.repo, 'worktree', 'add', '-q', '-b', 'feat/y', wt2, 'main');
  const base2 = headOf(wt2).sha;
  mainMoves(s, 'm.txt', '1\n2\n3\n');
  g(s.wt, 'merge', '-q', '--no-edit', OM);
  assert.equal(g(s.wt, 'rev-list', '--count', '--merges', `${base}..HEAD`), '1', 'a merge commit');
  assert.deepEqual(gf.ownDiff(ownOf(s.wt), 'HEAD', base, shaOf(s.wt, OM)), { files: 0, added: 0, removed: 0 });
  g(wt2, 'merge', '-q', '--ff-only', OM);
  assert.equal(headOf(wt2).sha, shaOf(wt2, OM), 'a fast-forward');
  assert.deepEqual(gf.ownDiff(ownOf(wt2), 'HEAD', base2, shaOf(wt2, OM)), { files: 0, added: 0, removed: 0 });
});

test('ownDiff: two commits on one file count each commit\'s lines and the file once; a binary file is a file with 0 lines', () => {
  const s = setup(), base = headOf(s.wt).sha;
  commit(s.wt, 'f.txt', 'a\nb\n', 'f1');
  commit(s.wt, 'f.txt', 'a\nc\nd\n', 'f2');
  fs.writeFileSync(path.join(s.wt, 'bin.dat'), Buffer.from([0, 1, 2, 0, 255, 0]));
  g(s.wt, 'add', 'bin.dat'); g(s.wt, 'commit', '-q', '-m', 'bin');
  assert.deepEqual(gf.ownDiff(ownOf(s.wt), 'HEAD', base, shaOf(s.wt, OM)), { files: 2, added: 4, removed: 1 }, 'f.txt +2, then +2 -1; bin.dat 0 lines');
});

test('ownDiff: no origin main ref: the commits past the base alone; a base git does not know: null', () => {
  const s = setup();
  g(s.repo, 'update-ref', '-d', OM);
  assert.equal(shaOf(s.wt, OM), null);
  assert.deepEqual(gf.ownDiff(ownOf(s.wt), 'HEAD', s.m, shaOf(s.wt, OM)), { files: 1, added: 1, removed: 0 }, 'x.txt, the one commit past main\'s');
  assert.equal(gf.ownDiff(ownOf(s.wt), 'HEAD', 'f'.repeat(40), null), null);
});
