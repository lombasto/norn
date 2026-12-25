// work-order W5 (PLAN 5.2 piece 2): the run's end takes its work to main. After a DONE end the supervisor starts `norn lane land <lane>`
// (detached), which runs the tick's own steps for that one lane: tickPaths (the push), then the PR - the merge queue pass on a home that
// runs it, followerPrs on a home that only opens PRs. Rows: the push and the PR come with no tick; a dirty worktree or a held lane is not
// pushed and says the tick's words; the tick's sweep afterwards finds nothing to do; W5r2: a later DONE end on a lane whose PR is open (its
// next stage queued) pushes its new commit, and a head behind or beside origin's is never forced. Temp repos, a bare origin, a fake gh; no network.
// reads: engine/bin/cmd/lanes.mjs, engine/lib/mergeland.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadState, record } from '../engine/lib/records.mjs';
import { pathGate, tickPaths } from '../engine/lib/lanepaths.mjs';
import { followerPrs } from '../engine/lib/mergeland.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { lanePathsFile } from '../engine/lib/lanestate.mjs';
import { loadDeliverables } from '../engine/lib/deliverables.mjs';
import { loadMqWhy, noteMqWhy, unpushedWhy } from '../engine/lib/mqwhy.mjs';
import { landLane } from '../engine/bin/cmd/lanes.mjs';
import { checksAnswer } from './helpers/gh-checks.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const T0 = Date.parse('2026-12-05T10:00:00Z'), H = 3600e3;
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const rec = (state, ev, ms) => record(state, ev, { views: false, ...(ms ? { now: () => new Date(ms) } : {}) });
// git as the tick runs it, with origin named as a GitHub repo (openPrs asks for a slug; the bare origin is the real remote)
const ghGit = () => makeGit((cwd, args) => (args[0] === 'remote' && args[1] === 'get-url' ? 'https://github.com/o/r.git\n' : g(cwd, ...args) + '\n'));

// a bare origin, its clone, and per lane a worktree on lane/<name> with n commits (unpushed unless push), its lane record, one worker run
// ended DONE at its head, and the deliverable the end records (the supervisor's onRunDone)
function rig() {
  const t = mkTmp('lp-end-'), state = path.join(t, 'state', 'p'), origin = path.join(t, 'origin.git'), repo = path.join(t, 'repo');
  fs.mkdirSync(state, { recursive: true }); fs.mkdirSync(origin); g(origin, 'init', '-q', '--bare', '-b', 'main');
  fs.mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); g(repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'a'), 'a'); g(repo, 'add', 'a'); g(repo, 'commit', '-q', '-m', 'init'); g(repo, 'push', '-q', 'origin', 'main'); g(repo, 'fetch', '-q', 'origin');
  const lane = (name, n = 1, { push = false, pre = null } = {}) => {
    const wt = path.join(t, `wt-${name}`), branch = `lane/${name}`; g(repo, 'worktree', 'add', '-q', '-b', branch, wt);
    pre?.(wt);   // files the lane's first commit also takes
    for (let i = 0; i < n; i++) { fs.writeFileSync(path.join(wt, `${name}-${i}.txt`), String(i)); g(wt, 'add', '.'); g(wt, 'commit', '-q', '-m', `${name} ${i}`); }
    if (push) { g(wt, 'push', '-q', 'origin', branch); g(wt, 'fetch', '-q', 'origin'); }
    const head = g(wt, 'rev-parse', 'HEAD');
    rec(state, { kind: 'lane', ev: 'create', id: `L:${name}`, by: 'owner', data: { name } }, T0);
    const run = rec(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: name, stage: 'S1', worktree: wt, base: g(repo, 'rev-parse', 'main') } }, T0).id;
    rec(state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', branch, head } }, T0 + H);
    rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo, branch, tip: head, lane: name, run } });
    return { wt, branch, head, run };
  };
  const project = { name: 'p', file: path.join(t, 'project.json'), root: repo, state, briefs_dir: path.join(t, 'briefs'), deliverables: { repo, main: 'main' } };
  return { t, state, origin, repo, lane, project, onOrigin: b => { try { return g(origin, 'rev-parse', '--verify', '-q', `refs/heads/${b}`); } catch { return null; /* no such branch on origin: git exits 1 */ } } };
}
// the merge queue pass as the tick starts it (tickMergeq's spawn), recorded instead of started
const spawns = () => { const calls = []; const fn = (exe, args) => { calls.push(args); return { pid: 4242 }; }; fn.calls = calls; return fn; };
// gh: no open PR, `pr create` prints the URL, the merge checks are green (checksAnswer)
const fakeGh = () => { const calls = []; const gh = args => { calls.push(args); return checksAnswer(args) || (args[1] === 'list' ? { code: 0, out: '[]', err: '' } : { code: 0, out: 'https://github.com/o/r/pull/7\n', err: '' }); }; gh.calls = calls; return gh; };

