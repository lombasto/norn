// controller-window W2 (PLAN 3.5's Phone column, 6 W2): the controller window on a phone, in the page. At 390 px the bar sits above the
// bottom tabs and open the window is a sheet with two tabs, Chat and Inbox; neither makes the page scroll sideways. cw-looks B6 (choice 6):
// the sheet covers the bottom tabs, its own tab row (Chat, Inbox, Close) in their place. The shared
// dash fixture and a private headless browser (CI: policy.tests.browser); the state rules are cwindow.test.mjs's node rows.
// I1 (PLAN 3.6): a link with a question id (#q=Q-n) opens the sheet's Inbox tab on that question; its option cards are one column there (B3: one under 560 px of card).
// reads: engine/dash/index.html, engine/dash/cwindow.mjs, engine/dash/css/cwindow.css, engine/dash/norn/norn.css
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { spawn } from 'node:child_process';
import zlib from 'node:zlib';
import { readThread } from '../engine/lib/chat.mjs';

// the window's and the bottom tabs' boxes, the document's width and the sheet's tabs: one read after each step
const read = `(() => { const r = s => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) }; };
  const w = document.getElementById('cwin');
  return JSON.stringify({ mode: w?.dataset.mode ?? null, hidden: w?.hidden ?? null, win: r('#cwin'), bar: r('#cwin .cw-bar'), tabs: r('#tabs'), box: r('#cw-text'), doc: document.documentElement.scrollWidth, vw: innerWidth,
    sheetTabs: [...document.querySelectorAll('#cwin [role=tab]')].filter(x => x.getClientRects().length).map(x => x.dataset.cwt), stabs: r('#cwin .cw-tabs'), inbox: r('#cwin .cw-inbox') && document.querySelector('#cwin .cw-inbox').textContent }); })()`;

test('the browser: at 390 px the bar sits above the bottom tabs; open, the window is a sheet over them and the document is 390 px wide', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    // a headless window is never narrower than about 500 px (CI: innerWidth 492): the phone's viewport is emulated, as every 390 px row does
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.getElementById('cwin') && !document.getElementById('cwin').hidden`, 90000), 'Lanes painted with the window');
    const min = JSON.parse(await pg.ev(read));
    assert.equal(min.mode, 'minimized', JSON.stringify(min)); assert.ok(min.bar && min.tabs, JSON.stringify(min));
    assert.ok(min.bar.b <= min.tabs.t, `the bar above the bottom tabs: ${JSON.stringify(min)}`); assert.ok(min.bar.l >= 0 && min.bar.r <= 390, JSON.stringify(min));
    assert.ok(min.doc <= min.vw + 1, `no sideways scroll with the bar: ${JSON.stringify(min)}`);
    await pg.ev(`document.querySelector('#cwin .cw-bar').click(), true`);
    assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'sheet'`, 10000), 'the bar opens the sheet');
    const open = JSON.parse(await pg.ev(read));
    // full width = the bottom tabs' width (fixed boxes end where a classic scrollbar starts, when the browser draws one)
    assert.deepEqual({ l: open.win.l, r: open.win.r, t: open.win.t }, { l: 0, r: open.tabs.r, t: 0 }, `a full sheet: ${JSON.stringify(open)}`); assert.ok(open.win.r <= open.vw, JSON.stringify(open));
    assert.ok(open.win.b >= open.tabs.b, `B6: over the bottom tabs: ${JSON.stringify(open)}`); assert.ok(open.box && open.stabs && open.box.b <= open.stabs.t, `its box above its own tab row: ${JSON.stringify(open)}`);
    assert.deepEqual(open.sheetTabs, ['chat', 'inbox']); assert.ok(open.doc <= open.vw + 1, `the document is 390 px wide: ${JSON.stringify(open)}`);
    await pg.ev(`document.querySelector('#cwin [role=tab][data-cwt=inbox]').click(), true`);
    const inbox = JSON.parse(await pg.ev(read));
    assert.match(inbox.inbox ?? '', /Needs you/, JSON.stringify(inbox)); assert.equal(inbox.box, null, 'no box under the inbox'); assert.ok(inbox.doc <= inbox.vw + 1, JSON.stringify(inbox));
  } finally { await pg.close(); await f.done(); }
});

// the option cards of the question the link names: their boxes, the panel's, the document's width
const cards = id => `(() => { const r = e => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top) }; }, q = document.querySelector('#cwin #q-' + ${JSON.stringify(id)});
  return JSON.stringify({ mode: document.getElementById('cwin').dataset.mode, found: !!q, opts: q ? [...q.querySelectorAll('.opt')].map(r) : [], panel: r(document.querySelector('#cwin .cw-inbox')), doc: document.documentElement.scrollWidth, vw: innerWidth }); })()`;

test('the browser: a link with a question id opens the panel on it; at 390 px the option cards are one column with no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.getElementById('cwin') && !document.getElementById('cwin').hidden`, 90000), 'Lanes painted with the window');
    const id = await pg.ev(`fetch('/api/inbox?project=kestrel').then(r => r.json()).then(d => d.items.find(i => i.type === 'question' && (i.options || []).length >= 2).id)`);
    assert.match(id, /^Q-/);
    await pg.ev(`location.hash = '#q=' + ${JSON.stringify(id)}, true`);
    assert.ok(await pg.until(`!!document.querySelector('#cwin #q-' + ${JSON.stringify(id)} + ' .opt')`, 20000), 'the panel draws the question');
    const c = JSON.parse(await pg.ev(cards(id)));
    assert.equal(c.mode, 'sheet', JSON.stringify(c)); assert.ok(c.found && c.opts.length >= 2, JSON.stringify(c));
    // B3 (LOOK.md): under 560 px of card the options are one column - the first two stacked, the same left and right, the second lower
    assert.equal(c.opts[0].l, c.opts[1].l, `the first two cards stacked: ${JSON.stringify(c)}`); assert.equal(c.opts[0].r, c.opts[1].r, JSON.stringify(c)); assert.ok(c.opts[1].t > c.opts[0].t, JSON.stringify(c));
    for (const o of c.opts) assert.ok(o.l >= c.panel.l && o.r <= c.panel.r, `inside the panel: ${JSON.stringify(c)}`);
    assert.ok(c.doc <= c.vw + 1, `no sideways scroll: ${JSON.stringify(c)}`);
  } finally { await pg.close(); await f.done(); }
});

// X2a (X2-PLAN 3): the window reads its own feed - a fresh load on Lanes shows the project's run, check-in and merge rows (GET /api/home's
// events) with no other page visited (X2c: there is no other home of the thread); the rows and its filter are kept over a reload. The keys
// of the rows that are not chat lines, in the window's thread
const sideKeys = `JSON.stringify([...document.querySelectorAll('#cwin #thread li[data-key]')].filter(li => li.dataset.cat !== 'chat').map(li => li.dataset.key).sort())`;

test('the browser: a fresh load on Lanes shows the project\'s run, check-in and merge rows in the window; the rows and its filter are kept over a reload', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]);
  try {
    const api = new Map(((await f.get('/api/home?project=kestrel')).data.events ?? []).map(e => [e.key, e.cat]));
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === 'docked' && !!document.querySelector('#cwin #thread li[data-key]:not([data-cat="chat"])')`, 90000), 'Lanes painted, the window docked (a desktop\'s first open) with its rows');
    const rows = JSON.parse(await pg.ev(sideKeys));
    assert.ok(rows.length > 0, 'the fixture project has rows that are not chat lines');
    assert.deepEqual(rows.filter(k => !api.has(k)), [], 'every row is one of the feed\'s events');
    assert.ok(rows.some(k => api.get(k) === 'run'), `a run row: ${rows.map(k => api.get(k)).join(' ')}`);
    await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: 'floating', open: 'floating' })), true`);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === 'floating'`, 90000), 'Lanes painted with the window open');
    assert.ok(await pg.until(`${sideKeys} === ${JSON.stringify(JSON.stringify(rows))}`, 20000), `the same rows after a reload: ${await pg.ev(sideKeys)} vs ${JSON.stringify(rows)}`);
    await pg.ev(`document.querySelector('#cwin [data-cwf="run"]').click(), true`);
    const shownChat = `[...document.querySelectorAll('#cwin #thread li[data-cat="chat"]')].filter(li => !li.hidden).length`;
    assert.equal(await pg.ev(shownChat), 0, 'runs: no chat row shown');
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.querySelector('#cwin [data-cwf="run"]')?.getAttribute('aria-pressed') === 'true'`, 90000), 'kept over a reload');
    assert.equal(await pg.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), true, 'no sideways scroll');
  } finally { await pg.close(); await f.done(); }
});

