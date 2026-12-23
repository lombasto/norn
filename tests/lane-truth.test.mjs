// LANE-TRUTH (owner 2026-11-20, P0): one answer to "is this work on main" (dlvmerge.mjs landedOf for a record, the lane's state of
// lanestate.mjs for a lane) for every reader - the PR track, the Inbox, norn_inbox (mcp.mjs controllerTodo over todoLanes), the archive
// gate, the tick, STATUS.md and another home's copies (what a Lanes row says of it: lane-state.test.mjs). One test
// per evidence case of the brief (rm29, rm26, solve-shack model-tab-residual-trail, the done-not-merged count, the controller to-act count)
// plus the git fixtures: a cherry-equal branch, a branch deleted after its merged PR, a branch renamed norn/x -> norn/b/x.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { landedOf, dlvMerged } from '../engine/lib/dlvmerge.mjs';
import { tickLanes } from '../engine/lib/lifecycle.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneWorld, lanesState } from '../engine/lib/lanestate.mjs';
import { deliverablesView, latchMerged, mergeBacklog, loadDeliverables, onRunDone, formatDeliverable } from '../engine/lib/deliverables.mjs';
import { renderDeliverable } from '../engine/dash/ui.mjs';
import { dlvCopyRow } from '../engine/lib/roadmap.mjs';
import { controllerTodo, todoLanes } from '../engine/lib/mcp.mjs';
import { claimFree } from '../engine/lib/tick.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { buildStatus } from '../engine/lib/status.mjs';

test.after(cleanTmp);
const NOW = Date.parse('2026-11-20T18:00:00Z'), H = 3600e3, at = h => () => new Date(NOW + h * H);
const rec = (state, ev, h) => record(state, ev, { views: false, now: at(h) });
const lane = (state, name, h = -30) => rec(state, { kind: 'lane', ev: 'create', id: `L:${name}`, by: 'owner', data: { name } }, h);
const park = (state, name, why, h = -2) => rec(state, { kind: 'lane', ev: 'park', id: `L:${name}`, by: 'checkin', data: { why } }, h);
const run = (state, name, h, outcome, extra = {}) => { const id = rec(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: name, ...extra } }, h).id;
  rec(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, ...(outcome === 'stopped' ? { why: 'reds' } : {}) } }, h + 0.5); return id; };
const dlv = (state, name, o = {}, h = -20) => rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: o.repo ?? 'C:/r', branch: o.branch ?? `norn/${name}`, lane: name, tip: o.tip ?? 'abc1234', run: o.run, delivers: name } }, h).id;
const prEv = (state, id, n, h = -10) => rec(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url: `https://github.com/o/r/pull/${n}`, number: n } }, h);
const mergedEv = (state, id, n, h = -5) => rec(state, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'pr', pr: n, url: `https://github.com/o/r/pull/${n}`, merged_at: new Date(NOW + h * H).toISOString() } }, h);
const noGit = () => null;
// the lane's one answer (lanestate.mjs) as [state, reason, who, acts]; world: what a test adds to the state dir's files (laneWorld's extra)
const stateOf = (state, name, world = {}) => { const s = lanesState(laneWorld(state, { now: NOW, ...world })).find(x => x.lane === name); return [s.state, s.reason, s.who, s.acts]; };
// one fact of the lane's state as [words, tone] (the delivery fact: what the lane's deliverable says of its landing)
const factOf = (state, name, key) => { const f = lanesState(laneWorld(state, { now: NOW })).find(x => x.lane === name).facts.find(x => x.key === key); return f ? [f.words, f.tone] : null; };
// norn_inbox's verdict on a record, over the lanes' states as the MCP server reads them (mcp.mjs todoLanes)
const todo = (state, id) => controllerTodo(loadState(state).items[id], todoLanes(state, { now: NOW }), state);
// branches.json in the scan's shape (branches.mjs scanRuns; tests/helpers/lane-fixture.mjs b.git): finished needs it read after the run's end
const scan = (state, h, runs = {}, worktrees = []) => fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ at: new Date(NOW + h * H).toISOString(), runs, refs: [], worktrees }));

