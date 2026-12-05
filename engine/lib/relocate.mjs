// `norn relocate --to <dir>` (RM-a-111, DIR-a-113): move a Norn install (its checkout = META_ROOT) to a new folder. A plain folder rename
// breaks it: the install stores its own absolute path in local/ (machine.json, install-manifest.json, dash.json), in the state (records,
// briefs, packs), in each registered project.json (the Norn project's root), in the ~/.local/bin launchers, in the generated agent
// files, in git's worktree records (both ends) and in the OS scheduler's task. A dry run (the default) lists every one; --apply moves the
// folder, rewrites them, repairs every worktree (git worktree repair), reinstalls the scheduler task and runs the doctor checks.
// Never moved: the Claude Code memory folders (~/.claude/projects/<mangled path>: printed for the user) and anything only a shell
// profile or Claude Code's own config names (printed as a manual step, never guessed). No link or redirect is left at the old path.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fwd, metaRoot, loadMachine, loadProject, realPath, pathKey } from './config.mjs';
import { loadState } from './records.mjs';
import { tickLockRule } from './tick.mjs';
import { readDash, pidAlive } from './dashlive.mjs';
import { adapterFor, realIo as schedIo, schedState, schedJobs } from './sched/index.mjs';
import { fail } from './clierr.mjs';
import { shaBuf as sha } from './setup.mjs';

