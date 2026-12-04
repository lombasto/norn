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
import { openPrs, openProjectPrs, prLine, autoMergeOpen } from '../engine/lib/mergeland.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { record, fold, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { deliverablesView, formatDeliverable, askDeliverable, AUTO_FILE } from '../engine/lib/deliverables.mjs';
import { whyNotMerged } from '../engine/lib/dlvwhy.mjs';
import { laneNext } from '../engine/lib/laneout.mjs';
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
const land = (b, gh, o = {}) => openPrs({ repo: b.f.repo, wt: b.wt, branches: ['feat/a'], stateDir: b.state, git: b.git, gh, ...o })[0];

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
  cache('f'.repeat(40)); fg.o.head = 'f'.repeat(40);
  const t = autoMergeOpen(b.state, { project: b.P, gh: fg.gh });
  assert.deepEqual(t.map(x => [x.dlv, x.url, x.auto]), [[b.dlv, URL41, 'refused']]); assert.equal(fg.merges().length, 2);
  assert.equal(tries(b.state)[URL41].head, 'f'.repeat(40));
  assert.deepEqual(autoMergeOpen(b.state, { project: b.P, gh: fg.gh }), []);
  // merge-land again asks again whatever the head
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
  const id = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/x', lane: 'x', delivers: 'x' } }, { views: false }).id;
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url, number: 7, repo: 'o/r', head: 'norn/x', base: 'main', merge: 'abc' } }, { views: false });
  const cache = o => fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, head: 'h1', ...o } }));
  const fg = fakeGh({ head: 'h1' });
  cache({ draft: true });
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }), [], 'a draft is the author\'s "not yet"');
  cache({});   // marked ready on GitHub
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh, dry: true }), []); assert.equal(fg.merges().length, 0, 'a dry tick asks nothing');
  assert.deepEqual(autoMergeOpen(state, { project: { policy: { pr: { auto_merge: false } } }, gh: fg.gh }), []); assert.equal(fg.merges().length, 0);
  const t = autoMergeOpen(state, { project: {}, gh: fg.gh });
  assert.deepEqual(t.map(x => [x.dlv, x.auto]), [[id, 'on']]); assert.deepEqual(fg.merges(), [['pr', 'merge', url, '--auto', '--merge', '--match-head-commit', 'h1']]);
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }), [], 'not again for the same head');
  // land-waits round 2: GitHub answers auto-merge on after that ask (it armed instead of merging) and h2 is pushed: taken back, h2 judged
  cache({ auto: true, head: 'h2' }); fg.o.head = 'h2';
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }).map(x => [x.dlv, x.auto]), [[id, 'held'], [id, 'on']]);
  assert.deepEqual(fg.merges().slice(1), [['pr', 'merge', url, '--disable-auto'], ['pr', 'merge', url, '--auto', '--merge', '--match-head-commit', 'h2']]);
  fs.rmSync(path.join(state, AUTO_FILE)); cache({ auto: true, head: 'h2' });
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }), [], 'auto-merge a person turned on: left alone'); assert.equal(fg.merges().length, 3);
  cache({ state: 'MERGED', head: 'h3' });
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }), []);
  // an answer from before this stage (no draft field) is not acted on: it is asked again first
  fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'OPEN' } }));
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }), []); assert.equal(fg.merges().length, 3);
});

test('the words of an open PR by auto-merge state: merges when its checks pass (no owner need), refused, draft, off', () => {
  const row = pr => ({ id: 'DLV-2', state: 'done', record_state: 'open', lane: 'a', branch: 'norn/a', pr: { url: 'u', number: 9, state: 'open', ...pr } });
  assert.deepEqual(whyNotMerged(row({ auto: true })), { kind: 'pr', text: 'PR #9 open: merges when its checks pass', warn: false, url: 'u' });
  assert.equal(whyNotMerged(row({ draft: true })).text, 'PR #9 open (draft), awaiting approval');
  assert.equal(whyNotMerged(row({})).text, 'PR #9 open, awaiting approval');
  assert.deepEqual(laneNext({ outcome: 'done', prs: [{ number: 9, state: 'open', auto: true }] }), { key: 'merge', words: 'PR #9 merges when its checks pass', cls: 'idle' });
  assert.equal(laneNext({ outcome: 'done', prs: [{ number: 9, state: 'open', refused: 'not allowed' }] }).words, 'PR #9 awaiting your approval (auto-merge refused: not allowed)');
  assert.equal(laneNext({ outcome: 'done', prs: [{ number: 9, state: 'open', draft: true }] }).words, 'PR #9 awaiting your approval (draft)');
  assert.equal(laneNext({ outcome: 'done', prs: [{ number: 9, state: 'open' }] }).cls, 'needs');
});

test('a stuck PR with auto-merge on: its question says the checks have not passed; the young open one is refused in the words of auto-merge', () => {
  const b = box(), url = 'https://github.com/o/r/pull/50';
  record(b.state, { kind: 'deliverable', ev: 'pr', id: b.dlv, by: 'launcher', data: { url, number: 50, repo: 'o/r', head: 'feat/a', base: 'main', merge: 'abc' } }, { views: false });
  fs.writeFileSync(path.join(b.state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: true, head: b.f.tip } }));
  const project = { ...b.P, policy: { pr: { stuck_h: 1 } } };
  assert.match(askDeliverable(b.state, b.dlv, { project }).refused, /PR #50 is open: it merges on GitHub when its checks pass/);
  const a = askDeliverable(b.state, b.dlv, { project, nowMs: Date.now() + 2 * 3600e3 });
  assert.ok(a.id, JSON.stringify(a));
  const q = fold(readEvents(recordsFile(b.state, 'question'))).items[a.id];
  assert.match(q.data.body, /auto-merge is on; its checks have not passed/);
});