// cw-looks B1 (RM-b-99, LOOK F1): at 452 px the head was wider than the window - Float cut in half, Dock and Max out of reach, a Tab onto
// Max scrolled the whole window sideways. With the longest content the head meets (a turn running, a 29-letter project: written into the
// head's own nodes, as a paint would), every place button ends inside the window, and a focus on the last one scrolls nothing
const tools = `(() => { const w = document.getElementById('cwin'), wr = w.getBoundingClientRect();
  return JSON.stringify({ mode: w.dataset.mode, narrow: w.dataset.narrow, win: Math.round(wr.right), w: Math.round(wr.width), scroll: w.scrollLeft, headScroll: w.querySelector('.cw-head').scrollLeft, doc: document.documentElement.scrollWidth, vw: innerWidth,
    btns: [...w.querySelectorAll('.cw-head [data-cw]')].filter(b => b.getClientRects().length).map(b => [b.dataset.cw, Math.round(b.getBoundingClientRect().right)]) }); })()`;
const longest = `(() => { const h = document.querySelector('#cwin .cw-head'), name = 'northwind-fulfilment-pilot-xy'; for (const p of h.querySelectorAll('.cw-proj')) p.textContent = name;
  const o = h.querySelector('.cw-switch option:checked'); if (o) o.textContent = name;
  const s = h.querySelector('.cw-state'); s.querySelector('.cw-words').textContent = 'running Bash · 0:02'; s.title = 'running Bash · 0:02'; s.dataset.clock = '0:02'; s.querySelector('.cw-dot').classList.add('busy'); s.classList.add('busy'); return name.length; })()`;

test('the browser: at 452 px, floating and docked, every place button ends inside the window and a focus on the last scrolls nothing', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]);
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);   // the page's origin first: its localStorage holds the place
    for (const mode of ['floating', 'docked']) {
      await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: '${mode}', open: '${mode}' })), true`);
      await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
      assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === '${mode}'`, 90000), `Lanes painted with the window ${mode}`);
      assert.equal(await pg.ev(longest), 29, 'a 29-letter project');
      const r = JSON.parse(await pg.ev(tools));
      assert.ok(r.w <= 460 && r.narrow === 'true', `${mode}: a narrow window: ${JSON.stringify(r)}`); assert.equal(r.btns.length, 4, `${mode}: the four places: ${JSON.stringify(r)}`);
      for (const [m, right] of r.btns) assert.ok(right <= r.win, `${mode}: ${m} ends inside the window: ${JSON.stringify(r)}`);
      await pg.ev(`document.querySelector('#cwin .cw-head [data-cw="maximized"]').focus(), true`);
      const after = JSON.parse(await pg.ev(tools));
      assert.equal(after.scroll, 0, `${mode}: a focus on Max scrolls nothing: ${JSON.stringify(after)}`); assert.equal(after.headScroll, 0, `${mode}: nor the head: ${JSON.stringify(after)}`); assert.ok(after.doc <= after.vw + 1, `${mode}: no sideways scroll: ${JSON.stringify(after)}`);
    }
  } finally { await pg.close(); await f.done(); }
});

// cw-looks B2 (RM-b-99, LOOK F2 F27): at 452 px the six filters were two rows ("merges" alone); docked, a 5 px stub of the ornamented frame
// stood at the window's right edge (the frame's image 16 px on all four sides, the border on the left only). The filters' tops and the
// docked window's computed right border and border-image width
const edges = `(() => { const w = document.getElementById('cwin'), cs = getComputedStyle(w), fb = [...w.querySelectorAll('.cw-filters [data-cwf]')].filter(b => b.getClientRects().length);
  return JSON.stringify({ mode: w.dataset.mode, w: Math.round(w.getBoundingClientRect().width), tops: [...new Set(fb.map(b => Math.round(b.getBoundingClientRect().top)))], n: fb.length,
    right: cs.borderRightWidth, img: cs.borderImageWidth, doc: document.documentElement.scrollWidth, vw: innerWidth }); })()`;

test('the browser: at 452 px the six filters are one row; docked, the window paints no frame edge on its right', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]);
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    for (const mode of ['floating', 'docked']) {
      await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: '${mode}', open: '${mode}' })), true`);
      await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
      assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === '${mode}'`, 90000), `Lanes painted with the window ${mode}`);
      const r = JSON.parse(await pg.ev(edges));
      assert.equal(r.n, 6, `${mode}: six filters: ${JSON.stringify(r)}`); assert.equal(r.tops.length, 1, `${mode}: one row: ${JSON.stringify(r)}`); assert.ok(r.doc <= r.vw + 1, JSON.stringify(r));
      // the Norn look's image widths are top right bottom left; the classic look draws no image (one plain number). The browser writes a
      // zero image width as `0`, not `0px` (a border width is always px), so the widths compare as numbers
      if (mode === 'docked') { const iw = r.img.split(/\s+/); assert.equal(r.right, '0px', `no border on the right: ${JSON.stringify(r)}`); if (iw.length > 1) { assert.equal(parseFloat(iw[1]), 0, `the frame's image on the left only: ${JSON.stringify(r)}`); assert.ok(parseFloat(iw[3]) > 0, `the frame's image still on the left: ${JSON.stringify(r)}`); } }
    }
  } finally { await pg.close(); await f.done(); }
});

// cw-looks B4 (LOOK F12): a refused send is said once, in the thread - no banner across the page, the words not put back in the box;
// its Retry (the retry icon and its word) is the one act, 28 px tall
test('the browser: a refused send in the window raises no page banner; its Retry is 28 px tall and the box stays empty', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]);
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('#cw-text')`, 90000), 'Lanes painted with the window');
    await pg.ev(`(() => { const f0 = window.fetch; window.fetch = (u, o) => String(u).startsWith('/api/chat/send') ? Promise.resolve(new Response(JSON.stringify({ error: 'the home is away' }), { status: 409, headers: { 'content-type': 'application/json' } })) : f0(u, o);
      const t = document.querySelector('#cw-text'); t.focus(); t.value = 'are you there'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#cwin [data-act=chat-send]').click(); return true; })()`);
    assert.match(await pg.until(`document.querySelector('#thread .ev-failed')?.textContent`, 20000), /not sent: the home is away[\s\S]*are you there[\s\S]*Retry/, 'said in the thread');
    const r = JSON.parse(await pg.ev(`JSON.stringify({ banner: document.querySelector('#error')?.textContent ?? '', box: document.querySelector('#cw-text').value, h: Math.round(document.querySelector('#thread .ev-failed [data-act=chat-retry]').getBoundingClientRect().height), svg: !!document.querySelector('#thread .ev-failed [data-act=chat-retry] svg') })`));
    assert.equal(r.banner, '', `no page banner: ${JSON.stringify(r)}`); assert.equal(r.box, '', `the words stay in the thread, not back in the box: ${JSON.stringify(r)}`);
    assert.equal(r.h, 28, `Retry is 28 px tall: ${JSON.stringify(r)}`); assert.ok(r.svg, 'with its icon');
  } finally { await pg.close(); await f.done(); }
});
// CI-49044869201 (RM-b-115): a send made while the window's first tail read was out was painted into the list that read then replaced, and
// nothing drew it again (the row above, red on a loaded runner). The tail's answer is held (window.__tail() hands it over; 30 s at most)
test('CI-49044869201 (b) the browser: a send made before the thread\'s first load keeps its sending row, then its failed row and Retry', { skip: skipWhy, timeout: 180000 }, async t => {
  const f = await fixture(), pg = await openPage([1440, 900]);
  try {
    await pg.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const f0 = window.fetch; let go; const gate = new Promise(r => { go = r; setTimeout(r, 30000); }); window.__tail = go; window.__tailOut = 0;
      window.fetch = (u, o) => { const p = f0(u, o); if (!String(u).includes('/api/chat/tail?')) return p; window.__tailOut++; return p.then(r => gate.then(() => { window.__tailOut--; return r; })); }; })()` });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('#cw-text')`, 90000), 'Lanes painted with the window');
    assert.ok(await pg.until(`window.__tailOut > 0`, 10000), 'the window\'s first tail read is out');
    const sends = `[...document.querySelectorAll('[data-act="chat-send"]')].map(b => b.disabled)`, sending = `document.querySelector('#thread .ev-sending')?.textContent ?? ''`;
    await pg.ev(`(() => { document.querySelector('#thread ol.thread').dataset.old = '1'; const f0 = window.fetch; let no; const held = new Promise(r => { no = r; }); window.__refuse = () => no();
      window.fetch = (u, o) => String(u).startsWith('/api/chat/send') ? held.then(() => new Response(JSON.stringify({ error: 'the home is away' }), { status: 409, headers: { 'content-type': 'application/json' } })) : f0(u, o);
      const t = document.querySelector('#cw-text'); t.focus(); t.value = 'are you there'; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#cwin [data-act=chat-send]').click(); return true; })()`);
    assert.match(await pg.until(sending, 10000), /are you there/, 'the sending row'); assert.ok((await pg.ev(sends)).every(Boolean), 'every Send disabled');
    await pg.ev(`window.__tail(), true`);
    assert.ok(await pg.until(`(e => !!e && !e.dataset.old)(document.querySelector('#thread ol.thread'))`, 20000), 'the tail answered: a fresh list');
    assert.match(await pg.ev(sending), /are you there/, 'the sending row is still there'); assert.ok((await pg.ev(sends)).every(Boolean), 'every Send still disabled');
    t.diagnostic(`the sending row in the thread's view after the first fill: ${await pg.ev(`(a => (b => b.top >= a.top && b.bottom <= a.bottom + 1)(document.querySelector('#thread .ev-sending').getBoundingClientRect()))(document.querySelector('#thread').getBoundingClientRect())`)}`);   // not asserted: the scroll rules are not this stage's
    await pg.ev(`window.__refuse(), true`);
    assert.match(await pg.until(`document.querySelector('#thread .ev-failed')?.textContent`, 20000), /not sent: the home is away[\s\S]*are you there[\s\S]*Retry/, 'the failed row and Retry');
    const r = JSON.parse(await pg.ev(`JSON.stringify({ banner: document.querySelector('#error')?.textContent ?? '', box: document.querySelector('#cw-text').value, sends: ${sends} })`));
    assert.equal(r.banner, '', `no page banner: ${JSON.stringify(r)}`); assert.equal(r.box, '', `the box empty: ${JSON.stringify(r)}`); assert.ok(r.sends.length && !r.sends.some(Boolean), `every Send enabled: ${JSON.stringify(r)}`);
  } finally { await pg.close(); await f.done(); }
});

