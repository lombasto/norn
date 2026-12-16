// merge-slot (owner 11-21: "a dedicated merge worker"): budget.merge_workers Claude slots on top of max_claude_workers that only a
// landing run (MERGE / resolve) may take, machine-wide; the CPU gate never holds a merge in that slot (the memory gate does); a merge
// waiting in any project counts against fill.merge_reserve. Temp dirs only; live runs are recorded starts with a fresh heartbeat file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { queueRun, readiness, resourceRefusal, slotWaiters, queuedAhead } from '../engine/lib/runs.mjs';
import { mergeWorkers } from '../engine/lib/capacity.mjs';
import { fillQueue } from '../engine/lib/fill.mjs';
import { hbPath } from '../engine/lib/heartbeat.mjs';
import { record } from '../engine/lib/records.mjs';
import { loadFillWhy } from '../engine/lib/mqwhy.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { runEnded } from './helpers/wait.mjs';

const HOT = { free_gb: 64, cpu_pct: 95 }, COOL = { free_gb: 64, cpu_pct: 5 };
// one machine: t/state/<project> per project, one budget file, fake executor (on the Claude cap)
function machine(budget) {
  const t = mkTmp('meta-mslot-'), locks = path.join(t, 'state', 'locks'), budget_file = path.join(t, 'budget.json');
  fs.mkdirSync(locks, { recursive: true });
  fs.writeFileSync(budget_file, JSON.stringify(budget));
  const brief = path.join(t, 'brief.md'); fs.writeFileSync(brief, 'mode: done\n');
  let n = 0;
  const project = name => {
    const state = path.join(t, 'state', name);
    fs.mkdirSync(state, { recursive: true });
    const p = { name, state };
    p.opts = (o = {}) => { const wt = path.join(t, `wt-${name}-${++n}`); fs.mkdirSync(wt, { recursive: true });
      return { state, locksDir: locks, executor: 'fake', lane: `${name}-${n}`, brief, worktree: wt, notes: path.join(t, `n${n}.md`), hbMs: 150, staleMs: 120000,
        policy: { auto_resume_max: 0, fill: { min_free_gb: 4, max_cpu_pct: 90, merge_reserve: 1 } }, tick: null, budget, budget_file, ...o }; };
    p.queue = (o = {}) => queueRun(p.opts(o)).run;
    // a live Claude worker with no process (stage MERGE = a live merge): a start record + a fresh heartbeat file
    p.live = (stage = 'BUILD', kind = 'worker') => { const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind, executor: 'fake', lane: `${name}-live-${++n}`, stage, worktree: 'w', brief } }).id;
      fs.mkdirSync(path.join(state, 'hb'), { recursive: true }); fs.writeFileSync(hbPath(state, id), JSON.stringify({ run: id })); return id; };
    p.row = (id, res = COOL) => readiness(state, { resources: () => res }).find(r => r.id === id);
    // the records' second-resolution ts decide who waited longest (the fair share): backdate them, never lean on the wall clock
    p.backdate = ms => { const f = path.join(state, 'runs.jsonl'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/"ts":"([^"]+)"/g, (_, ts) => `"ts":"${new Date(Date.parse(ts) - ms).toISOString().slice(0, 19)}Z"`)); };
    return p;
  };
  return { t, project };
}

test('a check-in never counts against the worker cap and a full cap never refuses it', () => {
  const a = machine({ max_claude_workers: 1 }).project('a');
  a.live('BUILD', 'checkin');
  const lane = a.queue(), checkin = a.queue({ kind: 'checkin' });
  assert.equal(a.row(lane).ready, true);
  assert.equal(a.row(checkin).ready, true, 'the dry walk has given the only worker slot to the lane');
});

test('a landing run takes the merge slot first even when a normal slot is free', () => {
  const a = machine({ max_claude_workers: 1, merge_workers: 1 }).project('a');
  const merge = a.queue({ stage: 'MERGE' }), lane = a.queue();
  assert.equal(a.row(merge).merge_slot, true);
  assert.equal(a.row(lane).ready, true);
});

test('cap 3 + merge_workers 1, 3 lanes running and CPU over the gate: a queued MERGE starts in one fill, a queued lane waits', async () => {
  const m = machine({ max_claude_workers: 3, merge_workers: 1 });
  const a = m.project('norn');
  for (let i = 0; i < 3; i++) a.live();
  const lane = a.queue({ stage: 'BUILD' }), merge = a.queue({ stage: 'MERGE' });
  const rows = readiness(a.state, { resources: () => HOT });
  assert.equal(rows.find(r => r.id === merge).ready, true, 'the merge takes the merge slot; the CPU gate does not hold it');
  assert.match(rows.find(r => r.id === lane).terms.join(), /^cap: 4 claude workers running, budget max_claude_workers=3 \(\+ 1 merging, merge_workers=1\)$/, 'the dry walk counts the merge, and lane work never takes its slot');
  const got = fillQueue(a.state, { resources: () => HOT });
  assert.deepEqual(got.map(x => x.queued), [merge]);
  await runEnded(a.state, got[0].next);
});

