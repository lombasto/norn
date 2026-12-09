// inbox-hang S6 (RM-5): the one way the engine watches a folder (chat.mjs on the state folder, dash/stream.mjs on each records
// folder, wake.mjs for `norn wait`). Why not a bare fs.watch: on Windows a watched folder that is removed gives no 'error'. S4 measured
// it (node 26, Windows 11, 20 of 20 rounds): libuv names the folder itself, `\\?\C:\...\state\kestrel`, in a 'rename' event and asks its
// read again at once, 50,000 to 200,000 times a second for as long as the watcher is open, so the loop never idles and a process with
// anything else alive never exits (the Windows CI hang of tests/inbox-live.test.mjs). An owner that closes on 'error' never closes.
// S6 measured what tells "my own folder" from "a file in it" (state/norn/notes/inbox-hang/NOTES-S6.md):
//   - Windows, the folder (or its parent) removed: a 'rename' whose name is ABSOLUTE, the folder's own path as the watch opened it
//     (its old path if it was moved first). A file of the folder is never named so: libuv sends it only when it can no longer read
//     the folder. So it closes at once, no check (a folder made again at the old path must not keep a dead watcher spinning).
//   - Windows, the folder moved: no event at all, no spin (the watcher follows the folder); its parent cannot be moved while watched.
//   - Linux (inotify), the folder removed or moved: a 'rename' named by the folder's own base name, then nothing. A file of that
//     name in the folder is named the same, so this one pays one existsSync of the folder to confirm.
// An ordinary event costs nothing new: a 'change', or a 'rename' that names another file, goes straight to the caller. The watcher
// closed, its owner does what it did on an 'error': chat and stream keep their poll, wake its stat pass. No re-arm, no retry.
import fs from 'node:fs';
import path from 'node:path';

/** fs.watch(dir, opts, cb) that closes itself when dir is removed or moved (that event is not passed on) or on an 'error'.
 *  Throws as fs.watch does when dir is not there or not watchable: the caller's catch stays what it was. */
export function watchDir(dir, opts, cb) {
  const own = path.basename(dir);
  const w = fs.watch(dir, opts, (ev, name) => {
    const n = name == null ? null : String(name);
    if (ev === 'rename' && (path.isAbsolute(n ?? '') || ((n === null || n === own) && !fs.existsSync(dir)))) return w.close();
    cb(ev, name);
  });
  w.on('error', () => w.close());
  return w;
}
