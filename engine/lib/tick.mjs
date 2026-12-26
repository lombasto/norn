// `norn tick` (META-GENERAL-DESIGN 9 checkin.ps1 row, 10.2, 12-S5): the pause (RM-37 pausemode.mjs: Pause everything exits here) -> tick lock -> one check-in at a time ->
// norn status -> CHECKIN rendering -> the check-in launched as RUN kind checkin through the S4 supervisor (`norn run` path).
// Port of meta/checkin.ps1; the old synchronous claude -p becomes a supervised detached run (heartbeat, usage, transcript).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { atomicWrite } from './atomic.mjs';
import { startRun, readiness, touchedOf } from './runs.mjs';
import { liveIn } from './capacity.mjs';
import { fillAll, fillWords } from './fill.mjs';
import { fillOrder } from './queueorder.mjs';
import { stopOrphans } from './stop.mjs';
import { readCollideHolds } from './runio.mjs';
import { relaunchLost, lostNotice } from './relaunch.mjs';
import { sweepLost, endLost } from './lost.mjs';
import { STALE_MS, hbPath } from './heartbeat.mjs';
import { stopIntent } from './stopintent.mjs';
import { killTree } from './killtree.mjs';
import { trackHold, holdNoticeDue, noticeMin } from './holds.mjs';
import { writeStatus } from './status.mjs';
import { usageReading } from './liveusage.mjs';
import { tryDigest } from './digest.mjs';
import { tokensOf } from './tokens.mjs';
import { providersOf } from './executors.mjs';
import { capsOf, checkinBar, noExeWhy } from './harness/index.mjs';
import { authRefusal, authNoticeDue, loginHolds } from './authguard.mjs';
import { limitRefusal, openLimits } from './limitgate.mjs';
import { readEvents, recordsFile, fold, loadState, record, RecordError, homeOf, laneId, lockRecord, deadHolder, holderWords, mendLogs, refreshViews } from './records.mjs';
import { idNum } from './nid.mjs';
import { LIVE } from './runchain.mjs';
import { checkinGate, noteCheckin, noteScheduled, noteSkip, notePaused, noteDebounce, readGate, ticksCome, rateBand, idleProbe, STALL_IDLE_MIN } from './gate.mjs';
import { handleRoutineEnds, checkinPolicy, laneLevel, debounceOf, metaCli, isMergeRun } from './checkins.mjs';
import { watchProbe } from './watch.mjs';
import { MACHINE_DEFAULTS, capText, syncPolicy, withDefaults, checkinSeat } from './policy.mjs';
import { profileOf, memoryOf, memoryEnv, knownAgents } from './launchpolicy.mjs';
import { ctxLimits } from './ctxlimit.mjs';
import { knownExecutors, knownEfforts, launchModels, catalogueOf, notOfferedModel, fallbackOf } from './launchargs.mjs';
import { BUILTIN } from './executors.mjs';
import { ledgerStep } from './ledger.mjs';
import { syncStep, tickFetch, syncAlerts, alertLimits, lastFetch } from './sync.mjs';
import { tickMergeq, spawnDetached, mergeqOn } from './mergeq.mjs';
import { followerPrs, makeGh, autoMergeOpen } from './mergeland.mjs';
import { tickFix } from './fixer.mjs';
import { closeLandedQuestions, askPrQuestions, latchMerged, mergeNotices, deliverableConfig } from './deliverables.mjs';
import { openDlvRuns } from './dlvmerge.mjs';
import { sweepAsks, applyRulings } from './runasks.mjs';
import { tickSlop, tickGrowth } from './slop/daily.mjs';
import { refreshDue, notOfferedNow, BUILT_IN } from './models.mjs';
import { tickTests } from './testscli.mjs';
import { tickBench } from './dashbench.mjs';
import { tickSpeed } from './speed.mjs';
import { tickCode } from './codecli.mjs';
import { tickBranches } from './branches.mjs';
import { checkinCv } from './cv.mjs';
import { ciProbe } from './ciwatch.mjs';
import { projectOverlap, laneConflicts } from './overlap.mjs';
import { gatherIntents, casesOf, actionsOf, rulingsOf, openCase, caseAction, collideFile, readCollide, roleOf, mainRef, firstParentBefore, ownWork } from './intents.mjs';
import { landOutcome } from './landing.mjs';
import { tickDeploy } from './deploy.mjs';
import { runsTotal, homeSessions } from './cost.mjs';
import { refusals } from './scope.mjs';
import { collisions, collidePolicy, staleCaveats, caveatSuffix, laneAlive, ahead, wholeRepo, closeCause, realOf, demotedClasses, otherOf, absorbedOf } from './collide.mjs';
import { sendMail } from './mail.mjs';
import { gitOut, dirtyLines } from './gitfacts.mjs';
import { guardWatch, guardProbe, guardPolicy } from './guard.mjs';
import { floorOf, floorText } from './floor.mjs';
import { isApi, usdCap } from './billing.mjs';
import { loadRoadmap, buildTree, itemsOf, setCaveat, writeRoadmapView, roadmapViewPath } from './roadmap.mjs';
import { stuckSweep, stuckProbe, stuckWake } from './stuck.mjs';
import { tickDerelicts } from './derelict.mjs';
import { tickLanes, lanesProbe, foldPass, lanePolicy } from './lifecycle.mjs';
import { laneWorld, lanesState, roadmapLeft } from './lanestate.mjs';
import { tickPaths } from './lanepaths.mjs';
import { tickProposals, plansProbe } from './proposals.mjs';
import { lateNotice, cleanMin } from './pause.mjs';
import { pauseFiles, readPause, stopsTick, stopsCheckins } from './pausemode.mjs';
import { dropEnded } from './ratelift.mjs';
import { tickSavings } from './savings.mjs';
import { tickPrune } from './buildprune.mjs';
import { startClean } from './clean.mjs';
import { fedOf } from './claimsref.mjs';
import { fireDue } from './chatevents.mjs';
import { listClaims, localClaims, renewWork, releaseWork, dropAllows, observeClaims, isStale, readSync, writeSync, updateSync, claimLeader, leaderKey } from './claims.mjs';

const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CHECKIN_PROMPT = path.join(ENGINE, 'prompts', 'CHECKIN.md');
export const CHECKIN_MINOR_PROMPT = path.join(ENGINE, 'prompts', 'CHECKIN-MINOR.md');   // CHECKIN-V2 piece 2: the reduced tick
// the project's QUIET flag file (common-rules.txt line 1): held only for timed runs; the dash stream shows it too
export const quietFlag = p => p.quiet_file || path.join(p.root || '', '.superpowers', 'QUIET');
export const LOCK_STALE_MIN = 50;   // checkin.ps1: a lock older than 50 min is taken over
const META_CMD = path.join(ENGINE, 'bin', 'norn.mjs');
const fwd = p => String(p).replace(/\\/g, '/');
export const tickLog = (state, msg) => { try { fs.appendFileSync(path.join(state, 'tick.log'), `${new Date().toISOString()} ${msg}\n`); } catch { /* log only */ } };
// tick-limit S1 (RM-a-124): the phases a tick past policy.tick.limit_min skips at the next phase border - each can wait one tick, as
// the next tick does the same work from the same state. Every phase off this table runs past the limit (the dead-run sweep, the orphan
// stop, the guard, the claims, the merge queue start, the merge latch, the questions, the owner asks, the refill, the status, the
// controller step, the views, the notices, the ledger, the sync, the lock release); so do the routine ends (one left over wakes a model check-in)
// and the stuck sweep (STATUS's lane lines read its tree). automerge starts the landing of finished work and takes under a second;
// on a busy machine every tick runs over the limit, so skipping it would leave green PRs open indefinitely.
export const CAN_WAIT = new Set([
  // timed readings and refreshes behind their own marks (once a window, a day, an hour, 10 min): the next tick finds them still due
  'derelicts', 'slop', 'models', 'tests', 'speed', 'code', 'bench', 'branches', 'clean', 'overlap', 'savings', 'prune',
  // starts by code the next tick derives again: a follower's PR, the fixer, a deploy, a PR question - a tick later
  'prs', 'fix', 'deploy', 'prq',
  // the walks over every lane (lanes 9 min, paths 3 min at p95): a pushed branch, a plan stage, an archive, a collision row a tick later;
  // stage S2 puts the limit inside the paths and lanes loops
  'paths', 'plans', 'lanes', 'collide', 'fold']);
// tick-speed S1: the tick's phase clock - lap(name) adds the wall ms since the last lap to name; tick() writes ONE tick.log line per tick
// (`phases total=ms fill=ms ...`, a 0 ms phase left out) so the next slow phase is visible without a profiler. tick-limit S1: skip(name)
// is the phase border's limit check - past limitMs (0 = none) a CAN_WAIT phase is skipped, and every later one; over() is the one
// tick.log line naming them, the phases line then ends `late`. tick-limit S2: past(name) is the same limit inside a walk over every lane
// (tickPaths, tickLanes): the stop (lanes reached, lanes in the walk) they check at the top of each lane - it skips no phase, and the
// over line names where the walk stopped (`lanes: stopped after 12 of 40`)
export function phaseClock(now = () => performance.now(), limitMs = 0) {
  const t0 = now(), ms = {}, skipped = [], stopped = []; let t = t0, last = null, after = null, overMin = null;
  const late = () => { const e = now() - t0; if (!(limitMs > 0) || e <= limitMs) return false; overMin ??= Math.floor(e / 60e3); return true; };
  return { ms, lap(name) { const n = now(); ms[name] = (ms[name] || 0) + Math.round(n - t); t = n; last = name; },
    skip(name) {
      if (!CAN_WAIT.has(name) || !(limitMs > 0)) return false;
      if (!skipped.length) { if (!late()) return false; after = last; }
      skipped.push(name); return true;
    },
    past: name => (i, n) => { if (!late()) return false; stopped.push(`${name}: stopped after ${i} of ${n}`); return true; },
    over: () => { const parts = [...(skipped.length ? [`after ${after}: skipped ${skipped.join(' ')}`] : []), ...stopped]; return parts.length ? `over the limit (${overMin} min) ${parts.join('; ')}` : null; },
    line: () => `phases total=${Math.round(now() - t0)} ${Object.entries(ms).filter(([, v]) => v > 0).map(([k, v]) => `${k}=${v}`).join(' ')}${skipped.length || stopped.length ? ' late' : ''}`.trimEnd() };
}
/**
 * settings-models S4: the live model lists of this state home at most once a day - a detached `norn models refresh` when the last
 * refresh is older than 24 h (models.mjs refreshDue); a start mark holds a second start off for 30 min (one tick per project shares the home).
 */
export function tickModels(p, state, { metaCmd = META_CMD, spawnFn, now = Date.now() } = {}) {
  const home = path.dirname(path.resolve(state)), mark = path.join(home, 'model-catalogue.started');
  if (!refreshDue(home, now)) return null;
  const last = Number(fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : 0);
  if (last && now - last < 30 * 60e3) return null;
  fs.writeFileSync(mark, String(now));
  const args = [metaCmd, 'models', 'refresh', '--state', state];
  const r = spawnFn ? spawnFn(process.execPath, args) : spawnDetached(process.execPath, args, p.root);
  return `models refresh: started pid ${r?.pid ?? '?'}`;
}

