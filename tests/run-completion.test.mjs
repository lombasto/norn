// Run boundaries: conflicting evidence, a stop without live processes, and the supervisor losing its end to another writer.
// reads: engine/lib/supervisor.mjs, engine/bin/fake-executor.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadState, record } from '../engine/lib/records.mjs';
import { resultDir, writeResult } from '../engine/lib/result.mjs';
import { recordEnd, startRun, stopRun, sweepLost } from '../engine/lib/runs.mjs';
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
  assert.throws(() => stop('checkin'), /only a QUEUED run/);
  assert.ok(fs.existsSync(hb) && fs.existsSync(own.file));
  assert.equal(stop('owner').ev, 'kill');
  assert.deepEqual(item(run).history.map(h => h.ev), ['start', 'kill']);
  assert.deepEqual([hb, own.file, other.file].map(f => fs.existsSync(f)), [false, false, true]);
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
