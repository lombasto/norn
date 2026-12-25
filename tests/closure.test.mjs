// run-closure S1: closure.mjs over fixtures only (pure: no fs, no git) - one case per state of SPEC 2.2, and the traps by name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runClosure, reviewKind, actedOn, MARKS } from '../engine/lib/closure.mjs';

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
  const dl = close(r, { items: items(r), facts: f, dlvs: [{ id: 'DLV-3', kind: 'deliverable', state: 'open', data: { branch: 'norn/x' }, history: [] }] });
  assert.equal(dl.carried_by.id, 'DLV-3');
  const later = run('RUN-12', { base: H, head: 'd'.repeat(40), review: acted });   // starts from RUN-10's end commit
  assert.equal(close(r, { items: items(r, later), facts: f }).carried_by.id, 'RUN-12');
});

// work-order W5 (PLAN 5.2 piece 2): an open deliverable carries work only once its branch is on origin - the pushed branch is the one
// fact "carried" needs; a branch only this machine has is work at risk (red), and the words name the missing push
test('a deliverable whose branch is not on origin does not make its run carried; pushed, it does', () => {
  const r = run('RUN-13', { outcome: 'done' }), f = facts({ 'RUN-13': { own: 2, on_main: 'no', how: null, took: null, reachable: true } });
  const dlvs = [{ id: 'DLV-4', kind: 'deliverable', state: 'open', data: { branch: 'norn/x', lane: 'x' }, history: [] }];
  const local = close(r, { items: items(r), facts: f, dlvs, rows: [branchRow({ ahead: 2, merged: false, where: 'local' })] });
  assert.equal(local.state, 'off-main'); assert.equal(local.carried_by, null); assert.equal(local.mark.tone, 'red');
  assert.equal(local.words, '2 commits not on main: DLV-4\'s branch norn/x is not on GitHub: the tick\'s path to main pushes it, or the lane\'s line says why not');
  const pushed = close(r, { items: items(r), facts: f, dlvs, rows: [branchRow({ ahead: 2, merged: false, where: 'both' })] });
  assert.equal(pushed.state, 'carried'); assert.equal(pushed.carried_by.id, 'DLV-4');
  // a lane's second round on the same deliverable: the merge of its first is no merge of this one, so its new DONE waits for one
  const ev = (e, m, data = {}) => ({ ev: e, ts: `2026-12-01T1${m}:00:00.000Z`, data }), again = [ev('create', 0, { run: 'RUN-1' }), ev('merged', 1, { how: 'pr', pr: 7 }), ev('done', 2, { run: 'RUN-12' })];
  const second = h => close(r, { items: items(r), facts: f, dlvs: [{ ...dlvs[0], merged: h[1].data, history: h }], rows: [branchRow({ ahead: 2, merged: false, where: 'both' })] });
  assert.equal(second(again).carried_by?.id, 'DLV-4'); assert.equal(second(again.slice(0, 2)).state, 'off-main', 'merged and no DONE since: it carries nothing more');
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

// two stopped runs of early December, their lanes archived since, read "waits for review" for good: nobody comes back to them
test('a run whose own lane is archived waits for no review: what git knows of its work stands there', () => {
  const lane = (id, state) => ({ id, kind: 'lane', state, data: { name: 'x' }, history: [] }), home = { id: 'b', bare_home: null };
  const says = (r, lanes, f, ctx) => { const c = close(r, { items: items(r, ...lanes), facts: facts(f), ...ctx }); return `${c.state}: ${c.words}`; };
  const early = run('RUN-30', { base: null, review: { data: { refs: ['RUN-30'] } } }), none = run('RUN-31', { head: B }), gone = lane('L:x', 'archived');
  assert.equal(says(early, [gone], {}), 'unknown: start commit not recorded');
  assert.equal(says(none, [gone], { 'RUN-31': { own: 0, on_main: 'none' } }), 'closed: made no commit');
  for (const s of ['active', 'parked']) assert.equal(says(early, [lane('L:x', s)], {}), 'waits-for-review: waits for review', s);
  // two homes, a lane of the same name in each: the run's own lane decides, whichever stands first in the records
  assert.equal(says(early, [lane('L:a/x', 'archived'), lane('L:b/x', 'active')], {}, { home }), 'waits-for-review: waits for review');
  assert.equal(says(early, [lane('L:a/x', 'active'), lane('L:b/x', 'archived')], {}, { home }), 'unknown: start commit not recorded');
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
  assert.equal(close(lone, { items: items(lone), facts: facts({}) }).followed.words, 'ruled in DEC-7', 'who ruled so stands beside it (reviewed.by)');
  // on no branch (a merge run's worktree: its end names a commit alone) is not "no branch on record" (a killed run: its end names neither)
  const on = o => { const x = run('RUN-54', o), k = close(x, { items: items(x), facts: facts({}) }); return [k.branch?.name ?? null, k.detached]; };
  assert.deepEqual([on({}), on({ branch: null }), on({ state: 'killed', head: null, branch: null })], [['norn/x', false], [null, true], [null, false]]);
});

// 22 December: the lane row asked the deliverables, the Runs page the scan alone: 446 of 2,180 ended runs read "landed" on one page and "not checked
// against git yet" or "lost" on the other. dlvmerge.mjs answerOf is the one rule for both
const dl = (id, state, of, evs = [], stage = 'S1') => ({ id, kind: 'deliverable', state, stage, data: { lane: 'x', branch: 'norn/x' }, history: [{ ev: 'create', ts: AT, data: { run: of } }, ...evs] });
const later = (min, ev, data) => ({ ev, ts: new Date(NOW + min * 60000).toISOString(), data }), merged = later(1, 'merged', { how: 'pr', pr: 9 });
test('its deliverable answers for a run whose commits the scan finds on no branch, or has not read: landed, reverted, dropped, superseded; no answer stays lost', () => {
  const r = run('RUN-60', { outcome: 'done' }), gone = facts({ 'RUN-60': { own: 2, on_main: 'gone', how: null, took: null, reachable: false } });
  const of = (f, ...dlvs) => { const c = close(r, { items: items(r), facts: f, dlvs }); return [c.state, c.words]; };
  assert.deepEqual(of(gone, dl('DLV-1', 'merged', 'RUN-60', [merged])), ['closed', 'landed as PR #9 (its branch was rewritten before the merge)']);
  assert.deepEqual(of(facts({}), dl('DLV-1', 'merged', 'RUN-60', [merged])), ['closed', 'landed as PR #9']);
  // RUN-303 was killed 15 s after its start, RUN-307 did the work, and both read "landed as PR #29": what is not read of the run is not said of it
  assert.deepEqual(of(facts({}), dl('DLV-3', 'merged', 'RUN-61', [merged])), ['closed', 'its lane landed as PR #9'], 'the deliverable names a later run, its own commits are not known');
  assert.deepEqual(of(gone, dl('DLV-1', 'open', 'RUN-60', [merged, later(2, 'revert', { how: 'git', commit: 'abc1234def' })])), ['off-main', 'PR #9 merged, then reverted on main (abc1234)']);
  assert.deepEqual(of(gone, dl('DLV-1', 'dropped', 'RUN-60', [later(1, 'drop', { why: 'not wanted' })])), ['dropped', 'DLV-1 dropped: not wanted']);
  assert.deepEqual(of(gone, dl('DLV-1', 'superseded', 'RUN-60', [later(1, 'supersede', { by: 'DLV-2', why: 'one PR for both' })])), ['dropped', 'DLV-1 superseded by DLV-2: one PR for both']);
  assert.deepEqual(of(gone), ['lost', '2 commits on no branch (reset or deleted)']);
  assert.deepEqual(of(gone, dl('DLV-3', 'merged', 'RUN-61', [merged])), ['lost', '2 commits on no branch (reset or deleted)'], 'another stage\'s merge does not carry commits somebody threw away');
  const again = run('RUN-61', { outcome: 'done' }), c = close(r, { items: items(r, again), facts: gone, dlvs: [dl('DLV-3', 'merged', 'RUN-61', [merged])] });
  assert.deepEqual([c.state, c.words], ['closed', 'landed as PR #9 (its branch was rewritten before the merge)'], 'a later run of its own stage took them there');
});

// 2 December: RUN-555, the merge run after the stopped RUN-532, opened PR #75 for its commits, and RUN-532 read "no pull request, no run - open a pull request, or drop them" for 230 min
test('a stopped run whose merge run opened the pull request: that one is open for its commits, also after another build of its branch', () => {
  const r = run('RUN-70', { review: acted }), m = run('RUN-72', { stage: 'MERGE', outcome: 'done' }), f = facts({ 'RUN-70': { own: 2, on_main: 'no', how: null, took: null, reachable: true } });
  const d = dl('DLV-1', 'open', 'RUN-60', [later(1, 'merged', { how: 'pr', pr: 74 }), later(2, 'pr', { run: 'RUN-72', number: 75, url: 'https://example.test/pull/75' })]);
  const says = (...more) => { const c = close(r, { items: items(r, m, ...more), facts: f, dlvs: [d] }); return [c.state, c.words]; };
  assert.deepEqual(says(), ['carried', '2 commits not on main: pull request #75 is open for them']);
  assert.deepEqual(says(run('RUN-71', { stage: 'S2', outcome: 'done' })), ['carried', '2 commits not on main: pull request #75 is open for them'], 'a pull request takes all that its branch has');
});

// PR #309 merged once the next stage had ended: no event names that merge, and the Runs page said "landed as PR #310" of its run, beside the lane line's PR #309
test('a run landed as the pull request that took its commits: one that merged after the next stage\'s end, and none that GitHub closed', () => {
  const r = run('RUN-60', { outcome: 'done' }), pr = (min, n) => later(min, 'pr', { number: n, url: `https://example.test/pull/${n}` });
  const says = (evs, row) => { const c = close(r, { items: items(r), facts: facts({}), dlvs: [dl('DLV-1', 'open', 'RUN-60', evs)], pr_rows: { 'DLV-1': row } }); return [c.state, c.words]; };
  const next = [pr(1, 5), later(2, 'done', { run: 'RUN-61' }), pr(3, 6)], late = { 'https://example.test/pull/5': { at: AT, head: null } };
  assert.deepEqual(says([...next, later(4, 'merged', { how: 'pr', pr: 6 })], { late }), ['closed', 'landed as PR #5']);
  assert.deepEqual(says(next, { number: 6, state: 'open', at: AT, late }), ['closed', 'landed as PR #5'], 'the next stage\'s is open');
  assert.deepEqual(says([pr(1, 5), later(4, 'merged', { how: 'git', tip: H, merge_commit: H })], { number: 5, state: 'closed', at: AT }), ['closed', 'landed on main'], 'closed, then merged by hand');
});

// DLV-b-303 stood parked for 206 min on 12 December: "waits for its merge" on the Runs page, "its merge is parked by the controller" on the lane. 9 more parks of another project read the same
test('commits off main whose deliverable nothing merges say so: parked, refused, its pull request closed without a merge; a hand-off nobody went on from has its next session to come', () => {
  const r = run('RUN-60', { outcome: 'done' }), no = { own: 2, on_main: 'no', how: null, took: null, reachable: true }, f = facts({ 'RUN-60': no, 'RUN-61': no }), row = (number, state) => ({ number, state, at: AT });
  const pr = n => later(1, 'pr', { number: n, url: `https://example.test/pull/${n}` }), park = later(2, 'park', { why: 'the owner looks at it first' }), refuse = later(2, 'refuse', { tip: H, why: 'a test is red' });
  const says = (d, pr_rows = {}, x = r) => { const c = close(x, { items: items(x), facts: f, dlvs: d ? [d] : [], pr_rows }); return [c.state, c.words]; };
  assert.deepEqual(says(dl('DLV-1', 'open', 'RUN-60', [pr(5)]), { 'DLV-1': row(5, 'open') }), ['carried', '2 commits not on main: pull request #5 is open for them']);
  assert.deepEqual(says(dl('DLV-1', 'parked', 'RUN-60', [pr(5), park]), { 'DLV-1': row(5, 'open') }), ['carried', '2 commits not on main: DLV-1 is parked: the owner looks at it first']);
  assert.deepEqual(says(dl('DLV-1', 'open', 'RUN-60', [refuse])), ['carried', '2 commits not on main: DLV-1 is refused: a test is red']);
  assert.deepEqual(says(dl('DLV-1', 'parked', 'RUN-60', [park]), {}, run('RUN-61')), ['carried', '2 commits not on main: DLV-1 is parked: the owner looks at it first'], 'the lane\'s deliverable, for a stopped run no event names');
  assert.deepEqual(says(dl('DLV-1', 'open', 'RUN-60', [pr(5)]), { 'DLV-1': row(5, 'closed') }), ['off-main', '2 commits not on main: PR #5 closed without a merge: reopen, park or drop it']);
  assert.deepEqual(says(dl('DLV-1', 'open', 'RUN-60', [pr(5), pr(6)]), { 'DLV-1': row(6, 'open') }), ['carried', '2 commits not on main: pull request #6 is open for them'], 'closed, and a second one opened');
  assert.deepEqual(says(null, {}, run('RUN-61', { outcome: 'handoff' })), ['off-main', '2 commits on its branch, not on main yet: its next session goes on from them'], 'a hand-off refused by the session limit');
});

// git ancestry still says yes after a revert, so the scan's yes hid the one event that knows
test('a run whose merge was reverted is off main, also where the scan finds its commits on main, until a later merge brings them back', () => {
  const r = run('RUN-60', { outcome: 'done' }), f = facts({ 'RUN-60': { own: 2, on_main: 'yes', how: 'on main', took: { sha: 'c'.repeat(40), at: AT, pr: 9 }, reachable: true } });
  const says = (...evs) => { const c = close(r, { items: items(r), facts: f, dlvs: [dl('DLV-1', 'open', 'RUN-60', evs)] }); return [c.state, c.words]; }, revert = later(2, 'revert', { how: 'git', commit: 'abc1234def' });
  assert.deepEqual(says(merged), ['closed', '2 commits on main, taken by PR #9']);
  assert.deepEqual(says(merged, revert), ['off-main', 'PR #9 merged, then reverted on main (abc1234)']);
  assert.deepEqual(says(merged, revert, later(3, 'merged', { how: 'pr', pr: 12 })), ['closed', '2 commits on main, taken by PR #9'], 'brought back');
});

// 366 of the 366 DONE runs whose own diff had files got a deliverable, at most 166 s after their end; 41 changed nothing (both projects, to 22 December)
test('until a scan has read a done run its own end speaks: nothing changed made no commit, a change is a delivery on its way for 5 min, then not checked', () => {
  const r = (files, head = files ? H : B) => { const x = run('RUN-9', { outcome: 'done', head }); x.end.own_diff = { files }; return x; }, at = m => Date.parse(AT) + m * 60e3;
  const says = (x, now, runs = {}) => { const c = runClosure(x, { now, items: items(x), facts: facts(runs) }); return [c.state, c.words]; };
  assert.deepEqual(says(r(0), at(1)), ['closed', 'made no commit']);
  assert.deepEqual([says(r(3), at(1)), says(r(3), at(5))], [['unknown', 'its delivery is being recorded'], ['unknown', 'not checked against git yet']]);
  assert.deepEqual(says(r(0, H), at(1)), ['unknown', 'its delivery is being recorded'], 'a merge commit changes no file of its own, and it is work: RUN-2070 read "no commit"');
  assert.deepEqual(says(r(0), at(1), { 'RUN-9': { own: 2, on_main: 'yes', how: 'on main', took: null } }), ['closed', '2 commits on main (on main)'], 'the scan answers once it has read it');
  assert.deepEqual(says(run('RUN-9', { outcome: 'done' }), at(1)), ['unknown', 'not checked against git yet'], 'an end with no diff says nothing');
});

test('what followed names the run that went on, never the queue entry it was, and else the stop\'s own words', () => {
  const entry = (id, to, ev = 'fill') => ({ ...run(id, { state: ev === 'fill' ? 'filled' : 'withdrawn' }), [ev]: { next: to } }), went = run('RUN-79', { outcome: 'done', lane: 'y' });
  const killed = (id, intent) => { const r = run(id, { state: 'killed' }); r.end = undefined; r.history = [r.history[0], { ev: 'kill', by: 'controller', ts: AT, data: { why: 'ruled', intent } }]; return r; };
  const said = (r, ...more) => { const { kind, id, words } = close(r, { items: items(r, went, ...more), facts: facts({}) }).followed; return [kind, id, words]; };
  assert.deepEqual(said(run('RUN-70', { extra: { resume: { next: 'RUN-71' } } }), entry('RUN-71', 'RUN-72', 'withdraw'), entry('RUN-72', 'RUN-79')), ['resumed', 'RUN-79', 'resumed by RUN-79 (done)']);
  assert.deepEqual(said(run('RUN-70'), entry('RUN-71', 'RUN-79')), ['later', 'RUN-79', 'followed by RUN-79 (done)'], 'a later entry of its stage');
  assert.deepEqual(said(run('RUN-70'), entry('RUN-71', undefined, 'withdraw')), ['nothing', null, 'nothing followed'], 'withdrawn for good: no run came of it');
  // two runs of a lane that name no stage are one piece of work when they have one brief
  const bare = (id, brief) => run(id, { stage: undefined, extra: { data: { ...run(id).data, stage: undefined, brief } } });
  assert.deepEqual([['a.md', 'a.md'], ['a.md', 'b.md'], [undefined, undefined]].map(([x, y]) => said(bare('RUN-70', x), bare('RUN-78', y))[1]), ['RUN-78', null, null]);
  // its review names the run of the lane that goes on, of another stage: 2 such runs of one project read "nothing followed" (22 December). A reviewer, or a run of another lane, is no successor
  const next = (id, o = {}) => run(id, { stage: 'S9', ...o }), by = (...refs) => run('RUN-70', { review: { run: 'RUN-75', data: { refs } } });
  assert.deepEqual(said(by('RUN-72'), next('RUN-72')), ['later', 'RUN-72', `followed by RUN-72 (${next('RUN-72').end.outcome})`]);
  assert.deepEqual([said(by('RUN-72'), next('RUN-72', { lane: 'other' }))[0], said(by('RUN-60'), next('RUN-60'))[0]], ['nothing', 'nothing']);
  assert.deepEqual(said(killed('RUN-70', { kind: 'superseded', run: 'RUN-71' }), { ...entry('RUN-71', 'RUN-79'), data: { lane: 'y', stage: 'S4' } }), ['replaced', 'RUN-79', 'replaced by RUN-79 (done)']);
  assert.deepEqual(said(killed('RUN-70', { kind: 'paused', hand: true })), ['meant', null, 'paused until resumed by hand']);
  assert.deepEqual(said(killed('RUN-70', { kind: 'discarded', ruling: 'DEC-4' })), ['meant', 'DEC-4', 'discarded by DEC-4']);
});

// 743 runs of two projects said "nothing followed", 712 of them DONE with their work on main: of 139 the merge came next (RUN-2059, then RUN-2064 with its PR)
test('"nothing followed" is said of a badly ended run whose work is open, never of a DONE one or of work that landed, was dropped or is carried', () => {
  const words = (o, f = {}, more = {}) => { const r = run('RUN-70', { review: { run: 'RUN-90', data: { refs: ['RUN-70'] } }, ...o }), c = close(r, { items: items(r), facts: facts({ 'RUN-70': f }), ...more }); return [c.state, c.followed.kind, c.followed.words]; };
  const main = { own: 2, on_main: 'yes', how: 'on main', took: null }, off = { own: 2, on_main: 'no', how: null, took: null, reachable: true };
  assert.deepEqual(words({ outcome: 'done' }, main), ['closed', 'nothing', '']);
  assert.deepEqual(words({ outcome: 'done' }, off), ['off-main', 'nothing', ''], 'DONE: no run has to follow');
  assert.deepEqual(words({}, main), ['closed', 'nothing', '']);
  assert.deepEqual(words({ drop: { why: 'not wanted' } }, off)[2], 'dropped: not wanted');
  assert.deepEqual(words({}, off, { rows: [branchRow({ ahead: 2, merged: false, pr: { number: 12, state: 'open', url: null } })] }), ['carried', 'nothing', '']);
  assert.deepEqual([words({}, off), words({}, { own: 0, on_main: 'none' })], [['off-main', 'nothing', 'nothing followed'], ['waits-for-review', 'nothing', 'nothing followed']]);
});

// every merge run of a lane has the one stage name: RUN-1874 took PR #311 to main and read "followed by RUN-2039", the merge of #348 (81 of 115 such pairs of two projects)
test('a merge run is followed by the next one of the same work, not by one that started once that work had landed', () => {
  const m = (id, min, o = {}) => run(id, { stage: 'MERGE', outcome: 'done', review: { run: 'RUN-90', data: { refs: [id] } }, extra: { created: later(min).ts }, ...o });
  const says = (stage, ...evs) => { const r = m('RUN-70', 0, { stage }), { kind, id, words } = close(r, { items: items(r, m('RUN-79', 4, { stage })), facts: facts({}), dlvs: [dl('DLV-1', 'open', 'RUN-69', evs)] }).followed; return [kind, id, words]; };
  const pr = (min, number, run) => later(min, 'pr', { run, number, url: `https://example.test/pull/${number}` }), done = later(3, 'done', { run: 'RUN-75' }), at = min => later(min, 'merged', { how: 'pr', pr: 311 });
  assert.deepEqual(says('MERGE', pr(1, 311), at(2), done, pr(5, 348, 'RUN-79')), ['nothing', null, '']);
  assert.deepEqual(says('MERGE', pr(1, 311, 'RUN-70'), done, at(5)), ['later', 'RUN-79', 'followed by RUN-79 (done)'], 'the pull request was still open: the second run brought it the next stage');
  assert.deepEqual(says('S1', pr(1, 311), at(2), done)[1], 'RUN-79', 'any other stage: its next round');
});

// 84 hand-offs of both projects read "waits for review" from their end to the next merge of their lane, 82 min at the median (8 to 21 December)
test('a run that was resumed goes on as its next session, under the id that session runs as; nobody reviews it. Not resumed, it waits for review', () => {
  const entry = { ...run('RUN-71', { state: 'filled' }), fill: { next: 'RUN-79' } }, next = run('RUN-79', { state: 'running' });
  const says = (r, ...more) => { const c = close(r, { items: items(r, ...more), facts: facts({}) }); return [c.state, c.words]; };
  const hand = resume => run('RUN-70', { outcome: 'handoff', extra: resume ? { resume } : {} });
  assert.deepEqual(says(hand({ next: 'RUN-71' }), entry, next), ['carried', 'goes on as RUN-79']);
  assert.deepEqual(says(hand({ refused: 'cap 4 reached' })), ['waits-for-review', 'waits for review']);
  assert.deepEqual(says(hand(null)), ['waits-for-review', 'waits for review'], 'no verdict yet');
  assert.deepEqual(says(hand({ next: 'RUN-71' }), { ...run('RUN-71', { state: 'withdrawn' }), withdraw: {} }), ['waits-for-review', 'waits for review'], 'its next session was withdrawn: nothing goes on');
});

test('a killed run has no end commit: the one the scan took for it closes it, and with none the words say that no scan will answer', () => {
  const r = run('RUN-80', { state: 'killed', head: null, review: acted }), of = f => { const c = close(r, { items: items(r), facts: facts({ 'RUN-80': f }) }); return [c.state, c.words]; };
  assert.deepEqual(of({ own: null, on_main: 'unknown' }), ['unknown', 'end commit not recorded']);
  assert.deepEqual(of({ own: 2, on_main: 'yes', how: 'on main', took: null, left: H }), ['closed', '2 commits on main (on main)']);
  assert.deepEqual(of({ own: 0, on_main: 'none', left: B }), ['closed', 'made no commit']);
});

test('reviewKind / actedOn live in closure.mjs (the digest imports this copy)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../engine/lib/digest.mjs', import.meta.url), 'utf8');
  assert.match(src, /import \{ actedOn, reviewKind[ ,\w]*\} from '\.\/closure\.mjs'/); assert.doesNotMatch(src, /const reviewKind =|const actedOn =/);
  assert.equal(reviewKind({ id: 'RUN-1', history: [] }, actedOn([])), 'none');
});
