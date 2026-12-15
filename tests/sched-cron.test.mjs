// Only an injected crontab: -l returns the current table or the given failure, - replaces the whole table.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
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

const schedule = interval_min => cron.plan({ ...job, interval_min }).files[0].content.split(' cd ')[0];
test('cron uses steps only for even divisions of an hour or day', () => {
  assert.equal(schedule(15), '*/15 * * * *');
  assert.equal(schedule(60), '0 */1 * * *');
  assert.equal(schedule(120), '0 */2 * * *');
  for (const n of [7, 45, 90, 300]) assert.match(schedule(n), /^\* \* \* \* \* \[ /);
});

// Run just the guard with a fake date, after cron unescapes %. Never run the command after &&.
const sh = process.platform === 'win32' ? path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../bin/sh.exe') : '/bin/sh';
test('45 and 90 minutes stay evenly spaced across hour and day boundaries', { skip: !existsSync(sh) && 'no POSIX shell' }, () => {
  const minutes = [0, 15, 44, 45, 60, 89, 90, 120, 135, 150, 180, 1350, 1395, 1440, 1485, 1500, 1530];
  for (const n of [45, 90]) {
    const when = schedule(n);
    assert.doesNotMatch(when, /(?<!\\)%/);
    const guard = when.slice('* * * * * '.length).split('\\%').join('%');
    const script = `PATH=/usr/bin:/bin
date() { [ "$1" = '+%s' ] && echo "$((minute * 60 + 17))"; }
for minute in ${minutes.join(' ')}; do ${guard} echo "$minute"; done
`;
    const due = execFileSync(sh, ['-s'], { input: script, encoding: 'utf8' }).trim().split(/\s+/).map(Number);
    assert.deepEqual(due, minutes.filter(m => m % n === 0));
  }
});

test('invalid intervals never install or disable a task; removing one ignores its cadence', () => {
  const other = '# keep\n', tab = other + cron.plan(job).files[0].content;
  for (const interval_min of [-1, 1.5, '45', null, undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const io = fake(tab), o = { ...job, interval_min };
    assert.throws(() => schedApply('install', cron, o, 'cron', io), /positive whole number/);
    assert.deepEqual(io.writes, []);
    assert.deepEqual(schedApply('remove', cron, o, 'cron', io), ["scheduler cron 'demo' removed"]);
    assert.deepEqual(io.writes, [other]);
  }
  const io = fake(tab), off = { ...job, interval_min: 0 };
  assert.deepEqual(cron.plan(off).files, []);
  assert.deepEqual(schedApply('install', cron, off, 'cron', io), ["scheduler cron 'demo' removed (every 0 min: off)"]);
  assert.deepEqual(io.writes, [other]);
});
