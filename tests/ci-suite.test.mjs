// META-GTP-CI 1: the CI suite runner fails only on a red NOT in tests/KNOWN-REDS.txt (GT-PARITY-PLAN 2.11). The fixture file has
// a listed red, a listed subtest red (its parent's "subtests failed" is not a red of its own) and an opt-in new red.
// reads: engine/bin/ci-suite.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseKnown, judge, suiteEnv, pickTests, importsOf, timeRow, censusEnv } from '../engine/lib/cisuite.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { skipWhy } from './helpers/cdp.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = path.join(REPO, 'engine', 'bin', 'ci-suite.mjs');
const FX = 'tests/fixtures/ci-suite';
const suite = (env = {}) => spawnSync(process.execPath, [CI, '--known', `${FX}/known.txt`, `${FX}/*.test.mjs`],
  { cwd: REPO, encoding: 'utf8', env: { ...process.env, ...env } });

test('parseKnown: "<file> :: <name>" lines, # comments and blanks skipped; a line without :: throws', () => {
  assert.deepEqual(parseKnown('# c\n\ntests/a.test.mjs :: GOLDEN:\r\n tests\\b.test.mjs ::  x y \n'),
    [{ file: 'tests/a.test.mjs', name: 'GOLDEN:' }, { file: 'tests/b.test.mjs', name: 'x y' }]);
  assert.throws(() => parseKnown('tests/a.test.mjs GOLDEN'), /KNOWN-REDS line 1/);
});

test('judge: a listed red (exact name or prefix, same file) passes; a new red fails; a listed red that passed is reported, not failed', () => {
  const known = parseKnown('tests/a.test.mjs :: GOLDEN:\ntests/b.test.mjs :: DEC-362: x\ntests/c.test.mjs :: gone');
  const j = judge([{ file: 'tests/a.test.mjs', name: 'GOLDEN: kestrel byte-same' }, { file: 'tests/b.test.mjs', name: 'DEC-362: x' },
    { file: 'tests/a.test.mjs', name: 'DEC-362: x' }], known);
  assert.deepEqual(j.listed.map(f => f.name), ['GOLDEN: kestrel byte-same', 'DEC-362: x']);
  assert.deepEqual(j.fresh, [{ file: 'tests/a.test.mjs', name: 'DEC-362: x' }]);
  assert.deepEqual(j.fixed, [{ file: 'tests/c.test.mjs', name: 'gone' }]);
  assert.equal(j.ok, false);
  assert.equal(judge([], []).ok, true);
});

test('ci-suite: only listed reds -> exit 0; a new red -> exit 1 naming it', () => {
  const ok = suite();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /ci-suite: 2 listed red\(s\), 0 new/);
  assert.match(ok.stdout, /listed red now passes \(remove it\): tests\/fixtures\/ci-suite\/gone\.test\.mjs :: never fails/);
  const bad = suite({ CI_SUITE_FX_NEW: '1' });
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  assert.match(bad.stdout, /NEW RED: tests\/fixtures\/ci-suite\/fx\.test\.mjs :: fx new red/);
  assert.doesNotMatch(bad.stdout, /NEW RED: .*fx parent/);
});

test('tests/KNOWN-REDS.txt is empty (GOLDEN + DEC-362 fixed at the cause, 5ea9e25); any listed red names a test that exists', () => {
  const known = parseKnown(fs.readFileSync(path.join(REPO, 'tests', 'KNOWN-REDS.txt'), 'utf8'));
  assert.deepEqual(known.map(k => k.file), []);   // the list only shrinks: a new entry needs the controller's ruling
  for (const k of known) assert.ok(fs.readFileSync(path.join(REPO, k.file), 'utf8').includes(`test('${k.name}`), `${k.file} has no test '${k.name}...'`);
});

test.after(cleanTmp);
// STOP1: give the shard a fixed last listing (never print the shared machine's commands). Windows cannot send SIGTERM with
// process.kill: emit it at the file's start, after the suite recorded it but before it spawns a child.
const stopShard = (mode, ...args) => {
  const listing = () => mode === 'failed' ? [] : [
    { pid: process.pid, cmd: process.cwd(), created: Date.now() }, { pid: -1, cmd: process.cwd(), created: 1 },
    { pid: -22, ppid: -1, name: 'WmiPrvSE.exe', cmd: 'wbem/wmiprvse.exe -secured -Embedding', created: Date.now() },
    { pid: -2, ppid: process.pid, name: 'ps', cmd: 'ps -eo pid=,ppid=,etimes=,comm=,args=', created: Date.now() },
    { pid: -20, ppid: process.pid, name: 'meta-jobguard-fx.exe', cmd: 'jobguard procs', created: Date.now() },
    { pid: -23, ppid: -20, name: 'node', cmd: process.cwd(), created: Date.now() },
    { pid: -21, name: 'node', cmd: '[node] <defunct>', created: Date.now() },
    ...Array.from({ length: mode === 'left' ? 6 : 0 }, (_, i) => ({ pid: -3-i, name: 'fx'+i, created: Date.now(),
      cmd: 'node '+os.homedir()+' '+os.userInfo().username+' 100% '+'x'.repeat(200)+'TAIL '+process.cwd() }))];
  const preload = `import { registerHooks } from 'node:module';
    const log = console.log;
    if (${mode === 'signal'}) console.log = s => { log(s); if (s.startsWith('ci-suite: start ')) process.emit('SIGTERM'); };
    registerHooks({ load(url, ctx, next) {
      if (!url.endsWith('/jobguard.mjs')) return next(url, ctx);
      return { shortCircuit: true, format: 'module', source: \`export * from '\${url}?real';
        import os from 'node:os'; const mode = '${mode}'; export const procList = ${listing};\` };
    } });`;
  return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, CI, '--shard', '1/1', ...args, 'tests/fixtures/ci-suite-hang/ok.test.mjs'],
    { cwd: REPO, encoding: 'utf8', env: suiteEnv(process.env), timeout: 90000, windowsHide: true });
};

test('STOP1 end: quiet with system hosts and helpers; one scrubbed warning for the first five survivors', () => {
  const ok = stopShard('quiet'), left = stopShard('left');
  assert.equal(ok.status, 0, ok.stderr); assert.doesNotMatch(ok.stdout, /^::warning/m);
  assert.equal(left.status, 0, left.stderr);
  const lines = left.stdout.match(/^::warning title=ci-suite end::.*$/gm) ?? [];
  assert.equal(lines.length, 1, ok.stdout + left.stdout);
  assert.match(lines[0], /::6 process\(es\) of this checkout or the suite's temp dir born during the suite still alive: fx0 \d+ s old "node ~ <user> 100%25 x+\.\.\."/);
  assert.match(lines[0], /fx4 /); assert.doesNotMatch(lines[0], /WmiPrvSE|fx5 |TAIL|x{121}/);
});

test('STOP1 end: a failed listing warns without changing the exit', () => {
  const r = stopShard('failed');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^::warning title=ci-suite end::the process listing failed$/m);
});

