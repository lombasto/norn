// atomicWrite / atomicWriteAsync (engine/lib/atomic.mjs), the one way a file is replaced: on Windows the rename onto a file another process
// holds open fails EPERM / EBUSY / EACCES for a moment (CI-47768668803: POST /api/settings 500 EPERM). The write tries that rename again and
// lands; any other error throws at once; the old file stays whole and no temp file is left either way. That no module renames by itself is
// a row of tests/repo-greps.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, atomicWriteAsync } from '../engine/lib/atomic.mjs';
import { mkTmp } from './helpers/tmp.mjs';

// fs.renameSync / fs.promises.rename fail with `code` the first `n` times, then do the real rename; returns the restore
function failRenames(n, code) {
  const sync = fs.renameSync, prom = fs.promises.rename, err = () => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
  let left = n;
  fs.renameSync = (a, b) => { if (left > 0) { left--; throw err(); } return sync(a, b); };
  fs.promises.rename = async (a, b) => { if (left > 0) { left--; throw err(); } return prom(a, b); };
  return { restore: () => { fs.renameSync = sync; fs.promises.rename = prom; }, left: () => left };
}
const WRITES = { atomicWrite, atomicWriteAsync };
const fixture = () => { const d = mkTmp(), f = path.join(d, 'budget.json'); fs.writeFileSync(f, '{"old":1}'); return { d, f }; };
const only = (d, f, text) => { assert.equal(fs.readFileSync(f, 'utf8'), text); assert.deepEqual(fs.readdirSync(d), [path.basename(f)], 'no temp file left'); };

for (const [name, write] of Object.entries(WRITES)) {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) test(`${name}: a ${code} on the first renames is tried again and the write lands`, async () => {
    const { d, f } = fixture(), m = failRenames(3, code);
    try { await write(f, '{"new":1}'); } finally { m.restore(); }
    assert.equal(m.left(), 0); only(d, f, '{"new":1}');
  });
  test(`${name}: another rename error throws at once, a rename refused to the last try throws too: the old file whole, no temp file`, async () => {
    for (const [n, code] of [[1, 'ENOSPC'], [Infinity, 'EPERM']]) {
      const { d, f } = fixture(), m = failRenames(n, code);
      try { await assert.rejects(async () => write(f, '{"new":1}'), { code }); } finally { m.restore(); }
      only(d, f, '{"old":1}');
    }
  });
  test(`${name}: a temp file that cannot be written whole (a full disk) throws and is removed`, async () => {
    const { d, f } = fixture(), sync = fs.writeFileSync, prom = fs.promises.writeFile;
    const half = (t, by) => { by(t, '{"ne'); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
    fs.writeFileSync = t => half(t, sync); fs.promises.writeFile = async t => half(t, sync);
    try { await assert.rejects(async () => write(f, '{"new":1}'), { code: 'ENOSPC' }); } finally { fs.writeFileSync = sync; fs.promises.writeFile = prom; }
    only(d, f, '{"old":1}');
  });
  test(`${name}: dir makes the missing folder; without it the write throws and makes none`, async () => {
    const d = mkTmp(), f = path.join(d, 'a', 'b', 'x.json');
    await assert.rejects(async () => write(f, '1'), { code: 'ENOENT' }); assert.deepEqual(fs.readdirSync(d), []);
    await write(f, '1', { dir: true }); only(path.dirname(f), f, '1');
  });
}
test('atomicWriteAsync: writes of one file at the same time never share a temp file: each lands whole, the file is one of them', async () => {
  const { d, f } = fixture(), texts = Array.from({ length: 8 }, (_, i) => String(i).repeat(5000));
  await Promise.all(texts.map(t => atomicWriteAsync(f, t)));
  assert.ok(texts.includes(fs.readFileSync(f, 'utf8'))); assert.deepEqual(fs.readdirSync(d), ['budget.json']);
});
