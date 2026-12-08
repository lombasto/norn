// RM-a-92 code-use S4 (PLAN-code-use 2 and 5.4, SPEC 6.3): lib/codemappage.mjs renderMap over a BUILT MapData (a synthetic Graph, index
// and Use through mapData) - the frame's one module script bundled from lib/codemap/ parses as a module, the CSP hashes its style and
// script, the legend holds the seven words, the counted line (7 days, runs, since, as of, the sources) or "no counts yet", the tests
// switch says what it hides. With a browser (the dashboard fixture, the page stored by drawGraphMap and served on /code-map/): every
// file of a shown area one square in its step's look, every band its number, the switch and its hash, the find field, 390 px, dark.
// reads: engine/lib/codemappage.mjs, engine/lib/codemap/scale.mjs, engine/lib/codemap/frame.mjs, engine/lib/codemapdata.mjs, engine/lib/codemapgraph.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { renderMap, frameScript } from '../engine/lib/codemappage.mjs';
import { mapData } from '../engine/lib/codemapdata.mjs';
import { drawGraphMap } from '../engine/lib/codemapgraph.mjs';
import * as graphMod from '../engine/lib/codemapgraph.mjs';
import { STEP, STEPS } from '../engine/lib/codemap/scale.mjs';

test.after(cleanTmp);
const C = 'c0ffee'.padEnd(40, '0'), NOW = Date.UTC(2026, 11, 1, 12, 0);
const FILES = ['README.js', 'app/cli/main.mjs', 'app/cli/args.mjs', 'app/lib/core.mjs', 'app/lib/util.mjs', 'app/lib/deep/x.mjs', 'crate/src/r.rs', 'tests/core.test.mjs', 'tests/util.test.mjs'];
const TESTS = new Set(['tests/core.test.mjs', 'tests/util.test.mjs']);
const e = (from, to, kind = 'import') => ({ from, to, line: 1, col: 1, kind, how: 'exact', spec: to, trust: 'unmeasured' });
const graph = () => ({ ok: true, stamp: { commit: C, tree: 'f'.repeat(40), indexed_at: '2026-12-01T10:00:00Z', age_s: 5, asked: 'HEAD', exact: true, worktree: false }, root: '/r', prefix: '',
  files: new Map(FILES.map(f => [f, { lang: f.endsWith('.rs') ? 'rust' : 'javascript', excluded: null }])),
  edges: [e('app/cli/main.mjs', 'app/cli/args.mjs'), e('app/cli/main.mjs', 'app/lib/core.mjs'), e('app/cli/args.mjs', 'app/lib/util.mjs'), e('app/lib/core.mjs', 'app/lib/util.mjs'),
    e('app/lib/deep/x.mjs', 'app/lib/util.mjs'), e('tests/core.test.mjs', 'app/lib/core.mjs'), e('tests/util.test.mjs', 'app/lib/util.mjs'), e('tests/util.test.mjs', 'app/lib/core.mjs')], unresolved: [], indexed: null });
const index = () => ({ files: FILES.map((f, i) => ({ file: f, lines: 100 * (i + 1), tokens: 900, test_tokens: TESTS.has(f) ? 900 : 0, lang: f.endsWith('.rs') ? 'rust' : 'javascript' })) });
const fu = (called_in, step) => ({ source: 'node', runs: 1000, called_in, loaded_in: 1000, calls: called_in * 3, step, last: NOW - 3600e3, seen: NOW - 5 * 86400e3, cmds: [['help', 9]], fns: [['f1', 1, 30]], fns_total: 2, fns_never: 1, data_only: false, gone: false });
const use = (homes = {}) => ({ ok: true, v: 1, homes, since: '2026-11-20', as_of: '2026-12-01T11:50:00.000Z', sources: { node: { runs: 1000 }, cargo: { runs: 5 } },
  files: new Map([['app/lib/core.mjs', fu(900, 4)], ['app/lib/util.mjs', fu(300, 3)], ['app/lib/deep/x.mjs', fu(50, 2)], ['app/cli/args.mjs', fu(3, 1)]]) });
const data = (o = {}) => mapData({ graph: graph(), index: index(), use: use(), tests: TESTS, browser: new Set(), now: NOW, table: [], ...o });
const h256 = s => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;

