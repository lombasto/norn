// Norn's one folder in the system temp folder: whatever the engine or its tests put there sits under <temp>/norn. Measured 2026-12-22 on one
// PC: 110,000 folders, 22 GB, under some hundred prefixes beside other programs' live work, so nothing could tell Norn's from the rest and
// nothing removed them. The maker removes its folder when it is done; what a killed process left behind stays under this one name, where it can be told and removed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** the folder's path (it may not exist yet). POSIX: /tmp is one folder for every user of the machine, so the user's id is in the name */
export const scratchRoot = (tmp = os.tmpdir(), uid = process.getuid?.()) => path.join(tmp, uid == null ? 'norn' : `norn-${uid}`);
/** the folder, made when it is missing */
export function scratchHome() {
  const d = scratchRoot();
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
/** a new folder of the caller's own, <temp>/norn/<prefix>XXXXXX */
export const mkScratch = prefix => fs.mkdtempSync(path.join(scratchHome(), prefix));
