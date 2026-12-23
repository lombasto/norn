// pr-ask S4 (DEC-a-706): Norn asks GitHub to merge the pull requests it opens (`gh pr merge <url> --auto --merge`) once their checks pass
// (land-waits-for-checks: once Norn saw every required check of the head pass; tests/land-waits-for-checks.test.mjs).
// merge-land turns auto-merge on after it opened or found the PR (policy.pr.auto_merge on, not a draft); the tick does the same for an
// open, ready PR of an open deliverable that has none yet; a refusal is kept with GitHub's words and the head it was for, shown on the
// row, and tried again on a new head, a new merge-land, once GitHub can merge the PR now or an hour later. Norn never merges and never pushes main. Fake gh: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openPrs, openProjectPrs, prLine, autoMerge, autoMergeOpen, holdNow } from '../engine/lib/mergeland.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { record, fold, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { deliverablesView, formatDeliverable, askDeliverable, latchMerged, prRows, AUTO_FILE } from '../engine/lib/deliverables.mjs';
import { whyNotMerged } from '../engine/lib/dlvwhy.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { fromTemplate } from './helpers/git-template.mjs';
import { checksAnswer, run } from './helpers/gh-checks.mjs';

test.after(cleanTmp);
const fwd = p => String(p).replace(/\\/g, '/');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
// origin (bare) + co/repo on main: base.txt; feat/a (a.txt) pushed
function buildRepo(root) {
  const origin = path.join(root, 'origin'), repo = path.join(root, 'co', 'repo');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: GENV, windowsHide: true });
  execFileSync('git', ['clone', '-q', origin, repo], { env: GENV, stdio: 'ignore', windowsHide: true });
  g(repo, 'config', 'commit.gpgsign', 'false'); g(repo, 'config', 'core.autocrlf', 'false'); g(repo, 'checkout', '-q', '-b', 'main');
  commit(repo, 'base.txt', 'base\n', 'base'); g(repo, 'push', '-q', '-u', 'origin', 'main');
  g(repo, 'checkout', '-q', '-b', 'feat/a', 'main'); const tip = commit(repo, 'a.txt', 'a\n', 'feat(a): the a file'); g(repo, 'push', '-q', 'origin', 'feat/a');
  g(repo, 'checkout', '-q', 'main');
  return { origin, repo, tip };
}
// the tested merge: a worktree of main with feat/a merged; the remote URL reads as GitHub o/r (fetches still go to the bare folder)
function box() {
  const f = fromTemplate('am-repo', buildRepo, mkTmp('meta-am-repo-')), t = path.dirname(path.dirname(f.repo));
  const wt = path.join(t, 'mq', 'merge-a'), state = path.join(t, 'st');
  fs.mkdirSync(state, { recursive: true });
  g(f.repo, 'worktree', 'add', '-q', '--detach', wt, 'origin/main'); g(wt, 'merge', '-q', '--no-ff', '-m', 'merge: feat/a', 'origin/feat/a');
  const git = makeGit((repo, args, env, input) => (args[0] === 'remote' && args[1] === 'get-url' ? 'https://github.com/o/r.git\n'
    : execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }), env: GENV })));
  const dlv = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(f.repo), branch: 'feat/a', lane: 'a', delivers: 'feat(a): the a file', tip: f.tip } }, { views: false }).id;
  return { f, wt, state, git, dlv, P: { name: 'am', root: fwd(f.repo), state: fwd(state), deliverables: { main: 'main' }, policy: {} } };
}
// a fake gh: `pr list` finds the PRs by head, `pr create` opens one (ready), `pr merge` answers ok or with the refusal's words; the
// reads before a merge (gh-checks.mjs) answer the head o.head (a test moves it: a push) and no required check
function fakeGh({ refuse = null, head } = {}) {
  const prs = new Map(), calls = [], o = { head };
  let n = 40;
  const gh = args => {
    calls.push(args);
    const k = checksAnswer(args, o); if (k) return k;
    const opt = k => args[args.indexOf(k) + 1];
    if (args[0] === 'pr' && args[1] === 'list') return { code: 0, out: JSON.stringify(prs.has(opt('--head')) ? [prs.get(opt('--head'))] : []), err: '' };
    if (args[0] === 'pr' && args[1] === 'create') { const pr = { url: `https://github.com/o/r/pull/${++n}`, number: n, isDraft: false, autoMergeRequest: null }; prs.set(opt('--head'), pr); return { code: 0, out: pr.url + '\n', err: '' }; }
    if (args[0] === 'pr' && args[1] === 'merge') return refuse ? { code: 1, out: '', err: refuse } : { code: 0, out: '', err: '' };
    return { code: 1, out: '', err: 'unexpected gh call' };
  };
  return { gh, prs, calls, o, merges: () => calls.filter(c => c[0] === 'pr' && c[1] === 'merge') };
}
const REFUSED = 'GraphQL: Pull request Auto merge is not allowed for this repository (enablePullRequestAutoMerge)';
const URL41 = 'https://github.com/o/r/pull/41';
const tries = state => JSON.parse(fs.readFileSync(path.join(state, AUTO_FILE), 'utf8'));
// look-pr S4: a held try is a hold, not a refusal - the row's pr.held carries its why, pr.refused stays null, the listing says "held"
const heldRow = (state, project, dlv, re) => { const r = deliverablesView({ stateDir: state, project }).rows.find(x => x.id === dlv), line = formatDeliverable(r);
  assert.match(r.pr.held ?? '', re); assert.equal(r.pr.refused, null); assert.match(line, /PR #\d+ auto-merge held \(/); assert.doesNotMatch(line, /refused/); };
const land = (b, gh, o = {}) => openPrs({ repo: b.f.repo, wt: b.wt, branches: ['feat/a'], stateDir: b.state, git: b.git, gh, ...o })[0];

// the lane read "PR #41: state not read from GitHub yet" until the next tick asked, 7 to 8 min for each PR Norn itself had just opened
test('a PR merge-land opened is open at once, its checks unknown, and the next pass asks GitHub for them', () => {
  const b = box(), fg = fakeGh({ head: b.f.tip }), asked = []; land(b, fg.gh);
  const row = () => { const r = prRows(b.state)[b.dlv]; return [r.number, r.state, r.checks]; };
  assert.deepEqual(row(), [41, 'open', null]);
  const view = args => { asked.push(args[2]); return { code: 0, out: JSON.stringify({ state: 'OPEN', headRefOid: b.f.tip, isDraft: false, mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ __typename: 'CheckRun', name: 'ci', status: 'IN_PROGRESS' }] }), err: '' }; };
  latchMerged(b.state, { project: b.P, git: b.git, gh: view });
  assert.deepEqual([asked, row()], [[URL41], [41, 'open', 'pending']], 'asked within the ten minutes an open answer is kept');
  latchMerged(b.state, { project: b.P, git: b.git, gh: view });
  assert.equal(asked.length, 1, 'GitHub\'s own answer is kept as before');
});

