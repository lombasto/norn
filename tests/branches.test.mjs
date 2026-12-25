// The Branches view (owner ask 2026-11-19): branches.mjs - the one state function on a fixture per state, the git scan on a synthetic
// repo (an ancestor, a rebased branch whose patches are on main, an unmerged one, a detached worktree), the deliverable that tracks a
// branch of another name, the owner's row actions with their Undo, and the Lanes page's Branches / Worktrees sub-views.
// Synthetic repos and state dirs in temp dirs only; no live state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { branchState, branchesView, scanBranches, refreshBranches, readBranches, deleteBranch, restoreBranch, removeWorktree, restoreWorktree, adoptBranch,
  branchSlug, BRANCH_STATES, BranchActError, gitA, dirtyNames, DIRTY_NAMES } from '../engine/lib/branches.mjs';
import { loadDeliverables } from '../engine/lib/deliverables.mjs';
import { unclosedWork } from '../engine/lib/closure.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

test.after(cleanTmp);
const NOW = Date.parse('2026-11-19T12:00:00Z'), DAY = 864e5;

test('branchState: one fixture per state, in plain words', () => {
  const s = f => branchState({ merged: false, live: false, lane: null, lost: null, done: false, dlv: false, last: NOW - DAY, ...f }, { now: NOW, staleDays: 14 }).state;
  const lane = { name: 'x', state: 'active' };
  assert.equal(s({ live: true, lane }), 'in progress', 'a run is running or queued on it');
  assert.equal(s({ live: true, merged: true, lane }), 'in progress', 'a live run wins over merged');
  assert.equal(s({ lane }), 'in progress', 'an active lane, recent commit, nothing running: the lane is still at it');
  assert.equal(s({ lane, done: true }), 'awaiting merge', 'DONE, its work not on main');
  assert.equal(s({ dlv: true }), 'awaiting merge', 'a deliverable tracks it');
  assert.equal(s({ merged: true, lane }), 'merged', 'tip on main, lane still open');
  assert.equal(s({ merged: true }), 'stale', 'merged with no lane: prunable');
  assert.equal(s({ merged: true, lane: { name: 'x', state: 'archived' } }), 'stale', 'merged, lane archived: prunable');
  assert.equal(s({ merged: true, lane, last: NOW - 30 * DAY }), 'stale', 'merged and old');
  assert.equal(s({ lane, last: NOW - 30 * DAY }), 'stale', 'no commit in 14 days, nothing running');
  assert.equal(s({ lane: { name: 'x', state: 'archived' } }), 'stale', 'archived lane, work not on main');
  assert.equal(s({ lane: { name: 'x', state: 'archived' }, done: true, dlv: true }), 'stale', 'an archived lane waits for no merge, though its last run was DONE');
  const landed = { words: 'PR #7' };
  assert.equal(s({ landed, lane, done: true, dlv: true }), 'merged', 'its record has this tip merged, whatever git still counts off main');
  assert.equal(s({ landed, lane: { name: 'x', state: 'archived' }, dlv: true }), 'stale', 'landed, lane archived: prunable');
  const dropped = { dec: 'DEC-7', why: 'rebuilt by PR #307' };
  assert.deepEqual([{}, { lane, done: true, dlv: true }, { lost: 'lane x has runs but no LANE record' }, { lane: { name: 'x', state: 'archived' } }].map(f => branchState({ ...f, dropped, last: NOW - DAY }, { now: NOW })),
    Array(4).fill({ state: 'stale', why: 'ruled dropped (DEC-7): rebuilt by PR #307' }), 'given up by a ruling: it is not unknown, waits for no merge and is not lost');
  assert.equal(s({ dropped, landed, lane }), 'merged', 'what landed is said, not the ruling on the rest');
  // 24 December: "was ruled dropped" stood on a branch of two commits squashed by hand: git counts both off main, and no ruling was ever made
  assert.deepEqual([{ landed, dropped, lane }, { landed, lane }].map(f => branchState({ ...f, last: NOW - DAY }, { now: NOW }).why),
    ['it landed (PR #7); what git still counts off main was ruled dropped', 'it landed (PR #7); git counts its commits off main (squashed)']);
  assert.equal(s({ lost: 'lane x has runs but no LANE record' }), 'lost');
  assert.equal(s({ lost: 'last run lost', done: true }), 'lost', 'lost wins over DONE');
  assert.equal(s({}), 'unknown', 'no lane, no deliverable: a hand branch');
  assert.equal(s({ last: NOW - 300 * DAY }), 'unknown', 'an old hand branch stays unknown (not part of a lane)');
  assert.match(branchState({ lane: null, last: NOW }, { now: NOW }).why, /not part of a lane/);
  assert.deepEqual(BRANCH_STATES, ['in progress', 'awaiting merge', 'unknown', 'lost', 'stale', 'merged']);
});

test('branchSlug: a deliverable tracked on feat/<a>-<b> is the work of norn/<a>/<b>', () => {
  assert.equal(branchSlug('feat/solve-shack-unattended-reconnect'), branchSlug('norn/solve-shack/unattended-reconnect'));
  assert.notEqual(branchSlug('feat/a-b'), branchSlug('norn/a-c'));
});

