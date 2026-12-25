// NORN-WATCH S1 (DIR-83, DEC-684; NORN-WATCH-SPEC.md sec. 3): the resume digest. LEVEL-triggered:
// every row comes from STATE on every call (DONE and not merged, a crash with no successor, an open Q, a directive nothing cites)
// and leaves when the target state is reached, never because someone read it; a bad end also leaves once a ruling answers it. A row about an ended
// run, a directive or a stale decision also leaves with the window (WINDOW_H): its section's title says the hours. Read-only: writes no record.
// Sections: finished (not on main; and a possible partial revert of a merged deliverable the tick found, road-hardening S2), queued (+ after / inputs, evaluated by S4), questions, ended (no clean successor), directives,
// ci (META-CIWATCH: the project's main CI is red - the run, its sha, its failing tests; leaves when a LATER main run is green),
// overlap (GAP-12: a running lane's changed files overlap a remote branch or open PR; leaves when the lane stops or the overlap goes),
// lanes (lifecycle.mjs: an idle or stopped lane the check-in must start / resume, park or archive; an archived lane's worktree with work nobody else has, clean.mjs),
// stalled (stalled-plan S1, proposals.mjs stalledPlans: an open plan stage of an active lane nobody queued past policy.plans.stall_hours),
// homes (RM-46 S1d: a synced dir's refused cross-home writes and copies that did not fold),
// stale_decisions (RM-a-58: decisions whose governed paths changed on main in the window - stated / runs links only, LINKS.stale_sources -
// declinks.mjs's stored index; read only; views.mjs renderDigest prints it as section 15).
// mail (HOME-MAIL S2: each mail for this home's controller not acked yet, with its age; leaves at the ack),
// sync (HOME-MAIL S3: a home's heartbeat past the limit, our mails unacked at another home past the limit, one row per home; leaves when the rule holds).
// split (usage-context S5: a queued run whose peers' p75 turns pass policy.sizing.split_turns, its peers named; leaves when it starts or the line moves).
import { loadState, loadShared, heldLanes, holdWho, homeOf, laneId, laneHere, SHARED_KINDS, KINDS, roleAddr } from './records.mjs';
import { deliverablesView, deliverableConfig, mergeBacklog, backlogMax, loadDeliverables, revertRows } from './deliverables.mjs';
import { fwd } from './dlvmerge.mjs';
import { makeGit } from './dlvgit.mjs';
import { makeEval, follow } from './after.mjs';
import { condText } from './queuewords.mjs';
import { readiness } from './runs.mjs';
import { projectCi } from './ciwatch.mjs';
import { unplacedNow, loadRoadmap } from './roadmap.mjs';
import { possibleAnswers } from './qreconcile.mjs';
import { unshaped } from './runasks.mjs';
import { asksOwner } from './qshown.mjs';
import path from 'node:path';
import { guardRows } from './guard.mjs';
import { runDrift } from './drift.mjs';
import { digestRow } from './slop/daily.mjs';
import { slopOn } from './policy.mjs';
import { adviceDigestRow } from './advice.mjs';
import { critiqueRows } from './critique.mjs';
import { dupPairs } from './dupdirs.mjs';
import { ordersInForce } from './inforce.mjs';
import { wholeHold, readHold, holdItem, noticeMin, holdBudget } from './holds.mjs';
import { usageReading } from './liveusage.mjs';
import { overlapRows, overlapOn } from './overlap.mjs';
import { lanesToActOn, lanePolicy, ciFixPlan } from './lifecycle.mjs';
import { laneWorld, lanesState, heldReplies } from './lanestate.mjs';
import { notesDirOf } from './laneout.mjs';
import { readSync } from './claims.mjs';
import { readCollide } from './intents.mjs';
import { applyNeed, demotedWhy } from './collide.mjs';
import { readLinks, staleRows } from './declinks.mjs';
import { controllerMail } from './mail.mjs';
import { LIVE, endEv, runEnd, stopOf } from './runchain.mjs';
import { isMergeRun } from './checkins.mjs';
import { actedOn, reviewKind, unclosedWork, unclosedActs } from './closure.mjs';   // run-closure: the one copy (S1) and the standing check (S3)
import { branchesView, readBranches, runOnMain } from './branches.mjs';
import { heldWork, cleanBegins } from './clean.mjs';
import { stalledPlans, stallHours } from './proposals.mjs';
import { homesStatus, alertLimits } from './sync.mjs';
import { metaRoot, pathKey } from './config.mjs';
import { openBreaches, breachWords } from './speedfix.mjs';
import { predictTurns, splitLine, sizingThresholds } from './sizing.mjs';

