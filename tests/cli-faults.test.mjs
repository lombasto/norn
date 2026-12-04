// cli-faults S1 (MAIL-a-619, MAIL-b-428): norn requeue re-points every waiter of the old id (each run condition kind) and keeps every
// --after given (norn run --queue too); norn collide allow takes a home-prefixed case id (COL-b-n).
// reads: engine/lib/after.mjs, engine/lib/collide.mjs, engine/lib/intents.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { queueRun, queueSpecPath } from '../engine/lib/runs.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { casesOf, actionsOf } from '../engine/lib/intents.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
function sandbox(home) {
  const t = mkTmp('cli-faults-'), d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks']) fs.mkdirSync(d[k], { recursive: true });
  if (home) fs.writeFileSync(path.join(d.state, 'home.json'), JSON.stringify({ id: home }));
  d.wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  d.brief = () => { const f = path.join(t, 'brief.md'); fs.writeFileSync(f, 'mode: done\n'); return f; };
  d.item = id => loadState(d.state).items[id];
  d.opts = (o = {}) => ({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt(1), notes: d.notes, hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, budget: { max_claude_workers: 4 }, tick: null, brief: d.brief(), ...o });
  d.ran = (data) => { const id = record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', worktree: d.wt(99), ...data } }, { views: false }).id;
    record(d.state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false }); return id; };
  d.cli = args => { const r = spawnSync(process.execPath, [META, ...args, '--state', d.state], { encoding: 'utf8', windowsHide: true,
    env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' } }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
  return d;
}

test('norn requeue re-points every queued waiter of the old id, for each run condition kind (merged, ended, done, reviewed)', () => {
  const d = sandbox(), s1 = d.ran({ lane: 'base', stage: 'S1' });
  const old = queueRun(d.opts({ lane: 'up', stage: 'U1', after: parseAfter(`run:${s1}:merged`) })).run;
  const waiters = ['merged', 'ended', 'done', 'reviewed'].map((k, i) => [k, queueRun(d.opts({ lane: `w${i}`, stage: 'W', worktree: d.wt(10 + i), after: parseAfter(`run:${old}:${k},run:${s1}:done`) })).run]);
  const both = queueRun(d.opts({ lane: 'w9', stage: 'W', worktree: d.wt(19), after: parseAfter(`run:${old}:merged,run:${old}:reviewed`) })).run;
  const r = d.cli(['requeue', old, '--priority', 'P1', '--why', 'DEC-1', '--as', 'controller']);
  assert.equal(r.code, 0, r.out + r.err);
  const next = r.out.match(/REQUEUED RUN-\d+ -> (RUN-\d+)/)?.[1];
  assert.ok(next, r.out);
  for (const [k, w] of waiters) {
    const want = parseAfter(`run:${next}:${k},run:${s1}:done`);
    assert.deepEqual(d.item(w).data.after, want, `${k}: the waiter names the new id`);
    assert.deepEqual(JSON.parse(fs.readFileSync(queueSpecPath(d.state, w), 'utf8')).after, want, `${k}: its queue spec too`);
  }
  assert.deepEqual(d.item(both).data.after, parseAfter(`run:${next}:merged,run:${next}:reviewed`), 'every condition naming the old id');
});

test('norn requeue and norn run --queue keep every --after given', () => {
  const d = sandbox(), a = d.ran({ lane: 'a', stage: 'A' }), b = d.ran({ lane: 'b', stage: 'B' }), c = d.ran({ lane: 'c', stage: 'C' });
  const q = d.cli(['run', '--executor', 'fake', '--lane', 'q', '--stage', 'Q1', '--brief', d.brief(), '--worktree', d.wt(2), '--locks', d.locks, '--queue',
    '--after', `run:${a}:merged`, '--after', `run:${b}:ended`]);
  assert.equal(q.code, 0, q.out + q.err);
  const qid = q.out.match(/RUN-\d+/)?.[0];
  assert.deepEqual(d.item(qid).data.after, parseAfter(`run:${a}:merged,run:${b}:ended`), 'norn run --queue');
  const r = d.cli(['requeue', qid, '--after', `run:${b}:done`, '--after', `run:${c}:merged,run:${a}:ended`, '--why', 'DEC-1', '--as', 'controller']);
  assert.equal(r.code, 0, r.out + r.err);
  const next = r.out.match(/-> (RUN-\d+)/)?.[1];
  assert.deepEqual(d.item(next).data.after, parseAfter(`run:${b}:done,run:${c}:merged,run:${a}:ended`), 'norn requeue');
});

test('norn collide allow takes a home-prefixed case id (COL-b-n)', () => {
  const d = sandbox('b');
  const id = record(d.state, { kind: 'collision', ev: 'open', by: 'launcher', data: { key: 'territory:x>y', kind: 'territory', grade: null, verdict: 'hold', door: 'fill',
    a: { lane: 'x' }, b: { lane: 'y' }, files: [], files_n: 0, why: 'test' } }, { views: false }).id;
  assert.match(id, /^COL-b-\d+$/);
  const r = d.cli(['collide', 'allow', id, '--as', 'owner', '--why', 'they touch other files']);
  assert.equal(r.code, 0, r.out + r.err);
  assert.deepEqual(actionsOf(casesOf(d.state)[id]).map(a => a.action), ['allow']);
  assert.equal(d.cli(['collide', 'show', id]).code, 0);
});
