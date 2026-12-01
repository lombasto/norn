// code-use fixture: openCount with root CU_ROOT and state CU_STATE (the rule already passed); imports CU_ROOT/mod.mjs after the session
// opened, calls it, then rewrites mod.mjs at the same length while it runs: the line must carry the executed source's sha.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openCount } from '../../../engine/lib/codeuse.mjs';

const root = process.env.CU_ROOT, mod = path.join(root, 'mod.mjs');
openCount({ kind: 'cli', cmd: 'edit', entry: import.meta.url, state: process.env.CU_STATE, root });
const m = await import(pathToFileURL(mod).href);
m.f();
fs.writeFileSync(mod, fs.readFileSync(mod, 'utf8').replace('one', 'two'));
