// Dwarf sprites (DWARVES 3.4): one stored look config (option ids, engine/lib/crew.mjs LOOK_LAYERS; the hire rolls it) drawn two ways - the
// 16 x 16 icon beside a name (head and shoulders) and the 32 x 42 full figure of the dossier. Pure: no DOM, no network, no files, only the
// fixed 32-colour palette (the art brief wants palette-indexed art, assets.mjs). Each render paints a grid of palette names layer by
// layer, rings it in a 1 px void outline, and writes one <rect> per same-colour run per row with crispEdges, so it stays sharp at
// whole device px per art px. The art is keyed by the same option ids as the model, so a stored face never changes when options are added.
import { P } from './pixel.mjs';

// [tone, shade] palette pairs per option
const SKIN = { pale: ['parchment', 'linen'], fair: ['linen', 'ink'], tan: ['oak', 'wood'], brown: ['wood', 'bark'], deep: ['bark', 'bark-deep'] };
const EYES = { blue: 'dusk', green: 'moss', brown: 'bark-deep', grey: 'slate', amber: 'gold' };
const HAIR = { black: ['night', 'void'], brown: ['wood', 'bark'], auburn: ['rune', 'blood'], ginger: ['ember', 'rune'], blond: ['thread', 'gold'], grey: ['frost', 'mist'], white: ['snow', 'frost'] };
const CLOTH = { red: ['rune', 'blood'], blue: ['dusk', 'slate'], green: ['moss', 'moss-deep'], brown: ['wood', 'bark'], purple: ['weird', 'deep'], teal: ['teal', 'well'], ochre: ['gold', 'gold-deep'] };
const BELT = { brown: ['bark', 'thread'], black: ['night', 'snow'], red: ['blood', 'thread'] };   // strap, buckle
const BOOTS = { brown: ['wood', 'bark'], black: ['night', 'void'], grey: ['slate', 'deep'] };
// the face box per shape: [left, right, top]; every face ends at row 12, eyes on 8, the moustache on 10
const FACE = { square: [4, 11, 5], broad: [3, 12, 6], narrow: [5, 10, 4] };
// how far a beard runs on down the chest in the full figure (rows past the icon's)
const BEARD_LEN = { short: 0, full: 5, forked: 6, braided: 8, spade: 5, stubble: 0 };

const grid = (w, h) => ({ w, h, c: Array.from({ length: h }, () => Array(w).fill(null)) });
const put = (g, x, y, col) => { if (col && x >= 0 && y >= 0 && x < g.w && y < g.h) g.c[y][x] = col; };
const box = (g, x0, y0, x1, y1, col) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) put(g, x, y, col); };

