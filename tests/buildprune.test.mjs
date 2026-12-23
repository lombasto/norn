// buildprune BP1: a project names its build folders (project.json build_dirs) and `norn lane prune` removes them from idle lane
// worktrees - never the project's own checkout, never a busy or claimed lane, never a link, a tracked file or a path outside the tree.
// Each row on its own fixture: a project.json, lane records in an mkTmp state dir, each lane worktree a copy of one small repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { applySettings } from '../engine/lib/policy.mjs';
import { hbPath } from '../engine/lib/heartbeat.mjs';
import { lanesState } from '../engine/lib/lanestate.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { fromTemplate } from './helpers/git-template.mjs';

const fwd = p => p.split(path.sep).join('/'), has = p => fs.existsSync(p), BIN = 4096;
const FILES = { 'src/a.js': 'x\n', 'target2/b.txt': 'y\n', 'docs/target': 'z\n', 'vendor/lib.txt': 'v\n', '.gitignore': 'target/\n' };
// a repository's own checkout (its .git a folder): a copy of one committed repo, plus an untracked target/ of BIN bytes
const laneRepo = dest => {
  fromTemplate('bprune-lane', root => { fastRepo(root, [{ ref: 'main', msg: 'm', files: FILES }], { autocrlf: false }); }, dest);
  fs.mkdirSync(path.join(dest, 'target', 'debug'), { recursive: true }); fs.writeFileSync(path.join(dest, 'target', 'debug', 'app.bin'), Buffer.alloc(BIN));
  return dest;
};
const status = wt => spawnSync('git', ['-C', wt, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).stdout;
// a lane worktree: its .git a file naming the git folder, as a linked worktree has (no git spawn per lane)
const gitFile = wt => { const g = path.join(path.dirname(wt), path.basename(wt) + '.git'); fs.renameSync(path.join(wt, '.git'), g); fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${fwd(g)}\n`); return wt; };
const runData = (lane, wt) => ({ kind: 'worker', executor: 'claude', model: 'opus', effort: 'high', lane, stage: 'S1', worktree: fwd(wt) });
const link = (to, at) => fs.symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir');

function fx(dirs = ['target']) {
  const S = mkTmp('bprune-', 'proj'), base = path.dirname(path.dirname(S)), repo = laneRepo(path.join(base, 'repo')), pf = path.join(base, 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo), ...(dirs ? { build_dirs: dirs } : {}) }));
  const rec = (ev, min = 0) => record(S, ev, { views: false, now: () => new Date(Date.now() - min * 60000) });
  // a lane, by default idle: one run of it ended `ago` minutes back (null: no run yet)
  const lane = (name, wt = gitFile(laneRepo(path.join(S, 'wt', name))), ago = 30) => {
    rec({ kind: 'lane', ev: 'create', id: `L:${name}`, by: 'controller', data: { name, worktree: fwd(wt) } }, ago ?? 0);
    if (ago !== null) rec({ kind: 'run', ev: 'end', id: rec({ kind: 'run', ev: 'start', by: 'launcher', data: runData(name, wt) }, ago).id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, ago);
    return wt;
  };
  const pruneAs = (env, ...a) => { const o = [], e = []; const code = main(['lane', 'prune', ...a, '--project', pf], { ...process.env, META_ROLE: undefined, META_ROOT: fwd(base), ...env }, x => o.push(x), x => e.push(x)); return { code, out: o.join('\n'), err: e.join('\n') }; };
  const prune = (...a) => pruneAs({ META_ROLE: 'owner' }, ...a), proj = () => loadProject(pf, { meta: fwd(base) });
  const log = () => (has(path.join(S, 'buildprune.jsonl')) ? fs.readFileSync(path.join(S, 'buildprune.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []);
  return { S, repo, rec, lane, prune, pruneAs, proj, log };
}
const row = (out, lane) => out.split('\n').filter(l => l.startsWith(lane + ' ')).join('\n');

test('(a) a build_dirs entry is a plain relative path: each refused one is named', async () => {
  const { buildDirProblem } = await import('../engine/lib/buildprune.mjs');   // imported here: before the module was written, each row failed alone
  for (const e of ['target', 'web/node_modules']) assert.equal(buildDirProblem(e), null, e);
  for (const e of ['../x', '/abs', 'C:/x', 'a\\b', 'a/../b', './a', 'a//b', '*', '.git/x', '']) {
    const w = buildDirProblem(e);
    assert.ok(w && w.includes(`"${e}"`), `${e}: ${w}`);
  }
  const f = fx(['target', '../x']), wt = f.lane('idle1'), r = f.prune('--apply');
  assert.equal(r.code, 2); assert.match(r.err, /"\.\.\/x"/); assert.ok(has(path.join(wt, 'target')), 'a refused entry removes nothing');
});

test('(b) no build_dirs, or an empty list: --apply removes nothing and says the project names no build folders', () => {
  for (const dirs of [null, []]) {
    const f = fx(dirs), wt = f.lane('idle1'), r = f.prune('--apply');
    assert.equal(r.code, 0); assert.match(r.out, /names no build folders/); assert.ok(has(path.join(wt, 'target')));
  }
});

test('(c) an idle lane: the look names the folder with its size and keeps it; --apply removes it alone and records it', () => {
  const f = fx(), wt = f.lane('idle1'), before = status(wt);
  const look = f.prune();
  assert.equal(look.code, 0); assert.match(row(look.out, 'idle1'), /target .*4\.0 KB.*would go/); assert.ok(has(path.join(wt, 'target')));
  const j = JSON.parse(f.prune('--json').out);
  assert.deepEqual(j.rows.map(x => [x.lane, x.entry, x.bytes, x.act]), [['idle1', 'target', BIN, 'goes']]);
  const r = f.prune('--apply');
  assert.equal(r.code, 0, r.out + r.err); assert.match(row(r.out, 'idle1'), /target .*removed/);
  assert.ok(!has(path.join(wt, 'target')));
  for (const p of ['src', 'target2', 'docs/target']) assert.ok(has(path.join(wt, p)), p);
  assert.equal(status(wt), before);
  assert.deepEqual(f.log().map(x => [x.lane, x.entry, x.bytes, x.by]), [['idle1', 'target', BIN, 'owner']]);
});

test('(d) a running, queued or paused run and a live claim keep the lane, each with its reason; released, its folder goes', () => {
  const f = fx(), wts = { run1: f.lane('run1'), q1: f.lane('q1'), pz: f.lane('pz'), cl: f.lane('cl') };
  f.rec({ kind: 'run', ev: 'start', by: 'launcher', data: runData('run1', wts.run1) });
  f.rec({ kind: 'run', ev: 'queue', by: 'launcher', data: runData('q1', wts.q1) });
  const p = f.rec({ kind: 'run', ev: 'start', by: 'launcher', data: runData('pz', wts.pz) }).id;
  f.rec({ kind: 'run', ev: 'pause', id: p, by: 'controller', data: { mail: 'MAIL-1', intent: { kind: 'paused', hand: true }, why: 'wait' } });
  f.rec({ kind: 'run', ev: 'end', id: p, by: 'launcher', data: { exit: 0, outcome: 'handoff', paused: { mail: 'MAIL-1' } } });
  f.rec({ kind: 'lane', ev: 'claim', id: 'L:cl', by: 'controller', data: { until: new Date(Date.now() + 30 * 60000).toISOString(), why: 'mine' } });
  const r = f.prune('--apply');
  assert.match(row(r.out, 'run1'), /kept: the lane is running/);
  assert.match(row(r.out, 'q1'), /kept: the lane is (held|starting): Queued/);
  assert.match(row(r.out, 'pz'), /kept: the lane is paused/);
  assert.match(row(r.out, 'cl'), /kept: claimed by the controller until/);
  for (const wt of Object.values(wts)) assert.ok(has(path.join(wt, 'target')));
  f.rec({ kind: 'lane', ev: 'release', id: 'L:cl', by: 'controller', data: {} });
  assert.match(row(f.prune('--apply').out, 'cl'), /removed/); assert.ok(!has(path.join(wts.cl, 'target')));
});

test('(e) a named folder that holds a tracked file is kept: git tracks files in it', () => {
  const f = fx(['vendor']), wt = f.lane('idle1'), r = f.prune('--apply');
  assert.match(row(r.out, 'idle1'), /vendor .*kept: git tracks files in it/); assert.ok(has(path.join(wt, 'vendor', 'lib.txt')));
});

test('(f) a named folder that is a link is kept; a link inside a named folder is unlinked, never followed', () => {
  const f = fx(), out1 = mkTmp('bprune-out1-'), out2 = mkTmp('bprune-out2-');
  for (const o of [out1, out2]) fs.writeFileSync(path.join(o, 'keep.txt'), 'k');
  const a = f.lane('lk1'), b = f.lane('lk2');
  fs.rmSync(path.join(a, 'target'), { recursive: true }); link(out1, path.join(a, 'target'));
  link(out2, path.join(b, 'target', 'ext'));
  const r = f.prune('--apply');
  assert.match(row(r.out, 'lk1'), /kept: a link/); assert.match(row(r.out, 'lk2'), /removed/);
  assert.ok(fs.lstatSync(path.join(a, 'target')).isSymbolicLink()); assert.ok(!has(path.join(b, 'target')));
  for (const o of [out1, out2]) assert.equal(fs.readFileSync(path.join(o, 'keep.txt'), 'utf8'), 'k');
});

test('(g) the project\'s own checkout keeps its folder, even when a lane record names it', () => {
  const f = fx(); f.lane('self', f.repo);
  const r = f.prune('--apply');
  assert.match(row(r.out, 'self'), /kept: the project's own checkout/); assert.ok(has(path.join(f.repo, 'target')));
});

test('(h) a file held open: the folder is said not fully removed with the code, the next lane goes on, exit 1', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const f = fx(), busy = f.lane('busy'), next = f.lane('zz'), held = path.join(busy, 'target', 'debug', 'app.bin');
  const ps = spawn('powershell', ['-NoProfile', '-Command', `$f = [IO.File]::Open('${held}', 'Open', 'Read', 'None'); 'ready'; Start-Sleep 60`], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  try {
    await new Promise((ok, no) => { ps.stdout.on('data', d => String(d).includes('ready') && ok()); ps.on('exit', no); });
    const r = f.prune('--apply');
    assert.equal(r.code, 1); assert.match(row(r.out, 'busy'), /not fully removed \((EBUSY|EPERM)\)/);
    assert.match(row(r.out, 'zz'), /removed/); assert.ok(!has(path.join(next, 'target')));
  } finally { ps.kill(); }
});

test('(i) a lane name: that lane\'s rows only; an unknown name is refused, nothing listed or removed', () => {
  const f = fx(), a = f.lane('one'), b = f.lane('two');
  const r = f.prune('one', '--apply');
  assert.equal(r.code, 0); assert.equal(row(r.out, 'two'), ''); assert.ok(!has(path.join(a, 'target'))); assert.ok(has(path.join(b, 'target')));
  const u = f.prune('nosuch', '--apply');
  assert.equal(u.code, 2); assert.equal(u.out, ''); assert.match(u.err, /nosuch/); assert.ok(has(path.join(b, 'target')));
});

// BP1-r2: the controller's check of BP1 - each row a gap that let a folder go that should stay, or broke the command
const caseless = () => { const d = mkTmp('bprune-case-'); fs.mkdirSync(path.join(d, 'x')); return has(path.join(d, 'X')); };
test('(j) a folder named in another letter case than git tracks it: kept, git tracks files in it', { skip: !caseless() && 'the disk is case-sensitive' }, () => {
  const f = fx(['TARGET']), wt = f.lane('idle1');
  fs.writeFileSync(path.join(wt, 'target', 'a.txt'), 'a'); spawnSync('git', ['-C', wt, 'add', '-f', 'target/a.txt'], { windowsHide: true });
  const r = f.prune('--apply');
  assert.match(row(r.out, 'idle1'), /TARGET .*kept: git tracks files in it/); assert.ok(has(path.join(wt, 'target', 'a.txt')));
});

test('(k) .git in any letter case, as any segment, is refused with the entry named', async () => {
  const { buildDirProblem } = await import('../engine/lib/buildprune.mjs');
  for (const e of ['.GIT', '.Git/x', 'a/.git/b', 'a/.GIT']) { const w = buildDirProblem(e); assert.ok(w && w.includes(`"${e}"`), `${e}: ${w}`); }
});

test('(l) a lane with no state row is kept: its state is not known; --apply leaves its folder', async () => {
  const { prunePlan } = await import('../engine/lib/buildprune.mjs');
  const f = fx(), wt = f.lane('idle1'), none = () => [];
  assert.match(prunePlan(f.proj(), { states: none }).rows[0].why, /its state is not known/);
  prunePlan(f.proj(), { apply: true, by: 'test', states: none }); assert.ok(has(path.join(wt, 'target')));
});

test('(m) a state not on the list (new: no run yet) is kept, the row names the state', () => {
  const f = fx(), wt = f.lane('nw', undefined, null), r = f.prune('--apply');
  assert.match(row(r.out, 'nw'), /kept: the lane is new: /); assert.ok(has(path.join(wt, 'target')));
});

test('(n) an idle lane whose last run ended 5 min ago is kept for the quiet time; 20 min later it goes', async () => {
  const { prunePlan } = await import('../engine/lib/buildprune.mjs');
  const f = fx(); f.lane('idle1', undefined, 5);
  assert.match(prunePlan(f.proj()).rows[0].why, /its last run ended 5 min ago \(a hand-off, a resume or a landing may follow\)/);
  const later = prunePlan(f.proj(), { now: () => Date.now() + 15 * 60000 }).rows[0];
  assert.equal(later.act, 'goes', later.why);
});

test('(o) no --as and no META_ROLE: a usage error, nothing listed; --as controller --apply records by controller', () => {
  const f = fx(), wt = f.lane('idle1'), r = f.pruneAs({});
  assert.equal(r.code, 2); assert.equal(r.out, ''); assert.match(r.err, /no role: pass --as <role> or set META_ROLE/);
  assert.equal(f.pruneAs({}, '--as', 'controller', '--apply').code, 0); assert.ok(!has(path.join(wt, 'target')));
  assert.deepEqual(f.log().map(x => x.by), ['controller']);
});

test('(p) the size walk skips an entry that is gone: no throw, at least the other files\' bytes', async () => {
  const { dirSize } = await import('../engine/lib/buildprune.mjs');
  const d = mkTmp('bprune-size-'); fs.writeFileSync(path.join(d, 'a'), 'x'.repeat(10)); fs.writeFileSync(path.join(d, 'gone'), 'x'.repeat(5));
  const io = { ...fs, lstatSync: p => { if (path.basename(p) === 'gone') throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return fs.lstatSync(p); } };
  assert.deepEqual(dirSize(d, undefined, io), { bytes: 10, more: true });
});

test('(q) a lane record that names another repository\'s own checkout: kept, --apply leaves it', () => {
  const f = fx(), other = f.lane('other', laneRepo(path.join(f.S, 'other'))), r = f.prune('--apply');
  assert.match(row(r.out, 'other'), /kept: a repository's own checkout, not a lane worktree/); assert.ok(has(path.join(other, 'target')));
});

// BP2: the tick removes the build folders of lanes idle past policy.build_prune.idle_hours - the hand command's guards plus the age,
// once an hour behind a mark, with a time cap; the doctor line, the setting, the look's idle age
const H = 3600e3, D = 24 * 60;
const bp = () => import('../engine/lib/buildprune.mjs');
const counted = f => { const c = { n: 0 }; c.fn = (...a) => { c.n++; return f(...a); }; return c; };
const withPolicy = (p, idle_hours) => ({ ...p, policy: { ...p.policy, build_prune: { idle_hours } } });

test('BP2 (a) no build_dirs: the pass returns null, reads no lane, writes no mark and no log line', async () => {
  const { tickPrune } = await bp(), f = fx(null); f.lane('idle1', undefined, 2 * D);
  const load = counted(loadState);
  assert.equal(tickPrune(f.proj(), f.S, { load: load.fn }), null);
  assert.equal(load.n, 0); assert.ok(!has(path.join(f.S, 'buildprune.started'))); assert.deepEqual(f.log(), []);
});

test('BP2 (b) an eligible lane idle 25 h, idle_hours 24: removed by the tick, logged by tick, one line with the count and the bytes', async () => {
  const { tickPrune } = await bp(), f = fx(), wt = f.lane('idle1', undefined, 25 * 60);
  assert.equal(tickPrune(withPolicy(f.proj(), 24), f.S), 'prune: removed 1 build folder (4.0 KB) of lanes idle1');
  assert.ok(!has(path.join(wt, 'target'))); assert.deepEqual(f.log().map(x => [x.lane, x.by]), [['idle1', 'tick']]);
});

test('BP2 (c) the same lane at 23 h: the tick keeps it; prunePlan with apply and a role removes it (no age rule by hand)', async () => {
  const { tickPrune, prunePlan } = await bp(), f = fx(), wt = f.lane('idle1', undefined, 23 * 60);
  assert.equal(tickPrune(f.proj(), f.S), null); assert.ok(has(path.join(wt, 'target')));
  prunePlan(f.proj(), { apply: true, by: 'owner' }); assert.ok(!has(path.join(wt, 'target')));
});

test('BP2 (d) running, queued, paused, landing and claimed lanes, each 3 days old: all kept by the tick', async () => {
  const { tickPrune } = await bp(), f = fx(), T = 3 * D, wts = Object.fromEntries(['run1', 'q1', 'pz', 'land1', 'cl'].map(n => [n, f.lane(n, undefined, T)]));
  const r1 = f.rec({ kind: 'run', ev: 'start', by: 'launcher', data: runData('run1', wts.run1) }, T).id;   // started 3 days ago, its heartbeat fresh: live
  fs.mkdirSync(path.join(f.S, 'hb'), { recursive: true }); fs.writeFileSync(hbPath(f.S, r1), '');
  f.rec({ kind: 'run', ev: 'queue', by: 'launcher', data: runData('q1', wts.q1) }, T);
  const p = f.rec({ kind: 'run', ev: 'start', by: 'launcher', data: runData('pz', wts.pz) }, T).id;
  f.rec({ kind: 'run', ev: 'pause', id: p, by: 'controller', data: { mail: 'MAIL-1', intent: { kind: 'paused', hand: true }, why: 'wait' } }, T);
  f.rec({ kind: 'run', ev: 'end', id: p, by: 'launcher', data: { exit: 0, outcome: 'handoff', paused: { mail: 'MAIL-1' } } }, T);
  f.rec({ kind: 'run', ev: 'queue', by: 'launcher', data: { ...runData('land1', wts.land1), stage: 'MERGE' } }, T);
  f.rec({ kind: 'lane', ev: 'claim', id: 'L:cl', by: 'controller', data: { until: new Date(Date.now() + 30 * 60000).toISOString(), why: 'mine' } }, T);
  const { prunePlan } = await bp(), why = Object.fromEntries(prunePlan(f.proj(), { idleHours: 24 }).rows.map(r => [r.lane, r.why]));
  assert.match(why.land1, /landing/); assert.match(why.cl, /claimed/);
  assert.equal(tickPrune(f.proj(), f.S), null);
  for (const wt of Object.values(wts)) assert.ok(has(path.join(wt, 'target')));
});

test('BP2 (e) idle_hours 0: nothing is removed and no lane is read', async () => {
  const { tickPrune } = await bp(), f = fx(), wt = f.lane('idle1', undefined, 25 * 60), load = counted(loadState);
  assert.equal(tickPrune(withPolicy(f.proj(), 0), f.S, { load: load.fn }), null);
  assert.equal(load.n, 0); assert.ok(has(path.join(wt, 'target')));
});

test('BP2 (f) no run and created 2 days ago: removed; a lane record with no run and no created: kept, its age is not known', async () => {
  const { tickPrune, prunePlan } = await bp(), f = fx();
  const lane = n => { const wt = gitFile(laneRepo(path.join(f.S, 'wt', n))); f.rec({ kind: 'lane', ev: 'create', id: `L:${n}`, by: 'controller', data: { name: n, worktree: fwd(wt) } }, 2 * D); f.rec({ kind: 'lane', ev: 'archive', id: `L:${n}`, by: 'controller', data: { why: 'done' } }, 2 * D); return wt; };
  const old = lane('old'), nc = lane('nc'), load = s => { const st = loadState(s); delete st.items['L:nc'].created; return st; };
  assert.match(prunePlan(f.proj(), { idleHours: 24, load }).rows.find(r => r.lane === 'nc').why, /^its age is not known$/);
  assert.match(tickPrune(f.proj(), f.S, { load }), /removed 1 build folder .* of lanes old$/);
  assert.ok(!has(path.join(old, 'target'))); assert.ok(has(path.join(nc, 'target')));
});

test('BP2 (g) the mark: a second pass inside the hour does nothing and reads no state; an hour later it runs again', async () => {
  const { tickPrune } = await bp(), f = fx(), T = Date.now(), load = counted(loadState);
  f.lane('one', undefined, 25 * 60);
  assert.match(tickPrune(f.proj(), f.S, { load: load.fn, now: () => T }), /removed 1/);
  const n = load.n; assert.ok(n > 0);
  assert.equal(tickPrune(f.proj(), f.S, { load: load.fn, now: () => T + 59 * 60e3 }), null); assert.equal(load.n, n);
  tickPrune(f.proj(), f.S, { load: load.fn, now: () => T + 61 * 60e3 }); assert.ok(load.n > n, 'an hour later: read again');
});

test('BP2 (h) the time cap: the pass stops before the next folder once spent; the next pass runs at once', async () => {
  const { tickPrune, dirSize, PRUNE_PASS_MS } = await bp(), f = fx(), a = f.lane('a1', undefined, 25 * 60), b = f.lane('a2', undefined, 25 * 60);
  let t = Date.now(); const now = () => t, size = d => { t += PRUNE_PASS_MS + 1; return dirSize(d); };
  assert.match(tickPrune(f.proj(), f.S, { now, size }), /removed 1 build folder .*; stopped at the time cap/);
  assert.equal([a, b].filter(w => has(path.join(w, 'target'))).length, 1, 'the folder left is still on disk');
  assert.ok(!has(path.join(f.S, 'buildprune.started')), 'the mark is cleared');
  assert.match(tickPrune(f.proj(), f.S, { now, size }), /removed 1/); assert.ok(![a, b].some(w => has(path.join(w, 'target'))));
});

test('BP2 (j) prunePlan with apply and no by throws PruneError; the folder is still there', async () => {
  const { prunePlan, PruneError } = await bp(), f = fx(), wt = f.lane('idle1');
  assert.throws(() => prunePlan(f.proj(), { apply: true }), PruneError); assert.ok(has(path.join(wt, 'target')));
});

test('BP2 (k) the doctor line: folders, the age in force, the last 7 days from the log; 0 says none; no build_dirs no line', async () => {
  const { pruneDoctorLines } = await bp(), f = fx(['target', 'web/node_modules']), ago = d => new Date(Date.now() - d * 24 * H).toISOString();
  fs.writeFileSync(path.join(f.S, 'buildprune.jsonl'), [[2, 4096], [3, 1024], [9, 999999]].map(([d, bytes]) => JSON.stringify({ ts: ago(d), lane: 'x', entry: 'target', bytes, by: 'tick' })).join('\n') + '\n');
  assert.deepEqual(pruneDoctorLines(f.proj()), [{ level: 'ok', text: 'proj: build folders target, web/node_modules: the tick removes them from lanes idle 24 h or more (policy.build_prune.idle_hours); last 7 days: 2 removed, 5.0 KB' }]);
  assert.match(pruneDoctorLines(withPolicy(f.proj(), 0))[0].text, /: the tick removes none \(policy\.build_prune\.idle_hours 0\); last 7 days: 2 removed/);
  assert.deepEqual(pruneDoctorLines(fx(null).proj()), []);
});

test('BP2 (l) policy.build_prune.idle_hours through the settings save: 0 and 24 accepted; -1, 1.5 and text refused', () => {
  for (const v of [0, 24]) assert.equal(applySettings({}, { 'policy.build_prune.idle_hours': v }).policy.build_prune.idle_hours, v);
  for (const v of [-1, 1.5, 'x']) assert.throws(() => applySettings({}, { 'policy.build_prune.idle_hours': v }), e => e.status === 400, String(v));
});

test('BP2 (m) cheap checks first: a lane kept by its state, its quiet time or its age costs no git call and no folder walk', async () => {
  const { tickPrune } = await bp(), f = fx(), git = counted(() => ''), size = counted(() => ({ bytes: 0, more: false }));
  f.lane('nw', undefined, null); f.lane('quiet', undefined, 5); f.lane('young', undefined, 23 * 60);
  assert.equal(tickPrune(f.proj(), f.S, { git: git.fn, size: size.fn }), null);
  assert.deepEqual([git.n, size.n], [0, 0]);
});

test('BP2 (o) the look: a lane idle 51 h has idle_h 51 in --json, its text line ends (idle 51 h)', () => {
  const f = fx(); f.lane('idle1', undefined, 51 * 60);
  assert.equal(JSON.parse(f.prune('--json').out).rows[0].idle_h, 51);
  assert.match(row(f.prune().out, 'idle1'), /would go \(idle 51 h\)$/);
});

test('BP2 (p) two lane records name one worktree: its folder goes only when both pass, and is listed once', async () => {
  const { tickPrune, prunePlan } = await bp(), f = fx(), wt = f.lane('x', undefined, 25 * 60); f.lane('y', wt, 25 * 60);
  f.rec({ kind: 'lane', ev: 'claim', id: 'L:y', by: 'controller', data: { until: new Date(Date.now() + 30 * 60000).toISOString(), why: 'mine' } });
  const rows = prunePlan(f.proj(), { idleHours: 24 }).rows;
  assert.equal(rows.length, 1); assert.match(rows[0].why, /^lane y names this worktree too: claimed by/);
  assert.equal(tickPrune(f.proj(), f.S), null); assert.ok(has(path.join(wt, 'target')));
  f.rec({ kind: 'lane', ev: 'release', id: 'L:y', by: 'controller', data: {} });
  assert.match(tickPrune(f.proj(), f.S, { now: () => Date.now() + 2 * H }), /removed 1 build folder .* of lanes x$/); assert.ok(!has(path.join(wt, 'target')));
});

// BP3: a lane keeps its folders while any run of it has not ended (whatever its heartbeat); a pass the time cap cut goes on where it stopped
test('BP3 (a)-(c) idle 3 days: a running run with a stale heartbeat or a held queued run keeps the lane, named; all ended: goes', async () => {
  const { tickPrune, prunePlan } = await bp(), f = fx(), T = 3 * D, wts = Object.fromEntries(['run1', 'q1', 'gone'].map(n => [n, f.lane(n, undefined, T)]));
  const r1 = f.rec({ kind: 'run', ev: 'start', by: 'launcher', data: runData('run1', wts.run1) }, T).id;   // no heartbeat: stale
  const q1 = f.rec({ kind: 'run', ev: 'queue', by: 'launcher', data: runData('q1', wts.q1) }, T).id;
  f.rec({ kind: 'run', ev: 'hold', id: q1, by: 'launcher', data: { why: 'the login expired' } }, T);
  const states = w => lanesState(w, { all: true }).map(s => s.lane === 'gone' ? s : { ...s, state: 'idle' });   // both read busy today: the rule holds whatever the reading says
  const why = Object.fromEntries(prunePlan(f.proj(), { idleHours: 24, states }).rows.map(r => [r.lane, r.why]));
  assert.equal(why.run1, `its run ${r1} has not ended (running)`); assert.equal(why.q1, `its run ${q1} has not ended (queued)`);
  assert.match(tickPrune(f.proj(), f.S, { states }), /removed 1 build folder .* of lanes gone$/);
  assert.ok(has(path.join(wts.run1, 'target'))); assert.ok(has(path.join(wts.q1, 'target'))); assert.ok(!has(path.join(wts.gone, 'target')));
});

test('BP3 (d)-(e) the cap hits after 2 of 4 lanes: the second pass judges the other 2, none twice; the third starts at the first again', async () => {
  const { tickPrune, PRUNE_PASS_MS } = await bp(), f = fx(), wts = ['a1', 'a2', 'a3', 'a4'].map(n => fwd(f.lane(n, undefined, 25 * 60)));
  let t = Date.now(), seen = [];   // each judged lane's git call spends half the cap; git says it tracks files, so every folder stays
  const now = () => t, git = wt => { seen.push(wts.indexOf(fwd(wt)) + 1); t += PRUNE_PASS_MS / 2 + 1; return 'x\n'; }, pass = () => { seen = []; tickPrune(f.proj(), f.S, { now, git }); return seen; };
  assert.deepEqual(pass(), [1, 2]); assert.deepEqual(pass(), [3, 4]); assert.deepEqual(pass(), [1, 2]);
});