test('STOP1 stopped: SIGTERM keeps stderr and exit 130 and names the running file', () => {
  const r = stopShard('signal');
  assert.equal(r.status, 130, r.stderr); assert.match(r.stderr, /ci-suite: SIGTERM: stopping/);
  assert.match(r.stdout, /^::warning title=ci-suite stopped::SIGTERM: \d+\.\d min: 1 running \(tests\/fixtures\/ci-suite-hang\/ok.test.mjs \d+\.\d min\), 0 of 1 done$/m);
});

test('STOP1 --shard-late: the shard passes and its pulse warns at the requested mark', () => {
  const r = stopShard('quiet', '--pulse', '0.01', '--shard-late', '0.0001');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^::warning title=ci-suite pulse::.*shard past 0\.0001 min/m);
});

// DEC-78: smoke.test.mjs runs alone (concurrency 1) after the parallel set, so its < 60 s budget measures smoke, not contention.
const SER = 'tests/fixtures/ci-suite-serial';
const serial = (red = '', globs = [`${SER}/*.test.mjs`]) => {
  const log = path.join(mkTmp('meta-ci-serial-'), 'log');
  fs.writeFileSync(log, '');
  const r = spawnSync(process.execPath, [CI, '--known', `${SER}/known.txt`, ...globs],
    { cwd: REPO, encoding: 'utf8', env: { ...process.env, CI_SUITE_LOG: log, CI_SUITE_RED: red } });
  const ev = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => l.split(' ')).map(([f, w, t]) => ({ f, w, t: +t }));
  return { ...r, ev };
};

test('ci-suite: smoke.test.mjs is left out of the parallel run and runs once, alone, after it; one report, one exit code', () => {
  const ok = serial();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /ci-suite: parallel phase: 2 file\(s\), concurrency 3/);
  assert.match(ok.stdout, new RegExp(`ci-suite: serial phase: ${SER}/smoke\.test\.mjs, concurrency 1`));
  const starts = ok.ev.filter(e => e.w === 'start');
  assert.deepEqual(starts.map(e => e.f).sort(), ['p1', 'p2', 'smoke'], 'each file runs exactly once');
  const smokeStart = starts.find(e => e.f === 'smoke').t;
  for (const e of ok.ev.filter(e => e.f !== 'smoke')) assert.ok(e.t <= smokeStart, `${e.f} ${e.w} after smoke started`);
  assert.match(ok.stdout, /ci-suite: 0 listed red\(s\), 0 new/);

  const par = serial('p1');
  assert.equal(par.status, 1, par.stdout + par.stderr);
  assert.match(par.stdout, new RegExp(`NEW RED: ${SER}/p1\.test\.mjs :: p1 fixture`));
  const smk = serial('smoke');
  assert.equal(smk.status, 1, smk.stdout + smk.stderr);
  assert.match(smk.stdout, new RegExp(`NEW RED: ${SER}/smoke\.test\.mjs :: smoke fixture`));
  const both = serial('p2,smoke');
  assert.equal(both.status, 1, both.stdout + both.stderr);
  assert.match(both.stdout, /ci-suite: 0 listed red\(s\), 2 new/);
});

test('ci-suite: an explicit glob without smoke runs only the parallel phase; one naming only smoke runs only the serial one', () => {
  const p = serial('', [`${SER}/p1.test.mjs`]);
  assert.equal(p.status, 0, p.stdout + p.stderr);
  assert.deepEqual(p.ev.filter(e => e.w === 'start').map(e => e.f), ['p1']);
  assert.doesNotMatch(p.stdout, /serial phase/);
  const s = serial('', [`${SER}/smoke.test.mjs`]);
  assert.equal(s.status, 0, s.stdout + s.stderr);
  assert.deepEqual(s.ev.filter(e => e.w === 'start').map(e => e.f), ['smoke']);
  assert.doesNotMatch(s.stdout, /parallel phase/);
});

// DEC-b-582 (CI 48269254329): a speed file's wall-clock bound was red at concurrency 3, so it joins smoke in the serial phase
test('ci-suite: ledger-speed.test.mjs runs in the serial phase, once, alone, after the plain file; one time row each', () => {
  const dir = mkTmp('meta-ci-speed-'), log = path.join(dir, 'log'), json = path.join(dir, 'times.json'), d = dir.split('\\').join('/');
  const fx = n => `import test from 'node:test';\nimport fs from 'node:fs';\nconst log = w => fs.appendFileSync(process.env.CI_SUITE_LOG, \`${n} \${w} \${Date.now()}\\n\`);\ntest('${n} fixture', async () => { log('start'); await new Promise(r => setTimeout(r, 300)); log('end'); });\n`;
  fs.writeFileSync(path.join(dir, 'ledger-speed.test.mjs'), fx('speed')); fs.writeFileSync(path.join(dir, 'plain.test.mjs'), fx('plain')); fs.writeFileSync(log, '');
  const r = spawnSync(process.execPath, [CI, '--known', `${SER}/known.txt`, '--json', json, `${d}/*.test.mjs`], { cwd: REPO, encoding: 'utf8', env: { ...process.env, CI_SUITE_LOG: log }, windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ci-suite: parallel phase: 1 file\(s\), concurrency 3/);
  assert.match(r.stdout, /ci-suite: serial phase: \S*\/ledger-speed\.test\.mjs, concurrency 1/);
  const ev = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => l.split(' ')).map(([f, w, t]) => ({ f, w, t: +t }));
  assert.deepEqual(ev.filter(e => e.w === 'start').map(e => e.f).sort(), ['plain', 'speed'], 'each file runs exactly once');
  assert.ok(ev.find(e => e.f === 'plain' && e.w === 'end').t <= ev.find(e => e.f === 'speed' && e.w === 'start').t, 'the speed file starts after the plain one ended');
  const rows = JSON.parse(fs.readFileSync(json, 'utf8')).files;
  assert.deepEqual(rows.map(x => [path.basename(x.file), x.phase]), [['ledger-speed.test.mjs', 'serial'], ['plain.test.mjs', 'parallel']]);
  for (const x of rows) assert.deepEqual(Object.keys(x).sort(), Object.keys(rows[0]).sort(), 'a serial row has the fields a parallel one has');
});

