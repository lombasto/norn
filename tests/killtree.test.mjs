// killtree-hub S2 (DEC-a-803 item 4): killTree lives in engine/lib/killtree.mjs, whose static import graph stays small, and the test
// helper tests/helpers/tmp.mjs (imported by nearly every test) reaches no engine/lib/runs.mjs: else the whole-graph PR pick
// (engine/lib/cisuite.mjs pickTests) puts runs.mjs and all it imports behind every test. Pure: reads the module sources.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importsOf } from '../engine/lib/cisuite.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => { try { return fs.readFileSync(path.join(REPO, f), 'utf8'); } catch { return null; } };
// every repo-relative module f reaches through relative imports (static and dynamic, as the pick reads them)
const graph = f => { const seen = new Set(), todo = [f]; while (todo.length) { const m = todo.pop(); if (!seen.has(m)) { seen.add(m); const t = read(m); if (t != null) todo.push(...importsOf(m, t)); } } seen.delete(f); return seen; };

test('engine/lib/killtree.mjs reaches none of runs.mjs, records.mjs, tick.mjs, policy.mjs', () => {
  const g = graph('engine/lib/killtree.mjs');
  assert.ok(g.has('engine/lib/kills.mjs'), 'the graph reader sees the receipt module');
  for (const hub of ['runs', 'records', 'tick', 'policy']) assert.ok(!g.has(`engine/lib/${hub}.mjs`), `killtree.mjs reaches engine/lib/${hub}.mjs: ${[...g].sort().join(' ')}`);
});

test('tests/helpers/tmp.mjs reaches no engine/lib/runs.mjs', () => {
  const g = graph('tests/helpers/tmp.mjs');
  assert.ok(g.has('engine/lib/killtree.mjs'), 'tmp.mjs kills its leftovers through killtree.mjs');
  assert.ok(!g.has('engine/lib/runs.mjs'), `tmp.mjs reaches engine/lib/runs.mjs: ${[...g].sort().join(' ')}`);
});
