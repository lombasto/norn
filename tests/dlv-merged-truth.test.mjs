// DLV-MERGED-TRUTH: a deliverable's MERGED comes from its PR (gh, latched by the tick), else git, else its change found on main
// ('merged (equivalent)'); a deleted branch never turns merged work back into DONE; what cannot be decided asks the owner once.
// Fixture git repos in temp dirs; gh is a fake (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadState, record } from '../engine/lib/records.mjs';
import { beat } from '../engine/lib/beat.mjs';
import { closeLandedQuestions, deliverablesView, latchMerged, loadDeliverables } from '../engine/lib/deliverables.mjs';
import { checksWord, readPrs, redPrLanes } from '../engine/lib/prcache.mjs';
import { dlvMerged, judge, repoScanner, landedOf } from '../engine/lib/dlvmerge.mjs';
import { dlvCopyRow, derive, worldOf } from '../engine/lib/roadmap.mjs';
import { laneWorld, lanesState } from '../engine/lib/lanestate.mjs';
import { main as nornMain } from '../engine/bin/norn.mjs';
import { contentOnMain, makeGit, scanRepo } from '../engine/lib/dlvgit.mjs';
import { makeEval } from '../engine/lib/after.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

const tmp = p => mkTmp('meta-dlvmt-' + p + '-');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
test.after(cleanTmp);
const NOW = Date.parse('2026-11-19T12:00:00Z');
const at = h => new Date(NOW + h * 3600e3);
const project = (repo, state) => ({ name: 't', root: repo, state, lane_defaults: {}, deliverables: { target: 'main' } });
const write = (repo, file, lines) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), lines.join('\n') + '\n'); };
const commitAll = (repo, msg) => { g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };

// main: app.js (a .. e); the lane branch feat/x adds two lines to app.js and a new file. Pushed as origin/feat/x.
function repoWithBranch() {
  const repo = tmp('repo');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, 'app.js', ['a', 'b', 'c', 'd', 'e']); const base = commitAll(repo, 'init');
  g(repo, 'checkout', '-q', '-b', 'feat/x');
  write(repo, 'app.js', ['a', 'b', 'const x = 1;', 'c', 'd', 'e']); commitAll(repo, 'feat(x): one');
  write(repo, 'app.js', ['a', 'b', 'const x = 1;', 'c', 'd', 'export { x };', 'e']); write(repo, 'x.md', ['# x']); const tip = commitAll(repo, 'feat(x): two');
  g(repo, 'update-ref', 'refs/remotes/origin/feat/x', tip);
  g(repo, 'checkout', '-q', 'main');
  return { repo, base, tip };
}
const mkDlv = (state, data) => record(state, { kind: 'deliverable', ev: 'create', by: 'controller', data }, { now: () => at(-10), views: false }).id;
const row = (state, repo) => deliverablesView({ stateDir: state, project: project(repo, state), now: NOW }).rows[0];
const deleteBranch = repo => { g(repo, 'branch', '-q', '-D', 'feat/x'); g(repo, 'update-ref', '-d', 'refs/remotes/origin/feat/x'); };
const fakeGh = (answer, calls = []) => args => { calls.push(args); return { code: 0, out: JSON.stringify(answer), err: '' }; };

// RM-b-132: no git repo, so a missing PR answer leaves a ruling due. The beat reads the real clock for the hold.
function heldLatch() {
  const state = tmp('held'), p = project(state, state), tip = 'b'.repeat(40), url = n => `https://github.com/o/r/pull/${n}`;
  const rec = e => record(state, e, { now: () => at(-1), views: false });
  const add = (lane, n) => {
    rec({ kind: 'lane', ev: 'create', by: 'controller', data: { name: lane } });
    const id = mkDlv(state, { repo: state, branch: `feat/${lane}`, tip, lane });
    if (n) rec({ kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url: url(n), number: n } });
    return id;
  };
  const hold = why => rec({ kind: 'lane', ev: 'claim', id: 'L:x', by: 'controller', data: { until: new Date(Math.max(Date.now(), NOW) + 3600e3).toISOString(), why } });
  const gh = fakeGh({ state: 'MERGED', headRefOid: tip, mergedAt: at(-0.5).toISOString() });
  const latch = opts => latchMerged(state, { project: p, now: () => at(0), git: () => '', gh, ...opts });
  return { state, p, add, hold, tip, gh, url, latch, rec };
}

test('a held lane still latches a merged PR covering DONE and keeps the answer', () => {
  const f = heldLatch(), id = f.add('x', 1); f.hold('mine');
  f.latch();
  const e = loadDeliverables(f.state)[id].history.at(-1), c = readPrs(f.state)[f.url(1)];
  assert.deepEqual([e.ev, e.by, e.data.how, c.state, c.head], ['merged', 'launcher', 'pr', 'MERGED', f.tip]);
});

test('a held ruling question waits for the holder; the next lane gets its PR latch and cache row', () => {
  const f = heldLatch(), x = f.add('x'), y = f.add('y', 2); f.hold('mine');
  const out = f.latch();
  assert.ok(out.some(c => c.dlv === x && /held by the controller/.test(c.why)));
  assert.ok(!Object.values(loadState(f.state).items).some(i => i.kind === 'question'));
  assert.equal(loadDeliverables(f.state)[y].history.at(-1).ev, 'merged');
  assert.equal(readPrs(f.state)[f.url(2)].state, 'MERGED');
});

test('one failed record keeps the PR answers before, at and after it and retries from the cache', () => {
  const f = heldLatch(), a = f.add('a', 1), x = f.add('x', 2), b = f.add('b', 3); f.hold('mine');
  const out = f.latch({ record: (s, e, opts) => {
    if (e.id === x) throw new Error('write failed');
    return record(s, e, opts);
  } });
  assert.deepEqual(out.filter(c => c.ev === 'merged').map(c => c.dlv), [a, b]);
  assert.ok(out.some(c => c.dlv === x && c.why === 'write failed'));
  assert.deepEqual([1, 2, 3].map(n => readPrs(f.state)[f.url(n)].head), [f.tip, f.tip, f.tip]);
  const calls = [];
  assert.deepEqual(f.latch({ gh: fakeGh({}, calls) }).map(c => c.dlv), [x]);
  assert.deepEqual(calls, []);
});

