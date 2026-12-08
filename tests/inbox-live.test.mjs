// inbox-live S1 (owner DIR-a-89: "i hit send, then nothing ... it looks like nothing registered"): Enter sends a typed answer in an
// Inbox question's box (Shift+Enter = a new line), and every send shows at once that it was taken - the button reads "sending", the
// words stand in the question's thread marked as being sent, a second Enter sends nothing - or says beside the box why it was not.
// The controller window's box does the same. The page's fetch is wrapped: a post is counted, held open or refused on the test's word.
// dash-speed S14: the words leave the box for the thread at once; refused, they stay there marked failed with the reason and a Retry,
// and go back to the box.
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

test('the browser: Enter sends an Inbox answer once (Shift+Enter = a line); a send shows at once it was taken; a refusal stays in the thread marked failed with why, the words back in the box; Choose on a selected card reads "sending"', { skip: skipWhy, timeout: 240000 }, async () => {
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
    assert.equal(await pg.ev(`${q(BOX)}.value`), '', 'Enter added no line: the words left the box for the thread');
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
    // refused: the row stays in the thread, marked failed with the reason and a Retry; the words are back in the box
    await pg.ev(`window.__mode['/api/answer'] = 'refuse'; true`);
    await pg.ev(typeInto(BOX, 'second words')); await enter(pg);
    assert.match(await pg.until(`${q('#qt-Q-1 .qfailed')}?.textContent`), /not sent: the home is away[\s\S]*second words[\s\S]*Retry/, 'the failed row, its reason and a Retry');
    assert.equal(await pg.ev(`${q(BOX)}.value`), 'second words', 'a refused send\'s words are back in the box');
    assert.equal(await pg.ev(`!${q('.qsending')} && !${q(SEND)}.disabled && ${q(SEND)}.textContent`), 'Send', 'no mark left, Send works again');
    assert.equal((await posts(pg, '/api/answer')).length, 2);
    // Choose on the selected card (S3): "sending" and disabled until the repaint
    const OPT = `#q-Q-1 .qanswer [data-act=answer]`;
    await pg.ev(`window.__mode['/api/answer'] = 'hold'; ${q('#q-Q-1 .opt[data-key=b]')}.click(); ${q(OPT)}.click(); true`);
    assert.deepEqual(JSON.parse(await pg.ev(`(b => JSON.stringify([b.disabled, b.textContent]))(${q(OPT)})`)), [true, 'sending ...']);
    assert.equal((await posts(pg, '/api/answer')).at(-1).choice, 'b');
    assert.equal(await pg.ev(`!!${q('#q-Q-1 .qfail, #q-Q-1 .qfailed')}`), false, 'a new send clears the old refusal');
    await pg.ev('window.__release()');
    assert.ok(await pg.until(`!${q('#q-Q-1')}`, 30000), 'the repaint: the question is answered');
  } finally { await pg?.close(); await f.done(); }
});

