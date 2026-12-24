// controller-window I1 (PLAN 3.6, 6 I1): the inbox panel of the controller window draws the inbox's question card (one
// component, no second copy) in four views - Needs you, Now, Orders, Resolved (pages/inbox.mjs inboxPanel) - and Answer records the
// answer itself: the selected card's key and his words in the answer box exactly as typed (pages/inbox-acts.mjs), no model between.
// reads: engine/dash/pages/inbox.mjs, engine/dash/pages/inbox-acts.mjs, engine/dash/cwindow.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { pathOpen, renderProse } from '../engine/dash/prose.mjs';
import { acts, proseKeys } from '../engine/dash/pages/inbox-acts.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

process.env.TZ = 'UTC';   // a row names a local time
const DASH = path.join(import.meta.dirname, '..', 'engine', 'dash');
const NOW = Date.parse('2026-12-07T11:00:00Z'), ctx = { now: NOW, sanitize: x => x, projects: [], project: 'p' };
const Q = { type: 'question', id: 'Q-4', project: 'p', lane: 'gen', title: 'which door', created: '2026-12-07T10:00:00Z', options: [{ key: 'a', text: 'one door' }, { key: 'b', text: 'two doors', cost: '1 h' }], recommend: { key: 'a', why: 'small', from: 'source' },
  thread: [{ seq: 3, ts: '2026-12-07T10:30:00Z', who: 'owner', ev: 'say', text: 'why two?' }, { seq: 4, ts: '2026-12-07T10:31:00Z', who: 'controller', ev: 'reply', text: 'cheaper later' }] };
const R = { type: 'resolved', id: 'Q-2', project: 'p', lane: 'gen', title: 'old ask', state: 'answered', options: [{ key: 'a', text: 'x' }], answer: { choice: 'a', text: '(a) x' }, thread: [], updated: '2026-12-07T09:00:00Z' };
const HOLD = { type: 'hold', project: 'p', id: 'H-1', lane: 'gen', title: 'held', created: '2026-12-07T10:00:00Z', why: 'a hold' };
const card = (html, id) => html.match(new RegExp(`<article class="q openq" id="q-${id}">[\\s\\S]*?</article>`))?.[0] ?? '';

test('I1 + X2e the panel draws the card from one component, the same on every page (no page draws a copy)', () => {
  const d = { items: [Q, R] }, panel = inboxPanel('needs', d, ctx);
  assert.ok(card(panel, 'Q-4'), 'the panel draws the card'); assert.equal(card(inboxPanel('needs', d, { ...ctx, tab: 'runs' }), 'Q-4'), card(panel, 'Q-4'), 'the same card whatever page is open');
  for (const x of ['role="radiogroup"', 'data-act="answer"', 'id="ans-Q-4"', 'recommended', 'cheaper later', 'cost']) assert.ok(card(panel, 'Q-4').includes(x), x);
  // no second copy: the card's markup is written once, in pages/inbox.mjs; the window builds no card of its own
  const src = fs.readFileSync(path.join(DASH, 'pages', 'inbox.mjs'), 'utf8'), cw = fs.readFileSync(path.join(DASH, 'cwindow.mjs'), 'utf8');
  assert.equal(src.split('class="q openq"').length - 1, 1, 'one open-question article in the page module'); const home = fs.readFileSync(path.join(DASH, 'home.mjs'), 'utf8');   // cw-looks B5: the option rows are home.mjs's, the thread's question draws them too
  assert.equal(src.split('class="opt$').length - 1, 0, 'no option card of its own'); assert.equal(home.split('class="opt$').length - 1, 1, 'one option card');
  for (const x of ['openq', 'class="opt', 'data-act="answer"', 'radiogroup']) assert.ok(!cw.includes(x), `cwindow.mjs draws no ${x}`);
});

// no-shim S3c (RM-38): an option is { key, text, cost? } (records.mjs takes no other shape); the short spellings are no option fields
test('an option { k, t, c } renders no key; { key, text, cost } renders as today', () => {
  const old = { ...Q, id: 'Q-9', options: [{ k: 'x', t: 'short door', c: '9 h' }], recommend: { k: 'x', why: 'old' } }, html = card(inboxPanel('needs', { items: [old] }, ctx), 'Q-9');
  assert.ok(html, 'the card draws');
  for (const x of ['data-key="x"', '>x</b>', 'short door', '9 h', '(x)', 'recommended']) assert.ok(!html.includes(x), `the short spelling draws no ${x}`);
  const now = card(inboxPanel('needs', { items: [Q] }, ctx), 'Q-4');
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
  assert.match(inboxPanel('now', {}, ctx), /nothing runs, is queued or is on its way to main/);
  // a row that does not run says its lane's line: what it waits for, who moves it
  const late = inboxPanel('now', { now: [{ run: 'RUN-11', lane: 'web', stage: 'S4', state: 'landing', line: 'RUN-11 done (S4): PR #12: checks running, merges when they pass - Norn merges it by itself' }] }, ctx);
  assert.match(late, /aria-label="landing">↑<\/span>[^]*?RUN-11[^]*?<span class="ell">web · S4<\/span>[^]*?>landing<\/span><\/div><div class="hline small mute">[^]*?checks running, merges when they pass - Norn merges it by itself/);
  const ord = inboxPanel('orders', side, ctx); assert.match(ord, /DIR-3/); assert.match(ord, /keep it short/); assert.match(ord, /DEC-8/); assert.match(ord, /door: a/);
  assert.throws(() => inboxPanel('mail', {}, ctx), /view/);
});

