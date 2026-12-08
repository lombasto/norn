// controller-window W2 (PLAN 3.5's Phone column, 6 W2): the controller window on a phone, in the page. At 390 px the bar sits above the
// bottom tabs and open the window is a sheet above them with two tabs, Chat and Inbox; neither makes the page scroll sideways. The shared
// dash fixture and a private headless browser (CI: policy.tests.browser); the state rules are cwindow.test.mjs's node rows.
// reads: engine/dash/index.html, engine/dash/cwindow.mjs, engine/dash/css/cwindow.css
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

// the window's and the bottom tabs' boxes, the document's width and the sheet's tabs: one read after each step
const read = `(() => { const r = s => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom) }; };
  const w = document.getElementById('cwin');
  return JSON.stringify({ mode: w?.dataset.mode ?? null, hidden: w?.hidden ?? null, win: r('#cwin'), bar: r('#cwin .cw-bar'), tabs: r('#tabs'), box: r('#cw-text'), doc: document.documentElement.scrollWidth, vw: innerWidth,
    sheetTabs: [...document.querySelectorAll('#cwin [role=tab]')].filter(x => x.getClientRects().length).map(x => x.textContent), inbox: r('#cwin .cw-inbox') && document.querySelector('#cwin .cw-inbox').textContent }); })()`;

test('the browser: at 390 px the bar sits above the bottom tabs; open, the window is a sheet above them and the document is 390 px wide', { skip: skipWhy, timeout: 180000 }, async () => {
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
    assert.ok(open.win.b <= open.tabs.t, `above the bottom tabs: ${JSON.stringify(open)}`); assert.ok(open.box && open.box.b <= open.tabs.t, `its box too: ${JSON.stringify(open)}`);
    assert.deepEqual(open.sheetTabs, ['Chat', 'Inbox']); assert.ok(open.doc <= open.vw + 1, `the document is 390 px wide: ${JSON.stringify(open)}`);
    await pg.ev(`[...document.querySelectorAll('#cwin [role=tab]')].find(x => x.textContent === 'Inbox').click(), true`);
    const inbox = JSON.parse(await pg.ev(read));
    assert.match(inbox.inbox ?? '', /inbox panel comes in I1/, JSON.stringify(inbox)); assert.equal(inbox.box, null, 'no box under the inbox'); assert.ok(inbox.doc <= inbox.vw + 1, JSON.stringify(inbox));
  } finally { await pg.close(); await f.done(); }
});
