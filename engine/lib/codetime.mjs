// code-heat S1 (PLAN-code-heat 1): where the time goes. `norn dash` samples its own call stacks with V8's sampling profiler
// (Node's v8.startCpuProfile at a set interval: Node 26), started right after the call counters' (codeuse.mjs countServer) and under
// the same rule (useHome: never a test, a fixture, a temporary state or a lane worktree's engine; policy.code.use false turns both
// off). Every 15 minutes and once at the exit: the current profile stops. Only a profile with a JavaScript sample outside the
// take's own stack (under the root or elsewhere) writes a line to <home state>/code/time/spool/<YYYYMMDD>-<HHMM>.jsonl.
// codetimestore.mjs folds the spool into day files and reads those (`norn code time`; the contract: docs/code-time.md).
// Why not a node:inspector session with Profiler.stop + Profiler.start per take (the plan's first design): when a profiler's last
// profile stops, V8 drops its code map, and the next start walks the whole heap. Measured (NOTES-S1): Profiler.start 16 ms at a 5 MB
// heap, 135 ms at 142 MB, 315 ms at 390 MB, 145 to 190 ms on the fixture dashboard - a stall of the server every 15 minutes, over
// the 100 ms allowed. A profile started while another runs costs 0.1 ms at a 286 MB heap, so the takes overlap and nothing restarts.
// The gate (the rule of codeuse.mjs USE: on against off within max(5 %, 10 ms)), measured with this module's own timeServer at
// interval_us 10000 (NOTES-S1; Node 26.14, Windows 11, 2 December 2026). ONE fixture dashboard that counts with blocks serves 30 pairs
// of 90-request blocks, timeServer on against off in the order ABBA, its start and stop outside the timed part. Inside = the upper
// end of the 95 % range of the paired difference is at or under the limit. As the live dashboard runs (normal priority): -18.9 ms on
// 1,407.4 ms (-1.3 %, range -5.5 % to +2.8 %; upper end 39.1 ms, limit 70.4 ms). With the measuring process above normal priority,
// so that other processes' load does not stretch a block: -5.1 ms on 732.1 ms (-0.7 %, range -2.7 % to +1.3 %) and -7.2 ms on
// 638.8 ms (-1.1 %, range -5.2 % to +2.9 %). Inside, all three. Two earlier runs at normal priority fell on a saturated machine
// (blocks of 2.2 s and 3.4 s): their standard error was 11 % and 13 % of a block, so they settle nothing either way.
// One take after 15 minutes on the fixture dashboard, by the clock (NOTES-S1). In one turn the first take stalled the server for
// 212.8 ms (the stop 44.8 ms, the parse 10.6 ms, then 157 ms for the compaction, the first read of 61 source files and the append):
// OVER the 100 ms a take may stall. So the timer's take has two turns (timeServer). Measured at normal priority with the machine
// at 23 % CPU (81,453 samples, a text of 1.35 MB, a line of 20.3 KB): the timer's turn 52.8 ms (the next profile's start 0.1 ms,
// the stop 31.2 ms, the parse 12.8 ms), then the 58 new sources one per round of the event loop (the longest round 3.1 ms), then
// the second turn 50.5 ms (the compaction and the first append). With the measuring process above normal priority: 12.9 ms,
// 0.6 ms, 7.6 ms. Both turns under 100 ms. NOT on a saturated machine: there the timer's turn (the same code) took 491.8 ms and
// the second 293.7 ms, in a run where the use line's own take took 3.8 s against its 0.4 s of the run above.
// The definitions (PLAN 1.2). A sample is the call stack at one moment, worth its own time delta (the microseconds since the sample
// before it), so the samples add up to the wall time. self of a function = the samples whose top frame it is; total = the samples that
// have it anywhere on the stack, once per sample (a recursive function is not counted twice); a line's time = its function's self
// split by V8's positionTicks. idle, gc and program are V8's (idle), (garbage collector) and (program); other = top frames outside the
// home project's root (Node's own code); own = top frames under it; wall = idle + gc + program + other + own.
// The line holds paths under the root, function names, line numbers and microseconds. Never a stack, the node tree, an argument, a
// value, a request URL or a path outside the root: V8's call frames hold a name, a URL, a line and a column, nothing else. (A
// regular expression's frame is named by its source; it has no URL, so its time is in other_us and its name is dropped.)
// This module opens no node:inspector session: the profile comes from node:v8, the sources from the files (sourceOf).
// The numbers are "time while the call counters are on" (counted: true): a dashboard that is timed is counted with blocks, and block
// counters slow a tight loop (PLAN 0). The profiler starts before the dashboard serves: one started after a function ran hot credits
// an inlined function's time to its caller (PLAN 0, "start order").
// code-heat S4: the other processes (timeProcess). The supervisor (supervisor.mjs, exit-watch.mjs) and the short-lived kinds (cli,
// hook, tick: norn.mjs) hold one profile for the whole process from the entry, right after countProcess, and write at most one line at the
// exit with load_ms (the module load before the session, which no profile holds). In cli, hook and tick the counters run at function
// level, so a run is counted OR timed, never both (PLAN 0, "counted and timed": function-level counting made a tight loop 12 to 15
// times slower and the profile gave its function 43 % of its time). The supervisor counts with blocks: both, the line counted: true.
// The gate per kind (`node tools/s4-gate.mjs <worktree> <kind> 40`, state/norn/notes/code-heat; NOTES-S4; Node 26.14, Windows 11,
// 3 December 2026, a shared machine): 40 interleaved runs per cell of the real entry, spawn to exit, on a layout the rule passes; off =
// neither counted nor timed, on = timed every run. One in N costs d / N on average (an untimed run only draws). N = the smallest of
// 1, 2, 4, 8, 16, 32 with the upper end of d's 95 % range (d + 1.96 se), over N, within max(5 %, 10 ms) of off:
//   cli  (`norn help`):            off 1,213.3 ms (sd 312.5), on 1,331.4 (sd 309.7): d +118.1 ms (+9.7 %, se 69.6, upper 254.4), limit 60.7 -> 8 (by the mean alone 2)
//   hook (`norn scope check`):     off   874.3 ms (sd 114.4), on   956.8 (sd 127.5): d  +82.5 ms (+9.4 %, se 27.1, upper 135.6), limit 43.7 -> 4 (mean 2)
//   tick (`norn tick`, new state): off 3,334.9 ms (sd 797.2), on 3,518.4 (sd 688.5): d +183.5 ms (+5.5 %, se 166.5, upper 509.9), limit 166.7 -> 4 (mean 2)
//   supervisor (exit-watch.mjs over a 2 s CLI, both cells counted): off 2,584.1 ms (sd 183.0), on 2,624.5 (sd 164.9): d +40.4 ms
//     (+1.6 %, se 39.0, upper 116.7), limit 129.2 -> 1. A real run lasts minutes: its limit is seconds.
// hook, both measures together (S4-SHARE, DEC-a-927: counting and timing share the one budget; NOTES-S4-SHARE): the same 40 runs, the
// on runs counted every run and timed every run in turn (HEAT_SPLIT=1); cost at count U, time N = dc / U + dt / N (a run is one or
// the other): off 483.2 ms (sd 49.9), counted dc +28.2 (se 12.9), timed dt +51.8 (se 13.6), limit 24.2. count 4 time 4: 20.0, upper
// 29.2 (over); count 8 time 4: 16.5, upper 23.9 -> counted one in 8 (USE), timed one in 4. A cell of the real mix at 4 and 4
// (HEAT_BOTH=1, off 858.8): d +26.2 ms (limit 42.9), upper 87.9: that cell's se is never divided by N, so its upper cannot get inside.
// After hook-cost S1's two caches (codeuse.mjs; NOTES-S1 of hook-cost, 7 December 2026; the gate's layout now two projects, the caches
// warm): off 464.8 ms (sd 63.4), dc +22.3 (se 15.0), dt +44.3 (se 14.6), limit 23.2; count 4 time 4: 16.7, upper 26.9 (over); count 8
// time 4: 13.9, upper 21.9 -> the rates stay. The parts the caches cut, in the engine: the rule 3.63 -> 1.18 ms, the sources 2.05 -> 0.66.
// The short kinds sample at 1 ms: the tick at 10 ms was no cheaper (+260.3 ms, se 360.8, 20 runs). A first tick gate without reaping
// the tick's detached children (`norn slop daily` on a new state) read +5.8 s (+73 %): they piled up under the next runs.
// A supervisor's one profile grows with its run: about 96 samples a second at 10 ms (S1: 81,453 samples and a 1.35 MB text in 15
// minutes, its stop 31 ms and parse 13 ms), so a run of an hour stops and parses a profile of about 5 MB at its exit.
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { USE, useHome, slotFile, srcCache } from './codeuse.mjs';

