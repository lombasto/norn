// RM-a-92 code-use S4 (PLAN-code-use 5.4, SPEC 6.3): the Code > Map frame's script. It draws from the embedded MapData
// (the JSON in #mapdata, codemapdata.mjs) alone: the areas of the view (tests hidden, the default, or shown)
// as boxes in its layers, an importer above what it imports, each file a square of one size in its step's look (the colours are the
// page's CSS classes s-2 .. s4, codemappage.mjs), each band as wide as bandW and its number beside it. The boxes of a layer wrap to the
// frame's width, so at 390 px a layer stacks into lines and the squares get smaller; the text keeps its size, nothing scrolls sideways.
// A square names its file and lines in #info on hover and on a touch (a tap or a long press; `title` alone does not work by touch).
// S5 (SPEC 6.4): a click on an area's box opens it, a click on a square opens its area with that file picked: the area fills the frame
// as tiles (one per file, its area its lines at one scale with an upper bound, its name where it fits), the areas that import it above,
// those it imports below, each joined to it by its band with its number. "‹ All areas", Esc and a click outside the area go back.
// S6 (SPEC 6.5): a pick (a click on a tile, a square in the overview opening its area with the file, the find field, `#file=`) outlines
// the picked file, its direct importers, those that depend on it through others and the files it imports, and fades the rest; the bands
// that carry its links keep their strength with their own share, a neighbour's box says how many of its files depend on it, and a panel
// beside the map (under it on a phone) says its use, functions and dependents, with three buttons that ask the dashboard page to open
// the viewer (postMessage; the page checks it). A second click on the picked tile, or Esc, unpicks. The hash holds the view: `tests=1` (the switch), `area=<id>` (the opened area), `file=`
// (read on load and on a change). The theme comes from the URL (`theme=light|dark|system`, the dashboard's). Bundled by
// codemappage.mjs: named top-level exports, names unique across lib/codemap/, it imports only scale.mjs, treemap.mjs and pick.mjs; frameMain()
// is called by the bundle, never on import.
import { STEP, bandW, r1, tileScale, TILE_MAX } from './scale.mjs';
import { squarify, fitName } from './treemap.mjs';
import { pickModel, pickUse } from './pick.mjs';

/** the frame's geometry by width: one cell per file (the square inside it), the box's padding, the gaps between boxes and layers */
export const FRAME_PX = { wide: { cell: 20, sq: 16, gx: 28, gy: 86, gsub: 40 }, narrow: { cell: 12, sq: 10, gx: 12, gy: 84, gsub: 64 }, narrow_below: 640, pad: 12, margin: 4, line: 15, head: 22, box_min: 120 };
const fmN = n => Number(n).toLocaleString('en-US'), fmS = (n, w) => `${fmN(n)} ${w}${n === 1 ? '' : 's'}`;
export const fmX = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmW = (s, px) => String(s).length * px;   // a text's width, estimated (system-ui: ~6.4 px a character at 11 px, 7.2 bold at 12 px)

/** the files of area k drawn in this state: with tests hidden a test file is left out */
export function frameFiles(D, k, tests) { return D.areas[k].files.filter(i => tests || D.step[i] !== -2); }

/** the box's words: its name, "N files · L lines", then its three hottest files (by called_in, then calls) or why there are none */
export function boxWords(D, files) {
  const lines = files.reduce((n, i) => n + D.lines[i], 0), ran = files.filter(i => D.use[i] && D.use[i][0] > 0);
  ran.sort((a, b) => D.use[b][0] - D.use[a][0] || D.use[b][2] - D.use[a][2] || a - b);
  const hot = ran.slice(0, 3).map(i => D.files[i].split('/').pop());
  const measured = files.some(i => D.step[i] >= 0);
  return { facts: `${fmS(files.length, 'file')} · ${fmN(lines)} lines`, hot, why: hot.length ? null : measured ? 'nothing ran' : 'not measured' };
}