// model-limits S2d (PLAN-S2 4.3): the weekly guard also holds each calibrated catalogue family (model_calib.<family> pct + time_utc, the
// rule STATUS lists a reading by), named as STATUS names it (fable -> Fable); none calibrated = the line as before
const calibratedText = B => { const m = BUILT_IN.families.filter(f => Number.isFinite(B.model_calib?.[f]?.pct) && Number.isFinite(Date.parse(B.model_calib[f].time_utc ?? '')));
  return m.length ? ` (also each calibrated model: ${m.map(f => f.charAt(0).toUpperCase() + f.slice(1)).join(', ')})` : ''; };
/** The check-in's policy line: the machine budget's caps in force (API billing turns the weekly guard and the rate cap off), and the
 * project's critical lanes (policy.critical_lanes: CHECKIN.md sends Claude work to them, so the prompt names them) when `critical` is given. */
export function policyLine(B = {}, critical = null) {
  const astra = B.max_astra ?? B.max_codex, sol = B.max_sol ?? B.max_codex;
  return `POLICY (from the machine budget): caps ${capText(B.max_claude_workers)} Claude / ${capText(B.max_codex)} Codex (${capText(astra)} codex-astra, ${capText(sol)} codex-sol), `
    + `1 writer per worktree; ${isApi(B) ? `API billing: no weekly limit${usdCap(B) === null ? '' : `, daily cap $${usdCap(B)}`}` : `usage rate cap ${capText(B.usage_rate_cap_pct_per_h)} %/h${B.weekly_stop_pct !== undefined ? `; weekly guard ${B.weekly_stop_pct} %${calibratedText(B)}` : ''}`}.`
    + (floorOf(B) ? ` WORKER MINIMUM: every worker run (merges and helpers too) uses ${floorText(floorOf(B))}; never pass a lower --model / --effort (the launcher raises it anyway).` : '')
    + (critical ? ` policy.critical_lanes: ${critical.join(', ') || 'none'}.` : '');
}

// GAP-4: the launch line's valid values -> { executors, models, efforts } (the words CHECKIN.md shows; the test executor fake left out).
// settings-models S5: the models are the offered ones only (a good live list younger than 48 h; launchargs.mjs refuses the others for a
// check-in), and a routing row, the worker default or the merge row on a model not offered today is named with its fallback
export function launchValues(p, budget = {}, { cat = catalogueOf(p.state), now = Date.now() } = {}) {
  const exs = knownExecutors(p, { fake: false });
  const offered = x => m => !notOfferedModel({ executor: x, model: m, project: p, cat, now });
  const models = exs.map(x => { const m = launchModels(x, { project: p, budget, cat }); return `${x}: ${m ? m.filter(offered(x)).join(', ') : 'the model of its entry (leave --model out)'}`; }).join('; ');
  const named = [...Object.values(p.policy?.executors || {}).map(e => e?.model), budget.claude_model, p.policy?.checkin?.merge_model].filter(m => typeof m === 'string' && m);
  const gone = [...new Set(named)].map(m => { const a = notOfferedNow(cat, m, now); return a && { m, fb: fallbackOf(a, p) }; }).filter(Boolean);
  const today = gone.length ? `; not offered today: ${gone.map(g => `${g.m} (fallback: ${g.fb ? `${g.fb.key} = ${g.fb.value}` : 'none, pick an offered model'})`).join(', ')}` : '';
  const efforts = [...new Set(exs.flatMap(x => knownEfforts(x) || []))];
  return { executors: exs.join(' | '), models: models + today, efforts: efforts.join(' | ') || 'none' };
}

/** Fill engine/prompts/CHECKIN.md (or o.template: CHECKIN-MINOR.md) + the project's checkin_extra -> the text (usage-context S6: norn_boot and
 * `norn boot` read it without writing, so a boot never overwrites the file a starting check-in reads). */
export function checkinText(p, { budgetFile, budget = {}, statusFile = path.join(p.state, 'STATUS.md'), metaRoot = path.join(ENGINE, '..'), template = CHECKIN_PROMPT, wake = '(not given)', cv = '' } = {}) {
  const { no_new_step_k, handoff_k, hard_max_k } = ctxLimits(p.policy, 'checkin');   // policy.context.checkin: the row that holds this run (ctxlimit.mjs ctxRole)
  const v = {
    project: p.name, norn: `node "${fwd(META_CMD)}"`,
    meta_root: fwd(metaRoot), status: fwd(statusFile), budget: fwd(budgetFile || '(none)'),
    ledger: fwd(p.ledger || '(none)'), briefs_dir: fwd(p.briefs_dir || p.root), policy: policyLine(budget, p.policy?.critical_lanes ?? []),
    agents: knownAgents({ claudeDir: process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), project: p }).join(', ') || 'none: leave --agent out',
    ...launchValues(p, budget),   // GAP-4: the values `norn run` takes, on the launch line (launchargs.mjs refuses any other)
    rules: (p.rules_read_whole || []).map(fwd).join(', ') || '(none)', wake, no_new_step_k, handoff_k, hard_max_k,
    paths: [['ROOT', p.root], ['STATE', p.state], ['BRIEFS', p.briefs_dir], ['LEDGER', p.ledger]].filter(([, x]) => x).map(([k, x]) => `${k}=${fwd(x)}`).join('  '),
  };
  const fill = (txt, src) => txt.replace(/\{\{(\w+)\}\}/g, (_, k) => { if (!(k in v)) throw new Error(`${src}: unknown placeholder {{${k}}}`); return v[k]; });
  let txt = fill(fs.readFileSync(template, 'utf8'), path.basename(template));
  if (p.checkin_extra) txt += '\n' + fill(fs.readFileSync(p.checkin_extra, 'utf8'), p.checkin_extra);
  if (cv) txt += '\n' + cv;   // META-GTP-CV piece 3: the 5-line CV table (cv.mjs checkinCv) so routing cites evidence
  return txt;
}
/** checkinText -> state/<NAME>.rendered.md (NAME: the template's); returns that path. */
export function renderCheckin(p, o = {}) {
  const out = path.join(p.state, `${path.basename(o.template || CHECKIN_PROMPT, '.md')}.rendered.md`);
  fs.mkdirSync(p.state, { recursive: true });
  fs.writeFileSync(out, checkinText(p, o));
  return out;
}
/** usage-context S6: the controller's boot text -> <state>/CONTROLLER.rendered.md beside CHECKIN.rendered.md, so a session off the MCP
 * reads one generated file; rewritten only when the text changed. boot = mcp.mjs bootText, passed in: mcp.mjs reaches this module through
 * orders.mjs, so an import back would be a cycle (slop K10). -> { file, written, tokens } */
export function writeController(state, p, boot, { resume } = {}) {
  const file = path.join(state, 'CONTROLLER.rendered.md'), { text } = boot(state, p, 'controller', resume ? { resume } : {});
  let old = null; try { old = fs.readFileSync(file, 'utf8'); } catch { /* first write */ }
  if (old !== text) atomicWrite(file, text, { dir: true });
  return { file, written: old !== text, tokens: tokensOf(text) };
}

/**
 * RM-b-106 S6: the check-in walks Settings › Controller executors in order. A member is passed over, with its reason, below the bar (harness checkinBar),
 * with no executable in machine.json, or closed by the limit gate and then the login gate. Only the member about to run is asked with
 * the real login probe (a pass takes the canary, so it starts); the members after it are read dry and, open, ride in seats_left (the
 * supervisor runs a check-in that does not finish again on the first of them). A dry tick runs the fake for every member, and the
 * fake's own gates close a member too. minor = the reduced tick (piece 2). Returns { seat, left, passed: [{ name, why }] } | { skip }
 * (a gate passed a member over and none is left) | { error } (no member could ever run).
 */
export function checkinWalk({ B = {}, machine = {}, p = {}, minor = false, dry = false, state = p.state, fakeMs, probe, now } = {}) {
  const limits = openLimits(state, now ? { now } : {});
  const roots = [path.dirname(path.resolve(state || '.')), p.ledger && path.dirname(p.ledger), p.briefs_dir].filter(Boolean).map(fwd);
  const parts = name => ({ executor: dry ? 'fake' : name, exe: dry ? undefined : machine[BUILTIN[name].harness]?.exe, ...checkinSeat(name, B, minor),   // policy.mjs: Settings reads the same rule
    ...(name === 'claude' ? {} : { writable_roots: roots,   // Claude Code's check-in keeps today's launch; another gets Norn's server where its adapter attaches one by flag
      ...(dry || !p.file || capsOf(name).mcp !== 'flag' ? {} : { mcp: { name: 'norn', command: process.execPath, args: [fwd(META_CMD), 'mcp', '--project', fwd(p.file), '--profile', 'checkin'] } }) }),
    // H2: the member's own entry's env map (never a value of this machine's env, never a key) and Norn's own variables
    env: memoryEnv({ ...(p.executors?.[name]?.env || {}), VIRTUAL_ENV: null, META_STATE: state, META_ROLE: 'checkin', ...(p.file ? { META_PROJECT: p.file } : {}),
      ...(dry && fakeMs ? { FAKE_MS: String(fakeMs) } : {}) }, memoryOf(p.policy, 'checkin')) });   // META-PRACTICE-P1
  const shut = (name, m, seat) => {   // the limit gate first: a login probe that passes takes the canary
    const xs = dry ? [name, 'fake'] : [name];
    for (const x of xs) { const why = limitRefusal(state, { executor: x, model: m.model }, { now, limits }); if (why) return why; }
    for (const x of xs) { const why = authRefusal(state, BUILTIN[x].harness, { now, probe, spec: { executor: x, exe: m.exe }, dry: !seat || x !== m.executor }); if (why) return why; }
    return null;
  };
  const passed = [], left = []; let seat = null;
  for (const name of B.controller_executors ?? MACHINE_DEFAULTS.controller_executors) {
    const bar = checkinBar(name, p.executors?.[name]), m = bar ? null : parts(name);
    const why = bar || (!dry && !m.exe ? noExeWhy(BUILTIN[name].harness) : null), gated = !why && shut(name, m, !seat);
    if (!why && !gated) { if (seat) left.push(m); else seat = m; }
    else if (!seat) passed.push({ name, why: why || gated, gate: !!gated });
  }
  if (seat) return { seat, left, passed: passed.map(({ name, why }) => ({ name, why })) };
  const all = passed.map(x => `${x.name}: ${x.why}`).join('; ');
  return passed.some(x => x.gate) ? { skip: `no check-in executor can run now: ${all}` } : { error: `no executor of Settings › Controller executors can run a check-in: ${all}` };
}

// the gate's probes: NORN-WATCH watched lanes in other states + CHECKIN-V2 piece 1 progress stall (project checkin.stall_idle_min)
// + META-CIWATCH: a red CI run on the project's main (project.json `ci`; ci:red:<run>, a MAJOR wake once per red run)
// + stalled-plan S1: a stalled plan stage (proposals.mjs plansProbe; plans:stall:RUN-n:S<k>, a MAJOR wake once per stage)
export function gateProbes(p, machine = {}) {
  const m = p?.checkin?.stall_idle_min, st = p?.state, home = st ? homeOf(st)?.id ?? null : null;   // one home lookup for lanesProbe + plansProbe
  return [watchProbe(p, machine), idleProbe({ minutes: Number.isInteger(m) ? m : STALL_IDLE_MIN, projectsDir: machine?.claude?.projects_dir }),
    p?.ci?.repo && st ? ciProbe(p) : null,
    st ? guardProbe(st) : null, st ? stuckProbe(st) : null, lanesProbe(p?.policy, home),
    plansProbe(p?.policy, home)].filter(Boolean);   // lifecycle.mjs: an idle / stopped lane = lanes:<rule>:L:x, MAJOR   // META-CATCH S1: an open stuck flag = stuck:RM-n, MAJOR   // META-GUARD R1: an open usage alarm wakes the check-in
}

