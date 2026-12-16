// header-agents S2 (RM-a-82, DEC-a-742/747/756; SPEC-header-agents section 9): the one head count of the agents behind the header's
// agent line - this home over every project (workers / merge / Codex of their caps, own-account executors, queued, held, one row per
// project), each other home's work from its copy with its heartbeat and the stale rule, the unsynced projects, the outside sessions
// as numbers or a reason. Pure: hand-built records only (no temp dir, no server, no process list).
import test from 'node:test';
import assert from 'node:assert/strict';
import { headcount, kindOf } from '../engine/lib/headcount.mjs';
import { STALE_MS } from '../engine/lib/heartbeat.mjs';

const NOW = Date.parse('2026-11-30T12:00:00Z'), ago = ms => new Date(NOW - ms).toISOString(), MIN = 60e3;
const run = (id, state, data, created = ago(5 * MIN)) => ({ id, kind: 'run', state, created, data: { kind: 'worker', executor: 'claude', ...data } });
const deepFreeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(deepFreeze); Object.freeze(x); } return x; };
const NONE = { workers: 0, merge: 0, codex: 0, own: 0 };

const kestrel = {
  name: 'kestrel', share: { reserve: 1, ceiling: 3 }, pause: null, synced: true,
  runs: [
    run('r1', 'running', { lane: 'a' }),                                       // fresh claude worker
    run('r2', 'running', { lane: 'b' }),                                       // stale claude worker: not counted
    run('r3', 'running', { lane: 'c', stage: 'MERGE' }),                       // landing stage: merge
    run('r4', 'running', { lane: 'd', executor: 'codex-sol', kind: 'codex' }), // codex
    run('r5', 'running', { kind: 'checkin' }),                                 // check-in
    run('r6', 'running', { kind: 'interactive' }),                             // the chat
    run('r7', 'queued', { lane: 'e' }),                                        // queued claude
    run('r8', 'queued', { lane: 'f', executor: 'codex-astra', kind: 'codex' }),// queued codex
    run('r9', 'ended', { lane: 'g' }),                                         // ended: nowhere
    run('r10', 'running', { lane: 'h', executor: 'grok', kind: 'worker' }),    // own-account executor
    run('r11', 'running', { lane: 'helper', role: 'helper', parent: 'r1' }),   // a helper: in a worker slot, and told apart
    run('r12', 'queued', { kind: 'checkin' }),                                 // a queued check-in is no queued agent
  ],
  beats: { r1: NOW - 10e3, r2: NOW - STALE_MS - 1, r3: NOW - 5e3, r4: NOW - 1e3, r5: NOW - 2e3, r6: NOW, r10: NOW, r11: NOW },
};
const other = {
  name: 'other', share: null, pause: 'queue', synced: false,
  runs: [run('o1', 'running', { lane: 'x', stage: 'resolve' }), run('o2', 'running', { lane: 'y' }, ago(MIN)),   // o2: no beat -> its created time, fresh
    run('o3', 'queued', { lane: 'z' }), run('o4', 'queued', { lane: 'w', executor: 'grok' })],
  beats: { o1: NOW - 30e3, o2: null },
};
const homes = [
  { home: 'b', name: 'laptop', polled_at: ago(7 * MIN), heartbeat_min: 15, projects: ['kestrel', 'norn'], runs: [
    { ...run('c1', 'running', { lane: 'b/x' }, ago(STALE_MS + 60 * MIN)), project: 'kestrel' },             // old: still counted (DEC-a-747)
    { ...run('c2', 'running', { lane: 'b/y', executor: 'codex-sol', kind: 'codex' }, ago(3 * MIN)), project: 'norn' },
    { ...run('c3', 'ended', { lane: 'b/z' }), project: 'norn' },
    { ...run('c4', 'queued', { lane: 'b/q' }), project: 'norn' },
    { ...run('c5', 'running', { kind: 'interactive' }), project: 'norn' }] },                              // a chat there is no agent at work
  { home: 'c', name: null, polled_at: null, heartbeat_min: 15, projects: [], runs: [] },
];
const budget = { max_claude_workers: 4, merge_workers: 2, max_codex: 1, max_sol: 1, max_grok: 2, max_kimi: 3 };
const sample = { claude: { norn: 3, other: 2 }, codex: { norn: 1, other: 0 } };
const base = { now: NOW, staleMs: STALE_MS, budget, projects: [], homes: [] };

test('kindOf: stored provider harnesses leave the run on its own account', () => {
  const provider = { kind: 'provider', executor: 'acme' };
  assert.deepEqual([{ ...provider, harness: 'codex' }, { ...provider, harness: 'claude' }, { ...provider, executor: 'codex', harness: 'codex' },
    { kind: 'codex', executor: 'codex-sol', harness: 'codex' }, { kind: 'worker', executor: 'claude', harness: 'claude' }].map(kindOf),
  ['own', 'own', 'own', 'codex', 'workers']);
});

