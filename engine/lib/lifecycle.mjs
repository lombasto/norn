// Lane lifecycle (lane norn-lifecycle, owner 2026-11-18: "why was the lane orphaned? why didn't norn handle that itself?"): no lane
// sits. What a lane is doing, why, and whether Norn archives it is ONE answer, lanestate.mjs laneState (RM-a-87 S3a: the rules that
// lived here as laneRules - orphan, idle, stopped, archive, shipped, dropped - are its states, its rule fact and its acts). This module
// acts on that answer and reads nothing of its own:
//   tickLanes   archives the lanes lanestate.mjs tickArchives names: finished with a rule fact due (work a deliverable landed: a done
//               lane policy.done_lanes.archive_days after its end, a parked one or one whose run ended without DONE at the next tick,
//               once that run was reviewed - Sappers RUN-87, DEC-99), or a check-in's orphan (solve-shack docs-fixer-2). A lane whose
//               work was dropped, landed with no deliverable or made no commit waits for the owner's Archive. Unlanded branch commits
//               or a dirty worktree refuse every tick archive (its git probes); a clean landed worktree goes with the lane.
//   lanesProbe  the gate's wake for a lane the controller moves next (stopped, failed, off main, idle by its rule); the digest's lane
//               rows are the same lanes (digest.mjs).
// An archive by the tick is the owner's Archive event by role `tick` with its why; the Lanes page Unarchive undoes it.
//   path     (item 9, MAIL-20) a lane whose last work run ended DONE with commits not on main reaches a PR by code: lanepaths.mjs tickPaths.
//   fold     (lane-collide S2b, SPEC 4A.4) norn collide fold: lane B's queued runs move to the kept lane, its brief and notes are copied into
//            FOLDED-<B>.md there, its items link the kept lane too, B is archived (no commits of its own) or parked; behind a live run
//            the fold is pending and foldPass (the tick) applies it when that run ends. No branch, worktree, source file or run is touched.
import fs from 'node:fs';
import path from 'node:path';
import { loadState, record, readEvents, recordsFile, fold, idNum as runNum, homeOf, laneNameIn, homeOfId, copyItems, RecordError, laneId } from './records.mjs';
import { makeGit, workOnMain } from './dlvgit.mjs';
import { laneShipped, laneDropped, lastEv, revertOf } from './dlvmerge.mjs';
import { readJsonS } from './fsnap.mjs';
import { queueRun, queueSpecPath, duplicateOf, RunRefused } from './runs.mjs';
import { casesOf, rulingsOf, caseAction, pendingFolds, mainRef } from './intents.mjs';
import { foldedText, foldedSources } from './collide.mjs';
import { notesDirOf } from './laneout.mjs';
import { briefObjective } from './purpose.mjs';
import { loadRoadmap, setLink, buildTree, itemsOf } from './roadmap.mjs';
import { gitOut, lines } from './gitfacts.mjs';
import { sha } from './views.mjs';
import { runsOf } from './delegate.mjs';
import { fwd } from './config.mjs';
import { laneWorld, lanesState, tickArchives, roadmapLeft, stateLine, ts, IDLE_H, ARCHIVE_DAYS, lanePathsFile, laneRulesFile, laneBranchNames } from './lanestate.mjs';

export const LIVE = ['queued', 'claimed', 'running'];
export const endTs = r => r?.history.findLast(h => ['end', 'lost', 'kill', 'withdraw', 'fill'].includes(h.ev))?.ts ?? r?.updated ?? null;

/** the lane policy in force: { idleH, archiveDays } from a project policy (policy.idle_lanes.hours, policy.done_lanes.archive_days) */
export const lanePolicy = (policy = {}) => ({ idleH: Number.isFinite(policy?.idle_lanes?.hours) ? policy.idle_lanes.hours : IDLE_H,
  archiveDays: Number.isFinite(policy?.done_lanes?.archive_days) ? policy.done_lanes.archive_days : ARCHIVE_DAYS });

/** what the controller's to-do (mcp.mjs laneAsksOwner, its last reader: S3b moves it onto laneState) asks of a lane, from the records
 * and the tick's caches: shipped (lane) -> why its work is on main | null, dropped (lane) -> the why of a lane ended by a drop | null,
 * branchOf (lane, its record) -> gone | merged | open | null (no scan yet). A broken deliverables log throws. */
