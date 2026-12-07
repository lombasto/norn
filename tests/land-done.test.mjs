// land-done S1 (RM-a-115, RM-a-86): a lane's earlier commits land when the lane's last run ended DONE with no commit of its own (it
// closed the work out from that tip), or when a decision rules the stopped run that made them done - and a lane whose last committing
// run STOPPED with neither still does not (Sappers fault 7). Rows on deliverables.mjs landableRun, the one rule the tick's path to main
// (lanepaths.mjs tickPaths), the merge queue's landing (landing.mjs) and followerPrs read, and one through the tick's push itself.
// A decision names the run it rules on by its data.on_runs (`norn rec decision --on-runs`), or the run's review cites it (data.refs, as
// DEC-a-778 was); its choice counts the tip done in words ("done at <sha>"). Temp state dirs and a temp repo with a bare origin; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { landableRun } from '../engine/lib/deliverables.mjs';
import { tickPaths } from '../engine/lib/lanepaths.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const M = '0'.repeat(40), A = 'a'.repeat(40), B = 'b'.repeat(40);
const state = n => { const d = path.join(mkTmp(`ld-${n}-`), 'state', 'p'); fs.mkdirSync(d, { recursive: true }); return d; };
const rec = (s, ev) => record(s, ev, { views: false });
// one worker run of lane l: started at base, ended outcome at head (resume_of: the hand-off it resumes)
const run = (s, base, outcome, head, extra = {}) => { const id = rec(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'l', stage: 'S1', ...(base ? { base } : {}), ...extra } }).id;
  rec(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, branch: 'norn/l', head } }); return id; };
const decide = (s, choice, data = {}) => rec(s, { kind: 'decision', ev: 'create', by: 'checkin', data: { lane: 'l', question: 'S1 stopped: resume, or count done?', choice, why: 'w', ...data } }).id;
const cite = (s, runId, dec) => rec(s, { kind: 'run', ev: 'review', id: runId, by: 'checkin', data: { refs: [dec] } });
const lr = s => { const items = Object.values(loadState(s).items); return landableRun(items.filter(i => i.kind === 'run'), items.filter(i => i.kind === 'decision')); };
const lands = (got, runId, tip) => { assert.equal(got.why, undefined, got.why); assert.equal(got.run.id, runId); assert.equal(got.tip, tip); };

test('RM-a-115: A DONE with a commit, B stopped with a commit, C DONE with no commit started at B\'s tip - the lane\'s tip lands as C\'s close-out', () => {
  const s = state('close'); run(s, M, 'done', A); run(s, A, 'stopped', B);
  assert.match(lr(s).why, /ended stopped/, 'before the close-out: B\'s commits are stopped work');
  const c = run(s, B, 'done', B); lands(lr(s), c, B);
});
test('RM-a-115: the close-out lands whichever run it resumes - a no-commit DONE resume of the stopped run is that run\'s own end', () => {
  const s = state('resume'); run(s, M, 'done', A); const b = run(s, A, 'stopped', B), c = run(s, B, 'done', B, { resume_of: b });
  lands(lr(s), c, B);
});
test('RM-a-86: a stopped run\'s commits land on a decision that names the run in its data.on_runs and counts its tip done', () => {
  const s = state('on-runs'); run(s, M, 'done', A); const b = run(s, A, 'stopped', B);
  const d = decide(s, `S1 counts done at ${B.slice(0, 8)}, no re-run`, { on_runs: [b] }), got = lr(s);
  lands(got, b, B); assert.equal(got.ruling, d);
});
test('RM-a-86: the decision may name the hand-off the stopped run resumes (one piece of work), or be cited by the run\'s review (DEC-a-778\'s shape)', () => {
  const s = state('chain'); run(s, M, 'done', A); const h = run(s, A, 'handoff', A), b = run(s, A, 'stopped', B, { resume_of: h });
  const d = decide(s, `S1 counts done at ${B.slice(0, 8)}`, { on_runs: [h] }); assert.equal(lr(s).ruling, d); assert.equal(lr(s).run.id, b);
  const s2 = state('cited'); run(s2, M, 'done', A); const b2 = run(s2, A, 'stopped', B), d2 = decide(s2, `S1 counts done at ${B.slice(0, 8)}`);
  assert.match(lr(s2).why, /no ruling counts it done/, 'a decision neither naming the run nor cited by it rules nothing on it');
  cite(s2, b2, d2); assert.equal(lr(s2).ruling, d2); assert.equal(lr(s2).run.id, b2);
});
test('nothing else starts landing: a lane whose last committing run stopped with no close-out and no ruling on it is not landable', () => {
  const s = state('stop'); run(s, M, 'done', A); const b = run(s, A, 'stopped', B);
  assert.match(lr(s).why, new RegExp(`${b}'s, which ended stopped: no later DONE run started at that tip, no ruling counts it done`));
  run(s, A, 'done', B); run(s, null, 'done', B);
  assert.match(lr(s).why, /ended stopped/, 'a no-commit DONE started at another head, or with no recorded start, closes nothing out (Sappers fault 7)');
  const other = run(s, B, 'stopped', B);
  decide(s, `S1 counts done at ${B.slice(0, 8)}`, { on_runs: [other] });
  assert.match(lr(s).why, /ended stopped/, 'a ruling on a run that made no commit rules nothing on the run that made them');
  decide(s, `not done at ${B.slice(0, 8)}: resume S1`, { on_runs: [b] });
  decide(s, `S1 counts done at ${A.slice(0, 8)}`, { on_runs: [b] });
  assert.match(lr(s).why, /ended stopped/, '"not done at", or done at another tip, is no ruling on this tip');
  const d = decide(s, `S1 counts done at ${B.slice(0, 8)}`, { on_runs: [b] });
  rec(s, { kind: 'decision', ev: 'overrule', id: d, by: 'owner', data: { text: 'resume it' } });
  assert.match(lr(s).why, /ended stopped/, 'an overruled decision rules nothing');
});

