// RM-b-69 S1: a deliverable can be DROPPED - the owner does not want its work on main. Terminal (every later event refused), never
// landed (not shipped, not on main, `--after dlv:..:merged` reports it gone) and out of every list of open work: not due, asked,
// resolved, rehearsed, queued for a merge or listed; its open questions are withdrawn by the tick.
// RM-b-69 S2: a deliverable's pull request closed without a merge, or open past policy.pr.stuck_h, asks the owner ONE question per PR
// (reopen / park / drop); a young open PR is the ask itself (not due, never asked); a new PR starts a new cycle. Temp repos only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, fold, readEvents, recordsFile, RecordError, loadState } from '../engine/lib/records.mjs';
import { tickPaths } from '../engine/lib/lanepaths.mjs';
import { tickLanes, laneHooks, lanePathsFile, pathWords } from '../engine/lib/lifecycle.mjs';
import { lanesView, boardOf, prStep } from '../engine/lib/lanes.mjs';
import { deliverablesView, askDeliverable, askPrQuestions, resolveDeliverable, closeLandedQuestions, latchMerged, formatDeliverable, isLanded, mergeBacklog, onRunDone, prStuckH, PR_STUCK_H } from '../engine/lib/deliverables.mjs';
import { landedOf, laneShipped } from '../engine/lib/dlvmerge.mjs';
import { whyNotMerged } from '../engine/lib/dlvwhy.mjs';
import { mergeQueue } from '../engine/lib/mergeq.mjs';
import { makeEval } from '../engine/lib/after.mjs';
import { dlvCopyRow } from '../engine/lib/roadmap.mjs';
import { renderDeliverable } from '../engine/dash/ui.mjs';
import { CHIP_TOKEN } from '../engine/dash/norn/assets.mjs';
import { main as nornMain } from '../engine/bin/norn.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

const tmp = p => mkTmp('meta-prask-' + p + '-');
test.after(cleanTmp);
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
const NOW = Date.parse('2026-11-08T12:00:00Z');
const at = h => new Date(NOW + h * 3600e3);
const fwd = p => p.replace(/\\/g, '/');

// main + fix/b (a worktree of its own, pushed as origin/fix/b); a DONE run RUN-1 on it and its deliverable, DONE 30 h ago
function setup(policy = {}) {
  const repo = tmp('repo'), state = tmp('state'), wt = path.join(tmp('wt'), 'b');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'README.md', 'r\n', 'init');
  g(repo, 'worktree', 'add', '-q', '-b', 'fix/b', wt);
  const b = commit(wt, 'b.md', 'b\n', 'fix(b): docs b');
  g(repo, 'update-ref', 'refs/remotes/origin/fix/b', b);
  const p = { name: 't', root: repo, state, lane_defaults: {}, deliverables: {}, policy };
  const run = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'b', worktree: fwd(wt) } }, { now: () => at(-31), views: false }).id;
  record(state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', head: b } }, { now: () => at(-30), views: false });
  const id = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(repo), branch: 'fix/b', delivers: 'docs b', done_utc: at(-30).toISOString(), tip: b, lane: 'b', run } }, { now: () => at(-30), views: false }).id;
  const ev = (e, data, h, by = 'owner') => record(state, { kind: 'deliverable', ev: e, id, by, data }, { now: () => at(h), views: false });
  const rows = (now = NOW) => deliverablesView({ stateDir: state, project: p, now }).rows;
  const row = (now = NOW) => rows(now).find(r => r.id === id);
  const qs = () => Object.values(fold(readEvents(recordsFile(state, 'question'))).items).filter(q => q.kind === 'question');
  const dlvs = () => fold(readEvents(recordsFile(state, 'deliverable'))).items;
  return { repo, wt, state, p, id, run, tip: b, ev, rows, row, qs, dlvs };
}

