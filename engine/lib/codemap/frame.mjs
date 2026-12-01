// RM-a-92 code-use S4 (PLAN-code-use 5.4, SPEC 6.3): the Code > Map frame's script. It draws from the embedded MapData
// (the JSON in #mapdata, codemapdata.mjs) alone: the areas of the view (tests hidden, the default, or shown)
// as boxes in its layers, an importer above what it imports, each file a square of one size in its step's look (the colours are the
// page's CSS classes s-2 .. s4, codemappage.mjs), each band as wide as bandW and its number beside it. The boxes of a layer wrap to the
// frame's width, so at 390 px a layer stacks into lines and the squares get smaller; the text keeps its size, nothing scrolls sideways.
// A square names its file and lines in #info on hover and on a touch (a tap or a long press; `title` alone does not work by touch).
// A pick (a click on a square, the find field + Enter, `#file=<path>` on load) lights the file's importers (direct, then the rest) and
// lists them under the map, as before S4. The hash holds the view: `tests=1` (the switch), `file=` (read on load and on a change).
// The theme comes from the URL (`theme=light|dark|system`, the dashboard's). Bundled by codemappage.mjs: named top-level exports,
// names unique across lib/codemap/, it imports only scale.mjs; frameMain() is called by the bundle, never on import.
import { STEP, bandW } from './scale.mjs';

/** the frame's geometry by width: one cell per file (the square inside it), the box's padding, the gaps between boxes and layers */
export const FRAME_PX = { wide: { cell: 20, sq: 16, gx: 28, gy: 86, gsub: 40 }, narrow: { cell: 12, sq: 10, gx: 12, gy: 84, gsub: 64 }, narrow_below: 640, pad: 12, margin: 4, line: 15, head: 22, box_min: 120 };
const fmN = n => Number(n).toLocaleString('en-US'), fmS = (n, w) => `${fmN(n)} ${w}${n === 1 ? '' : 's'}`;
const fmX = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmW = (s, px) => String(s).length * px;   // a text's width, estimated (system-ui: ~6.4 px a character at 11 px, 7.2 bold at 12 px)
const fmR = n => Math.round(n * 10) / 10;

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
export function frameLayout(D, tests, W) {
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
    boxes.set(k, { k, files, cols, w: fmR(w), text, headH, h: headH + (rowsN ? rowsN * G.cell - (G.cell - G.sq) : 0) + P.pad, x: 0, y: 0, below: G.gy, above: G.gy });
  }
  // the layers top to bottom; a layer wider than the frame wraps into lines (a gap of gsub between them, gy between layers)
  let y = P.margin + 6;
  view.rows.forEach((row, ri) => {
    const lines = [[]]; let used = 0;
    for (const k of row) { const b = boxes.get(k), add = (lines.at(-1).length ? G.gx : 0) + b.w; if (lines.at(-1).length && used + add > avail) { lines.push([]); used = 0; } used += (lines.at(-1).length ? G.gx : 0) + b.w; lines.at(-1).push(b); }
    lines.forEach((ln, li) => {
      const lw = ln.reduce((m, b) => m + b.w, 0) + G.gx * (ln.length - 1); let x = P.margin + Math.max(0, (avail - lw) / 2);
      const h = Math.max(...ln.map(b => b.h)), last = li === lines.length - 1, first = li === 0;
      for (const b of ln) { b.x = fmR(x); b.y = y; x += b.w + G.gx; b.below = last ? G.gy : G.gsub; b.above = first ? (ri ? G.gy : P.margin) : G.gsub; }
      y += h + (last ? (ri === view.rows.length - 1 ? 0 : G.gy) : G.gsub);
    });
  });
  const H = Math.ceil(y + P.margin + 4), maxN = Math.max(1, ...view.bands.map(b => b.n));
  // band ends spread along a box's edge, ordered by the other end's x so bands cross less (layoutMap's own rule)
  const cx = k => boxes.get(k).x + boxes.get(k).w / 2, ends = new Map(), key = (k, s) => `${k} ${s}`;
  const sideOf = b => { const d = boxes.get(b.to).y - boxes.get(b.from).y; return d > 0 ? ['bottom', 'top'] : d < 0 ? ['top', 'bottom'] : ['top', 'top']; };
  for (const b of view.bands) { const [s, t] = sideOf(b); for (const [k, side, o] of [[b.from, s, b.to], [b.to, t, b.from]]) { if (!ends.has(key(k, side))) ends.set(key(k, side), []); ends.get(key(k, side)).push({ b, o }); } }
  for (const l of ends.values()) l.sort((p, q) => cx(p.o) - cx(q.o) || p.o - q.o);
  const at = (k, side, b) => { const l = ends.get(key(k, side)), j = l.findIndex(e => e.b === b), B = boxes.get(k); return [fmR(B.x + B.w * (j + 1) / (l.length + 1)), side === 'bottom' ? B.y + B.h : B.y, j]; };
  const bands = view.bands.map(b => {
    const [s, t] = sideOf(b), [x1, y1, j] = at(b.from, s, b), [x2, y2] = at(b.to, t, b), F = boxes.get(b.from);
    const c = s === t ? -G.gy / 2 : (y2 - y1) / 2, c2 = s === t ? c : -c, w = bandW(b.n, maxN);
    const pt = u => { const v = 1 - u; return [v ** 3 * x1 + 3 * v * v * u * x1 + 3 * v * u * u * x2 + u ** 3 * x2, v ** 3 * y1 + 3 * v * v * u * (y1 + c) + 3 * v * u * u * (y2 + c2) + u ** 3 * y2]; };
    // the number sits in the first gap the band crosses, beside it (staggered for the ends of one edge)
    const want = s === 'bottom' ? y1 + F.below * (j % 2 ? 0.68 : 0.42) : s === t ? null : y1 - F.above * (j % 2 ? 0.68 : 0.42);
    let u = 0.5;
    if (want !== null) { let lo = 0, hi = 1; for (let i = 0; i < 30; i++) { u = (lo + hi) / 2; const yy = pt(u)[1]; if ((yy < want) === (y2 > y1)) lo = u; else hi = u; } }
    const [px, py] = pt(u), label = fmS(b.n, 'import'), tw = fmW(label, 6.6);
    const gap = s === 'bottom' ? [y1 + 12, y1 + F.below - 2] : s === t ? [py - 30, py + 30] : [y1 - F.above + 12, y1 - 2];   // the number stays in its gap
    return { b, w, label, tw, px, py, gap, lx: 0, ly: 0, end: false, d: `M${x1} ${y1}C${x1} ${fmR(y1 + c)} ${x2} ${fmR(y2 + c2)} ${x2} ${y2}` };
  });
  // a number sits beside its band, right (else left) of it, inside the frame; one that would cover another tries the other side and a
  // line up or down within its gap (the first clear place wins; none clear: the first place)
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
    [x.lx, x.ly, x.end] = [fmR(ok[0]), fmR(ok[1]), ok[2]];
    placed.push(x);
  }
  return { boxes, bands, W, H, maxN, G };
}