/** D, the view's state { tests }, the frame's width W -> { boxes: Map<area, box>, bands: [{ b, d, w, lx, ly, end }], W, H, maxN } */
export function frameLayout(D, tests, W, pk = null) {
  const P = FRAME_PX, G = W < P.narrow_below ? P.narrow : P.wide, view = tests ? D.views.shown : D.views.hidden, avail = W - 2 * P.margin;
  const boxes = new Map();
  for (const row of view.rows) for (const k of row) {
    const files = frameFiles(D, k, tests), n = files.length, words = boxWords(D, files), maxCols = Math.max(1, Math.floor((avail - 2 * P.pad + G.cell - G.sq) / G.cell));
    let cols = Math.min(maxCols, Math.max(1, Math.ceil(Math.sqrt(n * 2.6)))); const nr = Math.max(1, Math.ceil(n / cols)); cols = Math.min(maxCols, Math.max(1, Math.ceil(n / nr)));
    const grid = cols * G.cell - (G.cell - G.sq);
    let w = Math.min(avail, Math.max(grid + 2 * P.pad, fmW(D.areas[k].id, 7.2) + 2 * P.pad, fmW(words.facts, 6.4) + 2 * P.pad, P.box_min));
    const text = [words.facts], room = w - 2 * P.pad;
    if (words.hot.length) { let cur = 'hottest:'; for (const h of words.hot) { const t = `${cur}${cur.endsWith(':') ? ' ' : ' · '}${h}`; if (fmW(t, 6.4) > room && cur !== 'hottest:') { text.push(cur); cur = h; } else cur = t; } text.push(cur); }
    else text.push(words.why);
    w = Math.min(avail, Math.max(w, ...text.map(t => fmW(t, 6.4) + 2 * P.pad)));   // the box is as wide as its widest line (the frame's width at most)
    const headH = P.head + text.length * P.line + 4, rowsN = n ? Math.ceil(n / cols) : 0;
    boxes.set(k, { k, files, cols, w: r1(w), text, headH, h: headH + (rowsN ? rowsN * G.cell - (G.cell - G.sq) : 0) + P.pad, x: 0, y: 0, below: G.gy, above: G.gy });
  }
  // the layers top to bottom; a layer wider than the frame wraps into lines (a gap of gsub between them, gy between layers)
  let y = P.margin + 6;
  view.rows.forEach((row, ri) => {
    const lines = [[]]; let used = 0;
    for (const k of row) { const b = boxes.get(k), add = (lines.at(-1).length ? G.gx : 0) + b.w; if (lines.at(-1).length && used + add > avail) { lines.push([]); used = 0; } used += (lines.at(-1).length ? G.gx : 0) + b.w; lines.at(-1).push(b); }
    lines.forEach((ln, li) => {
      const lw = ln.reduce((m, b) => m + b.w, 0) + G.gx * (ln.length - 1); let x = P.margin + Math.max(0, (avail - lw) / 2);
      const h = Math.max(...ln.map(b => b.h)), last = li === lines.length - 1, first = li === 0;
      for (const b of ln) { b.x = r1(x); b.y = y; x += b.w + G.gx; b.below = last ? G.gy : G.gsub; b.above = first ? (ri ? G.gy : P.margin) : G.gsub; }
      y += h + (last ? (ri === view.rows.length - 1 ? 0 : G.gy) : G.gsub);
    });
  });
  const H = Math.ceil(y + P.margin + 4), maxN = Math.max(1, ...view.bands.map(b => b.n));
  // band ends spread along a box's edge, ordered by the other end's x so bands cross less (layoutMap's own rule)
  const cx = k => boxes.get(k).x + boxes.get(k).w / 2, ends = new Map(), key = (k, s) => `${k} ${s}`;
  const sideOf = b => { const d = boxes.get(b.to).y - boxes.get(b.from).y; return d > 0 ? ['bottom', 'top'] : d < 0 ? ['top', 'bottom'] : ['top', 'top']; };
  for (const b of view.bands) { const [s, t] = sideOf(b); for (const [k, side, o] of [[b.from, s, b.to], [b.to, t, b.from]]) { if (!ends.has(key(k, side))) ends.set(key(k, side), []); ends.get(key(k, side)).push({ b, o }); } }
  for (const l of ends.values()) l.sort((p, q) => cx(p.o) - cx(q.o) || p.o - q.o);
  const at = (k, side, b) => { const l = ends.get(key(k, side)), j = l.findIndex(e => e.b === b), B = boxes.get(k); return [r1(B.x + B.w * (j + 1) / (l.length + 1)), side === 'bottom' ? B.y + B.h : B.y, j]; };
  const bands = view.bands.map(b => {
    const [s, t] = sideOf(b), [x1, y1, j] = at(b.from, s, b), [x2, y2] = at(b.to, t, b), F = boxes.get(b.from);
    const c = s === t ? -G.gy / 2 : (y2 - y1) / 2, c2 = s === t ? c : -c, w = bandW(b.n, maxN);
    const pt = u => { const v = 1 - u; return [v ** 3 * x1 + 3 * v * v * u * x1 + 3 * v * u * u * x2 + u ** 3 * x2, v ** 3 * y1 + 3 * v * v * u * (y1 + c) + 3 * v * u * u * (y2 + c2) + u ** 3 * y2]; };
    // the number sits in the first gap the band crosses, beside it (staggered for the ends of one edge)
    const want = s === 'bottom' ? y1 + F.below * (j % 2 ? 0.68 : 0.42) : s === t ? null : y1 - F.above * (j % 2 ? 0.68 : 0.42);
    let u = 0.5;
    if (want !== null) { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { u = (lo + hi) / 2; const yy = pt(u)[1]; if ((yy < want) === (y2 > y1)) lo = u; else hi = u; } }
    const [px, py] = pt(u), { own, text: label } = bandWords(b, pk), tw = fmW(label, 6.6);
    const gap = s === 'bottom' ? [y1 + 12, y1 + F.below - 2] : s === t ? [py - 30, py + 30] : [y1 - F.above + 12, y1 - 2];   // the number stays in its gap
    return { b, w, label, own, tw, px, py, gap, lx: 0, ly: 0, end: false, d: `M${x1} ${y1}C${x1} ${r1(y1 + c)} ${x2} ${r1(y2 + c2)} ${x2} ${y2}` };
  });
  placeLabels(bands, W);
  return { boxes, bands, W, H, maxN, G };
}

/** the bands [{ w, tw, px, py, gap }] -> each its number's place lx, ly, end (text-anchor end): beside its band, right (else left) of it,
 *  inside the frame; one that would cover another tries the other side and a line up or down within its gap (the first clear place wins;
 *  none clear: the first place) */
