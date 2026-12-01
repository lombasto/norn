// Kill tree (DEC-1088, DEC-a-803): stop a process and every descendant, each receipted in kills.jsonl first (kills.mjs). Its own small
// module so a test helper (tests/helpers/tmp.mjs) and the bins kill a tree without importing runs.mjs and the whole graph behind it.
// Node built-ins, jobguard.mjs (the process listing) and kills.mjs only: never runs.mjs, records.mjs or tick.mjs (tests/killtree.test.mjs).
import { procList, procListAsync } from './jobguard.mjs';
import { receiptTree } from './kills.mjs';

// Windows (RM-a-90): never taskkill /T - it walks recorded parent pids, which Windows never re-checks, so a reused pid took live
// supervisors with it. The tree is the walk of one process listing (kills.mjs treeOf: a child only when born after its recorded parent),
// the same rows the receipts name, each pid ended alone, parent before child (a parent gone spawns nothing more).
const endEach = rows => { for (const r of rows) { try { process.kill(r.pid, 'SIGKILL'); } catch { /* already gone */ } } };
// POSIX: pid (its group, when it leads one) is frozen first, so it spawns nothing between the listing and the kill; then every walked
// descendant's group and the descendant itself die, then pid's. A detached child leads its own group (the supervisor's executor), so
// a group kill alone missed it when the caller did not know its pid yet (CIRED-b2caf4d). The kill is the walked rows, the ones the
// receipts name - a second walk of its own (ps) named other processes than the receipts on Linux (PR #359: a listed child left alive).
const signal = (pid, sig) => { try { process.kill(-pid, sig); } catch { try { process.kill(pid, sig); } catch { /* already gone: nothing left to signal */ } } };
const endPosix = (pid, rows) => { for (const r of rows) if (r.pid !== pid) signal(r.pid, 'SIGKILL'); signal(pid, 'SIGKILL'); };
// DEC-1088: every tree kill is receipted first (kills.mjs: one line per process of the tree in rc's kills.jsonl). rc = { state | file,
// killer, reason }; returns the receipted rows ({ pid, name, cmd, ppid }) - [] for no pid. list: the process listing (a test's made-up one).
export function killTree(pid, rc, { list = procList } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return [];
  if (process.platform === 'win32') { const rows = receiptTree(pid, rc, list()); endEach(rows); return rows; }
  signal(pid, 'SIGSTOP');
  const rows = receiptTree(pid, rc, list());
  endPosix(pid, rows);
  return rows;
}
/** killTree off the event loop (the dash server's stop): the listing as an async child */
export async function killTreeAsync(pid, rc, { list = procListAsync } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return [];
  if (process.platform === 'win32') { const rows = receiptTree(pid, rc, await list()); endEach(rows); return rows; }
  signal(pid, 'SIGSTOP');
  const rows = receiptTree(pid, rc, await list());
  endPosix(pid, rows);
  return rows;
}