// ---------- a synthetic repo ----------
const GENV = { ...process.env, GIT_AUTHOR_NAME: 'ann', GIT_AUTHOR_EMAIL: 'a@t', GIT_COMMITTER_NAME: 'ann', GIT_COMMITTER_EMAIL: 'a@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
// main + norn/done-lane (ancestor of main), norn/rebased (its patch cherry-picked onto main: not an ancestor), norn/open (unmerged, a lane
// worktree), hand/backup (unmerged, no lane), feat/old-name (the deliverable's branch, gone), norn/new-name (where the work is), a detached worktree
function setup() {
  const root = mkTmp('brv-'), repo = path.join(root, 'repo'), state = path.join(root, 'state'), wt = path.join(root, 'wt');
  fs.mkdirSync(repo); fs.mkdirSync(state); fs.mkdirSync(wt);
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'README.md', 'r\n', 'init');
  g(repo, 'checkout', '-q', '-b', 'norn/done-lane'); commit(repo, 'a.txt', 'a\n', 'feat: a'); g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--no-ff', '-m', 'merge a', 'norn/done-lane');
  g(repo, 'checkout', '-q', '-b', 'norn/rebased'); const rb = commit(repo, 'b.txt', 'b\n', 'feat: b'); g(repo, 'checkout', '-q', 'main');
  commit(repo, 'c.txt', 'c\n', 'main moves'); g(repo, 'cherry-pick', rb);
  g(repo, 'checkout', '-q', '-b', 'norn/open'); commit(repo, 'd.txt', 'd\n', 'feat: d'); g(repo, 'checkout', '-q', 'main');
  g(repo, 'checkout', '-q', '-b', 'hand/backup'); commit(repo, 'e.txt', 'e\n', 'wip'); g(repo, 'checkout', '-q', 'main');
  g(repo, 'checkout', '-q', '-b', 'norn/new-name'); commit(repo, 'f.txt', 'f\n', 'feat: f'); g(repo, 'checkout', '-q', 'main');
  g(repo, 'checkout', '-q', '-b', 'norn/gone-rec'); commit(repo, 'h.txt', 'h\n', 'feat: h'); g(repo, 'checkout', '-q', 'main');
  const open = path.join(wt, 'open'), det = path.join(wt, 'mq', 'm1');
  g(repo, 'worktree', 'add', '-q', open, 'norn/open');
  g(repo, 'worktree', 'add', '-q', '--detach', det, 'main');
  const project = { name: 'p', root: repo, state, file: path.join(root, 'project.json'), deliverables: { repo } };
  // the records: lanes, runs, a deliverable on a branch of another name
  for (const n of ['done-lane', 'open', 'rebased']) record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n, ...(n === 'open' ? { worktree: open.replace(/\\/g, '/'), branch: 'norn/open' } : {}) } });
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'open', worktree: open.replace(/\\/g, '/') } });   // RUN-1 running (live set says)
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gone-rec' } });   // RUN-2: a lane with no LANE record
  record(state, { kind: 'run', ev: 'end', id: 'RUN-2', by: 'launcher', data: { exit: 0, outcome: 'done' } });
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', stage: 'MERGE', executor: 'claude', worktree: det.replace(/\\/g, '/') } });   // RUN-3: the merge worktree's run
  record(state, { kind: 'run', ev: 'end', id: 'RUN-3', by: 'launcher', data: { exit: 0, outcome: 'done' } });
  record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo, branch: 'feat/new-name', tip: g(repo, 'rev-parse', 'norn/new-name'), lane: 'new-name', delivers: 'f', done_utc: '2026-11-19T06:00:00Z', source: 'run' } });
  return { root, repo, state, project, open, det };
}
const dlvsOf = f => Object.values(loadDeliverables(f.state));

test('scan + view: ancestor and rebased branches read merged, a deliverable on a renamed branch links, detached worktrees show with their run', async () => {
  const f = setup();
  const c = await refreshBranches(f.project, { gh: null });
  assert.equal(c.error, undefined);
  const refs = Object.fromEntries(c.refs.map(r => [r.name, r]));
  assert.equal(refs['norn/done-lane'].merged, true); assert.equal(refs['norn/done-lane'].how, 'on main');
  assert.equal(refs['norn/rebased'].merged, true, 'its patch is on main after the rebase / cherry-pick'); assert.equal(refs['norn/rebased'].how, 'patches on main');
  assert.equal(refs['norn/open'].merged, false); assert.equal(refs['norn/open'].ahead, 1);
  assert.ok(!refs.main, 'main itself is not a row');
  assert.equal(c.worktrees.length, 3, 'the main checkout, the lane worktree, the detached one');
  assert.ok(c.memo.not[refs['norn/open'].local.sha], 'the unmerged answer is cached per main sha');
  // a warm scan asks cherry for nothing that did not move
  const calls = [];
  const spy = (args, cwd) => { calls.push(args[0]); return gitA(args, cwd); };
  await scanBranches(f.repo, { git: spy, gh: null, memo: readBranches(f.state).memo });
  assert.equal(calls.filter(x => x === 'cherry').length, 0, 'every tip answered from the memo');

  const v = branchesView({ facts: readBranches(f.state), items: loadState(f.state).items, live: new Set(['RUN-1']), dlvs: dlvsOf(f), project: 'p', now: Date.now() });
  const row = Object.fromEntries(v.rows.map(r => [r.name, r]));
  assert.equal(row['norn/open'].state, 'in progress'); assert.equal(row['norn/open'].why, 'RUN-1 is running'); assert.equal(row['norn/open'].lane.name, 'open'); assert.equal(row['norn/open'].worktree.dirty, 0);
  assert.equal(row['norn/done-lane'].state, 'merged', 'merged, its lane still active');
  assert.equal(row['norn/rebased'].state, 'merged');
  assert.equal(row['hand/backup'].state, 'unknown'); assert.equal(row['hand/backup'].lane, null); assert.match(row['hand/backup'].why, /not part of a lane/);
  assert.equal(row['norn/gone-rec'].state, 'lost', 'its lane has runs but no LANE record'); assert.match(row['norn/gone-rec'].why, /no LANE record/);
  assert.equal(row['norn/new-name'].state, 'awaiting merge', 'tracked by a deliverable');
  assert.deepEqual([row['norn/new-name'].dlv.id, row['norn/new-name'].dlv.via, row['norn/new-name'].dlv.branch], ['DLV-1', 'name', 'feat/new-name'], 'the deliverable tracked on a branch of another name links');
  const det = v.rows.find(r => r.kind === 'worktree');
  assert.ok(det, 'the detached worktree is a row'); assert.equal(det.run.id, 'RUN-3'); assert.deepEqual([det.state, det.why], ['stale', 'left by RUN-3 (done); its commits hold nothing that main lacks, nothing is uncommitted: prunable'], 'a merge worktree its ended run left');
  // the order: in progress, awaiting merge, unknown, lost, stale, merged
  const order = v.rows.map(r => BRANCH_STATES.indexOf(r.state));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // the actions offered: only what cannot lose unmerged work
  assert.ok(!row['norn/open'].acts.includes('rmwt'), 'no worktree removal while a run uses it');
  assert.ok(row['norn/done-lane'].acts.includes('delete')); assert.ok(!row['hand/backup'].acts.includes('delete'));
  assert.ok(row['hand/backup'].acts.includes('adopt')); assert.ok(!row['norn/open'].acts.includes('adopt'));
  assert.ok(det.acts.includes('rmwt'), 'a clean detached worktree no run uses can go');
  // the lane's run ends: its row is no longer in progress; lost when the run is lost
  const v2 = branchesView({ facts: readBranches(f.state), items: loadState(f.state).items, live: new Set(), dlvs: dlvsOf(f), project: 'p', now: Date.now() });
  assert.equal(v2.rows.find(r => r.name === 'norn/open').state, 'lost', 'RUN-1 says running with no heartbeat: lost');
  // lane-state S4b: a dirty worktree names its first uncommitted files (DIRTY_NAMES of them, a changed file before the new ones as git
  // lists them); a clean one carries a count of 0 and no list
  assert.ok(c.worktrees.every(w => w.dirty === 0 && !('files' in w)), 'clean: no names');
  fs.writeFileSync(path.join(f.open, 'd.txt'), 'changed\n'); for (const n of ['w1.txt', 'w2.txt', 'w3.txt']) fs.writeFileSync(path.join(f.open, n), 'x');
  const dirty = (await scanBranches(f.repo, { gh: null, memo: readBranches(f.state).memo })).worktrees.filter(w => w.dirty);
  assert.deepEqual(dirty.map(w => [w.dirty, w.files]), [[4, ['d.txt', 'w1.txt', 'w2.txt']]], 'the lane worktree alone: 4 files, the first 3 named');
});

