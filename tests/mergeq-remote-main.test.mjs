// b86-gaps gap 3 (the update): `norn mergeq --update` merges the remote's main, not a stale local main of the checkout.
// A bare origin, a clone whose local main is 3 commits behind origin/main after a fetch, and a pushed lane branch. Temp repos only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { autoUpdate } from '../engine/lib/mergeq.mjs';
import { mainTip } from '../engine/lib/mergewt.mjs';
import { mergeConfig } from '../engine/lib/mergecfg.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const fwd = p => String(p).replace(/\\/g, '/');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };

function staleClone() {
  const root = mkTmp('meta-mq-remote-'), origin = path.join(root, 'origin.git'), co = path.join(root, 'co'), other = path.join(root, 'other');
  g(root, 'init', '-q', '--bare', '-b', 'main', origin);
  g(root, 'clone', '-q', origin, co);
  g(co, 'config', 'user.name', 't'); g(co, 'config', 'user.email', 't@t'); g(co, 'config', 'commit.gpgsign', 'false');   // the update's own merge commit runs without GENV: a CI runner has no identity (as tests/mergeq.test.mjs)
  commit(co, 'a.txt', '1', 'one'); g(co, 'push', '-q', 'origin', 'main');
  g(co, 'checkout', '-q', '-b', 'lane'); const tip = commit(co, 'b.txt', '1', 'lane'); g(co, 'push', '-q', 'origin', 'lane'); g(co, 'checkout', '-q', 'main');
  g(root, 'clone', '-q', origin, other);
  for (let i = 0; i < 3; i++) commit(other, 'c.txt', String(i), 'main ' + i);
  g(other, 'push', '-q', 'origin', 'main');
  g(co, 'fetch', '-q', 'origin');   // origin/main moved 3 commits; the checkout's local main was not pulled
  return { root, origin, co: fwd(co), tip, local: g(co, 'rev-parse', 'refs/heads/main'), remote: g(co, 'rev-parse', 'refs/remotes/origin/main') };
}

test('mergeq: mainTip and the update take origin/main over a stale local main', () => {
  const f = staleClone();
  assert.equal(g(f.co, 'rev-list', '--count', `${f.local}..${f.remote}`), '3');
  assert.equal(mainTip(f.co), f.remote, 'the remote main, not the checkout\'s stale local main');
  const cfg = mergeConfig({ name: 't', root: f.co, deliverables: { receipts: [] } });
  const row = { id: 'DLV-1', repo: f.co, branch: 'lane', lane: 'lane', tip: f.tip, behind: 3, rehearsal: { clean: true }, red: null, native: false, native_files: [] };
  const r = autoUpdate(row, { cfg, locksDir: path.join(f.root, 'locks') });
  assert.equal(r.action, 'updated', r.why);
  assert.equal(r.main, f.remote, 'merged origin/main');
  assert.equal(g(f.origin, 'rev-parse', `${r.sha}^2`), f.remote, 'the pushed merge commit\'s second parent is origin/main');
  assert.equal(g(f.origin, 'rev-parse', 'refs/heads/lane'), r.sha);
});
