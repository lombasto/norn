// RM-a-121 (MAIL-b-408): a run whose supervisor is still in its end steps is never marked lost. RUN-b-1471 wrote result.json
// `handoff` and exited 0; the supervisor's end steps (the slop check, the autofix: synchronous child processes) ran ~11 min with no beat
// and the sweep recorded it lost. RUN-b-1438: a run Norn itself stopped (the tick's claim stop) got the sweep's `crash` end.
// FAKE executor, temp dirs; the slow end step is a `git` (spec.git) that blocks the supervisor's event loop past the stale limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { startRun } from '../engine/lib/runs.mjs';
import { sweepLost, endLost } from '../engine/lib/lost.mjs';
import { refreshLock } from '../engine/lib/wtlock.mjs';
import { hbPath, hbWriter, HB_MS, STALE_MS, bootMs, LATE_CPU_PCT, LATE_FACTOR } from '../engine/lib/heartbeat.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { resultDir, writeResult } from '../engine/lib/result.mjs';
import { settled, alive } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

test('heartbeat defaults and boot time from uptime in seconds', t => {
  assert.deepEqual([HB_MS, STALE_MS, LATE_CPU_PCT, LATE_FACTOR], [30000, 120000, 90, 3]);
  t.mock.method(Date, 'now', () => 100000);
  t.mock.method(os, 'uptime', () => 12.5);
  assert.equal(bootMs(), 87500);
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 40000) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
// CI-49056587077: one limit for the end-to-end rows, 3 s: a scheduler gap on a shared runner does not scale down with a scaled limit;
// the largest gap measured on two starved cores is 2.2 s
const STALE = 3000;
// the supervisor runs `<git> status --porcelain=v2 --branch` in the worktree after the executor exits (gitEvidence, spawnSync 5 s):
// node as git runs the worktree's file `status`, which blocks 4.5 s - 1.5 stale limits with no event loop
function sandbox() {
  const t = mkTmp('meta-postexit-');
  const d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), wt: path.join(t, 'wt'), notes: path.join(t, 'NOTES.md'), ticks: path.join(t, 'ticks.txt') };
  for (const k of ['state', 'locks', 'wt']) fs.mkdirSync(d[k], { recursive: true });
  fs.writeFileSync(path.join(d.wt, 'status'), 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4500);\n');
  const brief = path.join(t, 'brief.md'); fs.writeFileSync(brief, 'mode: handoff\n');
  d.run = () => startRun({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt, notes: d.notes, hbMs: 150, staleMs: STALE, git: process.execPath,
    policy: { auto_resume_max: 0 }, budget: {}, brief, tick: [process.execPath, '-e', `require('fs').appendFileSync(${JSON.stringify(d.ticks)}, 'tick\\n')`] }).run;
  d.item = id => loadState(d.state).items[id];
  d.log = id => { try { return fs.readFileSync(JSON.parse(fs.readFileSync(path.join(d.state, 'runs', id + '.spec.json'), 'utf8')).log, 'utf8'); } catch { return ''; /* no spec or log yet: the wait polls again */ } };
  return d;
}
// a red names its window by itself: each swept run's lost record as the sweep wrote it (cause no-start: before the first beat; stale: a gap)
const sweptWhy = (d, ids) => ids.map(id => { const l = d.item(id)?.history.findLast(h => h.ev === 'lost')?.data; return `${id} lost, cause ${l?.cause}: ${l?.why}`; }).join('; ');
// d.run() with a planted CommonJS preload `src` (NODE_OPTIONS --require, for that one launch only), written into the row's own folder
function runWith(d, name, src) {
  const pre = path.join(d.t, name), was = process.env.NODE_OPTIONS; fs.writeFileSync(pre, src + '\n');
  process.env.NODE_OPTIONS = `${was ? was + ' ' : ''}--require ${JSON.stringify(pre)}`;
  try { return d.run(); } finally { if (was === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = was; }
}
// the launcher writes the .hb itself before the supervisor boots (~40 engine modules before its first beat): a planted preload holds the
// supervisor's main thread `ms` before its first line, and the row's sweeps start at the supervisor's own first beat (by: 'supervisor'),
// so a row measures its own claim, never the runner's boot time. started(id) runs before that wait (the reader row opens its lock there);
// more: a row's own preload lines, planted beside the boot hold
async function bootedRun(d, ms, started = () => {}, more = '') {
  const id = runWith(d, 'slow-boot.cjs', `if (require('node:worker_threads').isMainThread && /supervisor\\.mjs$/.test(process.argv[1] || '')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms});\n${more}`);
  started(id);
  await waitFor(() => { try { return JSON.parse(fs.readFileSync(hbPath(d.state, id), 'utf8')).by === 'supervisor'; } catch { return false; /* not written or mid-rename: poll again */ } }, 20000);
  return id;
}

// CI-48395766120 (windows, three files starting together on a cold runner): swept stale (the launcher's .hb 2 s old) while the supervisor
// still booted, before its end steps ran. The row's claim is the end steps: they are swept from the supervisor's first beat to its end
test('a hand-off whose end steps outlast the stale limit: swept from the first beat to the end, the run reads ended / handoff, never lost', async () => {
  const d = sandbox(), id = await bootedRun(d, STALE * 1.3), swept = [];
  const it = await waitFor(() => { swept.push(...sweepLost(d.state, { staleMs: STALE, load: () => 0 })); const x = d.item(id); return settled(x) && x; });
  assert.deepEqual(swept, [], `never swept lost during its end steps - ${sweptWhy(d, swept)}`);
  assert.equal(it.history.some(h => h.ev === 'lost'), false, it.history.map(h => h.ev).join(' '));
  assert.equal(it.state, 'exited'); assert.equal(it.end.outcome, 'handoff'); assert.equal(it.end.swept, undefined, 'its own end');
  assert.match(d.log(id), /exit=0/);
});

// CI-47733307589: the end-beat thread boots (an isolate + runs.mjs's import graph) while the main beat had already stopped; a loaded
// Windows runner took past the stale limit to its first beat and the sweep ended the run from its result.json. A planted preload holds
// every worker thread of the supervisor 1.5 stale limits before its first line: the main beat must run on until the thread has beaten.
// CI-49056587077: swept stale in the supervisor's boot (the launcher's .hb, before its first beat): swept from the first beat (bootedRun)
test('an end-beat thread slow to start: the main beat runs on until its first beat - the run ends by its supervisor, never swept', async () => {
  const d = sandbox(), id = await bootedRun(d, STALE * 1.3, undefined, `if (!require('node:worker_threads').isMainThread) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${STALE * 1.5});`);
  const swept = [], it = await waitFor(() => { swept.push(...sweepLost(d.state, { staleMs: STALE, load: () => 0 })); const x = d.item(id); return settled(x) && x; });
  assert.deepEqual(swept, [], sweptWhy(d, swept));
  assert.equal(it.state, 'exited'); assert.equal(it.end.outcome, 'handoff'); assert.equal(it.end.swept, undefined, 'its own end');
});

// CI-47921379100: a beat writes the .hb, then refreshes the run's locks. On Windows a rename onto a file any process holds open fails
// (a scanner, a reader, the other beat thread of the hand-over), and the lock refresh retried it 40 x 25 ms on the beat's thread: each
// beat held the next .hb back ~1.3 s, near the stale limit, and past it on a loaded runner. A reader holds the run's lock open from the
// start (on POSIX the rename goes through: the run passes there either way); a beat may not spend most of the limit on a lock.
// CI-48246423449 (ubuntu): swept while the supervisor still booted; bootedRun holds its boot 1.3 limits and sweeps from its first beat
// CI-49056587077: its own 1 s limit (120 s scaled down) went red on a 1.3 s scheduler gap, not on the lock: it uses STALE as the rows above
test('a lock held open by a reader: every beat still comes on time - the run ends by its supervisor, never swept', async () => {
  const d = sandbox(), swept = [];
  // the reader holds the run's lock from the start, before the first beat: the row measures the beats on time with the lock held
  let fd, it, oldest = 0; try {
    const id = await bootedRun(d, STALE * 1.3, id => { const [lf] = JSON.parse(fs.readFileSync(path.join(d.state, 'runs', id + '.spec.json'), 'utf8')).lockFiles; fd = fs.openSync(lf, 'r'); });
    // CI-49922049292: a stale beat with result.json written is ended from it (lost.mjs endFromEvidence), never in sweepLost's list: the
    // red names the oldest beat each sweep saw, so a scheduler gap (just past STALE) reads apart from a beat held back (many limits)
    it = await waitFor(() => { const hb = fs.statSync(hbPath(d.state, id), { throwIfNoEntry: false }); if (hb) oldest = Math.max(oldest, Date.now() - hb.mtimeMs); swept.push(...sweepLost(d.state, { staleMs: STALE, load: () => 0 })); const x = d.item(id); return settled(x) && x; });
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  assert.deepEqual(swept, [], sweptWhy(d, swept));
  assert.equal(it.state, 'exited'); assert.equal(it.end.outcome, 'handoff'); assert.equal(it.end.swept, undefined, `its own end - the oldest beat a sweep saw: ${Math.round(oldest)} ms (limit ${STALE})`);
});

// CI-48214747934: the row above went red again. The lock refresh still retried its rename 4 x 25 ms (Atomics.wait) before the in-place
// write: >= 100 ms on every beat with a reader on the lock, 390-690 ms on a loaded box (each wait oversleeps), and the next .hb came
// past the 1 s limit. A refresh waits on nothing: 5 refreshes make no retry sleep (no Atomics.wait call; POSIX: the rename goes
// through), and the lock holds the new content
test('a lock held open by a reader: its refresh waits on nothing - one rename try, then in place', () => {
  const t = mkTmp('meta-lockheld-'), lf = path.join(t, 'wt.lock');
  fs.writeFileSync(lf, JSON.stringify({ run: 'RUN-1', pid: 1, ts: new Date(0).toISOString() }));
  const fd = fs.openSync(lf, 'r');
  // every retry sleep of the engine's sync writers (and a lock wait) is one Atomics.wait call: the count stands in for the clock
  const real = Atomics.wait; let sleeps = 0; Atomics.wait = (...a) => { sleeps++; return real(...a); };
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);   // the call sleepMs makes: the count sees it
    assert.equal(sleeps, 1, 'the count sees a sleep'); sleeps = 0;
    for (let i = 0; i < 5; i++) assert.equal(refreshLock(lf, 'RUN-1', { pid: 2 + i }), true);
    assert.equal(sleeps, 0, 'no retry sleep in 5 refreshes');
  } finally { Atomics.wait = real; fs.closeSync(fd); }
  const cur = JSON.parse(fs.readFileSync(lf, 'utf8'));
  assert.equal(cur.run, 'RUN-1'); assert.equal(cur.pid, 6); assert.ok(Date.parse(cur.ts) > 0);
  assert.deepEqual(fs.readdirSync(t).filter(f => f.endsWith('.tmp')), [], 'no tmp left behind');
});

