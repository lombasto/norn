// Runs (META-GENERAL-DESIGN D6-D9, 3.3 run row, 5): `norn run` launch half, worktree lock, heartbeats,
// executor command lines via harness adapters, lost sweep, stop (the kill tree: killtree.mjs). The detached body is supervisor.mjs. Node built-ins only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { threadId } from 'node:worker_threads';
import { runSteps, runStepsAsync } from './steps.mjs';
import { NID } from './nid.mjs';
import { record, recordAsync, readEvents, fold, recordsFile, RecordError, holdOf, holdMessage, HELD_EXIT, noteRefusal, laneId, homeOf, loadShared, PRIORITIES, idNum } from './records.mjs';
import { busyRefusal, BUSY_EXIT, mainFixRefusal } from './checkinguards.mjs';
import { BUILTIN, isApi, capDefault, capsOfRun, executorInfo, providerEnv } from './executors.mjs';
import { adapterFor, harnessOf } from './harness/index.mjs';
import { findTranscript } from './harness/claude.mjs';
import { makeEval, evalAll, checkRefs, AfterError, readyWords, follow } from './after.mjs';
export { readyWords };
import { writeQueueView, sleepMs } from './views.mjs';
import { noteFillWhy } from './mqwhy.mjs';
import { spawnOutside } from './jobguard.mjs';
import { killTree, killTreeAsync } from './killtree.mjs';
import { projectStates, briefStats, scopeFiles, redoOf } from './runfacts.mjs';
import { parseReady } from './ready.mjs';
import { usageRefusal, onAccount, isMergeStage, isLandingStage, isPrFix, fixesMain } from './usageguard.mjs';
import { isApi as apiBilling } from './billing.mjs';
import { fixFacts } from './prcache.mjs';
import { authRefusal, probeAuth, matchExcerpt } from './authguard.mjs';
import { limitRefusal, openLimits, limitFallback, limitModelOf } from './limitgate.mjs';
import { briefMarker } from './mergebrief.mjs';
import { slotKey, ensureMergeWorktree, sweepMergeWorktrees, mergeWorktrees } from './mergewt.mjs';
import { mailHook, raiseFlag } from './mail.mjs';
import { scopeHookOf, guardSettings, writeScopeFile, launchScope } from './scope.mjs';
import { specPolicy, ctxLimits, ctxRole } from './ctxlimit.mjs';
import { workClass, isFable } from './workclass.mjs';
import { resolveAtFill, launchSig } from './launchpolicy.mjs';
import { floorOf, raiseToFloor, floorBinds } from './floor.mjs';
import { pathKey, metaRoot, loadProject } from './config.mjs';
import { headOf } from './gitfacts.mjs';
import { withCrew, pickDwarf, dwarfOverride, readCrew, crewState, projectOf, CrewError } from './crew.mjs';
import { memoryBlock, memoryLessons, landedLessons, withMemory } from './lessons.mjs';
import { shareOf, slotVerdict } from './share.mjs';
import { resultDir, readResult, NO_RESULT } from './result.mjs';
import { readPause, holdsStarts, pauseTerm, heldPriority } from './pausemode.mjs';
import { claimWork, claimHold, renewWork, workKey, readSync, updateSync, leaderWhy } from './claims.mjs';
import { ClaimsError, readClaims, fedOf } from './claimsref.mjs';
import { touchedOf, workOf, gatherIntents, briefIntent, casesOf, rulingsOf, ringReleases, openCase, caseAction, foldLines, queuedSince, familyOf } from './intents.mjs';
import { collisions, collidePolicy, holdsOf, holdTerm, workerLine, hitLines, caseKey, otherOf, ringsOf, ringWhy } from './collide.mjs';
import { prompt as basePrompt } from './harness/common.mjs';
export { touchedOf };   // the tick renews claims with it; intents.mjs gathers every git fact of open work
import { syncPolicy, reservedHelpOn, crewMemoryOn, POLICY_DEFAULTS, MACHINE_DEFAULTS, renameRetry, renameRetryAsync } from './policy.mjs';

const fwd = p => String(p).replace(/\\/g, '/');
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SUPERVISOR = path.join(HERE, 'supervisor.mjs');
export { FAKE } from './harness/fake.mjs';
export const HB_MS = 30000;      // heartbeat period (D7)
export const STALE_MS = 120000;  // liveness threshold (D7)

export class RunRefused extends Error { constructor(msg, code) { super(msg); this.code = code; } }
export class RunError extends Error { constructor(msg, code = 2) { super(msg); this.code = code; } }

// built-in executor -> RUN kind + the machine budget caps that count it (exit 4); typed executors (o.provider = the entry) are data (executors.mjs)
const CAP_LABEL = { max_claude_workers: 'claude', max_codex: 'codex', max_sol: 'codex-sol', max_astra: 'codex-astra', max_agy: 'agy' };
const infoOf = o => executorInfo(o.executor, o.provider);
const unknownExecutor = ex => new RunError(`unknown executor ${JSON.stringify(ex)} (${Object.keys(BUILTIN).join(' | ')} | a configured typed executor name)`);

// ---------- executor command lines: the harness adapters (engine/lib/harness/<family>.mjs, H2) ----------
export { prompt } from './harness/common.mjs';
// META-GTP-MAIL delivery (a): a run whose adapter runs the mail hook (caps.hooks settings + adapter.mailHook: claude) gets the
// PostToolUse hook (norn-hook mail -> `norn mail check --inject` while its flag is up); the others read mail by MCP norn_mail + their headless line (HEADLESS_MAIL)
export function mailHookOf(o) {
  const fam = harnessOf(o.executor, o.provider);
  const a = fam ? adapterFor(fam) : null;
  return a?.mailHook && a.caps.hooks === 'settings' && o.state ? mailHook(o.state) : undefined;
}
// META-DOD 2: the same executors get the scope guard (scope.mjs): deny rules, the write block and the PreToolUse hook - write runs only
// ROUND 2: only for a project whose CURRENT policy.dod.scope is on (default off), read at each launch (a resume too); TEST-GOVERNANCE S1:
// with it off, the hook alone for the shell tools (policy.tests and the tree-kill refusal, RM-a-90: the full-suite deny reaches every run, a resume too)
export function scopeOfLaunch(o) {
  const h = mailHookOf(o) && scopeHookOf(o);
  return h ? guardSettings(specPolicy({ ctx_from: policySource(o) }), o, h) : undefined;
}
/** the project.json whose CURRENT policy binds a run (policy.context, policy.dod.scope) */
const policySource = o => o.ctx_from ?? o.refill?.project_file ?? o.env?.META_PROJECT;

// a landing run's prompt has the landing DONE line (no hand-off: oh-handoff S8); the adapters build it from the same flag
const runPrompt = o => basePrompt({ ...o, landing: isLandingStage(o.stage) });
/** The command { exe, args, stdin, stdout, parse } of run spec `o`, built by its executor's harness adapter. */
export function buildCommand(o) {
  const family = harnessOf(o.executor, o.provider);
  if (!family) throw unknownExecutor(o.executor);
  // A provider runs the claude CLI without --remote-control (that would bind the session to the owner's claude.ai account).
  return adapterFor(family).command({ ...o, landing: isLandingStage(o.stage), remote: o.executor === 'claude' });
}

// ---------- worktree lock: state/locks/<sha1(worktree)>.json {run, pid, ts} ----------
export const normWt = pathKey;   // a worktree's identity in any spelling (8.3 short name, link, case): lock files key on it
export const lockPath = (locksDir, wt) => path.join(locksDir, crypto.createHash('sha1').update(normWt(wt)).digest('hex') + '.json');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
// Windows sharing / delete-pending errors on a lock or flag file are transient (graceful-fs's EPERM practice, as renameRetry): retried
// on the monotonic clock up to STALE_MS, then thrown - a caller logs it; never a silent lost wakeup (META-OOTB-FIX FLOW-STALL)
const TRANSIENT = ['EPERM', 'EACCES', 'EBUSY'];
function retryTransient(fn, what) {
  const t0 = performance.now();
  for (;;) {
    try { return fn(); } catch (e) {
      if (!TRANSIENT.includes(e.code)) throw e;
      if (performance.now() - t0 > STALE_MS) throw new RunError(`${what}: ${e.code} for ${STALE_MS} ms`);
      sleepMs(25);
    }
  }
}
const writeAtomic = (f, obj) => { const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(obj)); renameRetry(t, f); };
// the dash server's writeAtomic (dash-speed S7): the same tmp + rename, its Windows rename retries on a timer
async function writeAtomicAsync(f, obj) { const t = `${f}.${process.pid}.tmp`; await fs.promises.writeFile(t, JSON.stringify(obj)); await renameRetryAsync(t, f); }

// refresh only while the lock still names this run (a stop / stale break must not be undone). CI-47921379100: a beat refreshes the
// locks after its .hb, on the beat's thread; writeAtomic's rename retry (40 x 25 ms) onto a lock file held open held each next .hb back
// ~1.3 s, past the stale limit on a loaded runner. CI-48214747934: its 4 x 25 ms retry still did - 390-690 ms on a loaded box (every
// wait oversleeps): the lock is a beatWrite (one rename try, then in place). A torn read meanwhile is safe: acquireLock refuses a lock
// that does not parse, refreshLock skips that one refresh
export function refreshLock(file, run, extra = {}) {
  if (!file) return false;
  const cur = readJson(file);
  if (!cur || cur.run !== run) return false;
  beatWrite(file, JSON.stringify({ ...cur, run, ...extra, ts: new Date().toISOString() }));
  return true;
}
export function releaseLock(file, run) {
  if (!file) return;
  const cur = readJson(file);
  if (cur && cur.run === run) { try { fs.unlinkSync(file); } catch { /* gone */ } }
}
/** releaseLock on fs.promises (the dash server's stop) */
export async function releaseLockAsync(file, run) {
  if (!file) return;
  let cur = null; try { cur = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { /* none */ }
  if (cur && cur.run === run) { try { await fs.promises.unlink(file); } catch { /* gone */ } }
}

export function acquireLock(locksDir, wt, { run, pid = process.pid, staleMs = STALE_MS } = {}) {
  fs.mkdirSync(locksDir, { recursive: true });
  const file = lockPath(locksDir, wt);
  for (let i = 0; i < 3; i++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ run, pid, ts: new Date().toISOString(), worktree: normWt(wt) }), { flag: 'wx' });
      const h = { run, file, release: () => releaseLock(file, h.run), refresh: extra => { const ok = refreshLock(file, h.run, extra); if (extra?.run) h.run = extra.run; return ok; } };
      return h;
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
      const cur = readJson(file);
      const ts = cur ? Date.parse(cur.ts) : NaN;
      if (!cur || !(Date.now() - ts > staleMs)) throw new RunRefused(`worktree ${wt} is held by ${cur?.run ?? '(being written)'} pid ${cur?.pid ?? '?'}`, 3);
      try { fs.unlinkSync(file); } catch { /* another breaker */ }
    }
  }
  throw new RunRefused(`worktree ${wt}: lock contended`, 3);
}

// META-MERGELOCK (DEC-103 / DEC-104): the ONE home of "which checkouts does run spec o write". Its own worktree; a MERGE stage
// works in its own merge worktree (GAP-6: mergeSpec made it the run's; never the owner's checkout) and a rebase brief also writes
// the lane worktree it rebases in. Every lock holder (startRun, the supervisor's beat + exit, norn stop, the fill's wait) takes
// the list from here.
export function writeTrees(o) {
  if (o.kind === 'audit' || o.critique) return [];   // META-TEND P5: a read-only audit writes no tree; nor does a plan review (META-DOD 3)
  const own = o.worktree ? [o.worktree] : [];
  if (!isMergeStage(o.stage)) return own;
  const m = markerOf(o);
  return m?.mode === 'rebase' && m.worktree && !own.some(w => normWt(w) === normWt(m.worktree)) ? [...own, m.worktree] : own;
}
const markerOf = o => { try { return briefMarker(fs.readFileSync(o.brief, 'utf8')); } catch { return null; } };   // no brief: the spec decides
// take the lock of every tree in order; one held = release the ones taken, refuse (exit 3). One handle over them all.
function acquireTrees(locksDir, trees, opts) {
  const hs = [];
  try { for (const wt of trees) hs.push(acquireLock(locksDir, wt, opts)); } catch (e) { for (const h of hs) h.release(); throw e; }
  return handleOf(hs);
}
const handleOf = hs => ({ file: hs[0]?.file ?? null, files: hs.map(h => h.file), refresh: extra => hs.every(h => h.refresh(extra)), release: () => { for (const h of hs) h.release(); }, hs });
/** the trees of spec o (writeTrees) whose lock is fresh and names another run: [{ tree, run, own }] */
export function heldTrees(o, staleMs = STALE_MS) {
  if (!o.locksDir) return [];
  return writeTrees(o).map((tree, i) => ({ tree, own: i === 0, cur: readJson(lockPath(o.locksDir, tree)) }))
    .filter(({ cur }) => cur && !(Date.now() - Date.parse(cur.ts) > staleMs)).map(({ tree, own, cur }) => ({ tree, own, run: cur.run ?? 'a writer' }));
}
const heldWords = h => (h.own ? `worktree held by ${h.run}` : `lane worktree ${fwd(h.tree)} held by ${h.run}`);

// ---------- GAP-6: merges in their own merge worktrees - the merge slots (policy.merge.parallel) ----------
// a MERGE run whose brief names a merge worktree (marker merge_wt) works there, whatever --worktree said: the spec's worktree is
// it (the lock, the cwd, the scope guard), merge_wt + merge_repo say Norn makes it at the start and removes it at the end.
// MAIL-10 (solve-shack RUN-134, a check-in's --stage MERGE2): only MERGE is a merge stage, so a merge brief under any other stage
// ran in the lane worktree with its merge worktree never made, nor kept by the next merge's sweep: refused. So is a merge brief
// that names no merge worktree. A brief without the marker (hand-written) is no merge brief: it runs as given.
export function mergeSpec(o) {
  const m = o.brief ? markerOf(o) : null;
  if (!m) return o;
  if (!isMergeStage(o.stage)) throw new RunError(`stage ${o.stage ?? '(none)'}: ${fwd(o.brief)} is a merge brief (meta-merge marker) - start it as --stage MERGE, so Norn makes and keeps its merge worktree`);
  if (!m.merge_wt || !m.repo) throw new RunError(`MERGE ${o.lane ?? ''}: ${fwd(o.brief)} names no merge worktree (marker merge_wt + repo) - write it with norn merge-brief`);
  return { ...o, worktree: m.merge_wt, merge_wt: m.merge_wt, merge_repo: m.repo, merge_slots: Number.isInteger(m.slots) && m.slots > 0 ? m.slots : 1,
    merge_main: m.main_branch || 'main', merge_remote: m.remote || 'origin' };
}
const isMergeWtSpec = o => !!o.merge_wt && !!o.merge_repo && normWt(o.worktree) === normWt(o.merge_wt);
const slotFresh = (o, i, staleMs) => { const cur = readJson(lockPath(o.locksDir, slotKey(o.merge_repo, i))); return cur && !(Date.now() - Date.parse(cur.ts) > staleMs) ? cur : null; };
/** a MERGE run with every slot of its repo taken: the words (a fill term / queue why), else null */
export function slotsFull(o, staleMs = STALE_MS) {
  if (!isMergeWtSpec(o) || !o.locksDir) return null;
  const held = [];
  for (let i = 0; i < o.merge_slots; i++) { const c = slotFresh(o, i, staleMs); if (!c) return null; held.push(c.run ?? 'a merge'); }
  return `merge slots full: ${held.length} merge(s) running in ${fwd(o.merge_repo)} (${held.join(', ')}; policy.merge.parallel ${o.merge_slots})`;
}
// take the first free slot lock of the repo (refused exit 3 when all are held)
function acquireSlot(o, opts) {
  for (let i = 0; i < o.merge_slots; i++) { try { return acquireLock(o.locksDir, slotKey(o.merge_repo, i), opts); } catch (e) { if (!(e instanceof RunRefused)) throw e; } }
  throw new RunRefused(slotsFull(o, opts.staleMs) || `merge slots full in ${fwd(o.merge_repo)}`, 3);
}
// the merge worktrees a run may still need: those of queued / running runs, and of a run that ended HANDOFF in the last
// day (its resume goes on there). Every other one in <state>/mq is a leftover.
// MAIL-10 (RUN-134 swept mid-suite): a lost run may only be stalled (a stale heartbeat), so it keeps its merge worktree too; and a
// run that may still work keeps the merge worktree its brief names, whatever worktree its record names.
export const MERGE_WT_KEEP_MS = 24 * 3600e3;
const MAY_WORK = ['queued', 'running', 'lost'];
export function mergeWtInUse(state, now = Date.now()) {
  const keep = new Set(), last = new Map();
  for (const r of runsOf(state)) {
    if (r.kind !== 'run') continue;
    if (MAY_WORK.includes(r.state) && r.data.brief) { const m = markerOf(r.data); if (m?.merge_wt) keep.add(normWt(m.merge_wt)); }
    if (!r.data.worktree || !isMergeStage(r.data.stage)) continue;
    const k = normWt(r.data.worktree);
    if (MAY_WORK.includes(r.state)) keep.add(k);
    if (!last.has(k) || idNum(r.id) > idNum(last.get(k).id)) last.set(k, r);
  }
  for (const [k, r] of last) if (r.end?.outcome === 'handoff' && now - Date.parse(r.updated || r.created) < MERGE_WT_KEEP_MS) keep.add(k);
  return keep;
}
// at the start of a MERGE run: sweep the leftovers of the state dir, then make (or keep, on a resume) its own merge worktree
function prepareMergeWt(o) {
  try {
    // a worktree whose lock is fresh belongs to a start in flight (its lock is taken before its record): kept too
    const locked = mergeWorktrees(o.state).filter(wt => { const c = readJson(lockPath(o.locksDir, wt)); return c && !(Date.now() - Date.parse(c.ts) > (o.staleMs ?? STALE_MS)); }).map(normWt);
    sweepMergeWorktrees({ state: o.state, repo: o.merge_repo, keep: new Set([...mergeWtInUse(o.state), ...locked, normWt(o.merge_wt)]) });
  } catch { /* a sweep never blocks a start */ }
  try { return ensureMergeWorktree({ repo: o.merge_repo, wt: o.merge_wt, main: o.merge_main, remote: o.merge_remote }); }
  catch (e) { throw new RunError(`merge worktree ${fwd(o.merge_wt)}: ${String(e.stderr || e.message).trim().split(/\r?\n/)[0]}`, 1); }
}

