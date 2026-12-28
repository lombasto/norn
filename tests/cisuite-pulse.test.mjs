// CI 47077236880: the Windows suite job lost its runner after 53 min in the suite step and GitHub kept no log, so nothing named what ran.
// The pulse: every --pulse S seconds ci-suite prints one line - the files running and for how long, how many are done, the machine's free
// memory and the processes still under the suite - so a lost runner's live log names the file, the memory or the process pile it died on.
// reads: engine/bin/ci-suite.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pulseLine, pulseAlarm, suiteEnv, machineProcs, deathProcs, deathFlight, endSurvivors } from '../engine/lib/cisuite.mjs';
import './helpers/tmp.mjs';   // the test owner: the ci-suite this file starts takes no machine gate lock and no calling run's identity

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = path.join(REPO, 'engine', 'bin', 'ci-suite.mjs');
const GB = 2 ** 30;
// the --pulse row's warnings (CI-49064143137): one names the hang file as running, whatever else its tick joined to it (a late pulse),
// and no two in a row say the same trouble (the text before ` - ci-suite: pulse`, digits out): ci-suite warns when the key changes
const pulseWarnsOk = out => { const w = out.split(/\r?\n/).filter(l => l.startsWith('::warning title=ci-suite pulse::')), why = w.map(l => l.split(' - ci-suite: pulse')[0].replace(/\d/g, ''));
  return w.some(l => /^::warning title=ci-suite pulse::tests\/fixtures\/ci-suite-hang\/hang\.test\.mjs running \d+\.\d min[;\s]/.test(l)) && why.every((t, i) => !i || t !== why[i - 1]); };

test('pulseLine: elapsed, the running files longest first with their minutes, done of all, free of total memory, the processes under the suite', () => {
  const now = 1_000_000_000;
  assert.equal(pulseLine({ t0: now - 754_000, now, running: [['tests/a.test.mjs', now - 30_000], ['tests/b.test.mjs', now - 400_000]], done: 7, total: 9,
    freeMem: 1.5 * GB, totalMem: 16 * GB, procs: 12 }),
    'ci-suite: pulse 12.6 min: 2 running (tests/b.test.mjs 6.7 min, tests/a.test.mjs 0.5 min), 7 of 9 done, memory free 1.5 of 16.0 GB, 12 process(es) under the suite');
  assert.equal(pulseLine({ t0: now, now, running: [], done: 0, total: 3, freeMem: GB, totalMem: 2 * GB, procs: null }),
    'ci-suite: pulse 0.0 min: 0 running, 0 of 3 done, memory free 1.0 of 2.0 GB, processes not listed');
});

// CI-48960970015: a second shard could start no process (0xC0000142) and the pulse kept only the count under the suite, so nothing told
// a leak (one image by the hundred outside the suite's temp dir: conhost.exe, msedge.exe) from a runner fault. The pulse names the
// machine-wide count and its top images from the listing it already takes.
test('machineProcs + pulseLine: a pulse with a listing names the machine-wide count and its top 5 images; no listing names none', () => {
  const now = 1_000_000_000, ps = [...Array(7)].map(() => ({ name: 'conhost.exe' })).concat([...Array(4)].map(() => ({ name: 'msedge.exe' })),
    [...Array(3)].map(() => ({ name: 'node.exe' })), [{ name: 'a.exe' }, { name: 'a.exe' }, { name: 'b.exe' }, { name: 'c.exe' }]);
  const m = machineProcs(ps, now - 5000);
  assert.deepEqual(m, { n: 18, top: 'conhost.exe 7, msedge.exe 4, node.exe 3, a.exe 2, b.exe 1', at: now - 5000 });
  assert.equal(machineProcs([], now), null, 'an empty listing is a failed one');
  assert.equal(pulseLine({ t0: now - 120_000, now, running: [], done: 3, total: 9, freeMem: 13 * GB, totalMem: 16 * GB, procs: 4, machine: m }),
    'ci-suite: pulse 2.0 min: 0 running, 3 of 9 done, memory free 13.0 of 16.0 GB, 4 process(es) under the suite, 18 on the machine (most: conhost.exe 7, msedge.exe 4, node.exe 3, a.exe 2, b.exe 1)');
});

