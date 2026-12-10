// dash-speed S14 (DIR-b-37 "not as fluid or animated as the harness"): an action shows at once and rolls back visibly; replies stream;
// short purposeful transitions. Node-side: the outbox state (pending -> confirmed, or refused -> failed with its reason, Retry, the words
// back to the box once), the rows each state paints, a streamed reply / chat line drawn as the page's own row, and the motion rules (a
// new row fades in <= 150 ms, a tab switch <= 120 ms, nothing moves without the root's motion class). The browser rows: inbox-live.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox, sendingRow, pendingDirRow, chatFold, threadRow, homeEvents, renderThread } from '../engine/dash/home.mjs';
import { inboxPanel, sendingMsg, failNote, liveMsg } from '../engine/dash/pages/inbox.mjs';
import { icon } from '../engine/dash/icons.mjs';
import { fx, freshOf, play, enterNew, ENTER_MS, SWAP_MS } from '../engine/dash/norn/motion.mjs';

test('the outbox: a send is pending at once, a second one under its key sends nothing; the server confirms it (gone) or refuses it (failed, its reason)', () => {
  const o = createOutbox();
  assert.equal(o.send('Q-1', { text: 'take b', typed: true }), true);
  assert.equal(o.pending('Q-1'), true); assert.equal(o.get('Q-1').state, 'pending');
  assert.equal(o.send('Q-1', { text: 'again' }), false, 'a second tap in flight sends nothing'); assert.equal(o.get('Q-1').text, 'take b');
  assert.equal(o.back('Q-1'), null, 'a pending send keeps its words in the thread');
  o.ok('Q-1'); assert.equal(o.get('Q-1'), null, 'confirmed: the entry goes, the next paint draws the server\'s row'); assert.deepEqual(o.entries(), []);
  o.send('chat', { text: 'are you there', typed: true });
  const f = o.fail('chat', 'the home is away', { stale: 1 });
  assert.deepEqual([f.state, f.msg, f.stale, f.text], ['failed', 'the home is away', true, 'are you there'], 'rolled back: failed, its reason kept');
  assert.equal(o.pending('chat'), false);
  assert.equal(o.back('chat'), 'are you there', 'the words go back to the box'); assert.equal(o.back('chat'), null, '... once');
  assert.equal(o.send('chat', { ...o.get('chat') }), true, 'Retry: a failed send is sent again');
  assert.deepEqual([o.get('chat').state, o.get('chat').msg, o.get('chat').back], ['pending', '', false]);
  o.fail('chat', 'still away'); assert.equal(o.back('chat'), 'are you there', 'a second refusal hands the words back again');
  assert.equal(o.fail('none', 'x'), null, 'no send, nothing to refuse');
  o.send('d1', { text: 'a choice' }); o.fail('d1', 'no'); assert.equal(o.back('d1'), null, 'a picked card has no typed words to give back');
  o.send('c2', { text: 'hi', typed: true }); o.landed('c2'); o.fail('c2', 'lost'); assert.equal(o.back('c2'), null, 'its line already landed: nothing goes back');
  o.drop('c2'); assert.equal(o.get('c2'), null);
});

