// inbox-thread S7 (the kept closed thread): a question closed after the owner wrote in its thread, with a closing reply he has not seen
// yet, stays in the Inbox - marked resolved, with that reply and a "Got it" (an owner `seen` on the reply), never also under Resolved;
// it counts as needs-you everywhere (NOTES-S7's PROPOSED, ruled option a: one count), and Home draws it with no answer buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { record, loadState, RecordError } from '../engine/lib/records.mjs';
import { closingOf, threadLines } from '../engine/lib/qthread.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { homeEvents, renderThread } from '../engine/dash/home.mjs';
import { needsYou } from '../engine/dash/terms.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const OWN = 'carry any number, use the one in the slot';
const R = (st, e) => record(st, e, { views: false });
// a question the owner wrote in, then closed by the controller's decision from his words, its closing reply in the same act
function closed({ reply = 'Recorded as DEC-1 in your words.' } = {}) {
  const st = mkTmp('meta-q-kept-');
  R(st, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'items' } });
  R(st, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'more than one main gun?', lane: 'items', options: [{ key: 'one', text: 'one' }, { key: 'any', text: 'any number' }] } });
  R(st, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: OWN, via: 'dashboard' } });
  R(st, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'items', question: 'main guns', choice: 'any', why: 'owner words', answers: 'Q-1', owner_words: OWN, ...(reply ? { reply } : {}) } });
  return st;
}
const q1 = st => loadState(st).items['Q-1'];

test('the closing reply holds the closed thread until the owner\'s seen; a stale or a second mark is refused; a later reply holds it again', () => {
  const st = closed(), c = closingOf(q1(st));
  assert.equal(q1(st).state, 'applied');
  assert.deepEqual({ who: c.who, text: c.text }, { who: 'controller', text: 'Recorded as DEC-1 in your words.' }, 'the reply the decision carried closes the thread');
  assert.throws(() => R(st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'checkin', data: { seq: c.seq } }), RecordError, 'a check-in\'s seen stays on open questions');
  assert.throws(() => R(st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'dashboard', data: { seq: c.seq - 1 } }), /not a closing reply waiting for the owner/, 'a seen names the closing reply');
  R(st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'dashboard', data: { seq: c.seq } });
  assert.equal(closingOf(q1(st)), null, 'seen: the thread is let go');
  assert.equal(q1(st).history.at(-1).data.until, undefined, 'the owner\'s mark is a read receipt, no lease');
  assert.match(threadLines(q1(st)).at(-1), new RegExp(`^- owner \\(.+\\) saw the reply #${c.seq}$`));
  assert.throws(() => R(st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'dashboard', data: { seq: c.seq } }), /not a closing reply waiting for the owner/, 'a stale tap is refused');
  const r2 = R(st, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'controller', data: { text: 'The lane starts on it now.' } });
  assert.equal(closingOf(q1(st)).seq, r2.seq, 'a later reply on the closed question holds it again');
  // no reply after his last message: Resolved as before; his own tap on a reply answers on it (he saw it)
  assert.equal(closingOf(q1(closed({ reply: null }))), null);
  const t = mkTmp('meta-q-kept-tap-');
  R(t, { kind: 'question', ev: 'create', by: 'controller', data: { title: 't', lane: 'items', options: [{ key: 'a', text: 'a' }] } });
  R(t, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'why a?', via: 'dashboard' } });
  const p = R(t, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'checkin', data: { text: 'because', propose: { key: 'a', text: 'a' } } });
  assert.throws(() => R(t, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'dashboard', data: { seq: p.seq } }), /role dashboard may not question seen on an open question/, 'on an open question a seen is the answerer\'s claim');
  R(t, { kind: 'question', ev: 'answer', id: 'Q-1', by: 'dashboard', data: { text: 'Rule: (a) a - yes', via: 'dashboard', ruling: p.seq, choice: 'a' } });
  assert.equal(closingOf(q1(t)), null);
});

