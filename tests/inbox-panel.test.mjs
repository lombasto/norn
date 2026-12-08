// controller-window I1 (PLAN 3.6, 6 I1): the inbox panel of the controller window draws the Inbox page's own question card (one
// component, no second copy) in four views - Needs you, Now, Orders, Resolved (pages/inbox.mjs inboxPanel) - and Choose records the
// answer itself: the selected card's key and his words in the answer box exactly as typed (pages/inbox-acts.mjs), no model between.
// reads: engine/dash/pages/inbox.mjs, engine/dash/pages/inbox-acts.mjs, engine/dash/cwindow.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inbox, inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { acts, proseKeys } from '../engine/dash/pages/inbox-acts.mjs';

const DASH = path.join(import.meta.dirname, '..', 'engine', 'dash');
const NOW = Date.parse('2026-12-07T11:00:00Z'), ctx = { now: NOW, sanitize: x => x, projects: [], project: 'p' };
const Q = { type: 'question', id: 'Q-4', project: 'p', lane: 'gen', title: 'which door', created: '2026-12-07T10:00:00Z', options: [{ key: 'a', text: 'one door' }, { key: 'b', text: 'two doors', cost: '1 h' }], recommend: { key: 'a', why: 'small', from: 'source' },
  thread: [{ seq: 3, ts: '2026-12-07T10:30:00Z', who: 'owner', ev: 'say', text: 'why two?' }, { seq: 4, ts: '2026-12-07T10:31:00Z', who: 'controller', ev: 'reply', text: 'cheaper later' }] };
const R = { type: 'resolved', id: 'Q-2', project: 'p', lane: 'gen', title: 'old ask', state: 'answered', options: [{ key: 'a', text: 'x' }], answer: { choice: 'a', text: '(a) x' }, thread: [], updated: '2026-12-07T09:00:00Z' };
const HOLD = { type: 'hold', project: 'p', id: 'H-1', lane: 'gen', title: 'held', created: '2026-12-07T10:00:00Z', why: 'a hold' };
const card = (html, id) => html.match(new RegExp(`<article class="q openq" id="q-${id}">[\\s\\S]*?</article>`))?.[0] ?? '';

test('I1 the Inbox page and the panel draw the card from one component', () => {
  const d = { items: [Q, R] }, page = inbox(d, ctx), panel = inboxPanel('needs', d, ctx);
  assert.ok(card(page, 'Q-4'), 'the page draws the card'); assert.equal(card(panel, 'Q-4'), card(page, 'Q-4'), 'the panel draws the same card, byte for byte');
  for (const x of ['role="radiogroup"', 'data-act="answer"', 'id="ans-Q-4"', 'data-act="answer-text"', 'recommended', 'cheaper later', 'cost']) assert.ok(card(panel, 'Q-4').includes(x), x);
  // no second copy: the card's markup is written once, in pages/inbox.mjs; the window builds no card of its own
  const src = fs.readFileSync(path.join(DASH, 'pages', 'inbox.mjs'), 'utf8'), cw = fs.readFileSync(path.join(DASH, 'cwindow.mjs'), 'utf8');
  assert.equal(src.split('class="q openq"').length - 1, 1, 'one open-question article in the page module'); assert.equal(src.split('class="opt$').length - 1, 1, 'one option card');
  for (const x of ['openq', 'class="opt', 'data-act="answer"', 'radiogroup']) assert.ok(!cw.includes(x), `cwindow.mjs draws no ${x}`);
});

