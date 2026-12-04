// norn-version S1 (RM-b-91): one source of Norn's version - engine/VERSION (semver), read with the checkout's short HEAD sha and commit
// date in one git call cached per process (lib/version.mjs nornVersion); diskSha reads HEAD again, async (the dashboard's "update" mark);
// `norn --version` / `norn version` print it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nornVersion, diskSha, sameSha, NORN_ROOT } from '../engine/lib/version.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const checkout = (v = '1.2.3') => { const d = mkTmp('meta-version-'); fs.mkdirSync(path.join(d, 'engine')); fs.writeFileSync(path.join(d, 'engine', 'VERSION'), v + '\n');
  git(d, 'init', '-q'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'one'); return d; };

test('engine/VERSION is one semver line, and NORN_ROOT is this checkout', () => {
  assert.equal(NORN_ROOT, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  assert.match(fs.readFileSync(path.join(NORN_ROOT, 'engine', 'VERSION'), 'utf8'), /^\d+\.\d+\.\d+\n?$/);
});

test('nornVersion: the VERSION text, the short HEAD sha and its commit date; cached per process', () => {
  const d = checkout(), v = nornVersion(d);
  assert.deepEqual(v, { version: '1.2.3', sha: git(d, 'log', '-1', '--format=%h'), date: git(d, 'log', '-1', '--format=%cd', '--date=short') });
  assert.match(v.date, /^\d{4}-\d{2}-\d{2}$/);
  fs.writeFileSync(path.join(d, 'engine', 'VERSION'), '1.3.0\n'); git(d, 'commit', '-qam', 'two');
  assert.deepEqual(nornVersion(d), v, 'the code this process started with, not the disk now');
});

test('nornVersion never throws: no git gives sha and date null; no VERSION gives version null', () => {
  const d = mkTmp('meta-version-nogit-'); fs.mkdirSync(path.join(d, 'engine')); fs.writeFileSync(path.join(d, 'engine', 'VERSION'), '0.4.0\n');
  assert.deepEqual(nornVersion(d), { version: '0.4.0', sha: null, date: null });
  assert.deepEqual(nornVersion(path.join(d, 'gone')), { version: null, sha: null, date: null });
});

test('diskSha reads HEAD now (async, never cached); null without git; sameSha ignores the abbreviation length', async () => {
  const d = checkout(), first = nornVersion(d).sha;
  assert.equal(await diskSha(d), first);
  git(d, 'commit', '-q', '--allow-empty', '-m', 'two');
  const now = await diskSha(d);
  assert.equal(now, git(d, 'log', '-1', '--format=%h')); assert.ok(!sameSha(now, first));
  assert.equal(await diskSha(mkTmp('meta-version-nogit-')), null);
  assert.ok(sameSha('abc1234', 'abc1234def')); assert.ok(!sameSha('abc1234', null)); assert.ok(!sameSha('abc1234', 'abc1235'));
});

test('norn --version and norn version print norn <version> (<sha>, <date>)', () => {
  const v = nornVersion(NORN_ROOT);
  for (const a of ['--version', 'version']) {
    const out = [];
    assert.equal(main([a], {}, s => out.push(s), () => {}), 0, a);
    assert.deepEqual(out, [`norn ${v.version} (${v.sha}, ${v.date})`], a);
  }
});
