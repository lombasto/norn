// META-TEND P6 (DEC-264, owner DIR-36 / DIR-49): SloppaChoppa's badge, his line and the pop-up gate - only a NEW warn-level finding,
// once each, the daily cap, never while the owner types, Mute, one at a time, pop-ups off unless Settings turns them on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ORC_STRIPS, ASSETS } from '../engine/dash/norn/assets.mjs';
import { badgeCount, bestAction, orcLine, inWords, badgeLabel, orcBadge, moodBand, MOODS, mayAppear, logAppearance, stillOnly, stageBottom, avoidRects, STRIPS, YELL, BURST_LOOPS, moodBurst, playStrip, framePos } from '../engine/dash/norn/orc.mjs';

const now = Date.parse('2026-11-14T12:00:00Z');
const rows = [
  { id: 'a', severity: 'high', new: true, first_seen: '2026-11-14T11:00:00Z', why: 'MEMORY.md is over 200 lines.', go: { tab: 'docs', ins: 'm' } },
  { id: 'b', severity: 'medium', new: false, first_seen: '2026-11-10T00:00:00Z', why: 'x', go: { tab: 'tests' } },
  { id: 'c', severity: 'low', new: true, first_seen: '2026-11-14T11:30:00Z', why: 'y', go: { tab: 'docs', doc: 1 } }];

test('the badge: warn-level findings new since the Guard was last opened (never opened = new today); low never counts', () => {
  assert.equal(badgeCount(rows, 0), 1);
  assert.equal(badgeCount(rows, Date.parse('2026-11-09T00:00:00Z')), 2);
  assert.equal(badgeCount(rows, now), 0, 'opening the Guard clears it');
  assert.equal(badgeLabel(2), 'SloppaChoppa: two new findings');
});

test('his line: a template with the number in plain words; the one best action goes to the tab that fixes it', () => {
  assert.equal(inWords(3), 'three'); assert.equal(inWords(0), 'no'); assert.equal(inWords(21), '21');
  assert.equal(orcLine({ rows, fresh: 1 }), 'One new finding. The worst: MEMORY.md is over 200 lines.');
  assert.equal(orcLine({ rows, fresh: 0 }), 'Three open findings. The worst: MEMORY.md is over 200 lines.');
  assert.equal(orcLine({ rows: [] }), 'Nothing open. The tree is tended.');
  assert.equal(orcLine({ rows: [], pending: true }), 'Still looking: the instruction-file scan is running.', 'an unfinished scan is not a tended tree');
  assert.deepEqual(bestAction(rows), { label: 'Fix it in Docs', go: { tab: 'docs', ins: 'm' }, row: rows[0] });
  assert.equal(bestAction([{ go: { tab: 'slop', jump: 'slop-S-f' } }]).label, 'Fix it in Slop', 'a branch block is fixed from its Slop row');
  assert.deepEqual(bestAction([]).go, { tab: 'slop' });
});

test('the pop-up gate: off by default, then once per new warn finding, the daily cap, typing, one at a time', () => {
  assert.equal(mayAppear({ rows, now }).ok, false, 'pop-ups ship off');
  const on = { mode: 'on', rows, now };
  assert.deepEqual([mayAppear(on).ok, mayAppear(on).row.id], [true, 'a']);
  assert.equal(mayAppear({ ...on, typing: true }).why, 'the owner is typing');
  assert.equal(mayAppear({ ...on, onStage: true }).why, 'one appearance at a time');
  let log = logAppearance({}, 'a', now);
  assert.equal(mayAppear({ ...on, log }).why, 'nothing new', 'once per finding; the low one never pops up');
  const many = Array.from({ length: 5 }, (_, i) => ({ id: 'n' + i, severity: 'medium', new: true }));
  log = {}; for (let i = 0; i < 3; i++) { const g = mayAppear({ ...on, rows: many, log }); assert.ok(g.ok); log = logAppearance(log, g.row.id, now); }
  assert.equal(mayAppear({ ...on, rows: many, log }).why, 'daily cap reached (3)');
  assert.ok(mayAppear({ ...on, rows: many, log, now: now + 86400000 }).ok, 'the cap is per day');
  assert.equal(mayAppear({ ...on, rows: many, log: {}, cap: 0 }).ok, false);
});

