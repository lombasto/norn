// The clean-up pass (engine/lib/clean.mjs) and its two steps for finished lanes (cleanwt.mjs). Before 22 December 2026 only the tick's own archive removed a lane's
// worktree: 99 finished lanes' folders stayed on one PC. One world of real worktrees, a case a folder: what goes, what stays and the words for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { applySettings } from '../engine/lib/policy.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { acquireLock } from '../engine/lib/wtlock.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { renderDigest } from '../engine/lib/views.mjs';
import { cleanPass, tickClean, startClean, removals, heldWork, cleanDoctorLines, cleanEnd, PASS_MS } from '../engine/lib/clean.mjs';
import { worktreeRows, laneTempRows } from '../engine/lib/cleanwt.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { fromTemplate } from './helpers/git-template.mjs';

const H = 3600e3, DAY = 24 * H, T0 = Date.now(), fwd = p => p.split(path.sep).join('/'), has = fs.existsSync, win = process.platform === 'win32';
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const put = (dir, ...files) => { for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), 'x\n'); } };
const link = (to, at) => fs.symlinkSync(to, at, win ? 'junction' : 'dir');
const age = (dir, ms) => { const t = new Date(ms); for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) if (!e.isSymbolicLink()) fs.utimesSync(path.join(e.parentPath, e.name), t, t); fs.utimesSync(dir, t, t); };
const commit = (dir, f) => { put(dir, f); git(dir, 'add', f); git(dir, 'commit', '-q', '-m', f); };
const clone = (dir, to) => git(dir, '-c', 'core.autocrlf=false', 'clone', '-q', path.join(dir, '..', '..', '..', '..', 'lib'), path.join(dir, to));   // of the submodule's repository
// a program that stands in a folder: Windows holds the folder for it
const standIn = async dir => { const c = spawn(process.execPath, ['-e', 'process.stdout.write("up"); setInterval(() => {}, 1e6)'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); await once(c.stdout, 'data'); return c; };

// a folder under <state>/wt: { by (who archived its lane), days (ago), made (its worktree, days ago), state, wt: false (a plain folder, git lists none: also where the records alone decide,
// a git call is 0.2 s here), make(dir) (what is in it), after(dir) (the same, made in the copy: git's own files name the folder) } -> what the pass says of it: [act, why it stays or goes, risk]
const GOES = 'it holds nothing that main lacks', RISK = true;
const CASES = {
  plain: [{ by: 'controller' }, 'goes', `lane plain archived 2 days ago, ${GOES}`],
  // nothing of its own: what builds make again, a clone one fetched, a worktree of this repository that is over, a file git was told not to look at and nobody changed, and one that git
  // calls modified because its size is not the index's, whatever `git diff` says
  'made-again': [{ by: 'tick', make: d => {
    put(d, 'node_modules/x/i.js', 'web/node_modules/y.js', 'target/debug/app', '.venv/lib/z.py', 'pkg.egg-info/PKG-INFO', 'src/__pycache__/m.txt', 'own/gen/o.txt'); clone(d, 'target/_deps/lib');
    git(d, 'worktree', 'add', '-q', '-b', 'own/over', path.join(d, 'target', 'wt'), 'main'); git(d, 'update-index', '--skip-worktree', '.gitignore');
    fs.writeFileSync(path.join(d, 'a.txt'), 'a\r\n'); git(d, '-c', 'core.autocrlf=true', 'add', 'a.txt'); fs.writeFileSync(path.join(d, 'a.txt'), 'a\n');
  } }, 'goes', `lane made-again archived 2 days ago, ${GOES}`],
  active: [{ wt: false, state: 'active' }, 'stays', 'lane active is active'],
  parked: [{ wt: false, state: 'parked' }, 'stays', 'lane parked is parked'],
  fresh: [{ wt: false, days: 0.25 }, 'stays', 'lane fresh was archived 6 h ago, under the 1 d of policy.clean.worktree_days'],
  'made-later': [{ wt: false, made: 0.25, make: d => put(d, '.git') }, 'stays', 'lane made-later is archived, but its worktree was made 6 h ago, under the 1 d of policy.clean.worktree_days'],   // norn lane new on an archived lane
  dirty: [{ make: d => put(d, 'new.txt') }, 'stays', 'uncommitted changes: new.txt', RISK],
  told: [{ make: d => { git(d, 'update-index', '--assume-unchanged', 'a.txt'); git(d, 'update-index', '--skip-worktree', '.gitignore'); for (const f of ['a.txt', '.gitignore']) fs.appendFileSync(path.join(d, f), 'mine\n'); } }, 'stays', 'changes git was told not to look at: .gitignore, a.txt', RISK],
  ahead: [{ make: d => commit(d, 'b.txt') }, 'stays', /^commits not on main: branch norn\/ahead at [0-9a-f]{7}$/, RISK],
  dropped: [{ make: d => commit(d, 'c.txt') }, 'stays', 'it holds work ruled dropped (DEC-1)'],
  notes: [{ make: d => put(d, 'own/a/b/NOTES.md', 'q/r/k.local', 'target/y') }, 'stays', 'ignored files that may be the only copy: own/a/b/NOTES.md, q/r/k.local', RISK],   // each once: git names q/, q/r/ and q/r/k.local
  patched: [{ make: d => { clone(d, '.venv/src/lib'); commit(path.join(d, '.venv', 'src', 'lib'), 'fix.c'); } }, 'stays', /^a repository in it, \.venv\/src\/lib: commit [0-9a-f]{7,} is on no remote$/, RISK],
  inner: [{ make: d => { git(d, 'worktree', 'add', '-q', '-b', 'own/inner', path.join(d, 'target', 'wt'), 'main'); put(d, 'target/wt/new.txt'); } }, 'stays', 'a repository in it, target/wt: uncommitted changes: new.txt', RISK],
  'sub-file': [{ make: d => put(d, 'vendor/lib/new.c') }, 'stays', 'files in a submodule that was never set up: vendor/lib', RISK],
  'sub-new': [{ make: d => { clone(d, 'vendor/lib'); put(d, 'vendor/lib/new.c'); } }, 'stays', 'a repository in it, vendor/lib: uncommitted changes', RISK],
  // git status says "?? new/" of both, and a commit of it would save two pointers
  nested: [{ make: d => { clone(d, 'new/a'); clone(d, 'new/b'); commit(path.join(d, 'new', 'b'), 'fix.c'); put(d, 'new.txt'); } }, 'stays', /^a repository in it, new\/b: commit [0-9a-f]{7,} is on no remote$/, RISK],
  fetched: [{ make: d => clone(d, 'new/a') }, 'stays', 'a repository in it, new/a: git neither tracks nor ignores it', RISK],
  'sub-same': [{ make: d => clone(d, 'vendor/lib') }, 'stays', 'it has the submodule vendor/lib, and git moves no such worktree'],
  merging: [{ after: d => fs.writeFileSync(git(d, 'rev-parse', '--git-path', 'MERGE_HEAD'), '0'.repeat(40) + '\n') }, 'stays', 'a merge or a rebase is under way in it (MERGE_HEAD)', RISK],
  locked: [{ after: d => git(d, 'worktree', 'lock', d) }, 'stays', 'locked by git worktree lock'],
  unlisted: [{ wt: false, make: d => put(d, 'x') }, 'stays', 'git lists no such worktree: nothing says whether its files are saved'],
  'no-answer': [{}, 'stays', 'git status gave no answer'],
  'no-list': [{ make: d => put(d, 'new.txt') }, 'stays', 'git did not list its new files', RISK],
  unreadable: [{}, 'stays', 'cannot be read: EPERM C:/x', RISK],
};
const real = makeGit(), odd = (repo, args, o) => {
  if ((path.basename(repo) === 'no-answer' && args.includes('status')) || (path.basename(repo) === 'no-list' && args.includes('--others'))) return null;
  if (path.basename(repo) === 'unreadable' && args.includes('ls-files')) throw Object.assign(new Error('no'), { code: 'EPERM', syscall: 'scandir', path: 'C:\\x' });
  return real(repo, args, o);
};
// what comes between the look and the removal, a day later: lanes that would go, archived 2 days ago like the ones above
const LATE = ['reopened', 'held', 'late-file', 'busy', 'served', 'serve', 'cut', 'cut-rest', 'cut-entry', 'cut-file', 'cut-open', 'by-hand'];
// the repo and its worktrees, made once; each test takes a copy
const built = base => fromTemplate('clean-world', root => {
  const repo = path.join(root, 'repo'), wt = n => path.join(root, 'state', 'proj', 'wt', n), [tip] = fastRepo(path.join(root, 'lib'), [{ ref: 'main', msg: 'l', files: { 'l.c': 'l\n' } }], { autocrlf: false });
  fastRepo(repo, [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n', '.gitignore': 'node_modules/\ntarget/\n.venv/\n*.egg-info/\n__pycache__/\nown/\n*.local\n' } }], { autocrlf: false });
  git(repo, 'update-index', '--add', '--cacheinfo', `160000,${tip},vendor/lib`); git(repo, 'commit', '-q', '-m', 'a submodule');
  git(repo, 'config', 'status.showUntrackedFiles', 'no'); git(repo, 'config', 'diff.ignoreSubmodules', 'all');   // a person's settings hide a new file from their git status, not from the pass
  for (const [n, [c]] of Object.entries({ ...CASES, ...Object.fromEntries(['second', 'away', 'checkout', ...LATE].map(n => [n, [{}]])), 'its-run': [{ wt: false }], ghost: [{ wt: false }], nobody: [{ wt: false }] })) {
    if (c.wt === false) fs.mkdirSync(wt(n), { recursive: true }); else git(repo, 'worktree', 'add', '-q', '-b', `norn/${n}`, wt(n), 'main');
    c.make?.(wt(n));
  }
  git(repo, 'worktree', 'add', '-q', '-b', 'norn/beside', path.join(root, 'lanes', 'beside'), 'main'); git(repo, 'worktree', 'add', '-q', '-b', 'mine', path.join(root, 'lanes', 'mine'), 'main');
}, base);
function world() {
  const S = mkTmp('clean-', 'proj'), base = path.dirname(path.dirname(S)), pf = path.join(base, 'project.json'), wt = n => path.join(S, 'wt', n), repo = path.join(base, 'repo');
  built(base);
  for (const [n, [c]] of Object.entries(CASES)) c.after?.(wt(n));
  for (const n of fs.readdirSync(path.join(S, 'wt'))) if (has(path.join(wt(n), '.git'))) { const t = new Date(T0 - (CASES[n]?.[0].made ?? 9) * DAY); fs.utimesSync(path.join(wt(n), '.git'), t, t); }
  fs.utimesSync(path.join(base, 'lanes', 'beside', '.git'), new Date(T0 - 9 * DAY), new Date(T0 - 9 * DAY));
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo), build_dirs: ['own/gen'], lane_defaults: { worktree: `${fwd(base)}/lanes/\${lane}` } }));
  const rec = (ev, ms) => record(S, ev, { views: false, now: () => new Date(ms) });
  const lane = n => rec({ kind: 'lane', ev: 'create', id: `L:${n}`, by: 'controller', data: { name: n } }, T0 - 9 * DAY);
  const archive = (n, { by = 'owner', days = 2 } = {}) => rec({ kind: 'lane', ev: 'archive', id: `L:${n}`, by, data: { why: 'over', ...(['owner', 'dashboard'].includes(by) ? { override: 'a test' } : {}) } }, T0 - days * DAY);
  const run = (n, dir) => rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: n, stage: 'S1', worktree: fwd(wt(dir)) } }, T0 - 5 * DAY).id;
  const end = id => rec({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, T0 - 4 * DAY);
  rec({ kind: 'decision', ev: 'create', by: 'owner', data: { lane: 'dropped', question: 'keep it?', choice: 'drop', why: 'no use', drop: { tip: git(wt('dropped'), 'rev-parse', 'HEAD'), branch: 'norn/dropped' } } }, T0 - 3 * DAY);
  for (const [n, [c]] of Object.entries(CASES)) {
    lane(n);
    if (c.state === 'parked') rec({ kind: 'lane', ev: 'park', id: `L:${n}`, by: 'controller', data: { why: 'waits' } }, T0 - 3 * DAY);
    else if (!c.state) archive(n, c);
  }
  for (const n of [...LATE, 'beside']) { lane(n); archive(n); }
  lane('away'); fs.rmSync(wt('away'), { recursive: true }); fs.rmSync(wt('by-hand'), { recursive: true });   // somebody deleted the two folders: one lane works, the other is over
  lane('first'); end(run('first', 'second')); archive('first');   // a folder only a run names
  lane('its-run'); const live = run('its-run', 'its-run'); archive('its-run', { by: 'migration' });   // the run's own start reopens the lane a moment later
  const gone = run('ghost', 'ghost'); end(gone);
  put(base, 'outside/keep.txt'); link(path.join(base, 'outside'), wt('a-link')); link(path.join(base, 'outside'), path.join(wt('made-again'), 'node_modules', 'linked'));
  const over = n => ['goes', `lane ${n} archived 2 days ago, ${GOES}`];
  const says = { ...Object.fromEntries(Object.entries(CASES).map(([n, [, ...s]]) => [n, s])), ...Object.fromEntries([...LATE, 'beside'].map(n => [n, over(n)])), 'by-hand': ['goes', 'git\'s entry of a folder that is gone'],
    second: over('first'), checkout: ['stays', 'no lane record names it'], 'its-run': ['stays', `its run ${live} is running`], ghost: ['stays', `${gone} worked in it for lane ghost, which has no record here`], nobody: ['stays', 'no lane record names it'] };
  return { S, base, repo, pf, wt, rec, says, proj: (policy = {}) => ({ ...loadProject(pf, { meta: fwd(base) }), policy }) };
}
const names = rows => rows.map(r => path.basename(r.path)).sort();

