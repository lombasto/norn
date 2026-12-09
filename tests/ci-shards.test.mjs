// ci-shards S1: the CI suite in time-balanced shards (lib/ciShards.mjs planShards) and the join that fails when a shard or a picked file
// is missing or a file ran twice (joinShards); ci-suite --shard K/N, --join GLOB --shards N and --plan end to end on the ci-suite fixtures.
// reads: tests/ci-times/*.json, .github/workflows/ci.yml, .github/workflows/pr.yml
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseShard, planShards, timesOf, joinShards, prShards, PR_SHARD_FILES, WINDOWS_TESTS, windowsTests, winShards, WIN_SHARD_FILES, NODE26_TESTS, node26Tests } from '../engine/lib/ciShards.mjs';
import { parseKnown } from '../engine/lib/cisuite.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = path.join(REPO, 'engine', 'bin', 'ci-suite.mjs');
const FX = 'tests/fixtures/ci-suite/fx.test.mjs', OK = 'tests/fixtures/ci-suite-hang/ok.test.mjs';
const ci = (...a) => spawnSync(process.execPath, [CI, '--known', 'tests/fixtures/ci-suite/known.txt', ...a], { cwd: REPO, encoding: 'utf8', windowsHide: true });

test('parseShard: K/N with 1 <= K <= N; anything else null', () => {
  assert.deepEqual(parseShard('2/4'), { k: 2, n: 4 });
  for (const s of ['0/4', '5/4', '1/0', '1', 'a/b', '', null, '1/2/3']) assert.equal(parseShard(s), null, String(s));
});

test('planShards: longest first onto the least-loaded shard; every file in exactly one shard', () => {
  const t = { a: 10, b: 9, c: 8, d: 7, e: 6, f: 5, g: 4 }, p = planShards(Object.keys(t), t, 3);
  assert.deepEqual(p.shards.map(s => [s.files, s.ms]), [[['a', 'f', 'g'], 19], [['b', 'e'], 15], [['c', 'd'], 15]]);
  assert.deepEqual(p.shards.flatMap(s => s.files).sort(), Object.keys(t));
  // the real tables balance within a few percent at the counts ci.yml runs
  for (const [os, n] of [['win32', 4], ['linux', 2]]) {
    const tt = timesOf(JSON.parse(fs.readFileSync(path.join(REPO, 'tests', 'ci-times', `${os}.json`), 'utf8'))), ms = planShards(Object.keys(tt), tt, n).shards.map(s => s.ms);
    assert.ok(Math.max(...ms) / Math.min(...ms) < 1.05, `${os}: ${ms}`);
  }
});

test('planShards: deterministic - the same plan whatever the file order; equal weights split by name', () => {
  const files = Array.from({ length: 40 }, (_, i) => `tests/f${String(i).padStart(2, '0')}.test.mjs`), t = Object.fromEntries(files.map((f, i) => [f, (i * 37) % 11]));
  const a = planShards(files, t, 4), b = planShards([...files].reverse(), t, 4);
  assert.deepEqual(a, b);
  assert.deepEqual(planShards(['b', 'a', 'd', 'c'], {}, 2).shards.map(s => s.files), [['a', 'c'], ['b', 'd']]);
});

test('planShards: a file with no time weighs the mean of the timed ones; no times at all splits by count', () => {
  const p = planShards(['a', 'b', 'new'], { a: 100, b: 300 }, 2);
  assert.equal(p.mean, 200);
  assert.deepEqual(p.shards.map(s => [s.files, s.ms]), [[['b'], 300], [['a', 'new'], 300]]);
  assert.deepEqual(planShards(['x', 'y', 'z'], {}, 3).shards.map(s => s.files.length), [1, 1, 1]);
});

test('planShards: N larger than the files - the extra shards are empty, none gets a file twice', () => {
  const p = planShards(['a', 'b'], { a: 1, b: 2 }, 5);
  assert.deepEqual(p.shards.map(s => s.files), [['b'], ['a'], [], [], []]);
});

