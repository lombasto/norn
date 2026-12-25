// fair-slots 5c / 6 (2026-11-19): test processes that outlive their test. A run's supervisor is detached (a real run outlives its
// launcher), so when ci-suite kills a test file at its cap or a worker dies mid-test the teardown never runs, and Windows does not kill
// orphans: supervisor + fake-executor pairs from a killed suite's temp folders, a guard-dash test with its
// headless Edge, a meta-leak `node -e` keeper - alive 1-2 days, two supervisors polling for ever (6,000 s CPU each).
//   the test owner: tests/helpers/tmp.mjs puts META_TEST_OWNER=<pid>:<start ms> in its env, so every process a test starts inherits
//                   it; a supervisor that has one exits once that process is gone (supervisor.mjs: the pid each beat, its start time
//                   every OWNER_PROBE_MS, so a reused pid cannot keep it alive).
//   the sweep:      the tick kills a process whose command line names a folder of Norn's scratch home (scratch.mjs) only on the
//                   evidence of derelictVerdict - its parent dead or its dir deleted, no live run owns it, older than 2 h - and records
//                   each kill with that evidence (<state>/derelicts.jsonl + tick.log). The listing and the kill are injectable.
//                   So goes Norn's own helper of a bounded child that never ran (its parent was killed before it could), 2 h after the
//                   limit it ends at and whatever folder it names: the clean-up leaves a lane's folder that a running program names.
// derelictVerdict is pure (a process row + its facts -> { kill, why }): the proc-hygiene lane's sweep uses the same rule.
import fs from 'node:fs';
import path from 'node:path';
import { helperLimit, listProcs, unborn } from './strays.mjs';
import { inTemp, machineTemp } from './scratch.mjs';
import { runFacts, projectStates } from './runfacts.mjs';
import { killTree } from './killtree.mjs';

export const TEST_OWNER = 'META_TEST_OWNER';
export const DERELICT_HOURS = 2;
export const SAME_START_MS = 120e3;            // a start time within it of the recorded one is the same process (a pid reused later starts after that)
export const OWNER_PROBE_MS = 30e3;            // a supervisor re-reads its test owner's start time at most this often (a PowerShell spawn on Windows)
export const SWEEP_MS = 15 * 60e3;             // one machine-wide sweep per window, whichever tick comes first (the stamp's mtime)
export const DERELICTS_FILE = 'derelicts.jsonl';

/** the env value naming this process as the test owner: <pid>:<start ms> (performance.timeOrigin = the process start, no probe) */
export const testOwnerValue = (pid = process.pid, started = Math.round(performance.timeOrigin)) => `${pid}:${started}`;
/** the test owner an env names -> { pid, started } | null (not inside a test) */
export function testOwner(env = process.env) {
  const m = /^(\d+):(\d+)$/.exec(String(env[TEST_OWNER] ?? ''));
  return m ? { pid: Number(m[1]), started: Number(m[2]) } : null;
}
/** why the test owner is gone, or null while it lives. alive = its pid answers; start = its OS start time (undefined = not probed
 * yet, null = no such process) */
export function ownerGoneWhy(owner, { alive, start }) {
  if (!alive || start === null) return `its test process ${owner.pid} is gone`;
  if (Number.isFinite(start) && Math.abs(start - owner.started) > SAME_START_MS) return `its test process ${owner.pid} is gone (the pid now names a process started ${new Date(start).toISOString()})`;
  return null;
}

