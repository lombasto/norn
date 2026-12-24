// The check-in diet: a check-in thinks only when there is something to decide, sized to the wake (the owner wants it tunable per task).
//   routine ends   - a run end the policy calls routine (policy.checkin.routine) is handled by code in the tick, never by a model:
//                    merge_done = a MERGE run ended DONE (its norn done result) -> reviewed; worker_done_stage = a worker DONE with a
//                    pushed head on an auto-stage lane -> reviewed: mergeq lands its deliverable by code
//                    (landing.mjs; a failed landing asks for its own run). Every action is a run review record by: launcher
//                    with { routine, why }. STOPPED / HANDOFF / no-result / an unpushed head / a question by the run: a model.
//   debounce       - run ends within policy.checkin.debounce_min wake ONE tick (at the oldest new end + the window).
//   lane levels    - full (today) | on-end (its running / stall / idle facts never wake: a long design run is not re-reviewed
//                    while it runs) | none (none of its run facts wake; forced ticks still read STATUS).
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { boundedSync } from './bounded.mjs';
import { localDay, localMidnight } from './clock.mjs';
import { readEvents, recordsFile, fold, record, loadState, homeOf, roleAddrIn, RUN_ID_RE } from './records.mjs';
import { endOf, isWork } from './gate.mjs';
import { isMergeStage } from './usageguard.mjs';
import { POLICY_DEFAULTS, laneMatch } from './policy.mjs';

export const ROUTINE_KINDS = ['merge_done', 'worker_done_stage'];   // = the policy.checkin.routine row's options
// the defaults live in policy.mjs (the Settings rows): merge_done only reviews; worker_done_stage acts only on auto_stage lanes (none by default)
export const checkinPolicy = policy => ({ ...POLICY_DEFAULTS.checkin, ...(policy?.checkin || {}) });

/** the check-in level of a lane: none | on-end | full (a lane in both lists = none, the narrower promise) */
export const laneLevel = (cp, lane) => (laneMatch(cp.none_lanes, lane) ? 'none' : laneMatch(cp.on_end_lanes, lane) ? 'on-end' : 'full');
/** a MERGE run, told by its stage alone: a lane may be named auto-merge, and its work is reviewed and lands as any other's */
export const isMergeRun = d => isMergeStage(d?.stage);

// ---------- routine ends ----------
/** a ref is on the remote: the worktree's remote-tracking branch is at (or past) the head - local refs only, no fetch */
export function pushedHead(wt, branch, head, git = 'git') {
  if (!wt || !branch || !head) return false;
  const r = boundedSync(git, ['merge-base', '--is-ancestor', head, `refs/remotes/origin/${branch}`], { cwd: wt, timeout: 10000 });   // proc-hygiene: tree-killing timeout
  return r.status === 0 && !r.error;
}
// the run itself asked something: a question it created, or a mail it sent to the check-in
const askedBy = (recEvs, mailEvs, id, home) => recEvs.some(e => e.run === id && e.kind === 'question' && e.ev === 'create')
  || mailEvs.some(e => e.run === id && e.ev === 'send' && e.data?.to === roleAddrIn('checkin', home));

/** a routine end -> { kind, action: review | stage, why, ... } or null (a model decides). ctx: { cp, recEvs, mailEvs, pushed(wt, branch, head), home } */
export function routineOf(r, { cp, recEvs = [], mailEvs = [], pushed = pushedHead, home = null }) {
  const d = r.data || {}, end = r.end || {};
  if (!isWork(d) || r.state !== 'exited' || r.review || end.outcome !== 'done') return null;
  if (askedBy(recEvs, mailEvs, r.id, home)) return null;
  if (isMergeRun(d)) return cp.routine.includes('merge_done') ? { kind: 'merge_done', action: 'review', why: `MERGE ${r.id} (${d.lane}) ended DONE (its norn done result): nothing to decide` } : null;
  if (!cp.routine.includes('worker_done_stage') || !laneMatch(cp.auto_stage, d.lane)) return null;
  if (!end.head || !end.branch || end.branch === 'main' || end.dirty?.files) return null;
  if (!pushed(d.worktree, end.branch, end.head)) return null;
  return { kind: 'worker_done_stage', action: 'stage', sha: end.head, branch: end.branch,
    why: `${r.id} (${d.lane}) ended DONE at pushed ${end.head.slice(0, 7)} on ${end.branch}; the lane auto-stages: the standard staged merge` };
}