// cw-looks B6 (RM-b-99, LOOK F6 F18 F20, owner choice 6): on the phone a quarter of the screen was chrome before the first line, "/" showed
// no menu (it hung above the sheet, off the screen) and "...", Min and the box were under 44 px. The sheet over the page's nav, the thread's
// first line, the "/" menu, the controls of the head, the filter row, the view row and the tab row, the document's width
const sheet = `(() => { const r = e => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; }, q = s => document.querySelector(s), on = e => !!e && e.getClientRects().length > 0;
  const first = [...document.querySelectorAll('#cwin #thread ol.thread > li')].find(on), ctl = [...document.querySelectorAll('#cwin .cw-head button, #cwin .cw-head select, #cwin .cw-filters button, #cwin .cw-views button, #cwin .cw-tabs button')].filter(on);
  return JSON.stringify({ mode: q('#cwin').dataset.mode, win: r(q('#cwin')), nav: r(q('#tabs')), first: first ? r(first) : null, box: on(q('#cw-text')) ? r(q('#cw-text')) : null, menu: on(q('#cw-slash')) ? r(q('#cw-slash')) : null, opts: document.querySelectorAll('#cw-slash [role=option]').length,
    small: ctl.map(e => [e.dataset.cwf || e.dataset.cwv || e.dataset.cwt || e.dataset.cwp || e.className, r(e)]).filter(([, b]) => b.w < 44 || b.h < 44), n: ctl.length, doc: document.documentElement.scrollWidth, vw: innerWidth }); })()`;

test('the browser: at 390 px the sheet covers the page\'s nav, the thread starts by 130 px, "/" shows its menu above the box, every control is 44 x 44', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.getElementById('cwin') && !document.getElementById('cwin').hidden`, 90000), 'Lanes painted with the window');
    await pg.ev(`document.querySelector('#cwin .cw-bar').click(), true`);
    assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'sheet' && !!document.querySelector('#cwin #thread ol.thread > li')`, 20000), 'the sheet with its thread');
    const s = JSON.parse(await pg.ev(sheet));
    assert.ok(s.win.t === 0 && s.win.b >= s.nav.b && s.win.l === 0, `the whole screen, over the page's nav: ${JSON.stringify(s)}`);
    assert.ok(s.first && s.first.t <= 130, `the thread's first line by 130 px: ${JSON.stringify(s)}`);
    assert.deepEqual(s.small, [], `every control of the head, the filter row and the tab row 44 x 44 at least: ${JSON.stringify(s)}`); assert.ok(s.n >= 10, JSON.stringify(s));
    assert.ok(s.doc <= s.vw + 1, `nothing scrolls sideways: ${JSON.stringify(s)}`);
    await pg.ev(`(() => { const t = document.getElementById('cw-text'); t.focus(); t.value = '/'; t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    assert.ok(await pg.until(`!document.getElementById('cw-slash').hidden`, 10000), 'a typed "/" opens the menu');
    const m = JSON.parse(await pg.ev(sheet));
    assert.ok(m.menu && m.menu.t >= m.win.t && m.menu.b <= m.box.t + 1 && m.menu.h > 40, `the menu inside the sheet, above the box: ${JSON.stringify(m)}`);
    await pg.ev(`document.querySelector('#cwin [role=tab][data-cwt=inbox]').click(), true`);
    assert.ok(await pg.until(`!!document.querySelector('#cwin .cw-views [data-cwv]') && document.querySelector('#cwin .cw-views').getClientRects().length > 0`, 10000), 'the sheet\'s Inbox tab');
    const i = JSON.parse(await pg.ev(sheet));
    assert.deepEqual(i.small, [], `the view row's cells 44 x 44 at least: ${JSON.stringify(i)}`); assert.ok(i.doc <= i.vw + 1, `nothing scrolls sideways: ${JSON.stringify(i)}`);
  } finally { await pg.close(); await f.done(); }
});

// cw-looks B7 (RM-b-99): the minimized bar's bell + 5 sat 44 px above the nav's INBOX 5, the one count twice. X2e: the nav has no Inbox
// badge now (the bar is Lanes, Runs, More), so the minimized bar is where the count shows, inside 390 px
test('the browser: at 390 px the minimized bar shows the needs-you count, the nav no Inbox badge', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === 'minimized' && !!document.querySelector('#cwin .cw-count')?.getClientRects().length`, 90000), 'Lanes painted with the bar and an open question');
    const b = JSON.parse(await pg.ev(`(() => { const r = document.querySelector('#cwin .cw-bar').getBoundingClientRect(); return JSON.stringify({ count: getComputedStyle(document.querySelector('#cwin .cw-count')).display,
      badge: document.querySelector('#cwin .cw-count').getBoundingClientRect().height, nav: !!document.querySelector('#tabs .count'), l: r.left, r: r.right, vw: innerWidth }); })()`));
    assert.notEqual(b.count, 'none', `the bar's count shows: ${JSON.stringify(b)}`); assert.ok(b.badge > 0, `the bar's count has its height: ${JSON.stringify(b)}`); assert.equal(b.nav, false, `the nav has no badge: ${JSON.stringify(b)}`);
    assert.ok(b.l >= 0 && b.r <= 390, `the bar inside 390 px: ${JSON.stringify(b)}`);
  } finally { await pg.close(); await f.done(); }
});

// cw-scroll B9 (RM-b-99, the owner 9 Dec: the controller chat "always starts scrolled to the very beginning"). A chat of many screens
// (the thread file written before the page loads: 26 turns, inside the first read's 80 lines); a line that arrives is Norn's own answer
// to /help (an owner line and Norn's, on the stream: no model). The thread's newest row against the scroller's content box, and its place
const longChat = f => { const d = path.join(f.pa.state, 'chat'), t0 = Date.now() - 3 * 3600e3, at = k => new Date(t0 + k * 60e3).toISOString(), L = [{ ts: at(0), seg: 1, kind: 'segment', n: 1, why: 'first' }];
  for (let k = 1; k <= 26; k++) L.push({ ts: at(k), seg: 1, kind: 'owner', text: `Turn ${k}: where does the seabed lane stand, and what is left before B${k} can land?` },
    { ts: at(k), seg: 1, kind: 'text', text: `Turn ${k}. The seabed lane ran B${k - 1} to the end: its rows are green and its notes are written.\n\nBefore B${k} lands: the tile cache's cap, one review and the merge. Nothing needs you yet.` }, { ts: at(k), seg: 1, kind: 'turn', ok: true });
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'thread.jsonl'), L.map(x => JSON.stringify(x)).join('\n') + '\n'); };
const endOf = `(() => { const s = document.getElementById('thread'), li = [...s.querySelectorAll('ol.thread > li')].filter(e => e.getClientRects().length).at(-1), b = s.getBoundingClientRect(), pb = parseFloat(getComputedStyle(s).paddingBottom) || 0;
  return JSON.stringify({ rows: s.querySelectorAll('ol.thread > li[data-key]').length, top: Math.round(s.scrollTop), screens: Math.round(s.scrollHeight / s.clientHeight * 10) / 10, last: li ? Math.round(li.getBoundingClientRect().bottom) : null, box: Math.round(b.bottom - pb), boxTop: Math.round(b.top) }); })()`;
