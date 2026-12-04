// Stage LANES (SPEC 4.2): the attention board's data - the board groups (boardOf), the run strip a lane row carries (the Map's
// lane band folded into beads: hand-off joins, helpers, the open question), the "waits for" runs and the PR track step (prStep).
// Pure over a temp records fold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, loadState, copyItems } from '../engine/lib/records.mjs';
import { lanesView, boardOf, prStep } from '../engine/lib/lanes.mjs';
import { othersShipped } from '../engine/lib/lifecycle.mjs';
import { LANE_SHOW } from '../engine/dash/pages/lanes.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const run = (s, lane, extra = {}) => record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, ...extra } }).id;
const end = (s, id, outcome, extra = {}) => record(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, ...extra } });

test('lane-live-work C: the PR track follows current work, leaving an older delivery in words', () => {
  const rows = [{ id: 'DLV-7', run: 'RUN-10', state: 'merged', merge_pr: 51, target: 'main', pr: { number: 51, url: 'https://example.invalid/pr/51' } }];
  for (const run_state of ['queued', 'claimed', 'running', 'exited']) {
    const d = prStep(rows, { run: 'RUN-11', run_state });
    assert.equal(d.step, null, run_state); assert.equal(d.last, 'last delivery DLV-7 merged, PR #51');
  }
  assert.equal(prStep(rows, { run: 'RUN-10', run_state: 'exited' }).step, 'merged', 'C2: newest work is the delivery');
  assert.equal(prStep(rows, { run: 'RUN-10', run_state: 'running' }).step, null, 'any live run clears the older track');
});

test('the run strip: oldest left, at most 6, joined on a hand-off chain, a gap on a fresh start, helpers counted, the open question', () => {
  const s = mkTmp('lanes-board-');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'reef' } });
  const ids = [];
  for (let i = 0; i < 5; i++) { const id = run(s, 'reef'); end(s, id, 'stopped', { why: 'red' }); ids.push(id); }
  const a = run(s, 'reef'); end(s, a, 'handoff'); ids.push(a);
  const b = run(s, 'reef', { resume_of: a }); ids.push(b);   // the hand-off resume, running
  run(s, null, { role: 'helper', parent: b }); run(s, null, { role: 'helper', parent: b });
  const q = record(s, { kind: 'question', ev: 'create', by: 'controller', data: { lane: 'reef', title: 'which tile?' } }).id;
  const l = lanesView(loadState(s)).find(x => x.name === 'reef');
  assert.deepEqual(l.runs.map(r => r.id), ids.slice(-6), 'the last 6 runs, oldest first');
  assert.deepEqual(l.runs.map(r => r.cont), [false, false, false, false, false, true], 'only the resume joins its predecessor');
  assert.equal(l.runs.at(-1).helpers, 2, 'the running bead counts its helpers');
  assert.equal(l.runs.at(-1).cls, 'running'); assert.equal(l.runs[0].cls, 'stopped');
  assert.ok(l.runs.every(r => Number.isInteger(r.min) && r.min >= 0), 'each bead has its minutes');
  assert.equal(l.ask, q, 'the open question on the lane');
  assert.equal(l.runs_total, 7, 'the strip says how many runs it left out');
  assert.equal(l.runs.at(-1).by, null, 'started by hand, not by a check-in');
  assert.equal(l.budget_min, null); assert.equal(l.started, loadState(s).items[b].created);
});

test('dash-speed S13: pick builds rows only for the lanes it takes, the same rows as the unpicked view filtered', () => {
  const s = mkTmp('lanes-board-');
  for (const n of ['reef', 'kelp', 'tide']) record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  run(s, 'reef'); end(s, run(s, 'kelp'), 'stopped', { why: 'red' });
  const st = loadState(s), now = Date.now(), seen = [];
  const picked = lanesView(st, { now, pick: (l, name) => { seen.push(l.kind); return name !== 'kelp'; } });
  assert.deepEqual(picked.map(l => l.name).sort(), ['reef', 'tide']);
  assert.deepEqual(picked, lanesView(st, { now }).filter(l => l.name !== 'kelp'));
  assert.ok(seen.length === 3 && seen.every(k => k === 'lane'), 'pick is asked once per lane record');
});

