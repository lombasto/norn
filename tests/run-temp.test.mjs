// A run's temp folder is its lane's own (engine/lib/scratch.mjs runTemp, set by the supervisor): in the machine's the runs of one PC had left 35.7 GB, and the
// guard refused their own deletes there. What the guard lets a run do in it: scope.test.mjs; when it goes: clean.test.mjs. FAKE executor, temp dirs only.
// reads: engine/bin/cmd/run.mjs, engine/lib/supervisor.mjs, engine/lib/bounded.mjs, engine/bin/cmd/ops.mjs, CLAUDE.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scratchRoot, machineTemp, tempEnv, lanesTemp, runTemp, tempNames, inTemp } from '../engine/lib/scratch.mjs';
import { startRun } from '../engine/lib/runs.mjs';
import { startDeploy, runDeploy } from '../engine/lib/deploy.mjs';
import { loadState } from '../engine/lib/records.mjs';
import { dashCmd } from '../engine/bin/cmd/ops.mjs';
import { HEADLESS_CORE } from '../engine/lib/harness/common.mjs';
import { scopeOf, checkTool } from '../engine/lib/scope.mjs';
import { realPath, pathKey, fwd } from '../engine/lib/config.mjs';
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
/** fn with these variables in this process's environment, which a supervisor it starts inherits */
async function inEnv(vars, fn) {
  const before = Object.keys(vars).map(k => [k, process.env[k]]); Object.assign(process.env, vars);
  try { await fn(); } finally { for (const [k, v] of before) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

test('the folder: one a lane beside Norn\'s own in the machine\'s temp folder, two installs apart; a check-in and a run of no lane have one each; a test\'s state holds its own', () => {
  const S = path.resolve('/x/norn/state/proj'), T = path.resolve('/y/norn/state/proj'), dir = lanesTemp(S, 'linux'), of = o => { const t = runTemp({ state: S, run: 'RUN-7', ...o }); assert.equal(pathKey(path.dirname(t)), pathKey(lanesTemp(S))); return path.basename(t); };
  assert.equal(path.dirname(dir), `${scratchRoot()}-lanes`); assert.match(path.basename(dir), /^proj-[0-9a-f]{6}$/); assert.notEqual(lanesTemp(T, 'linux'), dir);
  assert.deepEqual([lanesTemp(S, 'win32'), lanesTemp(S, 'darwin')], [dir, path.join('/tmp', `${path.basename(scratchRoot())}-lanes`, dir.slice(-6))], 'on macOS in /tmp and without the project\'s name: a socket\'s path may have 103 characters there');
  assert.deepEqual([inTemp(path.join(dir, 'a')), inTemp(path.join(lanesTemp(S, 'darwin'), 'a'), 'darwin'), inTemp(path.resolve('/tmp-x/a'), 'darwin')], [true, true, false], 'in the temp dir on a Mac too, where it lies apart from the machine\'s');
  assert.deepEqual([of({ lane: 'a', kind: 'worker' }), of({ lane: 'checkin', kind: 'checkin' }), of({ lane: null })], ['a', 'RUN-7', 'RUN-7']);
  const own = mkTmp('run-temp-'); assert.equal(pathKey(runTemp({ state: own, lane: 'a', run: 'RUN-7' })), pathKey(path.join(own, 'tmp', 'a'))); for (const s of [own, realPath(own)]) assert.equal(lanesTemp(s, 'darwin'), path.join(s, 'tmp'), 'by its other name too');
});

test('in a run NORN_SCRATCH names Norn\'s own folder, for TEMP is the lane\'s; a child given a temp folder of its own (tempEnv) has Norn\'s in that one', () => {
  const dir = path.dirname(mkTmp('run-temp-')), at = path.join(dir, 'norn');
  return inEnv({ NORN_SCRATCH: at }, () => {
    assert.deepEqual([scratchRoot(), machineTemp(), scratchRoot(path.resolve('/z'), null)], [at, dir, path.resolve('/z/norn')]);
    fs.mkdirSync(path.join(dir, 'a', 'proj'), { recursive: true }); fs.symlinkSync(path.join(dir, 'a'), path.join(dir, 'b'), 'junction');
    assert.equal(lanesTemp(path.join(dir, 'b', 'proj')), lanesTemp(path.join(dir, 'a', 'proj')), 'a state reached by two names has one folder');
    const said = spawnSync(process.execPath, ['-p', 'JSON.stringify([process.env.TMPDIR, process.env.NORN_SCRATCH ?? null])'], { env: { ...process.env, ...tempEnv(dir) }, encoding: 'utf8', windowsHide: true });
    assert.deepEqual(JSON.parse(said.stdout), [dir, null]);
    const lane = path.join(dir, 'lane'), sys = spawnSync(process.execPath, ['--input-type=module', '-e', `import { SYSTEM_TMP } from '${new URL('./helpers/tmp.mjs', import.meta.url)}'; process.stdout.write(SYSTEM_TMP);`], { env: { ...process.env, TEMP: lane, TMPDIR: lane }, encoding: 'utf8', windowsHide: true });
    assert.equal(sys.stdout, dir, `a test file run directly in a run looks for what the engine made in the machine's temp folder: ${sys.stderr}`);
  });
});

test('a run has its lane\'s folder as TEMP and TMPDIR, made for it, and TMP as the machine has it; what the project\'s env says wins', async () => {
  const S = mkTmp('run-temp-'), own = runTemp({ state: S, lane: 'demo' }), tmp = process.env.TMP ?? '';
  assert.deepEqual(await saw(S), [own, tmp, own, scratchRoot()]); assert.ok(fs.statSync(own).isDirectory());
  assert.equal(fs.readFileSync(path.join(path.dirname(own), 'state.path'), 'utf8'), realPath(S), 'and the state it belongs to is named beside it, for the clean-up once that is gone');
  assert.deepEqual(await saw(S, { env: { TEMP: '${env:NORN_NO_SUCH}D:/mine', TMPDIR: null } }), ['D:/mine', tmp, '', scratchRoot()]);
});

test('what a run is told of it: $env:TEMP in PowerShell, where a bare $TEMP is an unset variable and "$TEMP/x" lies at the root of the drive; and to delete names in it, not the folder', () => {
  for (const said of ['`$TEMP`', '`$env:TEMP`', '`rm -rf "$TEMP/x"`', 'never the folder itself']) assert.ok(HEADLESS_CORE.includes(said), said);
  assert.doesNotMatch(fs.readFileSync('CLAUDE.md', 'utf8'), /set work aside[^.]*TEMP/, 'the repository\'s rule sets no work aside there: a day after the lane is archived the folder is gone');
});

// Norn's folder in its long spelling: of a path with an 8.3 name in it the guard takes the real one by itself, link and all
test('TEMP, the guard and --add-dir go by one spelling, behind a link too (a Mac\'s /tmp is one): the real path; where that has a blank the given one, for an unquoted $TEMP/x would be two words, and Windows hands out the 8.3 form then', () => inEnv({ NORN_SCRATCH: realPath(scratchRoot()) }, async () => {
  const base = path.dirname(mkTmp('run-temp-')), wt = path.join(base, 'wt'), brief = path.join(base, 'brief.md'); fs.writeFileSync(brief, '# t\nDone: ## DONE\n');
  for (const name of ['plain', 'a blank']) {
    const link = path.join(base, `link-${name[0]}`), S = path.join(link, 'kestrel'), given = path.join(S, 'tmp', 'demo'), real = path.join(base, name, 'kestrel', 'tmp', 'demo');
    fs.mkdirSync(path.join(base, name, 'kestrel'), { recursive: true }); fs.symlinkSync(path.join(base, name), link, 'junction');
    const names = /\s/.test(real) ? [given, real] : [real, given], [TEMP, , TMPDIR] = await saw(S);
    assert.deepEqual([TEMP, TMPDIR, ...tempNames({ state: S, lane: 'demo' })], [names[0], names[0], ...names]);
    const c = scopeOf({ run: 'RUN-1', lane: 'demo', kind: 'run', worktree: wt, brief, state: S }), says = (tool_name, tool_input) => checkTool({ tool_name, tool_input, cwd: wt }, c, { TEMP, TMPDIR });
    for (const command of ['rm -rf "$TEMP/x"', 'cd "$TEMP" && rm -rf x']) assert.equal(says('Bash', { command }), null, command);
    assert.equal(says('Write', { file_path: path.join(TEMP, 'a.txt') }), null, 'a file tool');
  }
}));

test('a link in the place of the lane\'s folder does not make what it points to the run\'s own', () => inEnv({ NORN_SCRATCH: realPath(scratchRoot()) }, () => {
  const S = realPath(mkTmp('run-temp-')), base = path.dirname(S), wt = path.join(base, 'wt'), brief = path.join(base, 'brief.md'), other = path.join(base, 'somebody'), T = path.join(S, 'tmp', 'demo');
  fs.writeFileSync(brief, '# t\nDone: ## DONE\n'); for (const d of [path.join(other, 'work'), path.dirname(T)]) fs.mkdirSync(d, { recursive: true }); fs.symlinkSync(other, T, 'junction');
  assert.equal(runTemp({ state: S, lane: 'demo' }), T);
  const c = scopeOf({ run: 'RUN-1', lane: 'demo', kind: 'run', worktree: wt, brief, state: S }), says = (tool_name, tool_input) => checkTool({ tool_name, tool_input, cwd: wt }, c, { TEMP: T, TMPDIR: T })?.rule;
  assert.deepEqual([says('Bash', { command: `rm -rf "${fwd(other)}/work"` }), says('Write', { file_path: path.join(other, 'a.txt') })], ['H-rm-outside', 'H-outside-worktree']);
}));

test('a supervisor, a dashboard and what a deploy starts outlive the run they were started in: each goes back to the machine\'s temp folder, for the run\'s goes with its lane', () => {
  const S = mkTmp('run-temp-'), temp = path.join(path.dirname(S), 'temp'), home = path.join(temp, path.basename(scratchRoot())), lane = path.join(path.dirname(S), 'a-lane'), inRun = { TEMP: lane, TMPDIR: lane, NORN_SCRATCH: home };
  return inEnv(inRun, async () => { try {
    fs.mkdirSync(temp); fs.writeFileSync(home, ''); assert.deepEqual(await saw(S), [temp, process.env.TMP ?? '', temp, ''], 'where Norn\'s own folder cannot be made the run has the machine\'s, whole'); fs.rmSync(home);
    assert.deepEqual(await saw(S, { env: { TEMP: '${env:TEMP}', TMPDIR: '${env:TMPDIR}', NORN_SCRATCH: '${env:NORN_SCRATCH}' } }), [temp, process.env.TMP ?? '', temp, ''], 'the supervisor\'s own, as a run\'s env can name them');
    assert.ok(fs.statSync(home).isDirectory(), 'and Norn\'s own folder is made before the run starts: Codex\'s sandbox leaves out a writable root that is not there');
    const p = { name: 'p', root: S, deploy: { cmd: [process.execPath, '-p', 'JSON.stringify([process.env.TEMP, process.env.TMPDIR, process.env.NORN_SCRATCH])'], when: 'order' } };
    const { log } = await runDeploy(p, S, startDeploy(p, S, { commit: 'a'.repeat(40), by: 'chat', metaCmd: 'norn.mjs', spawnFn: () => null }).id); assert.ok(fs.readFileSync(log, 'utf8').includes(`\n${JSON.stringify([temp, temp, undefined])}\n`), fs.readFileSync(log, 'utf8'));
    const env = { ...inRun }; assert.equal(dashCmd(['--no-such'], env, () => {}, () => {}), 2);
    assert.deepEqual([env, process.env.TEMP, process.env.TMPDIR, process.env.NORN_SCRATCH], [{ TEMP: temp, TMPDIR: temp }, temp, temp, undefined]);
  } finally { fs.rmSync(lanesTemp(S), { recursive: true, force: true }); } });   // on macOS it is in /tmp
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
