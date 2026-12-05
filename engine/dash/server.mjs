// Engine dashboard server (META-GENERAL-DESIGN 6, 7, 12-S6). Port of meta/dash/server.mjs onto the engine: every tab is served
// from records / runs / transcripts of the selected project (project switcher; "all" sums the overview), every button goes
// through the records lib (D2), Settings are split machine budget vs project policy (D11). No folder discovery, no Markdown
// question parser, no process probe. Node built-ins only; 127.0.0.1 only. UI = index.html + ui.mjs (S7).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { resultPath } from '../lib/result.mjs';
import { spawn, execFile } from 'node:child_process';
import { createFeeds, decodeCursor } from './feed.mjs';
import { briefItems, namedDone } from './activity.mjs';
import { createStreams } from './stream.mjs';
import { createStore, digestOf, memo } from '../lib/livestate.mjs';
import { createChat, readThread, threadFlushed, threadState, chatCost, chatPick, chatCommands, NORN_COMMANDS, CONTEXT_DEFAULT } from '../lib/chat.mjs';
import { ActError, showRoots, insideRoots, outboxDir, threadFile } from '../lib/chatact.mjs';
import { genWhyNot } from '../lib/setup.mjs';
import { profileChoices, profileChanges, profileBudget, getProfile, loadProfiles, COSTS } from '../lib/profiles.mjs';
import { billingOf, spendDay, spendBreakdown, usdCap, billingChoices } from '../lib/billing.mjs';
import { floorOf } from '../lib/floor.mjs';
import { settingsView, applySettings, generatedLines, rewriteMarked, withDefaults, merged, split, SECTIONS, writeBudgetAsync, atomicWriteAsync as atomicA, onlyChanged, floorChanges, checkinBelowFloor, retiredExecutors, capOfExecutor, getPath, REQUIRED_CAPS, WORK_CLASSES } from '../lib/policy.mjs';
import { classOfRun } from '../lib/workclass.mjs';
import { recordAsync, loadState, loadStateAsync, recordsFile, readEvents, RecordError, KINDS, writeOrigin, homeOf as homeIdOf, laneId, laneNameIn, laneIdIn, homeOfId, copyItems, copyItemsAsync, HOME_RE, crewFile, RUN_ID_RE, holdOnLane, holdWho } from '../lib/records.mjs';
import { NID } from '../lib/nid.mjs';
import { remoteOf, classify, cookieOf, setCookie, createPairing, devicesFile, POSTS_PER_MIN, findTailscale, tailscaleA } from '../lib/remote.mjs';
import { reachOf, statusOf, serveOf } from '../lib/reach.mjs';
import { possibleAnswers } from '../lib/qreconcile.mjs';
import { messagesOf, seenOf, rulingOf, unanswered, pickOf, closingOf } from '../lib/qthread.mjs';
import { ADAPTERS, harnessOf } from '../lib/harness/index.mjs';
import { writeViewsAsync } from '../lib/views.mjs';
import { hbPath, hbLate, stopRunAsync, parseIntent, intentWords, requeueRunAsync, queueOf, sweptCpu, loadPath, STALE_MS, noteCpuA, cpuLogFile, mergeWorkers } from '../lib/runs.mjs';
import { isLandingStage } from '../lib/usageguard.mjs';
import { SHARE_KEY, RESERVE, CEILING, shareOf } from '../lib/share.mjs';
import { runSpeedA, isWorker, speedWords } from '../lib/speed.mjs';
import { subListA, subOneA, subWorkA, subRows, teamSpeedA } from '../lib/subagents.mjs';
import { mergeBacklog, backlogMax, loadDeliverables, prRows, AUTO_FILE } from '../lib/deliverables.mjs';
import { prFile, fixFacts, fixFiles } from '../lib/prcache.mjs';
import { laneRows, sortLanes } from '../lib/lanes.mjs';
import { handoffOf } from '../lib/handoffs.mjs';
import { lanesState, stateLine, roadmapLeft, laneRulesFile, lanePathsFile, stopOf as stoppedBy, pauseSays } from '../lib/lanestate.mjs';
import { laneDriver, laneBriefFiles, laneType, laneOutput } from '../lib/purpose.mjs';
import { laneIndex } from '../lib/laneindex.mjs';
import { lanePolicy } from '../lib/lifecycle.mjs';
import { overlapFile, overlapOn, githubRepo } from '../lib/overlap.mjs';
import { agentsTree, primeAgents, runTalked, tailA, RUN_WINDOWS, RUN_PARTS, windowMs, stopOf, endedAt } from '../lib/agents.mjs';
import { runClosure, actedOn } from '../lib/closure.mjs';
import { runProgress, workInit, onWork, mergeWork, sessionsOf } from '../lib/progress.mjs';
import { listProcsAsync } from '../lib/strays.mjs';
import { agentSessions } from '../lib/agentprocs.mjs';
import { testOwner } from '../lib/derelict.mjs';
import { fileHistory, fileCommit, fileBlame, sourceFile } from '../lib/gitfile.mjs';
import { loadMail } from '../lib/mail.mjs';
import { findTranscriptA } from '../lib/harness/claude.mjs';
import os from 'node:os';
import { branchesFile, branchesView, prUrl, spawnRefresh, BRANCH_STATES } from '../lib/branches.mjs';
import { ctxView } from '../lib/ctxlimit.mjs';
import { quietFlag, tickLockRule } from '../lib/tick.mjs';
import { homeDir, realPath } from '../lib/config.mjs';
import { executorExtra, capsOfRun, runHarness } from '../lib/executors.mjs';
import { loadCatalogue, loadCatalogueA, coordinatorModels, isCoordinatorModel, LIVE_HARNESSES, listOf, listWords, availability, fallbackKey, listTime, ranOn, ranDiffers } from '../lib/models.mjs';
import { loginHolds, authFile } from '../lib/authguard.mjs';
import { cacheFile as vendorCacheFile } from '../lib/vendorstatus.mjs';
import { limitLines } from '../lib/limitgate.mjs';
import { gateFile } from '../lib/gate.mjs';
import { newLaneAsync, LaneError } from '../lib/lanenew.mjs';
import { proposalsOf, primeProposals } from '../lib/proposals.mjs';
import { lanePlan, laneAsks, lanePrs, ownerSummary, summaryLine, walkOutputs, groupOutputs, laneRuns, notesDirOf, outcomeOf } from '../lib/laneout.mjs';
import { loadRoadmap, itemsOf, checkLinks, linkForm, refTerm, writeRoadmapViewAsync, roadmapViewPath, RoadmapError, dlvCopyRow } from '../lib/roadmap.mjs';
import { proposalOf, addRuleAsync, adoptDecideAsync, adoptApplyAsync, adoptCloseAsync, AdoptError, interviewOf, readExecutor, consentLine, ANSWER_KEYS, RULES_FILE, AGENT_FILES, laneNameOf } from '../lib/adopt.mjs';
import { lanePaths } from '../lib/lanenew.mjs';
import { loadMachine, loadProject, ConfigError } from '../lib/config.mjs';
const FIRST_LANE = 'first';   // META-OOTB F-1: the lane the first-task box opens
import { dwarfOf, doerOf, lanePinsAsync } from '../lib/crew.mjs';
import { readHoldAsync, holdItem, noticeMin } from '../lib/holds.mjs';
import { handEdits, takeBack, keepEdit, handEditDiff } from '../lib/handedits.mjs';
import { notify as sendNotice, batchHours, ntfyServer, defaultTransport as notifyTransport } from '../lib/notify.mjs';
import { costRollup, primeUsage, accountUsage, weekStart, nextReset, parseReset } from '../lib/cost.mjs';
import { Worker } from 'node:worker_threads';
import { speedwatch, routeKey, countsOf } from './speedwatch.mjs';
import { snap, key as snapKey, newSnap, readText, readTextA, existsA, existsS, statS, statA, readdirA, prime, forget, readJsonS } from '../lib/fsnap.mjs';
import { ART_FILES } from './norn/assets.mjs';
import { homeEvents, answererOf } from './home.mjs';
import { parseLedgerLine } from './ledger.mjs';
import { ledgerConfig } from '../lib/ledger.mjs';
import { loopOf, renameHome, alertLimits } from '../lib/sync.mjs';
import { headcount as countHeads } from '../lib/headcount.mjs';
import { CAPS_FILE } from '../lib/homecaps.mjs';
import { codeAt } from '../lib/codecli.mjs';
import { pageTargets, targetsFile } from '../lib/codetargets.mjs';
import { graphMapPage } from '../lib/codemapgraph.mjs';
import { useFile } from '../lib/codeusestore.mjs';
import { isStale, leaderKey } from '../lib/claims.mjs';
import { insSummary, insPart } from './insparts.mjs';
import { guardSummary, guardPart, chipView, fixSheet, fixPick, fixOne } from './guardparts.mjs';
import { SUB_CAP } from './subviews.mjs';
import { isNeed, needsYou } from './terms.mjs';
import { docsList as docsListOf, docKey, fileLines, rulesPart, guarantorsPart } from './docparts.mjs';
import { pathsIn } from './prose.mjs';
import { paragraphs, sectionsOf, keepSection } from '../lib/instructions.mjs';
import { enforceCardsAsync, guarantorSwitch } from '../lib/rules.mjs';
import { auditsView, acceptText, auditFiles } from '../lib/audit.mjs';
import { dupOf, dupMessage } from '../lib/dupdirs.mjs';
import { keepFindings, writeFindings, fixerRows, curateRow, curateGuard, fixPlan, fixBatch, runsFor, fixCards, verdictText, verdictIds, readRunBrief, FIX_LANE, markDeclines, DECLINE_LANE,
  guarantorProposal, proposalCards, installGuarantor, dropProposal, registerDraftCard, registerDraftFile, applyRegisterDraft } from '../lib/fixer.mjs';
import { paraMarks } from '../lib/readev.mjs';
import { testsView, testsFiles, suiteOf, testsPart, runtimePart, RUNTIME_DAYS } from '../lib/testscli.mjs';
import { cacheLog, cacheDirOf } from '../lib/testcache.mjs';
import { repoFile } from '../lib/testtimes.mjs';
import { projectHome, subdirOf, inDir } from '../lib/monorepo.mjs';
import { guardChips } from '../lib/guard.mjs';
import { usageWeek } from '../lib/usageweek.mjs';
import { usageReading, readingFile } from '../lib/status.mjs';
import { runCounts, countsLine } from '../lib/runcount.mjs';
import { classCost } from '../lib/classcost.mjs';
import { advise, decidedKeys, writeAdviceCache, loadAdviceDataAsync } from '../lib/advice.mjs';
import { replayReportFile } from '../lib/eval/report.mjs';
import { GUARD_WORDS } from '../lib/checkinguards.mjs';
import { guardRows, guardView, openRefusals } from '../lib/guardview.mjs';
import { crossingsAsync, placeFiles, placeText, storedFindings } from '../lib/advisory.mjs';
import { slopHist } from '../lib/slophist.mjs';
import { slopHolds, unwaived, slopFiles, slopDir, meterSeries, waiverCmd, voiceFindings, voicePrecision, hostWrite } from '../lib/slop/host.mjs';
import { meterDelta, loadMeter } from '../lib/slop/meter.mjs';
import { effectiveRules, explainOf, primeRules } from '../lib/slop/check.mjs';
import { lintersFiles } from '../lib/slop/linters.mjs';
import { refusals, withRefusals, REFUSAL_DAYS, refusalsFile, HOOK_RULES, hookRules } from '../lib/scope.mjs';
import { recordWeights } from '../lib/recordweight.mjs';
import { pickHalf, nearEndMin, pauseState } from '../lib/pause.mjs';
import { PAUSE_MODES, parsePause, stopsCheckins, holdsStarts } from '../lib/pausemode.mjs';
import { nornVersion, diskSha, sameSha } from '../lib/version.mjs';
import { setupOf as ctxSetupOf, keepUsed, setupDecision, setupLines, withLaunch, SETUP_Q } from '../lib/ctxsetup.mjs';
import { FLAG_RANK, insViewFile } from '../lib/ctxitems.mjs';
import { profileOf, launchSig, memoryOf, PROFILE_ROLES } from '../lib/launchpolicy.mjs';

const DASH = path.dirname(fileURLToPath(import.meta.url));
const META_CLI = path.join(DASH, '..', 'bin', 'norn.mjs');
const EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const VENDOR = ['marked.esm.js', 'purify.es.mjs', 'highlight.min.js', 'silkscreen-latin-400-normal.woff2', 'silkscreen-latin-700-normal.woff2'];
// the Norn look (META-VISUAL-B): its modules + stylesheet, served from norn/ by allowlist; art files only by the asset map
const NORN = ['palette.mjs', 'pixel.mjs', 'assets.mjs', 'motion.mjs', 'look.mjs', 'norn.css',
  'orc.mjs'];   // META-TEND P6: SloppaChoppa's stage
// stage NAV: the pages' modules and the sheets, served from pages/ and css/ by allowlist
const PAGES = ['lanes.mjs', 'runs.mjs', 'lanes-acts.mjs', 'runs-acts.mjs', 'runs-feed.mjs', 'spend.mjs', 'spend-acts.mjs', 'slop.mjs', 'slop-acts.mjs', 'settings.mjs', 'context.mjs', 'context-acts.mjs', 'docs.mjs', 'roadmap.mjs', 'inbox.mjs', 'inbox-acts.mjs', 'ledger.mjs', 'ledger-acts.mjs', 'tests.mjs', 'code.mjs'], SHEETS = ['base.css', 'lanes.css', 'runs.css', 'spend.css', 'slop.css', 'context.css', 'roadmap.css', 'inbox.css', 'ledger.css', 'tests.css', 'code.css'];
const TYPES = { js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', png: 'image/png' };
const typeOf = f => TYPES[f.split('.').pop()];
export const TABS = ['controller', 'lanes', 'runs', 'inbox', 'spend', 'slop', 'tests', 'code', 'context', 'records', 'ledger', 'docs', 'roadmap', 'settings'];
const hash = s => createHash('sha256').update(s).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });
const plain = o => o !== null && typeof o === 'object' && !Array.isArray(o);
const iso = () => new Date().toISOString();
const line = s => String(s).replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
// META-DASH-ASYNC R1 (DEC-338): a request runs inside its snapshot (snap, lib/fsnap.mjs): the files and records folds it needs are read up front
// on fs.promises (primeFor), so the handler's own reads are memory lookups and a stalled syscall delays only its own request, never
// the event loop. read() outside a snapshot (CLI-shaped callers: a POST after its write, a timer) is the sync form.
const read = (p, fallback = '') => { const t = readText(p); return t === null ? fallback : t; };
/** the async read: missing -> fallback; the text lands in the request's snapshot (a second read() of it is a lookup) */
const readA = async (p, fallback = '') => { const t = await readTextA(p); return t === null ? fallback : t; };
const NO_STATE = /^\/api\/(remote|adopt\/repos|timing|speed|test\/block|token)$/;   // GET routes that read no project state: no snapshot to prime
async function tail(p, count) {
  const text = await readA(p, null);
  if (text === null) return [];
  return text.replace(/\r/g, '').replace(/\n$/, '').split('\n').slice(-count);
}
const str = (v, name, max) => { if (typeof v !== 'string' || !line(v) || v.length > max) throw fail(400, `${name} must contain 1-${max} characters`); return line(v); };


