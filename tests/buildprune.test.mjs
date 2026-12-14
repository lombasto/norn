// buildprune BP1: a project names its build folders (project.json build_dirs) and `norn lane prune` removes them from idle lane
// worktrees - never the project's own checkout, never a busy or claimed lane, never a link, a tracked file or a path outside the tree.
// Each row on its own fixture: a project.json, lane records in an mkTmp state dir, each lane worktree a copy of one small repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { record } from '../engine/lib/records.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { fromTemplate } from './helpers/git-template.mjs';

const fwd = p => p.split(path.sep).join('/'), has = p => fs.existsSync(p), BIN = 4096;
const FILES = { 'src/a.js': 'x\n', 'target2/b.txt': 'y\n', 'docs/target': 'z\n', 'vendor/lib.txt': 'v\n', '.gitignore': 'target/\n' };
// a lane worktree: a copy of one committed repo, plus an untracked target/ of BIN bytes
const laneRepo = dest => {
  fromTemplate('bprune-lane', root => { fastRepo(root, [{ ref: 'main', msg: 'm', files: FILES }], { autocrlf: false }); }, dest);
  fs.mkdirSync(path.join(dest, 'target', 'debug'), { recursive: true }); fs.writeFileSync(path.join(dest, 'target', 'debug', 'app.bin'), Buffer.alloc(BIN));
  return dest;
};
const status = wt => spawnSync('git', ['-C', wt, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }).stdout;
const runData = (lane, wt) => ({ kind: 'worker', executor: 'claude', model: 'opus', effort: 'high', lane, stage: 'S1', worktree: fwd(wt) });
const link = (to, at) => fs.symlinkSync(to, at, process.platform === 'win32' ? 'junction' : 'dir');

function fx(dirs = ['target']) {
  const S = mkTmp('bprune-', 'proj'), base = path.dirname(path.dirname(S)), repo = laneRepo(path.join(base, 'repo')), pf = path.join(base, 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'proj', title: 'P', root: fwd(repo), ...(dirs ? { build_dirs: dirs } : {}) }));
  const rec = ev => record(S, ev, { views: false });
  const lane = (name, wt = laneRepo(path.join(S, 'wt', name))) => { rec({ kind: 'lane', ev: 'create', id: `L:${name}`, by: 'controller', data: { name, worktree: fwd(wt) } }); return wt; };
  const prune = (...a) => { const o = [], e = []; const code = main(['lane', 'prune', ...a, '--project', pf], { ...process.env, META_ROOT: fwd(base) }, x => o.push(x), x => e.push(x)); return { code, out: o.join('\n'), err: e.join('\n') }; };
  const log = () => (has(path.join(S, 'buildprune.jsonl')) ? fs.readFileSync(path.join(S, 'buildprune.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []);
  return { S, repo, rec, lane, prune, log };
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
