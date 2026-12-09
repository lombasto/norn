// RM-b-87 S10 (solve-shack 2026-12-03: view3d-wgpu-plan S4 ran on claude-fable-5-2 high as RUN-580 / 596 / 599; DEC-73 withdrew
// RUN-599 and the stage came back as RUN-609 on claude-opus-5-5 medium): a stage queued again keeps the model / effort / agent it was
// given (model_from on the record), norn requeue carries them, and a queue on the policy default says so in words. Temp state + the
// fake executor (never a live state).
// reads: engine/lib/after.mjs, engine/lib/launchpolicy.mjs, engine/lib/executors.mjs, engine/lib/records.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fillQueue, readiness, fillLogFile, queueRun } from '../engine/lib/runs.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { runEnded, waitFor } from './helpers/wait.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');

function sandbox() {
  const t = mkTmp('meta-stage-model-');
  const d = { t, state: path.join(t, 'state', 'p'), wt: path.join(t, 'wt'), brief: path.join(t, 'brief.md'), project: path.join(t, 'project.json') };
  fs.mkdirSync(d.state, { recursive: true }); fs.mkdirSync(d.wt); fs.mkdirSync(path.join(t, 'local'));
  fs.writeFileSync(d.brief, 'mode: done\n');
  fs.writeFileSync(d.project, JSON.stringify({ schema: 1, name: 'p', title: 'P', root: t.replace(/\\/g, '/'), executors: { fake: {} }, policy: {} }));
  const env = { ...process.env, META_ROOT: t, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' };
  // norn run --after / requeue each spawn a detached `norn fill` (outside-kills S1, 011989ac); one still mid-pass holds queue.lock, so
  // the test's own fillQueue only flags queue.refill and returns [] (CI-47255526541, Windows). Their pids are kept: fillersGone waits them out.
  const fillers = [];
  d.norn = args => { const r = spawnSync(process.execPath, [META, ...args, '--project', d.project, '--state', d.state], { encoding: 'utf8', windowsHide: true, env }); const out = r.stdout.trim() + r.stderr.trim(); for (const m of out.matchAll(/norn fill pid (\d+)/g)) fillers.push(Number(m[1])); return { code: r.status, out }; };
  d.fillersGone = () => waitFor(() => fillers.every(pid => { try { process.kill(pid, 0); return false; } catch { return true; /* ESRCH: that filler is gone */ } }), { what: 'the detached norn fills exited' });
  d.queue = args => d.norn(['run', '--executor', 'fake', '--brief', d.brief, '--worktree', d.wt, '--no-tick', '--after', `run:${d.gate}:done`, ...args]);
  d.rec = (ev, data, id) => record(d.state, { kind: 'run', ev, id, by: 'launcher', data }, { views: false });
  // an earlier run of a stage that started and ended (no process)
  d.ran = (data, outcome = 'stopped') => { const id = d.rec('start', { kind: 'worker', executor: 'fake', worktree: d.wt, ...data }).id; d.rec('end', { exit: 0, outcome }, id); return id; };
  // a synthetic RUN the queued runs wait on; its end lets the fill start them
  d.gate = d.rec('start', { kind: 'worker', executor: 'fake', lane: 'gate', worktree: d.wt }).id;
  d.open = () => d.rec('end', { exit: 0, outcome: 'done' }, d.gate);
  d.data = id => loadState(d.state).items[id].data;
  d.spec = id => JSON.parse(fs.readFileSync(path.join(d.state, 'runs', id + '.queue.json'), 'utf8'));
  d.id = out => out.match(/QUEUED (RUN-\d+)/)?.[1];
  // PR #470 CI red (shard 2/3, Linux; not reproduced on Windows or WSL): a fill that started nothing says why - the walk's terms per
  // queued row, the queue lock's holder, the fillers' log - so the next red names its cause instead of 0 !== 1
  d.whyNot = () => { const read = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return '(none)'; } };
    return `rows: ${JSON.stringify(readiness(d.state, { resources: () => ({ free_gb: 64, cpu_pct: 0 }) }).map(r => ({ id: r.id, ready: r.ready, terms: r.terms })))}; queue.lock: ${read(path.join(d.state, 'queue.lock'))}; fill.log: ${read(fillLogFile(d.state))}`; };
  return d;
}

test('item 1: a stage queued again with no --model / --effort / --agent takes them from its newest earlier run (any end, done too), named as model_from; the fill keeps them', async () => {
  const d = sandbox();
  d.ran({ lane: 'v3d', stage: 'S4', model: 'm-old', effort: 'low' }, 'done');
  d.ran({ lane: 'v3d', stage: 'S3', model: 'm-s3', effort: 'low' });   // another stage of the lane: not this one's choice
  d.ran({ lane: 'other', stage: 'S4', model: 'm-other', effort: 'low' });   // the same stage name on another lane: neither
  const prev = d.ran({ lane: 'v3d', stage: 'S4', model: 'm-fable', effort: 'xhigh', agent: 'planner-a' }, 'handoff');
  const q = d.queue(['--lane', 'v3d', '--stage', 'S4', '--round', '1']);
  assert.equal(q.code, 0, q.out);
  const id = d.id(q.out), rec = d.data(id);
  assert.equal(rec.model, 'm-fable'); assert.equal(rec.effort, 'xhigh'); assert.equal(rec.agent, 'planner-a');
  assert.equal(rec.model_from, prev, 'the queue event names the run the choice came from');
  assert.match(q.out, new RegExp(`model: m-fable xhigh from ${prev} \\(S4's newest earlier run; no --model given\\)`));
  assert.deepEqual(d.spec(id).refill.explicit, { model: 'm-fable', effort: 'xhigh', agent: 'planner-a' }, 'kept as given: the fill never re-defaults it');
  await d.fillersGone();
  d.open();
  const filled = fillQueue(d.state, { resources: () => ({ free_gb: 64, cpu_pct: 0 }) });
  assert.equal(filled.length, 1, filled.length === 1 ? '' : d.whyNot());
  const started = d.data(filled[0].next);
  assert.equal(started.model, 'm-fable'); assert.equal(started.effort, 'xhigh'); assert.equal(started.agent, 'planner-a');
  await runEnded(d.state, filled[0].next);
});