const frames = `new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`;
// CI-49705545253: a wheel's glide is read at its end - the thread's first scrollend after the wheel event - not when two reads 150 ms apart
// agree (a glide that paused on a loaded runner was read 265 px into its 600). The trace (top, clientHeight, scrollHeight per scroll) says
// in a red whether the glide was cut (a resize that followed the end: its clientHeight or scrollHeight moved) or was short
const wheelUp = async (pg, x, y) => { await pg.ev(`(s => { const t = []; window.__wheel = { t, end: new Promise(r => s.addEventListener('wheel', () => s.addEventListener('scrollend', () => r(true), { once: true }), { once: true })) };
  s.addEventListener('scroll', () => t.push([Math.round(s.scrollTop), s.clientHeight, s.scrollHeight])); return true; })(document.getElementById('thread'))`);
  await pg.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -600 });
  assert.equal(await pg.ev(`Promise.race([window.__wheel.end, new Promise(r => setTimeout(() => r(false), 5000))])`), true, `the wheel's scroll ended (scrollend): ${await pg.ev('JSON.stringify(window.__wheel.t)')}`);
  return { up: JSON.parse(await pg.ev(endOf)).top, trace: await pg.ev('JSON.stringify(window.__wheel.t)') }; };
async function followRow([w, h], phone) {
  const f = await fixture(), pg = await openPage([w, h]); longChat(f);
  try {
    if (phone) await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.querySelectorAll('#cwin #thread ol.thread > li[data-key]').length >= 52`, 90000), 'Lanes painted with the window and its tail');
    if (phone) { await pg.ev(`document.querySelector('#cwin .cw-bar').click(), true`); assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'sheet'`, 10000), 'the bar opens the sheet: the tail came while it was minimized'); }
    await pg.ev(frames);
    const a = JSON.parse(await pg.ev(endOf));
    assert.ok(a.screens >= 3, `a chat of three screens at least: ${JSON.stringify(a)}`);
    assert.ok(a.last <= a.box + 1 && a.last >= a.box - 4, `the first paint shows the newest row at the scroller's bottom edge: ${JSON.stringify(a)}`);
    const say = async () => { const n = JSON.parse(await pg.ev(endOf)).rows; assert.equal((await f.post('/api/chat/send', { project: 'kestrel', text: '/help' })).status, 200);
      assert.ok(await pg.until(`document.querySelectorAll('#cwin #thread ol.thread > li[data-key]').length > ${n}`, 20000), 'the line arrived'); await pg.ev(frames); return JSON.parse(await pg.ev(endOf)); };
    const b = await say();
    assert.ok(b.last <= b.box + 1 && b.last >= b.box - 4, `at the end, a new line keeps the end in view: ${JSON.stringify(b)}`);
    const x = Math.round(w > 700 ? w - 230 : w / 2), y = b.boxTop + 120;
    const { up, trace } = await wheelUp(pg, x, y);
    assert.ok(up <= b.top - 500, `the wheel scrolled up about 600 px: ${b.top} -> ${up}, scrolls ${trace}`);
    const c = await say();
    assert.ok(Math.abs(c.top - up) <= 1, `scrolled up, a new line does not move the place: ${up} -> ${JSON.stringify(c)}`);
    assert.equal(await pg.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), true, 'no sideways scroll');
  } finally { await pg.close(); await f.done(); }
}
test('the browser: at 1440 x 900 the docked window\'s first paint shows the newest message at the bottom; a new line follows at the end, not after a scroll up', { skip: skipWhy, timeout: 180000 }, () => followRow([1440, 900], false));
test('the browser: at 390 x 844 the sheet opened from the bar shows the newest message at the bottom; a new line follows at the end, not after a scroll up', { skip: skipWhy, timeout: 180000 }, () => followRow([390, 844], true));

// cw-scroll B10 (RM-b-99): scrolled up, the chat's "newest" button (chatview.mjs) lies over the thread's foot: it covers neither the box, Send
// nor (390) the sheet's tab row, and moves no row (the thread's height and its first shown row's y are the same with it hidden by hand); two
// lines that arrive (/help: his line and Norn's) are its count; a real click puts the newest row at the scroller's bottom and it goes
const newest = `(() => { const r = e => { if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height) }; };
  const s = document.getElementById('thread'), btn = document.querySelector('#cwin .chat-newest'), y = s.getBoundingClientRect().top;
  const look = () => { const li = [...s.querySelectorAll('ol.thread > li')].find(e => e.getClientRects().length && e.getBoundingClientRect().bottom > y); return { sh: s.scrollHeight, y: li ? Math.round(li.getBoundingClientRect().top) : null }; };
  const with_ = look(), shown = r(btn), was = btn.hidden; btn.hidden = true; const without = look(); btn.hidden = was;
  return JSON.stringify({ btn: shown, text: btn.textContent.trim(), label: btn.getAttribute('aria-label'), box: r(document.getElementById('cw-text')), send: r(document.querySelector('#cwin .cw-box > button.send')), tabs: r(document.querySelector('#cwin .cw-tabs')), with_, without }); })()`;
const apart = (a, b) => !a || !b || a.b <= b.t || a.t >= b.b || a.r <= b.l || a.l >= b.r;
async function newestRow([w, h], phone) {
  const f = await fixture(), pg = await openPage([w, h]); longChat(f);
  try {
    if (phone) await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.querySelectorAll('#cwin #thread ol.thread > li[data-key]').length >= 52`, 90000), 'Lanes painted with the window and its tail');
    if (phone) { await pg.ev(`document.querySelector('#cwin .cw-bar').click(), true`); assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'sheet'`, 10000), 'the sheet'); }
    await pg.ev(frames);
    assert.equal(JSON.parse(await pg.ev(newest)).btn, null, 'at the end: no button');
    const a = JSON.parse(await pg.ev(endOf)), x = Math.round(w > 700 ? w - 230 : w / 2);
    const { up, trace } = await wheelUp(pg, x, a.boxTop + 120);
    assert.ok(up <= a.top - 500, `the wheel scrolled up about 600 px: ${a.top} -> ${up}, scrolls ${trace}`);
    await pg.ev(frames);
    const n = JSON.parse(await pg.ev(newest));
    assert.ok(n.btn, `scrolled up: the button shows: ${JSON.stringify(n)}`); assert.equal(n.text, 'newest', JSON.stringify(n));
    assert.ok(apart(n.btn, n.box) && apart(n.btn, n.send) && apart(n.btn, n.tabs), `it covers neither the box, Send nor the tab row: ${JSON.stringify(n)}`);
    assert.deepEqual(n.with_, n.without, `it moves no row: the thread's height and the first shown row's y are the same without it: ${JSON.stringify(n)}`);
    if (phone) assert.ok(n.btn.h >= 44, `44 px under a thumb: ${JSON.stringify(n)}`);
    const k = JSON.parse(await pg.ev(endOf)).rows; assert.equal((await f.post('/api/chat/send', { project: 'kestrel', text: '/help' })).status, 200);
    assert.ok(await pg.until(`document.querySelectorAll('#cwin #thread ol.thread > li[data-key]').length >= ${k + 2}`, 20000), 'his line and Norn\'s arrived');
    await pg.ev(frames);
    const c = JSON.parse(await pg.ev(newest)), cx = Math.round((c.btn.l + c.btn.r) / 2), cy = Math.round((c.btn.t + c.btn.b) / 2);
    assert.match(c.text, /^newest · 2$/, JSON.stringify(c)); assert.equal(c.label, '2 new messages, go to the newest');
    assert.ok(Math.abs(JSON.parse(await pg.ev(endOf)).top - up) <= 1, 'the place did not move');
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await pg.send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: 'left', clickCount: 1 });
    await pg.ev(frames); await pg.ev(frames);
    const e = JSON.parse(await pg.ev(endOf));
    assert.ok(e.last <= e.box + 1 && e.last >= e.box - 4, `a click puts the newest row at the scroller's bottom: ${JSON.stringify(e)}`);
    assert.equal(JSON.parse(await pg.ev(newest)).btn, null, 'and the button is gone');
    // B10b: the press leaves the focus on the scroller (not the page body): Page Up and End scroll the thread; at its end Tab goes on to the box
    assert.equal(await pg.ev(`document.activeElement?.id`), 'thread', 'the focus on the thread\'s scroller');
    const key = async d => { for (const type of ['keyDown', 'keyUp']) await pg.send('Input.dispatchKeyEvent', { type, ...d }); };
    await key({ key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 }); let pu = e.top; for (let i = 0; i < 20 && pu >= e.top - 100; i++) { await new Promise(r => setTimeout(r, 100)); pu = JSON.parse(await pg.ev(endOf)).top; }
    assert.ok(pu < e.top - 100, `Page Up scrolls the thread: ${e.top} -> ${pu}`);
    // end-hold: until's timeout says only "last value false" and the page's state; the red adds where the thread stopped
    const stopped = `(() => { const s = document.getElementById('thread'); return JSON.stringify({ top: s.scrollTop, gap: s.scrollHeight - s.scrollTop - s.clientHeight, height: s.scrollHeight, button: document.querySelector('#cwin .chat-newest').hidden ? 'hidden' : 'shown', focus: document.activeElement?.id ?? null }); })()`;
    await key({ key: 'End', code: 'End', windowsVirtualKeyCode: 35 }); await pg.until(`(() => { const s = document.getElementById('thread'); return s.scrollHeight - s.scrollTop - s.clientHeight < 4 && document.querySelector('#cwin .chat-newest').hidden; })()`, 5000)
      .catch(async e => assert.fail(`End: back at the end, no button - the thread stopped at ${await pg.ev(stopped)}\n${e.message}`));
    // CI-48951203380: the hold ended at the first scrollend - the jump's own (an instant scroll fires one) - and a glide's rest after it pulled
    // the thread 103 px short with the button. A scroll that no input of his started (here: the rest, after End's scrollends) keeps the end
    await pg.ev(frames); await pg.ev(frames); await pg.ev(`(() => { document.getElementById('thread').scrollTop -= 103; return true; })()`);
    await pg.until(`(() => { const s = document.getElementById('thread'); return s.scrollHeight - s.scrollTop - s.clientHeight < 4 && document.querySelector('#cwin .chat-newest').hidden; })()`, 5000)
      .catch(async e => assert.fail(`a rest after End's scrollend: the end held, no button - the thread stopped at ${await pg.ev(stopped)}\n${e.message}`));
    await key({ key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); assert.equal(await pg.ev(`document.activeElement?.id`), 'cw-text', 'Tab goes on to the box');
    const g = JSON.parse(await pg.ev(endOf)); await pg.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y: g.boxTop + 120, deltaX: 0, deltaY: -600 });
    assert.ok(await pg.until(`!document.querySelector('#cwin .chat-newest').hidden`, 5000), `his wheel ends the hold: a scroll up shows the button - ${await pg.ev(stopped)}`);
    assert.equal(await pg.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), true, 'no sideways scroll');
  } finally { await pg.close(); await f.done(); }
}
test('the browser: at 1440 x 900, scrolled up in the docked window, a "newest" button over the thread counts the new lines and a click goes to the end', { skip: skipWhy, timeout: 180000 }, () => newestRow([1440, 900], false));
test('the browser: at 390 x 844, scrolled up in the sheet, a "newest" button of 44 px over the thread counts the new lines and a click goes to the end', { skip: skipWhy, timeout: 180000 }, () => newestRow([390, 844], true));

