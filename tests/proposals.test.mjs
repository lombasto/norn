// RM-28 S1: a finished planner run = a proposal (proposals.mjs) - its summary, plan path and stages from the notes folder; each stage
// ruled queue / later / drop by `norn proposal rule`: one decision each, queue = a queued run of the brief linked to the roadmap item,
// later = a child roadmap item (horizon next), drop = the decision only; a ruled or launched stage leaves the open list.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { proposalsOf, summaryOf, briefTitle, openStage, queueArgv, tickProposals, stalledPlans, pickDecision } from '../engine/lib/proposals.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { loadRoadmap } from '../engine/lib/roadmap.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { queuedRun } from './helpers/run-result.mjs';

const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const READY = '\nScope: engine/lib/**\nTests: tests/x.test.mjs\nDone: it works.\n';
const NOTES = `# sizing / plan (RUN-1)\n\nDesign run.\n\n## Summary for the owner (10 lines)\n\n${Array.from({ length: 12 }, (_, i) => `${i + 1}. point ${i + 1}`).join('\n')}\n\n## Checked\n\n- x\n\n## DONE\n`;

/** a state with one planner run that ended DONE (notes folder: NOTES.md, SIZING.md, brief-S1..S3) + a theme and an item linking its lane */
function fixture({ outcome = 'done', agent = 'planner', item = true, executor = 'fake' } = {}) {
  const root = mkTmp('proposals-'), state = path.join(root, 'state'), notesDir = path.join(state, 'notes', 'sizing'), wt = path.join(root, 'wt');
  fs.mkdirSync(notesDir, { recursive: true }); fs.mkdirSync(wt, { recursive: true });
  fs.writeFileSync(path.join(notesDir, 'NOTES.md'), NOTES.replace('Design run.', 'Design run. Plan: `SIZING.md`.'));
  fs.writeFileSync(path.join(notesDir, 'SIZING.md'), '# the plan\n');
  for (const [k, t] of [['S1', 'record the marks'], ['S2', 'show the verdict'], ['S10', 'split lanes']]) fs.writeFileSync(path.join(notesDir, `brief-${k}.md`), `# sizing / ${k}: ${t} (roadmap RM-2)\n${READY}`);
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor, lane: 'sizing', stage: 'plan', agent, worktree: wt, brief: path.join(state, 'b.md'), notes: path.join(notesDir, 'NOTES.md') } });
  record(state, { kind: 'run', ev: 'end', id: 'RUN-1', by: 'launcher', data: { exit: 0, outcome } });
  if (item) {
    record(state, { kind: 'item', ev: 'create', by: 'owner', data: { kind: 'theme', title: 'Engine' } }, { views: false });
    record(state, { kind: 'item', ev: 'create', by: 'owner', data: { kind: 'item', title: 'Sizing', parent: 'RM-1', horizon: 'now', links: ['lane:sizing'] } }, { views: false });
  }
  return { root, state, notesDir, wt };
}
const props = (state, o) => proposalsOf(loadState(state).items, loadRoadmap(state), o);
const norn = (args, root) => spawnSync(process.execPath, [NORN, ...args], { encoding: 'utf8', env: { ...process.env, META_ROOT: root, META_STATE: '', META_PROJECT: '' } });

test('summaryOf: the lines under the summary heading, at most 10; none without one. briefTitle: the words after "S<n>:"', () => {
  assert.deepEqual(summaryOf(NOTES), Array.from({ length: 10 }, (_, i) => `${i + 1}. point ${i + 1}`));
  assert.deepEqual(summaryOf('# x\n\n## Findings\n\n- a\n'), []);
  assert.equal(briefTitle('# sizing / S3: one resolver (roadmap RM-25)\n\nbody'), 'one resolver (roadmap RM-25)');
  assert.equal(briefTitle('no heading'), '');
});

