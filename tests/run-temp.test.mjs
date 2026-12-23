// A run's temp folder is its lane's own (engine/lib/scratch.mjs runTemp, set by the supervisor): in the machine's the runs of one PC had left 35.7 GB, and the
// guard refused their own deletes there. What the guard lets a run do in it: scope.test.mjs; when it goes: clean.test.mjs. FAKE executor, temp dirs only.
// reads: engine/bin/cmd/run.mjs, engine/lib/supervisor.mjs, engine/lib/bounded.mjs, engine/bin/cmd/ops.mjs, CLAUDE.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scratchRoot, machineTemp, tempEnv, lanesTemp, runTemp, tempNames } from '../engine/lib/scratch.mjs';
import { startRun } from '../engine/lib/runs.mjs';
import { loadState } from '../engine/lib/records.mjs';
import { dashCmd } from '../engine/bin/cmd/ops.mjs';
import { HEADLESS_CORE } from '../engine/lib/harness/common.mjs';
import { settled } from './helpers/settled.mjs';
import { waitFor, supervisorAlive } from './helpers/wait.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const NORN = path.resolve('engine/bin/norn.mjs'), NAMES = ['TEMP', 'TMP', 'TMPDIR', 'NORN_SCRATCH'];
/** a run of lane demo in state S -> the four variables as its executor has them */
async function saw(S, o = {}) {
  const wt = path.join(path.dirname(S), 'wt'), brief = path.join(wt, 'brief.md');
  fs.mkdirSync(wt, { recursive: true }); fs.writeFileSync(brief, `mode: done\nenv: ${NAMES.join(',')}\n`);
  const { run, log } = startRun({ state: S, locksDir: path.join(path.dirname(S), 'locks'), executor: 'fake', lane: 'demo', worktree: wt, notes: path.join(wt, 'NOTES.md'), hbMs: 150, policy: { auto_resume_max: 0, trigger_on_exit: false, reap: 'off' }, budget: {}, brief, ...o });
  await waitFor(() => settled(loadState(S).items[run]), { producer: supervisorAlive(S, () => loadState(S).items[run]), what: `${run} ended` });
  const text = fs.readFileSync(log, 'utf8'); return NAMES.map(n => text.match(new RegExp(`^fake env ${n}=(.*?)\\r?$`, 'm'))?.[1]);
}

test('the folder: one a lane beside Norn\'s own in the machine\'s temp folder, two installs apart; a check-in and a run of no lane have one each; a test\'s state holds its own', () => {
  const S = path.resolve('/x/norn/state/proj'), T = path.resolve('/y/norn/state/proj'), dir = lanesTemp(S, 'linux'), of = o => path.relative(lanesTemp(S), runTemp({ state: S, run: 'RUN-7', ...o }));
  assert.equal(path.dirname(dir), `${scratchRoot()}-lanes`); assert.match(path.basename(dir), /^proj-[0-9a-f]{6}$/); assert.notEqual(lanesTemp(T, 'linux'), dir);
  assert.deepEqual([lanesTemp(S, 'win32'), lanesTemp(S, 'darwin')], [dir, path.join('/tmp', `${path.basename(scratchRoot())}-lanes`, dir.slice(-6))], 'on macOS in /tmp and without the project\'s name: a socket\'s path may have 103 characters there');
  assert.deepEqual([of({ lane: 'a', kind: 'worker' }), of({ lane: 'checkin', kind: 'checkin' }), of({ lane: null })], ['a', 'RUN-7', 'RUN-7']);
  const own = mkTmp('run-temp-'); assert.equal(runTemp({ state: own, lane: 'a', run: 'RUN-7' }), path.join(own, 'tmp', 'a')); assert.equal(lanesTemp(own, 'darwin'), path.join(own, 'tmp'));
});

test('in a run NORN_SCRATCH names Norn\'s own folder, for TEMP is the lane\'s; a child given a temp folder of its own (tempEnv) has Norn\'s in that one', () => {
  const dir = path.dirname(mkTmp('run-temp-')), at = path.join(dir, 'norn'), before = process.env.NORN_SCRATCH;
  try {
    process.env.NORN_SCRATCH = at;
    assert.deepEqual([scratchRoot(), machineTemp(), scratchRoot(path.resolve('/z'), null)], [at, dir, path.resolve('/z/norn')]);
    const said = spawnSync(process.execPath, ['-p', 'JSON.stringify([process.env.TMPDIR, process.env.NORN_SCRATCH ?? null])'], { env: { ...process.env, ...tempEnv(dir) }, encoding: 'utf8', windowsHide: true });
    assert.deepEqual(JSON.parse(said.stdout), [dir, null]);
    const lane = path.join(dir, 'lane'), sys = spawnSync(process.execPath, ['--input-type=module', '-e', `import { SYSTEM_TMP } from '${new URL('./helpers/tmp.mjs', import.meta.url)}'; process.stdout.write(SYSTEM_TMP);`], { env: { ...process.env, TEMP: lane, TMPDIR: lane }, encoding: 'utf8', windowsHide: true });
    assert.equal(sys.stdout, dir, `a test file run directly in a run looks for what the engine made in the machine's temp folder: ${sys.stderr}`);
  } finally { if (before === undefined) delete process.env.NORN_SCRATCH; else process.env.NORN_SCRATCH = before; }
});

