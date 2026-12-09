// hand-landed S1 (RM-b-85, DIR-b-35): a lane committed by hand - no run ended DONE on it, so no run's end created its deliverable - gets
// its deliverable at the merge step: norn merge-land (openPrs) creates it (source hand, no run) when a lane record names the branch, then
// records the PR on it. A branch no lane names gets none; a branch whose deliverable exists is untouched; a dropped one stays ended
// (RM-b-69) and the hand case makes a new one. Scratch repo + state (mkTmp), fake gh: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openPrs } from '../engine/lib/mergeland.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { record } from '../engine/lib/records.mjs';
import { loadDeliverables } from '../engine/lib/deliverables.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { fromTemplate } from './helpers/git-template.mjs';
import { checksAnswer } from './helpers/gh-checks.mjs';

test.after(cleanTmp);
const fwd = p => String(p).replace(/\\/g, '/');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
// origin (bare) + co/repo on main: base.txt; norn/b/w (w.txt, committed by hand) pushed
function buildRepo(root) {
  const origin = path.join(root, 'origin'), repo = path.join(root, 'co', 'repo');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env: GENV, windowsHide: true });
  execFileSync('git', ['clone', '-q', origin, repo], { env: GENV, stdio: 'ignore', windowsHide: true });
  g(repo, 'config', 'commit.gpgsign', 'false'); g(repo, 'config', 'core.autocrlf', 'false'); g(repo, 'checkout', '-q', '-b', 'main');
  commit(repo, 'base.txt', 'base\n', 'base'); g(repo, 'push', '-q', '-u', 'origin', 'main');
  g(repo, 'checkout', '-q', '-b', 'norn/b/w', 'main'); const tip = commit(repo, 'w.txt', 'waiver\n', 'chore(slop): the waiver'); g(repo, 'push', '-q', 'origin', 'norn/b/w');
  g(repo, 'checkout', '-q', 'main');
  return { origin, repo, tip };
}
const BR = 'norn/b/w';
// the tested merge (a worktree of main with the branch merged), a state with the lane record (lane: false = none), the remote read as GitHub o/r
function box({ lane = true } = {}) {
  const f = fromTemplate('hand-repo', buildRepo, mkTmp('meta-hand-repo-')), t = path.dirname(path.dirname(f.repo));
  const wt = path.join(t, 'mq', 'merge-w'), state = path.join(t, 'st');
  fs.mkdirSync(state, { recursive: true });
  g(f.repo, 'worktree', 'add', '-q', '--detach', wt, 'origin/main'); g(wt, 'merge', '-q', '--no-ff', '-m', `merge: ${BR}`, `origin/${BR}`);
  const git = makeGit((repo, args, env, input) => (args[0] === 'remote' && args[1] === 'get-url' ? 'https://github.com/o/r.git\n'
    : execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], ...(input === undefined ? {} : { input }), env: GENV })));
  if (lane) record(state, { kind: 'lane', ev: 'create', id: 'L:w', by: 'controller', data: { name: 'w', branch: BR } }, { views: false });
  return { f, wt, state, git };
}
// a fake gh: `pr list` finds the PRs by head (open: one already open, with its title), `pr create` opens one, `pr merge` answers ok
function fakeGh(open = null) {
  const prs = new Map(open ? [[BR, open]] : []), calls = [];
  let n = 40;
  const gh = args => {
    calls.push(args);
    const k = checksAnswer(args); if (k) return k;   // land-waits-for-checks: no required check
    const opt = k => args[args.indexOf(k) + 1];
    if (args[0] === 'pr' && args[1] === 'list') return { code: 0, out: JSON.stringify(prs.has(opt('--head')) ? [prs.get(opt('--head'))] : []), err: '' };
    if (args[0] === 'pr' && args[1] === 'create') { const pr = { url: `https://github.com/o/r/pull/${++n}`, number: n, isDraft: false, autoMergeRequest: null, title: opt('--title') }; prs.set(opt('--head'), pr); return { code: 0, out: pr.url + '\n', err: '' }; }
    if (args[0] === 'pr' && args[1] === 'merge') return { code: 0, out: '', err: '' };
    return { code: 1, out: '', err: 'unexpected gh call' };
  };
  return { gh, calls };
}
const land = (b, gh) => openPrs({ repo: b.f.repo, wt: b.wt, branches: [BR], stateDir: b.state, git: b.git, gh })[0];
const dlvs = b => Object.values(loadDeliverables(b.state));

