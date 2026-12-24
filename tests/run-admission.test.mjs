// Run admission and continuation decisions, with disposable local history and the fake executor only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { runEnded, waitForSync } from './helpers/wait.mjs';
import { running } from '../engine/lib/procs.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { startRun, readiness, stageChoice } from '../engine/lib/runs.mjs';
import { fillQueue } from '../engine/lib/fill.mjs';
import { queueOf, runOrder } from '../engine/lib/queueorder.mjs';
import { relaunchLost } from '../engine/lib/relaunch.mjs';
import { pickHalf, pausedHandoffs } from '../engine/lib/pause.mjs';
import { agentsTree } from '../engine/lib/agents.mjs';
import { runCmd } from '../engine/bin/cmd/run.mjs';
import { launchParts, resolveAtFill } from '../engine/lib/launchpolicy.mjs';
import { sessionsOn } from '../engine/lib/instructions.mjs';
import { measureRun } from '../engine/lib/standing.mjs';
import { localDay } from '../engine/lib/clock.mjs';

function held() {
  const t = mkTmp('norn-held-'), state = path.join(t, 'state', 'demo'), brief = path.join(t, 'brief.md'), pause = path.join(state, 'PAUSED');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  fs.writeFileSync(brief, 'mode: done\n'); fs.writeFileSync(pause, JSON.stringify({ mode: 'queue' }));
  const write = (ev, data, id) => record(state, { kind: 'run', ev, id, by: 'launcher', data }, { views: false }).id;
  return { t, state, brief, pause, write };
}

test('lost filled and direct workers wait in order, spend one retry on release and hand off under the current budget', async () => {
  const { state, t, brief, pause, write } = held(), gate = path.join(t, 'go'), budget_file = path.join(t, 'budget.json');
  const budget = { weekly_stop_pct: 70 }, live = { seven_day_pct: 80, at_utc: '2026-12-14T12:00:00Z' };
  fs.writeFileSync(budget_file, JSON.stringify({ weekly_stop_pct: 90 }));   // relaxed since the lost runs
  fs.writeFileSync(brief, `mode: handoff\nuntil: ${gate}\n`);
  for (const [lane, fromQueue] of [['filled', 'RUN-99'], ['direct', undefined]]) {
    const data = { lane, executor: 'fake', kind: 'fake' }, id = write('start', { ...data, from_queue: fromQueue });
    write('lost', { cause: 'gone', why: 'gone' }, id);
    const worktree = path.join(t, lane); fs.mkdirSync(worktree);
    const spec = { ...data, state, brief, worktree, locksDir: path.join(t, 'locks'), budget_file, budget, live, paused: [pause], fromQueue, policy: { trigger_on_exit: false } };
    fs.writeFileSync(path.join(state, 'runs', `${id}.spec.json`), JSON.stringify(spec));
  }
  const lost = relaunchLost(state, { start: o => {
    if (o.fromQueue) throw new Error('inherited admission');   // stop a regression before spawn
    return startRun(o);
  } });
  for (const { id, next, refused } of lost) {
    assert.ok(next, refused);
    const items = loadState(state).items, q = items[next];
    assert.deepEqual([q.state, q.data.resumes, q.data.resume_of, q.data.priority, items[id].resume.count], ['queued', 1, id, 'P1', 1]);
  }
  assert.deepEqual(readiness(state).map(r => [r.lane, r.position, r.ready]), [['filled', 1, false], ['direct', 2, false]]);
  assert.deepEqual(fillQueue(state), []);
  assert.deepEqual(relaunchLost(state), []);
  fs.unlinkSync(pause);
  const starts = fillQueue(state);
  // Hold again before the hand-offs so even a stale guard can only queue a second retry.
  fs.writeFileSync(pause, JSON.stringify({ mode: 'queue' }));
  fs.writeFileSync(budget_file, JSON.stringify(budget));
  fs.writeFileSync(gate, '');
  const ended = await Promise.all(starts.map(s => runEnded(state, s.next)));
  assert.deepEqual(starts.map(s => s.queued), lost.map(r => r.next));
  for (const [i, it] of ended.entries()) {
    assert.deepEqual([it.data.from_queue, it.data.resume_of, it.data.resumes, it.end.outcome], [lost[i].next, lost[i].id, 1, 'handoff']);
    assert.deepEqual(it.resume, { refused: 'weekly 80.0 % (live) >= guard 70 %', count: 1, max: 2 });
  }
  assert.deepEqual(readiness(state), []);
});

// Write the end before the first poll, as when the supervisor finishes during delegateWait.
async function queuedWait(outcome, { pid, alive, waitMs = outcome === 'timeout' ? 0 : 1000 } = {}) {
  const { state, t, brief, write } = held(), lines = [];
  const args = ['run', '--executor', 'fake', '--state', state, '--lane', 'work', '--worktree', t, '--brief', brief, '--no-tick', '--wait'];
  if (['timeout', 'done'].includes(outcome)) args.push('--queue');
  const code = await runCmd(args, { META_ROOT: t }, line => {
    lines.push(line);
    const q = /^QUEUED (\S+)/.exec(line)?.[1];
    if (!q || outcome === 'timeout') return;
    if (outcome === 'withdraw') { write('withdraw', { why: 'cancelled', intent: { kind: 'withdrawn' } }, q); return; }
    const next = write('start', { lane: 'work', kind: 'fake', executor: 'fake', from_queue: q });
    write('fill', { next }, q); write('end', { exit: 0, outcome, supervisor_pid: pid }, next);
  }, assert.fail, { alive, waitMs });
  return { code, lines };
}