test('the browser: the controller window box shows the sent words in the thread at once, sends once; a refusal stays there marked failed, its Retry sends it again', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage();
    assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=lanes`), 'lanes');   // X2c: the window holds the conversation on every page, docked at 1440
    await pg.until(`!!${q('#cw-text')}`); await pg.ev(HOOK);
    await pg.ev(`window.__mode['/api/chat/send'] = 'refuse'; true`);
    await pg.ev(typeInto('#cw-text', 'are you there')); await enter(pg);
    assert.match(await pg.until(`${q('#thread .ev-failed')}?.textContent`), /not sent: the home is away[\s\S]*are you there[\s\S]*Retry/, 'the failed row, its reason and a Retry');
    assert.equal(await pg.ev(`${q('#cw-text')}.value`), 'are you there', 'a refused send\'s words are back in the box');
    assert.equal(await pg.ev(`!!${q('#thread .ev-sending')}`), false);
    // a fake 200 held open, sent by the Retry: the words are in the thread at once (and out of the box again), a second Enter sends nothing
    await pg.ev(`window.__mode['/api/chat/send'] = 'fake'; const f1 = window.fetch; window.fetch = (u, o) => String(u).startsWith('/api/chat/send') ? new Promise(r => window.__held.push(() => r(f1(u, o)))) : f1(u, o); true`);
    await pg.ev(`${q('#thread .ev-failed [data-act=chat-retry]')}.click(); true`);
    assert.match(await pg.until(`${q('#thread .ev-sending')}?.textContent`), /sending[\s\S]*are you there/, 'the sent words show in the thread, marked as being sent');
    assert.equal(await pg.ev(`!!${q('#thread .ev-failed')}`), false, 'the retry takes the failed row\'s place');
    assert.equal(await pg.ev(`${q('#cw-text')}.value`), '', 'the words left the box again');
    assert.equal(await pg.ev(`${q('[data-act=chat-send]')}.disabled`), true);
    await enter(pg);
    await pg.ev('window.__release()');
    assert.ok(await pg.until(`${q('#cw-text')}.value === '' && !${q('#thread .ev-sending')} && !${q('[data-act=chat-send]')}.disabled`, 30000), 'taken: the box empties, the mark goes');
    assert.equal((await posts(pg, '/api/chat/send')).length, 2, 'one refused, its retry taken: the Enter in flight sent nothing');
    // S3: the state line after a taken send, frame by frame. The test hands /api/home its status and a record makes the window fetch
    // one; every text the line took is kept, so an "idle" between the send and the turn would show
    const ST = '#cwin .cw-head .cw-state', frame = async (st, want) => { await pg.ev(`window.__status = ${JSON.stringify(st)}; true`);
      await recordAsync(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a frame ' + JSON.stringify(st), via: 'cli' } });
      assert.ok(await pg.until(`${want}.test(${q(ST)}?.textContent ?? '')`, 30000), `the line reads ${want} on ${JSON.stringify(st)}; it reads: ${await pg.ev(`${q(ST)}?.textContent`)}`); };
    await pg.ev(`(() => { const f2 = window.fetch; window.__status = { running: true, busy: false, queued: 1 }; window.__seen = [];
      window.fetch = async (u, o) => { const home = String(u).startsWith('/api/home') && o?.method !== 'POST';
        const r = await f2(u, home ? {} : o); if (!home) return r;   // asked in full (no held etag): a 304 has no body to hand the status to
        const d = await r.json(); return new Response(JSON.stringify({ ...d, status: { ...d.status, since: null, doing: null, rolling: null, handing_off: false, ...window.__status } }), { status: 200, headers: { 'content-type': 'application/json' } }); };
      new MutationObserver(() => { const t = document.querySelector('#cwin .cw-head .cw-state')?.textContent; if (t != null && t !== window.__seen.at(-1)) window.__seen.push(t); }).observe(document.body, { childList: true, subtree: true, characterData: true });
      return true; })()`);
    const say = async text => { await pg.ev(typeInto('#cw-text', text)); await enter(pg); await pg.until('window.__held.length === 1'); await pg.ev('window.__release()'); };   // the post is still the held fake 200
    await say('and now?');
    assert.equal(await pg.until(`${q(ST)}?.textContent === 'sent / waiting for the controller to start' && ${q(ST)}.textContent`, 30000), 'sent / waiting for the controller to start');
    await frame({ running: true, busy: false, queued: 1 }, '/^sent . waiting for the controller to start$/');   // a repaint before the turn: the line holds
    await frame({ running: true, busy: true, since: Date.now(), doing: 'thinking', queued: 0 }, '/^thinking/');   // the status shows the turn
    await frame({ running: true, busy: false, queued: 0 }, '/^session open$/');   // the turn is over: the status's own words again
    const seen = JSON.parse(await pg.ev('JSON.stringify(window.__seen)'));
    assert.deepEqual(seen.filter(t => /^(idle|session open)$/.test(t)), ['session open'], `never idle between the send and the turn: ${seen.join(' | ')}`);
    // a taken send the status knows nothing of (no turn, nothing waiting): said as that, not as "idle"
    await pg.ev(`window.__status = { running: false, busy: false, queued: 0 }; true`);
    await say('anyone?');
    assert.equal(await pg.until(`/^sent/.test(${q(ST)}?.textContent ?? '') && ${q(ST)}.textContent`, 30000), 'sent / no turn is running');
  } finally { await pg?.close(); await f.done(); }
});

// ---------- the pure parts (no browser): the one send rule, the box's placeholder, the rows a send paints ----------
import { sendKey, sendingRow, answererOf, replyPhase, replyLine, liveRow, renderThread } from '../engine/dash/home.mjs';
import { inbox, sendingMsg, failNote } from '../engine/dash/pages/inbox.mjs';
import { pickStep } from '../engine/dash/pages/inbox-acts.mjs';
import { sentState } from '../engine/dash/home.mjs';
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

// ---------- inbox-live S2 (owner: "it says the controller is replying but there is no movement ... i need to not worry about stall"):
// a reply on its way says who answers, what it is doing and for how long; a stall and an overdue answerer are said with the reason ----------
import fs from 'node:fs';
import path from 'node:path';
// every record this file writes runs while the fixture's dashboard runs in THIS process, on this event loop: recordAsync, never the CLI's
// sync record, whose rename retry sleeps the loop that the dashboard's open view read needs to close (CI 46700787490: EPERM on Windows)
import { recordAsync } from '../engine/lib/records.mjs';
import { hbPath } from '../engine/lib/runs.mjs';
test('a record written while the in-process dashboard holds a view open gets through once the dashboard closes it (CI 46700787490: EPERM on DIRECTIVES.md)', { timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    const ev = text => ({ kind: 'directive', ev: 'create', by: 'owner', data: { text, via: 'cli' } }), v = path.join(f.pa.state, 'views', 'DIRECTIVES.md');
    await recordAsync(f.pa.state, ev('the view exists'));
    // the dashboard's Inbox build (handEdits) mid-read of a view: its handle closes on this loop. Windows refuses a rename onto an open
    // file, so a writer that blocks the loop while it retries (a sync sleep) keeps the handle open until its retries run out
    const fh = await fs.promises.open(v, 'r'); setTimeout(() => fh.close(), 200);
    await recordAsync(f.pa.state, ev('written while a view was open'));
    assert.match(fs.readFileSync(v, 'utf8'), /written while a view was open/);
  } finally { await f.done(); }
});
const T0 = Date.parse('2026-11-30T10:00:00Z'), iso = ms => new Date(ms).toISOString(), STALE = 120000;
const run = (id, state, kind, at) => ({ id, kind: 'run', state, created: iso(at), data: { kind } });

test('who answers a waiting message: the running check-in with its start, its last tool and its heartbeat; nobody yet = the message time, the next tick and its reason; unknown parts are null; who took it = the seen mark, never a guess', () => {
  const runs = [run('RUN-5', 'running', 'worker', T0 - 9000), run('RUN-6', 'exited', 'checkin', T0 - 5000), run('RUN-7', 'running', 'checkin', T0 + 5000)];
  assert.deepEqual(answererOf({ since: iso(T0), runs, beat: r => (r.id === 'RUN-7' ? iso(T0 + 9000) : null), doing: r => (r.id === 'RUN-7' ? 'running Bash' : null), due: iso(T0 + 60000), why: 'x' }),
    { run: 'RUN-7', since: iso(T0 + 5000), asked: iso(T0), doing: 'running Bash', beat: iso(T0 + 9000), due: null, why: null, seen: null }, 'the running check-in answers: a worker or an ended check-in does not');
  assert.deepEqual(answererOf({ since: iso(T0), runs }), { run: 'RUN-7', since: iso(T0 + 5000), asked: iso(T0), doing: null, beat: null, due: null, why: null, seen: null }, 'no transcript and no heartbeat read: null, never a guess');
  assert.deepEqual(answererOf({ since: iso(T0), runs: runs.slice(0, 2), due: iso(T0 + 60000), why: 'paused (check-ins)' }),
    { run: null, since: iso(T0), asked: iso(T0), doing: null, beat: null, due: iso(T0 + 60000), why: 'paused (check-ins)', seen: null });
  assert.deepEqual(answererOf({ since: iso(T0), runs: [] }), { run: null, since: iso(T0), asked: iso(T0), doing: null, beat: null, due: null, why: null, seen: null });
  const mark = { who: 'checkin', run: 'RUN-8', ts: iso(T0 + 2000), of: 2, until: iso(T0 + 602000) }, two = [...runs, run('RUN-8', 'running', 'checkin', T0 + 1000)].sort((a, b) => (a.id === 'RUN-8') - (b.id === 'RUN-8'));
  assert.deepEqual(answererOf({ since: iso(T0), runs: two, seen: mark }), { run: 'RUN-8', since: iso(T0 + 1000), asked: iso(T0), doing: null, beat: null, due: null, why: null, seen: mark }, 'the check-in that marked it, not the newest one');
});

test('the phases of a reply and the stall rule: waiting, answering, no sign of life past the stale mark, nobody answering past the due time or on the reason the tick gave', () => {
  const none = answererOf({ since: iso(T0), runs: [], due: iso(T0 + 60000) }), ck = { ...none, run: 'RUN-7', since: iso(T0 + 5000), beat: iso(T0 + 10000), due: null };
  assert.deepEqual(replyPhase(none, T0 + 42000, STALE), { phase: 'waiting', secs: 42 });
  assert.deepEqual(replyPhase(none, T0 + 60000 + STALE, STALE), { phase: 'waiting', secs: 180 }, 'at the mark is not past it');
  assert.deepEqual(replyPhase(none, T0 + 60000 + STALE + 1000, STALE), { phase: 'overdue', secs: 181 }, 'nobody started: the stale mark after the tick was due');
  assert.deepEqual(replyPhase({ ...none, due: iso(T0 - 3600000) }, T0 + 30000, STALE), { phase: 'waiting', secs: 30 }, 'a due time from before the message: the message has its own stale mark first');
  assert.equal(replyPhase({ ...none, due: iso(T0 - 3600000) }, T0 + STALE + 1000, STALE).phase, 'overdue');
  assert.deepEqual(replyPhase({ ...none, why: 'paused (check-ins)' }, T0 + 3000, STALE), { phase: 'overdue', secs: 3 }, 'a reason of the tick = nobody answers, said at once');
  assert.equal(replyPhase({ ...none, due: null }, T0 + 9e6, STALE).phase, 'waiting', 'no due time known: no overdue guess');
  assert.deepEqual(replyPhase(ck, T0 + 70000, STALE), { phase: 'answering', secs: 65 }, 'the clock of an answering run counts from its start');
  assert.deepEqual(replyPhase(ck, T0 + 10000 + STALE, STALE), { phase: 'answering', secs: 125 });
  assert.deepEqual(replyPhase(ck, T0 + 10000 + STALE + 5000, STALE), { phase: 'stalled', secs: 125 }, 'the clock of a stall counts from the last heartbeat');
  assert.equal(replyPhase({ ...ck, beat: null }, T0 + 9e6, STALE).phase, 'answering', 'no heartbeat read: no stall guess');
  const ctl = { ...none, seen: { who: 'controller', run: null, ts: iso(T0 + 4000), of: 2, until: iso(T0 + 604000) } };
  assert.deepEqual(replyPhase(ctl, T0 + 64000, STALE), { phase: 'seen', secs: 60 }, 'the controller saw it: its clock counts from the mark, never a stall');
  assert.deepEqual(replyPhase({ ...ctl, run: 'RUN-7', since: iso(T0 + 5000), beat: iso(T0) }, T0 + 600000, STALE), { phase: 'seen', secs: 596 }, 'its fresh mark wins over a running check-in');
  assert.equal(replyPhase(ctl, T0 + 604000, STALE).phase, 'overdue', 'the lease ran out: the check-in phases again');
});

test('the phase line: who, what, a clock that takes a now; unknown parts read "not known yet"; a stall links the run; the mark moves only while something is on its way', () => {
  const none = answererOf({ since: iso(T0), runs: [] }), run7 = { ...none, run: 'RUN-7', since: iso(T0 + 5000), beat: iso(T0 + 10000), doing: 'running Bash' };
  const ck = { ...run7, seen: { who: 'checkin', run: 'RUN-7', ts: iso(T0 + 8000), of: 2, until: iso(T0 + 608000) } };
  const a = replyLine(none, T0 + 42000, STALE);
  assert.match(a, /<span class="ltext">Not seen yet: the controller is not connected\. Waiting for a check-in to start · /, 'no mark: said as the records have it');
  assert.match(a, /^<li class="small qwait qlive" role="status" data-reply="[^"]+" data-stale="120000"><span class="lmark pulse" aria-hidden="true">▶<\/span><span class="ltext">/);
  assert.match(a, /Waiting for a check-in to start · next check-in: not known yet · <b class="lclock">0:42<\/b>/);
  assert.match(replyLine(none, T0 + 43000, STALE), /<b class="lclock">0:43<\/b>/, 'the clock advances with now');
  assert.match(replyLine({ ...none, due: iso(T0 + 60000) }, T0, STALE), /next check-in due \d\d:\d\d · <b class="lclock">0:00/);
  assert.match(replyLine(ck, T0 + 70000, STALE), /Seen by <a href="#" class="id" data-rid="RUN-7">RUN-7<\/a> \(a check-in\) \d\d:\d\d · it is answering · running Bash · <b class="lclock">1:05<\/b>/);
  assert.match(replyLine(run7, T0 + 70000, STALE), /Not seen yet: the controller is not connected\. <a href="#" class="id" data-rid="RUN-7">RUN-7<\/a> \(a check-in\) is running; it or the next one answers · running Bash · /, 'a running check-in that has not marked it is not said to answer');
  const ctl = { ...none, seen: { who: 'controller', run: null, ts: iso(T0 + 4000), of: 2, until: iso(T0 + 604000) } };
  assert.match(replyLine(ctl, T0 + 64000, STALE), /class="lmark pulse"[^>]*>▶<\/span><span class="ltext">Seen by the controller \d\d:\d\d · it is answering · <b class="lclock">1:00<\/b>/);
  assert.match(replyLine({ ...ctl, due: iso(T0 + 660000) }, T0 + 605000, STALE), /Seen by the controller \d\d:\d\d, no reply by \d\d:\d\d\. Waiting for a check-in to start · next check-in due/, 'the lease ran out: said, and who answers next');
  assert.match(replyLine({ ...ck, doing: null }, T0 + 70000, STALE), /is answering · what it is doing: not known yet · /);
  assert.match(replyLine({ ...run7, asked: iso(T0 + 6000) }, T0 + 70000, STALE), /RUN-7<\/a> \(a check-in\) was already running when you wrote; it or the next one answers · running Bash · /);
  const s = replyLine(ck, T0 + 10000 + STALE + 5000, STALE);
  assert.match(s, /^<li class="small qwait qlive qstall" [^>]*><span class="lmark" aria-hidden="true">‖<\/span>/, 'a stall: a still mark');
  assert.match(s, /RUN-7<\/a>: no sign of life for <b class="lclock">2:05<\/b> · <a href="#" data-rid="RUN-7">open its live feed<\/a>/);
  const o = replyLine({ ...none, why: 'paused <b> (check-ins)', due: iso(T0 + 60000) }, T0 + 3000, STALE);
  assert.match(o, /qstall[\s\S]*No check-in is answering: paused &lt;b&gt; \(check-ins\) · next check-in due \d\d:\d\d · waiting <b class="lclock">0:03/);
  assert.match(replyLine({ ...none, due: iso(T0) }, T0 + STALE + 1000, STALE), /No check-in is answering: the reason is not known yet · it was due \d\d:\d\d · waiting <b class="lclock">2:01/);
  // the Inbox page draws it under the waiting question's thread; a question nobody waits on has none
  const qq = { type: 'question', id: 'Q-1', project: 'p', title: 't', options: [], created: iso(T0), thread: [{ seq: 2, ts: iso(T0), who: 'owner', ev: 'say', text: 'hi' }], waiting: 1, reply: ck };
  const html = inbox({ items: [qq], stale_ms: STALE }, { now: T0 + 70000, sanitize: x => x, projects: [] });
  assert.match(html, /id="qt-Q-1"[\s\S]*hi[\s\S]*<li class="small qwait qlive"[\s\S]*is answering · running Bash · <b class="lclock">1:05/);
  assert.ok(!/qlive/.test(inbox({ items: [{ ...qq, waiting: 0, reply: null }] }, { now: T0, sanitize: x => x, projects: [] })));
  assert.match(inbox({ items: [{ ...qq, reply: undefined }] }, { now: T0, sanitize: x => x, projects: [] }), /qlive[\s\S]*Who answers: not known yet/, 'a payload without the part says so');
});

test('the controller thread: while the chat works, its state stands where the reply will appear - the same mark, what it does, a clock that takes a now', () => {
  const st = { running: true, busy: true, since: T0, doing: 'running norn_status', queued: 1 };
  assert.equal(liveRow(st, T0 + 75000), '<li class="ev ev-live qlive" id="chat-live-row" data-cat="chat" role="status" data-chat="' + JSON.stringify(st).replace(/"/g, '&quot;') + '"><span class="lmark pulse" aria-hidden="true">▶</span><span class="ltext">The controller is answering · running norn_status · <b class="lclock">1:15</b> · 1 message waiting</span></li>');
  assert.match(liveRow({ busy: true, since: null, doing: null }, T0), /is answering · thinking · how long: not known yet/);
  assert.match(liveRow({ handing_off: true }, T0), /The controller is handing off to a new session/);
  assert.equal(liveRow({ running: true, busy: false }, T0), '', 'an idle chat has no line');
  const ev = [{ kind: 'you', cat: 'chat', key: 'k1', ts: iso(T0), text: 'hi' }];
  assert.match(renderThread(ev, { status: st, now: T0 + 75000 }), /data-key="k1"[\s\S]*<li class="ev ev-live qlive" id="chat-live-row"[\s\S]*1:15[\s\S]*<\/ol>$/, 'after the last message');
  assert.ok(!/chat-live-row/.test(renderThread(ev, { status: { busy: false } })));
  assert.ok(!/chat-live-row/.test(renderThread(ev, { status: st, filter: 'run' })), 'a filter that hides the chat hides its line');
});

test('dashboard: /api/inbox says per waiting question who answers - nobody yet, then the running check-in with its heartbeat; a paused project gives the reason', async () => {
  const f = await fixture();
  try {
    const card = async () => { const ib = (await f.get('/api/inbox?project=kestrel')).data; return { ib, c: ib.items.find(i => i.id === 'Q-1' && i.type === 'question') }; };
    let x = await card();
    assert.equal(x.ib.stale_ms, STALE); assert.equal(x.c.reply, null, 'nothing waits: no answerer');
    assert.equal((await f.post('/api/answer', { id: 'Q-1', text: 'what does this mean?' })).status, 200);
    x = await card(); const ts = x.c.thread[0].ts;
    assert.deepEqual({ ...x.c.reply, due: null }, { run: null, since: ts, asked: ts, doing: null, beat: null, due: null, why: null, seen: null });
    const r = await recordAsync(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude' } });
    fs.writeFileSync(hbPath(f.pa.state, r.id), '{}'); x = await card();
    // inbox-thread S3: a running check-in with no seen mark may answer, it is not said to be answering (the words the browser test waits for)
    assert.match(replyLine(x.c.reply, Date.now(), x.ib.stale_ms), new RegExp(`${r.id}</a> \\(a check-in\\) is running; it or the next one answers`));
    const old = new Date(Date.now() - 300e3); fs.utimesSync(hbPath(f.pa.state, r.id), old, old);
    x = await card();
    assert.equal(x.c.reply.run, r.id); assert.equal(x.c.reply.doing, null, 'no transcript: not known');
    assert.ok(Math.abs(Date.parse(x.c.reply.beat) - old.getTime()) < 2000, 'the time of the heartbeat file');
    assert.equal(replyPhase(x.c.reply, Date.now(), x.ib.stale_ms).phase, 'stalled');
    await recordAsync(f.pa.state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 1, outcome: 'crash' } });
    fs.writeFileSync(path.join(f.pa.state, 'PAUSED'), 'checkins\n');
    x = await card();
    assert.equal(x.c.reply.run, null); assert.match(x.c.reply.why, /paused/i);
    const m = await recordAsync(f.pa.state, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'controller', data: { seq: x.c.thread[0].seq } });   // inbox-thread S3
    x = await card();
    assert.deepEqual(x.c.reply.seen, { who: 'controller', run: null, ts: m.ts, of: x.c.thread[0].seq, until: m.data.until });
    assert.deepEqual(x.c.thread.map(e => e.ev), ['say'], 'the mark is in the line, not a message of the thread');
    assert.equal(replyPhase(x.c.reply, Date.now(), x.ib.stale_ms).phase, 'seen');
  } finally { await f.done(); }
});

test('the browser: a waiting question shows the phase line with a clock that advances; a check-in with a stale heartbeat turns it into the stall line with a link to the run', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(); let pg;
  try {
    assert.equal((await f.post('/api/answer', { id: 'Q-1', text: 'what does this mean?' })).status, 200);
    pg = await openPage();
    assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=inbox`), 'inbox');
    const L = '#qt-Q-1 .qlive';
    assert.match(await pg.until(`${q(L + ' .ltext')}?.textContent`), /Waiting for a check-in to start/);
    assert.equal(await pg.ev(`${q(L + ' .lmark')}.textContent + '|' + ${q(L + ' .lmark')}.classList.contains('pulse')`), '▶|true');
    const c0 = await pg.ev(`${q(L + ' .lclock')}.textContent`);
    assert.ok(await pg.until(`${q(L + ' .lclock')}?.textContent !== ${JSON.stringify(c0)}`, 5000), 'the clock advances by itself');
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll at 390 px'); await pg.send('Emulation.clearDeviceMetricsOverride');
    const r = await recordAsync(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude' } });
    fs.writeFileSync(hbPath(f.pa.state, r.id), '{}');
    // inbox-thread S3: with no seen mark the running check-in is named as the one that may answer, never "is answering" (a guess)
    assert.ok(await pg.until(`/${r.id} \\(a check-in\\) is running; it or the next one answers/.test(${q(L + ' .ltext')}?.textContent ?? '')`, 30000), 'the running check-in is named');
    const old = new Date(Date.now() - 300e3); fs.utimesSync(hbPath(f.pa.state, r.id), old, old);
    await recordAsync(f.pa.state, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'still there?', via: 'dashboard' } });   // a record: the page repaints
    assert.ok(await pg.until(`/no sign of life for \\d+:\\d\\d/.test(${q(L + '.qstall .ltext')}?.textContent ?? '')`, 30000), 'a stale heartbeat: the stall line');
    assert.equal(await pg.ev(`${q(L + ` a[data-rid="${r.id}"]`)}?.textContent`), r.id); assert.equal(await pg.ev(`${q(L + ' .lmark')}.classList.contains('pulse')`), false, 'a stall: the mark is still');
  } finally { await pg?.close(); await f.done(); }
});

