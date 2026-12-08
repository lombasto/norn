// worker-speed (owner 2026-11-19, DIR-28): how fast a worker run works, and how that changes with the number of workers running beside
// it and the machine's CPU - the data the owner picks the worker cap (2 vs 3) from. Read-only and derived:
//   the fold   onSpeed folds a Claude transcript (read by agents.mjs tail/tailA under its own cache key: the byte-offset cache, no second
//              reader) into its model requests (start = the CLI's `api-request` line the assistant lines name by requestRef, else the last
//              user line before it; end = the request's last assistant line; output tokens = its usage, counted once) and, through
//              progress.mjs onWork, its tool calls (tool_use -> tool_result, test commands told apart by testcmd.mjs isTest, the one classifier).
//              tool-wait S1 (RM-a-133): each finished call is also binned here (c.bins: agent / test / build / git / other) with the lock
//              waits its result text names (LOCK_SIGNS: cargo's build dir and package cache, the machine gate, git's index.lock, the
//              project's GPU lock) - the owner saw tools go 35 -> 59 % of wall from 2 to 4 workers and could not tell a lock from a build.
//   speedOf    one window of a fold: output tok/s of model time, the wall split model / waits / tests / build / git / agent / tools / idle,
//              tokens per wall hour.
//   load       workersDuring = the worker runs running at once (this one included) over a window, from the run records; cpuDuring = the
//              CPU samples runs.mjs keeps (<norn>/local/cpu.jsonl: the fill gate's and the dash's, no sampler of its own).
//   report     speedReport: one row per worker run that ended in the last N hours, then the hours grouped by workers running, and the
//              verdict: the lock that holds >= VERDICT_PCT % of wall at the most workers. `norn speed` keeps it as the speed reading STATUS shows;
//              tool-wait S2: the tick refreshes it once a day (tickSpeed, a detached `norn speed --hours 168`) and STATUS calls one past
//              READING_H.stale `stale` without its verdict, so a cap is never set on old evidence.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tail, tailA, endedAt } from './agents.mjs';
import { findTranscriptA } from './harness/claude.mjs';
import { runTranscript } from './standing.mjs';
import { workInit, onWork } from './progress.mjs';
import { isTest } from './testcmd.mjs';
import { median } from './plan.mjs';
import { fromUsage } from './cost.mjs';
import { spawnOutside } from './jobguard.mjs';

const HOUR = 3600000, ROLL_MS = 10 * 60000;
const ms = iso => Date.parse(iso ?? '');

// ---------- the bins of a tool call ----------
// a lock wait in a shell result: lock name, the sign, the minutes it says it waited (none: the whole call, an upper bound), the fix it points at
export const LOCK_SIGNS = [
  { lock: 'cargo-build', re: /Blocking waiting for file lock on (?:the )?build directory/i, fix: 'share the target (one CARGO_TARGET_DIR, or sccache)' },
  { lock: 'cargo-cache', re: /Blocking waiting for file lock on (?:the )?package cache/i, fix: 'fetch the crates once before the runs build (cargo fetch)' },
  { lock: 'gate', re: /gate lock: taken after (\d+(?:\.\d+)?) min/, min: true, fix: 'run fewer heavy gates at once' },
  { lock: 'git', re: /\bindex\.lock\b|Another git process/i, fix: 'run fewer git writes in one repo at once' },
];
const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** the signs for a fold: LOCK_SIGNS + the projects' GPU lock (gpu_lock_file base names): a result line naming it that says it waits */
const GPU = { lock: 'gpu', fix: 'queue the GPU work' };
export const signsFor = (gpuLocks = []) => gpuLocks.length
  ? [...LOCK_SIGNS, { ...GPU, re: new RegExp(`^(?=.*(?:${gpuLocks.map(esc).join('|')}))(?=.*\\b(?:wait|held|busy|block)).*$`, 'im') }] : LOCK_SIGNS;