// the tick's push (lanepaths.mjs tickPaths): RM-a-115's lane-words read "not landable: ... stopped" there. A bare origin, its clone, a lane
// worktree with A's commit (DONE) and B's (stopped), the deliverable A's end recorded; then C ends DONE at B's tip with no commit.
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
function rig(name) {
  const t = mkTmp(`ld-tick-${name}-`), s = path.join(t, 'state', 'p'), origin = path.join(t, 'origin.git'), repo = path.join(t, 'repo'), wt = path.join(t, 'wt'), branch = 'lane/l';
  fs.mkdirSync(s, { recursive: true }); fs.mkdirSync(origin); g(origin, 'init', '-q', '--bare', '-b', 'main');
  fs.mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); g(repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'f'), '0'); g(repo, 'add', 'f'); g(repo, 'commit', '-q', '-m', 'init'); g(repo, 'push', '-q', 'origin', 'main'); g(repo, 'fetch', '-q', 'origin');
  g(repo, 'worktree', 'add', '-q', '-b', branch, wt);
  const commit = n => { fs.writeFileSync(path.join(wt, `${n}.txt`), n); g(wt, 'add', '.'); g(wt, 'commit', '-q', '-m', n); return g(wt, 'rev-parse', 'HEAD'); };
  rec(s, { kind: 'lane', ev: 'create', id: 'L:l', by: 'owner', data: { name: 'l' } });
  const work = (outcome, base, head) => { const id = rec(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'l', stage: 'S1', worktree: wt, base } }).id;
    rec(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, branch, head } }); return id; };
  const m = g(repo, 'rev-parse', 'main'), a = commit('a'), ra = work('done', m, a);
  rec(s, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo, branch, tip: a, lane: 'l', run: ra } });
  const b = commit('b'), rb = work('stopped', a, b);
  const project = { name: 'p', file: path.join(t, 'project.json'), root: repo, state: s, briefs_dir: path.join(t, 'briefs'), deliverables: { repo, main: 'main' } };
  const onOrigin = () => { try { return g(origin, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`); } catch { return null; /* not on origin: git exits 1 */ } };
  return { s, a, b, rb, work, project, onOrigin };
}
test('the tick: a lane whose last run stopped is not pushed; a no-commit DONE close-out at its tip takes that tip to main, one started elsewhere does not', () => {
  const r = rig('close'), T = Date.parse('2026-12-06T10:00:00Z');
  assert.deepEqual(tickPaths(r.s, { project: r.project, now: T }), [], 'the last run stopped: no push');
  assert.equal(r.onOrigin(), null);
  r.work('done', r.a, r.b);
  assert.deepEqual(tickPaths(r.s, { project: r.project, now: T + 1 }).map(x => [x.act, x.note]), [['stuck', `not landable: its commits at ${r.b.slice(0, 7)} are ${r.rb}'s, which ended stopped: no later DONE run started at that tip, no ruling counts it done`]], 'a DONE started at A\'s tip is not B\'s close-out');
  assert.equal(r.onOrigin(), null);
  const c = r.work('done', r.b, r.b);
  assert.deepEqual(tickPaths(r.s, { project: r.project, now: T + 2 }).map(x => [x.act, x.note]), [['pushed', `pushed lane/l ${r.b.slice(0, 7)} (2 commit(s) of ${c})`]]);
  assert.equal(r.onOrigin(), r.b, 'B\'s commits are on their way to main');
});