// every: one run in N is timed (its line has w: N); interval_us: the sampling interval asked of V8 (Windows gives about 96 samples a
// second at 10000, one per 1.6 ms at 1000). max_fns / max_lines: the bounds of one line. A kind with no row is not timed ("not
// measured"). The short kinds sample every 1 ms: a timed `norn help` holds 89 ms after its load, 9 samples at 10 ms. Their N and the
// supervisor's are S4's gate (the header, NOTES-S4).
export const TIME = { v: 1, dash_interval_ms: 900000, max_fns: 400, max_lines: 2000, kinds: { dash: { every: 1, interval_us: 10000 },
  supervisor: { every: 1, interval_us: 10000 }, cli: { every: 8, interval_us: 1000 }, hook: { every: 4, interval_us: 1000 }, tick: { every: 4, interval_us: 1000 } } };
export const timeDir = state => path.join(state, 'code', 'time');
// one line is one append: under 64 KB with its head. The fold (codetimestore.mjs foldTime) owns the spool: it removes each slot it folded.
const LINE_BYTES = 64 * 1024, HEAD_BYTES = 512;
const V8_OWN = { '(idle)': 'idle_us', '(garbage collector)': 'gc_us', '(program)': 'program_us' };
const fold = u => (process.platform === 'win32' ? u.toLowerCase() : u), ME = fold(import.meta.url);