// 22 December: a repo's one open PR (#53) was in no list - 300 newer ones hid it - and a merge read "awaiting merge" until the list was 10 min old
test('scan: the pull requests are asked again once main moved; past the newest 300 the open ones too, and one that is in neither keeps its answer', async () => {
  const repo = path.join(mkTmp('brv-prs-'), 'repo'); fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); commit(repo, 'a.txt', 'a\n', 'a'); g(repo, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  const pr = (number, state) => ({ number, state, headRefName: `norn/x${number}`, headRefOid: String(number).padStart(40, '0'), url: `https://github.com/o/r/pull/${number}` });
  let newest = [pr(3, 'OPEN'), pr(2, 'MERGED'), pr(1, 'OPEN')], open = [], asked = [];
  const gh = async args => { const st = args[args.indexOf('--state') + 1]; asked.push(st); return JSON.stringify(st === 'open' ? open : newest); }, memo = {};
  const scan = async () => { asked = []; return Object.fromEntries((await scanBranches(repo, { gh, memo })).prs.map(p => [p.number, p.state])); };
  assert.deepEqual([await scan(), asked], [{ 1: 'open', 2: 'merged', 3: 'open' }, ['all']]);
  await scan(); assert.deepEqual(asked, [], 'main where it was and the list fresh: not asked');
  // main moves; the newest 300 are #4 to #303: of the older ones #1 is still open, #3 is not (closed or merged since: not said to be open)
  newest = Array.from({ length: 300 }, (_, i) => pr(303 - i, 'MERGED')); open = [pr(1, 'OPEN')];
  commit(repo, 'b.txt', 'b\n', 'b');
  const prs = await scan();
  assert.deepEqual(asked, ['all', 'open'], 'a fresh list is asked again: main moved');
  assert.deepEqual([prs[1], prs[2], prs[3], prs[4], prs[303]], ['open', 'merged', undefined, 'merged', 'merged']);
});

// 22 December: 58 branches read "-" beside a merged pull request older than the newest 300, and one read the pull request of another branch of its lane
test('scan + view: a branch in no list has its own pull request asked for once, by its name; what GitHub did not answer reads not read, never none', async () => {
  const repo = path.join(mkTmp('brv-prn-'), 'repo'); fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); commit(repo, 'a.txt', 'a\n', 'a'); g(repo, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  for (const b of ['norn/old', 'norn/none', 'norn/x303']) g(repo, 'branch', b);
  const pr = (number, headRefName) => ({ number, state: 'MERGED', headRefName, headRefOid: String(number).padStart(40, '0'), url: `https://github.com/o/r/pull/${number}` }), newest = Array.from({ length: 300 }, (_, i) => pr(303 - i, `norn/x${303 - i}`));
  let asked = [], up = true; const memo = {};
  const gh = async args => { const at = args.indexOf('--head'), head = at > 0 ? args[at + 1] : null; if (head) asked.push(head); return !up ? null : JSON.stringify(head === 'norn/old' ? [pr(2, 'norn/old')] : head ? [] : args.includes('open') ? [] : newest); };
  const scan = async () => { asked = []; const facts = await scanBranches(repo, { gh, memo }), v = branchesView({ facts, project: 'p', now: NOW });
    return [Object.fromEntries(v.rows.map(r => [r.name.slice(5), r.pr ? `#${r.pr.number} ${r.pr.state}` : r.pr_unread ? 'not read' : 'none'])), asked.sort(), facts.prs?.some(p => p.number === 2) ?? null]; };
  up = false; assert.deepEqual(await scan(), [{ old: 'not read', none: 'not read', x303: 'not read' }, [], null], 'no list at all');
  up = true; commit(repo, 'b.txt', 'b\n', 'b');
  assert.deepEqual(await scan(), [{ old: '#2 merged', none: 'none', x303: '#303 merged' }, ['norn/none', 'norn/old'], false], 'the list stays the newest ones: the controller\'s wait tells what appears in it as news');
  commit(repo, 'c.txt', 'c\n', 'c'); g(repo, 'branch', 'norn/late');
  assert.deepEqual((await scan())[1], ['norn/late'], 'an answer is kept');
});

test('refreshBranches: of two scans that overlap the one that started later stays, whichever ends last', async () => {
  const f = setup(), t = Date.now();
  await refreshBranches(f.project, { gh: null, now: t });
  const kept = await refreshBranches(f.project, { gh: null, now: t - 60e3 });
  assert.equal(readBranches(f.state).at, new Date(t).toISOString(), 'the facts of the later start stand'); assert.equal(kept.at, new Date(t).toISOString());
  await refreshBranches(f.project, { gh: null, now: t + 60e3 });
  assert.equal(readBranches(f.state).at, new Date(t + 60e3).toISOString());
});

test('view: a branch whose record has its tip merged awaits nothing; a PR in no list reads merged from the record, else its state is not said', () => {
  const tip = n => ({ sha: String(n).repeat(40), last: NOW - DAY, author: 'ann', subject: 'feat: x' }), ref = (name, n) => ({ name, local: tip(n), remote: null, merged: false, how: null, ahead: 1, behind: 0 });
  const dlv = (n, branch, ...evs) => ({ id: `DLV-${n}`, kind: 'deliverable', state: 'open', data: { branch, tip: String(n).repeat(40) }, history: [{ ev: 'create', data: {} }, { ev: 'pr', data: { url: `https://github.com/o/r/pull/${n}`, number: n } }, ...evs] });
  const view = prs => { const facts = { at: new Date(NOW).toISOString(), main: 'main', refs: [ref('norn/one', 1), ref('norn/two', 2), ref('norn/three', 3)], worktrees: [], prs };
    const dlvs = [dlv(1, 'norn/one', { ev: 'merged', data: { pr: 1, how: 'pr' } }), dlv(2, 'norn/two'), dlv(3, 'norn/three', { ev: 'merged', data: { pr: 3, how: 'pr' } }, { ev: 'done', data: {} })];
    return Object.fromEntries(branchesView({ facts, items: {}, dlvs, project: 'p', now: NOW }).rows.map(r => [r.name.slice(5), [r.state, r.pr.state]])); };
  assert.deepEqual(view([{ number: 9, state: 'open', head: 'norn/other', sha: null, url: null }]), { one: ['stale', 'merged'], two: ['awaiting merge', null], three: ['awaiting merge', 'merged'] },
    'three: a later DONE went out after its merge, so its new work waits');
  assert.equal(view([]).two[1], 'open', 'a PR newer than every one listed was opened after the list was read');
});