test('kindOf: the engine\'s own split - chat, check-in, Codex, merge (a landing stage), workers, own (any other executor), nothing', () => {
  assert.deepEqual([{ kind: 'interactive' }, { kind: 'checkin', executor: 'claude' }, { kind: 'codex', executor: 'codex-sol' }, { kind: 'worker', executor: 'claude', stage: 'MERGE' },
    { kind: 'worker', executor: 'claude' }, { kind: 'fake', executor: 'fake' }, { kind: 'worker', executor: 'grok' }, { kind: 'worker' }, null].map(kindOf),
  ['chat', 'checkin', 'codex', 'merge', 'workers', 'workers', 'own', null, null]);
});

test('this home: every project counted, n of cap per kind, own-account executors by name, queued and held, one row per project', () => {
  const x = headcount(deepFreeze({ ...base, projects: [kestrel, other] }));
  assert.deepEqual(x.norn.workers, { n: 3, cap: 4 }, 'r1 + its helper r11 + o2; the stale r2 is not');
  assert.deepEqual(x.norn.merge, { n: 2, cap: 2 }, 'a merge on each project: counted over both');
  assert.deepEqual(x.norn.codex, { n: 1, cap: 1 });
  assert.deepEqual(x.norn.own, [{ name: 'grok', n: 1, cap: 2 }, { name: 'kimi', n: 0, cap: 3 }], 'a configured cap with no run is a counted 0; max_sol is a Codex sub-cap, not an executor');
  assert.equal(x.norn.queued, 4);
  assert.equal(x.norn.held, 2, 'the queued runs of the project a pause holds');
  assert.deepEqual(x.norn.projects, [
    { project: 'kestrel', workers: 2, merge: 1, codex: 1, own: 1, queued: 2, held: 0, pause: null, reserve: 1, ceiling: 3, checkin: 1, chat: 1, helpers: 1,
      models: [{ executor: 'claude', model: null, n: 3 }, { executor: 'codex-sol', model: null, n: 1 }, { executor: 'grok', model: null, n: 1 }] },
    { project: 'other', workers: 1, merge: 1, codex: 0, own: 0, queued: 2, held: 2, pause: 'queue', reserve: null, ceiling: null, checkin: 0, chat: 0, helpers: 0,
      models: [{ executor: 'claude', model: null, n: 2 }] }]);
  assert.deepEqual(x.unsynced, ['other'], "the projects whose other-home work is not known");
});

test('S5: each project carries its effective pause mode (checkins / queue / all, or null); only queue and all hold its queued runs', () => {
  const p = (name, pause) => ({ name, pause, runs: [run(name + 'q', 'queued', { lane: 'q' })], beats: {} });
  const x = headcount(deepFreeze({ ...base, projects: [p('a', null), p('b', 'checkins'), p('c', 'queue'), p('d', 'all'), p('e', 'nonsense')] }));
  assert.deepEqual(x.norn.projects.map(r => [r.project, r.pause, r.held]), [['a', null, 0], ['b', 'checkins', 0], ['c', 'queue', 1], ['d', 'all', 1], ['e', null, 0]]);
  const empty = headcount({ ...base, projects: [{ name: 'idle', pause: 'all', runs: [], beats: {} }, { name: 'busy', pause: null, runs: [], beats: {} }] });
  assert.equal(empty.norn.projects[0].pause, 'all', 'a paused project with an empty queue still says it is paused');
});

test('a missing cap is null (no cap); merge slots follow mergeWorkers (the default when unset); an own run with no cap set still has its row', () => {
  const x = headcount({ ...base, budget: {}, projects: [{ name: 'p', runs: [run('g', 'running', { executor: 'grok' }, ago(MIN))], beats: {} }] });
  assert.deepEqual([x.norn.workers, x.norn.merge, x.norn.codex], [{ n: 0, cap: null }, { n: 0, cap: 1 }, { n: 0, cap: null }]);
  assert.deepEqual(x.norn.own, [{ name: 'grok', n: 1, cap: null }]);
  assert.equal(headcount({ ...base, budget: { merge_workers: 0 } }).norn.merge.cap, 0);
  assert.deepEqual(headcount().norn, { workers: { n: 0, cap: null }, merge: { n: 0, cap: 1 }, codex: { n: 0, cap: null }, own: [], queued: 0, held: 0, projects: [] });
});