// ---------- heartbeats + lost sweep ----------
export const hbPath = (state, run) => path.join(state, 'hb', run + '.hb');
// Owner report 2026-11-19 (RUN-257 read lost while alive): on Windows the rename onto the .hb failed for about 3 min while another
// process held it open without FILE_SHARE_DELETE (antivirus, an indexer, a PowerShell reader), and the beat swallowed the error. A beat
// tries one rename, then writes the .hb in place, then (a holder that refuses writes too) touches its mtime: the age every reader goes
// by. The first failure of a streak and the recovery are logged. No reader can be made harmless: MoveFileEx's replace fails on ANY open
// handle of the target, FILE_SHARE_DELETE included (Node's own readers open with it; tests/heartbeat.test.mjs), so the writer must get
// past a holder - and without a wait: CI-48230357949, a sweep's read of the .hb failed the rename and its 4 x 25 ms retry (Atomics.wait,
// oversleeping on a loaded box) held the beat's thread up to 408 ms, the .hb 712 ms old against a 1 s limit. beatWrite: one such write
// (the .hb, a run's lock refresh) -> { how: 'rename' | 'in place' | 'mtime' | null (not written), code }; the tmp names the thread: a
// supervisor's end-beat thread hands over while its main thread still beats. hbWriter(file) -> beat(obj) -> how, with the streak logged.
function beatWrite(file, body, { rename = fs.renameSync, write = fs.writeFileSync, touch = (f, t) => fs.utimesSync(f, t, t) } = {}) {
  const tmp = `${file}.${process.pid}-${threadId}.tmp`;
  let how = null, code = null;
  try {
    write(tmp, body);
    rename(tmp, file); how = 'rename';
  } catch (e) { code = e.code ?? e.message; try { fs.unlinkSync(tmp); } catch { /* not written */ } }
  if (!how) { try { write(file, body); how = 'in place'; } catch { try { touch(file, new Date()); how = 'mtime'; } catch { /* not written */ } } }
  return { how, code };
}
export function hbWriter(file, { log = () => {}, ...io } = {}) {
  let streak = null;   // the current failure streak: { since, code, n }
  return obj => {
    const { how, code } = beatWrite(file, JSON.stringify(obj), io);
    if (how === 'rename') { if (streak) log(`heartbeat: rename works again after ${streak.n} failed beat${streak.n === 1 ? '' : 's'} (since ${streak.since})`); streak = null; }
    else if (streak) streak.n++;
    else { streak = { since: new Date().toISOString(), code, n: 1 }; log(`heartbeat: rename onto ${path.basename(file)} failed (${code}); ${how ? `wrote ${how === 'mtime' ? 'its mtime only' : 'it in place'}` : 'not written'}`); }
    return how;
  };
}
const runsOf = state => Object.values(fold(readEvents(recordsFile(state, 'run'))).items);
// a state race (RecordError code 2: the run moved on meanwhile) is the sweep's / fill's to skip; a log that does not read or a busy
// lock (code 1) throws - skipping it would leave the run to be handled again on the next pass
const raced = e => e instanceof RecordError && e.code === 2;
const tryRecord = (state, ev) => { try { record(state, ev); return true; } catch (e) { if (!raced(e)) throw e; return false; } };
const hbAge = (state, it, now) => {
  const f = hbPath(state, it.id);
  const t = fs.existsSync(f) ? fs.statSync(f).mtimeMs : Date.parse(it.created);
  return { age: now - t, has: fs.existsSync(f) };
};
// META-CATCH S1 (a reboot left a run `running` for 3 h): the machine's boot time from the real clock (an injected `now` is a test's
// clock, never the OS's); a run started before it cannot have survived it, whatever pid the heartbeat names (pids restart at boot)
export const bootMs = () => Date.now() - os.uptime() * 1000;
const BOOT_SLACK_MS = 60e3;   // record ts are whole seconds and uptime drifts: a run within a minute of the boot is judged by its heartbeat
// a pid that names no process: certain death (ESRCH). A live pid may be a reused one: the heartbeat age still decides then
export const pidGone = pid => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } };
// the causes whose death is certain (the auto-resume policy relaunches them: relaunchLost); `stale` may be a stall, never relaunched
export const DEAD_CAUSES = ['boot', 'gone', 'no-start'];
// supervisor-trace S1 (RUN-b-1046 / RUN-b-1101 died in their first second and said nothing: stdio was 'ignore'): a supervisor's stdout +
// stderr go to <base>.boot.log beside its run log - what node prints before the run log is open (an import that throws, an OOM abort)
export const bootPath = log => log.replace(/\.log$/, '') + '.boot.log';
const runLog = (state, it) => it.data?.log ?? readJson(path.join(state, 'runs', it.id + '.spec.json'))?.log;
const BOOT_WORDS = 300, BOOT_TAIL = 4096;   // the reason quotes the file's last words; only its tail is read
/** what a dead run's boot file says, for its reason: '; boot: <last words, one line>' | '; boot log empty' (killed from outside, or
 * never ran) | '' (no file: a run an older engine started, or one started through jobguard's spawn, which hands on no output) */
export function bootWords(state, it) {
  const log = runLog(state, it);
  if (!log) return '';
  let text;
  try { const fd = fs.openSync(bootPath(log), 'r'); try { const n = fs.fstatSync(fd).size, len = Math.min(n, BOOT_TAIL), b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, n - len); text = b.toString('utf8'); } finally { fs.closeSync(fd); } }
  catch { return ''; }
  const t = text.replace(/\s+/g, ' ').trim();
  return t ? `; boot: ${t.slice(-BOOT_WORDS).trimStart()}` : '; boot log empty';
}
// a run's end drops its boot file when it is empty (a pile of empty files says nothing); one with text is evidence and stays
function dropEmptyBoot(state, it) {
  const log = runLog(state, it);
  if (!log) return;
  try { if (fs.statSync(bootPath(log)).size === 0) fs.unlinkSync(bootPath(log)); } catch { /* none, or still held */ }
}
/** start a run's supervisor (script: a test's own) detached, its stdout + stderr in the boot file (dashlive.mjs's pattern; this
 * process's handle closes after the spawn) -> pid */
export function startSupervisor(specFile, { cwd, boot, script = SUPERVISOR }) {
  const fd = fs.openSync(boot, 'a');
  try { const sup = spawn(process.execPath, [script, specFile], { detached: true, stdio: ['ignore', fd, fd], windowsHide: true, cwd }); sup.unref(); return sup.pid; }
  finally { fs.closeSync(fd); }
}
// MAIL-22 (norn RUN-80: lost at a 210 s beat while 11 workers held the CPU at 97-100 %, beating again 8 min later): a late beat under
// a busy CPU is a stall, not a death. While the CPU is at LATE_CPU_PCT or more, a stale beat whose supervisor pid lives waits up to
// LATE_FACTOR x the threshold before the sweep calls it lost. The sweep keeps its sample in hb/load.json: the pages name it.
export const LATE_CPU_PCT = 90, LATE_FACTOR = 3;
/** the sweep's last CPU sample (hb/load.json); the dash primes it */
export const loadPath = state => path.join(state, 'hb', 'load.json');
/** the CPU % the last sweep sampled, when it is at most maxMs old, else null (the pages' "heartbeat late (N s, CPU x %)"); read: the dash's snapshot reader */
export const sweptCpu = (state, { now = Date.now(), maxMs = 5 * 60e3, read = readJson } = {}) => { const l = read(loadPath(state)); return l && now - Date.parse(l.ts) <= maxMs ? l.cpu_pct : null; };
// the run's heartbeat was written after its lost record (whose ts is whole seconds: a beat in a later second)
const beatSinceLost = (state, it) => (fs.statSync(hbPath(state, it.id), { throwIfNoEntry: false })?.mtimeMs ?? 0) >= Date.parse(it.history.findLast(h => h.ev === 'lost')?.ts) + 1000;
// MAIL-28 (2): a supervisor deletes its heartbeat as it exits; when its end record did not land (refused: RUN-80, RUN-89) the run still
// read running, and the sweep saw no heartbeat and recorded it lost, cause no-start - a certain death, so relaunchLost relaunched a run
// that had finished. What a finished run leaves: its supervisor's end data (END_FILE, written before the record), its result.json, its
// log's exit line (exitLine false: the end data and the result only - RM-a-121: a live supervisor's exit line is no end). -> { data, from } | null
export const END_FILE = 'end.json';
export const endFilePath = (state, run) => path.join(resultDir(state, run), END_FILE);
function endEvidence(state, it, { exitLine = true } = {}) {
  const e = readJson(endFilePath(state, it.id));
  if (e?.run === it.id && e.data && typeof e.data === 'object') return { data: e.data, from: `its supervisor's end data (${END_FILE})` };
  const log = readJson(path.join(state, 'runs', it.id + '.spec.json'))?.log;
  let text = ''; try { text = log ? fs.readFileSync(log, 'utf8') : ''; } catch { /* no log */ }
  const m = [...text.matchAll(/^\S+ exit=(\S+)/gm)].at(-1), code = m && /^-?\d+$/.test(m[1]) ? Number(m[1]) : null;
  const r = readResult(resultDir(state, it.id), { run: it.id });
  if (r && !r.error && (!m || code === 0)) return { data: { exit: code, outcome: r.outcome, outcome_source: 'result', result: fwd(resultDir(state, it.id)), ...drop({ why: r.why, summary: r.summary, handoff: r.handoff && fwd(r.handoff), checklist: r.checklist }) }, from: 'its result.json' };
  return m && exitLine ? { data: { exit: code, outcome: code === 0 ? NO_RESULT : 'crash', outcome_source: 'exit' }, from: `its log's exit line (exit=${m[1]})` } : null;
}
// the end a sweep records from a finished run's evidence (and its heartbeat goes) -> true when recorded
function endFromEvidence(state, it, ev) {
  if (!tryRecord(state, { kind: 'run', ev: 'end', id: it.id, by: 'launcher', data: { ...ev.data, swept: `end not recorded by its supervisor: recorded by the sweep from ${ev.from}` } })) return false;
  try { fs.unlinkSync(hbPath(state, it.id)); } catch { /* none */ }
  dropEmptyBoot(state, it);
  return true;
}
// the supervisor's end record: end is taken from running and lost (a stall swept lost still ends); a killed / ended run refuses it
export const recordEnd = (state, run, data) => { const ev = record(state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data }); dropEmptyBoot(state, { id: run }); return ev; };
// The second signal (owner report 2026-11-19): a stale .hb alone is never a death. The run's own output (its log, its transcript, the
// newest mtime) -> ms, or null when there is none. Spec fields fill in what the start record lacks (projectsDir is the spec's only).
export function runActivityMs(state, it) {
  const spec = readJson(path.join(state, 'runs', it.id + '.spec.json')) || {}, d = it.data || {};
  let t = null;
  for (const f of [d.log ?? spec.log, d.transcript ?? findTranscript(spec.projectsDir, d.session_id ?? spec.session_id)]) {
    if (!f) continue;
    try { const m = fs.statSync(f).mtimeMs; if (t === null || m > t) t = m; } catch { /* not written yet */ }
  }
  return t;
}
/** The one late rule (owner report 2026-11-19 + MAIL-22): a running run whose .hb is stale is late, not lost, while the supervisor pid
 * its .hb names lives and EITHER its own output advanced within staleMs OR the CPU is busy (>= LATE_CPU_PCT) and the beat is at most
 * LATE_FACTOR x staleMs old. The sweep records lost only past both; the pages name the evidence.
 * age: the beat's age (else the .hb mtime); cpu: the CPU % - a number, a sampler (called only when the output says nothing), or null
 * (unknown: the output alone decides) -> { supervisor_pid, output_age } | { supervisor_pid, cpu } | null */
export function hbLate(state, it, { now = Date.now(), staleMs = STALE_MS, gone = pidGone, age = null, cpu = null } = {}) {
  const pid = readJson(hbPath(state, it.id))?.supervisor_pid;
  if (!Number.isInteger(pid) || pid <= 0 || gone(pid)) return null;
  const at = runActivityMs(state, it);
  if (at !== null && now - at <= staleMs) return { supervisor_pid: pid, output_age: Math.max(0, now - at) };
  if (cpu === null || (age ?? now - (fs.statSync(hbPath(state, it.id), { throwIfNoEntry: false })?.mtimeMs ?? 0)) > staleMs * LATE_FACTOR) return null;
  const c = typeof cpu === 'function' ? cpu() : cpu;
  return Number.isFinite(c) && c >= LATE_CPU_PCT ? { supervisor_pid: pid, cpu: c } : null;
}
export function sweepLost(state, { staleMs = STALE_MS, by = 'status', now = () => new Date(), boot = bootMs, gone = pidGone, load = () => sampleResources({ ms: 250, src: 'sweep' }).cpu_pct } = {}) {
  const lost = [];
  const t = now().getTime(), bt = boot();
  let cpu;   // sampled once per sweep, only when a live supervisor's beat is stale and its output says nothing (hbLate)
  const sample = () => {
    if (cpu === undefined) { cpu = Math.round(load()); try { fs.mkdirSync(path.dirname(loadPath(state)), { recursive: true }); fs.writeFileSync(loadPath(state), JSON.stringify({ cpu_pct: cpu, ts: new Date(t).toISOString() })); } catch { /* the pages go without it */ } }
    return cpu;
  };
  for (const it of runsOf(state)) {
    // a stall swept lost (cause stale) whose beat is fresh again and whose supervisor lives is running after all: the board shows it running and the sweep watches its beat again
    if (it.state === 'lost' && it.lost?.cause === 'stale' && it.data.kind !== 'interactive') {
      const { age, has } = hbAge(state, it, t), hb = has ? readJson(hbPath(state, it.id)) : null;
      const lostAt = Date.parse(it.history.findLast(h => h.ev === 'lost')?.ts);
      if (has && age <= staleMs && t - age > lostAt && hb && !gone(hb.supervisor_pid)) {
        tryRecord(state, { kind: 'run', ev: 'alive', id: it.id, by, data: { why: `heartbeat ${Math.round(age / 1000)} s old again (lost for a stale heartbeat at ${new Date(lostAt).toISOString().slice(11, 19)}Z); supervisor pid ${hb.supervisor_pid} alive` } });
      }
      continue;
    }
    if (it.state !== 'running' || it.data.kind === 'interactive') continue;
    const { age, has } = hbAge(state, it, t);
    const hb = has ? readJson(hbPath(state, it.id)) : null;
    let cause, why;
    if (Date.parse(it.created) < bt - BOOT_SLACK_MS) { cause = 'boot'; why = `machine rebooted at ${new Date(bt).toISOString().slice(0, 19)}Z after the run started`; }
    else if (hb && gone(hb.supervisor_pid)) { cause = 'gone'; why = `supervisor pid ${hb.supervisor_pid} gone without an end record`; }
    else if (age <= staleMs || (has && hbLate(state, it, { now: t, staleMs, gone, age, cpu: sample }))) continue;   // late, not lost (hbLate: output advanced, or a busy CPU)
    // a stall (not a death) also goes stale - the supervisor may live on; the record names the cause
    else if (has) { cause = 'stale'; why = `heartbeat ${Math.round(age / 1000)} s old`; }
    else { cause = 'no-start'; why = `no heartbeat for ${Math.round(age / 1000)} s: the run never started`; }
    // a finished run is ended, never lost. RM-a-121 (RUN-b-1471): a stale beat whose run's result.json (or end data) holds its outcome is
    // ended from it too - a supervisor frozen in its end steps is no death; its own end is refused then and its post-end steps still run
    const ev = endEvidence(state, it, { exitLine: DEAD_CAUSES.includes(cause) });
    if (ev && endFromEvidence(state, it, ev)) continue;
    const said = DEAD_CAUSES.includes(cause) ? bootWords(state, it) : '';
    why += said;   // supervisor-trace S1: what node said on the way down
    // RM-a-90: a supervisor gone with no word from node was killed from outside (a tree kill of a reused parent pid): external, as an exit 143
    const external = cause === 'gone' && !said.startsWith('; boot:');
    const ln = it.data.launcher, lg = Number.isInteger(ln?.pid) ? gone(ln.pid) : undefined;   // outside-kills S1: gone by this sweep (a live pid may be a reuse)
    if (lg) why += `; its launcher pid ${ln.pid} (${ln.verb ?? '?'}) gone too`;
    if (tryRecord(state, { kind: 'run', ev: 'lost', id: it.id, by, data: drop({ why, cause, ...(cause === 'boot' ? { boot: new Date(bt).toISOString() } : {}), ...(external ? { external_term: true } : {}), supervisor_pid: hb?.supervisor_pid, supervisor_started: hb?.supervisor_started,
      launcher: ln ? { ...ln, gone: lg } : undefined, died_with_launcher: external && lg ? true : undefined }) })) lost.push(it.id);
  }
  return lost;
}
/** the HANDOFF auto-resume policy (cadence auto_resume_handoff / auto_resume_max, the weekly guard) for a run's spec -> { refused | null, count, max }.
 * RM-37: a pause never refuses it - startRun queues the resume while a pause holds starts (pausemode.mjs), and the fill starts it on release */
export function autoResumeRefusal(spec, state) {
  const pol = spec.policy || {}, count = spec.resumes || 0, max = Number.isInteger(pol.auto_resume_max) ? pol.auto_resume_max : 2;
  const refused = pol.auto_resume_handoff === false ? 'auto-resume off' : count >= max ? `cap ${count}/${max}`
    : usageRefusal(spec, state, { rate: false });   // the weekly guard (one home with the queue fill: usageguard.mjs)
  return { refused: refused || null, count, max };
}
export const LOST_RESUME_MAX_AGE_MS = 24 * 3600e3;   // an older dead run is the check-in's (its worktree has moved on)
// a work run lost for a certain death (DEAD_CAUSES) is relaunched once from its spec under the auto-resume policy, or its resume record
// says why not (the check-in rules it) -> [{ id, cause, boot?, next?, refused? }]
// a lost run relaunchLost still has to judge (a check-in is the tick's own; a helper belongs to its parent)
const relaunchable = (it, now) => it.state === 'lost' && !it.review && DEAD_CAUSES.includes(it.lost?.cause) && !it.history.some(h => h.ev === 'resume')
  && it.data.kind !== 'checkin' && it.data.role !== 'helper' && now - Date.parse(it.history.findLast(h => h.ev === 'lost')?.ts) <= LOST_RESUME_MAX_AGE_MS;