export function laneHooks(state) {
  const ps = readJsonS(lanePathsFile(state))?.paths || {}, shipped = laneShippedIn(state, ps), home = homeOf(state)?.id ?? null;
  // LANE-TRUTH: the lane's branch (branches.json, the tick's `norn branches --refresh`): gone (none of its names is a branch), merged (every
  // one left is on main: ancestry or cherry - nothing left to land), open, or null (no scan yet: unknown)
  const br = readJsonS(path.join(state, 'branches.json')), refs = br ? new Map((br.refs || []).map(r => [r.name, r])) : null;
  const branchOf = (l, lane = null) => { if (!refs) return null; const xs = laneBranchNames(l, { home, lane, dlvs: shipped.dlvs(l) }).map(b => refs.get(b)).filter(Boolean);
    return !xs.length ? 'gone' : xs.every(r => r.merged) ? 'merged' : 'open'; };
  return { home, shipped, dropped: laneDroppedIn(state, ps, shipped.dlvs), branchOf };
}
// RM-b-69 S3: dropped (lane) -> the why of the newest drop when the lane ended by one (dlvmerge.mjs laneDropped over its records and path), or null
const laneDroppedIn = (state, ps, dlvs) => l => laneDropped({ dlvs: dlvs(l), path: ps[l] ?? null })?.why ?? null;
// shipped (lane, ...runs) -> why | null by dlvmerge.mjs laneShipped over the deliverable records (superseded included) and lane paths;
// .dlvs(lane) = the lane's records. A broken log throws: "not shipped" from a log that cannot be read would be a guess.
const deliverables = state => Object.values(fold(readEvents(recordsFile(state, 'deliverable'))).items).filter(d => d.kind === 'deliverable');
export function laneShippedIn(state, ps = readJsonS(lanePathsFile(state))?.paths || {}, dl = deliverables(state), unlanded = readJsonS(laneRulesFile(state))?.unlanded || []) {
  const dlvs = l => dl.filter(d => d.data?.lane === l);
  return Object.assign((l, ...runs) => unlanded.includes(l) ? null : laneShipped({ dlvs: dlvs(l), path: ps[l] ?? null, runs }), { dlvs, unlanded: l => unlanded.includes(l) });
}
/** LANE-TRUTH: the other homes' lanes (read-only here) whose work is on main by what this machine holds: their deliverable copies
 * (records.mjs copyItems) by laneShipped, or one of their branches on main in branches.json -> [{ id, home, state, why }]. Listed for
 * that home (`norn deliverables recheck`) and on this home's Lanes page (the dash passes its cached fold `st` and the primed `copies`),
 * never written: a home writes only its own records. */
export function othersShipped(state, { st = null, copies = null } = {}) {
  const me = homeOf(state); if (!me) return [];
  st ??= loadState(state); copies ??= copyItems(state, 'deliverable');
  const on = new Map((readJsonS(path.join(state, 'branches.json'))?.refs || []).map(r => [r.name, r]));
  return Object.values(st.items).filter(l => l.kind === 'lane' && l.state !== 'archived' && homeOfId(l.id, me.bare_home) !== me.id).flatMap(l => {
    // copyItems has put each copy's lane in this home's form (a/x); the branch names keep the bare name (norn/a/x)
    const home = homeOfId(l.id, me.bare_home), name = laneNameIn(l.id, home), here = laneNameIn(l.id, me.id), dlvs = copies.filter(d => d.home === home && d.data?.lane === here);
    // road-hardening S5: a reverted deliverable (dlvmerge.mjs revertOf) is off main though git ancestry still reads its branch merged
    const why = laneShipped({ dlvs }) || (dlvs.some(revertOf) ? null : laneBranchNames(name, { home, lane: l, dlvs }).map(b => on.get(b)).filter(r => r?.merged).map(r => `${r.name} on main`)[0]) || null;
    return why ? [{ id: l.id, home, state: l.state, why }] : [];
  });
}
/** LANE-TRUTH: does an Inbox row about a lane need the owner? Needs you holds an open question, or a lane stopped with no shipped work:
 * a parked lane (parked: true; rec = its LANE record) whose work shipped, that has no branch left or whose branch holds nothing off main
 * asks nothing, nor does an unreviewed stopped run of a shipped lane, nor a lane ended by a drop (RM-b-69 S3). h = laneHooks(state); no lane = not a lane row (true). The dash
 * Inbox and norn_inbox (mcp.mjs) read it. */