const checkout = '/work/repo/repo', tmp = '/tmp/norn-1001/ci-abc';   // no home-style path: tests/lint.test.mjs reads every tracked file
const proc = (pid, ppid, cmd, created = 101) => ({ pid, ppid, cmd, created });
const linuxEnd = ps => endSurvivors(ps, 10, 100, [checkout, tmp], 'linux');
const winEnd = ps => endSurvivors(ps, 10, 100, ['D:\\a\\repo\\repo', 'D:\\tmp\\norn\\ci-abc'], 'win32');

test('STOP1b end: Windows system hosts with a live parent (49948279240) stay quiet', () => {
  const hosts = [proc(3, 2, 'wbem/wmiprvse.exe -secured -Embedding'), proc(4, 2, 'x64/VCTIP.EXE')];
  for (const n of [1, 2]) assert.deepEqual(winEnd([proc(10, 9, 'node'), proc(2, 1, 'services.exe', 1), ...hosts.slice(0, n)]), []);
});

test('STOP1b end: Ubuntu step shell, kernel threads and device workers (49948279240) stay quiet', () => {
  const shell = proc(9, 1, 'bin/bash --noprofile --norc -e -o pipefail ~_temp/<id>.sh');
  for (const workers of [['(udev-worker)', '[kworker/R-tls-strp]', '(udev-worker)', '(udev-worker)'], [7, 8, 9, 10], [7, 8], [9, 10]])
    assert.deepEqual(linuxEnd([proc(10, 9, 'node'), shell, ...workers.map((w, i) => proc(20+i, 2, typeof w === 'number' ? `[kworker/u16:${w}-iou_exit]` : w))]), []);
});

test('STOP1b end: Windows checkout with different slashes and case survives', () => {
  const child = proc(11, 10, 'node d:/A/Repo/REPO/run.mjs');
  assert.deepEqual(winEnd([child]), [child]);
});

test('STOP1b end: temp child survives a missing parent, not a sibling directory', () => {
  const child = proc(11, 99, `node ${tmp}/parallel-1/run.mjs`);
  assert.deepEqual(linuxEnd([child, proc(12, 99, `node ${tmp}.old/run.mjs`)]), [child]);
});

test('STOP1b end: exclude suite and ancestors even with rounded births and a parent cycle', () => {
  assert.deepEqual(linuxEnd([proc(10, 9, checkout), proc(9, 8, 'bash'), proc(8, 9, `bash ${checkout}/step.sh`)]), []);
});

test('STOP1b end: only a new process naming the exact POSIX checkout survives', () => {
  const child = proc(11, 10, `node ${checkout}/run.mjs`);
  assert.deepEqual(linuxEnd([child, proc(12, 10, checkout, 99), proc(13, 10, checkout, 100), proc(14, 10, checkout.toUpperCase())]), [child]);
});

// the death line's own listing cannot start when no process can (CI-48960970015: `the process listing failed too`): it then names the
// last pulse listing's machine-wide count and top images with its age, so the death still tells a leak from a runner fault
test('deathProcs: its own listing names the machine and the suite; a failed one names the last pulse listing and its age, or that none was taken', () => {
  const now = 1_000_000_000, ps = [{ name: 'conhost.exe' }, { name: 'conhost.exe' }, { name: 'node.exe' }];
  assert.equal(deathProcs({ ps, under: 1, last: null, now }), '3 process(es) on the machine, 1 under the suite (most: conhost.exe 2, node.exe 1)');
  assert.equal(deathProcs({ ps: [], under: 0, last: { n: 412, top: 'conhost.exe 230, msedge.exe 11', at: now - 53_000 }, now }),
    'the process listing failed too; the last pulse listing, 53 s old: 412 process(es) on the machine (most: conhost.exe 230, msedge.exe 11)');
  assert.equal(deathProcs({ ps: [], under: 0, last: null, now }), 'the process listing failed too, and no pulse listing had finished');
});

