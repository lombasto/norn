// A writer may still be publishing views when its timestamp is older than the stale threshold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { withLock, withLockAsync, lockRecord } from '../engine/lib/records.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const file = () => path.join(mkTmp('writer-'), 'records.lock');
const immediate = { staleMs: -1, timeoutMs: -1 };

test('two contenders cannot enter while the first writer is publishing', async () => {
  const lk = file(), order = [];
  await withLockAsync(lk, async () => {
    order.push('publish');
    assert.throws(() => withLock(lk, () => order.push('second'), immediate), /lock busy/);
    await assert.rejects(withLockAsync(lk, () => order.push('third'), immediate), /lock busy/);
    order.push('published');
  });
  withLock(lk, () => order.push('next'));
  assert.deepEqual(order, ['publish', 'published', 'next']);
});

for (const lock of [withLock, withLockAsync]) test(`${lock.name}: a replaced lock belongs to its successor even in the same process`, async () => {
  const lk = file(), successor = lockRecord({ token: 'other' });
  await lock(lk, () => {
    fs.unlinkSync(lk);
    fs.writeFileSync(lk, successor);
  });
  assert.equal(fs.readFileSync(lk, 'utf8'), successor);
});

test('a delayed second reaper cannot remove the new writer after a dead holder', async t => {
  const lk = file(), dead = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  assert.equal(dead.status, 0);
  fs.writeFileSync(lk, lockRecord({ pid: dead.pid }));
  const fp = fs.promises, read = fp.readFile;
  const seen = Promise.withResolvers(), resume = Promise.withResolvers();
  let first = true;
  t.mock.method(fp, 'readFile', async (f, ...args) => {
    const text = await read(f, ...args);
    if (f === lk && first) { first = false; seen.resolve(); await resume.promise; }
    return text;
  });
  const delayed = withLockAsync(lk, () => assert.fail('entered during publication'), immediate);
  await seen.promise;
  await withLockAsync(lk, async () => {
    const own = await read(lk, 'utf8');
    resume.resolve();
    await assert.rejects(delayed, /lock busy/);
    assert.equal(await read(lk, 'utf8'), own);
  });
});
