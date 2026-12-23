// land-waits-for-checks: Norn never asks GitHub to merge a PR before every required check of its head concluded SUCCESS - GitHub's own
// wait does not hold for an account the ruleset exempts (solve-shack PR #88 merged with `tests (Windows, py3.13)` IN_PROGRESS). The
// required checks are the base branch's rules (required_status_checks), judged on the PR's statusCheckRollup: pending waits for a later
// tick, failed and never reported leave the PR open with the why on its deliverable, none required merges as before. Fake gh: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { autoMergeOpen, autoMerge, checksVerdict, openPrs } from '../engine/lib/mergeland.mjs';
import { record } from '../engine/lib/records.mjs';
import { deliverablesView, AUTO_FILE } from '../engine/lib/deliverables.mjs';
import { whyNotMerged } from '../engine/lib/dlvwhy.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { checksAnswer, run } from './helpers/gh-checks.mjs';

test.after(cleanTmp);
const URL = 'https://github.com/o/r/pull/88', WIN = 'tests (Windows, py3.13)', LIN = 'tests (Linux, py3.13)', H = 'a'.repeat(40);
// a fake gh whose PR state a test moves (o.rollup, o.required, o.head): the two reads answer it, `pr merge` answers ok and is counted
function fakeGh(o) {
  const calls = [];
  const gh = args => { calls.push(args); return checksAnswer(args, o) || (args[0] === 'pr' && args[1] === 'merge' ? { code: 0, out: '', err: '' } : { code: 1, out: '', err: 'unexpected gh call' }); };
  return { gh, calls, merges: () => calls.filter(c => c[0] === 'pr' && c[1] === 'merge') };
}
// an open deliverable with its PR recorded and GitHub's cached answer: open, ready, no auto-merge, at head H
function rig(policy = {}) {
  const state = mkTmp('meta-lwc-');
  const id = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/x', lane: 'x', delivers: 'x', tip: H } }, { views: false }).id;
  record(state, { kind: 'deliverable', ev: 'pr', id, by: 'launcher', data: { url: URL, number: 88, repo: 'o/r', head: 'norn/x', base: 'main', merge: 'abc' } }, { views: false });
  fs.writeFileSync(path.join(state, 'deliverables-pr.json'), JSON.stringify({ [URL]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, head: H, merge_state: 'BLOCKED' } }));
  const tick = gh => autoMergeOpen(state, { project: { policy }, gh, git: () => ({ code: 0 }) });   // both synthetic heads contain H
  const tries = () => JSON.parse(fs.readFileSync(path.join(state, AUTO_FILE), 'utf8'))[URL];
  const row = () => deliverablesView({ stateDir: state, project: { policy } }).rows.find(x => x.id === id);
  const why = () => whyNotMerged({ id, state: 'done', record_state: 'open', lane: 'x', branch: 'norn/x', pr: row().pr }).text;   // no repo is behind the rig: the row itself cannot tell
  return { state, id, tick, tries, row, why };
}
const never = c => assert.ok(c.every(a => !a.includes('--admin') && !(a[1] === 'merge' && !a.includes('--auto') && !a.includes('--disable-auto'))), 'never --admin, never a direct merge');