export const RELOCATE_USAGE = 'usage: norn relocate --to <dir> [--apply] [--rename-worktrees]    (move this Norn install to <dir>: the default is a dry run listing every file it rewrites, every worktree it moves or repairs, the folder move and the Claude Code memory folders to move by hand; --apply does it, then runs the doctor checks. --rename-worktrees: lane worktrees beside the checkout (<old>-<lane>) become <new>-<lane>)';
const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'norn.mjs');
const WIN = process.platform === 'win32';
const key = p => { const a = fwd(path.resolve(p)).replace(/(.)\/+$/, '$1'); return WIN ? a.toLowerCase() : a; };
// containment by the canonical path (a Windows 8.3 short name, a junction or a symlink names the same folder as git's answer)
const under = (p, d) => { const a = pathKey(p), b = pathKey(d); return a === b || a.startsWith(b + '/'); };
const readBuf = f => { try { return fs.readFileSync(f); } catch { return null; } };   // unreadable / gone: no file to rewrite
const isText = b => !b.subarray(0, 8000).includes(0);
const git = (dir, args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
// a folder of a project's state that is never rewritten: worktrees (a repo's own files), git dirs, other homes' copies of the ledger
const SKIP_DIRS = new Set(['.git', 'wt', 'homes', 'node_modules']);
// Claude Code's memory folder of a cwd: every character but a letter or digit becomes '-' (instrchecks.mjs slugOf, the same rule)
export const mangle = p => fwd(path.resolve(p)).replace(/[^A-Za-z0-9]/g, '-');

/** the path rewrites [from, to] (forward slashes) -> a text rewriter (text) -> { text, n }. Each pair matches in its 3 spellings (C:/a,
 * C:\a, the JSON-escaped C:\\a; case-folded on Windows) and only as a whole path part: <old>/x and "<old>" match, <old>-lane does not */
export function rewriter(pairs) {
  const rules = pairs.flatMap(([a, b]) => [[a, b], ...(WIN ? [[a.replace(/\//g, '\\'), b.replace(/\//g, '\\')], [a.replace(/\//g, '\\\\'), b.replace(/\//g, '\\\\')]] : [])])
    .filter(([a], i, all) => all.findIndex(([x]) => x === a) === i)
    .map(([a, b]) => [new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-]|\\.\\w)', WIN ? 'gi' : 'g'), b]);   // a sentence's full stop ends a path; old.bak does not
  return text => { let n = 0; for (const [re, b] of rules) text = text.replace(re, () => { n++; return b; }); return { text, n }; };
}

function filesUnder(dir, skip, acc = []) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }   // a folder that cannot be listed holds nothing to rewrite
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !skip.has(key(p))) filesUnder(p, skip, acc); } else if (e.isFile()) acc.push(p);
  }
  return acc;
}

/** git's worktrees of the repo at dir -> { main, wts: [path] } | null (not a repo) */
function worktreesOf(dir) {
  const r = git(dir, ['worktree', 'list', '--porcelain']);
  if (r.status !== 0) return null;
  const paths = String(r.stdout).split(/\r?\n/).filter(l => l.startsWith('worktree ')).map(l => fwd(l.slice(9)));
  return paths.length ? { main: paths[0], wts: paths.slice(1) } : null;
}

/** the running runs and held tick locks of every project state on this machine -> refusal lines */
function busy(states, now = Date.now()) {
  const lines = [];
  for (const s of states) {
    const name = path.basename(s);
    let running = [];
    try { running = Object.values(loadState(s).items).filter(i => i.kind === 'run' && i.state === 'running').map(i => i.id); } catch { /* no records */ }
    if (running.length) lines.push(`${name}: run(s) running: ${running.join(', ')} - stop them or let them end first (norn stop <RUN>)`);
    const lf = path.join(s, 'tick.lock');
    let st = null; try { st = fs.statSync(lf); } catch { /* no lock */ }
    if (st && 'held' in tickLockRule(fs.readFileSync(lf, 'utf8'), st.mtimeMs, now)) lines.push(`${name}: a tick holds ${fwd(lf)} - wait for it to end`);
  }
  return lines;
}

/**
 * The relocation plan; writes nothing. o: { meta (the install, default META_ROOT), to, renameWorktrees, env, io (scheduler io) } ->
 * { old, nu, refused: [line], rewrites: [{ file, to, n }], worktrees: [{ repo, path, to, how }], repairs: [{ main, to, paths }],
 *   sched, memory: [{ from, to }], manual: [line], rw (the rewriter), check (the old-root rewriter, for the after check) }
 */
export function relocatePlan({ meta, to, renameWorktrees = false, env = process.env, io = schedIo } = {}) {
  const given = fwd(path.resolve(meta ?? metaRoot(env))), old = fwd(realPath(given)), nu = fwd(realPath(to)), refused = [], manual = [];
  const spellings = [...new Set([old, given])];   // the install's files may name it in either spelling
  const mf = path.join(old, 'local', 'machine.json');
  if (!fs.existsSync(mf)) return { old, nu, refused: [`no machine.json under ${old}: not a Norn install (norn setup)`], rewrites: [], worktrees: [], repairs: [], memory: [], manual, sched: null };
  if (fs.existsSync(nu)) refused.push(`${nu} exists: the target must be a new folder`);
  if (under(nu, old) || under(old, nu)) refused.push(`${nu} and ${old} contain each other: pick a folder outside the install`);
  const m = loadMachine(mf, { meta: old }), home = fwd(m.home || os.homedir());
  const projects = m.projects.map(pr => { try { return loadProject(pr.config, { home, meta: old }); } catch { return { name: pr.name, file: fwd(path.resolve(pr.config)) }; } });   // unloadable: its file is still rewritten

  // worktrees: every repo whose checkout or worktrees lie in (or, a lane's sibling worktree, beside) the install
  const base = path.basename(old), parent = key(path.dirname(old)), siblings = new Map(), kept = new Set(), worktrees = [], repairs = [], seen = new Set();
  const sibling = p => key(path.dirname(p)) === parent && path.basename(p).toLowerCase().startsWith((WIN ? base.toLowerCase() : base) + '-') ? path.basename(p).slice(base.length + 1) : null;
  const repos = [old, ...projects.map(p => p.root).filter(r => r && fs.existsSync(r))].map(worktreesOf).filter(Boolean);
  for (const r of repos) for (const w of r.wts) {
    const lane = !under(w, old) && sibling(w);
    if (lane && renameWorktrees) siblings.set(key(w), { from: fwd(path.resolve(w)), to: fwd(path.join(path.dirname(nu), `${path.basename(nu)}-${lane}`)) });
  }
  const map = p => { const a = fwd(realPath(p)); return under(a, old) ? nu + a.slice(old.length) : siblings.get(key(a))?.to ?? fwd(path.resolve(p)); };
  for (const r of repos) {
    if (seen.has(key(r.main))) continue; seen.add(key(r.main));
    // a repo whose checkout moves: every worktree's link back needs repair; one that stays: only its worktrees that move
    const moves = key(map(r.main)) !== key(r.main);
    const rows = r.wts.map(w => ({ repo: r.main, path: w, to: map(w), how: under(w, old) ? 'moves with the folder' : siblings.has(key(w)) ? 'renamed' : 'kept' }))
      .filter(x => moves || x.how !== 'kept');
    if (!rows.length) continue;
    for (const x of rows) { worktrees.push(x); if (x.how === 'kept') kept.add(key(x.path)); }
    repairs.push({ main: r.main, to: map(r.main), paths: rows.map(x => x.to) });
    for (const x of rows) if (x.how === 'renamed' && fs.existsSync(x.to)) refused.push(`${x.to} exists: worktree ${x.path} cannot be renamed to it`);
  }

  // the rewrites: <old> -> <new> everywhere; with --rename-worktrees also each sibling worktree and the lane template <old>-${lane}
  const pairs = [...spellings.map(o => [o, nu]), ...[...siblings.values()].map(s => [s.from, s.to]),
    ...(renameWorktrees ? [[`${old}-\${lane}`, `${nu}-\${lane}`]] : [])];
  const rw = rewriter(pairs), check = rewriter(spellings.map(o => [o, nu]));
  // a lane worktree beside the checkout that its project's lane_defaults.worktree finds now must be found there after the move too
  // (${root}-${lane} without --rename-worktrees, ${dev}/<old base>-${lane} with it, would lose it)
  for (const p of projects) {
    let raw; try { raw = JSON.parse(fs.readFileSync(p.file, 'utf8')).lane_defaults?.worktree; } catch { continue; }   // unreadable project.json: no template to check
    if (!raw || !p.root) continue;
    const fill = (t, root, norn) => t.replace(/\$\{(\w+)\}/g, (all, k) => ({ root, dev: fwd(path.dirname(root)), norn, state: `${norn}/state/${p.name}`, home, name: p.name })[k] ?? all);
    const before = fill(raw, p.root, old), after = rw(fill(raw, map(p.root), nu)).text;
    for (const x of worktrees) {
      const lane = key(x.repo) === key(p.root) && x.how !== 'moves with the folder' && sibling(x.path);
      if (!lane || key(before.split('${lane}').join(lane)) !== key(x.path)) continue;
      const want = after.split('${lane}').join(lane);
      if (key(want) !== key(x.to)) manual.push(`${fwd(p.file)}: lane_defaults.worktree "${raw}" finds lane ${lane} at ${x.path} now, at ${want} after the move, but its worktree will be at ${x.to} - ${renameWorktrees ? 'drop --rename-worktrees' : 'add --rename-worktrees'} or change the template`);
    }
  }
  const skip = new Set(worktrees.map(w => key(w.path)));
  const man = (() => { try { return JSON.parse(fs.readFileSync(path.join(old, 'local', 'install-manifest.json'), 'utf8')).entries || []; } catch { return []; } })();   // no manifest: no generated targets
  const outside = [...projects.map(p => p.file), path.join(home, '.local', 'bin', 'norn'), path.join(home, '.local', 'bin', 'norn.cmd'),
    ...man.map(e => e.target), path.join(home, '.codex', 'config.toml'), path.join(home, '.config', 'opencode', 'opencode.json')];
  const files = new Map();
  for (const f of [...filesUnder(path.join(old, 'local'), skip), ...filesUnder(path.join(old, 'state'), skip), ...outside]) if (f) files.set(key(f), f);
  const rewrites = [];
  for (const f of files.values()) {
    const b = readBuf(f);
    if (!b || !isText(b)) continue;
    const { n } = rw(b.toString('utf8'));
    if (n) rewrites.push({ file: fwd(path.resolve(f)), to: map(f), n });
  }

  // refused while anything runs from the install
  const states = new Set(projects.map(p => p.state).filter(Boolean).map(s => fwd(path.resolve(s))));
  try { for (const d of fs.readdirSync(path.join(old, 'state'))) if (fs.existsSync(path.join(old, 'state', d, 'records.jsonl'))) states.add(fwd(path.join(old, 'state', d))); } catch { /* no state yet */ }
  refused.push(...busy([...states]));
  const dash = readDash(old);
  if (dash && pidAlive(dash.pid)) refused.push(`the dashboard (pid ${dash.pid}, port ${dash.port}) runs from ${old}: stop it first (taskkill /PID ${dash.pid} /F | kill ${dash.pid}); start it again after the move (norn dash --background)`);

  // the scheduler task runs <old>/engine/bin/norn.mjs: reinstalled for <new> under its recorded name
  let sched = null;
  if (m.scheduler?.name) {
    const o = d => ({ name: m.scheduler.name, interval_min: m.scheduler.interval_min, node: m.node, meta: d, home });
    try {
      const a = adapterFor(m.scheduler.kind), s = schedState(a, o(old), io);
      sched = { a, from: o(old), to: o(nu), act: !s.installed ? 'none' : s.foreign ? 'foreign' : 'reinstall', owner: s.owner,
        line: `scheduler ${m.scheduler.kind} '${m.scheduler.name}': ${!s.installed ? 'not installed (nothing to move)' : s.foreign ? `runs the install at ${s.owner} - kept` : `reinstall it to run ${nu}`}` };
      // work-order W4: the beat's task is named by the install dir's hash, so it moves under the new dir's name (at the budget's cadence)
      let budget = {}; try { budget = JSON.parse(fs.readFileSync(path.join(old, 'local', 'budget.json'), 'utf8')); } catch { /* none: the default cadence */ }
      const bj = d => schedJobs(m, { node: m.node, meta: d, home }, budget)[1], bs = schedState(a, bj(old), io);
      if (bs.installed && !bs.foreign) sched.beat = { from: bj(old), to: bj(nu), line: `scheduler ${m.scheduler.kind} '${bj(old).name}': reinstall it as '${bj(nu).name}' to run ${nu}` };
    } catch (e) { sched = { act: 'none', line: `scheduler: ${e.message}` }; }
  }

  // Claude Code's memory folders of the install and of every worktree that moves (never of one that keeps its folder)
  const cfgProjects = m.claude?.projects_dir || fwd(path.join(home, '.claude', 'projects')), mo = mangle(old), memory = [];
  const keptNames = new Set([...kept].map(k => (WIN ? mangle(k).toLowerCase() : mangle(k))));
  let names = []; try { names = fs.readdirSync(cfgProjects); } catch { /* no Claude projects dir */ }
  for (const n of names) {
    const c = WIN ? n.toLowerCase() : n, o = WIN ? mo.toLowerCase() : mo;
    if (!(c === o || c.startsWith(o + '-')) || keptNames.has(c)) continue;
    const sib = [...siblings.values()].find(s => (WIN ? mangle(s.from).toLowerCase() : mangle(s.from)) === c);
    memory.push({ from: fwd(path.join(cfgProjects, n)), to: fwd(path.join(cfgProjects, sib ? mangle(sib.to) : mangle(nu) + n.slice(mo.length))) });
  }
  if (!memory.length) memory.push({ from: fwd(path.join(cfgProjects, mo)), to: fwd(path.join(cfgProjects, mangle(nu))), absent: true });

  // read, never written: files only the user or Claude Code itself keeps (the stop rule: a manual step, never a guess)
  const cfg = m.claude?.config_dir || fwd(path.join(home, '.claude'));
  const theirs = [[path.join(home, '.claude.json'), 'Claude Code\'s own config (MCP servers `norn harness install` registered, its project list): rerun norn harness install after the move'],
    [path.join(cfg, 'settings.json'), 'your Claude Code settings'], [path.join(cfg, 'settings.local.json'), 'your Claude Code settings'],
    ...['.bashrc', '.bash_profile', '.zshrc', '.zprofile', '.profile', '.config/fish/config.fish', 'Documents/PowerShell/Microsoft.PowerShell_profile.ps1',
      'Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1'].map(f => [path.join(home, f), 'your shell profile (PATH, an alias or a norn function)'])];
  for (const [f, why] of theirs) {
    const b = readBuf(f);
    const n = b && isText(b) ? rw(b.toString('utf8')).n : 0;
    if (n) manual.push(`${fwd(f)} names ${old} (${n}x) - ${why}: edit it by hand`);
  }
  const pathVar = env.PATH ?? env.Path ?? '';
  if (check(pathVar).n) manual.push(`your PATH names ${old}: change it where it is set (Windows: Settings > Environment variables; else your shell profile)`);
  return { old, nu, refused, rewrites, worktrees, repairs, sched, memory, manual, rw, check, siblings };
}

/** the plan as lines (the dry run prints them; --apply prints them as it goes) */
export function planLines(p, { apply = false } = {}) {
  const w = apply ? '' : 'would ', l = [];
  l.push(`${w}move ${p.old} -> ${p.nu}`);
  l.push(`${w}rewrite ${p.old} -> ${p.nu} in ${p.rewrites.length} file(s):`);
  for (const r of p.rewrites) l.push(`  ${r.file} (${r.n})${key(r.to) !== key(r.file) ? ` -> ${r.to}` : ''}`);
  for (const x of p.worktrees) l.push(`${w}repair worktree ${x.path}${x.how === 'kept' ? ' (kept in place)' : ` -> ${x.to} (${x.how})`} of ${x.repo}`);
  if (p.sched) l.push(p.sched.line);
  if (p.sched?.beat) l.push(p.sched.beat.line);
  for (const x of p.memory) l.push(`move by hand: ${x.from} -> ${x.to} (Claude Code's memory${x.absent ? ', not present here' : ''}; Norn never moves it)`);
  for (const x of p.manual) l.push(`manual: ${x}`);
  return l;
}

function renameRetry(a, b) {
  for (let i = 0; ; i++) {
    try { fs.renameSync(a, b); return; } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);   // an indexer / antivirus holding a file a moment
    }
  }
}