const H = 3600e3;
export const WINDOW_H = 72;
const NOT_WORK = ['checkin', 'fake', 'audit'];
const isWork = d => !NOT_WORK.includes(d.kind) && d.role !== 'helper' && !d.parent;
const BAD_END = ['crash', 'no-result'];
const isMain = b => !b || b === 'HEAD' || b === 'main' || b === 'master';
const age = (now, ts) => +((now - Date.parse(ts)) / H).toFixed(1);

function finished(runs, dlvRows, { now, git, facts, cited }) {
  const rows = [];
  for (const d of dlvRows) {   // DLV-MERGED-TRUTH: the state comes from deliverablesView (dlvMerged), the one merge rule
    if (d.state !== 'done' && d.state !== 'unknown') continue;
    if (d.record_state === 'parked' && !d.park?.expired) continue;
    if (d.record_state === 'superseded' || d.record_state === 'dropped') continue;   // META-GTP-MERGEQ piece 0, RM-b-69: terminal
    rows.push({ id: d.id, kind: 'deliverable', lane: d.lane ?? null, branch: d.branch ?? null, run: d.run ?? null, days: d.days ?? null,
      what: d.delivers || '', why: d.state === 'unknown' ? `${d.state_word}${d.ruling ? ` - ruling ${d.ruling} in the Inbox` : ''}` : 'done, not merged' });
  }
  const covered = new Set(dlvRows.map(d => d.run).filter(Boolean));
  for (const r of runs) {
    const e = endEv(r);
    if (!e || e.ev !== 'end' || e.data?.outcome !== 'done' || now - Date.parse(e.ts) > WINDOW_H * H) continue;
    const rk = reviewKind(r, cited);
    if (rk === 'acted' || covered.has(r.id)) continue;
    // merge-credit MC1: the scan's one answer (branches.mjs runOnMain), whoever landed it; no commit of its own leaves nothing off main. The
    // scan judges the run's own commits, not a branch's name: a MERGE run has none and no branch once its merge worktree is gone (29 landed
    // merges of one project stood here as "not on main", 22 December) - nor before its first scan, some minutes after its end
    const g = facts?.runs?.[r.id];
    if (runOnMain(g, r) || g?.on_main === 'none' || (!g && isMergeRun(r.data))) continue;
    const wt = r.data.worktree;
    // S5: the branch + head recorded at the end win; the worktree's CURRENT branch (wrong once it is reused) is the fallback
    const out = e.data?.branch || !wt ? null : git(wt, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true });
    const branch = e.data?.branch || (out ? out.trim() : null);
    if (branch && isMain(branch)) continue;                                  // committed on main itself
    if (branch && dlvRows.some(d => d.branch === branch && d.state !== 'done')) continue;
    rows.push({ id: r.id, kind: 'run', lane: r.data.lane ?? null, stage: r.data.stage ?? null, branch, worktree: fwd(wt) || null,
      review: rk, ended: e.ts, hours: age(now, e.ts), why: branch ? 'DONE, branch not on main' : 'DONE, worktree gone or unreadable: branch unknown' });
  }
  return rows;
}