const fwd = s => String(s ?? '').split('\\').join('/');
const SEG = '[^/\\s"\'=;,]+', HOME = 'norn(?:-\\d+)?';   // scratch.mjs scratchRoot
const TEST_DIR = new RegExp(`^${HOME}/(?:ci-${SEG}(?:/${SEG}(?:/${HOME}/${SEG})?)?|${SEG})`, 'i');
const NOT_TEST = new RegExp(`^${HOME}/meta-jobguard-`, 'i');   // the cached job helper exe (bounded.mjs), not a test's dir
// the machine's temp folder in both its spellings: Windows gives a process of the user's session the 8.3 one (LONGNA~1), and a command line can hold the long one
const tempRoots = () => { const t = machineTemp(); try { return [...new Set([t, fs.realpathSync.native(t)])]; } catch { return [t]; /* a TEMP that is not there: nothing names it */ } };
/** the scratch folder a command line names (the deepest of <tmp>/norn/X and, below a suite's X = ci-*, X/pN and X/pN/norn/Y), or null */
export function testDirOf(cmd, tmpRoots = tempRoots(), { win = process.platform === 'win32' } = {}) {
  const c = fwd(cmd), lc = win ? c.toLowerCase() : c;
  let best = null;
  for (const r of tmpRoots) {
    const root = fwd(r).replace(/\/+$/, '') + '/', lr = win ? root.toLowerCase() : root;
    for (let i = lc.indexOf(lr); i >= 0; i = lc.indexOf(lr, i + 1)) {
      const m = TEST_DIR.exec(c.slice(i + root.length));
      if (m && !NOT_TEST.test(m[0]) && (!best || m[0].length + root.length > best.length)) best = c.slice(i, i + root.length) + m[0];
    }
  }
  return best;
}

/**
 * THE evidence rule (pure). p: { pid, ppid, name, created (ms), cmd, threads, cpu }; f: { now, dir (the test dir its command line names, or null),
 * limit (Norn's own helper's: strays.mjs helperLimit, or null), dirGone, parentDead, owner (what live run owns it, or null), hours (default
 * DERELICT_HOURS) } -> { kill, why }. Kill only when ALL hold: it names a test dir or is that helper and never ran, no live run owns it, it is older than
 * `hours` (the helper: past its limit), and its parent is dead or its dir deleted. A helper of a real run (it names no test dir) that has run once is never one, whatever a wrong clock says of its age and its parent.
 */
export function derelictVerdict(p, f) {
  const hours = +((f.hours ?? DERELICT_HOURS) + (f.limit ?? 0) / 3600e3).toFixed(2);
  if (!f.dir && !f.limit) return { kill: false, why: 'names no test temp dir' };
  if (!f.dir && !unborn(p)) return { kill: false, why: 'Norn\'s own helper, and nothing shows that it never ran' };
  if (f.owner) return { kill: false, why: `owned by ${f.owner}` };
  if (!Number.isFinite(p.created)) return { kill: false, why: 'start time unknown' };
  const h = (f.now - p.created) / 3600e3;
  if (h < hours) return { kill: false, why: `${h.toFixed(1)} h old (< ${hours} h)` };
  if (!f.parentDead && !f.dirGone) return { kill: false, why: `its parent ${p.ppid} lives${f.dir ? ` and ${f.dir} exists` : ''}` };
  return { kill: true, why: [f.parentDead ? `parent ${p.ppid} gone` : null, f.dirGone ? `${f.dir} deleted` : null, f.limit ? `Norn's own helper of a child bounded to ${f.limit / 1000} s${unborn(p) ? ', which never ran' : ''}` : null, 'no live run owns it', `${h.toFixed(1)} h old`].filter(Boolean).join('; ') };
}

/** the facts of every process row: [{ p, f }]. live: the pids of live runs (supervisor + executor, runfacts.mjs); self: this process
 * (it and its ancestors are never derelict) */
export function derelictFacts(procs, { live = new Set(), now = Date.now(), tmpRoots = tempRoots(), exists = fs.existsSync, self = process.pid, win } = {}) {
  const byPid = new Map(procs.map(p => [p.pid, p]));
  const mine = new Set();
  for (let x = byPid.get(self), n = 0; x && n < 64 && !mine.has(x.pid); x = byPid.get(x.ppid), n++) mine.add(x.pid);
  const ownerOf = p => {
    if (mine.has(p.pid)) return 'this process (or its ancestor)';
    for (let x = p, n = 0; x && n < 64; x = byPid.get(x.ppid), n++) { if (live.has(x.pid)) return `live run pid ${x.pid}`; if (x.ppid === x.pid) break; }
    return null;
  };
  return procs.map(p => {
    const dir = testDirOf(p.cmd, tmpRoots, win === undefined ? {} : { win }), par = byPid.get(p.ppid);
    // a parent younger than the child holds a reused pid: the real parent is gone
    const parentDead = !(p.ppid > 1) || !par || (Number.isFinite(par.created) && Number.isFinite(p.created) && par.created > p.created);
    return { p, f: { now, dir, limit: helperLimit(p), dirGone: !!dir && !exists(dir), parentDead, owner: ownerOf(p) } };
  });
}

