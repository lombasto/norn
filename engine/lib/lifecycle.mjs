// Lane lifecycle (lane norn-lifecycle, owner 2026-11-18: "why was the lane orphaned? why didn't norn handle that itself?"): no lane
// sits. What a lane is doing, why, and whether Norn archives it is ONE answer, lanestate.mjs laneState (RM-a-87 S3a: the rules that
// lived here as laneRules - orphan, idle, stopped, archive, shipped, dropped - are its states, its rule fact and its acts). This module
// acts on that answer and reads nothing of its own:
//   tickLanes   archives the lanes lanestate.mjs tickArchives names: finished with a rule fact due (policy.done_lanes.archive_days after its
//               last run's end, whatever became of its work - on main, dropped, none made; one whose run ended without DONE once that
//               run was reviewed or ruled - Sappers RUN-87, DEC-99), or a check-in's orphan (docs-fixer-2). Unlanded branch commits
//               or a dirty worktree refuse every tick archive (its git probes). Its worktree goes a day later (clean.mjs), whoever archived the lane.
//   lanesProbe  the gate's wake for a lane the controller moves next (stopped, failed, off main, idle by its rule); the digest's lane
//               rows are the same lanes (digest.mjs).
// An archive by the tick is the owner's Archive event by role `tick` with its why; the Lanes page Unarchive undoes it.
//   path     (item 9, MAIL-20) a lane whose last work run ended DONE with commits not on main reaches a PR by code: lanepaths.mjs tickPaths.
//   fold     (lane-collide S2b, SPEC 4A.4) norn collide fold: lane B's queued runs move to the kept lane, its brief and notes are copied into
//            FOLDED-<B>.md there, its items link the kept lane too, B is archived (no commits of its own) or parked; behind a live run
//            the fold is pending and foldPass (the tick) applies it when that run ends. No branch, worktree, source file or run is touched.
import fs from 'node:fs';
import path from 'node:path';
import { loadState, record, readEvents, recordsFile, fold, homeOf, laneNameIn, laneHere, homeOfId, RecordError, laneId, reopens } from './records.mjs';
import { idNum as runNum } from './nid.mjs';
import { makeGit, landedTip } from './dlvgit.mjs';
import { lastEv } from './dlvmerge.mjs';
import { queueRun, queueSpecPath, duplicateOf } from './runs.mjs';
import { RunRefused } from './runerrors.mjs';
import { casesOf, rulingsOf, caseAction, pendingFolds, mainRef } from './intents.mjs';
import { foldedText, foldedSources } from './collide.mjs';
import { notesDirOf } from './laneout.mjs';
import { briefObjective } from './purpose.mjs';
import { loadRoadmap, setLink, buildTree, itemsOf } from './roadmap.mjs';
import { gitOut, lines, gitDirs, refSha, headOf, dirtyLines } from './gitfacts.mjs';
import { readJsonS } from './fsnap.mjs';
import { sha } from './views.mjs';
import { runsOf } from './delegate.mjs';
import { fwd, pathKey } from './config.mjs';
import { CI_FIX_LANE } from './usageguard.mjs';
import { autoMergeOn } from './policy.mjs';
import { laneWorld, lanesState, tickArchives, roadmapLeft, stateLine, ts, IDLE_H, ARCHIVE_DAYS, laneRulesFile, laneBranchNames } from './lanestate.mjs';
import { readBranches } from './branches.mjs';
import { LIVE, stopOf } from './runchain.mjs';

export const endTs = r => r?.history.findLast(h => ['end', 'lost', 'kill', 'withdraw', 'fill'].includes(h.ev))?.ts ?? r?.updated ?? null;

/** the lane policy in force: { idleH, archiveDays, autoMerge } from a project policy (policy.idle_lanes.hours, policy.done_lanes.archive_days,
 *  policy.pr.auto_merge: whether Norn merges an open PR itself once its checks pass - lanestate.mjs whereOf) */
export const lanePolicy = (policy = {}) => ({ idleH: Number.isFinite(policy?.idle_lanes?.hours) ? policy.idle_lanes.hours : IDLE_H,
  archiveDays: Number.isFinite(policy?.done_lanes?.archive_days) ? policy.done_lanes.archive_days : ARCHIVE_DAYS, autoMerge: autoMergeOn(policy) });

