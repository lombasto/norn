// MERGE-FIRST (3): mechanical landing (engine/lib/landing.mjs, run by the mergeq pass). A clean pushed
// deliverable merges in a merge worktree, the quick check runs (syntax + the changed test files), merge-land opens its PR: no Claude
// run. A red check or a conflict
// asks for a run: a red check for an LLM MERGE whose brief carries the failure, a conflict for the branch's resolve run. Temp repos + a bare origin; gh and the norn CLI are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState, laneId, holdOf } from '../engine/lib/records.mjs';
import { loadDeliverables, deliverablesView } from '../engine/lib/deliverables.mjs';
import { loadMqWhy } from '../engine/lib/mqwhy.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { mergeqRun } from '../engine/lib/mergeq.mjs';
import { loadLand, landGate, landOutcome } from '../engine/lib/landing.mjs';
import { mergeConfig } from '../engine/lib/mergecfg.mjs';
import { mergeWtPath } from '../engine/lib/mergewt.mjs';
import { briefMarker } from '../engine/lib/mergebrief.mjs';
import { queueRun } from '../engine/lib/runs.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { queuedRun, refusedRun } from './helpers/run-result.mjs';
import { reason } from '../engine/lib/runerrors.mjs';
import { checksAnswer } from './helpers/gh-checks.mjs';

test.after(cleanTmp);
const fwd = p => String(p).replace(/\\/g, '/');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (repo, file, text, msg) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
// the remote reads as a GitHub repo (merge-land needs owner/name); every other git call is real
const ghGit = () => makeGit((repo, args, env, input) => (args[0] === 'remote' && args[1] === 'get-url' ? 'https://github.com/o/r.git\n'
  : execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }), env: { ...GENV, ...(env || {}) } })));
function fakeGh() {
  let n = 40; const prs = new Map();
  const gh = args => {
    const k = checksAnswer(args); if (k) return k;   // land-waits-for-checks: no required check
    const opt = k => args[args.indexOf(k) + 1];
    if (args[1] === 'list') return { code: 0, out: JSON.stringify(prs.has(opt('--head')) ? [prs.get(opt('--head'))] : []), err: '' };
    if (args[1] === 'create') { const pr = { url: `https://github.com/o/r/pull/${++n}`, number: n }; prs.set(opt('--head'), pr); return { code: 0, out: pr.url + '\n', err: '' }; }
    if (args[1] === 'merge') return { code: 0, out: '', err: '' };   // pr-ask S4: merge-land turns GitHub auto-merge on
    return { code: 1, out: '', err: 'unexpected gh call' };
  };
  return { gh, prs };
}
// a fake norn CLI: `run --queue` and `deliverables resolve` answer a queued run id (queue: the one it recorded); every call is kept
function fakeCli(queue = () => 'RUN-90') { const calls = []; return { calls, cli: args => { calls.push(args); return args[0] === 'run' || args[1] === 'resolve' ? queuedRun(queue()) : { code: 0, out: '', stdout: '' }; } }; }

// origin + checkout; lane branches pushed (one worktree each), one deliverable each; main may move after (a conflict)
function fixture(branches, { mainEdit = null } = {}) {
  const t = mkTmp('meta-land-'), origin = path.join(t, 'origin'), repo = path.join(t, 'repo');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: GENV });
  execFileSync('git', ['clone', '-q', origin, repo], { env: GENV, stdio: 'ignore' });
  g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'user.email', 't@t'); g(repo, 'config', 'commit.gpgsign', 'false');
  g(repo, 'checkout', '-q', '-b', 'main');
  commit(repo, 'README.md', 'base\n', 'base');
  g(repo, 'push', '-q', '-u', 'origin', 'main');
  const state = path.join(t, 'state', 't'), tips = {};
  for (const [b, files] of branches) {
    const wt = path.join(t, 'wt-' + b.slice(5));
    g(repo, 'worktree', 'add', '-q', '-b', b, wt, 'main');
    for (const [file, text] of Object.entries(files)) tips[b] = commit(wt, file, text, `${b} ${file}`);
    g(wt, 'push', '-q', '-u', 'origin', b);
    record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(repo), branch: b, tip: tips[b], lane: b.slice(5), delivers: `feat: ${b}`, done_utc: new Date(Date.now() - 3600e3).toISOString() } }, { views: false });
  }
  if (mainEdit) { commit(repo, mainEdit[0], mainEdit[1], 'main moves'); g(repo, 'push', '-q', 'origin', 'main'); }
  const file = path.join(t, 'project.json');
  const project = { name: 't', root: fwd(repo), file: fwd(file), state: fwd(state), briefs_dir: fwd(path.join(t, 'briefs')), deliverables: { receipts: [] },
    policy: { slop: { enabled: false } } };
  fs.writeFileSync(file, JSON.stringify(project));
  return { t, origin, repo, state, tips, project, locks: path.join(t, 'state', 'locks') };
}
const pass = (f, x) => mergeqRun({ stateDir: f.state, project: f.project, locksDir: f.locks, git: ghGit(), cli: x.cli, gh: x.gh, hbMs: 60000 });
const runIds = f => Object.values(loadState(f.state).items).filter(i => i.kind === 'run');

