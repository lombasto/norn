// RM-a-92 code-use S1 (PLAN-code-use 4, SPEC 6.1): a Norn process that works on a real project counts the calls of its own code and
// hands them over in one line when it ends. The counter is V8's precise coverage through a node:inspector Session opened at the entry,
// after its static imports: a call made while modules load is not counted ("called, not loaded"). At the exit one take, one line, one
// append to <home state>/code/use/spool/<slot>.jsonl; nothing else (S2 folds the spool). The server (norn dash) hands over every 15
// minutes, one line per interval that served a request. Which process counts is the rule useHome (PLAN 4.5): never a test, a fixture,
// a temporary state or a lane worktree's engine. The line holds file paths, function names, offsets and counts: never an argument.
// Each file carries the executed script's length and the sha1 of its executed source: the file is read at the take when its mtime is
// older than the process start (unchanged since it was loaded), else the source is asked of V8 (Debugger.getScriptSource).
// hook-cost S1 (PLAN-hook-cost 3): two machine caches cut a short run's fixed cost. The rule's answer is kept in
// <META_ROOT>/local/code-rule.json, keyed by the engine, the temp folder and the mtime + size of machine.json and the project files it
// read (5.5 -> 0.8 ms; 10.45 cold with two projects); a source's len + sha in <home state>/code/src.json by path + mtime + size, so
// an unchanged file is stat'ed, not read and hashed (shared with codetime.mjs sourceOf). Each is written whole through a rename (many
// hook processes at once: the last writer wins, a lost entry costs one more read) and never throws: a cache error is a miss.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ENGINE, metaRoot, pathKey, fwd, loadMachine, loadProject } from './config.mjs';
import { renameRetry } from './atomic.mjs';
import { inTemp, machineTemp } from './scratch.mjs';
import { servedFile } from './dashserved.mjs';

// every: one run in N is counted (its line has w: N); blocks: per-block counts beside the function counts. Set from S1's gate
// (NOTES-S1, 40 interleaved runs per cell, counting on against off within max(5 %, 10 ms)): cli, hook and tick over it with blocks, so
// blocks off and the smallest N whose mean is inside; the supervisor and the server inside at every run with blocks. hook's budget
// is shared with timing (DEC-a-927): counted one in 8 and timed one in 4, the two together within the gate (codetime.mjs's header).
export const USE = { v: 1, slot_min: 15, grace_ms: 60000, dash_interval_ms: 900000,
  kinds: { cli: { every: 4, blocks: false }, hook: { every: 8, blocks: false }, tick: { every: 8, blocks: false }, supervisor: { every: 1, blocks: true }, dash: { every: 1, blocks: true },
    page: { every: 1, blocks: false } } };   // RM-a-95 S2: the dashboard page's posts (countBrowser): every post, no blocks (the page has none)
export const useDir = state => path.join(state, 'code', 'use');
export const kindOf = argv => (['hook', 'scope'].includes(argv[0]) ? 'hook' : argv[0] === 'tick' ? 'tick' : argv[0] === 'dash' ? 'dash' : 'cli');
// the command's first word only: a second word can be free text (norn ask "<text>")
const cmdOf = w => (typeof w === 'string' && /^[a-z][a-z-]*$/.test(w) ? w : '?');
const under = (p, dir) => { const a = pathKey(p), b = pathKey(dir); return a === b || a.startsWith(b + '/'); };
const require = createRequire(import.meta.url);   // node:inspector is loaded only by a counted process

