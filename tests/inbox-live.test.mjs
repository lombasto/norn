// inbox-live S1 (owner DIR-a-89: "i hit send, then nothing ... it looks like nothing registered"): Enter sends a typed answer in an
// Inbox question's box (Shift+Enter = a new line), and every send shows at once that it was taken - the button reads "sending", the
// words stand in the question's thread marked as being sent, a second Enter sends nothing - or says beside the box why it was not.
// The Controller tab's box does the same. The page's fetch is wrapped: a post is counted, held open or refused on the test's word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

// window.__mode[path]: 'hold' (the post waits for __release()), 'refuse' (a 409 with a reason), 'fake' (a 200 the server never sees), else it goes out
const HOOK = `(() => { const f0 = window.fetch; window.__posts = []; window.__mode = {}; window.__held = [];
  window.__release = () => { for (const go of window.__held.splice(0)) go(); return true; };
  window.fetch = (u, o) => { const path = String(u).split('?')[0];
    if (o?.method !== 'POST' || !(path in window.__mode)) return f0(u, o);
    window.__posts.push({ path, ...JSON.parse(o.body) });
    const m = window.__mode[path], json = (s, d) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json' } });
    if (m === 'refuse') return Promise.resolve(json(409, { error: 'the home is away' }));
    if (m === 'fake') return Promise.resolve(json(200, { sent: true }));
    if (m === 'hold') return new Promise(r => window.__held.push(() => r(f0(u, o))));
    return f0(u, o); };
  return true; })()`;
const typeInto = (sel, text) => `(() => { const t = document.querySelector(${JSON.stringify(sel)}); t.focus(); t.value = ${JSON.stringify(text)};
  t.dispatchEvent(new Event('input', { bubbles: true })); t.setSelectionRange(t.value.length, t.value.length); return true; })()`;
// a real key press (the browser's own default runs: Enter in a textarea adds a line unless the page takes it)
async function enter(pg, shift = false) {
  const k = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: shift ? 8 : 0 };
  await pg.send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', unmodifiedText: '\r', ...k }); await pg.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
}
const posts = (pg, path) => pg.ev(`JSON.stringify(window.__posts.filter(x => x.path === ${JSON.stringify(path)}))`).then(JSON.parse);
const BOX = '#ans-Q-1', SEND = `[data-act=answer-text][data-id='Q-1']`, q = s => `document.querySelector(${JSON.stringify(s)})`;

