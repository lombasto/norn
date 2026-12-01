// header-agents S2a (RM-a-77, DEC-a-742/747/756): the one head count of the agents behind the header's agent line - per project by
// kind, the totals against the caps, each other home's running work with its age, the outside sessions with a number or a reason.
// Pure: hand-built records only (no temp dir, no server, no process list).
import test from 'node:test';
import assert from 'node:assert/strict';
import { headcount } from '../engine/lib/headcount.mjs';
import { STALE_MS } from '../engine/lib/runs.mjs';

const NOW = Date.parse('2026-11-30T12:00:00Z'), ago = ms => new Date(NOW - ms).toISOString(), MIN = 60e3;
const run = (id, state, data, created = ago(5 * MIN)) => ({ id, kind: 'run', state, created, data: { kind: 'worker', executor: 'claude', ...data } });
const deepFreeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(deepFreeze); Object.freeze(x); } return x; };
const ZERO = { claude: 0, merge: 0, codex: 0, checkin: 0 };

const kestrel = {
  name: 'kestrel', picked: true, share: { reserve: 1, ceiling: 3 },
  runs: [
    run('r1', 'running', { lane: 'a' }),                                       // fresh claude worker
    run('r2', 'running', { lane: 'b' }),                                       // stale claude worker: not counted
    run('r3', 'running', { lane: 'c', stage: 'MERGE' }),                       // landing stage: merge
    run('r4', 'running', { lane: 'd', executor: 'codex-sol', kind: 'codex' }), // codex
    run('r5', 'running', { kind: 'checkin' }),                                 // check-in
    run('r6', 'running', { kind: 'interactive' }),                             // nowhere
    run('r7', 'queued', { lane: 'e' }),                                        // queued claude
    run('r8', 'queued', { lane: 'f', executor: 'codex-astra', kind: 'codex' }),// queued codex
    run('r9', 'ended', { lane: 'g' }),                                         // ended: nowhere
  ],
  beats: { r1: NOW - 10e3, r2: NOW - STALE_MS - 1, r3: NOW - 5e3, r4: NOW - 1e3, r5: NOW - 2e3, r6: NOW },
};
const other = {
  name: 'other', picked: false, share: null,
  runs: [run('o1', 'running', { lane: 'x', stage: 'resolve' }), run('o2', 'running', { lane: 'y' }, ago(MIN))],   // o2: no beat -> its created time, fresh
  beats: { o1: NOW - 30e3, o2: null },
};
const homes = [
  { home: 'a', name: 'laptop', received: ago(7 * MIN), runs: [
    { ...run('c1', 'running', { lane: 'b/x' }, ago(STALE_MS + 60 * MIN)), project: 'kestrel' },             // old: still counted (DEC-a-747)
    { ...run('c2', 'running', { lane: 'b/y', executor: 'codex-sol', kind: 'codex' }, ago(3 * MIN)), project: 'norn' },
    { ...run('c3', 'ended', { lane: 'b/z' }), project: 'norn' }] },
  { home: 'c', name: null, received: null, runs: [] },
];
const budget = { max_claude_workers: 4, merge_workers: 2, max_codex: 1 };
const sample = { claude: { norn: 3, other: 2 }, codex: { norn: 1, other: 0 } };

test('per project by kind, queued, share; totals over every project; caps', () => {
  const x = headcount(deepFreeze({ now: NOW, staleMs: STALE_MS, budget, projects: [kestrel, other], homes: [], sessions: { sample, why: null } }));
  assert.equal(x.at, new Date(NOW).toISOString());
  assert.deepEqual(x.kinds, ['claude', 'merge', 'codex', 'checkin']);
  assert.deepEqual(x.caps, { claude: 4, merge: 2, codex: 1 });
  assert.deepEqual(x.projects, [
    { project: 'kestrel', picked: true, by: { claude: 1, merge: 1, codex: 1, checkin: 1 }, queued: { claude: 1, codex: 1 }, share: { reserve: 1, ceiling: 3 } },
    { project: 'other', picked: false, by: { claude: 1, merge: 1, codex: 0, checkin: 0 }, queued: { claude: 0, codex: 0 }, share: null }]);
  assert.deepEqual(x.total, { claude: 2, merge: 2, codex: 1, checkin: 1 });
});

