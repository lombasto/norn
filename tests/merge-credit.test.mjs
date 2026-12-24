// merge-credit MC1 (RM-b-120): a lane whose work reaches main by any route of ancestry counts as merged. A real repo (a main, a lane
// branch norn/x), the lane record and run records as the launcher writes them (no deliverable, no merge record of Norn), the branches
// scan as the tick's refresh writes it; then the three readings: (R) the roadmap item (the stage's state, the stuck fold), (D) the
// digest's rows for the lane, (S) the run's closure (`norn runs`) and the lane's state line. The rows land the lane tip by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState, recordsFile, copyFile } from '../engine/lib/records.mjs';
import { world, derive } from '../engine/lib/roadmap.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { refreshBranches, readBranches } from '../engine/lib/branches.mjs';
import { runClosure } from '../engine/lib/closure.mjs';
import { laneWorld, lanesState, stateLine } from '../engine/lib/lanestate.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const T0 = Date.now() - 2 * 864e5, at = min => () => new Date(T0 + min * 60000);
// a repo on main (one commit), the state (home b) with lane x on norn/x; work(min, outcome, { commit, away }) = one run of stage S<n> on the
// lane branch, recorded here or (away: a home id) in that home's state and joined as its copy (records.mjs copyItems), linked to the item
function box() {
  const root = mkTmp('merge-credit-'), repo = path.join(root, 'repo'), state = path.join(root, 'state');
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); g(repo, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(repo, 'base.txt'), 'base\n'); g(repo, 'add', '.'); g(repo, 'commit', '-q', '-m', 'base'); g(repo, 'branch', 'norn/x');
  fs.writeFileSync(path.join(state, 'home.json'), JSON.stringify({ id: 'b' }));
  record(state, { kind: 'lane', ev: 'create', id: 'L:x', by: 'controller', data: { name: 'x', branch: 'norn/x' } }, { views: false, now: at(0) });
  const project = { name: 'p', root: repo, state, deliverables: { repo } };
  let n = 0; const links = [], homes = {};
  const homeDir = h => { if (!homes[h]) { homes[h] = path.join(root, `home-${h}`); fs.mkdirSync(homes[h]); fs.writeFileSync(path.join(homes[h], 'home.json'), JSON.stringify({ id: h })); } return homes[h]; };
  const work = (min, outcome, { commit = true, away = null } = {}) => {
    const stage = `S${++n}`, base = g(repo, 'rev-parse', 'main');
    g(repo, 'checkout', '-q', 'norn/x'); g(repo, 'merge', '-q', '--ff-only', 'main');
    if (commit) { fs.writeFileSync(path.join(repo, `${stage}.txt`), `${stage}\n`); g(repo, 'add', '.'); g(repo, 'commit', '-q', '-m', `feat: ${stage}`); }
    const head = g(repo, 'rev-parse', 'HEAD'); g(repo, 'checkout', '-q', 'main');
    const s = away ? homeDir(away) : state, id = record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'x', stage, base, worktree: repo.replace(/\\/g, '/') } }, { views: false, now: at(min) }).id;
    record(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: outcome === 'done' ? 0 : null, outcome, head, branch: 'norn/x' } }, { views: false, now: at(min + 20) });
    if (away) { const c = copyFile(state, away, 'run'); fs.mkdirSync(path.dirname(c), { recursive: true }); fs.copyFileSync(recordsFile(s, 'run'), c); links.push(`run:${id}`); }
    return { id, stage, head };
  };
  const land = (how = '--no-ff') => g(repo, 'merge', '-q', how, ...(how === '--no-ff' ? ['-m', 'merge norn/x by hand'] : []), 'norn/x');
  const read = async () => {
    await refreshBranches(project, { gh: null });   // the tick's detached scan: the per-run facts every page reads
    const now = Date.now(), items = loadState(state).items, runs = Object.values(items).filter(i => i.kind === 'run');
    const node = { id: 'RM-1', kind: 'item', title: 'x', note: '', links: ['lane:x', ...links], stages: Array.from({ length: n }, (_, i) => `S${i + 1} build`), horizon: null, caveat: null, legacy: null, state: 'open', dropped: null };
    const R = derive(node, world({ stateDir: state, project, now })), D = digest(state, project, { now }).sections;
    const facts = readBranches(state), lane = lanesState(laneWorld(state, { now })).find(s => s.lane === 'x');
    return { R, D, closure: Object.fromEntries(runs.map(r => [r.id, runClosure(r, { items, facts, now })])), line: lane ? stateLine(lane) : null };
  };
  return { repo, state, work, land, read, archive: () => record(state, { kind: 'lane', ev: 'archive', id: 'L:b/x', by: 'owner', data: { override: 'its work is on main' } }, { views: false, now: at(30) }) };
}
const lane = (D, k) => (D[k] || []).filter(r => r.lane === 'x').map(r => r.id);
// each surface is read on its own and the row names every surface that is red (step 1's table is this list)
const surfaces = (x, checks) => { const red = Object.entries(checks).flatMap(([k, f]) => { try { f(x); return []; } catch (e) { return [`${k}: ${String(e.message).split('\n')[0]}`]; } }); assert.deepEqual(red, []); };
const closed = (x, r) => { assert.equal(x.closure[r.id].state, 'closed', x.closure[r.id].words); assert.match(x.closure[r.id].words, /on main/); };
const merged = (x, r) => surfaces(x, {
  R: ({ R }) => { assert.equal(R.stages[0].state, 'done'); assert.ok(R.stuck.last_merge, 'no merge credited'); assert.equal(R.stuck.runs, 0); },
  D: ({ D }) => assert.deepEqual([lane(D, 'finished'), lane(D, 'ended')], [[], []]),
  'S runs': x => closed(x, r),
  'S lane': x => { assert.match(x.line, /landed|on main/, x.line); assert.doesNotMatch(x.line, /not on main|review/, x.line); } });

