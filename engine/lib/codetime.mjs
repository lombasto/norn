// code-heat S1 (PLAN-code-heat 1): where the time goes. `norn dash` samples its own call stacks with V8's sampling profiler
// (Node's v8.startCpuProfile at a set interval: Node 26), started right after the call counters' (codeuse.mjs countServer) and under
// the same rule (useHome: never a test, a fixture, a temporary state or a lane worktree's engine; policy.code.use false turns both
// off). Every 15 minutes and once at the exit: the next profile starts, the current one stops and is compacted to one line, one
// append to <home state>/code/time/spool/<YYYYMMDD>-<HHMM>.jsonl (the use spool's naming). An interval with no busy time writes no
// line. codetimestore.mjs folds the spool into day files and reads those (`norn code time`; the contract: docs/code-time.md).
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
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import v8 from 'node:v8';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { useHome, slotFile } from './codeuse.mjs';

// every: one run in N is timed (its line has w: N); interval_us: the sampling interval asked of V8 (Windows gives about 96 samples a
// second at 10000). max_fns / max_lines: the bounds of one line.
export const TIME = { v: 1, dash_interval_ms: 900000, max_fns: 400, max_lines: 2000, kinds: { dash: { every: 1, interval_us: 10000 } } };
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
 *  file is older than the process, so unchanged since it was loaded. Else {}: the text on disk is not the text that ran, and the
 *  fold then keeps the file's totals only. V8 is not asked for the old text as codeuse.mjs asks it: Debugger.enable stalled the
 *  fixture dashboard for 397 to 533 ms the first time and 37 to 70 ms after (NOTES-S1), and the fold drops another content's
 *  functions anyway. */
export function sourceOf(url, born = performance.timeOrigin) {
  try {
    const file = fileURLToPath(url);
    if (fs.statSync(file).mtimeMs < born) { const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); return { len: text.length, sha: crypto.createHash('sha1').update(text, 'utf8').digest('hex') }; }
  } catch { /* no file URL, or the file is gone: no content to name */ }
  return {};
}

/** one V8 CPU profile (Profiler.stop's `profile`) -> the line's measured part { wall_us, idle_us, gc_us, program_us, other_us, own_us,
 *  rest_us, files: { <path under rootUrl>: { len, sha, f: [[name, line, self_us, total_us]], l: [[line, self_us]] } } }, or null when it
 *  holds no busy time: every sample is (idle) or the take's own stack (V8 samples the caller of each start). Beside a busy sample the take's own time is kept: it is real time of the process.
 *  Bounded: the max_fns functions with the most self (then total) and the max_lines lines with the most time, then under 64 KB (lines
 *  halve first, then functions). rest_us = the own time the line places on no source line: the self of the functions cut and the time
 *  of the lines cut. A sample without positionTicks counts on its function's first line. src(scriptId, url) -> { len, sha } of the
 *  executed source. */
export function compactProfile(profile, rootUrl, src = () => ({})) {
  const root = fold(rootUrl.endsWith('/') ? rootUrl : rootUrl + '/'), byId = new Map(), parent = new Map(), fns = new Map(), seenNode = new Map();
  for (const n of profile.nodes) { byId.set(n.id, n); for (const c of n.children || []) parent.set(c, n.id); }
  // a node -> { fn: its function when under the root | null, mine: a frame of this module (the take itself) }
  const of = id => {
    if (seenNode.has(id)) return seenNode.get(id);
    const c = byId.get(id).callFrame, u = fold(c.url || ''), x = { fn: null, mine: u === ME };
    if (u.startsWith(root)) {
      const file = decodeURIComponent(c.url.slice(root.length)), name = c.functionName || (c.lineNumber === 0 && c.columnNumber === 0 ? '(module)' : '(anonymous)'), k = `${file}\n${name}\n${c.lineNumber}`;
      x.fn = fns.get(k) || fns.set(k, { file, name, line: c.lineNumber + 1, id: c.scriptId, url: c.url, self: 0, total: 0, lines: new Map() }).get(k);
    }
    seenNode.set(id, x);
    return x;
  };
  const worth = new Map(), d = profile.timeDeltas || [], m = { wall_us: 0, idle_us: 0, gc_us: 0, program_us: 0, other_us: 0, own_us: 0 };
  for (let i = 0; i < profile.samples.length; i++) { const id = profile.samples[i]; worth.set(id, (worth.get(id) || 0) + Math.max(0, d[i] || 0)); }
  let busy = 0;   // the time outside (idle) and outside the take's own stacks
  for (const [id, us] of worth) {
    const n = byId.get(id), top = of(id), v8 = n.callFrame.url ? null : V8_OWN[n.callFrame.functionName], on = new Set();
    let mine = false;
    m.wall_us += us; m[v8 || (top.fn ? 'own_us' : 'other_us')] += us;
    for (let x = id; x !== undefined; x = parent.get(x)) { const o = of(x); mine ||= o.mine; if (o.fn && !on.has(o.fn)) { on.add(o.fn); o.fn.total += us; } }
    if (v8 !== 'idle_us' && !mine) busy += us;
    if (!top.fn) continue;
    const ticks = n.positionTicks || [], hits = ticks.reduce((s, t) => s + t.ticks, 0), L = top.fn.lines;
    top.fn.self += us;
    if (!hits) L.set(top.fn.line, (L.get(top.fn.line) || 0) + us);
    for (const t of ticks) L.set(t.line, (L.get(t.line) || 0) + us * t.ticks / hits);
  }
  if (!busy) return null;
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
function sampler({ root, interval_us }) {
  const known = new Map(), rootUrl = pathToFileURL(root).href + '/', under = fold(rootUrl), begin = () => v8.startCpuProfile({ sampleInterval: interval_us / 1000 });
  let cur = begin();
  // the executed source, read once per script: a script named while its file was unchanged keeps that name when the file changes later
  const src = (id, url) => known.get(id) || known.set(id, sourceOf(url)).get(id);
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
    compact: profile => compactProfile(profile, rootUrl, src),   // a script read() did not name is read here (the exit, where no later turn comes)
    end() { cur?.stop(); cur = null; },
  };
}

/** norn dash, right after countServer: when the rule gives a home, the profiler runs from now on; every dash_interval_ms (unref'd)
 *  and once at the exit (or stop) the profile since the last take is written as one line when it holds busy time. counted = the call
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
    s = sampler({ root: home.root, interval_us });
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
