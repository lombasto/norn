// The Norn look (META-VISUAL-B S1): palette lock on every tab, integer art scale, render on change only, QUIET static,
// reduced motion honoured, the classic look still selectable, the one asset map (art drops in with no code change), pins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { ENGINE, fixture } from './helpers/dash-fixture.mjs';
import { PALETTE } from '../engine/dash/norn/palette.mjs';
import { HEX, artScale, glyphPixels, GLYPHS, RAMP } from '../engine/dash/norn/pixel.mjs';
import { ASSETS, PLACEHOLDER } from '../engine/dash/norn/assets.mjs';
import { createScheduler, motionAllowed } from '../engine/dash/norn/motion.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { dashCss } from './helpers/dash-css.mjs';

const N = path.join(ENGINE, 'dash', 'norn'), DASH = path.join(ENGINE, 'dash');
const css = fs.readFileSync(path.join(N, 'norn.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
const classic = dashCss().replace(/\/\*[\s\S]*?\*\//g, '');
const rules = text => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2] }));
const PAL = new Set(HEX);

test('palette lock: palette.mjs = palette.hex (32 colours); every Norn CSS colour and glyph pixel is a palette entry', () => {
  const hex = fs.readFileSync(path.join(N, 'palette.hex'), 'utf8').trim().split(/\r?\n/);
  assert.equal(hex.length, 32); assert.deepEqual(PALETTE.map(p => p[1]), hex);
  const values = rules(css).flatMap(r => r.body.split(';').map(d => d.split(':').slice(1).join(':')));   // declaration values only (not #id selectors)
  const lits = values.flatMap(v => [...v.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(m => m[0].toLowerCase()));
  assert.ok(lits.length > 40);
  assert.deepEqual(lits.filter(h => !PAL.has(h)), [], 'off-palette hex in norn.css');
  assert.ok(!/rgba?\(|hsla?\(|color-mix\(|\b(white|black|gray|grey|red|blue|green)\b/i.test(css), 'no rgba / hsl / color-mix / named colour');
  for (const m of css.matchAll(/opacity\s*:\s*([\d.]+)/g)) assert.equal(Number(m[1]), 1, 'no translucency');
  for (const g of Object.keys(GLYPHS)) for (const ground of ['dark', 'light']) for (const [, , c] of glyphPixels(g, ground)) assert.ok(PAL.has(c), `${g} ${ground} ${c}`);
  for (const r of Object.values(RAMP)) for (const n of r) assert.ok(PAL.has(PALETTE.find(p => p[0] === n) && '#' + PALETTE.find(p => p[0] === n)[1]), n);
  for (const g of Object.values(GLYPHS)) for (const row of g) assert.equal(row.length, 9);
});

test('palette lock on all tabs: every classic colour variable is redefined on both Norn grounds; the classic rules use only variables', () => {
  const vars = new Set([...classic.matchAll(/(--[a-z-]+)\s*:/g)].map(m => m[1]));
  assert.ok(vars.size >= 22);
  for (const g of ['dark', 'light']) {
    const block = css.match(new RegExp(`:root\\.norn\\[data-ground=${g}\\]\\s*\\{([^}]*)\\}`))[1];
    const def = Object.fromEntries([...block.matchAll(/(--[a-z-]+)\s*:\s*([^;]+);?/g)].map(m => [m[1], m[2].trim()]));
    for (const v of vars) { assert.ok(def[v], `${g}: ${v} missing`); assert.ok(PAL.has(def[v].toLowerCase()), `${g}: ${v} = ${def[v]}`); }
  }
  // colour literals in the classic sheet live only in custom-property declarations (the theme blocks)
  for (const r of rules(classic.replace(/@media[^{]*\{/g, ''))) {
    const decls = r.body.split(';').filter(d => d.trim() && !d.trim().startsWith('--'));
    for (const d of decls) assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|color-mix\(/.test(d), `${r.sel}: ${d.trim()}`);
  }
  // every classic fade (opacity < 1) is redrawn solid under the Norn look
  const fades = rules(classic).filter(r => /opacity\s*:\s*\.?\d*\.?\d+/.test(r.body) && Number(r.body.match(/opacity\s*:\s*([\d.]+)/)[1]) < 1);
  assert.ok(fades.length >= 4);   // the old lane table's and the Map's fades left with them (stage LANES)
  const nr = rules(css);
  for (const f of fades) for (const sel of f.sel.split(',').map(x => x.trim())) {
    assert.ok(nr.some(r => r.sel.split(',').map(x => x.trim()).includes(`:root.norn ${sel}`) && /opacity\s*:\s*1\b/.test(r.body)), `fade ${sel} not redrawn`);
  }
});

test('render on change: no poke -> no render; a burst -> one render; hidden defers to one catch-up render; a poke mid-render queues one more', async () => {
  const timers = []; let hidden = false, renders = 0, release = null;
  const s = createScheduler({ render: async () => { renders++; if (release === 'hold') await new Promise(r => { release = r; }); }, hidden: () => hidden,
    setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
  const flush = async () => { while (timers.length) { await timers.shift()(); } };
  await flush(); assert.equal(renders, 0, 'idle: nothing scheduled');
  for (let i = 0; i < 20; i++) s.poke('rec');
  assert.equal(timers.length, 1, 'a burst coalesces into one timer'); await flush(); assert.equal(renders, 1);
  hidden = true; for (let i = 0; i < 5; i++) s.poke('rec'); await flush();
  assert.equal(renders, 1, 'hidden: no render'); assert.equal(timers.length, 0, 'hidden: no timer either');
  hidden = false; s.visible(); await flush(); assert.equal(renders, 2, 'one catch-up render when shown');
  s.visible(); await flush(); assert.equal(renders, 2, 'shown again with nothing new: nothing');
  release = 'hold'; s.poke('a'); const t = timers.shift(); const p = t(); await new Promise(r => setImmediate(r));
  s.poke('b'); s.poke('c'); if (timers.length) await timers.shift()();
  const r = release; release = null; r(); await p; await flush();
  assert.equal(renders, 4, 'the pokes during a render give exactly one more');
});

test('QUIET holds a static frame and reduced motion is honoured: motion only when visible, not QUIET, not reduced; every animation is scoped under .motion', () => {
  assert.equal(motionAllowed({}), true);
  assert.equal(motionAllowed({ quiet: true }), false);
  assert.equal(motionAllowed({ reduced: true }), false);
  assert.equal(motionAllowed({ hidden: true }), false);
  for (const r of rules(css)) if (/animation|transition/.test(r.body)) assert.ok(r.sel.split(',').every(x => x.includes('.motion')), r.sel);
  assert.ok(!/@keyframes/.test(css) || /\.motion/.test(css));
  const look = fs.readFileSync(path.join(N, 'look.mjs'), 'utf8');
  assert.match(look, /prefers-reduced-motion: reduce/); assert.match(look, /visibilitychange/); assert.match(look, /motionAllowed\(/);
  assert.ok(!/requestAnimationFrame|setInterval/.test(look + fs.readFileSync(path.join(N, 'pixel.mjs'), 'utf8')), 'no loop in the look kit');
  assert.match(html, /setQuiet\(/, 'the stream QUIET flag drives the motion class');
});

test('served: the Norn modules + sheet by allowlist, the font pinned, three.js gone, fonts / styles allowed by the CSP, art drops in with no code change', async () => {
  const V = path.join(DASH, 'vendor'), md = fs.readFileSync(path.join(V, 'VENDOR.md'), 'utf8');
  for (const f of ['silkscreen-latin-400-normal.woff2', 'silkscreen-latin-700-normal.woff2']) {
    const sha = md.match(new RegExp('`' + f.replace(/\./g, '\\.') + '` sha256 `([0-9a-f]{64})`'))[1];
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(V, f))).digest('hex'), sha, f);
  }
  const artDir = mkTmp('norn-art-'), f = await fixture({ dash: { artDir } }), art = path.join(artDir, 'token-running-16.png');
  try {
    const csp = (await fetch(f.url + '/')).headers.get('content-security-policy');
    assert.match(csp, /font-src 'self'/); assert.match(csp, /style-src 'self'/);
    for (const [p, ty] of [['/norn/norn.css', /text\/css/], ['/norn/look.mjs', /javascript/], ['/norn/pixel.mjs', /javascript/], ['/norn/palette.mjs', /javascript/],
      ['/norn/assets.mjs', /javascript/], ['/norn/motion.mjs', /javascript/],
      ['/vendor/silkscreen-latin-400-normal.woff2', /font\/woff2/]]) {
      const r = await fetch(f.url + p); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-type'), ty, p);
    }
    const w = Buffer.from(await (await fetch(f.url + '/vendor/silkscreen-latin-400-normal.woff2')).arrayBuffer());
    assert.ok(w.equals(fs.readFileSync(path.join(DASH, 'vendor', 'silkscreen-latin-400-normal.woff2'))), 'binary served intact');
    for (const p of ['/norn/make-palette.mjs', '/norn/palette.hex', '/norn/art/evil.png', '/norn/art/token-running-16.png', '/vendor/LICENSE.three', '/vendor/three.module.js', '/vendor/three.core.js', '/norn/../server.mjs']) assert.equal((await fetch(f.url + p)).status, 404, p);
    assert.deepEqual((await f.get('/norn/assets.json')).data.present, []);
    fs.mkdirSync(path.dirname(art), { recursive: true }); fs.writeFileSync(art, Buffer.from('89504e470d0a1a0a', 'hex'));
    assert.deepEqual((await f.get('/norn/assets.json')).data.present, ['token-running-16'], 'a dropped-in file is listed');
    const r = await fetch(f.url + '/norn/art/token-running-16.png'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /image\/png/);
    assert.match(html, /href="\/norn\/norn\.css"/); assert.match(await (await fetch(f.url + '/pages/settings.mjs')).text(), /data-act="look"/, 'the classic look stays selectable (Settings > Look)');
  } finally { fs.rmSync(artDir, { recursive: true, force: true }); await f.done(); }
});

// the owner's pick (Q-43 = b; state tokens round 4, norn Q-3) vendored from norn-art-r2/out under the asset map's names: every
// file present, its exact size, palette-indexed (PNG colour type 3) with the palette.hex colours, no other file in art/
// the palette indices an 8-bit indexed PNG's pixels use (IDAT inflated + unfiltered, PNG spec 9)
function pngIndices(b) {
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), parts = [];
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i); if (b.toString('latin1', i + 4, i + 8) === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  const raw = inflateSync(Buffer.concat(parts)), out = new Set(), prev = new Uint8Array(w), cur = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w + 1)];
    for (let x = 0; x < w; x++) {
      const v = raw[y * (w + 1) + 1 + x], a = x ? cur[x - 1] : 0, u = prev[x], c = x ? prev[x - 1] : 0, pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c);
      cur[x] = (v + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f]) & 255; out.add(cur[x]);
    }
    prev.set(cur);
  }
  return out;
}

test('the Norn page bar (stage NAV): one row of 4 links + More, the open one filled with the accent in inverse ink, hover / focus distinct; no switch left', async () => {
  const { renderBar } = await import('../engine/dash/shell.mjs');
  assert.ok(!/navgroups/.test(html), 'the R1 ?navgroups switch is gone'); assert.ok(!/data-navgroups/.test(css), 'the R1 variant blocks are gone');
  const nav = renderBar('records', {});
  assert.ok(!/class="ng /.test(nav) && !/class="pages/.test(nav), 'one row: no group frames, no pages row');
  assert.match(nav, /id="tab-more"[^>]*aria-current="page"/, 'a More page marks More');
  const nr = rules(css.replace(/@media[^{]*\{/g, '')), body = sel => nr.filter(r => r.sel.split(',').map(s => s.trim()).includes(sel)).map(r => r.body).join(';');
  const n = (s, v) => assert.match(body(s), v, s);
  for (const g of ['dark', 'light']) for (const v of ['--nv', '--nu', '--ns', '--ninv']) assert.match(body(`:root.norn[data-ground=${g}]`), new RegExp(`${v}\\s*:\\s*#`), `${g} ${v}`);
  const act = ':root.norn .pagebar>[aria-current=page]';
  n(act, /background\s*:\s*var\(--accent\)/); n(act, /color\s*:\s*var\(--ninv\)/);
  n(':root.norn .pagebar>a:hover', /background\s*:\s*var\(--soft\)/); assert.ok(!/accent/.test(body(':root.norn .pagebar>a:hover')), 'hover is not the active fill');
  n(':root.norn .pagebar>button', /border\s*:\s*0/);   // More reads as one of the bar's items, not a framed button (the norn button rule)
  n(':root.norn .pagebar>a:focus-visible', /outline\s*:[^;]*solid var\(--ink\)/); n(`${act}:focus-visible`, /outline-color\s*:\s*var\(--ninv\)/);
  // the tones stay the three time colours (the status strip's parts) and the More dot's two Health states
  for (const [k, v] of [['urd', 'rm-past'], ['verd', 'rm-now'], ['skuld', 'rm-fut'], ['warn', 'warn'], ['bad', 'bad']]) n(`.tone-${k}`, new RegExp(`--t\\s*:\\s*var\\(--${v}\\)`));
});

// META-TEND P6: SloppaChoppa's vendored art (norn-art-orc/out, ORC-1 round 5 + 6) under the asset map's names: each file its exact
// size, palette-indexed (colour type 3), binary alpha, and every colour its pixels use on palette.hex
// RM-b-33 S2: the header busts' mood faces (orc-32 / orc-16 -uneasy|angry|furious) sit at their base's size and scale
test('the orc art: orc-32 and orc-16 have uneasy, angry and furious variants, each at its base size, indexed, binary alpha, on the palette', () => {
  const orc = Object.values(ASSETS).filter(a => a.file.startsWith('orc-'));
  assert.equal(orc.length, 18, 'the 96 strips, the two busts, their three moods each, the two yell strips');
  for (const b of ['orc-32', 'orc-16']) for (const m of ['uneasy', 'angry', 'furious']) {
    const v = ASSETS[`${b}-${m}`]; assert.ok(v, `${b}-${m}`);
    assert.deepEqual([v.file, v.w, v.h, v.k], [`${b}-${m}.png`, ASSETS[b].w, ASSETS[b].h, ASSETS[b].k], `${b}-${m}: its base's size and scale`);
  }
  for (const a of orc) {
    const b = fs.readFileSync(path.join(N, 'art', a.file));
    assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20), b[24], b[25]], [a.w, a.h, 8, 3], a.file);
    const chunk = t => { for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i); if (b.toString('latin1', i + 4, i + 8) === t) return b.subarray(i + 8, i + 8 + n); i += 12 + n; } return null; };
    const plte = chunk('PLTE'), trns = chunk('tRNS') ?? Buffer.alloc(0);
    assert.ok([...trns].every(v => v === 0 || v === 255), `${a.file}: binary alpha`);
    for (const i of pngIndices(b)) {
      if (trns[i] === 0) continue;
      const hex = plte.subarray(3 * i, 3 * i + 3).toString('hex');
      assert.ok(PAL.has('#' + hex), `${a.file}: #${hex} is not on palette.hex`);
    }
  }
});

