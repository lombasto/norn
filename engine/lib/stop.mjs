// Stop and orphan cleanup for the CLI, dashboard, supervisor and tick. The same steps drive synchronous and asynchronous stops.
import { runSteps, runStepsAsync } from './steps.mjs';
import { SYNC_IO, ASYNC_IO } from './runio.mjs';
import { runsOf, raced, drop } from './runrecords.mjs';
import { stopIntent, intentWords } from './stopintent.mjs';
import { RunRefused, RunError } from './runerrors.mjs';
import { readJson, readRunSpec } from './runfacts.mjs';
import { hbPath } from './heartbeat.mjs';
import { lockPath } from './wtlock.mjs';

// ---------- stop ----------
// Record the kill first (a supervisor still alive then fails its `end` and stops), then kill the tree, then free lock + heartbeat.
export const stopRun = a => runSteps(stopSteps(a), SYNC_IO);
/** stopRun for the dash server: the same steps, each write / kill awaited (META-DASH-ASYNC R1) */
export const stopRunAsync = a => runStepsAsync(stopSteps(a), ASYNC_IO);
function* stopSteps({ state, locksDir, run, by, intent, why }) {
  stopIntent(intent);
  const cur = runsOf(state).find(x => x.id === run);
  // META-AUTONOMY R1: the check-in withdraws a QUEUED run (with its ruling as --why); a kill stays owner / controller
  if (by === 'checkin' && cur && cur.state !== 'queued') throw new RunRefused(`${run} is ${cur.state}: a check-in withdraws only a QUEUED run - a kill stays owner / controller`, 3);
  if (by === 'checkin' && !why) throw new RunError('a check-in withdraw needs --why (its ruling, e.g. DEC-n)');
  // OVERVIEW-TRUTH (6a): a withdraw always carries a why - with no free text beside the intent, the intent in words is the reason
  if (cur?.state === 'queued') return yield ['record', state, { kind: 'run', ev: 'withdraw', id: run, by, data: { intent, why: why || intentWords(intent) } }];
  const hb = readJson(hbPath(state, run)) || {};
  const ev = yield ['record', state, { kind: 'run', ev: 'kill', id: run, by, data: drop({ intent, why, pid: hb.pid, supervisor_pid: hb.supervisor_pid }) }];
  const rc = { state, killer: `norn stop by ${by} (pid ${process.pid})`, reason: `stop ${run}${why ? `: ${why}` : ''}` };
  yield ['kill', hb.supervisor_pid, rc];
  yield ['kill', hb.pid, rc];
  yield ['unlink', hbPath(state, run)];
  const it = runsOf(state).find(x => x.id === run);
  // META-MERGELOCK: every lock the run took (its spec's lockFiles: a MERGE holds a merge slot too), else its worktree's
  const files = readRunSpec(state, run)?.lockFiles;
  if (files?.length) for (const lf of files) yield ['release', lf, run];
  else if (it?.data.worktree && locksDir) yield ['release', lockPath(locksDir, it.data.worktree), run];
  yield* orphanSteps(state);
  return ev;
}

// a running helper whose parent no longer runs is recorded lost and killed: only the pids its own heartbeat registered, each receipted
export const stopOrphans = (state, o) => runSteps(orphanSteps(state, o), SYNC_IO);
function* orphanSteps(state, { by = 'launcher' } = {}) {
  const runs = runsOf(state), byId = Object.fromEntries(runs.map(r => [r.id, r])), stopped = [];
  for (const it of runs) {
    if (it.state !== 'running' || it.data.role !== 'helper' || !it.data.parent) continue;
    if (it.data.via === 'ask') continue;   // norn ask: a helper of an ENDED run by design
    const p = byId[it.data.parent];
    if (p?.state === 'running') continue;
    const hb = readJson(hbPath(state, it.id)) || {}, why = `parent ${it.data.parent} ${p?.state ?? 'missing'}`;
    try { yield ['record', state, { kind: 'run', ev: 'lost', id: it.id, by, data: { intent: { kind: 'withdrawn' }, why } }]; }   // S4b: a helper ends with its parent, for good
    catch (e) { if (!raced(e)) throw e; continue; }
    const rc = { state, killer: `stopOrphans by ${by} (pid ${process.pid}${process.env.META_RUN_ID ? `, ${process.env.META_RUN_ID}` : ''})`, reason: `orphaned helper ${it.id}: ${why}` };
    yield ['kill', hb.supervisor_pid, rc];
    yield ['kill', hb.pid, rc];
    yield ['unlink', hbPath(state, it.id)];
    stopped.push(it.id);
  }
  return stopped;
}