// A merge into the base makes GitHub compute the other PRs' merge states again. Move the answer on each PR read, never on a rules read.
function greenGh(answer) {
  const fg = fakeGh(), reads = [], pauses = [];
  Object.assign(fg.o, { required: ['ci'], rollup: [run('ci', 'SUCCESS')] });
  const gh = args => {
    if (args[1] === 'graphql') {
      const n = Number(args.at(-1).split('=')[1]);
      reads.push(n);
      Object.assign(fg.o, { head: `h${n}` }, answer(n, reads.length, fg.merges()));
    }
    return fg.gh(args);
  };
  return { ...fg, gh, reads, pauses, pause: ms => pauses.push(ms) };
}

test('a green PR goes from UNKNOWN to CLEAN: ask the merge in this pass, read the rules once', () => {
  const fg = greenGh((n, i) => ({ mergeState: i === 1 ? 'UNKNOWN' : 'CLEAN' }));
  const a = autoMerge(fg.gh, URL41, { expectedHead: 'h41', pause: fg.pause });
  assert.equal(a.on, true, a.wait); assert.deepEqual(fg.reads, [41, 41]); assert.deepEqual(fg.pauses, [2000]);
  assert.equal(fg.calls.filter(c => c[1].includes('/rules/')).length, 1);
  assert.deepEqual(fg.merges(), [['pr', 'merge', URL41, '--auto', '--merge', '--match-head-commit', 'h41']]);
});

test('a green PR stays UNKNOWN: four reads, then the same wait and no merge', () => {
  const fg = greenGh(() => ({ mergeState: 'UNKNOWN' }));
  const a = autoMerge(fg.gh, URL41, { expectedHead: 'h41', pause: fg.pause });
  assert.equal(a.wait, 'waits until GitHub can merge it now (UNKNOWN): no auto-merge armed');
  assert.deepEqual(fg.reads, [41, 41, 41, 41]); assert.deepEqual(fg.pauses, [2000, 2000, 2000]); assert.deepEqual(fg.merges(), []);
});

const containsDone = () => ({ code: 0 });   // synthetic heads h1, h2, h41 and h42 contain their recorded tips
function twoOpenPrs() {
  const state = mkTmp('meta-am-two-'), cache = {};
  for (const number of [41, 42]) {
    const url = `https://github.com/o/r/pull/${number}`, branch = `norn/x${number}`;
    const id = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch, lane: `x${number}`, delivers: branch, tip: `h${number}` } }, { views: false }).id;
    record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url, number, repo: 'o/r', head: branch, base: 'main', merge: 'abc' } }, { views: false });
    cache[url] = { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, head: `h${number}` };
  }
  fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify(cache));
  return state;
}

test('the tick asks both green PRs in one pass when the first merge leaves the second UNKNOWN then CLEAN', () => {
  const fg = greenGh((n, i, merges) => ({ mergeState: n === 42 && merges.length && i === 2 ? 'UNKNOWN' : 'CLEAN' }));
  const t = autoMergeOpen(twoOpenPrs(), { git: containsDone, gh: fg.gh, pause: fg.pause });
  assert.deepEqual(t.map(x => x.auto), ['on', 'on']);
  assert.deepEqual(fg.reads, [41, 42, 42]); assert.deepEqual(fg.pauses, [2000]);
  assert.deepEqual(fg.merges().map(c => c[2]), [URL41, 'https://github.com/o/r/pull/42']);
});

test('a missing merge state gets another read; a new head or a failed check on that read stops the merge', () => {
  for (const [last, reason] of [[{ head: 'new', mergeState: 'UNKNOWN' }, 'waits for review of the new head new'],
    [{ mergeState: 'CLEAN', rollup: [run('ci', 'FAILURE')] }, 'required check ci concluded FAILURE: not merged']]) {
    const fg = greenGh((n, i) => i === 1 ? { mergeState: null } : last);
    const a = autoMerge(fg.gh, URL41, { expectedHead: 'h41', pause: fg.pause });
    assert.equal(a.wait || a.why, reason); assert.deepEqual(fg.reads, [41, 41]); assert.deepEqual(fg.merges(), []);
  }
});