test('two beats log the same held ruling once; a change in the reason is news', () => {
  const f = heldLatch(), x = f.add('x'); f.hold('mine');
  const moved = sha => beat([f.p], { git: () => sha.repeat(40), gh: f.gh, fill: () => [] });
  const lines = () => fs.readFileSync(path.join(f.state, 'tick.log'), 'utf8').split('\n').filter(l => l.includes('held by the controller'));
  moved('a'); moved('b');
  assert.equal(lines().length, 1);
  assert.ok(lines()[0].includes(x));
  assert.deepEqual(f.latch(), [], 'the tick sees the same refusal as the beat');
  f.hold('new reason'); moved('c');
  assert.equal(lines().length, 2);
  assert.match(lines()[1], /new reason/);
});

test('a hold leaves both ruling choices and their apply to the holder; a fact still lands without withdrawing the question', () => {
  for (const choice of ['merged', 'open', null]) {
    const f = heldLatch(), x = f.add('x');
    f.latch();
    const id = Object.values(loadState(f.state).items).find(i => i.kind === 'question').id;
    if (choice) f.rec({ kind: 'question', ev: 'answer', id, by: 'owner', data: { choice, text: choice, via: 'dashboard' } });
    else f.rec({ kind: 'deliverable', ev: 'pr', id: x, by: 'launcher', data: { url: f.url(1), number: 1 } });
    f.hold('mine'); f.latch();
    if (!choice) assert.deepEqual(closeLandedQuestions(f.state, { project: f.p, now: () => at(0), git: () => '' }), [], 'the tick does not report the refusal again');
    assert.equal(loadState(f.state).items[id].state, choice ? 'answered' : 'open');
    assert.equal(loadDeliverables(f.state)[x].history.at(-1).ev, choice ? 'create' : 'merged');
    f.rec({ kind: 'lane', ev: 'release', id: 'L:x', by: 'controller', data: {} }); f.latch();
    assert.equal(loadState(f.state).items[id].state, choice ? 'applied' : 'withdrawn');
    const e = loadDeliverables(f.state)[x].history.at(-1);
    if (choice) assert.deepEqual([e.ev, e.by, e.data.how], [choice === 'merged' ? 'merged' : 'still_open', 'checkin', 'ruling']);
  }
});

test('a rebased-and-merged PR deliverable reads merged (PR #n) with its merge commit and time, and stays merged once its branch is deleted', () => {
  const { repo, tip } = repoWithBranch();
  const state = tmp('state');
  const id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString(), lane: 'x' });
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url: 'https://github.com/o/r/pull/34', number: 34, repo: 'o/r', head: 'feat/x', base: 'main' } }, { now: () => at(-9), views: false });
  // main moves; the owner rebases by hand and edits the code while resolving (new shas, new patch-ids, the lines changed), then merges
  write(repo, 'app.js', ['a', 'b', 'c', 'd2', 'e']); commitAll(repo, 'main moves');
  write(repo, 'app.js', ['a', 'b', 'const x = 2;', 'c', 'd2', 'export { x as y };', 'e']); write(repo, 'x.md', ['# x!']); const landed = commitAll(repo, 'feat(x): landed (rebased, resolved)');
  deleteBranch(repo);
  assert.equal(row(state, repo).state, 'unknown', 'git and the content check cannot see it: cannot tell, not done');
  const calls = [];
  const out = latchMerged(state, { project: project(repo, state), gh: fakeGh({ state: 'MERGED', headRefOid: tip, mergedAt: at(-2).toISOString(), mergeCommit: { oid: landed } }, calls), now: () => at(0), nowMs: NOW });
  assert.deepEqual(calls[0], ['pr', 'view', 'https://github.com/o/r/pull/34', '--json', 'state,mergedAt,mergeCommit,reviewDecision,closedAt,isDraft,autoMergeRequest,headRefOid,mergeStateStatus,statusCheckRollup']);
  assert.ok(out.some(c => c.dlv === id && c.ev === 'merged'));
  const r = row(state, repo);
  assert.equal(r.state, 'merged'); assert.equal(r.merged_how, 'pr'); assert.equal(r.merge_pr, 34);
  assert.equal(r.merge_commit, landed); assert.equal(r.merged_at, at(-2).toISOString()); assert.equal(r.state_word, 'merged (PR #34)');
  assert.equal(r.at_target, true); assert.equal(r.unknown_why, null);
  // the next tick asks GitHub nothing more (latched) and writes nothing
  const again = []; assert.deepEqual(latchMerged(state, { project: project(repo, state), gh: fakeGh({}, again), nowMs: NOW }), []); assert.equal(again.length, 0);
  // the same rule for --after dlv: and the archive guard
  assert.equal(dlvMerged(loadDeliverables(state)[id]).merged, true);
  assert.equal(makeEval(state)({ kind: 'dlv', id, state: 'merged' }).met, true);
});