test('a DONE end pushes its branch and starts the merge queue pass that opens its PR, with no tick; the tick then finds nothing to do', () => {
  const r = rig(), a = r.lane('a', 2), b = r.lane('b', 1), mq = spawns();
  noteMqWhy(r.state, { [a.branch]: { tip: a.head, kind: 'unpushed', why: unpushedWhy(a.head) } });
  const lines = landLane(r.project, r.state, { lane: 'a', now: T0 + 2 * H, spawnMergeq: mq });
  assert.equal(r.onOrigin(a.branch), a.head, 'the end pushed the lane branch');
  assert.equal(loadMqWhy(r.state)[a.branch], undefined, 'the queue left it as not pushed: its row said so for up to 43 min after the push, until the next pass');
  assert.equal(r.onOrigin(b.branch), null, 'only the ended run\'s lane: another DONE lane waits for its own end or the tick');
  assert.deepEqual(lines, [`path to main L:a: pushed - pushed lane/a ${a.head.slice(0, 7)} (2 commit(s) of ${a.run})`, 'mergeq: started pid 4242']);
  assert.equal(mq.calls.length, 1); assert.deepEqual(mq.calls[0].slice(1, 3), ['mergeq', '--run'], 'the pass whose landing opens the PR');
  const paths = JSON.parse(fs.readFileSync(lanePathsFile(r.state), 'utf8')).paths;
  assert.equal(paths.a.state, 'pr');
  // the sweep: the tick's paths phase pushes b (its end never ran the step) and says nothing new of a
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 3 * H }).map(x => [x.id, x.act]), [['L:b', 'pushed']]);
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 4 * H }), [], 'after the end and one sweep: nothing to do');
});

test('a home that only opens PRs: the end opens the lane\'s PR itself (followerPrs for that lane); the tick\'s follower pass then costs no gh call', () => {
  const r = rig(), a = r.lane('a', 1), o = r.lane('other', 1, { push: true }), gh = fakeGh(), mq = spawns();
  const lines = landLane(r.project, r.state, { lane: 'a', leader: { leader: false, why: 'merge leader is a' }, git: ghGit(), gh, door: null, spawnMergeq: mq });
  assert.equal(r.onOrigin(a.branch), a.head);
  assert.equal(lines[0], `path to main L:a: pushed - pushed lane/a ${a.head.slice(0, 7)} (1 commit(s) of ${a.run})`);
  assert.match(lines[1], /^a: PR OPENED https:\/\/github\.com\/o\/r\/pull\/7: lane\/a -> o\/r main/); assert.equal(lines.length, 2);
  assert.deepEqual(gh.calls.filter(x => x[1] === 'create').map(x => x[x.indexOf('--head') + 1]), ['lane/a'], 'the ended lane\'s PR only');
  assert.equal(mq.calls.length, 0, 'no merge queue pass on a home that does not lead');
  const n = gh.calls.length, sweep = followerPrs(r.project, r.state, { git: ghGit(), gh, door: null });
  assert.deepEqual(sweep.map(x => x.lane), ['other'], 'the sweep opens only what no end did');
  assert.ok(!gh.calls.slice(n).some(x => x.includes('lane/a')), 'no gh call for the lane the end took to its PR');
  assert.equal(o.branch, 'lane/other');
});

