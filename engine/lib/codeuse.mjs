// RM-a-92 code-use S1 (PLAN-code-use 4, SPEC 6.1): a Norn process that works on a real project counts the calls of its own code and
// hands them over in one line when it ends. The counter is V8's precise coverage through a node:inspector Session opened at the entry,
// after its static imports: a call made while modules load is not counted ("called, not loaded"). At the exit one take, one line, one
// append to <home state>/code/use/spool/<slot>.jsonl; nothing else (S2 folds the spool). The server (norn dash) hands over every 15
// minutes, one line per interval that served a request. Which process counts is the rule useHome (PLAN 4.5): never a test, a fixture,
// a temporary state or a lane worktree's engine. The line holds file paths, function names, offsets and counts: never an argument.
// Each file carries the executed script's length and the sha1 of its executed source: the file is read at the take when its mtime is
// older than the process start (unchanged since it was loaded), else the source is asked of V8 (Debugger.getScriptSource).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ENGINE, metaRoot, pathKey, fwd, loadMachine, loadProject } from './config.mjs';

// every: one run in N is counted (its line has w: N); blocks: per-block counts beside the function counts. Set from S1's gate
// (NOTES-S1, 40 interleaved runs per cell, counting on against off within max(5 %, 10 ms)): cli, hook and tick over it with blocks, so
// blocks off and the smallest N whose mean is inside; the supervisor and the server inside at every run with blocks. hook's budget
// is shared with timing (DEC-a-927): counted one in 8 and timed one in 4, the two together within the gate (codetime.mjs's header).
export const USE = { v: 1, slot_min: 15, grace_ms: 60000, dash_interval_ms: 900000,
  kinds: { cli: { every: 4, blocks: false }, hook: { every: 8, blocks: false }, tick: { every: 8, blocks: false }, supervisor: { every: 1, blocks: true }, dash: { every: 1, blocks: true } } };
export const useDir = state => path.join(state, 'code', 'use');
export const kindOf = argv => (['hook', 'scope'].includes(argv[0]) ? 'hook' : argv[0] === 'tick' ? 'tick' : argv[0] === 'dash' ? 'dash' : 'cli');
// the command's first word only: a second word can be free text (norn ask "<text>")
const cmdOf = w => (typeof w === 'string' && /^[a-z][a-z-]*$/.test(w) ? w : '?');
const under = (p, dir) => { const a = pathKey(p), b = pathKey(dir); return a === b || a.startsWith(b + '/'); };
const require = createRequire(import.meta.url);   // node:inspector is loaded only by a counted process

/** the rule with its reason -> { home: { name, state, root, file } | null, why } */
function homeWhy(env, argv, { tmp = os.tmpdir(), engine = ENGINE } = {}) {
  if (env.NODE_TEST_CONTEXT || env.META_TEST_OWNER) return { home: null, why: 'a test process' };
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (under(root, tmp)) return { home: null, why: 'META_ROOT is under the temp folder' };
  if (!fs.existsSync(mf)) return { home: null, why: 'no machine file' };
  const i = argv.indexOf('--state'), given = (i >= 0 ? argv[i + 1] : undefined) ?? env.META_STATE ?? env.META_RUN_STATE;
  if (given && under(given, tmp)) return { home: null, why: 'its state is under the temp folder' };
  try {
    const machine = loadMachine(mf, { meta: root });
    for (const { config } of machine.projects || []) {
      const p = loadProject(config, { home: machine.home, meta: root });
      if (!under(engine, p.root)) continue;
      if (under(p.state, tmp)) return { home: null, why: `${p.name}'s state is under the temp folder` };
      // policy.code.use, default true (policy.mjs POLICY_DEFAULTS.code.use): this module reads config.mjs only
      if (p.policy?.code?.use === false) return { home: null, why: `policy.code.use is off for ${p.name}` };
      return { home: { name: p.name, state: fwd(p.state), root: fwd(path.resolve(p.root)), file: p.file }, why: 'counting for ' + p.name };
    }
  } catch (e) { return { home: null, why: 'machine or project file unreadable: ' + e.message }; }
  return { home: null, why: 'no project root holds this engine (a lane worktree)' };
}
export const useHome = (env, argv, o) => homeWhy(env, argv, o).home;

/** V8's answer -> the line's files: { <path under rootUrl>: { len, sha, f: [[name, start, calls]], b?: [[start, end, count]] } }.
 * A script is in when one of its functions ran since the session opened; f = the named ones called, b = the blocks of called functions.
 * src(scriptId, url) -> { len, sha } of the executed source. */
export function compactV8(result, rootUrl, { blocks, src = () => ({}) }) {
  const files = {}, fold = u => (process.platform === 'win32' ? u.toLowerCase() : u), root = fold(rootUrl.endsWith('/') ? rootUrl : rootUrl + '/');
  for (const x of result?.result || []) {
    if (!fold(x.url).startsWith(root)) continue;
    const f = [], b = [];
    let ran = false;
    for (const fn of x.functions) {
      const [q, ...rest] = fn.ranges;
      if (!q || q.count === 0) continue;
      ran = true;
      if (q.startOffset === 0 && !fn.functionName) continue;   // the module body: its run is a load, not a call
      if (fn.functionName) f.push([fn.functionName, q.startOffset, q.count]);
      if (blocks) for (const r of rest) b.push([r.startOffset, r.endOffset, r.count]);
    }
    if (!ran) continue;
    files[decodeURIComponent(x.url.slice(root.length))] = { ...src(x.scriptId, x.url), f, ...(blocks ? { b } : {}) };
  }
  return files;
}