// cw-scroll B10b (RM-b-99, the controller's look of B10): the Norn look squares every button (norn.css), but in the sheet the newest button
// was a 22 px pill - the sheet's rule (0,3,0) beat the look's button rule (0,2,1) - so one button had two shapes in one look. Under the
// Norn look it is square in every mode with the look's hard shadow (no blur); the classic look keeps its pill. Its computed corner and shadow
const shape = `(() => { const cs = getComputedStyle(document.querySelector('#cwin .chat-newest')); return JSON.stringify({ mode: document.getElementById('cwin').dataset.mode, rad: cs.borderTopLeftRadius, shadow: cs.boxShadow, h: cs.height }); })()`;
test('the browser: the "newest" button is square with a hard shadow under the Norn look (1440 docked and floating, the 390 sheet), a pill under the classic look', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture();
  try {
    for (const [look, theme, [w, h], mode] of [['norn', 'dark', [1440, 900], 'docked'], ['norn', 'light', [1440, 900], 'floating'], ['norn', 'dark', [390, 844], 'sheet'], ['norn', 'light', [390, 844], 'sheet'], ['classic', 'light', [1440, 900], 'docked'], ['classic', 'light', [390, 844], 'sheet']]) {
      const pg = await openPage([Math.max(w, 500), h]), U = `${f.url}/?project=kestrel&tab=lanes&look=${look}&theme=${theme}`;
      try {
        if (w < 700) await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
        await pg.go(U); assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
        await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: '${mode === 'sheet' ? 'docked' : mode}', open: '${mode === 'sheet' ? 'docked' : mode}' })), true`);   // a phone shows a stored open mode as the sheet
        await pg.go(U); assert.ok(await pg.until(`document.getElementById('cwin')?.dataset.mode === '${mode}' && !!document.querySelector('#cwin .chat-newest')`, 90000), `the window ${mode} with its button`);
        const s = JSON.parse(await pg.ev(shape)), at = `${look} ${theme} ${w} ${mode}: ${JSON.stringify(s)}`;
        if (look === 'norn') { const px = (s.shadow.match(/-?[\d.]+px/g) ?? []).map(parseFloat);
          assert.equal(s.rad, '0px', `square: ${at}`); assert.ok(px.length >= 3 && px[0] > 0 && px[1] > 0 && px[2] === 0, `a hard offset shadow, no blur: ${at}`); }
        else assert.notEqual(s.rad, '0px', `the classic pill: ${at}`);
        assert.equal(s.h, w < 700 ? '44px' : '30px', `its height unchanged: ${at}`);
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

// cw-scroll B11 (RM-b-99, LOOK F8): minimized on a desktop the bar (right:16px;bottom:16px) lay over the last 36 to 66 px of a page scrolled
// to its end. The Lanes page (taller than the viewport) scrolled to its end: its last shown row ends at or above the window's top edge in
// both looks, no sideways scroll; docked there is no foot. At 390 the bar above the bottom tabs keeps B6's foot
const foot = `(() => { const kids = [...document.getElementById('main').children].filter(e => e.getClientRects().length), last = Math.max(...kids.map(e => e.getBoundingClientRect().bottom)), w = document.getElementById('cwin');
  return JSON.stringify({ mode: w.dataset.mode, last: Math.round(last), win: Math.round(w.getBoundingClientRect().top), bar: Math.round(document.querySelector('#cwin .cw-bar').getBoundingClientRect().top), sh: document.documentElement.scrollHeight, vh: innerHeight, doc: document.documentElement.scrollWidth, vw: innerWidth, pb: getComputedStyle(document.body).paddingBottom }); })()`;
test('the browser: minimized at 1440 x 900 (classic and Norn) and at 390 x 844, a page scrolled to its end shows its last row above the bar; docked, no foot', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture();
  try {
    for (const [look, [w, h], mode] of [['classic', [1440, 900], 'minimized'], ['norn', [1440, 900], 'minimized'], ['norn', [1440, 900], 'docked'], ['norn', [390, 844], 'minimized']]) {
      const pg = await openPage([Math.max(w, 500), h]), U = `${f.url}/?project=kestrel&tab=lanes&look=${look}&theme=dark`;
      try {
        if (w < 700) await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
        await pg.go(U); assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
        await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: '${mode}', open: 'docked' })), true`);
        await pg.go(U); assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === '${mode}'`, 90000), `the window ${mode}`);
        await pg.ev(`scrollTo(0, document.documentElement.scrollHeight), true`); await pg.ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
        const e = JSON.parse(await pg.ev(foot)), at = `${look} ${w} ${mode}: ${JSON.stringify(e)}`;
        assert.ok(e.doc <= e.vw, `no sideways scroll: ${at}`);
        if (mode === 'docked') { assert.equal(e.pb, '0px', `docked: no foot: ${at}`); continue; }
        assert.ok(e.sh > e.vh, `a page taller than the viewport: ${at}`); assert.ok(e.last <= (w < 700 ? e.bar : e.win), `its last row ends at or above the bar: ${at}`);
        if (w > 700) assert.ok(e.win - e.last <= 18, `the foot no higher than it must be: at most main's 18 px of air: ${at}`);
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

// cw-scroll B13 (RM-b-99, the controller's look at B12): in the sheet a path's copy control was a framed 44 px box in the sentence, its line
// pushed apart. A thread line with two paths in brackets and a done card whose title ends in a path, in both looks: for each path the rules
// as numbers - the control's border at rest (1), the line pitch of its paragraph and its title's height against a title with no path (2), its
// in-flow width (3), its box and every control or link it reaches over, hit at its own middle (4), the icon against the path's last line (5)
const pathLines = f => { const d = path.join(f.pa.state, 'chat'), at = k => new Date(Date.now() - (10 - k) * 60e3).toISOString();
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'thread.jsonl'), [{ ts: at(0), seg: 1, kind: 'segment', n: 1, why: 'first' },
    { ts: at(1), seg: 1, kind: 'text', text: 'The retry helper is the one the lanes share (engine/lib/retry.mjs), and its test (tests/retry.test.mjs) holds the backoff.' },
    { ts: at(2), seg: 1, kind: 'done', title: 'Revoked the order on tiles/index.mjs', lines: ['the order is revoked'] }, { ts: at(3), seg: 1, kind: 'done', title: 'Stopped the seabed lane', lines: ['nothing left running'] }].map(x => JSON.stringify(x)).join('\n') + '\n'); };