test('the rows: pending = the list\'s own markup with a sending mark; failed = the reason and a Retry (a reload beside it when the page is too old), all escaped', () => {
  assert.equal(sendingRow('hi <i>'), '<li class="ev ev-you ev-sending" data-cat="chat"><div class="who">you · sending ...</div><div class="bubble txt">hi &lt;i&gt;</div></li>');
  const chat = sendingRow('hi <i>', { msg: 'the <home> is away', stale: true });
  assert.match(chat, /^<li class="ev ev-you ev-failed" data-cat="chat" role="alert"><div class="who">you · not sent: the &lt;home&gt; is away<\/div><div class="bubble txt">hi &lt;i&gt;<\/div>/);
  assert.match(chat, /data-act="chat-retry"><svg[^]*<\/svg>Retry<\/button> <button class="ghost" data-act="reload-keep">/);
  assert.doesNotMatch(sendingRow('x', { msg: 'm' }), /reload-keep/);
  const ans = sendingMsg('Q-1', 'a <b>', { msg: 'refused', project: 'p' });
  assert.match(ans, /^<li class="qmsg own qfailed" id="qsend-Q-1" role="alert"><span class="small qfail">you · not sent: refused<\/span><div>a &lt;b&gt;<\/div>/);
  assert.match(ans, /<button class="ghost" data-act="answer-retry" data-id="Q-1" data-project="p"><svg[^>]*>.*?<\/svg>Retry<\/button>/);
  assert.equal(sendingMsg('Q-1', 'x', null), sendingMsg('Q-1', 'x'), 'pending: the S1 mark');
  assert.equal(failNote('no', false, { id: 'Q-2', project: 'p' }), `<span class="small qfail" role="alert">Not sent: no <button class="ghost" data-act="answer-retry" data-id="Q-2" data-project="p">${icon('retry')}Retry</button></span>`, 'a tap with no words: the reason and a Retry beside its button');
  const dp = pendingDirRow(3, { text: 'ship <it>', state: 'pending' }), df = pendingDirRow(3, { text: 'ship <it>', state: 'failed', msg: 'too long' });
  for (const r of [dp, df]) assert.equal((r.match(/<td/g) || []).length, 6, 'a record row\'s six cells (pages/ledger.mjs row)');
  assert.match(dp, /^<tr class="rec-pending" id="rec-pending-3" data-state="pending">/); assert.match(dp, /sending \.\.\.[\s\S]*ship &lt;it&gt;/); assert.doesNotMatch(dp, /Retry/);
  assert.match(df, /^<tr class="rec-pending rec-failed" id="rec-pending-3" data-state="failed" role="alert">/); assert.match(df, /Not sent: too long/); assert.match(df, /data-act="directive-retry" data-k="3"><svg[^>]*>.*?<\/svg>Retry/);
});

test('a streamed reply lands as the Inbox draws it: the record\'s row is the row the page draws from the server\'s thread (same id, same markup)', () => {
  const now = Date.parse('2026-12-06T12:00:00Z'), ts = '2026-12-06T11:58:00Z';
  const rec = { kind: 'question', ev: 'reply', id: 'Q-1', seq: 7, ts, by: 'controller', data: { text: 'take **(b)**', propose: { key: 'b', text: 'the cheap model' } } };
  const row = liveMsg(rec, { project: 'p', now });
  assert.match(row, /^<li class="qmsg ctl" id="qm-Q-1-7">/);
  const page = inboxPanel('needs', { items: [{ type: 'question', id: 'Q-1', project: 'p', title: 't', options: [], created: ts,
    thread: [{ seq: 7, ts, who: 'controller', run: null, ev: 'reply', text: 'take **(b)**', propose: { key: 'b', text: 'the cheap model' } }] }] }, { now, projects: [], project: 'p' });
  assert.ok(page.includes(row), 'the repaint after it draws the same row: nothing moves');
  assert.match(liveMsg({ ...rec, ev: 'say', seq: 8, by: 'owner', data: { text: 'and c?' } }, { project: 'p', now }), /^<li class="qmsg own" id="qm-Q-1-8">/);
  assert.equal(liveMsg({ kind: 'question', ev: 'answer', id: 'Q-1', seq: 9, data: {} }, {}), null, 'an answer changes more than its thread: the read draws it');
  assert.equal(liveMsg({ kind: 'directive', ev: 'create', id: 'DIR-1', data: { text: 'x' } }, {}), null);
});