// a bad end already dealt with: acted on (its review, a ruling that names it: closure.mjs reviewKind, as finished reads it), dropped or ruled landed, gone on
// under another id (after.mjs follow), or stopped for good or for other work by its stopper's own word. 29 of 52 bad ends of norn stood here up to 72 h
// after that, and each check-in explained them once more
function handled(r, { items, cited }) {
  const it = stopOf(r)?.data?.intent;
  return reviewKind(r, cited) === 'acted' || !!r.drop || !!r.landed || ['superseded', 'withdrawn', 'discarded'].includes(it?.kind) || follow(items, r, new Set()).id !== r.id;
}
function ended(runs, { now, facts, items, cited }) {
  const rows = [];
  for (const r of runs) {
    const e = endEv(r), at = runEnd(r)?.ts;   // what the last event says, and when the run stopped: a stage started after that took over
    if (!e || now - Date.parse(at) > WINDOW_H * H) continue;
    const bad = r.state === 'lost' || r.state === 'killed' || (r.state === 'exited' && BAD_END.includes(e.data?.outcome));
    if (!bad || runOnMain(facts?.runs?.[r.id], r) || handled(r, { items, cited })) continue;   // merge-credit MC1: a bad end whose work is on main landed, nothing waits
    const stage = r.data.stage ?? null;
    const next = runs.find(x => x.id !== r.id && x.data.lane === r.data.lane && (x.data.stage ?? null) === stage && Date.parse(x.created) >= Date.parse(at));
    if (next) continue;
    rows.push({ id: r.id, lane: r.data.lane ?? null, stage, state: r.state, outcome: e.data?.outcome ?? r.state, exit: e.data?.exit ?? null,
      dirty: e.data?.dirty ?? null, external_term: e.data?.external_term ?? null, ended: at, hours: age(now, at),
      worktree: fwd(r.data.worktree) || null, notes: r.data.notes ?? null });
  }
  return rows;
}

// v: the view - one answered here that its home has not written yet (qshown.mjs) asks nothing of this home's check-in
function questions(items, { now, byId, home, v }) {
  const qs = items.filter(i => i.kind === 'question' && (i.state === 'answered' || asksOwner(v, i))), laneOf = i => laneHere(i, home, byId);
  // AS4 (RM-b-122): an unshaped one (runasks.mjs unshaped: a run's ruling with no options) first, as its state: the check-in gives it options, rules it or withdraws it
  const rank = q => (unshaped(q) ? -1 : q.state === 'open' ? (q.data.owner_only ? 0 : 1) : 2);
  // META-Q-RECONCILE R1: an open Q a later DEC on its lane may already answer (owner words / OWNER PICK / its evidence paths)
  const pa = new Map(possibleAnswers(items, laneOf).map(x => [x.q, x]));
  // item 8 (MAIL-9 c): the check-ins that started after the owner's answer and ended without applying it (RUN-61, RUN-68 on Q-1) - a miss
  const checkins = items.filter(i => i.kind === 'run' && i.data?.kind === 'checkin' && !LIVE.includes(i.state));
  // held-reply S1 (DIR-b-39): the owner's words on a Q whose lane is held - a check-in skips it, the holder replies
  const hr = new Map(heldReplies(byId, now, home).map(x => [x.id, x]));
  const missed = q => { const at = q.history.findLast(h => h.ev === 'answer')?.ts; return at ? checkins.filter(r => r.created >= at).map(r => r.id) : []; };
  return qs.sort((a, b) => rank(a) - rank(b) || Date.parse(a.created) - Date.parse(b.created))
    .map(q => ({ id: q.id, state: unshaped(q) ? 'unshaped' : q.state, owner_only: !!q.data.owner_only, lane: laneOf(q) ?? null, title: q.data.title ?? '', hours: age(now, q.created),
      ...(pa.has(q.id) ? { answered_by: pa.get(q.id).dec, answered_why: pa.get(q.id).why } : {}), ...(q.state === 'answered' ? { missed: missed(q) } : {}),
      ...(hr.has(q.id) ? { held_reply: { who: hr.get(q.id).who, until: hr.get(q.id).until, min: hr.get(q.id).min } } : {}) }));
}

function directives(items, { now }) {
  const cites = items.filter(i => i.kind === 'decision' || i.kind === 'run').map(i => JSON.stringify([i.data, i.history.map(h => h.data)]));
  return ordersInForce(items, now).filter(i => now - Date.parse(i.created) <= WINDOW_H * H)
    .filter(i => { const re = new RegExp(`\\b${i.id}(?!\\d)`); return !cites.some(t => re.test(t)); })
    .map(i => ({ id: i.id, text: String(i.data.text || '').split('\n')[0].slice(0, 200), hours: age(now, i.created) }));
}

// S4: evalAfter (after.mjs makeEval) -> { met, gone }; a row shows the condition text, met and why it is gone (the fill holds it: needs a ruling)
// META-GTP-DAG piece 3: + ready / terms of the dry fill walk (runs.mjs readiness - the fill's own evaluator), rows in fill order
function queued(runs, { evalAfter, ready }) {
  const R = new Map(ready.map((r, i) => [r.id, { ...r, order: i }]));
  return runs.filter(r => r.state === 'queued').sort((a, b) => (R.get(a.id)?.order ?? 1e9) - (R.get(b.id)?.order ?? 1e9)).map(r => ({ id: r.id, lane: r.data.lane ?? null, stage: r.data.stage ?? null, not_before: r.data.not_before ?? null,
    after: (r.data.after || []).map(c => { const v = evalAfter(c, r.id); return { cond: condText(c), met: v.met, gone: v.gone }; }), inputs: r.data.inputs || [],
    ...(R.has(r.id) ? { ready: R.get(r.id).ready, terms: R.get(r.id).terms } : {}) }));
}

