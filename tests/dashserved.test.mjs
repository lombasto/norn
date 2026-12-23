// RM-a-95 S1: engine/lib/dashserved.mjs, the one table from a URL the dashboard serves to the repo file it is. servedFile maps the page,
// the root modules, the lib modules, the Norn look and the listed folders (pages/, css/, vendor/) to their project paths and
// anything else to null; routes/files.mjs serves exactly the table's files (its handlers called in process, no server); and the table
// names the same browser code as codemapgraph.mjs browserOf over Norn's own code graph (one truth, checked both ways).
// reads: engine/lib/dashserved.mjs, engine/dash/routes/files.mjs, engine/dash/index.html, engine/dash/ui.mjs, engine/dash/shell.mjs, engine/dash/pages/*.mjs, engine/dash/norn/*.mjs, engine/lib/codemapgraph.mjs
// lists: engine/dash/css/*, engine/dash/vendor/*
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { SERVED, servedFile } from '../engine/lib/dashserved.mjs';
import files from '../engine/dash/routes/files.mjs';
import { graphAt } from '../engine/lib/codegraph.mjs';
import { browserOf } from '../engine/lib/codemapgraph.mjs';

test.after(cleanTmp);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** every URL the table serves (the listed folders by their listing here) -> [url, project path] */
const table = () => [['/', servedFile('/')], ...SERVED.root.map(f => `/${f}`), ...SERVED.lib.map(f => `/lib/${f}`), ...SERVED.norn.map(f => `/norn/${f}`),
  ...SERVED.listed.flatMap(d => fs.readdirSync(path.join(REPO, 'engine', 'dash', d)).map(f => `/${d}/${f}`))].map(u => (Array.isArray(u) ? u : [u, servedFile(u)])).filter(([, p]) => p);

test('servedFile maps /ui.mjs, /icons.mjs, /lib/nid.mjs, /pages/<f>, /norn/<f> to their engine paths and an unknown URL to null', () => {
  for (const [u, p] of [['/', 'engine/dash/index.html'], ['/ui.mjs', 'engine/dash/ui.mjs'], ['/usecount.mjs', 'engine/dash/usecount.mjs'], ['/icons.mjs', 'engine/dash/icons.mjs'],['/lib/nid.mjs', 'engine/lib/nid.mjs'], ['/lib/runchain.mjs', 'engine/lib/runchain.mjs'], ['/lib/testcmd.mjs', 'engine/lib/testcmd.mjs'], ['/pages/lanes.mjs', 'engine/dash/pages/lanes.mjs'],
    ['/css/base.css', 'engine/dash/css/base.css'], ['/vendor/marked.esm.js', 'engine/dash/vendor/marked.esm.js'], ['/norn/look.mjs', 'engine/dash/norn/look.mjs'], ['/norn/norn.css', 'engine/dash/norn/norn.css']]) assert.equal(servedFile(u), p, u);
  for (const u of ['/server.mjs', '/syncwork.mjs', '/routes/files.mjs', '/lib/codetime.mjs', '/norn/make-palette.mjs', '/norn/palette.hex', '/norn/art/wordmark.png', '/pages/../server.mjs', '/pages/%2e%2e%2fserver.mjs',
    '/pages/Lanes.mjs', '/pages/notes.txt', '/vendor/VENDOR.md', '/pages/', '/pages/sub/x.mjs', '/ui.mjs/x', '', 'ui.mjs', '/api/token', '/terms.mjs']) assert.equal(servedFile(u), null, u);
  assert.equal(servedFile('/pages/nope.mjs'), 'engine/dash/pages/nope.mjs', 'pure: a listed folder\'s name by its shape; the route checks the listing');
});

test('routes/files.mjs serves exactly the table\'s files', async () => {
  const fail = (status, m) => Object.assign(new Error(m), { status });
  const b = files({ o: { artDir: mkTmp('dash-served-art-') }, fail, token: 't', boot: {} }), R = b.routes;
  const get = async (u, req = { headers: {} }) => {
    const k = `GET ${u}`, star = Object.keys(R).find(x => x.endsWith('/*') && u.startsWith(x.slice(4, -1)));
    const h = R[k] || (star && R[star]), rest = R[k] ? '' : star ? u.slice(star.length - 5) : '';
    if (!h) return { status: 404 };
    let got = null;
    try { await h({ rest, req, who: {}, send: (status, body, type) => { got = { status, body, type }; } }); } catch (e) { return { status: e.status }; }
    return got;
  };
  const served = table();
  assert.ok(served.length > 60, `${served.length} files`);
  for (const [u, p] of served) {
    const r = await get(u);
    assert.equal(r.status, 200, u);
    if (u !== '/') assert.equal(Buffer.isBuffer(r.body) ? r.body.length : r.body, Buffer.isBuffer(r.body) ? fs.statSync(path.join(REPO, p)).size : fs.readFileSync(path.join(REPO, p), 'utf8'), `${u} is ${p}`);
  }
  const keys = Object.keys(R).filter(k => !k.endsWith('/*') && !['GET /', 'GET /api/token', 'GET /manifest.webmanifest'].includes(k));
  assert.deepEqual(keys.map(k => servedFile(k.slice(4))).filter(p => !p), [], 'no file route the table does not name');
  for (const u of ['/server.mjs', '/norn/make-palette.mjs', '/norn/palette.hex', '/pages/nope.mjs', '/lib/codetime.mjs', '/vendor/VENDOR.md', '/vendor/LICENSE.marked', '/terms.mjs']) assert.equal((await get(u)).status, 404, u);
});

test('every file servedFile names is in browserOf\'s set (one truth, checked both ways)', { timeout: 120000 }, () => {
  const g = graphAt({ state: mkTmp('dash-served-graph-'), repo: REPO, worktree: true });
  assert.ok(g.ok, g.why);
  const browser = browserOf(g, ['engine/dash/index.html']), scripts = table().map(([, p]) => p).filter(p => /\.m?js$/.test(p));
  assert.ok(browser.size > 40, `${browser.size} browser files`);
  assert.deepEqual(scripts.filter(p => !browser.has(p)), [], 'served, yet no module script of the page reaches it');
  assert.deepEqual([...browser].filter(p => !scripts.includes(p)), [], 'reached by the page, yet not served');
});

test('S5 (h) SERVED.lib lists pictext.mjs and the route serves it; imagePaths and PIC_WHY are exported from it alone', async () => {
  assert.ok(SERVED.lib.includes('pictext.mjs'));
  const h = files({ o: { artDir: mkTmp('dash-served-art-') }, fail: (status, m) => Object.assign(new Error(m), { status }), token: 't', boot: {} }).routes['GET /lib/pictext.mjs'];
  let got = null; await h?.({ rest: '', req: { headers: {} }, who: {}, send: (status, body) => { got = { status, body }; } });
  assert.equal(got?.status, 200); assert.equal(String(got.body), fs.readFileSync(path.join(REPO, 'engine', 'lib', 'pictext.mjs'), 'utf8'));
  const g = spawnSync('git', ['grep', '-n', '-E', 'export (function|const) (imagePaths|PIC_WHY)', '--', 'engine'], { cwd: REPO, encoding: 'utf8', windowsHide: true }).stdout.trim().split('\n');
  assert.deepEqual(g.map(l => l.split(':')[0]), ['engine/lib/pictext.mjs', 'engine/lib/pictext.mjs'], g.join('\n'));
});
