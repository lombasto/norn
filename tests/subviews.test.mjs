// META-UX-BUILD S2: ONE sub-view pattern for a dense page (engine/dash/subviews.mjs) - the view switch on the title line, at most 4 numbers, 3-4 sub-views,
// each loading its own capped part - and that every page paints on its first visit. Sandbox only: pure renders, the shared dash fixture, a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SUB_CAP, capList, pickSub, subviewPage } from '../engine/dash/subviews.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const upTo = k => Array.from({ length: k }, (_, i) => i);
test('the shared pattern: the view switch on the page title line (aria-pressed buttons, no tablist), at most 4 numbers, 3-4 sub-views, its part or a loading line; lists capped with their count', () => {
  const views = [['a', 'Alpha', 3], ['b', 'Beta', null], ['c', 'Gamma', 9]];
  const html = subviewPage('kx', { title: 'Kx', lead: '<p id="kx-lead"></p>', numbers: [{ n: 3, label: 'open' }, { n: 1, label: 'new', cls: 'warn' }], views, active: 'c', body: '<ol id="kx-list"></ol>' });
  assert.match(html, /^<div class="phead pagehead" id="kx-head"><h2 class="ptitle">Kx<\/h2><div class="subnav" id="kx-subs" role="group" aria-label="Kx views">/, 'the switch sits in the page header, on the title line');
  assert.ok(!/role="tab/.test(html), 'buttons with aria-pressed, not a tablist (A-10)');
  assert.ok(html.indexOf('id="kx-head"') < html.indexOf('id="kx-lead"') && html.indexOf('id="kx-lead"') < html.indexOf('id="kx-sum"'), 'the header first, then the lead, then the numbers');
  assert.match(html, /id="kx-sum"/);
  assert.equal((html.match(/class="subnum/g) || []).length, 2);
  assert.match(html, /id="kx-sub-c"[^>]*data-act="sub" data-sub="c"[^>]*aria-pressed="true"/);
  assert.match(html, /id="kx-sub-a"[^>]*aria-pressed="false"[^>]*>Alpha <span class="mute">3<\/span>/);
  assert.ok(html.indexOf('id="kx-subs"') < html.indexOf('id="kx-list"'), 'the sub-view row sits above the part');
  assert.match(subviewPage('kx', { numbers: [], views, active: 'a', loading: true }), /id="kx-sub-loading"/);
  assert.throws(() => subviewPage('kx', { numbers: upTo(5).map(i => ({ n: i, label: 'x' })), views, active: 'a' }), /at most 4 numbers/);
  assert.throws(() => subviewPage('kx', { numbers: [], views: [...views, ['d', 'D'], ['e', 'E']], active: 'a' }), /3-4 sub-views/);
  assert.equal(pickSub(views, 'b'), 'b'); assert.equal(pickSub(views, 'nope'), 'a'); assert.equal(pickSub(views, null), 'a');
  assert.deepEqual(capList(upTo(100)), { rows: upTo(SUB_CAP), n: 100 }); assert.equal(SUB_CAP, 40);
  assert.deepEqual(capList(upTo(100), 80).rows.length, 80);
});

// RM-18 S1 moved `const nav` into paintNav() and left render()'s scroll-into-view on the bare name: the FIRST visit to each tab threw
// "Refresh failed: nav is not defined" (S.navTab was already set, so a second click worked). Every nav tab, first visit, no error.
test('every page of the bar and the More sheet paints on its first visit: no "Refresh failed"', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([1280, 900]);
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 60000), 'lanes painted');
    const tabs = JSON.parse(await pg.ev(`JSON.stringify([...document.querySelectorAll('#tabs [data-tab], #more-sheet [data-tab]')].map(b => b.dataset.tab).filter(t => t !== 'lanes'))`));
    assert.ok(tabs.length >= 3, `nav tabs found: ${tabs}`);
    for (const t of tabs) {
      const was = await pg.ev(`document.body.dataset.tab`);
      if (was === t) continue;
      await pg.ev(`document.querySelector('#tabs [data-tab="${t}"], #more-sheet [data-tab="${t}"]').click()`);
      assert.ok(await pg.until(`document.body.dataset.tab !== '${was}' && (document.body.dataset.ready === document.body.dataset.tab || document.body.dataset.ready === 'error')`, 60000), `${t}: painted or failed`);
      assert.notEqual(await pg.ev(`document.body.dataset.ready`), 'error', `${t}: ${await pg.ev(`document.querySelector('#error').textContent`)}`);
      assert.equal(await pg.ev(`document.querySelector('#error').textContent`), '', `${t}: no error line`);
    }
  } finally { await pg.close(); await f.done(); }
});