export function placeLabels(bands, W) {
  const span = x => (x.end ? [x.lx - x.tw, x.lx] : [x.lx, x.lx + x.tw]), placed = [], hits = x => placed.some(p => { const [a0, a1] = span(x), [b0, b1] = span(p); return a0 < b1 && b0 < a1 && Math.abs(x.ly - p.ly) < 14; });
  for (const x of bands) {
    const spots = [];
    for (const dy of [0, 14, -14, 28, -28, 42, -42]) for (const side of [1, -1]) {
      const ly = x.py + 4 + dy; if (dy && (ly < x.gap[0] || ly > x.gap[1])) continue;
      let lx = x.px + side * (x.w / 2 + 6), end = side < 0;
      if (!end && lx + x.tw > W - 2) continue; if (end && lx - x.tw < 2) continue;
      spots.push([lx, ly, end]);
    }
    if (!spots.length) spots.push([Math.max(2, Math.min(x.px + x.w / 2 + 6, W - 2 - x.tw)), x.py + 4, false]);
    const ok = spots.find(([lx, ly, end]) => { x.lx = lx; x.ly = ly; x.end = end; return !hits(x); }) ?? spots[0];
    [x.lx, x.ly, x.end] = [r1(ok[0]), r1(ok[1]), ok[2]];
    placed.push(x);
  }
}

// ---- S6: a picked file (SPEC 6.5). pk = { i, name (its base name), ...pickModel } or null ----
/** a band's words: "N imports", or, carrying the picked file's own links, "2 to records.mjs · of 96 imports" (own: that 2) */
export function bandWords(b, pk) { const own = pk ? pk.own.get(`${b.from} ${b.to}`) || 0 : 0; return { own, text: own ? `${fmN(own)} to ${pk.name} · of ${fmS(b.n, 'import')}` : fmS(b.n, 'import') }; }
const NONE = 'no file here depends on it';   // drawn muted: no link, so not the accent
/** a neighbour's box with a pick: "2 files import it · 1 more through others", "none imports it · 2 through others", or no dependent */
export function neighbourWords(pk, k) {
  const c = pk.perArea.get(k) || { direct: 0, through: 0 };
  if (!c.direct && !c.through) return NONE;
  return `${c.direct ? `${fmS(c.direct, 'file')} import${c.direct === 1 ? 's' : ''} it` : 'none imports it'}${c.through ? ` · ${fmN(c.through)} ${c.direct ? 'more ' : ''}through others` : ''}`;
}
/** a file's marks as classes: m0 picked, m1 imports it, m2 through others, mi it imports; fade: no link to it */
export function markCls(pk, i) {
  if (!pk) return ''; const d = pk.depth.get(i), imp = pk.imports.has(i);
  return d === undefined && !imp ? ' fade' : `${d === 0 ? ' m0' : d === 1 ? ' m1' : d >= 2 ? ' m2' : ''}${imp ? ' mi' : ''}`;
}
/** a file's outlines over its rect (the mock's): the picked file a 3 px dark line with a light inner ring, a direct importer a 2 px accent
 *  line, through others 1.5 px accent dashed 3 2, a file it imports 2.5 px dark dashed 7 4 over light; a rect of 9 px or less is filled
 *  with the accent instead (through others at 0.6) */
export function markSvg(pk, i, x, y, w, h) {
  if (!pk) return ''; const d = pk.depth.get(i), imp = pk.imports.has(i) && d !== 0, big = w > 9 && h > 9; let s = '';
  const R = (inset, cls, sw, o = '') => `<rect class="${cls}" x="${r1(x + inset + sw / 2)}" y="${r1(y + inset + sw / 2)}" width="${r1(Math.max(0, w - 2 * inset - sw))}" height="${r1(Math.max(0, h - 2 * inset - sw))}" stroke-width="${sw}"${o}/>`;
  const F = (o = '') => `<rect class="mkf" x="${r1(x)}" y="${r1(y)}" width="${r1(Math.max(w, 1))}" height="${r1(Math.max(h, 1))}"${o}/>`;
  if (d === 0) s += R(3, 'mk2', 1.5) + R(0, 'mk', 3);
  else if (d === 1) s += big ? R(0, 'mka', 2) : F();
  else if (d >= 2) s += big ? R(0, 'mka', 1.5, ' stroke-dasharray="3 2"') : F(' opacity="0.6"');
  if (imp) { const ins = d !== undefined && big ? 2 : 0; s += R(ins, 'mk2', 2.5) + R(ins, 'mk', 2.5, ' stroke-dasharray="7 4"'); }
  return s;
}
/** the bands' paths: with a pick, a band carrying its links at full strength with an accent line inside, the others faded */
const bandPaths = (D, bands, pk, maxN) => bands.map(x => `<path class="band${pk ? (x.own ? ' lit' : ' dim') : ''}" d="${x.d}" stroke-width="${x.w}"><title>${fmX(D.areas[x.b.from].id)} → ${fmX(D.areas[x.b.to].id)}: ${fmX(x.label)}</title></path>${x.own ? `<path class="bown" d="${x.d}" stroke-width="${Math.max(2, r1(bandW(x.own, maxN) - 2))}"/>` : ''}`).join('');
/** the bands' numbers: "N imports", or "<b>2 to records.mjs</b> · of 96 imports"; with a pick, a band without its links faded */
const bandLabels = (bands, pk) => bands.map(x => `<text class="blabel${pk && !x.own ? ' dim' : ''}" x="${x.lx}" y="${x.ly}"${x.end ? ' text-anchor="end"' : ''}>${x.own ? `<tspan class="own">${fmX(x.label.split(' · ')[0])}</tspan> · of <tspan class="bn">${fmN(x.b.n)}</tspan>` : `<tspan class="bn">${fmN(x.b.n)}</tspan>`} import${x.b.n === 1 ? '' : 's'}</text>`).join('');

