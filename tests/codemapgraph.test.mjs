// RM-a-66 (Code > Map from the code graph, no model): lib/codemapgraph.mjs over a SYNTHETIC Graph (the reader's shape, docs/code-graph.md) -
// the area rule (RM-a-94: the committed table's first row holding a file, else its folder; a broken or missing table is an error the map names), the layered layout (importers above what they import), bands as wide as the import edges between two
// areas, the click's dependents (direct + transitive) shipped as data, the drawn file under <state>/code/graphmap with its CSP hashes, an
// n/a graph stored as n/a (never a guess), and GET /code-map/ (Code > Map) served under mapCsp with an ETag;
// `norn code map` and codeAt's map part; RM-a-92 S3: the page embeds codemapdata.mjs's MapData (v 2), browser code is what the tracked .html files'
// module scripts reach; S4: the page itself (style, legend, the frame's script, its CSP) is codemappage.mjs's (tests/codemappage.test.mjs). Sandbox only (mkTmp).
// pick-lists S1: one row checks that every engine/lib and engine/dash code file is in exactly one code-areas.json row; a file added there
// turned main red twice (PRs #748, #756) because no pick saw this file
// lists: engine/lib/**, engine/dash/**
// reads: code-areas.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { execFileSync } from 'node:child_process';
import { areaOf, areaTable, areaTableAt, layoutMap, graphMapAt, graphMapPage, mapCsp, browserOf, MAP_GRAPH } from '../engine/lib/codemapgraph.mjs';
import { drawMap } from '../engine/lib/codemapdata.mjs';
import { classOf } from '../engine/lib/slop/classes.mjs';
import { codeCmd, codeAt } from '../engine/lib/codecli.mjs';

test.after(cleanTmp);
const C = 'c0ffee'.padEnd(40, '0');
const FILES = ['README.js', 'app/cli/main.mjs', 'app/cli/args.mjs', 'app/lib/core.mjs', 'app/lib/util.mjs', 'app/lib/deep/x.mjs', 'tests/core.test.mjs', 'vendor/v.js', 'Cargo.toml'];
const e = (from, to, kind = 'import') => ({ from, to, line: 1, col: 1, kind, how: 'exact', spec: to, trust: 'unmeasured' });
const graph = (o = {}) => ({ ok: true, stamp: { commit: C, tree: 'f'.repeat(40), indexed_at: '2026-11-24T10:00:00Z', age_s: 5, asked: 'HEAD', exact: true, worktree: false }, root: '/r', prefix: '',
  files: new Map(FILES.map(f => [f, { lang: f.endsWith('.toml') ? null : 'javascript', excluded: f.startsWith('vendor/') ? 'vendored' : null }])),
  edges: [e('app/cli/main.mjs', 'app/cli/args.mjs'), e('app/cli/main.mjs', 'app/lib/core.mjs'), e('app/cli/args.mjs', 'app/lib/util.mjs'), e('app/cli/main.mjs', 'app/lib/util.mjs', 'dynamic'),
    e('app/lib/core.mjs', 'app/lib/util.mjs'), e('app/lib/deep/x.mjs', 'app/lib/util.mjs'), e('tests/core.test.mjs', 'app/lib/core.mjs'), e('app/lib/core.mjs', 'vendor/v.js'),
    e('app/lib/core.mjs', 'app/lib/core.mjs'), e('app/lib/util.mjs', 'app/lib/core.mjs', 'package-init')], unresolved: [], indexed: null, ...o });

const NONE = { ok: true, rows: [] };   // an empty table: the folder areas
const T = rows => { const t = areaTable(JSON.stringify({ v: 1, areas: rows })); assert.ok(t.ok, t.why); return t.rows; };
const SPLIT = T([{ area: 'app/lib:core', files: ['app/lib/core.mjs', 'app/lib/deep/**'] }, { area: 'app/lib:util', files: ['app/lib/u*'] }, { area: 'app/lib:all', files: ['app/lib/**'] }]);