const deliverables = state => Object.values(fold(readEvents(recordsFile(state, 'deliverable'))).items).filter(d => d.kind === 'deliverable');   // a broken log throws: the tick must not act on a guess
// the states the controller moves next with nothing queued or running: its run stopped, failed, left work off main or handed off with no
// next session (refused, or never decided), or the lane sat with no run past its hours (lanestate.mjs noRun: state new in the Old group), or its pull request
// waits for them - checks red, auto-merge held for their verdict, closed, a draft: PR #921 stood red for 12 h and no row said so (14 December) -
// or its merge is held up by what Norn cannot clear, a file nobody committed. An idle lane that waits for its next stage is not one, nor a landing they parked or hold themselves
const ACT_ON = ['stopped', 'failed', 'off-main', 'handoff'], landingToMove = s => s.state === 'landing' && !s.facts.some(f => f.parked || f.key === 'hold');
/** the lanes of this home the check-in must act on this pass, from lanesState rows: [{ id, lane, rule (the state), run, why (the state's line) }] */
export const lanesToActOn = (rows, items, home = null) => rows.filter(s => s.home === home && s.who === 'the controller' && (ACT_ON.includes(s.state) || (s.state === 'new' && s.group === 'old') || landingToMove(s)))
  .flatMap(s => { const l = Object.values(items).find(i => i.kind === 'lane' && laneNameIn(i.id, home) === s.lane); return l ? [{ id: l.id, lane: s.lane, rule: s.state, run: s.run, why: stateLine(s) }] : []; });
/** the gate probe: a lane finding the check-in must act on (lanesToActOn over the facts the gate folded at that time; no file is read:
 * the scan, the roadmap and the queue are not asked, so a state that needs one reads "not checked" and wakes nothing) = `lanes:<state>:L:x`, a MAJOR wake once */
export const lanesProbe = (policy, home = null) => ({ at, items, runs }) => {
  const all = Object.fromEntries([...(items || []), ...(runs || [])].map(i => [i.id, i]));
  return lanesToActOn(lanesState({ now: at, home: home ? { id: home, bare_home: null } : null, items: all, dlvs: {}, policy: lanePolicy(policy) }), all, home).map(x => `lanes:${x.rule}:${x.id}`);
};

/**
 * The tick's step (PLAN 2.5 rule 9): it archives the lanes whose one answer says so - lanestate.mjs tickArchives over lanesState of the
 * world this state dir holds (the records, the deliverables, the scan in branches.json; the roadmap's stages left: the caller's, else
 * built here - the tree asks git) - each a lane archive event by role tick with { why (the state's reason), rule (the
 * state) }. A lane its live run reopens (records.mjs reopens: archived, or parked before that stage was asked for) and whose
 * start could not write it reopens here as launcher, naming the run. Its own git probes
 * stay the guard before the act: a worktree at risk or a branch tip main lacks refuses the archive, named in its out.
 * o: { now (ms), git, project (deliverables main, policy), dry, roadmap (lanestate.mjs roadmapLeft, when the caller built the tree; null = its
 * tree did not build), stop ((lanes reached, lanes in the walk) -> true: past the tick's limit, tick.mjs phaseClock past) }.
 * tick-limit S2: the probe walks its lanes by name from the one after the last it reached (lane-rules.json cursor) and stops where stop
 * says so: a lane not reached keeps its last unlanded entry, and a due lane not reached is archived by the next call.
 * -> [{ id, rule, why, act?: unarchive | unpark, run? } | { id, rule, refused (the guard that held it and what lets it through) }]
 */