test('rm29: a parked lane whose PR merged reads Parked with its landing and asks nothing - Norn has it (LANE-TRUTH, Q-b-122 b); the tick leaves it', () => {
  const state = mkTmp('lt-rm29-');
  lane(state, 'rm29'); const r = run(state, 'rm29', -25, 'done');
  const d = dlv(state, 'rm29', { run: r }); prEv(state, d, 29); mergedEv(state, d, 29, -6);
  park(state, 'rm29', 'DEC-b-31 ruled RUN-b-418; r2 brief ready - start it when merge backlog row 0c clears');
  assert.deepEqual(factOf(state, 'rm29', 'delivery'), ['landed as PR #29', 'green'], 'its work is on main');
  // a park set after the work reached main stands (PLAN scenario 44, C1 F16): the lane reads Parked by its parker, no archive act - the
  // tick archives it no more; its work is on main, so Norn has it (who) and the check-in's own archive passes the guard
  assert.deepEqual(stateOf(state, 'rm29'), ['parked', 'Parked by the check-in, indefinitely: DEC-b-31 ruled RUN-b-418; r2 brief ready - start it when merge backlog row 0c clears; its work is on main', 'Norn', []]);
  assert.equal(todo(state, 'L:rm29'), null, 'LANE-TRUTH (20 November): a parked lane whose PR merged asks nothing - norn_inbox lists no park of it');
  assert.equal(controllerTodo(loadState(state).items['L:rm29']), 'parked lane', 'without the lanes\' states: as before');
  assert.deepEqual(tickLanes(state, { now: NOW, git: noGit }), []); assert.equal(loadState(state).items['L:rm29'].state, 'parked');
  rec(state, { kind: 'lane', ev: 'archive', id: 'L:rm29', by: 'checkin', data: { why: 'its work is on main' } }, -1);
  assert.equal(loadState(state).items['L:rm29'].state, 'archived');
});