// CI 44335427788: a fresh ubuntu runner's first browser launch passed the 30 s DevTools wait of the first browser tests
test('ci-suite: with a browser test in the run, one browser launch (warm-up, timed) goes before the files; without one, none', { skip: skipWhy, timeout: 120000 }, () => {
  const dir = mkTmp('meta-cisuite-warm-'), f = path.join(dir, 'b.test.mjs');
  fs.writeFileSync(f, `// a browser test by its import: import { openPage } from './helpers/cdp.mjs'\nimport test from 'node:test';\ntest('b', () => {});\n`);
  const r = spawnSync(process.execPath, [CI, '--known', `${FX}/known.txt`, f.split('\\').join('/')], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ci-suite: browser warm-up \d+ ms \(.+\)\n[\s\S]*ci-suite: parallel phase/, 'timed, before the files');
  assert.doesNotMatch(r.stdout, /warm-up \d+ ms[^\n]*failed/, r.stdout);
  assert.doesNotMatch(serial('', [`${SER}/p1.test.mjs`]).stdout, /warm-up/, 'no browser test: no launch');
});

// 11-13 RUN-471 / RUN-477 / RUN-481 / RUN-505: a worker's own META_RUN_ID / META_ROLE / META_STATE (and CLAUDECODE) leaked into
// the suite it ran - 4 CLI test files went red and the suite hung; the MERGE of feat/meta-shot stopped on it.
test('ci-suite: the calling run identity (META_RUN_ID, META_ROLE, META_STATE, ..., CLAUDECODE) never reaches the suite', () => {
  const r = spawnSync(process.execPath, [CI, '--known', 'tests/fixtures/ci-suite-env/known.txt', 'tests/fixtures/ci-suite-env/*.test.mjs'],
    { cwd: REPO, encoding: 'utf8', env: { ...process.env, META_RUN_ID: 'RUN-1', META_RUN_STATE: '/x/state', META_ROLE: 'checkin', META_STATE: '/x/state',
      META_PROJECT: 'p', META_SESSION_ID: 's', META_RESUMES: '1', META_NOTES: '/x/NOTES.md', META_JOB: 'j', META_PARENT_RUN: 'RUN-2', CLAUDECODE: '1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ci-suite: 0 listed red\(s\), 0 new/);
});

// 11-13 MAIL-33: `node --test` run straight from a worker (no ci-suite) inherited META_RUN_ID / META_RUN_STATE / META_JOB: 4 tests in
// cli / digest / delegate went red and mail.test hung. tests/helpers/tmp.mjs (every spawning test file imports it) drops CALLER_ENV.
// wt-reds: META_RESULT_DIR too - with it and no META_RUN_ID the fake executor's writeResult threw, so probe.test (fake) went red in a worker.
test('tests/helpers/tmp.mjs: importing it drops the calling run identity (CALLER_ENV, META_JOB, META_PARENT_RUN, META_RESULT*) from process.env', () => {
  const ids = { META_RUN_ID: 'RUN-1', META_RUN_STATE: '/x/state', META_ROLE: 'checkin', META_STATE: '/x/state', META_PROJECT: 'p',
    META_SESSION_ID: 's', META_RESUMES: '1', META_NOTES: '/x/NOTES.md', META_JOB: 'j', META_PARENT_RUN: 'RUN-2', CLAUDECODE: '1',
    META_RESULT: '/x/state/results/RUN-1/result.json', META_RESULT_DIR: '/x/state/results/RUN-1' };
  const r = spawnSync(process.execPath, ['--input-type=module', '-e',
    "await import('./tests/helpers/tmp.mjs'); console.log(JSON.stringify(Object.keys(process.env).filter(k => /^(META_|CLAUDECODE$)/i.test(k))))"],
    { cwd: REPO, encoding: 'utf8', env: { ...process.env, ...ids, META_WALL_STEP_MS: '5' } });
  assert.equal(r.status, 0, r.stderr);
  const left = JSON.parse(r.stdout);
  assert.deepEqual(left.filter(k => k in ids), []);
  assert.ok(left.includes('META_WALL_STEP_MS'), 'a test knob passes through');
});

test('suiteEnv: the temp repos of the suite skip git auto maintenance (a gc / maintenance process per commit or fetch, not under test); the git config entries of a caller are kept', () => {
  const cwd = mkTmp('meta-ci-git-'), bare = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_CONFIG_'))), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(cwd, 'none') };
  const says = env => { const r = spawnSync('git', ['config', '--get-regexp', '^(maintenance.auto|core.[xz])$'], { cwd, env, encoding: 'utf8', windowsHide: true }); return [r.status, ...r.stdout.trim().split(/\r?\n/), ...(r.status ? [r.stderr.trim()] : [])]; };
  assert.deepEqual(says(suiteEnv(bare)), [0, 'maintenance.auto false']);
  // Codex can drop the names with KEY, SECRET or TOKEN in them from the env of what it runs: every git command failed once a key was gone and the count was not
  assert.deepEqual(says(Object.fromEntries(Object.entries(suiteEnv(bare)).filter(([n]) => !/KEY|SECRET|TOKEN/i.test(n)))), [0, 'maintenance.auto false']);
  const k = suiteEnv({ ...bare, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.x', GIT_CONFIG_VALUE_0: 'y', GIT_CONFIG_PARAMETERS: "'core.z=1'" });
  assert.deepEqual(says(k), [0, 'core.x y', 'core.z 1', 'maintenance.auto false']); assert.deepEqual(suiteEnv(k), k, 'a suite started from a suite: once');
});

test('suiteEnv: a test file installs no slop tool from the network (NORN_NO_TOOL_INSTALL=1, DEC-a-810), whatever the caller set', () => {
  assert.equal(suiteEnv({ PATH: 'p' }).NORN_NO_TOOL_INSTALL, '1');
  assert.equal(suiteEnv({ NORN_NO_TOOL_INSTALL: '' }).NORN_NO_TOOL_INSTALL, '1');
});

// CI-HANG-B7F6833 R2: a file that never exits is killed at the per-file wall cap, its output so far is printed, and the suite fails naming it
test('ci-suite: each file prints "start <file>"; a file past --file-cap is killed (tree), its output printed, the suite red naming it', { timeout: 120000 }, async () => {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [CI, '--file-cap', '5', 'tests/fixtures/ci-suite-hang/*.test.mjs'],
    { cwd: REPO, encoding: 'utf8', env: suiteEnv(process.env), timeout: 90000 });
  assert.equal(r.error, undefined, 'the suite itself ended (no hang)');
  assert.ok(Date.now() - t0 < 60000, 'ended near the cap');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /ci-suite: start tests\/fixtures\/ci-suite-hang\/hang\.test\.mjs/);
  assert.match(r.stdout, /ci-suite: start tests\/fixtures\/ci-suite-hang\/ok\.test\.mjs/);
  assert.match(r.stdout, /hang-fixture: before the hang/, 'the buffered output so far is printed');
  assert.match(r.stdout, /HANG RED: tests\/fixtures\/ci-suite-hang\/hang\.test\.mjs :: no exit within the 5 s per-file cap \(killed\)/);
  assert.doesNotMatch(r.stdout, /HANG RED: tests\/fixtures\/ci-suite-hang\/ok\.test\.mjs/);
  const bad = spawnSync(process.execPath, [CI, '--file-cap', '0', 'tests/fixtures/ci-suite-hang/ok.test.mjs'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(bad.status, 2); assert.match(bad.stderr, /--file-cap/);
});

// close-exit (CI-47571393291 notes, latent): a file ended only on 'close', so a grandchild holding its stdio kept the shard to the job's
// 60 min timeout. --test-isolation=none: the fixture's grandchild then inherits the pipe ci-suite reads, not the runner's own.
test('a test file whose process exits while a grandchild keeps its stdout open ends within the bound and is reported as a leak, not a hang', { timeout: 120000 }, t => {
  const held = path.join(mkTmp('meta-ci-held-'), 'pid'), env = { ...suiteEnv(process.env), CI_SUITE_HELD_PID: held };
  // the grandchild ends by itself in 120 s (and with the suite's job on Windows): no pid file or a gone pid leaves nothing to kill
  t.after(() => { try { process.kill(Number(fs.readFileSync(held, 'utf8'))); } catch (e) { if (!['ENOENT', 'ESRCH'].includes(e.code)) throw e; } });
  env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --test-isolation=none`.trim();
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [CI, '--file-cap', '60', 'tests/fixtures/ci-suite-held/held.test.mjs'], { cwd: REPO, encoding: 'utf8', env, timeout: 90000, windowsHide: true });
  assert.equal(r.error, undefined, 'the suite itself ended');
  assert.ok(Date.now() - t0 < 40000, `ended within the bound, not at the cap: ${Date.now() - t0} ms\n${r.stdout}`);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /LEAK RED: tests\/fixtures\/ci-suite-held\/held\.test\.mjs :: .*stdio still held/);
  assert.match(r.stdout, /ci-suite: 0 listed red\(s\), 0 new, 1 leak\(s\), 0 hang\(s\)/);
});

// inbox-hang S1 (CI 48181076613, the hang this was built for, was a folder watcher on a deleted folder: engine/lib/watchdir.mjs): under the
// runner's default process isolation the same grandchild holds the runner's pipe to the file's subprocess, so the runner hangs to the cap. The
// hang stays red, and its line names what was alive under the file before the kill, and that the file's test subprocess had ended.
test('a grandchild that holds the runner\'s pipe under the default isolation hangs the file to the cap, and the HANG line names it', { timeout: 120000 }, t => {
  const held = path.join(mkTmp('meta-ci-held-'), 'pid'), env = { ...suiteEnv(process.env), CI_SUITE_HELD_PID: held };
  t.after(() => { try { process.kill(Number(fs.readFileSync(held, 'utf8'))); } catch (e) { if (!['ENOENT', 'ESRCH'].includes(e.code)) throw e; } });
  const r = spawnSync(process.execPath, [CI, '--file-cap', '15', 'tests/fixtures/ci-suite-held/runner-held.test.mjs'], { cwd: REPO, encoding: 'utf8', env, timeout: 90000, windowsHide: true });
  assert.equal(r.error, undefined, 'the suite itself ended');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const pid = fs.readFileSync(held, 'utf8').trim(), line = r.stdout.split(/\r?\n/).find(l => l.startsWith('HANG RED: tests/fixtures/ci-suite-held/runner-held.test.mjs :: '));
  assert.ok(line, `a HANG line for the file\n${r.stdout}`);
  assert.match(line, /:: no exit within the 15 s per-file cap \(killed\); at the cap its test subprocess had ended, alive under it: /);
  const g = line.match(new RegExp(`pid ${pid} node(?:\\.exe)? \\d+ s old "([^"]*node(?:\\.exe)? -e setTimeout\\(\\(\\) => \\{\\}, 120e3\\) [^"]*)" \\[parent gone\\]`)), r0 = line.match(/pid \d+ node(?:\.exe)? \d+ s old "([^"]*--test[^"]*)" \[node --test\]/);
  assert.ok(g && r0, line);
  // fixci-pr767 r2 (CI 48222156312, Linux user `runner`, a word of this fixture's own file name at the line's head): only the processes'
  // commands can leak, so only they are checked - a check over the whole line fails for any user named as a word of it (node, tests, cap)
  const user = os.userInfo().username, home = os.homedir(), ci = s => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  for (const c of [g[1], r0[1]]) assert.ok(!ci(home.split('\\').join('/')).test(c.split('\\').join('/')) && !ci(user).test(c), `no home path or user name in the command: ${c}`);
  // and the fixture's two arguments (home dir, user name) are there in their scrubbed forms: the home's last two parts, its user cut
  const homeTail = home.split(/[\\/]+/).filter(Boolean).slice(-2).join('/').replace(new RegExp(ci(user).source, 'gi'), '<user>');
  assert.ok(g[1].endsWith(` ${homeTail} <user>`), `the scrubbed arguments "${homeTail} <user>" end the command: ${g[1]}`);
  assert.match(r.stdout, /ci-suite: 0 listed red\(s\), 0 new, \d+ leak\(s\), 1 hang\(s\)/);
});

// inbox-hang S2 (CI 48208355532: inbox-live's own test process sat to the cap after its rows, no child alive): the hold is inside the
// process, so the process says it (tests/helpers/hangprobe.mjs, to the file ci-suite names in NORN_HANG_PROBE) and the HANG line carries
// it - a ref'd handle while the loop is held (a server left listening), and a Worker node's exit joins once the loop has ended. S3: a loop a
// `beforeExit` handler starts again each time it drains looks empty at any one moment, so the line counts the drains (CI 48248904562 was
// not this: `beforeExit` stayed 0, and the S2 probe listed ref'd handles only) and carries libuv's own `loop` row (one suite call for the
// three: ~20 s each)
test('a test file\'s own process held by a listening server, by a worker its exit joins, or by a loop revived from beforeExit, hangs to the cap, and the HANG line says what the process said', { timeout: 120000 }, () => {
  const r = spawnSync(process.execPath, [CI, '--file-cap', '15', 'tests/fixtures/ci-suite-held/server-held.test.mjs', 'tests/fixtures/ci-suite-held/worker-held.test.mjs', 'tests/fixtures/ci-suite-held/revived.test.mjs'],
    { cwd: REPO, encoding: 'utf8', env: suiteEnv(process.env), timeout: 90000, windowsHide: true });
  assert.equal(r.error, undefined, 'the suite itself ended');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const line = f => r.stdout.split(/\r?\n/).find(l => l.startsWith(`HANG RED: tests/fixtures/ci-suite-held/${f} :: `)), server = line('server-held.test.mjs'), worker = line('worker-held.test.mjs'), revived = line('revived.test.mjs');
  assert.ok(server && worker && revived, `a HANG line for each file\n${r.stdout}`);
  assert.match(server, /its test subprocess was alive \(pid \d+\).*; the process said: .*still held.*a listening server on 127\.0\.0\.1:\d+/, server);
  assert.match(worker, /its test subprocess was alive \(pid \d+\).*; the process said: .*at the exit.*worker ci-suite-held\/read-worker\.mjs made at .*ci-suite-held\/worker-held\.test\.mjs:\d+/, worker);
  const drains = revived.match(/; the process said: .*still held: .*; beforeExit (\d+); loop since the rows: idle \d+ ms, active \d+ ms \/ [\d.]+ s report: loop is_active (?:true|false); /);
  assert.ok(drains && Number(drains[1]) >= 2, `the revived loop's drains counted (at least 2) and libuv's loop row: ${revived}`);
  const home = os.homedir().split('\\').join('/').toLowerCase();
  for (const l of [server, worker, revived]) assert.ok(!l.split('\\').join('/').toLowerCase().includes(home) && !l.includes(os.userInfo().username), `no home path or user name in the line: ${l}`);
  assert.match(r.stdout, /ci-suite: 0 listed red\(s\), 0 new, \d+ leak\(s\), 3 hang\(s\)/);
});

// CI-47761405625: from one moment on a Windows shard could start no process (every `node --test` exit 0xC0000142 in ~25 ms); the suite
// still started its 70 files left, each "done" at once, then exited 2 with no report, and the join named 115 files "ran in no shard".
// A preload ends each `node --test` before its reporter writes (no result): the suite stops at the first, names it once, still reports.
test('ci-suite: a file that wrote no result stops the suite starting more; one line names it and the files left, the --json report keeps it', { timeout: 120000 }, () => {
  const d = mkTmp('meta-ci-nostart-'), out = path.join(d, 'shard.json'), env = suiteEnv(process.env), g = s => s.split('\\').join('/');
  fs.writeFileSync(path.join(d, 'nostart.cjs'), "if (process.execArgv.includes('--test')) process.exit(3);\n");
  for (const n of ['a', 'b', 'c', 'd']) fs.writeFileSync(path.join(d, `${n}.test.mjs`), "import test from 'node:test';\ntest('ok', () => {});\n");
  env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --require "${g(path.join(d, 'nostart.cjs'))}"`.trim();
  const r = spawnSync(process.execPath, [CI, '--concurrency', '1', '--json', out, `${g(d)}/*.test.mjs`], { cwd: REPO, encoding: 'utf8', env, timeout: 90000, windowsHide: true });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal((r.stdout.match(/ci-suite: start /g) ?? []).length, 1, `one file started, then none:\n${r.stdout}`);
  assert.match(r.stderr, new RegExp(`ci-suite: ${g(d)}/a\\.test\\.mjs wrote no result \\(exit 3, signal null\\): no more files started, 3 left unrun; in flight: no other file; \\d+ process\\(es\\) on the machine`));
  const j = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(j.exit, 2);
  assert.deepEqual(j.broken, { file: `${g(d)}/a.test.mjs`, status: 3, signal: null });
  assert.deepEqual(j.unrun, ['b', 'c', 'd'].map(n => `${g(d)}/${n}.test.mjs`));
});

test('ci-suite --join: a shard whose file wrote no result is one JOIN RED naming it (exit, files left), not one per file it left unrun', () => {
  const d = mkTmp('meta-ci-join-broken-'), picked = ['tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs', 'tests/d.test.mjs'];
  const row = file => ({ file, wall_ms: 10, cases_ms: 5, outside_ms: 5, cases: 1, phase: 'parallel' }), base = { platform: 'win32', node: 'v24', concurrency: 3, census: false, picked, fails: [], leaks: [], hangs: [], quiet: [] };
  fs.writeFileSync(path.join(d, 'shard-1.json'), JSON.stringify({ ...base, shard: { k: 1, n: 2 }, wall_ms: 100, exit: 0, files: [row('tests/a.test.mjs')] }));
  fs.writeFileSync(path.join(d, 'shard-2.json'), JSON.stringify({ ...base, shard: { k: 2, n: 2 }, wall_ms: 100, exit: 2, files: [row('tests/b.test.mjs')],
    broken: { file: 'tests/b.test.mjs', status: 3221225794, signal: null }, unrun: ['tests/c.test.mjs', 'tests/d.test.mjs'] }));
  const r = spawnSync(process.execPath, [CI, '--join', `${d.split('\\').join('/')}/shard-*.json`, '--shards', '2'], { cwd: REPO, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.match(/^JOIN RED: .*$/gm), ['JOIN RED: shard 2/2: tests/b.test.mjs wrote no result (exit 3221225794 = 0xC0000142, signal null); 2 file(s) left unrun']);
  assert.match(r.stdout, /1 join error\(s\)/);
});

// ---------- RM-26 S0: the per-file time JSON (--json) and the process census (--census) ----------
test('timeRow: cases_ms sums the top-level case lines only; outside_ms is the rest of the wall', () => {
  assert.deepEqual(timeRow('tests/a.test.mjs', 1000.4, [{ top: 'a', ms: 100.2 }, { top: 'b', ms: 299.9 }, { file: null, name: 'b', nesting: 0 }]),
    { file: 'tests/a.test.mjs', wall_ms: 1000, cases_ms: 400, outside_ms: 600, cases: 2 });
  assert.deepEqual(timeRow('tests/b.test.mjs', 50, []), { file: 'tests/b.test.mjs', wall_ms: 50, cases_ms: 0, outside_ms: 50, cases: 0 });
});

test('ci-suite --json F: one row per file (wall_ms, cases_ms, outside_ms, cases, phase); the reds are judged as before', () => {
  const out = path.join(mkTmp('meta-ci-json-'), 'sub', 'times.json');
  const r = spawnSync(process.execPath, [CI, '--known', `${FX}/known.txt`, '--json', out, `${FX}/*.test.mjs`], { cwd: REPO, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ci-suite: 2 listed red\(s\), 0 new/);
  const j = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(j.census, false); assert.equal(j.platform, process.platform);
  assert.deepEqual(j.files.map(x => [x.file, x.phase, x.cases]), [['tests/fixtures/ci-suite/fx.test.mjs', 'parallel', 3]]);
  const [x] = j.files;
  assert.ok(x.wall_ms > 0 && x.cases_ms <= x.wall_ms && x.outside_ms === x.wall_ms - x.cases_ms, JSON.stringify(x));
  assert.ok(!('git_procs' in x) && !('node_procs' in x), 'no census without --census');
  for (const a of [['--census'], ['--json']]) {
    const bad = spawnSync(process.execPath, [CI, ...a], { cwd: REPO, encoding: 'utf8', windowsHide: true });
    assert.equal(bad.status, 2); assert.match(bad.stderr, /--census needs --json|--json needs a file/);
  }
});

test('censusEnv: the caller\'s NODE_OPTIONS kept, an outer census preload replaced by this one (a process counts in the innermost census)', () => {
  const e = censusEnv('--max-old-space-size=4096 --require="C:/t/a/census-preload.cjs"', 'C:/t/b/census-preload.cjs', 'C:/t/b/f.census');
  assert.equal(e.NODE_OPTIONS, '--max-old-space-size=4096 --require="C:/t/b/census-preload.cjs"');
  assert.equal(censusEnv(undefined, '/t/p.cjs', '/t/d').NODE_OPTIONS, '--require="/t/p.cjs"');
  assert.equal(e.GIT_TRACE2_EVENT, path.join('C:/t/b/f.census', 'trace2'));
});

test('ci-suite --census: git_procs (GIT_TRACE2_EVENT, a file per git process) and node_procs (a --require preload) per file', () => {
  // plain starts no process; spawns starts 3 git and 1 node more, the node one on a .txt entry as slop-fix.test.mjs's Done check does
  // (CI 45728652472: an --import preload sent it through the ESM loader, ERR_UNKNOWN_FILE_EXTENSION)
  const d = mkTmp('meta-ci-census-'), out = path.join(d, 'times.json'), fx = path.join(d, 'fx');
  fs.mkdirSync(fx);
  fs.writeFileSync(path.join(fx, 'chk.txt'), 'process.exit(0)\n');
  fs.writeFileSync(path.join(fx, 'plain.test.mjs'), "import test from 'node:test';\ntest('census plain', () => {});\n");
  fs.writeFileSync(path.join(fx, 'spawns.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { spawnSync } from 'node:child_process';\n" +
    "test('census spawns: git twice', () => { for (let i = 0; i < 2; i++) assert.equal(spawnSync('git', ['--version']).status, 0); });\n" +
    `test('census spawns: node once, on a .txt entry', () => { const r = spawnSync(process.execPath, [${JSON.stringify(path.join(fx, 'chk.txt'))}], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); });\n` +
    "test('census spawns: git from an engine module', async () => { const { probe } = await import('./engine/lib/probe.mjs'); assert.equal(probe(), 0); });\n" +
    "test('census spawns: a jobguard command line', () => { spawnSync('no-such-jobguard', ['run', '1000', '-', '\"git\" rev-parse HEAD']); });\n");
  fs.mkdirSync(path.join(fx, 'engine', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(fx, 'engine', 'lib', 'probe.mjs'), "import { spawnSync } from 'node:child_process';\nexport const probe = () => spawnSync('git', ['--version']).status;\n");
  // the inner suite runs without an outer harness's --import (`norn tests run` adds its read recorder, testcache.mjs withRecorder):
  // censusEnv keeps the caller's NODE_OPTIONS, and any --import sends `node chk.txt` through the ESM loader (the CI 45728652472 red)
  const env = suiteEnv(process.env), opts = String(env.NODE_OPTIONS ?? '').replace(/\s*--import[= ]\S+/g, '').trim();
  if (opts) env.NODE_OPTIONS = opts; else delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, [CI, '--json', out, '--census', `${fx.split('\\').join('/')}/*.test.mjs`], { cwd: REPO, encoding: 'utf8', windowsHide: true, env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const j = JSON.parse(fs.readFileSync(out, 'utf8')), [plain, spawns] = j.files;
  assert.equal(j.census, true);
  assert.deepEqual([plain.file, spawns.file].map(f => path.basename(f)), ['plain.test.mjs', 'spawns.test.mjs']);
  assert.equal(plain.git_procs, 0, JSON.stringify(plain));
  assert.ok(plain.node_procs >= 1, 'the file\'s own node --test process is counted');
  assert.equal(spawns.git_procs - plain.git_procs, 3, JSON.stringify(j.files));
  assert.equal(spawns.node_procs - plain.node_procs, 1, JSON.stringify(j.files));
  // census v2 (RM-26 S6B-0): the 4 children the test file starts itself count under `tests`, the one an engine module starts under
  // that module, and a jobguard command line (here a missing helper: the line is written before the start) counts once as jobguard
  assert.deepEqual(Object.keys(spawns.sites), ['lib/probe.mjs', 'tests'], JSON.stringify(spawns));
  assert.equal(spawns.sites['lib/probe.mjs'], 1, JSON.stringify(spawns));
  assert.equal(spawns.sites.tests - (plain.sites.tests ?? 0), 4, JSON.stringify(j.files));
  assert.deepEqual([plain.jobguard, spawns.jobguard], [0, 1], JSON.stringify(j.files));
});

// ---------- META-PR-FAST (RM-29): the fast PR job runs the test files a change touches ----------
test('pickTests: a changed test, a test named after a changed module, a fixture folder and a direct importer are picked; one level only', () => {
  const src = {
    'tests/mergeq.test.mjs': '', 'tests/mergeq-remote-main.test.mjs': '', 'tests/merger.test.mjs': '',
    'tests/a.test.mjs': "import { x } from '../engine/lib/x.mjs';\nimport y from \"../engine/lib/y.mjs\";",
    'tests/b.test.mjs': "const m = await import('../engine/lib/x.mjs');",
    'tests/c.test.mjs': "import { h } from './helpers/h.mjs'; // names engine/lib/x.mjs and runs.mjs in text only",
    'tests/d.test.mjs': "const FX = 'tests/fixtures/ci-suite';",
    'tests/e.test.mjs': '',
  };
  const read = f => src[f] ?? null, tests = Object.keys(src);
  assert.deepEqual(pickTests(['engine/lib/x.mjs'], tests, read), { run: ['tests/a.test.mjs', 'tests/b.test.mjs'], left: [] });
  assert.deepEqual(pickTests(['engine/lib/mergeq.mjs'], tests, read).run, ['tests/mergeq-remote-main.test.mjs', 'tests/mergeq.test.mjs'], 'stem: name or name-*');
  assert.deepEqual(pickTests(['tests/helpers/h.mjs'], tests, read).run, ['tests/c.test.mjs'], 'a changed helper picks its importers');
  assert.deepEqual(pickTests(['tests/fixtures/ci-suite/fx.test.mjs'], tests, read).run, ['tests/d.test.mjs']);
  assert.deepEqual(pickTests(['tests\\e.test.mjs', 'README.md', 'docs/x.md', 'engine/dash/index.html'], tests, read).run, ['tests/e.test.mjs']);
  assert.deepEqual(pickTests(['engine/lib/runs.mjs'], tests, read).run, [], 'a name in the text is no import');
  assert.deepEqual(importsOf('tests/sub/z.test.mjs', "import a from '../../engine/lib/a.mjs'; import './b.mjs'; import fs from 'node:fs';"),
    ['engine/lib/a.mjs', 'tests/sub/b.mjs']);
});

test('pickTests max: the close picks always run; importers run most-changed-imports first, the rest is left (named)', () => {
  const src = { 'tests/x.test.mjs': '', 'tests/i1.test.mjs': "import '../engine/lib/x.mjs';", 'tests/i2.test.mjs': "import '../engine/lib/x.mjs'; import '../engine/lib/y.mjs';",
    'tests/i3.test.mjs': "import '../engine/lib/y.mjs';" };
  const p = pickTests(['engine/lib/x.mjs', 'engine/lib/y.mjs'], Object.keys(src), f => src[f], 1);
  assert.deepEqual(p, { run: ['tests/i2.test.mjs', 'tests/x.test.mjs'], left: ['tests/i1.test.mjs', 'tests/i3.test.mjs'] });
  assert.deepEqual(pickTests(['engine/lib/x.mjs'], Object.keys(src), f => src[f], 0), { run: ['tests/x.test.mjs'], left: ['tests/i1.test.mjs', 'tests/i2.test.mjs'] });
});

test('pickTests: a test whose // reads: header matches a changed file is a close pick, never under the importers\' cap (task-NORN-TEST-READS)', () => {
  const src = { 'tests/ci.test.mjs': "// reads: .github/workflows/*.yml\nimport '../engine/lib/z.mjs';", 'tests/slop-pr.test.mjs': '// slop on a PR\n// reads: .github/workflows/pr.yml, engine/lib/slop/rules/README.md\n',
    'tests/i1.test.mjs': "import '../engine/lib/x.mjs';", 'tests/other.test.mjs': "import test from 'node:test';" };
  assert.deepEqual(pickTests(['.github/workflows/pr.yml', 'engine/lib/x.mjs'], Object.keys(src), f => src[f], 0), { run: ['tests/ci.test.mjs', 'tests/slop-pr.test.mjs'], left: ['tests/i1.test.mjs'] });
  assert.deepEqual(pickTests(['engine/lib/slop/rules/README.md'], Object.keys(src), f => src[f]).run, ['tests/slop-pr.test.mjs']);
});

test('ci-suite --changed BASE: runs only the picked files of BASE...HEAD; nothing picked -> exit 0 without a run; usage errors exit 2', () => {
  const t = mkTmp('meta-ci-changed-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8' });
  const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true }); fs.writeFileSync(path.join(t, f), s); };
  const ok = name => `import test from 'node:test';\ntest('${name}', () => {});\n`;
  w('engine/lib/x.mjs', 'export const x = 1;\n'); w('engine/lib/y.mjs', 'export const y = 1;\n'); w('known.txt', '');
  w('tests/a.test.mjs', `import { x } from '../engine/lib/x.mjs';\n${ok('a')}`); w('tests/y.test.mjs', ok('y')); w('tests/z.test.mjs', ok('z'));
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  const run = (...a) => spawnSync(process.execPath, [CI, '--known', 'known.txt', ...a], { cwd: t, encoding: 'utf8' });
  const none = run('--changed', 'main');
  assert.equal(none.status, 0, none.stdout + none.stderr); assert.match(none.stdout, /0 file\(s\) changed since main: 0 test file\(s\) picked/);
  assert.doesNotMatch(none.stdout, /phase/);
  g('switch', '-q', '-c', 'pr'); w('engine/lib/x.mjs', 'export const x = 2;\n'); w('engine/lib/y.mjs', 'export const y = 2;\n'); w('README.md', 'x\n');
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'pr');
  const r = run('--changed', 'main');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /3 file\(s\) changed since main \(1 added, removed or renamed\): 2 test file\(s\) picked/);
  assert.deepEqual([...r.stdout.matchAll(/ci-suite: start (\S+)/g)].map(m => m[1]).sort(), ['tests/a.test.mjs', 'tests/y.test.mjs']);
  const capped = run('--changed', 'main', '--max', '0');
  assert.deepEqual([...capped.stdout.matchAll(/ci-suite: start (\S+)/g)].map(m => m[1]), ['tests/y.test.mjs']);
  assert.match(capped.stdout, /1 more import a changed file, left to the full suite after the merge: tests\/a\.test\.mjs/);
  for (const [a, re] of [[['--max', '3'], /--max needs --changed/], [['--changed'], /--changed needs a base ref/], [['--changed', 'nope'], /git diff nope\.\.\.HEAD failed/]]) {
    const b = run(...a); assert.equal(b.status, 2, b.stdout + b.stderr); assert.match(b.stderr, re);
  }
});

// pr-ask S5 (DEC-a-713; PR #310 left 99 importers to the full suite and turned main red): the PR job's `--max all` runs every test file
// that imports a changed file; without --max the cap stays 20. Fixture: one module and 22 test files that import it.
const FXI = path.join(REPO, 'tests', 'fixtures', 'ci-suite-importers');
const IMPORTERS = fs.readdirSync(path.join(FXI, 'tests')).map(f => `tests/${f}`).sort();
test('pickTests over 22 importers of one changed module: a cap of 20 leaves 2 (named), no cap (Infinity) leaves none', () => {
  const read = f => fs.readFileSync(path.join(FXI, f), 'utf8');
  assert.equal(IMPORTERS.length, 22);
  const capped = pickTests(['engine/lib/hub.mjs'], IMPORTERS, read, 20);
  assert.deepEqual([capped.run.length, capped.left], [20, IMPORTERS.slice(20)]);
  assert.deepEqual(pickTests(['engine/lib/hub.mjs'], IMPORTERS, read, Infinity), { run: IMPORTERS, left: [] });
});

test('ci-suite --changed BASE --max all: every importer runs and no "left" line; no --max = 20 (the rest named); --max 5 works; --max x is refused', () => {
  const t = mkTmp('meta-ci-importers-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true });
  fs.cpSync(FXI, t, { recursive: true }); fs.writeFileSync(path.join(t, 'known.txt'), '');
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  g('switch', '-q', '-c', 'pr'); fs.appendFileSync(path.join(t, 'engine', 'lib', 'hub.mjs'), '// changed\n');
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'pr');
  const run = (...a) => spawnSync(process.execPath, [CI, '--known', 'known.txt', '--concurrency', '6', '--changed', 'main', ...a], { cwd: t, encoding: 'utf8', windowsHide: true });
  const started = r => [...r.stdout.matchAll(/ci-suite: start (\S+)/g)].map(m => m[1]).sort();
  const all = run('--max', 'all');
  assert.equal(all.status, 0, all.stdout + all.stderr);
  assert.match(all.stdout, /1 file\(s\) changed since main: 22 test file\(s\) picked \(whole import graph\)/);
  assert.deepEqual(started(all), IMPORTERS);
  assert.doesNotMatch(all.stdout, /left to the full suite/);
  const def = run();
  assert.equal(def.status, 0, def.stdout + def.stderr);
  assert.deepEqual(started(def), IMPORTERS.slice(0, 20)); assert.doesNotMatch(def.stdout, /whole import graph/);
  assert.match(def.stdout, /2 more import a changed file, left to the full suite after the merge: tests\/i21\.test\.mjs tests\/i22\.test\.mjs/);
  const five = run('--max', '5');
  assert.equal(five.status, 0, five.stdout + five.stderr);
  assert.deepEqual(started(five), IMPORTERS.slice(0, 5));
  for (const v of ['x', 'All', '-1']) { const b = run('--max', v); assert.equal(b.status, 2, b.stdout + b.stderr); assert.match(b.stderr, /--max needs a number of files >= 0 or all/); }
});

// W9A (PLAN-W9 3.2): a module that loads its parts from a folder names no part in an import line; it says what it loads in its header,
// `// loads: lib/parts/*.mjs`, and the files that glob matches are imports of that module, for the worker's pick and the PR job's graph.
const FXL = path.join(REPO, 'tests', 'fixtures', 'ci-suite-loads');
const tree = (root, rel = '') => fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap(e => e.isDirectory() ? tree(root, `${rel}${e.name}/`) : [`${rel}${e.name}`]);
test('// loads: a change of a folder-loaded module picks the test that imports its loader, at one level and through the graph; a change of what it imports, through the graph', () => {
  const read = f => { try { return fs.readFileSync(path.join(FXL, f), 'utf8'); } catch { return null; /* gone (lib/parts/gone.mjs): pickTests reads it as a module with no imports */ } }, files = () => tree(FXL), tests = ['tests/other.test.mjs', 'tests/uses.test.mjs'];
  assert.deepEqual(importsOf('lib/loader.mjs', read('lib/loader.mjs'), files).sort(), ['lib/parts/_draft.mjs', 'lib/parts/a.mjs', 'lib/parts/b.mjs']);
  assert.deepEqual(importsOf('lib/loader.mjs', read('lib/loader.mjs')), [], 'no listing given: nothing to match');
  for (const opt of [{}, { graph: true }]) assert.deepEqual(pickTests(['lib/parts/a.mjs'], tests, read, 20, null, { ...opt, files }), { run: ['tests/uses.test.mjs'], left: [] }, JSON.stringify(opt));
  assert.deepEqual(pickTests(['lib/parts/a.mjs'], tests, read).run, ['tests/uses.test.mjs'], 'one level: the changed files are listing enough');
  assert.deepEqual(pickTests(['lib/parts/gone.mjs'], tests, read, 20, null, { graph: true, files }).run, ['tests/uses.test.mjs'], 'a deleted part (in the diff, not listed) still picks');
  assert.deepEqual(pickTests(['lib/dep.mjs'], tests, read, 20, null, { graph: true, files }).run, ['tests/uses.test.mjs'], 'graph: the test -> loader -> a.mjs -> dep.mjs');
  assert.deepEqual(pickTests(['lib/dep.mjs'], tests, read, 20, null, { files }).run, [], 'one level stops at the loaded module');
  assert.deepEqual(pickTests(['lib/elsewhere.mjs'], tests, read, 20, null, { graph: true, files }).run, [], 'a file the glob does not match picks nothing');
});

test('ci-suite --changed BASE --max all: a change of a file only a folder-loaded module imports picks the loader\'s test (the PR job)', () => {
  const t = mkTmp('meta-ci-loads-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true });
  fs.cpSync(FXL, t, { recursive: true }); fs.writeFileSync(path.join(t, 'known.txt'), '');
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  g('switch', '-q', '-c', 'pr'); fs.appendFileSync(path.join(t, 'lib', 'dep.mjs'), '// changed\n');
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'pr');
  const r = spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--max', 'all', '--plan'], { cwd: t, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 file\(s\) changed since main: 1 test file\(s\) picked \(whole import graph\)/);
  assert.match(r.stdout, /^files=1$/m);
});

// pick-lists S1 (RM-b-73): the PR pick reads `git diff --name-status` of the same range, so a `// lists:` test runs when the change adds,
// removes or renames a file in the folder it lists (both sides of a rename), and not for an edit
test('ci-suite --changed BASE --max all: a // lists: test is picked for an added, a removed and a renamed file, not for an edited one', () => {
  const t = mkTmp('meta-ci-lists-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true });
  const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(t, f)), { recursive: true }); fs.writeFileSync(path.join(t, f), s); };
  w('engine/lib/a.mjs', 'export const a = 1;\n'); w('engine/lib/b.mjs', 'export const b = 1;\n'); w('known.txt', '');
  w('tests/rows.test.mjs', "// every module in one row\n// lists: engine/lib/*.mjs\nimport test from 'node:test';\ntest('rows', () => {});\n");
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  const plan = (name, change) => { g('switch', '-q', '-C', name, 'main'); change(); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', name);
    const r = spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--max', 'all', '--plan'], { cwd: t, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
  assert.match(plan('edit', () => w('engine/lib/a.mjs', 'export const a = 2;\n')), /1 file\(s\) changed since main: 0 test file\(s\) picked/);
  assert.match(plan('add', () => w('engine/lib/c.mjs', 'export const c = 1;\n')), /1 file\(s\) changed since main \(1 added, removed or renamed\): 1 test file\(s\) picked/);
  assert.match(plan('remove', () => fs.rmSync(path.join(t, 'engine/lib/b.mjs'))), /1 file\(s\) changed since main \(1 added, removed or renamed\): 1 test file\(s\) picked/);
  assert.match(plan('rename', () => { fs.mkdirSync(path.join(t, 'docs')); fs.renameSync(path.join(t, 'engine/lib/b.mjs'), path.join(t, 'docs/b.mjs')); }), /1 file\(s\) changed since main \(2 added, removed or renamed\): 1 test file\(s\) picked/);
});