function run(exe, args, { input, timeout = 25000, kids, ...o } = {}) {
  return new Promise((resolve, reject) => {
    let child, stdout = '', stderr = '', settled = false;
    const finish = (e, v) => { if (settled) return; settled = true; clearTimeout(timer); e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => { try { child?.kill('SIGKILL'); } catch { /* gone */ } finish(fail(504, 'Child process timed out')); }, timeout);
    try { child = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...o }); } catch (e) { finish(e); return; }
    kids?.add(child); child.on('close', () => kids?.delete(child));
    child.stdout.on('data', b => { stdout += b.toString('utf8'); });
    child.stderr.on('data', b => { stderr = (stderr + b.toString('utf8')).slice(-16000); });
    child.on('error', finish); child.stdin.on('error', () => {});
    child.on('close', code => (code === 0 ? finish(null, stdout) : finish(fail(502, `Process exited ${code}: ${stderr.slice(-1000) || stdout.slice(-1000)}`))));
    child.stdin.end(input ?? '');
  });
}
// The real side effects; tests inject their own. tick = detached `norn tick --project <file>` (the scheduler's own entry).
function nativePlatform() {
  return {
    tick: async p => { const c = spawn(process.execPath, [META_CLI, 'tick', '--reason', 'dashboard', '--project', p.file], { detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); return { pid: c.pid }; },
    setInterval: async m => ({ ok: false, error: `scheduler not changed: run "norn sched install" for ${m} min` }),
    // Rehearse first (free): the lane's brief on the fake executor, detached (its run shows on Runs / Lanes)
    rehearse: async (p, lane, brief) => { const c = spawn(process.execPath, [META_CLI, 'run', '--executor', 'fake', '--lane', lane, '--brief', brief, '--project', p.file, '--state', p.state], { detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); return { pid: c.pid }; },
  };
}

// lane-state S5 (PLAN section 4, check 5): what the dashboard's other surfaces say of a lane - the Runs page's lane cell, /api/overview's
// Running table, the strip's counts - each from the lane's row (lanes.mjs laneRows: st = lanestate.mjs's one answer, line = its one
// line) and nothing else. A surface that worked a lane's state out by itself was the fault: one lane read "lost" on Lanes, "Running"
// on the Overview and "parked" on the strip. Module level and pure, so the scenario table (tests/lane-state.test.mjs) asks each of
// them of every lane it builds.
const factOf = (l, ...keys) => (l.said || []).find(f => keys.includes(f.key))?.words ?? null;
/** RM-39 item 5: the lane overview card's data (one shape on Lanes and on the Runs page's Lane cell): why it exists, its type and
 *  output (RM-34), what it is doing (state = the lane's state id, line = its one line as its row says it), the current stage and its
 *  run's progress, pace, why slow and alarms (pg), and the stage before and what comes next as the state has them: its `before` fact,
 *  and the run queued beside the subject's or Norn's rule (l = a laneRows row). No second reading of the lane's runs */
export const cardOf = (l, pg) => ({ lane: l.name, objective: l.driver?.objective ?? null, source: l.driver?.sources?.[0] ?? null, finding: l.driver?.finding ?? null,
  type: l.lane_type?.type ?? null, output: l.output?.text ?? null, state: l.st.state, line: l.line, stage: pg ? [l.stage ?? null, pg.run].filter(Boolean).join(' · ') : null, progress: pg ?? null,
  last: factOf(l, 'before'), next: factOf(l, 'queued', 'rule') });
/** the strip's lane counts (sts = lanesState rows): the lanes that run and the lanes that are parked, as the Lanes page groups them -
 *  a lane whose record says parked while a run runs on it, or whose work landed since, is not parked there and not counted here */
export const laneCounts = sts => ({ running: sts.filter(s => s.state === 'running').length, parked: sts.filter(s => s.group === 'parked').length });
/** /api/overview's Running table: one row per live run its header counts (live = their agents-tree nodes), each with its lane's row
 *  (rows = laneRows rows with their project) - the lane's own state and line, so a lane whose running run is lost reads so here as
 *  on Lanes. A run whose lane has no row (no LANE record, no lane) is a bare run row: it says no lane state */
export function runningRows(live, rows) {
  const by = new Map(rows.map(l => [`${l.project}|${l.name}`, l]));
  return live.map(n => ({ ...(by.get(`${n.project}|${n.lane}`) ?? { name: n.lane ?? n.id, id: null, state: null, data: {} }), run: n.id, dwarf: n.dwarf ?? null, kind_word: n.kind_word ?? null, executor: n.executor ?? null, run_state: 'running', project: n.project }));
}
// a lost run's pause, as stopSaid's stop: its pause event with the lane's words of it | null (not lost, or no pause order). ev is the
// event's own (pe.ev), never a literal: the lane-state guard reads a literal pause event as a write that must carry its intent
const pauseSaid = r => { const says = r?.history && r.state === 'lost' ? pauseSays(r) : null, pe = says ? r.history.findLast(h => h.ev === 'pause') : null;
  return says ? { ev: pe.ev, by: pe.by ?? null, why: pe.data?.why ?? null, says } : null; };
/** lane-state S5 (CHECK-C2 section 3 item 8; the owner read the Runs list): a run stopped from outside - its kill, or Norn's own stop
 *  (lanestate.mjs stopOf: the event the lane line reads) - says what is meant by its stop, in the words of that event's intent
 *  (runs.mjs intentWords), then the free why: "stopped: paused until RUN-7 ends - the audit goes first". Never a bare "killed", which
 *  read as work discarded. A record older than S4b holds no intent and says so, never a guessed one. A paused run the sweep recorded
 *  lost says its pause in its lane's words (S7, Q-b-127 a: lanestate.mjs pauseSays), never "lost: heartbeat n s old". -> the run
 *  node's stop { ev, by, why, says } | null (it ended by itself, or died: agents.mjs stopOf has its end) */
export function stopSaid(r) {
  const pz = pauseSaid(r); if (pz) return pz;
  const ev = r?.history ? stoppedBy(r) : null, i = ev?.data?.intent, why = ev?.data?.why ?? null;
  return ev ? { ev: ev.ev, by: ev.by ?? null, why, says: i ? `stopped: ${intentWords(i)}${why && why !== intentWords(i) ? ` - ${why}` : ''}` : `stopped${why ? `: ${why}` : ''} (no intent recorded)` } : null;
}

/**
 * o: { projects [loadProject objects], machine (loadMachine object), budgetFile (machine local/budget.json), platform?, quietFile?,
 *      projectsDir?, codexDir?, liveUsage?, metaRoot?, env?, registered? }
 * With metaRoot the dashboard may start with ZERO projects (Add a project is the first screen) and, unless registered
 * is false (explicit --project files), re-reads the registered list from machine.json when it changes.
 */
export function createDashboard(o) {
  let projects = o.projects || [];
  if (!projects.length && !o.metaRoot) throw new Error('createDashboard: no projects (and no metaRoot to add one)');
  const metaRootDir = o.metaRoot ?? (o.budgetFile ? path.resolve(path.dirname(o.budgetFile), '..') : null);
  const cliEnv = { ...(o.env ?? process.env), ...(o.metaRoot ? { META_ROOT: o.metaRoot } : {}) };
  const machine = o.machine || {}, home = machine.home || homeDir();
  const projectsDir = o.projectsDir ?? machine.claude?.projects_dir ?? path.join(home, '.claude', 'projects');
  const codexDir = o.codexDir ?? path.join(home, '.codex', 'sessions');
  const ART = o.artDir ?? path.join(DASH, 'norn', 'art');   // the Norn art drop-in folder (tests point it at a temp dir)
  const platform = o.platform ?? nativePlatform(), token = randomBytes(24).toString('hex');
  // inbox-live S4: boot marks this start - the page and the state stream's hello carry it, so a page loaded before a restart knows it is
  // older (and renews its token from its own origin: GET /api/token); a restart makes a new token, as before
  const boot = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  // META-CONTROLLER C6 (SPEC sec. 5): dash.remote on = a host allow-list + the proxy's identity header + paired devices; off (null) = as before
  const remote = metaRootDir ? remoteOf(machine) : null, pairing = remote ? createPairing({ file: devicesFile(metaRootDir) }) : null;
  const postsPerMin = o.remotePostsPerMin ?? POSTS_PER_MIN, writes = new Map();
  const cache = new Map();
  let mutation = Promise.resolve(), checkinStarting = false;
  const serial = fn => { const next = mutation.then(fn); mutation = next.catch(() => {}); return next; };
  const firstP = () => projects[0] ?? null;
  const noProject = () => fail(409, 'No project yet: Add a project first (the dashboard opens on it; or norn project new --root <repo>)');
  // META-ADOPT A3: the project list re-read from machine.json when it changed (Add a project, norn project new / remove elsewhere);
  // explicit --project files are re-loaded one by one (an adopt apply writes merge.gate / rules_read_whole into project.json)
  const machineFile = metaRootDir ? path.join(metaRootDir, 'local', 'machine.json') : null;
  // RM-a-73: the signature is machine.json's mtime:size AND each registered project.json's (regFiles, from the last load) - an adopt apply
  // from the CLI or a docs key added by hand changes only project.json, and a stale copy's Set it would overwrite the real gate
  let machineSig = null, regFiles = [];
  const sigOf = stats => stats.map(x => (x ? x.mtimeMs + ':' + x.size : '-')).join(' ');
  function reloadProjects(force = false) {
    try {
      if (o.metaRoot && o.registered !== false && machineFile) {
        const ms = statS(machineFile); if (!ms) throw Object.assign(new Error('no machine.json'), { code: 'ENOENT' });
        if (!force && sigOf([ms, ...regFiles.map(statS)]) === machineSig) return;
        const m = loadMachine(machineFile, { meta: o.metaRoot }), files = m.projects.map(x => x.config), sig = sigOf([ms, ...files.map(statS)]);   // stat before load: a write between is seen next time
        const next = m.projects.map(x => { try { return loadProject(x.config, { home: m.home, meta: o.metaRoot }); } catch { return null; } }).filter(Boolean);
        machineSig = sig; regFiles = files; projects = next; return;
      }
      if (force) projects = projects.map(p => { try { return loadProject(p.file, { home, meta: metaRootDir ?? undefined }); } catch { return p; } });
    } catch (e) { if (!(e instanceof ConfigError) && e.code !== 'ENOENT') throw e; }
  }
  /** META-DASH-ASYNC R1: reloadProjects for a GET (/api/projects): the stats and, when machine.json or a registered project.json changed,
   *  its text and the projects' files on fs.promises (the stats land in the snapshot, so reloadProjects' own are hits) */
  async function reloadProjectsA() {
    if (!(o.metaRoot && o.registered !== false && machineFile)) return;
    const x = await statA(machineFile); if (!x || sigOf([x, ...await Promise.all(regFiles.map(statA))]) === machineSig) return;
    await readTextA(machineFile);
    try { await prime({ files: loadMachine(machineFile, { meta: o.metaRoot }).projects.map(q => q.config) }); } catch (e) { if (!(e instanceof ConfigError)) throw e; }
    reloadProjects();
  }

  const pick = (url, { all = false } = {}) => {
    if (!projects.length) throw noProject();
    const n = url.searchParams.get('project') ?? firstP().name;
    if (n === 'all') { if (!all) throw fail(400, 'Choose one project for this tab'); return projects; }
    const p = projects.find(x => x.name === n);
    if (!p) throw fail(404, `Unknown project ${n}`);
    return [p];
  };
  const one = url => pick(url)[0];
  // st(p): the request snapshot's fold (primed on fs.promises by primeFor) - the sync loadState only outside a snapshot
  const st = p => snap.getStore()?.folds.get(p.state) ?? loadState(p.state);
  const viewsA = async p => writeViewsAsync(p.state, await stAsync(p), p.views || {}, { role: 'dashboard' });
  const hbAge = p => id => { const x = statS(hbPath(p.state, id)); return x ? Date.now() - x.mtimeMs : Infinity; };
  // the live hand-off state (handoffs.mjs handoffOf, one home): wrote = the run's own result.json says HANDOFF, written since its start
  // (result.mjs readResult's rule); talked = its session's first model event (agents.mjs runTalked, the tree's tail cache)
  const wroteHandoff = p => id => { const j = readJsonS(resultPath(p.state, id)), r = st(p).items[id];
    return !!r && j?.run === id && j.outcome === 'handoff' && Date.parse(j.at) >= Date.parse(r.created) - 2000; };
  const hoHooks = p => ({ wrote: wroteHandoff(p), talked: id => runTalked(txRun(st(p).items[id]), { projectsDir, codexDir, cache }) });
  const hoOf = (p, r) => handoffOf(r, st(p).items, hoHooks(p));
  // the same outside a request (the feed head polls on a timer): the fold, then the chain's result files and session tails on fs.promises
  async function hoOfA(p, r) {
    const s = await stAsync(p), chain = [r];
    for (let x = r; x?.resume?.next && s.items[x.resume.next] && !chain.includes(s.items[x.resume.next]);) chain.push(x = s.items[x.resume.next]);
    await Promise.all([prime({ files: chain.map(x => resultPath(p.state, x.id)) }), txFind(chain).then(() => primeAgents(chain.map(txRun), { projectsDir, codexDir, cache }))]);
    return hoOf(p, r);
  }
  const runsOf = s => Object.values(s.items).filter(i => i.kind === 'run');
  // RM-46 S3 (SPEC 3.3, 4.7): a synced project's row of another home = { home } (its "on b" chip) + the pending events on it, each with
  // the primary that has not committed it yet ("answered on a, pending b"); an own row or a solo project adds nothing
  function foreign(p, s, id) {
    const h = homeIdOf(p.state);
    if (!h) return {};
    const w = homeOfId(id, h.bare_home), pd = s.pending?.[id] || [];
    return { ...(w && w !== h.id ? { home: w } : {}), ...(pd.length ? { pending: pd.map(e => ({ ev: e.ev, home: e.home, ts: e.ts, primary: w })) } : {}) };
  }
  // a lane name another home wrote (its own x) as this home types it (b/x)
  const laneFrom = (p, id, lane) => { const h = homeIdOf(p.state); return !h || typeof lane !== 'string' ? lane : laneNameIn(laneIdIn(lane, homeOfId(id, h.bare_home)), h.id); };
  // dash-speed S5 (PLAN.md 2.1): one state store per project (livestate.mjs) over every event log a GET reads: the records files, the
  // crew store, relay and each other home's records files / relay / copies (S13: every shared kind's file under homes/<h>, not
  // records.jsonl alone - a fold of the roadmap, the mail or the waivers read the other home's log sync in a request at each change
  // of the own one, and a memoised fold did not see an append to a log no store followed). A poll reads only the appended bytes; the folds over them are
  // memoised by their versions (loadState), so a GET reads no log. Polled by every GET (a write is read back at once), by the
  // stream hub's 1 s poll, and with no hub by its own 1 s timer; rebuilt when the homes listing changes (a new home's files to follow)
  const RECORD_FILES = [...new Set(Object.values(KINDS).map(k => k.file || 'records'))];
  // CI-47296009694: what reads or writes under a state dir outside a request - a store poll, a refresher step, the refresher's children
  // (`norn deliverables --state` writes its cache there; plan, road, git) - is tracked: close() starts none more, awaits the reads and
  // kills and awaits the children. One left running held the dir open on Windows, and the fixture's rmSync of it failed EPERM.
  let closing = false;
  const inflight = new Set(), track = pr => { const d = () => inflight.delete(pr); inflight.add(pr); pr.then(d, d); return pr; };
  const kids = new Set(), kid = (exe, args, opt) => (closing ? Promise.reject(fail(503, 'The dashboard is closing')) : run(exe, args, { ...opt, kids }));
  const stores = new Map();   // p.state -> { store, homes (the listing it follows), polled (ms) }
  const logsOf = (p, hs) => [...RECORD_FILES.map(f => path.join(p.state, f + '.jsonl')), crewFile(p.state), path.join(p.state, 'relay.jsonl'),
    ...hs.flatMap(h => [...[...RECORD_FILES, 'relay'].map(f => path.join(p.state, 'homes', h, f + '.jsonl')), ...RECORD_FILES.map(f => path.join(p.state, 'homes', h, 'copy', f + '.jsonl'))])];
  async function storeOf(p) {
    const hs = (await fs.promises.readdir(path.join(p.state, 'homes'), { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory() && HOME_RE.test(d.name)).map(d => d.name).sort().join(',');
    let c = stores.get(p.state);
    // closing: a store built now would follow logs no close() ends, so none is - but the answer in flight is still finished (CI-47307635360:
    // a 503 here failed the GET the restart had to finish): it reads the store it has (closed, it reads nothing: the fold reads the files) or an empty one
    if (closing) return c ?? { store: createStore() };
    if (c?.homes !== hs) { c?.store.close(); c = { store: createStore({ files: logsOf(p, hs ? hs.split(',') : []) }), homes: hs, polled: 0 }; stores.set(p.state, c); }
    return c;
  }
  const pollStore = p => track((async () => { const c = await storeOf(p); c.polled = Date.now(); await c.store.poll(); return c.store; })());
  const storeTimer = setInterval(() => { for (const p of projects) if (Date.now() - (stores.get(p.state)?.polled ?? 0) >= 1000) pollStore(p).then(() => rmAppended(p)).catch(() => { /* the next poll retries */ }); }, 1000);
  storeTimer.unref?.();
  for (const p of projects) pollStore(p).catch(() => { /* the timer retries */ });   // the stores at start
  // the parity check (PLAN.md 2.1), every o.parityMs (10 min): each store's fold against a plain read of its logs up to the store's
  // offsets, in a Worker (store.parity). parity() takes the offsets at the call, and the fold here is read in the same tick: no poll
  // between them. A mismatch: the store goes (storeOf builds a new one at the next poll), every tab of the project refetches and a
  // `parity` breach opens in dash-speed.jsonl (it clears clear_h after the last mismatch).
  async function parity() {
    const out = [];
    for (const p of projects) {
      const c = stores.get(p.state); if (!c) continue;
      const theirs = c.store.parity(p.state), mine = digestOf(loadState(p.state));
      if (mine === await theirs) continue;
      if (stores.get(p.state) === c) { c.store.close(); stores.delete(p.state); }
      streams.reset(p.name); out.push({ project: p.name, store: mine, disk: await theirs });
      speed.event('parity', { value: 1, limit: 0, unit: 'n', project: p.name });   // S2's breach: the strip, the Inbox and /api/speed say the store drifted
    }
    return out;
  }
  const parityTimer = setInterval(() => track(parity()).catch(() => { /* a failed check (a worker error) retries at the next */ }), o.parityMs ?? 600000); parityTimer.unref?.();
  // the records fold outside a request (the feed head asks every poll): the store's memoised fold
  const stCached = p => snap.getStore()?.folds.get(p.state) ?? loadState(p.state);
  // lanes-speed: the fold's lane index (laneindex.mjs), built once per fold - safe because an append folds a NEW object (never edited)
  const ixs = new WeakMap(), ixOf = p => { const s = st(p); let x = ixs.get(s); if (!x) ixs.set(s, x = laneIndex(s.items)); return x; };
  const statSig = f => fs.promises.stat(f).then(x => x.mtimeMs + ':' + x.size, () => '-');
  /** the fold: the store's memo (loadStateAsync primes only the small files no store holds); lands in the request snapshot */
  async function stAsync(p) {
    const sn = snap.getStore(), hit = sn?.folds.get(p.state); if (hit) return hit;
    const s = await loadStateAsync(p.state);
    sn?.folds.set(p.state, s);
    return s;
  }
  /** a GET's snapshot: every project's records fold + its settings / status files, read concurrently on fs.promises */
  // + the records files' stats (the logs themselves are the store's: polled first), the running runs' heartbeats, the PAUSED records (pausemode.mjs), the tick.lock flag (its stat + text)
  const primeFor = ps => Promise.all(ps.flatMap(p => [
    pollStore(p).then(() => stAsync(p)).then(x => { const live = runsOf(x).filter(r => r.state === 'running');
      // handoffOf's reads (hoHooks): each running run's result.json, a running hand-off resume's transcript / rollout tail; worldOf's:
      // each running run's notes and brief (the progress fact), relative to the state dir
      const told = live.flatMap(r => [r.data.notes, r.data.brief]).filter(Boolean).map(f => path.resolve(p.state, f));
      return Promise.all([prime({ files: [...auditFiles(p, x.items), ...live.map(r => resultPath(p.state, r.id)), ...told], stats: [...live.map(r => hbPath(p.state, r.id)), ...told] }),
        txFind(live.filter(r => r.data.resume_of)).then(() => primeAgents(live.filter(r => r.data.resume_of).map(txRun), { projectsDir, codexDir, cache }))]); }),
    readA(p.file), readA(readingFile(path.dirname(path.resolve(p.state)))),   // the account's usage reading (usage-onereading S1)
    readdirA(path.join(p.state, 'homes')),
    prime({ files: [authFile(p.state), vendorCacheFile(p.state), overlapFile(p.state), ...fixFiles(p.state), path.join(p.state, AUTO_FILE), loadPath(p.state), laneRulesFile(p.state), lanePathsFile(p.state), branchesFile(p.state), ...pausedFiles(p), path.join(p.state, 'home.json'), path.join(p.state, 'tick.lock'), ...(p.policy_targets || [])],
      stats: [...RECORD_FILES.map(f => path.join(p.state, f + '.jsonl')), path.join(p.state, 'tick.lock'), p.state, briefsDirOf(p), (p.project_dir || p.file) && rulesFile(p), ...(p.docs || []).map(d => d.path), ...agentPaths(p).map(([abs]) => abs)] })])
    .concat(o.budgetFile ? [readA(o.budgetFile, '{}')] : [], o.quietFile ? [readA(o.quietFile)] : [], o.liveUsage ? [readA(o.liveUsage)] : []));
  const pausedFiles = p => [path.join(path.dirname(path.resolve(p.state)), 'PAUSED'), path.join(p.state, 'PAUSED')];
  // RM-37: the pause in force (pausemode.mjs, read through the snapshot) + what waits because of it: the queued runs it holds, the runs asked to
  // pause, the paused hand-offs; the modes and their one-line effects (the header's pause menu)
  const pauseOfP = p => { for (const f of pausedFiles(p)) { const raw = readText(f); if (raw !== null) return parsePause(raw, f); } return null; };
  const pauseView = ps => {
    const p = ps.find(x => pauseOfP(x)) ?? null, pz = p ? pauseOfP(p) : null, runs = ps.flatMap(x => runsOf(st(x)).map(r => ({ ...r, project: x.name })));
    const row = r => ({ run: r.id, lane: r.data.lane ?? null, project: r.project, stage: r.data.stage ?? null });
    return { pause: pz ? { ...pz, project: p.name, says: PAUSE_MODES[pz.mode].says, checkins: stopsCheckins(pz) } : null,
      modes: Object.entries(PAUSE_MODES).map(([mode, m]) => ({ mode, ...m })),
      waiting: { held: holdsStarts(pz) ? runs.filter(r => r.state === 'queued').length : 0, asked: runs.filter(r => pauseState(r) === 'asked').map(row),
        handoffs: runs.filter(r => pauseState(r) === 'handoff').map(row) } };
  };

  // ---------- budget (machine) + policy (project) ----------
  function budgetRaw() { return read(o.budgetFile, '{}'); }
  function projectRaw(p) { return read(p.file); }
  function settingsState(p) {
    const braw = budgetRaw(), praw = projectRaw(p);
    const budget = JSON.parse(braw || '{}'), proj = JSON.parse(praw);
    return { budget, proj, view: merged(budget, proj.policy), version: hash(braw + '\n\u0000\n' + praw) };
  }
  // the effective settings from the files (the request's snapshot), never the project loaded at start: every reader follows a save
  const policyOf = p => withDefaults(settingsState(p).view);
  // configured typed executors: names, cap defaults, enabled (META-EXEC-S1, META-AGNOSTIC-EXEC); fair-slots item 8: projects = every
  // registered project (they share this machine's Claude pool): Settings > Capacity has a reserve + a ceiling row for each, on one
  // screen, whichever project's Settings is open
  // settings-models S4: the catalogue of the project's state home (its live lists), read on fs.promises by the Settings GET (catalogueOf)
  const cats = new Map(), catHome = p => path.dirname(path.resolve(p.state));
  const catalogueOf = async p => { const h = catHome(p), c = await loadCatalogueA(h); cats.set(h, c); return c; };
  const exExtra = p => ({ ...executorExtra(p), project: p, projects: projects.map(x => x.name).sort(), catalogue: cats.get(catHome(p)) ?? loadCatalogue() });   // project: a typed executor's own model (a blank row's words)
  // fair-slots item 8c: the Claude pool per registered project, counted as runs.mjs capacityView counts it (using = a running,
  // non-interactive run on the Claude cap with a fresh heartbeat; queued = a queued one on it) but on fs.promises: capacityView's
  // existsSync / statSync would be sync reads in a GET (DEC-338, tests/dash-async-census)
  const onClaudeCap = d => d.kind !== 'checkin' && capsOfRun(d).includes('max_claude_workers');
  async function capacityOf() {
    const budget = JSON.parse((await readA(o.budgetFile, '{}')) || '{}'), now = Date.now();
    const rows = await Promise.all(projects.map(async p => {
      const rs = runsOf(await stAsync(p)), sh = shareOf(budget, p.name), live = rs.filter(r => r.state === 'running' && r.data.kind !== 'interactive' && onClaudeCap(r.data));
      const beats = await Promise.all(live.map(r => statA(hbPath(p.state, r.id)).then(x => x?.mtimeMs ?? Date.parse(r.created))));
      return { project: p.name, reserved: sh.reserve, using: beats.filter(t => now - t <= STALE_MS).length, queued: rs.filter(r => r.state === 'queued' && onClaudeCap(r.data)).length, ceiling: sh.ceiling };
    }));
    return { cap: Number.isInteger(budget.max_claude_workers) ? budget.max_claude_workers : null, rows: rows.sort((a, b) => a.project.localeCompare(b.project)) };
  }
  async function regenerate(p, m) {
    const lines = generatedLines(m, exExtra(p)), done = [];
    for (const f of p.policy_targets || []) {
      const t = await readA(f, null); if (t === null) continue;
      const r = rewriteMarked(t, lines); if (r.changed.length) { await atomicA(f, r.text); done.push(f); }
    }
    return done;
  }
  // settings-models S5: the list each harness stands on (Settings > Executors & models, one line each); Refresh now = a POST that runs
  // `norn models refresh` for the project's state home (o.refreshModels: a test's stand-in) and reads the catalogue again
  const modelLists = p => { const cat = exExtra(p).catalogue; return Object.keys(LIVE_HARNESSES).map(h => { const l = listOf(cat, h); return { ...l, text: listWords(cat, l) }; }); };
  const refreshModels = o.refreshModels ?? (p => metaCli(['models', 'refresh', '--state', p.state], { timeout: 90000 }));
  async function modelsRefresh(p) {
    const r = await refreshModels(p);
    if (r?.code) throw fail(500, `models refresh failed: ${(r.err || r.out || '').trim().split(/\r?\n/)[0] || `exit ${r.code}`}`);
    await catalogueOf(p);
    return { ok: true, lists: modelLists(p) };
  }
  // S5: a model the account is not offered (models.mjs availability: a good list only) in the review's words, the fallback named
  const notOfferedText = (a, pol) => { const k = fallbackKey(a); return `${a.label} is not offered to this account (list of ${listTime(a.at)}); ${k ? `a run that asks for it takes ${k} (${getPath(withDefaults({ policy: pol }), k) ?? 'unset'})` : 'pick an offered model'}`; };
  const MODEL_KEY = /^(policy\.executors\.[a-z_]+\.model|policy\.checkin\.merge_model|(checkin|checkin_minor|chat|claude|worker_min)_model)$/;
  function settingsInfo(p) {
    const s = settingsState(p);
    const quietRule = o.quietFile ? read(o.quietFile).split(/\r?\n/)[0] || '(rules file empty)' : '(no rules file)';
    const targets = (p.policy_targets || []).map(f => { const t = read(f, null); return { file: f, exists: t !== null, markers: t === null ? [] : [...t.matchAll(/<!-- policy:([a-z_.]+) -->/g)].map(m => m[1]) }; });
    return { project: p.name, title: p.title ?? null, version: s.version, files: { machine: o.budgetFile, project: p.file },
      settings: settingsView(s.view, { quietRule, quietFile: o.quietFile, ...exExtra(p) }), sections: SECTIONS, generated: generatedLines(s.view, exExtra(p)), targets,
      // F-6: each profile as Settings changes for this project's executors + role agents - the form is filled, Save stays the human step
      profiles: profileChoices(profileFor(p, s)), profile_now: profileNow(p, s), billing: billingChoices(), billing_now: s.budget?.billing ?? null,
      notify: notifyInfo(p), capacity_undo: capUndoOf(p, s), checkin_below: checkinBelowFloor(s.view), model_lists: modelLists(p) };   // + capacity (capacityOf, async) at the route; RM-26: checkin_below = the Settings notice while a check-in setting is below the floor
  }
  // settings-models S6: what each work class really ran on - the last RAN_N ended runs of the class in this project (classOfRun: the
  // stamped class, else inferred), grouped by the model they ran on (the end record's resolved id, else the model the launch asked
  // for), and whether the most used one differs from what the row names or resolves to. The records on fs.promises (stAsync).
  const RAN_N = 20, rowOf = (pol, c) => { const e = pol.executors?.[c] ?? {}; return { executor: e.executor ?? '', model: e.model ?? '', effort: e.effort ?? '' }; };
  async function routingRuns(p, info) {
    const pol = withDefaults(settingsState(p).view).policy, cat = exExtra(p).catalogue, at = r => r.end?.at ?? r.updated ?? '';
    const ended = runsOf(await stAsync(p)).filter(r => r.end && r.state !== 'running' && r.state !== 'queued').sort((a, b) => String(at(b)).localeCompare(String(at(a))) || b.id.localeCompare(a.id, 'en', { numeric: true }));   // the newest first (same ms: the later id)
    return Object.fromEntries(Object.keys(WORK_CLASSES).map(c => {
      const rs = ended.filter(r => classOfRun(r.data, pol).class === c).slice(0, RAN_N), runs = ranOn(cat, rs.map(r => r.end.model || r.data.model || null));
      const row = info.settings.find(s => s.key === `policy.executors.${c}.model`), rowModel = row?.value || row?.resolves?.model || '';
      return [c, { n: rs.length, runs, differs: ranDiffers(cat, runs, rowModel) }];
    }));
  }
  // S6: every other registered project's routing (its project file + the machine budget, on fs.promises), the rows that differ from
  // this one's counted; the page compares them and fills the form from one ("Copy model and effort from"), it saves nothing
  async function routingPeers(p) {
    const others = projects.filter(q => q.name !== p.name).sort((a, b) => a.name.localeCompare(b.name));
    if (!others.length) return [];
    const budget = JSON.parse((await readA(o.budgetFile, '{}')) || '{}'), mine = withDefaults(settingsState(p).view).policy;
    return (await Promise.all(others.map(async q => {
      const t = await readA(q.file, null); if (t === null) return null;
      const pol = withDefaults(merged(budget, JSON.parse(t).policy)).policy;
      const rows = Object.fromEntries(Object.keys(WORK_CLASSES).map(c => [c, { label: WORK_CLASSES[c], ...rowOf(pol, c) }]));
      const differs = Object.keys(WORK_CLASSES).filter(c => ['executor', 'model', 'effort'].some(f => rows[c][f] !== rowOf(mine, c)[f])).length;
      return { name: q.name, differs, rows };
    }))).filter(Boolean);
  }
  // fair-slots item 8d: every save that changes a project's reserve or ceiling records a "capacity" decision with the keys' values
  // before and after (null = unset); the latest one, while its values are still in force, offers an Undo: the before-values written back
  // through the same save path (validated again, recorded again with `undoes`). An Undo is not itself undone (save again instead).
  const CAP_Q = 'capacity';
  const capRec = i => i.kind === 'decision' && i.data?.lane === 'settings' && i.data?.question === CAP_Q;
  const decNum = i => Number(i.id.split('-').pop());
  const capWord = (k, v) => { const [, proj, f] = k.split('.'); return `${proj} ${f === RESERVE ? 'reserve' : 'max'} ${v ?? 'unset'}`; };
  const capWords = (from, to) => Object.keys(to).map(k => `${capWord(k, from[k])} -> ${to[k] ?? 'unset'}`).join(', ');
  const rawOf = (b, k) => getPath(b, k) ?? null;
  function capUndoOf(p, s = settingsState(p)) {
    const d = Object.values(st(p).items).filter(capRec).sort((a, b) => decNum(b) - decNum(a))[0];
    if (!d || d.data.undoes || !Object.entries(d.data.to ?? {}).every(([k, v]) => JSON.stringify(rawOf(s.budget, k)) === JSON.stringify(v))) return null;
    return { id: d.id, choice: d.data.choice, at: d.created };
  }
  async function capUndo(p, id) {
    const s = settingsState(p), u = capUndoOf(p, s);
    if (u?.id !== id) throw fail(409, `${id} is not the last capacity change in force: nothing to undo (a later change or an Undo came after it)`);
    return saveSettings(p, st(p).items[id].data.from, s.version, undefined, id);
  }
  // META-PROFILE-BUG R1: a profile routes to the Codex executors this machine has (setup found codex) and the project did not switch
  // off, never to a retired one (retiredExecutors: its own cap 0 while Codex is open); the role names are the project's own agents
  const CODEX_EX = ['codex-sol', 'codex-astra'];
  const profileFor = (p, s = settingsState(p)) => { const gone = retiredExecutors(s.budget);
    return { found: ['claude', ...CODEX_EX.filter(x => machine.codex?.exe && p.executors?.[x]?.enabled !== false && !gone.includes(x))], agents: exExtra(p).agents, floor: floorOf(s.budget) }; };   // the worker floor: a profile is raised to it (profiles.mjs)
  const capsRec = i => i.kind === 'decision' && i.state !== 'overruled' && /caps profile$/.test(i.data?.question ?? '');
  /** the profile in force: the latest caps profile decision + how many of its keys (or the owner's own keys of that save) now differ */
  function profileNow(p, s = settingsState(p)) {
    const d = Object.values(st(p).items).filter(capsRec).sort((a, b) => Number(b.id.split('-').pop()) - Number(a.id.split('-').pop()))[0];
    const name = d?.data?.profile ?? d?.data?.choice, prof = loadProfiles().profiles.find(x => x.name === name);
    if (!d || !prof) return { kind: d ? 'kept' : 'none', label: d?.data?.choice ?? null, at: d?.created ?? null, own: 0 };
    const view = withDefaults(s.view), differs = (k, v) => JSON.stringify(getPath(view, k)) !== JSON.stringify(v);
    const own = new Set([...Object.entries(d.data.values ?? {}).filter(([k, v]) => differs(k, v)).map(([k]) => k), ...(d.data.own ?? [])]);
    return { kind: 'profile', name: prof.name, label: prof.label, cost: d.data.cost ?? 'balanced', at: d.created, own: own.size };
  }
  /** Review changes: each change in plain words (the setting's label, from -> to) + flags: a recorded ruling names the key, a retired
   *  executor, a check-in model / effort below the check-in floor (policy CHECKIN_FLOOR: a warning, the save is not refused) */
  function reviewSettings(p, changes, version) {
    const s = settingsState(p);
    if (version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the diff again.');
    const fc = floorChanges(s.view, changes, exExtra(p)), asked = changes; changes = fc.changes;   // the worker floor raises the settings it leaves below it
    const updated = applySettings(s.view, changes, exExtra(p)), rows = settingsView(s.view, exExtra(p)), retired = retiredExecutors(s.budget), lowCheckin = checkinBelowFloor(updated), cat = exExtra(p).catalogue;
    const rulings = Object.values(st(p).items).filter(i => (i.kind === 'directive' && i.state === 'active') || (i.kind === 'decision' && i.state !== 'overruled' && !capsRec(i) && !capRec(i)));
    const words = v => (v === null || v === undefined ? 'unset' : Array.isArray(v) ? v.join(', ') || '(none)' : String(v));
    const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lines = Object.keys(changes).map(k => {
      const row = rows.find(r => r.key === k), from = row ? row.value : getPath(withDefaults(s.view), k), to = getPath(updated, k), flags = [];
      const named = new RegExp(`(^|[^a-z0-9_.])(policy\\.)?${esc(k.replace(/^policy\./, ''))}($|[^a-z0-9_])`, 'i');
      for (const r of rulings) {
        const t = String((r.kind === 'directive' ? r.data.text : [r.data.question, r.data.choice, r.data.why].join(' ')) ?? '').replace(/\s+/g, ' '), m = named.exec(t);
        if (m) { const a = Math.max(0, m.index - 60), b = Math.min(t.length, m.index + 100);   // the words around the key
          flags.push(`${r.id} names this setting: "${a ? '...' : ''}${t.slice(a, b).trim()}${b < t.length ? '...' : ''}"`); }
      }
      if (typeof to === 'string' && retired.includes(to) && /^policy\.(executors\.[a-z_]+\.executor|fallbacks\.)/.test(k)) flags.push(`${to} is retired (${capOfExecutor(to)} is 0)`);
      const capX = retired.find(x => capOfExecutor(x) === k);
      if (capX && to > 0) flags.push(`re-enables retired ${capX} (${k} is 0)`);
      if (!Object.hasOwn(asked, k)) flags.push('raised to the worker minimum');
      for (const r of lowCheckin) if (r.key === k) flags.push(`${r.value} is ${r.text}`);
      const av = MODEL_KEY.test(k) && typeof to === 'string' && to ? availability(cat, to) : null;
      if (av?.offered === false) flags.push(notOfferedText(av, updated.policy));   // S5: a warning, the save is not refused
      const label = row?.label ?? k;
      return { key: k, label, from, to, text: `${label}: ${words(from)} -> ${words(to)}`, flags };
    });
    // S5: the rows already in force (not changed here) on a model the account is not offered - one line, the save is not refused
    const held = rows.filter(r => MODEL_KEY.test(r.key) && !Object.hasOwn(changes, r.key) && typeof r.value === 'string' && r.value && availability(cat, r.value).offered === false);
    const notOffered = held.length ? `In force on a model not offered: ${held.map(r => `${r.label}: ${notOfferedText(availability(cat, r.value), updated.policy)}`).join('; ')}` : null;
    return { ok: true, lines, not_offered: notOffered };
  }
  // META-NOTIFY-SETUP R1: the Settings Notifications row - backend (+ the ntfy server; never the topic), the fyi batch hours
  function notifyInfo(p) {
    const n = machine.notify ?? { backend: 'none' };
    let server = null, batch_h = null;
    if (n.backend === 'ntfy') { try { server = ntfyServer(n.server).replace(/\/$/, ''); } catch { server = '(invalid server)'; } }
    try { batch_h = batchHours(p); } catch { batch_h = null; }
    return { backend: n.backend, server, topic_set: n.backend === 'ntfy' ? !!n.topic : null, batch_h };
  }

  // ---------- tab data ----------
  // The Inbox holds only what the owner must answer (a resolved Q is for information); its one count is terms.mjs needsYou, so Overview,
  // Inbox, Home and the project picker agree. A failing Inbox fails the route: "nothing needs you" would hide the very thing broken.
  // inbox-live S2: what answererOf (home.mjs) needs to say who answers a waiting Inbox message - the run records, a running
  // check-in's heartbeat time (the .hb file, as the Runs page) and its last tool (its transcript's open call: the progress tail, cached),
  // when the next check-in is due (the last tick or check-in + the cadence) and the reason none runs (a pause that stops check-ins, else
  // the skip of a tick newer than the message - the tick's own words). Every part it cannot read is null.
  const lazy = fn => { let v; return () => (v ??= fn()); };
  async function answerParts(p, s) {
    const runs = runsOf(s), ck = runs.filter(r => r.data?.kind === 'checkin'), live = ck.filter(r => r.state === 'running').at(-1);
    let beat = null, doing = null, due = null, why = null, last = null;
    if (live) {
      beat = await fs.promises.stat(hbPath(p.state, live.id)).then(x => new Date(x.mtimeMs).toISOString(), () => null);
      try { const f = await transcriptOf(live), w = f ? (await tailA(f, pview(f), workInit, onWork))?.c : null, o = w ? Object.values(w.open).at(-1) : null;
        doing = o ? `running ${o.name}` : w?.last ? 'thinking' : null; } catch { doing = null; }
    } else {
      const g = await readA(gateFile(p.state), '').then(x => { try { return JSON.parse(x); } catch { return null; } }), pz = pauseOfP(p);
      const every = policyOf(p).policy?.cadence?.checkin_interval_min, t0 = [g?.last?.ts, ck.at(-1)?.created].map(x => Date.parse(x ?? '')).filter(Number.isFinite);
      if (Number.isFinite(every) && t0.length) due = new Date(Math.max(...t0) + every * 60000).toISOString();
      if (stopsCheckins(pz)) why = pz.mode === 'all' ? 'everything is paused' : 'check-ins are paused';
      else if (g?.last?.verdict === 'skip') last = g.last;
    }
    return { runs, beat: () => beat, doing: () => doing, due, why, last };
  }
  const RESOLVED_MAX = 20;   // the Resolved view's newest answered / applied Qs per project
  // dash-speed S2: ONE Inbox row while any speed budget is over (speedwatch.mjs): the worst breach, the others listed in it - one row per
  // budget filled the Inbox badge with 19 rows the owner could not act on; machine-wide, so on the first project's Inbox only
  const breachWords = b => `${b.route ?? 'The dashboard'} ${b.budget.replace(`${b.route} `, '')} ${b.value}${b.unit === 'n' ? '' : ' ' + b.unit} (budget ${b.limit}${b.unit === 'n' ? '' : ' ' + b.unit})`;
  async function speedRows(p) {
    if (p !== firstP()) return [];
    await speed.ready;
    const w = speed.strip().worst, bs = speed.breaches();
    if (!w) return [];
    return [{ type: 'speed', id: 'speed', project: p.name, budget: w.budget, route: w.route, value: w.value, limit: w.limit, unit: w.unit, since: w.since, created: w.since,
      title: `${breachWords(w)} since ${String(w.since).slice(11, 16)}${bs.length > 1 ? ` and ${bs.length - 1} more budget${bs.length > 2 ? 's' : ''} over` : ''}`,
      others: bs.filter(b => b.budget !== w.budget).map(breachWords) }];
  }
  // context-breakdown S7 (PLAN 5): ONE information row per project while a role of its Context view has an open flag - the worst in the
  // title, the others folded, a link to the tab. From the view this process keeps (the scan's; never a scan, a file or a transcript here):
  // before the project's first scan since start, no row. It asks nothing (terms.mjs isNeed: no need, no badge), like the speed row.
  function contextRows(p) {
    const c = ins.get(p.name), fl = Object.values(c?.v?.measured?.flags || {}).flat().sort((a, b) => FLAG_RANK[a.kind] - FLAG_RANK[b.kind] || (b.never_tokens ?? 0) - (a.never_tokens ?? 0));
    return fl.length ? [{ type: 'context', id: 'context-' + p.name, project: p.name, kind: fl[0].kind, title: `${p.name}: ${fl[0].words}`, others: fl.slice(1).map(x => x.words), created: c.iso }] : [];
  }
  async function inbox(p) {
    const s = await stAsync(p), items = Object.values(s.items), out = [];
    // META-ADOPT A3: ONE needs-you row while a drafted setup has parts to review (not one per missing thing)
    if (await existsA(recordsFile(p.state, 'proposal'))) {   // its own file (adopt.jsonl): not in the loadState fold
      const P = proposalOf(p.state);
      if (P?.state === 'open' && P.draft && P.undecided.length)
        out.push({ type: 'setup', id: P.id, project: p.name, title: `Review the draft setup (${P.undecided.length} part${P.undecided.length === 1 ? '' : 's'})`, created: P.created });
    }
    // one row while all queued work has waited on one machine-level hold past policy.holds.notice_min (gone with the tick's hold.json)
    { const m = policyOf(p), h = holdItem(await readHoldAsync(p.state),{ min: noticeMin(m.policy), reading: readingOf(p, m), project: p.name });
      if (h) out.push(h); }
    out.push(...await speedRows(p), ...contextRows(p));
    // GAP-8 (handedits.mjs): a generated file edited by hand is no longer regenerated - one row each (take it back / keep mine)
    for (const e of await handEdits(p.state)) if (!e.kept) out.push({ type: 'handedit', id: 'edit-' + path.basename(e.file), project: p.name, file: e.file.replace(/\\/g, '/'), created: e.edited, generated: e.generated,
      verdict: e.verdict, recommend: e.recommend, why: e.why, lines: e.lines, diff: e.diff,   // RM-35: what changed and who probably did it
      title: `${path.basename(e.file)} changed outside Norn: Norn has stopped updating it` });
    // OOTB-R2 N-5: runs held for a login that is down = ONE needs-you row per harness, carrying the command the human runs
    for (const h of loginHolds(p.state, items, { entryOf: x => p.executors?.[x] }))
      out.push({ type: 'login', id: 'login-' + h.harness, project: p.name, harness: h.harness, cls: h.cls, command: h.command, runs: h.runs, line: h.line, created: h.since,
        title: h.title });   // META-AUTH-VENDOR: a vendor hold names the incident and says no login is needed
    const ans = lazy(() => answerParts(p, s));   // inbox-live S2: read once per project, and only when a message waits
    const pa = new Map(possibleAnswers(items).map(x => [x.q, x]));   // META-Q-RECONCILE R1: the hint "already answered in DEC-m"
    // held-reply S1 (DIR-b-39): a check-in skips a held lane - the line under its question's waiting words names the holder instead
    const holdOnQ = q => { const h = holdOnLane(s.items, q, Date.now(), homeIdOf(p.state)?.bare_home); return h && { who: holdWho(h), until: h.until, why: h.why }; };
    // INBOX-REPLIES: + the source the options came from, the thread (owner messages, controller replies, revisions), the ruling to confirm;
    // inbox-thread S3: a seen mark is no message - it reaches the page in the line under the thread (reply.seen: who saw it, when)
    for (const q of items.filter(i => i.kind === 'question' && i.state === 'open')) { const w = unanswered(q); out.push({ type: 'question', id: q.id, project: p.name, lane: laneFrom(p, q.id, q.data.lane), ...foreign(p, s, q.id), title: q.data.title, body: q.data.body ?? null, options: q.data.options ?? [], recommend: q.data.recommend ?? null, class: q.data.class ?? null, created: q.created,
      origin: q.data.origin ?? null, thread: messagesOf(q), waiting: w.length, reply: w.length ? await ans().then(a => answererOf({ ...a, since: w[0].ts, seen: seenOf(q), why: a.why ?? (a.last && a.last.ts >= w[0].ts ? a.last.why ?? null : null), hold: holdOnQ(q) })) : null, proposal: rulingOf(q),
      ...(pa.has(q.id) ? { answered_by: { id: pa.get(q.id).dec, words: pa.get(q.id).words, why: pa.get(q.id).why } } : {}) }); }
    // inbox-thread S7 (the kept closed thread): a Q closed after the owner wrote in it, whose closing reply he has not seen (qthread.mjs
    // closingOf), stays a question here - resolved, with its answer and that reply - until his "Got it" (/api/answer seen); it needs him
    // like any question (terms.mjs isNeed: one count), and it is not also under Resolved
    const held = items.filter(i => i.kind === 'question' && closingOf(i));
    for (const q of held) out.push({ type: 'question', resolved: true, id: q.id, project: p.name, lane: laneFrom(p, q.id, q.data.lane), ...foreign(p, s, q.id), title: q.data.title, body: q.data.body ?? null,
      state: q.state, options: q.data.options ?? [], recommend: q.data.recommend ?? null, origin: q.data.origin ?? null, created: q.created, updated: q.updated, answer: q.answer,
      thread: messagesOf(q), closing: closingOf(q), waiting: 0, reply: null, proposal: null });
    // META-TEND P3: the repeat detector's approval cards (one per cluster, ranked): approve = a directive the check-in turns into a brief
    for (const c of await enforceCardsAsync(p.state, s.items)) out.push({ type: 'enforce', id: c.id, project: p.name, title: c.why, card: c, approve: c.approve, asked: c.asked, created: null });
    // META-TEND P5: the vendor audit's hunks - one card each (accept = a decision + a directive: the check-in applies it; decline = a decision)
    for (const c of auditsView(p, s.items).cards) out.push({ type: 'audit', id: c.id, project: p.name, title: c.why, card: c, created: null });
    // the fixer's result: one card per run (every file, every hunk; Apply all / Skip this file / Discard)
    for (const c of fixCards(s.items, { batch: fixBatch(policyOf(p).policy), root: p.root })) out.push({ type: 'fixresult', id: c.run, project: p.name, title: `Fixer result ${c.run}: ${c.n} hunk(s) in ${c.files.length} file(s)`, card: c, created: c.created });
    // INBOX-REPLIES: the Resolved view - answered / applied Qs, newest first, each with its thread kept (for information: never a need)
    for (const q of items.filter(i => i.kind === 'question' && ['answered', 'applied'].includes(i.state) && !held.includes(i)).sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, RESOLVED_MAX))
      out.push({ type: 'resolved', id: q.id, project: p.name, lane: q.data.lane, title: q.data.title, state: q.state, options: q.data.options ?? [], origin: q.data.origin ?? null, answer: q.answer, thread: messagesOf(q), updated: q.updated });
    // the world's needs (worldOf): the rows that need the owner, by the lane they name - a lane with one is in Needs you
    const needs = {}; for (const i of out) if (i.lane && isNeed(i)) (needs[i.lane] ??= []).push(i.id);
    laneNeeds.set(p.name, needs);
    return out;
  }
  // RM-30 S1: what the prose renderer (prose.mjs) needs per project: its lane names, its GitHub repo (PR / commit links; the origin is
  // read once per root, by the refresher: a GET before its answer links nothing) and the Docs key of each path the Inbox texts name that the Docs reader can show (a scan row or a project doc)
  const repoOf = new Map();
  const repoSlug = p => repoOf.get(p.root) ?? null;
  const repoRead = p => { if (!repoOf.has(p.root)) repoOf.set(p.root, kid('git', ['-C', p.root || '.', 'remote', 'get-url', 'origin'], { timeout: 5000 }).then(out => githubRepo(String(out).trim()), () => null)); };
  async function proseOf(p, items) {
    const home = homeIdOf(p.state)?.id, lanes = Object.values((await stAsync(p)).items).filter(i => i.kind === 'lane').map(i => laneNameIn(i.id, home));
    const texts = items.flatMap(i => [i.body, i.title, i.why, i.answer?.text, i.recommend?.why, i.file && `\`${i.file}\``, i.card?.why, ...(i.options || []).flatMap(o => [o.text ?? o.t, o.cost ?? o.c])]).filter(x => typeof x === 'string');
    const want = [...new Set(texts.flatMap(pathsIn))], docs = {};
    if (want.length) {
      const rows = [...(insCache(p).v?.rows || []).filter(r => r.exists).map(r => ({ key: r.id, path: r.path })), ...docsList(p).filter(d => d.exists).map(d => ({ key: docKey(d.i), path: d.path }))];
      const byPath = new Map(rows.map(r => [fwdLow(r.path), r.key])), byName = new Map();
      for (const r of rows) { const b = path.posix.basename(fwdLow(r.path)); byName.set(b, byName.has(b) ? null : r.key); }   // a name two files share opens neither
      for (const w of want) { const k = /[\\/]/.test(w) ? byPath.get(fwdLow(path.resolve(p.root || '.', w))) : byName.get(w.toLowerCase()); if (k) docs[w] = k; }
    }
    return { lanes, repo: await repoSlug(p), docs };
  }
  // lane-state S2a (PLAN 2.1): the dashboard's world for lanestate.mjs, all from memory - the request's fold and primed files and the
  // children's last answers (the deliverables rows, the fill walk's rows, the roadmap tree): never a child, git or a wait. A source
  // not in yet is null and the state says "not read yet" for it. lanesState keeps its rows while the inputs are the SAME objects, so
  // each part is kept until its own source changes (keepW; the two record folds by the store's memo), and a request builds its world
  // once. needs = the Inbox's rows that name a lane, as inbox(p) last left them: only some requests build the Inbox, and a world
  // that differed by caller would compute every lane anew each time two pages took turns
  const worlds = new Map(), laneNeeds = new Map(), snapWorlds = new WeakMap(), NO_AWAY = {};   // p.state -> { part: { k, v } }; p.name -> { lane: [ids] }
  let dlvsN = 0;
  const keepW = (p, part, k, fn) => { const m = worlds.get(p.state) ?? worlds.set(p.state, {}).get(p.state); if (m[part]?.k !== k) m[part] = { k, v: fn() }; return m[part].v; };
  function awayOf(p) {
    const out = {};
    for (const [k, kind] of [['runs', 'run'], ['dlvs', 'deliverable']]) for (const x of copyItems(p.state, kind)) (out[x.home] ??= { runs: [], dlvs: [] })[k].push(x);
    return out;
  }
  function worldOf(p) {
    const sn = snap.getStore(), kept = sn && (snapWorlds.get(sn) ?? snapWorlds.set(sn, new Map()).get(sn)); if (kept?.has(p.state)) return kept.get(p.state);
    const now = Date.now(), s = st(p), home = homeIdOf(p.state), runs = runsOf(s), running = runs.filter(r => r.state === 'running'), abs = f => path.resolve(p.state, f), dir = path.resolve(p.state);
    const dl = dlv.get(p.name), pl = runs.some(r => r.state === 'queued' && r.data?.lane) ? planOf(p) : null, tree = rmEntry(p).val, hooks = hoHooks(p), cpu = lazy(() => sweptCpu(p.state, { read: readJsonS }));
    // a stale beat is only late when runs.hbLate finds the supervisor alive and busy (no .hb yet: since the run's start, as the sweep
    // reads it); talked matters to a hand-off resume alone (handoffs.mjs handoffOf)
    const live = Object.fromEntries(running.map(r => { const age = now - (statS(hbPath(p.state, r.id))?.mtimeMs ?? Date.parse(r.created));
      return [r.id, { hb_age_ms: age, late: age > STALE_MS ? hbLate(p.state, r, { age, cpu: cpu() }) ?? null : null, talked: r.data.resume_of ? hooks.talked(r.id) : true }]; }));
    const notes = {}, briefs = {}, asks = {};
    for (const { data: d } of running) {
      const n = d.notes ? readText(abs(d.notes)) : null, b = d.brief ? readText(abs(d.brief)) : null;
      if (n !== null) notes[abs(d.notes)] = { text: n, mtime: new Date(statS(abs(d.notes))?.mtimeMs ?? 0).toISOString() };
      if (b !== null) briefs[abs(d.brief)] = b;
    }
    // before the first Inbox of this project: the lanes' open questions (lanestate.mjs laneWorld's needs)
    if (!laneNeeds.has(p.name)) for (const q of Object.values(s.items)) if (q.kind === 'question' && q.state === 'open' && q.data?.lane) (asks[q.data.lane] ??= []).push(q.id);
    const text = readText(branchesFile(p.state)), away = memo(`lanes away ${dir}`, () => awayOf(p)), dlvs = memo(`lanes dlvs ${dir}`, () => loadDeliverables(p.state));
    // the PR rows' inputs: the deliverables (a new fold object when they change: its number here) and the two files GitHub's answers live in
    const prKey = `${keepW(p, 'dlvs_n', dlvs, () => ++dlvsN)}|${dl?.at ?? ''}|${readText(prFile(p.state))}|${readText(path.join(p.state, AUTO_FILE))}`;
    const w = { now, home, items: s.items, holds: {}, conflicts: {}, live, policy: lanePolicy(policyOf(p).policy), pause: pauseOfP(p), needs: laneNeeds.get(p.name) ?? asks,
      dlvs, away: Object.keys(away).length ? away : NO_AWAY,
      git: keepW(p, 'git', text, () => { let br = null; try { br = JSON.parse(text); } catch { /* not scanned yet, or torn mid-write: not read */ }
        return br?.at ? { at: br.at, runs: br.runs ?? {}, branches: br.refs ?? [], worktrees: br.worktrees ?? [] } : null; }),
      // GitHub's answer per deliverable with a PR, each as old as the tick's ask (deliverables.mjs prRows: STATUS.md and every reader of a
      // state dir get the same rows, S6); install / installed = the project's target is an install and its receipt has this work (the
      // deliverables child's rows, git: the PR track's fourth pip, lanestate.mjs whereOf) - a row with no PR state is "not read"
      dlv_rows: keepW(p, 'dlv_rows', prKey, () => { const rows = prRows(p.state, dlvs);
        for (const r of dl?.val?.rows ?? []) if (r.pr) rows[r.id] = { ...rows[r.id], install: r.target === 'install', installed: r.state === 'installed' };
        return { rows }; }),
      // the fill walk's rows, asked for only while a lane has a queued run (planOf notes that a page wants the plan; the refresher runs it)
      queue: pl?.upnext ? keepW(p, 'queue', plans.get(p.name).at, () => ({ at: new Date(plans.get(p.name).at).toISOString(), rows: Object.fromEntries(pl.upnext.filter(u => u.terms).map(u => [u.id, { ready: u.ready, terms: u.terms }])) })) : null,
      roadmap: tree && !tree.error ? keepW(p, 'roadmap', tree, () => roadmapLeft(itemsOf(tree), home?.id ?? null)) : null,
      paths: readJsonS(lanePathsFile(p.state)), probe: readJsonS(laneRulesFile(p.state)),
      notes: keepW(p, 'notes', JSON.stringify(notes), () => notes), briefs: keepW(p, 'briefs', JSON.stringify(briefs), () => briefs) };
    kept?.set(p.state, w); return w;
  }
  // the Lanes rows of one project: lanes.mjs laneRows over the world, + what only the dashboard knows - the project, another home's
  // chip and pending events, the overlap cache's chips (the tick / a lane start refresh it; never a fetch here) and the predicted
  // cross-home conflicts, the subject run's Pause / pausing / Resume (RM-37). o: laneRows' { all, pick }
  function rowsOf(p, o = {}) {
    const ov = overlapOn(policyOf(p).policy) ? readJsonS(overlapFile(p.state))?.lanes || {} : {}, s = st(p), pz = l => pauseState(s.items[l.run]);
    return laneRows(worldOf(p), { ...o, fixes: fixFacts(p.state) }).map(l => ({ ...l, project: p.name, ...foreign(p, s, l.id), ...(l.run_state === 'running' && ov[l.name]?.overlaps?.length ? { overlap: ov[l.name].overlaps } : {}), ...(ov[l.name]?.conflicts?.length ? { conflicts: ov[l.name].conflicts } : {}), ...(pz(l) ? { pause: pz(l) } : {}) }));
  }
  // gap #9: API billing only - one project's $ per lane: today / 7 days / to date (ended runs = the CLI's figure, running = a live estimate)
  const apiOn = ps => billingOf(policyOf(ps[0]))?.type === 'api';
  // dash-speed S13: the API-billing spend ($ of the last 24 h on the strip, $ per lane on the Lanes rows) is kept: a request reads the
  // last figures and never computes them - billing.mjs reads runs.jsonl whole and sync on each change of it, which was 1 strip or
  // Lanes answer in 10 while runs worked. The refresher computes them: while a page read them in the last minute within
  // o.spendStaleMs (5 s) of a records change (a new fold object: a run that just ended) and else every o.spendMs (15 s); with no
  // reader once a minute, so the first answer after a pause is at most that old. Only a key's first ask waits, for the one
  // computation the refresher's snapshot runs. spendDay walked every running run's transcript
  // search, sync, in each /api/strip: 210 ms of its 390. txSeed makes that search a few lookups: livecost.mjs's sync findTranscript
  // walks the projects dir's listing in order and stops at its first hit, so the folders of the running runs' known transcripts go
  // first in this snapshot's listing (the order of a directory listing means nothing).
  const spends = new Map();   // key -> { val, at (0: the first computation runs), folds, want, fn, first }
  const foldsNow = () => projects.map(p => stCached(p));
  async function txSeed() { if (!projectsDir) return; const live = projects.flatMap(p => runsOf(stCached(p)).filter(r => r.state === 'running')); await txFind(live);
    const first = new Set(live.map(r => txs.get(r.data?.session_id)?.file).filter(Boolean).map(f => path.basename(path.dirname(f)))), ds = await readdirA(projectsDir);
    snap.getStore()?.dirs.set(snapKey(projectsDir), [...ds.filter(d => first.has(d.name)), ...ds.filter(d => !first.has(d.name))]); }
  async function spendStep(c) { try { await txSeed(); c.val = c.fn(); c.folds = foldsNow(); } finally { c.at = Date.now(); } }
  function spendCached(key, fn) { let c = spends.get(key);
    if (!c) { spends.set(key, c = { val: null, at: 0, folds: [], want: 0, fn }); c.first = asRefresher(() => spendStep(c)).catch(e => { spends.delete(key); throw e; }); }   // a first computation that threw is its asker's error: the next ask starts over
    c.want = Date.now(); c.fn = fn; return c.first.then(() => c.val); }
  /** the refresher's step */
  async function refreshSpend() { for (const c of spends.values()) { const now = Date.now(), same = c.folds.length === projects.length && foldsNow().every((f, i) => f === c.folds[i]);
    if (!c.at || now - c.at < (now - c.want > 60000 ? 60000 : same ? (o.spendMs ?? 15000) : (o.spendStaleMs ?? 5000))) continue;
    await spendStep(c).catch(() => { /* the last figures stand (a log torn mid-append): asked again at its next turn, and the refresher's other steps still run */ }); } }
  const spendOf = p => spendCached('lanes|' + p.state, () => spendBreakdown(path.dirname(p.state), { projectsDir, projects: [path.basename(p.state)] })[0] ?? { project: p.name, chats: { today: 0, week: 0 }, lanes: [] });
  // RM-34: each Lanes row's driver (purpose.mjs: the objective + where it is written); the briefs it reads are primed by primeBriefs
  const briefsDirOf = p => path.resolve(p.briefs_dir || path.join(p.state, 'briefs'));
  const briefHead = f => (readText(f) ?? '').split(/\r?\n/).find(l => /^#/.test(l)) ?? null;
  // dash-speed S13: only the named lanes' briefs, and only those whose driver is not kept yet (drvOf): a kept row reads no brief
  const primeBriefs = (p, names) => { const m = drvOf(p), ix = ixOf(p); return prime({ files: names.filter(n => !m.by.has(n)).flatMap(n => laneBriefFiles(n, null, briefsDirOf(p), ix)) }); };
  // MAIL-29: its type (purpose.mjs laneType) and where its output goes (laneOutput: a PR to the repo of its newest deliverable row, the
  // child process's cache, never git here; where that work is now is the lane's state, never said here), the branch tips' subjects as
  // the commit-type signal, documents to the run's notes folder
  const notesOf = (p, lane, ix) => {
    const n = ix.runs(lane).filter(r => r.data.notes).sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }))[0]?.data.notes;
    const dir = n ? (/\.md$/i.test(n) ? path.dirname(n) : n) : path.join(p.state, 'notes', lane), rel = path.relative(path.resolve(p.root || path.dirname(p.state)), path.resolve(dir));
    return (rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : dir).replace(/\\/g, '/') + '/';
  };
  // dash-speed S13: a row's driver, type and output are computed once per change, not per answer (laneDriver + laneType over norn's 298
  // lanes were 380 ms of every /api/lanes): kept per fold (a records change folds a NEW object), deliverables answer (its sig) and briefs
  // folder (its mtime: a brief written or removed). A brief edited in place shows at the next records change.
  const drv = new WeakMap();
  const drvOf = p => { const s = st(p), key = `${dlv.get(p.name)?.sig ?? ''}|${statS(briefsDirOf(p))?.mtimeMs ?? ''}`; let m = drv.get(s); if (m?.key !== key) drv.set(s, m = { key, by: new Map() }); return m; };
  function withDriver(p, rows) {
    const m = drvOf(p), dl = deliverablesOf(p).rows || []; let o = null;   // o: built on the first miss only
    return rows.map(l => { const dv = dl.filter(r => r.lane === l.name); let c = m.by.get(l.name);
      if (!c) { o ??= { items: st(p).items, ix: ixOf(p), roadmap: loadRoadmap(p.state), briefTitle: briefHead, briefsDir: briefsDirOf(p), project: p.name };
        const lane_type = laneType(l.name, { ...o, commits: dv.map(r => r.subject).filter(Boolean) });
        m.by.set(l.name, c = { driver: laneDriver(l.name, o), lane_type, output: laneOutput(lane_type.type, { deliverables: dv, notes: notesOf(p, l.name, o.ix), repo: p.root ? path.basename(p.root) : null }) }); }
      return { ...l, driver: c.driver, lane_type: c.lane_type, output: c.output }; });
  }
  // RM-39: each run's progress against its brief, pace, why slow and alarms in words (progress.mjs). The files are read on
  // fs.promises first (the brief, NOTES, every session's transcript - tailed into the shared cache under its own key), then the
  // derivation runs on what was read. CPU = the os.cpus() deltas between two samples, null before the second. dash-speed S6: a timer
  // samples every o.cpuMs (15 s) and appends to cpu.jsonl on fs.promises; a GET only reads cpuPct. Sampled inside the GET, the sample
  // and its sync append + trim ran in every lanes / agents / home / overview answer once per 15 s. Not more often: os.cpus() costs
  // real time on a loaded Windows box (a browser test saw 2 s of it in 23 s, unthrottled)
  let cpuPrev = null, cpuPct = null;
  const cpuSample = () => {
    const t = os.cpus().reduce((s, c) => { const x = c.times; s.idle += x.idle; s.all += x.user + x.nice + x.sys + x.idle + x.irq; return s; }, { idle: 0, all: 0 });
    if (cpuPrev && t.all > cpuPrev.all) { cpuPct = 100 * (1 - (t.idle - cpuPrev.idle) / (t.all - cpuPrev.all)); if (metaRootDir) track(noteCpuA(cpuPct, 'dash', { file: cpuLogFile(metaRootDir) })); }   // close() awaits it
    cpuPrev = t;
  };
  cpuSample(); const cpuTimer = setInterval(cpuSample, o.cpuMs ?? 15000); cpuTimer.unref?.();
  // a run that reads "stalled" may be in one long background test: its live child processes say so (progress.mjs testRunning). The
  // listing costs seconds on Windows, so it is never awaited: a stalled run starts a refresh (at most every 30 s) and the next read
  // of the dash uses it (null at first, like the CPU sample)
  let procsAt = 0, procsNow = null, procsBusy = false;
  // S13: a request only says it wants the listing (procsWant) and reads the last one; the refresher's tick takes it (sampleAgents)
  let procsWant = 0;
  const procsSample = () => { procsWant = Date.now(); return procsNow; };
  // the header's worker pool (UI redesign item 1): the Claude Code / Codex CLI sessions on this machine, Norn's and the others
  // (agentprocs.mjs), from a listing taken in the background at most once a minute (it also refreshes procsSample's); a request
  // reads the last count (null until the first lands). Norn's pids: every project's live run heartbeats + this dashboard. A test
  // never lists the machine's real processes (its fixture injects o.listProcs). S13: the listing is a process start (PowerShell on
  // Windows), so the refresher takes it, never a request: /api/strip made 1-2 starts a minute through agentsSample
  const listAgents = o.listProcs ?? (testOwner(o.env ?? process.env) ? null : listProcsAsync);
  // header-agents S2: a sample that is not there says why (agentsWhy: the listing off in a test, not taken yet = null, the failed
  // sample's error) - the live dashboard's count stayed null for good with no reason: hb/ holds the supervisor's `.sweep` stamp
  // (no JSON), its parse threw inside the read's own handler and sank every sample. So: only the *.hb files, each parsed on its own.
  let agentsAt = 0, agentsNow = null, agentsBusy = false, agentsWhy = listAgents ? null : 'process listing is off in a test';
  const hbPids = async p => { const dir = path.join(p.state, 'hb'), names = (await fs.promises.readdir(dir).catch(() => [])).filter(n => n.endsWith('.hb'));
    return (await Promise.all(names.map(n => fs.promises.readFile(path.join(dir, n), 'utf8').then(x => { const h = JSON.parse(x); return [h?.pid, h?.supervisor_pid]; }).catch(() => [])))).flat().filter(Number.isInteger); };
  const agentsSample = () => agentsNow;
  /** the refresher's step: the agents listing once a minute; between two, the plain listing a stalled run asked for, at most every 30 s */
  function sampleAgents() {
    if (listAgents && !agentsBusy && Date.now() - agentsAt >= 60000) {
      agentsBusy = true;
      Promise.all([listAgents(), Promise.all(projects.map(hbPids))]).then(([ps, pids]) => {
        if (!ps.length) throw new Error('the process listing came back empty');   // listProcsAsync's answer to a failed listing: no counted zero
        agentsNow = agentSessions(ps, { norn: new Set([process.pid, ...pids.flat()]) }); agentsWhy = null; procsNow = ps; procsAt = Date.now(); })
        .catch(e => { agentsWhy = `the sample failed: ${e?.message ?? e}`; /* the pool keeps the last count; the next tick a minute on lists again */ }).finally(() => { agentsAt = Date.now(); agentsBusy = false; });
    } else if (!procsBusy && procsWant > procsAt && Date.now() - procsAt >= 30000) { procsBusy = true; listProcsAsync().then(ps => { procsNow = ps; procsAt = Date.now(); procsBusy = false; }); }
  }
  /** the sample as headcount.mjs takes it: { sample, why, at (when it was last taken or last failed) } */
  const agentsState = () => { const sample = agentsSample(); return { sample, why: agentsWhy, at: agentsAt ? new Date(agentsAt).toISOString() : null }; };
  // remote-header S1 (PLAN section 1): phone access's state. reach.mjs folds the sample; it is taken here, kept in memory and sent on
  // /api/strip as `reach` by agentsSample's rule: a strip request that finds it older than 60 s starts one in the background and answers
  // with the last, one at a time - no page open, no strip request, no tailscale call. A sample = `status --json` and `serve status --json`
  // side by side (execFile, about 3 s) + one self-probe of the address when rows 2-8 pass. /api/remote?fresh=1 waits for one (8 s at
  // most; one younger than 5 s is reused). A test never runs this machine's tailscale: off under the test owner unless META_TAILSCALE
  // names a fake (o.reachProbe stands in for the probe there). Read-only: no command that changes anything.
  const reachEnv = o.env ?? process.env, reachOn = !!reachEnv.META_TAILSCALE || !testOwner(reachEnv);
  const reachProbe = o.reachProbe ?? (async url => { const t = performance.now(), ms = () => Math.round(performance.now() - t);
    try { const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(4000) }); return r.status === 200 ? { ok: true, ms: ms() } : { ok: false, ms: ms(), error: `${r.status} ${(await r.text()).slice(0, 80)}` }; }
    catch (e) { return { ok: false, ms: ms(), error: e?.cause?.code ?? (e?.name === 'TimeoutError' ? 'no answer in 4 s' : e?.cause?.message ?? e?.message ?? String(e)) }; } });
  let reachNow = null, reachAt = 0, reachBusy = null;
  const reachTake = () => reachBusy ??= (async () => {
    await new Promise(setImmediate);   // the strip answer goes first: finding the exe stats files
    const exe = findTailscale(reachEnv), ts = args => (exe ? tailscaleA(exe, args, { env: reachEnv, kids }) : null);
    const [s, v] = await Promise.all([ts(['status', '--json']), ts(['serve', 'status', '--json'])]), status = s?.status === 0 ? statusOf(s.out) : null;
    const f = { remote: machine.dash?.remote ?? null, port: machine.dash?.port ?? 8737, exe, status, serve: v?.status === 0 ? serveOf(v.out, status?.host ?? null) : null, paired: pairing?.list().length ?? 0, at: Date.now() };
    const r = reachOf(f); reachNow = r.probe && !closing ? reachOf({ ...f, probe: await reachProbe(r.probe) }) : r;
  })().catch(() => { /* reachOf folds every answer; a throw keeps the last sample, the next strip a minute on asks again */ }).finally(() => { reachAt = Date.now(); reachBusy = null; });
  const reachStrip = () => { if (reachOn && !closing && !reachBusy && Date.now() - reachAt >= 60000) reachTake(); return reachNow && { state: reachNow.state, tone: reachNow.tone, words: reachNow.words, at: reachNow.at }; };
  const reachFresh = async () => { if (reachBusy || (reachOn && !closing && Date.now() - reachAt >= 5000)) await Promise.race([reachBusy ?? reachTake(), new Promise(r => setTimeout(r, 8000).unref())]); return reachNow; };
  const PKEY = '\u0000progress:', pview = f => ({ get: () => cache.get(PKEY + f), set: (_f, v) => cache.set(PKEY + f, v) });
  // dash-speed S13: a session's transcript is found once. findTranscript stats <sid>.jsonl under every folder of the Claude projects dir
  // (511 on home b), and the run tree, the speed line, the progress line and the spend each asked per run, per answer: most of
  // /api/agents' time, a fifth of /api/lanes'. A found path is kept (a transcript never moves); a running run's miss is asked again at
  // most every 5 s, an ended run's never. txRun hands a run to those readers with the path as data.transcript, the field they read first.
  const txs = new Map();   // session id -> { file } | { at (the miss), final }
  const txNeeds = r => r?.kind === 'run' && !!r.data?.session_id && !r.end?.transcript && !r.data.transcript && !['cli', 'agy', 'codex'].includes(runHarness(r.data));
  const txFind = runs => Promise.all(runs.filter(txNeeds).map(async r => { const sid = r.data.session_id, c = txs.get(sid);
    if (c && (c.file || c.final || Date.now() - c.at < 5000)) return;
    const f = await findTranscriptA(projectsDir, sid); txs.set(sid, f ? { file: f } : { at: Date.now(), final: r.state !== 'running' }); }));
  const txRun = r => { const f = txNeeds(r) ? txs.get(r.data.session_id)?.file : null; return f ? { ...r, data: { ...r.data, transcript: f } } : r; };
  const transcriptOf = async r => r.end?.transcript || r.data?.transcript || (txNeeds(r) ? (await txFind([r]), txs.get(r.data.session_id)?.file ?? null) : null);
  /** run id -> its progress, for the worker runs among ids (a run with a brief and a lane); ctxOf(id) = its context now | null */
  async function progressOf(p, ids, ctxOf = () => null) {
    const items = st(p).items, rs = [...new Set(ids)].map(id => items[id]).filter(r => r?.kind === 'run' && r.data?.brief && r.data.lane && r.data.role !== 'helper');
    if (!rs.length) return new Map();
    const sess = new Map(rs.map(r => [r.id, sessionsOf(r, items)])), files = new Map();
    await Promise.all([prime({ files: rs.flatMap(r => [r.data.brief, r.data.notes].filter(Boolean)) }),
      ...[...new Set([...sess.values()].flat())].map(async r => { const f = await transcriptOf(r); if (f) { files.set(r.id, f); await tailA(f, pview(f), workInit, onWork); } })]);
    // subfeed SUB1: a running run's subagents with the folds of their own transcripts - their moves and tests are the run's (runProgress subs)
    const subs = new Map(await Promise.all(rs.filter(r => r.state === 'running' && files.has(r.id)).map(async r => [r.id, await subWorkA(files.get(r.id), cache)])));
    let mails = [];
    try { mails = Object.values(loadMail(p.state)); } catch { mails = []; }
    const gc = guardChips(p.state), cpu = cpuPct, out = new Map();
    for (const r of rs) {
      const work = mergeWork(sess.get(r.id).map(x => files.has(x.id) ? cache.get(PKEY + files.get(x.id)) : null));
      // notes_at: the notes speak for a running run only when written since it started (progress.mjs runProgress, lane-state S4a)
      const o = { runs: items, brief: readText(r.data.brief), notes: r.data.notes ? readText(r.data.notes) : null, notes_at: r.data.notes ? statS(r.data.notes)?.mtimeMs ?? null : null, work, subs: subs.get(r.id) ?? [], cpu, ctx: ctxOf(r.id),
        mails: mails.filter(m => m.data?.to === `lane:${r.data.lane}`), guard: gc.get(r.id) || [] };
      let g = runProgress(r, o);
      if (g.pace.state === 'stalled') {   // the run's pid (its heartbeat) + the process sample: a background test is activity
        const procs = procsSample(), pid = procs ? await fs.promises.readFile(hbPath(p.state, r.id), 'utf8').then(t => JSON.parse(t).pid, () => null) : null;
        if (procs && Number.isInteger(pid)) g = runProgress(r, { ...o, procs, pid });
      }
      out.set(r.id, g);
    }
    return out;
  }
  // lane-state S2b: only a running subject run has progress of its own on the row (runProgress: its pace, what it is doing, why slow).
  // An ended or queued run's count is the state's progress fact, and where the lane's work is its work and delivery facts (row.said):
  // no closure and no ended run's line ("stopped at 3 of 3") of another reader beside the state
  async function withCards(p, rows) {
    const pg = await progressOf(p, rows.filter(l => l.run_state === 'running').map(l => l.run).filter(Boolean));
    return rows.map(l => { const g = pg.get(l.run); return { ...l, ...(g ? { progress: g } : {}), card: cardOf({ ...l, stage: l.st.stage }, g) }; });
  }
  /**
   * GET /api/lane?project=&lane=: a lane's details - its Findings (the last 'Summary for the owner' of its NOTES.md, verbatim), its
   * Outputs (every file under its notes folder, grouped, with size, time and the run that wrote it; a file opens in the Docs reader
   * by its path - pathDoc / GET /api/file, the one path guard), the plan's decision and where each stage is now, the owner questions
   * on the lane with their answers, every PR it produced, its state (`st`: lanestate.mjs laneState, `line`: its one line, as on its
   * row), and of its subject run, once ended, its own last summary line and the background work its CLI cut off
   */
  async function laneDetail(p, lane) {
    const items = st(p).items;
    if (!items[laneId(lane, p.state)]) throw fail(404, `No lane ${lane}`);
    const s = lanesState(worldOf(p), { all: true }).find(x => x.lane === lane), dir = notesDirOf(p.state, lane, items), runs = laneRuns(lane, items), r = items[s.run] ?? null, o = outcomeOf(r);
    const notesFile = [path.join(dir, 'NOTES.md'), r?.data.notes].filter(Boolean);
    await Promise.all([primeProposals(items), prime({ files: notesFile })]);
    const R = loadRoadmap(p.state), files = await walkOutputs(dir), dl = deliverablesOf(p).rows || [], prop = proposalsOf(items, R, { all: true }).find(x => x.lane === lane) ?? null;
    const notes = notesFile.map(readText).find(t => t !== null) ?? null;
    const written = ['no-result', 'crash', 'lost', 'killed'].includes(o) ? files.filter(f => Date.parse(f.mtime) >= Date.parse(r.created) - 60e3) : [];
    return { project: p.name, lane, dir: dir.split(path.sep).join('/'), findings: ownerSummary(notes), outputs: groupOutputs(files, runs), plan: lanePlan(prop, { items, R, rows: dl }),
      asks: laneAsks(items, lane), prs: lanePrs(dl, lane), st: s, line: stateLine(s), status_line: o ? r.end?.summary ?? summaryLine(notes) : null, cutoff: r?.end?.cutoff ?? null, written: written.map(f => f.rel),
      runs: runs.sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true })).map(x => ({ id: x.id, stage: x.data.stage ?? null, state: x.state, outcome: outcomeOf(x), cutoff: x.end?.cutoff ?? null })) };
  }
  // o: laneRows' { all, pick } - which lanes get rows (dash-speed S13: the archived ones, or every other); their briefs primed first
  async function lanesWithSpend(ps, o) {
    const rows = sortLanes((await Promise.all(ps.map(async p => { const ls = rowsOf(p, o); await primeBriefs(p, ls.map(l => l.name)); return withDriver(p, ls); }))).flat());   // RM-19 S1: one order across projects; the page filters
    if (!apiOn(ps)) return rows;
    const by = new Map((await Promise.all(ps.map(async p => (await spendOf(p)).lanes.map(g => [`${p.name}|${g.lane}`, g])))).flat());
    return rows.map(l => { const g = by.get(`${l.project}|${l.name}`); return { ...l, usd: g ? { total: g.total, live: g.live, runs: g.runs } : { total: 0, live: 0, runs: 0 } }; });
  }
  async function agents(p, win, { homes = false, part = null, cl = null } = {}) {   // homes: + the other homes' runs (the Runs page; the map keeps its own); part: RUN_PARTS
    const m = policyOf(p);
    const gc = guardChips(p.state);   // META-GUARD R1: the open / ruled usage alarms of a run = chips on its node
    const all = runsOf(st(p)); await txFind(all.filter(r => r.state === 'running' || (part !== 'live' && Date.now() - Date.parse(r.updated) <= (win || 7200000)))); const runs = all.map(txRun), byId = new Map(runs.map(r => [r.id, r]));
    // META-CHECKIN-GUARDS R1: the moves a guard refused this run (its run `refuse` events) - a plain row each on the tab
    const refused = id => (byId.get(id)?.history || []).filter(h => h.ev === 'refuse').map(h => ({ ts: h.ts, guard: h.data.guard, words: GUARD_WORDS[h.data.guard] ?? h.data.guard, why: h.data.why, lane: h.data.lane ?? null, stage: h.data.stage ?? null, answers: h.data.answers ?? null }));
    await primeAgents(runs, { projectsDir, codexDir, cache, window: win, part });   // META-DASH-ASYNC R1: the tree's files on fs.promises first
    const tree = agentsTree(runs, { projectsDir, codexDir, cache, window: win, part, policy: m.policy, wrote: wroteHandoff(p) });
    // RM-39: a worker run's progress line + the lane overview card on its Lane cell (the lane's row data, this run's progress)
    const pg = await progressOf(p, tree.map(n => n.id), id => tree.find(n => n.id === id)?.ctx ?? null), names = new Set(tree.map(n => n.lane).filter(Boolean));
    await primeBriefs(p, [...names]);   // the lane card's driver reads the lanes' briefs: on fs.promises first
    const rows = new Map(names.size ? withDriver(p, rowsOf(p, { all: true, pick: (_l, name) => names.has(name) })).map(l => [l.name, l]) : []);
    // RM-46 S3: the other homes' runs from their read-only copies - running, queued, or ended inside the window; no feed, no actions
    const now = Date.now(), away = (homes ? await copyItemsAsync(p.state, 'run') : []).filter(r => (r.state === 'running' || r.state === 'queued' ? part !== 'history' : part !== 'live' && (!win || now - Date.parse(r.updated) <= win)))
      .map(r => ({ id: r.id, ...doerOf(r), kind: r.data.kind ?? 'worker', role: r.data.role ?? null, executor: r.data.executor ?? null, model: r.data.model ?? null, effort: r.data.effort ?? null,
        lane: r.data.lane ?? null, stage: r.data.stage ?? null, state: r.state, outcome: r.state === 'exited' ? r.history.findLast(h => h.ev === 'end')?.data?.outcome ?? null : null,
        ...(stopSaid(r) ? { stop: stopSaid(r) } : {}), started: r.created, ended: r.state === 'running' || r.state === 'queued' ? null : r.updated, project: p.name, home: r.home, readonly: true, children: [] }));
    // worker-speed: a worker run's tok/s and wall split (a live one: its last 10 min) - the same transcript tail, its own cache key;
    // subfeed SUB1: its subagents' requests and tool time counted in (subagents.mjs teamSpeedA), so a delegating run is not 100 % idle
    const sp = new Map(await Promise.all(tree.filter(n => isWorker(byId.get(n.id))).map(async n => [n.id, await teamSpeedA(byId.get(n.id), { projectsDir, cache, now })])));
    const speedOf = id => { const s = sp.get(id), w = s?.last10 ?? s; return s?.requests ? { line: speedWords(w), rolling: !!s.last10, tok_s: w.tok_s, pct: w.pct } : null; };
    // lane_acts: what can be done to the run's lane (lanestate.mjs `acts`; an archived lane has no row here and no act) - its
    // finished run row offers Archive lane: an act, never advice
    const cx = cl ?? await closureCtx(p), acts = new Map(lanesState(worldOf(p)).map(x => [x.lane, x.acts])), closureOf = n => { const r = byId.get(n.id), c = isWorker(r) ? runClosure(r, cx) : null;
      return c ? { closure: c, ...(acts.get(r.data?.lane)?.length ? { lane_acts: acts.get(r.data.lane) } : {}) } : {}; };
    return [...tree.map(n => { const rf = refused(n.id), g = pg.get(n.id), pz = pauseState(byId.get(n.id)), l = n.lane && n.kind !== 'checkin' ? rows.get(n.lane) : null, v = speedOf(n.id);
      return { ...n, ...(stopSaid(byId.get(n.id)) ? { stop: stopSaid(byId.get(n.id)) } : {}), project: p.name, ...(gc.has(n.id) ? { guard: gc.get(n.id) } : {}), ...(rf.length ? { refused: rf } : {}), ...(g ? { progress: g } : {}), ...(pz ? { pause: pz } : {}), ...(v ? { speed: v } : {}),
        ...(l ? { lane_card: cardOf({ ...l, stage: n.stage }, g) } : {}), ...closureOf(n) }; }), ...away];
  }
  // the Ledger tab (LEDGER-UX R1): `count` lines (default 100, max 2000) ending `offset` lines before the end ("show older" pages);
  // runs = the run ids the Runs page lists, so the tab links only those
  async function ledgerPage(p, url) {
    const n = url.searchParams.get('count'), o = url.searchParams.get('offset');
    const count = Math.min(2000, Math.max(1, Number.parseInt(n ?? '', 10) || 100)), offset = Math.max(0, Number.parseInt(o ?? '', 10) || 0);
    const all = p.ledger ? await tail(p.ledger, Infinity) : [], end = Math.max(0, all.length - offset), start = Math.max(0, end - count);
    const sync = await syncBlocks(p);
    const ledger = all.slice(start, end), prose = await proseOf(p, [{ body: ledger.join('\n') }]);   // the prose renderer's lanes / repo / Docs keys
    return { file: p.ledger ?? null, ledger, total: all.length, count, offset, more: start > 0, prose, ...sync };
  }
  // RM-46 S3 (SPEC sec. 8 S3): a synced project's Ledger page carries the Homes block (each other home's fetched head, the last fetch, lag,
  // clock offset) and the Claims block (work claims with the stale flag on this home's clock, the merge leader). Async git on the local
  // ledger repo only: the fetch is the sync loop's (S4), never the page's. {} when the project is not synced.
  const gitA = (dir, args, input) => new Promise(res => { const c = execFile('git', args, { env: { ...process.env, GIT_DIR: dir }, encoding: 'buffer', windowsHide: true, maxBuffer: 32 << 20 }, (e, out) => res(e ? null : out)); if (input !== undefined) c.stdin.end(input); });
  // cat-file --batch output -> [body string | null] in the order asked ("<sha> <type> <size>\n<body>\n" or "<name> missing\n")
  function batchBodies(buf) {
    const out = []; let i = 0;
    while (i < buf.length) { const nl = buf.indexOf(10, i), head = buf.subarray(i, nl).toString('utf8').split(' ');
      if (head[1] === 'missing' || head.length < 3) { out.push(null); i = nl + 1; continue; }
      const n = Number(head[2]); out.push(buf.subarray(nl + 1, nl + 1 + n).toString('utf8')); i = nl + 2 + n; }
    return out;
  }
  async function syncBlocks(p) {
    let home; try { home = JSON.parse(await readA(path.join(p.state, 'home.json'), 'null'))?.id; } catch { home = null; }
    const cfg = home ? ledgerConfig(machine, { metaRoot: metaRootDir ?? path.resolve(p.state, '..', '..') }) : null;
    if (!cfg) return {};
    const L = cfg.dir, now = Date.now(), s = await stAsync(p), newest = s.newest || {};
    let ft = {}; try { ft = JSON.parse(await readA(path.join(L, 'sync-fetch.json'), '{}')) || {}; } catch { /* a torn file: no fetch shown */ }
    const refs = String(await gitA(L, ['for-each-ref', '--format=%(refname:lstrip=3) %(objectname)', 'refs/sync/home/']) || '').split('\n').filter(Boolean).map(l => l.split(' '));
    const rows = await Promise.all(refs.filter(([h]) => h !== home).map(async ([h, head]) => {
      const m = (await fs.promises.stat(path.join(p.state, 'homes', h, 'records.jsonl')).catch(() => null))?.mtimeMs, ts = newest[h];
      return { home: h, head, lag_s: ts ? Math.max(0, Math.round((now - ts) / 1000)) : null, ahead_s: ts && m ? Math.max(0, Math.round((ts - m) / 1000)) : null };
    }));
    // the claims at the fetched tip: one ls-tree, one cat-file --batch; seen = this home's observer clock (S2b)
    const ls = String(await gitA(L, ['ls-tree', '-r', '-z', 'refs/sync/claims^{commit}']) || '').split('\0').filter(Boolean).map(l => { const [m, key] = l.split('\t'); return { sha: m.split(' ')[2], key }; })
      .filter(e => e.key.startsWith(`work/${p.name}/`) || e.key === leaderKey(p.name));
    const bodies = ls.length ? batchBodies(await gitA(L, ['cat-file', '--batch'], ls.map(e => e.sha).join('\n') + '\n') || Buffer.alloc(0)) : [];
    let seen = {}; try { seen = JSON.parse(await readA(path.join(p.state, 'sync', 'claims-seen.json'), '{}')) || {}; } catch { /* a torn file: nothing seen yet */ }
    const pol = policyOf(p).policy.sync, work = [];
    let leader = null;
    ls.forEach((e, i) => { let c; try { c = JSON.parse(bodies[i]); } catch { return; }
      if (e.key === leaderKey(p.name)) { leader = c; return; }
      if (c?.kind === 'work') work.push({ key: e.key, home: c.home, lane: c.lane, n: c.n, run: c.run ?? null, items: c.items || [], renewed_at: c.renewed_at, stale: c.home !== home && isStale(seen[e.key], c, now, pol) }); });
    return { homes: { home, fetched_at: ft.fetched_at ?? null, fetch_error: ft.fetch_error ?? null, rows }, claims: { work, leader } };
  }
  // NORN-UI-SYNC: Settings > Sync's state - this project solo or a home (home.json), machine.json ledger (the remote; the doorbell only as
  // on / off: the topic is a secret and never leaves the server), the last publish / fetch (the ledger dir's sync files, sync.mjs syncStatus's),
  // the other homes' lag (the Ledger page's Homes rows). version = machine.json's hash: the ledger form refuses a stale one (409). Async reads only.
  async function syncInfo(p) {
    const raw = machineFile ? await readA(machineFile, '') : '';
    let m = {}; try { m = JSON.parse(raw || '{}') || {}; } catch { m = {}; }
    const L = m.ledger || {}, h = homeIdOf(p.state), cfg = metaRootDir ? ledgerConfig(m, { metaRoot: metaRootDir, machineFile }) : null;
    const js = async f => { try { return JSON.parse(await readA(f, 'null')) || {}; } catch { return {}; } };
    const [man, ft, stopped, blocks] = cfg ? await Promise.all([js(path.join(cfg.dir, 'home-manifest.json')), js(path.join(cfg.dir, 'sync-fetch.json')),
      readA(path.join(cfg.dir, 'home-stopped.txt'), null), h && cfg.remote ? syncBlocks(p) : {}]) : [{}, {}, null, {}];
    await Promise.all(projects.map(x => readA(path.join(x.state, 'home.json'), null)));   // primes each project's home id (homeIdOf below)
    return { version: hash(raw), home: h?.id ?? null, bare_home: h?.bare_home ?? null, remote: typeof L.remote === 'string' ? L.remote : null, home_id: L.home_id ?? null,
      doorbell: !!L.doorbell?.topic, head: man.head ?? null, pushed: man.pushed ?? null, stopped: stopped?.trim() || null,
      fetched_at: ft.fetched_at ?? null, fetch_error: ft.fetch_error ?? null, failed_at: ft.failed_at ?? null, homes: blocks.homes?.rows ?? [],
      projects: projects.map(x => ({ name: x.name, home: homeIdOf(x.state)?.id ?? null })) };
  }
  // the heavy steps (join check / apply, reconcile) run the library in a worker (syncwork.mjs); tests pass o.syncWork (in-process, a fake gh)
  const syncWork = o.syncWork ?? ((op, args) => new Promise((ok, no) => {
    const w = new Worker(new URL('./syncwork.mjs', import.meta.url), { workerData: { op, o: JSON.parse(JSON.stringify(args)) } });
    w.once('message', r => (r.error ? no(new Error(r.error)) : ok(r.ok))); w.once('error', no);
    w.once('exit', c => no(new Error(`sync worker exit ${c}`)));   // after a message the promise is settled: a late reject is a no-op
  }));
  const HOME_ID = /^[a-z][a-z0-9]{0,7}$/, TOPIC = /^[A-Za-z0-9_-]{1,64}$/;
  const remoteArg = v => { const r = str(v, 'ledger remote', 500); if (/\s/.test(r) || r.startsWith('-')) throw fail(400, 'ledger remote must be one URL or path (no spaces, no leading -)'); return r; };
  // POST /api/sync/{plan,apply,ledger,reconcile} (owner actions, by: dashboard)
  async function syncPost(p, route, data) {
    const raw = machineFile ? await readA(machineFile, '') : '';
    if (!machineFile || !raw) throw fail(409, 'No machine.json: install Norn first (SETUP.md)');
    const m = JSON.parse(raw), L = m.ledger || {};
    if (route === '/api/sync/ledger') {   // the ledger remote and the doorbell topic (write-only: never echoed)
      if (data.version !== hash(raw)) throw fail(409, 'machine.json changed elsewhere. Reload and try again.');
      const next = { ...L };
      if (data.remote !== undefined) {
        const r = remoteArg(data.remote);
        if (L.home_id && L.remote && r !== L.remote) throw fail(409, `This machine is home ${L.home_id} of its ledger: one ledger repo. To move it, edit machine.json ledger.remote by hand (docs/MULTI-HOME.md).`);
        next.remote = r;
      }
      if (data.topic !== undefined) {
        const t = String(data.topic);
        if (t && !TOPIC.test(t)) throw fail(400, 'doorbell topic: 1-64 letters, digits, _ or -');
        const { topic: _old, ...rest } = L.doorbell || {};
        if (t) next.doorbell = { ...rest, topic: t }; else if (Object.keys(rest).length) next.doorbell = rest; else delete next.doorbell;
      }
      if (JSON.stringify(next) === JSON.stringify(L)) return { ok: true, changed: false, doorbell: !!next.doorbell?.topic };
      await atomicA(machineFile, JSON.stringify({ ...m, ledger: next }, null, 2) + '\n');
      return { ok: true, changed: true, doorbell: !!next.doorbell?.topic, remote: next.remote ?? null };
    }
    if (route === '/api/sync/reconcile') return { ok: true, ...(await syncWork('reconcile', { state: p.state, machine: m, metaRoot: metaRootDir, machineFile, by: 'dashboard', dry: data.dry !== false })) };
    // plan / apply: the guided set up (bare: this project as the first home) or join (every registered project the ledger names), as norn sync join
    if (typeof data.home !== 'string' || !HOME_ID.test(data.home)) throw fail(400, 'home id: a letter, then up to 7 letters or digits (a-z, 0-9)');
    const remote = data.remote === undefined || data.remote === '' ? L.remote : remoteArg(data.remote);
    if (!remote) throw fail(400, 'ledger remote is required: the URL of your PRIVATE ledger repo');
    const topic = data.topic === undefined || data.topic === '' ? null : String(data.topic);
    if (topic && !TOPIC.test(topic)) throw fail(400, 'doorbell topic: 1-64 letters, digits, _ or -');
    const bare = data.bare === true, apply = route === '/api/sync/apply';
    const r = await syncWork('join', { home: data.home, remote, topic, machineFile, metaRoot: metaRootDir, projects: bare ? [p] : projects, bare, dry: !apply, by: 'dashboard', iCheckedPrivate: data.checked === true });
    if (apply && !r.refused.length && !syncL) { try { startSyncLoop(JSON.parse(await fs.promises.readFile(machineFile, 'utf8'))); } catch { /* the tick syncs every 15 min */ } }
    return { ok: !r.refused.length, refused: r.refused, lines: r.lines, noop: !!r.noop, dry: !!r.dry };
  }
  // the Lanes page's Branches / Worktrees sub-views (branches.mjs): the cached git facts (<state>/branches.json, written by the tick's
  // detached `norn branches --refresh`) + the records as they are now (lanes, runs, live heartbeats, deliverables). No git in a poll.
  // run-closure S4: the closure context (closure.mjs) of a project - the records, branches.json (one read), its branchesView rows, the
  // deliverables, the live runs, the acted-on run ids. No git, no file read per row.
  // dash-speed S1b: kept per project until an input changes - lanes, agents, home and overview each built it, and branchesView was most
  // of their time. The key: the fold object by identity (a records change folds a NEW one), the branches.json text, the live ids, the
  // deliverables, which lane worktrees exist (branchesView reads all five); at most a minute old (its ages are in days; `now` is fresh per ask)
  const ctxMemo = new Map();
  async function closureCtx(p) {
    const text = await readA(branchesFile(p.state), 'null'), s = st(p), items = s.items, runs = runsOf(s).filter(r => r.state === 'running'), live = new Set(runs.filter(r => hbAge(p)(r.id) < STALE_MS).map(r => r.id)), dlvs = Object.values(loadDeliverables(p.state));
    const wts = Object.values(items).filter(i => i.kind === 'lane' && i.state !== 'archived' && i.data?.worktree).map(i => i.data.worktree);
    await prime({ stats: wts });
    const key = [text, [...live].sort().join(' '), JSON.stringify(dlvs), wts.map(w => (existsS(w) ? 1 : 0)).join('')].join('\n'), m = ctxMemo.get(p.state);
    if (m && m.s === s && m.key === key && Date.now() - m.cx.now < 60e3) return { ...m.cx, now: Date.now() };
    let facts = null; try { facts = JSON.parse(text); } catch { facts = null; }
    const view = branchesView({ facts, items, live, dlvs, project: p.name, exists: existsS });
    const cx = { items, facts, view, rows: view.rows, dlvs, live, cited: actedOn(Object.values(items)), home: homeIdOf(p.state), now: Date.now() };   // home: another home's lane is never ready here
    ctxMemo.set(p.state, { s, key, cx }); return cx;
  }
  // SPEC 2.3: the ended worker runs past the window whose work needs a look (dirty, lost, off main), from the records and branches.json only
  // (no transcript): oldest first, at most LOOK_MAX; the last one listed carries look_more (the page's "n more": the client keeps only the tree)
  const LOOK = ['dirty', 'lost', 'off-main'], LOOK_MAX = 50;
  const lookRuns = (p, cx, seen) => runsOf(st(p)).filter(r => isWorker(r) && !seen.has(r.id)).map(r => [r, runClosure(r, cx)]).filter(([, c]) => c && LOOK.includes(c.state))
    .map(([r, c]) => ({ id: r.id, ...doerOf(r), agent: r.data.agent ?? null, priority: r.data.priority ?? null, kind: r.data.kind ?? 'worker', executor: r.data.executor ?? null, model: r.end?.model ?? r.data.model ?? null,
      effort: r.end?.effort ?? r.data.effort ?? null, lane: r.data.lane ?? null, stage: r.data.stage ?? null, state: r.state, outcome: r.end?.outcome ?? null, stop: stopSaid(r) ?? stopOf(r), started: r.created, ended: endedAt(r),
      project: p.name, children: [], closure: c, look: true }));
  async function branchesOf(p) {
    const { view: v } = await closureCtx(p);
    return { ...v, project: p.name, rows: v.rows.map(r => ({ ...r, project: p.name, ...(r.acts.includes('pr') ? { pr_new: prUrl(v.github, v.main, r.name) } : {}) })) };
  }
  // DELIVERABLES-SPEC 3: `norn deliverables --json --all` in a child process (git never blocks a poll), per project, run by the
  // refresher (at boot, then every o.deliverablesTtlMs, 60 s) and served from its cache. The child keeps its own git cache in the state
  // dir. Never waits on git: before the first answer it returns { rows: [], pending: true } (the stream's derived event re-renders).
  const dlv = new Map();
  function refreshDlv(p) {
    let c = dlv.get(p.name);
    if (!c) { c = { at: 0, val: null, busy: null }; dlv.set(p.name, c); }
    if (!c.busy && Date.now() - c.at > (o.deliverablesTtlMs ?? 60000)) {
      c.busy = (p.file ? kid(process.execPath, [META_CLI, 'deliverables', '--json', '--all', '--project', p.file, '--state', p.state], { timeout: 120000 }).then(s => JSON.parse(s)) : Promise.resolve({ rows: [] }))
        .catch(e => ({ rows: [], error: 'deliverables: ' + String(e.message).slice(0, 300) }))
        .then(v => { c.val = { ...v, rows: (v.rows || []).map(r => ({ ...r, project: p.name })) }; c.sig = hash(JSON.stringify([c.val.rows, c.val.error ?? null])); c.at = Date.now(); c.busy = null; return c.val; });
    }
  }
  const deliverablesOf = p => { const c = dlv.get(p.name); return c?.val ? { ...c.val, pending: false } : { rows: [], pending: true }; };
  // the merge backlog of the projects shown (pending until the first deliverables answer); over = any project past its own backlog_max
  function backlogOf(ps) {
    const parts = ps.map(p => ({ p, d: deliverablesOf(p) }));
    const all = mergeBacklog(parts.flatMap(x => x.d.rows), { max: Math.min(...ps.map(p => backlogMax(policyOf(p).policy))) });
    return { ...all, over: parts.some(x => mergeBacklog(x.d.rows, { max: backlogMax(policyOf(x.p).policy) }).over), pending: parts.some(x => x.d.pending) };
  }
  // META-PLAN R1: the plan = `norn plan --json` in a child process (the fill walk samples the CPU for 1 s and asks git: never on a
  // poll), per project once a page asked, run by the refresher; before the first answer { pending: true }. R2: with the dashboard's
  // own budget file, so the Plan's weekly stop is the one every other tab shows (one source)
  const plans = new Map();
  const planOf = p => { let c = plans.get(p.name); if (!c) { c = { at: 0, val: null, busy: null, basis: null }; plans.set(p.name, c); }   // the refresher's next tick runs it
    return c.val ? { ...c.val, pending: false } : { project: p.name, pending: true }; };
  function refreshPlan(p, c, basis) {
    c.basis = basis;
    c.busy = kid(process.execPath, [META_CLI, 'plan', '--json', ...(p.file ? ['--project', p.file] : []), '--state', p.state, ...(o.budgetFile ? ['--budget', o.budgetFile] : [])], { timeout: 120000 }).then(s => JSON.parse(s))
        .catch(e => ({ error: String(e.message).slice(0, 300) }))
        .then(v => { c.val = { ...v, project: p.name }; c.at = Date.now(); c.busy = null; c.hash = hash(JSON.stringify({ ...v, now: null })); return c.val; });
  }
  // The roadmap tree = `norn road show --json` in a child process (its derive asks git; git never blocks a poll), cached on the
  // records files' mtime + size, built by the refresher once a page asked (dash-latency: the child takes 3 s idle, 4-13 s with workers
  // running). An item append starts its build (as the refresher's) from the poll that saw it, a GET's included, and the GET AWAITS
  // that build (as the first one), so the fetch a `rec` event triggers shows the append; a change to the other record files (they
  // churn while workers run) serves the last tree and rebuilds behind it once the last build is done, a git move at most every
  // o.deliverablesTtlMs. A changed tree reaches the page as the stream's `derived` event (its
  // hash is in the stream sig). A roadmap write builds at once (rmBuild): it answers with the tree of its own append.
  const rm = new Map();
  // the sigs are stat'ed async: the refresher runs beside a request, and a sync stat blocks the loop it shares (dash-async-census)
  const rmSig = async p => (await Promise.all(RECORD_FILES.map(f => statA(path.join(p.state, f + '.jsonl')).then(s => s ? s.mtimeMs + ':' + s.size : '-')))).join('|');
  const rmOwn = sig => sig?.split('|')[RECORD_FILES.indexOf('roadmap')];   // the item records' own file in a sig
  const rmEntry = p => { let c = rm.get(p.name); if (!c) { c = { sig: null, at: 0, val: null, busy: null, want: null, git: null }; c.first = new Promise(r => { c.land = r; }); rm.set(p.name, c); } return c; };
  // lane-state S2a (R4.7): every project's tree is wanted from the start - a lane's next stage is the roadmap's (worldOf), and until the
  // first tree is in a landed lane reads idle, "the roadmap is not read yet"; asked for by the first Lanes GET that was minutes of it
  for (const p of projects) rmEntry(p);
  /** a GET: the last tree, else the build of the first tree / of an item append (started by the refresher, never here) */
  function roadmapOf(p) {
    const c = rmEntry(p);
    if (!c.val) return c.busy ?? c.first;
    return c.busy && rmOwn(c.want) !== rmOwn(c.sig) ? c.busy : c.val;
  }
  /** the refresher's test (s, g: the sigs now): an item append at once; another records change once the last build is done (the
   *  last tree serves meanwhile); a git move at most every deliverablesTtlMs */
  function rmDue(c, s, g) {
    if (rmOwn(s) !== rmOwn(c.busy ? c.want : c.sig)) return true;
    return !c.busy && (s !== c.sig || (g !== c.git && Date.now() - c.at >= (o.deliverablesTtlMs ?? 60000)));
  }
  const sigsOf = p => Promise.all([rmSig(p), gitSig(p)]);
  /** a build on the sigs s, g taken just before (sync from here: c.busy is set when it returns, so a GET right after awaits it) */
  function rmBuild(p, s, g) {
    const c = rmEntry(p);
    if (c.busy && c.want === s) return c.busy;
    c.want = s;
    c.busy = (c.busy || Promise.resolve()).then(() => kid(process.execPath, [META_CLI, 'road', 'show', '--json', ...(p.file ? ['--project', p.file] : []), '--state', p.state], { timeout: 120000 }))
        .then(out => JSON.parse(out), e => ({ project: p.name, themes: [], unplaced: [], counts: { items: 0, past: 0, present: 0, future: 0, live: 0, drift: 0, claimed: 0, idle: 0, gone: 0, unplaced: 0 }, error: 'roadmap: ' + String(e.message).slice(0, 300) }))
        .then(v => { c.val = { ...v, project: p.name }; c.sig = s; c.git = g; c.at = Date.now(); c.hash = hash(JSON.stringify({ ...v, generated: null })); if (c.want === s) c.busy = null; c.land(c.val); return c.val; });
    return c.busy;
  }
  // dash-speed S13: spend = the API-billing figures of the last 24 h (spendDayOf; null for any other billing)
  const spendDayOf = async (p, m) => billingOf(m)?.type === 'api' ? await spendCached('day|' + path.dirname(p.state), () => spendDay(path.dirname(p.state), Date.now(), { projectsDir })) : null;
  // usage-onereading S1 (RM-a-129): the account's ONE reading (status.mjs usageReading: <state root>/usage-reading.json, the newest tick of
  // any project), never this project's STATUS.md - so every project's pages show the same weekly and model readings; counted under
  // another calibration = unknown until a tick counts it again
  const readingOf = (p, m) => { const root = path.dirname(path.resolve(p.state)); return usageReading(root, m, read(readingFile(root))); };
  function usage(p, m, spend) {
    const r = readingOf(p, m), parsed = { rate: r?.rate ?? null, cap: r?.cap ?? null, weekly: r?.weekly ?? null, rateOK: r ? r.rateOK : null, models: r?.models ?? null, readingAt: r?.at ?? null };
    let live = null; try { live = o.liveUsage ? JSON.parse(read(o.liveUsage, 'null')) : null; } catch { live = null; }
    const at = Date.parse(live?.at_utc ?? ''), ageMinutes = Number.isFinite(at) ? Math.max(0, (Date.now() - at) / 60000) : null;
    const fresh = !!live && typeof live.seven_day_pct === 'number' && ageMinutes !== null && ageMinutes < 30;
    const stop = m.weekly_stop_pct ?? null, used = fresh ? live.seven_day_pct : parsed.weekly;
    // billing modes (lib/billing.mjs): the mode in words; API billing = the last 24 h of spend vs the daily $ cap, no weekly guard
    const bm = billingOf(m), b = bm ? { name: bm.name, label: bm.label, type: bm.type } : null;
    if (bm?.type === 'api') {
      // gap #9: ended runs + running runs (live estimate) + the dashboard chats; live = the running runs' $ by run id (Running table)
      const s = spend, cap = usdCap(m);   // dash-speed S13: the kept figures (spendDayOf), never computed per answer
      return { ...parsed, source: 'api', billing: { ...b, usd: s.usd, runs: s.runs, ended_usd: s.ended_usd, live_usd: s.live_usd, live_runs: s.live_runs, chat_usd: s.chat_usd, chat_turns: s.chat_turns, live: s.live, cap }, weeklyStopPct: null, weeklyUsed: null, resetAt: null, guard: cap !== null && s.usd >= cap ? 'STOP' : 'ok' };
    }
    return { ...parsed, source: fresh ? 'live' : 'estimate', billing: b, estimate: { weekly: parsed.weekly, rate: parsed.rate, cap: parsed.cap },
      weeklyStopPct: stop, weeklyUsed: used ?? null, resetAt: nextReset(parseReset(m.reset)),
      guard: stop === null || used === null || used === undefined ? 'unknown' : used >= stop ? 'STOP' : 'ok' };
  }
  // per-executor usage of claude-compatible providers (own accounts, never in BURN): runs ended in the last 7 days
  function providerUsage(ps) {
    const cut = Date.now() - 7 * 86400000, by = {};
    for (const p of ps) for (const r of runsOf(st(p)).filter(r => r.data.kind === 'provider' && Date.parse(r.updated) >= cut)) {
      const u = r.end?.usage || {}, x = by[r.data.executor] ??= { name: r.data.executor, runs: 0, tokens: 0, cost_usd: 0 };
      x.runs++; x.tokens += ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].reduce((a, k) => a + (Number(u[k]) || 0), 0);
      x.cost_usd += Number(r.end?.cost_usd) || 0;
    }
    return Object.values(by);
  }
  // RM-18 S2: the Overview strip, one count set per Norn. Urd = what landed (a MERGE run that ended done, or a run ruled landed: norn
  // runs landed), Verdandi = what runs and what is parked, Skuld = open questions, queued runs, the next check-in (the last check-in's
  // start + the cadence; null = not known). lane-state S5: running and parked are counted from the lanes' states (laneCounts over
  // lanesState, the kept answer the Lanes rows read: no row is built), on /api/strip and /api/overview alike - the lane records' own
  // "parked" counted a lane that runs or has landed since, and the Overview counted its table's runs where the strip counted lanes
  function stripOf(ps, m) {
    const day = new Date(); day.setHours(0, 0, 0, 0);
    const evTs = (i, ev) => [...i.history].reverse().find(h => h.ev === ev)?.ts ?? null;
    const landed = [], n = { ...laneCounts(ps.flatMap(p => lanesState(worldOf(p)))), questions: 0, queued: 0 };
    let ck = null;
    for (const p of ps) for (const i of Object.values(st(p).items)) {
      if (i.kind === 'question' && i.state === 'open') n.questions++;
      else if (i.kind === 'run') {
        if (i.data.kind === 'checkin') { const t = evTs(i, 'start'); if (t && (!ck || t > ck)) ck = t; continue; }
        if (i.state === 'queued' && i.data.role !== 'helper') n.queued++;
        const ts = i.landed ? evTs(i, 'landed') : String(i.data.stage ?? '').toUpperCase() === 'MERGE' && i.end?.outcome === 'done' ? evTs(i, 'end') : null;
        if (ts) landed.push({ run: i.id, lane: i.data.lane ?? null, project: p.name, ts });
      }
    }
    landed.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    const every = m.policy?.cadence?.checkin_interval_min ?? null;
    return { landed_today: landed.filter(l => Date.parse(l.ts) >= day.getTime()).length, last_landed: landed[0] ?? null, ...n,
      checkin: { every_min: every, next: Number.isFinite(every) && ck ? new Date(Date.parse(ck) + every * 60000).toISOString() : null } };
  }
  // NORN-UI-NAV: the shell's status strip (GET /api/strip) - light: running runs counted from the run records (never agents(), the
  // run tree: it took 40-60 s on a big project), the needs-you count (terms.mjs), usage vs the guard and the hourly cap, the next
  // check-in, the pause; + the first-run box and the setup gaps the landing shows. Same numbers as the Overview's fields.
  // merge-slot: the Claude pool as the fill splits it - the merges in the merge slots (budget.merge_workers) apart from the lane workers
  const claudePool = (stages, m) => { const merge = Math.min(stages.filter(isLandingStage).length, mergeWorkers(m));
    return { claude: { n: stages.length - merge, cap: m.max_claude_workers ?? null }, merge: { n: merge, cap: mergeWorkers(m), reserved: mergeWorkers(m) > 0 } }; };
  // dash-owner-1123 s.6: the homes' names (sync.mjs's cache)
  const homeNamesOf = async () => { const cfg = metaRootDir ? ledgerConfig(machine, { metaRoot: metaRootDir, machineFile }) : null; if (!cfg) return {}; try { return JSON.parse(await readA(path.join(cfg.dir, 'home-names.json'), '{}')) || {}; } catch { return {}; } };
  async function statusStrip(ps) {
    const m = policyOf(ps[0]), live = ps.flatMap(p => runsOf(st(p)).filter(r => r.state === 'running').map(r => ({ ...r, project: p.name })));
    const codexR = r => runHarness(r.data) === 'codex', agyR = r => runHarness(r.data) === 'agy', claudeR = r => !codexR(r) && !agyR(r) && (r.data.kind === 'worker' || r.data.kind === 'fake');
    let needs = 0; for (const p of ps) needs += needsYou(await inbox(p));
    const meterP = ps.length === 1 && m.policy?.slop?.enabled ? ps[0] : null;
    if (meterP) await prime({ files: [path.join(slopDir(meterP.state), 'series.json')] });
    const strip = stripOf(ps, m);   // its lane counts build no row (dash-speed S13: every row of the project was 130 ms of each /api/strip)
    return { now: iso(), projects: ps.map(p => p.name), needs_you: needs,
      running: { ...claudePool(live.filter(claudeR).map(r => r.data.stage), m), codex: { n: live.filter(codexR).length, cap: m.max_codex ?? null }, agy: { n: live.filter(agyR).length, cap: m.max_agy ?? null } },
      home_names: await homeNamesOf(),
      model_aliases: (await catalogueOf(ps[0])).aliases?.claude ?? {},   // the model chip names an alias run's version (cells.mjs exChip)
      headcount: await headcountOf(), reach: reachStrip(),   // header-agents S6: the one count the Workers box reads (the old pool / share payload is gone)
      usage: usage(ps[0], m, await spendDayOf(ps[0], m)), checkin: strip.checkin, strip, ...pauseView(ps), checkin_locked: ps.some(p => lockFresh(p)),
      first_run: ps.length === 1 && !Object.keys(st(ps[0]).items).length ? { project: ps[0].name, lane: FIRST_LANE,
        caps: Object.fromEntries(['max_claude_workers', 'max_codex', ...(m.max_agy != null ? ['max_agy'] : []), 'weekly_stop_pct', 'usage_rate_cap_pct_per_h'].map(k => [k, m[k] ?? null])) } : null,
      setup: ps.length === 1 ? setupOf(ps[0]) : null, slop: meterP ? meterView(meterP, { full: false }) : null, speed: (await speed.ready, speed.strip()), version: ver };
  }
  // end statusStrip
  // header-agents S2 (SPEC-header-agents section 9): /api/strip's `headcount` - headcount.mjs counts, this reads what it counts over, on
  // fs.promises only (a GET never reads sync): every registered project's runs with their heartbeat times, share and pause (never the
  // page's projects), each other home's run copy of every synced project with its receipt (seen.json polled_at, the newest over the
  // projects) and its published caps (caps.json, one per synced project: S8's per-project max), the last fetch (the ledger dir's
