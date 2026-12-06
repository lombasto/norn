// The dashboard's gate of each project.json (CI-47680823826): a project.json is written by renaming a temp file over it
// (atomicWriteAsync), and on Windows that rename fails EPERM while any process has the file open. The server's own children are handed
// it (--project: the refresher's `norn deliverables` at boot and each minute, road, plan; a route's CLI) and read it as they load, and
// its GETs read it async. So per project file (its gate, made by its first write or child): one write at a time, none renames while
// such a child or read runs, and none starts while a write waits or runs. A save waits out a running child (seconds) instead of failing.
import path from 'node:path';
import { atomicWriteAsync } from '../lib/policy.mjs';

const GATES = new Map(), gkey = f => { const a = path.resolve(f); return process.platform === 'win32' ? a.toLowerCase() : a; };
const gateOf = f => { const k = gkey(f); let g = GATES.get(k); if (!g) GATES.set(k, g = { users: new Set(), write: null }); return g; };
/** start(): a child or read of `file` under its gate (no file: as it is) */
export async function gated(file, start) {
  if (!file) return start();
  const g = gateOf(file); while (g.write) await g.write;
  const pr = start(), d = () => g.users.delete(pr); g.users.add(pr); pr.then(d, d); return pr;
}
/** a read of p: under its gate once p has one (a project.json a child or write gated), else as it is */
export const gatedRead = (p, read) => (p && GATES.has(gkey(p)) ? gated(p, read) : read());
/** the dash's ONE writer of a project.json: after the writes before it, once no child or read of the file runs */
export function writeProject(file, text) {
  const g = gateOf(file), prev = g.write;
  const w = (async () => { await prev; while (g.users.size) await Promise.allSettled([...g.users]); await atomicWriteAsync(file, text); })();
  const mine = w.catch(() => { /* the caller gets the error */ }); g.write = mine; mine.then(() => { if (g.write === mine) g.write = null; });
  return w;
}
/** the project file a CLI's args hand it (--project F), else null */
export const projectArg = args => { const i = args.indexOf('--project'); return i >= 0 ? args[i + 1] : null; };
