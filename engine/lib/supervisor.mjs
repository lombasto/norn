// The detached run SUPERVISOR (META-GENERAL-DESIGN D7): `node supervisor.mjs <spec.json>`, started by runs.startRun.
// Spawns the executor, refreshes heartbeat + worktree lock every hbMs, records exit + outcome + usage, does the HANDOFF
// auto-resume (policy cadence auto_resume_handoff / auto_resume_max, weekly guard; a pause holds it queued, a paused hand-off waits for the owner), classifies usage-limit exits (outcome
// limit, re-queued after the reset; META-GT12), fills the run queue, triggers the tick on exit.
// Port of meta/worker-run.ps1 + the launch half of codex-impl.sh. Never prompts; every failure ends as a recorded event.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { slopOn } from './policy.mjs';
import { record, RecordError, loadState } from './records.mjs';
import { presetEnv } from './presets.mjs';
import { providerEnv, limitPatterns, authPatterns, executorInfo } from './executors.mjs';
import { classifyAuth, markAuthDown, AUTH_REQUEUE_MAX, AUTH_RESUME_PROMPT } from './authguard.mjs';
import { ADAPTERS, capsOf } from './harness/index.mjs';
import { writeInput } from './harness/common.mjs';
import { nudgeDue, nudgePrompt, NUDGE_AFTER_MIN, mailWaiting, raiseFlag, clearFlag } from './mail.mjs';
import { buildCommand, startRun, queueRun, resumeSpec } from './runs.mjs';
import { takesDwarf } from './crew.mjs';
import { startupCrash, startupIdle, startupRetryMax } from './startupcrash.mjs';
import { fillAll, fillWords } from './fill.mjs';
import { stopOrphans } from './stop.mjs';
import { autoResumeRefusal, queueStartupRetry } from './relaunch.mjs';
import { sweepLost, recordEnd } from './lost.mjs';
import { refreshLock, releaseLock } from './wtlock.mjs';
import { hbPath, hbWriter } from './heartbeat.mjs';
import { RunRefused } from './runerrors.mjs';
import { classifyLimit } from './harness/limit.mjs';
import { killTree } from './killtree.mjs';
import { resolveShim } from './paths.mjs';
import { onRunDone } from './deliverables.mjs';
import { refreshRoadView } from './roadmap.mjs';
import { loadProject } from './config.mjs';
import { ingestRead } from './adopt.mjs';
import { holdJob, reapJob, reapGroup, spawnOutside, holdGone } from './jobguard.mjs';
import { killNames } from './kills.mjs';
import { usageRefusal, isLandingStage } from './usageguard.mjs';
import { readGate, noteCheckin } from './gate.mjs';
import { ledgerStep } from './ledger.mjs';
import { syncStep } from './sync.mjs';
import { endCheck, couldNotCheck, slopPrompt, slopList, projectSlop } from './slop/runend.mjs';
import { autofixCommit } from './slop/fix.mjs';
import { gitRun } from './slop/check.mjs';
import { gitEvidence, gitOf, ownDiff, shaOf } from './gitfacts.mjs';
import { makeTool } from './slop/tools.mjs';
import { procStartAsync, running } from './procs.mjs';
import { testOwner, ownerGoneWhy, OWNER_PROBE_MS } from './derelict.mjs';
import { doneCheck, dodPrompt, testLine } from './dod.mjs';
import { ownDirs } from './scope.mjs';
import { leaveRunTemp, makeRunTemp, scratchHome } from './scratch.mjs';
import { cacheDirOf } from './testcache.mjs';
import { critiqueOn, findingsCount } from './critique.mjs';
import { hostWrite, fixOff, revertedAt, slopChecks } from './slop/host.mjs';
import { slopCounts, endFilePath } from './runfacts.mjs';
import { removeWorktreeDir } from './mergewt.mjs';
import { pauseOf } from './pause.mjs';
import { readPause, holdsStarts } from './pausemode.mjs';
import { ctxRole, ctxLimits, ctxLevel, transcriptCtx, specPolicy, orderDue } from './ctxlimit.mjs';
import { findTranscript } from './harness/claude.mjs';
import { liveRunCost } from './livecost.mjs';
import { sizeOfRun } from './sizing.mjs';
import { resultDir, resultPath, readResult, writeResult, NO_RESULT } from './result.mjs';
import { cutoffOf } from './laneout.mjs';
import { postRunAsks } from './runasks.mjs';
import { ensureParts, partsOf, graphReads } from './rustbin.mjs';
import { warnsOf } from './codewarn.mjs';
import { countProcess } from './codeuse.mjs';
import { timeProcess } from './codetime.mjs';

const NORN_BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'norn.mjs');
leaveRunTemp();
const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { run, state } = spec;
// RM-a-92: code use, after the spec names the state; code-heat S4: code time beside it (blocks on: counted and timed together)
timeProcess({ kind: 'supervisor', cmd: 'supervisor', counted: countProcess({ kind: 'supervisor', cmd: 'supervisor', entry: import.meta.url, argv: ['--state', state] }).counting, argv: ['--state', state] });
// the branch the run end's slop check read; its autofix (S1c) { from, to, fixed, subject, branch, check (the unfixed head's stored
// check), open (its open findings) } | null
let slopBranch = null, slopFix = null;
// DWARVES S2 R5: the last end check slopEnd read ({ branch, check }) - the run's own slop counts come from it
let slopLast = null;
// gap #3: this run's own result directory (`norn done` writes result.json [+ HANDOFF.md] there; META_RESULT_DIR / META_RESULT)
const RESULT_DIR = resultDir(path.resolve(state), run), RESULT = resultPath(path.resolve(state), run);
const fwdPath = p => String(p).split(path.sep).join('/');
try { fs.mkdirSync(RESULT_DIR, { recursive: true }); } catch { /* norn done makes it */ }
// GAP-6: a merge worktree is removed at the run end - nothing but the executor may sit in it (Windows keeps a folder that is a live
// process's cwd: this process, and the job hold process it starts, would inherit it from the launcher)
if (spec.merge_wt) { try { process.chdir(path.resolve(state)); } catch { /* the launcher's cwd stays */ } }
const iso = () => new Date().toISOString();
const logLine = s => { try { fs.appendFileSync(spec.log, `${iso()} ${s}\n`); } catch { /* log dir gone */ } };
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const TAIL = 8192;
const tail = f => { const t = read(f); return t === null ? '' : t.slice(-TAIL); };
// META-MERGELOCK: every lock the run holds (runs.writeTrees + GAP-6: a MERGE holds a merge slot beside its own worktree's)
const lockFiles = spec.lockFiles ?? (spec.lockFile ? [spec.lockFile] : []);
let childPid = null;
let finished = false;
// META-ADOPT A2: a hard time cap (spec.capMs, the adopt read): the executor's tree is killed when it passes; the end says capped
let capTimer = null, capped = false;
let nudging = null, nudgeTimer = null, nudgeWaitLast = null;   // META-GTP-MAIL piece 3 (nudgeCheck)
let ctxForced = null, ctxTimer = null, ctxFile = null, ctxWaitLast = null;   // META-CTX-ENFORCE R1 (ctxCheck)
let costEst = null, costFrom = null;   // costCheck
let flagTimer = null;   // hook-fast S1 (flagCheck)