test('waits for: a queued run\'s after-runs are the row\'s waits', () => {
  const s = mkTmp('lanes-board-');
  for (const n of ['up', 'down']) record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  const u = run(s, 'up');
  record(s, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'down', after: [{ kind: 'run', id: u, state: 'done' }] } });
  const v = lanesView(loadState(s));
  assert.deepEqual(v.find(x => x.name === 'down').waits, [u]);
  assert.deepEqual(v.find(x => x.name === 'up').waits, []);
});

test('boardOf: needs you (Inbox rows only), running, stopped, waiting, to land, parked, done today, old, archived', () => {
  const now = Date.parse('2026-11-20T12:00:00Z'), h = n => new Date(now - n * 3600e3).toISOString();
  const B = (l, n = now) => boardOf({ state: 'active', needs: 0, run_state: 'exited', outcome: null, ended: h(1), ...l }, n);
  assert.equal(B({ needs: 2, run_state: 'running' }), 'needs', 'an Inbox row names it: needs you, whatever runs');
  assert.equal(B({ state: 'archived', needs: 1 }), 'archived');
  assert.equal(B({ run_state: 'running' }), 'running');
  assert.equal(B({ outcome: 'stopped' }), 'stopped', 'stopped in the last 7 days, no Inbox row');
  assert.equal(B({ run_state: 'lost' }), 'stopped');
  assert.equal(B({ outcome: 'killed', ended: h(8 * 24) }), 'old', 'ended over 7 days ago, not done: Old (Q6)');
  assert.equal(B({ run_state: 'queued' }), 'waiting');
  assert.equal(B({ run_state: null }), 'waiting', 'a lane with no run yet waits for its launch');
  assert.equal(B({ run_state: null, ended: null, rule: { rule: 'idle' } }), 'old', 'idle by its rule, never run: not Waiting');
  assert.equal(B({ state: 'parked' }), 'parked', 'parked and no Inbox row: Parked');
  assert.equal(B({ ruled: true }), 'parked', 'its question answered, waiting for the check-in: Parked');
  assert.equal(B({ outcome: 'done', dlv: { step: 'pr', pr: 7 } }), 'land', 'done, not on main: To land');
  assert.equal(B({ outcome: 'done', dlv: { step: 'merged' } }), 'today');
  // RM-b-69 S3: a dropped deliverable or lane ended - Done today / Old by its end, never To land, whatever asks about it
  assert.equal(B({ outcome: 'done', dlv: { step: 'dropped' } }), 'today', 'a dropped delivery is no work to land');
  assert.equal(B({ outcome: 'done', dlv: { step: 'dropped' }, ended: h(30) }), 'old');
  assert.equal(B({ dropped: 'not wanted', needs: 1, state: 'parked', ended: h(30) }), 'old', 'a dropped lane: Old by its end, as a shipped one');
  assert.equal(B({ outcome: 'done', ended: h(30) }), 'old');
  assert.equal(B({ state: 'done', outcome: 'stopped' }), 'today', 'a done lane record is done, whatever its last run said');
  assert.deepEqual(LANE_SHOW.map(g => g[0]), ['needs', 'running', 'stopped', 'waiting', 'land', 'away', 'parked', 'today', 'old', 'archived']);
});

test('away-lanes S1: another home\'s active lane with no run here is At another home, never Waiting; an own lane is unchanged', () => {
  const now = Date.parse('2026-11-20T12:00:00Z'), h = n => new Date(now - n * 3600e3).toISOString();
  const B = l => boardOf({ state: 'active', needs: 0, run_state: null, outcome: null, ended: null, home: 'a', ...l }, now);
  assert.equal(B({}), 'away', 'its runs live on its own home');
  assert.equal(B({ shipped: 'DLV-1 on main', ended: h(1) }), 'today');
  assert.equal(B({ shipped: 'DLV-1 on main', ended: h(30) }), 'old');
  assert.equal(B({ needs: 1 }), 'needs');
  assert.equal(B({ state: 'parked' }), 'parked');
  assert.equal(B({ state: 'archived' }), 'archived');
  assert.equal(B({ run_state: 'running' }), 'running', 'a run it has keeps its group');
  assert.equal(B({ run_state: 'queued' }), 'waiting');
  assert.equal(B({ home: undefined }), 'waiting', 'an own lane with no run still waits for its launch');
});

