// Run boundaries: conflicting evidence, a stop without live processes, and the supervisor losing its end to another writer.
// reads: engine/lib/supervisor.mjs, engine/bin/fake-executor.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadState, record } from '../engine/lib/records.mjs';
import { resultDir, writeResult } from '../engine/lib/result.mjs';
import { startRun, queueRun } from '../engine/lib/runs.mjs';
import { requeueRun } from '../engine/lib/requeue.mjs';
import { stopRun } from '../engine/lib/stop.mjs';
import { relaunchLost } from '../engine/lib/relaunch.mjs';
import { recordEnd, sweepLost } from '../engine/lib/lost.mjs';
import { acquireLock, lockPath } from '../engine/lib/wtlock.mjs';
import { hbLate, hbPath } from '../engine/lib/heartbeat.mjs';
import { classifyLimit } from '../engine/lib/harness/limit.mjs';
import { bootPath } from '../engine/lib/runfacts.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { runEnded } from './helpers/wait.mjs';

function sandbox() {
  const root = mkTmp('run-end-'), state = path.join(root, 'state', 'demo'), locksDir = path.join(root, 'state', 'locks'), worktree = path.join(root, 'wt');
  for (const d of [locksDir, worktree, path.join(state, 'hb'), path.join(state, 'runs')]) fs.mkdirSync(d, { recursive: true });
  const start = () => record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', worktree } }).id;
  return { root, state, locksDir, worktree, start, item: id => loadState(state).items[id] };
}

test('limit parser: the first matching signature wins even when another occurs earlier in the log', () => {
  const pats = { match: ['hit your .* limit', 'busy'], reset: ['until (?<epoch>\\d+)'] };
  assert.deepEqual(classifyLimit('busy\nHit your Fable limit until 1800000000\n', pats), {
    line: 'Hit your Fable limit until 1800000000', reset: '2027-01-15T08:00:00.000Z', model: 'fable' });
  assert.equal(classifyLimit('until 1800000000', pats), null);
});

test('stop: a refused stop leaves the beat and lock alone; a kill releases only its own locks', () => {
  const { state, locksDir, worktree, start, item } = sandbox(), run = start(), hb = hbPath(state, run);
  const own = acquireLock(locksDir, worktree, { run }), other = acquireLock(locksDir, state, { run: 'RUN-99' });
  fs.writeFileSync(hb, '{}');
  fs.writeFileSync(path.join(state, 'runs', run + '.spec.json'), JSON.stringify({ lockFiles: [own.file, other.file] }));
  const stop = by => stopRun({ state, locksDir, run, by, intent: { kind: 'withdrawn' } });
  assert.throws(() => stop('checkin'), { code: 3, message: /only a QUEUED run/ });
  assert.ok(fs.existsSync(hb) && fs.existsSync(own.file));
  assert.equal(stop('owner').ev, 'kill');
  assert.deepEqual(item(run).history.map(h => h.ev), ['start', 'kill']);
  assert.deepEqual([hb, own.file, other.file].map(f => fs.existsSync(f)), [false, false, true]);
});

test('stop: withdraw sends no signal; kill precedes both signals, heartbeat, spec locks and orphan cleanup', t => {
  const { state, locksDir, worktree, start, item } = sandbox(), seen = [], data = { kind: 'worker', executor: 'fake', worktree };
  const queued = record(state, { kind: 'run', ev: 'queue', by: 'launcher', data }).id, run = start();
  const helper = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { ...data, role: 'helper', parent: run } }).id;
  const locks = [state, worktree].map(w => acquireLock(locksDir, w, { run }).file), beats = [run, helper].map(id => hbPath(state, id));
  fs.writeFileSync(path.join(state, 'runs', run + '.spec.json'), JSON.stringify({ lockFiles: locks }));
  for (const [i, id] of [run, helper, queued].entries()) fs.writeFileSync(hbPath(state, id), JSON.stringify({ supervisor_pid: 90000001 + i, pid: 90000011 + i }));
  t.mock.method(process, 'kill', (pid, sig) => { if (sig === 'SIGKILL') seen.push(Math.abs(pid)); });
  const unlink = fs.unlinkSync;
  t.mock.method(fs, 'unlinkSync', f => {
    unlink(f);
    if (f === path.join(state, 'runs.lock')) seen.push([helper, run, queued].map(id => item(id).history.at(-1).ev).find(ev => ev !== 'start'));
    if (beats.includes(f) || locks.includes(f)) seen.push(f);
  });
  const stop = id => stopRun({ state, run: id, by: 'owner', intent: { kind: 'withdrawn' } });
  assert.equal(stop(queued).ev, 'withdraw');
  assert.deepEqual(seen, ['withdraw']);
  seen.length = 0;
  stop(run);
  assert.deepEqual(seen, ['kill', 90000001, 90000011, beats[0], ...locks, 'lost', 90000002, 90000012, beats[1]]);
});

