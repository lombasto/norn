// RM-a-92 code-use S3 (PLAN-code-use 5.3): lib/codemapdata.mjs mapData over BUILT inputs (a synthetic Graph, index, Use, tests and browser
// sets) - each file's step by its class (test, not measured, never ran, the four shares, browser-only, browser and server, data only, a
// source of another language), no store, a store row the graph does not have, the two views' rows and bands, the same JSON for the same input.
// reads: engine/lib/codemapdata.mjs, engine/lib/codemapgraph.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapData } from '../engine/lib/codemapdata.mjs';

const C = 'c0ffee'.padEnd(40, '0'), NOW = Date.UTC(2026, 11, 1, 12, 0);
const LANG = { mjs: 'javascript', rs: 'rust' };
const FILES = ['tests/a.test.mjs', 'crate/src/r.rs', 'crate/src/fed.rs', 'lib/never.mjs', 'lib/rare.mjs', 'lib/hot.mjs', 'lib/data.mjs', 'dash/ui.mjs', 'dash/both.mjs'];
const e = (from, to, kind = 'import') => ({ from, to, line: 1, col: 1, kind, how: 'exact', spec: to, trust: 'unmeasured' });
const graph = () => ({ ok: true, stamp: { commit: C, tree: 'f'.repeat(40), indexed_at: '2026-12-01T10:00:00Z', age_s: 5, asked: 'HEAD', exact: true, worktree: false }, root: '/r', prefix: '',
  files: new Map(FILES.map(f => [f, { lang: LANG[f.split('.').pop()], excluded: null }])),
  edges: [e('tests/a.test.mjs', 'lib/hot.mjs'), e('tests/a.test.mjs', 'lib/rare.mjs'), e('dash/both.mjs', 'lib/hot.mjs'), e('dash/both.mjs', 'lib/hot.mjs', 'dynamic'), e('dash/both.mjs', 'lib/data.mjs'),
    e('dash/ui.mjs', 'lib/hot.mjs'), e('dash/ui.mjs', 'dash/both.mjs'), e('lib/rare.mjs', 'lib/hot.mjs'), e('crate/src/fed.rs', 'crate/src/r.rs', 'mod')], unresolved: [], indexed: null });
const index = () => ({ sha: C.slice(0, 12), files: FILES.map((f, i) => ({ file: f, lines: 10 * (i + 1), tokens: 100 * (i + 1), test_tokens: f.startsWith('tests/') ? 100 * (i + 1) : 0, lang: LANG[f.split('.').pop()] })) });
const fu = (source, runs, called_in, step, o = {}) => ({ source, runs, called_in, loaded_in: runs, calls: called_in * 3, step, last: NOW - 3600e3, seen: NOW - 5 * 86400e3,
  cmds: [['help', 9], ['run', 5], ['code', 2], ['x', 1]], fns: [['f1', 1, 30], ['f2', 4, 20], ['f3', 7, 10], ['f4', 9, 5], ['f5', 11, 2], ['f6', 13, 1]], fns_total: 8, fns_never: 2, data_only: false, gone: false, ...o });
const use = (homes = {}) => ({ ok: true, v: 1, window: { days: 7, from: '2026-11-25', to: '2026-12-01' }, homes, since: '2026-11-20', as_of: '2026-12-01T11:50:00.000Z',
  sources: { node: { runs: 1000, kinds: { cli: 1000 }, every: { cli: 1 } }, cargo: { runs: 5, kinds: { test: 5 }, every: { test: 1 } } },
  files: new Map([['lib/rare.mjs', fu('node', 1000, 5, 1)], ['lib/hot.mjs', fu('node', 1000, 600, 4)], ['dash/ui.mjs', fu('node', 1000, 0, 0)], ['dash/both.mjs', fu('node', 1000, 600, 4)],
    ['lib/data.mjs', fu('node', 1000, 0, 4, { data_only: true, fns: [], fns_total: 0, fns_never: 0 })], ['crate/src/fed.rs', fu('cargo', 5, 5, 4)], ['lib/gone.mjs', fu('node', 1000, 900, 4, { gone: true })]]),
  skipped: { old_version: 0, torn: 0, stale_content: 0 } });
