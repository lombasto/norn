// code-use fixture: a counted entry (countProcess after its static imports, as norn.mjs does). argv[2] = the command word.
// CU_EVERY: one run in N for kind cli; CU_RAND: the draw; CU_EXIT: the exit code; CU_HANG: print "called" and wait to be killed.
import { later } from './load-call.mjs';
import { never } from './unused.mjs';
import { countProcess, USE } from '../../../engine/lib/codeuse.mjs';

USE.kinds.cli = { every: Number(process.env.CU_EVERY || 1), blocks: true };   // the fixture pins its kind: the gate's values are not under test
const r = countProcess({ kind: 'cli', cmd: process.argv[2], entry: import.meta.url, rand: process.env.CU_RAND ? () => Number(process.env.CU_RAND) : Math.random });
later(1);
void never;
console.log(JSON.stringify({ ...r, inspector: process.moduleLoadList.includes('NativeModule inspector') }));
if (process.env.CU_HANG) setInterval(() => {}, 1000);
process.exitCode = Number(process.env.CU_EXIT || 0);