// the pass says a result once, in the tick's log; the command, asked again by hand, then said "nothing on its path to main" of a lane whose PR is open, and of one GitHub had refused (25 December)
test('a home that only opens PRs: asked again, norn lane land says the PR it opened, or why there is none, and the tick\'s pass stays silent', () => {
  const r = rig(), [, b] = ['a', 'b'].map(n => r.lane(n, 1)), no = args => (args[1] === 'create' ? { code: 1, out: '', err: 'GraphQL: too many pull requests' } : fakeGh()(args));
  const land = (lane, gh) => landLane(r.project, r.state, { lane, leader: { leader: false, why: 'merge leader is a' }, git: ghGit(), gh, door: null, spawnMergeq: spawns() }), gh = fakeGh(), first = land('a', gh).at(-1), n = gh.calls.length;
  assert.match(first, /^a: PR OPENED /); assert.deepEqual(land('a', gh), ['a: PR OPENED https://github.com/o/r/pull/7: lane/a -> o/r main']); assert.equal(gh.calls.length, n, 'its note says it: no gh call');
  const refused = land('b', no).at(-1); assert.match(refused, /^b: NOT OPENED lane\/b: .*too many pull requests/); assert.deepEqual(land('b', no), [refused]);
  assert.deepEqual(followerPrs(r.project, r.state, { git: ghGit(), gh: no, door: null }), []);
  rec(r.state, { kind: 'deliverable', ev: 'refuse', id: Object.values(loadDeliverables(r.state)).find(d => d.data.lane === 'b').id, by: 'controller', data: { tip: b.head, why: 'not this' } });
  const held = land('b', no); assert.match(held[0], /^b: NOT OPENED lane\/b: .*not this/); assert.deepEqual(land('b', no), held);
});

test('a dirty worktree or a held lane: the end pushes nothing, starts no PR step, and says the tick\'s words', () => {
  const r = rig(), d = r.lane('d', 1), h = r.lane('h', 1), mq = spawns();
  fs.writeFileSync(path.join(d.wt, 'wip.txt'), 'half');
  assert.deepEqual(landLane(r.project, r.state, { lane: 'd', now: T0 + 2 * H, spawnMergeq: mq }), [`path to main L:d: at_risk - 1 commit on lane/d not pushed because of 1 uncommitted file in ${d.wt}`]);
  rec(r.state, { kind: 'lane', ev: 'claim', id: 'L:h', by: 'controller', data: { until: new Date(T0 + 5 * H).toISOString().replace(/\.\d{3}Z$/, 'Z') } });
  assert.deepEqual(landLane(r.project, r.state, { lane: 'h', now: T0 + 2 * H, spawnMergeq: mq }), ['path to main L:h: held - lane h is held by the controller until 15:00Z: no push, no merge step']);
  assert.equal(r.onOrigin(d.branch), null); assert.equal(r.onOrigin(h.branch), null); assert.equal(mq.calls.length, 0);
  // the tick reads the same rows: it says nothing again (a lane that stays so with the same why is said once)
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 3 * H }), []);
});

// the holder's accept at the done tip is its word to land the work under the hold (landing.mjs), and a branch that is not on GitHub cannot land: 52 of 58 such accepts were followed by a release
// that only let Norn push (15 to 18 December)
test('a held lane\'s branch is pushed once its holder accepted that tip, and no merge step is queued; a commit after it is the holder\'s again', () => {
  const r = rig(), a = r.lane('a', 1), look = ms => tickPaths(r.state, { project: r.project, now: ms, cli: () => assert.fail('a run was asked for') }).map(x => [x.id, x.act]);
  rec(r.state, { kind: 'lane', ev: 'claim', id: 'L:a', by: 'controller', data: { until: new Date(T0 + 9 * H).toISOString().replace(/\.\d{3}Z$/, 'Z') } });
  assert.deepEqual([look(T0 + 2 * H), r.onOrigin(a.branch)], [[['L:a', 'held']], null]);
  rec(r.state, { kind: 'deliverable', ev: 'accept', id: 'DLV-1', by: 'controller', data: { tip: a.head } });
  assert.deepEqual([look(T0 + 3 * H), r.onOrigin(a.branch)], [[['L:a', 'pushed']], a.head]);
  assert.equal(JSON.parse(fs.readFileSync(lanePathsFile(r.state), 'utf8')).paths.a.state, 'pr');
  later(r, a, 1, T0 + 4 * H);
  assert.deepEqual([look(T0 + 6 * H), r.onOrigin(a.branch)], [[['L:a', 'held']], a.head], 'the accept was for the tip before');
});

