// run-closure S1: the per-run git facts (branches.mjs scanRuns / refreshBranches' `runs` section) over a synthetic repo, and the start
// commit a run launch records (runs.mjs). Temp dirs only (mkTmp), no live state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { scanRuns, refreshBranches, readBranches, gitA, runsToScan } from '../engine/lib/branches.mjs';
import { startRun } from '../engine/lib/runs.mjs';
import { runClosure } from '../engine/lib/closure.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const GENV = { ...process.env, GIT_AUTHOR_NAME: 'ann', GIT_AUTHOR_EMAIL: 'a@t', GIT_COMMITTER_NAME: 'ann', GIT_COMMITTER_EMAIL: 'a@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg, date) => {
  fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file);
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', msg], { env: { ...GENV, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) }, stdio: 'ignore', windowsHide: true });
  return g(repo, 'rev-parse', 'HEAD');
};
const run = (id, base, head, o = {}) => ({ id, kind: 'run', state: 'exited', updated: new Date().toISOString(), data: { lane: o.lane ?? id.toLowerCase(), ...(base ? { base } : {}) }, end: { outcome: 'stopped', head, branch: o.branch }, history: [] });

// main c0; norn/a (2 commits) merged by a PR merge commit; norn/s squash-landed (its patch cherry-picked onto main); norn/g deleted
// after its commit (the commit on no branch); norn/o unmerged; norn/f fast-forwarded into main
function setup() {
  const root = mkTmp('clscan-'), repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  const c0 = commit(repo, 'r.txt', 'root\n', 'root');
  g(repo, 'checkout', '-q', '-b', 'norn/a'); commit(repo, 'a1.txt', 'a1\n', 'feat: a1'); const a2 = commit(repo, 'a2.txt', 'a2\n', 'feat: a2');
  g(repo, 'checkout', '-q', 'main');
  execFileSync('git', ['-C', repo, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #5 from x/norn/a', 'norn/a'], { env: { ...GENV, GIT_AUTHOR_DATE: '2026-11-25T10:00:00Z', GIT_COMMITTER_DATE: '2026-11-25T10:00:00Z' }, stdio: 'ignore', windowsHide: true });
  const took = g(repo, 'rev-parse', 'HEAD');
  const sBase = took;
  g(repo, 'checkout', '-q', '-b', 'norn/s'); const s1 = commit(repo, 's.txt', 's\n', 'feat: s'); g(repo, 'checkout', '-q', 'main');
  commit(repo, 'm.txt', 'm\n', 'main moves'); g(repo, 'cherry-pick', s1);
  const gBase = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'checkout', '-q', '-b', 'norn/g'); const g1 = commit(repo, 'g.txt', 'g\n', 'feat: g'); g(repo, 'checkout', '-q', 'main'); g(repo, 'branch', '-q', '-D', 'norn/g');
  g(repo, 'checkout', '-q', '-b', 'norn/o'); const o1 = commit(repo, 'o.txt', 'o\n', 'feat: o'); g(repo, 'checkout', '-q', 'main');
  const fBase = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'checkout', '-q', '-b', 'norn/f'); const f1 = commit(repo, 'f.txt', 'f\n', 'feat: f', '2026-11-28T08:00:00Z'); g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--ff-only', 'norn/f');
  const main = g(repo, 'rev-parse', 'HEAD');
  const runs = [run('RUN-1', c0, a2, { branch: 'norn/a' }), run('RUN-2', sBase, s1, { branch: 'norn/s' }), run('RUN-3', gBase, g1, { branch: 'norn/g' }), run('RUN-4', main, main),
    run('RUN-5', gBase, o1, { branch: 'norn/o' }), run('RUN-6', fBase, f1, { branch: 'norn/f' }), run('RUN-7', null, o1)];
  return { root, repo, main, took, runs };
}