// away-lanes S1: home b's state dir with home a's lanes ship (a landed DLV copy) and open (an open one)
function awayDir() {
  const S = mkTmp('away-b-'), A = mkTmp('away-a-');
  for (const [dir, id] of [[S, 'b'], [A, 'a']]) fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify({ id, bare_home: 'a' }) + '\n');
  const ship = record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'ship' } }).id;
  record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'open' } });
  const d = record(A, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'o/r', branch: 'feat/ship-x', lane: 'ship', delivers: 'ship' } }).id;
  record(A, { kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'pr', pr: 51 } });
  record(A, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'o/r', branch: 'feat/open-x', lane: 'open', delivers: 'open' } });
  const to = path.join(S, 'homes', 'a');
  for (const [from, rel] of [['home.json', 'home.json'], ['records.jsonl', 'records.jsonl'], ['deliverables.jsonl', 'copy/deliverables.jsonl']]) {
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true }); fs.copyFileSync(path.join(A, from), path.join(to, rel));
  }
  return { S, ship, d };
}
test('away-lanes S1: othersShipped finds another home\'s lane by its deliverable copies, in this home\'s lane name', () => {
  const { S, ship, d } = awayDir();
  assert.ok(loadState(S).items[ship], 'home a\'s lane is shared');
  assert.deepEqual(othersShipped(S), [{ id: ship, home: 'a', state: 'active', why: `${d} PR #51` }], 'the landed copy ships it; the open one does not');
});
test('away-lanes S2: othersShipped over a passed fold and copies answers as over the dir, and reads neither from the dir', () => {
  const { S, ship, d } = awayDir(), st = loadState(S), copies = copyItems(S, 'deliverable');
  assert.deepEqual(othersShipped(S, { st, copies }), othersShipped(S), 'the server\'s cached fold gives the same answer');
  const parked = { ...st, items: { ...st.items, [ship]: { ...st.items[ship], state: 'parked' } } };
  assert.deepEqual(othersShipped(S, { st: parked, copies }), [{ id: ship, home: 'a', state: 'parked', why: `${d} PR #51` }], 'the passed fold, not the dir\'s');
  assert.deepEqual(othersShipped(S, { st, copies: [] }), [], 'the passed copies, not the dir\'s');
});

test('prStep: done -> PR -> merged -> installed, with the PR number of the newest deliverable', () => {
  assert.equal(prStep([]), null);
  assert.deepEqual(prStep([{ id: 'DLV-1', state: 'done' }]), { step: 'done', install: false, pr: null, url: null, branch: null });
  assert.deepEqual(prStep([{ id: 'DLV-1', state: 'done', pr: { number: 9, url: 'https://github.com/o/r/pull/9' } }]), { step: 'pr', install: false, pr: 9, url: 'https://github.com/o/r/pull/9', branch: null });
  assert.equal(prStep([{ id: 'DLV-2', state: 'merged', merge_pr: 4 }, { id: 'DLV-1', state: 'done' }]).step, 'merged');
  assert.deepEqual(prStep([{ id: 'DLV-3', state: 'installed', pr: { number: 3 } }]), { step: 'installed', install: false, pr: 3, url: null, branch: null });
  // RM-b-69 S3: the newest deliverable dropped - step dropped (its PR number kept for the words), never pr / done
  assert.deepEqual(prStep([{ id: 'DLV-4', state: 'done', pr: { number: 8, url: 'https://github.com/o/r/pull/8' }, dropped: { why: 'w' } }]), { step: 'dropped', install: false, pr: 8, url: 'https://github.com/o/r/pull/8', branch: null });
  assert.equal(prStep([{ id: 'DLV-5', state: 'done' }, { id: 'DLV-4', state: 'done', dropped: { why: 'w' } }]).step, 'done', 'newer open work: as if the dropped one were not there');
});


test('lane-live-work R2: a DONE merge run keeps its own delivery current', () => {
  const s = mkTmp('lanes-merge-');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'merge' } });
  const build = run(s, 'merge', { stage: 'S1' }); end(s, build, 'done');
  const merge = run(s, 'merge', { stage: 'MERGE' }); end(s, merge, 'done');
  const lane = lanesView(loadState(s))[0];
  const d = prStep([{ id: 'DLV-1', run: build, state: 'merged', merge_pr: 1 }], lane);
  assert.equal(d.step, 'merged'); assert.equal(d.last, undefined);
});