test('rm26: a superseded deliverable whose PR merged long ago ships, is superseded on the PR track (never PR, never dropped), never in the merge backlog', () => {
  const state = mkTmp('lt-rm26-');
  lane(state, 'rm26'); const r = run(state, 'rm26', -25, 'done');
  const d = dlv(state, 'rm26', { run: r }); prEv(state, d, 28);
  rec(state, { kind: 'deliverable', ev: 'supersede', id: d, by: 'checkin', data: { by: '3a55f8fc8', why: 'its branch merged on main as PR #28 (3a55f8fc8)' } }, -4);
  assert.equal(landedOf(loadDeliverables(state)[d]).how, 'superseded');
  const row = { id: d, lane: 'rm26', state: 'done', record_state: 'superseded', superseded: { by: '3a55f8fc8' }, pr: { url: 'u', number: 28 }, branch: 'norn/b/rm26', done_utc: new Date(NOW - 25 * H).toISOString() };
  // the PR track is the Lanes row's delivery fact's: superseded is its own word off the track - other work carries it (the fact's words
  // name the commit), so it is never PR (an open one to merge), never dropped (given up) and never this delivery's own merge
  const said = laneRows(laneWorld(state, { now: NOW })).find(l => l.name === 'rm26').said.find(f => f.key === 'delivery');
  assert.equal(said?.track?.step, 'superseded', 'the PR track: superseded, not PR and not dropped'); assert.match(said.words, /superseded by 3a55f8fc8: its branch merged on main as PR #28/);
  assert.equal(mergeBacklog([row]).n, 0, 'not in the merge backlog');
  // the listing: the PR of a superseded deliverable reads merged (no GitHub answer cached for it)
  const repo = mkTmp('lt-rm26-repo-'); g(repo, 'init', '-q', '-b', 'main'); write(repo, 'a', 'a'); commitAll(repo, 'init');
  const rows = deliverablesView({ stateDir: state, project: { name: 't', root: repo, deliverables: { target: 'main' } }, now: NOW }).rows;
  assert.equal(rows[0].prs[0].state, 'merged');
  // 22 December: 43 landed ones read "PR #28 open (stuck)" and nine superseded ones "cannot tell if merged"
  assert.deepEqual([rows[0].pr.state, rows[0].pr.stuck], ['merged', false], 'nobody asked GitHub about it: it merged with its deliverable, it is not stuck');
  assert.match(formatDeliverable(rows[0]), /^\S+ superseded .*PR #28 \| superseded by 3a55f8fc8: its branch merged on main as PR #28/);
  const html = renderDeliverable({ ...rows[0], state: 'unknown' }, { now: NOW });
  assert.match(html, /superseded<\/span>[^]*by <span class="mono">3a55f8fc8<\/span>: its branch merged on main/); assert.doesNotMatch(html, /cannot tell<|deliverables ask|deliverables park/);
});

test('a merged deliverable whose PR GitHub was never asked about: the PR merged with it, not open for days', () => {
  const state = mkTmp('lt-asked-'), repo = mkTmp('lt-asked-repo-'); g(repo, 'init', '-q', '-b', 'main'); write(repo, 'a', 'a'); commitAll(repo, 'init');
  const d = dlv(state, 'x', { repo: repo.replace(/\\/g, '/') }, -200); prEv(state, d, 24, -199);
  const row = () => deliverablesView({ stateDir: state, project: { name: 't', root: repo, deliverables: { target: 'main' } }, now: NOW }).rows[0];
  assert.deepEqual([row().pr.state, row().pr.stuck], ['open', true], 'not merged, open past policy.pr.stuck_h');
  mergedEv(state, d, 24, -190);
  assert.deepEqual([row().state, row().pr.state, row().pr.stuck], ['merged', 'merged', false]);
  assert.match(formatDeliverable(row()), /merged .*PR #24/); assert.doesNotMatch(formatDeliverable(row()), /open|stuck/);
});

test('solve-shack model-tab-residual-trail: parked "archive refused" with DLV-24 merged -> asks nothing until the scan, Finished on the landing, archives', () => {
  const state = mkTmp('lt-ss-');
  const L = 'model-tab-residual-trail';
  lane(state, L); const b = run(state, L, -28, 'done'); const m = run(state, L, -26, 'stopped', { stage: 'MERGE' });
  const d = dlv(state, L, { run: b, tip: 'dbe4f3fa69fe77c9cc4eb44ed67fd20d525ffe01' }); prEv(state, d, 17, -24);
  park(state, L, 'work landed on main (DEC-36, RUN-229 landed); archive refused: engine reads DLV-24 unmerged though git cherry shows it on main', -20);
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: `L:${L}`, by: 'checkin', data: { why: 'landed' } }, -19),
    e => e.message === `L:${L} cannot be archived: ${b}: PR #17: state not read from GitHub yet - land that work or rule it dropped first (norn runs drop / norn branches drop), or archive it as the owner with an override (data.override: the why)` || assert.fail(e.message), 'before the latch: the gate holds');
  mergedEv(state, d, 17, -15);
  // the stopped MERGE run's lane answers with its build's work: landed as PR #17 (the merge is later than the park). The records alone
  // leave its worktree unchecked (idle, the next scan's); the scan read after the run's end finishes it - the MERGE run unreviewed, so the
  // tick's rule waits for the check-in (DEC-99)
  assert.deepEqual(stateOf(state, L), ['idle', `Idle: ${b} landed as PR #17; its worktree is not checked yet (no git facts read)`, 'Norn (the next scan)', []]);
  assert.deepEqual([todo(state, m), todo(state, `L:${L}`)], [null, null], 'the next scan moves it, not the controller: its unreviewed MERGE run and its park ask nothing');
  scan(state, -1.5, { [b]: { own: 1, on_main: 'yes', how: 'PR merged', took: { pr: 17 }, reachable: null }, [m]: { own: 0, on_main: 'none', how: null, took: null, reachable: null } });
  assert.deepEqual(stateOf(state, L), ['finished', `Finished: ${b} landed as PR #17`, 'the check-in', ['archive']]);
  assert.deepEqual([todo(state, m), todo(state, `L:${L}`)], ['unreviewed run', 'parked lane'], 'S3b: Finished, the check-in moves it next - its unreviewed MERGE run and its park record are the controller\'s to-do (the lane hooks said nothing: the work shipped)');
  rec(state, { kind: 'lane', ev: 'archive', id: `L:${L}`, by: 'checkin', data: { why: 'its work is on main' } }, -1);   // the gate reads the same truth
  assert.equal(loadState(state).items[`L:${L}`].state, 'archived');
});

