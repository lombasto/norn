// RM-b-131: a short, idle crash gets one fresh start, not a hand-off. No model, tick or real delay.
// reads: engine/lib/supervisor.mjs, engine/bin/cmd/run.mjs, engine/bin/exit-watch.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FILL_DEFAULTS } from '../engine/lib/runs.mjs';
import { startupCrash, startupIdle } from '../engine/lib/startupcrash.mjs';
import { fillQueue } from '../engine/lib/fill.mjs';
import { requeueRun } from '../engine/lib/requeue.mjs';
import { queueStartupRetry } from '../engine/lib/relaunch.mjs';
import { loadState, record } from '../engine/lib/records.mjs';
import { resultDir } from '../engine/lib/result.mjs';
import { presetFor } from '../engine/lib/presets.mjs';
import { acquireLock } from '../engine/lib/wtlock.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { settled } from './helpers/settled.mjs';
import { waitFor, supervisorAlive } from './helpers/wait.mjs';

const T = Date.parse('2026-12-15T10:00:00Z'), iso = ms => new Date(ms).toISOString();
const job = { lane: 'demo', stage: 'G1', round: 2, brief: 'brief', worktree: 'wt', kind: 'cli', executor: 'plain' };
const clean = { outcome: 'crash', exit: 1, pid: 123, head: 'a'.repeat(40), branch: 'topic', dirty: { files: 0, untracked: 0 } };
const start = { state: 'running', created: iso(T), data: { ...job, base: clean.head } };
const decide = (spec = {}, end = {}, facts = {}) => startupCrash({ spec: { ...job, ...spec }, start, end: { ...clean, ...end }, exitMs: T + 60000, idle: true, ...facts });

test('start to exit, not queue age or end checks; the two inclusive boundaries and independent budgets', () => {
  for (const elapsed_ms of [-1, 0, 60000, 120000, 120001, NaN]) {
    const got = decide({ fromQueue: 'RUN-1', policy: { auto_resume_max: 0, auto_resume_handoff: false } }, {}, { exitMs: T + elapsed_ms });
    assert.deepEqual(got, elapsed_ms >= 0 && elapsed_ms <= 120000 ? { elapsed_ms, verdict: 'eligible' } : null);
  }
  assert.equal(decide({}, {}, { start: { ...start, created: '?' } }), null);
  for (const startup_retry_max of [0, -1, 1.1, 2, '1', true, null, 1]) {
    const policy = { startup_retry_max, auto_resume_max: 99, auto_resume_handoff: true };
    assert.equal(decide({ policy }).verdict, startup_retry_max === 1 ? 'eligible' : 'off');
  }
});

test('a sessionless other adapter qualifies; preallocation, continuations and non-worker jobs do not', () => {
  assert.equal(decide({ executor: 'codex-sol', kind: 'codex' }).verdict, 'eligible');
  for (const kind of ['checkin', 'audit', 'talk', 'interactive']) assert.equal(decide({ kind }), null, kind);
  for (const spec of [{ stage: 'MERGE' }, { role: 'helper' }, { stage: '' }, { lock: false }, { brief: '' }, { worktree: '' },
    ...['resumeSid', 'session_id', 'parent', 'resumeOf', 'resumes', 'fallbackOf', 'limitFallback', 'requeueOf', 'nudge', 'slopOf', 'dodOf', 'critique', 'adopt'].map(k => ({ [k]: 1 }))])
    assert.equal(decide(spec), null, JSON.stringify(spec));
  for (const data of [{ session_id: 'preallocated' }, { base: '' }]) assert.equal(decide({}, {}, { start: { ...start, data: { ...start.data, ...data } } }), null);
});