// META-CIWATCH: the cached gh read of ciwatch.mjs (one gh call at most; gh absent = no row); the cache lives in the digest's state dir.
function ciRed(project, { now, st }) {
  const r = projectCi(project, new Date(now))?.red;
  return r ? [{ id: `CI-${r.databaseId}`, repo: project.ci.repo, run: r.databaseId, sha: r.headSha ?? null, conclusion: r.conclusion, created: r.createdAt,
    hours: age(now, r.createdAt), failing: r.failing, fix: ciFixPlan(st, { run: r.databaseId }) }] : [];   // lifecycle.mjs: the ONE ci-fix lane
}

/**
 * digest(stateDir, project, { now (ms), git (makeGit()), dlv (deliverablesView rows; default computed), evalAfter }) ->
 * { project, at, window_h, sections: { finished, queued, questions, ended, directives, ci, roadmap (only once the project has a roadmap), stranded (only while a
 * queued run's after: can never be met), speed (only while a dashboard speed breach is open; speedFile: the breach log, a test's) }, counts }
 */
export function digest(stateDir, project = {}, { now = Date.now(), git = makeGit(), dlv = null, evalAfter = null, ready = null, speedFile = path.join(metaRoot(), 'local', 'dash-speed.jsonl') } = {}) {
  const st = loadState(stateDir);
  const items = Object.values(st.items);
  const runs = items.filter(i => i.kind === 'run' && isWork(i.data));
  let dlvRows = dlv;
  if (!dlvRows) dlvRows = deliverablesView({ stateDir, project, now, git }).rows;   // a git failure is an unknown row there, never a throw
  const main = deliverableConfig(project).main, facts = readBranches(stateDir), cited = actedOn(items);
  const sections = {
    finished: [...finished(runs, dlvRows, { now, git, facts, cited })],
    queued: queued(items.filter(i => i.kind === 'run'), { evalAfter: evalAfter || makeEval(stateDir, { git }), ready: (ready ||= readiness(stateDir, { now })) }),
    questions: questions(items, { now, byId: st.items, home: homeOf(stateDir), v: st }),
    ended: ended(runs, { now, facts, items: st.items, cited }),
    directives: directives(items, { now }),
    ci: ciRed({ ...project, state: stateDir }, { now, st }),
  };
  // after-chain S1: the queued runs an after: condition of which can no longer be met (makeEval's gone: the fill holds them as needs a
  // ruling) - one row each, first in the digest and in norn status, while any is there: none of them starts until the check-in rules on it
  // perf-decay D2: the dashboard's open speed breaches (the machine's <meta>/local/dash-speed.jsonl, waived ones left out), worst first,
  // while any is open: a controller sees them without the page; the dashboard queues their one speed-fix lane (routes/speed.mjs)
  const speed = openBreaches(speedFile).map(b => ({ id: b.budget, ...b, words: breachWords(b) }));
  if (speed.length) sections.speed = speed;
  const stranded = sections.queued.filter(q => q.after.some(a => a.gone));
  if (stranded.length) sections.stranded = stranded.map(q => ({ id: q.id, lane: q.lane, stage: q.stage, gone: q.after.filter(a => a.gone).map(a => `${a.cond}: ${a.gone}`) }));
  // META-CONTROLLER C4 (SPEC sec. 2): the lanes the controller holds - a check-in skips them (its writes there exit 5); only while one is held
  const held = heldLanes(st.items, now);
  if (held.length) sections.held = held.map(h => ({ id: h.id, lane: h.lane, holder: h.holder, who: holdWho(h), until: h.until,
    min: Math.max(0, Math.ceil((Date.parse(h.until) - now) / 60000)), why: h.why }));
  // road-hardening S2: a commit on main that reverts part of a merged deliverable (or the merge that brought it in) - the tick found it, wrote
  // no event: one row here until the check-in rules it (`norn deliverables revert`) or deliverables.REVERT_ROW_H passes
  for (const w of revertRows(stateDir, now)) { const d = dlvRows.find(r => r.id === w.dlv) || {};
    sections.finished.push({ id: w.dlv, kind: 'deliverable', lane: d.lane ?? null, branch: d.branch ?? null, run: d.run ?? null, days: null, what: d.delivers || '',
      why: `${w.why} - rule it (norn deliverables revert ${w.dlv} --commit ${w.commit.slice(0, 9)} --why W) or leave it` }); }
  // GAP-1 (holds.mjs): ALL queued work waits on one machine-level hold (usage guard / PAUSED) past policy.holds.notice_min - ONE row, first;
  // the walk says it holds NOW, hold.json (the tick's) says since when; it leaves when the walk no longer holds
  const hw = wholeHold(ready), hr = hw ? readHold(stateDir) : null;
  if (hw && hr?.term === hw.term) {
    const B = holdBudget(stateDir, hw.runs[0]), reading = B ? usageReading(path.dirname(path.resolve(stateDir)), B) : null;   // the account's one reading under the guard's live budget
    const it = holdItem({ ...hr, ...hw }, { now, min: noticeMin(project?.policy), reading });
    if (it) sections.hold = [{ id: 'HOLD', term: it.term, scope: it.scope, runs: it.runs, merges: it.merges, since: it.since, min: it.minutes, reason: it.reason, fix: it.fix, clears: it.clears }];
  }
  // MERGE-FIRST (4): over policy.merge.backlog_max finished-but-unlanded deliverables - ONE row; the check-in lands work before it starts lanes
  const bl = mergeBacklog(dlvRows || [], { now, max: backlogMax(project?.policy) });
  if (bl.over) sections.backlog = [{ id: 'MERGE-BACKLOG', n: bl.n, oldest_h: bl.oldest_h, max: bl.max, ids: bl.ids }];
  // the audit's Unplaced list stays in the digest until it is 0 (a check-in duty)
  const rm = unplacedNow(stateDir, { now, items: st.items, dlv: dlvRows });
  if (rm) sections.roadmap = rm.map(u => ({ id: u.id, kind: u.kind, why: u.why }));
  // META-GUARD R1: the open usage alarms (runaway / over the hand-off line / tool spam) - the check-in rules each; only while any is open
  const g = [...guardRows(stateDir), ...driftRows(runs, { now, git, main })];   // + item 3: the brief drift of an ended, unreviewed run
  if (g.length) sections.guard = g;
  // META-SLOP-A: ONE line - the last daily slop report + the branches slop holds now
  const sl = slopOn(project?.policy) ? digestRow(stateDir, now) : null;   // META-BETA-PREP: not while the one switch is off
  if (sl) sections.slop = [sl];
  // META-TEND P4: ONE line - the open model-advice cards (advice.json, the last count the Spend page / norn advise made)
  const adv = adviceDigestRow(stateDir);
  if (adv) sections.advice = [adv];
  // META-DOD 3: the plan reviews with findings (or no clean end) the check-in has not reviewed yet - the builds they hold wait for it
  const cr = critiqueRows(st.items);
  if (cr.length) sections.critique = cr;
  // gap #5: two directives in force where the newer restates the older - the check-in folds them (supersede the older by the newer)
  const dd = dupPairs(st.items, undefined, now);
  if (dd.length) sections.dupdirs = dd;
  // GAP-12: a running lane whose changed files overlap a remote branch / open PR (overlap.mjs; the tick and a lane start refresh the
  // cache, the digest only reads it) - the check-in decides: carry on, rebase onto it, or ask the owner
  const ov = overlapOn(project?.policy) ? overlapRows(stateDir, st.items) : [];
  if (ov.length) sections.overlap = ov;
  // lane norn-lifecycle item 5: no lane sits - each lane the controller moves next (lanestate.mjs: stopped, failed, off main, idle by its rule; lifecycle.mjs lanesToActOn) is the check-in's to act on this pass (CHECKIN.md 2j); a worktree
  // the clean-up kept for its work (atRisk) stays a row while it exists and its lane is archived. Only while any.
  const ln = [...lanesToActOn(lanesState(laneWorld(stateDir, { now, policy: lanePolicy(project?.policy) })), st.items, homeOf(stateDir)?.id ?? null), ...atRisk(stateDir, st.items, project), ...unclosedRows(stateDir, st, project, now)];
  if (ln.length) sections.lanes = ln;
  // the day before the clean-up's first removals: a row that says so, until they begin
  const cb = cleanSoon(stateDir, project, now);
  if (cb.length) sections.lanes = [...ln, ...cb];
  // stalled-plan S1 (DEC-a-679): an approved plan's next stage nobody queued past policy.plans.stall_hours - the check-in rules each
  // this pass (CHECKIN.md 2i); report only, nothing is queued here. Only while any.
  const sp = stalledPlans(stateDir, st.items, loadRoadmap(stateDir), { now, stallH: stallHours(project?.policy) });
  if (sp.length) sections.stalled = sp;
  // RM-46 S2b: the multi-home work claims - queued runs a claim holds ("held by <home>"), drift / fenced / taken-over events, stale
  // claims of other homes (the owner may take them over); only while any is there
  const cl = claimRows(stateDir, st.items);
  if (cl.length) sections.claims = cl;
  // RM-46 S1d (SPEC 3.7): this home's writes another home refused (or a create it may not make) and the copies that did not fold
  const hm = homeRows(stateDir);
  if (hm.length) sections.homes = hm;
  // lane-collide S1c (SPEC 4A.5): the open collisions of the last tick (collide.json, level-triggered: a row leaves when its cause is gone),
  // each with SloppaChoppa's pick; what Norn handled by itself in the last day, each with its undo; the other homes' `**` claims
  const co = collideRows(stateDir, project?.policy?.collide, now);
  if (co.length) sections.collisions = co;
  // RM-a-58: the decisions gone stale in the window (a governed path changed on main after them), newest first, capped - from the index
  // `norn code links` / the tick stored; the decision itself is never changed by this. Only while any.
  const lx = readLinks(stateDir), sd = lx ? staleRows(lx, now, { window_h: WINDOW_H }) : { rows: [] };
  if (sd.rows.length) sections.stale_decisions = sd.rows;
  // HOME-MAIL S2 (REPORT 3.2): the controller's mail waits for a reader - a row per mail until its ack (a check-in takes it past 15 min)
  const ml = controllerMail(stateDir, { now });
  if (ml.length) sections.mail = ml.map(m => ({ ...m, to: roleAddr('controller', stateDir) }));
  // HOME-MAIL S3 (REPORT 3.3): a broken sync rule - a home's heartbeat past policy.sync.heartbeat_min, our mail unacked there past
  // policy.mail.unacked_alert_min - is a row while it holds (the tick told the owner once; norn sync status shows every home)
  const sy = syncRows(homesStatus(stateDir, { now, limits: alertLimits(project?.policy) }).broken);
  if (sy.length) sections.sync = sy;
  // usage-context S5 (RM-a-102): a queued run predicted over policy.sizing.split_turns (sizing.mjs predictTurns: its peers' p75) - one split? row
  // each, its peers named: the check-in may split the brief before it starts. A row, never a hold; only while any
  const spl = splitRows(st.items, project?.policy);
  if (spl.length) sections.split = spl;
  const counts = Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v.length]));
  return { project: project?.name ?? null, at: new Date(now).toISOString(), window_h: WINDOW_H, sections, counts, more: { stale_decisions: sd.more ?? 0 } };   // more = the rows a section's own cap leaves out
}

