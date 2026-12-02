// RM-a-92 code-use S8: lib/gitfile.mjs on a fixture repo made here - a file's history (newest first, the lines added and removed,
// across a rename, at most 200 commits), one commit's change to the file, the blame grouped by commit, the cache (no git process at
// the same HEAD and content; a new commit or an uncommitted edit a new answer), a git over its time limit (504), no sync call.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GITFILE, GITRUN, fileHistory, fileCommit, fileBlame, sourceFile } from '../engine/lib/gitfile.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

after(cleanTmp);
const git = (repo, ...a) => execFileSync('git', ['-C', repo, '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', windowsHide: true }).trim();
const put = (repo, f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); };
function repoOf() {
  const repo = path.join(mkTmp('gitfile-'), 'repo'); fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.email', 'a@b.c'); git(repo, 'config', 'user.name', 'Ann'); git(repo, 'config', 'core.autocrlf', 'false');
  return repo;
}
const commit = (repo, msg) => { git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', msg); return git(repo, 'rev-parse', 'HEAD'); };
/** three commits on lib/a.txt, renamed to lib/b.txt in the second, another file changed beside it */
function three() {
  const repo = repoOf();
  put(repo, 'lib/a.txt', 'one\ntwo\nthree\n'); put(repo, 'other.txt', 'x\n'); const c1 = commit(repo, 'first');
  git(repo, 'mv', 'lib/a.txt', 'lib/b.txt'); put(repo, 'other.txt', 'y\n'); const c2 = commit(repo, 'rename it');
  put(repo, 'lib/b.txt', 'one\ntwo\nthree\nTWO more\nfour\n'); const c3 = commit(repo, 'third: two lines');
  put(repo, 'other.txt', 'z\n'); const c4 = commit(repo, 'other only');
  return { repo, c1, c2, c3, c4 };
}

test('history: newest first, the lines added and removed, across the rename (the old path before it)', async () => {
  const { repo, c1, c2, c3 } = three(), h = await fileHistory(repo, 'lib/b.txt');
  assert.equal(h.head, git(repo, 'rev-parse', 'HEAD')); assert.equal(h.truncated, false);
  assert.deepEqual(h.commits.map(c => c.hash), [c3, c2, c1], 'newest first; the commit that touched only other.txt is not listed');
  assert.deepEqual(h.commits.map(c => [c.added, c.removed, c.path]), [[2, 0, 'lib/b.txt'], [0, 0, 'lib/b.txt'], [3, 0, 'lib/a.txt']]);
  const c = h.commits[0]; assert.equal(c.short, c3.slice(0, 7)); assert.equal(c.author, 'Ann'); assert.equal(c.subject, 'third: two lines');
  assert.ok(!Number.isNaN(Date.parse(c.date)) && /^\d{4}-\d\d-\d\dT/.test(c.date), 'an ISO date');
});

test('history: 205 commits -> 200 and truncated', async () => {
  const repo = repoOf(), lines = [];
  for (let i = 0; i < 205; i++) { const d = `n${i}\n`; lines.push(`commit refs/heads/main`, `committer Ann <a@b.c> ${1700000000 + i} +0000`, `data ${`c${i}`.length}`, `c${i}`, `M 644 inline f.txt`, `data ${d.length}`, d); }
  execFileSync('git', ['-C', repo, 'fast-import', '--quiet'], { input: lines.join('\n') + '\n', windowsHide: true }); git(repo, 'reset', '-q', '--hard', 'main');
  const h = await fileHistory(repo, 'f.txt');
  assert.equal(h.commits.length, GITFILE.max_commits); assert.equal(h.truncated, true); assert.equal(h.commits[0].subject, 'c204');
});

test('a commit\'s change: only this file\'s lines; a hash that did not touch it 404, a malformed hash 400', async () => {
  const { repo, c2, c3, c4 } = three(), r = await fileCommit(repo, 'lib/b.txt', c3);
  assert.equal(r.commit.hash, c3); assert.equal(r.truncated, false);
  assert.match(r.diff, /^\+TWO more$/m); assert.match(r.diff, /^\+four$/m); assert.doesNotMatch(r.diff, /other\.txt|^[-+][xyz]$/m, 'only this file');
  const rn = await fileCommit(repo, 'lib/b.txt', c2); assert.match(rn.diff, /rename from lib\/a\.txt|similarity/, 'the rename commit: the file\'s own rename'); assert.doesNotMatch(rn.diff, /other\.txt/);
  await assert.rejects(fileCommit(repo, 'lib/b.txt', c4), e => e.status === 404);
  for (const bad of ['abc', c3.slice(0, 39), c3 + '0', 'g'.repeat(40), 'HEAD']) await assert.rejects(fileCommit(repo, 'lib/b.txt', bad), e => e.status === 400, bad);
});

test('blame: lines 1-3 from one commit are one group, a line changed later its own; lines is the line count', async () => {
  const repo = repoOf();
  put(repo, 'a.mjs', 'l1\nl2\nl3\nl4\nl5\n'); const c1 = commit(repo, 'all five');
  put(repo, 'a.mjs', 'l1\nl2\nl3\nL4\nl5\n'); const c2 = commit(repo, 'line four');
  const b = await fileBlame(repo, 'a.mjs');
  assert.equal(b.lines, 5); assert.equal(b.head, c2);
  assert.deepEqual(b.groups.map(g => [g.from, g.to, g.hash]), [[1, 3, c1], [4, 4, c2], [5, 5, c1]]);
  assert.equal(b.groups[1].subject, 'line four'); assert.equal(b.groups[1].author, 'Ann'); assert.equal(b.groups[1].short, c2.slice(0, 7)); assert.match(b.groups[0].date, /^\d{4}-\d\d-\d\dT/);
});

test('the cache: the same HEAD and content start no git; a new commit and an uncommitted edit give new answers', async () => {
  const { repo } = three();
  await fileHistory(repo, 'lib/b.txt'); await fileBlame(repo, 'lib/b.txt'); await fileCommit(repo, 'lib/b.txt', git(repo, 'rev-parse', 'HEAD~1'));
  const n = GITRUN.started;
  const h1 = await fileHistory(repo, 'lib/b.txt'); await fileBlame(repo, 'lib/b.txt'); await fileCommit(repo, 'lib/b.txt', git(repo, 'rev-parse', 'HEAD~1'));
  assert.equal(GITRUN.started, n, 'no git process at the same HEAD and content');
  put(repo, 'lib/b.txt', 'one\ntwo\nthree\nTWO more\nfour\nfive\n'); const c5 = commit(repo, 'five');
  const h2 = await fileHistory(repo, 'lib/b.txt'); assert.equal(h2.commits[0].hash, c5); assert.equal(h2.commits.length, h1.commits.length + 1);
  put(repo, 'lib/b.txt', 'new top\none\ntwo\nthree\nTWO more\nfour\nfive\n');   // inserted, not committed: HEAD unchanged
  const b = await fileBlame(repo, 'lib/b.txt');
  assert.equal(b.head, c5); assert.equal(b.lines, 7);
  assert.equal(b.groups[0].from, 1); assert.equal(b.groups[0].to, 1); assert.match(b.groups[0].hash, /^0{40}$/, 'the new line is not committed');
  assert.equal(b.groups.at(-1).to, 7, 'the groups cover the current text');
});

test('a git over its time limit: 504 with the reason', async () => {
  const { repo } = three(), dir = mkTmp('fakegit-'), sleeper = path.join(dir, 'git.mjs'); fs.writeFileSync(sleeper, 'setTimeout(() => {}, 60000);\n');
  const was = { ...GITRUN }, t = GITFILE.timeout_ms;
  Object.assign(GITRUN, { cmd: process.execPath, pre: [sleeper] }); GITFILE.timeout_ms = 800;
  try { await assert.rejects(fileHistory(repo, 'other.txt'), e => e.status === 504 && /time|over/i.test(e.message)); }
  finally { Object.assign(GITRUN, { cmd: was.cmd, pre: was.pre }); GITFILE.timeout_ms = t; }
});

test('sourceFile: the viewer\'s guard without a sync call - 403 out of the repo, 413 over 2 MB, 415 not text', async () => {
  const { repo } = three();
  assert.equal((await sourceFile(repo, 'lib/b.txt')).file, 'lib/b.txt');
  for (const bad of ['../x', path.resolve(repo, 'lib/b.txt'), '.git/HEAD', 'C:/x', '/etc/passwd', 'nope.txt', '']) await assert.rejects(sourceFile(repo, bad), e => e.status === 403, bad);
  put(repo, 'big.txt', 'a'.repeat(2 * 1024 * 1024 + 1)); await assert.rejects(sourceFile(repo, 'big.txt'), e => e.status === 413);
  fs.writeFileSync(path.join(repo, 'bin.dat'), Buffer.from([1, 0, 2])); await assert.rejects(sourceFile(repo, 'bin.dat'), e => e.status === 415);
});

test('gitfile.mjs makes no sync git or file call', () => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'lib', 'gitfile.mjs'), 'utf8');
  assert.doesNotMatch(src, /\w+Sync\b|spawnSync|execSync/);
});