// RM-b-33 S3: the furious band's yell strips - frames side by side at the base bust's size and scale (the times: orc.mjs YELL);
// the loop above checks them indexed, binary alpha and on the palette like every orc file
test('orc-32-yell and orc-16-yell: frames x base size, indexed, binary alpha, on the palette', () => {
  for (const b of ['orc-32', 'orc-16']) {
    const a = ASSETS[`${b}-yell`], base = ASSETS[b]; assert.ok(a, `${b}-yell`);
    assert.ok(a.w % base.w === 0 && a.w / base.w >= 3 && a.w / base.w <= 4, `${b}-yell: 3-4 frames of ${base.w} px`);
    assert.deepEqual([a.file, a.h, a.k], [`${b}-yell.png`, base.h, base.k]);
    const p = fs.readFileSync(path.join(N, 'art', a.file));
    assert.deepEqual([p.readUInt32BE(16), p.readUInt32BE(20), p[24], p[25]], [a.w, a.h, 8, 3], `${a.file}: frames x base size, 8-bit indexed`);
  }
});

// META-TEND P6 shots: the phone header's 16 axe sits in a 44 px touch target - on the UI scale (--px, whole device pixels, ~2x),
// not at 16 device pixels (a speck at 8 css px on a 2x phone)
// (look.mjs assetImg: k 'ui' = calc(w * var(--px)), else var(--d1))
test('the phone header orc-16 is drawn on the UI scale', () => {
  assert.equal(ASSETS['orc-16'].k, 'ui');
  assert.equal(ASSETS['orc-32'].k, 1, 'the desktop 32 stays at its native size');
});