// a cache file: its object, {} when missing or no JSON (a half-written or broken file is a miss); written whole through a rename,
// one retry only (a hook process must not wait out another's open handle: the entry is learned again next time); never throws
const readCache = f => { try { const o = JSON.parse(fs.readFileSync(f, 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; /* missing, or not JSON (torn, broken): an empty cache, every ask a miss */ } };
function writeCache(f, o) {
  const tmp = `${f}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(tmp, JSON.stringify(o)); renameRetry(tmp, f, { tries: 1 }); } catch { try { fs.unlinkSync(tmp); } catch { /* never written, or renamed */ } }
}
// at most this many entries: the rule's per engine + temp folder (lane worktrees come and go), the sources' per file; the oldest go
const keep = (o, n) => { const ks = Object.keys(o); for (const k of ks.slice(0, Math.max(0, ks.length - n))) delete o[k]; return o; };
const RULE_KEEP = 32, SRC_KEEP = 4000;
const stamp = f => { const s = fs.statSync(f); return [s.mtimeMs, s.size]; };
const fresh = files => { try { return files.every(([f, m, z]) => { const [m2, z2] = stamp(f); return m2 === m && z2 === z; }); } catch { return false; /* a file gone or an entry not of the shape: a miss, the rule runs */ } };

/** the rule with its reason -> { home: { name, state, root, file } | null, why } */
function homeWhy(env, argv, { tmp = null, engine = ENGINE } = {}) {
  const temp = p => (tmp ? under(p, tmp) : inTemp(p));   // tmp: a test's; else the machine's and the lanes', which a Mac has apart
  if (env.NODE_TEST_CONTEXT || env.META_TEST_OWNER) return { home: null, why: 'a test process' };
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (temp(root)) return { home: null, why: 'META_ROOT is under the temp folder' };
  if (!fs.existsSync(mf)) return { home: null, why: 'no machine file' };
  const i = argv.indexOf('--state'), given = (i >= 0 ? argv[i + 1] : undefined) ?? env.META_STATE ?? env.META_RUN_STATE;
  if (given && temp(given)) return { home: null, why: 'its state is under the temp folder' };
  // the cache after the env checks (a test or a temporary state never reads or writes it); an entry holds while the files it read are
  // unchanged. Each file is stamped before it is read, so a change during the read is a miss next time. An unreadable file is no
  // answer to keep: the next run tries again
  const cf = path.join(root, 'local', 'code-rule.json'), key = `${fwd(engine)}\n${fwd(tmp ?? machineTemp())}`, all = readCache(cf), hit = all[key];
  if (hit && Array.isArray(hit.files) && fresh(hit.files)) return { home: hit.home, why: hit.why };
  const files = [], read = f => { try { files.push([f, ...stamp(f)]); } catch { files.push([f, -1, -1]); /* the loader says why */ } return f; }, kept = a => { delete all[key]; all[key] = { files, ...a }; writeCache(cf, keep(all, RULE_KEEP)); return a; };
  try {
    const machine = loadMachine(read(mf), { meta: root });
    for (const { config } of machine.projects || []) {
      const p = loadProject(read(config), { home: machine.home, meta: root });
      if (!under(engine, p.root)) continue;
      if (temp(p.state)) return kept({ home: null, why: `${p.name}'s state is under the temp folder` });
      // policy.code.use, default true (policy.mjs POLICY_DEFAULTS.code.use): the project file's own policy, as config.mjs loads it
      if (p.policy?.code?.use === false) return kept({ home: null, why: `policy.code.use is off for ${p.name}` });
      return kept({ home: { name: p.name, state: fwd(p.state), root: fwd(path.resolve(p.root)), file: p.file }, why: 'counting for ' + p.name });
    }
  } catch (e) { return { home: null, why: 'machine or project file unreadable: ' + e.message }; }
  return kept({ home: null, why: 'no project root holds this engine (a lane worktree)' });
}
export const useHome = (env, argv, o) => homeWhy(env, argv, o).home;

/** the sources' sha cache of one home state (null: none kept) -> { of(file, born), save() }. of -> { len, sha } of the file's text (UTF-16
 *  units, sha1 of the UTF-8 text, a leading BOM dropped) when the file is older than born, so unchanged since the process loaded it;
 *  else null. The born check comes first: an entry never names a file that changed under the process. Throws when the file is gone
 *  (the caller's miss). The file is loaded at the first ask; save() writes it whole once, when it learned an entry. */
