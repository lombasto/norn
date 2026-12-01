// Kill tree (DEC-1088, DEC-a-803): stop a process and every descendant, each receipted in kills.jsonl first (kills.mjs). Its own small
// module so a test helper (tests/helpers/tmp.mjs) and the bins kill a tree without importing runs.mjs and the whole graph behind it.
// Node built-ins, jobguard.mjs (the process listing) and kills.mjs only: never runs.mjs, records.mjs or tick.mjs (tests/killtree.test.mjs).
import { spawnSync, execFile } from 'node:child_process';
import { procList, procListAsync } from './jobguard.mjs';
import { receiptTree } from './kills.mjs';

// Windows (RM-a-90): never taskkill /T - it walks recorded parent pids, which Windows never re-checks, so a reused pid took live
// supervisors with it. The tree is the walk of one process listing (kills.mjs treeOf: a child only when born after its recorded parent),
// the same rows the receipts name, each pid ended alone, parent before child (a parent gone spawns nothing more).
const endEach = rows => { for (const r of rows) { try { process.kill(r.pid, 'SIGKILL'); } catch { /* already gone */ } } };
// POSIX: the group of pid is frozen first (it spawns nothing more), then every descendant's group and the descendant
// itself die, then pid's group. A detached child leads its own group (the supervisor's executor), so a group kill alone missed it
// when the caller did not know its pid yet - a stop that read the hb just before the first beat (CIRED-b2caf4d).
const signal = (pid, sig) => { try { process.kill(-pid, sig); } catch { try { process.kill(pid, sig); } catch { /* already gone: nothing left to signal */ } } };
const PS = ['-A', '-o', 'pid=', '-o', 'ppid='];
function descendants(pid, psOut = spawnSync('ps', PS, { encoding: 'utf8', windowsHide: true }).stdout) {
  const kids = {};
  for (const l of (psOut || '').split('\n')) { const [c, p] = l.trim().split(/\s+/).map(Number); if (c && p) (kids[p] ||= []).push(c); }
  const out = [], todo = [pid];
  while (todo.length) for (const c of kids[todo.pop()] || []) if (!out.includes(c)) { out.push(c); todo.push(c); }
  return out;
}
// DEC-1088: every tree kill is receipted first (kills.mjs: one line per process of the tree in rc's kills.jsonl). rc = { state | file,
// killer, reason }; returns the receipted rows ({ pid, name, cmd, ppid }) - [] for no pid. list: the process listing (a test's made-up one).
export function killTree(pid, rc, { list = procList } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return [];
  const rows = receiptTree(pid, rc, list());
  if (process.platform === 'win32') { endEach(rows); return rows; }
  signal(pid, 'SIGSTOP');
  for (const c of descendants(pid)) signal(c, 'SIGKILL');
  signal(pid, 'SIGKILL');
  return rows;
}
const execA = (cmd, args) => new Promise(ok => execFile(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 15000 }, (e, out) => ok(String(out || ''))));
/** killTree off the event loop (the dash server's stop): the listing and ps as async children */
export async function killTreeAsync(pid, rc, { list = procListAsync } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return [];
  const rows = receiptTree(pid, rc, await list());
  if (process.platform === 'win32') { endEach(rows); return rows; }
  signal(pid, 'SIGSTOP');
  for (const c of descendants(pid, await execA('ps', PS))) signal(c, 'SIGKILL');
  signal(pid, 'SIGKILL');
  return rows;
}
