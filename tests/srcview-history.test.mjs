// RM-a-92 code-use S8: the code viewer's History and Blame - srchistory.mjs's views and codeHead's three views in node; the routes
// GET /api/source/history (a file's commits, one commit's change) and /api/source/blame on a fixture repo under /api/source's guard
// (403, 413, 415, 404), a git over its time limit (504 while the server answers another request), no sync call on the two routes;
// with a browser, the drawer's three views, a History row opening its change, a Blame entry opening its commit, 390 px
// (openSrc(file, null, view) from the map's buttons: tests/code-page.test.mjs).
// reads: engine/dash/index.html, engine/dash/css/**
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { historyView, commitView, blameView } from '../engine/dash/srchistory.mjs';
import { codeHead } from '../engine/dash/testparts.mjs';
import { GITFILE, GITRUN } from '../engine/lib/gitfile.mjs';
import { fixture, ENGINE } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

process.env.TZ = 'UTC';   // the viewer prints the reader's own days (cells.mjs fmtDate): pin the zone these expectations are written in
after(cleanTmp);
const H = n => String(n).repeat(40).slice(0, 40);
const C = (n, o) => ({ hash: H(n), short: H(n).slice(0, 7), date: '2026-11-30T10:00:00.000Z', author: 'Ann', subject: `subject ${n}`, added: 2, removed: 1, path: 'lib/b.mjs', ...o });

test('codeHead: Code, History and Blame as buttons, the open one pressed and bold', () => {
  for (const view of ['code', 'history', 'blame']) {
    const h = codeHead({ file: 'lib/b.mjs', lines: 9, view }), btns = [...h.matchAll(/<button[^>]*data-act="src-view"[^>]*>/g)].map(m => m[0]);
    assert.deepEqual(btns.map(b => b.match(/data-view="(\w+)"/)[1]), ['code', 'history', 'blame']);
    assert.deepEqual(btns.map(b => /aria-pressed="true"/.test(b)), ['code', 'history', 'blame'].map(v => v === view));
    assert.match(btns.find(b => /aria-pressed="true"/.test(b)), /class="strong"/, 'marked not by colour alone');
  }
  assert.match(codeHead({ file: 'a', lines: 1 }), /data-view="code"[^>]*aria-pressed="true"/, 'the Code view by default');
});

test('historyView: a row per commit with date, subject, author, short hash, +/-; a renamed path said; truncated said', () => {
  const h = historyView({ file: 'lib/b.mjs', commits: [C(1), C(2, { path: 'lib/a.mjs', added: 5, removed: 0 })], truncated: true });
  const rows = [...h.matchAll(/<button type="button" class="srch-row" data-act="src-commit" data-hash="(\w+)">([^]*?)<\/button>/g)];
  assert.deepEqual(rows.map(r => r[1]), [H(1), H(2)]);
  assert.match(rows[0][2], /2026-11-30/); assert.match(rows[0][2], /subject 1/); assert.match(rows[0][2], /Ann/); assert.match(rows[0][2], /1111111/); assert.match(rows[0][2], /\+2<\/span> <span class="srch-del">−1/);
  assert.match(rows[1][2], /as lib\/a\.mjs/); assert.doesNotMatch(rows[0][2], /as lib/);
  assert.match(h, /only the latest 2/);
  assert.match(historyView({ file: 'x', commits: [] }), /No commit/);
});

test('commitView: the way back, the commit, the diff from its hunks (headers dropped), the cut said', () => {
  const diff = 'diff --git a/lib/b.mjs b/lib/b.mjs\nindex 1..2 100644\n--- a/lib/b.mjs\n+++ b/lib/b.mjs\n@@ -1,2 +1,2 @@\n keep\n-old line\n+new line\n';
  const h = commitView({ file: 'lib/b.mjs', commit: C(3), diff, truncated: true });
  assert.match(h, /data-act="src-view" data-view="history"/, 'back to the list');
  assert.match(h, /subject 3/); const plain = h.replace(/<\/?mark[^>]*>/g, ''); assert.match(plain, /dv-del[^]*old line/); assert.match(plain, /dv-add[^]*new line/); assert.doesNotMatch(h, /diff --git|index 1\.\.2/);
  assert.match(h, /longer than 2 MB/);
  assert.match(commitView({ file: 'lib/b.mjs', commit: C(3), diff: 'similarity index 100%\nrename from a\nrename to b\n' }), /no line changed/);
});