test('prShards: a pull request pick over PR_SHARD_FILES runs in 3 shards; a small one in one job', () => {
  assert.equal(prShards(0), 1); assert.equal(prShards(PR_SHARD_FILES), 1); assert.equal(prShards(PR_SHARD_FILES + 1), 3); assert.equal(prShards(380), 3);
});

test('windowsTests / winShards: the listed share of a pick, in its order; none -> no Windows job, over WIN_SHARD_FILES -> 2', () => {
  const pick = ['tests/a.test.mjs', 'tests/feed-sse.test.mjs', 'tests/b.test.mjs', 'tests/dash-write-async.test.mjs'];
  assert.deepEqual(windowsTests(pick), ['tests/feed-sse.test.mjs', 'tests/dash-write-async.test.mjs']);
  assert.deepEqual(windowsTests(['tests/a.test.mjs']), []);
  assert.equal(winShards(0), 0); assert.equal(winShards(1), 1); assert.equal(winShards(WIN_SHARD_FILES), 1); assert.equal(winShards(WIN_SHARD_FILES + 1), 2);
});

// win-pick S1: #778 fixed a Windows-only red in post-exit-lost.test.mjs, a file not on the list, and its Windows jobs ran 44 files without it
test('windowsTests(pick, changed): a picked file the PR changed is in the Windows share beside the listed ones, in the pick\'s order; a changed path not in the pick adds nothing; no changed set: the list alone', () => {
  const pick = ['tests/a.test.mjs', 'tests/feed-sse.test.mjs', 'tests/b.test.mjs'];
  assert.deepEqual(windowsTests(pick, ['tests/b.test.mjs']), ['tests/feed-sse.test.mjs', 'tests/b.test.mjs']);
  assert.deepEqual(windowsTests(pick, ['tests/b.test.mjs', 'tests/a.test.mjs']), pick);
  assert.deepEqual(windowsTests(pick, ['engine/lib/x.mjs', 'tests/gone.test.mjs']), ['tests/feed-sse.test.mjs']);
  assert.deepEqual(windowsTests(pick), ['tests/feed-sse.test.mjs']);
  for (const f of ['post-exit-lost', 'records-speed', 'merge-first']) assert.ok(WINDOWS_TESTS.has(`tests/${f}.test.mjs`), f);
});