test('a PR merged BEFORE the deliverable\'s last DONE is not its evidence; an open PR is asked again only after the TTL', () => {
  const { repo, tip } = repoWithBranch();
  const state = tmp('state');
  const id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString() });
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url: 'https://github.com/o/r/pull/5', number: 5 } }, { now: () => at(-9), views: false });
  assert.deepEqual(latchMerged(state, { project: project(repo, state), gh: fakeGh({ state: 'MERGED', headRefOid: tip, mergedAt: at(-20).toISOString(), mergeCommit: { oid: 'f'.repeat(40) } }), nowMs: NOW }), []);
  assert.equal(row(state, repo).state, 'done');
  const s2 = tmp('state');
  const id2 = mkDlv(s2, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString() });
  record(s2, { kind: 'deliverable', ev: 'pr', id: id2, by: 'launcher', data: { url: 'https://github.com/o/r/pull/6', number: 6 } }, { now: () => at(-9), views: false });
  const calls = [];
  latchMerged(s2, { project: project(repo, s2), gh: fakeGh({ state: 'OPEN', mergedAt: null, mergeCommit: null }, calls), nowMs: NOW });
  latchMerged(s2, { project: project(repo, s2), gh: fakeGh({ state: 'OPEN' }, calls), nowMs: NOW + 60e3 });
  assert.equal(calls.length, 1, 'cached');
  latchMerged(s2, { project: project(repo, s2), gh: fakeGh({ state: 'OPEN' }, calls), nowMs: NOW + 11 * 60e3 });
  assert.equal(calls.length, 2, 'asked again after 10 min');
});

// one project, 22 December: six deliverables read "PR #133 open: merges when its checks pass" for more than two weeks after GitHub merged them
test('a merge git latched first does not leave its PR open in the kept answers: GitHub is asked again until it says merged, then no more', () => {
  const { repo, tip } = repoWithBranch(), state = tmp('state'), url = 'https://github.com/o/r/pull/6';
  const id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString() });
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url, number: 6 } }, { now: () => at(-9), views: false });
  const calls = [], latch = (min, answer) => latchMerged(state, { project: project(repo, state), gh: fakeGh(answer, calls), nowMs: NOW + min * 60e3 }), open = { state: 'OPEN', mergedAt: null, mergeCommit: null, headRefOid: tip };
  latch(0, open);
  g(repo, 'merge', '-q', '--ff-only', 'feat/x');   // the merge reaches this PC while the kept answer is young
  assert.deepEqual(latch(1, open).map(c => c.ev), ['merged'], 'git finds it');
  assert.deepEqual([row(state, repo).merged_how, readPrs(state)[url].state, calls.length], ['git', 'OPEN', 1]);
  latch(12, { ...open, state: 'MERGED', mergedAt: at(0).toISOString(), mergeCommit: { oid: tip } });
  assert.deepEqual([readPrs(state)[url].state, calls.length], ['MERGED', 2]);
  latch(60, open);
  assert.equal(calls.length, 2, 'a merged answer is final');
});

test('a deleted-branch merged deliverable stays merged: the tick latched what git saw while the branch was there', () => {
  const { repo, tip } = repoWithBranch();
  const state = tmp('state'), bare = tmp('state');
  for (const s of [state, bare]) mkDlv(s, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString() });
  // a hand landing: the branch is rebased with edits and pushed (its ref moves), then fast-forwarded onto main
  write(repo, 'app.js', ['a', 'b', 'c', 'd2', 'e']); commitAll(repo, 'main moves');
  g(repo, 'checkout', '-q', '-b', 'tmp-land');
  write(repo, 'app.js', ['a', 'b', 'const x = 3;', 'c', 'd2', 'e']); const t2 = commitAll(repo, 'feat(x): rebased with edits');
  g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--ff-only', 'tmp-land'); g(repo, 'branch', '-q', '-D', 'tmp-land');
  g(repo, 'branch', '-q', '-f', 'feat/x', t2); g(repo, 'update-ref', 'refs/remotes/origin/feat/x', t2);
  assert.equal(row(state, repo).state, 'merged');
  const out = latchMerged(state, { project: project(repo, state), nowMs: NOW });
  assert.deepEqual(out.map(c => [c.ev, c.why]), [['merged', 'merged']]);
  deleteBranch(repo);
  const r = row(state, repo);
  assert.equal(r.state, 'merged', 'the latch holds'); assert.equal(r.merged_how, 'git'); assert.equal(r.merge_latched, true); assert.equal(r.merge_commit, t2);
  assert.equal(row(bare, repo).state, 'unknown', 'without the latch only the DONE tip is left: Norn cannot tell (never plain done)');
});

test('a squash or conflict-resolved landing reads merged (equivalent)', () => {
  const { repo, base, tip } = repoWithBranch();
  const state = tmp('state');
  mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString() });
  // main also edits app.js; the squash of feat/x resolves the conflict keeping BOTH sides, in one commit with other work
  write(repo, 'app.js', ['a', 'b2', 'c', 'd', 'e']); commitAll(repo, 'main: b2');
  write(repo, 'app.js', ['a', 'b2', 'const x = 1;', 'c', 'd', 'export { x };', 'e']); write(repo, 'x.md', ['# x']); write(repo, 'other.txt', ['other']);
  commitAll(repo, 'feat(x): squashed, conflict resolved, + other work');
  const c = contentOnMain(repo, tip, 'main');
  assert.equal(c.on, true, c.why);
  const r = row(state, repo);
  assert.equal(r.state, 'merged'); assert.equal(r.merged_how, 'equivalent'); assert.equal(r.state_word, 'merged (equivalent)');
  // the branch deleted afterwards: the same answer (the DONE tip's change is still on main)
  deleteBranch(repo);
  assert.equal(row(state, repo).state_word, 'merged (equivalent)');
  // a line it added that main lacks = not merged
  write(repo, 'app.js', ['a', 'b2', 'c', 'd', 'export { x };', 'e']); commitAll(repo, 'main drops const x');
  assert.equal(contentOnMain(repo, tip, 'main').on, false);
  void base;
});

