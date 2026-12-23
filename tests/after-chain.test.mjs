// after-chain S1 (MAIL-a-684, the Sappers report of 5 Dec: 17 queued runs stuck for days): a queued run's `--after run:RUN-n:<state>`
// is met by RUN-n's successor chain - its fill, its hand-off's continuation, its re-queue - whatever id the work ends under. Each test is
// one reported shape, replayed on SYNTHETIC runs in a temp state dir (fixture ids only, never live state); merged = a real temp repo.
// reads: engine/bin/cmd/run.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { queueRun, readiness } from '../engine/lib/runs.mjs';
import { requeueRun } from '../engine/lib/requeue.mjs';
import { RunError, RunRefused } from '../engine/lib/runerrors.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { renderDigest } from '../engine/lib/views.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { parseAfter, makeEval } from '../engine/lib/after.mjs';
import { evalAll } from '../engine/lib/queuewords.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fileURLToPath } from 'node:url';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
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

test('Sappers RUN-1202 / RUN-1211 as home a found it: Y DONE, its DLV with no merged event, its tip merged into main by an outside integration merge (not Norn\'s merge queue) - met, and an answer asked before the merge is asked again', () => {
  const d = sandbox(), g = repo(d);
  const head = g.branch('norn/x', [['x.txt'], ['x2.txt']]);
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { head });
  record(d.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: g.r, branch: 'norn/x', tip: head, lane: 'x', run: y, delivers: 'x', done_utc: '2026-12-05T10:00:00Z', source: 'run' } }, { views: false });
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(`run:${x}:merged`) });
  assert.deepEqual(d.ev(x), { met: false, gone: null }, 'asked (and memoized) before the merge');
  // the controller's gate: an integration branch takes the tip with another lane's work and main, then main fast-forwards to its merge
  g.branch('norn/other', [['o.txt']]);
  git(g.r, 'checkout', '-q', '-b', 'norn/trees', 'main'); git(g.r, 'merge', '-q', '--no-ff', '-m', `Merge norn/x (${y})`, 'norn/x'); git(g.r, 'merge', '-q', '--no-ff', '-m', 'Merge norn/other', 'norn/other');
  git(g.r, 'checkout', '-q', 'main'); git(g.r, 'merge', '-q', '--ff-only', 'norn/trees'); git(g.r, 'branch', '-q', '-D', 'norn/trees', 'norn/x', 'norn/other');
  assert.deepEqual(d.ev(x), { met: true, gone: null }, 'its tip is on main by ancestry, however it got there');
  assert.deepEqual(afterTerms(d.row(dep)), []);
});

// 22 December: git started once per run whose worktree is gone, to say so (14 s of every tick of one project). No git on the PATH here: a call that
// started one would count as failed
test('makeGit answers for a folder that is gone without starting git', () => {
  const keep = process.env.PATH, git = makeGit(), gone = path.join(mkTmp('meta-gonewt-'), 'wt');
  process.env.PATH = '';
  try {
    assert.equal(git(gone, ['rev-parse', 'HEAD'], { allowFail: true }), null);
    assert.deepEqual(git(gone, ['merge-tree'], { status: true }), { code: 128, out: '', err: '' });
    assert.throws(() => git(gone, ['rev-parse', 'HEAD']), /git rev-parse: no folder/);
    assert.equal(git.failed, 0, 'an answer, not a git that never started');
    git(path.dirname(gone), ['rev-parse', 'HEAD'], { allowFail: true }); assert.equal(git.failed, 1, 'the folder that is there is asked');
  } finally { process.env.PATH = keep; }
});

