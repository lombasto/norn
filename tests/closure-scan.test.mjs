// run-closure S1: the per-run git facts (branches.mjs scanRuns / refreshBranches' `runs` section) over a synthetic repo, and the start
// commit a run launch records (runs.mjs). Temp dirs only (mkTmp), no live state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { scanRuns, refreshBranches, readBranches, gitA, runsToScan, leftHeads } from '../engine/lib/branches.mjs';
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

// 23 December: eleven lanes of another home, paused for weeks, read "home a moves it next" over work main had since November. Their runs are copies here: the early ones hold no
// start commit, and a MERGE run's end commit was never pushed. Such a run is on main by its end commit, or it has no answer: a head on main's own line may be main as it found it
test('refreshBranches also reads the newest run that built on each open lane of another home', async () => {
  const f = setup(), state = path.join(f.root, 'state'), A = path.join(f.root, 'a'), there = path.join(state, 'homes', 'a'), [a2, o1, f1] = [0, 4, 5].map(i => f.runs[i].end.head);
  for (const d of [A, path.join(there, 'copy')]) fs.mkdirSync(d, { recursive: true });
  for (const [d, id] of [[state, 'b'], [A, 'a']]) fs.writeFileSync(path.join(d, 'home.json'), JSON.stringify({ id, bare_home: 'a' }));
  const lane = (ev, name) => record(A, { kind: 'lane', ev, id: `L:a/${name}`, by: 'owner', data: ev === 'create' ? { name } : { why: 'over', override: 'a test' } });
  const ran = (name, stage, head, base) => { const id = record(A, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: name, stage, ...(base ? { base } : {}) } }).id;
    record(A, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', head } }); return id; };
  for (const n of ['landed', 'open', 'plan', 'main', 'over']) lane('create', n);
  const landed = ran('landed', 'S1', a2); ran('landed', 'MERGE', 'f'.repeat(40)); const open = ran('open', 'S1', o1); ran('plan', 'PLAN', f.main, f.main); const onLine = ran('main', 'S1', f1); ran('over', 'S1', a2);
  lane('archive', 'over');
  fs.copyFileSync(path.join(A, 'records.jsonl'), path.join(there, 'records.jsonl')); fs.copyFileSync(path.join(A, 'runs.jsonl'), path.join(there, 'copy', 'runs.jsonl'));
  await refreshBranches({ name: 'p', root: f.repo, state, file: path.join(f.root, 'project.json'), deliverables: { repo: f.repo } }, { gh: null });
  const none = { own: null, on_main: 'unknown', how: null, took: null, reachable: null };
  assert.deepEqual(readBranches(state).runs, { [landed]: { own: null, on_main: 'yes', how: 'on main', took: { sha: f.took, at: '2026-11-25T10:00:00.000Z', pr: 5 }, reachable: true }, [open]: none, [onLine]: none });
});

// a scan line lives 30 days: RM-b-82's stopped stage S3 (its run only took main) would have read done from the day its line went
test('refreshBranches: a run that leaves the window without a commit of its own stays named in `none`, one that made commits does not', async () => {
  const f = setup(), state = path.join(f.root, 'state'), DAY = 864e5, now = Date.now();
  fs.mkdirSync(state);
  const project = { name: 'p', root: f.repo, state, file: path.join(f.root, 'project.json'), deliverables: { repo: f.repo } }, r1 = f.runs[0];
  // RUN-1 made commits; RUN-2 only took main into its branch (its head moved, a merge commit is none of its own); RUN-3 ended where it started
  g(f.repo, 'checkout', '-q', '-b', 'norn/m', r1.data.base); execFileSync('git', ['-C', f.repo, 'merge', '-q', '--no-ff', '-m', 'merge: main into norn/m', 'main'], { env: GENV, stdio: 'ignore', windowsHide: true });
  const took = g(f.repo, 'rev-parse', 'HEAD'); g(f.repo, 'checkout', '-q', 'main');
  for (const [base, head] of [[r1.data.base, r1.end.head], [r1.data.base, took], [f.main, f.main]]) {
    const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'x', base } }).id;
    record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', head } });
  }
  const scan = async t => { await refreshBranches(project, { gh: null, now: t }); const b = readBranches(state); return [Object.keys(b.runs), b.none]; };
  await scan(now);
  const own = readBranches(state).runs;
  assert.deepEqual(['RUN-1', 'RUN-2', 'RUN-3'].map(id => own[id].own), [2, 0, 0]);
  assert.deepEqual((await scan(now + DAY))[1], [], 'in the window: its line says it');
  assert.deepEqual(await scan(now + 31 * DAY), [[], ['RUN-2']], 'past it: only the answer the record alone gets wrong');
  assert.deepEqual(await scan(now + 32 * DAY), [[], ['RUN-2']], 'and it stays');
});