export function relaunchLost(state, { now = Date.now(), start = startRun } = {}) {
  const out = [];
  for (const it of runsOf(state)) {
    if (!relaunchable(it, now)) continue;
    const spec = readJson(path.join(state, 'runs', it.id + '.spec.json'));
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
// lost only says the beat stopped: once its supervisor and executor pids are gone and relaunchLost had its say, the sweep writes the
// one end (crash, the lost why; Norn's own stop: stopped) and drops its heartbeat -> [ids ended]
export function endLost(state, { now = Date.now(), gone = pidGone } = {}) {
  const out = [];
  for (const it of runsOf(state)) {
    if (it.state !== 'lost' || it.data.kind === 'interactive' || relaunchable(it, now)) continue;
    if (beatSinceLost(state, it)) continue;   // it beat after the lost record - never ended (a live stall is revived above)
    const hb = readJson(hbPath(state, it.id)), pids = [hb?.supervisor_pid, hb?.pid, it.lost?.supervisor_pid].filter(p => Number.isInteger(p) && p > 0);
    if (!pids.every(gone)) continue;
    // RM-a-121 (RUN-b-1438, DEC-b-233): a `lost` the launcher wrote with no cause is Norn's own stop (tick.mjs stopForClaim, stopOrphans:
    // the record, then the kill) - it ends stopped with that why, and the kill's exit line is no crash. The sweep's own lost has a cause
    const ln = it.history.findLast(h => h.ev === 'lost'), nornStop = ln?.by === 'launcher' && !ln.data?.cause;
    const ev = endEvidence(state, it);   // the end its supervisor could not record, else a crash
    if (ev && !(nornStop && ev.data.outcome === 'crash')) { if (endFromEvidence(state, it, ev)) out.push(it.id); continue; }
    const why = nornStop ? `stopped by Norn: ${it.lost.why}` : `lost: ${it.lost?.why ?? 'no heartbeat'}; supervisor and executor gone, no end record`;
    if (!tryRecord(state, { kind: 'run', ev: 'end', id: it.id, by: 'launcher', data: { exit: null, ...drop({ outcome: nornStop ? 'stopped' : 'crash', outcome_source: 'sweep', why, cause: it.lost?.cause, external_term: it.lost?.external_term,
      launcher: it.lost?.launcher, died_with_launcher: it.lost?.died_with_launcher }) } })) continue;
    try { fs.unlinkSync(hbPath(state, it.id)); } catch { /* none */ }
    dropEmptyBoot(state, it);
    out.push(it.id);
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

// running, non-interactive runs with a fresh (or late: hbLate) heartbeat in every sibling state dir with runs.jsonl (account-wide, D11)
export function liveRuns(state, { staleMs = STALE_MS, now = Date.now() } = {}) {
  const live = [];
  for (const s of projectStates(state)) for (const it of runsOf(s)) if (it.state === 'running' && it.data.kind !== 'interactive' && (hbAge(s, it, now).age <= staleMs || hbLate(s, it, { now, staleMs, cpu: sweptCpu(s, { now }) }))) live.push({ ...it, state_dir: s });
  return live;
}
// the worker caps' count: liveRuns plus every running or stale-swept lost worker whose beat went quiet while a pid of it still lives
// (endLost's rule) - its claude may still run, and under-dispatch beats over-dispatch (MAIL-b-34)
function capRuns(state, { staleMs = STALE_MS, now = Date.now() } = {}) {
  const live = liveRuns(state, { staleMs, now }), seen = new Set(live.map(r => `${r.state_dir}|${r.id}`));   // run ids repeat across projects
  for (const s of projectStates(state)) for (const it of runsOf(s)) {
    if (seen.has(`${s}|${it.id}`) || ['interactive', 'checkin'].includes(it.data.kind) || !(it.state === 'running' || (it.state === 'lost' && it.lost?.cause === 'stale'))) continue;
    const hb = readJson(hbPath(s, it.id));
    if ([hb?.supervisor_pid, hb?.pid, it.lost?.supervisor_pid].some(p => Number.isInteger(p) && p > 0 && !pidGone(p))) live.push({ ...it, state_dir: s });
  }
  return live;
}
// ---------- the crew (DWARVES.md 1.3): a lane's worker run takes a dwarf; Norn's own steps and helpers take none ----------
export const takesDwarf = o => !['checkin', 'audit', 'interactive'].includes(o.kind) && o.role !== 'helper' && !isMergeStage(o.stage);
// busy: the dwarf of every live run on this machine (sibling state dirs); past: every run a dwarf took (rule 2's preferences, norn crew)
export function crewLoad(state, staleMs = STALE_MS) {
  const busy = {}, past = [];
  for (const r of liveRuns(state, { staleMs })) if (r.data.dwarf) busy[r.data.dwarf] = r.id;
  for (const s of projectStates(state)) for (const r of runsOf(s)) if (r.data.dwarf) past.push({ dwarf: r.data.dwarf, project: projectOf(s), lane: r.data.lane ?? null, at: r.created, run: r.id, state: r.state });
  return { busy, past };
}
/** the wait term of run spec o (a busy pinned dwarf, or an unreadable crew store), else null; the dry check of the fill walk */
export function dwarfWait(o, staleMs = STALE_MS) {
  if (!takesDwarf({ ...o, kind: o.kind || infoOf(o)?.kind })) return null;
  let st;
  try { st = crewState(readCrew(o.state)); } catch (e) { if (e instanceof CrewError) return e.message; throw e; }
  const key = `${projectOf(o.state)}/${o.lane}`;
  if (!Object.values(st.dwarves).some(d => d.state === 'active' && d.pins.includes(key))) return null;
  return pickDwarf(st, { project: projectOf(o.state), lane: o.lane }, crewLoad(o.state, staleMs).busy).wait ?? null;
}
// the dwarf is picked (or hired) under the crew lock and the start event written inside it, so two launches never take one dwarf; the
// event carries its id and its name then (dwarf_name: what the other homes show, records.mjs copyItems); a busy pinned dwarf refuses
// (exit 3: a --queue start and the fill wait on it), and so does an unreadable store; help: the project's CURRENT policy.crew.reserved_help.
// S5 (1.4): the dwarf's memory as the run reads it - a promoted lesson whose line is now in its doc (the worktree) leaves the memory first,
// then the block of its loaded lessons that match this run (mem.block, '' for none) -> the caller puts it in the spec (lessons.mjs withMemory).
// S5b: only while the project's CURRENT policy.crew.memory is on (default off); a land still happens when off - the review goes on, only
// the load is held. The start says which (dwarf_memory: { on, lessons, chars }): the Context page's dwarf memory part reads it (standing.mjs).
// S4b (1.3 Config): the pick sees the run's role, harness and whether its model is fixed (the role limit, the override rule); the picked
// dwarf's override is applied to the spec BEFORE write stamps it (model, effort, the class it decides), raised to the worker floor like any
// model, so the start record, the spec and the class all name the model that runs - one stamp. Its prompt additions join mem.block, after
// the memory. write(dw, spec) -> its value; mem.o: the spec that runs.
function withDwarf(o, info, staleMs, write, mem = {}) {
  mem.o = o;
  if (!takesDwarf({ ...o, kind: o.kind || info.kind })) return write({}, o);
  try {
    return withCrew(o.state, c => {
      const { busy, past } = crewLoad(o.state, staleMs), pol = specPolicy({ ctx_from: policySource(o) });
      const run = { project: projectOf(o.state), lane: o.lane, role: ctxRole(o).replace(/_1m$/, ''), harness: info.harness === 'fake' ? 'claude' : info.harness, fixed: modelFixed(o) };   // the fake stands in for claude
      const p = pickDwarf(c.state, run, busy, past, { help: reservedHelpOn(pol) });
      if (p.wait) throw new RunRefused(p.wait, 3);
      const id = p.dwarf ?? c.hire();
      for (const n of landedLessons(c.state.dwarves[id], o.worktree)) c.act('lesson', id, 'launcher', { act: 'land', n, prev: 'promoted' });
      const on = crewMemoryOn(pol), d = c.state.dwarves[id], block = on ? memoryBlock(d, run) : '', over = dwarfOverride(d, run), add = d.config.prompt;
      mem.block = [block, add && `The owner's standing instructions for ${d.name}:\n${add}`].filter(Boolean).join('\n\n');
      if (over) mem.o = withFloor({ ...o, ...over });
      return write({ dwarf: id, dwarf_name: d.name, dwarf_memory: on ? { on, lessons: memoryLessons(d, run).length, chars: block.length } : { on },
        dwarf_config: over || add ? { ...over, ...(add ? { prompt: add.length } : {}) } : undefined }, mem.o);
    });
  } catch (e) { if (e instanceof CrewError) throw new RunRefused(e.message, 3); throw e; }
}
// 1.3: the brief or a flag fixed the run's model / effort: norn run's --model / --effort (refill.explicit; the controller passes a brief's
// model there), or a usage-limit fallback's model. A part norn run took from the stage's earlier run (modelFrom) is no flag - a dwarf's
// override that ran that stage would else lock itself out of the stage's next run. A spec with no refill named no flag.
function modelFixed(o) {
  if (o.fallbackOf || o.limitFallback) return true;
  const x = o.refill?.explicit ?? {}, prev = o.modelFrom ? runsOf(o.state).find(r => r.id === o.modelFrom)?.data : null;
  return ['model', 'effort'].some(k => x[k] !== undefined && x[k] !== prev?.[k]);
}
const onClaudeCap = data => data.kind !== 'checkin' && capsOfRun(data).includes('max_claude_workers');
/**
 * fair-slots item 8c: the Claude worker pool per project, machine-wide -> { cap, rows: [{ project, reserved, using, queued, ceiling }] }
 * (every project with a state dir; ceiling null = no ceiling). budget: the machine budget in force.
 */
export function capacityView(state, budget, { staleMs = STALE_MS, now = Date.now() } = {}) {
  const live = liveRuns(state, { staleMs, now });
  const rows = projectStates(state).map(s => {
    const project = path.basename(s), sh = shareOf(budget, project);
    return { project, reserved: sh.reserve, using: live.filter(r => r.state_dir === s && onClaudeCap(r.data)).length,
      queued: runsOf(s).filter(r => r.state === 'queued' && onClaudeCap(r.data)).length, ceiling: sh.ceiling };
  });
  return { cap: Number.isInteger(budget?.max_claude_workers) ? budget.max_claude_workers : null, rows };
}

// META-GTP-MERGEQ piece 0 (norn DEC-5; live 11-09: VISUAL-B S2 READY while S3 wrote in its worktree): a MERGE stage whose brief
// rebases + pushes in the lane worktree waits / is refused (exit 3) while that worktree holds a live writer lock or the lane has a
// live run; a staged brief (norn merge-brief --sha) merges one tested commit in its merge worktree and never touches it: no check.
// A brief without the meta-merge marker (hand-written) is checked by its lane only. Returns the reason or null.
export function mergeStageRefusal(o, staleMs = STALE_MS) {
  if (!isMergeStage(o.stage) || !o.brief) return null;
  let text;
  try { text = fs.readFileSync(o.brief, 'utf8'); } catch { return null; }
  const m = briefMarker(text);
  if (m?.mode === 'staged') return null;
  const own = m?.worktree && o.worktree && normWt(m.worktree) === normWt(o.worktree);   // run in the lane worktree itself: its own lock decides
  const w = laneWriter({ state: o.state, locksDir: o.locksDir, lane: m?.lane || o.lane, worktree: own ? null : m?.worktree, staleMs });
  return w ? `MERGE ${o.lane}: ${w} - the brief would rebase under it; write a staged brief: norn merge-brief --sha <READY sha> (DEC-5)` : null;
}
/** a live writer of a lane: its worktree's fresh lock, else a live non-MERGE run of the lane in this state dir -> the words, or null */
export function laneWriter({ state, locksDir, lane, worktree, staleMs = STALE_MS }) {
  if (worktree && locksDir) {
    const held = readJson(lockPath(locksDir, worktree));
    if (held && !(Date.now() - Date.parse(held.ts) > staleMs)) return `the lane worktree ${fwd(worktree)} holds live run ${held.run ?? '(a writer)'}`;
  }
  if (!lane || !state) return null;
  const here = path.resolve(state);
  const live = liveRuns(state, { staleMs }).find(r => r.state_dir === here && r.data.lane === lane && r.data.kind !== 'checkin' && !isMergeStage(r.data.stage));
  return live ? `lane ${lane} has live run ${live.id} in ${live.data.worktree ?? '?'}` : null;
}

// merge-slot (owner 11-21: "a dedicated merge worker"): budget.merge_workers Claude slots (default 1) on top of max_claude_workers,
// machine-wide, that only a landing run (MERGE / resolve) may take - so finished work never waits behind lanes that started first.
// A landing run fills the merge slots first and may take a normal slot too; lane work counts only the landing runs past the merge slots.
export const MERGE_WORKERS_DEFAULT = MACHINE_DEFAULTS.merge_workers;   // the Settings row's default (policy.mjs)
export const mergeWorkers = budget => (Number.isInteger(budget?.merge_workers) && budget.merge_workers >= 0 ? budget.merge_workers : MERGE_WORKERS_DEFAULT);
const MERGE_POOL = 'max_claude_workers';
// the Claude pool split: lane = live non-landing runs, land = live landing runs (machine-wide, plus extra: the dry walk's pending starts)
function claudePool(state, staleMs, extra = []) {
  const live = [...capRuns(state, { staleMs }), ...extra.map(data => ({ data }))].filter(it => it.data.kind !== 'checkin' && capsOfRun(it.data).includes(MERGE_POOL));
  const land = live.filter(it => isLandingStage(it.data.stage)).length;
  return { lane: live.length - land, land };
}
/** may landing run spec o start in a free merge slot now (no normal slot taken)? - the slot the CPU gate and the shares never hold */
export function inMergeSlot(o, staleMs = STALE_MS, extra = []) {
  if (o.kind === 'checkin' || !isLandingStage(o.stage) || !(infoOf(o)?.caps || []).includes(MERGE_POOL) || !Number.isInteger(o.budget?.[MERGE_POOL])) return false;
  return claudePool(o.state, staleMs, extra).land < mergeWorkers(o.budget);
}
// a check-in is not a worker: it never counts against (or is refused by) the worker caps
// the first full cap of run spec o as a refusal message, or null (room in every cap)
// reserve (MERGE-FIRST, policy.fill.merge_reserve): the normal slots of each cap a non-landing run must leave free while more landing runs
// wait (waiting, every project on this machine) than the free merge slots take
function capFull(o, staleMs, extra = [], { reserve = 0, waiting = 0 } = {}) {   // extra: run data that would start first (the dry walk, META-GTP-DAG)
  if (o.kind === 'checkin') return null;
  const typed = !BUILTIN[o.executor];
  const capOf = k => (Number.isInteger(o.budget?.[k]) ? o.budget[k] : typed ? capDefault(o.provider) : null);  // a typed executor always has a cap
  const caps = (infoOf(o).caps || []).filter(k => capOf(k) !== null);
  if (!caps.length) return null;
  const live = [...capRuns(o.state, { staleMs }), ...extra.map(data => ({ data }))].filter(it => it.data.kind !== 'checkin');
  const landing = isLandingStage(o.stage), mw = mergeWorkers(o.budget);
  for (const k of caps) {
    if (k === MERGE_POOL) {
      const p = claudePool(o.state, staleMs, extra), used = p.lane + Math.max(0, p.land - mw), cap = capOf(k);
      if (landing && p.land < mw) continue;   // a free merge slot
      if (used >= cap) return `${p.lane + p.land} claude workers running, budget ${k}=${cap}${!mw ? '' : landing ? ` + merge_workers=${mw} (${p.land} merging)` : p.land ? ` (+ ${p.land} merging, merge_workers=${mw})` : ''}`;
      if (!landing && reserve > 0 && waiting > Math.max(0, mw - p.land) && used + reserve >= cap) return `${p.lane + p.land} claude workers running, budget ${k}=${cap}: ${reserve} slot(s) kept for the queued merges (fill.merge_reserve)`;
      continue;
    }
    const n = live.filter(it => capsOfRun(it.data).includes(k)).length;
    if (n >= capOf(k)) return `${n} ${CAP_LABEL[k] ?? k.slice(4)} workers running, budget ${k}=${capOf(k)}`;
    if (!landing && reserve > 0 && waiting > 0 && n + reserve >= capOf(k)) return `${n} ${CAP_LABEL[k] ?? k.slice(4)} workers running, budget ${k}=${capOf(k)}: ${reserve} slot(s) kept for the queued merges (fill.merge_reserve)`;
  }
  return null;
}
function capCheck(o, staleMs) { const full = capFull(o, staleMs); if (full) throw new RunRefused(full, 4); }
// fair-slots item 8: a direct start obeys its project's ceiling and the reserves of the projects with queued work (exit 4); the
// waited-longest order is the fill's (a direct start already queues behind same-or-higher priority runs: queuedAhead)
function shareCheck(o, staleMs) {
  if (o.kind === 'checkin' || o.role === 'helper' || !(infoOf(o)?.caps || []).includes('max_claude_workers')) return;
  if (!Number.isInteger(o.budget?.max_claude_workers)) return;   // no machine cap: no share to keep (slotVerdict's rule), no walk of the other projects
  if (inMergeSlot(o, staleMs)) return;   // merge-slot: the merge slot is no project's share
  const me = path.basename(path.resolve(o.state));
  const sv = slotVerdict({ budget: o.budget, project: me, live: claudeLive(o.state, staleMs, [], me, o.budget), waiting: slotWaiters(o.state, { now: o.now ?? Date.now(), resources: o.resources || sampleResources }), mine: -Infinity });
  if (sv) throw new RunRefused(sv, 4);
}

const drop = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');

// lock: false (no worktree lock) is for a check-in, a helper whose parent holds the lock of the same worktree (metadelegate sec. 3) -
// read-only, or in a NAMED write mode of a cli executor (norn delegate --mode: the parent owns the tree and reviews every change) -
// or a READ-ONLY helper with no parent run (META-AGNOSTIC-EXEC: a Claude subagent with no RUN id of its own)
function helperLockCheck(o) {
  if (o.role === 'helper' && !o.parent && o.readonly === true) return;
  if (o.role === 'helper' && o.via === 'ask' && o.readonly === true) return;   // norn ask: its parent has ENDED (holds no lock)
  if (o.role !== 'helper' || !o.parent || (o.readonly !== true && !o.mode)) throw new RunRefused('lock: false is only for a check-in, a read-only helper, or a named-mode helper under its parent run', 3);
  const cur = readJson(lockPath(o.locksDir, o.worktree));
  if (cur?.run !== o.parent) throw new RunRefused(`worktree ${o.worktree}: its lock names ${cur?.run ?? 'no run'}, not the parent ${o.parent}`, 3);
}

/**
 * Launch one supervised run: sweep stale runs, take the worktree lock (exit 3), check the machine caps (exit 4), record
 * RUN start, spawn the detached supervisor. Returns { run, pid (supervisor), log, final, session_id }.
 * o: { state, locksDir, executor, brief, worktree, lane, notes?, stage?, round?, agent?, model?, effort?, budgetMin?, project?,
 *      exe?, headless?, env?, writable_roots?, resumes?, resumeOf?, policy {auto_resume_handoff, auto_resume_max, trigger_on_exit},
 *      budget {caps, weekly_stop_pct}, paused [files], ledger?, projectsDir?, tick [cmd] | null, hbMs?, staleMs? }
 */
// the launch preconditions of run spec o (shared by startRun and queueRun); returns its executor info
function launchable(o) {
  const info = infoOf(o);
  if (!info) throw unknownExecutor(o.executor);
  for (const [k, v] of [['state', o.state], ['locksDir', o.locksDir], ['brief', o.brief], ['worktree', o.worktree], ['lane', o.lane]]) if (!v) throw new RunError(`${k} is required`);
  if (!fs.existsSync(o.brief)) throw new RunError(`brief not found: ${o.brief}`);
  if (isMergeWtSpec(o)) { if (!fs.existsSync(o.merge_repo)) throw new RunError(`merge repo not found: ${o.merge_repo}`); }   // GAP-6: the start makes its merge worktree
  else if (!fs.existsSync(o.worktree)) throw new RunError(`worktree not found: ${o.worktree}`);
  if (o.executor !== 'fake' && o.provider?.runner !== 'fake' && !o.exe) throw new RunError(`no ${o.executor} executable (machine.json)`);
  if (isApi(o.provider)) { const miss = providerEnv(o.provider, process.env).missing; if (miss) throw new RunError(`executor ${o.executor}: its key env var ${miss} is not set`); }
  return info;
}
// NORN-WATCH S5 (11-09: `git worktree remove` deleted two lanes' gitignored ux/ reports): NOTES under an ignored path of the run's own
// worktree are recorded as a start warning (the run still starts: additive). One `git check-ignore` (5 s); any git failure = none.
export function notesWarnings(o) {
  if (!o.notes || !o.worktree) return [];
  const rel = path.relative(path.resolve(o.worktree), path.resolve(o.notes));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return [];
  const r = spawnSync(o.git || 'git', ['check-ignore', '-q', '--', rel], { cwd: o.worktree, timeout: 5000, windowsHide: true, stdio: 'ignore' });
  return r.status === 0 ? [`notes ${rel.replace(/\\/g, '/')} sit under a gitignored path of the worktree: git worktree remove deletes them - write lane output to a durable folder`] : [];
}

// run-closure S1: the commit a run starts from (its worktree's HEAD, read from the files: no git process); its own commits are
// base..end.head. Only the start record has it (a queue record's HEAD is not the start's). No worktree or no git: absent.
const startBase = o => (o.worktree && headOf(o.worktree)?.sha) || undefined;
// DWARVES S2 R3 / R9: a worker run's brief size, the tracked files its Scope holds at start (one `git ls-files`, 5 s) and the done run
// it redoes (none on a resume). A brief or a git that does not read leaves its field out: never the launch
function boxFacts(o, info) {
  const out = {};
  if (!takesDwarf({ ...o, kind: o.kind || info.kind })) return out;
  let text = null;
  try { text = fs.readFileSync(o.brief, 'utf8'); } catch { /* no brief_stats */ }
  if (text !== null) {
    const r = spawnSync(o.git || 'git', ['ls-files', '-z'], { cwd: o.worktree, encoding: 'utf8', timeout: 5000, windowsHide: true, maxBuffer: 64 << 20 });
    const files = r.status === 0 && !r.error ? r.stdout.split('\0').filter(Boolean) : null;
    out.brief_stats = { ...briefStats(text), ...(files ? { scope_files: scopeFiles(parseReady(text).scope, files) } : {}) };
  }
  if (!o.resumeOf) { try { out.redo_of = redoOf(runsOf(o.state), { lane: o.lane, stage: o.stage }) ?? undefined; } catch { /* runs.jsonl unread: no redo_of */ } }
  return out;
}
// the RUN start fields of spec o (a queue record keeps the same fields)
// outside-kills S1 (DEC-a-928): the start record names the process that started the supervisor - its pid, its verb (norn's subcommand,
// else its script: supervisor / tick) and parent run; a detached `norn fill` adds the command that asked for it (its own --for verb:pid).
// The sweep's lost / end record then says whether that launcher was gone too (a tree kill of the launching command took the run with it)
const launcherOf = () => {
  const [script, verb, ...rest] = process.argv.slice(1), own = path.basename(script || '', '.mjs'), f = rest.indexOf('--for');
  return drop({ pid: process.pid, verb: own === 'norn' ? verb : own, parent_run: process.env.META_RUN_ID, for: own === 'norn' && verb === 'fill' && f >= 0 ? rest[f + 1] : undefined });
};
// agent_role (DWARVES S2b, R2): the resolved agent role (ctxRole) on every start, so a reader reads one field and never re-derives it;
// `role` stays the helper mark only (claims, collide, caps and the pages read role === 'helper')
const startFields = (o, info) => ({
  kind: o.kind || info.kind, executor: o.executor, project: o.project, lane: o.lane, stage: o.stage, round: o.round,
  agent: o.agent, agent_role: ctxRole({ ...o, kind: o.kind || info.kind }), model: o.model, effort: o.effort, worktree: o.worktree, brief: o.brief, notes: o.notes });
const runTail = o => ({ budget_min: o.budgetMin, resumes: o.resumes || 0, resume_of: o.resumeOf, parent: o.parent, via: o.via, role: o.role, ...classStamp(o), q: o.q, tick_class: o.tickClass, fallback_of: o.fallbackOf, fallback: o.limitFallback,
  model_from: o.modelFrom,   // RM-b-87 S10: the earlier run of the stage the model / effort / agent came from (stageChoice)
  from_queue: o.fromQueue, requeue_of: o.requeueOf, after: o.after?.length ? o.after : undefined, inputs: o.inputs?.length ? o.inputs : undefined,
  priority: o.priority, nudge: o.nudge, slop_of: o.slopOf, dod_of: o.dodOf, dod_ready: o.dod ? { mode: o.dod.mode, ok: o.dod.ok, missing: o.dod.missing } : undefined,   // META-DOD 1: the Ready verdict + the Done-check resume
  critique: o.critique, floor: o.floor, from_row: o.fromRow, part_of: o.part_of, plan_stage: o.plan_stage,   // from_row: settings-models S8 - the model / effort came from the class's routing row ({ class, parts }; launchpolicy.mjs rowFor)
      // part_of: norn run --part-of (lane-collide SPEC 4.4); plan_stage: norn run --plan-stage RUN-n:S<k> (proposals.mjs: that stage is launched); floor: the worker floor raised this run (floor.mjs); META-DOD 3: a plan review ({ of: the plan run, plan: its file }; critique.mjs)
    // slop_of: the run-end slop resume
  replaces: o.replaces,
  launch_profile: o.profile?.name || 'full', memory: o.memory === 'off' ? 'off' : undefined, at_fill: o.atFill,
  launch_sig: launchSig(o.profile, o.memory), launch_needs: o.profile?.needs });   // context-breakdown S4: the resolved switches' hash on every run; what the brief's Needs: added   // memory: META-PRACTICE-P1 (auto memory off for this launch)   // launch_profile: the profile EVERY run launched with (launchpolicy.mjs profileOf; no profile = full) - overhead-audit S1: a floor is judged against it   // replaces: META-AUTONOMY R1 (norn requeue)
// META-TEND P2: the work class on EVERY run (workclass.mjs: class + how it was decided; o.workPolicy = the project's policy table)
const classStamp = o => { const w = workClass(o, o.workPolicy); return { class: w.class, class_basis: w.basis }; };
// owner Q4: Fable is the cost class - a run on it carries a notice (printed at launch, shown on the Spend page with the week's count)
// the worker floor (floor.mjs, local/budget.json worker_min_model / worker_min_effort): a worker run below it is raised to it; the
// start / queue record carries floor: { model?: [from, to], effort?: [from, to] } and a notice. A check-in keeps its own model.
function withFloor(o) {
  if (!floorBinds(o) || (!o.model && o.executor !== 'claude')) return o;
  const r = raiseToFloor({ model: o.model, effort: o.effort }, floorOf(o.budget));
  return r.raised ? { ...o, model: r.model, effort: r.effort, floor: { ...(o.floor || {}), ...r.raised } } : o;
}
const floorNotice = o => (o.floor ? [`raised to the worker floor: ${Object.entries(o.floor).map(([k, [a, b]]) => `${k} ${a || '(default)'} -> ${b}`).join(', ')}`] : []);
// settings-models S5: an owner's run on a --model its harness's live list does not offer starts as asked; its record carries the note
// (launchargs.mjs modelOfferNote, set by norn.mjs runSpec)
const offerNotice = o => (o.offerNote ? [o.offerNote] : []);
// model-limits S1: a run moved off a model out of quota says so (printed after STARTED, kept on the start record's warnings)
const limitNotice = o => (o.limitFallback ? [`${o.limitFallback.from.charAt(0).toUpperCase()}${o.limitFallback.from.slice(1)} out of quota until ${o.limitFallback.until}: started on ${o.limitFallback.to} instead (policy.fallbacks)`] : []);
const fableNotice = o => (isFable(o) ? [`Fable (${o.model || o.executor}) is the cost class: use it for the hardest long work only (the Spend page counts the week's Fable runs)`] : []);
// a typo in --priority is refused before any record (no priority = the fill's default)
function checkPriority(o) {
  if (o.priority !== undefined && o.priority !== null && !PRIORITIES.includes(o.priority)) throw new RunError(`--priority ${JSON.stringify(o.priority)}: want ${PRIORITIES.join(' | ')}`);
  return o;
}
// MERGE-FIRST (owner 11-19: "prioritize merging so we don't end up with some huge backlog of finished but unmerged work"; 11 merges
// waited at the default P2 while P0 / P1 build work passed them): a LANDING run - a MERGE, or the resolve run that brings a branch up
// to main - runs at the priority of the work it lands (the newest other run of its lane; none = the default P2), never below P1.
// A priority given (--priority, a re-queue's) is raised to P1 the same way: no landing run waits behind the default.
export const LANDING_FLOOR = 'P1';
const higher = (a, b) => PRIORITIES[Math.min(PRIORITIES.indexOf(a), PRIORITIES.indexOf(b))];
/** the priority of the work a landing run of lane lands: its newest non-landing run's (no priority = the default) */
export function workPriority(runs, lane) {
  const w = runs.filter(r => r.kind === 'run' && r.data.lane === lane && r.data.kind !== 'checkin' && !isLandingStage(r.data.stage))
    .sort((a, b) => idNum(b.id) - idNum(a.id))[0];
  return PRIORITIES.includes(w?.data.priority) ? w.data.priority : DEFAULT_PRIORITY;
}
export function landingPriority(o) {
  if (!isLandingStage(o.stage) || o.kind === 'checkin') return o;
  return { ...o, priority: higher(o.priority ?? (o.state ? workPriority(runsOf(o.state), o.lane) : DEFAULT_PRIORITY), LANDING_FLOOR) };
}

// a check-in's new run on a held lane (held from any home) is refused (exit 5); a fill of a run queued before the hold is the launcher's
export function heldRefusal(state, lane, caller, now = Date.now()) {
  if (caller !== 'checkin' || !lane) return;
  const h = holdOf(loadShared(state, 'lane').items[laneId(lane, state)], now);
  if (h) throw new RunRefused(holdMessage(h), HELD_EXIT);
}
// META-CHECKIN-GUARDS R1 guard A (checkinguards.busyRefusal, the replay grader's too): a check-in's new run (start or --queue) on a
// worktree with a live writer is refused (exit 6) unless chained behind that worktree's runs (--after run:RUN-n:...); noted on the
// check-in's run. A fill of a queued run is the launcher's, not the check-in's.
export function busyDoor(o) {
  if (o.caller !== 'checkin' || o.fromQueue) return;
  const here = path.resolve(o.state);
  const runs = [...liveRuns(o.state, { staleMs: o.staleMs ?? STALE_MS }).filter(r => r.state_dir === here), ...runsOf(o.state).filter(r => r.state === 'queued')];
  // after-chain S1: a condition on a run that went on under another id (filled, handed off, re-queued) chains behind the run it is now
  const items = o.after?.some(c => c.kind === 'run') ? fold(readEvents(recordsFile(o.state, 'run'))).items : null, tip = c => (c.kind === 'run' && items?.[c.id] ? { ...c, id: follow(items, items[c.id]).id } : c);
  const why = busyRefusal({ lane: o.lane, worktree: o.worktree, stage: o.stage, after: o.after?.map(tip) }, runs);
  if (!why) return;
  noteRefusal(o.state, why, { guard: 'busy', lane: o.lane ?? null, stage: o.stage ?? null });
  throw new RunRefused(why, BUSY_EXIT);
}
// work-order W6 (checkinguards.mjs mainFixRefusal): a new main fix never waits on another lane's run or deliverable - on 5 Dec the check-in
// queued RUN-b-1751 with `after dlv:DLV-b-162:merged`, lane-state's PR. Refused for every caller (exit 2: the request is wrong, not the time)
function mainFixDoor(o) {
  if (!o.after?.length || !fixesMain(o, fixFacts(o.state))) return;
  const runs = runsOf(o.state), dlvs = fold(readEvents(recordsFile(o.state, 'deliverable'))).items;
  const why = mainFixRefusal(o, c => (c.kind === 'run' ? runs.find(r => r.id === c.id)?.data?.lane : c.kind === 'dlv' ? dlvs[c.id]?.data?.lane : null) ?? null);
  if (why) throw new RunError(why);
}
// a direct start never passes a queued run on a cap it uses, of the same or a higher priority, ready or waiting for capacity only: it
// joins the queue in fill order (--queue) or is refused like a full cap (exit 4) -> those runs, oldest first
export function queuedAhead(o) {
  const caps = infoOf(o)?.caps || [], mine = PRIORITIES.indexOf(PRIORITIES.includes(o.priority) ? o.priority : DEFAULT_PRIORITY);
  if (!caps.length || o.kind === 'checkin' || o.role === 'helper') return [];
  // a sibling project whose runs.jsonl does not read is skipped (its own fill reports it), never a refusal of this project's start
  const out = [];
  for (const s of projectStates(o.state)) {
    let rows;
    try { if (!runsOf(s).some(r => r.kind === 'run' && r.state === 'queued')) continue; rows = walkQueue(s, { now: o.now ?? Date.now(), act: null, fair: false, resources: o.resources || sampleResources }); } catch { continue; }
    for (const r of rows) {
      if (PRIORITIES.indexOf(r.priority ?? DEFAULT_PRIORITY) > mine && !r.main_fix) continue;   // work-order W6: no start passes a main fix
      if (!r.caps?.some(k => caps.includes(k))) continue;
      if (r.ready || (r.terms.length && r.terms.every(x => CAPACITY_TERM.test(x)))) out.push({ id: r.id, project: path.basename(s), priority: r.priority ?? DEFAULT_PRIORITY, position: r.position });
    }
  }
  return out;
}
const aheadWords = a => `${a.length} queued run(s) of the same or a higher priority go first: ${a.slice(0, 3).map(x => `${x.project} ${x.id} ${x.priority} #${x.position}`).join(', ')}${a.length > 3 ? ', ...' : ''}`;
// the caller's role is checked once, at the door: it never rides into a queue / run spec (a supervisor resume or re-queue is the launcher's)
const noCaller = ({ caller: _c, ...o }) => o;

// ---------- the work claim at dispatch ----------
// claimDoor (every dispatch path passes startRun): a synced project's writing lane run claims its work - an overlap refuses (exit 3)
// or holds it queued (ClaimHeld); a MERGE stage is the merge leader's (leaderDoor), never claimed
export class ClaimHeld extends RunRefused { constructor(msg, home) { super(msg, 3); this.home = home; } }
const claimExempt = o => !o.lane || ['checkin', 'audit', 'talk', 'interactive'].includes(o.kind) || o.role === 'helper' || !!o.critique || isMergeStage(o.stage) || !writeTrees(o).length;
/** a queued run a claim holds: <state>/sync/claim-holds.json (the digest's "held by <home>"); why null = it no longer waits on a claim */
export const noteClaimHold = (state, run, e) => updateSync(state, 'holds', h => { const { [run]: _x, ...rest } = h; return e ? { ...rest, [run]: { why: e.message, home: e.home ?? null } } : rest; });
/** a MERGE stage of a synced project starts only on its merge leader (local: no network) - else the why, null = it may */
export const LEADER_ONLY_PRS = 'this home only opens PRs';
export function leaderRefusal(o) {
  if (!isMergeStage(o.stage)) return null;
  const f = homeOf(o.state) ? fedOf(o.git_ledger) : null;
  if (!f) return null;
  const why = leaderWhy(o.state, f, { project: path.basename(path.resolve(o.state)), now: o.now ?? Date.now(), pol: syncPolicy(specPolicy({ ctx_from: policySource(o) })) });
  return why ? `MERGE: ${why} - ${LEADER_ONLY_PRS}` : null;
}
// merge-slot: another home leads the merges - the MERGE can never start here (a fenced or unconfirmed own lead may come back)
const leaderGone = why => /^MERGE: merge leader is /.test(why || '');
function leaderDoor(o) { const why = leaderRefusal(o); if (why) throw new RunRefused(why, 3); }
/** the claim of launch o: null (exempt / not synced) | { key, n } (won) - throws RunRefused 3 (item / branch) or ClaimHeld (wait queued) */
export function claimDoor(o) {
  leaderDoor(o);
  if (claimExempt(o)) return null;
  const home = homeOf(o.state)?.id, f = home ? fedOf(o.git_ledger) : null;
  if (!f) return null;
  const now = o.now ?? Date.now(), project = path.basename(path.resolve(o.state)), pol = syncPolicy(specPolicy({ ctx_from: policySource(o) }));
  const me = workOf(o, home, project), key = workKey(project, home, me.lane), opts = { lease_s: pol.lease_s, now };
  let r;
  try {
    r = claimWork(f, me, opts);
    // an unchanged own claim starts without network only while it is not fenced (a renew landed within fence_s on this clock); else
    // one renew confirms it - or finds it taken over, and this dispatch claims afresh
    const mine = readSync(o.state, 'own')[key];
    if (r.won && r.again && !(mine?.nonce === r.claim.nonce && now - mine.confirmed_ms <= pol.fence_s * 1000)) {
      const rn = renewWork(f, { [key]: { nonce: r.claim.nonce } }, { now });
      r = !rn.ok ? { queued: true, why: rn.why } : rn.renewed[key] ? { won: true, key, n: rn.renewed[key], claim: { ...r.claim, n: rn.renewed[key] } } : claimWork(f, me, { ...opts, precheck: false });
    }
  } catch (e) { if (e instanceof ClaimsError) throw new RunRefused(`claim: ${e.message}`, 3); throw e; }
  if (r.refused) throw new RunRefused(`claim: ${r.why}`, 3);
  if (!r.won) throw new ClaimHeld(`claim: ${r.why}`, r.hit?.home ?? null);
  updateSync(o.state, 'own', m => ({ ...m, [key]: { project, home, lane: me.lane, nonce: r.claim.nonce, n: r.n, confirmed_ms: r.again ? m[key]?.confirmed_ms ?? now : now } }));
  if (o.fromQueue) noteClaimHold(o.state, o.fromQueue, null);
  return { key, n: r.n };
}
// queue-stall (11-21: queued runs read READY in norn ready while every fill's claimDoor held them on another home's claim - nothing
// recorded): the walk's term for queued spec o = claimDoor's no-network pre-check (claims.mjs claimHold on the last fetched tip), so
// the dry walk and the fill agree. cache: ledger dir -> fetched claims (one read per walk). -> null | { term, why, home }
// git-perf S1: the walk runs on every fill, the view and the digest (several walks per tick): its claim facts read the worktree's touched
// files at most every WALK_TOUCH_TTL_MS for an unchanged HEAD (gitfacts.mjs); claimDoor, at the start itself, reads them fresh
const WALK_TOUCH_TTL_MS = 10 * 60000;
function claimTerm(o, cache) {
  if (claimExempt(o)) return null;
  const home = homeOf(o.state)?.id, f = home ? fedOf(o.git_ledger) : null;
  if (!f) return null;
  if (!cache.has(f.dir)) { let c = null; try { c = readClaims(f).claims; } catch { /* no fetched claims yet: the start's CAS round decides */ } cache.set(f.dir, c); }
  const claims = cache.get(f.dir), h = claims && claimHold(claims, workOf(o, home, path.basename(path.resolve(o.state)), { ttlMs: WALK_TOUCH_TTL_MS }));
  return h ? { term: `claim: ${h.why} (held by ${h.hit.home})`, why: `claim: ${h.why}`, home: h.hit.home ?? null } : null;
}
// ---------- lane-collide S1b (SPEC 3.4, 4A.1): the collision door ----------
// Every dispatch passes startRun, so collideDoor stands at claimDoor's position: it judges the run's intent against the home's open work
// (intents.mjs gathers, collide.mjs judges) and applies the automatic reactions. territory / exclusive and order (stacked) hold
// the run queued - a direct start is queued, a fill's stays queued - and the walk's collideTerm re-judges it on every pass (level-
// triggered: nothing stored decides). Every other hit warns: one `collide:` line each, the hits on the start record, the worker's prompt
// line (5.4). Each hit that holds or warns opens its case (COL-n), so a prevented collision is counted. Only a lane run of a project
// (its project.json) is judged; exempt: check-ins, audits, talks, helpers, resumes (the run they continue was judged at its start).
export class CollideHeld extends RunRefused { constructor(msg) { super(msg, 3); } }
const collideExempt = o => !o.lane || !o.state || !!o.resumeOf || ['checkin', 'audit', 'talk', 'interactive'].includes(o.kind) || o.role === 'helper';
/** <state>/collide-holds.json: { RUN-n (the queued run held): { cols, holders: [lanes], since, why } } - mergeq.mjs's waiters, tick.mjs's P0 */
export const collideHoldsFile = state => path.join(state, 'collide-holds.json');
export const readCollideHolds = state => readJson(collideHoldsFile(state)) || {};
const writeHolds = (state, fn) => writeAtomic(collideHoldsFile(state), fn(readCollideHolds(state)));
const writeHoldsAsync = (state, fn) => writeAtomicAsync(collideHoldsFile(state), fn(readCollideHolds(state)));
/** judge launch spec o now -> null (exempt, no project, policy.collide off) | { me, hits, held, warns, g, cases }. queued: the id of
 *  the queued run the fill judges; tracked: false = no `git ls-files` (the walk: the scopes grade only warns); cache: one gather per walk;
 *  ttlMs: a lane's touched files per unchanged tip (SPEC 4.2 cost: cached per tip; fresh, 8 live lanes cost the start about 700 ms).
 *  work-order W2: rings = the dry walk's ring releases not recorded (the recorded ones are read from the cases); conflicts = the tick's
 *  merge-tree answers per tip pair (overlap.json lane_merges: a landing run waits only on a proven conflict, and the door runs no git merge) */
export function judgeLaunch(o, { queued = null, now = o.now ?? Date.now(), ttlMs = WALK_TOUCH_TTL_MS, tracked = true, cache = null, order = null, rings = {} } = {}) {
  const pf = collideExempt(o) ? null : policySource(o);
  if (!pf || !fs.existsSync(pf)) return null;
  const pj = loadProject(pf), P = collidePolicy(pj.policy);
  if (P.enabled === false) return null;
  // project.json `deliverables` read here, not through deliverables.mjs (it imports this module); main / remote: gatherIntents' defaults
  const cfg = pj.deliverables || {}, repo = cfg.repo || pj.root || o.worktree, home = homeOf(o.state)?.id ?? null, key = `${o.state}|${repo}`;
  const g = cache?.[key] ?? gatherIntents({ state: o.state, repo, main: cfg.main, remote: cfg.remote, now, recent_days: P.recent_days, home, ttlMs, tracked, order: order ?? fillOrder(o.state) });
  if (cache) cache[key] = g;
  const me = briefIntent({ lane: o.lane, brief: o.brief, item: o.item ?? null, stage: o.stage ?? null, role: o.role ?? null, kind: o.kind ?? 'worker', critique: o.critique ?? null, now, home,
    worktree: o.worktree ?? null, part_of: o.part_of ?? null, ttlMs, ...(queued ? { state: 'queued', run: queued } : {}) }, g, { repo });
  const cases = casesOf(o.state);   // never cached: a walk's hold opens cases the next row must see
  const conflicts = readJson(path.join(o.state, 'overlap.json'))?.lane_merges || {}, live = ringReleases(cases).live;
  const hits = collisions(me, g.intents, { policy: pj.policy?.collide, tracked: g.tracked, rulings: rulingsOf(cases), conflicts,
    rings: Object.fromEntries([...new Set([...Object.keys(live), ...Object.keys(rings)])].map(r => [r, { ...rings[r], ...live[r] }])) });
  const held = holdsOf(hits, pj.policy?.collide);
  return { me, hits, held, warns: hits.filter(h => !held.includes(h)), g, P, cases };
}
const caseOf = (state, h, j, door) => (h.col = openCase(state, h, j.me, otherOf(j.g.intents, h), { door, cases: j.cases }));
/** a queued run held: its case per held hit (opened once per key), the action once per case (hold, or after with the derived condition),
 *  the holds entry (written only on a change: the walk runs on every fill) */
export function noteCollideHeld(state, run, j, { door }) {
  const H = readCollideHolds(state), was = H[run], cols = j.held.map(h => caseOf(state, h, j, door));
  j.held.forEach((h, i) => { if (!was?.cols?.includes(cols[i])) caseAction(state, cols[i], h.kind === 'order' ? 'after' : 'hold', { args: { run, ...(h.after ? { after: h.after } : {}) }, why: h.why }); });
  const holders = [...new Set(j.held.map(h => h.other))], why = j.held.map(holdTerm).join('; ');
  if (was && was.why === why && String(was.cols) === String(cols)) return was;
  writeHolds(state, m => ({ ...m, [run]: { cols, holders, since: was?.since ?? new Date().toISOString(), why } }));
  return { cols, holders, why };
}
/** a held run is free again (the holder merged, ended without commits, or an allow): `released` on each of its cases, the entry gone */
export function noteCollideFree(state, run, now = Date.now()) {
  const was = readCollideHolds(state)[run];
  if (!was) return;
  const held_min = Math.round((now - Date.parse(was.since)) / 60000);
  for (const col of was.cols || []) caseAction(state, col, 'released', { args: { run, held_min } });
  writeHolds(state, ({ [run]: _x, ...rest }) => rest);
}
function launchWarnings(j) {
  const shown = j.warns.filter(h => h.verdict === 'warn');
  return { shown, line: j.P.auto.tell_worker ? workerLine(shown) : null };
}
/**
 * the door at a start: null (not judged) | { held: [hits], j, lines } (a direct start that waits: startRun queues it) | { stamp, lines,
 * line } (it starts: the hits for the start record, the `collide:` lines for `norn run`, the worker's line or null).
 * A fill's start that is held throws CollideHeld (it stays queued; the walk names the holder).
 */
export function collideDoor(o) {
  const j = judgeLaunch(o, { queued: o.fromQueue ?? null });
  if (!j) return null;
  if (j.held.length) {
    if (!o.fromQueue) return { held: j.held, j, lines: [] };
    const n = noteCollideHeld(o.state, o.fromQueue, j, { door: 'fill' });
    throw new CollideHeld(n.why);
  }
  if (o.fromQueue) noteCollideFree(o.state, o.fromQueue);
  const { shown, line } = launchWarnings(j);
  for (const h of shown) caseOf(o.state, h, j, 'run');
  if (line) for (const h of shown.filter(x => x.kind === 'territory' && x.files?.length)) caseAction(o.state, h.col, 'told', { args: { line } });
  return { stamp: shown.map(h => drop({ kind: h.kind, grade: h.grade ?? undefined, other: h.other, verdict: h.verdict, col: h.col })), lines: shown.flatMap(h => hitLines(h, j.me)), line };
}
// the walk's term for queued spec q: the door's judgement with the walk's cache and ttl -> { held: [hits] | null, j }
function collideTerm(spec, q, cache, now, order, rings) {
  const j = judgeLaunch(spec, { queued: q.id, now, ttlMs: WALK_TOUCH_TTL_MS, tracked: false, cache, order, rings });
  for (const h of j?.held || []) h.col = Object.values(j.cases).find(c => c.state === 'open' && c.data.key === caseKey(h, j.me))?.id;   // the dry walk names the case too
  return j && { held: j.held.length ? j.held : null, j };
}

// Plan pacing is a queue rule. The API dollar ceiling binds every start billed to this account.
const accountRefusal = (o, now = o.now) => onAccount(infoOf(o)) ? usageRefusal(o, o.state, { now }) : null;
function queueImmediate(o) {
  const { queue: _q, ...rest } = o, staleMs = rest.staleMs ?? STALE_MS;
  const mh = heldTrees(rest, staleMs).find(h => !h.own);
  if (mh) return { ...queueRun(rest), queued: true, why: heldWords(mh) };
  const sf = slotsFull(rest, staleMs);
  if (sf) return { ...queueRun(rest), queued: true, why: sf };
  const dw = dwarfWait(rest, staleMs);
  if (dw) return { ...queueRun(rest), queued: true, why: dw };
  const ahead = queuedAhead(rest);
  if (ahead.length) return { ...queueRun(rest), queued: true, why: aheadWords(ahead) };
  // gateDirectStart takes the canary once, after these checks.
  const refused = limitRefusal(rest.state, rest, { now: rest.now }) || accountRefusal(rest) || resourceGate(rest, rest.resources || sampleResources, inMergeSlot(rest, staleMs));
  if (refused) return { ...queueRun(rest), queued: true, why: refused };
  try { return startRun(rest); } catch (e) { if (!(e instanceof RunRefused) || e.code !== 4) throw e; return { ...queueRun(rest), queued: true, why: e.message }; }
}

function gateDirectStart(o) {
  if (o.fromQueue) return null;
  const lr = limitRefusal(o.state, o, { now: o.now }) || (apiBilling(o.budget) && accountRefusal(o));
  if (lr) throw new RunRefused(lr, 4);
  const ahead = queuedAhead(o);
  if (ahead.length) throw new RunRefused(`${aheadWords(ahead)} (norn run --queue joins the queue)`, 4);
  if (o.kind !== 'checkin' && o.role !== 'helper') {
    const a = authGate(o);
    if (a) return { ...queueRun(o), queued: true, why: a };
  }
  return null;
}

function withLaunchWarnings(o, col) {
  // A corrective resume needs current warnings, but never a second admission decision or another case action.
  const fix = o.resumeOf && (o.dodOf === o.resumeOf || o.slopOf === o.resumeOf);
  const intent = fix ? { ...o, resumeOf: undefined } : o;
  if (collideExempt(intent)) return o;
  const j = fix ? judgeLaunch(intent, { queued: o.fromQueue ?? null }) : null;
  const line = j ? launchWarnings(j).line : col?.line;
  const needed = s => s && !o.promptText?.includes(s);
  const folds = foldLines(o.state, o.lane).filter(needed);
  const notices = [needed(line) && line, folds.join('\n')].filter(Boolean);
  if (!notices.length) return o;
  const promptText = [o.promptText ?? runPrompt(o), ...notices].join('\n\n');
  // Only a generated prompt can be discarded wholesale on the next hand-off.
  return { ...o, promptText, ...(o.promptText == null ? { collide_prompt: promptText } : {}) };
}

function applyCollideAndClaim(o) {
  const col = collideDoor(o);
  if (col?.held) {
    const q = queueRun(o), n = noteCollideHeld(o.state, q.run, col.j, { door: 'run' });
    return { queued: { ...q, queued: true, why: n.why, collide: col.held.flatMap(h => hitLines(h, col.j.me)) } };
  }
  const launch = withLaunchWarnings(o, col);
  try { return { o: launch, col, claim: claimDoor(o) }; } catch (e) {
    if (!(e instanceof ClaimHeld) || o.fromQueue) throw e;
    const q = queueRun(o);
    noteClaimHold(o.state, q.run, e);
    return { queued: { ...q, queued: true, why: e.message } };
  }
}

function spawnTrackedRun(o, info, claim, col, hbMs, staleMs, now) {
  let lock = o.lock === false ? { file: null, files: [], refresh() {}, release() {} } : acquireTrees(o.locksDir, writeTrees(o), { run: 'pending', staleMs });
  try {
    if (isMergeWtSpec(o) && o.lock !== false) lock = handleOf([...lock.hs, acquireSlot(o, { run: 'pending', staleMs })]);
    if (o.fromQueue) {
      const pause = readPause(o.paused);
      const held = holdsStarts(pause) ? pauseTerm(pause) : limitRefusal(o.state, o, { now }) || accountRefusal(o, now);
      if (held) throw new RunRefused(held, 3);   // changed during acquisition: keep the row without blocking its cap
    }
    capCheck(o, staleMs);
    if (!o.fromQueue) shareCheck(o, staleMs);
    if (isMergeWtSpec(o)) prepareMergeWt(o);
    const ad = adapterFor(info.harness), base = path.join(o.state, 'logs', `${o.lane}-${stamp()}-${crypto.randomBytes(3).toString('hex')}`);
    const log = base + '.log', final = base + ad.finalExt;
    const session_id = o.resumeSid || (ad.needsSessionId ? crypto.randomUUID() : null);
    const resumes = o.resumes || 0;
    const warnings = [...notesWarnings(o), ...floorNotice(o), ...offerNotice(o), ...limitNotice(o), ...fableNotice(o), ...(o.dod?.mode === 'warn' && !o.dod.ok && !o.resumeOf ? [o.dod.why] : [])];
    const ctxMarks = x => (ad.hasCtxMarks ? { ...ctxLimits(specPolicy({ ctx_from: policySource(x) }), ctxRole(x)), src: 'role' } : undefined);   // of the spec that runs: a dwarf's model can change the tier
    const facts = boxFacts(o, info);
    const mem = {}, ev = withDwarf(o, info, staleMs, (dw, s) => record(o.state, { kind: 'run', ev: 'start', by: 'launcher', data: drop({ ...startFields(s, info), base: startBase(s), ...facts, ...dw, launcher: launcherOf(), log, final, session_id, ...runTail(s), ctx_marks: ctxMarks(s), warnings: warnings.length ? warnings : undefined, claim: claim ?? undefined, collide: col?.stamp?.length ? col.stamp : undefined }) }), mem);
    const run = ev.id;
    o = withMemory(mem.o, mem.block, !!ad.appendsSystem, () => mem.o.promptText ?? runPrompt(mem.o));   // the dwarf's memory and prompt additions: the headless line, else the prompt's head
    lock.refresh({ run });
    fs.mkdirSync(path.join(o.state, 'hb'), { recursive: true });
    fs.mkdirSync(path.join(o.state, 'logs'), { recursive: true });
    writeAtomic(hbPath(o.state, run), { run, pid: null, supervisor_pid: null, ts: new Date().toISOString() });
    const { atFill: _af, item: _it, ...ro } = o;   // item: the door's alone (run.mjs links it to the run's record)
    const spec = { ...ro, run, log, final, session_id, resumes, hbMs, staleMs, lockFile: lock.file, lockFiles: lock.files, mail_hook: o.mail_hook ?? mailHookOf(o), scope: scopeOfLaunch(o), launch_scope: launchScope(o), ctx_from: policySource(o) };   // launch_scope: the Scope rule's base without a dod part (scope.mjs scopeRule)
    const specFile = path.join(o.state, 'runs', run + '.spec.json');
    fs.mkdirSync(path.dirname(specFile), { recursive: true });
    fs.writeFileSync(specFile, JSON.stringify(spec, null, 1));
    if (spec.scope) writeScopeFile(o.state, run, spec);
    if (spec.mail_hook) raiseFlag(o.state, run);
    const job = !(o.role === 'helper' && o.parent && o.parent === process.env.META_RUN_ID) && process.env.META_JOB;
    const away = job ? spawnOutside(process.execPath, [SUPERVISOR, specFile], { cwd: o.worktree, strict: true }) : null;
    if (job && !away?.pid) {
      const why = `independent run refused: it cannot leave run job ${job} (${away?.refused ?? 'no jobguard spawn'}) - started inside, that run's reap would kill it`;
      record(o.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: null, outcome: 'no-result', outcome_source: 'none', refused: why } });
      fs.rmSync(hbPath(o.state, run), { force: true });
      throw new RunError(why);
    }
    const pid = away ? away.pid : startSupervisor(specFile, { cwd: o.worktree, boot: bootPath(log) });
    if (pid && !readJson(hbPath(o.state, run))?.supervisor_pid) writeAtomic(hbPath(o.state, run), { run, pid: null, supervisor_pid: pid, ts: new Date().toISOString() });
    lock.refresh({ pid });
    return { run, pid, log, final, session_id, ...(warnings.length ? { warnings } : {}), ...(o.limitFallback ? { fallback: o.limitFallback } : {}), ...(col?.lines?.length ? { collide: col.lines } : {}), spawned: away ? 'breakaway' : 'plain' };
  } catch (e) { lock.release(); throw e; }
}

export function startRun({ fromQueue: _prior, ...o }) {
  // Only fillPass may present a current admission to startResolved.
  heldRefusal(o.state, o.lane, o.caller);
  return startResolved(limitFallback(mergeSpec(withFloor(landingPriority(checkPriority(noCaller(o))))), { now: o.now }), o.caller, o.now);
}

// A fill has already selected its route. Never re-default it or choose a second fallback after admission.
function startResolved(o, caller, now) {
  if (o.resumeOf && o.collide_prompt) { const { collide_prompt: cp, promptText: pt, ...r } = o; o = pt === cp ? r : { ...r, promptText: pt }; }
  duplicateCheck(o);
  busyDoor({ ...o, caller });
  if (o.after?.length && !o.fromQueue) { const { queue: _q, ...rest } = o; return { ...queueRun(rest), queued: true, why: 'waits for its after: conditions' }; }
  if (!o.fromQueue && o.kind !== 'checkin' && o.role !== 'helper') {
    const ph = readPause(o.paused);
    if (holdsStarts(ph)) { const { queue: _q, ...rest } = o; return { ...queueRun(o.resumeOf ? { ...rest, priority: heldPriority(rest) } : rest), queued: true, why: `held: ${ph.label} (${ph.file})` }; }
  }
  if (o.queue) return queueImmediate(o);
  const gated = gateDirectStart(o);
  if (gated) return gated;
  const info = launchable(o), staleMs = o.staleMs ?? STALE_MS, hbMs = o.hbMs ?? HB_MS;
  sweepLost(o.state, { staleMs, by: 'launcher' });
  const mr = mergeStageRefusal(o, staleMs);
  if (mr) throw new RunRefused(mr, 3);
  const cc = applyCollideAndClaim(o);
  if (cc.queued) return cc.queued;
  o = cc.o;
  if (o.lock === false && o.kind !== 'checkin') helperLockCheck(o);
  return spawnTrackedRun(o, info, cc.claim, cc.col, hbMs, staleMs, now);
}

// META-AUTONOMY R1 cause 3 (DEC-92 / 94: meta-adopt A1 queued twice from two worktrees; the per-worktree writer gate cannot see it): a
// second QUEUED / RUNNING run of the same project (state dir) + lane + stage + round refuses (exit 3) - unless it continues that run: it
// names it as --parent (a resume), or is its fill / resume / re-queue / fallback / norn requeue. A run with no stage is never a duplicate.
const CONTINUES = ['parent', 'fromQueue', 'resumeOf', 'requeueOf', 'fallbackOf', 'replaces'];
export function duplicateOf(o) { return o.state ? duplicateIn(runsOf(o.state), o) : null; }
/** the same check on a list of run items (pure: the replay's history check walks recorded moves through it) */
export function duplicateIn(runs, o) {
  if (!o.lane || !o.stage || o.kind === 'checkin' || o.role === 'helper') return null;
  const mine = new Set(CONTINUES.map(k => o[k]).filter(Boolean));
  return runs.find(r => ['queued', 'running'].includes(r.state) && !mine.has(r.id) && r.data.kind !== 'checkin' && r.data.role !== 'helper'
    && r.data.lane === o.lane && r.data.stage === o.stage && (r.data.round ?? null) === (o.round ?? null)) ?? null;
}
function duplicateCheck(o) {
  const dup = duplicateOf(o);
  if (!dup) return;
  const what = `${o.lane} ${o.stage}${o.round !== undefined && o.round !== null ? ' round ' + o.round : ''}`;
  throw new RunRefused(`${what} is already ${dup.state} as ${dup.id}${dup.data.worktree ? ` (${fwd(dup.data.worktree)})` : ''} - one run per lane + stage + round;`
    + ` resume it with --parent ${dup.id}, or re-queue it: norn requeue ${dup.id} --after ... --why DEC-n`, 3);
}

// The run stream is local: creation seq orders its bare and qualified IDs even if the clock stepped.
// For rows without history use creation time, then home and its numeric counter, never the digits in a home.
const runHome = id => id.slice(0, id.lastIndexOf('-'));
export const runOrder = (a, b) => (a.history?.[0]?.seq ?? 0) - (b.history?.[0]?.seq ?? 0)
  || (Date.parse(a.created) || 0) - (Date.parse(b.created) || 0)
  || runHome(a.id).localeCompare(runHome(b.id)) || idNum(a.id) - idNum(b.id);

// RM-b-87 S10 (solve-shack RUN-609: view3d-wgpu-plan S4 ran on Fable high three times, came back on the default after a withdraw): the
// newest earlier worker run of lane + stage on executor `executor`, in any state - withdrawn, stopped, killed, handoff, failed and done
// alike (a new round of a finished stage is the same stage: the same choice unless told otherwise); the round is not part of the key
// (RUN-609 was S4 round 1 after the round-less RUN-599). -> the run item | null. `norn run` takes the parts not given from it.
export function stageChoice(state, { lane, stage, executor }) {
  if (!lane || !stage) return null;
  return runsOf(state).filter(r => r.kind === 'run' && r.data.lane === lane && r.data.stage === stage && r.data.executor === executor && r.data.kind !== 'checkin' && r.data.role !== 'helper')
    .sort(runOrder).at(-1) ?? null;
}

// ---------- queue (META-GT12): a run waiting for a cap slot; filled FIFO per cap on every run exit and by norn status ----------
export const queueSpecPath = (state, run) => path.join(state, 'runs', run + '.queue.json');
// GAP-2 (queued runs kept stale settings): a queue spec is the launch spec of its queue time, but only what is genuinely the run's own
// may stay frozen in it. Two kinds of key:
//  - MACHINE-LEVEL, read LIVE at every fill walk and fill start: the whole machine budget (spec.budget_file = the local/budget.json
//    `norn run` read: worker caps max_*, billing + the usage guard keys, the worker floor worker_min_*, the default models / efforts
//    claude_model / *_effort, the typed executors' caps), and the project policy parts (launchpolicy.mjs resolveAtFill: memory, launch
//    profile, model / effort / agent / class when not given on the command line, a typed executor's entry). The pause files and
//    STATUS are paths derived from the state dir; their existence / content is read at each fill, so they never go stale.
//  - PER-RUN, kept as queued: executor, lane, brief, worktree, notes, stage, round, after / inputs, priority, parent / via,
//    the flags the dispatcher gave (refill.explicit: --model / --effort / --agent / --class), budget_min, the state / locks dirs.
// Not refreshed (machine.json, rarely changed): machine harness paths, git_ledger. The queue spec keeps NO copy of the budget: queueRun names
// the file (the caller's budget_file, else this install's local/budget.json) and drops the object, so every fill reads the file. A file
// that is gone = {} (as `norn run` reads it); one that does not parse holds the run this pass (a term), never a launch on a guess.
export const machineBudgetFile = (env = process.env) => path.join(metaRoot(env), 'local', 'budget.json');
/** the machine budget in force NOW for a queued spec (spec.budget_file); throws a RunError when the file does not parse */
export function liveBudget(spec) {
  const f = spec.budget_file;
  try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new RunError(`budget ${fwd(f)} unreadable (${e.message}): held until it parses`);
  }
}
// RM-b-14: the spec of a resume (hand-off, fix, nudge, a lost run's relaunch) from its old run's spec, under the budget file of NOW - the
// owner's budget change must reach a resume, never the copy the first run started under; a file that does not parse throws (liveBudget)
export function resumeSpec(spec, extra = {}, { env = process.env } = {}) {
  const { run: _r, log: _l, final: _f, session_id: _s, lockFile: _k, lockFiles: _ks, resumeSid: _rs, nudge: _n, budget: _b, fromQueue: _prior, ...rest } = spec;
  if (spec.nudge) delete rest.promptText;   // a nudged run's mail prompt is its own, never its resume's
  const budget_file = path.resolve(spec.budget_file ?? machineBudgetFile(env));
  return { ...rest, budget_file, budget: liveBudget({ budget_file }), ...extra };
}
/**
 * Record a queued run (RUN event `queue`: the start fields + not_before, requeue_of) and keep its launch spec beside the run specs.
 * o: a startRun spec + notBefore? (ISO; the fill waits until then) + requeueOf? (the limit-exit run it repeats). Returns { run, position }.
 */
export function queueRun(o) { return runSteps(queueSteps(o), SYNC_IO); }
// dash-speed S7: its two writes are effects (steps.mjs), so the dashboard's re-queue runs the same checks with the writes off the event loop
function* queueSteps(o) {
  if (!o.fromQueue) heldRefusal(o.state, o.lane, o.caller);
  if (!o.fromQueue) { const lw = leaderRefusal(o); if (leaderGone(lw)) throw new RunRefused(lw, 3); }   // merge-slot: a MERGE that can never start here is refused, not queued behind the caps
  const caller = o.caller;
  o = { ...o, budget_file: path.resolve(o.budget_file ?? machineBudgetFile()) };   // GAP-2: the fill reads this file, never a copy
  o = mergeSpec(withFloor(landingPriority(checkPriority(noCaller({ ...o, budget: o.budget ?? liveBudget(o) })))));   // a re-queue of a spec (no budget kept): the file's; GAP-6: a MERGE's own merge worktree
  duplicateCheck(o);
  busyDoor({ ...o, caller });
  if (!o.fromQueue) mainFixDoor(o);
  const info = launchable(o);
  if (o.after?.length || o.inputs?.length) {
    try { checkRefs(o.state, o.after, o.inputs); } catch (e) { if (e instanceof AfterError) throw new RunError(e.message); throw e; }
  }
  const { queue: _q, notBefore, run: _r, log: _l, final: _f, session_id: _s, lockFile: _k, lockFiles: _ks, fromQueue: _fq, now: _n, budget: _b, ...spec } = o;
  // the spec is on disk before the queue event (record's beside): a fill walking the row never finds it without one (CI 48312508245)
  const ev = yield ['record', o.state, { kind: 'run', ev: 'queue', by: 'launcher', data: drop({ ...startFields(o, info), ...runTail(spec), not_before: notBefore, warnings: [...floorNotice(o), ...offerNotice(o), ...fableNotice(o)].length ? [...floorNotice(o), ...offerNotice(o), ...fableNotice(o)] : undefined }) },
    { beside: { path: id => queueSpecPath(o.state, id), text: JSON.stringify(spec, null, 1) } }];
  return { run: ev.id, position: queueOf(runsOf(o.state), {}, fixFacts(o.state)).find(x => x.id === ev.id)?.position ?? null };
}
// META-GTP-DAG piece 4: the fill order is priority (P0 first), then FIFO. A run with no priority ranks as P2 - the beads default
// (Gas Town `bd create`, priorities 0-4, default 2) - so a queue with no priorities keeps exactly the old FIFO order.
// MERGE-FIRST: land before start - a landing run outranks the other runs of its own priority and of one level above (a P1 MERGE
// goes before a P0 build, a P0 MERGE before everything), so finished work reaches main before new work takes the slot.
// pr-fix-first: a run of a lane whose open PR is red (usageguard.mjs isPrFix) ranks the same - it fixes work already on its way to main.
// work-order W6: a run that fixes a red main (usageguard.mjs fixesMain) has the rank MAIN_FIX_KEY, the one place it is set.
// An id tie-break reads the number after the last '-' (records.mjs idNum: RUN-a-20 is younger than RUN-a-3).
export const DEFAULT_PRIORITY = 'P2';
const rank = r => PRIORITIES.indexOf(PRIORITIES.includes(r.data.priority) ? r.data.priority : DEFAULT_PRIORITY);
// Owner question Q-b-132 ("How far ahead does the fix go?") is not answered: this is its recommended option 1, ahead of everything - a P0
// landing run is -3, so -4 passes merges and P0 work. Option 2 (ahead of new work, behind the queued merges: a P1 landing run is -1, P0
// work 0) is -0.5; option 3 (as today: the check-in's priority) is null.
export const MAIN_FIX_KEY = -4;
const fillKey = (r, f) => (MAIN_FIX_KEY !== null && fixesMain(r.data, f) ? MAIN_FIX_KEY : 2 * rank(r) - (isLandingStage(r.data.stage) || isPrFix(r.data, f) ? 3 : 0));
/** the run ids of a home's queue in fill order (work-order W1: the order gatherIntents places queued runs by; pr-fix-first and W6: with the red PRs and main) */
export const fillOrder = state => queueOf(runsOf(state), {}, fixFacts(state)).map(q => q.id);
/** The queued runs of a fold's run items in fill order (priority, landing first, then the oldest family first), with their 1-based position in it (pure).
 * pins (crew.mjs lanePins): a pinned lane's row names the dwarf who takes it; no other queued row has a dwarf (it is picked at the start)
 * prs (prcache.mjs fixFacts): the lanes whose open PR is red, a row of one carries pr_fix { number, url }; main's red CI run, a row that
 * fixes it carries main_fix { run } (work-order W6) */
export function queueOf(runs, pins = {}, prs = null) {
  const by = Object.fromEntries(runs.map(r => [r.id, r])), since = r => queuedSince(by, r), first = r => by[familyOf(by, r)[0]];   // a re-queue keeps its family's place
  return runs.filter(r => r.kind === 'run' && r.state === 'queued').sort((a, b) => fillKey(a, prs) - fillKey(b, prs) || since(a) - since(b) || runOrder(first(a), first(b)) || runOrder(a, b))
    .map((r, i) => ({ id: r.id, pr_fix: isPrFix(r.data, prs) ? prs.red[r.data.lane] : null, main_fix: fixesMain(r.data, prs) ? { run: prs.main.run } : null, dwarf: pins[r.data.lane] ?? null, state: r.state, position: i + 1, lane: r.data.lane ?? null, stage: r.data.stage ?? null, kind: r.data.kind ?? null, role: r.data.role ?? null,
      executor: r.data.executor ?? null, model: r.data.model ?? null, not_before: r.data.not_before ?? null, requeue_of: r.data.requeue_of ?? null, queued: r.created,
      after: r.data.after ?? [], inputs: r.data.inputs ?? [], priority: r.data.priority ?? null }));
}
/**
 * Start every queued run that may start now, in fill order (priority, then oldest first - META-GTP-DAG piece 4): not before its not_before, not while PAUSED, never on a worktree with a
 * live writer (it waits; later runs on other worktrees may pass it), fill order per cap (once a queued run finds a cap full, no later run
 * on any of its caps starts in this pass). One filler at a time per state dir (state/queue.lock). Returns [{ queued, next }].
 * Called by the supervisor on every run exit and by `norn status` (the tick should call it at its start too - CHECKIN-GATE lane).
 * META-GTP-CI-FILLWAKE F2 - no lost wakeup: a filler that finds the lock held sets state/queue.refill and tries the lock once more;
 * the holder clears the flag before each pass, passes again while it is set (re-checked before it releases), and re-checks it after
 * the release (re-acquiring if set). The standard pending-work flag + re-check-after-release of a lock-protected worker (the
 * Linux irq_work / Go runtime "wakeup pending" pattern): every fillQueue call is followed by a pass that began after the call did.
 * onPass: a test seam, called after each pass under the lock.
 */
export function fillQueue(state, { now, resources = sampleResources, onPass, authProbe = probeAuth, io = fs } = {}) {
  const lockFile = path.join(state, 'queue.lock'), flagFile = path.join(state, 'queue.refill');
  const token = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;   // this call's lock: the release frees only its own
  const transient = (fn, what) => retryTransient(fn, `${what} ${fwd(lockFile)}`);
  // the lock's holder as read now: live (fresh JSON, or created by 'wx' with its JSON not yet written - FLOW-STALL suspect (i): that
  // was broken as stale), stale (ts, else mtime, older than STALE_MS), free (gone), pending (Windows delete-pending / a sharing handle:
  // a holder released it - FLOW-STALL suspect (ii): the loser returned on it after its flag and nobody filled)
  const holder = () => {
    let raw, cur = null;
    try { raw = io.readFileSync(lockFile, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return 'free'; if (TRANSIENT.includes(e.code)) return 'pending'; throw e; }
    try { cur = JSON.parse(raw); } catch { /* being written */ }
    let ts = Date.parse(cur?.ts);
    if (Number.isNaN(ts)) { try { ts = io.statSync(lockFile).mtimeMs; } catch (e) { if (e.code === 'ENOENT') return 'free'; if (TRANSIENT.includes(e.code)) return 'pending'; throw e; } }
    return Date.now() - ts > STALE_MS ? 'stale' : 'live';
  };
  // true = ours; false only with a live holder seen after the call began (its after-release re-check sees our flag): never on a
  // released lock - free / stale / pending retry the create (pending waits like retryTransient, then fails loudly)
  const acquire = () => {
    fs.mkdirSync(state, { recursive: true });
    const t0 = performance.now();
    for (;;) {
      try { io.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, token, ts: new Date().toISOString() }), { flag: 'wx' }); return true; }
      catch (e) { if (!['EEXIST', ...TRANSIENT].includes(e.code)) throw e; }
      const h = holder();
      if (h === 'live') return false;   // another filler is at it
      if (h === 'stale') { try { io.unlinkSync(lockFile); } catch { /* another breaker / pending: the next read says */ } }
      if (performance.now() - t0 > STALE_MS) throw new RunError(`queue fill: ${fwd(lockFile)} not acquired in ${STALE_MS} ms (${h})`);
      if (h === 'pending') sleepMs(25);
    }
  };
  // FLOW-STALL window (iii): a swallowed unlink failure left a holder-less fresh lock - every filler lost for STALE_MS
  const release = () => {
    let cur = null;
    try { cur = JSON.parse(transient(() => io.readFileSync(lockFile, 'utf8'), 'read')); } catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return; throw e; }
    if (cur?.token !== token) return;   // broken as stale meanwhile: the lock is a successor's
    try { transient(() => io.unlinkSync(lockFile), 'release'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  };
  const unflag = () => { try { transient(() => io.unlinkSync(flagFile), 'clear flag'); } catch (e) { if (e.code !== 'ENOENT') throw e; } };
  const flagged = () => fs.existsSync(flagFile);
  const started = [];
  for (;;) {
    if (!acquire()) {
      // the loser: leave the flag, then try once more - a holder that released before the flag landed is gone, so the lock is free
      // (we fill) or a holder took it after the flag landed (its after-release re-check sees the flag). Never lost, no second lock.
      transient(() => io.writeFileSync(flagFile, ''), 'flag');
      if (!acquire()) return started;
    }
    try {
      let at, res;
      do {
        unflag();
        at = now ?? Date.now();
        let R;
        res = () => (R ??= resources());   // one sample per pass: the pass and the view after it read the same numbers
        started.push(...fillPass(state, at, res, authProbe, io));
        onPass?.();
      } while (flagged());
      try { const ready = readiness(state, { now: at, resources: res }); writeQueueView(state, {}, { ready, role: 'fill' }); noteFillWhy(state, ready, isLandingStage, { now: at }); } catch { /* a view never fails a fill (NORN-WATCH S4) */ }
    } finally { release(); }
    if (!flagged()) return started;
  }
}
/**
 * fair-slots item 1: fill every project's queue on this machine, not only `state`'s - the worker caps are machine-wide, so a slot one
 * project's run frees belongs to whichever project the walk's share rule picks (slotVerdict). Each project fills under its own queue
 * lock; another project's fill error is logged in the result (never the caller's). Returns fillQueue's rows + project.
 */