test('another home: running copies count by their recorded state however old (DEC-a-747); per project; a home with nothing still has its row', () => {
  const x = headcount(deepFreeze({ ...base, homes, sync: { fetched_at: ago(2 * MIN), fetch_error: null } }));
  assert.deepEqual(x.homes, [
    { home: 'b', name: 'laptop', running: { workers: 1, merge: 0, codex: 1, own: 0 }, queued: 1,
      by_project: [{ project: 'kestrel', running: { workers: 1, merge: 0, codex: 0, own: 0 }, queued: 0, max: null, runs: [{ lane: 'b/x', stage: null, role: 'worker', state: 'running', at: ago(STALE_MS + 60 * MIN) }] },
        { project: 'norn', running: { workers: 0, merge: 0, codex: 1, own: 0 }, queued: 1, max: null, runs: [{ lane: 'b/y', stage: null, role: 'worker', state: 'running', at: ago(3 * MIN) }, { lane: 'b/q', stage: null, role: 'worker', state: 'queued', at: ago(5 * MIN) }] }],
      polled_at: ago(7 * MIN), fetch_error: null, stale: false, caps: null },
    { home: 'c', name: null, running: NONE, queued: 0, by_project: [], polled_at: null, fetch_error: null, stale: false, caps: null }]);
  assert.deepEqual([x.norn.workers.n, x.norn.codex.n, x.norn.queued], [0, 0, 0], "another home's runs are not this machine's");
});

test('stale: the heartbeat older than the limit, or a failed fetch; an unknown heartbeat (an older Norn there) is null and not stale; the counts stay', () => {
  const h = (polled_at, sync, heartbeat_min = 15) => headcount({ ...base, homes: [{ ...homes[0], polled_at, heartbeat_min }], sync }).homes[0];
  assert.equal(h(ago(15 * MIN), {}).stale, false, 'at the limit: fresh');
  assert.equal(h(ago(16 * MIN), {}).stale, true);
  assert.equal(h(ago(16 * MIN), {}, 30).stale, false, 'the limit is the policy\'s');
  const failed = h(ago(MIN), { fetched_at: ago(40 * MIN), fetch_error: 'gh: timeout' });
  assert.deepEqual([failed.stale, failed.fetch_error, 'fetched_at' in failed], [true, 'gh: timeout', false], 'no fetch time (dash-speed S11: a clock in the strip, new on every fetch, never 304; no reader)');
  assert.deepEqual(failed.running, { workers: 1, merge: 0, codex: 1, own: 0 }, 'the last known counts, never zeroed');
  const old = h(null, {});
  assert.deepEqual([old.polled_at, old.stale, old.fetch_error], [null, false, null]);
  assert.equal(h('not a time', {}).polled_at, null);
});

// dash-speed S11: no sample time - it was new each minute, so /api/strip never repeated as 304; the page says its own clock at the answer
test('outside: a sample gives the two counts; without one the reason is said - never a bare null', () => {
  const at = ago(MIN);
  assert.deepEqual(headcount({ ...base, sessions: { sample, at } }).outside, { claude: 2, codex: 0 });
  assert.deepEqual(headcount({ ...base, sessions: { sample: null, why: 'process listing is off in a test', at: null } }).outside, { unknown: 'process listing is off in a test' });
  assert.deepEqual(headcount({ ...base, sessions: { sample: null, why: 'the sample failed: boom', at } }).outside, { unknown: 'the sample failed: boom' });
  assert.deepEqual(headcount({ ...base, sessions: { sample, why: 'the sample failed: boom', at } }).outside, { unknown: 'the sample failed: boom' }, 'a failure after a good sample: the old numbers are not passed off as now');
  for (const sessions of [undefined, null, {}, { sample: null, why: null }]) assert.deepEqual(headcount({ ...base, sessions }).outside, { unknown: 'not sampled yet' });
});

test('the answer is JSON-safe and the inputs are not mutated', () => {
  const x = headcount(deepFreeze({ ...base, projects: [kestrel, other], homes, sync: { fetched_at: ago(MIN), fetch_error: null }, sessions: { sample, at: ago(MIN) } }));
  assert.deepEqual(JSON.parse(JSON.stringify(x)), x);
  assert.deepEqual(Object.keys(x), ['me', 'norn', 'homes', 'unsynced', 'outside'], 'no clock (dash-speed S11): a stamp made every /api/strip answer new, never 304; the page ages a home on its own');
});

