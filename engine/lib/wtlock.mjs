// Worktree lock identity, acquisition, refresh and release for launch, supervision, stop, landing and the merge queue.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathKey } from './config.mjs';
import { STALE_MS, beatWrite } from './heartbeat.mjs';
import { RunRefused, reason } from './runerrors.mjs';
import { readJson } from './runfacts.mjs';

// ---------- worktree lock: state/locks/<sha1(worktree)>.json {run, pid, ts} ----------
export const normWt = pathKey;   // a worktree's identity in any spelling (8.3 short name, link, case): lock files key on it
export const lockPath = (locksDir, wt) => path.join(locksDir, crypto.createHash('sha1').update(normWt(wt)).digest('hex') + '.json');

// refresh only while the lock still names this run (a stop / stale break must not be undone). CI-47921379100: a beat refreshes the
// locks after its .hb, on the beat's thread; writeAtomic's rename retry (40 x 25 ms) onto a lock file held open held each next .hb back
// ~1.3 s, past the stale limit on a loaded runner. CI-48214747934: its 4 x 25 ms retry still did - 390-690 ms on a loaded box (every
// wait oversleeps): the lock is a beatWrite (one rename try, then in place). A torn read meanwhile is safe: acquireLock refuses a lock
// that does not parse, refreshLock skips that one refresh.
// A full disk leaves a lock torn for good: its age is then the file's own (a lock being written is milliseconds old). Its run, which refreshes it every few
// seconds, writes it again after TORN_MS; nobody's falls to the next taker after staleMs. Judged by its text alone it held its worktree, or one of the merge
// slots, until somebody deleted the file
const TORN_MS = 10000, writtenAt = file => { try { return fs.statSync(file).mtimeMs; } catch { return Date.now(); /* gone: the next try sees it */ } };
const lockTs = (file, cur) => { const t = Date.parse(cur?.ts); return Number.isFinite(t) ? t : writtenAt(file); };
export function refreshLock(file, run, extra = {}) {
  if (!file) return false;
  const cur = readJson(file) ?? (Date.now() - writtenAt(file) > TORN_MS ? { run, pid: process.pid } : null);
  if (!cur || cur.run !== run) return false;
  beatWrite(file, JSON.stringify({ ...cur, run, ...extra, ts: new Date().toISOString() }));
  return true;
}
export function releaseLock(file, run) {
  if (!file) return;
  const cur = readJson(file);
  if (cur && cur.run === run) { try { fs.unlinkSync(file); } catch { /* unlink failed: any remaining lock expires */ } }
}
/** releaseLock on fs.promises (the dash server's stop) */
export async function releaseLockAsync(file, run) {
  if (!file) return;
  let cur = null; try { cur = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { /* unreadable lock: leave it in place */ }
  if (cur && cur.run === run) { try { await fs.promises.unlink(file); } catch { /* unlink failed: any remaining lock expires */ } }
}

export function acquireLock(locksDir, wt, { run, pid = process.pid, staleMs = STALE_MS } = {}) {
  fs.mkdirSync(locksDir, { recursive: true });
  const file = lockPath(locksDir, wt);
  for (let i = 0; i < 3; i++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ run, pid, ts: new Date().toISOString(), worktree: normWt(wt) }), { flag: 'wx' });
      const h = { run, file, release: () => releaseLock(file, h.run), refresh: extra => { const ok = refreshLock(file, h.run, extra); if (extra?.run) h.run = extra.run; return ok; } };
      return h;
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
      const cur = readJson(file);
      if (!(Date.now() - lockTs(file, cur) > staleMs)) throw RunRefused.from(reason('tree', `worktree ${wt} is held by ${cur?.run ?? '(being written)'} pid ${cur?.pid ?? '?'}`, { tree: wt, ...(cur?.run ? { run: cur.run } : {}) }), 3);
      try { fs.unlinkSync(file); } catch { /* another breaker: retry acquisition */ }
    }
  }
  throw RunRefused.from(reason('tree', `worktree ${wt}: lock contended`, { tree: wt }), 3);
}