export const laneAsksOwner = (h, lane, { parked = false, rec = null } = {}) => !lane || (!h.shipped(lane) && !h.dropped(lane) && !(parked && ['gone', 'merged'].includes(h.branchOf(lane, rec))));
// the states the controller moves next with nothing queued or running: its run stopped, failed or left work off main, or the lane sat
// with no run past its hours (lanestate.mjs noRun: state new in the Old group). An idle lane that waits for its next stage is not one
const ACT_ON = ['stopped', 'failed', 'off-main'];
/** the lanes of this home the check-in must act on this pass, from lanesState rows: [{ id, lane, rule (the state), run, why (the state's line) }] */
export const lanesToActOn = (rows, items, home = null) => rows.filter(s => s.home === home && s.who === 'the controller' && (ACT_ON.includes(s.state) || (s.state === 'new' && s.group === 'old')))
  .flatMap(s => { const l = Object.values(items).find(i => i.kind === 'lane' && laneNameIn(i.id, home) === s.lane); return l ? [{ id: l.id, lane: s.lane, rule: s.state, run: s.run, why: stateLine(s) }] : []; });
/** the gate probe: a lane finding the check-in must act on (lanesToActOn over the facts the gate folded at that time; no file is read:
 * the scan, the roadmap and the queue are not asked, so a state that needs one reads "not checked" and wakes nothing) = `lanes:<state>:L:x`, a MAJOR wake once */
export const lanesProbe = (policy, home = null) => ({ at, items, runs }) => {
  const all = Object.fromEntries([...(items || []), ...(runs || [])].map(i => [i.id, i]));
  return lanesToActOn(lanesState({ now: at, home: home ? { id: home, bare_home: null } : null, items: all, dlvs: {}, policy: lanePolicy(policy) }), all, home).map(x => `lanes:${x.rule}:${x.id}`);
};

/**
 * The tick's step (PLAN 2.5 rule 9): it archives the lanes whose one answer says so - lanestate.mjs tickArchives over lanesState of the
 * world this state dir holds (the records, the deliverables, the scan in branches.json; the roadmap's stages left, built only when a
 * lane is due but for them: the tree asks git) - each a lane archive event by role tick with { why (the state's reason), rule (the
 * state), worktree: removed | kept, at_risk? }. Archived lanes with live runs reopen as launcher, naming the run. Its own git probes
 * stay the guard before the act: a worktree at risk or a branch tip main lacks refuses the archive, named in its out.
 * o: { now (ms), git, project (deliverables main, policy), dry, roadmap (lanestate.mjs roadmapLeft, when the caller built the tree) }.
 * -> [{ id, rule, why, worktree?, at_risk?, act?: unarchive, run? } | { id, rule, refused (the guard that held it and what lets it through) }]
 */