test('areaOf, no row holds the file: its folder cut to MAP_GRAPH.area_depth segments; a file at the project root is the "(root)" area; an empty table: the folders', () => {
  assert.equal(MAP_GRAPH.area_depth, 2);
  assert.equal(areaOf('app/lib/deep/x.mjs', []), 'app/lib'); assert.equal(areaOf('app/cli/main.mjs', []), 'app/cli'); assert.equal(areaOf('tests/core.test.mjs', []), 'tests'); assert.equal(areaOf('README.js', []), '(root)');
  assert.equal(areaOf('app/cli/main.mjs', SPLIT), 'app/cli', 'a file no row holds keeps its two-segment folder'); assert.equal(areaOf('README.js', SPLIT), '(root)');
});

test('areaOf, a table row\'s glob holds the file: that row\'s area; two rows holding one file: the first wins; * stays in a segment, ** crosses', () => {
  assert.equal(areaOf('app/lib/core.mjs', SPLIT), 'app/lib:core'); assert.equal(areaOf('app/lib/deep/x.mjs', SPLIT), 'app/lib:core', '** crosses segments');
  assert.equal(areaOf('app/lib/util.mjs', SPLIT), 'app/lib:util', 'the first row holding it, not the later app/lib/**');
  assert.equal(areaOf('app/lib/other.mjs', SPLIT), 'app/lib:all');
  const star = T([{ area: 'app/lib:u', files: ['app/lib/u*'] }]);
  assert.equal(areaOf('app/lib/u/x.mjs', star), 'app/lib', '* does not cross a /'); assert.equal(areaOf('app/lib/uXmjs', T([{ area: 'app/lib:d', files: ['app/lib/u.mjs'] }])), 'app/lib', 'a . is literal');
});