test('S4a: a home row with published caps (one per synced project) gives homes[].caps as the newest numbers (+ their time); without, or not an object, null', () => {
  const caps = { at: ago(30 * MIN), home: 'b', project: 'norn', max_claude_workers: 3, merge_workers: 1, max_codex: null, accounts: { max_sol: 2 }, reserve: 0, ceiling: 3 };
  const older = { ...caps, at: ago(90 * MIN), project: 'kestrel', max_claude_workers: 2 };
  const rows = [{ ...homes[0], caps: { kestrel: older, norn: caps } }, { home: 'c', runs: [], caps: null }, { home: 'd', runs: [], caps: { norn: '7' } }, { home: 'e', runs: [], caps: { norn: { max_claude_workers: 'x', merge_workers: 2.5 } } }];
  const x = headcount(deepFreeze({ ...base, homes: rows }));
  assert.deepEqual(x.homes.map(h => h.caps), [{ claude: 3, merge: 1, codex: null, at: ago(30 * MIN) }, null, null, { claude: null, merge: null, codex: null, at: null }]);
  assert.deepEqual(x.homes[0].running, { workers: 1, merge: 0, codex: 1, own: 0 }, 'the counts are unchanged');
});

// header-agents S8 (DIR-a-105, mock D): each synced project of another home carries its max (that project's published ceiling, else that
// home's machine cap; no caps file for it = no max) and its lanes at work (running, then queued), so a home's line says n/max and project + lane
test('S8: a project ceiling wins over the machine cap; no caps file = no max; queued and running lanes per project', () => {
  const c = (project, x = {}) => ({ at: ago(MIN), home: 'b', project, max_claude_workers: 8, merge_workers: 1, max_codex: 2, accounts: {}, reserve: 0, ...x });
  const row = { home: 'b', name: 'laptop', polled_at: ago(MIN), heartbeat_min: 15, projects: ['kestrel', 'norn', 'sappers'], caps: { kestrel: c('kestrel', { ceiling: 2 }), norn: c('norn', { ceiling: null }) }, runs: [
    { ...run('q1', 'queued', { lane: 'ui-pass', stage: 'S2' }, ago(2 * MIN)), project: 'norn' },
    { ...run('k1', 'running', { lane: 'code-use', stage: 'S7' }, ago(41 * MIN)), project: 'norn' },
    { ...run('k2', 'running', { lane: 'late', stage: 'S1' }, ago(9 * MIN)), project: 'norn' },
    { ...run('e1', 'ended', { lane: 'gone' }), project: 'norn' },
    { ...run('s1', 'running', { kind: 'checkin' }), project: 'sappers' }] };
  const [h] = headcount(deepFreeze({ ...base, homes: [row] })).homes, by = Object.fromEntries(h.by_project.map(p => [p.project, p]));
  assert.deepEqual(h.by_project.map(p => [p.project, p.max]), [['kestrel', 2], ['norn', 8], ['sappers', null]], 'the ceiling wins; none of its own = the machine cap; no caps file = null');
  assert.deepEqual(by.norn.runs, [{ lane: 'code-use', stage: 'S7', role: 'worker', state: 'running', at: ago(41 * MIN) }, { lane: 'late', stage: 'S1', role: 'worker', state: 'running', at: ago(9 * MIN) },
    { lane: 'ui-pass', stage: 'S2', role: 'worker', state: 'queued', at: ago(2 * MIN) }], 'running first (the oldest first), then queued; ended runs and check-ins are no lane at work');
  assert.deepEqual([by.kestrel.runs, by.sappers.runs], [[], []]);
  assert.equal(h.caps.claude, 8);
});

test('S8: me = this home (its id and name) when the caller knows it, else null', () => {
  assert.deepEqual(headcount({ ...base, me: { home: 'a', name: 'desk' } }).me, { home: 'a', name: 'desk' });
  assert.deepEqual(headcount({ ...base, me: { home: 'a' } }).me, { home: 'a', name: null });
  assert.equal(headcount(base).me, null);
});

test('S9 an other home\'s run carries its role (worker, helper, merge) beside lane and stage', () => {
  const row = { home: 'b', name: 'laptop', polled_at: ago(MIN), heartbeat_min: 15, projects: ['norn'], runs: [
    { ...run('w1', 'running', { lane: 'code-use', stage: 'S7' }, ago(3 * MIN)), project: 'norn' },
    { ...run('h1', 'running', { lane: 'helper', role: 'helper', parent: 'w1' }, ago(2 * MIN)), project: 'norn' },
    { ...run('m1', 'running', { lane: 'code-use', stage: 'MERGE' }, ago(MIN)), project: 'norn' }] };
  const [h] = headcount(deepFreeze({ ...base, homes: [row] })).homes;
  assert.deepEqual(h.by_project[0].runs.map(r => [r.lane, r.stage, r.role]), [['code-use', 'S7', 'worker'], ['helper', null, 'helper'], ['code-use', 'MERGE', 'merge']], 'a helper by its data.role; a landing stage is merge; else a worker');
});
