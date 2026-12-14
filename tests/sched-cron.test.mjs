// Only an injected crontab: -l returns the current table or the given failure, - replaces the whole table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adapterFor, schedApply } from '../engine/lib/sched/index.mjs';

const cron = adapterFor('cron'), job = { name: 'demo', interval_min: 15, node: '/node', meta: '/demo' };
function fake(tab) {
  const writes = [];
  return { writes, run(cmd, args, input) {
    assert.equal(cmd, 'crontab');
    if (args[0] === '-l') return typeof tab === 'string' ? { status: 0, stdout: tab } : tab;
    assert.deepEqual(args, ['-']); writes.push(input); tab = input; return { status: 0 };
  } };
}

test('an uncertain crontab read stops install, remove and disable without a write', () => {
  for (const read of [
    { status: null, error: new Error('ETIMEDOUT'), signal: 'SIGTERM' },
    { status: 1, stderr: 'permission denied' }, { status: 1, stderr: '' },
    { status: 1, stderr: 'no crontab for me\npermission denied' },
    { status: 1, stdout: 'partial', stderr: 'no crontab for me' },
    { status: 0, stdout: 'partial', error: new Error('ENOBUFS') },
    { status: 0, stdout: null },
  ]) {
    const io = fake(read);
    for (const [op, interval_min] of [['install', 15], ['remove', 15], ['install', 0]])
      assert.throws(() => schedApply(op, cron, { ...job, interval_min }, 'cron', io), /crontab -l failed/);
    assert.deepEqual(io.writes, []);
  }
});

test('confirmed absence permits first install; removal does not create an empty table', () => {
  const io = fake({ status: 1, stdout: '', stderr: 'no crontab for me\n' });
  assert.deepEqual(schedApply('remove', cron, job, 'cron', io), ["scheduler cron 'demo': not installed"]);
  cron.install(job, io);
  assert.deepEqual(io.writes, [cron.plan(job).files[0].content]);
});

test('only the named job changes; comments, empty lines, variables and other jobs survive', () => {
  const before = '# mail\n\nMAILTO=ops\n', after = '0 1 * * * backup\n\n*/5 * * * * other # norn:demo-2\n\n';
  const io = fake(before + '*/5 * * * * old # norn:demo\n' + after);
  cron.install(job, io); cron.remove(job, io);
  assert.deepEqual(io.writes, [before + after + cron.plan(job).files[0].content, before + after]);
});
