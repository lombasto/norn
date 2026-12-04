// run-closure S1: closure.mjs over fixtures only (pure: no fs, no git) - one case per state of SPEC 2.2, and the traps by name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runClosure, laneClosure, reviewKind, actedOn, MARKS } from '../engine/lib/closure.mjs';

const NOW = Date.parse('2026-11-30T12:00:00Z'), AT = '2026-11-30T11:55:00Z';
const B = 'a'.repeat(40), H = 'b'.repeat(40);
// a run record as loadState folds it: data, end, review, history
const run = (id, { state = 'exited', outcome = 'stopped', base = B, head = H, branch = 'norn/x', lane = 'x', stage = 'S1', wt = 'C:/wt/x', review, drop, extra = {} } = {}) => {
  const history = [{ ev: 'start', by: 'launcher', run: null, data: {} }];
  const r = { id, kind: 'run', state, data: { lane, stage, worktree: wt, ...(base ? { base } : {}) }, history, ...extra };
  if (['exited', 'killed', 'lost'].includes(state)) { r.end = { outcome, head, branch, why: 'stopped by the worker' }; history.push({ ev: 'end', by: 'launcher', ts: AT, data: r.end }); }
  if (review) { r.review = review.data; history.push({ ev: 'review', by: 'checkin', run: review.run ?? null, data: review.data }); }
  if (drop) { r.drop = drop; history.push({ ev: 'drop', by: 'controller', data: drop }); }
  return r;
};
const acted = { run: 'RUN-90', data: { refs: ['DEC-7'], why: 'ok' } };
const facts = (runs, { dirty = 0, wt = 'C:/wt/x' } = {}) => ({ at: AT, worktrees: [{ path: wt, branch: 'norn/x', dirty, missing: false }], runs });
const items = (...rs) => Object.fromEntries(rs.map(r => [r.id, r]));
const branchRow = (o = {}) => ({ kind: 'branch', name: 'norn/x', ahead: 0, behind: 3, merged: true, last: NOW - 3600e3, lane: { name: 'x', state: 'active' }, pr: null, ...o });
const close = (r, ctx) => runClosure(r, { now: NOW, ...ctx });

test('a run stopped before any commit (base equals head, head on main) reads closed with "made no commit", never "on main"', () => {
  const r = run('RUN-1', { head: B, review: acted });
  const c = close(r, { items: items(r), facts: facts({ 'RUN-1': { own: 0, on_main: 'none', how: null, took: null, reachable: true } }), rows: [branchRow()] });
  assert.equal(c.state, 'closed'); assert.equal(c.words, 'made no commit'); assert.doesNotMatch(c.words, /on main/);
  assert.deepEqual(c.mark, MARKS.closed); assert.equal(c.mark.tone, 'green');
});

test('closed: all own commits on main, reviewed, names the main commit that took them', () => {
  const r = run('RUN-2', { review: acted });
  const c = close(r, { items: items(r), facts: facts({ 'RUN-2': { own: 2, on_main: 'yes', how: 'on main', took: { sha: 'c'.repeat(40), at: '2026-11-25T10:00:00Z', pr: 248 }, reachable: true } }) });
  assert.equal(c.state, 'closed'); assert.equal(c.words, '2 commits on main, taken by PR #248'); assert.equal(c.own.took.at, '2026-11-25T10:00:00Z');
  const d = run('RUN-3', { outcome: 'done' });   // DONE needs no review to close
  assert.equal(close(d, { items: items(d), facts: facts({ 'RUN-3': { own: 1, on_main: 'yes', how: 'patches on main', took: null } }) }).state, 'closed');
});

test('a run whose commits were reset away (head on no branch) reads lost, although the branch is 0 ahead', () => {
  const r = run('RUN-4', { review: acted });
  const c = close(r, { items: items(r), facts: facts({ 'RUN-4': { own: 2, on_main: 'gone', how: null, took: null, reachable: false } }), rows: [branchRow({ ahead: 0 })] });
  assert.equal(c.state, 'lost'); assert.equal(c.branch.ahead, 0); assert.equal(c.mark.tone, 'red'); assert.match(c.words, /2 commits on no branch/);
});

