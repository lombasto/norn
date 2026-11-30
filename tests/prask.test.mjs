// RM-b-69 S1: a deliverable can be DROPPED - the owner does not want its work on main. Terminal (every later event refused), never
// landed (not shipped, not on main, `--after dlv:..:merged` reports it gone) and out of every list of open work: not due, asked,
// resolved, rehearsed, queued for a merge or listed; its open questions are withdrawn by the tick. Temp repos only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, fold, readEvents, recordsFile, RecordError } from '../engine/lib/records.mjs';
import { deliverablesView, askDeliverable, resolveDeliverable, closeLandedQuestions, latchMerged, formatDeliverable, isLanded, mergeBacklog, onRunDone } from '../engine/lib/deliverables.mjs';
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
function setup() {
  const repo = tmp('repo'), state = tmp('state'), wt = path.join(tmp('wt'), 'b');
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'README.md', 'r\n', 'init');
  g(repo, 'worktree', 'add', '-q', '-b', 'fix/b', wt);
  const b = commit(wt, 'b.md', 'b\n', 'fix(b): docs b');
  g(repo, 'update-ref', 'refs/remotes/origin/fix/b', b);
  const p = { name: 't', root: repo, state, lane_defaults: {}, deliverables: {}, policy: {} };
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