// a pid alone names whatever process holds it NOW (Windows reuses a freed pid; CI-HANG-6E54DAB R2): hb + end name the supervisor
// as (pid, OS start time) - the value procStart gives a reader, so the two compare equal while this process lives.
// CI-RED-18A9C0A R2: the probe (a PowerShell spawn on Windows) is async and the first beat comes before it - a slow runner's probe
// blocked the first beat past staleMs and the sweep marked the healthy run lost. Until it is known, hb has no supervisor_started
// (readers: the pid decides, tests/helpers/settled); it is added to the hb as soon as known, and the end record waits for it.
const probeDelay = Number(process.env.META_TEST_PROBE_DELAY_MS) || 0;   // test knob: a slow probe (the CI runner's slow spawns)
let supStarted = null;
const supStartedP = new Promise(r => setTimeout(r, probeDelay)).then(() => procStartAsync(process.pid)).then(t => { supStarted = t; beat(); return t; });
// META-CATCH S1: between ticks (15 min apart) a live supervisor sweeps its state for dead siblings once per SIBLING_SWEEP_MS - one
// sweeper per window (the stamp's mtime), the first beat only plants the stamp - so a dead run is recorded lost within minutes
const SIBLING_SWEEP_MS = 3 * 60e3, sweepStamp = path.join(path.resolve(state), 'hb', '.sweep');
function siblingSweep() {
  try {
    let age; try { age = Date.now() - fs.statSync(sweepStamp).mtimeMs; } catch { fs.writeFileSync(sweepStamp, iso()); return; }
    if (age < SIBLING_SWEEP_MS) return;
    fs.writeFileSync(sweepStamp, iso());
    const lost = sweepLost(state, { staleMs: spec.staleMs, by: 'launcher' }).filter(id => id !== run);
    if (lost.length) logLine(`sibling sweep: ${lost.join(', ')} lost`);
  } catch { /* next window */ }
}
// hbWriter: a blocked rename is retried, then written in place; the first failure of a streak and the recovery go to the run log
const writeHb = hbWriter(hbPath(state, run), { log: logLine });
// a lock that names another run now (taken over, or broken as stale) or does not refresh: the run log says so once per streak
const lockLost = new Set();
const refresh = lf => {
  let why = null;
  try { if (!refreshLock(lf, run, { pid: process.pid })) { let cur = null; try { cur = JSON.parse(read(lf)); } catch { cur = { run: 'no run (the lock file went or does not parse)' }; } why = `names ${cur?.run ?? 'no run'} now, not ${run}: not refreshed`; } }
  catch (e) { why = `refresh failed (${e.code ?? e.message})`; }
  if (!why) lockLost.delete(lf); else if (!lockLost.has(lf)) { lockLost.add(lf); logLine(`lock ${lf} ${why}`); }
};
// by: the launcher writes this .hb too (before the spawn and after it) - only the supervisor's beats say so, so a reader can tell
// its first beat (the end of its boot) from the launcher's writes (CI-48246423449)
const beatOf = () => ({ run, by: 'supervisor', pid: childPid, supervisor_pid: process.pid, ...(supStarted !== null ? { supervisor_started: supStarted } : {}), ...(costEst !== null ? { cost_est_usd: costEst } : {}), ts: iso() });
const beat = () => {
  writeHb(beatOf());
  for (const lf of lockFiles) refresh(lf);
  siblingSweep();
};
beat();
const timer = setInterval(beat, spec.hbMs);
// RM-a-121 (RUN-b-1471): the end steps after the executor's exit (the slop check, the autofix, git evidence, the Done check, the ledger)
// run synchronous child processes for minutes, and a timer on this event loop does not fire meanwhile: the sweep read the stale beat as
// lost. From the exit on, a worker thread beats (the .hb + the locks) - it runs whatever blocks this thread - until the .hb goes.
// The flag: 0 idle, 2 the worker is writing, 1 stopped; stop waits out a write in progress, so no beat lands after the .hb is removed.
// CI-47733307589: the thread's start (an isolate, runs.mjs's import graph) took past the stale limit on a loaded runner while this
// thread's beat had already stopped, and the sweep ended the run from its result.json: the hand-over waits for the thread's first beat
const END_BEAT = `const { workerData: w, parentPort } = require('node:worker_threads');
Promise.all([import(new URL('./heartbeat.mjs', w.runs)), import(new URL('./wtlock.mjs', w.runs))]).then(([{ hbWriter }, { refreshLock }]) => {
  const write = hbWriter(w.hb);
  const beat = () => {
    if (Atomics.compareExchange(w.flag, 0, 0, 2) !== 0) return clearInterval(t);
    try { write({ ...w.beat, ts: new Date().toISOString() }); for (const lf of w.lockFiles) { try { refreshLock(lf, w.beat.run, { pid: w.beat.supervisor_pid }); } catch { /* the next beat */ } } }
    finally { Atomics.store(w.flag, 0, 0); Atomics.notify(w.flag, 0); }
  };
  const t = setInterval(beat, w.hbMs); beat(); parentPort.postMessage('beat');
});`;
// -> a promise of stop, settled at the thread's first beat (or its failure: the beat stops with the exit); this thread's timer beats meanwhile
function endBeat() {
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const stop = () => { while (Atomics.compareExchange(flag, 0, 0, 1) === 2) Atomics.wait(flag, 0, 2, 50); };
  const none = why => logLine(`end steps: no heartbeat thread (${why}): the beat stops with the exit`);
  return new Promise(resolve => {
    let w, done = false;
    const settle = why => { if (done) return; done = true; if (why) none(why); resolve(stop); };
    try {
      w = new Worker(END_BEAT, { eval: true, workerData: { flag, hb: hbPath(state, run), lockFiles, hbMs: spec.hbMs, runs: new URL('./runs.mjs', import.meta.url).href,
        beat: beatOf() } });
    } catch (e) { return settle(e.message); }
    w.once('message', () => settle()).once('error', e => settle(e.message)).once('exit', c => settle(`exited ${c} before its first beat`)).unref();
  });
}

const env = presetEnv(spec.provider);
// Windows keys are case-insensitive, so a set replaces any same-name key ("Path") instead of adding a duplicate
const setEnv = (k, v) => { for (const old of Object.keys(env)) if (old.toUpperCase() === k.toUpperCase()) delete env[old]; if (v !== null) env[k] = v; };
// TEMP is the lane's own folder (scratch.mjs). TMP stays the machine's: Git Bash puts /tmp where the first shell alive on the machine has its TMP, so with one per
// lane a file in /tmp would be gone at the next command, once another lane's shell had ended (measured)
try {
  const home = scratchHome(), own = makeRunTemp(spec);   // both or neither: with TEMP alone the guard takes the lane's folder for the machine's. home is made here, for Codex's sandbox leaves out a writable root that is not there
  for (const k of ['TEMP', 'TMPDIR']) setEnv(k, own);
  setEnv('NORN_SCRATCH', home);
} catch (e) { logLine(`no temp folder of its own (${e.message}): the run has the machine's`); }
// executor env from the project: null deletes; "${env:NAME}" expands from this process (e.g. PATH prepends)
for (const [k, v] of Object.entries(spec.env || {})) setEnv(k, v === null ? null : String(v).replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, n) => process.env[n] ?? ''));
// a typed executor: claude-compatible gets ANTHROPIC_* from its entry (openai-compatible / cli: none); the key comes from this process's env only (never the spec / a record)
if (spec.provider) for (const [k, v] of Object.entries(providerEnv(spec.provider, process.env).vars)) { if (v === null) delete env[k]; else env[k] = String(v); }
// OOTB-R2 N-16: META_RUN_STATE = the state dir of this run: META_RUN_ID / META_ROLE speak only for records of THAT state
Object.assign(env, { META_RUN_ID: run, META_RUN_STATE: path.resolve(state), META_RESUMES: String(spec.resumes || 0), META_RESULT_DIR: RESULT_DIR, META_RESULT: RESULT, ...(spec.notes ? { META_NOTES: spec.notes } : {}), ...(spec.session_id ? { META_SESSION_ID: spec.session_id } : {}) });