// cw-tabgo X2f (RM-a-104): the Inbox page's all-clear card drew the picture empty-no-questions; the panel's all-clear draws it now -
// in the Norn look, before the chip. The default look (and the node render, no art) keeps the line byte for byte
test('X2f the panel\'s all-clear draws the picture empty-no-questions in the Norn look; the default look\'s line is unchanged', () => {
  const art = (name, cls) => `<img class="art ${cls}" data-asset="${name}">`, clear = { items: [R] };
  const norn = inboxPanel('needs', clear, { ...ctx, look: 'norn', art });
  assert.equal(norn, '<p class="cw-none"><img class="art empty" data-asset="empty-no-questions"><span class="chip ok">all clear</span> Nothing needs you.</p>', 'the picture, then the chip and the words');
  for (const c of [ctx, { ...ctx, art }, { ...ctx, look: 'classic', art }]) assert.equal(inboxPanel('needs', clear, c), '<p class="cw-none"><span class="chip ok">all clear</span> Nothing needs you.</p>', `look ${c.look ?? 'default'}: today's line`);
  for (const items of [[Q], [HOLD]]) assert.doesNotMatch(inboxPanel('needs', { items }, { ...ctx, look: 'norn', art }), /empty-no-questions/, 'a question or a card waiting: no all-clear picture');
  for (const v of ['resolved', 'now']) assert.doesNotMatch(inboxPanel(v, {}, { ...ctx, look: 'norn', art }), /data-asset/, `${v}: its none line draws no picture`);
});

// a small document for the act: the question's answer box, nothing else on the page
function withDoc(value, fn) {
  const box = { value, dispatchEvent() {} }, was = globalThis.document;
  globalThis.document = { getElementById: id => (id === 'ans-Q-4' ? box : null), querySelectorAll: () => [], activeElement: null };
  return Promise.resolve(fn(box)).finally(() => { globalThis.document = was; });
}
const ctl = posts => ({ S: { project: 'p' }, post: async (url, body) => { posts.push([url, body]); return { ok: true }; }, render: async () => {}, err() {}, step() {}, cwDrop() {} });
const picked = { dataset: { act: 'answer', id: 'Q-4', project: 'p', choice: 'b', text: '(b) two doors' } };

