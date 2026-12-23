// Worker capacity: machine-wide live runs, Claude merge slots and the first full worker cap. The launcher checks direct starts
// and the queue walk here; the tick, merge queue, branch and status readers and dashboard use the same live runs or slot counts.
import path from 'node:path';
import { STALE_MS, hbPath, pidGone, hbLate } from './heartbeat.mjs';
import { hbAge } from './lost.mjs';
import { sweptCpu } from './cpu.mjs';
import { projectStates, readJson } from './runfacts.mjs';
import { runsOf } from './runrecords.mjs';
import { BUILTIN, capDefault, capsOfRun, infoOf } from './executors.mjs';
import { shareOf } from './share.mjs';
import { isLandingStage } from './usageguard.mjs';
import { reason } from './runerrors.mjs';
import { MACHINE_DEFAULTS } from './policy.mjs';

// built-in executor -> RUN kind + the machine budget caps that count it (exit 4); typed executors (o.provider = the entry) are data (executors.mjs)
const CAP_LABEL = { max_claude_workers: 'claude', max_codex: 'codex', max_sol: 'codex-sol', max_astra: 'codex-astra', max_agy: 'agy' };

/** a project's running, non-interactive runs with a fresh (or late: hbLate) heartbeat */
export const liveIn = (state, { staleMs = STALE_MS, now = Date.now() } = {}) => runsOf(state).filter(it => it.state === 'running' && it.data.kind !== 'interactive'
  && (hbAge(state, it, now).age <= staleMs || hbLate(state, it, { now, staleMs, cpu: sweptCpu(state, { now }) })));
/** the live runs of every sibling state dir with runs.jsonl, each with its state_dir (account-wide, D11). A log that does not read throws: no run starts on a count that misses some.
 *  skip (state dir, error): a page's count goes on without that other project and says so */
export const liveRuns = (state, { skip = null, ...o } = {}) => projectStates(state).flatMap(s => {
  try { return liveIn(s, o).map(it => ({ ...it, state_dir: s })); } catch (e) { if (!skip || s === path.resolve(state)) throw e; skip(s, e); return []; }
});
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

export const onClaudeCap = data => data.kind !== 'checkin' && capsOfRun(data).includes('max_claude_workers');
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
// the first full cap of run spec o as a reason, or null (room in every cap)
// reserve (MERGE-FIRST, policy.fill.merge_reserve): the normal slots of each cap a non-landing run must leave free while more landing runs
// wait (waiting, every project on this machine) than the free merge slots take
export function capFull(o, staleMs, extra = [], { reserve = 0, waiting = 0 } = {}) {   // extra: run data that would start first (the dry walk, META-GTP-DAG)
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
      if (used >= cap) return reason('cap', `${p.lane + p.land} claude workers running, budget ${k}=${cap}${!mw ? '' : landing ? ` + merge_workers=${mw} (${p.land} merging)` : p.land ? ` (+ ${p.land} merging, merge_workers=${mw})` : ''}`, { key: k, reserve: false });
      if (!landing && reserve > 0 && waiting > Math.max(0, mw - p.land) && used + reserve >= cap) return reason('cap', `${p.lane + p.land} claude workers running, budget ${k}=${cap}: ${reserve} slot(s) kept for the queued merges (fill.merge_reserve)`, { key: k, reserve: true });
      continue;
    }
    const n = live.filter(it => capsOfRun(it.data).includes(k)).length;
    if (n >= capOf(k)) return reason('cap', `${n} ${CAP_LABEL[k] ?? k.slice(4)} workers running, budget ${k}=${capOf(k)}`, { key: k, reserve: false });
    if (!landing && reserve > 0 && waiting > 0 && n + reserve >= capOf(k)) return reason('cap', `${n} ${CAP_LABEL[k] ?? k.slice(4)} workers running, budget ${k}=${capOf(k)}: ${reserve} slot(s) kept for the queued merges (fill.merge_reserve)`, { key: k, reserve: true });
  }
  return null;
}