let cmd, logBefore, guardFailed = false;
function logBytes() { try { return fs.statSync(spec.log).size; } catch { return null; } }
if (startupRetryMax(spec.policy) === null) logLine('invalid startup_retry_max: expected integer 0 or 1; startup retry disabled');
try { cmd = buildCommand({ ...spec, result: RESULT, resultDir: RESULT_DIR }); } catch (e) { finish(null, null, String(e.message)); }
// Long prompts and briefs with run-specific instructions go in the run's result dir, by file or on stdin.
if (cmd?.input !== undefined) {
  try { writeInput(cmd, RESULT_DIR); }
  catch (e) { finish(null, null, `prompt file not written: ${e.message}`); cmd = null; }
}
// NORN-WATCH S5 (DEC-683): the whole tree ends with the run - Windows: this supervisor enters a job before the executor is born
// (jobguard.mjs); POSIX: the executor leads its own process group. Check-ins are not guarded (they dispatch the workers: a worker
// must never hang on its dispatcher's job), nor is policy reap "off".
const guard = !!cmd && spec.kind !== 'checkin' && (spec.policy?.reap ?? 'job') !== 'off';
let job = null;
delete env.META_JOB;
if (guard && process.platform === 'win32') {
  const j = await holdJob(process.pid);
  // K3 round 2: process.env too - the runs THIS process starts (auto-resume, nudge, queue fill, fallback) break away from its job
  if (j.error) { guardFailed = true; logLine(`reap: unguarded (${j.error})`); } else { job = j; env.META_JOB = j.name; process.env.META_JOB = j.name; }
}
// NORN-DOD-NOCOMMIT (#161): the HEAD the run starts on - the Done check measures its changed set from there (dod.mjs since). A resume
// (the Done / slop fix, a hand-off) keeps its first run's through continuation(spec), so a run never sheds its own commits by resuming
if (spec.dod?.ready && spec.worktree && !spec.dod_since) {
  const h = spawnSync(spec.git || 'git', ['rev-parse', 'HEAD'], { cwd: spec.worktree, encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (h.status === 0 && /^[0-9a-f]{40}$/.test(h.stdout.trim())) spec.dod_since = h.stdout.trim();
}
logLine(`start ${run} executor=${spec.executor} model=${spec.model ?? '-'} effort=${spec.effort ?? '-'} resumes=${spec.resumes || 0} brief=${spec.brief}`);
// NORN-RUST-FRESH: the Rust parts this run reads are built when missing (rustbin.mjs; cargo off the event loop, the heartbeat beats on)
// before the executor starts; one of this engine's own that cannot be had is the run's ONE reason, and the executor is not spawned.
// NORN-PART-START: the lane worktree's own parts are built too, but they are that branch's business: a branch behind main's part
// contract (its `version` answers no source, an older store schema) or a build error is logged and the run starts, so its first
// step (merging main) can run; the Done check re-checks them at the end (dod.mjs), after the run has merged main
let rustBlock = null;
if (cmd) {
  const r = await rustReady(rustParts({ hook: !!spec.mail_hook, code: graphRead() }));
  if (!r.ok) { rustBlock = r.why; cmd = null; finish(null, null, `the run did not start: ${r.why}`); }
  else if (!(await rustReady(rustParts({ worktree: true }))).ok) logLine('rust: the run starts without that worktree part: the Done check re-checks it');
}
const fds = [];
const open = (f, m) => { const fd = fs.openSync(f, m); fds.push(fd); return fd; };
let child;
if (cmd) {
  try {
    const logFd = open(spec.log, 'a');
    const outFd = cmd.stdout === 'final' ? open(spec.final, 'w') : logFd;
    const inFd = cmd.stdin ? open(cmd.stdin, 'r') : 'ignore';
    const sp = resolveShim(cmd.exe, cmd.args);  // npm .cmd shim -> node + JS entry, no shell (S10)
    if (cmd.stdout === 'log') logBefore = logBytes();
    child = spawn(sp.exe, sp.args, { cwd: spec.worktree, env, stdio: [inFd, outFd, logFd], windowsHide: true, ...(guard && process.platform !== 'win32' ? { detached: true } : {}) });
    childPid = child.pid ?? null;
    beat();
    // GAP-12: a lane start refreshes the overlap check (fetch origin + gh, overlap.mjs) in its own detached process - never on this
    // process's loop (the heartbeat); outside this run's job like the tick. A work run on a lane only; a failure is a log line
    if (spec.overlap && spec.lane && !['checkin', 'audit'].includes(spec.kind) && spec.role !== 'helper' && !spec.parent) {
      try { const away = job ? spawnOutside(spec.overlap[0], spec.overlap.slice(1)) : null; if (!away) spawn(spec.overlap[0], spec.overlap.slice(1), { detached: true, stdio: 'ignore', windowsHide: true }).unref(); }
      catch (e) { logLine(`overlap check not started: ${e.message}`); }
    }
    child.on('error', e => finish(null, null, String(e.message)));
    child.on('exit', (code, signal) => finish(code, signal, null));
    if (nudgeable()) nudgeTimer = setInterval(nudgeCheck, spec.hbMs);
    if (ctxWatched()) ctxTimer = setInterval(() => { ctxCheck(); costCheck(); }, spec.hbMs);
    if (spec.mail_hook) flagTimer = setInterval(flagCheck, spec.hbMs);
    if (spec.capMs) capTimer = setTimeout(() => { capped = true; logLine(`time cap ${spec.capMs} ms: stopping the executor`); killTree(childPid, { state, killer: `${run} supervisor ${process.pid}`, reason: `time cap ${spec.capMs} ms` }); }, spec.capMs);
  } catch (e) { finish(null, null, String(e.message)); }
}

// fair-slots 6a: a supervisor started under a test (META_TEST_OWNER, derelict.mjs) exits once that test process is gone - a test file
// killed at ci-suite's cap runs no teardown, and its detached supervisors polled for days - and EVERY supervisor exits once its run's
// state is deleted (its spec file goes with it; on Windows a deleted state dir keeps the folders an open log holds). No end record, no
// queue fill: the executor's tree is killed and the process leaves. Owner pid each beat; its start time every OWNER_PROBE_MS (pid reuse).
const owner = testOwner(process.env), specFile = path.resolve(process.argv[2]);
let ownerStart, ownerProbeAt = Date.now(), ownerProbing = false, leaving = false;
function derelictWhy() {
  if (!fs.existsSync(specFile)) return `its state is deleted (${fwdPath(specFile)} is gone)`;
  if (!owner) return null;
  if (!ownerProbing && Date.now() - ownerProbeAt >= OWNER_PROBE_MS) {
    ownerProbing = true; ownerProbeAt = Date.now();
    procStartAsync(owner.pid).then(t => { if (t !== null) ownerStart = t; ownerProbing = false; });   // null = a failed probe too: the pid check decides
  }
  return ownerGoneWhy(owner, { alive: running(owner.pid), start: ownerStart });
}
async function leave(why) {
  if (leaving) return;
  leaving = true; finished = true;   // the executor's exit now runs no finish()
  for (const t of [timer, nudgeTimer, ctxTimer, watchTimer]) if (t) clearInterval(t);
  if (capTimer) clearTimeout(capTimer);
  logLine(`supervisor exits: ${why}; the executor's tree is killed`);
  // the job / process group holds the whole tree; a tree kill (taskkill /T: seconds on a loaded box) only where neither did it
  const r = job ? reapJob(job, process.pid) : guard && process.platform !== 'win32' && childPid ? reapGroup(childPid) : null;
  if ((!r || r.error) && childPid) killTree(childPid);
  for (const lf of lockFiles) releaseLock(lf, run);
  await holdGone(job);
  process.exit(0);
}
const watchTimer = setInterval(() => { const why = derelictWhy(); if (why) leave(why); }, spec.hbMs);

// the beat timer is not among them: finish stops it at the end-beat thread's first beat
function stopTimersAndFds() {
  if (nudgeTimer) clearInterval(nudgeTimer);
  if (ctxTimer) clearInterval(ctxTimer);
  if (flagTimer) { clearInterval(flagTimer); try { clearFlag(state, run); } catch { /* state gone */ } }   // an ended run takes no more mail by hook
  if (capTimer) clearTimeout(capTimer);
  for (const fd of fds) { try { fs.closeSync(fd); } catch { /* closed */ } }
}

function writeAnswerNote() {
  if (!(spec.role === 'helper' || spec.kind === 'audit' || spec.critique) || !spec.notes || (read(spec.notes) || '').trim()) return;
  const raw = read(spec.final) || '';
  const ad = cmd?.parse && ADAPTERS[cmd.parse];
  const text = ad?.finalText ? (ad.finalText(raw) ?? '') : raw;
  try { if (text.trim()) fs.writeFileSync(spec.notes, text.endsWith('\n') ? text : text + '\n'); } catch (e) { logLine(`answer not written: ${e.message}`); }
}

function classifyOutcome(code) {
  const res = readResult(RESULT_DIR, { run, since: supStarted });
  if (res?.error) logLine(`result in ${RESULT_DIR} ignored: ${res.error}`);
  const byResult = res && !res.error ? res : null;
  const byExit = code !== 0 || spec.kind === 'checkin' || spec.kind === 'audit' || spec.role === 'helper' || !!spec.critique;
  let outcome = code !== 0 ? 'crash' : byExit ? 'done' : byResult ? byResult.outcome : NO_RESULT;
  let auth = null, limit = null, classifierFailed = false;
  const output = file => {
    try { return fs.readFileSync(file, 'utf8').slice(-TAIL); }
    catch (e) { if (file !== spec.final || cmd.stdout !== 'log' || e.code !== 'ENOENT') classifierFailed = true; return ''; }
  };
  const text = cmd && ['crash', NO_RESULT].includes(outcome) ? `${output(spec.log)}\n${output(spec.final)}` : '';
  try {
    if (outcome === 'crash' && cmd) auth = classifyAuth(text, authPatterns(spec.executor, spec.provider || (spec.auth ? { auth: spec.auth } : undefined)));
  } catch (e) { classifierFailed = true; logLine(`auth patterns failed: ${e.message}`); }
  if (auth) outcome = 'auth';
  try {
    if (!auth && ['crash', NO_RESULT].includes(outcome) && cmd) limit = classifyLimit(text, limitPatterns(spec.executor, spec.provider || (spec.limit ? { limit: spec.limit } : undefined)));
  } catch (e) { classifierFailed = true; logLine(`limit patterns failed: ${e.message}`); }
  if (limit) outcome = 'limit';
  if (nudging) { outcome = 'nudged'; limit = null; auth = null; }
  if (ctxForced) { outcome = ctxForced.outcome; limit = null; auth = null; }
  if (rustBlock) outcome = 'stopped';
  const fromResult = !!byResult && (!byExit || !!ctxForced);
  return { outcome, auth, limit, byResult, fromResult, classifierFailed, outcomeSource: fromResult ? 'result' : byExit ? 'exit' : 'none' };
}

function findSessionTranscript() {
  if (!spec.session_id || !spec.projectsDir) return null;
  try {
    for (const d of fs.readdirSync(spec.projectsDir)) {
      const t = path.join(spec.projectsDir, d, spec.session_id + '.jsonl');
      if (fs.existsSync(t)) return t.replace(/\\/g, '/');
    }
  } catch { /* no projects dir */ }
  return null;
}

function buildEndData(code, signal, error, cls) {
  const { outcome, auth, limit, byResult, fromResult, outcomeSource } = cls;
  const data = { exit: Number.isInteger(code) ? code : null, outcome, outcome_source: outcomeSource,
    ...(fromResult ? { result: fwdPath(RESULT_DIR), ...(byResult.summary ? { summary: byResult.summary } : {}), ...(byResult.handoff ? { handoff: fwdPath(byResult.handoff) } : {}), ...(byResult.look ? { look: byResult.look } : {}), ...(byResult.stated ? { stated: byResult.stated } : {}) } : {}),
    pid: childPid, supervisor_pid: process.pid, supervisor_started: supStarted, ...(capped ? { capped: true } : {}) };
  if (limit) { data.reset = limit.reset; data.limit_line = limit.line; if (limit.model) data.limit_model = limit.model; }
  if (auth) { data.auth_line = auth.line; data.auth_class = auth.cls; }
  if (outcome === 'stopped') data.why = byResult?.why ?? ctxForced?.why;
  if (rustBlock) Object.assign(data, { why: `the run did not start: ${rustBlock}`, rust: rustBlock });
  if (nudging) data.nudge = nudging.mail.id;
  if (ctxForced) data.ctx_forced = ctxForced.at;
  try { const cw = warnsOf(state, run); if (cw) data.code_warn = { mode: cw.mode, group: cw.group, shown: cw.shown }; } catch (e) { logLine(`warn record not read: ${e.message}`); }
  if (outcome === 'handoff') { try { const pz = pauseOf(state, run, spec); if (pz) data.paused = { mail: pz.mail, ...(pz.why ? { why: pz.why } : {}) }; } catch (e) { logLine(`pause order not read: ${e.message}`); } }
  if (signal) data.signal = signal;
  if (error) data.error = error;
  const cutoff = cutoffOf(tail(spec.log));
  if (cutoff) data.cutoff = cutoff;
  // MAIL-a-680: a run that ended its turn to wait on its own background subagent and was cut off there wrote no result: say why
  if (cutoff && outcome === NO_RESULT) data.why = 'stopped waiting on a background subagent (the headless 10 min ceiling)';
  if ((code === 143 || signal === 'SIGTERM') && !killedByMeta()) data.external_term = true;
  if (spec.worktree && spec.role !== 'helper') Object.assign(data, gitEvidence(spec.worktree, spec.git));
  if (spec.worktree && takesDwarf(spec)) data.own_diff = runDiff(spec.worktree);
  const reapRc = { state, killer: `${run} supervisor ${process.pid}`, reason: `reap: ${run} ended` };
  const reap = job ? reapJob(job, process.pid, reapRc) : guard && process.platform !== 'win32' && childPid ? reapGroup(childPid, reapRc) : null;
  if (reap?.error) data.reap_error = reap.error;
  else if (reap) { if (reap.killed.length) data.reaped = reap.killed; if (reap.skipped?.length) data.reap_skipped = reap.skipped; }
  if (data.reaped) logLine(`reaped ${data.reaped.length} process(es) left in the run's tree: ${killNames(data.reaped)}`);
  if (data.reap_skipped) logLine(`reap skipped ${killNames(data.reap_skipped)}: no longer in the run's job (a reused pid)`);
  if (cmd && ADAPTERS[cmd.parse]) Object.assign(data, ADAPTERS[cmd.parse].endData({ final: spec.final, log: spec.log, model: spec.model }));
  const tx = findSessionTranscript();
  if (tx) data.transcript = tx;
  if (data.cost_usd === undefined) { costCheck(); if (costEst !== null) data.cost_est_usd = costEst; }
  return data;
}

async function runEndChecks(data, outcome) {
  let slopOpen = [];
  if (!rustBlock && slopRuns()) {
    const r = graphRead() ? await rustReady(rustParts({ code: true })) : { ok: true };
    if (r.ok) slopOpen = slopEnd(outcome);
    else { try { const p = couldNotCheck(spec.worktree, r.why); if (p) hostWrite(state, { ...p, lane: spec.lane, run }); } catch (e) { logLine(`slop: the could-not-check hold was not stored: ${e.message.split('\n')[0]}`); } }
    if (slopLast && takesDwarf(spec)) data.slop = runSlop(slopLast);
  }
  if (slopFix) data.autofix = { from: slopFix.from, to: slopFix.to, subject: slopFix.subject };
  if (data.transcript && cmd?.parse === 'claude') {
    try { const s = sizeOfRun(data.transcript, { notesDir: spec.notes ? path.dirname(spec.notes) : null }); if (s) data.ctx = s; } catch (e) { logLine(`session size: ${e.message}`); }
  }
  if (outcome === 'done' && dodOn()) {
    const dodHere = async () => {
      try { return await doneCheck({ worktree: spec.worktree, dod: spec.dod, brief: spec.brief ?? null, dirs: ownDirs(spec), logDir: path.dirname(spec.log), run, locksDir: path.join(path.dirname(path.resolve(state)), 'locks'), state, cache: cacheDirOf(state), since: spec.dod_since ?? null }); }
      catch (e) { return { ok: false, why: `Done check could not run: ${e.message.split(/\r?\n/)[0]}`, at: iso(), dirty: [], changed: [], out_of_scope: [], tests: [], problems: [] }; }
    };
    data.dod = await dodHere();
    const was = !data.dod.ok && slopFix ? await unfixEnd(dodHere) : null;
    if (was) { data.dod = was; slopOpen = slopFix.open; data.autofix.reverted = true; if (data.slop) data.slop = runSlop(slopFix); }   // the unfixed head's check counts again
    logLine(`dod: Done ${data.dod.ok ? 'green' : 'RED: ' + data.dod.why}${data.dod.tests.length ? ' (' + data.dod.tests.map(testLine).join('; ') + ')' : ''}`);
    // RM-a-117: a Scope that grew since the queue is named, so a check-in sees it
    if (data.dod.scope_added?.length) logLine(`dod: Scope added since the queue: ${data.dod.scope_added.join(' ')}${data.dod.scope_added_why ? ` - not counted: ${data.dod.scope_added_why}` : ''}`);
    if (!data.dod.ok) { outcome = 'stopped'; data.outcome = 'stopped'; data.why = `Done check failed: ${data.dod.why}`; }
  }
  if (spec.critique) data.critique = { ...spec.critique, file: String(spec.notes).replace(/\\/g, '/'), findings: findingsCount(read(spec.notes)) };
  return { outcome, slopOpen };
}

// A sweep that already recorded our evidence still needs our post-end steps. Any other refusal keeps the evidence for recovery.
function persistEnd(data) {
  const endFile = endFilePath(state, run);
  try { fs.mkdirSync(path.dirname(endFile), { recursive: true }); fs.writeFileSync(endFile, JSON.stringify({ run, data })); } catch (e) { logLine(`end data not kept: ${e.message}`); }
  try { recordEnd(state, run, data); }
  catch (e) {
    logLine(`end not recorded: ${e.message}`);
    const swept = sweptEnd();
    if (!swept) return false;
    logLine(`the end is the sweep's (${swept.outcome}, ${swept.swept}): the post-end steps run`);
  }
  try { fs.unlinkSync(endFile); } catch { /* no evidence file to remove: the end is already recorded */ }
  return true;
}

function releaseRun() {
  try { fs.unlinkSync(hbPath(state, run)); } catch { /* heartbeat already gone: release the locks anyway */ }
  for (const lf of lockFiles) releaseLock(lf, run);
}

function fillAfterExit() {
  try { for (const f of fillAll(state)) logLine(fillWords(f, path.basename(state))); } catch (e) { logLine(`queue fill failed: ${e.message}`); }
}

// the end's own records, which its follow-up and the next reader need: the deliverable, the run's questions, the adoption's draft
function postEndRecords(outcome) {
  if (outcome === 'done') { try { const d = onRunDone(state, run); if (d) logLine(`deliverable ${d.id} ${d.ev}`); } catch (e) { logLine(`deliverable not recorded: ${e.message}`); } }
  if (spec.notes && spec.role !== 'helper' && spec.kind !== 'checkin') { try { for (const q of postRunAsks(state, run)) logLine(q.id ? `asked the owner: ${q.id} ${q.title}` : `ask not posted: ${q.title} (${q.refused})`); } catch (e) { logLine(`owner asks not posted: ${e.message}`); } }
  if (spec.adopt && !killedByMeta()) {
    try { const a = ingestRead(state, spec, { capped }); logLine(`adopt ${a.id}: ${a.ev}${a.ev === 'retry' ? ' ' + a.run : ''}${a.why ? ` (${a.why})` : ''}`); }
    catch (e) { logLine(`adopt draft not ingested: ${e.message}`); }
  }
}

// what others read later: the roadmap view, the ledger push, the other home's sync - git and network, a minute and more on a loaded machine.
// After the follow-up: they ran before it, so a hand-off's next session waited for them (norn: 23 s at the median, 231 s at worst) and the
// lane read "stopped" meanwhile
function postEndPublish(outcome) {
  try { const v = refreshRoadView(state, spec.refill?.project_file ? loadProject(spec.refill.project_file, spec.refill.meta ? { meta: spec.refill.meta } : {}) : {}); if (v !== 'fresh') logLine(`roadmap view ${v}`); }
  catch (e) { logLine(`roadmap view not rendered: ${e.message}`); }
  if (spec.git_ledger) { try { const n = ledgerStep(spec.git_ledger, `run end ${run} (${outcome})`); if (n) logLine(n); } catch (e) { logLine(`ledger: failed: ${e.message}`); } }
  if (spec.git_ledger) { const n = syncStep(spec.git_ledger, `run end ${run}`); if (n) logLine(n); }
}

// Choose from the checked outcome. Only a resume that actually starts or queues takes over the worktree and the final tick.
function followupPlan({ kind, role, tick, policy }, data, { limit, auth }, slopOpen, retrySeat) {
  const { outcome } = data, done = outcome === 'done', worker = kind !== 'checkin' && role !== 'helper';
  let resume = null;
  if (outcome === 'handoff') resume = data.paused ? pausedEnd : () => autoResume(data.handoff);
  else if (outcome === 'crash' && data.external_term && worker) resume = externalResume;
  else if (outcome === 'nudged') resume = nudgeResume;
  else if (done || data.dod?.ok === false) resume = () => fixEnd(slopOpen, data.dod);
  return { limit: worker ? limit : null, auth, fallback: retrySeat ? (done ? 'no final' : outcome) : null,
    resume, done, tick: policy?.trigger_on_exit !== false && tick };
}

/** what the lane does next, first of all: the re-queue, the resume or the landing, then the freed slot's fill -> the tick's command when one is due (after the publish) */
function postEndFollowup(data, cls, slopOpen, exitMs) {
  const retrySeat = spec.kind === 'checkin' && spec.seats_left?.length && (data.outcome !== 'done' || !(read(spec.final) || '').trim());
  const plan = followupPlan(spec, data, cls, slopOpen, retrySeat);
  if (plan.limit) requeue(plan.limit);
  if (plan.auth) authExit(plan.auth, data);
  if (plan.fallback) fallback(plan.fallback);
  const resumed = plan.resume?.();
  if (data.startup_crash?.verdict === 'eligible') queueStartupRetry(spec, exitMs, logLine);
  if (!resumed) {
    if (plan.done) { critiqueEnd(); landEnd(); }
    dropMergeWt(data.outcome);
  }
  fillAfterExit();
  return !resumed && plan.tick ? plan.tick : null;
}

// controller-window H1b (D6, W5 GAP 2): a step whose words belong in the run log (a missed landing is read there). A detached step has no stdio
// of its own (jobguard's spawn passes none), so node runs it under this wrapper, which appends each line it printed, then its exit, stamped
// as logLine stamps. argv: log file, label, exe, args
const LOGGED = "const [log, what, exe, ...a] = process.argv.slice(1), r = require('child_process').spawnSync(exe, a, { encoding: 'utf8', windowsHide: true, timeout: 6e5 }), at = () => new Date().toISOString();"
  + " require('fs').appendFileSync(log, [...`${r.stdout ?? ''}\\n${r.stderr ?? ''}`.split(/\\r?\\n/).filter(Boolean), r.error ? `failed: ${r.error.message}` : `exit ${r.status}`].map(l => `${at()} ${what}: ${l}\\n`).join(''));";
// a step that outlives the supervisor: out of the run's job (spawnOutside), else a detached child; never waited for. log: its lines in the run log
function detach(what, cmd, { log = false } = {}) {
  try {
    const c = log ? [process.execPath, '-e', LOGGED, spec.log, what, ...cmd] : cmd, away = job ? spawnOutside(c[0], c.slice(1)) : null;
    const pid = away?.pid ?? (() => { const ch = spawn(c[0], c.slice(1), { detached: true, stdio: 'ignore', windowsHide: true }); ch.unref(); return ch.pid; })();
    logLine(`${what} triggered pid ${pid}${away ? (away.breakaway ? ' (breakaway)' : ' (inside)') : ''}`);
  } catch (e) { logLine(`${what} failed: ${e.message}`); }
}
// work-order W5 (PLAN 5.2 piece 2): a DONE lane run takes its work to main at its end - `norn lane land` (lanes.mjs landLane: the tick's
// push and PR steps for this lane), detached so the end never waits on git or GitHub, started before the tick so the push is not left to
// the tick's paths phase. Only a run of Norn's own process tree (spec.tick: the tests' runs have none) on a project lane
function landEnd() {
  const pf = spec.ctx_from ?? spec.refill?.project_file;
  if (!spec.tick || !spec.lane || !pf || spec.kind === 'checkin' || spec.role === 'helper') return;
  detach(`lane ${spec.lane} land`, [process.execPath, NORN_BIN, 'lane', 'land', spec.lane, '--project', pf, '--state', state], { log: true });
}

function noteStartupCrash(end, cls, exitMs, logExit) {
  if (end.outcome !== 'crash' || !cmd || guardFailed) return;
  try {
    const { items } = loadState(state), start = items[run];
    const idle = !!start && !cls.byResult && startupIdle(spec, cmd, Date.parse(start.created), logBefore, logExit);
    const verdict = startupCrash({ spec, start, end, exitMs, idle, classifierFailed: cls.classifierFailed,
      paused: pauseOf(state, run, spec), prior: items[spec.requeueOf] });
    if (verdict) end.startup_crash = verdict;
    if (verdict?.verdict === 'exhausted') logLine(`startup retry of ${spec.requeueOf} exhausted: another idle crash; investigate before dispatching again`);
  } catch (e) { logLine(`startup retry evidence unavailable: ${e.message}`); }
}

async function finish(code, signal, error) {
  if (finished) return;
  const exitMs = Date.now(), logExit = cmd?.stdout === 'log' ? logBytes() : null;
  finished = true;
  await supStartedP;   // the end names the start time: the beat timer runs on until it is known
  stopTimersAndFds();
  logLine(`exit=${code}${signal ? ' signal=' + signal : ''}${error ? ' error=' + error : ''}`);
  const stopBeat = await endBeat();   // the main beat runs on until the end-beat thread has beaten
  clearInterval(timer);
  writeAnswerNote();
  const cls = classifyOutcome(code);
  const data = buildEndData(code, signal, error, cls);
  const checked = await runEndChecks(data, cls.outcome);
  noteStartupCrash(data, cls, exitMs, logExit);
  const outcome = checked.outcome;
  const recorded = persistEnd(data);
  if (recorded) postEndRecords(outcome);
  stopBeat();
  if (recorded) {
    releaseRun();
    try { const gone = stopOrphans(state); if (gone.length) logLine(`helpers stopped with the parent: ${gone.join(', ')}`); } catch (e) { logLine(`helper stop failed: ${e.message}`); }
    const tick = postEndFollowup(data, cls, checked.slopOpen, exitMs);
    postEndPublish(outcome);
    if (tick) detach('tick', tick);
  } else {
    // A stop owns cleanup after a kill, but a supervisor that outlived the kill still fills the freed slot.
    if (!killedByMeta()) { releaseRun(); dropMergeWt(outcome); }
    fillAfterExit();
  }
  await holdGone(job);   // its hold ends before it: a settled run leaves no process (LEAK RED)
  process.exit(0);
}

// GAP-6: a MERGE run's merge worktree goes with the run (DONE, STOPPED, a crash, a limit re-queue: the next start makes a
// fresh one); a HANDOFF keeps it for its resume (the start-time sweep collects it after a day). A norn stop leaves it to that sweep.
function dropMergeWt(outcome) {
  if (!spec.merge_wt || !spec.merge_repo || outcome === 'handoff') return;
  const why = removeWorktreeDir({ repo: spec.merge_repo, wt: spec.merge_wt, force: true });
  logLine(`merge worktree ${spec.merge_wt}: ${why ? `NOT removed (${why}; the next merge start sweeps it)` : 'removed'}`);
}

function killedByMeta() {
  try { return !!loadState(state).items[run]?.history.some(h => h.ev === 'kill'); } catch { return false; }
}
// the end the sweep recorded from this run's evidence (lost.mjs endFromEvidence: data.swept) -> its data | null
function sweptEnd() {
  try { const it = loadState(state).items[run]; return it?.state === 'exited' && it.end?.swept ? it.end : null; } catch { return null; /* a state that does not read: not known as swept - this exit cleans up and exits as before */ }
}

// DWARVES S2: this run's start record (its base, its start time); a record that does not read = none
const startRec = () => { try { return loadState(state).items[run] ?? null; } catch { return null; /* runs.jsonl unread: the end goes on without diff / slop */ } };
// R4 / run-own-commits S3: the lines the run's own commits changed (gitfacts ownDiff: HEAD past its start's base and origin's main ref, a
// merge of main left out - `<base>..HEAD` held every line main changed since the lane last took it) -> { files, added, removed }; no
// base, or git failed = null. Origin's ref only: it moves by a fetch, never by the run (branches.mjs scanRuns)
function runDiff(wt) {
  const base = startRec()?.data.base;
  return base ? ownDiff(gitOf(wt, spec.git), 'HEAD', base, shaOf(wt, 'refs/remotes/origin/main')) : null;
}
// R5: the slop the run itself added - the end check's findings less those of the branch's last check written before this run started
function runSlop(c) {
  const at = startRec()?.created;
  const prev = at ? slopChecks(state).filter(x => x.branch === c.branch && x.at < at).at(-1) : null;
  return slopCounts(c.check.findings, (prev?.findings ?? []).map(x => x.fp));
}

// a usage-limit exit runs again, same spec: a read reset is held by the limit gate (limitgate.mjs: open at the reset + 2 min, or at
// once on a limit-<family> decision - DEC-337: a not_before clock could not follow the owner's early reset); an unread reset closes
// nothing, so it waits 60 min
function requeue(limit) {
  const notBefore = limit.reset ? undefined : new Date(Date.now() + 3600000).toISOString();
  try {
    const { run: _r, log: _l, final: _f, session_id: _s, lockFile: _k, fromQueue: _q, ...rest } = spec;
    const held = notBefore ? `not before ${notBefore}` : `held by the limit gate until ${limit.reset} (+2 min)`;
    logLine(`usage limit (${limit.line}) -> re-queued ${queueRun({ ...rest, notBefore, requeueOf: run }).run} ${held}`);
  } catch (e) { logLine(`re-queue failed: ${e.message}`); }
}

// META-AUTH: the login is down - mark the harness gate (authguard.mjs: every new launch on it holds until a probe passes) and re-queue
// the work run: its own session resumed when the executor resumes by flag and the session exists (a launch that died at its first
// call has none: the same spec again). The queued run is held by the gate, not by a clock. A check-in / helper is not re-queued (the
// next tick / the parent asks again); at most AUTH_REQUEUE_MAX re-queues in a row.
function authExit(auth, data) {
  try { markAuthDown(state, { harness: executorInfo(spec.executor, spec.provider)?.harness ?? spec.executor, line: auth.line, cls: auth.cls, run }); }
  catch (e) { logLine(`auth gate not marked: ${e.message}`); }
  const n = spec.auth_requeues || 0;
  if (spec.kind === 'checkin' || spec.role === 'helper') { logLine(`auth failure (${auth.line}): not re-queued (${spec.kind === 'checkin' ? 'check-in' : 'helper'})`); return; }
  if (n >= AUTH_REQUEUE_MAX) { logLine(`auth failure (${auth.line}): not re-queued (${n}/${AUTH_REQUEUE_MAX} in a row)`); return; }
  try {
    const { run: _r, log: _l, final: _f, session_id: sid, lockFile: _k, fromQueue: _q, resumeSid: _rs, nudge: _n, ...rest } = spec;
    let c = null;
    try { c = capsOf(spec.executor, spec.provider); } catch { /* none */ }
    const resume = !!sid && !!c?.resume && c.resume_style === 'flag' && (!!data.transcript || !spec.projectsDir);
    const q = queueRun({ ...rest, ...(resume ? { resumeSid: sid, promptText: AUTH_RESUME_PROMPT } : spec.nudge ? { promptText: undefined } : {}), auth_requeues: n + 1, requeueOf: run });
    logLine(`auth failure (${auth.line}) -> re-queued ${q.run} (${resume ? 'session ' + sid + ' resumed' : 'same spec, new session'}), held until the login probe passes`);
  } catch (e) { logLine(`auth re-queue failed: ${e.message}`); }
}

// RM-b-106 S6: a check-in that ended non-DONE is run again at once on the first member left of Settings › Controller executors (tick.mjs
// checkinWalk) that starts, which carries the members after it; the new run records fallback_of and becomes the gate baseline in its
// place (its own actions are then not news to the next tick). The leaving member's MCP entry and writable roots go: the next member's
// parts bring their own. The members left were read at tick time: one whose start is refused now (its limit opened since: the leaving
// member's own limit exit closes its whole family) is passed over. Any other failure of a start ends the chain - a run may be half started.
function fallback(why) {
  const { run: _r, log: _l, final: _f, session_id: _s, lockFile: _k, fromQueue: _q, mcp: _m, writable_roots: _w, seats_left: left, ...rest } = spec;
  let id, next;
  for (const [i, m] of left.entries()) {
    try { id = startRun({ ...rest, ...m, ...(left.length > i + 1 ? { seats_left: left.slice(i + 1) } : {}), fallbackOf: run }).run; next = m; break; }
    catch (e) {   // a refused start started nothing: the member after it is tried; anything else stops here
      logLine(`check-in on ${spec.executor} ${why}: the run again on ${m.executor} failed: ${e.message}`);
      if (!(e instanceof RunRefused)) return;
    }
  }
  if (!id) return;
  logLine(`check-in on ${spec.executor} ${why} -> run again on ${next.executor} ${id}`);
  try {
    const g = readGate(state), start = loadState(state).items[id].created;
    // the wait for the next check-in counts from the baseline's start, so the time it ends moves with it
    if (g?.run === run) noteCheckin(state, { run: id, start, live: g.live, budget: g.caps, forced: g.forced, quiet_n: g.quiet_n, mail: g.mail,
      due: g.last?.due ? new Date(Date.parse(g.last.due) + Date.parse(start) - Date.parse(g.start)).toISOString() : null });
  } catch (e) { logLine(`gate baseline not moved: ${e.message}`); }
}

// RM-37: the owner paused this run - its hand-off waits for `norn resume RUN-n`: no verdict here (a run takes ONE resume verdict, and the
// owner's resume records it: pause.mjs resumeRun); the end record's `paused` says why it waits
function pausedEnd() {
  logLine(`paused hand-off: not auto-resumed (norn resume ${run})`);
  return false;
}

// the spec of a resume this supervisor starts (hand-off, fix, nudge): a continuation, never a fill's start. The queue entry the run came
// from (fromQueue) is not carried over - it let a resume skip the doors a fill already passed (RUN-b-549 resumed, while RUN-b-544 and
// RUN-b-545, started directly by a check-in, met queuedAhead, were refused exit 4 and dropped). queue: a full cap or a queued run
// ahead holds the resume queued in fill order - never refused and lost.
function continuation(sp) { const { fromQueue: _q, ...rest } = sp; return { ...rest, queue: true }; }

function autoResume(handoff) {
  let refused, count = spec.resumes || 0, max = spec.policy?.auto_resume_max ?? 2;
  let next = null, spawned = null, held = null;
  try {
    // Judge the same live budget we launch under, before charging the next retry.
    const resume = resumeSpec(continuation(spec), { resumeOf: run, handoffFile: handoff });
    ({ refused, count, max } = autoResumeRefusal(resume, state));
    if (!refused) ({ run: next, spawned, why: held } = startRun({ ...resume, resumes: count + 1 }));
  } catch (e) { refused = e instanceof RunRefused ? `${e.code === 3 ? 'writer' : 'worker cap'}: ${e.message}` : `error: ${e.message}`; }
  try { record(state, { kind: 'run', ev: 'resume', id: run, by: 'launcher', data: next ? { next, count: count + 1, max, ...(held ? { held } : {}) } : { refused, count, max } }); }
  catch (e) { if (!(e instanceof RecordError)) throw e; logLine(`resume not recorded: ${e.message}`); }
  logLine(next ? `auto-resume -> ${next} (${count + 1}/${max}) ${held ? `queued, ${held}` : spawned}` : `auto-resume refused: ${refused}`);
  if (next && spec.ledger) {
    const utc = new Date().toISOString().replace(/:\d\d\.\d+Z$/, 'Z');
    try { fs.appendFileSync(spec.ledger, `- auto ${utc}: lane ${spec.lane} HANDOFF -> auto-resumed (${count + 1}/${max}, same brief, ${spec.executor} ${spec.model ?? '-'} ${spec.effort ?? '-'}) ${next}${held ? ` (queued, ${held})` : ''}\n`); }
    catch (e) { logLine(`ledger append failed: ${e.message}`); }
  }
  return next;
}
// RM-a-90 (MAIL-a-470): exit 143 that no norn stop explains = a kill from outside (a worker's Git Bash kill, taskkill /T on a reused parent
// pid took the run's tree). The run did nothing wrong: it resumes as a hand-off would, within the auto-resume limit, and the launcher
// reviews the end (routine external_resume) so it waits for no check-in. A refused resume leaves the end to the check-in as before.
function externalResume() {
  const next = autoResume(undefined);
  if (next) { try { record(state, { kind: 'run', ev: 'review', id: run, by: 'launcher', data: { refs: [next], routine: 'external_resume', why: `exit 143 from outside (no norn stop) -> auto-resumed ${next}` } }); } catch (e) { if (!(e instanceof RecordError)) throw e; logLine(`review not recorded: ${e.message}`); } }
  return next;
}

// META-SLOP-A (REVIEW-FABLE 3) + RM-44 D1: the run-end check. Every lane run end whose branch has commits past main is checked on its
// diff, whatever the outcome (an unchecked end read as clean and let PR #11's cycle through); the check is stored (checks.jsonl) and
// its open BLOCK findings (no waiver) hold the branch's merge. -> the open findings and, at a DONE, the second voice's its author has not
// settled (they hold nothing) ([] = none, or not checked)
function slopRuns() { return !(spec.kind === 'checkin' || spec.role === 'helper' || spec.readonly || !spec.worktree || !slopOn(spec.policy) || killedByMeta()); }
function slopEnd(outcome) {
  if (!slopRuns()) return [];
  // RM-43: the model rules read a DONE once (mostly at its `norn done`), on the voice route the launch picked (policy.slop.voice), with the
  // brief's lines; any other end, and a landing's, hands their findings to nobody, so it spends no read
  let brief = null;
  try { brief = spec.brief ? fs.readFileSync(spec.brief, 'utf8') : null; } catch (e) { logLine(`slop: brief unreadable (${e.code}): the model rules read without it`); }
  const projectDir = spec.policy?.slop?.project_dir, voice = outcome === 'done' && !isLandingStage(spec.stage) ? spec.policy?.slop?.voice ?? null : false;
  const check = () => {
    let c;
    // SloppaChoppa 2 S2: endCheck reads the check `norn done` stored at this head and rule set instead of running it twice
    try { c = endCheck({ repo: spec.worktree, state, projectDir, voice, brief, lane: spec.lane, run, after: spec.slopOf ?? spec.dodOf ?? null }); } catch (e) {
      // SPEC 1.3 F7: a check that threw is no "no findings" - the branch is held "could not check" (the dashboard and the digest show it);
      // no resume: the worker cannot fix the check, and the door runs its own
      const why = e.message.split('\n')[0];
      logLine(`slop: could not check: ${why}`);
      try { const p = couldNotCheck(spec.worktree, why); if (p) hostWrite(state, { ...p, lane: spec.lane, run }); } catch (e2) { logLine(`slop: the could-not-check hold was not stored: ${e2.message.split('\n')[0]}`); }
      return null;
    }
    if (!c) return null;   // no lane branch (on main, detached, no main to diff against), or no commits past main
    const unrun = c.check.findings.filter(f => f.unrun).map(f => f.rule);
    logLine(`slop: ${c.open.length} open BLOCK finding(s)${c.asks.length ? `, ${c.asks.length} of the second voice not settled` : ''} on ${c.branch} (${c.result ? c.result.ran.join(' ') : `the check stored at ${c.check.head.slice(0, 7)} by ${c.check.run ?? '-'}`}${unrun.length ? '; could not run ' + unrun.join(' ') : ''})`);
    return c;
  };
  const c = check();
  if (!c) return [];
  slopBranch = c.branch;
  slopLast = c;
  // SloppaChoppa 2 S1c (SPEC 3.5, Q3 yes): what the rules' fix lists cover is fixed by code and committed on the lane branch (nothing
  // pushed), the new head checked; only the rest goes to the resume. Not again at a head whose fix was reverted (a resume's end).
  const all = x => [...x.open, ...x.asks];
  if (!c.open.length || revertedAt(state, c.branch, c.check.head)) return all(c);
  let f = null;
  try { f = autofixCommit({ repo: spec.worktree, base: c.check.base, open: c.open, rules: projectSlop({ projectDir }).rules, tool: makeTool(), off: fixOff(state) }); }
  catch (e) { logLine(`slop: autofix failed, nothing committed: ${e.message.split('\n')[0]}`); }
  if (!f) return all(c);
  slopFix = { ...f, branch: c.branch, check: c.check, open: all(c) };
  hostWrite(state, { type: 'outcome', branch: c.branch, lane: spec.lane, run, head: f.from, fix: f.to, action: 'autofix', findings: f.fixed });
  logLine(`slop: ${f.subject}: ${f.to.slice(0, 7)} on ${f.from.slice(0, 7)}`);
  const c2 = check();
  if (c2) slopLast = c2;
  return c2 ? all(c2) : [];
}
// SPEC 3.5 safety: the Done check is red on the fixed head -> it runs on the unfixed one; green there means the fix broke it: the branch
// goes back to the unfixed head (reset --keep: the run's other uncommitted files stay), the unfixed head's check holds again and its
// findings go to the resume -> that green check | null (red there too: the fix stays)
async function unfixEnd(dodHere) {
  const back = sha => { try { gitRun(spec.worktree, ['reset', '-q', '--keep', sha]); return true; } catch (e) { logLine(`slop: reset to ${sha.slice(0, 7)} failed: ${e.message.split('\n')[0]}`); return false; } };
  if (!back(slopFix.from)) return null;
  const was = await dodHere();
  if (!was.ok) { back(slopFix.to); logLine(`dod: red on the unfixed head ${slopFix.from.slice(0, 7)} too: the autofix stays`); return null; }
  try {
    const k = slopFix.check;
    hostWrite(state, { ...k, type: 'check', voice_reads: 0, blocks: k.findings.filter(f => f.new && f.level === 'BLOCK' && !f.shadow) });   // stored again, not read again
    const { off } = hostWrite(state, { type: 'outcome', branch: slopFix.branch, lane: spec.lane, run, head: slopFix.from, fix: slopFix.to, action: 'reverted', findings: slopFix.fixed });
    logLine(`slop: autofix reverted: the Done check is red on ${slopFix.to.slice(0, 7)} and green on ${slopFix.from.slice(0, 7)}; the branch is back there${off.length ? `; autofix OFF for ${off.join(', ')}` : ''}`);
  } catch (e) { logLine(`slop: the revert was not recorded: ${e.message.split('\n')[0]}`); }
  return was;
}

// a DONE with open slop findings and / or a red Done check goes back to the SAME lane ONCE, as one resume carrying both lists (slop
// first, the order they ran; the same session where the executor resumes by flag). A list its own resume already carried is not
// sent again: a second BLOCK / a second red is the check-in's to decide.
function fixEnd(open, d) {
  const slop = open.length && !spec.slopOf ? open : [], dod = d?.ok === false && !spec.dodOf ? d : null;
  if (open.length && spec.slopOf) logLine(`slop: findings left again after the slop resume of ${spec.slopOf}: no second resume, the check-in decides`);
  if (d?.ok === false && spec.dodOf) logLine(`dod: red again after the Done resume of ${spec.dodOf}: no second resume, the check-in decides`);
  if (!slop.length && !dod) return false;
  let next = null, refused = null;
  try {
    // the full slop list goes to a file; the prompt carries a summary that names it (solve-shack RUN-140)
    const list = slop.length ? path.join(RESULT_DIR, 'slop-blocks.md') : null;
    if (list) { fs.mkdirSync(RESULT_DIR, { recursive: true }); fs.writeFileSync(list, slopList(slop)); }
    const promptText = [...(slop.length ? [slopPrompt(slop, null, { listFile: fwdPath(list) })] : []), ...(dod ? [dodPrompt(dod, null)] : []), ...(spec.brief ? [`Your brief: ${spec.brief}`] : [])].join('\n');
    const s = startRun(resumeSpec(continuation(spec), { resumeOf: run, ...(slop.length ? { slopOf: run } : {}), ...(dod ? { dodOf: run } : {}), ...(nudgeable() ? { resumeSid: spec.session_id } : {}), promptText }));
    next = s.run; if (s.queued) logLine(`resume ${next} queued: ${s.why}`);
    try { if (slop.length) hostWrite(state, { type: 'outcome', branch: slopBranch, lane: spec.lane, run, head: gitRun(spec.worktree, ['rev-parse', 'HEAD']).trim(), action: 'resume', findings: slop }); }
    catch (e) { logLine(`slop: the resume outcomes were not recorded: ${e.message.split('\n')[0]}`); }
  } catch (e) { refused = e instanceof RunRefused ? `${e.code === 3 ? 'writer' : 'worker cap'}: ${e.message}` : `error: ${e.message}`; }
  const what = { ...(slop.length ? { slop: slop.length } : {}), ...(dod ? { dod: dod.why } : {}) };
  try { record(state, { kind: 'run', ev: 'resume', id: run, by: 'launcher', data: next ? { next, ...what } : { refused, ...what } }); }
  catch (e) { if (!(e instanceof RecordError)) throw e; logLine(`resume not recorded: ${e.message}`); }
  logLine(next ? `resumed ${next} with ${slop.length ? `${slop.length} slop finding(s)` : ''}${slop.length && dod ? ' and ' : ''}${dod ? "the Done check's evidence" : ''}` : `resume refused: ${refused}`);
  return !!next;
}

// META-DOD 3: a planning run ended DONE -> `norn critique` queues its ONE review (the CLI resolves the review executor as norn run does;
// it says SKIPPED when policy.dod.critique is off or the run is no plan run). Before the queue fill below, so the review starts at once.
function critiqueEnd() {
  if (spec.kind === 'checkin' || spec.role === 'helper' || spec.critique || !spec.notes || !spec.ctx_from || killedByMeta()) return;
  try { if (loadState(state).items[run]?.data.class !== 'planning' || !critiqueOn(specPolicy(spec))) return; } catch (e) { logLine(`critique: policy not read: ${e.message}`); return; }
  const r = spawnSync(process.execPath, [NORN_BIN, 'critique', '--run', run, '--project', spec.ctx_from, '--state', state, ...(spec.locksDir ? ['--locks', spec.locksDir] : []),
    ...(spec.tick ? [] : ['--no-tick'])], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  logLine(`critique: ${`${r.stdout || ''}${r.stderr || ''}`.trim().split(/\r?\n/)[0] || `exit ${r.status ?? r.error?.message}`}`);
}

// NORN-RUST-FRESH: the parts a run reads - norn-hook when its executor runs the hooks, norn-code when the end check's rules read the
// code graph (this engine's own), and with worktree every part of the lane worktree's own engine (a checkout of Norn: its tests
// import that engine; a work run only)
function rustParts({ hook = false, code = false, worktree = false }) {
  const work = worktree && !!spec.worktree && spec.kind !== 'checkin' && spec.role !== 'helper' && !spec.readonly;
  return partsOf({ parts: [...(hook ? ['hook'] : []), ...(code ? ['code'] : [])], worktree: work ? spec.worktree : null });
}
// the end check reads the code graph when it runs and its rules read it (rustbin graphReads: the one condition, `norn done`'s too)
function graphRead() {
  if (!slopRuns()) return false;
  try { return graphReads(projectSlop({ projectDir: spec.policy?.slop?.project_dir }).rules, spec.worktree); }
  catch (e) { logLine(`rust: the slop rules did not load (${e.message.split('\n')[0]}): the check names it`); return false; }
}
/** ensureParts with the run log: what was built, cargo's own error output, the ONE reason -> its result (a throw is that reason too) */
async function rustReady(list) {
  let r;
  try { r = await ensureParts(list, { err: s => logLine(`cargo:\n${s.split(/\r?\n/).slice(-30).join('\n')}`) }); }
  catch (e) { r = { ok: false, built: [], why: `the Rust parts could not be checked: ${e.message.split('\n')[0]}` }; }
  if (r.built.length) logLine(`rust: built ${r.built.join(', ')}`);
  if (!r.ok) logLine(`rust: ${r.why}`);
  return r;
}
// META-DOD 1: the Done check applies to a lane work run whose brief passed the Ready gate (spec.dod.ready, norn run)
function dodOn() {
  return !!spec.dod?.ready && !!spec.worktree && spec.kind !== 'checkin' && spec.role !== 'helper' && !spec.readonly && !killedByMeta();
}

// ---------- META-GTP-MAIL piece 3: NUDGE (GT-PARITY-PLAN 2.7; Gas Town internal/cmd/nudge.go:49-68,267-291, internal/nudge/queue.go:68-92
// cited: they type into an idle tmux pane or queue with DeliverAfter - a headless run has no pane). An urgent mail not acked within
// policy mail.nudge_after_min on THIS running run: claim it (mail nudge, once), stop the executor's tree, end as outcome nudged and
// resume the SAME session (--resume <sid>) with the mail as the prompt - the HANDOFF auto-resume path. Never during QUIET or while
// the GPU lock is held, never when the resume would be refused (paused, the weekly guard): then it waits and checks again.
// Only a work run whose executor resumes a session by flag (caps.resume + resume_style, a session id: claude, the fake).
function nudgeable() {
  if (spec.kind === 'checkin' || spec.role === 'helper' || !spec.session_id) return false;
  try { const c = capsOf(spec.executor, spec.provider); return !!c?.resume && c.resume_style === 'flag'; } catch { return false; }
}
const afterMin = () => spec.policy?.mail?.nudge_after_min ?? NUDGE_AFTER_MIN;
function nudgeWait(why) { if (why !== nudgeWaitLast) logLine(`nudge waits: ${why}`); nudgeWaitLast = why; }
function nudgeCheck() {
  if (finished || nudging || !childPid) return;
  let due;
  try { due = nudgeDue(state, { run, afterMin: afterMin(), quiet: spec.quiet, gpuLock: spec.gpu_lock }); }
  catch (e) { nudgeWait(`mail not readable: ${e.message}`); return; }
  if (!due) return;
  const why = due.wait || (holdsStarts(readPause(spec.paused)) ? 'paused' : null) || usageRefusal(spec, state, { rate: false });
  if (why) { nudgeWait(`${why} (${due.mail.id})`); return; }
  try { record(state, { kind: 'mail', ev: 'nudge', id: due.mail.id, by: 'launcher', data: { run } }, { run }); }
  catch (e) { if (!(e instanceof RecordError)) throw e; logLine(`nudge ${due.mail.id} not claimed: ${e.message}`); return; }   // acked meanwhile
  nudging = { mail: due.mail, afterMin: afterMin() };
  logLine(`nudge: ${due.mail.id} (urgent, not acked in ${afterMin()} min) -> stopping the run's tree, resuming session ${spec.session_id}`);
  killTree(childPid, { state, killer: `${run} supervisor ${process.pid}`, reason: `nudge ${due.mail.id}: resume session ${spec.session_id}` });
}
function nudgeResume() {
  const id = nudging.mail.id;
  let next = null, refused = null;
  try {
    const s = startRun(resumeSpec(continuation(spec), { resumeOf: run, resumeSid: spec.session_id, nudge: id, promptText: nudgePrompt(nudging.mail, nudging.afterMin) }));
    next = s.run; if (s.queued) logLine(`nudge ${id}: resume ${next} queued: ${s.why}`);
  } catch (e) { refused = e instanceof RunRefused ? `${e.code === 3 ? 'writer' : 'worker cap'}: ${e.message}` : `error: ${e.message}`; }
  try { record(state, { kind: 'run', ev: 'resume', id: run, by: 'launcher', data: next ? { next, nudge: id } : { refused, nudge: id } }); }
  catch (e) { if (!(e instanceof RecordError)) throw e; logLine(`resume not recorded: ${e.message}`); }
  logLine(next ? `nudge ${id} -> resumed ${next} (session ${spec.session_id})` : `nudge ${id}: resume refused: ${refused}`);
  return !!next;
}

// ---------- META-CTX-ENFORCE R1 (owner DIR-56): the hard max in code. Every hbMs the run's CURRENT context (its transcript's last
// request) is held against its role's hard_max_k from the CURRENT project policy (ctxlimit.mjs); past it the tree is stopped and
// the run ends as HANDOFF (Norn writes its result + HANDOFF.md; committed work is kept; auto-resume as for any HANDOFF) - a landing
// run ends STOPPED, never resumed. The no-new-step
// and hand-off orders before it are the PostToolUse hook's (norn mail check --inject). A claude-shaped run with a transcript only.
// hook-fast S1: the mail flag (mail.mjs flagFile) for queued mail no sender flagged - another home's, synced in, or a sender that
// crashed between its record and the flag. The hook (norn-hook) starts Node only on the flag.
function flagCheck() {
  if (finished || !childPid) return;
  try { if (mailWaiting(state, run)) raiseFlag(state, run); } catch (e) { logLine(`mail flag check: ${e.message}`); }
}
function ctxWatched() { return cmd?.parse === 'claude' && !!spec.session_id && !!spec.projectsDir; }
const ctxStopWhy = f => `context ${Math.round(f.ctx / 1000)}k past the hard max (${f.hard_max_k}k, role ${f.role}): Norn ended this landing run; a fresh landing run lands the branch`;
// the hand-off Norn writes at the hard max: its Read-next list is the brief, the run's own log and the branch's diff
const forcedHandoff = f => ({ run, outcome: 'handoff', summary: `forced at ${Math.round(f.ctx / 1000)}k context (hard max ${f.hard_max_k}k, role ${f.role})`,
  handoff: `# Forced hand-off (Norn, ${iso()})\n\nThe context reached ${Math.round(f.ctx / 1000)}k, past the hard max (${f.hard_max_k}k) of role ${f.role}: Norn ended this run. `
    + 'Committed work is kept; anything uncommitted is still in the worktree. Re-check the worktree HEAD + git status, then continue from the brief.\n\n'
    + `## Read next\n${spec.brief ? `- ${fwdPath(spec.brief)} - the brief\n` : ''}${spec.notes ? `- ${fwdPath(spec.notes)} - this run's own log: what it did and where it stopped\n` : ''}`
    + '- `git diff --stat main...HEAD` - what the branch changed so far (in the worktree)\n' });
// What this run has cost the Claude account so far, at list price (livecost.mjs, read on from its last offset): it stands in every beat. The CLI
// writes its own figure only when it ends by itself, so a run that was cut off (the hard max, a nudge, a stop) or that crashed had none and
// its spend read $0 from then on. The record that ends it takes this one: the end record here, a stop's and the sweep's from the heartbeat
function costCheck() {
  if (!ctxWatched() || spec.provider) return;
  try {
    ctxFile ??= findTranscript(spec.projectsDir, spec.session_id);
    costFrom ||= Date.parse(startRec()?.created ?? '');   // a resumed session's file holds its earlier runs too
    const c = ctxFile && costFrom ? liveRunCost({ transcript: ctxFile, started: costFrom, model: spec.model }) : null;
    if (c) costEst = Math.round(c.usd * 1e4) / 1e4;
  } catch (e) { logLine(`cost so far not read: ${e.message}`); }
}
function ctxWait(why) { if (why !== ctxWaitLast) logLine(`context check waits: ${why}`); ctxWaitLast = why; }
function ctxCheck() {
  if (finished || ctxForced || nudging || !childPid) return;
  ctxFile ??= findTranscript(spec.projectsDir, spec.session_id);
  if (!ctxFile) return;
  let c;
  try { c = ctxLimits(specPolicy(spec), ctxRole(spec)); } catch (e) { ctxWait(`policy not readable: ${e.message}`); return; }
  const ctx = transcriptCtx(ctxFile), level = ctxLevel(ctx, c);
  if (spec.mail_hook && orderDue(state, run, level)) raiseFlag(state, run);   // hook-fast S1: the hook's order goes out at the next tool call
  if (level !== 'hard_max') return;
  // oh-handoff S8: a landing run (MERGE, resolve) never hands off - it ends STOPPED and nothing resumes it; the merge queue or the
  // check-in queues a fresh landing run, as for any unlanded deliverable. ctxForced = what finish needs: the end's outcome and why, and at (its record)
  const at = { ctx, hard_max_k: c.hard_max_k, role: c.role }, landing = isLandingStage(spec.stage), forced = landing ? 'stopped' : 'handoff';
  ctxForced = { at, outcome: forced, ...(landing ? { why: ctxStopWhy(at) } : {}) };
  logLine(`context ${Math.round(ctx / 1000)}k past the hard max (${c.hard_max_k}k, role ${c.role}): stopping the executor, the run ends as ${forced.toUpperCase()}`);
  // the run's result is the one Norn writes for it - unless the worker ended that way itself first (its own text is better)
  if (spec.role !== 'helper' && spec.kind !== 'checkin' && spec.kind !== 'audit' && readResult(RESULT_DIR, { run, since: supStarted })?.outcome !== forced) {
    try { writeResult(RESULT_DIR, landing ? { run, outcome: 'stopped', why: ctxForced.why } : forcedHandoff(at)); }
    catch (e) { logLine(`forced ${forced} not written: ${e.message}`); }
  }
  killTree(childPid, { state, killer: `${run} supervisor ${process.pid}`, reason: `context ${Math.round(ctx / 1000)}k past the hard max ${c.hard_max_k}k` });
}