test('view: the pull request of a row is its own branch\'s, never the one of its lane\'s other branch', () => {
  const tip = { sha: 'a'.repeat(40), last: NOW - DAY, author: 'ann', subject: 'feat: x' }, ref = name => ({ name, local: tip, remote: null, merged: false, how: null, ahead: 1, behind: 0 });
  const facts = { at: new Date(NOW).toISOString(), main: 'main', refs: [ref('norn/cap'), ref('norn/cap-s1b')], worktrees: [], prs: [] };
  const items = { 'L:cap': { id: 'L:cap', kind: 'lane', state: 'archived', data: {}, history: [] } }, dlvs = [{ id: 'DLV-1', kind: 'deliverable', state: 'open', data: { branch: 'norn/cap-s1b', lane: 'cap' }, history: [{ ev: 'pr', data: { url: 'https://github.com/o/r/pull/284', number: 284 } }, { ev: 'merged', data: { pr: 284 } }] }];
  assert.deepEqual(Object.fromEntries(branchesView({ facts, items, dlvs, project: 'p', now: NOW }).rows.map(r => [r.name, [r.pr?.number ?? null, r.dlv.id, r.dlv.via]])), { 'norn/cap': [null, 'DLV-1', 'lane'], 'norn/cap-s1b': [284, 'DLV-1', 'branch'] });
});

// stat-dirty S2: a file written with CRLF under `eol=lf`, added, then turned back to LF is ` M` to `git status` beside an empty `git diff`:
// the scan counts it clean. The primary checkout holds only such a file; the lane worktree holds one and a content change
test('scan: a size-only file (line ends turned back) is not dirty - dirty 0 and no files; a content change beside it is counted and named', async () => {
  const root = mkTmp('brv-eol-'), repo = path.join(root, 'repo'), wt = path.join(root, 'wt');
  fs.mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, '.gitattributes', '* text=auto eol=lf\n', 'attrs'); commit(repo, 'g.txt', 'g\n', 'g'); commit(repo, 'f.txt', 'a\r\nb\r\n', 'crlf');
  g(repo, 'worktree', 'add', '-q', '-b', 'norn/eol', wt);
  fs.writeFileSync(path.join(repo, 'f.txt'), 'a\nb\n');
  fs.writeFileSync(path.join(wt, 'f.txt'), 'a\r\nb\r\n'); g(wt, 'add', 'f.txt'); fs.writeFileSync(path.join(wt, 'f.txt'), 'a\nb\n'); fs.writeFileSync(path.join(wt, 'g.txt'), 'changed\n');
  assert.equal(g(repo, 'status', '--porcelain'), 'M f.txt', 'git calls it modified'); assert.equal(g(repo, 'diff', '--name-only'), '', 'its content is the index blob');
  const by = Object.fromEntries((await scanBranches(repo, { gh: null, memo: {} })).worktrees.map(w => [path.basename(w.path), w]));
  assert.equal(by.repo.dirty, 0); assert.ok(!('files' in by.repo), JSON.stringify(by.repo));
  assert.deepEqual([by.wt.dirty, by.wt.files], [1, ['g.txt']], JSON.stringify(by.wt));
});

// 23 December: three clean worktrees whose commit, or the same files, was on main stood in every digest as "commit or rule it by hand; never delete".
// 24 December: one that held a revert read "prunable" by the same rule: the files a revert gives back are files main had before it
test('scan + view + unclosedWork: a clean detached worktree at a commit of main, or with the very files of one since, holds no work; one with a commit, a revert or a file of its own does', async () => {
  const root = mkTmp('brv-det-'), repo = path.join(root, 'repo'), at = n => path.join(root, n); fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); const first = commit(repo, 'a.txt', 'a', 'a'), second = commit(repo, 'b.txt', 'b', 'b'), third = commit(repo, 'c.txt', 'c', 'c');
  const own = (tree, ...on) => g(repo, 'commit-tree', tree + '^{tree}', ...on.flatMap(p => ['-p', p]), '-m', 'merge: main into norn/x');   // a commit main never got
  g(repo, 'checkout', '-q', '-b', 'norn/x', first); const x = commit(repo, 'x.txt', 'x', 'feat: x'); g(repo, 'checkout', '-q', 'main');
  for (const [n, sha] of [['on-main', first], ['same-files', own(second, first)], ['took-main', own(third, first, third)], ['own-commit', own(x, first)], ['reverts-c', own(second, third)], ['own-file', second]]) g(repo, 'worktree', 'add', '-q', '--detach', at(n), sha);
  fs.writeFileSync(path.join(at('own-file'), 'wip.txt'), 'wip');
  const v = branchesView({ facts: await scanBranches(repo, { gh: null }), project: 'p', now: NOW });
  assert.deepEqual(Object.fromEntries(v.rows.filter(r => r.kind === 'worktree').map(r => [r.name, [r.state, r.why]])), {
    '(detached) on-main': ['stale', 'its commits hold nothing that main lacks, nothing is uncommitted: prunable'], '(detached) same-files': ['stale', 'its commits hold nothing that main lacks, nothing is uncommitted: prunable'],
    '(detached) took-main': ['stale', 'its commits hold nothing that main lacks, nothing is uncommitted: prunable'], '(detached) reverts-c': ['unknown', 'a detached worktree no run names'],
    '(detached) own-commit': ['unknown', 'a detached worktree no run names'], '(detached) own-file': ['unknown', 'a detached worktree no run names'] });
  assert.deepEqual(unclosedWork(v, { now: NOW }).filter(r => r.kind === 'worktree').map(r => [r.name, r.why]),
    [['(detached) own-file', '1 uncommitted file, detached HEAD; nothing carries it'], ['(detached) own-commit', 'detached HEAD; nothing carries it'], ['(detached) reverts-c', 'detached HEAD; nothing carries it']]);
  // git does not say which files a commit holds: nothing is proven, also with two commits of main that hold the same ones
  g(repo, 'commit', '-q', '--allow-empty', '-m', 'empty');
  const mute = (args, ...o) => (args[0] === 'rev-parse' && args[1].endsWith('^{tree}') ? Promise.resolve(null) : gitA(args, ...o));
  assert.deepEqual((await scanBranches(repo, { gh: null, git: mute })).worktrees.filter(w => w.merged).map(w => path.basename(w.path)), ['on-main', 'own-file'], 'only the two whose commit is on main');
});

