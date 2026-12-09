// inbox-hang S4 (CI 48390129123: inbox-live passed every row, then its process sat to the 600 s cap with the loop never idle and one
// `fs_event state/kestrel active unref` in every probe sample). Measured on Windows (node 26): a { persistent: false } fs.watch whose
// folder is deleted under it gets a 'rename' of the folder itself on every turn of the loop, its read asked again at once, no 'error':
// the loop stays alive and never idles though nothing ref'd is named. So no watcher on a project's state folder may outlive the
// dashboard's close: the fixture's done() deletes that folder next. The chat's watcher (lib/chat.mjs, on p.state) was the one left: a
// GET that makes the chat (createChat, its lease on fs.promises) was still making it when close() ran the controller's close hook.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/dash-fixture.mjs';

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