test('proposalsOf: a planner DONE with briefs = one proposal (summary, plan first, stages in number order, the lane item); others none', () => {
  const { state, notesDir } = fixture();
  const [p, ...rest] = props(state);
  assert.equal(rest.length, 0);
  assert.equal(p.run, 'RUN-1'); assert.equal(p.lane, 'sizing'); assert.equal(p.item, 'RM-2'); assert.equal(p.summary.length, 10); assert.equal(p.open, 3);
  assert.deepEqual(p.plans, [path.join(notesDir, 'SIZING.md').replace(/\\/g, '/')]);
  assert.deepEqual(p.stages.map(s => [s.key, s.title, s.state]), [['S1', 'record the marks (roadmap RM-2)', 'open'], ['S2', 'show the verdict (roadmap RM-2)', 'open'], ['S10', 'split lanes (roadmap RM-2)', 'open']]);
  for (const o of [{ outcome: 'stopped' }, { agent: 'implementer' }]) assert.deepEqual(props(fixture(o).state), [], JSON.stringify(o));
  const e = fixture(); for (const f of fs.readdirSync(e.notesDir).filter(x => x.startsWith('brief-'))) fs.unlinkSync(path.join(e.notesDir, f));
  assert.deepEqual(props(e.state), [], 'no brief = no proposal');
});

test('a stage a run was already launched from (the check-in did it by hand) is "launched", not open', () => {
  const { state, notesDir, wt } = fixture();
  record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sizing', stage: 'S1', worktree: wt, brief: path.join(notesDir, 'brief-S1.md') } });
  const [p] = props(state);
  assert.deepEqual(p.stages.map(s => s.state), ['launched', 'open', 'open']);
  assert.equal(p.stages[0].ref, 'RUN-2');
  assert.match(openStage(props(state), 'RUN-1', 's1').why, /decided already: launched -> RUN-2/);
  assert.deepEqual(queueArgv(p, p.stages[1]).slice(0, 9), ['run', '--queue', '--executor', 'fake', '--lane', 'sizing', '--stage', 'S2', '--brief']);
});

test('norn proposal rule queue in a home: the queued RUN-b-n is read, the decision written (L-02)', () => {
  const { root, state } = fixture();
  fs.writeFileSync(path.join(state, 'home.json'), JSON.stringify({ id: 'b', bare_home: 'a' }) + '\n');
  const r = norn(['proposal', 'rule', 'RUN-1', 'S1', 'queue', '--state', state, '--as', 'dashboard'], root);
  assert.equal(r.status, 0, r.stderr + r.stdout); assert.match(r.stdout, /RUN-1 S1: queue -> RUN-b-\d+/);
});

test('norn proposal rule: queue = a queued run of the brief (--item) + a decision; later = a child item horizon next; drop = a decision', () => {
  const { root, state, notesDir } = fixture();
  let r = norn(['proposal', 'rule', 'RUN-1', 'S1', 'queue', '--state', state, '--as', 'dashboard'], root);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /(QUEUED|STARTED) RUN-2 lane sizing/, 'queued; the fill starts it at once when a slot is free'); assert.match(r.stdout, /DEC-1 RUN-1 S1: queue -> RUN-2/);
  const s = loadState(state), q = s.items['RUN-2'], d = s.items['DEC-1'];
  assert.ok(['queued', 'running', 'exited'].includes(q.state), q.state); assert.equal(q.data.stage, 'S1'); assert.equal(q.data.lane, 'sizing');
  assert.equal(q.data.plan_stage, 'RUN-1:S1', 'queueArgv passes --plan-stage; the run keeps it when the fill starts it');
  assert.equal(path.resolve(q.data.brief), path.resolve(notesDir, 'brief-S1.md'));
  assert.equal(path.resolve(q.data.notes), path.resolve(notesDir, 'NOTES-S1.md'));
  assert.ok(loadRoadmap(state).items['RM-2'].links.includes('run:RUN-2'), '--item links the run to the roadmap item');
  assert.deepEqual([d.by, d.data.proposal, d.data.stage, d.data.pick, d.data.run], ['dashboard', 'RUN-1', 'S1', 'queue', 'RUN-2']);

  r = norn(['proposal', 'rule', 'RUN-1', 'S2', 'later', '--state', state, '--as', 'owner'], root);
  assert.equal(r.status, 0, r.stderr);
  const it = loadRoadmap(state).items['RM-3'];
  assert.deepEqual([it.kind, it.parent, it.horizon, it.title], ['item', 'RM-2', 'next', 'sizing S2: show the verdict (roadmap RM-2)']);
  assert.deepEqual(it.links, ['doc:' + path.join(notesDir, 'brief-S2.md').replace(/\\/g, '/')]);
  assert.deepEqual(loadState(state).items['DEC-2'].data.item, 'RM-3');

  r = norn(['proposal', 'rule', 'RUN-1', 'S10', 'drop', '--state', state, '--as', 'owner'], root);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(loadState(state).items['DEC-3'].data.pick, 'drop');
  assert.deepEqual(props(state), [], 'every stage ruled: the proposal leaves the open list');
  assert.deepEqual(props(state, { all: true })[0].stages.map(x => [x.state, x.ref]), [['queue', 'RUN-2'], ['later', 'RM-3'], ['drop', null]]);

  r = norn(['proposal', 'rule', 'RUN-1', 'S1', 'drop', '--state', state, '--as', 'owner'], root);
  assert.equal(r.status, 2); assert.match(r.stderr, /decided already: queue \(DEC-1\) -> RUN-2/);
  r = norn(['proposal', 'list', '--state', state], root);
  assert.equal(r.status, 0); assert.equal(r.stdout.trim(), 'no open proposal');
});

