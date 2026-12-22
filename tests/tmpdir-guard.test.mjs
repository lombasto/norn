// META-GTP-CI TMPDIR-1 (DEC-60): no test keeps a state dir straight in os.tmpdir(). liveRuns lists every sibling state dir, so such a
// test scans the runner's whole (never cleaned) temp dir and its result depends on what earlier runs left there.
// The guard reads the text of every tests/ file, so a new test anywhere can turn it red: every pick takes it (RM-b-73).
// reads: **
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS = path.dirname(fileURLToPath(import.meta.url)), ENGINE = path.join(TESTS, '..', 'engine');
const HELPER = path.join(TESTS, 'helpers', 'tmp.mjs'), SELF = fileURLToPath(import.meta.url);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
  const f = path.join(d, e.name);
  if (e.isDirectory()) return (['fixtures', 'golden'].includes(e.name) && d === TESTS) || e.name === 'target' ? [] : walk(f);
  return /\.m?js$/.test(e.name) ? [f] : [];
});

test('tmpdir guard: no test file calls os.tmpdir() itself - every temp dir comes from helpers/tmp.mjs mkTmp (<mkdtemp>/state/<project>)', () => {
  const bad = [];
  for (const f of walk(TESTS)) {
    if (f === HELPER || f === SELF) continue;
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (/tmpdir\s*\(/.test(l)) bad.push(`${path.relative(TESTS, f)}:${i + 1}`); });
  }
  assert.deepEqual(bad, [], 'use mkTmp() from tests/helpers/tmp.mjs, never os.tmpdir() directly');
});

// 2026-12-22: Norn's leftovers filled a PC's temp folder (22 GB) under names nothing could tell from another program's. What the engine
// makes there it makes through scratch.mjs, in the one folder the tick tidies; the other files on this list only compare or name the path
test('tmpdir guard: the engine makes its temp folders and files through scratch.mjs alone', () => {
  const uses = walk(ENGINE).filter(f => /tmpdir\s*\(/.test(fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, ''))).map(f => path.relative(ENGINE, f).split(path.sep).join('/'));
  assert.deepEqual(uses.sort(), ['lib/codeuse.mjs', 'lib/derelict.mjs', 'lib/models.mjs', 'lib/scope.mjs', 'lib/scratch.mjs'], 'use mkScratch() or scratchHome() from engine/lib/scratch.mjs');
});
