// gap #3: a worker run's outcome is its own result (<state>/results/RUN-n/: result.json + HANDOFF.md, written by `norn done`; the
// supervisor passes the directory as META_RESULT_DIR) and nothing else: no result = no-result, whatever its NOTES say. The end
// records outcome_source result | exit | none. A hand-off carries its text; the auto-resume hands it to the next run. FAKE executor, temp dirs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadState, record } from '../engine/lib/records.mjs';
import { makeResult, readResult, writeResult, resultDir, ResultError } from '../engine/lib/result.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { runEnded } from './helpers/wait.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
// META_FILL_SAMPLE: the fill's resource gate is not under test. A busy windows runner (CPU > 90 %) held the hand-off's resume queued
// at the first run's exit fill, and with no tick nothing filled it again: the file waited out the 600 s cap (CI-45433642006, CI-45445221016)
const BASE_ENV = { META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_RUN_STATE: '', META_RESULT: '', META_RESULT_DIR: '', META_NO_TICK: '1', META_FILL_SAMPLE: '{"free_gb":64,"cpu_pct":0}' };
const meta = (args, env = {}) => {
  const r = spawnSync(process.execPath, [META, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...BASE_ENV, ...env } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
function sandbox(brief, { notes = null } = {}) {
  const t = mkTmp('meta-run-result-'), d = { state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), wt: path.join(t, 'wt'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks', 'wt']) fs.mkdirSync(d[k], { recursive: true });
  if (notes !== null) fs.writeFileSync(d.notes, notes);
  d.brief = path.join(t, 'brief.md');
  fs.writeFileSync(d.brief, brief);
  d.end = async () => {
    const r = meta(['run', '--executor', 'fake', '--lane', 'fixer', '--brief', d.brief, '--notes', d.notes, '--worktree', d.wt, '--state', d.state, '--locks', d.locks, '--no-tick']);
    assert.equal(r.code, 0, r.err);
    const id = r.out.match(/RUN-\d+/)[0];
    await runEnded(d.state, id);
    return { id, it: loadState(d.state).items[id], end: loadState(d.state).items[id].end };
  };
  return d;
}

test('makeResult / readResult: outcomes, the why of a stop, the text of a hand-off, the run it names, its age', () => {
  assert.deepEqual(makeResult({ run: 'RUN-3', at: 'T' }).record, { v: 1, run: 'RUN-3', outcome: 'done', at: 'T' });
  assert.throws(() => makeResult({ run: 'RUN-3', outcome: 'stopped' }), ResultError);
  assert.throws(() => makeResult({ run: 'RUN-3', outcome: 'handoff' }), /needs the hand-off text/);
  // oh-handoff S8: a hand-off names what the next run reads first (## Read next, one line per file, or - none)
  assert.throws(() => makeResult({ run: 'RUN-3', outcome: 'handoff', handoff: 'next: step 3' }), /## Read next.*path\[:from-to\] - why.*- none/);
  assert.throws(() => makeResult({ run: 'RUN-3', outcome: 'handoff', handoff: 'next: step 3\n\n## Read next\n' }), /## Read next/, 'the heading without a line');
  assert.equal(makeResult({ run: 'RUN-3', outcome: 'handoff', handoff: 'next: step 3\n\n## Read next\n- engine/lib/a.mjs:10-40 - the parser\n' }).handoff, 'next: step 3\n\n## Read next\n- engine/lib/a.mjs:10-40 - the parser');
  assert.throws(() => makeResult({ run: 'RUN-3', outcome: 'done', handoff: 'x' }), /for --outcome handoff only/);
  assert.throws(() => makeResult({ run: 'RUN-3', outcome: 'done', why: 'x' }), /--why is for --outcome stopped/);
  assert.throws(() => makeResult({ run: 'RUN-3', outcome: 'finished' }), /--outcome must be/);
  assert.throws(() => makeResult({ run: 'x' }), /RUN-n/);
  assert.equal(makeResult({ run: 'RUN-wsl-3' }).record.run, 'RUN-wsl-3', 'a node run (federation) ends itself too');
  const t = mkTmp('meta-run-result-'), dir = resultDir(t, 'RUN-4');
  assert.equal(readResult(dir, { run: 'RUN-4' }), null, 'absent');
  writeResult(dir, { run: 'RUN-4', outcome: 'stopped', why: ' the gate\n is red ', summary: 'tried twice' });
  const at = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')).at;
  assert.deepEqual(readResult(dir, { run: 'RUN-4', since: Date.now() - 60000 }), { outcome: 'stopped', why: 'the gate is red', summary: 'tried twice', at });
  assert.match(readResult(dir, { run: 'RUN-5' }).error, /names "RUN-4"/);
  assert.match(readResult(dir, { run: 'RUN-4', since: Date.now() + 60000 }).error, /before this run started/);
  writeResult(dir, { run: 'RUN-4', outcome: 'handoff', handoff: '# next\nstep 3\n\n## Read next\n- none' });
  assert.equal(fs.readFileSync(readResult(dir, { run: 'RUN-4' }).handoff, 'utf8'), '# next\nstep 3\n\n## Read next\n- none\n');
  fs.rmSync(path.join(dir, 'HANDOFF.md'));
  assert.match(readResult(dir, { run: 'RUN-4' }).error, /handoff without its HANDOFF\.md/);
  fs.writeFileSync(path.join(dir, 'result.json'), '{nope');
  assert.deepEqual(readResult(dir, { run: 'RUN-4' }), { error: 'not JSON' });
});

// lane-state S4a: the result keeps the run's checklist count (the end record takes it from there), so an ended run's progress is its own
test('makeResult / readResult: the checklist count is kept whole, a bad one is refused, none = no key; readResult drops a malformed one', () => {
  const c = { done: 2, total: 3, not_done: 1, not_stated: 0 };
  assert.deepEqual(makeResult({ run: 'RUN-3', at: 'T', checklist: c }).record, { v: 1, run: 'RUN-3', outcome: 'done', checklist: c, at: 'T' });
  assert.deepEqual(makeResult({ run: 'RUN-3', outcome: 'stopped', why: 'x', at: 'T', checklist: { done: 0, total: 3, not_done: 0, not_stated: 3 } }).record.checklist, { done: 0, total: 3, not_done: 0, not_stated: 3 }, 'any outcome');
  assert.deepEqual(makeResult({ run: 'RUN-3', at: 'T', checklist: { ...c, extra: 1 } }).record.checklist, c, 'the four numbers only');
  for (const bad of [{ ...c, not_done: 0 }, { done: -1, total: 1, not_done: 1, not_stated: 1 }, { done: 1.5, total: 3, not_done: 1.5, not_stated: 0 }, { done: 0, total: 0, not_done: 0, not_stated: 0 }, { done: 2, total: 3, not_done: 1 }, 'x'])
    assert.throws(() => makeResult({ run: 'RUN-3', checklist: bad }), err => err instanceof ResultError && /whole numbers that add up to total/.test(err.message), JSON.stringify(bad));
  for (const none of [undefined, null]) assert.equal('checklist' in makeResult({ run: 'RUN-3', at: 'T', checklist: none }).record, false, 'none given: no key');
  const dir = resultDir(mkTmp('meta-run-result-'), 'RUN-4'), file = path.join(dir, 'result.json');
  writeResult(dir, { run: 'RUN-4', checklist: c });
  const at = JSON.parse(fs.readFileSync(file, 'utf8')).at;
  assert.deepEqual(readResult(dir, { run: 'RUN-4' }), { outcome: 'done', checklist: c, at });
  // a hand-written result.json with a count that does not add up: the count is dropped (countsOf -> null), the outcome still reads
  fs.writeFileSync(file, JSON.stringify({ v: 1, run: 'RUN-4', outcome: 'done', checklist: { done: 3, total: 3, not_done: 1, not_stated: 0 }, at }));
  assert.deepEqual(readResult(dir, { run: 'RUN-4' }), { outcome: 'done', at });
});

test('norn done: inside a run it writes META_RESULT_DIR; a hand-off from a file; a run ends itself only; a typo run / no state refuses (exit 2)', () => {
  const t = mkTmp('meta-run-result-'), state = path.join(t, 'state');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(state, 'runs', 'RUN-7.spec.json'), '{}');
  const hf = path.join(t, 'h.md'); fs.writeFileSync(hf, 'state: half way\nnext: step 4\n\n## Read next\n- none\n');
  const env = { META_RUN_ID: 'RUN-7', META_RUN_STATE: state, META_RESULT_DIR: resultDir(state, 'RUN-7') };
  const ok = meta(['done', '--outcome', 'handoff', '--handoff-file', hf, '--summary', 'half way'], env);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.out, /RUN-7 HANDOFF -> .*results\/RUN-7\/result\.json \+ HANDOFF\.md/);
  const r = readResult(resultDir(state, 'RUN-7'), { run: 'RUN-7' });
  assert.equal(r.summary, 'half way');
  assert.equal(fs.readFileSync(r.handoff, 'utf8'), 'state: half way\nnext: step 4\n\n## Read next\n- none\n');
  assert.match(meta(['done', '--outcome', 'handoff'], env).err, /needs the hand-off text/);
  assert.match(meta(['done', '--outcome', 'handoff', '--handoff', 'a', '--handoff-file', hf], env).err, /give one/);
  assert.match(meta(['done', '--outcome', 'handoff', '--handoff-file', path.join(t, 'nope.md')], env).err, /--handoff-file .*ENOENT/);
  assert.match(meta(['done', '--run', 'RUN-8'], env).err, /a run ends itself only/);
  assert.match(meta(['done', '--outcome', 'stopped'], env).err, /needs --why/);
  const typo = meta(['done', '--run', 'RUN-9', '--state', state]);
  assert.equal(typo.code, 2); assert.match(typo.err, /RUN-9 is not a run of/);
  assert.match(meta(['done']).err, /no run/);
  const outside = meta(['done', '--run', 'RUN-7', '--state', state, '--outcome', 'stopped', '--why', 'by hand']);
  assert.equal(outside.code, 0, outside.err);
  assert.equal(readResult(resultDir(state, 'RUN-7'), { run: 'RUN-7' }).why, 'by hand');
  assert.match(meta(['done', '--help']).out, /^usage: norn done/);
});

test('norn done: a landing run (MERGE, resolve) never hands off - it ends done or stopped', () => {
  const t = mkTmp('meta-run-result-'), state = path.join(t, 'state');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  const hf = path.join(t, 'h.md'); fs.writeFileSync(hf, 'next: step 4\n\n## Read next\n- none\n');
  for (const [run, stage] of [['RUN-1', 'MERGE'], ['RUN-2', 'resolve']]) {
    fs.writeFileSync(path.join(state, 'runs', `${run}.spec.json`), JSON.stringify({ stage }));
    const env = { META_RUN_ID: run, META_RUN_STATE: state, META_RESULT_DIR: resultDir(state, run) };
    const h = meta(['done', '--outcome', 'handoff', '--handoff-file', hf], env);
    assert.notEqual(h.code, 0, stage);
    assert.match(h.err, /landing run .*end stopped/, stage);
    assert.equal(readResult(resultDir(state, run), { run }), null, `${stage}: no result written`);
    assert.equal(meta(['done', '--outcome', 'stopped', '--why', 'conflict in a.mjs'], env).code, 0, stage);
  }
});

test('the result is the outcome: a run that ends through the real norn done CLI ends done (source result); the end names its result', async () => {
  const d = sandbox('mode: done\ndone_via: cli\n');
  const { id, end } = await d.end();
  assert.equal(end.outcome, 'done');
  assert.equal(end.outcome_source, 'result');
  assert.equal(end.result, resultDir(d.state, id).split(path.sep).join('/'));
  assert.equal(end.marker_line, undefined, 'no marker line any more');
});

// lane-state S4a: `norn done` counts the brief's checklist against the run's notes and the supervisor's end record keeps that count
// (the fake's own NOTES block comes after the checklist section: it states nothing)
test('the end record keeps the checklist count the real norn done wrote into the result', async () => {
  const d = sandbox('mode: done\ndone_via: cli\n## Checklist\n1. **A**: the first\n2. **B**: the second\n', { notes: '# log\n## Checklist\n1. done - a.mjs\n2. not done - moved to S2\n' });
  const { id, end } = await d.end();
  assert.equal(end.outcome, 'done'); assert.equal(end.outcome_source, 'result');
  const c = { done: 1, total: 2, not_done: 1, not_stated: 0 };
  assert.deepEqual(readResult(resultDir(d.state, id), { run: id }).checklist, c);
  assert.deepEqual(end.checklist, c);
});

test('a stop carries its why; NOTES saying "## DONE" change nothing', async () => {
  const d = sandbox('mode: stopped\n', { notes: '# log\n\n## DONE\n' });
  const { end } = await d.end();
  assert.equal(end.outcome, 'stopped');
  assert.equal(end.why, 'c - fixture says so');
});

test('no result = no-result (source none), even when the NOTES end with ## DONE', async () => {
  const d = sandbox('mode: no-result\n', { notes: '# an earlier run\n\n## DONE\n' });
  const { end } = await d.end();
  assert.equal(end.outcome, 'no-result');
  assert.equal(end.outcome_source, 'none');
});

test('a hand-off: the end names HANDOFF.md and the auto-resume hands it to the next run (its prompt cites it)', async () => {
  const d = sandbox('mode: handoff-once\n');
  const { id, it, end } = await d.end();
  assert.equal(end.outcome, 'handoff');
  assert.ok(end.handoff.endsWith(`results/${id}/HANDOFF.md`), end.handoff);
  assert.equal(fs.readFileSync(end.handoff, 'utf8'), 'next: the fake step\n\n## Read next\n- none\n');
  const next = loadState(d.state).items[id].resume?.next;
  assert.ok(next, 'auto-resumed');
  // the resume is a continuation (supervisor.mjs continuation: queue): the first run's exit fill may start it as a new run (CI 44923548243,
  // windows: RUN-2 filled, no RUN-2.spec.json) - follow the fill. The resource gate is pinned idle (BASE_ENV), so that fill never holds it
  const q = await runEnded(d.state, next), ran = q.state === 'filled' ? q.fill.next : next;
  if (ran !== next) await runEnded(d.state, ran);
  const spec = JSON.parse(fs.readFileSync(path.join(d.state, 'runs', `${ran}.spec.json`), 'utf8'));
  assert.equal(spec.handoffFile, end.handoff);
  assert.equal(loadState(d.state).items[ran].end.outcome, 'done');
  assert.ok(it);
});

test('a crash is its exit (source exit), whatever result it wrote', async () => {
  const { end } = await sandbox('mode: crash\n').end();
  assert.equal(end.outcome, 'crash');
  assert.equal(end.outcome_source, 'exit');
});

// readable-text S4 (PLAN section 5, RM-b-30): the run's own summary line (norn done --summary, kept on its end) reaches the run document: the
// run's details carry it (GET /api/run, the drawer's load; once only a lane's Details read it) - the ended row of the history part is cut
// (runs-size S2b) and has no summary key; a running run has none
test('readable-text S4: /api/run carries an ended run\'s own summary, its row none; a running run has none', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen' } }).id, sum = 'RM-b-9 contract: K16 31->0; pushed bc77b18';
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', summary: sum } });
    const { status, data } = await f.get('/api/agents?project=kestrel&part=history');
    assert.equal(status, 200);
    const row = data.tree.find(n => n.id === id);
    assert.ok(row && !('summary' in row), `the ended row: no summary key: ${JSON.stringify(row)}`);
    const one = await f.get(`/api/run?project=kestrel&run=${id}`);
    assert.equal(one.status, 200); assert.equal(one.data.run.summary, sum, 'the ended run\'s details: its summary');
    const live = (await f.get('/api/agents?project=kestrel&part=live')).data.tree.filter(n => n.state === 'running' && !n.readonly);
    assert.ok(live.length && live.every(n => !('summary' in n)), 'a running run: no summary key');
  } finally { await f.done(); }
});