test('cannot tell -> ONE Inbox ruling; "merged" latches it, "open" makes it DONE again; the digest names the reason', () => {
  const { repo, tip } = repoWithBranch();
  const state = tmp('state');
  const id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString(), lane: 'x' });
  deleteBranch(repo);
  const r0 = row(state, repo);
  assert.equal(r0.state, 'unknown'); assert.match(r0.state_word, /^cannot tell if merged: the branch feat\/x is deleted/);
  const fin = digest(state, project(repo, state), { now: NOW }).sections.finished.find(x => x.id === id);
  assert.match(fin.why, /^cannot tell if merged: /);
  const p = project(repo, state);
  const out = latchMerged(state, { project: p, nowMs: NOW });
  assert.equal(out.filter(c => c.ev === 'question create').length, 1);
  assert.equal(latchMerged(state, { project: p, nowMs: NOW }).length, 0, 'one ruling, never one per tick');
  const q = row(state, repo).ruling;
  assert.match(q, /^Q-\d+$/);
  record(state, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'it landed by hand', via: 'dashboard', choice: 'merged' } }, { views: false });
  latchMerged(state, { project: p, nowMs: NOW });
  const r1 = row(state, repo);
  assert.equal(r1.state, 'merged'); assert.equal(r1.merged_how, 'ruling');
  assert.equal(digest(state, p, { now: NOW }).sections.finished.some(x => x.id === id), false, 'gone from "done, not merged"');
  // a second deliverable ruled still open reads DONE (not 'cannot tell'), and is not asked again
  const s2 = tmp('state');
  mkDlv(s2, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString(), lane: 'x' });
  latchMerged(s2, { project: project(repo, s2), nowMs: NOW });
  const q2 = row(s2, repo).ruling;
  record(s2, { kind: 'question', ev: 'answer', id: q2, by: 'owner', data: { text: 'not yet', via: 'dashboard', choice: 'open' } }, { views: false });
  latchMerged(s2, { project: project(repo, s2), nowMs: NOW });
  assert.equal(row(s2, repo).state, 'done');
  assert.equal(latchMerged(s2, { project: project(repo, s2), nowMs: NOW }).length, 0);
});

// a git whose listed sub-commands fail as a timeout does (no exit status); the rest is real git
const failingGit = (...fail) => makeGit((repo, args, env, input) => {
  if (fail.includes(args[0])) throw Object.assign(new Error(`git ${args[0]} timed out`), { status: null });
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...GENV, ...env }, input, stdio: ['pipe', 'pipe', 'pipe'] });
});

test('C1: a failed git diff is "cannot tell", never "the branch changes nothing" (merged)', () => {
  const { repo, tip } = repoWithBranch();
  const c = contentOnMain(repo, tip, 'main', { git: failingGit('diff') });
  assert.equal(c.on, null, c.why); assert.match(c.why, /git diff failed/);
  const state = tmp('state');
  const id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString() });
  deleteBranch(repo);
  const m = dlvMerged(loadDeliverables(state)[id], { git: failingGit('diff') });
  assert.equal(m.merged, false); assert.match(m.unknown, /git diff failed/);
});

test('C9: a git failure is not cached as an answer: the next scan asks again and gets the truth', () => {
  const { repo, tip } = repoWithBranch();
  const short = tip.slice(0, 9);
  // tip is no ref (branch deleted, not merged): ancestry, counts, native paths and the rehearsal are asked per tip
  deleteBranch(repo);
  const ask = git => { const s = scanRepo(repo, { cache, git, native: ['*.md'], installed: [short] }); return { s, i: s.info('feat/x', tip), r: s.rehearse(tip) }; };
  const cache = {};
  const bad = ask(failingGit('merge-base', 'rev-parse', 'rev-list', 'diff', 'merge-tree'));
  assert.deepEqual([bad.i.behind, bad.i.ahead, bad.i.native, bad.r, bad.s.installed], [null, null, null, null, []], 'a failure answers nothing');
  assert.deepEqual([cache.anc, cache.full, cache.counts, cache.native, cache.rehearse].map(o => Object.keys(o).length), [0, 0, 0, 0, 0], 'and caches nothing');
  const good = ask(makeGit());
  assert.deepEqual([good.i.behind, good.i.ahead, good.i.native, good.r.clean, good.s.installed], [0, 2, true, true, [tip]]);
  assert.equal(good.s.onBase(tip, good.s.mainSha), false); assert.equal(good.s.onBase(tip, tip), true);
});

// DLV-b-107 (DEC-a-682): a lane restarted on its old branch name; the remote copy still pointed at an old commit already on main while
// the DONE tip sat on the local branch off main. A branch ref is the deliverable's tip only when it holds the DONE tip.
test('a stale remote copy on main never reads a deliverable merged: the ref that holds the DONE tip is its tip', () => {
  const repo = tmp('repo');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, 'app.js', ['a']); const A = commitAll(repo, 'A');
  g(repo, 'checkout', '-q', '-b', 'feat/s'); write(repo, 'app.js', ['a', 'b']); const B = commitAll(repo, 'B');
  g(repo, 'update-ref', 'refs/remotes/origin/feat/s', A); g(repo, 'checkout', '-q', 'main');
  const state = tmp('state'), id = mkDlv(state, { repo, branch: 'feat/s', tip: B, delivers: 's', done_utc: at(-10).toISOString() });
  record(state, { kind: 'deliverable', ev: 'done', id, by: 'launcher', data: { tip: B } }, { now: () => at(-9), views: false });
  const cfg = { repo, main: 'main', remote: 'origin', native: null, history: [] }, git = makeGit();
  const ask = () => judge(loadDeliverables(state)[id], repoScanner({ cfg, cache: {}, git, install: null }).get(repo), { cfg, git });
  let j = ask();
  assert.equal(j.merge, null, 'the stale origin/feat/s on main is not this work');
  assert.deepEqual([j.g.tip, j.g.ahead, j.g.exists], [B, 1, true]);
  // pushed, then one more commit: the remote holds the DONE tip and is read first
  g(repo, 'checkout', '-q', 'feat/s'); write(repo, 'app.js', ['a', 'b', 'c']); const C = commitAll(repo, 'C'); g(repo, 'checkout', '-q', 'main');
  g(repo, 'update-ref', 'refs/remotes/origin/feat/s', C);
  j = ask(); assert.equal(j.merge, null); assert.deepEqual([j.g.tip, j.g.ahead], [C, 2]);
  // B merged to main (the remote stale at A again, the local branch at B): merged
  g(repo, 'update-ref', 'refs/remotes/origin/feat/s', A); g(repo, 'branch', '-q', '-f', 'feat/s', B); g(repo, 'merge', '-q', '--ff-only', B);
  j = ask(); assert.equal(j.merge?.how, 'git'); assert.equal(j.g.tip, B);
});