export function srcCache(state) {
  const f = state ? path.join(state, 'code', 'src.json') : null;
  let m = null, dirty = false;
  return {
    of(file, born) {
      const [mt, size] = stamp(file);
      if (mt >= born) return null;
      m ??= f ? readCache(f) : {};
      const k = fwd(file), e = m[k];
      if (Array.isArray(e) && e[0] === mt && e[1] === size) return { len: e[2], sha: e[3] };
      const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), v = { len: text.length, sha: crypto.createHash('sha1').update(text, 'utf8').digest('hex') };
      delete m[k]; m[k] = [mt, size, v.len, v.sha]; dirty = true;
      return v;
    },
    save() { if (dirty && f) { dirty = false; writeCache(f, keep(m, SRC_KEEP)); } },
  };
}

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

// RM-a-95 S2: the dashboard page's own use (engine/dash/usecount.mjs, POST /api/code/use). The browser gives no offsets, so its line is
// unit line: each name goes on the line of the code graph's definition of it in that file, an act handler (a property of a page's acts
// object: no definition of its own) on its property's line inside a definition the graph has. A name placed neither way is left out and
// counted in the line's skipped. The defs are the graph's at HEAD: a page served from uncommitted work may place a name a few lines off.
const POSTED = { files: 200, names: 400, calls: 1e6 }, FN_KINDS = ['function', 'method'];
const refused = why => Object.assign(new Error('code use post refused: ' + why), { status: 400 });
const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
/** a post's body -> [[project path, [[name, calls]]]]; throws 400 on any URL the dashboard does not serve, a bad name or count, too many */
export function postedFiles(data) {
  if (!isObj(data?.files)) throw refused('no files');
  const es = Object.entries(data.files);
  if (es.length > POSTED.files) throw refused(`over ${POSTED.files} files`);
  return es.map(([u, names]) => {
    const p = servedFile(u);
    if (!p) throw refused(`${u} is not a file the dashboard serves`);
    if (!isObj(names) || Object.keys(names).length > POSTED.names) throw refused(`${u}: no names, or over ${POSTED.names}`);
    const ns = Object.entries(names);
    for (const [n, c] of ns) if (!/^[\w$-]{1,80}$/.test(n) || !Number.isInteger(c) || c < 1 || c > POSTED.calls) throw refused(`${u}: ${n.slice(0, 80)}`);
    return [p, ns];
  });
}
/** posted files, defsOf(path) -> Def[] | null (the graph's), textOf(path) -> source | null -> { files: { path: { f: [[name, line, calls]] } }, skipped (names) } */
export function placeNames(posted, defsOf, textOf) {
  const files = {}; let skipped = 0;
  for (const [p, ns] of posted) {
    const defs = defsOf(p) ?? [], f = []; let lines = null;
    for (const [n, c] of ns) {
      let at = defs.find(d => d.name === n && FN_KINDS.includes(d.kind))?.line;
      if (at == null && defs.length) {
        lines ??= (textOf(p) ?? '').split('\n');
        const re = new RegExp(`^\\s*(['"]?)${n.split('$').join('\\$')}\\1\\s*:`), i = lines.findIndex((l, j) => re.test(l) && defs.some(d => d.line <= j + 1 && j + 1 <= d.end_line));
        if (i >= 0) at = i + 1;
      }
      if (at == null) skipped++; else f.push([n, at, c]);
    }
    if (f.length) files[p] = { f };
  }
  return { files, skipped };
}
/** one post of the page -> { ok, counted, why, files?, skipped? }: refused (throws 400) before the rule; under the rule (policy.code.use,
 *  useHome: never a test, a fixture state or a lane's dashboard) one line in the home state's spool. defsOf(paths) -> symbols' answer
 *  (a test's stub; else the graph's of the home repo at HEAD, on an async norn-code run); no graph: nothing written */