// CI-52329968397: the third 0xC0000142 death could not say whether a headless Edge was up (the listing at the death cannot start, the
// last pulse's is up to a minute old), so the death line names the files in flight from the suite's own start times, no process needed
test('deathFlight: names the other files in flight, oldest first, each browser file marked with its run time; none in flight says so', () => {
  const now = 1_000_000_000, browser = f => f === 'tests/context-tab.test.mjs';
  assert.equal(deathFlight({ running: [['tests/collide-remedy.test.mjs', now - 1500], ['tests/context-tab.test.mjs', now - 4200]], browser, now }),
    'in flight: tests/context-tab.test.mjs (browser, 4.2 s), tests/collide-remedy.test.mjs');
  assert.equal(deathFlight({ running: [], browser, now }), 'in flight: no other file');
});

// CI 48447160960 / 48367075740: shard 2/4 lost its runner twice and GitHub kept no step log at all (the live pulse lines went with it).
// What a lost job keeps is its check run's annotations: the runner sends a `::warning` to the server as it prints it. So a pulse that
// sees trouble (a file past the slow mark, the pulse itself late - the suite starved -, memory low) also prints one, naming the files.
test('pulseAlarm: a file past the slow mark, a late pulse or low memory is a ::warning naming the running files; a calm pulse is none', () => {
  const now = 1_000_000_000, base = { t0: now - 600_000, now, last: now - 60_000, pulseMs: 60_000, done: 40, total: 124, freeMem: 12 * GB, totalMem: 16 * GB, procs: 30, slowMs: 300_000 };
  assert.equal(pulseAlarm({ ...base, running: [['tests/a.test.mjs', now - 100_000]] }), null, 'calm: no file past the mark, on time, memory fine');
  const slow = pulseAlarm({ ...base, running: [['tests/a.test.mjs', now - 100_000], ['tests/b.test.mjs', now - 360_000]] });
  assert.equal(slow.key, 'slow tests/b.test.mjs');
  assert.equal(slow.line, '::warning title=ci-suite pulse::tests/b.test.mjs running 6.0 min - ci-suite: pulse 10.0 min: 2 running (tests/b.test.mjs 6.0 min, tests/a.test.mjs 1.7 min), 40 of 124 done, memory free 12.0 of 16.0 GB, 30 process(es) under the suite');
  const late = pulseAlarm({ ...base, last: now - 200_000, running: [['tests/c.test.mjs', now - 30_000]] });
  assert.equal(late.key, 'late');
  assert.match(late.line, /^::warning title=ci-suite pulse::the pulse came 200 s after the last \(every 60 s: the suite was starved\) - ci-suite: pulse 10\.0 min: 1 running \(tests\/c\.test\.mjs 0\.5 min\)/);
  const low = pulseAlarm({ ...base, freeMem: 1.2 * GB, running: [['tests/d.test.mjs', now - 30_000]] });
  assert.equal(low.key, 'memory'); assert.match(low.line, /::memory free 1\.2 of 16\.0 GB - ci-suite: pulse/);
  const all = pulseAlarm({ ...base, last: now - 200_000, freeMem: 1.2 * GB, running: [['tests/b.test.mjs', now - 360_000]] });
  assert.equal(all.key, 'slow tests/b.test.mjs; late; memory');
  // a workflow command ends at a line end and reads % as an escape: the message keeps neither raw
  assert.match(pulseAlarm({ ...base, running: [['tests/100%\nx.test.mjs', now - 360_000]] }).line, /^::warning title=ci-suite pulse::tests\/100%25%0Ax\.test\.mjs running/);
});

// CI-49064143137: a slow file and a late pulse on one tick are ONE warning naming both, so the --pulse row's filter must take that form
test('CI-49064143137 (a) pulseAlarm: a slow file and a late pulse in one tick are one ::warning naming the file first, then the late pulse', () => {
  const now = 1_000_000_000, o = { t0: now - 6_000, now, last: now - 3_400, pulseMs: 1_000, done: 1, total: 2, freeMem: 12 * GB, totalMem: 16 * GB, procs: 3, slowMs: 2_000,
    running: [['tests/fixtures/ci-suite-hang/hang.test.mjs', now - 6_000]] };
  const a = pulseAlarm(o);
  assert.equal(a.key, 'slow tests/fixtures/ci-suite-hang/hang.test.mjs; late');
  assert.match(a.line, /^::warning title=ci-suite pulse::tests\/fixtures\/ci-suite-hang\/hang\.test\.mjs running 0\.1 min; the pulse came 3 s after the last \(every 1 s: the suite was starved\) - ci-suite: pulse /);
  const ci = '::warning title=ci-suite pulse::tests/fixtures/ci-suite-hang/hang.test.mjs running 0.1 min; the pulse came 3 s after the last (every 1 s: the suite was starved) - ci-suite: pulse 0.1 min: ...';
  const pure = '::warning title=ci-suite pulse::tests/fixtures/ci-suite-hang/hang.test.mjs running 0.1 min - ci-suite: pulse 0.1 min: ...';
  assert.ok(pulseWarnsOk(ci), 'CI: the joined line alone'); assert.ok(pulseWarnsOk(`${ci}\n${pure}`), 'calm: joined, then the file alone');
  assert.ok(!pulseWarnsOk(`${pure}\n${pure.replace('0.1', '0.2')}`), 'the same trouble twice in a row');
});