test('renderMap: one module script bundled from lib/codemap/ (it parses as a module), the CSP hashes the style and the script; codemapgraph keeps no page text', () => {
  const { html, csp } = renderMap(data());
  const style = /<style>([^]*?)<\/style>/.exec(html)[1], script = /<script type="module">([^]*?)<\/script>/.exec(html)[1];
  assert.equal(script, frameScript()); assert.doesNotMatch(script, /^\s*(import|export)\b/m, 'no import line, no export word left');
  assert.ok(csp.includes(`style-src ${h256(style)}`) && csp.includes(`script-src ${h256(script)}`), 'the hashes of the final style and script');
  assert.ok(html.includes(`content="${csp}"`)); assert.equal((html.match(/<script\b/g) || []).length, 2, 'the data and the one script');
  const f = path.join(mkTmp('cmp-'), 'frame.mjs'); fs.writeFileSync(f, script);
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, `the script parses as a module: ${r.stderr}`);
  assert.doesNotMatch(html, /\sstyle="/); assert.doesNotMatch(html, /https?:\/\//, 'nothing loads from the network');
  assert.match(html, /overflow-x:hidden/, 'phone-safe: the frame never scrolls sideways');
  assert.match(html, new RegExp(`${C.slice(0, 12)}`), 'the stamp: the indexed commit'); assert.match(html, /measured[^<]*norn-code/i, 'says the imports are measured by the extractor');
  for (const k of ['renderMap', 'STYLE', 'SCRIPT']) assert.equal(graphMod[k], undefined, `codemapgraph.mjs no longer has ${k}`);
  assert.equal(renderMap(data()).html, html, 'deterministic');
});

test('the legend: the seven words with their looks, the band key, the counted line (7 days, runs, since, as of, each source); the tests switch says what it hides', () => {
  const { html } = renderMap(data()), legend = /<div id="legend"[^]*?<\/div><!--legend-->/.exec(html)[0], text = legend.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const s of STEPS) { assert.ok(text.includes(STEP[s].word), `the legend says ${STEP[s].word}`); assert.match(legend, new RegExp(`class="sw s${s}"`)); }
  assert.match(legend, /id="bandkey"/);
  assert.match(text, /real use on this computer · the last 7 days · 1,005 runs · counted since 2026-11-20 · as of 2026-12-01 11:50 UTC · cargo 5 runs, node 1,000 runs/);
  const two = renderMap(mapData({ graph: graph(), index: index(), use: use({ b: { to: '2026-11-30' } }), tests: TESTS, browser: new Set(), now: NOW, table: [] })).html;
  assert.match(two.replace(/<[^>]+>/g, ' '), /real use on 2 computers \(here and home b to 2026-11-30\) · the last 7 days/, 'a copy joined: the counted line names both computers');
  assert.match(html, /<input type="checkbox" id="tests"[^>]*>[^]*Show tests[^]*hides 1 area, 2 files, 1,700 lines, 1 band/);
  assert.match(html, /<input id="find"[^>]*list="files"/); assert.match(html, /<datalist id="files"><option value="README\.js">/);
  assert.match(html, /<div id="info"[^>]*aria-live="polite"/, 'the line a hover or a tap names a square in');
  const one = mapData({ graph: graph(), index: index(), use: { ...use(), sources: { node: { runs: 1 } } }, tests: TESTS, browser: new Set(), now: NOW, table: [] });
  assert.match(renderMap(one).html, /· 1 run · counted since 2026-11-20 · as of 2026-12-01 11:50 UTC</, 'node alone: no source list');
});

test('no store: the legend says "no counts yet" in place of the counted line and no file has the never-ran step', () => {
  const d = data({ use: null }), { html } = renderMap(d);
  assert.match(html, /id="counted"[^>]*>no counts yet</); assert.doesNotMatch(html.replace(/<script\b[^]*?<\/script>/g, ''), /as of \d|counted since/, 'the page\'s words (the frame\'s script holds the panel\'s words for every case)');
  assert.ok(!d.step.includes(0));
});

// ---- with a browser: the page as Code > Map serves it ----
const draw = (state, d) => drawGraphMap({ state, graph: graph(), table: [], data: d });
const look = `[...document.querySelectorAll('#map rect.sq')].map(r => ({ i: +r.dataset.i, cls: r.getAttribute('class'), fill: getComputedStyle(r).fill }))`;
const rgb = h => `rgb(${[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ')})`;

