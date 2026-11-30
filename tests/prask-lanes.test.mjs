// RM-b-69 S3: the lane of a dropped deliverable ends (one rule: a deliverable ended when it landed or was dropped) - no push, no
// MERGE run, the path reads `dropped`, the row `dropped: <why>` (never To land), archived at its day with its worktree and branch
// kept; a dropped deliverable beside newer open work is as if it were not there; new commits after the drop are new work. Split
// from tests/prask.test.mjs: these temp-repo lane cases (bare origin, worktrees, pushes) alone outrun one file's time limit there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { tickPaths } from '../engine/lib/lanepaths.mjs';
import { tickLanes, laneHooks, lanePathsFile, pathWords } from '../engine/lib/lifecycle.mjs';
import { lanesView, boardOf, prStep } from '../engine/lib/lanes.mjs';
import { deliverablesView } from '../engine/lib/deliverables.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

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
