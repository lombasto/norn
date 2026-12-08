// Norn's Rust parts, built one way (SPEC code-graph 3.2). RUST_PARTS is the one table: norn-hook (engine/hook-rs; hook-fast S1, owner
// 2026-11-20: a claude run's PostToolUse mail hook and PreToolUse scope hook, which answer "nothing to do" without starting Node),
// norn-code (engine/code-rs; the code graph, docs/code-graph.md) and norn-jobguard (engine/jobguard-rs; RM-26 S6B: the `run` helper
// of bounded.mjs on Windows, handed to it below). Each binary is named by its SOURCE CONTENT and kept in one store
// that every checkout of this clone shares (NORN-RUST-FRESH, the measured choice: a cold norn-code is ~4 min and 166 MB of target/,
// too much per lane worktree): <git common dir>/norn/rust/bin/<bin>-<source sha12>[.exe], built by `cargo build --release --locked`
// (the committed Cargo.lock is what gets built; cargo's `clean -p` of the package first, once that target dir exists) into the store's one target dir per part,
// then copied out, all under one lock per part (no other checkout's build replaces the output before it is copied; docs/code-graph.md
// "The norn-code binary"). So a worktree whose part equals main's costs no build; a pull that changes a part names a new binary, and
// a live run keeps executing the one it started with (Windows cannot replace a running exe: cargo exit 101, os error 5 - cargo's own
// output file is never what a run executes). A process pins the hash of its own engine's sources at first use: a supervisor whose checkout is pulled under it reads the binary of the
// engine it loaded, never a newer one. `norn setup`, every run start and every Done check build a missing one (ensurePart /
// ensureParts); one that cannot be had is ONE reason naming the part, the cause and the build command. norn-code's grammars are C
// (the cc crate), so its build needs a C compiler (DEC-a-574 Q1 a): it is checked first and this OS's install named.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fwd, pathKey } from './config.mjs';
import { which } from './paths.mjs';
import { linuxFamily } from './prereqs.mjs';
import { boundedAsync, useRunHelper } from './bounded.mjs';
import { withLock, withLockAsync } from './records.mjs';
import { rustUse } from './codeuse.mjs';

const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const META_BIN = path.join(ENGINE, 'bin', 'norn.mjs');
export const RUST_PARTS = {
  hook: { dir: 'hook-rs', bin: 'norn-hook', why: 'the per-tool-call hooks of every claude run', cc: false },
  code: { dir: 'code-rs', bin: 'norn-code', why: 'the code graph (docs/code-graph.md)', cc: true },
  jobguard: { dir: 'jobguard-rs', bin: 'norn-jobguard', why: 'the run helper of every bounded child on Windows (bounded.mjs)', cc: false, with: 'hook' },
};
/** the store schema this engine reads; `norn-code version` must print the same, or the binary is not this engine's */
export const CODE_STORE_SCHEMA = 5;
/** the limit of one cargo build, the one named place (a cold norn-code: 224 s on a 20-core Windows machine; a CI runner is slower) */
export const BUILD_MS = 600000;
/** the limit of the `cargo clean -p` before each build (well under a second measured; a slow disk gets a minute) */
export const CLEAN_MS = 60000;
/** the build lock's timing: a holder's clean dies at CLEAN_MS, its build at BUILD_MS, and its two `norn-code version` asks take 30 s
 *  each at most, so a lock older than BUILD_MS + 2 min is a dead holder's and is broken; a waiter gives up after two such holders (its
 *  reason names the lock) */
export const LOCK = { retryMs: 250, staleMs: BUILD_MS + 120000, timeoutMs: 2 * (BUILD_MS + 120000) };

const EXE = process.platform === 'win32' ? '.exe' : '';
const part = p => { const x = RUST_PARTS[p]; if (!x) throw new Error(`unknown Rust part ${p}`); return x; };
export const srcOf = (p, engine = ENGINE) => path.join(path.resolve(engine), part(p).dir);

/** the store every checkout of the engine's clone shares (the main one and each `git worktree`): <git common dir>/norn/rust, beside the
 *  code graph's <git common dir>/norn/code. A worktree's .git is a file naming its gitdir, whose commondir file names the common one.
 *  An engine outside any git checkout shares nothing: <its root>/.norn/rust */