test('a required check pending: no `gh pr merge` (PR #88 again); the next tick after it passed merges it once, at the head it judged', () => {
  const r = rig(), o = { head: H, required: [WIN, LIN], rollup: [run(LIN, 'SUCCESS'), run(WIN, null)] }, fg = fakeGh(o);
  assert.deepEqual(r.tick(fg.gh), [], 'a wait is no outcome of the tick'); assert.equal(fg.merges().length, 0, 'not merged while a required check runs');
  assert.deepEqual(fg.calls.map(c => c.slice(0, 2)), [['api', 'graphql'], ['api', 'repos/o/r/rules/branches/main']], "the PR (with its rollup's commit) and its base branch rules read");
  assert.equal(r.tries().wait, `waits for required check ${WIN} (IN_PROGRESS)`); assert.equal(r.tries().why, null);
  assert.equal(r.row().pr.refused, null, 'a wait is no refusal on the row');
  assert.match(r.why(), /^PR #88\b.* \(waits for required check tests \(Windows, py3\.13\) \(IN_PROGRESS\)\)$/, 'the drawer names the check it waits for');
  o.rollup = [run(LIN, 'SUCCESS'), run(WIN, null, 'QUEUED')];
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 0, 'asked again on the next tick (same head, same state): still waits');
  o.rollup = [run(LIN, 'SUCCESS'), run(WIN, 'SUCCESS')];
  assert.deepEqual(r.tick(fg.gh).map(x => [x.dlv, x.url, x.auto]), [[r.id, URL, 'on']]);
  assert.deepEqual(fg.merges(), [['pr', 'merge', URL, '--auto', '--merge', '--match-head-commit', H]]);
  assert.equal(r.tries().on, true); assert.equal(r.tries().wait, undefined);
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 1, 'merged once');
  never(fg.calls);
});

test('a required check failed: not merged, the why recorded on the deliverable; asked again only by the refusal retry (an hour, a new head)', () => {
  const r = rig(), o = { head: H, required: [WIN], rollup: [run(WIN, 'FAILURE'), run('lint', 'SUCCESS')] }, fg = fakeGh(o);
  const why = `required check ${WIN} concluded FAILURE: not merged`;
  assert.deepEqual(r.tick(fg.gh).map(x => [x.auto, x.why]), [['refused', why]]); assert.equal(fg.merges().length, 0);
  assert.equal(r.tries().why, why); assert.equal(r.tries().on, false);
  assert.equal(r.row().pr.refused, why);
  assert.equal(r.why(), 'PR #88: checks red, the controller queues its fix run');
  const n = fg.calls.length;
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.calls.length, n, 'the same head within the hour: no gh call');
  // a skipped run is no SUCCESS either (a cancelled one only waits: round 3 below)
  o.rollup = [run(WIN, 'SKIPPED')]; o.head = 'b'.repeat(40);
  fs.writeFileSync(path.join(r.state, 'deliverables-pr.json'), JSON.stringify({ [URL]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, head: o.head } }));
  assert.equal(r.tick(fg.gh)[0].why, `required check ${WIN} concluded SKIPPED: not merged`); assert.equal(fg.merges().length, 0);
  assert.equal(r.tries().head, o.head);
  never(fg.calls);
});

// PR #349, 21 December: its failed check run again, GitHub's answer already "pending", the row read "refused (... concluded FAILURE)" for 28 min and named the controller
test('a failed check run again on the same head: no refusal once GitHub answers so, and Norn asks again at the next pass, not in an hour', () => {
  const r = rig(), o = { head: H, required: [WIN], rollup: [run(WIN, 'FAILURE')] }, fg = fakeGh(o);
  const says = (checks, s) => fs.writeFileSync(path.join(r.state, 'deliverables-pr.json'), JSON.stringify({ [URL]: { at: new Date(Date.parse(r.tries().at) + s * 1000).toISOString(), state: 'OPEN', draft: false, auto: false, head: H, checks } }));
  assert.equal(r.tick(fg.gh)[0].auto, 'refused');
  says('pending', -30); assert.match(r.why(), /checks red/, 'an answer from before the refusal says nothing against it');
  says('red', 30); assert.match(r.why(), /checks red/); assert.deepEqual(r.tick(fg.gh), []);
  const n = fg.calls.length;
  says('pending', 60); assert.deepEqual([r.row().pr.refused, r.why()], [null, 'PR #88: checks running, merges when they pass']);
  o.rollup = [run(WIN, null, 'IN_PROGRESS')]; assert.deepEqual(r.tick(fg.gh), []);
  assert.ok(fg.calls.length > n, 'asked within the hour'); assert.equal(r.tries().wait, `waits for required check ${WIN} (IN_PROGRESS)`); assert.equal(fg.merges().length, 0);
  o.rollup = [run(WIN, 'SUCCESS')]; assert.deepEqual(r.tick(fg.gh).map(x => x.auto), ['on']); assert.equal(fg.merges().length, 1);
  never(fg.calls);
});