// CI-48230357949: the first row went red once more. A sweep (the test's every 50 ms, the tick's, a sibling's) reads the .hb and holds it
// open for that read; a beat's rename onto it fails then (Windows), and the .hb's own write still retried 4 x 25 ms on the beat's thread:
// under load 12 % of the beats retried, up to 408 ms on the end-beat thread, the .hb 712 ms old. The .hb waits on nothing either: 5
// writes with a reader on it make no retry sleep (no Atomics.wait call) and exactly 5 rename tries (POSIX: the rename goes through)
test('a .hb held open by a reader: its write waits on nothing - one rename try, then in place', () => {
  const t = mkTmp('meta-hbheld-'), f = path.join(t, 'RUN-1.hb');
  fs.writeFileSync(f, JSON.stringify({ run: 'RUN-1', ts: new Date(0).toISOString() }));
  let renames = 0; const write = hbWriter(f, { rename: (a, b) => { renames++; return fs.renameSync(a, b); } }), fd = fs.openSync(f, 'r');
  // a retry sleep is one Atomics.wait call (the row above shows the count sees one); the rename tries come through hbWriter's own option
  const real = Atomics.wait; let sleeps = 0; Atomics.wait = (...a) => { sleeps++; return real(...a); };
  try { for (let i = 0; i < 5; i++) assert.ok(write({ run: 'RUN-1', n: i, ts: new Date().toISOString() })); } finally { Atomics.wait = real; fs.closeSync(fd); }
  assert.equal(sleeps, 0, 'no retry sleep in 5 writes'); assert.equal(renames, 5, 'one rename try per write');
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).n, 4);
  assert.deepEqual(fs.readdirSync(t).filter(x => x.endsWith('.tmp')), [], 'no tmp left behind');
});

