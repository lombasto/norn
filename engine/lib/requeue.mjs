// Re-queue a chain for the CLI and dashboard: replace a queued run, rewire dependents and carry its holds forward.
import { queueSteps, heldRefusal, queueSpecPath } from './runs.mjs';
import { runSteps, runStepsAsync } from './steps.mjs';
import { SYNC_IO, ASYNC_IO, readCollideHolds } from './runio.mjs';
import { runsOf } from './runrecords.mjs';
import { readJson } from './runfacts.mjs';
import { RunRefused, RunError } from './runerrors.mjs';
import { RecordError, PRIORITIES } from './records.mjs';
import { fwd } from './config.mjs';

// META-AUTONOMY R1 (DEC-106 / 107 / 111: stop + hand re-queue of a whole chain): `norn requeue RUN-n --after ... --why W` - a QUEUED run
// re-queued with new conditions, one verb. The new run keeps the old one's launch spec (lane, stage, round, brief, executor, model,
// priority, not_before ...) and names it (replaces); the old one is withdrawn naming the new one (withdraw.next: conditions on it follow
// there, after.mjs follow); every queued run whose after: names the old one is rewired onto the new one (a rewire event + its spec).
// Roles: owner / dashboard / controller / checkin; --why required; never a RUNNING run (exit 3). -> { run, next, rewired: [ids] }
export const REQUEUE_ROLES = ['owner', 'dashboard', 'controller', 'checkin'];
// notBefore: undefined keeps the old run's not_before, null clears it (DEC-337: a limit clock the early reopen left behind), an ISO sets it.
// MERGE-FIRST: priority undefined keeps the old run's, after undefined keeps its after: conditions (`norn requeue RUN-n --priority P0`).
// dash-speed S7 (DIR-b-37): one re-queue, two drivers - the CLI runs its writes sync; the dashboard awaits them (recordAsync: a busy records
// lock is a timer there, never an Atomics.wait that freezes every page), so the checks and the order are this one generator in both
export function requeueRun(a) { return runSteps(requeueSteps(a), SYNC_IO); }
export const requeueRunAsync = a => runStepsAsync(requeueSteps(a), ASYNC_IO);
/** the re-queue's own arguments, checked before any read: a RunError names the first that is wrong */
function requeueArgs({ by, why, notBefore, priority }) {
  if (!REQUEUE_ROLES.includes(by)) throw new RunError(`role ${by ?? '(none)'} may not re-queue a run (allowed: ${REQUEUE_ROLES.join(', ')})`);
  if (!why || !String(why).trim()) throw new RunError('norn requeue needs --why (the ruling, e.g. DEC-n)');
  if (notBefore && Number.isNaN(Date.parse(notBefore))) throw new RunError(`--not-before ${notBefore}: an ISO time or none`);
  if (priority !== undefined && !PRIORITIES.includes(priority)) throw new RunError(`--priority ${JSON.stringify(priority)}: want ${PRIORITIES.join(' | ')}`);
}
function* requeueSteps({ state, run, after, by, why, notBefore, priority }) {
  requeueArgs({ by, why, notBefore, priority });
  const cur = runsOf(state).find(r => r.id === run);
  if (!cur) throw new RunError(`${run} does not exist in ${state}`);
  if (cur.state !== 'queued') throw new RunRefused(`${run} is ${cur.state}: only a QUEUED run is re-queued (a kill stays owner / controller: norn stop)`, 3);
  heldRefusal(state, cur.data.lane, by);
  const spec = readJson(queueSpecPath(state, run));
  if (!spec) throw new RunError(`${run}: its queue spec is missing (${fwd(queueSpecPath(state, run))})`);
  after ??= cur.data.after ?? [];
  if (after.some(c => c.kind === 'run' && c.id === run)) throw new RunError(`--after names ${run} itself`);
  const { replaces: _r, ...keep } = spec;
  const retry = cur.data.requeue_of && runsOf(state).find(r => r.id === cur.data.requeue_of)?.end?.startup_crash;
  const nb = retry || notBefore === undefined ? cur.data.not_before : notBefore === null ? undefined : new Date(Date.parse(notBefore)).toISOString();
  const next = (yield* queueSteps({ ...keep, state, after, replaces: run, notBefore: nb, priority: priority ?? cur.data.priority ?? keep.priority })).run;
  try { yield ['record', state, { kind: 'run', ev: 'withdraw', id: run, by, data: { intent: { kind: 'superseded', run: next }, why: String(why), next } }]; } catch (e) {
    if (!(e instanceof RecordError)) throw e;   // the fill started it meanwhile: undo the re-queue
    yield ['record', state, { kind: 'run', ev: 'withdraw', id: next, by: 'launcher', data: { intent: { kind: 'withdrawn' }, why: `re-queue of ${run} lost a race: ${e.message}` } }];
    throw new RunRefused(`${run}: ${e.message}`, 3);
  }
  const rewired = [];
  for (const q of runsOf(state).filter(r => r.state === 'queued' && r.id !== next && (r.data.after || []).some(c => c.kind === 'run' && c.id === run))) {
    const swapped = q.data.after.map(c => (c.kind === 'run' && c.id === run ? { ...c, id: next } : c));
    yield ['record', state, { kind: 'run', ev: 'rewire', id: q.id, by, data: { after: swapped, why: String(why), from: run, to: next } }];
    const f = queueSpecPath(state, q.id), s = readJson(f);
    if (s) yield ['write', f, JSON.stringify({ ...s, after: swapped }, null, 1)];
    rewired.push(q.id);
  }
  // work-order W1: a re-queued run keeps its holds - its collide-holds entry (its since too) moves to the new id
  if (readCollideHolds(state)[run]) yield ['holds', state, H => { const { [run]: h, ...rest } = H; return h ? { ...rest, [next]: h } : H; }];
  return { run, next, rewired, priority: runsOf(state).find(r => r.id === next)?.data.priority ?? null };
}