// Node writes a call frame's name and url into the profile's text as they are, unescaped, and V8 names a regular expression's code
// "RegExp: <source>": one sampled expression with a backslash or a quote makes the whole text no JSON. Node's own HTTP token check is
// such an expression, so the 2-, 5- and 15-minute profiles of the fixture dashboard were all lost at the parse (NOTES-S1). The text
// holds no other string, so each call frame is written again with its two strings as JSON before the parse (4 ms on 1.4 MB).
const FRAME = /"callFrame":\{"functionName":"(.*?)","lineNumber":(-?\d+),"columnNumber":(-?\d+),"scriptId":(\d+),"url":"(.*?)"\}/gs;
/** the text of v8.startCpuProfile's stop() -> the profile (the shape of Profiler.stop's `profile`) */
export const parseProfile = text => JSON.parse(text.replace(FRAME, (_, name, line, col, id, url) => `"callFrame":{"functionName":${JSON.stringify(name)},"lineNumber":${line},"columnNumber":${col},"scriptId":${id},"url":${JSON.stringify(url)}}`));

/** a script's executed source -> { len, sha } (UTF-16 units, sha1 of the UTF-8 text, a leading BOM dropped): the file's text when the
 *  file is older than the process, so unchanged since it was loaded, through cache (codeuse.mjs srcCache: the home state's sha cache,
 *  shared with the call counter; a file unchanged since an earlier process is stat'ed, not read). Else {}: the text on disk is not the
 *  text that ran, and the fold then keeps the file's totals only. V8 is not asked for the old text as codeuse.mjs asks it:
 *  Debugger.enable stalled the fixture dashboard for 397 to 533 ms the first time and 37 to 70 ms after (NOTES-S1), and the fold
 *  drops another content's functions anyway. */
export function sourceOf(url, born = performance.timeOrigin, cache = srcCache(null)) {
  try { return cache.of(fileURLToPath(url), born) ?? {}; } catch { return {}; /* no file URL, or the file is gone: no content to name */ }
}

/** one V8 CPU profile (Profiler.stop's `profile`) -> the line's measured part { wall_us, idle_us, gc_us, program_us, other_us, own_us,
 *  rest_us, files: { <path under rootUrl>: { len, sha, f: [[name, line, self_us, total_us]], l: [[line, self_us]] } } }, or null when
 *  no sampled stack holds JavaScript outside the take. V8 can sample (program) even while the server is idle, and samples the
 *  caller of each start. Once a stack qualifies, keep all time, including (program), (garbage collector) and the take itself.
 *  Bounded: the max_fns functions with the most self (then total) and the max_lines lines with the most time, then under 64 KB (lines
 *  halve first, then functions). rest_us = the own time the line places on no source line: the self of the functions cut and the time
 *  of the lines cut. A sample without positionTicks counts on its function's first line. src(scriptId, url) -> { len, sha } of the
 *  executed source. */