test('drop: from open or parked to dropped with a why (<= 600 chars), the roles of supersede; terminal - every later event is refused', () => {
  const s = setup();
  assert.throws(() => s.ev('drop', {}, -1), RecordError, 'a why is required');
  assert.throws(() => s.ev('drop', { why: 'x'.repeat(601) }, -1), RecordError, 'at most 600 chars');
  assert.throws(() => s.ev('drop', { why: 'w' }, -1, 'launcher'), RecordError, 'the launcher never drops');
  assert.throws(() => s.ev('drop', { why: 'w' }, -1, 'worker'), RecordError);
  s.ev('park', { why: 'later' }, -2, 'checkin');
  s.ev('drop', { why: 'not wanted', q: 'Q-1' }, -1, 'checkin');
  const it = s.dlvs()[s.id];
  assert.equal(it.state, 'dropped'); assert.deepEqual(it.drop, { why: 'not wanted', q: 'Q-1' });
  for (const [e, data, by] of [['done', { run: 'RUN-9' }, 'launcher'], ['pr', { url: 'https://github.com/o/r/pull/7', number: 7 }, 'launcher'], ['merged', { how: 'git' }, 'checkin'],
    ['park', { why: 'p' }, 'owner'], ['unpark', {}, 'owner'], ['supersede', { by: 'abc1234', why: 'w' }, 'owner'], ['still_open', {}, 'owner'], ['drop', { why: 'again' }, 'owner']])
    assert.throws(() => s.ev(e, data, 0, by), RecordError, `${e} after a drop`);
  // the open state drops too (the owner's role)
  const t = setup(); t.ev('drop', { why: 'w' }, -1); assert.equal(t.dlvs()[t.id].state, 'dropped');
});

test('a dropped deliverable is ended, not landed: its row is at its end, never due, asked, resolved, rehearsed or queued', () => {
  const s = setup();
  const before = s.row();
  assert.equal(before.due, true, 'DONE 30 h: due before the drop'); assert.ok(before.rehearsal, 'rehearsed before the drop');
  s.ev('drop', { why: 'not wanted' }, -1);
  const r = s.row();
  assert.equal(r.record_state, 'dropped'); assert.equal(r.state, 'done'); assert.equal(r.at_target, true); assert.equal(r.due, false);
  assert.equal(r.rehearsal, null); assert.equal(r.resolve, null); assert.equal(r.why_not, null);
  assert.deepEqual({ ...r.dropped, at: Date.parse(r.dropped.at) }, { why: 'not wanted', by: 'owner', at: at(-1).getTime() });
  assert.equal(isLanded(r), false, 'dropped is not on main'); assert.equal(landedOf(s.dlvs()[s.id]), null);
  assert.equal(laneShipped({ dlvs: [s.dlvs()[s.id]] }), null, 'a lane whose only deliverable is dropped is not shipped');
  assert.equal(whyNotMerged(r), null);
  assert.equal(mergeBacklog([r]).n, 0);
  assert.match(formatDeliverable(r), /dropped: not wanted/);
  const q = mergeQueue({ stateDir: s.state, project: s.p, now: NOW });
  assert.deepEqual([q.rows, q.held], [[], []], 'the merge queue lists it nowhere');
  assert.equal(askDeliverable(s.state, s.id, { project: s.p, nowMs: NOW }).refused, `${s.id} is dropped (not wanted): nothing to ask`);
  assert.match(resolveDeliverable(s.state, s.id, { project: s.p, nowMs: NOW }).refused, /is dropped \(not wanted\): nothing to resolve/);
  // another home's copy reads it the same way: ended, not merged
  const c = dlvCopyRow({ ...s.dlvs()[s.id], home: 'a' });
  assert.equal(c.state, 'done'); assert.equal(c.at_target, true); assert.equal(c.dropped.why, 'not wanted');
  // the dashboard: the state token, the why on the detail, no ask / resolve to run
  assert.equal(CHIP_TOKEN.dropped, 'idle');
  const html = renderDeliverable(r, { now: NOW });
  assert.match(html, /not wanted/); assert.doesNotMatch(html, /deliverables ask|deliverables resolve/);
});