// lane-state S4b (CHECK-C2.md section 3, item 5): "dirty" names what is uncommitted and branches.json stays small - a line per dirty worktree
test('dirtyNames: the first DIRTY_NAMES paths of a status list - the status letters and the quotes off, a rename by its new name, each cut to 80 characters', () => {
  assert.equal(DIRTY_NAMES, 3);
  assert.deepEqual(dirtyNames([' M src/a.rs', '?? notes/new.md', 'R  old.rs -> src/new.rs', 'A  d.rs']), ['src/a.rs', 'notes/new.md', 'src/new.rs']);
  assert.deepEqual(dirtyNames(['M  src/a.rs', '?? "sp ace.txt"']), ['src/a.rs', 'sp ace.txt'], 'a first line with its leading blank trimmed; a quoted path');
  assert.deepEqual(dirtyNames([`?? ${'d/'.repeat(60)}f.txt`]).map(n => n.length), [80]); assert.deepEqual(dirtyNames([]), []);
});

// slop C2: on home b a lane is L:b/rm7 and its runs say lane rm7, RUN-b-n - the row finds its LANE record and its newest run by number
test('home b: a lane L:b/rm7 owns norn/rm7 (never "no LANE record"); its newest run is RUN-b-12, not RUN-b-3', () => {
  const tip = { sha: 'a'.repeat(40), last: NOW - DAY, author: 'ann', subject: 'feat: rm7' };
  const facts = { at: new Date(NOW).toISOString(), main: 'main', refs: [{ name: 'norn/rm7', local: tip, remote: null, merged: false, how: null, ahead: 1, behind: 0 }], worktrees: [], prs: [] };
  const run = (n, state, end) => ({ id: `RUN-b-${n}`, kind: 'run', state, data: { lane: 'rm7', executor: 'claude' }, history: [], ...(end ? { end } : {}) });
  const items = { 'L:b/rm7': { id: 'L:b/rm7', kind: 'lane', state: 'active', data: { name: 'rm7' }, history: [] }, 'RUN-b-3': run(3, 'lost'), 'RUN-b-12': run(12, 'exited', { outcome: 'done' }) };
  const row = branchesView({ facts, items, home: 'b', project: 'p', now: NOW }).rows[0];
  assert.deepEqual([row.lane, row.run.id, row.state], [{ name: 'rm7', state: 'active' }, 'RUN-b-12', 'awaiting merge'], row.why);
});

// 22 December: 87 of the 104 branches that read "not part of a lane" had one. The middle part of norn/b/rm7 was only taken for the project's name, never for a home's
test('the lane of a branch: norn/<home>/<lane> of this home or another one, with or without the project; else the lane the scan saw end on it; no lane at another home\'s name', () => {
  const tip = { sha: 'a'.repeat(40), last: NOW - DAY, author: 'ann', subject: 'feat: x' }, ref = (name, more) => ({ name, local: tip, remote: null, merged: true, how: 'on main', ahead: 0, behind: 3, ...more });
  const facts = { at: new Date(NOW).toISOString(), main: 'main', worktrees: [], prs: [], refs: [...['norn/b/rm7', 'norn/b/p/rm7', 'norn/p/rm7', 'norn/a/rm7', 'norn/c/rm7', 'norn/b/w1-runs', 'hand/x'].map(n => ref(n)), ref('norn/ci-fix-45', { ran: 'a/ci-fix' }), ref('fix/reland', { ran: 'a/relands' })] };
  const lane = (id, state) => [`L:${id}`, { id: `L:${id}`, kind: 'lane', state, data: {}, history: [] }];
  const items = { ...Object.fromEntries([lane('b/rm7', 'archived'), lane('a/rm7', 'active'), lane('a/ci-fix', 'active')]), 'RUN-b-1': { id: 'RUN-b-1', kind: 'run', state: 'exited', data: { lane: 'w1-runs' }, history: [] } };
  const row = Object.fromEntries(branchesView({ facts, items, home: 'b', project: 'p', now: NOW }).rows.map(r => [r.name, [r.lane && `${r.lane.name} ${r.lane.state}`, r.why]]));
  const rm7 = ['rm7 archived', 'its work is on main, lane rm7 archived: prunable'], none = 'its work is on main, no open lane: prunable';
  assert.deepEqual(row, { 'norn/b/rm7': rm7, 'norn/b/p/rm7': rm7, 'norn/p/rm7': rm7, 'norn/a/rm7': ['a/rm7 active', 'its work is on main; lane a/rm7 is still active'], 'norn/c/rm7': [null, none], 'hand/x': [null, none],
    'norn/ci-fix-45': ['a/ci-fix active', 'its work is on main; lane a/ci-fix is still active'], 'norn/b/w1-runs': ['w1-runs gone', none], 'fix/reland': ['a/relands gone', none] });
});

// 24 December: "its work is on main" stood on 25 branches that never had a commit: lanes whose runs were all withdrawn, plans, audits. Nor does git tell such a branch from one whose commits
// main took by a fast-forward: what holds of both is that main lacks nothing of it
test('scan + view: a branch at a commit of main\'s own line that no pull request and no run gave a commit says that main lacks nothing of it; one that moved on to main after its work landed says that its work is there', async () => {
  const root = mkTmp('brv-'), repo = path.join(root, 'repo'); fs.mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'a.txt', 'a\n', 'init'); g(repo, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  g(repo, 'checkout', '-q', '-b', 'hand/ff'); commit(repo, 'f.txt', 'f\n', 'feat: f'); g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--ff-only', 'hand/ff');
  g(repo, 'checkout', '-q', '-b', 'norn/landed'); commit(repo, 'b.txt', 'b\n', 'feat: b'); g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--no-ff', '-m', 'merge b', 'norn/landed');
  for (const n of ['norn/parked', 'norn/fresh', 'norn/planned', 'norn/by-pr', 'norn/by-hand', 'norn/unread', 'hand/x', 'hand/ahead', 'norn/there']) g(repo, 'branch', n);
  // the copy on GitHub went on, the one here did not: its commit is on no main
  g(repo, 'checkout', '-q', '--detach'); commit(repo, 'x.txt', 'x\n', 'feat: x'); for (const n of ['hand/ahead', 'norn/there']) g(repo, 'update-ref', `refs/remotes/origin/${n}`, 'HEAD'); g(repo, 'checkout', '-q', 'main');
  const head = g(repo, 'rev-parse', 'main'), prs = [{ number: 7, state: 'MERGED', headRefName: 'norn/by-pr', headRefOid: 'b'.repeat(40), url: 'u' }], memo = { prs: [] };
  const facts = await scanBranches(repo, { gh: async a => (a.includes('--head') ? null : JSON.stringify(prs)), memo, now: NOW });
  facts.refs.find(r => r.name === 'norn/unread').pr_unread = true;   // GitHub did not answer for it
  const lane = (n, state) => [`L:${n}`, { id: `L:${n}`, kind: 'lane', state, data: { name: n, branch: `norn/${n}` }, history: [] }];
  const run = (id, ln, base, end, state = 'exited') => [id, { id, kind: 'run', state, data: { lane: ln, executor: 'claude', base }, history: [], ...(end ? { end: { head: end, outcome: 'done' } } : {}) }];
  const items = Object.fromEntries([lane('landed', 'archived'), lane('parked', 'parked'), lane('fresh', 'active'), lane('planned', 'archived'), lane('by-pr', 'archived'), lane('by-hand', 'archived'), lane('unread', 'archived'), lane('there', 'active'),
    run('RUN-1', 'parked', null, null, 'withdrawn'), run('RUN-2', 'planned', head, head), run('RUN-3', 'by-hand', head, 'c'.repeat(40))]);
  const of = now => Object.fromEntries(branchesView({ facts, items, now, exists: () => true }).rows.filter(r => r.kind === 'branch').map(r => [r.name, [r.state, r.why]])), why = of(NOW);
  assert.deepEqual(why, {
    'norn/parked': ['stale', 'nothing on it that main lacks, lane parked parked: prunable'], 'norn/fresh': ['in progress', 'nothing on it yet that main lacks; lane fresh is active'], 'norn/planned': ['stale', 'nothing on it that main lacks, lane planned archived: prunable'],
    'hand/x': ['stale', 'nothing on it that main lacks, no open lane: prunable'], 'hand/ff': ['stale', 'nothing on it that main lacks, no open lane: prunable'], 'hand/ahead': ['unknown', 'not part of a lane'], 'norn/there': ['in progress', 'lane there is active; nothing running now'], 'norn/landed': ['stale', 'its work is on main, lane landed archived: prunable'], 'norn/by-pr': ['stale', 'its work is on main, lane by-pr archived: prunable'],
    'norn/by-hand': ['stale', 'its work is on main, lane by-hand archived: prunable'], 'norn/unread': ['stale', 'its work is on main, lane unread archived: prunable'] });
  assert.deepEqual(of(NOW + 30 * DAY)['norn/fresh'], why['norn/fresh'], 'main quiet for weeks says nothing of the age of the lane');
});

