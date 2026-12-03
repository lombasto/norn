// code-heat S5 (PLAN-code-heat 2.3): a profiler session a person starts. `norn code time run [--seconds N] [--out FILE] --
// <command> [<args>]` runs that one Norn command as a child with NORN_TIME_SESSION=<file> in its environment. At the child's entry
// (norn.mjs, before anything else is measured) sessionProcess sees the variable and holds one profile for the whole run: the profiler
// alone, at the finest interval asked (100 us), and NOT counted (countProcess, countServer and timeServer are skipped): the code runs
// optimised at its real speed and the profile names the right function (PLAN 0, "start order": a profiler that starts with the
// process, never one attached late). The variable is removed from the child's own environment at once, so a Norn process it starts
// is measured as always and never writes over the session's file. At the child's exit the raw V8 profile is written as it is (its
// call frames re-escaped: codetime.mjs parseProfile), so Chrome DevTools and VS Code open it as a flame chart. The parent then
// writes <same name>.top.json beside it and prints the top functions and lines. The file holds names, paths, lines and times: V8's
// call frames carry no argument and no value. A session never enters the 7-day store: its speed is not the counted processes' speed.
// --seconds N ends a command that does not end by itself (`dash`): the child sets one unref'd timer that calls process.exit(0), so
// the exit hand-over runs (no signal: a signal's behaviour differs on Windows). A dashboard session is a SECOND dashboard on --port 0:
// this command never attaches to the live one and never restarts it. Kept: the newest 10 sessions, at most 100 MB together.
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { timeDir, parseProfile, compactProfile } from './codetime.mjs';

export const SESSION = { v: 1, interval_us: 100, keep: 10, max_bytes: 100 * 1024 * 1024, top: 20, print: 15 };
export const RUN_USAGE = 'usage: norn code time run [--seconds N] [--out FILE] [--project P | --state D] -- <command> [<args>]   (runs that one Norn command '
  + 'with V8\'s profiler alone from its first line, uncounted, one sample every 0.1 ms asked; writes the raw profile to <state>/code/time/sessions/'
  + '<YYYYMMDD>-<HHMMSS>-<cmd>.cpuprofile (or FILE; Chrome DevTools and VS Code open it) and <same name>.top.json; prints the top 15 functions and lines. '
  + '--seconds N ends the command after N seconds; `dash` needs it and runs as a second dashboard on a free port; docs/code-time.md "A session")';
export const sessionsDir = state => path.join(timeDir(state), 'sessions');
const NORN = fileURLToPath(new URL('../bin/norn.mjs', import.meta.url)), ROOT = path.resolve(path.dirname(NORN), '..', '..');
const fold = s => (process.platform === 'win32' ? s.toLowerCase() : s);
const topOf = f => f.replace(/\.cpuprofile$/, '') + '.top.json';

let on = false;
/** this process runs as a session (dashCmd then starts neither countServer nor timeServer) */
export const inSession = () => on;

/** at norn.mjs's entry, first: with NORN_TIME_SESSION=<file> the whole run is profiled and written there at the exit -> true; else false */
export function sessionProcess(env = process.env) {
  const file = env.NORN_TIME_SESSION, seconds = Number(env.NORN_TIME_SESSION_SECONDS);
  if (!file) return false;
  delete env.NORN_TIME_SESSION; delete env.NORN_TIME_SESSION_SECONDS;
  const p = v8.startCpuProfile({ sampleInterval: SESSION.interval_us / 1000 });
  on = true;
  // first among the exit listeners, so no other exit work is in the profile; never changes the exit code
  process.prependListener('exit', () => { try { fs.writeFileSync(file, JSON.stringify(parseProfile(p.stop()))); } catch (e) { process.stderr.write(`code time run: no profile written: ${e.message}\n`); } });
  if (seconds > 0) setTimeout(() => process.exit(0), seconds * 1000).unref();
  return true;
}

/** a V8 profile -> the .top.json object: the real interval (wall over samples), the busy time (wall - idle) and the top functions and
 *  lines of every file the profile names (paths under the repo root relative, others whole; Node's own code is in neither list) */
export function sessionTop(profile, { cmd, at, root = ROOT, top = SESSION.top }) {
  const m = compactProfile(profile, 'file:///'), us = profile.endTime - profile.startTime, n = profile.samples.length, under = fold(pathToFileURL(root).href + '/').slice('file:///'.length);
  const name = f => (fold(f).startsWith(under) ? f.slice(under.length) : process.platform === 'win32' ? f : '/' + f);
  const files = Object.entries(m?.files ?? {});
  const fns = files.flatMap(([f, x]) => x.f.map(([fn, line, self, total]) => [name(f), fn, line, self, total])).sort((a, b) => b[3] - a[3] || b[4] - a[4]).slice(0, top);
  const lines = files.flatMap(([f, x]) => x.l.map(([line, self]) => [name(f), line, self])).sort((a, b) => b[2] - a[2]).slice(0, top);
  return { v: SESSION.v, at, cmd, seconds: +(us / 1e6).toFixed(3), samples: n, interval_us: n ? +(us / n).toFixed(1) : null, busy_us: m ? m.wall_us - m.idle_us : 0, fns, lines };
}

