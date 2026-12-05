// RM-a-111 (DIR-a-113): `norn relocate --to <dir>` moves a Norn install. A temp install built from fixtures: a git checkout (META_ROOT)
// with a lane worktree inside its state and one beside it (<old>-side), a second project repo whose lane worktree lies in the install,
// machine.json / manifest / dash.json / records / a brief / project.json / launchers / a generated agent file naming the old root, Claude
// Code memory folders and a shell profile. The scheduler is a fake io and the doctor a stub: nothing touches the live machine.
// reads: engine/lib/relocate.mjs, engine/lib/setup.mjs, engine/lib/sched/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { relocateCmd, rewriter, mangle } from '../engine/lib/relocate.mjs';
import { record } from '../engine/lib/records.mjs';

const fwd = p => p.split(path.sep).join('/');
const WIN = process.platform === 'win32';
// a path as this OS's tools render it: Windows writes C:\a\b into packs and .cmd launchers; elsewhere a backslash is no separator
const nat = p => (WIN ? p.replace(/\//g, '\\') : p);
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const json = (f, o) => write(f, JSON.stringify(o, null, 1) + '\n');
const repo = dir => {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@example.invalid'); git(dir, 'config', 'user.name', 't');
  write(path.join(dir, '.gitignore'), 'local/\nstate/\n'); write(path.join(dir, 'README.md'), '# r\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
};

function install() {
  const base = path.resolve(fs.realpathSync.native(mkTmp('meta-rel-')), '..', '..');   // git answers with the long name, never 8.3
  const d = { base, old: fwd(path.join(base, 'dev', 'old')), nu: fwd(path.join(base, 'dev', 'norn')), home: fwd(path.join(base, 'home')) };
  d.cfg = `${d.home}/.claude`; d.inner = `${d.old}/state/kestrel/wt/inner`; d.side = `${d.old}-side`; d.beta = fwd(path.join(base, 'repos', 'beta'));
  d.b1 = `${d.old}/state/beta/wt/b1`;
  repo(d.old);
  git(d.old, 'worktree', 'add', '-q', '-b', 'lane/inner', d.inner);
  git(d.old, 'worktree', 'add', '-q', '-b', 'lane/side', d.side);
  repo(d.beta);
  git(d.beta, 'worktree', 'add', '-q', '-b', 'lane/b1', d.b1);
  const pj = n => `${d.home}/.norn/projects/${n}/project.json`;
  d.projects = { kestrel: pj('kestrel'), beta: pj('beta') };
  const lanes = { worktree: '${state}/wt/${lane}', notes: '${state}/notes/${lane}/NOTES.md' };
  json(pj('kestrel'), { schema: 1, name: 'kestrel', title: 'kestrel', root: d.old, lane_defaults: { ...lanes, worktree: '${root}-${lane}' } });
  json(pj('beta'), { schema: 1, name: 'beta', title: 'beta', root: d.beta, lane_defaults: lanes });
  json(`${d.old}/local/machine.json`, { schema: 1, home: d.home, claude: { exe: `${d.home}/bin/claude`, config_dir: d.cfg, projects_dir: `${d.cfg}/projects` },
    node: fwd(process.execPath), scheduler: { kind: 'windows-task', name: 'norn-tick-test', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' },
    projects_home: '${home}/.norn/projects', projects: [{ name: 'kestrel', config: pj('kestrel') }, { name: 'beta', config: pj('beta') }] });
  json(`${d.old}/local/dash.json`, { pid: 2 ** 31 - 2, port: 8737, bind: '127.0.0.1', root: d.old, started: '2026-12-01T00:00:00Z' });
  // a generated agent file outside the install and a pack inside it, both rendered with the old root; the manifest records their sha
  const src = `${d.home}/.norn/projects/kestrel/agents/kestrel-a.md`, agent = `${d.cfg}/agents/kestrel-a.md`, pack = `${d.old}/state/kestrel/packs/kestrel-a.codex.md`;
  write(src, 'read ${norn}/README.md\n'); write(agent, `read ${d.old}/README.md\n`); write(pack, `read ${nat(`${d.old}/README.md`)}\n`);
  json(`${d.old}/local/install-manifest.json`, { schema: 1, entries: [
    { project: 'kestrel', projects: ['kestrel'], kind: 'agent', source: src, target: agent, sha256: sha(agent), source_sha256: sha(src) },
    { project: 'kestrel', projects: ['kestrel'], kind: 'pack', source: src, target: pack, sha256: sha(pack), source_sha256: sha(src) }] });
  for (const n of ['kestrel', 'beta']) record(`${d.old}/state/${n}`, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n === 'beta' ? 'b1' : 'inner', worktree: n === 'beta' ? d.b1 : d.inner } }, { views: false });
  write(`${d.old}/state/kestrel/briefs/inner.md`, `Your worktree is ${d.inner}. Side work: ${d.side}.\n`);
  write(`${d.home}/.local/bin/norn`, `#!/bin/sh\nexec "${fwd(process.execPath)}" "${d.old}/engine/bin/norn.mjs" "$@"\n`);
  write(`${d.home}/.local/bin/norn.cmd`, `@"${process.execPath}" "${nat(`${d.old}/engine/bin/norn.mjs`)}" %*\r\n`);
  write(`${d.home}/.bashrc`, `alias norn='node ${d.old}/engine/bin/norn.mjs'\n`);
  for (const p of [d.old, d.inner, d.side]) fs.mkdirSync(`${d.cfg}/projects/${mangle(p)}`, { recursive: true });
  d.env = { ...process.env, META_ROOT: d.old, PATH: process.env.PATH };
  d.files = [`${d.old}/local/dash.json`, `${d.old}/local/install-manifest.json`, `${d.old}/state/kestrel/records.jsonl`,
    `${d.old}/state/beta/records.jsonl`, `${d.old}/state/kestrel/briefs/inner.md`, pack, agent, pj('kestrel'), `${d.home}/.local/bin/norn`, `${d.home}/.local/bin/norn.cmd`];
  d.agent = agent; d.pack = pack;
  return d;
}
// the fake OS scheduler: the task is installed and runs <old> (its XML's working dir); every call is kept
const fakeSched = owner => {
  const calls = [];
  return { calls, io: { run: (c, a) => { calls.push([c, ...a].join(' ')); return { status: 0, stdout: `<WorkingDirectory>${owner}</WorkingDirectory>` }; },
    write: f => calls.push('write ' + fwd(f)), rm: f => calls.push('rm ' + fwd(f)), exists: () => true, read: () => null } };
};
const cli = (d, args, o = {}) => {
  const lines = [], errs = [], doctored = [];
  const code = relocateCmd(args, d.env, s => lines.push(s), s => errs.push(s), { io: (o.sched ?? fakeSched(d.old)).io, doctor: nu => { doctored.push(nu); return { code: 0, out: 'doctor: ok' }; } });
  return { code, out: lines.join('\n'), err: errs.join('\n'), doctored };
};
const has = (out, s) => out.toLowerCase().includes(s.toLowerCase());
const oldIn = (d, f) => rewriter([[d.old, d.nu]])(fs.readFileSync(f, 'utf8')).n;
const valid = wt => { const r = spawnSync('git', ['-C', wt, 'status', '--porcelain'], { encoding: 'utf8', windowsHide: true }); return r.status === 0 ? '' : r.stderr; };

test('the path rewriter: whole path parts in every spelling, never a sibling <old>-lane', () => {
  const rw = rewriter([['C:/dev/old', 'C:/dev/norn']]);
  assert.equal(rw('"C:/dev/old" C:/dev/old/x C:/dev/old-side C:/dev/older C:/dev/old.bak, at C:/dev/old.').n, 3);
  if (WIN) assert.equal(rw('c:\\dev\\old\\x {"r":"C:\\\\dev\\\\old"}').text, 'C:\\dev\\norn\\x {"r":"C:\\\\dev\\\\norn"}');
});

test('dry run lists every file it rewrites, every worktree, the folder move, the scheduler and the memory folders; changes nothing', () => {
  const d = install(), before = fs.readFileSync(`${d.old}/local/machine.json`, 'utf8');
  const s = fakeSched(d.old), r = cli(d, ['--to', d.nu], { sched: s });
  assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /^dry run: nothing is changed/);
  assert.ok(has(r.out, `would move ${d.old} -> ${d.nu}`), r.out);
  for (const f of d.files) assert.ok(has(r.out, `  ${f} (`), `lists ${f}\n${r.out}`);
  assert.ok(has(r.out, `${d.inner} -> ${d.nu}/state/kestrel/wt/inner (moves with the folder)`), r.out);
  assert.ok(has(r.out, `${d.b1} -> ${d.nu}/state/beta/wt/b1 (moves with the folder) of ${d.beta}`), r.out);
  assert.ok(has(r.out, `repair worktree ${d.side} (kept in place)`), r.out);
  assert.ok(has(r.out, `scheduler windows-task 'norn-tick-test': reinstall it to run ${d.nu}`), r.out);
  assert.ok(has(r.out, `move by hand: ${d.cfg}/projects/${mangle(d.old)} -> ${d.cfg}/projects/${mangle(d.nu)}`), r.out);
  assert.ok(has(r.out, `${d.cfg}/projects/${mangle(d.inner)} -> ${d.cfg}/projects/${mangle(d.nu + '/state/kestrel/wt/inner')}`), r.out);
  assert.ok(!has(r.out, `projects/${mangle(d.side)} ->`), 'a worktree that keeps its folder keeps its memory folder');
  assert.ok(has(r.out, `manual: ${d.home}/.bashrc names ${d.old}`), r.out);
  assert.ok(fs.existsSync(d.old) && !fs.existsSync(d.nu)); assert.equal(fs.readFileSync(`${d.old}/local/machine.json`, 'utf8'), before);
  assert.equal(s.calls.filter(c => /\/Create|\/Delete|^write|^rm/.test(c)).length, 0, 'the dry run asks the scheduler only');
  const rn = cli(d, ['--to', d.nu, '--rename-worktrees']);
  assert.ok(has(rn.out, `${d.side} -> ${d.nu}-side (renamed)`), rn.out);
  assert.ok(has(rn.out, `projects/${mangle(d.side)} -> ${d.cfg}/projects/${mangle(d.nu + '-side')}`), rn.out);
  // kestrel's lane_defaults.worktree ${root}-${lane} finds lane side beside the checkout: kept there, the moved root loses it
  assert.match(r.out, /manual: .*kestrel\/project\.json: lane_defaults\.worktree "\$\{root\}-\$\{lane\}" finds lane side .* add --rename-worktrees/);
  assert.doesNotMatch(rn.out, /lane_defaults\.worktree/);
});

test('--apply moves the install: no old root in any rewritten file, every worktree valid, manifest sha, scheduler reinstalled, doctor run', () => {
  const d = install(), s = fakeSched(d.old), r = cli(d, ['--to', d.nu, '--apply'], { sched: s });
  assert.equal(r.code, 0, r.err + r.out);
  assert.ok(!fs.existsSync(d.old) && fs.existsSync(`${d.nu}/local/machine.json`), 'the folder moved, nothing left at the old path');
  const moved = f => (f.toLowerCase().startsWith(d.old.toLowerCase() + '/') ? d.nu + f.slice(d.old.length) : f);
  for (const f of d.files) assert.equal(oldIn(d, moved(f)), 0, `${moved(f)} still names the old root`);
  assert.match(fs.readFileSync(d.projects.kestrel, 'utf8'), new RegExp(`"root": "${d.nu}"`));
  assert.match(fs.readFileSync(`${d.home}/.local/bin/norn`, 'utf8'), new RegExp(`${d.nu}/engine/bin/norn\\.mjs`));
  assert.ok(fs.readFileSync(moved(`${d.old}/state/kestrel/briefs/inner.md`), 'utf8').includes(d.side), 'the kept sibling worktree path stays');
  for (const wt of [`${d.nu}/state/kestrel/wt/inner`, d.side, `${d.nu}/state/beta/wt/b1`]) assert.equal(valid(wt), '', wt);
  assert.equal(fwd(git(`${d.nu}/state/kestrel/wt/inner`, 'rev-parse', '--show-toplevel').trim()).toLowerCase(), `${d.nu}/state/kestrel/wt/inner`.toLowerCase());
  assert.doesNotMatch(git(d.nu, 'worktree', 'list', '--porcelain'), /prunable/);
  assert.doesNotMatch(git(d.beta, 'worktree', 'list', '--porcelain'), /prunable/);
  const man = JSON.parse(fs.readFileSync(`${d.nu}/local/install-manifest.json`, 'utf8')).entries;
  for (const e of man) assert.equal(e.sha256, sha(e.target), `manifest sha of ${e.target}`);
  assert.equal(man[1].target, moved(d.pack));
  assert.ok(s.calls.some(c => /schtasks \/Delete \/TN norn-tick-test/.test(c)) && s.calls.some(c => /schtasks \/Create \/TN norn-tick-test/.test(c)), s.calls.join('\n'));
  assert.ok(s.calls.some(c => c === `write ${d.nu}/local/norn-tick-test.vbs`), s.calls.join('\n'));
  assert.deepEqual(r.doctored, [d.nu]); assert.match(r.out, /check: no file names .*; 3 worktree\(s\) valid/); assert.match(r.out, /doctor: ok/);
  assert.ok(fs.existsSync(`${d.cfg}/projects/${mangle(d.old)}`), 'the Claude memory folder is never moved by Norn');
});

test('--apply --rename-worktrees renames <old>-<lane> to <new>-<lane>, valid, and rewrites its path', () => {
  const d = install(), r = cli(d, ['--to', d.nu, '--apply', '--rename-worktrees']);
  assert.equal(r.code, 0, r.err + r.out);
  assert.ok(!fs.existsSync(d.side) && fs.existsSync(`${d.nu}-side`));
  assert.equal(valid(`${d.nu}-side`), '');
  assert.ok(fs.readFileSync(`${d.nu}/state/kestrel/briefs/inner.md`, 'utf8').includes(`${d.nu}-side`));
});

test('refused, nothing changed: a running run, a held tick lock, a target that exists', () => {
  const d = install(), st = `${d.old}/state/kestrel`;
  const id = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'inner' } }, { views: false }).id;
  write(`${d.old}/state/beta/tick.lock`, JSON.stringify({ pid: process.pid, ts: new Date().toISOString(), host: os.hostname() }));
  const r = cli(d, ['--to', d.nu, '--apply']);
  assert.equal(r.code, 2);
  assert.match(r.err, new RegExp(`kestrel: run\\(s\\) running: ${id}`)); assert.match(r.err, /beta: a tick holds .*tick\.lock/);
  assert.ok(fs.existsSync(d.old) && !fs.existsSync(d.nu));
  const dry = cli(d, ['--to', d.nu]);
  assert.equal(dry.code, 2); assert.match(dry.out, /^refused: kestrel: run\(s\) running/m);
  fs.mkdirSync(path.join(d.base, 'taken'));
  const t = cli(d, ['--to', path.join(d.base, 'taken'), '--apply']);
  assert.equal(t.code, 2); assert.match(t.err, /taken exists: the target must be a new folder/);
});