test('lane work never takes the merge slot; a second merge waits for a slot (the merge slot is taken, the cap is full)', () => {
  const m = machine({ max_claude_workers: 3 });   // merge_workers unset: the default 1
  assert.equal(mergeWorkers({}), 1);
  const a = m.project('norn');
  for (let i = 0; i < 3; i++) a.live();
  const lane = a.queue({ stage: 'BUILD' });
  assert.match(a.row(lane).terms.join(), /^cap: 3 claude workers running, budget max_claude_workers=3$/);
  a.live('MERGE');
  const merge = a.queue({ stage: 'resolve' });
  assert.match(a.row(merge).terms.join(), /^cap: 4 claude workers running, budget max_claude_workers=3 \+ merge_workers=1 \(1 merging\)$/);
});

test('a merge may take a normal slot when one is free; there the CPU gate holds it like a lane', () => {
  const m = machine({ max_claude_workers: 3, merge_workers: 1 });
  const a = m.project('norn');
  a.live(); a.live('MERGE');
  const merge = a.queue({ stage: 'MERGE' });
  assert.equal(a.row(merge).ready, true, 'the merge slot is taken: a normal slot is free');
  assert.match(a.row(merge, HOT).terms.join(), /^resources: CPU busy 95 % > fill\.max_cpu_pct 90$/);
});

test('the memory gate still holds a merge in the merge slot; the fill notes why the merge waits (the Lanes "to land" words)', () => {
  const m = machine({ max_claude_workers: 1, merge_workers: 1 });
  const a = m.project('norn');
  a.live();
  const merge = a.queue({ stage: 'MERGE' }), LOW = { free_gb: 1, cpu_pct: 95 };
  a.queue({ stage: 'BUILD' });
  assert.match(a.row(merge, LOW).terms.join(), /^resources: free RAM 1\.0 GB < fill\.min_free_gb 4$/);
  assert.equal(resourceRefusal(HOT, {}, { cpu: false }), null);
  assert.deepEqual(fillQueue(a.state, { resources: () => LOW }), []);
  const w = loadFillWhy(a.state);
  assert.deepEqual(Object.keys(w), [merge], 'only the landing runs');
  assert.equal(w[merge].why, 'resources: free RAM 1.0 GB < fill.min_free_gb 4');
});

test('a merge reserve yields to younger work and claims no share, but stays ahead of a direct start', () => {
  const m = machine({ max_claude_workers: 1, merge_workers: 0 }), a = m.project('a'), b = m.project('b');
  b.queue({ stage: 'MERGE' });
  const first = a.queue(), resources = () => COOL;
  assert.match(a.row(first).terms.join(), /kept for the queued merges/);
  assert.deepEqual(slotWaiters(b.state, { resources }), {});
  assert.ok(queuedAhead(b.opts({ resources })).some(r => r.project === 'a' && r.id === first));
  const next = a.queue({ policy: { fill: { merge_reserve: 0 } } });
  a.backdate(60e3);
  assert.equal(a.row(next).ready, true);
  const row = a.row(first);
  assert.deepEqual(row.reasons, [{ kind: 'cap', retry: true, resource: { key: 'max_claude_workers', reserve: true }, text: row.terms[0] }]);
  assert.deepEqual(row.terms, row.reasons.map(r => r.text));
  assert.deepEqual(a.row(next).reasons, []);
});

test('an exhausted cap holds younger rows in order and both wait for a share', () => {
  const m = machine({ max_claude_workers: 1, merge_workers: 0 }), a = m.project('a'), b = m.project('b');
  a.live();
  const first = a.queue(), next = a.queue();
  assert.deepEqual(a.row(first).terms, ['cap: 1 claude workers running, budget max_claude_workers=1']);
  assert.deepEqual(a.row(next).terms, [`cap max_claude_workers: kept for ${first} (fill order per cap)`]);
  assert.equal(slotWaiters(b.state, { resources: () => COOL }).a.n, 2);
  const full = a.row(first), behind = a.row(next);
  assert.deepEqual(full.reasons, [{ kind: 'cap', retry: true, resource: { key: 'max_claude_workers', reserve: false }, text: full.terms[0] }]);
  assert.deepEqual(behind.reasons, [{ kind: 'cap-order', retry: true, resource: { keys: ['max_claude_workers'], runs: [first] }, text: behind.terms[0] }]);
  for (const row of [full, behind]) assert.deepEqual(row.terms, row.reasons.map(r => r.text));
});