// the head in icon coordinates, shifted by (ox, oy); len: the beard's extra rows (0 in the icon)
function head(g0, k, ox, oy, len) {
  const g = { put: (x, y, c) => put(g0, x + ox, y + oy, c), box: (a, b, c, d, col) => box(g0, a + ox, b + oy, c + ox, d + oy, col) };
  const [L, R, T] = FACE[k.face], cx = 8, [sk, sks] = SKIN[k.skin], [hr, hrs] = HAIR[k.hair], [ct, cts] = CLOTH[k.clothing];
  const hooded = ['hood', 'helm', 'horned'].includes(k.headwear), eyeL = k.face === 'broad' ? cx - 3 : cx - 2, eyeR = 2 * cx - 1 - eyeL;
  g.box(L, T, R, 12, sk); g.box(R, T + 2, R, 11, sks); g.put(L, 12, null); g.put(R, 12, null);   // the face, its shaded side, a rounded chin
  g.box(L - 1, 8, L - 1, 9, sks); g.box(R + 1, 8, R + 1, 9, sks);   // ears
  g.put(eyeL, 8, EYES[k.eyes]); g.put(eyeR, 8, EYES[k.eyes]); g.box(eyeL - 1, 7, eyeL, 7, hrs); g.box(eyeR, 7, eyeR + 1, 7, hrs); g.box(cx - 1, 9, cx, 9, sks);
  if (!hooded && k.hairstyle !== 'bald') {
    g.box(L, T, R, T + 1, hr); g.box(L, T + 2, L, T + 3, hr); g.box(R, T + 2, R, T + 3, hr);   // crop: the cap of hair and sideburns
    if (k.hairstyle === 'long') { g.box(L - 1, T + 1, L - 1, 13, hr); g.box(R + 1, T + 1, R + 1, 13, hrs); }
    if (k.hairstyle === 'topknot') { g.box(cx - 1, T - 2, cx, T - 1, hr); g.box(cx - 1, T - 1, cx, T - 1, hrs); }
    if (k.hairstyle === 'wild') { for (let x = L; x <= R; x += 2) g.put(x, T - 1, hr); g.box(L - 1, T, L - 1, T + 3, hr); g.box(R + 1, T, R + 1, T + 3, hrs); }
  }
  const b = k.beard, end = 14 + len;
  if (b === 'stubble') { for (let y = 10; y <= 12; y++) for (let x = L; x <= R; x++) if ((x + y) % 2) g.put(x, y, hrs); }
  if (b === 'short') { g.put(L, 10, hr); g.put(R, 10, hr); g.box(L, 11, R, 12, hr); g.box(L + 1, 13, R - 1, 13, hrs); }
  if (b === 'full' || b === 'spade') { g.box(L - 1, 10, R + 1, end - 1, hr); g.box(L, end, R, end, hrs); if (b === 'spade') g.box(L - 1, end, R + 1, end, hrs); }
  if (b === 'full') { g.put(L - 1, end - 1, null); g.put(R + 1, end - 1, null); }
  if (b === 'forked') { g.box(L - 1, 10, R + 1, end - 2, hr); g.box(cx - 3, end - 1, cx - 2, end, hrs); g.box(cx + 1, end - 1, cx + 2, end, hrs); }
  if (b === 'braided') { g.box(L, 10, R, 12, hr); g.box(L + 1, 13, R - 1, 13, hr); for (let y = 14; y <= end; y++) g.box(cx - 1, y, cx, y, y % 3 ? hr : 'thread'); }
  const m = k.moustache;   // in the darker hair tone, so it reads over the beard
  if (m === 'walrus') { g.box(cx - 3, 10, cx + 2, 10, hrs); g.put(cx - 3, 11, hrs); g.put(cx + 2, 11, hrs); }
  if (m === 'handlebar') { g.box(cx - 2, 10, cx + 1, 10, hrs); g.put(cx - 3, 9, hrs); g.put(cx + 2, 9, hrs); }
  if (m === 'thin') g.box(cx - 1, 10, cx, 10, hrs);
  const w = k.headwear;
  if (w === 'hood') { g.box(L, T - 2, R, T, ct); g.box(L - 1, T - 1, L - 1, 13, ct); g.box(R + 1, T - 1, R + 1, 13, cts); g.box(L, T + 1, R, T + 1, cts); }
  if (w === 'helm' || w === 'horned') { g.box(L, T - 2, R, T - 2, 'frost'); g.box(L - 1, T - 1, R + 1, T, 'mist'); g.box(L - 1, T + 1, R + 1, T + 1, 'slate'); g.box(cx - 1, T + 2, cx, T + 3, 'mist'); }
  if (w === 'horned') { g.box(L - 2, T - 2, L - 2, T - 1, 'vellum'); g.box(R + 2, T - 2, R + 2, T - 1, 'linen'); }
  if (w === 'cap') { g.box(L, T - 1, R, T, ct); g.box(L, T + 1, R, T + 1, cts); g.box(cx - 1, T - 2, cx, T - 2, 'snow'); }
  if (w === 'crown') { g.box(L, T - 1, R, T, 'gold'); for (const x of [L, cx - 1, cx, R]) g.put(x, T - 2, 'thread'); g.put(cx - 1, T, 'rune'); g.put(cx, T, 'aqua'); }
  if (w === 'headband') { g.box(L, T + 1, R, T + 1, ct); g.box(R + 1, T + 1, R + 1, T + 2, cts); }
  const x = k.extra;
  if (x === 'eyepatch') { g.box(eyeL - 1, 8, eyeL, 9, 'void'); g.box(L, 7, eyeL - 2, 7, 'void'); }
  if (x === 'pipe') { g.box(cx + 1, 11, R + 1, 11, 'wood'); g.box(R + 2, 10, R + 2, 11, 'oak'); g.put(R + 2, 8, 'frost'); }
  if (x === 'earring') g.put(L - 1, 10, 'thread');
}

