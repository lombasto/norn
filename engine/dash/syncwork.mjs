// NORN-UI-SYNC + dash-speed S8b2: the dashboard's heavy git / sync steps off its event loop. Settings > Sync's set up / join (check = its
// dry run, apply = pause, cut, publish + fetch, resume), its reconcile pass and its home name (the claims ref + the names cache), and the
// roadmap's link check (a branch / sha link asks the project's repo) and tree (adopt apply's ROADMAP view) are the library's own
// synchronous functions - no second path and no CLI child: a worker thread runs one and posts { ok: result } | { error, kind }. syncWork
// starts that worker (the routes' default; tests pass o.syncWork); syncOp is exported for the server tests, which call it with a fake gh.
import path from 'node:path';
import { Worker, parentPort, workerData, isMainThread } from 'node:worker_threads';
import { syncJoin, renameHome, loopGit } from '../lib/sync.mjs';
import { reconcile } from '../lib/reconcile.mjs';
import { localClaims } from '../lib/claims.mjs';
import { ledgerConfig } from '../lib/ledger.mjs';
import { fedOf } from '../lib/claimsref.mjs';
import { homeOf } from '../lib/records.mjs';
import { checkLinks, buildTree, RoadmapError } from '../lib/roadmap.mjs';

const ERRS = { RoadmapError };   // the errors a route maps to a status (a refused link = 400): rebuilt on this side of the worker

/** op 'join': o = syncJoin's o. op 'reconcile': o = { state, machine, metaRoot, machineFile, by, dry } -> reconcile's result + { off }.
 *  op 'name': o = { machine, metaRoot, machineFile, home, name, by } -> renameHome's result. op 'links': o = { stateDir, links, project,
 *  item } -> checkLinks's stored forms. op 'tree': o = { stateDir, project } -> buildTree's tree. op 'git': o = { dir, args } -> the sync
 *  loop's git stdout (sync.mjs loopGit, async: the worker awaits it) */
export function syncOp(op, o) {
  if (op === 'git') return loopGit({ dir: o.dir }, o.args);
  if (op === 'join') return syncJoin(o);
  if (op === 'name') { const cfg = ledgerConfig(o.machine, { metaRoot: o.metaRoot, machineFile: o.machineFile }); return cfg ? renameHome(cfg, { home: o.home, name: o.name, by: o.by }) : { off: true }; }
  if (op === 'links') return checkLinks(o.stateDir, o.links, { project: o.project, item: o.item });
  if (op === 'tree') return buildTree({ stateDir: o.stateDir, project: o.project });
  if (op !== 'reconcile') throw new Error(`unknown sync op ${op}`);
  if (!homeOf(o.state)) return { off: true, pairs: [], carded: 0, written: [], applied: [] };
  const cfg = ledgerConfig(o.machine, { metaRoot: o.metaRoot, machineFile: o.machineFile });
  const claims = localClaims(fedOf(cfg));   // the last fetched claims, as norn sync reconcile
  return reconcile(path.resolve(o.state), { by: o.by, claims, dry: !!o.dry });
}

/** one op in a worker thread -> Promise of its result (args go through JSON: a project's functions stay behind) */
export const syncWork = (op, args) => new Promise((ok, no) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { op, o: JSON.parse(JSON.stringify(args)) } });
  w.once('message', r => (r.error ? no(new (ERRS[r.kind] ?? Error)(r.error)) : ok(r.ok))); w.once('error', no);
  w.once('exit', c => no(new Error(`sync worker exit ${c}`)));   // after a message the promise is settled: a late reject is a no-op
});

/** the sync loop's git (sync.mjs loopOf's git) in the worker: the dashboard's loop, off its event loop */
export const loopGitWork = (cfg, args) => syncWork('git', { dir: cfg.dir, args });

if (!isMainThread && workerData?.op) {
  const fail = e => parentPort.postMessage({ error: e.message, kind: e.constructor?.name });
  try { Promise.resolve(syncOp(workerData.op, workerData.o)).then(ok => parentPort.postMessage({ ok }), fail); } catch (e) { fail(e); }
}