// hand-landing H1b (critique P1): the controller's verdict holds the PR at GitHub too - a refused tip's armed auto-merge is taken back
// (`gh pr merge <url> --disable-auto`), the tick never turns it on again while the refusal stands (with the policy off too), an accept asks again
test('a refused tip: the tick takes its armed auto-merge back once per GitHub answer, never re-arms it while refused; an accept at the tip asks again', () => {
  const state = mkTmp('meta-am-verdict-'), url = 'https://github.com/o/r/pull/8', tip = 'a'.repeat(40);
  const id = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/x', lane: 'x', delivers: 'x', tip } }, { views: false }).id;
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url, number: 8, repo: 'o/r', head: 'norn/x', base: 'main', merge: 'abc' } }, { views: false });
  const cache = (o, at = new Date().toISOString()) => fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [url]: { at, state: 'OPEN', draft: false, auto: true, head: tip, ...o } }));
  const fg = fakeGh({ head: tip }), disarms = () => fg.calls.filter(c => c[1] === 'merge' && c.includes('--disable-auto')), arms = () => fg.calls.filter(c => c[1] === 'merge' && c.includes('--auto'));
  cache({});
  record(state, { kind: 'deliverable', ev: 'refuse', id, by: 'controller', data: { tip, why: 'the gate skips the new test' } }, { views: false });
  const t = autoMergeOpen(state, { project: {}, gh: fg.gh });
  assert.deepEqual(t.map(x => [x.dlv, x.url, x.auto]), [[id, url, 'held']]);
  assert.match(t[0].why, /^refused by the controller at aaaaaaa: the gate skips the new test$/);
  assert.deepEqual(disarms(), [['pr', 'merge', url, '--disable-auto']], 'exactly `gh pr merge <url> --disable-auto`');
  assert.equal(tries(state)[url].held, true);
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }), [], 'the same GitHub answer: not taken back twice'); assert.equal(disarms().length, 1);
  cache({ auto: false });
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }), [], 'off at GitHub: the tick does not turn it on while refused'); assert.equal(arms().length, 0);
  cache({}, new Date(Date.now() + 60e3).toISOString());   // someone armed it again on GitHub: a newer answer
  assert.deepEqual(autoMergeOpen(state, { project: { policy: { pr: { auto_merge: false } } }, gh: fg.gh }).map(x => x.auto), ['held'], 'taken back with the policy off too');
  assert.equal(disarms().length, 2); assert.equal(arms().length, 0);
  // the controller accepts the same tip: the refusal ends; GitHub says off; the tick asks again
  record(state, { kind: 'deliverable', ev: 'accept', id, by: 'controller', data: { tip } }, { views: false });
  cache({ auto: false });
  assert.deepEqual(autoMergeOpen(state, { project: {}, gh: fg.gh }).map(x => [x.dlv, x.auto]), [[id, 'on']]);
  assert.deepEqual(arms(), [['pr', 'merge', url, '--auto', '--merge', '--match-head-commit', tip]]);
});

test('merge-land never arms auto-merge on a refused tip and takes an armed one back; policy.merge.review = controller holds it until an accept', () => {
  const b = box(), fg = fakeGh(), arms = () => fg.calls.filter(c => c[1] === 'merge' && c.includes('--auto'));
  record(b.state, { kind: 'deliverable', ev: 'refuse', id: b.dlv, by: 'controller', data: { tip: b.f.tip, why: 'not this' } }, { views: false });
  const r = land(b, fg.gh);
  assert.equal(r.status, 'opened', r.why); assert.equal(r.auto, 'held'); assert.equal(arms().length, 0);
  assert.match(prLine(r), /; auto-merge off: refused by the controller at [0-9a-f]{7}: not this$/);
  fg.prs.set('feat/a', { url: URL41, number: 41, isDraft: false, autoMergeRequest: { enabledAt: '2026-11-30T10:00:00Z' } });
  assert.equal(land(b, fg.gh).auto, 'held');
  assert.deepEqual(fg.calls.filter(c => c[1] === 'merge'), [['pr', 'merge', URL41, '--disable-auto']], 'the armed one is taken back');
  // a new deliverable on review = controller: held until the controller accepts its done tip
  const b2 = box(), fg2 = fakeGh(), P = { ...b2.P, policy: { merge: { review: 'controller' } } };
  const h = openProjectPrs(P, { wt: b2.wt, branches: ['feat/a'], git: b2.git, gh: fg2.gh, door: null })[0];
  assert.equal(h.auto, 'held'); assert.match(h.auto_why, /waits for the controller's verdict at [0-9a-f]{7} \(merge\.review = controller\)/);
  record(b2.state, { kind: 'deliverable', ev: 'accept', id: b2.dlv, by: 'controller', data: { tip: b2.f.tip } }, { views: false });
  assert.equal(openProjectPrs(P, { wt: b2.wt, branches: ['feat/a'], git: b2.git, gh: fg2.gh, door: null })[0].auto, 'on');
});