// no-shim S3c (RM-38): an option is { key, text, cost? } (records.mjs takes no other shape); the short spellings are no option fields
test('an option { k, t, c } renders no key; { key, text, cost } renders as today', () => {
  const old = { ...Q, id: 'Q-9', options: [{ k: 'x', t: 'short door', c: '9 h' }], recommend: { k: 'x', why: 'old' } }, html = card(inbox({ items: [old] }, ctx), 'Q-9');
  assert.ok(html, 'the card draws');
  for (const x of ['data-key="x"', '>x</b>', 'short door', '9 h', '(x)', 'recommended']) assert.ok(!html.includes(x), `the short spelling draws no ${x}`);
  const now = card(inbox({ items: [Q] }, ctx), 'Q-4');
  for (const x of ['data-key="a"', 'data-key="b"', '<b class="okey">a</b>', 'one door', 'two doors', '1 h', 'data-text="(a) one door"', 'recommended']) assert.ok(now.includes(x), x);
});

test('I1 the panel\'s four views: Needs you (questions and cards), Now, Orders, Resolved', () => {
  const needs = inboxPanel('needs', { items: [Q, HOLD, R] }, ctx);
  assert.ok(card(needs, 'Q-4')); assert.match(needs, /id="inbox-machine"/, 'the cards that wait on a tap'); assert.doesNotMatch(needs, /id="qr-Q-2"/, 'no resolved one');
  assert.match(inboxPanel('needs', { items: [R] }, ctx), /Nothing needs you/);
  const res = inboxPanel('resolved', { items: [Q, R] }, ctx); assert.match(res, /id="qr-Q-2"/); assert.ok(!card(res, 'Q-4'), 'Resolved shows the closed ones only');
  assert.match(inboxPanel('resolved', { items: [Q] }, ctx), /Nothing resolved yet/);
  // Now and Orders: the Controller page's side columns (GET /api/home side), drawn by the same code (home.mjs)
  const side = { now: [{ run: 'RUN-9', lane: 'gen', state: 'running', ran_min: 12 }, { run: 'RUN-10', lane: 'web', state: 'queued' }], orders: [{ id: 'DIR-3', text: 'keep it short', created: '2026-12-01T10:00:00Z' }], ruled: [{ id: 'DEC-8', text: 'door: a', created: '2026-12-07T08:00:00Z' }] };
  const now = inboxPanel('now', side, ctx); assert.match(now, /RUN-9/); assert.match(now, /RUN-10/); assert.match(now, /queued/);
  assert.match(inboxPanel('now', {}, ctx), /no run is running or queued/);
  const ord = inboxPanel('orders', side, ctx); assert.match(ord, /DIR-3/); assert.match(ord, /keep it short/); assert.match(ord, /DEC-8/); assert.match(ord, /door: a/);
  assert.throws(() => inboxPanel('mail', {}, ctx), /view/);
});

// a small document for the act: the question's answer box, nothing else on the page
function withDoc(value, fn) {
  const box = { value, dispatchEvent() {} }, was = globalThis.document;
  globalThis.document = { getElementById: id => (id === 'ans-Q-4' ? box : null), querySelectorAll: () => [], activeElement: null };
  return Promise.resolve(fn(box)).finally(() => { globalThis.document = was; });
}
const ctl = posts => ({ S: { project: 'p' }, post: async (url, body) => { posts.push([url, body]); return { ok: true }; }, render: async () => {}, err() {}, step() {}, draftDrop() {} });
const choose = { dataset: { act: 'answer', id: 'Q-4', project: 'p', choice: 'b', text: '(b) two doors' } };

test('I1 Choose posts the option key and his typed words unchanged', async () => {
  const typed = '  b, but  keep the old door\nfor a week ';
  await withDoc(typed, async box => { const posts = []; acts.answer(choose, ctl(posts)); await flush();
    assert.deepEqual(posts, [['/api/answer', { project: 'p', id: 'Q-4', choice: 'b', text: typed }]], 'the key and his words as typed, not trimmed or rewritten');
    assert.equal(box.value, '', 'the words left the box for the thread'); });
  // nothing typed (or only spaces): the card's own words stand as the answer
  for (const v of ['', '   ']) await withDoc(v, async () => { const posts = []; acts.answer({ dataset: { ...choose.dataset, id: 'Q-4' } }, ctl(posts)); await flush();
    assert.deepEqual(posts[0]?.[1], { project: 'p', id: 'Q-4', choice: 'b', text: '(b) two doors' }, JSON.stringify(v)); });
  // no card selected: Choose sends nothing
  await withDoc('x', async () => { const posts = []; acts.answer({ dataset: { act: 'answer', id: 'Q-4', project: 'p' } }, ctl(posts)); await flush(); assert.deepEqual(posts, []); });
});
const flush = () => new Promise(r => setTimeout(r, 5));