/** the layout -> the SVG's inner markup (the bands under the boxes, the numbers over them) */
export function frameSvg(D, L) {
  const P = FRAME_PX, G = L.G, names = D.areas;
  let s = L.bands.map(x => `<path class="band" d="${x.d}" stroke-width="${x.w}"><title>${fmX(names[x.b.from].id)} → ${fmX(names[x.b.to].id)}: ${x.label}</title></path>`).join('');
  for (const B of L.boxes.values()) {
    s += `<g class="area" data-a="${fmX(names[B.k].id)}"><rect class="box" x="${B.x}" y="${B.y}" width="${B.w}" height="${fmR(B.h)}" rx="4"/><text class="an" x="${fmR(B.x + P.pad)}" y="${B.y + 17}">${fmX(names[B.k].id)}</text>`;
    B.text.forEach((t, j) => { s += `<text class="at" x="${fmR(B.x + P.pad)}" y="${B.y + 33 + j * P.line}">${fmX(t)}</text>`; });
    B.files.forEach((i, j) => {
      const x = B.x + P.pad + (j % B.cols) * G.cell, y = B.y + B.headH + Math.floor(j / B.cols) * G.cell;
      s += `<rect class="sq s${D.step[i]}" data-i="${i}" x="${fmR(x)}" y="${fmR(y)}" width="${G.sq}" height="${G.sq}" rx="1.5"><title>${fmX(D.files[i])} · ${fmS(D.lines[i], 'line')}</title></rect>`;
    });
    s += '</g>';
  }
  return s + L.bands.map(x => `<text class="blabel" x="${x.lx}" y="${x.ly}"${x.end ? ' text-anchor="end"' : ''}><tspan class="bn">${fmN(x.b.n)}</tspan> import${x.b.n === 1 ? '' : 's'}</text>`).join('');
}

/** the legend's band key: 1, 10, 100 (and 1,000 when the widest band is that wide) at this view's scale */
export function bandKey(maxN) {
  let x = 0, s = '';
  for (const n of [1, 10, 100, 1000].filter(n => n < 1000 || maxN >= 1000)) { const w = bandW(n, maxN); s += `<rect class="bk" x="${fmR(x)}" y="1" width="${w}" height="16"/><text class="bt" x="${fmR(x + w + 4)}" y="14">${fmN(n)}</text>`; x += w + 4 + fmW(fmN(n), 6.6) + 10; }
  return `<svg width="${Math.ceil(x)}" height="18" aria-hidden="true">${s}</svg>`;
}