// ---------- inbox-live S3 (owner DIR-a-89: "it should just be click to select the card itself (highlighting the card) and then the
// choose button is for choosing your selected card"): an option card is a radio of one group; ONE Choose button confirms the selected
// card and is disabled before; the selection lives in the page (pages/inbox-acts.mjs), so a repaint keeps it ----------
const Q3 = { type: 'question', id: 'Q-1', project: 'p', title: 't', created: '2026-11-30T10:00:00Z', options: [{ key: 'a', text: 'wait' }, { key: 'b', text: 'go <now>' }, { key: 'c', text: 'stop' }], recommend: { key: 'b', why: 'cheap', from: 'source' } };
const page3 = x => inbox({ items: [x] }, { now: Date.parse('2026-11-30T11:00:00Z'), sanitize: y => y, projects: [] });
test('an open question draws its options as one radio group, nothing selected, and ONE disabled Choose button; no per-option answer button', () => {
  const html = page3(Q3);
  assert.match(html, /<div class="opts" role="radiogroup" aria-label="Options of Q-1" data-id="Q-1">/);
  const cards = html.match(/<div class="opt[ "][^>]*>/g);
  assert.equal(cards.length, 3);
  for (const c of cards) { assert.match(c, /role="radio"/); assert.match(c, /aria-checked="false"/, 'nothing is selected when the question opens, the recommended card included'); assert.match(c, /data-id="Q-1"/); }
  assert.deepEqual(cards.map(c => /tabindex="(-?\d)"/.exec(c)[1]), ['0', '-1', '-1'], 'Tab reaches the group once');
  assert.match(cards[1], /class="opt rec"[^>]*data-key="b"[^>]*data-text="\(b\) go &lt;now&gt;"/, 'the card carries the answer its Choose sends');
  assert.match(html, /data-key="b"[^>]*>[\s\S]*?recommended/, 'the recommended card keeps its chip');
  const btns = html.match(/<button[^>]*data-act="answer"[^>]*>[^<]*<\/button>/g);
  assert.equal(btns.length, 1, 'one Choose button');
  assert.equal(btns[0], '<button class="primary" data-act="answer" data-project="p" data-id="Q-1" disabled>Choose</button>', 'disabled, no choice in it');
  assert.doesNotMatch(html, /data-choice=/);
  // an answer already sent from here: plain cards, no group to pick in
  const sent = page3({ ...Q3, home: 'b', pending: [{ ev: 'answer' }] });
  assert.doesNotMatch(sent, /role="radio/); assert.doesNotMatch(sent, /data-act="answer"/);
});
test('the arrow keys move the selection through the group and wrap; Space selects the card it is on; other keys move nothing', () => {
  const K = ['a', 'b', 'c'];
  assert.equal(pickStep(K, 'a', 'ArrowRight'), 'b'); assert.equal(pickStep(K, 'a', 'ArrowDown'), 'b');
  assert.equal(pickStep(K, 'c', 'ArrowRight'), 'a', 'wraps');
  assert.equal(pickStep(K, 'b', 'ArrowLeft'), 'a'); assert.equal(pickStep(K, 'a', 'ArrowUp'), 'c', 'wraps back');
  assert.equal(pickStep(K, 'b', ' '), 'b');
  assert.equal(pickStep(K, 'b', 'Enter'), null); assert.equal(pickStep(K, 'b', 'x'), null);
});
test('the controller window state line after a taken send: "sent / waiting for the controller to start" until the status shows the turn; a status with no turn and nothing waiting is said as that; never "idle" in between', () => {
  const sent = { at: 1 }, now = 60000;
  assert.deepEqual(sentState({ running: false, busy: false, queued: 0 }, null, now), { text: 'idle', cls: 'mute small', sent: null }, 'nothing sent: the status\'s own words');
  assert.deepEqual(sentState({ running: false, busy: false, queued: 1 }, sent, now), { text: 'sent / waiting for the controller to start', cls: 'small chat-live', sent });
  assert.deepEqual(sentState({ running: true, busy: false, queued: 2 }, sent, now), { text: 'sent / waiting for the controller to start', cls: 'small chat-live', sent }, 'held frame after frame');
  assert.deepEqual(sentState({ running: true, busy: true, since: 0, doing: 'running Bash', queued: 0 }, sent, now), { text: 'running Bash · 1:00', cls: 'small chat-live', sent: null }, 'the turn shows: the status speaks and the send is settled');
  assert.deepEqual(sentState({ running: true, busy: false, queued: 0 }, null, now), { text: 'session open', cls: 'mute small', sent: null });
  assert.deepEqual(sentState({ running: false, busy: false, queued: 0 }, sent, now), { text: 'sent / no turn is running', cls: 'mute small', sent }, 'the status says nothing started');
  assert.deepEqual(sentState({ handing_off: true, queued: 1 }, sent, now), { text: 'handing off ... · 1 message waiting', cls: 'small chat-live', sent }, 'a hand-off says itself; the send still waits');
});
const press = async (pg, key, code, vk, text) => { const k = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await pg.send('Input.dispatchKeyEvent', { type: 'keyDown', ...k, ...(text ? { text, unmodifiedText: text } : {}) }); await pg.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); };
test('the browser: a click on an option card selects it and answers nothing; Choose is disabled before, then answers with that card\'s key; arrows and Space select; the selection survives a repaint', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage();
    assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=inbox`), 'inbox');
    await pg.until(`!!${q(BOX)}`); await pg.ev(HOOK); await pg.ev(`window.__mode['/api/answer'] = 'hold'; true`);
    const CH = '#q-Q-1 .qanswer [data-act=answer]', card = k => `#q-Q-1 .opt[data-key=${k}]`;
    const look = () => pg.ev(`JSON.stringify({ on: [...document.querySelectorAll('#q-Q-1 .opt[aria-checked=true]')].map(c => c.dataset.key), tab: [...document.querySelectorAll('#q-Q-1 .opt[tabindex="0"]')].map(c => c.dataset.key), btn: ${q(CH)}.textContent, off: ${q(CH)}.disabled, focus: document.activeElement?.dataset?.key ?? null })`).then(JSON.parse);
    assert.equal(await pg.ev(`document.querySelectorAll('#q-Q-1 [data-act=answer]').length`), 1, 'no per-option answer button is left');
    assert.equal(await pg.ev(`${q('#q-Q-1 .opts')}.getAttribute('role') + '|' + ${q(card('a'))}.getAttribute('role')`), 'radiogroup|radio');
    assert.deepEqual(await look(), { on: [], tab: ['a'], btn: 'Choose', off: true, focus: null }, 'nothing selected at first, the recommended card included; Choose is disabled');
    await pg.ev(`${q(CH)}.click(); true`);
    assert.equal((await posts(pg, '/api/answer')).length, 0, 'a stray click on Choose answers nothing');
    // a click selects; it answers nothing
    await pg.ev(`${q(card('b'))}.click(); true`);
    assert.deepEqual(await look(), { on: ['b'], tab: ['b'], btn: 'Choose (b)', off: false, focus: null });
    assert.equal((await posts(pg, '/api/answer')).length, 0, 'selecting a card answers nothing');
    await pg.ev(`${q(card('a'))}.click(); true`);
    assert.deepEqual(await look(), { on: ['a'], tab: ['a'], btn: 'Choose (a)', off: false, focus: null }, 'a click on another card moves the selection');
    // the keyboard: arrows move the selection and the focus (and wrap)
    await pg.ev(`${q(card('a'))}.focus(); true`);
    await press(pg, 'ArrowRight', 'ArrowRight', 39);
    assert.deepEqual(await look(), { on: ['b'], tab: ['b'], btn: 'Choose (b)', off: false, focus: 'b' }, 'an arrow key moves the selection and the focus');
    await press(pg, 'ArrowRight', 'ArrowRight', 39);
    assert.deepEqual((await look()).on, ['a'], 'the group wraps');
    await press(pg, 'ArrowUp', 'ArrowUp', 38);
    assert.deepEqual((await look()).on, ['b']);
    // the selection (and the focus in the group) survives a live repaint
    await pg.ev(`window.__old = ${q(card('b'))}; true`);
    await recordAsync(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a live change', via: 'cli' } });
    assert.ok(await pg.until(`(n => !!n && n !== window.__old)(${q(card('b'))})`, 30000), 'the page re-rendered live');
    assert.deepEqual(await look(), { on: ['b'], tab: ['b'], btn: 'Choose (b)', off: false, focus: 'b' }, 'the selection survives the repaint');
    // Space on a card that is not the selected one selects it
    await pg.ev(`${q(card('a'))}.focus(); true`); await press(pg, ' ', 'Space', 32, ' ');
    assert.deepEqual(await look(), { on: ['a'], tab: ['a'], btn: 'Choose (a)', off: false, focus: 'a' }, 'Space selects');
    assert.equal((await posts(pg, '/api/answer')).length, 0);
    // a phone-wide page with a card selected does not scroll sideways, and the typed box keeps a usable width
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll at 390 px');
    assert.ok(await pg.ev(`${q(BOX)}.getBoundingClientRect().width`) >= 180, 'the answer box is not a sliver on a phone');
    await pg.send('Emulation.clearDeviceMetricsOverride');
    // Enter on Choose answers with the selected card's key, once
    await pg.ev(`${q(CH)}.focus(); true`); await enter(pg);
    await pg.until(`window.__posts.length === 1`);
    assert.deepEqual(await posts(pg, '/api/answer'), [{ path: '/api/answer', project: 'kestrel', id: 'Q-1', choice: 'a', text: '(a) wait' }], 'what an answer stores is unchanged');
    assert.deepEqual(JSON.parse(await pg.ev(`(b => JSON.stringify([b.disabled, b.textContent]))(${q(CH)})`)), [true, 'sending ...']);
    await pg.ev(`${q(card('b'))}.click(); true`);
    assert.deepEqual((await look()).on, ['a'], 'a click while the answer is on its way moves nothing');
    await pg.ev('window.__release()');
    assert.ok(await pg.until(`!${q('#q-Q-1')}`, 30000), 'the repaint: the question is answered');
  } finally { await pg?.close(); await f.done(); }
});

