// The clean-up pass (engine/lib/clean.mjs) and its two steps for finished lanes (cleanwt.mjs). Before 22 December 2026 only the tick's own archive removed a lane's
// worktree: 99 finished lanes' folders stayed on one PC. One world of real worktrees, a case a folder: what goes, what stays and the words for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { applySettings } from '../engine/lib/policy.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { acquireLock } from '../engine/lib/wtlock.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { cleanPass, tickClean, startClean, removals, cleanDoctorLines, cleanEnd, PASS_MS } from '../engine/lib/clean.mjs';
import { worktreeRows, laneTempRows } from '../engine/lib/cleanwt.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { fromTemplate } from './helpers/git-template.mjs';

const H = 3600e3, DAY = 24 * H, T0 = Date.now(), fwd = p => p.split(path.sep).join('/'), has = fs.existsSync;
const git = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const put = (dir, ...files) => { for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), 'x\n'); } };
const link = (to, at) => fs.symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir');
const age = (dir, ms) => { for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) if (e.isFile()) fs.utimesSync(path.join(e.parentPath, e.name), new Date(ms), new Date(ms)); };

// a folder under <state>/wt: { by (who archived its lane), days (ago), state, wt: false (a plain folder, git lists none: also where the records alone decide, a git call is 0.2 s here), old (the archive of the time when it removed the
// worktree itself), make(dir) (what is in it) } -> what the pass says of it: [act, why it stays or goes, risk]
const byAll = ['controller', 'owner', 'tick'], GOES = 'its work is on main', RISK = true;
const CASES = {
  ...Object.fromEntries(byAll.map(by => [`by-${by}`, [{ by }, 'goes', `lane by-${by} archived 2 days ago, ${GOES}`]])),
  'made-again': [{ make: d => put(d, 'node_modules/x/i.js', 'web/node_modules/y.js', 'target/debug/app', '.venv/lib/z.py', 'pkg.egg-info/PKG-INFO', 'src/__pycache__/m.txt', 'own/gen/o.txt') }, 'goes', `lane made-again archived 2 days ago, ${GOES}`],
  // git calls a file modified when its size is not the index's, whatever `git diff` says, and refuses the worktree's removal for it
  'line-ends': [{ make: d => { fs.writeFileSync(path.join(d, 'a.txt'), 'a\r\n'); git(d, '-c', 'core.autocrlf=true', 'add', 'a.txt'); fs.writeFileSync(path.join(d, 'a.txt'), 'a\n'); } }, 'goes', `lane line-ends archived 2 days ago, ${GOES}`],
  'half-gone': [{ wt: false, old: true, make: d => { put(d, 'target/x'); age(d, T0 - 3 * DAY); } }, 'goes', 'the rest of a removal that stopped'],
  active: [{ wt: false, state: 'active' }, 'stays', 'lane active is active'],
  parked: [{ wt: false, state: 'parked' }, 'stays', 'lane parked is parked'],
  fresh: [{ days: 0.25 }, 'stays', 'lane fresh was archived 6 h ago, under the 1 d of policy.clean.worktree_days'],
  dirty: [{ make: d => put(d, 'new.txt') }, 'stays', 'uncommitted changes: new.txt', RISK],
  ahead: [{ make: d => { put(d, 'b.txt'); git(d, 'add', 'b.txt'); git(d, 'commit', '-q', '-m', 'ahead'); } }, 'stays', /^commits not on main: branch norn\/ahead at [0-9a-f]{7}$/, RISK],
  dropped: [{ make: d => { put(d, 'c.txt'); git(d, 'add', 'c.txt'); git(d, 'commit', '-q', '-m', 'dropped'); } }, 'stays', 'it holds work ruled dropped (DEC-1)'],
  notes: [{ make: d => put(d, 'own/NOTES.md', 'target/y') }, 'stays', 'ignored files that may be the only copy: own/NOTES.md', RISK],
  merging: [{ make: d => fs.writeFileSync(git(d, 'rev-parse', '--git-path', 'MERGE_HEAD'), '0'.repeat(40) + '\n') }, 'stays', 'a merge or a rebase is under way in it (MERGE_HEAD)', RISK],
  locked: [{ make: d => git(d, 'worktree', 'lock', d) }, 'stays', 'locked by git worktree lock'],
  unlisted: [{ wt: false, make: d => put(d, 'x') }, 'stays', 'git lists no such worktree, and Norn never began to remove it'],
  'used-since': [{ wt: false, old: true, make: d => put(d, 'x') }, 'stays', 'git lists no such worktree, and a file in it is newer than its removal', RISK],
};
// the repo and its worktrees, made once; each test takes a copy
const built = base => fromTemplate('clean-world', root => {
  const repo = path.join(root, 'repo'), wt = n => path.join(root, 'state', 'proj', 'wt', n);
  fastRepo(repo, [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n', '.gitignore': 'node_modules/\ntarget/\n.venv/\n*.egg-info/\n__pycache__/\nown/\n' } }], { autocrlf: false });
  for (const [n, [c]] of Object.entries({ ...CASES, second: [{}], 'its-run': [{ wt: false }], ghost: [{ wt: false }], nobody: [{ wt: false }] })) {
    if (c.wt === false) fs.mkdirSync(wt(n), { recursive: true }); else git(repo, 'worktree', 'add', '-q', '-b', `norn/${n}`, wt(n), 'main');
    if (n !== 'locked' && n !== 'merging') c.make?.(wt(n));   // git's own files name the folder: made in the copy
  }
}, base);
function world() {
  const S = mkTmp('clean-', 'proj'), base = path.dirname(path.dirname(S)), pf = path.join(base, 'project.json'), wt = n => path.join(S, 'wt', n), repo = path.join(base, 'repo');
  built(base);
  for (const n of ['locked', 'merging']) CASES[n][0].make(wt(n));
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo), build_dirs: ['own/gen'] }));
  const rec = (ev, ms) => record(S, ev, { views: false, now: () => new Date(ms) });
  const lane = n => rec({ kind: 'lane', ev: 'create', id: `L:${n}`, by: 'controller', data: { name: n } }, T0 - 9 * DAY);
  const archive = (n, { by = 'owner', days = 2, old = false } = {}) => rec({ kind: 'lane', ev: 'archive', id: `L:${n}`, by, data: { why: 'over', ...(['owner', 'dashboard'].includes(by) ? { override: 'a test' } : {}), ...(old ? { worktree: 'removed' } : {}) } }, T0 - days * DAY);
  const run = (n, dir) => rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: n, stage: 'S1', worktree: fwd(wt(dir)) } }, T0 - 5 * DAY).id;
  const end = id => rec({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, T0 - 4 * DAY);
  rec({ kind: 'decision', ev: 'create', by: 'owner', data: { lane: 'dropped', question: 'keep it?', choice: 'drop', why: 'no use', drop: { tip: git(wt('dropped'), 'rev-parse', 'HEAD'), branch: 'norn/dropped' } } }, T0 - 3 * DAY);
  for (const [n, [c]] of Object.entries(CASES)) {
    lane(n);
    if (c.state === 'parked') rec({ kind: 'lane', ev: 'park', id: `L:${n}`, by: 'controller', data: { why: 'waits' } }, T0 - 3 * DAY);
    else if (!c.state) archive(n, c);
  }
  lane('first'); end(run('first', 'second')); archive('first');   // a folder only a run names
  lane('its-run'); const live = run('its-run', 'its-run'); archive('its-run', { by: 'migration' });   // the run's own start reopens the lane a moment later
  const gone = run('ghost', 'ghost'); end(gone);
  put(base, 'outside/keep.txt'); link(path.join(base, 'outside'), wt('a-link')); link(path.join(base, 'outside'), path.join(wt('made-again'), 'node_modules', 'linked'));
  const says = { ...Object.fromEntries(Object.entries(CASES).map(([n, [, ...s]]) => [n, s])),
    second: ['goes', `lane first archived 2 days ago, ${GOES}`], 'its-run': ['stays', `its run ${live} is running`], ghost: ['stays', `${gone} worked in it for lane ghost, which has no record here`], nobody: ['stays', 'no lane record names it'] };
  return { S, base, repo, pf, wt, rec, says, proj: (policy = {}) => ({ ...loadProject(pf, { meta: fwd(base) }), policy }) };
}
const names = rows => rows.map(r => path.basename(r.path)).sort();

