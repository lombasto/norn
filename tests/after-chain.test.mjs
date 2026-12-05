// after-chain S1 (MAIL-a-684, the Sappers report of 5 Dec: 17 queued runs stuck for days): a queued run's `--after run:RUN-n:<state>`
// is met by RUN-n's successor chain - its fill, its hand-off's continuation, its re-queue - whatever id the work ends under. Each test is
// one reported shape, replayed on SYNTHETIC runs in a temp state dir (fixture ids only, never live state); merged = a real temp repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { queueRun, readiness } from '../engine/lib/runs.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { parseAfter, makeEval, evalAll } from '../engine/lib/after.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
function sandbox() {
  const t = mkTmp('meta-afterchain-');
  const d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks']) fs.mkdirSync(d[k], { recursive: true });
  d.wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  d.brief = () => { const f = path.join(t, 'brief.md'); fs.writeFileSync(f, 'mode: done\n'); return f; };
  d.item = id => loadState(d.state).items[id];
  d.opts = (o = {}) => ({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt(1), notes: d.notes, hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, budget: { max_claude_workers: 4 }, tick: null, brief: d.brief(), notBefore: '2099-01-01T00:00:00Z', ...o });   // never starts here
  d.rec = (ev, data, id, by = 'launcher') => record(d.state, { kind: 'run', ev, id, by, data }, { views: false });
  d.q = o => queueRun(d.opts(o)).run;
  // a synthetic run that started (and ended, outcome null = still running) with no process
  d.ran = ({ outcome = 'done', head, ...data }) => {
    const id = d.rec('start', { kind: 'fake', executor: 'fake', worktree: d.g?.r ?? d.wt(99), ...data }).id;
    if (outcome) d.rec('end', { exit: 0, outcome, ...(head ? { head } : {}) }, id);
    return id;
  };
  // a queued run the fill started as a new run: the queued record is `filled`, the work runs (and ends) under the new id
  d.filled = (o, run = {}) => { const q = d.q(o); const id = d.ran({ lane: o.lane, stage: o.stage, from_queue: q, ...run }); d.rec('fill', { next: id }, q); return { q, id }; };
  d.ev = (id, state = 'merged') => makeEval(d.state)({ kind: 'run', id, state });
  d.row = id => readiness(d.state).find(r => r.id === id);
  return d;
}
// a repo whose branches stand for lanes' work; land(b) rebases b onto main and fast-forwards (a new sha: the run's head is not on main as is)
function repo(d) {
  const r = path.join(d.t, 'repo');
  fs.mkdirSync(r);
  git(r, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false'], ['core.hooksPath', path.join(d.t, 'nohooks')]]) git(r, 'config', k, v);
  const commit = (f, body = f + '\n') => { fs.writeFileSync(path.join(r, f), body); git(r, 'add', f); git(r, 'commit', '-q', '-m', f); return git(r, 'rev-parse', 'HEAD'); };
  commit('a.txt');
  const branch = (name, files) => { git(r, 'checkout', '-q', '-b', name, 'main'); let h; for (const [f, body] of files) h = commit(f, body); git(r, 'checkout', '-q', 'main'); return h; };
  const land = b => { git(r, 'checkout', '-q', b); git(r, 'rebase', '-q', 'main'); git(r, 'checkout', '-q', 'main'); git(r, 'merge', '-q', '--ff-only', b); };
  d.g = { r, commit, branch, land };
  commit('main-moved.txt');
  return d.g;
}
const afterTerms = row => row.terms.filter(t => /after|ruling/.test(t));

test('RUN-1227 shape: after X:merged, X filled as Y, Y DONE and its work rebased onto main - met; the dependant is not held', () => {
  const d = sandbox(), g = repo(d);
  const head = g.branch('feat/x', [['x.txt']]);
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { head });
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(`run:${x}:merged`) });
  assert.deepEqual(d.ev(x), { met: false, gone: null }, 'not on main yet: waits');
  g.land('feat/x');
  assert.deepEqual(d.ev(x), { met: true, gone: null }, `${y}'s work is on main`);
  assert.deepEqual(afterTerms(d.row(dep)), []);
});

test('RUN-1227 shape, landed by its PR: Y DONE, its deliverable latched merged by the PR whose merge resolved a conflict (the head is not on main as it was) - met', () => {
  const d = sandbox(), g = repo(d);
  const head = g.branch('feat/x', [['shared.txt', 'x side\n']]);
  g.commit('shared.txt', 'resolved by the merge\n');   // the PR's merge: the same file, edited while resolving - no patch of the head is on main
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { head });
  const dlv = record(d.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: g.r, branch: 'feat/x', tip: head, lane: 'x', run: y, delivers: 'x', done_utc: '2026-12-05T10:00:00Z', source: 'run' } }, { views: false }).id;
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(`run:${x}:merged`) });
  assert.deepEqual(d.ev(x), { met: false, gone: null }, 'the PR is open: waits');
  record(d.state, { kind: 'deliverable', ev: 'merged', id: dlv, by: 'launcher', data: { how: 'pr', pr: 7, tip: head } }, { views: false });
  assert.deepEqual(d.ev(x), { met: true, gone: null }, 'its deliverable is merged (DLV-MERGED-TRUTH): so is the run');
  assert.deepEqual(d.ev(y), { met: true, gone: null }, 'the same for a condition on Y itself');
  assert.deepEqual(afterTerms(d.row(dep)), []);
});

