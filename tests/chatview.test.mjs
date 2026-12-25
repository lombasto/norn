// controller-window L3 (PLAN 3.2 "Page", 6 L3): the conversation component draws the stream by adding - a thread line is one row, a text piece
// goes into one text node at most once a frame, a tool is a row that runs and then closes with its duration, and each turn records the ms from
// Enter to its first painted character. Node render tests on a small fake DOM: the component uses only createElement / createTextNode /
// insertBefore / replaceWith and a <template> for a row's HTML, so the fake below is all of the DOM it needs (its parser reads the
// top-level elements of an HTML string: their tag, class, id, data-* and hidden; a row's inside stays a string).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatView } from '../engine/dash/chatview.mjs';
import { icon } from '../engine/dash/icons.mjs';
import { chatState } from '../engine/dash/home.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import fs from 'node:fs';
import path from 'node:path';

process.env.TZ = 'UTC';   // a row prints the reader's own times (cells.mjs fmtTime): pin the zone these expectations are written in
class Text { constructor(d, w) { this._d = String(d); this.w = w; this.parentNode = null; } get data() { return this._d; } set data(v) { this._d = String(v); this.w.n++; } appendData(s) { this._d += s; this.w.n++; } get textContent() { return this._d; } }
class El {
  constructor(tag, w) { this.tagName = tag.toUpperCase(); this.w = w; this.children = []; this.parentNode = null; this.dataset = {}; this.attrs = {}; this.className = ''; this.hidden = false; this.id = ''; this._html = ''; this.on = {}; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; }
  get classList() { const el = this, has = () => el.className.split(/\s+/).filter(Boolean); return { contains: c => has().includes(c), add: c => { if (!has().includes(c)) el.className = [...has(), c].join(' '); }, remove: c => { el.className = has().filter(x => x !== c).join(' '); }, toggle: (c, on) => (on ?? !has().includes(c)) ? el.classList.add(c) : el.classList.remove(c) }; }
  set innerHTML(h) { for (const c of this.children) c.parentNode = null; this.children = []; this._html = '';
    if (this.tagName === 'TEMPLATE' || this.tagName === 'OL') for (const c of parse(String(h), this.w)) this.appendChild(c); else this._html = String(h); }
  get content() { return { firstElementChild: this.children[0] ?? null }; }
  replaceWith(n) { const p = this.parentNode; if (p) { p.insertBefore(n, this); this.remove(); } }
  get innerHTML() { return this._html + this.children.map(c => c instanceof Text ? c.data : c.innerHTML).join(''); }
  get textContent() { return this.innerHTML; }
  get firstChild() { return this.children[0] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { this.on[k] = fn; }
  focus(o) { this.w.active = this; this.w.focusOpts = o; }   // B10b: the document's active element (fakeDoc)
  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) { c.parentNode?.children.splice(c.parentNode.children.indexOf(c), 1); const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); c.parentNode = this; return c; }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  getBoundingClientRect() { return this.w.rect?.(this) ?? { top: 0, bottom: 0, height: 0 }; }   // B9: laid() gives the rows and the scroller a box
}
// the top-level elements of h: <tag attrs>inside</tag>, nested same tags counted
function parse(h, w) {
  const out = []; let i = 0;
  for (;;) { const m = /<([a-z]+)([^>]*)>/g; m.lastIndex = i; const o = m.exec(h); if (!o) return out;
    const tag = o[1], re = new RegExp(`<${tag}[\\s>]|</${tag}>`, 'g'); re.lastIndex = m.lastIndex; let depth = 1, c;
    while (depth && (c = re.exec(h))) depth += c[0][1] === '/' ? -1 : 1;
    const end = c ? c.index : h.length, el = new El(tag, w), a = o[2];
    for (const [, k, v] of a.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) { const val = (v ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
      if (k === 'class') el.className = val; else if (k === 'id') el.id = val; else if (k === 'hidden') el.hidden = true; else if (k.startsWith('data-')) el.dataset[k.slice(5).replace(/-(\w)/g,(_, x) => x.toUpperCase())] = val; else el.attrs[k] = val; }
    el.innerHTML = h.slice(m.lastIndex, end); out.push(el); i = c ? re.lastIndex : h.length; }
}
const fakeDoc = () => { const w = { n: 0, texts: 0 }; return { w, get activeElement() { return w.active ?? null; }, createElement: t => new El(t, w), createTextNode: d => { w.texts++; return new Text(d, w); } }; };

const T = s => new Date(Date.parse('2026-12-07T10:00:00.000Z') + s * 1000).toISOString();
const LINES = [{ ts: T(0), kind: 'segment', n: 1, why: 'first' }, { ts: T(1), kind: 'owner', text: 'hello' }, { ts: T(2), kind: 'text', text: 'hi there' }, { ts: T(3), kind: 'turn', ok: true }];
// a view over a fake page: get answers the tail from `lines`; frames run only when the test says (frame()); now() is the test's clock
function mk(lines = LINES, { get = () => ({ project: 'p', cursor: 0, count: lines.length, lines }), ...o } = {}) {
  const doc = fakeDoc(), gets = [], frames = []; let clock = 1000;
  const view = createChatView({ doc, get: async u => { gets.push(u); return get(u); }, frame: fn => frames.push(fn), now: () => clock, every: () => 0, watch: () => ({ observe() {}, unobserve() {} }), ...o });
  return { view, doc, gets, get ol() { return view.root.children.find(c => c.tagName === 'OL'); }, frame: () => { const f = frames.splice(0); for (const fn of f) fn(); return f.length; }, at: t => { clock = t; } };
}
const rows = ol => ol.children.filter(c => c.dataset?.key);

test('L3 a line adds exactly one row and fetches nothing', async () => {
  const h0 = mk(), { view, gets } = h0;
  await view.open('p');
  assert.equal(gets.length, 1, 'the first load reads the tail once'); assert.match(gets[0], /^\/api\/chat\/tail\?project=p&n=80$/);
  const k = rows(h0.ol).length;
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'next one' } });
  assert.equal(rows(h0.ol).length, k + 1, 'one row more');
  assert.equal(rows(h0.ol).at(-1).dataset.key, 'c4'); assert.match(rows(h0.ol).at(-1).innerHTML, /next one/);
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'next one' } });
  view.event({ project: 'p', i: 1, line: LINES[1] });
  assert.equal(rows(h0.ol).length, k + 1, 'a line the view has already is not drawn twice');
  view.event({ project: 'other', i: 5, line: { ts: T(9), kind: 'owner', text: 'not mine' } });
  assert.equal(rows(h0.ol).length, k + 1, 'another project\'s line is not this view\'s');
  assert.equal(gets.length, 1, 'no read for a line: not the tail, not /api/home');
});

test('L3 80 pieces are written into one text node', async () => {
  const h0 = mk(), { view, doc, frame } = h0;
  await view.open('p');
  const texts = doc.w.texts, writes = doc.w.n;
  for (let i = 0; i < 40; i++) view.event({ project: 'p', live: { kind: 'piece', text: `w${i} ` } });
  assert.equal(doc.w.n, writes, 'nothing is written before the frame');
  frame();
  for (let i = 40; i < 80; i++) view.event({ project: 'p', live: { kind: 'piece', text: `w${i} ` } });
  frame(); frame();
  assert.equal(doc.w.texts - texts, 1, 'one text node for the whole answer');
  assert.equal(doc.w.n - writes, 2, 'one write per frame that had pieces, none for an empty frame');
  const live = h0.ol.children.find(c => c.classList.contains('ev-stream'));
  assert.ok(live, 'the answer being written is a row of its own');
  assert.equal(live.innerHTML.match(/w\d+ /g).length, 80); assert.match(live.innerHTML, /w0 w1 [^]*w79 $/);
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'text', text: 'w0 w1 ... w79' } });
  assert.ok(!h0.ol.children.some(c => c.classList.contains('ev-stream')), 'the whole block takes the written row\'s place');
  assert.equal(rows(h0.ol).at(-1).dataset.key, 'c4');
});

