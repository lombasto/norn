// Run admission and continuation decisions, with disposable local history and no supervisor or provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { relaunchLost, startRun, readiness } from '../engine/lib/runs.mjs';
import { runCmd } from '../engine/bin/cmd/run.mjs';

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