/** <state>/code/use/spool/<YYYYMMDD>-<HHMM>[-<tag>].jsonl: UTC, HHMM the start of the slot_min slot holding atMs */
export function slotFile(state, atMs, tag = '') {
  const d = new Date(atMs - (atMs % (USE.slot_min * 60000))), p = n => String(n).padStart(2, '0');
  return path.join(useDir(state), 'spool', `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${tag ? '-' + tag : ''}.jsonl`);
}

/** one append of the line; makes the folder; never throws (a counting error never fails a command) -> the file | null */
export function handOver(state, line) {
  try { const f = slotFile(state, line.at); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(line) + '\n'); return f; } catch { return null; }
}

// the session: started now; take() -> the line's files since the last take (a take resets V8's counters), or null when discard
function counter({ blocks, root }) {
  const { Session } = require('node:inspector'), s = new Session(), born = performance.timeOrigin, known = new Map(), rootUrl = pathToFileURL(root).href + '/';
  s.connect(); s.post('Profiler.enable'); s.post('Profiler.startPreciseCoverage', { callCount: true, detailed: blocks });
  const post = (m, p) => { let r = null; s.post(m, p, (e, x) => { if (!e) r = x; }); return r; };   // an in-process session answers synchronously
  const hash = text => ({ len: text.length, sha: crypto.createHash('sha1').update(text, 'utf8').digest('hex') });
  let debug = false;
  // the executed source: the file when unchanged since the process started, else V8's own copy (Debugger: ~35 ms, only then)
  const src = (id, url) => {
    if (known.has(id)) return known.get(id);
    let v = null;
    try { const file = fileURLToPath(url); if (fs.statSync(file).mtimeMs < born) v = hash(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { /* gone: ask V8 */ }
    if (!v) { if (!debug) { post('Debugger.enable'); debug = true; } const t = post('Debugger.getScriptSource', { scriptId: id })?.scriptSource; v = t == null ? {} : hash(t); }
    known.set(id, v);
    return v;
  };
  return {
    take({ discard = false } = {}) {
      const r = post('Profiler.takePreciseCoverage');
      if (discard) return null;
      const files = compactV8(r, rootUrl, { blocks, src });
      if (debug) { post('Debugger.disable'); debug = false; }
      return files;
    },
    stop() { try { post('Profiler.stopPreciseCoverage'); s.disconnect(); } catch { /* already gone */ } },
  };
}
const lineOf = ({ kind, cmd, entry, root, w }, files) => ({ v: USE.v, src: 'node', kind, cmd: cmdOf(cmd), entry: fwd(path.relative(root, entry.startsWith('file:') ? fileURLToPath(entry) : entry)),
  at: Date.now(), w, unit: 'offset', files });

/** the session and the exit hand-over for a process the rule already passed -> { take() } (take: the line so far, counters reset) */
export function openCount({ kind, cmd, entry, state, root, w = 1 }) {
  const o = { kind, cmd, entry, root, w }, c = counter({ blocks: USE.kinds[kind]?.blocks ?? true, root }), take = () => lineOf(o, c.take());
  process.on('exit', () => { try { handOver(state, take()); } catch { /* never fails the command */ } });
  return { take };
}

// the draw first (an uncounted run reads no file), then the rule -> { counting, why, home, every }
function decide(kind, env, argv, rand) {
  const every = USE.kinds[kind]?.every ?? 1;
  if (every > 1 && !(rand() < 1 / every)) return { counting: false, why: `not drawn (one run in ${every})` };
  const { home, why } = homeWhy(env, argv);
  return { counting: !!home, why, home, every };
}

/** at an entry, after its static imports: count this process when drawn and the rule passes -> { counting, why } */
export function countProcess({ kind, cmd, entry, env = process.env, argv = process.argv.slice(2), rand = Math.random }) {
  try {
    const d = decide(kind, env, argv, rand);
    if (d.counting) openCount({ kind, cmd, entry, state: d.home.state, root: d.home.root, w: d.every });
    return { counting: d.counting, why: d.why };
  } catch (e) { return { counting: false, why: 'not counted: ' + e.message }; }
}

/** norn dash: hit is the http server's 'request' listener; every dash_interval_ms (unref'd) and once at the exit (or stop), the calls
 * since the last take are written as one line when at least one request was served -> { counting, why, hit(), stop() } */
export function countServer({ env = process.env, argv = [], rand = Math.random } = {}) {
  let hits = 0, c = null, timer = null, d;
  const hit = () => { hits++; };
  try { d = decide('dash', env, argv, rand); } catch (e) { d = { counting: false, why: 'not counted: ' + e.message }; }
  if (!d.counting) return { counting: false, why: d.why, hit, stop() {} };
  const o = { kind: 'dash', cmd: 'dash', entry: path.join(ENGINE, 'bin', 'norn.mjs'), root: d.home.root, w: d.every };
  c = counter({ blocks: USE.kinds.dash.blocks, root: d.home.root });
  const flush = () => { try { if (!hits) { c.take({ discard: true }); return; } hits = 0; handOver(d.home.state, lineOf(o, c.take())); } catch { /* never fails the server */ } };
  timer = setInterval(flush, USE.dash_interval_ms); timer.unref();
  process.on('exit', flush);
  const stop = () => { clearInterval(timer); process.off('exit', flush); flush(); c.stop(); };
  return { counting: true, why: d.why, hit, stop };
}