test('L3 a tool start draws a running row and its result closes it with the duration', async () => {
  const h0 = mk(), { view, frame } = h0;
  await view.open('p');
  const k = rows(h0.ol).length;
  view.event({ project: 'p', live: { kind: 'tool_start', id: 'tu1', name: 'mcp__norn__norn_status' } });
  frame();
  let r = h0.ol.children.find(c => c.classList.contains('ev-tool'));
  assert.ok(r, 'a tool row'); assert.ok(r.classList.contains('running'), 'it runs'); assert.match(r.innerHTML, /norn_status/); assert.match(r.innerHTML, /class="tclock"/, 'with a clock');
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'tool', id: 'tu1', name: 'Read', input: { file_path: 'engine/dash/home.mjs' } } });
  assert.equal(h0.ol.children.filter(c => c.classList.contains('ev-tool')).length, 1, 'the whole tool line is the same row, not a second one');
  r = h0.ol.children.find(c => c.classList.contains('ev-tool')); assert.match(r.innerHTML, /engine\/dash\/home\.mjs/, 'its short argument');
  view.event({ project: 'p', live: { kind: 'tool_done', id: 'tu1', name: 'Read', ms: 1234, is_error: false } });
  r = h0.ol.children.find(c => c.classList.contains('ev-tool'));
  assert.ok(!r.classList.contains('running'), 'it ends'); assert.match(r.innerHTML, /✓/); assert.match(r.innerHTML, /1\.2 s/);
  view.event({ project: 'p', i: 5, line: { ts: T(11), kind: 'result', id: 'tu1', text: 'ok', is_error: false } });
  assert.match(h0.ol.children.find(c => c.classList.contains('ev-tool')).innerHTML, /1\.2 s/, 'the result line keeps the measured duration');
  assert.equal(rows(h0.ol).length, k + 1);
  // from the tail (no live events): the tool line and its result line make one closed row, its duration from their times
  const h = mk([...LINES, { ts: T(4), kind: 'tool', id: 'x', name: 'Grep', input: { pattern: 'paintThread' } }, { ts: T(6.5), kind: 'result', id: 'x', text: '', is_error: true }]);
  await h.view.open('p');
  const t = h.ol.children.find(c => c.classList.contains('ev-tool'));
  assert.match(t.innerHTML, /Grep/); assert.match(t.innerHTML, /paintThread/); assert.match(t.innerHTML, /✗/); assert.match(t.innerHTML, /2\.5 s/);
});

test('L3 each turn records Enter to first painted character', async () => {
  const { view, frame, at } = mk();
  await view.open('p');
  at(5000); view.sent();
  at(5030); view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'go' } });
  at(5400); view.event({ project: 'p', live: { kind: 'piece', text: 'Ok' } });
  at(5410); frame();
  at(5500); view.event({ project: 'p', live: { kind: 'piece', text: ', done.' } }); frame();
  at(5900); view.event({ project: 'p', i: 5, line: { ts: T(10), kind: 'text', text: 'Ok, done.' } });
  at(6100); view.event({ project: 'p', i: 6, line: { ts: T(11), kind: 'turn', ok: true } });
  assert.deepEqual(view.turns, [{ enter: 5000, own: 30, first: 410, last: 500, idle: 1100 }], 'ms after Enter: own line, first painted character, last one, working cleared');
  at(7000); view.sent(); at(7020); view.event({ project: 'p', i: 7, line: { ts: T(12), kind: 'owner', text: 'again' } });
  assert.equal(view.turns.length, 2, 'one record per turn'); assert.equal(view.turns[1].own, 20);
});

test('L3 text written before a tool starts stays above the tool row until its whole line takes its place', async () => {
  const h = mk(LINES.filter(l => l.kind !== 'text')), { view, frame } = h;   // a tail with no controller text: the rows below are this test's
  await view.open('p');
  view.event({ project: 'p', live: { kind: 'piece', text: 'Let me look.' } }); frame();
  view.event({ project: 'p', live: { kind: 'tool_start', id: 'tu9', name: 'Read' } });
  const kinds = () => h.ol.children.filter(c => /ev-(stream|tool|controller)/.test(c.className)).map(c => c.classList.contains('ev-tool') ? 'tool' : c.dataset.key ? 'text' : 'written');
  assert.deepEqual(kinds(), ['written', 'tool']);
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'text', text: 'Let me look.' } });
  assert.deepEqual(kinds(), ['text', 'tool'], 'the line in the written row\'s place, above the tool');
});

test('W1 last is the newest words: the answer being written, else the newest row of the owner, the controller or Norn', async () => {
  const h0 = mk(), { view, frame } = h0;
  assert.deepEqual([view.last, view.lastAt], ['', null], 'nothing read yet');
  await view.open('p');
  assert.equal(view.last, 'hi there', 'the tail\'s newest words (a turn line has none)');
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'and now?' } }); assert.deepEqual([view.last, view.lastAt], ['and now?', T(9)], 'with when it was said');
  view.event({ project: 'p', live: { kind: 'piece', text: 'writ' } }); assert.deepEqual([view.last, view.lastAt], ['writ', null], 'a piece before its frame counts; it is being said');
  frame(); view.event({ project: 'p', live: { kind: 'piece', text: 'ing' } }); assert.equal(view.last, 'writing');
  view.event({ project: 'p', i: 5, line: { ts: T(10), kind: 'text', text: 'written' } }); assert.equal(view.last, 'written');
  view.event({ project: 'p', i: 6, line: { ts: T(11), kind: 'tool', id: 't1', name: 'Bash', input: { command: 'ls' } } }); assert.equal(view.last, 'written', 'a tool row has no words');
});

test('W3 a message sent while busy shows waiting until its echo', async () => {
  const h = mk(), { view } = h, waiting = () => h.ol.children.filter(c => c.classList.contains('ev-waiting'));
  await view.open('p');
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'first' } });
  view.event({ project: 'p', live: { kind: 'taken', text: 'first' } });
  assert.equal(waiting().length, 0, 'sent while idle: no waiting chip (the turn starts on it)');
  view.event({ project: 'p', live: { kind: 'piece', text: 'Work' } });
  view.event({ project: 'p', i: 5, line: { ts: T(10), kind: 'owner', text: 'also this' } });
  assert.equal(waiting().length, 1, 'sent while the turn runs: waiting');
  assert.match(waiting()[0].innerHTML, /waiting/); assert.match(waiting()[0].innerHTML, /also this/, 'his words are in the row');
  assert.ok(waiting()[0].innerHTML.includes(icon('clock', 12) + 'waiting · goes in at the next step'), 'B4 (F13): the chip holds the clock icon before its words');
  view.event({ project: 'p', live: { kind: 'taken', text: 'someone else' } });
  assert.equal(waiting().length, 1, 'an echo of other words leaves it waiting');
  view.event({ project: 'p', i: 6, line: { ts: T(11), kind: 'turn', ok: true } });
  assert.equal(waiting().length, 1, 'a turn that ended without taking it: still waiting'); assert.equal(h.view.root.children.length > 0, true);
  view.event({ project: 'p', live: { kind: 'taken', text: 'also this' } });
  assert.equal(waiting().length, 0, 'the echo: his plain line');
  assert.ok(rows(h.ol).some(r => r.dataset.key && /also this/.test(r.innerHTML)), 'the row stays, as his line');
});

