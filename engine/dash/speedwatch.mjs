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
import fs from 'node:fs';
import path from 'node:path';
import dc from 'node:diagnostics_channel';
import { syncBuiltinESMExports } from 'node:module';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { snap } from '../lib/fsnap.mjs';
import { lockSleeps } from '../lib/records.mjs';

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
const r1 = v => (v === null || v === undefined ? null : Math.round(v * 10) / 10);

/** the watcher. o: { file (the breach log, null = memory only), clock (ms, the test's), evalMs (0 = the caller evaluates),
 *  tickClock (the ticker's performance.now, the test's: it plants a stall of a known size where a loaded runner adds its own), cpuClock
 *  (this process's CPU ms, the test's: it plants whether a stall used CPU), memory (process.memoryUsage, the test's), stallMs, onStall(row), inFlight() (timing.recent: { url, t0, t1 }), rssMb() (the machine setting dash_memory_mb, read each minute; else budgets.json) } */
export function speedwatch(o = {}) {
  const B = BUDGETS, now = o.clock ?? Date.now, win = B.alert.window_min * MIN;
  const ring = new Map(), seen = new Set(), loop = [], mem = [], open = new Map(), waived = new Map(), steps = [];
  const h = monitorEventLoopDelay({ resolution: RES }); h.enable();
  let sleeps0 = lockSleeps.n, evaluated = null, writes = Promise.resolve(), lost = 0, readError = null, rssLimit = B.process.rss_mb;
  lockSleeps.dash = true;   // records.mjs counts a withLock sleep in this process from now on
  // the channel's message comes before spawn() sets the child's file and arguments: the name is read a microtask later
  const onSpawn = m => { const s = snap.getStore(); if (!s) return; s.starts = (s.starts ?? 0) + 1; const i = (s.cmds ??= []).push('?') - 1; queueMicrotask(() => { s.cmds[i] = cmdOf(m?.process) || '?'; }); };
  dc.subscribe('child_process', onSpawn); patchSync();
  const append = row => { if (!o.file) return; writes = writes.then(() => fs.promises.mkdir(path.dirname(o.file), { recursive: true }))
    .then(() => fs.promises.appendFile(o.file, JSON.stringify(row) + '\n')).catch(() => { lost++; }); };
  // on restart the open breaches and the waivers come back from the file (nothing in it is deleted)
  const ready = o.file ? fs.promises.readFile(o.file, 'utf8').then(t => { for (const l of t.split('\n')) { let r; try { r = JSON.parse(l); } catch { continue; }   // a torn last line (a crash mid-append): the rows before it stand
    const at = Date.parse(r.at), b = open.get(r.budget);   // an open row's value is its worst so far; a still row says the value now, the worst, since when it is judged under
    if (r.ev === 'open') open.set(r.budget, { ...r, worst: r.value, under_since: null, last_still: at, last_over: at });
    else if (r.ev === 'still' && b) Object.assign(b, { value: r.value, worst: Math.max(b.worst, r.value, r.worst || 0), under_since: r.under_since ? Date.parse(r.under_since) : null, last_still: at, last_over: r.under_since ? b.last_over : at });
    else if (r.ev === 'clear') open.delete(r.budget);
    else if (r.ev === 'waive') waived.set(r.budget, Date.parse(r.until)); } })
    .catch(e => { if (e.code !== 'ENOENT') readError = String(e.message).slice(0, 200); }) : Promise.resolve();   // no file: no breach yet; else /api/speed says the read failed

  // a stall: the loop ran late past stallMs since the last check; it names the requests in flight then (one of them blocked the loop, or
  // the box starved this process). Read on every request's start and end and each minute. Per check, not per minute: against the
  // minute's max a shorter stall later in the minute was never a row (RUN-b-1629). Not a second ELD histogram reset at each check: a
  // reset drops its next sample, and a request's check comes just before its handler blocks, so that stall was lost; a 10 ms tick of
  // our own keeps the worst lateness since the last check instead. The same tick counts loop_over: each tick later than loop_over_ms is
  // one stall, as one is one stall row. Not the minute histogram's count past a percentile: its ladder steps halve, so 2 stalls in a few
  // dozen ticks read as 3 or 4 and a 300 ms block with one stall of a loaded runner's own was past loop_over_n (CI 47351483105).
  // D1: each tick reads this process's CPU too. A tick late past loop_over_ms is our own block when the process ran for at least half
  // the lateness (a sync build, a spawn, GC: the thread was busy); with less, the thread waited for the CPU, which the machine's other
  // work held (92 % of the stalls behind the 64 h always-on alert named no request). Only own ticks feed loop_max_ms and loop_over;
  // starved ones are counted apart. A wait that uses no CPU in our own code (Atomics.wait, a sync read of a slow disk) reads as starved
  const tick = o.tickClock ?? (() => performance.now()), cpu = o.cpuClock ?? (() => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; });
  let late = null, own = { max: 0, over: 0 }, starved = { n: 0, max: 0 }, tickAt = tick(), cpuAt = cpu(), checkedAt = performance.now();
  const ticker = setInterval(() => { const t = tick(), c = cpu(), l = t - tickAt - RES, used = c - cpuAt, mine = l <= B.process.loop_over_ms || used >= l / 2; tickAt = t; cpuAt = c;
    if (l > (late?.ms ?? 0)) late = { ms: l, cpu: used, mine };
    if (mine) { own.max = Math.max(own.max, l); if (l > B.process.loop_over_ms) own.over++; } else { starved.n++; starved.max = Math.max(starved.max, l); } }, RES); ticker.unref();
  // a span ran in the stall's window long enough to be its cause: a request (inFlight) or a refresher step (step())
  function check() {
    const s = late, ms = s?.ms ?? 0, t = performance.now(), from = checkedAt - ms - 50; checkedAt = t; late = null;
    if (ms <= (o.stallMs ?? 250)) return;
    const near = r => (r.t1 ?? t) >= from && (r.t1 ?? t) - r.t0 >= ms / 2, names = xs => [...new Set(xs)].slice(0, 10);
    o.onStall?.({ at: new Date(now()).toISOString(), ms: Math.round(ms), cpu_ms: Math.round(s.cpu), starved: !s.mine,
      requests: names((o.inFlight?.() ?? []).filter(near).map(r => r.url)), steps: names(steps.filter(near).map(x => x.name)) });
  }
  /** run one refresher step (fn) under its name: a stall in its span (its sync part, or until its promise settles) names it */
  function step(name, fn) {
    const x = { name, t0: performance.now(), t1: null }, done = () => { x.t1 = performance.now(); };
    steps.push(x); if (steps.length > 50) steps.shift();
    try { const r = fn(); if (typeof r?.then === 'function') r.then(done, done); else done(); return r; } catch (e) { done(); throw e; }
  }
  /** one answer of a judged route (key from routeKey; path: its pathname, as `other` holds many) */
  function answer(key, a, path = key) {
    if (!key) return;
    if (!seen.has(path)) { seen.add(path); a = { ...a, warm: true }; }   // a path's first answer warms up (module loads, first folds): no count judged
    const xs = ring.get(key) ?? []; xs.push({ at: now(), ...a }); ring.set(key, xs);
  }
  const lim = (key, k) => B.routes[key]?.now?.[k] ?? B.routes[key]?.[k];
  // every budget with its value over the window: { budget, route, value, limit, unit, over }
  function values(t) {
    const out = [];
    for (const key of Object.keys(B.routes)) {
      const xs = (ring.get(key) ?? []).filter(x => x.at > t - win), warm = xs.filter(x => !x.warm), last = xs.at(-1);
      const row = (k, value, unit, limit = lim(key, k), over = value !== null && limit !== undefined && value > limit) => out.push({ budget: `${key} ${k}`, route: key, value, limit: limit ?? null, unit, over });
      const p95 = pct(xs.map(x => x.ms), 0.95);
      row('p95_ms', r1(p95), 'ms', lim(key, 'p95_ms'), p95 !== null && xs.length >= B.alert.min_answers && p95 > lim(key, 'p95_ms'));
      const slow = xs.filter(x => x.ms > lim(key, 'max_ms')).length;
      row('max_ms', xs.length ? r1(Math.max(...xs.map(x => x.ms))) : null, 'ms', lim(key, 'max_ms'), slow >= B.alert.over_max_n);
      row('kb', last?.bytes === null || last?.bytes === undefined ? null : r1(last.bytes / 1024), 'KB');
      for (const k of ['starts', 'log_reads']) row(k, warm.length ? Math.max(...warm.map(x => x[k])) : null, 'n');
    }
    const P = B.process, ls = loop.filter(x => x.at > t - win), rss = rssLimit;
    // p99 only over a minute with enough ticks to have one (6000 a minute): a short first minute is no sample
    const p99 = ls.filter(x => x.count >= 1000).map(x => x.p99);
    const proc = (k, value, limit, unit, over = value !== null && value > limit) => out.push({ budget: k, route: null, value, limit, unit, over });
    proc('loop_p99_ms', p99.length ? r1(Math.max(...p99)) : null, P.loop_p99_ms, 'ms');
    proc('loop_max_ms', ls.length ? r1(Math.max(...ls.map(x => x.max))) : null, P.loop_max_ms, 'ms');
    proc('loop_over', loop.length ? loop.filter(x => x.at > t - P.loop_over_h * H).reduce((a, x) => a + x.over, 0) : null, P.loop_over_n, 'n');
    const m = mem.slice(-P.rss_samples);
    proc('rss_mb', mem.length ? Math.round(mem.at(-1).rss) : null, rss, 'MB', m.length === P.rss_samples && m.every(x => x.rss > rss));
    proc('lock_sleeps', ls.length ? ls.reduce((a, x) => a + x.sleeps, 0) : null, P.lock_sleeps, 'n');
    return out;
  }
  // one budget's value at t: open / still / clear its breach. An open breach has a still row each still_h, over or judged under (the
  // restart reads the value now, the worst and under_since back); the clear counts judged windows only: a value of null (no answer in
  // the window) neither clears nor keeps it
  function judge(v, t, at) {
    const b = open.get(v.budget), row = { budget: v.budget, route: v.route, value: v.value, limit: v.limit, unit: v.unit };
    const still = () => { if (t - b.last_still < B.alert.still_h * H) return; b.last_still = t; append({ ev: 'still', at, ...row, worst: b.worst, since: b.since, under_since: b.under_since ? new Date(b.under_since).toISOString() : null }); };
    if (v.over && !(waived.get(v.budget) > t)) {
      if (!b) { open.set(v.budget, { ...row, worst: v.value, since: at, under_since: null, last_still: t, last_over: t }); append({ ev: 'open', at, ...row, since: at }); }
      else { Object.assign(b, { value: v.value, worst: Math.max(b.worst, v.value), under_since: null, last_over: t }); still(); }
    } else if (b && v.value !== null) {
      Object.assign(b, { value: v.value, under_since: b.under_since ?? t });
      if (t - b.under_since >= B.alert.clear_h * H) { open.delete(v.budget); append({ ev: 'clear', at, ...row, since: b.since }); } else still();
    }
  }
  /** each minute (or the test's call): read and reset the loop histogram and the ticker's own and starved counts, sample memory, open /
   *  still / clear the breaches. feed (a test's): the minute's loop { count, p99, max, over } in place of this process's own, so a test
   *  judges the block it plants and not a loaded runner's own stalls (CI 47563610500: a 90 ms block's window read max 284 ms, 4 stalls) */
  function evaluate(feed) {
    check();
    const t = now(), mu = o.memory ? o.memory() : process.memoryUsage(); rssLimit = (() => { try { return o.rssMb?.(); } catch { return null; } })() ?? B.process.rss_mb;   // the setting could not be read (a bad budget file): the budgets.json default holds until it can
    loop.push({ at: t, ...(feed ? { starved: 0, starved_max: 0, ...feed } : { count: h.count, p99: h.count ? h.percentile(99) / 1e6 : 0, max: own.max, over: own.over, starved: starved.n, starved_max: starved.max }), sleeps: lockSleeps.n - sleeps0 });
    sleeps0 = lockSleeps.n; h.reset(); own = { max: 0, over: 0 }; starved = { n: 0, max: 0 };
    mem.push({ at: t, rss: mu.rss / 1048576, heap: mu.heapUsed / 1048576 });
    for (const a of [loop, mem]) while (a.length && a[0].at < t - B.process.loop_over_h * H) a.shift();
    for (const [k, xs] of ring) { while (xs.length && xs[0].at <= t - win) xs.shift(); if (!xs.length) ring.delete(k); }
    const vs = values(t), at = new Date(t).toISOString();
    for (const v of vs) judge(v, t, at);
    // an event breach (event(): no budget row in values) clears the same way, clear_h after its last event
    const rows = new Set(vs.map(v => v.budget));
    for (const [k, b] of open) if (!rows.has(k) && t - b.last_over >= B.alert.clear_h * H) { open.delete(k); const { last_still: _s, last_over: _o, ev: _e, at: _a, worst: _w, under_since: _u, ...r } = b; append({ ...r, ev: 'clear', at }); }
    evaluated = at;
    return vs;
  }
  /** a breach that no budget row measures (the store's parity check: a mismatch is an event, not a value over a window): opens it, or
   *  keeps it open (a still each still_h); evaluate() clears it clear_h after its last event. row: { value, limit, unit, ...more } */
  function event(budget, row) {
    const t = now(), at = new Date(t).toISOString(), b = open.get(budget), r = { budget, route: null, ...row };
    if (waived.get(budget) > t) return;
    if (!b) { open.set(budget, { ...r, worst: r.value, since: at, under_since: null, last_still: t, last_over: t }); append({ ev: 'open', at, ...r, since: at }); return; }
    Object.assign(b, { ...r, worst: Math.max(b.worst, r.value), last_over: t });
    if (t - b.last_still >= B.alert.still_h * H) { b.last_still = t; append({ ev: 'still', at, ...r, worst: b.worst, since: b.since, under_since: null }); }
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
  const timer = o.evalMs === 0 ? null : setInterval(evaluate, o.evalMs ?? MIN); timer?.unref();
  const breaches = () => [...open.values()].map(({ last_still: _s, last_over: _o, ev: _e, at: _a, ...b }) => ({ ...b, under_since: b.under_since ? new Date(b.under_since).toISOString() : null }));
  /** the starved late ticks over loop_over_h: no breach, so a busy machine is seen without reading as Norn's own slowness */
  const starvedView = t => { const ls = loop.filter(x => x.at > t - B.process.loop_over_h * H); return { n: ls.reduce((a, x) => a + x.starved, 0), max_ms: ls.length ? r1(Math.max(...ls.map(x => x.starved_max))) : null, h: B.process.loop_over_h }; };
  /** the strip's word: the open breach furthest over its limit */
  function strip() {
    const bs = breaches(), ratio = b => (b.limit ? b.value / b.limit : b.value > 0 ? Infinity : 0);
    const worst = bs.sort((a, b) => ratio(b) - ratio(a))[0];
    return { state: bs.length ? 'slow' : 'ok', worst: worst ? { budget: worst.budget, route: worst.route, value: worst.value, worst: worst.worst, limit: worst.limit, unit: worst.unit, since: worst.since } : null };
  }
  return { ready, check, step, answer, evaluate, event, strip, breaches, flushed: () => writes,
    view: () => ({ ...strip(), evaluated_at: evaluated, file: o.file ?? null, file_lost: lost, file_error: readError, window_min: B.alert.window_min, budgets: values(now()), starved: starvedView(now()), census: census(now()), open: breaches() }),
    stop: async () => { if (timer) clearInterval(timer); h.disable(); clearInterval(ticker); dc.unsubscribe('child_process', onSpawn); unpatchSync(); await writes; } };
}