/** the layout -> the SVG's inner markup (the bands under the boxes, the numbers over them, a pick's outlines over the squares) */
export function frameSvg(D, L, pk = null) {
  const P = FRAME_PX, G = L.G, names = D.areas;
  let s = bandPaths(D, L.bands, pk, L.maxN), marks = '';
  for (const B of L.boxes.values()) {
    s += `<g class="area" data-a="${fmX(names[B.k].id)}"><rect class="box" x="${B.x}" y="${B.y}" width="${B.w}" height="${r1(B.h)}" rx="4"/><text class="an" x="${r1(B.x + P.pad)}" y="${B.y + 17}">${fmX(names[B.k].id)}</text>`;
    B.text.forEach((t, j) => { s += `<text class="at" x="${r1(B.x + P.pad)}" y="${B.y + 33 + j * P.line}">${fmX(t)}</text>`; });
    B.files.forEach((i, j) => {
      const x = B.x + P.pad + (j % B.cols) * G.cell, y = B.y + B.headH + Math.floor(j / B.cols) * G.cell;
      s += `<rect class="sq s${D.step[i]}${markCls(pk, i)}" data-i="${i}" x="${r1(x)}" y="${r1(y)}" width="${G.sq}" height="${G.sq}" rx="1.5"><title>${fmX(D.files[i])} · ${fmS(D.lines[i], 'line')}</title></rect>`;
      marks += markSvg(pk, i, x, y, G.sq, G.sq);
    });
    s += '</g>';
  }
  return s + (marks ? `<g class="marks">${marks}</g>` : '') + bandLabels(L.bands, pk);
}

/** the legend's band key: 1, 10, 100 (and 1,000 when the widest band is that wide) at this view's scale */
export function bandKey(maxN) {
  let x = 0, s = '';
  for (const n of [1, 10, 100, 1000].filter(n => n < 1000 || maxN >= 1000)) { const w = bandW(n, maxN); s += `<rect class="bk" x="${r1(x)}" y="1" width="${w}" height="16"/><text class="bt" x="${r1(x + w + 4)}" y="14">${fmN(n)}</text>`; x += w + 4 + fmW(fmN(n), 6.6) + 10; }
  return `<svg width="${Math.ceil(x)}" height="18" aria-hidden="true">${s}</svg>`;
}

/** an opened area's geometry: the tiles' inset and head, the neighbour boxes' squares (9 px in a 12 px cell), the gap between neighbours
 *  in a row and between them and the area, the gap between stacked neighbours, the gap between the lanes their bands run down in */
export const AREA_PX = { head: 26, inset: 5, cell: 12, sq: 9, pad: 9, row_gap: 120, gy: 62, stack: 32, lane: 6, min_w: 260 };

/** D, the open area k, the view's state { tests }, the frame's width W -> { k, files, lines, facts, scale, box, tiles, minis, bands, nones, H, maxN }:
 *  the area as a box of tiles (one per file, its area lines x scale, squarified), the areas that import it above and those it imports below
 *  as small boxes, each joined to it by its band. Wide and when they fit, the neighbours stand in a row with their bands curving to the
 *  area's edge; else (and below 640 px) they stack in one column and each band runs in its own lane down the left side. */