test('the tick: an open question on a dropped deliverable is withdrawn; latchMerged skips it, no error', () => {
  const s = setup();
  const a = askDeliverable(s.state, s.id, { project: s.p, nowMs: NOW, now: () => at(-2) });
  assert.match(a.id, /^Q-\d+$/);
  assert.deepEqual(closeLandedQuestions(s.state, { project: s.p, nowMs: NOW }), [], 'open work: its question stays');
  s.ev('pr', { url: 'https://github.com/o/r/pull/7', number: 7, repo: 'o/r', head: 'fix/b', base: 'main' }, -1.5, 'launcher');
  s.ev('drop', { why: 'not wanted' }, -1);
  let asked = 0;
  const gh = () => { asked++; return { code: 0, out: JSON.stringify({ state: 'MERGED', mergedAt: at(-0.5).toISOString(), mergeCommit: { oid: 'f'.repeat(40) } }), err: '' }; };
  assert.deepEqual(latchMerged(s.state, { project: s.p, gh, nowMs: NOW, now: () => at(0) }), [], 'no merge latched, no ruling asked');
  assert.equal(asked, 0, 'its PR is not asked about'); assert.equal(s.dlvs()[s.id].state, 'dropped');
  const w = closeLandedQuestions(s.state, { project: s.p, nowMs: NOW, now: () => at(0) });
  assert.deepEqual(w.map(x => [x.q, x.dlv]), [[a.id, s.id]]);
  assert.equal(w[0].why, `${s.id} is dropped: nothing left to ask`);
  assert.equal(s.qs().find(q => q.id === a.id).state, 'withdrawn');
});

test('--after over a dropped deliverable: dlv:DLV-n:merged and the merged state of its run are gone, never met', () => {
  const s = setup();
  s.ev('drop', { why: 'not wanted' }, -1);
  const ev = makeEval(s.state);
  assert.deepEqual(ev({ kind: 'dlv', id: s.id, state: 'merged' }), { met: false, gone: `${s.id} dropped` });
  assert.deepEqual(ev({ kind: 'run', id: s.run, state: 'merged' }), { met: false, gone: `${s.id} dropped` });
});

test('new work on a dropped branch: a later DONE run creates a fresh deliverable; the dropped one stays dropped', () => {
  const s = setup();
  s.ev('drop', { why: 'not wanted' }, -1);
  const tip = commit(s.wt, 'c.md', 'c\n', 'fix(b): more');
  const run = record(s.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'b', worktree: fwd(s.wt) } }, { now: () => at(-0.5), views: false }).id;
  record(s.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', head: tip } }, { now: () => at(-0.2), views: false });
  const e = onRunDone(s.state, run, { now: () => at(-0.2) });
  assert.equal(e.ev, 'create'); assert.notEqual(e.id, s.id);
  const d = s.dlvs();
  assert.equal(d[s.id].state, 'dropped'); assert.equal(d[e.id].state, 'open'); assert.equal(d[e.id].data.branch, 'fix/b'); assert.equal(d[e.id].data.tip, tip);
  const rows = s.rows();
  assert.equal(rows.find(r => r.id === e.id).at_target, false, 'the new work is open'); assert.equal(rows.find(r => r.id === s.id).at_target, true);
});

test('norn deliverables drop DLV-n --why W records the drop (needs a role); the default list leaves it out', () => {
  const s = setup();
  const pf = path.join(tmp('pf'), 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 't', title: 't', root: fwd(s.repo), ledger: '${root}/L.md', briefs_dir: '${root}', policy: {} }));
  const cli = argv => { const out = [], err = []; let code; try { code = nornMain(['deliverables', ...argv, '--project', pf, '--state', s.state], { META_ROOT: fwd(path.dirname(s.state)) }, x => out.push(x), x => err.push(x)); } catch (e) { code = e; } return { code, out: out.join('\n'), err: err.join('\n') }; };
  assert.notEqual(cli(['drop', s.id, '--why', 'w']).code, 0, 'no role');
  assert.notEqual(cli(['drop', '--why', 'w', '--as', 'owner']).code, 0, 'no DLV-n');
  assert.match(cli(['list-me']).err + cli(['--bad']).err, /drop DLV-n --why W/, 'the usage names drop');
  const r = cli(['drop', s.id, '--why', 'not wanted', '--as', 'owner']);
  assert.equal(r.code, 0, r.out + r.err); assert.equal(r.out, `${s.id} dropped`);
  assert.equal(s.row().record_state, 'dropped');
  assert.doesNotMatch(cli([]).out, new RegExp(s.id), 'the default list: open work only');
  assert.match(cli(['--all']).out, /dropped: not wanted/);
});