// DLV-b-107 (DEC-a-682): a reused branch name whose remote copy is old work that landed by squash. The copy diverged from the DONE tip
// (not an ancestor of it) and was committed BEFORE the DONE: a stale copy, never this deliverable's tip (its patches are on main).
// A diverged ref committed after the DONE is a rewrite of the work (the hand-landing test above) and counts.
test('a diverged remote copy older than the DONE never reads a deliverable merged: its tip is the DONE tip', () => {
  const repo = tmp('repo');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, 'app.js', ['a']); const A = commitAll(repo, 'A');
  g(repo, 'checkout', '-q', '-b', 'feat/o'); write(repo, 'app.js', ['a', 'old']);
  const old = at(-48).toISOString(), oenv = { ...GENV, GIT_AUTHOR_DATE: old, GIT_COMMITTER_DATE: old };
  execFileSync('git', ['-C', repo, 'commit', '-q', '-am', 'X: the old round'], { env: oenv, stdio: 'ignore', windowsHide: true }); const X = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'update-ref', 'refs/remotes/origin/feat/o', X); g(repo, 'checkout', '-q', 'main'); g(repo, 'branch', '-q', '-D', 'feat/o');
  g(repo, 'merge', '-q', '--squash', X); commitAll(repo, 'X squashed');
  g(repo, 'checkout', '-q', '-b', 'new-round'); write(repo, 'app.js', ['a', 'old', 'new']); const B = commitAll(repo, 'B: the new round'); g(repo, 'checkout', '-q', 'main');
  assert.equal(g(repo, 'merge-base', X, B), A, 'X diverged from the DONE tip');
  const state = tmp('state'), id = mkDlv(state, { repo, branch: 'feat/o', tip: B, delivers: 'o', done_utc: at(-10).toISOString() });
  record(state, { kind: 'deliverable', ev: 'done', id, by: 'launcher', data: { tip: B } }, { now: () => at(-9), views: false });
  const cfg = { repo, main: 'main', remote: 'origin', native: null, history: [] }, git = makeGit();
  const j = judge(loadDeliverables(state)[id], repoScanner({ cfg, cache: {}, git, install: null }).get(repo), { cfg, git });
  assert.equal(j.merge, null, 'the old squashed round on origin/feat/o is not this work');
  assert.deepEqual([j.g.tip, j.g.ahead, j.g.exists], [B, 1, true]);
});

// road-hardening S1: a `git revert` on main of a deliverable's merge. Git ancestry still says merged (a revert removes no history),
// so the `revert` event decides; a later DONE or merged PR is newer and decides again, by order alone.
// trailer false: a revert by hand whose message names no commit - the tick cannot find it (S2), a person records it (the S1 command)
function revertedRepo({ trailer = true } = {}) {
  const { repo, tip } = repoWithBranch();
  g(repo, 'merge', '-q', '--no-ff', '-m', 'Merge feat/x', 'feat/x'); const mc = g(repo, 'rev-parse', 'HEAD');
  if (trailer) g(repo, 'revert', '--no-edit', '-m', '1', mc); else { g(repo, 'revert', '--no-commit', '-m', '1', mc); g(repo, 'commit', '-q', '-m', 'undo feat/x by hand'); }
  const rv = g(repo, 'rev-parse', 'HEAD');
  return { repo, tip, mc, rv };
}
const ghMerged = (mc, h, tip) => fakeGh({ state: 'MERGED', headRefOid: tip, mergedAt: at(h).toISOString(), mergeCommit: { oid: mc } });
const rmNode = links => ({ id: 'RM-2', kind: 'item', title: 'x', note: '', links, stages: [], horizon: null, caveat: null, legacy: null, state: 'open', dropped: null, parent: 'RM-1', created: at(-20).toISOString() });
const fwdP = p => p.split(path.sep).join('/');