const SHELL = /^(Bash|PowerShell)$/, AGENT = /^(Agent|Task)$/;
// the commands that build: one command segment (after && ; | or a newline) starts with one of these
const BUILD = /^(?:cargo\s+(?:build|check|clippy|run)|cargo\s+test\b.*--no-run|(?:npm|pnpm|yarn)\s+(?:run\s+)?build|(?:npx\s+)?tsc|(?:npx\s+)?vite\s+build|dotnet\s+(?:build|publish)|msbuild|go\s+build|make)\b/i;
const GIT = /^(?:cd\s+\S+\s*(?:&&|;)\s*)?git\b/;
const segs = cmd => cmd.split(/&&|\|\||[;|\n]/).map(x => x.trim()).filter(Boolean);
/** a call's bin from its tool name and command: agent (a foreground subagent's whole life) | test | build | git | other */
export function binOf(name, cmd) {
  if (AGENT.test(name)) return 'agent';
  if (!SHELL.test(name)) return 'other';
  const c = String(cmd ?? ''), build = segs(c).some(x => BUILD.test(x));
  // `cargo test --no-run` only compiles the tests: isTest counts it a test run, here it is a build
  return build && /--no-run\b/.test(c) ? 'build' : isTest(c) ? 'test' : build ? 'build' : GIT.test(c.trim()) ? 'git' : 'other';
}
const textOf = b => (typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map(x => x?.text ?? '').join('\n') : '');
// the lock waits a shell result names, each an interval: a sign with minutes from the call's start, else the whole call
const waitsOf = (u, a, b, text, signs) => (!SHELL.test(u.name) ? [] : signs.flatMap(s => {
  const m = text.match(s.re);
  return m ? [{ lock: s.lock, a, b: s.min && m[1] ? Math.min(b, a + Number(m[1]) * 60000) : b }] : [];
}));

// ---------- the fold ----------
export const speedInit = (gpuLocks = []) => ({ work: workInit(), req: new Map(), prev: null, msgs: new Map(), bins: [], signs: signsFor(gpuLocks) });
/** fold one transcript record into the speed state: model requests by message id + request id, tool calls by onWork, binned in c.bins */
export function onSpeed(c, j) {
  // the bin and the waits read the call's command and its result text: onWork deletes the open call and keeps neither
  if (j.type === 'user' && Array.isArray(j.message?.content)) for (const b of j.message.content) {
    const u = b?.type === 'tool_result' ? c.work.open[b.tool_use_id] : null, a = ms(u?.ts), e = ms(j.timestamp);
    if (u) c.bins.push({ bin: binOf(u.name, u.cmd), a, b: e, waits: waitsOf(u, a, e, textOf(b), c.signs) });
  }
  onWork(c.work, j);
  const ts = ms(j.timestamp);
  if (j.type === 'api-request' && j.id && Number.isFinite(ts)) { c.req.set(j.id, ts); return; }
  if (j.type === 'user' && Number.isFinite(ts)) { c.prev = ts; return; }
  const m = j.message, u = m?.usage;
  if (j.type !== 'assistant' || !u || m.model === '<synthetic>' || !Number.isFinite(ts)) return;
  // one request's lines repeat its usage on every content block: the request is one entry, its end its last line
  const key = (m.id || '') + ':' + (j.requestId || '');
  let x = c.msgs.get(key);
  if (!x) c.msgs.set(key, x = { start: c.req.get(j.requestRef) ?? c.prev, end: ts, out: 0, ctx: 0 });
  const t = fromUsage(u);
  x.end = Math.max(x.end, ts); x.out = Math.max(x.out, t.output); x.ctx = Math.max(x.ctx, t.input + t.cache_read + t.cache_create);
}

// the length of the union of intervals [a, b] clipped to [from, to]
function unionMs(ivs, from, to) {
  const v = ivs.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let sum = 0, cur = null;
  for (const [a, b] of v) { if (!cur || a > cur[1]) { if (cur) sum += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b); }
  return cur ? sum + cur[1] - cur[0] : 0;
}
const pct = (x, w) => (w > 0 ? Math.round((100 * x) / w) : null);