export function areaLayout(D, k, tests, W, pk = null) {
  const P = FRAME_PX, A = AREA_PX, view = tests ? D.views.shown : D.views.hidden, avail = W - 2 * P.margin, narrow = W < P.narrow_below;
  const files = frameFiles(D, k, tests), lines = files.reduce((n, i) => n + D.lines[i], 0), maxN = Math.max(1, ...view.bands.map(b => b.n));
  const fw = avail - 2 * A.inset, fh = Math.round(narrow ? fw * 2 : Math.min(900, Math.max(360, fw * 0.6)));
  const items = files.map(i => ({ i, v: Math.max(D.lines[i], 1) })).sort((p, q) => q.v - p.v || p.i - q.i), sum = items.reduce((n, t) => n + t.v, 0);
  // at the bound the tiles take a rectangle of the frame's shape (at most its width) and of the area's size, not the whole frame
  const scale = tileScale(sum, fw, fh), bounded = sum * scale < fw * fh - 1, tw = bounded ? Math.min(fw, Math.sqrt(sum * scale * fw / fh)) : fw, th = bounded ? sum * scale / tw : fh;
  const facts = boxWords(D, files).facts, id = D.areas[k].id;
  const mini = (m, b, side, maxW) => {
    const fs = frameFiles(D, m, tests), n = fs.length, maxCols = Math.max(1, Math.floor((maxW - 2 * A.pad + A.cell - A.sq) / A.cell)), words = boxWords(D, fs).facts, extra = pk ? neighbourWords(pk, m) : null;
    let cols = Math.min(maxCols, Math.max(1, Math.ceil(Math.sqrt(n * 6)))); const nr = Math.max(1, Math.ceil(n / cols)); cols = Math.min(maxCols, Math.max(1, Math.ceil(n / nr)));
    const rows = n ? Math.ceil(n / cols) : 0, w = Math.min(maxW, Math.max(cols * A.cell - (A.cell - A.sq) + 2 * A.pad, fmW(D.areas[m].id, 7.2) + 2 * A.pad, fmW(words, 6.4) + 2 * A.pad, extra ? fmW(extra, 6.8) + 2 * A.pad : 0, 100)), headH = extra ? 58 : 42;
    return { k: m, b, side, files: fs, cols, facts: words, extra, w: r1(w), headH, h: headH + (rows ? rows * A.cell - (A.cell - A.sq) : 0) + A.pad, x: 0, y: 0, bw: bandW(b.n, maxN) };
  };
  const ins = view.bands.filter(b => b.to === k && b.from !== k).sort((p, q) => p.n - q.n || p.from - q.from), outs = view.bands.filter(b => b.from === k && b.to !== k).sort((p, q) => p.n - q.n || p.to - q.to);
  const other = (b, side) => (side === 'above' ? b.from : b.to), rowFits = l => l.reduce((n, q) => n + q.w, 0) + A.row_gap * (l.length - 1) <= avail;
  const plan = (list, side) => {
    const row = list.map(b => mini(other(b, side), b, side, avail)); if (!narrow && rowFits(row)) return { stack: false, list: row };
    const lanes = list.reduce((n, b) => n + bandW(b.n, maxN) + A.lane, A.lane); return { stack: true, lanes, list: list.map(b => mini(other(b, side), b, side, avail - lanes - 4)) };
  };
  const up = plan(ins, 'above'), down = plan(outs, 'below'), nones = [], bands = [], rowX = l => P.margin + (avail - l.reduce((n, q) => n + q.w, 0) - A.row_gap * (l.length - 1)) / 2;
  let y = P.margin + 6;
  // above: the importers in a row (bottoms aligned) or a column right of their lanes
  if (!up.list.length) { nones.push({ x: P.margin, y: y + 12, text: `none: no other area imports ${id}` }); y += 30; }
  else if (!up.stack) { const h = Math.max(...up.list.map(q => q.h)); let x = rowX(up.list); for (const q of up.list) { q.x = r1(x); q.y = y + h - q.h; x += q.w + A.row_gap; } y += h + A.gy; }
  else for (const q of up.list) { q.x = r1(P.margin + up.lanes + 4); q.y = y; y += q.h + A.stack; }
  const hw = fmW(id, 7.8) + 10 + fmW(facts, 6.4) + 2 * A.pad, bw = r1(Math.min(avail, Math.max(tw + 2 * A.inset, hw, A.min_w, up.stack ? up.lanes + 40 : 0, down.stack ? down.lanes + 40 : 0)));
  const box = { x: r1(up.stack || down.stack ? P.margin : P.margin + (avail - bw) / 2), y, w: bw, h: r1(A.head + th + A.inset) };
  const tiles = squarify(items, box.x + A.inset, box.y + A.head, tw, th).map(t => ({ ...t, fit: fitName(D.files[t.i].split('/').pop(), Math.max(0, t.w - 1), Math.max(0, t.h - 1), fmN(D.lines[t.i])) }));
  y = box.y + box.h;
  // below: the areas it imports, in a row (tops aligned) or a column
  if (!down.list.length) { nones.push({ x: P.margin, y: y + 22, text: `none: ${id} imports no other area` }); y += 30; }
  else if (!down.stack) { y += A.gy; let x = rowX(down.list); for (const q of down.list) { q.x = r1(x); q.y = y; x += q.w + A.row_gap; } y += Math.max(...down.list.map(q => q.h)); }
  else { y += A.stack; for (const q of down.list) { q.x = r1(P.margin + down.lanes + 4); q.y = y; y += q.h + A.stack; } y -= A.stack; }
  // the bands: in a row, a curve from the neighbour's edge to a point spread along the area's edge; stacked, a lane down the left side
  for (const [side, pl] of [['above', up], ['below', down]]) {
    const n = pl.list.length, row = [];
    pl.list.forEach((q, j) => {
      const { own, text: t } = bandWords(q.b, pk), x = { b: q.b, w: q.bw, label: t, own, tw: fmW(t, 6.6), lx: 0, ly: 0, end: false };
      if (!pl.stack) {
        const xq = r1(q.x + q.w / 2), xa = r1(box.x + box.w * (j + 1) / (n + 1)), [x1, y1, x2, y2] = side === 'above' ? [xq, q.y + q.h, xa, box.y] : [xa, box.y + box.h, xq, q.y], c = (y2 - y1) / 2;
        Object.assign(x, { d: `M${x1} ${y1}C${x1} ${r1(y1 + c)} ${x2} ${r1(y2 - c)} ${x2} ${y2}`, px: (x1 + x2) / 2, py: (y1 + y2) / 2, gap: [y1 + 12, y2 - 2] });
        row.push(x);
      } else {
        // the lane of the top importer is leftmost and of the top import rightmost, so no band crosses another; the number under / over its box
        const before = (side === 'above' ? pl.list.slice(0, j) : pl.list.slice(j + 1)).reduce((s, o) => s + o.bw + A.lane, A.lane), lx = r1(P.margin + before + q.bw / 2), my = q.y + 14;
        x.d = side === 'above' ? `M${q.x} ${my}H${lx}V${box.y}` : `M${lx} ${box.y + box.h}V${my}H${q.x}`;
        [x.lx, x.ly] = side === 'above' ? [q.x + 2, r1(q.y + q.h + 17)] : [q.x + 2, r1(q.y - 8)];
      }
      bands.push(x);
    });
    placeLabels(row, W);
  }
  return { k, files, lines, facts, scale, box, tiles, minis: [...up.list, ...down.list], bands, nones, H: Math.ceil(y + P.margin + 8), maxN };
}

