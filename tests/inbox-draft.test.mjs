// Owner bug 2026-11-19: a stream / poll re-paint rebuilds #main and cleared what the owner was typing (an Inbox answer lost after 5-10 s).
// One mechanism keeps every typed input / textarea of #main (S.drafts): its text, focus and caret survive the re-paint and a tab switch;
// sending the answer drops its draft. The answer box is a textarea (a type=search box clears on Esc). X2e: an answer box is the controller
// window's panel's (one store, cwindow.mjs typed): its words, focus and caret survive the panel's redraw and a page switch the window lives through.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordAsync } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

// type into the element as the owner would (an input event), then put the caret at [s, e]
const typeInto = (sel, text, s, e) => `(() => { const t = document.querySelector(${JSON.stringify(sel)}); t.focus(); t.value = ${JSON.stringify(text)};
  t.dispatchEvent(new Event('input', { bubbles: true })); t.setSelectionRange(${s}, ${e}); return true; })()`;
// a live record makes the stream re-render what shows it: wait until the element is a new node. rec: a record the view shows (the panel
// draws a changed view only: a new question for Needs you; a directive for the Records page). CI-48026662442: the fixture's server runs in this
// process, so the write waits for its lock on a timer (recordAsync) - a sync record() blocked the server's loop while it waited, as a CLI
// writer (its own process) never does
const QUESTION = () => ({ kind: 'question', ev: 'create', by: 'controller', data: { title: 'a live change ' + Date.now(), lane: 'gen' } }), DIRECTIVE = () => ({ kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a live change ' + Date.now(), via: 'cli' } });
async function liveRepaint(f, pg, sel, rec) {
  await pg.ev(`window.__old = document.querySelector(${JSON.stringify(sel)}); true`);
  await recordAsync(f.pa.state, rec());
  assert.ok(await pg.until(`(n => !!n && n !== window.__old)(document.querySelector(${JSON.stringify(sel)}))`, 30000), 'the page re-rendered live');
}
const state = sel => `(t => t && JSON.stringify({ tag: t.tagName, value: t.value, focus: document.activeElement === t, sel: [t.selectionStart, t.selectionEnd] }))(document.querySelector(${JSON.stringify(sel)}))`;

// one browser for both pages: a browser's teardown is the slow part on a loaded machine
test('the browser: an Inbox answer keeps its text, focus and caret across a live re-render and a tab switch; Send drops the draft; the Records search box keeps them too', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=lanes#q=Q-1`), 'lanes');   // X2e: a #q= link opens the panel on Q-1
    const box = '#ans-Q-1';
    await pg.until(`!!document.querySelector(${JSON.stringify(box)})`);
    await pg.ev(typeInto(box, 'take the cheap model first', 5, 8));
    await liveRepaint(f, pg, box, QUESTION);
    assert.deepEqual(JSON.parse(await pg.ev(state(box))), { tag: 'TEXTAREA', value: 'take the cheap model first', focus: true, sel: [5, 8] }, 'text, focus and caret survive');
    // a tab switch and back: the draft is still there
    await pg.ev('document.querySelector("#tab-runs").click()'); await pg.until('document.body.dataset.ready === "runs"');
    await pg.ev('document.querySelector("#tab-lanes").click()'); await pg.until('document.body.dataset.ready === "lanes"');
    assert.equal(await pg.until(`document.querySelector(${JSON.stringify(box)})?.value`), 'take the cheap model first', 'the draft outlives a tab switch');
    // Send: typed words are a message in the Q's thread (INBOX-REPLIES: the Q stays open), and the box's draft is gone
    await pg.ev('document.querySelector("#q-Q-1 .qanswer [data-act=answer][data-id=\'Q-1\']").click()');
    assert.ok(await pg.until(`document.querySelector(${JSON.stringify(box)})?.value === '' && /take the cheap model first/.test(document.querySelector('#qt-Q-1')?.textContent ?? '')`, 30000), 'the message shows in the thread and the draft is dropped');
    // a second page: the Records search box (no id: keyed by its data-filter)
    await pg.ev('document.querySelector("#tab-more").click()'); await pg.until('!document.querySelector("#more-sheet").hidden');
    await pg.ev('document.querySelector("#more-sheet a[data-tab=records]").click()'); await pg.until('document.body.dataset.ready === "records"');
    const find = '[data-filter=records]';
    await pg.until(`!!document.querySelector(${JSON.stringify(find)})`);
    await pg.ev(typeInto(find, 'relief', 2, 2));
    await liveRepaint(f, pg, find, DIRECTIVE);
    assert.deepEqual(JSON.parse(await pg.ev(state(find))), { tag: 'INPUT', value: 'relief', focus: true, sel: [2, 2] }, 'text, focus and caret survive');
  } finally { await pg.close(); await f.done(); }
});