export function tickLanes(state, { project = {}, now = Date.now(), git = makeGit(), dry = false, roadmap, stop = () => false } = {}) {
  const st = loadState(state), main = project.deliverables?.main || 'main', dlvs = deliverables(state);
  const out = [], home = homeOf(state)?.id ?? null, held = new Map(), risks = new Map(), runsByLane = new Map(), mains = new Map();
  for (const r of Object.values(st.items)) if (r.kind === 'run' && r.data?.lane) {
    if (!runsByLane.has(r.data.lane)) runsByLane.set(r.data.lane, []);
    runsByLane.get(r.data.lane).push(r);
  }
  const dropTips = droppedTips(st.items, dlvs, readBranches(state)?.runs);
  // M1: a lane's worktree HEAD and its branch are mostly the same tip, asked of main twice (once per checkout): one answer per tip a call
  const onMain = (dir, tip) => { if (!mains.has(tip)) mains.set(tip, landedTip(dir, tip, main, { git })); return mains.get(tip); };
  // by the folder, not its spelling: a lane names its worktree C:/... and its runs C:\..., and git was asked for both
  const riskOf = wt => {
    const k = pathKey(wt);
    if (!risks.has(k)) risks.set(k, worktreeRisk(wt, { git, dropTips, onMain }));
    return risks.get(k);
  };
  const lanes = new Map(Object.values(st.items).filter(l => l.kind === 'lane' && (!home || homeOfId(l.id) === home)).map(l => [laneNameIn(l.id, home), l]));
  const liveOf = name => (runsByLane.get(name) || []).find(r => LIVE.includes(r.state));
  for (const [name, l] of lanes) {
    const live = (runsByLane.get(name) || []).find(r => LIVE.includes(r.state) && reopens(l, r, st.items, home)), act = live && reopens(l, live, st.items, home);
    if (!act) continue;
    const why = act === 'unpark' ? `${live.id} runs a stage asked for after the park` : `${live.id} is ${live.state}: a lane with live work stays active`;
    if (!dry) record(state, { kind: 'lane', ev: act, id: l.id, by: 'launcher', data: { run: live.id, why } }, { views: project.views || {}, now: () => new Date(now), run: live.id });
    out.push({ id: l.id, rule: 'live', act, why, run: live.id });
  }
  const world = laneWorld(state, { now, policy: lanePolicy(project.policy), ...(roadmap === undefined ? {} : { roadmap }) });
  const mine = w => lanesState(w).filter(s => lanes.has(s.lane) && s.home === home);
  // the stages the roadmap leaves a lane are derived through git (roadmap.mjs buildTree), built here when the caller handed none. tick-limit
  // M1: built only for a due lane, no lane read its archive day with none due, and the probe below asked git of every quiet landed lane
  // (129, not 5: lanes 1 min -> 10 min)
  const left = () => { try { return roadmapLeft(itemsOf(buildTree({ stateDir: state, project })), home); } catch { return null; /* a tree that does not build leaves the roadmap unread: no lane reads finished, none is archived, every quiet lane is probed */ } };
  if (roadmap === undefined && world.roadmap === null) world.roadmap = left();
  const rows = mine(world), due = rows.filter(s => tickArchives(s, now));
  const workHeld = name => {
    if (!held.has(name)) held.set(name, laneWorkHeld(lanes.get(name), name, runsByLane.get(name) || [], dlvs.filter(d => d.data?.lane === name), { project, home, git, riskOf, dropTips, onMain }));
    return held.get(name);
  };
  const heldWords = why => `work not on main (${why}) - commit it and land it on main, or rule it dropped (norn runs drop / norn branches drop); the next tick archives it then`;
  // Ask the answer first, probe git only where it can contradict it: a lane the tick archives now, and every lane with no live run
  // whose answer reads as on main or dropped (a green or muted work / delivery fact) - but one whose archive day is still ahead, where
  // a deliverable's merge says so or no commit was made. A ruling's word, or a scan's, is probed each round: the claim's release reads it
  const ahead = s => s.facts.some(f => f.key === 'rule' && ts(f.due) > now) && !s.facts.some(f => f.key === 'work' && ['landed', 'dropped'].includes(f.where)), said = s => s.facts.some(f => ['work', 'delivery'].includes(f.key) && ['green', 'muted'].includes(f.tone));
  // tick-limit S2: by name from the one after the last lane reached, so a walk the limit stops does not spend every tick on the same first lanes
  const was = readJsonS(laneRulesFile(state)), byName = rows.filter(s => due.includes(s) || (!ahead(s) && !liveOf(s.lane) && said(s))).sort((a, b) => a.lane.localeCompare(b.lane));
  const k = was?.cursor == null ? -1 : byName.findIndex(s => s.lane.localeCompare(was.cursor) > 0), walk = k > 0 ? [...byName.slice(k), ...byName.slice(0, k)] : byName;
  let reached = 0;
  for (const s of walk) { if (stop(reached, walk.length)) break; workHeld(s.lane); reached++; }   // one lane's probe stays whole: the stop is only between two
  // the lanes the probe found work of that main lacks: the guard before the tick's other act on a landed lane, the release of its
  // claim (tick.mjs freeWhy reads it as the world's probe). A lane the walk did not reach keeps the last file's entry: a list without it
  // would release its claim with work off main. A failed cache write throws (the tick logs it): a silent one leaves the claims pass on a stale answer
  const kept = new Set(walk.slice(reached).map(s => s.lane)), unlanded = [...[...held].filter(([, why]) => why).map(([name]) => name), ...(was?.unlanded || []).filter(n => kept.has(n))];
  if (!dry) fs.writeFileSync(laneRulesFile(state), JSON.stringify({ at: new Date(now).toISOString(), unlanded, cursor: reached ? walk[reached - 1].lane : was?.cursor ?? null }) + '\n');
  // a due lane the walk did not reach waits for the next call: its guard is the probe
  for (const s of due) {
    if (!held.has(s.lane)) continue;
    const l = lanes.get(s.lane), rule = s.state;
    if (workHeld(s.lane)) { out.push({ id: l.id, rule, refused: heldWords(workHeld(s.lane)) }); continue; } // every archive, the orphan's too, obeys the same work guard
    const data = { why: `${s.reason} - by the tick`, rule };
    // a guard's refusal (records.mjs archiveGuard) leaves this lane as it is, the others go on
    if (!dry) try { record(state, { kind: 'lane', ev: 'archive', id: l.id, by: 'tick', data }, { views: project.views || {} }); } catch (e) { out.push({ id: l.id, rule, refused: e.message }); continue; }
    out.push({ id: l.id, rule, why: data.why });
  }
  return out;
}