test('0 ahead with uncommitted files in its worktree and no live run reads dirty, never closed', () => {
  const r = run('RUN-5', { head: B, review: acted });
  const c = close(r, { items: items(r), facts: facts({ 'RUN-5': { own: 0, on_main: 'none' } }, { dirty: 3 }), rows: [branchRow({ ahead: 0 })] });
  assert.equal(c.state, 'dirty'); assert.equal(c.worktree.dirty, 3); assert.equal(c.mark.tone, 'amber'); assert.match(c.words, /3 uncommitted files/);
});

test('the same dirt with a live run in that worktree does not mark the older run; nor does it mark an older ended run', () => {
  const r = run('RUN-6', { head: B, review: acted }), lv = run('RUN-8', { state: 'running' });
  const f = facts({ 'RUN-6': { own: 0, on_main: 'none' } }, { dirty: 3 });
  const c = close(r, { items: items(r, lv), facts: f });
  assert.notEqual(c.state, 'dirty'); assert.equal(c.state, 'closed'); assert.equal(c.worktree.live, 'RUN-8');
  const newer = run('RUN-7', { head: B, review: acted });
  assert.equal(close(r, { items: items(r, newer), facts: f }).state, 'closed', 'the worktree\'s newest ended run carries the dirt');
  assert.equal(close(newer, { items: items(r, newer), facts: { ...f, runs: { 'RUN-7': { own: 0, on_main: 'none' } } } }).state, 'dirty');
});

test('commits off main with a queued run on the lane read carried and name that run; with an open PR they name the PR', () => {
  const r = run('RUN-10', { review: acted }), q = run('RUN-11', { state: 'queued', wt: null });
  const f = facts({ 'RUN-10': { own: 2, on_main: 'no', how: null, took: null, reachable: true } });
  const c = close(r, { items: items(r, q), facts: f, rows: [branchRow({ ahead: 2, merged: false })] });
  assert.equal(c.state, 'carried'); assert.equal(c.carried_by.id, 'RUN-11'); assert.match(c.words, /RUN-11/); assert.equal(c.mark.tone, 'blue');
  const p = close(r, { items: items(r), facts: f, rows: [branchRow({ ahead: 2, merged: false, pr: { number: 12, state: 'open', url: null } })] });
  assert.equal(p.state, 'carried'); assert.equal(p.carried_by.kind, 'pr'); assert.equal(p.words, '2 commits not on main: pull request #12 is open for them');
  const dl = close(r, { items: items(r), facts: f, dlvs: [{ id: 'DLV-3', kind: 'deliverable', state: 'open', data: { branch: 'norn/x' } }] });
  assert.equal(dl.carried_by.id, 'DLV-3');
  const later = run('RUN-12', { base: H, head: 'd'.repeat(40), review: acted });   // starts from RUN-10's end commit
  assert.equal(close(r, { items: items(r, later), facts: f }).carried_by.id, 'RUN-12');
});

test('commits off main, nothing after them, read off-main; with a drop event they read dropped', () => {
  const f = facts({ 'RUN-20': { own: 3, on_main: 'no', how: null, took: null, reachable: true } });
  const r = run('RUN-20', { review: acted });
  const c = close(r, { items: items(r), facts: f });
  assert.equal(c.state, 'off-main'); assert.equal(c.words, '3 commits not on main: no pull request, no run - open a pull request, or drop them'); assert.equal(c.carried_by, null);
  const d = run('RUN-20', { review: acted, drop: { why: 'kill criterion fired' } });
  const x = close(d, { items: items(d), facts: f });
  assert.equal(x.state, 'dropped'); assert.equal(x.words, 'dropped: kill criterion fired, kept on branch norn/x'); assert.equal(x.mark.tone, 'muted');
  assert.equal(x.followed.kind, 'ruling', 'the review ruling is the first that followed');
});

test('an unreviewed stopped run reads waits-for-review; a review whose refs name only itself is not a review', () => {
  const f = facts({ 'RUN-30': { own: 0, on_main: 'none' } });
  const r = run('RUN-30', { head: B });
  const c = close(r, { items: items(r), facts: f });
  assert.equal(c.state, 'waits-for-review'); assert.equal(c.mark, null); assert.equal(c.reviewed.kind, 'none');
  const self = run('RUN-30', { head: B, review: { run: 'RUN-91', data: { refs: ['RUN-30', 'RUN-91'], routine: true } } });
  const s = close(self, { items: items(self), facts: f });
  assert.equal(s.reviewed.kind, 'empty'); assert.equal(s.state, 'waits-for-review');
  const dec = { id: 'DEC-9', kind: 'decision', data: { why: 'RUN-30 stopped as a duplicate' }, history: [] };   // a DEC naming it = acted
  assert.equal(close(self, { items: { ...items(self), 'DEC-9': dec }, facts: f }).state, 'closed');
});