test('withdrawal, FIFO, direct precedence and fair shares ignore even misleading display words', async () => {
  const { permanent, blocksCap, onlyCapacity } = await import('../engine/lib/runs.mjs');
  const decisions = r => [permanent(r), blocksCap(r), onlyCapacity([r]), onlyCapacity([r], { share: true })];
  for (const [kind, retry, reserve, expected] of [
    ['leader', false, false, [true, false, false, false]], ['leader', true, false, [false, false, false, false]],
    ['cap', true, true, [false, false, true, false]], ['cap', true, false, [false, true, true, true]],
    ['cap-order', true, false, [false, false, true, true]], ['resources', true, false, [false, false, true, true]],
    ['share', true, false, [false, true, false, false]],
  ]) {
    for (const text of ['MERGE: merge leader is a', 'cap: full', 'resources: fill.merge_reserve', 'other words'])
      assert.deepEqual(decisions({ kind, retry, resource: { reserve }, text }), expected, `${kind}: ${text}`);
  }
  assert.equal(onlyCapacity([{ kind: 'cap-order' }, { kind: 'pause', text: 'cap: full' }]), false);
});

test('reserve across projects: a merge waiting in project B is reserved against project A\'s lane once the merge slots are taken', () => {
  const m = machine({ max_claude_workers: 3, merge_workers: 1 });
  const a = m.project('norn'), b = m.project('shack');
  a.live(); a.live();
  const bm = b.queue({ stage: 'MERGE' }); b.backdate(60e3);   // B's merge has waited a minute longer: the merge slot is no share
  const lane = a.queue({ stage: 'BUILD' });
  assert.deepEqual(a.row(lane).terms, []);
  assert.equal(a.row(lane).ready, true,'the merge slot is free: B\'s merge goes there, A\'s lane takes the last normal slot');
  b.live('MERGE');   // the merge slot taken: B's waiting merge now needs a normal slot
  assert.match(a.row(lane).terms.join(), /^cap: 3 claude workers running, budget max_claude_workers=3: 1 slot\(s\) kept for the queued merges \(fill\.merge_reserve\)$/);
  assert.equal(b.row(bm).ready, true, 'B\'s merge takes the kept slot');
});

// pr-fix-first S1: a lane's deliverable with an open PR whose checks the tick read red (deliverables-pr.json, deliverables.mjs latchMerged)
const redPr = (state, lane, number) => {
  const url = `https://github.com/o/r/pull/${number}`, id = record(state, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'r', branch: `norn/${lane}`, lane, delivers: 'x' } }, { views: false }).id;
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url, number } }, { views: false });
  fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'OPEN', checks: 'red' } }));
};

test('pr-fix-first: the fix of a red open PR may take the slot the merge reserve keeps, never the merge slot', () => {
  const m = machine({ max_claude_workers: 3, merge_workers: 1 });
  const a = m.project('norn'), b = m.project('shack');
  a.live(); b.live('MERGE');   // the merge slot taken
  b.queue({ stage: 'MERGE' });   // B's merge waits for a normal slot: the reserve keeps one of A's two free ones
  const lane = a.queue({ stage: 'BUILD' }), fix = a.queue({ stage: 'S1e', lane: 'red' }), late = a.queue({ stage: 'S2' });
  a.backdate(60e3);   // A's runs have waited longest: the share never holds them (the reserve is what is tested)
  let rows = readiness(a.state, { resources: () => COOL });
  assert.deepEqual(rows.filter(r => r.ready).map(r => r.id), [lane], 'no red PR: the lane takes one slot, the other is kept for B\'s merge');
  assert.match(rows.find(r => r.id === fix).terms.join(), /kept for the queued merges \(fill\.merge_reserve\)$/);
  redPr(a.state, 'red', 407);
  rows = readiness(a.state, { resources: () => COOL });
  assert.deepEqual(rows.map(r => r.id), [fix, lane, late], 'the fix goes first');
  assert.deepEqual(rows.filter(r => r.ready).map(r => r.id), [fix], 'the fix takes a slot the reserve would keep from new work');
  assert.match(rows.find(r => r.id === lane).terms.join(), /kept for the queued merges \(fill\.merge_reserve\)$/);
  a.live(); a.live();   // A's cap full, B's merge slot taken: a fix round is no merge, so it waits like a lane
  assert.match(a.row(fix).terms.join(), /^cap: 4 claude workers running, budget max_claude_workers=3 \(\+ 1 merging, merge_workers=1\)$/);
});