// the sweep cannot tell a frozen supervisor from a dead one; once the run's own result holds an outcome, that is the run's end
test('sweep: a stale beat of a live supervisor whose result.json holds an outcome -> ended from the result, not lost; no result -> lost (stale)', () => {
  const d = sandbox();
  fs.mkdirSync(path.join(d.state, 'hb'), { recursive: true });
  const start = () => record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'demo' } }).id;
  const a = start(), b = start(), old = new Date(Date.now() - 300e3);
  for (const id of [a, b]) { fs.writeFileSync(hbPath(d.state, id), JSON.stringify({ run: id, supervisor_pid: process.pid, ts: old.toISOString() })); fs.utimesSync(hbPath(d.state, id), old, old); }
  writeResult(resultDir(d.state, a), { run: a, outcome: 'handoff', handoff: 'next: go on\n\n## Read next\n- none' });
  assert.deepEqual(sweepLost(d.state, { load: () => 0 }), [b]);
  const e = d.item(a);
  assert.equal(e.state, 'exited'); assert.equal(e.history.some(h => h.ev === 'lost'), false);
  assert.equal(e.end.outcome, 'handoff'); assert.equal(e.end.outcome_source, 'result'); assert.match(e.end.swept, /result\.json/);
  assert.equal(d.item(b).lost.cause, 'stale');
});