// ---------- RM-b-69 S2: the PR asks ----------
const URL7 = 'https://github.com/o/r/pull/7', URL9 = 'https://github.com/o/r/pull/9';
const prEv = (s, h, url = URL7, number = 7) => s.ev('pr', { url, number, repo: 'o/r', head: 'fix/b', base: 'main' }, h, 'launcher');
// GitHub's answer the way the tick caches it (latchMerged -> deliverables-pr.json)
const ghSays = (s, url, state, h, review = null) => {
  const f = path.join(s.state, 'deliverables-pr.json'), c = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  c[url] = { at: at(h).toISOString(), state, merged_at: null, merge_commit: null, review, closed_at: state === 'CLOSED' ? at(h).toISOString() : null };
  fs.writeFileSync(f, JSON.stringify(c));
};
const askPr = (s, h = 0) => askPrQuestions(s.state, { project: s.p, now: () => at(h), nowMs: NOW + h * 3600e3 });
const mq = (s, h = 0) => mergeQueue({ stateDir: s.state, project: s.p, now: NOW + h * 3600e3 });

test('S2: a PR closed without a merge is due at once - ONE reopen / park / drop question; the next ticks ask nothing; the merge queue holds the row', () => {
  const s = setup();
  prEv(s, -2); ghSays(s, URL7, 'CLOSED', -1);
  const r = s.row();
  assert.deepEqual([r.pr.number, r.pr.state, r.pr.stuck, Date.parse(r.pr.since)], [7, 'closed', false, at(-2).getTime()]);
  assert.equal(r.due, true, 'closed: due at once');
  assert.deepEqual([r.why_not.text, r.why_not.warn], ['PR #7 closed without a merge', true]);
  const q0 = mq(s);
  assert.deepEqual(q0.rows.map(x => x.id), [], 'never picked, updated or batched again');
  assert.deepEqual(q0.held.map(h => [h.id, h.why]), [[s.id, 'PR #7 closed without a merge: the owner is asked']]);
  const a = askPr(s);
  assert.equal(a.length, 1); assert.equal(a[0].dlv, s.id); assert.match(a[0].q, /^Q-\d+$/);
  const [Q] = s.qs();
  assert.equal(Q.id, a[0].q); assert.equal(Q.state, 'open'); assert.equal(Q.history[0].by, 'checkin');
  assert.equal(Q.data.title, `${s.id} fix/b: PR #7 closed without a merge - reopen, park or drop?`);
  assert.deepEqual(Q.data.options.map(o => o.key), ['reopen', 'park', 'drop']);
  assert.match(Q.data.options[0].text, /norn merge-land --branch fix\/b/);
  assert.match(Q.data.options[1].text, new RegExp(`norn deliverables park ${s.id} --why`));
  assert.match(Q.data.options[2].text, new RegExp(`norn deliverables drop ${s.id} --why`));
  assert.deepEqual([Q.data.recommend.key, Q.data.class, Q.data.deliverable, Q.data.source], ['reopen', 'iii', s.id, `deliverable ${s.id}`]);
  for (const w of [URL7, 'fix/b', s.tip.slice(0, 9), 'docs b']) assert.ok(Q.data.body.includes(w), w);
  // one question per PR: the next ticks ask nothing, a direct ask is refused
  assert.deepEqual(askPr(s, 0.5), []); assert.deepEqual(askPr(s, 30), []);
  assert.equal(s.qs().length, 1);
  assert.match(askDeliverable(s.state, s.id, { project: s.p, nowMs: NOW }).refused, /already asked Q-/);
  const r2 = s.row();
  assert.deepEqual([r2.due, r2.asked, r2.why_not.text], [false, Q.id, `PR #7 closed without a merge (asked ${Q.id})`]);
  assert.equal(mq(s).held[0].why, `PR #7 closed without a merge: the owner is asked (asked ${Q.id})`);
  assert.match(formatDeliverable(r2), new RegExp(`PR #7 closed \\| asked ${Q.id}`));
  assert.match(renderDeliverable(r2, { now: NOW }), /PR #7 closed/);
  // the question stays while the deliverable is unmerged and not dropped
  assert.deepEqual(closeLandedQuestions(s.state, { project: s.p, nowMs: NOW }), []);
});

test('S2: a young open PR is the ask itself (not due, refused); past policy.pr.stuck_h (72 h) it is stuck - ONE question; 10 h and 0 (off)', () => {
  assert.equal(PR_STUCK_H, 72); assert.equal(prStuckH({}), 72); assert.equal(prStuckH(undefined), 72);
  assert.equal(prStuckH({ pr: { stuck_h: 0 } }), 0); assert.equal(prStuckH({ pr: { stuck_h: 10 } }), 10);
  assert.equal(prStuckH({ pr: { stuck_h: -1 } }), 72); assert.equal(prStuckH({ pr: { stuck_h: 'x' } }), 72);
  const s = setup();
  prEv(s, -2);
  const r = s.row();
  assert.deepEqual([r.pr.state, r.pr.stuck, r.due], ['open', false, false], 'no GitHub answer yet: open; DONE 30 h ago, yet not due');
  assert.deepEqual(askPr(s), []);
  assert.equal(askDeliverable(s.state, s.id, { project: s.p, nowMs: NOW }).refused, `${s.id}: PR #7 is open: it waits for the owner on GitHub (asked again after 72 h)`);
  assert.equal(s.qs().length, 0);
  assert.equal(s.row(NOW + 69 * 3600e3).pr.stuck, false, '71 h');
  const late = s.row(NOW + 71 * 3600e3);
  assert.deepEqual([late.pr.stuck, late.due], [true, true], '73 h');
  const a = askPr(s, 74);
  assert.equal(a.length, 1);
  const [Q] = s.qs();
  assert.equal(Q.data.title, `${s.id} fix/b: PR #7 open 76 h - reopen, park or drop?`);
  assert.deepEqual(Q.data.options.map(o => o.key), ['reopen', 'park', 'drop']); assert.equal(Q.data.recommend.key, 'reopen');
  assert.deepEqual(askPr(s, 75), []); assert.equal(s.qs().length, 1, 'exactly one question');
  const q = mq(s, 74);
  assert.deepEqual([q.rows.map(x => x.id), q.held], [[s.id], []], 'a stuck open PR stays an open-PR row');
  assert.match(formatDeliverable(s.row(NOW + 74 * 3600e3)), new RegExp(`PR #7 open \\(stuck\\) \\| asked ${Q.id}`));
  assert.match(renderDeliverable(s.row(NOW + 74 * 3600e3), { now: NOW }), /PR #7 open \(stuck\)/);
  // a project's own threshold; an approved PR waits the same way
  const t = setup({ pr: { stuck_h: 10 } }); prEv(t, -2); ghSays(t, URL7, 'OPEN', -1, 'APPROVED');
  assert.equal(t.row().pr.state, 'approved');
  assert.deepEqual(askPr(t, 7), [], '9 h < 10 h'); assert.equal(askPr(t, 9).length, 1, '11 h > 10 h');
  // 0 = off: an open PR never asks
  const off = setup({ pr: { stuck_h: 0 } }); prEv(off, -2);
  assert.deepEqual(askPr(off, 1000), []);
  assert.deepEqual([off.row(NOW + 1000 * 3600e3).pr.stuck, off.row(NOW + 1000 * 3600e3).due], [false, false]);
});

test('S2: a new PR after a closed one starts a new cycle (nothing asked while young, asked again when it closes); drop withdraws both', () => {
  const s = setup();
  prEv(s, -6); ghSays(s, URL7, 'CLOSED', -5.5);
  assert.equal(askPr(s, -5).length, 1);
  prEv(s, -4, URL9, 9);
  const r = s.row();
  assert.deepEqual([r.pr.number, r.pr.state, r.asked, r.due], [9, 'open', null, false], 'a new PR: a new cycle, the row waits on it');
  assert.deepEqual(askPr(s, -3), []);
  assert.deepEqual([mq(s).held, mq(s).rows.map(x => x.id)], [[], [s.id]], 'out of the hold');
  ghSays(s, URL9, 'CLOSED', -2);
  const a = askPr(s, -1.5);
  assert.equal(a.length, 1); assert.deepEqual(askPr(s, -1), []);
  const qs = s.qs();
  assert.equal(qs.length, 2); assert.match(qs.find(q => q.id === a[0].q).data.title, /PR #9 closed without a merge/);
  assert.deepEqual(closeLandedQuestions(s.state, { project: s.p, nowMs: NOW }), [], 'unmerged, not dropped: both stay');
  s.ev('drop', { why: 'not wanted' }, -0.5);
  const w = closeLandedQuestions(s.state, { project: s.p, nowMs: NOW, now: () => at(0) });
  assert.deepEqual(w.map(x => x.q).sort(), qs.map(q => q.id).sort(), 'both PR questions withdrawn');
  for (const x of w) assert.equal(x.why, `${s.id} is dropped: nothing left to ask`);
  assert.deepEqual(askPr(s, 1), []);
});

test('S2: the PR merges after its question - the tick latches the merge and withdraws the question', () => {
  const s = setup();
  prEv(s, -80);
  const a = askPr(s);
  assert.equal(a.length, 1, '80 h open: stuck');
  assert.deepEqual(closeLandedQuestions(s.state, { project: s.p, nowMs: NOW }), []);
  const gh = () => ({ code: 0, out: JSON.stringify({ state: 'MERGED', mergedAt: at(0.5).toISOString(), mergeCommit: { oid: 'f'.repeat(40) } }), err: '' });
  assert.ok(latchMerged(s.state, { project: s.p, gh, nowMs: NOW + 3600e3, now: () => at(1) }).some(x => x.ev === 'merged'));
  const w = closeLandedQuestions(s.state, { project: s.p, nowMs: NOW + 3600e3, now: () => at(1) });
  assert.deepEqual(w.map(x => x.q), [a[0].q]); assert.match(w[0].why, /landed as PR #7/);
  assert.deepEqual(askPr(s, 2), []);
});

test('S3 rule 6b: a PR reopened on GitHub - a CLOSED answer is asked again at PR_TTL while the deliverable is open; open again withdraws its "reopen" question', () => {
  const s = setup();
  prEv(s, -3); ghSays(s, URL7, 'CLOSED', -2);
  const a = askPr(s, -1.5); assert.equal(a.length, 1);
  let asked = 0, says = 'CLOSED';
  const gh = () => { asked++; return { code: 0, out: JSON.stringify({ state: says, mergedAt: null, mergeCommit: null, reviewDecision: null, closedAt: says === 'CLOSED' ? at(-2).toISOString() : null }), err: '' }; };
  const latch = h => latchMerged(s.state, { project: s.p, gh, nowMs: NOW + h * 3600e3, now: () => at(h) });
  latch(-1); assert.equal(asked, 1, 'a CLOSED answer an hour old is asked again'); latch(-0.95); assert.equal(asked, 1, 'closed for good: once per 10 min');
  assert.deepEqual(closeLandedQuestions(s.state, { project: s.p, nowMs: NOW - 0.9 * 3600e3 }), [], 'still closed: the question stays');
  says = 'OPEN'; latch(-0.5); assert.equal(asked, 2);
  assert.equal(s.row().pr.state, 'open');
  const w = closeLandedQuestions(s.state, { project: s.p, nowMs: NOW, now: () => at(0) });
  assert.deepEqual(w.map(x => [x.q, x.dlv, x.why]), [[a[0].q, s.id, 'PR #7 is open again']]);
  assert.equal(s.qs().find(q => q.id === a[0].q).state, 'withdrawn');
  // a stuck PR's question (asked while it was open) is not withdrawn by this rule
  const t = setup(); prEv(t, -80); assert.equal(askPr(t).length, 1);
  assert.deepEqual(closeLandedQuestions(t.state, { project: t.p, nowMs: NOW }), []);
});

test('S3 rule 6: a later DONE on the branch of a superseded deliverable records a fresh deliverable (the supervisor\'s path), not a lost done', () => {
  const s = setup();
  s.ev('supersede', { by: 'abc1234', why: 'landed another way' }, -1);
  const tip = commit(s.wt, 'c.md', 'c\n', 'fix(b): new work');
  const run = record(s.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'b', worktree: fwd(s.wt) } }, { views: false }).id;
  record(s.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', head: tip } }, { views: false });
  const e = onRunDone(s.state, run);   // the supervisor's call: no clock of its own
  assert.equal(e.ev, 'create'); assert.notEqual(e.id, s.id);
  const d = s.dlvs();
  assert.equal(d[s.id].state, 'superseded'); assert.deepEqual([d[e.id].state, d[e.id].data.branch, d[e.id].data.tip, d[e.id].data.run], ['open', 'fix/b', tip, run]);
});

// ---------- RM-b-69 S3: the lane of a dropped deliverable ends (one rule: a deliverable ended when it landed or was dropped) ----------
const D = 24 * 3600e3;
// main pushed to a bare origin; lanes with worktrees whose DONE runs push their branch; the meta CLI faked as the tick calls it
function laneFix() {
  const t = tmp('lane'), origin = path.join(t, 'origin.git'), repo = path.join(t, 'repo'), state = path.join(t, 'state', 'p');
  for (const d of [origin, repo, state]) fs.mkdirSync(d, { recursive: true });
  g(origin, 'init', '-q', '--bare', '-b', 'main');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); g(repo, 'remote', 'add', 'origin', origin);
  commit(repo, 'a', 'a\n', 'init'); g(repo, 'push', '-q', 'origin', 'main');
  const calls = [], project = { name: 'p', file: path.join(t, 'project.json'), root: repo, briefs_dir: path.join(t, 'briefs') };
  const rec = (e, h) => record(state, e, { views: false, ...(h === undefined ? {} : { now: () => at(h) }) });
  const cli = args => { calls.push(args); if (args[0] === 'merge-brief') return { code: 0, out: 'merge-brief -> x' };
    return { code: 0, out: `queued ${rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: args[args.indexOf('--lane') + 1], stage: 'MERGE', queued: true } }).id}` }; };
  const wt = branch => { const w = path.join(t, 'wt-' + branch.replace(/\W/g, '-')); g(repo, 'worktree', 'add', '-q', '-b', branch, w); return w; };
  const lane = name => rec({ kind: 'lane', ev: 'create', id: `L:${name}`, by: 'owner', data: { name } }, -40);
  // one DONE run of lane `name` at hour h: a new commit, pushed; its deliverable recorded unless dlv is false
  const done = (name, w, branch, h, { dlv = true } = {}) => {
    const tip = commit(w, `${name}${h}.md`, `${h}\n`, `feat: ${name} ${h}`); g(w, 'push', '-q', 'origin', branch);
    const run = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: name, worktree: fwd(w) } }, h - 1).id;
    rec({ kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', branch, head: tip } }, h);
    const id = dlv ? rec({ kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(repo), branch, tip, lane: name, run, delivers: `${name} ${h}`, done_utc: at(h).toISOString() } }, h).id : null;
    return { run, tip, id };
  };
  const drop = (id, why, h) => rec({ kind: 'deliverable', ev: 'drop', id, by: 'owner', data: { why } }, h);
  const paths = () => JSON.parse(fs.readFileSync(lanePathsFile(state), 'utf8')).paths;
  const tick = (h = 0) => tickPaths(state, { project, now: NOW + h * 3600e3, cli });
  // the Lanes row as the dash builds it: lanesView over the tick's hooks + the PR track of the lane's deliverables
  const row = (name, ms = NOW) => { const l = lanesView(loadState(state), { all: true, now: ms, ...laneHooks(state) }).find(x => x.name === name);
    return { ...l, dlv: prStep(deliverablesView({ stateDir: state, project, now: ms }).rows.filter(r => r.lane === name), l) }; };
  return { repo, state, project, calls, wt, lane, done, drop, paths, tick, row };
}