// the split? rows of the queued runs of a stage (no stage: nothing to split, as at launch; one state fold shared by every prediction; the class
// the queue record stamped)
const splitRows = (items, policy) => Object.values(items).filter(r => r.kind === 'run' && r.state === 'queued' && r.data.stage).flatMap(r => {
  const p = predictTurns(null, { lane: r.data.lane, stage: r.data.stage, agent: r.data.agent ?? null, cls: r.data.class ?? null }, { items }), line = splitLine(p, policy);
  return line ? [{ id: r.id, lane: r.data.lane ?? null, stage: r.data.stage ?? null, median: p.median, p75: p.p75, split_turns: sizingThresholds(policy).split_turns, basis: p.basis, peers: p.peers.map(x => x.run), line }] : [];
});

// a silent home in its own words; the mails a home has not acknowledged as one row: a paused home had 112 of them, one row each
const syncRows = broken => [...broken.filter(b => b.rule === 'heartbeat').map(b => ({ id: `${b.home} heartbeat`, ...b })),
  ...[...Map.groupBy(broken.filter(b => b.rule === 'mail'), b => b.home)].map(([home, rows]) => { const n = rows.length, unread = rows.filter(r => r.unread).length, age_min = Math.max(...rows.map(r => r.age_min));
    return { id: `${home} mail`, rule: 'mail', home, n, unread, age_min, why: `home ${home}: ${n} mail${n === 1 ? '' : 's'} of ours not acknowledged there in time (${unread} of them unread), the oldest ${+(age_min / 60).toFixed(1)} h: norn sync status names them` }; })];