export function compactProfile(profile, rootUrl, src = () => ({})) {
  const root = fold(rootUrl.endsWith('/') ? rootUrl : rootUrl + '/'), byId = new Map(), parent = new Map(), fns = new Map(), seenNode = new Map();
  for (const n of profile.nodes) { byId.set(n.id, n); for (const c of n.children || []) parent.set(c, n.id); }
  // A script can have an id but no URL (eval). V8's synthetic frames and native leaves are not scripts.
  const of = id => {
    if (seenNode.has(id)) return seenNode.get(id);
    const c = byId.get(id).callFrame, u = fold(c.url || ''), v8 = u ? null : V8_OWN[c.functionName];
    const x = { fn: null, mine: u === ME, v8, js: !!u || (!v8 && c.functionName !== '(root)' && Number(c.scriptId) > 0) };
    if (u.startsWith(root)) {
      const file = decodeURIComponent(c.url.slice(root.length)), name = c.functionName || (c.lineNumber === 0 && c.columnNumber === 0 ? '(module)' : '(anonymous)'), k = `${file}\n${name}\n${c.lineNumber}`;
      x.fn = fns.get(k) || fns.set(k, { file, name, line: c.lineNumber + 1, id: c.scriptId, url: c.url, self: 0, total: 0, lines: new Map() }).get(k);
    }
    seenNode.set(id, x);
    return x;
  };
  const worth = new Map(), d = profile.timeDeltas || [], m = { wall_us: 0, idle_us: 0, gc_us: 0, program_us: 0, other_us: 0, own_us: 0 };
  for (let i = 0; i < profile.samples.length; i++) { const id = profile.samples[i]; worth.set(id, (worth.get(id) || 0) + Math.max(0, d[i] || 0)); }
  let sampledJS = false;
  for (const [id, us] of worth) {
    const n = byId.get(id), top = of(id), on = new Set();
    let mine = false, js = false;
    m.wall_us += us; m[top.v8 || (top.fn ? 'own_us' : 'other_us')] += us;
    for (let x = id; x !== undefined; x = parent.get(x)) { const o = of(x); mine ||= o.mine; js ||= o.js; if (o.fn && !on.has(o.fn)) { on.add(o.fn); o.fn.total += us; } }
    if (js && !mine) sampledJS = true;
    if (!top.fn) continue;
    const ticks = n.positionTicks || [], hits = ticks.reduce((s, t) => s + t.ticks, 0), L = top.fn.lines;
    top.fn.self += us;
    if (!hits) L.set(top.fn.line, (L.get(top.fn.line) || 0) + us);
    for (const t of ticks) L.set(t.line, (L.get(t.line) || 0) + us * t.ticks / hits);
  }
  if (!sampledJS) return null;
  const all = [...fns.values()].filter(f => f.total > 0).sort((a, b) => b.self - a.self || b.total - a.total);
  const cut = (nf, nl) => {
    const kept = all.slice(0, nf), lines = kept.flatMap(f => [...f.lines].map(([line, us]) => ({ file: f.file, line, us }))).sort((a, b) => b.us - a.us), files = {};
    const rest = all.slice(nf).reduce((s, f) => s + f.self, 0) + lines.slice(nl).reduce((s, l) => s + l.us, 0);
    for (const f of kept) (files[f.file] ??= { ...src(f.id, f.url), f: [], l: new Map() }).f.push([f.name, f.line, Math.round(f.self), Math.round(f.total)]);
    for (const l of lines.slice(0, nl)) { const F = files[l.file].l; F.set(l.line, (F.get(l.line) || 0) + l.us); }   // two functions on one dense line add up
    for (const F of Object.values(files)) F.l = [...F.l].map(([line, us]) => [line, Math.round(us)]).filter(r => r[1] > 0).sort((a, b) => a[0] - b[0]);
    return { rest_us: Math.round(rest), files };
  };
  let nf = TIME.max_fns, nl = TIME.max_lines, out = cut(nf, nl);
  while (nf && JSON.stringify(out.files).length > LINE_BYTES - HEAD_BYTES) { if (nl) nl >>= 1; else nf >>= 1; out = cut(nf, nl); }
  return { ...m, ...out };
}

