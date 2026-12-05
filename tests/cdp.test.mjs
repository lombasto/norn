// RM-a-110: a browser that does not start (or dies once up) fails a page test fast, never to the 600 s per-file cap. No real browser:
// the installed browser faked by node under the first row's name (it exits at once on the browser flags), a browser that dies once its
// page is up (tests/fixtures/fake-browser.mjs, killed), and one whose DevTools WebSocket accepts the connection but never opens.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { timed } from './helpers/race.mjs';
import { BROWSERS } from '../engine/lib/shot.mjs';

after(cleanTmp);
const HERE = path.dirname(fileURLToPath(import.meta.url)), FAKE = path.join(HERE, 'fixtures', 'fake-browser.mjs');

// MAIL-a-541 (CI 46940160170): msedge did not start and branches.test.mjs then sat to the 600 s cap. Its browser test opened the page
// outside its try (`const f = await fixture(), pg = await openPage()`): the launch error skipped the finally, the dashboard server
// stayed listening and held the file's event loop. The installed browser is faked through findBrowser's own env (Windows: the
// ProgramFiles(x86) row; Linux: the first name on PATH); macOS rows are absolute /Applications paths, nothing to fake there.
test('branches.test.mjs: the browser does not start - its browser test fails in seconds and the file exits, the dashboard closed', { skip: !['win32', 'linux'].includes(process.platform) && 'the browser rows are absolute app paths on macOS' }, async () => {
  const tmp = mkTmp('meta-cdp-'), row = BROWSERS.find(b => b.os === process.platform), env = { ...process.env };
  delete env.META_TEST_BROWSER; delete env.NODE_TEST_CONTEXT;   // its own run, its report in plain text
  let exe;
  if (process.platform === 'win32') { const key = Object.keys(env).find(k => k.toLowerCase() === 'programfiles(x86)') || 'ProgramFiles(x86)'; env[key] = tmp; exe = path.join(tmp, row.path.replace(/^%[^%]+%\//, '')); }
  else { const key = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH'; env[key] = tmp + path.delimiter + env[key]; exe = path.join(tmp, row.path); }
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  try { fs.linkSync(process.execPath, exe); } catch { fs.copyFileSync(process.execPath, exe); fs.chmodSync(exe, 0o755); }   // another volume: a copy
  const child = spawn(process.execPath, ['--test-name-pattern=^the browser: Branches', path.join(HERE, 'branches.test.mjs')], { cwd: path.join(HERE, '..'), env, windowsHide: true });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  const code = await timed(new Promise(r => child.once('exit', c => r(c))), 60000, 'HUNG');
  if (code === 'HUNG') child.kill('SIGKILL');
  assert.notEqual(code, 'HUNG', `the file did not exit within 60 s of its browser failing to start:\n${out.slice(-3000)}`);
  assert.equal(code, 1, out.slice(-3000));
  assert.match(out, /no DevTools port from .*\(exit \d+\)/, 'the test failed on the launch, naming the exit');
});