test('item 1: a withdrawn queued run counts; given flags win (each part), and a --class takes its routing row, not the earlier run', () => {
  const d = sandbox();
  const first = d.id(d.queue(['--lane', 'v3d', '--stage', 'S4', '--model', 'm-fable', '--effort', 'high']).out);
  assert.equal(d.norn(['stop', first, '--as', 'controller', '--intent', 'withdrawn', '--why', 'DEC-73']).code, 0);
  const again = d.queue(['--lane', 'v3d', '--stage', 'S4']), a = d.data(d.id(again.out));
  assert.equal(a.model, 'm-fable'); assert.equal(a.effort, 'high'); assert.equal(a.model_from, first);
  assert.equal(d.norn(['stop', d.id(again.out), '--as', 'controller', '--intent', 'withdrawn', '--why', 'x']).code, 0);
  const given = d.queue(['--lane', 'v3d', '--stage', 'S4', '--model', 'm-new']), g = d.data(d.id(given.out));
  assert.equal(g.model, 'm-new', 'the flag wins'); assert.equal(g.effort, 'high', 'the part not given still comes from the earlier run');
  assert.match(given.out, new RegExp(`model: m-new high given \\(S4's earlier ${d.id(again.out)} ran m-fable high\\)`), 'a given model that differs from the stage\'s says so');
  assert.equal(d.norn(['stop', d.id(given.out), '--as', 'controller', '--intent', 'withdrawn', '--why', 'x']).code, 0);
  const cls = d.data(d.id(d.queue(['--lane', 'v3d', '--stage', 'S4', '--class', 'review']).out));
  assert.equal(cls.model_from, undefined, '--class names its own choice');
  assert.notEqual(cls.model, 'm-new');
});

test('item 2: norn requeue carries model, effort and agent (the same args), through the fill', async () => {
  const d = sandbox();
  const q = d.queue(['--lane', 'v3d', '--stage', 'S4', '--model', 'm-fable', '--effort', 'xhigh', '--agent', 'planner-a']);
  assert.equal(q.code, 0, q.out);
  const r = d.norn(['requeue', d.id(q.out), '--priority', 'P1', '--why', 'DEC-73', '--as', 'checkin']);
  assert.equal(r.code, 0, r.out);
  const next = r.out.match(/-> (RUN-\d+)/)[1], rec = d.data(next);
  assert.equal(rec.model, 'm-fable'); assert.equal(rec.effort, 'xhigh'); assert.equal(rec.agent, 'planner-a'); assert.equal(rec.replaces, d.id(q.out));
  assert.deepEqual(d.spec(next).refill.explicit, { model: 'm-fable', effort: 'xhigh', agent: 'planner-a' });
  await d.fillersGone();
  d.open();
  const filled = fillQueue(d.state, { resources: () => ({ free_gb: 64, cpu_pct: 0 }) });
  assert.equal(filled.length, 1, filled.length === 1 ? '' : d.whyNot());
  const started = d.data(filled[0].next);
  assert.equal(started.model, 'm-fable'); assert.equal(started.effort, 'xhigh'); assert.equal(started.agent, 'planner-a');
  await runEnded(d.state, filled[0].next);
});

test('item 3: a queue on the policy default says so in words; no model_from', () => {
  const d = sandbox();
  const q = d.queue(['--lane', 'v3d', '--stage', 'S4']);
  assert.equal(q.code, 0, q.out);
  assert.match(q.out, /model: default fake - \(no --model given\)/);
  assert.equal(d.data(d.id(q.out)).model_from, undefined);
});

// CI 48312508245 (ubuntu, item 2 rows: []): `norn run --after`'s detached filler was mid-walk when `norn requeue` queued the new row - the
// queue event was in runs.jsonl, its spec not yet written, and the walk withdrew the row as "queue spec missing". The same pass, run
// in-process at the moment the spec is written, finds the row with its spec or not at all: it stays queued
test('item 2 cause: a fill pass that runs while a queued row is written never sees the row without its spec (it stays queued)', () => {
  const d = sandbox(), budget_file = path.join(d.t, 'budget.json');
  fs.writeFileSync(budget_file, JSON.stringify({}));
  const write = fs.writeFileSync, passes = [];
  fs.writeFileSync = (f, ...a) => {
    if (!passes.length && String(f).endsWith('.queue.json')) passes.push(fillQueue(d.state, { resources: () => ({ free_gb: 64, cpu_pct: 0 }) }));
    return write(f, ...a);
  };
  let id;
  try { id = queueRun({ state: d.state, executor: 'fake', lane: 'v3d', stage: 'S4', brief: d.brief, worktree: d.wt, after: parseAfter(`run:${d.gate}:done`), policy: {}, tick: null, budget: {}, budget_file, locksDir: path.join(d.t, 'locks') }).run; }
  finally { fs.writeFileSync = write; }
  assert.equal(passes.length, 1, 'the pass ran while the row was written');
  const it = loadState(d.state).items[id];
  assert.equal(it.state, 'queued', `the row a fill walked mid-write: ${JSON.stringify(it.history.at(-1))}`);
});
