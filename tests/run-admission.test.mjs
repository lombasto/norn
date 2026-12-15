// Run admission and continuation decisions, with disposable local history and no supervisor or provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { relaunchLost, startRun, readiness, stageChoice, queueOf, runOrder } from '../engine/lib/runs.mjs';
import { pickHalf, pausedHandoffs } from '../engine/lib/pause.mjs';
import { agentsTree } from '../engine/lib/agents.mjs';
import { runCmd } from '../engine/bin/cmd/run.mjs';
import { launchParts, resolveAtFill } from '../engine/lib/launchpolicy.mjs';
import { sessionsOn } from '../engine/lib/instructions.mjs';
import { measureRun } from '../engine/lib/standing.mjs';

function held() {
  const t = mkTmp('norn-held-'), state = path.join(t, 'state', 'demo'), brief = path.join(t, 'brief.md'), pause = path.join(state, 'PAUSED');
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  fs.writeFileSync(brief, 'mode: done\n'); fs.writeFileSync(pause, JSON.stringify({ mode: 'queue' }));
  const write = (ev, data, id) => record(state, { kind: 'run', ev, id, by: 'launcher', data }, { views: false }).id;
  return { t, state, brief, pause, write };
}

test('lost direct and filled workers both queue under a hold and retain one resume on release', () => {
  for (const fromQueue of ['RUN-99', undefined]) {
    const { state, t, brief, pause, write } = held();
    const data = { lane: 'work', executor: 'fake', kind: 'fake' }, id = write('start', data);
    write('lost', { cause: 'gone', why: 'gone' }, id);
    const spec = { ...data, state, brief, worktree: t, locksDir: path.join(t, 'locks'), budget_file: path.join(t, 'budget.json'), paused: [pause], fromQueue };
    fs.writeFileSync(path.join(state, 'runs', `${id}.spec.json`), JSON.stringify(spec));
    const [r] = relaunchLost(state, { start: o => {
      if (o.fromQueue) throw new Error('inherited admission');   // stop a regression before spawn
      return startRun(o);
    } });
    assert.ok(r.next, r.refused);
    const q = loadState(state).items[r.next];
    assert.deepEqual([q.state, q.data.resumes, q.data.resume_of, q.data.priority], ['queued', 1, id, 'P1']);
    assert.equal(readiness(state)[0].ready, false);
    fs.unlinkSync(pause);
    assert.equal(readiness(state)[0].ready, true);
    assert.deepEqual(relaunchLost(state), []);
  }
});

test('a queued --wait succeeds only on DONE, with or without --queue', () => {
  for (const outcome of ['timeout', 'withdraw', 'done', 'stopped']) {
    const { state, t, brief, write } = held(), lines = [];
    const args = ['run', '--executor', 'fake', '--state', state, '--lane', 'work', '--worktree', t, '--brief', brief, '--no-tick', '--wait'];
    if (['timeout', 'done'].includes(outcome)) args.push('--queue');
    const code = runCmd(args, { META_ROOT: t }, line => {
      lines.push(line);
      const q = /^QUEUED (\S+)/.exec(line)?.[1];
      if (!q || outcome === 'timeout') return;
      if (outcome === 'withdraw') { write('withdraw', { why: 'cancelled', intent: { kind: 'withdrawn' } }, q); return; }
      const next = write('start', { lane: 'work', kind: 'fake', executor: 'fake', from_queue: q });
      write('fill', { next }, q); write('end', { exit: 0, outcome }, next);
    }, assert.fail, { waitMs: outcome === 'timeout' ? 0 : 1000 });
    assert.equal(code, outcome === 'done' ? 0 : 1, lines.join('\n'));
    assert.match(lines.at(-1), { timeout: /timed out/, withdraw: /withdrawn/, done: /RUN-2 exited: DONE/, stopped: /RUN-2 exited: STOPPED/ }[outcome]);
  }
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
    const run = loadState(state).items[id], session = sessionsOn(state, project, run.created.slice(0, 10)).find(x => x.run === id);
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