export function storeOf(engine = ENGINE) {
  const root = path.resolve(engine, '..'), dot = path.join(root, '.git');
  let st;
  try { st = fs.statSync(dot); } catch { return path.join(root, '.norn', 'rust'); }
  if (st.isDirectory()) return path.join(dot, 'norn', 'rust');
  const gd = path.resolve(root, /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dot, 'utf8'))?.[1] ?? '.git');
  let common = gd;
  try { common = path.resolve(gd, fs.readFileSync(path.join(gd, 'commondir'), 'utf8').trim()); } catch { /* no commondir: the gitdir is the common dir */ }
  return path.join(common, 'norn', 'rust');
}
let STORE = null;
const store = () => (STORE ??= storeOf());
/** cargo's target dir of part `p`; its cov variant has its own (its every unit is built with other flags, so sharing one would rebuild
 *  each from scratch at every switch) */
export const targetOf = (p, st = store(), cov = false) => path.join(st, 'target', cov ? `${p}-cov` : p);
/** the build lock of part `p` in store `st` (records.mjs withLock): held from before cargo starts until the content-named file is stored;
 *  the cov variant's own, as its target dir is */
export const lockOf = (p, st = store(), cov = false) => path.join(st, `${p}${cov ? '-cov' : ''}.lock`);

// the source files of a crate dir, target/ left out, repo-style relative paths, sorted
const files = (d, rel = '') => fs.readdirSync(path.join(d, rel), { withFileTypes: true })
  .flatMap(e => e.name === 'target' ? [] : e.isDirectory() ? files(d, path.posix.join(rel, e.name)) : [path.posix.join(rel, e.name)]);
/** sha256 (12 hex) of a crate's sources: every file's relative path and bytes, Cargo.toml and Cargo.lock included; 'nosource' without one */
export function sourceHash(src) {
  if (!fs.existsSync(path.join(src, 'Cargo.toml'))) return 'nosource';
  const h = crypto.createHash('sha256');
  for (const f of files(src).sort()) h.update(f).update('\0').update(fs.readFileSync(path.join(src, f))).update('\0');
  return h.digest('hex').slice(0, 12);
}
// this engine's own sources are hashed once per process (the pin above); any other checkout's are read as they are now
const PINNED = {};
const hashOf = (p, src) => (pathKey(src) === pathKey(srcOf(p)) ? (PINNED[p] ??= sourceHash(src)) : sourceHash(src));
/** the binary of part `p` for the sources in `src` (default: this engine's), in store `st`; cov: its coverage variant beside it
 *  (RM-a-95 S4, `norn code use rust build`: the same sources built with COV_FLAGS, named <bin>-<sha12>-cov); source: a hash named
 *  elsewhere (a profile's name) in place of the sources' own */
export const binOf = (p, { src = srcOf(p), store: st = store(), cov = false, source } = {}) => path.join(st, 'bin', `${part(p).bin}-${source ?? hashOf(p, src)}${cov ? '-cov' : ''}${EXE}`);
/** the cov variant's path only (binOf's -cov name): what a counted process runs when the store holds it, never a build. A true cov
 *  option is the build ask (ensurePart, buildOf), which only `norn code use rust build` makes (DEC-b-533; rustbin.test.mjs scans for it) */
export const covOf = (p, { src = srcOf(p), store: st = store(), source } = {}) => path.join(st, 'bin', `${part(p).bin}-${source ?? hashOf(p, src)}-cov${EXE}`);
/** the rustc flags of the cov variant: LLVM's source-based coverage, whose counts the binary writes at exit to LLVM_PROFILE_FILE */
export const COV_FLAGS = '-C instrument-coverage';
/** where the cov build's own instrumented processes write: RUSTFLAGS instruments the build scripts and proc macros too, and unset, LLVM
 *  writes default_%m_%p.profraw into the folder each runs in (measured, PR #741: engine/code-rs and the cargo registry). They are not
 *  use counts (export never reads them): one file per instrumented module (%m: LLVM merges each run into it), under the cov target dir */
export const buildProfileOf = (p, st = store()) => path.join(targetOf(p, st, true), 'build-%m.profraw');
// bounded.mjs is a leaf (the git modules import it), so it cannot import this module: it is handed this engine's norn-jobguard here.
// A process that loads Norn's CLI loads this module, so its bounded children run under the native helper once that is built
useRunHelper(() => binOf('jobguard'));
/** the command a BLOCK names: the build ensurePart runs (it then copies target/release/<bin> to binOf) */
const flagsOf = (p, st, cov) => (cov ? `RUSTFLAGS="${COV_FLAGS}" LLVM_PROFILE_FILE="${fwd(buildProfileOf(p, st))}" ` : '');
export const buildOf = (p, { src = srcOf(p), store: st = store(), cov = false } = {}) =>
  `${flagsOf(p, st, cov)}cargo build --release --locked --target-dir "${fwd(targetOf(p, st, cov))}" --manifest-path "${fwd(path.join(src, 'Cargo.toml'))}"`;
