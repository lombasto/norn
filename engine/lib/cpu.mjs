// CPU and free-memory sampling and CPU logs for the fill gate, lost sweep, dashboard and norn speed. The callers decide when to sample.
import fs from 'node:fs';
import os from 'node:os';
import { RunError } from './runerrors.mjs';
import path from 'node:path';
import { metaRoot } from './config.mjs';
import { readJson } from './runfacts.mjs';
import { newerHalf } from './jsonl.mjs';

// worker-speed: every real CPU sample Norn takes (the fill gate's, the lost sweep's, the dash's 15 s one) is kept in <norn>/local/cpu.jsonl, so `norn speed`
// can say how busy the machine was while a run ran - no sampler of its own. One machine, one file; past CPU_LOG_MAX bytes it keeps its
// newer half. A failed write never fails the caller.
const CPU_LOG_MAX = 1 << 20;
export const cpuLogFile = (meta = metaRoot()) => path.join(meta, 'local', 'cpu.jsonl');
const cpuLine = (pct, src, now) => JSON.stringify({ ts: new Date(now).toISOString(), cpu: Math.round(pct * 10) / 10, src }) + '\n';
export function noteCpu(pct, src, { file = cpuLogFile(), now = Date.now() } = {}) {
  if (!Number.isFinite(pct)) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, cpuLine(pct, src, now));
    if (fs.statSync(file).size > CPU_LOG_MAX) fs.writeFileSync(file, newerHalf(fs.readFileSync(file, 'utf8')));
  } catch { /* a sample log never fails a fill */ }
}
/** noteCpu on fs.promises: the dashboard's sampler (dash-speed S6: its sync append and trim blocked every request queued behind them) */
export async function noteCpuA(pct, src, { file = cpuLogFile(), now = Date.now() } = {}) {
  if (!Number.isFinite(pct)) return;
  try {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.appendFile(file, cpuLine(pct, src, now));
    if ((await fs.promises.stat(file)).size > CPU_LOG_MAX) await fs.promises.writeFile(file, newerHalf(await fs.promises.readFile(file, 'utf8')));
  } catch { /* a sample log never fails a page */ }
}
/** the samples in [from, to] (ms): [{ t, cpu, src }] */
export function readCpu({ file = cpuLogFile(), from = -Infinity, to = Infinity } = {}) {
  let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { return []; /* unreadable log: no samples */ }
  return text.split('\n').flatMap(l => { try { const j = JSON.parse(l), t = Date.parse(j.ts); return t >= from && t <= to && Number.isFinite(j.cpu) ? [{ t, cpu: j.cpu, src: j.src }] : []; } catch { return []; /* malformed line: skip this sample */ } });
}

/** the sweep's last CPU sample (hb/load.json); the dash primes it */
export const loadPath = state => path.join(state, 'hb', 'load.json');
/** the CPU % the last sweep sampled, when it is at most maxMs old, else null (the pages' "heartbeat late (N s, CPU x %)"); read: the dash's snapshot reader */
export const sweptCpu = (state, { now = Date.now(), maxMs = 5 * 60e3, read = readJson } = {}) => { const l = read(loadPath(state)); return l && now - Date.parse(l.ts) <= maxMs ? l.cpu_pct : null; };

/** this PC's CPU time since it started, over all cores: { idle, all } */
export const cpuTotals = () => os.cpus().reduce((s, c) => { const t = c.times; s.idle += t.idle; s.all += t.user + t.nice + t.sys + t.idle + t.irq; return s; }, { idle: 0, all: 0 });
/** how busy this PC was from cpuTotals() a to b, in % of all cores (0 when no time passed) */
export const busyPct = (a, b) => (b.all > a.all ? 100 * (1 - (b.idle - a.idle) / (b.all - a.all)) : 0);

/** { free_gb, cpu_pct } now: os.freemem() and the os.cpus() deltas over ms; env META_FILL_SAMPLE (that JSON) pins it (tests, a drill) */
export function sampleResources({ ms = 1000, src = 'fill' } = {}) {   // src: who sampled, for cpu.jsonl
  const pin = process.env.META_FILL_SAMPLE;
  if (pin) {
    let v = null;
    try { v = JSON.parse(pin); } catch { /* below */ /* Leave v null so the same check rejects malformed JSON and bad fields. */ }
    if (!(typeof v?.free_gb === 'number' && typeof v?.cpu_pct === 'number')) throw new RunError(`META_FILL_SAMPLE ${JSON.stringify(pin)}: want {"free_gb": n, "cpu_pct": n}`);
    return { free_gb: v.free_gb, cpu_pct: v.cpu_pct };
  }
  const a = cpuTotals();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const cpu = busyPct(a, cpuTotals());
  noteCpu(cpu, src);
  return { free_gb: os.freemem() / 2 ** 30, cpu_pct: cpu };
}