test('no turn, session, contradictory Git evidence, classification failure or interrupted exit slips through', () => {
  for (const outcome of ['auth', 'limit', 'stopped', 'no-result', 'nudged', 'handoff', 'done']) assert.equal(decide({}, { outcome }), null);
  for (const end of [{ exit: 0 }, { exit: null }, { exit: 143 }, { pid: null }, { head: 'b'.repeat(40) }, { branch: undefined },
    { dirty: undefined }, { dirty: { files: 1, untracked: 0 } }, { dirty: { files: 0, untracked: 1 } }, { own_diff: { added: 1 } },
    { usage: {} }, { tokens: 0 }, { cost_usd: 0 }, { turns: 1 }, { tool: 'read' }, { transcript: 'empty.jsonl' },
    ...['autofix', 'error', 'external_term', 'signal', 'capped', 'cutoff', 'swept', 'ctx_forced', 'paused', 'reap_error', 'session_id'].map(k => ({ [k]: 'x' }))])
    assert.equal(decide({}, end), null, JSON.stringify(end));
  for (const facts of [{ idle: false }, { classifierFailed: true }, { paused: true }, { start: { ...start, state: 'lost' } }, { start: { ...start, state: 'killed' } }])
    assert.equal(decide({}, {}, facts), null);
});

test('separate stderr is allowed; require an empty final, or a silent mixed stream; files veto even when invalid', () => {
  const state = mkTmp('norn-idle-'), run = 'RUN-1', dir = resultDir(state, run);
  fs.mkdirSync(dir, { recursive: true });
  const spec = { state, run, executor: 'plain', provider: { type: 'cli' }, final: path.join(state, 'final'), log: path.join(state, 'log'), notes: path.join(state, 'notes') };
  const idle = (stdout = 'final', before = 0, after = 0) => startupIdle(spec, { stdout, parse: stdout === 'final' ? 'none' : 'codex' }, T, before, after);
  fs.writeFileSync(spec.log, 'ready failed');
  assert.equal(idle(), false);
  fs.writeFileSync(spec.final, '');
  assert.equal(idle(), true);
  for (const [file, text] of [[spec.final, ' '], [spec.notes, ''], [path.join(dir, 'result.json'), '{'], [path.join(dir, 'result.json'), JSON.stringify({ run, outcome: 'done', at: iso(T) })], [path.join(dir, 'HANDOFF.md'), '']]) {
    fs.writeFileSync(file, text);
    fs.utimesSync(file, new Date(T), new Date(T));
    assert.equal(idle(), false, file);
    fs.unlinkSync(file); fs.writeFileSync(spec.final, '');
  }
  fs.mkdirSync(spec.notes); assert.equal(idle(), false, 'not a readable notes file'); fs.rmdirSync(spec.notes);
  fs.unlinkSync(spec.final);
  fs.writeFileSync(spec.log, '');
  assert.equal(idle('log'), true);
  assert.equal(idle('log', 1, 0), false);
  fs.writeFileSync(spec.log, 'x'); assert.equal(idle('log', 0, 1), false);
  const sid = '--------\nsession id: 11111111-2222-3333-4444-555555555555\n--------\n';
  fs.writeFileSync(spec.log, sid); assert.equal(idle('log', sid.length, sid.length), false, 'output-only id');
  const transcript = path.join(state, 'session.jsonl');
  for (const bytes of ['', 'growth']) {
    fs.appendFileSync(transcript, bytes); assert.equal(decide({}, { transcript }), null);
  }
});