test('a computed merge state that cannot merge now waits without another read', () => {
  for (const mergeState of ['BLOCKED', 'BEHIND', 'DIRTY', 'DRAFT']) {
    const fg = greenGh(() => ({ mergeState }));
    const a = autoMerge(fg.gh, URL41, { expectedHead: 'h41', pause: fg.pause });
    assert.equal(a.wait, `waits until GitHub can merge it now (${mergeState}): no auto-merge armed`);
    assert.deepEqual(fg.reads, [41]); assert.deepEqual(fg.pauses, []); assert.deepEqual(fg.merges(), []);
  }
});

test('a read that throws while GitHub recomputes one PR cannot stop the next PR', () => {
  const fg = greenGh((n, i) => {
    if (n === 41 && i === 2) throw new Error('read failed');
    return { mergeState: n === 41 ? 'UNKNOWN' : 'CLEAN' };
  });
  const t = autoMergeOpen(twoOpenPrs(), { git: containsDone, gh: fg.gh, pause: fg.pause });
  assert.deepEqual(t.map(x => x.auto), ['refused', 'on']); assert.match(t[0].why, /read failed/);
  assert.deepEqual(fg.reads, [41, 41, 42]); assert.deepEqual(fg.merges().map(c => c.at(-1)), ['h42']);
});

test('merge-land turns auto-merge on after it opened the PR and after it found it: exactly `pr merge <url> --auto --merge --match-head-commit <head>`, never --admin', () => {
  const b = box(), fg = fakeGh({ head: b.f.tip });
  const r = land(b, fg.gh);
  assert.equal(r.status, 'opened', r.why); assert.equal(r.auto, 'on');
  assert.deepEqual(fg.merges(), [['pr', 'merge', URL41, '--auto', '--merge', '--match-head-commit', b.f.tip]]);
  assert.match(prLine(r), /^PR OPENED https:\/\/github\.com\/o\/r\/pull\/41: feat\/a -> o\/r main \(recorded on DLV-1\); auto-merge on$/);
  assert.deepEqual({ ...tries(b.state)[URL41], at: 0 }, { head: b.f.tip, on: true, why: null, at: 0 }, 'the try is kept with its head');
  const again = land(b, fg.gh);
  assert.equal(again.status, 'open'); assert.equal(again.auto, 'on');
  assert.equal(fg.merges().length, 2, 'a found PR is asked again: merge-land ran again');
  assert.ok(fg.calls.every(c => !c.includes('--admin') && !(c[1] === 'merge' && !c.includes('--auto'))), 'never --admin, never a direct merge');
  assert.deepEqual(fg.calls.find(c => c[1] === 'list').at(-1), 'url,number,isDraft,autoMergeRequest,title', 'the list answer holds draft, auto-merge and the title (the delivers line of a hand deliverable)');
});

test('land-waits-for-checks: merge-land asks no merge while a required check of the head runs - it waits (the tick asks again), said on its line', () => {
  const b = box(), fg = fakeGh({ head: b.f.tip });
  Object.assign(fg.o, { required: ['ci'], rollup: [run('ci', null)] });
  const r = land(b, fg.gh);
  assert.equal(r.status, 'opened', r.why); assert.equal(r.auto, 'wait'); assert.equal(fg.merges().length, 0);
  assert.match(prLine(r), /\(recorded on DLV-1\); merge waits for required check ci \(IN_PROGRESS\)$/);
  assert.deepEqual({ ...tries(b.state)[URL41], at: 0 }, { head: b.f.tip, on: false, why: null, wait: 'waits for required check ci (IN_PROGRESS)', at: 0 });
  fg.o.rollup = [run('ci', 'SUCCESS')];
  assert.equal(land(b, fg.gh).auto, 'on'); assert.deepEqual(fg.merges(), [['pr', 'merge', URL41, '--auto', '--merge', '--match-head-commit', b.f.tip]]);
});

test('merge-land: a draft is left alone; the policy off asks nothing; a PR GitHub already auto-merges is not asked again', () => {
  const b = box(), fg = fakeGh({ head: b.f.tip });
  fg.prs.set('feat/a', { url: URL41, number: 41, isDraft: true, autoMergeRequest: null });
  const d = land(b, fg.gh);
  assert.equal(d.auto, 'draft'); assert.match(prLine(d), /; draft: left alone$/); assert.equal(fg.merges().length, 0);
  fg.prs.set('feat/a', { url: URL41, number: 41, isDraft: false, autoMergeRequest: null });
  const off = openProjectPrs({ ...b.P, policy: { pr: { auto_merge: false } } }, { wt: b.wt, branches: ['feat/a'], git: b.git, gh: fg.gh, door: null })[0];
  assert.equal(off.auto, 'off'); assert.match(prLine(off), /; auto-merge off \(policy\.pr\.auto_merge\)$/); assert.equal(fg.merges().length, 0);
  fg.prs.set('feat/a', { url: URL41, number: 41, isDraft: false, autoMergeRequest: { enabledAt: '2026-11-30T10:00:00Z' } });
  assert.equal(land(b, fg.gh).auto, 'on'); assert.equal(fg.merges().length, 0, 'already on at GitHub');
  // the project's policy on (the default): openProjectPrs asks
  fg.prs.set('feat/a', { url: URL41, number: 41, isDraft: false, autoMergeRequest: null });
  assert.equal(openProjectPrs(b.P, { wt: b.wt, branches: ['feat/a'], git: b.git, gh: fg.gh, door: null })[0].auto, 'on'); assert.equal(fg.merges().length, 1);
  // land-waits round 2: GitHub's auto-merge on after Norn's own ask (GitHub armed it instead of merging): taken back, then asked
  fg.prs.set('feat/a', { url: URL41, number: 41, isDraft: false, autoMergeRequest: { enabledAt: '2026-12-04T06:01:15Z' } });
  assert.equal(land(b, fg.gh).auto, 'on'); assert.deepEqual(fg.merges().slice(1), [['pr', 'merge', URL41, '--disable-auto'], ['pr', 'merge', URL41, '--auto', '--merge', '--match-head-commit', b.f.tip]]);
});