// 24 December: ten days long the digest said "+3 / -6921 off main, more than 100 behind ... open its PR" of a notes branch that shares no commit with main: GitHub opens no pull request for one
test('scan + view + unclosedWork: a branch that shares no commit with main is offered no pull request, no merge and no lane, only the ruling that drops it', async () => {
  const root = mkTmp('brv-'), repo = path.join(root, 'repo'); fs.mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'a.txt', 'a\n', 'init'); g(repo, 'remote', 'add', 'origin', 'https://github.com/o/r.git');
  g(repo, 'checkout', '-q', '-b', 'hand/fork'); commit(repo, 'b.txt', 'b\n', 'wip'); g(repo, 'checkout', '-q', '--orphan', 'hand/notes'); commit(repo, 'n.txt', 'n\n', 'notes'); g(repo, 'checkout', '-q', '-f', 'main'); commit(repo, 'c.txt', 'c\n', 'main moves');
  for (const b of ['hand/fork', 'hand/notes']) g(repo, 'update-ref', `refs/remotes/origin/${b}`, b);
  const v = branchesView({ facts: await scanBranches(repo, { gh: async () => '[]', now: NOW }), project: 'p', now: NOW });
  assert.deepEqual(Object.fromEntries(v.rows.map(r => [r.name, r.acts])), { 'hand/fork': ['pr', 'adopt'], 'hand/notes': [] });
  assert.deepEqual(Object.fromEntries(unclosedWork(v, { behind: 0, now: NOW }).map(r => [r.name, [r.kinds, r.acts, r.why]])), {
    'hand/fork': [['far-behind', 'off-main'], ['pr', 'adopt', 'drop'], '+1 / -1 off main, more than 0 behind; nothing carries it'],
    'hand/notes': [['off-main'], ['drop'], 'shares no commit with main, so no pull request can carry it'] });
  assert.equal(v.rows.find(r => r.name === 'hand/notes').why, 'not part of a lane; it shares no commit with main, so no pull request can carry it', 'the row says why it has no button');
  // its lane lost too: the reason no pull request can carry it is the history, not the folder that is gone
  const items = { 'L:notes': { id: 'L:notes', kind: 'lane', state: 'active', data: { name: 'notes', branch: 'hand/notes', worktree: 'C:/w' }, history: [] } }, lost = branchesView({ facts: await scanBranches(repo, { gh: async () => '[]', now: NOW }), items, project: 'p', now: NOW, exists: () => false });
  assert.equal(unclosedWork(lost, { items, behind: 0, now: NOW }).find(r => r.name === 'hand/notes').why, "shares no commit with main, so no pull request can carry it, lane notes's worktree C:/w is gone");
  // a shallow clone lacks the commit the two share: nothing is said of it
  const cut = path.join(root, 'cut'); g(root, 'clone', '-q', '--depth', '1', '--no-single-branch', `file:///${repo.replace(/\\/g, '/').replace(/^\//, '')}`, cut); g(repo, 'branch', '-f', 'hand/fork', 'hand/fork');
  assert.deepEqual((await scanBranches(cut, { gh: null, now: NOW })).refs.filter(r => r.unrelated).map(r => r.name), []);
});

// 22 December: 16 branches whose work was ruled dropped read "not part of a lane" or "its work is not on main", with Open PR and Adopt into a lane
test('view: a branch ruled dropped at its tip says so and offers neither a pull request nor a lane; a ruling at an older tip counts no more', () => {
  const sha = 'a'.repeat(40), ref = name => ({ name, local: null, remote: { sha, last: NOW - DAY, author: 'ann', subject: 'feat: x' }, merged: false, how: null, ahead: 3, behind: 9 });
  const facts = { at: new Date(NOW).toISOString(), main: 'main', github: 'o/r', worktrees: [], prs: [], refs: [ref('fix/one'), ref('fix/two')] };
  const drop = (id, branch, tip) => [id, { id, kind: 'decision', state: 'in-force', data: { why: 'rebuilt by PR #307', drop: { branch, tip } }, history: [] }];
  const rows = branchesView({ facts, items: Object.fromEntries([drop('DEC-1', 'fix/one', sha), drop('DEC-2', 'fix/two', 'b'.repeat(40))]), project: 'p', now: NOW }).rows;
  assert.deepEqual(rows.map(r => [r.name, r.state, r.why, r.acts]), [['fix/two', 'unknown', 'not part of a lane', ['pr', 'adopt']], ['fix/one', 'stale', 'ruled dropped (DEC-1): rebuilt by PR #307', []]]);
});