test('still frames when the mode is quiet or nothing may move; the stage clears Send and the bottom bar; strip times from the art', () => {
  assert.equal(stillOnly('on', true), false); assert.equal(stillOnly('quiet', true), true); assert.equal(stillOnly('on', false), true);
  assert.equal(stageBottom({ innerHeight: 800, avoid: [] }), 16);
  assert.equal(stageBottom({ innerHeight: 800, avoid: [{ top: 700, height: 40 }, { top: 744, height: 56 }, null, { top: 900, height: 10 }] }), 112);
  assert.deepEqual(Object.fromEntries(Object.entries(STRIPS).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0)])),
    { appear: 770, idle: 1800, speak: 740, 'fidget-axe': 1350, 'fidget-look': 2220, chop: 1450, warn: 1280, exit: 1170 });
  for (const [k, v] of Object.entries(STRIPS)) assert.equal(v.length, ORC_STRIPS[k], `${k}: one time per frame of the strip`);
});

test('the stage clears the phone bottom nav: a fixed nav (offsetParent null) is measured by its real rect, a hidden one is skipped; index.html uses it', async () => {
  const el = (rect, fixed) => ({ offsetParent: fixed ? null : {}, getBoundingClientRect: () => rect });
  for (const W of [320, 360, 390, 430]) {                                  // every phone width: the nav's own top, no fixed offset
    const nav = { top: 844 - 58, height: 58, width: W }, send = { top: 0, height: 0, width: 0 };
    const r = avoidRects([el(send, false), el(nav, true), null]);
    assert.deepEqual(r, [nav], 'the fixed nav is measured; a display:none Send (0 x 0) is not');
    assert.equal(stageBottom({ innerHeight: 844, avoid: r }), 58 + 12, 'the stage bottom sits above the nav');
  }
  const nav2 = { top: 900 - 72, height: 72, width: 390 };                 // a taller nav (font scale) -> the stage moves with it
  assert.equal(stageBottom({ innerHeight: 900, avoid: avoidRects([el(nav2, true)]) }), 72 + 12);
  const fs = await import('node:fs'), html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  const call = html.match(/avoid:\s*\(\)\s*=>[^\n]*/)?.[0] ?? '';
  assert.match(call, /avoidRects\(/, 'the dash measures the avoided elements with avoidRects');
  assert.ok(!/offsetParent/.test(call), 'no offsetParent test (null for a position:fixed nav)');
});

// RM-b-33 S1 (owner DIR-b-5): the header bubble's mood - the project's open count in bands cyan -> yellow -> orange -> red; the edges are
// percents of the top end (Settings policy.voice.mood_*), and mood colour off keeps the new-since-seen badge exactly as it was
const BANDS = { top: 100, edges: [25, 50, 75] };
const voiceOn = { popups: 'off', daily_cap: 3, mood_colour: true, mood_top: 100, mood_uneasy: 25, mood_angry: 50, mood_furious: 75 };
test('the mood band: 24 calm, 25 uneasy, 49 uneasy, 50 angry, 74 angry, 75 furious, 100 and 250 furious (top 100, edges 25/50/75)', () => {
  assert.deepEqual([0, 24, 25, 49, 50, 74, 75, 100, 250].map(n => MOODS[moodBand(n, BANDS)]), ['calm', 'calm', 'uneasy', 'uneasy', 'angry', 'angry', 'furious', 'furious', 'furious']);
});
test('the edges are percents of the top end: top 40 puts 10 in uneasy and 30 in furious', () => {
  const b = { top: 40, edges: [25, 50, 75] };
  assert.deepEqual([9, 10, 30].map(n => MOODS[moodBand(n, b)]), ['calm', 'uneasy', 'furious']);
});
test('mood colour off: the badge is today\'s (new-since-seen count, obadge / obadge hot, no mood class)', () => {
  const off = { ...voiceOn, mood_colour: false };
  const hot = orcBadge({ rows, seenAt: 0, total: 3, voice: off });
  assert.deepEqual([hot.n, hot.badge, hot.text, hot.label, hot.mood], [1, 'obadge hot', 'ocl', badgeLabel(1), null], 'one new high finding: cyan hot');
  const warm = orcBadge({ rows: rows.slice(1).map(r => ({ ...r, new: true })), seenAt: 0, total: 2, voice: off });
  assert.deepEqual([warm.n, warm.badge], [1, 'obadge'], 'a new medium only: amber');
  const none = orcBadge({ rows, seenAt: now, total: 3, voice: off });
  assert.deepEqual([none.n, none.badge, none.title], [0, '', 'SloppaChoppa: call him up'], 'nothing new: no bubble, the button keeps its title');
});
test('mood colour on: the bubble shows the open count with its band class, and nothing when the count is 0', () => {
  const o = orcBadge({ rows, seenAt: 0, total: 57, voice: voiceOn });
  assert.deepEqual([o.n, o.badge, o.text, o.mood], [57, 'obadge m2', 'ocl m2', 'angry']);
  assert.equal(o.label, 'SloppaChoppa: 57 open, one new'); assert.equal(o.title, o.label);
  assert.equal(orcBadge({ rows, seenAt: 0, total: 3, voice: voiceOn }).badge, 'obadge m0', 'few open: calm cyan');
  assert.equal(orcBadge({ rows, seenAt: 0, total: 3, voice: { ...voiceOn, mood_top: 4 } }).badge, 'obadge m3', 'a lower top end moves every band');
  const z = orcBadge({ rows: [], seenAt: 0, total: 0, voice: voiceOn });
  assert.deepEqual([z.n, z.badge, z.text, z.label], [0, '', 'ocl', 'SloppaChoppa: nothing open']);
});
test('the tooltip says when the instruction files were scanned last: their part of the count is as old as that scan', async () => {
  const o = voice => orcBadge({ rows, seenAt: 0, total: 57, voice, scanned: '12-08 13:11' });
  assert.deepEqual([o(voiceOn).label, o(voiceOn).title], ['SloppaChoppa: 57 open, one new', 'SloppaChoppa: 57 open, one new · instruction files last scanned 12-08 13:11']);
  assert.equal(o({ ...voiceOn, mood_colour: false }).title, 'SloppaChoppa: call him up · instruction files last scanned 12-08 13:11');
  const fs = await import('node:fs'), html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  assert.match(html, /orcBadge\(\{[^\n]*scanned: g\.scanned && fmtTime\(g\.scanned\)/, 'the header hands it the scan of its answer');
});
// RM-b-33 S2: his face follows the band (Settings policy.voice.mood_face): the desktop 32 bust and the phone's 16 axe, calm = today's art
const faceOn = { ...voiceOn, mood_face: true };
test('the face per band: calm orc-32, uneasy, angry, furious; mood_face off = orc-32 at every count', async () => {
  const face = (total, voice) => orcBadge({ rows, seenAt: 0, total, voice }).faces;
  assert.deepEqual([0, 24, 25, 50, 75, 250].map(n => face(n, faceOn)), [['orc-32', 'orc-16'], ['orc-32', 'orc-16'], ['orc-32-uneasy', 'orc-16-uneasy'],
    ['orc-32-angry', 'orc-16-angry'], ['orc-32-furious', 'orc-16-furious'], ['orc-32-furious', 'orc-16-furious']]);
  for (const v of [{ ...faceOn, mood_face: false }, { ...faceOn, mood_face: false, mood_colour: false }]) for (const n of [0, 30, 60, 250]) assert.deepEqual(face(n, v), ['orc-32', 'orc-16'], `face off, ${n} open`);
  assert.deepEqual(face(60, { ...faceOn, mood_colour: false }), ['orc-32-angry', 'orc-16-angry'], 'the face follows the band with the colour off');
  const o = orcBadge({ rows, seenAt: 0, total: 57, voice: faceOn });
  assert.equal(o.label, 'SloppaChoppa, angry: 57 open, one new', 'the accessible name names his mood'); assert.equal(o.title, o.label);
  assert.equal(orcBadge({ rows, seenAt: 0, total: 57, voice: { ...faceOn, mood_colour: false } }).label, 'SloppaChoppa, angry: one new finding');
  assert.equal(orcBadge({ rows, seenAt: 0, total: 57, voice: voiceOn }).label, 'SloppaChoppa: 57 open, one new', 'face off: no mood word');
  const fs = await import('node:fs'), html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  const paint = html.slice(html.indexOf('function paintOrc'), html.indexOf('\n}', html.indexOf('function paintOrc')));
  assert.match(paint, /assetImg\(o\.faces\[0\], 'o32'\)/, 'the 32 slot paints the face'); assert.match(paint, /assetImg\(o\.faces\[1\], 'o16'\)/, 'the 16 slot paints the face');
});
// RM-b-33 S3 (owner DIR-b-5): at the furious band he yells - a ~3 s burst of the yell strips when the open count enters the band or rises in
// it, then the furious face again. A burst, not a loop (DEC-683: render on change); nothing moves without motion or with mood_frenzy off.
const B = (prev, n, o = {}) => moodBurst({ prev, n, band: moodBand(n, BANDS), on: true, motion: true, ...o });
test('the burst plays when the count enters the furious band and when it rises in it; a repaint at the same count, a fall, or any lower band plays nothing', () => {
  assert.equal(B(74, 75), true, 'enters the furious band'); assert.equal(B(10, 90), true, 'jumps into it from calm'); assert.equal(B(80, 81), true, 'rises in it');
  assert.equal(B(80, 80), false, 'a repaint at the same count'); assert.equal(B(90, 80), false, 'a fall in the band'); assert.equal(B(null, 90), false, 'no last count (a first visit): not a rise');
  for (const [p, n] of [[10, 30], [30, 60], [50, 74], [0, 24]]) assert.equal(B(p, n), false, `${p} -> ${n}: below the furious band`);
});
test('reduced motion, QUIET or a hidden page: no burst, the furious face stays', async () => {
  const { motionAllowed } = await import('../engine/dash/norn/motion.mjs');
  for (const m of [{ reduced: true }, { quiet: true }, { hidden: true }]) assert.equal(B(74, 90, { motion: motionAllowed(m) }), false, JSON.stringify(m));
  assert.deepEqual(orcBadge({ rows, seenAt: 0, total: 90, voice: { ...faceOn, mood_frenzy: true } }).faces, ['orc-32-furious', 'orc-16-furious'], 'the resting face is the furious one');
  const fs = await import('node:fs'), html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  const paint = html.slice(html.indexOf('function paintOrc'), html.indexOf('\n}', html.indexOf('function paintOrc')));
  assert.match(paint, /moodBurst\(\{[^}]*motion: motion\(\)/, 'paintOrc asks the root motion class (look.mjs motion())');
  assert.match(paint, /ls\(orcKey\('n'\)/, 'the last count lives in the meta-orc-* keys, so a reload is not a rise');
});
test('mood_frenzy off: no burst at any count', () => {
  for (const [p, n] of [[74, 75], [80, 81], [10, 250]]) assert.equal(B(p, n, { on: false }), false, `${p} -> ${n}`);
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