test('a missing cap is null (no cap); merge slots follow mergeWorkers (the default when unset)', () => {
  const x = headcount({ now: NOW, staleMs: STALE_MS, budget: {}, projects: [], homes: [], sessions: null });
  assert.deepEqual(x.caps, { claude: null, merge: 1, codex: null });
  assert.deepEqual(x.total, ZERO);
  const y = headcount({ now: NOW, staleMs: STALE_MS, budget: { merge_workers: 0 }, projects: [], homes: [] });
  assert.equal(y.caps.merge, 0);
});

test('another home: running copies count by their recorded state however old; ended ones do not; a home with nothing still has its row', () => {
  const x = headcount(deepFreeze({ now: NOW, staleMs: STALE_MS, budget, projects: [], homes, sessions: { sample, why: null } }));
  assert.deepEqual(x.homes, [
    { home: 'a', name: 'laptop', received: ago(7 * MIN), age_min: 7, by: { claude: 1, merge: 0, codex: 1, checkin: 0 }, caps: null, runs: [
      { id: 'c1', project: 'kestrel', lane: 'b/x', kind: 'claude', started: ago(STALE_MS + 60 * MIN), age_min: 62 },
      { id: 'c2', project: 'norn', lane: 'b/y', kind: 'codex', started: ago(3 * MIN), age_min: 3 }] },
    { home: 'c', name: null, received: null, age_min: null, by: ZERO, caps: null, runs: [] }]);
  assert.deepEqual(x.total, ZERO, "another home's runs are not this machine's");
});

test('outside: a sample gives numbers; a reason gives nulls and the reason; nothing passed is "not sampled yet"', () => {
  const base = { now: NOW, staleMs: STALE_MS, budget, projects: [], homes: [] };
  assert.deepEqual(headcount({ ...base, sessions: { sample, why: null } }).outside, { claude: 2, codex: 0, norn: { claude: 3, codex: 1 }, why: null });
  assert.deepEqual(headcount({ ...base, sessions: { sample: null, why: 'no process lister in a test' } }).outside, { claude: null, codex: null, norn: null, why: 'no process lister in a test' });
  for (const sessions of [undefined, null, {}, { sample: null, why: null }]) assert.deepEqual(headcount({ ...base, sessions }).outside, { claude: null, codex: null, norn: null, why: 'not sampled yet' });
});

test('the answer is JSON-safe and the inputs are not mutated', () => {
  const input = deepFreeze({ now: NOW, staleMs: STALE_MS, budget, projects: [kestrel, other], homes, sessions: { sample, why: null } });
  const x = headcount(input);
  assert.deepEqual(JSON.parse(JSON.stringify(x)), x);
});

test('S4a: a home row with published caps gives homes[].caps as numbers (+ their time); without, or not an object, null', () => {
  const caps = { at: ago(30 * MIN), home: 'a', project: 'norn', max_claude_workers: 3, merge_workers: 1, max_codex: null, accounts: { max_sol: 2 }, reserve: 0, ceiling: 3 };
  const rows = [{ ...homes[0], caps }, { home: 'c', name: null, received: null, runs: [], caps: null }, { home: 'd', runs: [], caps: '7' },
    { home: 'e', runs: [], caps: { max_claude_workers: 'x', merge_workers: 2.5 } }];
  const x = headcount(deepFreeze({ now: NOW, staleMs: STALE_MS, budget, projects: [], homes: rows }));
  assert.deepEqual(x.homes.map(h => h.caps), [{ claude: 3, merge: 1, codex: null, at: ago(30 * MIN) }, null, null, { claude: null, merge: null, codex: null, at: null }]);
  assert.deepEqual(x.homes[0].by, { claude: 1, merge: 0, codex: 1, checkin: 0 }, 'the counts are unchanged');
});