/** the clean ensurePart runs before that build (its package is named as its bin). --locked: without it cargo clean rewrites a
 *  Cargo.lock it would format otherwise (measured: it added cargo's header) - a changed source, so another binary name */
export const cleanOf = (p, { src = srcOf(p), store: st = store(), cov = false } = {}) =>
  `${flagsOf(p, st, cov)}cargo clean -p ${part(p).bin} --release --locked --target-dir "${fwd(targetOf(p, st, cov))}" --manifest-path "${fwd(path.join(src, 'Cargo.toml'))}"`;

/** the --settings hook entry of `sub` (mail | scope): Claude Code's exec form (command + args, spawned with no shell - seen on 2.1.329;
 *  Git Bash costs ~220 ms more per call on this machine). norn-hook reads the run from META_RUN_ID (the run's env); node + norn.mjs are
 *  this engine's, for the calls it hands to Node. The scope hook blocks the call when it cannot answer (onFailure block: a missing
 *  binary, a crash, a timeout - the guard fails closed); a failed mail hook only leaves that mail for the next call. RM-a-95 S5: a
 *  counted run (codeuse.mjs rustUse, drawn per entry at the launch) runs the cov norn-hook, and its entry's env names the profile:
 *  Claude Code gives a hook the session's env only (measured on 2.1.340: an entry's own env is not passed), so the claude harness
 *  moves it to the settings' env (harness/claude.mjs runSettings). o: { store, and rustUse's env, rand, rule } */
export function hookEntry(sub, state, { store: st = store(), ...o } = {}) {
  const u = rustUse('hook', { release: binOf('hook', { store: st }), cov: covOf('hook', { store: st }), argv: ['--state', path.resolve(state)], ...o });
  return { type: 'command', command: fwd(u.exe), args: [sub, '--state', fwd(path.resolve(state)), '--node', fwd(process.execPath), '--norn', fwd(META_BIN)],
    timeout: 30, ...(sub === 'scope' ? { onFailure: 'block' } : {}), ...(u.env ? { env: u.env } : {}) };
}

/** what is wrong with the binary of part `p` for the sources in `src`: null = built (its content-named file exists), it is this
 *  source's binary and (this engine's own norn-code) of this engine's store schema. A changed source names another file, so "stale"
 *  reads as "not built for its source". NORN-PART-PROOF: every part answers `version` with { crate, store_schema, source }, source =
 *  the sourceHash of the files it was built from (its build.rs); an entry whose answer is not the hash in its name is not this
 *  source's binary, whatever put it there (cargo calling another source fresh, a racer, a hand copy), and ensurePart replaces it. A
 *  binary of another engine's sources (a lane worktree's, partsOf) is proved by its source alone: its store schema is that engine's */
export function partProblem(p, { run = spawnSync, src = srcOf(p), cov = false, exe = binOf(p, { src, cov }) } = {}) {
  const { bin } = part(p);
  if (!fs.existsSync(path.join(src, 'Cargo.toml'))) return `${bin}'s source is missing (${fwd(src)})`;
  if (!fs.existsSync(exe)) return `${bin} is not built for its source (${fwd(exe)})`;
  // a cov variant writes its counts at every exit: this ask's go to one file in its own target dir, not into the caller's cwd
  const env = cov ? { ...process.env, LLVM_PROFILE_FILE: path.join(targetOf(p, path.dirname(path.dirname(exe)), true), 'version.profraw') } : undefined;
  const r = run(exe, ['version'], { encoding: 'utf8', windowsHide: true, timeout: 30000, env });
  let v = null; try { v = JSON.parse(r.stdout); } catch { /* no JSON: named below */ }
  const named = /-([0-9a-f]{12})(?:-cov)?(?:\.exe)?$/.exec(path.basename(exe))?.[1] ?? 'n/a', said = typeof v?.source === 'string' ? v.source : null;
  if (said !== named) return `${bin} at ${fwd(exe)} is not this source's binary: it answers source ${said ?? `n/a (${v ? 'no source in its version answer' : r.error?.code || `exit ${r.status}`})`}, its name says ${named}`;
  if (p === 'code' && pathKey(src) === pathKey(srcOf(p)) && v.store_schema !== CODE_STORE_SCHEMA) return `${bin} at ${fwd(exe)} answers store_schema ${v.store_schema ?? 'n/a'}, this engine reads ${CODE_STORE_SCHEMA}`;
  return null;
}