const input = (o = {}) => ({ graph: graph(), index: index(), use: use(), tests: new Set(['tests/a.test.mjs']), browser: new Set(['dash/ui.mjs', 'dash/both.mjs']), now: NOW, table: [], ...o });
const at = (d, f) => d.files.indexOf(f);

test('mapData: one file of each class gets its step, its use entry and its flags', () => {
  const d = mapData(input()), step = f => d.step[at(d, f)], u = f => d.use[at(d, f)];
  assert.equal(d.v, 2); assert.equal(d.commit, C); assert.equal(d.drawn_at, new Date(NOW).toISOString());
  assert.deepEqual(d.files, [...FILES].sort(), 'every drawn file, tests included, sorted');
  assert.equal(step('tests/a.test.mjs'), -2, 'a test file');
  assert.equal(step('crate/src/r.rs'), -1, 'a Rust file no source reported: not measured');
  assert.equal(step('lib/never.mjs'), 0, 'a JavaScript file no run named while the store has node: never ran');
  assert.equal(step('lib/rare.mjs'), 1, 'called in 5 of 1,000 runs'); assert.equal(step('lib/hot.mjs'), 4, 'called in 600 of 1,000 runs');
  assert.equal(step('dash/ui.mjs'), -1, 'browser only (the server never called it): not measured'); assert.equal(u('dash/ui.mjs'), null);
  assert.equal(step('dash/both.mjs'), 4, 'browser code the server calls: the server\'s step'); assert.equal(u('dash/both.mjs')[6], 2, 'flag 2: also runs in the browser');
  assert.equal(step('lib/data.mjs'), 4, 'data only, loaded in every run'); assert.equal(u('lib/data.mjs')[6], 1, 'flag 1: data only');
  assert.equal(step('crate/src/fed.rs'), 4, 'a Rust file of a source of 5 runs, called in 5');
  assert.deepEqual(d.sources, [{ name: 'cargo', runs: 5 }, { name: 'node', runs: 1000 }]);
  assert.deepEqual(u('lib/hot.mjs'), [600, 1000, 1800, NOW - 3600e3, NOW - 5 * 86400e3, 1, 0]);
  assert.equal(u('crate/src/fed.rs')[5], 0, 'the source index into sources');
  assert.equal(u('tests/a.test.mjs'), null); assert.equal(u('lib/never.mjs'), null); assert.equal(u('crate/src/r.rs'), null);
  const i = at(d, 'lib/hot.mjs');
  assert.deepEqual(d.fns[i], [['f1', 30], ['f2', 20], ['f3', 10], ['f4', 5], ['f5', 2]], 'at most 5, [name, calls]');
  assert.deepEqual(d.never[i], [2, 8]); assert.deepEqual(d.cmds[i], [['help', 9], ['run', 5], ['code', 2]], 'at most 3');
  assert.equal(d.fns[at(d, 'lib/never.mjs')], null); assert.equal(d.never[at(d, 'lib/never.mjs')], null); assert.equal(d.cmds[at(d, 'lib/never.mjs')], null);
  assert.deepEqual(d.window, { days: 7, since: '2026-11-20', as_of: '2026-12-01T11:50:00.000Z', homes: {}, where: 'this computer' });
  assert.deepEqual([d.lines[i], d.tokens[i]], [60, 600]);
  assert.deepEqual(d.areas.map(a => [a.id, a.tests, a.files.map(j => d.files[j]), a.lines]), [['crate/src', false, ['crate/src/fed.rs', 'crate/src/r.rs'], 50], ['dash', false, ['dash/both.mjs', 'dash/ui.mjs'], 170],
    ['lib', false, ['lib/data.mjs', 'lib/hot.mjs', 'lib/never.mjs', 'lib/rare.mjs'], 220], ['tests', true, ['tests/a.test.mjs'], 10]]);
  assert.equal(d.areas[d.area[i]].id, 'lib');
  assert.deepEqual(d.dep[i].map(j => d.files[j]), ['dash/both.mjs', 'dash/ui.mjs', 'lib/rare.mjs', 'tests/a.test.mjs'], 'dep keeps today\'s meaning: the direct importers, ascending');
});