test('RUN-1091 shape: X filled as Y, Y ended HANDOFF, continued as Z (resume.next): waits while Z runs, met once Z\'s work lands', () => {
  const d = sandbox(), g = repo(d);
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { outcome: 'handoff' });
  const z = d.ran({ lane: 'x', stage: 'S1', resume_of: y, outcome: null });
  d.rec('resume', { next: z, count: 1, max: 3 }, y);
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), priority: 'P0', after: parseAfter(`run:${x}:merged`) });
  assert.deepEqual(d.ev(x), { met: false, gone: null }, 'Z runs: waits, never gone');
  assert.deepEqual(afterTerms(d.row(dep)), [`after run:${x}:merged unmet`]);
  d.rec('end', { exit: 0, outcome: 'done', head: g.branch('feat/x', [['x.txt']]) }, z);
  g.land('feat/x');
  assert.deepEqual(d.ev(x), { met: true, gone: null });
  assert.deepEqual(afterTerms(d.row(dep)), []);
});

test('RUN-1091 shape, continued by hand: the hand-off\'s auto-resume refused, the continuation named it (--parent / resume_of) with no stage - met through the back link', () => {
  for (const link of ['parent', 'resume_of']) {
    const d = sandbox(), g = repo(d);
    const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { outcome: 'handoff' });
    d.rec('resume', { refused: 'auto_resume_max 0', count: 0, max: 0 }, y);
    const z = d.ran({ lane: 'x', [link]: y, outcome: null });   // no stage: successorOf (same lane + stage) cannot find it
    assert.deepEqual(d.ev(x), { met: false, gone: null }, `${link}: Z runs - waits, not gone`);
    d.rec('end', { exit: 0, outcome: 'done', head: g.branch('feat/x', [['x.txt']]) }, z);
    g.land('feat/x');
    assert.deepEqual(d.ev(x), { met: true, gone: null }, `${link}: Z's work landed`);
  }
});

test('RUN-1091 shape, a queued continuation: the hand-off resumed into a QUEUED run, that one filled - the chain is followed to its end', () => {
  const d = sandbox(), g = repo(d);
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { outcome: 'handoff' });
  const { q: rq, id: z } = d.filled({ lane: 'x', stage: 'S1', round: 2, resumeOf: y }, { outcome: null });
  d.rec('resume', { next: rq, count: 1, max: 3, held: 'cap' }, y);
  assert.deepEqual(d.ev(x), { met: false, gone: null });
  d.rec('end', { exit: 0, outcome: 'done', head: g.branch('feat/x', [['x.txt']]) }, z);
  g.land('feat/x');
  assert.deepEqual(d.ev(x), { met: true, gone: null });
});

test('RUN-823 / RUN-672 shape: after X:merged + W:merged, X filled as Y (merged), W re-queued (withdraw.next) and filled (merged) - ready', () => {
  const d = sandbox(), g = repo(d);
  const { q: x } = d.filled({ lane: 'x', stage: 'S1' }, { head: g.branch('feat/x', [['x.txt']]) });
  const w = d.q({ lane: 'w', stage: 'S1', worktree: d.wt(3) });
  const { q: w2 } = d.filled({ lane: 'w', stage: 'S1', round: 2, worktree: d.wt(3), replaces: w }, { head: g.branch('feat/w', [['w.txt']]) });
  d.rec('withdraw', { why: 'DEC-1 re-queued', next: w2 }, w, 'checkin');
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(`run:${x}:merged,run:${w}:merged`) });
  assert.equal(evalAll(d.item(dep).data.after, makeEval(d.state)).met, false);
  g.land('feat/x'); g.land('feat/w');
  assert.deepEqual(evalAll(d.item(dep).data.after, makeEval(d.state)), { met: true, gone: [], conds: [
    { cond: `run:${x}:merged`, met: true, gone: null }, { cond: `run:${w}:merged`, met: true, gone: null }] });
  assert.deepEqual(afterTerms(d.row(dep)), []);
});

test('chains behind them (A5c..A10): c after b:merged after a:merged, each one filled under a new id - each link lets go as the one before lands', () => {
  const d = sandbox(), g = repo(d);
  const { q: a } = d.filled({ lane: 'chain', stage: 'A5a' }, { head: g.branch('feat/a', [['a5a.txt']]) });
  const b = d.q({ lane: 'chain', stage: 'A5b', after: parseAfter(`run:${a}:merged`) });
  const c = d.q({ lane: 'chain', stage: 'A5c', after: parseAfter(`run:${b}:merged`) });
  assert.deepEqual(afterTerms(d.row(b)), [`after run:${a}:merged unmet`]);
  g.land('feat/a');
  assert.deepEqual(afterTerms(d.row(b)), [], 'a landed: b may start');
  const bn = d.ran({ lane: 'chain', stage: 'A5b', from_queue: b, head: g.branch('feat/b', [['a5b.txt']]) });
  d.rec('fill', { next: bn }, b);
  assert.deepEqual(afterTerms(d.row(c)), [`after run:${b}:merged unmet`]);
  g.land('feat/b');
  assert.deepEqual(afterTerms(d.row(c)), [], 'b landed as its fill: c may start');
});