/** one append of the line to <state>/code/time/spool/<slot>.jsonl; makes the folder; never throws (a timing error never fails the
 *  server) -> the file | null */
export function handOverTime(state, line) {
  try {
    const dir = path.join(timeDir(state), 'spool'), f = path.join(dir, path.basename(slotFile(state, line.at)));
    fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(f, JSON.stringify(line) + '\n');
    return f;
  } catch { return null; /* no folder or no write: this profile is lost, the server goes on */ }
}

const round = () => new Promise(r => setImmediate(r));   // the event loop's next round

// the profiler, running from now on: take(last) -> the profile since the last take | null; read(profile): its sources, one per
// round; compact(profile) -> the line's measured part | null
function sampler({ root, state, interval_us }) {
  const known = new Map(), cache = srcCache(state), rootUrl = pathToFileURL(root).href + '/', under = fold(rootUrl), begin = () => v8.startCpuProfile({ sampleInterval: interval_us / 1000 });
  let cur = begin();
  // the executed source, read once per script: a script named while its file was unchanged keeps that name when the file changes later
  const src = (id, url) => known.get(id) || known.set(id, sourceOf(url, undefined, cache)).get(id);
  return {
    // the next profile starts BEFORE this one stops, so V8's profiler never stops between takes (the few microseconds both hold count twice)
    take(last) {
      const next = last ? null : begin(), text = cur?.stop();
      cur = next;
      return text ? parseProfile(text) : null;
    },
    // every script of the profile under the root that no take has named yet, one per round of the event loop: the server serves in
    // between. On the thread, not through fs.promises: Node's code for a promised read runs with no frame of this module on the
    // stack, so a sample that falls there is busy time of the next interval (an idle one then wrote a line in 4 runs of 11: NOTES-S1)
    async read(profile) { for (const { callFrame: c } of profile.nodes) if (!known.has(c.scriptId) && fold(c.url || '').startsWith(under)) { await round(); src(c.scriptId, c.url); } },
    // a script read() did not name is read here (the exit, where no later turn comes); then the sha cache is written once, if it learned
    compact: profile => { try { return compactProfile(profile, rootUrl, src); } finally { cache.save(); } },
    end() { cur?.stop(); cur = null; },
  };
}

/** norn dash, right after countServer: when the rule gives a home, the profiler runs from now on; every dash_interval_ms (unref'd)
 *  and once at the exit (or stop) the profile since the last take is written if compactProfile returns a line. counted = the call
 *  counters are on in this process (countServer's answer) -> { timing, why, stop() }
 *  The timer's take has two turns, so the server stalls for neither longer than its part: (1) the next profile starts, this one
 *  stops and is parsed; then its new sources are read, one per round of the event loop (the first take read 61 files in its one
 *  turn: 157 ms, NOTES-S1); (2) a round later it is compacted and appended. The exit and stop() have no later turn: they write
 *  what is held, then the last take, at once. */
export function timeServer({ env = process.env, argv = [], rand = Math.random, counted = true } = {}) {
  const off = why => ({ timing: false, why, stop() {} }), { every, interval_us } = TIME.kinds.dash;
  let home, s;
  try {
    if (every > 1 && !(rand() < 1 / every)) return off(`not drawn (one run in ${every})`);   // the draw first: an untimed run reads no file
    if (!(v8.startCpuProfile?.length > 0)) return off('this Node cannot start a CPU profile at a set interval (v8.startCpuProfile with options: Node 26)');
    home = useHome(env, argv);
    if (!home) return off('the rule of code use gives no home project (codeuse.mjs useHome)');
    s = sampler({ root: home.root, state: home.state, interval_us });
  } catch (e) { return off('not timed: ' + e.message); }
  const held = [];   // the timer's profiles whose line is not written yet, oldest first: { at, profile }
  let reads = Promise.resolve();   // their source reads, one profile after the other, so the lines keep the takes' order
  const write = h => { try { const m = s.compact(h.profile); if (m) handOverTime(home.state, { v: TIME.v, src: 'node', kind: 'dash', cmd: 'dash', at: h.at, w: every, interval_us, counted, ...m }); } catch { /* never fails the server */ } };
  const taken = last => { try { const at = Date.now(), profile = s.take(last); return profile && { at, profile }; } catch { return null; /* this profile is lost, the server goes on */ } };
  // the second turn: a profile the exit already wrote is no longer held, and is not written twice
  const later = h => { const i = held.indexOf(h); if (i >= 0) { held.splice(i, 1); write(h); } };
  // the first turn; the second comes a round after the last source (a take that names no new source would else wait for nothing)
  const tick = () => { const h = taken(false); if (h) { held.push(h); reads = reads.then(() => s.read(h.profile)).catch(() => { /* what was not read is read at the write */ }).then(round).then(() => later(h)); } };
  const flush = () => { for (const h of held.splice(0)) write(h); const h = taken(true); if (h) write(h); };
  const timer = setInterval(tick, TIME.dash_interval_ms);
  timer.unref(); process.on('exit', flush);
  return { timing: true, why: 'timing for ' + home.name, stop() { clearInterval(timer); process.off('exit', flush); flush(); s.end(); } };
}