test('the browser: every file of a shown area one square in its step\'s look, every band its number, the legend line; the switch, its hash; find by name + Enter', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]), d = data();
  try {
    draw(f.pa.state, d);
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=light`);
    const drawn = id => d.areas.filter((a, k) => d.views[id].rows.flat().includes(k)).flatMap(a => a.files).filter(i => id === 'shown' || d.step[i] !== -2);
    const check = async id => {
      const sq = await pg.ev(look), want = drawn(id);
      assert.deepEqual(sq.map(x => x.i).sort((a, b) => a - b), [...want].sort((a, b) => a - b), `${id}: one square per file`);
      for (const x of sq) { const s = d.step[x.i]; assert.ok(x.cls.split(' ').includes(`s${s}`), `${d.files[x.i]}: step ${s}`); if (STEP[s].look === 'solid' || STEP[s].look === 'hollow') assert.equal(x.fill, rgb(STEP[s].light.fill), `${d.files[x.i]}: the fill of step ${s}`); }
      const labels = await pg.ev(`[...document.querySelectorAll('#map .blabel')].map(t => t.textContent)`);
      assert.deepEqual(labels.sort(), d.views[id].bands.map(b => `${b.n} import${b.n === 1 ? '' : 's'}`).sort(), `${id}: every band its number`);
    };
    await check('hidden');
    assert.ok(!(await pg.ev(look)).some(x => d.step[x.i] === -2), 'tests hidden by default');
    const line = await pg.ev(`document.getElementById('counted').textContent`);
    assert.match(line, /the last 7 days · 1,005 runs · counted since 2026-11-20 · as of /);
    await pg.ev(`document.getElementById('tests').click()`);
    await pg.until(`location.hash.includes('tests=1') && document.querySelectorAll('#map rect.sq.s-2').length === 2`);
    await check('shown');
    await pg.ev(`(i => { i.focus(); i.value = 'util.mjs'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })(document.getElementById('find'))`);
    await pg.until(`new URLSearchParams(location.hash.slice(1)).get('area') === 'app/lib' && document.querySelector('#map rect.tile.m0')?.dataset.i === '${d.files.indexOf('app/lib/util.mjs')}'`);
    assert.match(await pg.ev(`document.querySelector('#panel summary').textContent`), /^Imported by4 direct · 6 in all$/, 'S6: its area opens with it picked, the panel counts its importers (a test among them: tests are shown)');
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=dark#file=app%2Flib%2Fcore.mjs`);
    assert.equal(await pg.ev(`document.querySelector('#panel .path').textContent`), 'app/lib/core.mjs', '#file= picks on load');
    const dk = await pg.ev(look), core = d.files.indexOf('app/lib/core.mjs');
    assert.equal(dk.find(x => x.i === core).fill, rgb(STEP[4].dark.fill), 'theme=dark: the dark fills');
  } finally { await pg.close(); await f.done(); }
});