export function tickLanes(state, { project = {}, now = Date.now(), git = makeGit(), dry = false, roadmap } = {}) {
  const st = loadState(state), main = project.deliverables?.main || 'main', dlvs = deliverables(state);
  const out = [], home = homeOf(state)?.id ?? null, held = new Map(), verdicts = new Map(), runsByLane = new Map();
  for (const r of Object.values(st.items)) if (r.kind === 'run' && r.data?.lane) {
    if (!runsByLane.has(r.data.lane)) runsByLane.set(r.data.lane, []);
    runsByLane.get(r.data.lane).push(r);
  }
  // RM-b-69 S3: the last tip of every dropped deliverable -> its id: a clean worktree or a branch at one holds dropped work, kept, not at risk
  const dropTips = new Map(dlvs.filter(d => d.state === 'dropped').map(d => [lastEv(d, ['done'])?.data?.tip || d.data?.tip, d.id]).filter(([t]) => t));
  // run-closure S3: the tip-bound drop rulings too - a run's (`norn runs drop`: its end commit) and a branch's (`norn branches drop`: its tip)
  for (const i of Object.values(st.items)) {
    if (i.kind === 'run' && i.drop && i.end?.head && !dropTips.has(i.end.head)) dropTips.set(i.end.head, i.id);
    if (i.kind === 'decision' && i.state === 'in-force' && i.data?.drop?.tip && !dropTips.has(i.data.drop.tip)) dropTips.set(i.data.drop.tip, i.id);
  }
  const verdict = wt => {
    if (!verdicts.has(wt)) verdicts.set(wt, worktreeVerdict(wt, { main, git, dropTips }));
    return verdicts.get(wt);
  };
  const lanes = new Map(Object.values(st.items).filter(l => l.kind === 'lane' && (!home || homeOfId(l.id) === home)).map(l => [laneNameIn(l.id, home), l]));
  const liveOf = name => (runsByLane.get(name) || []).find(r => LIVE.includes(r.state));
  for (const [name, l] of lanes) {
    const live = liveOf(name);
    if (l.state === 'archived' && live) {
      const why = `${live.id} is ${live.state}: a lane with live work stays active`;
      if (!dry) record(state, { kind: 'lane', ev: 'unarchive', id: l.id, by: 'launcher', data: { run: live.id, why } }, { views: project.views || {}, now: () => new Date(now), run: live.id });
      out.push({ id: l.id, rule: 'live', act: 'unarchive', why, run: live.id });
    }
  }
  const world = laneWorld(state, { now, policy: lanePolicy(project.policy), ...(roadmap === undefined ? {} : { roadmap }) });
  const mine = w => lanesState(w).filter(s => lanes.has(s.lane) && s.home === home);
  // the stages the roadmap leaves a lane are derived through git (roadmap.mjs buildTree): asked only when a lane is due but for them.
  // A tree that does not build leaves the roadmap unread: no lane reads finished, none is archived
  const left = () => { try { return roadmapLeft(itemsOf(buildTree({ stateDir: state, project })), home); } catch { return null; } };
  if (world.roadmap === null && mine({ ...world, roadmap: {} }).some(s => tickArchives(s, now))) world.roadmap = left();
  const rows = mine(world), due = rows.filter(s => tickArchives(s, now));
  const workHeld = name => {
    if (!held.has(name)) held.set(name, laneWorkHeld(lanes.get(name), name, runsByLane.get(name) || [], dlvs.filter(d => d.data?.lane === name), { project, home, main, git, verdict, dropTips }));
    return held.get(name);
  };
  const heldWords = why => `work not on main (${why}) - commit it and land it on main, or rule it dropped (norn runs drop / norn branches drop); the next tick archives it then`;
  // Ask the answer first, probe git only where it can contradict it: a lane the tick archives now, and every lane with no live run that
  // reads as on main or dropped - by its answer (a green or muted work / delivery fact), or by the records alone as the readers S3b
  // moves still ask them (laneShippedIn: an older stage's merged deliverable ships a lane whose newest run left commits off main;
  // lane-truth, lane-live-work A) - but one whose archive day is still ahead
  const ahead = s => s.facts.some(f => f.key === 'rule' && ts(f.due) > now), said = s => s.facts.some(f => ['work', 'delivery'].includes(f.key) && ['green', 'muted'].includes(f.tone));
  const recorded = laneShippedIn(state, undefined, dlvs, []);
  for (const s of rows) if (due.includes(s) || (!ahead(s) && !liveOf(s.lane) && (said(s) || recorded(s.lane, ...(runsByLane.get(s.lane) || []))))) workHeld(s.lane);
  // the lanes the probe found work of that main lacks, for the readers that still ask the records alone (laneShippedIn: the claim
  // release, the controller's to-do). A failed cache write throws (the tick logs it): a silent one leaves them on a stale answer
  if (!dry) fs.writeFileSync(laneRulesFile(state), JSON.stringify({ at: new Date(now).toISOString(), unlanded: [...held].filter(([, why]) => why).map(([name]) => name) }) + '\n');
  for (const s of due) {
    const l = lanes.get(s.lane), rule = s.state;
    if (workHeld(s.lane)) { out.push({ id: l.id, rule, refused: heldWords(workHeld(s.lane)) }); continue; } // every archive, the orphan's too, obeys the same work guard
    const wt = (s.run ? st.items[s.run]?.data?.worktree : null) || l.data?.worktree;
    const w = dry ? { worktree: 'none' } : { ...verdict(wt) };
    if (w.at_risk) { out.push({ id: l.id, rule, refused: heldWords(w.at_risk) }); continue; }
    const data = { why: `${s.reason} - by the tick`, rule, ...w };
    // a guard's refusal (records.mjs archiveGuard) leaves this lane as it is, the others go on
    if (!dry) try { record(state, { kind: 'lane', ev: 'archive', id: l.id, by: 'tick', data }, { views: project.views || {} }); } catch (e) { out.push({ id: l.id, rule, refused: e.message }); continue; }
    if (w.worktree === 'removed' && !removeWorktree(wt, { root: project.root, git })) { w.worktree = 'kept'; w.at_risk = `${wt}: git worktree remove failed`; }
    out.push({ id: l.id, rule, why: data.why, worktree: w.worktree, ...(w.at_risk ? { at_risk: w.at_risk } : {}) });
  }
  return out;
}