const copyAt = which => `(() => { const s = ${which === 'bracket' ? `[...document.querySelectorAll('#cwin #thread .txt .pnb .ppath')].find(e => e.textContent.includes('retry.mjs'))` : `[...document.querySelectorAll('#cwin #thread .ttl .ppath')].find(e => e.textContent.includes('tiles/index.mjs'))`};
  s.scrollIntoView({ block: 'center' }); const b = s.querySelector('.pcopy'), cs = getComputedStyle(b), r = b.getBoundingClientRect(), ic = b.querySelector('svg').getBoundingClientRect(), pp = s.querySelector('.pp'), mid = q => q.top + q.height / 2;
  const last = [...([...pp.querySelectorAll('.ps')].at(-1) ?? pp).getClientRects()].at(-1), para = s.closest('.txt, .ttl'), tops = [], w = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) { if (n.parentElement.closest('.ppath')) continue; for (let i = 0; i < n.length; i++) { if (!n.data[i].trim()) continue; const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + 1); const t = g.getClientRects()[0]?.top; if (t != null && !tops.some(x => Math.abs(x - t) < 4)) tops.push(t); } }
  tops.sort((a, c) => a - c); const pitch = tops.slice(1).map((t, i) => t - tops[i]), bare = [...document.querySelectorAll('#cwin #thread .ttl')].find(e => e.textContent.includes('Stopped the seabed lane'));
  const taken = [...document.querySelectorAll('#cwin a, #cwin button')].filter(e => e !== b && !e.contains(b) && e.getClientRects().length).map(e => [e, e.getBoundingClientRect()]).filter(([, q]) => q.right > r.left && q.left < r.right && q.bottom > r.top && q.top < r.bottom)
    .filter(([e, q]) => { const h = document.elementFromPoint(q.left + q.width / 2, mid(q)); return !(h && (h === e || e.contains(h))); }).map(([e]) => e.className || e.tagName);
  return JSON.stringify({ border: cs.borderTopWidth, w: r.width, h: r.height, flow: r.width + parseFloat(cs.marginLeft) + parseFloat(cs.marginRight), pitch, ttl: para.matches('.ttl') ? para.getBoundingClientRect().height : null, bare: bare.getBoundingClientRect().height,
    self: (h => h === b || b.contains(h))(document.elementFromPoint(r.left + r.width / 2, mid(r))), taken, off: mid(ic) - mid(last), doc: document.documentElement.scrollWidth, vw: innerWidth }); })()`;
test('the browser: at 390 x 844 (Norn dark, classic light) a path\'s copy control in the sheet has no frame, adds no line height, takes 24 px of the flow, keeps 44 x 44 and its icon on the path\'s line', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(); pathLines(f);
  try {
    for (const [look, theme] of [['norn', 'dark'], ['classic', 'light']]) {
      const pg = await openPage([500, 844]), U = `${f.url}/?project=kestrel&tab=lanes&look=${look}&theme=${theme}`;
      try {
        await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await pg.go(U); assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
        await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: 'docked', open: 'docked' })), true`);   // a phone shows a stored open mode as the sheet
        await pg.go(U); assert.ok(await pg.until(`document.getElementById('cwin')?.dataset.mode === 'sheet' && !!document.querySelector('#cwin #thread .txt .pnb .pcopy') && !!document.querySelector('#cwin #thread .ttl .pcopy')`, 90000), 'the sheet with both paths');
        await pg.ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
        for (const which of ['bracket', 'card']) {
          const m = JSON.parse(await pg.ev(copyAt(which))), at = `${look} ${theme} ${which}: ${JSON.stringify(m)}`;
          assert.equal(m.border, '0px', `1: no frame at rest: ${at}`);
          if (which === 'bracket') assert.ok(m.pitch.length >= 2 && Math.max(...m.pitch) - Math.min(...m.pitch) <= 1, `2: the lines with a path as far apart as the line without: ${at}`);
          else assert.ok(Math.abs(m.ttl - m.bare) <= 1, `2: the title with a path as high as the title without: ${at}`);
          assert.ok(m.flow <= 24, `3: at most 24 px of the flow: ${at}`);
          assert.ok(m.w >= 44 && m.h >= 44 && m.self, `4: its own box 44 x 44, hit at its middle: ${at}`); assert.deepEqual(m.taken, [], `4: no neighbour's tap taken: ${at}`);
          assert.ok(Math.abs(m.off) <= 2, `5: its icon on the path's last line: ${at}`); assert.ok(m.doc <= m.vw + 1, `nothing scrolls sideways: ${at}`);
        }
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

// cw-scroll B14 (RM-b-99): two paths on adjacent lines that end at the same place - their 44 px copy boxes overlap (B13's open case) and the
// later control painted over the earlier one's middle, so a tap on the upper icon copied the lower path; after a copy the control showed "⧉".
// A real click with its point (an element's own .click() carries none) at each icon's middle copies that icon's path; the clipboard is replaced
const stackLine = f => { const d = path.join(f.pa.state, 'chat'), at = k => new Date(Date.now() - (10 - k) * 60e3).toISOString();
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'thread.jsonl'), [{ ts: at(0), seg: 1, kind: 'segment', n: 1, why: 'first' },
    { ts: at(1), seg: 1, kind: 'text', text: 'Changed:\nengine/lib/look.mjs\nengine/lib/mergeq.mjs' }].map(x => JSON.stringify(x)).join('\n') + '\n'); };
const stackIcon = name => `(() => { const s = [...document.querySelectorAll('#cwin #thread .txt .ppath')].find(e => e.textContent.includes(${JSON.stringify(name)})); s.scrollIntoView({ block: 'center' });
  const r = s.querySelector('.pcopy svg').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`;
test('the browser: at 390 x 844 in the sheet, a tap at the middle of a copy icon copies that icon\'s path, not the path a line below or above; after it the control holds its icon again', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(); stackLine(f);
  const pg = await openPage([500, 844]), U = `${f.url}/?project=kestrel&tab=lanes&look=norn&theme=dark`;
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(U); assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
    await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: 'docked', open: 'docked' })), true`);
    await pg.go(U); assert.ok(await pg.until(`document.getElementById('cwin')?.dataset.mode === 'sheet' && [...document.querySelectorAll('#cwin #thread .txt .ppath')].filter(e => /look\\.mjs|mergeq\\.mjs/.test(e.textContent) && e.querySelector('.pcopy svg')).length === 2`, 90000), 'the sheet with the two stacked paths');
    await pg.ev(`(() => { if (!navigator.clipboard) Object.defineProperty(navigator, 'clipboard', { value: {}, configurable: true }); navigator.clipboard.writeText = t => { window.__copied = t; return Promise.resolve(); }; return true; })()`);
    for (const name of ['look.mjs', 'mergeq.mjs']) {
      await pg.ev(`window.__copied = null, new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
      const p = JSON.parse(await pg.ev(stackIcon(name)));
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await pg.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
      assert.ok(await pg.until(`window.__copied != null`, 5000), `a copy at ${JSON.stringify(p)}`);
      assert.equal(await pg.ev(`window.__copied`), `engine/lib/${name}`, `the tap at the middle of ${name}'s icon (${JSON.stringify(p)}) copies its path`);
      await new Promise(r => setTimeout(r, 1500));
      const m = JSON.parse(await pg.ev(`(() => { const b = [...document.querySelectorAll('#cwin #thread .txt .ppath')].find(e => e.textContent.includes(${JSON.stringify(name)})).querySelector('.pcopy'); return JSON.stringify({ svg: !!b.querySelector('svg'), html: b.innerHTML }); })()`));
      assert.ok(m.svg && !m.html.includes('⧉'), `1.5 s after, ${name}'s control holds its icon: ${m.html}`);
    }
    assert.equal(await pg.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), true, 'no sideways scroll');
  } finally { await pg.close(); await f.done(); }
});

// cw-tabgo X2f (RM-a-104): the Inbox page's all-clear card drew the picture empty-no-questions; the panel's all-clear draws it now (Norn
// look only). The project other with its one question answered (nothing waiting), the look switched by the URL (?look=norn, as the rows
// above): the panel open on Needs you, docked at 1440 and in the 390 sheet - the picture there and loaded, at the asset's 96 x 64 shape,
// pixelated, inside the panel, and the page does not scroll sideways
const clearArt = `(() => { const i = document.querySelector('#cwin .cw-inbox .cw-none img.art[data-asset="empty-no-questions"]'), p = document.querySelector('#cwin .cw-inbox'); if (!i) return JSON.stringify({ found: false });
  const r = i.getBoundingClientRect(), q = p.getBoundingClientRect();
  return JSON.stringify({ found: true, mode: document.getElementById('cwin').dataset.mode, done: i.complete, nw: i.naturalWidth, w: r.width, h: r.height, l: Math.round(r.left), r: Math.round(r.right), pl: Math.round(q.left), pr: Math.round(q.right),
    ir: getComputedStyle(i).imageRendering, text: i.parentElement.textContent, doc: document.documentElement.scrollWidth, vw: innerWidth }); })()`;