export async function countBrowser(data, { env = process.env, rand = Math.random, rule, defsOf, now = Date.now } = {}) {
  const posted = postedFiles(data), d = decide('page', env, [], rand, rule);
  if (!d.counting) return { ok: true, counted: false, why: d.why };
  const { root, state } = d.home, rel = p => fwd(path.relative(root, path.join(ENGINE, '..', p))), files = posted.map(([p, ns]) => [rel(p), ns]);
  const r = await (defsOf ?? (async ps => (await import('./codegraph.mjs')).symbolsA({ repo: root, files: ps })))(files.map(([p]) => p));
  if (!r || r.ok === false) return { ok: true, counted: false, why: 'no code graph: ' + (r?.why ?? 'no answer') };
  const text = p => { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch { return null; /* gone: only the graph's own names place */ } };
  const placed = placeNames(files, p => r.files?.[p]?.defs ?? null, text);
  const line = { v: USE.v, src: 'browser', kind: 'page', cmd: 'page', entry: 'engine/dash/index.html', at: now(), w: d.every, unit: 'line', ...placed };
  return { ok: true, counted: !!handOver(state, line), why: d.why, files: Object.keys(placed.files).length, skipped: placed.skipped };
}

// the session: started now; take() -> the line's files since the last take (a take resets V8's counters), or null when discard
function counter({ blocks, root, state }) {
  const { Session } = require('node:inspector'), s = new Session(), born = performance.timeOrigin, known = new Map(), rootUrl = pathToFileURL(root).href + '/', cache = srcCache(state);
  s.connect(); s.post('Profiler.enable'); s.post('Profiler.startPreciseCoverage', { callCount: true, detailed: blocks });
  const post = (m, p) => { let r = null; s.post(m, p, (e, x) => { if (!e) r = x; }); return r; };   // an in-process session answers synchronously
  const hash = text => ({ len: text.length, sha: crypto.createHash('sha1').update(text, 'utf8').digest('hex') });
  let debug = false;
  // the executed source: the file when unchanged since the process started (through the sha cache), else V8's own copy (Debugger: ~35 ms, only then)
  const src = (id, url) => {
    if (known.has(id)) return known.get(id);
    let v = null;
    try { v = cache.of(fileURLToPath(url), born); } catch { /* gone: ask V8 */ }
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
      cache.save();
      return files;
    },
    stop() { try { post('Profiler.stopPreciseCoverage'); s.disconnect(); } catch { /* already gone */ } },
  };
}
const lineOf = ({ kind, cmd, entry, root, w }, files) => ({ v: USE.v, src: 'node', kind, cmd: cmdOf(cmd), entry: fwd(path.relative(root, entry.startsWith('file:') ? fileURLToPath(entry) : entry)),
  at: Date.now(), w, unit: 'offset', files });

/** the session and the exit hand-over for a process the rule already passed -> { take() } (take: the line so far, counters reset) */
export function openCount({ kind, cmd, entry, state, root, w = 1 }) {
  const o = { kind, cmd, entry, root, w }, c = counter({ blocks: USE.kinds[kind]?.blocks ?? true, root, state }), take = () => lineOf(o, c.take());
  process.on('exit', () => { try { handOver(state, take()); } catch { /* never fails the command */ } });
  return { take };
}

// the draw first (an uncounted run reads no file), then the rule (rule: homeWhy's tmp / engine, a test's layout) -> { counting, why, home, every }
const decide = (kind, env, argv, rand, rule) => drawn(USE.kinds[kind]?.every ?? 1, env, argv, rand, rule);
function drawn(every, env, argv, rand, rule) {
  if (every > 1 && !(rand() < 1 / every)) return { counting: false, why: `not drawn (one run in ${every})` };
  const { home, why } = homeWhy(env, argv, rule);
  return { counting: !!home, why, home, every };
}