test('RM-b-106 S2 / S4: on a seat of the chat style turns or cold the waiting chip says the line is answered after this turn; a stream seat keeps its words', async () => {
  const seats = [{ name: 'claude', style: 'stream' }, { name: 'other', style: 'turns' }, { name: 'cold', style: 'cold' }];
  for (const [executor, words] of [['other', 'waiting · answered after this turn'], ['cold', 'waiting · answered after this turn'], ['claude', 'waiting · goes in at the next step']]) {
    const h = mk(), { view } = h, waiting = () => h.ol.children.filter(c => c.classList.contains('ev-waiting'));
    await view.open('p');
    view.status({ executor, choices: { executors: seats } });
    view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'first' } });
    view.event({ project: 'p', live: { kind: 'taken', text: 'first' } });
    view.event({ project: 'p', i: 5, line: { ts: T(10), kind: 'owner', text: 'also this' } });
    assert.equal(waiting().length, 1, `${executor}: sent while the turn runs`);
    assert.ok(waiting()[0].innerHTML.includes(icon('clock', 12) + words), `${executor}: ${waiting()[0].innerHTML}`);
    view.event({ project: 'p', i: 6, line: { ts: T(11), kind: 'turn', ok: true } });
    assert.equal(waiting().length, 1, `${executor}: still waiting at the turn line (its own process has not started)`);
    view.event({ project: 'p', live: { kind: 'taken', text: 'also this' } });
    assert.equal(waiting().length, 0, `${executor}: taken`);
  }
});

test('W3 busy clears at the result when a message was folded into the turn (the page)', async () => {
  const states = [], h = mk(), { view } = h;
  await view.open('p');
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'go' } });
  view.event({ project: 'p', live: { kind: 'taken', text: 'go' } });
  view.event({ project: 'p', i: 5, line: { ts: T(10), kind: 'owner', text: 'steer' } });
  view.event({ project: 'p', live: { kind: 'taken', text: 'steer' } });
  view.event({ project: 'p', i: 6, line: { ts: T(11), kind: 'turn', ok: true } });
  states.push(h.ol.children.some(c => c.id === 'chat-live-row'));
  assert.deepEqual(states, [false], 'both taken, one result: the live row is gone at once');
  view.event({ project: 'p', i: 7, line: { ts: T(12), kind: 'owner', text: 'late' } });
  view.event({ project: 'p', live: { kind: 'piece', text: 'x' } });
  view.event({ project: 'p', i: 8, line: { ts: T(13), kind: 'owner', text: 'later' } });
  view.event({ project: 'p', i: 9, line: { ts: T(14), kind: 'turn', ok: true } });
  assert.ok(h.ol.children.some(c => c.id === 'chat-live-row'), 'a message still waiting at the result: the chat is still busy (it goes in next)');
});

// controller-window I2 (PLAN 3.6 "one flow"): an open question's thread (GET /api/home's question rows carry it) joins the conversation:
// his message as his line and the reply as the controller's, each tagged with the question; his words a wake already carried (a qsay
// chat line, E1) are drawn once
const QEV = (thread, extra = {}) => ({ key: 'nQ-1', ts: T(4), cat: 'needs', kind: 'question', id: 'Q-1', title: 'which store?', options: [], thread, ...extra });
const SAY = { seq: 7, ts: T(5), who: 'owner', ev: 'say', text: 'why not sqlite?' }, REPLY = { seq: 8, ts: T(6), who: 'checkin', ev: 'reply', text: 'it locks on the share' };
// cw-looks B6 (controller's look at B5): a question row the view redraws was drawn unpicked while the page still held the pick - the
// redrawn row goes to added too (again: no fade, no pin), and the page paints its marks on it (index.html: answerPaint)
test('B6 a row the view redraws is handed to added again, and the page paints the pick on it', async () => {
  const doc = fakeDoc(), seen = [], lines = [];
  const view = createChatView({ doc, get: async () => ({ project: 'p', cursor: 0, count: 0, lines }), frame: fn => fn(), now: () => 0, every: () => 0, watch: () => ({ observe() {}, unobserve() {} }), added: (li, e, again) => seen.push([e.key, !!again, li]) });
  await view.open('p'); view.side([QEV([])]); view.side([QEV([], { title: 'which store, now?' })]);
  const q = seen.filter(x => x[0] === 'nQ-1');
  assert.deepEqual(q.map(x => x.slice(0, 2)), [['nQ-1', false], ['nQ-1', true]], 'drawn, then redrawn: both handed to added'); assert.notEqual(q[0][2], q[1][2], 'the new row');
  const html = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'index.html'), 'utf8');
  assert.match(html, /added: \(li, e, again\) => \{ if \(li\.querySelector\?\.\('\.q'\)\) answerPaint\(false\); if \(again\) return;/, 'a question row, new or redrawn, gets the page\'s pick');
});

test('I2 his message in Q-n shows in the conversation tagged Q-n, the reply too', async () => {
  const h = mk(); await h.view.open('p');
  h.view.side([QEV([SAY, REPLY])]);
  const keys = rows(h.ol).map(r => r.dataset.key), say = rows(h.ol).find(r => r.dataset.key === 'q:Q-1:7'), rep = rows(h.ol).find(r => r.dataset.key === 'q:Q-1:8');
  assert.ok(say && rep, `his message and the reply are rows of the conversation (rows: ${keys.join(' ')})`);
  assert.match(say.innerHTML, /you · in the thread of <a[^>]*data-rid="Q-1"[^>]*>Q-1<\/a>/); assert.match(say.innerHTML, /why not sqlite\?/);
  assert.match(rep.innerHTML, /controller · in the thread of <a[^>]*data-rid="Q-1"[^>]*>Q-1<\/a>/); assert.match(rep.innerHTML, /it locks on the share/);
  assert.ok(keys.indexOf('q:Q-1:7') > keys.indexOf('c2') && keys.indexOf('q:Q-1:7') < keys.indexOf('q:Q-1:8'), 'placed by their time, after the chat lines before them');
  h.view.side([QEV([SAY, REPLY])]);
  assert.equal(rows(h.ol).length, keys.length, 'the next read of the same thread draws nothing twice');
  h.view.event({ project: 'p', i: 4, line: { ts: T(7), kind: 'qsay', q: 'Q-1', text: SAY.text } });
  assert.equal(rows(h.ol).filter(r => /why not sqlite/.test(r.innerHTML)).length, 1, 'a wake that carried his words: one row of them, the chat line');
  h.view.side([QEV([SAY, REPLY])]);
  assert.equal(rows(h.ol).filter(r => /why not sqlite/.test(r.innerHTML)).length, 1, 'and the next read does not draw them again');
  h.view.side([QEV([SAY, REPLY], { resolved: true, closing: { who: 'checkin', text: REPLY.text, seq: 8 } })]);
  assert.ok(!rows(h.ol).some(r => r.dataset.key === 'q:Q-1:8'), 'a closed question\'s thread is not among the open threads');
});