/** an opened area's layout -> the SVG's inner markup (the bands under the boxes, the numbers over them; a tile's words in its step's ink) */
export function areaSvg(D, L, pk = null) {
  const A = AREA_PX, names = D.areas, b = L.box;
  let s = bandPaths(D, L.bands, pk, L.maxN), marks = '';
  for (const q of L.minis) {
    s += `<g class="mini" data-a="${fmX(names[q.k].id)}" data-side="${q.side}"><rect class="box" x="${q.x}" y="${q.y}" width="${q.w}" height="${r1(q.h)}" rx="4"/><text class="an" x="${r1(q.x + A.pad)}" y="${q.y + 16}">${fmX(names[q.k].id)}</text><text class="at" x="${r1(q.x + A.pad)}" y="${q.y + 31}">${fmX(q.facts)}</text>${q.extra ? `<text class="ext${q.extra === NONE ? ' none' : ''}" x="${r1(q.x + A.pad)}" y="${q.y + 47}">${fmX(q.extra)}</text>` : ''}`;
    q.files.forEach((i, j) => { const x = q.x + A.pad + (j % q.cols) * A.cell, y = q.y + q.headH + Math.floor(j / q.cols) * A.cell; marks += markSvg(pk, i, x, y, A.sq, A.sq);
      s += `<rect class="sq s${D.step[i]}${markCls(pk, i)}" data-i="${i}" x="${r1(x)}" y="${r1(y)}" width="${A.sq}" height="${A.sq}" rx="1"><title>${fmX(D.files[i])} · ${fmS(D.lines[i], 'line')}</title></rect>`; });
    s += '</g>';
  }
  s += `<g class="open" data-a="${fmX(names[L.k].id)}"><rect class="box obox" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="4"/><text class="an oname" x="${r1(b.x + A.pad)}" y="${r1(b.y + 17)}">${fmX(names[L.k].id)}<tspan class="at" dx="10">${fmX(L.facts)}</tspan></text>`;
  for (const t of L.tiles) {
    const st = D.step[t.i], X = r1(t.x + 4.5), Y = t.y + 0.5, mc = markCls(pk, t.i), fd = mc === ' fade' ? ' fade' : '';
    marks += markSvg(pk, t.i, t.x + 0.5, Y, Math.max(0, t.w - 1), Math.max(0, t.h - 1));
    s += `<rect class="tile s${st}${mc}" data-i="${t.i}" x="${r1(t.x + 0.5)}" y="${r1(Y)}" width="${r1(Math.max(0, t.w - 1))}" height="${r1(Math.max(0, t.h - 1))}"><title>${fmX(D.files[t.i])} · ${fmS(D.lines[t.i], 'line')}</title></rect>`;
    if (!t.fit) continue;
    // one line: centred in a low tile; the count is lighter (on its own line, or after the name on one line)
    const ls = t.fit.lines, one = t.fit.count && ls.length === 1, ct = fmN(D.lines[t.i]), y0 = ls.length === 1 ? Y + Math.min(13, (t.h - 1) / 2 + 4) : Y + 13;
    ls.forEach((l, j) => {
      const yy = r1(y0 + j * 13), cnt = t.fit.count && !one && j === ls.length - 1;
      s += one ? `<text class="tn k${st}${fd}" x="${X}" y="${yy}">${fmX(l.slice(0, l.length - ct.length - 1))}<tspan class="tc" dx="6">${ct}</tspan></text>` : `<text class="tn k${st}${cnt ? ' tc' : ''}${fd}" x="${X}" y="${yy}">${fmX(l)}</text>`;
    });
  }
  s += '</g>' + (marks ? `<g class="marks">${marks}</g>` : '') + L.nones.map(n => `<text class="none at" x="${n.x}" y="${n.y}">${fmX(n.text)}</text>`).join('');
  return s + bandLabels(L.bands, pk);
}

/** the legend's size key: a tile of 10 and of 50 lines at the opened area's scale (px² per line) */
export function sizeKey(scale) {
  let x = 0, s = ''; const H = Math.sqrt(50 * scale);
  for (const v of [10, 50]) { const d = Math.sqrt(v * scale); s += `<rect class="zk" x="${r1(x + 0.5)}" y="${r1(H - d + 0.5)}" width="${r1(d)}" height="${r1(d)}"/><text class="bt" x="${r1(x + d + 5)}" y="${r1(H - 1)}">${v}</text>`; x += d + 5 + fmW(String(v), 6.6) + 12; }
  return `<svg width="${Math.ceil(x + 2)}" height="${Math.ceil(H + 2)}" aria-hidden="true">${s}</svg>`;
}

/** D, a pick, the view's state { tests }, now (ms) -> the panel's markup, top to bottom: the path; lines, tokens, area; its use in words and
 *  numbers; the calls; the commands that ran it most; its most-called functions and how many never ran; its dependents per area (a row
 *  for the hidden tests); "Imported by" and "Imports", closed until opened, each entry a link that picks the file; the three buttons */
