// header-agents S5 (SPEC-header-agents section 10, form D, DEC-a-813): the header's Workers box - the totals line, the combobox row
// and the open list drawn from /api/strip's `headcount`, and the combobox keys as one pure step. Pure: a hand-built headcount (three
// projects as the drawing: hemline paused with its queue, prism at work, coreengine at its max; home b stale), then twelve; no page, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { workersBox, workersList, listKey, listOpts, homesOf, syncedArea, ageShort, homePanel, allPanel, panelKey } from '../engine/dash/widgets.mjs';
import { dashCss } from './helpers/dash-css.mjs';

const AT = '2026-12-01T12:00:00.000Z', NOW = Date.parse(AT), ago = m => new Date(Date.parse(AT) - m * 60e3).toISOString();
const row = (project, x = {}) => ({ project, workers: 0, merge: 0, codex: 0, own: 0, queued: 0, held: 0, pause: null, reserve: 1, ceiling: null, checkin: 0, helpers: 0, ...x });
const ZERO = { workers: 0, merge: 0, codex: 0, own: 0 };
const homeB = (x = {}) => ({ home: 'b', name: 'laptop', running: { ...ZERO, workers: 2 }, queued: 1, by_project: [], polled_at: ago(42), fetched_at: null, fetch_error: null, stale: true, caps: null, ...x });
const hc = (projects, x = {}) => {
  const sum = k => projects.reduce((a, r) => a + r[k], 0);
  return { norn: { workers: { n: sum('workers'), cap: 8 }, merge: { n: sum('merge'), cap: 2 }, codex: { n: sum('codex'), cap: 1 }, own: [], queued: sum('queued'), held: sum('held'), projects },
    homes: [homeB()], unsynced: [], outside: null, ...x };
};
const THREE = [row('hemline', { pause: 'queue', queued: 3, held: 3 }), row('prism', { workers: 5, merge: 1, codex: 1, queued: 2 }), row('coreengine', { workers: 2, ceiling: 2, queued: 1 })];
const ORDER = ['hemline', 'prism', 'coreengine'];
const H = hc(THREE);
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const rowOf = html => html.match(/<button[^>]*id="wk-row"[\s\S]*?<\/button>/)[0];

