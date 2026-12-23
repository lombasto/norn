// Starts after a bad end: the tick relaunches lost runs and sends the notice; the supervisor checks resume policy and queues the startup retry.
import fs from 'node:fs';
import { startRun, resumeSpec, queueRun } from './runs.mjs';
import { record } from './records.mjs';
import { runsOf, tryRecord, drop } from './runrecords.mjs';
import { relaunchable } from './handoffs.mjs';
import { readRunSpec } from './runfacts.mjs';
import { RunRefused } from './runerrors.mjs';
import { releaseLock } from './wtlock.mjs';
import { usageRefusal } from './usageguard.mjs';

/** the HANDOFF auto-resume policy (cadence auto_resume_handoff / auto_resume_max, the weekly guard) for a run's spec -> { refused | null, count, max }.
 * RM-37: a pause never refuses it - startRun queues the resume while a pause holds starts (pausemode.mjs), and the fill starts it on release */
export function autoResumeRefusal(spec, state) {
  const pol = spec.policy || {}, count = spec.resumes || 0, max = Number.isInteger(pol.auto_resume_max) ? pol.auto_resume_max : 2;
  const refused = pol.auto_resume_handoff === false ? 'auto-resume off' : count >= max ? `cap ${count}/${max}`
    : usageRefusal(spec, state, { rate: false });   // the weekly guard (one home with the queue fill: usageguard.mjs)
  return { refused: refused || null, count, max };
}
// a work run lost for a certain death (DEAD_CAUSES) is relaunched once from its spec under the auto-resume policy, or its resume record
// says why not (the check-in rules it) -> [{ id, cause, boot?, next?, refused? }]
export function relaunchLost(state, { now = Date.now(), start = startRun } = {}) {
  const out = [];
  for (const it of runsOf(state)) {
    if (!relaunchable(it, now)) continue;
    const spec = readRunSpec(state, it.id);
    let next = null, refused = 'no spec file', count = spec?.resumes || 0, max = spec?.policy?.auto_resume_max ?? 2;
    if (spec) {
      try {
        const resume = resumeSpec(spec, { resumes: count + 1, resumeOf: it.id, queue: true });
        ({ refused, count, max } = autoResumeRefusal({ ...spec, budget: resume.budget }, state));
        if (!refused) {
          for (const f of spec.lockFiles ?? (spec.lockFile ? [spec.lockFile] : [])) releaseLock(f, it.id);   // the dead supervisor's locks
          ({ run: next } = start(resume));
        }
      } catch (e) { refused = e instanceof RunRefused ? `${e.code === 3 ? 'writer' : 'worker cap'}: ${e.message}` : `error: ${e.message}`; }
    }
    const why = `${it.lost.cause}: ${it.lost.why}`;
    if (tryRecord(state, { kind: 'run', ev: 'resume', id: it.id, by: 'launcher', data: next ? { next, count: count + 1, max, why } : { refused, count, max, why } }) && next)
      tryRecord(state, { kind: 'run', ev: 'review', id: it.id, by: 'launcher', data: { refs: [next], routine: 'lost_resume', why: `lost (${why}) -> auto-resumed ${next}` } });
    out.push(drop({ id: it.id, cause: it.lost.cause, boot: it.lost.boot, next, refused }));
  }
  return out;
}
/** one owner notice per sweep pass that handled dead runs (relaunchLost rows) -> { title, body } | null */
export function lostNotice(rows, project = '') {
  if (!rows.length) return null;
  const boot = rows.find(r => r.boot)?.boot, m = rows.filter(r => r.next).length;
  const list = rows.map(r => r.next ? `${r.id} -> ${r.next}` : `${r.id} (not relaunched: ${r.refused})`).join(', ');
  const head = boot ? `machine rebooted at ${boot.slice(0, 16).replace('T', ' ')}Z` : 'run supervisor gone';
  return { title: `${project ? project + ': ' : ''}${head}`, body: `${head}: ${rows.length} run${rows.length === 1 ? '' : 's'} lost, ${m} relaunched (${list})` };
}

// Only the winner of the queue write may report the retry. Review and ledger are independent:
// losing either after the reservation must never buy a second launch.
export function queueStartupRetry(spec, exitMs, log, review = record) {
  const { state, run, lane, stage, ledger } = spec;
  let next, why;
  try {
    const r = runsOf(state).find(x => x.id === run);
    if (r?.state !== 'exited' || r.end?.outcome !== 'crash' || r.end.swept || r.review || r.end.startup_crash?.verdict !== 'eligible') return;
    const notBefore = new Date(exitMs + 60000).toISOString();
    const { replaces: _r, promptText: _p, collide_prompt: _c, input: _i, dod_since: _d, ...fresh } = resumeSpec(spec);
    next = queueRun({ ...fresh, requeueOf: run, notBefore }).run;
    why = `no turn observed; retry 1/1 queued as ${next}, not before ${notBefore}; another crash stops here`;
  } catch (e) { log(`startup retry not queued: ${e.message}`); return; }
  log(why);
  try { review(state, { kind: 'run', ev: 'review', by: 'launcher', id: run, data: { routine: 'startup_retry', refs: [next], why } }); }
  catch (e) { log(`startup retry review failed: ${e.message}`); }
  if (ledger) {
    try { fs.appendFileSync(ledger, `- lane ${lane} ${stage} ${run}: ${why}.\n`); }
    catch (e) { log(`startup retry ledger append failed: ${e.message}`); }
  }
}