test('scanRuns: an ancestor merge (took = the PR merge commit, its date and number), a squash found by git cherry, a commit on no branch, a run with no commits, no base', async () => {
  const f = setup();
  const memo = {}, R = await scanRuns(f.repo, f.runs, { main_sha: f.main, memo });
  assert.deepEqual(R['RUN-1'], { own: 2, on_main: 'yes', how: 'on main', took: { sha: f.took, at: '2026-11-25T10:00:00.000Z', pr: 5 }, reachable: true });
  assert.equal(R['RUN-2'].on_main, 'yes'); assert.equal(R['RUN-2'].how, 'patches on main'); assert.equal(R['RUN-2'].own, 1);
  assert.deepEqual([R['RUN-3'].on_main, R['RUN-3'].reachable, R['RUN-3'].own], ['gone', false, 1]);
  assert.deepEqual(R['RUN-4'], { own: 0, on_main: 'none', how: null, took: null, reachable: true });
  assert.deepEqual([R['RUN-5'].on_main, R['RUN-5'].reachable, R['RUN-5'].own], ['no', true, 1]);
  assert.equal(R['RUN-6'].took.sha, f.runs[5].end.head, 'a fast-forward: main took the head itself'); assert.equal(R['RUN-6'].took.at, '2026-11-28T08:00:00.000Z');
  assert.deepEqual(R['RUN-7'], { own: null, on_main: 'unknown', how: null, took: null, reachable: null });
  // the closure reads them: reset away = lost, 0 commits = made no commit
  const items = Object.fromEntries(f.runs.map(r => [r.id, { ...r, review: { refs: ['DEC-1'] } }]));
  const c = id => runClosure(items[id], { items, facts: { at: new Date().toISOString(), worktrees: [], runs: R } });
  assert.equal(c('RUN-3').state, 'lost'); assert.equal(c('RUN-4').words, 'made no commit'); assert.equal(c('RUN-1').words, '2 commits on main, taken by PR #5');

  // the memo: a second scan asks git nothing (same main); after main moves only the not-on-main answers are asked again
  const calls = [], spy = (args, cwd) => { calls.push(args[0]); return gitA(args, cwd); };
  assert.deepEqual(await scanRuns(f.repo, f.runs, { main_sha: f.main, memo, git: spy }), R);
  assert.equal(calls.length, 0, 'every answer from the memo');
  commit(f.repo, 'n.txt', 'n\n', 'main moves again'); const m2 = g(f.repo, 'rev-parse', 'HEAD');
  const R2 = await scanRuns(f.repo, f.runs, { main_sha: m2, memo, git: spy });
  assert.equal(calls.filter(x => x === 'rev-list').length, 2, 'RUN-3 and RUN-5 asked again, the on-main answers kept for good: ' + calls.join(' '));
  assert.deepEqual(R2['RUN-1'], R['RUN-1']); assert.equal(R2['RUN-5'].on_main, 'no');
});

test('refreshBranches writes the runs section from the records (ended runs of the last 30 days, or of a lane not archived)', async () => {
  const f = setup(), state = path.join(f.root, 'state');
  fs.mkdirSync(state);
  const project = { name: 'p', root: f.repo, state, file: path.join(f.root, 'project.json'), deliverables: { repo: f.repo } };
  for (const r of f.runs.slice(0, 2)) {
    const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: r.data.lane, base: r.data.base } }).id;
    record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', head: r.end.head, branch: r.end.branch } });
  }
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'live' } });   // running: not scanned
  const c = await refreshBranches(project, { gh: null });
  assert.equal(c.error, undefined);
  assert.deepEqual(Object.keys(readBranches(state).runs).sort(), ['RUN-1', 'RUN-2']);
  assert.equal(readBranches(state).runs['RUN-1'].took.pr, 5);
  assert.ok(Array.isArray(c.refs) && Array.isArray(c.worktrees), 'every other key as before');
  // the 30-day window, and a lane not archived keeps an older run
  const old = { ...f.runs[4], updated: '2026-09-01T00:00:00Z', data: { lane: 'o' } };
  assert.deepEqual(runsToScan({ [old.id]: old }, { now: Date.parse('2026-11-30T00:00:00Z') }), []);
  assert.equal(runsToScan({ [old.id]: old, 'L:o': { id: 'L:o', kind: 'lane', state: 'active', data: { name: 'o' } } }, { now: Date.parse('2026-11-30T00:00:00Z') }).length, 1);
});