test('S3 (a): a lane whose only deliverable is dropped ends - no push, no MERGE run, path dropped; "dropped: <why>", never To land; archived at its day, worktree and branch kept', () => {
  const f = laneFix(), w = f.wt('lane/x'); f.lane('x');
  const a = f.done('x', w, 'lane/x', -30);
  f.drop(a.id, 'not wanted', -2);
  assert.deepEqual(f.tick(), [], 'nothing pushed, staged or at risk');
  assert.deepEqual(f.calls, [], 'no merge brief, no MERGE run');
  const p = f.paths().x;
  assert.deepEqual([p.state, p.dlv, p.why, p.tip], ['dropped', a.id, 'not wanted', a.tip]);
  assert.deepEqual(pathWords(p, NOW), { text: `dropped (${a.id}): not wanted`, red: false });
  assert.deepEqual(f.tick(1), [], 'the next tick: the same, silent');
  const r = f.row('x');
  assert.deepEqual([r.text, r.dropped, r.land, r.shipped], ['dropped: not wanted', 'not wanted', null, null]);
  assert.equal(r.dlv.step, 'dropped');
  assert.equal(boardOf(r, NOW), 'old', 'ended 30 h ago: Old');
  assert.equal(boardOf(r, at(-29).getTime()), 'today', 'within a day of its end: Done today');
  assert.equal(boardOf({ ...r, dropped: null }, NOW), 'old', 'the PR track alone keeps it out of To land');
  assert.deepEqual(tickLanes(f.state, { project: f.project, now: NOW + 5 * D }), [], 'before policy.done_lanes.archive_days');
  const out = tickLanes(f.state, { project: f.project, now: NOW + 6 * D });
  assert.deepEqual(out.map(x => [x.id, x.rule, x.worktree, x.at_risk]), [['L:x', 'dropped', 'kept', undefined]]);
  const arch = loadState(f.state).items['L:x'].history.findLast(h => h.ev === 'archive');
  assert.equal(arch.by, 'tick'); assert.equal(arch.data.worktree, 'kept'); assert.match(arch.data.kept, new RegExp(`${a.id} dropped`)); assert.equal(arch.data.at_risk, undefined);
  assert.ok(fs.existsSync(w), 'the worktree of dropped commits stays');
  assert.equal(g(f.repo, 'rev-parse', 'refs/heads/lane/x'), a.tip, 'its branch stays');
});