// stat-dirty S1 (RUN-b-2687): the lane's commit took a CRLF file under eol=lf (git stores LF), then the worker turned it back to LF:
// `git status` says ` M` (the index holds the CRLF size) beside an empty `git diff`. Nothing is uncommitted, so the end pushes
test('a worktree whose only status line is a size-only file: landLane pushes the branch and the lane is not at_risk', () => {
  const r = rig(), s = r.lane('s', 1, { pre: wt => { fs.writeFileSync(path.join(wt, '.gitattributes'), '* text=auto eol=lf\n'); fs.writeFileSync(path.join(wt, 'f.txt'), 'a\r\nb\r\n'); } }), mq = spawns();
  fs.writeFileSync(path.join(s.wt, 'f.txt'), 'a\nb\n');
  assert.equal(execFileSync('git', ['-C', s.wt, 'status', '--porcelain'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }), ' M f.txt\n', 'git status calls it modified');
  assert.equal(g(s.wt, 'diff', '--name-only'), '', 'its content is the commit\'s');
  const lines = landLane(r.project, r.state, { lane: 's', now: T0 + 2 * H, spawnMergeq: mq });
  assert.equal(lines[0], `path to main L:s: pushed - pushed lane/s ${s.head.slice(0, 7)} (1 commit(s) of ${s.run})`);
  assert.equal(r.onOrigin(s.branch), s.head);
  assert.notEqual(JSON.parse(fs.readFileSync(lanePathsFile(r.state), 'utf8')).paths.s.state, 'at_risk');
});

// work-order W5r2: a fix run on a lane whose PR is open (RUN-b-1835 on #521, RUN-b-1837 on #522) ended DONE and its commit stayed local.
// Both lanes had their next stage queued (RUN-b-1834 H4a, RUN-b-1838 W7), which held their whole path to main. later(r, lane, n): one more
// worker run on the lane, started at its head, n commits, ended DONE. queue(r, lane, ms): the lane's next stage, queued
const queue = (r, l, ms) => rec(r.state, { kind: 'run', ev: 'queue', to: 'queued', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: l.branch.slice('lane/'.length), stage: 'S2', queued: true } }, ms).id;
function later(r, l, n = 1, ms = T0 + 3 * H) {
  const base = g(l.wt, 'rev-parse', 'HEAD');
  for (let i = 0; i < n; i++) { fs.writeFileSync(path.join(l.wt, `fix-${ms}-${i}.txt`), String(i)); g(l.wt, 'add', '.'); g(l.wt, 'commit', '-q', '-m', `fix ${i}`); }
  const head = g(l.wt, 'rev-parse', 'HEAD'), name = l.branch.slice('lane/'.length);
  const run = rec(r.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: name, stage: 'S1-fixci', worktree: l.wt, base } }, ms).id;
  rec(r.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', branch: l.branch, head } }, ms + H / 2);
  return { head, run };
}

test('a DONE run\'s end on a lane with an open PR pushes its new commit to that PR\'s branch', () => {
  const r = rig(), a = r.lane('a', 1), mq = spawns();
  landLane(r.project, r.state, { lane: 'a', now: T0 + 2 * H, spawnMergeq: mq });
  assert.equal(r.onOrigin(a.branch), a.head); assert.equal(JSON.parse(fs.readFileSync(lanePathsFile(r.state), 'utf8')).paths.a.state, 'pr', 'the PR is open');
  queue(r, a, T0 + 2 * H); const f = later(r, a, 1); queue(r, a, T0 + 4 * H);   // one queued before the fix run (1834 < 1835), one after (1838 > 1837)
  const lines = landLane(r.project, r.state, { lane: 'a', now: T0 + 4 * H, spawnMergeq: mq });
  assert.equal(r.onOrigin(a.branch), f.head, 'the fix commit is on the PR\'s branch');
  assert.equal(lines[0], `path to main L:a: pushed - pushed lane/a ${f.head.slice(0, 7)} (2 commit(s) of ${f.run})`);
});