// the wall shares in table order. The layers count, in their order, the time no earlier one has (model first: a call during generation
// is model time; a lock wait before the call's own bin, so a test that waited 3 min on the gate is 3 min wait and the rest test)
export const SHARES = ['model', 'tests', 'build', 'git', 'agent', 'wait', 'tools', 'idle'];
const LAYERS = [['wait'], ['tests', 'test'], ['build', 'build'], ['git', 'git'], ['agent', 'agent'], ['tools', null]];
/**
 * One window [from, to] (ms) of a fold -> { wall_ms, model_ms, wait_ms, test_ms, build_ms, git_ms, agent_ms, tool_ms, idle_ms, waits
 * { <lock>: ms }, requests, out, ctx, tok_s, pct { SHARES }, out_per_h, ctx_per_h }. A request counts when it ended in the window (its
 * whole generation time); a tool call by its part in the window (a live run's open calls run to `to`, binned by name and command).
 * tools = the rest of the tool time (other calls); the shares sum to ~100. waits per lock: each lock's own time outside model time.
 */
export function speedOf(c, { from, to }) {
  const reqs = [...c.msgs.values()].filter(x => x.end >= from && x.end <= to && Number.isFinite(x.start) && x.start <= x.end);
  const gen = reqs.reduce((s, x) => s + (x.end - x.start), 0), out = reqs.reduce((s, x) => s + x.out, 0), ctx = reqs.reduce((s, x) => s + x.ctx, 0);
  const M = reqs.map(x => [x.start, x.end]), iv = xs => xs.filter(x => Number.isFinite(x.a) && Number.isFinite(x.b)).map(x => [x.a, x.b]);
  const calls = [...c.bins, ...Object.values(c.work.open).map(x => ({ bin: binOf(x.name, x.cmd), a: ms(x.ts), b: to, waits: [] }))];
  const W = calls.flatMap(x => x.waits), wall = Math.max(0, to - from), model = unionMs(M, from, to), part = { model };
  let acc = M, done = model;
  for (const [k, bin] of LAYERS) { acc = [...acc, ...iv(k === 'wait' ? W : bin ? calls.filter(x => x.bin === bin) : calls)]; const u = unionMs(acc, from, to); part[k] = u - done; done = u; }
  part.idle = Math.max(0, wall - done);
  const waits = Object.fromEntries([...new Set(W.map(x => x.lock))].map(l => [l, unionMs([...M, ...iv(W.filter(x => x.lock === l))], from, to) - model]).filter(([, v]) => v > 0));
  return { wall_ms: wall, model_ms: model, wait_ms: part.wait, test_ms: part.tests, build_ms: part.build, git_ms: part.git, agent_ms: part.agent, tool_ms: part.tools, idle_ms: part.idle,
    waits, requests: reqs.length, out, ctx, tok_s: gen > 0 ? out / (gen / 1000) : null, pct: Object.fromEntries(SHARES.map(k => [k, pct(part[k], wall)])),
    out_per_h: wall > 0 ? out / (wall / HOUR) : null, ctx_per_h: wall > 0 ? ctx / (wall / HOUR) : null };
}

// ---------- reading a run (the tail cache is shared with the Runs page: own key, as cost.mjs) ----------
const KEY = '\u0000speed:';
const view = (cache, f) => ({ get: () => cache.get(KEY + f), set: (_f, v) => cache.set(KEY + f, v) });
const windowOf = (r, now) => ({ from: ms(r.created), to: r.state === 'running' ? now : ms(endedAt(r)) || now });
// a run's speed from its tailed fold: the whole run, and for a live one the last ROLL_MS too
function measure(r, c, now) {
  const w = windowOf(r, now), all = speedOf(c, w);
  return r.state === 'running' ? { ...all, last10: speedOf(c, { from: Math.max(w.from, now - ROLL_MS), to: now }) } : all;
}
/** run r's speed: o { projectsDir, cache (Map), now, gpuLocks (GPU lock file base names) } -> speedOf + (live) last10 | null (no Claude transcript) */
export function runSpeed(r, { projectsDir, cache = new Map(), now = Date.now(), gpuLocks = [] } = {}) {
  const f = runTranscript(r, { projectsDir }), t = f ? tail(f, view(cache, f), () => speedInit(gpuLocks), onSpeed) : null;
  return t ? measure(r, t.c, now) : null;
}
/** runSpeed on fs.promises (the dash) */
export async function runSpeedA(r, { projectsDir, cache = new Map(), now = Date.now() } = {}) {
  const f = r.end?.transcript || r.data?.transcript || await findTranscriptA(projectsDir, r.data?.session_id), t = f ? await tailA(f, view(cache, f), speedInit, onSpeed) : null;
  return t ? measure(r, t.c, now) : null;
}