// a chat line is drawn as it comes and no feed read draws it again: "session open again since 20:07" stood in the thread the next morning, with no day
test('the day changes: every line of the day before gets its day, and a row that reads the same is left alone', async () => {
  const real = Date.now, h = mk([LINES[0], LINES[1], { ts: T(2), kind: 'stop', why: 'idle' }]);
  try {
    Date.now = () => Date.parse(T(60)); await h.view.open('p'); h.view.event({ project: 'p', i: 3, line: { ts: T(61), kind: 'start' } }); h.view.event({ project: 'p', i: 4, line: { ts: T(62), kind: 'owner', text: 'go on' } });
    const says = () => rows(h.ol).map(r => r.innerHTML.replace(/<[^>]+>/g, '').trim()), day = (...t) => ['the conversation starts · ' + t[0], `you · ${t[0]}hello`, `chat idle - stopped; session open again since ${t[1]} · ${t[0]}`, `you · ${t[1]}go on`];
    assert.deepEqual(says(), day('10:00', '10:01'));
    Date.now = () => Date.parse('2026-12-08T06:30:00.000Z'); h.view.day(); assert.deepEqual(says(), day('12-07 10:00', '12-07 10:01'));
    const was = rows(h.ol); Date.now = () => Date.parse('2026-12-09T06:30:00.000Z'); h.view.day(); assert.deepEqual(rows(h.ol).map((r, i) => r === was[i]), [true, true, true, true], 'the day after: nothing to say anew');
  } finally { Date.now = real; }
});

// cw-scroll B9 (RM-b-99, the owner 9 Dec: "controller chat always starts scrolled to the very beginning"): the view owns the scroll place.
// laid(h) lays the fake out as a browser would: each shown row of the thread ROW px tall, the scroller H px, scrollTop clamped to its
// range, a row's box from its place (the scroller's top at y 0); scroll(y) is the reader's own scroll (its scroll event)
const ROW = 100, BOX = 500;
function laid(h) {
  const r = h.view.root, shown = () => h.ol.children.filter(c => !c.hidden); let top = 0;
  Object.defineProperties(r, { clientHeight: { value: BOX, configurable: true }, scrollHeight: { get: () => Math.max(BOX, shown().length * ROW), configurable: true },
    scrollTop: { get: () => top, set: v => { top = Math.max(0, Math.min(Number(v), r.scrollHeight - BOX)); }, configurable: true } });
  r.getBoundingClientRect = () => ({ top: 0, bottom: BOX, height: BOX });
  h.doc.w.rect = el => { const i = shown().indexOf(el); return { top: i * ROW - top, bottom: (i + 1) * ROW - top, height: ROW }; };
  return { r, scroll: y => { r.scrollTop = y; r.on.scroll?.(); }, gap: () => r.scrollHeight - r.scrollTop - r.clientHeight };
}
// a tail of n turns (his line, the answer, the turn's end): 2 rows each, n = 20 is 8 screens of the fake scroller
const turnsOf = (n, from = 0) => Array.from({ length: n }, (_, k) => [{ ts: T(10 * (from + k)), kind: 'owner', text: `question ${from + k}` }, { ts: T(10 * (from + k) + 1), kind: 'text', text: `answer ${from + k}` }, { ts: T(10 * (from + k) + 2), kind: 'turn', ok: true }]).flat();
const flush = () => new Promise(r => setImmediate(r));

test('B9 the first fill shows the newest message: after open() the scroller is at its end', async () => {
  const h = mk(turnsOf(20)), L = laid(h);
  await h.view.open('p');
  assert.ok(L.r.scrollHeight > 3 * BOX, `a tail taller than three screens (${L.r.scrollHeight} px)`);
  assert.equal(L.gap(), 0, `the thread's end at the scroller's bottom edge (scrollTop ${L.r.scrollTop} of ${L.r.scrollHeight - BOX})`);
  L.scroll(300); await h.view.open('p');
  assert.equal(L.gap(), 0, 'a project switch or a rebuild fills at the end again, wherever the reader stood');
});

test('B9 at the end a new line, the words being written and a side event keep the end; scrolled up, nothing moves; a send goes to the end', async () => {
  const h = mk(turnsOf(20)), L = laid(h); await h.view.open('p');
  let i = 60; const line = l => h.view.event({ project: 'p', i: i++, line: { ts: T(900 + i), ...l } });
  line({ kind: 'owner', text: 'one more' }); assert.equal(L.gap(), 0, 'a line at the end: still at the end');
  h.view.event({ project: 'p', live: { kind: 'piece', text: 'writing' } }); h.frame(); assert.equal(L.gap(), 0, 'the answer being written: still at the end');
  line({ kind: 'text', text: 'written' }); line({ kind: 'turn', ok: true }); assert.equal(L.gap(), 0, 'its whole line: still at the end');
  h.view.side([{ key: 'r:RUN-9', ts: T(2000), cat: 'run', kind: 'run-start', run: 'RUN-9', lane: 'x' }]); assert.equal(L.gap(), 0, 'a side event: still at the end');
  L.scroll(L.r.scrollTop - 600); const y = L.r.scrollTop;
  line({ kind: 'owner', text: 'while he reads' }); assert.equal(L.r.scrollTop, y, 'scrolled up: a new line does not pull him down');
  h.view.event({ project: 'p', live: { kind: 'piece', text: 'more words' } }); h.frame(); assert.equal(L.r.scrollTop, y, 'nor the words being written');
  h.view.side([]); assert.equal(L.r.scrollTop, y, 'nor a side event');
  h.view.sent(); assert.equal(L.gap(), 0, 'his own send: he asked to see his line, the end');
  line({ kind: 'owner', text: 'his line' }); assert.equal(L.gap(), 0, 'and it follows from there');
});

test('B9 older() keeps the row the reader looked at at the same place on the screen', async () => {
  const all = turnsOf(40), h = mk(all, { get: u => { const b = /before=(\d+)/.exec(u)?.[1], end = b ? Number(b) : all.length, from = Math.max(0, end - 60); return { project: 'p', cursor: from, count: all.length, lines: all.slice(from, end) }; } });
  const L = laid(h); await h.view.open('p');
  L.r.scrollTop = 30; const look = rows(h.ol).find(li => li.getBoundingClientRect().bottom > 0), y0 = look.getBoundingClientRect().top;
  L.scroll(30); await flush(); await flush();
  assert.equal(h.gets.length, 2, 'the scroll near the top read the older lines'); assert.match(h.gets[1], /before=60$/);
  const now = rows(h.ol).find(li => li.dataset.key === look.dataset.key);
  assert.ok(rows(h.ol).indexOf(now) > 30, 'the older rows are above it'); assert.ok(Math.abs(now.getBoundingClientRect().top - y0) <= 2, `the same row at the same y: ${y0} -> ${now.getBoundingClientRect().top}`);
  assert.ok(L.gap() > 0 && L.r.scrollTop > 0, 'neither the end nor the top of the new rows');
});