// 24 December: with the fetch that drops the names GitHub no longer has, a branch somebody deleted there (its pull request closed without a merge) was pushed again at every tick
test('a lane branch deleted on GitHub at the tip the walk had pushed is not pushed again, and that is said once; a new commit on it is new work', () => {
  const r = rig(), a = r.lane('a', 1), at = h => tickPaths(r.state, { project: r.project, now: T0 + h * H }).map(x => [x.act, x.note]), row = () => { const { state, why } = JSON.parse(fs.readFileSync(lanePathsFile(r.state), 'utf8')).paths.a; return [state, why]; };
  assert.deepEqual(at(2).map(x => x[0]), ['pushed']); assert.equal(r.onOrigin(a.branch), a.head);
  g(r.origin, 'branch', '-D', a.branch); g(r.repo, 'fetch', '-q', '--prune', 'origin');
  const gone = 'lane/a was deleted on GitHub: Norn does not push it again (push it by hand if it is still to land)';
  assert.deepEqual([at(3), at(4), row(), r.onOrigin(a.branch)], [[['stuck', gone]], [], ['stuck', gone], null]);
  assert.deepEqual(landLane(r.project, r.state, { lane: 'a', now: T0 + 4 * H, spawnMergeq: spawns() }), [`path to main L:a: stuck - ${gone}`], 'asked by hand it said "nothing on its path to main"');
  const f = later(r, a, 1, T0 + 5 * H);
  assert.deepEqual([at(7).map(x => x[0]), r.onOrigin(a.branch), row()[0]], [['pushed'], f.head, 'pr']);
});

test('"was deleted on GitHub" is said of the branch that was there, not of another one at its commit, nor where git keeps no name of it (a clone that fetches main only)', () => {
  const r = rig(), a = r.lane('a', 1), at = h => tickPaths(r.state, { project: r.project, now: T0 + h * H }).map(x => x.act);
  assert.deepEqual(at(2), ['pushed']);
  g(a.wt, 'switch', '-q', '-c', 'lane/a-new');
  const run = rec(r.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'a', stage: 'S2', worktree: a.wt, base: a.head } }, T0 + 3 * H).id;
  rec(r.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', branch: 'lane/a-new', head: a.head } }, T0 + 4 * H);
  assert.deepEqual([at(5)[0], r.onOrigin('lane/a-new')], ['pushed', a.head]);
  const m = rig(), b = m.lane('b', 1), on = h => tickPaths(m.state, { project: m.project, now: T0 + h * H }).map(x => x.note).join();
  g(m.repo, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
  assert.deepEqual([on(2), on(3)].filter(x => /deleted/.test(x)), []); assert.equal(m.onOrigin(b.branch), b.head);
});

for (const requeue of [false, true]) test(`the tick pushes the DONE commit after the next stage is ${requeue ? 're-queued' : 'withdrawn'}`, () => {
  const r = rig(), a = r.lane('a'), id = queue(r, a, T0 + 2 * H);
  const data = requeue ? { why: 're-queue', next: queue(r, a, T0 + 3 * H) } : { why: 'not needed' };
  rec(r.state, { kind: 'run', ev: 'withdraw', id, by: 'controller', data }, T0 + 3 * H);
  const rows = tickPaths(r.state, { project: r.project, now: T0 + 4 * H });
  assert.deepEqual(rows.map(x => [x.id, x.act]), [['L:a', 'pushed']]);
  assert.equal(r.onOrigin(a.branch), a.head);
  const row = pathsOf(r).paths.a;
  assert.deepEqual([row.state, row.run, row.tip], ['pr', a.run, a.head]);
});

function gateForA(r, ...ids) {
  const { items } = loadState(r.state);
  return pathGate(items['L:a'], ids.map(id => items[id]), [], x => ({ tip: x.end.head }));
}

test('pathGate returns the DONE run past a filled queue entry', () => {
  const r = rig(), a = r.lane('a'), id = queue(r, a, T0 + 2 * H);
  rec(r.state, { kind: 'run', ev: 'fill', id, by: 'launcher', data: { next: 'RUN-3' } }, T0 + 3 * H);
  assert.equal(gateForA(r, a.run, id)?.run.id, a.run);
});