// ---------- the machine's load ----------
const QUEUED = ['queued', 'claimed', 'filled', 'withdrawn'];
/** a worker run: a lane's worker session (no helper, no check-in, no queue entry) */
export const isWorker = r => r?.kind === 'run' && r.data?.kind === 'worker' && r.data?.role !== 'helper' && !QUEUED.includes(r.state);
/** the running intervals [from, to] of worker runs (to = now while running) */
export const workerSpans = (runs, now = Date.now()) => runs.filter(isWorker).map(r => windowOf(r, now)).filter(w => Number.isFinite(w.from) && w.to >= w.from);
/** the workers running over [from, to]: { min, avg (time-weighted), max } of the count, a run counting itself when its span is in the list */
export function workersDuring(spans, from, to) {
  if (!(to > from)) return { min: null, avg: null, max: null };
  const cuts = [...new Set([from, to, ...spans.flatMap(s => [s.from, s.to]).filter(t => t > from && t < to)])].sort((a, b) => a - b);
  let min = Infinity, max = 0, area = 0;
  for (let i = 0; i + 1 < cuts.length; i++) {
    const mid = (cuts[i] + cuts[i + 1]) / 2, k = spans.filter(s => s.from <= mid && s.to >= mid).length;
    min = Math.min(min, k); max = Math.max(max, k); area += k * (cuts[i + 1] - cuts[i]);
  }
  return { min, avg: area / (to - from), max };
}
/** the CPU samples in [from, to] -> { avg, n } (avg null without a sample) */
export function cpuDuring(samples, from, to) {
  const v = samples.filter(s => s.t >= from && s.t <= to).map(s => s.cpu);
  return { avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, n: v.length };
}

// ---------- the report ----------
/**
 * parts: [{ project, items (fold items) }] (every project of the machine: workers of all of them load it); o { now, hours (24),
 * projectsDir, cpu: [{ t, cpu }] (readCpu), cache, gpuLocks (the projects' gpu_lock_file base names) } -> { now, since, hours, rows,
 * hourly, groups, verdict, method }.
 * rows: one per worker run that ENDED in the window (newest end first); groups: per workers-running count k (1, 2, 3 ...) the runs whose
 * time-weighted average rounds to k (median tok/s, median share of each bin, per lock the median wait ms and share) and the clock hours
 * of the window whose average rounds to k (median runs done per clock hour, all workers together); verdict: verdictOf(groups).
 */
