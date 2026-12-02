// RM-a-92 code-use S5 (PLAN-code-use 5.4, SPEC 6.4): an opened area's tiles, pure. squarify lays items { i, v } (sorted by v
// descending, then i) out as rectangles whose areas are in proportion to v, rows chosen so the tiles stay near square (the mock's
// layout, mock-E.mjs). fitName says which words fit a tile of w x h px in 11 px text, in the mock's order: the name with its line count
// under it, both on one line, the name broken at . - _ with the count under it, the name alone, the name cut to at least 4 characters
// and an ellipsis, nothing. Text widths are estimated per character (system-ui, with a margin). Bundled into the frame by
// codemappage.mjs: named top-level exports, names unique across lib/codemap/, no import.

/** a text's width in px at `px` (system-ui / Segoe UI, rough per character, with a safety margin: the mock's estimate) */
export function nameW(s, px = 11) {
  let w = 0;
  for (const ch of String(s)) w += /[il.,:;|!'`]/.test(ch) ? 0.25 : /[fjrt\-()[\] ]/.test(ch) ? 0.34 : /[mw]/.test(ch) ? 0.84 : /[MW]/.test(ch) ? 0.92 : /[A-Z]/.test(ch) ? 0.64 : /[0-9]/.test(ch) ? 0.56 : 0.53;
  return w * px * 1.08;
}

/** items [{ i, v }] (v > 0, sorted by v descending then i), a rectangle -> [{ ...item, x, y, w, h }] covering it, areas in proportion to v */
export function squarify(items, x, y, W, H) {
  const out = [], total = items.reduce((s, it) => s + it.v, 0);
  if (!total || W <= 0 || H <= 0) return out;
  const k = (W * H) / total, worst = (row, side) => { const s = row.reduce((t, r) => t + r.a, 0), mx = Math.max(...row.map(r => r.a)), mn = Math.min(...row.map(r => r.a)); return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn)); };
  let rest = items.map(it => ({ it, a: it.v * k })), rx = x, ry = y, rw = W, rh = H;
  while (rest.length) {
    const side = Math.min(rw, rh), row = [rest[0]]; let n = 1;
    while (n < rest.length && worst([...row, rest[n]], side) <= worst(row, side)) row.push(rest[n++]);
    rest = rest.slice(n);
    const s = row.reduce((t, r) => t + r.a, 0), last = !rest.length;
    // the row is a column along the shorter side; the last row takes what is left exactly (no rounding gap at the far edge)
    if (rw >= rh) { const cw = last ? rw : s / rh; let yy = ry; row.forEach((r, j) => { const h = j === row.length - 1 ? ry + rh - yy : r.a / cw; out.push({ ...r.it, x: rx, y: yy, w: cw, h }); yy += h; }); rx += cw; rw -= cw; }
    else { const ch = last ? rh : s / rw; let xx = rx; row.forEach((r, j) => { const w = j === row.length - 1 ? rx + rw - xx : r.a / ch; out.push({ ...r.it, x: xx, y: ry, w, h: ch }); xx += w; }); ry += ch; rh -= ch; }
  }
  return out;
}

/** a file's name, the tile's room w x h (px, the words start 4 px in), its line count as text -> { lines, count, cut } | null (nothing fits):
 *  lines are the text lines top to bottom (the count, when drawn, ends the last one: under the name, or on its line after a space) */
export function fitName(name, w, h, count = '') {
  const fits = t => nameW(t) + 8 <= w, nm = String(name), ct = String(count);
  if (ct && h >= 30 && fits(nm) && fits(ct)) return { lines: [nm, ct], count: true, cut: false };
  if (ct && h >= 16 && nameW(nm) + 6 + nameW(ct) + 8 <= w) return { lines: [`${nm} ${ct}`], count: true, cut: false };
  if (ct && w >= 44) {
    const L = [];
    for (const c of nm.split(/(?=[.\-_])/)) { if (L.length && fits(L.at(-1) + c)) L[L.length - 1] += c; else L.push(c); }
    if (L.length >= 2 && L.every(fits) && fits(ct) && 13 * (L.length + 1) + 4 <= h) return { lines: [...L, ct], count: true, cut: false };
  }
  if (h >= 16 && fits(nm)) return { lines: [nm], count: false, cut: false };
  let c = nm.replace(/\.[a-z]+$/, '');
  while (c.length > 4 && !fits(c + '…')) c = c.slice(0, -1);
  return h >= 16 && c.length >= 4 && fits(c + '…') ? { lines: [c + '…'], count: false, cut: true } : null;
}
