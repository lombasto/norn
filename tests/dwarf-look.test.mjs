// DWARVES S3 (DWARVES.md 3.4): the look - one stored config of option ids (crew.mjs LOOK_LAYERS, rolled from FNV-1a of `id#roll` into
// mulberry32), drawn as the 16 x 16 icon and the full figure (engine/dash/norn/dwarf.mjs) from the 32-colour palette only; the hire
// rule over a 12-dwarf crew; `norn crew look` re-roll / pick / back, each a `look` event with the full config and the one it replaced.
// reads: engine/bin/cmd/lanes.mjs
// reads: engine/lib/crew.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LOOK_LAYERS, rollLook, hireLook, withCrew, crewState } from '../engine/lib/crew.mjs';
import { iconSvg, figureSvg } from '../engine/dash/norn/dwarf.mjs';
import { HEX } from '../engine/dash/norn/pixel.mjs';
import { crewFile } from '../engine/lib/records.mjs';
import { dwarfName, runWho } from '../engine/dash/cells.mjs';
import filesRoutes from '../engine/dash/routes/files.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const DASH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash');
const norn = (args, env = {}) => {
  const r = spawnSync(process.execPath, [NORN, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1', ...env } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
test.after(() => cleanTmp());
const rects = s => [...s.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#[0-9a-f]{6})"\/>/g)].map(m => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4], fill: m[5] }));
const size = s => s.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
// the svg back to a grid of fills (null = clear)
const gridOf = s => { const [w, h] = size(s), g = Array.from({ length: h }, () => Array(w).fill(null)); for (const r of rects(s)) for (let i = 0; i < r.w; i++) g[r.y][r.x + i] = r.fill; return g; };
const VOID = HEX[0];
const ALL = Object.fromEntries(Object.entries(LOOK_LAYERS).map(([l, o]) => [l, o[0]]));

test('the look is deterministic: one dwarf, one config and one svg, every call', () => {
  assert.deepEqual(rollLook('brakdun-stonebeard', 0), rollLook('brakdun-stonebeard', 0));
  assert.notDeepEqual(rollLook('brakdun-stonebeard', 0), rollLook('brakdun-stonebeard', 1), 'the roll is in the seed');
  const k = rollLook('halur-emberheart', 3);
  assert.equal(iconSvg(k), iconSvg(k)); assert.equal(figureSvg(k), figureSvg(k));
  for (const [l, o] of Object.entries(LOOK_LAYERS)) assert.ok(o.includes(k[l]), `${l}: an option id`);
  const seen = new Set(Array.from({ length: 300 }, (_, i) => rollLook('d' + i, 0).headwear));
  assert.equal(seen.size, LOOK_LAYERS.headwear.length, 'every option comes up');
});

test('every colour is one of the 32; the icon is 16 x 16, the figure the full body; one rect per same-colour run per row; crisp; a 1 px outline', () => {
  for (let i = 0; i < 60; i++) {
    const k = rollLook('dwarf-' + i, i % 3);
    for (const [s, w, h] of [[iconSvg(k), 16, 16], [figureSvg(k), 32, 42]]) {
      assert.deepEqual(size(s), [w, h]); assert.match(s, /shape-rendering="crispEdges"/);
      const rs = rects(s);
      assert.equal(rs.length, (s.match(/<rect /g) || []).length, 'every rect parsed');
      for (const r of rs) { assert.ok(HEX.includes(r.fill), `${r.fill} is a palette colour`); assert.equal(r.h, 1, 'one row'); }
      for (const a of rs) assert.ok(!rs.some(b => b.y === a.y && b.x === a.x + a.w && b.fill === a.fill), 'two touching rects of one colour would be one run');
      const g = gridOf(s), at = (x, y) => g[y]?.[x] ?? null;
      // the outline: a painted pixel that is not void touches only painted pixels (the icon is cut at its bottom edge, the bust)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y][x] && g[y][x] !== VOID)
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!(h === 16 && y + dy === 16)) assert.ok(at(x + dx, y + dy), `${w}x${h} ${x},${y} is ringed`);
    }
  }
  const legs = gridOf(figureSvg(ALL)).slice(36).flat().filter(Boolean).length, bust = gridOf(iconSvg(ALL)).length;
  assert.ok(legs > 0 && bust === 16, 'boots in the figure, a bust in the icon');
});

test('every option has art: changing one layer changes the icon (its layers) or the figure (the body)', () => {
  const base = { ...ALL, headwear: 'none', hairstyle: 'crop', beard: 'short', moustache: 'none', extra: 'none', armour: 'none', tool: 'none' };
  const FIG = ['armour', 'belt', 'boots', 'tool'];
  for (const [l, o] of Object.entries(LOOK_LAYERS)) {
    const draw = FIG.includes(l) ? figureSvg : iconSvg, pics = o.map(v => draw({ ...base, [l]: v }));
    assert.equal(new Set(pics).size, o.length, `${l}: ${o.length} different pictures`);
  }
});

test('aria-hidden on the icon beside a name; the figure is an image with the name only when it has one', () => {
  const k = rollLook('a', 0);
  assert.match(iconSvg(k), /aria-hidden="true"/); assert.doesNotMatch(iconSvg(k), /role=/);
  assert.match(figureSvg(k), /aria-hidden="true"/);
  assert.match(figureSvg(k, 'Halur "Ember" <x>'), /role="img" aria-label="Halur &#34;Ember&#34; &#60;x&#62;"/);
});

test('the hire rule over a 12-dwarf crew: each new dwarf differs from every active one in 3 icon layers, headwear or hair colour among them', () => {
  const t = mkTmp('meta-look-'), state = path.join(t, 'state', 'demo');
  fs.mkdirSync(state, { recursive: true });
  const ids = withCrew(state, c => Array.from({ length: 12 }, () => c.hire()), { home: 'look', seen: new Set() });
  const d = crewState(fs.readFileSync(crewFile(state), 'utf8').trim().split('\n').map(l => JSON.parse(l))).dwarves;
  const ICON = ['skin', 'face', 'hair', 'hairstyle', 'beard', 'moustache', 'headwear', 'extra'];
  for (let i = 0; i < ids.length; i++) for (let j = 0; j < i; j++) {
    const a = d[ids[i]].look.config, b = d[ids[j]].look.config;
    assert.ok(ICON.filter(l => a[l] !== b[l]).length >= 3 && (a.headwear !== b.headwear || a.hair !== b.hair), `${ids[i]} vs ${ids[j]}`);
  }
  for (const id of ids) assert.deepEqual(d[id].look, hireLook(id, ids.slice(0, ids.indexOf(id)).map(x => d[x].look.config)), 'the stored look is the hire rule\'s');
});

test('norn crew look: re-roll increments roll, pick sets one layer, back returns; each a look event with the full config and the previous one', () => {
  const t = mkTmp('meta-look-'), state = path.join(t, 'state', 'demo'), env = { META_STATE: state };
  fs.mkdirSync(state, { recursive: true });
  const id = withCrew(state, c => c.hire(), { home: 'look', seen: new Set() });
  const events = () => fs.readFileSync(crewFile(state), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const looks = () => events().filter(e => e.ev === 'look'), cur = () => crewState(events()).dwarves[id];
  const first = cur().look;
  let r = norn(['crew', 'look', id, '--reroll', '--as', 'owner'], env);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /^DEC-\d+: re-roll .* \(roll \d+\)$/);
  let e = looks().at(-1);
  assert.equal(e.data.roll, first.roll + 1); assert.deepEqual(e.data.config, rollLook(id, first.roll + 1)); assert.deepEqual(e.data.prev, first);
  assert.equal(e.data.act, 'reroll'); assert.match(e.data.dec, /^DEC-/);
  const other = LOOK_LAYERS.headwear.find(v => v !== e.data.config.headwear);
  r = norn(['crew', 'look', id, '--pick', `headwear=${other}`, '--as', 'owner'], env);
  assert.equal(r.code, 0, r.err);
  const rolled = e.data; e = looks().at(-1);
  assert.deepEqual(e.data.config, { ...rolled.config, headwear: other }, 'one layer set, the rest kept'); assert.equal(e.data.roll, rolled.roll);
  assert.deepEqual(e.data.prev, { roll: rolled.roll, config: rolled.config });
  r = norn(['crew', 'look', id, '--back', '--as', 'owner'], env);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(cur().look, { roll: rolled.roll, config: rolled.config }, 'back to the look before');
  assert.match(norn(['crew', 'show', id], env).out, new RegExp(`look roll ${rolled.roll}: `));
  const n = looks().length;
  for (const [args, re] of [[['--pick', 'hat=crown'], /a layer of skin/], [['--pick', 'headwear=fez'], /headwear has none \| hood/], [[], /one of --reroll/],
    [['--reroll', '--back'], /one of --reroll/]]) {
    r = norn(['crew', 'look', id, ...args, '--as', 'owner'], env);
    assert.equal(r.code, 2, args.join(' ')); assert.match(r.err, re);
  }
  r = norn(['crew', 'look', 'nobody', '--reroll', '--as', 'owner'], env);
  assert.notEqual(r.code, 0); assert.match(r.err, /no dwarf "nobody"/);
  assert.equal(looks().length, n, 'a refusal writes nothing');
});

// DWARVES S3b: the icon beside every dwarf name on the pages - a row's dwarf carries its stored look (records.mjs dwarf_look -> crew.mjs
// dwarfOf), cells.mjs dwarfName draws it on a tile before the name; the browser loads it through files.mjs's NORN list
test('dwarfName draws the stored look on a tile before the name, aria-hidden; no look, no icon - the name as before', () => {
  const look = rollLook('brakdun', 0), html = dwarfName({ id: 'brakdun', name: 'Brakdun <Stonebeard>', look });
  assert.equal(html, ` <a class="aname" href="?tab=dwarves&amp;dwarf=brakdun" data-dwarf="brakdun"><span class="dwarf-tile" aria-hidden="true">${iconSvg(look)}</span>Brakdun &lt;Stonebeard&gt;</a>`);
  assert.equal(dwarfName({ id: 'dori', name: 'Dori' }), ' <a class="aname" href="?tab=dwarves&amp;dwarf=dori" data-dwarf="dori">Dori</a>', 'another home\'s run: no look, no tile');
  assert.equal(runWho({ id: 'brakdun', name: 'B', look }), dwarfName({ id: 'brakdun', name: 'B', look }), 'runWho draws it too');
  assert.equal(dwarfName(null), '');
});

test('the browser gets the icon: /norn/dwarf.mjs and what it imports are served (a 404 would stop every page that loads cells.mjs)', async () => {
  const route = filesRoutes({ o: {}, fail: (status, m) => Object.assign(new Error(m), { status }) }).routes['GET /norn/*'];
  const get = async rest => { let out = null; await route({ rest, send: (code, body, type) => { out = { code, body, type }; } }); return out; };
  const src = f => fs.readFileSync(path.join(DASH, f), 'utf8'), rel = s => [...s.matchAll(/from '\.\/(?:norn\/)?([a-z]+\.mjs)'/g)].map(m => m[1]);
  assert.ok(src('cells.mjs').includes("from './norn/dwarf.mjs'"), 'cells.mjs draws with dwarf.mjs');
  for (const f of ['dwarf.mjs', ...rel(src('norn/dwarf.mjs'))]) {
    const r = await get(f);
    assert.equal(r.code, 200, f); assert.match(r.type, /^text\/javascript/); assert.equal(r.body, src(path.join('norn', f)));
  }
});

test('the tile: --soft fill, --line edge, 16 art px at k1 whole device px (k1 by resolution: 1, 2 from 1.5dppx, 3 from 2.5dppx)', () => {
  const css = fs.readFileSync(path.join(DASH, 'css', 'base.css'), 'utf8');
  const rule = css.match(/\.dwarf-tile\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rule, /background:var\(--soft\)/); assert.match(rule, /border:var\(--d1\) solid var\(--line\)/); assert.match(rule, /box-sizing:content-box/);
  assert.match(rule, /width:calc\(16 \* var\(--d1\)\)/); assert.match(rule, /height:calc\(16 \* var\(--d1\)\)/); assert.doesNotMatch(rule, /--[a-z]+:/, 'no custom property: the palette lock reads it as a colour');
  assert.match(css, /@media \(min-resolution:1\.5dppx\)\{\.dwarf-tile\{width:calc\(32 \* var\(--d1\)\);height:calc\(32 \* var\(--d1\)\)\}\}/);
  assert.match(css, /@media \(min-resolution:2\.5dppx\)\{\.dwarf-tile\{width:calc\(48 \* var\(--d1\)\);height:calc\(48 \* var\(--d1\)\)\}\}/);
});