export function speedReport(parts, o = {}) {
  const now = o.now ?? Date.now(), hours = o.hours ?? 24, since = now - hours * HOUR, cache = o.cache || new Map(), cpu = o.cpu || [];
  const all = parts.flatMap(p => (p.items || []).map(r => ({ r, project: p.project }))), spans = workerSpans(all.map(x => x.r), now);
  const rows = [];
  for (const { r, project } of all) {
    if (!isWorker(r) || r.state === 'running') continue;
    const w = windowOf(r, now);
    if (!(w.to >= since && w.to <= now)) continue;
    const s = runSpeed(r, { projectsDir: o.projectsDir, cache, now, gpuLocks: o.gpuLocks }), d = r.data || {};
    rows.push({ project, run: r.id, lane: d.lane ?? null, stage: d.stage ?? null, model: r.end?.model ?? d.model ?? null, effort: r.end?.effort ?? d.effort ?? null,
      outcome: r.end?.outcome ?? null, started: r.created, ended: endedAt(r), workers: workersDuring(spans, w.from, w.to), cpu: cpuDuring(cpu, w.from, w.to), speed: s });
  }
  rows.sort((a, b) => ms(b.ended) - ms(a.ended));
  // the clock hours: workers running (time-weighted) and worker runs that ended done in that hour
  const done = all.filter(x => isWorker(x.r) && x.r.end?.outcome === 'done').map(x => ms(endedAt(x.r))), hrs = [];
  for (let t = Math.floor(since / HOUR) * HOUR; t < now; t += HOUR) {
    const a = Math.max(t, since), b = Math.min(t + HOUR, now);
    if (b - a < HOUR / 2) continue;   // a part-hour at either edge would skew a per-hour count
    hrs.push({ from: new Date(a).toISOString(), workers: workersDuring(spans, a, b).avg, done: done.filter(e => e >= a && e < b).length * HOUR / (b - a), cpu: cpuDuring(cpu, a, b).avg });
  }
  const keys = [...new Set([...rows.map(x => x.workers.avg), ...hrs.map(h => h.workers)].filter(Number.isFinite).map(Math.round))].filter(k => k > 0).sort((a, b) => a - b);
  const groups = keys.map(k => {
    const rs = rows.filter(x => Math.round(x.workers.avg) === k), hs = hrs.filter(h => Math.round(h.workers) === k), sp = rs.map(x => x.speed).filter(Boolean);
    // a run that never waited on a lock counts 0 for it: the median is over every run of the group with a transcript
    const locks = [...new Set(sp.flatMap(s => Object.keys(s.waits)))].sort();
    return { workers: k, runs: rs.length, tok_s: median(sp.map(s => s.tok_s).filter(Number.isFinite)), hours: hs.length, runs_done_per_clock_h: median(hs.map(h => h.done)),
      cpu: median(rs.map(x => x.cpu.avg).filter(Number.isFinite)), shares: Object.fromEntries(SHARES.map(n => [n, median(sp.map(s => s.pct[n]).filter(Number.isFinite))])),
      waits: Object.fromEntries(locks.map(l => [l, { ms: median(sp.map(s => s.waits[l] ?? 0)), pct: median(sp.map(s => pct(s.waits[l] ?? 0, s.wall_ms)).filter(Number.isFinite)) }])) };
  });
  return { now: new Date(now).toISOString(), since: new Date(since).toISOString(), hours, projects: parts.map(p => p.project), rows, hourly: hrs, groups, verdict: verdictOf(groups), method: METHOD };
}
// the verdict reads the group with the most workers that has VERDICT_RUNS runs (fewer: one slow run would decide it)
export const VERDICT_PCT = 15, VERDICT_RUNS = 3;
const topGroup = groups => groups.filter(g => g.runs >= VERDICT_RUNS).at(-1) ?? null;
/** groups -> { lock, pct, workers, runs }: the lock with the largest median wait share at the top group when >= VERDICT_PCT % of wall | null */
export function verdictOf(groups) {
  const g = topGroup(groups), [lock, w] = Object.entries(g?.waits ?? {}).sort((a, b) => b[1].pct - a[1].pct)[0] ?? [];
  return w && w.pct >= VERDICT_PCT ? { lock, pct: w.pct, workers: g.workers, runs: g.runs } : null;
}
/** the verdict in words (norn speed, STATUS): "cargo-build waits are 22 % of wall at 4 workers (9 runs)" */
export const verdictWords = v => `${v.lock} waits are ${v.pct} % of wall at ${v.workers} workers (${v.runs} runs)`;
export const METHOD = 'tok/s = output tokens / generation time (each request: its api-request line to its last assistant line, so it includes the time to first token); '
  + 'model / tests / build / git / agent / wait / tools / idle = shares of the run\'s wall time, each counting only time no share before it in this order has: '
  + 'model, wait, tests, build, git, agent, tools (tool_use to tool_result; tests = node --test, ci-suite, pytest ...; build = cargo build/check/clippy/run, '
  + 'cargo test --no-run, npm/pnpm/yarn build, tsc, vite build, dotnet, msbuild, go build, make; git = a command starting with git; agent = an Agent / Task call, '
  + 'a foreground subagent\'s whole life; wait = a lock a shell result names: cargo\'s build directory or package cache, the gate lock, git\'s index.lock, '
  + 'the project\'s GPU lock - "taken after N min" counts N min, a sign without a length counts the whole call: an upper bound; tools = every other call; idle = the rest); '
  + `verdict = the lock with the largest median wait share at the most workers with >= ${VERDICT_RUNS} runs, when >= ${VERDICT_PCT} % of wall; `
  + 'runs done per clock hour = worker runs of all workers that ended done in a clock hour, the median over the hours of that workers count; '
  + 'workers = worker runs running at once, this one included (min/avg/max over the run); cpu = the mean of the CPU samples Norn took meanwhile (fill gate + dash); main transcript only';

