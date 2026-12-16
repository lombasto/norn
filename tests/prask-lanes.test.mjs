// RM-b-69 S3: the lane of a dropped deliverable ends (one rule: a deliverable ended when it landed or was dropped) - no push, no
// MERGE run, the path reads `dropped`, the row's PR track `dropped`, the lane Finished for your Archive (RM-a-87 S3a: the tick archives
// no dropped work) with its worktree and branch kept (what the row says of it: tests/lane-state.test.mjs); a dropped deliverable beside
// newer open work is as if it were not there; new commits after the drop are new work. Split
// from tests/prask.test.mjs: these temp-repo lane cases (bare origin, worktrees, pushes) alone outrun one file's time limit there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { tickPaths } from '../engine/lib/lanepaths.mjs';
import { tickLanes } from '../engine/lib/lifecycle.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneWorld, lanesState, lanePathsFile } from '../engine/lib/lanestate.mjs';
import { latchMerged } from '../engine/lib/deliverables.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { queuedRun } from './helpers/run-result.mjs';

const tmp = p => mkTmp('meta-prask-' + p + '-');
test.after(cleanTmp);
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
const NOW = Date.parse('2026-11-08T12:00:00Z');
const at = h => new Date(NOW + h * 3600e3);
const fwd = p => p.replace(/\\/g, '/');

// ---------- the lane fixture ----------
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
  const cli = args => { calls.push(args); if (args[0] === 'merge-brief') return { code: 0, out: 'merge-brief -> x', stdout: 'merge-brief -> x' };
    assert.ok(args.includes('--json'));
    return queuedRun(rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: args[args.indexOf('--lane') + 1], stage: 'MERGE', queued: true } }).id); };
  const wt = branch => { const w = path.join(t, 'wt-' + branch.replace(/\W/g, '-')); g(repo, 'worktree', 'add', '-q', '-b', branch, w); return w; };
  const lane = name => rec({ kind: 'lane', ev: 'create', id: `L:${name}`, by: 'owner', data: { name } }, -40);
  // Keep an unpublished attempt on its own ref when reusing the branch name for independent work.
  const restart = (w, branch) => { g(w, 'branch', '-m', branch + '-dropped'); g(w, 'checkout', '-q', '-b', branch, 'main'); };
  const done = (name, w, branch, h, { dlv = true, push = true } = {}) => {
    const tip = commit(w, `${name}${h}.md`, `${h}\n`, `feat: ${name} ${h}`);
    if (push) g(w, 'push', '-q', 'origin', branch);
    const run = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: name, worktree: fwd(w) } }, h - 1).id;
    rec({ kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', branch, head: tip } }, h);
    const id = dlv ? rec({ kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(repo), branch, tip, lane: name, run, delivers: `${name} ${h}`, done_utc: at(h).toISOString() } }, h).id : null;
    return { run, tip, id };
  };
  const drop = (id, why, h) => rec({ kind: 'deliverable', ev: 'drop', id, by: 'owner', data: { why } }, h);
  const paths = () => JSON.parse(fs.readFileSync(lanePathsFile(state), 'utf8')).paths;
  const tick = (h = 0) => tickPaths(state, { project, now: NOW + h * 3600e3, cli });
  // the Lanes row's PR track: laneRows over the state dir's world, the track its delivery fact carries (null: no delivery fact)
  const track = (name, ms = NOW) => laneRows(laneWorld(state, { now: ms }), { all: true }).find(x => x.name === name).said.find(f => f.key === 'delivery')?.track ?? null;
  // the lane's one answer (lanestate.mjs) as [state, reason, who, acts]
  const stateOf = (name, ms = NOW) => { const s = lanesState(laneWorld(state, { now: ms })).find(x => x.lane === name); return [s.state, s.reason, s.who, s.acts]; };
  // branches.json in the scan's shape (branches.mjs scanRuns; tests/helpers/lane-fixture.mjs b.git), read at hour h: finished needs it after the run's end
  const scan = (h, runs, worktrees) => fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ at: at(h).toISOString(), runs, refs: [], worktrees: worktrees.map(w => ({ path: fwd(w), dirty: 0 })) }));
  return { repo, state, project, calls, wt, lane, done, drop, restart, paths, tick, track, stateOf, scan };
}