test('mapData: no store - no file is 0, the window has no as_of; a store with no node source makes no 0 either', () => {
  for (const u of [null, { ok: false, why: 'no code use store' }]) {
    const d = mapData(input({ use: u }));
    assert.ok(!d.step.includes(0), 'no file never ran'); assert.deepEqual(d.step.filter(s => s !== -2 && s !== -1), []);
    assert.deepEqual(d.window, { days: 7, since: null, as_of: null, homes: {}, where: 'this computer' }); assert.deepEqual(d.sources, []); assert.ok(d.use.every(x => x === null));
  }
  const cargoOnly = use(); delete cargoOnly.sources.node; cargoOnly.files = new Map([...cargoOnly.files].filter(([, x]) => x.source === 'cargo'));
  assert.equal(mapData(input({ use: cargoOnly })).step[at(mapData(input()), 'lib/never.mjs')], -1, 'no node source: a JavaScript file is not measured');
});

// RM-a-93 S3: useAt joins the other homes' copied days (S2); the window says which and where each copy ends, for the legend and the drawer
test('mapData: the window names the homes it joined and the day each copy ends; none joined: this computer', () => {
  const d = mapData(input({ use: use({ b: { to: '2026-11-30' } }) }));
  assert.deepEqual(d.window.homes, { b: { to: '2026-11-30' } });
  assert.equal(d.window.where, '2 computers (here and home b to 2026-11-30)');
  assert.equal(mapData(input()).window.where, 'this computer');
});

test('mapData: a store row for a path the graph does not have appears nowhere, and nothing throws', () => {
  const d = mapData(input()), text = JSON.stringify(d);
  assert.ok(!d.files.includes('lib/gone.mjs')); assert.doesNotMatch(text, /gone/);
  assert.equal(d.use.filter(Boolean).length, 5, 'only the drawn files carry a use entry');
});

test('mapData: views.hidden has no test area and no band to or from one; views.shown has them; a band\'s n = distinct file-to-file imports', () => {
  const d = mapData(input()), T = d.areas.findIndex(a => a.id === 'tests'), id = k => d.areas.findIndex(a => a.id === k);
  const { hidden, shown } = d.views;
  assert.ok(!hidden.rows.flat().includes(T)); assert.ok(!hidden.bands.some(b => b.from === T || b.to === T));
  assert.ok(shown.rows.flat().includes(T)); assert.deepEqual(shown.bands.find(b => b.from === T), { from: T, to: id('lib'), n: 2 });
  assert.deepEqual(hidden.bands.find(b => b.from === id('dash') && b.to === id('lib')), { from: id('dash'), to: id('lib'), n: 3 }, 'both->hot twice (import, dynamic) counts once');
  assert.deepEqual(shown.rows.flat().sort(), d.areas.map((_, k) => k)); assert.equal(hidden.rows.flat().length, d.areas.length - 1);
  assert.ok(shown.rows.findIndex(r => r.includes(T)) < shown.rows.findIndex(r => r.includes(id('lib'))), 'an importer above what it imports');
  assert.ok(hidden.rows.findIndex(r => r.includes(id('dash'))) < hidden.rows.findIndex(r => r.includes(id('lib'))));
});

test('mapData: the same input gives the same JSON text twice', () => {
  assert.equal(JSON.stringify(mapData(input())), JSON.stringify(mapData(input())));
});