test('norn proposal rule refuses: later with no roadmap item, a launch the launcher refuses (nothing recorded), no role, a bad pick', () => {
  const { root, state } = fixture({ item: false, executor: 'nosuch' });
  let r = norn(['proposal', 'rule', 'RUN-1', 'S1', 'later', '--state', state, '--as', 'owner'], root);
  assert.equal(r.status, 2); assert.match(r.stderr, /no open roadmap item/);
  r = norn(['proposal', 'rule', 'RUN-1', 'S2', 'queue', '--state', state, '--as', 'owner'], root);
  assert.equal(r.status, 2); assert.match(r.stderr, /nosuch[\s\S]*launch was refused \(exit 2\); nothing recorded/);
  assert.deepEqual(Object.values(loadState(state).items).filter(i => i.kind === 'decision'), []);
  r = norn(['proposal', 'rule', 'RUN-1', 'S1', 'drop', '--state', state], root);
  assert.equal(r.status, 2); assert.match(r.stderr, /no role/);
  r = norn(['proposal', 'rule', 'RUN-1', 'S1', 'maybe', '--state', state, '--as', 'owner'], root);
  assert.equal(r.status, 2); assert.match(r.stderr, /queue\|later\|drop/);
  r = norn(['proposal', 'list', '--state', state, '--json'], root);
  assert.equal(JSON.parse(r.stdout)[0].open, 3);
});

test('tickProposals: the queued run of a home (QUEUED RUN-b-2) reads as queued, not refused (L-02)', () => {
  const { state } = fixture();
  if (!loadState(state).items['L:sizing']) record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'sizing' } });
  const [x] = tickProposals(state, loadState(state).items, loadRoadmap(state), { cli: () => (queuedRun('RUN-b-2')) });
  assert.equal(x.act, 'queued'); assert.match(x.note, /^RUN-b-2 launches brief-S1\.md/);
});

// norn, 2 and 3 December: 9 plan stages read "refused - norn run --queue exit 1:"; 8 of them had been queued or started, their child cut off after it wrote the record
test('tickProposals: a start whose answer never came is read from the log: the run it recorded, else the words the child left', () => {
  const { state } = fixture(), late = { code: 1, stdout: '', out: 'norn run had no answer after 300 s: stopped' };
  if (!loadState(state).items['L:sizing']) record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'sizing' } });
  const tick = cli => tickProposals(state, loadState(state).items, loadRoadmap(state), { cli })[0];
  assert.deepEqual([tick(() => late).act, tick(() => late).note], ['refused', 'norn run --queue exit 1: norn run had no answer after 300 s: stopped'], 'nothing recorded since the call (the planner run of the lane is older, and has no such stage)');
  let made = null;
  const got = tick(args => { const at = f => args[args.indexOf(f) + 1]; made = record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: at('--lane'), stage: at('--stage'), brief: at('--brief') } }).id; return late; });
  assert.equal(got.act, 'queued'); assert.ok(got.note.startsWith(`${made} launches `), got.note);
});

