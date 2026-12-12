// show-roots R1 (RM-b-112): the folders the dashboard may show are resolved once per state, off the request thread. showDirs names
// each candidate folder once (no file call); showRoots resolves only those; the dashboard (routes/controller.mjs rootsOf) resolves them
// once per fold on fs.promises; the reader's path route (GET /api/docs path:) judges by the file route's own pathOk (secret places too).
// Counted, never timed. Every folder from mkTmp; dashboard rows on the shared fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { record } from '../engine/lib/records.mjs';
import * as chatact from '../engine/lib/chatact.mjs';   // a namespace: on a base without showDirs each row fails on its own
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const OUTSIDE = /Outside the folders the dashboard may show/, SECRET = /A secret place/;
const { showRoots } = chatact, showDirs = (...a) => chatact.showDirs(...a);
const real = f => fs.realpathSync.native(f), sorted = a => [...a].sort();
/** count fs.realpathSync and its .native form until undo() (patched and restored as tests/dash-async-census.test.mjs census does) */
function syncSpy() {
  const rp = fs.realpathSync, c = { n: 0 }, spy = fn => function (...a) { c.n++; return fn.apply(this, a); };
  fs.realpathSync = Object.assign(spy(rp), { native: spy(rp.native) }); syncBuiltinESMExports();
  return { c, undo: () => { fs.realpathSync = rp; syncBuiltinESMExports(); } };
}
/** the paths fs.promises.realpath is asked for until undo() */
function asyncSpy() {
  const rp = fs.promises.realpath, seen = [];
  fs.promises.realpath = function (f, ...a) { seen.push(path.resolve(String(f))); return rp.call(this, f, ...a); };
  return { seen, undo: () => { fs.promises.realpath = rp; } };
}
/** the items of row a: 300 runs over 2 worktrees + 2 notes folders (three spellings of one), 3 lanes (one with a brief_dir), one run with neither */
function rowA(base) {
  const d = n => path.join(base, n), wt = [d('wt1'), d('wt2')], nd = [d('notes1'), d('notes2')], alt = process.platform === 'win32' ? wt[0].split('/').join('\\') : wt[0];
  const spell = [wt[0].split('\\').join('/'), alt, wt[0] + path.sep, wt[1]];
  const runs = Array.from({ length: 300 }, (_, i) => ({ kind: 'run', data: { worktree: spell[i % 4], notes: path.join(nd[i % 2], 'NOTES.md') } }));
  const lanes = [{ kind: 'lane', data: { name: 'l1', worktree: d('lwt1'), notes: path.join(d('lnotes1'), 'NOTES.md') } }, { kind: 'lane', data: { name: 'l2', worktree: d('lwt2') } },
    { kind: 'lane', data: { name: 'l3', brief_dir: d('lbriefs') } }];
  const project = { root: d('root'), briefs_dir: d('briefs') }, state = d('state');
  return { items: [...runs, ...lanes, { kind: 'run', data: { lane: 'x' } }], project, state,
    want: [project.root, state, project.briefs_dir, ...wt, ...nd, d('lwt1'), d('lnotes1'), d('lwt2'), d('lbriefs')].map(f => path.resolve(f)) };
}

test('a. showDirs: every distinct candidate folder once, before any file call', () => {
  const { items, project, state, want } = rowA(mkTmp('sr-a-')), s = syncSpy();
  let got; try { got = showDirs(items, state, project); } finally { s.undo(); }
  assert.deepEqual(sorted(got), sorted(want), 'the exact list: three spellings of one worktree are one entry; a run with neither adds nothing');
  assert.equal(got.length, new Set(got).size);
  assert.equal(s.c.n, 0, 'no realpath call');
});

test('b. showRoots: one realpath per distinct folder; a missing folder is not a root; a folder reached through a link is one root', () => {
  const base = mkTmp('sr-b-'), { items, project, state, want: dirs } = rowA(base);
  for (const f of ['wt1', 'wt2', 'notes1', 'notes2', 'lwt1', 'lnotes1', 'lwt2', 'root', 'briefs']) fs.mkdirSync(path.join(base, f), { recursive: true });   // lbriefs does not exist
  fs.symlinkSync(path.join(base, 'wt1'), path.join(base, 'wt1-link'), 'junction');
  for (const i of items) record(state, { kind: i.kind, ev: i.kind === 'run' ? 'start' : 'create', by: i.kind === 'run' ? 'launcher' : 'controller', data: i.kind === 'lane' ? i.data : { kind: 'worker', executor: 'fake', ...i.data } });
  record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'l4', worktree: path.join(base, 'wt1-link') } });
  const s = syncSpy(); let got; try { got = showRoots(state, project); } finally { s.undo(); }
  assert.ok(s.c.n <= dirs.length + 1, `at most one realpath per distinct folder (${s.c.n} for ${dirs.length + 1}: row a's and the link)`);
  const want = [...new Set(['wt1', 'wt2', 'notes1', 'notes2', 'lwt1', 'lnotes1', 'lwt2', 'root', 'briefs'].map(f => real(path.join(base, f))).concat(real(state)))];
  assert.deepEqual(sorted(got), sorted(want), 'the missing folder is not a root; the link and its target are one root');
});