test('busy: the picked project at work - harness-agnostic workers with cells, merge, queue; the totals line every project', () => {
  const html = workersBox(H, { now: NOW, project: 'prism', order: ORDER }), r = rowOf(html);
  assert.match(html, /<fieldset class="wkbox" id="workers"><legend>Workers<\/legend>/);
  assert.match(r, /class="wmk running"/);
  assert.equal((r.match(/<i class="use claude"><\/i>/g) || []).length, 5, 'five Claude-colored slots');
  assert.equal((r.match(/<i class="use codex"><\/i>/g) || []).length, 1, 'one Codex-colored slot');
  assert.match(text(r), /prism 6\/9 merge 1 queue 2/, 'combined workers over combined caps (no hardcoded Codex column)');
  assert.equal((r.match(/<i(?: class="use [a-z]+")?><\/i>/g) || []).length, 9, 'one cell per slot');
  assert.doesNotMatch(r, /wtag/, 'neither paused nor at its max');
  const tot = html.match(/<div class="wktot"[\s\S]*?<\/div>/)[0];
  assert.match(text(tot), /^Total 8\/9 merge 1\/2 queue 6$/);
  assert.match(tot, /title="Total: every project on this computer: 7 of 8 workers, 1 of 2 merge, 1 of 1 Codex; 6 queued:/);
  assert.match(r, /role="combobox" aria-haspopup="listbox" aria-controls="wk-list" aria-expanded="false"/);
  assert.doesNotMatch(html, /id="wk-list"/, 'closed: no list drawn');
  assert.doesNotMatch(html, /not counted/, '"not counted" is gone from the page');
});

test('idle: a project with nothing running reads idle, no cell used, its numbers 0', () => {
  const h = hc([row('prism'), row('kestrel', { workers: 1 })]), r = rowOf(workersBox(h, { now: NOW, project: 'prism', order: ['prism', 'kestrel'] }));
  assert.match(r, /class="wmk idle"/); assert.doesNotMatch(r, /wmk (running|parked)/);
  assert.doesNotMatch(r, /class="use\b/);
  assert.match(text(r), /prism 0\/9 merge 0 queue 0/);
});

test('at its max with home b stale: workers as n/max in the warn colour, a max tag; home b\'s line keeps its counts, a stale tag with their age and why', () => {
  const html = workersBox(H, { now: NOW, project: 'coreengine', order: ORDER }), r = rowOf(html);
  assert.match(r, /<b class="mono wold">2\/2<\/b><span class="wtag">max<\/span>/);
  assert.match(r, /aria-label="Project coreengine: 2 workers of its max 2 \(at its max\), merge 0, 1 queued"/);
  const line = html.match(/<button type="button" class="wsh[\s\S]*?<\/button>/)[0];
  assert.match(line, /^<button type="button" class="wsh stale" data-home="b"/); assert.match(line, /laptop/); assert.match(line, /class="wmk running"/);
  assert.match(line, /<span class="wtag" title="laptop has not published for 42 min">stale 42m<\/span><\/button>$/);
  assert.match(line, /title="laptop: 2 running, 1 queued; as of 42m ago - stale: laptop has not published for 42 min - click to open laptop&#39;s panel"/);
  const [b] = homesOf(H, { now: NOW }); assert.equal(b.stale, true); assert.equal(b.age, '42m');
  const fresh = hc(THREE, { homes: [homeB({ stale: false, polled_at: ago(3) })] });
  assert.equal(homesOf(fresh, { now: NOW })[0].why, null); assert.match(workersList(fresh, { now: NOW, order: ORDER }), /<span class="nm">laptop<\/span><span class="mute">seen 3m ago<\/span>/);
  assert.match(homesOf(hc(THREE, { homes: [homeB({ fetch_error: 'HTTP 502' })] }), { now: NOW })[0].why, /the last fetch failed: HTTP 502/);
  // 24 December: "0 queued" stood over a home whose queue still held four runs this one had taken over
  const four = hc(THREE, { homes: [homeB({ taken: 4 })] });
  assert.match(workersBox(four, { now: NOW, project: 'coreengine', order: ORDER }), /title="laptop: 2 running, 1 queued \(4 more, taken over here\); as of /);
  assert.match(homePanel(four, 'b', { now: NOW }), /<b>laptop<\/b><span class="mute">2 running, 1 queued \(4 more, taken over here\)<\/span>/, 'and in its panel');
});

// header-agents S7 (RM-a-100 stage 1): every project row reads n/max with one cell per slot - max = the project's own max (ceiling), else
// the machine cap; with neither the bare count. Also at 0 (0/8). The max tag only at the max; the aria words and the tooltips the same numbers.
test('n/max on every row: 0 workers reads 0/max; no project max = the machine cap; no cap at all = the bare count; one cell per slot', () => {
  const cellsOf = s => [(s.match(/<i(?: class="use [a-z]+")?><\/i>/g) || []).length, (s.match(/<i class="use [a-z]+"><\/i>/g) || []).length];
  const h = hc([row('prism'), row('kestrel', { workers: 1, ceiling: 3 }), row('sappers', { workers: 3 })]), order = ['prism', 'kestrel', 'sappers'];
  // the closed box's picked row
  const zero = rowOf(workersBox(h, { now: NOW, project: 'prism', order }));
  assert.match(text(zero), /^prism 0\/9 merge 0 queue 0$/, '0 workers, no own max: 0 over the combined machine cap');
  assert.deepEqual(cellsOf(zero), [9, 0], 'nine cells, none used');
  assert.match(zero, /aria-label="Project prism: 0 workers of the machine cap 9, merge 0/);
  const own = rowOf(workersBox(h, { now: NOW, project: 'kestrel', order }));
  assert.match(text(own), /^kestrel 1\/3 merge/, 'its own max wins over the machine cap'); assert.deepEqual(cellsOf(own), [3, 1]);
  assert.doesNotMatch(own, /wtag|wold/, 'below its max: no max tag, no warn colour');
  assert.match(own, /aria-label="Project kestrel: 1 workers of its max 3, merge/);
  const none = hc([row('prism'), row('sappers', { workers: 3 })]); none.norn.workers.cap = null;
  const bare = rowOf(workersBox(none, { now: NOW, project: 'sappers', order: ['prism', 'sappers'] }));
  assert.match(text(bare), /^sappers 3 merge/, 'no cap at all: the bare count'); assert.deepEqual(cellsOf(bare), [3, 3]);
  assert.match(text(rowOf(workersBox(none, { now: NOW, project: 'prism', order: ['prism', 'sappers'] }))), /^prism 0 merge/);
  const at = rowOf(workersBox(H, { now: NOW, project: 'coreengine', order: ORDER }));
  assert.deepEqual(cellsOf(at), [2, 2], 'at its max: its cells too'); assert.equal((at.match(/wtag">max/g) || []).length, 1);
  // every row of the open list, the tooltip the same numbers
  const list = workersList(h, { now: NOW, project: 'prism', order }), opt = name => list.match(new RegExp(`<div class="lr[^"]*" role="option"[^>]*data-pick="${name}"[\\s\\S]*?(?=<div class="lr|</div><div class="wnote|</div><div class="wsyncl|</div><div class="wsum)`))[0];
  assert.match(text(opt('prism')), /^prism 0\/9 0 0$/); assert.deepEqual(cellsOf(opt('prism')), [9, 0]); assert.match(opt('prism'), /title="prism: 0 of 8 workers"/);
  assert.match(text(opt('kestrel')), /^kestrel 1\/3 0 0 Claude$/); assert.deepEqual(cellsOf(opt('kestrel')), [3, 1]); assert.match(opt('kestrel'), /title="kestrel: 1 of 3 workers"/);
  assert.match(text(opt('sappers')), /^sappers 3\/9 0 0 Claude ×3$/); assert.deepEqual(cellsOf(opt('sappers')), [9, 3]);
  assert.doesNotMatch(list, /wtag">max/, 'nobody at its max: no max tag');
  const bl = workersList(none, { now: NOW, order: ['prism', 'sappers'] });
  assert.match(text(bl), /prism 0 0 0 sappers 3 0 0 Claude ×3/, 'no cap at all: bare counts'); assert.match(bl, /title="sappers: 3 workers"/);
});

test('Total picked: the row counts the projects, those working and those paused', () => {
  const r = rowOf(workersBox(H, { now: NOW, project: 'all', order: ORDER }));
  assert.match(text(r), /^Total 3 projects · 2 working · 1 paused$/);
  assert.match(r, /aria-label="Total: all 3 projects, 2 working, 1 paused"/);
  assert.match(text(rowOf(workersBox(hc([row('a'), row('b')]), { project: 'all', order: ['a', 'b'] }))), /^Total 2 projects · 0 working$/, 'none paused: no paused count');
  assert.match(text(rowOf(workersBox(H, { now: NOW, project: 'all', order: ORDER, label: 'Norn' }))), /^Norn 3 projects/, 'the label is a parameter');
});

test('a paused project: the parked mark and a paused tag, even with an empty queue; each mode its words', () => {
  const h = hc([row('hemline', { pause: 'queue' }), row('prism', { workers: 1 })]);
  const r = rowOf(workersBox(h, { now: NOW, project: 'hemline', order: ['hemline', 'prism'] }));
  assert.match(r, /class="wmk parked" role="img" aria-label="queue held"/); assert.match(r, /<span class="wtag">paused<\/span>/);
  assert.match(r, /aria-label="Project hemline, queue held: 0 workers/);
  for (const [mode, words] of [['checkins', 'check-ins paused'], ['all', 'everything paused']])
    assert.match(rowOf(workersBox(hc([row('x', { pause: mode })]), { project: 'x', order: ['x'] })), new RegExp(`aria-label="${words}"`));
  // another project picked: the paused one reads paused in the list
  const list = workersList(h, { now: NOW, project: 'prism', order: ['hemline', 'prism'], active: 1 });
  const hemline = list.match(/<div class="lr[^"]*" role="option"[^>]*data-pick="hemline"[\s\S]*?<\/div>/)[0];
  assert.match(hemline, /wmk parked/); assert.match(hemline, /wtag">paused/); assert.match(hemline, /title="hemline \(queue held\): 0 of 8 workers"/, 'its tooltip the row\'s 0/8 in words');
});

test('the open list: head, Total, the projects in the given order, home b and what it covers, the foot; options with ids and the active one', () => {
  const list = workersList(H, { now: NOW, project: 'prism', order: ORDER, active: 2 });
  assert.match(list, /id="wk-list" role="listbox"/); assert.doesNotMatch(list, /wklist long/);
  const picks = [...list.matchAll(/data-pick="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(picks, ['all', 'hemline', 'prism', 'coreengine', '+add', '+cap']);
  assert.deepEqual(listOpts(ORDER).map(o => o.id), picks, 'the options the keys walk are the ones drawn');
  assert.match(list, /id="wk-opt-2" data-pick="prism" aria-selected="true"/);
  assert.match(list, /class="lr act" role="option" id="wk-opt-2"/);
  assert.equal((list.match(/ act"/g) || []).length, 1);
  assert.match(text(list), /Total all 3 projects 8\/9 1\/2 6 Claude 7\/8 Codex 1\/1/);
  assert.match(list, /<span class="nm">laptop<\/span><span class="wtag"[^>]*>stale 42m<\/span><\/span>/, 'a phone has 158 px for the name and this: "seen 42m ago" and a tag cut the name');
  assert.match(text(list), /Laptop has not published for 42 min: the last known numbers\. Its work on every project\./);
  assert.match(text(workersList(hc(THREE, { unsynced: ['hemline'] }), { now: NOW, order: ORDER })), /Its work on prism, coreengine only: hemline is not synced\./);
  assert.match(text(list), /\+ Add a project Capacity settings$/);
  const box = workersBox(H, { now: NOW, project: 'prism', order: ORDER, open: true, active: 2 });
  assert.match(box, /aria-expanded="true" aria-activedescendant="wk-opt-2"/); assert.match(box, /id="wk-list"/);
  assert.doesNotMatch(workersList(hc([row('solo')]), { order: ['solo'] }), /data-pick="all"/, 'one project: no Total, as the picker had it');
});

test('12 projects: in the given order, never sorted; the list is long (its rows scroll inside)', () => {
  const names = ['zeta', 'alpha', 'prism', 'mike', 'beta', 'kilo', 'echo', 'yankee', 'delta', 'golf', 'hotel', 'charlie'];
  const h = hc(names.map((n, i) => row(n, { workers: i % 3 })));
  const list = workersList(h, { now: NOW, project: 'all', order: names, active: 0 });
  assert.match(list, /class="wklist long"/);
  const scr = list.match(/<div class="scr"[\s\S]*?(?=<div class="wfoot">|<div class="lr fix info")/)[0];
  assert.deepEqual([...scr.matchAll(/data-pick="([^"]+)"/g)].map(m => m[1]), names);
  assert.doesNotMatch(workersList(H, { now: NOW, order: ORDER }), /wklist long/, 'eight or fewer: no scroll');
  assert.match(text(rowOf(workersBox(h, { now: NOW, project: 'all', order: names }))), /^Total 12 projects · 8 working$/);
});

test('unknown forms: no headcount yet, a project absent from the count, home b\'s age not known - a mute ? with its reason; a long name cut', () => {
  const none = workersBox(null, { project: 'prism', order: ORDER });
  assert.equal((none.match(/class="mono wq"/g) || []).length, 6, 'three on the totals line, three on the row');
  assert.match(none, /class="mono wq" title="not counted yet: the dashboard waits for its first count">\?/);
  assert.match(none, /class="wktot" title="Total: not counted yet/);
  assert.match(text(rowOf(workersBox(null, { project: 'all', order: ORDER }))), /^Total 3 projects$/);
  let early = ''; assert.doesNotThrow(() => { early = workersList(null, { project: 'prism', order: ORDER }); }, 'the list opened while the first strip answer is still on its way');
  assert.equal((early.match(/class="mono wq" title="not counted yet: the dashboard waits for its first count">/g) || []).length, 12, 'Total and the three projects, three marks each');
  const absent = rowOf(workersBox(H, { now: NOW, project: 'kestrel', order: [...ORDER, 'kestrel'] }));
  assert.match(absent, /class="mono wq" title="kestrel is not in the last count yet">\?/);
  assert.match(workersList(H, { now: NOW, order: [...ORDER, 'kestrel'] }), /data-pick="kestrel"[\s\S]*?title="kestrel is not in the last count yet">\?/);
  const noAge = workersBox(hc(THREE, { homes: [homeB({ polled_at: null, stale: false })] }), { project: 'prism', order: ORDER });
  assert.match(noAge, /class="wsh"[\s\S]*?class="mono wq" title="laptop&#39;s heartbeat is not known \(an older Norn there\)[^"]*">\?/);
  assert.match(text(rowOf(workersBox(H, { now: NOW, project: null, order: [] }))), /^no project yet$/);
  const empty = workersBox(null, { project: null, order: [], open: true });   // an install without a project: no count is on its way
  assert.doesNotMatch(empty, /waits for its first count/); assert.match(empty, /title="Total: not counted: no project yet"/); assert.match(text(empty), /outside Norn: not counted: no project yet/);
  assert.match(rowOf(workersBox(hc([row('averyveryverylongname')]), { project: 'averyveryverylongname', order: ['averyveryverylongname'] })), /<span class="nm">averyveryve…<\/span>/);
  assert.deepEqual([ageShort(90e3), ageShort(96 * 60e3), ageShort(3 * 86400e3)], ['1m', '1h36', '3d']);
});

test('keys: closed, Enter / Space / Alt+Down open on the picked option; other keys leave it shut', () => {
  const s = { open: false, active: -1, pick: 'prism', query: '', at: 0, opts: listOpts(ORDER) };
  for (const k of [{ key: 'Enter' }, { key: ' ' }, { key: 'ArrowDown', alt: true }]) {
    const o = listKey(s, k); assert.equal(o.open, true, k.key); assert.equal(o.active, 2); assert.equal(o.chose, null);
  }
  assert.equal(listKey(s, { key: 'ArrowDown' }), s); assert.equal(listKey(s, { key: 'a' }), s); assert.equal(listKey(s, { key: 'Escape' }), s);
  assert.equal(listKey({ ...s, pick: null }, { key: 'Enter' }).active, 0, 'nothing picked: the first option');
});

test('keys: open, Up / Down clamp, Home / End, Enter and Space pick with the focus back, Esc closes with the focus back, Tab closes', () => {
  const opts = listOpts(ORDER), s = { open: true, active: 0, pick: 'prism', query: '', at: 0, opts };
  assert.equal(listKey(s, { key: 'ArrowUp' }).active, 0);
  assert.equal(listKey(s, { key: 'ArrowDown' }).active, 1);
  assert.equal(listKey({ ...s, active: opts.length - 1 }, { key: 'ArrowDown' }).active, opts.length - 1);
  assert.equal(listKey({ ...s, active: 3 }, { key: 'Home' }).active, 0);
  assert.equal(listKey(s, { key: 'End' }).active, opts.length - 1);
  for (const key of ['Enter', ' ']) assert.deepEqual((({ open, chose, focus }) => ({ open, chose, focus }))(listKey({ ...s, active: 3 }, { key })), { open: false, chose: 'coreengine', focus: true });
  assert.deepEqual((({ open, chose, focus }) => ({ open, chose, focus }))(listKey({ ...s, active: 3 }, { key: 'Escape' })), { open: false, chose: null, focus: true });
  assert.deepEqual((({ open, chose, focus }) => ({ open, chose, focus }))(listKey({ ...s, active: 3 }, { key: 'Tab' })), { open: false, chose: null, focus: false });
  assert.equal(listKey({ ...s, active: opts.length - 2 }, { key: 'Enter' }).chose, '+add');
  assert.equal(listKey(s, { key: 'x', ctrl: true }), s, 'a shortcut is no type-ahead');
});

test('keys: type-ahead jumps to the next label starting with the typed letters; 700 ms without a key starts a new word', () => {
  const opts = listOpts(['alpha', 'node', 'nova', 'kestrel']), s = { open: true, active: 0, pick: null, query: '', at: 0, opts };
  let o = listKey(s, { key: 'n', now: 1000 }); assert.equal(opts[o.active].id, 'node');
  o = listKey(o, { key: 'o', now: 1200 }); assert.equal(opts[o.active].id, 'node', '"no" stays on node');
  o = listKey(o, { key: 'v', now: 1400 }); assert.equal(opts[o.active].id, 'nova', '"nov" moves on');
  o = listKey(o, { key: 'n', now: 1500 }); assert.equal(o.query, 'novn'); assert.equal(opts[o.active].id, 'nova', 'no match: stays');
  o = listKey(o, { key: 'n', now: 2300 }); assert.equal(o.query, 'n'); assert.equal(opts[o.active].id, 'node', 'after 700 ms a new word, the next n wraps');
  o = listKey(o, { key: 'N', now: 2400 }); assert.equal(o.query, 'nn');
  assert.equal(opts[listKey({ ...s, active: 0 }, { key: 't', now: 0 }).active].id, 'all', 'Total is an option by its label');
});

test('390 px and between: the phone block gives the box its own full-width row, drops merge and Codex from the closed lines, opens the list as a bottom sheet of 44 px rows', () => {
  const css = dashCss(), phone = css.slice(css.indexOf('header-agents S5: the Workers box takes a header row of its own'));
  assert.ok(phone.length < css.length, 'the phone rules are there');
  assert.match(phone, /\.wkbox\{order:9;flex:1 1 100%/); assert.match(phone, /\.wkbox \.px\{display:none\}/); assert.match(phone, /\.wkrow\{min-height:44px\}/);
  assert.match(phone, /\.wklist\{position:fixed;left:0;right:0;top:auto;bottom:58px;[^}]*width:auto/, 'the sheet sits above the 58 px page bar');
  assert.match(phone, /\.lr\{[^}]*min-height:44px\}/);
  assert.match(phone, /\.lr\.fix:not\(\.info\) \.who>\.mute\{display:none\}/, 'Total keeps its name, not "all n projects"');
  // between phone and 1440: merge and Codex leave the closed lines below 1280 px; below 1100 px the header wraps rather than scroll sideways
  assert.match(css, /@media \(max-width:1279px\)\{\.wkbox \.px\{display:none\}\}@media \(max-width:1099px\)\{header\{flex-wrap:wrap\}\}/);
  assert.match(css, /\.ckbox button\{white-space:nowrap;flex:none\}/); assert.match(css, /#status\{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
  assert.match(workersBox(H, { now: NOW, project: 'prism', order: ORDER }), /<span class="wst px"><span class="mute">merge<\/span>/, 'merge and Codex carry .px');
  assert.doesNotMatch(css, /#pool|\.pool\b|\.psep|#project\b/, 'the picker and the pool line are gone');
});

// header-agents S8 (DIR-a-105, mock D): the synced sessions inside the Workers box - the sign (sync mark + "Synced sessions"), the two
// first homes (running, the busiest first; then stale; then idle) a line each: n/max of its busiest project, the project and its lane,
// the age; the rest behind "+n more" (amber with "n stale" when a hidden home is stale). The left top row is this home's own name.
const lane = (lane, stage, state = 'running') => ({ lane, stage, state, at: ago(41) });
const pj = (project, workers, max, runs = [], x = {}) => ({ project, running: { ...ZERO, workers }, queued: runs.filter(r => r.state === 'queued').length, max, runs, ...x });
const away = (home, name, by_project, x = {}) => ({ home, name, running: { ...ZERO, workers: by_project.reduce((a, p) => a + p.running.workers, 0) }, queued: by_project.reduce((a, p) => a + p.queued, 0),
  by_project, polled_at: ago(4), fetched_at: null, fetch_error: null, stale: false, caps: { claude: 4, merge: 1, codex: null, at: ago(60) }, ...x });
const syncedOf = html => html.match(/<div class="wsync[\s\S]*?(?=<\/fieldset>|<div class="wklist|<div class="wkpanel|$)/)?.[0] ?? null;
const lines = html => [...syncedOf(html).matchAll(/<button type="button" class="wsh[^"]*" data-home="(\w+)"[\s\S]*?<\/button>/g)].map(m => [m[1], text(m[0])]);
const B1 = away('b', 'laptop', [pj('kestrel', 0, 4), pj('norn', 1, 2, [lane('b/code-use', 'S7'), lane('b/ui-pass', 'S2', 'queued')])]);

test('S8 one other home: the sign, its line - n/max of its busiest project, the project and its lane; the left row is this home\'s name', () => {
  const h = hc(THREE, { homes: [B1], me: { home: 'a', name: 'desk' } }), html = workersBox(h, { now: NOW, project: 'prism', order: ORDER }), s = syncedOf(html);
  assert.match(s, /^<div class="wsync one" role="group" aria-label="Synced sessions, 1 other home: laptop: 1 running, 1 queued; kestrel 0\/4; norn 1\/2: code-use S7, ui-pass S2 \(queued\); as of 4m ago" title="Synced sessions\nlaptop: 1 running/);
  assert.match(text(s.match(/<div class="wsign">[\s\S]*?<\/div>/)[0]), /^⇄ Synced sessions 1$/);
  assert.deepEqual(lines(html), [['b', 'laptop 1/2 norn code-use S7']]);
  assert.equal((s.match(/<i(?: class="use [a-z]+")?><\/i>/g) || []).length, 2, 'one cell per slot of its max');
  assert.equal((s.match(/<i class="use claude"><\/i>/g) || []).length, 1, 'its one worker in the Claude colour');
  assert.ok(html.indexOf('class="wsync') > html.indexOf('id="wk-row"'), 'beside the rows, after the combobox');
  assert.match(text(html.match(/<div class="wktot"[\s\S]*?<\/div>/)[0]), /^desk /, 'the left top row: this home\'s own name under the legend Workers');
  assert.match(text(workersBox(hc(THREE, { homes: [B1], me: { home: 'a', name: null } }), { now: NOW, project: 'prism', order: ORDER }).match(/<div class="wktot"[\s\S]*?<\/div>/)[0]), /^Home a /);
  assert.doesNotMatch(html, /whb/, 'the old home chip is gone');
  const list = workersList(h, { now: NOW, order: ORDER });
  assert.match(text(list.match(/<div class="wsyncl"[\s\S]*?(?=<div class="wsum")/)[0]), /^⇄ Synced sessions laptop seen 4m ago 1\/4 0 1 kestrel idle 0\/4 0 0 norn code-use S7, ui-pass S2 \(queued\) 1\/2 0 1 Its work on every project\.$/,
    'the open list (the phone\'s form): every home, a row per synced project with its n/max and lanes');
});

test('S8 always n/max, also at 0; no caps published = the bare count; idle reads idle, and no age stands beside it: "idle 4m" read as idle for 4 minutes', () => {
  const idle = away('b', 'laptop', [pj('norn', 0, 8)]), none = away('c', null, [pj('norn', 2, null, [lane('c/fix', null)])], { caps: null });
  assert.deepEqual(lines(syncedArea(hc(THREE, { homes: [idle] }), { now: NOW })), [['b', 'laptop 0/8 norn idle']]);
  assert.deepEqual(lines(syncedArea(hc(THREE, { homes: [none] }), { now: NOW })), [['c', 'Home c 2 norn fix']]);
});

test('S8 two and three other homes: the busiest first, then stale, then idle; the rest behind +n more, amber with how many are stale', () => {
  const busy = away('d', 'tower', [pj('norn', 3, 4, [lane('d/a', 'S1')])]), one = B1, idle = away('c', 'mini', [pj('norn', 0, 4)]);
  const late = away('e', 'old', [pj('norn', 0, 4)], { stale: true, polled_at: ago(50) });
  assert.deepEqual(homesOf(hc(THREE, { homes: [one, idle, busy, late] }), { now: NOW }).map(b => b.home), ['d', 'b', 'e', 'c'], 'running (busiest first), stale, idle');
  const two = syncedArea(hc(THREE, { homes: [idle, one] }), { now: NOW });
  assert.deepEqual(lines(two).map(([h]) => h), ['b', 'c']); assert.match(two, /^<div class="wsync"/); assert.doesNotMatch(two, /more</);
  const three = syncedArea(hc(THREE, { homes: [idle, busy, one] }), { now: NOW });
  assert.deepEqual(lines(three).map(([h]) => h), ['d', 'b']);
  assert.match(three, /<button type="button" class="wsmore" data-all="1" aria-haspopup="dialog" aria-expanded="false" title="mini: 0 running, 0 queued; norn 0\/4; as of 4m ago - click to see every synced session">\+1 more<\/button>/);
  assert.match(text(three.match(/<div class="wsign">[\s\S]*?<\/div>/)[0]), /^⇄ Synced sessions 3 \+1 more$/);
  const hidStale = syncedArea(hc(THREE, { homes: [idle, busy, one, late] }), { now: NOW });
  assert.deepEqual(lines(hidStale).map(([h]) => h), ['d', 'b']);
  assert.match(hidStale, /<button type="button" class="wsmore wold" data-all="1"[^>]*>\+2 more · 1 stale<\/button>/, 'a hidden home is stale: amber, said');
  assert.match(hidStale, /<button type="button" class="mono wsc late" data-all="1"[^>]*>4<\/button>/, 'the fold\'s count: amber when a home is stale'); assert.match(two, /<button type="button" class="mono wsc" data-all="1"[^>]*>2<\/button>/);
  assert.match(three, /title="Synced sessions\ntower: 3 running/, 'the area\'s tooltip names every home (the fold shows only the count)');
  const shownStale = syncedArea(hc(THREE, { homes: [late, idle] }), { now: NOW });
  assert.deepEqual(lines(shownStale), [['e', 'old 0/4 norn idle stale 50m'], ['c', 'mini 0/4 norn idle']], 'stale before idle; the stale line says so');
});

// S11 (RM-b-82): the headcount carries no clock (a stamp in it made every /api/strip new, never 304); the page passes the time of the strip answer
test('the Workers box ages another home\'s numbers from the clock it is given', () => {
  const h = hc(THREE, { homes: [away('b', 'laptop', [pj('norn', 0, 4)], { polled_at: ago(10) })] }), now = Date.parse(AT);
  assert.equal(homesOf(h, { now })[0].age, '10m');
  assert.match(syncedArea(h, { now }), /norn 0\/4; as of 10m ago - click/); assert.match(workersBox(h, { project: 'prism', order: ORDER, now }), /norn 0\/4; as of 10m ago - click/);
  assert.match(text(workersList(h, { order: ORDER, now })), /laptop seen 10m ago/);
  assert.equal(homesOf(h, { now: now + 5 * 60e3 })[0].age, '15m', 'a later clock, an older number');
});

test('S8 no other home: no synced area, the left row stays Total', () => {
  const h = hc(THREE, { homes: [], me: { home: 'a', name: 'desk' } }), html = workersBox(h, { now: NOW, project: 'prism', order: ORDER, open: true });
  assert.equal(syncedArea(h, { now: NOW }), ''); assert.doesNotMatch(html, /wsync|Synced sessions/);
  assert.match(text(html.match(/<div class="wktot"[\s\S]*?<\/div>/)[0]), /^Total /);
});

test('S8 CSS: folded, the area is the sync mark and the count on the box\'s top edge; it leaves the closed box on a phone; palette variables only', () => {
  const css = dashCss();
  assert.match(css, /\.fold \.wsync\{position:absolute;top:-17px;[^}]*\}\s*\.fold \.wsync \.wsh,\.fold \.wsw,\.fold \.wsmore\{display:none\}\.fold \.wsync\.one \.wsc\{display:inline\}\.fold \.wsc\.late\{color:var\(--warn\)\}/);
  assert.match(css, /\.wkbox \.wsync\{display:none\}/);
  assert.doesNotMatch(css, /\.whb\{/, 'the old home chip\'s rule is gone');
  const mine = css.match(/\.wsync\{[^}]*\}|\.wsyncl\{[^}]*\}/g).join('');
  assert.match(mine, /white-space:nowrap/); assert.doesNotMatch(mine, /#[0-9a-f]{3,6}\b|rgba?\(/i, 'palette variables only');
});

// header-agents S9 (RM-a-100, DIR-a-105: "S9 = mock C's panel on click"): a synced home's line, "+n more" and the folded count are buttons; a
// home opens its own panel (a row per synced project, each run under it), "+n more" and the fold open every synced session (a row per home,
// each opening that home's panel). One panel at a time, never with the list; Esc closes it and gives the focus back (panelKey, a pure step).
const roled = (l, role) => ({ ...lane(l, 'S7'), role });
const B2 = away('b', 'laptop', [pj('kestrel', 0, 4), pj('norn', 1, 2, [roled('b/code-use', 'worker'), { ...lane('b/ui-pass', 'S2', 'queued'), role: 'worker', at: ago(3) }])]);
const panelOf = html => html.match(/<div class="wkpanel[\s\S]*(?=<\/fieldset>$)/)?.[0] ?? null;

test('S9 a synced home\'s line carries a button that names its home and says it opens its panel', () => {
  const h = hc(THREE, { homes: [B2] }), html = workersBox(h, { now: NOW, project: 'prism', order: ORDER });
  assert.match(syncedOf(html), /<button type="button" class="wsh" data-home="b" aria-haspopup="dialog" aria-expanded="false" title="laptop: 1 running, 1 queued; [^"]* - click to open laptop&#39;s panel">/);
  assert.equal(panelOf(html), null, 'closed: no panel');
  const open = workersBox(h, { now: NOW, project: 'prism', order: ORDER, panel: 'b' });
  assert.match(syncedOf(open), /data-home="b" aria-haspopup="dialog" aria-expanded="true"/, 'its button says the panel is open');
  assert.ok(panelOf(open).startsWith('<div class="wkpanel" id="wk-panel" role="dialog" aria-label="laptop&#39;s synced session" tabindex="-1">'));
  assert.equal(panelOf(workersBox(h, { now: NOW, project: 'prism', order: ORDER, panel: 'zz' })), null, 'a home no longer in the count: no panel');
});

test('S9 homePanel: a row per synced project (n/max), each run under it with lane, stage, state and age, queued ones too; a stale home says why; an idle project reads idle', () => {
  const h = hc(THREE, { homes: [B2] }), p = homePanel(h, 'b', { now: NOW });
  assert.equal(text(p), '⇄ laptop 1 running, 1 queued as of 4m ago × kestrel 0/4 idle norn 1/2 code-use S7 worker 41m ui-pass S2 worker queued 3m');
  assert.match(p, /<button type="button" class="wpx" data-close="1" aria-label="Close">×<\/button>/);
  assert.equal((p.match(/<i(?: class="use [a-z]+")?><\/i>/g) || []).length, 6, 'each project\'s slots: 4 + 2');
  const roles = homePanel(hc(THREE, { homes: [away('b', 'laptop', [pj('norn', 2, 4, [roled('b/x', 'helper'), { ...lane('b/y', 'MERGE'), role: 'merge' }])])] }), 'b', { now: NOW });
  assert.match(text(roles), /norn 2\/4 x S7 helper 41m y MERGE merge 41m$/, 'its role beside lane and stage');
  const late = away('e', 'old', [pj('norn', 0, 4)], { stale: true, polled_at: ago(50) }), s = homePanel(hc(THREE, { homes: [late] }), 'e', { now: NOW });
  assert.match(s, /<div class="wnote"><span class="wold">Old has not published for 50 min: the last known numbers\.<\/span><\/div>/);
  assert.match(text(s), /^⇄ old 0 running, 0 queued as of 50m ago stale × /);
  assert.match(text(homePanel(hc(THREE, { homes: [away('c', null, [])] }), 'c', { now: NOW })), /× no synced project$/);
  assert.equal(homePanel(hc(THREE, { homes: [B2] }), 'zz', { now: NOW }), '', 'an unknown home: nothing');
});

test('S9 +n more is a button; allPanel lists every other home in homesOf\'s rank, a row each that opens that home\'s panel', () => {
  const busy = away('d', 'tower', [pj('norn', 3, 4, [lane('d/a', 'S1')]), pj('kestrel', 0, 4, [lane('d/k', 'S2', 'queued')])]), idle = away('c', 'mini', [pj('norn', 0, 4)]);
  const late = away('e', 'old', [pj('norn', 0, 4)], { stale: true, polled_at: ago(50) }), h = hc(THREE, { homes: [idle, B2, late, busy] });
  assert.match(syncedArea(h, { now: NOW }), /<button type="button" class="wsmore wold" data-all="1" aria-haspopup="dialog" aria-expanded="false" title="[^"]*">\+2 more · 1 stale<\/button>/);
  assert.match(syncedArea(h, { now: NOW, panel: 'all' }), /class="wsmore wold" data-all="1" aria-haspopup="dialog" aria-expanded="true"/);
  const a = allPanel(h, { now: NOW });
  assert.ok(a.startsWith('<div class="wkpanel all" id="wk-panel" role="dialog" aria-label="Synced sessions, 4 other homes" tabindex="-1">'));
  const rows = [...a.matchAll(/<button type="button" class="wpa[^"]*" data-home="(\w+)"[^>]*>([\s\S]*?)<\/button>/g)].map(m => [m[1], text(m[2])]);
  assert.deepEqual(rows, [['d', 'tower 3/4 norn, kestrel · a S1 seen 4m ago'], ['b', 'laptop 1/4 norn · code-use S7 seen 4m ago'], ['e', 'old 0/4 idle stale 50m'], ['c', 'mini 0/4 idle seen 4m ago']],
    'homesOf\'s rank; n/max = its running of its machine cap; the projects it works on (the busiest first), its lane, the age');
  assert.match(a, /data-home="d" title="tower: 3 running, 1 queued; [^"]* - click to open tower&#39;s panel"/);
  assert.equal(panelOf(workersBox(h, { now: NOW, project: 'prism', order: ORDER, panel: 'all' })), a, 'the box draws it when open');
});

test('S9 the folded count opens allPanel', () => {
  const s = syncedArea(hc(THREE, { homes: [B2] }), { now: NOW });
  assert.match(s, /<button type="button" class="mono wsc" data-all="1" aria-haspopup="dialog" aria-expanded="false" aria-label="1 synced session - open every synced session" title="[^"]*">1<\/button>/);
  assert.match(dashCss(), /\.fold \.wsync\.one \.wsc\{display:inline\}/, 'the fold shows the count, even with one home');
});

test('S9 Esc closes the open panel and gives the focus back to the button that opened it (a pure key step, as listKey)', () => {
  const s = { panel: 'b', from: 'home:b' };
  assert.deepEqual(panelKey(s, { key: 'Escape' }), { panel: null, from: 'home:b', focus: true });
  assert.deepEqual(panelKey(s, { key: 'Tab', last: true }), { panel: null, from: 'home:b', focus: false }, 'Tab past its last button leaves it: closed, the focus moves on');
  assert.deepEqual(panelKey(s, { key: 'Tab', shift: true, first: true }), { panel: null, from: 'home:b', focus: false });
  assert.equal(panelKey(s, { key: 'Tab' }), s, 'Tab inside it: unchanged'); assert.equal(panelKey(s, { key: 'a' }), s);
  const shut = { panel: null, from: null }; assert.equal(panelKey(shut, { key: 'Escape' }), shut, 'nothing open: unchanged');
});

test('S9 at 390 px a home row in the list sheet opens the same panel as a sheet, with no sideways scroll', () => {
  const list = workersList(hc(THREE, { homes: [B2] }), { now: NOW, order: ORDER });
  assert.match(list, /<button type="button" class="lr fix info wsh" data-home="b" aria-haspopup="dialog" title="laptop: [^"]* - click to open laptop&#39;s panel">/);
  const css = dashCss(), phone = css.slice(css.indexOf('header-agents S5: the Workers box takes a header row of its own'));
  assert.match(phone, /\.wkpanel\{position:fixed;left:0;right:0;top:auto;bottom:58px;[^}]*width:auto;[^}]*max-width:100vw/, 'a sheet above the page bar, never wider than the screen');
  const base = css.match(/\.wkpanel\{[^}]*\}/)[0];
  assert.match(base, /position:absolute/); assert.match(base, /white-space:normal/); assert.doesNotMatch(base, /#[0-9a-f]{3,6}\b|rgba?\(/i, 'palette variables only');
  assert.match(css, /\.wpr\{[^}]*overflow-wrap:anywhere/, 'a long lane name wraps, never pushes the sheet wider');
});
