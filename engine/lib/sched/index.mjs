// Scheduler adapters, one per OS scheduler so the tick runs the same everywhere: each turns { name, interval_min, node, meta, home, user? } into a plan
// { files [{path, content, encoding?}], install [argv], remove [argv] } and runs it through an injectable io { run, write, rm }
// (tests / WSL proofs inject; the default io touches the real machine). `rm <file>` steps go to io.rm, not a process.
import { realIo, TICK_NAME, schedName, liveName, schedState, normDir, beatName } from './common.mjs';
import { MACHINE_DEFAULTS } from '../policy.mjs';
import win from './win.mjs';
import systemd from './systemd.mjs';
import cron from './cron.mjs';
import launchd from './launchd.mjs';

export { realIo, TICK_NAME, schedName, liveName, schedState, normDir, beatName };
export const ADAPTERS = { 'windows-task': win, systemd, cron, launchd };
export function adapterFor(kind) {
  const a = ADAPTERS[kind];
  if (!a) throw new Error(`no scheduler adapter for ${JSON.stringify(kind)} (${Object.keys(ADAPTERS).join(' | ')}): set machine.json scheduler.kind to one of them, or run "norn tick --reason schedule" every <interval_min> min from your own scheduler`);
  return a;
}
// work-order W4: the scheduled jobs of this install - the tick every scheduler.interval_min, the beat every machine budget beat_min (the
// ONE value of its cadence, owner question 2; 0 = no beat: `norn sched install` then removes its task). base: { node, meta, home, user? }
export function schedJobs(machine, base, budget = {}) {
  const sc = machine.scheduler;
  return [{ ...base, job: 'tick', name: liveName(sc.name, base.meta), interval_min: sc.interval_min },
    { ...base, job: 'beat', name: beatName(base.meta), interval_min: budget.beat_min ?? MACHINE_DEFAULTS.beat_min }];
}
// `norn sched install | remove`: the task of THIS name -> the lines to print; an install of a job at 0 min removes its task
export function schedApply(op, a, o, kind, io = realIo) {
  const lines = [];
  if (op === 'install' && !o.interval_min) lines.push(...(schedState(a, o, io).installed ? (a.remove(o, io), [`scheduler ${kind} '${o.name}' removed (every 0 min: off)`]) : [`scheduler ${kind} '${o.name}': off (every 0 min)`]));
  else if (op === 'install') { a.install(o, io); lines.push(`scheduler ${kind} '${o.name}' installed (every ${o.interval_min} min)`); }
  else if (schedState(a, o, io).installed) { a.remove(o, io); lines.push(`scheduler ${kind} '${o.name}' removed`); }
  else lines.push(`scheduler ${kind} '${o.name}': not installed`);
  return lines;
}
// work-order W4, `norn doctor`: the beat beside an installed tick - its task there (ok), missing (warn: a merge waits for the next tick), or off
// by beat_min 0 (note). No tick task installed: nothing (no scheduler is a setup choice). Asks the OS (io), never a recorded flag.
export function beatSchedLines({ machine, meta, budget = {}, io = realIo }) {
  let a; try { a = adapterFor(machine.scheduler.kind); } catch { return []; }   // an unknown scheduler kind: no task to ask about (norn sched says why: adapterFor's error)
  const [tick, beat] = schedJobs(machine, { node: machine.node, meta: normDir(meta), home: machine.home }, budget), own = o => { const st = schedState(a, o, io); return st.installed && !st.foreign; };
  if (!own(tick)) return [];
  if (!beat.interval_min) return ['note scheduler: no beat (beat_min 0): a merge waits for the next tick'];
  return own(beat) ? [`ok scheduler: beat '${beat.name}' every ${beat.interval_min} min`] : [`warn scheduler: the beat task '${beat.name}' is not installed: a merge waits for the next tick - run: norn sched install`];
}