test('refreshBranches + view: a branch whose name holds no lane is the lane\'s whose run ended on it last, at either home; a check-in owns none', async () => {
  const root = mkTmp('brv-ran-'), [repo, S, A] = ['repo', 'b', 'a'].map(d => path.join(root, d));
  for (const d of [repo, S, A]) fs.mkdirSync(d);
  for (const [d, id] of [[S, 'b'], [A, 'a']]) fs.writeFileSync(path.join(d, 'home.json'), JSON.stringify({ id, bare_home: 'a' }) + '\n');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); commit(repo, 'a.txt', 'a\n', 'a');
  for (const b of ['fix/by-hand', 'norn/ci-fix-45', 'audit-state']) g(repo, 'branch', b);
  const ran = (state, lane, branch, kind = 'worker') => record(state, { kind: 'run', ev: 'end', id: record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind, executor: 'claude', lane } }).id, by: 'launcher', data: { exit: 0, outcome: 'done', branch } });
  ran(S, 'first', 'fix/by-hand'); ran(S, 'rework', 'fix/by-hand'); ran(S, 'checkin', 'audit-state', 'checkin'); ran(A, 'ci-fix', 'norn/ci-fix-45');
  fs.mkdirSync(path.join(S, 'homes', 'a', 'copy'), { recursive: true }); fs.copyFileSync(path.join(A, 'runs.jsonl'), path.join(S, 'homes', 'a', 'copy', 'runs.jsonl'));
  const facts = await refreshBranches({ name: 'p', root: repo, state: S, deliverables: { repo } }, { gh: null });
  assert.deepEqual(Object.fromEntries(branchesView({ facts, items: loadState(S).items, home: 'b', project: 'p' }).rows.map(r => [r.name, r.lane?.name ?? null])), { 'fix/by-hand': 'rework', 'norn/ci-fix-45': 'a/ci-fix', 'audit-state': null });
});

test('row actions: delete a merged branch (Undo restores it), refuse an unmerged one; remove a clean worktree (Undo adds it back); adopt', async () => {
  const f = setup();
  await refreshBranches(f.project, { gh: null });
  const tip = g(f.repo, 'rev-parse', 'norn/done-lane');
  assert.throws(() => deleteBranch(f.project, 'hand/backup'), BranchActError, 'an unmerged branch is never deleted');
  assert.throws(() => deleteBranch(f.project, '--force'), BranchActError);
  const u = deleteBranch(f.project, 'norn/done-lane');
  assert.equal(u.local, tip);
  assert.equal(execFileSync('git', ['-C', f.repo, 'branch', '--list', 'norn/done-lane'], { encoding: 'utf8' }).trim(), '');
  assert.ok(!readBranches(f.state).refs.some(r => r.name === 'norn/done-lane'), 'the cache drops the row at once');
  restoreBranch(f.project, u);
  assert.equal(g(f.repo, 'rev-parse', 'norn/done-lane'), tip, 'Undo: the branch is back at the same commit');
  // a worktree that got an uncommitted file after the scan (the cache still says clean) is kept: git refuses it, never --force;
  // a clean one goes, and Undo adds it back
  fs.writeFileSync(path.join(f.det, 'x.txt'), 'x');
  assert.throws(() => removeWorktree(f.project, f.det), BranchActError, 'dirty: kept');
  assert.equal(fs.existsSync(path.join(f.det, 'x.txt')), true);
  fs.rmSync(path.join(f.det, 'x.txt'));
  const w = removeWorktree(f.project, f.det);
  assert.equal(fs.existsSync(f.det), false);
  restoreWorktree(f.project, w);
  assert.equal(fs.existsSync(path.join(f.det, 'README.md')), true, 'Undo: the detached worktree is back');
  // adopt: a LANE record for a branch no lane owns
  const a = adoptBranch(f.project, 'hand/backup');
  assert.equal(a.lane, 'backup');
  const l = loadState(f.state).items['L:backup'];
  assert.equal(l.data.branch, 'hand/backup');
  const v = branchesView({ facts: readBranches(f.state), items: loadState(f.state).items, live: new Set(), dlvs: [], project: 'p', now: Date.now() });
  assert.equal(v.rows.find(r => r.name === 'hand/backup').lane.name, 'backup', 'the branch now belongs to the lane');
  assert.throws(() => adoptBranch(f.project, 'hand/backup'), BranchActError, 'adopted once');
});