test('the browser: at 390 px nothing scrolls sideways and every band\'s number is inside the frame, tests hidden and shown; no store: no never-ran square', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const d = data(); draw(f.pa.state, d);
    for (const [h, theme] of [['', 'system'], ['#tests=1', 'dark']]) {   // another query each: a change of the hash alone loads nothing
      await pg.go(`${f.url}/code-map/?project=kestrel&theme=${theme}${h}`);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `no sideways scroll ${h || 'tests hidden'}`);
      const boxes = await pg.ev(`[...document.querySelectorAll('#map .blabel')].map(t => { const r = t.getBoundingClientRect(); return [r.left, r.right]; })`);
      assert.equal(boxes.length, d.views[h ? 'shown' : 'hidden'].bands.length);
      assert.ok(boxes.every(([l, r]) => l >= 0 && r <= 390), `every band's number inside 390 px: ${JSON.stringify(boxes)}`);
    }
    draw(f.pa.state, data({ use: null }));
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=light`);
    assert.equal(await pg.ev(`document.getElementById('counted').textContent`), 'no counts yet');
    assert.equal(await pg.ev(`document.querySelectorAll('#map rect.sq.s0').length`), 0, 'no square reads never ran');
  } finally { await pg.close(); await f.done(); }
});

// ---- S5: an opened area (SPEC 6.4) ----
const areaOf = (d, id) => d.areas.findIndex(a => a.id === id);
const hashArea = `new URLSearchParams(location.hash.slice(1)).get('area')`;
const near = `[...document.querySelectorAll('#map .mini')].map(g => ({ a: g.dataset.a, side: g.dataset.side, y: g.getBoundingClientRect().top }))`;
const labels = `[...document.querySelectorAll('#map .blabel')].map(t => t.textContent)`;
const bandsOf = (d, view, k) => d.views[view].bands.filter(b => b.to === k || b.from === k).map(b => `${b.n} import${b.n === 1 ? '' : 's'}`).sort();

test('the browser: a click on a box opens its area (tiles, hash), its importers above and imports below with their bands\' numbers; a square opens its area with the file; Esc, All areas and a click outside go back; the switch works inside', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]), d = data(), lib = areaOf(d, 'app/lib'), cli = areaOf(d, 'app/cli');
  try {
    draw(f.pa.state, d);
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=light`);
    await pg.ev(`document.querySelector('#map g.area[data-a="app/lib"] rect.box').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await pg.until(`${hashArea} === 'app/lib' && document.querySelectorAll('#map rect.tile').length > 0`);
    const tiles = await pg.ev(`[...document.querySelectorAll('#map rect.tile')].map(r => ({ i: +r.dataset.i, cls: r.getAttribute('class'), fill: getComputedStyle(r).fill }))`);
    assert.deepEqual(tiles.map(t => t.i).sort((a, b) => a - b), d.areas[lib].files.filter(i => d.step[i] !== -2), 'a tile per file of the area');
    for (const t of tiles) { const s = d.step[t.i]; assert.ok(t.cls.split(' ').includes(`s${s}`)); if (STEP[s].look === 'solid') assert.equal(t.fill, rgb(STEP[s].light.fill)); }
    assert.ok(await pg.ev(`[...document.querySelectorAll('#map .tn')].some(t => t.textContent.startsWith('core.mjs'))`), 'the names on the tiles');
    assert.ok(await pg.ev(`!document.getElementById('crumbs').hidden && document.getElementById('back').textContent.includes('All areas') && document.getElementById('crumbs').textContent.includes('app/lib')`), 'the way back on screen');
    assert.ok(await pg.ev(`!document.getElementById('lg-size').hidden && document.querySelectorAll('#sizekey rect').length === 2`), 'the size key: 10 and 50 lines');
    const n1 = await pg.ev(near), top = await pg.ev(`document.querySelector('#map .open').getBoundingClientRect().top`);
    assert.deepEqual(n1.map(x => `${x.side} ${x.a}`), ['above app/cli'], 'its importer above');
    assert.ok(n1[0].y < top, 'the importer stands above the area');
    assert.deepEqual((await pg.ev(labels)).sort(), bandsOf(d, 'hidden', lib), 'each band its number');
    assert.match(await pg.ev(`document.querySelector('#map .none').textContent`), /^none: app\/lib imports no other area/);
    assert.match(await pg.ev(`document.getElementById('cap').textContent`), /tests hidden: 1 more area imports app\/lib/);
    await pg.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await pg.until(`${hashArea} === null && document.querySelectorAll('#map rect.sq').length > 0 && !document.querySelector('#map rect.tile') && document.getElementById('crumbs').hidden`);
    // a square opens its area with that file picked
    const core = d.files.indexOf('app/lib/core.mjs');
    await pg.ev(`document.querySelector('#map rect.sq[data-i="${core}"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await pg.until(`${hashArea} === 'app/lib' && new URLSearchParams(location.hash.slice(1)).get('file') === 'app/lib/core.mjs'`);
    await pg.until(`document.querySelector('#map rect.tile.m0')?.dataset.i === '${core}' && !document.getElementById('panel').hidden`);
    await pg.ev(`document.getElementById('back').click()`);
    await pg.until(`${hashArea} === null && !document.querySelector('#map rect.tile')`);
    // the other way: an area that imports and is imported by none; a click outside the area goes back
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=system#area=app%2Fcli`);   // another query: a change of the hash alone loads nothing
    assert.deepEqual((await pg.ev(near)).map(x => `${x.side} ${x.a}`), ['below app/lib'], 'the area it imports below');
    assert.match(await pg.ev(`document.querySelector('#map .none').textContent`), /^none: no other area imports app\/cli/);
    assert.deepEqual((await pg.ev(labels)).sort(), bandsOf(d, 'hidden', cli));
    await pg.ev(`document.getElementById('map').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await pg.until(`${hashArea} === null && document.querySelectorAll('#map rect.sq').length > 0`);
    // the tests switch inside an opened area: the test area stands above too, with its band
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=dark#area=app%2Flib`);
    await pg.ev(`document.getElementById('tests').click()`);
    await pg.until(`location.hash.includes('tests=1') && document.querySelectorAll('#map .mini').length === 2`);
    assert.equal(await pg.ev(hashArea), 'app/lib', 'still open');
    assert.deepEqual((await pg.ev(near)).map(x => `${x.side} ${x.a}`).sort(), ['above app/cli', 'above tests']);
    assert.deepEqual((await pg.ev(labels)).sort(), bandsOf(d, 'shown', lib));
    assert.doesNotMatch(await pg.ev(`document.getElementById('cap').textContent`), /tests hidden/);
  } finally { await pg.close(); await f.done(); }
});