test('tickProposals: an active idle lane gets its first open stage queued (no card); then one at a time; a parked lane or a dry tick queues nothing', () => {
  const { state, notesDir, wt } = fixture();
  if (!loadState(state).items['L:sizing']) record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'sizing' } });
  const calls = [], cli = args => { calls.push(args); const n = 2 + calls.length - 1;
    record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sizing', stage: args[args.indexOf('--stage') + 1], worktree: wt, brief: args[args.indexOf('--brief') + 1] } });
    return queuedRun(`RUN-${n}`); };
  const tick = o => tickProposals(state, loadState(state).items, loadRoadmap(state), { cli, ...o });
  assert.deepEqual(tick({ dry: true }).map(x => [x.stage, x.act]), [['S1', 'queued']]); assert.equal(calls.length, 0, 'a dry tick calls nothing');
  const [x] = tick();
  assert.deepEqual([x.lane, x.run, x.stage, x.act], ['sizing', 'RUN-1', 'S1', 'queued']); assert.match(x.note, /RUN-2 launches brief-S1\.md/);
  assert.deepEqual(calls[0].slice(0, 8), ['run', '--queue', '--executor', 'fake', '--lane', 'sizing', '--stage', 'S1']); assert.deepEqual(calls[0].slice(-3), ['--state', state, '--json']);
  assert.equal(path.resolve(calls[0][calls[0].indexOf('--brief') + 1]), path.resolve(notesDir, 'brief-S1.md'));
  assert.deepEqual(tick(), [], 'RUN-2 is live on the lane: S2 waits');
  record(state, { kind: 'run', ev: 'end', id: 'RUN-2', by: 'launcher', data: { exit: 0, outcome: 'done' } });
  assert.deepEqual(props(state)[0].stages.map(s => s.state), ['launched', 'open', 'open']);
  assert.deepEqual(tick().map(y => y.stage), ['S2'], 'the lane is idle again: the next stage, in number order');
  record(state, { kind: 'run', ev: 'end', id: 'RUN-3', by: 'launcher', data: { exit: 0, outcome: 'done' } });
  record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sizing', stage: 'S10', worktree: wt, brief: path.join(notesDir, 'brief-S10.md') } });
  record(state, { kind: 'run', ev: 'withdraw', id: 'RUN-4', by: 'owner', data: { why: 'not this one' } });
  assert.deepEqual(tick(), [], 'a withdrawn stage run holds the plan: never re-queued by the tick');
  const p = fixture(); record(p.state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'sizing' } }); record(p.state, { kind: 'lane', ev: 'park', id: 'L:sizing', by: 'checkin', data: { why: 'held' } });
  assert.deepEqual(tickProposals(p.state, loadState(p.state).items, loadRoadmap(p.state), { cli: () => assert.fail('a parked lane queues nothing') }), []);
  const r = tickProposals(fixture().state, {}, { items: {} }, { cli }); assert.deepEqual(r, [], 'no planner run: nothing');
});

test('tickProposals: a held lane (norn lane claim) queues nothing, not even a dry row; once released its first open stage is queued (b86 gap 4)', () => {
  const { state } = fixture(), calls = [], cli = args => { calls.push(args); return queuedRun('RUN-2'); };
  record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'sizing' } });
  record(state, { kind: 'lane', ev: 'claim', id: 'L:sizing', by: 'controller', data: { until: new Date(Date.now() + 3600e3).toISOString(), why: 'x' } });
  const tick = o => tickProposals(state, loadState(state).items, loadRoadmap(state), { cli, ...o });
  assert.deepEqual(tick(), [], 'held: nothing queued, nothing returned'); assert.deepEqual(tick({ dry: true }), [], 'held: no dry row either'); assert.equal(calls.length, 0);
  record(state, { kind: 'lane', ev: 'release', id: 'L:sizing', by: 'controller', data: {} });
  const [x] = tick(); assert.deepEqual([x.stage, x.act], ['S1', 'queued']); assert.equal(calls.length, 1);
});