// scrolled up, each row of the older lines was drawn as its own line left it: every call stood as running ("norn_boot 52009:55", 678 of them in one
// thread) and four decided cards still offered "Approve once". What ended them came later, in the same lines or in those the view had already
test('older lines are drawn as the later ones left them: a call that ended has its time, a card decided since has no button', async () => {
  const all = [{ ts: T(1), kind: 'approval', id: 'AP-1', title: 'Merge now', text: 'x', timeout_min: 30 }, { ts: T(2), kind: 'tool', id: 't1', name: 'Read', input: { file_path: 'a.mjs' } }, { ts: T(2.5), kind: 'result', id: 't1' },
    { ts: T(3), kind: 'tool', id: 't2', name: 'Read', input: { file_path: 'b.mjs' } }, { ts: T(5), kind: 'result', id: 't2' }, { ts: T(9), kind: 'verdict', id: 'AP-1', verdict: 'approve' }], tail = all.slice(4, 5);
  const h = mk(all, { get: u => (/before=4$/.test(u) ? { cursor: 0, lines: all.slice(0, 4) } : { cursor: 4, lines: tail }) });
  await h.view.open('p'); h.view.event({ project: 'p', i: 5, line: all[5] }); await h.view.older();
  assert.deepEqual(rows(h.ol).map(li => [li.dataset.key, li.classList.contains('running'), li.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()]),
    [['c0', false, `YOUR OK Merge now AP-1 · ${fmtTime(T(1))} x approved once`], ['c1', false, '✓ Read a.mjs 500 ms'], ['c3', false, '✓ Read b.mjs 2.0 s']]);
  assert.equal(tail.length, 1, 'the answer it was given is not written to');
});

// a line that came while the older ones were read was put aside for a first load that never came: the message was missing until the page was loaded
// again, and after a read that failed so was every later one
test('a line that comes while the older lines are read is in the thread, in its place; so is every line after a read that failed', async () => {
  let land = null; const h = mk(LINES, { get: u => (/before=/.test(u) ? new Promise((yes, no) => { land = { yes, no }; }) : { cursor: 4, lines: [] }) }), keys = () => rows(h.ol).map(li => li.dataset.key);
  let i = 4; const come = () => h.view.event({ project: 'p', i, line: { ts: T(5 + i++), kind: 'text', text: 'news' } });
  await h.view.open('p'); let read = h.view.older(); await flush(); come(); land.no(new Error('HTTP 503')); await assert.rejects(read, /503/); come();
  assert.deepEqual(keys(), ['c4', 'c5'], 'the read failed');
  read = h.view.older(); await flush(); come(); land.yes({ cursor: 0, lines: LINES }); await read; come();
  assert.deepEqual(keys(), ['c0', 'c1', 'c2', 'c4', 'c5', 'c6', 'c7'], 'asked again');
});

// cw-scroll B10 (RM-b-99): scrolled up, nothing pulls the reader down (B9), so a "newest" button says that lines came and takes him back.
// The view makes it (it owns the place): shown only while the place is not at the end, a count of the owner's, the controller's and Norn's
// rows added since he left it (not a redraw, a tool, nor the words being written), a press = toEnd()
const deep = (el, c) => el.classList?.contains(c) ? el : (el.children ?? []).reduce((f, x) => f ?? deep(x, c), null);
// cw-scroll B12 (RM-b-99): the thread's last button that was words only carries its icon, as "newest" does (the up arrow: the rows above)
test('B12 the "older messages" button is the up icon and its words', () => {
  const b = deep(mk().view.root, 'chat-older'); assert.ok(b && b.tagName === 'BUTTON', 'the view makes the button');
  assert.equal(b.innerHTML, icon('up', 14) + '<span>older messages</span>', 'an <svg first, the words last');
});
test('B10 scrolled up a "newest" button counts the new lines without moving the place; a press goes to the end and it goes', async () => {
  const h = mk(turnsOf(20)), L = laid(h); await h.view.open('p');
  const b = deep(h.view.root, 'chat-newest'); assert.ok(b && b.tagName === 'BUTTON', 'the view makes the button');
  assert.equal(b.hidden, true, 'at the end: not there');
  let i = 60; const line = l => h.view.event({ project: 'p', i: i++, line: { ts: T(900 + i), ...l } });
  line({ kind: 'owner', text: 'at the end' }); assert.equal(b.hidden, true, 'a line at the end: still not there');
  L.scroll(L.r.scrollTop - 600); const y = L.r.scrollTop;
  assert.equal(b.hidden, false, 'scrolled up: there'); assert.match(b.innerHTML, /newest/); assert.doesNotMatch(b.innerHTML, /·/, 'no count before a line came');
  assert.equal(b.getAttribute('aria-label'), 'go to the newest message');
  line({ kind: 'owner', text: 'while he reads' });
  h.view.event({ project: 'p', live: { kind: 'piece', text: 'words being written' } }); h.frame();
  assert.match(b.innerHTML, /newest · 1/, 'the words being written do not count');
  line({ kind: 'text', text: 'the whole answer' }); line({ kind: 'turn', ok: true });
  assert.match(b.innerHTML, /newest · 2/, 'his line and the answer: 2'); assert.equal(L.r.scrollTop, y, 'the place did not move');
  assert.equal(b.getAttribute('aria-label'), '2 new messages, go to the newest');
  h.view.event({ project: 'p', live: { kind: 'tool_start', id: 'tu1', name: 'Read' } }); h.view.event({ project: 'p', live: { kind: 'tool_done', id: 'tu1', ms: 40 } });
  const run = { key: 'r:RUN-9', ts: T(2000), cat: 'run', kind: 'run-start', run: 'RUN-9', lane: 'x' }; h.view.side([run]); h.view.side([{ ...run, lane: 'y' }]);
  assert.match(b.innerHTML, /newest · 2/, 'a tool, its tick, a side event and its redraw do not count'); assert.equal(L.r.scrollTop, y, 'nor move the place');
  b.on.click();
  assert.equal(L.gap(), 0, 'a press: at the end'); assert.equal(b.hidden, true, 'and the button goes');
  h.view.root.on.wheel(); L.scroll(L.r.scrollTop - 600); assert.doesNotMatch(b.innerHTML, /·/, 'the count is 0 again after the end');
  line({ kind: 'norn', text: 'help text' }); assert.match(b.innerHTML, /newest · 1/, 'Norn\'s row counts'); assert.equal(b.getAttribute('aria-label'), '1 new message, go to the newest');
  L.scroll(L.r.scrollHeight); assert.equal(b.hidden, true, 'his own scroll to the end: it goes');
  L.scroll(L.r.scrollTop - 600); assert.doesNotMatch(b.innerHTML, /·/, 'and the count with it');
  await h.view.open('p'); assert.equal(L.gap(), 0, 'a project switch: at the end'); assert.equal(b.hidden, true, 'and no button');
});

