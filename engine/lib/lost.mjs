// Lost-run transitions and end recording for the launcher, supervisor, tick, status, ask and delegate. Relaunch uses the same eligibility test.
import fs from 'node:fs';
import path from 'node:path';
import { record } from './records.mjs';
import { runsOf, tryRecord, drop } from './runrecords.mjs';
import { STALE_MS, hbPath, bootMs, pidGone, hbLate } from './heartbeat.mjs';
import { readJson, bootPath, runLog, bootEvidence, endEvidence } from './runfacts.mjs';
import { sampleResources, loadPath } from './cpu.mjs';
import { DEAD_CAUSES, relaunchable } from './handoffs.mjs';

// ---------- lost sweep ----------
export const hbAge = (state, it, now) => {
  const f = hbPath(state, it.id);
  const t = fs.existsSync(f) ? fs.statSync(f).mtimeMs : Date.parse(it.created);
  return { age: now - t, has: fs.existsSync(f) };
};
const BOOT_SLACK_MS = 60e3;   // record ts are whole seconds and uptime drifts: a run within a minute of the boot is judged by its heartbeat
const UNBORN_MS = 30e3;       // the launcher writes the supervisor's pid into the first beat as soon as it spawned it
// a run's end drops its boot file when it is empty (a pile of empty files says nothing); one with text is evidence and stays
function dropEmptyBoot(state, it) {
  const log = runLog(state, it);
  if (!log) return;
  try { if (fs.statSync(bootPath(log)).size === 0) fs.unlinkSync(bootPath(log)); } catch { /* none, or still held */ }
}
// the run's heartbeat was written after its lost record (whose ts is whole seconds: a beat in a later second)
const beatSinceLost = (state, it) => (fs.statSync(hbPath(state, it.id), { throwIfNoEntry: false })?.mtimeMs ?? 0) >= Date.parse(it.history.findLast(h => h.ev === 'lost')?.ts) + 1000;
// the end a sweep records from a finished run's evidence (and its heartbeat hb goes, whose cost estimate stands in for the CLI's figure) -> true when recorded
function endFromEvidence(state, it, ev, hb) {
  if (!tryRecord(state, { kind: 'run', ev: 'end', id: it.id, by: 'launcher', data: { ...drop({ cost_est_usd: hb?.cost_est_usd }), ...ev.data, swept: `end not recorded by its supervisor: recorded by the sweep from ${ev.from}` } })) return false;
  try { fs.unlinkSync(hbPath(state, it.id)); } catch { /* none */ /* The end is recorded; a missing or held beat cannot undo it. */ }
  dropEmptyBoot(state, it);
  return true;
}
// the supervisor's end record: end is taken from running and lost (a stall swept lost still ends); a killed / ended run refuses it
export const recordEnd = (state, run, data) => { const ev = record(state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data }); dropEmptyBoot(state, { id: run }); return ev; };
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
    if (it.state === 'lost' && it.lost?.cause === 'stale') {
      const { age, has } = hbAge(state, it, t), hb = has ? readJson(hbPath(state, it.id)) : null;
      const lostAt = Date.parse(it.history.findLast(h => h.ev === 'lost')?.ts);
      if (has && age <= staleMs && t - age > lostAt && hb && !gone(hb.supervisor_pid)) {
        tryRecord(state, { kind: 'run', ev: 'alive', id: it.id, by, data: { why: `heartbeat ${Math.round(age / 1000)} s old again (lost for a stale heartbeat at ${new Date(lostAt).toISOString().slice(11, 19)}Z); supervisor pid ${hb.supervisor_pid} alive` } });
      }
      continue;
    }
    if (it.state !== 'running') continue;
    const { age, has } = hbAge(state, it, t);
    const hb = has ? readJson(hbPath(state, it.id)) : null;
    let cause, why;
    const ln = it.data.launcher, lg = Number.isInteger(ln?.pid) ? gone(ln.pid) : undefined;   // outside-kills S1: gone by this sweep (a live pid may be a reuse)
    // the first beat, written by the launcher, still names no supervisor: none was spawned (RUN-1542 of one project: its launcher was cut off 4 s after the
    // start record, and "stale" - maybe a stall - kept it from its relaunch)
    const unborn = hb?.supervisor_pid === null && hb.pid == null;
    if (Date.parse(it.created) < bt - BOOT_SLACK_MS) { cause = 'boot'; why = `machine rebooted at ${new Date(bt).toISOString().slice(0, 19)}Z after the run started`; }
    else if (hb && gone(hb.supervisor_pid)) { cause = 'gone'; why = `supervisor pid ${hb.supervisor_pid} gone without an end record`; }
    else if (unborn && (age > staleMs || (lg && age > UNBORN_MS))) { cause = 'no-start'; why = `no supervisor ${Math.round(age / 1000)} s after its start record: the run never started`; }
    else if (age <= staleMs || (has && hbLate(state, it, { now: t, staleMs, gone, age, cpu: sample }))) continue;   // late, not lost (hbLate: output advanced, or a busy CPU)
    // a stall (not a death) also goes stale - the supervisor may live on; the record names the cause
    else if (has) { cause = 'stale'; why = `heartbeat ${Math.round(age / 1000)} s old`; }
    else { cause = 'no-start'; why = `no heartbeat for ${Math.round(age / 1000)} s: the run never started`; }
    // a finished run is ended, never lost. RM-a-121 (RUN-b-1471): a stale beat whose run's result.json (or end data) holds its outcome is
    // ended from it too - a supervisor frozen in its end steps is no death; its own end is refused then and its post-end steps still run
    const ev = endEvidence(state, it.id, { exitLine: DEAD_CAUSES.includes(cause) });
    if (ev && endFromEvidence(state, it, ev, hb)) continue;
    const said = DEAD_CAUSES.includes(cause) ? bootEvidence(state, it) : null;
    why += said?.text ?? '';   // supervisor-trace S1: what node said on the way down
    // RM-a-90: a supervisor gone with no word from node was killed from outside (a tree kill of a reused parent pid): external, as an exit 143
    const external = cause === 'gone' && !said?.output;
    if (lg) why += `; its launcher pid ${ln.pid} (${ln.verb ?? '?'}) gone too`;
    if (tryRecord(state, { kind: 'run', ev: 'lost', id: it.id, by, data: drop({ why, cause, ...(cause === 'boot' ? { boot: new Date(bt).toISOString() } : {}), ...(external ? { external_term: true } : {}), supervisor_pid: hb?.supervisor_pid, supervisor_started: hb?.supervisor_started, cost_est_usd: hb?.cost_est_usd,
      launcher: ln ? { ...ln, gone: lg } : undefined, died_with_launcher: external && lg ? true : undefined }) })) lost.push(it.id);
  }
  return lost;
}
// lost only says the beat stopped: once its supervisor and executor pids are gone and relaunchLost had its say, the sweep writes the
// one end (crash, the lost why; Norn's own stop: stopped) and drops its heartbeat -> [ids ended]
export function endLost(state, { now = Date.now(), gone = pidGone } = {}) {
  const out = [];
  for (const it of runsOf(state)) {
    if (it.state !== 'lost' || relaunchable(it, now)) continue;
    if (beatSinceLost(state, it)) continue;   // it beat after the lost record - never ended (a live stall is revived above)
    const hb = readJson(hbPath(state, it.id)), pids = [hb?.supervisor_pid, hb?.pid, it.lost?.supervisor_pid].filter(p => Number.isInteger(p) && p > 0);
    if (!pids.every(gone)) continue;
    // RM-a-121 (RUN-b-1438, DEC-b-233): a `lost` the launcher wrote with no cause is Norn's own stop (tick.mjs stopForClaim, stopOrphans:
    // the record, then the kill) - it ends stopped with that why, and the kill's exit line is no crash. The sweep's own lost has a cause
    const ln = it.history.findLast(h => h.ev === 'lost'), nornStop = ln?.by === 'launcher' && !ln.data?.cause;
    const ev = endEvidence(state, it.id);   // the end its supervisor could not record, else a crash
    if (ev && !(nornStop && ev.data.outcome === 'crash')) { if (endFromEvidence(state, it, ev, hb)) out.push(it.id); continue; }
    const why = nornStop ? `stopped by Norn: ${it.lost.why}` : `lost: ${it.lost?.why ?? 'no heartbeat'}; supervisor and executor gone, no end record`;
    if (!tryRecord(state, { kind: 'run', ev: 'end', id: it.id, by: 'launcher', data: { exit: null, ...drop({ outcome: nornStop ? 'stopped' : 'crash', outcome_source: 'sweep', why, cause: it.lost?.cause, external_term: it.lost?.external_term,
      launcher: it.lost?.launcher, died_with_launcher: it.lost?.died_with_launcher }) } })) continue;
    try { fs.unlinkSync(hbPath(state, it.id)); } catch { /* none */ /* The end is recorded; a missing or held beat cannot undo it. */ }
    dropEmptyBoot(state, it);
    out.push(it.id);
  }
  return out;
}