// NORN-WATCH S2: a project's checkin.max_quiet_min overrides the machine's checkin_max_quiet_min for that project (additive)
export function projectBudget(p, B = {}) {
  const q = p?.checkin?.max_quiet_min;
  return Number.isInteger(q) ? { ...B, checkin_max_quiet_min: q } : B;
}

// sappers-faults S1: the tick lock's rule, shared by the tick and the dash. A record of a dead holder on this machine (records.mjs
// deadHolder, the records locks' rule) is free at once - a killed tick blocked every tick for 50 min; anything else (a live pid,
// another host, text that is no record) keeps the age rule. -> { dead: pid } | { stale: min } (take it over) | { held: min }
export const tickLockRule = (text, mtimeMs, now = Date.now()) => {
  const pid = deadHolder(text), min = Math.max(0, now - mtimeMs) / 60000;   // max: an mtime a hair after now read "-1 min"
  return pid !== null ? { dead: pid } : min < LOCK_STALE_MIN ? { held: min } : { stale: min };
};
/** the tick lock file's rule and its text (null = no lock) */
function tickLockOf(file, now = Date.now()) {
  let text, st; try { st = fs.statSync(file); text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  return { ...tickLockRule(text, st.mtimeMs, now), text };
}
function takeLock(file, note, log) {
  try { fs.writeFileSync(file, note, { flag: 'wx' }); return null; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const l = tickLockOf(file);
  if (l && 'held' in l) { const w = `lock held (${Math.floor(l.held)} min) - exit; ${holderWords(l.text)}`; log(w); return w; }   // tick-limit S1: who holds it, since when
  fs.writeFileSync(file, note);   // dead holder / stale (checkin.ps1) / gone meanwhile: take it
  if (l) log(`tick lock ${'dead' in l ? `of pid ${l.dead} (dead)` : `(stale ${Math.floor(l.stale)} min)`} taken over`);
  return null;
}

// lane-collide S1b (SPEC 4A.1, landing the holder early): the MERGE stage tickPaths queues at P1 goes at P0 while a collision holds a
// queued run on that lane (<state>/collide-holds.json, derived each tick, so it ends with the wait). lanepaths.mjs names the priority
// itself; this wraps the cli it calls (follow-up: a priority input to tickPaths).
export function waitedMergeCli(state, cli) {
  if (!cli) return cli;
  return args => {
    const i = args.indexOf('--priority'), lane = args[args.indexOf('--lane') + 1];
    if (i < 0 || args[i + 1] !== 'P1' || !args.includes('--lane')) return cli(args);
    const runs = fold(readEvents(recordsFile(state, 'run'))).items, waits = Object.entries(readCollideHolds(state)).some(([id, h]) => runs[id]?.state === 'queued' &&(h.holders || []).includes(lane));
    return cli(waits ? [...args.slice(0, i + 1), 'P0', ...args.slice(i + 2)] : args);
  };
}

// Run each optional job in place. Its phase name is also its off switch; only an explicit stand-in or opt-in lets it run dry.
// Check the limit even for disabled jobs (the over line lists every phase deferred), but not on a pass that never took the lock.
function maintenance(o, ph, tag, active = true) {
  const log = line => tickLog(o.project.state, `${tag}: ${line}`);
  return (name, { label = name, onDry, run }) => {
    try {
      if (!active || ph.skip(name) || o[name] === false || (o.dry && !onDry)) return;
      const result = run();   // a log line, several lines, or nothing when not due
      if (Array.isArray(result)) result.forEach(log);
      else if (result) log(result);
    } catch (e) { log(`${label}: ${e.message}`); }   // one failed job leaves the rest of the pass to run
    finally { ph.lap(name); }
  };
}

// Start these children in order before the running-check-in exit. Each owns its own due mark.
function startMaintenance(o, job) {
  const p = o.project, state = p.state;
  job('fix', { onDry: o.spawnFix, run: () => tickFix(p, state, { metaCmd: META_CMD, items: loadState(state).items,
    spawnFn: o.spawnFix ?? ((exe, args) => spawnDetached(exe, args, p.root)) }) });
  job('slop', { label: 'slop daily', onDry: o.spawnSlop, run: () => tickSlop(p, state, { metaCmd: META_CMD, spawnFn: o.spawnSlop }) });
  job('models', { label: 'models refresh', onDry: o.spawnModels, run: () => tickModels(p, state, { spawnFn: o.spawnModels }) });
  job('tests', { label: 'tests history', onDry: o.spawnTests, run: () => tickTests(p, state, { metaCmd: META_CMD, spawnFn: o.spawnTests }) });
  job('speed', { label: 'speed reading', onDry: o.spawnSpeed, run: () => tickSpeed(state, { metaCmd: META_CMD, spawnFn: o.spawnSpeed }) });
  job('code', { label: 'code history', onDry: o.spawnCode, run: () => tickCode(p, state, { metaCmd: META_CMD, spawnFn: o.spawnCode }) });
  job('bench', { label: 'dash bench', onDry: o.spawnBench, run: () => tickBench(p, state, { spawnFn: o.spawnBench }) });
  job('branches', { onDry: o.spawnBranches, run: () => tickBranches(p, state, { spawnFn: o.spawnBranches }) });
  job('clean', { onDry: o.spawnClean, run: () => startClean(p, state, { spawnFn: o.spawnClean, ...(o.now ? { now: o.now().getTime() } : {}) }) });
}

/**
 * One tick for one project. o: { project (loaded project.json), machine, budget, budgetFile, reason, dry (FAKE claude),
 * hbMs?, staleMs?, fakeMs?, derelicts (false = no derelict sweep), listProcs / killProc (the sweep's listing + kill, for tests), boot (mcp.mjs bootText:
 * the controller file; writeController) }. Returns { code, msg }; every "nothing to do" path is code 0 (scheduler IgnoreNew semantics).
 */
export function tick(o) {
  let r;
  const ph = phaseClock(undefined, withDefaults({ policy: o.project.policy || {} }).policy.tick.limit_min * 60e3);   // tick-limit S1
  try {
    const g = { ph };
    r = tickPass(o, g);
    ph.lap('rest');   // the pass after its last lap: the gate and the check-in start
    // The hourly transcript replay and BP2 build removal can take minutes. Neither holds the lock.
    const job = maintenance(o, ph, `tick ${o.project.name}`, !!g.upkeep);
    job('savings', { onDry: o.savings, run: () => tickSavings(o.project, o.project.state, {
      now: o.now ? o.now().getTime() : Date.now(), projectsDir: o.machine?.claude?.projects_dir, resetAt: o.budget?.reset }) });
    job('prune', { onDry: o.prune, run: () => tickPrune(o.project, o.project.state, { ...(o.now ? { now: () => o.now().getTime() } : {}), ...o.prune }) });
    // what the pass found for the owner: the caller sends each (ops.mjs)
    if (g.raised?.length) r = { ...r, guard: g.raised, guard_push: g.push };   // META-GUARD R1: class usage
    if (g.lost) r = { ...r, lost_notice: g.lost };       // META-CATCH S1: one per sweep that handled dead runs (class alert)
    if (g.mended) r = { ...r, mended_notices: g.mended.map(x => ({ title: `${x.file} ended in half a line`, body: `A full disk or a power cut stopped a write: ${x.cut} bytes were cut off and kept in ${fwd(path.join(o.project.state, `${x.file}.torn`))}. What was being written then is not recorded.` })) };
    if (g.stuck) r = { ...r, stuck_notices: g.stuck };   // META-CATCH S1: one per new stuck flag (class alert)
    if (g.merged?.length) r = { ...r, merge_notices: g.merged };   // one per merge this pass recorded (class merge)
    // META-AUTH: the one owner notice of a login outage (authguard.mjs; the caller sends it: norn tick -> norn notify, class alert)
    try {   // META-AUTH-VENDOR: a vendor-class notice counts the runs it holds
      const held = h => loginHolds(o.project.state, Object.values(fold(readEvents(recordsFile(o.project.state, 'run'))).items),
        { entryOf: x => o.project.executors?.[x], incident: () => null }).find(x => x.harness === h)?.runs.length ?? 0;
      const n = authNoticeDue(o.project.state, { held });
      if (n) r = { ...r, notice: n };
    } catch { /* a notice never fails the tick */ }
    // GAP-1 (holds.mjs): the one owner notice of a hold of ALL queued work past policy.holds.notice_min (the caller sends it, class alert)
    try {
      const reading = usageReading(path.dirname(path.resolve(o.project.state)), o.budget || {});   // the account's one reading: its reset, its model calibrations
      const h = holdNoticeDue(o.project.state, { min: noticeMin(o.project.policy), reading, project: o.project.name });
      if (h) r = { ...r, hold_notice: h };
    } catch { /* a notice never fails the tick */ }
    // RM-37: the one owner notice of a run asked to pause that has not reached a clean point within policy.pause.clean_min (never killed)
    try { const n = lateNotice(o.project.state, { min: cleanMin(o.project.policy), project: o.project.name, ...(o.now ? { now: o.now().getTime() } : {}) }); if (n) r = { ...r, pause_notice: n }; }
    catch { /* a notice never fails the tick */ }
    // HOME-MAIL S3 (REPORT 3.3): a home whose own poll is stale (no dashboard loop, issue #189) runs the fetch pass here, before the
    // publish below carries its new receipt; then the alerts (a home's heartbeat past the limit, our mail unacked there), each told once
    try {
      const L = alertLimits(o.project.policy), now = o.now ? o.now().getTime() : Date.now(), ns = [];
      const fr = o.ledger ? tickFetch(o.ledger, { now, min: L.fetch_min }) : null;
      if (fr?.error) tickLog(o.project.state, `sync: the tick's fetch failed (the last copies stay): ${fr.error}`);
      for (const n of fr?.notices || []) ns.push({ title: n.title, body: n.body });   // S2's urgent arrivals, from this fetch
      ns.push(...syncAlerts(o.project.state, { now, limits: L, ...(o.ledger ? { polledAt: lastFetch(o.ledger) } : {}) }));
      if (ns.length) r = { ...r, sync_notices: ns };
    } catch { /* a notice never fails the tick */ }
    ph.lap('notices');
    return r;
  }
  finally {
    // GTP-LEDGER: every pass ends with a ledger commit (o.ledger = ledgerConfig(machine); none = off); its failure is logged, never the tick's
    if (o.ledger) {
      let note;
      try { note = ledgerStep(o.ledger, `tick ${o.project.name}${o.reason ? ' (' + o.reason + ')' : ''}`); } catch (e) { note = `ledger: failed: ${e.message}`; }
      if (note && /failed|refused/.test(note)) tickLog(o.project.state, note);
      ph.lap('ledger');
      // RM-46 S1c (SPEC 4.1): then this home's shared logs onto home/<id> (sync off = null); only a trouble note reaches the tick log
      const sn = syncStep(o.ledger, `tick ${o.project.name}`);
      if (sn && /failed|refused|stopped|offline/.test(sn)) tickLog(o.project.state, sn);
      ph.lap('sync');
    }
    const ov = ph.over(); if (ov) tickLog(o.project.state, `tick ${o.project.name}${o.reason ? ' (' + o.reason + ')' : ''}: ${ov}`);   // tick-limit S1: one line names what waits a tick
    tickLog(o.project.state, `tick ${o.project.name}${o.reason ? ' (' + o.reason + ')' : ''}: ${ph.line()}`);   // tick-speed S1: one line per tick
  }
}
// ---------- RM-46 S2b (multi-home SPEC 4.5): the tick's claims step, before the fill ----------
// Only a synced project (home.json) with a ledger remote. One fetch (offline = the last fetched claims), then: release the own claims
// of lanes done / archived, landed or idle past the lease (issue #123); renew once the oldest confirmation is past renew_s; fence SECOND (a machine waking with network renews and
// is not fenced): a live run whose claim is unconfirmed past fence_s is stopped and recorded lost. A renew that finds an own claim gone
// or under another nonce = taken over: its run stops, the claim leaves the own list. Last the observer's clock (stale foreign claims).
// Rows for the digest go to <state>/sync/claims-digest.json: events (drift, fenced, taken) for 72 h, stale claims as they are now.
// S6a (SPEC 4.8): the merge leader rides the same pass - renewed in the same commit, fenced the same way (its live MERGE runs stop),
// lost when the renew finds it taken over; a home whose project runs the merge queue claims it when free or stale (taken over at once).
const EVENT_MS = 72 * 3600e3;
// lane-state S4b: Norn's stop says what is meant by it, as every stop does (stopintent.mjs stopIntent) - a run stopped for its lane's claim is
// blocked on that lane (another home holds it, or the claim cannot be confirmed); a MERGE stopped with the merge leader is withdrawn
// for good: the home that leads lands the lane
function stopForClaim(state, run, why, kill, intent = { kind: 'blocked', lane: run.data.lane }) {
  const hb = (() => { try { return JSON.parse(fs.readFileSync(hbPath(state, run.id), 'utf8')); } catch { return {}; } })();
  try { record(state, { kind: 'run', ev: 'lost', id: run.id, by: 'launcher', data: { intent: stopIntent(intent), why, cost_est_usd: hb.cost_est_usd } }); } catch (e) { if (!(e instanceof RecordError)) throw e; return false; }
  const rc = { state, killer: `tick pid ${process.pid}`, reason: `claim: ${run.id} ${why}` };   // DEC-1088: receipted (killTree)
  kill(hb.supervisor_pid, rc); kill(hb.pid, rc);
  try { fs.unlinkSync(hbPath(state, run.id)); } catch { /* gone */ }
  return true;
}
/** may the claim on a lane with no live run be released as landed: its state (lanestate.mjs laneState) is idle or finished, or only its question to the
 *  owner is open, and the work fact of its subject run is landed (the fact's `where`, never its words: C2 4.5) - a merged deliverable, a landed ruling, its commits on main by a scan read after its end
 *  -> the landing in words ("RUN-3 (S1) landed as PR #5") | null. The subject is the lane's newest work run (PLAN 2.2), so an older
 *  stage's landing never frees a lane whose next stage has run (claim-orphan, 2 Dec: released on an old PR). Work dropped, a run with
 *  no commit and work no scan has read are no landing: the lease decides those */
export function claimFree(st) {
  const f = ['idle', 'finished', 'waits-you'].includes(st.state) ? st.facts.find(x => ['work', 'delivery'].includes(x.key) && x.run && x.where === 'landed') : null;
  return f ? `${f.run}${f.stage ? ` (${f.stage})` : ''} ${f.words}` : null;
}
/** claimsPass(state, { ledger, policy, now, kill, mergeq }) -> null (not synced) | { renewed, fenced, taken, released, allows, stale, offline?,
 *  leader: { leader, holder, why, took?, fenced } } (allows: the allow keys this pass ended; mergeq: the project runs the merge queue, so it may claim the leader) */
export function claimsPass(state, { ledger, policy, now = Date.now(), kill = killTree, mergeq = false } = {}) {
  const home = homeOf(state)?.id, f = home ? fedOf(ledger) : null;
  if (!f) return null;
  const pol = syncPolicy(policy), items = loadState(state).items, out = { renewed: 0, fenced: [], taken: [], released: [], allows: [], stale: [] };
  const own = readSync(state, 'own'), events = (readSync(state, 'rows').events || []).filter(r => now - r.ms < EVENT_MS);
  const event = (kind, id, why) => events.push({ kind, id, why, ms: now, at: new Date(now).toISOString() });
  const runOf = lane => Object.values(items).find(i => i.kind === 'run' && i.state === 'running' && i.data.lane === lane && i.data.kind !== 'checkin' && i.data.role !== 'helper');
  const project = path.basename(path.resolve(state)), lk = leaderKey(project), lead = { leader: false, holder: null, why: '', fenced: [] };
  let led = readSync(state, 'leader').key === lk ? readSync(state, 'leader') : null;
  const stopMerges = why => { for (const r of Object.values(items)) if (r.kind === 'run' && r.state === 'running' && isMergeRun(r.data) && stopForClaim(state, r, why, kill, { kind: 'withdrawn' })) lead.fenced.push(r.id); };
  let claims;
  try { claims = listClaims(f); } catch { claims = localClaims(f); out.offline = true; }
  // issue #123: a lane whose work merged stays open, so done / archived alone renewed its claim forever and blocked the other home. With no
  // live and no queued run, a lane whose work landed or one with no run past the lease releases too (a digest row names why); a new
  // run on the lane claims again at its dispatch. Landed is the lane's one answer (lanestate.mjs, PLAN 2.5 rule 9; claimFree above),
  // built only when a claim is judged; the tick's own probe stays the guard before the act, as for its archive: a lane it found work
  // of that main lacks (lane-rules.json unlanded, lifecycle.mjs tickLanes) keeps its claim
  let sts = null, world = null;
  const stOf = lane => (sts ??= new Map(lanesState(world = laneWorld(state, { now, policy: lanePolicy(policy) }), { all: true }).filter(s => s.home === home).map(s => [s.lane, s]))).get(lane);
  const runsOf = lane => Object.values(items).filter(i => i.kind === 'run' && i.data?.lane === lane && i.data.kind !== 'checkin' && i.data.role !== 'helper');
  const freeWhy = c => {
    if (['done', 'archived'].includes(items[laneId(c.lane, state)]?.state)) return runOf(c.lane) ? null : '';
    const rs = runsOf(c.lane);
    if (!rs.length || rs.some(r => LIVE.includes(r.state))) return null;   // a claim before its first run record: not judged
    const st = stOf(c.lane), s = st && !(world.probe?.unlanded || []).includes(c.lane) ? claimFree(st) : null;
    if (s) return s;
    const last = Math.max(...rs.map(r => Date.parse(r.history.at(-1)?.ts ?? '') || 0));
    return last && now - last > pol.lease_s * 1000 ? `idle past lease (no run for ${Math.floor((now - last) / 60000)} min)` : null;
  };
  const left = {};   // key -> the nonce this pass released or found taken over
  for (const [k, c] of Object.entries(own)) {
    const why = freeWhy(c);
    if (why === null) continue;
    let r = null;
    try { r = releaseWork(f, c); } catch { /* offline: the next pass */ }
    if (r?.ok || r?.gone) { left[k] = c.nonce; delete own[k]; out.released.push(k); if (why) event('released', k, `${c.home}/${c.lane}: released - ${why}`); }
  }
  // RM-b-87 S1: a release keeps the owner's allow, so a lane's next stage passes the other home's claim again; it ends when its lane of
  // THIS home is done or archived with no live run (another home's lane is that home's to sweep). One commit; a failed CAS: the next pass
  const pre = `allow/${project}/`, ended = new Map();
  for (const k of out.offline ? [] : Object.keys(claims).filter(x => x.startsWith(pre) && claims[x]?.kind === 'allow')) for (const ref of k.slice(pre.length, -'.json'.length).split('+')) {
    const [h, lane] = ref.split('~'), st = h === home ? items[laneId(lane, state)]?.state : null;
    if (['done', 'archived'].includes(st) && !runOf(lane)) ended.set(lane, st);
  }
  if (ended.size) {
    let r = null;
    try { r = dropAllows(f, { project, home, lanes: [...ended.keys()], why: 'its lane ended' }); } catch { /* offline: the next pass */ }
    for (const [k, lane] of Object.entries(r?.removed ?? {})) { out.allows.push(k); event('released', k, `allow ended: lane ${home}/${lane} is ${ended.get(lane)}`); }
  }
  if ([...Object.values(own), ...(led ? [led] : [])].some(c => !(now - c.confirmed_ms < pol.renew_s * 1000))) {
    const rn = renewWork(f, { ...Object.fromEntries(Object.entries(own).map(([k, c]) => { const r = runOf(c.lane); return [k, { nonce: c.nonce, run: r?.id, touched: r ? touchedOf(r.data.worktree) : undefined }]; })), ...(led ? { [lk]: { nonce: led.nonce } } : {}) }, { now, fetched: !out.offline });   // listClaims fetched above
    if (rn.ok) {
      if (led && rn.renewed[lk]) led = { ...led, n: rn.renewed[lk], confirmed_ms: now };
      if (led && rn.gone.includes(lk)) {   // an old leader that comes back: its claim is gone, so its MERGE runs stop
        const why = `merge leader taken over on ${new Date(now).toISOString()}`;
        stopMerges(why);
        event('taken', lk, `${led.home}/merge leader: ${why}${lead.fenced.length ? ` - ${lead.fenced.join(' ')} stopped` : ''}`);
        led = null;
      }
      for (const [k, n] of Object.entries(rn.renewed)) if (k !== lk) { own[k] = { ...own[k], n, confirmed_ms: now }; out.renewed++; }
      for (const d of rn.drift) event('drift', d.key, d.why);
      for (const k of rn.gone.filter(x => x !== lk)) {
        const c = own[k], r = runOf(c.lane), why = `claim taken over on ${new Date(now).toISOString()}`;
        if (r) stopForClaim(state, r, why, kill);
        event('taken', k, `${c.home}/${c.lane}: ${why}${r ? ` - ${r.id} stopped` : ''}; it claims again only through a normal dispatch`);
        left[k] = c.nonce; delete own[k]; out.taken.push(k);
      }
      claims = localClaims(f);
    }
  }
  for (const [k, c] of Object.entries(own)) {
    const forS = Math.floor((now - c.confirmed_ms) / 1000), r = runOf(c.lane);
    if (forS <= pol.fence_s || !r) continue;
    const why = `fenced: claim not confirmed for ${forS} s`;
    if (stopForClaim(state, r, why, kill)) { event('fenced', k, `${c.home}/${c.lane}: ${r.id} ${why}`); out.fenced.push(r.id); }
  }
  if (led && now - led.confirmed_ms > pol.fence_s * 1000) {
    const forS = Math.floor((now - led.confirmed_ms) / 1000);
    stopMerges(`fenced: merge leader claim not confirmed for ${forS} s`);
    if (lead.fenced.length) event('fenced', lk, `${led.home}/merge leader: ${lead.fenced.join(' ')} fenced: claim not confirmed for ${forS} s`);
    lead.why = `merge leader claim not confirmed for ${forS} s (fenced)`;
  }
  const seen = observeClaims(claims, readSync(state, 'seen'), { home, now });
  if (!led && mergeq && !out.offline) {
    const c = claimLeader(f, { project, home, seen, now, pol });
    if (c.won) {
      led = { key: lk, project, home, nonce: c.claim.nonce, n: c.n, confirmed_ms: now };
      if (c.took) { lead.took = c.took; event('taken', lk, `${c.took}/merge leader was stale: taken over by ${home}`); }
    } else lead.why = c.why;
  }
  if (led) writeSync(state, 'leader', led); else writeSync(state, 'leader', {});
  if (led && !lead.why) Object.assign(lead, { leader: true, holder: home });
  else if (!led) { const c = localClaims(f)[lk]; lead.holder = c?.home ?? null; lead.why ||= c ? `merge leader is ${c.home}` : 'no merge leader'; }
  out.leader = lead;
  const stale = Object.entries(seen).filter(([k]) => claims[k]?.kind === 'work' && isStale(seen[k], claims[k], now, pol)).map(([k]) => {
    const c = claims[k];
    return { kind: 'stale', id: k, why: `${c.home}/${c.lane} stale: n=${c.n} unchanged ${Math.floor((now - seen[k].first_seen_ms) / 60000)} min on this home's clock - the owner may take it over: norn claim take ${c.home}/${c.lane} --project ${c.project}` };
  });
  out.stale = stale.map(s => s.id);
  // merged into the file as it is now: a dispatch may have claimed meanwhile (its entry stays; a later confirmation wins). claim-orphan: only
  // the entry under the nonce this pass let go leaves - a dispatch's new claim on the same key, written mid-pass, stays (2 Dec: forgotten, never renewed)
  updateSync(state, 'own', cur => Object.fromEntries(Object.entries({ ...cur, ...own }).filter(([k]) => !(k in left && cur[k]?.nonce === left[k]))
    .map(([k]) => [k, cur[k] && own[k] && cur[k].nonce === own[k].nonce && cur[k].confirmed_ms > own[k].confirmed_ms ? cur[k] : (own[k] ?? cur[k])])));
  writeSync(state, 'seen', seen); writeSync(state, 'rows', { events, stale });
  return out;
}

// ---------- lane-collide S1c (SPEC 3.4 every tick, 4A.1, 4A.5): the collisions of this home's open lanes ----------
const HANDLED_MS = 864e5;   // SPEC 4A.5: the "handled by Norn" lines stay for one day
const AUTO_ACTS = ['hold', 'after', 'caveat', 'claim-release'];
const tellBody = (h, o) => `Lane ${o.lane} (${o.run ?? o.state}${o.branch ? `, branch ${o.branch}` : ''}) ${h.grade === 'conflict' ? 'and your branch conflict (git merge-tree)' : 'changes the same files as your run'}: `
  + `${h.files.slice(0, 12).join(', ')}${h.files.length > 12 ? ` (+${h.files.length - 12})` : ''}. Do not move or rewrite them wholesale; merge main into your branch after it lands, before you end DONE. (${h.col}, SloppaChoppa)`;
/**
 * collidePass(state, p, { now, ledger, mergeTree }) -> { rows, handled, wide, told, caveats, released } - judges every open lane of this home
 * against the others (the later side of each pair; merge-tree for the pairs that share changed files) into <state>/collide.json, one case
 * per row; mails the later of two running runs once per pair and grade; corrects the stale records behind the proof of death (a caveat
 * gains the fact, this home's claim of a dead lane is released) and lists the other homes' `**` claims. Never another home's claim, a live
 * successor's run or a lane with uncommitted work.
 */
export function collidePass(state, p, { now = Date.now(), ledger = null, mergeTree } = {}) {
  const P = collidePolicy(p.policy), out = { at: new Date(now).toISOString(), rows: [], handled: [], wide: [], told: [], caveats: [], released: [], demoted: [], closed: [] };
  const save = () => { atomicWrite(collideFile(state), JSON.stringify({ at: out.at, rows: out.rows, handled: out.handled, wide: out.wide, demoted: out.demoted })); return out; };
  if (P.enabled === false) return save();
  const cfg = deliverableConfig(p), repo = cfg.repo || p.root, home = homeOf(state)?.id ?? null;
  const g = gatherIntents({ state, repo, main: cfg.main, remote: cfg.remote, now, recent_days: P.recent_days, home, order: fillOrder(state) });
  const cases = casesOf(state), X = g.intents, pairs = [];
  for (let i = 0; i < X.length; i++) for (let j = i + 1; j < X.length; j++) if (X[i].tip && X[j].tip && X[i].tip !== X[j].tip && X[i].touched.some(f => X[j].touched.includes(f))) pairs.push([X[i].tip, X[j].tip]);
  const conflicts = pairs.length && repo ? laneConflicts(state, repo, pairs, { now, ...(mergeTree ? { mergeTree } : {}) }) : {};
  const ctx = { policy: p.policy?.collide, tracked: g.tracked, rulings: rulingsOf(cases), conflicts, now };
  // S3 demotion (SPEC 4A.6): an automatic class with too many undone among its last actions is back to a card; the day it was first seen is kept
  const was0 = new Map((readCollide(state).demoted || []).map(x => [x.cls, x.since]));
  out.demoted = demotedClasses(Object.values(cases).flatMap(c => actionsOf(c).map(a => ({ ...a, kind: c.data.kind }))), p.policy).map(x => ({ ...x, since: was0.get(x.cls) ?? out.at }));
  const demoted = cls => out.demoted.some(x => x.cls === cls);
  // each pair once, from the later side: first come, and between two running lanes the later start; an unlanded side (DONE work) is
  // always the earlier, though its since (done_utc) may be later than a running run's start
  const done = y => y.state === 'unlanded';
  const later = (x, o) => done(x) !== done(o) ? done(o) : ahead(o, x) || (!ahead(x, o) && (x.since > o.since || (x.since === o.since && x.lane > o.lane)));
  for (const x of X) for (const h of collisions(x, X, ctx)) {
    const o = otherOf(X, h);
    if (!later(x, o) || h.verdict === 'shadow') continue;
    h.col = openCase(state, h, x, o, { door: 'tick', by: 'tick', cases });
    out.rows.push({ col: h.col, kind: h.kind, grade: h.grade ?? null, verdict: h.verdict, lane: x.lane, run: x.run, state: x.state, other: o.lane, other_run: o.run ?? null,
      other_state: o.state, other_dlv: o.dlv ?? null, why: h.why, files: (h.files || []).slice(0, 20), files_n: (h.files || []).length, after: h.after ?? null, land: h.land ?? null, pick: h.pick ?? null });
    // SPEC 4A.1 the worker is told: one mail to the later of two running runs when same-files or conflict first appears
    if (!P.auto.tell_worker || !['same-files', 'conflict'].includes(h.grade) || x.state !== 'running' || o.state !== 'running' || !x.run) continue;
    if (cases[h.col] && actionsOf(cases[h.col]).some(a => a.action === 'told' && a.args?.mail)) continue;
    // a refused send = the run ended between the lane read and the send (mail-ended S1: no run would read it): no told, the next row
    let m;
    try { m = sendMail(state, { by: 'tick', to: x.run, subject: `collision ${h.col}: ${h.grade} with lane ${o.lane}`.slice(0, 120), body: tellBody(h, o) }); }
    catch (e) { if (!(e instanceof RecordError)) throw e; continue; }
    caseAction(state, h.col, 'told', { by: 'tick', auto: true, args: { run: x.run, grade: h.grade, mail: m.id } });
    out.told.push(h.col);
  }
  if (P.auto.stale_fix) {
    // a caveat that names a dead run as running gains the fact (its words stay); an undone correction is not made again
    const hbAge = id => { try { return now - fs.statSync(hbPath(state, id)).mtimeMs; } catch { return null; } };
    for (const s of staleCaveats(loadRoadmap(state).items, { runs: g.runs, hbAge, openDlvRuns: openDlvRuns(g.dlvs), staleMs: STALE_MS }, p.policy?.collide)) {
      const key = `stale/caveat:${s.item}>${s.run}`, was = Object.values(cases).filter(c => c.data.key === key);
      if (was.some(c => actionsOf(c).some(a => a.action === 'caveat' && a.undone))) continue;
      const lane = g.runs[s.run]?.data?.lane ?? s.item, text = s.text + caveatSuffix(s.dead, now);
      const col = was.find(c => c.state === 'open')?.id ?? record(state, { kind: 'collision', ev: 'open', by: 'tick', data: { key, kind: 'stale', grade: 'caveat', verdict: s.verdict, door: 'tick',
        a: { lane, run: s.run }, b: { lane }, item: s.item, files: [], files_n: 0, why: s.why, recommended: s.pick } }).id;
      if (demoted('stale:caveat')) { out.rows.push({ col, kind: 'stale', grade: 'caveat', verdict: s.verdict, lane, run: s.run, state: null, other: lane, other_run: s.run, other_state: null, other_dlv: null,
        why: s.why, files: [], files_n: 0, after: null, land: null, pick: s.pick ?? null }); continue; }   // demoted: a card, no correction
      setCaveat(state, s.item, text, 'tick');
      caseAction(state, col, 'caveat', { by: 'tick', auto: true, args: { item: s.item, run: s.run, before: s.text, after: text }, why: s.why });
      out.caveats.push(col);
    }
  }
  const f = home && ledger ? fedOf(ledger) : null;
  if (f) {
    // this home's own claim with no open work behind it (the proof of death of its lane) is released on the claims branch
    const open = new Set(X.map(x => x.lane)), runsOf = lane => Object.values(g.runs).filter(r => r.kind === 'run' && r.data?.lane === lane).sort((a, b) => idNum(b.id) - idNum(a.id));
    for (const [k, c] of P.auto.stale_fix ? Object.entries(readSync(state, 'own')) : []) {
      const rs = runsOf(c.lane), wt = rs[0]?.data?.worktree, there = !!wt && fs.existsSync(wt);
      if (!rs.length) continue;   // a claim before its first run record: not judged
      const tipAt = Math.max(there ? Number(gitOut(wt, ['log', '-1', '--format=%ct'])) * 1000 || 0 : 0, Date.parse(rs[0].history?.at(-1)?.ts ?? '') || 0) || null;
      // stat-dirty S2: a size-only ` M` (line ends turned back after the commit) is no work at risk; untrimmed, so a first ` M` keeps its blank
      const st = there ? gitOut(wt, ['status', '--porcelain'], { trim: false }) : null;
      const dirty = there ? st == null || dirtyLines(st.split('\n').filter(s => s.trim()), args => gitOut(wt, args)).length > 0 : null;
      if (laneAlive({ live: rs.some(r => LIVE.includes(r.state)), open: open.has(c.lane), dirty, tipAt }, now, p.policy?.collide)) continue;
      let r = null;
      try { r = releaseWork(f, c); } catch { /* offline: the next pass */ }
      if (!(r?.ok || r?.gone)) continue;
      updateSync(state, 'own', cur => Object.fromEntries(Object.entries(cur).filter(([x]) => x !== k)));
      const why = `${c.home}/${c.lane}: this home's claim with no open work behind it (no live run, no open deliverable, a clean worktree, tip unchanged ${P.recent_days} days)`;
      const col = record(state, { kind: 'collision', ev: 'open', by: 'tick', data: { key: `stale/claim:${k}`, kind: 'stale', grade: 'claim', verdict: P.kinds.stale, door: 'tick', a: { lane: c.lane }, b: { lane: c.lane }, files: [], files_n: 0, why } }).id;
      caseAction(state, col, 'claim-release', { by: 'tick', auto: true, args: { key: k, claim: c }, why });
      out.released.push(k);
    }
    // another home's claim is never touched (its stale clock and `norn claim take` are the owner's); a `**` claim is listed
    const claims = localClaims(f);
    out.wide = Object.entries(claims).filter(([, c]) => c?.kind === 'work' && c.home !== home && wholeRepo(c)).map(([key, c]) => ({ key, home: c.home, lane: c.lane, why: `${c.home}/${c.lane} claims the whole repo (no Scope: line)` }));
  }
  for (const c of Object.values(casesOf(state))) for (const a of actionsOf(c)) if (a.auto && !a.undone && AUTO_ACTS.includes(a.action) && now - Date.parse(a.at) < HANDLED_MS)
    out.handled.push({ col: c.id, kind: c.data.kind, grade: c.data.grade ?? null, action: a.action, at: a.at, lane: c.data.b?.lane ?? null, why: c.data.why, undo: a.action === 'caveat' });
  out.closed = outcomePass(state, p, { now, lanes: new Set(X.map(x => x.lane)) });
  return save();
}

// ---------- lane-collide S3 (SPEC 4A.6): the outcome loop ----------
const HOLD_ACTS = ['hold', 'after', 'wait'];
const msOf = t => Date.parse(t ?? '');
const startOf = r => msOf(r.history?.find(h => h.ev === 'start')?.ts ?? r.created);
const endedAt = r => (LIVE.includes(r.state) ? Infinity : msOf(r.history?.at(-1)?.ts));
const mergedEv = x => { const h = [...(x.history || [])].reverse().find(e => ['merged', 'done', 'create'].includes(e.ev)); return h?.ev === 'merged' ? h : null; };
const tipOf = x => mergedEv(x)?.data?.tip ?? x.history?.filter(e => e.data?.tip).at(-1)?.data.tip ?? x.data?.tip ?? null;
/** one side of a case: { lane, runs, dlv (the lane's newest deliverable of the case), settled, how: merged | archived | ended, merged_at, tip }.
 *  Settled only with no live run, no unmerged deliverable and no open work the judge still sees (lanes: gatherIntents' lanes) - an archived
 *  lane record never settles a live side (a lane name used again after its archive kept closing and reopening the case every tick) */
function sideOf(lane, opened, { runs, dlvs, items, state, lanes }) {
  const rs = runs.filter(r => r.data?.lane === lane), ds = dlvs.filter(x => x.data?.lane === lane && ((['open', 'parked'].includes(x.state) && !mergedEv(x)) || msOf(x.updated) >= opened));
  const live = rs.some(r => LIVE.includes(r.state)), open = ds.some(x => ['open', 'parked'].includes(x.state) && !mergedEv(x)), archived = items[laneId(lane, state)]?.state === 'archived';
  const m = ds.filter(mergedEv).sort((x, y) => msOf(mergedEv(x).data?.merged_at ?? mergedEv(x).ts) - msOf(mergedEv(y).data?.merged_at ?? mergedEv(y).ts)).at(-1), dlv = m ?? ds.at(-1) ?? null;
  return { lane, runs: rs, dlv, settled: !live && !open && !lanes?.has(lane), how: m ? 'merged' : archived ? 'archived' : 'ended', merged_at: m ? msOf(mergedEv(m).data?.merged_at ?? mergedEv(m).ts) : null, tip: dlv ? tipOf(dlv) : null };
}
/**
 * outcomePass(state, p, { now, usage }) -> [COL ids closed] - each open case whose two sides have merged, ended or been archived (closeCause) gets
 * its outcome (SPEC 4A.6): held_min, merge (the later side's landing path), resolve runs / tokens / minutes, the files the two sides both changed
 * against main as it was at the opening, the port commits on them, the duplicate run time of the side that did not merge, the scope guard's
 * refusals of a dropped file after a narrow, and real. usage: runsTotal's options (the transcript cache); lanes: the lanes with open work (a
 * side among them is not settled). Written once: the case closes.
 */
export function outcomePass(state, p, { now = Date.now(), usage = {}, lanes = null } = {}) {
  const open = Object.values(casesOf(state)).filter(c => c.state === 'open');
  if (!open.length) return [];
  const cfg = deliverableConfig(p), repo = cfg.repo || p.root, ref = repo && fs.existsSync(repo) ? mainRef(repo, { main: cfg.main, remote: cfg.remote }) : null;
  const all = loadState(state).items, runs = Object.values(fold(readEvents(recordsFile(state, 'run'))).items).filter(r => r.kind === 'run');
  const dlvs = Object.values(fold(readEvents(recordsFile(state, 'deliverable'))).items).filter(x => x.kind === 'deliverable'), F = { runs, dlvs, items: all, state, lanes }, out = [];
  const sessions = homeSessions(state), total = rs => runsTotal(rs, { now, sessions, ...usage }), byId = new Map(runs.map(r => [r.id, r]));
  for (const c of open) {
    const d = c.data || {}, opened = msOf(c.history[0].ts), stale = d.kind === 'stale';
    const a = stale ? null : sideOf(d.a?.lane, opened, F), b = stale ? null : sideOf(d.b?.lane, opened, F), cause = closeCause(c, { a, b }, now);
    if (!cause) continue;
    const acts = actionsOf(c).filter(x => !x.undone), o = { cause, closed_at: new Date(now).toISOString(), held_min: null, merge: 'none', resolve_runs: 0, resolve_tokens: 0, resolve_min: 0,
      shared_files_at_merge: [], port_commits: 0, duplicate_min: 0, duplicate_tokens: 0, scope_refusals: 0, real: 'unruled', absorbed: null };
    if (!stale) {
      const h = acts.find(x => HOLD_ACTS.includes(x.action)), t0 = h ? msOf(h.at) : null;
      if (h) { const s = b.runs.map(startOf).filter(t => t >= t0).sort((x, y) => x - y)[0]; o.held_min = Math.round((((s ?? now) - t0) / 60000) * 10) / 10; }
      const la = landOutcome(state, a.dlv?.id), lb = landOutcome(state, b.dlv?.id);
      o.merge = (a.merged_at != null && b.merged_at != null && a.merged_at > b.merged_at ? la : lb).merge;   // the later side; both merged: the one that landed last met the other's work
      const resolve = [...new Set([...la.queued, ...lb.queued].map(id => byId.get(id)).filter(Boolean).concat([...a.runs, ...b.runs].filter(r => roleOf(r.data) === 'landing' && startOf(r) >= opened)))];
      const R = total(resolve); o.resolve_runs = R.runs; o.resolve_tokens = R.tokens; o.resolve_min = R.min;
      const base = ref ? firstParentBefore(repo, ref.sha, opened) : null, A = ref ? ownWork(repo, a.tip, base) : { files: [] }, B = ref ? ownWork(repo, b.tip, base) : { files: [], ports: [] };
      o.shared_files_at_merge = A.files.filter(f => B.files.includes(f)).sort();
      const meet = new Set([...o.shared_files_at_merge, ...(d.files || [])]);
      const portsOf = W => (W.ports || []).filter(x => x.files.some(f => meet.has(f))).length;
      o.port_commits = portsOf(B);
      const fold0 = acts.find(x => x.action === 'fold')?.args?.lane, dup = fold0 ? [a, b].find(s => s.lane === fold0) : a.how === 'merged' && b.how !== 'merged' ? b : b.how === 'merged' && a.how !== 'merged' ? a : null;
      if (dup) { const D = total(dup.runs.filter(r => endedAt(r) >= opened)); o.duplicate_min = D.min; o.duplicate_tokens = D.tokens; }
      const nw = acts.find(x => x.action === 'narrow'), dropped = nw?.args?.dropped || [];
      if (nw && dropped.length) o.scope_refusals = refusals(state, { since: msOf(nw.at) }).filter(r => r.lane === b.lane && dropped.some(f => String(r.target ?? '').includes(f))).length;
      o.absorbed = absorbedOf({ a, b, merge: o.merge, resolve_runs: o.resolve_runs, ports: { [a.lane]: portsOf(A), [b.lane]: o.port_commits }, folded: fold0 ?? null });   // work-order W7
      o.real = realOf(c, { shared_files_at_merge: o.shared_files_at_merge, base_first: d.kind === 'order' && a.merged_at != null && (b.merged_at == null || a.merged_at < b.merged_at) });
    } else o.real = realOf(c, {});
    record(state, { kind: 'collision', ev: 'outcome', id: c.id, by: 'tick', data: o });
    out.push(c.id);
  }
  return out;
}

// GAP-1 (holds.mjs): the hold episode of ALL queued work, from the dry fill walk after the fill (the PAUSED exit too); never fails the tick
function holdStep(state, tag) { try { trackHold(state, readiness(state)); } catch (e) { tickLog(state, `${tag}: hold: ${e.message}`); } }
// tick-speed S1: the fill does not wait behind the upkeep. It runs under each project's own queue lock (fill.mjs fillQueue: a busy filler
// gets a flag and walks again, so no wakeup is lost), never under the tick lock: a tick fills first, then takes the tick lock for the
// upkeep - an exit tick that meets a long tick's lock has already started the run into the slot its run freed. The walk keeps every
// rule (caps, claims, holds, priority, collisions): it is the same walk the supervisor's end-of-run fill and `norn fill` run unlocked.
function fillStep(state, tag) {
  try { for (const f of fillAll(state)) tickLog(state, `${tag}: ${fillWords(f, path.basename(state))}`); } catch (e) { tickLog(state, `${tag}: fill: ${e.message}`); }
  holdStep(state, tag);   // GAP-1: after the fill, so the hold row reads the queue it left
}
function tickPass(o, g = {}) {
  const p = o.project, state = p.state, staleMs = o.staleMs ?? STALE_MS, ph = g.ph ?? phaseClock();
  const paused = pauseFiles(state);
  const tag = `tick ${p.name}${o.reason ? ' (' + o.reason + ')' : ''}`;
  try { for (const x of mendLogs(state)) { tickLog(state, `${tag}: ${x.file} ended in half a line (a full disk or a power cut): ${x.cut} bytes cut off, kept in ${x.file}.torn`); (g.mended ??= []).push(x); } }
  catch (e) { tickLog(state, `${tag}: record logs: ${e.message}`); }
  // RM-37: Pause everything exits before the sweep, the status and the check-in; Pause check-ins runs all of it but the check-in (below)
  { const pz = readPause(paused); if (stopsTick(pz)) { notePaused(state); holdStep(state, tag); return { code: 0, msg: `${tag}: PAUSED (${pz.label}) - exit before status or check-in` }; } }
  fs.mkdirSync(state, { recursive: true });
  ph.lap('pause');
  // rate-override S1: an ended rate hold lift (STATUS already ignores it) leaves the machine's folder; before the fill, as the pause exit
  try { const l = dropEnded(state, o.now ? o.now().getTime() : Date.now()); if (l) tickLog(state, `${tag}: rate hold lift${l.by ? ` by ${l.by} until ${l.until}` : ' (no until)'} ended - ${l.file} deleted`); } catch (e) { tickLog(state, `${tag}: rate lift: ${e.message}`); }
  if (!o.dry) try { const w = tickGrowth(p, state, o.now ? { now: o.now().getTime() } : {}); if (w) tickLog(state, `${tag}: ${w}`); } catch (e) { tickLog(state, `${tag}: growth: ${e.message}`); }   // before the fill, which holds new code over the limit
  ph.lap('growth');
  fillStep(state, tag);   // tick-speed S1: before the tick lock (a due not_before or a freed slot, META-GT12)
  ph.lap('fill');
  // controller-window H4: a due reminder of the chat gets its one fire event (chatevents.mjs fireDue) - the chat's wake reads it from the
  // log; before the tick lock, so a tick that meets a long one's lock still keeps the time (open -> fired: twice is refused, not repeated)
  if (o.remind !== false) try { for (const id of fireDue(state, o.now ? { now: o.now().getTime() } : {})) tickLog(state, `${tag}: reminder ${id} due - the chat is woken`); } catch (e) { tickLog(state, `${tag}: reminders: ${e.message}`); }
  ph.lap('remind');
  const lockF = path.join(state, 'tick.lock');
  const held = takeLock(lockF, lockRecord({ reason: o.reason || '-' }), m => tickLog(state, `${tag}: ${m}`));
  ph.lap('lock');
  if (held) return { code: 0, msg: `${tag}: ${held}` };
  g.upkeep = true;   // a pass that held the lock (not paused, not locked out): tick() runs its upkeep after the lock is let go
  if (o.reason === 'schedule') noteScheduled(state);   // before a running check-in ends this pass: it is a tick that came all the same
  try {
    // META-CATCH S1: dead runs by code, no model - recorded lost at once (machine boot after the start / supervisor gone / never
    // started), then the HANDOFF auto-resume policy relaunches them (relaunch.mjs relaunchLost); before the orphan stop, so their helpers go too
    try {
      sweepLost(state, { staleMs, by: 'status' });
      const rl = relaunchLost(state, o.now ? { now: o.now().getTime() } : {});
      for (const x of rl) tickLog(state, `${tag}: lost ${x.id} (${x.cause}) -> ${x.next ? 'relaunched ' + x.next : 'not relaunched: ' + x.refused}`);
      g.lost = lostNotice(rl, p.name);
      for (const id of endLost(state, o.now ? { now: o.now().getTime() } : {})) tickLog(state, `${tag}: lost ${id}: supervisor and executor gone -> ended (crash)`);   // after the relaunch: it judges first
    } catch (e) { tickLog(state, `${tag}: dead runs: ${e.message}`); }
    ph.lap('lost');
    stopOrphans(state);   // helpers of a lost / ended parent (metadelegate sec. 2)
    ph.lap('orphans');
    const job = maintenance(o, ph, tag);
    job('derelicts', { label: 'derelict sweep', onDry: o.listProcs, run: () => tickDerelicts(state, {
      list: o.listProcs, loops: withDefaults({ policy: p.policy || {} }).policy.wake.stop_loops,
      ...(o.killProc ? { kill: o.killProc } : {}), ...(o.now ? { now: o.now().getTime() } : {}) }) });
    // META-GUARD R1: the usage watch before the status - a new GRD alarm is in this tick's digest and wakes the check-in (gate probe); never fails the tick
    try { const w = guardWatch(state, p, { projectsDir: o.machine?.claude?.projects_dir }); g.raised = w.raised; g.push = guardPolicy(p.policy).push; } catch (e) { tickLog(state, `${tag}: guard: ${e.message}`); }
    ph.lap('guard');
    // RM-46 S2b: renew, fence, release, observe the work claims before the fill (which claims with the claims just fetched)
    let leader = null;   // S6a: a synced home's merge leader state (null = not synced: the merge queue runs as on one home)
    try {
      const c = claimsPass(state, { ledger: o.ledger, policy: p.policy, mergeq: mergeqOn(p), ...(o.now ? { now: o.now().getTime() } : {}) });
      if (c && (c.fenced.length || c.taken.length || c.released.length || c.allows.length)) tickLog(state, `${tag}: claims: fenced ${c.fenced.join(' ') || '-'}; taken over ${c.taken.join(' ') || '-'}; released ${c.released.join(' ') || '-'}; allows ended ${c.allows.join(' ') || '-'}`);
      if (c?.leader) { leader = c.leader; if (c.leader.took || c.leader.fenced.length) tickLog(state, `${tag}: merge leader: ${c.leader.took ? `took over from stale ${c.leader.took}` : ''}${c.leader.fenced.length ? ` MERGE ${c.leader.fenced.join(' ')} stopped` : ''}`); }
    } catch (e) { tickLog(state, `${tag}: claims: ${e.message}`); leader = homeOf(state) ? { leader: false, why: `claims: ${e.message}` } : null; }
    ph.lap('claims');
    // META-GTP-MERGEQ piece 5: the merge queue right after the fill - a detached `norn mergeq --run` (code only; a dry tick only with o.spawnMergeq)
    if (o.mergeq !== false && (!o.dry || o.spawnMergeq)) { const m = tickMergeq(p, state, { metaCmd: META_CMD, spawnFn: o.spawnMergeq, leader }); if (m) tickLog(state, `${tag}: ${m}`); }
    // RM-46 S6a: a home that is not the merge leader only opens PRs - its DONE pushed lane branches through openPrs (the slop door applies)
    ph.lap('mergeq');
    if (!ph.skip('prs') && leader && !leader.leader && !o.dry && mergeqOn(p)) try { for (const x of followerPrs(p, state, { gh: o.gh })) tickLog(state, `${tag}: ${x.lane}: ${x.status === 'refused' ? `NOT OPENED ${x.branch}: ${x.why}` : `PR ${x.url} (${x.status})`}`); } catch (e) { tickLog(state, `${tag}: PRs: ${e.message}`); }
    ph.lap('prs');
    startMaintenance(o, job);
    const running = liveIn(state, { staleMs }).find(r => r.data.kind === 'checkin');
    if (running) return { code: 0, msg: `${tag}: check-in ${running.id} running - exit` };
    const B = projectBudget(p, o.budget || {}), machine = o.machine || {}, cp = checkinPolicy(p.policy), nowMs = o.now ? o.now().getTime() : Date.now();
    // META-CHECKIN-DIET R1: routine ends (policy.checkin.routine) are handled here by code, each a launcher review record - no model
    try { for (const x of handleRoutineEnds(state, p, { pushed: o.pushed })) tickLog(state, `${tag}: routine ${x.kind} ${x.id}: ${x.ok ? x.note : 'left for the check-in - ' + x.note}`); }
    catch (e) { tickLog(state, `${tag}: routine ends failed: ${e.message}`); }
    ph.lap('routine');
    // GAP-12: the overlap check of the running lanes (fetch origin / gh at most every 10 min; overlap.mjs) before the digest reads it
    job('overlap', { run: () => { projectOverlap(p); } });
    // DLV-MERGED-TRUTH: each recorded PR asked on GitHub, every merge latched, the 'cannot tell' rulings asked / applied - before the
    // stale questions and the digest read the deliverables (never fails the tick; the first tick after a deploy re-judges them all)
    if (!o.dry) try { const got = latchMerged(state, { project: p, gh: o.gh || makeGh() }); for (const c of got) tickLog(state, `${tag}: ${c.dlv} ${c.ev} - ${c.why}`); g.merged = mergeNotices(state, got, { now: nowMs }); } catch (e) { tickLog(state, `${tag}: merge latch: ${e.message}`); }
    ph.lap('latch');
    // controller-window H2: a landing on a project with deploy.when = landing starts its deploy step - main's tip as last fetched, once per
    // commit, a detached `norn deploy --exec` (deploy.mjs; a dry tick only with o.spawnDeploy; never fails the tick)
    job('deploy', { onDry: o.spawnDeploy, run: () => tickDeploy(p, state, { metaCmd: META_CMD, spawnFn: o.spawnDeploy }) });
    // a merge / batch / park question whose deliverable landed meanwhile is stale: withdrawn before the digest (never fails the tick)
    if (!o.dry) try { for (const c of closeLandedQuestions(state, { project: p })) tickLog(state, `${tag}: question ${c.q} withdrawn - ${c.why}`); } catch (e) { tickLog(state, `${tag}: stale questions: ${e.message}`); }
    ph.lap('questions');
    // RM-b-69 S2: a deliverable's PR closed without a merge, or open past policy.pr.stuck_h, asks the owner ONCE: reopen, park or drop (never fails the tick)
    if (!ph.skip('prq') && !o.dry) try { for (const x of askPrQuestions(state, { project: p })) tickLog(state, `${tag}: ${x.dlv} ${x.q ? `asked ${x.q}` : 'not asked'} - ${x.why}`); } catch (e) { tickLog(state, `${tag}: PR questions: ${e.message}`); }
    ph.lap('prq');
    // pr-ask S4 (DEC-a-706): an open, ready PR of an open deliverable with no GitHub auto-merge yet gets it (a draft marked ready, PRs opened
    // before this stage); a refusal is kept and asked again on a new head, once the PR can merge now, or an hour later (mergeland.mjs autoMergeOpen; never fails the tick);
    // hand-landing H1b: the controller's verdict (a refused tip; no accept under merge.review = controller) takes it back and keeps it off
    if (!ph.skip('automerge') && !o.dry) try { for (const x of autoMergeOpen(state, { project: p, gh: o.gh || makeGh() })) tickLog(state, `${tag}: ${x.dlv} ${x.url}: auto-merge ${x.auto === 'on' ? 'on' : x.auto === 'held' ? `taken back - ${x.why}` : `refused - ${x.why}`}`); } catch (e) { tickLog(state, `${tag}: auto-merge: ${e.message}`); }
    ph.lap('automerge');
    // lane-outputs items 7, 9, 10a: the asks of a run no supervisor ended (lost, killed) reach the Inbox; an answered ruling is written
    // into the stage brief that needs it (runasks.mjs; never fails the tick)
    if (!o.dry) try { for (const x of sweepAsks(state, { views: p.views || {}, ...(o.now ? { now: o.now().getTime() } : {}) })) tickLog(state, `${tag}: ${x.run} asks the owner: ${x.posted.map(q => q.id ?? `(refused) ${q.title}`).join(', ')}`); for (const x of applyRulings(state)) tickLog(state, `${tag}: ruling ${x.q} written into ${x.brief}`); } catch (e) { tickLog(state, `${tag}: owner asks: ${e.message}`); }
    ph.lap('asks');
    // item 9 (MAIL-20, lanepaths.mjs tickPaths): finished work reaches a PR by code - unpushed commits pushed, the MERGE stage queued (P1;
    // P0 while a collision holds a queued run on the lane: lane-collide S1b, waitedMergeCli)
    if (!ph.skip('paths') && (!o.dry || o.lanes)) try { for (const x of tickPaths(state, { project: p, dry: !!o.dry, stop: ph.past('paths'), cli: waitedMergeCli(state, o.cli || metaCli(META_CMD)), ...(o.now ? { now: o.now().getTime() } : {}) })) tickLog(state, `${tag}: path to main ${x.id}: ${x.act} - ${x.note}`); } catch (e) { tickLog(state, `${tag}: path to main: ${e.message}`); }
    ph.lap('paths');
    // UI redesign 2026-11-20 (proposals.mjs tickProposals): a finished plan goes ahead inside its lane - the next open stage of an active,
    // idle lane queued by code, no owner card (a parked lane waits); never fails the tick
    if (!ph.skip('plans') && !o.dry) try { const st = loadState(state); for (const x of tickProposals(state, st.items, loadRoadmap(state), { cli: o.cli || metaCli(META_CMD), loc: [...(p.file ? ['--project', p.file] : []), '--state', state, '--as', 'launcher'] })) tickLog(state, `${tag}: plan of ${x.run} ${x.stage} on ${x.lane}: ${x.act} - ${x.note}`); } catch (e) { tickLog(state, `${tag}: plan stages: ${e.message}`); }
    ph.lap('plans');
    // the generated views are rendered by every pass that comes this far, as STATUS.md is: their words follow the day and this engine's rules too, not the records alone.
    // DIRECTIVES.md, six days old, called 145 orders active where STATUS.md said 115 (23 December 2026). The same text is not written again, and a
    // hand-edited file stays (the Inbox tells of it)
    const view = write => { try { write(); } catch (e) { tickLog(state, `${tag}: views: ${e.message}`); } };
    // tick-limit S2: the roadmap tree once per tick (buildTree asks git): the lanes walk's stages left and the stuck sweep's items. null = no
    // roadmap item; an Error = it did not build (the stuck sweep logs it). ROADMAP.md is written from it at once, before a run that ends meanwhile
    // writes a newer one
    let tree;
    const treeOf = () => {
      if (tree !== undefined) return tree;
      try { tree = Object.keys(loadRoadmap(state).items).length ? buildTree({ stateDir: state, project: p }) : null; } catch (e) { return tree = e; }
      if (tree) view(() => writeRoadmapView(state, tree, roadmapViewPath(state, p)));
      return tree;
    };
    // lane norn-lifecycle item 5 (lifecycle.mjs): no lane sits - the orphan / stopped-and-landed / done-merged-and-old lanes archived by code
    // before the digest (which then lists the idle and stopped ones for the check-in); never fails the tick. tick-limit S2: the roadmap's
    // stages left go in (a tree that did not build: null, the probe of every quiet lane), so its probe skips a lane whose archive day is ahead
    // - with none due tickLanes once left the roadmap unread and probed every quiet landed lane (M1: 129 lanes, not 5)
    if (!ph.skip('lanes') && (!o.dry || o.lanes)) try { const tr = treeOf(); for (const x of tickLanes(state, { project: p, stop: ph.past('lanes'), roadmap: tr instanceof Error ? null : roadmapLeft(tr ? itemsOf(tr) : [], homeOf(state)?.id ?? null), ...(o.now ? { now: o.now().getTime() } : {}) })) tickLog(state, x.act ? `${tag}: reopened ${x.id} - ${x.why}` : x.refused ? `${tag}: ${x.id} (${x.rule}) not archived: ${x.refused}` : `${tag}: archived ${x.id} (${x.rule}) - ${x.why}`); } catch (e) { tickLog(state, `${tag}: lanes: ${e.message}`); }
    ph.lap('lanes');
    // lane-collide S1c: this home's collisions into collide.json (the digest reads it), the told mails, the stale corrections - after the
    // merge latch and the lane archive (a merged or archived lane is no open work), before the digest; never fails the tick
    if (!ph.skip('collide') && o.collide !== false && (!o.dry || o.collide)) try { const c = collidePass(state, p, { ledger: o.ledger, ...(o.now ? { now: o.now().getTime() } : {}) });
      for (const l of [...c.told.map(id => `${id}: the later run told`), ...c.caveats.map(id => `${id}: a stale caveat gained the fact`), ...c.released.map(k => `claim ${k} released (no open work)`), ...c.closed.map(id => `${id}: closed with its outcome`)]) tickLog(state, `${tag}: collide ${l}`); }
    catch (e) { tickLog(state, `${tag}: collide: ${e.message}`); }
    ph.lap('collide');
    // lane-collide S2b: a fold that waited for a live run is applied once that run ended; never fails the tick
    if (!ph.skip('fold') && !o.dry) try { for (const x of foldPass(state, { project: p })) tickLog(state, x.refused ? `${tag}: collide ${x.col}: the pending fold is refused: ${x.refused}` : `${tag}: collide ${x.col}: lane ${x.lane} folded into lane ${x.into}${x.links_refused ? `; not linked to lane ${x.into}: ${x.links_refused.join('; ')}` : ''}`); }
    catch (e) { tickLog(state, `${tag}: collide fold: ${e.message}`); }
    ph.lap('fold');
    // tick-speed S1: the fill again after the upkeep that frees or queues work (lost runs swept, claims released, merges latched, MERGE and
    // plan stages queued, folds applied), so that work starts in this tick, not the next; before the status, so the digest carries the hold row
    fillStep(state, tag);
    ph.lap('refill');
    // META-CATCH S1: the stuck sweep (stuck.mjs) - the flags into stuck.json (the gate fact, the run refusal); one notice per new flag
    let road = null;   // lane-words S1: the derived items, also STATUS's lane lines (null when the tree did not build: no lane reads finished)
    try { const tr = treeOf(); if (tr instanceof Error) throw tr; road = tr ? itemsOf(tr) : []; const sw = stuckSweep(state, road, { project: p.name }); if (sw.notices.length) g.stuck = sw.notices; }
    catch (e) { tickLog(state, `${tag}: stuck sweep failed: ${e.message}`); }
    ph.lap('stuck');
    const start = new Date().toISOString(), resume = tryDigest(state, p);
    // a state folder that refuses writes for minutes (a backup, a virus scan, a full disk) ended the tick here three times in December 2026: its lock
    // stayed behind and the projects after it were not looked at. It is said, and the next tick writes it
    let s = null;
    try { s = writeStatus({ state, project: p.name, policy: p.policy, providers: providersOf(p), budget: B, projectsDir: machine.claude?.projects_dir, usageJson: machine.usage || {},
      cacheFile: path.join(state, 'usage-cache.json'), paused, staleMs, ci: p.ci, digest: resume, roadmap: road }); } catch (e) { tickLog(state, `${tag}: status: ${e.message}`); }
    ph.lap('status');
    // usage-context S6: the controller file every full pass, paused or gated too (a controller reads the state, not the check-in); o.boot = the
    // renderer `norn tick` passes in (writeController); never fails the tick
    if (o.boot) try { writeController(state, p, o.boot, { resume }); } catch (e) { tickLog(state, `${tag}: controller file: ${e.message}`); }
    ph.lap('controller');
    view(() => refreshViews(state, p.views || {}));
    ph.lap('views');
    if (!s) return { code: 1, msg: `${tag}: the status was not written (tick.log says why) - no check-in: it would read the old one` };
    { const pz = readPause(paused); if (stopsCheckins(pz)) { notePaused(state); tickLog(state, `${tag}: ${pz.label} - no check-in`); return { code: 0, msg: `${tag}: ${s.line}; PAUSED (${pz.label}) - no check-in` }; } }
    // META-CHECKIN-GATE: wake the LLM only on a material change since the last real check-in (or past checkin_max_quiet_min)
    const live = { band: Number.isFinite(s.weekly) ? Math.floor(s.weekly / 5) : null, rate_ok: s.rateOk, rate_band: rateBand(s.rate, B.usage_rate_cap_pct_per_h),
      quiet: fs.existsSync(quietFlag(p)) };
    const gate = checkinGate({ state, budget: B, policy: p.policy, live, probes: gateProbes(p, machine), levelOf: lane => laneLevel(cp, lane), ...(o.now ? { now: o.now() } : {}) });
    // the time the page names is one that is kept: only a tick asks the gate, so a wait is found over at the first tick after its end, and a tick works
    // a minute or two before it asks. The end alone was "due since" for the last quarter of an hour of every quiet window.
    // No scheduled ticks come (none is installed): no time
    const every = machine.scheduler?.interval_min, comes = ticksCome(readGate(state), every), by = end => (comes && end ? new Date(Date.parse(end) + (every + 1) * 60000).toISOString() : null);
    if (!gate.run) {
      noteSkip(state, gate.why, by(gate.due));
      tickLog(state, `${tag}: skip: ${gate.why}`);
      return { code: 0, msg: `${tag}: ${s.line}; skip: ${gate.why}` };
    }
    // META-CHECKIN-DIET R1 debounce: ends within policy.checkin.debounce_min wake ONE tick, at the oldest new end + the window
    const db = debounceOf(gate, { runEvs: readEvents(recordsFile(state, 'run')), minutes: Number(cp.debounce_min), now: nowMs });
    if (db) {
      const why = `debounce: ${db.ends} end(s), one check-in at ${db.until}`, g = readGate(state);
      if (!(g?.debounce_at && Date.parse(g.debounce_at) >= Date.parse(db.until) && Date.parse(g.debounce_at) > nowMs)) {
        noteDebounce(state, db.until);
        const args = [META_CMD, 'tick', '--reason', 'debounce', '--at', db.until, ...(p.file ? ['--project', p.file] : []), '--state', state];
        try { (o.spawnTick || (a => spawn(process.execPath, a, { detached: true, stdio: 'ignore', windowsHide: true }).unref()))(args); } catch (e) { tickLog(state, `${tag}: debounce tick failed: ${e.message}`); }
      }
      noteSkip(state, why, by(db.until)); tickLog(state, `${tag}: skip: ${why}`);
      return { code: 0, msg: `${tag}: ${s.line}; skip: ${why}` };
    }
    // CHECKIN-V2 piece 2 (GT-3 ruling): a MINOR wake runs the reduced prompt on checkin_minor_model / _effort ('' = the full tick)
    const minorModel = B.checkin_minor_model ?? MACHINE_DEFAULTS.checkin_minor_model, minor = gate.cls === 'minor' && !!minorModel;
    const ck = renderCheckin(p, { budgetFile: o.budgetFile, budget: B, statusFile: s.out, template: minor ? CHECKIN_MINOR_PROMPT : CHECKIN_PROMPT, wake: gate.why + stuckWake(state, gate.why),
      cv: checkinCv(p, { budget: B, projectsDir: machine.claude?.projects_dir }) });
    if (stopsCheckins(readPause(paused))) { notePaused(state); return { code: 0, msg: `${tag}: PAUSED - exit` }; }
    // RM-b-106 S6: the walk of Settings › Controller executors; its gates pass a member over (no member left: a skip, as the gates' was)
    const w = checkinWalk({ B, machine, p, minor, dry: o.dry, state, fakeMs: o.fakeMs });
    if (w.error) return { code: 2, msg: `${tag}: ${w.error}` };
    if (w.skip) { noteSkip(state, w.skip); tickLog(state, `${tag}: skip: ${w.skip}`); return { code: 0, msg: `${tag}: ${s.line}; skip: ${w.skip}` }; }
    const { seat, left, passed } = w, { executor, model, effort } = seat;
    const r = startRun({
      state, locksDir: path.join(path.dirname(path.resolve(state)), 'locks'), ...seat, kind: 'checkin', lock: false, lane: 'checkin', project: p.name, tickClass: minor ? 'minor' : 'major',
      brief: ck, worktree: p.checkin?.cwd || p.root, addDirs: p.checkin?.add_dirs || [], ...(left.length ? { seats_left: left } : {}),
      promptText: `Read ${fwd(ck)} and do exactly that. BUDGET file for this check-in: ${fwd(o.budgetFile || '(none)')}`,
      ...(memoryOf(p.policy, 'checkin') === 'off' ? { memory: 'off' } : {}),
      profile: profileOf(p.policy, 'checkin'),   // META-STANDING-CONTEXT R1: policy.launch.roles.checkin (full = today's launch)
      policy: { auto_resume_handoff: false, trigger_on_exit: false }, tick: null, budget: B, paused, ...(o.ledger ? { git_ledger: o.ledger } : {}), projectsDir: machine.claude?.projects_dir,
      ...(o.hbMs ? { hbMs: o.hbMs } : {}), staleMs,
    });
    noteCheckin(state, { run: r.run, start: fold(readEvents(recordsFile(state, 'run'))).items[r.run]?.created || start, live, budget: B, forced: !!gate.forced, quiet_n: gate.quiet_n ?? 0, mail: gate.mail, due: by(gate.due) });
    const msg = `check-in ${r.run} ${executor} ${model} ${effort} supervisor pid ${r.pid} (gate: ${gate.cls ? gate.cls + ' ' : ''}${gate.why})${passed.length ? ` (passed over ${passed.map(x => `${x.name}: ${x.why}`).join('; ')})` : ''}`;
    tickLog(state, `${tag}: ${msg}`);
    return { code: 0, msg: `${tag}: ${s.line}; ${msg}` };
  } finally { try { fs.unlinkSync(lockF); } catch { /* already removed: nothing left to unlock, the next tick takes it */ } }
}