// cw-scroll B10b (RM-b-99): a press hides the focused button, so the focus fell to the page body (the next Tab began at the page's top). It
// goes to the thread's scroller (tabindex -1, not scrolled by the focus): the arrow keys and Page Up scroll the thread, Tab goes on to the box.
// Not to the box: on a phone that opens the keyboard over the lines he asked for. Mouse, touch and keys give the one click: one rule
test('B10b a press on "newest" puts the focus on the thread\'s scroller, not the page body nor the box', async () => {
  const h = mk(turnsOf(20)), L = laid(h); await h.view.open('p');
  const b = deep(h.view.root, 'chat-newest'); L.scroll(L.r.scrollTop - 600); assert.equal(b.hidden, false, 'scrolled up: there');
  b.focus(); b.on.click();
  assert.equal(b.hidden, true, 'the press hides it'); assert.equal(h.doc.activeElement, h.view.root, 'the focus is on the scroller');
  assert.equal(String(h.view.root.tabIndex), '-1', 'focusable by script, not a Tab stop of its own'); assert.equal(h.doc.w.focusOpts?.preventScroll, true, 'the focus scrolls nothing');
  assert.equal(L.gap(), 0, 'and the place is the end');
  // a Tab from the scroller itself would enter its first control (older messages, at the top); it starts from the foot, past the thread's rows
  h.view.root.on.keydown({ key: 'Tab', shiftKey: false, target: h.view.root }); assert.equal(h.doc.activeElement, b.parentNode, 'Tab starts from the thread\'s foot');
  assert.equal(String(b.parentNode.tabIndex), '-1'); assert.equal(h.doc.w.focusOpts?.preventScroll, true, 'scrolling nothing');
});
// CI-48437430531: the browser's End is a smooth scroll whose target is the end as it stood at the press; a row that grew in its flight (the
// place not yet "at the end", so nothing followed) left the thread short of its end, under END (no button, not at the end) or past it (a
// "newest" button at what he asked to be the end). End on the scroller is the button's act: at the end at once, and kept there
test('B10c End on the scroller (the focus a "newest" press leaves) goes to the end at once and keeps it for a line after; End in a row\'s field is the field\'s', async () => {
  const h = mk(turnsOf(20)), L = laid(h); await h.view.open('p');
  const b = deep(h.view.root, 'chat-newest'), r = h.view.root; L.scroll(L.r.scrollTop - 600); assert.equal(b.hidden, false, 'scrolled up: there');
  let stopped = 0; const key = (target, o = {}) => r.on.keydown({ key: 'End', shiftKey: false, altKey: false, target, preventDefault: () => { stopped++; }, ...o });
  key({ tagName: 'INPUT' }); assert.equal(stopped, 0, 'End in a field moves its caret: the browser\'s'); assert.ok(L.gap() > 0, 'and the place stays');
  key(r);
  assert.equal(stopped, 1, 'the browser\'s smooth End is not run'); assert.equal(L.gap(), 0, 'at the end at once'); assert.equal(b.hidden, true, 'and no button');
  h.view.event({ project: 'p', i: 60, line: { ts: T(900), kind: 'owner', text: 'came after End' } }); assert.equal(L.gap(), 0, 'a line after End: still at the end'); assert.equal(b.hidden, true, 'no button');
  r.on.wheel(); L.scroll(L.r.scrollTop - 600); key(b.parentNode); assert.equal(L.gap(), 0, 'from the thread\'s foot (a Tab stop of the scroller) too');
});
// end-hold S1 (the controller's browser probe, 10 Dec): a jump made while a keyboard scroll still glides (Page Up, then End in its flight) is
// pulled back by the glide's rest, applied after it: the thread stopped 43 to 152 px short of its end. CI-48951203380: a hold that ended at
// scrollend ended at the jump's own, before that rest (103 px short, the button shown). So End holds the end until his next input on the
// thread (a wheel, a touch, a press, a key other than End): every scroll before it takes the end again, his own scroll up after it stays up
test('end-hold End holds the end through any scroll he did not start (a glide\'s rest, after any scrollend) until his input; after it a scroll up stays up', async () => {
  const h = mk(turnsOf(20)), L = laid(h), r = h.view.root; await h.view.open('p');
  const b = deep(r, 'chat-newest'), key = k => r.on.keydown({ key: k, shiftKey: false, altKey: false, target: r, preventDefault: () => {} });
  key('PageUp'); L.scroll(L.r.scrollTop - 600); assert.equal(b.hidden, false, 'Page Up in flight: scrolled up, the button there');
  key('End'); assert.equal(L.gap(), 0, 'End: at the end at once'); assert.equal(b.hidden, true, 'no button');
  r.on.scrollend?.(); L.scroll(L.r.scrollTop - 103); assert.equal(L.gap(), 0, 'the glide\'s rest after the jump\'s scrollend: the end again'); assert.equal(b.hidden, true, 'no button');
  L.scroll(L.r.scrollTop - 150); assert.equal(L.gap(), 0, 'a later rest too');
  for (const [name, input] of [['a wheel', () => r.on.wheel()], ['a touch', () => r.on.touchstart()], ['a press on the scrollbar', () => r.on.pointerdown()], ['Page Up', () => key('PageUp')]]) {
    key('End'); assert.equal(L.gap(), 0, 'End'); input(); L.scroll(L.r.scrollTop - 300); const y = L.r.scrollTop;
    assert.ok(L.gap() > 0, `${name} ends the hold: his scroll up stays up`); assert.equal(b.hidden, false, `${name}: the button`); L.scroll(y); assert.equal(L.r.scrollTop, y, `${name}: and stays`);
  }
});
// chat-roll-status S1 (RM-b-110, measured on main 6a0c225f): after a takeover with a message waiting the window kept "handing over to X ·
// 1 message waiting" after the answer had come - its one feed read after the send landed while the roll ran, and the chat's lines never
// touch rolling / handing_off / queued. The line that ends a roll (a takeover's or hand-off's segment line, a restart's next start) asks the
// window for one read of its feed (o.rolled); land() is that read's answer handed back, as cwindow's feed() does (conv.status)
function roll(truth) {
  const states = [], reads = []; let h = null;
  h = mk(LINES, { state: s => states.push(s), rolled: () => reads.push(h.view.project) });
  let i = 4; const line = l => h.view.event({ project: 'p', i: i++, line: { ts: T(10 + i), ...l } });
  return { h, reads, line, land: () => h.view.status(truth), words: () => chatState(states.at(-1)), live: () => h.ol.children.find(c => c.id === 'chat-live-row')?.innerHTML ?? '' };
}
const TRUTH = { busy: true, running: true, since: null, doing: null, rolling: null, handing_off: false, queued: 0, executor: 'third' };
test('RM-b-110 a takeover\'s segment line reads the feed once: after the answer neither the live row nor the state words say "handing over"', async () => {
  const r = roll(TRUTH); await r.h.view.open('p');
  r.h.view.status({ busy: true, rolling: 'takeover', queued: 1, since: null, executor: 'third' });
  assert.match(r.live(), /handing over/, 'while the roll runs the live row says it'); assert.match(r.words(), /handing over/, 'and the state words');
  r.line({ kind: 'takeover', from: { executor: 'other' }, to: { executor: 'third' } });
  assert.deepEqual(r.reads, [], 'the takeover line ends no roll: its segment comes next');
  r.line({ kind: 'segment', n: 3, why: 'takeover', executor: 'third' });
  assert.deepEqual(r.reads, ['p'], 'its segment line ends the roll: one read of the feed'); r.land();
  r.line({ kind: 'start', executor: 'third' }); r.line({ kind: 'owner', text: 'go on' }); r.h.view.event({ project: 'p', live: { kind: 'taken', text: 'go on' } });
  r.line({ kind: 'text', text: 'on it' }); r.line({ kind: 'turn', ok: true });
  assert.equal(r.reads.length, 1, 'the start, his echo and the turn ask no more');
  assert.doesNotMatch(r.live(), /handing over/, 'the live row'); assert.doesNotMatch(r.words(), /handing over|waiting/, 'the state words');
});
test('RM-b-110 a hand-off\'s segment line and a restart\'s next start read the feed once: after the turn nothing says the roll', async () => {
  for (const [name, held, lines, gone] of [
    ['a hand-off', { handing_off: true, rolling: 'handoff' }, [{ kind: 'handoff', phase: 'done', n: 1 }, { kind: 'segment', n: 2, why: 'handoff' }, { kind: 'start' }, { kind: 'turn', ok: true }], /handing off/],
    ['a Settings restart', { rolling: 'settings' }, [{ kind: 'stop', why: 'settings', code: 0 }, { kind: 'start' }, { kind: 'turn', ok: true }], /restarting/]]) {
    const r = roll(TRUTH); await r.h.view.open('p');
    r.h.view.status({ busy: true, queued: 1, since: null, executor: 'third', ...held });
    assert.match(r.live(), gone, `${name}: the live row says it while it runs`);
    for (const l of lines) { r.line(l); if (r.reads.length === 1 && !r.landed) { r.landed = true; r.land(); } }
    assert.equal(r.reads.length, 1, `${name}: one read`);
    assert.doesNotMatch(r.live(), gone, `${name}: the live row`); assert.doesNotMatch(r.words(), gone, `${name}: the state words`); assert.doesNotMatch(r.words(), /waiting/, `${name}: no message waiting`);
  }
});
test('RM-b-110 a line that ends no roll asks no read: with no roll held a segment or start line, with one held its other lines; one read per roll end', async () => {
  const r = roll(TRUTH); await r.h.view.open('p');
  r.h.view.status({ busy: false, running: true });
  for (const l of [{ kind: 'segment', n: 3, why: 'handoff' }, { kind: 'start' }]) r.line(l);
  assert.deepEqual(r.reads, [], 'no roll held: its lines ask nothing (S10b r2: a takeover\'s segment line always reads, row (u))');
  const roll1 = { busy: true, rolling: 'takeover', queued: 1, since: null }; r.h.view.status(roll1);
  assert.equal(r.reads.length, 1, 'S2: a status that says a roll after those end lines may be older than them: one read');
  r.h.view.status(roll1); assert.equal(r.reads.length, 1, 'its answer says the roll still runs, no end line since: no more');
  for (const l of [{ kind: 'owner', text: 'x' }, { kind: 'text', text: 'y' }, { kind: 'turn', ok: true }, { kind: 'takeover', from: { executor: 'a' }, to: { executor: 'b' } }, { kind: 'segment', n: 4, why: 'clear' }]) r.line(l);
  assert.equal(r.reads.length, 1, 'a roll held: lines that end none ask nothing');
  r.line({ kind: 'segment', n: 5, why: 'takeover' }); r.line({ kind: 'start' });
  assert.equal(r.reads.length, 2, 'the start before the read is back: the read out already answers it');
  r.land(); r.h.view.status({ busy: true, rolling: 'settings', queued: 0, since: null }); r.line({ kind: 'start' });
  assert.equal(r.reads.length, 3, 'a later roll\'s end reads again');
});
// chat-roll-status S2 (RM-b-110, main 91682200's CI): the feed's answer may land after the roll's last line (a slow machine: S, A, X) or
// between them; a status that says something waits (a roll, a queued message) is read again once when a line that can end it came since
// the view last had a status. One read per end, never a chain
const STALE = { busy: true, rolling: 'takeover', queued: 1, since: null, executor: 'third' }, clean = r => { assert.doesNotMatch(r.live(), /handing over|waiting/, 'the live row'); assert.doesNotMatch(r.words(), /handing over|waiting/, 'the state words'); };
test('RM-b-110 (e) S, A, X: the stale answer lands after the roll\'s lines and asks one read; after it nothing says "handing over"', async () => {
  const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: false, running: true });
  for (const l of [{ kind: 'takeover', from: { executor: 'other' }, to: { executor: 'third' } }, { kind: 'segment', n: 3, why: 'takeover', executor: 'third' }, { kind: 'start', executor: 'third' }, { kind: 'owner', text: 'go on' }, { kind: 'text', text: 'on it' }, { kind: 'turn', ok: true }]) r.line(l);
  assert.deepEqual(r.reads, ['p'], 'no roll held: only the takeover\'s segment line reads (S10b r2)');
  r.h.view.status(STALE); assert.deepEqual(r.reads, ['p', 'p'], 'the answer says a roll and came after its start: one read');
  r.land(); clean(r); assert.equal(r.reads.length, 2, 'the truth asks no more');
});
test('RM-b-110 (f) S, X, A: the segment reads at once (S10b r2); its stale answer lands before the start: the start asks one more', async () => {
  const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: false, running: true });
  r.line({ kind: 'segment', n: 3, why: 'takeover', executor: 'third' }); r.h.view.status(STALE); assert.equal(r.reads.length, 1, 'the segment: one read, its answer asks none');
  r.line({ kind: 'start', executor: 'third' }); assert.equal(r.reads.length, 2, 'S10b r2: the segment\'s own read was that answer: the start asks one');
  r.land(); clean(r); assert.equal(r.reads.length, 2, 'reads: 2');
});
test('RM-b-110 (g) no chain: a held status with no end line since the last status asks nothing; an end line after it asks one', async () => {
  const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: false, running: true });
  const off = { busy: true, handing_off: true, rolling: 'handoff', since: null }; r.h.view.status(off); r.h.view.status(off);
  assert.deepEqual(r.reads, [], 'a long hand-off: two answers that say it ask nothing');
  r.line({ kind: 'segment', n: 2, why: 'handoff' }); assert.equal(r.reads.length, 1, 'its end line: one read');
});
test('RM-b-110 (h) a message that waits with no roll: the next start asks one read; after it the next turn\'s live row says no "waiting"', async () => {
  const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: true, queued: 1, since: null });
  r.line({ kind: 'turn', ok: true }); assert.deepEqual(r.reads, [], 'the turn ends no waiting');
  r.line({ kind: 'start' }); assert.equal(r.reads.length, 1, 'the start delivers it: one read');
  r.land(); assert.doesNotMatch(r.live(), /waiting/, 'the next turn\'s live row'); assert.equal(r.reads.length, 1, 'reads: 1');
});
// any-controller S8b (RM-b-106, seen in a real window): a breach marks the seat, so the status's seat rows change with no roll and no message
// waiting - the picker kept the seat free and the sentence of its claim. The turn line of a breach asks one read of the feed
test('S8b a breach\'s turn line reads the feed once (the seat rows changed); one that comes while a read is out asks again when that lands', async () => {
  const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: true, running: true });
  r.line({ kind: 'norn', text: 'x called a tool of its own (Read) although its entry says its own tools are off.' }); assert.deepEqual(r.reads, [], 'the Norn line asks nothing');
  r.line({ kind: 'turn', ok: false, subtype: 'breach' }); assert.deepEqual(r.reads, ['p'], 'the breach\'s turn line: one read');
  r.land(); assert.equal(r.reads.length, 1, 'its answer asks no more');
  r.line({ kind: 'turn', ok: false, subtype: 'interrupted' }); r.line({ kind: 'turn', ok: true }); assert.equal(r.reads.length, 1, 'another turn end asks nothing');
  // a read is out (a roll's end) when the breach's line comes: its answer may be older than the mark
  r.h.view.status({ busy: true, rolling: 'takeover', queued: 1, since: null }); r.line({ kind: 'segment', n: 3, why: 'takeover' }); assert.equal(r.reads.length, 2, 'the roll\'s end: a read out');
  r.line({ kind: 'turn', ok: false, subtype: 'breach' }); assert.equal(r.reads.length, 2, 'none beside the one out');
  r.land(); assert.equal(r.reads.length, 3, 'asked again as it lands'); r.land(); assert.equal(r.reads.length, 3, 'once');
});
// any-controller S10b round 2 (RM-b-106, a real window: the chip kept the seat the chat left until a reload): a line after which the seat or its rows
// may differ reads the feed once whatever the status holds - a takeover's segment line, a failed turn the owner did not stop, a stream seat's failed end
test('S10b (u) a status that holds nothing waiting, then a takeover\'s segment line: one read; its answer asks no more', async () => {
  const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: true, running: true });
  r.line({ kind: 'segment', n: 2, why: 'takeover' }); assert.deepEqual(r.reads, ['p']);
  r.land(); assert.equal(r.reads.length, 1);
});
test('S13 a failed tool ends the turn with one escaped reason line, live and on reload, without a seat refresh', async () => {
  const r = roll(TRUTH); await r.h.view.open('p');
  const text = 'No one can approve <this>', error = `The turn ended without an answer because Read failed. Your next message continues in the same session. Tool error: ${text}`;
  const lines = [{ kind: 'tool', id: 'x', name: 'Read' }, { kind: 'result', id: 'x', is_error: true, text }, { kind: 'turn', ok: false, subtype: 'tool_failed', error }];
  lines.forEach(r.line);
  const saved = mk(lines); await saved.view.open('p');
  for (const h of [r.h, saved]) {
    const end = rows(h.ol).filter(li => li.classList.contains('ev-stop'));
    assert.equal(end.length, 1); assert.ok(end[0].classList.contains('ev-line'));
    assert.match(end[0].innerHTML, /without an answer because Read failed\. Your next message continues in the same session\. Tool error: No one can approve &lt;this&gt;/);
    assert.equal(h.ol.innerHTML.split('No one can approve').length, 2);
  }
  assert.equal(r.live(), ''); assert.deepEqual(r.reads, []);
});
// a window that opens on a sleeping chat starts its process with no message: under the row "chat idle - stopped; the next message resumes it" the
// head said "session open", and each such start with its idle stop left one more row
test('an idle stop with nothing said since is ONE row that says what the head says: open again after a start, stopped after the next idle stop; words said meanwhile end it', async () => {
  const seen = [{ ts: T(1), kind: 'owner', text: 'hello' }, { ts: T(2), kind: 'turn', ok: true }], states = [], live = mk([...seen], { state: s => states.push(s) }); await live.view.open('p'); live.view.status({ busy: false, running: true });
  const idle = s => ({ ts: T(s), kind: 'stop', why: 'idle', code: 0 }), start = s => ({ ts: T(s), kind: 'start', warm: true }), at = s => fmtTime(T(s));
  const stopped = s => `chat idle - stopped; the next message resumes it · ${at(s)}`, open = s => `chat idle - stopped; session open again since ${at(s)} · ${at(900)}`;
  for (const [l, said, head] of [[idle(900), [stopped(900)], 'idle'], [start(9000), [open(9000)], 'session open'], [idle(9900), [stopped(900)], 'idle'], [start(20000), [open(20000)], 'session open'],
    [{ ts: T(20010), kind: 'owner', text: 'again' }, [open(20000)], null], [{ ts: T(20020), kind: 'turn', ok: true }, [open(20000)], 'session open'], [idle(21000), [open(20000), stopped(21000)], 'idle']]) {
    seen.push(l); live.view.event({ project: 'p', i: seen.length - 1, line: l }); const saved = mk([...seen]); await saved.view.open('p');
    for (const [h, how] of [[live, 'live'], [saved, 'on reload']]) assert.deepEqual(rows(h.ol).filter(li => li.classList.contains('ev-stop')).map(li => li.innerHTML.replace(/<[^>]+>/g, '')), said, `${l.kind} at ${at((Date.parse(l.ts) - Date.parse(T(0))) / 1000)}, ${how}`);
    if (head) assert.equal(chatState(states.at(-1)), head, `the head after ${l.kind}`);
  }
});
test('a done card offers Undo until the feed says what became of its run, then says that; the card of another project with the same line number does not', async () => {
  const card = { ts: T(1), kind: 'done', title: 'RUN-7 queued', lines: ['QUEUED RUN-7 lane x position 1'], undo: { verb: 'stop', run: 'RUN-7' } }, drawn = [], h = mk([card], { added: (li, e, again) => { if (again) drawn.push(e.key); } });
  const row = () => { const li = rows(h.ol).find(c => c.dataset.key === 'c0'); return [/data-act="undo"/.test(li.innerHTML), li.innerHTML.replace(/<[^>]+>/g, '').includes('RUN-7 started as RUN-9')]; }, ran = { key: 'rRUN-9', ts: T(5), cat: 'run', kind: 'run-start', run: 'RUN-9' };
  await h.view.open('p'); h.view.side([], {}); assert.deepEqual(row(), [true, false], 'queued');
  h.view.side([ran], { 0: 'RUN-7 started as RUN-9' }); assert.deepEqual(row(), [false, true], 'started'); assert.deepEqual(drawn, ['c0']);
  h.view.side([ran], { 0: 'RUN-7 started as RUN-9' }); assert.deepEqual(drawn, ['c0'], 'the same words draw nothing');
  await h.view.open('q'); assert.deepEqual([row(), rows(h.ol).map(li => li.dataset.key)], [[true, false], ['c0']], 'the other project: nothing of the first one\'s feed, its runs neither');
});
test('S10b (v) a failed turn line (not interrupted) and a stop at exit read once; an interrupted turn, an ok turn and an idle stop none', async () => {
  for (const [l, n] of [[{ kind: 'turn', ok: false }, 1], [{ kind: 'turn', ok: false, subtype: 'interrupted' }, 0], [{ kind: 'turn', ok: true }, 0], [{ kind: 'stop', why: 'exit', code: 1 }, 1], [{ kind: 'stop', why: 'idle', code: 0 }, 0]]) {
    const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: true, running: true });
    r.line(l); assert.equal(r.reads.length, n, JSON.stringify(l)); r.land(); assert.equal(r.reads.length, n, `${JSON.stringify(l)}: its answer asks no more`);
  }
});
test('S10b (w) a read is out when a takeover\'s segment line comes: none beside it, asked again once as it lands', async () => {
  const r = roll(TRUTH); await r.h.view.open('p'); r.h.view.status({ busy: true, running: true });
  r.line({ kind: 'turn', ok: false }); assert.equal(r.reads.length, 1, 'the failed turn: a read out');
  r.line({ kind: 'segment', n: 2, why: 'takeover' }); assert.equal(r.reads.length, 1, 'none beside the one out');
  r.land(); assert.equal(r.reads.length, 2, 'asked again as it lands'); r.land(); assert.equal(r.reads.length, 2, 'once');
});
// CI-49044869201 (RM-b-115): a send made before the first tail answered was painted into the list open() then swapped out, and nothing
// painted it again. open() says when the fresh list is in (o.opened), so the page paints its outbox there; an open a later one overtook does not
test('CI-49044869201 (a) open calls opened once, with the fresh list holding the tail in the root; an overtaken open does not call it', async () => {
  const held = [], seen = []; let h = null;
  h = mk(LINES, { get: () => new Promise(ok => held.push(ok)), opened: (...a) => seen.push({ a, ol: h.ol, keys: rows(h.ol).map(r => r.dataset.key) }) });
  const old = h.ol, one = h.view.open('p'); await null; assert.equal(seen.length, 0, 'the tail out: not yet');
  const two = h.view.open('p'); await null; const tail = n => held[n]({ project: 'p', cursor: 0, count: LINES.length, lines: LINES });
  tail(1); await two; tail(0); await one;
  assert.equal(seen.length, 1, 'once: the second open\'s, the first was overtaken'); assert.deepEqual(seen[0].a, [], 'no argument');
  assert.notEqual(seen[0].ol, old, 'the fresh list'); assert.equal(seen[0].ol, h.ol, 'the one in the root'); assert.ok(seen[0].keys.includes('c1'), `the tail's rows: ${seen[0].keys}`);
});