test('STOP1 pulseAlarm: a late shard alone warns past the mark; only a change of troubles changes its key', () => {
  const tick = (minutes, free = 12) => pulseAlarm({ t0: 0, now: minutes * 60000, last: (minutes - 1) * 60000, pulseMs: 60000, slowMs: 300000,
    shardLateMs: 18 * 60000, running: [], done: 40, total: 124, freeMem: free * GB, totalMem: 16 * GB, procs: 3 });
  assert.equal(tick(18), null);
  assert.equal(tick(19).key, 'shard late');
  assert.equal(tick(19).line, '::warning title=ci-suite pulse::shard past 18 min - ci-suite: pulse 19.0 min: 0 running, 40 of 124 done, memory free 12.0 of 16.0 GB, 3 process(es) under the suite');
  assert.equal(tick(20).key, tick(19).key);
  assert.equal(tick(20, 1).key, 'memory; shard late');
});

test('STOP1 --shard-late needs positive minutes', () => {
  for (const args of [['0'], ['x'], []]) {
    const r = spawnSync(process.execPath, [CI, 'tests/fixtures/ci-suite-hang/ok.test.mjs', '--shard-late', ...args], { cwd: REPO, encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 2); assert.match(r.stderr, /--shard-late needs a number of minutes > 0/);
  }
});

test('ci-suite --pulse S: a pulse line names the hung file while it runs, and on Windows a tcp line; --pulse 0 or no number is a usage error', { timeout: 120000 }, () => {
  const r = spawnSync(process.execPath, [CI, '--file-cap', '4', '--pulse', '1', 'tests/fixtures/ci-suite-hang/*.test.mjs'],
    { cwd: REPO, encoding: 'utf8', env: suiteEnv(process.env), timeout: 90000, windowsHide: true });
  assert.equal(r.error, undefined, 'the suite itself ended');
  assert.match(r.stdout, /ci-suite: pulse \d+\.\d min: 1 running \(tests\/fixtures\/ci-suite-hang\/hang\.test\.mjs \d+\.\d min\), 1 of 2 done, memory free \d+\.\d of \d+\.\d GB, (\d+ process\(es\) under the suite|processes not listed)/, r.stdout);
  // CI 48411212189: on Windows each tick also counts the machine's TCP sockets (engine/lib/tcpcount.mjs); elsewhere no line
  if (process.platform === 'win32') assert.match(r.stdout, /^ci-suite: tcp \d+\.\d min: \d+ \((?:[A-Z0-9_]+ \d+(?:, )?)+\)/m, r.stdout);
  else assert.doesNotMatch(r.stdout, /ci-suite: tcp/);
  // the hang file runs past half its 4 s cap (the slow mark): a ::warning names it, often joined with a late first pulse (about 3 s
  // after the start even on an idle machine), and a changed trouble may warn again, the same one never twice in a row (pulseWarnsOk)
  assert.ok(pulseWarnsOk(r.stdout), r.stdout);
  for (const v of ['0', 'x']) {
    const bad = spawnSync(process.execPath, [CI, '--pulse', v, 'tests/fixtures/ci-suite-hang/ok.test.mjs'], { cwd: REPO, encoding: 'utf8', windowsHide: true });
    assert.equal(bad.status, 2); assert.match(bad.stderr, /--pulse needs a number of seconds > 0/);
  }
});