test('a refusal never fails merge-land; it is kept with its words, shown on the row and in the listing, not retried by the tick, retried on a new head', () => {
  const b = box(), fg = fakeGh({ head: b.f.tip, refuse: REFUSED + '\nmore lines' });
  const r = land(b, fg.gh);
  assert.equal(r.status, 'opened'); assert.equal(r.auto, 'refused');
  assert.equal(prLine(r), `PR OPENED ${URL41}: feat/a -> o/r main (recorded on DLV-1); auto-merge refused: ${REFUSED}`);
  assert.equal(tries(b.state)[URL41].why, REFUSED); assert.equal(tries(b.state)[URL41].on, false);
  const row = deliverablesView({ stateDir: b.state, project: b.P }).rows.find(x => x.id === b.dlv);
  assert.equal(row.pr.refused, REFUSED); assert.equal(row.pr.auto, false);
  assert.equal(whyNotMerged(row).text, `PR #41 open: auto-merge refused (${REFUSED}) - merge it on GitHub`);
  assert.equal(whyNotMerged(row).warn, true);
  assert.match(formatDeliverable(row), /PR #41 auto-merge refused \(GraphQL: Pull request Auto merge is not allowed/);
  // the tick: GitHub's answer holds the same head - nothing asked again
  const cache = head => fs.writeFileSync(path.join(b.state, 'deliverables-pr.json'), JSON.stringify({ [URL41]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, head } }));
  cache(b.f.tip);
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }), []); assert.equal(fg.merges().length, 1);
  // a new head (the lane pushed a fix): asked again; refused again = kept for that head
  fg.o.head = g(b.wt, 'rev-parse', 'HEAD'); cache(fg.o.head);
  const t = autoMergeOpen(b.state, { project: b.P, gh: fg.gh });
  assert.deepEqual(t.map(x => [x.dlv, x.url, x.auto]), [[b.dlv, URL41, 'refused']]); assert.equal(fg.merges().length, 2);
  assert.equal(tries(b.state)[URL41].head, fg.o.head);
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }), []);
  // merge-land asks again when the PR matches the fetched branch
  fg.o.head = b.f.tip;
  land(b, fg.gh); assert.equal(fg.merges().length, 3);
});

test('b86-gaps S1: the tick asks a refused PR again on the same head once GitHub can merge it now (CLEAN, HAS_HOOKS, UNSTABLE), once per such state, and an hour after the refusal', () => {
  const b = box(), fg = fakeGh({ refuse: REFUSED, head: b.f.tip });
  land(b, fg.gh); assert.equal(fg.merges().length, 1);
  const cache = ms => fs.writeFileSync(path.join(b.state, 'deliverables-pr.json'), JSON.stringify({ [URL41]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, head: b.f.tip, merge_state: ms } }));
  const tried = (ms, ago = 0) => fs.writeFileSync(path.join(b.state, AUTO_FILE), JSON.stringify({ [URL41]: { head: b.f.tip, on: false, why: REFUSED, merge_state: ms, at: new Date(Date.now() - ago).toISOString() } }));
  tried('BLOCKED'); cache('BLOCKED');
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }), [], 'the same head at the same state: nothing asked'); assert.equal(fg.merges().length, 1);
  cache('BEHIND');
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }), [], 'a state GitHub cannot merge now: nothing asked'); assert.equal(fg.merges().length, 1);
  cache('CLEAN');
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }).map(x => [x.url, x.auto]), [[URL41, 'refused']], 'clean now: asked again'); assert.equal(fg.merges().length, 2);
  assert.equal(tries(b.state)[URL41].merge_state, 'CLEAN', 'the try keeps the state it was made at');
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }), [], 'the same CLEAN again: not asked'); assert.equal(fg.merges().length, 2);
  for (const ms of ['HAS_HOOKS', 'UNSTABLE']) { tried('BLOCKED'); cache(ms); autoMergeOpen(b.state, { project: b.P, gh: fg.gh }); }
  assert.equal(fg.merges().length, 4, 'HAS_HOOKS and UNSTABLE are asked too');
  tried('BLOCKED', 61 * 60e3); cache('BLOCKED');
  assert.equal(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }).length, 1, 'a refusal 61 min old: asked again'); assert.equal(fg.merges().length, 5);
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }), [], 'and then not again within the hour'); assert.equal(fg.merges().length, 5);
  assert.ok(fg.calls.every(c => !c.includes('--admin') && !(c[1] === 'merge' && !c.includes('--auto'))), 'never --admin, never a direct merge');
});