test('a finished lane\'s worktree goes a day after the archive, whoever archived it; one in use or with work nobody else has stays, and says why', () => {
  const f = world(), p = f.proj(), listed = () => git(f.repo, 'worktree', 'list').split('\n').length, before = listed(), goes = Object.keys(f.says).filter(n => f.says[n][0] === 'goes').sort();
  // the tick's first pass on a state is a look: it says what will go, and the digest lists the work at risk from it
  const look = tickClean(p, { now: () => T0, steps: [{ name: 'worktrees', rows: worktreeRows }] });
  assert.deepEqual([look.errors, look.ran, names(look.rows)], [[], ['worktrees'], Object.keys(f.says).sort()], 'a row a folder; a link under wt is nobody\'s folder here');
  for (const r of look.rows) {
    const n = path.basename(r.path), [act, why, risk = false] = f.says[n], said = r.why ?? r.note;
    assert.equal(r.act, act, `${n}: ${said}`); if (why instanceof RegExp) assert.match(said, why); else assert.equal(said, why, n);
    assert.equal(!!r.risk, risk, `${n}: risk`); assert.equal(!!r.inUse, ['active', 'parked', 'fresh', 'its-run'].includes(n), `${n}: in use`);
  }
  assert.ok(look.rows.find(r => path.basename(r.path) === 'made-again').bytes >= 14, 'a look names the sizes');
  assert.equal(listed(), before); assert.ok(goes.every(n => has(f.wt(n))), 'a look changes nothing'); assert.ok(!has(path.join(f.S, 'clean.jsonl')));
  assert.match(look.notice.title, /^Norn will clear .+ of old files from tomorrow$/);
  const risk = digest(f.S, {}, { now: T0, git: () => null }).sections.lanes.filter(r => r.rule === 'at-risk');
  assert.deepEqual(risk.map(r => r.lane).sort(), Object.keys(CASES).filter(n => CASES[n][3]).sort());
  assert.equal(risk.find(r => r.lane === 'notes').why, `work at risk: ${fwd(f.wt('notes'))}: ignored files that may be the only copy: own/NOTES.md - commit / merge it or remove the worktree by hand`);
  // a day later it removes. Between a row and its removal: a lane somebody unarchives, a folder a run has just taken. And the start line of a pass that was killed after
  // git dropped its entry lets this one finish it
  fs.appendFileSync(path.join(f.S, 'clean.jsonl'), JSON.stringify({ ts: new Date(T0).toISOString(), step: 'worktrees', path: fwd(f.wt('unlisted')), act: 'start', by: 'tick' }) + '\n');
  const lock = acquireLock(path.join(p.state, '..', 'locks'), f.wt('by-tick'), { run: 'RUN-9' });
  const steps = [{ name: 'worktrees', rows: function* (x) { for (const r of worktreeRows(x)) { if (r.lane === 'by-owner') f.rec({ kind: 'lane', ev: 'unarchive', id: 'L:by-owner', by: 'dashboard', data: {} }, T0); yield r; } } }];
  const r = tickClean(p, { now: () => T0 + DAY, steps }), gone = [...goes.filter(n => !['by-owner', 'by-tick'].includes(n)), 'fresh', 'unlisted'].sort(), left = r.rows.filter(x => x.act === 'left');
  lock.release();
  assert.equal(r.notice, null); assert.deepEqual(names(r.rows.filter(x => x.act === 'gone')), gone);
  assert.deepEqual(left.map(x => x.lane).sort(), ['by-owner', 'by-tick']); assert.equal(left.find(x => x.lane === 'by-owner').why, 'lane by-owner is active'); assert.match(left.find(x => x.lane === 'by-tick').why, /is held by RUN-9/);
  for (const n of Object.keys(f.says)) assert.equal(has(f.wt(n)), !gone.includes(n), n);
  assert.ok(has(path.join(f.base, 'outside', 'keep.txt')), 'a link inside a removed folder is unlinked, never followed');
  assert.equal(listed(), before - gone.filter(n => !['half-gone', 'unlisted'].includes(n)).length); assert.ok(git(f.repo, 'branch', '--list', 'norn/by-tick', 'norn/by-controller').includes('norn/by-controller'), 'the branch stays: it brings the worktree back');
  const log = removals(f.S), one = log.find(x => x.lane === 'by-controller');
  assert.deepEqual([...new Set(log.map(x => x.by))], ['tick']); assert.deepEqual([one.end, one.branch, one.head], ['gone', 'norn/by-controller', git(f.repo, 'rev-parse', 'main')]);
  assert.deepEqual(log.filter(x => x.end === 'left').map(x => x.lane).sort(), ['by-owner', 'by-tick']);
  assert.equal(loadState(f.S).items['L:by-owner'].state, 'active');
});