export function fillAll(state, o = {}) {
  const here = path.resolve(state), out = [];
  for (const s of projectStates(state)) {
    const project = path.basename(s);
    if (s === here) { out.push(...fillQueue(s, o).map(f => ({ ...f, project }))); continue; }
    try { out.push(...fillQueue(s, o).map(f => ({ ...f, project }))); } catch (e) { out.push({ project, error: e.message }); }
  }
  return out;
}
/** one line per fillAll row (the CLI, the tick, the supervisor log) */
export const fillWords = (f, own) => (f.error ? `queue ${f.project}: fill failed: ${f.error}` : `queue: ${f.project && f.project !== own ? f.project + ' ' : ''}${f.queued} -> STARTED ${f.next}${f.fallback ? ` on ${f.fallback.to} (${f.fallback.from} out of quota until ${f.fallback.until})` : ''}`);
// META-QUEUE-SPEC R1: a queued run launches with the policy of NOW (launchpolicy.mjs); the start record names what was resolved (at_fill).
// A project.json that no longer loads keeps the run queued (refused, exit 3), never a launch on the old spec.
function atFill(spec) {
  let r;
  try { r = resolveAtFill(spec); } catch (e) { throw new RunRefused(`policy at fill: ${e.message}`, 3); }
  return r.at_fill ? { ...r.spec, atFill: r.at_fill } : r.spec;
}
function fillPass(state, now, resources, authProbe, io) {
  const started = [];
  // S4b: the fill withdraws only an entry that can never start (its spec gone, its merge leader gone, a start error): for good
  const withdraw = (id, why) => tryRecord(state, { kind: 'run', ev: 'withdraw', id, by: 'launcher', data: { intent: { kind: 'withdrawn' }, why } });
  // a hold is recorded once per why (and cleared once): the walk runs on every fill, the log grows only on a change
  const holds = new Map(runsOf(state).filter(r => r.state === 'queued' && r.hold).map(r => [r.id, r.hold]));
  const hold = (id, why) => {
    const cur = holds.get(id), held = cur && !cur.cleared;
    if (why ? held && cur.why === why : !held) return;
    tryRecord(state, { kind: 'run', ev: 'hold', id, by: 'launcher', data: why ? { why } : { cleared: true } });
  };
  walkQueue(state, { now, resources, authProbe, io, act: {
    withdraw,
    hold,
    start: (q, spec) => {
      try { return startResolved({ ...spec, fromQueue: q.id }, undefined, now); } catch (e) { if (e instanceof ClaimHeld) noteClaimHold(state, q.id, e); throw e; }   // RM-46 S2b: stays queued, the digest names the holder
    },
    started(q, next) {
      record(state, { kind: 'run', ev: 'fill', id: q.id, by: 'launcher', data: { next: next.run } });
      started.push({ queued: q.id, next: next.run, ...(next.fallback ? { fallback: next.fallback } : {}) });
    },
    // the walk's claim term: the digest's "held by <home>" row, as a start's ClaimHeld writes it (rewritten only on a new why)
    claimHeld(id, ct) { if (readSync(state, 'holds')[id]?.why !== ct.why) noteClaimHold(state, id, { message: ct.why, home: ct.home }); },
    // lane-collide S1b: the walk's collision hold - the case and the holds entry (mergeq's waiters); null = free again (released)
    collideHeld(id, j) { if (j) noteCollideHeld(state, id, j, { door: 'fill' }); else noteCollideFree(state, id, now); },
    skipped: (id, why) => noteSkip(state, id, why, now),
    again: () => fs.writeFileSync(path.join(state, 'queue.refill'), ''),   // fillQueue's flag: it passes again before it lets go of the lock
  } });
  return started;
}
// queue-stall: a row the fill walk called ready but whose start was refused stays queued with no record - so each one leaves a line in
// <state>/fill.log, once per run + why (the run's last line is read first: the same refusal on every pass logs once). Past
// FILL_LOG_MAX bytes the file keeps its newer half. A failed write never fails the fill.
const FILL_LOG_MAX = 256 * 1024;
export const fillLogFile = state => path.join(state, 'fill.log');
function noteSkip(state, id, why, now) {
  const f = fillLogFile(state), tag = ` ${id} not started: `;
  let text = '';
  try { text = fs.readFileSync(f, 'utf8'); } catch { /* none yet */ }
  if (text.split('\n').filter(l => l.includes(tag)).pop()?.endsWith(tag + why)) return;
  try {
    fs.appendFileSync(f, `${new Date(now).toISOString()}${tag}${why}\n`);
    if (text.length > FILL_LOG_MAX) { const t = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, t.slice(t.indexOf('\n', t.length >> 1) + 1)); }
  } catch { /* a log never fails a fill */ }
}