test('a merged deliverable with a revert event reads done (reverted), its roadmap item reads built, and the tick does not latch it merged again', () => {
  const { repo, tip, mc, rv } = revertedRepo({ trailer: false });
  const state = tmp('state');
  const id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString(), lane: 'x' });
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url: 'https://github.com/o/r/pull/40', number: 40 } }, { now: () => at(-9), views: false });
  latchMerged(state, { project: project(repo, state), gh: ghMerged(mc, -2, tip), now: () => at(-2), nowMs: NOW });
  assert.equal(row(state, repo).state_word, 'merged (PR #40)');
  // the CLI: refused on a deliverable that does not read merged; on a merged one it writes the event (a person's ruling, the commit checked)
  const pf = path.join(tmp('pf'), 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 't', title: 't', root: fwdP(repo), ledger: '${root}/L.md', briefs_dir: '${root}', policy: {}, deliverables: { target: 'main' } }));
  const cli = argv => { const out = [], err = []; let code; try { code = nornMain(['deliverables', ...argv, '--project', pf, '--state', state], { META_ROOT: fwdP(path.dirname(state)) }, x => out.push(x), x => err.push(x)); } catch (e) { code = e; } return { code, out: out.join('\n'), err: err.join('\n') }; };
  assert.match(cli(['--bad']).err, /revert DLV-n --commit <sha> --why W/, 'the usage names revert');
  assert.notEqual(cli(['revert', id, '--commit', rv, '--why', 'broke the build']).code, 0, 'no role');
  assert.notEqual(cli(['revert', id, '--commit', 'f'.repeat(40), '--why', 'w', '--as', 'owner']).code, 0, 'no such commit');
  const r0 = cli(['revert', id, '--commit', rv, '--why', 'broke the build', '--as', 'owner']);
  assert.equal(r0.code, 0, r0.out + r0.err); assert.equal(r0.out, `${id} reverted on main (${rv.slice(0, 9)})`);
  const again = cli(['revert', id, '--commit', rv, '--why', 'twice', '--as', 'owner']);
  assert.equal(again.code, 3); assert.match(again.out, /REFUSED: .*does not read merged/);
  const it = loadDeliverables(state)[id];
  assert.deepEqual(it.history.at(-1).data, { how: 'ruling', commit: rv, why: 'broke the build' });
  const r = row(state, repo);
  assert.equal(r.state, 'done', 'the tip is still an ancestor of main: the revert decides before git');
  assert.deepEqual(r.reverted, { commit: rv, at: it.history.at(-1).ts, why: 'broke the build' });
  assert.equal(r.state_word, `merged, then reverted on main (${rv.slice(0, 9)})`);
  assert.equal(r.at_target, false); assert.equal(r.merge_latched, false);
  // the tick: GitHub still reports the PR MERGED, git still finds the tip on main - neither is newer than the revert
  assert.deepEqual(latchMerged(state, { project: project(repo, state), gh: ghMerged(mc, -2, tip), nowMs: NOW }), []);
  assert.equal(row(state, repo).state, 'done');
  // every reader of the record: none reads it landed
  const it2 = loadDeliverables(state)[id];
  assert.equal(dlvMerged(it2).merged, false); assert.equal(makeEval(state)({ kind: 'dlv', id, state: 'merged' }).met, false);
  assert.equal(landedOf(it2), null, 'its branch is still on main in git');
  assert.deepEqual([dlvCopyRow(it2).state, dlvCopyRow(it2).at_target, dlvCopyRow(it2).reverted?.commit], ['done', false, rv]);
  const d = derive(rmNode([`dlv:${id}`]), worldOf({ now: NOW, dlv: [r] }));
  assert.deepEqual([d.row, d.status], [8, 'built']); assert.equal(d.why, `${id} reverted on main (${rv.slice(0, 9)})`);
});

test('a DONE run or a merged PR after the revert reads merged again', () => {
  const { repo, tip, mc, rv } = revertedRepo();
  const mk = () => {
    const state = tmp('state'), id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString() });
    record(state, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'git', tip, merge_commit: mc } }, { now: () => at(-3), views: false });
    record(state, { kind: 'deliverable', ev: 'revert', id, by: 'owner', data: { how: 'ruling', commit: rv, why: 'w' } }, { now: () => at(-1), views: false });
    assert.equal(row(state, repo).state, 'done');
    return { state, id };
  };
  // a new DONE run: the latch reads it as newer; its tip is on main again (re-landed by a revert of the revert)
  const a = mk();
  g(repo, 'revert', '--no-edit', rv);
  record(a.state, { kind: 'deliverable', ev: 'done', id: a.id, by: 'launcher', data: { tip, done_utc: at(-0.5).toISOString() } }, { now: () => at(-0.5), views: false });
  const ra = row(a.state, repo);
  assert.deepEqual([ra.state, ra.reverted ?? null, ra.state_word], ['merged', null, 'merged']);
  // a new PR, merged after the revert: the tick latches it
  const b = mk();
  record(b.state, { kind: 'deliverable', ev: 'pr', id: b.id, by: 'launcher', data: { url: 'https://github.com/o/r/pull/41', number: 41 } }, { now: () => at(-0.5), views: false });
  const out = latchMerged(b.state, { project: project(repo, b.state), gh: ghMerged(mc, -0.2, tip), now: () => at(-0.2), nowMs: NOW });
  assert.deepEqual(out.map(c => c.ev), ['merged']);
  assert.equal(row(b.state, repo).state_word, 'merged (PR #41)');
  assert.equal(landedOf(loadDeliverables(b.state)[b.id]).pr, 41);
});

// road-hardening S2: the tick finds a `git revert` on main by its trailer ("This reverts commit <sha>"). A git that logs every call, so a
// test can say what the scan asked; main did not move = no git call of its own.
const spyGit = calls => makeGit((repo, args, env, input) => { calls.push(args[0]); return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...GENV, ...(env || {}) }, input, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); });
const latchedMerged = (repo, mc, tip) => {
  const state = tmp('state'), id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString(), lane: 'x' });
  record(state, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'git', tip, merge_commit: mc } }, { now: () => at(-3), views: false });
  return { state, id };
};
const tick = (state, repo, git = makeGit(), h = 0) => latchMerged(state, { project: project(repo, state), git, now: () => at(h), nowMs: NOW + h * 3600e3 });