// sync-fetch.json), the process sample, and this home's id and name (the Workers box names its own row with it).
  async function headcountOf() {
    const js = async f => { try { const x = JSON.parse(await readA(f, 'null')); return x && typeof x === 'object' ? x : null; } catch { return null; } };
    const budget = (await js(o.budgetFile)) ?? {}, cfg = metaRootDir ? ledgerConfig(machine, { metaRoot: metaRootDir, machineFile }) : null, names = await homeNamesOf(), away = new Map(); let self = null;
    const newer = (a, b) => (!a || Date.parse(b ?? '') > Date.parse(a) ? b ?? a : a);
    const rows = await Promise.all(projects.map(async p => {
      const rs = runsOf(await stAsync(p)), sh = shareOf(budget, p.name), synced = (await readA(path.join(p.state, 'home.json'), null)) !== null;
      const beats = Object.fromEntries(await Promise.all(rs.filter(r => r.state === 'running').map(async r => [r.id, (await statA(hbPath(p.state, r.id)))?.mtimeMs ?? null])));
      const pauses = await Promise.all(pausedFiles(p).map(async f => [f, await readA(f, null)])), pz = pauses.find(([, raw]) => raw !== null);
      if (synced) {
        const me = homeIdOf(p.state)?.id; if (me && !self) self = { home: me, name: names[me] ?? null };
        const limit = alertLimits(policyOf(p).policy).heartbeat_min, copies = await copyItemsAsync(p.state, 'run');
        for (const d of await fs.promises.readdir(path.join(p.state, 'homes'), { withFileTypes: true }).catch(() => [])) {
          if (!d.isDirectory() || !HOME_RE.test(d.name) || d.name === me) continue;
          const [seen, caps] = await Promise.all(['seen.json', CAPS_FILE].map(x => js(path.join(p.state, 'homes', d.name, x))));
          const h = away.get(d.name) ?? away.set(d.name, { home: d.name, name: names[d.name] ?? null, polled_at: null, heartbeat_min: limit, projects: [], runs: [], caps: {} }).get(d.name);
          h.polled_at = newer(h.polled_at, typeof seen?.polled_at === 'string' ? seen.polled_at : null); h.heartbeat_min = Math.min(h.heartbeat_min, limit);
          if (caps) h.caps[p.name] = caps;
          h.projects.push(p.name); h.runs.push(...copies.filter(r => r.home === d.name).map(r => ({ ...r, project: p.name })));
        }
      }
      return { name: p.name, runs: rs, beats, share: { reserve: sh.reserve, ceiling: Number.isInteger(budget[SHARE_KEY]?.[p.name]?.[CEILING]) ? sh.ceiling : null }, pause: pz ? parsePause(pz[1], pz[0]).mode : null, synced };
    }));
    return countHeads({ now: Date.now(), staleMs: STALE_MS, budget, projects: rows.sort((a, b) => a.name.localeCompare(b.name)), homes: [...away.values()].sort((a, b) => a.home.localeCompare(b.home)),
      sync: cfg ? await js(path.join(cfg.dir, 'sync-fetch.json')) : null, sessions: agentsState(), me: self });
  }
  async function overview(ps) {
    const m = policyOf(ps[0]);
    const needs = [], tree = [];
    for (const p of ps) { needs.push(...(await inbox(p)).filter(isNeed)); tree.push(...await agents(p)); }
    const live = tree.filter(n => n.state === 'running');
    const isCodex = n => runHarness(n) === 'codex', isAgy = n => runHarness(n) === 'agy', isClaude = n => !isCodex(n) && !isAgy(n) && (n.kind === 'worker' || n.kind === 'fake');
    const codex = live.filter(isCodex).length, agy = live.filter(isAgy).length;
    // the Running table lists exactly the runs its header counts (VISUAL-B S1 bug 1), each with its lane's row (runningRows: the lane's
    // own state and line, whatever it is - this route wrote "Running" on the row of a lane whose run Lanes called lost)
    const counted = live.filter(n => isCodex(n) || isAgy(n) || isClaude(n)), on = new Set(counted.map(n => `${n.project}|${n.lane}`));
    const running = runningRows(counted, ps.flatMap(p => rowsOf(p, { pick: (_l, name) => on.has(`${p.name}|${name}`) })));
    // burn30 = cache tokens of the last 30 min with no model or token split: no list price, so no %/h (usage-priced S1; priced burn: S2)
    const burners = tree.flatMap(n => [n, ...(n.children || [])]).filter(n => n.burn30 > 0)
      .map(n => ({ id: n.id, project: n.project, lane: n.lane ?? null, burn30: n.burn30 }))
      .sort((a, b) => b.burn30 - a.burn30).slice(0, 5);
    return { now: iso(), projects: ps.map(p => p.name), needs_you: needsYou(needs), needs,
      running: { ...claudePool(live.filter(isClaude).map(n => n.stage), m), codex: { n: codex, cap: m.max_codex ?? null }, agy: { n: agy, cap: m.max_agy ?? null }, lanes: running },
      burn: { usage: usage(ps[0], m, await spendDayOf(ps[0], m)), top: burners, executors: providerUsage(ps) },
      strip: stripOf(ps, m), ...pauseView(ps), checkin_locked: ps.some(p => lockFresh(p)),
      // META-OOTB F-1: a project with no records yet gets the first-task box (+ the caps in force; null = unset = no limit)
      first_run: ps.length === 1 && !Object.keys(st(ps[0]).items).length ? { project: ps[0].name, lane: FIRST_LANE,
        caps: Object.fromEntries(['max_claude_workers', 'max_codex', ...(m.max_agy != null ? ['max_agy'] : []), 'weekly_stop_pct', 'usage_rate_cap_pct_per_h'].map(k => [k, m[k] ?? null])) } : null,
      backlog: backlogOf(ps),   // MERGE-FIRST (4)
      setup: ps.length === 1 ? setupOf(ps[0]) : null };   // META-ADOPT A3: the setup gaps (rules, caps nobody chose, no merge gate)
  }
  // the Records page: every directive and decision with its weight (recordweight.mjs: cited where, by whom, edits, conflicts, age,
  // recorded violations) over the ledger lines, the newest NOTES_MAX runs' notes (read once per file version) and the scope refusals
  const NOTES_MAX = 400, noteIds = new Map(), NOTE_IDS = new RegExp(`\\b${NID('(?:DIR|DEC)')}\\b`, 'g');   // path -> { m: mtime, text: the DIR / DEC ids it names, DIR-a-12 too (NID) }
  async function noteTexts(runs) {
    const xs = runs.filter(r => r.data?.notes).sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, NOTES_MAX);
    return (await Promise.all(xs.map(async r => { const f = r.data.notes, m = (await statA(f))?.mtimeMs; if (!m) return null;
      let c = noteIds.get(f); if (!c || c.m !== m) { c = { m, text: ((await readA(f)).match(NOTE_IDS) || []).join(' ') }; noteIds.set(f, c); }
      return { run: r.id, lane: r.data.lane ?? null, path: f.replace(/\\/g, '/'), text: c.text }; }))).filter(Boolean);
  }
  // dash-speed S13: a log the Guard and the Records answers read whole (scope/refusals.jsonl, slop/checks.jsonl: 1.8 MB on
  // solve-shack) is read and parsed once per change of it: a GET stats it on fs.promises and reads it only when its mtime or size
  // moved (extra: what else the kept value was made from). Each was read and parsed in every /api/guard and /api/records answer.
  const perFile = new Map();   // key -> { sig, v }
  async function perChange(k, files, fn, extra = '') {
    const sig = (await Promise.all(files.map(statSig))).join('|') + '|' + extra, c = perFile.get(k);
    if (c?.sig === sig) return c.v;
    await prime({ files }); const v = fn(); perFile.set(k, { sig, v }); return v;
  }
  const refusedOf = p => perChange('refused ' + p.state, [refusalsFile(p.state)], () => refusals(p.state));   // every refusal, oldest first
  async function records(p, url) {
    const kinds = ['decision', 'directive'], k = url.searchParams.get('kind'), s = url.searchParams.get('state');
    const S = await stAsync(p), all = Object.values(S.items);
    const [ledger, notes, refused] = await Promise.all([p.ledger ? tail(p.ledger, Infinity) : [], noteTexts(all.filter(i => i.kind === 'run')), refusedOf(p)]);
    const W = recordWeights(S.items, { ledger, notes, refusals: refused });
    const items = all.filter(i => kinds.includes(i.kind) && (!k || i.kind === k) && (!s || i.state === s))
      .map(i => ({ id: i.id, kind: i.kind, state: i.state, by: i.by, created: i.created, updated: i.updated, data: i.data, history: i.history, superseded_by: i.superseded_by ?? null, weight: W[i.id], ...foreign(p, S, i.id) }));
    const prose = await proseOf(p, items.map(i => ({ body: [i.data.text, i.data.question, i.data.choice, i.data.why].filter(Boolean).join('\n') })));
    return { project: p.name, decisions: items.filter(i => i.kind === 'decision'), directives: items.filter(i => i.kind === 'directive'), prose };
  }
  // cost per lane (META-OPS-R1 #7): the roll-up of engine/lib/cost.mjs, cached one UI tick; ended runs memoized (never re-read),
  // running transcripts / rollouts tailed from their last byte offset; the fold is the cached one (re-read on a records change)
  const costTail = new Map(), costMemo = new Map(), costViews = new Map(), weekMemo = new Map(), USAGE_TICK_MS = 15000;
  // account usage: the Claude transcripts root scanned by a background worker (account-refresh.mjs) into a
  // state-dir cache file and hands back its window entries; a view only sums those (never scans or parses the cache inline) and
  // starts a refresh when they are older than ACCOUNT_REFRESH_MS. The first scan reads the whole root (minutes); later ones
  // only the changed files' appended bytes. Until the first refresh of this dash process lands: account n/a (refreshing).
  const accountCacheFile = firstP() ? path.join(firstP().state, 'account-usage.json') : path.join(metaRootDir, 'local', 'account-usage.json'), ACCOUNT_REFRESH_MS = 60000;
  const acct = { running: null, last: null, started: null, data: null, worker: null };
  function accountRefresh() {
    if (acct.running) return acct.running;
    acct.started = new Date().toISOString();
    acct.running = new Promise(resolve => {
      let w;
      const fin = v => { const { entries, ...rest } = v; if (v.ok && entries) { acct.data = { entries, at: v.at }; acct.sig = hash(JSON.stringify(entries)); }
        acct.last = { ...rest, started: acct.started, ended: new Date().toISOString() }; acct.running = null; resolve(acct.last); };
      try { w = new Worker(new URL('../lib/account-refresh.mjs', import.meta.url), { workerData: { projectsDir, cacheFile: accountCacheFile, entries: true } }); }
      catch (e) { return fin({ ok: false, error: String(e?.message || e) }); }
      w.unref(); acct.worker = w;
      w.once('message', fin); w.once('error', e => fin({ ok: false, error: String(e?.message || e) }));
      w.once('exit', c => { if (acct.worker === w) acct.worker = null; if (acct.running) fin({ ok: false, error: 'worker exit ' + c }); });
    });
    return acct.running;
  }
  function accountKick() {
    const age = acct.data ? Date.now() - Date.parse(acct.data.at) : Infinity;
    if (!acct.running && age > ACCOUNT_REFRESH_MS && o.accountRefresh !== false) accountRefresh();
  }
  const dlvFacts = p => (deliverablesOf(p).rows || []).map(r => ({ id: r.id, runs: [r.run, ...(r.runs || [])].filter(Boolean), merged_at: ['merged', 'installed'].includes(r.state) ? 'merged' : null }));
  // dash-speed S6: the codex runs' measures on fs.promises (the log, the rollout walk, its tail) before a sync roll-up reads them. Every
  // reader of costTail (usageView, classesFor's callers) primes first: a live run's primed measure is as fresh as the last prime
  const primeCost = ps => primeUsage(ps.flatMap(p => runsOf(stCached(p))), { codexDir, cache: costTail, memo: costMemo });
  function classesFor(p, now, since) {   // its caller primes (primeCost)
    const pol = policyOf(p).policy;
    return classCost([{ project: p.name, items: runsOf(stCached(p)), dlvs: dlvFacts(p), policy: { executors: pol.executors, critical_lanes: pol.critical_lanes } }],
      { now, since: since ?? now - 7 * 86400000, projectsDir, codexDir, cache: costTail, memo: costMemo });
  }
  // the open advice of a project = advise() over its class table and its effective settings; a decided card (a decision
  // with data.advice = its key) is hidden. Cached per project for the Inbox (ADVICE_TTL_MS); the last count goes to <state>/advice.json
  // for the digest line. Never writes a policy: POST /api/advice does, on a tap.
  const adviceMemo = new Map(), ADVICE_TTL_MS = 300000;
  function adviceFor(p, classes, now = Date.now()) {
    const a = advise(classes, policyOf(p), { project: p.name, now, data: adviceData, decided: decidedKeys(Object.values(st(p).items)) });
    track(writeAdviceCache(p.state, a));   // the digest's cache, on fs.promises: close() awaits it
    adviceMemo.set(p.name, { at: Date.now(), a });
    return a;
  }
  async function adviceOf(p, fresh = false) {
    const hit = adviceMemo.get(p.name);
    if (!fresh && hit && Date.now() - hit.at < ADVICE_TTL_MS) return hit.a;
    await Promise.all([stAsync(p), readA(p.file), o.budgetFile ? readA(o.budgetFile, '{}') : null]);
    adviceData ??= await loadAdviceDataAsync();
    await primeCost([p]);
    const now = Date.now(), resetMs = Date.parse(parseReset(policyOf(p).reset) ?? '');
    return adviceFor(p, classesFor(p, now, Number.isFinite(resetMs) ? weekStart(resetMs, now) : null), now);
  }
  let adviceData = null;   // the shipped advice table (presets/advice/models.json): read once, on fs.promises
  async function usageView(ps, url) {
    const days = Math.min(30, Math.max(1, Math.round(Number(url.searchParams.get('days')) || 7)));
    const key = ps.map(p => p.name).join(',') + '|' + days, hit = costViews.get(key);
    if (hit && Date.now() - hit.at < USAGE_TICK_MS) return { ...hit.v, cached: true };
    // the headline window is the current weekly window: the budget's one reset key (local/budget.json reset) -> now (META-OPS-R2)
    const t0 = process.hrtime.bigint(), B = policyOf(ps[0]), perPct = B.usd_per_pct ?? null, resetAt = parseReset(B.reset);
    const now = Date.now(), resetMs = Date.parse(resetAt ?? ''), since = Number.isFinite(resetMs) ? weekStart(resetMs, now) : null;
    const account = since === null || !acct.data ? null : accountUsage('claude', { ...acct.data, since, now });   // provider of the runs headline: Claude
    accountKick();
    await primeCost(ps);
    const parts = ps.map(p => costRollup(runsOf(stCached(p)), { project: p.name, now, days, resetAt, usdPerPct: perPct, projectsDir, codexDir, cache: costTail, memo: costMemo, account }));
    // META-GUARD R1 item 2: where the week's tokens went (outcomes, merged = the cached deliverables rows, top 5 spenders)
    ps.forEach((p, i) => { try {
      const dl = dlvFacts(p);
      parts[i].week = usageWeek([{ project: p.name, items: runsOf(stCached(p)), dlvs: dl }], { now, week: !!resetAt, resetAt, usdPerPct: perPct, projectsDir, codexDir, cache: costTail, memo: costMemo, smemo: weekMemo });
    } catch (e) { parts[i].week = { error: String(e.message).slice(0, 200) }; } });
    // META-TEND P2: what each kind of work costs - per completed stage by class x executor x model x effort, same window; the Fable count
    ps.forEach((p, i) => { try { parts[i].classes = classesFor(p, now, since); } catch (e) { parts[i].classes = { error: String(e.message).slice(0, 200) }; } });
    // META-TEND P4: the advice cards over that table (the Inbox shows the same cards) + the replay test report, when one was written
    // (dash-speed S6: the advice table and the report on fs.promises)
    adviceData ??= await loadAdviceDataAsync();
    const replays = await Promise.all(ps.map(p => readA(replayReportFile(p.state), null)));
    ps.forEach((p, i) => {
      try { parts[i].advice = parts[i].classes.error ? { error: parts[i].classes.error } : adviceFor(p, parts[i].classes, now); } catch (e) { parts[i].advice = { error: String(e.message).slice(0, 200) }; }
      try { parts[i].replay = replays[i] === null ? null : JSON.parse(replays[i]); } catch { parts[i].replay = null; /* a report that is not JSON (half written, or hand-edited): the page shows no replay line until the next one */ }
    });
    if (apiOn(ps)) await Promise.all(ps.map(async (p, i) => { try { parts[i].spend = await spendOf(p); } catch (e) { parts[i].spend = { error: String(e.message).slice(0, 200) }; } }));   // gap #9
    const v = { parts, ms: Number(process.hrtime.bigint() - t0) / 1e6, account_refresh: { running: !!acct.running, started: acct.started, last: acct.last, cache: accountCacheFile } };
    costViews.set(key, { at: Date.now(), v });
    return { ...v, cached: false };
  }
  // doc-findings-view S2: the tests view with its stored advisories (tests/advisories.json) held to the places form - an old-form copy throws, naming the migration
  const testedView = (state, suite) => { const t = testsView(state, suite); storedFindings(t.advisories?.list, 'tests/advisories.json'); return t; };
  const docsList = p => (p.docs || []).map((d, i) => ({ i, tab: d.tab, path: d.path, exists: existsS(d.path) }));
  // META-UX-BUILD S1: Context and Slop read ONE instruction scan per project, never run in a request: the last view
  // is served at once (from memory, else <state>/instructions-view.json, so a restart is not cold) and, once older than o.insTtlMs
  // (60 s), rebuilt by a worker thread (lib/guard-scan.mjs, this server's own home + machine) - one rebuild at a time per project.
  // A new view, or the end of a rebuild a page was shown as "refreshing", reaches the page as the stream's derived event (in the sig).
  const ins = new Map(), insWorkers = new Set();   // the running rebuilds: close() ends them
  function insCache(p) {
    let c = ins.get(p.name);
    if (!c) {
      c = { at: 0, iso: null, v: null, paras: new Map(), ages: new Map(), hash: '-', busy: false, error: null, shown: false, ends: 0 }; ins.set(p.name, c);
      let b = null; try { b = JSON.parse(fs.readFileSync(insViewFile(p.state), 'utf8')); } catch { /* no view kept yet: the first scan is cold */ }
      // doc-findings-view S2: a kept view of the old form (findings without places) is an error naming the migration, never read
      try { if (b) { storedFindings(b.v?.findings, 'instructions-view.json'); storedFindings(b.v?.rules?.advisories, 'instructions-view.json'); Object.assign(c, { v: b.v, paras: new Map(b.paras), ages: new Map(b.ages), iso: b.at, at: Date.parse(b.at), hash: b.hash }); } }
      catch (e) { c.error = 'instructions: ' + String(e.message).slice(0, 300); }
    }
    if (!c.busy && Date.now() - c.at > (o.insTtlMs ?? 60000)) {
      c.busy = true;
      const fin = r => { if (!c.busy) return; c.busy = false; if (c.shown) { c.shown = false; c.ends++; }
        if (r.ok) Object.assign(c, { v: r.v, paras: new Map(r.paras), ages: new Map(r.ages), iso: r.at, at: Date.parse(r.at), hash: r.hash, error: null });
        else Object.assign(c, { at: Date.now(), error: 'instructions: ' + String(r.error).slice(0, 300) }); };
      let w;
      try { w = new Worker(new URL('../lib/guard-scan.mjs', import.meta.url), { workerData: { project: JSON.parse(JSON.stringify(p)), machine: machine.claude ? JSON.parse(JSON.stringify(machine)) : null, home } }); }
      catch (e) { fin({ ok: false, error: e?.message || e }); }
      if (w) { w.unref(); insWorkers.add(w); w.once('exit', () => insWorkers.delete(w)); w.once('message', fin); w.once('error', e => fin({ ok: false, error: e?.message || e })); w.once('exit', code => fin({ ok: false, error: 'worker exit ' + code })); }
    }
    return c;
  }
  const insSig = name => { const c = ins.get(name); return c ? `${c.hash}:${c.ends}${c.error ? '!' : ''}` : '-'; };
  // dash-speed S5 (PLAN.md 2.2): no GET and no stream kick starts a process. ONE machine-wide refresher, at boot and every o.refreshMs
  // (1 s), starts every child: per project the origin's repo once, the deliverables every deliverablesTtlMs; the roadmap and the plan once a page asked (rmDue;
  // the plan on a records change or a git move - branches.json, the repo's ref files: their mtime - at most every planTtlMs), and the
  // instruction scan's worker once asked. It runs in its own snapshot, flagged, so a test can tell its starts from a request's.
  const gitSig = async p => (await Promise.all([branchesFile(p.state), ...(p.root ? ['refs/heads', 'refs/remotes/origin', 'packed-refs'].map(f => path.join(p.root, '.git', f)) : [])].map(f => statA(f).then(s => s?.mtimeMs ?? '-')))).join('|');
  // S13: one step per loop turn. A start blocks the loop for its spawn (40-100 ms each on Windows) and the boot run made two per
  // project in one turn: 160-300 ms of stall right after a start (dash-speedwatch's 90 ms case read it as a loop breach)
  const turn = () => new Promise(r => setImmediate(r));
  async function refresh() {
    sampleAgents();
    await refreshSpend(); if (closing) return;
    for (const p of [...projects]) for (const step of [() => refreshDlv(p), () => repoRead(p),
      async () => { const r = rm.get(p.name), sg = r && await sigsOf(p); if (r && rmDue(r, ...sg)) rmBuild(p, ...sg); },
      async () => { const c = plans.get(p.name); if (!c || c.busy) return; const basis = await rmSig(p) + '#' + await gitSig(p); if (!c.at || (c.basis !== basis && Date.now() - c.at > (o.planTtlMs ?? 30000))) refreshPlan(p, c, basis); },
      () => { if (ins.has(p.name)) insCache(p); }]) { if (closing) return; step(); await turn(); }
  }
  const asRefresher = fn => { const s = newSnap(); s.refresher = true; return snap.run(s, fn); }, refreshIn = () => track(asRefresher(refresh)).catch(() => { /* a step threw: the next tick runs them again */ });
  // the stream hub's poll (and the store's own) starts an item append's rebuild before it sends the `rec`: the refetch awaits that build
  const rmAppended = p => track(asRefresher(async () => { const r = rm.get(p.name), sg = r && await sigsOf(p); if (r && rmOwn(sg[0]) !== rmOwn(r.busy ? r.want : r.sig)) rmBuild(p, ...sg); }));
  const refresher = setInterval(refreshIn, o.refreshMs ?? 1000); refresher.unref?.();
  setImmediate(refreshIn);   // the boot run
  // the first answer: the summary (no list, the lists' counts) + at / refreshing / pending; ?part= one capped list (insparts.mjs)
  function insOf(p, url) {
    const c = insCache(p), name = url.searchParams.get('part');
    if (name !== null) { if (!c.v) throw fail(503, 'The first instruction scan of this project is still running'); return insPart(c.v, name, { role: url.searchParams.get('role') }); }
    if (c.busy) c.shown = true;   // a page shows the chip: the rebuild's end is an event even when the view did not change
    if (!c.v) return { project: p.name, pending: !c.error, refreshing: c.busy, error: c.error };
    // context-breakdown S7: + the last setup change in force (setupUndoOf: its launch_sig after, the median before, the prediction) for "Since the change"
    return { ...insSummary(c.v), at: c.iso, refreshing: c.busy, pending: false, error: c.error, setup: setupUndoOf(p) };
  }
  function insFile(p, id) {
    const c = insCache(p);
    if (!c.v) throw fail(503, 'The first instruction scan of this project is still running');
    const v = c.v, r = v.rows.find(x => x.id === id && x.exists);
    if (!r) throw fail(404, 'No such instruction file');
    const ev = v.evidence?.files?.[r.id] ?? null;   // META-TEND P5: read / cite marks per paragraph; the file's own findings (the list part is capped)
    const text = read(r.path, null);   // doc-findings-view S1: + each line's own age (the scan's runs) and the sections (a pure cut of the text)
    return { ...r, text, sections: text === null ? null : sectionsOf(text), ages: c.ages.get(r.id) ?? null, paras: c.paras.get(r.id)?.map(x => ({ ...x, ...paraMarks(x, ev) })) || null, evidence: ev, read_days: v.evidence?.window_days ?? null,
      findings: (v.findings || []).filter(onFile(fwdLow(r.path))) };
  }
  // META-UX-BUILD S3: Docs = the one reader. The list = the project's docs + every file of the ONE instruction scan (insCache: served at
  // once, never scanned in the request; pending before the first scan lands), grouped and capped (docparts.mjs). ?part=file&file=<key>:
  // one file - a scan row (its paragraphs with ages + its findings and rule advisories) or a project doc (its paragraphs, findings by
  // path). A project doc the scan also lists opens as that scan file.
  const fwdLow = s => String(s ?? '').replace(/\\/g, '/').toLowerCase();
  // doc-findings-view S2: a file shows every finding that has a place in it (a rule copy's file lists the finding too)
  const onFile = at => x => placeFiles(x).includes(at);
  // RM-34: two more Docs keys (purpose.mjs writes them): brief:<file> = a file of the project's briefs_dir, doc:<path> = a file under the
  // project root (a roadmap item's doc: link). Anything that leaves those folders is no key (null: the plain lookup then 404s).
  function docKeyPath(p, key) {
    const b = String(key).match(/^brief:([^\\/]+)$/), d = String(key).match(/^doc:(.+)$/);
    const inside = (dir, f) => { const r = path.relative(dir, f); return !!r && !r.startsWith('..') && !path.isAbsolute(r) ? f : null; };
    return b ? inside(briefsDirOf(p), path.join(briefsDirOf(p), b[1])) : d && p.root ? inside(path.resolve(p.root), path.resolve(p.root, d[1])) : null;
  }
  const HOOK_WHAT = Object.fromEntries(Object.entries(HOOK_RULES).map(([id, h]) => [id, h.what])), HOOK_FIXED = Object.keys(HOOK_RULES).filter(id => !HOOK_RULES[id].policy);
  // doc-findings-view H4b: a PH- row's words are its file's explain (a file that does not load: the kind's words; the hook refuses naming it),
  // its watch count the watch refusals of that rule in the last REFUSAL_DAYS (refusedOf: read once per change of the file)
  const ownWhat = p => { try { return Object.fromEntries(hookRules(p.project_dir).map(r => [r.id, r.explain])); } catch { return {}; /* see above */ } };
  async function guarantorsAt(p, v) {
    const since = Date.now() - REFUSAL_DAYS * 86400000, watched = {};
    for (const r of await refusedOf(p)) if (r.watch && r.rule && Date.parse(r.at) >= since) watched[r.rule] = (watched[r.rule] ?? 0) + 1;
    return guarantorsPart(v, { what: { ...HOOK_WHAT, ...ownWhat(p) }, watched, fixed: HOOK_FIXED }).guarantors;
  }
  async function docsAt(p, url) {
    const c = insCache(p), name = url.searchParams.get('part'), lim = Number(url.searchParams.get('limit'));
    if (name === null) return { project: p.name, ...docsListOf({ v: c.v, docs: docsList(p), limit: Number.isInteger(lim) && lim > 0 ? lim : SUB_CAP }),
      pending: !c.v && !c.error, refreshing: c.busy, error: c.v ? null : c.error, sig: insSig(p.name) };
    // doc-findings-view H3: Docs > Rules and Docs > Guarantors, cut from the same stored scan (pending: null until it lands)
    // H6: the register draft's card rides on Rules, the guarantor proposals' cards on Guarantors (fixer.mjs keeps them in the state folder)
    if (name === 'rules') return { rules: c.v ? rulesPart(c.v) : null, draft: registerDraftCard(p.state) };
    if (name === 'guarantors') return { guarantors: c.v ? await guarantorsAt(p, c.v) : null, proposals: proposalCards(p.state) };
    if (name !== 'file') throw fail(400, `unknown part ${name} (file, rules, guarantors, or none for the list)`);
    return { doc: docFile(p, c, String(url.searchParams.get('file') ?? '')) };   // the page merges it as d.doc (d.file = its key)
  }
  // RM-36: a file a run touched (the feed's activity view) opens in the reader by its path - inside the roots GET /api/file allows
  // (the project root, its state, its runs' worktrees and NOTES folders); a source file is shown as one code block
  function pathDoc(p, key) {
    const raw = key.slice(5);
    if (!path.isAbsolute(raw) || /^[\\/]{2}/.test(raw)) throw fail(400, 'path must be an absolute local path');
    const real = insideRoots(showRoots(p.state, p), raw);
    if (!real) throw fail(403, 'Outside the allowed roots (the project root, its state, its runs\' worktrees and NOTES folders)');
    // lane-outputs: an image (a lane's shots/*.png) is shown, not read as text - the page loads it from GET /api/file (same roots)
    if (IMAGE[path.extname(real).slice(1).toLowerCase()]) { if (!statS(real)?.isFile()) throw fail(404, 'File not found'); return { key, name: path.basename(real), path: real.split('\\').join('/'), image: true, text: '', lines: 0, paras: null, findings: [] }; }
    const text = read(real, null);
    if (text === null) throw fail(404, 'File not found');
    const md = /\.(?:md|markdown|txt)$/i.test(real);
    return { key, name: path.basename(real), path: real.split('\\').join('/'), text, lines: fileLines(text).length, sections: md ? sectionsOf(text) : null, paras: null, findings: [], ...(md ? {} : { code: path.extname(real).slice(1).toLowerCase() || 'text' }) };
  }
  function docFile(p, c, key) {
    if (key.startsWith('path:')) { const r = (c.v?.rows || []).find(x => x.exists && fwdLow(x.path) === fwdLow(key.slice(5))); return r ? { ...docFile(p, c, r.id), key } : pathDoc(p, key); }   // doc-findings-view S2: a scan file by its path opens as its row
    const kp = docKeyPath(p, key);   // RM-34: a lane's brief / its item's doc (the Lanes page's source links)
    if (kp) { const text = readText(kp), at = fwdLow(kp); if (text === null) throw fail(404, 'No such file');
      return { key, name: path.basename(kp), path: kp, text, lines: fileLines(text).length, sections: sectionsOf(text), paras: paragraphs(text, null), findings: (c.v?.findings || []).filter(onFile(at)) }; }
    const m = key.match(/^doc-(\d+)$/), d = m ? docsList(p)[Number(m[1])] : null;
    if (m && !d?.exists) throw fail(404, 'No such doc');
    const row = (c.v?.rows || []).find(r => r.exists && (d ? fwdLow(r.path) === fwdLow(d.path) : r.id === key));
    if (row) {
      const f = insFile(p, row.id), seen = new Set(f.findings.map(x => x.id));
      const adv = (c.v.rules?.advisories || []).filter(a => onFile(fwdLow(row.path))(a) && !seen.has(a.id));
      return { ...f, key: row.id, findings: [...f.findings, ...adv] };
    }
    if (!d) { if (!c.v) throw fail(503, 'The first instruction scan of this project is still running'); throw fail(404, 'No such file'); }
    const text = read(d.path, null) ?? '', at = fwdLow(d.path);
    return { key, name: d.tab, path: d.path, text, lines: fileLines(text).length, sections: sectionsOf(text), paras: paragraphs(text, null),
      findings: (c.v?.findings || []).filter(onFile(at)) };
  }
  // META-TEND P6: the Guard overview = a query over the advisory records of every phase + SloppaChoppa's open BLOCK findings (it owns
  // no data; first_seen / new come from the one seen store, advisory.mjs crossings). A part that fails names itself and the rest shows.
  // The instructions part is the shared scan above (pending before its first answer).
  function insForGuard(p) {
    const c = insCache(p);
    return { v: c.v ?? (c.error ? { error: c.error } : null), pending: !c.v && !c.error };
  }
  // slop-meter S1: the meter as the daily report stored it (series.json: a file read, never a scan) - the score, the band, the change in
  // 7 days; full: + the groups, 30 days of the total and the 10 worst offenders, each with its absolute path (the Docs reader's path: key)
  function meterView(p, { full = true } = {}) {
    const s = meterSeries(p.state), last = s.at(-1);
    if (!last) return null;
    const head = { day: last.day, score: last.score, band: last.band, delta: meterDelta(s.slice(0, -1), last.day, last.score) };
    if (!full) return head;
    const home = projectHome(p), since = new Date(Date.parse(last.day + 'T00:00:00Z') - 29 * 864e5).toISOString().slice(0, 10);
    return { ...head, bands: loadMeter().bands, groups: last.groups || {}, trend: s.filter(x => x.day >= since).map(x => ({ day: x.day, score: x.score })),
      top: (last.top || []).map(o => ({ ...o, abs: path.join(home, o.file).replace(/\\/g, '/') })) };
  }
  async function guardOf(p) {
    const slopLogs = slopFiles(p.state).filter(f => f.endsWith('.jsonl'));   // checks.jsonl, ratings.jsonl: kept per change (perChange), like the refusals
    await Promise.all([prime({ files: [...testsFiles(p.state), ...slopFiles(p.state).filter(f => !slopLogs.includes(f)), targetsFile(p.state), ...lintersFiles()] }), primeRules(p.project_dir)]);   // META-DASH-ASYNC R1: the parts' files on fs.promises
    const errors = [], fault = (name, e, dflt) => { errors.push(`${name}: ${String(e.message).slice(0, 200)}`); return dflt; };
    const part = (name, f, dflt) => { try { return f(); } catch (e) { return fault(name, e, dflt); } }, partA = async (name, f, dflt) => { try { return await f(); } catch (e) { return fault(name, e, dflt); } };
    const ig = insForGuard(p), ins = ig.v?.error ? (errors.push(ig.v.error), null) : ig.v, tests = part('tests', () => testedView(p.state), null), advice = await adviceOf(p).catch(e => { errors.push(`models: ${String(e.message).slice(0, 200)}`); return null; });
    // the project's one SloppaChoppa switch: off = no slop rows (his recorded holds stay on disk)
    const pol = policyOf(p).policy, slop = pol.slop.enabled;
    // S13: a held branch's open blocks from the one parse of holds.json (host.mjs openBlocks parses it again per branch: 1 MB, 8 branches on solve-shack)
    const holds = !slop ? [] : part('code', () => Object.entries(slopHolds(p.state)).map(([branch, h]) => ({ branch, run: h.run, lane: h.lane, blocks: unwaived(p.state, h.blocks) })), []);
    // RM-43: the second voice's unrated findings (thumbs) and each model rule's precision (the Rules view)
    const voiceRows = !slop ? [] : await partA('voice', () => perChange('voice ' + p.state, slopLogs, () => voiceFindings(p.state)), []);
    const precision = !slop ? [] : await partA('voice', () => { const rules = effectiveRules({ projectDir: p.project_dir }).filter(r => r.kind === 'model');
      return perChange('precision ' + p.state, slopLogs, () => voicePrecision(p.state, rules), JSON.stringify(rules.map(r => [r.id, r.title, r.level, !!r.shadow]))); }, []);
    // the first Guard scan of a project is its baseline (<state>/advisory/guard-baseline.json, one timestamp): what was open then is
    // not NEW to anyone, on that scan or later - only a crossing after it warns. It is written once the instruction scan has landed.
    const bf = path.join(p.state, 'advisory', 'guard-baseline.json');
    let at = null; try { at = Date.parse(JSON.parse(await readA(bf, 'null')).at); } catch { at = null; }
    const meter = !slop ? null : part('meter', () => meterView(p), null);
    const targets = !slop ? null : part('targets', () => pageTargets(p.state), null);   // RM-a-65: what `norn code targets` stored, for To fix
    const refused = !slop ? [] : await partA('scope', async () => { const all = await refusedOf(p), since = Date.now() - REFUSAL_DAYS * 86400000;
      const on = new Set(lanesState(worldOf(p)).filter(s => ['idle', 'finished'].includes(s.state) && s.facts.some(f => ['work', 'delivery'].includes(f.key) && f.tone === 'green')).map(s => s.lane));   // the lanes whose state says their work is on main
      return openRefusals(all.filter(r => Date.parse(r.at) >= since), runsOf(st(p)), { landed: l => on.has(l) }); }, []);   // META-DOD 2; owner 11-24: only the refusals that can still change something
    // RM-27: a SloppaChoppa row carries its rule's what / why / fix and the waiver path (the same text norn slop check prints)
    const told = new Map(holds.flatMap(h => h.blocks.map(b => ['S-' + b.fp, { ...explainOf(b.rule, p.project_dir), waiver: waiverCmd(b) }])));
    const crossed = (await crossingsAsync(p.state, guardRows({ ins, tests, advice, holds, voice: voiceRows, refusals: refused, docs: docsList(p) }))).map(r => (told.has(r.id) && told.get(r.id).what ? { ...r, explain: told.get(r.id) } : r));
    if (!Number.isFinite(at) && !ig.pending) { at = Date.now(); try { await fs.promises.mkdir(path.dirname(bf), { recursive: true }); await fs.promises.writeFile(bf, JSON.stringify({ at: new Date(at).toISOString() })); forget(bf); } catch { /* read-only state: no baseline */ } }
    const rows0 = crossed.map(r => (r.new && !(Number.isFinite(at) && Date.parse(r.first_seen) > at) ? { ...r, new: false } : r));   // no baseline yet (the scan is pending): nothing is new
    const rows = part('declines', () => markDeclines(rows0, st(p).items), rows0);   // a fixer's reasoned decline stands on its finding until the finding or its file changes
    const v = guardView(rows, { rules: ins?.rules?.counts ?? null, slop }), sent = fixSent(p, v.rows || []);
    // ui-spend-slop: the closed findings per type (lib/slophist.mjs), stepped only on a whole view - a pending scan or a failed part would close ids it merely lacks
    const hist = await slopHist(p.state, rows, { types: v.types.map(t => t.type), step: !ig.pending && !errors.length }).catch(() => null);
    return { project: p.name, ...v, rows: sent.rows, sent: sent.sent, fixcards: sent.cards ?? [], pending: ig.pending, slop, voice: pol.voice, precision, errors, hist, meter, targets };
  }
  // Fix all sent and not done yet: every ACTIVE directive a Send wrote (data.fixall) holds its findings. Those rows are marked sent
  // (sent: DEC-n) - Fix all no longer offers them, the page says they are with the fixer - until the directive is closed or the findings
  // are fixed. Without this a sent sheet came back whole once the tab was left (the sent state lived only in the page).
  function fixSent(p, rows) {
    const live = Object.values(st(p).items).filter(i => i.kind === 'directive' && i.state === 'active' && i.data?.fixall && Array.isArray(i.data.findings));
    if (!live.length) return { rows, sent: [], cards: [] };
    track(keepFindings(p.state, st(p).items, rows)).catch(() => { /* read-only state: the fixer waits for the next draw */ });   // S7: the rows `norn fix start` briefs, on fs.promises (not awaited: the answer needs none of it)
    const items = st(p).items, batch = fixBatch(policyOf(p).policy), cards = fixCards(items, { batch, root: p.root });
    const by = new Map();
    for (const d of live) for (const id of d.data.findings) if (!by.has(id)) by.set(id, d.data.fixall);
    const out = rows.map(r => (by.has(r.id) ? { ...r, sent: by.get(r.id) } : r));
    // S7: where each directive's fixer is - queued / running (its run), a card to decide (ready / failed), the rest left, or starting
    const sent = live.map(d => {
      const pl = fixPlan(d, items, { batch, readBrief: readRunBrief }), c = cards.filter(x => x.directive === d.id), run = pl.live ? items[pl.live] : null;
      const at = run ? (run.state === 'queued' ? 'queued' : 'running') : c.some(x => x.state === 'ready') ? 'card' : c.some(x => x.state === 'failed') ? 'failed' : c.length ? 'declined' : pl.next ? 'starting' : pl.left.length ? 'rest' : 'done';
      return { id: d.data.fixall, directive: d.id, n: d.data.findings.length, open: out.filter(r => r.sent === d.data.fixall).length, at: d.created ?? null,
        fixer: { at, run: pl.live ?? c[0]?.run ?? null, left: pl.left.length, more: pl.more, approved: pl.approved, ran: pl.runs.length } };
    }).filter(x => x.open > 0 || ['card', 'failed', 'declined'].includes(x.fixer.at));
    return { rows: out, sent, cards };
  }
  // META-UX-BUILD S2: ?part=summary (no list) or one sub-view's part (&limit= rows, SUB_CAP by default); no part = the full view (chips)
  async function guardAt(p, url) {
    const g = await guardOf(p), name = url.searchParams.get('part'), lim = Number(url.searchParams.get('limit'));
    if (name === null) return chipView(g);   // S5: the header + chips: no hint / tighten rows, no patch text
    if (name === 'sheet') return { sheet: { ...fixSheet(g), usage: await fixUsage(p) } };   // S6: the Fix all sheet
    return name === 'summary' ? guardSummary(g) : guardPart(g, name, Number.isInteger(lim) && lim > 0 ? lim : SUB_CAP, url.searchParams.get('batch'), url.searchParams.get('finding'));
  }
  // TESTS-RUNTIME: the Tests tab = a summary (testsView + the open Inbox questions the test machinery raised: data.area 'tests') and the
  // chosen sub-view's part (?part=suite|costs|impact|trends&limit=). Impact takes &files=a,b or &lane=<name> (that lane's changed files:
  // its worktree against the merge base with the main branch, uncommitted work included); Costs adds the merge queue's batches.
  const gitCwd = (cwd, args) => new Promise((ok, no) => execFile('git', ['-C', cwd, ...args], { timeout: 10000, windowsHide: true, maxBuffer: 16 << 20 }, (e, out) => (e ? no(e) : ok(String(out).trim()))));
  async function laneFiles(p, lane) {
    const at = lanePaths(p, lane), wt = inDir(at.worktree, subdirOf(p)), main = p.ci?.branch || 'main';
    if (!(await existsA(at.worktree))) return { error: `lane ${lane} has no worktree (${fwdP(at.worktree)})` };
    try { const mb = await gitCwd(wt, ['merge-base', main, 'HEAD']); return { files: (await gitCwd(wt, ['diff', '--name-only', '--relative', mb])).split('\n').filter(Boolean).map(fwdP) }; }
    catch (e) { return { error: `git diff of lane ${lane} failed: ${String(e.message).split('\n')[0].slice(0, 200)}` }; }
  }
  async function mergeBatches(p) {
    const dir = path.join(p.state, 'mq'), names = (await fs.promises.readdir(dir).catch(() => [])).filter(f => /^batch-\d+\.json$/.test(f)).sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0])).slice(0, 12);
    const recs = await Promise.all(names.map(f => fs.promises.readFile(path.join(dir, f), 'utf8').then(JSON.parse, () => null)));
    return recs.filter(Boolean).map(b => ({ n: b.n, status: b.status, result: b.result ?? null, gate: b.gate ?? null, skipped: b.gate_skipped ?? null, built: b.built, done: b.done_at ?? null,
      members: (b.members || []).map(m => m.id ?? m.branch), runs: (b.runs || []).map(r => ({ label: r.label, ok: r.ok, ms: r.ms, timedOut: !!r.timedOut })), gate_ms: (b.runs || []).reduce((n, r) => n + (r.ms || 0), 0) }));
  }
  async function testsAt(p, url) {
    const name = url.searchParams.get('part'), lim = Number(url.searchParams.get('limit')), limit = Number.isInteger(lim) && lim > 0 ? lim : SUB_CAP;
    await prime({ files: testsFiles(p.state, name) });
    if (name === null) {
      const items = Object.values((await stAsync(p)).items);
      const alerts = items.filter(i => i.kind === 'question' && i.state === 'open' && i.data?.area === 'tests').map(q => ({ id: q.id, title: q.data.title, options: q.data.options ?? [], recommend: q.data.recommend ?? null, created: q.created }));
      return { project: p.name, ...testedView(p.state, await suiteOf(p)), alerts };
    }
    if (name === 'impact') {
      const lanes = Object.values((await stAsync(p)).items).filter(i => i.kind === 'lane' && i.state !== 'archived').map(i => i.id.slice(2)).sort();
      const lane = url.searchParams.get('lane'), files = (url.searchParams.get('files') || '').split(',').map(s => s.trim()).filter(Boolean);
      const lf = lane ? (lanes.includes(lane) ? await laneFiles(p, lane) : { error: `no lane ${lane} in ${p.name}` }) : null;
      return testsPart(p.state, 'impact', { picked: { lanes, lane, files: lf ? lf.files ?? [] : files, error: lf?.error ?? null } });
    }
    if (name === 'runtime') return { ...await testsRuntime(p), ...testsPart(p.state, 'runtime') };   // the per-run list + the per-case medians (Slowest tests)
    return testsPart(p.state, name, { limit, merges: name === 'costs' ? await mergeBatches(p) : [], case: url.searchParams.get('case'), sort: url.searchParams.get('sort') ?? undefined, q: url.searchParams.get('q') ?? '' });
  }
  // test-diet S1: the Run time view - the worker runs of the last RUNTIME_DAYS with their wall / test split (the Runs page's transcript
  // tail, speed.mjs runSpeedA), the machine's test-cache log and the project's policy.tests
  async function testsRuntime(p) {
    const now = Date.now(), since = now - RUNTIME_DAYS * 86400e3, ended = r => (r.state === 'running' ? null : r.end?.at ?? r.updated);
    const ws = runsOf(await stAsync(p)).filter(r => isWorker(r) && (r.state === 'running' || Date.parse(ended(r)) >= since));
    await txFind(ws);
    const runs = await Promise.all(ws.map(async r => { const s = await runSpeedA(txRun(r), { projectsDir, cache, now }).catch(() => null);
      return { id: r.id, lane: r.data.lane ?? null, state: r.state, started: r.created, ended: ended(r), speed: s ? { wall_ms: s.wall_ms, test_ms: s.test_ms } : null }; }));
    return runtimePart({ runs, cache: cacheLog(cacheDirOf(p.state), { since }), policy: policyOf(p).policy, now });
  }
  // a repo file for the code viewer (Tests, Code; GET /api/source) - read-only, only inside the project repo (testtimes.repoFile: no absolute path,
  // no .. or link out, nothing under .git), text only, at most 2 MB
  async function repoSource(p, url) {
    if (!p.root) throw fail(404, 'This project has no repository folder');
    const rel = String(url.searchParams.get('file') ?? ''), real = repoFile(projectHome(p), rel);
    if (!real) throw fail(403, 'Only a file inside the project repository opens here');
    const st8 = await fs.promises.stat(real);
    if (st8.size > 2 * 1024 * 1024) throw fail(413, 'File larger than 2 MB');
    const text = await fs.promises.readFile(real, 'utf8');
    if (text.includes('\0')) throw fail(415, 'Not a text file');
    const file = rel.split('\\').join('/');   // RM-a-92 S7: its lines' use from the project's store (useFile: fs.promises only)
    return { file, text, lines: text.split(/\r?\n/).length, use: await useFile({ state: p.state, repo: projectHome(p), file }) };
  }
  // RM-a-92 S8: a repo file's history, one commit's change to it, its blame (GET /api/source/history, /api/source/blame) - /api/source's
  // guard by gitfile.sourceFile (fs.promises), git by gitfile.mjs (execFile with a time limit: a failure or an overrun is 504 with why)
  async function sourceGit(p, url, view) {
    if (!p.root) throw fail(404, 'This project has no repository folder');
    const repo = projectHome(p), { file } = await sourceFile(repo, url.searchParams.get('file')), commit = url.searchParams.get('commit');
    if (view === 'blame') return { file, ...await fileBlame(repo, file) };
    return { file, ...await (commit === null ? fileHistory(repo, file) : fileCommit(repo, file, commit)) };
  }
  // the usage a Send approves: one docs-class run as Settings routes it today, at the class's measured median cache reads (7 days)
  async function fixUsage(p) {
    await primeCost([p]);
    const e = policyOf(p).policy.executors?.docs ?? {}, who = [e.executor, [e.model, e.effort].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const c = classesFor(p, Date.now()).byClass.filter(x => x.project === p.name && x.class === 'docs').sort((a, b) => b.measured - a.measured)[0];
    const med = c?.measured ? c.cache_read.median : null;
    const run = `(docs work: ${who || 'the docs class'})${med !== null ? ` · the median docs run is ~${(med / 1e6).toFixed(1)} M cache reads (${c.measured} runs, 7 days)` : ' · no measured docs run in 7 days'}`;
    const batch = fixBatch(policyOf(p).policy);   // one run takes at most batch findings; the sheet counts the runs
    return { executor: e.executor ?? null, model: e.model ?? null, effort: e.effort ?? null, median_cache_read: med, runs: c?.measured ?? 0, run, batch, line: `One fixer run ${run}` };
  }
  // a running tick: tick.mjs's lock rule (a dead holder's lock is free at once, else the age rule)
  const lockFreshA = p => { const f = path.join(p.state, 'tick.lock'); return Promise.all([fs.promises.stat(f), fs.promises.readFile(f, 'utf8')]).then(([s, t]) => 'held' in tickLockRule(t, s.mtimeMs), () => false); };
  function lockFresh(p) { const f = path.join(p.state, 'tick.lock'), x = statS(f), t = x && readText(f); return t != null && 'held' in tickLockRule(t, x.mtimeMs); }

  // ---------- live feed: SSE per run through the run's harness adapter feed() ----------
  const FEED_MAX = 4, feeds = createFeeds({ pollMs: o.feedPollMs ?? 2000, lingerMs: o.feedLingerMs ?? 10000, max: FEED_MAX });
  const commits = new Map();   // worktree -> git log -1 (read-only, cached 30 s, async: never blocks a poll)
  // CI-47312402564: asked by the feed head on the hub's timer, outside a request, so the child is a `kid`. `git -C <wt>` runs IN the
  // worktree, and Windows removes no folder a live process runs in: left alive past close(), it failed the rmSync of a tree that holds
  // the worktree (EPERM). close() kills and awaits it; once closing none starts.
  function lastCommit(wt) {
    if (!wt) return null;
    let c = commits.get(wt);
    if (!c) { c = { at: 0, val: null, busy: false }; commits.set(wt, c); }
    if (!c.busy && Date.now() - c.at > 30000) {
      c.busy = true;
      kid('git', ['-C', wt, 'log', '-1', '--format=%h%x1f%s%x1f%cI'], { timeout: 5000 }).then(out => String(out).trim().split('\x1f'), () => []).then(([sha, subject, at]) => {
        c.busy = false; c.at = Date.now();
        c.val = sha ? { sha, subject: subject ?? '', at: at ?? null } : null;
      });
    }
    return c.val ? { ...c.val, age_min: Math.max(0, Math.round((Date.now() - Date.parse(c.val.at)) / 60000)) } : null;
  }
  // the run's own result (gap #3: `norn done`, <state>/results/RUN-n/result.json) - its outcome chip (DONE / STOPPED / HANDOFF) once
  // the worker wrote it; never a NOTES line (a lane's notes outlive its runs and are a log, not a control channel)
  async function resultMarker(state, run) {   // META-DASH-ASYNC R1: fs.promises (the head is built every feed poll)
    try {
      const j = JSON.parse(await fs.promises.readFile(resultPath(state, run), 'utf8'));
      return j?.run === run && ['done', 'stopped', 'handoff'].includes(j.outcome) ? j.outcome.toUpperCase() : null;
    } catch { return null; }
  }
  // META-DASH-ASYNC R1 (DEC-338): a feed poll runs on a timer, outside any request - each source call reads on fs.promises in a
  // snapshot of its own (the fold via stAsync; the settings files for the head's policy lines)
  // subfeed SUB1: sub = a subagent of the run (subagents.mjs subOneA's row): the SAME adapter feed, handed the run with the subagent's
  // transcript as its own - one feed implementation; its feed ends with the subagent (or its run). Each head lists the run's subagents
  function feedSource(p, id, adapter, sub = null) {
    const env = { projectsDir, codexDir, memo: new Map() }, run = async () => (await stAsync(p)).items[id];
    const now = sub ? async () => { const r = await run(); return { ...r, data: { ...r.data, transcript: sub.file }, end: { ...r.end, transcript: null } }; } : run;
    const subsOf = async r => { const f = runHarness(r.data || {}) === 'claude' ? await transcriptOf(r) : null; return f ? subRows(await subListA(f), r.state === 'running') : []; };
    const inSnap = fn => snap.run(newSnap(), fn);
    const policy = () => policyOf(p).policy;   // read per head: the run role's context lines follow a save
    return {
      // META-DOD 2: + the run's scope refusals; RM-36: full = a drawer's first poll reads the whole run (the activity view: every file it touched)
      poll: (cur, full) => inSnap(async () => { const r = adapter.feed(await now(), cur, full ? { ...env, backlog: Infinity } : env); return sub ? r : withRefusals(r, p.state, id, cur); }),   // the scope refusals are the run's: its main feed's
      ended: () => inSnap(async () => { const r = await run(); return r?.state !== 'running' || (!!sub && (await subsOf(r)).find(x => x.id === sub.id)?.state !== 'running'); }),
      head: ({ ctx, peak, window }) => inSnap(async () => {
        const [r] = await Promise.all([run(), readA(p.file), o.budgetFile ? readA(o.budgetFile, '{}') : null]);
        const d = r.data || {}, end = r.end || {}, t1 = r.state === 'running' ? Date.now() : Date.parse(r.updated), marker = await resultMarker(p.state, r.id);
        return { run: r.id, ...doerOf(r), project: p.name, lane: d.lane ?? null, kind: d.kind ?? null, role: d.role ?? null, executor: d.executor ?? null,
          model: end.model ?? d.model ?? null, effort: end.effort ?? d.effort ?? null, state: r.state, outcome: end.outcome ?? null, started: r.created,
          elapsed_min: Math.max(0, Math.round((t1 - Date.parse(r.created)) / 60000)), budget_min: d.budget_min ?? null, ctx, ctx_peak: peak ?? null,
          ...(d.kind === 'interactive' ? { ctx_limit: null, ctx_hard: null } : (({ ctx_limit, ctx_hard, ctx_role }) => ({ ctx_limit, ctx_hard, ctx_role }))(ctxView(d, policy()))), ctx_window: window ?? null, commit: lastCommit(d.worktree), marker, handoff: await hoOfA(p, r), worktree: d.worktree ?? null, ...(await briefPlanOf(d)), sub: sub?.id ?? null, subagents: await subsOf(r) };
      }),
    };
  }
  // RM-36: the activity view's plan without a todo list - the brief's numbered items, and the ones the run's NOTES name as done
  async function briefPlanOf(d) {
    const [brief, notes] = await Promise.all([d.brief ? readA(d.brief) : '', d.notes ? readA(d.notes) : '']), items = briefItems(brief);
    return { brief_items: items, notes_done: items.length ? namedDone(items, notes, { doneWord: true }) : [] };
  }
  async function openFeed(req, res, url) {
    const p = one(url), id = url.searchParams.get('run') ?? '', r = stCached(p).items[id];
    if (!r || r.kind !== 'run') throw fail(404, 'No such run');
    const fam = harnessOf(r.data.executor, (p.executors || {})[r.data.executor]), adapter = fam ? ADAPTERS[fam] : null;
    if (!adapter?.feed) throw fail(404, `No live feed for executor ${r.data.executor}`);
    // &sub=<id>: one of the run's subagents (Claude Code: its own transcript under the session's subagents folder), by the folder's listing
    const subId = url.searchParams.get('sub'), main = subId && fam === 'claude' ? await transcriptOf(r) : null, sub = main ? await subOneA(main, subId) : null;
    if (subId && !sub) throw fail(404, `No subagent ${subId} of ${id}`);
    const from = decodeCursor(req.headers['last-event-id'] ?? url.searchParams.get('from') ?? '');
    if (!(await feeds.join(sub ? `${p.name}/${id}/${sub.id}` : `${p.name}/${id}`, () => feedSource(p, id, adapter, sub), res, from, { full: url.searchParams.get('full') === '1' }))) throw fail(429, `Too many live feeds: close one first (max ${FEED_MAX})`);
  }

  // ---------- state stream: record appends + flags pushed to the page, so it never polls ----------
  const STREAM_MAX = 16, streams = createStreams({ pollMs: o.streamPollMs ?? 1000, pulseMs: o.streamPulseMs ?? 15000, deriveMs: o.deliverablesTtlMs ?? 60000, lingerMs: o.streamLingerMs ?? 10000, max: STREAM_MAX, boot });
  // META-DASH-ASYNC R1: the hub polls on its own timers, which inherit the opening request's snapshot (AsyncLocalStorage) - each call
  // runs in a fresh one (a stale snapshot would hide every flip); the kick primes its project first (its derivations then read memory)
  const fresh = fn => snap.run(newSnap(), fn);
  // dash-speed S5: poll = the hub's 1 s poll drives the project's store (the store's own timer then skips it); size = the store's stat
  const streamSource = p => ({ project: p.name, hbDir: path.join(p.state, 'hb'), poll: async () => { const s = await pollStore(p); rmAppended(p); return f => s.entry(f)?.size ?? 0; },
    files: Object.fromEntries(RECORD_FILES.map(f => [f, path.join(p.state, f + '.jsonl')])),
    flags: () => fresh(async () => { const [a, b, quiet, tick_locked] = await Promise.all([...pausedFiles(p).map(existsA), existsA(quietFlag(p)), lockFreshA(p)]); return { paused: a || b, quiet, tick_locked }; }),
    // what the tabs show besides records: the ledger, the account usage reading (burn), live usage, the docs, the branch scan (a landed Scan now /
    // tick refresh repaints the Branches view), and the async caches (git-derived deliverables, account usage) - one stat per file +
    // two timestamps per poll; kick() keeps the caches fresh while watched
    sig: () => fresh(async () => (await Promise.all([p.ledger, readingFile(path.dirname(path.resolve(p.state))), o.liveUsage, branchesFile(p.state), ...(p.docs || []).map(d => d.path)].map(f => (f ? statSig(f) : '-'))))
      .concat([dlv.get(p.name)?.sig ?? '-', acct.sig ?? '-', rm.get(p.name)?.hash ?? '-', plans.get(p.name)?.hash ?? '-']).join('|')),   // cache CONTENT hashes: an unchanged refresh is no event
    // DEC-341: a new instruction view / the end of a rebuild a page shows as "refreshing" goes out at once, outside the pulse window
    // (bounded: one change per rebuild, a rebuild at most one per insTtlMs)
    urgent: () => insSig(p.name),
    kick: () => fresh(async () => { await primeFor([p]); accountKick(); }).catch(() => { /* the next kick retries */ }) });   // the children: the refresher's
  async function openStream(req, res, url) {
    const ps = pick(url, { all: true }), from = decodeCursor(req.headers['last-event-id'] ?? '');
    if (!(await streams.join(ps.map(p => p.name).join('|'), ps.map(streamSource), res, from))) throw fail(429, `Too many dashboard tabs open (max ${STREAM_MAX})`);
  }

  // ---------- the controller chat: one thread per project (engine/lib/chat.mjs); the process is started by the first message and
  // stopped when idle. Harness, model, effort, idle minutes, raw shell and the hand-off thresholds (policy.context.controller) are
  // the Settings rows, read LIVE by the chat (chatConfig): a Settings save needs no dashboard restart.
  function chatModel(p) {
    const b = policyOf(p);
    if (!isCoordinatorModel(loadCatalogue(), b.checkin_model) || !EFFORTS.includes(b.checkin_effort)) throw fail(400, 'Invalid check-in model or effort in the machine budget');
    if (b.chat_executor !== 'claude') throw fail(400, `chat_executor ${b.chat_executor} is not wired yet (only claude; H5) - set it back to claude`);
    return b;
  }
  const chats = new Map(), chatStreams = new Set();
  function chatConfig(p) {
    const b = chatModel(p), model = b.chat_model || b.checkin_model, effort = b.chat_effort || b.checkin_effort, cat = loadCatalogue();
    if (!isCoordinatorModel(cat, model) || !EFFORTS.includes(effort)) throw fail(400, 'Invalid chat model or effort in the machine budget');
    return { executor: b.chat_executor, exe: machine.claude?.exe ?? 'claude', model, effort,
      idleMs: o.chatIdleMs ?? (Number.isInteger(b.chat_idle_min) && b.chat_idle_min > 0 ? b.chat_idle_min * 60000 : undefined),
      rawShell: ['off', 'ask', 'on'].includes(b.chat_raw_shell) ? b.chat_raw_shell : 'off', context: { ...CONTEXT_DEFAULT, ...(b.policy?.context?.controller || {}) },
      // what the picker / /model / /effort may choose (the Settings rows' own lists: the coordinator models, and the catalogue's Claude
      // aliases that name one, so /model fable cannot reach a model the row does not offer), the usage estimate for /cost
      choices: { models: coordinatorModels(cat), efforts: EFFORTS, alias: Object.fromEntries(Object.entries(cat.aliases.claude).filter(([, id]) => isCoordinatorModel(cat, id))) }, perPct: b.usd_per_pct || null };
  }
  function chatOf(p) {
    let c = chats.get(p.name);
    if (!c) {
      chatConfig(p);   // a bad Settings value is a 400 before any chat exists
      c = createChat({ project: p, config: () => chatConfig(p), spawnFn: o.chatSpawnFn, env: cliEnv });
      chats.set(p.name, c);
    }
    return c;
  }
  // C3: the chat profile's outbox (cards, timeouts, shown files) reaches the thread on every read too - also while no process runs
  function drainChat(p, any = true) { try { const c = chatOf(p); if (any) c.drain(); } catch (e) { if (!e.status) throw e; /* no chat-capable executor: nothing to drain into */ } }
  // META-DASH-ASYNC R1: a GET's drain - the outbox is listed on fs.promises; only events waiting there run the (sync, writing) drain;
  // the thread is read into the request snapshot first (readThread is a lookup after this; S13: a chat made by this GET read it sync
  // for its pick) and again after a drain that wrote to it
  async function drainChatA(p) {
    const any = (await readdirA(outboxDir(p.state))).some(e => e.name.endsWith('.json'));
    await readTextA(threadFile(p.state));
    drainChat(p, any); if (any) { forget(threadFile(p.state)); await readTextA(threadFile(p.state)); }
  }
  const actFail = e => (e instanceof ActError ? fail(e.status, e.message) : e);
  // POST /api/chat/undo: the Undo of a done card - the verb the card names, written by the dashboard for the owner (no model)
  async function chatUndo(p, line) {
    if (!Number.isInteger(line) || line < 0) throw fail(400, 'line must be the thread line of a done card');
    const items = readThread(p.state).items, l = items[line], u = l?.undo;
    if (l?.kind !== 'done' || !u) throw fail(400, `thread line ${line} is not a done card with an Undo`);
    if (items.some(x => x.kind === 'undone' && x.line === line)) throw fail(409, 'Undone already');
    const why = `undo from the chat (thread line ${line})`, runOf = id => runsOf(st(p)).find(r => r.id === id);
    if (u.verb === 'revoke' && /^DIR-(?:[a-z][a-z0-9]{0,15}-)?\d+$/.test(u.id)) await rec(p, { kind: 'directive', ev: 'revoke', id: u.id, by: 'dashboard', data: {} });
    else if (u.verb === 'stop' && RUN_ID_RE.test(u.run)) {
      const r = runOf(u.run);
      if (r?.state !== 'queued') throw fail(409, `${u.run} is ${r?.state ?? 'gone'}: Undo withdraws only a queued run`);
      await stopRunAsync({ state: p.state, locksDir: o.locksDir ?? path.join(path.dirname(path.resolve(p.state)), 'locks'), run: u.run, by: 'dashboard', intent: { kind: 'withdrawn' }, why });
    } else if (u.verb === 'requeue' && RUN_ID_RE.test(u.run) && RUN_ID_RE.test(u.from)) {
      try { await requeueRunAsync({ state: p.state, run: u.run, after: runOf(u.from)?.data.after ?? [], by: 'dashboard', why }); } catch (e) { throw fail(e.code === 3 ? 409 : 400, e.message); }
    } else throw fail(400, `no undo verb ${u.verb}`);
    await viewsA(p);
    chatOf(p).note('undone', { line, verb: u.verb, by: 'owner' });
    return { ok: true, line, verb: u.verb };
  }
  function chatStatus(p) {
    const c = chats.get(p.name);
    if (c) return c.status();
    const t = threadState(readThread(p.state).items);
    return { running: false, busy: false, segment: t.seg?.n ?? null, session_id: t.seg?.session_id ?? null };
  }
  // ---------- META-CONTROLLER C2: the Home tab (Look 3) = the thread + its side columns; reading it starts no chat process ----------
  async function homeOf(p) {
    await drainChatA(p);
    const s = st(p), runs = runsOf(s), lines = readThread(p.state).items, seg = threadState(lines).seg;
    // a card with no created time sits in the thread at its record's last event
    const needs = (await inbox(p)).filter(isNeed).map(n => (n.created ? n : { ...n, created: s.items[n.id]?.updated ?? null }));
    const events = homeEvents({ thread: lines, runs, dwarf: dwarfOf, items: Object.values(s.items), ledger: p.ledger ? (await tail(p.ledger, 400)).map(parseLedgerLine) : [], needs });
    const m = policyOf(p), usageLine = [...lines].reverse().find(l => l.kind === 'usage' && (!seg || l.seg === seg.n));
    // C5: model / effort / raw shell as the NEXT start will use them (Settings, live); the context meter amber past no_new_step_k; the cost line
    const live = (() => { try { return chatConfig(p); } catch { return null; } })(), cc = m.policy?.context?.controller ?? {}, day = new Date(); day.setHours(0, 0, 0, 0);
    // META-CHAT-CONTROLS R1: the chat's pick (picker, /model, /effort) over the Settings rows; both shown; the session's own commands for the "/" menu
    const pick = chatPick(lines), dm = live?.model ?? seg?.model ?? m.checkin_model ?? null, de = live?.effort ?? seg?.effort ?? m.checkin_effort ?? null;
    const status = { ...chatStatus(p), executor: live?.executor ?? seg?.executor ?? m.chat_executor ?? 'claude', model: pick?.model ?? dm,
      effort: pick?.effort ?? de, pick, defaults: { model: dm, effort: de }, choices: live?.choices ?? null, commands: chatCommands(lines), norn_commands: NORN_COMMANDS, raw_shell: live?.rawShell ?? 'off',
      ctx: usageLine?.ctx ?? null, handoff_k: cc.handoff_k ?? null, no_new_step_k: cc.no_new_step_k ?? null,
      cost: chatCost(lines, { since: day.getTime(), perPct: m.usd_per_pct || null }) };
    const nodes = new Map((await agents(p)).map(n => [n.id, n])), today = new Date().toDateString(), byNew = (a, b) => String(b.created).localeCompare(String(a.created));
    // + a run that just ended HANDOFF and waits for its resume verdict (handoffOf step 'ending'): the lane is not idle, it hands off
    const now = runs.filter(r => (['running', 'queued', 'claimed'].includes(r.state) || (r.end?.outcome === 'handoff' && !r.resume && hoOf(p, r)?.step === 'ending')) && r.data.kind !== 'checkin' && r.data.role !== 'helper')
      .map(r => { const n = nodes.get(r.id) ?? {}; return { run: r.id, lane: r.data.lane ?? null, ...doerOf(r), state: r.state, ran_min: n.ran_min ?? null, ctx: n.ctx ?? null, handoff: n.handoff ?? hoOf(p, r) }; })
      .sort((a, b) => (a.state === 'running' ? 0 : 1) - (b.state === 'running' ? 0 : 1));
    const u = usage(p, m, await spendDayOf(p, m)), items = Object.values(s.items);
    const side = { now, usage: { used: u.weeklyUsed ?? null, stop: u.weeklyStopPct ?? null }, interval_min: m.policy?.cadence?.checkin_interval_min ?? null,
      checkins_paused: stopsCheckins(pauseOfP(p)), limits: limitLines(p.state),   // RM-37: Pause check-ins / Pause everything   // META-LIMIT-GATE: executors out of quota
      waiting: needs.map(n => ({ id: n.id, type: n.type, title: n.title ?? n.id, created: n.created ?? null })),
      ruled: items.filter(i => i.kind === 'decision' && new Date(i.created).toDateString() === today).sort(byNew).slice(0, 6)
        .map(d => ({ id: d.id, text: d.data.question ? `${d.data.question}: ${d.data.choice ?? ''}` : d.data.choice ?? d.data.text ?? '', created: d.created, state: d.state })),
      orders: items.filter(i => i.kind === 'directive' && i.state === 'active').sort(byNew).slice(0, 8).map(d => ({ id: d.id, text: d.data.text ?? '', created: d.created })) };
    return { project: p.name, now: iso(), events, needs_you: needsYou(needs), approvals: events.filter(e => e.kind === 'approval' && e.state === 'pending').length, status, side };
  }
  // GET /api/file?project=&path=: an image the thread shows inline, served only from the allow-listed roots - the project root, its
  // state dir, and the worktree + NOTES folder of each of its runs (shots live beside the work that made them). Real paths are compared
  // (no .. or link escapes); anything else is refused.
  const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  const realOf = f => fs.promises.realpath(path.resolve(f)).catch(() => null);   // META-DASH-ASYNC R1: libuv realpath (= realpathSync.native) on the threadpool
  // C3: the same roots norn_show may show (chatact.showRoots: + the briefs dir and lane worktrees / NOTES folders)
  const fileRoots = p => showRoots(p.state, p);
  async function fileOf(p, url) {
    const raw = url.searchParams.get('path');
    if (!raw) throw fail(400, 'path is required');
    if (!path.isAbsolute(raw) || /^[\\/]{2}/.test(raw)) throw fail(400, 'path must be an absolute local path');
    const real = await realOf(raw), f = real ?? realPath(raw);   // a missing file: its real folder + name (an 8.3 short spelling is judged, 404, not refused)
    const inside = r => { const rel = path.relative(r, f); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); };
    if (!fileRoots(p).some(inside)) throw fail(403, 'Outside the allowed roots (the project root, its state, its runs\' worktrees and NOTES folders)');
    const type = IMAGE[path.extname(f).slice(1).toLowerCase()];
    if (!type) throw fail(415, 'Only images (png, jpg, webp, gif)');
    const stat = real ? await fs.promises.stat(real).catch(() => null) : null;
    if (!stat?.isFile()) throw fail(404, 'File not found');
    if (stat.size > 32 * 1024 * 1024) throw fail(413, 'Image larger than 32 MB');
    return { type, data: await fs.promises.readFile(real) };
  }

  // GET /api/chat?live=1: Server-Sent Events, one `line` event per thread line (id = its line number) from `from` / Last-Event-ID + 1,
  // then each line as it is appended
  // META-DASH-ASYNC R1: the thread is read on fs.promises, so the replay and the subscription are no longer one tick - it subscribes
  // first (lines appended meanwhile wait), reads, replays, then sends the waiting lines past the replay (by line number: no repeat, no gap)
  async function openChat(p, res, from) {
    if (chatStreams.size >= STREAM_MAX) throw fail(429, `Too many chat streams open (max ${STREAM_MAX})`);
    const c = chatOf(p), early = [];
    let send = (l, i) => early.push([l, i]);
    const off = c.subscribe((l, i) => send(l, i));
    chatStreams.add(res);
    res.on('close', () => { off(); chatStreams.delete(res); });
    let t;
    try { forget(threadFile(p.state)); await readTextA(threadFile(p.state)); t = readThread(p.state, from); } catch (e) { off(); chatStreams.delete(res); throw e; }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const write = (l, i) => { try { res.write(`id: ${i}
event: line
data: ${JSON.stringify(l)}

`); } catch { /* gone */ } };
    t.items.forEach((l, k) => write(l, from + k));
    for (const [l, i] of early) if (i >= t.count && i >= from) write(l, i);
    send = write;
  }

  async function body(req) {
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw fail(415, 'Use application/json');
    const chunks = []; let size = 0;
    for await (const b of req) { size += b.length; if (size > 32768) throw fail(413, 'Request body too large'); chunks.push(b); }
    let data; try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400, 'Invalid JSON'); }
    if (!plain(data)) throw fail(400, 'Request body must be an object'); return data;
  }
  const projectOf = data => { if (!projects.length) throw noProject(); const p = projects.find(x => x.name === (data.project ?? firstP().name)); if (!p) throw fail(404, `Unknown project ${data.project}`); return p; };
  // META-DASH-ASYNC R1 (option a): a POST's record write + its views on fs.promises (recordAsync / writeViewsAsync)
  const rec = async (p, ev) => { try { const r = await recordAsync(p.state, ev); await viewsA(p); return { ok: true, id: r.id, seq: r.seq }; } catch (e) { if (e instanceof RecordError) throw fail(409, e.message); throw e; } };

  // META-ROADMAP S3 (SPEC sec. 3): the owner's roadmap edits - ONE item event per POST, by dashboard (the page token, as every
  // dashboard write). An edit of an existing item sends the rev it saw (its last event seq) and a move the order it saw under the
  // target parent: either moved on = 409, nothing written. The reply carries the rebuilt tree; the ROADMAP view follows the edit.
  const RM_OPS = ['add', 'edit', 'move', 'link', 'unlink', 'drop', 'reopen'];
  async function roadEdit(p, op, data) {
    if (!RM_OPS.includes(op)) throw fail(404, 'Not found');
    for (const k of ['status', 'phase', 'progress']) if (k in data) throw fail(400, `${k} is derived from the item's links, never typed`);
    const R = loadRoadmap(p.state), opt = (o, k, v = data[k]) => (v === undefined ? o : { ...o, [k]: v });
    const strs = (v, name) => { if (v === undefined) return []; if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw fail(400, `${name} must be a list of strings`); return v; };
    let id, ev, links = [];
    if (op === 'add') {
      links = strs(data.links, 'links');
      const theme = data.kind === 'theme';
      ev = { ev: 'create', data: opt(opt(opt({ title: data.title, kind: theme ? 'theme' : 'item', links }, 'parent', theme ? undefined : data.parent), 'after'), 'horizon', data.horizon || undefined) };
      if (data.note) ev.data.note = data.note;
    } else {
      id = String(data.id ?? '');
      const it = R.items[id];
      if (!it) throw fail(404, `${id} does not exist`);
      if (!Number.isInteger(data.rev)) throw fail(400, 'rev is required: the last event seq of the item the page saw');
      const cur = it.history.at(-1).seq;
      if (data.rev !== cur) throw fail(409, `${id} changed elsewhere (seq ${cur}; the page saw ${data.rev}). Reload and edit again.`);
      if (op === 'edit') ev = { data: ['title', 'note', 'horizon', 'caveat'].reduce((o, k) => opt(o, k, (k === 'horizon' || k === 'caveat') && data[k] === '' ? null : data[k]), {}) };
      if (op === 'move') {
        if (!Array.isArray(data.order)) throw fail(400, 'a move names the order it saw: order = the ids under the target parent');
        const dest = 'parent' in data ? data.parent : it.parent, now = R.kids[dest || ''] || [];
        if (JSON.stringify(now) !== JSON.stringify(data.order)) throw fail(409, `The order changed elsewhere (under ${dest || 'the root'}). Reload and move again.`);
        ev = { data: opt(opt(opt({}, 'parent'), 'after'), 'ref', data.ref || undefined) };
      }
      if (op === 'link' || op === 'unlink') { ev = { data: { links: strs(data.links, 'links') } }; if (op === 'link') links = ev.data.links; else ev.data.links = ev.data.links.map(t => linkForm(t, id, homeIdOf(p.state))); }
      if (op === 'drop') { ev = { data: opt({ why: data.why }, 'ref', data.ref || undefined) }; if (typeof data.ref === 'string' && data.ref) links = refTerm(data.ref); }
      if (op === 'reopen') ev = { data: { why: data.why } };
      ev.ev = op;
    }
    // ROAD-LINK-FORM: a link / add stores the form checkLinks returns (this home's lanes bare on its own items, another home's prefixed)
    try { const st = checkLinks(p.state, links, { project: p, item: op === 'add' ? null : id }); if (op === 'add' || op === 'link') ev.data.links = st; } catch (e) { if (e instanceof RoadmapError) throw fail(400, e.message); throw e; }
    let r;
    try { r = await recordAsync(p.state, { kind: 'item', id, by: 'dashboard', ...ev }, { views: false }); }
    catch (e) { if (e instanceof RecordError) throw fail(e.code === 2 ? 400 : 409, e.message); throw e; }
    const tree = await rmBuild(p, ...await sigsOf(p));
    if (tree && !tree.error) await writeRoadmapViewAsync(p.state, tree, roadmapViewPath(p.state, p));   // a hand-edited view stays refused (norn road warns)
    return { ok: true, id: r.id, seq: r.seq, tree };
  }

  // ---------- META-ADOPT A3 (SPEC meta-adopt sec. 5): the dashboard front end of `norn adopt` ----------
  // Every route is a thin call into what the CLI uses: the slow or git-heavy verbs (scan, project new, draft) run the CLI itself as a
  // child (the server never blocks on a 3 s scan), decide / apply / close call engine/lib/adopt.mjs in-process. Writes carry the page
  // token and are recorded by role dashboard; a decide names the part sha the page saw (stale = 409, nothing written).
  const keyOf = r => path.resolve(String(r)).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const fwdP = r => String(r).replace(/\\/g, '/');
  const projectAt = root => projects.find(p => p.root && keyOf(p.root) === keyOf(root))?.name ?? null;
  // dash-speed S5: a child CLI's appends are not this process's writes (no dirty mark): the stores poll once it exits, so the route
  // reads them at once (an adopt draft, then a close that reads the new proposal)
  function metaCli(args, { timeout = 120000, env = null } = {}) {
    return new Promise(resolve => {
      execFile(process.execPath, [META_CLI, ...args], { env: env ? { ...cliEnv, ...env } : cliEnv, timeout, windowsHide: true, maxBuffer: 32 << 20 }, (e, out, errText) =>
        Promise.all([...stores.values()].map(c => c.store.poll())).catch(() => { /* the next poll retries */ })
          .then(() => resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(out || ''), err: String(errText || '') })));
    });
  }
  // a CLI refusal -> its one error line; "exists / already / is open|applied|closed / no proposal / REFUSED" are conflicts (409)
  const cliFail = r => {
    const msg = (/^REFUSED: (.*)$/m.exec(r.out)?.[1]) || (/^error: (.*)$/m.exec(r.err)?.[1]) || (r.err || r.out).trim().split(/\r?\n/)[0] || `exit ${r.code}`;
    return fail(r.code === 4 || /already registered|exists: never|is open|is applied|is closed|no proposal|one open proposal/.test(msg) ? 409 : r.code === 2 ? 400 : 500, msg);
  };
  const scans = new Map();   // repo root -> { at, facts } (+ busy while a scan runs): one scan per root at a time, kept 10 min
  async function scanRoot(root, { fresh = false } = {}) {
    const k = keyOf(root), c = scans.get(k);
    if (c?.busy) return c.busy;
    if (c?.facts && !fresh && Date.now() - c.at < 600000) return c.facts;
    const busy = metaCli(['adopt', 'scan', '--root', root, '--json']).then(r => {
      if (r.code) { scans.delete(k); throw cliFail(r); }
      const facts = JSON.parse(r.out); scans.set(k, { at: Date.now(), facts }); return facts;
    });
    scans.set(k, { ...(c || {}), busy });
    return busy;
  }
  const rulesFile = p => path.join(p.project_dir || path.dirname(p.file), RULES_FILE);
  /** what the latest proposal saw, else a scan already cached; never a new scan (the Overview asks every poll) */
  function factsKnown(p) {
    const P = existsS(p.state) ? proposalOf(p.state) : null;
    if (P?.facts_file) { try { return JSON.parse(read(path.join(p.state, P.facts_file))); } catch { /* moved: the cache */ } }
    return (p.root && scans.get(keyOf(p.root))?.facts) || null;
  }
  /** the repo's own agent rules files (CLAUDE.md, AGENTS.md ...) at its root and its subdir: every worker's own tool reads them, so they ARE rules */
  const agentPaths = p => !p.root ? [] : [...new Set(['', subdirOf(p)])].flatMap(d => AGENT_FILES.map(f => [path.join(p.root, d, f), (d ? d + '/' : '') + f]));   // [abs, shown]; primeFor stats them
  const agentFilesIn = p => agentPaths(p).filter(([abs]) => existsS(abs)).map(([, shown]) => shown);
  /** where the caps were chosen: a caps profile decision, else a cap in budget.json (Settings writes it) that is not the starter cap
   *  `norn setup` wrote unasked (the default profile's), else null - nobody chose them */
  function capsChosen(p, s, items) {
    if (items.some(capsRec)) return 'decision';
    const prof = loadProfiles().profiles.find(x => x.default), starter = prof ? profileBudget(prof, { found: profileFor(p, s).found }) : {};
    return REQUIRED_CAPS.some(k => Number.isFinite(s.budget[k]) && s.budget[k] !== starter[k]) ? 'budget' : null;
  }
  /** the setup gaps of one project: rules, caps chosen, the merge gate, the roadmap (a corrupt one throws: it is no "empty roadmap") */
  function setupOf(p) {
    const items = Object.values(st(p).items), facts = factsKnown(p), s = settingsState(p), view = policyOf(p);
    const roadmap = Object.values(loadRoadmap(p.state).items).filter(i => i.state === 'open').length;
    const agentFiles = agentFilesIn(p), rulesFrom = [...((p.rules_read_whole || []).length || existsS(rulesFile(p)) ? [RULES_FILE] : []), ...agentFiles];
    const caps = capsChosen(p, s, items);
    return { project: p.name, rules: rulesFrom.length > 0, rules_from: rulesFrom, caps_chosen: !!caps, caps_from: caps, gate: p.merge?.gate?.cmd ?? null,
      found_gate: facts?.commands?.find(c => c.id === 'test')?.cmd ?? null,
      roadmap, agent_files: agentFiles, version: s.version, caps: Object.fromEntries(['max_claude_workers', 'max_codex', ...(view.max_agy != null ? ['max_agy'] : []), 'weekly_stop_pct'].map(k => [k, view[k] ?? null])), profile_now: profileNow(p, s) };
  }
  /** "Set it": merge.gate.cmd into project.json on the Settings write path (the version the page saw, one atomic write) */
  async function saveGate(p, cmd, version) {
    const s = settingsState(p);
    if (version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and set the gate again.');
    const merge = s.proj.merge || {};
    await atomicA(p.file, JSON.stringify({ ...s.proj, merge: { ...merge, gate: { ...(merge.gate || {}), cmd } } }, null, 2) + '\n');
    reloadProjects(true);
    return { ok: true, gate: cmd, written: [p.file] };
  }
  // context-breakdown S6 (PLAN 4.3): Context > Review the setup - one role's review (ctxsetup setupOf; keep_used: "Keep what the runs used")
  // from the Context view's measured items, and its save on the Settings write path: the version the page saw (stale: 409, nothing written),
  // one atomic write of project.json with only policy.launch's changed keys, one "context setup" decision with the launch before and after,
  // their launch_sig, the median before and the prediction. Undo (data.undo: the decision) writes the before back while the after is in force.
  const setupRec = i => i.kind === 'decision' && i.data?.lane === 'settings' && i.data?.question === SETUP_Q;
  const launchNow = s => s.proj.policy?.launch ?? null;
  function setupUndoOf(p, s = settingsState(p)) {
    const d = Object.values(st(p).items).filter(setupRec).sort((a, b) => decNum(b) - decNum(a))[0];
    return d && !d.data.undoes && JSON.stringify(d.data.to ?? null) === JSON.stringify(launchNow(s))
      ? { id: d.id, role: d.data.role, choice: d.data.choice, at: d.created, after: d.data.launch_sig?.after ?? null, median_before: d.data.median_before ?? null, predicted: d.data.predicted ?? null } : null;
  }
  function setupReview(p, data, save = false) {
    const s = settingsState(p), role = String(data.role ?? '');
    if ((save || data.version !== undefined) && data.version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the setup again.');   // the first review asks without one
    if (!PROFILE_ROLES.includes(role)) throw fail(400, `role must be one of ${PROFILE_ROLES.join(', ')}`);
    const m = insCache(p).v?.measured; if (!m) throw fail(503, 'The first instruction scan of this project is still running');
    const part = m.items?.[role] ?? null, cells = (m.roles || []).find(r => r.key === role)?.cells ?? [], policy = s.proj.policy ?? {};
    const keep = data.keep_used === true ? keepUsed({ part, policy, role }) : null;
    if (keep?.none) return { s, none: keep };
    let r; try { r = ctxSetupOf({ part, cells, policy, role, profile: profileOf(policy, role, { claudeDir: machine.claude?.config_dir }), ticks: keep ?? data.ticks ?? null }); } catch (e) { throw fail(e.status ?? 400, e.message); }
    return { s, r, keep };
  }
  const setupAnswer = (p, { s, r, keep, none }) => (none ? { ok: true, version: s.version, none: none.none, runs: none.runs, undo: setupUndoOf(p, s) }
    : { ok: true, version: s.version, ...r, next: undefined, say: setupLines(r), why: keep?.why ?? null, undo: setupUndoOf(p, s) });
  async function setupSave(p, data) {
    if (data.undo !== undefined) {
      const s = settingsState(p), id = String(data.undo), u = setupUndoOf(p, s);
      if (data.version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the setup again.');
      if (u?.id !== id) throw fail(409, `${id} is not the last setup change in force: nothing to undo (a later change or an Undo came after it)`);
      const d = st(p).items[id], policy = s.proj.policy ?? {}, back = withLaunch(policy, d.data.from), role = d.data.role;
      await atomicA(p.file, JSON.stringify({ ...s.proj, policy: back }, null, 2) + '\n'); reloadProjects(true);
      const r = { role, lines: [{ text: `undo of ${id}` }], diff: { before: launchNow(s), after: d.data.from }, predict: null };
      const dec = (await rec(p, setupDecision(r, { sigBefore: launchSig(profileOf(policy, role), memoryOf(policy, role)), sigAfter: launchSig(profileOf(back, role), memoryOf(back, role)), undoes: id }))).id;
      return { ok: true, written: [p.file], decision: dec };
    }
    const v = setupReview(p, data, true);
    if (v.none) throw fail(409, v.none.none);
    const { s, r } = v, policy = s.proj.policy ?? {}, role = r.role;
    if (!r.changed) return { ok: true, written: [], decision: null, lines: [] };
    await atomicA(p.file, JSON.stringify({ ...s.proj, policy: r.next }, null, 2) + '\n'); reloadProjects(true);
    const sig = pol => launchSig(profileOf(pol, role, { claudeDir: machine.claude?.config_dir }), memoryOf(pol, role));
    const dec = (await rec(p, setupDecision(r, { sigBefore: sig(policy), sigAfter: sig(r.next) }))).id;
    return { ok: true, written: [p.file], decision: dec, lines: r.lines, predict: r.predict };
  }
  async function adoptView(p) {
    const P = existsS(p.state) ? proposalOf(p.state) : null;
    let facts = factsKnown(p), scanError = null;
    if (!facts && p.root) { try { facts = await scanRoot(p.root); } catch (e) { scanError = e.message; } }
    const pick = readExecutor(p), consent = { ...pick, cap_min: 15 };
    consent.line = consentLine({ executor: pick.executor, model: pick.model, provider: p.executors?.[pick.executor]?.base_url ? p.executors[pick.executor] : undefined }).replace(/\. Choose --read.*$/, '');
    let rd = null;
    if (P) {
      const s = st(p), runs = runsOf(s).filter(r => r.data.lane === 'adopt' && String(r.data.q ?? '').startsWith(P.id + ' read '))
        .sort((a, b) => Number(a.id.split('-').pop()) - Number(b.id.split('-').pop()));
      const r = runs.at(-1), hist = readEvents(recordsFile(p.state, 'proposal')).filter(e => e.id === P.id);
      if (r) rd = { id: r.id, dwarf: dwarfOf(r), state: r.state, executor: r.data.executor ?? null, model: r.data.model ?? null, started: r.created,
        attempt: runs.length, ingested: hist.some(h => h.ev === 'draft' && h.data?.run === r.id) };
    }
    let lane = null;
    const fp = P?.parts.find(x => x.id === 'first'), fl = fp?.applied && fp.lines.find(l => !l.already && !(fp.decision?.off || []).includes(l.id));
    if (fl) { try { const name = laneNameOf(fl.text), at = lanePaths(p, name); lane = { name, task: fl.text, worktree: fwdP(at.worktree), branch: at.branch, brief: fwdP(at.brief), exists: !!st(p).items[laneId(name, p.state)] }; } catch { /* no lane paths */ } }
    return { project: p.name, title: p.title ?? p.name, root: p.root ?? null, facts, scan_error: scanError, interview: facts ? interviewOf(facts) : [], consent,
      setup: setupOf(p), proposal: P, read: rd, lane, answer_keys: ANSWER_KEYS };
  }
  /** the git repos beside the registered projects (a browser cannot hand a folder path to a local server); none yet: the home's code folders */
  async function reposNear() {   // META-DASH-ASYNC R1: listed on fs.promises
    const roots = projects.map(p => p.root).filter(Boolean);
    const dirs = roots.length ? [...new Set(roots.map(r => path.dirname(path.resolve(r))))]
      : [home, ...['dev', 'code', 'src', 'projects', 'repos', 'git', 'source/repos'].map(d => path.join(home, d))];
    const out = [];
    for (const d of dirs) {
      const ents = (await readdirA(d)).filter(e => e.isDirectory() && !e.name.startsWith('.'));
      const git = await Promise.all(ents.map(e => existsA(path.join(d, e.name, '.git'))));
      for (const [i, e] of ents.entries()) {
        const r = path.join(d, e.name);
        if (git[i]) out.push({ name: e.name, path: fwdP(r), registered: projectAt(r), note: `in ${fwdP(d)}` });
      }
    }
    return out.sort((a, b) => (a.registered ? 1 : 0) - (b.registered ? 1 : 0) || a.name.localeCompare(b.name)).slice(0, 40);
  }
  const answersOf = v => {
    if (v === undefined) return {};
    if (!plain(v)) throw fail(400, 'answers must be an object');
    const a = {};
    for (const [k, x] of Object.entries(v)) {
      if (!ANSWER_KEYS.includes(k)) throw fail(400, `unknown answer ${k} (answers: ${ANSWER_KEYS.join(', ')})`);
      if (typeof x !== 'string') throw fail(400, `answer ${k} must be text`);
      if (line(x)) a[k] = line(x).slice(0, 1000);
    }
    return a;
  };
  const strList = (v, name) => { if (v === undefined) return []; if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) throw fail(400, `${name} must be a list of line ids`); return v; };
  const adoptCall = fn => {
    const map = e => {
      if (e instanceof AdoptError) return fail(/is (applied|closed)|no proposal yet/.test(e.message) ? 409 : 400, e.message);
      if (e instanceof RecordError) return fail(e.code === 2 ? 400 : 409, e.message);
      if (e instanceof LaneError) return fail(e.code === 1 ? 500 : 400, e.message);
      return e;
    };
    try { const r = fn(); return r && typeof r.then === 'function' ? r.catch(e => { throw map(e); }) : r; } catch (e) { throw map(e); }
  };
  async function adoptPost(route, data) {
    if (route === '/api/project/new') {
      if (!o.metaRoot) throw fail(409, 'this dashboard was started with explicit --project files: add a project with norn project new --root <repo>');
      const root = str(data.root, 'root', 1000);
      const r = await metaCli(['project', 'new', '--root', root, '--non-interactive', ...(data.name ? ['--name', str(data.name, 'name', 80)] : [])]);
      if (r.code) throw cliFail(r);
      reloadProjects(true);
      const name = projectAt(root);
      if (!name) throw fail(500, `project new wrote no registered project for ${fwdP(root)}: ${r.out.trim().split(/\r?\n/).at(-1)}`);
      return { ok: true, project: name, out: r.out.trim().split(/\r?\n/) };
    }
    const p = projectOf(data);
    if (route === '/api/adopt/draft') {
      if (typeof data.read !== 'boolean') throw fail(400, 'read must be true (one read-only agent run, its cost stated) or false (the free facts-only draft)');
      const answers = answersOf(data.answers), args = ['adopt', 'draft', '--project', p.file, '--state', p.state, '--as', 'dashboard',
        ...Object.entries(answers).flatMap(([k, v]) => ['--answer', `${k}=${v}`])];
      if (data.read) {
        if (data.executor !== undefined && !/^[a-z0-9][a-z0-9_.-]*$/i.test(String(data.executor))) throw fail(400, 'executor: a configured executor name');
        const r = await metaCli([...args, '--read', ...(data.executor ? ['--executor', String(data.executor)] : [])]);
        if (r.code) throw cliFail(r);
        const m = /^(ADP-[\w-]+) read (RUN-[\w-]+) started/m.exec(r.out);
        if (!m) throw fail(500, 'the read did not report its run: ' + r.out.trim());
        return { ok: true, id: m[1], run: m[2] };
      }
      const r = await metaCli([...args, '--no-read']);
      if (r.code) throw cliFail(r);
      const m = /^(ADP-[\w-]+) (opened|re-drafted)/m.exec(r.out);
      return { ok: true, id: m?.[1] ?? proposalOf(p.state)?.id ?? null, created: m?.[2] === 'opened' };
    }
    if (route === '/api/adopt/decide') {
      if (!['approve', 'skip'].includes(data.verdict)) throw fail(400, 'verdict must be approve or skip');
      if (typeof data.sha !== 'string' || !data.sha) throw fail(400, 'sha is required: the part sha the page saw');
      const P = proposalOf(p.state);
      if (!P || P.state !== 'open') throw fail(409, P ? `${P.id} is ${P.state}: start a new draft` : 'no proposal yet: draft one first');
      const x = P.parts.find(y => y.id === data.part);
      if (!x) throw fail(400, `${P.id} has no part ${data.part} (${P.parts.map(y => y.id).join(' | ')})`);
      if (x.sha !== data.sha) throw fail(409, `${P.id} ${x.id} changed since the page drew it (a new draft). Reload and review it again.`);
      const pick = data.pick === undefined ? undefined : String(data.pick);
      const r = await adoptCall(() => adoptDecideAsync(p.state, { part: x.id, verdict: data.verdict, off: strList(data.off, 'off'), on: strList(data.on, 'on'), ...(pick !== undefined ? { pick } : {}), ...(data.edits !== undefined ? { edits: data.edits } : {}), by: 'dashboard' }));
      return { ok: true, ...r, proposal: proposalOf(p.state) };
    }
    if (route === '/api/adopt/apply') {
      const r = await adoptCall(() => adoptApplyAsync(p.state, { project: p, by: 'dashboard', metaRoot: metaRootDir }));
      reloadProjects(true); await viewsA(p);
      return { ok: true, ...r, proposal: proposalOf(p.state) };
    }
    if (route === '/api/adopt/close') {
      const r = await adoptCall(() => adoptCloseAsync(p.state, { why: str(data.why ?? 'not now', 'why', 400), by: 'dashboard' }));
      return { ok: true, ...r };
    }
    if (route === '/api/adopt/rule') {   // "Write one rule": RULES.md beside project.json + rules_read_whole (never the repo)
      const r = await adoptCall(() => addRuleAsync(p, str(data.text, 'Rule', 400)));
      reloadProjects(true);
      return { ok: true, ...r };
    }
    if (route === '/api/adopt/caps') {   // "Keep the starter caps": a choice, recorded like a profile pick (the scheduler stays off)
      return rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'adopt', question: 'caps profile', choice: 'the starter caps (kept)', why: 'kept from the dashboard' } });
    }
    if (route === '/api/adopt/gate') {   // the Overview merge gate step's one click: the proposed command -> merge.gate.cmd
      if (typeof data.version !== 'string' || !data.version) throw fail(400, 'version is required: the settings version the page saw');
      return saveGate(p, str(data.cmd, 'cmd', 1000), data.version);
    }
    if (route === '/api/adopt/rehearse') {   // the first lane on the fake executor: spends nothing, shows the whole path
      const name = String(data.lane ?? ''), at = adoptCall(() => lanePaths(p, name));
      if (!st(p).items[laneId(name, p.state)]) throw fail(404, `lane ${name} does not exist`);
      return { ok: true, ...(await platform.rehearse(p, name, at.brief)) };
    }
    throw fail(404, 'Not found');
  }

  // INBOX-REPLIES: start the check-in that replies in a Q's thread now; a running one (or a pause) leaves it to the next tick
  async function replyNow(p) {
    if (pausedFiles(p).some(existsS)) return 'paused';
    if (lockFresh(p) || checkinStarting) return 'next';
    checkinStarting = true;
    try { await platform.tick(p); return 'started'; } catch { return 'next'; } finally { const t = setTimeout(() => { checkinStarting = false; }, 5000); t.unref(); }
  }

  async function post(route, data) {
    if (route === '/api/project/new' || route.startsWith('/api/adopt/')) return adoptPost(route, data);
    const p = projectOf(data);
    const rmo = route.match(/^\/api\/roadmap\/([a-z]+)$/);
    if (rmo) return roadEdit(p, rmo[1], data);
    if (route === '/api/claim/take') {   // RM-46 S3: the owner's take over of another home's STALE work claim (the CLI checks stale on this home's clock)
      if (typeof data.lane !== 'string' || !/^[a-z][a-z0-9]{0,7}\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(data.lane)) throw fail(400, 'lane must be <home>/<lane>');
      const r = await metaCli(['claim', 'take', data.lane, '--project', p.name, ...(machineFile ? ['--machine', machineFile] : [])]);
      if (r.code) throw cliFail(r);
      return { ok: true, line: r.out.trim() };
    }
    if (route.startsWith('/api/sync/')) {   // NORN-UI-SYNC: Settings > Sync
      if (!['/api/sync/plan', '/api/sync/apply', '/api/sync/ledger', '/api/sync/reconcile', '/api/sync/name'].includes(route)) throw fail(404, 'Not found');
      if (route === '/api/sync/name') {   // dash-owner-1123 s.6: name a home (sync.mjs renameHome: the claims ref + the names cache)
        const cfg = metaRootDir ? ledgerConfig(machine, { metaRoot: metaRootDir, machineFile }) : null, r = cfg ? renameHome(cfg, { home: String(data.home ?? ''), name: String(data.name ?? ''), by: 'dashboard' }) : { off: true };
        if (r.ok) return r; throw r.off ? fail(409, 'This project is not synced: no ledger, no home names') : r.refused ? fail(400, r.refused.join('; ')) : fail(500, r.error); }
      return syncPost(p, route, data);
    }
    if (route === '/api/answer') {
      if (data.from !== undefined) {   // META-Q-RECONCILE R1: "already answered in DEC-m" - the owner words the DEC recorded
        if (typeof data.from !== 'string' || !/^DEC-(?:[a-z][a-z0-9]{0,15}-)?\d+$/.test(data.from)) throw fail(400, 'from must be a DEC-n');
        return rec(p, { kind: 'question', ev: 'answer', id: String(data.id), by: 'dashboard', data: { from: data.from } });
      }
      const id = String(data.id), q = st(p).items[id];
      if (data.seen !== undefined) {   // inbox-thread S7: "Got it" - the owner read the reply that closed his thread (his seen on it: records.mjs)
        const C = closingOf(q);
        if (!C || C.seq !== data.seen) throw fail(409, `${id} has no such unread closing reply any more (you saw it, or a newer reply came). Reload.`);
        return rec(p, { kind: 'question', ev: 'seen', id, by: 'dashboard', data: { seq: C.seq } });
      }
      if (data.ruling !== undefined) {   // INBOX-REPLIES: the owner's one tap on the ruling the controller proposed from their words
        const P = rulingOf(q);
        if (!P || P.seq !== data.ruling) throw fail(409, `${id} has no such proposed ruling any more (a newer message or reply). Reload.`);
        return rec(p, { kind: 'question', ev: 'answer', id, by: 'dashboard', data: { text: `Rule: ${P.key ? `(${P.key}) ` : ''}${P.text} - yes`, via: 'dashboard', ruling: P.seq, ...(P.key ? { choice: P.key } : {}) } });
      }
      const text = str(data.text, 'Answer', 4000);
      if (data.choice !== undefined && typeof data.choice !== 'string') throw fail(400, 'choice must be a string');
      // INBOX-REPLIES: typed words are a message to the controller, not a ruling - unless they are a bare option key ("b", "(b)").
      // The message goes in the Q's thread (it stays open) and a check-in starts at once to reply, so the owner does not wait a tick.
      const choice = data.choice || (q?.kind === 'question' ? pickOf(text, q.data.options) : null);
      if (choice) {
        const r = await rec(p, { kind: 'question', ev: 'answer', id, by: 'dashboard', data: { text, via: 'dashboard', choice } });
        try { await platform.tick(p); } catch { /* the scheduled tick applies it then */ }   // item 8 (MAIL-9 d): an answer starts a tick at once
        return r;
      }
      const r = await rec(p, { kind: 'question', ev: 'say', id, by: 'dashboard', data: { text, via: 'dashboard' } });
      return { ...r, said: true, reply: await replyNow(p) };
    }
    if (route === '/api/first-task') {   // META-OOTB F-1: the owner's first task = a directive + lane `first` + its worktree / branch / brief
      const text = str(data.text, 'Task', 4000);
      try { const r = await newLaneAsync(p, { name: data.lane === undefined ? FIRST_LANE : String(data.lane), task: text, by: 'dashboard' }); await viewsA(p); return { ok: true, ...r }; }
      catch (e) { if (e instanceof LaneError) throw fail(e.code === 1 ? 500 : 400, e.message); if (e instanceof RecordError) throw fail(409, e.message); throw e; }
    }
    // gap #5: a restatement of an active directive = 409 carrying the match (dup: the page says it in plain words and offers Open DIR-n /
    // Replace it with this wording); new: true creates it anyway, replace: DIR-n creates it and supersedes DIR-n by it (both recorded).
    // card: the repeat detector's card this approves (rules.mjs askedBy closes the card on it)
    if (route === '/api/directive') {
      const text = str(data.text, 'Directive', 4000), dup = dupOf(st(p).items, text), card = /^A-[0-9a-f]{10}$/.test(data.card ?? '') ? data.card : null;
      const replace = data.replace == null ? null : String(data.replace), old = replace ? st(p).items[replace] : null;
      if (replace && !(old?.kind === 'directive' && old.state === 'active')) throw fail(400, `${replace} is not an active directive`);
      if (dup && data.new !== true && !replace) throw Object.assign(fail(409, dupMessage(dup, 'new: true')), { body: { dup: { id: dup.id, line: dup.line, why: dup.why } } });
      const r = await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text, via: 'dashboard', ...(card ? { card } : {}), ...(dup && dup.id !== replace ? { distinct_from: [dup.id] } : {}) } });
      if (replace) await rec(p, { kind: 'directive', ev: 'supersede', id: replace, by: 'dashboard', data: { by: r.id, why: 'restated: replaced by this wording from the dashboard' } });
      return { ...r, ...(replace ? { superseded: replace } : {}) };
    }
    if (route === '/api/directive/revoke') return rec(p, { kind: 'directive', ev: 'revoke', id: String(data.id), by: 'dashboard', data: {} });
    if (route === '/api/decision/overrule') return rec(p, { kind: 'decision', ev: 'overrule', id: String(data.id), by: 'dashboard', data: { text: str(data.text, 'Overrule text', 4000), ...(data.rework_lane ? { rework_lane: String(data.rework_lane) } : {}) } });
    // the Branches sub-view's row actions: `norn branches <verb>` in a child (git never blocks the loop); each answer carries its Undo
    if (route === '/api/branches/refresh') return { ok: true, started: spawnRefresh(p, p.state) };
    if (route === '/api/branches/act') {
      const verb = String(data.act ?? ''), arg = verb === 'rmwt' ? data.path : data.branch;
      if (!['delete', 'rmwt', 'adopt', 'undo'].includes(verb)) throw fail(400, 'act must be delete | rmwt | adopt | undo');
      if (verb !== 'undo' && (typeof arg !== 'string' || !arg || arg.startsWith('-'))) throw fail(400, verb === 'rmwt' ? 'path is required' : 'branch is required');
      if (!p.file) throw fail(400, 'the project has no project.json');
      const args = [META_CLI, 'branches', ...(verb === 'undo' ? ['undo', '--undo', JSON.stringify(data.undo ?? {})] : [verb, arg]), ...(verb === 'adopt' && data.lane ? ['--lane', String(data.lane)] : []), '--json', '--project', p.file, '--state', p.state];
      let o; try { o = await run(process.execPath, args, { timeout: 120000 }); } catch (e) { throw fail(409, String(e.message).replace(/^Process exited \d+: /, '').replace(/^error: /, '').split('\n')[0]); }
      const r = JSON.parse(String(o).trim().split('\n').pop());
      return { ok: true, act: verb, ...r, undo: verb === 'delete' || verb === 'rmwt' ? r : verb === 'adopt' ? { lane: r.lane } : null };
    }
    if (route === '/api/lane/archive') return rec(p, { kind: 'lane', ev: data.unarchive === true ? 'unarchive' : 'archive', id: laneId(String(data.lane), p.state), by: 'dashboard', data: data.override ? { override: String(data.override) } : {} });   // item 9: work not on main needs the owner's override (records.mjs)
    if (route === '/api/handedit') {   // GAP-8: "Let Norn take it back" (a .bak of the hand text, then the views rewritten) or "Keep my version"
      if (!['takeback', 'keep'].includes(data.choice)) throw fail(400, 'choice must be takeback or keep');
      if (typeof data.file !== 'string' || !data.file) throw fail(400, 'file is required');
      try {
        if (data.choice === 'keep') return { ok: true, ...(await keepEdit(p.state, data.file)) };
        const r = await takeBack(p.state, data.file), v = await viewsA(p);
        return { ok: true, ...r, regenerated: v.written.some(f => path.resolve(f) === path.resolve(r.file)) };
      } catch (e) { if (e.code === 409) throw fail(409, e.message); throw e; }
    }
    if (route === '/api/pause') {
      // every pause is `norn pause` / `norn resume` run as a child, so the dashboard and the CLI pause the same way. Exactly one of
      // { mode, why? } | { runs: [run id], why? } (a safe pause of each) | { resume: run id | 'all' }
      const runs = Array.isArray(data.runs) ? data.runs.map(String) : null, asks = ['mode', 'runs', 'resume'].filter(k => data[k] !== undefined);
      if (asks.length !== 1) throw fail(400, 'give exactly one of mode | runs | resume');
      if (runs && (!runs.length || !runs.every(r => RUN_ID_RE.test(r)))) throw fail(400, 'runs must be run ids');
      if (data.resume !== undefined && !(data.resume === 'all' || RUN_ID_RE.test(String(data.resume)))) throw fail(400, 'resume must be a run id or all');
      const args = data.mode !== undefined ? ['pause', '--mode', String(data.mode)] : runs ? ['pause', ...runs] : data.resume === 'all' ? ['resume', '--all'] : ['resume', String(data.resume)];
      const r = await metaCli([...args, ...(data.why && data.resume === undefined ? ['--why', line(data.why)] : []), '--state', p.state, '--as', 'dashboard']);
      if (r.code) throw cliFail(r);
      return { ok: true, out: r.out.trim() };
    }
    // pause half only picks (reads): its confirm posts the runs to /api/pause { runs }
    if (route === '/api/pause/half') return pickHalf(p.state, { nearEnd: nearEndMin(policyOf(p).policy) });
    if (route === '/api/requeue') {   // MERGE-FIRST: the priority control of a queued run (Runs, Lanes) - re-queued at that priority, its after: kept
      const r = st(p).items[String(data.run)];
      if (!r || r.kind !== 'run' || r.state !== 'queued') throw fail(409, 'Run is not queued any more. Refresh.');
      let out;
      try { out = await requeueRunAsync({ state: p.state, run: r.id, by: 'dashboard', why: `priority ${data.priority} set on the dashboard`, priority: data.priority }); } catch (e) { throw fail(e.code === 3 ? 409 : 400, e.message); }
      await viewsA(p);
      if (plans.has(p.name)) plans.get(p.name).at = 0;   // the next Plan read asks again
      return { ok: true, ...out };
    }
    if (route === '/api/stop') {
      if (data.confirm !== true) throw fail(400, 'confirm must be true');
      let intent; try { intent = parseIntent(String(data.intent ?? '')); } catch (e) { throw fail(400, e.message); }   // RM-a-134: a stop says what is meant by it
      const r = st(p).items[String(data.run)];
      if (!r || r.kind !== 'run' || r.state !== 'running') throw fail(409, 'Run is not running. Refresh.');
      try { const ev = await stopRunAsync({ state: p.state, locksDir: o.locksDir ?? path.join(path.dirname(path.resolve(p.state)), 'locks'), run: r.id, by: 'dashboard', intent, ...(data.why ? { why: line(data.why) } : {}) }); return { ok: true, seq: ev.seq }; }
      catch (e) { if (e instanceof RecordError) throw fail(409, e.message); throw e; }
    }
    if (route === '/api/settings') return saveSettings(p, data.changes, data.version, data.profile);
    if (route === '/api/guarantor') return switchGuarantor(p, data);   // doc-findings-view H4b: Docs > Guarantors' switch (H6: a proposal's Install / Discard)
    if (route === '/api/settings/review') return reviewSettings(p, data.changes, data.version);
    if (route === '/api/models/refresh') return modelsRefresh(p);   // settings-models S5: Settings > Executors & models, Refresh now
    if (route === '/api/context/setup/review') return setupAnswer(p, setupReview(p, data));   // context-breakdown S6
    if (route === '/api/context/setup') return setupSave(p, data);
    if (route === '/api/settings/capacity-undo') return capUndo(p, String(data.id ?? ''));   // fair-slots item 8d
    if (route === '/api/audit') {   // META-TEND P5: an audit hunk card's tap - accept (a decision + the directive the check-in applies) or decline (a decision)
      if (!['accept', 'decline'].includes(data.verdict)) throw fail(400, 'verdict must be accept or decline');
      const c = auditsView(p, loadState(p.state).items).cards.find(x => x.id === data.id);
      if (!c) throw fail(409, 'That hunk is no longer open (decided already). Reload.');
      const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'audit', advisory: c.id, question: `audit hunk ${c.id} (${c.run}): ${placeText(c.places[0])}`,
        choice: data.verdict === 'accept' ? 'accepted: apply the hunk' : 'declined: keep the text', why: c.why } });
      const d = data.verdict === 'accept' ? await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: acceptText(c).slice(0, 4000), via: 'dashboard' } }) : null;
      return { ...r, directive: d?.id ?? null };
    }
    if (route === '/api/fixall' && data.rest) {   // S7: "n left: send the fixer for the rest (m runs)" = ONE decision (lane fixall, rest_of) approving m more runs
      const items = st(p).items, d = items[String(data.rest)];
      if (!d || d.kind !== 'directive' || !d.data?.fixall || d.state !== 'active') throw fail(409, 'That Fix all is closed. Reload.');
      const u = await fixUsage(p), pl = fixPlan(d, items, { batch: u.batch, readBrief: readRunBrief });
      if (pl.live || pl.next || !pl.left.length) throw fail(409, pl.live ? `The fixer run ${pl.live} is still on it.` : pl.next ? 'The approved runs are not all done yet.' : 'Nothing is left.');
      const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: FIX_LANE, rest_of: d.id, runs: pl.more, question: `Fix all ${d.id}: ${pl.left.length} finding(s) left`,
        choice: `send the fixer for the rest (${pl.more} run${pl.more === 1 ? '' : 's'})`, why: `The owner's tap approves ${pl.more} more fixer run(s): ${u.line}. Each drafts at most ${u.batch} findings; nothing lands before Apply.` } });
      return { ok: true, id: r.id, directive: d.id, runs: pl.more, left: pl.left.length };
    }
    if (route === '/api/fixresult') {   // S7 (REPORT s.3 step 4): the result card's tap - Apply all (minus skipped files) or Discard = ONE decision (+ ONE directive: the audit accept path)
      if (!['apply', 'discard'].includes(data.choice)) throw fail(400, 'choice must be apply or discard');
      const items = st(p).items, batch = fixBatch(policyOf(p).policy), c = fixCards(items, { batch, root: p.root }).find(x => x.run === String(data.run));
      if (!c) throw fail(409, 'That result is decided already. Reload.');
      if (data.choice === 'apply' && c.state !== 'ready') throw fail(409, c.state === 'declined' ? 'The fixer declined every finding: there is nothing to apply.' : 'This run drafted no hunk: there is nothing to apply.');
      const skip = (Array.isArray(data.skip) ? data.skip.map(String) : []).filter(x => c.files.some(f => f.file === x));
      const kept = c.files.filter(f => !skip.includes(f.file)).reduce((n, f) => n + f.n, 0), choice = data.choice === 'apply' && kept ? 'apply' : 'discard';
      const d = items[c.directive], pl = fixPlan(d, items, { batch, readBrief: readRunBrief }), { ids: took, open } = verdictIds(c), done = new Set([...pl.resolved, ...took]);
      const closes = d.state === 'active' && (d.data.findings || []).every(x => done.has(x));
      const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall-result', directive: c.directive, run: c.run, ids: took, ...(open.length ? { open } : {}), choice, skipped_files: skip,
        question: `Fixer result ${c.run} (${c.directive}): ${c.n} hunk(s) in ${c.files.length} file(s)`, why: choice === 'apply' ? `The owner applies ${kept} hunk(s)${skip.length ? `; skipped: ${skip.join(', ')}` : ''}.` : c.state === 'declined' ? 'The fixer declined every finding with a reason: nothing to apply. Each decline stands on its finding (Slop page: accept it or re-scope).' : 'The owner discards the drafts: nothing changes.' } });
      const text = verdictText(c, { choice, skip, close: closes ? r.id : null });
      const x = text ? await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: text.slice(0, 4000), via: 'dashboard' } }) : null;
      return { ...r, directive: x?.id ?? null, closes };
    }
    if (route === '/api/fixdecline') {   // a declined finding's owner tap: accept the decline (the finding closes) or re-scope it (a new fix sentence: offered again)
      if (!['accept', 'rescope'].includes(data.verdict)) throw fail(400, 'verdict must be accept or rescope');
      const scope = data.verdict === 'rescope' ? line(data.scope ?? '').slice(0, 300) : null;
      if (data.verdict === 'rescope' && !scope) throw fail(400, 're-scope needs the new fix sentence (scope)');
      const r0 = (await guardOf(p)).rows.find(x => x.id === String(data.id) && x.declined);
      if (!r0) throw fail(409, 'That finding is not declined now (decided already, or it changed). Reload.');
      const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: DECLINE_LANE, finding: r0.id, run: r0.declined.run, verdict: data.verdict, ...(scope ? { scope } : {}),
        question: `${r0.id} declined by ${r0.declined.run}: ${r0.declined.why}`.slice(0, 600), choice: scope ? `re-scope: ${scope}` : 'accept the decline: close the finding',
        why: scope ? `The owner re-scopes the fix of ${r0.id} (was: ${r0.action ?? '-'}); Fix all offers it again with the new fix.` : `The owner accepts ${r0.declined.run}'s reason; the finding is closed.` } });
      return { ...r, finding: r0.id };
    }
    if (route === '/api/fixall' && data.curate) {   // doc-findings-view S5: "Curate this file" (the Docs reader's head) = Send's ONE decision + ONE directive, its one finding the file's curation row
      const c = insCache(p), f = docFile(p, c, String(data.curate));
      if ((!f.id && !/^doc-\d+$/.test(f.key ?? '')) || f.image || f.code || !f.sections) throw fail(400, 'Curate takes an instruction file of the scan or a project doc (a markdown file)');
      const own = curateGuard(f);   // Q3 A: the owner's home files and Norn's prompts are shown, and sent only on his own tap
      if (own && data.tap !== true) throw fail(403, `${path.basename(String(f.path))} is ${own}: it is curated only on your own tap`);
      const row = curateRow(f, { keep: (s, text) => keepSection(text, s) }), items = Object.values(st(p).items);
      const wasDir = items.find(i => i.kind === 'directive' && i.state === 'active' && i.data?.fixall && (i.data.findings || []).includes(row.id));
      if (wasDir) return { ok: true, id: wasDir.data.fixall, directive: wasDir.id, n: 1, again: true };
      const u = await fixUsage(p), name = String(f.path).split('\\').join('/'), cf = row.curate.findings.length;
      const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: FIX_LANE, question: `Curate ${name} on ${p.name}: ${row.curate.sections.length} section(s), ${cf} finding(s)`,
        choice: `send the fixer: curate this file${own ? ` (${own}: tapped)` : ''}`, why: `The owner's tap on "Curate this file" approves ONE fixer run: ${u.line}. It drafts the file's whole change by the rulings (DEC-b-226 Q1 A, Q-b-111 Q2 A+C, Q3 A) and edits nothing; it lands only on Apply on its one result card.`,
        findings: [row.id], curate: name, usage: u.line, runs: 1, batch: u.batch, ...(own ? { tap: own } : {}) } });
      const d = await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: `Curate ${name} (${r.id}): the engine starts ONE read-only fixer run by code ${u.run}; it drafts the file's whole change (its ${cf} finding(s), its section table, the owner's rulings) and edits nothing; the owner applies it on one result card. A check-in never reads this id: ${row.id}`.slice(0, 4000), via: 'dashboard', findings: [row.id], fixall: r.id } });
      await writeFindings(p.state, d.id, [row]);   // the curation row is no guard row: keepFindings would never write it
      return { ok: true, id: r.id, directive: d.id, n: 1, again: false };
    }
    if (route === '/api/fixall') {   // META-UX-BUILD S6 (REPORT s.3 step 2, DIR-65 Q2 A): Send the fixer = ONE decision + ONE directive (the audit card's path) with the ids
      const g = await guardOf(p);
      if (g.pending) throw fail(409, 'The instruction-file scan is still running: reload the sheet when it lands.');
      if (!data.id && data.sig !== fixSheet(g).sig) throw fail(409, 'The findings changed since the sheet was drawn. Reload it and look again.');
      // ui-context-docs: { id, way? } = one finding from the Docs reader's line popover, the same decision + directive as the sheet
      let x; try { x = data.id ? fixOne(g, { id: String(data.id), way: data.way ?? null }) : fixPick(g, { keys: data.keys, picks: data.picks }); } catch (e) { throw fail(e.status ?? 400, e.message); }
      const items = Object.values(st(p).items);   // the same open set sent again (a second tap): the pair it wrote, no second pair
      const was = items.find(i => i.kind === 'decision' && i.state === 'in-force' && i.data.lane === 'fixall' && i.data.set === x.set);
      const wasDir = was && items.find(i => i.kind === 'directive' && i.state === 'active' && i.data.fixall === was.id);
      if (wasDir) return { ok: true, id: was.id, directive: wasDir.id, n: x.ids.length, again: true };
      const u = await fixUsage(p), ways = x.picks.map(q => `${q.key}: ${q.way} (${q.ids.length})`).join('; ');
      const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall', question: `Fix all on ${p.name}: ${x.ids.length} finding(s) in ${x.batches} batch(es)`,
        choice: `send the fixer${ways ? ` - your call: ${ways}` : ''}`, why: `The owner's tap on the Fix all sheet approves ${runsFor(x.ids.length, u.batch)} fixer run(s) of at most ${u.batch} findings: ${u.line}. It drafts every change and edits nothing; a change lands only on Apply on its one result card (DIR-65 Q2 A).`,
        findings: x.ids, picks: x.picks.map(q => ({ key: q.key, way: q.way, n: q.ids.length })), usage: u.line, set: x.set, runs: runsFor(x.ids.length, u.batch), batch: u.batch } });
      const m = runsFor(x.ids.length, u.batch), head = `Fix all (${r.id}): the engine starts the fixer by code (${m} run${m === 1 ? '' : 's'} of at most ${u.batch} findings ${u.run}) on ${x.ids.length} finding(s)${ways ? `; your call: ${ways}` : ''}. A check-in never reads these ids. It drafts every change as hunks in the audit format and edits nothing; the owner applies them on one result card. Findings:`;
      const ids = []; let len = head.length;
      for (const id of x.ids) { if (len + id.length + 1 > 3900) break; ids.push(id); len += id.length + 1; }
      const text = `${head} ${ids.join(' ')}${ids.length < x.ids.length ? ` +${x.ids.length - ids.length} more (every id in ${r.id} and in this directive's findings)` : ''}`;
      const d = await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text, via: 'dashboard', findings: x.ids, fixall: r.id } });
      await writeFindings(p.state, d.id, fixerRows(g.rows, x.ids));   // the brief's rows kept before the answer: the guard GET's keepFindings writes them after its own answer, not awaited
      return { ok: true, id: r.id, directive: d.id, n: x.ids.length, again: false };
    }
    if (route === '/api/slop/rate') {   // RM-43: a thumb on a second-voice finding = one rating line (the last one counts); only a stored model finding
      if (typeof data.fp !== 'string' || typeof data.up !== 'boolean') throw fail(400, 'fp (a finding fingerprint) and up (true or false) are needed');
      try { return { ok: true, ...hostWrite(p.state, { type: 'rating', fp: data.fp, up: data.up, by: 'dashboard' }) }; } catch (e) { throw fail(400, e.message); }
    }
    if (route === '/api/advice') {   // META-TEND P4: the advice card's one tap - apply its Settings change, or keep the setting; both recorded
      if (!['apply', 'keep'].includes(data.verdict)) throw fail(400, 'verdict must be apply or keep');
      const c = (await adviceOf(p, true)).cards.find(x => x.key === data.key);
      if (!c) throw fail(409, 'That advice is no longer open (decided, or the numbers changed). Reload.');
      const saved = data.verdict === 'apply' ? await saveSettings(p, c.change, settingsState(p).version) : null;
      const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'advice', question: `${c.title} (${c.check})`, advice: c.key,
        choice: data.verdict === 'apply' ? `applied: ${Object.entries(c.change).map(([k, v]) => `${k} = ${v}`).join(', ')}` : 'kept the setting as it is',
        why: `${c.text} Source: ${c.source?.ref ?? '-'} read ${c.source?.read ?? '-'}. ${c.trial}.` } });
      adviceMemo.delete(p.name); costViews.clear();
      return { ...r, settings: saved };
    }
    throw fail(404, 'Not found');
  }
  // the Settings save path (the Settings tab, and the advice card's one tap with the version it read just now)
  // META-PROFILE-BUG R1: only the changed keys are written (onlyChanged); a save filled from a profile ({ name, cost }) records the
  // "caps profile" decision with the profile's values and the owner's own keys of that save (profileNow counts them)
  // META-DASH-ASYNC R1: genAfterPolicy for the server - the precondition in-process, the regeneration (installProject: a run of sync
  // writes) as the CLI child `norn gen --project` (as scanRoot runs its scan): its stdout = lines, its "error: " lines = problems
  async function genA(p) {
    const g = genWhyNot(p); if (g.not) return g.not;
    const r = await metaCli(['gen', '--project', p.file], { env: { META_ROOT: p.meta } });
    const ls = t => t.split(/\r?\n/).filter(Boolean);
    return { ran: true, problems: ls(r.err).map(l => l.replace(/^error: /, '')), lines: ls(r.out) };
  }
  // doc-findings-view H4b (PLAN-HOMES s.4 "The switch", DEC-b-228): one hook guarantor switched by the owner (this page's token; records.mjs
  // refuses a decision that switches one off from any other role). { id, from (the state the page showed: stale = 409), to, why }. The
  // decision first (the rule, from, to, the why), then ONE file: a PH- rule's own (its mode), or project.json through the Settings save (a
  // built-in id's policy key, read from the file now: the loaded project's policy is the one of its load). The stored scan is asked again, so the Guarantors view shows the new state on its next read.
  async function switchGuarantor(p, data) {
    const id = String(data.id ?? ''), why = typeof data.why === 'string' ? data.why.trim() : '';
    if (data.from === 'proposed') return proposalAct(p, id, data.to, why);
    if (data.from === 'drafted' && id === 'register') return registerApply(p, data.to, why);
    if (!id || !['on', 'watch', 'off'].includes(data.to)) throw fail(400, 'id and to (on | watch | off) are required');
    if (!why) throw fail(400, `why is required: the decision that switches ${id} keeps your reason`);
    let s; try { s = guarantorSwitch({ ...p, policy: settingsState(p).proj.policy ?? {} }, id, data.to, { from: data.from }); } catch (e) { throw fail(e.stale ? 409 : 400, e.message); }
    const d = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'guarantors', question: `guarantor ${id}`, choice: `${s.from} -> ${s.to}`, why: why.slice(0, 600), guarantor: { id, from: s.from, to: s.to } } });
    let written;
    if (s.file) { await atomicA(s.file, s.text); written = [s.file.split(path.sep).join('/')]; }
    else written = (await saveSettings(p, { [s.key]: s.value }, settingsState(p).version)).written.map(x => x.split(path.sep).join('/'));
    const c = ins.get(p.name); if (c) c.at = 0;
    return { ok: true, id, decision: d.id, state: s.to, written };
  }
  // doc-findings-view H6 (PLAN-HOMES s.4 "How a guarantor is proposed"): a proposal card's buttons on the same switch (from: proposed):
  // Install off (to watch), Install on (only where the proposal allows it, Q1 = A), Discard. The STORED proposal is checked again by code
  // (installGuarantor: schema + fixture, the register row; never the page's copy), then the decision, then the rule file and the row's link
  // in the project folder - nothing in the project's repo. The card ends either way.
  async function proposalAct(p, id, to, why) {
    const a = guarantorProposal(p.state, id);
    if (!a) throw fail(404, `no proposal ${id}: reload the Guarantors view`);
    if (!['watch', 'on', 'discard'].includes(to)) throw fail(400, 'a proposal goes to watch (Install off), on (Install on) or discard');
    if (!why) throw fail(400, `why is required: the decision on ${id} keeps your reason`);
    if (to !== 'discard') try { installGuarantor(p.project_dir, a, { mode: to, dry: true }); } catch (e) { throw fail(400, e.message); }
    const d = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'guarantors', question: `proposed guarantor ${id} for ${a.row.id}`, choice: to === 'discard' ? 'discard' : `install ${to}`, why: why.slice(0, 600), proposal: { id, row: a.row.id, to } } });
    const written = to === 'discard' ? [] : installGuarantor(p.project_dir, a, { mode: to }).written;
    dropProposal(p.state, a.row.id);
    const c = ins.get(p.name); if (c) c.at = 0;
    return { ok: true, id, decision: d.id, state: to, written };
  }
  // H6: the register draft's ONE card, Apply: its rows and prose added to <project folder>/rules/slop/register.json (applyRegisterDraft:
  // rows only added, loaded before it stands), the decision first; Discard drops the draft. Nothing in the project's repo. It rides on the
  // switch route (id register, from drafted): the register is the guarantors' index, and the page's switch act sends it with the owner's why
  async function registerApply(p, to, why) {
    const d = readJsonS(registerDraftFile(p.state));
    if (!d?.rows) throw fail(404, 'no register draft: reload the Rules view');
    if (!['apply', 'discard'].includes(to)) throw fail(400, 'a register draft goes to apply or discard');
    if (!why) throw fail(400, 'why is required: the decision on the register draft keeps your reason');
    if (to === 'apply') try { applyRegisterDraft(p.project_dir, d, { dry: true }); } catch (e) { throw fail(409, e.message); }
    const dec = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'register', question: `register draft of ${d.at}`, choice: to, why: why.slice(0, 600), rows: d.rows.map(w => w.id).slice(0, 200) } });
    let out = null; if (to === 'apply') try { out = applyRegisterDraft(p.project_dir, d); } catch (e) { throw fail(400, e.message); }
    await fs.promises.rm(registerDraftFile(p.state), { force: true });
    const c = ins.get(p.name); if (c) c.at = 0;
    return { ok: true, decision: dec.id, ...(out ?? { added: 0 }) };
  }
  async function saveSettings(p, changes, version, profile, undoes = null) {   // undoes: the capacity decision an Undo reverts (capUndo)
    const s = settingsState(p);
    if (version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the diff again.');
    let values = null, prof = null;
    if (profile !== undefined) {
      if (!profile || typeof profile !== 'object' || !COSTS.includes(profile.cost)) throw fail(400, `profile must be { name, cost: ${COSTS.join(' | ')} }`);
      try { prof = getProfile(String(profile.name)); } catch (e) { throw fail(400, e.message); }
      values = profileChanges(prof, { ...profileFor(p, s), cost: profile.cost });
    }
    const asked = changes; changes = floorChanges(s.view, changes, exExtra(p)).changes;   // the worker floor: raises ride in the same save
    const updated = applySettings(s.view, changes, exExtra(p)), next = onlyChanged(s.view, changes, updated), parts = split(next), written = [];
    const was = withDefaults(s.view).policy.cadence.checkin_interval_min, now = updated.policy.cadence.checkin_interval_min;
    if (await writeBudgetAsync(o.budgetFile, s.budget, next)) written.push(o.budgetFile);
    // GAP-2: a budget change reaches the runs already queued by itself - the queue fill reads the budget in force (runs.mjs liveBudget)
    if (JSON.stringify(parts.policy) !== JSON.stringify(s.proj.policy ?? {})) { await atomicA(p.file, JSON.stringify({ ...s.proj, policy: parts.policy }, null, 2) + '\n'); written.push(p.file); }
    let decision = null;
    if (prof) {
      const own = Object.keys(asked).filter(k => !(k in values) || JSON.stringify(values[k]) !== JSON.stringify(changes[k])), from = Object.keys(asked).length - own.length;
      decision = (await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'settings', question: 'caps profile', choice: `${prof.label} (${profile.cost})`,
        why: `saved from Settings: ${from} setting(s) from the profile${own.length ? `, ${own.length} of the owner's own` : ''}`, profile: prof.name, cost: profile.cost, values, own } })).id;
    }
    const capKeys = Object.keys(changes).filter(k => k.startsWith(SHARE_KEY + '.') && JSON.stringify(rawOf(s.budget, k)) !== JSON.stringify(rawOf(updated, k)));
    let capacity = null;
    if (capKeys.length) {
      const from = Object.fromEntries(capKeys.map(k => [k, rawOf(s.budget, k)])), to = Object.fromEntries(capKeys.map(k => [k, rawOf(updated, k)]));
      capacity = (await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'settings', question: CAP_Q, choice: capWords(from, to),
        why: undoes ? `Undo of ${undoes} from Settings > Capacity` : 'saved from Settings > Capacity', from, to, ...(undoes ? { undoes } : {}) } })).id;
    }
    return { ok: true, written, decision, capacity, regenerated: await regenerate(p, updated), gen: await genA(p), interval: now !== was ? now : null };   // DEC-362: sources, then norn gen
  }

  // a remote device's request runs inside writeOrigin (records stamp via remote:<device>); cleared when it ends (no stamp leaks into
  // later work it started). Remote off: no context at all.
  const snapped = (req, res, store) => snap.run(newSnap(), () => serve(req, res, store));
  const handler = remote ? (req, res) => { const store = { via: null }; return writeOrigin.run(store, () => snapped(req, res, store)).finally(() => { store.via = null; }); } : (req, res) => snapped(req, res, null);
  const remoteView = who => ({ on: true, trust: remote.trust, url: remote.url, hosts: remote.hosts, logins: remote.logins, devices: pairing.list(), pending: who.remote ? null : pairing.pending(), viewer: who.device?.id ?? null });
  async function unpaired(req, res, send, route, who) {   // a remote device that is not paired: the pairing page and the claim, nothing else
    if (req.method === 'GET' && route === '/') return send(200, await readA(path.join(DASH, 'pair.html')), 'text/html; charset=utf-8');
    if (req.method === 'POST' && route === '/api/remote/claim') {
      if (req.headers.origin !== who.origin) throw fail(403, 'Cross-origin request refused');
      const data = await body(req), r = pairing.claim(data.code, { name: data.name, login: who.login });
      res.setHeader('Set-Cookie', setCookie(r.cookie));
      return send(200, { ok: true, device: r.device });
    }
    throw fail(403, 'Pair this device first: on the desktop dashboard open Settings > Notifications > Reach Norn from your phone > Pair a device');
  }
  // dash-latency: the server's own timings, always on and cheap. Every answer carries Server-Timing (app = ms in this process, prime =
  // the snapshot read of a GET); a request over o.slowMs (1 s; the SSE streams excepted) and an event-loop stall over o.stallMs
  // (250 ms: every request waited that long) go to a ring of the last 100 (GET /api/timing) and <norn>/local/dash-timing-<port>.jsonl. A
  // stall names the requests that ran in its window: one of them blocked the loop (a sync build), or the box starved this process.
  const timing = { slow: [], stalls: [], recent: [], writes: Promise.resolve(), lost: 0, error: null };
  // A-21: one file per listening port, so a second dashboard (a lane's own, a test's) never mixes into the live one's; before listen: the ring only
  const timingFile = () => { const port = server.address()?.port; return metaRootDir && port ? path.join(metaRootDir, 'local', `dash-timing-${port}.jsonl`) : null; };
  const noteTiming = (k, e) => { const a = timing[k]; a.push(e); if (a.length > 100) a.shift();
    const tf = timingFile();
    if (tf) timing.writes = timing.writes.then(() => fs.promises.appendFile(tf, JSON.stringify({ kind: k, ...e }) + '\n'))
      .catch(x => { timing.lost++; timing.error = String(x.message).slice(0, 200); }); };   // the ring keeps the entry; /api/timing says the file missed it
  // dash-speed S2: the loop delay, the budgets and the breaches (speedwatch.mjs); its loop histogram replaces the 100 ms stall timer,
  // and a stall row still names the requests in flight (timing.recent). o.speedEvalMs 0 / o.speedClock: a test drives the evaluation
  const speed = speedwatch({ file: metaRootDir ? path.join(metaRootDir, 'local', 'dash-speed.jsonl') : null, clock: o.speedClock, evalMs: o.speedEvalMs,
    stallMs: o.stallMs, onStall: e => noteTiming('stalls', e), inFlight: () => timing.recent, rssMb: () => firstP() && policyOf(firstP()).dash_memory_mb });
  // norn-version S1: /api/strip's `version` is the code this process runs (nornVersion caches its first read); the disk's HEAD is read
  // once a minute off the request path (a git child per request would break the dash-speed budgets) and a newer one is `update`
  const nornRoot = o.nornRoot, ver = { ...nornVersion(nornRoot), update: null }, verT = setInterval(() => diskSha(nornRoot).then(d => { ver.update = d && ver.sha && !sameSha(d, ver.sha) ? d : null; }), o.versionEveryMs ?? 60000); verT.unref();
  function timed(req, res) {
    const r = { url: `${req.method} ${String(req.url).slice(0, 160)}`, t0: performance.now(), t1: null, prime: null, bytes: null, snap: snap.getStore() };
    timing.recent.push(r); if (timing.recent.length > 50) timing.recent.shift(); speed.check();
    res.on('finish', () => { r.t1 = performance.now(); const ms = r.t1 - r.t0, sse = String(res.getHeader('content-type') ?? '').startsWith('text/event-stream'); speed.check();
      if (ms > (o.slowMs ?? 1000) && !sse)
        noteTiming('slow', { at: new Date().toISOString(), url: r.url, ms: Math.round(ms), prime: r.prime === null ? null : Math.round(r.prime), status: res.statusCode });
      if (!sse && req.method === 'GET' && res.statusCode < 300) { const u = new URL(req.url, 'http://x');
        speed.answer(routeKey(u.pathname, u.searchParams), { ms, bytes: r.bytes, ...countsOf(r.snap) }, u.pathname); } });
    return r;
  }
  // CI-46573686249: a closing dashboard serves nothing more. A connection kept alive past close() (its request was in flight) took the
  // open page's stream reconnect, the old server held that stream open and its close never ended: the answer in flight is finished, then
  // its connection ends; a request that still comes in on a kept one is cut, so the page connects anew - to the dashboard that listens now (closing: by the stores)
  const serve = async (req, res, store) => {
    if (closing) return void req.socket.destroy();
    res.on('finish', () => { if (closing) req.socket.end(); });
    const tr = timed(req, res);
    const send = (status, data, type = 'application/json; charset=utf-8') => {
      res.setHeader('Server-Timing', `app;dur=${(performance.now() - tr.t0).toFixed(1)}${tr.prime === null ? '' : `, prime;dur=${tr.prime.toFixed(1)}`}`);
      const b = type.startsWith('application/json') ? JSON.stringify(data) : data; tr.bytes = Buffer.byteLength(b);
      res.writeHead(status, { 'content-type': type }); res.end(b); };
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      const local = String(req.socket.localAddress ?? '').replace(/^::ffff:/, '');
      if (local !== '127.0.0.1') throw fail(403, 'Interface not served'); // 127.0.0.1 only: a phone comes in through the tunnel agent's local connection (C6, DEC-140 supersedes the game project's dashboard rule for this dashboard)
      const host = `127.0.0.1:${req.socket.localPort}`;
      let who = { remote: false };
      if (remote) who = classify(req.headers, remote, host);   // C6: the Host / Origin allow-list + the identity header (403s)
      else if (req.headers.host !== host) throw fail(403, 'Use the 127.0.0.1 dashboard address');
      if (!who.remote && req.headers.origin && req.headers.origin !== `http://${host}`) throw fail(403, 'Cross-origin request refused');
      if (req.headers['sec-fetch-site'] === 'cross-site') throw fail(403, 'Cross-site request refused');
      const url = new URL(req.url, `http://${host}`), route = url.pathname;
      if (who.remote) {
        const dev = pairing.verify(cookieOf(req.headers), who.login);
        if (!dev) return await unpaired(req, res, send, route, who);
        who.device = dev; pairing.touch(dev.id); store.via = `remote:${dev.id}`;
      }
      if (req.method === 'GET') {
        if (route.startsWith('/api/') && !NO_STATE.test(route)) {   // the snapshot of the projects this GET reads (fs.promises, concurrently)
          const want = url.searchParams.get('project') ?? firstP()?.name, t = performance.now();
          await primeFor(route === '/api/projects' || want === 'all' ? projects : projects.filter(x => x.name === want));
          tr.prime = performance.now() - t;
        }
        if (route === '/api/speed') { await speed.ready; return send(200, speed.view()); }   // every budget with its value, the open breaches
        if (route === '/api/test/block' && o.testBlockMs) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(Number(url.searchParams.get('ms')) || 0, o.testBlockMs)); return send(200, { ok: true }); }   // test only: a loop block
        if (route === '/api/timing') return send(200, { slow: timing.slow, stalls: timing.stalls, slow_ms: o.slowMs ?? 1000, stall_ms: o.stallMs ?? 250, file: timingFile(), file_lost: timing.lost, file_error: timing.error });
        if (route === '/') return send(200, (await readA(path.join(DASH, 'index.html'))).replace('data-asset="wordmark"', `data-asset="wordmark"${(await existsA(path.join(ART, 'wordmark.png'))) ? ' src="/norn/art/wordmark.png"' : ''}`).replace('__TOKEN__', JSON.stringify(token)).replace('__BOOT__', JSON.stringify(boot)).replace('__REMOTE__', JSON.stringify(who.device ? { device: who.device.id, name: who.device.name } : null)), 'text/html; charset=utf-8');
        if (route === '/api/remote') return send(200, { ...(remote ? remoteView(who) : { on: false }), reach: url.searchParams.get('fresh') === '1' ? await reachFresh() : reachNow });   // remote-header S1: answers off too
        // inbox-live S4: a page loaded before a restart renews its token here. Its own origin only: the checks above refused another Host /
        // Origin, a cross-site fetch and an unpaired device; another port or a typed address is refused here; no CORS header, so no other origin reads it
        if (route === '/api/token') { const s = req.headers['sec-fetch-site']; if (s !== undefined && s !== 'same-origin') throw fail(403, 'The token is for this page only'); return send(200, { token, boot }); }
        if (route === '/ui.mjs' || route === '/docs.mjs' || route === '/prose.mjs' || route === '/ledger.mjs' || route === '/adopt.mjs' || route === '/home.mjs' || route === '/shell.mjs' || route === '/cells.mjs' || route === '/cards.mjs' || route === '/widgets.mjs' || route === '/insparts.mjs' || route === '/subviews.mjs' || route === '/terms.mjs' || route === '/guardparts.mjs' || route === '/docparts.mjs' || route === '/activity.mjs' || route === '/testparts.mjs' || route === '/srchistory.mjs' || route === '/diffview.mjs' || route === '/goto.mjs' || route === '/confirm.mjs') return send(200, await readA(path.join(DASH, route.slice(1))), 'text/javascript; charset=utf-8');
        if (route === '/code-map/') { const r = graphMapPage(one(url).state, req.headers['if-none-match']); res.writeHead(r.status, r.headers); return void res.end(r.body); }   // Code > Map: the import-graph map (codemapgraph.mjs) under its sandboxed CSP
        if (route === '/lib/testcmd.mjs') return send(200, await readA(path.join(DASH, '..', 'lib', 'testcmd.mjs')), 'text/javascript; charset=utf-8');   // activity.mjs's one lib import (TEST-GOVERNANCE S1: the test-command classifier)
        if (route === '/lib/nid.mjs') return send(200, await readA(path.join(DASH, '..', 'lib', 'nid.mjs')), 'text/javascript; charset=utf-8');   // the id rule docs / home / prose build their id patterns from (cli-faults S4)
        const vm = route.match(/^\/vendor\/([a-z0-9.-]+)$/);   // pinned browser libraries + font (vendor/VENDOR.md), allowlist only
        if (vm && VENDOR.includes(vm[1])) return send(200, await fs.promises.readFile(path.join(DASH, 'vendor', vm[1])), typeOf(vm[1]));
        const pg = route.match(/^\/(pages|css)\/([a-z.-]+)$/);   // the pages' modules and the sheets (stage NAV), allowlist only
        if (pg && (pg[1] === 'pages' ? PAGES : SHEETS).includes(pg[2])) return send(200, await readA(path.join(DASH, pg[1], pg[2])), typeOf(pg[2]));
        const nm = route.match(/^\/norn\/([a-z.]+)$/);   // the Norn look's modules + stylesheet, allowlist only
        if (nm && NORN.includes(nm[1])) return send(200, await readA(path.join(DASH, 'norn', nm[1])), typeOf(nm[1]));
        if (route === '/norn/assets.json') { const has = await Promise.all(ART_FILES.map(f => existsA(path.join(ART, f)))); return send(200, { present: ART_FILES.filter((f, i) => has[i]).map(f => f.replace(/\.png$/, '')) }); }
        const am = route.match(/^\/norn\/art\/([a-z0-9-]+\.png)$/);   // the owner's art pick, by the asset map's file names only
        if (am && ART_FILES.includes(am[1]) && await existsA(path.join(ART, am[1]))) return send(200, await fs.promises.readFile(path.join(ART, am[1])), 'image/png');
        if (route === '/api/projects') { await reloadProjectsA(); const needs = await Promise.all(projects.map(async p => needsYou(await inbox(p)))); return send(200, { projects: projects.map((p, i) => ({ name: p.name, title: p.title ?? p.name, needs: needs[i] })) }); }   // needs: the Home's pick order
        if (route === '/api/adopt/repos') return send(200, { repos: await reposNear() });
        if (route === '/api/adopt') return send(200, await adoptView(one(url)));
        if (route === '/api/overview') return send(200, await overview(pick(url, { all: true })));
        if (route === '/api/strip') return send(200, await statusStrip(pick(url, { all: true })));
        if (route === '/api/inbox') { const ps = pick(url, { all: true }), per = await Promise.all(ps.map(inbox)), items = per.flat();
          const prose = Object.fromEntries(await Promise.all(ps.map(async (p, i) => [p.name, await proseOf(p, per[i])])));
          return send(200, { items, needs_you: needsYou(items), prose, stale_ms: STALE_MS }); }   // stale_ms: the Runs page's stale mark, for the Inbox's stall line
        // dash-speed S13: the archived lanes were 236 of norn's 298 rows and 1 MB of the 1.24 MB answer; they load (?archived=1, those
        // alone) when the page's Archived group is shown. The default answer counts them (archived_n) from the records, no row built
        if (route === '/api/lanes') { const ps = pick(url, { all: true }), arch = url.searchParams.get('archived') === '1';
          await Promise.all(ps.map(inbox));   // stage LANES: Needs you is the Inbox's rows that name a lane - the world's needs (worldOf), so the Inbox first
          const rows = await lanesWithSpend(ps, arch ? { all: true, pick: l => l.state === 'archived' } : {});
          const by = new Map((await Promise.all(ps.map(p => withCards(p, rows.filter(l => l.project === p.name))))).flat().map(l => [`${l.project}|${l.name}`, l]));
          const lanesOut = rows.map(l => by.get(`${l.project}|${l.name}`));
          return send(200, arch ? { lanes: lanesOut } : { lanes: lanesOut, backlog: backlogOf(ps), archived_n: ps.reduce((n, p) => n + Object.values(st(p).items).filter(i => i.kind === 'lane' && i.state === 'archived').length, 0) }); }
        if (route === '/api/lane') return send(200, await laneDetail(one(url), String(url.searchParams.get('lane') ?? '')));
        if (route === '/api/agents') {   // ?window= 2h (default) | 12h | 24h | today: how long ended runs stay in the tree
          // NORN-UI-RUNS: ?part=live (running runs + the queue: the Runs page's first paint) | history (the ended runs in the window) | none: all
          const w = url.searchParams.get('window') ?? '2h'; if (!RUN_WINDOWS.includes(w)) throw fail(400, `window must be one of ${RUN_WINDOWS.join(', ')}`);
          const part = url.searchParams.get('part'); if (part !== null && !RUN_PARTS.includes(part)) throw fail(400, `part must be one of ${RUN_PARTS.join(', ')}`);
          const ps = pick(url, { all: true }), win = windowMs(w);
          // OVERVIEW-TRUTH (6): the window's runs counted by the one rule (runcount.mjs): bookkeeping apart, hand-off chains as one piece
          const inWin = ps.flatMap(p => runsOf(st(p)).filter(r => ['queued', 'claimed', 'running'].includes(r.state) || Date.now() - Date.parse(r.updated) <= win));
          const rc = runCounts(inWin), counts = { ...rc, text: countsLine(rc), scope: `${ps.length > 1 ? 'all projects' : ps[0]?.name ?? 'this project'}, runs active or updated ${w === 'today' ? 'today' : `in the last ${w.replace('h', ' h')}`}` };
          const cls = await Promise.all(ps.map(closureCtx)), win0 = (await Promise.all(ps.map((p, i) => agents(p, win, { homes: true, part, cl: cls[i] })))).flat();
          const looks = part === 'live' ? [] : ps.flatMap((p, i) => lookRuns(p, cls[i], new Set(win0.filter(n => n.project === p.name).map(n => n.id)))).sort((a, b) => String(a.ended).localeCompare(String(b.ended)));
          const listed = looks.slice(0, LOOK_MAX); if (looks.length > LOOK_MAX) listed[LOOK_MAX - 1] = { ...listed[LOOK_MAX - 1], look_more: looks.length - LOOK_MAX };
          const tree = [...win0, ...listed];
          return send(200, { window: w, at: iso(), ...(part ? { part } : {}), counts, tree, ...(part === 'history' ? {} : { queue: (await Promise.all(ps.map(async p => queueOf(runsOf(st(p)), await lanePinsAsync(p.state), fixFacts(p.state)).map(q => ({ ...q, agent: st(p).items[q.id]?.data.agent ?? null, priority: q.priority ?? null, project: p.name }))))).flat() }) });
        }
        if (route === '/api/branches') {
          const vs = await Promise.all(pick(url, { all: true }).map(branchesOf)), counts = {};
          for (const v of vs) for (const [k, n] of Object.entries(v.counts)) counts[k] = (counts[k] || 0) + n;
          return send(200, { rows: vs.flatMap(v => v.rows), counts, states: BRANCH_STATES, scans: vs.map(v => ({ project: v.project, at: v.at, error: v.error })) });
        }
        if (route === '/api/deliverables') {
          const ps = pick(url, { all: true }), vs = ps.map(deliverablesOf);   // RM-46 S3: + the other homes' DLVs (read-only copies)
          const away = (await Promise.all(ps.map(async p => (await copyItemsAsync(p.state, 'deliverable')).map(it => ({ ...dlvCopyRow(it), project: p.name }))))).flat();
          return send(200, { rows: [...vs.flatMap(v => v.rows), ...away], backlog: backlogOf(ps), pending: vs.some(v => v.pending), error: vs.map(v => v.error).filter(Boolean).join('; ') || null, install: vs[0]?.install ?? null, git: vs.map(v => v.git ?? null) });
        }
        if (route === '/api/records') return send(200, await records(one(url), url));
        if (route === '/api/roadmap') {   // road-hardening S4: "All projects" = every project's tree, asked side by side (a failed one keeps its error)
          const ps = pick(url, { all: true });
          await Promise.all(ps.map(rmAppended));   // an item append this GET's poll saw: its build starts now (as the refresher's), the answer awaits it
          if (url.searchParams.get('project') !== 'all') return send(200, await roadmapOf(ps[0]));
          return send(200, { all: true, projects: await Promise.all(ps.map(p => Promise.resolve().then(() => roadmapOf(p)).catch(e => ({ project: p.name, themes: [], unplaced: [], counts: {}, error: 'roadmap: ' + String(e.message).slice(0, 300) })))) });
        }
        if (route === '/api/handedit/diff') {   // RM-35: last written by Norn vs now, for the diff viewer
          try { return send(200, await handEditDiff(one(url).state, url.searchParams.get('file') || '')); } catch (e) { if (e.code === 409) throw fail(409, e.message); throw e; }
        }
        if (route === '/api/usage') return send(200, await usageView(pick(url, { all: true }), url));
        if (route === '/api/plan') return send(200, { parts: pick(url, { all: true }).map(planOf) });
        if (route === '/api/docs') { const p = one(url), kp = docKeyPath(p, url.searchParams.get('file') ?? ''); if (kp) await prime({ files: [kp] }); return send(200, await docsAt(p, url)); }   // META-UX-BUILD S3
        if (route === '/api/instructions') return send(200, insOf(one(url), url));
        if (route === '/api/guard') return send(200, await guardAt(one(url), url));   // META-TEND P6
        if (route === '/api/tests') return send(200, await testsAt(one(url), url));   // META-TEND TESTS; TESTS-RUNTIME: the summary or one sub-view's part
        if (route === '/api/source') return send(200, await repoSource(one(url), url));   // the code viewer (Tests, Code)
        if (route === '/api/source/history') return send(200, await sourceGit(one(url), url, 'history'));   // RM-a-92 S8: its History view
        if (route === '/api/source/blame') return send(200, await sourceGit(one(url), url, 'blame'));   // RM-a-92 S8: its Blame view
        if (route === '/api/code') return send(200, await codeAt(one(url), url));   // dash-owner-1123 s.7: the Code page's summary or one part (codecli.mjs)
        if (route === '/api/ledger') return send(200, await ledgerPage(one(url), url));
        if (route === '/api/settings') { const p = one(url); await catalogueOf(p); const info = settingsInfo(p); return send(200, { ...info, sync: await syncInfo(p), capacity: await capacityOf(), routing_runs: await routingRuns(p, info), routing_peers: await routingPeers(p) }); }
        if (route === '/api/feed') return await openFeed(req, res, url);
        if (route === '/api/stream') return await openStream(req, res, url);
        if (route === '/api/home') return send(200, await homeOf(one(url)));
        if (route === '/api/file') { const r = await fileOf(one(url), url); return send(200, r.data, r.type); }
        if (route === '/api/chat') {
          const p = one(url), last = req.headers['last-event-id'];
          await drainChatA(p);
          const from = Math.max(0, (last ? Number(last) + 1 : Number(url.searchParams.get('from'))) || 0);
          return await openChat(p, res, from);
        }
        throw fail(404, 'Not found');
      }
      if (req.method !== 'POST') throw fail(405, 'Method not allowed');
      if (req.headers['x-dash-token'] !== token) throw Object.assign(fail(403, 'Missing dashboard token. Reload the page.'), { body: { stale_token: true } });   // stale_token: the page renews it (GET /api/token) and sends once more
      if (who.device) {   // C6: a paired phone's write names its Origin (CSRF) and is rate-limited per device
        if (req.headers.origin !== who.origin) throw fail(403, 'Cross-origin request refused');
        const now = Date.now(), w = writes.get(who.device.id);
        if (!w || now - w.t >= 60000) writes.set(who.device.id, { t: now, n: 1 });
        else if (++w.n > postsPerMin) throw fail(429, 'Too many writes from this device: wait a minute');
      }
      const data = await body(req);
      if (remote && route === '/api/remote/pair') { if (who.remote) throw fail(403, 'A pairing code is made on the desktop only'); return send(200, pairing.open()); }
      if (remote && route === '/api/remote/revoke') { if (typeof data.id !== 'string' || !pairing.revoke(data.id)) throw fail(404, 'No such device'); return send(200, { ok: true }); }
      // META-DASH-ASYNC R1: a chat POST answers once its thread lines are on disk (the thread's write queue, lib/chat.mjs)
      const sendT = async v => { await threadFlushed(projectOf(data).state); send(200, v); };
      if (route === '/api/chat/approve') {   // C3: an approval card's button (Approve once / Deny), as the owner - no model in between
        if (typeof data.id !== 'string' || !['approve', 'deny'].includes(data.verdict)) throw fail(400, 'id and verdict (approve | deny) are required');
        try { return sendT({ ok: true, ...chatOf(projectOf(data)).decide(data.id, data.verdict, { via: store?.via }) }); } catch (e) { throw actFail(e); }
      }
      if (route === '/api/chat/undo') return sendT(await chatUndo(projectOf(data), data.line));
      // META-CHAT-CONTROLS R1: the picker - this chat's model / effort from the next turn (null = back to the Settings row) ...
      if (route === '/api/chat/pick') {
        const v = {}; for (const k of ['model', 'effort']) if (data[k] !== undefined) { if (data[k] !== null && typeof data[k] !== 'string') throw fail(400, `${k} must be a string or null`); v[k] = data[k]; }
        try { return sendT({ ok: true, status: chatOf(projectOf(data)).pick(v) }); } catch (e) { if (e.status) throw fail(e.status, e.message); throw e; }
      }
      // ... and "make this the default": the pick becomes the Settings rows chat_model / chat_effort (one source of truth), the pick is cleared
      if (route === '/api/chat/default') {
        const p = projectOf(data), c = chatOf(p), st0 = c.status();
        const r = await saveSettings(p, { chat_model: st0.model, chat_effort: st0.effort }, settingsState(p).version);
        return sendT({ ...r, status: c.pick({ model: null, effort: null }) });
      }
      if (route === '/api/chat/send') {
        if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 8000) throw fail(400, 'text is required (maximum 8000 characters)');
        return sendT(chatOf(projectOf(data)).send(data.text, { via: store?.via }));
      }
      if (route === '/api/adopt/scan') {   // META-ADOPT A3: the free look (writes nothing): facts + the interview + the project it already is
        const root = str(data.root, 'root', 1000);
        const facts = await scanRoot(root, { fresh: true });
        const pick = readExecutor(null);
        return send(200, { facts, interview: interviewOf(facts), registered: projectAt(facts.root ?? root),
          consent: { ...pick, cap_min: 15, line: consentLine(pick).replace(/. Choose --read.*$/, '') } });
      }
      if (route === '/api/notify-test') {
        const p = projectOf(data), n = machine.notify;
        if (!n || n.backend === 'none') throw fail(409, 'Notifications are off on this machine: turn them on with norn setup --notify ntfy');
        try { return send(200, await sendNotice({ title: 'Norn test ping', body: `A test from the dashboard (${p.name}).`, machine, state: p.state, transport: o.notifyTransport ?? notifyTransport })); }
        catch (e) { throw fail(e.code === 2 ? 409 : 502, e.message); }
      }
      if (route === '/api/checkin') {
        const p = projectOf(data);
        if (stopsCheckins(pauseOfP(p))) throw fail(409, 'Check-ins are paused. Resume them first.');
        if (lockFresh(p) || checkinStarting) throw fail(409, 'A check-in is already running or starting.');
        checkinStarting = true;
        try { return send(200, await platform.tick(p)); } finally { const t = setTimeout(() => { checkinStarting = false; }, 5000); t.unref(); }
      }
      const result = await serial(async () => {
        const r = await post(route, data);
        if (route === '/api/settings' && r.interval !== null) { try { r.schedule = await platform.setInterval(r.interval); } catch (e) { r.schedule = { ok: false, error: e.message }; } }
        else if (route === '/api/settings') r.schedule = null;
        return r;
      });
      send(200, result);
    } catch (e) { if (!res.headersSent) send(e.status ?? 500, { error: e.message, ...(e.body || {}) }); else res.end(); }
  };
  const server = http.createServer(handler);
  server.requestTimeout = 300000; server.headersTimeout = 15000;
  // close also stops a running account refresh and instructions rebuilds: their workers write the state-dir cache, so a caller
  // that removes the state after close (the test fixtures' temp dirs) never races them (ENOTEMPTY under load)
  // RM-46 S4 (multi-home SPEC 4.3): the sync loop - ls-remote every 30 s + the optional doorbell; its publish and pass run as norn CLI
  // children, so this event loop never blocks. Off without machine.json ledger.remote; the loop itself idles until a project is synced.
  // CI-47386958707: those children run through kid (none starts once closing) and close() awaits the loop's running step: a publish left
  // running wrote <root>/ledger.git under the caller's rmSync (ENOTEMPTY on Windows)
  let syncL = null;
  // NORN-UI-SYNC: also after a set up / join applied from Settings (m = the machine.json it wrote): the loop starts at once
  const startSyncLoop = (m = machine) => { const cfg = machineFile ? ledgerConfig(m, { metaRoot: metaRootDir, machineFile }) : null;
    if (cfg?.remote) { syncL = loopOf(cfg, { cli: args => kid(process.execPath, [META_CLI, ...args], { env: cliEnv, timeout: 120000 }).then(out => ({ code: 0, out, err: '' }), e => ({ code: 1, out: '', err: e.message })) }); syncL.start(); } };
  startSyncLoop();
  const close = async () => { closing = true; const looped = syncL?.stop(); clearInterval(verT); clearInterval(storeTimer); clearInterval(refresher); clearInterval(parityTimer); clearInterval(cpuTimer); feeds.close(); streams.close();
    while (inflight.size) await Promise.allSettled([...inflight]);   // a read that ends may start the next (a poll's rmAppended): none past closing
    await Promise.all([...stores.values()].map(c => c.store.close())); await looped; await Promise.all([...kids].map(c => new Promise(r => { c.once('close', r); c.kill(); })));
    await speed.stop(); await timing.writes;
    for (const r of chatStreams) r.end();
    await Promise.all([...chats.values()].map(c => c.close())); if (acct.worker) await acct.worker.terminate().catch(() => {});
    await Promise.all([...insWorkers].map(w => w.terminate()));
    return new Promise(r => { if (!server.listening) return r(); server.close(r); server.closeIdleConnections(); }); };
  return { server, token, boot, feeds, streams, close, speed, parity, staleMs: STALE_MS, accountRefresh: () => acct.running || accountRefresh() };
}