// the shape /api/inbox gives a held closed thread (the server test below checks the server gives it)
const HELD = { type: 'question', resolved: true, id: 'Q-1', project: 'p', lane: 'items', title: 'more than one main gun?', state: 'applied', created: '2026-12-03T09:00:00Z', updated: '2026-12-03T10:00:00Z',
  options: [{ key: 'one', text: 'one' }, { key: 'any', text: 'any number' }], recommend: { key: 'one', why: 'simple' }, origin: null, answer: { choice: 'any', text: OWN },
  thread: [{ seq: 3, ts: '2026-12-03T09:30:00Z', who: 'owner', ev: 'say', text: OWN }, { seq: 5, ts: '2026-12-03T10:00:00Z', who: 'controller', ev: 'reply', text: 'Ruled in your words, any number.' },
    { seq: 6, ts: '2026-12-03T10:00:00Z', who: 'owner', ev: 'answer', text: OWN, choice: 'any' }],
  closing: { seq: 5, ts: '2026-12-03T10:00:00Z', who: 'controller', run: null, text: 'Ruled in your words, any number.' }, waiting: 0, reply: null, proposal: null };

test('the Inbox and Home draw a held closed thread as resolved, with its closing reply and Got it - no options to pick, no answer box', () => {
  const html = inboxPanel('needs', { items: [HELD] }, { now: Date.parse('2026-12-03T11:00:00Z'), sanitize: y => y, projects: [] });
  assert.match(html, /<article class="q[^"]*" id="q-Q-1">[\s\S]*Q-1 resolved/);
  assert.match(html, /class="small qans"><b>\(any\)<\/b>/, 'the answer line');
  assert.match(html, /<li class="qmsg ctl qclosing" id="qm-Q-1-5">[\s\S]*Ruled in your words, any number\./, 'the closing reply, marked');
  assert.match(html, /<button class="primary" data-act="got-it" data-project="p" data-id="Q-1" data-seen="5"><svg[^>]*>.*?<\/svg>Got it<\/button>/, 'B12: the tick and the words');
  assert.doesNotMatch(html, /role="radio|data-act="answer|<textarea|id="qr-/);
  assert.equal(needsYou([HELD]), 1, 'an unread closing reply needs you: one count everywhere');
  const home = renderThread(homeEvents({ needs: [HELD] }), { project: 'p' });
  assert.match(home, /RESOLVED[\s\S]*more than one main gun\?[\s\S]*Ruled in your words, any number\.[\s\S]*data-act="got-it"[^>]*data-seen="5"/);
  assert.doesNotMatch(home, /data-act="answer"|answer in your words/);
  assert.match(home, /:<\/span> <span class="prose pinline">Ruled in your words, any number\.<\/span>/, 'readable-text S5: the reply through the one renderer, inline');
});

test('dashboard: /api/inbox keeps the closed thread as a resolved question (not under Resolved) until Got it; a stale tap is 409; then Resolved', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.post('/api/answer', { id: 'Q-1', text: 'go, but on a small map first' })).status, 200);
    record(f.pa.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'gen', question: 'relief model', choice: 'go, small map first', why: 'owner words', answers: 'Q-1',
      owner_words: 'go, but on a small map first', reply: 'Ruled as DEC-2 in your words: go, on a small map first.' } });
    let ib = (await f.get('/api/inbox?project=kestrel')).data;
    const held = ib.items.filter(i => i.id === 'Q-1');
    assert.deepEqual(held.map(i => [i.type, i.resolved, i.state]), [['question', true, 'applied']], 'one row, in Questions, not also under Resolved');
    assert.equal(held[0].closing.text, 'Ruled as DEC-2 in your words: go, on a small map first.');
    assert.equal(ib.needs_you, ib.items.filter(i => i.type !== 'resolved').length, 'it counts as needs-you');
    const seq = held[0].closing.seq;
    assert.equal((await f.post('/api/answer', { id: 'Q-1', seen: seq - 1 })).status, 409, 'a tap on a reply no longer waiting is refused');
    assert.equal((await f.post('/api/answer', { id: 'Q-1', seen: seq })).status, 200);
    const h = loadState(f.pa.state).items['Q-1'].history.at(-1);
    assert.deepEqual([h.ev, h.by, h.data.seq], ['seen', 'dashboard', seq]);
    ib = (await f.get('/api/inbox?project=kestrel')).data;
    assert.deepEqual(ib.items.filter(i => i.id === 'Q-1').map(i => i.type), ['resolved'], 'seen: it moves to Resolved');
    assert.equal((await f.post('/api/answer', { id: 'Q-1', seen: seq })).status, 409, 'a second tap is stale');
  } finally { await f.done(); }
});
