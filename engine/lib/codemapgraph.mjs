// Code > Map drawn from the code graph (RM-a-66): no model, deterministic, free. Read ONLY through the graph's reader (codegraph.mjs,
// docs/code-graph.md). Areas (RM-a-94, docs/code-summary.md "Areas"): the project's committed table code-areas.json, read at the graph's
// commit (areaTableAt: the table is the code's fact, so every computer and every reader sees one map per commit), its first row whose glob
// holds the file; a file no row holds is in its folder cut to MAP_GRAPH.area_depth segments of its project path (a file at the project
// root is the area "(root)"). No table, or a broken one, is an error the reader shows, never the folder rule alone. The drawn files are the project's own graph-language files that are not excluded (no manifest,
// no vendored / generated file; an edge leaving the project folder is not drawn). A band between two areas is as wide as the distinct
// file-to-file import edges between them (FAN_KINDS, no self-edge). Layout: our own layered one (no dependency; a few hundred boxes):
// back edges of a DFS in id order dropped, each area's layer the longest path to an area that imports nothing, importers drawn above
// what they import, the order inside a row by barycenter sweeps. The page itself (its style, legend and the frame's
// script that draws from the data) is codemappage.mjs's (RM-a-92 S4). The page embeds codemapdata.mjs's MapData (RM-a-92 S3): drawMap there reads the inputs, joins them
// and passes them to drawGraphMap here (this module never imports that one: no import cycle). `norn code history` (the tick's start when
// HEAD moves) redraws it from the graph it already read, `norn code use fold` when new counts came in; the page lands in
// <state>/code/graphmap and GET /code-map/ serves it under mapCsp (sandboxed, no network). browserOf: the browser code, what the module
// scripts of the project's .html files reach.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { FAN_KINDS, LANGS, reach } from './codegraph.mjs';
import { readJsonS } from './fsnap.mjs';
import { atomicWrite } from './policy.mjs';
import { sha } from './views.mjs';
import { renderMap } from './codemappage.mjs';
import { r1 } from './codemap/scale.mjs';
export { r1 };   // codetargets.mjs reads it here; the one definition is codemap/scale.mjs's (the frame may import only codemap/)

// every threshold of this module (px are the SVG's own units; the page scales the drawing to its frame's width)
export const MAP_GRAPH = { area_depth: 2, band_min_px: 2, band_max_px: 26, cell: 10, cols_max: 16, pad: 8, head: 22, gap_x: 28, gap_y: 90, sweeps: 6, char_px: 7.5 };
export const graphMapDir = state => path.join(state, 'code', 'graphmap');
export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** a project path and the area table's rows (areaTable's) -> its area: the first row whose glob holds it, else its folder cut to
 *  MAP_GRAPH.area_depth segments ('(root)' for a file in the project root). Pure: the callers read the table once and pass it */
export function areaOf(file, table) {
  for (const r of table) if (r.re.test(file)) return r.area;
  const d = file.split('/').slice(0, -1);
  return d.length ? d.slice(0, MAP_GRAPH.area_depth).join('/') : '(root)';
}

export const AREA_TABLE = 'code-areas.json';   // at the project folder's root, beside slop-waivers.json
// a glob, project-relative: `**` any run of segments, `*` within one segment, anything else literal
const globRe = g => g.split(/(\*\*\/?|\*)/).map(p => (p === '**' ? '.*' : p === '**/' ? '(?:.*/)?' : p === '*' ? '[^/]*' : p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))).join('');
/** the table's text (null: no such file at the commit) and where it was read -> { ok: true, rows: [{ area, files, re }] } | { ok: false, why }.
 *  A row: { area: '<folder>:<name>', files: [glob] }, every glob under that folder (an area id never reads as a real folder, and a folder
 *  area keeps its id); ids unique; { v: 1, areas: [] } keeps the folder areas */