test('the tick writes a revert event for a git revert of a deliverable\'s merge commit, and a merged event for the revert of that revert', () => {
  const { repo, tip, mc, rv } = revertedRepo();
  const { state, id } = latchedMerged(repo, mc, tip);
  record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } }, { views: false });
  record(state, { kind: 'lane', ev: 'claim', id: 'L:x', by: 'controller', data: { until: at(2).toISOString() } }, { views: false, now: () => at(-1) });
  const subj = g(repo, 'log', '-1', '--format=%s', rv);
  const failed = latchMerged(state, { project: project(repo, state), now: () => at(0), record: () => { throw new Error('revert write failed'); } });
  assert.equal(failed[0].why, 'revert write failed');
  const out = tick(state, repo);
  assert.deepEqual(out.map(c => [c.dlv, c.ev]), [[id, 'revert']]);
  assert.equal(loadDeliverables(state)[id].history.at(-1).by, 'launcher', 'the scan retries the same main on a held lane');
  assert.deepEqual(loadDeliverables(state)[id].history.at(-1).data, { how: 'git', commit: rv, why: subj });
  assert.equal(row(state, repo).state_word, `merged, then reverted on main (${rv.slice(0, 9)})`);
  // the revert of that revert lands the work again: `merged`, its merge commit the re-revert
  g(repo, 'revert', '--no-edit', rv); const rr = g(repo, 'rev-parse', 'HEAD');
  assert.match(g(repo, 'log', '-1', '--format=%B'), new RegExp(`This reverts commit ${rv}`));
  assert.deepEqual(tick(state, repo, makeGit(), 1).map(c => [c.dlv, c.ev]), [[id, 'merged']]);
  assert.deepEqual(loadDeliverables(state)[id].history.at(-1).data, { how: 'git', merge_commit: rr });
  const back = row(state, repo);
  assert.deepEqual([back.state, back.merge_commit, back.merge_tip], ['merged', rr, tip], 'the commit that brought it back is not the branch\'s own');
});

test('a revert of one commit inside a deliverable writes no event and one digest row, the last commit of its branch or an earlier one', () => {
  for (const which of ['feat/x', 'feat/x~1']) {
    const { repo, tip } = repoWithBranch(), one = g(repo, 'rev-parse', which);
    g(repo, 'merge', '-q', '--no-ff', '-m', 'Merge feat/x', 'feat/x'); const mc = g(repo, 'rev-parse', 'HEAD');
    write(repo, 'y.md', ['y']); commitAll(repo, 'main moves');
    g(repo, 'revert', '--no-edit', one); const rv = g(repo, 'rev-parse', 'HEAD');
    const { state, id } = latchedMerged(repo, mc, tip);
    assert.deepEqual(tick(state, repo), [], `no event (${which})`);
    assert.equal(row(state, repo).state, 'merged');
    const rows = digest(state, project(repo, state), { now: NOW }).sections.finished.filter(x => x.id === id);
    assert.equal(rows.length, 1, which); assert.match(rows[0].why, new RegExp(`^possible partial revert of ${id}: ${rv.slice(0, 9)} reverts ${one.slice(0, 9)}, a commit inside it \\(its merge ${mc.slice(0, 9)}\\)`));
    assert.deepEqual(tick(state, repo, makeGit(), 1), [], 'the next tick: nothing new');
    assert.equal(digest(state, project(repo, state), { now: NOW }).sections.finished.filter(x => x.id === id).length, 1, 'still one row');
  }
});

// road-hardening S2b: a `how: git` latch holds the branch tip, not a merge, so a revert of it undoes the last commit only
test('a revert of the tip of a several-commit deliverable latched at its tip (how git) writes no event and one digest row', () => {
  for (const ff of [false, true]) {   // brought in by a merge (git counts its commits: 2), or fast-forwarded (git cannot tell where it began)
    const { repo, tip } = repoWithBranch();
    g(repo, 'merge', '-q', ...(ff ? ['--ff-only'] : ['--no-ff', '-m', 'Merge feat/x']), 'feat/x');
    g(repo, 'revert', '--no-edit', tip); const rv = g(repo, 'rev-parse', 'HEAD');
    const { state, id } = latchedMerged(repo, tip, tip);
    assert.deepEqual(tick(state, repo), [], `no event (ff ${ff})`);
    assert.equal(row(state, repo).state, 'merged');
    const rows = digest(state, project(repo, state), { now: NOW }).sections.finished.filter(x => x.id === id);
    assert.equal(rows.length, 1); assert.match(rows[0].why, new RegExp(`^possible partial revert of ${id}: ${rv.slice(0, 9)} reverts ${tip.slice(0, 9)}`));
    assert.deepEqual(tick(state, repo, makeGit(), 1), [], 'the next tick: nothing new');
    assert.equal(digest(state, project(repo, state), { now: NOW }).sections.finished.filter(x => x.id === id).length, 1, 'still one row');
  }
});

test('a revert of a one-commit deliverable latched at its tip (how git) writes a revert event, and the revert of that revert a merged event', () => {
  const repo = tmp('repo');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  write(repo, 'app.js', ['a']); commitAll(repo, 'init');
  g(repo, 'checkout', '-q', '-b', 'feat/x'); write(repo, 'x.md', ['# x']); const tip = commitAll(repo, 'feat(x): one');
  g(repo, 'update-ref', 'refs/remotes/origin/feat/x', tip); g(repo, 'checkout', '-q', 'main');
  g(repo, 'merge', '-q', '--no-ff', '-m', 'Merge feat/x', 'feat/x');
  g(repo, 'revert', '--no-edit', tip); const rv = g(repo, 'rev-parse', 'HEAD');
  const { state, id } = latchedMerged(repo, tip, tip);
  assert.deepEqual(tick(state, repo).map(c => [c.dlv, c.ev]), [[id, 'revert']]);
  assert.equal(loadDeliverables(state)[id].history.at(-1).data.commit, rv);
  assert.equal(digest(state, project(repo, state), { now: NOW }).sections.finished.filter(x => /possible/.test(x.why || '')).length, 0, 'an event, no possible-revert row');
  g(repo, 'revert', '--no-edit', rv); const rr = g(repo, 'rev-parse', 'HEAD');
  assert.deepEqual(tick(state, repo, makeGit(), 1).map(c => [c.dlv, c.ev]), [[id, 'merged']]);
  assert.deepEqual(loadDeliverables(state)[id].history.at(-1).data, { how: 'git', merge_commit: rr });
});

