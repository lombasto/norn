// W9A (PLAN-W9 3.1): the one loader of a folder of modules. A module registers by being in the folder (a CLI command module, a dashboard
// route module), so the file that dispatches names none of them and two lanes adding one each share no line. The caller awaits it at its
// own top level and keeps its entry synchronous. Its folder is invisible to the literal import scan: the caller says `// loads: <glob>`
// in its header (cisuite.mjs loadsOf), or no test pick and no cache key sees a change of a loaded module.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// a lower-case name: a draft (`_x.mjs`), a backup or a helper with another shape stays in the folder unloaded
const NAME = /^[a-z][a-z0-9-]*\.mjs$/;
/** dirUrl: the folder (a file: URL or a path) -> [{ name (no .mjs), file (its path), mod (its namespace) }], sorted by name. One at a
 *  time, in that order, so a module that throws at load fails the load the same way every time, naming its file. */
export async function loadFolder(dirUrl) {
  const dir = dirUrl instanceof URL || String(dirUrl).startsWith('file:') ? fileURLToPath(dirUrl) : String(dirUrl), out = [];
  for (const f of fs.readdirSync(dir).filter(x => NAME.test(x)).sort()) {
    const file = path.join(dir, f);
    try { out.push({ name: f.slice(0, -4), file, mod: await import(pathToFileURL(file).href) }); }
    catch (e) { throw new Error(`loadFolder: ${file} failed to load: ${e?.message ?? e}`, { cause: e }); }
  }
  return out;
}
