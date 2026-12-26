// META-TEND P6 (DEC-264, owner DIR-36 / DIR-49): SloppaChoppa's bubble (how much of the weekly growth limit main has used), his line, his mood
// and the pop-up gate: over the limit only, once a day, never while the owner types, one at a time, off unless Settings turns pop-ups on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ORC_STRIPS, ASSETS } from '../engine/dash/norn/assets.mjs';
import { motionAllowed } from '../engine/dash/norn/motion.mjs';
import { POLICY_DEFAULTS } from '../engine/lib/policy.mjs';
import { growthPct, orcLine, orcBadge, moodBand, MOODS, mayAppear, stillOnly, stageBottom, avoidRects, STRIPS, YELL, BURST_LOOPS, moodBurst, playStrip, framePos } from '../engine/dash/norn/orc.mjs';

const HTML = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
const paint = HTML.slice(HTML.indexOf('function paintOrc'), HTML.indexOf('\n}', HTML.indexOf('function paintOrc')));
const voice = POLICY_DEFAULTS.voice, G = (net, limit = 3000) => ({ net, limit }), badge = (net, o = {}) => orcBadge({ growth: G(net, o.limit), voice: { ...voice, ...o } });

test('his line says the two numbers and what they mean: over the limit, room left, less code than a week ago, not counted, no limit', () => {
  assert.equal(orcLine(G(4200)), 'Main grew by 4,200 lines of code in 7 days, 1,200 over the limit. New features wait; repairs and chops do not.');
  assert.equal(orcLine(G(1200)), 'Room for 1,800 more lines of code. Main grew by 1,200 of 3,000 in 7 days.');
  assert.equal(orcLine(G(3000)), 'Room for 0 more lines of code. Main grew by 3,000 of 3,000 in 7 days.');
  assert.equal(orcLine(G(-400)), 'The code shrank by 400 lines in 7 days. Room for 3,400 new ones.');
  assert.match(orcLine(G(null)), /^Main is not counted yet/); assert.match(orcLine(G(500, 0)), /^No growth limit is set/); assert.match(orcLine(null), /^No growth limit is set/);
});

test('the bubble: the percent of the limit in the colour of its band; nothing to show without a limit, a count or a gain, or with the colour off', () => {
  assert.deepEqual([1200, 1600, 2990, 3000, 9000].map(n => { const o = badge(n); return [o.shown, o.badge, o.text, o.mood]; }), [['40%', 'obadge m0', 'ocl m0', 'calm'], ['53%', 'obadge m1', 'ocl m1', 'uneasy'], ['99%', 'obadge m2', 'ocl m2', 'angry'], ['100%', 'obadge m3', 'ocl m3', 'furious'], ['300%', 'obadge m3', 'ocl m3', 'furious']],
    'rounded down: 100% is never said while there is room');
  for (const o of [badge(null), badge(0), badge(-400), badge(4200, { limit: 0 }), badge(4200, { mood_colour: false })]) assert.deepEqual([o.shown, o.text], ['', 'ocl']);
  assert.deepEqual([G(null), G(5, 0), null].map(growthPct), [null, null, null]);
  assert.equal(badge(4200).label, `SloppaChoppa, furious: ${orcLine(G(4200))}`); assert.equal(badge(4200, { mood_face: false }).label, `SloppaChoppa: ${orcLine(G(4200))}`, 'the face off: no mood word');
  assert.equal(badge(null).label, `SloppaChoppa: ${orcLine(G(null))}`, 'not counted: no mood either');
  assert.match(paint, /b\.setAttribute\('aria-label', o\.label\); b\.title = o\.label/, 'a mouse and a screen reader get the same words');
});

test('the mood bands: three edges, in percent of the limit; an edge itself is in the higher band', () => {
  const edges = [voice.mood_uneasy, voice.mood_angry, voice.mood_furious];
  assert.deepEqual([0, 49, 50, 74, 75, 99, 100, 250].map(n => MOODS[moodBand(n, edges)]), ['calm', 'calm', 'uneasy', 'uneasy', 'angry', 'angry', 'furious', 'furious']);
  assert.equal(badge(1200, { mood_uneasy: 40 }).mood, 'uneasy', 'an edge of the project\'s own');
});