/** run in the frame: read the data, draw, wire the switch, the find field, hover / tap, the pick and the hash */
export function frameMain() {
  const D = JSON.parse(document.getElementById('mapdata').textContent), $ = id => document.getElementById(id);
  const theme = new URLSearchParams(location.search).get('theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.classList.add(theme);
  const svg = $('map'), wrap = $('mapwrap'), info = $('info'), out = $('deps'), box = $('tests'), find = $('find');
  const st = { tests: false, file: -1, w: 0 }, hid = $('hides').textContent;
  const hash = () => new URLSearchParams(location.hash.slice(1));
  function pick(i) {
    st.file = i; out.textContent = '';
    for (const r of svg.querySelectorAll('rect.sq')) r.classList.remove('h0', 'h1', 'h2');
    if (!(i >= 0)) return;
    const depth = new Map([[i, 0]]), q = [i];
    for (let k = 0; k < q.length; k++) for (const j of D.dep[q[k]]) if (!depth.has(j) && (st.tests || D.step[j] !== -2)) { depth.set(j, depth.get(q[k]) + 1); q.push(j); }
    for (const [j, d] of depth) { const r = svg.querySelector(`rect.sq[data-i="${j}"]`); if (r) r.classList.add(d === 0 ? 'h0' : d === 1 ? 'h1' : 'h2'); }
    const rows = q.slice(1), direct = rows.filter(j => depth.get(j) === 1).length, h = document.createElement('div');
    h.textContent = `${D.files[i]}: ${fmS(direct, 'direct importer')}, ${fmS(rows.length, 'file')} depend on it in all`; out.append(h);
    if (rows.length) { const ol = document.createElement('ol'); for (const j of rows) { const li = document.createElement('li'); li.className = 'mono'; li.textContent = D.files[j] + (depth.get(j) > 1 ? `  (depth ${depth.get(j)})` : ''); ol.append(li); } out.append(ol); }
  }
  function draw() {
    const W = Math.max(200, wrap.clientWidth), L = frameLayout(D, st.tests, W);
    st.w = W; svg.setAttribute('width', W); svg.setAttribute('height', L.H); svg.setAttribute('viewBox', `0 0 ${W} ${L.H}`);
    svg.innerHTML = frameSvg(D, L);
    $('bandkey').innerHTML = bandKey(L.maxN);
    const files = [...L.boxes.values()].reduce((n, b) => n + b.files.length, 0), lines = [...L.boxes.values()].reduce((n, b) => b.files.reduce((m, i) => m + D.lines[i], n), 0);
    $('facts').textContent = `${fmS(files, 'file')} in ${fmS(L.boxes.size, 'area')} shown · ${fmN(lines)} lines`;
    $('lg-tests').hidden = !st.tests; box.checked = st.tests;
    $('hides').textContent = st.tests ? 'on · test files drawn as tests' : hid;
    pick(st.file);
  }
  function fromHash() {
    const p = hash(), t = p.get('tests') === '1', f = p.get('file'), i = f === null ? st.file : D.files.indexOf(f);
    const redraw = t !== st.tests; st.tests = t;
    if (redraw || !st.w) draw();
    if (i !== st.file || f !== null) pick(i);
  }
  box.addEventListener('change', () => { const p = hash(); if (box.checked) p.set('tests', '1'); else p.delete('tests'); location.hash = p.toString(); });
  addEventListener('hashchange', fromHash);
  svg.addEventListener('click', e => { const r = e.target.closest && e.target.closest('rect.sq'); if (r) pick(+r.dataset.i); });
  const say = e => { const r = e.target.closest && e.target.closest('rect.sq'); if (!r) return; const i = +r.dataset.i; info.textContent = `${D.files[i]} · ${fmS(D.lines[i], 'line')} · ${STEP[D.step[i]].word}`; };
  svg.addEventListener('pointerover', say); svg.addEventListener('pointerdown', say);
  const seek = () => {
    const v = find.value.trim().toLowerCase(); if (!v) return;
    const base = f => f.split('/').pop().toLowerCase();
    let i = D.files.findIndex(f => f.toLowerCase() === v); if (i < 0) i = D.files.findIndex(f => base(f) === v); if (i < 0) i = D.files.findIndex(f => f.toLowerCase().includes(v));
    if (i >= 0 && D.step[i] === -2 && !st.tests) { const p = hash(); p.set('tests', '1'); location.hash = p.toString(); }   // a test file: the switch goes on (hashchange redraws, the pick stays)
    info.textContent = i < 0 ? `no file matches "${find.value.trim()}"` : `${D.files[i]} · ${fmS(D.lines[i], 'line')} · ${STEP[D.step[i]].word}`;
    pick(i);
    svg.querySelector('rect.sq.h0')?.scrollIntoView({ block: 'center' });
  };
  find.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); seek(); } });
  find.addEventListener('change', seek);   // a pick from the list (datalist) or the field left with a new name
  addEventListener('resize', () => { if (wrap.clientWidth !== st.w) draw(); });
  fromHash();
  document.body.dataset.ready = '1';
}
