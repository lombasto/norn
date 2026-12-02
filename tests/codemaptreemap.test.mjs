// RM-a-92 code-use S5 (PLAN-code-use 5.4, SPEC 6.4): lib/codemap/treemap.mjs - squarify lays items out as tiles that cover the
// rectangle with no overlap, each tile's area in proportion to its value, the same layout for the same input; fitName says which
// name fits a tile, in the mock's order: the name with its line count under it, both on one line, the name broken at . - _, the name
// alone, the name cut to at least 4 characters and an ellipsis, nothing. The opened area's own layout (frame.mjs areaLayout) at
// 1440 px names at least half of the tiles of this repo's largest area in full (the mock: 135 of 215, 41 more cut).
// reads: engine/lib/codemap/treemap.mjs, engine/lib/codemap/frame.mjs, engine/lib/codemap/scale.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { squarify, fitName, nameW } from '../engine/lib/codemap/treemap.mjs';
import { areaLayout } from '../engine/lib/codemap/frame.mjs';

const items = vs => vs.map((v, i) => ({ i, v })).sort((p, q) => q.v - p.v || p.i - q.i);

test('squarify: the tiles cover the rectangle with no overlap, each tile\'s area in proportion to its value within 1 %, deterministic', () => {
  const vs = [1530, 1234, 944, 792, 749, 702, 666, 584, 555, 443, 400, 333, 297, 120, 96, 60, 30, 30, 12, 5, 1], X = 5, Y = 40, W = 1398, H = 849;
  const t = squarify(items(vs), X, Y, W, H), total = vs.reduce((a, b) => a + b, 0);
  assert.equal(t.length, vs.length); assert.deepEqual(t.map(x => x.i).sort((a, b) => a - b), vs.map((v, i) => i));
  let area = 0;
  for (const x of t) {
    assert.ok(x.x >= X - 1e-6 && x.y >= Y - 1e-6 && x.x + x.w <= X + W + 1e-6 && x.y + x.h <= Y + H + 1e-6, `tile ${x.i} inside`);
    const want = vs[x.i] / total * W * H; assert.ok(Math.abs(x.w * x.h - want) <= want * 0.01, `tile ${x.i}: area ${x.w * x.h} for ${want}`);
    area += x.w * x.h;
  }
  assert.ok(Math.abs(area - W * H) < 1e-3 * W * H, 'they cover the rectangle');
  for (let a = 0; a < t.length; a++) for (let b = a + 1; b < t.length; b++) {
    const p = t[a], q = t[b], ox = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), oy = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
    assert.ok(ox <= 1e-6 || oy <= 1e-6, `tiles ${p.i} and ${q.i} overlap`);
  }
  assert.deepEqual(squarify(items(vs), X, Y, W, H), t, 'the same input, the same layout');
  assert.ok(t.every(x => 'v' in x && 'i' in x), 'the item\'s fields kept');
});

test('squarify: one item fills the rectangle; an empty list gives none', () => {
  assert.deepEqual(squarify([{ i: 7, v: 30 }], 10, 20, 300, 200), [{ i: 7, v: 30, x: 10, y: 20, w: 300, h: 200 }]);
  assert.deepEqual(squarify([], 0, 0, 100, 100), []);
});

test('fitName: the mock\'s order - name over count, name and count on one line, the name broken at . - _, the name alone, cut, nothing', () => {
  assert.deepEqual(fitName('runs.mjs', 180, 240, '1,530'), { lines: ['runs.mjs', '1,530'], count: true, cut: false }, 'the name with its count under it');
  assert.deepEqual(fitName('runs.mjs', 180, 20, '1,530'), { lines: ['runs.mjs 1,530'], count: true, cut: false }, 'name and count on one line');
  const br = fitName('codetargets.mjs', 84, 60, '295');
  assert.deepEqual(br, { lines: ['codetargets', '.mjs', '295'], count: true, cut: false }, 'broken at the dot');
  assert.deepEqual(fitName('lane-out_x.mjs', 50, 80, '9').lines.slice(0, -1).join(''), 'lane-out_x.mjs', 'broken at - and _ too, nothing lost');
  assert.deepEqual(fitName('instructions.mjs', 112, 18, '749'), { lines: ['instructions.mjs'], count: false, cut: false }, 'the name alone');
  const cut = fitName('codesuspects.mjs', 74, 18, '201');
  assert.equal(cut.cut, true); assert.equal(cut.count, false); assert.match(cut.lines[0], /^codes\w*…$/); assert.ok(cut.lines[0].length >= 5);
  assert.ok(nameW(cut.lines[0]) + 8 <= 74, 'the cut name fits');
  assert.equal(fitName('codesuspects.mjs', 30, 18, '201'), null, 'too small for 4 characters: nothing');
  assert.equal(fitName('codesuspects.mjs', 200, 10, '201'), null, 'too low for a line: nothing');
});

test('the largest area of this repo (engine/lib) opened at 1440 px: at least half of its tiles carry their full name', () => {
  const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'lib');
  const files = fs.readdirSync(lib).filter(f => f.endsWith('.mjs')).sort(), lines = files.map(f => fs.readFileSync(path.join(lib, f), 'utf8').split('\n').length);
  const D = { files: files.map(f => `engine/lib/${f}`), lines, step: files.map(() => 0), use: files.map(() => null), areas: [{ id: 'engine/lib', tests: false, files: files.map((f, i) => i), lines: lines.reduce((a, b) => a + b, 0) }],
    views: { hidden: { rows: [[0]], bands: [] }, shown: { rows: [[0]], bands: [] } } };
  assert.ok(files.length > 150, `a large area (${files.length} files)`);
  const L = areaLayout(D, 0, false, 1440), full = L.tiles.filter(t => t.fit && !t.fit.cut).length, cut = L.tiles.filter(t => t.fit && t.fit.cut).length;
  assert.equal(L.tiles.length, files.length);
  assert.ok(full >= files.length / 2, `${full} of ${files.length} named in full (${cut} cut)`);
});
