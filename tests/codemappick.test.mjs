// RM-a-92 code-use S6 (PLAN-code-use 5.4, SPEC 6.5 and 6.2): lib/codemap/pick.mjs over a BUILT MapData (a synthetic Graph through
// mapData): pickModel's depths (direct, through others, a cycle that ends), a file that both imports the picked one and is imported by
// it, the dependents per area, a band's own share, the totals; pickUse's words for each case (a share of the runs, never ran with its
// counted-since day and last run, data only, browser code, not measured with its reason, a test), never a bare zero.
// reads: engine/lib/codemap/pick.mjs, engine/lib/codemapdata.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickModel, pickUse, pickWhen } from '../engine/lib/codemap/pick.mjs';
import { mapData } from '../engine/lib/codemapdata.mjs';

const C = 'c0ffee'.padEnd(40, '0'), NOW = new Date(2026, 11, 1, 12, 0).getTime(), DAY = 86400e3;
// a/p.mjs is picked: a/q.mjs imports it and it imports a/q.mjs (a cycle), b/s.mjs imports it, b/r.mjs reaches it through q, c/t.mjs
// through r, the test imports it; it imports a/q.mjs and a/u.mjs. b/data.mjs is data only, b/web.mjs runs in the browser too, c/x.rs Rust.
const FILES = ['a/p.mjs', 'a/q.mjs', 'a/u.mjs', 'b/r.mjs', 'b/s.mjs', 'b/data.mjs', 'b/web.mjs', 'b/page.mjs', 'c/t.mjs', 'c/x.rs', 'tests/p.test.mjs'];
const TESTS = new Set(['tests/p.test.mjs']);
const e = (from, to) => ({ from, to, line: 1, col: 1, kind: 'import', how: 'exact', spec: to, trust: 'unmeasured' });
const graph = () => ({ ok: true, stamp: { commit: C, tree: 'f'.repeat(40), indexed_at: '2026-12-01T10:00:00Z', age_s: 5, asked: 'HEAD', exact: true, worktree: false }, root: '/r', prefix: '',
  files: new Map(FILES.map(f => [f, { lang: f.endsWith('.rs') ? 'rust' : 'javascript', excluded: null }])),
  edges: [e('a/q.mjs', 'a/p.mjs'), e('a/p.mjs', 'a/q.mjs'), e('a/p.mjs', 'a/u.mjs'), e('b/r.mjs', 'a/q.mjs'), e('b/s.mjs', 'a/p.mjs'), e('c/t.mjs', 'b/r.mjs'), e('tests/p.test.mjs', 'a/p.mjs')], unresolved: [], indexed: null });
const index = () => ({ files: FILES.map((f, i) => ({ file: f, lines: 10 * (i + 1), tokens: 90, test_tokens: TESTS.has(f) ? 90 : 0, lang: 'javascript' })) });
const fu = (o = {}) => ({ source: 'node', runs: 2140, called_in: 312, loaded_in: 2140, calls: 9000, step: 3, last: new Date(2026, 11, 1, 6, 2).getTime(), seen: NOW - 30 * DAY, cmds: [['help', 9]], fns: [['f1', 1, 30]], fns_total: 2, fns_never: 1, data_only: false, gone: false, ...o });
const use = (homes = {}) => ({ ok: true, v: 1, homes, since: '2026-11-20', as_of: '2026-12-01T11:50:00.000Z', sources: { node: { runs: 2140 } },
  files: new Map([['a/p.mjs', fu()], ['a/u.mjs', fu({ called_in: 0, calls: 0, step: 0, last: NOW - 19 * DAY, seen: new Date(2026, 10, 25, 12).getTime() })],
    ['b/data.mjs', fu({ called_in: 0, loaded_in: 107, calls: 0, step: 2, data_only: true, fns: [], fns_total: 0, fns_never: 0 })], ['b/web.mjs', fu({ called_in: 3, step: 1 })]]) });
const data = (o = {}) => mapData({ graph: graph(), index: index(), use: use(), tests: TESTS, browser: new Set(['b/web.mjs', 'b/page.mjs']), now: NOW, table: [], ...o });
const id = (D, f) => D.files.indexOf(f), area = (D, a) => D.areas.findIndex(x => x.id === a);

