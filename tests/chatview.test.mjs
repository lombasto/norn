// controller-window L3 (PLAN 3.2 "Page", 6 L3): the conversation component draws the stream by adding - a thread line is one row, a text piece
// goes into one text node at most once a frame, a tool is a row that runs and then closes with its duration, and each turn records the ms from
// Enter to its first painted character. Node render tests on a small fake DOM: the component uses only createElement / createTextNode /
// insertBefore / innerHTML of a row, so the fake below is all of the DOM it needs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatView } from '../engine/dash/chatview.mjs';

class Text { constructor(d, w) { this._d = String(d); this.w = w; this.parentNode = null; } get data() { return this._d; } set data(v) { this._d = String(v); this.w.n++; } appendData(s) { this._d += s; this.w.n++; } get textContent() { return this._d; } }
class El {
  constructor(tag, w) { this.tagName = tag.toUpperCase(); this.w = w; this.children = []; this.parentNode = null; this.dataset = {}; this.attrs = {}; this.className = ''; this.hidden = false; this.id = ''; this._html = ''; this.on = {}; this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; }
  get classList() { const el = this, has = () => el.className.split(/\s+/).filter(Boolean); return { contains: c => has().includes(c), add: c => { if (!has().includes(c)) el.className = [...has(), c].join(' '); }, remove: c => { el.className = has().filter(x => x !== c).join(' '); }, toggle: (c, on) => (on ?? !has().includes(c)) ? el.classList.add(c) : el.classList.remove(c) }; }
  set innerHTML(h) { this._html = String(h); for (const c of this.children) c.parentNode = null; this.children = []; }
  get innerHTML() { return this._html + this.children.map(c => c instanceof Text ? c.data : c.innerHTML).join(''); }
  get textContent() { return this.innerHTML; }
  get firstChild() { return this.children[0] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { this.on[k] = fn; }
  appendChild(c) { return this.insertBefore(c, null); }
  insertBefore(c, ref) { c.parentNode?.children.splice(c.parentNode.children.indexOf(c), 1); const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); c.parentNode = this; return c; }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
}
const fakeDoc = () => { const w = { n: 0, texts: 0 }; return { w, createElement: t => new El(t, w), createTextNode: d => { w.texts++; return new Text(d, w); } }; };

const T = s => new Date(Date.parse('2026-12-07T10:00:00.000Z') + s * 1000).toISOString();
const LINES = [{ ts: T(0), kind: 'segment', n: 1, why: 'first' }, { ts: T(1), kind: 'owner', text: 'hello' }, { ts: T(2), kind: 'text', text: 'hi there' }, { ts: T(3), kind: 'turn', ok: true }];
// a view over a fake page: get answers the tail from `lines`; frames run only when the test says (frame()); now() is the test's clock
function mk(lines = LINES) {
  const doc = fakeDoc(), gets = [], frames = []; let clock = 1000;
  const view = createChatView({ doc, get: async u => { gets.push(u); return { project: 'p', cursor: 0, count: lines.length, lines }; }, frame: fn => frames.push(fn), now: () => clock, every: () => 0 });
  const ol = view.root.children.find(c => c.tagName === 'OL');
  return { view, doc, gets, ol, frame: () => { const f = frames.splice(0); for (const fn of f) fn(); return f.length; }, at: t => { clock = t; } };
}
const rows = ol => ol.children.filter(c => c.dataset?.key);

test('L3 a line adds exactly one row and fetches nothing', async () => {
  const { view, gets, ol } = mk();
  await view.open('p');
  assert.equal(gets.length, 1, 'the first load reads the tail once'); assert.match(gets[0], /^\/api\/chat\/tail\?project=p&n=80$/);
  const n = ol.children.length, k = rows(ol).length;
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'next one' } });
  assert.equal(ol.children.length, n + 1, 'one row more'); assert.equal(rows(ol).length, k + 1);
  assert.equal(rows(ol).at(-1).dataset.key, 'c4'); assert.match(rows(ol).at(-1).innerHTML, /next one/);
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'owner', text: 'next one' } });
  view.event({ project: 'p', i: 1, line: LINES[1] });
  assert.equal(rows(ol).length, k + 1, 'a line the view has already is not drawn twice');
  view.event({ project: 'other', i: 5, line: { ts: T(9), kind: 'owner', text: 'not mine' } });
  assert.equal(rows(ol).length, k + 1, 'another project\'s line is not this view\'s');
  assert.equal(gets.length, 1, 'no read for a line: not the tail, not /api/home');
});

test('L3 80 pieces are written into one text node', async () => {
  const { view, doc, ol, frame } = mk();
  await view.open('p');
  const texts = doc.w.texts, writes = doc.w.n;
  for (let i = 0; i < 40; i++) view.event({ project: 'p', live: { kind: 'piece', text: `w${i} ` } });
  assert.equal(doc.w.n, writes, 'nothing is written before the frame');
  frame();
  for (let i = 40; i < 80; i++) view.event({ project: 'p', live: { kind: 'piece', text: `w${i} ` } });
  frame(); frame();
  assert.equal(doc.w.texts - texts, 1, 'one text node for the whole answer');
  assert.equal(doc.w.n - writes, 2, 'one write per frame that had pieces, none for an empty frame');
  const live = ol.children.find(c => c.classList.contains('ev-stream'));
  assert.ok(live, 'the answer being written is a row of its own');
  assert.equal(live.innerHTML.match(/w\d+ /g).length, 80); assert.match(live.innerHTML, /w0 w1 [^]*w79 $/);
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'text', text: 'w0 w1 ... w79' } });
  assert.ok(!ol.children.some(c => c.classList.contains('ev-stream')), 'the whole block takes the written row\'s place');
  assert.equal(rows(ol).at(-1).dataset.key, 'c4');
});

test('L3 a tool start draws a running row and its result closes it with the duration', async () => {
  const { view, ol, frame } = mk();
  await view.open('p');
  const k = rows(ol).length;
  view.event({ project: 'p', live: { kind: 'tool_start', id: 'tu1', name: 'mcp__norn__norn_status' } });
  frame();
  let r = ol.children.find(c => c.classList.contains('ev-tool'));
  assert.ok(r, 'a tool row'); assert.ok(r.classList.contains('running'), 'it runs'); assert.match(r.innerHTML, /norn_status/); assert.match(r.innerHTML, /class="tclock"/, 'with a clock');
  view.event({ project: 'p', i: 4, line: { ts: T(9), kind: 'tool', id: 'tu1', name: 'Read', input: { file_path: 'engine/dash/home.mjs' } } });
  assert.equal(ol.children.filter(c => c.classList.contains('ev-tool')).length, 1, 'the whole tool line is the same row, not a second one');
  r = ol.children.find(c => c.classList.contains('ev-tool')); assert.match(r.innerHTML, /engine\/dash\/home\.mjs/, 'its short argument');
  view.event({ project: 'p', live: { kind: 'tool_done', id: 'tu1', name: 'Read', ms: 1234, is_error: false } });
  r = ol.children.find(c => c.classList.contains('ev-tool'));
  assert.ok(!r.classList.contains('running'), 'it ends'); assert.match(r.innerHTML, /✓/); assert.match(r.innerHTML, /1\.2 s/);
  view.event({ project: 'p', i: 5, line: { ts: T(11), kind: 'result', id: 'tu1', text: 'ok', is_error: false } });
  assert.match(ol.children.find(c => c.classList.contains('ev-tool')).innerHTML, /1\.2 s/, 'the result line keeps the measured duration');
  assert.equal(rows(ol).length, k + 1);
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