// the sweep ended it from its result while its supervisor was still busy: the supervisor's own end is refused, and it still does its
// post-end steps (the hand-off's resume, the queue fill, the tick) - the end steps are not lost with the record.
// CI-49056587077: the log was read while the supervisor still ran (it writes `tick triggered` after the spawn; the injected end names no
// supervisor_pid, so settled() waited for nothing): a preload holds that append 300 ms, and every read comes after the supervisor has left
test('the sweep recorded the end from the result while the supervisor ran its end steps: the supervisor still does its post-end steps', async () => {
  const d = sandbox(), id = runWith(d, 'slow-log.cjs', `if (/supervisor\\.mjs$/.test(process.argv[1] || '')) { const fs = require('fs'), app = fs.appendFileSync; fs.appendFileSync = function (f, s, ...a) { if (typeof s === 'string' && / triggered pid /.test(s)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); return app.call(this, f, s, ...a); }; }`);
  await waitFor(() => /exit=0/.test(d.log(id)));
  const hb = await waitFor(() => { try { const h = JSON.parse(fs.readFileSync(hbPath(d.state, id), 'utf8')); return h.supervisor_pid && h; } catch { return null; /* mid-rename: poll again */ } });
  record(d.state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'handoff', outcome_source: 'result', swept: 'end not recorded by its supervisor: recorded by the sweep from its result.json' } });
  await waitFor(() => !alive(hb.supervisor_pid, hb.supervisor_started));
  assert.equal(d.item(id).history.filter(h => h.ev === 'end').length, 1);
  await waitFor(() => fs.existsSync(d.ticks) && /tick/.test(fs.readFileSync(d.ticks, 'utf8')), 10000);
  assert.match(d.log(id), /tick triggered/);
  assert.equal(fs.existsSync(hbPath(d.state, id)), false);
});

// RUN-b-1438 (DEC-b-233): the tick stopped it for its claim (a `lost` by the launcher, no cause, then the kill); the sweep's end said crash
test('endLost: a run Norn itself stopped (lost by the launcher, no cause) ends stopped with Norn\'s why, never crash - also over its log\'s kill exit', () => {
  const d = sandbox();
  fs.mkdirSync(path.join(d.state, 'hb'), { recursive: true }); fs.mkdirSync(path.join(d.state, 'runs'), { recursive: true });
  const start = () => record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'demo' } }).id;
  const dead = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid, a = start(), b = start();
  const log = path.join(d.t, 'b.log'); fs.writeFileSync(log, `${new Date().toISOString()} exit=1\n`);
  fs.writeFileSync(path.join(d.state, 'runs', b + '.spec.json'), JSON.stringify({ run: b, log }));
  for (const id of [a, b]) {
    fs.writeFileSync(hbPath(d.state, id), JSON.stringify({ run: id, supervisor_pid: dead, pid: dead }));
    record(d.state, { kind: 'run', ev: 'lost', id, by: 'launcher', data: { why: 'claim taken over on 2026-12-03T17:42:36Z' } });
  }
  assert.deepEqual(endLost(d.state).sort(), [a, b].sort());
  for (const id of [a, b]) {
    const e = d.item(id).end;
    assert.equal(e.outcome, 'stopped', id); assert.equal(e.outcome_source, 'sweep');
    assert.match(e.why, /stopped by Norn: claim taken over on 2026-12-03T17:42:36Z/);
  }
});