// The lane's answer is its newest run's: the earlier landing (PR #5) is the run before, never the lane's state. The stopped run's commits
// on main by git alone wait for the check-in's review (DEC-99); reviewed with a ruling the lane is Finished, and the tick archives it after
// its archive days, landed by a deliverable or not
test('Sappers DEC-99: a lane whose newest run ended STOPPED after its earlier work landed waits for the review of that run, then for its archive days', () => {
  const state = mkTmp('lt-review-');
  lane(state, 'p1'); const b = run(state, 'p1', -28, 'done'); const s = run(state, 'p1', -2, 'stopped');
  const d = dlv(state, 'p1', { run: b }); prEv(state, d, 5, -24); mergedEv(state, d, 5, -20);
  scan(state, -1.2, { [s]: { own: 2, on_main: 'yes', how: 'patches on main', took: null, reachable: null } });
  assert.deepEqual(stateOf(state, 'p1'), ['stopped', `${s} stopped: reds; its 2 commits are on main (patches on main); waits for the check-in's review`, 'the controller', []]);
  assert.deepEqual(tickLanes(state, { now: NOW, git: noGit }), [], 'unreviewed: not archived');
  assert.equal(loadState(state).items['L:p1'].state, 'active');
  rec(state, { kind: 'run', ev: 'review', id: s, by: 'checkin', data: { refs: ['DEC-99'] } }, -1);
  assert.deepEqual(stateOf(state, 'p1'), ['finished', `Finished: ${s} landed on main (stopped; DEC-99)`, 'Norn', ['archive']]);
  assert.deepEqual(tickLanes(state, { now: NOW, git: noGit }), [], 'reviewed: Finished, and its 7 days run from that run\'s end');
  assert.equal(loadState(state).items['L:p1'].state, 'active');
  assert.deepEqual(tickLanes(state, { now: NOW + 7 * 24 * H, git: noGit }).map(x => [x.id, x.rule, x.refused ?? null]), [['L:p1', 'finished', null]], 'its days are over: the tick archives it');
  assert.equal(loadState(state).items['L:p1'].state, 'archived');
});

test('a deliverable copy: another home\'s merged DLV is merged and at its target, never DONE-not-merged', () => {
  const copy = (evs, state = 'open') => ({ id: 'DLV-a-7', home: 'a', state, created: '2026-11-19T10:00:00Z', data: { branch: 'norn/a/x', lane: 'x', delivers: 'x' },
    history: [{ ev: 'create', ts: '2026-11-19T10:00:00Z' }, ...evs] });
  const m = dlvCopyRow(copy([{ ev: 'merged', ts: 't', data: { how: 'pr', pr: 7 } }]));
  assert.equal(m.state, 'merged'); assert.equal(m.at_target, true); assert.equal(m.merge_pr, 7);
  const open = dlvCopyRow(copy([])); assert.equal(open.state, 'done'); assert.equal(open.at_target, false);
  const redone = dlvCopyRow(copy([{ ev: 'merged', ts: 't', data: { how: 'pr', pr: 7 } }, { ev: 'done', ts: 't2', data: {} }]));
  assert.equal(redone.state, 'done', 'a DONE after the merge = new work, not merged');
  assert.equal(mergeBacklog([m]).n, 0, 'a merged copy is not in the done-not-merged count');
  assert.equal(dlvCopyRow(copy([]), Date.parse('2026-11-22T10:00:00Z')).days, 3, 'its age from its DONE, as this home\'s own rows');
  const sup = dlvCopyRow(copy([{ ev: 'supersede', ts: 't', data: { by: 'DLV-b-7', why: 'home b landed it' } }], 'superseded'));
  assert.deepEqual([sup.superseded, sup.at_target], [{ by: 'DLV-b-7', why: 'home b landed it', at: 't' }, true]);
});

// LANE-TRUTH (Q-b-122 b, DEC-b-328): a parked lane whose delivery fact reads landed moves to Norn and asks nothing; any other park of a
// check-in is the controller's to lift, so it asks. A lane with no run and no deliverable has no delivery fact, whatever the scan says of
// its branches: the lane hooks of 20 November asked nothing of no-branch and on-main once the scan had read them, the owner's answer
// names the delivery fact
test('needs you: a parked lane with shipped work asks nothing; no branch left, nothing off main or unlanded work is the controller\'s, so each asks', () => {
  const state = mkTmp('lt-needs-'), names = ['shipped-one', 'no-branch', 'on-main', 'has-branch'];
  for (const n of names) { lane(state, n); park(state, n, 'deferred'); }
  const d = dlv(state, 'shipped-one', { run: run(state, 'shipped-one', -25, 'done') }); mergedEv(state, d, 30); dlv(state, 'has-branch');
  const ask = n => [stateOf(state, n)[2], todo(state, `L:${n}`)], each = [['Norn', null], ...names.slice(1).map(() => ['the controller', 'parked lane'])];
  assert.deepEqual(names.map(ask), each, 'no branch scan yet: the shipped lane asks nothing, as on 20 November ([false, true, true, true])');
  fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ at: new Date(NOW).toISOString(), refs: [{ name: 'norn/has-branch', merged: false }, { name: 'norn/on-main', merged: true }] }));
  assert.deepEqual(names.map(ask), each, 'the scan read: a branch is no delivery fact - no-branch and on-main still ask');
  const items = Object.values(loadState(state).items), sts = todoLanes(state, { now: NOW });
  assert.equal(items.filter(i => controllerTodo(i, sts, state)).length, 3, 'norn_inbox counts the three parks whose work did not land (20 November: 1)');
});