// STOPPED stages record no deliverable and may never enter lane-paths. Read their worktrees and branch, not just the last DONE.
// -> the why the work is held (a worktree at risk, a branch tip main lacks: the tick names it in its refusal) | null
function laneWorkHeld(lane, name, runs, dlvs, { project, home, main, git, verdict, dropTips }) {
  const wts = [...new Set([lane.data?.worktree, ...runs.map(r => r.data?.worktree)].filter(w => w && fs.existsSync(w)))];
  for (const w of wts) if (verdict(w).at_risk) return verdict(w).at_risk;
  const repo = [project.root, ...wts, ...dlvs.map(d => d.data?.repo)].find(r => r && fs.existsSync(r));
  if (!repo) return null;
  const names = [...new Set([...laneBranchNames(name, { home, lane, dlvs }), ...runs.flatMap(r => [r.end?.branch, r.data?.branch])].filter(Boolean))];
  for (const b of names) { const tip = git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], { allowFail: true })?.trim();
    if (tip && !dropTips.has(tip) && !workOnMain(repo, tip, main, { git })) return `branch ${b} ${tip.slice(0, 7)} not on main`; }
  return null;
}

// A dirty or unlanded worktree blocks the archive. `removed` means eligible for removal after the archive is written. RM-b-69 S3: a clean
// one whose HEAD is a dropped deliverable's tip is kept (with `kept`: why) and blocks nothing - the owner dropped that work, the tick never deletes it
function worktreeVerdict(wt, { main, git, dropTips = new Map() }) {
  if (!wt || !fs.existsSync(wt)) return { worktree: 'none' };
  const dirty = git(wt, ['status', '--porcelain'], { allowFail: true });
  const head = git(wt, ['rev-parse', 'HEAD'], { allowFail: true })?.trim();
  if (dirty?.trim() === '' && dropTips.has(head)) return { worktree: 'kept', kept: `${wt}: holds the work of ${dropTips.get(head)} dropped - never deleted by the tick` };
  const why = dirty === null || dirty === undefined ? 'not a git worktree' : dirty.trim() ? 'uncommitted changes' : !head || !workOnMain(wt, head, main, { git }) ? 'commits not on main' : null;
  return why ? { worktree: 'kept', at_risk: `${wt}: ${why}` } : { worktree: 'removed' };
}
const removeWorktree = (wt, { root, git }) => git(root && fs.existsSync(root) ? root : path.dirname(wt), ['worktree', 'remove', wt], { allowFail: true }) !== null && !fs.existsSync(wt);

// ---------- one CI-fix lane (lane norn-lifecycle item 7: ci-fix2, ci-fix3, ci-fix4 were a new lane per red; ci-fix2 died at start and sat) ----------
// Every red on main is a new stage (CI-<run id>) on THE one lane ci-fix - created on the first red, unarchived when the rules above
// archived it, never a second lane. Its branch is reset from main before the new stage when its previous work landed (the worker's
// first step: the lane worktree is clean and its HEAD is on main). A red met while a fix run is live waits for it (one writer).
// -> { lane, stage, round, create, unarchive, live (RUN id | null), reset, line (the digest's words) }
export const CI_FIX_LANE = 'ci-fix';
export function ciFixPlan(st, red, { landed = r => !!r.landed } = {}) {
  const l = st.items[`L:${CI_FIX_LANE}`], stage = `CI-${red.run}`;
  const runs = Object.values(st.items).filter(r => r.kind === 'run' && r.data?.lane === CI_FIX_LANE).sort((a, b) => runNum(a.id) - runNum(b.id));
  const live = runs.find(r => LIVE.includes(r.state))?.id ?? null, last = runs.at(-1);
  const round = Math.max(0, ...runs.filter(r => r.data.stage === stage).map(r => Number(r.data.round) || 1)) + 1;
  const reset = !!last && last.data.stage !== stage && landed(last);
  const steps = [!l ? `META rec add lane --name ${CI_FIX_LANE}` : l.state === 'archived' ? `META rec unarchive L:${CI_FIX_LANE}` : l.state === 'parked' ? `unpark L:${CI_FIX_LANE} (or rule its Q)` : null,
    live ? `queue it after ${live} (--after run:${live}:ended)` : null, reset ? `the brief's first step: reset the lane branch from main (its last work ${last.id} landed)` : null].filter(Boolean);
  return { lane: CI_FIX_LANE, stage, round, create: !l, unarchive: l?.state === 'archived', live, reset,
    line: `fix it on lane ${CI_FIX_LANE} stage ${stage} round ${round}${steps.length ? ' - ' + steps.join('; ') : ''}` };
}