export function panelHtml(D, pk, tests, now) {
  const i = pk.i, u = D.use[i], use = pickUse(D, i, now), k = D.area[i], view = tests ? D.views.shown : D.views.hidden, drawn = new Set(view.rows.flat());
  const row = (a, b, cls = '') => `<tr><td class="f${cls}">${a}</td><td class="n">${b}</td></tr>`;
  let s = `<div class="k first">Picked file</div><div class="path">${fmX(D.files[i])}</div><div class="facts">${fmS(D.lines[i], 'line')}${D.tokens[i] !== null ? ` · ${fmN(D.tokens[i])} tokens` : ''} · area ${fmX(D.areas[k].id)}</div>`;
  s += `<div class="heat"><svg class="sw s${D.step[i]}" width="14" height="14" aria-hidden="true"><rect x="0.5" y="0.5" width="13" height="13" rx="3"/></svg><span id="pk-use">${fmX(use.line)}</span></div>${use.notes.map(n => `<div class="note">${fmX(n)}</div>`).join('')}`;
  if (u && D.step[i] > 0 && !(u[6] & 1)) s += `<div class="calls"><b>${fmN(u[2])}</b> call${u[2] === 1 ? '' : 's'}</div>`;
  if (D.cmds[i]?.length) s += `<div class="k">Ran most by</div><table>${D.cmds[i].map(([c, n]) => row(fmX(c), fmS(n, 'run'))).join('')}</table>`;
  if (D.fns[i]?.length || D.never[i]) s += `<div class="k">Most-called functions</div><table>${(D.fns[i] || []).map(([f, n]) => row(fmX(f), fmN(n))).join('')}</table>${D.never[i] ? `<div class="note">${fmN(D.never[i][0])} of ${fmS(D.never[i][1], 'function')} never ran</div>` : ''}`;
  const per = [...pk.perArea].filter(([a]) => drawn.has(a)).sort((p, q) => q[1].direct + q[1].through - p[1].direct - p[1].through || p[0] - q[0]);
  const hid = [...pk.perArea].filter(([a]) => !drawn.has(a)), hn = hid.reduce((c, [, v]) => ({ direct: c.direct + v.direct, through: c.through + v.through }), { direct: 0, through: 0 });
  s += '<div class="k">Files that depend on it, by area</div>';
  s += !pk.perArea.size ? '<div class="note">no file depends on it</div>' : `<table id="pk-areas"><tr><td class="h">area</td><td class="n">import it</td><td class="n">through others</td></tr>${per.map(([a, c]) => `<tr><td class="f">${fmX(D.areas[a].id)}</td><td class="n">${fmN(c.direct)}</td><td class="n">${fmN(c.through)}</td></tr>`).join('')}${hid.length ? `<tr><td class="f">tests (hidden, ${fmS(hid.length, 'area')})</td><td class="n">${fmN(hn.direct)}</td><td class="n">${fmN(hn.through)}</td></tr>` : ''}</table>`;
  const by = [...pk.depth].filter(([, d]) => d > 0).sort((p, q) => p[1] - q[1] || (D.files[p[0]] < D.files[q[0]] ? -1 : 1)), direct = by.filter(([, d]) => d === 1).length;
  const imp = [...pk.imports].sort((p, q) => (D.files[p] < D.files[q] ? -1 : 1));
  const link = (j, note = '') => `<li><a href="#" data-pick="${j}">${fmX(D.files[j])}</a>${note ? ` <span class="mute">${note}</span>` : ''}</li>`;
  s += `<details id="pk-by"><summary>Imported by<span class="c">${fmN(direct)} direct · ${fmN(by.length)} in all</span></summary><ol>${by.map(([j, d]) => link(j, d > 1 ? 'through others' : '')).join('')}</ol></details>`;
  s += `<details id="pk-imp"><summary>Imports<span class="c">${fmN(imp.length)}</span></summary><ol>${imp.map(j => link(j)).join('')}</ol></details>`;
  return s + '<div class="btns"><button type="button" data-view="code">Open code</button><button type="button" data-view="history">History</button><button type="button" data-view="blame">Blame</button></div>';
}

