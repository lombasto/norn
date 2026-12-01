// Stage LANES (SPEC 4.2, Tests): the attention board as the page draws it - every group with its count (Old / Archived as links,
// Parked / Done today off until asked), "Needs you" = the lanes the Inbox's isNeed rows name, the run strip (no legend footer: titles and the ? popover), the PR
// track per step, no timer in the page module, nothing under engine/dash imports three.js, and in a private headless browser: 390 px
// with no sideways scroll and 44 px actions in both looks on both grounds. Synthetic rows and the shared dash fixture only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderTab } from '../engine/dash/ui.mjs';
import { LANE_SHOW, LANE_SHOW_DEFAULT, strip, track } from '../engine/dash/pages/lanes.mjs';
import { isNeed } from '../engine/dash/terms.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const DASH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash');
const ALL = LANE_SHOW.map(g => g[0]);
const lane = (name, board, extra = {}) => ({ name, id: `L:${name}`, project: 'k', board, state: 'active', data: {}, run: `RUN-${name.length}`, run_state: 'exited', text: 'exited: DONE', ...extra });
const ROWS = [lane('ask', 'needs', { ask: 'Q-7', needs: 1 }), lane('go', 'running', { run_state: 'running', text: 'running claude for 5 min / budget 60', started: new Date(Date.now() - 3e5).toISOString(), budget_min: 60 }),
  lane('halt', 'stopped', { text: 'exited: STOPPED: red test' }), lane('wait', 'waiting', { run_state: 'queued', text: 'queued', waits: ['RUN-3'] }),
  lane('ship', 'land', { dlv: { step: 'pr', pr: 12, url: 'https://example.invalid/pr/12' } }), lane('far', 'away', { id: 'L:a/far', home: 'a', run: null, run_state: null, text: '' }), lane('rest', 'parked', { state: 'parked' }),
  lane('fresh', 'today'), lane('dusty', 'old'), lane('gone', 'archived', { state: 'archived' })];
const page = (show = ALL) => renderTab('lanes', { lanes: ROWS }, { project: 'k', now: Date.now(), laneShow: show });