// ---------- path to main (item 9, MAIL-20; owner 2026-11-18: "can't lose completed work or not merge it") ----------
// Finished work reaches a PR by code, never by check-in judgement: dash-latency (RUN-84), rm9, rm26, rm28 and ci-fix3 ended DONE with
// pushed commits not on main and no merge run, ever - the merge was left to a check-in and none staged it. Each tick (lanepaths.mjs
// tickPaths), for every active / done lane whose last work run ended DONE (a hand-off chain: its last run) and has no live work run, its branch is read:
//   no commits off main (a planner / design run) -> no path;  on main (workOnMain: ancestry, clean merges, git cherry, squash) -> merged
//   a MERGE run of the lane after that run is live -> merge step queued
//   commits not pushed -> pushed (a plain push, never a force); a refused push, or unpushed commits beside uncommitted files -> work at
//   risk, named, never staged. This is the one push of a finished lane branch, on every home (the merge leader's queue and a follower's
//   PR both need it on origin);  an open deliverable of the branch -> PR open / in the merge queue (its skip reason: mqwhy.mjs)
//   a dirty worktree with its commits pushed -> staged, and named at risk
//   else -> its MERGE stage queued: merge-brief --sha <head> + norn run --queue --stage MERGE --priority P1 (checkins.mjs stageArgs).
//   A MERGE run after it that ended without landing the work is not re-queued (a loop): a finding.
// The paths go to lane-paths.json (lanestate.mjs lanePathsFile): tickPaths' own memory of what it staged, read too by the claim release
// and the controller's to-do until S3b. What the Lanes page, the digest and the archive guard say of such a lane is its state
// (lanestate.mjs: off-main; a lane whose work is not on main is archived only with the owner's override).

// ---------- lane-collide S2b: fold (SPEC 4A.4 fold, steps 1 to 6 and the undo) ----------
// lane park / unpark are the check-in's and the controller's events (records.mjs KINDS.lane): an owner's fold writes them as the controller's step
const ckRole = by => (['checkin', 'controller'].includes(by) ? by : 'controller');
const laneWork = (runs, lane) => Object.values(runs).filter(r => r.kind === 'run' && r.data?.lane === lane && r.data.role !== 'helper' && r.data.kind !== 'checkin').sort((a, b) => runNum(a.id) - runNum(b.id));
const git1 = (wt, args) => (wt && fs.existsSync(wt) ? gitOut(wt, args) : null);
/** the facts a fold of lane `lane` into `into` reads: B's live run, its newest worktree, branch, tip and commits not on main (git log
 *  --oneline), the lanes that are declared parts of B, whether `into` is archived, B's queued runs, the kept lane's worktree and notes */
export function foldFacts(state, { lane, into, repo = null, main = 'main', remote = 'origin' }) {
  const runs = runsOf(state), mine = laneWork(runs, lane), keep = laneWork(runs, into), st = loadState(state);
  const wt = mine.filter(r => r.data.worktree).at(-1)?.data.worktree ?? null, at = repo || (wt && fs.existsSync(wt) ? wt : null), ref = at ? mainRef(at, { main, remote }) : null;
  // read: git answered for the worktree (no repo, no worktree or a failed git gives no commits too, and that says nothing: applyFold)
  const log = ref?.sha ? git1(wt, ['log', '--oneline', `${ref.sha}..HEAD`]) : null, commits = lines(log);
  const leads = [...new Set([...Object.values(rulingsOf(casesOf(state))).filter(r => r.part?.of === lane).map(r => r.part.lane),
    ...Object.values(runs).filter(r => r.kind === 'run' && r.data?.part_of === lane && LIVE.includes(r.state)).map(r => r.data.lane)])].filter(l => l !== into);
  return { lane, into, live: mine.find(r => ['running', 'claimed'].includes(r.state))?.id ?? null, worktree: wt, branch: git1(wt, ['rev-parse', '--abbrev-ref', 'HEAD']), tip: git1(wt, ['rev-parse', 'HEAD']),
    commits, read: log !== null, leads, keepArchived: st.items[laneId(into, state)]?.state === 'archived', queued: mine.filter(r => r.state === 'queued'),
    keepWt: keep.filter(r => r.data.worktree).at(-1)?.data.worktree ?? null, keepNotes: keep.filter(r => r.data.notes).at(-1)?.data.notes ?? null, runs };
}
/** the source texts of lane B: its newest brief, then each notes file its runs named (a notes folder: its .md files but FOLDED-*) */
function foldSources(mine) {
  const brief = mine.filter(r => r.data.brief && fs.existsSync(r.data.brief)).at(-1)?.data.brief, out = brief ? [{ kind: 'brief', path: brief }] : [];
  for (const n of [...new Set(mine.map(r => r.data.notes).filter(Boolean))]) {
    let st; try { st = fs.statSync(n); } catch { continue; }
    const xs = st.isDirectory() ? fs.readdirSync(n).filter(f => /\.md$/i.test(f) && !/^FOLDED-/.test(f)).sort().map(f => path.join(n, f)) : [n];
    for (const f of xs) if (!out.some(x => path.resolve(x.path) === path.resolve(f))) out.push({ kind: 'notes', path: f });
  }
  return out.map(x => { const buf = fs.readFileSync(x.path); return { ...x, path: fwd(x.path), text: buf.toString('utf8'), sha256: sha(buf) }; });
}
/**
 * steps 1 to 5 of a fold of lane B (f.lane) into f.into by role `by` -> the action's args, each step's before (the runs moved, the links
 * added, the lane's state before) for undoFold. Refuses (RunRefused) before any write when a queued run of B cannot move; the fold file
 * is read back and every copy's sha256 checked before anything else changes. Step 4 (the prompt line) is derived: intents.mjs foldLines.
 */