// ---------- the git fixtures ----------
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
function g(repo, ...a) { return execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim(); }
function write(repo, f, text) { fs.writeFileSync(path.join(repo, f), text + '\n'); }
function commitAll(repo, msg) { g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); }
function repoWith(branch) {
  const repo = mkTmp('lt-repo-'); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, 'a.txt', 'a'); commitAll(repo, 'init');
  g(repo, 'checkout', '-q', '-b', branch); write(repo, 'b.txt', 'b'); const tip = commitAll(repo, 'feat: b');
  g(repo, 'checkout', '-q', 'main'); write(repo, 'c.txt', 'c'); commitAll(repo, 'main moves on');
  return { repo, tip };
}
const project = repo => ({ name: 't', root: repo, deliverables: { target: 'main' } });

// An earlier DONE landed, but a STOPPED stage can leave work without recording another deliverable or path. The lane's answer is that
// stopped run's (the landing is the run before), from the scan read after its end - written here as the scan finds the repo: its commit
// not on main (commit, branch-only), its worktree with an uncommitted file (dirty), nothing (clean). The tick archives none of them (the
// clean one is Finished, its archive days run from the stopped run's end); the guard refuses work main lacks with the state's reason.
const OFF1 = '1 commit not on main: no pull request, no run - open a pull request, or drop them';
for (const work of ['commit', 'dirty', 'clean', 'branch-only']) test(`lane-live-work A: stopped after a landed delivery, ${work}`, () => {
  const { repo, tip } = repoWith('norn/next'), state = mkTmp('lt-next-');
  g(repo, 'merge', '-q', '--no-edit', 'norn/next'); g(repo, 'checkout', '-q', 'norn/next'); g(repo, 'merge', '-q', '--no-edit', 'main');
  lane(state, 'next'); const first = run(state, 'next', -25, 'done', work === 'branch-only' ? {} : { worktree: repo });
  const d = dlv(state, 'next', { repo, tip, run: first }); mergedEv(state, d, 51);
  if (work === 'commit' || work === 'branch-only') { write(repo, 'later', 'unlanded stage'); commitAll(repo, 'later stage'); }
  if (work === 'dirty') write(repo, 'wip', 'uncommitted stage');
  const s = run(state, 'next', -2, 'stopped', work === 'branch-only' ? {} : { worktree: repo });
  rec(state, { kind: 'run', ev: 'review', id: s, by: 'checkin', data: { refs: ['DEC-99'] } }, -1);   // DEC-99: reviewed with a ruling, so only its work holds the lane
  const off = ['commit', 'branch-only'].includes(work);
  scan(state, -1.2, { [s]: off ? { own: 1, on_main: 'no', how: null, took: null, reachable: true } : { own: 0, on_main: 'none', how: null, took: null, reachable: null } }, work === 'branch-only' ? [] : [{ path: repo, dirty: work === 'dirty' ? 1 : 0, ...(work === 'dirty' ? { files: ['wip'] } : {}) }]);
  const out = tickLanes(state, { now: NOW, project: project(repo) });
  assert.deepEqual(out, [], 'the tick archives none: work main lacks, or the stopped run ended 1.5 h ago');
  // the claim release reads the same answer (tick.mjs claimFree): the older landing (PR #51) is the run before, so it frees nothing
  assert.equal(claimFree(lanesState(laneWorld(state, { now: NOW })).find(x => x.lane === 'next')), null, 'no claim released as landed: the lane\'s answer is its stopped run\'s');
  if (work === 'clean') {
    assert.deepEqual(stateOf(state, 'next'), ['finished', `Finished: ${s} made no commit (stopped; DEC-99)`, 'Norn', ['archive']], 'A2: no work left to land: Finished, archived after its days');
    rec(state, { kind: 'lane', ev: 'archive', id: 'L:next', by: 'checkin', data: { why: 'nothing left' } }, -0.5);
    assert.equal(loadState(state).items['L:next'].state, 'archived');
  } else {
    const why = off ? `${s} stopped: reds; ${OFF1}` : `${s} made no commit (stopped; DEC-99); 1 uncommitted file in ${repo} (wip) at the 16:48Z scan, no run uses it`;   // lane-state S4b: the file named, and the scan that saw it
    assert.deepEqual(stateOf(state, 'next'), ['off-main', why, 'the controller', off ? ['open-pr'] : []], 'A1: work main lacks is the lane\'s state, said');
    assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: 'L:next', by: 'checkin', data: { why: 'x' } }, -0.5),
      e => e.message === `L:next cannot be archived: ${why} - land that work or rule it dropped first (norn runs drop / norn branches drop), or archive it as the owner with an override (data.override: the why)` || assert.fail(e.message));
    const dg = digest(state, {}, { now: NOW, git: noGit });
    assert.equal(dg.sections.lanes.find(x => x.lane === 'next').rule, 'off-main');
    assert.match(buildStatus({ state, now: new Date(NOW), budget: {}, digest: dg }).text, /stopped[^\r\n]*next|next[^\r\n]*stopped/);
  }
});