test('S3 (b): a dropped deliverable beside newer open work (same branch, another branch) reads as if it were not there; the lane archives once the open one lands', () => {
  const f = laneFix();
  const ws = f.wt('lane/s'); f.lane('s');
  const a = f.done('s', ws, 'lane/s', -30); f.drop(a.id, 'old try', -20); const b = f.done('s', ws, 'lane/s', -10);
  const w1 = f.wt('lane/o1'), w2 = f.wt('lane/o2'); f.lane('o');
  const c = f.done('o', w1, 'lane/o1', -30); f.drop(c.id, 'wrong way', -20); const d = f.done('o', w2, 'lane/o2', -10);
  assert.deepEqual(f.tick(), []); assert.deepEqual(f.calls, []);
  const p = f.paths();
  assert.deepEqual([p.s.state, p.s.dlv, p.o.state, p.o.dlv], ['pr', b.id, 'pr', d.id]);
  for (const n of ['s', 'o']) { const r = f.row(n); assert.equal(r.dropped, null, n); assert.equal(r.dlv.step, 'done', n); assert.equal(boardOf(r, NOW), 'land', n); }
  assert.notEqual(a.id, b.id, 'the new work on the dropped branch is a deliverable of its own');
  for (const br of ['lane/s', 'lane/o2']) g(f.repo, 'merge', '-q', '--no-ff', '-m', `merge ${br}`, br);
  assert.deepEqual(f.tick(1), []);
  assert.deepEqual([f.paths().s, f.paths().o], [undefined, undefined], 'on main by a merge of its own: no path left to walk');
  const out = tickLanes(f.state, { project: f.project, now: NOW + 8 * D });
  assert.deepEqual(out.map(x => [x.id, x.rule]).sort(), [['L:o', 'archive'], ['L:s', 'archive']]);
  assert.ok(fs.existsSync(w1), 'the worktree of the dropped branch stays'); assert.equal(g(f.repo, 'rev-parse', 'refs/heads/lane/o1'), c.tip);
});

test('S3 (c): new commits on the branch after the drop are new work - the normal path again (MERGE staged)', () => {
  const f = laneFix(), w = f.wt('lane/n'); f.lane('n');
  const a = f.done('n', w, 'lane/n', -30); f.drop(a.id, 'not wanted', -20);
  const n = f.done('n', w, 'lane/n', -10, { dlv: false });
  assert.deepEqual(f.tick().map(x => [x.id, x.act]), [['L:n', 'staged']]);
  assert.deepEqual([f.paths().n.state, f.paths().n.tip], ['staged', n.tip]);
  assert.equal(f.calls.filter(x => x[0] === 'run').length, 1);
  assert.equal(f.row('n').dropped, null);
});