test('pickModel: the depths (direct, through others, a cycle ends), a file both importing and imported, per area, the bands\' own share, the totals', () => {
  const D = data(), p = id(D, 'a/p.mjs'), M = pickModel(D, p, D.views.shown);
  const at = f => M.depth.get(id(D, f));
  assert.deepEqual(['a/p.mjs', 'a/q.mjs', 'b/s.mjs', 'tests/p.test.mjs', 'b/r.mjs', 'c/t.mjs'].map(at), [0, 1, 1, 1, 2, 3]);
  assert.equal(M.depth.size, 6, 'the cycle p <-> q ends; a/u.mjs, b/data.mjs, c/x.rs do not depend on it');
  assert.deepEqual([...M.imports].map(i => D.files[i]).sort(), ['a/q.mjs', 'a/u.mjs'], 'what it imports');
  assert.ok(M.imports.has(id(D, 'a/q.mjs')) && M.depth.get(id(D, 'a/q.mjs')) === 1, 'a/q.mjs imports it and is imported by it');
  const per = Object.fromEntries([...M.perArea].map(([k, v]) => [D.areas[k].id, v]));
  assert.deepEqual(per, { a: { direct: 1, through: 0 }, b: { direct: 1, through: 1 }, c: { direct: 0, through: 1 }, tests: { direct: 1, through: 0 } });
  const tot = [...M.perArea.values()].reduce((s, v) => ({ direct: s.direct + v.direct, through: s.through + v.through }), { direct: 0, through: 0 });
  assert.equal(tot.direct, [...M.depth.values()].filter(d => d === 1).length, 'direct = the depth-1 files'); assert.equal(tot.direct + tot.through, M.depth.size - 1, 'in all = every dependent');
  assert.equal(tot.direct, D.dep[p].length);
  const A = area(D, 'a'), B = area(D, 'b'), T = area(D, 'tests');
  assert.deepEqual(Object.fromEntries(M.own), { [`${B} ${A}`]: 1, [`${T} ${A}`]: 1 }, 'b -> a: s imports p (r -> q is not its own); tests -> a: the test');
  assert.equal(D.views.shown.bands.find(b => b.from === B && b.to === A).n, 2, 'of the band\'s 2 imports');
  assert.equal(pickModel(D, p, D.views.hidden).own.has(`${T} ${A}`), false, 'tests hidden: no tests band');
  const u = pickModel(D, id(D, 'a/u.mjs'), D.views.shown);
  assert.deepEqual([...u.depth.keys()].map(i => D.files[i]).sort(), ['a/p.mjs', 'a/q.mjs', 'a/u.mjs', 'b/r.mjs', 'b/s.mjs', 'c/t.mjs', 'tests/p.test.mjs']);
  assert.equal(u.imports.size, 0); assert.equal(u.own.size, 0, 'no band ends at a/u.mjs (its importer is in its own area)');
});

test('pickUse: the share in words and numbers; never ran with the counted-since day and the last run; data only; browser; not measured; a test', () => {
  const D = data(), w = f => pickUse(D, id(D, f), NOW);
  assert.deepEqual(w('a/p.mjs'), { line: 'ran in 312 of 2,140 runs, 15 %, last ran today 6:02', notes: [] });
  assert.deepEqual(w('a/u.mjs'), { line: 'never ran in the last 7 days', notes: ['counted since 2026-11-25', 'last ran 19 days ago'] }, 'the file\'s seen is later than the store\'s first day');
  assert.deepEqual(w('c/t.mjs'), { line: 'never ran in the last 7 days', notes: ['counted since 2026-11-20'] }, 'no row: the store\'s first day, no last run');
  assert.deepEqual(w('b/data.mjs'), { line: 'data only: no function to call; loaded in 107 of 2,140 runs, 5 %', notes: [] });
  assert.equal(w('b/web.mjs').line, 'ran in 3 of 2,140 runs, under 1 %, last ran today 6:02');
  assert.deepEqual(w('b/web.mjs').notes, ['also runs in the browser, not counted there']);
  assert.deepEqual(w('b/page.mjs'), { line: 'not measured', notes: ['browser code: not counted there'] });
  assert.deepEqual(w('c/x.rs'), { line: 'not measured', notes: ['counted only by its part\'s coverage build: norn code use rust build <part>'] }, 'Rust with no source rust: the counter is a build away');
  assert.deepEqual(w('tests/p.test.mjs'), { line: 'a test: left out on purpose', notes: [] });
  const none = data({ use: null });
  assert.deepEqual(pickUse(none, id(none, 'a/p.mjs'), NOW), { line: 'not measured', notes: ['no counts yet'] });
  const two = data({ use: use({ b: { to: '2026-11-30' } }) }), w2 = f => pickUse(two, id(two, f), NOW), on2 = 'counted on 2 computers (here and home b to 2026-11-30)';
  assert.deepEqual(w2('a/p.mjs').notes, [on2], 'a copy joined: the drawer says both computers');
  assert.deepEqual(w2('a/u.mjs').notes, [on2, 'counted since 2026-11-25', 'last ran 19 days ago']);
  assert.deepEqual(w2('c/x.rs'), { line: 'not measured', notes: ['counted only by its part\'s coverage build: norn code use rust build <part>'] }, 'not measured: no computers named');
  assert.equal(pickWhen(NOW - DAY, NOW), `yesterday 12:00`); assert.equal(pickWhen(NOW - 3 * DAY, NOW), '3 days ago');
});