// controller-window X2d (X2-PLAN 3, RM-a-104): under all projects the window shows the panel only - GET /api/inbox?project=all, every
// project's questions in the same card, each tagged with its project. Now and Orders are one project's (GET /api/home): they say so.
test('X2d under all projects the panel lists every project\'s questions', async () => {
  const { fixture } = await import('./helpers/dash-fixture.mjs');
  const f = await fixture();
  try {
    const d = (await f.get('/api/inbox?project=all')).data, h = inboxPanel('needs', d, { ...ctx, project: 'all' });
    const qs = d.items.filter(i => i.type === 'question'), ps = [...new Set(qs.map(q => q.project))].sort();
    assert.deepEqual(ps, ['kestrel', 'other'], 'both projects have open questions in the fixture');
    for (const q of qs) assert.match(h, new RegExp(`<article class="q openq" id="q-${q.id}">[^]*?<span class="id">${q.project}</span>`), `${q.project} ${q.id}: its card, its project named`);
    assert.match(h, /other project question/);
  } finally { await f.done(); }
  for (const v of ['now', 'orders']) assert.match(inboxPanel(v, {}, { ...ctx, project: 'all' }), /<p class="cw-none small mute">[^<]*one project's[^<]*choose a project/i, `${v}: one project's`);
});

// readable-text S7b: the renderer's keys (GET /api/prose, pages/inbox-acts.mjs proseKeys) come after a page's first paint, so their
// arrival repaints it once - keys that land together are one repaint - and All projects asks for every registered project's keys
const keyCtl = (S, asked) => { const c = { S, renders: 0, render: () => { c.renders++; }, get: u => new Promise(r => asked.push([u, r])) }; return c; };
test('S7b proseKeys repaints once when a project\'s keys arrive, and not again for a project already held', async () => {
  const asked = [], c = keyCtl({ project: 's7b-one' }, asked);
  assert.deepEqual(proseKeys(c), {}, 'nothing held before the answer'); proseKeys(c);
  assert.deepEqual(asked.map(a => a[0]), ['/api/prose?project=s7b-one'], 'asked once, also while in flight');
  asked[0][1]({ lanes: ['gen'], homes: [], repo: null }); await flush();
  assert.equal(c.renders, 1, 'the keys arriving repaint the page');
  assert.deepEqual(proseKeys(c)['s7b-one'], { lanes: ['gen'], homes: [], repo: null });
  await flush(); assert.equal(c.renders, 1, 'a project already held asks nothing and repaints nothing'); assert.equal(asked.length, 1);
});
test('S7b under All proseKeys asks /api/prose once for each project of S.projects; keys landing together are one repaint', async () => {
  const asked = [], c = keyCtl({ project: 'all', projects: [{ name: 's7b-a' }, { name: 's7b-b' }, { name: 's7b-one' }] }, asked);
  proseKeys(c); proseKeys(c);
  assert.deepEqual(asked.map(a => a[0]), ['/api/prose?project=s7b-a', '/api/prose?project=s7b-b'], 'each project not held yet, once (s7b-one is held from the test above)');
  for (const a of asked) a[1]({ lanes: [], homes: [], repo: null });
  await flush(); assert.equal(c.renders, 1, 'two answers landing together: one repaint');
  assert.deepEqual(Object.keys(proseKeys(c)).sort(), ['s7b-a', 's7b-b', 's7b-one']); assert.equal(asked.length, 2);
});