test('a lane committed by hand: merge-land creates its deliverable (source hand, no run; delivers = the lane brief heading) and records the PR on it', () => {
  const b = box();
  fs.mkdirSync(path.join(b.state, 'briefs'), { recursive: true });
  fs.writeFileSync(path.join(b.state, 'briefs', 'w.md'), '# w: waive the one slop finding\n\nbody\n');
  const r = land(b, fakeGh().gh);
  assert.equal(r.status, 'opened', r.why);
  const [d, ...more] = dlvs(b);
  assert.equal(more.length, 0);
  assert.equal(r.dlv, d.id, 'the PR is recorded on the new deliverable');
  const create = d.history.find(h => h.ev === 'create');
  assert.deepEqual({ ...create.data, done_utc: typeof create.data.done_utc }, { repo: fwd(b.f.repo), branch: BR, tip: b.f.tip, lane: 'w', delivers: 'w: waive the one slop finding', done_utc: 'string', source: 'hand' });
  assert.ok(!('run' in create.data), 'no run made it');
  assert.ok(Number.isFinite(Date.parse(create.data.done_utc)));
  assert.equal(d.history.at(-1).ev, 'pr'); assert.equal(d.history.at(-1).data.url, 'https://github.com/o/r/pull/41');
  // an open PR found on a lane with no brief: delivers is its title
  const b2 = box(), r2 = land(b2, fakeGh({ url: 'https://github.com/o/r/pull/7', number: 7, isDraft: false, autoMergeRequest: { enabledAt: 'x' }, title: 'chore(slop): waive it' }).gh);
  assert.equal(r2.status, 'open', r2.why);
  assert.equal(dlvs(b2)[0].data.delivers, 'chore(slop): waive it');
  assert.equal(dlvs(b2)[0].history.at(-1).data.number, 7);
});

test('a branch no lane record names gets no deliverable; the PR still opens', () => {
  const b = box({ lane: false }), r = land(b, fakeGh().gh);
  assert.equal(r.status, 'opened', r.why);
  assert.equal(r.dlv, null);
  assert.deepEqual(dlvs(b), []);
});

test('a branch whose deliverable exists is untouched; a dropped one stays ended and the hand case creates a new one', () => {
  const b = box();
  const id = record(b.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(b.f.repo), branch: BR, tip: b.f.tip, lane: 'w', run: 'RUN-3', delivers: 'w by a run', done_utc: '2026-12-01T00:00:00.000Z', source: 'run' } }, { views: false }).id;
  const r = land(b, fakeGh().gh);
  assert.equal(r.dlv, id);
  assert.deepEqual(dlvs(b).map(d => [d.id, d.history.map(h => h.ev)]), [[id, ['create', 'pr']]], 'no second deliverable, the PR on the existing one');
  const c = box();
  const old = record(c.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(c.f.repo), branch: BR, tip: c.f.tip, lane: 'w', run: 'RUN-3', delivers: 'old', source: 'run' } }, { views: false }).id;
  record(c.state, { kind: 'deliverable', ev: 'drop', id: old, by: 'owner', data: { why: 'not needed' } }, { views: false });
  const rc = land(c, fakeGh().gh);
  const all = dlvs(c), fresh = all.find(d => d.id !== old);
  assert.equal(all.find(d => d.id === old).state, 'dropped', 'the dropped one stays ended');
  assert.equal(rc.dlv, fresh.id);
  assert.equal(fresh.data.source, 'hand');
  assert.deepEqual(fresh.history.map(h => h.ev), ['create', 'pr']);
});

