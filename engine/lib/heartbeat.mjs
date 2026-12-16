// Heartbeat writes for the supervisor and its locks, and liveness evidence for the sweep and dashboard. No run transitions here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { threadId } from 'node:worker_threads';
import { readJson, runActivityMs } from './runfacts.mjs';

export const HB_MS = 30000;      // heartbeat period (D7)
export const STALE_MS = 120000;  // liveness threshold (D7)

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
export function beatWrite(file, body, { rename = fs.renameSync, write = fs.writeFileSync, touch = (f, t) => fs.utimesSync(f, t, t) } = {}) {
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

// META-CATCH S1 (a reboot left a run `running` for 3 h): the machine's boot time from the real clock (an injected `now` is a test's
// clock, never the OS's); a run started before it cannot have survived it, whatever pid the heartbeat names (pids restart at boot)
export const bootMs = () => Date.now() - os.uptime() * 1000;
// a pid that names no process: certain death (ESRCH). A live pid may be a reused one: the heartbeat age still decides then
export const pidGone = pid => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } };

// MAIL-22 (norn RUN-80: lost at a 210 s beat while 11 workers held the CPU at 97-100 %, beating again 8 min later): a late beat under
// a busy CPU is a stall, not a death. While the CPU is at LATE_CPU_PCT or more, a stale beat whose supervisor pid lives waits up to
// LATE_FACTOR x the threshold before the sweep calls it lost. The sweep keeps its sample in hb/load.json: the pages name it.
export const LATE_CPU_PCT = 90, LATE_FACTOR = 3;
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
