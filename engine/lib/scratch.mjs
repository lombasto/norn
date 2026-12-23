// Norn's one folder in the system temp folder: whatever the engine or its tests put there sits under <temp>/norn. Measured 2026-12-22 on one
// PC: 110,000 folders, 22 GB, under some hundred prefixes beside other programs' live work, so nothing could tell Norn's from the rest and
// nothing removed them. The maker removes its folder when it is done; what a killed process left behind stays under this one name, where it can be told and removed.
// A run does not work in the machine's temp folder: on that PC the runs had left 35.7 GB of copies and exports there, among everybody's live work, and the guard
// refused their own deletes. Its TEMP is its lane's own folder (runTemp), and the clean-up takes that with the lane (cleanwt.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathKey, realPath } from './config.mjs';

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
/** a new folder of the caller's own, <temp>/norn/<prefix>--XXXXXX (dir: in that folder). Two dashes, which nobody types: by them (MADE) the clean-up tells it from a folder that a person
 *  or an agent put there */
export const mkScratch = (prefix, dir = scratchHome()) => fs.mkdtempSync(path.join(dir, `${prefix.replace(/-$/, '')}--`));
export const MADE = /--[A-Za-z0-9]{6}$/;

// p is in dir, by their real paths: a run's TEMP has the real path of a folder that the machine's TEMP can name in another way
const inside = (p, dir) => pathKey(p).startsWith(pathKey(dir) + '/');
// all lanes' temp folders. On macOS in the short /tmp: its temp folder alone has 56 characters, and a unix socket's path may have 103 there
export const lanesHome = (platform = process.platform) => path.join(platform === 'darwin' ? '/tmp' : machineTemp(), `${path.basename(scratchRoot())}-lanes`);
/** p is in the machine's temp folder or in a lane's */
export const inTemp = (p, platform) => inside(p, machineTemp()) || inside(p, lanesHome(platform));
// two installs on one machine can have a project of the same name: the state's path tells them apart, the real one, for a link or an 8.3 name in it is no other install
const tag = s => createHash('sha1').update(process.platform === 'win32' ? s.toLowerCase() : s).digest('hex').slice(0, 6);
/** where a state's lanes have their temp folders: <temp>/norn-lanes/<project>-<tag>, on macOS /tmp/norn-<uid>-lanes/<tag>. A state inside Norn's own folder is a test's: it has them
 *  in itself, so they go with it */
export function lanesTemp(state, platform = process.platform) {
  const s = path.resolve(state), real = realPath(s);
  return inside(s, scratchRoot()) ? path.join(s, 'tmp') : path.join(lanesHome(platform), platform === 'darwin' ? tag(real) : `${path.basename(real)}-${tag(real)}`);
}
/** the temp folder of a run (its spec): its lane's; a check-in and a run of no lane have one of their own. -> its spellings, the one to use first: the real path, for Windows can hand out
 *  an 8.3 form and a Mac's /tmp is a link; where that has a blank the given one, for an unquoted $TEMP/x would be two words. Claude Code compares the texts, so its --add-dir gets both.
 *  Only the links above the folder are followed: one in its place would make what it points to the run's own */
export function tempNames({ state, lane, kind, run }) {
  const dir = lanesTemp(state), name = lane && kind !== 'checkin' ? lane : run, given = path.join(dir, name), real = path.join(realPath(dir), name);
  return [...new Set(/\s/.test(real) ? [given, real] : [real, given])];
}
/** that folder as the run's TEMP names it and the guard goes by it */
export const runTemp = spec => tempNames(spec)[0];
const STATE_FILE = 'state.path';
/** that folder, made, and beside it a file with the state's path */
export function makeRunTemp(spec) {
  const own = runTemp(spec);
  fs.mkdirSync(own, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(path.dirname(own), STATE_FILE), realPath(spec.state));
  return own;
}
/** the state's path when dir holds the temp folders of a state that is gone, while its drive is there | null: its install was moved (norn relocate) or removed, and no pass of its own looks there */
export function goneState(dir) {
  let state; try { state = fs.readFileSync(path.join(dir, STATE_FILE), 'utf8'); } catch { return null; /* no run made it: nothing says whose it is */ }
  return path.isAbsolute(state) && !fs.existsSync(state) && fs.existsSync(path.parse(state).root) ? state : null;
}