/** after the move: every rewritten file free of <old>, every worktree valid (git status works in it, git lists it, not prunable) */
export function checkMoved(p) {
  const bad = [];
  for (const r of p.rewrites) { const b = readBuf(r.to); if (!b) bad.push(`${r.to}: missing after the move`); else if (p.check(b.toString('utf8')).n) bad.push(`${r.to}: still names ${p.old}`); }
  for (const rp of p.repairs) {
    const l = git(rp.to, ['worktree', 'list', '--porcelain']), text = String(l.stdout);
    if (l.status !== 0) { bad.push(`${rp.to}: git worktree list failed: ${String(l.stderr).trim()}`); continue; }
    const listed = text.split(/\r?\n\r?\n/).filter(Boolean).map(b => ({ path: b.match(/^worktree (.+)$/m)?.[1], prunable: /^prunable/m.test(b) }));
    for (const w of rp.paths) {
      const e = listed.find(x => x.path && key(realPath(x.path)) === key(realPath(w)));
      if (!e) bad.push(`worktree ${w}: not listed by git in ${rp.to}`);
      else if (e.prunable) bad.push(`worktree ${w}: git calls it prunable in ${rp.to}`);
      const s = git(w, ['status', '--porcelain']);
      if (s.status !== 0) bad.push(`worktree ${w}: git status failed: ${String(s.stderr).trim().split(/\r?\n/)[0]}`);
    }
  }
  return bad;
}