const fwd = p => String(p).replace(/\\/g, '/');
/** the standard staged merge of a routine worker end: merge-brief --sha, then the MERGE run queued in the merge line (norn run --queue) */
export function stageArgs(p, r, rt, cp) {
  const d = r.data || {}, lane = d.lane, up = String(lane).toUpperCase();
  const reviews = d.notes ? path.dirname(d.notes) : path.join(p.briefs_dir || p.root || '.', lane);
  const out = fwd(path.join(p.briefs_dir || p.root || '.', `task-${up}-MERGE-brief.md`));
  const brief = ['merge-brief', '--project', fwd(p.file), '--lane', lane, '--branch', rt.branch, '--worktree', fwd(d.worktree), '--notes', fwd(path.join(reviews, 'MERGE-NOTES.md')),
    '--out', out, '--sha', rt.sha];
  const run = ['run', '--queue', '--project', fwd(p.file), '--lane', lane, '--stage', 'MERGE', '--brief', out, '--executor', 'claude',
    ...(cp.merge_agent ? ['--agent', cp.merge_agent] : []), '--model', cp.merge_model, '--effort', cp.merge_effort, '--as', 'launcher'];
  return { brief, run, out };
}
// With --json the result is the whole stdout. Only out (for display) joins stdout and stderr: warnings may name other runs.
// A start takes minutes on a loaded machine (its git checks, up to 1 s each): cut off at 60 s, 8 merge starts in 5 days left no reason behind
// ("stuck - norn run --queue exit 1:") and one a run nobody ran. ms: a caller's own limit; a child cut off says so first
export const cliMs = args => (args[0] === 'run' || args[1] === 'resolve' ? 5 * 60000 : 60000);   // deliverables resolve starts its run in the same call
export const metaCli = (metaCmd, env = process.env, { ms = null } = {}) => args => {
  const timeout = ms ?? cliMs(args), r = spawnSync(process.execPath, [metaCmd, ...args], { encoding: 'utf8', timeout, windowsHide: true, env });
  const late = r.error?.code === 'ETIMEDOUT' ? `norn ${args[0]} had no answer after ${Math.round(timeout / 1000)} s: stopped\n` : '';
  return { code: r.status ?? 1, stdout: r.stdout || '', out: `${late}${r.stdout || ''}${r.stderr || ''}`.trim() };
};