// ---------- META-GTP-DAG piece 3: ONE walk for the fill and `norn ready` (kill criterion: two evaluators = a disagreement) ----------
// bd ready semantics (Gas Town docs/reference.md:681, cited not ported): a queued run is READY when no term blocks it; BLOCKED rows name
// every unmet term. The fill IS this walk with act (start / withdraw); `norn ready`, META-QUEUE.md and digest sec. 2 are the same walk
// dry (act null: nothing written; a row that would start counts against its caps for the rows after it, as the start would).
// META-GTP-DAG piece 5 (Gas Town internal/daemon/pressure.go:31-91 - a no-op on Windows there, pressure_windows.go:3-9; ours works on
// Windows): a run whose spec carries policy.fill (the CLI resolves project policy.fill over FILL_DEFAULTS into every run) waits while free
// RAM < min_free_gb or CPU busy > max_cpu_pct. CPU busy = 1 - idle / total of the os.cpus() time deltas over 1 s (sync).
// merge_reserve (MERGE-FIRST): while a landing run is queued and could start (no unmet after:, no future not_before), the other
// runs leave this many slots of each cap free for it
export const FILL_DEFAULTS = { min_free_gb: 4, max_cpu_pct: 90, merge_reserve: POLICY_DEFAULTS.fill.merge_reserve };
/** { free_gb, cpu_pct } now: os.freemem() and the os.cpus() deltas over ms; env META_FILL_SAMPLE (that JSON) pins it (tests, a drill) */
export function sampleResources({ ms = 1000, src = 'fill' } = {}) {   // src: who sampled, for cpu.jsonl
  const pin = process.env.META_FILL_SAMPLE;
  if (pin) {
    let v = null;
    try { v = JSON.parse(pin); } catch { /* below */ }
    if (!(typeof v?.free_gb === 'number' && typeof v?.cpu_pct === 'number')) throw new RunError(`META_FILL_SAMPLE ${JSON.stringify(pin)}: want {"free_gb": n, "cpu_pct": n}`);
    return { free_gb: v.free_gb, cpu_pct: v.cpu_pct };
  }
  const tot = () => os.cpus().reduce((s, c) => { const t = c.times; s.idle += t.idle; s.all += t.user + t.nice + t.sys + t.idle + t.irq; return s; }, { idle: 0, all: 0 });
  const a = tot();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const b = tot(), all = b.all - a.all, cpu = all > 0 ? 100 * (1 - (b.idle - a.idle) / all) : 0;
  noteCpu(cpu, src);
  return { free_gb: os.freemem() / 2 ** 30, cpu_pct: cpu };
}
// worker-speed: every real CPU sample Norn takes (this gate's, the lost sweep's, the dash's 15 s one) is kept in <norn>/local/cpu.jsonl, so `norn speed`
// can say how busy the machine was while a run ran - no sampler of its own. One machine, one file; past CPU_LOG_MAX bytes it keeps its
// newer half. A failed write never fails the caller.
const CPU_LOG_MAX = 1 << 20;
export const cpuLogFile = (meta = metaRoot()) => path.join(meta, 'local', 'cpu.jsonl');
const cpuLine = (pct, src, now) => JSON.stringify({ ts: new Date(now).toISOString(), cpu: Math.round(pct * 10) / 10, src }) + '\n';
const cpuHalf = t => t.slice(t.indexOf('\n', t.length >> 1) + 1);   // the newer half, from a line start
export function noteCpu(pct, src, { file = cpuLogFile(), now = Date.now() } = {}) {
  if (!Number.isFinite(pct)) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, cpuLine(pct, src, now));
    if (fs.statSync(file).size > CPU_LOG_MAX) fs.writeFileSync(file, cpuHalf(fs.readFileSync(file, 'utf8')));
  } catch { /* a sample log never fails a fill */ }
}
/** noteCpu on fs.promises: the dashboard's sampler (dash-speed S6: its sync append and trim blocked every request queued behind them) */
export async function noteCpuA(pct, src, { file = cpuLogFile(), now = Date.now() } = {}) {
  if (!Number.isFinite(pct)) return;
  try {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.appendFile(file, cpuLine(pct, src, now));
    if ((await fs.promises.stat(file)).size > CPU_LOG_MAX) await fs.promises.writeFile(file, cpuHalf(await fs.promises.readFile(file, 'utf8')));
  } catch { /* a sample log never fails a page */ }
}
/** the samples in [from, to] (ms): [{ t, cpu, src }] */
export function readCpu({ file = cpuLogFile(), from = -Infinity, to = Infinity } = {}) {
  let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return text.split('\n').flatMap(l => { try { const j = JSON.parse(l), t = Date.parse(j.ts); return t >= from && t <= to && Number.isFinite(j.cpu) ? [{ t, cpu: j.cpu, src: j.src }] : []; } catch { return []; } });
}
/** null = room; else the reason (the words norn ready prints after "resources: "). cpu false: the CPU gate is skipped (a merge in the merge slot) */
export function resourceRefusal(res, fill = {}, { cpu = true } = {}) {
  const f = { ...FILL_DEFAULTS, ...(fill || {}) };
  if (res.free_gb < f.min_free_gb) return `free RAM ${res.free_gb.toFixed(1)} GB < fill.min_free_gb ${f.min_free_gb}`;
  if (cpu && res.cpu_pct > f.max_cpu_pct) return `CPU busy ${Math.round(res.cpu_pct)} % > fill.max_cpu_pct ${f.max_cpu_pct}`;
  return null;
}
// META-AUTH: the login gate of the run's harness (authguard.mjs); a spec without a state dir is never held
const authGate = (spec, o = {}) => (spec.state ? authRefusal(spec.state, infoOf(spec)?.harness, { spec, ...o }) : null);
// merge-slot: a merge in the merge slot is short and unblocks other work - the CPU gate never holds it (the memory gate does)
const resourceGate = (spec, sample, slot = false) => { if (!spec.policy?.fill) return null; const r = resourceRefusal(sample(), spec.policy.fill, { cpu: !slot }); return r ? `resources: ${r}` : null; };
/** readiness(state, { now }) -> the dry walk's rows in fill order: { id, lane, stage, executor, priority, position, ready, terms, withdraw? } */
export const readiness = (state, o = {}) => walkQueue(state, { ...o, act: null });