export function areaTable(text, at = '') {
  if (text === null) return { ok: false, why: `no ${AREA_TABLE}${at ? ` at ${at}` : ''}` };
  let t; try { t = JSON.parse(text); } catch (e) { return { ok: false, why: `${AREA_TABLE} is not JSON (${e.message})` }; }
  if (t?.v !== 1 || !Array.isArray(t.areas)) return { ok: false, why: `${AREA_TABLE} is not { v: 1, areas: [...] }` };
  const rows = [], seen = new Set();
  for (const [i, r] of t.areas.entries()) {
    const m = /^([^:*]+):([\w-]+)$/.exec(r?.area ?? ''), bad = why => ({ ok: false, why: `${AREA_TABLE} row ${i + 1}${r?.area ? ` (${r.area})` : ''}: ${why}` });
    if (!m) return bad('the area is not <folder>:<name>');
    if (seen.has(r.area)) return bad('a second row of this area');
    if (!Array.isArray(r.files) || !r.files.length || !r.files.every(g => typeof g === 'string' && g.startsWith(`${m[1]}/`))) return bad(`files is not a list of globs under ${m[1]}/`);
    seen.add(r.area); rows.push({ area: r.area, files: r.files, re: new RegExp(`^(?:${r.files.map(globRe).join('|')})$`) });
  }
  return { ok: true, rows };
}
const tableArgs = g => ['-C', g.root, 'cat-file', 'blob', `${g.stamp.commit}:${g.prefix || ''}${AREA_TABLE}`];
const tableAt = g => `${String(g.stamp.commit).slice(0, 12)}`;
/** the area table of graph g, read from the blob at its commit (a table edited but not committed does not move the map) -> areaTable's answer */
export function areaTableAt(g) {
  const r = spawnSync('git', tableArgs(g), { encoding: 'utf8', maxBuffer: 1 << 24, windowsHide: true });
  return areaTable(r.status === 0 ? r.stdout : null, tableAt(g));
}
/** the same without a sync process start (the drawer's request path) */
export const areaTableAtA = g => new Promise(res => execFile('git', tableArgs(g), { encoding: 'utf8', maxBuffer: 1 << 24, windowsHide: true }, (e, out) => res(areaTable(e ? null : out, tableAt(g)))));

/** g (graphAt's Graph), table (areaTable's rows) -> the drawing's model: { commit, indexed_at, files, areas: [{ id, files, x, y, w, h, cols }], bands: [{ from, to, n, w, d }],
 *  dependents: [[file index]] (the direct importers of each file), rows: [[area id]] (the layers, top to bottom, in drawn order), W, H } */