const GREEN_TEST = "import test from 'node:test';\ntest('a', () => {});\n", RED_TEST = "import test from 'node:test';\ntest('b', () => { throw new Error('red'); });\n";

test('a clean deliverable lands with no Claude run: merged in a merge worktree, quick check green, its PR opened and recorded; main untouched', async () => {
  const f = fixture([['feat/a', { 'engine/a.mjs': 'export const a = 1;\n', 'tests/a.test.mjs': GREEN_TEST }]]), x = { ...fakeCli(), ...fakeGh() };
  // a MERGE the check-in queued for the lane would merge the same work: withdrawn by the landing
  const brief = path.join(f.t, 'm.md'); fs.writeFileSync(brief, 'mode: done\n');
  const budget_file = path.join(f.t, 'budget.json'); fs.writeFileSync(budget_file, '{}');
  const q = queueRun({ state: f.state, locksDir: f.locks, executor: 'fake', lane: 'a', stage: 'MERGE', worktree: path.join(f.t, 'wt-a'), notes: path.join(f.t, 'N.md'), brief, budget: {}, budget_file, policy: { auto_resume_max: 0 }, tick: null }).run;
  const mainBefore = g(f.origin, 'rev-parse', 'main');
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, ['DLV-1'], r.why);
  assert.match(r.why, /DLV-1: PR opened by code: https:\/\/github\.com\/o\/r\/pull\/41 \(gate green\)/);
  const log = fs.readFileSync(path.join(f.state, 'mq', 'land', 'DLV-1-gate.log'), 'utf8');
  assert.match(log, /GREEN syntax engine\/a\.mjs/); assert.match(log, /GREEN syntax tests\/a\.test\.mjs/); assert.match(log, /GREEN test tests\/a\.test\.mjs/);
  assert.equal(x.prs.get('feat/a').number, 41);
  // the PR is open and nothing is on main: an FYI that names the record, never a notice of a landing (its merge has its own: beat.test.mjs)
  assert.deepEqual(x.calls.map(c => c.slice(0, 6)), [['notify', '--class', 'fyi', '--title', 'PR opened: feat/a', '--body']], 'no norn run: the only CLI call');
  assert.match(x.calls[0][6], /^DLV-1 \(a\): it merges clean on main [0-9a-f]{7}, gate green: https:\/\/github\.com\/o\/r\/pull\/41$/);
  assert.equal(loadState(f.state).items[q].state, 'withdrawn');
  assert.deepEqual(runIds(f).map(i => i.id), [q], 'no run started');
  assert.equal(loadDeliverables(f.state)['DLV-1'].history.findLast(h => h.ev === 'pr').data.url, 'https://github.com/o/r/pull/41');
  assert.equal(g(f.origin, 'rev-parse', 'main'), mainBefore, 'Norn never pushes main');
  assert.equal(loadLand(f.state, 'DLV-1').status, 'landed');
  assert.ok(!fs.existsSync(mergeWtPath(f.state, 'a', f.tips['feat/a'])), 'the merge worktree is removed');
  assert.match(fs.readFileSync(path.join(f.state, 'mq', 'run.log'), 'utf8'), /^\S+Z land: DLV-1: PR opened by code: .*\n$/, 'one line per pass');
  assert.ok(!fs.existsSync(path.join(f.state, 'mq', 'run.lock')), 'the pass gave its lock back');
  const again = await pass(f, x);
  assert.deepEqual(again.land.landed, [], 'a PR is open: the row is on its way, not landed twice');
});

