// work-order W3: a command that can make a queued run ready asks for a fill itself (fill requested: a detached norn fill), so the run
// starts with no tick and no hand `norn status` (fill.log, 28 Nov - 5 Dec: 15 starts by a hand status). Rows: `norn stop` of a running
// run, `rec answer` on a Q a queued run's after: names (none: no fill), `runs landed`, and a run Norn killed whose supervisor outlives the
// kill fills at its end. `collide allow` is in collide-door.test.mjs (its git fixture). Temp dirs only; the fake executor stands in for claude.
// reads: engine/bin/cmd/run.mjs, engine/bin/cmd/rec.mjs, engine/bin/cmd/ops.mjs, engine/bin/cmd/shared.mjs, engine/lib/supervisor.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startRun, queueRun } from '../engine/lib/runs.mjs';
import { fillQueue } from '../engine/lib/fill.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { settled, alive } from './helpers/settled.mjs';
import { fillers } from './helpers/fillers.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 30000) {
  const t0 = performance.now();   // monotonic: a wall-clock step never expires the deadline early
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}
function sandbox() {
  const t = mkTmp('meta-qfill-');
  const d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks']) fs.mkdirSync(d[k], { recursive: true });
  d.wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  d.brief = (body, name) => { const f = path.join(t, name); fs.writeFileSync(f, body); return f; };
  d.item = id => loadState(d.state).items[id];
  // one worker slot: a queued run waits for the slot or for its after:, never for anything the test does not release; a queued run
  // reads its budget FILE at fill (GAP-2)
  d.budget = path.join(t, 'budget.json'); fs.writeFileSync(d.budget, JSON.stringify({ max_claude_workers: 1 }));
  d.opts = (o = {}) => ({ state: d.state, locksDir: d.locks, executor: 'fake', worktree: d.wt(1), notes: d.notes, hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0, slop: { enabled: false } }, budget: { max_claude_workers: 1 }, budget_file: d.budget, tick: null, brief: d.brief('mode: done\n', 'done.md'), ...o });
  // the command's own fill is a detached norn fill: the test keeps it as a process (helpers/fillers.mjs: pid + start time) and waits for it to be gone (nothing outlives the test)
  d.fillers = fillers();
  const env = { ...process.env, META_HB_MS: '150', META_NO_TICK: '1', META_RUN_ID: '', META_ROLE: '', META_FILL_SAMPLE: '{"free_gb":64,"cpu_pct":0}' };
  d.cli = (...a) => { const x = spawnSync(process.execPath, [META, ...a, '--state', d.state], { env, encoding: 'utf8', windowsHide: true });
    d.fillers.keep(x.stdout); return { code: x.status, out: x.stdout, err: x.stderr }; };
  d.quiet = () => waitFor(() => !d.fillers.left().length);
  d.started = id => waitFor(() => d.item(id).fill?.next);
  d.ended = id => waitFor(() => { const it = d.item(id); return settled(it) && it; });
  return d;
}

test('startup retry: branch, HEAD, worktree and later stage work are rechecked before start; withdraw without cleanup', async () => {
  for (const change of ['branch', 'head', 'dirty', 'newer', 'unlocked']) {
    const d = sandbox(), o = d.opts({ lane: 'demo', stage: 'G1', lock: change !== 'unlocked' });
    const git = (...args) => {
      const r = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org', ...args], { cwd: o.worktree, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
    };
    git('init', '-q', '-b', 'topic'); git('commit', '--allow-empty', '-qm', 'base');
    const base = git('rev-parse', 'HEAD'), data = { kind: 'fake', lane: o.lane, stage: o.stage, worktree: o.worktree, brief: o.brief, base };
    const event = (ev, id, data) => record(d.state, { kind: 'run', by: 'launcher', ev, id, data });
    const crash = () => {
      const { id } = event('start', undefined, data);
      event('end', id, { outcome: 'crash', exit: 1, head: base, branch: 'topic', startup_crash: { elapsed_ms: 10, verdict: 'eligible' } });
      return id;
    };
    const q = queueRun({ ...o, requeueOf: crash(), notBefore: '2026-12-01T00:00:00Z' }).run;
    if (change === 'branch') git('branch', '-m', 'other');
    if (change === 'head') git('commit', '--allow-empty', '-qm', 'moved');
    if (change === 'dirty') fs.writeFileSync(path.join(o.worktree, 'mine'), 'keep me');
    if (change === 'newer') crash();
    const snapshot = () => git('status', '--porcelain=v2', '--branch'), before = snapshot();
    const started = fillQueue(d.state, { now: Date.parse('2026-12-01T00:00:00Z') });
    for (const row of started) await d.ended(row.next);
    assert.deepEqual(started, [], change);
    assert.match(d.item(q).withdraw.why, /retry/i); assert.equal(snapshot(), before);
    if (change === 'dirty') assert.equal(fs.readFileSync(path.join(o.worktree, 'mine'), 'utf8'), 'keep me');
  }
});

