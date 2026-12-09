// RM-a-110: a browser that does not start (or dies once up) fails a page test fast, never to the 600 s per-file cap. No real browser:
// the installed browser faked by node under the first row's name (it exits at once on the browser flags), a browser that dies once its
// page is up (tests/fixtures/fake-browser.mjs, killed), and one whose DevTools WebSocket accepts the connection but never opens.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { timed } from './helpers/race.mjs';
import { BROWSERS, removeProfile } from '../engine/lib/shot.mjs';
import { killTree } from '../engine/lib/killtree.mjs';
import { openPage } from './helpers/cdp.mjs';

after(cleanTmp);
// CI 47584371051 (windows): cleanTmp's plain rmSync met a meta-cdp dir still held - the fake browser's exe, script or log in it - and
// failed EPERM. Each case removes its own dir through shot's teardown first: every process naming the dir (the fake msedge.exe,
// mute-browser.mjs) waited for, then removed; one still on it is named in the red.
const dropTmp = (t, tmp) => t.after(async () => { const r = await removeProfile(path.dirname(path.dirname(tmp))); assert.ok(r.ok, r.why); });
const HERE = path.dirname(fileURLToPath(import.meta.url)), FAKE = path.join(HERE, 'fixtures', 'fake-browser.mjs');

// MAIL-a-541 (CI 46940160170): msedge did not start and branches.test.mjs then sat to the 600 s cap. Its browser test opened the page
// outside its try (`const f = await fixture(), pg = await openPage()`): the launch error skipped the finally, the dashboard server
// stayed listening and held the file's event loop. The installed browser is faked through findBrowser's own env (Windows: the
// ProgramFiles(x86) row; Linux: the first name on PATH); macOS rows are absolute /Applications paths, nothing to fake there.
// The rig: one test file's rows matching pattern run in a child with that fake, once per file and pattern (two rows read one run)
const noBrowserSkip = !['win32', 'linux'].includes(process.platform) && 'the browser rows are absolute app paths on macOS', runs = new Map();
const noBrowser = (t, file, pattern) => runs.get(file + pattern) ?? runs.set(file + pattern, (async () => {
  const tmp = mkTmp('meta-cdp-'), row = BROWSERS.find(b => b.os === process.platform), env = { ...process.env };
  dropTmp(t, tmp);
  delete env.META_TEST_BROWSER; delete env.NODE_TEST_CONTEXT;   // its own run, its report in plain text
  let exe;
  if (process.platform === 'win32') { const key = Object.keys(env).find(k => k.toLowerCase() === 'programfiles(x86)') || 'ProgramFiles(x86)'; env[key] = tmp; exe = path.join(tmp, row.path.replace(/^%[^%]+%\//, '')); }
  else { const key = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH'; env[key] = tmp + path.delimiter + env[key]; exe = path.join(tmp, row.path); }
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  try { fs.linkSync(process.execPath, exe); } catch { fs.copyFileSync(process.execPath, exe); fs.chmodSync(exe, 0o755); }   // another volume: a copy
  const child = spawn(process.execPath, [`--test-name-pattern=${pattern}`, path.join(HERE, file)], { cwd: path.join(HERE, '..'), env, windowsHide: true });
  let out = '', err = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; err += d; });
  const code = await timed(new Promise(r => child.once('exit', c => r(c))), 60000, 'HUNG');
  if (code === 'HUNG') killTree(child.pid, { killer: `cdp.test pid ${process.pid}`, reason: `${file} did not exit in 60 s` });   // its browser too
  return { code, out, err };
})()).get(file + pattern);
const exitsFast = ({ code, out }, file) => {
  assert.notEqual(code, 'HUNG', `${file} did not exit within 60 s of its browser failing to start:\n${out.slice(-3000)}`);
  assert.equal(code, 1, out.slice(-3000));
  assert.match(out, /no DevTools port from .*\(exit \d+\)/, 'the test failed on the launch, naming the exit');
};
test('branches.test.mjs: the browser does not start - its browser test fails in seconds and the file exits, the dashboard closed', { skip: noBrowserSkip }, async t => {
  exitsFast(await noBrowser(t, 'branches.test.mjs', '^the browser: Branches'), 'branches.test.mjs');
});
// browser-failfast S3 (CI 48333516819): codemappage's 390 px row opens its page outside its try, as branches' did - one red row, then the
// file sat to the 600 s cap. dash-fixture closes a fixture its row left open in one root `after` and says so; its rows stay as written
const CODEMAP = ['codemappage.test.mjs', '^the browser: at 390 px nothing'];
test('codemappage.test.mjs: the browser does not start - its browser row fails in seconds and the file exits, the dashboard closed', { skip: noBrowserSkip }, async t => {
  exitsFast(await noBrowser(t, ...CODEMAP), CODEMAP[0]);
});
test('the child\'s stderr says once that a fixture left open was closed, naming codemappage.test.mjs', { skip: noBrowserSkip }, async t => {
  const { err, out } = await noBrowser(t, ...CODEMAP), said = err.match(/^dash-fixture: closed a fixture its row left open .*$/gm) ?? [];
  assert.equal(said.length, 1, `the line once on stderr:\n${out.slice(-3000)}`);
  assert.match(said[0], /^dash-fixture: closed a fixture its row left open \(made at tests\/codemappage\.test\.mjs:\d+\)$/);
});
// browser-failfast S3: that HANG line ended "the process said nothing" - codemappage did not import the hang probe. cdp.mjs imports it,
// so every browser test file says what holds it: a child that imports cdp.mjs, passes one row and leaves a server listening writes the
// probe's "still held" line 5 s after its rows
test('a browser test file imports the hang probe through cdp.mjs', async t => {
  const tmp = mkTmp('meta-cdp-'), file = path.join(tmp, 'held.test.mjs'), probe = path.join(tmp, 'probe.txt'), env = { ...process.env, NORN_HANG_PROBE: probe };
  dropTmp(t, tmp);
  delete env.NODE_TEST_CONTEXT;
  fs.writeFileSync(file, `import { test } from 'node:test'; import net from 'node:net'; import ${JSON.stringify(pathToFileURL(path.join(HERE, 'helpers', 'cdp.mjs')).href)};
test('passes', () => { net.createServer().listen(0, '127.0.0.1'); });
`);
  const child = spawn(process.execPath, [file], { env, windowsHide: true });
  const exited = new Promise(r => child.once('exit', r));
  try {
    let said = '';
    for (const t0 = Date.now(); Date.now() - t0 < 10000 && !/after the rows the loop was still held/.test(said); await new Promise(r => setTimeout(r, 200))) said = fs.existsSync(probe) ? fs.readFileSync(probe, 'utf8') : '';
    assert.match(said, /after the rows the loop was still held: .*a listening server on 127\.0\.0\.1:\d+/, `the probe within 10 s: ${said || 'nothing written'}`);
  } finally { killTree(child.pid, { killer: `cdp.test pid ${process.pid}`, reason: 'the held child is done' }); await timed(exited, 10000, null); }
});

// a browser that dies once its page is up closes the DevTools socket: a call still out was never answered and a later one went
// nowhere (WebSocket.send drops a message on a closed socket) - either way the test's await never ended
test('openPage: the browser dies with its page up - the next call fails at once naming the browser, it never waits', async t => {
  const tmp = mkTmp('meta-cdp-'), logf = path.join(tmp, 'fake.log');
  dropTmp(t, tmp);
  process.env.FAKE_BROWSER_LOG = logf;
  let pg;
  try { pg = await openPage([800, 600], { browser: { kind: 'chrome', exe: process.execPath, prefix: [FAKE] } }); } finally { delete process.env.FAKE_BROWSER_LOG; }
  try {
    assert.equal(await pg.ev('1'), 'eval@about:blank', 'the fake answers while it lives');
    const { pid } = JSON.parse(fs.readFileSync(logf, 'utf8').split('\n')[0]);
    killTree(pid, { killer: `cdp.test pid ${process.pid}`, reason: 'the fake browser dies with its page up' });
    const r = await timed(pg.ev('1').then(v => ['answered', v], e => ['threw', e.message]), 10000, ['HUNG']);
    assert.equal(r[0], 'threw', `a call to a dead browser: ${r.join(' ')}`);
    assert.ok(r[1].includes(process.execPath) && /closed/.test(r[1]), r[1]);
    const again = await timed(pg.ev('2').then(() => 'answered', e => e.message), 2000, 'HUNG');
    assert.match(again, /closed/, 'a call after the close fails at once too');
  } finally { await pg.close(); }
});

// a browser that took the WebSocket connection and then hung: no open, no error, no close of its own
test('openPage: a DevTools WebSocket that never opens fails openPage in 10 s, the browser ended', async t => {
  const tmp = mkTmp('meta-cdp-'), fake = path.join(tmp, 'mute-browser.mjs');
  dropTmp(t, tmp);
  fs.writeFileSync(fake, `import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http';
const profile = process.argv.find(a => a.startsWith('--user-data-dir=')).slice(16), held = [];
const srv = http.createServer((q, s) => s.end(JSON.stringify([{ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:' + srv.address().port + '/devtools/page/P1' }])));
srv.on('upgrade', (q, sock) => held.push(sock));
srv.listen(0, '127.0.0.1', () => fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), srv.address().port + '\\n/devtools/browser/mute\\n'));
`);
  const t0 = Date.now(), r = await timed(openPage([800, 600], { browser: { kind: 'chrome', exe: process.execPath, prefix: [fake] } }).then(async p => { await p.close(); return 'opened'; }, e => e.message), 20000, 'HUNG');
  assert.match(r, /DevTools WebSocket of .* did not open in 10 s/, r);
  assert.ok(Date.now() - t0 < 20000);
});

// fixture-bounds S1 (CI 47894681053): an evaluate the page never answered held inbox-live to its 240 s timeout with no message. The fake
// browser behind a wrapper that drops its second Runtime.evaluate answer: that ev fails at its limit with the page's state (the third
// evaluate, pageState's, is answered)
test('openPage: an ev the page never answers fails at its limit with the page state, it never waits', async t => {
  const tmp = mkTmp('meta-cdp-'), wrap = path.join(tmp, 'drop-eval.mjs');
  dropTmp(t, tmp);
  fs.writeFileSync(wrap, `import net from 'node:net'; const w = net.Socket.prototype.write; let evals = 0;
net.Socket.prototype.write = function (d, ...a) { if (Buffer.isBuffer(d) && d.includes('"value":"eval@') && ++evals === 2) return true; return w.call(this, d, ...a); };
await import(${JSON.stringify(pathToFileURL(FAKE).href)});
`);
  const pg = await openPage([800, 600], { browser: { kind: 'chrome', exe: process.execPath, prefix: [wrap] } });
  try {
    assert.equal(await pg.ev('1'), 'eval@about:blank', 'the first evaluate is answered');
    const r = await timed(pg.ev('new Promise(() => {})', 1000).then(v => ['answered', v], e => ['threw', e.message]), 10000, ['HUNG']);
    assert.equal(r[0], 'threw', r.join(' '));
    assert.equal(r[1], 'ev(new Promise(() => {})) had no answer in 1000 ms\npage: eval@about:blank\npending: none\nerrors: none');
  } finally { await pg.close(); }
});