// the body of the full figure (32 x 42): tunic, sleeves and hands, trousers, boots, belt, armour, then the tool in the hand
function body(g, k) {
  const [sk] = SKIN[k.skin], [ct, cts] = CLOTH[k.clothing], [st, bk] = BELT[k.belt], [bt, bts] = BOOTS[k.boots];
  box(g, 14, 13, 17, 13, SKIN[k.skin][1]); box(g, 8, 14, 23, 14, ct); box(g, 10, 15, 21, 26, ct); box(g, 21, 15, 21, 26, cts);
  box(g, 7, 15, 9, 24, cts); box(g, 22, 15, 24, 24, cts); box(g, 7, 25, 9, 26, sk); box(g, 22, 25, 24, 26, sk);
  box(g, 11, 27, 20, 29, cts); box(g, 11, 30, 14, 35, cts); box(g, 17, 30, 20, 35, cts);
  box(g, 10, 36, 14, 40, bt); box(g, 9, 39, 9, 40, bt); box(g, 17, 36, 21, 40, bt); box(g, 22, 39, 22, 40, bt); box(g, 9, 40, 14, 40, bts); box(g, 17, 40, 22, 40, bts);
  const a = k.armour;
  if (a === 'mail') for (let y = 15; y <= 24; y++) for (let x = 10; x <= 21; x++) put(g, x, y, (x + y) % 2 ? 'mist' : 'slate');
  if (a === 'plate') { box(g, 10, 15, 21, 24, 'mist'); box(g, 12, 15, 12, 24, 'frost'); box(g, 7, 14, 10, 16, 'frost'); box(g, 21, 14, 24, 16, 'frost'); box(g, 7, 16, 24, 16, 'slate'); }
  if (a === 'leather') { box(g, 10, 15, 13, 26, 'oak'); box(g, 18, 15, 21, 26, 'oak'); box(g, 13, 15, 13, 26, 'wood'); box(g, 18, 15, 18, 26, 'wood'); }
  box(g, 10, 25, 21, 26, st); box(g, 15, 25, 16, 26, bk);
  if (a === 'apron') { box(g, 12, 15, 12, 18, 'bark'); box(g, 19, 15, 19, 18, 'bark'); box(g, 11, 19, 20, 32, 'bark'); box(g, 11, 32, 20, 32, 'bark-deep'); }
  const t = k.tool;
  if (t === 'axe' || t === 'hammer' || t === 'pick') box(g, 25, 12, 25, 36, 'wood');
  if (t === 'axe') { box(g, 26, 12, 28, 17, 'mist'); box(g, 28, 12, 28, 17, 'frost'); box(g, 24, 13, 24, 15, 'slate'); }
  if (t === 'hammer') { box(g, 23, 10, 28, 13, 'slate'); box(g, 23, 10, 28, 10, 'mist'); }
  if (t === 'pick') { box(g, 21, 11, 29, 12, 'mist'); put(g, 21, 13, 'mist'); put(g, 29, 13, 'mist'); box(g, 22, 11, 28, 11, 'frost'); }
  if (t === 'lantern') { box(g, 23, 27, 23, 28, 'gold-deep'); box(g, 22, 29, 25, 34, 'gold-deep'); box(g, 23, 30, 24, 33, 'spark'); put(g, 23, 30, 'thread'); }
}

// the void outline: every empty cell beside a painted one (4 neighbours), so the figure holds on parchment and on the dark tile
function outline(g) {
  const at = (x, y) => x >= 0 && y >= 0 && x < g.w && y < g.h && g.c[y][x];
  const ring = [];
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (!g.c[y][x] && (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1))) ring.push([x, y]);
  for (const [x, y] of ring) g.c[y][x] = 'void';
}

// one <rect> per run of one colour in a row; the picture is decoration beside a name (aria-hidden), or an image with its label alone
function svg(g, cls, label) {
  const r = [];
  g.c.forEach((row, y) => { for (let x = 0; x < g.w;) { const c = row[x]; let e = x; while (e + 1 < g.w && row[e + 1] === c) e++; if (c) r.push(`<rect x="${x}" y="${y}" width="${e - x + 1}" height="1" fill="${P[c]}"/>`); x = e + 1; } });
  const a11y = label ? `role="img" aria-label="${String(label).replace(/[&<>"]/g, ch => `&#${ch.charCodeAt(0)};`)}"` : 'aria-hidden="true"';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="${cls}" viewBox="0 0 ${g.w} ${g.h}" width="${g.w}" height="${g.h}" shape-rendering="crispEdges" ${a11y}>${r.join('')}</svg>`;
}

/** the 16 x 16 icon of a look config: head and shoulders, cut at the bottom edge; aria-hidden (a name always sits beside it) */
export function iconSvg(k) {
  const g = grid(16, 16), [ct, cts] = CLOTH[k.clothing];
  box(g, 2, 14, 13, 15, ct); box(g, 1, 15, 14, 15, ct); box(g, 2, 14, 2, 15, cts); box(g, 6, 13, 9, 13, SKIN[k.skin][1]);   // shoulders, neck
  head(g, k, 0, 0, 0);
  outline(g);
  return svg(g, 'dwarf-ico');
}
/** the full figure (32 x 42 art px; the dossier shows it at 3x or 4x); label: the dwarf's name where none sits beside it (role="img") */
export function figureSvg(k, label = null) {
  const g = grid(32, 42);
  body(g, k); head(g, k, 8, 0, BEARD_LEN[k.beard]);
  outline(g);
  return svg(g, 'dwarf-fig', label);
}