test('a lane\'s temp folder goes a day after the lane, a check-in\'s a day after its end, one no record names after two weeks; a git worktree made in it is judged like any other', () => {
  const S = mkTmp('clean-temp-', 'proj'), base = path.dirname(path.dirname(S)), repo = path.join(base, 'repo'), pf = path.join(base, 'project.json'), at = n => path.join(S, 'tmp', n);
  fastRepo(repo, [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n' } }], { autocrlf: false }); fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo) }));
  const rec = (ev, days) => record(S, ev, { views: false, now: () => new Date(T0 - days * DAY) });
  const lane = (n, over = 2, ev = 'archive') => { rec({ kind: 'lane', ev: 'create', id: `L:${n}`, by: 'controller', data: { name: n } }, 9); if (over) rec({ kind: 'lane', ev, id: `L:${n}`, by: ev === 'archive' ? 'migration' : 'controller', data: { why: 'over' } }, over); put(at(n), 'copy/x.txt'); };
  const run = (data, over) => { const id = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', worktree: fwd(repo), ...data } }, 5).id; if (over) rec({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, over); return id; };
  for (const n of ['over', 'reopened', 'landed', 'changed']) lane(n);
  lane('fresh', 0.25); lane('open', 0); lane('parked', 3, 'park'); const live = run({ lane: 'its-run' }); lane('its-run');
  const checks = [run({ kind: 'checkin', lane: 'checkin' }, 2), run({ kind: 'checkin', lane: 'checkin' }, 0.5), run({ kind: 'checkin', lane: 'checkin' })]; for (const n of [...checks, 'old-name', 'new-name', '_gone-x-1']) put(at(n), 'x.txt');
  age(at('old-name'), T0 - 15 * DAY); age(at('new-name'), T0 - 13 * DAY); link(repo, at('a-link'));
  for (const n of ['landed', 'changed']) git(repo, 'worktree', 'add', '-q', '-b', `own/${n}`, path.join(at(n), 'copy', 'wt'), 'main'); put(path.join(at('changed'), 'copy', 'wt'), 'new.txt');
  const says = { over: ['goes', 'lane over was archived 2 days ago'], reopened: ['goes', 'lane reopened was archived 2 days ago'], landed: ['goes', 'lane landed was archived 2 days ago'], changed: ['stays', 'the git worktree wt in it: uncommitted changes: new.txt'],
    fresh: ['stays', 'lane fresh was archived less than 1 d ago'], open: ['stays', 'lane open is active'], parked: ['stays', 'lane parked is parked'], 'its-run': ['stays', `its run ${live} is running`],
    [checks[0]]: ['goes', `its last run ${checks[0]} ended 2 days ago`], [checks[1]]: ['stays', `its last run ${checks[1]} ended less than 1 d ago`], [checks[2]]: ['stays', `its run ${checks[2]} is running`],
    'old-name': ['goes', 'no lane or run has its name, and nothing was written in it for 15 days'], 'new-name': ['stays', 'no lane or run has its name, but it was written lately'], '_gone-x-1': ['goes', 'the rest of a removal that stopped'] };
  const p = { ...loadProject(pf, { meta: fwd(base) }), policy: { clean: { worktree_days: 0 } } }, pass = (o = {}) => cleanPass(p, { steps: [{ name: 'lane-temp', rows: laneTempRows }], now: () => T0, ...o });   // 0 keeps the worktrees: the temp folders go all the same
  const look = pass(); assert.deepEqual([look.errors, Object.fromEntries(look.rows.map(r => [path.basename(r.path), [r.act, r.why ?? r.note]]))], [[], says]); assert.deepEqual(look.rows.filter(r => r.risk).map(r => r.lane), ['changed']);
  // between its row and its removal somebody opens one again; on Windows a program that works in one keeps it whole
  const win = process.platform === 'win32', busy = win ? spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { cwd: path.join(at('over'), 'copy'), stdio: 'ignore', windowsHide: true }) : null;
  const steps = [{ name: 'lane-temp', rows: function* (x) { for (const r of laneTempRows(x)) { if (r.lane === 'reopened') rec({ kind: 'lane', ev: 'unarchive', id: 'L:reopened', by: 'dashboard', data: {} }, 0); yield r; } } }];
  const r = pass({ apply: true, by: 'owner', steps }), left = Object.fromEntries(r.rows.filter(x => x.act === 'left').map(x => [x.lane, x.why])); busy?.kill();
  assert.equal(left.reopened, 'lane reopened is active'); if (win) assert.match(left.over, /^E[A-Z]+: a file in it is in use$/); assert.equal(Object.keys(left).length, win ? 2 : 1);
  assert.deepEqual(fs.readdirSync(path.join(S, 'tmp')).sort(), [...Object.keys(says).filter(n => says[n][0] === 'stays'), 'reopened', ...(win ? ['over'] : []), 'a-link'].sort()); assert.ok(has(path.join(repo, 'a.txt')));
  assert.equal(git(repo, 'worktree', 'list').split('\n').length, 2, 'the landed one is off git\'s list too'); assert.ok(has(path.join(at('changed'), 'copy', 'wt', 'new.txt')));
});

// steps of a test's own: rows with a note go, rows with a why stay; now() is the test's clock
const step = (name, rows, o = {}) => ({ name, rows: () => rows.map(r => ({ path: `C:/x/${name}`, note: 'old', why: null, size: () => ({ bytes: 1024 }), remove: () => null, ...r })), ...o });
const plain = () => { const S = mkTmp('clean-tick-', 'proj'), base = path.dirname(path.dirname(S)); return { p: { name: 'proj', state: S, root: base, file: path.join(base, 'project.json'), policy: {} }, last: () => JSON.parse(fs.readFileSync(path.join(S, 'clean.json'), 'utf8')), at: ms => ({ now: () => T0 + ms }) }; };

test('the tick\'s pass: an hour apart, a daily step once a day, nothing in the day after the first look, nothing new past the limit; a step that fails leaves the others', () => {
  const f = plain(), spawned = [], spawnFn = (exe, args) => { spawned.push(args.slice(1)); return { pid: 7 }; }, start = ms => startClean(f.p, f.p.state, { spawnFn, now: T0 + ms });
  const hourly = step('hourly', [{}]), daily = step('daily', [{ n: 3 }], { every: DAY }), bad = { name: 'bad', rows: () => { throw new Error('no answer'); } }, steps = [hourly, bad, daily];
  assert.equal(start(0), 'clean: started pid 7'); assert.deepEqual(spawned, [['clean', '--due', '--project', f.p.file, '--state', f.p.state]]);
  assert.equal(start(H - 1), null, 'one an hour'); assert.equal(startClean({ ...f.p, file: null }, f.p.state, { spawnFn, now: T0 + 9 * H }), null, 'no project file to name');
  const one = tickClean(f.p, { steps, ...f.at(0) });
  assert.deepEqual(one.rows.map(r => r.act), ['goes', 'goes']); assert.equal(one.notice.title, 'Norn will clear 2.0 KB of old files from tomorrow'); assert.deepEqual(removals(f.p.state), []);
  assert.deepEqual([start(23 * H), start(24 * H)], [null, 'clean: started pid 7'], 'the day after the first look');
  const ran = ms => tickClean(f.p, { steps, ...f.at(ms) });
  assert.deepEqual([ran(24 * H), ran(25 * H), ran(48 * H)].map(r => [r.rows.map(x => `${x.step} ${x.act}`), r.errors, r.notice]), [[['hourly gone', 'daily gone'], ['bad: no answer'], null], [['hourly gone'], ['bad: no answer'], null], [['hourly gone', 'daily gone'], ['bad: no answer'], null]]);
  assert.deepEqual(cleanDoctorLines(f.p, T0 + 48 * H), [{ level: 'warn', text: `proj: clean-up: last pass ${new Date(T0 + 48 * H).toISOString().slice(0, 16)}Z, failed: bad: no answer; 9 removed in 7 days (5.0 KB)` }], 'a row that stands for many files counts them');
  // the limit: the clock passes it inside the first step; that step and the ones after it are due again
  let t = T0 + 96 * H; const slow = step('slow', [{}, { path: 'C:/x/second', remove: () => { t += PASS_MS; return null; } }, { path: 'C:/x/third' }], { every: DAY });
  const cut = tickClean(f.p, { steps: [slow, daily], now: () => t });
  assert.deepEqual([cut.rows.map(r => r.path), cut.cut, cut.ran], [['C:/x/slow', 'C:/x/second'], 'slow', []]); assert.equal(f.last().ran.slow, undefined);
  assert.equal(cleanEnd(cut).at(-1), 'stopped at the time limit in slow: the next pass goes on');
  // what would not go is said, in the log too
  const stuck = cleanPass(f.p, { steps: [step('one', [{ remove: () => 'EBUSY: in use' }, { path: 'C:/x/throws', remove: () => { throw new Error('gone wrong'); } }])], apply: true, by: 'owner' });
  assert.deepEqual(stuck.rows.map(r => [r.act, r.why]), [['left', 'EBUSY: in use'], ['left', 'gone wrong']]); assert.equal(cleanEnd(stuck)[0], '2 not removed');
  assert.deepEqual(removals(f.p.state).slice(-2).map(r => [r.end, r.by]), [['left', 'owner'], ['left', 'owner']]);
  assert.throws(() => cleanPass(f.p, { steps, apply: true }), /names the role/); assert.throws(() => cleanPass(f.p, { steps, only: ['nope'] }), /no step nope \(hourly, bad, daily\)/);
  const quiet = plain(); assert.equal(tickClean(quiet.p, { steps: [step('a', [{ why: 'in use' }])], ...quiet.at(0) }).notice, null, 'nothing would go: no notice');
});

test('policy.clean.worktree_days: 0 keeps every worktree and the doctor says so; the settings take whole days', () => {
  const f = plain(), off = { ...f.p, policy: { clean: { worktree_days: 0 } } };
  fs.mkdirSync(path.join(f.p.state, 'wt', 'old'), { recursive: true });
  assert.deepEqual(cleanPass(off, { only: ['worktrees'], git: () => assert.fail('git was asked') }).rows, []);
  assert.deepEqual(cleanDoctorLines(off), [{ level: 'ok', text: 'proj: clean-up: no pass yet (the tick starts it; norn clean looks)' }]);
  tickClean(off, { ...f.at(0), steps: [step('a', [])] });
  assert.match(cleanDoctorLines(off, T0)[0].text, /; 0 removed in 7 days \(0 B\); finished lanes keep their worktrees \(policy\.clean\.worktree_days 0\)$/);
  for (const v of [0, 1, 30]) assert.equal(applySettings({}, { 'policy.clean.worktree_days': v }).policy.clean.worktree_days, v);
  for (const v of [-1, 1.5, 'x']) assert.throws(() => applySettings({}, { 'policy.clean.worktree_days': v }), e => e.status === 400, String(v));
});

test('norn clean: a look by default, --apply with a role removes and logs who, a flag it does not take is refused', () => {
  const S = mkTmp('clean-cmd-', 'proj'), base = path.dirname(path.dirname(S)), pf = path.join(base, 'project.json'), wt = path.join(S, 'wt', 'old'), T = ms => ({ views: false, now: () => new Date(T0 - ms) });
  fastRepo(path.join(base, 'repo'), [{ ref: 'main', msg: 'm', files: { 'a.txt': 'a\n' } }], { autocrlf: false }); git(path.join(base, 'repo'), 'worktree', 'add', '-q', '-b', 'norn/old', wt, 'main');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(path.join(base, 'repo')) }));
  for (const [ev, by, data] of [['create', 'controller', { name: 'old' }], ['archive', 'controller', { why: 'over' }]]) record(S, { kind: 'lane', ev, id: 'L:old', by, data }, T(3 * DAY));
  const norn = (...a) => { const o = [], e = []; const code = main(['clean', ...a, '--project', pf], { ...process.env, META_ROLE: undefined, META_ROOT: fwd(base) }, x => o.push(x), x => e.push(x)); return { code, out: o.join('\n'), err: e.join('\n') }; };
  const look = norn();
  assert.equal(look.code, 0, look.err); assert.match(look.out, /^worktrees {2}\S+\/wt\/old {2}\S+ K?B {2}would go: lane old archived 3 days ago, its work is on main\n1 files and folders would go \(.+\); norn clean --apply removes them$/); assert.ok(has(wt));
  assert.deepEqual(JSON.parse(norn('--json').out).rows.map(r => [r.step, r.lane, r.act]), [['worktrees', 'old', 'goes']]);
  for (const [argv, why] of [[['--apply'], /no role/], [['--due', '--apply', '--as', 'owner'], /--due is the tick's own pass/], [['--only', 'nope'], /no step nope/], [['--force'], /unexpected --force/], [['--only'], /unexpected|needs a value/]]) {
    const r = norn(...argv); assert.equal(r.code, 2, argv.join(' ')); assert.match(r.err, why); assert.ok(has(wt));
  }
  const r = norn('--apply', '--as', 'owner');
  assert.equal(r.code, 0, r.err); assert.match(r.out, /removed: lane old .*\n1 files and folders removed/); assert.ok(!has(wt)); assert.deepEqual(removals(S).map(x => [x.lane, x.by, x.end]), [['old', 'owner', 'gone']]);
  assert.equal(norn().out, 'nothing to clean up');
});
