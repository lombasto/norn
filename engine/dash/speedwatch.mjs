// dash-speed S2 (RM-b-83, DIR-b-37; PLAN.md sections 3-4): the dashboard measures itself against engine/dash/budgets.json and says when
// it is slow. Per answer: ms, bytes, process starts (the child_process diagnostics channel, attributed to the request through its fsnap
// snapshot) and event-log reads (the *.jsonl texts the request's snapshot read); per minute: the event-loop delay (monitorEventLoopDelay,
// which sees every late 10 ms tick, where the old 100 ms setInterval merged two blocks in one tick and recorded nothing under 250 ms),
// memory and records.mjs withLock's sleeps. A budget over its limit opens a breach in <meta>/local/dash-speed.jsonl (open, still each
// hour, clear after 24 h of windows judged under budget, waive with until), appended async like dash-timing; the strip, the Inbox and
// GET /api/speed read it.
// S13: the census names what it counts. Per route over the window: the command of each start and the path of each log read, a sync
// read included (fs.readFileSync patched while a watcher runs, the way dash-async-census counts it); GET /api/speed lists the top 10.
// S5: event() opens a breach no budget row measures (the store's parity mismatch); it clears clear_h after its last event.
// perf-decay D1 (RM-b-83): the alert is off when Norn is fine. A late tick counts toward the loop budgets only if this process used CPU
// over it (its own code blocked the loop); a late tick with almost none is the machine's other work starving it: `starved` in GET
// /api/speed, no breach (Q-b-156, DEC-b-356). A stall row names the refresher step in flight beside the requests. A breach clears
// after clear_h of windows that judged it under (a route nobody asks is not under), and an open row carries its value now and its worst.
// slow-now S1 (RM-b-22, TRIAGE-P9 2 (b)): the strip says "slow:" only for a time over NOW on a judged window (strip(): over_now); an open
// breach under now or on a thin window, and a size or a count over now, keep their row and their clear clock without the header word. A path's warm-up answer is out
// of the p95 as it is out of the counts, and a thin window (fewer answers than the open test needs) neither clears nor keeps (judge()).
// perf-decay D3: decay is measured. The daily bench (engine/bin/dash-bench.mjs) appends its rows to dash-bench.jsonl beside the breach
// log; decay() reads them and opens `decay <route>` (an event breach) for a route over its own 7-day median or its budget (decayOf).
// perf-decay D5: what the owner feels is judged. The page posts each tab switch's click-to-paint (POST /api/speed/paint); paint() keeps
// it in memory per tab, and `paint <tab>` is judged over the window like a route's p95 (budgets.json paint): 1 Dec's 5-10 s switches
// would have opened it in their first quarter of an hour, where the GET budgets saw only the data's arrival.
// perf-decay D2: the urge. The watcher keeps its own stalls (what a loop breach names as its cause), shares the census and them through
// causes(), and waive() drops a breach until `until` (the Inbox's "Waive 7 days", routes/speed.mjs, which also queues the speed-fix lane).
// dash-process P2 (RM-b-82): a stall is our own by the main thread's CPU (process.threadCpuUsage), not the process's, whose worker
// threads ran while the loop waited; a stall row names a step in `steps` only if its sync part ran in the window, a step that waited
// on its promise there in `waiting`, which a breach's cause does not read.
// dash-speed S11c (PLAN-S11.md 4): a 304 (server.mjs send: the page holds the body) is judged like a 200 for ms, starts and log reads;
// the kb row reads the last full body; GET /api/speed lists each route's answers in the window (n, n_304).
import fs from 'node:fs';
import path from 'node:path';
import dc from 'node:diagnostics_channel';
import { syncBuiltinESMExports } from 'node:module';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { snap } from '../lib/fsnap.mjs';
import { lockSleeps } from '../lib/records.mjs';
import { benchFile, median, BUSY_PCT } from '../lib/dashbench.mjs';
import { foldSpeed } from '../lib/speedfix.mjs';

/** the one budget file: the tests, the watcher and GET /api/speed read it */
export const BUDGETS = JSON.parse(fs.readFileSync(new URL('./budgets.json', import.meta.url), 'utf8'));
const MIN = 60000, H = 60 * MIN, RES = 10;
/** the budget row an answer is judged by: its route, or `other` for any other /api/ GET; the static files and the SSE stream (not an
 *  answer) are not judged */