test('I1 Answer on a picked card posts the option key and his typed words unchanged', async () => {
  const typed = '  b, but  keep the old door\nfor a week ';
  await withDoc(typed, async box => { const posts = []; acts.answer(picked, ctl(posts)); await flush();
    assert.deepEqual(posts, [['/api/answer', { project: 'p', id: 'Q-4', choice: 'b', text: typed }]], 'the key and his words as typed, not trimmed or rewritten');
    assert.equal(box.value, '', 'the words left the box for the thread'); });
  // nothing typed (or only spaces): the card's own words stand as the answer
  for (const v of ['', '   ']) await withDoc(v, async () => { const posts = []; acts.answer({ dataset: { ...picked.dataset, id: 'Q-4' } }, ctl(posts)); await flush();
    assert.deepEqual(posts[0]?.[1], { project: 'p', id: 'Q-4', choice: 'b', text: '(b) two doors' }, JSON.stringify(v)); });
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

// ---------- cw-looks B3 (RM-b-99, LOOK F5 F10 F22 F23, owner choice 7): the cards of the inbox panel ----------
const CSS = f => fs.readFileSync(path.join(DASH, 'css', f), 'utf8');
const TICK = 'M3 8.6l3.1 3.1L13 4.6', STAR = 'M8 1.8l1.9 3.9', PENCIL = 'M2.8 13.2l.7-3', GO = 'M3 8h10M9 4l4 4-4 4', RIGHT = 'M6 4l4 4-4 4', DOWN = 'M4 6l4 4 4-4';
const answerRow = html => html.match(/<div class="qanswer">[\s\S]*?<\/div>(?=<\/article>)/)?.[0] ?? '';
test('B3 the answer row: the theme\'s field with the pencil, then ONE primary "Answer" with the tick - off, with its title, until a pick or words', () => {
  for (const q of [Q, { ...Q, id: 'Q-5', options: [] }]) {
    const row = answerRow(card(inboxPanel('needs', { items: [q] }, ctx), q.id));
    assert.ok(row, `${q.id}: the answer row`);
    const btns = row.match(/<button[\s\S]*?<\/button>/g) ?? [];
    assert.equal(btns.length, 1, `${q.id}: one button in the row`);
    assert.match(btns[0], /^<button class="primary" data-act="answer" data-project="p" data-id="Q-\d" disabled title="Pick an option or write your answer"><svg/, `${q.id}: the primary, off, saying why`);
    assert.ok(btns[0].includes(TICK) && />Answer<\/button>$/.test(btns[0]), `${q.id}: the tick icon and the word Answer`);
    assert.match(row, new RegExp(`<label class="qfield"><svg[^>]*>.*?${PENCIL.replace(/[.]/g, '\\.')}[\\s\\S]*?<textarea id="ans-${q.id}"`), `${q.id}: the pencil inside the field, before the box`);
  }
  // no "Choose" and no second Send left: the card, the page's help line, the acts and the Enter key
  const page = inboxPanel('needs', { items: [Q] }, ctx);
  assert.doesNotMatch(page, /Choose|>Send<|answer-text/, 'the page');
  for (const f of ['pages/inbox.mjs', 'pages/inbox-acts.mjs', 'index.html', 'css/inbox.css']) assert.doesNotMatch(fs.readFileSync(path.join(DASH, f), 'utf8'), /\bChoose\b|answer-text|CHOOSE/, f);
  assert.equal(acts['answer-text'], undefined, 'one act answers: answer');
});

test('B3 Answer sends the picked option, or the words alone, or nothing', async () => {
  await withDoc('  keep the old door ', async () => { const posts = []; acts.answer({ dataset: { act: 'answer', id: 'Q-4', project: 'p' } }, ctl(posts)); await flush();
    assert.deepEqual(posts, [['/api/answer', { project: 'p', id: 'Q-4', text: 'keep the old door' }]], 'no pick: the words go to the controller'); });
  await withDoc('  ', async () => { const posts = []; acts.answer({ dataset: { act: 'answer', id: 'Q-4', project: 'p' } }, ctl(posts)); await flush(); assert.deepEqual(posts, [], 'neither: nothing'); });
});

// a small document for the pick: one question's answer row and its option cards
function pickDoc(value, id = 'Q-4') {   // the page keeps a pick by question id: each case its own
  const btn = { dataset: { act: 'answer', id, project: 'p' }, disabled: true, innerHTML: '', title: 'Pick an option or write your answer', attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; if (k === 'title') this.title = v; }, removeAttribute(k) { delete this.attrs[k]; if (k === 'title') this.title = ''; } };
  const mk = k => ({ dataset: { id, key: k, text: `(${k}) door ${k}` }, attrs: {}, tabIndex: -1, setAttribute(a, v) { this.attrs[a] = v; }, matches: () => true, closest: s => (s.includes('radio') ? cards.find(c => c.dataset.key === k) : null) });
  const cards = ['a', 'b', 'c'].map(mk), q = { querySelectorAll: () => cards, querySelector: () => btn };
  btn.closest = () => q; for (const c of cards) c.parentElement = { querySelectorAll: () => cards };
  const group = { dataset: { id }, querySelectorAll: () => cards, closest: () => q }, box = { id: `ans-${id}`, value };
  globalThis.document = { getElementById: x => (x === box.id ? box : null), querySelectorAll: s => (s.includes('radiogroup') ? [group] : s.includes('data-act="answer"]') && !s.includes('answer-from') ? [btn] : []), activeElement: null };
  return { btn, cards, box };
}
test('B3 a picked card makes the button "Answer (c)"; words alone turn it on as "Answer"; neither leaves it off', async () => {
  const { pickClick, pickInput } = await import('../engine/dash/pages/inbox-acts.mjs'), was = globalThis.document;
  try {
    const { btn, cards } = pickDoc('');
    pickClick({ target: { closest: s => (s.includes('radio') ? cards[2] : null) } });
    assert.equal(btn.disabled, false); assert.ok(btn.innerHTML.includes(TICK) && btn.innerHTML.endsWith('Answer (c)'), btn.innerHTML);
    assert.equal(btn.dataset.choice, 'c'); assert.equal(btn.dataset.text, '(c) door c'); assert.equal(btn.title, '', 'on: no "why off" title');
    const w = pickDoc('', 'Q-6'); w.box.value = 'neither door'; pickInput({ target: w.box });
    assert.equal(w.btn.disabled, false, 'words in the field: on'); assert.ok(w.btn.innerHTML.endsWith('Answer')); assert.equal(w.btn.dataset.choice, undefined);
    w.box.value = '   '; pickInput({ target: w.box });
    assert.equal(w.btn.disabled, true, 'blank again: off'); assert.equal(w.btn.title, 'Pick an option or write your answer');
  } finally { globalThis.document = was; }
});

test('B3 an option is one row - radio, key, title, the star "recommended" (no needs token), then cost and why', () => {
  const c = card(inboxPanel('needs', { items: [Q] }, ctx), 'Q-4'), rec = c.match(/<div class="opt rec"[\s\S]*?(?=<div class="opt[ "]|<\/div><div class="small|$)/)?.[0] ?? '';
  assert.ok(rec, 'the recommended card');
  assert.match(rec, /<span class="orec"><svg[^>]*>[^]*?<\/svg>recommended · plan default<\/span>/, 'the star and the word');
  assert.ok(rec.includes(STAR), 'the star icon');
  assert.doesNotMatch(c, /chip needs/, 'no needs token on an option');
  assert.match(rec, /<b class="okey">a<\/b><div class="obody"><div class="otitle">/, 'the key, then the title');
  // one column under 560 px of card (the panel, the phone), two above: the card is the container, not the window
  const css = CSS('inbox.css'), cw = CSS('cwindow.css');
  assert.match(css, /\.q\{container-type:inline-size\}/); assert.match(css, /\.opts\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /@container \(min-width:560px\)\{\.opts\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  assert.doesNotMatch(cw, /\.opts\{grid-template-columns/, 'the window forces no column count');
  assert.match(css, /\.opt\[role=radio\] \.ohead::before\{[^}]*border-radius:50%/, 'the mark is round');
});

test('B3 an answered card prints its key once (F22)', () => {
  const html = inboxPanel('resolved', { items: [R] }, ctx);
  assert.match(html, /<p class="small qans"><b>\(a\)<\/b> <span class="prose pinline">x<\/span><\/p>/); assert.equal(html.split('(a)').length - 1, 1, 'the key once');
  const other = inboxPanel('resolved', { items: [{ ...R, answer: { choice: 'b', text: 'my own words' } }] }, ctx);
  assert.match(other, /<b>\(b\)<\/b> <span class="prose pinline">my own words/, 'words that do not start with the key keep it in front');
});

test('B3 the hold card: its chip and its buttons on their own row, the title full width (F5)', () => {
  // the row's text div has an inline flex:1 (basis 0): a full-width, zero-high item after the chip and the buttons breaks the line
  assert.match(CSS('inbox.css'), /#inbox-machine>\.item\{flex-wrap:wrap;row-gap:3px\}#inbox-machine>\.item::after\{content:"";order:1;flex-basis:100%\}#inbox-machine>\.item>div:first-of-type\{order:2\}/);
});

test('B3 an Orders row: the order\'s words first, the "Owner <date> ... verbatim:" preamble last (F23)', () => {
  const o = inboxPanel('orders', { orders: [{ id: 'DIR-7', text: "Owner 12-02 ~7:35 PM CST, Norn chat, verbatim: 'land green lanes without asking'", created: '2026-12-02T10:00:00Z' }, { id: 'DIR-8', text: 'keep it short' }] }, ctx);
  assert.match(o, /DIR-7[^]*?land green lanes without asking - Owner 12-02 ~7:35 PM CST, Norn chat, verbatim</);
  assert.match(o, /DIR-8[^]*?keep it short</, 'an order with no preamble as written');
  // "Your standing orders" stood over one-time orders carried out two and three weeks before (23 December): nobody had closed them, and that is all the list knows
  assert.match(o, /<h4>Your newest orders that nobody closed<\/h4>/); assert.match(inboxPanel('orders', {}, ctx), />no open order</);
});

// an order given at 20:58 in Chicago on the 16th stood in the list with "12-17", the day of the UTC text, above rulings in his own time
test('an Orders row says when he gave the order in the reader\'s own time, as the rulings beside it do', () => {
  process.env.TZ = 'America/Chicago';
  try { assert.match(inboxPanel('orders', { orders: [{ id: 'DIR-7', text: 'keep it short', created: '2026-12-17T02:58:34Z' }] }, ctx), /DIR-7<\/a>[^]*?>(2026-)?12-16 20:58</); }
  finally { process.env.TZ = 'UTC'; }
});

test('B3 CHOICE 7: in the window a card has a plain 2 px edge; one that waits for an answer a 6 px --bad band; a note none', () => {
  const cw = CSS('cwindow.css');
  assert.match(cw, /#cwin \.cw-inlist \.q,#cwin \.cw-inlist \.card,#cwin \.cw-inlist \.tablecard\{[^}]*border:2px solid var\(--line\);[^}]*border-image:none/);
  assert.match(cw, /#cwin \.cw-inlist \.q\.openq:not\(\.qheld\):not\(:has\(\.qpending\)\),#cwin \.cw-inlist #inbox-machine>\.item:not\(\.inote\)[^{]*\{border-left:6px solid var\(--bad\)/);
  const ctxCard = inboxPanel('needs', { items: [{ type: 'context', project: 'p', kind: 'unused', title: 'loads 6k', others: ['x'] }] }, ctx);
  assert.match(ctxCard, /<div class="item inote" id="inbox-context-p">/, 'a note that asks nothing is marked');
});

test('B3 the card\'s other buttons: "Open Context" with go, "the other 1" with right / down', () => {
  const c = inboxPanel('needs', { items: [{ type: 'context', project: 'p', kind: 'unused', title: 'loads 6k', others: ['x'] }] }, ctx);
  assert.match(c, new RegExp(`<button class="lnk" data-go="context"><svg[^>]*>.*?${GO}.*?</svg>Open Context</button>`));
  assert.match(c, new RegExp(`<summary class="omore"><svg[^>]*>.*?${RIGHT}.*?</svg><svg[^>]*>.*?${DOWN}.*?</svg>the other 1</summary>`));
  const hold = inboxPanel('needs', { items: [{ ...HOLD, setting: 'policy.caps' }] }, ctx);
  assert.match(hold, new RegExp(`<button class="primary" data-tab="settings" title="policy.caps"><svg[^>]*>.*?${GO}.*?</svg>Open Settings</button>`));
  assert.match(CSS('inbox.css'), /:root \.qanswer \[data-act=answer\]:disabled\{background:transparent;border:1px dashed var\(--mute\);color:var\(--mute\)/, 'off: the muted ink, a dashed edge');
});

// cw-looks B5 (controller notes N1, N2): a row with more than one button reads chip, words, then its buttons under the words (the
// hold card keeps B3's top row); an open question's chip takes the needs colour of its band, never the mint of "done"
test('B5 N1 the "changed outside Norn" row: chip, then the words, then its three buttons under them', () => {
  const ed = { type: 'handedit', id: 'HE-1', project: 'p', title: 'AGENTS.md changed', file: 'AGENTS.md', diff: true, created: '2026-12-07T10:00:00Z' };
  const row = inboxPanel('needs', { items: [ed] }, ctx).match(/<div class="item" id="HE-1">[\s\S]*?<\/div><\/div>(?=<\/section>)/)?.[0] ?? '';
  const at = s => row.indexOf(s);
  assert.ok(at('changed outside Norn') > -1 && at('changed outside Norn') < at('<b>AGENTS.md changed</b>') && at('<b>AGENTS.md changed</b>') < at('<div class="iacts">'), row);
  for (const w of ['View diff', 'Let Norn take it back', 'Keep my version']) assert.ok(at(`>${w}</button>`) > at('<div class="iacts">'), `${w} under the words`);
  assert.match(CSS('inbox.css'), /#inbox-machine>\.item>\.iacts\{order:3;flex-basis:100%;[^}]*\}/, 'the buttons\' own row after the words');
  const hold = inboxPanel('needs', { items: [{ ...HOLD, setting: 'policy.caps' }] }, ctx);
  assert.doesNotMatch(hold.match(/<div class="item" id="hold-p">[\s\S]*?<\/section>/)[0], /class="iacts"/, 'the hold card as B3 made it');
});

test('B5 N2 an open question\'s chip is in the needs colour of its band, not mint', () => {
  assert.match(card(inboxPanel('needs', { items: [Q] }, ctx), 'Q-4'), /<span class="chip open qopen">Q-4 open<\/span>/);
  assert.match(CSS('inbox.css'), /\.chip\.qopen\{background:var\(--bad-bg\);color:var\(--bad\)\}/);
});

// readable-text R2: a path chip's copy icon was a second box after the path - at 390 px it wrapped alone to the next line, the path broke
// at its "-", and it was 20 x 14 px. The card's options, and the same texts as a thread's message (.ev .txt: its code is pre-wrap), at
// every width from 240 px to 390 px: the icon on its path's last line (where the last part, the icon and a stop fit the column at all),
// each "/" part on one line, 24 x 24 px under a touch pointer, no sideways scroll
test('R2 the browser at 390 px (touch): a path chip\'s icon stands on its path\'s last line, a path breaks only at a "/", the icon is 24 x 24', { skip: skipWhy, timeout: 300000 }, async () => {
  const P = { ...Q, id: 'Q-7', options: [{ key: 'a', text: 'It now checks ids with RUN_ID from engine/lib/nid.mjs:14.' }, { key: 'b', text: 'the cases tests/pause.test.mjs, tests/resume.test.mjs and tests/dash-pause.test.mjs (17 rows, 0 red), and setup.mjs\'s doctor line' }] };
  // two chips as the page swaps them in once the server resolved them (inbox-acts.mjs proseSwap): the opener button in place of the code
  const html = card(inboxPanel('needs', { items: [P] }, { ...ctx, project: 'kestrel' }), 'Q-7').replace(/<code class="pp" title="(engine\/lib\/nid\.mjs:14|setup\.mjs)">[^]*?<\/code>/g, (m, p) => pathOpen(p, { code: p.split(':')[0] }, 'kestrel'))
    + `<div class="ev"><div class="txt">${renderProse(P.options.map(o => o.text).join('\n\n'), { project: 'kestrel' })}</div></div>`, f = await fixture(); let pg;
  assert.equal(html.split('class="pp lnk"').length - 1, 2, 'two resolved chips');
  try {
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await pg.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`); await pg.until('!!document.body.dataset.ready', 90000);
    assert.equal(await pg.ev(`matchMedia('(pointer:coarse)').matches`), true, 'the page is under a touch pointer');
    const bad = JSON.parse(await pg.ev(`(() => { const box = document.createElement('div'); box.innerHTML = ${JSON.stringify(html)}; document.querySelector('main, #main, body').prepend(box); const out = [], n = box.querySelectorAll('.pcopy').length;
      for (let w = 240; w <= 390; w++) { box.style.width = w + 'px';
        for (const b of box.querySelectorAll('.pcopy')) { const pp = b.closest('.ppath').querySelector('.pp'), last = ([...pp.querySelectorAll('.ps')].at(-1) ?? pp).getClientRects(), l = last[last.length - 1], r = b.getBoundingClientRect(), mid = (r.top + r.bottom) / 2;
          if (l.width + r.width + 20 <= b.closest('.prose').clientWidth && !(mid > l.top && mid < l.bottom && r.left >= l.right - 1)) out.push(w + ' px: the icon of ' + pp.textContent + ' is off its last line');
          if (r.width < 24 || r.height < 24) out.push(w + ' px: the icon of ' + pp.textContent + ' is ' + Math.round(r.width) + ' x ' + Math.round(r.height));
          // a column under 160 px is narrower than a part, the icon and the chip's edges: there a part must break
          if (b.closest('.prose').clientWidth >= 160) for (const s of pp.querySelectorAll('.ps')) if (s.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(s).lineHeight)) out.push(w + ' px: ' + pp.textContent + ' breaks inside ' + s.textContent); } }
      return JSON.stringify({ n, out: out.slice(0, 12), wide: document.documentElement.scrollWidth }); })()`));
    assert.equal(bad.n, 10, 'the five path chips of the card and of the message'); assert.deepEqual(bad.out, []); assert.equal(bad.wide, 390, 'no sideways scroll at 390 px');
  } finally { await pg?.close(); await f.done(); }
});

// readable-text R3: with the controller window minimized the Inbox's column is 1321 px wide at 1440, and a question's body drew lines of
// 151 characters (a lane's findings 189): too long to track back to the next line. A block of prose stops at 100ch; its column stays wide
test('R3 the browser at 1440 (window minimized): the Inbox body\'s div.prose is at most 100ch wide', { skip: skipWhy, timeout: 120000 }, async () => {
  const B = { ...Q, id: 'Q-8', body: Array(6).fill('RUN-b-705 measured the hooks of 6 Dec over every lane of the week, the cost of each one in seconds, and what it found is in its notes.').join(' ') };
  const html = card(inboxPanel('needs', { items: [B] }, { ...ctx, project: 'kestrel' }), 'Q-8'), f = await fixture(); let pg;
  try {
    pg = await openPage([1440, 900]);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`); await pg.until(`!!document.body.dataset.ready && !!document.querySelector('#cwin [data-cw=minimized]')`, 90000);
    await pg.ev(`document.querySelector('#cwin [data-cw=minimized]').click(), true`); assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'minimized'`, 10000), 'the window is minimized');
    const m = JSON.parse(await pg.ev(`(() => { const box = document.createElement('div'); box.innerHTML = ${JSON.stringify(html)}; const at = document.querySelector('#view article.q'); at ? at.before(box) : document.querySelector('#view, main, body').prepend(box);
      const p = document.querySelector('#q-Q-8 .qbody div.prose'), ch = document.createElement('span'); ch.style.cssText = 'display:inline-block;width:100ch'; p.append(ch); const w100 = ch.getBoundingClientRect().width; ch.remove();
      return JSON.stringify({ prose: p.getBoundingClientRect().width, col: p.parentElement.getBoundingClientRect().width, w100, doc: document.documentElement.scrollWidth - document.documentElement.clientWidth }); })()`));   // a tall page brings a scrollbar: the window's 1440 is not the document's width
    assert.ok(m.col > m.w100 + 100, `the column is wider than 100ch (${JSON.stringify(m)})`); assert.ok(m.prose <= m.w100 + 0.5, `the body is at most 100ch wide (${JSON.stringify(m)})`); assert.equal(m.doc, 0, 'no sideways scroll');
  } finally { await pg?.close(); await f.done(); }
});

// readable-text R3b: the 90ch block ended its lines in more places - "Source: …/" ended a line and "overhead-audit/OVERHEAD.md" opened
// the next, "tests/" stood apart from "resume.test.mjs", a "(" stood alone before its chip, and a reply's box ran to the card's edge with
// its text at half of it. At 1440 (window minimized), over every width the card may take: a chip narrower than its block on one line, a
// "(" on its chip's line, a reply's box the measure wide; at 390 (touch) a path wider than the line breaks, but no line of it is a stub
const R3B = { ...Q, id: 'Q-9', body: [Array(6).fill('RUN-b-705 measured the hooks of 6 Dec over every lane of the week, the cost of each one in seconds, and what it found is in its notes.').join(' '),
  'RUN-b-705 (overhead-audit) measured the hooks of 6 Dec. Source: state/norn/notes/overhead-audit/OVERHEAD.md',
  'D-05: the cases tests/pause.test.mjs, tests/resume.test.mjs and tests/dash-pause.test.mjs (17 rows, 0 red) pass; the notes (state/norn/notes/readable-text-overhead-audit-r3b/NOTES.md) say so.',
  'It touches policy.mjs:61, engine/lib/hooks.mjs:140-152 and its test. L:ci-fix waits on the same file (Q-b-45), and home b reads the hook\'s output in b/slop.'].join('\n\n'),
  thread: [{ seq: 3, ts: '2026-12-07T10:30:00Z', who: 'owner', ev: 'say', text: 'does (b) still inject a mail that arrives while a long Bash call runs?' }, { seq: 4, ts: '2026-12-07T10:31:00Z', who: 'checkin', ev: 'reply', text: 'RUN-b-705 finished the cut; only the K10 slop block holds it, and a check-in cannot write a waiver without your answer. The cycle after records -> views was already on main (fed.mjs was its 4th member); the branch adds no edge to it.' }, { seq: 5, ts: '2026-12-07T10:32:00Z', who: 'checkin', ev: 'reply', text: 'ok' }] };
// in the page: bad(root) -> what breaks the rule in the card's prose; reply(root) -> each reply box wider than its measure
const R3B_LIB = `const top = r => Math.round((r.top + r.bottom) / 2), OPEN = /(^|\\s)[(\\["]$/, ch1 = (n, i) => { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect(); },
    first = e => ch1(document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), 0);   // a chip's first character: a box wider than the line stands on two
  const bad = (root, w, out) => { for (const c of root.querySelectorAll('.prose .ppath, .prose .rid')) { const blk = c.closest('.prose').getBoundingClientRect().width, prev = c.previousSibling;
      if (c.matches('.ppath')) { const ps = [...c.querySelectorAll('.ps')], wide = ps.reduce((s, x) => s + x.getBoundingClientRect().width, 0) + c.querySelector('.pcopy').offsetWidth + 12;
        if (wide < blk && new Set(ps.flatMap(x => [...x.getClientRects()].map(top))).size > 1) out.push(w + ' px: ' + c.textContent + ' (' + Math.round(wide) + ' of ' + Math.round(blk) + ' px) splits'); }
      if (prev?.nodeType === 3 && OPEN.test(prev.data)) {
        if (Math.abs(top(ch1(prev, prev.data.length - 1)) - top(first(c))) > 6) out.push(w + ' px: "' + prev.data.slice(-1) + '" ends a line before ' + c.textContent); } } };
  const stubs = (root, w, out) => { for (const pp of root.querySelectorAll('.prose .ppath .pp')) { const lines = new Map(), tw = document.createTreeWalker(pp, NodeFilter.SHOW_TEXT);
      for (let n; (n = tw.nextNode());) for (let i = 0; i < n.data.length; i++) { const t = top(ch1(n, i)); lines.set(t, (lines.get(t) || '') + n.data[i]); }
      if (lines.size > 1) for (const l of lines.values()) if (l.trim().length <= 3) out.push(w + ' px: ' + pp.textContent + ' has the stub line "' + l + '"'); } };
  const reply = (root, out) => { for (const m of root.querySelectorAll('.qmsg')) { const s = getComputedStyle(m), p = m.querySelector('div.prose') ?? m, ch = document.createElement('span'); ch.style.cssText = 'display:inline-block;width:90ch'; p.append(ch);
      const most = ch.getBoundingClientRect().width + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight) + parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth); ch.remove();
      if (m.getBoundingClientRect().width > most + 0.5) out.push(m.id + ': ' + Math.round(m.getBoundingClientRect().width) + ' px wide, its measure ' + Math.round(most)); } };`;
test('R3b the browser at 1440 (window minimized) and 390: a path chip that fits moves whole, a "(" stays with its chip, a reply box ends with its text', { skip: skipWhy, timeout: 300000 }, async () => {
  const html = card(inboxPanel('needs', { items: [R3B] }, { ...ctx, project: 'kestrel' }), 'Q-9').replace('prose pclamp', 'prose'), f = await fixture(); let pg;   // the body open, as after "more"
  assert.equal((html.match(/class="ppath"/g) || []).length, 8, 'seven path chips in the body, one in a reply'); assert.equal((html.match(/class="qmsg /g) || []).length, 3, 'three messages under the card');
  try {
    pg = await openPage([1440, 900]);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`); await pg.until(`!!document.body.dataset.ready && !!document.querySelector('#cwin [data-cw=minimized]')`, 90000);
    await pg.ev(`document.querySelector('#cwin [data-cw=minimized]').click(), true`); assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'minimized'`, 10000), 'the window is minimized');
    const m = JSON.parse(await pg.ev(`(() => { ${R3B_LIB} const box = document.createElement('div'); box.innerHTML = ${JSON.stringify(html)}; const at = document.querySelector('#view article.q'); at ? at.before(box) : document.querySelector('#view, main, body').prepend(box);
      const out = [], col = box.getBoundingClientRect().width; bad(box, Math.round(col), out); reply(box, out); const doc = document.documentElement.scrollWidth - document.documentElement.clientWidth;   // a tall card brings a scrollbar
      for (let w = 480; w < col; w += 3) { box.style.width = w + 'px'; bad(box, w, out); }
      return JSON.stringify({ col, out: [...new Set(out)].slice(0, 12), doc }); })()`));
    assert.ok(m.col > 1000, `the card is wide (${m.col} px)`); assert.deepEqual(m.out, []); assert.equal(m.doc, 0, 'no sideways scroll at 1440');
    await pg.close(); pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await pg.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`); await pg.until('!!document.body.dataset.ready', 90000);
    const p = JSON.parse(await pg.ev(`(() => { ${R3B_LIB} const box = document.createElement('div'); box.innerHTML = ${JSON.stringify(html)}; document.querySelector('main, #main, body').prepend(box); const out = [];
      for (let w = 330; w <= 390; w++) { box.style.width = w + 'px'; stubs(box, w, out); bad(box, w, out); } box.style.width = '';
      const long = box.querySelector('.ppath[data-path$="r3b/NOTES.md"] .pp'); return JSON.stringify({ out: [...new Set(out)].slice(0, 12), broke: new Set([...long.querySelectorAll('.ps')].flatMap(x => [...x.getClientRects()].map(top))).size, wide: document.documentElement.scrollWidth }); })()`));
    assert.deepEqual(p.out, []); assert.ok(p.broke > 1, 'the long path is wider than a phone line and breaks after a "/"'); assert.equal(p.wide, 390, 'no sideways scroll at 390 px');
  } finally { await pg?.close(); await f.done(); }
});

// readable-text R2b: with a mouse on a wide page R2 hid the icon (opacity:0) but it kept its 24 px box, so a hole stood between a path
// and its comma (R2c: hidden by clip-path now, a hidden icon is no fade). The browser is told it has a mouse: CI's headless Linux has none. At 1440: a hidden icon takes no room (the text after a path sits as close as after a lane chip); a real mouse move over
// the chip, or focus on the button, shows it over what follows without moving a word, touching the chip. A message and a resolved chip
test('R2b the browser at 1440 (mouse): a hidden copy icon takes no room; hover and focus show it over the text, nothing moves', { skip: skipWhy, timeout: 120000 }, async () => {
  const T = 'It touches policy.mjs:61, engine/lib/hooks.mjs:140-152 and its test; lane gen-x, then setup.mjs\'s doctor line.', o = { project: 'kestrel', lanes: ['gen-x'] };
  const html = `<div class="ev" id="r2b-msg"><div class="txt">${renderProse(T, o)}</div></div><div class="q" id="r2b-res">${renderProse(T, o).replace(/<code class="pp" title="(setup\.mjs|policy\.mjs:61)">[^]*?<\/code>/g, (m, p) => pathOpen(p, { code: p.split(':')[0] }, 'kestrel'))}</div>`, f = await fixture(); let pg;
  try {
    pg = await openPage([1440, 900], { mouse: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`); await pg.until('!!document.body.dataset.ready', 90000);
    assert.equal(await pg.ev(`matchMedia('(hover:hover) and (pointer:fine)').matches`), true, 'the page is under a mouse');
    await pg.ev(`(() => { const box = document.createElement('div'); box.id = 'r2b'; box.style.width = '900px'; box.innerHTML = ${JSON.stringify(html)}; document.querySelector('main, #main, body').prepend(box); box.scrollIntoView(); return 1; })()`);
    // the gap from a chip's right edge to the first character after it; R(sel) its box; probe() every chip in both texts
    const lib = `const R = e => e.getBoundingClientRect(), after = n => { const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 1); return r.getBoundingClientRect(); },
      edge = e => [...e.getClientRects()].at(-1).right, gap = e => Math.round((after(e.nextSibling).left - edge(e.matches('.ppath') ? e.querySelector('.pp') : e)) * 10) / 10;`;
    const at = JSON.parse(await pg.ev(`(() => { ${lib} const out = [];
      for (const t of ['#r2b-msg', '#r2b-res']) { const lane = gap(document.querySelector(t + ' a.r-l'));
        for (const p of document.querySelectorAll(t + ' .ppath')) { const g = gap(p), b = R(p.querySelector('.pcopy')); if (g > lane + 2) out.push(t + ' ' + p.querySelector('.pp').textContent + ': ' + g + ' px to the next character, ' + lane + ' after the lane chip');
          // a hidden icon lies over the next word or chip: the mouse there finds the text, not the icon
          if (document.elementFromPoint(b.right - 2, b.top + b.height / 2)?.closest('.pcopy')) out.push(t + ' ' + p.querySelector('.pp').textContent + ': the hidden icon takes the mouse'); } }
      return JSON.stringify({ out, n: document.querySelectorAll('#r2b .ppath').length }); })()`));
    assert.equal(at.n, 6, 'three path chips in each text'); assert.deepEqual(at.out, [], 'a hidden icon takes no room');
    for (const t of ['#r2b-msg', '#r2b-res']) {
      const sel = `document.querySelector('${t} .ppath')`, before = await pg.ev(`(() => { ${lib} return after(${sel}.nextSibling).left; })()`);
      const c = JSON.parse(await pg.ev(`(() => { const r = ${sel}.querySelector('.pp').getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); })()`));
      await pg.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
      const h = JSON.parse(await pg.ev(`(() => { ${lib} const p = ${sel}, b = R(p.querySelector('.pcopy')), r = R(p.querySelector('.pp')); return JSON.stringify({ clip: getComputedStyle(p.querySelector('.pcopy')).clipPath, touch: b.left <= r.right + 0.5 && b.right >= r.right && b.top < r.bottom && b.bottom > r.top, x: after(p.nextSibling).left, bx: b.left + b.width / 2, by: b.top + b.height / 2 }); })()`));
      assert.equal(h.clip, 'none', `${t}: hover shows the icon`); assert.ok(h.touch, `${t}: the icon touches the chip`); assert.equal(h.x, before, `${t}: the text after the chip does not move`);
      await pg.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: h.bx, y: h.by });
      assert.equal(await pg.ev(`getComputedStyle(${sel}.querySelector('.pcopy')).clipPath`), 'none', `${t}: the mouse reaches the icon without losing the hover`);
      await pg.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 895 });
      assert.equal(await pg.ev(`getComputedStyle(${sel}.querySelector('.pcopy')).clipPath`), 'inset(50%)', `${t}: away from the chip the icon hides (clipped to nothing)`);
      assert.equal(await pg.ev(`(() => { ${sel}.querySelector('.pcopy').focus(); const o = getComputedStyle(${sel}.querySelector('.pcopy')).clipPath; document.activeElement.blur(); return o; })()`), 'none', `${t}: focus shows the icon`);
    }
  } finally { await pg?.close(); await f.done(); }
});
