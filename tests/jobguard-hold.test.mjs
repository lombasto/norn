// RM-48 (lane jobguard-tdz): holdJob never rejects. RUN-b-2921 lost its supervisor at birth: the helper's spawn threw at once, the
// catch ended the hold before its timeout existed (ReferenceError on `t`), the executor's Promise threw and `await holdJob` rejected.
// Both ways a helper can fail to start must resolve { error } (the supervisor then logs "reap: unguarded" and goes on).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { holdJob } from '../engine/lib/jobguard.mjs';

test('holdJob with a helper path `spawn` refuses at once resolves { error } and does not reject', async () => {
  // a NUL in the path makes child_process.spawn throw synchronously, on every OS
  const j = await holdJob(process.pid, { exe: 'no\0such.exe', timeoutMs: 2000 });
  assert.equal(typeof j.error, 'string');
  assert.doesNotMatch(j.error, /before initialization/);
});

test('a helper path that does not exist resolves { error }', async () => {
  const j = await holdJob(process.pid, { exe: path.join(mkTmp('meta-jghold-'), 'none.exe'), timeoutMs: 5000 });
  assert.equal(typeof j.error, 'string');
  assert.doesNotMatch(j.error, /timed out/);
});