test('the face follows the band, with the colour off too; the face off: the calm one always', () => {
  const face = (net, o) => badge(net, o).faces, calm = ['orc-32', 'orc-16'];
  assert.deepEqual([null, 1200, 1600, 2300, 3000].map(n => face(n)), [calm, calm, ['orc-32-uneasy', 'orc-16-uneasy'], ['orc-32-angry', 'orc-16-angry'], ['orc-32-furious', 'orc-16-furious']]);
  assert.deepEqual(face(2300, { mood_colour: false }), ['orc-32-angry', 'orc-16-angry']); assert.deepEqual(face(9000, { mood_face: false }), calm);
  assert.match(paint, /assetImg\(o\.faces\[0\], 'o32'\)/, 'the 32 slot paints the face'); assert.match(paint, /assetImg\(o\.faces\[1\], 'o16'\)/, 'the 16 slot paints the face');
});

test('the pop-up gate: off by default; on, only over the limit and once a day, never while the owner types or while he is there', () => {
  const now = new Date(2026, 11, 25, 23, 30).getTime(), on = { mode: 'on', growth: G(4200), now };
  assert.equal(mayAppear({ growth: G(4200), now }), null, 'pop-ups ship off'); assert.equal(voice.popups, 'off');
  assert.equal(mayAppear(on), '2026-12-25', 'the reader\'s own day, to remember'); assert.equal(mayAppear({ ...on, mode: 'quiet' }), '2026-12-25');
  assert.equal(mayAppear({ ...on, last: '2026-12-25' }), null, 'once a day'); assert.equal(mayAppear({ ...on, last: '2026-12-25', now: now + 3600e3 }), '2026-12-26');
  for (const o of [{ typing: true }, { onStage: true }, { growth: G(3000) }, { growth: G(null) }, { growth: G(4200, 0) }]) assert.equal(mayAppear({ ...on, ...o }), null, JSON.stringify(o));
  assert.match(HTML, /if \(day\) \{ ls\(orcKey\('day'\), day\); ORC\.show\(/, 'the day is kept in this browser before he shows');
});

test('still frames when the mode is quiet or nothing may move; the stage clears Send and the bottom bar; strip times from the art', () => {
  assert.equal(stillOnly('on', true), false); assert.equal(stillOnly('quiet', true), true); assert.equal(stillOnly('on', false), true);
  assert.equal(stageBottom({ innerHeight: 800, avoid: [] }), 16);
  assert.equal(stageBottom({ innerHeight: 800, avoid: [{ top: 700, height: 40 }, { top: 744, height: 56 }, null, { top: 900, height: 10 }] }), 112);
  assert.deepEqual(Object.fromEntries(Object.entries(STRIPS).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0)])),
    { appear: 770, idle: 1800, speak: 740, 'fidget-axe': 1350, 'fidget-look': 2220, chop: 1450, warn: 1280, exit: 1170 });
  for (const [k, v] of Object.entries(STRIPS)) assert.equal(v.length, ORC_STRIPS[k], `${k}: one time per frame of the strip`);
});

