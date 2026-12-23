// Norn's one folder in the system temp folder: whatever the engine or its tests put there sits under <temp>/norn. Measured 2026-12-22 on one
// PC: 110,000 folders, 22 GB, under some hundred prefixes beside other programs' live work, so nothing could tell Norn's from the rest and
// nothing removed them. The maker removes its folder when it is done; what a killed process left behind stays under this one name, where it can be told and removed.
// A run does not work in the machine's temp folder: on that PC the runs had left 35.7 GB of copies and exports there, among everybody's live work, and the guard
// refused their own deletes. Its TEMP is its lane's own folder (runTemp), and the clean-up takes that with the lane (cleanwt.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** the folder's path (it may not exist yet). In a run NORN_SCRATCH names it, for TEMP is the lane's there. POSIX: /tmp is one folder for every user of the machine,
 *  so the user's id is in the name */
export const scratchRoot = (tmp = null, uid = process.getuid?.()) => (tmp === null && process.env.NORN_SCRATCH) || path.join(tmp ?? os.tmpdir(), uid == null ? 'norn' : `norn-${uid}`);
/** the machine's temp folder, asked in a run too */
export const machineTemp = () => path.dirname(scratchRoot());
/** env back to the machine's temp folder, as if it came from no run: for a process that outlives the run it was started in (a supervisor, the dashboard), whose folder goes with its lane */
export function leaveRunTemp(env = process.env) {
  if (!env.NORN_SCRATCH) return;
  env.TEMP = env.TMPDIR = path.dirname(env.NORN_SCRATCH);
  delete env.NORN_SCRATCH;
}
/** the variables that give a child process dir as its temp folder, with Norn's own folder in it (a test file, a suite's file) */
export const tempEnv = dir => ({ TEMP: dir, TMP: dir, TMPDIR: dir, NORN_SCRATCH: undefined });
/** the folder, made when it is missing */
export function scratchHome() {
  const d = scratchRoot();
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
/** a new folder of the caller's own, <temp>/norn/<prefix>XXXXXX */
export const mkScratch = prefix => fs.mkdtempSync(path.join(scratchHome(), prefix));

// two installs on one machine can have a project of the same name: the state's path tells them apart
const tag = s => createHash('sha1').update(process.platform === 'win32' ? s.toLowerCase() : s).digest('hex').slice(0, 6);
/** where a state's lanes have their temp folders: <temp>/norn-lanes/<project>-<tag>. On macOS the short /tmp/norn-<uid>-lanes/<tag>: its temp folder alone has 56 characters,
 *  and a unix socket's path may have 103 there. A state inside Norn's own folder is a test's: it has them in itself, so they go with it */
export function lanesTemp(state, platform = process.platform) {
  const s = path.resolve(state), root = scratchRoot(), rel = path.relative(root, s);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) return path.join(s, 'tmp');
  return platform === 'darwin' ? path.join('/tmp', `${path.basename(root)}-lanes`, tag(s)) : path.join(`${root}-lanes`, `${path.basename(s)}-${tag(s)}`);
}
/** the temp folder of a run (its spec): its lane's. A check-in and a run of no lane have one of their own */
export const runTemp = ({ state, lane, kind, run }) => path.join(lanesTemp(state), lane && kind !== 'checkin' ? lane : run);
/** how that folder, once it is made, is spelled: first the one TEMP gets, the long form. Where that one has a blank it is the given one, for Windows hands out the 8.3 form then and an
 *  unquoted $TEMP/x would be two words. Claude Code compares the texts, so its --add-dir gets both */
export function tempNames(spec) {
  const own = runTemp(spec), long = fs.realpathSync.native(own);
  return [...new Set(/\s/.test(long) ? [own, long] : [long, own])];
}