test('norn stop of a running run: the queued run behind its slot starts with no tick (fill requested)', async () => {
  const d = sandbox();
  const holder = startRun(d.opts({ lane: 'a', brief: d.brief('mode: sleep\nms: 60000\n', 'hold.md') })).run;
  const q = startRun(d.opts({ lane: 'b', worktree: d.wt(2), queue: true }));
  assert.ok(q.queued, 'the slot is full: queued');
  const s = d.cli('stop', holder, '--as', 'controller', '--intent', 'withdrawn', '--why', 'test', '--locks', d.locks);
  assert.equal(s.code, 0, s.out + s.err);
  assert.match(s.out, new RegExp(`${holder} killed: withdrawn for good\\n.*fill requested: norn fill pid \\d+`));
  await d.ended(await d.started(q.run));
  await d.quiet();
});

test('rec answer: a Q a queued run waits on fills (the run starts); a Q nobody waits on asks for no fill', async () => {
  const d = sandbox();
  const Q = () => record(d.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'pick', lane: 'a', options: [{ key: 'a', text: 'A' }], blocks: [] } }, { views: false }).id;
  const lone = Q(), q = Q();
  const r = queueRun(d.opts({ lane: 'a', after: parseAfter(`q:${q}`) })).run;
  const no = d.cli('rec', 'answer', lone, '--choice', 'a', '--text', 'a', '--via', 'chat', '--as', 'owner');
  assert.equal(no.code, 0, no.out + no.err);
  assert.doesNotMatch(no.out, /fill requested/, 'no queued run names it');
  const yes = d.cli('rec', 'answer', q, '--choice', 'a', '--text', 'a', '--via', 'chat', '--as', 'owner');
  assert.equal(yes.code, 0, yes.out + yes.err);
  assert.match(yes.out, /fill requested: norn fill pid \d+/);
  await d.ended(await d.started(r));
  await d.quiet();
});

test('runs landed: a queued run after run:X:merged starts on the ruling (fill requested)', async () => {
  const d = sandbox();
  const x = record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x', stage: 'S1', worktree: d.wt(9) } }, { views: false }).id;
  record(d.state, { kind: 'run', ev: 'end', id: x, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false });
  const r = queueRun(d.opts({ lane: 'y', after: parseAfter(`run:${x}:merged`) })).run;
  const l = d.cli('runs', 'landed', x, '--why', 'DEC-1 merged by hand', '--as', 'checkin');
  assert.equal(l.code, 0, l.out + l.err);
  assert.match(l.out, /fill requested: norn fill pid \d+/);
  await d.ended(await d.started(r));
  await d.quiet();
});

test('a run Norn killed whose supervisor outlives the kill fills at its supervisor\'s end', async () => {
  const d = sandbox(), release = path.join(d.t, 'release');
  const h = startRun(d.opts({ lane: 'a', brief: d.brief(`mode: done\nuntil: ${release}\n`, 'hold.md') }));
  const q = startRun(d.opts({ lane: 'b', worktree: d.wt(2), queue: true }));
  assert.ok(q.queued, 'the slot is full: queued');
  // the kill is recorded, its tree kill missed the supervisor (the dashboard's stop, a kill that lost the race): the supervisor's
  // end finds the run killed, records no end and leaves the cleanup to the stop - but the slot is free, so it fills
  record(d.state, { kind: 'run', ev: 'kill', id: h.run, by: 'controller', data: { intent: { kind: 'withdrawn' }, why: 'test' } }, { views: false });
  fs.writeFileSync(release, '');
  await waitFor(() => !alive(h.pid));
  assert.ok(d.item(q.run).fill?.next, `${q.run} started by the killed run's supervisor`);
  await d.ended(d.item(q.run).fill.next);
});