// norn run or deliverables resolve. A missing or malformed result proves neither a dispatch nor a refusal (its child was cut off or killed after it wrote the
// record): the log of state says - the run of that lane and stage (args name them, else the caller) recorded since the call. 8 of 9 plan stages that read "refused" had been queued or started
const argOf = (args, f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
export function dispatchRun(cli, args, { state = null, lane = argOf(args, '--lane'), stage = argOf(args, '--stage') } = {}) {
  const since = Math.floor(Date.now() / 1000) * 1000;   // a record's time is in whole seconds
  const { code, stdout, out } = cli([...args, '--json']);
  let x;
  try { x = JSON.parse(stdout); } catch { /* no JSON result: keep the child's diagnostics below */ }
  if (code === 0 && (x?.status === 'queued' || x?.status === 'started') && typeof x.run === 'string' && RUN_ID_RE.test(x.run)) return { code, run: x.run, ...(x.status === 'started' ? { started: true } : {}) };
  if (code !== 0 && x?.status === 'refused' && x.code === code && x.reason) return { code, reason: x.reason, out: `REFUSED: ${x.reason.text}` };
  const made = !x && state && lane ? Object.values(loadState(state).items).findLast(r => r.kind === 'run' && r.data?.lane === lane && r.data.stage === stage && Date.parse(r.created) >= since) : null;
  return made ? { code: 0, run: made.id } : { code, out };
}

/**
 * The tick's code pass over unreviewed ends: every routine one is handled and recorded (run review by: launcher, data { refs, routine,
 * why }). o: { pushed, now }. Returns [{ id, kind, ok, note }]. MERGE-FIRST (3): a routine worker end is never staged as an LLM MERGE
 * any more - mergeq lands its deliverable (landing.mjs); only a failed landing asks for a run (its resolve or MERGE).
 */
export function handleRoutineEnds(state, p, o = {}) {
  const cp = checkinPolicy(p.policy);
  if (!cp.routine.length) return [];
  const runEvs = readEvents(recordsFile(state, 'run')), recEvs = readEvents(recordsFile(state, 'question')), mailEvs = readEvents(recordsFile(state, 'mail'));
  const out = [], home = homeOf(state)?.id;   // read once: it was read for each run of the log, 3,469 reads a tick
  for (const r of Object.values(fold(runEvs).items)) {
    if (r.kind !== 'run') continue;
    const rt = routineOf(r, { cp, recEvs, mailEvs, pushed: o.pushed || pushedHead, home });
    if (!rt) continue;
    const data = { refs: [r.id], routine: rt.kind, why: rt.why };
    if (rt.action === 'stage') data.why += ' (mergeq lands it by code: a conflict queues its resolve run, a red check or slop block its MERGE)';
    record(state, { kind: 'run', ev: 'review', id: r.id, by: 'launcher', data }, { run: null, ...(o.now ? { now: o.now } : {}) });
    out.push({ id: r.id, kind: rt.kind, ok: true, note: 'reviewed' });
  }
  return out;
}

// ---------- debounce ----------
/**
 * gate verdict (run, changes) -> null (check in now) or { until ISO } (fold into one tick at the oldest new end + the window).
 * Only a wake whose MAJOR facts are all run ends waits; anything else (a question, owner words, a stall, forced / follow-up) is now.
 */
export function debounceOf(gate, { runEvs, minutes, now = Date.now(), minor = [] }) {
  if (!gate?.run || !(minutes > 0) || gate.forced || !gate.changes?.length) return null;
  const plus = gate.changes.filter(x => x.startsWith('+')), kind = x => x.slice(1).split(':')[0];
  const ends = plus.filter(x => kind(x) === 'end');
  if (!ends.length || gate.changes.some(x => !['end', 'run', 'dlv', ...minor].includes(kind(x)))) return null;
  const at = ends.map(x => endOf(runEvs, x.slice(1).split(':')[1])).filter(Number.isFinite);
  if (!at.length) return null;
  const until = Math.min(...at) + minutes * 60000;
  return now < until ? { until: new Date(until).toISOString(), ends: ends.length } : null;
}

// ---------- the dashboard line ----------
/** routine reviews by the launcher per day of this PC: { day: n } */
export function mechanicalByDay(state, { since = 0 } = {}) {
  const out = {};
  for (const e of readEvents(recordsFile(state, 'run'))) if (e.ev === 'review' && e.by === 'launcher' && e.data?.routine && Date.parse(e.ts) >= since) { const d = localDay(e.ts); out[d] = (out[d] || 0) + 1; }
  return out;
}
/** the dashboard line per day of this PC: [{ day, n, mechanical, minor, full }] (n = model check-ins + mechanical ends), newest first: today so far and
 * the `days` whole days before it. A window of 7 x 24 hours cut its first day */
export function checkinDays(state, { now = Date.now(), days = 7 } = {}) {
  const since = localMidnight(now, -days), by = {}, row = d => (by[d] ??= { day: d, n: 0, mechanical: 0, minor: 0, full: 0 });
  for (const r of Object.values(fold(readEvents(recordsFile(state, 'run'))).items)) {
    if (r.kind !== 'run' || r.data?.kind !== 'checkin') continue;
    const t = Date.parse(r.created);
    if (t < since || t > now) continue;
    row(localDay(r.created))[r.data.tick_class === 'minor' ? 'minor' : 'full']++;
  }
  for (const [d, n] of Object.entries(mechanicalByDay(state, { since }))) row(d).mechanical += n;
  return Object.values(by).map(x => ({ ...x, n: x.mechanical + x.minor + x.full })).sort((a, b) => b.day.localeCompare(a.day));
}
/** doctor rows: the check-in diet in force for project p ({ level: ok | warn, text }) */
export function checkinDoctorLines(p) {
  const c = checkinPolicy(p.policy), L = x => (x.length ? x.join(', ') : 'none'), out = [];
  // SHIP-READY R1: plain words for a reader who never saw the policy keys (the warn lines below name the keys to edit)
  const said = { merge_done: 'a finished merge is reviewed', worker_done_stage: 'a finished worker on an auto-merge lane is reviewed (mergeq lands its work)' };
  const byCode = c.routine.filter(k => said[k]).map(k => said[k]);
  out.push({ level: 'ok', text: `${p.name}: check-ins: run ends within ${c.debounce_min} min share one check-in; done by code, no model turn: ${byCode.length ? byCode.join(', ') : 'nothing'}; auto-merge lanes: ${L(c.auto_stage)}; lanes that never wake a check-in: ${L(c.none_lanes)}; lanes checked only when a run ends: ${L(c.on_end_lanes)}` });
  for (const k of c.routine) if (!ROUTINE_KINDS.includes(k)) out.push({ level: 'warn', text: `${p.name}: policy.checkin.routine names ${k}, not a routine kind (${ROUTINE_KINDS.join(' | ')}): ignored` });
  if (c.auto_stage.length && !c.routine.includes('worker_done_stage')) out.push({ level: 'warn', text: `${p.name}: policy.checkin.auto_stage lists lanes but routine has no worker_done_stage: no lane is staged by code` });
  return out;
}