const f0 = v => (Number.isFinite(v) ? String(Math.round(v)) : '-');
const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : '-');
const pc = v => (Number.isFinite(v) ? `${v}` : '-');
/** the one line the Runs page shows: "tok/s 42 · model 35 % · tests 40 %" */
export const speedWords = s => (!s ? '' : `tok/s ${f0(s.tok_s)} · model ${pc(s.pct.model)} % · tests ${pc(s.pct.tests)} %`);
const FIX = Object.fromEntries([...LOCK_SIGNS, GPU].map(s => [s.lock, s.fix]));
/** the `norn speed` table */
export function formatSpeed(rep) {
  const L = [`worker runs that ended since ${rep.since.slice(0, 16)}Z (${rep.hours} h): ${rep.rows.length}`, ''];
  const head = ['run', 'lane', 'model', 'eff', 'workers', 'cpu', 'tok/s', ...SHARES.map(k => `${k}%`), 'min', 'out', 'outcome'];
  const t = rep.rows.map(x => { const s = x.speed, w = x.workers;
    return [rep.projects.length > 1 ? `${x.project}:${x.run}` : x.run, String(x.lane ?? '-').slice(0, 22), String(x.model ?? '-').replace(/^claude-/, ''), x.effort ?? '-', `${f0(w.min)}/${f1(w.avg)}/${f0(w.max)}`, f0(x.cpu.avg),
      s ? f0(s.tok_s) : 'no transcript', ...SHARES.map(k => (s ? pc(s.pct[k]) : '-')), f0((ms(x.ended) - ms(x.started)) / 60000), s ? `${f0(s.out / 1000)}k` : '-', x.outcome ?? '-']; });
  L.push(...table([head, ...t]), '', 'by workers running (rounded average; tok/s, % and cpu are medians of the runs):');
  L.push(...table([['workers', 'runs', 'tok/s', ...SHARES.map(k => `${k}%`), 'cpu', 'hours', 'runs done per clock hour (all workers)'],
    ...rep.groups.map(g => [String(g.workers), String(g.runs), f0(g.tok_s), ...SHARES.map(k => f0(g.shares[k])), f0(g.cpu), String(g.hours), f1(g.runs_done_per_clock_h)])]));
  for (const g of rep.groups) { const w = Object.entries(g.waits); if (w.length) L.push(`lock waits at ${g.workers} workers (median ms, % of wall): ${w.map(([l, x]) => `${l} ${f0(x.ms / 60000)} min ${f0(x.pct)} %`).join(', ')}`); }
  const top = topGroup(rep.groups), v = rep.verdict;
  L.push('', v ? `${verdictWords(v)}: set the cap on this, or ${FIX[v.lock]}` : top ? `no lock waits over ${VERDICT_PCT} % of wall at ${top.workers} workers (${top.runs} runs)` : `no verdict: no workers count has ${VERDICT_RUNS} runs yet`);
  L.push('', rep.method);
  return L.join('\n');
}
function table(rows) {
  const w = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i]).length)));
  return rows.map(r => r.map((c, i) => String(c).padEnd(w[i])).join('  ').trimEnd());
}

