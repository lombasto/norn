// inbox-hang S4 (CI 48390129123: inbox-live passed every row, then its process sat to the 600 s cap with the loop never idle and one
// `fs_event state/kestrel active unref` in every probe sample). Measured on Windows (node 26): a { persistent: false } fs.watch whose
// folder is deleted under it gets a 'rename' of the folder itself on every turn of the loop, its read asked again at once, no 'error':
// the loop stays alive and never idles though nothing ref'd is named. So no watcher on a project's state folder may outlive the
// dashboard's close: the fixture's done() deletes that folder next. The chat's watcher (lib/chat.mjs, on p.state) was the one left: a
// GET that makes the chat (createChat, its lease on fs.promises) was still making it when close() ran the controller's close hook.
// inbox-hang S6 (RM-5): the watchers themselves. No owner may rest on an 'error' that never comes, so every engine watcher is made by
// engine/lib/watchdir.mjs watchDir, which closes itself at the first event that says its own folder was removed or moved (the owner
// keeps its poll / stat pass). Rows: the folder removed, the folder moved then removed, an ordinary rename inside (still open), and
// no fs.watch( call in engine/ outside the helper.
// lists: engine/**
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/dash-fixture.mjs';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { mkTmp } from './helpers/tmp.mjs';
import { watchDir } from '../engine/lib/watchdir.mjs';

// the libuv fs_event handles still watching under dir (the report's own list: what holds the loop, not what the code believes it closed).
// On Windows the report names a watched folder as libuv opened it, `\\?\C:\...`: that prefix off, both sides compared as one case
const norm = p => path.resolve(String(p).replace(/^\\\\\?\\/, '')).toLowerCase();
const watching = dir => (process.report.getReport().libuv ?? []).filter(x => x.type === 'fs_event' && x.is_active && norm(x.filename).startsWith(norm(dir))).map(x => x.filename);

test('a chat still being made when the dashboard closes is closed with it: no watcher on the state folder outlives the close', { timeout: 60000 }, async () => {
  // every watcher made in this row, so a red one is closed in the finally (left open, the rmSync below would spin this file to its cap)
  const made = [], watch0 = fs.watch; fs.watch = function (...a) { const w = watch0.apply(this, a); made.push(w); return w; };
  // the chat's making held at its lease (its first await, takeLease's mkdir of state/<p>/chat) until the close has begun: no clock
  const mkdir0 = fs.promises.mkdir; let seat, gate; const seated = new Promise(r => { seat = r; }), opened = new Promise(r => { gate = r; });
  const f = await fixture(), chatDir = path.join(f.pa.state, 'chat');
  fs.promises.mkdir = async (d, ...a) => { if (path.resolve(String(d)) === path.resolve(chatDir)) { seat(); await opened; } return mkdir0.call(fs.promises, d, ...a); };
  try {
    const home = f.get('/api/home?project=kestrel').then(r => r.status, e => e.code);   // GET /api/home drains the outbox into the chat: it makes it
    await seated;
    const closed = f.app.close(); gate(); await closed; await home;
    assert.deepEqual(watching(f.pa.state), [], 'after the dashboard closed, nothing watches its project\'s state folder');
  } finally {
    fs.promises.mkdir = mkdir0; fs.watch = watch0;
    for (const w of made) w.close();
    await f.done();
  }
});

// S6: each row's watcher is closed in its finally (left open on a removed folder, it would spin this file to its cap); the test's
// timeout is the only bound, its signal ends the await so the finally runs
const made = (dir, t) => { fs.writeFileSync(path.join(dir, 'a.txt'), 'x'); const seen = []; let shut = false, got;
  const heard = new Promise((r, no) => { got = r; t.signal.addEventListener('abort', () => no(t.signal.reason)); }), w = watchDir(dir, { persistent: false }, (ev, name) => { seen.push([ev, String(name)]); got([ev, String(name)]); });
  const closed = once(w, 'close', { signal: t.signal }); for (const p of [heard, closed]) p.catch(() => {});   // a row awaits one of them
  w.on('close', () => { shut = true; }); return { w, seen, heard, closed, shut: () => shut }; };

test('watchDir: the folder removed under it, the watcher closes itself and nothing watches under the folder', { timeout: 20000 }, async t => {
  const dir = mkTmp('watchgone-'), x = made(dir, t);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    await x.closed;
    assert.deepEqual(watching(dir), []);
  } finally { x.w.close(); }
});

test('watchDir: the folder moved, then removed at its new place, the watcher is closed and nothing watches under either path', { timeout: 20000 }, async t => {
  // on Linux the move itself is the folder's own event; on Windows (S6 measure) a moved folder is followed by its watcher, no event and
  // no spin, and its removal there names the folder by its old path
  const dir = mkTmp('watchgone-'), moved = path.join(path.dirname(dir), 'moved'), x = made(dir, t);
  try {
    fs.renameSync(dir, moved);
    fs.rmSync(moved, { recursive: true, force: true });
    await x.closed;
    assert.deepEqual([...watching(dir), ...watching(moved)], []);
  } finally { x.w.close(); }
});

test('watchDir: a file renamed inside the folder (an atomic write) reaches the callback and the watcher stays open', { timeout: 20000 }, async t => {
  const dir = mkTmp('watchgone-'), x = made(dir, t);
  try {
    fs.writeFileSync(path.join(dir, 'a.txt.tmp'), 'y'); fs.renameSync(path.join(dir, 'a.txt.tmp'), path.join(dir, 'a.txt'));
    await x.heard;
    await new Promise(r => setImmediate(r));   // a close would be emitted on the next tick
    assert.ok(x.seen.some(([, n]) => n === 'a.txt' || n === 'a.txt.tmp'), JSON.stringify(x.seen));
    assert.equal(x.shut(), false, 'still open');
    assert.equal(watching(dir).length, 1);
  } finally { x.w.close(); }
});

test('no fs.watch( call in engine/ outside engine/lib/watchdir.mjs: one rule for every watcher', () => {
  const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine');
  const calls = fs.readdirSync(ENGINE, { recursive: true }).map(f => String(f).split(path.sep).join('/')).filter(f => /\.m?js$/.test(f) && f !== 'lib/watchdir.mjs' && /\bfs\.watch\(/.test(fs.readFileSync(path.join(ENGINE, f), 'utf8')));
  assert.deepEqual(calls, []);
});