const cleanSoon = (stateDir, project, now) => [cleanBegins(stateDir, project?.name ?? path.basename(stateDir), now)].filter(Boolean).map(why => ({ id: 'clean-up', lane: null, rule: 'notice', run: null, why }));

// run-closure S3 (SPEC 2.4): the standing check - every branch / worktree whose work nothing carries and every far-behind branch with
// unmerged work (closure.mjs unclosedWork over branches.json, no git here), one row each with its acts (CHECKIN.md 2j: never delete).
// Rows of the lanes section (rules unclosed-work / far-behind): views.mjs renderDigest prints that section's rows as they are.
const unclosedRows = (stateDir, st, project, now) => {
  const facts = readBranches(stateDir); if (!facts) return [];
  const view = branchesView({ facts, items: st.items, live: new Set(Object.values(st.items).filter(r => r.kind === 'run' && r.state === 'running').map(r => r.id)), dlvs: Object.values(loadDeliverables(stateDir)), project: project?.name ?? null, home: homeOf(stateDir)?.id ?? null, now });
  return unclosedWork(view, { items: st.items, behind: deliverableConfig(project).resolve_behind, now }).map(r => ({ id: r.name, lane: r.lane, rule: r.rule, run: r.run,
    why: `${r.why}${r.path ? ` (${r.path})` : ''}${r.age_ms != null ? `, last commit ${Math.floor(r.age_ms / 864e5)} d ago` : ''} - ${unclosedActs(r).join(' | ') || 'commit or rule it by hand'}; never delete` }));
};
// an archived lane's worktree the last clean-up pass kept for work that is nowhere else (cleanwt.mjs), while it exists and its lane is still archived, with the act its reason asks for.
// Never its removal: git deletes an ignored file with the worktree and says nothing (9 November 2026: two lanes' reports). What a repository inside it holds is somebody's to look at:
// its branches are not the project's
const DROP = 'or rule it dropped: norn branches drop <branch> --why W';
// the lane's NOTES folder, or its place in the state: a run can have its notes in the very worktree that is to go
const notesFor = (h, stateDir, items) => { const d = notesDirOf(stateDir, h.lane, items); return fwd(pathKey(d).startsWith(`${pathKey(h.path)}/`) ? path.join(stateDir, 'notes', h.lane) : d); };
const riskAct = (h, stateDir, items, project) => {
  const says = h.why.replace(/^the git worktree .+? in it: /, ''), none = /^commits not on main: no branch at (\S+)/.exec(says);   // a temp folder's why begins so
  if (says.startsWith('ignored files that may be the only copy')) return `move them into ${h.lane ? notesFor(h, stateDir, items) : 'a lane\'s NOTES folder'}: the next clean-up then removes the folder`;
  if (none) return `give them a branch (git branch <branch> ${none[1]}), then merge it ${DROP}`;
  if (says.startsWith('uncommitted changes')) return `commit them, then merge the branch ${DROP}`;
  return says.startsWith('commits not on main') ? `merge the branch ${DROP}` : `look at it: norn clean --project ${project?.name ?? path.basename(stateDir)}`;
};
const atRisk = (stateDir, items, project) => heldWork(stateDir).flatMap(h => {
  const id = h.lane ? laneId(h.lane, stateDir) : h.path;
  return items[id] && items[id].state !== 'archived' ? [] : [{ id, lane: h.lane, rule: 'at-risk', run: null, why: `work at risk: ${h.path}: ${h.why} - ${riskAct(h, stateDir, items, project)}` }];
});
// RM-46 S2b: <state>/sync/claim-holds.json (runs.mjs claimDoor) for runs still queued + <state>/sync/claims-digest.json (tick.mjs claimsPass)
function claimRows(stateDir, items) {
  const holds = Object.entries(readSync(stateDir, 'holds')).filter(([id]) => items[id]?.state === 'queued')
    .map(([id, h]) => ({ id, kind: 'held', lane: items[id].data.lane ?? null, home: h.home, why: h.home ? `held by ${h.home}: ${h.why}` : `held: ${h.why}` }));
  const r = readSync(stateDir, 'rows');
  return [...holds, ...(r.events || []).map(e => ({ id: e.id, kind: e.kind, at: e.at, why: e.why })), ...(r.stale || [])];
}

