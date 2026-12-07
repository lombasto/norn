// relocate's moves (the install folder, a renamed worktree) go through policy.mjs' renameRetry with keep: a Windows sharing error
// (an indexer / antivirus holding a file a moment) is retried and the move lands; a failed move leaves its source where it was,
// where a tmp write's failed rename removes its tmp.
// reads: engine/lib/policy.mjs, engine/lib/relocate.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../engine/lib/policy.mjs';
import { mkTmp } from './helpers/tmp.mjs';

// fs.renameSync fails with `code` the first `n` times, then does the real rename; returns the restore
function failRenames(n, code) {
  const sync = fs.renameSync; let left = n;
  fs.renameSync = (a, b) => { if (left > 0) { left--; throw Object.assign(new Error(`${code}: rename`), { code }); } return sync(a, b); };
  return { restore: () => { fs.renameSync = sync; }, left: () => left };
}

test('renameRetry keep: a folder move retries a sharing error and lands', () => {
  const d = mkTmp(), a = path.join(d, 'old'), b = path.join(d, 'new');
  fs.mkdirSync(a); fs.writeFileSync(path.join(a, 'f.txt'), 'x');
  const m = failRenames(3, 'EBUSY');
  try { renameRetry(a, b, { keep: true }); } finally { m.restore(); }
  assert.equal(m.left(), 0); assert.ok(!fs.existsSync(a)); assert.equal(fs.readFileSync(path.join(b, 'f.txt'), 'utf8'), 'x');
});

test('renameRetry keep: a failed move (non-sharing error, or sharing past the tries) leaves the source; without keep the tmp goes', () => {
  const d = mkTmp(), a = path.join(d, 'data.json'), b = path.join(d, 'moved.json');
  fs.writeFileSync(a, '{"keep":1}');
  let m = failRenames(1, 'EXDEV');
  try { assert.throws(() => renameRetry(a, b, { keep: true }), { code: 'EXDEV' }); } finally { m.restore(); }
  m = failRenames(3, 'EPERM');
  try { assert.throws(() => renameRetry(a, b, { tries: 2, keep: true }), { code: 'EPERM' }); } finally { m.restore(); }
  assert.equal(fs.readFileSync(a, 'utf8'), '{"keep":1}'); assert.ok(!fs.existsSync(b));
  m = failRenames(1, 'EXDEV');
  try { assert.throws(() => renameRetry(a, b), { code: 'EXDEV' }); } finally { m.restore(); }
  assert.ok(!fs.existsSync(a));
});