// 22 December: 36 runs killed or swept with no end commit read "not checked against git yet" for good, and their lanes could not be archived
test('leftHeads: a run stopped from outside left the start commit of the next run in its worktree, else that worktree\'s head; scanRuns judges it by that commit and says so', async () => {
  const f = setup(), r = (id, state, base, { wt = 'C:\\wt\\x', head } = {}) => ({ id, kind: 'run', state, updated: new Date().toISOString(), data: { lane: 'x', worktree: wt, base }, ...(head ? { end: { outcome: 'done', head } } : {}), history: [] });
  const its = Object.fromEntries([r('RUN-9', 'killed', 'a1'), r('RUN-10', 'exited', 'b1', { head: 'c1' }), r('RUN-11', 'lost', 'c1'), r('RUN-12', 'running', 'd1', { wt: 'C:/wt/y' }), r('RUN-13', 'killed', 'e1', { wt: 'C:/wt/gone' })].map(x => [x.id, x]));
  assert.deepEqual(leftHeads(its, [{ path: 'C:/wt/x', head: 'f1' }, { path: 'c:/wt/y', head: 'f2' }]), { 'RUN-9': 'b1', 'RUN-11': 'f1' }, 'RUN-10 has its own end commit, RUN-12 runs, nobody can say for RUN-13');
  const [a] = f.runs, killed = { ...a, id: 'RUN-20', state: 'killed', end: undefined }, silent = { ...killed, id: 'RUN-21' };
  const got = await scanRuns(f.repo, [killed, silent], { git: gitA, main_sha: f.main, left: { 'RUN-20': a.end.head } });
  assert.deepEqual([got['RUN-20'].own, got['RUN-20'].on_main, got['RUN-20'].left], [2, 'yes', a.end.head]);
  assert.deepEqual([got['RUN-21'].on_main, 'left' in got['RUN-21']], ['unknown', false]);
  // RUN-b-1187, killed after 4 min, read "77 commits, on main, taken by ca2df814": the next run of its worktree started on main's own line, at the merge of another lane
  const next = await scanRuns(f.repo, [killed, { ...silent, data: { ...killed.data, base: a.end.head } }], { git: gitA, main_sha: f.main, left: { 'RUN-20': f.took, 'RUN-21': f.took } });
  assert.deepEqual([next['RUN-20'].own, next['RUN-20'].on_main, 'left' in next['RUN-20']], [null, 'unknown', false]);
  assert.deepEqual([next['RUN-21'].own, next['RUN-21'].on_main, next['RUN-21'].left], [0, 'none', f.took], 'none counted stays an answer: RUN-b-2572, killed after a minute, made no commit');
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

// run-own-commits: a run's own commits are the ones it made - not main's, fast-forwarded or merged in while it ran (a brief that says
// "bring the branch up to main first"), and not its merge commits. Main moves 110 commits past the runs' start commit c0 (one fast-import)
function mainMoves(repo, n, from) {
  const at = Date.parse('2026-11-20T00:00:00Z') / 1000;
  const cmds = Array.from({ length: n }, (_, i) => `commit refs/heads/main\nmark :${i + 1}\ncommitter ann <a@t> ${at + i} +0000\ndata 8\nmain ${String(i).padStart(3, '0')}\n${i ? '' : `from ${from}\n`}M 100644 inline m${i}.txt\ndata ${String(i).length + 1}\n${i}\n\n`).join('');
  execFileSync('git', ['-C', repo, 'fast-import', '--quiet'], { input: cmds, env: GENV, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
}
const merge = (repo, ref, msg) => execFileSync('git', ['-C', repo, 'merge', '-q', '--no-ff', '-m', msg, ref], { env: GENV, stdio: 'ignore', windowsHide: true });
test('a run counts the commits it made: main fast-forwarded or merged in is not its own, a merge commit is no commit of its own', async () => {
  const root = mkTmp('clown-'), repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  const c0 = commit(repo, 'r.txt', 'root\n', 'root');
  g(repo, 'branch', 'norn/c'); g(repo, 'checkout', '-q', 'norn/c'); const cPre = commit(repo, 'cpre.txt', 'c\n', 'feat: an earlier run'); g(repo, 'checkout', '-q', 'main');
  mainMoves(repo, 110, c0); g(repo, 'checkout', '-q', '-f', 'main');
  assert.equal(g(repo, 'rev-list', '--count', 'main'), '111');
  const lane = (name, from, steps) => { g(repo, 'checkout', '-q', '-b', name, from); for (const s of steps) s(); const h = g(repo, 'rev-parse', 'HEAD'); g(repo, 'checkout', '-q', 'main'); return h; };
  const ff = () => g(repo, 'merge', '-q', '--ff-only', 'main'), mm = () => merge(repo, 'main', 'Merge branch main'), cm = (k, i) => () => commit(repo, `${k}${i}.txt`, `${k}${i}\n`, `feat: ${k}${i}`);
  const A = lane('norn/a', c0, [ff, cm('a', 1), cm('a', 2), cm('a', 3), cm('a', 4)]);   // fast-forwards main, then commits 4
  const B = lane('norn/b', c0, [cm('b', 1), mm, cm('b', 2)]);                          // commits, merges main, commits again
  g(repo, 'checkout', '-q', 'norn/c'); mm(); const C = g(repo, 'rev-parse', 'HEAD'); g(repo, 'checkout', '-q', 'main');   // only merges main
  const D = lane('norn/d', c0, [ff, cm('d', 1), cm('d', 2)]);   // lands later by a PR merge commit
  const E = lane('norn/e', c0, [ff, cm('e', 1), cm('e', 2)]);   // lands later by a squash
  const F = lane('norn/f', c0, [ff, cm('f', 1), cm('f', 2), cm('f', 3)]); g(repo, 'branch', '-q', '-D', 'norn/f');   // a reset: on no branch
  merge(repo, 'norn/d', 'Merge pull request #7 from x/norn/d');
  g(repo, 'merge', '-q', '--squash', 'norn/e'); execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'feat: e (#8)'], { env: GENV, stdio: 'ignore', windowsHide: true });
  const main = g(repo, 'rev-parse', 'HEAD');
  const runs = [run('RUN-1', c0, A, { branch: 'norn/a' }), run('RUN-2', c0, B, { branch: 'norn/b' }), run('RUN-3', cPre, C, { branch: 'norn/c' }),
    run('RUN-4', c0, D, { branch: 'norn/d' }), run('RUN-5', c0, E, { branch: 'norn/e' }), run('RUN-6', c0, F, { branch: 'norn/f' })];
  const R = await scanRuns(repo, runs, { main_sha: main, memo: {}, prs: [{ number: 8, state: 'merged', sha: E }] });
  assert.deepEqual(runs.map(r => R[r.id].own), [4, 2, 0, 2, 2, 3]);
  const items = Object.fromEntries(runs.map(r => [r.id, { ...r, review: { refs: ['DEC-1'] } }]));
  const words = id => runClosure(items[id], { items, facts: { at: new Date().toISOString(), worktrees: [], runs: R } }).words;
  assert.equal(words('RUN-1'), '4 commits not on main: no pull request, no run - open a pull request, or drop them');
  assert.equal(words('RUN-2'), '2 commits not on main: no pull request, no run - open a pull request, or drop them');
  assert.equal(words('RUN-3'), 'made no commit of its own');
  assert.equal(words('RUN-4'), '2 commits on main, taken by PR #7');
  assert.equal(words('RUN-5'), '2 commits on main, taken by PR #8');
  assert.equal(words('RUN-6'), '3 commits on no branch (reset or deleted)');
});

// RM-b-87 S7: a merge-queue MERGE run works in a scratch folder on no branch; its end commit merges main into the lane (no branch holds
// it, by design). A: the lane is merged, so every non-merge commit of base..head is an ancestor of main: no commit of its own (run-own-commits).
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

test('scanRuns: a merge run whose commits are all on main made none of its own, one whose patches its lane branch holds reads not on main, a real loss stays gone', async () => {
  const f = mergeRuns(), memo = {}, calls = [], spy = (args, cwd) => { calls.push(args.join(' ')); return gitA(args, cwd); };
  const R = await scanRuns(f.repo, f.runs, { main_sha: f.main, memo, lanes: f.lanes, refs: f.refs, git: spy });
  for (const id of ['RUN-547', 'RUN-466']) assert.deepEqual([R[id].on_main, R[id].own], ['none', 0], id);
  assert.deepEqual([R['RUN-555'].on_main, R['RUN-555'].held, R['RUN-555'].own], ['no', 'norn/b/q', 2]);
  assert.deepEqual([R['RUN-9'].on_main, R['RUN-9'].reachable], ['gone', false]);
  // per run, the lane branch first, then the branches whose name holds the lane's name: one extra cherry per candidate, never a walk over
  // every ref. Grouped by the run's head: RUN-555 and RUN-9 ask through the pool at once, so which run's cherry comes first is a race
  const held = {}; for (const [, tip, head] of calls.filter(c => c.startsWith('cherry ') && !c.startsWith(`cherry ${f.main}`)).map(c => c.split(' '))) (held[head] ||= []).push(tip);
  assert.deepEqual(held, { [f.runs[2].end.head]: [f.refs[1].local.sha], [f.runs[3].end.head]: [f.refs[2].local.sha] });
  // the closure reads them: closed, carried or off-main, lost
  const items = Object.fromEntries(f.runs.map(r => [r.id, { ...r, review: { refs: ['DEC-1'] } }]));
  const c = id => runClosure(items[id], { items, facts: { at: new Date().toISOString(), worktrees: [], runs: R } });
  assert.equal(c('RUN-547').state, 'closed'); assert.equal(c('RUN-555').state, 'off-main'); assert.equal(c('RUN-9').state, 'lost');
  // a `gone` an older rule left in the memo is asked again on the same main; this rule's own answers are kept
  const mk = `own ${f.runs[2].data.base} ${f.runs[2].end.head}`, old = { ...memo.runs[mk] }; memo.runs[mk] = { v: { ...old.v, on_main: 'gone' }, main: f.main };
  calls.length = 0;
  const R2 = await scanRuns(f.repo, f.runs, { main_sha: f.main, memo, lanes: f.lanes, refs: f.refs, git: spy });
  assert.equal(R2['RUN-555'].on_main, 'no'); assert.equal(calls.filter(c => c.startsWith('rev-list')).length, 1, calls.join(' | '));
});
