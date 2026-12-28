// The bounded child and the jobguard helper it runs under, split out of jobguard.mjs (git-perf S1) so the git modules (dlvgit,
// gitfacts, claimsref, overlap, ...) import a leaf: jobguard.mjs reaches strays -> records, and every module importing it joined that
// import cycle. The helper is C# (jobguard.cs) compiled on first use with the csc.exe of .NET Framework 4 (every Windows 10 / 11; no
// native npm build), cached as <temp>/norn/meta-jobguard-<source sha>.exe. No csc / compile failure = null: callers go on unguarded.
// Its `run` verb (the bounded child) has a native twin, norn-jobguard (engine/jobguard-rs, a Rust part: ~17 ms less per call, RM-26
// S6B), same contract; boundedSync / boundedAsync take it when it is built (runExe), else the C# helper (a machine without cargo).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scratchHome, scratchRoot } from './scratch.mjs';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'jobguard.cs');
const CSC = ['Framework64', 'Framework'].map(f => path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe'));

// the cached helper path + what a compile needs: { exe } when cached, { exe, c, tmp } to compile, null when it cannot be had
function jobguardPlan({ platform, dir, csc }) {
  if (platform !== 'win32') return null;
  let src;
  try { src = fs.readFileSync(SRC); } catch { return null; }
  const exe = path.join(dir, `meta-jobguard-${crypto.createHash('sha256').update(src).digest('hex').slice(0, 12)}.exe`);
  if (fs.existsSync(exe)) return { exe };
  const c = csc.find(f => fs.existsSync(f));
  return c ? { exe, c, tmp: `${exe}.${process.pid}.tmp.exe` } : null;
}
const CSC_ARGS = tmp => ['-nologo', '-optimize', `-out:${tmp}`, SRC];
function jobguardSettle(p, ok) {
  if (!ok || !fs.existsSync(p.tmp)) { try { fs.unlinkSync(p.tmp); } catch { /* no temp exe was written: nothing to remove, null below */ } return null; }
  try { fs.renameSync(p.tmp, p.exe); } catch { try { fs.unlinkSync(p.tmp); } catch { /* a racer won */ } }
  return fs.existsSync(p.exe) ? p.exe : null;
}

/** the helper's path when it is already compiled (never compiles), else null: kills.mjs lists processes with it, without a stall */
export function jobguardCached({ platform = process.platform, dir = scratchRoot(), csc = CSC } = {}) {
  const p = jobguardPlan({ platform, dir, csc });
  return p && !p.c ? p.exe : null;
}

/** the compiled helper's path (compiled once per source version), or null off Windows / without csc. Blocks while it compiles:
 * a process with a heartbeat (the supervisor) uses jobguardExeAsync */
export function jobguardExe({ platform = process.platform, dir = scratchHome(), csc = CSC } = {}) {
  const p = jobguardPlan({ platform, dir, csc });
  if (!p?.c) return p?.exe ?? null;
  const r = spawnSync(p.c, CSC_ARGS(p.tmp), { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return jobguardSettle(p, r.status === 0);
}

/** the compiled helper copied into a temp folder a child process is given (scratch.mjs tempEnv): without it every test file compiled its own there, 1.2 s in 92 of 367 files */
export function lendJobguard(dir) {
  const exe = jobguardExe(), home = scratchRoot(dir);
  if (exe) try { fs.mkdirSync(home, { recursive: true, mode: 0o700 }); fs.copyFileSync(exe, path.join(home, path.basename(exe))); } catch { /* the child compiles one */ }
}

/** jobguardExe without blocking the event loop (CI-RED-D5B3788: a first-use compile in a fresh TEMP stopped the supervisor's
 * heartbeat for the whole csc run - seconds under load - and a sweep marked the live run lost). Resolves the path or null. */
export function jobguardExeAsync({ platform = process.platform, dir = scratchHome(), csc = CSC, timeoutMs = 60000 } = {}) {
  const p = jobguardPlan({ platform, dir, csc });
  if (!p?.c) return Promise.resolve(p?.exe ?? null);
  return new Promise(res => {
    let child, done = false;
    const resolve = ok => { if (!done) { done = true; res(jobguardSettle(p, ok)); } };
    try { child = spawn(p.c, CSC_ARGS(p.tmp), { stdio: 'ignore', windowsHide: true, timeout: timeoutMs }); }
    catch { return resolve(false); }
    child.on('error', () => resolve(false));
    child.on('exit', code => resolve(code === 0));
  });
}

// MSVCRT command-line quoting of one argument (CommandLineToArgvW rules)
export function winQuote(a) {
  if (a !== '' && !/[\s"]/.test(a)) return a;
  let out = '"', bs = 0;
  for (const ch of a) {
    if (ch === '\\') { bs++; continue; }
    if (ch === '"') { out += '\\'.repeat(bs * 2 + 1) + '"'; bs = 0; continue; }
    out += '\\'.repeat(bs) + ch; bs = 0;
  }
  return out + '\\'.repeat(bs * 2) + '"';
}

// proc-hygiene (B, C; census 2026-11-19): the 33 git.exe and 7 powershell.exe found orphaned had never run - one thread, SUSPENDED,
// no CPU: their parent (a node of Norn, gh, Git's cmd\git.exe launcher) was killed between CreateProcess and the resume (a taskkill
// /T, a spawnSync timeout, a reap). No timeout on the direct child reaches them; a job does. boundedSync runs the child under
// `jobguard run`, whose own job holds every descendant from birth and dies at the timeout, at the child's exit, or with the helper.
let jgExe, rsOf = () => null;
/** rustbin.mjs hands its norn-jobguard path here (this module is a leaf: it imports no part of Norn) */
export function useRunHelper(of) { rsOf = of; }
/** the `run` helper of a bounded child: norn-jobguard when its content-named file exists (built: setup, run start, Done check),
 * else the C# helper - compiled when missing, or (compile false: never block the event loop) only if already cached - else '' */
export function runExe({ platform = process.platform, rs, compile = true } = {}) {
  if (platform !== 'win32') return '';
  if (rs === undefined) rs = rsOf();   // only here: naming the binary hashes its sources (sync reads), never needed off Windows
  if (rs && fs.existsSync(rs)) return rs;
  return compile ? (jgExe ??= jobguardExe() || '') : (jgExe || jobguardCached() || '');
}
const PATHEXT = ['.exe', '.com'];
// the program's full path from PATH (CreateProcess would search the cwd first: a worktree's git.exe must never run); else as given
// found once per program and PATH: the lookup stats files, a sync call a dashboard GET (boundedAsync) must not make each time
const FOUND = new Map();
function resolveExe(file, env = process.env) {
  if (/[\\/]/.test(file)) return file;
  const p = env.PATH ?? env.Path ?? Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '', key = file + '\0' + p;
  const names = path.extname(file) ? [file] : PATHEXT.map(e => file + e), hit = () => { for (const d of p.split(';').filter(Boolean)) for (const n of names) { const f = path.join(d.replace(/"/g, ''), n); if (fs.existsSync(f)) return f; } return file; };
  if (!FOUND.has(key)) FOUND.set(key, hit());
  return FOUND.get(key);
}
// The child can itself exit 124 or 127. Only translate a helper diagnostic, and never blame a missing executable for a failed wait.
function runResult(r, op, file) {
  if (r.status !== 124 && r.status !== 127) return r;
  const s = String(r.stderr || '');
  if (r.status === 124 && /^jobguard-timeout/m.test(s)) return { ...r, status: null, signal: 'SIGTERM', error: Object.assign(new Error(`${op} ${file} ETIMEDOUT`), { code: 'ETIMEDOUT' }) };
  if (r.status === 127 && /^jobguard-err /m.test(s)) {
    const code = /^jobguard-err CreateProcess:/m.test(s) ? 'ENOENT' : 'EIO';
    return { ...r, status: null, error: Object.assign(new Error(`${op} ${file} ${code} (${s.trim()})`), { code }) };
  }
  return r;
}
/** spawnSync's shape ({ status, signal, stdout, stderr, error }) with a timeout that kills the child's whole tree (Windows: jobguard
 * run; POSIX or no helper: spawnSync's own timeout, direct child only). opts: timeout (ms, required), cwd, env, input, encoding, maxBuffer */
export function boundedSync(file, args, { timeout, cwd, env, input, encoding = 'utf8', maxBuffer = 64 << 20, exe } = {}) {
  if (!(timeout > 0)) throw new Error('boundedSync needs a timeout');
  const base = { cwd, env, encoding, maxBuffer, windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }) };
  if (exe === undefined) exe = runExe();
  if (!exe) return spawnSync(file, args, { ...base, timeout });
  const r = spawnSync(exe, ['run', String(timeout), cwd || '-', [resolveExe(file, env), ...args].map(winQuote).join(' ')], { ...base, timeout: timeout + 10000 });
  return runResult(r, 'spawnSync', file);
}

// git does its housekeeping (loose objects into packs) at the end of a commit, a merge or a fetch, on Windows inside that command. Cut there - boundedSync's limit,
// a run's end - it leaves objects/maintenance.lock, and with that in place every later one ends at once, with exit 0 and no word: one repository had none for 19 days
// (44,306 loose objects, 298 MB). So git starts none in Norn's processes, their runs and the test suite; the clean-up does it, with time enough (cleanstores.mjs gitRows)
const GIT_C = 'GIT_CONFIG_PARAMETERS';   // git's own variable, no switch of Norn's: what `git -c` hands to the gits it starts
/** env, changed: git starts no housekeeping of its own. In the variable of `git -c`, behind what is in it; asked twice it is set once. Not by GIT_CONFIG_COUNT and its KEY_n and
 *  VALUE_n: Codex can drop the names with KEY in them and hand the count on, and every git command fails then */
export function noHousekeeping(env) {
  const off = "'maintenance.auto=false'", had = env[GIT_C];
  if (!had?.includes(off)) env[GIT_C] = had ? `${had} ${off}` : off;
  return env;
}

/** boundedSync off the event loop (the async git of branches.mjs and the sync loop): resolves the same shape, never rejects. Never
 * compiles the C# helper (that blocks): no built helper = execFile's own timeout, direct child only */
let exeA = '';
export function boundedAsync(file, args, { timeout, cwd, env, encoding = 'utf8', maxBuffer = 64 << 20, exe } = {}) {
  if (!(timeout > 0)) throw new Error('boundedAsync needs a timeout');
  if (exe === undefined) exe = exeA ||= runExe({ compile: false });   // found once: naming the helper hashes sources, stats its file (sync); none yet = asked again
  const base = { cwd, env, encoding, maxBuffer, windowsHide: true };
  return new Promise(ok => {
    const done = (e, out, err) => {
      const r = { status: e ? (Number.isInteger(e.code) ? e.code : null) : 0, signal: e?.signal ?? null, stdout: out ?? '', stderr: err ?? '', ...(e && !Number.isInteger(e.code) ? { error: e } : {}) };
      ok(exe ? runResult(r, 'execFile', file) : r);
    };
    let c;
    try { c = exe ? execFile(exe, ['run', String(timeout), cwd || '-', [resolveExe(file, env), ...args].map(winQuote).join(' ')], { ...base, timeout: timeout + 10000 }, done) : execFile(file, args, { ...base, timeout }, done); }
    catch (e) { return done(e, '', ''); }
    c.stdin?.end();
  });
}