// lane-collide S2a: the card's "Do:" line - the pick itself when a check-in may apply it (policy.collide.apply_by), else the ask that hands it on
const doOf = (r, policy) => { const p = r.pick?.remedy; if (!r.col || !p) return null;
  return applyNeed(p, r.kind, r.grade, policy) === 'checkin' ? `norn collide ${p} ${r.col} --as checkin --why W` : `norn collide ask ${r.col} --want ${p} --as checkin --why W`; };
// S3: a demoted class is said once - one line, for a day from the pass that first saw it
function collideRows(stateDir, policy, now = Date.now()) {
  const c = readCollide(stateDir);
  return [...(c.rows || []).map(r => ({ id: r.col, kind: r.kind, grade: r.grade, verdict: r.verdict, lane: r.lane, run: r.run, other: r.other, why: r.why, files: r.files, files_n: r.files_n, pick: r.pick, do: doOf(r, policy) })),
    ...(c.handled || []).map(h => ({ id: h.col, kind: 'handled', of: h.kind, grade: h.grade, action: h.action, at: h.at, lane: h.lane, why: h.why, undo: h.undo ? `norn collide undo ${h.col} --why W` : null })),
    ...(c.wide || []).map(w => ({ id: w.key, kind: 'wide-claim', home: w.home, lane: w.lane, why: w.why })),
    ...(c.demoted || []).filter(d => now - Date.parse(d.since) < 864e5).map(d => ({ id: `demoted:${d.cls}`, kind: 'demoted', cls: d.cls, why: demotedWhy(d) }))];
}