export function layoutMap(g, table) {
  const P = MAP_GRAPH, pre = g.prefix || '', kinds = new Set(FAN_KINDS);
  const files = [...g.files].filter(([f, r]) => f.startsWith(pre) && LANGS.includes(r.lang) && !r.excluded).map(([f]) => f.slice(pre.length)).sort(cmp);
  const ix = new Map(files.map((f, i) => [f, i])), seen = new Set(), dependents = files.map(() => []), bandN = new Map();
  for (const e of g.edges) {
    if (!kinds.has(e.kind) || !e.from.startsWith(pre) || !e.to.startsWith(pre)) continue;
    const a = ix.get(e.from.slice(pre.length)), b = ix.get(e.to.slice(pre.length)), k = `${a} ${b}`;
    if (a === undefined || b === undefined || a === b || seen.has(k)) continue;
    seen.add(k); dependents[b].push(a);
    const A = areaOf(files[a], table), B = areaOf(files[b], table);
    if (A !== B) bandN.set(`${A}\n${B}`, (bandN.get(`${A}\n${B}`) ?? 0) + 1);
  }
  for (const d of dependents) d.sort((x, y) => x - y);
  const byArea = new Map();
  files.forEach((f, i) => { const a = areaOf(f, table); if (!byArea.has(a)) byArea.set(a, []); byArea.get(a).push(i); });
  const ids = [...byArea.keys()].sort(cmp), out = new Map(ids.map(a => [a, []]));
  const pairs = [...bandN].map(([k, n]) => { const [from, to] = k.split('\n'); return { from, to, n }; }).sort((x, y) => cmp(x.from, y.from) || cmp(x.to, y.to));
  for (const b of pairs) out.get(b.from).push(b.to);
  // cycle break: a DFS in id order; an edge to an area still on the stack is a back edge and does not order the layers
  const state = new Map(), fwd = new Map(ids.map(a => [a, []]));
  const dfs = a => { state.set(a, 1); for (const b of out.get(a)) { if (state.get(b) === 1) continue; fwd.get(a).push(b); if (!state.has(b)) dfs(b); } state.set(a, 2); };
  for (const a of ids) if (!state.has(a)) dfs(a);
  const layer = new Map(), lay = a => { if (!layer.has(a)) layer.set(a, fwd.get(a).reduce((m, b) => Math.max(m, lay(b) + 1), 0)); return layer.get(a); };
  ids.forEach(lay);
  const top = Math.max(0, ...layer.values()), rows = Array.from({ length: top + 1 }, (_, i) => ids.filter(a => layer.get(a) === top - i));
  const nb = new Map(ids.map(a => [a, new Set()]));
  for (const b of pairs) { nb.get(b.from).add(b.to); nb.get(b.to).add(b.from); }
  const pos = new Map();
  const place = () => rows.forEach(r => r.forEach((a, i) => pos.set(a, (i + 0.5) / r.length)));
  place();
  for (let s = 0; s < P.sweeps; s++) {
    const order = s % 2 ? [...rows.keys()].reverse() : [...rows.keys()];
    for (const ri of order) {
      const bary = a => { const xs = [...nb.get(a)].filter(b => layer.get(b) !== layer.get(a)).map(b => pos.get(b)); return xs.length ? xs.reduce((m, x) => m + x, 0) / xs.length : pos.get(a); };
      const bc = new Map(rows[ri].map(a => [a, bary(a)]));
      rows[ri].sort((x, y) => bc.get(x) - bc.get(y) || cmp(x, y));
      rows[ri].forEach((a, i) => pos.set(a, (i + 0.5) / rows[ri].length));
    }
  }
  const box = new Map();
  for (const a of ids) {
    const n = byArea.get(a).length, cols = Math.max(1, Math.min(P.cols_max, Math.ceil(Math.sqrt(n * 1.6)))), nr = Math.ceil(n / cols);
    box.set(a, { id: a, files: byArea.get(a), cols, w: Math.max(cols * P.cell + 2 * P.pad, `${a} ${n}`.length * P.char_px + 2 * P.pad), h: P.head + nr * P.cell + P.pad, x: 0, y: 0 });
  }
  const rowW = rows.map(r => r.reduce((m, a) => m + box.get(a).w, 0) + P.gap_x * Math.max(0, r.length - 1)), W = Math.max(1, ...rowW) + 2 * P.gap_x;
  let y = P.gap_x;
  rows.forEach((r, i) => {
    let x = (W - rowW[i]) / 2;
    for (const a of r) { const b = box.get(a); b.x = r1(x); b.y = y; x += b.w + P.gap_x; }
    y += Math.max(0, ...r.map(a => box.get(a).h)) + P.gap_y;
  });
  const H = y - P.gap_y + P.gap_x, maxN = Math.max(1, ...pairs.map(b => b.n));
  // band ends spread along a box's edge, ordered by the other end's x so bands cross less
  const ends = new Map(), endKey = (a, side) => `${a}\n${side}`, cx = a => box.get(a).x + box.get(a).w / 2;
  const sideOf = b => { const d = box.get(b.to).y - box.get(b.from).y; return d > 0 ? ['bottom', 'top'] : d < 0 ? ['top', 'bottom'] : ['top', 'top']; };   // same row: an arc over the top
  for (const b of pairs) { const [s, t] = sideOf(b); for (const [a, side, other] of [[b.from, s, b.to], [b.to, t, b.from]]) { const k = endKey(a, side); if (!ends.has(k)) ends.set(k, []); ends.get(k).push({ b, other }); } }
  for (const l of ends.values()) l.sort((p, q) => cx(p.other) - cx(q.other) || cmp(p.other, q.other));
  const at = (a, side, b) => { const l = ends.get(endKey(a, side)), k = l.findIndex(e => e.b === b), B = box.get(a); return [r1(B.x + B.w * (k + 1) / (l.length + 1)), side === 'bottom' ? B.y + B.h : B.y]; };
  const bands = pairs.map(b => {
    const [s, t] = sideOf(b), [x1, y1] = at(b.from, s, b), [x2, y2] = at(b.to, t, b);
    const c = s === t ? -P.gap_y / 2 : (y2 - y1) / 2, c2 = s === t ? c : -c;   // the control points: away from each box, along the flow
    const d = `M${x1} ${y1}C${x1} ${r1(y1 + c)} ${x2} ${r1(y2 + c2)} ${x2} ${y2}`;
    return { ...b, w: r1(P.band_min_px + (P.band_max_px - P.band_min_px) * b.n / maxN), d };
  });
  return { commit: g.stamp.commit, indexed_at: g.stamp.indexed_at, files, areas: ids.map(a => box.get(a)), bands, dependents, rows, W: r1(W), H: r1(H) };
}

/** store the drawn map. o: { state, graph (graphAt's answer), table (its area table's rows), data (mapData's answer for it), use ({ as_of, runs, since } | null) } ->
 *  { drawn, sha?, why?, file?, use? }. A graph that cannot be had is stored as n/a with its reason (the page served nothing until the
 *  next draw), never a guess. */