test('a run of a copied stage brief in another lane with plan_stage RUN-1:S1 launches S1: the tick queues S2; queueArgv passes --plan-stage (b86 gap 4A)', () => {
  const { state, wt, root } = fixture(), copy = path.join(root, 'copy-S1.md'), calls = [];
  fs.writeFileSync(copy, '# a copy\n' + READY);
  record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'sizing' } });
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'other', stage: 'S1', worktree: wt, brief: copy, plan_stage: 'RUN-1:S1' } });
  record(state, { kind: 'run', ev: 'end', id: 'RUN-2', by: 'launcher', data: { exit: 0, outcome: 'done' } });
  const [p] = props(state);
  assert.deepEqual(p.stages.map(s => [s.state, s.ref ?? null]), [['launched', 'RUN-2'], ['open', null], ['open', null]]);
  const tick = tickProposals(state, loadState(state).items, loadRoadmap(state), { cli: args => { calls.push(args); return queuedRun('RUN-3'); } });
  assert.deepEqual(tick.map(x => x.stage), ['S2']);
  const a = queueArgv(p, p.stages[1]); assert.equal(a[a.indexOf('--plan-stage') + 1], 'RUN-1:S2'); assert.deepEqual(calls[0].slice(calls[0].indexOf('--plan-stage'), calls[0].indexOf('--plan-stage') + 2), ['--plan-stage', 'RUN-1:S2']);
  const w = fixture(); record(w.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'other', stage: 'S1', worktree: w.wt, brief: copy, plan_stage: 'RUN-1:S1' } });
  record(w.state, { kind: 'run', ev: 'withdraw', id: 'RUN-2', by: 'owner', data: { why: 'no' } });
  assert.equal(props(w.state)[0].stages[0].state, 'open', 'a withdrawn run does not launch the stage');
});

test('norn run --plan-stage: a bad form is a usage error (exit 2), nothing recorded', () => {
  const { root, state, notesDir } = fixture();
  const r = norn(['run', '--executor', 'fake', '--lane', 'other', '--brief', path.join(notesDir, 'brief-S1.md'), '--queue', '--plan-stage', 'nonsense', '--state', state], root);
  assert.equal(r.status, 2, r.stderr + r.stdout); assert.match(r.stderr, /--plan-stage/);
  assert.equal(loadState(state).items['RUN-2'], undefined);
});

// stalled-plan S1 (DEC-a-679): an open stage of an active lane's plan that nothing queued for policy.plans.stall_hours is a digest row
const H = 3600e3, lane = state => { if (!loadState(state).items['L:sizing']) record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'sizing' } }); };
const stalls = (state, h, o = {}) => stalledPlans(state, loadState(state).items, loadRoadmap(state), { now: Date.parse(loadState(state).items['RUN-1'].updated) + h * H, stallH: 24, ...o });

test('stalledPlans: an active lane with a planner DONE and no run past stallH = one row (the first open stage, the plan, the last end, the command)', () => {
  const { state, notesDir } = fixture(); lane(state);
  const endAt = loadState(state).items['RUN-1'].updated;
  assert.deepEqual(stalls(state, 30), [{ id: 'RUN-1/S1', run: 'RUN-1', lane: 'sizing', stage: 'S1', title: 'record the marks (roadmap RM-2)', plan: path.join(notesDir, 'SIZING.md').replace(/\\/g, '/'),
    last: { run: 'RUN-1', at: endAt }, held: null, since: endAt, hours: 30, cmd: 'norn proposal rule RUN-1 S1 queue' }]);
  assert.deepEqual(stalls(state, 10), [], 'not yet past stallH');
});

