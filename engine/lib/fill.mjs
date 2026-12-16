// Queue fills for the CLI, tick, beat, supervisor and pause actions. Owns the lock and refill flag, starts and records the
// runs the launcher's walk admits, and logs refused starts.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fwd } from './config.mjs';
import { STALE_MS } from './heartbeat.mjs';
import { RunError } from './runerrors.mjs';
import { sleepMs } from './views.mjs';
import { sampleResources } from './cpu.mjs';
import { probeAuth } from './authguard.mjs';
import { projectStates } from './runfacts.mjs';
import { noteFillWhy } from './mqwhy.mjs';
import { isLandingStage } from './usageguard.mjs';
import { record } from './records.mjs';
import { runsOf, tryRecord } from './runrecords.mjs';
import { readSync } from './claims.mjs';
import { walkQueue, startResolved, writeQueueView, ClaimHeld, noteClaimHold, noteCollideHeld, noteCollideFree } from './runs.mjs';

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
      try { const { ready } = writeQueueView(state, {}, { now: at, resources: res, role: 'fill' }); noteFillWhy(state, ready, isLandingStage, { now: at }); } catch { /* a view never fails a fill (NORN-WATCH S4) */ }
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
