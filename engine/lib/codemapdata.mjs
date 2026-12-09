// RM-a-92 code-use S3 (PLAN-code-use 5.3, SPEC 6.2 / 6.3): the data the Code > Map page embeds (`<script type="application/json" id="mapdata">`):
// every drawn file with its lines, tokens, area, direct importers and step of use, the use numbers of the last fold, and the areas' layers and
// bands twice (tests hidden, the default, and tests shown), so the drawing stages only draw. mapData is pure: the same input gives the same
// JSON text; it reads nothing. drawMap reads its inputs (the graph, the index, useAt's answer, the test files and the browser files) and
// hands the answer to codemapgraph.mjs drawGraphMap (it lives here, not there, so the two modules import one way only). The layering is
// layoutMap's own. A step: -2 a test file (left out on purpose); a file a source reported: its FileUse.step; a JavaScript / TypeScript file
// no run named while the store has the source `node`: 0 (never ran); everything else: -1 (not measured). Browser code (RM-a-95 S3): with
// the source `browser` in the window (the page's own counts) a browser file takes the browser's step, or 0 when the page never called it
// (JavaScript / TypeScript only), and carries flag 4 and, 8th in its use, the counts of the other source that ran it ([called_in,
// loaded_in, source]) for the drawer's second line. With no `browser` source, browser code the server never ran is -1, browser code the
// server ran keeps the server's step and flag 2 ("also runs in the browser, not counted there"). A data-only file is stepped by its
// loads (useAt did that) and carries flag 1. A store row for a path the graph does not have is not drawn.
import path from 'node:path';
import { USE_STORE, useAt, homesText } from './codeusestore.mjs';
import { areaOf, areaTableAt, layoutMap, cmp, drawGraphMap, browserOf } from './codemapgraph.mjs';
import { graphAt } from './codegraph.mjs';
import { readJsonS } from './fsnap.mjs';
import { classOf } from './slop/classes.mjs';

export const MAP_DATA = { v: 2, fns: 5, cmds: 3 };
const JS_LANGS = new Set(['javascript', 'typescript']);   // what the sources `node` and `browser` count

/** a layout's layers and bands, each area as its index (ix: area id -> index) -> View */
const viewOf = (m, ix) => ({ rows: m.rows.map(r => r.map(a => ix.get(a))), bands: m.bands.map(b => ({ from: ix.get(b.from), to: ix.get(b.to), n: b.n })) });

/** o: { graph (graphAt's Graph), table (its area table's rows), index (the code index | null), use (useAt's answer | null), tests (Set of
 *  project paths), browser (Set of project paths), now (ms: drawn_at) } -> MapData (PLAN-code-use 5.3) */