test('S3 (a): a lane whose only deliverable is dropped ends - no push, no MERGE run, path and PR track dropped; Finished for your Archive, worktree and branch kept', () => {
  const f = laneFix(), w = f.wt('lane/x'); f.lane('x');
  const a = f.done('x', w, 'lane/x', -30);
  f.drop(a.id, 'not wanted', -2);
  assert.deepEqual(f.tick(), [], 'nothing pushed, staged or at risk');
  assert.deepEqual(f.calls, [], 'no merge brief, no MERGE run');
  // the path row: its why is where the one landing rule puts the run's work (lanestate.mjs workByRecords)
  assert.deepEqual(f.paths().x, { lane: 'x', run: a.run, branch: 'lane/x', tip: a.tip, since: at(-30).toISOString().replace('.000Z', 'Z'), state: 'dropped', why: 'dropped - not wanted (kept on branch lane/x)' });
  // what the page says of the lane is its state: the records alone leave its worktree unchecked; the scan read after the run's end finishes it
  const dropped = 'dropped - not wanted (kept on branch lane/x)';
  assert.deepEqual(f.stateOf('x'), ['idle', `Idle: ${dropped}; its worktree is not checked yet (no git facts read)`, 'Norn (the next scan)', []]);
  f.scan(0, { [a.run]: { own: 1, on_main: 'no', how: null, took: null, reachable: true } }, [w]);
  assert.deepEqual(f.stateOf('x'), ['finished', `Finished: ${dropped}`, 'you', ['archive']]);
  assert.deepEqual(f.tick(1), [], 'the next tick: the same, silent');
  assert.equal(f.track('x')?.step, 'dropped', 'the PR track: dropped, never PR');
  // dropped work has no rule of the tick: never archived by it, at any day - the lane waits for your Archive
  for (const days of [5, 8]) assert.deepEqual(tickLanes(f.state, { project: f.project, now: NOW + days * D }), [], `day ${days}`);
  assert.equal(loadState(f.state).items['L:x'].state, 'active');
  record(f.state, { kind: 'lane', ev: 'archive', id: 'L:x', by: 'owner', data: { why: 'dropped: not wanted' } }, { views: false, now: () => at(9 * 24) });
  assert.equal(loadState(f.state).items['L:x'].state, 'archived', 'your Archive passes the guard: nothing of it is off main but the work you dropped');
  assert.ok(fs.existsSync(w), 'the worktree of dropped commits stays');
  assert.equal(g(f.repo, 'rev-parse', 'refs/heads/lane/x'), a.tip, 'its branch stays');
});

test('S3 (b): a dropped deliverable beside newer open work (same branch, another branch) reads as if it were not there; the lane archives once the open one lands', () => {
  const f = laneFix();
  const ws = f.wt('lane/s'); f.lane('s');
  const a = f.done('s', ws, 'lane/s', -30, { push: false }); f.drop(a.id, 'old try', -20);
  f.restart(ws, 'lane/s'); const b = f.done('s', ws, 'lane/s', -10);
  const w1 = f.wt('lane/o1'), w2 = f.wt('lane/o2'); f.lane('o');
  const c = f.done('o', w1, 'lane/o1', -30); f.drop(c.id, 'wrong way', -20); const d = f.done('o', w2, 'lane/o2', -10);
  assert.deepEqual(f.tick(), []); assert.deepEqual(f.calls, []);
  const p = f.paths();
  assert.deepEqual([p.s.state, p.s.dlv, p.o.state, p.o.dlv], ['pr', b.id, 'pr', d.id]);
  // the track is the newest run's own deliverable (b, d: no PR yet), never the dropped one of the run before
  for (const n of ['s', 'o']) assert.equal(f.track(n)?.step, 'done', n);
  assert.notEqual(a.id, b.id, 'the new work on the dropped branch is a deliverable of its own');
  for (const br of ['lane/s', 'lane/o2']) g(f.repo, 'merge', '-q', '--no-ff', '-m', `merge ${br}`, br);
  assert.deepEqual(f.tick(1), []);
  // on main by a merge of its own: no path left to walk - an on-main row at the open work's tip (tick-limit M1: carried, so the next tick asks
  // git nothing of it), never the dropped work's; its readers (lanes.mjs mergeq line: state pr; lanestate: the file's at) see it as no row
  const q = f.paths();
  assert.deepEqual([q.s?.state, q.s?.tip, q.o?.state, q.o?.branch, q.o?.tip], ['on-main', b.tip, 'on-main', 'lane/o2', d.tip], 'on main by a merge of its own: no path left to walk');
  // the tick latches the merges git sees (deliverables.mjs latchMerged) and the scan reads the lanes after their runs' end: each lane is
  // Finished on its open work's landing - the dropped deliverable before it is closed, as if it were not there - and archives at its day
  latchMerged(f.state, { project: f.project, now: () => at(1) });
  f.scan(1.5, {}, [ws, w2]);
  const fin = x => `Finished: ${x.run} landed on main (merge ${x.tip.slice(0, 7)})`;
  assert.deepEqual([f.stateOf('s', NOW + 2 * 3600e3), f.stateOf('o', NOW + 2 * 3600e3)], [['finished', fin(b), 'Norn', ['archive']], ['finished', fin(d), 'Norn', ['archive']]]);
  const out = tickLanes(f.state, { project: f.project, now: NOW + 8 * D });
  assert.deepEqual(out.map(x => [x.id, x.rule, x.why, x.worktree]).sort(), [['L:o', 'finished', `${fin(d)} - by the tick`, 'removed'], ['L:s', 'finished', `${fin(b)} - by the tick`, 'removed']]);
  assert.ok(fs.existsSync(w1), 'the worktree of the dropped branch stays'); assert.equal(g(f.repo, 'rev-parse', 'refs/heads/lane/o1'), c.tip);
});

test('S3 (c): a descendant still carries the drop; independent work on the same branch stages MERGE', () => {
  const f = laneFix(), w = f.wt('lane/n'); f.lane('n');
  const a = f.done('n', w, 'lane/n', -30, { push: false }); f.drop(a.id, 'not wanted', -20);
  f.done('n', w, 'lane/n', -15, { dlv: false, push: false });
  assert.deepEqual(f.tick(), []);
  assert.equal(f.paths().n.state, 'dropped');
  assert.deepEqual(f.calls, []);
  f.restart(w, 'lane/n');
  const n = f.done('n', w, 'lane/n', -10, { dlv: false });
  assert.deepEqual(f.tick().map(x => [x.id, x.act]), [['L:n', 'staged']]);
  assert.deepEqual([f.paths().n.state, f.paths().n.tip], ['staged', n.tip]);
  assert.equal(f.calls.filter(x => x[0] === 'run').length, 1);
});