// Green before PATH1 too: a live run holds the path even before a DONE run; lost and killed runs still count as work.
test('pathGate never skips a running, lost or killed run to push earlier DONE work', () => {
  const r = rig(), a = r.lane('a');
  const id = rec(r.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'a', stage: 'S2', worktree: a.wt, base: a.head } }, T0 + 2 * H).id;
  assert.equal(gateForA(r, a.run, id), null, 'running');
  const fix = later(r, a, 0, T0 + 2 * H);
  assert.equal(gateForA(r, a.run, id, fix.run), null, 'live even if not last');
  rec(r.state, { kind: 'run', ev: 'lost', id, by: 'status', data: { why: 'stale heartbeat' } }, T0 + 3 * H);
  assert.equal(gateForA(r, a.run, id), null, 'lost');
  rec(r.state, { kind: 'run', ev: 'alive', id, by: 'status', data: {} }, T0 + 4 * H);
  rec(r.state, { kind: 'run', ev: 'kill', id, by: 'owner', data: { why: 'stop work' } }, T0 + 5 * H);
  assert.equal(gateForA(r, a.run, id), null, 'killed');
});

test('a HEAD behind or diverged from origin is never force-pushed', () => {
  const r = rig(), a = r.lane('a', 1, { push: true }), b = r.lane('b', 1, { push: true }), mq = spawns();
  // origin moved on under both (another home's push, a merge queue update): a is behind it, b has its own commit beside it
  const other = path.join(r.t, 'other'); g(r.t, 'clone', '-q', r.origin, other);
  for (const l of ['a', 'b']) { g(other, 'checkout', '-q', `lane/${l}`); fs.writeFileSync(path.join(other, `${l}-o.txt`), 'o'); g(other, 'add', '.'); g(other, '-c', 'user.name=o', '-c', 'user.email=o@o', 'commit', '-q', '-m', `o ${l}`); g(other, 'push', '-q', 'origin', `lane/${l}`); }
  const remote = { a: r.onOrigin(a.branch), b: r.onOrigin(b.branch) };
  g(r.repo, 'fetch', '-q', 'origin');
  const f = later(r, b, 1);
  for (const l of ['a', 'b']) landLane(r.project, r.state, { lane: l, now: T0 + 5 * H, spawnMergeq: mq });
  assert.equal(r.onOrigin(a.branch), remote.a, 'behind: origin keeps its commit'); assert.equal(r.onOrigin(b.branch), remote.b, 'diverged: origin keeps its commit');
  assert.notEqual(remote.b, f.head);
  const paths = JSON.parse(fs.readFileSync(lanePathsFile(r.state), 'utf8')).paths;
  assert.equal(paths.b.state, 'at_risk'); assert.match(paths.b.why, /^\d+ commits? on lane\/b not pushed because the push was refused$/); assert.equal(paths.b.again, true, 'the next tick pushes again by itself');
});

// controller-window H1b (D7, RUN-b-1948): the check-in parked lane lanes-planned while S1 ran; S1 ended DONE and neither its end nor the
// tick pushed it, though the queue said "the tick's path to main pushes it". A park stops new runs, not the landing of finished work
test('a lane parked while its run ran: the DONE end pushes its work and starts the PR step', () => {
  const r = rig(), p = r.lane('p', 1), mq = spawns();
  rec(r.state, { kind: 'lane', ev: 'park', id: 'L:p', by: 'controller', data: { why: 'waits for its next stage' } }, T0 + H / 2);
  const lines = landLane(r.project, r.state, { lane: 'p', now: T0 + 2 * H, spawnMergeq: mq });
  assert.equal(r.onOrigin(p.branch), p.head, 'the parked lane\'s DONE work is pushed');
  assert.deepEqual(lines, [`path to main L:p: pushed - pushed lane/p ${p.head.slice(0, 7)} (1 commit(s) of ${p.run})`, 'mergeq: started pid 4242']);
});