// RM-a-95 S5: Norn's Rust parts counted by their cov variants (the source rust, `norn code use rust export`)
test('a Rust file the source rust has steps by it on the map; without it in the export, or without the source, the reason says which', () => {
  const withRust = (files = []) => { const u = use(); u.sources.rust = { runs: 4 }; for (const [f, x] of files) u.files.set(f, x); return data({ use: u }); };
  const D = withRust([['c/x.rs', fu({ source: 'rust', runs: 4, called_in: 3, loaded_in: 3, calls: 70, step: 4, cmds: [] })]]), x = id(D, 'c/x.rs');
  assert.equal(D.step[x], 4, 'stepped by the source rust');
  assert.equal(D.sources[D.use[x][5]].name, 'rust');
  assert.deepEqual(pickUse(D, x, NOW), { line: 'ran in 3 of 4 runs, 75 %, last ran today 6:02', notes: [] }, 'out of the rust runs');
  const E = withRust();
  assert.deepEqual(pickUse(E, id(E, 'c/x.rs'), NOW), { line: 'not measured', notes: ['in no rust export yet: its part ran no counted process, or it has no function'] }, 'no longer "no counter for this language yet"');
  assert.equal(pickUse(data(), id(data(), 'c/x.rs'), NOW).notes[0], 'counted only by its part\'s coverage build: norn code use rust build <part>');
});

test('areaSvg with a pick: a neighbour with no dependent of the picked file says so in the muted words, not the accent', async () => {
  const { areaLayout, areaSvg } = await import('../engine/lib/codemap/frame.mjs');
  const D = data(), p = id(D, 'b/r.mjs'), pk = { i: p, name: 'r.mjs', ...pickModel(D, p, D.views.shown) }, svg = areaSvg(D, areaLayout(D, area(D, 'b'), false, 1440, pk), pk);
  assert.match(svg, /<text class="ext none"[^>]*>no file here depends on it<\/text>/, 'area a imports none of it: muted');
  assert.match(svg, /<text class="ext"[^>]*>1 file imports it<\/text>/, 'area c imports it: the accent');
});

// RM-a-95 S3: with the source browser (the page's own counts) a browser file's words are the browser's, the server's counts a second line
test('pickUse: a file both ran - the browser\'s share on the line, the server\'s counts as the second; one the page never named: loaded, not called', () => {
  const u = use(), b = fu({ source: 'browser', runs: 40, called_in: 30, loaded_in: 40, calls: 31, step: 4 });
  u.sources.browser = { runs: 40 }; u.files.set('b/web.mjs', { ...b, each: { browser: b, node: fu({ called_in: 3, step: 1 }) } });
  const D = data({ use: u }), w = f => pickUse(D, id(D, f), NOW);
  assert.equal(D.step[id(D, 'b/web.mjs')], 4, 'the browser\'s step on the square');
  assert.deepEqual(w('b/web.mjs'), { line: 'in the browser: ran in 30 of 40 runs, 75 %, last ran today 6:02', notes: ['node: ran in 3 of 2,140 runs, under 1 %'] });
  assert.deepEqual(w('b/page.mjs'), { line: 'loaded, not called in the browser in the last 7 days', notes: ['the page counts its pages\' renders and its actions, not what they call'] });
  assert.equal(w('a/p.mjs').line, 'ran in 312 of 2,140 runs, 15 %, last ran today 6:02', 'a server file: as before');
});