/** the doctor of the moved install, in a child (this process's modules were loaded from the old folder) -> { code, out } */
export function doctorAt(nu, old, env = process.env) {
  const cli = under(CLI, old) ? path.join(nu, path.relative(old, CLI)) : CLI;
  const r = spawnSync(process.execPath, [cli, 'doctor'], { cwd: nu, env: env.META_ROOT ? { ...env, META_ROOT: nu } : env, encoding: 'utf8', windowsHide: true, timeout: 300000 });
  return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`.trimEnd() };
}

/** --apply: o: { io (scheduler io), doctor (nu, old) -> { code, out }, out } -> exit code (0 moved and checked, 1 a check failed) */
export function relocateApply(p, { io = schedIo, doctor = doctorAt, out }) {
  const man0 = (() => { try { return JSON.parse(fs.readFileSync(path.join(p.old, 'local', 'install-manifest.json'), 'utf8')); } catch { return null; } })();   // no manifest: no sha to follow
  // the manifest's targets / sources unedited since gen wrote them: their recorded sha follows the rewrite (an edited one stays drift)
  const okBefore = new Set();
  for (const e of man0?.entries || []) {
    const t = readBuf(e.target); if (t && sha(t) === e.sha256) okBefore.add('t ' + key(p.rw(e.target).text));
    const sf = e.source?.split('${norn}').join(p.old), s = sf && readBuf(sf); if (s && sha(s) === e.source_sha256) okBefore.add('s ' + key(p.rw(sf).text));
  }
  if (WIN && under(process.cwd(), p.old)) process.chdir(path.dirname(p.old));   // Windows refuses to move a process's cwd
  fs.mkdirSync(path.dirname(p.nu), { recursive: true });
  try { renameRetry(p.old, p.nu); } catch (e) {
    out(`error: could not move ${p.old} -> ${p.nu} (${e.code || e.message}): ${e.code === 'EXDEV' ? 'the target is on another drive - pick a folder on the same one' : 'close every shell, editor and program inside it (cd out of it), then run relocate again'}; nothing changed`);
    return 1;
  }
  out(`moved ${p.old} -> ${p.nu}`);
  for (const x of p.worktrees) if (x.how === 'renamed') { renameRetry(x.path, x.to); out(`renamed worktree ${x.path} -> ${x.to}`); }
  for (const r of p.rewrites) {
    const b = readBuf(r.to); if (!b) continue;
    const { text } = p.rw(b.toString('utf8'));
    const mode = fs.statSync(r.to).mode;
    fs.writeFileSync(r.to, text, { mode }); if (!WIN) fs.chmodSync(r.to, mode);
  }
  out(`rewrote ${p.rewrites.length} file(s)`);
  const mf = path.join(p.nu, 'local', 'install-manifest.json');
  if (man0 && fs.existsSync(mf)) {
    const man = JSON.parse(fs.readFileSync(mf, 'utf8'));
    for (const e of man.entries || []) {
      const t = readBuf(e.target); if (t && okBefore.has('t ' + key(e.target))) e.sha256 = sha(t);
      const sf = e.source?.split('${norn}').join(p.nu), s = sf && readBuf(sf); if (s && okBefore.has('s ' + key(sf))) e.source_sha256 = sha(s);
    }
    fs.writeFileSync(mf, JSON.stringify(man, null, 1) + '\n');
  }
  for (const rp of p.repairs) {
    const r = git(rp.to, ['worktree', 'repair', ...rp.paths.filter(w => fs.existsSync(w))]);
    out(r.status === 0 ? `git worktree repair: ${rp.paths.length} worktree(s) of ${rp.to}` : `git worktree repair failed in ${rp.to}: ${String(r.stderr).trim()}`);
  }
  if (p.sched?.act === 'reinstall') {
    try { p.sched.a.remove(p.sched.from, io); p.sched.a.install(p.sched.to, io); out(`scheduler '${p.sched.to.name}' reinstalled: it runs ${p.nu}`); }
    catch (e) { out(`scheduler: reinstall failed (${e.message}) - run: norn sched install`); }
  }
  if (p.sched?.beat) {
    try { p.sched.a.remove(p.sched.beat.from, io); p.sched.a.install(p.sched.beat.to, io); out(`scheduler '${p.sched.beat.to.name}' installed: it runs ${p.nu}`); }
    catch (e) { out(`scheduler: the beat's reinstall failed (${e.message}) - run: norn sched install`); }
  }
  const bad = checkMoved(p);
  for (const b of bad) out(`PROBLEM ${b}`);
  out(bad.length ? `check: ${bad.length} problem(s)` : `check: no file names ${p.old}; ${p.worktrees.length} worktree(s) valid`);
  const d = doctor(p.nu, p.old);
  out(`doctor (${p.nu}):`); for (const l of d.out.split(/\r?\n/).filter(Boolean)) out('  ' + l);
  for (const x of p.memory) out(`move by hand: ${x.from} -> ${x.to} (Claude Code's memory${x.absent ? ', not present here' : ''}; Norn never moves it)`);
  for (const x of p.manual) out(`manual: ${x}`);
  return bad.length ? 1 : 0;
}

/** `norn relocate --to <dir> [--apply] [--rename-worktrees]` -> exit code (2 refused or a bad line) */
export function relocateCmd(argv, env = process.env, out, err, { io = schedIo, doctor = doctorAt } = {}) {
  let to = null, apply = false, renameWorktrees = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--to') { to = argv[++i]; if (!to) return fail(err, '--to needs a folder', RELOCATE_USAGE); }
    else if (a === '--apply') apply = true;
    else if (a === '--rename-worktrees') renameWorktrees = true;
    else return fail(err, `unexpected ${a}`, RELOCATE_USAGE);
  }
  if (!to) return fail(err, '--to <dir> is required', RELOCATE_USAGE);
  let p;
  try { p = relocatePlan({ to, renameWorktrees, env, io }); } catch (e) { return fail(err, e.message, null); }
  if (!apply) {
    out('dry run: nothing is changed (--apply does it)');
    for (const l of planLines(p)) out(l);
    for (const r of p.refused) out(`refused: ${r}`);
    return p.refused.length ? 2 : 0;
  }
  if (p.refused.length) return fail(err, `relocate refused, nothing changed: ${p.refused.join('; ')}`, null);
  return relocateApply(p, { io, doctor, out });
}