// controller-window H1b (D8): the merge queue holds a row the controller refused at its done tip, and one whose tip holds a dropped deliverable's
// done tip (mergeq.mjs mergeQueue: kinds refused, dropped). A home that only opens PRs holds the same rows: no PR, the same kind in mq/why.json
test('a follower opens no PR for a refused done tip nor for a tip that holds dropped work, and notes why as the queue does', () => {
  const r = rig(), a = r.lane('a', 1, { push: true }), b = r.lane('b', 1, { push: true }), gh = fakeGh();
  const dl = Object.values(loadDeliverables(r.state)), da = dl.find(d => d.data.lane === 'a').id, db = dl.find(d => d.data.lane === 'b').id;
  rec(r.state, { kind: 'deliverable', ev: 'refuse', id: da, by: 'controller', data: { tip: a.head, why: 'not this' } });
  rec(r.state, { kind: 'deliverable', ev: 'drop', id: db, by: 'controller', data: { why: 'dropped by ruling' } });
  const f = later(r, b, 1); g(b.wt, 'push', '-q', 'origin', b.branch); g(b.wt, 'fetch', '-q', 'origin');
  rec(r.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: r.repo, branch: b.branch, tip: f.head, lane: 'b', run: f.run } });
  followerPrs(r.project, r.state, { git: ghGit(), gh, door: null });
  assert.deepEqual(gh.calls.filter(x => x[1] === 'create'), [], 'no PR opened');
  const why = loadMqWhy(r.state);
  assert.equal(why[a.branch].kind, 'refused'); assert.equal(why[b.branch].kind, 'dropped');
  assert.match(why[b.branch].why, new RegExp(`^holds ${db}'s dropped work at ${b.head.slice(0, 7)} \\(dropped by ruling\\)`));
});

// ---------- tick-limit S2 (RM-a-124): the paths walk asks only what can change its answer, and ends at the tick's limit ----------
// git as the tick asks it (real), every call counted; asked(git, branch): a call named that lane's branch
const counted = () => { const calls = [], real = makeGit(); const git = (cwd, args, o) => { calls.push(args); return real(cwd, args, o); }; git.calls = calls; return git; };
const asked = (git, branch) => git.calls.some(args => args.some(a => String(a).includes(branch)));
// stop as the tick hands it in (tick.mjs phaseClock past): (lanes reached, lanes in the walk) -> past the limit; calls kept
const stopAfter = k => { const calls = []; const stop = (i, n) => { calls.push([i, n]); return i >= k; }; stop.calls = calls; return stop; };
const pathsOf = r => JSON.parse(fs.readFileSync(lanePathsFile(r.state), 'utf8'));

test('a lane with no commit past main is asked once, then carried by its row', () => {
  const r = rig(); r.lane('z', 0);
  const first = counted(); tickPaths(r.state, { project: r.project, now: T0 + 2 * H, git: first });
  assert.ok(first.calls.some(a => a[0] === 'rev-list'), 'the first walk counts its commits past main');
  assert.equal(pathsOf(r).paths.z?.state, 'on-main', 'its row says the tip is on main');
  const next = counted(); assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 3 * H, git: next }), []);
  assert.ok(!next.calls.some(a => a[0] === 'rev-list'), 'the next walk carries the row: no count again');
});

test('stop after the first lane: the rows of the lanes not reached are the last file\'s', () => {
  const r = rig(); r.lane('a', 1, { push: true }); r.lane('b', 1, { push: true });
  tickPaths(r.state, { project: r.project, now: T0 + 2 * H });
  const was = pathsOf(r).paths;
  assert.deepEqual([was.a.state, was.b.state], ['pr', 'pr']);
  rec(r.state, { kind: 'lane', ev: 'claim', id: 'L:b', by: 'controller', data: { until: new Date(T0 + 5 * H).toISOString().replace(/\.\d{3}Z$/, 'Z') } });   // b's answer would change: held
  const git = counted(), stop = stopAfter(1);
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 3 * H, git, stop }), []);
  assert.deepEqual(stop.calls, [[0, 2], [1, 2]], 'checked at the top of each lane: stopped after 1 of 2');
  assert.equal(asked(git, 'lane/b'), false, 'b is not reached');
  assert.deepEqual(pathsOf(r).paths, was, 'a judged again, b\'s row carried over: the end write still happens');
});

test('a stopped walk logs no held / stuck / at_risk note again for a lane it did not reach', () => {
  const r = rig(); r.lane('a', 1, { push: true }); const b = r.lane('b', 1);
  fs.writeFileSync(path.join(b.wt, 'wip.txt'), 'half');
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 2 * H }).map(x => [x.id, x.act]), [['L:b', 'at_risk']], 'said once');
  const stop = stopAfter(1);
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 3 * H, stop }), [], 'stopped before b');
  assert.deepEqual(stop.calls, [[0, 2], [1, 2]]);
  assert.equal(pathsOf(r).paths.b.state, 'at_risk', 'b\'s row kept');
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 4 * H }), [], 'the next whole walk: b stays at risk with the same why, said nothing again');
});