// after-memo S1: one slow git on a loaded machine (a timeout: no exit code) once read as "not merged" and was memoized until main moved
test('a landing check whose git call fails is not memoized: the next evaluation asks again and sees merged', () => {
  const d = sandbox(), g = repo(d);
  const head = g.branch('feat/x', [['x.txt']]);
  const { q: x } = d.filled({ lane: 'x', stage: 'S1' }, { head });
  g.land('feat/x');
  let down = true;
  const gitx = makeGit((cwd, a, env, input) => {
    if (down) throw Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' });
    const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8', windowsHide: true, input, ...(env ? { env: { ...process.env, ...env } } : {}) });
    if (r.status !== 0) throw Object.assign(new Error(`git ${a[0]} exited ${r.status}`), { status: r.status, stdout: r.stdout });
    return r.stdout;
  });
  gitx.real = true;   // the live git's path: its answers go through the memo (<common>/norn-memo.json)
  const ev = () => makeEval(d.state, { git: gitx })({ kind: 'run', id: x, state: 'merged' });
  assert.deepEqual(ev(), { met: false, gone: null }, 'git timed out: not known yet - not met, not gone');
  down = false;
  assert.deepEqual(ev(), { met: true, gone: null }, 'asked again (main did not move): merged');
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

test('RUN-1091 shape, before the next session is started: a hand-off its supervisor still decides on is waited for, one it refused is gone', () => {
  const d = sandbox(); repo(d);
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { outcome: 'handoff' });
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), priority: 'P0', after: parseAfter(`run:${x}:merged`) });
  assert.deepEqual(d.ev(x), { met: false, gone: null });
  assert.deepEqual(afterTerms(d.row(dep)), [`after run:${x}:merged unmet`], 'never "needs a ruling" between two sessions');
  d.rec('resume', { refused: 'cap 2/2', count: 2, max: 2 }, y);
  assert.deepEqual(d.ev(x), { met: false, gone: `${x} (via ${y}) ended handoff` });
});

// RUN-b-1408 (22 December) was held 6 min for a ruling behind a run whose supervisor had died and which Norn relaunched by itself
test('a dead run Norn relaunches by itself holds its gate like one that runs; its relaunch refused, or a stall that may live on: gone', () => {
  const d = sandbox(); repo(d);
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { outcome: null }), { q: s, id: t } = d.filled({ lane: 'z', stage: 'S1' }, { outcome: null });
  d.rec('lost', { cause: 'gone', why: 'supervisor pid 7 gone without an end record' }, y); d.rec('lost', { cause: 'stale', why: 'heartbeat 201 s old' }, t);
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), priority: 'P0', after: parseAfter(`run:${x}:merged`) });
  assert.deepEqual([d.ev(x), d.ev(s)], [{ met: false, gone: null }, { met: false, gone: `${s} (via ${t}) lost` }]);
  assert.deepEqual(afterTerms(d.row(dep)), [`after run:${x}:merged unmet`], 'never "needs a ruling" while the relaunch is due');
  d.rec('resume', { refused: 'cap 2/2', count: 2, max: 2 }, y);
  assert.deepEqual(d.ev(x), { met: false, gone: `${x} (via ${y}) lost` });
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

// RUN-b-3274 (16 December): queued after run:RUN-b-3271:done, its own stage's stopped run - the newest later run of that lane and stage was itself
test('a stage queued again behind the run it replaces never waits for itself: the condition needs a ruling; another dependant follows the stage to the new run', () => {
  const d = sandbox();
  const a = d.ran({ lane: 'x', stage: 'S1', outcome: 'stopped' }), cond = `run:${a}:done`;
  const again = d.q({ lane: 'x', stage: 'S1', after: parseAfter(cond) }), dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(cond) });
  assert.deepEqual(makeEval(d.state)(parseAfter(cond)[0], again), { met: false, gone: `${a} ended stopped` });
  assert.deepEqual(d.ev(a, 'done'), { met: false, gone: null }, 'asked by anyone else: the stage goes on as the queued run');
  assert.match(afterTerms(d.row(again)).join(), /needs a ruling.* ended stopped/);
  assert.deepEqual(afterTerms(d.row(dep)), [`after ${cond} unmet`]);
  const said = id => digest(d.state, {}, {}).sections.queued.find(r => r.id === id).after;
  assert.deepEqual([said(again)[0].gone, said(dep)[0].gone], [`${a} ended stopped`, null], 'the digest asks it the same way');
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

test('a check-in chains behind a run that went on under another id: after X:ended, X filled as the live Y in that worktree - not refused as lane busy', () => {
  const d = sandbox(), wt = d.wt(5);
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1', worktree: wt }, { worktree: wt, outcome: null });
  assert.equal(d.item(y).state, 'running');
  assert.ok(d.q({ lane: 'x', stage: 'S2', worktree: wt, caller: 'checkin', after: parseAfter(`run:${x}:ended`) }), 'chained behind Y through X');
  assert.throws(() => d.q({ lane: 'x', stage: 'S3', worktree: wt, caller: 'checkin' }), e => e instanceof RunRefused && /lane busy/.test(e.message), 'unchained: still refused');
});