export function applyFold(state, { col, by, why, facts: f, now = new Date() }) {
  const B = f.lane, K = f.into, mine = laneWork(f.runs, B), since_run = Math.max(0, ...Object.keys(f.runs).map(runNum).filter(Number.isFinite));
  const specs = f.queued.map(r => { try { return { r, spec: JSON.parse(fs.readFileSync(queueSpecPath(state, r.id), 'utf8')) }; } catch { return { r, spec: null }; } });
  for (const { r, spec } of specs) {
    if (!spec) throw new RunRefused(`${r.id} (lane ${B}): its queue spec is missing - withdraw it first (norn stop ${r.id})`, 3);
    if (!f.keepWt) throw new RunRefused(`lane ${K} has no worktree on record: ${r.id} cannot be queued there - start ${K} once, or fold the other way`, 3);
    const dup = duplicateOf({ ...spec, state, lane: K, worktree: f.keepWt, replaces: r.id });
    if (dup) throw new RunRefused(`lane ${K} already has ${dup.id} ${dup.state} for stage ${spec.stage}: ${r.id} cannot move there - withdraw one first`, 3);
  }
  // step 2 first: the copy, checked, before anything moves
  const st = loadState(state), R = loadRoadmap(state), items = Object.entries(R.items).filter(([, it]) => (it.links || []).includes(`lane:${B}`));
  const dir = notesDirOf(state, K, f.runs), file = path.join(dir, `FOLDED-${B}.md`), sources = foldSources(mine);
  const head = sources.find(s => s.kind === 'brief')?.text.split(/\r?\n/).find(l => /^#\s/.test(l));
  const text = foldedText({ lane: B, into: K, col, at: now.toISOString(), by, why, objective: head ? briefObjective(head) : null, branch: f.branch, tip: f.tip, commits: f.commits,
    questions: Object.values(st.items).filter(i => i.kind === 'question' && i.state === 'open' && i.data?.lane === B).map(i => `${i.id} ${i.data.title}`),
    decisions: Object.values(st.items).filter(i => i.kind === 'decision' && i.data?.lane === B).map(i => `${i.id} ${i.data.question ?? ''} -> ${i.data.choice ?? '?'}`),
    links: items.map(([id, it]) => `${id} ${it.title ?? ''} (${it.state})`), sources });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, text);
  const back = foldedSources(fs.readFileSync(file, 'utf8')), bad = sources.find(s => !back.some(b => b.path === s.path && sha(Buffer.from(b.text, 'utf8')) === s.sha256));
  if (bad) { fs.rmSync(file, { force: true }); throw new RunRefused(`${bad.path} cannot be copied byte for byte (not UTF-8?): nothing was folded`, 3); }
  // step 1: B's queued runs again on lane K, same brief and stage; each old one withdrawn naming its successor (its spec stays on disk)
  const moved = [], reason = `folded into ${K} (${col})`;
  for (const { r, spec } of specs) {
    const { replaces: _x, ...keep } = spec, next = queueRun({ ...keep, state, lane: K, worktree: f.keepWt, notes: f.keepNotes ?? keep.notes, replaces: r.id }).run;
    record(state, { kind: 'run', ev: 'withdraw', id: r.id, by, data: { why: reason, next } });
    moved.push({ from: r.id, to: next, stage: spec.stage ?? null });
  }
  // step 3: the items that link lane:B link lane:K too (lane:B and every record that names B stay)
  const linked = items.filter(([, it]) => it.state === 'open' && !it.links.includes(`lane:${K}`)).map(([id]) => id);
  for (const id of linked) setLink(state, id, `lane:${K}`, true, by);
  // step 5: B archived when it has no commits of its own, else parked (the tick archives it by today's rule once they are on main).
  // The archive guard (records.mjs archiveGuard) holds a lane whose ended run no scan has read, and a pending fold is applied the tick
  // its run ended: the fold hands the guard the worktree it just read from git (onMain) - only when git answered. A guard that still
  // refuses (a deliverable awaits its merge, a run of another worktree) leaves the lane parked, the refusal in the action's args
  const lid = laneId(B, state), was = st.items[lid]?.state ?? null;
  if (!was) record(state, { kind: 'lane', ev: 'create', id: lid, by, data: { name: B } });
  let after = null, refusedWhy = null;
  if (!f.commits.length && was !== 'archived') try { record(state, { kind: 'lane', ev: 'archive', id: lid, by, data: { why: reason, rule: 'fold' } }, { onMain: f.read ? [f.worktree] : [] }); after = 'archived'; } catch (e) { if (!(e instanceof RecordError)) throw e; refusedWhy = e.message; }
  if (!after && (was ?? 'active') === 'active') { record(state, { kind: 'lane', ev: 'park', id: lid, by: ckRole(by), data: { why: reason } }); after = 'parked'; }
  return { lane: B, into: K, since_run, file: fwd(file), sources: sources.map(({ text: _t, ...s }) => s), moved, linked, lane_before: was, lane_after: after,
    ...(refusedWhy ? { archive_refused: refusedWhy.slice(0, 300) } : {}), branch: f.branch, tip: f.tip, commits_n: f.commits.length, commits: f.commits.slice(0, 20), keep_worktree: f.keepWt };
}
/** SPEC 4A.4 undo of an applied fold (its args a): B unarchived or unparked, the moved runs that have not started withdrawn and B's own
 *  queued again from their kept specs, the links the fold added taken off; the prompt line goes with the undone action, the fold file stays
 *  (a copy) -> the words for what stays */