test('lane-live-work C1: an older delivery lights no pip and its title names the last delivery', async () => {
  const { prStep } = await import('../engine/lib/lanes.mjs');
  const d = prStep([{ id: 'DLV-7', run: 'RUN-10', state: 'merged', merge_pr: 51 }], { run: 'RUN-11', run_state: 'queued' });
  const html = track(d);
  assert.equal((html.match(/<i class="on/g) ?? []).length, 0);
  assert.match(html, /title="last delivery DLV-7 merged, PR #51"/);
  assert.match(html, /aria-label="last delivery DLV-7 merged, PR #51"/);
  for (const [state, extra, word] of [['merged', {}, 'merged'], ['done', {}, 'done'], ['done', { pr: { url: 'https://example.invalid/pr/1' } }, 'PR open']]) {
    const withoutNumber = prStep([{ id: 'DLV-7', run: 'RUN-10', state, ...extra }], { run: 'RUN-11', run_state: 'queued' });
    assert.match(track(withoutNumber), new RegExp(`last: ${word}</span>`));
  }
});

test('every group from rows: its heading and count in page order; Old and Archived are links with counts; Parked and Done today start off', () => {
  const h = page();
  const heads = [...h.matchAll(/<h2 class="lgh" id="lg-(\w+)">([^<]+) <b>(\d+)<\/b>/g)].map(m => `${m[1]}:${m[2]}:${m[3]}`);
  assert.deepEqual(heads, LANE_SHOW.map(([k, w]) => `${k}:${w}:1`), 'one panel per group, in LANE_SHOW order');
  for (const k of ['old', 'archived']) assert.match(h, new RegExp(`<button class="lnk" data-act="lane-show" data-show="${k}" aria-pressed="true">[^<]+ <b>1</b>`), k);
  for (const k of ['needs', 'running', 'stopped', 'waiting', 'land', 'away', 'parked', 'today']) assert.match(h, new RegExp(`<button class="hf" data-act="lane-show" data-show="${k}"`), k);
  assert.deepEqual(LANE_SHOW_DEFAULT, ['needs', 'running', 'stopped', 'waiting', 'land'], 'At another home, Parked, Done today, Old and Archived are off by default');
  const d = page(LANE_SHOW_DEFAULT);
  for (const k of ['far', 'rest', 'fresh', 'dusty', 'gone']) assert.ok(!d.includes(`id="lane-${k}"`), `${k} is folded away by default`);
  assert.match(d, /data-show="parked" aria-pressed="false">Parked <b>1<\/b>/, 'a folded group still shows its count');
  assert.match(h, /aria-label="Filter lanes"/, 'the filter box is labelled (A-09)');
  assert.match(h, /<details class="lhelp"><summary aria-label="About this list">\?<\/summary>[^]*LANE records only/, 'the LANE-records note is in the ? popover');
  assert.match(h, /id="lane-wait"[^]*?<span class="waits small">waits for RUN-3<\/span>/, 'a waits-for chip');
  assert.match(h, /id="lane-ask"[^]*?<div class="rowacts"><button class="primary" data-tab="inbox">Answer<\/button>/, 'Needs you: Answer first, in the accent');
  assert.match(d, /data-show="away" aria-pressed="false">At another home <b>1<\/b>/, 'another home\'s lanes: a folded group with its count');
  assert.match(h, /id="lane-far"[^]*?class="lnow small"[^>]*>Runs at home a\.</, 'another home\'s lane says where it runs');
  assert.match(h, /id="lane-halt"[^]*?class="lnow small"[^>]*>Stopped: red test\.</, 'the now line in plain words');
  for (const r of h.split('<div class="rowacts">').slice(1, -1)) assert.ok((r.split('</div>')[0].match(/<(button|a) /g) ?? []).length <= 3, 'at most 3 actions');
});

test('Needs you = the lanes the Inbox\'s isNeed rows name; its count is never above the badge', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const lanes = (await f.get('/api/lanes?project=kestrel')).data.lanes, items = (await f.get('/api/inbox?project=kestrel')).data.items;
    const named = new Set(items.filter(isNeed).map(i => i.lane).filter(Boolean)), needs = lanes.filter(l => l.board === 'needs').map(l => l.name);
    assert.ok(needs.length > 0, 'the fixture has a lane that needs the owner');
    assert.deepEqual(needs.sort(), lanes.filter(l => named.has(l.name)).map(l => l.name).sort());
    assert.ok(needs.length <= items.filter(isNeed).length, 'never more than the badge');
    assert.match(renderTab('lanes', { lanes }, { project: 'kestrel', now: Date.now() }), new RegExp(`id="lg-needs">Needs you <b>${needs.length}</b>`));
  } finally { await f.done(); }
});

test('a corrupt roadmap is an error on the Lanes page and a lane\'s page, never "no roadmap"', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    fs.appendFileSync(path.join(f.pa.state, 'roadmap.jsonl'), '{not json\n');
    for (const r of ['/api/lanes?project=kestrel', '/api/lane?project=kestrel&lane=gen']) {
      const x = await f.get(r);
      assert.equal(x.status, 500, `${r}: ${JSON.stringify(x.data)}`); assert.match(x.data.error, /roadmap\.jsonl: line 1 is not JSON/, r);
    }
  } finally { await f.done(); }
});