test('relaunch: the dead supervisor releases every spec lock before start', () => {
  const { state, locksDir, worktree, start } = sandbox(), run = start();
  const lockFiles = [state, worktree].map(w => acquireLock(locksDir, w, { run }).file);
  fs.writeFileSync(path.join(state, 'runs', run + '.spec.json'), JSON.stringify({ state, run, executor: 'fake', lockFiles }));
  record(state, { kind: 'run', ev: 'lost', id: run, by: 'status', data: { cause: 'gone', why: 'gone' } });
  let atStart;
  relaunchLost(state, { start: () => { atStart = lockFiles.map(f => fs.existsSync(f)); return { run: start() }; } });
  assert.deepEqual(atStart, [false, false]);
});

test('re-queue: a fill between queue and withdraw leaves the original filled and withdraws the replacement', t => {
  const { root, state, locksDir, worktree, item } = sandbox(), brief = path.join(root, 'brief.md'), unlink = fs.unlinkSync;
  fs.writeFileSync(brief, 'work');
  const { run } = queueRun({ state, locksDir, worktree, brief, executor: 'fake', lane: 'demo' });
  let next;
  t.mock.method(fs, 'unlinkSync', f => {
    unlink(f);
    if (next || f !== path.join(state, 'runs.lock')) return;
    next = Object.values(loadState(state).items).find(r => r.id !== run && r.state === 'queued').id;
    record(state, { kind: 'run', ev: 'fill', id: run, by: 'launcher', data: { next: 'RUN-99' } });
  });
  assert.throws(() => requeueRun({ state, run, by: 'controller', why: 'new conditions' }), { code: 3 });
  assert.equal(item(run).state, 'filled'); assert.equal(item(next).state, 'withdrawn');
  assert.match(item(next).history.at(-1).data.why, /lost a race/);
});

test('recovery: fresh output protects a live supervisor; its saved end outranks both result and exit after death', () => {
  const { root, state, start, item } = sandbox(), run = start(), log = path.join(root, 'run.log'), hb = hbPath(state, run);
  fs.writeFileSync(hb, JSON.stringify({ supervisor_pid: 42 }));
  fs.writeFileSync(path.join(state, 'runs', run + '.spec.json'), JSON.stringify({ log }));
  fs.writeFileSync(log, '2026-01-01T00:00:00Z exit=1\n');
  const now = fs.statSync(log).mtimeMs + 1000;
  assert.deepEqual(hbLate(state, item(run), { now, gone: () => false, cpu: () => assert.fail('output suffices') }), { supervisor_pid: 42, output_age: 1000 });
  fs.writeFileSync(bootPath(log), '');
  const dir = resultDir(state, run);
  writeResult(dir, { run, outcome: 'done' });
  fs.writeFileSync(path.join(dir, 'end.json'), JSON.stringify({ run, data: { exit: 0, outcome: 'stopped', why: 'Done check failed' } }));
  assert.deepEqual(sweepLost(state, { boot: () => 0, gone: () => true, now: () => new Date(now) }), []);
  assert.equal(item(run).end.outcome, 'stopped');
  assert.match(item(run).end.swept, /end\.json/);
  assert.ok(!fs.existsSync(hb) && !fs.existsSync(bootPath(log)));
});

for (const refused of [false, true]) test(`completion: ${refused ? 'a competing end keeps the evidence and skips follow-up' : 'the end precedes the resume verdict'}`, async () => {
  const { root, state, locksDir, worktree } = sandbox(), brief = path.join(root, 'brief.md'), gate = path.join(root, 'go');
  fs.writeFileSync(brief, `mode: handoff\nuntil: ${gate}\n`);
  const { run, pid } = startRun({ state, locksDir, worktree, brief, lane: 'demo', executor: 'fake', notes: path.join(root, 'NOTES.md'), policy: { auto_resume_max: 0 }, budget: {} });
  try { if (refused) recordEnd(state, run, { exit: 0, outcome: 'done', supervisor_pid: pid }); }
  finally { fs.writeFileSync(gate, 'go'); }
  const it = await runEnded(state, run), saved = path.join(resultDir(state, run), 'end.json');
  assert.deepEqual(it.history.map(h => h.ev), refused ? ['start', 'end'] : ['start', 'end', 'resume']);
  assert.equal(it.end.outcome, refused ? 'done' : 'handoff');
  if (refused) assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).data.outcome, 'handoff');
  else assert.equal(fs.existsSync(saved), false);
  assert.equal(fs.existsSync(hbPath(state, run)), false);
  assert.equal(fs.existsSync(lockPath(locksDir, worktree)), false);
});