export function undoFold(state, a, { col, by }) {
  const lid = laneId(a.lane, state), now = loadState(state).items[lid]?.state, out = [];
  if (a.lane_after === 'archived' && now === 'archived') {
    if (!['controller', 'owner', 'dashboard'].includes(by)) throw new RunRefused(`lane ${a.lane} was archived by the fold: to unarchive it is the controller's or the owner's (as today) - norn collide undo ${col} --as controller`, 3);
    record(state, { kind: 'lane', ev: 'unarchive', id: lid, by, data: { why: `fold undone (${col})` } });
  }
  if (a.lane_after === 'parked' && now === 'parked') record(state, { kind: 'lane', ev: 'unpark', id: lid, by: ckRole(by), data: { why: `fold undone (${col})` } });
  const runs = runsOf(state);
  for (const m of a.moved || []) {
    if (runs[m.to]?.state !== 'queued') { out.push(`${m.to} (from ${m.from}) is ${runs[m.to]?.state ?? 'gone'} on lane ${a.into}: it stays`); continue; }
    record(state, { kind: 'run', ev: 'withdraw', id: m.to, by, data: { why: `fold undone (${col})` } });
    const { replaces: _x, ...spec } = JSON.parse(fs.readFileSync(queueSpecPath(state, m.from), 'utf8'));
    out.push(`${m.from} queued again on lane ${a.lane} as ${queueRun({ ...spec, state, replaces: m.to }).run}`);
  }
  const R = loadRoadmap(state);
  for (const id of a.linked || []) if (R.items[id]?.links.includes(`lane:${a.into}`)) setLink(state, id, `lane:${a.into}`, false, by);
  if (a.tip && a.keep_worktree && git1(a.keep_worktree, ['merge-base', '--is-ancestor', a.tip, 'HEAD']) !== null)
    out.push(`a run on lane ${a.into} already merged ${a.branch ?? a.lane}: the merge commit stays; lane ${a.lane} continues from its own branch`);
  return out;
}
/** the tick's step: each pending fold whose live run has ended is applied by the role that ruled it -> [{ col, lane, into } | { col, refused }] */
export function foldPass(state, { project = {}, now = new Date() } = {}) {
  const out = [], cfg = project.deliverables || {};
  for (const p of pendingFolds(casesOf(state))) {
    const f = foldFacts(state, { lane: p.lane, into: p.into, repo: cfg.repo || project.root || null, main: cfg.main, remote: cfg.remote });
    if (f.live) continue;
    try {
      const args = applyFold(state, { col: p.col, by: p.by, why: p.why ?? `the pending fold of ${p.col}`, facts: f, now });
      caseAction(state, p.col, 'fold', { by: p.by, auto: false, args: { ...args, pending_of: p.i, ...(p.dec ? { dec: p.dec } : {}) }, why: p.why ?? undefined });
      out.push({ col: p.col, lane: p.lane, into: p.into });
    } catch (e) { if (!(e instanceof RunRefused) && !(e instanceof RecordError)) throw e; out.push({ col: p.col, refused: e.message }); }
  }
  return out;
}