test('a run with no base reads unknown and is never green', () => {
  const r = run('RUN-40', { base: null, review: acted });
  const c = close(r, { items: items(r), facts: facts({ 'RUN-40': { own: 0, on_main: 'none' } }), rows: [branchRow({ ahead: 0, merged: true })] });
  assert.equal(c.state, 'unknown'); assert.equal(c.words, 'start commit not recorded'); assert.equal(c.mark, null); assert.equal(c.own.n, null);
  const n = run('RUN-41', { review: acted });   // a base but no scan answer yet
  assert.equal(close(n, { items: items(n), facts: facts({}) }).words, 'not checked against git yet');
});

test('the other fields: why, followed (resume first), branch, worktree, checked_at; a live run has no closure', () => {
  const nx = run('RUN-51', { outcome: 'done' }), r = run('RUN-50', { review: acted, extra: { resume: { next: 'RUN-51' } } });
  const c = close(r, { items: items(r, nx), facts: { ...facts({ 'RUN-50': { own: 0, on_main: 'none' } }), at: '2026-11-30T11:00:00Z' }, rows: [branchRow({ ahead: 1, pr: { number: 3, state: 'merged' } })] });
  assert.equal(c.why.why, 'stopped by the worker'); assert.equal(c.followed.kind, 'resumed'); assert.equal(c.followed.outcome, 'done');
  assert.deepEqual([c.branch.name, c.branch.exists, c.branch.ahead, c.branch.pr.number], ['norn/x', true, 1, 3]);
  assert.equal(c.worktree.exists, true); assert.equal(c.checked_at.stale, true, 'branches.json older than 20 min');
  assert.equal(c.reviewed.by, 'RUN-90'); assert.deepEqual(c.reviewed.refs, ['DEC-7']);
  assert.equal(runClosure(run('RUN-52', { state: 'running' }), { items: {} }), null);
  const lone = run('RUN-53', { lane: 'y', review: acted });
  assert.equal(close(lone, { items: items(lone), facts: facts({}) }).followed.words, 'ruled in DEC-7 (review by RUN-90)');
});

test('laneClosure: nothing_lost when merged or 0 ahead, clean, every ended run closed or dropped, nothing live; its words never advise archiving', () => {
  const r = run('RUN-60', { head: B, review: acted }), lane = { id: 'L:x', kind: 'lane', state: 'active', data: { name: 'x', worktree: 'C:/wt/x', branch: 'norn/x' }, history: [] };
  const f = facts({ 'RUN-60': { own: 0, on_main: 'none' } });
  const ok = laneClosure('x', { items: items(r, lane), facts: f, rows: [branchRow()], now: NOW });
  assert.equal(ok.nothing_lost, true, ok.why.join('; ')); assert.equal(ok.run.state, 'closed'); assert.equal('ready' in ok, false);
  assert.doesNotMatch(String(ok.words), /archive/i, 'the cell states a fact (made no commit), never advice');
  const q = run('RUN-61', { state: 'queued' });
  const no = laneClosure(lane, { items: items(r, lane, q), facts: facts({ 'RUN-60': { own: 0, on_main: 'none' } }, { dirty: 2 }), rows: [branchRow({ ahead: 2, merged: false })], now: NOW });
  assert.equal(no.nothing_lost, false); assert.equal(no.live, 'RUN-61');
  assert.ok(no.why.some(w => /2 ahead/.test(w)) && no.why.some(w => /uncommitted/.test(w)) && no.why.some(w => /RUN-61 is queued/.test(w)));
});

test('reviewKind / actedOn live in closure.mjs (the digest imports this copy)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../engine/lib/digest.mjs', import.meta.url), 'utf8');
  assert.match(src, /import \{ actedOn, reviewKind[ ,\w]*\} from '\.\/closure\.mjs'/); assert.doesNotMatch(src, /const reviewKind =|const actedOn =/);
  assert.equal(reviewKind({ id: 'RUN-1', history: [] }, actedOn([])), 'none');
});