test('(a) a DONE run with commits, its tip merged into main by hand (--no-ff): credited as a merge in R, not "not on main" in D and S', async () => {
  const b = box(), r = b.work(10, 'done');
  b.land('--no-ff');
  merged(await b.read(), r);
});

test('(b) the same, landed by a fast-forward of main to the lane tip', async () => {
  const b = box(), r = b.work(10, 'done');
  b.land('--ff-only');
  merged(await b.read(), r);
});

test('(c) a no-result run with commits, its tip merged into main by hand: landed in R (the stage done, the stuck count starts again), no bad end waiting in D, landed in S', async () => {
  const b = box(), r = b.work(10, 'no-result');
  b.land('--no-ff');
  const x = await b.read();
  merged(x, r);
  assert.equal(x.R.stages[0].settled?.how, `${r.head.slice(0, 8)} on main`);
});

test('(d) guard: a no-result run with commits NOT on main is landed nowhere and counts as a round of the stuck fold', async () => {
  const b = box(), r = b.work(10, 'no-result');
  surfaces(await b.read(), {
    R: ({ R }) => { assert.deepEqual([R.stages[0].state, R.stages[0].settled], ['no-result', undefined]); assert.deepEqual([R.stuck.runs, R.stuck.last_merge], [1, null]); },
    D: ({ D }) => assert.deepEqual(lane(D, 'ended'), [r.id]),
    'S runs': x => assert.notEqual(x.closure[r.id].state, 'closed'), 'S lane': x => assert.doesNotMatch(x.line, /landed|on main \(/, x.line) });
});

test('(e) pin: a no-result run that made no commit (its head = its base, on main) is not landed', async () => {
  const b = box(), r = b.work(10, 'no-result', { commit: false });
  surfaces(await b.read(), {
    R: ({ R }) => { assert.deepEqual([R.stages[0].state, R.stages[0].settled, R.stuck.last_merge], ['no-result', undefined, null]); },
    D: ({ D }) => assert.deepEqual(lane(D, 'ended'), [r.id]),
    'S runs': x => assert.equal(x.closure[r.id].own.on_main, 'none'), 'S lane': x => assert.doesNotMatch(x.line, /landed/, x.line) });
});

test('(f) ten no-result runs of one item in a row, each landed by hand: the item does not read STUCK', async () => {
  const b = box(), rs = [];
  for (let i = 0; i < 10; i++) { rs.push(b.work(10 + i * 60, 'no-result')); b.land('--no-ff'); }
  surfaces(await b.read(), {
    R: ({ R }) => { assert.deepEqual(R.stages.map(s => s.state), Array(10).fill('done')); assert.equal(R.stuck.flag, null, JSON.stringify(R.stuck.flag)); assert.equal(R.stuck.runs, 0); },
    D: ({ D }) => assert.deepEqual(lane(D, 'ended'), []),
    'S runs': x => assert.deepEqual(rs.map(r => x.closure[r.id].state), Array(10).fill('closed')),
    'S lane': x => { assert.match(x.line, /landed|on main/, x.line); assert.doesNotMatch(x.line, /review/, x.line); } });
});

// MC1-r2: a run the scan has no line for (another home's; ended past the scan's window on an archived lane) - its end head on main, asked
// through the world's ancestry batch, lands it; no line in the scan never reads "not landed" by itself
const noLine = (x, b, r) => assert.equal(readBranches(b.state).runs?.[r.id], undefined, 'the scan has a line for it');
const landedR = ({ R }, r) => { assert.deepEqual([R.stages[0].state, R.stages[0].settled?.how], ['done', `${r.head.slice(0, 8)} on main`]); assert.equal(R.progress.done, R.progress.total); };
const notLanded = ({ R }) => { assert.deepEqual([R.stages[0].state, R.stages[0].settled], ['stopped', undefined]); assert.ok(R.progress.done < R.progress.total); };

test('(g) a run of another home (no line in this home\'s scan), ended stopped, with commits, its end head on main: its stage reads done and landed in R', async () => {
  const b = box(), r = b.work(10, 'stopped', { away: 'z' });
  b.land('--no-ff');
  const x = await b.read(); assert.match(r.id, /^RUN-z-/); noLine(x, b, r); landedR(x, r);
});

test('(h) a stopped run that ended 31 days ago on an archived lane (no scan line), its end head on main: landed in R', async () => {
  const b = box(), r = b.work(-29 * 1440 - 60, 'stopped');
  b.land('--no-ff'); b.archive();
  const x = await b.read(); noLine(x, b, r); landedR(x, r);
});

test('(i) guard: as (g), its end head NOT on main: not landed', async () => {
  const b = box(), r = b.work(10, 'stopped', { away: 'z' });
  const x = await b.read(); noLine(x, b, r); notLanded(x);
});

test('(j) pin: as (g), the run made no commit of its own (its head is its base, on main): not landed', async () => {
  const b = box(), r = b.work(10, 'stopped', { away: 'z', commit: false });
  b.land('--no-ff');
  const x = await b.read(); noLine(x, b, r); notLanded(x);
});