test('the tick turns auto-merge on for a ready PR without it (a draft marked ready later); not a draft, not twice, not in a dry tick, not with the policy off', () => {
  const state = mkTmp('meta-am-tick-'), url = 'https://github.com/o/r/pull/7';
  const id = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/x', lane: 'x', delivers: 'x', tip: 'h1' } }, { views: false }).id;
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url, number: 7, repo: 'o/r', head: 'norn/x', base: 'main', merge: 'abc' } }, { views: false });
  const cache = o => fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, head: 'h1', ...o } }));
  const fg = fakeGh({ head: 'h1' }), tick = options => autoMergeOpen(state, { git: containsDone, gh: fg.gh, ...options });
  cache({ draft: true });
  assert.deepEqual(tick(), [], 'a draft is the author\'s "not yet"');
  cache({});   // marked ready on GitHub
  assert.deepEqual(tick({ dry: true }), []); assert.equal(fg.merges().length, 0, 'a dry tick asks nothing');
  assert.deepEqual(tick({ project: { policy: { pr: { auto_merge: false } } } }), []); assert.equal(fg.merges().length, 0);
  const t = tick();
  assert.deepEqual(t.map(x => [x.dlv, x.auto]), [[id, 'on']]); assert.deepEqual(fg.merges(), [['pr', 'merge', url, '--auto', '--merge', '--match-head-commit', 'h1']]);
  assert.deepEqual(tick(), [], 'not again for the same head');
  // land-waits round 2: GitHub answers auto-merge on after that ask (it armed instead of merging) and h2 is pushed: taken back, h2 judged
  cache({ auto: true, head: 'h2' }); fg.o.head = 'h2';
  assert.deepEqual(tick().map(x => [x.dlv, x.auto]), [[id, 'held'], [id, 'on']]);
  assert.deepEqual(fg.merges().slice(1), [['pr', 'merge', url, '--disable-auto'], ['pr', 'merge', url, '--auto', '--merge', '--match-head-commit', 'h2']]);
  fs.rmSync(path.join(state, AUTO_FILE)); cache({ auto: true, head: 'h2' });
  assert.deepEqual(tick(), [], 'auto-merge a person turned on: left alone'); assert.equal(fg.merges().length, 3);
  cache({ state: 'MERGED', head: 'h3' });
  assert.deepEqual(tick(), []);
  // an answer from before this stage (no draft field) is not acted on: it is asked again first
  fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'OPEN' } }));
  assert.deepEqual(tick(), []); assert.equal(fg.merges().length, 3);
  // merged, and its PR never asked again since: the record and the kept answer both still say open, and git was asked for it at every tick
  record(state, { kind: 'deliverable', ev: 'merged', id, by: 'launcher', data: { how: 'git', tip: 'h9' } }, { views: false });
  cache({ head: 'h9' });
  assert.deepEqual(tick({ git: () => assert.fail('a merged deliverable: nothing to ask') }), []); assert.equal(fg.merges().length, 3);
});

// every word of an open PR, for the lane row and the drawer alike: tests/lane-state.test.mjs (57 to 57g), tests/overview-truth.test.mjs
test('the words of an open PR by auto-merge state: merges when its checks pass, a draft, yours to approve with the policy off', () => {
  const row = pr => ({ id: 'DLV-2', state: 'done', record_state: 'open', lane: 'a', branch: 'norn/a', pr: { url: 'u', number: 9, state: 'open', at: '2026-12-22T10:00:00Z', ...pr } });
  assert.deepEqual(whyNotMerged(row({ auto: true })), { kind: 'pr', text: 'PR #9 merges when its checks pass', warn: false, url: 'u' });
  assert.equal(whyNotMerged(row({ draft: true })).text, 'PR #9 is a draft: Norn merges it once it is marked ready');
  assert.equal(whyNotMerged(row({}), { merges: false }).text, 'PR #9 open, awaits your approval');
});

test('a stuck PR with auto-merge on: its question says the checks have not passed; the young open one is refused in the words of auto-merge', () => {
  const b = box(), url = 'https://github.com/o/r/pull/50';
  record(b.state, { kind: 'deliverable', ev: 'pr', id: b.dlv, by: 'launcher', data: { url, number: 50, repo: 'o/r', head: 'feat/a', base: 'main', merge: 'abc' } }, { views: false });
  fs.writeFileSync(path.join(b.state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: true, head: b.f.tip } }));
  const project = { ...b.P, policy: { pr: { stuck_h: 1 } } };
  assert.match(askDeliverable(b.state, b.dlv, { project }).refused, /PR #50 merges when its checks pass/);
  const a = askDeliverable(b.state, b.dlv, { project, nowMs: Date.now() + 2 * 3600e3 });
  assert.ok(a.id, JSON.stringify(a));
  const q = fold(readEvents(recordsFile(b.state, 'question'))).items[a.id];
  assert.match(q.data.body, /auto-merge is on; its checks have not passed/);
});

function reviewBox() {
  const b = box(), fg = fakeGh({ head: b.f.tip });
  const event = (ev, tip) => record(b.state, { kind: 'deliverable', ev, id: b.dlv, by: ev === 'done' ? 'launcher' : 'controller', data: { tip, why: 'needs a fix' } }, { views: false });
  const tick = (head, auto = false) => {
    fg.o.head = head;
    fs.writeFileSync(path.join(b.state, 'deliverables-pr.json'), JSON.stringify({ [URL41]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto, head } }));
    return autoMergeOpen(b.state, { project: b.P, gh: fg.gh });
  };
  return { ...b, fg, event, tick, arms: () => fg.merges().filter(c => c.includes('--auto')).map(c => c.at(-1)) };
}

test('PR #977: refuse after accept and PR, new DONE unpushed then pushed: only acceptance of the fix re-arms', () => {
  const b = reviewBox(), { repo, tip } = b.f;
  b.event('accept', tip);
  assert.equal(land(b, b.fg.gh).auto, 'on');
  b.event('refuse', tip);
  assert.equal(b.tick(tip, true)[0].auto, 'held');
  g(repo, 'checkout', '-q', 'feat/a');
  const next = commit(repo, 'a.txt', 'fixed\n', 'fix');
  b.event('done', next);
  b.tick(tip);
  assert.deepEqual(b.arms(), [tip], 'the refused head is not re-armed');
  g(repo, 'push', '-q', 'origin', 'feat/a');
  b.tick(next);
  assert.deepEqual(b.arms(), [tip], 'pushing the fix is not acceptance');
  assert.ok(tries(b.state)[URL41].why.includes(`norn deliverables accept ${b.dlv} --tip ${next}`));
  b.event('accept', next);
  b.tick(next);
  assert.deepEqual(b.arms(), [tip, next]);
});