// a synced dir: the conflicts whose writer is this home + every integrity row, over each shared log (records, roadmap, mail, waivers)
function homeRows(stateDir) {
  const h = homeOf(stateDir);
  if (!h) return [];
  return SHARED_KINDS.filter((k, i, a) => a.findIndex(x => KINDS[x].file === KINDS[k].file) === i).flatMap(k => {
    const v = loadShared(stateDir, k);
    return [...v.conflicts.filter(c => c.home === h.id).map(c => ({ id: c.id, kind: 'conflict', home: c.primary ?? c.home, ev: c.ev, why: c.why })),
      ...v.integrity.map(x => ({ id: x.id ?? `${x.home}:${KINDS[k].file}`, kind: 'integrity', home: x.home, why: x.why }))];
  });
}

/** the digest, or { error } when it cannot be built: a status / boot surface shows the error and never fails because of it */
export function tryDigest(stateDir, project = {}, opts = {}) {
  try { return digest(stateDir, project || {}, opts); } catch (e) { return { error: e.message }; }
}
// the sections only `norn digest --json` puts in words: their ids alone (a claim's file, a record's id) tell a reader nothing
const JSON_ONLY = ['claims', 'homes', 'collisions'];
/** { section: [ids] } - the compact form for norn_boot's state digest */
export const digestIds = d => Object.fromEntries(Object.entries(d.sections).filter(([k]) => !JSON_ONLY.includes(k)).map(([k, v]) => [k, v.map(r => r.id)]));

// META-GUARD R1 item 3: the brief drift of each run that ended (exited) in the window and has no review yet - a hint row for the
// check-in (digest row 8), only when an item is not mentioned or a file lies outside the brief's areas. Read-only (git diff).
function driftRows(runs, { now, git, main }) {
  const rows = [];
  for (const r of runs) {
    const e = runEnd(r);
    if (r.state !== 'exited' || !e || now - Date.parse(e.ts) > WINDOW_H * H || r.history.some(h => h.ev === 'review')) continue;
    const d = runDrift(r, { git, main });
    if (d?.hint) rows.push({ id: r.id, run: r.id, kind: 'drift', cls: 'drift', lane: r.data.lane ?? null, why: d.hint });
  }
  return rows;
}
