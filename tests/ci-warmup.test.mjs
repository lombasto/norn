// browser-failfast S2 (CI 48252200659, 48333516819): a failed browser warm-up is tried once more; twice failed, the runner has no browser:
// no browser test file starts, every other file runs, and ONE `BROWSER RED` line fails the suite (exit 1); the --json report names the
// files (nobrowser) for the join. No real browser: the installed one is faked as tests/cdp.test.mjs does it, node under the first row's
// name reached through findBrowser's own env (Windows: ProgramFiles(x86); Linux: the first name on PATH). Node exits 9 on the browser's
// flags, so each try fails in milliseconds. macOS rows are absolute /Applications paths: nothing to fake there.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { BROWSERS } from '../engine/lib/shot.mjs';

after(cleanTmp);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), CI = path.join(REPO, 'engine', 'bin', 'ci-suite.mjs');
const fwd = s => s.split('\\').join('/'), skip = !['win32', 'linux'].includes(process.platform) && 'the browser rows are absolute app paths on macOS';

// a temp folder with the fake browser, a known file, b.test.mjs (a browser test by its comment; its one row writes a marker) and plain.test.mjs
const fixture = () => {
  const t = mkTmp('meta-ci-warmup-'), row = BROWSERS.find(b => b.os === process.platform), env = { ...process.env }, bin = path.join(t, 'bin');
  let exe;
  if (process.platform === 'win32') { const key = Object.keys(env).find(k => k.toLowerCase() === 'programfiles(x86)') || 'ProgramFiles(x86)'; env[key] = bin; exe = path.join(bin, row.path.replace(/^%[^%]+%\//, '')); }
  else { const key = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH'; env[key] = bin + path.delimiter + env[key]; exe = path.join(bin, row.path); }
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  try { fs.linkSync(process.execPath, exe); } catch { fs.copyFileSync(process.execPath, exe); fs.chmodSync(exe, 0o755); }   // another volume: a copy
  const d = fwd(t), marker = `${d}/b-ran`, json = `${d}/report.json`;
  fs.writeFileSync(path.join(t, 'known.txt'), '');
  fs.writeFileSync(path.join(t, 'b.test.mjs'), `// a browser test by its import: import { openPage } from './helpers/cdp.mjs'\nimport test from 'node:test';\nimport fs from 'node:fs';\ntest('b', () => { fs.writeFileSync('${marker}', 'ran'); });\n`);
  fs.writeFileSync(path.join(t, 'plain.test.mjs'), `import test from 'node:test';\ntest('plain', () => {});\n`);
  const run = (...files) => spawnSync(process.execPath, [CI, '--known', `${d}/known.txt`, ...files.map(f => `${d}/${f}`), '--json', json], { cwd: REPO, encoding: 'utf8', env, windowsHide: true, timeout: 120000 });
  return { d, marker, json, run };
};
let two;
const twoFailed = () => two ??= (() => { const f = fixture(); return { ...f, r: f.run('b.test.mjs', 'plain.test.mjs') }; })();

test('ci-suite: the warm-up fails twice - two failed warm-up lines, then ONE BROWSER RED line naming the exe and the files not started; exit 1', { skip, timeout: 150000 }, () => {
  const { r } = twoFailed(), out = r.stdout + r.stderr;
  assert.equal(r.status, 1, out);
  assert.equal((r.stdout.match(/^ci-suite: browser warm-up \d+ ms \(.+\), failed: /gm) ?? []).length, 2, out);
  const red = r.stdout.match(/^BROWSER RED: .*$/gm) ?? [];
  assert.equal(red.length, 1, out);
  assert.match(red[0], /^BROWSER RED: no browser on this runner: \S.* did not open its DevTools port in two starts \(30 s each\); 1 browser test file\(s\) not started$/);
  assert.ok(r.stdout.lastIndexOf('browser warm-up') < r.stdout.indexOf('BROWSER RED'), 'the red line after both tries');
});

test('ci-suite: the warm-up fails twice - the browser file is never started, the plain file runs', { skip, timeout: 150000 }, () => {
  const { r, d, marker } = twoFailed();
  assert.equal(fs.existsSync(marker), false, 'b.test.mjs ran');
  assert.deepEqual([...r.stdout.matchAll(/^ci-suite: start (\S+)/gm)].map(m => m[1]), [`${d}/plain.test.mjs`], r.stdout);
});

test('ci-suite: the warm-up fails twice - the report\'s nobrowser names the browser file, files holds the plain one only', { skip, timeout: 150000 }, () => {
  const { json, d } = twoFailed(), rep = JSON.parse(fs.readFileSync(json, 'utf8'));
  assert.deepEqual(rep.nobrowser.files, [`${d}/b.test.mjs`]);
  assert.ok(rep.nobrowser.exe, 'the exe named');
  assert.deepEqual(rep.files.map(x => x.file), [`${d}/plain.test.mjs`]);
  assert.equal(rep.exit, 1);
});

test('ci-suite: no browser test among the files - no warm-up line, exit 0', { skip, timeout: 150000 }, () => {
  const r = fixture().run('plain.test.mjs');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /warm-up|BROWSER RED/);
});