// ---------- inbox-live S4 (owner: "I got a 'missing token, reload dashboard' so i refreshed the page and tried again"): a page open
// across a dashboard restart sends without a reload, says it is older than the server, and reloads by itself only when nothing is lost
// (tests/dash-token.test.mjs has the token's rules and the refused-then-renewed send without a browser) ----------
import net from 'node:net';
// CI-46573686249: an open page's stream connection outlives the stream (HTTP keep-alive), and the page's reconnect comes in on it -
// a dashboard that is closing must not open a stream there, or its close (and with it the restart) never ends
test('a dashboard restart ends although an open page reconnects its stream on the connection it kept', { timeout: 60000 }, async () => {
  const f = await fixture(), port = Number(new URL(f.url).port), s = net.connect(port, '127.0.0.1');
  let got = '', restarted = null; s.setEncoding('utf8'); s.on('data', d => { got += d; }); s.on('error', () => {});
  const ask = route => s.write(`GET ${route} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: keep-alive\r\n\r\n`);
  const seen = async re => { for (let i = 0; i < 200 && !re.test(got) && !s.destroyed; i++) await new Promise(r => setTimeout(r, 50)); return re.test(got); };
  try {
    await new Promise((r, j) => { s.once('connect', r); s.once('error', j); });
    ask('/api/inbox?project=kestrel'); for (let i = 0; i < 2; i++) await new Promise(r => setImmediate(r));   // the server has the request: its connection is not idle when the close begins
    restarted = f.restart().then(() => 'restarted');
    assert.ok(await seen(/^HTTP\/1\.1 200 [\s\S]*"items"/), `the answer in flight is finished: ${got.slice(0, 200)}`);
    got = ''; if (!s.destroyed) ask('/api/stream?project=kestrel');   // the page's reconnect, on the same connection where it is still open
    assert.equal(await restarted, 'restarted');
    await seen(/event: hello/); assert.equal(got, '', 'the closed dashboard opened no stream on the kept connection');
    assert.equal((await f.get('/api/inbox?project=kestrel')).status, 200, 'the new dashboard answers on the same port');
  } finally { s.destroy(); await restarted?.catch(() => { /* a failed restart already failed the test in the body (or an assert before it did): only the clean-up is left */ }); await f.done(); }
});
// CI-47420374445 (Windows): the page's stream was still joining (its hub opening: stats, sig, flags) when the restart closed the
// dashboard - the hubs' close missed it, the join then added it and greeted it: the stream held the old dashboard's close past 15 s
test('a dashboard restart ends although the open page\'s stream is still joining when the close begins', { timeout: 60000 }, async () => {
  const f = await fixture(), port = Number(new URL(f.url).port), s = net.connect(port, '127.0.0.1');
  let got = '', restarted = null; s.setEncoding('utf8'); s.on('data', d => { got += d; }); s.on('error', () => {});
  try {
    await new Promise((r, j) => { s.once('connect', r); s.once('error', j); });
    // the join's call, not a count of loop turns: on loaded ubuntu CI 2000 setImmediate turns ended before the request reached it ([0, 0]).
    // The seat is taken before join's first await, its hub's stats are still out: the close below begins while the hub opens
    const { streams } = f.app, join = streams.join, seated = new Promise(r => { streams.join = (...a) => { const p = join(...a); r(); return p; }; });
    s.write(`GET /api/stream?project=kestrel HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`);
    await seated;
    assert.deepEqual([streams.clients(), streams.hubs()], [1, 0], 'the stream holds its seat while its hub is still opening');
    restarted = f.restart().then(() => 'restarted');
    assert.equal(await restarted, 'restarted');
    assert.doesNotMatch(got, /event: hello/, 'the closed dashboard greeted no stream');
    assert.equal((await f.get('/api/inbox?project=kestrel')).status, 200, 'the new dashboard answers on the same port');
  } finally { s.destroy(); await restarted?.catch(() => { /* a failed restart already failed the test in the body: only the clean-up is left */ }); await f.done(); }
});
test('the browser: after a dashboard restart the open page says it is older and sends an answer with ONE post; it reloads by itself only once no box holds unsaved text, the draft kept; a send still refused keeps the words and its reload button keeps them too', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture(); let pg;
  const said = async () => ((await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.id === 'Q-1' && i.type === 'question').thread ?? []).map(x => x.text);
  try {
    pg = await openPage();
    assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=inbox`), 'inbox');
    await pg.until(`!!${q(BOX)}`); await pg.ev(HOOK); await pg.ev(`window.__mode['/api/answer'] = 'count'; window.__old = true`);
    assert.equal(await pg.ev(`${q('#newer')}.hidden`), true, 'a page as new as its server says nothing');
    // a box nothing keeps (no draft: it is outside #main) holds text - the reload has to wait for it; the answer box holds a draft
    await pg.ev(`document.body.insertAdjacentHTML('beforeend', '<textarea id="loose"></textarea>'); true`);
    await pg.ev(typeInto('#loose', 'kept nowhere')); await pg.ev(typeInto(BOX, 'take the cheap model'));
    await f.restart();
    assert.match(await pg.until(`(n => n && !n.hidden && n.textContent)(${q('#newer')})`, 30000), /older than the running dashboard[\s\S]*unsaved text[\s\S]*reload now/, 'the stream came back with a new start: one quiet line');
    await pg.ev(`${q(SEND)}.click(); true`);
    // taken, not only on its way: since S14 the box empties and the thread shows the words (.qsending) before the POST leaves -
    // waiting on that alone read the new server before the answer reached it (CI-47759047216, Linux and Windows)
    assert.ok(await pg.until(`${q(BOX)}?.value === '' && !${q('#qt-Q-1 .qsending, #qt-Q-1 .qfailed')} && /take the cheap model/.test(${q('#qt-Q-1')}?.textContent ?? '')`, 30000), 'the old page sent it and the server took it: the thread shows it, no mark');
    assert.equal((await posts(pg, '/api/answer')).length, 1, 'ONE /api/answer left the page'); assert.deepEqual(await said(), ['take the cheap model'], 'and one reached the new server');
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the line does not scroll a phone sideways'); await pg.send('Emulation.clearDeviceMetricsOverride');
    // a new draft; the loose box still holds text past the typing rest: no reload
    await pg.ev(typeInto(BOX, 'second thought')); await new Promise(r => setTimeout(r, 6000));
    assert.equal(await pg.ev('window.__old'), true, 'no reload while a box holds unsaved text');
    await pg.ev(typeInto('#loose', ''));
    assert.ok(await pg.until(`!window.__old && document.body.dataset.ready === 'inbox' && ${q(BOX)}?.value === 'second thought'`, 30000), 'the box is empty: the page reloaded by itself, the draft is back');
    assert.equal(await pg.ev(`${q('#newer')}.hidden`), true, 'the new page is as new as its server');
    assert.match(await pg.ev('location.search'), /project=kestrel&tab=inbox/, 'the same project and page');
    // the renewal fails (the token route is down) and the server refuses the old token: the words stay in the thread marked failed with the reason
    // and a reload button, and are back in the box
    await pg.ev(`(() => { const f0 = window.fetch; window.__old = true; window.fetch = (u, o) => { const p = String(u).split('?')[0];
      if (p === '/api/token') return Promise.reject(new TypeError('Failed to fetch'));
      if (o?.method === 'POST' && p === '/api/answer') return Promise.resolve(new Response(JSON.stringify({ error: 'Missing dashboard token. Reload the page.', stale_token: true }), { status: 403, headers: { 'content-type': 'application/json' } }));
      return f0(u, o); }; return true; })()`);
    await pg.ev(`${q(SEND)}.click(); true`);
    assert.match(await pg.until(`${q('#qt-Q-1 .qfailed')}?.textContent`), /not sent: this page is older than the running dashboard[\s\S]*Reload \(your text is kept\)/);
    assert.equal(await pg.ev(`${q(BOX)}.value`), 'second thought', 'a refused send\'s words are back in the box');
    await pg.ev(`${q('#qt-Q-1 .qfailed [data-act=reload-keep]')}.click(); true`);
    assert.ok(await pg.until(`!window.__old && document.body.dataset.ready === 'inbox' && ${q(BOX)}?.value === 'second thought'`, 30000), 'its reload keeps the draft');
    assert.deepEqual(await said(), ['take the cheap model'], 'the refused words were not sent');
  } finally { await pg?.close(); await f.done(); }
});

// readable-text S2: the renderer's keys stop riding on each answer - GET /api/prose (lanes, homes, repo; no process start, no log read)
// and POST /api/prose/resolve (a path -> its Docs key or a file of the repo; a GRD id -> the run that raised it), both in routes/inbox.mjs
test('dashboard: GET /api/prose answers the project\'s lanes, homes and repo with no process start and no log read, inside the other budget', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    await recordAsync(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'perf-audit' } });
    await f.get('/api/prose?project=kestrel');   // warm
    const x = await f.get('/api/prose?project=kestrel');
    assert.equal(x.status, 200, JSON.stringify(x.data));
    assert.deepEqual(Object.keys(x.data).sort(), ['homes', 'lanes', 'repo']);
    assert.ok(x.data.lanes.includes('perf-audit') && Array.isArray(x.data.homes), JSON.stringify(x.data));
    assert.equal(x.data.repo, null, 'the fixture repo has no GitHub origin');
    const { BUDGETS } = await import('../engine/dash/speedwatch.mjs'), b = BUDGETS.routes.other, lim = k => b.now?.[k] ?? b[k];
    const v = Object.fromEntries((await f.get('/api/speed')).data.budgets.filter(r => r.route === 'other').map(r => [r.budget.slice('other'.length + 1), r]));
    assert.equal(v.starts.value, 0, 'no process start'); assert.ok(v.log_reads.value <= lim('log_reads'), `${v.log_reads.value} event-log reads`);
    assert.ok(Buffer.byteLength(JSON.stringify(x.data)) <= lim('kb') * 1024);
    assert.equal((await f.get('/api/prose?project=nope')).status, 404, 'an unknown project');
  } finally { await f.done(); }
});

test('dashboard: POST /api/prose/resolve - a file of the project root is { code }, a doc the Docs reader holds its Docs key, anything else nothing; a GRD id its run', async () => {
  const f = await fixture();
  try {
    fs.mkdirSync(path.join(f.pa.root, 'engine'), { recursive: true }); fs.writeFileSync(path.join(f.pa.root, 'engine', 'ui.mjs'), 'x\n');
    fs.writeFileSync(path.join(f.root, 'outside.md'), 'x\n');
    const g = await recordAsync(f.pa.state, { kind: 'guard', ev: 'create', by: 'launcher', data: { run: 'RUN-7', cls: 'tool-spam', why: 'many reads' } });
    const abs = path.join(f.pa.root, 'engine', 'ui.mjs');
    const r = await f.post('/api/prose/resolve', { project: 'kestrel', paths: ['engine/ui.mjs', 'engine\\ui.mjs', abs, 'PLAN.md', 'progress.md', 'nope/x.md', '../outside.md', path.join(f.root, 'outside.md'), 'engine'], grd: [g.id, 'GRD-999'] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.paths['engine/ui.mjs'], { code: 'engine/ui.mjs' });
    assert.deepEqual(r.data.paths['engine\\ui.mjs'], { code: 'engine/ui.mjs' }, 'a backslash is a separator');
    assert.deepEqual(r.data.paths[abs], { code: 'engine/ui.mjs' }, 'an absolute path inside the root');
    assert.match(r.data.paths['PLAN.md']?.doc ?? '', /^doc-/, 'a project doc opens in Docs, as before');
    assert.deepEqual(r.data.paths['progress.md'], { code: 'progress.md' });
    for (const p of ['nope/x.md', '../outside.md', path.join(f.root, 'outside.md'), 'engine']) assert.equal(r.data.paths[p], null, `${p}: nothing (missing, outside the root, a folder)`);
    assert.deepEqual(r.data.grd, { [g.id]: 'RUN-7', 'GRD-999': null });
    assert.equal((await f.post('/api/prose/resolve', { project: 'kestrel', paths: 'x' })).status, 400, 'paths must be a list');
    assert.equal((await f.post('/api/prose/resolve', { project: 'kestrel', paths: Array(201).fill('a.md') })).status, 400, 'at most 200 a call');
  } finally { await f.done(); }
});

// readable-text S7: one source for the renderer's keys - GET /api/prose. The Inbox and Records answers carry no prose key (the
// field-by-field text list that fed it is gone) and the Inbox page reads ctx.prose; a bare file name resolves through the Code page's
// index (<state>/code/index.json, read by the server, no process start) when exactly one indexed file carries it
test('readable-text S7: /api/inbox and /api/records answer no prose key; no route module holds proseOf', async () => {
  const f = await fixture();
  try {
    for (const r of ['/api/inbox?project=kestrel', '/api/inbox', '/api/records?project=kestrel']) { const x = await f.get(r);
      assert.equal(x.status, 200, JSON.stringify(x.data)); assert.ok(!('prose' in x.data), `${r}: no prose key`); }
  } finally { await f.done(); }
  const src = n => fs.readFileSync(new URL(`../engine/dash/routes/${n}.mjs`, import.meta.url), 'utf8');
  for (const n of ['inbox', 'records', 'ledger']) assert.doesNotMatch(src(n), /\bproseOf\b/, `routes/${n}.mjs`);
});

test('readable-text S7: the Inbox page reads the page\'s keys (ctx.prose), not a key of the answer', () => {
  const KEYS = { lanes: ['ci-fix'], homes: ['b'], repo: 'acme/norn' }, q = { type: 'question', id: 'Q-9', project: 'p', title: 'b/ci-fix asks', lane: 'ci-fix', body: 'PR #5 on b/ci-fix', created: new Date().toISOString(), options: [] };
  const marks = h => [/data-rid="L:b\/ci-fix"/.test(h), /href="https:\/\/github\.com\/acme\/norn\/pull\/5"/.test(h)];
  assert.deepEqual(marks(inbox({ items: [q] }, { project: 'p', prose: { p: KEYS }, projects: [] })), [true, true], 'the other home\'s lane and the PR link, from ctx.prose');
  assert.deepEqual(marks(inbox({ items: [q], prose: { p: KEYS } }, { project: 'p', projects: [] })), [false, false], 'an answer\'s prose key is not read');
});

test('readable-text S7: POST /api/prose/resolve - a bare name one file of the Code page\'s index carries is that file; a name two carry, or none, is nothing', async () => {
  const f = await fixture();
  try {
    const FILES = ['engine/ui.mjs', 'a/dup.mjs', 'b/dup.mjs', 'tests/fixtures/x/ui.mjs', 'tests/fixtures/x/FIX.md'];
    for (const rel of FILES) { fs.mkdirSync(path.dirname(path.join(f.pa.root, rel)), { recursive: true }); fs.writeFileSync(path.join(f.pa.root, rel), 'x\n'); }
    const ix = path.join(f.pa.state, 'code', 'index.json'); fs.mkdirSync(path.dirname(ix), { recursive: true });
    fs.writeFileSync(ix, JSON.stringify({ sha: 'abc', files: [...FILES, 'gone/old.mjs'].map(file => ({ file, lines: 1 })) }));
    const r = await f.post('/api/prose/resolve', { project: 'kestrel', paths: ['ui.mjs', 'dup.mjs', 'old.mjs', 'nothing.mjs', 'UI.mjs', 'FIX.md'], grd: [] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.paths, { 'ui.mjs': { code: 'engine/ui.mjs' }, 'dup.mjs': null, 'old.mjs': null, 'nothing.mjs': null, 'UI.mjs': null, 'FIX.md': null },
      'one indexed file: that file (a test fixture of the same name aside); two: neither; an indexed file gone from the root: nothing; no such name: nothing; the name as written (case kept); a fixture alone: nothing');
    fs.writeFileSync(ix, JSON.stringify({ sha: 'abd', files: [{ file: 'a/dup.mjs', lines: 1 }] }));
    const t = new Date(Date.now() + 5000); fs.utimesSync(ix, t, t);
    assert.deepEqual((await f.post('/api/prose/resolve', { project: 'kestrel', paths: ['dup.mjs', 'ui.mjs'], grd: [] })).data.paths, { 'dup.mjs': { code: 'a/dup.mjs' }, 'ui.mjs': null }, 'a new index is read again');
  } finally { await f.done(); }
});

// ---------- readable-text S8 (DEC-b-391, Q-b-146 'inbox'): a mail has a page. The Inbox's chip row has a fourth chip, Mail, off by default
// with its count; on, the project's mails newest first - from, to, subject, state, the body through the one renderer, clamped. The group
// is read-only and needs nothing of the owner. The mails are not in /api/inbox's answer (its count is): GET /api/mail loads them when the
// chip is pressed or a MAIL chip is followed (pages/inbox-acts.mjs open-mail). ----------
const MAILS = [
  { id: 'MAIL-b-9', project: 'p', from: 'RUN-b-7', to: 'role:controller@b', subject: 'Main red 780bf19b', state: 'queued', urgent: true, created: '2026-12-06T11:00:00Z',
    body: `Main red 780bf19b (windows shard 2/4: tests/dash-latency.test.mjs:82 one strip request per render 2 !== 1). Home b owns it: RUN-b-1976 on b/ci-fix. ${'More words. '.repeat(30)}` },
  { id: 'MAIL-b-8', project: 'p', from: 'role:checkin@b', to: 'lane:b/ci-fix', subject: 'take <it>', state: 'acked', urgent: false, created: '2026-12-06T10:00:00Z', body: 'short' },
];
test('readable-text S8: the Inbox has a fourth chip, Mail, off by default with its count; on, the mails newest first - from, to, subject, state, the body through the renderer, clamped; read-only', () => {
  const now = Date.parse('2026-12-06T12:00:00Z'), q = { type: 'question', id: 'Q-1', project: 'p', title: 't', options: [], created: '2026-12-06T10:00:00Z' };
  const off = inbox({ items: [q], mail_n: 7 }, { now, projects: [], project: 'p' }), chipOf = h => h.match(/<button class="hf" data-act="inbox-show" data-show="mail"[^>]*>[^]*?<\/button>/)?.[0] ?? '';
  assert.equal((off.match(/data-act="inbox-show"/g) || []).length, 4, 'Questions, Cards, Resolved, Mail');
  assert.match(chipOf(off), /aria-pressed="false"/, 'off by default'); assert.match(chipOf(off), /Mail/); assert.match(chipOf(off), />7</, 'its count, from /api/inbox');
  assert.doesNotMatch(off, /id="inbox-mail"/, 'off: no group');
  const ctx = { now, projects: [], project: 'p', inboxShow: new Set(['mail']), inboxMail: { project: 'p', mails: MAILS, n: 2, limit: 50, max: 500, at: '2026-12-06T11:59:00Z' }, prose: { p: { lanes: ['ci-fix'], homes: ['b'] } } };
  const on = inbox({ items: [q], mail_n: 2 }, ctx), sec = on.slice(on.indexOf('<section id="inbox-mail"'));
  assert.match(chipOf(on), /aria-pressed="true"/);
  assert.ok(on.includes('<section id="inbox-mail"') && !on.includes('id="q-Q-1"'), 'only the groups shown: Mail, no questions');
  assert.ok(sec.indexOf('id="q-MAIL-b-9"') > 0 && sec.indexOf('id="q-MAIL-b-9"') < sec.indexOf('id="q-MAIL-b-8"'), 'newest first, as the server sends them; the card is the Inbox\'s place element (q-<id>), so a jump marks it');
  const m9 = sec.slice(sec.indexOf('id="q-MAIL-b-9"'), sec.indexOf('id="q-MAIL-b-8"'));
  assert.match(m9, /data-rid="RUN-b-7"/, 'from: a run is its chip'); assert.match(m9, /role:controller@b/, 'to');
  assert.match(m9, /Main red/, 'the subject'); assert.match(m9, /class="chip open">queued</, 'its state'); assert.match(m9, /urgent/);
  assert.match(m9, /<div class="prose pclamp" data-key="p:MAIL-b-9">/, 'the body through the renderer, clamped, its "more" kept over a repaint');
  assert.match(m9, /data-rid="RUN-b-1976"/); assert.match(m9, /data-path="tests\/dash-latency\.test\.mjs"[^>]*data-line="82"/); assert.match(m9, /data-rid="L:b\/ci-fix"/);
  assert.match(m9, /<span class="pop pmono">!==<\/span>/, 'the strict operator as written');
  assert.match(sec, /take &lt;it&gt;/, 'a subject is escaped'); assert.match(sec, /class="chip done">acked</);
  assert.doesNotMatch(sec, /<textarea|data-act="answer|data-act="got-it"|data-act="rule"/, 'read-only: no answer box, no answer button');
  assert.match(sec, /2 mails, newest first · read [^<]+ · <button type="button" class="lnk" data-act="inbox-mail-read">Read again<\/button>/, 'when it was read, and a read again');
  const busy = inbox({ items: [], mail_n: 2 }, { ...ctx, inboxMail: { project: 'p', loading: true } });
  assert.match(busy, /<section id="inbox-mail" aria-busy="true"><p class="small mute">loading the mail/, 'on, being read: it says so');
  for (const v of [null, { ...ctx.inboxMail, project: 'other' }]) assert.match(inbox({ items: [] }, { ...ctx, inboxMail: v }), /<section id="inbox-mail"><button type="button" data-act="inbox-mail-read">Show the mail<\/button>/, 'not read, or read for another project: one button reads it - never a "loading" that stays');
  const more = inbox({ items: [], mail_n: 120 }, { ...ctx, inboxMail: { project: 'p', mails: MAILS, n: 120, limit: 50 } });
  assert.match(more, /data-act="inbox-mail-more"[^>]*>[^<]*118 older/, 'past the limit: the older ones on a tap');
});

test('readable-text S8: /api/inbox carries the mail count, not the mails; GET /api/mail lists the project\'s mails newest first, the named one past the limit; nothing is added to needs_you', async () => {
  const f = await fixture();
  try {
    const before = (await f.get('/api/inbox?project=kestrel')).data, ids = [];
    for (let i = 1; i <= 4; i++) ids.push((await recordAsync(f.pa.state, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'role:checkin', subject: `note ${i}`, body: `body ${i}: see RUN-7` } })).id);
    await recordAsync(f.pa.state, { kind: 'mail', ev: 'ack', id: ids[0], by: 'checkin', data: {} });
    const ib = (await f.get('/api/inbox?project=kestrel')).data;
    assert.equal(ib.mail_n, 4, 'the chip\'s count'); assert.equal(ib.needs_you, before.needs_you, 'mail needs nothing of the owner');
    assert.doesNotMatch(JSON.stringify(ib), /body \d: see/, 'no mail in the first answer');
    const m = await f.get('/api/mail?project=kestrel&limit=2');
    assert.equal(m.status, 200, JSON.stringify(m.data));
    assert.deepEqual(m.data.mails.map(x => x.id), [ids[3], ids[2]], 'newest first, at most limit'); assert.equal(m.data.n, 4); assert.equal(m.data.limit, 2);
    assert.deepEqual(Object.keys(m.data.mails[0]).sort(), ['body', 'created', 'from', 'id', 'project', 'state', 'subject', 'to', 'urgent', 'where']);
    assert.deepEqual([m.data.mails[0].subject, m.data.mails[0].body, m.data.mails[0].project, m.data.mails[0].state], ['note 4', 'body 4: see RUN-7', 'kestrel', 'queued']);
    const one = (await f.get(`/api/mail?project=kestrel&limit=2&id=${ids[0]}`)).data;
    assert.deepEqual(one.mails.map(x => x.id), [ids[3], ids[2], ids[0]], 'the named mail is listed though past the limit'); assert.equal(one.mails[2].state, 'acked');
    const all = (await f.get('/api/mail')).data;
    assert.ok(all.mails.length >= 4 && all.mails.every(x => typeof x.project === 'string'), 'All projects: each mail names its project');
    assert.equal((await f.get('/api/mail?project=nope')).status, 404, 'an unknown project');
    for (const bad of ['limit=0', 'limit=x', 'limit=501', 'id=DEC-1']) assert.equal((await f.get(`/api/mail?project=kestrel&${bad}`)).status, 400, bad);
  } finally { await f.done(); }
});

test('the browser, S8: the mails load only when Mail is pressed; a MAIL chip in a question opens the Inbox with Mail on and that mail marked; at 390 px a 2,000-character body does not scroll sideways', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    await recordAsync(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'mail-read' } });
    const long = `${'a-long-folder-name-for-the-phone-'.repeat(3)}x/${'and-a-long-file-name-'.repeat(3)}y.md`;
    const body = `Main red: see notes/${long}:3 and RUN-7. ${'Word salad for a long body. '.repeat(80)}`.slice(0, 2000);
    const m = await recordAsync(f.pa.state, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'role:checkin', subject: 'a long one', body } });
    const qid = (await recordAsync(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'Read it?', lane: 'mail-read', body: `As ${m.id} says.`, options: [{ key: 'A', text: 'yes' }] } })).id;
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=inbox`), 'inbox');
      const chip = `document.querySelector('#q-${qid} .qbody [data-act=open-mail]')`, mailGets = `performance.getEntriesByType('resource').filter(e => /\\/api\\/mail\\b/.test(e.name)).length`;
      assert.ok(await pg.until(`!!${chip}`, 60000), 'the MAIL chip in the body');
      assert.equal(await pg.ev(mailGets), 0, 'no mail fetched before Mail is asked for');
      await pg.ev(`${chip}.click(); true`);
      assert.ok(await pg.until(`!!document.querySelector('#q-${m.id}.hit')`, 60000), 'the mail is in view and marked');
      assert.equal(await pg.ev(`document.querySelector('[data-act=inbox-show][data-show=mail]').getAttribute('aria-pressed')`), 'true', 'Mail is on');
      assert.ok(await pg.ev(mailGets) >= 1, 'the mails came from GET /api/mail');
      assert.equal(await pg.ev(`new URLSearchParams(location.search).get('q')`), m.id, 'the place is in the URL');
      await pg.ev(`document.querySelector('#q-${m.id} .pmore')?.click(); true`);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the opened 2,000-character body wraps: no sideways scroll');
      assert.equal(await pg.ev(`document.querySelectorAll('#inbox-mail textarea, #inbox-mail [data-act^=answer]').length`), 0, 'read-only');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});