test('a run start records its worktree HEAD as data.base; no git worktree = no base', async () => {
  const t = mkTmp('clbase-'), repo = path.join(t, 'repo'), plain = path.join(t, 'plain'), st = path.join(t, 'state', 'demo'), locks = path.join(t, 'state', 'locks');
  for (const d of [repo, plain, st, locks]) fs.mkdirSync(d, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  const head = commit(repo, 'r.txt', 'root\n', 'root');
  const brief = path.join(t, 'b.md');
  fs.writeFileSync(brief, 'mode: done\n');
  const go = wt => startRun({ state: st, locksDir: locks, executor: 'fake', lane: path.basename(wt), worktree: wt, notes: path.join(t, `${path.basename(wt)}.md`), brief, hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, budget: {}, tick: null }).run;
  const a = go(repo), b = go(plain);
  assert.equal(loadState(st).items[a].data.base, head);
  assert.equal('base' in loadState(st).items[b].data, false);
  for (const id of [a, b]) for (let i = 0; i < 400 && !settled(loadState(st).items[id]); i++) await new Promise(r => setTimeout(r, 50));
});

// RM-b-87 S7: a merge-queue MERGE run works in a scratch folder on no branch; its end commit merges main into the lane (no branch holds
// it, by design). A: the lane is merged, so every non-merge commit of base..head is an ancestor of main (git cherry prints nothing).
// B: the lane is not merged, its commits sit on the lane's branch under other ids. C: the same, but no branch holds them (a real loss).
function mergeRuns() {
  const root = mkTmp('clmq-'), repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  const c0 = commit(repo, 'r.txt', 'root\n', 'root');
  // A: lane a (2 commits) merged by a PR; then main moves; the merge run starts on the lane tip and merges main in
  g(repo, 'checkout', '-q', '-b', 'norn/b/a'); commit(repo, 'a1.txt', 'a1\n', 'feat: a1'); const a2 = commit(repo, 'a2.txt', 'a2\n', 'feat: a2');
  g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #7 from x/norn/b/a', 'norn/b/a'); commit(repo, 'm1.txt', 'm1\n', 'main moves');
  g(repo, 'checkout', '-q', '--detach', a2); g(repo, 'merge', '-q', '--no-ff', '-m', 'merge main into a', 'main'); const aHead = g(repo, 'rev-parse', 'HEAD');
  // B and C: a run's two commits on a detached head off main, main merged in after main moved; B's lane branch holds them cherry-picked
  const lane = (name, keep) => {
    g(repo, 'checkout', '-q', '--detach', 'main'); const base = g(repo, 'rev-parse', 'HEAD');
    const r1 = commit(repo, `${name}1.txt`, `${name}1\n`, `feat: ${name}1`), r2 = commit(repo, `${name}2.txt`, `${name}2\n`, `feat: ${name}2`);
    g(repo, 'checkout', '-q', 'main'); commit(repo, `m${name}.txt`, 'm\n', `main moves past ${name}`);
    g(repo, 'checkout', '-q', '--detach', r2); g(repo, 'merge', '-q', '--no-ff', '-m', `merge main into ${name}`, 'main'); const head = g(repo, 'rev-parse', 'HEAD');
    g(repo, 'checkout', '-q', '-b', `norn/b/${name}`, base);
    if (keep) { commit(repo, 'other.txt', 'o\n', 'chore: an earlier commit of the lane'); g(repo, 'cherry-pick', r1, r2); }
    g(repo, 'checkout', '-q', 'main');
    return { base, head };
  };
  const B = lane('q', true), C = lane('z', false);
  const main = g(repo, 'rev-parse', 'HEAD');
  const refs = ['norn/b/a', 'norn/b/q', 'norn/b/z'].map(n => ({ name: n, local: { sha: g(repo, 'rev-parse', n) }, remote: null }));
  const runs = [run('RUN-547', c0, aHead, { lane: 'a' }), run('RUN-466', a2, aHead, { lane: 'a' }), run('RUN-555', B.base, B.head, { lane: 'q' }), run('RUN-9', C.base, C.head, { lane: 'z' })];
  return { repo, main, refs, runs, lanes: { a: 'norn/b/a', q: 'norn/b/q', z: 'norn/b/z' } };
}

test('scanRuns: a merge run whose own commits are all on main reads on main, one whose patches its lane branch holds reads not on main, a real loss stays gone', async () => {
  const f = mergeRuns(), memo = {}, calls = [], spy = (args, cwd) => { calls.push(args.join(' ')); return gitA(args, cwd); };
  const R = await scanRuns(f.repo, f.runs, { main_sha: f.main, memo, lanes: f.lanes, refs: f.refs, git: spy });
  for (const id of ['RUN-547', 'RUN-466']) assert.deepEqual([R[id].on_main, R[id].how], ['yes', 'patches on main'], id);
  assert.deepEqual([R['RUN-555'].on_main, R['RUN-555'].held, R['RUN-555'].own], ['no', 'norn/b/q', 4]);
  assert.deepEqual([R['RUN-9'].on_main, R['RUN-9'].reachable], ['gone', false]);
  // the lane branch first, then the branches whose name holds the lane's name: one extra cherry per candidate, never a walk over every ref
  assert.deepEqual(calls.filter(c => c.startsWith('cherry ') && !c.startsWith(`cherry ${f.main}`)).map(c => c.split(' ')[1]), [f.refs[1].local.sha, f.refs[2].local.sha]);
  // the closure reads them: closed, carried or off-main, lost
  const items = Object.fromEntries(f.runs.map(r => [r.id, { ...r, review: { refs: ['DEC-1'] } }]));
  const c = id => runClosure(items[id], { items, facts: { at: new Date().toISOString(), worktrees: [], runs: R } });
  assert.equal(c('RUN-547').state, 'closed'); assert.equal(c('RUN-555').state, 'off-main'); assert.equal(c('RUN-9').state, 'lost');
  // a `gone` an older rule left in the memo is asked again on the same main; this rule's own answers are kept
  const old = { ...memo.runs[`${f.runs[2].data.base} ${f.runs[2].end.head}`] }; memo.runs[`${f.runs[2].data.base} ${f.runs[2].end.head}`] = { v: { ...old.v, on_main: 'gone' }, main: f.main };
  calls.length = 0;
  const R2 = await scanRuns(f.repo, f.runs, { main_sha: f.main, memo, lanes: f.lanes, refs: f.refs, git: spy });
  assert.equal(R2['RUN-555'].on_main, 'no'); assert.equal(calls.filter(c => c.startsWith('rev-list')).length, 1, calls.join(' | '));
});