test('git: a cherry-equal branch is on main; the tick latches it and the lane ships', () => {
  const { repo, tip } = repoWith('norn/x'), state = mkTmp('lt-cherry-');
  g(repo, 'cherry-pick', tip);   // its patch on main under another sha: no ancestry, git cherry says '-'
  lane(state, 'x'); const r = run(state, 'x', -25, 'stopped');
  const d = dlv(state, 'x', { repo, branch: 'norn/x', tip, run: r });
  assert.equal(dlvMerged(loadDeliverables(state)[d]).merged, true);
  assert.equal(landedOf(loadDeliverables(state)[d]), null, 'not latched yet: the records do not say so');
  assert.deepEqual(factOf(state, 'x', 'delivery'), ['awaits its merge', 'blue'], 'nor the lane\'s state');
  latchMerged(state, { project: project(repo), nowMs: NOW });
  assert.equal(landedOf(loadDeliverables(state)[d]).how, 'git');
  const [words, tone] = factOf(state, 'x', 'delivery');   // the latch names the commit that took it: a new sha each run
  assert.match(words, /^landed on main \(merge [0-9a-f]{7}\)$/, 'the latch lands the lane\'s work'); assert.equal(tone, 'green');
});

test('git: the branch deleted after its merged PR - still shipped (the latch), merged in the listing', () => {
  const { repo, tip } = repoWith('norn/y'), state = mkTmp('lt-gone-');
  lane(state, 'y'); const r = run(state, 'y', -25, 'done');
  const d = dlv(state, 'y', { repo, branch: 'norn/y', tip, run: r }); prEv(state, d, 40); mergedEv(state, d, 40);
  g(repo, 'branch', '-q', '-D', 'norn/y');
  assert.equal(deliverablesView({ stateDir: state, project: project(repo), now: NOW }).rows[0].state, 'merged');
  assert.deepEqual(stateOf(state, 'y'), ['idle', `Idle: ${r} landed as PR #40; its worktree is not checked yet (no git facts read)`, 'Norn (the next scan)', []], 'the lane\'s state reads the latch, not the branch');
});

test('git: a record naming norn/z is read under the renamed norn/b/z (the multi-home cut)', () => {
  const { repo } = repoWith('norn/b/z'), state = mkTmp('lt-rename-');
  g(repo, 'merge', '-q', '--no-edit', 'norn/b/z');
  const d = rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo, branch: 'norn/z', lane: 'z', delivers: 'z' } }, -20).id;   // no tip recorded
  const row = deliverablesView({ stateDir: state, project: project(repo), now: NOW }).rows.find(r => r.id === d);
  assert.equal(row.branch_exists, true, 'found under its new name'); assert.equal(row.state, 'merged');
  assert.equal(dlvMerged(loadDeliverables(state)[d]).merged, true, 'the archive gate / --after dlv: answer the same');
});