test('stalledPlans: no row while a run is queued, claimed or running on the lane, the lane is parked, archived or held, the stage is picked or launched', () => {
  const busy = fixture(); lane(busy.state);
  record(busy.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sizing', stage: 'x', worktree: busy.wt, brief: path.join(busy.state, 'x.md') } });
  assert.deepEqual(stalls(busy.state, 30), [], 'queued');
  record(busy.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sizing', stage: 'y', worktree: busy.wt, brief: path.join(busy.state, 'y.md') } });
  record(busy.state, { kind: 'run', ev: 'withdraw', id: 'RUN-2', by: 'owner', data: { why: 'not now' } });
  assert.deepEqual(stalls(busy.state, 30), [], 'running');
  // RUN-1 ended with no scan read after it: its work is not checked against git, so only the owner's override archives the lane (records.mjs archiveGuard)
  for (const [ev, by, data] of [['park', 'checkin', { why: 'wait' }], ['archive', 'owner', { override: 'wait' }]]) { const f = fixture(); lane(f.state); record(f.state, { kind: 'lane', ev, id: 'L:sizing', by, data }); assert.deepEqual(stalls(f.state, 30), [], ev); }
  const held = fixture(); lane(held.state);
  record(held.state, { kind: 'lane', ev: 'claim', id: 'L:sizing', by: 'controller', data: { until: new Date(Date.now() + 100 * H).toISOString(), why: 'the chat works on it' } });
  assert.deepEqual(stalls(held.state, 30), [], 'held by the controller');
  for (const pick of ['later', 'drop']) {
    const f = fixture(); lane(f.state); const [p] = props(f.state);
    for (const s of p.stages) record(f.state, pickDecision(p, s, pick, 'owner'));
    assert.deepEqual(stalls(f.state, 30), [], pick);
  }
  const l = fixture(); lane(l.state);
  record(l.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'other', stage: 'S1', worktree: l.wt, brief: path.join(l.notesDir, 'brief-S1.md') } });
  assert.deepEqual(stalls(l.state, 30).map(r => r.stage), ['S2'], 'a run launched from the S1 brief: S1 is no longer the open stage');
});

test('stalledPlans: a withdrawn run on the stage brief is the held-by; since = the newest of the planner end, the lane runs and that withdraw', () => {
  const { state, notesDir, wt } = fixture(); lane(state);
  const t1 = Date.parse(loadState(state).items['RUN-1'].updated);
  record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sizing', stage: 'S1', worktree: wt, brief: path.join(notesDir, 'brief-S1.md') } }, { now: () => new Date(t1 + 19 * H) });
  record(state, { kind: 'run', ev: 'withdraw', id: 'RUN-2', by: 'owner', data: { why: 'brief lost in the wipe' } }, { now: () => new Date(t1 + 20 * H) });
  assert.deepEqual(stalls(state, 30), [], 'the withdraw 10 h ago restarts the clock');
  const [r] = stalls(state, 50);
  assert.deepEqual([r.id, r.held, Date.parse(r.since), r.hours], ['RUN-1/S1', { run: 'RUN-2', why: 'brief lost in the wipe' }, t1 + 20 * H, 30]);
});

test('proposalsOf: two planner DONE runs on one notes folder are one proposal, the newer run (its picks too); stalledPlans one row for it', () => {
  const { state, notesDir, wt } = fixture(); lane(state);
  const [p1] = props(state); record(state, pickDecision(p1, p1.stages[0], 'drop', 'owner'));
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'sizing', stage: 'plan', agent: 'planner', worktree: wt, brief: path.join(state, 'b2.md'), notes: path.join(notesDir, 'NOTES.md') } });
  record(state, { kind: 'run', ev: 'end', id: 'RUN-2', by: 'launcher', data: { exit: 0, outcome: 'done' } });
  const ps = props(state);
  assert.deepEqual(ps.map(p => p.run), ['RUN-2']);
  assert.deepEqual(ps[0].stages.map(s => s.state), ['drop', 'open', 'open'], 'a pick on the older run of the folder still counts');
  assert.deepEqual(stalls(state, 30).map(r => r.id), ['RUN-2/S2']);
});
