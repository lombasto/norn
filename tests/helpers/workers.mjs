// CI-48145329133 (third inbox-live hang, its pin row green; no Worker was alive in it: engine/lib/watchdir.mjs): a Worker shows in
// neither process._getActiveHandles() nor getActiveResourcesInfo(), and one still alive holds the process past its last row - ref'd, it keeps the loop; unref'd, node's exit
// still joins its thread, so one blocked in a native call (a spawnSync, a sync read) holds the exit until that call ends (measured:
// an unref'd worker in an 8 s execFileSync kept a 1 s file alive 9.5 s). Imported FIRST by a test file: every Worker made in the
// process after it (the engine's `import { Worker }` bindings included: syncBuiltinESMExports) is listed until its 'exit'.
import wt from 'node:worker_threads';
import { syncBuiltinESMExports } from 'node:module';

const live = new Map(), W = wt.Worker;
let n = 0;
wt.Worker = class extends W {
  constructor(file, opts) { super(file, opts); const id = ++n, what = `worker ${String(file).slice(0, 160)}${opts?.workerData ? ` ${JSON.stringify(Object.keys(opts.workerData))}` : ''}`;
    // the frame that made it: the engine module (or test) a red names, past this file and node's own
    const at = String(new Error().stack).split('\n').slice(2).map(x => x.trim()).find(x => !x.includes('/helpers/workers.mjs') && !x.includes('(node:')) ?? '';
    live.set(id, `${what} made at ${at.replace(/^at /, '')}`); this.once('exit', () => live.delete(id)); }
};
syncBuiltinESMExports();

/** the Workers made since this module loaded that have not exited: `worker <what it runs> [<workerData keys>] made at <frame>` */
export const liveWorkers = () => [...live.values()];