const CC_INSTALL = {
  win32: 'the MSVC build tools (winget install Microsoft.VisualStudio.2022.BuildTools, the "Desktop development with C++" workload) for the msvc Rust toolchain, or WinLibs gcc (winget install BrechtSanders.WinLibs.POSIX.UCRT) for the gnu one',
  darwin: 'xcode-select --install', apt: 'sudo apt-get install build-essential', dnf: 'sudo dnf install gcc', other: 'your distribution\'s gcc or clang package',
};
const VSWHERE = env => path.join(env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
/** null = a C compiler the cc crate finds (CC, cc / gcc / clang / cl on PATH, or the MSVC tools vswhere knows); else the install line */
export function ccProblem({ env = process.env, platform = process.platform, exists = fs.existsSync, osRelease } = {}) {
  if (env.CC || ['cc', 'gcc', 'clang', 'cl'].some(n => which(n, { platform, env }))) return null;
  if (platform === 'win32' && exists(VSWHERE(env))) return null;
  const fam = platform === 'win32' || platform === 'darwin' ? platform : linuxFamily(osRelease ?? (() => { try { return fs.readFileSync('/etc/os-release', 'utf8'); } catch { return ''; } })());
  return `no C compiler found (norn-code's tree-sitter grammars are C): install ${CC_INSTALL[fam]}`;
}
const LLVM_TOOLS = 'rustup component add llvm-tools-preview';
/** the two LLVM tools that read a cov variant's profiles (`norn code use rust export`) -> { ok: true, profdata, cov } | { ok: false, why }
 *  (the ONE reason, naming the rustup command). Only the toolchain's own (<sysroot>/lib/rustlib/<host>/bin, where that component puts
 *  them): a profile's format is the LLVM version of the rustc that built the binary, so an llvm-profdata of another LLVM on PATH may
 *  refuse it */
export function llvmTools({ run = spawnSync } = {}) {
  const r = run('rustc', ['--print', 'sysroot'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  if (r.error || r.status !== 0) return { ok: false, why: `rustc is not on PATH (install Rust: https://rustup.rs), then: ${LLVM_TOOLS}` };
  const lib = path.join(String(r.stdout).trim(), 'lib', 'rustlib'), hosts = (() => { try { return fs.readdirSync(lib); } catch { return []; /* a sysroot with no rustlib folder holds no tool: both are named missing below */ } })();
  const find = n => hosts.map(h => path.join(lib, h, 'bin', n + EXE)).find(f => fs.existsSync(f)) ?? null;
  const t = { profdata: find('llvm-profdata'), cov: find('llvm-cov') }, gone = [!t.profdata && 'llvm-profdata', !t.cov && 'llvm-cov'].filter(Boolean);
  return gone.length ? { ok: false, why: `${gone.join(' and ')} ${gone.length > 1 ? 'are' : 'is'} not in the Rust toolchain (${fwd(lib)}/<host>/bin): ${LLVM_TOOLS}` } : { ok: true, ...t };
}

// the build of part `p`, split so ensurePart (spawnSync) and ensurePartAsync (off the event loop: a supervisor's heartbeat beats on)
// share every step, both under the part's build lock: plan -> { done } when nothing is to build or it cannot start, else { clean,
// build } (cargo's args; clean null: none due); failed -> the ONE reason of a cargo call that did not succeed (null: it did); settle -> the result.
// The target dir is shared by every checkout, and cargo names a package's build state without its path: a build of another source of
// it may be called fresh and its binary stored under this source's name (cargo 1.100 did, measured). No binary for this source = this
// crate must compile: cargo's own `clean -p` of the package goes first. It assumes no layout of cargo's target dir, and the
// dependencies stay built. No target dir yet = no build state to call fresh: no clean (CI-47341763753: a clean of a dir that is not
// there removes nothing, yet as cargo's first call on it pays its rustc probe, a cold toolchain on a loaded runner over CLEAN_MS)
function plan(p, o) {
  const { bin, why, cc: needsCc } = part(p);
  if (!partProblem(p, o)) return { done: { ok: true, built: false } };
  const noCc = needsCc ? o.cc() : null;
  if (noCc) return { done: { ok: false, built: false, part: p, why: `${bin} (${why}) cannot build: ${noCc}; build command: ${buildOf(p, o)}` } };
  const at = ['--target-dir', targetOf(p, o.store, o.cov), '--manifest-path', path.join(o.src, 'Cargo.toml')];
  return { clean: fs.existsSync(targetOf(p, o.store, o.cov)) ? ['clean', '-p', bin, '--release', '--locked', ...at] : null, build: ['build', '--release', '--locked', ...at] };
}
const lastError = s => { const ls = String(s ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean); return ls.find(l => /^error\b/.test(l)) ?? ls.at(-1) ?? ''; };
function failed(p, r, o, step) {
  const { bin, why } = part(p), name = `${bin} (${why})`, no = w => ({ ok: false, built: false, part: p, why: w });
  if (r.error?.code === 'ENOENT') return no(`${name} cannot build: cargo is not on PATH (install Rust: https://rustup.rs); build command: ${buildOf(p, o)}`);
  if (!r.error && r.status === 0) return null;
  if (r.stderr) o.err(String(r.stderr).trimEnd());
  const e = lastError(r.stderr), clean = step === 'clean';
  return no(`${name} did not build (${r.error ? r.error.code || r.error.message : `cargo${clean ? ' clean' : ''} exit ${r.status}`}${e ? `: ${e}` : ''}); ${clean ? `clean command: ${cleanOf(p, o)}; ` : ''}build command: ${buildOf(p, o)}`);
}
function settle(p, r, o) {
  const { bin, why } = part(p), name = `${bin} (${why})`, no = w => ({ ok: false, built: false, part: p, why: w });
  const f = failed(p, r, o, 'build');
  if (f) return f;
  // cargo's output is copied to the content-named file (temp + rename: a racer building the same sources leaves one whole file; a
  // wrong entry under the name is replaced)
  const out = path.join(targetOf(p, o.store, o.cov), 'release', part(p).bin + EXE), tmp = `${o.exe}.${process.pid}.tmp`;
  try { fs.mkdirSync(path.dirname(o.exe), { recursive: true }); fs.copyFileSync(out, tmp); fs.renameSync(tmp, o.exe); }
  catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* the copy never started */ }
    if (!fs.existsSync(o.exe)) return no(`${name} built but not stored at ${fwd(o.exe)} (${e.code || e.message}); build command: ${buildOf(p, o)}`);
    // NORN-PART-PROOF: a wrong entry that a process still runs (a live run started with it) cannot be replaced on Windows. ONE reason,
    // no retry: the entry is left as it is, and the first ensure after that process ends builds again and replaces it
    if (partProblem(p, o)) return no(`${name} built, but the wrong binary at ${fwd(o.exe)} could not be replaced (${e.code || e.message}): on Windows a process that runs it (a live run started with it) holds the file; the first build after it ends replaces it; build command: ${buildOf(p, o)}`);
  }
  const left = partProblem(p, o);
  return left ? no(`${left} after its build (${buildOf(p, o)})`) : { ok: true, built: true };
}
const opts = (p, { err = () => {}, start = () => {}, run = spawnSync, cc = ccProblem, src = srcOf(p), store: st = store(), cov = false, exe } = {}) =>
  ({ err, start, run, cc, src, store: st, cov, env: cov ? { ...process.env, RUSTFLAGS: COV_FLAGS, LLVM_PROFILE_FILE: buildProfileOf(p, st) } : undefined, exe: exe ?? binOf(p, { src, store: st, cov }) });
// the race (NORN-DONE-FRESH S2): builds of DIFFERENT sources of one part share <target>/release/<bin>, and cargo's own lock covers its
// build only, so between its release and our copy-out another build could replace that file and its binary be stored under this
// source's name. One lock per part (records.mjs withLock: exclusive create, a stale one broken; LOCK above) is held from the plan
// (and the clean) to the stored file. A fresh part takes no lock; a second build of the SAME sources waits, then finds the file
// under the lock and builds nothing. A lock never had is the ONE reason, naming the lock file
const lockBusy = (p, o, e) => ({ ok: false, built: false, part: p, why: `${part(p).bin} (${part(p).why}) cannot build: another build of it holds its lock (${e.message}); build command: ${buildOf(p, o)}` });

/** build part `p` for `src` when its binary is missing -> { ok, built, part?, why? } (why: the ONE reason, naming the part, the cause
 *  and the build command; cargo's own output goes to err). run: spawnSync-shaped, for cargo and `norn-code version`; start(p) is said
 *  just before cargo runs (a caller names the wait: a cold norn-code takes minutes) */
export function ensurePart(p, o = {}) {
  const x = opts(p, o);
  if (!partProblem(p, x)) return { ok: true, built: false };
  fs.mkdirSync(x.store, { recursive: true });
  let held = false;
  try {
    return withLock(lockOf(p, x.store, x.cov), () => {
      held = true;
      const pl = plan(p, x);
      if (pl.done) return pl.done;
      x.start(p);
      const cargo = (args, timeout) => x.run('cargo', args, { encoding: 'utf8', windowsHide: true, timeout, env: x.env });
      return (pl.clean && failed(p, cargo(pl.clean, CLEAN_MS), x, 'clean')) ?? settle(p, cargo(pl.build, BUILD_MS), x);
    }, LOCK);
  } catch (e) { if (held) throw e; return lockBusy(p, x, e); }
}
/** ensurePart without blocking the event loop: cargo(args, timeout) (default boundedAsync: the tree dies at its timeout, CLEAN_MS or
 *  BUILD_MS) resolves spawnSync's shape; the wait for the lock is a timer, so a supervisor's heartbeat beats on */
export async function ensurePartAsync(p, { cargo = (args, timeout, env) => boundedAsync('cargo', args, { timeout, env }), ...o } = {}) {
  const x = opts(p, o);
  if (!partProblem(p, x)) return { ok: true, built: false };
  await fs.promises.mkdir(x.store, { recursive: true });
  let held = false;
  try {
    return await withLockAsync(lockOf(p, x.store, x.cov), async () => {
      held = true;
      const pl = plan(p, x);
      if (pl.done) return pl.done;
      x.start(p);
      return (pl.clean && failed(p, await cargo(pl.clean, CLEAN_MS, x.env), x, 'clean')) ?? settle(p, await cargo(pl.build, BUILD_MS, x.env), x);
    }, LOCK);
  } catch (e) { if (held) throw e; return lockBusy(p, x, e); }
}

/** the ONE condition on which a slop check reads the code graph, so needs norn-code: one of its `imports` rules (K10) has a root the
 *  worktree holds. The supervisor (run start, run end) and `norn done` (its stored check) build norn-code on it; `rules` is the check's */
export const graphReads = (rules, worktree) => rules.some(r => r.kind === 'imports' && r.roots?.some(x => fs.existsSync(path.join(worktree, x))));

/** the parts a run reads -> [{ p, src, store, exe }]: `parts` of this engine (each with the parts built `with` it: norn-hook brings
 *  norn-jobguard), and every part of the worktree's own engine when the worktree is a checkout of Norn that is not this engine's (its
 *  tests import that engine); one entry per binary */
export function partsOf({ parts = Object.keys(RUST_PARTS), worktree = null } = {}) {
  const out = parts.flatMap(p => [p, ...Object.keys(RUST_PARTS).filter(q => RUST_PARTS[q].with === p)]).map(p => ({ p, src: srcOf(p), store: store() }));
  const eng = worktree ? path.join(path.resolve(worktree), 'engine') : null;
  if (eng && pathKey(eng) !== pathKey(ENGINE)) for (const p of Object.keys(RUST_PARTS)) if (fs.existsSync(path.join(srcOf(p, eng), 'Cargo.toml'))) out.push({ p, src: srcOf(p, eng), store: storeOf(eng) });
  const seen = new Set();
  return out.map(x => ({ ...x, exe: binOf(x.p, x) })).filter(x => !seen.has(pathKey(x.exe)) && seen.add(pathKey(x.exe)));
}
/** ensurePartAsync over a list, in order -> { ok, built: [bin path], part?, why? }: the first part that cannot be had is the ONE reason */
export async function ensureParts(list, o = {}) {
  const built = [];
  for (const x of list) {
    const r = await ensurePartAsync(x.p, { ...o, src: x.src, store: x.store, exe: x.exe });
    if (!r.ok) return { ok: false, built, part: x.p, why: r.why };
    if (r.built) built.push(fwd(x.exe));
  }
  return { ok: true, built };
}