// fair-slots items 1 + 8: the Claude pool is machine-wide, so a slot one project frees is offered to every project (fillAll), and before
// a queued run takes one the walk asks share.mjs slotVerdict: the project's ceiling, the reserves of the projects that wait, then the
// project that has waited longest. The other projects' waiting runs come from their own dry walks (fair: false, no recursion): a row
// that is ready or waits only for capacity (cap, resources) is waiting for a slot.
const CAPACITY_TERM = /^(cap[: ]|resources: )/;
const lastStart = runs => Math.max(0, ...runs.filter(r => r.kind === 'run' && r.history?.[0]?.ev === 'start' && onClaudeCap(r.data)).map(r => Date.parse(r.created) || 0));
// a row the merge reserve holds yields to the merges: it waits for no share (else a lane and a merge of two projects hold each other);
// a merge ready in the merge slot waits for no normal slot (claudeLive: the merge slot is no project's share)
const slotWaiting = r => r.account && !r.merge_slot && (r.ready || (r.terms.length > 0 && r.terms.every(x => CAPACITY_TERM.test(x) && !x.includes('fill.merge_reserve'))));
/** { project: { n, since } } of the projects beside `state` that have queued Claude runs waiting only for a slot */
export function slotWaiters(state, o = {}) {
  const out = {}, here = path.resolve(state);
  for (const s of projectStates(state)) {
    if (s === here) continue;
    let rows, runs;
    try { rows = walkQueue(s, { ...o, act: null, fair: false }); runs = runsOf(s); } catch { continue; }
    const at = new Map(runs.map(r => [r.id, Date.parse(r.created) || 0])), w = rows.filter(slotWaiting);
    if (w.length) out[path.basename(s)] = { n: w.length, since: Math.max(Math.min(...w.map(r => at.get(r.id) ?? 0)), lastStart(runs)) };
  }
  return out;
}
// merge-slot: the landing runs that sit in the merge slots (the first merge_workers of them) are no project's share
const claudeLive = (state, staleMs, pending, me, budget) => {
  const live = {};
  let slots = mergeWorkers(budget);
  const add = (p, d) => { if (!onClaudeCap(d)) return; if (slots > 0 && isLandingStage(d.stage)) { slots--; return; } live[p] = (live[p] ?? 0) + 1; };
  for (const r of liveRuns(state, { staleMs })) add(path.basename(r.state_dir), r.data);
  for (const d of pending) add(me, d);
  return live;
};
// the queued landing runs of a project's queue that wait for a slot only: no future not_before, every after: met (ev: its evaluator)
// and a MERGE this home may start (leaderRefusal)
function waitingLanding(state, queue, now, ev = () => makeEval(state)) {
  let E = null;
  return queue.filter(q => isLandingStage(q.stage) && !(q.not_before && Date.parse(q.not_before) > now) && !(q.after.length && !evalAll(q.after, (E ??= ev())).conds.every(c => c.met))
    && !(isMergeStage(q.stage) && leaderRefusal({ ...(readJson(queueSpecPath(state, q.id)) || {}), now })));
}
/**
 * work-order W2: the rings of the queue - the holds the walk wrote (collide-holds.json) and the unmet after: conditions that name another
 * lane's run or deliverable, as collide.mjs ringsOf reads them. write: record each release as an automatic `ring` action on the run's cases
 * for the lanes of the ring (norn collide undo puts the wait back; the walk never releases that wait again). -> { release, ruling: Map
 * RUN-n -> why, rings: { RUN-n: { lane: COL-n } } (the releases found, for a dry walk that records nothing) }
 */