// pr-windows S2: #545 fixed a Windows-only EPERM in cdp.test.mjs's teardown, but its PR picked no Windows job (cdp was not in the set)
test('ci-suite --plan: a PR touching only tests/cdp.test.mjs picks a Windows job, as does one touching another file that removes a browser profile', () => {
  for (const f of ['tests/shot.test.mjs', 'tests/instructions.test.mjs', 'tests/pair-page.test.mjs']) assert.deepEqual(windowsTests(['tests/a.test.mjs', f]), [f]);
  const t = mkTmp('meta-ci-plan-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true }), body = "import test from 'node:test';\ntest('a', () => {});\n";
  fs.mkdirSync(path.join(t, 'tests')); fs.writeFileSync(path.join(t, 'known.txt'), '');
  for (const n of ['a', 'cdp']) fs.writeFileSync(path.join(t, 'tests', `${n}.test.mjs`), body);
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  g('switch', '-q', '-c', 'pr'); fs.appendFileSync(path.join(t, 'tests', 'cdp.test.mjs'), '// x\n'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-am', 'pr');
  const r = spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--max', 'all', '--plan'], { cwd: t, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /^files=1\nshards=1\nmatrix=\[1\]\nwfiles=1\nwshards=1\nwmatrix=\[1\]$/m);
  assert.match(r.stdout, /1 Windows file\(s\) picked \(1 on the list, 0 changed here\): tests\/cdp\.test\.mjs/);
});

test('WINDOWS_TESTS: every entry is a test file that exists (a rename or delete must update the list)', () => {
  for (const f of WINDOWS_TESTS) assert.ok(/^tests\/[\w-]+\.test\.mjs$/.test(f) && fs.existsSync(path.join(REPO, f)), f);
});

// ci-node26 S2 (DEC-b-534 item 3): 687a692e passed every PR and main check on Node 24 and turned the nightly's Node 26 job red, its rows
// skipped below 26. A pick holding a file whose rows run only on Node 26 starts the PR's node26 leg, and --node26 runs those files alone.
test('NODE26_TESTS: every entry is a test file that exists; node26Tests keeps the pick\'s Node-26-only files in its order', () => {
  for (const f of NODE26_TESTS) assert.ok(/^tests\/[\w-]+\.test\.mjs$/.test(f) && fs.existsSync(path.join(REPO, f)), f);
  assert.ok(NODE26_TESTS.has('tests/codetime.test.mjs'), 'codetime: its TIMED rows skip below Node 26');
  assert.deepEqual(node26Tests(['tests/a.test.mjs', 'tests/codetime.test.mjs', 'tests/b.test.mjs']), ['tests/codetime.test.mjs']);
  assert.deepEqual(node26Tests(['tests/a.test.mjs']), []);
});

test('ci-suite --plan: a pick holding tests/codetime.test.mjs prints nfiles=1 nshards=1 nmatrix=[1], one without it nfiles=0 nshards=0 nmatrix=[]; --node26 runs only the Node-26 files', () => {
  const t = mkTmp('meta-ci-plan-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true }), body = "import test from 'node:test';\ntest('a', () => {});\n";
  const commit = m => { g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', m); };
  const run = (...a) => spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--max', 'all', ...a], { cwd: t, encoding: 'utf8', windowsHide: true });
  fs.mkdirSync(path.join(t, 'tests')); fs.writeFileSync(path.join(t, 'known.txt'), '');
  for (const n of ['a', 'codetime']) fs.writeFileSync(path.join(t, 'tests', `${n}.test.mjs`), body);
  g('init', '-q', '-b', 'main'); commit('base');
  g('switch', '-q', '-c', 'pr'); fs.appendFileSync(path.join(t, 'tests', 'a.test.mjs'), '// x\n'); commit('a');
  const r = run('--plan');
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /^files=1\nshards=1\nmatrix=\[1\]\nwfiles=1\nwshards=1\nwmatrix=\[1\]\nnfiles=0\nnshards=0\nnmatrix=\[\]$/m);
  fs.appendFileSync(path.join(t, 'tests', 'codetime.test.mjs'), '// x\n'); commit('codetime');
  const n = run('--plan');
  assert.equal(n.status, 0, n.stdout + n.stderr); assert.match(n.stdout, /^files=2\nshards=1\nmatrix=\[1\]\nwfiles=2\nwshards=1\nwmatrix=\[1\]\nnfiles=1\nnshards=1\nnmatrix=\[1\]$/m);
  assert.match(n.stdout, /1 Node-26-only file\(s\) picked: tests\/codetime\.test\.mjs/);
  const rj = path.join(t, 'n.json'), ns = run('--node26', '--shard', '1/1', '--json', rj);
  assert.equal(ns.status, 0, ns.stdout + ns.stderr);
  assert.deepEqual([...ns.stdout.matchAll(/ci-suite: start (\S+)/g)].map(m => m[1]), ['tests/codetime.test.mjs']);
  assert.deepEqual(JSON.parse(fs.readFileSync(rj, 'utf8')).picked, ['tests/codetime.test.mjs']);
  const both = run('--plan', '--node26'); assert.equal(both.status, 2); assert.match(both.stderr, /--plan prints the Node 26 share itself/);
});

const rep = (k, n, files, picked, x = {}) => ({ shard: { k, n }, picked, files: files.map(file => ({ file, wall_ms: 1 })), exit: 0, wall_ms: k * 1000, fails: [], leaks: [], hangs: [], quiet: [], ...x });
const P = ['tests/a.test.mjs', 'tests/b.test.mjs', 'tests/c.test.mjs'];
test('joinShards: every shard present and every picked file run once -> ok, the slowest shard named', () => {
  const j = joinShards([rep(2, 2, [P[2]], P), rep(1, 2, [P[0], P[1]], P)], 2, []);
  assert.equal(j.ok, true, j.errors.join('\n')); assert.deepEqual(j.errors, []);
  assert.deepEqual(j.slowest, { k: 2, wall_ms: 2000, files: 1 });
});

test('joinShards: a picked file in no shard, one in two shards, a missing shard, a second report of one shard, another N -> fail, each named', () => {
  const gap = joinShards([rep(1, 2, [P[0]], P), rep(2, 2, [P[2]], P)], 2, []);
  assert.equal(gap.ok, false); assert.deepEqual(gap.errors, ['tests/b.test.mjs ran in no shard']);
  const dup = joinShards([rep(1, 2, [P[0], P[1]], P), rep(2, 2, [P[1], P[2]], P)], 2, []);
  assert.deepEqual(dup.errors, ['tests/b.test.mjs ran in shards 1, 2']);
  const miss = joinShards([rep(1, 3, P, P), rep(3, 3, [], P)], 3, []);
  assert.equal(miss.ok, false); assert.match(miss.errors.join('\n'), /^shard 2\/3 missing/);
  assert.equal(joinShards([], 2, []).errors.length, 2);
  assert.match(joinShards([rep(1, 1, P, P), rep(1, 1, P, P)], 1, []).errors.join('\n'), /shard 1\/1 reported twice/);
  assert.match(joinShards([rep(1, 1, P, P), rep(1, 2, [], P)], 1, []).errors.join('\n'), /a report of shard 1\/2, not of 1 shards/);
  assert.match(joinShards([rep(1, 2, [P[0]], P), rep(2, 2, [P[1]], P.slice(0, 2))], 2, []).errors.join('\n'), /shard 2\/2 picked another file list/);
  assert.match(joinShards([rep(1, 1, [...P, 'tests/x.test.mjs'], P)], 1, []).errors.join('\n'), /tests\/x\.test\.mjs ran in shard 1 but was not picked/);
});

test('joinShards: the reds of every shard judged in one place - listed ones pass, a new red, a leak, a hang, a red exit fail', () => {
  const known = parseKnown('tests/a.test.mjs :: KNOWN\ntests/c.test.mjs :: gone');
  const ok = joinShards([rep(1, 2, [P[0], P[1]], P, { fails: [{ file: P[0], name: 'KNOWN x' }] }), rep(2, 2, [P[2]], P)], 2, known);
  assert.equal(ok.ok, true); assert.deepEqual(ok.listed, [{ file: P[0], name: 'KNOWN x', shard: 1 }]);
  assert.deepEqual(ok.fixed, [{ file: P[2], name: 'gone' }]);
  const bad = joinShards([rep(1, 2, [P[0], P[1]], P, { exit: 1, fails: [{ file: P[1], name: 'new' }], leaks: [{ file: P[0], name: 'left 1' }] }),
    rep(2, 2, [P[2]], P, { exit: 1, hangs: [{ file: P[2], name: 'no exit' }], quiet: ['tests/c.test.mjs (parallel phase)'] })], 2, known);
  assert.equal(bad.ok, false);
  assert.deepEqual([bad.fresh, bad.leaks, bad.hangs].map(x => x.map(f => `${f.shard}:${f.file}`)), [['1:tests/b.test.mjs'], ['1:tests/a.test.mjs'], ['2:tests/c.test.mjs']]);
  assert.deepEqual(bad.errors, ['shard 1/2 exited 1', 'shard 2/2 exited 1', 'tests/c.test.mjs (parallel phase) (shard 2/2) exited non-zero with no red reported']);
});

// browser-failfast S2: a shard whose browser warm-up failed twice started no browser file (its report's nobrowser): one cause, one line
const NB = { exe: '/usr/bin/microsoft-edge', files: [P[1], P[2]] };
test('ci-suite --join: a shard whose report carries nobrowser joins as ONE BROWSER RED line for that shard; its files are not "ran in no shard"; exit 1', () => {
  const j = joinShards([rep(1, 2, [P[0]], P, { exit: 1, nobrowser: NB }), rep(2, 2, [], P)], 2, []);
  assert.equal(j.ok, false); assert.deepEqual(j.errors, []); assert.deepEqual(j.browser, [{ shard: 1, ...NB }]);
  const d = mkTmp('meta-ci-join-nobrowser-');
  fs.writeFileSync(path.join(d, 'shard-1.json'), JSON.stringify(rep(1, 2, [P[0]], P, { exit: 1, nobrowser: NB })));
  fs.writeFileSync(path.join(d, 'shard-2.json'), JSON.stringify(rep(2, 2, [], P)));
  const r = ci('--join', `${d.split('\\').join('/')}/shard-*.json`, '--shards', '2');
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.deepEqual(r.stdout.match(/^BROWSER RED: .*$/gm), ['BROWSER RED: no browser on this runner: /usr/bin/microsoft-edge did not open its DevTools port in two starts (30 s each); 2 browser test file(s) not started (shard 1)']);
  assert.doesNotMatch(r.stdout, /ran in no shard|JOIN RED/, r.stdout);
});

test('joinShards: a file in a shard\'s nobrowser that another shard ran is still an error', () => {
  const j = joinShards([rep(1, 2, [P[0]], P, { exit: 1, nobrowser: NB }), rep(2, 2, [P[2]], P)], 2, []);
  assert.equal(j.ok, false); assert.deepEqual(j.errors, ['tests/c.test.mjs ran in shard 2 but shard 1 lists it as not started (no browser)']);
});

test('ci-suite --shard K/N and --join GLOB --shards N: two shards run the two files once between them; the join passes, its --json merges the rows; a third shard expected -> missing', () => {
  const t = mkTmp('meta-ci-shards-'), times = path.join(t, 'times.json'), dir = path.join(t, 'reports'), reports = path.join(dir, '*', 'ci-times.json');
  fs.writeFileSync(times, JSON.stringify({ files: [{ file: FX, wall_ms: 900 }, { file: OK, wall_ms: 100 }] }));
  const out = [1, 2].map(k => ci('--shard', `${k}/2`, '--times', times, '--json', path.join(dir, `s${k}`, 'ci-times.json'), FX, OK));
  for (const r of out) assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(out[0].stdout, /ci-suite: shard 1 of 2: 1 of 2 files, ~0 s expected/);
  assert.deepEqual(out.map(r => [...r.stdout.matchAll(/ci-suite: start (\S+)/g)].map(m => m[1])), [[FX], [OK]]);
  assert.doesNotMatch(out[0].stdout, /listed red now passes/, 'a shard leaves the fixed reds to the join');
  const merged = path.join(t, 'ci-times.json'), j = ci('--join', reports, '--shards', '2', '--json', merged);
  assert.equal(j.status, 0, j.stdout + j.stderr);
  assert.match(j.stdout, /ci-suite join: 2 report\(s\) for 2 shard\(s\), 2 file\(s\) picked/);
  assert.match(j.stdout, /slowest shard: [12]\/2/);
  assert.match(j.stdout, /listed red: tests\/fixtures\/ci-suite\/fx\.test\.mjs :: KNOWN: fx listed red \(shard 1\)/);
  assert.match(j.stdout, /listed red now passes \(remove it\): tests\/fixtures\/ci-suite\/gone\.test\.mjs :: never fails/);
  assert.deepEqual(JSON.parse(fs.readFileSync(merged, 'utf8')).files.map(r => r.file), [FX, OK].sort());
  const three = ci('--join', reports, '--shards', '3');
  assert.equal(three.status, 1); assert.match(three.stdout, /JOIN RED: a report of shard 1\/2, not of 3 shards/); assert.match(three.stdout, /JOIN RED: shard 3\/3 missing/);
  // N larger than the files: the empty shard runs nothing and still reports, so the join sees it
  const empty = ci('--shard', '3/3', '--times', times, '--json', path.join(t, 'e', 'r.json'), FX, OK);
  assert.equal(empty.status, 0, empty.stdout + empty.stderr); assert.match(empty.stdout, /shard 3 of 3: 0 of 2 files/); assert.doesNotMatch(empty.stdout, /phase/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(t, 'e', 'r.json'), 'utf8')).picked, [FX, OK].sort());
  for (const [a, re] of [[['--shard', '3/2'], /--shard needs K\/N/], [['--join', reports], /--join GLOB and --shards N go together/], [['--plan'], /--plan needs --changed/],
    [['--join', reports, '--shards', '0'], /--join needs a glob of the shard reports and --shards a number >= 1/]]) {
    const b = ci(...a); assert.equal(b.status, 2, b.stdout + b.stderr); assert.match(b.stderr, re);
  }
});

test('ci-suite --changed BASE --plan: prints files=, shards=, matrix= for GITHUB_OUTPUT and runs nothing', () => {
  const t = mkTmp('meta-ci-plan-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true });
  fs.mkdirSync(path.join(t, 'tests')); fs.writeFileSync(path.join(t, 'known.txt'), '');
  fs.writeFileSync(path.join(t, 'tests', 'a.test.mjs'), "import test from 'node:test';\ntest('a', () => {});\n");
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base');
  const run = () => spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--max', 'all', '--plan'], { cwd: t, encoding: 'utf8', windowsHide: true });
  assert.match(run().stdout, /^files=0\nshards=1\nmatrix=\[1\]$/m);
  g('switch', '-q', '-c', 'pr'); fs.appendFileSync(path.join(t, 'tests', 'a.test.mjs'), '// x\n'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-am', 'pr');
  const r = run();
  // win-pick S1: a PR that edits only tests/a.test.mjs runs it on Windows too, though it is not on the list
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /^files=1\nshards=1\nmatrix=\[1\]\nwfiles=1\nwshards=1\nwmatrix=\[1\]$/m); assert.doesNotMatch(r.stdout, /phase/);
  // pr-windows S1 / win-pick S1: a listed file in the pick joins the changed one in one windows shard, and --windows runs those two alone
  fs.writeFileSync(path.join(t, 'tests', 'feed-sse.test.mjs'), "import test from 'node:test';\ntest('w', () => {});\n");
  g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'w');
  const w = run();
  assert.equal(w.status, 0, w.stdout + w.stderr); assert.match(w.stdout, /^files=2\nshards=1\nmatrix=\[1\]\nwfiles=2\nwshards=1\nwmatrix=\[1\]$/m);
  assert.match(w.stdout, /2 Windows file\(s\) picked \(1 on the list, 1 changed here\): /);
  const rj = path.join(t, 'w.json'), ws = spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--max', 'all', '--windows', '--shard', '1/1', '--json', rj], { cwd: t, encoding: 'utf8', windowsHide: true });
  assert.equal(ws.status, 0, ws.stdout + ws.stderr); assert.match(ws.stdout, /2 Windows test file\(s\) of the pick \(1 on the list, 1 changed here\)/);
  assert.deepEqual([...ws.stdout.matchAll(/ci-suite: start (\S+)/g)].map(m => m[1]).sort(), ['tests/a.test.mjs', 'tests/feed-sse.test.mjs'], 'runs the changed test file though it is not on the list');
  assert.deepEqual(JSON.parse(fs.readFileSync(rj, 'utf8')).picked.sort(), ['tests/a.test.mjs', 'tests/feed-sse.test.mjs']);
  const both = spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--plan', '--windows'], { cwd: t, encoding: 'utf8', windowsHide: true });
  assert.equal(both.status, 2); assert.match(both.stderr, /--plan prints the Windows share itself/);
});

test('ci-suite --plan: a PR that edits only an engine file picks its importer tests/a.test.mjs for ubuntu, not for Windows (wfiles=0)', () => {
  const t = mkTmp('meta-ci-plan-'), g = (...a) => spawnSync('git', ['-C', t, ...a], { encoding: 'utf8', windowsHide: true });
  const commit = m => { g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', m); };
  for (const d of ['tests', 'engine']) fs.mkdirSync(path.join(t, d)); fs.writeFileSync(path.join(t, 'known.txt'), '');
  fs.writeFileSync(path.join(t, 'engine', 'm.mjs'), 'export const m = 1;\n');
  fs.writeFileSync(path.join(t, 'tests', 'a.test.mjs'), "import test from 'node:test';\nimport { m } from '../engine/m.mjs';\ntest('a', () => {});\n");
  g('init', '-q', '-b', 'main'); commit('base');
  g('switch', '-q', '-c', 'pr'); fs.appendFileSync(path.join(t, 'engine', 'm.mjs'), '// x\n'); commit('m');
  const r = spawnSync(process.execPath, [CI, '--known', 'known.txt', '--changed', 'main', '--max', 'all', '--plan'], { cwd: t, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /^files=1\nshards=1\nmatrix=\[1\]\nwfiles=0\nwshards=0\nwmatrix=\[\]$/m); assert.doesNotMatch(r.stdout, /Windows file/);
});

test('ci.yml / pr.yml: the shard counts the join expects are the matrix sizes; the join is the job that gates', () => {
  const wf = fs.readFileSync(path.join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8'), pr = fs.readFileSync(path.join(REPO, '.github', 'workflows', 'pr.yml'), 'utf8');
  for (const [os, n] of [['windows-latest', 4], ['ubuntu-latest', 2]]) {
    const ks = [...wf.matchAll(new RegExp(`- \\{ os: ${os}, shard: (\\d+), of: (\\d+) \\}`, 'g'))];
    assert.deepEqual(ks.map(m => [Number(m[1]), Number(m[2])]), Array.from({ length: n }, (_, i) => [i + 1, n]), os);
    assert.ok(wf.includes(`--join "$RUNNER_TEMP/shards/shard-${os}-*/shard.json" --shards ${n} `), `${os}: the join expects ${n} shards`);
  }
  assert.ok(pr.includes('--shard "${{ matrix.shard }}/${{ needs.plan.outputs.shards }}"') && pr.includes('shard: ${{ fromJSON(needs.plan.outputs.matrix) }}'));
  assert.ok(pr.includes('--join "$RUNNER_TEMP/shards/shard-*/shard.json" --shards "${{ needs.plan.outputs.shards }}"'));
  // pr-windows S1: the windows job runs only with a Windows share (listed or changed files), shards by wshards, and `tests` waits for it and joins its reports
  assert.ok(pr.includes("if: needs.plan.outputs.wshards != '0'") && pr.includes('shard: ${{ fromJSON(needs.plan.outputs.wmatrix) }}') && pr.includes('runs-on: windows-latest'));
  assert.ok(pr.includes('--windows --shard "${{ matrix.shard }}/${{ needs.plan.outputs.wshards }}"') && pr.includes('name: windows-${{ matrix.shard }}'));
  assert.ok(pr.includes('--join "$RUNNER_TEMP/shards/windows-*/shard.json" --shards "${{ needs.plan.outputs.wshards }}"'));
  assert.ok(pr.includes("grep -E '^[wn]?(files|shards|matrix)='"));
  // ci-node26 S2: the node26 job runs only with a Node-26-only pick, on Node 26, shards by nshards, and `tests` waits for it and joins its reports
  const lf = pr.split('\r\n').join('\n'), nj = lf.slice(lf.indexOf('\n  node26:\n'), lf.indexOf('\n  tests:\n'));
  assert.ok(nj.includes("if: needs.plan.outputs.nshards != '0'") && nj.includes('shard: ${{ fromJSON(needs.plan.outputs.nmatrix) }}') && nj.includes('runs-on: ubuntu-latest') && nj.includes('node-version: 26'));
  assert.ok(nj.includes('--node26 --shard "${{ matrix.shard }}/${{ needs.plan.outputs.nshards }}"') && nj.includes('name: node26-${{ matrix.shard }}'));
  assert.ok(pr.includes('needs: [plan, shard, windows, node26]') && pr.includes('--join "$RUNNER_TEMP/shards/node26-*/shard.json" --shards "${{ needs.plan.outputs.nshards }}"'));
});