test('land-reuse (DEC-b-56): a reused deliverable whose PR merged lands again after a newer DONE: a new PR, not "nothing to land"', async () => {
  const f = fixture([['feat/a', { 'engine/a.mjs': 'export const a = 1;\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  assert.deepEqual((await pass(f, x)).land.landed, ['DLV-1']);
  // PR #41 merges (the tick latches it) and leaves GitHub's open list; the lane's next round ends DONE at a new head
  const merged_at = new Date(Date.now() - 60e3).toISOString();
  record(f.state, { kind: 'deliverable', ev: 'merged', id: 'DLV-1', by: 'launcher', data: { how: 'pr', pr: 41, url: 'https://github.com/o/r/pull/41', merged_at } }, { views: false });
  x.prs.delete('feat/a');
  const wt = path.join(f.t, 'wt-a'), tip = commit(wt, 'engine/a2.mjs', 'export const b = 2;\n', 'round 2'); g(wt, 'push', '-q', 'origin', 'feat/a');
  record(f.state, { kind: 'deliverable', ev: 'done', id: 'DLV-1', by: 'launcher', data: { run: 'RUN-9', tip, done_utc: new Date().toISOString() } }, { views: false });
  const row = deliverablesView({ stateDir: f.state, project: f.project, git: ghGit() }).rows[0];
  assert.deepEqual([row.state, row.pr], ['done', null]);
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, ['DLV-1'], r.why);
  assert.equal(x.prs.get('feat/a').number, 42);
  const pr = deliverablesView({ stateDir: f.state, project: f.project, git: ghGit() }).rows[0].pr;
  assert.deepEqual([pr.url, pr.number], ['https://github.com/o/r/pull/42', 42]);
});

test('a branch deleted on GitHub goes from the names here with the next pass, also while no lane runs: it stayed listed as open work', async () => {
  const f = fixture([]), names = () => g(f.repo, 'for-each-ref', '--format=%(refname:strip=3)', 'refs/remotes/origin/old').split('\n');
  g(f.repo, 'push', '-q', 'origin', 'main:refs/heads/old/gone', 'main:refs/heads/old/kept'); g(f.repo, 'fetch', '-q', 'origin');
  g(f.origin, 'branch', '-D', 'old/gone');
  assert.deepEqual(names(), ['old/gone', 'old/kept']);
  await pass(f, { ...fakeCli(), ...fakeGh() });
  assert.deepEqual(names(), ['old/kept']);
});

test('a red quick check (a changed test file fails) queues an LLM MERGE with the failure attached; the same tip is not tried again', async () => {
  const f = fixture([['feat/b', { 'tests/b.test.mjs': RED_TEST }]]), run1 = (ev, id, data) => record(f.state, { kind: 'run', ev, ...(id ? { id } : {}), by: 'launcher', data }, { views: false }).id;
  let held = null;   // `norn run --queue` starts the run at once when a slot is free, and it takes the merge worktree and a slot itself
  const x = { ...fakeCli(() => { held = fs.readdirSync(f.locks); return run1('queue', null, { kind: 'worker', executor: 'claude', lane: 'b', stage: 'MERGE' }); }), ...fakeGh() };
  const r = await pass(f, x);
  assert.deepEqual([r.land.fallback, held], [[{ id: 'DLV-1', kind: 'red', queued: 'RUN-1', stage: 'MERGE' }], []], r.why);
  assert.match(fs.readFileSync(path.join(f.state, 'mq', 'land', 'DLV-1-gate.log'), 'utf8'), /RED test tests\/b\.test\.mjs/);
  const run = x.calls.find(c => c[0] === 'run');
  assert.deepEqual(run.slice(0, 8), ['run', '--queue', '--project', f.project.file, '--lane', 'b', '--stage', 'MERGE']);
  const text = fs.readFileSync(run[run.indexOf('--brief') + 1], 'utf8');
  assert.match(text, /## Mechanical landing failed \(norn mergeq, DLV-1 at [0-9a-f]{7}\)\nQuick check red: `node ".*quick-check\.mjs" --base [0-9a-f]{40}` exit 1/);
  assert.match(text, /Gate log: .*mq\/land\/DLV-1-gate\.log/);
  assert.equal(briefMarker(text).mode, 'staged', 'the marker stays last and readable');
  assert.equal(briefMarker(text).sha, f.tips['feat/b']);
  assert.equal(x.prs.size, 0, 'no PR');
  const again = await pass(f, x);
  assert.equal(x.calls.filter(c => c[0] === 'run').length, 1, 'tried at this tip: no second MERGE');
  assert.deepEqual(again.land.fallback, []);
  // land-push: the skip stays in words while the tip stands - on the deliverable (why_not) and the lane's next line
  const w = loadMqWhy(f.state)['feat/b'];
  assert.equal(w.kind, 'gate'); assert.equal(w.tip, f.tips['feat/b']);
  assert.match(w.why, /^quick check red at [0-9a-f]{7}: .* exit 1 on the merge of .*; its MERGE RUN-1 is queued$/);
  // "MERGE RUN-n is queued" stood on once that run had left the queue, and nothing was
  run1('withdraw', 'RUN-1', { intent: { kind: 'withdrawn' }, why: 'the branch is cut' });
  await pass(f, x);
  assert.match(loadMqWhy(f.state)['feat/b'].why, /; no run is queued for it$/);
  const why = () => { const w = deliverablesView({ stateDir: f.state, project: f.project, git: ghGit() }).rows.find(r => r.id === 'DLV-1').why_not; return [w.kind, w.text]; };
  assert.deepEqual(why(), ['mq', loadMqWhy(f.state)['feat/b'].why]);
  // nor the landing's own alone: a merge somebody asked for by hand is the lane's too, queued or running
  const byHand = run1('queue', null, { kind: 'worker', executor: 'claude', lane: 'b', stage: 'MERGE' });
  await pass(f, x);
  assert.match(loadMqWhy(f.state)['feat/b'].why, new RegExp(`; its MERGE ${byHand} is queued$`));
  run1('fill', byHand, { next: run1('start', null, { kind: 'worker', executor: 'claude', lane: 'b', stage: 'MERGE' }) });
  await pass(f, x);
  assert.match(loadMqWhy(f.state)['feat/b'].why, /; its MERGE RUN-3 is running$/);
  assert.deepEqual(why(), ['merging', 'merging now as RUN-3']);
});

// 20 November to 21 December: 26 of these runs were refused - "worktree ... is held by mergeq land DLV-n", the landing that asked - and the work waited up to 11 hours for a
// person. A MERGE could not have landed them either: it settles the conflict in its merge worktree, which nobody pushes, and opens the lane branch's pull request, which conflicts the same
test('a conflict with main asks for the resolve run of its branch, on every home, once the landing has let its worktree and its slot go', async () => {
  const f = fixture([['feat/c', { 'README.md': 'lane\n' }]], { mainEdit: ['README.md', 'main\n'] });
  let held = null; const x = { ...fakeCli(() => { held = fs.readdirSync(f.locks); return 'RUN-90'; }), ...fakeGh() };
  const r = await pass(f, x);
  assert.deepEqual([r.land.fallback, held], [[{ id: 'DLV-1', kind: 'conflict', queued: 'RUN-90', stage: 'resolve' }], []], r.why);
  assert.deepEqual(x.calls.map(c => c.slice(0, 3)), [['deliverables', 'resolve', 'DLV-1']], 'no MERGE is asked for');
  assert.equal(loadLand(f.state, 'DLV-1').queued, 'RUN-90');
  assert.match(loadMqWhy(f.state)['feat/c'].why, /^merge conflict at [0-9a-f]{7}: merging feat\/c [0-9a-f]{7} into main conflicts in README\.md; its resolve RUN-90 is queued$/);
});

test('a resolve run that Norn starts at once reads "is running", and one that is refused leaves its reason', async () => {
  const f = fixture([['feat/s', { 'README.md': 'lane\n' }], ['feat/n', { 'README.md': 'other lane\n' }]], { mainEdit: ['README.md', 'main\n'] });
  const cli = args => (args[2] === 'DLV-1' ? { code: 0, out: '', stdout: JSON.stringify({ status: 'started', run: 'RUN-7' }) } : refusedRun(reason('refused', 'DLV-2 feat/n: nothing to resolve')));
  const r = await pass(f, { cli, ...fakeGh() });
  assert.match(loadMqWhy(f.state)['feat/s'].why, /; its resolve RUN-7 is running$/, r.why);
  assert.match(loadMqWhy(f.state)['feat/n'].why, /; its resolve run was refused: DLV-2 feat\/n: nothing to resolve \(asked again at the next pass\)$/);
  assert.match(r.why, /DLV-2 conflict: .*; norn deliverables resolve failed: DLV-2 feat\/n: nothing to resolve$/);
});

// lane-collide S3 (SPEC 4A.6 merge): the conflict path is kept when the fixed tip lands later - the outcome reads it with the run it queued
test('landOutcome: a conflict, then the fixed tip lands clean - the deliverable still took the conflict path, with the run it queued', async () => {
  const f = fixture([['feat/c', { 'engine/c.mjs': 'export const c = 1;\n' }]], { mainEdit: ['engine/c.mjs', 'export const c = 2;\n'] }), x = { ...fakeCli(), ...fakeGh() };
  assert.deepEqual(landOutcome(f.state, 'DLV-1'), { merge: 'none', queued: [] }, 'not tried yet');
  await pass(f, x);
  assert.deepEqual(landOutcome(f.state, 'DLV-1'), { merge: 'conflict', queued: ['RUN-90'] });
  const wt = path.join(f.t, 'wt-c');
  g(wt, 'fetch', '-q', 'origin');
  try { g(wt, 'merge', '-q', '--no-edit', 'origin/main'); } catch { /* the conflict: resolved below */ }
  fs.writeFileSync(path.join(wt, 'engine/c.mjs'), 'export const c = 3;\n'); g(wt, 'add', 'engine/c.mjs'); g(wt, 'commit', '-q', '--no-edit');
  const tip = g(wt, 'rev-parse', 'HEAD'); g(wt, 'push', '-q', 'origin', 'feat/c');
  record(f.state, { kind: 'deliverable', ev: 'done', id: 'DLV-1', by: 'launcher', data: { tip, done_utc: new Date().toISOString() } }, { views: false });
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, ['DLV-1'], r.why);
  assert.equal(loadLand(f.state, 'DLV-1').status, 'landed');
  assert.deepEqual(landOutcome(f.state, 'DLV-1'), { merge: 'conflict', queued: ['RUN-90'] }, 'the landing at the new tip keeps the earlier conflict');
  assert.deepEqual(landOutcome(f.state, 'DLV-9'), { merge: 'none', queued: [] });
});

// land-push: ui-shell, dwarf-names, ui-runs-lanes sat DONE with "not pushed" only in the mergeq output; the rows said nothing
test('a DONE branch the queue skips says why on its deliverable: not pushed; a landed row clears it', async () => {
  const f = fixture([['feat/d', { 'engine/d.mjs': 'export const d = 1;\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  const wt = path.join(f.t, 'wt-d'), tip = f.tips['feat/d'];
  g(wt, 'push', '-q', 'origin', '--delete', 'feat/d');   // never pushed, as on home b
  const run = record(f.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'd', worktree: fwd(wt) } }, { views: false }).id;
  record(f.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', branch: 'feat/d', head: tip } }, { views: false });
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, [], r.why);
  assert.match(r.why, new RegExp(`DLV-1: not pushed at ${tip.slice(0, 7)}`));
  assert.deepEqual([loadMqWhy(f.state)['feat/d'].kind, loadMqWhy(f.state)['feat/d'].tip], ['unpushed', tip]);
  const rows = deliverablesView({ stateDir: f.state, project: f.project, git: ghGit() }).rows;
  assert.match(rows[0].why_not.text, /^not pushed at [0-9a-f]{7}: the tick's path to main pushes it, or the lane's line says why not$/); assert.equal(rows[0].why_not.warn, true);
  g(wt, 'push', '-q', 'origin', 'feat/d');   // the tick's path to main pushes it: the next pass lands it and the skip goes
  const r2 = await pass(f, x);
  assert.deepEqual(r2.land.landed, ['DLV-1'], r2.why);
  assert.equal(loadMqWhy(f.state)['feat/d'], undefined);
});

// Sappers DEC-99: the controller gates and merges a held lane's branch itself - the code landing leaves it alone until the hold ends
test('a stage-gated row on a held lane is not landed: its skip is kind held (mqwhy shows it); released, it lands', async () => {
  const f = fixture([['feat/h', { 'engine/h.mjs': 'export const h = 1;\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  const id = laneId('h', f.state);
  record(f.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'h' } }, { views: false });
  record(f.state, { kind: 'lane', ev: 'claim', id, by: 'controller', data: { until: new Date(Date.now() + 30 * 60e3).toISOString() } }, { views: false });
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, [], r.why);
  assert.equal(r.land.skips['feat/h'].kind, 'held');
  assert.match(r.land.skips['feat/h'].why, /^lane h is held by the controller until \d\d:\d\dZ/);
  assert.equal(loadMqWhy(f.state)['feat/h'].kind, 'held');
  assert.equal(x.calls.length, 0, 'no MERGE queued, no notice');
  record(f.state, { kind: 'lane', ev: 'release', id, by: 'controller', data: {} }, { views: false });
  assert.deepEqual((await pass(f, x)).land.landed, ['DLV-1']);
});

// hand-landing H1b (DIAG G1 option A): the 12-01 case - the controller refused DLV-8's tip, released the lane, and the queue landed it
test('a refusal outlasts lane release and a new DONE until the controller accepts the fix', async () => {
  const f = fixture([['feat/h', { 'engine/h.mjs': 'export const h = 1;\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  const id = laneId('h', f.state), tip = f.tips['feat/h'];
  record(f.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'h' } }, { views: false });
  record(f.state, { kind: 'lane', ev: 'claim', id, by: 'controller', data: { until: new Date(Date.now() + 30 * 60e3).toISOString() } }, { views: false });
  record(f.state, { kind: 'deliverable', ev: 'refuse', id: 'DLV-1', by: 'controller', data: { tip, why: 'the water picture is wrong' } }, { views: false });
  record(f.state, { kind: 'lane', ev: 'release', id, by: 'controller', data: {} }, { views: false });
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, [], r.why);
  assert.equal(loadMqWhy(f.state)['feat/h'].kind, 'refused');
  assert.match(loadMqWhy(f.state)['feat/h'].why, new RegExp(`^refused by the controller at ${tip.slice(0, 7)}: the water picture is wrong`));
  assert.equal(x.prs.size, 0, 'no PR'); assert.deepEqual(x.calls, [], 'no MERGE queued, no notice');
  const mend = commit(path.join(f.t, 'wt-h'), 'engine/h.mjs', 'export const h = 2;\n', 'mend');   // the mend's DONE: a new tip, a new row
  g(path.join(f.t, 'wt-h'), 'push', '-q', 'origin', 'feat/h');
  record(f.state, { kind: 'deliverable', ev: 'done', id: 'DLV-1', by: 'launcher', data: { tip: mend, done_utc: new Date().toISOString() } }, { views: false });
  assert.deepEqual((await pass(f, x)).land.landed, []);
  assert.ok(loadMqWhy(f.state)['feat/h'].why.includes(`norn deliverables accept DLV-1 --tip ${mend}`));
  record(f.state, { kind: 'deliverable', ev: 'accept', id: 'DLV-1', by: 'controller', data: { tip: mend } }, { views: false });
  assert.deepEqual((await pass(f, x)).land.landed, ['DLV-1']);
});

test('an accepted row on a held lane lands; the hold stays', async () => {
  const f = fixture([['feat/h', { 'engine/h.mjs': 'export const h = 1;\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  const id = laneId('h', f.state);
  record(f.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'h' } }, { views: false });
  record(f.state, { kind: 'lane', ev: 'claim', id, by: 'controller', data: { until: new Date(Date.now() + 30 * 60e3).toISOString() } }, { views: false });
  record(f.state, { kind: 'deliverable', ev: 'accept', id: 'DLV-1', by: 'controller', data: { tip: f.tips['feat/h'] } }, { views: false });
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, ['DLV-1'], r.why);
  assert.ok(holdOf(loadState(f.state).items[id], Date.now()), 'the hold still keeps the check-ins off the lane');
});

test('merge.review = controller: a DONE row with no verdict is held and not landed; accepted, it lands; a newer DONE needs a new acceptance', async () => {
  const f = fixture([['feat/v', { 'engine/v.mjs': 'export const v = 1;\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  f.project.policy = { ...f.project.policy, merge: { review: 'controller' } };
  const wt = path.join(f.t, 'wt-v'), tip = f.tips['feat/v'];
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, [], r.why);
  assert.equal(loadMqWhy(f.state)['feat/v'].kind, 'review');
  assert.match(loadMqWhy(f.state)['feat/v'].why, new RegExp(`^waits for the controller's verdict at ${tip.slice(0, 7)}`));
  const mend = commit(wt, 'engine/v.mjs', 'export const v = 2;\n', 'more');   // accepted at the old tip; a newer DONE moved it meanwhile
  g(wt, 'push', '-q', 'origin', 'feat/v');
  record(f.state, { kind: 'deliverable', ev: 'accept', id: 'DLV-1', by: 'controller', data: { tip } }, { views: false });
  record(f.state, { kind: 'deliverable', ev: 'done', id: 'DLV-1', by: 'launcher', data: { tip: mend, done_utc: new Date().toISOString() } }, { views: false });
  const r2 = await pass(f, x);
  assert.deepEqual([r2.land.landed, loadMqWhy(f.state)['feat/v'].kind], [[], 'review'], r2.why);
  record(f.state, { kind: 'deliverable', ev: 'accept', id: 'DLV-1', by: 'controller', data: { tip: mend } }, { views: false });
  assert.deepEqual((await pass(f, x)).land.landed, ['DLV-1']);
});

test('landGate: the quick check, never the full suite; a pytest merge gate lends its python and folder; merge.suite = skip runs none', () => {
  const base = 'f'.repeat(40), P = (o = {}) => ({ name: 'p', root: '/r', ...o });
  const plain = landGate(P(), { base, cfg: mergeConfig(P()) });
  assert.match(plain.cmd, /^node ".*\/engine\/bin\/quick-check\.mjs" --base f{40}$/); assert.equal(plain.timeout_min, 30);
  const ss = P({ subdir: 'solve-shack', merge: { gate: { cmd: '"C:\\v\\python.exe" -m pytest tests -q -p no:cacheprovider' } } });
  assert.match(landGate(ss, { base, cfg: mergeConfig(ss) }).cmd, /--base f{40} --python "C:\/v\/python\.exe" --dir "solve-shack"$/);
  assert.doesNotMatch(landGate(ss, { base, cfg: mergeConfig(ss) }).cmd, /pytest tests/, 'never the whole pytest suite');
  assert.match(landGate(P({ policy: { merge: { suite: 'skip' } } }), { base, cfg: mergeConfig(P()) }).skip, /merge\.suite = skip/);
});

// DIR-24: read at the start of a pass, so a typo in Settings moves nothing
test('a policy.merge.suite Norn does not know stops the pass before a branch moves; its lock is given back', async () => {
  const f = fixture([['feat/a', { 'engine/a.mjs': 'export const a = 1;\n' }]], { mainEdit: ['other.txt', 'x\n'] }), x = { ...fakeCli(), ...fakeGh() };
  f.project.policy = { ...f.project.policy, merge: { suite: 'full' } };
  await assert.rejects(pass(f, x), /merge\.suite must be one of changed, skip/);
  assert.equal(g(f.origin, 'rev-parse', 'feat/a'), f.tips['feat/a'], 'main is not merged into it');
  assert.ok(!fs.existsSync(path.join(f.state, 'mq', 'run.lock')));
  f.project.policy.merge.suite = 'changed';
  assert.deepEqual((await pass(f, x)).updates.map(u => [u.branch, u.action]), [['feat/a', 'updated']], 'a mode it knows: the behind branch is updated');
});

// Sappers fault 7 (MAIL-a-357): on a Rust repo quick-check.mjs counted 0 checks and the landing read that as green (PR #11 landed a
// red commit). 0 checks is no check: the project's declared merge.gate.cmd runs instead, and with none the controller lands it.
test('a quick check of 0 checks and no merge.gate.cmd: skipped as no-check, nothing landed, no MERGE queued', async () => {
  const f = fixture([['feat/r', { 'src/lib.rs': 'pub fn r() {}\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, [], r.why);
  assert.equal(r.land.skips['feat/r'].kind, 'no-check');
  assert.match(r.land.skips['feat/r'].why, /no check exists for this repo: the controller lands it/);
  assert.equal(loadMqWhy(f.state)['feat/r'].kind, 'no-check');
  assert.equal(x.prs.size, 0, 'no PR'); assert.deepEqual(x.calls, [], 'no MERGE queued, no notice');
  const again = await pass(f, x);
  assert.deepEqual([again.land.landed, again.land.skips['feat/r'].kind], [[], 'no-check'], 'the same tip is not tried again');
});

test('a quick check of 0 checks with merge.gate.cmd set: the declared gate runs and its exit decides', async () => {
  for (const [code, landed] of [[1, []], [0, ['DLV-1']]]) {
    const f = fixture([['feat/r', { 'src/lib.rs': 'pub fn r() {}\n' }]]), x = { ...fakeCli(), ...fakeGh() };
    const gate = path.join(f.t, 'gate.cjs');
    fs.writeFileSync(gate, `console.log('the declared gate ran'); process.exit(${code});\n`);
    f.project.merge = { gate: { cmd: `node "${fwd(gate)}"` } };
    const r = await pass(f, x);
    assert.match(fs.readFileSync(path.join(f.state, 'mq', 'land', 'DLV-1-gate.log'), 'utf8'), /, 0 check\(s\)/);
    assert.match(fs.readFileSync(path.join(f.state, 'mq', 'land', 'DLV-1-declared-gate.log'), 'utf8'), /the declared gate ran/);
    assert.deepEqual(r.land.landed, landed, r.why);
    if (code) { assert.equal(r.land.skips['feat/r'].kind, 'gate'); assert.equal(r.land.fallback[0].kind, 'red'); assert.equal(x.prs.size, 0); }
    else assert.match(r.why, /DLV-1: PR opened by code: .* \(gate green\)/);
  }
});

// hand-landing G2: the Sappers gate needs SAPPERS_GPU_LOCK; the landing dropped merge.gate.env, so it went into the cmd as `set ... &&`
test('the declared gate runs with merge.gate.env: the command sees the variable', async () => {
  const f = fixture([['feat/r', { 'src/lib.rs': 'pub fn r() {}\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  const gate = path.join(f.t, 'gate.cjs');
  fs.writeFileSync(gate, `console.log('NORN_T_GATE_VAR=' + process.env.NORN_T_GATE_VAR); process.exit(process.env.NORN_T_GATE_VAR === 'lock-1' ? 0 : 1);\n`);
  f.project.merge = { gate: { cmd: `node "${fwd(gate)}"`, env: { NORN_T_GATE_VAR: 'lock-1' } } };
  const r = await pass(f, x);
  assert.match(fs.readFileSync(path.join(f.state, 'mq', 'land', 'DLV-1-declared-gate.log'), 'utf8'), /NORN_T_GATE_VAR=lock-1/);
  assert.deepEqual(r.land.landed, ['DLV-1'], r.why);
  assert.deepEqual(x.calls.filter(c => c[0] === 'run'), [], 'no MERGE queued');
});

test('a STOPPED run\'s commits, then a no-commit DONE run on the lane: not landed (kind not-done), no PR', async () => {
  const f = fixture([['feat/s', { 'engine/s.mjs': 'export const s = 1;\n' }]]), x = { ...fakeCli(), ...fakeGh() };
  const wt = path.join(f.t, 'wt-s'), head = f.tips['feat/s'];
  const run = (outcome) => { const id = record(f.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 's', worktree: fwd(wt) } }, { views: false }).id;
    record(f.state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, branch: 'feat/s', head } }, { views: false }); return id; };
  const stopped = run('stopped'); run('done');
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, [], r.why);
  assert.equal(r.land.skips['feat/s'].kind, 'not-done');
  assert.match(r.land.skips['feat/s'].why, new RegExp(`${stopped}'s, which ended stopped`));
  assert.equal(x.prs.size, 0, 'no PR'); assert.deepEqual(x.calls, []);
});

// controller-window H1 (D8, the PR #584 replay): DEC-a-840 dropped DLV-b-140's S2 commits; a MERGE run merged main into the stale branch and a
// notes-only planner's DONE made DLV-b-206 at that tip - the queue landed the dropped commits as a new PR, and the controller dropped it by hand
test('a deliverable whose tip still holds a dropped deliverable\'s tip is not landed (kind dropped); started again from main, it lands', async () => {
  const f = fixture([['feat/d', { 'engine/d.mjs': 'export const d = 1;\n' }]], { mainEdit: ['engine/m.mjs', 'export const m = 1;\n'] }), x = { ...fakeCli(), ...fakeGh() };
  const wt = path.join(f.t, 'wt-d'), gone = f.tips['feat/d'];
  record(f.state, { kind: 'deliverable', ev: 'drop', id: 'DLV-1', by: 'controller', data: { why: 'S2 dropped by ruling' } }, { views: false });
  g(wt, 'fetch', '-q', 'origin'); g(wt, 'merge', '-q', '--no-edit', 'origin/main'); g(wt, 'push', '-q', 'origin', 'feat/d');
  const id = record(f.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(f.repo), branch: 'feat/d', tip: g(wt, 'rev-parse', 'HEAD'), lane: 'd',
    delivers: 'feat: P2 notes', done_utc: new Date().toISOString() } }, { views: false }).id;
  const r = await pass(f, x);
  assert.deepEqual(r.land.landed, [], r.why);
  assert.equal(loadMqWhy(f.state)['feat/d'].kind, 'dropped');
  assert.match(loadMqWhy(f.state)['feat/d'].why, new RegExp(`^holds DLV-1's dropped work at ${gone.slice(0, 7)} \\(S2 dropped by ruling\\)`));
  assert.equal(x.prs.size, 0, 'no PR'); assert.deepEqual(x.calls, [], 'no MERGE queued');
  g(wt, 'reset', '-q', '--hard', 'origin/main');   // S3a: the lane starts again from main - the dropped commits leave the tip, which lands
  const fresh = commit(wt, 'engine/d.mjs', 'export const d = 3;\n', 'S3a');
  g(wt, 'push', '-q', '--force', 'origin', 'feat/d');
  record(f.state, { kind: 'deliverable', ev: 'done', id, by: 'launcher', data: { tip: fresh, done_utc: new Date().toISOString() } }, { views: false });
  assert.deepEqual((await pass(f, x)).land.landed, [id]);
});