test('lane-live-work R2: idle lanes never call git; a shipped lane is probed once across hooks', () => {
  const state = mkTmp('lt-cost-'), wt = mkTmp('lt-cost-wt-'), calls = [];
  for (let i = 0; i < 30; i++) {
    lane(state, `idle-${i}`); run(state, `idle-${i}`, -25, 'stopped', { worktree: wt });
  }
  const git = (repo, args) => { calls.push(args); return args[0] === 'status' ? '' : null; };
  tickLanes(state, { now: NOW, git, dry: true });
  assert.deepEqual(calls, [], 'no records answer or due archive asks for a work probe');
  lane(state, 'shipped'); const r = run(state, 'shipped', -25, 'stopped', { worktree: wt });
  const d = dlv(state, 'shipped', { run: r }); mergedEv(state, d, 1);
  tickLanes(state, { now: NOW, git });
  assert.equal(calls.filter(a => a[0] === 'status').length, 1, 'shipped then landed reuse one held answer');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(state, 'lane-rules.json'))).unlanded, ['shipped']);
});

test('lane-live-work R2: done work waiting for archive days does not run the work guard', () => {
  const state = mkTmp('lt-wait-'), wt = mkTmp('lt-wait-wt-'), calls = [];
  lane(state, 'waiting'); const r = run(state, 'waiting', -2, 'done', { worktree: wt });
  const d = dlv(state, 'waiting', { run: r }); mergedEv(state, d, 1);
  // the scan read after the run's end: the lane is Finished with its archive day ahead (without it, idle and not checked: no day to wait for)
  scan(state, -1);
  assert.deepEqual(stateOf(state, 'waiting'), ['finished', `Finished: ${r} landed as PR #1`, 'Norn', ['archive']]);
  const git = (repo, args) => { calls.push(args); return null; };
  assert.deepEqual(tickLanes(state, { now: NOW, git, dry: true }), []);
  assert.deepEqual(calls, [], 'defer the guard until the archive deadline');
  tickLanes(state, { now: NOW + 8 * 24 * H, git, dry: true });
  assert.equal(calls.filter(a => a[0] === 'status').length, 1, 'a due lane is checked');
});

// DLV-b-109 (home b, 2026-11-27): three read-only planner runs ended DONE on fresh lane worktrees; onRunDone recorded each HEAD (the
// commit the worktree was made from, on main) as a deliverable, the tick latched it merged and archived the parked lanes as shipped.
// A DONE run whose HEAD holds no commit main lacks delivers nothing. Home b makes worktrees from a fetched origin/main: local main is older.
test('dlv-latch: a DONE run with no commit off main records no deliverable and its parked lane is not shipped; one commit records one', () => {
  const repo = mkTmp('lt-plan-repo-'), state = mkTmp('lt-plan-');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, 'a.txt', 'a'); commitAll(repo, 'init');
  g(repo, 'checkout', '-q', '-b', 'fetched'); write(repo, 'm.txt', 'm'); g(repo, 'update-ref', 'refs/remotes/origin/main', commitAll(repo, 'origin moved on'));
  g(repo, 'checkout', '-q', 'main'); g(repo, 'branch', '-q', '-D', 'fetched');
  const wt = path.join(mkTmp('lt-plan-wt-'), 'plan'); g(repo, 'worktree', 'add', '-q', '-b', 'norn/b/plan', wt, 'refs/remotes/origin/main');
  lane(state, 'plan'); const r1 = run(state, 'plan', -25, 'done', { worktree: wt, brief: 'x.md' });
  assert.equal(onRunDone(state, r1, { now: at(-24) }), null, 'HEAD is on origin/main: nothing delivered');
  assert.deepEqual(loadDeliverables(state), {}, 'no deliverable record');
  park(state, 'plan', 'plan done, the build is held by its predecessor');
  // the records alone (no deliverable, no scan): the lane is its park, never a landing - no rule of the tick, no archive act
  assert.deepEqual(stateOf(state, 'plan'), ['parked', 'Parked by the check-in, indefinitely: plan done, the build is held by its predecessor', 'the controller', []], 'a parked lane, nothing landed');
  write(wt, 'b.txt', 'b'); const tip = commitAll(wt, 'feat: b');
  const r2 = run(state, 'plan', -3, 'done', { worktree: wt, brief: 'x.md' }), d = onRunDone(state, r2, { now: at(-2) });
  assert.equal(d.ev, 'create', 'one commit off main: a deliverable, as today');
  assert.equal(loadDeliverables(state)[d.id].data.tip, tip);
});