test('norn run / requeue --after on a run withdrawn with nothing that continues it is refused, saying so; ended, a re-queued or a re-dispatched one passes', () => {
  const d = sandbox();
  const w = d.q({ lane: 'w', stage: 'S1', worktree: d.wt(3) });
  d.rec('withdraw', { why: 'DEC-9 discarded' }, w, 'checkin');
  const refused = st => e => e instanceof RunError && e.message.startsWith(`--after run:${w}:${st}: ${w} was withdrawn (DEC-9 discarded) and no run continues it: it can never be met`);
  assert.throws(() => d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(`run:${w}:merged`) }), refused('merged'));
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(`run:${w}:ended`) });
  assert.ok(dep, 'ended: met at once, never stranded');
  assert.throws(() => requeueRun({ state: d.state, run: dep, after: parseAfter(`run:${w}:done`), by: 'checkin', why: 'DEC-10' }), refused('done'));
  assert.equal(d.item(dep).state, 'queued', 'a refusal changes nothing');
  const again = d.ran({ lane: 'w', stage: 'S1', outcome: null });   // re-dispatched: the same lane + stage continues it
  assert.ok(d.q({ lane: 'dep2', stage: 'S2', worktree: d.wt(4), after: parseAfter(`run:${w}:merged`) }), `${again} continues it`);
});

test('the digest and norn status list every queued run whose after: can no longer be met, first, with the ways to rule on it', () => {
  const d = sandbox();
  const { q: x, id: y } = d.filled({ lane: 'x', stage: 'S1' }, { outcome: 'stopped' });
  const dep = d.q({ lane: 'dep', stage: 'S2', worktree: d.wt(2), after: parseAfter(`run:${x}:merged`) });
  const ok = d.q({ lane: 'ok', stage: 'S2', worktree: d.wt(3) });
  const dg = digest(d.state, {}, { dlv: [], ready: readiness(d.state) });
  assert.deepEqual(dg.sections.stranded, [{ id: dep, lane: 'dep', stage: 'S2', gone: [`run:${x}:merged: ${x} (via ${y}) ended stopped`] }]);
  assert.equal(dg.counts.stranded, 1);
  const text = renderDigest(dg);
  const lines = text.split(/\r?\n/), at = lines.findIndex(l => l.includes('# 0d CAN NEVER START (an after: condition can no longer be met; rule on each) (1)'));
  assert.ok(at >= 0 && at < lines.findIndex(l => l.includes('# 1 Finished')), 'first, before the finished work');
  assert.ok(lines[at + 1].startsWith(`- ${dep} dep S2: run:${x}:merged: ${x} (via ${y}) ended stopped - re-point it (norn requeue ${dep} --after`), lines[at + 1]);
  assert.ok(!text.includes(`- ${ok} ok S2:`), 'a run that only waits is not listed');
  d.rec('landed', { why: 'DEC-11 counted merged' }, y, 'checkin');
  assert.equal(digest(d.state, {}, { dlv: [], ready: readiness(d.state) }).sections.stranded, undefined, 'the ruling clears it');
});

test('norn stop without --intent names the flag (it read as if the intent were a positional word); a bad --intent names the value', () => {
  const d = sandbox();
  const q = d.q({ lane: 'x', stage: 'S1' });
  const cli = (...a) => spawnSync(process.execPath, [META, 'stop', q, '--as', 'controller', '--state', d.state, '--locks', d.locks, ...a], { encoding: 'utf8', windowsHide: true,
    env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' } });
  const bare = cli('--why', 'x');
  assert.equal(bare.status, 2);
  assert.ok(bare.stderr.includes('stop needs --intent: a stop says what is meant by it - --intent "<superseded-by RUN-n | '), bare.stderr);
  const bad = cli('--intent', 'killed');
  assert.equal(bad.status, 2);
  assert.ok(bad.stderr.includes('--intent "killed": a stop says what is meant by it - one of: '), bad.stderr);
  assert.equal(d.item(q).state, 'queued', 'a refused stop changes nothing');
});