// RM-a-95 S5: Norn's Rust parts counted in real use. A counted process of a part runs its cov variant (rustbin.mjs binOf cov, built only
// by `norn code use rust build`), with LLVM_PROFILE_FILE in the home state's rust/<part> folder; `norn code use rust export` (the tick:
// codecli.mjs tickRust) hands the profiles over as the source rust. every: one process in N per part (NOTES-S5): a cov process runs
// 1.5-2x slower and leaves one profile (norn-code: 6.2 MB) until the next export, which costs about 1 s per profile. hook is drawn per
// claude run (its command is fixed in the run's settings), so a counted run's every tool call leaves one; code per norn-code spawn.
// jobguard is not drawn: its profile path would have to reach the helper's env through bounded.mjs, a leaf that takes a path only
export const RUST_USE = { hook: { every: 20 }, code: { every: 10 } };
/** <state>/code/use/rust/<part>: where a part's cov variant writes its profiles; `unbuilt` there holds the one reason a drawn process ran the release binary */
export const rustDir = (state, p) => path.join(useDir(state), 'rust', p);
/** the LLVM_PROFILE_FILE of a cov variant (sha: the source hash in its name; export reads a profile only against the binary that wrote
 *  it): one file per process (%p) and module (%m: a reused pid merges into its file, never overwrites it) */
export const rustProfile = (state, p, sha) => path.join(rustDir(state, p), `${sha}-%p-%m.profraw`);
/** a profile's file name -> its sha (group 1); no match: a file no cov variant named */
export const RUST_PROFILE_NAME = /^([0-9a-f]{12})-[^\\/]*\.profraw$/;
/** which binary a process of Rust part `p` runs: the release one, or when drawn (RUST_USE) and the rule passes (useHome: never a test,
 *  a fixture state or a lane worktree's engine) its cov variant with the env that names its profile. A cov variant not built is never
 *  built here: the release binary, and the reason kept in rust/<part>/unbuilt (one line, rewritten only when it changes).
 *  o: { release, cov (the two paths), env, argv (the rule's: a run's ['--state', S]), rand, rule } -> { exe, env (to add) | null, counting, why } */
export function rustUse(p, { release, cov, env = process.env, argv = process.argv.slice(2), rand = Math.random, rule } = {}) {
  const plain = why => ({ exe: release, env: null, counting: false, why });
  if (!RUST_USE[p]) return plain(`the ${p} part is not counted`);
  try {
    const d = drawn(RUST_USE[p].every, env, argv, rand, rule);
    if (!d.counting) return plain(d.why);
    const sha = /-([0-9a-f]{12})-cov(?:\.exe)?$/.exec(cov)?.[1], dir = rustDir(d.home.state, p);
    if (!sha || !fs.existsSync(cov)) {
      const why = `the ${p} part's cov variant is not built for its source (${fwd(cov)}): norn code use rust build ${p}`, f = path.join(dir, 'unbuilt');
      try { if (fs.readFileSync(f, 'utf8') !== why + '\n') throw new Error('changed'); } catch { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, why + '\n'); } catch { /* the reason is not kept: the run still starts */ } }
      return plain(why);
    }
    fs.mkdirSync(dir, { recursive: true }); fs.rmSync(path.join(dir, 'unbuilt'), { force: true });
    return { exe: cov, env: { LLVM_PROFILE_FILE: fwd(rustProfile(d.home.state, p, sha)) }, counting: true, why: d.why };
  } catch (e) { return plain('not counted: ' + e.message); }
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
  c = counter({ blocks: USE.kinds.dash.blocks, root: d.home.root, state: d.home.state });
  const flush = () => { try { if (!hits) { c.take({ discard: true }); return; } hits = 0; handOver(d.home.state, lineOf(o, c.take())); } catch { /* never fails the server */ } };
  timer = setInterval(flush, USE.dash_interval_ms); timer.unref();
  process.on('exit', flush);
  const stop = () => { clearInterval(timer); process.off('exit', flush); flush(); c.stop(); };
  return { counting: true, why: d.why, hit, stop };
}
