// META-UX-R1 Settings information architecture: categories live in the settings schema (policy.mjs SECTIONS + SECTION_RULES),
// every setting resolves to exactly one existing section (no orphan), search filters rows, and the regrouped UI saves every
// key unchanged (same key, same file, same semantics; DIR-7). Temp dirs only (dash fixture), no real claude / codex.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SECTIONS, sectionOf, settingsFor, settingsView, withDefaults, getPath } from '../engine/lib/policy.mjs';
import { record } from '../engine/lib/records.mjs';
import { renderTab, loadTab, TABS } from '../engine/dash/ui.mjs';
import { matchText, searchText, levelCounts, setHead, settings } from '../engine/dash/pages/settings.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const PV = ['glm', 'kimi'], PROJECTS = ['norn', 'solve-shack'];   // the registered projects: one Capacity row pair each (fair-slots item 8)
const find = (path) => { const [c, s, x] = path; const cat = SECTIONS.find(k => k.id === c); const sub = cat?.subs.find(k => k.id === s);
  return { cat, sub, sub3: x === undefined ? null : sub?.subs?.find(k => k.id === x) }; };

test('grouping is complete: every setting (with and without providers) has one existing category / sub-category home', () => {
  for (const pv of [[], PV]) {
    const rows = settingsFor({ providers: pv, projects: PROJECTS }), keys = new Set();
    for (const s of rows) {
      assert.ok(!keys.has(s.key), 'duplicate key ' + s.key); keys.add(s.key);
      const at = sectionOf(s); assert.ok(Array.isArray(at) && at.length >= 2, 'orphan setting ' + s.key);
      const { cat, sub, sub3 } = find(at);
      assert.ok(cat, `${s.key}: unknown category ${at[0]}`); assert.ok(sub, `${s.key}: unknown sub-category ${at.join('/')}`);
      if (sub.subs) assert.ok(sub3, `${s.key}: sub-category ${at.join('/')} needs a known sub-sub-category`);
      else assert.equal(at.length, 2, `${s.key}: ${at.join('/')} has no sub-sub-categories`);
    }
  }
  // every declared section is used (no empty nav entry), labels + one-line help everywhere
  const used = new Set(settingsFor({ providers: PV, projects: PROJECTS }).map(s => sectionOf(s).slice(0, 2).join('/')));
  for (const c of SECTIONS) {
    assert.ok(c.label && c.help, c.id + ' label / help');
    for (const s of c.subs) { assert.ok(s.label, `${c.id}/${s.id} label`); if (!c.info && !s.pane) assert.ok(used.has(`${c.id}/${s.id}`), `empty section ${c.id}/${s.id}`); }
  }
});

// the texts still sent the reader to Home, Plan, Overview, Usage, Guard and Instructions long after those pages went
test('each page or tab that a setting names, in its words or in its "Read by", is one the dashboard has', () => {
  const pages = [...TABS.map(([, label]) => label), 'Inbox'], all = (x, key) => [[key, x.help], ...(x.subs ?? []).flatMap(s => all(s, `${key}/${s.id}`))];
  const texts = [...SECTIONS.flatMap(c => all(c, c.id)), ...settingsFor({ providers: PV, projects: PROJECTS }).flatMap(s => [s.help, s.recommended, s.cost, ...s.readers].map(t => [s.key, t]))];
  const named = texts.flatMap(([key, t]) => [...String(t ?? '').matchAll(/\bdashboard ((?:[A-Z]\w*(?:, | and )?)+)|((?:[A-Z]\w*(?:, | and ))*[A-Z]\w*) (?:page|tab)s?\b/g)].flatMap(m => (m[1] ?? m[2]).split(/, | and /).filter(Boolean).map(name => [key, name])));
  assert.ok(named.length > 15, 'the texts were read'); assert.deepEqual(named.filter(([, name]) => !pages.includes(name)).map(x => x.join(': ')), []);
});

test('settingsView rows carry their section and the machinery default (modified-from-default marker)', () => {
  const rows = settingsView({ max_codex: 3, policy: { context: { implementer: { no_new_step_k: 170, handoff_k: 200, hard_max_k: 220 } } } }, { providers: PV });
  const by = Object.fromEntries(rows.map(s => [s.key, s]));
  assert.deepEqual(by['policy.context.implementer.handoff_k'].section, ['agents', 'context', 'implementer']);
  assert.equal(by['policy.context.implementer.handoff_k'].default, 300); assert.equal(by['policy.context.implementer.handoff_k'].modified, true);
  assert.equal(by['policy.context.planner.handoff_k'].modified, false);
  assert.equal(by['max_codex'].default, undefined, 'machine key without a machinery default'); assert.equal(by['max_codex'].modified, false);
  assert.equal(by['checkin_max_quiet_min'].default, 60);
  assert.equal(by['max_glm'].default, 1);
});