test('the next call starts after the last lane reached', () => {
  const r = rig(); for (const n of ['a', 'b', 'c']) r.lane(n, 1, { push: true });
  const reached = [];
  for (let i = 0; i < 4; i++) { const git = counted(); tickPaths(r.state, { project: r.project, now: T0 + (2 + i) * H, git, stop: stopAfter(1) }); reached.push(['a', 'b', 'c'].filter(n => asked(git, `lane/${n}`)).join()); }
  assert.deepEqual(reached, ['a', 'b', 'c', 'a'], 'one lane a call, each after the last: the walk rotates');
  assert.equal(pathsOf(r).cursor, 'a');
  assert.deepEqual(Object.keys(pathsOf(r).paths).sort(), ['a', 'b', 'c'], 'every row kept');
});

// ---------- tick-limit S3 (RM-a-124): the walk reads a lane's branch tip from the ref files, not from one `git rev-parse` per run ----------
// M1 counted 129 `rev-parse --verify -q refs/heads/<branch>` a tick (about 55 s): at() asked one per gated run. tipAsks(git): those calls
const tipAsks = git => git.calls.filter(a => a[0] === 'rev-parse' && a.some(x => String(x).startsWith('refs/heads/')));

test('a walk over three lanes with ended runs asks git no `rev-parse --verify -q refs/heads/...`; the rows hold the same tips', () => {
  const r = rig(), ls = ['a', 'b', 'c'].map(n => r.lane(n, 1)), git = counted();
  assert.deepEqual(tickPaths(r.state, { project: r.project, now: T0 + 2 * H, git }).map(x => [x.id, x.act]), [['L:a', 'pushed'], ['L:b', 'pushed'], ['L:c', 'pushed']]);
  assert.deepEqual(tipAsks(git), [], 'the tips come from the ref files');
  assert.deepEqual(Object.values(pathsOf(r).paths).map(x => x.tip), ls.map(l => l.head));
});

test('a branch whose tip the walk pushed is read again: the row\'s tip is the new one', () => {
  const r = rig(), a = r.lane('a', 1);
  // lane b's run ended on a's branch: two lanes, one branch, one ref read unless the walk moved it
  rec(r.state, { kind: 'lane', ev: 'create', id: 'L:b', by: 'owner', data: { name: 'b' } }, T0);
  const rb = rec(r.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'b', stage: 'S1', worktree: a.wt, base: a.head } }, T0).id;
  rec(r.state, { kind: 'run', ev: 'end', id: rb, by: 'launcher', data: { exit: 0, outcome: 'done', branch: a.branch, head: a.head } }, T0 + H);
  // the push moves the local branch too (a git that commits after it): the next lane on that branch must see the new tip
  let moved = null; const real = counted(), git = (cwd, args, o) => { const out = real(cwd, args, o);
    if (args[0] === 'push' && !moved) { fs.writeFileSync(path.join(a.wt, 'after.txt'), 'x'); g(a.wt, 'add', '.'); g(a.wt, 'commit', '-q', '-m', 'after'); moved = g(a.wt, 'rev-parse', 'HEAD'); }
    return out; }; git.calls = real.calls;
  tickPaths(r.state, { project: r.project, now: T0 + 2 * H, git });
  const p = pathsOf(r).paths;
  assert.equal(p.a.tip, a.head, 'a: the tip before its push');
  assert.ok(moved); assert.equal(p.b.tip, moved, 'b: the branch read again after the push');
});

test('a lane with no branch ref falls back to the run\'s end head', () => {
  const r = rig(), n = r.lane('n', 1);
  g(n.wt, 'checkout', '-q', '--detach'); g(r.repo, 'branch', '-q', '-D', n.branch);
  const git = counted(); tickPaths(r.state, { project: r.project, now: T0 + 2 * H, git });
  assert.equal(pathsOf(r).paths.n.tip, n.head, 'the run\'s recorded end head');
  assert.deepEqual(tipAsks(git), [], 'no ref and a readable repo: git is not asked');
});