export function routeKey(pathname) {
  if (pathname === '/api/stream' || !pathname.startsWith('/api/')) return null;
  return BUDGETS.routes[pathname] ? pathname : 'other';
}
/** a request's counters, read when it ends: its snapshot's starts (cmds: each one's command), sleeps and the event logs it read (logs:
 *  their paths; a missing file is no read, a sync read is "sync <path>"), sync: every other file it read sync */
export function countsOf(s) {
  const sync = s?.sync ?? [], logs = s ? [...[...s.files].filter(([k, v]) => v !== null && k.endsWith('.jsonl')).map(([k]) => k), ...sync.filter(isLog).map(p => 'sync ' + p)] : [];
  return { starts: s?.starts ?? 0, sleeps: s?.sleeps ?? 0, log_reads: logs.length, cmds: s?.cmds ?? [], logs, sync: sync.filter(p => !isLog(p)) };
}
const isLog = p => p.endsWith('.jsonl');
// a start's name: the exe and its first argument, as file names (no folder: the name says which command); a script run by node or a
// git -C <dir> says nothing with one argument: the script's first word is kept too, git's -C <dir> is passed over
const base = a => String(a ?? '').replace(/^.*[\\/]/, '').slice(0, 60);
export function cmdOf(child) {
  const a = child?.spawnargs ?? [], exe = base(child?.spawnfile).replace(/\.exe$/i, ''), skip = a[1] === '-C' ? 2 : 0;
  return [exe, base(a[1 + skip]), ...(/\.[cm]?js$/.test(String(a[1])) ? [base(a[2])] : [])].filter(Boolean).join(' ');
}
// the sync reads of a request: readFileSync patched once for all watchers of this process (a test runs several dashboards), its named
// imports synced; outside a request snapshot (the CLI, a timer, the refresher) nothing is kept
let patched = 0, plainRead = null;
function patchSync() {
  if (patched++) return;
  plainRead = fs.readFileSync;
  fs.readFileSync = function (p, ...a) { const s = snap.getStore(); if (s && !s.refresher && typeof p !== 'number') (s.sync ??= []).push(String(p)); return plainRead.call(this, p, ...a); };
  syncBuiltinESMExports();
}
function unpatchSync() { if (--patched) return; fs.readFileSync = plainRead; syncBuiltinESMExports(); }
const top = (xs, k, n = 10) => { const m = new Map(); for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([v, c]) => ({ [k]: v, n: c })); };
const pct = (xs, q) => { if (!xs.length) return null; const a = [...xs].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.ceil(q * a.length) - 1)]; };
const r1 = v => (v === null || v === undefined ? null : Math.round(v * 10) / 10), r2 = v => Math.round(v * 100) / 100;   // r2: a median of two numbers read "9.149999999999999 ms"

// perf-decay D3: the daily bench's verdict (lib/dashbench.mjs writes the rows)
const budgetOf = (B, route, k) => B.routes[route]?.now?.[k] ?? B.routes[route]?.[k];
/** judge the latest fixture run of rows against each route's own history: the median of its daily medians over the decay.days before
 *  (one per day: a hand run beside the night's is one day), judged once min_days of them exist. A route decays when its median or KB is
 *  decay.pct over that, or a count, its KB or its median (against the live p95 budget) crosses its budget: over now, within in the
 *  window. A route over its budget all week is not decay: the large fixture is over on KB from its first night (lanes 691 KB, budget
 *  200), and a breach that never clears is the always-on alert D1 ended; the live watcher judges the absolute budgets. time false
 *  (GitHub's nightly: a hosted runner is too noisy for a 25 % rule): counts and KB only. A time taken while the PC was over BUSY_PCT
 *  busy with other work (a row's cpu; one without it is from before it was noted) is neither judged nor history: it says how busy the PC
 *  was, not how fast the code is. Counts and KB do not move with that. -> [{ route, value, limit, unit, why, run }] */