test('the run strip: oldest left, a hand-off bead joined, a fresh start apart, helpers on the running bead, "!" for an open question, "+n" older; no legend footer (owner 2026-11-20): the words are in the bead titles and the ? popover', () => {
  const l = { name: 'reef', ask: 'Q-9', runs_total: 5, runs: [{ id: 'RUN-1', cls: 'stopped', word: 'STOPPED', min: 3, cont: false, helpers: 0 },
    { id: 'RUN-2', cls: 'handoff', word: 'HANDOFF', min: 40, cont: false, helpers: 0 }, { id: 'RUN-3', cls: 'running', word: 'running', min: 12, cont: true, helpers: 2 }] };
  const s = strip(l), beads = [...s.matchAll(/<li class="bd t-(\w+)( cont)?( ask)?"/g)].map(m => m[1] + (m[2] ? '+' : '') + (m[3] ? '?' : ''));
  assert.deepEqual(beads, ['stopped', 'handoff', 'running+', 'needs?'], 'oldest left; only the resume joins; the question last');
  assert.match(s, /<li class="bmore small mute" title="2 older runs">\+2<\/li>/);
  assert.match(s, /RUN-3: running, 12 min, resumes the run before, 2 helpers<\/span>[^]*?<b class="hc">2<\/b>/, 'the helper count on the running bead, said in words too');
  assert.match(s, /^<ol class="lstrip" aria-label="Runs of reef, oldest first">/);
  assert.match(strip({ name: 'x', runs: [] }), /no runs/);
  const h = page(), help = h.slice(h.indexOf('class="lhelp'), h.indexOf('</details>', h.indexOf('class="lhelp')));
  assert.ok(!h.includes('class="llegend'), 'no legend footer');
  for (const w of ['hand-off', 'fresh start', 'open question', 'Dropped work', 'done → PR → merged (→ installed, for a project that installs)']) assert.ok(help.includes(w), `the ? popover: ${w}`);
});

