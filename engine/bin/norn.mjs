#!/usr/bin/env node
// norn CLI (META-GENERAL-DESIGN 3.5). S1: `norn rec` - the only writer of records.jsonl.
// State dir: --state <dir> or env META_STATE. Role: --as <role> or env META_ROLE. Run id: env META_RUN_ID.
// Exit: 0 ok, 1 integrity / lock / refused view (`rec views`), 2 invalid input (the usage, then the error as the last line) or a
// refusal by state, role or existence (the error alone; clierr.mjs).
import '../lib/gitprof.mjs';   // first: NORN_GIT_PROFILE=<file> counts every git call of this process (git-perf S1); unset, a no-op
import fs from 'node:fs';
import path from 'node:path';
import { inScope } from '../lib/ready.mjs';
import { fileURLToPath } from 'node:url';
import { spawnOutside } from '../lib/jobguard.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { qShown } from '../lib/qshown.mjs';
import { record, loadState, loadShared, kindOfId, kindNamed, KINDS, RecordError, launchedHere, holdOf, holdWho, hhmm, laneId, roleAddr, homeOf, copyItems, HOME_RE, RUN_ID_RE, idNum, SEEN_MIN, isoSec } from '../lib/records.mjs';
import { NID } from '../lib/nid.mjs';
import { unanswered } from '../lib/qthread.mjs';
import { writeViews, writeQueueView, sha } from '../lib/views.mjs';
import { countProcess, countServer, kindOf } from '../lib/codeuse.mjs';
import { timeServer, timeProcess } from '../lib/codetime.mjs';
import { sessionProcess, inSession } from '../lib/codetimerun.mjs';
import { readSources, runMigration, migrateMachine, MigrationError, planRunBase, migratePlaces, migrateBudgetPriced, migrateRegister, CACHE_READ_CALIB } from '../lib/migrate.mjs';
import { storedFindings } from '../lib/advisory.mjs';
import { setup, doctor, projectAdd, projectNew, projectList, projectRemove, gen, SetupError, readLineSync } from '../lib/setup.mjs';
import { ConfigError, loadProject, loadMachine, metaRoot, expandLate, MOVED_SLOTS, updateMachine } from '../lib/config.mjs';
import { loadPlan, formatPlan } from '../lib/plan.mjs';
import { measuredStanding, instructionsView, formatInstructions, formatSuggest, paragraphs, applySuggestion, discover } from '../lib/instructions.mjs';
import { auditScope, auditPrompt, auditStamp, writeStamp, auditsDir, auditsView, AUDIT_MODEL, AUDIT_EFFORT } from '../lib/audit.mjs';
import { FIX_LANE, fixBatch, fixPlan, fixerBrief, fixerPrompt, fixerDir, findingsFile, readRunBrief, fixerSigs, sigsFile } from '../lib/fixer.mjs';
import { resultDir, writeResult, ResultError } from '../lib/result.mjs';
import { openCards } from '../lib/rules.mjs';
import os from 'node:os';
import { readyGate } from '../lib/dod.mjs';
import { critiqueHolds, critiqueSkip, critiqueFiles, critiquePrompt, classExecutor } from '../lib/critique.mjs';
import { hbPath, STALE_MS, startRun, stopRun, requeueRun, stageChoice, fillAll, fillWords, fillLogFile, queueOf, readiness, FILL_DEFAULTS, RunRefused, RunError, laneWriter, normWt, duplicateOf, readCpu, cpuLogFile, crewLoad, fillOrder } from '../lib/runs.mjs';
import { withCrew, crewState, readCrew, CrewError } from '../lib/crew.mjs';
import { parseAfter, parseInputs, AfterError, readyWords } from '../lib/after.mjs';
import { loadRoadmap, setCaveat, setLink, buildTree, renderTree, renderItem, renderAudit, auditOf, itemsOf, findNode, checkLinks, linkForm, planEvents, refTerm, writeRoadmapView, roadmapViewPath, RoadmapError, world, reach, refreshRoadView, laneFit } from '../lib/roadmap.mjs';
import { stuckRefusal, readStuck, reviewBrief, replayLines } from '../lib/stuck.mjs';
import { COL_ID_RE, collisions, staleCaveats, hitLines, ahead, otherOf, UNREADABLE, applyRefusal, applyNeed, needsDecision, menuOf, REMEDIES, partRefusal, narrowScope, takenBy, namesDropped, collidePolicy, pairKey, foldRefusal, replayPairs, replayLine, collideReport, reportLines } from '../lib/collide.mjs';
import { gatherIntents, briefIntent, casesOf, actionsOf, caseAction, caseView, historySides } from '../lib/intents.mjs';
import { landOutcome } from '../lib/landing.mjs';
import { proposalsOf, openStage, queueArgv, laterItem, pickDecision, renderProposals, PICKS } from '../lib/proposals.mjs';
import { scanAsks } from '../lib/runasks.mjs';
import { lookItemsFor, lookBriefRefusal } from '../lib/look.mjs';
import { scan, importLegacy, renderImport, adoptStart, adoptDecide, adoptApply, adoptClose, proposalOf, renderProposal, AdoptError, interviewOf, laneNameOf, readExecutor, readStart, readWait, consentLine, ANSWER_KEYS } from '../lib/adopt.mjs';
import { providersOf, typedExe, executorInfo } from '../lib/executors.mjs';
import { launchParts, refillOf, agentRefusal, profileOf, launchSig, memoryOf, PROFILE_ROLES } from '../lib/launchpolicy.mjs';
import { setupOf, keepUsed, setupLines, setupDecision } from '../lib/ctxsetup.mjs';
import { insViewFile } from '../lib/ctxitems.mjs';
import { launchArgsRefusal, modelOfferNote } from '../lib/launchargs.mjs';
import { loadCatalogue, refreshCatalogue, sourceLines, catalogueFile } from '../lib/models.mjs';
import { loginCommand } from '../lib/authguard.mjs';
import { presetExe } from '../lib/presets.mjs';
import { capsMatrix, formatCapsMatrix } from '../lib/harness/index.mjs';
import { openLimits, limitKey } from '../lib/limitgate.mjs';
import { runProbe } from '../lib/probe.mjs';
import { writeStatus, roadItems, weeklyEstimate, perPctFrom } from '../lib/status.mjs';
import { runsTotal } from '../lib/cost.mjs';
import { digest, tryDigest } from '../lib/digest.mjs';
import { running } from '../lib/procs.mjs';
import { projectOverlap, overlapOn, overlapText } from '../lib/overlap.mjs';
import { refreshBranches, projectBranches, branchLines, deleteBranch, restoreBranch, removeWorktree, restoreWorktree, adoptBranch, dropBranch, BranchActError, branchesView, readBranches } from '../lib/branches.mjs';
import { runClosure, unclosedWork, unclosedActs, actedOn } from '../lib/closure.mjs';
import { renderDigest } from '../lib/views.mjs';
import { tick, quietFlag } from '../lib/tick.mjs';
import { POLICY_DEFAULTS, atomicWrite, withDefaults, applySettings, floorChanges, merged, split, writeBudget, capsMissing, slopOn, syncPolicy } from '../lib/policy.mjs';
import { CLASS_LABELS } from '../lib/workclass.mjs';
import { adapterFor, schedState, liveName, schedApply } from '../lib/sched/index.mjs';
import { serve, refusal, order, OWNER_WROTE } from '../lib/mcp.mjs';
import { installPlan, applyPlan, FAMILIES } from '../lib/harness.mjs';
import { writeDash, clearDash, dashRestart, DashError } from '../lib/dashlive.mjs';
import { remoteSetup, remoteOff } from '../lib/remote.mjs';
import { fwd } from '../lib/config.mjs';
import { liveFile, readLive } from '../lib/liveusage.mjs';
import { newLane, lanePaths, LaneError } from '../lib/lanenew.mjs';
import { renderMergeBrief, shotsMode, briefMarker } from '../lib/mergebrief.mjs';
import { openProjectPrs, prLine, LAND_EXIT, makeGh, holdAutoMerge, lastPrUrl } from '../lib/mergeland.mjs';
import { isMergeStage, isLandingStage } from '../lib/usageguard.mjs';
import { delegateStart, delegateWait, ASK_MAX_S } from '../lib/delegate.mjs';
import { askStart, askWait } from '../lib/ask.mjs';
import { deliverableConfig, loadDeliverables, deliverablesView, backfillPlan, applyBackfill, formatBackfill, formatDeliverable, askDeliverable, resolveDeliverable, createResolveWorktree, liveResolve, latchMerged, closeLandedQuestions, doneTipOf, verdictOf, verdictHold } from '../lib/deliverables.mjs';
import { readPrs, redPrLanes } from '../lib/prcache.mjs';
import { tickLanes, foldFacts, applyFold, undoFold } from '../lib/lifecycle.mjs';
import { laneWorld, lanesState } from '../lib/lanestate.mjs';
import { makeGit } from '../lib/dlvgit.mjs';
import { mergeQueue, formatMq, updatePass, mergeqRun, mqSummary, setBatching } from '../lib/mergeq.mjs';
import { mergeConfig } from '../lib/mergecfg.mjs';
import { subdirOf, splitRepo, projectHome } from '../lib/monorepo.mjs';
import { evalCmd, EVAL_USAGE } from '../lib/eval/cli.mjs';
import { ledgerConfig, ledgerStatus, ledgerLog, ledgerRestore } from '../lib/ledger.mjs';
import { publishHome, syncPass, syncStatus, homeIdOf, ringHome, loopOf, LOOP, doorbellOf, syncedDirs, syncJoin } from '../lib/sync.mjs';
import { reconcile } from '../lib/reconcile.mjs';
import { cv, cvPart, renderWindow, renderCv, writeCvView, CV_BY } from '../lib/cv.mjs';
import { sendMail, checkMail, ackMails, listMail, formatMail, injectJson, mailRole, hookWatchdog, clearFlag, qualify, CHECKIN_TAKE_MIN } from '../lib/mail.mjs';
import { waitCmd, WAKE_KINDS } from '../lib/wake.mjs';
import { ctxOrder, ctxLimits, ctxRole, specPolicy } from '../lib/ctxlimit.mjs';
import { unstatedItems, checklistCounts } from '../lib/progress.mjs';
import { priceBrief, priceLine } from '../lib/readprice.mjs';
import { TOKEN_METHOD, TOKEN_WEIGHTS, TOKENS_V } from '../lib/tokens.mjs';
import { isMain } from '../lib/paths.mjs';
import { shot, parseShotArgs, ShotError, SHOT_USAGE } from '../lib/shot.mjs';
import { ClaimsError, fedOf } from '../lib/claimsref.mjs';
import { syncCut, cutLines } from '../lib/synccut.mjs';
import { localClaims, listClaims, allowPair, releaseWork, takeWork, observeClaims, readSync, updateSync, writeSync } from '../lib/claims.mjs';
import { guardScan, guardWatch, openGuards, formatGuard, contextSources, fileReads, GUARD_ACTIONS, SOURCES_METHOD, FILES_METHOD, M as mTok } from '../lib/guard.mjs';
import { runTranscript, transcriptTrace, contextProbe, probeTable, probeFile } from '../lib/standing.mjs';
import { sessionTranscripts } from '../lib/readev.mjs';
import { turnsOf, checkOf, refit, CHECK } from '../lib/tokencheck.mjs';
import { stageSizes, verdict, sizingThresholds } from '../lib/sizing.mjs';
import { usageWeek, formatUsageWeek, fileLine } from '../lib/usageweek.mjs';
import { speedReport, formatSpeed } from '../lib/speed.mjs';
import { slopCmd } from '../lib/slop/cli.mjs';
import { testsCmd } from '../lib/testscli.mjs';
import { codeCmd } from '../lib/codecli.mjs';
import { fail } from '../lib/clierr.mjs';
import { normPath, pathsWarning } from '../lib/declinks.mjs';
import { findingLine, slopHolds, slopChecks } from '../lib/slop/host.mjs';
import { writeWaiverFile, WAIVER_FILE } from '../lib/slop/waivers.mjs';
import { doorCheck, doorWhy } from '../lib/slop/door.mjs';
import { endCheck, slopPrompt, projectSlop, mainTip } from '../lib/slop/runend.mjs';
import { followRegister } from '../lib/slop/daily.mjs';
import { RUST_PARTS, ensureParts, partsOf, graphReads } from '../lib/rustbin.mjs';
import { voiceRoute } from '../lib/slop/voice.mjs';
import { scopeCheck, denyJson } from '../lib/scope.mjs';
import { dupOf, dupMessage } from '../lib/dupdirs.mjs';
import { sourceQuestion, SourceError, sourceOf, openFromSource } from '../lib/qsource.mjs';
import { BILLING_MODES, BILLING_NAMES, billingChanges, billingLine, isApi, usdCap } from '../lib/billing.mjs';
import { PauseError, setPause, pauseRun, pauseRuns, pickHalf, nearEndMin, resumeRun, resumeAll, pausedHandoffs } from '../lib/pause.mjs';
import { PAUSE_MODES, pauseFiles, readPause } from '../lib/pausemode.mjs';
import { versionLine } from '../lib/version.mjs';

const USAGE = {
  'add question': 'norn rec add question --lane L --title T [--body TEXT | --body-file F] [--from-source "<file>#<section>"] [--option "key|text|cost"]... [--recommend "key|why"] [--class i..v] [--blocks a,b] [--source S] [--owner-only] [--new]    (list every real alternative - 3-4 where they exist; never trim to two, never pad with a fake one. --from-source copies every alternative the section lists, verbatim, and records the file + section; an --option next to it is marked "added by <you>". exit 3 = the lane has an open question from the same file + section: supersede that one, or --new to post it anyway)',
  'add decision': 'norn rec add decision --lane L --question Q --choice C --why W [--cost C] [--source S] [--answers Q-n --owner-words "<owner words, verbatim>" [--reply T] | --not-an-answer] [--notify] [--on-runs RUN-1,RUN-2] [--paths a/b.mjs,c] [--approach-review RM-n]    (exit 3 = an owner pick on a lane with an open Q: name it with --answers, or --not-an-answer; --reply T = your reply in the thread of that Q, written before the answer in the same act)',
  'add directive': 'norn rec add directive --text T --via dashboard|talk|chat [--scope a,b] [--paths a/b.mjs,c] [--expires UTC] [--new]    (owner contexts only; exit 3 = it restates an active DIR: supersede that one, or --new to create anyway)',
  'add waiver': 'norn rec add waiver --rule K2 --scope <fingerprint | path glob> --why W [--until ISO] [--q Q-n]    (owner / controller: a slop finding that may stay; a check-in only with --q, the answered Q whose ruling is the waiver)',
  'add lane': 'norn rec add lane --name N [--worktree W] [--notes F] [--branch B] [--brief-dir D] [--stage STAGE] [--round-estimate R] [--executor-hint E] [--item RM-n (links lane:N to the roadmap item)]',
  answer: 'norn rec answer Q-n --text "<owner words>" --via dashboard|chat [--choice key]  |  norn rec answer Q-n --from DEC-m (the owner words the DEC recorded; + apply)  |  norn rec answer --each "Q-50=a,Q-51=b" --text "<owner words>" --via chat',
  say: 'norn rec say Q-n --text "<owner words>" --via dashboard|chat    (the owner message on an open Q: the Q stays open, the controller replies in its thread)',
  reply: 'norn rec reply Q-n --text T [--option "key|text|cost"]... [--recommend "key|why"] [--propose "key|ruling"]    (the controller in the thread of a Q: --option revises the whole option list, --propose = a ruling from the owner words the owner confirms with one tap; key may be empty. On an answered / applied Q: --text only, the closing note)',
  seen: 'norn rec seen Q-n [--seq N]    (the controller / a check-in, FIRST when it takes an owner message in a thread: marks the newest waiting message (or #N) seen - the Inbox says who saw it; while the mark is fresh, policy.inbox.seen_min (10 min), a reply by another writer is refused with exit 5; your reply ends it)',
  apply: 'norn rec apply Q-n --refs DEC-n,RUN-n',
  'not-an-answer': 'norn rec not-an-answer DEC-m --q Q-n [--why W]    (the DEC is not the answer to Q-n: the digest / Inbox stop pointing at it)',
  supersede: 'norn rec supersede ID --by ID --why W',
  withdraw: 'norn rec withdraw Q-n [--why W]',
  reopen: 'norn rec reopen Q-n',
  overrule: 'norn rec overrule DEC-n --text T [--rework-lane L]',
  done: 'norn rec done DIR-n --refs X,Y | norn rec done L:name',
  revoke: 'norn rec revoke DIR-n',
  park: 'norn rec park L:name --why W [--q Q-n]',
  unpark: 'norn rec unpark L:name',
  archive: 'norn rec archive L:name',
  unarchive: 'norn rec unarchive L:name',
  list: 'norn rec list [--open] [--kind Q|DEC|DIR|L|RUN] [--lane x] [--json]',
  show: 'norn rec show ID [--json] [--full]    (a long id list prints as its first ids + a count; --full prints all)',
  views: 'norn rec views',
};
const COMMON = ['state', 'project', 'as'];
const FLAGS = {
  'add question': ['lane', 'title', 'body', 'body-file', 'from-source', 'option*', 'recommend', 'class', 'blocks', 'source', 'owner-only!', 'new!'],
  'add decision': ['lane', 'question', 'choice', 'why', 'cost', 'source', 'answers', 'owner-words', 'reply', 'not-an-answer!', 'notify!', 'on-runs', 'paths', 'approach-review'],
  'add directive': ['text', 'via', 'scope', 'paths', 'expires', 'new!'],
  'add waiver': ['rule', 'scope', 'why', 'until', 'q'],
  'add lane': ['name', 'worktree', 'notes', 'branch', 'brief-dir', 'stage', 'round-estimate', 'executor-hint', 'item'],
  answer: ['text', 'via', 'choice', 'each', 'from'], say: ['text', 'via'], reply: ['text', 'option*', 'recommend', 'propose'], seen: ['seq'], apply: ['refs'], 'not-an-answer': ['q', 'why'], supersede: ['by', 'why'], withdraw: ['why'], reopen: [],
  overrule: ['text', 'rework-lane'], done: ['refs'], revoke: [], park: ['why', 'q'], unpark: [], archive: [], unarchive: [],
  list: ['open!', 'kind', 'lane', 'json!'], show: ['json!', 'full!'], views: [],
};
const ALL_USAGE = 'usage: norn rec <add question|add decision|add directive|add lane|add waiver|answer|say|reply|seen|apply|not-an-answer|supersede|withdraw|reopen|overrule|done|revoke|park|unpark|archive|unarchive|list|show|views> ...';

class Usage extends Error { constructor(msg, cmd) { super(msg); this.cmd = cmd; } }
// inbox-thread S1b: a RecordError is a refusal by state, role, existence or the current options - no fault of the command line, so the
// error stands alone - unless records.mjs marked it a shape error (a missing or malformed value: the usage lists the flags); a RunRefused
// (a full cap, a held lock) is a refusal too
const shapeUsage = (e, usage) => ((e instanceof RecordError && !e.shape) || e instanceof RunRefused ? null : usage);

// META-UX-BUILD S7: `rec show` without --full - a long id list (a Fix all directive holds hundreds) = its first ids + a count, a long
// text = its head + a count; a check-in reads what the record is, never the whole list
const SHOW_IDS = 5, SHOW_CHARS = 400;
function shortData(d) {
  const one = v => (Array.isArray(v) && v.length > SHOW_IDS * 2 ? [...v.slice(0, SHOW_IDS).map(one), `+${v.length - SHOW_IDS} more (--full prints all)`]
    : typeof v === 'string' && v.length > SHOW_CHARS ? `${v.slice(0, SHOW_CHARS)}... (+${v.length - SHOW_CHARS} chars, --full prints all)`
      : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, one(x)])) : v);
  return one(d);
}
function parse(cmd, argv) {
  const spec = [...FLAGS[cmd], ...COMMON];
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const name = a.slice(2), s = spec.find(f => f.replace(/[*!]$/, '') === name);
    if (!s) throw new Usage(`unknown flag --${name}`, cmd);
    if (s.endsWith('!')) { flags[name] = true; continue; }
    if (i + 1 >= argv.length) throw new Usage(`--${name} needs a value`, cmd);
    const v = argv[++i];
    if (s.endsWith('*')) (flags[name] ||= []).push(v); else flags[name] = v;
  }
  return { flags, pos };
}

const csv = v => v === undefined ? undefined : v.split(',').map(s => s.trim()).filter(Boolean);
const repoCsv = v => csv(v)?.map(normPath);   // RM-a-58: --paths as declinks.mjs keys them (a\b, ./a -> a/b, a)
const drop = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

const optionsOf = (f, cmd) => (f.option || []).map(o => {
  const [key, text, cost = ''] = o.split('|');
  if (!key || text === undefined) throw new Usage(`--option must be "key|text|cost" (got ${JSON.stringify(o)})`, cmd);
  return { key: key.trim(), text: text.trim(), cost: cost.trim() };
});
const recommendOf = (f, cmd, by) => {
  if (f.recommend === undefined) return undefined;
  const i = f.recommend.indexOf('|');
  if (i < 1) throw new Usage('--recommend must be "key|why"', cmd);
  return { key: f.recommend.slice(0, i).trim(), why: f.recommend.slice(i + 1).trim(), from: by };
};
// slop-ci-waivers (DEC-a-689): a waiver's add / revoke also rewrites its committed copy (slop-waivers.json, lib/slop/waivers.mjs) in the
// checkout the finding is on: the worktree of the lane whose held / checked finding has the scope's fingerprint, else the project's repo
function publishWaiver(state, project, id, err) {
  const w = loadShared(state, 'waiver').items[id], fp = w.data.scope;
  const lane = Object.values(slopHolds(state)).find(h => h.blocks.some(b => b.fp === fp))?.lane ?? slopChecks(state).findLast(c => c.findings.some(f => f.fp === fp))?.lane;
  const wt = lane && loadState(state).items[laneId(lane, state)]?.data?.worktree, dir = wt || (project?.root ? projectHome(project) : null);
  if (!dir || !fs.existsSync(dir)) { err(`${id}: no checkout to write ${WAIVER_FILE} into (no lane holds the finding, no project): CI does not see this waiver`); return; }
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', windowsHide: true }).stdout.trim();
  if (!top) { err(`${id}: ${dir} is not a git checkout: ${WAIVER_FILE} not written`); return; }
  const r = writeWaiverFile(state, top, { add: w.state === 'active' ? id : null });
  if (r.changed) err(`${id}: ${r.file} rewritten; commit it with the branch (CI honours it once it is on the merge base)`);
}

function addData(what, f, cmd, by) {
  if (what === 'question') {
    let options = optionsOf(f, cmd), recommend = recommendOf(f, cmd, by), origin, source = f.source;
    if (f['from-source'] !== undefined) {   // INBOX-REPLIES (6a): every alternative the section names, verbatim; the writer's own marked
      let q;
      try { q = sourceQuestion(f['from-source']); } catch (e) { if (e instanceof SourceError) throw new Usage(e.message, cmd); throw e; }
      const taken = new Set(q.options.map(o => o.key));
      for (const o of options) if (taken.has(o.key)) throw new Usage(`--option ${o.key}: the source already has an option ${o.key} (${q.options.find(x => x.key === o.key).text}) - pick another key`, cmd);
      options = [...q.options, ...options.map(o => ({ ...o, added_by: by }))];
      recommend ??= q.recommend; origin = q.origin; source ??= `${q.origin.file}#${q.origin.section}`;
    }
    const body = f['body-file'] !== undefined ? fs.readFileSync(f['body-file'], 'utf8') : f.body;
    return drop({ title: f.title, lane: f.lane, body, options, recommend, class: f.class, blocks: csv(f.blocks) || [], source, origin, owner_only: f['owner-only'] ? true : undefined });
  }
  if (what === 'decision') return drop({ lane: f.lane, question: f.question, choice: f.choice, why: f.why, cost: f.cost, source: f.source, answers: f.answers, owner_words: f['owner-words'], reply: f.reply, not_an_answer: f['not-an-answer'] ? true : undefined, notify: f.notify ? true : undefined, on_runs: csv(f['on-runs']), paths: repoCsv(f.paths), approach_review: f['approach-review'] });
  if (what === 'directive') return drop({ text: f.text, via: f.via, scope: csv(f.scope), paths: repoCsv(f.paths), expires_utc: f.expires });
  if (what === 'waiver') return drop({ rule: f.rule, scope: f.scope, why: f.why, until: f.until, q: f.q });
  if (what === 'lane') return drop({ name: f.name, worktree: f.worktree, notes: f.notes, branch: f.branch, brief_dir: f['brief-dir'], stage: f.stage, round_estimate: f['round-estimate'], executor_hint: f['executor-hint'] });
  throw new Usage(`unknown kind ${what}`, cmd);
}

function eventData(ev, f, by) {
  switch (ev) {
    case 'answer': return drop({ choice: f.choice, text: f.text, via: f.via, from: f.from });
    case 'say': return drop({ text: f.text, via: f.via });
    case 'reply': {
      let propose;
      if (f.propose !== undefined) { const i = f.propose.indexOf('|'); if (i < 0) throw new Usage('--propose must be "key|ruling" (key may be empty)', 'reply'); propose = drop({ key: f.propose.slice(0, i).trim() || undefined, text: f.propose.slice(i + 1).trim() }); }
      return drop({ text: f.text, options: f.option ? optionsOf(f, 'reply') : undefined, recommend: recommendOf(f, 'reply', by), propose });
    }
    case 'seen': return drop({ seq: f.seq === undefined ? undefined : Number(f.seq) });
    case 'not-an-answer': return drop({ q: f.q, why: f.why });
    case 'apply': case 'done': return drop({ refs: csv(f.refs) });
    case 'supersede': return drop({ by: f.by, why: f.why });
    case 'withdraw': return drop({ why: f.why });
    case 'overrule': return drop({ text: f.text, rework_lane: f['rework-lane'] });
    case 'park': return drop({ why: f.why, q: f.q });
    default: return {};
  }
}

const isOpen = i => (i.kind === 'question' && ['open', 'answered'].includes(i.state)) || (i.kind === 'directive' && i.state === 'active')
  || (i.kind === 'lane' && i.state === 'parked') || (i.kind === 'run' && (i.state === 'queued' || (['exited', 'lost', 'killed'].includes(i.state) && !i.review)));
const title = i => i.data.title ?? i.data.question ?? i.data.text ?? i.data.lane ?? i.data.name ?? i.data.kind ?? '';

function warnViews(v, err) {
  for (const p of v.refused) err(`warning: hand-edited view ${p} was NOT regenerated - the dashboard Inbox offers "Let Norn take it back" (a .bak keeps your text) or "Keep my version"; or revert it`);
}

// NORN-WATCH S3: one chat reply -> named Q answers. One answer event per Q (all-or-nothing), mapped_from = the shared owner text,
// echoed back so the owner sees what was recorded (undo = norn rec reopen Q-n, then a fresh answer).
function answerEach(state, f, pos, by, vpaths, out, err) {
  if (pos.length) throw new Usage('--each replaces the Q-n argument', 'answer');
  if (f.choice !== undefined) throw new Usage('--each carries the choices (Q-n=key); drop --choice', 'answer');
  const pairs = f.each.split(',').map(x => x.trim()).filter(Boolean).map(x => {
    const m = new RegExp(`^(${NID('Q')})=(\\S+)$`).exec(x);
    if (!m) throw new Usage(`--each wants "Q-n=key,..." (got ${JSON.stringify(x)})`, 'answer');
    return [m[1], m[2]];
  });
  if (!pairs.length) throw new Usage('--each is empty', 'answer');
  if (new Set(pairs.map(p => p[0])).size !== pairs.length) throw new Usage('--each names a Q twice', 'answer');
  const items = loadState(state).items;
  for (const [id, key] of pairs) {   // name the Q in the error (the records core checks the same again inside the batch)
    const opts = items[id]?.data?.options || [];
    if (items[id] && opts.length && !opts.some(o => o.key === key)) throw new RecordError(`${id}: choice ${key} is not one of ${opts.map(o => o.key).join(' | ')}`, 2);
  }
  let views = { refused: [] };
  record(state, pairs.map(([id, choice]) => ({ kind: 'question', ev: 'answer', id, by, data: drop({ choice, text: f.text, via: f.via, mapped_from: f.text }) })),
    { views: vpaths, onViews: v => { views = v; } });
  const opt = (id, key) => items[id].data.options?.find(o => o.key === key)?.text;
  out('Recorded: ' + pairs.map(([id, key]) => `${id} ${items[id].data.title} = ${key}${opt(id, key) ? ` (${opt(id, key)})` : ''}`).join('; ') + ". Say 'no' to undo.");
  warnViews(views, err);
  return 0;
}

const MIGRATE_USAGE = 'usage: norn migrate [--machine F] [--dry-run]    (local/machine.json -> the current shape)\n       norn migrate --places [--state D] [--dry-run]    (doc-findings-view S2: every stored finding names its places - instructions/rules.json cards, tests/advisories.json, the active fixer/<DIR>.findings.json; deletes the cache instructions-view.json)\n       norn migrate --run-base [--state D] [--now UTC] [--dry-run]    (run-closure: data.base on the ended runs of the last 30 days that recorded a Done-check base; never inferred)\n       norn migrate --src <old meta controller dir> [--decisions DECISIONS-LOG.md] --state <empty dir> [--budget-out F] [--project-out F] [--project NAME] [--now UTC] [--dry-run]\n       norn migrate --budget-priced [--budget F] [--machine F] [--dry-run]    (usage-priced S1: the budget\'s cache-read calibration cacheR_per_pct -> usd_per_pct, list-price $ per 1 %: the stored ratio x the $ per cache read of its reading\'s week; the tick runs it once too)\n       norn migrate --register [--project P] [--dry-run]    (doc-findings-view H1: the rule register\'s rows from home + checks to guarantor { kind, ids }; a second run changes nothing)';
function migrateCmd(argv, env, out, err) {
  const f = {};
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], name = a.replace(/^--/, '');
      if (name === 'dry-run' || name === 'run-base' || name === 'places' || name === 'budget-priced' || name === 'register') { f[name] = true; continue; }
      if (!a.startsWith('--') || !['src', 'decisions', 'state', 'budget-out', 'project-out', 'project', 'now', 'machine', 'budget'].includes(name)) throw new MigrationError(`unknown argument ${a}`);
      if (i + 1 >= argv.length) throw new MigrationError(`${a} needs a value`);
      f[name] = argv[++i];
    }
    if (f.places) {   // doc-findings-view S2: the stored findings of one project to `places` (a second run changes nothing)
      const other = Object.keys(f).filter(k => !['places', 'dry-run', 'state'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --places flag`);
      const state = f.state || env.META_STATE;
      if (!state) throw new MigrationError('no state dir: pass --state <dir> or set META_STATE');
      const res = migratePlaces(state, { dryRun: !!f['dry-run'] }), dry = f['dry-run'] ? ' (dry run)' : '';
      for (const x of res) out(`${fwd(x.file)}: ${x.deleted ? 'deleted (the next scan writes it)' : `${x.changed} finding${x.changed === 1 ? '' : 's'} ${f['dry-run'] ? 'to rewrite' : 'rewritten'}`}${dry}`);
      out(`places: ${res.reduce((n, x) => n + x.changed, 0)} finding(s) of the old form${f['dry-run'] ? ' would be' : ''} rewritten${dry}`);
      return 0;
    }
    if (f.register) {   // doc-findings-view H1: the project's register.json to guarantor (the loader refuses the old form, naming this)
      const other = Object.keys(f).filter(k => !['register', 'dry-run', 'project'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --register flag`);
      const pf = pickProject({ project: f.project }, env);
      if (!pf) throw new MigrationError(`no project: pass --project <name | project.json>${noProjectHint(env)}`);
      const p = loadProject(pf), res = migrateRegister(p.project_dir, { dryRun: !!f['dry-run'] }), dry = f['dry-run'] ? ' (dry run)' : '';
      out(`${fwd(res.file)}: ${res.rows} row${res.rows === 1 ? '' : 's'}, ${res.changed} ${f['dry-run'] ? 'to migrate' : 'migrated'}${res.changed && !f['dry-run'] ? ' (old file: register.json.pre-migrate)' : ''}${dry}`);
      return 0;
    }
    if (f['run-base']) {   // run-closure S3 (S1's planRunBase): the start commit of the ended runs of the last 30 days, from a recorded Done-check base only
      const other = Object.keys(f).filter(k => !['run-base', 'dry-run', 'state', 'now'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --run-base flag`);
      const state = f.state || env.META_STATE, now = f.now ? Date.parse(f.now) : Date.now();
      if (!state) throw new MigrationError('no state dir: pass --state <dir> or set META_STATE');
      if (!Number.isFinite(now)) throw new MigrationError(`--now ${f.now} is not a date`);
      const plan = planRunBase(loadState(state).items, { now });
      for (const x of plan) { if (!f['dry-run']) record(state, { kind: 'run', ev: 'base', id: x.id, by: 'migration', data: { base: x.base } }); out(`${x.id} base ${x.base.slice(0, 12)}${f['dry-run'] ? ' (dry run)' : ''}`); }
      out(`run-base: ${plan.length} run${plan.length === 1 ? '' : 's'}${f['dry-run'] ? ' would get' : ' got'} a start commit`);
      return 0;
    }
    if (f['budget-priced']) {   // usage-priced S1: local/budget.json off the cache-read calibration (the tick runs it once too)
      const other = Object.keys(f).filter(k => !['budget-priced', 'dry-run', 'budget', 'machine'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --budget-priced flag`);
      const m = machineOf({ budget: f.budget, machine: f.machine }, env);
      for (const l of migrateBudgetPriced(fwd(m.budgetFile), spendSources(m, env), { dryRun: !!f['dry-run'] })) out(l);
      return 0;
    }
    if (f.budget) throw new MigrationError('--budget goes with --budget-priced');
    if (!f.src) {   // no --src: the machine file (default <META_ROOT>/local/machine.json)
      const other = Object.keys(f).filter(k => !['machine', 'dry-run'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} needs --src`);
      const mf = fwd(f.machine || path.join(metaRoot(env), 'local', 'machine.json'));
      for (const l of migrateMachine(mf, { dryRun: !!f['dry-run'], moved: MOVED_SLOTS })) out(l);
      return 0;
    }
    if (f.machine) throw new MigrationError('--machine and --src are separate migrations');
    const state = f.state || env.META_STATE;
    if (!state && !f['dry-run']) throw new MigrationError('no state dir: pass --state <dir> or set META_STATE');
    const now = f.now ? new Date(f.now) : new Date();
    if (Number.isNaN(now.getTime())) throw new MigrationError(`--now ${f.now} is not a date`);
    const res = runMigration(readSources(f.src, { decisions: f.decisions }), { state, budgetOut: f['budget-out'], projectOut: f['project-out'], project: f.project || (state ? path.basename(state) : 'legacy'), now: () => now, dryRun: !!f['dry-run'] });
    out(res.table.trimEnd());
    return 0;
  } catch (e) {
    if (e instanceof MigrationError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2) || e.code === 'ENOENT') return fail(err, e.message, shapeUsage(e, MIGRATE_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

const SETUP_USAGE = {
  setup: 'norn setup [--non-interactive] [--project <project.json>]... [--no-scheduler] [--profile try-it|solo|heavy] [--cost cheap|balanced|quality] [--notify ntfy|toast|desktop|pushover|none [--ntfy-server URL] [--no-test-ping]] [--force (write the launchers even from a linked git worktree)]    (engine root: env META_ROOT, default this repo)',
  doctor: 'norn doctor | norn doctor --probe <executor> [--project <project.json>]',
  project: 'norn project add <project.json> | norn project list [--json] | norn project remove <name> [--purge-state] [--dry-run] | norn project new [--root <repo | a folder of it>] [--subdir <folder>] [--name n] [--title t] [--branch b] [--ci owner/repo|none] [--executors a,b] [--profile p] [--cost c] [--dir D] [--notify ntfy|toast|desktop|pushover|none [--ntfy-server URL] [--no-test-ping]] [--non-interactive] [--no-register] [--print]',
  gen: 'norn gen [--check] [--project <project.json>]    (regenerate / drift-check every harness target)',
};
// metaexec X1: one minimal request through <name>'s command line; the entry comes from --project or the first machine project naming it
function probeCmd(args, env, out) {
  const [name, ...more] = args;
  if (!name || name.startsWith('-')) throw new SetupError('--probe needs an executor name');
  let pf = null;
  if (more.length) { if (more[0] !== '--project' || more.length !== 2) throw new SetupError('unexpected ' + more[0]); pf = more[1]; }
  const meta = metaRoot(env), mf = path.join(meta, 'local', 'machine.json');
  const machine = fs.existsSync(mf) ? loadMachine(mf, { meta }) : null;
  const files = pf ? [pf] : (machine?.projects || []).map(p => p.config);
  const entry = files.map(f => loadProject(f, { meta }).executors?.[name]).find(Boolean) || {};
  return runProbe({ name, entry, machine, env, out });
}
function setupCmd(argv, env, out, err) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'setup') {
      const o = { nonInteractive: false, noScheduler: false, projects: [] };
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === '--non-interactive') o.nonInteractive = true;
        else if (a === '--no-scheduler') o.noScheduler = true;
        else if (a === '--project' && i + 1 < rest.length) o.projects.push(rest[++i]);
        else if ((a === '--profile' || a === '--cost' || a === '--notify') && i + 1 < rest.length) o[a.slice(2)] = rest[++i];
        else if (a === '--ntfy-server' && i + 1 < rest.length) o.ntfyServer = rest[++i];
        else if (a === '--no-test-ping') o.noTestPing = true;
        else if (a === '--force') o.force = true;
        else throw new SetupError('unexpected ' + a);
      }
      return setup({ ...o, env, out, err });
    }
    if (cmd === 'doctor' && rest[0] === '--probe') return probeCmd(rest.slice(1), env, out);
    if (cmd === 'gen') {
      const o = { check: false, project: null };
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--check') o.check = true;
        else if (rest[i] === '--project' && i + 1 < rest.length) o.project = rest[++i];
        else throw new SetupError('unexpected ' + rest[i]);
      }
      return gen({ ...o, env, out, err });
    }
    if (cmd === 'doctor') { if (rest.length) throw new SetupError('unexpected ' + rest[0]); return doctor({ env, out }); }
    if (rest[0] === 'new') {
      const NEW = ['root', 'subdir', 'name', 'title', 'branch', 'ci', 'executors', 'dir', 'profile', 'cost', 'notify', 'ntfy-server'], o = { nonInteractive: false, register: true, print: false };
      for (let i = 1; i < rest.length; i++) {
        const a = rest[i], k = a.replace(/^--/, '');
        if (a === '--non-interactive') o.nonInteractive = true;
        else if (a === '--no-register') o.register = false;
        else if (a === '--print') o.print = true;
        else if (a === '--no-test-ping') o.noTestPing = true;
        else if (a.startsWith('--') && NEW.includes(k) && i + 1 < rest.length) o[k] = rest[++i];
        else throw new SetupError('unexpected ' + a);
      }
      return projectNew({ ...o, env, out, err });
    }
    if (rest[0] === 'list') {
      if (rest.length > 2 || (rest[1] && rest[1] !== '--json')) throw new SetupError('unexpected ' + rest[1]);
      return projectList({ json: rest[1] === '--json', env, out });
    }
    if (rest[0] === 'remove') {
      const o = { name: null, purgeState: false, dryRun: false };
      for (const a of rest.slice(1)) {
        if (a === '--purge-state') o.purgeState = true; else if (a === '--dry-run') o.dryRun = true;
        else if (!a.startsWith('-') && !o.name) o.name = a; else throw new SetupError('unexpected ' + a);
      }
      if (!o.name) throw new SetupError('project remove needs a name');
      return projectRemove({ ...o, env, out, err });
    }
    if (rest[0] !== 'add' || rest.length !== 2) throw new SetupError('project needs: add <project.json> | new [flags] | list [--json] | remove <name> [--purge-state] [--dry-run]');
    return projectAdd(rest[1], { env, out, err });
  } catch (e) {
    if (!(e instanceof SetupError || e instanceof ConfigError)) throw e;
    return fail(err, e.message, (e.code ?? 2) === 2 && SETUP_USAGE[cmd], e.code ?? 2);
  }
}

// ---------- S4: norn run / norn stop / norn hook session ----------
const RUN_USAGE = {
  run: 'norn run --executor claude|codex-sol|codex-astra|agy|fake|<configured typed executor name> --lane L --brief F [--parent RUN-n] [--worktree W] [--notes F] [--stage STAGE] [--round N] [--budget-min N] [--agent A] [--model M] [--effort E] [--class C (the work class stamped on the run; with no --model / --effort the run takes the model and effort of that class\'s routing row; else derived: workclass.mjs)] [--project <name | project.json> | --state D] [--locks D] [--machine F] [--budget F] [--no-tick] [--queue] [--wait (block until the run ends; exit 0 = DONE)] [--after "q:Q-n[:answered|applied],dlv:DLV-n[:merged],run:RUN-n[:done|ended|merged],dir:DIR-n[:done]"] [--inputs DLV-n,..] [--priority P0|P1|P2|P3 (default P2)] [--part-of LANE (a declared part of the item of that lane: no item collision with it)] [--plan-stage RUN-n:S<k> (this run builds stage S<k> of the plan of that planner run: the stage reads launched, whatever the brief path)] [--item RM-n [--why W] (links the run to its roadmap item; a lane the item does not link warns, and is refused without --why when the item links other lanes)]    exit 3 = worktree held, 4 = worker cap, 6 = the brief lacks its Ready lines Scope: / Tests: / Done: (policy.dod.ready refuse) (--queue: QUEUED instead, exit 0; --after: always QUEUED, started by the fill once every condition is met, held as "needs a ruling" when one can no longer be met; exit 3 also = a second queued / running run of the same lane + stage + round)',
  stop: 'norn stop RUN-n --as owner|dashboard|controller|checkin [--why W (required for checkin)] [--project project.json | --state D] [--locks D]    (a queued run is withdrawn; a check-in withdraws only a QUEUED run - a kill stays owner / controller)',
  requeue: 'norn requeue RUN-n [--after "<conditions as norn run --after> | none"] [--priority P0-P4] [--not-before ISO|none] --why W --as owner|dashboard|controller|checkin [--project project.json | --state D]    (a QUEUED run re-queued with new conditions or priority: same launch args, a flag left out keeps the old value (a MERGE / resolve stays at P1 or above); the old one withdrawn naming the new one; every queued run waiting on it rewired onto it; exit 3 = not queued)',
  hook: 'norn hook session --state D | --project project.json    (Claude Code SessionStart / SessionEnd hook; payload on stdin; always exits 0)',
};
// SHIP-READY minor: a misused `norn run` says the short form, never the full option list with its record-id syntax
const RUN_SHORT = 'norn run --executor E --lane L --brief F [options]    (every option: norn run --help)';
const RUN_FLAGS = ['executor', 'after', 'inputs', 'priority', 'parent', 'via', 'lane', 'brief', 'worktree', 'notes', 'stage', 'round', 'budget-min', 'agent', 'model', 'effort', 'class', 'project', 'state', 'locks', 'machine', 'budget', 'no-tick!', 'queue!', 'as', 'why', 'wait!', 'item', 'not-before', 'part-of', 'plan-stage'];
const LIST_FLAGS = ['after', 'inputs'];   // comma lists: a repeated flag adds to the list
function runFlags(cmd, argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const s = RUN_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
    if (!s) throw new RunError(`unknown flag ${a}`);
    if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    const k = a.slice(2), v = argv[++i];
    flags[k] = LIST_FLAGS.includes(k) && flags[k] !== undefined ? `${flags[k]},${v}` : v;   // cli-faults: every --after given counts, not the last
  }
  return { flags, pos };
}
const readJsonFile = f => JSON.parse(fs.readFileSync(f, 'utf8'));
// OOTB F-7: --project takes a project.json path or a registered NAME; none given (no --state / META_PROJECT / META_STATE either)
// = the only registered project. -> the project.json path, or null
const registeredProjects = env => {
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  try { return fs.existsSync(mf) ? loadMachine(mf, { meta: root }).projects : []; } catch { return []; }   // a broken machine.json: paths only
};
function pickProject(flags, env) {
  // OOTB-R2 N-3: a file (a project.json) is a path; else a registered name wins over a same-named folder in the cwd
  const isFile = v => { try { return fs.statSync(v).isFile(); } catch { return false; } };
  const named = v => (isFile(v) ? v : registeredProjects(env).find(p => p.name === v)?.config ?? v);
  if (flags.project) return named(flags.project);
  if (flags.state) return null;
  if (env.META_PROJECT) return named(env.META_PROJECT);
  if (env.META_STATE) return null;
  const reg = registeredProjects(env);
  return reg.length === 1 ? reg[0].config : null;
}
// hand-landing G3: verbs that need a project (deliverables, mergeq) take --project / META_PROJECT as a name or a path, as rec does;
// unlike where() none named is no project (never the only registered one: --state alone stays an error there)
const namedProject = (flags, env) => (flags.project || env.META_PROJECT ? pickProject({ project: flags.project || env.META_PROJECT }, env) : null);
const noProjectHint = env => { const n = registeredProjects(env).map(p => p.name); return n.length ? ` (registered: ${n.join(', ')})` : ' (none registered: norn project new --root <repo>)'; };
// test-diet S1: `norn tests run` inside a run with no --project / --state: the run's own state and project (its spec's ctx_from, whose
// policy.tests applies) - a worker on a machine with several projects registered names neither, and must not need to
function runWhere(flags, env) {
  if (flags.project || flags.state || !env.META_RUN_STATE || !env.META_RUN_ID) return null;
  let spec = null;
  try { spec = JSON.parse(fs.readFileSync(path.join(env.META_RUN_STATE, 'runs', `${env.META_RUN_ID}.spec.json`), 'utf8')); } catch { return null; }
  const project = spec?.ctx_from && fs.existsSync(spec.ctx_from) ? loadProject(spec.ctx_from) : null, state = env.META_RUN_STATE;
  return { project, state, locks: path.join(path.dirname(path.resolve(state)), 'locks') };
}
function where(flags, env) {
  const pf = pickProject(flags, env);
  const project = pf ? loadProject(pf) : null;
  // --project + --state: --state wins (the project still gives executors / policy), as `norn deliverables` - whose resolve
  // dispatches `norn run --project P --state S`; it was silently dropped before (META-GTP-CI-LINUX FINDING 2)
  const state = flags.state || (project ? project.state : env.META_STATE);
  if (!state) throw new RunError(`no state dir: pass --project <name | project.json>${noProjectHint(env)} or --state <dir>`);
  return { project, state, locks: flags.locks || path.join(path.dirname(path.resolve(state)), 'locks') };
}
// NORN-WATCH S4: --after / --inputs parse errors are usage errors (exit 2)
const afterOf = (s, parse = parseAfter) => { try { return parse(s); } catch (e) { if (e instanceof AfterError) throw new RunError(e.message); throw e; } };
// OOTB-R2 N-2 + DEC-a-683: a relative --brief / --notes / --worktree is the caller's (cwd), not the folder the worker or its supervisor runs in ('-' = no brief file)
const callerPath = f => (f && f !== '-' ? path.resolve(f) : f);
// META-MERGE-MARKER (DEC-275 / DEC-285 / DEC-287): a MERGE run's notes = the NOTES file its brief names (its meta-merge marker, written
// by norn merge-brief --notes) - the worker writes its log there; a --notes naming another file is refused (one home)
function briefNotes(flags, brief) {
  if (!isMergeStage(flags.stage) || !brief || brief === '-') return null;
  let m = null;
  try { m = briefMarker(fs.readFileSync(brief, 'utf8')); } catch { return null; }
  if (!m?.notes) return null;
  const own = path.resolve(m.notes), given = callerPath(flags.notes);
  if (given && normWt(given) !== normWt(own)) throw new RunError(`--notes ${fwd(given)}: the MERGE brief ${fwd(brief)} names notes ${fwd(own)} (its worker writes its notes there) - drop --notes or pass that file`);
  return own;
}
// GAP-6: a MERGE brief names the run's merge worktree (runs.mergeSpec makes it the run's worktree whatever --worktree says):
// with no --worktree and no lane default it is the worktree
function briefMergeWt(flags, brief) {
  if (!isMergeStage(flags.stage) || !brief || brief === '-') return null;
  try { return briefMarker(fs.readFileSync(brief, 'utf8'))?.merge_wt || null; } catch { return null; }
}
// the launch spec of one run from the norn run flags (norn run, and the review / audit / fix / adopt runs the CLI starts)
function runSpec(flags, env, { project, state, locks, prev }) {
  const ex = flags.executor;
  if (!ex) throw new RunError('--executor is required');
  if (!flags.lane) throw new RunError('--lane is required');
  if (flags['plan-stage'] !== undefined && !new RegExp(`^${NID('RUN')}:S\\d+$`).test(flags['plan-stage'])) throw new RunError(`--plan-stage ${JSON.stringify(flags['plan-stage'])}: want RUN-n:S<k> (a planner run and its stage key)`);
  const root = metaRoot(env);
  const mf = flags.machine || path.join(root, 'local', 'machine.json');
  const machine = flags.machine || fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null;
  const bf = flags.budget || path.join(root, 'local', 'budget.json');
  const budget = flags.budget || fs.existsSync(bf) ? readJsonFile(bf) : {};
  const xc = project?.executors?.[ex] || {};
  if (flags.class !== undefined && !Object.hasOwn(CLASS_LABELS, flags.class)) throw new RunError(`--class ${JSON.stringify(flags.class)}: want ${Object.keys(CLASS_LABELS).join(' | ')}`);
  if (xc.enabled === false) throw new RunError(`executor ${ex} is disabled in ${project.name}'s project.json`);
  const late = s => (s ? expandLate(s, { lane: flags.lane }) : undefined);
  // META-QUEUE-SPEC R1: the policy-derived parts (memory, profile, model / effort / agent, class table) - the fill resolves them again
  // RM-b-87 S10: a part not given comes from the stage's earlier run (prev: runs.stageChoice), kept as explicit so the fill never
  // re-defaults it; a --class names its own model / effort (its routing row)
  const taken = Object.fromEntries(['model', 'effort', 'agent'].filter(k => flags[k] === undefined && (k === 'agent' || flags.class === undefined) && prev?.data[k]).map(k => [k, prev.data[k]]));
  const explicit = { model: flags.model ?? taken.model, effort: flags.effort ?? taken.effort, agent: flags.agent ?? taken.agent, class: flags.class };
  const claudeDir = machine?.claude?.config_dir || path.join(os.homedir(), '.claude'), wt = callerPath(flags.worktree) || late(project?.lane_defaults?.worktree);
  const parts = launchParts({ project, budget, executor: ex, lane: flags.lane, explicit, claudeDir, worktree: wt, brief: callerPath(flags.brief) }), prov = parts.provider;
  if (parts.refusal) throw new RunError(parts.refusal);   // context-breakdown S4: a Needs: mcp the policy does not cover
  const harnessClaude = ex === 'claude' || (prov && executorInfo(ex, prov)?.harness === 'claude');
  const noAgent = harnessClaude ? agentRefusal(parts.agent, { claudeDir, worktree: wt, project }) : null;
  if (noAgent) throw new RunError(noAgent);
  if (prov?.preset && !presetExe(prov, env)) throw new RunError(`executor ${ex}: preset ${prov.preset}: exe ${prov.exe} is not detected (not on PATH) - install it or set executors.${ex}.exe`);
  const exe = prov?.preset ? presetExe(prov, env) : prov ? typedExe(prov, machine) : machine?.[executorInfo(ex)?.harness]?.exe;
  const cadence = project?.policy?.cadence || {};
  const o = {
    state, locksDir: locks, executor: ex, lane: flags.lane, brief: callerPath(flags.brief), project: project?.name,
    ...(project && subdirOf(project) ? { subdir: subdirOf(project) } : {}),   // a monorepo project: the scope guard keeps a run without Scope: inside it
    worktree: wt || briefMergeWt(flags, callerPath(flags.brief)), notes: briefNotes(flags, callerPath(flags.brief)) || callerPath(flags.notes) || late(project?.lane_defaults?.notes),
    after: afterOf(flags.after), inputs: afterOf(flags.inputs, parseInputs), priority: flags.priority,
    caller: flags.as || env.META_ROLE,   // META-CONTROLLER C4: a check-in's run on a held lane is refused (runs.heldRefusal)
    part_of: flags['part-of'],   // lane-collide SPEC 4.4: this run is a declared part of that lane's item (no item collision with it)
    plan_stage: flags['plan-stage'],   // b86 gap 4A: the plan stage this run builds (proposals.mjs reads it launched, a copied brief too)
    parent: flags.parent, via: flags.via, stage: flags.stage, round: flags.round === undefined ? undefined : Number(flags.round), budgetMin: flags['budget-min'] === undefined ? undefined : Number(flags['budget-min']),
    profile: parts.profile, cls: parts.cls, fromRow: parts.fromRow, workPolicy: parts.workPolicy, agent: parts.agent, model: parts.model, effort: parts.effort,
    modelFrom: Object.keys(taken).length ? prev.id : undefined,
    exe, headless: xc.headless ? fs.readFileSync(xc.headless, 'utf8') : undefined, env: parts.env, memory: parts.memory,
    refill: refillOf({ projectFile: project?.file, budgetFile: bf, meta: root, explicit, claudeDir }),
    limit: prov ? undefined : xc.limit, writable_roots: (xc.writable_roots || []).map(late), provider: prov,
    policy: { auto_resume_handoff: cadence.auto_resume_handoff, auto_resume_max: cadence.auto_resume_max, trigger_on_exit: cadence.trigger_on_exit,
      fill: { ...FILL_DEFAULTS, ...(project?.policy?.fill || {}) },   // META-GTP-DAG piece 5: the resource gate of the fill
      mail: { nudge_after_min: project?.policy?.mail?.nudge_after_min ?? POLICY_DEFAULTS.mail.nudge_after_min },   // META-GTP-MAIL piece 3
      slop: { enabled: slopOn(project?.policy), project_dir: project?.project_dir, voice: project ? voiceRoute({ project, machine, author: ex, authorModel: parts.model, env }) : null } },   // META-BETA-PREP (DIR-52): the one switch; RM-45: the run end checks with the project's own rules; RM-43: the second voice's route
    // the nudge waits while these exist: the project's QUIET flag (common-rules.txt line 1) and its GPU lock file (gpu_lock.ps1)
    quiet: project ? quietFlag(project) : undefined, gpu_lock: project?.gpu_lock_file,
    budget, budget_file: path.resolve(bf),   // GAP-2: the fill reads the budget of NOW from here (runs.mjs liveBudget); budget = the copy for a resume
    paused: pauseFiles(state), statusFile: path.join(state, 'STATUS.md'),
    ledger: project?.ledger, projectsDir: machine?.claude?.projects_dir, ...(ledgerConfig(machine, { metaRoot: root, machineFile: mf }) ? { git_ledger: ledgerConfig(machine, { metaRoot: root, machineFile: mf }) } : {}),
    tick: flags['no-tick'] || env.META_NO_TICK ? null : [process.execPath, fileURLToPath(import.meta.url), 'tick', '--reason', 'exit', ...(project ? ['--project', project.file] : []), '--state', state],
    // GAP-12: a lane start refreshes the overlap check (detached, by the supervisor); no project / policy off / no tick (tests) = none
    overlap: !project || !overlapOn(project.policy) || flags['no-tick'] || env.META_NO_TICK ? null : [process.execPath, fileURLToPath(import.meta.url), 'overlap', '--project', project.file, '--state', state, '--force'],
    ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}),
  };
  // GAP-4: every value a caller can invent (executor, model, effort, stage, lane, round, budget-min, brief; a check-in's paths) checked
  // against what exists before the run starts or queues - the refusal names the valid choices (launchargs.mjs)
  const bad = launchArgsRefusal({ executor: ex, model: flags.model, effort: flags.effort, stage: flags.stage, lane: flags.lane, round: flags.round, budgetMin: flags['budget-min'],
    brief: o.brief, worktree: o.worktree, notes: o.notes, project, budget, state, caller: o.caller });
  if (bad) throw new RunError(bad);
  if (o.caller !== 'checkin') o.offerNote = modelOfferNote({ executor: ex, model: flags.model, project, state }) ?? undefined;   // settings-models S5: the owner's run starts, noted
  if (!o.worktree) throw new RunError('--worktree is required (no project lane_defaults.worktree)');
  if (!o.brief) throw new RunError('--brief is required');
  return o;
}
// RM-b-87 S10: where a queued run's model came from, in words (null = given and the same as the stage's earlier run, or the policy's
// row / executor entry): taken from the stage's earlier run, the default with no --model, or given over a different earlier choice
function modelWords(flags, o, prev, project) {
  const now = `${o.model} ${o.effort}`;
  if (flags.model === undefined && flags.class === undefined && o.modelFrom && prev.data.model) return `model: ${now} from ${o.modelFrom} (${o.stage}'s newest earlier run; no --model given)`;
  if (flags.model === undefined && !o.fromRow?.parts.includes('model') && !project?.executors?.[o.executor]?.model) return `model: default ${now} (no --model given)`;
  if (flags.model !== undefined && prev?.data.model && `${prev.data.model} ${prev.data.effort}` !== now) return `model: ${now} given (${o.stage}'s earlier ${prev.id} ran ${prev.data.model} ${prev.data.effort})`;
  return null;
}
function runCmd(argv, env, out, err) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'hook') return hookCmd(rest, env, err);
    const { flags, pos } = runFlags(cmd, rest);
    if (flags['not-before'] !== undefined && cmd !== 'requeue') throw new RunError('--not-before is a norn requeue flag');
    const { project, state, locks } = where(flags, env);
    if (cmd === 'requeue') {   // META-AUTONOMY R1
      if (pos.length !== 1) throw new RunError('requeue needs one RUN id');
      const nb = flags['not-before'];
      if (flags.after === undefined && flags.priority === undefined && nb === undefined) throw new RunError('requeue needs --after, --priority or --not-before (what changes)');
      const r = requeueRun({ state, run: pos[0], after: flags.after === undefined ? undefined : flags.after === 'none' ? [] : afterOf(flags.after), by: flags.as || env.META_ROLE, why: flags.why,
        notBefore: nb === 'none' ? null : nb, priority: flags.priority });
      const what = [flags.after !== undefined ? `after ${flags.after}` : 'its after: kept', ...(nb ? [`not before: ${nb}`] : []), ...(flags.priority ? [`priority ${r.priority}`] : [])];
      out(`REQUEUED ${r.run} -> ${r.next} (${what.join('; ')})${r.rewired.length ? `; rewired ${r.rewired.join(', ')}` : ''}`);
      fillOutside(state, 'requeue', out);   // met now = starts now (as norn run --after)
      roadView(state, project, err);   // issue #87
      return 0;
    }
    if (cmd === 'stop') {
      if (pos.length !== 1) throw new RunError('stop needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as <role>');
      const ev = stopRun({ state, locksDir: locks, run: pos[0], by, why: flags.why });
      out(`${pos[0]} ${ev.ev === 'withdraw' ? 'withdrawn' : 'killed'}`);
      roadView(state, project, err);   // issue #87
      return 0;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const prev = flags.stage ? stageChoice(state, { lane: flags.lane, stage: flags.stage, executor: flags.executor }) : null;   // RM-b-87 S10
    const o = runSpec(flags, env, { project, state, locks, prev }), ex = o.executor;
    // META-OOTB F-1: a lane with no worktree = ONE line naming the command that creates it (exit 2); never a guess at who makes it
    if (!flags.queue && !fs.existsSync(o.worktree)) {
      const wt = String(o.worktree).replace(/\\/g, '/');
      err(flags.worktree ? `error: worktree not found: ${wt}` : `error: lane ${o.lane} has no worktree (${wt}): create it with: norn lane new ${o.lane} --project ${project ? project.file.replace(/\\/g, '/') : '<project.json>'}`);
      return 2;
    }
    // META-DOD 1 (DIR-68): the Definition of Ready - a brief without Scope: / Tests: / Done: is refused (exit 6) or warned per policy.dod.ready
    const rg = readyGate({ brief: o.brief, policy: project?.policy, stage: o.stage, gate: project ? mergeConfig(project).gate : null });
    if (rg.refused) throw new RunRefused(rg.refused, 6);
    if (rg.dod) o.dod = { ...rg.dod, ...(o.notes ? { notes: o.notes } : {}) };
    const fit = flags.item ? itemFit(state, flags.item, o.lane, flags.why) : null;   // META-ROADMAP S3 + issue #87: refuse before any run is recorded
    // META-CATCH S2: a look item's round >= 2 / MERGE / INSTALL brief names its before / after sheet (Look:) or is refused (exit 6)
    const looks = lookItemsFor(loadRoadmap(state), { item: flags.item, lane: o.lane });
    if (looks.length) {
      let text = null;
      try { text = o.brief && o.brief !== '-' ? fs.readFileSync(o.brief, 'utf8') : null; } catch { /* unreadable: no Look: line */ }
      const lr = lookBriefRefusal({ items: looks, text, brief: o.brief, stage: o.stage, round: o.round, policy: project?.policy });
      if (lr) throw new RunRefused(lr, 6);
    }
    // META-CATCH S1: a stuck item (stuck.json, the tick's flags) takes no further round until its approach review (exit 7)
    const sr = stuckRefusal(state, { lane: o.lane, item: flags.item, stage: o.stage, executor: ex, model: o.model });
    if (sr) throw new RunRefused(sr, 7);
    // META-DOD 3: a brief naming a plan whose review is not settled waits for it (critique.mjs; met now = no condition)
    const holds = critiqueHolds(state, o.brief);
    if (holds.length) o.after = [...(o.after || []), ...holds];
    const r = startRun(flags.queue ? { ...o, queue: true } : o);
    if (flags.item) { if (fit) err(`warning: ${fit.warn}`); linkItem(state, flags.item, 'run:' + r.run, 'launcher', err, { why: fit?.why, project }); }
    if (r.queued) {
      out(`QUEUED ${r.run} lane ${o.lane} ${ex} ${o.model} ${o.effort} position ${r.position} (${r.why})`);
      const ml = modelWords(flags, o, prev, project); if (ml) out(ml);   // RM-b-87 S10: a check-in / controller sees where the model came from
      const rp = readPrice(o.brief, o.worktree, handoffOf(project?.policy, o)); if (rp) out(rp.line);   // code-tokens S5: the reading list's price, never a gate
      for (const l of r.collide || []) out(l);   // lane-collide S1b: the hold's evidence and SloppaChoppa's pick (SPEC 5.2)
      for (const c of holds) out(`WAITS ${r.run} for the plan review ${c.id} (after run:${c.id}:reviewed: a clean review releases it, findings wait for the check-in's review)`);
      if (o.after?.length) fillOutside(state, 'run', out);   // S4: met now = starts now
      return 0;
    }
    out(`STARTED ${r.run} lane ${o.lane} ${ex}${o.model === ex ? '' : ' ' + o.model} ${o.effort} supervisor pid ${r.pid} log ${r.log}`);
    const rp = readPrice(o.brief, o.worktree, handoffOf(project?.policy, o)); if (rp) out(rp.line);
    for (const w of r.warnings || []) out(`WARNING ${r.run}: ${w}`);   // NORN-WATCH S5 durable lane output
    for (const l of r.collide || []) out(l);   // lane-collide S1b: one collide: line per warn hit (SPEC 5.3)
    if (flags.wait) {   // META-OOTB F-1: block until the run ends and say how (the first-task walk-through; exit 1 unless DONE)
      delegateWait({ state, runs: [r.run], maxS: 24 * 3600 });
      // CIRED-ba33455: the `end` record comes BEFORE the supervisor's exit work (auth gate + re-queue, queue fill): the run has
      // ended when its supervisor is gone (120 s = only a hung supervisor's net)
      const sup = loadState(state).items[r.run]?.end?.supervisor_pid;
      for (let t0 = Date.now(); sup && Date.now() - t0 < 120000;) {
        if (!running(sup)) break;   // a zombie supervisor (our own unreaped child: this loop blocks the loop) has exited
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
      const it = loadState(state).items[r.run], e = it.end || {};
      const how = it.state === 'running' ? 'still running' : e.outcome === 'done' ? 'exited: DONE' : e.outcome === 'stopped' ? `exited: STOPPED: ${e.why ?? ''}`.trimEnd()
        : e.outcome === 'handoff' ? 'exited: HANDOFF' : e.outcome === 'auth' ? (e.auth_class === 'vendor' ? 'exited: auth - a vendor outage, not the login (held runs resume by themselves; no login needed)' : `exited: auth - the login is down: run ${loginCommand(ex, project?.executors?.[ex])} (held runs resume by themselves)`)   // OOTB-R2 N-5
        : `${it.state}: ${e.outcome ?? it.history.at(-1)?.data?.why ?? '?'}`;
      out(`${r.run} ${how}`);
      return e.outcome === 'done' ? 0 : 1;
    }
    return 0;
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, cmd === 'run' ? RUN_SHORT : RUN_USAGE[cmd] || RUN_USAGE.run));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// META-ROADMAP S3 (SPEC sec. 3 "Launcher"): `norn run --item RM-n` / `norn rec add lane --item RM-n` link the work to its roadmap
// item. The item must be open; the link is written after the run / lane (a failed link warns: the work shows under Unplaced).
function openItem(state, id) {
  const it = loadRoadmap(state).items[id];
  if (!it) throw new RunError(`--item ${id} does not exist (norn road list)`);
  if (it.state !== 'open') throw new RunError(`--item ${id} is ${it.state}`);
}
// issue #87: a run of a lane the item does not link (nor an earlier run of that lane) is linked with a why and a warning; refused
// without --why when the item links other lanes (a perf lane's runs must not drive a look item's status) -> null | { warn, why }
function itemFit(state, id, lane, why) {
  openItem(state, id);
  const f = laneFit(state, id, lane);
  if (!f) return null;
  const warn = `lane ${lane} is not linked to ${id}${f.lanes.length ? ` (its lanes: ${f.lanes.join(', ')})` : ' (it links no lane yet)'}`;
  if (f.lanes.length && !why) throw new RunError(`${warn}: pass --why W to link this run anyway, or link the lane first (norn road link ${id} lane:${lane})`);
  return { warn: `${warn}: linked${why ? '' : ' as its first lane'}`, why: why || `the first run of lane ${lane} on ${id} (no lane linked)` };
}
function linkItem(state, id, term, by, err, { why, project } = {}) {
  try { record(state, { kind: 'item', ev: 'link', id, by, data: { links: [term], ...(why ? { why } : {}) } }, { views: false }); }
  catch (e) { if (!(e instanceof RecordError)) throw e; err(`warning: ${term} not linked to ${id}: ${e.message} (it shows under Unplaced)`); return; }
  roadView(state, project, err);
}
// issue #87: a linked run's state change renders the roadmap view again (refreshRoadView: only when a linked run's state moved)
function roadView(state, project, err) {
  try { if (refreshRoadView(state, project || {}) === 'refused') err(`warning: ${roadmapViewPath(state, project || {})} was edited by hand - not rewritten (edit with norn road)`); }
  catch (e) { err(`warning: roadmap view not rendered: ${e.message}`); }
}

// Claude Code hook: SessionStart registers a RUN kind interactive, SessionEnd ends it. Never fails the session (exit 0).
function hookCmd(argv, env, err) {
  try {
    if (argv[0] !== 'session') throw new RunError('hook needs: session');
    const { flags } = runFlags('hook', argv.slice(1));
    const { state } = where(flags, env);
    const p = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!p.session_id || !p.hook_event_name) throw new RunError('payload lacks session_id / hook_event_name');
    const live = Object.values(loadState(state).items).find(i => i.kind === 'run' && i.state === 'running' && i.data.kind === 'interactive' && i.data.session_id === p.session_id);
    if (p.hook_event_name === 'SessionStart' && !live) {
      record(state, { kind: 'run', ev: 'start', by: 'launcher', data: Object.fromEntries(Object.entries({ kind: 'interactive', session_id: p.session_id,
        transcript: p.transcript_path, worktree: p.cwd, source: p.source, model: p.model }).filter(([, v]) => v !== undefined && v !== null)) });
    } else if (p.hook_event_name === 'SessionEnd' && live) {
      record(state, { kind: 'run', ev: 'end', id: live.id, by: 'launcher', data: { exit: null, outcome: 'ended', ...(p.reason ? { reason: p.reason } : {}) } });
    }
  } catch (e) { err(`norn hook: ${e.message} (ignored)`); }
  return 0;
}

// ---------- S5: norn status / norn tick / norn runs / norn sched ----------
const S5_USAGE = {
  status: 'norn status [--project <name | project.json> | --state D] [--machine F] [--budget F] [--out F]',
  fill: 'norn fill [--project <name | project.json> | --state D] [--for <verb>:<pid>]    (fill the queue of every project on this machine now, in this process, and log its starts to <state>/fill.log. status, requeue, resume and run --after start it detached and return at once, so a kill of those commands cannot reach the runs it starts)',
  tick: 'norn tick [--project <name | project.json>] [--reason R] [--at ISO] [--dry] [--machine F] [--budget F]    (no --project = every project in machine.json; --dry = FAKE claude; --at = wait until then: the debounce tick)',
  runs: 'norn runs [--unreviewed] [--lane L] [--json] [--homes (+ the runs of the other homes of a synced project, read-only: their fetched copies, each "on <home>")] [--project <name | F> | --state D]  |  norn runs review RUN-n --refs X,Y --as checkin|controller  |  norn runs landed RUN-n --why W [--sha S] --as checkin|controller|owner    (a ruling: the work of the run counts as merged on main where git cannot see it - run:RUN-n:merged / :done conditions on its family are met)  |  norn runs drop RUN-n --why W [--refs X,Y] --as checkin|controller|owner    (a ruling: the ended run\'s work is given up - its closure reads dropped, the commits stay on its branch; refused on a live run and on one that ended DONE). The list\'s 4th column is the closure state (closure.mjs); --json carries the closure object',
  overlap: 'norn overlap [--project <name | project.json>] [--state D] [--force]    (GAP-12: fetch origin (at most every 10 min; --force now) and list each running lane overlaps with the remote branches and open PRs (gh, GitHub); policy.overlap.enabled false = off)',
  branches: 'norn branches [--project P] [--state D] [--refresh] [--json] | delete <branch> | rmwt <path> | adopt <branch> [--lane L] | drop <branch> --why W [--refs X,Y] (a ruling on its tip now: its work is given up, nothing is deleted; a new commit voids it) | --unclosed [--json] (every branch / worktree whose work nothing carries and every branch more than deliverables.resolve_behind behind with unmerged work, worst first) | undo --undo <json>    (every worktree, local and origin branch of the repo: its lane, state, ahead / behind main, PR, deliverable; --refresh = scan git now (the tick does every 10 min); the verbs are the dashboard row actions: only a merged branch / a clean worktree, never by itself)',
  digest: 'norn digest [--project F | --state D] [--json | --hook]    (NORN-WATCH S1: the level-triggered resume digest; --hook = a SessionStart hook payload; read-only)',
  sched: 'norn sched show|install|remove [--machine F]    (the machine scheduler, D13; install / remove touch the real OS scheduler)',
};
const S5_FLAGS = ['for', 'project', 'state', 'machine', 'budget', 'out', 'reason', 'dry!', 'force!', 'unreviewed!', 'lane', 'json!', 'refs', 'as', 'hook!', 'homes!', 'why', 'sha', 'at', 'refresh!', 'undo', 'unclosed!'];
function s5Flags(argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const s = S5_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
    if (!s) throw new RunError(`unknown flag ${a}`);
    if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    flags[a.slice(2)] = argv[++i];
  }
  return { flags, pos };
}
function machineOf(flags, env) {
  const root = metaRoot(env);
  const mf = flags.machine || path.join(root, 'local', 'machine.json');
  const bf = flags.budget || path.join(root, 'local', 'budget.json');
  return { root, mf, machine: fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, budgetFile: bf,
    budget: fs.existsSync(bf) ? JSON.parse(fs.readFileSync(bf, 'utf8').replace(/^﻿/, '')) : {} };
}
const projectsDirOf = (machine, env) => machine?.claude?.projects_dir || path.join(env.CLAUDE_CONFIG_DIR || path.join(env.USERPROFILE || env.HOME || '', '.claude'), 'projects');
// usage-priced S1: the sources the priced spend sums (status.accountSpend) - transcripts, check-in / chat result jsons, the imported node runs
const spendSources = (m, env) => ({ projectsDir: projectsDirOf(m.machine, env), usageJson: m.machine?.usage || {}, stateRoot: path.join(m.root, 'state'), env });
// outside-kills S1 (DEC-a-928): a CLI command never fills the queue in its own process tree. A check-in that killed its norn command mid-fill
// (`timeout 40`, TaskStop: both tree kills) took the supervisors that fill had just started with it (RUN-786, RUN-825). The fill runs in a
// detached `norn fill` outside the caller's tree and job (jobguard spawn; elsewhere its own session) and the command returns at once; a
// fill that cannot leave the caller's job is the tick's next beat.
function fillOutside(state, verb, out) {
  // no state folder = nothing queued (nothing to say), and the folder is the filler's cwd: spawning there is ENOENT (PR #421 CI red, a fresh project's status)
  if (!fs.existsSync(path.resolve(state))) return;
  const args = [fileURLToPath(import.meta.url), 'fill', '--state', path.resolve(state), '--for', `${verb}:${process.pid}`];
  const away = spawnOutside(process.execPath, args, { cwd: path.resolve(state), strict: !!process.env.META_JOB });
  if (away?.refused) return out(`fill: left to the tick (${away.refused})`);
  let pid = away?.pid;
  if (!pid) { const c = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.resolve(state) });
    c.once('error', e => out(`fill: norn fill did not start (${e.code || e.message}); the tick's next beat fills`)); c.unref(); pid = c.pid;
    if (!pid) return;   // the 'error' event reports it
  }
  out(`fill requested: norn fill pid ${pid} (its starts: ${fillLogFile(path.resolve(state)).replace(/\\/g, '/')})`);
}
function s5Cmd(argv, env, out, err) {
  const [cmd, ...rest] = argv;
  try {
    const { flags, pos } = s5Flags(rest);
    const m = machineOf(flags, env);
    if (cmd === 'sched') {
      if (!m.machine) throw new RunError('no machine.json: run norn setup first');
      const sc = { ...m.machine.scheduler, name: liveName(m.machine.scheduler.name, m.root) }, a = adapterFor(sc.kind);
      const o = { name: sc.name, interval_min: sc.interval_min, node: m.machine.node, meta: m.root.replace(/\\/g, '/'), home: m.machine.home };
      if (pos[0] === 'show' || !pos.length) { const p = a.plan(o); for (const f of p.files) out(`=== ${f.path}\n${f.content}`); for (const c of p.install) out('$ ' + c.join(' ')); const s = schedState(a, o); out(`installed: ${s.installed && !s.foreign ? 'yes' : s.foreign ? `no (task '${sc.name}' belongs to the install at ${s.owner})` : 'no'}`); return 0; }
      // OOTB F-4: never install over / remove the task of ANOTHER install (schtasks /F would overwrite it)
      if (['install', 'remove'].includes(pos[0])) { const s = schedState(a, o); if (s.foreign) throw new RunError(`task '${sc.name}' belongs to the install at ${s.owner}, not this one (${o.meta}): rerun norn setup to derive this install's own task name`); }
      if (pos[0] === 'install' && !m.machine.projects.length) throw new RunError('no project registered: add a project first (norn project new --root <repo>)');
      // META-OOTB F-3: no unattended check-ins before the caps are set (unset = no limit); one line, no usage text
      const miss = pos[0] === 'install' ? capsMissing(m.budget) : [];
      if (miss.length) { err(`error: no caps set in ${m.budgetFile.replace(/\\/g, '/')} (missing ${miss.join(', ')}): run norn setup (writes the starter caps when the file is absent) or set them in the dashboard Settings (Workers & budget), then sched install again`); return 2; }
      if (['install', 'remove'].includes(pos[0])) {
        for (const l of schedApply(pos[0], a, o, sc.kind)) out(l);
        if (sc.name !== m.machine.scheduler.name) updateMachine(m.mf, raw => ({ scheduler: { ...raw.scheduler, name: sc.name } }));
        return 0;
      }
      throw new RunError(`sched needs show | install | remove (got ${pos[0]})`);
    }
    if (cmd === 'tick') {
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      const files = flags.project ? [pickProject(flags, env)] : (m.machine?.projects || []).map(p => p.config);
      if (!files.length) throw new RunError('no project: pass --project <project.json> or register one (norn project add)');
      if (flags.at) {   // META-CHECKIN-DIET R1: the debounce tick waits for its window (+2 s clock slack), at most an hour
        const ms = Date.parse(flags.at) + 2000 - Date.now();
        if (!Number.isFinite(ms)) throw new RunError(`--at needs an ISO time (got ${flags.at})`);
        if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(ms, 3600e3));
      }
      // usage-priced S1: a budget still on the cache-read calibration is migrated once (usd_per_pct: the stored ratio priced at its reading's window), so the
      // merge never leaves it unmeasured; a failed derivation is said every tick, the file as it was, until norn calib sets the key
      if (Object.hasOwn(m.budget, CACHE_READ_CALIB)) {
        try { for (const l of migrateBudgetPriced(m.budgetFile, spendSources(m, env))) out(`tick: ${l}`); m.budget = machineOf(flags, env).budget; }
        catch (e) { err(`tick: budget migration failed: ${e.message}`); }
      }
      let code = 0;
      const flushes = [];
      for (const f of files) {
        const proj = { ...loadProject(f, { meta: m.root }), ...(flags.project && flags.state ? { state: flags.state } : {}) };   // --state wins, as where()
        // NORN-WATCH S5 notice policy: a due FYI batch (oldest >= notify.batch_h) leaves on the tick too; its failure never fails the tick
        flushes.push(import('../lib/notify.mjs').then(({ flushNotices, batchHours }) => flushNotices({ state: proj.state, batchH: batchHours(proj), machine: m.machine, env }))
          .then(x => { if (x.sent) out(`tick ${proj.name}: notify: FYI digest of ${x.count} sent`); }, e => err(`tick ${proj.name}: notify flush failed: ${e.message}`)));
        const r = tick({ project: proj, machine: { ...(m.machine || {}), claude: { ...(m.machine?.claude || {}), projects_dir: projectsDirOf(m.machine, env) } },
          budget: m.budget, budgetFile: m.budgetFile, reason: flags.reason || 'manual', dry: !!flags.dry, ledger: ledgerConfig(m.machine, { metaRoot: m.root, machineFile: m.mf }), ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}) });
        (r.code ? err : out)(r.msg);
        if (!flags.dry) roadView(proj.state, proj, err);   // issue #87: a run the sweep ended / a fill started shows in the roadmap view
        if (r.notice) flushes.push(import('../lib/notify.mjs').then(({ notify }) => notify({ title: r.notice.title, body: r.notice.body, cls: 'alert', machine: m.machine, state: proj.state, env }))   // META-AUTH: once per outage
          .then(x => out(`tick ${proj.name}: notify: ${r.notice.cls === 'vendor' ? 'vendor outage' : 'login'} notice ${x.sent ? 'sent' : 'recorded'}`), e => err(`tick ${proj.name}: notify (login) failed: ${e.message}`)));
        // GAP-1: ONE notice per hold of all queued work (holds.mjs: hold.json notified) - the owner must act, so class alert
        if (r.hold_notice) flushes.push(import('../lib/notify.mjs').then(({ notify }) => notify({ title: r.hold_notice.title, body: r.hold_notice.body, cls: 'alert', machine: m.machine, state: proj.state, env }))
          .then(x => out(`tick ${proj.name}: notify: hold notice ${x.sent ? 'sent' : 'recorded'}`), e => err(`tick ${proj.name}: notify (hold) failed: ${e.message}`)));
        // RM-37: ONE notice per run asked to pause that reached no clean point within policy.pause.clean_min (pause.mjs), class alert
        if (r.pause_notice) flushes.push(import('../lib/notify.mjs').then(({ notify }) => notify({ title: r.pause_notice.title, body: r.pause_notice.body, cls: 'alert', machine: m.machine, state: proj.state, env }))
          .then(x => out(`tick ${proj.name}: notify: pause notice ${x.sent ? 'sent' : 'recorded'}`), e => err(`tick ${proj.name}: notify (pause) failed: ${e.message}`)));
        // META-CATCH S1: ONE notice per sweep that handled dead runs ("machine rebooted at T: n runs lost, m relaunched"), class alert
        if (r.lost_notice) flushes.push(import('../lib/notify.mjs').then(({ notify }) => notify({ title: r.lost_notice.title, body: r.lost_notice.body, cls: 'alert', machine: m.machine, state: proj.state, env }))
          .then(x => out(`tick ${proj.name}: notify: lost-runs notice ${x.sent ? 'sent' : 'recorded'}`), e => err(`tick ${proj.name}: notify (lost runs) failed: ${e.message}`)));
        // HOME-MAIL S3: ONE notice per broken sync rule (sync.mjs syncAlerts: a stale heartbeat, our mail unacked there) + S2's urgent arrivals, class alert
        for (const n of r.sync_notices || []) flushes.push(import('../lib/notify.mjs').then(({ notify }) => notify({ title: n.title, body: n.body, cls: 'alert', machine: m.machine, state: proj.state, env }))
          .then(x => out(`tick ${proj.name}: notify: sync notice ${x.sent ? 'sent' : 'recorded'}`), e => err(`tick ${proj.name}: notify (sync) failed: ${e.message}`)));
        // META-CATCH S1: ONE notice per new stuck flag (stuck.mjs: stuck.json noticed), class alert
        for (const n of r.stuck_notices || []) flushes.push(import('../lib/notify.mjs').then(({ notify }) => notify({ title: n.title, body: n.body, cls: 'alert', machine: m.machine, state: proj.state, env }))
          .then(x => out(`tick ${proj.name}: notify: stuck notice ${x.sent ? 'sent' : 'recorded'}`), e => err(`tick ${proj.name}: notify (stuck) failed: ${e.message}`)));
        // META-GUARD R1: one "usage" notice per new GRD alarm - batched into the FYI digest unless policy guard.push
        for (const g of r.guard || []) flushes.push(import('../lib/notify.mjs').then(({ notify, batchHours }) => notify({ title: `${g.run} ${g.cls}`, body: `${g.id}${g.lane ? ' ' + g.lane : ''}: ${g.why}`,
          cls: 'usage', push: !!r.guard_push, batchH: batchHours(proj), machine: m.machine, state: proj.state, env }))
          .then(x => out(`tick ${proj.name}: notify: usage ${g.id} ${x.batched ? 'batched' : x.sent ? 'sent' : 'recorded'}`), e => err(`tick ${proj.name}: notify (usage) failed: ${e.message}`)));
        code = Math.max(code, r.code);
      }
      return Promise.all(flushes).then(() => code);
    }
    const { project, state } = where(flags, env);
    if (cmd === 'fill') {   // outside-kills S1: the detached filler (fillOutside); nobody reads its output, so its rows also go to <state>/fill.log
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      const log = l => { out(l); try { fs.appendFileSync(fillLogFile(state), `${new Date().toISOString()} fill pid ${process.pid}${flags.for ? ' for ' + flags.for : ''}: ${l}\n`); } catch { /* the log never fails the fill */ } };
      for (const q of fillAll(state)) log(fillWords(q, path.basename(state)));
      return 0;
    }
    if (cmd === 'status') {
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      fillOutside(state, 'status', out);   // a slot a kill / lost run freed (META-GT12)
      const s = writeStatus({ state, project: project?.name, providers: providersOf(project), budget: m.budget, projectsDir: projectsDirOf(m.machine, env), usageJson: m.machine?.usage || {}, ci: project?.ci,
        cacheFile: path.join(state, 'usage-cache.json'), digest: tryDigest(state, project || {}), roadmap: roadItems(state, project || {}) }, flags.out || path.join(state, 'STATUS.md'));
      out(s.line);
      return 0;
    }
    if (cmd === 'overlap') {   // GAP-12: refresh the overlap cache (a lane start spawns this; the tick refreshes too) and print it
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      if (!project) throw new RunError('overlap needs --project (the repo whose origin is compared)');
      if (!overlapOn(project.policy)) { out(`overlap ${project.name}: the overlap check is off (policy.overlap.enabled false)`); return 0; }
      const c = projectOverlap({ ...project, state }, { force: !!flags.force });
      if (!c) { out(`overlap ${project.name}: no repo to compare`); return 0; }
      if (c.fetch_error) err(`overlap ${project.name}: ${c.fetch_error}`);
      const ls = Object.values(c.lanes || {});
      if (!ls.length) out(`overlap ${project.name}: no running lane`);
      for (const l of ls) {
        if (!l.overlaps.length) out(`${l.lane}: no overlap (${l.files} changed file${l.files === 1 ? '' : 's'})`);
        for (const o of l.overlaps) out(`${l.lane}: ${overlapText(o)}: ${o.files.join(', ')}${o.n > o.files.length ? ', ...' : ''}${o.url ? ` ${o.url}` : ''}`);
      }
      return 0;
    }
    if (cmd === 'branches') {   // owner ask 2026-11-19: the branch / worktree view (branches.mjs); the verbs are the page's row actions
      if (!project) throw new RunError('branches needs --project (the repo to list)');
      const p = { ...project, state }, [verb, arg] = pos, say = x => out(flags.json ? JSON.stringify(x) : Object.entries(x).map(([k, v]) => `${k} ${v ?? '-'}`).join(' · '));
      try {
        if (verb === 'delete') return say(deleteBranch(p, arg)), 0;
        if (verb === 'rmwt') return say(removeWorktree(p, arg)), 0;
        if (verb === 'adopt') return say(adoptBranch(p, arg, { lane: flags.lane || null, by: 'owner' })), 0;
        if (verb === 'drop') return say(dropBranch(p, arg, { why: flags.why, refs: csv(flags.refs) || [], by: 'owner' })), 0;
        if (verb === 'undo') {
          let u; try { u = JSON.parse(flags.undo || ''); } catch { throw new RunError('--undo needs the JSON a delete / rmwt printed'); }
          return say(u.path ? restoreWorktree(p, u) : restoreBranch(p, u)), 0;
        }
      } catch (e) { if (e instanceof BranchActError) { err(`error: ${e.message}`); return e.code === 400 ? 2 : 1; } throw e; }
      if (verb) throw new RunError(`branches: unknown verb ${verb} (delete | rmwt | adopt | drop | undo)`);
      if (flags.unclosed) {   // run-closure S3 (SPEC 2.4): the standing check, worst first
        const st = loadState(state), v = projectBranches(p, { items: st.items });
        if (!v.at) { out(`branches ${project.name}: not scanned yet - run norn branches --refresh`); return 0; }
        const rows = unclosedWork(v, { items: st.items, behind: deliverableConfig(p).resolve_behind });
        if (flags.json) { out(JSON.stringify(rows)); return 0; }
        out(`branches ${project.name}: ${rows.length} unclosed, scanned ${v.at}`);
        for (const r of rows) out(`${r.kinds.join('+').padEnd(20)} ${r.name}  ${r.ahead == null ? '' : `+${r.ahead}/-${r.behind} `}${r.lane ? `lane ${r.lane} ` : ''}${r.run ? `last ${r.run} ` : ''}- ${r.why}${r.path ? ` (${r.path})` : ''}${r.acts.length ? ` · do: ${unclosedActs(r).join(' | ')}` : ''}`);
        return 0;
      }
      const show = () => {
        const v = projectBranches(p);
        if (flags.json) { out(JSON.stringify(v)); return 0; }
        if (!v.at) { out(`branches ${project.name}: not scanned yet - run norn branches --refresh`); return 0; }
        out(`branches ${project.name}: ${v.rows.length} rows, scanned ${v.at} · ${Object.entries(v.counts).filter(([, k]) => k).map(([k, x]) => `${x} ${k}`).join(' · ')}`);
        for (const l of branchLines(v)) out(l);
        return 0;
      };
      return flags.refresh ? refreshBranches(p).then(c => { if (c.error) err(`branches ${project.name}: ${c.error}`); return show(); }) : show();
    }
    if (cmd === 'digest') {
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      if (flags.hook && (env.META_RUN_ID || env.META_ROLE === 'checkin')) return 0;   // supervised runs in the main checkout: interactive sessions only
      const d = digest(state, project || {});
      if (flags.json) out(JSON.stringify(d, null, 1));
      else if (flags.hook) out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'NORN RESUME DIGEST (norn digest; act on every row - a row leaves only when its target state is reached):\n' + renderDigest(d) } }));
      else out(renderDigest(d).trimEnd());
      return 0;
    }
    // runs
    if (pos[0] === 'review') {
      if (pos.length !== 2) throw new RunError('runs review needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as checkin|controller');
      record(state, { kind: 'run', ev: 'review', id: pos[1], by, data: { refs: csv(flags.refs) || [] } });
      out(`${pos[1]} reviewed`);
      return 0;
    }
    if (pos[0] === 'landed') {   // META-AUTONOMY R1: a check-in ruling "counted merged" as a recorded fact (after.mjs honours it)
      if (pos.length !== 2) throw new RunError('runs landed needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as checkin|controller|owner');
      if (!flags.why) throw new RunError('runs landed needs --why (the ruling, e.g. DEC-n)');
      record(state, { kind: 'run', ev: 'landed', id: pos[1], by, data: { why: flags.why, ...(flags.sha ? { sha: flags.sha } : {}) } });
      out(`${pos[1]} landed (${flags.why})`);
      return 0;
    }
    if (pos[0] === 'drop') {   // run-closure S3: a ruling 'the work of this ended run is given up' (closure.mjs: dropped); nothing is deleted
      if (pos.length !== 2) throw new RunError('runs drop needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as checkin|controller|owner');
      if (!flags.why) throw new RunError('runs drop needs --why (why the work is given up)');
      const r = loadState(state).items[pos[1]];
      if (r?.kind === 'run' && !['exited', 'lost', 'killed'].includes(r.state)) { err(`error: ${pos[1]} is ${r.state}: a live run's work is not given up (stop it first)`); return 2; }
      record(state, { kind: 'run', ev: 'drop', id: pos[1], by, data: { why: flags.why, refs: csv(flags.refs) || [] } });
      out(`${pos[1]} dropped (${flags.why})`);
      return 0;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const st0 = loadState(state);
    const items = Object.values(st0.items).filter(i => i.kind === 'run' && (!flags.lane || i.data.lane === flags.lane)
      && (!flags.unreviewed || (['exited', 'lost', 'killed'].includes(i.state) && !i.review && i.data.kind !== 'interactive')));
    // RM-46 S3: --homes adds the other homes' runs from their copies (read-only: never queued here, never reviewed here); lane = this home's form (b/x)
    if (flags.homes) items.push(...copyItems(state, 'run').filter(i => !flags.lane || i.data.lane === flags.lane));
    // run-closure S3: each ended run's closure (closure.mjs) from the records and branches.json - no git here
    const facts = readBranches(state), dlvs = Object.values(loadDeliverables(state)), cctx = { items: st0.items, facts, dlvs, cited: actedOn(Object.values(st0.items)),
      rows: branchesView({ facts, items: st0.items, dlvs, project: project?.name ?? null, home: homeOf(state)?.id ?? null }).rows };
    const clo = Object.fromEntries(items.filter(i => !i.home).map(i => [i.id, runClosure(i, cctx)]));
    if (flags.json) out(JSON.stringify(items.map(({ history, ...i }) => ({ ...i, outcome: i.end?.outcome ?? null, closure: clo[i.id] ?? null })), null, 1));
    const pos1 = Object.fromEntries(queueOf(items.filter(i => !i.home), {}, redPrLanes(state)).map(q => [q.id, q]));
    const col3 = i => pos1[i.id] ? `#${pos1[i.id].position} not_before ${pos1[i.id].not_before ?? '-'}` : i.end?.outcome ?? '-';
    if (!flags.json) for (const i of items) out(`${i.id}  ${i.state}  ${col3(i)}  ${clo[i.id]?.state ?? '-'}  ${i.data.lane ?? '-'}  ${i.data.executor ?? i.data.kind}  ${i.data.notes ?? i.data.final ?? ''}${i.home ? `  on ${i.home}` : ''}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, S5_USAGE[cmd]));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- S8: norn dash / norn smoke (long-running: they return undefined and set process.exitCode themselves) ----------
const DASH_USAGE = 'usage: norn dash [--port N (0 = random)] [--project <project.json>]... [--open | --no-open]    (default: machine.json dash.port + registered projects; a browser opens only on a terminal or with --open)  |  norn dash --background    (the live dashboard of this install, started detached with no window unless it already answers; the way to start it from a shell)  |  norn dash restart    (the live dashboard of this install: stops ONLY its recorded pid, starts it detached on the configured port; a taken port = an error naming the holder)';
function dashCmd(argv, env, out, err) {
  if (argv[0] === 'restart') return dashRestartCmd(argv.slice(1), env, out, err);
  if (argv[0] === '--background') return dashRestartCmd(argv.slice(1), env, out, err, { keep: true });
  const o = { projects: [], open: null, port: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-open') o.open = false;
    else if (a === '--open') o.open = o.open ?? true;
    else if (a === '--port' && /^\d+$/.test(argv[i + 1] || '')) o.port = Number(argv[++i]);
    else if (a === '--project' && i + 1 < argv.length) o.projects.push(argv[++i]);
    else return fail(err, 'unexpected ' + a, DASH_USAGE);
  }
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (!fs.existsSync(mf)) { err('error: no machine.json: run norn setup'); return 1; }
  let machine, projects;
  try {
    machine = loadMachine(mf, { meta: root });
    projects = (o.projects.length ? o.projects : machine.projects.map(p => p.config)).map(f => loadProject(f, { home: machine.home, meta: root }));
  } catch (e) { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; }
  // META-ADOPT A3: zero projects is a start, not an error - the page opens on Add a project (and re-reads machine.json when it changes)
  // QUIET / GPU rules line shown read-only in Settings: <project rules>/common-rules.txt (design 10.12; no engine-root copy since META-ONBOARD S6)
  const quietFile = projects.length ? [path.join(path.dirname(projects[0].file), 'rules', 'common-rules.txt')].find(f => fs.existsSync(f)) : undefined;
  import('../dash/server.mjs').then(({ createDashboard }) => {
    const d = createDashboard({ projects, machine, budgetFile: path.join(root, 'local', 'budget.json'), quietFile, liveUsage: liveFile(root), metaRoot: root, env, registered: !o.projects.length });
    // RM-a-92: one code-use line per 15 minutes that served a request; code-heat S1: one code-time line per 15 minutes with busy time,
    // under the counters' rule. Neither in a profiler session (code-heat S5: the profiler alone, uncounted)
    if (!inSession()) { const use = countServer({ env }); d.server.on('request', use.hit); timeServer({ env, counted: use.counting }); }
    const bind = machine.dash?.bind || '127.0.0.1';
    d.server.on('error', e => { err('error: ' + e.message); process.exit(1); });
    const cfgPort = machine.dash?.port ?? 8737;
    d.server.listen(o.port ?? cfgPort, bind, () => {
      const url = `http://${bind}:${d.server.address().port}/`;
      // META-DASH-LIVE: the install's live dashboard (configured port, registered projects) records itself for `norn dash restart`
      if (d.server.address().port === cfgPort && !o.projects.length) {
        try {
          writeDash(root, { pid: process.pid, port: cfgPort, bind, root, started: new Date().toISOString() });
          process.on('exit', () => clearDash(root, process.pid));
          for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(130));
        } catch (e) { err('warn: dashboard record not written: ' + e.message); }
        // b86-gaps S6 (owner Q-b-92 a): a pull that changed engine code restarts this dashboard, never while a chat turn runs
        // (busy re-reads machine.json: a project added on the page since the start counts; a read that throws = no restart that minute)
        Promise.all([import('../lib/dashstale.mjs'), import('../lib/chat.mjs')]).then(([{ watchStale }, { readThread, turnRunning }]) =>
          watchStale({ env, busy: () => loadMachine(mf, { meta: root }).projects.some(m => turnRunning(readThread(loadProject(m.config, { home: machine.home, meta: root }).state).items)) }), e => err('warn: no stale-code watch: ' + e.message));
      }
      out(`DASH ${url} - ${projects.length ? 'projects ' + projects.map(p => p.name).join(', ') : 'no project yet: add one on the page (or norn project new --root <repo>)'} (Ctrl+C stops)`);
      // a browser tab only for a human at a terminal, or when asked; a script / agent gets the URL alone. --no-open always wins
      if (!(o.open === null ? process.stdout.isTTY : o.open)) { if (o.open === null) out('browser: not opened (not a terminal) - pass --open to open it'); return; }
      const [c, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
      try { spawn(c, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref(); } catch { /* no browser: the URL is printed */ }
    });
  }, e => { err('error: ' + e.message); process.exitCode = 1; });
  return undefined;
}
// ---------- META-CONTROLLER C6: norn remote setup | off [--apply] (SPEC sec. 5; never installs anything, never Funnel) ----------
const REMOTE_USAGE = 'usage: norn remote setup [--apply] [--host <pc>.<tailnet>.ts.net] [--login <you>]    (checks for tailscale and prints each command + what it does; only --apply runs "tailscale serve --bg http://127.0.0.1:<dash.port>" and writes machine.json dash.remote)\n       norn remote off [--apply]    (prints, and with --apply runs, "tailscale serve --https=443 off" and sets dash.remote.enabled false)';
function remoteCmd(argv, env, out, err) {
  const [sub, ...rest] = argv;
  if (!['setup', 'off'].includes(sub)) return fail(err, sub ? `unknown remote subcommand ${sub}` : 'missing subcommand', REMOTE_USAGE);
  if (rest.some(a => /funnel/i.test(a))) { err('error: Tailscale Funnel puts the dashboard on the public internet - refused (a page that starts agents on this PC stays inside your own tailnet)'); return 2; }
  const o = { apply: false, host: null, login: null };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--apply') o.apply = true;
    else if (sub === 'setup' && (a === '--host' || a === '--login') && rest[i + 1]) o[a.slice(2)] = rest[++i];
    else return fail(err, 'unexpected ' + a, REMOTE_USAGE);
  }
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (!fs.existsSync(mf)) { err('error: no machine.json: run norn setup'); return 1; }
  let machine;
  try { machine = loadMachine(mf, { meta: root }); } catch (e) { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; }
  return sub === 'setup' ? remoteSetup({ machineFile: mf, machine, ...o, env, out }) : remoteOff({ machineFile: mf, machine, apply: o.apply, env, out });
}
// keep = `norn dash --background`: the recorded dashboard answering stays; else it starts as restart starts it (detached, hidden)
function dashRestartCmd(argv, env, out, err, { keep = false } = {}) {
  if (argv.length) return fail(err, 'unexpected ' + argv[0], DASH_USAGE);
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (!fs.existsSync(mf)) { err('error: no machine.json: run norn setup'); return 1; }
  let machine;
  try { machine = loadMachine(mf, { meta: root }); } catch (e) { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; }
  const port = machine.dash?.port ?? 8737, bind = machine.dash?.bind || '127.0.0.1';
  dashRestart({ root, port, bind, env, keep }).then(r => {
    out(r.running ? `dash running: pid ${r.pid} on ${r.url} (already up; norn dash restart restarts it)`
      : `dash ${keep ? 'started in the background' : 'restarted'}: pid ${r.pid} on ${r.url}${r.stopped ? ` (stopped pid ${r.stopped})` : keep ? '' : ' (no recorded dashboard was running)'}`);
    process.exitCode = 0;
  }, e => { err('error: ' + (e instanceof DashError ? e.message : e.stack)); process.exitCode = 1; });
  return undefined;
}
function smokeCmd(argv, env, out, err) {
  const bad = argv.find(a => !['--keep', '--update-goldens'].includes(a));
  if (bad) return fail(err, 'unexpected ' + bad, 'norn smoke [--keep] [--update-goldens]');
  import('../lib/smoke.mjs').then(({ smoke }) => smoke({ out, err, keep: argv.includes('--keep'), update: argv.includes('--update-goldens') }))
    .then(c => { process.exitCode = c; }, e => { err(e.stack); process.exitCode = 1; });
  return undefined;
}

// ---------- billing modes: norn billing [<mode>] [--usd-per-day N|off] (how the Claude account is paid for -> the usage guard) ----------
const BILLING_USAGE = `usage: norn billing [${BILLING_NAMES.join(' | ')}] [--usd-per-day N | off] [--keep-caps] [--budget F] [--machine F]    (no mode = show the mode in force and the modes; a plan mode sets the weekly guard, the rate cap and the worker cap that fit the plan (--keep-caps: the billing key only); api = pay per token: no weekly guard, no calibration, an optional daily $ cap. Queued runs start under the new mode: the fill reads the budget in force.)`;
function billingCmd(argv, env, out, err) {
  try {
    const mode = argv[0] && !argv[0].startsWith('--') ? argv[0] : undefined;
    const f = h1Flags(mode === undefined ? argv : argv.slice(1), ['usd-per-day', 'keep-caps!', 'budget', 'machine']);
    const m = machineOf({ budget: f.budget, machine: f.machine }, env), stateRoot = path.join(metaRoot(env), 'state');
    if (mode === undefined && f['usd-per-day'] === undefined) {
      out(billingLine(m.budget, null, { stateRoot, projectsDir: projectsDirOf(m.machine, env) }));
      for (const b of BILLING_MODES) out(`  ${b.name === m.budget.billing ? '*' : ' '} ${b.name.padEnd(8)} ${b.label}: ${b.summary}`);
      return 0;
    }
    const name = mode ?? m.budget.billing;
    if (!name) throw new Usage('name a mode: no billing mode is set yet', null);
    let changes;
    try { changes = billingChanges(name, { usdPerDay: f['usd-per-day'] }); } catch (e) { throw new Usage(e.message, null); }
    if (f['keep-caps']) changes = { billing: changes.billing, ...(changes.api_usd_per_day !== undefined ? { api_usd_per_day: changes.api_usd_per_day } : {}) };
    let updated;
    try { updated = applySettings(merged(m.budget, {}), floorChanges(merged(m.budget, {}), changes).changes); } catch (e) { if (e.status === 400) throw new Usage(e.message, null); throw e; }   // validated as a Settings save
    writeBudget(m.budgetFile, m.budget, updated);
    const B = { ...m.budget, ...split(updated).budget };   // GAP-2: queued runs read the budget at fill (runs.mjs liveBudget): nothing to rewrite
    out(`billing ${m.budgetFile}: ${Object.entries(changes).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    out(billingLine(B, null, { stateRoot, projectsDir: projectsDirOf(m.machine, env) }));
    if (isApi(B) && usdCap(B) === null) out('note: no daily $ cap - only the worker cap limits spend (norn billing api --usd-per-day N)');
    return 0;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, BILLING_USAGE);
    throw e;
  }
}

// ---------- META-USAGE-WEEK: norn calib [--pct N] [--at <ISO UTC>] [--budget F] (a weekly reading -> the budget) ----------
// usage-priced S1: the reading re-derives usd_per_pct (list-price $ per 1 %: the priced spend STATUS sums, accountSpend, over
// [week start, the reading) / its %). With no --pct the reading is Claude Code's own (liveusage.readLive, under 30 min old: DEC-a-882).
const CALIB_USAGE = 'usage: norn calib [--pct N (0-100)] [--at <YYYY-MM-DDTHH:MMZ>, default now] [--budget F] [--machine F]    (records a weekly reading: calib_time_utc + calib_pct - the owner\'s claude.ai reading, or with no --pct Claude Code\'s live one (local/live-usage.json, under 30 min old); N >= 10 re-derives usd_per_pct, list-price $ per 1 %, from the week start; appends usage/CALIB.txt when it exists)';
function calibCmd(argv, env, out, err) {
  try {
    const f = h1Flags(argv, ['pct', 'at', 'budget', 'machine']), now = Date.now();
    const live = f.pct === undefined ? readLive(liveFile(metaRoot(env)), 30, now) : null;
    if (f.pct === undefined && !live) throw new Usage('--pct is required: no live reading under 30 min old (local/live-usage.json)', null);
    if (live && f.at !== undefined) throw new Usage('--at goes with --pct: the live reading carries its own time', null);
    if (!live && (!/^\d+(\.\d+)?$/.test(f.pct) || Number(f.pct) > 100)) throw new Usage(`--pct must be a number 0-100 (got ${f.pct})`, null);
    const pct = live ? live.seven_day_pct : Number(f.pct), src = live ? 'live reading' : 'owner reports';
    const at = live ? live.at_utc.slice(0, 19) + 'Z' : f.at ?? new Date(now).toISOString().slice(0, 16) + 'Z', atMs = Date.parse(at);
    if (!Number.isFinite(atMs) || atMs > now + 60000) throw new Usage(`--at must be a past UTC instant YYYY-MM-DDTHH:MMZ (got ${at})`, null);
    const m = machineOf({ budget: f.budget, machine: f.machine }, env);
    // + the node runs imported under the state root (META-GTP-FED-2 piece 2): the same sources the status sums
    const o = { budget: m.budget, ...spendSources(m, env) };
    const changes = { calib_time_utc: at, calib_pct: pct }, old = m.budget.usd_per_pct;
    const d = pct >= 10 ? perPctFrom(o, m.budget, atMs, pct) : null;   // the same priced spend the status sums, over [week start, the reading)
    if (d?.error) throw new Usage(d.error, null);
    if (d) changes.usd_per_pct = d.usd_per_pct;
    let updated;
    try { updated = applySettings(merged(m.budget, {}), floorChanges(merged(m.budget, {}), changes).changes); } catch (e) { if (e.status === 400) throw new Usage(e.message, null); throw e; }   // the policy rows, as the dash Settings save
    writeBudget(m.budgetFile, m.budget, updated);
    const B = { ...m.budget, ...split(updated).budget }, usd = x => (typeof x === 'number' && Number.isFinite(x) ? `$${x.toLocaleString('en-US', { maximumFractionDigits: 4 })}` : 'unset');
    const est = weeklyEstimate({ ...o, budget: B, live: null }, new Date(now));   // the reading just recorded is the calibration point
    const perLine = d ? `usd_per_pct ${usd(old)} -> ${usd(B.usd_per_pct)} (${usd(Math.round(d.usd * 100) / 100)} list price since the week start ${new Date(d.weekStartMs).toISOString().slice(0, 16)}Z / ${pct} %)`
      : `usd_per_pct ${usd(old)} kept (under 10 %: too little data to re-derive)`;
    const cf = path.join(m.root, 'usage', 'CALIB.txt');
    if (fs.existsSync(cf)) {
      const txt = fs.readFileSync(cf, 'utf8'), n = Math.max(0, ...[...txt.matchAll(/^CALIBRATION (\d+) /gm)].map(x => Number(x[1]))) + 1;
      fs.appendFileSync(cf, `${txt.endsWith('\n') || !txt ? '' : '\n'}\nCALIBRATION ${n} ${at}: ${src} ${pct}% weekly (norn calib; next reset ${est.next ? est.next.slice(0, 16) + 'Z' : '?'}). ${perLine}.\n`);
      out(`${cf}: CALIBRATION ${n} appended`);
    }
    out(`calib ${m.budgetFile}: calib_time_utc ${at}, calib_pct ${pct} % (${src}); ${perLine}`);
    out(`estimated weekly now ~${est.weekly.toFixed(1)} % (${est.inWeek ? `calib ${pct} %` : 'new week: base 0 %'})`);
    return 0;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, CALIB_USAGE);
    throw e;
  }
}
// ---------- H4: norn notify (owner alert; backend = machine.json notify, default none) ----------
const NOTIFY_USAGE = 'usage: norn notify --title T --body B [--priority low|default|high|urgent] [--class ask|merge|alert|fyi] [--file F.png] [--project project.json | --state D] [--machine F]\n       norn notify --flush [--project project.json | --state D] [--machine F]    (fyi = batched into one notice per policy notify.batch_h, default 3 h; --flush sends the batch now)';
function notifyCmd(argv, env, out, err) {
  let f;
  try {
    f = h1Flags(argv, ['title', 'body', 'priority', 'class', 'file', 'flush!', 'project', 'state', 'machine']);
    const pf = f.project || (!f.state && env.META_PROJECT) || null;
    const project = pf ? loadProject(pf, { meta: metaRoot(env) }) : null;
    const state = project ? project.state : (f.state || env.META_STATE);
    const { machine } = machineOf({ machine: f.machine }, env);
    if (f.flush && (f.title !== undefined || f.body !== undefined || f.class !== undefined || f.file !== undefined)) throw new Usage('--flush sends the pending batch only (no --title / --body / --class)', null);
    import('../lib/notify.mjs').then(({ notify, flushNotices, batchHours }) => {
      const o = { title: f.title, body: f.body, priority: f.priority, cls: f.class, ...(f.file !== undefined ? { file: f.file } : {}), machine, state, env, batchH: batchHours(project) };
      return f.flush ? flushNotices({ ...o, force: true }).then(r => r.sent ? { ...r.result, flushed: r.count } : { none: true }) : notify(o);
    }).then(r => {
        if (r.none) out('notify: no FYI waiting');
        else if (r.batched && !r.flushed) out('notify: batched (fyi) - leaves in the next FYI digest notice');
        else out((r.sent ? `notify: sent via ${r.backend}` : 'notify: backend none (machine.json has no notify opt-in) - recorded, nothing sent') + (r.flushed ? ` (digest of ${r.flushed} FYI)` : ''));
        process.exitCode = 0; },
        e => { process.exitCode = fail(err, e.message, (e.code ?? 1) === 2 && NOTIFY_USAGE, e.code ?? 1); });
    return undefined;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, NOTIFY_USAGE);
    throw e;
  }
}

// ---------- NORN-WATCH S2: norn merge-brief (the MERGE stage brief; the shots mode from the project policy merge.shots) ----------
const MERGE_USAGE = 'usage: norn merge-brief --project project.json --lane L --branch B --worktree W --notes F --out F [--ui] [--sha <READY sha>] [--locks D]    (--ui = the branch changes the dash / UI: screenshots; --sha = the staged merge of THAT commit in its merge worktree, the lane worktree untouched - required while the lane worktree holds a live run, exit 3)';
function mergeBriefCmd(argv, env, out, err) {
  try {
    const f = h1Flags(argv, ['project', 'lane', 'branch', 'worktree', 'notes', 'out', 'sha', 'locks', 'ui!']);
    if (!f.project || !f.out) throw new Usage('--project and --out are required', null);
    const p = loadProject(f.project, { meta: metaRoot(env) });
    if (!f.sha) {   // META-GTP-MERGEQ piece 0 (DEC-5): the rebase brief is refused while the lane writes
      const w = laneWriter({ state: p.state, locksDir: f.locks || path.join(path.dirname(path.resolve(p.state)), 'locks'), lane: f.lane, worktree: f.worktree });
      if (w) { out(`REFUSED: merge-brief ${f.lane}: ${w} - the brief would rebase under it; pass --sha <READY sha> (a staged merge in its merge worktree)`); return 3; }
    }
    // RM-44 D1: the door - the stored slop check of the head it merges (the --sha, else the branch's tip), run now when none fits;
    // open BLOCK findings hold the merge until fixed or waived. META-BETA-PREP: no door while the project's SloppaChoppa switch is off
    if (slopOn(p.policy)) {
      const repo = f.worktree || p.root;
      let d;
      try { d = doorCheck({ state: p.state, repo, branch: f.branch, head: f.sha || `refs/heads/${f.branch}`, projectDir: p.project_dir }); }
      catch (e) { out(`REFUSED: merge-brief ${f.branch}: the slop check could not run (${e.message.split(/\r?\n/)[0]})`); return 3; }
      if (d.open.length) { out(`REFUSED: merge-brief ${f.branch}: ${doorWhy(d).split(': ')[0]}:`); for (const b of d.open) out('  ' + findingLine(b)); return 3; }
    }
    const txt = renderMergeBrief(p, { lane: f.lane, branch: f.branch, worktree: f.worktree, notes: f.notes, ui: !!f.ui, ...(f.sha ? { sha: f.sha } : {}) });
    fs.mkdirSync(path.dirname(path.resolve(f.out)), { recursive: true });
    fs.writeFileSync(f.out, txt);
    out(`merge-brief -> ${fwd(path.resolve(f.out))} (${f.sha ? `staged ${f.sha.slice(0, 7)}, lane worktree untouched; ` : ''}shots ${f.ui ? shotsMode(p) : 'none: no UI change'})`);
    return 0;
  } catch (e) {
    const c = e instanceof Usage || e instanceof ConfigError ? 2 : 1;
    return fail(err, e.message, c === 2 && MERGE_USAGE, c);   // a failed merge (exit 1) is no fault of the command line
  }
}

// ---------- RM-7: norn merge-land (a MERGE run's tested merge goes to main as a PR per lane branch; Norn never pushes main) ----------
const LAND_USAGE = 'usage: norn merge-land --project project.json --worktree <merge worktree> --branch B [--branch B2 ..]    (exit 0: every branch has its PR to main (PR OPENED / PR ALREADY OPEN <url>), 3 NOT OPENED: some branch has none)';
function mergeLandCmd(argv, env, out, err) {
  try {
    const branches = [], rest = [];
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] !== '--branch') { rest.push(argv[i]); continue; }
      if (i + 1 >= argv.length) throw new Usage('--branch needs a value', null);
      branches.push(argv[++i]);
    }
    const f = h1Flags(rest, ['project', 'worktree']);
    if (!f.project || !f.worktree || !branches.length) throw new Usage('--project, --worktree and --branch are required', null);
    const p = loadProject(f.project, { meta: metaRoot(env) });
    const rs = openProjectPrs(p, { wt: path.resolve(f.worktree), branches, run: env.META_RUN_ID || null });
    for (const r of rs) out(prLine(r));
    return rs.every(r => r.status !== 'refused') ? LAND_EXIT.opened : LAND_EXIT.refused;
  } catch (e) {
    const c = e instanceof Usage || e instanceof ConfigError ? 2 : 1;
    return fail(err, e.message, c === 2 && LAND_USAGE, c);
  }
}

// ---------- H1: norn mcp (stdio MCP server) / norn harness install ----------
const H1_USAGE = {
  mcp: 'norn mcp --project <project.json> | --state <dir>  --profile controller|checkin|worker|chat (chat: the Norn chat only - controller tools + norn_show / norn_cli / norn_approve, by tier) | (machine-scoped, no project) --profile setup [--client <name> (stamps via chat:<name>; default mcp)]',
  harness: 'norn harness install --family claude|codex|opencode|agy|<configured cli name> --project <project.json> | --state <dir> [--profile controller|checkin|worker] | --profile setup (machine-scoped: no project; server norn-setup) [--scope local|user|project] [--codex-config F] [--opencode-config F] [--dry-run]',
};
function h1Flags(argv, names) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const s = names.find(f => '--' + f.replace(/!$/, '') === argv[i]);
    if (!s) throw new Usage(`unexpected ${argv[i]}`, null);
    if (s.endsWith('!')) { flags[s.slice(0, -1)] = true; continue; }
    if (i + 1 >= argv.length) throw new Usage(`${argv[i]} needs a value`, null);
    flags[s] = argv[++i];
  }
  return flags;
}
function mcpCmd(argv, env, out, err) {
  let f;
  try {
    f = h1Flags(argv, ['project', 'state', 'profile', 'client']);
    // META-ADOPT A4: the setup profile serves the machine (machine.json and every project), never one project
    if (f.profile === 'setup' && (f.project || f.state)) throw new Usage('profile setup is machine-scoped: no --project / --state', null);
    if (f.profile !== 'setup' && !f.project && !f.state) throw new Usage('--project or --state is required (never taken from the environment)', null);
    const client = f.client || 'mcp';
    if (!/^[a-z0-9][a-z0-9._-]{0,30}$/.test(client)) throw new Usage(`--client must match [a-z0-9._-] (got ${JSON.stringify(client)})`, null);
    const project = f.project ? loadProject(f.project, { meta: metaRoot(env) }) : null, state = project ? project.state : f.state;
    const why = refusal(f.profile, env, state);
    if (why) throw new Usage(why, null);
    serve({ state, project, profile: f.profile, client, env, cli: main }).then(c => { process.exitCode = c; });
    return undefined;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, H1_USAGE.mcp);
    throw e;
  }
}
function harnessCmd(argv, env, out, err) {
  try {
    if (argv[0] !== 'install') throw new Usage('harness needs: install', null);
    const f = h1Flags(argv.slice(1), ['family', 'project', 'state', 'profile', 'scope', 'codex-config', 'opencode-config', 'dry-run!']);
    const plan = installPlan({ family: f.family, node: fwd(process.execPath), meta: fwd(fileURLToPath(import.meta.url)), project: f.project && fwd(path.resolve(f.project)), state: f.state && fwd(path.resolve(f.state)),
      profile: f.profile || 'controller', scope: f.scope, codexConfig: f['codex-config'], opencodeConfig: f['opencode-config'], home: env.USERPROFILE || env.HOME || '',
      executors: f.project && !FAMILIES.includes(f.family) ? loadProject(f.project).executors : undefined });
    applyPlan(plan, { dry: !!f['dry-run'], out });
    out(`${f['dry-run'] ? 'would register' : 'registered'} MCP server "${plan.name}" (${f.profile || 'controller'}) for ${plan.family}`);
    return 0;
  } catch (e) {
    if (e instanceof Usage || !(e.status || e.code)) return fail(err, e.message, H1_USAGE.harness);
    err('error: ' + e.message); return 1;
  }
}

// ---------- META-GTP-HARNESS: norn executors --caps [--json] [--project P] - the capability matrix (detected yes / no per preset) ----------
const EXECUTORS_USAGE = 'norn executors --caps [--json] [--project project.json]';
function executorsCmd(argv, env, out, err) {
  try {
    const f = h1Flags(argv, ['caps!', 'json!', 'project']);
    if (!f.caps) throw new Usage('executors needs --caps', null);
    const pf = f.project || env.META_PROJECT;
    const project = pf ? loadProject(pf) : null;
    const rows = capsMatrix({ project, env });
    // META-LIMIT-GATE: an executor out of quota (the project's run records) shows its reset; norn run refuses it until then
    const lim = project?.state && fs.existsSync(project.state) ? openLimits(project.state) : {};
    for (const r of rows) { const l = lim[limitKey(r.name)]; if (l) r.out_of_quota_until = l.reset; }
    if (f.json) out(JSON.stringify(rows, null, 1));
    else {
      for (const l of formatCapsMatrix(rows)) out(l);
      for (const r of rows) if (r.out_of_quota_until) out(`${r.name}: out of quota until ${r.out_of_quota_until} (${lim[limitKey(r.name)].run}) - norn run refuses it (exit 4) until then`);
    }
    return 0;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, EXECUTORS_USAGE);
    throw e;
  }
}

// ---------- metadelegate S1: norn delegate ask / start / wait (helpers under the caller's run, or top-level with --worktree) ----------
const DELEGATE_USAGE = 'norn delegate ask|start --q "<question; cite file:line>" | --q-file F [--class chores] [--read a,b] [--executor <typed executor>|fake] [--mode <named mode; default the read-only one>] [--parent RUN-n | --worktree W (no run of your own)] [--max-s 540] [--budget-min 10] [--project project.json | --state D] [--locks D] [--machine F] [--budget F]  |  norn delegate wait RUN-a [RUN-b ...] [--max-s 540]    exit 0 = ended, 5 = still running (call wait again), 4 = cap / depth (do it yourself), 3 = parent lock not held, 2 = usage';
const DELEGATE_FLAGS = ['q', 'q-file', 'class', 'read', 'executor', 'mode', 'parent', 'worktree', 'max-s', 'budget-min', 'project', 'state', 'locks', 'machine', 'budget'];
function delegateCmd(argv, env, out, err) {
  const [sub, ...rest] = argv;
  try {
    if (!['ask', 'start', 'wait'].includes(sub)) throw new RunError(sub ? `unknown delegate subcommand ${sub}` : 'delegate needs ask | start | wait');
    const flags = {}, pos = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!DELEGATE_FLAGS.includes(a.slice(2))) throw new RunError(`unknown flag ${a}`);
      if (i + 1 >= rest.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = rest[++i];
    }
    const maxS = flags['max-s'] === undefined ? ASK_MAX_S : Number(flags['max-s']);
    if (!(maxS >= 0)) throw new RunError('--max-s must be a number of seconds');
    const { project, state, locks } = where(flags, env);
    if (sub === 'wait') {
      if (!pos.length) throw new RunError('wait needs one or more RUN ids');
      const w = delegateWait({ state, runs: pos, maxS });
      for (const l of w.lines) out(l);
      return w.code;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const root = metaRoot(env);
    const mf = flags.machine || path.join(root, 'local', 'machine.json');
    const machine = flags.machine || fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null;
    const bf = flags.budget || path.join(root, 'local', 'budget.json');
    const budget = flags.budget || fs.existsSync(bf) ? readJsonFile(bf) : {};
    if (flags.q !== undefined && flags['q-file'] !== undefined) throw new RunError('--q and --q-file: give one');
    if (flags['q-file'] !== undefined && !fs.existsSync(flags['q-file'])) throw new RunError(`--q-file not found: ${flags['q-file']}`);
    const q = flags['q-file'] !== undefined ? fs.readFileSync(flags['q-file'], 'utf8') : flags.q;
    const r = delegateStart({ state, locksDir: locks, env, parent: flags.parent, worktree: flags.worktree && path.resolve(flags.worktree), q, cls: flags.class, executor: flags.executor, mode: flags.mode,
      read: flags.read ? flags.read.split(',').map(x => x.trim()).filter(Boolean) : [], project, machine, budget, metaRoot: root, gitLedger: ledgerConfig(machine, { metaRoot: root, machineFile: mf }),
      budgetMin: flags['budget-min'] === undefined ? undefined : Number(flags['budget-min']), ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}) });
    if (sub === 'start') { out(`${r.run} helper ${r.executor}${r.mode ? ` mode ${r.mode}` : ''} out ${fwd(r.out)}`); return 0; }
    const w = delegateWait({ state, runs: [r.run], maxS });
    for (const l of w.lines) out(l);
    return w.code;
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, DELEGATE_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- norn ask (GT-PARITY-PLAN sec. 2.6, GT-6 seance): a question to an ENDED run - a read-only fork of its session, else a cold helper ----------
const ASK_USAGE = 'norn ask RUN-n --q "<question>" | --q-file F [--max-s 540] [--cold] [--executor <typed executor>|fake (cold helper)] [--budget-min 10] [--project F] [--state D] [--locks D] [--machine F] [--budget F]';
const ASK_FLAGS = ['q', 'q-file', 'executor', 'max-s', 'budget-min', 'project', 'state', 'locks', 'machine', 'budget', 'cold!'];
function askCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const s = ASK_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unknown flag ${a}`);
      if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (pos.length !== 1) throw new RunError(pos.length ? `unexpected ${pos[1]}` : 'ask needs one RUN id');
    const maxS = flags['max-s'] === undefined ? ASK_MAX_S : Number(flags['max-s']);
    if (!(maxS >= 0)) throw new RunError('--max-s must be a number of seconds');
    const { project, state, locks } = where(flags, env);
    const root = metaRoot(env);
    const mf = flags.machine || path.join(root, 'local', 'machine.json');
    const machine = flags.machine || fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null;
    const bf = flags.budget || path.join(root, 'local', 'budget.json');
    const budget = flags.budget || fs.existsSync(bf) ? readJsonFile(bf) : {};
    if (flags.q !== undefined && flags['q-file'] !== undefined) throw new RunError('--q and --q-file: give one');
    if (flags['q-file'] !== undefined && !fs.existsSync(flags['q-file'])) throw new RunError(`--q-file not found: ${flags['q-file']}`);
    const q = flags['q-file'] !== undefined ? fs.readFileSync(flags['q-file'], 'utf8') : flags.q;
    const r = askStart({ state, locksDir: locks, env, run: pos[0], q, executor: flags.executor, cold: !!flags.cold, project, machine, budget,
      gitLedger: ledgerConfig(machine, { metaRoot: root, machineFile: mf }), budgetMin: flags['budget-min'] === undefined ? undefined : Number(flags['budget-min']),
      ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}) });
    out(`${r.run} asks ${r.asked}: ${r.mode} (${r.why}) ${r.executor}`);
    const w = askWait({ state, run: r.run, dir: r.dir, maxS });
    for (const l of w.lines.slice(0, 59)) out(l);
    return w.code;
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, ASK_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- norn deliverables (DELIVERABLES-SPEC 6): done work followed to main / the install, any harness ----------
const DLV_USAGE = 'norn deliverables [--due | --resolve | --all] [--json] | backfill [--apply [--all | --only b1,b2]] [--json] | accept DLV-n --tip <sha> [--why W] | refuse DLV-n --why W [--tip <sha>] | park DLV-n --why W | unpark DLV-n | supersede DLV-n --by <DLV-m | commit sha> --why W | drop DLV-n --why W | revert DLV-n --commit <sha> --why W | ask DLV-n | resolve DLV-n [--executor E] [--dry] | recheck [--dry]    [--project <name | project.json>] [--state D] [--as role]';
const DLV_FLAGS = ['project', 'state', 'as', 'why', 'by', 'commit', 'tip', 'only', 'executor', 'json!', 'all!', 'due!', 'apply!', 'resolve!', 'dry!'];
function deliverablesCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const s = DLV_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unknown flag ${a}`);
      if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const pf = namedProject(flags, env);
    if (!pf) throw new RunError('no project: pass --project <name | project.json> or set META_PROJECT (the deliverables repo is project config)');
    const project = loadProject(pf);
    const state = flags.state || project.state;
    const [sub, id, ...more] = pos;
    if (more.length) throw new RunError(`unexpected ${more[0]}`);
    const by = flags.as || env.META_ROLE;
    if (!sub) {
      const v = deliverablesView({ stateDir: state, project });
      // --resolve (META-DLV-R2): the rows a check-in may dispatch a resolve run for - flagged, not native, open, none live
      const rows = v.rows.filter(r => flags.all || (flags.resolve ? r.resolve && r.native !== true && r.record_state === 'open' && !liveResolve(state, r.id) : flags.due ? r.due : !r.at_target));
      if (flags.json) { out(JSON.stringify({ rows, install: v.install, git: v.git }, null, 1)); return 0; }
      for (const r of rows) out(formatDeliverable(r));
      if (!rows.length) out(flags.resolve ? 'no deliverable to resolve' : flags.due ? 'no deliverable due' : 'nothing done-not-installed');
      return 0;
    }
    if (sub === 'backfill') {
      if (id) throw new RunError(`unexpected ${id}`);
      const plan = backfillPlan({ stateDir: state, project });
      if (flags.json) out(JSON.stringify(plan, null, 1)); else out(formatBackfill(plan));
      if (!flags.apply) { if (!flags.json) out('DRY RUN - nothing written (--apply creates the "create" rows; --apply --all also the rows without DONE evidence)'); return 0; }
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      for (const m of applyBackfill(state, plan, { by, all: !!flags.all, only: flags.only ? flags.only.split(',').map(s => s.trim()).filter(Boolean) : null })) out(`${m.id} ${m.branch}`);
      return 0;
    }
    if (sub === 'park' || sub === 'unpark') {
      if (!id) throw new RunError(`${sub} needs a DLV-n`);
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const e = record(state, { kind: 'deliverable', ev: sub, id, by, data: sub === 'park' ? { why: flags.why } : {} }, { views: false });
      out(`${e.id} ${sub === 'park' ? 'parked' : 'open'}`);
      return 0;
    }
    // hand-landing H1b (DIAG G1 option A; Bors r+ / r-): the controller's verdict at the tip its last DONE left - refuse keeps that tip off
    // main (the queue holds it; an armed GitHub auto-merge is taken back), accept lands it on a held lane and is what policy.merge.review =
    // controller waits for. Critique P2: accept names the tip it reviewed (--tip); a newer DONE meanwhile refuses it (exit 3: review again)
    if (sub === 'accept' || sub === 'refuse') {
      if (!id) throw new RunError(`${sub} needs a DLV-n`);
      if (sub === 'accept' && !flags.tip) throw new RunError('accept needs --tip <sha>: the tip you reviewed');
      if (sub === 'refuse' && !flags.why) throw new RunError('refuse needs --why W');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      if (!KINDS.deliverable.events[sub].roles.includes(by)) throw new RecordError(`role ${by} may not deliverable ${sub} (allowed: ${KINDS.deliverable.events[sub].roles.join(', ')})`, 2);
      const it = loadDeliverables(state)[id];
      if (!it) throw new RunError(`no deliverable ${id}`);
      const tip = doneTipOf(it);
      if (!tip) { out(`REFUSED: ${id} has no tip recorded at its DONE: nothing to ${sub}`); return 3; }
      if (flags.tip && !(/^[0-9a-f]{7,40}$/.test(flags.tip) && tip.startsWith(flags.tip))) { out(`REFUSED: ${id}'s DONE tip is ${tip.slice(0, 9)}, not ${flags.tip}: a newer DONE needs a new review`); return 3; }
      const e = record(state, { kind: 'deliverable', ev: sub, id, by, data: { tip, ...(flags.why ? { why: flags.why } : {}) } }, { views: false });
      out(`${e.id} ${sub === 'accept' ? 'accepted' : 'refused'} at ${tip.slice(0, 9)}`);
      const url = sub === 'refuse' ? lastPrUrl(it) : null, pst = url ? readPrs(state)[url]?.state : null;
      if (url && pst !== 'MERGED' && pst !== 'CLOSED') {   // critique P1: GitHub could merge it before the next tick: its auto-merge is taken back now
        const h = holdAutoMerge(state, { dlv: id, url, gh: makeGh(), why: verdictHold({ id, done_tip: tip, verdict: verdictOf(loadDeliverables(state)[id]) }).why });
        out(`${url}: auto-merge off - ${h.why}`);
      }
      return 0;
    }
    if (sub === 'drop') {   // RM-b-69: the owner does not want the work on main - terminal, ended NOT landed, never asked or merged again
      if (!id) throw new RunError('drop needs a DLV-n');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const e = record(state, { kind: 'deliverable', ev: 'drop', id, by, data: { why: flags.why } }, { views: false });
      out(`${e.id} dropped`);
      return 0;
    }
    if (sub === 'revert') {   // road-hardening S1: its merge was reverted on main (git ancestry cannot show it): a person's ruling, the commit checked
      if (!id) throw new RunError('revert needs a DLV-n');
      if (!flags.commit) throw new RunError('revert needs --commit <sha> (the revert commit on main)');
      if (!flags.why) throw new RunError('revert needs --why W');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const r = deliverablesView({ stateDir: state, project }).rows.find(x => x.id === id);
      if (!r) throw new RunError(`no deliverable ${id}`);
      if (!['merged', 'installed'].includes(r.state)) { out(`REFUSED: ${id} does not read merged (${r.state_word}): there is no merge to revert`); return 3; }
      const full = (makeGit()(loadDeliverables(state)[id].data.repo, ['rev-parse', '--verify', '--quiet', flags.commit + '^{commit}'], { allowFail: true }) || '').trim();
      if (!full) throw new RunError(`--commit ${flags.commit}: no such commit in ${r.repo}`);
      const e = record(state, { kind: 'deliverable', ev: 'revert', id, by, data: { how: 'ruling', commit: full, why: flags.why } }, { views: false });
      out(`${e.id} reverted on main (${full.slice(0, 9)})`);
      return 0;
    }
    if (sub === 'supersede') {   // META-GTP-MERGEQ piece 0: terminal; a cited sha must exist in the deliverable's repo
      if (!id) throw new RunError('supersede needs a DLV-n');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const it = loadDeliverables(state)[id];
      if (flags.by && !/^DLV-/.test(flags.by) && it && /^[0-9a-f]{7,40}$/.test(flags.by)) {
        const full = (makeGit()(it.data.repo, ['rev-parse', '--verify', '--quiet', flags.by + '^{commit}'], { allowFail: true }) || '').trim();
        if (!full) throw new RunError(`--by ${flags.by}: no such commit in ${it.data.repo}`);
      }
      const e = record(state, { kind: 'deliverable', ev: 'supersede', id, by, data: { by: flags.by, why: flags.why } }, { views: false });
      out(`${e.id} superseded by ${e.data.by}`);
      return 0;
    }
    if (sub === 'ask') {
      if (!id) throw new RunError('ask needs a DLV-n');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const r = askDeliverable(state, id, { project, by });
      if (r.refused) { out('REFUSED: ' + r.refused); return 3; }
      out(r.id);
      return 0;
    }
    if (sub === 'recheck') {   // DLV-MERGED-TRUTH + LANE-TRUTH: the tick's merge and lane steps now, in its order - latch every merge
      // (GitHub, git, rulings), withdraw the questions landed work made moot, then archive the lanes whose work shipped (lifecycle.mjs
      // tickLanes: parked / stopped + shipped at once, a done one once it aged out); the other homes' shipped lanes are listed, never written
      if (id) throw new RunError(`unexpected ${id}`);
      const dry = !!flags.dry, done = latchMerged(state, { project, gh: makeGh(), dry });
      for (const c of done) out(`${c.dlv} ${c.ev} - ${c.why}`);
      const qs = closeLandedQuestions(state, { project, dry });
      for (const c of qs) out(`${c.q} withdrawn - ${c.why}`);
      const ls = tickLanes(state, { project, dry });
      for (const x of ls) out(x.act === 'unarchive' ? `${x.id} reopened - ${x.why}` : x.refused ? `${x.id} (${x.rule}) not archived: ${x.refused}` : `${x.id} archived (${x.rule}${dry ? '' : `; worktree ${x.worktree}${x.at_risk ? ', at risk: ' + x.at_risk : ''}`}) - ${x.why}`);
      // another home's lane whose work is on main by what this machine holds reads so in its state (lanestate.mjs away: landed there, or its branch on main - the Old group)
      const away = lanesState(laneWorld(state)).filter(s => s.state === 'away' && s.group === 'old');
      for (const s of away) out(`L:${s.lane} (home ${s.home}: read-only here - for home ${s.home}) ${s.reason}`);
      out(`${dry ? 'DRY RUN - nothing written: ' : ''}${done.length} deliverable change(s), ${qs.length} question(s) withdrawn, ${ls.filter(x => !x.refused && x.act !== 'unarchive').length} lane(s) archived, ${ls.filter(x => x.act === 'unarchive').length} reopened${ls.some(x => x.refused) ? `, ${ls.filter(x => x.refused).length} refused` : ''}${away.length ? `; ${away.length} other-home lane(s) listed` : ''}`);
      return 0;
    }
    if (sub === 'resolve') {   // META-DLV-R2: a ready resolve brief, dispatched through the normal `norn run` path (--queue)
      if (!id) throw new RunError('resolve needs a DLV-n');
      const r = resolveDeliverable(state, id, { project, executor: flags.executor || 'claude' });
      if (r.refused) { out('REFUSED: ' + r.refused); return 3; }
      const argv = [...r.run, '--project', pf, '--state', state];
      out(`${id}: ${r.why}; brief ${r.brief}`);
      if (flags.dry) { out(`DRY RUN - nothing dispatched${r.create_worktree ? ` (the worktree ${r.worktree} is made at dispatch)` : ''}: norn ${argv.join(' ')}`); return 0; }
      if (r.create_worktree) createResolveWorktree(r.worktree, r.create_worktree);
      return main(argv, env, out, err);
    }
    throw new RunError(`unknown subcommand ${sub}`);
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, DLV_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- META-OOTB F-1: norn lane new <name> [--task "<text>"] (the lane + its worktree / branch; with a task the owner directive + brief) ----------
const LANE_USAGE = 'norn lane new <name> [--task "<what the lane should do>"] [--as owner|controller|checkin] --project <project.json>    (creates the LANE record, its worktree on branch norn/<name>; --task also records an owner directive and writes the lane\'s first brief)';
const LANE_HOLD_USAGE = 'norn lane claim <name> [--min 30] [--why W] | norn lane release <name> [--why W]    [--as controller|owner] (--project <project.json> | --state <dir>)    (META-CONTROLLER C4: a hold - check-ins skip the lane until it expires or is released; their writes on it exit 5)';
const LANE_FLAGS = { new: ['task', 'project', 'as'], claim: ['project', 'state', 'as', 'min', 'why', 'via'], release: ['project', 'state', 'as', 'why', 'via'] };
function laneCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {}, pos = [], allowed = LANE_FLAGS[sub] || LANE_FLAGS.new, usage = LANE_FLAGS[sub] && sub !== 'new' ? LANE_HOLD_USAGE : LANE_USAGE;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    if (!allowed.includes(a.slice(2)) || i + 1 >= rest.length) return fail(err, i + 1 >= rest.length && allowed.includes(a.slice(2)) ? `${a} needs a value` : `unknown flag ${a}`, usage);
    f[a.slice(2)] = rest[++i];
  }
  if (sub === 'claim' || sub === 'release') return laneHold(sub, pos, f, env, out, err);
  if (sub !== 'new' || pos.length !== 1) return fail(err, sub !== 'new' ? (sub ? `unknown lane subcommand ${sub}` : 'missing subcommand') : 'lane new needs one lane name', LANE_USAGE);
  const pf = f.project || env.META_PROJECT;
  if (!pf) return fail(err, 'no project: pass --project <project.json>', LANE_USAGE);
  try {
    const p = loadProject(pf), name = pos[0];
    const r = newLane(p, { name, task: f.task, by: f.as || 'owner' });
    out(`lane ${name}: worktree ${r.worktree} on branch ${r.branch} (${r.worktree_created ? (r.base ? `created from ${r.base}` : 'created on the existing branch') : 'exists, kept'})`);
    out(`record ${r.lane}: ${r.created ? 'created' : 'exists'}`);
    if (r.directive) out(`directive ${r.directive}: ${f.task.trim()}`);
    if (f.task !== undefined) out(`brief ${r.brief} (${r.brief_created ? 'written' : 'exists, kept'})`);
    out(`next: norn run --executor claude --lane ${name} --brief ${r.brief} --project ${p.file.replace(/\\/g, '/')}`);
    return 0;
  } catch (e) {
    if (e instanceof LaneError || e instanceof ConfigError || e instanceof RecordError) { err('error: ' + e.message); return e.code || 2; }
    throw e;
  }
}

// META-CONTROLLER C4 (SPEC sec. 2): norn lane claim / release - the hold as a record (the controller or the owner; never a check-in)
function laneHold(sub, pos, f, env, out, err) {
  if (pos.length !== 1) return fail(err, `lane ${sub} needs one lane name`, LANE_HOLD_USAGE);
  const min = f.min === undefined ? 30 : Number(f.min);
  if (!(Number.isFinite(min) && min > 0 && min <= 24 * 60)) return fail(err, '--min must be minutes, 1..1440', LANE_HOLD_USAGE);
  try {
    const { state } = where(f, env), by = f.as || env.META_ROLE || 'owner', id = laneId(pos[0], state);
    const data = { ...(f.why ? { why: f.why } : {}), ...(f.via ? { via: f.via } : {}) };
    if (sub === 'claim') data.until = new Date(Date.now() + min * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    record(state, { kind: 'lane', ev: sub, id, by, data });
    const h = holdOf(loadState(state).items[id]);
    out(sub === 'claim' ? `${id} held by ${holdWho(h)} until ${hhmm(h.until)} (${min} min): check-ins skip it` : `${id} released: the check-ins may act on it again`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, LANE_HOLD_USAGE);
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- OOTB F-5: norn / norn help / norn --help = this screen (grouped by job, the newcomer commands first); norn <cmd> --help = its usage ----------
// META-RENAME R1 (DIR-22): the commands a person types; the plumbing and the in-run trio are listed by `norn help --all` (they all still work)
const HELP = `Norn - a local controller for headless coding agents. Command: norn.

Start here:
  norn init <repo>                 setup when needed + project new + a drafted roadmap, rules, commands and first task to review
  norn setup                       find node, git, claude (codex, agy); write local/machine.json; put norn on PATH
  norn project new --root <repo>   register a repository as a project (its config lives outside this clone)
  norn doctor                      check the install and every registered project
  norn smoke                       end-to-end self-test in a temp clone (nothing real starts)
  norn dash                        the local dashboard (127.0.0.1)
  norn shot <url> --out <png>      a screenshot / dashboard walk in a private, signed-out headless browser

Every day:
  norn status                      write STATUS.md: runs, caps, usage
  norn runs                        list the runs of a project (review one: norn runs review RUN-n)
  norn tick                        one controller pass now (what the scheduler runs)
  norn run                         start a worker run in a lane worktree
  norn stop                        stop a run (a queued run is withdrawn)
  norn pause                       pause check-ins / hold the queue / pause everything; pause a run safely (it hands off)
  norn resume                      resume a paused hand-off (at the front), or --all: release the pause
  norn requeue                     re-queue a queued run with new conditions or priority (its dependants follow)
  norn rec                         questions, decisions, directives, lanes: the records
  norn digest                      what needs attention now (read-only)
  norn wait                        the controller's wake: block until a run, PR, main, question, the owner or mail moves
  norn notify                      send the owner a notice

Plan and land work:
  norn lane                        a new lane: its worktree / branch (--task: an owner directive + its first brief)
  norn crew                        the dwarves who take the worker runs: list, pin to a lane, retire, recall
  norn road                        the roadmap: themes, items, derived status, audit
  norn stuck                       stuck roadmap items: the flags, the approach-review brief, --replay
  norn collide                     lane collisions: what a run would meet now, and SloppaChoppa's pick (plan)
  norn proposal                    finished planner runs and their stages (the tick queues each in turn); rule one stage queue / later / drop
  norn asks                        post the rulings a lane's notes ask of the owner as Inbox questions (the run end does it by itself)
  norn adopt                       look at a repo and draft its setup: roadmap, rules, commands, caps, a first task
  norn plan                        what happens next, and when (up next, chains, landing, forecast)
  norn instructions                every file that steers the agents: load, ~tokens, cost today, hints, the measured standing context
                                   (turn 1 and start-up: turn 1 + the role's mandatory reads; called but dropped: what a profile drops that runs called)
                                   (suggest: ranked tightening candidates; confirm <file>#<anchor>: "still true"; apply <S-id>: the owner's tap)
  norn usage                        where the week's tokens went: per lane + stage, top 5 spenders (--sources: what fills the contexts, the files read most)
  norn tokens check                 the token counter's error per model against the runs' own counts; whether its weights hold
  norn guard                        the usage guard: live runs vs their peers, open alarms (watch / rule / sources)
  norn speed                        worker speed: tok/s, model / tools / tests / idle per ended run, by workers running (the cap's data)
  norn size                         the sessions of a lane stage: floor, first edit, peak against the marks they ran under, a verdict
  norn tests                        lean tests, measured: per-test time + coverage, mutant kill sets, the merge check, the wave gate
  norn code                         the code history (per tracked file lines, growth, churn, fan-in) and import-graph map: the Code page's data
  norn deliverables                follow finished work to main and to an install
  norn mergeq                      the merge queue of finished branches
  norn cv                          per-executor / model track record

Machine:
  norn project                     add / list / remove / new projects
  norn sched                       show / install / remove the OS scheduler
  norn remote                      reach the dashboard from your phone (Tailscale Serve): setup prints, --apply runs
  norn executors                   which executors are detected (--caps)
  norn models                      the models each harness offers this login, live (refresh: ask the CLIs now)
  norn context probe               what each launch switch takes off turn 1 on this Claude Code version (21 Haiku launches)
  norn ledger                      the git-backed ledger of the state
  norn version                     this Norn's version, HEAD sha and commit date (also: norn --version)

norn <command> --help shows its usage. norn help --all adds the in-run and plumbing commands. SETUP.md walks the first setup.`;
// `norn help --all`: the commands agents, hooks and the scheduler call (one line each)
const HELP_ALL = `
Inside a run:
  norn delegate                    hand a side question to a helper run
  norn ask                         ask a run (or a cold helper) a question
  norn mail                        messages between runs, the check-in and the controller
  norn done                        end your run: write its result (done | stopped | handoff + its hand-off text)

Plumbing:
  norn ready                       what can start now
  norn merge-brief                 write the brief of one staged merge
  norn merge-land                  open the PR of a tested merge's lane branch(es) to main (never pushes main)
  norn gen                         regenerate (or --check) the generated agent files
  norn billing                     how the Claude account is paid for: a plan (weekly limit) or API billing
  norn calib                       record a weekly usage reading
  norn harness                     install the Norn tools into an agent CLI
  norn mcp                         the stdio MCP server
  norn claim                       the multi-home work claims (list, allow a pair, release, take over a stale one)
  norn sync                        the multi-home sync (status, publish home/<id>, fetch the other homes' copies)
  norn migrate                     bring local/machine.json (or an old meta dir) to the current shape
  norn register follow             the rule register follows a rule sentence that moved to another file
  norn hook                        the Claude Code session hook
  norn scope                       the PreToolUse hook: what a run may touch
  norn eval                        replay check-ins against a copy of a state dir`;
function usageOf(c) {
  const u = { rec: ALL_USAGE, migrate: MIGRATE_USAGE, register: REGISTER_USAGE, ...SETUP_USAGE, ...RUN_USAGE, ...S5_USAGE, dash: DASH_USAGE, smoke: 'norn smoke [--keep] [--update-goldens]',
    calib: CALIB_USAGE, billing: BILLING_USAGE, notify: NOTIFY_USAGE, 'merge-brief': MERGE_USAGE, 'merge-land': LAND_USAGE, ...H1_USAGE, executors: EXECUTORS_USAGE, delegate: DELEGATE_USAGE, ask: ASK_USAGE,
    eval: EVAL_USAGE, deliverables: DLV_USAGE, ready: READY_USAGE, plan: PLAN_USAGE, instructions: INS_USAGE, audit: AUDIT_USAGE, mergeq: MQ_USAGE, crew: CREW_USAGE, road: ROAD_USAGE, stuck: STUCK_USAGE, collide: COLLIDE_USAGE, proposal: PROPOSAL_USAGE, asks: ASKS_USAGE, pause: PAUSE_USAGE, resume: RESUME_USAGE, adopt: ADOPT_USAGE, init: INIT_USAGE, cv: CV_USAGE, guard: GUARD_USAGE, size: SIZE_USAGE, models: MODELS_USAGE, usage: USAGE_USAGE, mail: MAIL_USAGE, wait: WAIT_USAGE, scope: SCOPE_USAGE,
    claim: CLAIM_USAGE, sync: SYNC_USAGE, done: DONE_USAGE, ledger: LEDGER_USAGE, remote: REMOTE_USAGE, lane: LANE_USAGE + '\n       ' + LANE_HOLD_USAGE, shot: SHOT_USAGE }[c];
  return u && 'usage: ' + u.replace(/^usage: /, '');
}
/**
 * OOTB-R2 N-16: a `norn` run inside a Norn-launched agent inherits META_RUN_ID / META_ROLE (and META_RUN_STATE / META_STATE: the state
 * that launched it). They speak for THAT state only: --project / --state naming another one drops them (the role must then be given
 * with --as; records.mjs leaves the run unstamped there).
 */
function scopedEnv(argv, env) {
  if (!env.META_RUN_ID && !env.META_ROLE) return env;
  if (!(env.META_RUN_STATE || env.META_STATE)) return env;
  const at = f => { const i = argv.indexOf(f); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined; };
  let target = at('--state');
  if (!target && at('--project')) { try { target = loadProject(pickProject({ project: at('--project') }, env)).state; } catch { return env; } }
  if (!target || launchedHere(target, env)) return env;
  const { META_RUN_ID: _r, META_ROLE: _o, ...rest } = env;
  return rest;
}
export function main(argv, env = process.env, out = s => process.stdout.write(s + '\n'), err = s => process.stderr.write(s + '\n')) {
  let cmd = null;
  env = scopedEnv(argv, env);
  if (!argv.length || ['help', '--help', '-h'].includes(argv[0])) {
    if (argv[1] === '--all') { out(HELP + '\n' + HELP_ALL); return 0; }
    if (argv[0] === 'help' && argv[1]) { const u = usageOf(argv[1]); if (u) { out(u); return 0; } err(`error: unknown command ${argv[1]} - see norn help`); return 2; }
    out(HELP); return 0;
  }
  if (usageOf(argv[0]) && (argv.includes('--help') || argv[1] === '-h')) { out(usageOf(argv[0])); return 0; }
  if (argv[0] === 'version' || argv[0] === '--version') { out(versionLine()); return 0; }   // norn-version S1: engine/VERSION + HEAD (lib/version.mjs)
  if (argv[0] === 'deliverables') return deliverablesCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'mcp') return mcpCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'lane') return laneCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'harness') return harnessCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'executors') return executorsCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'delegate') return delegateCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'ask') return askCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'eval') {   // META-GT3: async (replays); refuses the live state dirs under <meta root>/state
    const sd = path.join(metaRoot(env), 'state');
    const live = fs.existsSync(sd) ? fs.readdirSync(sd).map(x => path.join(sd, x)) : [];
    return evalCmd(argv.slice(1), { out, err, liveStates: [...live, ...(env.META_STATE ? [env.META_STATE] : [])] });
  }
  if (['run', 'stop', 'requeue', 'hook'].includes(argv[0])) return runCmd(argv, env, out, err);
  if (['status', 'fill', 'tick', 'runs', 'sched', 'digest', 'overlap', 'branches'].includes(argv[0])) return s5Cmd(argv, env, out, err);
  if (argv[0] === 'migrate') return migrateCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'register') return registerCmd(argv.slice(1), env, out, err);
  if (['setup', 'doctor', 'project', 'gen'].includes(argv[0])) return setupCmd(argv, env, out, err);
  if (argv[0] === 'dash') return dashCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'remote') return remoteCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'shot') return shotCmd(argv.slice(1), out, err);
  if (argv[0] === 'smoke') return smokeCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'calib') return calibCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'billing') return billingCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'notify') return notifyCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'merge-brief') return mergeBriefCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'merge-land') return mergeLandCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'ledger') return ledgerCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'claim') return claimCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'sync') return syncCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'crew') return crewCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'road') return roadCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'stuck') return stuckCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'collide') return collideCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'proposal') return proposalCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'asks') return asksCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'pause') return pauseCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'resume') return pauseCmd(argv.slice(1), env, out, err, { resume: true });
  if (argv[0] === 'adopt') return adoptCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'init') return initCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'ready') return readyCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'plan') return planCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'instructions') return instructionsCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'audit') return auditCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'fix') return fixCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'done') return doneCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'critique') return critiqueCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'mergeq') return mergeqCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'mail') return mailCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'wait') return waitCmdCli(argv.slice(1), env, out, err);
  if (argv[0] === 'scope') return scopeCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'cv') return cvCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'guard') return guardCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'size') return sizeCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'models') return modelsCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'context') return contextCmd(argv.slice(1), env, out, err);
  // slop and tests call back into where(): its ConfigError (a bad --project) is exit 2 and one error line here, never a stack trace
  const configExit = e => { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; };
  const delegate = run => { try { const c = run(); return c instanceof Promise ? c.catch(configExit) : c; } catch (e) { return configExit(e); } };
  if (argv[0] === 'slop') return delegate(() => slopCmd(argv.slice(1), { env, out, err, where: f => (f.project || f.state || env.META_STATE || env.META_PROJECT ? where(f, env) : null) }));
  if (argv[0] === 'tests') return delegate(() => testsCmd(argv.slice(1), { out, err, env, where: f => runWhere(f, env) ?? where(f, env) }));
  if (argv[0] === 'code') return delegate(() => codeCmd(argv.slice(1), { out, err, where: f => where(f, env) }));
  if (argv[0] === 'usage') return usageCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'tokens') return tokensCmd(argv.slice(1), env, out, err);
  if (argv[0] === 'speed') return speedCmd(argv.slice(1), env, out, err);
  try {
    if (argv[0] !== 'rec') { err(`error: unknown command ${argv[0]} - see norn help`); return 2; }
    let rest = argv.slice(1);
    if (rest[0] === 'add') { cmd = 'add ' + (rest[1] || ''); rest = rest.slice(2); } else { cmd = rest[0]; rest = rest.slice(1); }
    if (!cmd || !FLAGS[cmd]) { const c = cmd; cmd = null; throw new Usage(c ? `unknown subcommand ${c}` : 'missing subcommand', null); }
    const { flags, pos } = parse(cmd, rest);
    // --project / META_PROJECT (unless --state) = the project's state + its project.json views: one copy (S9)
    const pf = pickProject(flags, env);   // a path or a registered name; none = the only registered project (OOTB F-7)
    const project = pf ? loadProject(pf) : null;
    // --project + --state: --state wins, as where() (run / stop / delegate / deliverables; META-GTP-CI-LINUX FINDING L3); the
    // project.json views belong to the project's own state, so another state writes its own <state>/views
    const state = flags.state || (project ? project.state : env.META_STATE);
    const vpaths = project && path.resolve(state) === path.resolve(project.state) ? project.views || {} : {};
    if (!state) throw new Usage(`no state dir: pass --state <dir> / --project <name | project.json>${noProjectHint(env)} or set META_STATE / META_PROJECT`, cmd);
    const st = () => loadState(state);

    if (cmd === 'list') {
      if (pos.length) throw new Usage(`unexpected ${pos[0]}`, cmd);
      const kind = flags.kind && kindNamed(flags.kind);
      if (kind && !KINDS[kind]) throw new Usage(`--kind must be Q|DEC|DIR|L|RUN`, cmd);
      // answer-pending: a question's words on this home; inbox-thread S4: owner_wrote = its owner messages no reply has followed, marked
      // with the controller's to-do words (mcp.mjs OWNER_WROTE) - never "waiting", which names an answer waiting for its home
      const v = st(), shown = i => (i.kind === 'question' ? { shown: qShown(v, i), owner_wrote: unanswered(i).length } : {});
      const items = Object.values(v.items).filter(i => (!kind || i.kind === kind) && (!flags.lane || i.data.lane === flags.lane || i.id === laneId(flags.lane, state)) && (!flags.open || isOpen(i))).sort(order);
      if (flags.json) out(JSON.stringify(items.map(({ history, ...i }) => ({ ...i, ...shown({ ...i, history }) })), null, 1));
      else for (const i of items) { const s = shown(i); out(`${i.id}\t${s.shown?.short ?? i.state}${s.owner_wrote ? ` - ${OWNER_WROTE}` : ''}${i.review ? ' reviewed' : ''}\t${i.data.lane ?? ''}\t${title(i)}`.replace(/\t/g, '  ')); }
      return 0;
    }
    if (cmd === 'show') {
      if (pos.length !== 1) throw new Usage('show needs one ID', cmd);
      const v = st(), it = v.items[pos[0]];
      if (!it) throw new RecordError(`${pos[0]} does not exist`, 2);   // a refusal by existence: no usage (S1b)
      const sh = it.kind === 'question' ? qShown(v, it) : null;   // answer-pending: answered here and waiting for its home, or refused there
      if (flags.json) out(JSON.stringify(sh ? { ...it, shown: sh } : it, null, 1));
      else {
        out(`${it.id} ${it.kind} ${it.state}: ${flags.full ? title(it) : shortData(String(title(it)))}`);
        if (sh && sh.key !== it.state) out(`  ${sh.long}${sh.seq ? ` (seq ${sh.seq} here)` : ''}`);
        for (const h of it.history) out(`  #${h.seq} ${h.ts} ${h.ev} by ${h.by}${h.run ? ' (' + h.run + ')' : ''} ${JSON.stringify(flags.full ? h.data : shortData(h.data))}`);
      }
      return 0;
    }
    if (cmd === 'views') {
      const v = writeViews(state, loadState(state), vpaths, { role: 'norn rec views' }), qv = writeQueueView(state, vpaths, { ready: readiness(state), role: 'norn rec views' });
      for (const k of ['written', 'unchanged', 'refused']) v[k].push(...qv[k]);
      // META-GTP-CV piece 2: CV.md with the other views (the CV of this state; a hand edit refused like every view): views.cv, else beside
      // the project.json views (one copy, S9), else <state>/views
      const vp0 = Object.values(vpaths)[0], cvFile = vpaths.cv || (vp0 ? path.join(path.dirname(vp0), 'CV.md') : null);
      const cvv = writeCvView(state, renderCv(cvOf([{ project, state }], { m: machineOf({}, env), env })), cvFile);
      for (const k of ['written', 'unchanged', 'refused']) v[k].push(...cvv[k]);
      warnViews(v, err);
      return v.refused.length ? 1 : 0;
    }

    const by = flags.as || env.META_ROLE;
    if (!by) throw new Usage('no role: pass --as <role> or set META_ROLE', cmd);
    if (cmd === 'answer' && flags.each !== undefined) return answerEach(state, flags, pos, by, vpaths, out, err);
    let ev;
    if (cmd.startsWith('add ')) {
      if (pos.length) throw new Usage(`unexpected ${pos[0]}`, cmd);
      const kind = cmd.slice(4);
      ev = { kind, ev: 'create', by, data: addData(kind, flags, cmd, by) };
    } else {
      if (pos.length !== 1) throw new Usage(`${cmd} needs one ID`, cmd);
      const kind = kindOfId(pos[0]);
      if (!kind) throw new Usage(`${pos[0]} is not a record id (Q-n, DEC-n, DIR-n, L:name)`, cmd);
      ev = { kind, ev: cmd === 'not-an-answer' ? 'notanswer' : cmd, id: pos[0], by, data: eventData(cmd, flags, by) };
    }
    if (cmd === 'seen') {   // inbox-thread S3: the newest waiting message unless --seq; the lease from this project's policy.inbox.seen_min
      const q = st().items[ev.id], w = q?.kind === 'question' ? unanswered(q) : [];
      if (q && !w.length && ev.data.seq === undefined) throw new RecordError(`${ev.id} is ${q.state}: no owner message waits for a reply in its thread`, 2);
      ev.data = { seq: ev.data.seq ?? w.at(-1)?.seq, until: isoSec(new Date(Date.now() + Number(project?.policy?.inbox?.seen_min ?? SEEN_MIN) * 60000)) };
    }
    if (flags.item) {   // META-ROADMAP S3: --item RM-n (add lane only) - checked before the lane exists
      try { openItem(state, flags.item); } catch (x) { throw new RecordError(x.message, 2); }   // existence / state, role: refusals (S1b)
      if (!KINDS.item.events.link.roles.includes(by)) throw new RecordError(`role ${by} may not link roadmap items`, 2);
    }
    if (cmd === 'add directive') {   // gap #5: a restatement of an active directive is refused (exit 3) unless --new; --new keeps the pair out of the digest
      const dup = dupOf(st().items, ev.data.text ?? '');
      if (dup && !flags.new) { err('error: ' + dupMessage(dup)); return 3; }
      if (dup) ev.data.distinct_from = [dup.id];
    }
    if (cmd === 'add question' && !flags.new) {   // DIR-b-38: a question the lane already holds open from the same file + section (origin, or a file#section source)
      const src = sourceOf(ev.data), open = openFromSource(st().items, ev.data.lane, src);
      if (open.length) { err(`error: ${open.map(q => `${q.id} (${q.data.title})`).join(', ')} open from ${src.file}#${src.section}: it restates an open question: supersede that one, or --new`); return 3; }
    }
    let views = { refused: [] };
    const e = record(state, ev, { views: vpaths, onViews: v => { views = v; } });
    if (flags.item) linkItem(state, flags.item, 'lane:' + ev.data.name, by, err);
    if (ev.kind === 'waiver') publishWaiver(state, project, e.id, err);
    out(cmd.startsWith('add ') ? e.id : `${e.id} ${(ev.kind === 'waiver' ? loadShared(state, 'waiver') : loadState(state)).items[e.id].state}`);   // a waiver is a shared kind, not in loadState
    if (cmd === 'add decision' && ev.data.answers && ev.data.owner_words) out(`${ev.data.answers} ${loadState(state).items[ev.data.answers]?.state}`);   // META-Q-RECONCILE R1
    warnViews(views, err);
    if (cmd === 'add decision' || cmd === 'add directive') { const w = pathsWarning(e.id, ev.data, project?.root ? projectHome(project) : process.cwd()); if (w) err(w); }   // RM-a-58: names files, states none
    return 0;
  } catch (e) {
    if (e instanceof Usage || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, cmd && USAGE[cmd] || ALL_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    if (e.code === 'ENOENT') return fail(err, e.message, cmd && USAGE[cmd] || ALL_USAGE);
    throw e;
  }
}

// ---------- META-GTP-DAG piece 3: norn ready - every queued run, ready | blocked + its unmet terms (the fill's own walk, dry; read-only) ----------
const READY_USAGE = 'norn ready [--json] [--project F | --state D] [--locks D]';
// ---------- META-GTP-MERGEQ: norn mergeq - the merge queue (MR score order; code only, no LLM) ----------
const MQ_USAGE = 'norn mergeq [--json] [--update | --run | --batching on|off --why W] [--project <name | project.json>] [--state D] [--locks D]    (DONE-not-merged deliverables in Gas Town MR-score order: score, priority, gate kind door | batch | stage, merge rehearsal, behind, target; --update merges main into every idle branch behind it and pushes - never a force-push; --run = --update + one batch where merge.gate.fast: build mq/batch-<n>, gate, retry once, bisect, the MERGE brief / fix ask; else the mechanical landing: merge the top clean pushed row in a merge worktree, run the quick check (syntax + its changed test files), open its PR - a conflict, red check or slop block queues its MERGE run; --batching = the kill switch)';
function mergeqCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (['--json', '--update', '--run'].includes(a)) { flags[a.slice(2)] = true; continue; }
      if (!['--project', '--state', '--locks', '--batching', '--why'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const pf = namedProject(flags, env);
    if (!pf) throw new RunError('no project: pass --project <name | project.json> or set META_PROJECT');
    const project = loadProject(pf);
    const state = flags.state || project.state;
    if (flags.batching) {   // the kill switch (piece 3): off with a why; on resets the unpinned count
      if (!['on', 'off'].includes(flags.batching)) throw new RunError('--batching takes on | off');
      if (flags.batching === 'off' && !flags.why) throw new RunError('--batching off needs --why');
      const m = setBatching(state, flags.batching === 'on', flags.why);
      out(`batching ${m.batching.off ? 'OFF: ' + m.batching.why : 'on'}`);
      return 0;
    }
    if (flags.run) {   // piece 3: one merge-queue pass (async: the gate runs)
      // MERGE-FIRST (3): a landing's fallback MERGE (norn run --queue) and its notice go through this CLI, in a child (as the tick's routine stage)
      const cli = args => { const c = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { encoding: 'utf8', timeout: 60000, windowsHide: true, env: { ...process.env, ...env } }); return { code: c.status ?? 1, out: `${c.stdout || ''}${c.stderr || ''}`.trim() }; };
      return mergeqRun({ stateDir: state, project, locksDir: flags.locks, cli }).then(r => {
        if (flags.json) { out(JSON.stringify(r, null, 1)); return 0; }
        for (const u of r.updates) if (u.action !== 'skip') out(`${u.id} ${u.branch} update ${u.action}: ${u.why}`);
        for (const id of r.land?.landed || []) out(`LANDED ${id}`);
        for (const f of r.land?.fallback || []) out(`${f.stage} ${f.id} (${f.kind}): ${f.queued || 'not queued'}`);
        out(`mergeq: ${r.why}`);
        if (r.batch?.dispatch && r.batch.status === 'green') out(`MERGE: norn ${r.batch.dispatch.join(' ')}`);
        if (r.fix) out(`FIX ${r.fix.id}: norn ${r.fix.run.join(' ')}`);
        // a green batch / fix ask is a check-in fact (mqProbe): tick now, as a run exit does (META_NO_TICK: none)
        if (!env.META_NO_TICK && ((r.batch?.status === 'green' && r.batch.done_at) || r.fix)) {
          const c = spawn(process.execPath, [fileURLToPath(import.meta.url), 'tick', '--reason', 'mergeq', '--project', project.file, '--state', state], { detached: true, stdio: 'ignore', windowsHide: true });
          c.unref();
          out('tick: started (the check-in sees the batch / fix ask)');
        }
        return 0;
      });
    }
    if (flags.update) {   // piece 2: auto-update (code only)
      const res = updatePass({ stateDir: state, project, locksDir: flags.locks });
      if (flags.json) { out(JSON.stringify({ update: res }, null, 1)); return 0; }
      for (const r of res) out(`${r.id} ${r.branch} update ${r.action}: ${r.why}`);
      if (!res.length) out('merge queue empty');
      return 0;
    }
    const q = mergeQueue({ stateDir: state, project });
    const s = mqSummary(state);
    if (flags.json) { out(JSON.stringify({ rows: q.rows, held: q.held, gate: q.cfg.gate, batch_max: q.cfg.batch_max, mq: s.mq, batch: s.batch }, null, 1)); return 0; }
    if (q.cfg.gate?.fast) for (const l of s.lines) out(l);
    for (const r of q.rows) out(formatMq(r));
    if (!q.rows.length) out('merge queue empty');
    for (const h of q.held) out(`HELD ${h.id} ${h.branch}: ${h.why}`);   // META-CATCH S2: a look item's row waits for its picture proof
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, MQ_USAGE);
    throw e;
  }
}

function readyCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--project', '--state', '--locks'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { state } = where(flags, env);
    const rows = readiness(state);
    if (flags.json) { out(JSON.stringify(rows, null, 1)); return 0; }
    for (const r of rows) out(`${r.id}  lane ${r.lane ?? '-'}${r.stage ? ' ' + r.stage : ''}  ${r.priority ?? '-'}  ${readyWords(r)}`);
    if (!rows.length) out('no queued run');
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, READY_USAGE);
    throw e;
  }
}

// ---------- META-PLAN R1: norn plan - up next, chains, landing next, forecast (engine/lib/plan.mjs; read-only) ----------
const PLAN_USAGE = 'norn plan [--json] [--project F | --state D] [--budget F]';
function planCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--project', '--state', '--budget'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { project, state } = where(flags, env);
    const bf = flags.budget || path.join(metaRoot(env), 'local', 'budget.json');
    const budget = fs.existsSync(bf) ? readJsonFile(bf) : {};
    const p = loadPlan({ state, project, budget });
    out(flags.json ? JSON.stringify(p, null, 1) : formatPlan(p));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, PLAN_USAGE);
    throw e;
  }
}

// ---------- META-INSTRUCTIONS R1: norn instructions - every file that steers the agents, its load, ~tokens, cost today, hints ----------
const INS_USAGE = 'norn instructions [--json] | suggest [--json] | confirm <file>#<anchor | L<line>> [--why "..."] [--as role] | apply <S-id> [--dry-run] [--as role]'
  + '    [--project F | --state D] [--machine F]    (the list and suggest are read-only; confirm writes a record, never the file; apply = the owner\'s tap)'
  + '    (the list shows turn 1 beside start-up = turn 1 + the mandatory reads; suggest lists dropped-but-used rows first: a profile drops what runs called)';
function instructionsCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json' || a === '--dry-run') { flags[a.slice(2)] = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--why', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const [verb, arg, extra] = pos;
    if (verb && !['suggest', 'confirm', 'apply'].includes(verb)) throw new RunError(`unexpected ${verb}`);
    if (extra || (verb === 'suggest' && arg) || ((verb === 'confirm' || verb === 'apply') && !arg)) throw new RunError(verb === 'suggest' || extra ? `unexpected ${extra || arg}` : `norn instructions ${verb} needs ${verb === 'confirm' ? '<file>#<anchor>' : '<S-id>'}`);
    const { project, state } = where(flags, env);
    if (!project) throw new RunError('norn instructions needs --project (the files come from project.json)');
    const role = flags.as || env.META_ROLE || 'owner';
    if (verb === 'confirm') {
      const at = arg.lastIndexOf('#');
      if (at < 1) throw new RunError('confirm needs <file>#<anchor> (p<8 hex>, or L<line>)');
      const file = path.resolve(arg.slice(0, at)), anchor = arg.slice(at + 1), text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      if (text == null) throw new RunError(`${file} does not exist`);
      const ps = paragraphs(text, null), ln = anchor.match(/^L(\d+)$/)?.[1];
      const p = ln ? ps.find(x => x.line <= Number(ln) && Number(ln) <= x.end) : ps.find(x => x.anchor === anchor);
      if (!p) throw new RunError(`no paragraph ${anchor} in ${file}`);
      const ev = record(state, { kind: 'confirm', ev: 'create', by: role, data: { file: file.replace(/\\/g, '/'), anchor: p.anchor, line: p.line, head: p.head, ...(flags.why ? { why: flags.why } : {}) } });
      out(`${ev.id} confirmed ${file.replace(/\\/g, '/')}#${p.anchor} (line ${p.line}): "${p.head.slice(0, 60)}" - its age restarts today`);
      return 0;
    }
    const mf = flags.machine || path.join(metaRoot(env), 'local', 'machine.json');
    const machine = fs.existsSync(mf) ? loadMachine(mf, { meta: metaRoot(env) }) : null;
    const v = instructionsView({ ...project, state }, { machine, home: machine?.home || (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir() });
    if (verb === 'apply') {
      let r;
      try { r = applySuggestion(v, arg, { role, dryRun: !!flags['dry-run'] }); } catch (e) { throw new RunError(e.message); }
      out(`${r.applied ? 'applied' : 'dry run'}: ${r.id} - ${r.removed} line(s) removed from ${r.path}`);
      return 0;
    }
    if (verb === 'suggest') { out(flags.json ? JSON.stringify({ project: v.project, day: v.day, measured: v.measured, stale_days: v.stale_days, suggest: v.suggest }, null, 1) : formatSuggest(v)); return 0; }
    out(flags.json ? JSON.stringify(v, null, 1) : formatInstructions(v));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError) return fail(err, e.message, shapeUsage(e, INS_USAGE));
    throw e;
  }
}

// ---------- META-DOD 3: norn critique --run RUN-n (the plan review; the supervisor calls it when a planning run ends DONE) ----------
const CRITIQUE_USAGE = 'norn critique --run RUN-n --project <name | project.json> [--state D] [--locks D] [--machine F] [--budget F] [--no-tick]    (queues ONE read-only review of the plan run\'s NOTES on the policy review executor, per policy.dod.critique)';
function critiqueCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--no-tick') { flags['no-tick'] = true; continue; }
      if (!['--run', '--project', '--state', '--locks', '--machine', '--budget'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (!flags.run) throw new RunError('--run RUN-n is required (the plan run)');
    const w = where(flags, env), { project, state } = w;
    if (!project) throw new RunError('norn critique needs --project (the policy and the review executor come from project.json)');
    const items = loadState(state).items, it = items[flags.run], skip = critiqueSkip(it, items, project.policy);
    if (skip) { out(`SKIPPED ${flags.run}: ${skip}`); return 0; }
    const plan = String(it.data.notes).replace(/\\/g, '/'), files = critiqueFiles(plan), pick = classExecutor(project, 'review');
    fs.writeFileSync(files.brief, critiquePrompt({ plan, brief: it.data.brief, filter: project.policy?.dod?.critique_filter, findings: files.findings }));
    const o = runSpec({ executor: pick.executor, agent: pick.agent, model: pick.model, effort: pick.effort, class: 'review', lane: it.data.lane, stage: 'REVIEW',
      brief: files.brief, worktree: it.data.worktree, notes: files.findings, machine: flags.machine, budget: flags.budget, 'no-tick': flags['no-tick'], as: 'launcher' }, env, w);
    const r = startRun({ ...o, readonly: true, critique: { of: it.id, plan }, queue: true });
    out(`${r.queued ? 'QUEUED' : 'STARTED'} ${r.run} review of ${it.id} (${plan}): ${o.executor}${o.agent ? ' ' + o.agent : ''} ${o.model ?? '-'} ${o.effort ?? '-'}, read-only; findings -> ${files.findings}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError || e instanceof RunRefused) return fail(err, e.message, shapeUsage(e, CRITIQUE_USAGE));
    throw e;
  }
}

// ---------- META-TEND P5: norn audit start | list (the vendor prompt audit as a read-only run of kind audit) ----------
const AUDIT_USAGE = 'norn audit start [--queue] | list [--json]    --project <name | project.json> [--state D] [--machine F] [--budget F]    (start = a read-only claude run of `/doctor prompt-audit <the project steering files>`; its report + diff become hunk cards; nothing is edited)';
function auditCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json' || a === '--queue') { flags[a.slice(2)] = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--budget', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const [verb, extra] = pos;
    if (!['start', 'list'].includes(verb) || extra) throw new RunError(verb ? `unexpected ${extra || verb}` : 'start or list');
    const w = where(flags, env), { project, state } = w;
    if (!project) throw new RunError('norn audit needs --project (the steering files come from project.json)');
    const mf = flags.machine || path.join(metaRoot(env), 'local', 'machine.json');
    const machine = fs.existsSync(mf) ? loadMachine(mf, { meta: metaRoot(env) }) : null;
    const p = { ...project, state }, home = machine?.home || (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
    const rows = discover(p, { home, machine });
    if (verb === 'list') {
      const items = loadState(state).items, v = auditsView(p, items, { rows, cards: openCards(state, items), machine });
      if (flags.json) { out(JSON.stringify(v, null, 1)); return 0; }
      out(`${v.rule.mode}: ${v.rule.why}`);
      for (const t of v.triggers) out(`trigger ${t.key}: ${t.why}`);
      for (const a of v.runs) out(`${a.id} ${a.created.slice(0, 16)} ${a.state}${a.outcome ? ' ' + a.outcome : ''}: ${a.accepted + a.declined + a.open} hunks (${a.accepted} accepted, ${a.declined} declined, ${a.open} open)`);
      if (!v.runs.length) out('no audit has run yet: ' + v.command);
      return 0;
    }
    const scope = auditScope(rows, p);
    if (!scope.length) throw new RunError(`${project.name}: no steering files in scope (the repo, the project folder, the memory)`);
    fs.mkdirSync(auditsDir(state), { recursive: true });
    const notes = path.join(auditsDir(state), `audit-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')}.md`);
    const brief = notes.replace(/\.md$/, '.brief.md');   // the record of what ran (the model gets the prompt itself, never this file)
    fs.writeFileSync(brief, `# Audit of ${project.name} (read-only, the vendor prompt audit)\n\nprompt: ${auditPrompt(scope)}\n\nscope (${scope.length} files):\n${scope.map(f => `- ${f}`).join('\n')}\n`);
    const o = runSpec({ executor: 'claude', lane: 'audit', stage: 'audit', brief, worktree: project.root, notes, model: AUDIT_MODEL, effort: AUDIT_EFFORT, machine: flags.machine, budget: flags.budget, as: flags.as }, env, w);
    const r = startRun({ ...o, kind: 'audit', readonly: true, promptText: auditPrompt(scope), ...(flags.queue ? { queue: true } : {}) });
    writeStamp(state, { ...auditStamp(p, rows, { machine, run: r.run }), scope });
    out(`${r.queued ? 'QUEUED' : 'STARTED'} ${r.run} audit of ${project.name}: ${scope.length} steering files, read-only, ${AUDIT_MODEL} ${AUDIT_EFFORT}; report -> ${notes.replace(/\\/g, '/')}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError || e instanceof RunRefused) return fail(err, e.message, shapeUsage(e, AUDIT_USAGE));
    throw e;
  }
}


// ---------- META-UX-BUILD S7: norn fix start DIR-n (the fixer run of a Fix all directive; the tick starts it by code) ----------
const FIX_USAGE = 'norn fix start DIR-n [--queue] [--json] [--project F | --state D] [--machine F] [--budget F] [--as role]   (the tick runs it for every active Fix all directive: a check-in never reads the ids)';
function fixCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json' || a === '--queue') { flags[a.slice(2)] = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--budget', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const [verb, id, extra] = pos;
    if (verb !== 'start' || !id || extra) throw new RunError('start DIR-n');
    const w = where(flags, env), { project, state } = w;
    if (!project) throw new RunError('norn fix needs --project (the files the findings name are in its repo)');
    const items = loadState(state).items, d = items[id];
    if (!d || d.kind !== 'directive' || !d.data?.fixall) throw new RunError(`${id} is not a Fix all directive`);
    const batch = fixBatch(withDefaults({ policy: project.policy }).policy), pick = classExecutor(project, 'docs');   // the project policy (Settings): the docs route the dash names
    const plan = fixPlan(d, items, { batch, readBrief: readRunBrief });
    if (!plan.next) { out(`${id}: nothing to start (${plan.live ? `fixer run ${plan.live} is ${items[plan.live]?.state}` : d.state !== 'active' ? `the directive is ${d.state}` : plan.left.length ? `${plan.left.length} left: the tap approved ${plan.approved} run(s), all ran` : 'every finding taken'})`); return 0; }
    const ff = findingsFile(state, id);
    if (!fs.existsSync(ff)) throw new RunError(`${id}: no findings file yet (${ff.replace(/\\/g, '/')}): the dashboard writes it when it draws the guard view`);
    const kept = new Map(storedFindings(readJsonFile(ff).rows, path.basename(ff)).map(r => [r.id, r])), rows = plan.next.map(x => kept.get(x)).filter(Boolean);
    if (!rows.length) throw new RunError(`${id}: none of the next batch's ids is in ${path.basename(ff)}`);
    const dec = items[d.data.fixall], stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
    const notes = path.join(fixerDir(state), `${id}-${stamp}.md`), brief = notes.replace(/\.md$/, '.brief.md');
    const text = fixerBrief({ project: project.name, dir: id, dec: dec?.id ?? d.data.fixall, rows, picks: dec?.data?.picks || [], root: project.root });
    // another directive's fixer holds the lane: refuse before the brief is written (a refused start left an orphan brief per tick)
    const hold = duplicateOf({ state, lane: FIX_LANE, stage: 'fixer', kind: 'audit' });
    if (hold) throw new RunRefused(`${id}: fixer ${hold.id} is ${hold.state} (one fixer run at a time): this one starts after it`, 3);
    fs.mkdirSync(fixerDir(state), { recursive: true });
    fs.writeFileSync(brief, text);
    fs.writeFileSync(sigsFile(brief), JSON.stringify(fixerSigs(rows)));   // each finding's fingerprint as briefed: a decline holds while it matches (fixDeclines)
    const o = runSpec({ executor: pick.executor, agent: pick.agent, model: pick.model, effort: pick.effort, lane: FIX_LANE, stage: 'fixer', class: 'docs', brief, worktree: project.root, notes, machine: flags.machine, budget: flags.budget, as: flags.as }, env, w);
    const r = startRun({ ...o, kind: 'audit', readonly: true, promptText: fixerPrompt(brief), ...(flags.queue ? { queue: true } : {}) });
    const msg = { run: r.run, queued: !!r.queued, directive: id, batch: rows.length, left: plan.left.length - rows.length, brief: brief.replace(/\\/g, '/') };
    out(flags.json ? JSON.stringify(msg) : `${r.queued ? 'QUEUED' : 'STARTED'} ${r.run} fixer of ${id}: ${rows.length} finding(s), read-only, docs class (${[o.executor, o.agent, o.model, o.effort].filter(Boolean).join(' ')}); ${msg.left} left after it; answer -> ${notes.replace(/\\/g, '/')}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError || e instanceof RunRefused) return fail(err, e.message, shapeUsage(e, FIX_USAGE));
    throw e;
  }
}
// ---------- gap #3: norn done (a run's own result: the ONLY source of its outcome; NOTES are its free-form log) ----------
const DONE_USAGE = 'norn done [--outcome done|stopped|handoff] [--why "<why>" (stopped: required)] [--handoff-file F | --handoff "<text>" (handoff: required)] [--summary "<one line>"] [--look <image> (done: the picture proof of a look item)] [--run RUN-n --state D (default: $META_RUN_ID, $META_RUN_STATE)]'
  + '   (inside a run, as its last step: writes $META_RESULT_DIR = <state>/results/RUN-n/ (result.json, HANDOFF.md); a run that never runs it ends no-result)';
const fwdSlash = p => String(p).replace(/\\/g, '/');
// oh-handoff S8 (Q-b-44): a landing run never hands off - the merge queue or the check-in queues a fresh landing run instead
function refuseLandingHandoff(run, specFile, outcome) {
  if (outcome !== 'handoff') return;
  let stage = null;
  try { stage = readJsonFile(specFile).stage; } catch { /* no stage: a work run */ }
  if (isLandingStage(stage)) throw new RunError(`${run} is a landing run (stage ${stage}): it never hands off - finish the landing, or abort the merge and end stopped (--outcome stopped --why "<why>")`);
}
async function doneCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!['--outcome', '--why', '--summary', '--handoff', '--handoff-file', '--look', '--run', '--state'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    // a run speaks for itself: inside a run (META_RUN_ID) --run may only repeat its own id
    if (flags.run && env.META_RUN_ID && flags.run !== env.META_RUN_ID) throw new RunError(`--run ${flags.run}: a run ends itself only (META_RUN_ID=${env.META_RUN_ID})`);
    const run = flags.run || env.META_RUN_ID, state = flags.state || env.META_RUN_STATE;
    if (!run) throw new RunError('no run: give --run RUN-n (inside a run, $META_RUN_ID names it)');
    if (!state) throw new RunError('no state: give --state D (inside a run, $META_RUN_STATE names it)');
    const specFile = path.join(state, 'runs', `${run}.spec.json`);
    if (!fs.existsSync(specFile)) throw new RunError(`${run} is not a run of ${fwdSlash(state)} (no runs/${run}.spec.json)`);
    refuseLandingHandoff(run, specFile, flags.outcome);
    if (flags.handoff !== undefined && flags['handoff-file'] !== undefined) throw new RunError('--handoff and --handoff-file: give one');
    let handoff = flags.handoff;
    if (flags['handoff-file'] !== undefined) { try { handoff = fs.readFileSync(flags['handoff-file'], 'utf8'); } catch (e) { throw new RunError(`--handoff-file ${flags['handoff-file']}: ${e.code || e.message}`); } }
    const spec = readJsonFile(specFile), stated = { brief: fileText(spec.brief), notes: fileText(spec.notes) };
    if ((flags.outcome ?? 'done') === 'done' && doneChecklist(spec, stated, run, out)) return 5;
    // SloppaChoppa 2 S2: a DONE is checked in the worker's own session (a fix costs it a few turns; a resume round costs a new process);
    // open BLOCK findings refuse it: the list, no result, exit 4. stopped and handoff are never refused (the run end checks them).
    if ((flags.outcome ?? 'done') === 'done' && await doneSlop(state, run, out, err)) return 4;
    // the supervisor's directory when it is this run's (META_RESULT_DIR), else the state's
    const dir = (env.META_RESULT_DIR && env.META_RUN_ID === run ? env.META_RESULT_DIR : null) || resultDir(state, run);
    // lane-state S4a: the count of what the notes state of the brief's checklist now, whatever the outcome - the run's end record keeps
    // it, so its progress is its own once the lane's notes file goes on to another stage (none declared: no count)
    const r = writeResult(dir, { run, outcome: flags.outcome, why: flags.why, summary: flags.summary, handoff, look: flags.look, checklist: checklistCounts(stated.brief, stated.notes, spec.stage) ?? undefined });
    out(`${run} ${r.outcome.toUpperCase()}${r.why ? `: ${r.why}` : ''} -> ${fwdSlash(path.join(dir, 'result.json'))}${r.handoff ? ` + ${r.handoff}` : ''}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ResultError) return fail(err, e.message, DONE_USAGE);
    throw e;
  }
}
// run-closure S5 (Q-a-118): the checklist gate of a DONE -> true = refused. A brief that declares a "## Checklist" asks for one stated
// line per item in the NOTES section "Checklist" under the run's stage heading (progress.mjs statedTicks); the project's CURRENT policy.dod.checklist decides:
// refuse = the missing numbers, no result, exit 5 (the worker adds the lines: one turn, not a resumed run) | warn = the same words, the
// result written | off. No brief or no declared checklist = nothing to state; a NOTES file that cannot be read states nothing.
// stated = the run's brief and notes text, read once for the gate and for the count the result keeps
const CHECK_MODES = ['off', 'warn', 'refuse'];
const fileText = f => { try { return f ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; /* a brief or NOTES file that cannot be read states nothing: the gate and the count go on with no text */ } };
function doneChecklist(spec, stated, run, out) {
  let mode;
  try { mode = specPolicy(spec).dod?.checklist; } catch { /* a project file that does not load: the default holds */ }
  if (!CHECK_MODES.includes(mode)) mode = POLICY_DEFAULTS.dod.checklist;
  if (mode === 'off') return false;
  const miss = unstatedItems(stated.brief, stated.notes, spec.stage);
  if (!miss.length) return false;
  const one = miss.length === 1, names = miss.map(it => `${it.n} (${it.title})`).join(', '), where = spec.notes ? fwdSlash(spec.notes) : 'your notes file';
  const words = `checklist ${one ? 'item' : 'items'} ${names} ${one ? 'has' : 'have'} no stated line in ${where}. Under \`## Checklist\` there, one line per item: \`N. done - <evidence>\` or \`N. not done - <why>\``;
  if (mode === 'warn') { out(`${run}: ${words} (policy.dod.checklist = warn: the result is written).`); return false; }
  out(`${run} DONE refused: ${words}. No result written (policy.dod.checklist = refuse). Add the lines and run \`norn done\` again, or end with \`norn done --outcome stopped --why "<the reason>"\`.`);
  return true;
}
// the branch check of a DONE (endCheck: stored, so the run end does not run it again) -> true = refused (the list is printed).
// The skips are the run end's (supervisor slopEnd); a check that throws does not refuse: the run end checks again and holds the branch.
// NORN-DONE-FRESH: `norn done` is the engine on PATH (the main checkout's). When the check reads the code graph (rustbin graphReads, the
// supervisor's condition), norn-code of THIS engine is ensured first: a pull mid-run names a new binary nothing has built yet, and K10
// would store "could not run". A part that cannot be had refuses the DONE on rustbin's ONE reason and stores no check: a check that
// cannot run is no pass and no K10 finding. parts / rust: the list and the ensureParts options (tests inject a temp store and cargo)
export async function doneSlop(state, run, out, err, { parts = null, rust = {} } = {}) {
  const spec = readJsonFile(path.join(state, 'runs', `${run}.spec.json`)), pd = spec.policy?.slop?.project_dir;
  if (spec.kind === 'checkin' || spec.role === 'helper' || spec.readonly || !spec.worktree || !slopOn(spec.policy)) return false;
  let reads = false;
  try { reads = graphReads(projectSlop({ projectDir: pd }).rules, spec.worktree); } catch { /* the rules do not load: endCheck below names it */ }
  if (reads) {
    const start = p => out(`norn done: building ${RUST_PARTS[p].bin} (${RUST_PARTS[p].why}) for this engine's sources before the branch check; a first build takes minutes`);
    let r;
    try { r = await ensureParts(parts ?? partsOf({ parts: ['code'] }), { err, start, ...rust }); }
    catch (e) { r = { ok: false, why: `the Rust parts could not be checked: ${e.message.split('\n')[0]}` }; }
    if (!r.ok) {
      err(r.why);
      out(`${run} DONE refused: the branch check cannot run (${r.why}). No check is stored and no result written. Make the part buildable and run \`norn done\` again, or end with \`norn done --outcome stopped --why "<the reason>"\`.`);
      return true;
    }
  }
  let c, brief = null;
  try { brief = spec.brief ? fs.readFileSync(spec.brief, 'utf8') : null; } catch { /* the model rules read without it, as at the run end */ }
  try { c = endCheck({ repo: spec.worktree, state, projectDir: pd, voice: spec.policy?.slop?.voice ?? null, brief, lane: spec.lane, run }); }
  catch (e) { err(`slop: could not check (${e.message.split('\n')[0]}): the run end checks the branch again`); return false; }
  if (!c?.open.length) return false;
  out(slopPrompt(c.open, null, { projectDir: pd }));
  out(`${run} DONE refused: ${c.open.length} open slop BLOCK finding(s) on ${c.branch}, no result written. Fix them, commit, and run \`norn done\` again.`);
  return true;
}

// ---------- DWARVES S1: norn crew (the machine's dwarves, crew.mjs): list | show | pin | unpin | retire | recall ----------
// Each act writes its crew event and a DEC by the caller (dwarf in its links) under the crew lock; retire drops the pins in the same DEC.
const CREW_USAGE = "norn crew list [--json] | show <id> [--json] | pin <id> --lane <project>/<lane> [--why W] | unpin <id> [--why W] | retire <id> --why W | recall <id> [--why W]    [--project F | --state D] [--as role]    (the dwarves who take the worker runs, machine-wide; a pinned dwarf takes only its lanes' runs)";
const CREW_FLAGS = ['project', 'state', 'as', 'lane', 'why', 'json!'];
const CREW_ACTS = ['pin', 'unpin', 'retire', 'recall'];
function crewCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = CREW_FLAGS.find(x => x.replace(/!$/, '') === a.slice(2));
      if (!k) throw new RunError(`unknown flag ${a}`);
      if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { state } = where(flags, env);
    const [sub, id, ...more] = pos;
    if (more.length) throw new RunError(`unexpected ${more[0]}`);
    if (sub === 'list' || sub === 'show') {
      if (sub === 'list' && id) throw new RunError(`unexpected ${id}`);
      const st = crewState(readCrew(state)), { busy, past } = crewLoad(state);
      const row = d => ({ ...d, busy: busy[d.id] ?? null, runs: past.filter(p => p.dwarf === d.id).length });
      const line = r => `${r.id}  ${r.name}  ${r.state}${r.state === 'active' ? `  ${r.busy ? `on ${r.busy}` : 'free'}` : `  ${r.why ?? ''}`}  ${r.runs} run${r.runs === 1 ? '' : 's'}${r.pins.length ? `  pinned ${r.pins.join(', ')}` : ''}`;
      if (sub === 'list') {
        const rows = Object.values(st.dwarves).sort((a, b) => a.order - b.order).map(row);
        if (flags.json) out(JSON.stringify(rows, null, 1)); else if (!rows.length) out('no dwarf hired yet: the first worker run hires one'); else for (const r of rows) out(line(r));
        return 0;
      }
      if (!id || !st.dwarves[id]) throw new RunError(id ? `no dwarf ${id} in the crew (norn crew list)` : 'show needs a dwarf id');
      const r = { ...row(st.dwarves[id]), career: past.filter(p => p.dwarf === id).sort((a, b) => String(a.at).localeCompare(String(b.at))) };
      if (flags.json) { out(JSON.stringify(r, null, 1)); return 0; }
      out(`${line(r)}\n  hired ${r.hired}${r.retired ? `, retired ${r.retired}` : ''}`);
      for (const p of r.career) out(`  ${p.at}  ${p.project}/${p.lane ?? '-'}  ${p.run}  ${p.state}`);
      return 0;
    }
    if (!CREW_ACTS.includes(sub)) throw new RunError(sub ? `unknown subcommand ${sub}` : 'missing subcommand');
    if (!id) throw new RunError(`${sub} needs a dwarf id (norn crew list)`);
    const by = flags.as || env.META_ROLE;
    if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
    if (!KINDS.decision.events.create.roles.includes(by)) throw new RunError(`role ${by} may not act on the crew: the act is a decision (${KINDS.decision.events.create.roles.join(', ')})`);
    if (sub === 'pin') pinTarget(state, flags.lane);
    if (sub === 'retire' && !String(flags.why ?? '').trim()) throw new RunError('retire needs --why');
    const r = withCrew(state, c => {
      const d = c.state.dwarves[id], evs = [];
      if (sub === 'pin') evs.push(['pin', { lane: flags.lane }]);
      if (sub === 'unpin' || (sub === 'retire' && d?.pins.length)) evs.push(['unpin', {}]);
      if (sub === 'retire') evs.push(['retire', { why: flags.why }]);
      if (sub === 'recall') evs.push(['recall', {}]);
      for (const [ev, data] of evs) c.check(ev, id, data);   // refused before anything is written
      const what = { pin: `pin ${d.name} to ${flags.lane}`, unpin: `unpin ${d.name} (${d.pins.join(', ') || 'no pins'})`,
        retire: `retire ${d.name}${d.pins.length ? ` and drop the pins ${d.pins.join(', ')}` : ''}`, recall: `recall ${d.name}` }[sub];
      const dec = record(state, { kind: 'decision', ev: 'create', by, data: { lane: 'crew', question: `crew: ${sub} ${d.name}?`, choice: what, why: flags.why || `norn crew ${sub}`, links: [`dwarf:${id}`] } });
      for (const [ev, data] of evs) c.act(ev, id, by, { ...data, dec: dec.id });
      return { dec: dec.id, what };
    });
    out(`${r.dec}: ${r.what}`);
    return 0;
  } catch (e) {
    if (e instanceof CrewError) return fail(err, e.message, e.code === 2 && CREW_USAGE, e.code);
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, CREW_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}
// a pin names <project>/<lane>: the project is a state dir of this machine (a sibling of this one), the lane one of its lanes
function pinTarget(state, lane) {
  const m = String(lane ?? '').match(/^([^/\s]+)\/(.+)$/);
  if (!m) throw new RunError(`pin needs --lane <project>/<lane> (got ${JSON.stringify(lane ?? '')})`);
  const dir = path.join(path.dirname(path.resolve(state)), m[1]);
  if (!fs.existsSync(path.join(dir, 'records.jsonl'))) throw new RunError(`no project ${m[1]} on this machine (no state dir ${fwd(dir)})`);
  if (!loadState(dir).items['L:' + m[2]]) throw new RunError(`project ${m[1]} has no lane ${m[2]}`);
}

// ---------- META-ROADMAP S1: norn road (roadmap records in roadmap.jsonl; status is derived, never typed; engine/lib/roadmap.mjs) ----------
// ---------- META-CATCH S1: norn stuck (stuck.mjs) ----------
// RM-37 (pause.mjs): `norn pause` - the pause modes, the safe pause of running runs, pause half; `norn resume` - a paused hand-off, or all
const PAUSE_USAGE = `norn pause [--mode checkins|queue|all [--why W]] | RUN-n... [--why W] | --half [--n N]    [--as owner|controller] [--project F | --state D]
       (no argument: the pause in force, the runs asked to pause, the paused hand-offs; --half prints the pick and the command that confirms it)`;
const RESUME_USAGE = 'norn resume RUN-n [--priority P0..P4] | --all    [--as owner|controller] [--project F | --state D]    (RUN-n: a paused hand-off, queued at the front; --all: the pause released, every paused hand-off queued, merges first)';
function pauseCmd(argv, env, out, err, { resume = false } = {}) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if ((resume ? ['all'] : ['half']).includes(k)) { flags[k] = true; continue; }
      if (!['project', 'state', 'why', 'as', ...(resume ? ['priority'] : ['mode', 'n'])].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    const { project, state } = where(flags, env), by = flags.as || env.META_ROLE || 'owner';
    if (resume) {
      if (flags.all) {
        const r = resumeAll(state, { by });
        out(r.cleared ? `RELEASED ${r.cleared.label}` : 'no pause of this project to release');
        if (r.still) out(`still paused: ${r.still.label} (${r.still.file}) - the machine-level file; delete it to release every project`);
        for (const x of r.resumed) out(x.next ? `RESUME ${x.run} queued as ${x.next}` : `${x.run}: ${x.error}`);
        for (const q of r.started) out(fillWords(q, path.basename(state)));
        return 0;
      }
      if (pos.length !== 1) throw new RunError('resume needs one RUN id, or --all');
      const r = resumeRun(state, { run: pos[0], by, priority: flags.priority || 'P0' });
      out(`RESUME ${r.run} queued as ${r.next} (${flags.priority || 'P0'})`);
      fillOutside(state, 'resume', out);
      return 0;
    }
    if (flags.half) {
      if (pos.length || flags.mode) throw new RunError('--half takes no RUN id and no --mode');
      const n = flags.n === undefined ? undefined : Number(flags.n);
      if (n !== undefined && !(Number.isInteger(n) && n >= 0)) throw new RunError('--n must be a whole number');
      const pk = pickHalf(state, { n, nearEnd: nearEndMin(project?.policy) });
      out(pk.line);
      if (pk.pick.length) out(`confirm: norn pause ${pk.pick.map(r => r.id).join(' ')} --why "pause half"`);
      return 0;
    }
    if (pos.length) {
      if (flags.mode) throw new RunError('pause a run or set a mode, not both');
      let bad = 0;
      for (const x of pauseRuns(state, pos, { by, why: flags.why })) { if (x.error) { bad++; err(`error: ${x.error}`); } else out(`PAUSE ${x.run}: order ${x.mail} sent (urgent) - it commits, hands off and ends at its next clean point`); }
      return bad ? 2 : 0;
    }
    if (flags.mode) { const p = setPause(state, { mode: flags.mode, by, why: flags.why }); out(`PAUSED: ${p.label} - ${PAUSE_MODES[p.mode].says}`); return 0; }
    const p = readPause(pauseFiles(state)), items = Object.values(loadState(state).items).filter(i => i.kind === 'run');
    out(p ? `pause: ${p.label}${p.by ? ` by ${p.by}` : ''}${p.at ? ` since ${p.at}` : ''}${p.why ? ` (${p.why})` : ''} [${p.file}] - ${PAUSE_MODES[p.mode].says}` : 'pause: none');
    for (const r of items.filter(i => i.state === 'running' && i.pause)) out(`asked to pause: ${r.id} (${r.data.lane}) - ${r.pause.mail}`);
    for (const r of pausedHandoffs(state)) out(`paused hand-off: ${r.id} (${r.data.lane}) - resume it: norn resume ${r.id}`);
    return 0;
  } catch (e) {
    if (e instanceof PauseError || e instanceof RunError || e instanceof RunRefused || e instanceof RecordError) { err(`error: ${e.message}`); return Number.isInteger(e.code) ? e.code : 2; }
    throw e;
  }
}
const STUCK_USAGE = 'norn stuck [--json] (the open flags) | brief RM-n [--out F] (the generated approach-review brief) | --replay [RM-n] (when each threshold would have fired, from this state)    [--project F | --state D]';
function stuckCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (['json', 'replay'].includes(k)) { flags[k] = true; continue; }
      if (!['project', 'state', 'out'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    const { project, state } = where(flags, env);
    const P = project || {}, R = loadRoadmap(state);
    const nodes = id => { const xs = Object.values(R.items).filter(n => n.kind === 'item' && (!id || n.id === id)); if (id && !xs.length) throw new RunError(`${id} does not exist`); return xs; };
    if (flags.replay) {
      if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
      const W = world({ stateDir: state, project: P });
      out(replayLines(nodes(pos[0]), W, W.stuck, reach).join('\n'));
      return 0;
    }
    if (pos[0] === 'brief') {
      if (!pos[1]) throw new RunError('brief needs RM-n');
      const n = findNode(buildTree({ stateDir: state, project: P }), pos[1]);
      if (!n || n.kind !== 'item') throw new RunError(`${pos[1]} is not a roadmap item`);
      const text = reviewBrief(pos[1], n, reach(R.items[pos[1]], world({ stateDir: state, project: P })).runs);
      if (flags.out) { fs.writeFileSync(flags.out, text + '\n'); out(`wrote ${flags.out}`); } else out(text);
      return 0;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const f = readStuck(state);
    out(flags.json ? JSON.stringify(f, null, 1) : Object.entries(f).map(([id, x]) => `${id} stuck since ${x.ts.slice(0, 16)}Z: ${x.why.join(', ')} (${x.words})`).join('\n') || 'no stuck item');
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, STUCK_USAGE);
    throw e;
  }
}

// ---------- lane-collide S1a: norn collide plan (collide.mjs judges the intents intents.mjs gathers; read-only) ----------
const COLLIDE_USAGE = 'norn collide plan [--lane L --brief F [--item RM-n] [--stage NAME] [--role helper]] [--json]    [--project F | --state D]    (read-only: what a run would meet now, or every pair of open lanes, the stale caveats and the free items; SloppaChoppa\'s pick per collision; starts and writes nothing)'
  + ' | list [--all] [--for checkin|controller|owner] [--json] | show COL-n [--json] | allow (COL-n | <lane a> <lane b>) [--kind K] | wait COL-n | narrow COL-n [--scope "<globs>"] | part COL-n [--of <lead lane>] | fold COL-n --into <kept lane> [--pause]'
  + ' | ask COL-n --want part|narrow|fold|wait|allow | undo COL-n [--action N] | replay [--since D] [--json] | report [--since D] [--json]    (every write: --as checkin|controller|owner|dashboard --why W; who may apply what: SPEC 4A.3, policy.collide.apply_by)';
function collideCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (k === 'json' || k === 'all' || k === 'pause') { flags[k] = true; continue; }
      if (!['project', 'state', 'lane', 'brief', 'item', 'stage', 'role', 'as', 'why', 'kind', 'action', 'scope', 'of', 'want', 'for', 'into', 'since'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    if (['list', 'show', 'allow', 'undo', 'wait', 'narrow', 'part', 'ask', 'fold'].includes(pos[0])) return collideCase(pos, flags, env, out);
    if (['replay', 'report'].includes(pos[0])) return collideHistory(pos, flags, env, out);
    if (pos[0] !== 'plan') throw new RunError(`${pos[0] ? `unknown verb ${pos[0]}` : 'collide needs a verb'} (plan, list, show, allow, wait, narrow, part, ask, fold, undo, replay, report)`);
    if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
    if (!!flags.lane !== !!flags.brief) throw new RunError('--lane and --brief go together');
    const { project, state } = where(flags, env), P = project || {}, cfg = deliverableConfig(P), now = Date.now(), home = homeOf(state)?.id ?? null;
    const g = gatherIntents({ state, repo: P.root, main: cfg.main, remote: cfg.remote, now, home, order: fillOrder(state) }), ctx = { policy: P.policy?.collide, tracked: g.tracked, items: loadRoadmap(state).items };
    // work-order W1: one intent per run, so a lane may hold several; the counts name the lanes
    const lanesN = new Set(g.intents.map(x => x.lane)).size, lanesW = `${lanesN} open lane${lanesN === 1 ? '' : 's'}`;
    const note = x => (x.role === 'work' && x.scope === null ? [`note: ${UNREADABLE.replace(':', ` (${x.scope_why}):`)}`] : []);
    if (flags.lane) {
      const me = briefIntent({ lane: flags.lane, brief: flags.brief, item: flags.item, stage: flags.stage, role: flags.role, now, home }, g, { repo: P.root });
      const hits = collisions(me, g.intents, ctx), notes = note(me);
      if (flags.json) { out(JSON.stringify({ me, hits, notes }, null, 1)); return 0; }
      out(`lane ${me.lane}${me.stage ? `, stage ${me.stage}` : ''}: items ${me.items.join(' ') || '-'}; Scope ${me.scope === null ? '(not readable)' : me.scope.join(' ') || 'none'}`);
      if (!hits.length) out(`no collision: ${lanesW} checked`);
      for (const h of hits) out(hitLines(h, me).join('\n'));
      for (const n of notes) out(n);
      return 0;
    }
    // every pair of open runs once, from the later side (a tie: the later lane name); the caveats that name a dead run; the free items
    const pairs = g.intents.flatMap(x => collisions(x, g.intents, ctx).filter(h => { const o = otherOf(g.intents, h); return ahead(o, x) || (!ahead(x, o) && x.lane > o.lane); })
      .map(h => ({ lane: x.lane, run: x.run ?? null, stage: x.stage ?? null, ...h, me: x })));
    const openDlvRuns = new Set(Object.values(g.dlvs).filter(x => x.kind === 'deliverable' && ['open', 'parked'].includes(x.state)).flatMap(x => (x.history || []).map(e => e.data?.run).filter(Boolean)));
    const hbAge = id => { try { return now - fs.statSync(hbPath(state, id)).mtimeMs; } catch { return null; } };
    const stale = staleCaveats(ctx.items, { runs: g.runs, hbAge, openDlvRuns, staleMs: STALE_MS }, ctx.policy);
    const held = new Set(g.intents.flatMap(x => x.items)), free = itemsOf(buildTree({ stateDir: state, project: P, now })).filter(n => n.phase !== 'past' && !n.live?.length && !n.queued?.length && !held.has(n.id));
    if (flags.json) { out(JSON.stringify({ intents: g.intents, hits: pairs.map(({ me: _m, ...h }) => h), stale, free: free.map(n => ({ id: n.id, title: n.title })) }, null, 1)); return 0; }
    const by = s => g.intents.filter(x => x.state === s).length, counts = ['running', 'queued', 'unlanded'].map(s => by(s) && `${by(s)} ${s}`).filter(Boolean);
    out(`collide plan ${P.name ?? path.basename(state)}: ${lanesW}${counts.length ? ` (${counts.join(', ')})` : ''}`);
    if (!pairs.length) out('no collision between open lanes');
    for (const h of pairs) out(hitLines(h, h.me, { stage: true }).map((l, i) => (i ? `  ${l}` : `${h.lane}${h.stage ? ` ${h.stage}` : ''}: ${l}`)).join('\n'));
    for (const h of stale) out(hitLines(h).join('\n'));
    for (const n of g.intents.filter(x => note(x).length)) out(`${n.lane}: ${note(n)[0]}`);
    for (const n of free) out(`Free: ${n.id} ${n.title}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, COLLIDE_USAGE);
    if (e instanceof RunRefused || e instanceof RecordError) { err('norn collide: refused - ' + e.message); return e.code ?? 3; }
    throw e;
  }
}
// lane-collide S3 (SPEC 4A.6): replay - the merged work since D whose pairs collided (the baseline: no reaction); report - the cases since D
// counted per kind and reaction, the weekly targets and that baseline. Read-only; since defaults to 14 days back.
function collideHistory(pos, flags, env, out) {
  if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
  const since = flags.since ? Date.parse(flags.since) : Date.now() - 14 * 864e5;
  if (!Number.isFinite(since)) throw new RunError(`--since takes a date (${flags.since})`);
  const { project, state } = where(flags, env), P = project || {}, cfg = deliverableConfig(P), repo = cfg.repo || P.root, cases = casesOf(state);
  const runs = loadState(state).items, sides = historySides(state, repo, { since, main: cfg.main, remote: cfg.remote }).map(x => {
    const l = landOutcome(state, x.dlv), t = runsTotal(l.queued.map(id => runs[id]).filter(Boolean));
    return { ...x, conflict: l.merge === 'conflict', resolve_tokens: t.tokens };
  });
  const pairs = replayPairs(sides, { cases, policy: P.policy }).map(x => ({ ...x, resolve_tokens: sides.find(s => s.dlv === x.b.dlv)?.resolve_tokens ?? 0 }));
  if (pos[0] === 'replay') {
    if (flags.json) { out(JSON.stringify({ since: new Date(since).toISOString(), pairs }, null, 1)); return 0; }
    if (!pairs.length) out(`no pair of merged work collided since ${new Date(since).toISOString().slice(0, 10)}`);
    for (const x of pairs) out(replayLine(x));
    return 0;
  }
  const rep = collideReport(cases, { since, baseline: pairs });
  if (flags.json) { out(JSON.stringify(rep, null, 1)); return 0; }
  for (const l of reportLines(rep)) out(l);
  return 0;
}
// lane-collide S1b: the cases (COL-n) - list, show, and the two writes of S1b: allow (the pair ruling that releases a hold; SPEC 4A.3 says
// who may) and undo (a hold, an after or a told is nobody's choice - it ends by itself, or by an allow). S2a: wait, narrow, part, ask,
// each checked against policy.collide.apply_by, and their undo; S2b: fold (lifecycle.mjs does its steps). A worker run applies nothing (META_RUN_ID set and no check-in /
// controller role), as in round 1.
const caseLine = c => { const a = actionsOf(c), d = c.data; return `${c.id} ${c.state} ${d.kind}${d.grade ? ` (${d.grade})` : ''} ${d.verdict} ${d.a?.lane ?? '?'} > ${d.b?.lane ?? '?'} door ${d.door ?? '-'}${a.length ? ` - ${a.map(x => x.action + (x.undone ? ' (undone)' : '')).join(', ')}` : ''}`; };
const STRICTEST = { territory: 'exclusive' };   // an allow of a whole kind with no case behind it is judged at the kind's strictest grade
function collideCase(pos, flags, env, out) {
  const { state } = where(flags, env), cases = casesOf(state), [verb, ...args] = pos;
  const json = caseView;
  if (verb === 'list') {
    if (flags.for && !['checkin', 'controller', 'owner'].includes(flags.for)) throw new RunError('--for takes checkin, controller or owner');
    // --for R: the cases marked for R by their last live ask; a case nobody asked about is the check-in's (it walks the open cases)
    const asked = c => actionsOf(c).filter(a => a.action === 'ask' && !a.undone).at(-1)?.args?.role ?? 'checkin';
    const xs = Object.values(cases).filter(c => (flags.all || c.state === 'open') && (!flags.for || asked(c) === flags.for)).sort((a, b) => idNum(a.id) - idNum(b.id));
    if (flags.json) { out(JSON.stringify(xs.map(json), null, 1)); return 0; }
    if (!xs.length) out(flags.all ? 'no collision case' : 'no open collision case');
    for (const c of xs) out(caseLine(c));
    return 0;
  }
  const col = COL_ID_RE.test(args[0] ?? '') ? cases[args[0]] : null;
  if (/^COL-/.test(args[0] ?? '') && !col) throw new RunError(`no case ${args[0]}`);
  if (verb === 'show') {
    if (!col) throw new RunError('show needs COL-n');
    if (flags.json) { out(JSON.stringify(json(col), null, 1)); return 0; }
    out(caseLine(col));
    out(`  ${col.data.why}`);
    if (col.data.files?.length) out(`  files (${col.data.files_n}): ${col.data.files.join(' ')}`);
    if (col.data.recommended) out(`  SloppaChoppa: ${col.data.recommended.remedy} (${col.data.recommended.why})`);
    actionsOf(col).forEach((a, i) => out(`  ${i + 1}. ${a.at} ${a.action} by ${a.by}${a.auto ? ' (auto)' : ''}${a.undone ? ' - undone' : ''}${a.args ? ` ${JSON.stringify(a.args)}` : ''}${a.why ? ` - ${a.why}` : ''}`));
    return 0;
  }
  if (env.META_RUN_ID && !['checkin', 'controller'].includes(env.META_ROLE)) throw new RunRefused(`a worker run applies no remedy (run ${env.META_RUN_ID}): name the collision in NOTES`, 3);
  if (!flags.as) throw new RunError(`${verb} needs --as checkin|controller|owner|dashboard`);
  if (!flags.why) throw new RunError(`${verb} needs --why`);
  const { project } = where(flags, env), pol = project?.policy?.collide, refuse = why => { if (why) throw new RunRefused(why, 3); };
  if (verb === 'undo') return collideUndo(state, col, flags, pol, out);
  if (verb === 'allow') {
    if (!col && args.length !== 2) throw new RunError('allow needs COL-n or two lane names');
    const kinds = flags.kind ? [flags.kind] : col ? [col.data.kind] : [], pair = col ? col.data.pair ?? pairKey(col.data.a.lane, col.data.b.lane) : pairKey(args[0], args[1]);
    const open = Object.values(cases).filter(c => c.state === 'open' && (c.data.pair ?? pairKey(c.data.a?.lane, c.data.b?.lane)) === pair);
    const need = [...(col ? [col] : open).filter(c => !kinds.length || kinds.includes(c.data.kind)).map(c => [c.data.kind, c.data.grade]),
      ...(col ? [] : (kinds.length ? kinds : ['item', 'territory', 'order']).map(k => [k, STRICTEST[k] ?? null]))];
    refuse(need.map(([k, g]) => applyRefusal(flags.as, 'allow', k, g, pol)).find(Boolean));
    const id = col?.id ?? open[0]?.id ?? record(state, { kind: 'collision', ev: 'open', by: flags.as, data: { key: `ruling:${pair}`, kind: 'any', grade: null, verdict: 'allow', door: 'cli',
      a: { lane: args[0] }, b: { lane: args[1] }, files: [], files_n: 0, why: flags.why, pair } }).id;
    const dec = need.some(([k, g]) => needsDecision('allow', k, g, pol)) ? remedyDecision(state, casesOf(state)[id], 'allow', flags) : null;
    caseAction(state, id, 'allow', { by: flags.as, auto: false, args: { pair, kinds, ...(dec ? { dec } : {}) }, why: flags.why });
    out(`${id}: allow ${pair}${kinds.length ? ` for ${kinds.join(', ')}` : ' for every kind'} - a held run starts at the next fill${dec ? ` (${dec})` : ''}`);
    return 0;
  }
  // S2a (SPEC 4A.4): wait, narrow, part, ask - on an open case; the role is checked against policy.collide.apply_by before anything is read
  if (!col) throw new RunError(`${verb} needs COL-n`);
  if (col.state !== 'open') throw new RunRefused(`${col.id} is ${col.state}: its cause is gone`, 3);
  const d = col.data, A = d.a.lane, B = d.b.lane;
  if (verb === 'ask') return collideAsk(state, col, flags, pol, out);
  if (verb === 'fold') return collideFold(state, col, flags, project, out);
  refuse(applyRefusal(flags.as, verb, d.kind, d.grade, pol));
  const cfg = deliverableConfig(project || {}), g = gatherIntents({ state, repo: project?.root, main: cfg.main, remote: cfg.remote, now: Date.now(), home: homeOf(state)?.id ?? null });
  // work-order W1: a lane may hold several intents (one per run): a case side is its run's (a re-queue: its family's), a DONE side its
  // deliverable's, a side that names only its lane (a new start, a ruling opened by the CLI, an other side the door did not know) the lane's
  // newest queued or running run, else its newest unlanded work; --of names a lane
  const newest = lane => { const of = g.intents.filter(x => x.lane === lane); return of.filter(x => ['queued', 'running'].includes(x.state)).at(-1) ?? of.filter(x => x.state === 'unlanded').at(-1); };
  const sideOf = s => (s.dlv && g.intents.find(x => x.dlv === s.dlv)) || (s.run ? g.intents.find(x => x.family?.includes(s.run)) : s.dlv ? undefined : newest(s.lane));
  const a = verb === 'part' && flags.of ? newest(flags.of) : sideOf(d.a), b = sideOf(d.b);
  let act, said;
  if (verb === 'wait') {
    if (!a) refuse(`lane ${A} has no open work (merged or ended): there is nothing to wait for`);
    const bb = b ?? { lane: B, state: 'new', since: Date.now() };
    refuse(!ahead(a, bb) && `lane ${A} (${a.state}) is not ahead of lane ${B} (${bb.state}): first come - a wait holds only the later side, never a running run`);
    act = { pair: pairKey(A, B), kinds: d.kind === 'any' ? [] : [d.kind], waiter: B, holder: A };
    said = `wait - lane ${B} waits for lane ${A}'s work${a.dlv ? ` (${a.dlv})` : ''}: its queued run is held at the next fill, a new start is queued; the wait ends when that work merges`;
  }
  if (verb === 'narrow') { act = narrowBrief(col, flags, { a, b, g, pol, refuse }); said = `narrow - ${fwd(act.brief)}: Scope ${act.scope.join(' ')} (left out: ${act.dropped.join(' ')}${act.dropped_n > act.dropped.length ? ' ...' : ''})`; }
  if (verb === 'part') {
    const lead = flags.of ?? A;
    if (!b) refuse(`lane ${B} has no open work to declare a part`);
    refuse(partRefusal(b, a ?? { lane: lead, touched: [], exclusive: [] }, pol));
    const item = d.item ?? a?.items?.[0] ?? null, it = item ? loadRoadmap(state).items[item] : null, linked = !!it && it.state === 'open' && !it.links.includes(`lane:${B}`);
    if (linked) setLink(state, item, `lane:${B}`, true, flags.as);
    act = { pair: pairKey(B, lead), lane: B, of: lead, item, linked };
    said = `part - lane ${B} is a declared part of lane ${lead}'s item${item ? ` ${item}${linked ? ` (linked lane:${B})` : ''}` : ''}; both run`;
  }
  const dec = needsDecision(verb, d.kind, d.grade, pol) ? remedyDecision(state, col, verb, flags) : null;
  caseAction(state, col.id, verb, { by: flags.as, auto: false, args: { ...act, ...(dec ? { dec } : {}) }, why: flags.why });
  out(`${col.id}: ${said}${dec ? ` (${dec})` : ''}`);
  return 0;
}
// S2b (SPEC 4A.4 fold): keep one lane of the case, fold the other into it. Behind a live run on the folded lane the fold is pending (that run is
// never stopped; --pause sends it the pause order) and the tick applies it when the run ends; else lifecycle.mjs applyFold does steps 1 to 5 now
function collideFold(state, col, flags, project, out) {
  const d = col.data, into = flags.into, lane = into === d.a.lane ? d.b.lane : into === d.b.lane ? d.a.lane : null;
  if (!lane) throw new RunError(`fold needs --into ${d.a.lane} or ${d.b.lane} (the lane kept)`);
  const cfg = deliverableConfig(project || {}), f = foldFacts(state, { lane, into, repo: cfg.repo || project?.root || null, main: cfg.main, remote: cfg.remote });
  const pol = project?.policy?.collide, why = foldRefusal({ role: flags.as, kind: d.kind, grade: d.grade, lane, into, homes: [d.a.home, d.b.home], leads: f.leads, commits: f.commits.length, live: f.live, keepArchived: f.keepArchived, col: col.id, policy: pol });
  if (why) throw new RunRefused(why, 3);
  if (flags.pause && !['controller', 'owner', 'dashboard'].includes(flags.as)) throw new RunRefused("--pause is the controller's or the owner's (pause.mjs PAUSERS)", 3);
  if (flags.pause && !f.live) throw new RunError(`--pause: lane ${lane} has no live run`);
  const dec = flags.as !== 'checkin' && needsDecision('fold', d.kind, d.grade, pol) ? remedyDecision(state, col, 'fold', flags) : null;
  if (f.live) {
    let mail = null;
    if (flags.pause) try { mail = pauseRun(state, { run: f.live, by: flags.as, why: `folded into ${into} (${col.id})` }).mail; } catch (e) { if (e instanceof PauseError) throw new RunRefused(e.message, 3); throw e; }
    caseAction(state, col.id, 'fold', { by: flags.as, auto: false, args: { lane, into, pending: f.live, ...(mail ? { paused: mail } : {}), ...(dec ? { dec } : {}) }, why: flags.why });
    out(`${col.id}: fold - pending: ${f.live} runs on lane ${lane} (a live run is never stopped); lane ${lane} is folded into lane ${into} when it ends${mail ? ` - pause order sent (${mail})` : ''}${dec ? ` (${dec})` : ''}`);
    return 0;
  }
  const a = applyFold(state, { col: col.id, by: flags.as, why: flags.why, facts: f });
  caseAction(state, col.id, 'fold', { by: flags.as, auto: false, args: { ...a, ...(dec ? { dec } : {}) }, why: flags.why });
  out(`${col.id}: fold - lane ${lane} is folded into lane ${into}: ${a.file} (${a.sources.length} source${a.sources.length === 1 ? '' : 's'}, sha256 checked); ${a.moved.length} queued run${a.moved.length === 1 ? '' : 's'} moved${a.moved.length ? ` (${a.moved.map(m => `${m.from} -> ${m.to}`).join(', ')})` : ''}; lane ${lane} ${a.lane_after ?? a.lane_before}${a.commits_n ? `; ${a.commits_n} commit${a.commits_n === 1 ? '' : 's'} on ${a.branch} for lane ${into} to merge` : ''}${dec ? ` (${dec})` : ''}`);
  return 0;
}
// SPEC 4A.3: a remedy in the controller's or the owner's column is a recorded decision, linked to its case
const remedyDecision = (state, col, remedy, flags) => record(state, { kind: 'decision', ev: 'create', by: flags.as,
  data: { lane: col.data.b?.lane ?? '-', question: `${col.id} ${col.data.kind}${col.data.grade ? ` (${col.data.grade})` : ''}: which remedy?`, choice: remedy, why: flags.why, col: col.id } }).id;
const SCOPE_LINE = /^\s*(?:[-*]\s+)?Scope:/, READY_LINE = /^\s*(?:[-*]\s+)?(Scope|Tests|Done|Exclusive):/;
/** SPEC 4A.4 narrow: B's brief gets the narrowed Scope line and the Narrowed line under its Ready lines -> the action's args (the old line
 *  and both sha256 kept for the undo). Refused for a running run, an empty or too long result, or a dropped file the Tests / Done line names */
function narrowBrief(col, flags, { a, b, g, pol, refuse }) {
  const A = col.data.a.lane, B = col.data.b.lane, running = Object.values(g.runs).find(r => r.kind === 'run' && r.state === 'running' && r.data?.lane === B);
  refuse(running && `lane ${B}'s run ${running.id} is running: the run-end Scope check would judge it against a changed contract - wait instead`);
  if (!b?.brief || b.brief === '-' || !fs.existsSync(b.brief)) refuse(`lane ${B} has no queued run with a brief file to narrow`);
  if (!a) refuse(`lane ${A} has no open work (merged or ended): there is nothing to narrow around`);
  if (!b.scope?.length) refuse(`lane ${B}'s Scope is not readable${b.scope_why ? ` (${b.scope_why})` : ''}: give the brief a Scope first`);
  const taken = takenBy(a, g.tracked, pol), max = collidePolicy({ collide: pol }).narrow_files;
  let scope, dropped;
  if (flags.scope) { scope = flags.scope.split(/[\s,]+/).filter(Boolean); dropped = taken.filter(f => inScope(f, b.scope) && !inScope(f, scope)); }
  else {
    ({ scope, dropped } = narrowScope(b.scope, taken, g.tracked));
    refuse(!dropped.length && `lane ${B}'s Scope covers none of lane ${A}'s files: nothing to narrow`);
    refuse((!scope.length || scope.length > max) && `the narrowed Scope has ${scope.length} entries (${scope.length ? `more than narrow_files ${max}` : 'nothing is left'}): give --scope "<globs>"`);
  }
  const named = namesDropped(b, dropped);
  refuse(named.length && `lane ${B}'s Tests: or Done: line names ${named.slice(0, 6).join(' ')}, which lane ${A} holds: a narrowed Scope would make the task impossible - wait instead`);
  const text = fs.readFileSync(b.brief, 'utf8'), lines = text.split(/\r?\n/), at = lines.findIndex(l => SCOPE_LINE.test(l));
  const last = Math.max(...['Scope', 'Tests', 'Done', 'Exclusive'].map(k => lines.findIndex(l => l.match(READY_LINE)?.[1] === k)));
  const before = lines[at], after = `${before.match(SCOPE_LINE)[0]} ${scope.join(' ')}`;
  const note = `Narrowed (${col.id}): ${dropped.slice(0, 8).join(' ')}${dropped.length > 8 ? ` (+${dropped.length - 8})` : ''} are lane ${A}'s until ${a.dlv ?? 'its work'} merges. If the task needs them, end stopped and name them; do not work around it.`;
  lines[at] = after;
  lines.splice(last + 1, 0, note);
  const next = lines.join(text.includes('\r\n') ? '\r\n' : '\n');
  fs.writeFileSync(b.brief, next);
  return { brief: b.brief, before, after, note, scope, dropped: dropped.slice(0, 20), dropped_n: dropped.length, sha256_before: sha(text), sha256: sha(next) };
}
// SPEC 4A.3 "nothing sits": the case handed to the role that may apply the remedy; for the owner one question (owner_only), one option per
// remedy on the kind's menu, SloppaChoppa's pick recommended - never a second for the same case
const OPTION = { part: 'Make it a part: both run, the Scopes kept apart', narrow: 'Narrow the later Scope: both run', fold: 'Fold it into the lane ahead: one branch',
  wait: 'Wait until the lane ahead lands', allow: 'Allow: both go on as they are' };
function collideAsk(state, col, flags, pol, out) {
  const d = col.data, want = flags.want;
  if (!REMEDIES.includes(want)) throw new RunError(`ask needs --want ${REMEDIES.join('|')}`);
  const need = applyNeed(want, d.kind, d.grade, pol);
  if (!need) throw new RunRefused(`${want} is not on the menu for ${d.kind} (${menuOf(d.kind, d.grade, pol).join(', ')})`, 3);
  if (!applyRefusal(flags.as, want, d.kind, d.grade, pol)) throw new RunRefused(`a ${flags.as} may apply ${want} itself: norn collide ${want} ${col.id} --why W`, 3);
  let q = null;
  if (need === 'owner') {
    const was = Object.values(loadState(state).items).find(i => i.kind === 'question' && i.state === 'open' && i.data.col === col.id);
    const keys = menuOf(d.kind, d.grade, pol), pick = d.recommended?.remedy;
    q = was?.id ?? record(state, { kind: 'question', ev: 'create', by: flags.as, data: { title: `${col.id} ${d.kind}: lanes ${d.a.lane} and ${d.b.lane}`.slice(0, 120), lane: d.b.lane,
      body: `${d.why}\n\n${flags.why}`, options: keys.map(k => ({ key: k, text: OPTION[k] })), ...(keys.includes(pick) ? { recommend: { key: pick, from: 'SloppaChoppa' } } : {}), owner_only: true, col: col.id } }).id;
  }
  caseAction(state, col.id, 'ask', { by: flags.as, auto: false, args: { want, role: need, ...(q ? { q } : {}) }, why: flags.why });
  out(`${col.id}: asked the ${need} for ${want}${q ? ` (${q})` : ''}`);
  return 0;
}
// SPEC 4A.4 undo: the named (default: the last) action of a case reversed from its stored before, and the undo recorded
function collideUndo(state, col, flags, pol, out) {
  if (!col) throw new RunError('undo needs COL-n');
  const acts = actionsOf(col), a = flags.action ? acts[Number(flags.action) - 1] : acts.filter(x => !x.undone).at(-1), n = acts.indexOf(a) + 1;
  if (!a) throw new RunError(`${col.id} has no action${flags.action ? ` ${flags.action}` : ''} to undo`);
  if (a.undone) throw new RunRefused(`${col.id} action ${n} (${a.action}) is already undone`, 3);
  const undone = () => record(state, { kind: 'collision', ev: 'undo', id: col.id, by: flags.as, data: { action: a.i, why: flags.why } });
  if (a.action === 'caveat') {   // S1c: the stale fact comes off - only while the caveat is still the text Norn wrote
    const now = loadRoadmap(state).items[a.args.item]?.caveat?.text ?? null;
    if (now !== a.args.after) throw new RunRefused(`${a.args.item}'s caveat changed since Norn noted ${a.args.run}'s end: it stays as it is`, 3);
    setCaveat(state, a.args.item, a.args.before, flags.as);
    undone();
    out(`${col.id}: ${a.args.item}'s caveat is back to its old text - the tick does not note it again`);
    return 0;
  }
  if (a.action === 'fold') {   // S2b: an applied fold reversed (a pending one with it); a pending one not applied yet is only withdrawn
    const F = x => ({ ...x.args, i: x.i, undone: x.undone }), done = a.args?.pending && acts.find(x => x.action === 'fold' && x.args?.pending_of === a.i && !x.undone);
    const t = F(done || a), n2 = acts.indexOf(done || a) + 1;
    if (flags.as === 'checkin' && (t.commits_n || t.pending)) throw new RunRefused(`${col.id} action ${n2}: a check-in undoes only an empty fold - the controller's (norn collide ask ${col.id} --want fold)`, 3);
    const said = t.pending ? [] : undoFold(state, t, { col: col.id, by: flags.as });
    for (const i of [t.i, ...(Number.isInteger(t.pending_of) ? [t.pending_of] : [])]) record(state, { kind: 'collision', ev: 'undo', id: col.id, by: flags.as, data: { action: i, why: flags.why } });
    out(`${col.id}: ${t.pending ? `the pending fold of lane ${t.lane} is withdrawn` : `the fold is undone - lane ${t.lane} is back`}${said.length ? `; ${said.join('; ')}` : ''}`);
    return 0;
  }
  if (!['allow', 'wait', 'narrow', 'part', 'ask'].includes(a.action)) throw new RunRefused(`${col.id} action ${n} (${a.action}) has no undo: ${a.action === 'told' ? 'it was information' : 'a hold ends by itself when the holder lands, or by norn collide allow'}`, 3);
  if (a.action !== 'ask') { const r = applyRefusal(flags.as, a.action, col.data.kind, col.data.grade, pol); if (r) throw new RunRefused(r, 3); }
  if (a.action === 'narrow') {   // only while the Scope line is the one narrow wrote and no run started from the brief since
    const text = fs.existsSync(a.args.brief) ? fs.readFileSync(a.args.brief, 'utf8') : '', lines = text.split(/\r?\n/), at = lines.findIndex(l => SCOPE_LINE.test(l));
    if (lines[at] !== a.args.after) throw new RunRefused(`${fwd(a.args.brief)}'s Scope line changed since the narrow: it stays as it is`, 3);
    const same = f => !!f && path.resolve(f).toLowerCase() === path.resolve(a.args.brief).toLowerCase();
    const ran = Object.values(loadState(state).items).find(r => r.kind === 'run' && same(r.data?.brief) && r.history.some(h => h.ev === 'start' && h.ts >= a.at));   // ts are whole seconds: a start in the narrow's second counts
    if (ran) throw new RunRefused(`${ran.id} started from the narrowed brief: it ran under that Scope, so the brief stays as it is`, 3);
    lines[at] = a.args.before;
    const k = lines.indexOf(a.args.note);
    if (k >= 0) lines.splice(k, 1);
    fs.writeFileSync(a.args.brief, lines.join(text.includes('\r\n') ? '\r\n' : '\n'));
  }
  if (a.action === 'part' && a.args.linked && loadRoadmap(state).items[a.args.item]?.links.includes(`lane:${a.args.lane}`)) setLink(state, a.args.item, `lane:${a.args.lane}`, false, flags.as);
  if (a.action === 'ask' && a.args.q && loadState(state).items[a.args.q]?.state === 'open') record(state, { kind: 'question', ev: 'withdraw', id: a.args.q, by: flags.as, data: { why: flags.why } });
  undone();
  out(`${col.id}: ${{ allow: `allow ${a.args?.pair} withdrawn - the judge holds the pair again from the next fill`, wait: `wait withdrawn - lane ${a.args.waiter} is no longer held for lane ${a.args.holder}`,
    narrow: `${fwd(a.args.brief)}: the old Scope line is back`, part: `lane ${a.args.lane} is no longer a part of lane ${a.args.of}'s item${a.args.linked ? ` (lane:${a.args.lane} unlinked from ${a.args.item})` : ''}`,
    ask: `the ask for ${a.args.want} is withdrawn${a.args.q ? ` (${a.args.q})` : ''}` }[a.action]}`);
  return 0;
}

// lane-outputs item 9 (runasks.mjs): a run's end posts its notes' owner asks by itself; this posts them for runs that ended before
// (the sweep starts its clock when it first runs) - one question per ask, an ask already asked (same lane + title) skipped
const ASKS_USAGE = 'norn asks scan (--lane L | --run RUN-n) [--dry] [--as checkin|controller]    [--project F | --state D]';
function asksCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (k === 'dry') { flags.dry = true; continue; }
      if (!['project', 'state', 'as', 'lane', 'run'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    if (pos[0] !== 'scan' || pos.length > 1) throw new RunError(pos.length ? `unknown subcommand ${pos[0]}` : 'a subcommand is required');
    if (!flags.lane === !flags.run) throw new RunError('pass one of --lane L or --run RUN-n');
    const { state } = where(flags, env);
    const xs = scanAsks(state, { lane: flags.lane ?? null, run: flags.run ?? null, dry: !!flags.dry, by: flags.as || env.META_ROLE || 'checkin' });
    for (const x of xs) for (const q of x.posted) out(`${x.run} ${q.id ?? (flags.dry ? 'would ask' : 'REFUSED')}: ${q.title}${q.refused ? ` (${q.refused})` : ''}`);
    if (!xs.length) out('nothing new to ask');
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, ASKS_USAGE);
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// RM-28 S1 (proposals.mjs): a planner run's DONE = a proposal; the tick queues its stages in turn (tickProposals). rule steers one stage:
// queue (launch its brief now, --item = the planner's roadmap item) / later (a child roadmap item, horizon next) / drop - each ONE decision.
const PROPOSAL_USAGE = 'norn proposal [list] [--json] [--all (also the decided ones)] | rule RUN-n S<k> queue|later|drop [--as owner|dashboard|checkin]    [--project F | --state D]';
function proposalCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (['json', 'all'].includes(k)) { flags[k] = true; continue; }
      if (!['project', 'state', 'as'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    const { state } = where(flags, env);
    const props = o => proposalsOf(loadState(state).items, loadRoadmap(state), o);
    if (!pos.length || pos[0] === 'list') {
      if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
      const xs = props({ all: !!flags.all });
      out(flags.json ? JSON.stringify(xs, null, 1) : renderProposals(xs));
      return 0;
    }
    if (pos[0] !== 'rule') throw new RunError(`unknown subcommand ${pos[0]}`);
    const [, run, key, pick] = pos;
    if (!run || !key || !PICKS.includes(pick) || pos.length > 4) throw new RunError('rule needs RUN-n S<k> queue|later|drop');
    const by = flags.as || env.META_ROLE;
    if (!by) throw new RunError('no role: pass --as <role>');
    const { p, s, why } = openStage(props({ all: true }), run, key);
    if (why) throw new RunError(why);
    let ref = null;
    if (pick === 'queue') {   // the normal launcher: Ready lines, --item, the queue's caps and slots; its refusal is the answer
      const lines = [], loc = [...(flags.project ? ['--project', flags.project] : []), ...(flags.state ? ['--state', flags.state] : [])];
      const code = runCmd([...queueArgv(p, s), ...loc], env, l => lines.push(l), l => lines.push(l));
      const m = lines.join('\n').match(new RegExp(`\\b(?:QUEUED|STARTED) (${NID('RUN')})`));
      if (code !== 0 || !m) { for (const l of lines) err(l); throw new RunError(`${run} ${s.key}: the launch was refused (exit ${code}); nothing recorded`); }
      ref = m[1];
      for (const l of lines) out(l);
    }
    if (pick === 'later') {
      if (!p.item) throw new RunError(`${run} belongs to no open roadmap item (none links run:${run} or lane:${p.lane}): link one (norn road link RM-n run:${run}), or queue / drop`);
      ref = record(state, laterItem(p, s, by), { views: false }).id;
      out(`${ref} ${p.lane} ${s.key} under ${p.item}, horizon next`);
    }
    const d = record(state, pickDecision(p, s, pick, by, ref));
    out(`${d.id} ${run} ${s.key}: ${pick}${ref ? ` -> ${ref}` : ''}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, PROPOSAL_USAGE);
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

const ROAD_USAGE = 'norn road show [RM-n] [--json] | list [--json] | audit [--json] (exit 1 while Unplaced is not empty) | add --title T (--theme RM-n | --kind theme) [--from DIR-n] [--after RM-n | --first] '
  + '[--horizon now|next|later] [--note N] [--links kind:id,..] [--stages "S1 a;S2 b"] | edit RM-n [--title T] [--note N] [--horizon now|next|later|none] [--stages "a;b"] [--caveat C|none] [--proof look|none] [--views "a,b"] '
  + '| verdict RM-n pass|fail --image <sheet> (a look item: the picture verdict the merge queue waits for) | move RM-n [--theme RM-n] [--after RM-n | --first] [--ref DEC-n|DIR-n] | link RM-n kind:id.. | unlink RM-n kind:id.. | drop RM-n --why W --ref DEC-n|DIR-n | reopen RM-n --why W '
  + '| apply plan.json | import --legacy FILE [--sections 1,2,..|title,..] [--out plan.json] [--json] (a dry run: the plan of a hand-kept catalogue for review; exit 1 = no row placed)    [--project F | --state D] [--as role]    (links: dir: dec: q: lane: run: dlv: ep: branch: sha: doc:)';
const ROAD_FLAGS = ['project', 'state', 'as', 'title', 'kind', 'theme', 'from', 'after', 'first!', 'horizon', 'note', 'links', 'stages', 'caveat', 'ref', 'why', 'json!', 'legacy', 'sections', 'out', 'proof', 'views', 'image'];

function roadCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = ROAD_FLAGS.find(x => x.replace(/!$/, '') === a.slice(2));
      if (!k) throw new RunError(`unknown flag ${a}`);
      if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { project, state } = where(flags, env);
    const P = project || {};
    const [sub, id, ...more] = pos;
    const tree = () => buildTree({ stateDir: state, project: P });
    const view = tr => {
      const p = roadmapViewPath(state, P);
      if (writeRoadmapView(state, tr || tree(), p) === 'refused') err(`warning: ${p} was edited by hand - not rewritten (the roadmap view refuses hand edits; edit with norn road)`);
    };
    // META-ROADMAP S4 (SPEC sec. 5): a hand-kept catalogue -> a plan for review; nothing is recorded (apply it with norn road apply)
    if (sub === 'import') {
      if (!flags.legacy) throw new RunError('import needs --legacy <file> (a hand-kept catalogue: the rows of its Status-column tables)');
      if (id) throw new RunError(`unexpected ${id}`);
      const plan = importLegacy(state, { project: P, file: flags.legacy, sections: (flags.sections || '').split(',').map(x => x.trim()).filter(Boolean) });
      if (flags.out) fs.writeFileSync(flags.out, JSON.stringify(plan, null, 1) + '\n');
      out(flags.json ? JSON.stringify(plan, null, 1) : renderImport(plan) + (flags.out ? `\n\nplan: ${flags.out} - review it, then: norn road apply ${flags.out} --as migration` : ''));
      return plan.count ? 0 : 1;
    }
    if (['show', 'list', 'audit'].includes(sub)) {
      if (sub !== 'show' && id) throw new RunError(`unexpected ${id}`);
      const tr = tree();
      if (sub === 'show' && id) {
        const n = findNode(tr, id);
        if (!n) throw new RunError(`${id} does not exist`);
        out(flags.json ? JSON.stringify(n, null, 1) : renderItem(n).join('\n'));
        return 0;
      }
      if (sub === 'show') { out(flags.json ? JSON.stringify(tr, null, 1) : renderTree(tr)); return 0; }
      if (sub === 'list') {
        const xs = itemsOf(tr);
        if (flags.json) out(JSON.stringify(xs.map(({ children, ...n }) => n), null, 1));
        else for (const n of xs) out(`${n.id}  ${n.status}  ${n.phase}  ${n.progress.done}/${n.progress.total}  ${n.title}`);
        return 0;
      }
      view(tr);   // audit: each major tick refreshes the generated view with the derived status
      out(flags.json ? JSON.stringify(auditOf(tr), null, 1) : renderAudit(tr));
      return tr.unplaced.length ? 1 : 0;
    }
    const W = ['add', 'edit', 'move', 'link', 'unlink', 'drop', 'reopen', 'apply', 'verdict'];
    if (!W.includes(sub)) throw new RunError(sub ? `unknown subcommand ${sub}` : 'missing subcommand');
    const by = flags.as || env.META_ROLE;
    if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
    const list = v => (v ? v.split(',').map(x => x.trim()).filter(Boolean) : []);
    const stages = v => v.split(';').map(x => x.trim()).filter(Boolean);
    const none = v => (v === 'none' ? null : v);
    const put = (ev, rid, data) => record(state, { kind: 'item', ev, id: rid, by, data }, { views: false });
    if (sub === 'apply') {
      if (!id) throw new RunError('apply needs a plan.json');
      if (more.length) throw new RunError(`unexpected ${more[0]}`);
      let plan;
      try { plan = JSON.parse(fs.readFileSync(id, 'utf8')); } catch (e) { throw new RunError(`${id}: ${e.message}`); }
      const { events, links, counts } = planEvents(plan, by);
      checkLinks(state, links, { project: P });
      const home = homeOf(state);   // ROAD-LINK-FORM: a plan's creates are this home's new items, so each lane link is stored in its one form
      for (const e of events) if (e.data.links) e.data.links = e.data.links.map(t => linkForm(t, null, home));
      record(state, events, { views: false });
      out(`applied ${counts.theme + counts.item} nodes (${counts.theme} theme${counts.theme === 1 ? '' : 's'}, ${counts.item} item${counts.item === 1 ? '' : 's'})`);
      view();
      return 0;
    }
    if (sub === 'add') {
      if (id) throw new RunError(`unexpected ${id}`);
      const links = list(flags.links);
      let title = flags.title;
      if (flags.from) {
        const d = loadState(state).items[flags.from];
        if (!d || d.kind !== 'directive') throw new RunError(`--from ${flags.from}: no such directive`);
        title ||= String(d.data.text).replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!links.includes('dir:' + flags.from)) links.unshift('dir:' + flags.from);
      }
      const data = { title, kind: flags.kind || 'item', ...(flags.theme ? { parent: flags.theme } : {}), ...(flags.first ? { after: null } : flags.after ? { after: flags.after } : {}),
        ...(flags.horizon ? { horizon: none(flags.horizon) } : {}), ...(flags.note ? { note: flags.note } : {}), links, ...(flags.stages ? { stages: stages(flags.stages) } : {}) };
      data.links = checkLinks(state, links, { project: P });   // ROAD-LINK-FORM: the stored form (lane:<this home>/x = lane:x)
      out(put('create', undefined, data).id);
      view();
      return 0;
    }
    if (!id) throw new RunError(`${sub} needs an RM-n`);
    if (sub === 'verdict') {   // META-CATCH S2: the look verdict (pass | fail + the image looked at); Norn checks the image exists, never what it shows
      if (more.length !== 1 || !['pass', 'fail'].includes(more[0])) throw new RunError('verdict needs pass or fail: norn road verdict RM-n pass|fail --image <sheet>');
      if (!flags.image) throw new RunError('verdict needs --image <the sheet looked at>');
      if (!fs.existsSync(flags.image)) throw new RunError(`--image ${flags.image}: no such file`);
      put('verdict', id, { verdict: more[0], image: path.resolve(flags.image).replace(/\\/g, '/') });
      out(`${id} verdict ${more[0]}`);
      return 0;
    }
    if (sub === 'link' || sub === 'unlink') {
      const terms = [...more, ...list(flags.links)];
      // ROAD-LINK-FORM: link and unlink store / match the one form on this item (its home's typing; another home's lane keeps its prefix)
      put(sub, id, { links: sub === 'link' ? checkLinks(state, terms, { project: P, item: id }) : terms.map(t => linkForm(t, id, homeOf(state))) });
    } else {
      if (more.length) throw new RunError(`unexpected ${more[0]}`);
      if (sub === 'edit') {
        const data = {};
        for (const k of ['title', 'note']) if (flags[k] !== undefined) data[k] = flags[k];
        if (flags.horizon !== undefined) data.horizon = none(flags.horizon);
        if (flags.caveat !== undefined) data.caveat = none(flags.caveat);
        if (flags.stages !== undefined) data.stages = stages(flags.stages);
        if (flags.proof !== undefined) data.proof = none(flags.proof);   // META-CATCH S2: none clears the views with it
        if (flags.views !== undefined) data.views = list(flags.views);
        put('edit', id, data);
      }
      if (sub === 'move') {
        put('move', id, { ...(flags.theme ? { parent: flags.theme } : {}), ...(flags.first ? { after: null } : flags.after ? { after: flags.after } : {}), ...(flags.ref ? { ref: flags.ref } : {}) });
      }
      if (sub === 'drop') { if (flags.ref) checkLinks(state, refTerm(flags.ref), { project: P }); put('drop', id, { why: flags.why, ...(flags.ref ? { ref: flags.ref } : {}) }); }
      if (sub === 'reopen') put('reopen', id, { why: flags.why });
    }
    out(`${id} ${sub}`);
    view();
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof RoadmapError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, ROAD_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- META-ADOPT A1: norn adopt (scan, the facts-only draft, review, apply; engine/lib/adopt.mjs, records kind proposal) ----------
const ADOPT_USAGE = 'norn adopt scan [--root <repo> | --project P] [--json] (writes nothing) | draft --project P (--read [--executor X] [--model M] [--wait] | --no-read) [--answer k=v ..] '
  + '| show --project P [--part <id>] [--json] | approve <part> [--off <line,..>] [--on <line,..>] [--pick <line>] [--edit <file.json: { line: text }>] --project P | skip <part> --project P | apply --project P [--dry-run] '
  + '| close --project P --why "..."    [--as role]  (parts: profile, commands, rules, instructions, roadmap, first; answers: ' + ANSWER_KEYS.join(', ')
  + '; --read = one read-only agent run, capped, ingested at its end; --no-read = the free facts-only draft)';
const ADOPT_FLAGS = ['project', 'state', 'as', 'root', 'json!', 'no-read!', 'read!', 'wait!', 'part', 'off', 'on', 'pick', 'edit', 'why', 'dry-run!', 'answer*', 'executor', 'model'];

async function adoptCmd(argv, env, out, err) {
  try {
    const flags = { answer: [] }, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = ADOPT_FLAGS.find(x => x.replace(/[!*]$/, '') === a.slice(2));
      if (!k) throw new RunError(`unknown flag ${a}`);
      if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      if (k.endsWith('*')) flags[a.slice(2)].push(argv[++i]); else flags[a.slice(2)] = argv[++i];
    }
    const [sub, part, ...more] = pos;
    if (more.length) throw new RunError(`unexpected ${more[0]}`);
    if (sub === 'scan') {
      if (part) throw new RunError(`unexpected ${part}`);
      const sp = flags.root ? splitRepo(flags.root) : null, pr = !flags.root && (flags.project || env.META_PROJECT) ? where(flags, env).project : null;
      const root = sp?.root || flags.root || pr?.root;
      if (!root) throw new RunError('scan needs --root <repo> or --project P');
      const f = scan(root, { subdir: sp ? sp.subdir : subdirOf(pr) });
      if (flags.json) { out(JSON.stringify(f, null, 1)); return 0; }
      printFacts(f, out);
      for (const q of interviewOf(f)) out(`question ${q.id}: ${q.text} (--answer ${q.id}=...; ${q.why})`);
      out(`scan took ${f.scan_ms} ms; nothing was written`);
      return 0;
    }
    const W = ['draft', 'show', 'approve', 'skip', 'apply', 'close'];
    // META-ADOPT A5: `norn adopt <repo>` / `norn adopt --project P` with no verb = the guided chain of the verbs (SPEC sec. 5)
    if (!W.includes(sub) && (sub ? !part && fs.existsSync(sub) && fs.statSync(sub).isDirectory() : !!flags.project)) {
      let pf = flags.project;
      if (sub) { pf = projectAtRoot(sub, env)?.config; if (!pf) throw new RunError(`${fwd(path.resolve(sub))} is not a project yet: norn init ${sub} (setup when needed, project new, then this chain)`); }
      return await adoptGuided(pickProject({ project: pf }, env), flags, env, out, err);
    }
    if (!W.includes(sub)) throw new RunError(sub ? `unknown subcommand ${sub}` : 'missing subcommand');
    const { project, state, locks } = where(flags, env);
    if (sub === 'show') {
      const p = proposalOf(state);
      if (flags.json) out(JSON.stringify(p, null, 1)); else out(renderProposal(p, { part: flags.part || part }).join('\n'));
      return 0;
    }
    const by = flags.as || env.META_ROLE;
    if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
    if (!project) throw new RunError(`adopt ${sub} needs --project (its project.json is where approved parts go)`);
    if (sub === 'draft') {
      if (part) throw new RunError(`unexpected ${part}`);
      if (flags['no-read'] && flags.read) throw new RunError('--read or --no-read, not both');
      const answers = {};
      for (const a of flags.answer) { const i = a.indexOf('='); if (i < 1) throw new RunError(`--answer ${a}: want key=value`); answers[a.slice(0, i)] = a.slice(i + 1); }
      if (!flags['no-read']) {
        // META-ADOPT A2: the read starts only on an explicit choice that states the executor, the cap, the cost and who sees the files
        const pick = flags.executor ? { executor: flags.executor } : readExecutor(project);
        const launch = runSpec({ executor: pick.executor, lane: 'adopt', model: flags.model || pick.model, effort: pick.effort, worktree: project.root, brief: '-', 'no-tick': true }, env, { project, state, locks });
        delete launch.brief; delete launch.notes;
        if (!flags.read) { err('error: choose: ' + consentLine(launch)); return 2; }
        const r = readStart(state, { project, by, answers, launch });
        out(`${r.id} read ${r.run} started: ${launch.executor} ${launch.model ?? ''}, read-only, lane adopt; its answer is checked and drafted when it ends (norn adopt show)`);
        if (!flags.wait) return 0;
        const w = readWait(state, { id: r.id, run: r.run });
        if (!w.source) { out(`${r.id}: ${w.run} not ingested yet${w.why ? ` (${w.why})` : ''}`); return 1; }
        out(/^RUN-/.test(w.source) ? `${r.id} drafted from ${w.source}` : `${r.id}: the read gave no valid draft (${w.run}): drafted facts-only - ${proposalOf(state).draft.note}`);
        out(renderProposal(proposalOf(state)).slice(-1)[0]);
        return 0;
      }
      const r = adoptStart(state, { project, by, answers });
      out(`${r.id} ${r.created ? 'opened' : 're-drafted'} from the facts: ${r.parts.map(x => `${x.id} ${x.lines.length}`).join(', ')}`);
      out(renderProposal(proposalOf(state)).slice(-1)[0]);
      return 0;
    }
    if (sub === 'approve' || sub === 'skip') {
      if (!part) throw new RunError(`${sub} needs a part`);
      let edits;
      if (flags.edit) { try { edits = JSON.parse(fs.readFileSync(flags.edit, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new RunError(`--edit ${flags.edit}: ${e.message}`); } }
      const r = adoptDecide(state, { part, verdict: sub, by, ...(edits ? { edits } : {}), ...(flags.off ? { off: flags.off.split(',').map(x => x.trim()).filter(Boolean) } : {}), ...(flags.on ? { on: flags.on.split(',').map(x => x.trim()).filter(Boolean) } : {}), ...(flags.pick ? { pick: flags.pick } : {}) });
      out(`${r.id} ${part}: ${sub === 'approve' ? 'approved' : 'skipped'}`);
      return 0;
    }
    if (part) throw new RunError(`unexpected ${part}`);
    if (sub === 'close') { if (!flags.why) throw new RunError('close needs --why'); out(`${adoptClose(state, { why: flags.why, by }).id} closed`); return 0; }
    const r = await adoptApply(state, { project, by, dryRun: !!flags['dry-run'], metaRoot: metaRoot(env) });
    for (const l of r.lines) out((r.dryRun ? 'would write ' : '') + l);
    if (!r.dryRun) out(`${r.id} ${r.complete ? 'applied' : 'partly applied (parts left to review: norn adopt show)'}`);
    if (!r.dryRun) for (const l of rehearsalLines(project, project.file, proposalOf(state), { applied: true })) out(l);
    return 0;
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }   // META-ADOPT A2: the read's start met a full cap / a held lock
    if (e instanceof RunError || e instanceof AdoptError || e instanceof RoadmapError || e instanceof ConfigError || e instanceof LaneError || (e instanceof RecordError && e.code === 2)) {
      return fail(err, e.message, shapeUsage(e, ADOPT_USAGE));
    }
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

/** OOTB-R2 N-2: the free rehearsal + the real run of the first lane (the 'first' part's first new line that is not unticked) -> lines */
function rehearsalLines(project, pf, P, { applied }) {
  const fp = P?.parts?.find(x => x.id === 'first');
  if (!fp || (applied ? !fp.applied : fp.status === 'skipped')) return [];
  const fl = fp.lines.find(l => !l.already && !(fp.decision?.off || []).includes(l.id));
  if (!fl) return [];
  const lane = laneNameOf(fl.text), at = lanePaths(project, lane), when = applied ? '' : ' (after norn adopt apply)';
  return [`first lane ${lane}${when}: rehearse it for free: norn run --executor fake --lane ${lane} --brief ${fwd(at.brief)} --project ${fwd(pf)} --wait`,
    `then the real run: norn run --executor claude --lane ${lane} --brief ${fwd(at.brief)} --project ${fwd(pf)} (or Start the run in norn dash)`];
}

// ---------- META-ADOPT A5: the guided chain (norn adopt <repo>) and norn init (setup + project new + the chain; SPEC meta-adopt sec. 5) ----------
function printFacts(f, out) {
  out(`${f.root}: ${f.path} (${f.path_why})`);
  out(`commands: ${f.commands.map(c => `${c.id} ${c.cmd} [${c.source}${c.ci ? '; CI ' + c.ci : ''}]`).join('; ') || 'none found'}`);
  out(`plans: ${f.plans.map(x => `${x.file} (${x.items} items)`).join(', ') || 'none'}; agent files: ${f.agent_files.map(x => x.file).join(', ') || 'none'}; branches in flight: ${f.branches.filter(b => !b.merged).length}`);
}
/** the registered project whose root is this repo -> { name, config } | null */
// the project of a folder: its root (+ subdir for a monorepo project) is that folder
function projectAtRoot(root, env) {
  const want = fwd(path.resolve(root)).replace(/\/+$/, ''), same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  for (const p of registeredProjects(env)) { try { if (same(projectHome(loadProject(p.config)).replace(/\/+$/, ''), want)) return p; } catch { /* a broken project: not this one */ } }
  return null;
}
const guidedInteractive = (flags, env) => !flags['non-interactive'] && (!!process.stdin.isTTY || env.META_INTERACTIVE === '1');
/**
 * The guided chain over the verbs (scan -> answers -> the read or the facts -> each part -> apply), one question at a time. An open
 * proposal is resumed, never re-drafted. Not interactive: it drafts and names the review commands; nothing is approved for the human,
 * except the profile the human named with --profile. Every step is the verb a terminal, the dashboard or MCP calls.
 */
async function adoptGuided(pf, flags, env, out, err, { ask = readLineSync } = {}) {
  const interactive = guidedInteractive(flags, env), by = flags.as || env.META_ROLE || 'owner';
  const verb = args => adoptCmd([...args, '--project', pf, '--as', by], env, out, err);
  const project = loadProject(pf), state = project.state;
  const facts = scan(project.root, { subdir: subdirOf(project) });
  printFacts(facts, out);
  let P = fs.existsSync(state) ? proposalOf(state) : null;
  if (P?.state === 'open' && P.draft) out(`${P.id} is open: resuming its review (norn adopt close --project ${fwd(pf)} --why "..." drops it)`);
  else {
    const answers = {};
    for (const a of flags.answer || []) { const i = a.indexOf('='); if (i < 1) throw new RunError(`--answer ${a}: want key=value`); answers[a.slice(0, i)] = a.slice(i + 1); }
    if (interactive) for (const q of interviewOf(facts)) {
      if (answers[q.id] !== undefined) continue;
      out(`${q.text} (${q.why}; blank = skip)`);
      const l = ask();
      if (l && l.trim()) answers[q.id] = l.trim();
    }
    let read = !!flags.read;
    if (!flags.read && !flags['no-read'] && interactive) {
      const pick = flags.executor ? { executor: flags.executor } : readExecutor(project);
      out(`Read it and draft? ${consentLine(pick).replace(/\. Choose --read.*$/, '')}. [y = read it / N = draft from the facts only, free]`);
      read = /^y/i.test((ask() || '').trim());
    }
    const rc = await verb(['draft', ...Object.entries(answers).flatMap(([k, v]) => ['--answer', `${k}=${v}`]),
      ...(read ? ['--read', '--wait', ...(flags.executor ? ['--executor', flags.executor] : []), ...(flags.model ? ['--model', flags.model] : [])] : ['--no-read'])]);
    if (rc) return rc;
  }
  P = proposalOf(state);
  // --profile on the command line IS the human's pick of the money part (it is never drafted as decided)
  if (flags.profile && P.parts.find(x => x.id === 'profile')?.status === 'to review') { const rc = await verb(['approve', 'profile', '--pick', flags.profile]); if (rc) return rc; P = proposalOf(state); }
  if (!interactive) {
    out(`review: norn adopt show --project ${fwd(pf)}; then norn adopt approve | skip <part> --project ${fwd(pf)} for each part (${P.undecided.join(', ') || 'none left'}); then norn adopt apply --project ${fwd(pf)}`);
    out('or review it in a terminal (norn adopt <repo>) or in the dashboard (norn dash)');
    for (const l of rehearsalLines(project, pf, P, { applied: false })) out(l);
    return 0;
  }
  for (const x of P.parts.filter(y => y.status === 'to review')) {
    out(`--- ${x.title} (${x.id}) ---`);
    for (const l of renderProposal(P, { part: x.id }).filter(t => /^ {2}\S| {4}\S/.test(t) && !/^ {2}(note|summary|goal|checked|question|unsure):?\s/.test(t))) out(l);
    const ids = x.lines.map(l => l.id).join(' | ');
    for (;;) {
      out(x.pick ? `pick one: p <${ids}> | s = skip | blank = later` : `a = approve | a -<id,id> = approve with those lines off (${ids || 'no lines'}) | s = skip | blank = later`);
      const l = ask(), t = (l ?? '').trim();
      if (!t) break;
      let args = null;
      if (/^s$/i.test(t)) args = ['skip', x.id];
      else if (x.pick && /^p\s+\S+$/i.test(t)) args = ['approve', x.id, '--pick', t.split(/\s+/)[1]];
      else if (!x.pick && /^a(\s+-\S+)?$/i.test(t)) { const off = t.split(/\s+-/)[1]; args = ['approve', x.id, ...(off ? ['--off', off] : [])]; }
      if (args && !(await verb(args))) break;
    }
  }
  P = proposalOf(state);
  if (P.undecided.length) out(`left to review: ${P.undecided.join(', ')} (norn adopt <repo> again, or the dashboard)`);
  if (!P.parts.some(x => x.status === 'approved' && !x.applied)) return 0;
  out('Apply the approved parts now? (norn adopt apply --dry-run lists every write) [y/N]');
  if (!/^y/i.test((ask() || '').trim())) { out(`not applied: norn adopt apply --project ${fwd(pf)} when ready`); return 0; }
  return await verb(['apply']);   // apply prints the first lane's rehearsal (OOTB-R2 N-2)
}

const INIT_USAGE = 'norn init [<repo> (default: the current folder)] [--non-interactive] [--profile try-it|solo|heavy] [--cost cheap|balanced|quality] [--name N] '
  + '[--answer k=v ..] [--read [--executor X] [--model M] | --no-read] [--as role]    (setup when this machine has none, project new when the repo is not a project, '
  + 'then the guided norn adopt: scan, answers, the draft, each part, apply; --non-interactive stops after the draft and names the review commands)';
async function initCmd(argv, env, out, err) {
  const F = ['non-interactive!', 'profile', 'cost', 'name', 'answer*', 'read!', 'no-read!', 'executor', 'model', 'as'];
  try {
    const flags = { answer: [] }, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = F.find(x => x.replace(/[!*]$/, '') === a.slice(2));
      if (!k) throw new RunError(`unknown flag ${a}`);
      if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      if (k.endsWith('*')) flags[a.slice(2)].push(argv[++i]); else flags[a.slice(2)] = argv[++i];
    }
    if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
    if (flags.read && flags['no-read']) throw new RunError('--read or --no-read, not both');
    const repo = path.resolve(pos[0] || '.'), ni = flags['non-interactive'] ? ['--non-interactive'] : [];
    const pc = [...(flags.profile ? ['--profile', flags.profile] : []), ...(flags.cost ? ['--cost', flags.cost] : [])];
    if (!fs.existsSync(repo)) throw new RunError(`${fwd(repo)} does not exist`);
    const mf = path.join(metaRoot(env), 'local', 'machine.json'), fresh = !fs.existsSync(mf);
    if (fresh) {
      const rc = setup({ nonInteractive: !!flags['non-interactive'], askProjects: false, profile: flags.profile, cost: flags.cost, env, out, err });
      if (rc) return rc;
    }
    else out(`setup: done before (${fwd(mf)})`);
    let p = projectAtRoot(repo, env);
    if (p) out(`project ${p.name}: registered before (${fwd(p.config)})`);
    else {
      // the notify question was setup's when it ran just now: asked once
      const rc = projectNew({ root: repo, nonInteractive: !!flags['non-interactive'], name: flags.name, profile: flags.profile, cost: flags.cost, askNotify: !fresh, env, out, err });
      if (rc) return rc;
      p = projectAtRoot(repo, env);
      if (!p) throw new RunError(`project new registered no project for ${fwd(repo)}`);
    }
    return await adoptGuided(p.config, flags, env, out, err);
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }
    if (e instanceof RunError || e instanceof AdoptError || e instanceof ConfigError || e instanceof LaneError || e instanceof SetupError || (e instanceof RecordError && e.code === 2)) {
      return fail(err, e.message, shapeUsage(e, INIT_USAGE));
    }
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- META-GTP-MAIL: norn mail send | check [--inject] | ack | list (agent mail; engine/lib/mail.mjs) ----------
// ---------- META-GTP-CV piece 2: norn cv (the worker track record per routing key; read-only but for views/CV.md via `norn rec views`) ----------
// ---------- META-GUARD R1 item 2: norn usage - where the week's tokens went (per lane + stage, top 5 spenders, the context producers) ----------
const USAGE_USAGE = 'usage: norn usage [--week] [--json] [--sources] [--project project.json | --state D] [--machine F] [--budget F] [--now UTC]    (read-only; default the last 7 days to now, --week = the plan week since the budget reset; --sources reads every run\'s transcript for its context producers and the files it read)';
function usageCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (['--week', '--json', '--sources'].includes(a)) { flags[a.slice(2)] = true; continue; }
      if (!['--project', '--state', '--machine', '--budget', '--now'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const m = machineOf(flags, env);
    let targets;
    if (flags.project || flags.state) { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    else if (m.machine?.projects?.length) targets = m.machine.projects.map(p => { const project = loadProject(p.config, { meta: m.root }); return { project, state: project.state }; });
    else { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    const now = flags.now ? Date.parse(flags.now) : Date.now();   // the caller's clock (tests pin it)
    if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
    const B = withDefaults(m.budget || {});
    const u = usageWeek(targets.map(t => cvPart(t.project || {}, { state: t.state })), { now, week: !!flags.week, resetAt: B.reset, usdPerPct: B.usd_per_pct ?? null,
      projectsDir: projectsDirOf(m.machine, env), codexDir: path.join(env.USERPROFILE || env.HOME || '', '.codex', 'sessions'), sources: !!flags.sources, lean: true });
    out(flags.json ? JSON.stringify(u, null, 1) : formatUsageWeek(u));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, USAGE_USAGE);
    throw e;
  }
}

// ---------- code-tokens S6: norn tokens check - the counter against the counts in the runs' transcripts (a report: exit 0, writes nothing) ----------
const TOKENS_USAGE = 'usage: norn tokens check [--project P | --state D] [--days N] [--json] [--machine F] [--now UTC]    (read-only; default the last 14 days)';
const pctS = v => (v === null ? '-' : (v * 100).toFixed(1) + ' %'), pctT = v => (v === null ? '-' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + ' %');
function tokensCmd(argv, env, out, err) {
  try {
    const flags = {};
    if (argv[0] !== 'check') throw new RunError(argv[0] ? `unexpected ${argv[0]}` : 'tokens needs check');
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--project', '--state', '--days', '--machine', '--now'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const days = flags.days === undefined ? 14 : Number(flags.days);
    if (!(days > 0)) throw new RunError(`--days ${flags.days}: want a number > 0`);
    const now = flags.now ? Date.parse(flags.now) : Date.now();
    if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
    const { state } = where(flags, env), m = machineOf(flags, env);
    const files = sessionTranscripts(state, loadState(state).items, { projectsDir: projectsDirOf(m.machine, env), now, days });
    const turns = files.flatMap(turnsOf), c = checkOf(turns), w = c.verdict === 'drift' ? refit(turns) : null;
    if (flags.json) { out(JSON.stringify({ days, transcripts: files.length, ...c, refit: w, weights: TOKEN_WEIGHTS, version: TOKENS_V }, null, 1)); return 0; }
    out(`${files.length} transcripts of the last ${days} days, ${turns.length} turns (counter ${TOKENS_V})`);
    out(`${'model'.padEnd(26)} ${'turns'.padStart(6)} ${'total error'.padStart(12)} ${'median'.padStart(8)} ${'90th'.padStart(8)}`);
    for (const [k, r] of [...Object.entries(c.models), ['all', c.all]])
      out(`${k.padEnd(26)} ${String(r.turns).padStart(6)} ${pctT(r.total).padStart(12)} ${pctS(r.median).padStart(8)} ${pctS(r.p90).padStart(8)}${r.drift ? '  drift' : ''}`);
    if (c.verdict === null) out(`the sample is too small for a verdict: ${turns.length} turns, ${CHECK.min_turns} wanted (try --days)`);
    else if (c.verdict === 'hold') out(`the weights hold (total within ${CHECK.total_pct} %, median within ${CHECK.median_pct} %)`);
    else {
      out(`DRIFT: the counter is off beyond ${CHECK.total_pct} % in total or ${CHECK.median_pct} % per turn at the median`);
      out('refit weights (now -> refit): ' + Object.keys(TOKEN_WEIGHTS).map(k => `${k} ${TOKEN_WEIGHTS[k]} -> ${w?.[k] === undefined ? '-' : w[k].toFixed(4)}`).join(', '));
      out('Changing them is a code change to engine/lib/tokens.mjs, with a new TOKENS_V; this check writes nothing.');
    }
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, TOKENS_USAGE);
    throw e;
  }
}

// ---------- worker-speed: norn speed - tok/s and the wall split of each ended worker run, by the number of workers running beside it ----------
const SPEED_USAGE = 'usage: norn speed [--hours N] [--json] [--project project.json | --state D] [--machine F] [--now UTC]    (read-only; default the last 24 h; no --project / --state = every project in machine.json)';
function speedCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--hours', '--project', '--state', '--machine', '--now'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const hours = flags.hours === undefined ? 24 : Number(flags.hours);
    if (!(hours > 0)) throw new RunError(`--hours ${flags.hours}: want a number > 0`);
    const now = flags.now ? Date.parse(flags.now) : Date.now();
    if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
    const m = machineOf(flags, env);
    let targets;
    if (flags.project || flags.state) { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    else if (m.machine?.projects?.length) targets = m.machine.projects.map(p => { const project = loadProject(p.config, { meta: m.root }); return { project, state: project.state }; });
    else { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    const parts = targets.map(t => ({ project: t.project?.name || path.basename(path.resolve(t.state)), items: Object.values(loadState(t.state).items) }));
    const rep = speedReport(parts, { now, hours, projectsDir: projectsDirOf(m.machine, env), cpu: readCpu({ file: cpuLogFile(m.root), from: now - (hours + 48) * 3600000, to: now }) });
    out(flags.json ? JSON.stringify(rep, null, 1) : formatSpeed(rep));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, SPEED_USAGE);
    throw e;
  }
}

// ---------- META-GUARD R1: norn guard - the live usage guard (runaway / over the hand-off line / tool spam), alarms as GRD records ----------
const GUARD_USAGE = 'usage: norn guard [--json]    (read-only: every live run vs its peers + the open GRD alarms)\n'
  + '       norn guard watch [--json]    (the tick runs it: raise a GRD record per new alarm, close those of ended runs)\n'
  + '       norn guard rule GRD-n --action let-run|mail|stop --why W [--as role]    (the check-in ruling; Norn never kills a run by itself)\n'
  + '       norn guard sources RUN-n [--json]    (a run\'s context growth by source: tool output by tool, its own text, injected text; the files it read most)\n'
  + '       [--project project.json | --state D] [--machine F]';
function guardCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--action', '--why', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const [verb, arg, extra] = pos;
    if (verb && !['watch', 'rule', 'sources'].includes(verb)) throw new RunError(`unexpected ${verb}`);
    if (extra || (!verb || verb === 'watch') && arg) throw new RunError(`unexpected ${extra || arg}`);
    const { project, state } = where(flags, env), p = project || {}, m = machineOf(flags, env), o = { projectsDir: projectsDirOf(m.machine, env) };
    if (verb === 'rule') {
      if (!new RegExp(`^${NID('GRD')}$`).test(arg || '')) throw new RunError('rule needs GRD-n');
      if (!GUARD_ACTIONS.includes(flags.action)) throw new RunError(`--action must be ${GUARD_ACTIONS.join(' | ')}`);
      if (!flags.why) throw new RunError('rule needs --why');
      record(state, { kind: 'guard', ev: 'rule', id: arg, by: flags.as || env.META_ROLE || 'controller', data: { action: flags.action, why: flags.why } });
      out(`${arg} ruled: ${flags.action}${flags.action === 'let-run' ? '' : flags.action === 'mail' ? ' (send it: NORN mail send --to RUN-n)' : ' (stop it: NORN stop RUN-n)'}`);
      return 0;
    }
    if (verb === 'sources') {
      const r = loadState(state).items[arg];
      if (!r || r.kind !== 'run') throw new RunError(`no run ${arg}`);
      const file = runTranscript(r, o), t = file ? transcriptTrace(file) : null, s = t ? contextSources(t) : null, files = t ? fileReads(t) : [];
      if (!s) throw new RunError(`${arg}: no transcript found`);
      const { ctx, ...v } = s;
      if (flags.json) { out(JSON.stringify({ run: arg, ...v, files_read: files, method: SOURCES_METHOD, files_method: FILES_METHOD }, null, 1)); return 0; }
      const pc = x => (x === null ? '-' : Math.round(x * 100) + ' %');
      out(`${arg}: ${s.turns} calls, cache reads ${mTok(s.cache_read)}; standing context ${mTok(s.standing.tokens)} = ${pc(s.standing.share)} of them`);
      for (const x of s.sources) out(`- ${x.key.replace(/^tool:/, 'tool ')}: ~${mTok(x.tokens)} tokens -> ${mTok(x.reread)} cache reads (${pc(x.share)})`);
      if (s.max) out(`largest tool result: ${s.max.tool} ~${mTok(s.max.tokens)} tokens (call ${s.max.at})`);
      out(SOURCES_METHOD);
      if (files.length) { out('files read most (the ten whose reads caused the most cache reads; --json: all):'); for (const z of files.slice(0, 10)) out(fileLine(z)); out(FILES_METHOD); }
      return 0;
    }
    if (verb === 'watch') {
      const r = guardWatch(state, p, { ...o, by: flags.as || env.META_ROLE || 'launcher' });
      if (flags.json) { out(JSON.stringify({ raised: r.raised, closed: r.closed, scan: r.scan }, null, 1)); return 0; }
      out(`guard: ${r.scan.runs.length} live run(s); raised ${r.raised.map(x => `${x.id} ${x.run} ${x.cls}`).join(', ') || 'none'}; closed ${r.closed.join(', ') || 'none'}`);
      return 0;
    }
    const sc = guardScan(state, p, o), open = openGuards(state);
    if (flags.json) out(JSON.stringify({ ...sc, open }, null, 1)); else out(formatGuard(sc, open));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, GUARD_USAGE));
    throw e;
  }
}

// code-tokens S5: a brief file's reading list priced against a hand-off line (k tokens) -> { ...price, handoff_k, line }, the price null
// when the brief has no list; null = no brief file / unreadable. A line, never a gate: it never throws into a launch or a report
function readPrice(brief, root, handoffK) {
  if (!brief || brief === '-') return null;
  try { const p = priceBrief(fs.readFileSync(brief, 'utf8'), { root }); return { ...p, handoff_k: handoffK, line: priceLine(p, handoffK) }; } catch { return null; }
}
const handoffOf = (policy, d) => ctxLimits(policy, ctxRole(d)).handoff_k;
// ---------- settings-models S4: norn models - the model catalogue of a state home (the live lists merged over the built-in list) ----------
const MODELS_USAGE = 'usage: norn models [--json] [--project P | --state D] [--machine F]    (the merged catalogue: per harness its source and the date of its list; per model offered yes / no / ? (not known))\n'
  + '       norn models refresh [--project P | --state D] [--machine F]    (ask each harness CLI of this machine for the models its login is offered - no prompt, no plan usage - and write <state home>/model-catalogue.json; the tick does it once a day)';
function modelsCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (pos.length > 1 || (pos.length && pos[0] !== 'refresh')) throw new RunError(`unexpected ${pos[pos.length - 1]}`);
    const home = path.dirname(path.resolve(where(flags, env).state));
    if (pos[0] === 'refresh') {
      if (flags.json) throw new RunError('--json goes with the list (norn models --json)');
      const r = refreshCatalogue(home, { machine: machineOf(flags, env).machine });
      const lines = sourceLines(r);
      for (const l of lines.length ? lines : ['no harness CLI on this machine (machine.json): the built-in list stands']) out(l);
      out(`written ${fwd(catalogueFile(home))}`);
      return Object.values(r.sources).some(s => !s.ok) ? 1 : 0;
    }
    const cat = loadCatalogue(home);
    if (flags.json) { out(JSON.stringify(cat, null, 1)); return 0; }
    const yn = v => (v === true ? 'yes' : v === false ? 'no' : '?');
    for (const h of [...new Set(cat.models.map(m => m.harness))]) {
      const s = cat.sources?.[h];
      out(`${h}: ${s?.at ? `live list of ${s.at.slice(0, 16).replace('T', ' ')}Z (${s.how})` : `built-in list of ${cat.built_in}`}${s && !s.ok ? ` - last refresh failed: ${s.error}` : ''}`);
      if (h === 'claude') out(`  aliases: ${Object.entries(cat.aliases?.claude || {}).map(([a, id]) => `${a} -> ${id}`).join(', ')}`);
      for (const m of cat.models.filter(x => x.harness === h)) out(`  ${m.id.padEnd(28)} ${m.label.padEnd(16)} offered ${yn(m.offered)}${m.visibility === 'hide' ? ' (hidden)' : ''}${m.upgrade ? ` (upgrade: ${m.upgrade})` : ''}`);
    }
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, MODELS_USAGE);
    throw e;
  }
}

// ---------- context-breakdown S4: norn context probe - the launch switches of PLAN 4.1 measured on this PC's Claude Code ----------
const CONTEXT_USAGE = 'usage: norn context use | setup | probe\n'
  + '       norn context use [--role R] [--project P] [--json]    (what each role called in the window; loaded, never called)\n'
  + '       norn context setup --role R [--keep-used] [--dry] [--as WHO] [--project P] [--json]    (the review of the Context page\'s "Review the setup": '
  + 'the change in words, the predicted turn 1 range, what has no switch; --keep-used: Keep what the runs used; without --dry a change is saved: '
  + 'project.json policy.launch + a "context setup" decision)\n'
  + '       norn context probe [--cwd D] [--exe F] [--project P | --state D] [--machine F] [--json]    (21 one-word Claude Code launches on Haiku, '
  + 'no session kept, about $0.03: what each switch of the launch policy takes off turn 1 on this CLI version; writes <state home>/context-probe.json. '
  + '--cwd: the folder the launches start in (default the project root, else this folder); --exe: the claude CLI (default machine.json claude.exe))';
function contextCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (['--json', '--keep-used', '--dry'].includes(a)) { flags[a.slice(2)] = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--exe', '--cwd', '--role', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (pos.length === 1 && pos[0] === 'use') return contextUse(flags, env, out);
    if (pos.length === 1 && pos[0] === 'setup') return contextSetup(flags, env, out, err);
    if (pos.length !== 1 || pos[0] !== 'probe') throw new RunError(pos.length ? `unexpected ${pos[pos.length - 1]}` : 'want: norn context probe | use | setup');
    const w = where(flags, env), home = path.dirname(path.resolve(w.state)), { machine } = machineOf(flags, env);
    const exe = flags.exe ? path.resolve(flags.exe) : machine?.claude?.exe;
    if (!exe || !fs.existsSync(exe)) throw new RunError(`no Claude Code CLI to probe (${exe || 'machine.json names no claude.exe'}): pass --exe`);
    const cwd = path.resolve(flags.cwd || w.project?.root || process.cwd()), emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'norn-probe-'));
    try {
      const r = contextProbe(home, { exe, cwd, emptyDir, claudeDir: machine?.claude?.config_dir });
      if (flags.json) out(JSON.stringify(r, null, 1)); else { for (const l of probeTable(r)) out(l); out(`written ${fwd(probeFile(home))}`); }
      return r.rows.some(x => !x.skipped && (x.exit || x.turn1 == null)) ? 1 : 0;
    } finally { fs.rmSync(emptyDir, { recursive: true, force: true }); }
  } catch (e) {
    if (e instanceof RunError) return fail(err, e.message, CONTEXT_USAGE, 2);
    throw e;
  }
}

// context-breakdown S6 (PLAN 4.3): `norn context use` (what each role called in the window, and what it loaded and never called) and
// `norn context setup --role r [--keep-used] [--dry]` (the review the Context page's "Review the setup" gives, from the same ctxsetup
// functions; without --dry a change is saved as the caller --as: project.json's policy.launch and one "context setup" decision, as the page)
/** the measured items the Context page shows: the dashboard's kept view (instructions-view.json), so the command prints the page's numbers;
 *  no view kept yet (no dashboard ran on this state): measured now from the runs' transcripts */
function ctxMeasured(w, machine) {
  try { const b = JSON.parse(fs.readFileSync(insViewFile(w.state), 'utf8')); if (b?.v?.measured) return { m: b.v.measured, from: `the Context view of ${b.at}` }; } catch { /* no view kept: measured now */ }
  return { m: measuredStanding(w.project || { state: w.state }, { machine, home: machine?.home }), from: 'measured now' };
}
function contextUse(flags, env, out) {
  const w = where(flags, env), { machine } = machineOf(flags, env), { m, from } = ctxMeasured(w, machine);
  if (flags.role && !PROFILE_ROLES.includes(flags.role)) throw new RunError(`--role must be one of ${PROFILE_ROLES.join(', ')}`);
  const roles = (flags.role ? [flags.role] : PROFILE_ROLES).filter(r => m?.items?.[r]);
  if (flags.json) { out(JSON.stringify({ from, roles: Object.fromEntries(roles.map(r => [r, m.items[r]])) }, null, 1)); return 0; }
  out(`from ${from}`);
  if (!roles.length) out('no role measured in the window');
  for (const r of roles) {
    const x = m.items[r], n = x.use?.runs ?? 0, used = (x.items || []).filter(i => i.called_in > 0).sort((a, b) => b.called_in - a.called_in || b.calls - a.calls);
    out(`${r}: ${x.runs} runs, ${n} ended · called ${used.length} item(s)`);
    for (const i of used) out(`  ${i.kind} ${i.name}: called in ${i.called_in} of ${n} runs, ${i.calls} call(s) · ${i.tokens} tokens`);
    for (const c of x.use?.cells || []) out(`  loaded, never called (${c.profile}, ${c.runs} runs): ${c.never_tokens} tokens per run · $${(c.usd_week ?? 0).toFixed(2)} / week · ${c.never.map(i => `${i.name} ${i.tokens}`).join(', ') || 'none'}`);
  }
  return 0;
}
function contextSetup(flags, env, out) {
  const role = flags.role;
  if (!PROFILE_ROLES.includes(role)) throw new RunError(`--role must be one of ${PROFILE_ROLES.join(', ')}`);
  const w = where(flags, env);
  if (!w.project?.file) throw new RunError('norn context setup needs --project: its project.json is what a save writes');
  const { machine } = machineOf(flags, env), { m, from } = ctxMeasured(w, machine), claudeDir = machine?.claude?.config_dir;
  const proj = JSON.parse(fs.readFileSync(w.project.file, 'utf8')), policy = proj.policy ?? {};
  const part = m?.items?.[role] ?? null, cells = (m?.roles || []).find(r => r.key === role)?.cells ?? [];
  const keep = flags['keep-used'] ? keepUsed({ part, policy, role }) : null;
  if (keep?.none) { if (flags.json) out(JSON.stringify({ none: keep.none, runs: keep.runs, from })); else { out(`from ${from}`); out(keep.none); } return 1; }
  const r = setupOf({ part, cells, policy, role, profile: profileOf(policy, role, { claudeDir }), ticks: keep });
  let saved = null;
  if (!flags.dry && r.changed) {
    atomicWrite(w.project.file, JSON.stringify({ ...proj, policy: r.next }, null, 2) + '\n');
    const sig = pol => launchSig(profileOf(pol, role, { claudeDir }), memoryOf(pol, role));
    saved = record(w.state, setupDecision(r, { sigBefore: sig(policy), sigAfter: sig(r.next), by: flags.as || env.META_ROLE || 'owner' })).id;
  }
  if (flags.json) out(JSON.stringify({ ...r, next: undefined, say: setupLines(r), why: keep?.why ?? null, from, saved }, null, 1));
  else {
    out(`from ${from}`); for (const l of setupLines(r)) out(l); if (keep?.why) out(keep.why);
    out(saved ? `saved ${fwd(w.project.file)} · ${saved} (Undo: Context > Review the setup)` : r.changed ? 'dry: nothing written' : 'nothing to save');
  }
  return 0;
}

// ---------- WORK-SIZING S1 (RM-25): norn size - the sessions of a lane stage, their size against the marks they ran under, a verdict ----------
const SIZE_USAGE = 'usage: norn size [RUN-n | --lane L [--stage STAGE]] [--json] [--project project.json | --state D] [--machine F]    (read-only: RUN-n = the stage of that run; '
  + 'no --stage = the lane\'s last stage)\n       norn size --brief F [--agent A] [--model M] [--json] [--project project.json]    (read-only: one brief priced, no run; '
  + 'its relative paths against the current folder)\n'
  + 'reading list: the paths under a brief\'s "## Read first" / "## Read next" heading (path or path:from-to), each priced as the Read tool hands '
  + 'it over, the file whole or the named lines, against the hand-off line of the run\'s role (policy.context; --agent / --model pick it for --brief). '
  + 'Shown per session (the brief as it is on disk now, its paths against the run\'s worktree) beside the measured floor, first edit and peak; '
  + 'norn run prints it at a launch. It prices the list read whole once: it knows nothing of what else the run reads, nor how often a file is read '
  + 'again. A folder, a missing file or a binary is not priced; at most the first 200 entries. A line, never a gate: nothing is refused or stored. '
  + 'Counted as: ' + TOKEN_METHOD;
function sizeCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--lane', '--stage', '--project', '--state', '--machine', '--brief', '--agent', '--model'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (flags.brief) {   // code-tokens S5: one brief priced before any run, for a controller still writing it
      if (pos.length || flags.lane || flags.stage) throw new RunError('--brief prices one brief: no RUN-n, --lane or --stage with it');
      if (!fs.existsSync(flags.brief)) throw new RunError(`no brief ${flags.brief}`);
      const pf = pickProject(flags, env), policy = pf ? loadProject(pf).policy : null;
      const rp = readPrice(path.resolve(flags.brief), process.cwd(), handoffOf(policy, { agent: flags.agent, model: flags.model }));
      out(flags.json ? JSON.stringify({ brief: flags.brief, read_price: rp }, null, 1) : rp?.line ?? 'reading list: brief unreadable');
      return 0;
    }
    if (flags.agent || flags.model) throw new RunError('--agent / --model go with --brief');
    if (pos.length > 1 || (pos.length && flags.lane) || (!pos.length && !flags.lane)) throw new RunError('name one run (RUN-n) or one --lane');
    if (pos.length && !RUN_ID_RE.test(pos[0])) throw new RunError(`unexpected ${pos[0]}`);
    const { project, state } = where(flags, env), m = machineOf(flags, env);
    let at = { lane: flags.lane, stage: flags.stage };
    if (pos.length) {
      const r = loadState(state).items[pos[0]];
      if (!r || r.kind !== 'run') throw new RunError(`no run ${pos[0]}`);
      at = { lane: r.data.lane, stage: r.data.stage ?? null };
    }
    const s = stageSizes(state, at, { projectsDir: projectsDirOf(m.machine, env) }), v = verdict(s.sessions, sizingThresholds(project?.policy)), items = loadState(state).items;
    for (const x of s.sessions) { const d = items[x.run]?.data || {}; x.read_price = readPrice(d.brief, d.worktree, x.marks?.handoff_k ?? handoffOf(project?.policy, d)); }
    if (flags.json) { out(JSON.stringify({ ...s, verdict: v }, null, 1)); return 0; }
    const k = n => (Number.isFinite(n) ? `${Math.round(n / 1000)}k` : '-');
    out(`${s.lane}${s.stage ? ' / ' + s.stage : ''}: ${s.sessions.length} session(s)`);
    for (const x of s.sessions) {
      const z = x.size || {}, mk = x.marks ? `${x.marks.no_new_step_k}/${x.marks.handoff_k}/${x.marks.hard_max_k}k` : 'not recorded';
      out(`- ${x.run} ${x.outcome || '-'}: floor ${k(z.floor)}, first edit ${k(z.first_edit)}, peak ${k(z.peak)}; marks ${mk}; orders ${x.orders.join(', ') || 'none'}; commits ${z.commits ?? '-'}`);
      out(`  ${x.read_price?.line ?? 'reading list: no brief file'}`);
    }
    out(`verdict: ${v.words}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, SIZE_USAGE));
    throw e;
  }
}

const CV_USAGE = 'usage: norn cv [--by executor|model|agent|lane] [--since Nd] [--json] [--project project.json | --state D] [--machine F] [--budget F]    (no --project / --state = every project in machine.json; default windows 7 d + 30 d)';
const CV_FLAGS = ['by', 'since', 'json!', 'project', 'state', 'machine', 'budget'];
/** The CV of the given state(s): o { projects: [{ project, state }] } + the machine's budget calibration and transcript roots. */
function cvOf(targets, { m, env, by, days }) {
  const parts = targets.map(t => cvPart(t.project || {}, { state: t.state }));
  return cv(parts, { by, days, usdPerPct: m.budget.usd_per_pct ?? null, projectsDir: projectsDirOf(m.machine, env),
    codexDir: path.join(env.USERPROFILE || env.HOME || '', '.codex', 'sessions') });
}
function cvCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], s = a.startsWith('--') && CV_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unexpected ${a}`);
      if (s.endsWith('!')) { flags[s.slice(0, -1)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[s] = argv[++i];
    }
    const by = flags.by ?? 'key';
    if (!CV_BY.includes(by) || by === 'key' && flags.by) throw new RunError(`--by must be executor | model | agent | lane (got ${flags.by})`);
    let days;
    if (flags.since !== undefined) { const x = /^(\d+)d$/.exec(flags.since); if (!x || !Number(x[1])) throw new RunError(`--since must be Nd, e.g. 7d (got ${flags.since})`); days = Number(x[1]); }
    const m = machineOf(flags, env);
    let targets;
    if (flags.project || flags.state) { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    else if (m.machine?.projects?.length) targets = m.machine.projects.map(p => { const project = loadProject(p.config, { meta: m.root }); return { project, state: project.state }; });
    else { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    const c = cvOf(targets, { m, env, by, days });
    if (flags.json) out(JSON.stringify(c, null, 1));
    else out(c.windows.map(w => renderWindow(w)).join('\n').trimEnd());
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, CV_USAGE);
    throw e;
  }
}

// ---------- META-DOD 2: norn scope check --run RUN-n --state D (the PreToolUse hook; payload on stdin) ----------
const SCOPE_USAGE = 'norn scope check --run RUN-n --state D    (the PreToolUse hook of a guarded run: the payload on stdin; a refusal prints the deny JSON with its reason; exit 0)';
function scopeCmd(argv, env, out, err) {
  const f = {};
  for (let i = 1; i < argv.length; i += 2) { const k = { '--run': 'run', '--state': 'state' }[argv[i]]; if (!k || argv[i + 1] === undefined) return fail(err, 'unexpected ' + argv[i], SCOPE_USAGE); f[k] = argv[i + 1]; }
  if (argv[0] !== 'check' || !f.state) return fail(err, argv[0] !== 'check' ? 'scope needs: check' : 'check needs --state', SCOPE_USAGE);
  // the hook's --run $META_RUN_ID: a shell that did not expand it leaves the literal - the env names the run then
  const run = f.run && RUN_ID_RE.test(f.run) ? f.run : env.META_RUN_ID;
  let payload = null;
  try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (e) { payload = { tool_name: '?', tool_input: {}, unreadable: e.message }; }
  const r = scopeCheck({ state: path.resolve(f.state), run: run || '-', payload, env });
  if (r.deny) out(denyJson(r.deny));
  return 0;
}

const MAIL_USAGE = 'norn mail send --to RUN-n|lane:L|role:checkin|role:controller --subject S (--body B (<= 2 KB) | --body-file F) [--urgent] [--as checkin|controller]'
  + '  |  norn mail check [--inject] [--run RUN-n (your own run) | --to role:controller]  |  norn mail ack MAIL-n [MAIL-m ...]  |  norn mail list [--to X] [--open] [--json]'
  + '    [--project project.json | --state D]    (a run speaks as itself: META_RUN_ID; --inject = the PostToolUse hook output, always exit 0;'
  + ' check with no --run / --to reads your own box: a run its run, else this home\'s controller; a check-in takes controller mail older than policy.mail.checkin_take_min, 15 min; the controller session waits for mail with norn wait --for mail; ack takes several ids, one line each, the exit code of the first refusal)';
const MAIL_FLAGS = ['project', 'state', 'to', 'subject', 'body', 'body-file', 'as', 'run', 'urgent!', 'inject!', 'open!', 'json!'];
function mailCmd(argv, env, out, err) {
  const [sub, ...rest] = argv;
  const inject = sub === 'check' && rest.includes('--inject');
  if (inject) hookWatchdog();   // proc-hygiene: the hook ends in bounded time (mail.mjs)
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const s = MAIL_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unknown flag ${a}`);
      if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= rest.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = rest[++i];
    }
    if (!['send', 'check', 'ack', 'list'].includes(sub)) throw new RunError(sub ? `unknown mail subcommand ${sub}` : 'missing subcommand');
    if (sub === 'ack' ? !pos.length : pos.length) throw new RunError(sub === 'ack' ? 'ack needs a MAIL-n' : `unexpected ${pos[0]}`);
    if (flags.as !== undefined && !['checkin', 'controller'].includes(flags.as)) throw new RunError('--as must be checkin | controller');
    const { state, project } = where(flags, env);
    const by = mailRole(state, env, flags.as);
    if (flags.as && env.META_RUN_ID) throw new RunError(`--as: a run (META_RUN_ID=${env.META_RUN_ID}) speaks as itself`);
    const run = env.META_RUN_ID || null;
    if (sub === 'send') {
      if (flags.body !== undefined && flags['body-file'] !== undefined) throw new RunError('--body and --body-file: give one');
      const bodyFile = flags['body-file'] !== undefined ? path.resolve(flags['body-file']) : undefined;
      if (bodyFile && !fs.existsSync(bodyFile)) throw new RunError(`--body-file not found: ${flags['body-file']}`);
      const e = sendMail(state, { by, run, to: flags.to, subject: flags.subject, body: flags.body, body_file: bodyFile, urgent: !!flags.urgent });
      out(`${e.id} queued -> ${e.data.to}${e.data.urgent ? ' URGENT' : ''}`);
      return 0;
    }
    if (sub === 'check') {
      // the hook's --run $META_RUN_ID: a shell that did not expand it leaves the literal - the env names the run then
      // HOME-MAIL S2: no --run / --to = the reader's own box (a run's, else the controller's); a bare role address is this home's
      const reader = flags.run !== undefined && !RUN_ID_RE.test(flags.run) && run ? run : flags.run ?? (flags.to === undefined && run ? run : undefined);
      if (inject && !reader) throw new RunError('--inject is the hook of a run: it needs --run RUN-n');
      if (reader && flags.to !== undefined) throw new RunError('check needs one of --run RUN-n | --to role:controller');
      if (reader && reader !== run) throw new RunError(`--run ${reader}: a run takes delivery of its own mail only (META_RUN_ID=${run || '-'}); read others with norn mail list --to ${reader}`);
      const to = reader ? undefined : qualify(flags.to ?? 'role:controller', homeOf(state)?.id), ctl = roleAddr('controller', state);
      if (to && to !== ctl && !(to === roleAddr('checkin', state) && by === 'checkin')) throw new RunError(`--to: the controller's session reads ${ctl} (a run reads with --run)`);
      // DEC-a-581: a check-in (the only thing that runs unattended on each home) takes controller mail once it waited past the take age
      const takeMin = to === ctl && by === 'checkin' ? (project?.policy?.mail?.checkin_take_min ?? CHECKIN_TAKE_MIN) : null, now = Date.now();
      if (inject && reader) clearFlag(state, reader);   // hook-fast S1: down before the read (mail.mjs flagFile): a mail that lands meanwhile raises it again
      const got = checkMail(state, { by, run: reader || null, to, via: inject ? 'hook' : 'cli', ...(takeMin !== null ? { before: now - takeMin * 60000, now } : {}) });
      // META-CTX-ENFORCE R1: the same hook delivers the run's context order (ctxlimit.mjs; once per level)
      if (inject) { const o = reader ? ctxOrder(state, reader) : null; const j = injectJson(got, o?.text); if (j) out(j); return 0; }
      const left = takeMin !== null ? got.left : [];
      if (!got.length && left.length) throw new RunError(`${left.map(l => `${l.id} is ${l.age_min} min old`).join(', ')}: a check-in takes controller mail after ${takeMin} min (DEC-a-581); the controller reads it first`);
      out(got.length ? got.map(formatMail).join('\n\n') : 'no new mail');
      if (left.length) out(`left for the controller: ${left.map(l => `${l.id} (${l.age_min} min)`).join(', ')}`);
      return 0;
    }
    if (sub === 'ack') return ackMails(state, { by, run, ids: pos, out, err });
    const rows = listMail(state, { to: flags.to, open: !!flags.open });
    if (flags.json) out(JSON.stringify(rows, null, 1));
    else for (const m of rows) out(`${m.id} ${m.state} ${m.from} -> ${m.to}${m.urgent ? ' URGENT' : ''} ${m.subject}${m.where !== m.state ? `  (${m.where})` : ''}`);
    return 0;
  } catch (e) {
    // the hook never fails the tool call it follows: its errors go to stderr, exit 0
    if (inject) { err(`norn mail check --inject: ${e.message}`); return 0; }
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, MAIL_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- orphan-loops S1: norn wait, the controller's one wake call (wake.mjs) ----------
const WAIT_USAGE = `norn wait [--for ${WAKE_KINDS.join(',')}] [--timeout-min N] [--project P | --state D]    (the controller session's wake: blocks until the first event of the asked kinds (default all) - a run changes state, a PR opens / moves / merges, main moves, an owner question opens or closes, the owner writes in a question's thread, mail for this home's controller (other homes' too, as the sync brings it) - and prints one line per event that came together (mail as norn mail check prints it, delivered), exit 0. Nothing in N min: "nothing happened in N min", exit 2; policy.wake.cap_min (60) caps N. One waiter per project and home: a new one replaces the older ("replaced by pid N", exit 3); it also ends when its parent process is gone. Reads Norn's state files only. Not for a run (its hook) or a check-in (it must not block))`;
function waitCmdCli(argv, env, out, err) {
  try {
    const flags = {}, FL = ['project', 'state', 'for', 'timeout-min'];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--') || !FL.includes(a.slice(2))) throw new RunError(a.startsWith('--') ? `unknown flag ${a}` : `unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { state, project } = where(flags, env);
    const r = waitCmd(state, { by: mailRole(state, env), run: env.META_RUN_ID || null, kinds: flags.for, timeoutMin: flags['timeout-min'], project, env, out, err });
    return r instanceof Promise ? r.catch(e => { if (!(e instanceof RecordError)) throw e; err('error: ' + e.message); return e.code; }) : r;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, WAIT_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- RM-46 S2a / S2b: norn claim list | allow | release | take (the claims branch of the ledger remote) ----------
const CLAIM_USAGE = "norn claim list [--project P] | allow <home>/<lane> <home>/<lane> --project P [--why W] | release <lane> --project P | take <home>/<lane> --project P  [--machine F]    (work claims on the ledger remote's claims branch: list every entry, let two homes' claims overlap (owner), CAS-delete this home's own claim with its allow files, take over another home's STALE claim (owner; stale = its n unchanged for lease_s + policy.sync.stale_grace_s on this home's clock); the home id is the project's home.json)";
function claimCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {}, pos = [];
  const usage = msg => fail(err, msg, CLAIM_USAGE);
  if (!['list', 'allow', 'release', 'take'].includes(sub)) return usage(sub ? `unknown claim subcommand ${sub}` : 'missing subcommand');
  for (let i = 0; i < rest.length; i++) {
    const k = { '--project': 'project', '--why': 'why', '--machine': 'machine' }[rest[i]];
    if (!k) { if (rest[i].startsWith('--')) return usage(`unexpected ${rest[i]}`); pos.push(rest[i]); continue; }
    if (rest[i + 1] === undefined) return usage(`${rest[i]} needs a value`);
    f[k] = rest[++i];
  }
  if (pos.length !== { list: 0, allow: 2, release: 1, take: 1 }[sub]) return usage(`claim ${sub}: wrong number of arguments`);
  if (sub !== 'list' && !f.project) return usage(`claim ${sub} needs --project`);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const cfg = ledgerConfig(fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, { metaRoot: root, machineFile: mf }), fe = fedOf(cfg);
    if (!fe) { err('error: claims need the ledger with a remote (machine.json ledger.remote)'); return 1; }
    if (sub === 'list') {
      const rows = Object.entries(listClaims(fe)).filter(([k]) => !f.project || k.split('/').includes(f.project)).sort(([a], [b]) => a.localeCompare(b));
      for (const [k, c] of rows) out(c?.kind === 'work' ? `${k}  n=${c.n} run=${c.run ?? '-'} renewed ${c.renewed_at}  items ${(c.items || []).join(',') || '-'}  scope ${(c.scope || []).join(' ')}` : k);
      if (!rows.length) out('no claims');
      return 0;
    }
    if (sub === 'allow') {
      const r = allowPair(fe, { project: f.project, a: pos[0], b: pos[1], why: f.why || '' });
      out(r.exists ? `already allowed: ${r.key}` : `allowed: ${r.key}`);
      return 0;
    }
    const state = path.join(cfg.state_root, f.project), home = homeOf(state)?.id;
    if (!home) { err(`error: project ${f.project} is not synced (no home.json in its state dir)`); return 1; }
    if (sub === 'take') {   // S2b (SPEC 4.5): only a stale claim; the observer's clock (claims-seen.json) is this home's, brought up to the fetched tip first
      const m = /^([a-z][a-z0-9]{0,7})\/(.+)$/.exec(pos[0]);
      if (!m) return usage(`claim take ${pos[0]}: want <home>/<lane>`);
      if (m[1] === home) { err(`error: ${pos[0]} is this home's own claim - norn claim release ${m[2]} --project ${f.project}`); return 1; }
      const now = Date.now(), seen = updateSync(state, 'seen', cur => observeClaims(listClaims(fe), cur, { home, now }));
      const r = takeWork(fe, { project: f.project, home: m[1], lane: m[2], seen, now, pol: syncPolicy(), by: 'owner' });
      if (r.gone) { out(`no claim ${r.key}`); return 0; }
      if (r.notStale) { err('error: ' + r.why); return 3; }
      if (r.busy) { err('error: ' + r.why); return 1; }
      const rows = readSync(state, 'rows');
      writeSync(state, 'rows', { ...rows, events: [...(rows.events || []), { kind: 'taken', id: r.key, why: `${pos[0]} taken over by the owner on ${home} (stale at n=${r.claim.n})`, ms: now, at: new Date(now).toISOString() }] });
      out(`taken over: ${r.key} (stale at n=${r.claim.n}); ${m[1]} stops its run at its next renew`);
      return 0;
    }
    const r = releaseWork(fe, { project: f.project, home, lane: pos[0] });
    if (r.gone) { out(`no claim ${r.key}`); return 0; }
    if (r.busy) { err('error: ' + r.why); return 1; }
    out(`released: ${r.removed.join(' ')}`);
    return 0;
  } catch (e) { if (e instanceof ClaimsError) { err('error: ' + e.message); return 2; } throw e; }
}

// ---------- RM-46 S1b: norn sync cut (multi-home SPEC sec. 6; the cut tool: engine/lib/synccut.mjs) ----------
const SYNC_CUT_USAGE = 'norn sync cut --project P --home <id> [--bare] [--apply] [--machine F]    (the one cut that makes this project a home of a synced project: a dry run by default that prints every rename; --apply registers the home on the claims branch, renames the lane branches (local + origin; an open PR keeps its), rewrites the logs, renames the files keyed by id and writes home.json + ID-MAP.md. --bare: the first home, which keeps its bare ids. Pre-conditions: the project paused, no run running or queued, the lane worktrees clean)';
function syncCutCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {};
  const usage = msg => fail(err, msg, SYNC_CUT_USAGE);
  if (sub !== 'cut') return usage(sub ? `unknown sync subcommand ${sub}` : 'missing subcommand');
  for (let i = 0; i < rest.length; i++) {
    if (['--bare', '--apply'].includes(rest[i])) { f[rest[i].slice(2)] = true; continue; }
    const k = { '--project': 'project', '--state': 'state', '--home': 'home', '--machine': 'machine' }[rest[i]];
    if (!k) return usage(`unexpected ${rest[i]}`);
    if (rest[i + 1] === undefined) return usage(`${rest[i]} needs a value`);
    f[k] = rest[++i];
  }
  if (!f.home) return usage('sync cut needs --home <id>');
  if (!HOME_RE.test(f.home)) return usage(`--home ${f.home}: want [a-z][a-z0-9]{0,7}`);
  try {
    const { project, state } = where(f, env);
    if (!project) return usage('sync cut needs --project (its repo holds the lane branches)');
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const cfg = ledgerConfig(fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, { metaRoot: root, machineFile: mf });
    const r = syncCut({ state, project, home: f.home, bare: !!f.bare, apply: !!f.apply, ledger: cfg, machineFile: mf });
    for (const l of cutLines(r, { project: project.name, home: f.home, apply: !!f.apply })) out(l);
    return r.refused.length ? 1 : 0;
  } catch (e) { if (e instanceof RunError || e instanceof ConfigError || e instanceof ClaimsError) { err('error: ' + e.message); return 2; } throw e; }
}

// ---------- RM-46 S6b: norn sync join (multi-home SPEC 8 S6b; engine/lib/sync.mjs syncJoin calls the cut, register, publish + fetch stages) ----------
const SYNC_JOIN_USAGE = 'norn sync join --home <id> --ledger <remote> [--doorbell-topic t] [--i-checked-private] [--machine F]    (this machine joins the synced projects of the ledger remote as home <id>, in order: check access, check the ledger repo is private (a public one is refused; when gh cannot say, --i-checked-private), register the home, write machine.json ledger { remote, home_id, doorbell.topic }, cut each local project the ledger names (the dry run shown, then applied; a project not paused is paused for the cut and resumed at the end), the first publish + fetch, then print the collaborator step for the ledger owner. A taken id is refused; a re-join is a no-op)';
function syncJoinCmd(argv, env, out, err) {
  const f = {}, rest = argv.slice(1);
  const usage = msg => fail(err, msg, SYNC_JOIN_USAGE);
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--i-checked-private') { f.checked = true; continue; }
    const k = { '--home': 'home', '--ledger': 'ledger', '--doorbell-topic': 'topic', '--machine': 'machine' }[rest[i]];
    if (!k) return usage(`unexpected ${rest[i]}`);
    if (rest[i + 1] === undefined) return usage(`${rest[i]} needs a value`);
    f[k] = rest[++i];
  }
  if (!f.home || !f.ledger) return usage('sync join needs --home <id> and --ledger <remote>');
  if (!HOME_RE.test(f.home)) return usage(`--home ${f.home}: want [a-z][a-z0-9]{0,7}`);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    if (!fs.existsSync(mf)) { err(`error: no machine.json at ${fwd(mf)}: install Norn first (SETUP.md)`); return 1; }
    const projects = [];
    for (const p of loadMachine(mf, { meta: root }).projects || []) { try { projects.push(loadProject(p.config, { meta: root })); } catch (e) { err(`warning: project ${p.name} skipped: ${e.message}`); } }
    const r = syncJoin({ home: f.home, remote: f.ledger, topic: f.topic || null, machineFile: mf, metaRoot: root, projects, iCheckedPrivate: !!f.checked });
    for (const l of r.lines) out(l);
    for (const w of r.refused) err('refused: ' + w);
    return r.refused.length ? 1 : 0;
  } catch (e) { if (e instanceof RunError || e instanceof ConfigError || e instanceof ClaimsError) { err('error: ' + e.message); return 2; } throw e; }
}

// ---------- RM-46 S1c + S4 + S5: norn sync status | publish | fetch | watch | ring | reconcile | cut (home/<id> on the ledger remote; SPEC 4.1-4.3) ----------
const SYNC_USAGE = 'norn sync status [--json] | publish | fetch | watch | ring | reconcile [--dry-run] [--as <role>]  [--machine F]    (multi-home sync: publish this home\'s shared logs to home/<id> of the ledger remote and ring the doorbell; fetch every other home\'s into <state>/<project>/homes/<h>/ and record the claims seen; watch = the dashboard\'s sync loop without the dashboard (ls-remote every 30 s, a moved head = a fetch; machine.json ledger.doorbell { server?, topic } adds the ntfy doorbell); ring = ring the doorbell with the pushed head; status = one row per home (last push, last poll, what it holds of ours, our mail unread there, mail waiting here), exit 1 on a broken rule (a heartbeat past policy.sync.heartbeat_min, our mail unacked past policy.mail.unacked_alert_min). On with machine.json ledger.remote and a synced project: home.json { id } names the home; reconcile: one keep / merge / drop owner card per likely duplicate item, directive or decision across homes, the answered ones apply)' + '\n       ' + SYNC_CUT_USAGE + '\n       ' + SYNC_JOIN_USAGE;
function syncCmd(argv, env, out, err) {
  if (argv[0] === 'cut') return syncCutCmd(argv, env, out, err);
  if (argv[0] === 'join') return syncJoinCmd(argv, env, out, err);
  const [sub, ...rest] = argv, f = {};
  for (let i = 0; i < rest.length; i++) {
    if (sub === 'reconcile' && rest[i] === '--dry-run') { f.dry = true; continue; }
    if (sub === 'reconcile' && rest[i] === '--as' && rest[i + 1] !== undefined) { f.as = rest[++i]; continue; }
    if (sub === 'status' && rest[i] === '--json') { f.json = true; continue; }
    if (rest[i] !== '--machine' || rest[i + 1] === undefined) return fail(err, `unexpected ${rest[i]}`, SYNC_USAGE);
    f.machine = rest[++i];
  }
  if (!['status', 'publish', 'fetch', 'watch', 'ring', 'reconcile'].includes(sub)) return fail(err, sub ? `unknown sync subcommand ${sub}` : 'missing subcommand', SYNC_USAGE);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const machine = fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, cfg = ledgerConfig(machine, { metaRoot: root, machineFile: mf });
    const id = cfg && homeIdOf(cfg);
    if (!id) { err('error: sync is off (it needs machine.json ledger.remote and a synced project: a state dir with home.json)'); return 1; }
    if (sub === 'status') {
      // HOME-MAIL S3 (REPORT 3.3): each project's limits come from its policy (machine.json projects[].config)
      const policyOf = name => { const e = (machine?.projects || []).find(p => p.name === name); try { return e ? loadProject(e.config, { meta: root }).policy : {}; } catch { return {}; } };
      const s = syncStatus(cfg, { policyOf });
      if (f.json) { out(JSON.stringify(s, null, 2)); return s.broken.length ? 1 : 0; }
      out(`home ${s.home} remote set  published ${s.head ? s.head.slice(0, 10) : 'never'}${s.head && s.head !== s.pushed ? ' (not pushed yet)' : ''}`);
      if (s.stopped) out(`publish stopped: ${s.stopped}`);
      out(s.fetched_at ? `fetched ${s.fetched_at}` : 'never fetched');
      if (s.fetch_error) out(`stale since ${s.fetched_at || 'never'}: the fetch at ${s.failed_at} failed (${s.fetch_error})`);
      if (s.gone.length) out(`gone (copies kept): ${s.gone.join(' ')}`);
      const ago = (t, n) => t ? `${t}${n === null ? '' : ` (${n} min)`}` : 'unknown', box = b => `${b.count}${b.count ? ` (oldest ${b.oldest_min} min)` : ''}`;
      for (const p of s.projects) for (const h of p.homes) out(`${p.project} home ${h.home}${h.own ? ' (this home)' : ''}: last push ${h.last_push || 'unknown'}, last poll ${ago(h.last_poll, h.heartbeat_min)}`
        + (h.own ? '' : `, holds mail ${h.holds?.['mail.jsonl'] ?? 'unknown'} of our ${h.ours['mail.jsonl'] ?? 0}, our mail unread there ${box(h.unread_there)}, waiting here ${box(h.waiting_here)}${h.gone ? ' (gone)' : ''}`));
      for (const p of s.projects.filter(x => x.error)) out(`${p.project}: no home rows (${p.error})`);
      for (const b of s.broken) out(`broken: ${b.project} ${b.why}`);
      return s.broken.length ? 1 : 0;
    }
    if (sub === 'reconcile') {   // S5: the likely duplicate pairs across homes -> one owner card each; the answered cards apply first
      const by = f.as || env.META_ROLE;
      if (!f.dry && !by) { err('error: no role: pass --as <role> or set META_ROLE'); return 2; }
      const claims = localClaims(fedOf(cfg));   // the last fetched claims; none = no claim pairs
      for (const { project, state } of syncedDirs(cfg)) {
        const r = reconcile(state, { by, claims, dry: f.dry });
        out(`${project}: ${r.pairs.length} likely duplicate pair${r.pairs.length === 1 ? '' : 's'} ${f.dry ? '(dry run, no card written)' : `, ${r.written.length} card${r.written.length === 1 ? '' : 's'} written (${r.written.join(' ') || '-'})`}; ${r.carded} asked before${r.applied.length ? `; applied ${r.applied.map(a => `${a.q} ${a.choice}`).join(', ')}` : ''}`);
        for (const p of r.pairs) out(`  ${p.kind} ${p.a} + ${p.b}: ${p.why}  "${p.ta.slice(0, 60)}" / "${p.tb.slice(0, 60)}"`);
      }
      return 0;
    }
    if (sub === 'publish') {
      const r = publishHome(cfg);
      if (r.error || r.refused || r.stopped || r.rejected) { err('error: ' + (r.error || r.stopped || r.rejected || `refused: a machine.json secret value in ${r.refused.join(', ')}`)); return 1; }
      out(r.noop ? 'nothing to publish' : `published home/${id}${r.sha ? ' ' + r.sha.slice(0, 10) : ''}, ${r.pushed ? 'pushed' : `not pushed (${r.offline}): the next pass retries`}`);
      return r.pushed && !r.heartbeat ? ringCli(cfg, out).then(() => 0) : 0;   // SPEC 4.3: after each push (HOME-MAIL S1: a heartbeat rings no doorbell)
    }
    if (sub === 'ring') return ringCli(cfg, out).then(r => (r.error ? 1 : 0));
    if (sub === 'watch') {   // long-running like norn dash: the same loop the dashboard server runs; Ctrl+C stops it
      const loop = loopOf(cfg, { log: s => out(`${new Date().toISOString()} ${s}`), timers: { setTimeout, clearTimeout } });
      out(`sync watch: home ${id}, ls-remote every ${LOOP.poll_s} s, doorbell ${doorbellOf(cfg) ? 'on' : 'off (poll only)'} (Ctrl+C stops)`);
      for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { loop.stop(); process.exitCode = 130; });
      loop.start();
      return undefined;
    }
    const r = syncPass(cfg);
    if (r.error) { err(`error: fetch failed, the last copies stay: ${r.error}`); return 1; }
    out(`fetched ${r.homes.length} home${r.homes.length === 1 ? '' : 's'} (${r.homes.join(' ') || '-'}), ${r.written.length} copies written`);
    if (r.gone.length) out(`gone (copies kept): ${r.gone.join(' ')}`);
    // HOME-MAIL S2: an urgent arrival for this home's controller reaches the owner at once (class alert); a failed send is a line, never a failed fetch
    if (!r.notices.length) return 0;
    return import('../lib/notify.mjs').then(({ notify }) => Promise.all(r.notices.map(n => notify({ title: n.title, body: n.body, cls: 'alert', machine, state: path.join(cfg.state_root, n.project), env })
      .then(() => out(`urgent mail ${n.id}: owner notified`), e => out(`urgent mail ${n.id}: notice not sent (${e.message})`))))).then(() => 0);
  } catch (e) {
    err('error: ' + e.message);
    return e instanceof ConfigError ? 2 : 1;
  }
}

// the doorbell ring of the CLI: one line, never a failed publish (the other homes poll)
async function ringCli(cfg, out) {
  const r = await ringHome(cfg);
  if (r.rung) out(`doorbell rung (${r.rung.slice(0, 10)})`); else if (r.error) out(`doorbell not rung (the other homes poll): ${r.error}`); else if (r.nothing) out('doorbell: nothing pushed yet');
  return r;
}

// ---------- GTP-LEDGER: norn ledger status | log [-n N] | restore --at <sha> --to <scratch dir> (read-only on live state) ----------
const LEDGER_USAGE = 'norn ledger status | log [-n N] | restore --at <sha> --to <scratch dir>  [--machine F]    (the git-backed Norn ledger; machine.json ledger slot)';
// ---------- doc-findings-view H1: norn register follow (PLAN-HOMES s.2 step 3) ----------
const REGISTER_USAGE = 'norn register follow [--project P] [--dry-run]    (a rule sentence that moved to another source file, same words: its row\'s source is rewritten in rules/slop/register.json; an edited sentence is a finding of the daily report, never followed)';
function registerCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--dry-run') { f.dry = true; continue; }
    if (rest[i] !== '--project' || rest[i + 1] === undefined) return fail(err, `unexpected ${rest[i]}`, REGISTER_USAGE);
    f.project = rest[++i];
  }
  if (sub !== 'follow') return fail(err, sub ? `unknown register subcommand ${sub}` : 'missing subcommand', REGISTER_USAGE);
  try {
    const pf = pickProject({ project: f.project }, env);
    if (!pf) return fail(err, `no project: pass --project <name | project.json>${noProjectHint(env)}`, REGISTER_USAGE);
    const p = loadProject(pf), tip = mainTip(p.root, { main: p.deliverables?.main, remote: p.deliverables?.remote });
    if (!tip) { err(`error: no main tip in ${fwd(p.root)}: the repo sources are read at main`); return 1; }
    const { moves, reg } = followRegister({ repo: p.root, projectDir: p.project_dir, tip, dryRun: !!f.dry });
    if (!reg) { out(`no register (${fwd(p.project_dir)}/rules/slop/register.json)`); return 0; }
    for (const m of moves) out(`${m.id}: ${m.from} -> ${m.to}:${m.line}${f.dry ? ' (dry run)' : ''}`);
    out(`register: ${moves.length} row${moves.length === 1 ? '' : 's'} ${f.dry ? 'would be followed' : 'followed'}`);
    return 0;
  } catch (e) {
    err('error: ' + e.message);
    return e instanceof ConfigError ? 2 : 1;
  }
}

function ledgerCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {};
  for (let i = 0; i < rest.length; i++) {
    const k = { '-n': 'n', '--at': 'at', '--to': 'to', '--machine': 'machine' }[rest[i]];
    if (!k || rest[i + 1] === undefined) return fail(err, `unexpected ${rest[i]}`, LEDGER_USAGE);
    f[k] = rest[++i];
  }
  if (!['status', 'log', 'restore'].includes(sub)) return fail(err, sub ? `unknown ledger subcommand ${sub}` : 'missing subcommand', LEDGER_USAGE);
  try {
    const root = metaRoot(env), mf = f.machine || path.join(root, 'local', 'machine.json');
    const cfg = ledgerConfig(fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, { metaRoot: root, machineFile: mf });
    if (!cfg) { err('error: the ledger is off (no ledger slot in machine.json; add "ledger": {} to turn it on)'); return 1; }
    if (sub === 'status') {
      const s = ledgerStatus(cfg);
      out(`ledger ${s.dir} (work tree ${s.root}) branch ${s.branch} remote ${s.remote ? 'set' : 'none'}`);
      if (!s.exists) { out('no repo yet: the first tick pass creates it'); return 0; }
      out(s.head ? `head ${s.head.slice(0, 10)} ${s.date} ${s.subject}` : 'head none (no commit yet)');
      out(`tracked ${s.tracked} pending ${s.pending}${s.big.length ? ` skipped > 5 MB: ${s.big.join(', ')}` : ''}`);
      return 0;
    }
    if (sub === 'log') { for (const l of ledgerLog(cfg, f.n === undefined ? 20 : Number(f.n))) out(l); return 0; }
    const r = ledgerRestore(cfg, { at: f.at, to: f.to });
    out(`restored ${r.sha.slice(0, 10)} into ${r.to}`);
    return 0;
  } catch (e) {
    err('error: ' + e.message);
    return e instanceof ConfigError ? 2 : 1;
  }
}

// META-SHOT R1: the one safe headless-browser helper (engine/lib/shot.mjs)
async function shotCmd(argv, out, err) {
  try {
    await shot({ ...parseShotArgs(argv), log: out });
    return 0;
  } catch (e) {
    if (!(e instanceof ShotError)) throw e;
    return fail(err, e.message, e.code === 2 && SHOT_USAGE, e.code);
  }
}

if (isMain(import.meta.url)) {
  // RM-a-92: count this process's calls (code use) when the rule passes; the server counts per interval in dashCmd. code-heat S4: then
  // time it, when it is not counted (cli, hook and tick count at function level: a run is counted or timed, never both). code-heat S5:
  // a session (`norn code time run`) is profiled alone from here, neither counted nor timed
  if (!sessionProcess() && process.argv[2] !== 'dash') { const kind = kindOf(process.argv.slice(2)), use = countProcess({ kind, cmd: process.argv[2], entry: import.meta.url }); timeProcess({ kind, cmd: process.argv[2], counted: use.counting }); }
  const code = main(process.argv.slice(2));
  if (code instanceof Promise) code.then(c => { process.exitCode = c; }); else process.exitCode = code;
}