test('no required check in the branch rules: merged as before, whatever else is still running', () => {
  const r = rig(), fg = fakeGh({ head: H, required: [], rollup: [run('lint', null), run('docs', 'FAILURE')] });
  assert.deepEqual(r.tick(fg.gh).map(x => x.auto), ['on']);
  assert.deepEqual(fg.merges(), [['pr', 'merge', URL, '--auto', '--merge', '--match-head-commit', H]]);
  // rules of another kind (a review rule) require no check
  const r2 = rig(), fg2 = fakeGh({ head: H }), gh2 = args => /\/rules\//.test(args[1]) ? { code: 0, out: JSON.stringify([{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }, { type: 'deletion' }]), err: '' } : fg2.gh(args);
  assert.deepEqual(r2.tick(gh2).map(x => x.auto), ['on']); assert.equal(fg2.merges().length, 1);
});

test('a required check that never reports: waits while other checks run, then policy.pr.check_wait_min after they concluded; then "never reported", not merged', () => {
  const r = rig({ pr: { check_wait_min: 5 } }), o = { head: H, required: [WIN], rollup: [run(LIN, null)] }, fg = fakeGh(o);
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(r.tries().wait, `waits for required check ${WIN} (not reported yet)`);
  assert.equal(r.tries().absent_since, undefined, 'another check still runs: no clock yet');
  o.rollup = [run(LIN, 'SUCCESS')];
  assert.deepEqual(r.tick(fg.gh), []); const since = r.tries().absent_since;
  assert.ok(Date.now() - Date.parse(since) < 60e3, 'the clock starts when the other checks concluded');
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(r.tries().absent_since, since, 'the clock is kept on the same head');
  assert.equal(fg.merges().length, 0);
  // 6 min later (the try's clock moved back): never reported - recorded, not merged, the PR left open
  fs.writeFileSync(path.join(r.state, AUTO_FILE), JSON.stringify({ [URL]: { ...r.tries(), absent_since: new Date(Date.now() - 6 * 60e3).toISOString() } }));
  const why = `required check ${WIN} never reported (5 min after the other checks concluded): not merged, left open for a person`;
  assert.deepEqual(r.tick(fg.gh).map(x => [x.auto, x.why]), [['refused', why]]); assert.equal(fg.merges().length, 0);
  assert.equal(r.row().pr.refused, why);
  // the hourly retry judges it again with the kept clock: still never reported, still not merged
  fs.writeFileSync(path.join(r.state, AUTO_FILE), JSON.stringify({ [URL]: { ...r.tries(), at: new Date(Date.now() - 61 * 60e3).toISOString() } }));
  assert.equal(r.tick(fg.gh)[0].why, why); assert.equal(fg.merges().length, 0);
  // the default wait is 30 min
  assert.match(autoMerge(fg.gh, URL, { expectedHead: H, prev: { head: H, absent_since: new Date(Date.now() - 31 * 60e3).toISOString() } }).why, /never reported \(30 min/);
  assert.equal(autoMerge(fg.gh, URL, { expectedHead: H, prev: { head: H, absent_since: new Date(Date.now() - 29 * 60e3).toISOString() } }).wait, `waits for required check ${WIN} (not reported yet)`);
  assert.equal(autoMerge(fg.gh, URL, { expectedHead: H, prev: { head: 'other', absent_since: new Date(Date.now() - 31 * 60e3).toISOString() } }).wait !== undefined, true, 'a new head starts its own clock');
  never(fg.calls);
});

test('the PR or its rules unreadable: not merged, the why kept (an hourly retry); the verdict reads check runs and commit statuses', () => {
  const r = rig(), fg = fakeGh({ head: H });
  const gh = args => /\/rules\//.test(args[1]) ? { code: 1, out: '', err: 'HTTP 403: Resource not accessible\nmore' } : fg.gh(args);
  assert.deepEqual(r.tick(gh).map(x => x.why), ['the rules of main could not be read: HTTP 403: Resource not accessible']); assert.equal(fg.merges().length, 0);
  const view = args => args[1] === 'graphql' ? { code: 1, out: '', err: 'GraphQL: Could not resolve to a PullRequest' } : fg.gh(args);
  assert.equal(autoMerge(view, URL, { expectedHead: H }).why, "the PR's checks could not be read: GraphQL: Could not resolve to a PullRequest");
  assert.equal(autoMerge(fg.gh, 'https://example.com/x', { expectedHead: H }).why, "the PR's checks could not be read: https://example.com/x is no GitHub PR URL"); assert.equal(fg.merges().length, 0);
  const st = (context, state) => ({ __typename: 'StatusContext', context, state });
  assert.deepEqual(checksVerdict(['ci/a'], [st('ci/a', 'SUCCESS')]), { go: true });
  assert.deepEqual(checksVerdict(['ci/a'], [st('ci/a', 'PENDING')]), { wait: 'ci/a (PENDING)' });
  assert.deepEqual(checksVerdict(['ci/a'], [st('ci/a', 'ERROR')]), { fail: 'ci/a concluded ERROR' });
  assert.deepEqual(checksVerdict(['a', 'b'], [run('a', 'SUCCESS'), run('a', 'FAILURE'), run('b', null)]), { fail: 'a concluded FAILURE' }, 'a failure wins over a wait; every run of a name counts');
  assert.deepEqual(checksVerdict(['a', 'b'], [run('a', 'SUCCESS')]), { absent: ['b'] });
  assert.deepEqual(checksVerdict([], []), { go: true });
});

// round 2 (solve-shack PR #114, 4 Dec): checks green on head A, main merged into the branch and head B pushed, the PR merged by the
// exempt owner with B's required check not reported - an auto-merge armed on A fired at the push, or a rollup of A was read as B's
const B = 'b'.repeat(40);
const cacheOf = (r, x) => fs.writeFileSync(path.join(r.state, 'deliverables-pr.json'), JSON.stringify({ [URL]: { at: new Date().toISOString(), state: 'OPEN', draft: false, auto: false, ...x } }));
const arms = fg => fg.merges().filter(c => !c.includes('--disable-auto'));

test('opening and ticking both wait when GitHub reports a green head different from the one judged', () => {
  const r = rig(), fg = fakeGh({ head: B, required: [WIN], rollup: [run(WIN, 'SUCCESS')] });
  const git = (_, a) => a[0] === 'merge-base' ? { code: 0 } : a[0] === 'remote' ? 'https://github.com/o/r.git' : a[0] === 'rev-parse' && a.at(-1) !== 'MERGE_HEAD' ? H
    : a[0] === 'rev-list' && a[1] === '--no-merges' && a.at(-1) !== H ? H : '';
  const gh = a => a[1] === 'list' ? { code: 0, out: '[]' } : a[1] === 'create' ? { code: 0, out: URL } : fg.gh(a);
  const [opened] = openPrs({ repo: 'C:/r', wt: 'wt', stateDir: r.state, branches: ['norn/x'], git, gh });
  assert.equal(opened.status, 'opened');
  r.tick(gh);
  assert.deepEqual(arms(fg), []);
  assert.equal(opened.auto, 'wait');
  cacheOf(r, { head: null }); r.tick(gh); assert.deepEqual(arms(fg), []); assert.match(r.tries().why, /no PR head/);
  cacheOf(r, { head: B }); r.tick(gh);
  assert.deepEqual(arms(fg), [['pr', 'merge', URL, '--auto', '--merge', '--match-head-commit', B]]);
});

test('round 2: green on head A, head B pushed, a tick at once -> not merged; B green -> merged once at B; a rollup of an older head never counts', () => {
  const r = rig(), o = { head: H, required: [WIN], rollup: [run('what changed', 'SUCCESS'), run(WIN, 'SUCCESS')], mergeState: 'BEHIND' }, fg = fakeGh(o);
  // green on A, but GitHub cannot merge it now (behind main): no ask - it would only arm GitHub's auto-merge, which fires on a later head
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 0, 'nothing armed');
  assert.equal(r.tries().wait, 'waits until GitHub can merge it now (BEHIND): no auto-merge armed'); assert.equal(r.row().pr.refused, null);
  // B pushed: GitHub answers B as the head, CLEAN, but still A's rollup (all green) - never counted
  Object.assign(o, { head: B, rollupOf: H, mergeState: 'CLEAN' }); cacheOf(r, { head: B, merge_state: 'CLEAN' });
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 0, 'a rollup of an older head never counts');
  assert.equal(r.tries().wait, "waits for the checks of the head bbbbbbb (GitHub's rollup is of aaaaaaa)"); assert.equal(r.tries().head, B);
  // B's own rollup: nothing reported yet, then "what changed" passed and a shard runs - the required check absent = pending
  Object.assign(o, { rollupOf: B, rollup: [] });
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 0, "a required check absent from the head's rollup is pending");
  assert.equal(r.tries().wait, `waits for required check ${WIN} (not reported yet)`);
  o.rollup = [run('what changed', 'SUCCESS'), run('shard 1', null, 'QUEUED')];
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 0);
  // A's never-reported clock is not B's: an old clock on A leaves B waiting, never refused
  assert.equal(autoMerge(fg.gh, URL, { expectedHead: B, prev: { head: H, absent_since: new Date(Date.now() - 31 * 60e3).toISOString() } }).wait, `waits for required check ${WIN} (not reported yet)`);
  // B's checks pass -> merged once, at the head judged
  o.rollup = [run('what changed', 'SUCCESS'), run('shard 1', 'SUCCESS'), run(WIN, 'SUCCESS')];
  assert.deepEqual(r.tick(fg.gh).map(x => [x.auto, x.why]), [['on', null]]);
  assert.deepEqual(fg.merges(), [['pr', 'merge', URL, '--auto', '--merge', '--match-head-commit', B]]);
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 1, 'merged once');
  never(fg.calls);
});