test('c. GET /api/file twice in one fold: the roots are resolved once, never sync', async () => {
  const f = await fixture();
  try {
    const png = path.join(f.pa.root, 'c.png'); fs.writeFileSync(png, PNG);
    const u = `/api/file?project=kestrel&path=${encodeURIComponent(png)}`, get = r => fetch(f.url + r).then(x => x.status);
    const s1 = syncSpy(); let a; try { a = await get(u); } finally { s1.undo(); }
    const s2 = syncSpy(), p2 = asyncSpy(); let b; try { b = await get(u); } finally { s2.undo(); p2.undo(); }
    assert.deepEqual([a, b], [200, 200]);
    assert.deepEqual(p2.seen, [path.resolve(png)], 'the second asks realpath for the picture only, for no root folder');
    assert.deepEqual([s1.c.n, s2.c.n], [0, 0], 'no sync realpath in either');
  } finally { await f.done(); }
});

test('e. a folder that becomes a root (a lane record names it) is served at the next fold', async () => {
  const f = await fixture();
  try {
    const dir = mkTmp('sr-e-'), png = path.join(dir, 'e.png'); fs.writeFileSync(png, PNG);
    const u = `/api/file?project=kestrel&path=${encodeURIComponent(png)}`, get = () => fetch(f.url + u).then(x => x.status);
    assert.equal(await get(), 403);
    record(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'late', worktree: dir } });
    assert.equal(await get(), 200);
  } finally { await f.done(); }
});

const docUrl = k => `/api/docs?project=kestrel&part=file&file=${encodeURIComponent('path:' + k)}`;
test('f. the reader judges a path as the file route does: secret places and folders outside are refused in its words', async () => {
  const f = await fixture();
  try {
    const R = f.pa.root, md = path.join(R, 'f-read.md'), sec = path.join(R, 'local', 'f.md'), git = path.join(R, '.git', 'config'), out = path.join(mkTmp('sr-f-'), 'f.md');
    for (const [x, t] of [[md, '# readable\n'], [sec, '# fake secret\n'], [git, '[core]\n'], [out, '# outside\n']]) { fs.mkdirSync(path.dirname(x), { recursive: true }); fs.writeFileSync(x, t); }
    const got = []; const ask = async k => { const r = await f.get(docUrl(k)); got.push(JSON.stringify(r.data)); return r; };
    const ok = await ask(md); assert.equal(ok.status, 200); assert.equal(ok.data.doc.text, '# readable\n');
    for (const x of [sec, git]) { const r = await ask(x); assert.equal(r.status, 403, x); assert.match(JSON.stringify(r.data), SECRET); }
    const o = await ask(out); assert.equal(o.status, 403); assert.match(JSON.stringify(o.data), OUTSIDE); assert.match(JSON.stringify(o.data), /briefs folder[^"]*lanes/);
    assert.equal((await ask('relative/x.md')).status, 400);
    assert.ok(got.every(t => !t.includes('Outside the allowed roots')), 'the old sentence is gone');
  } finally { await f.done(); }
});

test('g. a warmed reader GET makes no sync realpath', async () => {
  const f = await fixture();
  try {
    const md = path.join(f.pa.root, 'g-read.md'); fs.writeFileSync(md, '# g\n');
    assert.equal((await f.get(docUrl(md))).status, 200);
    const s = syncSpy(); let r; try { r = await f.get(docUrl(md)); } finally { s.undo(); }
    assert.equal(r.status, 200); assert.equal(s.c.n, 0);
  } finally { await f.done(); }
});

test('h. GET /api/inbox: a question\'s picture is shown as before, with no sync realpath when warmed', async () => {
  const f = await fixture();
  try {
    const png = path.join(f.pa.root, 'h.png'); fs.writeFileSync(png, PNG);
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which?', lane: 'gen', body: `see ${png}`, options: [{ key: 'a', text: 'a' }] } }).id;
    await f.get('/api/inbox?project=kestrel');
    const s = syncSpy(); let r; try { r = await f.get('/api/inbox?project=kestrel'); } finally { s.undo(); }
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.items.find(i => i.id === id).pics?.shown, [real(png).split('\\').join('/')]);
    assert.equal(s.c.n, 0);
  } finally { await f.done(); }
});