// ---------- the speed reading (tool-wait S1): `norn speed` keeps its verdict at the state root, STATUS shows it without a transcript read ----------
export const speedReadingFile = stateRoot => path.join(stateRoot, 'speed-reading.json');
/** write the report's reading (temp + rename); a failed write is no failure of `norn speed`: STATUS shows the last one, or none */
export function writeSpeedReading(stateRoot, rep) {
  const f = speedReadingFile(stateRoot), tmp = `${f}.${process.pid}.tmp`;
  const reading = { v: 1, at: rep.now, hours: rep.hours, projects: rep.projects, verdict: rep.verdict, groups: rep.groups.map(g => ({ workers: g.workers, runs: g.runs, shares: g.shares })) };
  try { fs.mkdirSync(stateRoot, { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(reading) + '\n'); fs.renameSync(tmp, f); return f; }
  catch { try { fs.unlinkSync(tmp); } catch { /* never written */ } return null; }
}
// the reading's ages (h): due = the tick starts a new one; stale = STATUS shows it without its verdict (a missed day or two is no gap yet)
export const READING_H = { due: 24, stale: 48 };
const agoWords = m => (m < 60 ? `${Math.max(0, Math.round(m))} min` : m < READING_H.stale * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`);
/** the STATUS line of the state root's speed reading at now (ms) | null (no reading, or torn mid-write) */
export function speedReadingLine(stateRoot, now = Date.now()) {
  let r; try { r = JSON.parse(fs.readFileSync(speedReadingFile(stateRoot), 'utf8')); } catch { return null; }   // no `norn speed` run yet, or torn mid-write: STATUS shows no line until the next one
  if (r?.v !== 1 || !Number.isFinite(Date.parse(r.at))) return null;
  const min = (now - Date.parse(r.at)) / 60000;
  if (min > READING_H.stale * 60) return `- worker speed (norn speed, ${agoWords(min)} ago, stale: the tick refreshes it daily)`;
  return `- worker speed (norn speed, ${agoWords(min)} ago, ${r.hours} h): ${r.verdict ? verdictWords(r.verdict) : `no lock over ${VERDICT_PCT} %`}`;
}
/**
 * the tick's daily hook: a detached `norn speed --hours 168` when the state root's reading is missing, torn or over READING_H.due old.
 * The reading is per state root (every project's workers load the machine), so the start mark sits there too and one child serves all
 * of the root's projects. The mark holds a second start off for 2 h: long enough for a week of transcripts to be read, short enough that
 * a failed child is tried again the same day. No --project: speedCmd then loads every project in machine.json.
 */
export function tickSpeed(state, { metaCmd, spawnFn, now = Date.now() } = {}) {
  const root = path.dirname(path.resolve(state)), mark = path.join(root, 'speed-reading.started');
  let at = NaN; try { at = Date.parse(JSON.parse(fs.readFileSync(speedReadingFile(root), 'utf8')).at); } catch { /* no reading yet, or torn: due */ }
  if (now - at < READING_H.due * HOUR) return null;
  try { if (now - Number(fs.readFileSync(mark, 'utf8')) < 2 * HOUR) return null; } catch { /* never started: start it now */ }
  fs.writeFileSync(mark, String(now));
  const args = [metaCmd, 'speed', '--hours', '168'];
  // from inside a reaped run's job (the tick at a run's exit) it breaks away, or the job's end would kill it mid-read
  let r = spawnFn ? spawnFn(process.execPath, args) : process.env.META_JOB ? spawnOutside(process.execPath, args, { cwd: root }) : null;
  if (!spawnFn && !r?.pid) { const c = spawn(process.execPath, args, { cwd: root, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
  return `speed reading: started pid ${r?.pid ?? '?'}`;
}