test('search filters rows by label, key, help, value and @modified; empty query matches all', () => {
  const rows = settingsView({ max_codex: 3, policy: { critical_lanes: ['render'] } }, { providers: PV });
  const hits = q => rows.filter(s => matchText(searchText(s), q, s.modified)).map(s => s.key);   // as the browser filters: data-search + data-mod
  assert.equal(hits('').length, rows.length);
  assert.deepEqual(hits('max_codex'), ['max_codex']);
  assert.ok(hits('hand-off').every(k => /^policy\.(context|sizing)\./.test(k)) && hits('hand-off').length >= 4);   // sizing: measured against the hand-off mark (WORK-SIZING S1)
  assert.ok(hits('HAND-OFF').length === hits('hand-off').length, 'case-insensitive');
  assert.deepEqual(hits('@modified'), ['policy.critical_lanes']);
  assert.deepEqual(hits('@modified critical'), ['policy.critical_lanes']);
  assert.deepEqual(hits('no such setting zzz'), []);
  assert.deepEqual(hits('fallback fable'), ['policy.fallbacks.fable_unavailable'], 'all words must match');
});

const html2controls = html => [...html.matchAll(/<(input|select)\b([^>]*)>/g)].map(m => Object.fromEntries([...m[2].matchAll(/([a-z-]+)="([^"]*)"/g)].map(a => [a[1], a[2]])))
  .filter(a => a['data-key']);
const unesc = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function alternatives(s, cur) {
  if (s.type === 'int' || s.type === 'num') { const st = s.type === 'int' ? 1 : 0.01, c = typeof cur === 'number' ? cur : s.min;
    return [c + st, c - st, s.min, s.max, Math.round((s.min + s.max) / 2)].map(v => Math.round(v * 100) / 100).filter(v => v >= s.min && v <= s.max && v !== cur); }
  if (s.type === 'bool') return [!cur];
  if (s.type === 'enum') return s.options.filter(o => o !== cur);
  if (s.type === 'list') return [['some-lane']];
  if (s.type === 'classes') return [cur.slice(0, -1), cur.slice(1), s.options].filter(v => v.length && JSON.stringify(v) !== JSON.stringify(cur));
  if (s.key === 'reset') return ['2026-11-11T08:00 local'];
  if (s.key === 'calib_time_utc' || /^model_calib\.[a-z]+\.time_utc$/.test(s.key)) return ['2026-11-08T10:00:00Z'];
  if (s.key === 'policy.checkin.merge_agent') return ['runner'];
  if (s.key === 'policy.dod.critique_filter') return ['review-filter.txt'];
  if (s.key === 'policy.slop.voice_reader') return [cur === 'claude' ? 'default' : 'claude', 'claude claude-sonnet-5-5'];
  return [];
}

test('save round-trip: every rendered control keeps its key; changing it writes that key, in its own file, and nothing else', async () => {
  const f = await fixture();
  try {
    const d = await loadTab('settings', 'kestrel', async r => (await f.get(r)).data);
    const html = renderTab('settings', d, { project: 'kestrel' });
    const controls = html2controls(html), byKey = Object.fromEntries(controls.map(c => [c['data-key'], c]));
    assert.equal(controls.length, Object.keys(byKey).length, 'one control per key');
    const editable = d.settings.filter(s => !s.readonly);
    for (const s of d.settings) {
      const c = byKey[s.key]; assert.ok(c, 'rendered control for ' + s.key);
      assert.deepEqual(JSON.parse(unesc(c['data-orig'])), s.value ?? null, s.key + ' data-orig = value'); assert.equal(c['data-type'], s.type, s.key + ' type');
    }
    // each editable key: the first accepted alternative is written to exactly that key path in exactly its scope's file
    let saved = 0;
    for (const s of editable) {
      const g = (await f.get('/api/settings')).data, now = g.settings.find(x => x.key === s.key), cur = now.value;
      const before = { b: JSON.parse(fs.readFileSync(f.budgetFile, 'utf8')), p: JSON.parse(fs.readFileSync(f.pa.file, 'utf8')).policy };
      if (now.type === 'enum' && now.options.length < 2) continue; // one-option enum (checkin / chat executor = claude): nothing to change to
      let r = null, v;
      for (v of alternatives(now, cur)) { r = await f.post('/api/settings', { version: g.version, changes: { [s.key]: v } }); if (r.status === 200) break; }
      assert.equal(r?.status, 200, `${s.key}: no alternative value saved (${r?.data?.error})`);
      const after = { b: JSON.parse(fs.readFileSync(f.budgetFile, 'utf8')), p: JSON.parse(fs.readFileSync(f.pa.file, 'utf8')).policy };
      const full = x => withDefaults({ ...x.b, policy: x.p });
      assert.deepEqual(getPath(full(after), s.key), v, s.key + ' written');
      // drop the key (and parents it leaves empty) so the rest of the merged view can be compared
      const strip = (o, k) => { const c = structuredClone(o), ps = k.split('.'), chain = [c]; for (const p of ps.slice(0, -1)) { const n = chain.at(-1)?.[p]; if (!n) return c; chain.push(n); }
        delete chain.at(-1)[ps.at(-1)]; for (let i = chain.length - 1; i > 0 && !Object.keys(chain[i]).length; i--) delete chain[i - 1][ps[i - 1]]; return c; };
      assert.deepEqual(strip(full(after), s.key), strip(full(before), s.key), s.key + ': nothing else changed');
      const pol = x => withDefaults({ policy: x.p }).policy; // a save may expand the policy defaults into project.json (unchanged semantics)
      if (s.scope === 'machine') assert.deepEqual(pol(after), pol(before), s.key + ': project policy unchanged');
      else assert.deepEqual(after.b, before.b, s.key + ': machine file untouched');
      saved++;
    }
    assert.ok(saved >= 80, 'saved ' + saved);
  } finally { await f.done(); }
});

test('the Settings tab renders categories from the schema: left nav, search box, help per row, modified marker + reset, danger zone', async () => {
  // speed_mode, the two fallbacks, desired_burn_pct_per_h: settings that went, still in the files of a project and a machine of before. A
  // fallback's value names an agent, and the executor dropdowns offer every agent the policy routes to
  const f = await fixture({ project: { policy: { lanes: {}, checkin: { merge_effort: 'high' }, speed_mode: { A: false }, fallbacks: { codex_down: 'gone-implementer', claude_over_guard: 'gone-planner' } } }, budget: { desired_burn_pct_per_h: 0.7 } });
  try {
    const d = await loadTab('settings', 'kestrel', async r => (await f.get(r)).data);
    assert.deepEqual(d.sections.map(c => c.id), SECTIONS.map(c => c.id), 'sections served from the schema');
    const html = renderTab('settings', d, { project: 'kestrel' });
    assert.doesNotMatch(JSON.stringify(d) + html, /speed_mode|speed mode|codex_down|claude_over_guard|gone-(implementer|planner)|desired_burn|desired burn/i, 'a setting that went shows nowhere, nor does the agent it named');
    assert.match(html, /id="set-search"/);
    for (const c of SECTIONS) { assert.ok(html.includes(`id="nav-${c.id}"`), 'nav ' + c.id); assert.ok(html.includes(`id="cat-${c.id}"`), 'pane ' + c.id); }
    const row = html.match(/<div class="srow[^"]*"[^>]*id="set-policy\.checkin\.merge_effort"[\s\S]*?<\/div><\/div>/)?.[0] ?? '';
    assert.match(row, /modified/); assert.match(row, /data-act="set-reset"/); assert.match(row, /data-default="&quot;medium&quot;"/);
    assert.match(html, /class="ssub danger"/);
    for (const s of d.settings) assert.ok(html.includes(`id="set-${s.key}"`) || html.includes(`data-key="${s.key}"`), 'row for ' + s.key);
    assert.ok(!html.includes('class="primary"'), 'one accent colour = needs you');
  } finally { await f.done(); }
});

// one policy source: a save reaches every reader at once (here the Lanes backlog max), never only the Settings page
test('a Settings save of a project policy key reaches the pages that read it, without a restart', async () => {
  const f = await fixture();
  try {
    const max = async () => (await f.get('/api/lanes?project=kestrel')).data.backlog.max;
    const was = await max(), version = (await f.get('/api/settings?project=kestrel')).data.version;
    const r = await f.post('/api/settings', { project: 'kestrel', version, changes: { 'policy.merge.backlog_max': was + 7 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(await max(), was + 7);
  } finally { await f.done(); }
});

// machine.json has the interval on a PC that has no tick at all: setup without the scheduler, the try-it profile and norn sched remove leave it there
const tickPane = tick_min => settings({ project: 'kestrel', version: 'v1', sections: SECTIONS.filter(c => c.id === 'checkins'), settings: [], tick_min }, { setCat: 'checkins' });
const tickText = html => unesc(html.slice(html.indexOf('id="set-tick"')).match(/>([\s\S]*?)<\/div><\/div>/)[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
test('the Scheduled tick row says its interval and never that a tick runs: that is so once it is installed, and norn sched show says whether it is', () => {
  const rest = 'Once it is installed (norn sched show says whether it is), each tick looks at every project and starts a check-in when one is due. Another interval: norn sched install --every <min>';
  assert.equal(tickText(tickPane(30)), `Scheduled tick machine · all projects interval 30 min ${rest}`);
  assert.equal(tickText(tickPane(null)), `Scheduled tick machine · all projects interval not known ${rest}`, 'no machine.json');
});

test('a search for the scheduler finds the Scheduled tick row', () => {
  const text = tickPane(30).match(/id="set-tick"[^>]*data-search="([^"]*)"/)[1];
  for (const q of ['scheduler', 'Task Scheduler', 'interval', 'tick']) assert.ok(matchText(text, q, false), q);
});

// settings-models S1: the Basic / All bar is the first thing on Settings, with the counts Basic hides; the page and its rows name the project
test('the Basic / All bar heads Settings with the counts; the profile card lost its buttons; the title and the tags name the project', async () => {
  const f = await fixture();
  try {
    const d = await loadTab('settings', 'kestrel', async r => (await f.get(r)).data);
    assert.equal(d.title, 'KESTREL', 'settingsInfo carries the project title');
    const basic = d.settings.filter(s => s.basic).length, all = d.settings.length;
    assert.ok(basic > 0 && basic < all, 'the fixture has Basic and non-Basic rows');
    for (const level of ['basic', 'all']) {
      const html = renderTab('settings', d, { project: 'kestrel', setLevel: level }), body = html.slice(html.indexOf('>', html.indexOf('id="panel-settings"')) + 1);
      assert.match(body.trimStart(), /^<div class="slevel" id="set-levelbar"/, 'the bar is the first element of the page');
      assert.ok(html.indexOf('id="set-levelbar"') < html.indexOf('id="set-look"') && html.indexOf('id="set-look"') < html.indexOf('id="set-profile"'), 'above Look / Theme and the profile card');
      const bar = html.match(/<div class="slevel"[\s\S]*?<\/div>/)[0];
      assert.match(bar, new RegExp(`data-set-level="basic" aria-pressed="${level === 'basic'}">Basic · ${basic} settings<`));
      assert.match(bar, new RegExp(`data-set-level="all" aria-pressed="${level === 'all'}">All · ${all} settings<`));
      // the sections Basic hides: the nav entries setFilter hides (data-basic="0"), counted from the rendered nav, not from levelCounts
      const hid = (html.match(/class="navcat[^"]*"[^>]*data-basic="0"/g) || []).length;
      assert.ok(hid > 0); assert.equal(levelCounts(d).sections, hid);
      assert.ok(bar.includes(`data-hides="Basic hides ${all - basic} settings in ${hid} sections."`));
      assert.ok(bar.includes(level === 'basic' ? `>Basic hides ${all - basic} settings in ${hid} sections.<` : '>All settings shown.<'));
      const more = html.match(/<button data-act="set-level" class="navmore" id="set-navmore" data-set-level="all"( hidden)?>(\d+) more sections in All<\/button>/);
      assert.ok(more, 'the nav ends with the line to All'); assert.equal(Number(more[2]), hid); assert.equal(!!more[1], level === 'all');
      const card = html.match(/<div class="sprofile card" id="set-profile">[\s\S]*?<div class="settings">/)[0];
      assert.ok(!card.includes('data-set-level'), 'no Basic / All in the profile card');
      const rowOf = k => html.slice(html.indexOf(`id="set-${k}"`)).split('<div class="srow')[0];
      assert.match(rowOf('max_claude_workers'), /class="tag"[^>]*>machine · all projects</);
      assert.match(rowOf('policy.critical_lanes'), /class="tag"[^>]*>project kestrel</);
    }
    assert.equal(setHead(d), 'Settings · kestrel<span class="small mute" id="setview-ptitle">KESTREL</span>');
    assert.equal(setHead({ ...d, title: 'kestrel' }), 'Settings · kestrel', 'no second line when the title is the name');
  } finally { await f.done(); }
});

test('the browser: the bar first, its line follows the level and a search, at 390 px no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=settings`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'settings' && !!document.querySelector('#set-levelbar')`, 90000), 'Settings shows the bar');
    assert.equal(await pg.ev(`document.querySelector('#panel-settings').firstElementChild.id`), 'set-levelbar', 'first on the page');
    assert.match(await pg.ev(`document.querySelector('#setview-title').textContent`), /^Settings · kestrelKESTREL$/);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll at 390 px');
    await pg.ev(`document.querySelector('#set-levelbar [data-set-level=all]').click()`);
    assert.equal(await pg.ev(`document.querySelector('#set-level-line').textContent`), 'All settings shown.');
    assert.equal(await pg.ev(`document.querySelector('#set-levelbar [data-set-level=all]').getAttribute('aria-pressed')`), 'true');
    assert.equal(await pg.ev(`document.querySelector('#set-navmore').hidden`), true);
    await pg.ev(`document.querySelector('#set-levelbar [data-set-level=basic]').click()`);
    assert.match(await pg.ev(`document.querySelector('#set-level-line').textContent`), /^Basic hides \d+ settings in \d+ sections\.$/);
    await pg.ev(`document.querySelector('#set-navmore').click()`);
    assert.equal(await pg.ev(`document.querySelector('#set-levelbar [data-set-level=all]').getAttribute('aria-pressed')`), 'true', 'the nav line switches to All');
    await pg.ev(`(() => { const s = document.querySelector('#set-search'); s.value = 'codex'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    assert.ok(await pg.until(`document.querySelector('#set-level-line').textContent === 'Search: all settings'`, 10000), 'a search says so');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll after the switch');
  } finally { await pg.close(); await f.done(); }
});

// the page's version is that of the settings files: machine.json changes beside it, and an open page kept the interval of when it was opened
test('the browser: an open Settings page takes the interval that norn sched install --every set beside it, and an edit not yet saved stays', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), mf = path.join(path.dirname(f.budgetFile), 'machine.json'), every = n => fs.writeFileSync(mf, JSON.stringify({ scheduler: { interval_min: n } }));
  every(30);
  const pg = await openPage([1280, 900]);
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=settings`);
    const interval = `document.querySelector('#set-tick .sl').textContent.match(/interval \\d+ min/)?.[0]`;
    assert.ok(await pg.until(`document.body.dataset.ready === 'settings' && ${interval} === 'interval 30 min'`, 90000), 'the row as the page opened');
    await pg.ev(`(() => { const i = document.querySelector('[data-key="max_claude_workers"]'); i.value = '7'; i.dispatchEvent(new Event('input', { bubbles: true })); window.rowThen = document.querySelector('#set-tick'); })()`);
    every(60); record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'poke', via: 'dashboard' } });
    assert.ok(await pg.until(`${interval} === 'interval 60 min'`, 20000), 'the interval of now: ' + await pg.ev(interval));
    assert.equal(await pg.ev(`document.querySelector('[data-key="max_claude_workers"]').value`), '7', 'the edit stays');
    assert.equal(await pg.ev(`window.rowThen === document.querySelector('#set-tick')`), true, 'written in place: the page is not painted again');
  } finally { await pg.close(); await f.done(); }
});

// settings-models S2: a model option reads name, version and follows or pinned; the blank what the launch resolves; the value stays the saved string
test('the routing model rows read their words: no bare id, no "(default)"', async () => {
  const f = await fixture();
  try {
    const d = await loadTab('settings', 'kestrel', async r => (await f.get(r)).data), html = renderTab('settings', d, { project: 'kestrel', setLevel: 'all' });
    const sel = k => { const i = html.indexOf(`<select id="in-${k}"`); assert.ok(i >= 0, k); return html.slice(i, html.indexOf('</select>', i)); };
    const impl = sel('policy.executors.implementation.model'), crit = sel('policy.executors.critical_implementation.model');
    assert.match(impl, /<option value="" selected>default: Opus 5\.5, the Claude worker model \(claude_model\)[^<]*<\/option>/);
    assert.match(crit, /<option value="claude-opus-5-5" selected>Opus 5\.5 · pinned<\/option>/);
    assert.match(crit, /<option value="fable">Fable 5\.2 · follows the newest Fable<\/option>/);
    assert.match(crit, /<option value="gpt-6\.1-sol">GPT-6\.1-Sol · pinned<\/option>/);
    for (const k of Object.keys(d.settings.reduce((o, s) => (/^policy\.executors\.[a-z_]+\.model$/.test(s.key) && (o[s.key] = 1), o), {}))) {
      const t = sel(k); assert.ok(!t.includes('(default)') && !/>fable</.test(t), k);
      assert.ok(!sel(k.replace(/model$/, 'effort')).includes('(default)'), 'its effort blank reads its words');
    }
    assert.match(sel('checkin_model'), /<option value="claude-opus-5-5"[^>]*>Opus 5\.5 · pinned<\/option>/);
  } finally { await f.done(); }
});