test("round 2: GitHub's auto-merge armed by Norn's own ask is taken back (it would merge a later head unchecked), then judged; a person's is left alone", () => {
  const r = rig(), o = { head: B, required: [WIN], rollup: [run('what changed', 'SUCCESS'), run('shard 1', null)] }, fg = fakeGh(o);
  const tried = x => fs.writeFileSync(path.join(r.state, AUTO_FILE), JSON.stringify({ [URL]: { head: H, on: true, why: null, at: new Date(Date.now() - 60e3).toISOString(), ...x } }));
  // Norn asked on A and GitHub armed its auto-merge instead of merging; B is pushed: taken back, B judged - its required check not reported
  tried(); cacheOf(r, { head: B, auto: true });
  assert.deepEqual(r.tick(fg.gh).map(x => [x.auto, x.why]), [['held', "GitHub's auto-merge armed by Norn's ask taken back: it would merge a later head without Norn's check"]]);
  assert.deepEqual(fg.merges(), [['pr', 'merge', URL, '--disable-auto']], 'taken back; nothing armed again');
  assert.equal(r.tries().head, B); assert.equal(r.tries().wait, `waits for required check ${WIN} (not reported yet)`);
  // a GitHub answer from before Norn's ask, or an auto-merge a person armed (no ask of Norn's on): left alone, no gh call
  const n = fg.calls.length;
  tried({ at: new Date(Date.now() + 60e3).toISOString() }); assert.deepEqual(r.tick(fg.gh), []);
  tried({ on: false, why: 'refused' }); assert.deepEqual(r.tick(fg.gh), []);
  assert.equal(fg.calls.length, n);
  // a refused take-back is said and kept as an armed try: asked again on the next answer
  tried(); const no = args => args.includes('--disable-auto') ? { code: 1, out: '', err: 'GraphQL: Something went wrong' } : fg.gh(args);
  assert.deepEqual(r.tick(no).map(x => [x.auto, x.why]), [['refused', "GitHub's auto-merge armed by Norn's ask not taken back: GraphQL: Something went wrong"]]);
  assert.equal(r.tries().armed, true); cacheOf(r, { head: B, auto: true });
  assert.equal(r.tick(fg.gh)[0].auto, 'held', 'taken back on the next pass');
  // B green, GitHub's auto-merge off: merged once at B
  cacheOf(r, { head: B }); o.rollup = [run('what changed', 'SUCCESS'), run('shard 1', 'SUCCESS'), run(WIN, 'SUCCESS')];
  assert.deepEqual(r.tick(fg.gh).map(x => x.auto), ['on']); assert.deepEqual(arms(fg), [['pr', 'merge', URL, '--auto', '--merge', '--match-head-commit', B]]);
  never(fg.calls);
});