/** the derelicts of a process list, killed: [{ pid, ppid, name, created, cmd, dir, why, killed, error? }] (kill(pid) throws = not killed) */
export function sweepDerelicts(procs, { kill, ...o } = {}) {
  const out = [];
  for (const { p, f } of derelictFacts(procs, o)) {
    const v = derelictVerdict(p, f);
    if (!v.kill) continue;
    const row = { pid: p.pid, ppid: p.ppid, name: p.name, created: new Date(p.created).toISOString(), cmd: p.cmd, dir: f.dir, why: v.why, killed: true };
    try { kill(p.pid); } catch (e) { row.killed = false; row.error = e.message; }
    out.push(row);
  }
  return out;
}

// orphan-loops S1 (owner 2026-12-03, "watch loop spam"): a shell loop that calls norn - a controller's hand-written Monitor watch
// (`while true; norn runs; gh pr list; sleep 45`) - lives on when its Monitor or session ends; ~100 ran at once, each pass a norn, a gh
// and a git. norn wait (wake.mjs) replaces them; these are the ones left behind: a shell, its loop calling norn in its command line or in
// the script file it runs, its parent gone (a pid reused by a younger process counts as gone), no live run above it, older than LOOP_MIN.
export const LOOP_MIN = 60;
export const LOOP_STOP_MAX = 5;    // the tick stops at most this many a pass, the oldest first
const SHELL = /^(?:bash|sh|dash|zsh|ksh)(?:\.exe)?$/i;
const LOOPS = /\b(?:while|until|for)\b[^]*?\bdo\b/;
const CALLS_NORN = /(?:^|[\s;|&('"`=/])norn(?:\.mjs|\.cmd)?(?=$|[\s;|&)'"`])/m;
const SCRIPT_RE = /[^\s'"=;|&()]+\.(?:sh|bash)(?=$|[\s'";|&)])/g;
const gitBashPath = p => /^\/[a-z]\//i.test(p) ? `${p[1].toUpperCase()}:${p.slice(2)}` : p;
/** a script file's text as a shell names it (a Git Bash /c/... path too); a missing or unreadable one throws */
const readScript = p => fs.readFileSync(gitBashPath(p), 'utf8').slice(0, 64e3);

/** the orphaned norn loops of a process list: [{ pid, ppid, name, created, cmd, hours, script (the file it runs, or null: inline), evidence }].
 * read(path) -> the script's text (throws = unreadable: the command line alone decides); self: this process (it and its ancestors never count) */
export function orphanLoops(procs, { live = new Set(), now = Date.now(), minutes = LOOP_MIN, read = readScript, self = process.pid } = {}) {
  const byPid = new Map(procs.map(p => [p.pid, p]));
  const parentOf = p => { const q = byPid.get(p.ppid); return q && q.pid !== p.pid && !(Number.isFinite(q.created) && Number.isFinite(p.created) && q.created > p.created) ? q : null; };
  const mine = new Set();
  for (let x = byPid.get(self), n = 0; x && n < 64 && !mine.has(x.pid); x = parentOf(x), n++) mine.add(x.pid);
  const underLive = p => { for (let x = p, n = 0; x && n < 64; x = parentOf(x), n++) if (live.has(x.pid)) return true; return false; };
  const out = [];
  for (const p of procs) {
    if (!SHELL.test(p.name) || !Number.isFinite(p.created) || now - p.created < minutes * 60e3 || parentOf(p) || mine.has(p.pid) || underLive(p)) continue;
    const scripts = [...String(p.cmd).matchAll(SCRIPT_RE)].map(m => m[0]).filter(s => !/shell-snapshots/.test(s));
    let script = null;
    const calls = t => CALLS_NORN.test(t) && LOOPS.test(t);
    if (!calls(p.cmd)) { script = scripts.find(s => { try { return calls(read(s)); } catch { return false; } }) ?? null; if (!script) continue; }
    const h = (now - p.created) / 3600e3;
    out.push({ pid: p.pid, ppid: p.ppid, name: p.name, created: p.created, cmd: p.cmd, hours: +h.toFixed(1), script, evidence: `parent ${p.ppid} gone, no live run above it, ${h.toFixed(1)} h old` });
  }
  return out;
}
const loopWhat = l => l.script ? `script ${l.script}` : `inline: ${String(l.cmd).slice(0, 120)}`;
export const orphanLoopLine = l => `orphan loop pid ${l.pid} ${l.name} ${l.hours} h old, ${loopWhat(l)}: a shell loop calling norn, ${l.evidence} - the tick stops it while policy.wake.stop_loops is on (by hand: taskkill /PID ${l.pid} /T /F | kill ${l.pid})`;
/** stop the orphaned loops, the oldest first, at most max: [{ ...orphanLoops row, killed, error? }] (kill(pid) throws = not killed) */
export function stopLoops(procs, { kill, max = LOOP_STOP_MAX, ...o } = {}) {
  return orphanLoops(procs, o).sort((a, b) => a.created - b.created).slice(0, max).map(l => {
    try { kill(l.pid); return { ...l, killed: true }; } catch (e) { return { ...l, killed: false, error: e.message }; }
  });
}

/**
 * The tick's sweep: at most once per SWEEP_MS machine-wide (a stamp in <state root>/locks), list the processes, kill the derelicts and
 * record each (<state>/derelicts.jsonl); with loops (policy.wake.stop_loops) also stop the orphaned norn loops (stopLoops, kind loop).
 * Returns its log lines. o: { list, kill, live (pids), now, tmpRoots, everyMs, env, loops, read }. With no
 * list given, a tick inside a test (META_TEST_OWNER) or on a state in the temp dir (a test fixture whose spawn dropped the env, what a run
 * tries out in its own $TEMP) lists nothing: it knows none of the machine's live runs. live (default): the live runs of this state and every state beside it.
 */
export function tickDerelicts(state, { list, kill = killTree, live, now = Date.now(), tmpRoots, everyMs = SWEEP_MS, env = process.env, loops = false, read } = {}) {
  if (!list && (testOwner(env) || inTemp(state))) return [];
  list ||= listProcs;
  const stamp = path.join(path.dirname(path.resolve(state)), 'locks', 'derelict-sweep.stamp');
  try { if (now - fs.statSync(stamp).mtimeMs < everyMs) return []; } catch { /* first sweep */ }
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  fs.writeFileSync(stamp, new Date(now).toISOString());
  const procs = list(), liveSet = live ?? runFacts(projectStates(state)).live;
  const rows = sweepDerelicts(procs, { kill, live: liveSet, now, ...(tmpRoots ? { tmpRoots } : {}) });
  const lps = loops ? stopLoops(procs, { kill, live: liveSet, now, ...(read ? { read } : {}) }) : [];
  const at = new Date(now).toISOString();
  const recs = [...rows.map(r => ({ at, by: 'tick', ...r })),
    ...lps.map(l => ({ at, by: 'tick', kind: 'loop', pid: l.pid, ppid: l.ppid, name: l.name, created: new Date(l.created).toISOString(), cmd: l.cmd, script: l.script, why: l.evidence, killed: l.killed, ...(l.error ? { error: l.error } : {}) }))];
  if (recs.length) fs.appendFileSync(path.join(state, DERELICTS_FILE), recs.map(r => JSON.stringify(r) + '\n').join(''));
  return [...rows.map(r => `derelict ${r.killed ? 'killed' : 'NOT killed'}: pid ${r.pid} ${r.name} (${r.why})${r.error ? `: ${r.error}` : ''} - ${r.cmd.slice(0, 160)}`),
    ...lps.map(l => `orphan loop ${l.killed ? 'stopped' : 'NOT stopped'}: pid ${l.pid} ${l.name} (${loopWhat(l)}; ${l.evidence})${l.error ? `: ${l.error}` : ''}`)];
}