test('Lanes page: 3 sub-views; Branches lists rows with state chips, filters and actions; not scanned yet says so', () => {
  const rows = [
    { project: 'p', name: 'norn/a', kind: 'branch', where: 'both', diverged: false, ahead: 2, behind: 1, last: NOW - DAY, author: 'ann', subject: 'feat: a', merged: false, how: null,
      worktree: { path: 'C:/x/wt/a', dirty: 3, missing: false, primary: false }, lane: { name: 'a', state: 'active' }, run: { id: 'RUN-4', state: 'running', outcome: null }, dlv: null, pr: { number: 7, state: 'open', url: 'https://github.com/o/r/pull/7' }, state: 'in progress', why: 'a run is running or queued on it', acts: [] },
    { project: 'p', name: 'hand/b', kind: 'branch', where: 'remote', diverged: false, ahead: 1, behind: 0, last: NOW - 3 * DAY, author: 'bob', subject: 'wip', merged: false, how: null,
      worktree: null, lane: null, run: null, dlv: null, pr: null, pr_unread: true, state: 'unknown', why: 'not part of a lane', acts: ['pr', 'adopt'], pr_new: 'https://github.com/o/r/compare/main...hand/b?expand=1' },
    { project: 'p', name: 'norn/c', kind: 'branch', where: 'local', diverged: false, ahead: 0, behind: 5, last: NOW - 20 * DAY, author: 'ann', subject: 'feat: c', merged: true, how: 'on main',
      worktree: null, lane: null, run: null, dlv: { id: 'DLV-9', via: 'name', branch: 'feat/c' }, pr: null, state: 'stale', why: 'its work is on main, no open lane: prunable', acts: ['delete'] },
  ];
  const d = { sub: 'branches', rows, states: BRANCH_STATES, counts: { 'in progress': 1, unknown: 1, stale: 1 }, scans: [{ project: 'p', at: new Date(NOW - 5 * 60000).toISOString(), error: null }] };
  const html = renderTab('lanes', d, { project: 'p', now: NOW });
  for (const id of ['lanes-sub-lanes', 'lanes-sub-branches', 'lanes-sub-worktrees']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /aria-pressed="true" class="strong">Branches/);
  assert.ok(html.includes(`scanned ${fmtTime(d.scans[0].at, NOW)}`), 'the time of the scan: its age stood still on an open page');
  assert.match(html, /data-act="br-state" data-state="awaiting merge"/);
  assert.match(html, /data-act="br-where" data-where="remote"/);
  assert.match(html, /<option value="a">a<\/option>/, 'the lane filter lists the lanes in the rows');
  assert.match(html, /data-act="br-delete" data-project="p" data-branch="norn\/c"/);
  assert.match(html, /data-act="br-adopt" data-project="p" data-branch="hand\/b"/);
  assert.match(html, /href="https:\/\/github.com\/o\/r\/compare\/main...hand\/b\?expand=1"/);
  assert.match(html, /DLV-9<\/span> <span class="mute">tracked as feat\/c/);
  assert.match(html, /3 uncommitted/);
  assert.deepEqual([...html.matchAll(/<td data-label="PR">(.*?)<\/td>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim()), ['#7 open', 'not read', '-'], 'none is not the same as not read');
  // filters: only unknown, origin only
  const f2 = renderTab('lanes', d, { project: 'p', now: NOW, br: { states: new Set(['unknown']), where: 'remote', lane: '' } });
  assert.ok(f2.includes('hand/b') && !f2.includes('norn/a</b>') && !f2.includes('norn/c</b>'));
  // Worktrees: the rows with a worktree
  const w = renderTab('lanes', { ...d, sub: 'worktrees' }, { project: 'p', now: NOW });
  assert.ok(w.includes('norn/a</b>') && !w.includes('hand/b</b>'));
  // not scanned yet
  const none = project => renderTab('lanes', { sub: 'branches', rows: [], states: BRANCH_STATES, counts: {}, scans: [{ project: 'p', at: null, error: null }] }, { project, now: NOW }), e = none('p'), a = none('all');
  assert.match(e, />Not scanned yet: the next tick scans, or press Scan now\.</); assert.match(e, /data-act="br-scan"/);
  assert.match(a, />Not scanned yet: the next tick scans\.</); assert.doesNotMatch(a, /Scan now/, 'no button under All projects: the words name none');
  // the Lanes sub-view still shows the lane table
  const l = renderTab('lanes', { sub: 'lanes', lanes: [] }, { project: 'p', now: NOW });
  assert.match(l, /No LANE records/); assert.match(l, /lanes-sub-branches/);
});

// ---------- the dashboard: the route, the row action through the CLI child, the phone ----------
// a fixture repo for the dash project: main + a merged branch + an unmerged hand branch, scanned into its branches.json
async function dashRepo(f) {
  const repo = f.pa.root;
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); commit(repo, 'README.md', 'r\n', 'init');
  g(repo, 'checkout', '-q', '-b', 'norn/landed-with-a-rather-long-branch-name-for-the-phone'); commit(repo, 'a.txt', 'a\n', 'feat: a'); g(repo, 'checkout', '-q', 'main');
  g(repo, 'merge', '-q', '--no-ff', '-m', 'merge a', 'norn/landed-with-a-rather-long-branch-name-for-the-phone');
  g(repo, 'checkout', '-q', '-b', 'hand/wip'); commit(repo, 'w.txt', 'w\n', 'wip'); g(repo, 'checkout', '-q', 'main');
  await refreshBranches(f.pa, { gh: null });
}

test('GET /api/branches + POST /api/branches/act: the rows with states; delete a merged branch, Undo restores it; an unmerged one is refused', { timeout: 480000 }, async () => {
  const f = await fixture();
  try {
    await dashRepo(f);
    const r = await f.get('/api/branches?project=kestrel');
    assert.equal(r.status, 200);
    const row = Object.fromEntries(r.data.rows.map(x => [x.name, x]));
    assert.equal(row['hand/wip'].state, 'unknown'); assert.equal(row['hand/wip'].project, 'kestrel');
    assert.equal(row['norn/landed-with-a-rather-long-branch-name-for-the-phone'].state, 'stale');
    assert.deepEqual(r.data.states, BRANCH_STATES);
    assert.ok(r.data.scans[0].at, 'the scan time');
    const all = await f.get('/api/branches?project=all');
    assert.ok(all.data.rows.length >= 2, 'the all-projects view lists every project\'s rows');
    const no = await f.post('/api/branches/act', { project: 'kestrel', act: 'delete', branch: 'hand/wip' });
    assert.equal(no.status, 409, 'an unmerged branch is refused'); assert.match(no.data.error ?? JSON.stringify(no.data), /cannot be deleted/);
    const name = 'norn/landed-with-a-rather-long-branch-name-for-the-phone', tip = g(f.pa.root, 'rev-parse', name);
    const d = await f.post('/api/branches/act', { project: 'kestrel', act: 'delete', branch: name });
    assert.equal(d.status, 200, JSON.stringify(d.data)); assert.equal(d.data.undo.local, tip);
    assert.equal(execFileSync('git', ['-C', f.pa.root, 'branch', '--list', name], { encoding: 'utf8' }).trim(), '');
    const u = await f.post('/api/branches/act', { project: 'kestrel', act: 'undo', undo: d.data.undo });
    assert.equal(u.status, 200, JSON.stringify(u.data));
    assert.equal(g(f.pa.root, 'rev-parse', name), tip, 'Undo: back at the same commit');
    assert.equal((await f.post('/api/branches/act', { project: 'kestrel', act: 'prune' })).status, 400, 'only the four verbs');
  } finally { await f.done(); }
});

// MAIL-a-541 (CI 46940160170): a page opened outside the try skipped the finally when msedge did not start - the dashboard's server
// stayed listening and held the file to the 600 s cap. The page opens inside it. The timeout sits under that cap so a stuck step fails
// as this test, by name, not as the file's hang; the waits below total under 5 min.
test('the browser: Branches at 390 px has no sideways scroll; a state chip and the lane filter hide rows; Worktrees lists the worktrees', { skip: skipWhy, timeout: 480000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage([390, 844]);
    await dashRepo(f);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes&sub=branches`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('table.brtab [data-state=unknown]')`, 90000), 'Branches shows the rows');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Branches at 390 px');
    await pg.ev(`document.querySelector('[data-act=br-state][data-state=unknown]').click()`);
    assert.ok(await pg.until(`!document.querySelector('table.brtab [data-state=unknown]') && !!document.querySelector('table.brtab [data-state=stale]')`, 30000), 'unknown off hides the hand branch only');
    await pg.ev(`(s => { s.value = '-'; s.dispatchEvent(new Event('change', { bubbles: true })); })(document.querySelector('select[data-br=lane]'))`);
    assert.ok(await pg.until(`!!document.querySelector('table.brtab [data-state=stale]')`, 30000), 'not part of a lane keeps the lane-less rows');
    await pg.ev(`document.querySelector('[data-act=sub][data-sub=worktrees]').click()`);
    assert.ok(await pg.until(`document.querySelector('#lanes-sub')?.dataset.sub === 'worktrees'`, 60000), 'the Worktrees sub-view');
    assert.match(await pg.ev('location.search'), /sub=worktrees/);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Worktrees at 390 px');
  } finally { await pg?.close(); await f.done(); }
});