test('blameView: the lines as in the Code view, one margin entry per group spanning its lines; an entry opens its commit', () => {
  const text = 'l1\nl2\nl3\nl4\nl5\n', groups = [{ from: 1, to: 3, ...C(1) }, { from: 4, to: 4, ...C(2) }, { from: 5, to: 5, ...C(1) }];
  const h = blameView({ file: 'a.mjs', text, groups });
  assert.equal((h.match(/<tr id="srcl-/g) || []).length, 6, 'every line, as the Code view numbers them');
  assert.equal((h.match(/class="bl-e"/g) || []).length, 3);
  assert.match(h, /<tr id="srcl-1" class="bl-first"><td class="bl" rowspan="3"><button type="button" class="bl-e" data-act="src-commit" data-hash="1{40}"/);
  assert.match(h, /<tr id="srcl-2"><td class="ln mute">2<\/td>/, 'a spanned line has no margin cell of its own');
  assert.match(h, /<tr id="srcl-6"><td class="bl"><\/td>/, 'a line in no group: an empty margin');
  assert.match(h, /bl-subj">subject 2</); assert.match(h, /2222222/);
  assert.match(blameView({ file: 'a', text: 'x\n', groups: [{ from: 1, to: 1, ...C(0) }] }), /not committed yet/);
});

test('a commit\'s day is the reader\'s own, in History, on the one commit and in Blame (the entry and its tooltip)', () => {
  const c = C(1, { date: '2026-12-24T05:05:00.000Z' }), days = h => [...h.matchAll(/\d{4}-\d\d-\d\d/g)].map(m => m[0]);
  process.env.TZ = 'America/Chicago';   // made at 23:05 on 23 December; the viewer said the 24th
  try {
    assert.deepEqual([historyView({ file: 'lib/b.mjs', commits: [c] }), commitView({ file: 'lib/b.mjs', commit: c }), blameView({ file: 'lib/b.mjs', text: 'l1\n', groups: [{ from: 1, to: 1, ...c }] })].map(days),
      [['2026-12-23'], ['2026-12-23'], ['2026-12-23', '2026-12-23']]);
  } finally { process.env.TZ = 'UTC'; }
});

const git = (repo, ...a) => execFileSync('git', ['-C', repo, '-c', 'core.autocrlf=false', '-c', 'user.email=a@b.c', '-c', 'user.name=Ann', ...a], { encoding: 'utf8', windowsHide: true }).trim();
/** the fixture's kestrel repo as a git repo: lib/b.mjs in two commits, other.txt in a third */
function gitRepo(repo) {
  git(repo, 'init', '-q', '-b', 'main'); fs.mkdirSync(path.join(repo, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'lib/b.mjs'), 'l1\nl2\nl3\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'first');
  fs.writeFileSync(path.join(repo, 'lib/b.mjs'), 'l1\nL2\nl3\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'second');
  fs.writeFileSync(path.join(repo, 'other.txt'), 'x\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'other');
  return [git(repo, 'rev-parse', 'HEAD~2'), git(repo, 'rev-parse', 'HEAD~1'), git(repo, 'rev-parse', 'HEAD')];
}

test('GET /api/source/history and /blame: the shapes; a commit\'s change; 400 / 404 on a bad or foreign commit', async () => {
  const f = await fixture();
  try {
    const [c1, c2, c3] = gitRepo(f.pa.root), q = '/api/source/history?project=kestrel&file=lib/b.mjs';
    let r = await f.get(q);
    assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.data), ['file', 'head', 'commits', 'truncated']);
    assert.equal(r.data.file, 'lib/b.mjs'); assert.equal(r.data.head, c3); assert.deepEqual(r.data.commits.map(c => c.hash), [c2, c1]); assert.equal(r.data.commits[0].added, 1);
    r = await f.get(`${q}&commit=${c2}`);
    assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.data), ['file', 'commit', 'diff', 'truncated']); assert.match(r.data.diff, /^-l2$/m); assert.match(r.data.diff, /^\+L2$/m);
    assert.equal((await f.get(`${q}&commit=${c3}`)).status, 404, 'a commit that did not change the file');
    assert.equal((await f.get(`${q}&commit=${c3.slice(0, 12)}`)).status, 400, 'not 40 hex');
    r = await f.get('/api/source/blame?project=kestrel&file=lib/b.mjs');
    assert.equal(r.status, 200); assert.deepEqual(Object.keys(r.data), ['file', 'head', 'lines', 'groups']); assert.equal(r.data.lines, 3);
    assert.deepEqual(r.data.groups.map(g => [g.from, g.to, g.hash]), [[1, 1, c1], [2, 2, c2], [3, 3, c1]]);
  } finally { await f.done(); }
});

test('the guard on both routes: 413 over 2 MB, 415 binary, 403 out of the repo / absolute / .git, 404 no repository', async () => {
  const f = await fixture();
  try {
    const repo = f.pa.root; gitRepo(repo);
    fs.writeFileSync(path.join(repo, 'big.txt'), Buffer.alloc(2 * 1024 * 1024 + 1, 97)); fs.writeFileSync(path.join(repo, 'bin.dat'), Buffer.from([1, 0, 2]));
    fs.writeFileSync(path.join(f.pb.root, 'x.txt'), 'x\n');
    for (const route of ['/api/source/history', '/api/source/blame']) {
      const st = async (file, project = 'kestrel') => (await f.get(`${route}?project=${project}&file=${encodeURIComponent(file)}`)).status;
      assert.equal(await st('big.txt'), 413, route); assert.equal(await st('bin.dat'), 415, route);
      for (const bad of ['../escape', path.join(repo, 'lib/b.mjs'), '.git/HEAD', '.git/config']) assert.equal(await st(bad), 403, `${route} ${bad}`);
      assert.equal(await st('x.txt', 'other'), 404, `${route}: a project folder with no repository`);
    }
  } finally { await f.done(); }
});

test('a git over its time limit: 504 with the reason, and the server answers another request meanwhile', async () => {
  const f = await fixture(), dir = mkTmp('fakegit-'), sleeper = path.join(dir, 'git.mjs'); fs.writeFileSync(sleeper, 'setTimeout(() => {}, 60000);\n');
  const was = { cmd: GITRUN.cmd, pre: GITRUN.pre }, t = GITFILE.timeout_ms;
  try {
    gitRepo(f.pa.root); Object.assign(GITRUN, { cmd: process.execPath, pre: [sleeper] }); GITFILE.timeout_ms = 3000;
    const slow = f.get('/api/source/blame?project=kestrel&file=lib/b.mjs');
    let slowDone = false; slow.then(() => { slowDone = true; }, () => { slowDone = true; });   // the slow request settles only at the 3 s limit: open while other answers
    const other = await f.get('/api/source?project=kestrel&file=lib/b.mjs');
    assert.equal(other.status, 200); assert.equal(slowDone, false, 'another request answered while the slow git was still open');
    const r = await slow; assert.equal(r.status, 504); assert.match(r.data.error, /time limit/);
  } finally { Object.assign(GITRUN, was); GITFILE.timeout_ms = t; await f.done(); }
});

test('no sync git or file call on the two routes', () => {
  const src = fs.readFileSync(path.join(ENGINE, 'dash', 'routes', 'code.mjs'), 'utf8'), at = src.indexOf('async function sourceGit(');   // W9D7: the code viewer's module
  assert.ok(at > 0, 'the routes\' function'); const body = src.slice(at, src.indexOf('\n  }\n', at));
  assert.doesNotMatch(body, /\w+Sync\b|spawnSync|execSync|repoFile\(|statS\(|readText\(/);
  assert.match(src, /'GET \/api\/source\/history': \(\{ url \}\) => sourceGit\(/); assert.match(src, /'GET \/api\/source\/blame': \(\{ url \}\) => sourceGit\(/);
});

test('the browser: the three views; a History row opens its change and back; a Blame entry opens its commit; 390 px', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture();
  const [, c2] = gitRepo(f.pa.root);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const pg = await openPage([w, h]);
    try {
      if (w === 390) await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await pg.go(`${f.url}/?project=kestrel&tab=code`);
      await pg.until(`document.body.dataset.ready === 'code'`, 60000);
      await pg.ev(`(() => { const b = document.createElement('button'); b.dataset.act = 'test-src'; b.dataset.file = 'lib/b.mjs'; document.body.append(b); b.click(); b.remove(); })()`);
      await pg.until(`!!document.querySelector('#srcview-body #srcview-code')`, 20000);
      assert.deepEqual(await pg.ev(`[...document.querySelectorAll('#srcview-head [data-act=src-view]')].map(b => b.dataset.view + ':' + b.getAttribute('aria-pressed'))`), ['code:true', 'history:false', 'blame:false']);
      await pg.ev(`document.querySelector('#srcview-head [data-view=history]').click()`);
      await pg.until(`document.querySelectorAll('#srcview-body .srch-row').length === 2`, 20000);
      assert.equal(await pg.ev(`document.getElementById('srcview').hidden`), false, 'a view button does not close the drawer');
      if (w === 390) assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'History: no sideways scroll at 390 px');
      await pg.ev(`document.querySelector('#srcview-body .srch-row').click()`);
      await pg.until(`!!document.querySelector('#srcview-body #srcview-commit .dv-add')`, 20000);
      if (w === 390) assert.ok(await pg.ev(`(e => e.scrollWidth <= e.clientWidth)(document.getElementById('srcview-body'))`), 'a commit\'s change: no sideways scroll');
      await pg.ev(`document.querySelector('#srcview-body .srch-back').click()`);
      await pg.until(`document.querySelectorAll('#srcview-body .srch-row').length === 2`, 20000);
      await pg.ev(`document.querySelector('#srcview-head [data-view=blame]').click()`);
      await pg.until(`document.querySelectorAll('#srcview-body .bl-e').length === 3`, 20000);
      if (w === 390) { assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390); assert.ok(await pg.ev(`(e => e.scrollWidth <= e.clientWidth)(document.getElementById('srcview-body'))`), 'Blame: no sideways scroll'); }
      await pg.ev(`document.querySelector('#srcview-body .bl-e[data-hash="${c2}"]').click()`);
      await pg.until(`!!document.querySelector('#srcview-body #srcview-commit') && document.querySelector('#srcview-head [data-view=history]').getAttribute('aria-pressed') === 'true'`, 20000);
      assert.match(await pg.ev(`document.querySelector('#srcview-body #srcview-commit').textContent`), /second/);
    } finally { await pg.close(); }
  }
  await f.done();
});
