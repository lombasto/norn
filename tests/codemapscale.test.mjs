// RM-a-92 code-use S4 (PLAN-code-use 5.4, SPEC 6.3): lib/codemap/scale.mjs - each step of use (-2 tests, -1 not measured, 0 never ran,
// 1..4 the four shares) has a fill, an ink and a word in both themes, no two of the seven looks share a fill, and bandW keeps a band of
// 1 visible beside a band of 1,093 (2 px for 1, at most 26 px, never narrower for a larger number).
// S5: tileScale fills the frame with an opened area, up to TILE_MAX px² a line (a file of 30 lines still carries its name there).
// reads: engine/lib/codemap/scale.mjs, engine/lib/codemap/treemap.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { STEP, STEPS, GROUND, bandW, tileScale, TILE_MAX } from '../engine/lib/codemap/scale.mjs';
import { fitName } from '../engine/lib/codemap/treemap.mjs';

test('STEP: each of the seven steps has a fill, an ink and a word in light and dark; no two looks share a fill; the mock\'s light values', () => {
  assert.deepEqual(STEPS, [-2, -1, 0, 1, 2, 3, 4]);
  for (const s of STEPS) for (const t of ['light', 'dark']) {
    const x = STEP[s][t];
    assert.match(x.fill, /^#[0-9a-f]{6}$/, `step ${s} ${t}: a fill`); assert.match(x.ink, /^#[0-9a-f]{6}$/, `step ${s} ${t}: an ink`);
    assert.ok(STEP[s].word, `step ${s}: a word`);
  }
  for (const t of ['light', 'dark']) assert.equal(new Set(STEPS.map(s => STEP[s][t].fill)).size, 7, `${t}: seven fills`);
  assert.deepEqual([0, 1, 2, 3, 4].map(s => STEP[s].light.fill), ['#d1c9bd', '#bcdcfd', '#84b9f3', '#1f66c4', '#0e3d7e']);
  assert.deepEqual([0, 1, 2, 3, 4].map(s => STEP[s].word), ['never ran', 'under 1 %', '1 to 10 %', '10 to 50 %', 'over 50 %']);
  assert.deepEqual([STEP[-1].word, STEP[-2].word], ['not measured', 'tests']);
  assert.deepEqual([3, 4].map(s => STEP[s].light.ink), ['#ffffff', '#ffffff'], 'white ink on the two darkest');
  assert.equal(STEP[-1].look, 'hatch'); assert.equal(STEP[-2].look, 'hollow'); assert.ok([0, 1, 2, 3, 4].every(s => STEP[s].look === 'solid'));
  assert.deepEqual([STEP[-1].light.line, STEP[-2].light.line, STEP[-2].light.fill], ['#aab2c0', '#7d8bab', '#f4f6fa'], 'the hatch\'s outline; tests: the box\'s ground, a line');
});

test('STEP dark: the ramp keeps its order of lightness and never ran stays clearly apart from the ground', () => {
  const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ramp = [1, 2, 3, 4].map(s => lum(STEP[s].dark.fill));
  for (let k = 1; k < ramp.length; k++) assert.ok(ramp[k] < ramp[k - 1], `dark: step ${k + 1} darker than step ${k}`);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  assert.ok(contrast(STEP[0].dark.fill, GROUND.dark) >= 2, 'dark: never ran is clearly apart from the ground');
  assert.ok(contrast(STEP[0].light.fill, GROUND.light) >= 1.4, 'light: never ran is darker than the ground');
});

test('bandW: 2 px for 1, at most 26 px, never narrower for a larger number; beside 1,093 a band of 10 is 2 px wider than a band of 1', () => {
  const max = 1093, ws = [1, 10, 100, 1093].map(n => bandW(n, max));
  assert.equal(ws[0], 2); assert.ok(ws[3] <= 26); assert.ok(ws.every(w => w >= 2 && w <= 26));
  for (let k = 1; k < ws.length; k++) assert.ok(ws[k] >= ws[k - 1], 'grows with the number');
  assert.ok(ws[1] - ws[0] >= 2, `10 (${ws[1]}) at least 2 px wider than 1 (${ws[0]})`);
  let last = 0;
  for (let n = 1; n <= max; n++) { const w = bandW(n, max); assert.ok(w >= last && w <= 26, `n ${n}`); last = w; }
  assert.equal(bandW(1, 1), 2, 'one band of 1'); assert.ok(bandW(114, 114) <= 26);
});

test('tileScale: a large area fills the frame; 3 files of 30 lines stop at the bound; never above it; a file of 30 lines carries its name there', () => {
  const W = 1398, H = 849;
  assert.equal(tileScale(40187, W, H), W * H / 40187, 'a large area fills the frame');
  assert.equal(tileScale(90, W, H), TILE_MAX, 'an area of 3 files of 30 lines stops at the bound');
  assert.ok(TILE_MAX * 90 < W * H / 4, 'and does not fill the frame');
  assert.equal(tileScale(90, 374, 748), TILE_MAX, 'the phone too');
  for (const n of [1, 10, 90, 500, 5000, 50000]) for (const [w, h] of [[W, H], [374, 748], [200, 100]]) assert.ok(tileScale(n, w, h) <= TILE_MAX, `${n} lines in ${w}x${h}`);
  assert.equal(tileScale(0, W, H), TILE_MAX, 'no lines: the bound');
  const side = Math.sqrt(30 * TILE_MAX);
  for (const name of ['records.mjs', 'frame.mjs', 'codemapdata.mjs']) { const f = fitName(name, side - 1, side - 1, '30'); assert.ok(f && !f.cut, `${name} on a 30-line tile at the bound (${side.toFixed(1)} px)`); }
});