test('the browser: Norn look, nothing waiting - the panel\'s all-clear on Needs you draws its picture, loaded, at 1440 docked and in the 390 sheet with no sideways scroll', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture();
  record(f.pb.state, { kind: 'question', ev: 'answer', id: 'Q-1', by: 'owner', data: { text: 'done', via: 'dashboard' } });
  try {
    assert.deepEqual((await f.get('/api/inbox?project=other')).data.items.filter(i => i.type !== 'resolved'), [], 'other: nothing waits');
    for (const [[w, h], mode] of [[[1440, 900], 'docked'], [[390, 844], 'sheet']]) {
      const pg = await openPage([Math.max(w, 500), h]), U = `${f.url}/?project=other&tab=lanes&look=norn&theme=dark`;
      try {
        if (w < 700) await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
        await pg.go(U); assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
        await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: 'docked', open: 'docked', panel: true })), true`);   // a phone shows a stored open mode as the sheet
        await pg.go(U); assert.ok(await pg.until(`document.documentElement.classList.contains('norn') && document.getElementById('cwin')?.dataset.mode === '${mode}'`, 90000), `the window ${mode}, the Norn look`);
        if (mode === 'sheet') await pg.ev(`document.querySelector('#cwin [role=tab][data-cwt=inbox]').click(), true`);
        assert.ok(await pg.until(`(i => !!i && i.complete)(document.querySelector('#cwin .cw-inbox .cw-none img.art'))`, 20000), `${mode}: the all-clear's picture drawn and done loading`);
        const a = JSON.parse(await pg.ev(clearArt)), at = `${mode}: ${JSON.stringify(a)}`;
        assert.ok(a.found && a.nw > 0, `loaded (natural width over 0): ${at}`); assert.match(a.text, /all clear\s+Nothing needs you\./, `the chip and the words with it: ${at}`);
        assert.ok(a.w > 0 && Math.abs(a.w / a.h - 96 / 64) < 0.02, `the asset's 96 x 64 shape, not stretched: ${at}`); assert.match(a.ir, /pixelated|crisp-edges/, `the pixel art stays sharp: ${at}`);
        assert.ok(a.l >= a.pl && a.r <= a.pr, `inside the panel: ${at}`); assert.ok(a.doc <= a.vw + 1, `no sideways scroll: ${at}`);
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

// chat-roll-status S1 (RM-b-110, measured on main 6a0c225f: 3 of 3 at 390 px, 2 of 2 at 1440): after a takeover with a message waiting the
// window kept "The controller is handing over to third · 1 message waiting" after the answer - its one feed read after the send landed while
// the roll ran. Two plain executors on the fake runner (controller-list.test.mjs's), the list other, claude: a turn on other, /clear (its warm
// process comes up: the window is open), a pick of third, one message. Within 10 s of the answer nothing in the window says the roll
const ROLL_KEY = 'k-roll-status-not-in-any-file', FAKE = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY' };
const rollSpawn = (exe, args, opts) => {   // a runner-fake entry starts node + the fake chat itself; nothing else may start
  if (exe !== process.execPath) throw new Error(`refused to start ${exe}`);
  return spawn(exe, args, { ...opts, windowsHide: true });
};
const boxSend = text => `(() => { const t = document.querySelector('#cw-text'); t.focus(); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#cwin [data-act=chat-send]').click(); return true; })()`;
// a send on its way holds the button off and a click then sends nothing (home.mjs createOutbox: "a second tap sends nothing"): on a slow machine
// the row's next message was lost that way (the thread had the takeover and no owner line, CI of PR #889). Each message waits for the button
const boxSay = async (pg, text) => { await pg.until(`(b => !!b && !b.disabled)(document.querySelector('#cwin [data-act=chat-send]'))`, 30000); return pg.ev(boxSend(text)); };
const saysRoll = `[...document.querySelectorAll('#cwin *')].filter(e => /handing over/.test(e.textContent) || /handing over/.test(e.getAttribute('title') ?? '') || /handing over/.test(e.getAttribute('aria-label') ?? '')).map(e => e.id || e.className).slice(-3).join(' | ')`;
test('the browser: at 1440 x 900, after a takeover with a message waiting, nothing in the window says "handing over" within 10 s of the answer', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture({ project: { executors: { other: { ...FAKE, model: 'other-model' }, third: { ...FAKE, model: 'third-model' } } }, budget: { controller_executors: ['other', 'claude'] },
    dash: { env: { ...process.env, NORN_TEST_KEY: ROLL_KEY }, chatSpawnFn: rollSpawn, chatIdleMs: 60000 } }), pg = await openPage([1440, 900]);
  const items = () => readThread(f.pa.state).items, has = pred => () => items().some(pred);
  const until = async (fn, ms, what) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}: ${JSON.stringify(items().map(l => [l.kind, l.why ?? l.phase ?? null]))}`); await new Promise(r => setTimeout(r, 50)); } };
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === 'docked' && !!document.querySelector('#cw-text')`, 90000), 'Lanes painted, the window docked');
    await boxSay(pg, 'hello');
    await until(has(l => l.kind === 'turn'), 30000, 'the first turn on other');
    assert.equal(items().find(l => l.kind === 'segment')?.executor, 'other', 'the chat runs on the list\'s first');
    await boxSay(pg, '/clear');
    await until(() => { const a = items(), c = a.findIndex(l => l.kind === 'segment' && l.why === 'clear'); return c >= 0 && a.slice(c).some(l => l.kind === 'start'); }, 30000, '/clear: its segment and the warm process');
    assert.equal((await f.post('/api/chat/pick', { project: 'kestrel', executor: 'third' })).status, 200, 'the pick of third');
    await boxSay(pg, 'over to you');
    await until(() => { const a = items(), s = a.findIndex(l => l.kind === 'segment' && l.why === 'takeover'); return s >= 0 && a.slice(s).some(l => l.kind === 'turn'); }, 60000, 'the takeover and its answer');
    assert.equal(items().findLast(l => l.kind === 'segment').executor, 'third', 'the chat moved to third');
    assert.ok(await pg.until(`(${saysRoll}) === ''`, 10000), `within 10 s of the answer nothing in the window says "handing over": ${await pg.ev(saysRoll)}`);
  } finally { await pg.close(); await f.done(); }
});