const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
};
const item = (s, id) => loadState(s.state).items[id];
const queues = s => Object.values(loadState(s.state).items).filter(r => r.history[0].ev === 'queue');
const fill = (s, now) => fillQueue(s.state, { now, resources: () => ({ free_gb: 64, cpu_pct: 0 }) });
const calls = s => fs.readFileSync(s.counter, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x));
const text = file => fs.readFileSync(file, 'utf8');
function fixture(preset = false) {
  const home = mkTmp('norn-startup-'), state = path.join(home, 'state', 'demo'), worktree = path.join(home, 'wt');
  const f = name => path.join(home, name), brief = f('brief.md'), counter = f('calls'), locksDir = f('locks');
  for (const dir of [path.join(state, 'logs'), path.join(state, 'hb'), path.join(state, 'runs'), locksDir, worktree]) fs.mkdirSync(dir, { recursive: true });
  git(worktree, 'init', '-q', '-b', 'topic');
  fs.writeFileSync(path.join(worktree, 'a'), 'base\n'); git(worktree, 'add', 'a');
  git(worktree, '-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'base');
  fs.writeFileSync(brief, 'do this work\n'); fs.writeFileSync(counter, '');
  fs.writeFileSync(f('fake.js'), `const fs = require('fs'), calls = ${JSON.stringify(counter)};
const again = fs.statSync(calls).size > 0;
fs.appendFileSync(calls, JSON.stringify(process.argv.slice(2)) + '\\n');
if (again && ${preset}) {
  fs.mkdirSync(process.env.META_RESULT_DIR, {recursive:true});
  fs.writeFileSync(process.env.META_RESULT, JSON.stringify({run:process.env.META_RUN_ID, outcome:'done', at:new Date().toISOString()}));
} else { console.error('service did not become ready'); process.exitCode = 1; }`);
  const win = process.platform === 'win32', shim = f(win ? 'fake.cmd' : 'fake').replace(/\\/g, '/');
  fs.writeFileSync(shim, win ? '@ECHO off\r\nnode "%dp0%\\fake.js" %*\r\n' : `#!/bin/sh\nexec "${process.execPath}" "${f('fake.js')}" "$@"\n`, { mode: 0o755 });
  // The preset's exit watch spawns the executable itself. Give it node directly, not a Windows shell command.
  const p = presetFor('grok'), exe = preset ? process.execPath : shim;
  const provider = preset ? { preset: 'grok', ...p, exe, args: [f('fake.js'), ...p.args] } : { type: 'cli', exe, brief: 'file', args: ['{brief}'], modes: { run: { access: 'write', args: [] } } };
  return { ...job, state, worktree, locksDir, brief, counter, provider, exe, executor: preset ? 'grok' : 'mine', project: 'demo',
    env: { USERPROFILE: home, HOME: home, META_ROOT: home }, priority: 'P1', budget_file: f('budget.json'), paused: [f('PAUSED')],
    notes: f('notes.md'), ledger: f('ledger'), model: 'mock', effort: 'high', hbMs: 150, staleMs: 60000,
    policy: { trigger_on_exit: false, auto_resume_max: 0, fill: FILL_DEFAULTS, slop: { enabled: false } }, log: f('first.log'), final: f('first.final') };
}
function begin(s) {
  const data = { ...job, worktree: s.worktree, brief: s.brief, executor: s.executor, base: git(s.worktree, 'rev-parse', 'HEAD') };
  s.run = record(s.state, { kind: 'run', by: 'launcher', ev: 'start', data }, { now: () => new Date(T) }).id;
}
function first(s) {
  begin(s);
  const file = path.join(s.state, 'runs', s.run + '.spec.json'), clock = path.join(s.state, 'clock.mjs');
  fs.writeFileSync(file, JSON.stringify(s));
  fs.writeFileSync(clock, `Date.now = () => ${T + 60000};`);
  const sup = fileURLToPath(new URL('../engine/lib/supervisor.mjs', import.meta.url));
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(clock).href, sup, file], { cwd: s.worktree, env: { ...process.env, ...s.env }, timeout: 60000, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(calls(s).length, 1, text(s.log)); assert.match(text(s.log), /service did not become ready/);
  const it = item(s, s.run);
  assert.equal(it.end.outcome, 'crash'); assert.equal(it.end.exit, 1);
  assert.deepEqual(it.end.startup_crash, { elapsed_ms: 60000, verdict: 'eligible' }, text(s.log));
  const [q] = queues(s);
  assert.equal(q.data.requeue_of, s.run); assert.equal(q.data.not_before, iso(T + 120000));
  assert.equal(it.review.routine, 'startup_retry'); assert.deepEqual(it.review.refs, [q.id]); assert.equal(it.resume, undefined);
  return q.id;
}

for (const preset of [true, false]) test(preset ? 'preset: second invocation succeeds with one review and ledger line' : 'hand-written: replacement, reload and repeated fills stop at two failures', async () => {
  const s = fixture(preset), due = T + 120000;
  let q = first(s);
  if (!preset) {
    q = requeueRun({ state: s.state, run: q, by: 'controller', why: 'same retry', notBefore: null }).next;
    assert.equal(item(s, q).data.not_before, iso(due));
  }
  assert.deepEqual(fill(s, due - 1), []);
  fs.writeFileSync(s.paused[0], ''); assert.deepEqual(fill(s, due), []); fs.unlinkSync(s.paused[0]);
  fs.writeFileSync(s.budget_file, '{'); assert.deepEqual(fill(s, due), []); fs.writeFileSync(s.budget_file, '{}');
  const lock = acquireLock(s.locksDir, s.worktree, { run: 'other', staleMs: 60000 });
  try { assert.deepEqual(fill(s, due), []); } finally { lock.release(); }
  assert.deepEqual(fillQueue(s.state, { now: due, resources: () => ({ free_gb: 0, cpu_pct: 99 }) }), []);
  assert.equal(calls(s).length, 1);
  const [row] = fill(s, due);
  assert.ok(row, JSON.stringify(item(s, q)));
  const get = () => item(s, row.next);
  await waitFor(() => settled(get()), { producer: supervisorAlive(s.state, get), what: 'retry ended' });
  const next = get();
  assert.equal(item(s, q).fill.next, next.id); assert.equal(next.data.from_queue, q); assert.equal(next.data.requeue_of, s.run);
  assert.equal(next.data.brief, s.brief); assert.equal(next.data.priority, s.priority); assert.equal(next.data.resumes, 0);
  assert.equal(next.data.resume_of, undefined); assert.equal(next.resume, undefined); assert.equal(next.data.base, item(s, s.run).data.base);
  assert.equal(next.end.outcome, preset ? 'done' : 'crash', text(next.data.log));
  if (!preset) {
    assert.equal(next.end.startup_crash.verdict, 'exhausted'); assert.equal(next.review, undefined);
    assert.match(text(next.data.log), /exhausted/);
  }
  queueStartupRetry(s, T + 60000, () => {});
  assert.deepEqual(fill(s, due + 600000), []); assert.equal(calls(s).length, 2);
  assert.doesNotMatch(JSON.stringify(calls(s)[1]), /resume/i);
  assert.equal(text(s.ledger).trim().split('\n').length, 1); assert.match(text(s.ledger), new RegExp(`${s.run}.*retry 1/1`));
  assert.ok(!Object.values(loadState(s.state).items).some(r => r.kind === 'question'));
});

function ended(s, extra = {}) {
  begin(s);
  const data = { ...clean, head: item(s, s.run).data.base, startup_crash: { elapsed_ms: 60000, verdict: 'eligible' }, ...extra };
  record(s.state, { kind: 'run', ev: 'end', id: s.run, by: 'launcher', data });
}
test('reservation is atomic even without a review, after withdrawal, and on a failed ledger append', () => {
  const s = fixture(), log = [], retry = () => queueStartupRetry(s, T + 60000, m => log.push(m), () => { throw Error('review unavailable'); });
  ended(s); retry();
  const [q] = queues(s); assert.ok(log.some(m => m.includes('review unavailable')));
  const data = q.data;
  const race = () => record(s.state, { kind: 'run', by: 'launcher', ev: 'queue', data });
  assert.throws(race, /reserv|retry/i);
  record(s.state, { kind: 'run', by: 'launcher', ev: 'withdraw', id: q.id, data: { why: 'cancelled' } });
  retry(); assert.throws(race, /reserv|retry/i); assert.equal(queues(s).length, 1);
  assert.equal(text(s.ledger).trim().split('\n').length, 1);
  const b = fixture(); ended(b); fs.mkdirSync(b.ledger);
  for (let i = 0; i < 2; i++) queueStartupRetry(b, T + 60000, m => log.push(m));
  assert.ok(log.some(m => /ledger.*failed/i.test(m))); assert.equal(queues(b).length, 1);
});

test('failed enqueue, swept, reviewed or superseded end never receives a success line', () => {
  for (const mode of ['missing', 'swept', 'reviewed', 'newer']) {
    const s = fixture(); ended(s, mode === 'swept' ? { swept: true } : {});
    if (mode === 'missing') fs.unlinkSync(s.brief);
    if (mode === 'reviewed') record(s.state, { kind: 'run', ev: 'review', id: s.run, by: 'launcher', data: { refs: [] } });
    if (mode === 'newer') record(s.state, { kind: 'run', ev: 'start', by: 'launcher', data: job });
    const log = []; queueStartupRetry(s, T + 60000, m => log.push(m));
    assert.equal(queues(s).length, 0); assert.equal(fs.existsSync(s.ledger), false);
    if (mode !== 'reviewed') assert.equal(item(s, s.run).review, undefined);
    if (mode === 'missing') assert.match(log.join(' '), /brief/);
  }
});