// lane-state S4a: a reused lane keeps one deliverable across its stages; each stage's `done` carries its own brief's heading, and the PR
// opened after the second stage is titled by it, never by the stage that created the record
test('a second stage\'s PR on a reused lane is titled with its own brief\'s heading (the newest done), not the create\'s', () => {
  const b = box();
  const id = record(b.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(b.f.repo), branch: BR, tip: b.f.tip, lane: 'w', run: 'RUN-3', delivers: 'w S1: the first stage', done_utc: '2026-12-01T00:00:00.000Z', source: 'run' } }, { views: false }).id;
  record(b.state, { kind: 'deliverable', ev: 'done', id, by: 'launcher', data: { run: 'RUN-4', tip: b.f.tip, done_utc: '2026-12-02T00:00:00.000Z', delivers: 'w S2: the second stage' } }, { views: false });
  const fg = fakeGh(), r = land(b, fg.gh);
  assert.equal(r.status, 'opened', r.why); assert.equal(r.dlv, id);
  const create = fg.calls.filter(a => a[0] === 'pr' && a[1] === 'create');
  assert.equal(create.length, 1);
  assert.equal(create[0][create[0].indexOf('--title') + 1], 'w S2: the second stage');
});

// pr-title S1: lane ci-fix's PRs were titled by DLV-b-1 (superseded 25 Nov), the first of its branch, never by DLV-b-129, the live one: merge-land
// reads the branch's live deliverable (deliverables.mjs findDlv live), as the launcher and the create guard do; a superseded one ended like a dropped one
const supersede = (b, id) => record(b.state, { kind: 'deliverable', ev: 'supersede', id, by: 'controller', data: { by: b.f.tip, why: 'landed as PR #8' } }, { views: false });
test('a branch whose first deliverable is superseded and whose later one is live: the PR is titled by the live one\'s newest done, its body names the live one, and the `pr` event is on it', () => {
  const b = box();
  const old = record(b.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(b.f.repo), branch: BR, tip: b.f.tip, lane: 'w', run: 'RUN-3', delivers: 'w / old: the first stage', done_utc: '2026-11-18T00:00:00.000Z', source: 'run' } }, { views: false }).id;
  supersede(b, old);
  const live = record(b.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(b.f.repo), branch: BR, tip: b.f.tip, lane: 'w', run: 'RUN-5', delivers: 'w S1: new work', done_utc: '2026-12-01T00:00:00.000Z', source: 'run' } }, { views: false }).id;
  record(b.state, { kind: 'deliverable', ev: 'done', id: live, by: 'launcher', data: { run: 'RUN-6', tip: b.f.tip, done_utc: '2026-12-02T00:00:00.000Z', delivers: 'w S2: the stage that lands' } }, { views: false });
  const fg = fakeGh();
  let body = null;
  const r = land(b, args => { if (args[0] === 'pr' && args[1] === 'create') body = fs.readFileSync(args[args.indexOf('--body-file') + 1], 'utf8'); return fg.gh(args); });
  assert.equal(r.status, 'opened', r.why);
  const create = fg.calls.find(a => a[0] === 'pr' && a[1] === 'create');
  assert.equal(create[create.indexOf('--title') + 1], 'w S2: the stage that lands');
  assert.ok(body.includes(live) && !body.includes(old), body);
  assert.equal(r.dlv, live);
  const all = loadDeliverables(b.state);
  assert.equal(all[live].history.at(-1).ev, 'pr');
  assert.ok(!all[old].history.some(h => h.ev === 'pr'), 'nothing recorded on the superseded one');
  assert.equal(all[old].state, 'superseded');
});

test('a branch whose only deliverable is superseded: the hand case makes a new one, as after a drop', () => {
  const b = box();
  const old = record(b.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(b.f.repo), branch: BR, tip: b.f.tip, lane: 'w', run: 'RUN-3', delivers: 'old', source: 'run' } }, { views: false }).id;
  supersede(b, old);
  const r = land(b, fakeGh().gh);
  const all = dlvs(b), fresh = all.find(d => d.id !== old);
  assert.equal(all.find(d => d.id === old).state, 'superseded', 'the superseded one stays ended');
  assert.ok(fresh, 'a new deliverable');
  assert.equal(r.dlv, fresh.id);
  assert.equal(fresh.data.source, 'hand');
  assert.deepEqual(fresh.history.map(h => h.ev), ['create', 'pr']);
});