test('the browser: an opened area at 390 px stacks with its neighbours in one column, no sideways scroll, every band\'s number inside', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]), d = data();
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    draw(f.pa.state, d);
    for (const [h, theme] of [['#area=app%2Flib', 'dark'], ['#area=app%2Flib&tests=1', 'light'], ['#area=app%2Fcli', 'system']]) {
      await pg.go(`${f.url}/code-map/?project=kestrel&theme=${theme}${h}`);
      assert.ok(await pg.ev(`document.querySelectorAll('#map rect.tile').length > 0`), h);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `no sideways scroll ${h}`);
      const xs = await pg.ev(`[...document.querySelectorAll('#map .blabel, #map .mini, #map .open')].map(t => { const r = t.getBoundingClientRect(); return [r.left, r.right]; })`);
      assert.ok(xs.every(([l, r]) => l >= 0 && r <= 390), `inside 390 px: ${JSON.stringify(xs)}`);
      const k = areaOf(d, decodeURIComponent(/area=([^&]+)/.exec(h)[1]));
      assert.deepEqual((await pg.ev(labels)).sort(), bandsOf(d, h.includes('tests') ? 'shown' : 'hidden', k), `the bands keep their numbers ${h}`);
    }
  } finally { await pg.close(); await f.done(); }
});

// ---- S6: a picked file (SPEC 6.5) ----
// README.js imports app/cli/main.mjs: core.mjs then has every kind of link - main.mjs imports it, README.js through main, it imports util.mjs
const graph6 = () => { const g = graph(); g.edges.push(e('README.js', 'app/cli/main.mjs')); return g; };
const data6 = () => mapData({ graph: graph6(), index: index(), use: use(), tests: TESTS, browser: new Set(), now: NOW, table: [] });
const marks = `[...document.querySelectorAll('#map rect[data-i]')].map(r => ({ i: +r.dataset.i, cls: r.getAttribute('class').split(' '), op: getComputedStyle(r).opacity }))`;

test('renderMap: the panel beside the map and the legend\'s kinds of link, both hidden until a pick; nothing lists under the map', () => {
  const { html } = renderMap(data());
  assert.match(html, /<div id="split"><div id="mapcol"><div id="mapwrap">[^]*<\/div><aside id="panel"[^>]*hidden><\/aside><\/div>/);
  assert.match(html, /<div class="lg" id="lg-pick" hidden>[^]*picked file[^]*imports it directly <span id="n-direct">[^]*depends on it through others <span id="n-through">[^]*it imports <span id="n-imp">[^]*faded = no link to it[^]*band that carries its links/);
  assert.doesNotMatch(html, /id="deps"/);
});