// STOPPED stages record no deliverable and may never enter lane-paths. Read their worktrees and branch, not just the last DONE.
// -> the why the work is held (a worktree at risk, a branch tip main lacks: the tick names it in its refusal) | null
function laneWorkHeld(lane, name, runs, dlvs, { project, home, git, riskOf, dropTips, onMain }) {
  const wts = [...new Set([lane.data?.worktree, ...runs.map(r => r.data?.worktree)].filter(w => w && fs.existsSync(w)))];
  for (const w of wts) if (riskOf(w)) return riskOf(w);
  const repo = [project.root, ...wts, ...dlvs.map(d => d.data?.repo)].find(r => r && fs.existsSync(r));
  if (!repo) return null;
  const names = [...new Set([...laneBranchNames(name, { home, lane, dlvs }), ...runs.flatMap(r => [r.end?.branch, r.data?.branch])].filter(Boolean))];
  // a branch tip from the ref files (gitfacts.mjs refSha, no process: M1 measured 2 rev-parse per lane); a reftable repo asks git
  const d = gitDirs(repo), tipOf = b => { const s = d ? refSha(d.common, `refs/heads/${b}`) : null; return s === undefined ? git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`], { allowFail: true })?.trim() : s; };
  for (const b of names) { const tip = tipOf(b);
    if (tip && !dropTips.has(tip) && !onMain(repo, tip)) return `branch ${b} ${tip.slice(0, 7)} not on main`; }
  return null;
}

/** the tips of the work ruled dropped -> the record that says so: every dropped deliverable's last one (RM-b-69 S3) and the tip-bound drop rulings (run-closure S3) - a run's
 *  (`norn runs drop`, or a stop as discarded by a ruling: its end commit, else the one the scan found it left) and a branch's (`norn branches drop`: its tip). scan: branches.json runs */
export function droppedTips(items, dlvs, scan = {}) {
  const tips = new Map(dlvs.filter(d => d.state === 'dropped').map(d => [lastEv(d, ['done'])?.data?.tip || d.data?.tip, d.id]).filter(([t]) => t)), droppedRun = r => r.drop || stopOf(r)?.data?.intent?.kind === 'discarded';
  for (const i of Object.values(items)) {
    const tip = i.kind === 'run' && droppedRun(i) ? i.end?.head ?? scan[i.id]?.left : null;
    if (tip && !tips.has(tip)) tips.set(tip, i.id);
    if (i.kind === 'decision' && i.state === 'in-force' && i.data?.drop?.tip && !tips.has(i.data.drop.tip)) tips.set(i.data.drop.tip, i.id);
  }
  return tips;
}
// why a worktree holds its lane's archive | null: uncommitted changes, commits main lacks. A clean one at a dropped tip holds nothing (RM-b-69 S3: the owner dropped that work)
function worktreeRisk(wt, { git, dropTips, onMain }) {
  // stat-dirty S2: a size-only ` M` (line ends turned back after the commit) is no uncommitted change: it kept a lane from its archive
  const st = git(wt, ['status', '--porcelain'], { allowFail: true });
  const dirty = st == null ? null : dirtyLines(String(st).split('\n').filter(s => s.trim()), args => git(wt, args, { allowFail: true })).length;
  const head = headOf(wt)?.sha;
  const why = dirty === null ? 'not a git worktree' : dirty ? 'uncommitted changes' : dropTips.has(head) ? null : !head || !onMain(wt, head) ? 'commits not on main' : null;
  return why && `${wt}: ${why}`;
}

// ---------- one CI-fix lane (lane norn-lifecycle item 7: ci-fix2, ci-fix3, ci-fix4 were a new lane per red; ci-fix2 died at start and sat) ----------
// Every red on main is a new stage (CI-<run id>) on THE one lane ci-fix - created on the first red, unarchived when the rules above
// archived it, never a second lane. Its branch is reset from main before the new stage when its previous work landed (the worker's
// first step: the lane worktree is clean and its HEAD is on main). A red met while a fix run is live waits for it (one writer).
// -> { lane, stage, round, create, unarchive, live (RUN id | null), reset, line (the digest's words) }
export function ciFixPlan(st, red, { landed = r => !!r.landed } = {}) {
  const l = st.items[`L:${CI_FIX_LANE}`], stage = `CI-${red.run}`;
  const runs = Object.values(st.items).filter(r => r.kind === 'run' && r.data?.lane === CI_FIX_LANE).sort((a, b) => runNum(a.id) - runNum(b.id));
  const live = runs.find(r => LIVE.includes(r.state))?.id ?? null, last = runs.at(-1);
  const round = Math.max(0, ...runs.filter(r => r.data.stage === stage).map(r => Number(r.data.round) || 1)) + 1;
  const reset = !!last && last.data.stage !== stage && landed(last);
  const steps = [!l ? `norn rec add lane --name ${CI_FIX_LANE}` : l.state === 'archived' ? `norn rec unarchive L:${CI_FIX_LANE}` : l.state === 'parked' ? `unpark L:${CI_FIX_LANE} (or rule its Q)` : null,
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
//   risk, named, never staged; a branch that was on GitHub at this tip and was deleted there -> stuck, named, never pushed again. This is the one push of a finished lane branch, on every home (the merge leader's queue and a follower's
//   PR both need it on origin);  an open deliverable of the branch -> PR open / in the merge queue (its skip reason: mqwhy.mjs)
//   a dirty worktree with its commits pushed -> staged, and named at risk
//   else -> its MERGE stage queued: merge-brief --sha <head> + norn run --queue --stage MERGE --priority P1 (checkins.mjs stageArgs).
//   A MERGE run after it that ended without landing the work is not re-queued (a loop): a finding.
// The paths go to lane-paths.json (lanestate.mjs lanePathsFile): tickPaths' own memory of what it staged. What the Lanes page, the digest and the archive guard say of such a lane is its state
// (lanestate.mjs: off-main, or landing with what that file names in the way of its merge; a lane whose work is not on main is archived only with the owner's override).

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
  return { lane, into, live: mine.find(r => r.state === 'running')?.id ?? null, worktree: wt, branch: git1(wt, ['rev-parse', '--abbrev-ref', 'HEAD']), tip: git1(wt, ['rev-parse', 'HEAD']),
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
/** step 3 of a fold: the open items that link the folded lane link lane K too (their link to it and every record that names it stay) -> { linked: [id], links_refused: [why] }.
 *  An item of another home takes no second link while one of this home waits there (records.mjs): the queued runs have moved by now, so the fold goes on and says so */
function linkKept(state, items, K, by) {
  const linked = [], links_refused = [];
  for (const [id, it] of items) if (it.state === 'open' && !it.links.includes(`lane:${K}`)) {
    try { setLink(state, id, `lane:${K}`, true, by); linked.push(id); } catch (e) { if (!(e instanceof RecordError)) throw e; links_refused.push(e.message); }
  }
  return { linked, links_refused };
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
    if (!spec) throw new RunRefused(`${r.id} (lane ${B}): its queue spec is missing - withdraw it first (norn stop ${r.id} --intent withdrawn --as controller)`, 3);
    if (!f.keepWt) throw new RunRefused(`lane ${K} has no worktree on record: ${r.id} cannot be queued there - start ${K} once, or fold the other way`, 3);
    const dup = duplicateOf({ ...spec, state, lane: K, worktree: f.keepWt, replaces: r.id });
    if (dup) throw new RunRefused(`lane ${K} already has ${dup.id} ${dup.state} for stage ${spec.stage}: ${r.id} cannot move there - withdraw one first`, 3);
  }
  // step 2 first: the copy, checked, before anything moves
  const st = loadState(state), R = loadRoadmap(state), items = Object.entries(R.items).filter(([, it]) => (it.links || []).includes(`lane:${B}`));
  const dir = notesDirOf(state, K, f.runs), file = path.join(dir, `FOLDED-${B}.md`), sources = foldSources(mine), home = homeOf(state), onB = Object.values(st.items).filter(i => laneHere(i, home, st.items) === B);
  const head = sources.find(s => s.kind === 'brief')?.text.split(/\r?\n/).find(l => /^#\s/.test(l));
  const text = foldedText({ lane: B, into: K, col, at: now.toISOString(), by, why, objective: head ? briefObjective(head) : null, branch: f.branch, tip: f.tip, commits: f.commits,
    questions: onB.filter(i => i.kind === 'question' && i.state === 'open').map(i => `${i.id} ${i.data.title}`),
    decisions: onB.filter(i => i.kind === 'decision').map(i => `${i.id} ${i.data.question ?? ''} -> ${i.data.choice ?? '?'}`),
    links: items.map(([id, it]) => `${id} ${it.title ?? ''} (${it.state})`), sources });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, text);
  const back = foldedSources(fs.readFileSync(file, 'utf8')), bad = sources.find(s => !back.some(b => b.path === s.path && sha(Buffer.from(b.text, 'utf8')) === s.sha256));
  if (bad) { fs.rmSync(file, { force: true }); throw new RunRefused(`${bad.path} cannot be copied byte for byte (not UTF-8?): nothing was folded`, 3); }
  // step 1: B's queued runs again on lane K, same brief and stage; each old one withdrawn naming its successor (its spec stays on disk)
  const moved = [], reason = `folded into ${K} (${col})`;
  for (const { r, spec } of specs) {
    const { replaces: _x, ...keep } = spec, next = queueRun({ ...keep, state, lane: K, worktree: f.keepWt, notes: f.keepNotes ?? keep.notes, replaces: r.id }).run;
    record(state, { kind: 'run', ev: 'withdraw', id: r.id, by, data: { intent: { kind: 'superseded', run: next }, why: reason, next } });   // lane-state S4b: every stop says its intent
    moved.push({ from: r.id, to: next, stage: spec.stage ?? null });
  }
  const { linked, links_refused } = linkKept(state, items, K, by);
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
    ...(links_refused.length ? { links_refused } : {}), ...(refusedWhy ? { archive_refused: refusedWhy.slice(0, 300) } : {}), branch: f.branch, tip: f.tip, commits_n: f.commits.length, commits: f.commits.slice(0, 20), keep_worktree: f.keepWt };
}
/** the links the fold (its args a) added taken off -> the words for each that stays */
function unlinkFolded(state, a, by) {
  const { items } = loadRoadmap(state), stays = [];
  for (const id of a.linked || []) {
    const it = items[id], waits = it?.pending?.find(e => e.ev === 'link');
    if (it?.links.includes(`lane:${a.into}`)) setLink(state, id, `lane:${a.into}`, false, by);
    else if (waits) stays.push(`${id}: its link to lane ${a.into} waits for home ${waits.primary} and stays - take it off once that home has answered`);   // a link that no item holds yet cannot be taken off (records.mjs)
  }
  return stays;
}
/** SPEC 4A.4 undo of an applied fold (its args a): B unarchived or unparked, the moved runs that have not started withdrawn and B's own
 *  queued again from their kept specs, the links the fold added taken off; the prompt line goes with the undone action, the fold file stays
 *  (a copy) -> the words for what stays */
export function undoFold(state, a, { col, by }) {
  const lid = laneId(a.lane, state), now = loadState(state).items[lid]?.state, archived = a.lane_after === 'archived' && now === 'archived', runs = runsOf(state), out = [];
  if (archived && !['controller', 'owner', 'dashboard'].includes(by)) throw new RunRefused(`lane ${a.lane} was archived by the fold: to unarchive it is the controller's or the owner's (as today) - norn collide undo ${col} --as controller`, 3);
  // what the moved runs need on their old lane is looked at before the first record. The clean-up takes an archived lane's worktree (cleanwt.mjs); a merge run makes its own at its start
  const specs = new Map((a.moved || []).filter(m => runs[m.to]?.state === 'queued').map(m => [m.to, readJsonS(queueSpecPath(state, m.from))]));
  for (const [to, spec] of specs) {
    if (!spec) throw new RunRefused(`the queue spec ${to} was moved from is missing - withdraw it first (norn stop ${to} --intent withdrawn --as controller)`, 3);
    if (!spec.merge_wt && !fs.existsSync(spec.worktree)) throw new RunRefused(`lane ${a.lane} has no worktree any more: make it (git worktree add ${fwd(spec.worktree)} ${a.branch ?? '<its branch>'}), then undo the fold again`, 3);
  }
  if (archived) record(state, { kind: 'lane', ev: 'unarchive', id: lid, by, data: { why: `fold undone (${col})` } });
  if (a.lane_after === 'parked' && now === 'parked') record(state, { kind: 'lane', ev: 'unpark', id: lid, by: ckRole(by), data: { why: `fold undone (${col})` } });
  for (const m of a.moved || []) {
    if (!specs.has(m.to)) { out.push(`${m.to} (from ${m.from}) is ${runs[m.to]?.state ?? 'gone'} on lane ${a.into}: it stays`); continue; }
    const { replaces: _x, ...spec } = specs.get(m.to), next = queueRun({ ...spec, state, replaces: m.to }).run;   // first: refused after the withdraw, the stage would be queued on neither lane
    record(state, { kind: 'run', ev: 'withdraw', id: m.to, by, data: { intent: { kind: 'superseded', run: next }, why: `fold undone (${col})`, next } });
    out.push(`${m.from} queued again on lane ${a.lane} as ${next}`);
  }
  out.push(...unlinkFolded(state, a, by));
  if (a.tip && a.keep_worktree && git1(a.keep_worktree, ['merge-base', '--is-ancestor', a.tip, 'HEAD']) !== null)
    out.push(`a run on lane ${a.into} already merged ${a.branch ?? a.lane}: the merge commit stays; lane ${a.lane} continues from its own branch`);
  return out;
}
/** the tick's step: each pending fold whose live run has ended is applied by the role that ruled it -> [{ col, lane, into, links_refused? } | { col, refused }] */
export function foldPass(state, { project = {}, now = new Date() } = {}) {
  const out = [], cfg = project.deliverables || {};
  for (const p of pendingFolds(casesOf(state))) {
    const f = foldFacts(state, { lane: p.lane, into: p.into, repo: cfg.repo || project.root || null, main: cfg.main, remote: cfg.remote });
    if (f.live) continue;
    try {
      const args = applyFold(state, { col: p.col, by: p.by, why: p.why ?? `the pending fold of ${p.col}`, facts: f, now });
      caseAction(state, p.col, 'fold', { by: p.by, auto: false, args: { ...args, pending_of: p.i, ...(p.dec ? { dec: p.dec } : {}) }, why: p.why ?? undefined });
      out.push({ col: p.col, lane: p.lane, into: p.into, ...(args.links_refused ? { links_refused: args.links_refused } : {}) });
    } catch (e) { if (!(e instanceof RunRefused) && !(e instanceof RecordError)) throw e; out.push({ col: p.col, refused: e.message }); }
  }
  return out;
}