test('a finished lane\'s worktree goes a day after the archive, whoever archived it; one in use or with work nobody else has stays, and says why', () => {
  const f = world(), trees = () => git(f.repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).map(l => path.basename(l)), before = trees();
  // the tick's first pass on a state is a look: it says what will go, and the digest lists the work at risk from it. The project's own checkout lies among the lanes' folders here
  const p = { ...f.proj(), root: f.wt('checkout') }, steps = [{ name: 'worktrees', rows: worktreeRows }], look = tickClean(p, { now: () => T0, steps, git: odd }), all = Object.keys(f.says).filter(n => n !== 'checkout').sort();
  assert.deepEqual([look.errors, look.ran, names(look.rows)], [[], ['worktrees'], all], 'a row a folder; the checkout, a link, a folder beside a lane\'s and an entry a lane may want back have none');
  for (const r of look.rows) {
    const n = path.basename(r.path), [act, why, risk = false] = f.says[n], said = r.why ?? r.note;
    assert.equal(r.act, act, `${n}: ${said}`); if (why instanceof RegExp) assert.match(said, why); else assert.equal(said, why, n);
    assert.equal(!!r.risk, risk, `${n}: risk`); assert.equal(!!r.inUse, ['active', 'parked', 'fresh', 'made-later', 'its-run'].includes(n), `${n}: in use`);
  }
  assert.ok(look.rows.find(r => path.basename(r.path) === 'made-again').bytes >= 14, 'a look names the sizes');
  assert.deepEqual(trees(), before); assert.ok(all.every(n => n === 'beside' || n === 'by-hand' || has(f.wt(n))), 'a look changes nothing'); assert.ok(!has(path.join(f.S, 'clean.jsonl')));
  assert.match(look.notice.title, /^Norn will clear .+ of old files from tomorrow$/);
  const risk = digest(f.S, {}, { now: T0, git: () => null }).sections.lanes.filter(r => r.rule === 'at-risk');
  assert.deepEqual(risk.map(r => r.lane).sort(), Object.keys(CASES).filter(n => CASES[n][3]).sort());
  assert.equal(risk.find(r => r.lane === 'notes').why, `work at risk: ${fwd(f.wt('notes'))}: ignored files that may be the only copy: own/a/b/NOTES.md, q/r/k.local - move them into ${fwd(path.join(f.S, 'notes', 'notes'))}: the next clean-up then removes the folder`);
  const silent = cleanPass(p, { steps, now: () => T0, git: (repo, args, o) => (args.includes('list') ? null : real(repo, args, o)), apply: true, by: 'owner' });
  assert.deepEqual([silent.errors, silent.rows], [['worktrees: git worktree list gave no answer'], []]);
});

