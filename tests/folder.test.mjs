// W9A (PLAN-W9 3.1): engine/lib/folder.mjs loadFolder, the one loader of a folder of modules (a module registers by being in the folder).
// Its modules sorted by name, a name off the pattern skipped, a module that throws named in the error. The fixture: tests/fixtures/ci-suite-loads.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadFolder } from '../engine/lib/folder.mjs';

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ci-suite-loads', 'lib');
const dirUrl = d => pathToFileURL(path.join(LIB, d) + path.sep);

test('loadFolder: every [a-z][a-z0-9-]*.mjs of the folder, imported, sorted by name; _draft.mjs and notes.txt are skipped', async () => {
  const got = await loadFolder(dirUrl('parts'));
  assert.deepEqual(got.map(x => [x.name, path.basename(x.file), x.mod.part]), [['a', 'a.mjs', 'a1'], ['b', 'b.mjs', 'b']]);
  assert.equal(got[0].file, path.join(LIB, 'parts', 'a.mjs'));
});

test('loadFolder: a module that throws at load fails the load, naming its file', async () => {
  await assert.rejects(loadFolder(dirUrl('broken')), e => /zap\.mjs/.test(e.message) && /zap fails at load/.test(e.message));
});