export const decayOf = (rows, o) => judgeBench(rows, o).filter(j => j.hits.length).map(({ route, run, hits }) => ({ route, run, ...hits[0], why: hits.map(h => h.why).join('; ') }));   // one breach a route: the first rule over names its value
/** each route of the latest fixture run with enough history -> [{ route, run, timed (its time was judged too), hits (each rule over) }] */
function judgeBench(rows, { budgets: B = BUDGETS, time = true } = {}) {
  const fx = rows.filter(x => x.kind === 'fixture'), run = fx.reduce((a, x) => (x.run > a ? x.run : a), ''), D = B.decay, out = [];
  if (!run) return out;
  const t = Date.parse(run), day = y => y.run.slice(0, 10), quiet = y => !(y.cpu > BUSY_PCT), any = () => true;
  for (const x of fx.filter(y => y.run === run)) {
    const by = new Map(); for (const y of fx) if (y.route === x.route && y.scale === x.scale && y.run < run && Date.parse(y.run) >= t - D.days * 864e5) (by.get(day(y)) ?? by.set(day(y), []).get(day(y))).push(y);
    if (by.size < D.min_days) continue;
    const days = ok => [...by.values()].map(ys => ys.filter(ok)).filter(ys => ys.length), base = k => median(days(k === 'median_ms' ? quiet : any).map(ys => median(ys.map(y => y[k]))));
    const hits = [], timed = time && quiet(x) && days(quiet).length >= D.min_days;
    for (const [k, unit] of [['starts', 'n'], ['log_reads', 'n'], ['kb', 'KB'], ...(timed ? [['median_ms', 'ms']] : [])]) {
      const l = budgetOf(B, x.route, k === 'median_ms' ? 'p95_ms' : k), b = base(k), grow = Math.round(b * (1 + D.pct / 100) * 10) / 10, u = unit === 'n' ? '' : ` ${unit}`;
      if (l !== undefined && x[k] > l && b <= l) hits.push({ value: x[k], limit: l, unit, why: `${x.route} ${k} ${x[k]}${u} over its budget ${l}${u} (its ${D.days}-day median ${r2(b)}${u} was within)` });
      else if (unit !== 'n' && b > 0 && x[k] > grow) hits.push({ value: x[k], limit: grow, unit, why: `${x.route} ${k === 'kb' ? 'KB' : 'median'} ${x[k]}${u}, more than ${D.pct} % over its ${D.days}-day median ${r2(b)}${u}` });
    }
    out.push({ route: x.route, run, timed, hits });
  }
  return out;
}
const isTime = b => b.unit === 'ms', overBy = b => b.value / (b.limit || 1);
/** the order of the open breaches (breaches() rows), the worst first: over now, then a time before a size or a count (one log read over a
 *  budget of 0 is not what makes a page slow), then furthest over its limit. The one home of that order: leadOf, and the fix lane's
 *  target, the first that names a cause (routes/speed.mjs) */
export const worse = (a, b) => b.over_now - a.over_now || isTime(b) - isTime(a) || overBy(b) - overBy(a);
/** slow-now S2: the leading open breach; null with none. strip() names it only when it is a time over now, the Inbox's speed card
 *  (routes/inbox.mjs) leads with it either way. bs is not sorted in place: the card lists the others in the order breaches() gave them */
export const leadOf = bs => [...bs].sort(worse)[0] ?? null;
/** the watcher. o: { file (the breach log, null = memory only), clock (ms, the test's), evalMs (0 = the caller evaluates),
 *  tickClock (the ticker's performance.now, the test's: it plants a stall of a known size where a loaded runner adds its own), cpuClock
 *  (the main thread's CPU ms, the test's: it plants whether a stall used CPU), memory (process.memoryUsage, the test's), stallMs, onStall(row), inFlight() (timing.recent: { url, t0, t1 }), rssMb() (the machine setting dash_memory_mb, read each minute; else budgets.json) } */
