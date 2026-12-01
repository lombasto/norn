// RM-b-20 S3: the one pytest reader (engine/lib/junit.mjs) - a junit xml (xunit1) from a Norn-run pytest -> one case-log row per
// cases.json id. Proven against a recorded junit.xml (tests/fixtures/pytest-junit): no pytest is needed to run this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readJunit } from '../engine/lib/junit.mjs';
import { scanPytest } from '../engine/lib/testimpact.mjs';

const FIX = path.join(import.meta.dirname, 'fixtures', 'pytest-junit');
const XML = fs.readFileSync(path.join(FIX, 'junit.xml'), 'utf8'), PY = fs.readFileSync(path.join(FIX, 'tests', 'test_a.py'), 'utf8');

test('readJunit: one row per scanPytest id of the file, the skipped case left out', () => {
  const rows = readJunit(XML), want = scanPytest('tests/test_a.py', PY).map(c => c.id).filter(id => !id.endsWith('::test_skipped'));
  assert.deepEqual(rows.map(r => r.id).sort(), want.sort());
  assert.ok(rows.every(r => r.file === 'tests/test_a.py'));
  assert.ok(rows.some(r => r.id === 'tests/test_a.py::TestCalc::test_method'), 'the class chain comes from the classname past the module path');
});

test('readJunit: the rows of one parametrized id are summed into one (ok only when every param passed); ms from time', () => {
  const by = Object.fromEntries(readJunit(XML).map(r => [r.id, r]));
  assert.deepEqual(by['tests/test_a.py::test_param'], { id: 'tests/test_a.py::test_param', file: 'tests/test_a.py', ms: 10, ok: false });
  assert.deepEqual(by['tests/test_a.py::test_plain'], { id: 'tests/test_a.py::test_plain', file: 'tests/test_a.py', ms: 1, ok: true });
});

test('readJunit: rebase prefixes the path (a gate run in a folder below the project folder)', () => {
  const rows = readJunit(XML, { rebase: 'solve-shack' });
  assert.ok(rows.length && rows.every(r => r.file === 'solve-shack/tests/test_a.py' && r.id.startsWith('solve-shack/tests/test_a.py::')), JSON.stringify(rows));
  assert.deepEqual(readJunit(XML, { rebase: 'solve-shack/' }).map(r => r.id), rows.map(r => r.id), 'a trailing slash is the same folder');
});

test('readJunit: empty, malformed and null text give no rows', () => {
  for (const t of ['', '<x', 'not xml at all', null, undefined, '<testsuite><testcase name="a"'])
    assert.deepEqual(readJunit(t), [], JSON.stringify(t));
});