test('a second tick writes nothing and asks git nothing when main did not move', () => {
  const { repo, tip, mc } = revertedRepo();
  const { state } = latchedMerged(repo, mc, tip);
  assert.equal(tick(state, repo).length, 1);
  const calls = [];
  assert.deepEqual(tick(state, repo, spyGit(calls), 1), []);
  assert.equal(calls.filter(c => c === 'log' || c === 'rev-list').length, 0, `the scan asked git: ${calls.join(' ')}`);
  // main moves with no revert: one git log, nothing written
  write(repo, 'y.md', ['y']); commitAll(repo, 'main moves');
  const c2 = [];
  assert.deepEqual(tick(state, repo, spyGit(c2), 2), []);
  assert.equal(c2.filter(c => c === 'log').length, 1);
});

test('the integration-merge shape: "This reverts merge commit <sha9>" of an integration merge that carries the latched merge commit is one digest row, no event', () => {
  // the kestrel rollback (DEC-759, READ): "This reverts merge commit <sha9> (mainline 1)" of a merge that brought the lane branch into an
  // integration branch (its 2nd parent the branch tip); the deliverable latched that tip as merge_commit (how git), not the merge reverted
  const { repo, tip } = repoWithBranch();
  g(repo, 'checkout', '-q', '-b', 'int/door2'); write(repo, 'door.md', ['door']); commitAll(repo, 'int work');
  g(repo, 'merge', '-q', '--no-ff', '-m', 'merge: feat/x into int/door2', 'feat/x'); const carrier = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'revert', '--no-commit', '-m', '1', carrier);
  g(repo, 'commit', '-q', '-m', `revert: drop feat/x from int/door2\n\nThis reverts merge commit ${carrier.slice(0, 9)} (mainline 1).`); const rv = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--ff-only', 'int/door2');
  const { state, id } = latchedMerged(repo, tip, tip);
  assert.deepEqual(tick(state, repo), [], 'not the latched merge commit: no event');
  const rows = digest(state, project(repo, state), { now: NOW }).sections.finished.filter(x => x.id === id);
  assert.equal(rows.length, 1, 'never silent'); assert.match(rows[0].why, new RegExp(`^possible revert of ${id}: ${rv.slice(0, 9)}`));
  assert.match(rows[0].why, new RegExp(`merge ${carrier.slice(0, 9)}`));
});

// road-hardening S5: another home's lane whose deliverable was reverted on main is not "work on main", though its branch is still an
// ancestor of main (branches.json merged) - the revert decides before the branch fallback (lanestate.mjs away), as landedOf does for a record
test('away lanes: another home\'s lane with a reverted deliverable is not read as landed by its merged branch', () => {
  const S = mkTmp('rh-s5-b-'), A = mkTmp('rh-s5-a-');
  for (const [dir, id] of [[S, 'b'], [A, 'a']]) fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify({ id, bare_home: 'a' }) + '\n');
  for (const n of ['back', 'kept']) {
    record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
    const d = record(A, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'o/r', branch: `feat/${n}-x`, lane: n, delivers: n } }).id;
    record(A, { kind: 'deliverable', ev: 'done', id: d, by: 'launcher', data: { tip: 'c'.repeat(40) } });
    // the revert a minute after the merge: the away row orders the two by their times
    if (n === 'back') { record(A, { kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'git' } });
      record(A, { kind: 'deliverable', ev: 'revert', id: d, by: 'owner', data: { how: 'ruling', commit: 'a'.repeat(40), why: 'broke the build' } }, { now: () => new Date(Date.now() + 60e3) }); }
  }
  const to = path.join(S, 'homes', 'a');
  for (const [from, rel] of [['home.json', 'home.json'], ['records.jsonl', 'records.jsonl'], ['deliverables.jsonl', 'copy/deliverables.jsonl']]) {
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true }); fs.copyFileSync(path.join(A, from), path.join(to, rel));
  }
  fs.writeFileSync(path.join(S, 'branches.json'), JSON.stringify({ at: new Date().toISOString(), refs: ['back', 'kept'].map(n => ({ name: `feat/${n}-x`, merged: true })) }) + '\n');
  const rows = lanesState(laneWorld(S)).filter(s => s.state === 'away').map(s => ({ lane: s.lane, home: s.home, reason: s.reason, group: s.group }));
  assert.deepEqual(rows.filter(s => s.group === 'old'), [{ lane: 'a/kept', home: 'a', reason: 'At home a: its branch feat/kept-x is on main', group: 'old' }], 'the reverted lane is not on main; the other one lands by its branch');
  assert.equal(rows.find(s => s.lane === 'a/back')?.reason, 'At home a: no run of it known here', 'the reverted lane: nothing landed of it');
});

test('pr-fix-first S1: the tick keeps an open PR\'s checks in one word; a red one names its lane for the queue fill (no gh in the fill)', () => {
  assert.equal(checksWord([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { state: 'SUCCESS' }]), 'green');
  assert.equal(checksWord([{ status: 'IN_PROGRESS', conclusion: '' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'pending');
  assert.equal(checksWord([{ status: 'IN_PROGRESS', conclusion: '' }, { status: 'COMPLETED', conclusion: 'FAILURE' }]), 'red', 'one failed: red, even while others run');
  assert.equal(checksWord([{ state: 'ERROR' }]), 'red');
  assert.equal(checksWord([]), null);
  const { repo, tip } = repoWithBranch();
  const state = tmp('state');
  const id = mkDlv(state, { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: at(-10).toISOString(), lane: 'x' });
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url: 'https://github.com/o/r/pull/34', number: 34, repo: 'o/r', head: 'feat/x', base: 'main' } }, { now: () => at(-9), views: false });
  assert.deepEqual(redPrLanes(state), { red: {} }, 'no answer yet: no fact');
  latchMerged(state, { project: project(repo, state), gh: fakeGh({ state: 'OPEN', statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] }), now: () => at(0), nowMs: NOW });
  assert.deepEqual(redPrLanes(state), { red: { x: { number: 34, url: 'https://github.com/o/r/pull/34' } } });
});