test('a queued --wait succeeds only on DONE, with or without --queue', async () => {
  for (const outcome of ['timeout', 'withdraw', 'done', 'stopped']) {
    const { code, lines } = await queuedWait(outcome);
    assert.equal(code, outcome === 'done' ? 0 : 1, lines.join('\n'));
    assert.match(lines.at(-1), { timeout: /timed out/, withdraw: /withdrawn/, done: /RUN-2 exited: DONE/, stopped: /RUN-2 exited: STOPPED/ }[outcome]);
  }
});

test('--wait lets the loop reap the supervisor between probes; a live supervisor still times out', async () => {
  let live = true, probes = 0;
  setImmediate(() => { live = false; });
  const alive = pid => { assert.equal(pid, process.pid); probes++; return live; };
  const ended = await queuedWait('done', { pid: process.pid, alive, waitMs: 2000 });
  assert.equal(ended.code, 0, ended.lines.join('\n'));
  assert.ok(probes >= 2);
  assert.equal(ended.lines.at(-1), 'RUN-2 exited: DONE');
  const stuck = await queuedWait('done', { pid: process.pid, waitMs: 0 });
  assert.equal(stuck.code, 1);
  assert.equal(stuck.lines.at(-1), 'RUN-2 --wait: timed out waiting for supervisor exit');
});

test('--wait sees an unreaped child exit without /proc', { skip: process.platform === 'win32' && 'Windows has no zombie processes' }, async () => {
  const child = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  // Block this parent until the kernel reports Z. A turn here would let libuv reap our evidence.
  waitForSync(() => execFileSync('ps', ['-o', 'stat=', '-p', String(child.pid)], { encoding: 'utf8', windowsHide: true }).trim().startsWith('Z'),
    { what: 'unreaped child', capMs: 10000 });
  const alive = pid => running(pid, { proc: null });
  assert.equal(alive(child.pid), true, 'kill(pid, 0) still answers');
  const { code, lines } = await queuedWait('done', { pid: child.pid, alive, waitMs: 5000 });
  assert.equal(code, 0, lines.join('\n'));
  assert.equal(alive(child.pid), false, 'the waiter let libuv reap its child');
});

test('dispatch, refill, instructions and standing context agree on roles regardless of lane', () => {
  const { t, state, write } = held(), file = path.join(t, 'project.json');
  const project = { schema: 1, name: 'demo', title: 'Demo', root: t.replace(/\\/g, '/'), policy: { launch: { roles: { merge: 'lean', checkin: 'controller' }, memory: { merge: 'on' } } } };
  fs.writeFileSync(file, JSON.stringify(project));
  const measured = [], expected = [];
  for (const [lane, stage, role, kind = 'worker'] of [['mq', 'MERGE', 'merge'], ['work', 'resolve', 'merge'], ['merge-policy', 'S1', 'worker'],
    ['door', 'S2', 'worker'], ['work', 'S3', 'worker'], ['mq', 'S4', 'worker'], ['checkin', 'MERGE', 'checkin', 'checkin']]) {
    const d = { executor: 'claude', kind, lane, stage }, fill = resolveAtFill({ ...d, refill: { project_file: file, meta: t } }).spec;
    const [profile, memory] = { merge: ['lean', 'on'], worker: ['full', 'off'], checkin: ['controller', 'on'] }[role];
    for (const p of [launchParts({ project, ...d }), fill]) assert.deepEqual([p.profile.name, p.memory], [profile, memory], lane);
    const id = write('start', { ...d, launch_profile: fill.profile.name, memory: fill.memory === 'off' ? 'off' : undefined });
    const run = loadState(state).items[id], session = sessionsOn(state, project, localDay(run.created)).find(x => x.run === id);
    assert.deepEqual([session.role, session.memory], [role, memory === 'on'], lane);
    const m = measureRun(run);
    measured.push([lane, stage, m.role, m.profile]); expected.push([lane, stage, role, profile]);
  }
  assert.deepEqual(measured, expected);
});

test('home-qualified IDs use creation order, including same-time local numeric ties', () => {
  const { state, write } = held(), ids = ['RUN-89', 'RUN-b2-3', 'RUN-b2-10', 'RUN-c-1'];
  const data = { executor: 'local', kind: 'cli', lane: 'work', stage: 'S1' };
  const events = ids.map((id, i) => ({ id, kind: 'run', by: 'launcher', ev: 'start', seq: i + 1, ts: `2026-11-01T00:00:0${i}Z`, data }));
  fs.writeFileSync(path.join(state, 'runs.jsonl'), events.reverse().map(e => JSON.stringify(e)).join('\n') + '\n');
  const runs = Object.values(loadState(state).items).reverse();
  assert.equal(stageChoice(state, data).id, ids.at(-1));
  assert.equal(pickHalf(state, { n: 1 }).pick[0].id, ids.at(-1));
  assert.deepEqual(agentsTree(runs).map(r => r.id), ids);
  assert.deepEqual(queueOf(runs.map(r => ({ ...r, state: 'queued', created: '2026-11-01T00:00:00Z' }))).map(r => r.id), ids);
  assert.deepEqual(ids.slice().reverse().map(id => ({ id })).sort(runOrder).map(r => r.id), ids);
  for (const id of ids) write('end', { exit: 0, outcome: 'handoff', paused: true }, id);
  assert.deepEqual(pausedHandoffs(state).map(r => r.id), ids);
});