test('the PR track: done -> PR -> merged (-> installed for an install target, c3d33977), the reached steps filled, the current one marked, the PR number linked', () => {
  ['done', 'pr', 'merged', 'installed'].forEach((step, k) => {
    const t = track({ step, install: true, pr: 7, url: 'https://example.invalid/pr/7' });
    assert.equal((t.match(/<i /g) ?? []).length, 4, `${step}: an install target has 4 pips`);
    assert.equal((t.match(/<i class="on/g) ?? []).length, k + 1, `${step}: ${k + 1} filled`);
    assert.equal((t.match(/ at"/g) ?? []).length, 1, `${step}: one current`);
    assert.match(t, new RegExp(`aria-label="PR track: ${['done', 'PR', 'merged', 'installed'][k]} \\(PR #7\\)"`));
    assert.match(t, /<a href="https:\/\/example\.invalid\/pr\/7" target="_blank" rel="noopener">#7<\/a>/);
  });
  const m = track({ step: 'merged', install: false, pr: 7, url: 'https://example.invalid/pr/7' });
  assert.equal((m.match(/<i /g) ?? []).length, 3, 'a main target ends at merged: no fourth pip');
  assert.equal((m.match(/<i class="on/g) ?? []).length, 3, 'merged fills the whole main track');
  assert.match(m, /title="done → PR → merged: merged"/);
  assert.match(track({ step: 'done', pr: null }), />done<\/span><\/span>$/, 'no PR yet: the step word');
  assert.equal(track(null), '<span class="ltrack none"></span>');
  // RM-b-69 S3: a dropped delivery: the word, muted, no pip filled
  const dr = track({ step: 'dropped', install: false, pr: 8, url: 'https://example.invalid/pr/8' });
  assert.equal((dr.match(/<i class="on/g) ?? []).length, 0); assert.match(dr, /aria-label="PR track: dropped"/); assert.ok(dr.includes('<span class="small mute">dropped</span>'));
});

// owner list 2026-11-23 item 3 (SPEC 3 L1-L4): every lane with a run shows its priority (faded when the default), the select only
// while its run is live, and a "who" line: the dwarf (or the kind word) · the agent file · the executor and model, Claude included
test('L1-L4 the priority chip on every lane with a run, the select only while live; the who line names the dwarf, the agent and the model', () => {
  const rows = [lane('ended', 'today', { priority: { p: 'P1', dflt: false, live: false }, dwarf: { id: 'brokk', name: 'Brokk' }, agent: 'kestrel-implementer', executor: 'claude', model: 'claude-opus-5-5', effort: 'medium' }),
    lane('queued', 'waiting', { run: 'RUN-9', run_state: 'queued', text: 'queued', priority: { p: 'P1', dflt: false, live: true } }),
    lane('plain', 'today', { priority: { p: 'P2', dflt: true, live: false }, kind_word: 'check-in' }), lane('never', 'today', { run: null, run_state: null, priority: null })];
  const plan = { parts: [{ project: 'k', priorities: ['P0', 'P1', 'P2'], upnext: [{ id: 'RUN-9', priority: 'P1' }, { id: 'RUN-6', priority: 'P1' }] }] };
  const h = renderTab('lanes', { lanes: rows, plan }, { project: 'k', now: Date.now(), laneShow: ALL }), art = n => h.match(new RegExp(`<article class="lrow[^"]*" id="lane-${n}"[^]*?</article>`))[0];
  assert.match(art('ended'), /<span class="chip idle prio"[^>]*>P1<\/span>/, 'L1 an ended run keeps its priority'); assert.doesNotMatch(art('ended'), /<select/, 'L1 no select once it ended');
  assert.match(art('queued'), /<select class="pl-prio" data-act="prio" data-project="k" data-run="RUN-9"/, 'L2 a queued run: the select');
  assert.match(art('plain'), /<span class="chip idle prio dflt"[^>]*>P2<\/span>/, 'L3 no priority: P2, the default');
  assert.doesNotMatch(art('never'), /class="chip idle prio/, 'no run: no priority');
  assert.match(art('ended'), /<div class="lwho small"> <b class="aname" data-dwarf="brokk">Brokk<\/b> · <span class="mono">kestrel-implementer<\/span> · <span class="chip claude">claude opus-5-5 · medium<\/span><\/div>/, 'L4 dwarf · agent · executor + model, Claude shown');
  assert.match(art('plain'), /<div class="lwho small"> <span class="mute">check-in<\/span>/, 'no dwarf: the kind word');
  assert.doesNotMatch(art('never'), /class="lwho/, 'nobody ran it: no who line');
});

test('the lane drawers close with closeBtn (no text Close)', () => {
  const src = fs.readFileSync(path.join(DASH, 'pages', 'lanes.mjs'), 'utf8');
  assert.doesNotMatch(src, />Close<\/button>/);
  for (const a of ['lane-file-close', 'lane-detail-close']) assert.match(src, new RegExp(`closeBtn\\('data-act="${a}"'\\)`), a);
});

test('no timer in the Lanes page module (the elapsed bar is a CSS animation); nothing under engine/dash imports three.js', () => {
  for (const f of ['lanes.mjs', 'lanes-acts.mjs']) assert.ok(!/setInterval|setTimeout|requestAnimationFrame/.test(fs.readFileSync(path.join(DASH, 'pages', f), 'utf8')), f);
  assert.match(page(), /<span class="ebar" role="img" aria-label="\d+ of 60 min"><i style="--from:[\d.]+%;--dur:\d+s"><\/i><\/span>/, 'the bar carries its start and its duration');
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const src = walk(DASH).filter(f => /\.(mjs|js|html)$/.test(f));
  for (const f of src) assert.ok(!/from\s+['"][^'"]*three[^'"]*['"]|import\(['"][^'"]*three/.test(fs.readFileSync(f, 'utf8')), `${path.relative(DASH, f)} imports three.js`);
  assert.ok(!walk(path.join(DASH, 'vendor')).some(f => /three/i.test(path.basename(f))), 'no three.js file is vendored');
});

test('the browser at 390 px: no sideways scroll and every row action at least 44 px tall, in both looks on both grounds', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const look of ['classic', 'norn']) for (const theme of ['light', 'dark']) {
      await pg.go(`${f.url}/?project=kestrel&tab=lanes&look=${look}&theme=${theme}`);
      assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('.lrow .rowacts button')`, 90000), `${look} ${theme}: rows`);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `${look} ${theme}: no sideways scroll`);
      const small = await pg.ev(`[...document.querySelectorAll('.lrow > .rowacts > *, .lrow > .lopen')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent.trim() || b.className)`);
      assert.deepEqual(small, [], `${look} ${theme}: 44 px actions`);
    }
  } finally { await pg.close(); await f.done(); }
});

// ui-pass S3: links keep the place - &lane= (the open lane row), &rec= (a jumped-to record), &q= (a jumped-to question); S.place = { tab, id }
test('S3 the place params: read for their own page only, written by tabUrl and the id-chip jump (no hand-built jump URL)', async () => {
  const { placeOf, placeQs, placeEl } = await import('../engine/dash/pages/lanes-acts.mjs'), q = s => new URLSearchParams(s);
  assert.deepEqual(placeOf('lanes', q('tab=lanes&lane=go')), { tab: 'lanes', id: 'go' });
  assert.deepEqual(placeOf('records', q('tab=records&rec=DEC-7')), { tab: 'records', id: 'DEC-7' });
  assert.deepEqual(placeOf('inbox', q('tab=inbox&q=Q-3')), { tab: 'inbox', id: 'Q-3' });
  for (const [t, s] of [['runs', 'lane=go'], ['lanes', 'rec=DEC-7'], ['records', 'q=Q-3'], ['lanes', 'lane=']]) assert.equal(placeOf(t, q(s)), null, `${t} ${s}`);
  assert.equal(placeQs('lanes', { tab: 'lanes', id: 'a b' }), '&lane=a%20b');
  assert.equal(placeQs('records', { tab: 'records', id: 'DEC-7' }), '&rec=DEC-7');
  assert.equal(placeQs('inbox', { tab: 'inbox', id: 'Q-3' }), '&q=Q-3');
  assert.equal(placeQs('inbox', { tab: 'records', id: 'DEC-7' }), '', 'a place of another page is not written');
  assert.equal(placeQs('lanes', null), '');
  assert.deepEqual([placeEl({ tab: 'lanes', id: 'go' }), placeEl({ tab: 'records', id: 'DEC-7' }), placeEl({ tab: 'inbox', id: 'Q-3' }), placeEl(null)], ['lane-go', 'rec-DEC-7', 'q-Q-3', null]);
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8'), rid = html.slice(html.indexOf('function ridGo('), html.indexOf('\n// ui-pass S2: the go-to box'));
  assert.match(html, /const tabUrl = \(\) => `[^\n]*\$\{placeQs\(S\.tab, S\.place\)\}/, 'tabUrl writes the place');
  assert.match(rid, /history\.replaceState\(null, '', tabUrl\(\)\)/, 'the jump writes its URL through tabUrl, the found id kept');
  assert.doesNotMatch(rid, /`\?project=/, 'no hand-built jump URL that drops the id');
  assert.match(html, /placeSet\(placeOf\(S\.tab, qs\)\)/, 'the start reads the place'); assert.match(html, /placeSet\(placeOf\(t, q\)\)/, 'Back / Forward reads the place');
});

test('S3 a lane row: opening writes &lane=, closing (chevron or Esc) drops it, with replaceState; a linked lane gets its group shown and its row open', async () => {
  const { acts, laneEsc, laneAt, placeQs } = await import('../engine/dash/pages/lanes-acts.mjs');
  const urls = [], was = Object.getOwnPropertyDescriptor(globalThis, 'history');
  Object.defineProperty(globalThis, 'history', { value: { replaceState: (a, b, u) => urls.push(u) }, configurable: true, writable: true });
  try {
    const S = { tab: 'lanes', place: null, laneOpen: new Set(), laneShow: new Set(['running']), laneType: null };
    const tabUrl = () => `?tab=${S.tab}${placeQs(S.tab, S.place)}`, attr = {}, exp = { hidden: true };
    const row = { querySelector: s => (s === '.lexp' ? exp : b) }, b = { dataset: { act: 'lane-open', project: 'k', lane: 'go' }, closest: () => row, setAttribute: (k, v) => { attr[k] = String(v); }, getAttribute: k => attr[k], focus() {} };
    acts['lane-open'](b, { S, tabUrl });
    assert.deepEqual([urls.at(-1), S.laneOpen.has('k:go'), attr['aria-expanded'], exp.hidden], ['?tab=lanes&lane=go', true, 'true', false]);
    acts['lane-open'](b, { S, tabUrl });
    assert.deepEqual([urls.at(-1), S.place, S.laneOpen.size], ['?tab=lanes', null, 0], 'closing drops &lane=');
    acts['lane-open'](b, { S, tabUrl });
    assert.equal(laneEsc({ target: b }, { S, tabUrl }), true); assert.equal(urls.at(-1), '?tab=lanes', 'Esc drops &lane= too');
    S.place = { tab: 'lanes', id: 'other' }; acts['lane-open'](b, { S, tabUrl }); acts['lane-open'](b, { S, tabUrl });
    assert.equal(urls.at(-1), '?tab=lanes', 'the last opened row is the place; closing it drops it');
    const L = { tab: 'lanes', place: { tab: 'lanes', id: 'halt' }, laneOpen: new Set(), laneShow: new Set(['running']), laneType: 'design' };
    assert.equal(laneAt(L, ROWS), true, 'the board must repaint');
    assert.deepEqual([[...L.laneOpen], L.laneShow.has('stopped'), L.laneType], [['k:halt'], true, null], 'its group shown, its row open, no type filter hiding it');
    assert.equal(laneAt(L, ROWS), false, 'already in place: no repaint');
    assert.equal(laneAt({ ...L, place: { tab: 'lanes', id: 'nope' } }, ROWS), false, 'an unknown lane changes nothing');
    assert.match(renderTab('lanes', { lanes: ROWS }, { project: 'k', now: Date.now(), laneShow: L.laneShow, laneOpen: L.laneOpen }), /id="lane-halt"[^]*?aria-expanded="true"/);
  } finally { if (was) Object.defineProperty(globalThis, 'history', was); else delete globalThis.history; }
});

test('S3 the browser: ?tab=lanes&lane= opens that row in view and a reload keeps it; closing drops &lane=; &rec= and &q= mark their row', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is never 390 px wide by itself (CI: 492)
    const name = (await f.get('/api/lanes?project=kestrel')).data.lanes[0].name, open =`document.querySelector('#lane-${name} .lopen')?.getAttribute('aria-expanded') === 'true'`;
    const inView = `(r => r.bottom > 0 && r.top < innerHeight)(document.getElementById('lane-${name}').getBoundingClientRect())`;
    await pg.go(`${f.url}/?project=kestrel&tab=lanes&lane=${name}`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && ${open}`, 90000), 'the linked row is open'); assert.ok(await pg.ev(inView), 'and in view');
    await pg.ev('location.reload()');
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && ${open}`, 90000), 'a reload keeps it open');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
    await pg.ev(`document.querySelector('#lane-${name} .lopen').click()`);
    assert.ok(await pg.until(`!new URLSearchParams(location.search).has('lane')`), 'closing the row drops &lane=');
    await pg.go(`${f.url}/?project=kestrel&tab=records`); await pg.until(`document.body.dataset.ready === 'records' && !!document.querySelector('tr[id^="rec-"]')`, 90000);
    const rec = await pg.ev(`document.querySelector('tr[id^="rec-"]').id.slice(4)`);
    await pg.go(`${f.url}/?project=kestrel&tab=records&rec=${rec}`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'records' && document.getElementById('rec-${rec}')?.classList.contains('hit')`, 90000), '&rec= marks the record');
    await pg.go(`${f.url}/?project=kestrel&tab=inbox&q=Q-1`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'inbox' && document.getElementById('q-Q-1')?.classList.contains('hit')`, 90000), '&q= marks the question');
  } finally { await pg.close(); await f.done(); }
});