function ringCheck(state, queue, ev, { write = false } = {}) {
  const H = readCollideHolds(state), edges = [], out = { release: [], ruling: new Map(), rings: {} };
  if (!queue.some(q => H[q.id]?.holders?.length || q.after.length)) return out;
  const recs = Object.fromEntries(['run', 'deliverable'].flatMap(k => Object.entries(fold(readEvents(recordsFile(state, k))).items)));
  for (const q of queue) {
    for (const holder of H[q.id]?.holders || []) edges.push({ run: q.id, lane: q.lane, holder });
    if (q.after.length) evalAll(q.after, ev()).conds.forEach((c, i) => { const holder = !c.met && ['run', 'dlv'].includes(q.after[i].kind) ? recs[q.after[i].id]?.data?.lane : null; if (holder) edges.push({ run: q.id, lane: q.lane, holder, hand: true }); });
  }
  if (!edges.length) return out;
  const cases = casesOf(state), { live, kept } = ringReleases(cases), r = ringsOf(edges, queue.map(q => q.id), new Set([...kept, ...Object.entries(live).flatMap(([run, l]) => Object.keys(l).map(x => `${run}>${x}`))]));
  for (const x of r.ruling) out.ruling.set(x.run, ringWhy(x.cycle));
  for (const x of r.release) {
    const why = ringWhy(x.cycle, x.run), cols = (H[x.run]?.cols || []).filter(c => x.holders.includes(cases[c]?.data?.a?.lane));
    for (const col of cols) { (out.rings[x.run] ??= {})[cases[col].data.a.lane] = col; if (write) caseAction(state, col, 'ring', { args: { run: x.run, lane: cases[col].data.a.lane, cycle: x.cycle }, why }); }
    if (cols.length) out.release.push(x);
  }
  return out;
}
function walkQueue(state, { now = Date.now(), act = null, resources = sampleResources, authProbe = probeAuth, fair = true, io = fs } = {}) {
  const rows = [], blocked = new Map(), pending = [];   // blocked: cap -> the older row that found it full; pending: dry-run starts
  let E = null, R, L, CL, CC, W = null, mine = Infinity, last = null;
  const res = () => (R ??= resources());   // lazy: sampled only when a gated run would otherwise start, once per walk
  const me = path.basename(path.resolve(state));
  const shareGate = (spec, q, staleMs) => {   // null = this row may take a Claude slot
    mine = Math.min(mine, Math.max(Date.parse(q.queued) || 0, (last ??= lastStart(runsOf(state)))));
    return slotVerdict({ budget: spec.budget, project: me, live: claudeLive(state, staleMs, pending, me, spec.budget), waiting: fair ? (W ??= slotWaiters(state, { now, resources: res, authProbe })) : {}, mine });
  };
  const prs = fixFacts(state), queue = queueOf(runsOf(state), {}, prs);   // pr-fix-first and work-order W6: the red PRs and main, read once per walk
  // MERGE-FIRST: the landing runs that hold the merge reserve - queued, and not waiting on a condition or a clock (those may wait for hours);
  // merge-slot: the other projects' waiting ones count too (the cap is machine-wide), read once per walk when a lane row needs them
  const landing = new Set(waitingLanding(state, queue, now, () => (E ??= makeEval(state))).map(q => q.id)), landRows = new Set(queue.filter(q => isLandingStage(q.stage)).map(q => q.id));
  const ring = ringCheck(state, queue, () => (E ??= makeEval(state)), { write: !!act });   // work-order W2: a ring is broken before the rows are judged
  let OW = null;
  const othersLanding = () => (OW ??= projectStates(state).filter(s => s !== path.resolve(state)).reduce((n, s) => { try { return n + waitingLanding(s, queueOf(runsOf(s)), now).length; } catch { return n; } }, 0));
  for (const q of queue) {
    const row = { id: q.id, lane: q.lane, stage: q.stage, executor: q.executor, priority: q.priority, position: q.position, ready: false, terms: [], ...(q.main_fix ? { main_fix: q.main_fix } : {}) };
    rows.push(row);
    const gone = why => { row.withdraw = why; row.terms.push(`withdraw: ${why}`); act?.withdraw(q.id, why); };
    if (q.after.length) {   // NORN-WATCH S4: an unmet trigger waits without blocking FIFO (like not_before)
      const a = evalAll(q.after, (E ??= makeEval(state)));
      // META-AUTONOMY R1 cause 4: never a silent withdraw - a condition that can no longer be met (after the run family's fills /
      // resumes / re-queues / same lane + stage successors, after.mjs) HOLDS the run as "needs a ruling" for the check-in to repair
      const rw = ring.ruling.get(q.id);   // work-order W2: a ring of hand-written conditions waits for a person, like a condition that cannot be met
      if (a.gone.length || rw) { const why = a.gone.length ? `after: ${a.gone.join('; ')}` : rw; row.hold = why; row.terms.push(`needs a ruling: ${why}`); act?.hold?.(q.id, why); continue; }
      act?.hold?.(q.id, null);
      for (const c of a.conds) if (!c.met) row.terms.push(`after ${c.cond} unmet`);
    }
    if (q.not_before && Date.parse(q.not_before) > now) row.terms.push(`not_before ${q.not_before}`);
    // Q-b-216 (a): only a missing spec withdraws; one that will not read now (a Windows sharing lock, a half-written file) waits for a later fill
    let spec;
    try { spec = JSON.parse(io.readFileSync(queueSpecPath(state, q.id), 'utf8')); } catch (e) { if (e.code === 'ENOENT') gone('queue spec missing'); else row.terms.push(`queue spec unreadable: ${e.code || e.message}`); continue; }
    try {
      spec = withFloor(atFill({ ...spec, budget: liveBudget(spec) }));
      spec = limitFallback(spec, { now, limits: (L ??= openLimits(state, { now })) });
      launchable(spec);
      if (infoOf(spec).harness === 'cli') buildCommand(spec);   // a mode or a required argument may have disappeared
    } catch (e) { row.terms.push(e.message); continue; }
    row.executor = spec.executor; row.model = spec.model; row.effort = spec.effort;
    { const lw = leaderRefusal({ ...spec, now }); if (lw) { if (leaderGone(lw)) { gone(lw); continue; } row.terms.push(lw); } }   // merge-slot: never shown as held by a cap / the CPU
    const paused = readPause(spec.paused);   // RM-37: Hold the queue / Pause everything hold every queued run; Pause check-ins none
    if (holdsStarts(paused)) row.terms.push(pauseTerm(paused));
    const info = infoOf(spec), caps = info?.caps || [], staleMs = spec.staleMs ?? STALE_MS;
    row.caps = caps;
    row.account = onAccount(info);   // GAP-1 (holds.mjs): "every queued Claude run held" counts the rows the usage guard applies to
    const usage = accountRefusal(spec, now);
    if (usage) row.terms.push(`usage: ${usage}`);
    const lim = limitRefusal(state, spec, { limits: (L ??= openLimits(state, { now })) });   // META-LIMIT-GATE: waits for the reset, holds no cap
    if (lim) row.terms.push(lim);
    const land = isLandingStage(q.stage), bc = caps.filter(k => blocked.has(k) && (!land || landRows.has(blocked.get(k))));   // merge-slot: lane rows never block a merge
    if (bc.length) row.terms.push(`cap ${bc.join(', ')}: kept for ${[...new Set(bc.map(k => blocked.get(k)))].join(', ')} (fill order per cap)`);
    for (const h of heldTrees(spec, staleMs)) row.terms.push(heldWords(h));   // META-MERGELOCK: a rebase MERGE waits for its lane worktree too
    { const sf = slotsFull(spec, staleMs); if (sf) row.terms.push(sf); }   // GAP-6: a MERGE waits for a merge slot
    const mr = mergeStageRefusal(spec, staleMs);   // META-GTP-MERGEQ piece 0: a rebase MERGE waits for its lane worktree
    if (mr) row.terms.push(mr);
    { const dw = dwarfWait(spec, staleMs); if (dw) row.terms.push(dw); }   // DWARVES 1.3: a busy pinned dwarf; holds no cap
    { const ct = claimTerm(spec, (CL ??= new Map())); if (ct) { row.terms.push(ct.term); act?.claimHeld?.(q.id, ct); } }   // queue-stall: the claim door's no-network pre-check; holds no cap
    // lane-collide S1b: the collision door's judgement, re-done every pass (level-triggered); a held row names its holder or after (auto)
    { const ct = collideTerm(spec, q, (CC ??= {}), now, queue.map(x => x.id), act ? {} : ring.rings); if (ct?.held) { row.terms.push(...ct.held.map(holdTerm)); act?.collideHeld?.(q.id, ct.j); } else if (ct) act?.collideHeld?.(q.id, null); }
    if (row.terms.length) continue;   // the terms above wait without holding a cap for younger runs
    const reserve = land || isPrFix(q, prs) || q.main_fix ? 0 : Math.max(0, Number({ ...FILL_DEFAULTS, ...(spec.policy?.fill || {}) }.merge_reserve) || 0);   // pr-fix-first, W6: a red PR's or main's fix may take a kept slot
    const full = capFull(spec, staleMs, pending, { reserve, waiting: reserve ? landing.size + othersLanding() : 0 });
    if (full) { row.terms.push(`cap: ${full}`); if (!full.includes('fill.merge_reserve')) for (const k of caps) blocked.set(k, q.id); continue; }   // a reserve refusal holds no cap
    const slot = inMergeSlot(spec, staleMs, pending);   // merge-slot: a merge in the merge slot passes the shares and the CPU gate
    { const sv = !slot && caps.includes('max_claude_workers') && spec.kind !== 'checkin' ? shareGate(spec, q, staleMs) : null; if (sv) { row.terms.push(sv); for (const k of caps) blocked.set(k, q.id); continue; } }
    const rr = resourceGate(spec, res, slot);   // piece 5: machine pressure is global, so it holds no cap for later rows
    if (rr) { row.terms.push(rr); continue; }
    // META-AUTH: last - only a launch that would go now probes / takes the canary (a held row must not spend the one launch)
    { const a = authGate(spec, { now, probe: authProbe, dry: !act }); if (a) { row.terms.push(a); continue; } }
    row.ready = true; if (slot) row.merge_slot = true;
    if (!act) { pending.push(startFields(spec, info)); landing.delete(q.id); continue; }
    let next;
    try { next = act.start(q, spec); }
    catch (e) {
      row.ready = false;
      if (e instanceof RunRefused) { row.terms.push(`refused: ${e.message}`); act.skipped?.(q.id, `refused: ${e.message}`); if (e.code === 4) for (const k of caps) blocked.set(k, q.id); continue; }
      gone(`error: ${e.message}`); continue;
    }
    act.started(q, next);
    landing.delete(q.id);
  }
  // work-order W2: holds written in this pass that close a ring are broken by the next pass at once (the filler's refill), not the next event
  if (act && ringCheck(state, queue, () => (E ??= makeEval(state))).release.length) act.again?.();
  return rows;
}