// pictures-view S2 (RM-b-112): a question's body, a thread message and an option each draw their picture (pics.mjs picStrip) in the
// panel; at 390 px nothing scrolls sideways and every picture loaded through GET /api/file
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
test('the browser: at 390 px the Inbox panel draws a body, a thread and an option picture, every one loaded, with no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    const pic = n => { const p = path.join(f.pa.root, 'shots', n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, PNG1); return p.split('\\').join('/'); };
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { lane: 'gen', title: 'which look?', body: `now: ${pic('body.png')}`,
      options: [{ key: 'a', text: 'soft', images: [pic('opt.png')] }, { key: 'b', text: 'hard' }] } }).id;
    record(f.pa.state, { kind: 'question', ev: 'reply', id, by: 'checkin', data: { text: `before: ${pic('thread.png')}` } });
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.getElementById('cwin')`, 90000), 'Lanes painted with the window');
    await pg.ev(`location.hash = '#q=' + ${JSON.stringify(id)}, true`);
    const q = `document.querySelector('#cwin #q-' + ${JSON.stringify(id)})`;
    assert.ok(await pg.until(`!!${q} && ${q}.querySelectorAll('.pic img').length === 3`, 20000), 'the three pictures drawn');
    assert.ok(await pg.until(`[...${q}.querySelectorAll('.pic img')].every(i => (i.scrollIntoView({ block: 'nearest' }), i.complete && i.naturalWidth > 0))`, 20000), 'every picture loaded');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
  } finally { await pg.close(); await f.done(); }
});

// pictures-view S3 (RM-b-112): a tap on a picture opens the viewer (picview.mjs) inside the page - the window stays open, the keys are the
// viewer's while it is open (its capture listener keeps Escape from the window), an option's picture opens it without picking the card
const pngOf = (w, h) => { const chunk = (t, d) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13), raw = Buffer.alloc((w + 1) * h, 128); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;   // 8-bit grey rows, filter 0
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); };
for (const [w, h] of [[1440, 900], [390, 844]]) test(`S3m the browser at ${w}: a thumbnail opens the viewer in the page; arrows, 100 %, Escape back to it with the window open; an option's opens it unpicked`, { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([w, h]);
  try {
    const pic = (n, b) => { const p = path.join(f.pa.root, 'shots', n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b); return p.split('\\').join('/'); };
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { lane: 'gen', title: 'which look?', body: `now: ${pic('wide.png', pngOf(3000, 40))}`,
      options: [{ key: 'a', text: 'soft', images: [pic('s4-a-long-name-'.padEnd(53, 'x') + 'opt.png', PNG1)] }, { key: 'b', text: 'hard' }] } }).id;
    record(f.pa.state, { kind: 'question', ev: 'reply', id, by: 'checkin', data: { text: `before: ${pic('thread.png', PNG1)}` } });
    if (w < 600) await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.getElementById('cwin')`, 90000), 'Lanes painted with the window');
    await pg.ev(`location.hash = '#q=' + ${JSON.stringify(id)}, true`);
    const q = `document.querySelector('#cwin #q-' + ${JSON.stringify(id)})`, pv = `document.getElementById('picview')`, bar = `${pv}.querySelector('.pvbar').textContent`;
    assert.ok(await pg.until(`!!${q} && ${q}.querySelectorAll('.picopen').length === 3`, 20000), 'the three thumbnails');
    const wide = JSON.parse(await pg.ev(`JSON.stringify([...${q}.querySelectorAll('figure.pic')].map(f => [f.getBoundingClientRect().width, f.querySelector('img').getBoundingClientRect().width]))`));   // S4m: the 60-character name wraps under its picture
    assert.ok(wide.every(([fw, iw]) => Math.abs(fw - iw - 2) <= 3 && iw >= 100), `each figure as wide as its picture: ${JSON.stringify(wide)}`);
    const mode = await pg.ev(`document.getElementById('cwin').dataset.mode`), key = async d => { for (const type of ['keyDown', 'keyUp']) await pg.send('Input.dispatchKeyEvent', { type, ...d }); };
    const ESC = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, RIGHT = { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 };
    const tap = async sel => { const r = JSON.parse(await pg.ev(`JSON.stringify((e => { e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })(${sel}))`));
      for (const type of ['mousePressed', 'mouseReleased']) await pg.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 }); };
    const body = `${q}.querySelector('.qbody + .pics .picopen')`, opt = `${q}.querySelector('.opt .picopen')`;
    await tap(body); assert.ok(await pg.until(`${pv}?.matches(':modal') && document.activeElement === ${pv}.querySelector('.pvclose')`, 10000), 'open as a modal, focus on close');
    assert.ok(await pg.until(`/wide\\.png/.test(${bar}) && /1 of 3/.test(${bar})`, 5000), await pg.ev(bar));
    await key({ key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, text: 'f' });
    assert.ok(await pg.until(`(s => s.classList.contains('pvfull') && s.scrollWidth > s.clientWidth)(${pv}.querySelector('.pvstage')) && document.documentElement.scrollWidth <= innerWidth`, 10000), 'at 100 % the stage scrolls, the page does not');
    await key(RIGHT); assert.ok(await pg.until(`/2 of 3/.test(${bar}) && /opt\\.png/.test(${bar})`, 5000), await pg.ev(bar));
    if (w < 600) assert.ok(await pg.ev(`(b => b.scrollWidth <= b.clientWidth && [...b.querySelectorAll('button, a')].every(x => { const r = x.getBoundingClientRect(); return r.width >= 44 && r.height >= 44; }))(${pv}.querySelector('.pvbar'))`), 'every control 44 x 44, the bar fits');
    await key(ESC);
    assert.ok(await pg.until(`!${pv}.open && document.activeElement?.matches('#cwin .picopen') && document.activeElement.dataset.pic.endsWith('wide.png')`, 5000), 'closed, focus on the thumbnail');
    assert.equal(await pg.ev(`document.getElementById('cwin').dataset.mode`), mode, 'the window is still open as it was: Escape was the viewer\'s'); assert.ok(!readThread(f.pa.state).items.some(l => l.kind === 'interrupt'), 'no turn was stopped');
    await tap(opt); assert.ok(await pg.until(`${pv}.open && /opt\\.png/.test(${bar})`, 5000), 'an option\'s thumbnail opens the viewer');
    assert.equal(await pg.ev(`document.querySelectorAll('[aria-checked="true"]').length`), 0, 'and picks no card');
    await key(ESC); assert.ok(await pg.until(`!${pv}.open`, 5000));
    await pg.ev(`${opt}.focus(), true`); await key({ key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    assert.ok(await pg.until(`${pv}.open && /opt\\.png/.test(${bar})`, 5000), 'Enter on the thumbnail opens it');
    assert.equal(await pg.ev(`document.querySelectorAll('[aria-checked="true"]').length`), 0, 'Enter picks no card');
    await key(ESC);
    if (w > 600) {   // S4l: a wheel turn or PageDown over the open viewer leaves the page behind it where it was, at the same width
      await pg.ev(`document.body.style.minHeight = '3000px', true`); const cw = await pg.ev('document.documentElement.clientWidth'), top = 'document.scrollingElement.scrollTop';
      const wheel = () => pg.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 450, deltaX: 0, deltaY: 400 }), settle = () => new Promise(r => setTimeout(r, 400));
      await tap(body); assert.ok(await pg.until(`${pv}.open`, 5000)); const s0 = await pg.ev(top);
      await wheel(); await key({ key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 }); await settle();
      assert.equal(await pg.ev(top), s0, 'the page behind did not move'); assert.equal(await pg.ev('document.documentElement.clientWidth'), cw, 'nor change its width');
      await key(ESC); await settle(); assert.equal(await pg.ev(top), s0, 'closed: where he was');
      await wheel(); assert.ok(await pg.until(`${top} !== ${s0}`, 5000), 'closed, the same wheel turn moves the page');
    }
  } finally { await pg.close(); await f.done(); }
});

// pictures-view S4 (RM-b-112): a chat line names its pictures unjudged; one the server refuses says its name and reason in its place (pics.mjs
// createPicFail, the page's one capture listener), no broken image left; a picture inside a root still opens the viewer, one picture no count
for (const [w, h] of [[1440, 900], [390, 844]]) test(`S4i the browser at ${w}: a chat line's picture outside every root says why in its place; one inside opens the viewer`, { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([w, h]);
  try {
    const put = (dir, n) => { const p = path.join(dir, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, PNG1); return p.split('\\').join('/'); };
    const d = path.join(f.pa.state, 'chat'), at = k => new Date(Date.now() - (10 - k) * 60e3).toISOString(); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'thread.jsonl'), [{ ts: at(0), seg: 1, kind: 'segment', n: 1, why: 'first' }, { ts: at(1), seg: 1, kind: 'text', text: `the far one: ${put(path.join(f.root, 'outside'), 'far.png')}` },
      { ts: at(2), seg: 1, kind: 'text', text: `the near one: ${put(path.join(f.pa.root, 'shots'), 'near.png')}` }].map(x => JSON.stringify(x)).join('\n') + '\n');
    if (w < 600) await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.querySelectorAll('#cwin #thread ol.thread > li[data-key]').length >= 2`, 90000), 'Lanes painted with the window and the two lines');
    if (w < 600) { await pg.ev(`document.querySelector('#cwin .cw-bar').click(), true`); assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'sheet'`, 10000), 'the sheet'); }
    const th = `document.querySelector('#cwin #thread')`;
    assert.ok(await pg.until(`[...${th}.querySelectorAll('.picout')].some(e => e.textContent.startsWith('far.png not shown: outside the folders'))`, 20000), await pg.ev(`${th}.textContent`));
    assert.ok(await pg.until(`[...${th}.querySelectorAll('img')].every(i => (i.scrollIntoView({ block: 'nearest' }), i.complete && i.naturalWidth > 0))`, 20000), 'no broken image left: every img loaded');
    if (w < 600) assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll');
    const near = `${th}.querySelector('.picopen[data-pic$="near.png"]')`, pv = `document.getElementById('picview')`;
    // CI-49694746127: the point is read after two frames - the sheet just opened (390) still lays out late (its lazy pictures load, the far one's
    // figure turns to its line, the thread follows its end on a resize), and a point read before that tapped beside the picture on a loaded runner
    const r = JSON.parse(await pg.ev(`(async e => { e.scrollIntoView({ block: 'center' }); await ${frames}; const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, h = document.elementFromPoint(x, y);
      return JSON.stringify({ x, y, on: !!h?.closest('.picopen[data-pic$="near.png"]'), at: h?.outerHTML.slice(0, 160) ?? 'nothing' }); })(${near})`));
    assert.ok(r.on, `the tap point is on near.png, not on ${r.at}`);
    for (const type of ['mousePressed', 'mouseReleased']) await pg.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    assert.ok(await pg.until(`${pv}?.open && ${pv}.querySelector('.pvname').textContent === 'near.png' && !${pv}.querySelector('.pvcount')`, 10000), 'the viewer on near.png, one picture: no count');
  } finally { await pg.close(); await f.done(); }
});