test('without a refusal, merge-land and tick hold a stale head; tick holds unreadable commits but allows a descendant', () => {
  const b = reviewBox(), { repo, tip } = b.f;
  g(repo, 'checkout', '-q', 'feat/a');
  const next = commit(repo, 'a.txt', 'fixed\n', 'fix');
  b.event('done', next);
  const r = land(b, b.fg.gh);
  assert.equal(r.auto, 'held'); assert.match(r.auto_why, /PR head .* does not contain .*DONE tip/);
  b.tick(tip); assert.match(tries(b.state)[URL41].why, /does not contain/);
  b.tick('f'.repeat(40)); assert.match(tries(b.state)[URL41].why, /cannot verify/);
  assert.deepEqual(b.arms(), []);
  const later = commit(repo, 'more.txt', 'more\n', 'more');
  b.tick(later); assert.deepEqual(b.arms(), [later]);
});

test('a refused tip: the tick takes its armed auto-merge back once per GitHub answer; an accept at the same tip cannot release it', () => {
  const state = mkTmp('meta-am-verdict-'), url = 'https://github.com/o/r/pull/8', tip = 'a'.repeat(40);
  const id = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/x', lane: 'x', delivers: 'x', tip } }, { views: false }).id;
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url, number: 8, repo: 'o/r', head: 'norn/x', base: 'main', merge: 'abc' } }, { views: false });
  const cache = (o, at = new Date().toISOString()) => fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at, state: 'OPEN', draft: false, auto: true, head: tip, ...o } }));
  const fg = fakeGh({ head: tip }), disarms = () => fg.calls.filter(c => c[1] === 'merge' && c.includes('--disable-auto')), arms = () => fg.calls.filter(c => c[1] === 'merge' && c.includes('--auto'));
  cache({});
  record(state, { kind: 'deliverable', ev: 'refuse', id, by: 'controller', data: { tip, why: 'the gate skips the new test' } }, { views: false });
  const t = autoMergeOpen(state, { git: containsDone, gh: fg.gh });
  assert.deepEqual(t.map(x => [x.dlv, x.url, x.auto]), [[id, url, 'held']]);
  assert.match(t[0].why, /^refused by the controller at aaaaaaa: the gate skips the new test.*newer DONE/);
  assert.deepEqual(disarms(), [['pr', 'merge', url, '--disable-auto']], 'exactly `gh pr merge <url> --disable-auto`');
  assert.equal(tries(state)[url].held, true);
  assert.deepEqual(autoMergeOpen(state, { git: containsDone, gh: fg.gh }), [], 'the same GitHub answer: not taken back twice'); assert.equal(disarms().length, 1);
  cache({ auto: false });
  assert.deepEqual(autoMergeOpen(state, { git: containsDone, gh: fg.gh }), [], 'off at GitHub: the tick does not turn it on while refused'); assert.equal(arms().length, 0);
  cache({}, new Date(Date.now() + 60e3).toISOString());   // someone armed it again on GitHub: a newer answer
  assert.deepEqual(autoMergeOpen(state, { project: { policy: { pr: { auto_merge: false } } }, gh: fg.gh }).map(x => x.auto), ['held'], 'taken back with the policy off too');
  assert.equal(disarms().length, 2); assert.equal(arms().length, 0);
  record(state, { kind: 'deliverable', ev: 'accept', id, by: 'controller', data: { tip } }, { views: false });
  cache({ auto: false });
  autoMergeOpen(state, { git: containsDone, gh: fg.gh });
  assert.deepEqual(arms(), []);
});

test('work that is parked, dropped or superseded: GitHub would merge it all the same, so its auto-merge is taken back, at once and by the tick, until the unpark', () => {
  const url = 'https://github.com/o/r/pull/9', tip = 'b'.repeat(40);
  const world = () => {
    const state = mkTmp('meta-am-aside-'), fg = fakeGh({ head: tip }), ev = (id, name, data = {}, by = 'controller') => record(state, { kind: 'deliverable', ev: name, id, by, data }, { views: false });
    return { ev, now: id => holdNow(state, id, { gh: fg.gh })?.why ?? null, tick: () => autoMergeOpen(state, { git: containsDone, gh: fg.gh }).map(x => [x.dlv, x.auto, x.why]), asked: () => fg.merges().map(c => c[3]),
      work: () => { const { id } = ev(undefined, 'create', { repo: 'C:/r', branch: 'norn/x', lane: 'x', delivers: 'x', tip }, 'launcher'); ev(id, 'pr', { url, number: 9, repo: 'o/r', head: 'norn/x', base: 'main', merge: 'abc' }, 'launcher'); return id; },
      answer: (auto, min) => fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date(Date.now() + min * 60e3).toISOString(), state: 'OPEN', draft: false, auto, head: tip } })) };
  };
  const a = world(), id = a.work(), why = 'parked: a long check first';
  a.answer(false, 0); a.ev(id, 'park', { why: 'a long check first' });
  assert.deepEqual([a.now(id), a.tick(), a.asked()], [null, [], []], 'known to be off: GitHub is not asked');
  a.answer(true, 0);
  assert.deepEqual([a.now(id), a.tick(), a.asked()], [why, [], ['--disable-auto']], 'at once, and the tick does not ask again on the same answer');
  a.answer(true, 5);
  assert.deepEqual([a.tick(), a.asked().length], [[[id, 'held', why]], 2], 'somebody turned it on again');
  a.ev(id, 'unpark'); a.answer(false, 10);
  assert.deepEqual([a.tick(), a.asked().slice(2)], [[[id, 'on', null]], ['--auto']]);
  // a lane's branch used again: the open deliverable speaks for the PR both name
  const b = world(), old = b.work(); b.ev(old, 'drop', { why: 'built again' }); const next = b.work(); b.answer(true, 0);
  assert.deepEqual([b.now(old), b.tick(), b.asked()], [null, [], []]);
  b.ev(next, 'supersede', { by: tip, why: 'landed another way' });
  assert.deepEqual([b.now(next), b.tick(), b.asked()], [`superseded by ${tip}: landed another way`, [], ['--disable-auto']]);
});