test('the browser: Enter sends an Inbox answer once (Shift+Enter = a line); a send shows at once it was taken; a refusal keeps the words and says why beside the box; an option button reads "sending"', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage();
    assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=inbox`), 'inbox');
    await pg.until(`!!${q(BOX)}`); await pg.ev(HOOK);
    assert.match(await pg.ev(`${q(BOX)}.placeholder`), /Enter sends, Shift\+Enter for a new line/);
    // Shift+Enter: a new line, no post
    await pg.ev(`window.__mode['/api/answer'] = 'hold'; true`);
    await pg.ev(typeInto(BOX, 'take the cheap model')); await enter(pg, true);
    assert.equal(await pg.ev(`${q(BOX)}.value`), 'take the cheap model\n', 'Shift+Enter adds a line');
    assert.equal((await posts(pg, '/api/answer')).length, 0, 'Shift+Enter posts nothing');
    // Enter: ONE post with the text; while it is held open the page already shows it was taken
    await pg.ev(typeInto(BOX, 'take the cheap model')); await enter(pg);
    await pg.until(`window.__posts.length === 1`);
    assert.deepEqual(await posts(pg, '/api/answer'), [{ path: '/api/answer', project: 'kestrel', id: 'Q-1', text: 'take the cheap model' }]);
    assert.equal(await pg.ev(`${q(BOX)}.value`), 'take the cheap model', 'Enter added no line');
    assert.deepEqual(JSON.parse(await pg.ev(`(b => JSON.stringify([b.disabled, b.textContent]))(${q(SEND)})`)), [true, 'sending ...'], 'the button reads sending and is disabled');
    assert.match(await pg.ev(`${q('#qt-Q-1 .qsending')}?.textContent ?? ''`), /sending[\s\S]*take the cheap model/, 'the words stand in the thread, marked as being sent');
    await enter(pg); await pg.ev(`${q(SEND)}.click(); true`);
    assert.equal((await posts(pg, '/api/answer')).length, 1, 'a second Enter or click while one is in flight sends nothing');
    // a phone-wide page with the mark showing does not scroll sideways
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // mobile: the other page tests' phone viewport (overlay scrollbar; a classic one takes 15 px on Linux)
    assert.ok(await pg.ev(`!!${q('#qt-Q-1 .qsending')}`)); assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll at 390 px');
    await pg.send('Emulation.clearDeviceMetricsOverride');
    // the server took it: the mark goes, the box empties, the message is in the thread, Send is back
    await pg.ev('window.__release()');
    assert.ok(await pg.until(`${q(BOX)}?.value === '' && !${q('.qsending')} && /take the cheap model/.test(${q('#qt-Q-1')}?.textContent ?? '') && ${q(SEND)}.textContent === 'Send' && !${q(SEND)}.disabled`, 30000), 'taken: no mark, an empty box, the message in the thread');
    // refused: the words stay in the box and the reason stands beside it
    await pg.ev(`window.__mode['/api/answer'] = 'refuse'; true`);
    await pg.ev(typeInto(BOX, 'second words')); await enter(pg);
    assert.match(await pg.until(`${q('#q-Q-1 .qanswer .qfail')}?.textContent`), /Not sent: the home is away/, 'the reason beside the box');
    assert.equal(await pg.ev(`${q(BOX)}.value`), 'second words', 'a refused send keeps the text');
    assert.equal(await pg.ev(`!${q('.qsending')} && !${q(SEND)}.disabled && ${q(SEND)}.textContent`), 'Send', 'no mark left, Send works again');
    assert.equal((await posts(pg, '/api/answer')).length, 2);
    // an option button: "sending" and disabled until the repaint
    const OPT = `[data-act=answer][data-id='Q-1'][data-choice=b]`;
    await pg.ev(`window.__mode['/api/answer'] = 'hold'; ${q(OPT)}.click(); true`);
    assert.deepEqual(JSON.parse(await pg.ev(`(b => JSON.stringify([b.disabled, b.textContent]))(${q(OPT)})`)), [true, 'sending ...']);
    assert.equal((await posts(pg, '/api/answer')).at(-1).choice, 'b');
    assert.equal(await pg.ev(`!!${q('#q-Q-1 .qfail')}`), false, 'a new send clears the old reason');
    await pg.ev('window.__release()');
    assert.ok(await pg.until(`!${q('#q-Q-1')}`, 30000), 'the repaint: the question is answered');
  } finally { await pg?.close(); await f.done(); }
});

test('the browser: the Controller box shows the sent words in the thread at once, sends once, and says a failure beside the box', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage();
    assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=controller`), 'controller');
    await pg.until(`!!${q('#chat-text')}`); await pg.ev(HOOK);
    await pg.ev(`window.__mode['/api/chat/send'] = 'refuse'; true`);
    await pg.ev(typeInto('#chat-text', 'are you there')); await enter(pg);
    assert.match(await pg.until(`${q('.composer #chat-fail')}?.textContent`), /Not sent: the home is away/, 'the reason beside the box');
    assert.equal(await pg.ev(`${q('#chat-text')}.value`), 'are you there', 'a refused send keeps the text');
    assert.equal(await pg.ev(`!!${q('#thread .ev-sending')}`), false);
    // a fake 200 held open: the words are in the thread at once, a second Enter sends nothing
    await pg.ev(`window.__mode['/api/chat/send'] = 'fake'; const f1 = window.fetch; window.fetch = (u, o) => String(u).startsWith('/api/chat/send') ? new Promise(r => window.__held.push(() => r(f1(u, o)))) : f1(u, o); true`);
    await enter(pg);
    assert.match(await pg.until(`${q('#thread .ev-sending')}?.textContent`), /sending[\s\S]*are you there/, 'the sent words show in the thread, marked as being sent');
    assert.equal(await pg.ev(`!!${q('#chat-fail')}`), false, 'a new send clears the old reason');
    assert.equal(await pg.ev(`${q('[data-act=chat-send]')}.disabled`), true);
    await enter(pg);
    await pg.ev('window.__release()');
    assert.ok(await pg.until(`${q('#chat-text')}.value === '' && !${q('#thread .ev-sending')} && !${q('[data-act=chat-send]')}.disabled`, 30000), 'taken: the box empties, the mark goes');
    assert.equal((await posts(pg, '/api/chat/send')).length, 2, 'one refused, one taken: the Enter in flight sent nothing');
    // the state line ("sent - ...") is not asserted here: a status repaint can turn it to "idle" before the turn shows (index.html, the thread repaint); S2 of this lane makes it hold and asserts it
  } finally { await pg?.close(); await f.done(); }
});

// ---------- the pure parts (no browser): the one send rule, the box's placeholder, the rows a send paints ----------
import { sendKey, sendingRow } from '../engine/dash/home.mjs';
import { inbox, sendingMsg, failNote } from '../engine/dash/pages/inbox.mjs';
test('the send rule of both boxes: Enter sends; Shift+Enter, an open composition and a coarse pointer do not', () => {
  const k = (o = {}) => ({ key: 'Enter', shiftKey: false, isComposing: false, ...o });
  assert.equal(sendKey(k(), false), true);
  assert.equal(sendKey(k({ shiftKey: true }), false), false, 'Shift+Enter is a new line');
  assert.equal(sendKey(k({ isComposing: true }), false), false, 'an IME composition keeps its Enter');
  assert.equal(sendKey(k(), true), false, 'a phone keyboard\'s Enter is a new line');
  assert.equal(sendKey(k({ key: 'a' }), false), false);
});
test('the answer box says the rule; a message on its way and a refusal are escaped rows', () => {
  const html = inbox({ items: [{ type: 'question', id: 'Q-1', project: 'p', title: 't', options: [], created: '2026-11-30T10:00:00Z' }] }, { now: Date.parse('2026-11-30T11:00:00Z'), sanitize: x => x, projects: [] });
  assert.match(html, /<textarea id="ans-Q-1"[^>]*placeholder="[^"]*Enter sends, Shift\+Enter for a new line"/);
  assert.equal(sendingMsg('Q-1', 'a <b> & c'), '<li class="qmsg own qsending" id="qsend-Q-1"><span class="small mute">you · sending ...</span><div>a &lt;b&gt; &amp; c</div></li>');
  assert.equal(failNote('the <home> is away'), '<span class="small qfail" role="alert">Not sent: the &lt;home&gt; is away</span>');
  assert.match(sendingRow('hi <i>'), /^<li class="ev ev-you ev-sending"[^>]*><div class="who">you · sending \.\.\.<\/div><div class="bubble txt">hi &lt;i&gt;<\/div><\/li>$/);
});