test('between the look and its removal a lane\'s folder is moved aside whole and judged again: what came into it, a program in it, a lane that is wanted again put it back; a removal that was cut is finished', async () => {
  const f = world(), p = f.proj(), trees = () => git(f.repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9)), listed = n => trees().some(t => path.basename(t) === n);
  const aside = n => path.join(f.S, 'wt', `_gone-${n}-1`), before = trees().length, stood = win ? await standIn(f.wt('busy')) : null;
  // what passes that were killed left: moved and not judged yet (one clean, one with a file, one whose lane works again), judged and its .git gone, only git's entry
  for (const n of ['cut', 'cut-file', 'cut-open', 'cut-rest', 'cut-entry']) git(f.repo, 'worktree', 'move', f.wt(n), aside(n));
  put(aside('cut-file'), 'new.txt'); f.rec({ kind: 'lane', ev: 'unarchive', id: 'L:cut-open', by: 'dashboard', data: {} }, T0); fs.rmSync(path.join(aside('cut-rest'), '.git')); fs.rmSync(aside('cut-entry'), { recursive: true });
  const lock = acquireLock(path.join(p.state, '..', 'locks'), f.wt('held'), { run: 'RUN-9' }), meanwhile = { reopened: () => f.rec({ kind: 'lane', ev: 'unarchive', id: 'L:reopened', by: 'dashboard', data: {} }, T0), 'late-file': () => put(f.wt('late-file'), 'late.txt') };
  const steps = [{ name: 'worktrees', rows: function* (x) { for (const r of worktreeRows(x)) { if (!r.why) meanwhile[r.lane]?.(); yield r; } } }];
  const procs = () => [{ pid: 7, name: 'server.exe', cmd: `"${f.wt('served')}${path.sep}target${path.sep}server.exe" --port 1` }];
  const r = cleanPass(p, { apply: true, by: 'owner', now: () => T0, steps, git: odd, machine: { procs } }), left = Object.fromEntries(r.rows.filter(x => x.act === 'left').map(x => [path.basename(x.path), x.why])), gone = names(r.rows.filter(x => x.act === 'gone'));
  lock.release(); stood?.kill();
  assert.deepEqual(r.errors, []);
  assert.deepEqual([left.reopened, left['late-file'], left.served, left['_gone-cut-file-1'], left['_gone-cut-open-1']], ['lane reopened is active', 'uncommitted changes: late.txt', 'the running program server.exe (7) names it', 'uncommitted changes: new.txt', 'lane cut-open is active']);
  assert.match(left.held, /is held by RUN-9/); if (win) assert.match(left.busy, /^git does not move it: failed to move /);
  const back = ['reopened', 'late-file', 'served', 'held', 'cut-file', 'cut-open', ...(win ? ['busy'] : [])], stays = Object.keys(f.says).filter(n => f.says[n][0] === 'stays');
  assert.equal(Object.keys(left).length, back.length);
  for (const n of back) { assert.ok(has(path.join(f.wt(n), 'a.txt')) && has(path.join(f.wt(n), '.git')), `${n} is whole and at its place`); assert.ok(listed(n), `${n} is git's`); }
  assert.deepEqual(gone, [...Object.keys(f.says).filter(n => f.says[n][0] === 'goes' && !back.includes(n) && !n.startsWith('cut')), '_gone-cut-1', '_gone-cut-entry-1', '_gone-cut-rest-1'].sort());
  assert.deepEqual(fs.readdirSync(path.join(f.S, 'wt')).sort(), [...stays, ...back, 'a-link'].sort(), 'nothing else is left there'); assert.deepEqual(fs.readdirSync(path.join(f.base, 'lanes')), ['mine'], 'a lane\'s folder where the project puts its lanes goes too, the one beside it is somebody\'s');
  assert.ok(has(path.join(f.base, 'outside', 'keep.txt')), 'a link inside a removed folder is unlinked, never followed');
  assert.equal(trees().length, before - gone.length - 1, 'each one is off git\'s list, with the worktree that was in made-again'); assert.ok(listed('away'), 'the entry of a folder a lane may want back stays');
  assert.ok(git(f.repo, 'branch', '--list', 'norn/plain').includes('norn/plain'), 'the branch stays: it brings the worktree back');
  const log = removals(f.S), one = log.find(x => x.lane === 'plain');
  assert.deepEqual([...new Set(log.map(x => x.by))], ['owner']); assert.deepEqual([one.end, one.branch, one.head], ['gone', 'norn/plain', git(f.repo, 'rev-parse', 'main')]);
  assert.deepEqual(log.filter(x => x.end === 'left').map(x => path.basename(x.path)).sort(), Object.keys(left).sort());
  assert.equal(loadState(f.S).items['L:reopened'].state, 'active');
});

