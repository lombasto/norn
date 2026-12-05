// META-TEST-PROCS (DEC-219, SPEC 9.6 PR-14): the processes whose command line names a (test's temp) dir.
import fs from 'node:fs';
import { listProcs } from './strays.mjs';

const norm = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
// a dir is named only where its last path segment ENDS (the next char cannot continue a file name), so ci-suite's parallel-2
// never names a process of parallel-25 or of a sibling parallel-2.old - includes() did (CI-RED R1 note).
const CONT = /[\w.~-]/;
const names = (cmd, d) => {
  for (let i = cmd.indexOf(d); i >= 0; i = cmd.indexOf(d, i + 1)) if (!CONT.test(cmd.charAt(i + d.length))) return true;
  return false;
};

/** procs (default: every process now) whose command line names one of dirs; never this process. -> [{ pid, ppid, name, created, cmd }] */
export function procsNaming(dirs, procs = listProcs()) {
  const ds = dirs.map(norm).filter(Boolean);
  if (!ds.length) return [];
  return procs.filter(p => p.pid !== process.pid && ds.some(d => names(norm(p.cmd), d))).map(({ pid, ppid, name, created, cmd }) => ({ pid, ppid, name, created, cmd }));
}

// CI 47194064991: kill(SIGKILL) returns before the target has exited, and a loaded Linux runner can list it once more with its command
// line (a zombie shows none). The reap's "left" counts only what the kernel has not doomed. Linux: gone (no /proc entry), a zombie (Z/X),
// exiting (PF_EXITING, 0x4, in stat's flags) or SIGKILL pending on its main thread or its group (bit 8 of SigPnd/ShdPnd). No /proc
// (macOS; Windows, where TerminateProcess has ended it): nothing to judge by, so it counts as alive.
const PF_EXITING = 0x4, SIGKILL_BIT = 1n << 8n;
/** pid is dying or gone on Linux; false where there is no /proc */
export function doomed(pid, { platform = process.platform, read = f => fs.readFileSync(f, 'utf8') } = {}) {
  if (platform !== 'linux') return false;
  let stat, status;
  try { stat = read(`/proc/${pid}/stat`); status = read(`/proc/${pid}/status`); } catch { return true; }   // no /proc entry: gone
  const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');   // after "pid (comm) ": state ppid pgrp session tty tpgid flags ...
  if (/^[ZX]/.test(f[0]) || (Number(f[6]) & PF_EXITING)) return true;
  return [...status.matchAll(/^(?:SigPnd|ShdPnd):\s*([0-9a-f]+)/gim)].some(m => (BigInt(`0x${m[1]}`) & SIGKILL_BIT) !== 0n);
}
// CI 47440571180: the reap judged its killed supervisor doomed, and the check after the file listed it again mid-exit (parent 1, its
// command line still readable) and called it alive. Every "left alive after" check is this one judgement, never procsNaming alone.
/** procsNaming(dirs, procs) less what the kernel already doomed; opts: doomed()'s { platform, read } */
export const aliveNaming = (dirs, procs = listProcs(), opts) => procsNaming(dirs, procs).filter(p => !doomed(p.pid, opts));

// CI-RED-7D65D2D (DEC-383): a LEAK RED names the cause, not a bare pid - each leftover's parent pid, whether that parent is alive in
// the same listing (a pid reused by a process born after the child does not count) and the leftover's creation time.
const iso = ms => (Number.isFinite(ms) ? new Date(ms).toISOString() : '?');
/** the LEAK line's body for `left` (from procsNaming), judged against the listing `procs` it came from */
export function leakText(left, procs = listProcs()) {
  const byPid = new Map(procs.map(p => [p.pid, p]));
  return left.map(p => {
    const par = Number.isInteger(p.ppid) ? byPid.get(p.ppid) : null;
    const alive = !!par && !(Number.isFinite(par.created) && Number.isFinite(p.created) && par.created > p.created);
    return `pid ${p.pid} (${p.cmd}) [parent ${p.ppid ?? '?'} ${alive ? 'alive' : 'gone'}, created ${iso(p.created)}]`;
  }).join('; ');
}

// MAIL-b-539: ci-suite's check after a file judged by procsNaming alone, so a process its kill had doomed could still read as a LEAK RED
/** ci-suite after test file f (its temp dir ft): what still names ft alive (aliveNaming) and its LEAK entry (null: none) -> { left, leak } */
export function leakAfter(f, ft, procs = listProcs(), opts) {
  const left = aliveNaming([ft], procs, opts);
  return { left, leak: left.length ? { file: f, name: `left ${left.length} process(es) alive after the file: ${leakText(left, procs)}` } : null };
}
