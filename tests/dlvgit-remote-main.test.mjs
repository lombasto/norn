// b86-gaps gap 3 (the counts): scanRepo's main is the remote's main, so a stale local main of the checkout no longer hides how far a
// branch is behind. A bare origin, a clone whose local main is 3 commits behind origin/main after a fetch, a pushed lane branch made
// from the old main; and a repo with no remote (the local main fallback). Temp repos only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanRepo } from '../engine/lib/dlvgit.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const fwd = p => String(p).replace(/\\/g, '/');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };

test('scanRepo: mainSha and behind count against origin/main over a stale local main', () => {
  const root = mkTmp('meta-dlv-remote-'), origin = path.join(root, 'origin.git'), co = path.join(root, 'co'), other = path.join(root, 'other');
  g(root, 'init', '-q', '--bare', '-b', 'main', origin);
  g(root, 'clone', '-q', origin, co);
  commit(co, 'a.txt', '1', 'one'); g(co, 'push', '-q', 'origin', 'main');
  g(co, 'checkout', '-q', '-b', 'lane'); commit(co, 'b.txt', '1', 'lane'); g(co, 'push', '-q', 'origin', 'lane'); g(co, 'checkout', '-q', 'main');
  g(root, 'clone', '-q', origin, other);
  for (let i = 0; i < 3; i++) commit(other, 'c.txt', String(i), 'main ' + i);
  g(other, 'push', '-q', 'origin', 'main');
  g(co, 'fetch', '-q', 'origin');   // origin/main moved 3 commits; the checkout's local main was not pulled
  const local = g(co, 'rev-parse', 'refs/heads/main'), remote = g(co, 'rev-parse', 'refs/remotes/origin/main');
  assert.notEqual(local, remote);
  const s = scanRepo(fwd(co));
  assert.equal(s.mainSha, remote, 'the remote main, not the checkout\'s stale local main');
  const i = s.info('lane');
  assert.equal(i.behind, 3, 'behind origin/main, which the stale local main hid (0)');
  assert.equal(i.ahead, 1);
  assert.equal(i.merged, false);
});

test('scanRepo: a repo with no remote main counts against the local main', () => {
  const repo = mkTmp('meta-dlv-local-');
  g(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'a.txt', '1', 'one');
  g(repo, 'checkout', '-q', '-b', 'lane'); commit(repo, 'b.txt', '1', 'lane'); g(repo, 'checkout', '-q', 'main');
  commit(repo, 'c.txt', '1', 'two'); const main = commit(repo, 'c.txt', '2', 'three');
  const s = scanRepo(fwd(repo));
  assert.equal(s.mainSha, main);
  assert.equal(s.info('lane').behind, 2);
});