test('areaTable: a broken table is an error naming why, never the folder rule; areaTableAt reads the blob at the graph\'s commit', () => {
  const why = (text, re) => { const t = areaTable(text); assert.equal(t.ok, false); assert.match(t.why, re); };
  why(null, /no code-areas\.json/); why('{ v: 1', /not JSON/); why('{"v":2,"areas":[]}', /not \{ v: 1, areas/);
  why(JSON.stringify({ v: 1, areas: [{ area: 'app/lib', files: ['app/lib/x.mjs'] }] }), /row 1 \(app\/lib\): the area is not <folder>:<name>/);
  why(JSON.stringify({ v: 1, areas: [{ area: 'app/lib:x', files: ['app/cli/x.mjs'] }] }), /files is not a list of globs under app\/lib\//);
  why(JSON.stringify({ v: 1, areas: [{ area: 'app/lib:x', files: [] }] }), /files is not a list/);
  why(JSON.stringify({ v: 1, areas: [{ area: 'app/lib:x', files: ['app/lib/a.mjs'] }, { area: 'app/lib:x', files: ['app/lib/b.mjs'] }] }), /row 2 \(app\/lib:x\): a second row/);
  assert.deepEqual(areaTable('{"v":1,"areas":[]}'), { ok: true, rows: [] });
  // a real repo: a commit with no table is an error; a table edited but not committed does not move the areas of the commit
  const root = mkTmp('cmg-git-'), git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', windowsHide: true }).trim();
  const commit = () => { git('add', '-A'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x'); return git('rev-parse', 'HEAD'); };
  git('init', '-q'); fs.writeFileSync(path.join(root, 'a.mjs'), '');
  const none = commit(), at = c => areaTableAt({ root, prefix: '', stamp: { commit: c } });
  assert.deepEqual(at(none), { ok: false, why: `no code-areas.json at ${none.slice(0, 12)}` });
  fs.writeFileSync(path.join(root, 'code-areas.json'), JSON.stringify({ v: 1, areas: [{ area: 'app/lib:a', files: ['app/lib/a*'] }] }));
  const one = commit();
  fs.writeFileSync(path.join(root, 'code-areas.json'), JSON.stringify({ v: 1, areas: [{ area: 'app/lib:b', files: ['app/lib/b*'] }] }));
  assert.deepEqual(at(one).rows.map(r => r.area), ['app/lib:a'], 'the committed table, not the worktree\'s');
  fs.mkdirSync(path.join(root, 'sub')); fs.renameSync(path.join(root, 'code-areas.json'), path.join(root, 'sub', 'code-areas.json'));
  const sub = commit();
  assert.deepEqual(areaTableAt({ root, prefix: 'sub/', stamp: { commit: sub } }).rows.map(r => r.area), ['app/lib:b'], 'a monorepo project: its own folder\'s table');
});

test('the committed code-areas.json: every code file of engine/lib and engine/dash in exactly one row, no row empty or over 40 files', () => {
  const repo = path.resolve(import.meta.dirname, '..'), t = areaTable(fs.readFileSync(path.join(repo, 'code-areas.json'), 'utf8'));
  assert.ok(t.ok, t.why);
  // the files the map draws there: graph languages, not vendored or generated (the graph excludes those)
  const files = execFileSync('git', ['-C', repo, 'ls-files', '-z', 'engine/lib', 'engine/dash'], { encoding: 'utf8', windowsHide: true }).split('\0').filter(f => /\.(mjs|js|ts|py|rs)$/.test(f) && !['vendored', 'generated'].includes(classOf(f)));
  assert.ok(files.length > 300, `${files.length} files`);
  const holds = f => t.rows.filter(r => r.re.test(f)).map(r => r.area);
  assert.deepEqual(files.filter(f => holds(f).length !== 1).map(f => `${f}: ${holds(f).join(', ') || 'no row (place it in a row of code-areas.json)'}`), []);
  for (const r of t.rows) { const n = files.filter(f => areaOf(f, t.rows) === r.area).length; assert.ok(n > 0 && n <= 40, `${r.area}: ${n} files`); }
});

test('layoutMap: graph-language, non-excluded files of the project in areas; bands = distinct import edges between two areas; importers above', () => {
  const m = layoutMap(graph(), []);
  assert.equal(m.commit, C);
  assert.deepEqual(m.areas.map(a => [a.id, a.files.map(i => m.files[i])]).sort(), [['(root)', ['README.js']], ['app/cli', ['app/cli/args.mjs', 'app/cli/main.mjs']], ['app/lib', ['app/lib/core.mjs', 'app/lib/deep/x.mjs', 'app/lib/util.mjs']], ['tests', ['tests/core.test.mjs']]]);
  assert.ok(!m.files.includes('vendor/v.js') && !m.files.includes('Cargo.toml'), 'excluded files and manifests are not drawn');
  const band = (a, b) => m.bands.find(x => x.from === a && x.to === b)?.n ?? 0;
  assert.equal(band('app/cli', 'app/lib'), 3, 'main->core, args->util, main->util (dynamic counts: FAN_KINDS)');
  assert.equal(band('tests', 'app/lib'), 1); assert.equal(m.bands.length, 2, 'no band inside one area, none to an excluded file');
  const w = Object.fromEntries(m.bands.map(b => [b.from, b.w]));
  assert.ok(w['app/cli'] > w.tests && w.tests >= MAP_GRAPH.band_min_px && w['app/cli'] <= MAP_GRAPH.band_max_px, 'band width grows with its edges');
  const at = id => m.areas.find(a => a.id === id);
  assert.ok(at('app/cli').y < at('app/lib').y && at('tests').y < at('app/lib').y, 'an importer sits above the area it imports');
  for (const a of m.areas) for (const b of m.areas) if (a !== b && a.y === b.y) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x, 'boxes of one layer do not overlap');
  const dep = f => m.dependents[m.files.indexOf(f)].map(i => m.files[i]).sort();
  assert.deepEqual(dep('app/lib/util.mjs'), ['app/cli/args.mjs', 'app/cli/main.mjs', 'app/lib/core.mjs', 'app/lib/deep/x.mjs'], 'direct importers; no package-init edge, no self-edge');
  assert.deepEqual(dep('README.js'), []);
  assert.deepEqual(m.rows.map(r => [...r].sort()), [['app/cli', 'tests'], ['(root)', 'app/lib']], 'rows: the layers, top to bottom (importers above)');
  assert.deepEqual(layoutMap(graph(), []), m, 'deterministic');
});

test('layoutMap: a monorepo project draws only its own folder (Graph.prefix), paths shown project-relative', () => {
  const m = layoutMap(graph({ prefix: 'app/' }), []);
  assert.deepEqual([...m.files].sort(), ['cli/args.mjs', 'cli/main.mjs', 'lib/core.mjs', 'lib/deep/x.mjs', 'lib/util.mjs']);
  assert.deepEqual(m.bands.map(b => [b.from, b.to, b.n]), [['cli', 'lib', 3], ['lib/deep', 'lib', 1]], 'the area depth counts from the project folder');
});

test('layoutMap with a table: two areas inside one folder get their own boxes and a band as wide as their distinct file edges', () => {
  const m = layoutMap(graph(), SPLIT), ids = m.areas.map(a => a.id).sort();
  assert.deepEqual(ids, ['(root)', 'app/cli', 'app/lib:core', 'app/lib:util', 'tests']);
  assert.ok(!ids.includes('app/lib'), 'the folder area is gone: every file of it is in a row');
  const band = (a, b) => m.bands.find(x => x.from === a && x.to === b)?.n;
  assert.equal(band('app/lib:core', 'app/lib:util'), 2, 'core->util and deep/x->util: two distinct file edges (the package-init edge is not one)');
  assert.equal(band('app/cli', 'app/lib:util'), 2, 'args->util, main->util (import and dynamic count once)'); assert.equal(band('app/cli', 'app/lib:core'), 1);
  assert.ok(m.rows.findIndex(r => r.includes('app/lib:core')) < m.rows.findIndex(r => r.includes('app/lib:util')), 'an importer above what it imports, inside one folder too');
});

test('drawMap: a broken area table is an error the map names ("the area table: <why>"), not the folder rule; drawMap reads the table at the graph\'s commit', () => {
  const state = path.join(mkTmp('cmg-'), 'state');
  const r = drawMap({ state, graph: graph(), table: areaTable('{ v: 1') });
  assert.equal(r.drawn, false); assert.match(r.why, /^the area table: code-areas\.json is not JSON/);
  assert.match(graphMapAt(state).na, /^the area table: /); assert.equal(graphMapPage(state).status, 404, 'no page drawn by the folder rule');
  const root = mkTmp('cmg-git-'), git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', windowsHide: true }).trim();
  git('init', '-q'); fs.writeFileSync(path.join(root, 'x.txt'), ''); git('add', '-A'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'x');
  const c = git('rev-parse', 'HEAD'), no = drawMap({ state, graph: graph({ root, stamp: { ...graph().stamp, commit: c } }) });
  assert.deepEqual([no.drawn, no.why], [false, `the area table: no code-areas.json at ${c.slice(0, 12)}`]);
});

test('drawMap -> drawGraphMap: stores index.html + map.json under <state>/code/graphmap; an n/a graph is stored as n/a; GET /code-map/ under mapCsp with an ETag', () => {
  const state = path.join(mkTmp('cmg-'), 'state');
  assert.equal(graphMapAt(state), null); assert.equal(graphMapPage(state).status, 404);
  const r = drawMap({ state, graph: graph(), table: NONE });
  assert.equal(r.drawn, true); assert.equal(r.sha, C.slice(0, 12));
  assert.ok(fs.existsSync(path.join(state, 'code', 'graphmap', 'index.html')));
  const at = graphMapAt(state);
  assert.deepEqual([at.sha, at.commit, at.files, at.areas, at.bands, at.na], [C.slice(0, 12), C, 7, 4, 2, null]);
  const p = graphMapPage(state), csp = p.headers['Content-Security-Policy'];
  assert.equal(p.status, 200); assert.equal(p.headers['content-type'], 'text/html; charset=utf-8');
  assert.match(csp, /default-src 'none'/); assert.match(csp, /script-src 'sha256-/); assert.match(csp, /connect-src 'none'/); assert.match(csp, /frame-ancestors 'self'/); assert.match(csp, /sandbox allow-scripts/);
  assert.match(csp, /form-action 'none'/); assert.match(csp, /base-uri 'none'/); assert.equal(p.headers['Cache-Control'], 'no-cache');
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(p.headers.ETag, /^"[0-9a-f]{16}"$/); assert.equal(graphMapPage(state, p.headers.ETag).status, 304);
  const n = drawMap({ state, graph: { ok: false, why: 'norn-code not built' } });
  assert.equal(n.drawn, false); assert.equal(graphMapAt(state).na, 'norn-code not built');
  assert.equal(graphMapPage(state).status, 404, 'n/a: no stale page served as current');
});

test('drawMap: the page embeds MapData v 2 (the index\'s test files -2, no store: no 0, as_of null); map.json and its line carry use: null', () => {
  const state = path.join(mkTmp('cmg-'), 'state');
  fs.mkdirSync(path.join(state, 'code'), { recursive: true });
  fs.writeFileSync(path.join(state, 'code', 'index.json'), JSON.stringify({ files: FILES.map(f => ({ file: f, lines: 4, tokens: 9, test_tokens: f.startsWith('tests/') ? 9 : 0, lang: 'javascript' })) }));
  const r = drawMap({ state, graph: graph(), table: NONE, now: Date.UTC(2026, 11, 1) });
  assert.equal(r.use, null);
  const html = fs.readFileSync(path.join(state, 'code', 'graphmap', 'index.html'), 'utf8'), d = JSON.parse(/id="mapdata">([^]*?)<\/script>/.exec(html)[1]);
  assert.equal(d.v, 2); assert.equal(d.drawn_at, '2026-12-01T00:00:00.000Z'); assert.equal(d.step[d.files.indexOf('tests/core.test.mjs')], -2);
  assert.ok(d.step.every((x, i) => x === (d.files[i] === 'tests/core.test.mjs' ? -2 : -1))); assert.equal(d.window.as_of, null);
  assert.deepEqual(d.lines, d.files.map(() => 4)); assert.ok(d.views.hidden && d.views.shown);
  assert.equal(graphMapAt(state).use, null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(state, 'code', 'graphmap', 'map.json'), 'utf8')).use, null);
});

test('browserOf: the files the module scripts of the tracked .html files reach (forward), from the html\'s own folder', () => {
  const root = mkTmp('cmg-'), w = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  w('web/index.html', `<script>var x = 1</script><script type="module" src="./boot.mjs"></script><script type="module">
import { a } from '/ui.mjs'
import DOMPurify from 'dompurify'
</script>`);
  w('web/plain.html', '<script src="./old.mjs"></script>');
  const files = ['web/boot.mjs', 'web/ui.mjs', 'web/lib/deep.mjs', 'web/old.mjs', 'srv/main.mjs'];
  const g = { ok: true, stamp: { commit: C }, root: root.replace(/\\/g, '/'), prefix: '', files: new Map(files.map(f => [f, { lang: 'javascript', excluded: null }])),
    edges: [e('web/ui.mjs', 'web/lib/deep.mjs'), e('srv/main.mjs', 'web/ui.mjs')], unresolved: [], indexed: null };
  assert.deepEqual([...browserOf(g, ['web/index.html', 'web/plain.html', 'web/gone.html'])].sort(), ['web/boot.mjs', 'web/lib/deep.mjs', 'web/ui.mjs'], 'a classic script, a bare package and an unreadable page give nothing');
  assert.deepEqual([...browserOf(g, [])], []);
});

test('mapCsp: the meta policy kept, network / forms / base shut, framed only by the dashboard, sandboxed with scripts only', () => {
  assert.equal(mapCsp(''), "default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts");
  const c = mapCsp("default-src 'self'; script-src 'sha256-AAAA'; connect-src 'self' https://x.example; frame-ancestors *");
  assert.match(c, /^default-src 'self'; script-src 'sha256-AAAA'; /); assert.match(c, /connect-src 'none'/); assert.doesNotMatch(c, /connect-src 'self'|x\.example|frame-ancestors \*/);
});

test('norn code map: no flags; it draws the import-graph map; codeAt map part = that map line', async () => {
  const state = path.join(mkTmp('cmg-'), 'state'), errs = [];
  assert.equal(await codeCmd(['map', '--refresh'], { out: () => {}, err: s => errs.push(s), where: () => ({ state }) }), 2, 'map takes no --refresh');
  assert.match(errs.join('\n'), /norn code map \[--project P/);
  assert.deepEqual(await codeAt({ name: 'kestrel', state }, new URL('http://x/api/code?part=map')), { map: null, areas: null, summary_switch: 'off' });
  drawMap({ state, graph: graph(), table: NONE });
  const { map } = await codeAt({ name: 'kestrel', state }, new URL('http://x/api/code?part=map'));
  assert.deepEqual([map.sha, map.files, map.areas, map.na, map.use], [C.slice(0, 12), 7, 4, null, null]);
});
