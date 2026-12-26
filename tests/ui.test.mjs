// S7 dashboard UI (META-GENERAL-DESIGN 7, 12-S7): every tab renders from the S6 /api endpoints on fixture state; server-side
// render check of the ids; no "undefined" / "NaN" in any tab; section-7 rules (status = text + colour, one 15 s tick, badge).
// Temp dirs only; the server binds 127.0.0.1 on a random port; no real claude / codex.
process.env.TZ = 'UTC';   // the pages print the reader's own day and time: pin the zone these expectations are written in
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, ENGINE } from './helpers/dash-fixture.mjs';
import { TABS, loadTab, loadParts, renderTab, healthStates, pageTitle, needsCount } from '../engine/dash/ui.mjs';
import { RM_VIEWS, rmScopeNext, rmHash, rmUrlHash, parseRmHash, rmMatch } from '../engine/dash/pages/roadmap.mjs';
import { rmSlim } from '../engine/dash/routes/roadmap.mjs';
import { worstState } from '../engine/dash/cells.mjs';
import { MORE } from '../engine/dash/shell.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { dashCss } from './helpers/dash-css.mjs';

const getter = f => async r => { const x = await f.get(r); if (x.status !== 200) throw new Error(`${r} -> ${x.status} ${x.data.error}`); return x.data; };
const clean = (html, where) => {
  assert.ok(!/undefined|NaN|\[object Object\]|null<|>null\b/.test(html.replace(/<[^>]*>/g, m => m.replace(/"[^"]*"/g, '""'))), `${where}: undefined / NaN / null in text`);
  assert.ok(!/<span class="chip[^"]*">\s*<\/span>/.test(html), `${where}: a chip without text (status = text + colour)`);
};

test('Health states: each Health page its own state, the worst one dots More (shell.mjs); unknown = neutral', () => {
  // Health: each page its own state, the destination the worst; unknown = neutral
  assert.deepEqual(healthStates({}), { spend: null, slop: null, tests: null, context: null });
  const h = healthStates({ usage: { guard: 'ok' }, head: { growth: { net: 3000, limit: 3000 }, warn: { tests: false, context: true } } });
  assert.deepEqual(h, { spend: 'ok', slop: 'ok', tests: 'ok', context: 'warn' });
  assert.equal(worstState(h), 'warn'); assert.equal(worstState({ a: 'ok', b: 'bad', c: 'warn' }), 'bad'); assert.equal(worstState({ a: null }), null);
  assert.equal(healthStates({ usage: { guard: 'ok', rateOK: false } }).spend, 'bad'); assert.equal(healthStates({ usage: { guard: 'STOP' } }).spend, 'bad');
  assert.equal(healthStates({ usage: { guard: 'ok', billing: { type: 'api' } } }).spend, null, 'API billing: no weekly guard to colour');
  const slop = (net, limit) => healthStates({ head: { growth: { net, limit }, warn: { tests: null, context: null } } });
  assert.deepEqual([slop(3001, 3000).slop, slop(9000, 0).slop, slop(null, 3000).slop, slop(1, 3000).tests], ['warn', null, null, null], 'over the weekly limit; no limit, no count, a view that could not be read: neutral');
});

test('every tab renders with fixture state: ids from records / runs / transcripts, no undefined / NaN', async () => {
  const f = await fixture();
  try {
    const get = getter(f), out = {};
    for (const [tab] of TABS) { const d0 = await loadTab(tab, 'kestrel', get), d = tab === 'runs' ? { ...d0, ...await loadParts(tab, 'kestrel', d0, get), parts_loading: false } : d0; out[tab] = renderTab(tab, d, { project: 'kestrel' });
      clean(out[tab], tab); if (tab === 'runs') { out.runDoc = renderTab(tab, d, { project: 'kestrel', run: 'RUN-1', runDet: { key: 'kestrel|RUN-1', v: await get('/api/run?project=kestrel&run=RUN-1') } }); clean(out.runDoc, 'run doc'); out.runDoc2 = renderTab(tab, d, { project: 'kestrel', run: 'RUN-2' }); }   // Runs: the live part, then its history part; ended RUN-1's drawer loaded (runs-size S2b: its row is cut, GET /api/run the rest)
      assert.ok(out[tab].includes(`id="panel-${tab}"`), tab); }
    out.inbox = inboxPanel('needs', await get('/api/inbox?project=kestrel'), { project: 'kestrel' }); clean(out.inbox, 'inbox panel');   // X2e: the cards are the window's inbox panel's
    const has = (tab, ...ids) => { for (const id of ids) assert.ok(out[tab].includes(id), `${tab} shows ${id}`); };
    has('inbox', 'id="q-Q-1"', 'data-key="a" role="radio" aria-checked="false"', 'data-key="b" role="radio" aria-checked="false"', 'data-id="Q-1" disabled title="Pick an option or write your answer">');   // inbox-live S3: the cards are the radios; B3: one Answer button
    has('lanes', 'id="lane-gen"', 'id="lane-render"', 'id="lane-seabed"', 'Parked by the controller until Q-1 is ruled', 'RUN-1 stopped: red test', 'RUN-2 running (codex-sol)');   // each row's now line is its state line (lanestate.mjs)
    has('runs', 'id="node-RUN-1"', 'id="node-RUN-2"', 'gpt-5.4'); has('runDoc2', '60,559');   // the tokens: in the run drawer's facts
    has('runDoc', 'id="run-doc" data-run="RUN-1"', 'kestrel-implementer', '65k');   // stage RUNS: an ended run's subagents and context are in its document
    has('records', 'id="rec-DEC-1"', 'id="rec-DIR-1"', 'keep going', 'in-force', 'active');
    has('docs', 'id="docf-doc-0"', 'id="docf-doc-1"', 'Plan', 'missing', 'Project docs');   // META-UX-BUILD S3: the list; the file is its own part (docs.test)
    // LEDGER-UX R1: /api/ledger serves 100 lines by default (the fixture has 30), one row per entry
    has('ledger', 'id="ledger-lines"', '>p1<', '>p30<'); assert.equal((out.ledger.match(/<tr id="led-/g) || []).length, 30, 'one row per line');
    has('settings', 'id="settings-machine"', 'id="settings-project"', 'id="set-max_claude_workers"', 'id="set-policy.critical_lanes"');
    // META-UX-R1: rows are grouped by category (owner mental model), each row still says which file it lives in
    const rowOf = k => out.settings.slice(out.settings.indexOf(`id="set-${k}"`)).split('<div class="srow')[0];
    assert.match(rowOf('max_claude_workers'), /class="tag"[^>]*>machine · all projects</, 'machine key tagged machine, every project');
    assert.match(rowOf('policy.critical_lanes'), /class="tag"[^>]*>project kestrel</, 'policy key tagged with its project');
    // one accent colour = "needs you": the inbox panel, and on Lanes only a row's first action (its way out of the group, SPEC 4.2 item 2)
    for (const a of out.lanes.split('<div class="rowacts">').slice(1).map(x => x.split('</div>')[0])) assert.ok(!a.includes('class="primary"') || /^<(button|a) class="(btn )?primary"/.test(a), `lanes: the accent only on a row's first action: ${a}`);
    for (const t of ['runs', 'records', 'docs', 'ledger', 'settings']) assert.ok(!out[t].includes('class="primary"'), `${t}: no accent button`);
  } finally { await f.done(); }
});

test('All projects: inbox / lanes / runs sum both projects; one-project tabs say so instead of failing', async () => {
  const f = await fixture();
  try {
    const get = getter(f);
    for (const [tab] of TABS) { const html = renderTab(tab, await loadTab(tab, 'all', get), { project: 'all' }); clean(html, 'all ' + tab); assert.ok(html.includes(`id="panel-${tab}"`)); }
    const ib = inboxPanel('needs', await get('/api/inbox?project=all'), { project: 'all' });   // X2e: the window's inbox panel under all projects
    assert.ok(ib.includes('other project question'), 'other project in the all inbox');
    assert.equal((ib.match(/ id="q-/g) || []).length, 2, 'both projects\' questions');
    assert.match(renderTab('records', await loadTab('records', 'all', get), { project: 'all' }), /Choose one project/);
  } finally { await f.done(); }
});

test('title badge "(n) norn" when something needs you', () => {
  assert.equal(pageTitle(3, 'kestrel'), '(3) norn - kestrel');
  assert.equal(pageTitle(0, 'kestrel'), 'norn - kestrel');
  assert.equal(needsCount({ needs_you: 2 }), 2); assert.equal(needsCount(null), 0);
});

test('GET / serves the UI shell with the token; /ui.mjs is the same module; no timer (the state stream re-renders on change, META-VISUAL-B), no animation', async () => {
  const f = await fixture();
  try {
    const r = await fetch(f.url + '/'), html = await r.text(); assert.equal(r.status, 200);
    assert.ok(html.includes(f.app.token)); assert.ok(html.includes('src="/ui.mjs"') || html.includes("from '/ui.mjs'"));
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
    const m = await fetch(f.url + '/ui.mjs'); assert.equal(m.status, 200); assert.match(m.headers.get('content-type'), /javascript/);
    assert.equal(await m.text(), fs.readFileSync(path.join(ENGINE, 'dash', 'ui.mjs'), 'utf8'));
    const all = html + fs.readFileSync(path.join(ENGINE, 'dash', 'ui.mjs'), 'utf8') + dashCss();
    const sheet = await fetch(f.url + '/css/base.css'); assert.equal(sheet.status, 200); assert.match(sheet.headers.get('content-type'), /text\/css/);
    assert.ok(!/animation\s*:|transition\s*:|@keyframes/.test(all), 'no animation');
    assert.deepEqual([...all.matchAll(/setInterval\(([^)]*)\)/g)].length, 0, 'no refetch timer'); assert.ok(!/requestAnimationFrame/.test(all), 'no frame loop');
    assert.match(html, /new EventSource\(`\/api\/stream/);
    assert.match(dashCss(), /prefers-color-scheme:dark/); assert.match(dashCss(), /:root\.light/); assert.match(dashCss(), /:root\.dark/);
    assert.match(dashCss(), /font-variant-numeric:tabular-nums/);
  } finally { await f.done(); }
});

test('phone width (<= 700 px, both looks): the header wraps, the Workers box takes its own row, the page bar at the bottom, cards / setting rows scroll or reflow; no page-level overflow mask', () => {
  const css = dashCss().replace(/\/\*[\s\S]*?\*\//g, '');
  const phone = [...css.matchAll(/@media \(max-width:700px\)\{([\s\S]*?\})\}/g)].map(m => '}' + m[1]).join('\n');
  const rule = sel => [...phone.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(m => m[1].split(',').map(s => s.trim()).includes(sel)).map(m => m[2]).join(';');
  assert.match(rule('header'), /flex-wrap:wrap/, 'header row wraps');
  assert.match(rule('.wkbox'), /order:9;flex:1 1 100%/, 'the Workers box takes a full-width header row of its own');
  assert.match(rule('.pagebar'), /position:fixed/, 'the page bar sits at the bottom'); assert.match(rule('.pagebar>a'), /flex:1;min-width:0/, 'its 5 items share the width');
  assert.match(phone, /\.card,\.tablecard\{[^}]*min-width:0[^}]*overflow-x:auto/, 'wide tables scroll inside their card');
  assert.match(rule('.srow'), /grid-template-columns:minmax\(0,1fr\)/, 'setting rows stack');
  assert.ok(!/(?:html|body)[^{]*\{[^}]*overflow(?:-x)?:(?:hidden|clip)/.test(css), 'no overflow mask on html / body');
});

// ---------- META-ROADMAP S2: the Roadmap tab, view A (tree with a NOW line), the scope switch, the per-item time line ----------
const RNOW = '2030-01-10T12:00:00.000Z', rd = d => new Date(Date.parse(RNOW) - d * 864e5).toISOString();
const rmItem = (id, title, phase, status, o = {}) => ({ id, kind: 'item', title, phase, status, why: o.why || `why ${id}`, links: o.links || [], horizon: o.horizon || null,
  live: o.live || [], queued: [], stages: o.stages || [], branches: o.branches || [], spans: o.spans || [], first: o.spans?.[0]?.from ?? null,
  progress: o.progress || { done: 0, total: 0 }, last: o.last || null, last_evidence: o.last || null, flags: { claimed: null, drift: o.drift || [], idle: null, gone: [] }, children: [] });
const rmTree = () => {
  const core = [
    rmItem('RM-2', 'Shipped thing', 'past', 'shipped', { spans: [{ run: 'RUN-1', from: rd(8), to: rd(7), state: 'done' }], last: rd(7), links: ['dir:DIR-1', 'lane:gen'] }),
    rmItem('RM-3', 'Building thing with a long title that must wrap and never be cut by the time line', 'present', 'building', { live: ['RUN-3'], links: ['dec:DEC-2', 'dlv:DLV-4', 'branch:feat/x'],
      spans: [{ run: 'RUN-2', from: rd(4), to: rd(3), state: 'stopped' }, { run: 'RUN-3', from: rd(1), to: null, state: 'live' }], last: rd(1), drift: ['typed BUILT, records say building'],
      stages: [{ key: 'S1', lane: 'gen', runs: 1, state: 'stopped', run: 'RUN-2' }, { key: 'S2 tab', lane: null, runs: 0, state: 'planned' }], progress: { done: 0, total: 2 } }),
    rmItem('RM-4', 'Planned thing', 'future', 'planned', { horizon: 'next', stages: [{ key: 'S1', lane: null, runs: 0, state: 'planned' }] }),
  ];
  const ui = [rmItem('RM-6', 'Other present', 'present', 'built', { spans: [{ run: 'RUN-9', from: rd(2), to: rd(1.5), state: 'done' }], last: rd(1.5) })];
  const th = (id, title, children) => ({ id, kind: 'theme', title, state: 'open', children,
    counts: { past: children.filter(i => i.phase === 'past').length, present: children.filter(i => i.phase === 'present').length, future: children.filter(i => i.phase === 'future').length } });
  // roadmap-speed S1: the page draws the rows GET /api/roadmap sends (rmSlim of the derive)
  return { project: 'p', title: 'P', generated: RNOW, themes: [th('RM-1', 'Core', core), th('RM-5', 'Dashboard', ui)].map(rmSlim), unplaced: [{ id: 'L:stray', why: 'live lane, no item' }],
    counts: { items: 4, past: 1, present: 2, future: 1, live: 1, drift: 1, claimed: 0, idle: 0, gone: 0, unplaced: 1 } };
};
const rmRender = (rm = {}, look = 'norn') => renderTab('roadmap', rmTree(), { project: 'p', look, rm, now: Date.parse(RNOW) });
const rmIds = h => [...h.matchAll(/class="rmi[^"]*" id="rm-(RM-\d+)"/g)].map(m => m[1]);
const pressed = h => [...h.matchAll(/data-rm-scope="(\w+)" aria-pressed="(true|false)"/g)].map(m => `${m[1]}:${m[2]}`);
const views = h => [...h.matchAll(/data-rm-view="(\w+)" aria-pressed="(true|false)"/g)].map(m => `${m[1]}:${m[2]}`);

test('roadmap tab: in More under Plan (stage NAV); one-project tab; the view switch Tree / Board, Tree the default', () => {
  assert.deepEqual(MORE.find(g => g[0] === 'Plan')[1], ['roadmap']);
  assert.deepEqual(RM_VIEWS.map(v => v[0]), ['tree', 'board']);
  const h = rmRender(); clean(h, 'roadmap');
  assert.ok(h.includes('id="panel-roadmap"')); assert.deepEqual(views(h), ['tree:true', 'board:false'], 'the switch, Tree pressed by default');
  assert.match(h, /<div class="rm rm-tree">/); assert.deepEqual(views(rmRender({ view: 'bogus' })), ['tree:true', 'board:false'], 'an unknown view falls back to the tree');
  assert.match(renderTab('roadmap', { one: true }, { project: 'all' }), /belongs to one project/);
  assert.match(renderTab('roadmap', { project: 'p', title: 'P', generated: RNOW, themes: [], unplaced: [], counts: { items: 0, past: 0, present: 0, future: 0, live: 0, drift: 0, claimed: 0, idle: 0, gone: 0, unplaced: 0 } }, { project: 'p' }), /No roadmap yet[^]*norn road/);
});

test('roadmap scope switch: Urd / Verdandi / Skuld tap-to-filter (classic: Past / Now / Next), counts stay, tap again = all, state in the hash', () => {
  const all = rmRender();
  assert.deepEqual(rmIds(all), ['RM-2', 'RM-3', 'RM-4', 'RM-6']); assert.deepEqual(pressed(all), ['past:false', 'present:false', 'future:false']);
  assert.match(all, /<button type="button" class="sc sc-past" data-rm-scope="past"[^>]*>[^]*?>Urd<[^]*?>was<[^]*?<b>1<\/b>/);
  assert.match(all, />Verdandi<[^]*?>is<[^]*?<b>2<\/b>[^]*?>Skuld<[^]*?>shall be<[^]*?<b>1<\/b>/);
  const past = rmRender({ scope: 'past' });
  assert.deepEqual(rmIds(past), ['RM-2']); assert.deepEqual(pressed(past), ['past:true', 'present:false', 'future:false']);
  assert.match(past, /<details class="rmfold f-past" open>/, 'the past unfolded');
  assert.match(past, /<b>2<\/b>[^]*<b>1<\/b>/, 'counts stay visible');
  assert.deepEqual(rmIds(rmRender({ scope: 'present' })), ['RM-3', 'RM-6']);
  const fut = rmRender({ scope: 'future' }); assert.deepEqual(rmIds(fut), ['RM-4']); assert.match(fut, /<details class="rmfold f-future" open>/);
  assert.ok(!fut.includes('id="rmt-RM-5"'), 'a theme with nothing in scope is not drawn'); assert.ok(rmRender().includes('id="rmt-RM-5"'));
  assert.deepEqual([rmScopeNext(null, 'past'), rmScopeNext('past', 'future'), rmScopeNext('future', 'future')], ['past', 'future', null], 'tap the active one again = all');
  assert.deepEqual([rmHash('past'), rmHash(null)], ['#past', '']);
  assert.deepEqual([parseRmHash('#present'), parseRmHash('#rm-RM-3'), parseRmHash('#bogus'), parseRmHash('')], [{ scope: 'present' }, { item: 'RM-3' }, {}, {}]);
  const classic = rmRender({}, 'classic');
  assert.match(classic, />Past<[^]*>Now<[^]*>Next</); assert.ok(!/Urd|Verdandi|Skuld/.test(classic), 'classic: no Norn words');
  const deep = rmRender({ item: 'RM-2' });
  assert.match(deep, /<details class="rmfold f-past" open>[^]*class="rmi c ph-past hit" id="rm-RM-2"/, 'a deep link opens its fold and marks the row');
});

// a page whose data does not change is not painted again: "latest 1 h ago" stood there five hours later
test('roadmap: the past says when its last work was, a time and no age', () => {
  const text = h => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' '), past = text(rmRender({ scope: 'past' }));
  assert.match(past, /1 shipped · latest 01-03 12:00/); assert.match(past, /why RM-2 · last 01-03 12:00/); assert.doesNotMatch(past, / ago/);
});

test('roadmap time line on every row: first activity -> now, run stretches by run state, a NOW tick, one shared window per theme, planned = dashed stub', () => {
  const h = rmRender(), row = id => h.slice(h.indexOf(`id="rm-${id}"`)).split(/class="rmi /)[0];
  for (const id of ['RM-2', 'RM-3', 'RM-4', 'RM-6']) { assert.match(row(id), /class="rmtl[^"]*"/, `${id} has a time line`); assert.match(row(id), /class="rmnow"/, `${id} NOW tick`); }
  // the Core window: oldest first activity (RM-2, 8 d ago) .. now = 0 .. 88 % of the track (the rest is the future side)
  const sp = id => [...row(id).matchAll(/class="rmsp sg-(\w+)" style="left:([\d.]+)%;width:([\d.]+)%"/g)].map(m => [m[1], Number(m[2]), Number(m[3])]);
  assert.deepEqual(sp('RM-2'), [['ok', 0, 11]], 'RM-2 starts the window: 8 d -> 7 d of 8 d');
  assert.deepEqual(sp('RM-3').map(s => s[0]), ['bad', 'running'], 'stopped / live by run state');
  assert.deepEqual(sp('RM-3')[0].slice(1), [44, 11]); assert.equal(sp('RM-3')[1][1] + sp('RM-3')[1][2], 88, 'the live run runs up to NOW');
  assert.match(row('RM-4'), /class="rmstub"/); assert.deepEqual(sp('RM-4'), [], 'planned: a stub, no fake dates');
  assert.deepEqual(sp('RM-6'), [['ok', 0, 22]], 'Dashboard has its own window (2 d)');
  assert.match(h, /Core[^]*?time line 01-02 to now/, 'the theme says its window');
  // item 5 (ui-context-docs): the bar's state in words under it, and one key over the time lines naming every colour
  assert.match(row('RM-3'), /<div class="rmtlw"><b class="sg-running">live<\/b> RUN-3 · 2 runs since 01-06<\/div>/, 'the latest run state, its id, the count');
  assert.match(row('RM-4'), /<div class="rmtlw">planned, no dates yet<\/div>/, 'no run: the label alone');
  assert.equal((h.match(/class="rmlegend"/g) || []).length, 1, 'one key per page');
  assert.match(h, /class="rmsw sg-bad"><\/i>stopped \/ lost[^]*class="rmsw sg-warn"><\/i>handed off \/ ended[^]*rmsw-now[^]*rmsw-stub/);
  assert.match(row('RM-3'), /<b class="rmt">Building thing with a long title that must wrap and never be cut by the time line<\/b>/, 'the title is whole');
});

// RM-32 has no item, its links stand on the theme itself: it read "no run yet" and "nothing started" over 35 runs of its own
test('roadmap theme: one without items says "no items"; NOW says "nothing in flight", and only of a theme with no started item, filtered or not', () => {
  const tr = rmTree(), th = (id, children) => rmSlim({ id, kind: 'theme', title: id, state: 'open', children, counts: { past: 0, present: 0, future: children.length } });
  tr.themes.push(th('RM-7', []), th('RM-8', [rmItem('RM-9', 'Planned only', 'future', 'planned')]));
  const words = (id, rm = {}) => { const h = renderTab('roadmap', tr, { project: 'p', look: 'norn', rm, now: Date.parse(RNOW) });
    return h.slice(h.indexOf(`id="rmt-${id}"`)).split('<details class="rmth"')[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); };
  assert.match(words('RM-7'), /0 was · 0 is · 0 shall be · no items NOW nothing in flight /);
  assert.match(words('RM-8'), /0 was · 0 is · 1 shall be · no run yet NOW nothing in flight 1 planned /);
  assert.match(words('RM-1', { status: 'planned' }), / NOW 1 planned /, 'RM-3 is building: the filter only hides it');
});

// 23 December: a run of the evening stood under the next day (the UTC one) on 95 of the 307 items of two projects
test('roadmap days and times are the reader\'s own: the time line, its bars, a record without a run, stuck since', () => {
  const eve = rmItem('RM-3', 'Evening work', 'present', 'started', { spans: [{ run: 'RUN-2', from: '2030-01-06T03:00:00.000Z', to: '2030-01-07T04:00:00.000Z', state: 'done' }], last: '2030-01-07T04:00:00.000Z' });
  const old = rmItem('RM-2', 'A record alone', 'past', 'shipped', { last: '2030-01-08T02:00:00.000Z' }); eve.stuck = { runs: 3, days: 2, stopped_row: 3, flag: { ts: '2030-01-08T03:30:00.000Z', why: ['3 stopped in a row'] } };
  const tr = { ...rmTree(), themes: [rmSlim({ id: 'RM-1', kind: 'theme', title: 'Core', state: 'open', children: [eve, old], counts: { past: 1, present: 1, future: 0 } })] };
  process.env.TZ = 'America/Chicago';
  try {
    const h = renderTab('roadmap', tr, { project: 'p', look: 'norn', rm: {}, now: Date.parse(RNOW) });
    assert.deepEqual([/time line \S+ to now/, /1 run since [\d-]+/, /RUN-2 done \S+ to \S+(?=")/, /evidence [\d-]+/, /stuck since [\d-]+ [\d:]+: /].map(re => re.exec(h)?.[0]),
      ['time line 01-05 to now', '1 run since 01-05', 'RUN-2 done 01-05 to 01-06', 'evidence 01-07', 'stuck since 01-07 21:30: ']);
  } finally { process.env.TZ = 'UTC'; }
});

test('roadmap row content and filters: status word, live pill to the feed, links as id chips (DLV -> drawer), stages, drift; theme / status / live / drift / text', () => {
  const h = rmRender(), r3 = h.slice(h.indexOf('id="rm-RM-3"'));
  assert.match(r3, /<span class="chip running">building<\/span>/); assert.match(r3, /data-feed="RUN-3" data-project="p"/);
  assert.match(r3, /data-rid="DEC-2"/); assert.match(r3, /data-dlv="DLV-4" data-project="p"/); assert.match(r3, /feat\/x/);
  assert.match(r3, /class="rmst sg-bad"[^]*S1[^]*class="rmst sg-plan"[^]*S2 tab/); assert.match(r3, /Drift: <span class="prose pinline">typed BUILT/);
  assert.match(h.slice(h.indexOf('id="rm-RM-2"')), /data-rid="L:gen"/);
  assert.deepEqual(rmIds(rmRender({ theme: 'RM-5' })), ['RM-6']);
  assert.deepEqual(rmIds(rmRender({ status: 'planned' })), ['RM-4']);
  assert.deepEqual(rmIds(rmRender({ live: true })), ['RM-3']);
  assert.deepEqual(rmIds(rmRender({ drift: true })), ['RM-3']);
  assert.deepEqual(rmIds(rmRender({ q: 'feat/x' })), ['RM-3'], 'text over branches'); assert.deepEqual(rmIds(rmRender({ q: 'rm-6' })), ['RM-6'], 'over ids');
  assert.deepEqual(rmIds(rmRender({ q: 'shipped THING' })), ['RM-2'], 'over titles');
  assert.match(rmRender({ q: 'zzz' }), /No item matches/);
  assert.equal(rmMatch(rmTree().themes[0].children[1], { scope: 'present', live: true }), true);
  assert.match(rmRender({ status: 'planned' }), /showing 1 of 4/);
});

// ---------- META-ROADMAP S2b: view B, the three Norns board, behind the view switch (owner Q-17) ----------
const cols = h => [...h.matchAll(/<div class="rmcolh col-(\w+)"/g)].map(m => m[1]);
const cell = (h, theme, k) => {
  const a = h.indexOf(`<div class="rmcell col-${k}" data-theme="${theme}"`); if (a < 0) return '';
  const ends = [h.indexOf('<div class="rmcell ', a + 1), h.indexOf('</section>', a)].filter(x => x > 0);
  return h.slice(a, Math.min(...ends));
};
test('roadmap board (view B): Urd was / Verdandi is / Skuld shall be columns, each theme a row with its heading in every column, compact cards with the time line', () => {
  const h = rmRender({ view: 'board' }); clean(h, 'roadmap');
  assert.match(h, /<div class="rm rm-board">/); assert.deepEqual(views(h), ['tree:false', 'board:true']);
  assert.ok(!/class="rmth"|class="nowline"/.test(h), 'no tree on the board');
  assert.deepEqual(cols(h), ['past', 'present', 'future']);
  assert.match(h, /class="rmcolh col-past"[^]*?>Urd<[^]*?>was<[^]*?<b>1<\/b>[^]*?>Verdandi<[^]*?>is<[^]*?<b>2<\/b>[^]*?>Skuld<[^]*?>shall be<[^]*?<b>1<\/b>/);
  // the themes are rows: Core past / present / future, then Dashboard - the headings line up across the three columns
  const order = [...h.matchAll(/<div class="rmcell col-(\w+)" data-theme="(RM-\d+)"/g)].map(m => `${m[2]}:${m[1]}`);
  assert.deepEqual(order, ['RM-1:past', 'RM-1:present', 'RM-1:future', 'RM-5:past', 'RM-5:present', 'RM-5:future']);
  for (const k of ['past', 'present', 'future']) assert.match(cell(h, 'RM-1', k), /<h4 class="rmgh">[^]*Core/, `Core heading in ${k}`);
  assert.match(cell(h, 'RM-5', 'past'), /nothing/, 'an empty cell says so and keeps the row');
  assert.deepEqual(rmIds(h), ['RM-2', 'RM-3', 'RM-4', 'RM-6']);
  assert.deepEqual(rmIds(cell(h, 'RM-1', 'present')), ['RM-3']); assert.deepEqual(rmIds(cell(h, 'RM-1', 'future')), ['RM-4']);
  const r3 = h.slice(h.indexOf('id="rm-RM-3"')).split(/class="rmi /)[0];
  assert.match(r3, /<span class="chip running">building<\/span>/); assert.match(r3, /data-feed="RUN-3"/); assert.match(r3, /class="rmtl/, 'the time line on the card');
  assert.match(r3, /<b class="rmt">Building thing with a long title that must wrap and never be cut by the time line<\/b>/);
  assert.ok(!/class="rmw|class="rmstages|Drift: /.test(r3), 'compact: no reason text, stages or drift lines on the card (the time line replaces them)');
  assert.match(r3, /<span class="chip bad">drift<\/span>/, 'drift still flagged');
  const classic = rmRender({ view: 'board' }, 'classic');
  assert.match(classic, /class="rmcolh col-past"[^]*?>Past<[^]*?>Now<[^]*?>Next</); assert.ok(!/Urd|Verdandi|Skuld/.test(classic));
});

test('roadmap board: the same filters and scope switch act on both views; a scope leaves one column; a deep link opens its fold and marks the card', () => {
  const both = f => [rmIds(rmRender(f)).sort(), rmIds(rmRender({ ...f, view: 'board' })).sort()];
  for (const f of [{}, { scope: 'past' }, { scope: 'present' }, { scope: 'future' }, { theme: 'RM-5' }, { status: 'planned' }, { live: true }, { drift: true }, { q: 'feat/x' }, { q: 'rm-6' }]) {
    const [a, b] = both(f); assert.deepEqual(b, a, JSON.stringify(f));
  }
  const past = rmRender({ view: 'board', scope: 'past' });
  assert.deepEqual(cols(past), ['past'], 'a scope leaves its column'); assert.deepEqual(pressed(past), ['past:true', 'present:false', 'future:false']);
  assert.ok(!past.includes('data-theme="RM-5"'), 'a theme with nothing in scope is not drawn');
  assert.match(rmRender({ view: 'board', status: 'planned' }), /showing 1 of 4/);
  assert.match(rmRender({ view: 'board', q: 'zzz' }), /No item matches/);
  // five past items in one theme: four shown, the rest folded; a deep link to a folded one opens the fold and marks it
  const d = rmTree(), old = n => ({ ...d.themes[0].children[0], id: `RM-${10 + n}`, title: `Old ${n}` });
  d.themes[0].children.push(...[1, 2, 3, 4].map(old)); d.themes[0].counts.past = 5; d.counts.past = 5; d.counts.items = 8;
  const big = rm => renderTab('roadmap', d, { project: 'p', look: 'norn', rm, now: Date.parse(RNOW) });
  assert.match(big({ view: 'board' }), /<details class="rmfold f-past"><summary>1 more<\/summary>/);
  const last = rmIds(cell(big({ view: 'board' }), 'RM-1', 'past')).at(-1);
  assert.match(big({ view: 'board', item: last }), new RegExp(`<details class="rmfold f-past" open>[^]*class="rmi rmcard ph-past hit" id="rm-${last}"`));
});

test('roadmap view in the URL hash: #board, #board-past, #board-rm-RM-3; the tree keeps the S2 links (#past, #rm-RM-3)', () => {
  assert.deepEqual([rmHash('past', 'board'), rmHash(null, 'board'), rmHash('past', 'tree'), rmHash(null), rmHash('past')], ['#board-past', '#board', '#past', '', '#past']);
  assert.deepEqual([rmUrlHash({ view: 'board', item: 'RM-3' }), rmUrlHash({ item: 'RM-3' }), rmUrlHash({ view: 'board', scope: 'future' }), rmUrlHash({ view: 'tree', scope: 'past' })],
    ['#board-rm-RM-3', '#rm-RM-3', '#board-future', '#past']);
  assert.deepEqual([parseRmHash('#board'), parseRmHash('#board-past'), parseRmHash('#board-rm-RM-3'), parseRmHash('#tree'), parseRmHash('#tree-future'), parseRmHash('#board-bogus')],
    [{ view: 'board' }, { view: 'board', scope: 'past' }, { view: 'board', item: 'RM-3' }, { view: 'tree' }, { view: 'tree', scope: 'future' }, {}]);
});

// a shipped item went on counting "1 rounds, 44 days, 1 stopped in a row", a day more every day, and no row said since when
test('roadmap row: a stuck item shows the stuck chip (since + why + the review it waits for) and "n rounds without a merge, the first d d ago, k stopped in a row"; a past item counts none (META-CATCH S1)', () => {
  const tr = rmTree(), [it, past] = ['RM-3', 'RM-2'].map(id => tr.themes[0].children.find(i => i.id === id)); past.stuck = { runs: 1, days: 44, stopped_row: 1 };
  it.stuck = { runs: 9, days: 4, stopped_row: 3, flag: { ts: rd(2), why: ['3 stopped in a row'] } };
  const h = renderTab('roadmap', tr, { project: 'p', look: 'norn', rm: {}, now: Date.parse(RNOW) }), r3 = h.slice(h.indexOf('id="rm-RM-3"'), h.indexOf('id="rm-RM-4"'));
  assert.match(r3, /<span class="chip bad" title="stuck since 01-08 12:00: 3 stopped in a row - further rounds wait for an approach review">stuck<\/span>/);
  assert.match(r3, / · 9 rounds without a merge, the first 4 d ago, 3 stopped in a row</);
  const r2 = h.slice(h.indexOf('id="rm-RM-2"'), h.indexOf('id="rm-RM-3"'));
  assert.doesNotMatch(r2, />stuck</); assert.doesNotMatch(r2, /stopped in a row/);
});
