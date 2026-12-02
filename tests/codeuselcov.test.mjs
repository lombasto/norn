// RM-a-92 code-use S9: parseLcov (engine/lib/codeuselcov.mjs) reads an LCOV tracefile in the forms cargo llvm-cov, coverage.py and c8
// write: per file its functions [name, line, count] and its measured lines [line, line, count]; SF paths absolute or relative, either
// separator, stored relative to the repo with `/`; a path outside the repo is left out and named; a file with no hit is kept at 0.
// reads: engine/lib/codeuselcov.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseLcov } from '../engine/lib/codeuselcov.mjs';

const FIX = path.join(import.meta.dirname, 'fixtures', 'codeuse', 'lcov'), read = n => fs.readFileSync(path.join(FIX, n), 'utf8');

test('cargo llvm-cov --lcov (absolute Windows paths): functions with their lines and counts, the measured lines, a crate outside the repo left out', () => {
  const r = parseLcov(read('rust.info'), { root: 'c:/games/hero/' });
  assert.deepEqual(Object.keys(r.files), ['src/main.rs']);
  assert.deepEqual(r.files['src/main.rs'], { f: [['_RNvCs1_4hero4main', 3, 1], ['_RNvCs1_4hero6unused', 9, 0]], b: [[3, 3, 1], [4, 4, 1], [5, 5, 2], [9, 9, 0], [10, 10, 0]] });
  assert.deepEqual(r.outside, ['C:/Users/me/.cargo/registry/src/serde-1.0/src/lib.rs']);
  assert.equal(r.records, 2);
});

test('coverage lcov (relative paths with \\, checksums, TN): the paths with /, a file with no hit kept at 0, no checksum and no test name kept', () => {
  const r = parseLcov(read('python.info'), { root: 'C:\\games\\hero' });
  assert.deepEqual(r.files, {
    'game/play.py': { f: [['Player.move', 4, 3]], b: [[1, 1, 1], [2, 2, 1], [4, 4, 3], [5, 5, 0]] },
    'game/menu.py': { f: [['open_menu', 1, 0]], b: [[1, 1, 0], [2, 2, 0]] },
  });
  assert.deepEqual(r.outside, []);
  const s = JSON.stringify(r);
  assert.doesNotMatch(s, /play_session_secret|gG9DiAv0rX0OnURWaHTeaw|ZmFrZWNo|jump to line/);
});

test('c8 --reporter=lcov (absolute / paths): one file named twice is summed, a path through .. normalised, another project\'s file outside', () => {
  const r = parseLcov(read('c8.info'), { root: 'C:/games/hero' });
  assert.deepEqual(r.files, { 'web/ui.js': { f: [['(anonymous_0)', 1, 1], ['draw', 2, 5]], b: [[1, 1, 1], [2, 2, 1], [3, 3, 5], [4, 4, 1]] } });
  assert.deepEqual(r.outside, ['C:/games/other/x.js']);
  assert.equal(r.records, 3);
});

test('posix roots, CRLF line ends, a relative path climbing out, no SF at all', () => {
  const r = parseLcov('SF:/srv/game/a.py\r\nDA:1,2\r\nend_of_record\r\nSF:../b.py\nDA:1,1\nend_of_record\nSF:c/d.py\nFN:2,f\nDA:2,0\nend_of_record\n', { root: '/srv/game' });
  assert.deepEqual(r.files, { 'a.py': { f: [], b: [[1, 1, 2]] }, 'c/d.py': { f: [['f', 2, 0]], b: [[2, 2, 0]] } });
  assert.deepEqual(r.outside, ['../b.py']);
  assert.deepEqual(parseLcov('TN:x\nDA:1,1\n', { root: '/srv/game' }), { files: {}, outside: [], records: 0 });
});