test('merge-land never arms auto-merge on a refused tip and takes an armed one back; policy.merge.review = controller holds it until an accept', () => {
  const b = box(), fg = fakeGh(), arms = () => fg.calls.filter(c => c[1] === 'merge' && c.includes('--auto'));
  record(b.state, { kind: 'deliverable', ev: 'refuse', id: b.dlv, by: 'controller', data: { tip: b.f.tip, why: 'not this' } }, { views: false });
  const r = land(b, fg.gh);
  assert.equal(r.status, 'opened', r.why); assert.equal(r.auto, 'held'); assert.equal(arms().length, 0);
  assert.match(prLine(r), /; auto-merge off: refused by the controller at [0-9a-f]{7}: not this.*newer DONE/);
  fg.prs.set('feat/a', { url: URL41, number: 41, isDraft: false, autoMergeRequest: { enabledAt: '2026-11-30T10:00:00Z' } });
  assert.equal(land(b, fg.gh).auto, 'held');
  assert.deepEqual(fg.calls.filter(c => c[1] === 'merge'), [['pr', 'merge', URL41, '--disable-auto']], 'the armed one is taken back');
  // a new deliverable on review = controller: held until the controller accepts its done tip
  const b2 = box(), fg2 = fakeGh({ head: b2.f.tip }), P = { ...b2.P, policy: { merge: { review: 'controller' } } };
  const h = openProjectPrs(P, { wt: b2.wt, branches: ['feat/a'], git: b2.git, gh: fg2.gh, door: null })[0];
  assert.equal(h.auto, 'held'); assert.match(h.auto_why, /waits for the controller's verdict at [0-9a-f]{7} \(merge\.review = controller\)/);
  // armed on GitHub meanwhile: taken back, the try noted held - the row says what it waits for, never "refused"
  fg2.prs.set('feat/a', { url: URL41, number: 41, isDraft: false, autoMergeRequest: { enabledAt: '2026-11-30T10:00:00Z' } });
  assert.equal(openProjectPrs(P, { wt: b2.wt, branches: ['feat/a'], git: b2.git, gh: fg2.gh, door: null })[0].auto, 'held');
  heldRow(b2.state, P, b2.dlv, /waits for the controller's verdict at [0-9a-f]{7}/);
  record(b2.state, { kind: 'deliverable', ev: 'accept', id: b2.dlv, by: 'controller', data: { tip: b2.f.tip } }, { views: false });
  assert.equal(openProjectPrs(P, { wt: b2.wt, branches: ['feat/a'], git: b2.git, gh: fg2.gh, door: null })[0].auto, 'on');
});

// look-pr S1: a look item's PR opens at the DONE with auto-merge held; the tick's auto-merge step reads the same hold (look.mjs
// rowLookHold): it never arms the PR while the look verdict is missing or older than the head, arms it the pass after a newer pass verdict,
// and takes Norn's arm back when the lane's own work moves after the verdict (a fix run, or main merged in with a change to one of the
// lane's own files); look-pr S3: main merged in with none of the lane's files keeps the verdict. box() + a DONE run with its picture
function lookBox() {
  const b = box(), st = b.state, url = 'https://github.com/o/r/pull/60', soon = (Date.now() + 60e3) / 1000;
  const r = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'a' } });
  const shot = path.join(st, 'after.png'), sheet = path.join(st, 'sheet.png');
  fs.writeFileSync(shot, 'png'); fs.utimesSync(shot, soon, soon); fs.writeFileSync(sheet, 'png');
  record(st, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 0, outcome: 'done', branch: 'feat/a', head: b.f.tip, look: fwd(shot) } });
  record(st, { kind: 'deliverable', ev: 'done', id: b.dlv, by: 'launcher', data: { run: r.id, tip: b.f.tip, done_utc: new Date().toISOString() } }, { views: false });
  const item = (data, ev = 'create', id, o = {}) => record(st, { kind: 'item', ev, id, by: 'controller', data }, { views: false, ...o }).id;
  const look = item({ title: 'Picture', kind: 'item', parent: item({ title: 'Theme', kind: 'theme' }), links: [`dlv:${b.dlv}`] });
  item({ proof: 'look', views: ['front'] }, 'edit', look);
  record(st, { kind: 'deliverable', ev: 'pr', id: b.dlv, by: 'launcher', data: { url, number: 60, repo: 'o/r', head: 'feat/a', base: 'main', merge: 'abc' } }, { views: false });
  const cache = (o, at = new Date().toISOString()) => fs.writeFileSync(path.join(st, 'deliverables-pr.json'), JSON.stringify({ [url]: { at, state: 'OPEN', draft: false, auto: false, head: b.f.tip, ...o } }));
  // the verdict 5 s on: newer than the head's commit second however fast the box was built
  const pass = () => item({ verdict: 'pass', image: fwd(sheet) }, 'verdict', look, { now: () => new Date(Date.now() + 5000) });
  const fg = fakeGh({ head: b.f.tip }), tick = () => autoMergeOpen(st, { project: b.P, gh: fg.gh });
  return { ...b, url, look, cache, pass, fg, tick, arms: () => fg.merges().filter(c => c.includes('--auto')), disarms: () => fg.merges().filter(c => c.includes('--disable-auto')) };
}
test('the tick\'s auto-merge step leaves a look-held PR unarmed', () => {
  const L = lookBox();
  L.cache({});
  assert.deepEqual(L.tick(), []); assert.deepEqual(L.fg.merges(), [], 'no verdict: nothing asked');
  // armed on GitHub: taken back while the look hold stands - also when that answer carries the millisecond of the first tick's note
  // (a fast runner, PR #981): a note of a hold on an unarmed PR is no take-back
  assert.equal(tries(L.state)[L.url].back, undefined);
  L.cache({ auto: true }, tries(L.state)[L.url].at);
  const t = L.tick();
  assert.deepEqual(t.map(x => [x.dlv, x.auto]), [[L.dlv, 'held']]); assert.match(t[0].why, new RegExp(`^${L.look} look: no look verdict`));
  assert.equal(L.arms().length, 0);
  heldRow(L.state, L.P, L.dlv, /look: no look verdict/);
});
test('a pass verdict newer than the head: the next pass arms it', () => {
  const L = lookBox();
  L.cache({}); L.tick(); L.pass();
  assert.deepEqual(L.tick().map(x => [x.dlv, x.auto]), [[L.dlv, 'on']]);
  assert.deepEqual(L.arms(), [['pr', 'merge', L.url, '--auto', '--merge', '--match-head-commit', L.f.tip]]);
});
// look-pr S6 (PR #819: its last round changed one CSS rule and ended done without --look; the earlier round's picture stood): a later
// DONE of the lane that names no picture keeps the row's proof - the pass verdict after it arms the PR
test('look-pr S6: a second DONE run without a picture, then a pass verdict: the tick arms the PR', () => {
  const L = lookBox();
  const r2 = record(L.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'a' } });
  record(L.state, { kind: 'run', ev: 'end', id: r2.id, by: 'launcher', data: { exit: 0, outcome: 'done', branch: 'feat/a', head: L.f.tip } });
  record(L.state, { kind: 'deliverable', ev: 'done', id: L.dlv, by: 'launcher', data: { run: r2.id, tip: L.f.tip, done_utc: new Date().toISOString() } }, { views: false });
  L.cache({}); L.pass();
  const t = L.tick();
  assert.deepEqual(t.map(x => [x.dlv, x.auto]), [[L.dlv, 'on']], JSON.stringify(t));
});
test('a new head after the verdict: an arm Norn set is taken back', () => {
  const L = lookBox();
  L.cache({}); L.pass(); L.tick();
  assert.equal(L.arms().length, 1, 'armed by Norn after the verdict');
  // a fix commit two minutes after the verdict: a new head, judged at GitHub with auto-merge still on
  g(L.f.repo, 'checkout', '-q', 'feat/a');
  const later = new Date(Date.now() + 120e3).toISOString();
  fs.writeFileSync(path.join(L.f.repo, 'b.txt'), 'b\n'); g(L.f.repo, 'add', 'b.txt');
  execFileSync('git', ['-C', L.f.repo, 'commit', '-q', '-m', 'fix(a): the b file'], { env: { ...GENV, GIT_COMMITTER_DATE: later, GIT_AUTHOR_DATE: later }, stdio: 'ignore', windowsHide: true });
  const head = g(L.f.repo, 'rev-parse', 'HEAD');
  L.cache({ auto: true, head }, new Date(Date.now() + 1000).toISOString()); L.fg.o.head = head;
  const t = L.tick();
  assert.deepEqual(t.map(x => [x.dlv, x.auto]), [[L.dlv, 'held']]); assert.match(t[0].why, /the verdict .* is older than the head/);
  assert.deepEqual(L.disarms(), [['pr', 'merge', L.url, '--disable-auto']]); assert.equal(L.arms().length, 1, 'not armed again');
});
test('main merged in with none of the lane\'s files after the verdict: Norn\'s arm stays', () => {
  const L = lookBox(), before = new Date(Date.now() - 60e3).toISOString();
  L.cache({}); L.pass(); L.tick();
  assert.equal(L.arms().length, 1, 'armed by Norn after the verdict');
  // main moves (c.txt) and the queue's update merges it into feat/a two minutes after the verdict: a real --no-ff merge, a new head
  commit(L.f.repo, 'c.txt', 'c\n', 'feat(c): the c file'); g(L.f.repo, 'push', '-q', 'origin', 'main'); g(L.f.repo, 'checkout', '-q', 'feat/a');
  const later = new Date(Date.now() + 120e3).toISOString();
  execFileSync('git', ['-C', L.f.repo, 'merge', '-q', '--no-ff', '--no-edit', 'main'], { env: { ...GENV, GIT_COMMITTER_DATE: later, GIT_AUTHOR_DATE: later }, stdio: 'ignore', windowsHide: true });
  const head = g(L.f.repo, 'rev-parse', 'HEAD');
  // GitHub's answer at the new head with auto-merge on, from before Norn's ask (land-waits round 2 leaves such an arm alone): only a look hold would take it back
  L.cache({ auto: true, head }, before); L.fg.o.head = head;
  assert.deepEqual(L.tick(), []);
  assert.deepEqual(L.disarms(), [], 'no --disable-auto'); assert.equal(L.arms().length, 1);
});