// ---------- usage-limit exits (META-GT12): the patterns are executor data (executors.LIMIT_PATTERNS / project.json limit) ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** { reset: ISO | null, line } when `text` (a log tail) carries a usage-limit signature of `pats`, else null. */
export function classifyLimit(text, pats, now = new Date()) {
  if (!text || !pats?.match?.length) return null;
  text = String(text);
  const hit = pats.match.map(p => text.match(new RegExp(p, 'i'))).find(Boolean);
  if (!hit) return null;
  let reset = null;
  for (const p of pats.reset || []) {
    const g = text.match(new RegExp(p, 'i'))?.groups;
    if (g?.epoch) { reset = new Date(Number(g.epoch) * 1000).toISOString(); break; }
    const c = g?.clock?.match(/(\d{1,2})(?::(\d\d))?\s*([ap])m/i);
    if (c) {   // a clock time is the machine's local time: the next one from now
      const t = new Date(now);
      const mon = g.mon && MONTHS.indexOf(g.mon.slice(0, 3).toLowerCase());
      // META-LIMIT-GATE: a date when given (RUN-562 "Nov 15th, 2026 5:01 PM" is not tonight); no year = the next such date
      if (mon >= 0 && g.day) t.setFullYear(g.year ? Number(g.year) : t.getFullYear(), mon, Number(g.day));
      t.setHours((Number(c[1]) % 12) + (c[3].toLowerCase() === 'p' ? 12 : 0), Number(c[2] || 0), 0, 0);
      if (t <= now && !(mon >= 0 && g.day)) t.setDate(t.getDate() + 1);
      else if (t <= now && !g.year && now - t > 86400000) t.setFullYear(t.getFullYear() + 1);
      reset = t.toISOString(); break;
    }
  }
  const line = matchExcerpt(text, hit);   // META-AUTH-VENDOR: the matched text, not the line start
  return { reset, line, model: limitModelOf(line) };   // model-limits S1: "your Fable limit" closes Fable only (limitgate.mjs)
}

// ---------- stop ----------
// write: a queue spec (its dir made); holds: collide-holds.json through fn (dash-speed S7: the re-queue's effects)
const SYNC_IO = { record: (s, ev, o) => record(s, ev, o), kill: killTree, unlink: f => { try { fs.unlinkSync(f); } catch { /* already gone: the stop goes on to the lock */ } }, release: releaseLock,
  write: (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }, holds: writeHolds };
const ASYNC_IO = { record: (s, ev, o) => recordAsync(s, ev, o), kill: killTreeAsync, unlink: async f => { try { await fs.promises.unlink(f); } catch { /* already gone: the stop goes on to the lock */ } }, release: releaseLockAsync,
  write: async (f, text) => { await fs.promises.mkdir(path.dirname(f), { recursive: true }); await fs.promises.writeFile(f, text); }, holds: writeHoldsAsync };

// lane-state S4b (RM-a-134, the owner reading the runs list: "stopped ... doesnt tell us what the intent is with the lane - a permanent
// stop or a temporary pause waiting on something?"): whoever stops a run says what is meant by it, on the event that stops it - a
// kill, a withdraw, a pause, Norn's own `lost` - as data.intent, beside the free why. One of five kinds, each with its one object:
//   superseded { run }                    other work replaces it
//   paused { run | q | pr | at | hand }   until that run ends, that question is answered, that PR merges, that time, or resumed by hand
//   blocked { run | q | lane }            on that run, that question, that lane
//   withdrawn                             for good
//   discarded { ruling }                  by that decision or directive
// Norn records the intent and says it (lanestate.mjs); it does not act on the condition: nothing resumes by itself when it clears.
// A death the sweep finds (a `lost` with a cause) is nobody's stop and has none; nor has a record older than this stage.
export const STOP_INTENTS = { superseded: ['run'], paused: ['run', 'q', 'pr', 'at', 'hand'], blocked: ['run', 'q', 'lane'], withdrawn: [], discarded: ['ruling'] };
export const INTENT_USAGE = 'superseded-by RUN-n | paused-until <RUN-n | Q-n | PR #n | an ISO time | hand> | blocked-on <RUN-n | Q-n | lane NAME> | withdrawn | discarded-by <DEC-n | DIR-n>';
const isId = (p, v) => typeof v === 'string' && new RegExp(`^${NID(p)}$`).test(v), ISO_TIME = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;
const INTENT_OBJECT = { run: v => isId('RUN', v), q: v => isId('Q', v), ruling: v => isId('(?:DEC|DIR)', v), pr: v => Number.isInteger(v) && v > 0,
  at: v => typeof v === 'string' && ISO_TIME.test(v) && !Number.isNaN(Date.parse(v)), hand: v => v === true, lane: v => typeof v === 'string' && /^[\w./-]+$/.test(v) };
const NO_INTENT = `a stop says what is meant by it - one of: ${INTENT_USAGE}`;
/** an intent as a writer hands it in -> the same, checked: one of the five kinds with exactly the one object its kind takes */
export function stopIntent(i) {
  const takes = STOP_INTENTS[i?.kind], keys = Object.keys(i ?? {}).filter(k => k !== 'kind');
  if (!takes) throw new RunError(NO_INTENT);
  if (keys.length !== Math.min(takes.length, 1) || !keys.every(k => takes.includes(k) && INTENT_OBJECT[k](i[k]))) throw new RunError(`${i.kind} ${takes.length ? `names one of ${takes.join(' | ')}` : 'names nothing'}, not ${JSON.stringify(i)} - ${NO_INTENT}`);
  return i;
}
/** the intent as typed (norn stop --intent, the dashboard's Stop, norn_stop: INTENT_USAGE) -> { kind, <its object> }, checked */
export function parseIntent(text) {
  const m = /^(superseded-by|paused-until|blocked-on|withdrawn|discarded-by)(?:\s+(\S.*))?$/.exec(String(text ?? '').trim()), v = m?.[2]?.trim(), kind = m?.[1].split('-')[0];
  if (!m) throw new RunError(NO_INTENT);
  const pr = /^(?:PR\s*)?#(\d+)$/i.exec(v ?? ''), lane = /^lane\s+(\S+)$/.exec(v ?? '');
  // an object no rule knows is kept under `what`, so that the check names it in its refusal
  const obj = v === undefined ? {} : kind === 'discarded' ? { ruling: v } : pr ? { pr: Number(pr[1]) } : lane ? { lane: lane[1] } : v === 'hand' ? { hand: true } : isId('RUN', v) ? { run: v } : isId('Q', v) ? { q: v }
    : INTENT_OBJECT.at(v) ? { at: new Date(Date.parse(v)).toISOString() } : { what: v };
  return stopIntent({ kind, ...obj });
}
const dayTime = t => `${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} ${new Date(t).toISOString().slice(11, 16)}Z`;
/** what a paused intent waits for, as what follows "until"; tag: what the reader knows of its object (" (audit)", ' "which layout?"') */
export const untilWords = (i, tag = '') => (i.hand ? 'resumed by hand' : i.at ? dayTime(i.at) : i.pr != null ? `PR #${i.pr} merges` : i.q ? `${i.q}${tag} is answered` : `${i.run}${tag} ends`);
/** an intent in words: "paused until RUN-7 (audit) ends", "blocked on lane y", "superseded by RUN-9", "withdrawn for good", "discarded by DEC-12" */
export const intentWords = (i, tag = '') => (i.kind === 'paused' ? `paused until ${untilWords(i, tag)}` : i.kind === 'blocked' ? `blocked on ${i.lane ? `lane ${i.lane}` : `${i.run ?? i.q}${tag}`}`
  : i.kind === 'superseded' ? `superseded by ${i.run}${tag}` : i.kind === 'discarded' ? `discarded by ${i.ruling}` : 'withdrawn for good');

// Record the kill first (a supervisor still alive then fails its `end` and stops), then kill the tree, then free lock + heartbeat.
export const stopRun = a => runSteps(stopSteps(a), SYNC_IO);
/** stopRun for the dash server: the same steps, each write / kill awaited (META-DASH-ASYNC R1) */
export const stopRunAsync = a => runStepsAsync(stopSteps(a), ASYNC_IO);
function* stopSteps({ state, locksDir, run, by, intent, why }) {
  stopIntent(intent);
  const cur = runsOf(state).find(x => x.id === run);
  // META-AUTONOMY R1: the check-in withdraws a QUEUED run (with its ruling as --why); a kill stays owner / controller
  if (by === 'checkin' && cur && cur.state !== 'queued') throw new RunRefused(`${run} is ${cur.state}: a check-in withdraws only a QUEUED run - a kill stays owner / controller`, 3);
  if (by === 'checkin' && !why) throw new RunError('a check-in withdraw needs --why (its ruling, e.g. DEC-n)');
  // OVERVIEW-TRUTH (6a): a withdraw always carries a why - with no free text beside the intent, the intent in words is the reason
  if (cur?.state === 'queued') return yield ['record', state, { kind: 'run', ev: 'withdraw', id: run, by, data: { intent, why: why || intentWords(intent) } }];
  const hb = readJson(hbPath(state, run)) || {};
  const ev = yield ['record', state, { kind: 'run', ev: 'kill', id: run, by, data: drop({ intent, why, pid: hb.pid, supervisor_pid: hb.supervisor_pid }) }];
  const rc = { state, killer: `norn stop by ${by} (pid ${process.pid})`, reason: `stop ${run}${why ? `: ${why}` : ''}` };
  yield ['kill', hb.supervisor_pid, rc];
  yield ['kill', hb.pid, rc];
  yield ['unlink', hbPath(state, run)];
  const it = runsOf(state).find(x => x.id === run);
  // META-MERGELOCK: every lock the run took (its spec's lockFiles: a MERGE holds a merge slot too), else its worktree's
  const files = readJson(path.join(state, 'runs', run + '.spec.json'))?.lockFiles;
  if (files?.length) for (const lf of files) yield ['release', lf, run];
  else if (it?.data.worktree && locksDir) yield ['release', lockPath(locksDir, it.data.worktree), run];
  yield* orphanSteps(state);
  return ev;
}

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
  const nb = notBefore === undefined ? cur.data.not_before : notBefore === null ? undefined : new Date(Date.parse(notBefore)).toISOString();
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

// a running helper whose parent no longer runs is recorded lost and killed: only the pids its own heartbeat registered, each receipted
export const stopOrphans = (state, o) => runSteps(orphanSteps(state, o), SYNC_IO);
function* orphanSteps(state, { by = 'launcher' } = {}) {
  const runs = runsOf(state), byId = Object.fromEntries(runs.map(r => [r.id, r])), stopped = [];
  for (const it of runs) {
    if (it.state !== 'running' || it.data.role !== 'helper' || !it.data.parent) continue;
    if (it.data.via === 'ask') continue;   // norn ask: a helper of an ENDED run by design
    const p = byId[it.data.parent];
    if (p?.state === 'running') continue;
    const hb = readJson(hbPath(state, it.id)) || {}, why = `parent ${it.data.parent} ${p?.state ?? 'missing'}`;
    try { yield ['record', state, { kind: 'run', ev: 'lost', id: it.id, by, data: { intent: { kind: 'withdrawn' }, why } }]; }   // S4b: a helper ends with its parent, for good
    catch (e) { if (!raced(e)) throw e; continue; }
    const rc = { state, killer: `stopOrphans by ${by} (pid ${process.pid}${process.env.META_RUN_ID ? `, ${process.env.META_RUN_ID}` : ''})`, reason: `orphaned helper ${it.id}: ${why}` };
    yield ['kill', hb.supervisor_pid, rc];
    yield ['kill', hb.pid, rc];
    yield ['unlink', hbPath(state, it.id)];
    stopped.push(it.id);
  }
  return stopped;
}