test('controller-window L3: a chat line folded alone (chatFold, as the conversation view does) draws the row the whole thread draws; a verdict, a result change the row they close', () => {
  const lines = [{ kind: 'owner', ts: '2026-12-06T11:00:00Z', text: 'hi' }, { kind: 'text', ts: '2026-12-06T11:00:05Z', text: 'hello **you**' }, { kind: 'norn', ts: '2026-12-06T11:00:06Z', text: 'model set', cmd: 'model' },
    { kind: 'approval', ts: '2026-12-06T11:00:07Z', id: 'A1', title: 'push', text: 'x' }, { kind: 'tool', ts: '2026-12-06T11:00:08Z', id: 't1', name: 'Read', input: { file_path: 'a.mjs' } },
    { kind: 'result', ts: '2026-12-06T11:00:09.500Z', id: 't1', text: 'ok' }, { kind: 'verdict', ts: '2026-12-06T11:00:10Z', id: 'A1', verdict: 'approve' }];
  const page = renderThread(homeEvents({ thread: lines }), { project: 'p' }), fold = chatFold(), got = lines.map((l, i) => fold.line(l, i));
  for (const r of got.slice(0, 3)) assert.ok(page.includes(threadRow(r.add, { project: 'p' })), `${r.add.kind}: the same row as the read draws`);
  assert.deepEqual(got.map(r => r.add?.kind ?? null), ['you', 'controller', 'norn', 'approval', 'tool', null, null]);
  assert.equal(got[5].update[0], got[4].add, 'the result closes its tool row'); assert.deepEqual([got[4].add.done, got[4].add.ms, got[4].add.arg], [true, 1500, 'a.mjs']);
  assert.equal(got[6].update[0], got[3].add, 'the verdict decides its card'); assert.equal(got[3].add.state, 'approved');
  assert.ok(page.includes(threadRow(got[4].add, { project: 'p' })) && page.includes(threadRow(got[3].add, { project: 'p' })), 'once closed, the rows are the read\'s');
  assert.match(threadRow(got[1].add, { filter: 'needs' }), /^<li [^>]* hidden data-ts="[^"]+" data-key="c1">/, 'a filter that hides the chat hides a drawn line too');
});

test('motion: a new row fades in within 150 ms, a tab switch within 120 ms; the Norn look reveals in steps (no translucency); nothing moves without the motion class (reduced motion, QUIET, hidden)', () => {
  assert.ok(ENTER_MS <= 150 && SWAP_MS <= 120);
  for (const k of ['enter', 'swap']) for (const norn of [false, true]) {
    const [frames, o] = fx(k, norn);
    assert.ok(o.duration <= (k === 'swap' ? 120 : 150), `${k} ${norn}`); assert.ok(!('delay' in o), 'no transition delays a paint');
    assert.notEqual(frames[0].opacity, 0, 'the first frame already shows the row or page');
    if (norn) assert.ok(frames.every(f => !('opacity' in f)), 'the Norn look: no translucency');
  }
  const calls = [], el = id => ({ id, dataset: {}, animate: (k, o) => calls.push([id, o.duration]) });
  const root = (...c) => ({ classList: { contains: x => c.includes(x) } });
  assert.equal(play([el('a')], 'enter', root('norn')), 0, 'no motion class (reduced motion / QUIET / hidden): nothing animates');
  assert.equal(play([el('a'), null], 'enter', root('motion')), 1); assert.deepEqual(calls, [['a', 150]]);
  assert.equal(play([el('p')], 'swap', root('motion', 'norn')), 1); assert.deepEqual(calls.at(-1), ['p', 120]);
  // which rows are new: those not on the page before; none on a first paint of a page or when a filter changed the list
  assert.deepEqual(freshOf(new Set(['a', 'b']), ['a', 'b', 'c']), ['c']);
  assert.deepEqual(freshOf(null, ['a']), [], 'another page was shown: the swap covers it');
  assert.deepEqual(freshOf(new Set(), Array.from({ length: 9 }, (_, i) => `r${i}`)), [], 'nine new rows: a view changed, no row is news');
  calls.length = 0;
  const host = { querySelectorAll: () => [el('qm-Q-1-1'), el('qm-Q-1-2'), { id: '', dataset: { key: 'c4' }, animate: () => calls.push(['c4']) }] };
  assert.equal(enterNew(host, new Set(['qm-Q-1-1']), root('motion')), 2); assert.deepEqual(calls.map(c => c[0]), ['qm-Q-1-2', 'c4']);
  assert.equal(enterNew(host, new Set(['qm-Q-1-1']), root()), 0);
});