test('the browser: a pick outlines the four kinds and fades the rest to 0.2, its band says its own share, the panel its use, Imported by picks and opens, the buttons ask for the viewer, a second click and Esc unpick', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]), d = data6(), ix = p => d.files.indexOf(p);
  try {
    drawGraphMap({ state: f.pa.state, graph: graph6(), table: [], data: d });
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=light#file=app%2Flib%2Fcore.mjs`);
    const m = await pg.ev(marks), of = i => m.find(x => x.i === i);
    assert.ok(of(ix('app/lib/core.mjs')).cls.includes('m0') && of(ix('app/cli/main.mjs')).cls.includes('m1') && of(ix('README.js')).cls.includes('m2') && of(ix('app/lib/util.mjs')).cls.includes('mi'), JSON.stringify(m));
    for (const p of ['app/cli/args.mjs', 'app/lib/deep/x.mjs']) assert.ok(of(ix(p)).cls.includes('fade') && Number(of(ix(p)).op) === 0.2, `${p} faded to 0.2`);
    assert.ok(m.filter(x => !x.cls.includes('fade')).every(x => Number(x.op) === 1), 'the marked ones at full strength');
    assert.ok(await pg.ev(`document.querySelectorAll('#map .marks rect').length >= 5`), 'the outlines drawn over the squares');
    const lab = await pg.ev(labels);
    assert.ok(lab.includes('1 to core.mjs · of 2 imports'), `the band app/cli -> app/lib carries its link: ${lab}`);
    assert.ok(await pg.ev(`document.querySelectorAll('#map path.band.lit').length === 1 && document.querySelectorAll('#map path.bown').length === 1 && document.querySelectorAll('#map path.band.dim').length === document.querySelectorAll('#map path.band').length - 1`), 'one band lit with its accent line, the others faded');
    assert.match(await pg.ev(`document.getElementById('pk-use').textContent`), /^ran in 900 of 1,000 runs, 90 %, last ran /, 'the use in words and numbers');
    const pt = await pg.ev(`document.getElementById('panel').innerText`);
    assert.match(pt, /2,700 calls/); assert.match(pt, /help\s+9 runs/); assert.match(pt, /f1\s+30/); assert.match(pt, /1 of 2 functions never ran/);
    assert.match(pt, /tests \(hidden, 1 area\)\s+2\s+0/, 'a row for the hidden tests');
    assert.match(await pg.ev(`document.getElementById('lg-pick').textContent`), /imports it directly \(1 here\)[^]*through others \(1 here\)[^]*it imports \(1\)/);
    // Imported by: closed until opened; an entry picks that file and opens its area
    assert.equal(await pg.ev(`document.getElementById('pk-by').open`), false);
    assert.match(await pg.ev(`document.querySelector('#pk-by summary').textContent`), /3 direct · 4 in all/);
    await pg.ev(`document.querySelector('#pk-by summary').click()`);
    assert.equal(await pg.ev(`document.getElementById('pk-by').open`), true);
    await pg.ev(`document.querySelector('#pk-by a[data-pick="${ix('app/cli/main.mjs')}"]').click()`);
    await pg.until(`new URLSearchParams(location.hash.slice(1)).get('area') === 'app/cli' && document.querySelector('#panel .path')?.textContent === 'app/cli/main.mjs' && document.querySelector('#map rect.tile.m0')?.dataset.i === '${ix('app/cli/main.mjs')}'`);
    // the buttons: each asks the page (here the frame is the top window, so its own) to open the viewer in its view
    await pg.ev(`(window.__got = [], addEventListener('message', e => window.__got.push(e.data)), [...document.querySelectorAll('#panel button[data-view]')].forEach(b => b.click()))`);
    const got = await pg.until(`window.__got.length === 3 && window.__got`);
    assert.deepEqual(got, ['code', 'history', 'blame'].map(view => ({ norn: 'code-map', act: 'open', view, file: 'app/cli/main.mjs' })));
    // a second click on the picked tile unpicks; a pick again, then Esc once unpicks and the area stays open
    await pg.ev(`document.querySelector('#map rect.tile.m0').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await pg.until(`!new URLSearchParams(location.hash.slice(1)).has('file') && document.getElementById('panel').hidden && !document.querySelector('#map .fade')`);
    await pg.ev(`document.querySelector('#map rect.tile[data-i="${ix('app/cli/main.mjs')}"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    await pg.until(`!document.getElementById('panel').hidden`);
    await pg.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await pg.until(`document.getElementById('panel').hidden && new URLSearchParams(location.hash.slice(1)).get('area') === 'app/cli'`);
    // an opened area with the pick: the neighbour's box names its dependents
    await pg.go(`${f.url}/code-map/?project=kestrel&theme=dark#area=app%2Flib&file=app%2Flib%2Fcore.mjs`);
    assert.ok((await pg.ev(`[...document.querySelectorAll('#map .ext')].map(t => t.textContent)`)).includes('1 file imports it'), 'the neighbour app/cli');
  } finally { await pg.close(); await f.done(); }
});

test('the browser: at 390 px the panel is under the map and nothing scrolls sideways, light and dark', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]), d = data6();
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    drawGraphMap({ state: f.pa.state, graph: graph6(), table: [], data: d });
    for (const theme of ['light', 'dark']) {   // another query each: a change of the hash alone loads nothing
      await pg.go(`${f.url}/code-map/?project=kestrel&theme=${theme}#area=app%2Flib&file=app%2Flib%2Fcore.mjs`);
      const [mapB, panT, panR] = await pg.ev(`[document.getElementById('mapwrap').getBoundingClientRect().bottom, document.getElementById('panel').getBoundingClientRect().top, document.getElementById('panel').getBoundingClientRect().right]`);
      assert.ok(panT >= mapB && panR <= 390, `the panel under the map: ${mapB} ${panT} ${panR}`);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `no sideways scroll (${theme})`);
    }
  } finally { await pg.close(); await f.done(); }
});