export function drawGraphMap({ state, graph: g, table, data, use = null }) {
  const dir = graphMapDir(state), file = path.join(dir, 'index.html');
  fs.mkdirSync(dir, { recursive: true });
  if (!g.ok) { fs.rmSync(file, { force: true }); atomicWrite(path.join(dir, 'map.json'), JSON.stringify({ at: new Date().toISOString(), sha: null, na: g.why })); return { drawn: false, why: g.why }; }
  const m = layoutMap(g, table), { html, csp } = renderMap(data), short = m.commit.slice(0, 12);
  atomicWrite(file, html);
  atomicWrite(path.join(dir, 'map.json'), JSON.stringify({ at: new Date().toISOString(), sha: short, commit: m.commit, indexed_at: m.indexed_at, files: m.files.length, areas: m.areas.length, bands: m.bands.length,
    edges: m.dependents.reduce((n, d) => n + d.length, 0), bytes: Buffer.byteLength(html), etag: `"${sha(html).slice(0, 16)}"`, csp, use, na: null }));
  return { drawn: true, sha: short, file, use };
}

/** the browser code: every file the module scripts of these .html files (project paths) reach, forward, as a Set of project paths. A
 *  module script is `<script type="module" src>` or the imports of an inline one; '/x' is read from the page's own folder (the folder the
 *  dashboard serves it from), './x' and '../x' from it too; a bare package, or a page that cannot be read, gives nothing. */
export function browserOf(g, html) {
  const pre = g.prefix || '', starts = new Set();
  for (const h of html) {
    let text;
    try { text = fs.readFileSync(path.join(g.root, pre + h), 'utf8'); } catch { continue; }   // gone since the index: no start from it
    const specs = [];
    for (const [, attrs, body] of text.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/gi)) {
      if (!/\btype\s*=\s*["']?module\b/i.test(attrs)) continue;
      const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (src) specs.push(src[1]);
      for (const [, , sp] of body.matchAll(/\b(?:from|import)\s*\(?\s*(["'])([^"']+)\1/g)) specs.push(sp);
    }
    for (const sp of specs) {
      if (!/^\.{0,2}\//.test(sp)) continue;
      const f = path.posix.normalize(path.posix.join(path.posix.dirname(h), sp.startsWith('/') ? '.' + sp : sp));
      if (g.files.has(pre + f)) starts.add(pre + f);
    }
  }
  if (!starts.size) return new Set();
  const r = reach(g, [...starts], { reverse: false, kinds: FAN_KINDS });
  return new Set([...starts, ...(r.rows || []).map(x => x.file)].filter(f => f.startsWith(pre)).map(f => f.slice(pre.length)));
}

// ---- the map's own CSP ----
/** the map's meta policy -> the /code-map/ header: that policy, no network (connect-src 'none'), no forms or base, framed only by the
 *  dashboard, sandboxed with scripts only (an opaque origin: no dashboard cookie, token or API) */
export function mapCsp(meta) {
  const d = new Map(String(meta).split(';').map(s => s.trim()).filter(Boolean).map(s => { const i = s.search(/\s/); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1).trim()]; }));
  if (!d.has('default-src')) d.set('default-src', "'none'");
  for (const [k, v] of [['connect-src', "'none'"], ['form-action', "'none'"], ['base-uri', "'none'"], ['frame-ancestors', "'self'"], ['sandbox', 'allow-scripts']]) { d.delete(k); d.set(k, v); }
  return [...d].map(([k, v]) => (v ? `${k} ${v}` : k)).join('; ');
}

/** the Map view's line: { at, sha, commit, files, areas, bands, edges, use, na } | null (never drawn) */
export function graphMapAt(state) {
  const m = readJsonS(path.join(graphMapDir(state), 'map.json'));
  return m ? { at: m.at, sha: m.sha, commit: m.commit ?? null, files: m.files ?? null, areas: m.areas ?? null, bands: m.bands ?? null, edges: m.edges ?? null, use: m.use ?? null, na: m.na ?? null } : null;
}
/** GET /code-map/ (Code > Map): the drawn page under mapCsp, revalidated by ETag -> { status, headers, body } */
export function graphMapPage(state, ifNoneMatch) {
  const m = readJsonS(path.join(graphMapDir(state), 'map.json')), file = path.join(graphMapDir(state), 'index.html');
  if (!m?.sha || !fs.existsSync(file)) return { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: m?.na ? `Graph map n/a: ${m.na}` : 'No graph map yet: `norn code history` draws it (the tick starts it when HEAD moves).' };
  const headers = { 'content-type': 'text/html; charset=utf-8', 'Content-Security-Policy': mapCsp(m.csp), 'Cache-Control': 'no-cache', ETag: m.etag };
  if (ifNoneMatch && ifNoneMatch === m.etag) return { status: 304, headers, body: '' };
  return { status: 200, headers, body: fs.readFileSync(file) };
}