test('the close icon: a 9 x 9 X glyph on the red ramp (palette only, the lock above), the 16 px UI asset drawn from it until a PNG lands', () => {
  assert.deepEqual(RAMP.close, ['rune', 'ember', 'blood'], 'the red ramp, as bad');
  assert.equal(GLYPHS.close.length, 9);
  for (let i = 0; i < 9; i++) { assert.notEqual(GLYPHS.close[i][i], '.', `diagonal ${i}`); assert.notEqual(GLYPHS.close[i][8 - i], '.', `anti-diagonal ${i}`); }
  for (const ground of ['dark', 'light']) for (const [, , c] of glyphPixels('close', ground)) assert.ok(PAL.has(c), `${ground} ${c}`);
  assert.deepEqual(ASSETS['icon-close-16'], { file: 'icon-close-16.png', w: 16, h: 16, k: 'ui', use: ASSETS['icon-close-16'].use });
  assert.deepEqual(PLACEHOLDER('icon-close-16'), { glyph: 'close' });
});

// RM-b-38 S1 (ui-pass): at 390 px the bottom bar's cells (BAR + More; X2c: four, X2e: three) share the width and no label is cut ("CONTROLLER"
// showed as "CONTROLLEF").
// Reads the phone rules (every @media (max-width: 700px) block) as text: the cells may shrink, the label may wrap and never outgrows its
// cell (both looks), and the Norn pixel label's size fits the longest bar label (from shell.mjs) in its share of 390 px.
const phone = text => [...text.matchAll(/@media\s*\(max-width:\s*700px\)\s*\{/g)].map(m => {
  let i = m.index + m[0].length, d = 1; const s = i;
  for (; d && i < text.length; i++) d += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
  return text.slice(s, i - 1);
}).join('\n');
test('the phone page bar: its cells share 390 px, a label wraps inside its cell, the Norn pixel label fits the longest bar label', async () => {
  const { BAR } = await import('../engine/dash/shell.mjs');
  const body = (text, sel) => rules(phone(text)).filter(r => r.sel.split(',').map(s => s.trim()).includes(sel)).map(r => r.body).join(';');
  const cell = body(classic, '.pagebar>a');
  assert.match(cell, /flex\s*:\s*1/, 'the cells share the width'); assert.match(cell, /min-width\s*:\s*0/, 'a cell may shrink below its label');
  const bl = body(classic, '.pagebar .bl');
  assert.match(bl, /max-width\s*:\s*100%/, 'the label is never wider than its cell'); assert.match(bl, /white-space\s*:\s*normal/, 'the label may wrap');
  assert.match(bl, /overflow-wrap\s*:\s*anywhere/, 'a word too long for the cell breaks instead of overflowing');
  const nbl = body(css, ':root.norn .pagebar .bl'), fs_ = nbl.match(/font-size\s*:\s*(?:calc\(\s*(\d+)\s*\*\s*var\(--px\)\s*\)|(\d+)px)/);
  assert.ok(fs_, 'the Norn look sizes its pixel label for the phone');
  const px = fs_[1] ? Number(fs_[1]) * Number(css.match(/--px\s*:\s*(\d+)px/)[1]) : Number(fs_[2]);
  const cells = BAR.length + 1, longest = Math.max(...[...BAR.map(b => b[1]), 'More'].map(l => l.length));
  // Silkscreen: an 8-unit em, an upper-case letter at most 5 units + 1 gap (0.75 em, the safe bound); the phone cell has no side padding
  assert.ok(longest * 0.75 * px <= 390 / cells, `${longest} letters at ${px}px (${longest * 0.75 * px}px) fit a ${390 / cells}px cell`);
  assert.ok(!/white-space\s*:\s*nowrap/.test(nbl), 'the Norn label does not undo the wrap');
});

// cw-scroll B10b (RM-b-99): the chat's "newest" button (cwindow.css) took the classic pill in the sheet under the Norn look - the sheet's rule
// `.cw[data-mode=sheet] .chat-newest` (0,3,0) beat the look's `:root.norn button` (0,2,1). The look squares it in every mode by a selector that
// out-weighs the sheet's (not file order, not !important) and floats it on the floating window's hard shadow (its offset and variables, no blur)
test('the newest button under the Norn look: square by specificity over the sheet rule, the floating window\'s hard shadow on each ground', () => {
  const spec = sel => (sel.match(/[.[]|:(?!:)/g) ?? []).length;   // classes, attributes and pseudo-classes: (0,n,0), the column that decides here
  const nr = rules(css.replace(/@media[^{]*\{/g, '')), sheet = rules(fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8')).find(r => r.sel === '.cw[data-mode=sheet] .chat-newest');
  assert.ok(sheet && /border-radius\s*:\s*22px/.test(sheet.body), 'the classic sheet pill stays');
  const of = re => nr.filter(r => /\.chat-newest\b/.test(r.sel) && re.test(r.body)).flatMap(r => r.sel.split(',').map(s => ({ sel: s.trim(), body: r.body })));
  const sq = of(/border-radius\s*:\s*0\b/); assert.ok(sq.length, 'a Norn rule squares the newest button');
  for (const r of sq) { assert.ok(spec(r.sel) > spec(sheet.sel), `${r.sel} out-weighs ${sheet.sel}`); assert.ok(!/!important/.test(r.body), 'not by !important'); }
  const fl = g => nr.find(r => r.sel.includes(`:root.norn[data-ground=${g}] .cw[data-mode=floating]`) && /box-shadow/.test(r.body)).body.match(/box-shadow\s*:\s*([^;]+)/)[1].trim();
  for (const g of ['dark', 'light']) { const sh = of(/box-shadow/).filter(r => r.sel.startsWith(`:root.norn[data-ground=${g}]`));
    assert.ok(sh.length, `${g}: a Norn shadow on the newest button`);
    for (const r of sh) { assert.equal(r.body.match(/box-shadow\s*:\s*([^;]+)/)[1].trim(), fl(g), `${g}: the floating window's shadow`); assert.ok(spec(r.sel) > spec(sheet.sel), r.sel); } }
});