test('a run has its lane\'s folder as TEMP and TMPDIR, made for it, and TMP as the machine has it; what the project\'s env says wins', async () => {
  const S = mkTmp('run-temp-'), own = path.join(fs.realpathSync.native(S), 'tmp', 'demo'), tmp = process.env.TMP ?? '';
  assert.deepEqual(await saw(S), [own, tmp, own, scratchRoot()]); assert.ok(fs.statSync(own).isDirectory());
  assert.deepEqual(await saw(S, { env: { TEMP: '${env:NORN_NO_SUCH}D:/mine', TMPDIR: null } }), ['D:/mine', tmp, '', scratchRoot()]);
  assert.deepEqual(tempNames({ state: S, lane: 'demo' }), [...new Set([own, path.join(S, 'tmp', 'demo')])], 'the other spelling after it, for --add-dir');
});

test('what a run is told of it: $env:TEMP in PowerShell, where a bare $TEMP is an unset variable and "$TEMP/x" lies at the root of the drive; and to delete names in it, not the folder', () => {
  for (const said of ['`$TEMP`', '`$env:TEMP`', '`rm -rf "$TEMP/x"`', 'never the folder itself']) assert.ok(HEADLESS_CORE.includes(said), said);
  assert.doesNotMatch(fs.readFileSync('CLAUDE.md', 'utf8'), /set work aside[^.]*TEMP/, 'the repository\'s rule sets no work aside there: a day after the lane is archived the folder is gone');
});

test('where the long form has a blank TEMP keeps the given one: Windows hands out the 8.3 form then, and an unquoted $TEMP/x would be two words', async () => {
  const base = path.dirname(mkTmp('run-temp-')), S = path.join(base, 'link', 'kestrel'), own = path.join(S, 'tmp', 'demo');
  fs.mkdirSync(path.join(base, 'a blank', 'kestrel'), { recursive: true }); fs.symlinkSync(path.join(base, 'a blank'), path.dirname(S), 'junction');
  const [temp, , tmpdir] = await saw(S); assert.deepEqual([temp, tmpdir], [own, own]);
  assert.deepEqual(tempNames({ state: S, lane: 'demo' }), [own, path.join(fs.realpathSync.native(base), 'a blank', 'kestrel', 'tmp', 'demo')]);
});

test('a supervisor and a dashboard started in a run outlive it: each goes back to the machine\'s temp folder, for the run\'s goes with its lane', async () => {
  const S = mkTmp('run-temp-'), temp = path.join(path.dirname(S), 'temp'), home = path.join(temp, path.basename(scratchRoot())), lane = path.join(path.dirname(S), 'a-lane'), inRun = { TEMP: lane, TMPDIR: lane, NORN_SCRATCH: home }, before = { ...process.env };
  const back = () => { for (const k of Object.keys(inRun)) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; };
  try {
    Object.assign(process.env, inRun);
    assert.deepEqual(await saw(S, { env: { TEMP: '${env:TEMP}', TMPDIR: '${env:TMPDIR}', NORN_SCRATCH: '${env:NORN_SCRATCH}' } }), [temp, before.TMP ?? '', temp, ''], 'the supervisor\'s own, as a run\'s env can name them');
    assert.ok(fs.statSync(home).isDirectory(), 'and Norn\'s own folder is made before the run starts: Codex\'s sandbox leaves out a writable root that is not there');
    const env = { ...inRun }; assert.equal(dashCmd(['--no-such'], env, () => {}, () => {}), 2);
    assert.deepEqual([env, process.env.TEMP, process.env.TMPDIR, process.env.NORN_SCRATCH], [{ TEMP: temp, TMPDIR: temp }, temp, temp, undefined]);
  } finally { back(); }
});

test('what `norn run` starts has git\'s own housekeeping switched off: cut at the run\'s end it would leave its lock in the repository (clean-stores.test.mjs)', async () => {
  const S = mkTmp('run-temp-'), wt = path.join(path.dirname(S), 'wt'), brief = path.join(wt, 'brief.md'), names = ['GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT'];
  fs.mkdirSync(wt, { recursive: true }); fs.writeFileSync(brief, `mode: done\nenv: ${names.join(',')}\n`);
  const r = spawnSync(process.execPath, [NORN, 'run', '--executor', 'fake', '--lane', 'demo', '--brief', brief, '--worktree', wt, '--no-tick', '--state', S, '--locks', path.join(path.dirname(S), 'locks')],
    { env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_CONFIG_'))), META_ROOT: path.dirname(S) }, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const run = Object.values(loadState(S).items).find(i => i.kind === 'run'); await waitFor(() => settled(loadState(S).items[run.id]), { producer: supervisorAlive(S, () => loadState(S).items[run.id]), what: 'the run ended' });
  const text = fs.readFileSync(run.data.log, 'utf8'); assert.deepEqual(names.map(n => text.match(new RegExp(`^fake env ${n}=(.*?)\\r?$`, 'm'))?.[1]), ["'maintenance.auto=false'", ''], 'one variable, which a program takes whole or not at all');
});
