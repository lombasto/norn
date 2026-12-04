// The dash fixture's o.syncWork for the sync tests: syncOp (engine/dash/syncwork.mjs) in a worker thread, as the server runs it, with a
// fake gh. In-process on the test's main thread, the cut's renameRetry (Atomics.wait) blocks the dashboard's own readers holding
// runs.jsonl open, so the rename-replace fails EPERM on Windows (CI-47386958707 r3). A function cannot cross into a worker: the fake gh is
// rebuilt here from plain data (priv: the ledger repo's private answer, read at each op; null = gh cannot say).
import { Worker, parentPort, workerData, isMainThread } from 'node:worker_threads';
import { syncOp } from '../../engine/dash/syncwork.mjs';

/** g = { priv } (mutable: read when an op starts) -> (op, args) -> Promise of syncOp's result */
export const syncWorker = g => (op, args) => new Promise((ok, no) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { fake: { op, o: JSON.parse(JSON.stringify(args)), priv: g.priv } } });
  w.once('message', r => (r.error ? no(new Error(r.error)) : ok(r.ok))); w.once('error', no);
  w.once('exit', c => no(new Error(`sync worker exit ${c}`)));   // after a message the promise is settled: a late reject is a no-op
});

// under its own key: syncwork.mjs's worker block (workerData.op, the real gh) also runs on this import and would answer first
if (!isMainThread && workerData?.fake) {
  const { op, o, priv } = workerData.fake;
  const gh = a => (a[1] === 'repos/synthetic/ledger' ? (priv === null ? null : `${priv}\n`) : a[1] === 'user' ? 'joiner-login\n' : null);
  try { parentPort.postMessage({ ok: syncOp(op, { ...o, gh, openPr: () => false, ledgerOpts: { push: false, gc: false } }) }); } catch (e) { parentPort.postMessage({ error: e.message }); }
}