export function speedwatch(o = {}) {
  const B = BUDGETS, now = o.clock ?? Date.now, win = B.alert.window_min * MIN;
  const ring = new Map(), seen = new Set(), full = new Map(), loop = [], mem = [], open = new Map(), waived = new Map(), steps = [], paints = new Map(), ownStalls = [];
  const h = monitorEventLoopDelay({ resolution: RES }); h.enable();
  let sleeps0 = lockSleeps.n, evaluated = null, writes = Promise.resolve(), lost = 0, readError = null, rssLimit = B.process.rss_mb;
  lockSleeps.dash = true;   // records.mjs counts a withLock sleep in this process from now on
  // the channel's message comes before spawn() sets the child's file and arguments: the name is read a microtask later
  const onSpawn = m => { const s = snap.getStore(); if (!s) return; s.starts = (s.starts ?? 0) + 1; const i = (s.cmds ??= []).push('?') - 1; queueMicrotask(() => { s.cmds[i] = cmdOf(m?.process) || '?'; }); };
  dc.subscribe('child_process', onSpawn); patchSync();
  const append = row => { if (!o.file) return; writes = writes.then(() => fs.promises.mkdir(path.dirname(o.file), { recursive: true }))
    .then(() => fs.promises.appendFile(o.file, JSON.stringify(row) + '\n')).catch(() => { lost++; }); };
  // on restart the open breaches and the waivers come back from the file (nothing in it is deleted); the digest folds it the same way (speedfix.mjs).
  // slow-now S1: a breach a budget row measures comes back not over now (its window is empty) until a judged window is over; an event
  // breach (event(), no window) is over while open, as before the restart; but what the daily bench found is of its night on its own sample, never now.
  // A breach of a route with no budget row any more (renamed, removed) ends here: nothing measures it, and as an event it was "slow" for a day
  const row = k => Object.hasOwn(B.routes, k.slice(0, k.lastIndexOf(' '))), measured = k => Object.hasOwn(B.process, k) || k.startsWith('paint ') || row(k), eventOver = k => !measured(k) && !k.startsWith('decay ');
  const ready = o.file ? fs.promises.readFile(o.file, 'utf8').then(t => { const f = foldSpeed(t);
    for (const [k, v] of f.open) { if (k.startsWith('/') && !row(k)) endEvent(k, v, new Date(now()).toISOString()); else open.set(k, { ...v, over_now: eventOver(k) }); }
    for (const [k, v] of f.waived) waived.set(k, v); })
    .catch(e => { if (e.code !== 'ENOENT') readError = String(e.message).slice(0, 200); }) : Promise.resolve();   // no file: no breach yet; else /api/speed says the read failed

  // a stall: the loop ran late past stallMs since the last check; it names the requests in flight then (one of them blocked the loop, or
  // the box starved this process). Read on every request's start and end and each minute. Per check, not per minute: against the
  // minute's max a shorter stall later in the minute was never a row (RUN-b-1629). Not a second ELD histogram reset at each check: a
  // reset drops its next sample, and a request's check comes just before its handler blocks, so that stall was lost; a 10 ms tick of
  // our own keeps the worst lateness since the last check instead. The same tick counts loop_over: each tick later than loop_over_ms is
  // one stall, as one is one stall row. Not the minute histogram's count past a percentile: its ladder steps halve, so 2 stalls in a few
  // dozen ticks read as 3 or 4 and a 300 ms block with one stall of a loaded runner's own was past loop_over_n (CI 47351483105).
  // D1: each tick reads the main thread's CPU too. A tick late past loop_over_ms is our own block when the thread ran for at least half
  // the lateness (a sync build, a spawn, GC: the thread was busy); with less, the thread waited for the CPU, which the machine's other
  // work held (92 % of the stalls behind the 64 h always-on alert named no request). Only own ticks feed loop_max_ms and loop_over;
  // starved ones are counted apart. A wait that uses no CPU in our own code (Atomics.wait, a sync read of a slow disk) reads as starved.
  // dash-process P2: the main thread's CPU, not the process's: the worker threads (the instruction scan, the usage worker) and libuv's
  // pool add theirs to process.cpuUsage, so a starved tick while a worker ran read as our own block
  const tick = o.tickClock ?? (() => performance.now()), cpu = o.cpuClock ?? (() => { const u = process.threadCpuUsage(); return (u.user + u.system) / 1000; });
  let late = null, own = { max: 0, over: 0 }, starved = { n: 0, max: 0 }, tickAt = tick(), cpuAt = cpu(), checkedAt = performance.now();
  const ticker = setInterval(() => { const t = tick(), c = cpu(), l = t - tickAt - RES, used = c - cpuAt, mine = l <= B.process.loop_over_ms || used >= l / 2; tickAt = t; cpuAt = c;
    if (l > (late?.ms ?? 0)) late = { ms: l, cpu: used, mine };
    if (mine) { own.max = Math.max(own.max, l); if (l > B.process.loop_over_ms) own.over++; } else { starved.n++; starved.max = Math.max(starved.max, l); } }, RES); ticker.unref();
  // a span ran in the stall's window long enough to be its cause: a request (inFlight) or a refresher step (step()). P2: a step is named
  // in `steps` only when its own sync part (fn's call, to its return) ran in the window that long; a step in flight then that was waiting
  // on its promise is `waiting` (it did not block the loop: causeOf in lib/speedfix.mjs reads `steps` only, so no fix lane is sent at it)
  function check() {
    const s = late, ms = s?.ms ?? 0, t = performance.now(), from = checkedAt - ms - 50; checkedAt = t; late = null;
    if (ms <= (o.stallMs ?? 250)) return;
    const near = r => (r.t1 ?? t) >= from && (r.t1 ?? t) - r.t0 >= ms / 2, ran = x => near({ t0: x.t0, t1: x.s1 }), names = xs => [...new Set(xs)].slice(0, 10);
    const row = { at: new Date(now()).toISOString(), ms: Math.round(ms), cpu_ms: Math.round(s.cpu), starved: !s.mine,
      requests: names((o.inFlight?.() ?? []).filter(near).map(r => r.url)), steps: names(steps.filter(ran).map(x => x.name)),
      waiting: names(steps.filter(x => near(x) && !ran(x)).map(x => x.name)) };
    o.onStall?.(row);
    if (s.mine && evaluated !== null) { ownStalls.push({ ...row, t: now() }); if (ownStalls.length > 100) ownStalls.shift(); }   // D2: what a loop breach names as its cause (speedfix.mjs causeOf); the start's minute is judged by no budget (evaluate), so it causes none
  }
  /** run one refresher step (fn) under its name: a stall in its sync part (s1: fn returned) names it in `steps`, one later in its span
   *  (until its promise settles) in `waiting` */
  function step(name, fn) {
    const x = { name, t0: performance.now(), s1: null, t1: null }, done = () => { x.t1 = performance.now(); };
    steps.push(x); if (steps.length > 50) steps.shift();
    try { const r = fn(); x.s1 = performance.now(); if (typeof r?.then === 'function') r.then(done, done); else done(); return r; } catch (e) { x.s1 = performance.now(); done(); throw e; }
  }
  /** one answer of a judged route (key from routeKey; path: its pathname, as `other` holds many). a.nm: a 304 (S11c), whose bytes are
   *  its path's last full body: the page holds that one, so the kb row reads it and a 304 does not hide an answer over its KB */
  function answer(key, a, path = key) {
    if (!key) return;
    if (a.nm) a = { ...a, bytes: full.get(path) ?? null }; else full.set(path, a.bytes);
    if (!seen.has(path)) { seen.add(path); a = { ...a, warm: true }; }   // a path's first answer warms up (module loads, first folds): no count judged
    const xs = ring.get(key) ?? []; xs.push({ at: now(), ...a }); ring.set(key, xs);
  }
  /** D5: one tab switch's ms from the click to `ready`. Kept paint.keep_h, at most keep_n a tab and `tabs` tabs (the page may send any
   *  word: a bad client cannot grow it); in memory only, so a paint writes no file. -> false when the tab is one too many */
  function paint(tab, ms) {
    const P = B.paint, xs = paints.get(tab) ?? (paints.size < P.tabs ? [] : null); if (!xs) return false;
    xs.push({ at: now(), ms }); if (xs.length > P.keep_n) xs.shift(); paints.set(tab, xs); return true;
  }
  const lim = (key, k) => B.routes[key]?.now?.[k] ?? B.routes[key]?.[k];
  // D5: a row per tab painted in keep_h or with its breach open: a tab nobody opens now is not under (null), as a route nobody asks
  const paintRows = t => [...new Set([...paints.keys(), ...[...open.keys()].filter(k => k.startsWith('paint ')).map(k => k.slice(6))])].map(tab => {
    const xs = (paints.get(tab) ?? []).filter(x => x.at > t - win).map(x => x.ms), p = pct(xs, 0.95);
    return { budget: `paint ${tab}`, route: null, value: r1(p), limit: B.paint.p95_ms, unit: 'ms', over: xs.length >= B.paint.min_n && p > B.paint.p95_ms, judged: xs.length >= B.paint.min_n }; });
  // every budget with its value over the window: { budget, route, value, limit, unit, over, judged }. judged: the window holds what the
  // budget's open test needs (a p95: min_answers answers past their warm-up; a paint: min_n; max_ms: that or its over_max_n slow ones;
  // a count, a KB or a process budget: a value)
  function values(t) {
    const out = [];
    for (const key of Object.keys(B.routes)) {
      const xs = (ring.get(key) ?? []).filter(x => x.at > t - win), warm = xs.filter(x => !x.warm), last = xs.at(-1);
      const row = (k, value, unit, limit = lim(key, k), over = value !== null && limit !== undefined && value > limit, judged = value !== null) => out.push({ budget: `${key} ${k}`, route: key, value, limit: limit ?? null, unit, over, judged });
      // slow-now S1: the p95 and its floor read the answers past their warm-up, as the counts do (the first cold answers after a restart
      // were the whole sample: "slow: strip 623 ms" from 4 answers); max_ms keeps the cold one, the first call's own budget (home-speed)
      const p95 = pct(warm.map(x => x.ms), 0.95), full = warm.length >= B.alert.min_answers;
      row('p95_ms', r1(p95), 'ms', lim(key, 'p95_ms'), full && p95 > lim(key, 'p95_ms'), full);
      const slow = xs.filter(x => x.ms > lim(key, 'max_ms')).length;
      row('max_ms', xs.length ? r1(Math.max(...xs.map(x => x.ms))) : null, 'ms', lim(key, 'max_ms'), slow >= B.alert.over_max_n, slow >= B.alert.over_max_n || full);
      row('kb', last?.bytes === null || last?.bytes === undefined ? null : r1(last.bytes / 1024), 'KB');
      for (const k of ['starts', 'log_reads']) row(k, warm.length ? Math.max(...warm.map(x => x[k])) : null, 'n');
    }
    out.push(...paintRows(t));
    const P = B.process, mins = loop.filter(x => x.at > t - win), past = loop.filter(x => !x.start), ls = mins.filter(x => !x.start), rss = rssLimit;
    // p99 only over a minute with enough ticks to have one (6000 a minute): a short first minute is no sample
    const p99 = ls.filter(x => x.count >= 1000).map(x => x.p99);
    const proc = (k, value, limit, unit, over = value !== null && value > limit) => out.push({ budget: k, route: null, value, limit, unit, over, judged: value !== null });
    proc('loop_p99_ms', p99.length ? r1(Math.max(...p99)) : null, P.loop_p99_ms, 'ms');
    proc('loop_max_ms', ls.length ? r1(Math.max(...ls.map(x => x.max))) : null, P.loop_max_ms, 'ms');
    proc('loop_over', past.length ? past.filter(x => x.at > t - P.loop_over_h * H).reduce((a, x) => a + x.over, 0) : null, P.loop_over_n, 'n');
    const m = mem.slice(-P.rss_samples);
    proc('rss_mb', mem.length ? Math.round(mem.at(-1).rss) : null, rss, 'MB', m.length === P.rss_samples && m.every(x => x.rss > rss));
    proc('lock_sleeps', mins.length ? mins.reduce((a, x) => a + x.sleeps, 0) : null, P.lock_sleeps, 'n');
    return out;
  }
  // one budget's value at t: open / still / clear its breach. An open breach has a still row each still_h, over or under (the restart
  // reads the value now, the worst and under_since back). The clear counts judged windows only (slow-now S1: a thin window counted as
  // under, so 24 h of them cleared a breach over all along): a judged window over resets it, a judged window under starts or advances it,
  // and a window that is not judged (no answer, or fewer than the open test needs) neither clears nor keeps, nor resets the clock.
  // over_now: this window is over (the strip's word reads it); any other window, a thin one too, makes it false. judged: this window judged it, so
  // its value is the value now (speedfix.mjs breachWords)
  function judge(v, t, at) {
    const b = open.get(v.budget), row = { budget: v.budget, route: v.route, value: v.value, limit: v.limit, unit: v.unit };
    const still = () => { if (t - b.last_still < B.alert.still_h * H) return; b.last_still = t; append({ ev: 'still', at, ...row, worst: b.worst, since: b.since, under_since: b.under_since ? new Date(b.under_since).toISOString() : null }); };
    if (v.over && !(waived.get(v.budget) > t)) {
      if (!b) { open.set(v.budget, { ...row, worst: v.value, since: at, under_since: null, last_still: t, last_over: t, over_now: true }); append({ ev: 'open', at, ...row, since: at }); }
      else { Object.assign(b, { value: v.value, worst: Math.max(b.worst, v.value), under_since: null, last_over: t, over_now: true }); still(); }
    } else if (b) {
      Object.assign(b, { over_now: false, judged: v.judged }); if (v.value === null) return;
      Object.assign(b, { value: v.value, under_since: v.judged ? b.under_since ?? t : b.under_since });
      if (v.judged && t - b.under_since >= B.alert.clear_h * H) { open.delete(v.budget); append({ ev: 'clear', at, ...row, since: b.since }); } else still();
    }
  }
  /** each minute (or the test's call): read and reset the loop histogram and the ticker's own and starved counts, sample memory, open /
   *  still / clear the breaches. feed (a test's): the minute's loop { count, p99, max, over } in place of this process's own, so a test
   *  judges the block it plants and not a loaded runner's own stalls (CI 47563610500: a 90 ms block's window read max 284 ms, 4 stalls) */
  function evaluate(feed) {
    check();
    // start: this process's first minute holds the module loads and the first fold of every log. The loop budgets do not judge it, as no count judges a path's first answer:
    // each restart (every update of Norn) read "slow: loop max ms" for window_min, and its few blocks were over loop_over_n for loop_over_h
    const t = now(), mu = o.memory ? o.memory() : process.memoryUsage(); rssLimit = (() => { try { return o.rssMb?.(); } catch { return null; } })() ?? B.process.rss_mb;   // the setting could not be read (a bad budget file): the budgets.json default holds until it can
    loop.push({ at: t, ...(feed ? { starved: 0, starved_max: 0, ...feed } : { start: evaluated === null, count: h.count, p99: h.count ? h.percentile(99) / 1e6 : 0, max: own.max, over: own.over, starved: starved.n, starved_max: starved.max }), sleeps: lockSleeps.n - sleeps0 });
    sleeps0 = lockSleeps.n; h.reset(); own = { max: 0, over: 0 }; starved = { n: 0, max: 0 };
    mem.push({ at: t, rss: mu.rss / 1048576, heap: mu.heapUsed / 1048576 });
    for (const a of [loop, mem]) while (a.length && a[0].at < t - B.process.loop_over_h * H) a.shift();
    for (const [k, xs] of ring) { while (xs.length && xs[0].at <= t - win) xs.shift(); if (!xs.length) ring.delete(k); }
    for (const [k, xs] of paints) { while (xs.length && xs[0].at <= t - B.paint.keep_h * H) xs.shift(); if (!xs.length) paints.delete(k); }
    const vs = values(t), at = new Date(t).toISOString();
    for (const v of vs) judge(v, t, at);
    // an event breach (event(): no budget row in values) clears the same way, clear_h after its last event
    const rows = new Set(vs.map(v => v.budget));
    for (const [k, b] of open) if (!rows.has(k) && t - b.last_over >= B.alert.clear_h * H) endEvent(k, b, at);
    evaluated = at;
    return vs;
  }
  // an event breach ends: its clear row holds what it was, without the watcher's own clocks
  function endEvent(k, b, at) { open.delete(k); const { last_still: _s, last_over: _o, ev: _e, at: _a, worst: _w, under_since: _u, over_now: _n, ...r } = b; append({ ...r, ev: 'clear', at }); }
  /** a breach that no budget row measures (the store's parity check: a mismatch is an event, not a value over a window): opens it, or
   *  keeps it open (a still each still_h); evaluate() clears it clear_h after its last event. row: { value, limit, unit, ...more } */
  function event(budget, row) {
    const t = now(), at = new Date(t).toISOString(), b = open.get(budget), r = { budget, route: null, ...row };
    if (waived.get(budget) > t) return;
    if (!b) { open.set(budget, { ...r, worst: r.value, since: at, under_since: null, last_still: t, last_over: t, over_now: eventOver(budget) }); append({ ev: 'open', at, ...r, since: at }); return; }
    Object.assign(b, { ...r, worst: Math.max(b.worst, r.value), last_over: t, over_now: eventOver(budget) });
    if (t - b.last_still >= B.alert.still_h * H) { b.last_still = t; append({ ev: 'still', at, ...r, worst: b.worst, since: b.since, under_since: null }); }
  }
  /** D2: the owner's "Waive 7 days" (routes/speed.mjs, its decision dec): the open breach is dropped and judged again at until; a still-over
   *  value opens it anew then. -> the waive row, or null when no breach of that name is open */
  function waive(budget, { until, by, dec, why }) {
    const b = open.get(budget); if (!b) return null;
    const row = { ev: 'waive', at: new Date(now()).toISOString(), budget, route: b.route ?? null, value: b.value, limit: b.limit, unit: b.unit, since: b.since, until, by, dec, why };
    waived.set(budget, Date.parse(until)); open.delete(budget); append(row);
    return row;
  }
  /** what the counts are made of, per judged route over the window (warm-ups left out, as in the counts): the top 10 start commands,
   *  log reads and other sync file reads, each with the number of times */
  function census(t) {
    const out = {};
    for (const [key, all] of ring) { const xs = all.filter(x => x.at > t - win && !x.warm);
      const c = { starts: top(xs.flatMap(x => x.cmds ?? []), 'cmd'), log_reads: top(xs.flatMap(x => x.logs ?? []), 'path'), sync_reads: top(xs.flatMap(x => x.sync ?? []), 'path') };
      if (c.starts.length || c.log_reads.length || c.sync_reads.length) out[key] = { answers: xs.length, ...c }; }
    return out;
  }
  // D3: the bench's rows (<meta>/local/dash-bench.jsonl, beside the breach log), re-read when their size changes. While the latest run is
  // younger than decay.fresh_h each decayed route is an event: each call keeps it open, evaluate() clears it clear_h after the last. A
  // newer run that judged the route and found nothing over ends it at once: one bad night is no alarm for a day more
  const bench = o.file ? benchFile(path.dirname(path.dirname(o.file))) : null; let benchSize = -1, benchRows = [], decayed = [];
  async function decay() {
    if (!bench) return [];
    try { const st = await fs.promises.stat(bench); if (st.size !== benchSize) { benchSize = st.size; benchRows = (await fs.promises.readFile(bench, 'utf8')).split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; /* a torn line: the rows around it stand */ } }); } }
    catch { benchSize = -1; benchRows = []; }   // no bench yet (or the file went): no verdict
    const t = now(); decayed = decayOf(benchRows).filter(d => t - Date.parse(d.run) < B.decay.fresh_h * H);
    for (const d of decayed) event(`decay ${d.route}`, { route: d.route, value: d.value, limit: d.limit, unit: d.unit, why: d.why, run: d.run });
    for (const j of judgeBench(benchRows)) { const k = `decay ${j.route}`, b = open.get(k); if (b && !j.hits.length && (j.timed || b.unit !== 'ms')) endEvent(k, b, new Date(t).toISOString()); }
    return decayed;
  }
  const timer = o.evalMs === 0 ? null : setInterval(() => decay().catch(() => []).then(() => evaluate()), o.evalMs ?? MIN); timer?.unref();
  /** S11c: each judged route's answers over the window, 304s among them: requests a minute are read here, not from a page stand-in */
  const answersView = t => [...ring].map(([route, all]) => { const xs = all.filter(x => x.at > t - win); return { route, n: xs.length, n_304: xs.filter(x => x.nm).length }; }).filter(x => x.n).sort((a, b) => b.n - a.n);
  const breaches = () => [...open.values()].map(({ last_still: _s, last_over: _o, ev: _e, at: _a, ...b }) => ({ ...b, under_since: b.under_since ? new Date(b.under_since).toISOString() : null }));
  /** the starved late ticks over loop_over_h: no breach, so a busy machine is seen without reading as Norn's own slowness */
  const starvedView = t => { const ls = loop.filter(x => x.at > t - B.process.loop_over_h * H); return { n: ls.reduce((a, x) => a + x.starved, 0), max_ms: ls.length ? r1(Math.max(...ls.map(x => x.starved_max))) : null, h: B.process.loop_over_h }; };
  /** D5: each tab's click-to-paint over keep_h (the window's p95 is its budget row): the day's figure beside the same tab's GET p95 */
  const paintView = t => [...paints].map(([tab, all]) => { const xs = all.filter(x => x.at > t - B.paint.keep_h * H).map(x => x.ms); return { tab, n: xs.length, p95_ms: r1(pct(xs, 0.95)) }; }).filter(p => p.n);
  /** the strip's word (slow-now S1, RM-b-22): 'slow' only for a time over NOW on a judged window (over_now: a route's p95 with
   *  min_answers answers past their warm-up, a loop budget its own over, an event breach while open but the daily bench's); an open breach that is not over
   *  now, a size and a count keep their row (breaches, GET /api/speed, the Inbox) and their clear clock, without the header word ("slow:"
   *  stood 6 days without a break: 24 h after any breach, with the value of the first cold answers after a restart; and read "slow: other
   *  2" for two log reads). worst: of the times over now the one furthest over its limit (leadOf); with none, null and state 'ok' */
  function strip() {
    const b = leadOf(breaches()), slow = !!b?.over_now && isTime(b);
    return { state: slow ? 'slow' : 'ok', worst: slow ? { budget: b.budget, route: b.route, value: b.value, worst: b.worst, limit: b.limit, unit: b.unit, since: b.since } : null };
  }
  /** D2: what the open breaches can name as their cause: the census and this process's own stalls over the window */
  const causes = () => { const t = now(); return { census: census(t), stalls: ownStalls.filter(s => s.t > t - win) }; };
  return { ready, check, step, answer, paint, evaluate, event, waive, decay, strip, breaches, causes, starved: () => starvedView(now()), flushed: () => writes,
    view: () => ({ ...strip(), evaluated_at: evaluated, file: o.file ?? null, file_lost: lost, file_error: readError, window_min: B.alert.window_min, budgets: values(now()), answers: answersView(now()), starved: starvedView(now()), paint: paintView(now()), census: census(now()), decay: decayed, open: breaches() }),
    stop: async () => { if (timer) clearInterval(timer); h.disable(); clearInterval(ticker); dc.unsubscribe('child_process', onSpawn); unpatchSync(); await writes; } };
}