test('a lane\'s temp folder goes a day after the lane, a check-in\'s a day after its end, one no record names after two weeks; a git worktree made in it is judged like any other', async () => {
  const S = mkTmp('clean-temp-', 'proj'), base = path.dirname(path.dirname(S)), repo = path.join(base, 'repo'), pf = path.join(base, 'project.json'), at = n => path.join(S, 'tmp', n);
  fastRepo(repo, [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n' } }], { autocrlf: false }); fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo) }));
  const rec = (ev, days) => record(S, ev, { views: false, now: () => new Date(T0 - days * DAY) });
  const lane = (n, over = 2, ev = 'archive') => { rec({ kind: 'lane', ev: 'create', id: `L:${n}`, by: 'controller', data: { name: n } }, 9); if (over) rec({ kind: 'lane', ev, id: `L:${n}`, by: ev === 'archive' ? 'migration' : 'controller', data: { why: 'over' } }, over); put(at(n), 'copy/x.txt'); };
  const run = (data, over) => { const id = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', worktree: fwd(repo), ...data } }, 5).id; if (over) rec({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, over); return id; };
  for (const n of ['over', 'reopened', 'landed', 'changed', 'filled', 'served', 'moved', 'Shared']) lane(n);
  lane('fresh', 0.25); lane('open', 0); lane('parked', 3, 'park'); const live = run({ lane: 'its-run' }); lane('its-run');
  lane('shared', 0);   // on Windows the folder of the archived lane Shared
  const checks = [run({ kind: 'checkin', lane: 'checkin' }, 2), run({ kind: 'checkin', lane: 'checkin' }, 0.5), run({ kind: 'checkin', lane: 'checkin' })]; for (const n of [...checks, 'old-name', 'new-name', '_gone-x-1', 'helper']) put(at(n), 'x.txt');
  const queued = rec({ kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', worktree: fwd(repo), lane: 'helper' } }, 5).id, last = run({ lane: 'helper' }, 3); rec({ kind: 'run', ev: 'withdraw', id: queued, by: 'controller', data: { why: 'not needed' } }, 4);   // a queue row has no end
  age(at('old-name'), T0 - 15 * DAY); age(at('new-name'), T0 - 13 * DAY); link(repo, at('a-link'));
  const own = (n, dir = n) => path.join(at(dir), 'copy', 'wt'), trees = () => git(repo, 'worktree', 'list').split('\n').length;
  for (const n of ['landed', 'changed', 'moved']) git(repo, 'worktree', 'add', '-q', '-b', `own/${n}`, own(n), 'main'); put(own('changed'), 'new.txt');
  fs.renameSync(at('moved'), at('_gone-moved-1')); put(own('moved', '_gone-moved-1'), 'new.txt');   // a removal that was cut after the move: git's entry has the old path
  const rest = 'the rest of a removal that was cut (back to its place when work came into it)';
  const says = { ...Object.fromEntries(['over', 'reopened', 'landed', 'filled', 'served'].map(n => [n, ['goes', `lane ${n} was archived 2 days ago`]])), changed: ['stays', 'the git worktree wt in it: uncommitted changes: new.txt'],
    fresh: ['stays', 'lane fresh was archived less than 1 d ago'], open: ['stays', 'lane open is active'], parked: ['stays', 'lane parked is parked'], 'its-run': ['stays', `its run ${live} is running`], Shared: ['stays', 'lane shared is active'], ...(has(at('SHARED')) ? {} : { shared: ['stays', 'lane shared is active'] }),
    [checks[0]]: ['goes', `its last run ${checks[0]} ended 2 days ago`], [checks[1]]: ['stays', `its last run ${checks[1]} ended less than 1 d ago`], [checks[2]]: ['stays', `its run ${checks[2]} is running`], helper: ['goes', `its last run ${last} ended 3 days ago`],
    'old-name': ['goes', 'no lane or run has its name, and nothing was written in it for 15 days'], 'new-name': ['stays', 'no lane or run has its name, but it was written lately'], '_gone-x-1': ['goes', rest], '_gone-moved-1': ['goes', rest] };
  const p = { ...loadProject(pf, { meta: fwd(base) }), policy: { clean: { worktree_days: 0 } } }, procs = () => [{ pid: 7, name: 'server.exe', cmd: `${at('served')}${path.sep}copy${path.sep}server.exe` }], pass = (o = {}) => cleanPass(p, { steps: [{ name: 'lane-temp', rows: laneTempRows }], now: () => T0, machine: { procs }, ...o });   // 0 keeps the worktrees: the temp folders go all the same
  const look = pass(); assert.deepEqual([look.errors, Object.fromEntries(look.rows.map(r => [path.basename(r.path), [r.act, r.why ?? r.note]]))], [[], says]); assert.deepEqual(look.rows.filter(r => r.risk).map(r => r.lane), ['changed']);
  // between its row and its removal somebody opens one again, or makes a worktree there and works in it; a program was started from one; on Windows a program that stands in one keeps it whole
  const before = trees(), stood = win ? await standIn(path.join(at('over'), 'copy')) : null, meanwhile = { reopened: () => rec({ kind: 'lane', ev: 'unarchive', id: 'L:reopened', by: 'dashboard', data: {} }, 0), filled: () => { git(repo, 'worktree', 'add', '-q', '-b', 'own/filled', own('filled'), 'main'); put(own('filled'), 'late.txt'); } };
  const steps = [{ name: 'lane-temp', rows: function* (x) { for (const r of laneTempRows(x)) { if (!r.why) meanwhile[r.lane]?.(); yield r; } } }];
  const r = pass({ apply: true, by: 'owner', steps }), left = Object.fromEntries(r.rows.filter(x => x.act === 'left').map(x => [path.basename(x.path), x.why])); stood?.kill();
  assert.deepEqual(left, { reopened: 'lane reopened is active', filled: 'uncommitted changes: late.txt', served: 'the running program server.exe (7) names it', '_gone-moved-1': 'uncommitted changes: new.txt', ...(win ? { over: left.over } : {}) }); if (win) assert.match(left.over, /^E[A-Z]+: a file in it is in use$/);
  assert.deepEqual(fs.readdirSync(path.join(S, 'tmp')).sort(), [...Object.keys(says).filter(n => says[n][0] === 'stays'), 'reopened', 'filled', 'served', 'moved', ...(win ? ['over'] : []), 'a-link'].sort()); assert.ok(has(path.join(repo, 'a.txt')));
  assert.equal(trees(), before, 'the landed one is off git\'s list too, the new one is on it'); for (const f of [path.join(own('changed'), 'new.txt'), path.join(own('filled'), 'late.txt'), path.join(own('moved'), 'new.txt'), path.join(at('over'), 'copy', 'x.txt')].slice(0, win ? 4 : 3)) assert.ok(has(f), f);
});

// 24 December: on a PC under load the pass's one list ran into its time limit, and 20 folders in a row were judged for ten minutes and left
test('a list of the running programs that gave no answer is asked for again at the next folder; one that came serves the whole pass', () => {
  const S = mkTmp('clean-blind-', 'proj'), base = path.dirname(path.dirname(S)), repo = path.join(base, 'repo'), pf = path.join(base, 'project.json'), answers = [[], [], [{ pid: 7, name: 'x.exe', cmd: 'x' }]]; let asked = 0;
  fastRepo(repo, [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n' } }], { autocrlf: false }); fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo) }));
  for (const n of ['a', 'b', 'c', 'd', 'e']) { for (const [ev, data, days] of [['create', { name: n }, 9], ['archive', { why: 'over' }, 2]]) record(S, { kind: 'lane', ev, id: `L:${n}`, by: 'migration', data }, { views: false, now: () => new Date(T0 - days * DAY) }); put(path.join(S, 'tmp', n), 'x.txt'); }
  const r = cleanPass(loadProject(pf, { meta: fwd(base) }), { steps: [{ name: 'lane-temp', rows: laneTempRows }], now: () => T0, apply: true, by: 'tick', machine: { procs: () => answers[asked++] } });
  const blind = 'the running programs could not be listed'; assert.deepEqual([r.rows.map(x => [x.act, x.why]), asked], [[['left', blind], ['left', blind], ['gone', null], ['gone', null], ['gone', null]], 3]);
  for (const n of ['c', 'd', 'e']) put(path.join(S, 'tmp', n), 'x.txt');
  let mute = 0; const never = cleanPass(loadProject(pf, { meta: fwd(base) }), { steps: [{ name: 'lane-temp', rows: laneTempRows }], now: () => T0, apply: true, by: 'tick', machine: { procs: () => { mute++; return []; } } });
  assert.deepEqual([never.rows.map(x => x.act), mute], [['left', 'left', 'left', 'left', 'left'], 3], 'each ask waits up to 30 s: a list that never comes is asked for three times, and the pass goes on to its other steps');
});

test('a lane\'s folder on a drive that is not plugged in keeps git\'s entry; it goes when the drive is back', () => {
  const S = mkTmp('clean-away-', 'proj'), base = path.dirname(path.dirname(S)), repo = path.join(base, 'repo'), pf = path.join(base, 'project.json'), wt = path.join(base, 'drive', 'far'), entries = () => git(repo, 'worktree', 'list').split('\n').length;
  fastRepo(repo, [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n' } }], { autocrlf: false }); git(repo, 'worktree', 'add', '-q', '-b', 'norn/far', wt, 'main'); fs.utimesSync(path.join(wt, '.git'), new Date(T0 - 9 * DAY), new Date(T0 - 9 * DAY));
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo), lane_defaults: { worktree: `${fwd(base)}/drive/\${lane}` } }));
  for (const [ev, days, data] of [['create', 9, { name: 'far' }], ['archive', 2, { why: 'over' }]]) record(S, { kind: 'lane', ev, id: 'L:far', by: 'controller', data }, { views: false, now: () => new Date(T0 - days * DAY) });
  const pass = () => cleanPass(loadProject(pf, { meta: fwd(base) }), { apply: true, by: 'owner', now: () => T0, steps: [{ name: 'worktrees', rows: worktreeRows }] });
  fs.renameSync(path.join(base, 'drive'), path.join(base, 'away')); assert.deepEqual([pass().rows, entries()], [[], 2]);
  fs.renameSync(path.join(base, 'away'), path.join(base, 'drive')); assert.deepEqual([pass().rows.map(r => r.act), entries(), has(wt)], [['gone'], 1, false]);
});

// steps of a test's own: rows with a note go, rows with a why stay; now() is the test's clock
const step = (name, rows, o = {}) => ({ name, rows: () => rows.map(r => ({ path: `C:/x/${name}`, note: 'old', why: null, size: () => ({ bytes: 1024 }), remove: () => null, ...r })), ...o });
const plain = () => { const S = mkTmp('clean-tick-', 'proj'), base = path.dirname(path.dirname(S)); return { p: { name: 'proj', state: S, root: base, file: path.join(base, 'project.json'), policy: {} }, last: () => JSON.parse(fs.readFileSync(path.join(S, 'clean.json'), 'utf8')), at: ms => ({ now: () => T0 + ms }) }; };

test('the tick\'s pass: an hour apart, a daily step once a day, only a look in the day after the first one, whoever starts it, nothing new past the limit; a step that fails leaves the others and is due again in an hour', () => {
  const f = plain(), spawned = [], spawnFn = (exe, args) => { spawned.push(args.slice(1)); return { pid: 7 }; }, start = ms => startClean(f.p, f.p.state, { spawnFn, now: T0 + ms });
  // nothing to remove yet: nobody is told, so the day does not start, and the next hour looks again
  const none = tickClean(f.p, { steps: [step('hourly', [{ why: 'in use' }])], ...f.at(-H) }); assert.deepEqual([none.notice, f.last().first, start(-H), start(0)], [null, null, 'clean: started pid 7', 'clean: started pid 7']); spawned.length = 0; fs.rmSync(path.join(f.p.state, 'clean.started'));
  const hourly = step('hourly', [{}]), daily = step('daily', [{ n: 3 }], { every: DAY }), bad = { name: 'bad', every: DAY, rows: () => { throw new Error('no answer'); } }, steps = [hourly, bad, daily];
  assert.equal(start(0), 'clean: started pid 7'); assert.deepEqual(spawned, [['clean', '--due', '--project', f.p.file, '--state', f.p.state]]);
  assert.equal(start(H - 1), null, 'one an hour'); assert.equal(startClean({ ...f.p, file: null }, f.p.state, { spawnFn, now: T0 + 9 * H }), null, 'no project file to name');
  const one = tickClean(f.p, { steps, ...f.at(0) });
  assert.deepEqual(one.rows.map(r => r.act), ['goes', 'goes']); assert.equal(one.notice.title, 'Norn will clear at least 2.0 KB of old files from tomorrow', 'nobody knows what the step that failed would list'); assert.match(one.notice.body, /"norn clean --project proj" lists them/); assert.deepEqual(removals(f.p.state), []);
  assert.equal(cleanEnd(one, 'proj')[0], 'at least 4 would go (at least 2.0 KB); norn clean proj --apply --as owner removes them');
  assert.deepEqual([{ errors: ['temp: EPERM'] }, { errors: [], cut: 'worktrees' }, { errors: [] }].map(x => cleanEnd({ rows: [], ...x }, 'proj')[0]), ['nothing found so far', 'nothing found so far', 'nothing to clean up'], 'a look that did not see all does not say there is nothing');
  assert.equal(tickClean(plain().p, { steps: [hourly, daily], ...f.at(0) }).notice.title, 'Norn will clear 2.0 KB of old files from tomorrow', 'a look that has seen everything');
  assert.deepEqual([start(23 * H), start(24 * H)], [null, 'clean: started pid 7'], 'the day after the first look');
  const ran = ms => tickClean(f.p, { steps, ...f.at(ms) }), byHand = ran(H);
  assert.deepEqual([byHand.rows.map(r => r.act), byHand.notice, f.last().ran], [['goes', 'goes'], null, {}], 'norn clean --due by hand in that day: a look, told once, and no step is marked as done');
  assert.deepEqual([ran(24 * H), ran(25 * H), ran(48 * H)].map(r => [r.rows.map(x => `${x.step} ${x.act}`), r.errors, r.notice]), [[['hourly gone', 'daily gone'], ['bad: no answer'], null], [['hourly gone'], ['bad: no answer'], null], [['hourly gone', 'daily gone'], ['bad: no answer'], null]]);
  assert.deepEqual(cleanDoctorLines(f.p, T0 + 48 * H), [{ level: 'warn', text: `proj: clean-up: last pass ${new Date(T0 + 48 * H).toISOString().slice(0, 16)}Z, failed: bad: no answer; 9 removed in 7 days (5.0 KB)` }], 'a row that stands for many files counts them');
  // the limit: the clock passes it inside the first step; that step and the ones after it are due again
  let t = T0 + 96 * H; const slow = step('slow', [{}, { path: 'C:/x/second', remove: () => { t += PASS_MS; return null; } }, { path: 'C:/x/third' }], { every: DAY });
  const cut = tickClean(f.p, { steps: [slow, daily], now: () => t });
  assert.deepEqual([cut.rows.map(r => r.path), cut.cut, cut.ran], [['C:/x/slow', 'C:/x/second'], 'slow', []]); assert.equal(f.last().ran.slow, undefined);
  assert.equal(cleanEnd(cut, 'proj').at(-1), 'stopped at the time limit in slow: the next pass goes on');
  const g = plain(); let u = T0; const first = tickClean(g.p, { steps: [step('many', [{ remove: () => null, size: () => { u += PASS_MS; return { bytes: 1024 }; } }, {}])], now: () => u });
  assert.deepEqual([first.cut, first.notice.title, cleanEnd(first, 'proj')[0].split(';')[0]], ['many', 'Norn will clear at least 1.0 KB of old files from tomorrow', 'at least 1 would go (at least 1.0 KB)'], 'a first look that was cut has not seen all of it');
  // what would not go is said, in the log too
  const stuck = cleanPass(f.p, { steps: [step('one', [{ remove: () => 'EBUSY: in use' }, { path: 'C:/x/throws', remove: () => { throw new Error('gone wrong'); } }])], apply: true, by: 'owner' });
  assert.deepEqual(stuck.rows.map(r => [r.act, r.why]), [['left', 'EBUSY: in use'], ['left', 'gone wrong']]); assert.equal(cleanEnd(stuck, 'proj')[0], '2 not removed');
  assert.deepEqual(removals(f.p.state).slice(-2).map(r => [r.end, r.by]), [['left', 'owner'], ['left', 'owner']]);
  assert.throws(() => cleanPass(f.p, { steps, apply: true }), /names the role/); assert.throws(() => cleanPass(f.p, { steps, only: ['nope'] }), /no step nope \(hourly, bad, daily\)/);
});

test('the day before the first removals: norn doctor and the digest say when they begin and what lists them, for a machine that sends no notices; the look sizes only what goes', () => {
  const f = plain(), sized = [], size = n => () => { sized.push(n); return { bytes: 1 }; }, steps = [step('a', [{ size: size('goes') }, { path: 'C:/x/kept', why: 'in use', size: size('kept') }])];
  const says = ms => [cleanDoctorLines(f.p, T0 + ms)[0].text.split('; ')[2] ?? null, (digest(f.p.state, {}, { now: T0 + ms, git: () => null }).sections.lanes ?? []).map(r => r.why)];
  tickClean(f.p, { steps: [step('a', [])], ...f.at(0) }); assert.deepEqual(says(0), [null, []], 'nothing would go');
  tickClean(f.p, { steps, ...f.at(5 * H) }); assert.deepEqual(sized, ['goes']);
  const words = `removals begin ${new Date(T0 + 29 * H).toISOString().slice(0, 16)}Z: norn clean --project proj lists them`;
  for (const h of [5, 28]) assert.deepEqual(says(h * H), [words, [words]]); assert.deepEqual(says(29 * H), [null, []], 'the day is over');
  assert.match(renderDigest(digest(f.p.state, f.p, { now: T0 + 6 * H, git: () => null })), new RegExp(`^- clean-up notice: ${words}$`, 'm'));
  cleanPass(f.p, { steps, now: () => T0 }); assert.deepEqual(sized, ['goes', 'goes', 'kept'], 'norn clean, by hand, sizes what stays too');
});

test('a full disk, or the user\'s share of it: the pass goes on without its marks, to the machine\'s stores too, and says why it could not keep them; a first look that cannot be kept tells nobody. A mark that cannot be written for another reason leaves its step to the next pass, and the others run', t => {
  for (const [code, full] of [['ENOSPC', true], ['EDQUOT', true], ['EBUSY', false]]) {
    const f = plain(), late = plain(), gone = [], why = `${code}: not written`, steps = [['worktrees'], ['graph', { every: DAY }], ['temp', { every: DAY, machine: true }], ['git', { every: DAY }]].map(([n, o]) => step(n, [{ remove: () => { gone.push(n); return null; } }], o));
    tickClean(f.p, { steps, ...f.at(0) });
    for (const k of ['writeFileSync', 'appendFileSync']) { const real = fs[k]; t.mock.method(fs, k, (to, ...a) => { if (full || /clean\.json\./.test(to)) throw Object.assign(new Error(why), { code }); return real(to, ...a); }); }
    const r = tickClean(f.p, { steps, ...f.at(DAY) }), look = tickClean(late.p, { steps, ...late.at(0) }); t.mock.restoreAll();
    assert.deepEqual([gone, r.errors], full ? [['worktrees', 'graph', 'temp', 'git'], [`clean.json: ${why}`]] : [['worktrees', 'graph', 'git'], [`temp: ${why}`, `clean.json: ${why}`]]);
    assert.deepEqual([look.rows.length, look.notice, has(path.join(late.p.state, 'clean.json'))], [full ? 4 : 3, null, false], code);
    gone.length = 0; tickClean(f.p, { steps, ...f.at(DAY + 1) }); assert.deepEqual(gone, ['worktrees', 'graph', 'temp', 'git'], 'what has no mark is done again');
  }
});

test('the log: a removal that two passes began at once, or a killed one and the next, is one, and it is over when the path is gone', () => {
  const f = plain(), lines = [['two', 'start', 'tick'], ['two', 'start', 'owner'], ['two', 'left'], ['two', 'gone'], ['killed', 'start', 'tick'], ['killed', 'start', 'tick'], ['killed', 'gone'], ['held', 'start', 'tick'], ['held', 'left'], ['held', 'start', 'tick'], ['held', 'gone'], ['open', 'start', 'tick'], ['long', 'start', 'tick', 8], ['long', 'gone'], ['past', 'start', 'tick', 9], ['past', 'gone', null, 8]];
  fs.writeFileSync(path.join(f.p.state, 'clean.jsonl'), lines.map(([path, act, by, days = 0]) => JSON.stringify({ ts: new Date(T0 - days * DAY).toISOString(), path, act, ...(by ? { by, bytes: 1024 } : { why: 'in use' }) }) + '\n').join(''));
  assert.deepEqual(removals(f.p.state).map(r => [r.path, r.by, r.end]), [['two', 'tick', 'gone'], ['killed', 'tick', 'gone'], ['held', 'tick', 'left'], ['held', 'tick', 'gone'], ['open', 'tick', null], ['long', 'tick', 'gone'], ['past', 'tick', 'gone']]);
  tickClean(f.p, { steps: [], ...f.at(0) }); assert.match(cleanDoctorLines(f.p, T0)[0].text, /; 4 removed in 7 days \(4\.0 KB\)$/, 'by the time each one was over');
  const big = step('big', [{ path: 'C:/x/big', size: () => ({ bytes: 1024, more: true }) }]), gone = cleanPass(f.p, { steps: [big], apply: true, by: 'owner', now: () => T0 });   // its walk was cut
  assert.deepEqual([cleanEnd(gone, 'proj')[0], cleanDoctorLines(f.p, T0)[0].text.split('; ')[1]], ['1 removed (at least 1.0 KB)', '5 removed in 7 days (at least 5.0 KB)']);
});

test('work at risk: a step that fails or is cut keeps its own last list, for the digest', () => {
  const f = plain(), at = n => path.join(f.p.state, n), says = () => heldWork(f.p.state).map(h => [path.basename(h.path), h.why]); for (const n of ['a', 'b', 'c']) fs.mkdirSync(at(n));
  const risk = (n, why) => ({ path: at(n), why, risk: true }), pass = (h, one, two) => tickClean(f.p, { steps: [{ name: 'one', rows: one }, { name: 'two', rows: two }], ...f.at(h * H) });
  pass(0, () => [risk('a', 'new.txt')], () => [risk('b', 'old.txt')]); assert.deepEqual(says(), [['a', 'new.txt'], ['b', 'old.txt']]);
  assert.match(cleanDoctorLines(f.p, T0)[0].text, /; 2 worktrees of finished lanes hold work that is nowhere else \(norn clean --project proj names it\)$/);
  pass(1, function* () { yield risk('c', 'half a list'); throw new Error('no answer'); }, () => []); assert.deepEqual(says(), [['a', 'new.txt']]);
  pass(2, () => [risk('c', 'new.txt')], () => []); assert.deepEqual(says(), [['c', 'new.txt']]);
});

test('git\'s housekeeping can take hours: the pass that comes back from it does not write over what a later one found', () => {
  const f = plain(), old = path.join(f.p.state, 'wt'), day = T0 - DAY; let t = T0, risk = 'new.txt'; fs.mkdirSync(old);
  const file = path.join(f.p.state, 'clean.json'), wts = { name: 'worktrees', rows: () => [{ path: old, why: risk, risk: true }] }; fs.writeFileSync(file, JSON.stringify({ at: new Date(day).toISOString(), first: new Date(day).toISOString() }));
  const git = step('git', [{ remove: () => { t += H; risk = 'later.txt'; tickClean(f.p, { steps: [wts], now: () => t }); t += 2 * H; return null; } }], { every: DAY });
  tickClean(f.p, { steps: [wts, git], now: () => t });
  assert.deepEqual([f.last().at, heldWork(f.p.state).map(h => h.why)], [new Date(T0 + H).toISOString(), ['later.txt']]);
});

test('norn doctor names a git housekeeping that was cut, failed or was killed with its pass, until one is done or none is needed; a clean.json that holds no pass is no pass', () => {
  const f = plain(), says = h => { const [l] = cleanDoctorLines(f.p, T0 + h * H); return [l.level, l.text.split('; ').slice(2)]; }, cut = ['warn', ["git's housekeeping failed in C:/x/git: git was not done in 6 h"]], fine = ['ok', []];
  let t, left; const pass = (h, rows) => { t = T0 + h * H; tickClean(f.p, { steps: [step('git', rows, { every: DAY })], now: () => t }); };
  const six = { remove: () => { const end = t + 6 * H; if (left) pass((t - T0) / H + 1, []); t = end; return left; } };   // the pass an hour later finds git's lock: the step has nothing to do
  pass(0, [six]); left = 'git was not done in 6 h'; pass(24, [six]); assert.deepEqual([says(31), says(48)], [cut, cut]);
  left = null; pass(49, [six]); assert.deepEqual(says(55), fine, 'done the next day');
  left = 'git was not done in 6 h'; pass(73, [six]); assert.deepEqual(says(79), cut); pass(98, []); assert.deepEqual(says(98), fine, 'somebody did it by hand');
  // the PC goes off in each one: they have a start and no end
  const at = h => new Date(T0 + h * H).toISOString(); for (const h of [123, 147]) fs.appendFileSync(path.join(f.p.state, 'clean.jsonl'), JSON.stringify({ ts: at(h), step: 'git', path: 'C:/x/git', act: 'start', by: 'tick' }) + '\n');
  const killed = ['warn', [`git's housekeeping failed in C:/x/git: begun ${at(123).slice(0, 16)}Z, and its pass was killed`]]; assert.deepEqual([128, 130, 148].map(says), [fine, killed, killed]); pass(171, []); assert.deepEqual(says(171), fine);
  for (const text of ['{}', '[]', 'null', '{"ran":{}}', '{"at":"soon"}']) { fs.writeFileSync(path.join(f.p.state, 'clean.json'), text); assert.match(cleanDoctorLines(f.p)[0].text, /^proj: clean-up: no pass yet /, text); }
});

test('one tick at a wrong date, a year ahead: the marks it leaves do not count once the clock is right again, and what it told is told again a day before the removals', () => {
  for (const machine of [false, true]) for (const [wrong, told, gone] of [[0, [0, 1], [25, 49]], [5, [0], [5, 24, 48]], [48, [0], [24, 48, 49]]]) {   // the hour of that tick: the first look, in the day after it, after the removals began
    const f = plain(), was = { told: [], gone: [] }; let there = true;
    const steps = [{ name: 'daily', every: DAY, machine, rows: () => (there ? [{ path: 'C:/x/old', note: 'old', why: null, size: () => ({ bytes: 1 }), remove: () => { there = false; return null; } }] : []) }];
    for (const h of [0, 1, 5, 6, 23, 24, 25, 48, 49]) {
      const now = T0 + h * H + (h === wrong ? 365 * DAY : 0); if (h === wrong + 1 || h === 48) there = true;   // something to remove again
      if (!startClean(f.p, f.p.state, { spawnFn: () => ({ pid: 7 }), now })) continue;
      const r = tickClean(f.p, { steps, now: () => now }); if (r.notice) was.told.push(h); if (r.rows.some(x => x.act === 'gone')) was.gone.push(h);
    }
    assert.deepEqual(was, { told, gone }, `wrong at hour ${wrong}, a step of the ${machine ? 'machine' : 'project'}`);
  }
});

test('policy.clean.worktree_days: 0 keeps every worktree and the doctor says so; the settings take whole days', () => {
  const f = plain(), set = v => ({ ...f.p, policy: { clean: { worktree_days: v } } });
  fs.mkdirSync(path.join(f.p.state, 'wt', 'old'), { recursive: true });
  assert.deepEqual(cleanDoctorLines(set(0)), [{ level: 'ok', text: 'proj: clean-up: no pass yet (the tick starts it; norn clean --project proj looks)' }]);
  tickClean(set(0), { ...f.at(0), steps: [step('a', [])] });
  const kept = v => cleanDoctorLines(set(v), T0)[0].text.split('; ').slice(1);
  for (const v of [0, '0', -1]) {   // project.json is written by hand too
    assert.deepEqual(cleanPass(set(v), { only: ['worktrees'], git: () => assert.fail('git was asked') }).rows, [], String(v));
    assert.deepEqual(kept(v), ['0 removed in 7 days (0 B)', `finished lanes keep their worktrees (policy.clean.worktree_days ${v})`]);
  }
  assert.deepEqual(kept(1), ['0 removed in 7 days (0 B)']);
  for (const v of [0, 1, 30]) assert.equal(applySettings({}, { 'policy.clean.worktree_days': v }).policy.clean.worktree_days, v);
  for (const v of [-1, 1.5, 'x']) assert.throws(() => applySettings({}, { 'policy.clean.worktree_days': v }), e => e.status === 400, String(v));
});

test('norn clean: a look by default, --apply with a role removes and logs who, a flag it does not take is refused; it needs no --project where one is registered', () => {
  const S = mkTmp('clean-cmd-', 'proj'), base = path.dirname(path.dirname(S)), pf = path.join(base, 'project.json'), wt = path.join(S, 'wt', 'old'), T = ms => ({ views: false, now: () => new Date(T0 - ms) });
  fastRepo(path.join(base, 'repo'), [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n' } }], { autocrlf: false }); git(path.join(base, 'repo'), 'worktree', 'add', '-q', '-b', 'norn/old', wt, 'main');
  fs.utimesSync(path.join(wt, '.git'), new Date(T0 - 9 * DAY), new Date(T0 - 9 * DAY)); fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(path.join(base, 'repo')) }));
  for (const [ev, by, data] of [['create', 'controller', { name: 'old' }], ['archive', 'controller', { why: 'over' }]]) record(S, { kind: 'lane', ev, id: 'L:old', by, data }, T(3 * DAY));
  const bare = (...a) => { const o = [], e = []; const code = main(['clean', ...a], { ...process.env, META_ROLE: undefined, META_PROJECT: undefined, META_STATE: undefined, META_ROOT: fwd(base) }, x => o.push(x), x => e.push(x)); return { code, out: o.join('\n'), err: e.join('\n') }; };
  const norn = (...a) => bare(...a, '--project', pf), look = norn();
  assert.equal(look.code, 0, look.err); assert.match(look.out, /^worktrees {2}\S+\/wt\/old {2}\S+ K?B {2}would go: lane old archived 3 days ago, it holds nothing that main lacks\n1 would go \(.+\); norn clean --project \S+project\.json --apply --as owner removes it$/); assert.ok(has(wt));
  assert.match(norn('--only', 'graph, worktrees', '--state', S).out, /; norn clean --project \S+project\.json --state \S+proj --only "graph, worktrees" --apply --as owner removes it$/, 'the command removes what this look showed');
  const registered = (...names) => { fs.mkdirSync(path.join(base, 'local'), { recursive: true }); fs.writeFileSync(path.join(base, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: fwd(base), node: 'node', scheduler: { kind: 'cron', name: 'x', interval_min: 15 }, dash: { port: 0, bind: '127.0.0.1' }, projects: names.map(name => ({ name, config: fwd(pf) })) })); };
  assert.match(bare().err, /^error: no project: pass --project <name \| project\.json> \(none registered/m); registered('proj'); const named = look.out.replace(/--project \S+/, '--project proj'); assert.equal(bare().out, named);
  registered('proj', 'other'); const two = bare(); assert.equal(two.code, 2); assert.match(two.err, /^error: no project: pass --project <name \| project\.json> \(registered: proj, other\)$/m); assert.equal(bare('--project', 'proj').out, named);
  assert.deepEqual(JSON.parse(norn('--json').out).rows.map(r => [r.step, r.lane, r.act]), [['worktrees', 'old', 'goes']]);
  for (const [argv, why] of [[['--apply'], /no role/], [['--due', '--apply', '--as', 'owner'], /--due is the tick's own pass/], [['--only', 'nope'], /no step nope/], [['--force'], /unexpected --force/], [['--only'], /unexpected|needs a value/]]) {
    const r = norn(...argv); assert.equal(r.code, 2, argv.join(' ')); assert.match(r.err, why); assert.ok(has(wt));
  }
  const r = norn('--apply', '--as', 'owner');
  assert.equal(r.code, 0, r.err); assert.match(r.out, /removed: lane old .*\n1 removed/); assert.ok(!has(wt)); assert.deepEqual(removals(S).map(x => [x.lane, x.by, x.end]), [['old', 'owner', 'gone']]);
  assert.equal(norn().out, 'nothing to clean up');
});
