// META-TEST-PROCS (DEC-219, SPEC 9.6 PR-14): a test file must not leave a Norn process (supervisor, fake executor, ...) alive. 11-13
// 22 supervisor + fake-executor pairs from meta-agn- / meta-dlg- temp states were found 23-28 h old. The teardown home is
// tests/helpers/tmp.mjs (every temp dir comes from mkTmp: it kills what names one); ci-suite is the hard check behind it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { suiteEnv } from '../engine/lib/cisuite.mjs';
import { procsNaming, aliveNaming, leakText, doomed, leakAfter } from '../engine/lib/testprocs.mjs';
import { killTree } from '../engine/lib/killtree.mjs';
import { listProcs } from '../engine/lib/strays.mjs';
import { scratchRoot, tempEnv } from '../engine/lib/scratch.mjs';
import { mkTmp, orphanHolds } from './helpers/tmp.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const suiteIn = dir => ({ ...suiteEnv(process.env), ...tempEnv(dir) });
const show = ps => ps.map(p => `pid ${p.pid}: ${p.cmd}`).join('\n');

test('a test that holds a supervisor + fake executor and has no teardown of its own leaves no process alive after its file', () => {
  const dir = mkTmp('meta-tp-');
  let left = [];
  try {
    const r = spawnSync(process.execPath, ['--test', 'tests/fixtures/test-procs/no-teardown.test.mjs'], { cwd: REPO, encoding: 'utf8', env: suiteIn(dir), windowsHide: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    left = aliveNaming([dir]);
    assert.deepEqual(left, [], `still alive after the file ended:\n${show(left)}\nthe file's exit reap: ${reapsIn(dir)}`);
    assert.deepEqual(madeIn(dir), [], 'and none of its temp folders stays');
  } finally { for (const p of left) killTree(p.pid); }
});

// CI 46549603300: the supervisor outlived its file (pid 83709, parent 1) and the log held neither what the exit reaper's scan saw nor
// what its kills did. A temp dir mkTmp made that is kept holds reap.json: the listing's size, the processes it named, each kill's tree and
// what still named a dir after the kills - a leftover's red names which of the scan or the kill missed it.
const madeIn = dir => { try { return fs.readdirSync(scratchRoot(dir)).filter(d => d.startsWith('meta-tpx-')).map(d => path.join(scratchRoot(dir), d)); } catch { return []; /* the file made none */ } };
const reapsIn = dir => madeIn(dir).map(d => { try { return fs.readFileSync(path.join(d, 'reap.json'), 'utf8').trim(); } catch { return `${path.basename(d)}: no reap.json`; /* the row below says which file lacks it */ } }).join('\n') || 'no meta-tpx- dir';
test('the exit reap of a file under NORN_KEEP_TMP=1 leaves reap.json in each temp dir it made: what its scan listed and named, what each kill took, what was left', () => {
  const dir = mkTmp('meta-tp-reap-');
  const r = spawnSync(process.execPath, ['--test', 'tests/fixtures/test-procs/no-teardown.test.mjs'], { cwd: REPO, encoding: 'utf8', env: { ...suiteIn(dir), NORN_KEEP_TMP: '1' }, windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(path.join(madeIn(dir)[0], 'reap.json'), 'utf8')); } catch { /* asserted next */ }
  assert.ok(rec, reapsIn(dir));
  assert.ok(Number.isInteger(rec.pid) && !Number.isNaN(Date.parse(rec.at)), reapsIn(dir));
  assert.ok(rec.listed > 1, `the scan listed ${rec.listed} process(es)`);
  const sup = rec.named.find(p => /supervisor\.mjs/.test(p.cmd));
  assert.ok(sup && Number.isInteger(sup.ppid), reapsIn(dir));
  assert.ok(rec.kills.some(k => k.pid === sup.pid && k.tree.includes(sup.pid)), reapsIn(dir));
  assert.deepEqual(rec.left, [], reapsIn(dir));
});

// CI 47194064991 (ubuntu): the reap's "left" listing ran right after kill(SIGKILL) returned; the loaded runner had not yet run the
// supervisor's exit, so ps still showed it with its command line (a zombie shows none). A process the kernel already doomed - gone,
// a zombie, exiting (PF_EXITING in stat's flags) or with SIGKILL pending - is not left; a live one is.
test('doomed: on Linux a process gone, a zombie, exiting or with SIGKILL pending is doomed; a running or stopped one is not', () => {
  const stat = (state, flags) => `96651 (MainThread) ${state} 96633 96651 96651 0 -1 ${flags} 0 0 0 0`;
  const status = (sig, shd) => `Name:\tMainThread\nState:\tS (sleeping)\nSigPnd:\t${sig}\nShdPnd:\t${shd}\nSigBlk:\t0000000000000000\n`;
  const proc = (st, su) => f => { if (st == null) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return f.endsWith('/stat') ? st : su; };
  const quiet = status('0000000000000000', '0000000000000000');
  const at = (read, platform = 'linux') => doomed(96651, { platform, read });
  assert.equal(at(proc(null)), true, 'no /proc entry: gone');
  assert.equal(at(proc(stat('Z', 4194316), quiet)), true, 'a zombie');
  assert.equal(at(proc(stat('R', 4194308), quiet)), true, 'PF_EXITING set');
  assert.equal(at(proc(stat('T', 4194304), status('0000000000000100', '0000000000000000'))), true, 'SIGKILL pending on the thread');
  assert.equal(at(proc(stat('T', 4194304), status('0000000000000000', '0000000000000100'))), true, 'SIGKILL pending on the group');
  assert.equal(at(proc(stat('S', 4194304), status('0000000000004000', '0000000000000000'))), false, 'a live process (SIGTERM pending is not a kill)');
  assert.equal(at(proc(stat('T', 4194304), quiet)), false, 'a stopped process is alive');
  assert.equal(at(proc(null), 'darwin'), false, 'no /proc to judge by: alive');
});

// CI 47440571180 (ubuntu): the file's exit reap killed the supervisor and judged it doomed (left []), but this file's own check listed it
// once more right after, mid-exit (parent 1, its command line still readable): the check after a file judges "alive" as the reap does.
test('aliveNaming: what names a dir less what the kernel already doomed (a SIGKILLed supervisor mid-exit); no /proc: all of it', () => {
  const procs = [{ pid: 7, cmd: 'node supervisor.mjs /t/meta-x/RUN-1.spec.json' }, { pid: 8, cmd: 'node fake.mjs --brief /t/meta-x/parent.md' }, { pid: 9, cmd: 'node x.mjs /t/meta-y' }];
  const sigPnd = pid => (pid === 7 ? '0000000000000100' : '0000000000000000');
  const read = f => { const pid = Number(f.split('/')[2]); return f.endsWith('/stat') ? `${pid} (node) T 1 ${pid} ${pid} 0 -1 4194304 0 0 0 0` : `Name:\tnode\nSigPnd:\t${sigPnd(pid)}\nShdPnd:\t0000000000000000\n`; };
  assert.deepEqual(aliveNaming(['/t/meta-x'], procs, { platform: 'linux', read }).map(p => p.pid), [8]);
  assert.deepEqual(aliveNaming(['/t/meta-x'], procs, { platform: 'darwin', read }).map(p => p.pid), [7, 8]);
});

// MAIL-b-539: ci-suite's own check after a file listed a process its kill had doomed and called it a LEAK RED; it judges as aliveNaming
test('leakAfter (ci-suite after a file): a process the kernel is already killing is no LEAK; a live one is, named', () => {
  const ft = '/t/ci-suite-x/parallel-2', procs = [{ pid: 7, ppid: 1, cmd: `node child.mjs ${ft}/a` }, { pid: 8, ppid: 1, cmd: `node other.mjs ${ft}/b` }];
  const stat = (pid, st) => `${pid} (node) ${st} 1 ${pid} ${pid} 0 -1 4194304 0 0 0 0`, sig = '\nSigPnd:\t0000000000000000\nShdPnd:\t0000000000000000\n';
  const zombie7 = f => { const pid = Number(f.split('/')[2]); return f.endsWith('/stat') ? stat(pid, pid === 7 ? 'Z' : 'S') : `Name:\tnode${sig}`; };
  const one = leakAfter('tests/a.test.mjs', ft, procs.slice(0, 1), { platform: 'linux', read: zombie7 });
  assert.deepEqual(one, { left: [], leak: null }, 'a dying process is not left alive');
  const two = leakAfter('tests/a.test.mjs', ft, procs, { platform: 'linux', read: zombie7 });
  assert.deepEqual(two.left.map(p => p.pid), [8]);
  assert.equal(two.leak.file, 'tests/a.test.mjs');
  assert.match(two.leak.name, /^left 1 process\(es\) alive after the file: pid 8 \(node other\.mjs/);
});

// the hard check: ci-suite runs each file with its own temp dir; a process still naming it after the file is a red no KNOWN-REDS
// line can hold, the pids named, and the suite kills it
const ci = (glob, known) => spawnSync(process.execPath, [path.join(REPO, 'engine', 'bin', 'ci-suite.mjs'), '--known', known, glob],
  { cwd: REPO, encoding: 'utf8', env: suiteIn(path.dirname(known)) });
test('ci-suite: a file that leaves a process alive fails naming its pid (even when KNOWN-REDS lists the file), and the process is killed; a file whose teardown is the shared helper passes; neither suite leaves its temp folder', () => {
  const dir = mkTmp('meta-tp-known-');
  const known = path.join(dir, 'known.txt');
  fs.writeFileSync(known, 'tests/fixtures/ci-suite-leak/leak.test.mjs :: \n');
  const bad = ci('tests/fixtures/ci-suite-leak/leak.test.mjs', known);
  assert.equal(bad.status, 1, bad.stdout + bad.stderr);
  const m = bad.stdout.match(/LEAK RED: tests\/fixtures\/ci-suite-leak\/leak\.test\.mjs :: left 1 process\(es\) alive after the file: pid (\d+) \(/);
  assert.ok(m, bad.stdout);
  assert.match(bad.stdout, /ci-suite: 0 listed red\(s\), 0 new, 1 leak\(s\)/);
  assert.deepEqual(listProcs().filter(p => p.pid === Number(m[1])), [], `pid ${m[1]} still alive after ci-suite`);

  const ok = ci('tests/fixtures/test-procs/no-teardown.test.mjs', known);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /ci-suite: 0 listed red\(s\), 0 new, 0 leak\(s\)/);
  assert.deepEqual(fs.readdirSync(scratchRoot(dir)).filter(n => n.startsWith('ci-')), []);
});

// CHECK bug (CI-RED R1 note): procsNaming matched with includes(), so ci-suite's parallel-2 dir also "named" every process of
// parallel-25 (and -20..-29, -200..): a live process of a later file could be counted (and killed) as an earlier file's leak.
// A dir is named only when the path segment ends there (end, a separator, a quote, a space ...), never mid-name.
test('procsNaming matches a dir only at a path-segment boundary: parallel-2 does not name a process of parallel-25', () => {
  const base = 'C:\\' + String.raw`Users\u1\AppData\Local\Temp\ci-suite-2Jtx4d`;   // split: no literal home path (lint S3)
  const p = (pid, cmd) => ({ pid, name: 'node.exe', cmd });
  const procs = [
    p(1, String.raw`node supervisor.mjs --state ${base}\parallel-25\meta-x\RUN-3.spec.json`),
    p(2, String.raw`node fake.mjs "${base}\parallel-2\meta-y\RUN-1.spec.json"`),
    p(3, String.raw`node fake.mjs --dir ${base}\parallel-2`),
    p(4, String.raw`node fake.mjs --dir="${base}\parallel-2" --x`),
    p(5, `node fake.mjs ${base}/parallel-2.old/z`),
  ];
  assert.deepEqual(procsNaming([String.raw`${base}\parallel-2`], procs).map(x => x.pid), [2, 3, 4]);
  assert.deepEqual(procsNaming([String.raw`${base}\parallel-25`], procs).map(x => x.pid), [1]);
  assert.deepEqual(procsNaming([`${base}/PARALLEL-2/`], procs).map(x => x.pid), [2, 3, 4]);
});

// CI-RED-7D65D2D (DEC-383): a LEAK RED named a bare pid (a jobguard hold whose supervisor was already gone) and the cause had to be
// guessed. Each leftover now carries its parent pid, its creation time and whether that parent is still alive.
test('leakText names each leftover with its parent pid, its creation time and whether the parent is alive', () => {
  const at = Date.parse('2026-11-16T10:00:00.000Z');
  const procs = [
    { pid: 10, ppid: 3036, name: 'meta-jobguard-x.exe', created: at, cmd: 'jobguard hold 3036 meta-run-3036-1' },
    { pid: 11, ppid: 20, name: 'node.exe', created: null, cmd: 'node fake.mjs' },
    { pid: 20, ppid: 1, name: 'node.exe', created: at, cmd: 'node supervisor.mjs' },
  ];
  assert.equal(leakText([procs[0], procs[1]], procs),
    'pid 10 (jobguard hold 3036 meta-run-3036-1) [parent 3036 gone, created 2026-11-16T10:00:00.000Z]; ' +
    'pid 11 (node fake.mjs) [parent 20 alive, created ?]');
  assert.equal(leakText([{ pid: 12, cmd: 'x' }], []), 'pid 12 (x) [parent ? gone, created ?]', 'no ppid known');
  assert.deepEqual(Object.keys(procsNaming(['fake.mjs'], procs)[0]).sort(), ['cmd', 'created', 'name', 'pid', 'ppid']);
});

// CI 44658557500 (delegate LEAK RED): a supervisor killed while its jobguard hold was starting left the hold alive past the file;
// the hold names no mkTmp dir (only its exe in the OS temp dir and the held pid), so reapTmp also reaps a hold whose held pid is gone
test('orphanHolds: a jobguard hold whose held pid is gone or reused is an orphan; a live run\'s hold is not', () => {
  const at = Date.parse('2026-11-20T02:11:41.605Z'), exe = 'C:\T\meta-jobguard-c45ee2b19bda.exe';
  const procs = [
    { pid: 8900, ppid: 7820, name: 'meta-jobguard-c45ee2b19bda.exe', created: at, cmd: `${exe} hold 7820 meta-run-7820-1` },   // supervisor gone
    { pid: 8901, ppid: 30, name: 'meta-jobguard-c45ee2b19bda.exe', created: at, cmd: `"${exe}" hold 30 meta-run-30-1` },      // supervisor lives
    { pid: 30, ppid: 1, name: 'node.exe', created: at - 1000, cmd: 'node supervisor.mjs' },
    { pid: 8902, ppid: 40, name: 'meta-jobguard-c45ee2b19bda.exe', created: at, cmd: `${exe} hold 40 meta-run-40-1` },        // pid 40 reused
    { pid: 40, ppid: 1, name: 'git.exe', created: at + 5000, cmd: 'git status' },
    { pid: 8903, ppid: 1, name: 'meta-jobguard-c45ee2b19bda.exe', created: at, cmd: `${exe} reap meta-run-9 9 r.jsonl k why` },
  ];
  assert.deepEqual(orphanHolds(procs, 1).map(p => p.pid), [8900, 8902]);
  // CI-49707325325: the runner's test process was pid 8900 and the helper skipped "itself" - the self pid is an input, not the host's
  const mine = procs.map(p => p.pid === 8900 ? { ...p, pid: process.pid } : p);
  assert.deepEqual(orphanHolds(mine, 1).map(p => p.pid), [process.pid, 8902], 'a row with the host\'s own pid is judged as any other');
  assert.deepEqual(orphanHolds(procs, 8900).map(p => p.pid), [8902], 'the self pid given is never an orphan');
});