// round 3 (solve-shack PR #125, 4 Dec): two workflow runs of the same head, the workflow's concurrency cancelled one (every job CANCELLED)
// and the other passed; the rollup holds both entries of the required context, and the cancelled one refused the merge
test('round 3: a required context reported by several runs of the head: a cancelled one never hides a success; only cancelled waits; a failure refuses', () => {
  const r = rig(), o = { head: H, required: [WIN], rollup: [run(WIN, 'CANCELLED'), run(WIN, 'SUCCESS'), run(LIN, 'CANCELLED'), run(LIN, 'SUCCESS')] }, fg = fakeGh(o);
  assert.deepEqual(r.tick(fg.gh).map(x => x.auto), ['on'], '[cancelled, success] -> merged');
  assert.deepEqual(fg.merges(), [['pr', 'merge', URL, '--auto', '--merge', '--match-head-commit', H]]);
  assert.deepEqual(r.tick(fg.gh), []); assert.equal(fg.merges().length, 1, 'merged once');
  // [cancelled] only: pending, not failed - no why, no refusal on the row, judged again on the next tick
  const r2 = rig(), o2 = { head: H, required: [WIN], rollup: [run(WIN, 'CANCELLED'), run(LIN, 'SUCCESS')] }, fg2 = fakeGh(o2);
  assert.deepEqual(r2.tick(fg2.gh), []); assert.equal(fg2.merges().length, 0);
  assert.equal(r2.tries().wait, `waits for required check ${WIN} (CANCELLED)`); assert.equal(r2.tries().why, null); assert.equal(r2.row().pr.refused, null);
  const n = fg2.calls.length; assert.deepEqual(r2.tick(fg2.gh), []); assert.ok(fg2.calls.length > n, 'asked again on the next tick');
  o2.rollup = [run(WIN, 'CANCELLED'), run(WIN, 'SUCCESS')];
  assert.deepEqual(r2.tick(fg2.gh).map(x => x.auto), ['on'], 'the re-run passed: merged'); assert.equal(fg2.merges().length, 1);
  // [success, failure]: not merged, the why recorded
  const r3 = rig(), fg3 = fakeGh({ head: H, required: [WIN], rollup: [run(WIN, 'SUCCESS'), run(WIN, 'FAILURE')] }), why = `required check ${WIN} concluded FAILURE: not merged`;
  assert.deepEqual(r3.tick(fg3.gh).map(x => [x.auto, x.why]), [['refused', why]]); assert.equal(fg3.merges().length, 0);
  assert.equal(r3.tries().why, why); assert.equal(r3.row().pr.refused, why);
  assert.deepEqual(checksVerdict(['a'], [run('a', 'CANCELLED'), run('a', 'CANCELLED')]), { wait: 'a (CANCELLED)' });
  assert.deepEqual(checksVerdict(['a'], [run('a', 'SUCCESS'), run('a', 'CANCELLED')]), { go: true }, 'order does not matter');
  assert.deepEqual(checksVerdict(['a'], [run('a', 'CANCELLED'), run('a', null)]), { wait: 'a (IN_PROGRESS)' });
  never([...fg.calls, ...fg2.calls, ...fg3.calls]);
});