export function mapData({ graph: g, table, index, use, tests, browser, now = null }) {
  const pre = g.prefix || '', shown = layoutMap(g, table), files = shown.files, rows = new Map((index?.files || []).map(r => [r.file, r]));
  const u = use?.ok ? use : null, homes = u?.homes ?? {}, sources = u ? Object.keys(u.sources).sort(cmp).map(name => ({ name, runs: u.sources[name].runs })) : [];
  const srcIx = new Map(sources.map((s, i) => [s.name, i])), hasNode = !!u?.sources.node, hasBrowser = !!u?.sources.browser;
  const ids = shown.areas.map(a => a.id), aix = new Map(ids.map((a, i) => [a, i]));
  const step = [], useOf = [], fns = [], never = [], cmds = [];
  const lay = (s, x, flags = 0, also) => {   // a file's step and, from its entry x (null: none), its use, functions and commands
    step.push(s);
    useOf.push(x ? [x.called_in, x.loaded_in, x.calls, x.last, x.seen, srcIx.get(x.source), (x.data_only ? 1 : 0) | flags, ...(also === undefined ? [] : [also])] : null);
    fns.push(x?.fns ? x.fns.slice(0, MAP_DATA.fns).map(([name, , calls]) => [name, calls]) : null);
    never.push(x?.fns && x.fns_total !== null ? [x.fns_never, x.fns_total] : null);
    cmds.push(x?.cmds ? x.cmds.slice(0, MAP_DATA.cmds) : null);
  };
  for (const f of files) {
    const x = tests.has(f) ? null : u?.files.get(pre + f) ?? null, inBrowser = browser.has(f), js = JS_LANGS.has(g.files.get(pre + f)?.lang);
    if (tests.has(f)) { lay(-2, null); continue; }
    if (inBrowser && hasBrowser) {
      // the page's own counts step it; a row of another source (the pick, or each's other first) rides along for the drawer
      const b = x?.source === 'browser' ? x : x?.each?.browser ?? null, s = x?.source !== 'browser' ? x : Object.values(x.each ?? {}).find(e => e.source !== 'browser') ?? null;
      const also = s ? [s.called_in, s.loaded_in, srcIx.get(s.source)] : null;
      if (b) lay(b.step, b, 4, also);
      else if (js) lay(0, { called_in: 0, loaded_in: null, calls: 0, last: null, seen: null, source: 'browser', data_only: false, fns: null, cmds: null }, 4, also);
      else lay(-1, null);
      continue;
    }
    const live = x && (!inBrowser || x.step > 0);   // browser code the server never ran is not measured: its numbers are not shown
    if (live) lay(x.step, x, inBrowser ? 2 : 0);
    else lay(!inBrowser && hasNode && js ? 0 : -1, null);
  }
  const lines = files.map(f => rows.get(f)?.lines ?? 0), tokens = files.map(f => rows.get(f)?.tokens ?? null);
  const areas = shown.areas.map(a => ({ id: a.id, tests: a.files.every(i => tests.has(files[i])), files: [...a.files].sort((p, q) => p - q), lines: a.files.reduce((n, i) => n + lines[i], 0) }));
  const area = files.map(f => aix.get(areaOf(f, table)));
  const noTests = { ...g, files: new Map([...g.files].filter(([f]) => !(f.startsWith(pre) && tests.has(f.slice(pre.length))))) };
  return { v: MAP_DATA.v, commit: g.stamp.commit, drawn_at: now === null ? null : new Date(now).toISOString(),
    files, lines, tokens, area, areas, dep: shown.dependents, step, use: useOf, fns, never, cmds, sources,
    // RM-a-93 S3: the computers the counts are of (useAt's homes: each other home joined and its copy's last day) and those words once,
    // here: the legend, the drawer and the Code page's line say them, and the frame script cannot import the store
    window: { days: USE_STORE.window_days, since: u?.since ?? null, as_of: u?.as_of ?? null, homes, where: homesText(homes) },
    views: { hidden: viewOf(layoutMap(noTests, table), aix), shown: viewOf(shown, aix) } };
}

/** the test files (project paths): the Code page's rule - an index row all of whose tokens are test tokens (codeindex.mjs: classOf, and a
 *  Rust file a `#[cfg(test)] mod x;` names); a file the index has no tokens for: classOf alone */
export function testsOf(files, index) {
  const rows = new Map((index?.files || []).map(r => [r.file, r]));
  return new Set(files.filter(f => { const r = rows.get(f); return r?.tokens ? r.test_tokens === r.tokens : classOf(f) === 'tests'; }));
}

/** read the inputs, join them and store the page. o: { state, repo, graph (read here when not given), table (its area table, areaTable's
 *  answer: read at the graph's commit when not given; not ok: the map is stored n/a with its why), index (<state>/code/index.json when
 *  not given: `norn code history` passes the one it is about to write), now } -> drawGraphMap's answer */
export function drawMap({ state, repo, graph, table, index, now = Date.now() }) {
  const g = graph ?? graphAt({ state, repo });
  if (!g.ok) return drawGraphMap({ state, graph: g });
  const t = table ?? areaTableAt(g);   // read once per draw: every layout and area of this page is drawn from it
  if (!t.ok) return drawGraphMap({ state, graph: { ok: false, why: `the area table: ${t.why}` } });
  const ix = index ?? readJsonS(path.join(state, 'code', 'index.json')), u = useAt({ state, now }), files = layoutMap(g, t.rows).files;
  const tests = testsOf(files, ix), browser = browserOf(g, (ix?.files || []).filter(r => r.lang === 'html').map(r => r.file));
  const use = u.ok ? { as_of: u.as_of, runs: Object.values(u.sources).reduce((n, S) => n + S.runs, 0), since: u.since, where: homesText(u.homes) } : null;
  return drawGraphMap({ state, graph: g, table: t.rows, data: mapData({ graph: g, table: t.rows, index: ix, use: u, tests, browser, now }), use });
}