/** run in the frame: read the data, draw, wire the switch, the find field, hover / tap, the pick and the hash */
export function frameMain() {
  const D = JSON.parse(document.getElementById('mapdata').textContent), $ = id => document.getElementById(id);
  const theme = new URLSearchParams(location.search).get('theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.classList.add(theme);
  const svg = $('map'), wrap = $('mapwrap'), info = $('info'), panel = $('panel'), box = $('tests'), find = $('find');
  const st = { tests: false, file: -1, w: 0, area: -1, seek: false }, hid = $('hides').textContent;
  const hash = () => new URLSearchParams(location.hash.slice(1)), view = () => (st.tests ? D.views.shown : D.views.hidden);
  function draw() {
    const pk = st.file >= 0 ? { i: st.file, name: D.files[st.file].split('/').pop(), ...pickModel(D, st.file, view()) } : null;
    // the panel first: beside the map it takes its width
    panel.hidden = !pk; panel.innerHTML = pk ? panelHtml(D, pk, st.tests, Date.now()) : '';
    const W = Math.max(200, wrap.clientWidth), open = st.area >= 0, L = open ? areaLayout(D, st.area, st.tests, W, pk) : frameLayout(D, st.tests, W, pk);
    st.w = W; svg.setAttribute('width', W); svg.setAttribute('height', L.H); svg.setAttribute('viewBox', `0 0 ${W} ${L.H}`);
    svg.innerHTML = open ? areaSvg(D, L, pk) : frameSvg(D, L, pk);
    $('bandkey').innerHTML = bandKey(L.maxN);
    // an opened area: the way back with its name and facts, the size key at its scale, the line under it (the scale, the hidden importers)
    $('crumbs').hidden = $('lg-size').hidden = $('cap').hidden = !open;
    if (open) {
      const id = D.areas[st.area].id, more = st.tests ? 0 : D.views.shown.bands.filter(b => b.to === st.area && !D.views.hidden.rows.flat().includes(b.from)).length;
      $('here').textContent = id; $('herefacts').textContent = L.facts; $('sizekey').innerHTML = sizeKey(L.scale);
      $('cap').textContent = `one line of code is ${r1(L.scale)} px²${L.scale >= TILE_MAX ? ' (the upper bound: a small area does not fill the frame)' : ''}${st.tests ? '' : ` · tests hidden: ${more ? `${fmS(more, 'more area')} import${more === 1 ? 's' : ''}` : 'no hidden area imports'} ${id}`}`;
    }
    // the legend's kinds of link with their counts here (the opened area, else every drawn area)
    $('lg-pick').hidden = !pk;
    if (pk) {
      const here = open ? [st.area] : view().rows.flat(), c = here.reduce((n, a) => { const v = pk.perArea.get(a); return v ? { direct: n.direct + v.direct, through: n.through + v.through } : n; }, { direct: 0, through: 0 });
      $('n-direct').textContent = `(${fmN(c.direct)} here)`; $('n-through').textContent = `(${fmN(c.through)} here)`; $('n-imp').textContent = `(${fmN(pk.imports.size)})`;
    }
    const shown = view().rows.flat(), all = shown.flatMap(k => frameFiles(D, k, st.tests));
    $('facts').textContent = `${fmS(all.length, 'file')} in ${fmS(shown.length, 'area')} shown · ${fmN(all.reduce((n, i) => n + D.lines[i], 0))} lines`;
    $('lg-tests').hidden = !st.tests; box.checked = st.tests;
    $('hides').textContent = st.tests ? 'on · test files drawn as tests' : hid;
  }
  function fromHash() {
    const p = hash(), t = p.get('tests') === '1', f = p.get('file'), i = f === null ? -1 : D.files.indexOf(f);
    const a = p.get('area'), k = a === null ? -1 : D.areas.findIndex(x => x.id === a), v = t ? D.views.shown : D.views.hidden;
    const area = k >= 0 && v.rows.some(r => r.includes(k)) ? k : -1;   // an area the view does not draw (tests hidden, a test area): the overview
    const moved = area !== st.area, redraw = t !== st.tests || moved || i !== st.file; st.tests = t; st.area = area; st.file = i;
    if (redraw || !st.w) draw();
    if (moved) scrollTo(0, 0);
    if (st.seek) { st.seek = false; svg.querySelector('rect.m0')?.scrollIntoView({ block: 'center' }); }
  }
  box.addEventListener('change', () => { const p = hash(); if (box.checked) p.set('tests', '1'); else p.delete('tests'); location.hash = p.toString(); });
  addEventListener('hashchange', fromHash);
  // every pick, opening and going back writes the hash (hashchange draws): a box opens its area, a square its file's area with the file
  // picked, a tile picks its file (a second click unpicks), a panel link picks its file in its area (the tests shown for a test)
  const openArea = (k, i) => { const p = hash(); p.set('area', D.areas[k].id); if (i >= 0) p.set('file', D.files[i]); else p.delete('file'); location.hash = p.toString(); };
  const setFile = i => { const p = hash(); if (i >= 0) p.set('file', D.files[i]); else p.delete('file'); location.hash = p.toString(); };
  const goTo = i => { const p = hash(); if (D.step[i] === -2) p.set('tests', '1'); p.set('area', D.areas[D.area[i]].id); p.set('file', D.files[i]); location.hash = p.toString(); };
  const back = () => { const p = hash(); p.delete('area'); location.hash = p.toString(); };
  svg.addEventListener('click', e => {
    const t = e.target, tile = t.closest('rect.tile'), sq = t.closest('rect.sq'), g = t.closest('g.area');
    if (tile) setFile(+tile.dataset.i === st.file ? -1 : +tile.dataset.i);
    else if (sq) openArea(D.area[+sq.dataset.i], +sq.dataset.i);
    else if (st.area < 0 && g) openArea(D.areas.findIndex(x => x.id === g.dataset.a), -1);
    else if (st.area >= 0 && !t.closest('g.open')) back();   // a click outside the opened area
  });
  wrap.addEventListener('click', e => { if (e.target === wrap && st.area >= 0) back(); });
  $('back').addEventListener('click', back);
  // Esc: the pick first (once), then the opened area
  document.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.target === find) return; if (st.file >= 0) setFile(-1); else if (st.area >= 0) back(); });
  // the panel: a link picks its file; a button asks the dashboard page to open the viewer (the page checks the message before it acts)
  panel.addEventListener('click', e => {
    const a = e.target.closest('[data-pick]'), b = e.target.closest('button[data-view]');
    if (a) { e.preventDefault(); goTo(+a.dataset.pick); }
    else if (b && st.file >= 0) parent.postMessage({ norn: 'code-map', act: 'open', view: b.dataset.view, file: D.files[st.file] }, '*');
  });
  const say = e => { const r = e.target.closest && e.target.closest('rect[data-i]'); if (!r) return; const i = +r.dataset.i; info.textContent = `${D.files[i]} · ${fmS(D.lines[i], 'line')} · ${STEP[D.step[i]].word}`; };
  svg.addEventListener('pointerover', say); svg.addEventListener('pointerdown', say);
  const seek = () => {
    const v = find.value.trim().toLowerCase(); if (!v) return;
    const base = f => f.split('/').pop().toLowerCase();
    let i = D.files.findIndex(f => f.toLowerCase() === v); if (i < 0) i = D.files.findIndex(f => base(f) === v); if (i < 0) i = D.files.findIndex(f => f.toLowerCase().includes(v));
    info.textContent = i < 0 ? `no file matches "${find.value.trim()}"` : `${D.files[i]} · ${fmS(D.lines[i], 'line')} · ${STEP[D.step[i]].word}`;
    if (i >= 0 && i !== st.file) { st.seek = true; goTo(i); }   // its area opens with it picked (a test file: the switch goes on)
  };
  find.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); seek(); } });
  find.addEventListener('change', seek);   // a pick from the list (datalist) or the field left with a new name
  addEventListener('resize', () => { if (wrap.clientWidth !== st.w) draw(); });
  fromHash();
  document.body.dataset.ready = '1';
}