/** the draw of a short-lived kind -> { p, w }: p = the chance this run is timed, w = the runs its line stands for. Where a run is
 *  counted or timed (blocks off), only an uncounted run draws, so it draws with p = 1 / (N (1 - 1/U)) (U: one in U counted) and one
 *  run in N of ALL runs is timed: w = N. A p over 1 is cut to 1 and w is then 1 / (1 - 1/U), the uncounted share's inverse. */
export function drawOf(kind) {
  const N = TIME.kinds[kind].every, U = USE.kinds[kind]?.every ?? 1, either = USE.kinds[kind]?.blocks === false && U > 1;
  if (!either) return { p: 1 / N, w: N };
  const p = 1 / (N * (1 - 1 / U));
  return p < 1 ? { p, w: N } : { p: 1, w: U / (U - 1) };
}

// why this run is not timed, cheapest first (the draw before any file read) -> { why } | { home, w }
function admitted(kind, counted, env, argv, rand) {
  if (!TIME.kinds[kind]) return { why: 'not measured: the profiler costs more than the gate allows' };
  if (counted && USE.kinds[kind]?.blocks === false) return { why: 'counted: a run of a kind counted at function level is counted or timed, never both' };
  const { p, w } = drawOf(kind);
  if (p < 1 && !(rand() < p)) return { why: `not drawn (one run in ${TIME.kinds[kind].every})` };
  if (!(v8.startCpuProfile?.length > 0)) return { why: 'this Node cannot start a CPU profile at a set interval (v8.startCpuProfile with options: Node 26)' };
  const home = useHome(env, argv);
  return home ? { home, w } : { why: 'the rule of code use gives no home project (codeuse.mjs useHome)' };
}

/** at an entry, right after countProcess (counted: its answer's counting): one profile for the whole process when the kind has a row,
 *  the run is not counted where counting is at function level, the draw falls and the rule passes; at most one line at the exit (prepended
 *  to the exit listeners, so the use line's own take is not in it; never throws, never changes the exit code) -> { timing, why }.
 *  load_ms = the milliseconds from the process start to the session's start (the module load: no profile holds it). */
export function timeProcess({ kind, cmd, counted = false, env = process.env, argv = process.argv.slice(2), rand = Math.random }) {
  const off = why => ({ timing: false, why });
  try {
    const { why, home, w } = admitted(kind, counted, env, argv, rand);
    if (!home) return off(why);
    const { interval_us } = TIME.kinds[kind], load_ms = +performance.now().toFixed(1), s = sampler({ root: home.root, state: home.state, interval_us });
    const word = /^[a-z][a-z-]*$/.test(cmd ?? '') ? cmd : '?';   // the command's first word only, as the use line (codeuse.mjs cmdOf)
    process.prependListener('exit', atExit(s, home.state, { v: TIME.v, src: 'node', kind, cmd: word, w, interval_us, counted: !!counted, load_ms }));
    return { timing: true, why: 'timing for ' + home.name };
  } catch (e) { return off('not timed: ' + e.message); }
}
// the exit's one line: the whole profile, its head with `at` in the line's order (never throws: a timing error never fails a command)
const atExit = (s, state, { v, src, kind, cmd, ...rest }) => () => {
  try { const at = Date.now(), profile = s.take(true), m = profile && s.compact(profile); if (m) handOverTime(state, { v, src, kind, cmd, at, ...rest, ...m }); } catch { /* the line is lost, the exit goes on */ }
};