/** the newest SESSION.keep sessions in dir, at most max_bytes together (the newest always stays); the rest removed -> the names removed */
export function pruneSessions(dir, { keep = SESSION.keep, max_bytes = SESSION.max_bytes } = {}) {
  let names, bytes = 0;
  try { names = fs.readdirSync(dir).filter(n => n.endsWith('.cpuprofile')).sort().reverse(); } catch { return []; /* no sessions folder yet: nothing to remove */ }
  const size = f => { try { return fs.statSync(f).size; } catch { return 0; /* a session without its .top.json: its profile alone counts */ } }, gone = [];
  names.forEach((n, i) => {
    const f = path.join(dir, n);
    bytes += size(f) + size(topOf(f));
    if (i === 0 || (i < keep && bytes <= max_bytes)) return;
    for (const x of [f, topOf(f)]) fs.rmSync(x, { force: true });
    gone.push(n);
  });
  return gone;
}

const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);   // YYYYMMDD-HHMMSS, UTC
/** run one session: argv the Norn arguments (entry: the script the child runs) -> { code, file, top } | { code, why } */
export function runSession({ argv, state, out, seconds, entry = NORN, env = process.env, now = Date.now(), stdio = 'inherit' }) {
  const cmd = /^[a-z][a-z-]*$/.test(argv[0] ?? '') ? argv[0] : '?', dir = sessionsDir(state);
  let file = out ? path.resolve(out) : path.join(dir, `${stamp(now)}-${cmd}.cpuprofile`);
  for (let i = 2; !out && fs.existsSync(file); i++) file = path.join(dir, `${stamp(now)}-${cmd}-${i}.cpuprofile`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const child = { ...env, NORN_TIME_SESSION: file };
  if (seconds) child.NORN_TIME_SESSION_SECONDS = String(seconds);
  const r = spawnSync(process.execPath, [entry, ...argv], { env: child, stdio, windowsHide: true });
  if (!fs.existsSync(file)) return { code: r.status ?? 1, why: `the command wrote no profile (exit ${r.status ?? r.signal})` };
  const top = sessionTop(JSON.parse(fs.readFileSync(file, 'utf8')), { cmd, at: now });
  fs.writeFileSync(topOf(file), JSON.stringify(top));
  pruneSessions(dir);
  return { code: r.status ?? 1, file, top };
}

const ms = us => `${(us / 1000).toFixed(1)} ms`.padStart(11);
/** `norn code time run ...`: o: { out, err, where(flags) -> { state }, now } -> the child's exit code (2 usage, 3 no profile) */
export function runCmd(argv, { out, err, where, now = Date.now() }) {
  const cut = argv.indexOf('--'), f = {}, norn = cut < 0 ? [] : argv.slice(cut + 1);
  let w;
  try {
    const own = cut < 0 ? argv : argv.slice(0, cut);
    for (let i = 0; i < own.length; i++) {
      const k = own[i].replace(/^--/, '');
      if (!['seconds', 'out', 'project', 'state'].includes(k) || own[i] === k) throw new Error(`unexpected ${own[i]}`);
      if (i + 1 >= own.length) throw new Error(`${own[i]} needs a value`);
      f[k] = own[++i];
    }
    if (!norn.length) throw new Error('name the Norn command after --');
    if (f.seconds !== undefined && !/^[1-9]\d*$/.test(f.seconds)) throw new Error('--seconds N: a whole number from 1');
    if (norn[0] === 'dash') {
      if (['restart', '--background'].includes(norn[1]) || norn.includes('--port')) throw new Error('a dashboard session is a second dashboard on a free port: no restart, --background or --port');
      if (!f.seconds) throw new Error('a dashboard does not end by itself: give --seconds N');
      norn.push('--port', '0', '--no-open');
    }
    w = where(f);
  } catch (e) { err('error: ' + e.message); err(RUN_USAGE); return 2; }
  const r = runSession({ argv: norn, state: w.state, out: f.out, seconds: Number(f.seconds) || 0, now });
  if (!r.file) { err('code time run: ' + r.why); return 3; }
  const t = r.top;
  out(`code time run: ${t.cmd}, ${t.seconds} s, ${t.samples} samples (one every ${t.interval_us} us), busy ${ms(t.busy_us).trim()}, uncounted, the profiler alone from the entry`);
  out('functions (self, total):');
  for (const [file, name, line, self, total] of t.fns.slice(0, SESSION.print)) out(`  ${ms(self)} ${ms(total)}  ${file}:${line} ${name}`);
  out('lines (self):');
  for (const [file, line, self] of t.lines.slice(0, SESSION.print)) out(`  ${ms(self)}  ${file}:${line}`);
  out(r.file);
  return r.code;
}