test('the stage clears the phone bottom nav: a fixed nav (offsetParent null) is measured by its real rect, a hidden one is skipped; index.html uses it', () => {
  const el = (rect, fixed) => ({ offsetParent: fixed ? null : {}, getBoundingClientRect: () => rect });
  for (const W of [320, 360, 390, 430]) {                                  // every phone width: the nav's own top, no fixed offset
    const nav = { top: 844 - 58, height: 58, width: W }, send = { top: 0, height: 0, width: 0 };
    const r = avoidRects([el(send, false), el(nav, true), null]);
    assert.deepEqual(r, [nav], 'the fixed nav is measured; a display:none Send (0 x 0) is not');
    assert.equal(stageBottom({ innerHeight: 844, avoid: r }), 58 + 12, 'the stage bottom sits above the nav');
  }
  const nav2 = { top: 900 - 72, height: 72, width: 390 };                 // a taller nav (font scale) -> the stage moves with it
  assert.equal(stageBottom({ innerHeight: 900, avoid: avoidRects([el(nav2, true)]) }), 72 + 12);
  const call = HTML.match(/avoid:\s*\(\)\s*=>[^\n]*/)?.[0] ?? '';
  assert.match(call, /avoidRects\(/, 'the dash measures the avoided elements with avoidRects');
  assert.ok(!/offsetParent/.test(call), 'no offsetParent test (null for a position:fixed nav)');
});

// RM-b-33 S3 (owner DIR-b-5): in the furious band he yells - a ~3 s burst of the yell strips when the growth enters the band or rises in it, then
// the furious face again. A burst, not a loop (DEC-683: render on change); nothing moves without motion or with mood_frenzy off.
const B = (prev, n, o = {}) => moodBurst({ prev, n, band: moodBand(growthPct(G(n)), [50, 75, 100]), on: true, motion: true, ...o });
test('the burst plays when the growth enters the furious band and when it rises in it; a repaint, a fall, a first visit or a lower band plays nothing', () => {
  assert.equal(B(2900, 3000), true, 'enters the band'); assert.equal(B(100, 3600), true, 'jumps into it from calm'); assert.equal(B(3200, 3201), true, 'rises in it');
  assert.equal(B(3200, 3200), false, 'a repaint at the same growth'); assert.equal(B(3600, 3200), false, 'a fall in the band'); assert.equal(B(null, 3600), false, 'nothing painted before: not a rise');
  for (const [p, n] of [[100, 1600], [1600, 2300], [2300, 2999], [0, 90]]) assert.equal(B(p, n), false, `${p} -> ${n}: below the band`);
  for (const m of [{ reduced: true }, { quiet: true }, { hidden: true }]) assert.equal(B(2900, 3600, { motion: motionAllowed(m) }), false, JSON.stringify(m));
  for (const [p, n] of [[2900, 3000], [3200, 3201], [100, 9000]]) assert.equal(B(p, n, { on: false }), false, `mood_frenzy off, ${p} -> ${n}`);
  assert.match(paint, /moodBurst\(\{[^}]*motion: motion\(\)/, 'paintOrc asks the root motion class (look.mjs motion())');
  assert.match(paint, /ls\(orcKey\('net'\)/, 'the last growth lives in the meta-orc-* keys, so a reload is not a rise');
});
test('the yell strip times come from one table and the art has that many frames; the stage and the burst share one stepper', () => {
  assert.ok(YELL.length >= 3 && YELL.length <= 4, '3-4 frames');
  for (const b of ['orc-32', 'orc-16']) { const a = ASSETS[`${b}-yell`]; assert.deepEqual([a.w, a.h, a.k], [ASSETS[b].w * YELL.length, ASSETS[b].h, ASSETS[b].k], `${b}-yell: one ${ASSETS[b].w} px frame per time`); }
  const ms = YELL.reduce((a, b) => a + b, 0) * BURST_LOOPS; assert.ok(ms >= 2500 && ms <= 3500, `about 3 s (${ms} ms)`);
  const q = [], seen = []; let ended = 0;   // a fake clock: playStrip steps every frame at its time, BURST_LOOPS passes, then ends once
  playStrip(YELL, BURST_LOOPS, i => seen.push(i), () => ended++, { set: (f, t) => q.push([f, t]), clear: () => {} });
  let t = 0; while (q.length) { const [f, d] = q.shift(); t += d; f(); }
  assert.deepEqual([seen.length, ended, t], [YELL.length * BURST_LOOPS, 1, ms]);
  assert.deepEqual([framePos(4, 0), framePos(4, 3), framePos(1, 0)], ['0% 0', '100% 0', '0% 0']);
  const cleared = []; const stop = playStrip(YELL, 1, () => {}, () => ended++, { set: () => 7, clear: id => cleared.push(id) }); stop();
  assert.deepEqual([cleared, ended], [[7], 1], 'stop() clears the pending frame and never ends');
});
test('a burst stopped from its own frame (motion went away mid-burst) sets no next frame', () => {
  const q = []; let stop = null, n = 0;
  stop = playStrip(YELL, BURST_LOOPS, i => { n++; if (i === 2) stop(); }, () => assert.fail('a stopped burst never ends'), { set: f => { q.push(f); return q.length; }, clear: () => {} });
  while (q.length) q.shift()();
  assert.equal(n, 3, 'frames 0, 1, 2, then nothing');
});
