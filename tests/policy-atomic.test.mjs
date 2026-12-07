// atomicWrite / atomicWriteAsync (engine/lib/policy.mjs) on Windows: the rename onto a file another process holds open fails
// EPERM / EBUSY / EACCES for a moment (CI-47768668803: POST /api/settings 500 EPERM rename budget.json.dash-<uuid>.tmp). The write
// retries that rename and lands; a non-sharing error still throws at once, and no tmp file is left behind either way.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, atomicWriteAsync } from '../engine/lib/policy.mjs';
import { mkTmp } from './helpers/tmp.mjs';

// fs.renameSync / fs.promises.rename fail with `code` the first `n` times, then do the real rename; returns the restore
function failRenames(n, code) {
  const sync = fs.renameSync, prom = fs.promises.rename, err = () => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
  let left = n;
  fs.renameSync = (a, b) => { if (left > 0) { left--; throw err(); } return sync(a, b); };
  fs.promises.rename = async (a, b) => { if (left > 0) { left--; throw err(); } return prom(a, b); };
  return { restore: () => { fs.renameSync = sync; fs.promises.rename = prom; }, left: () => left };
}
const tmps = d => fs.readdirSync(d).filter(f => f.endsWith('.tmp'));

for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
  test(`atomicWrite: a ${code} on the first renames is retried and the write lands`, () => {
    const d = mkTmp(), f = path.join(d, 'budget.json'); fs.writeFileSync(f, '{"old":1}');
    const m = failRenames(3, code);
    try { atomicWrite(f, '{"new":1}'); } finally { m.restore(); }
    assert.equal(m.left(), 0); assert.equal(fs.readFileSync(f, 'utf8'), '{"new":1}'); assert.deepEqual(tmps(d), []);
  });
  test(`atomicWriteAsync: a ${code} on the first renames is retried and the write lands`, async () => {
    const d = mkTmp(), f = path.join(d, 'budget.json'); fs.writeFileSync(f, '{"old":1}');
    const m = failRenames(3, code);
    try { await atomicWriteAsync(f, '{"new":1}'); } finally { m.restore(); }
    assert.equal(m.left(), 0); assert.equal(fs.readFileSync(f, 'utf8'), '{"new":1}'); assert.deepEqual(tmps(d), []);
  });
}

test('atomicWrite / atomicWriteAsync: a non-sharing rename error throws at once, the target kept and no tmp left', async () => {
  const d = mkTmp(), f = path.join(d, 'budget.json'); fs.writeFileSync(f, '{"old":1}');
  let m = failRenames(1, 'ENOSPC');
  try { assert.throws(() => atomicWrite(f, '{"new":1}'), { code: 'ENOSPC' }); } finally { m.restore(); }
  m = failRenames(1, 'ENOSPC');
  try { await assert.rejects(atomicWriteAsync(f, '{"new":1}'), { code: 'ENOSPC' }); } finally { m.restore(); }
  assert.equal(fs.readFileSync(f, 'utf8'), '{"old":1}'); assert.deepEqual(tmps(d), []);
});
