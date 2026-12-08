// controller-window W1 (PLAN 3.5, 6 W1): the controller window on a desktop - mounted once outside the page area, minimized / floating /
// docked / maximized, its mode and place kept per device. Node tests of its state rules on a small fake DOM: the window builds its own
// few elements (createElement, appendChild, classList, style, dataset, listeners), so the fake below is all of the DOM it touches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createWindow, layout, barParts, DOCK_W, DOCK_MIN, KEY } from '../engine/dash/cwindow.mjs';

const DASH = path.join(import.meta.dirname, '..', 'engine', 'dash');
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.dataset = {}; this.attrs = {}; this.className = ''; this.hidden = false; this.id = ''; this.on = {}; this.value = ''; this.scrollTop = 0; this.title = '';
    this._text = ''; const props = {}; this.style = Object.assign(props, { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: k => props[k] ?? '' }); }
  get classList() { const el = this, has = () => el.className.split(/\s+/).filter(Boolean); return { contains: c => has().includes(c), add: c => { if (!has().includes(c)) el.className = [...has(), c].join(' '); }, remove: c => { el.className = has().filter(x => x !== c).join(' '); }, toggle: (c, on) => ((on ?? !has().includes(c)) ? el.classList.add(c) : el.classList.remove(c)) }; }
  set textContent(t) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = String(t); }
  get textContent() { return this._text + this.children.map(c => (c.hidden ? '' : c.textContent)).join(' '); }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { (this.on[k] ??= []).push(fn); }
  fire(k, e = {}) { const ev = { target: this, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...e }; for (let n = this; n; n = n.parentNode) for (const fn of n.on[k] ?? []) { ev.currentTarget = n; fn.call(n, ev); } return ev; }
  appendChild(c) { c.parentNode?.children.splice(c.parentNode.children.indexOf(c), 1); this.children.push(c); c.parentNode = this; return c; }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (sel === 'button' ? n.tagName === 'BUTTON' : false) return n; return null; }
  get offsetWidth() { return parseFloat(this.style.width) || 0; } get offsetHeight() { return parseFloat(this.style.height) || 0; }
  find(fn) { for (const c of this.children) { if (fn(c)) return c; const x = c.find(fn); if (x) return x; } return null; }
}
const fakeDoc = () => { const doc = { createElement: t => new El(t), documentElement: new El('html'), body: new El('body'), activeElement: null }; doc.documentElement.appendChild(doc.body); return doc; };
const fakeWin = (w = 1440, h = 900) => ({ innerWidth: w, innerHeight: h, on: {}, addEventListener(k, fn) { (this.on[k] ??= []).push(fn); }, resize(w2, h2) { this.innerWidth = w2; this.innerHeight = h2 ?? this.innerHeight; for (const fn of this.on.resize ?? []) fn(); } });
const memStore = () => { const m = new Map(); return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); } }; };
function mk({ w = 1440, h = 900, store = memStore(), last = () => '', clock = { t: 0 } } = {}) {
  const doc = fakeDoc(), win = fakeWin(w, h), chat = doc.createElement('div'), stops = [];
  chat.className = 'hscroll chatview'; chat.id = 'thread'; chat.scrollHeight = 2000; chat.clientHeight = 500;
  const cw = createWindow({ doc, win, store, chat, last, stop: () => stops.push(1), now: () => clock.t, every: () => 0, clear: () => {}, top: () => 100 });
  cw.project('norn');
  return { doc, win, store, chat, cw, stops, clock, dock: () => doc.documentElement.style.getPropertyValue('--cw-dock') };
}
const btn = (cw, m) => cw.el.find(c => c.dataset.cw === m);

test('W1 docking narrows the page by 460 px; under 1,100 px it floats', () => {
  const h = mk();
  assert.equal(DOCK_W, 460); assert.equal(DOCK_MIN, 1100);
  h.cw.page('lanes'); btn(h.cw, 'docked').fire('click');
  assert.equal(h.cw.el.dataset.mode, 'docked'); assert.equal(h.dock(), '460px', 'the page gets narrower by the column'); assert.ok(h.doc.documentElement.classList.contains('cw-docked'), 'and its header wraps (its media queries read the viewport)');
  h.win.resize(1000);
  assert.equal(h.cw.el.dataset.mode, 'floating', 'under 1,100 px a docked window floats'); assert.equal(h.dock(), '0px', 'and the page has its width back'); assert.ok(!h.doc.documentElement.classList.contains('cw-docked'));
  assert.equal(h.cw.mode, 'docked', 'the choice stays docked: wide again, it docks again');
  h.win.resize(1440); assert.equal(h.cw.el.dataset.mode, 'docked'); assert.equal(h.dock(), '460px');
  for (const m of ['floating', 'maximized', 'minimized']) { btn(h.cw, m).fire('click'); assert.equal(h.dock(), '0px', `${m} does not narrow the page`); }
  assert.deepEqual(layout({ mode: 'docked', w: 452, h: 640 }, 1099, 900).mode, 'floating'); assert.equal(layout({ mode: 'docked', w: 452, h: 640 }, 1100, 900).dock, 460);
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8');
  assert.match(css, /body\s*\{[^}]*margin-right:\s*var\(--cw-dock/, 'the dock width is the page body\'s right margin');
});

test('W1 a page change keeps the window\'s element (same node)', () => {
  const h = mk(); h.cw.page('lanes'); btn(h.cw, 'floating').fire('click');
  const el = h.cw.el, box = h.cw.box;
  assert.equal(el.parentNode, h.doc.body, 'mounted on the body, outside the page area');
  assert.ok(el.contains(h.chat), 'it hosts the conversation');
  box.value = 'a draft in the box'; h.chat.scrollTop = 420; h.chat.fire('scroll');
  for (const tab of ['runs', 'roadmap', 'settings', 'lanes']) h.cw.page(tab);
  h.cw.project(null); assert.equal(el.hidden, true, 'no project (all projects): no chat, no window'); h.cw.project('norn'); assert.equal(el.hidden, false);
  assert.equal(h.cw.el, el); assert.equal(h.cw.box, box); assert.equal(h.doc.body.children.filter(c => c === el).length, 1, 'one window, never built again');
  assert.equal(box.value, 'a draft in the box', 'the draft stays'); assert.equal(h.chat.scrollTop, 420, 'and the scroll place');
  h.cw.page('controller');
  assert.equal(el.hidden, true, 'on the Controller page the page is the conversation: the window stands aside');
  const slot = h.doc.createElement('div'); h.doc.body.appendChild(slot); slot.appendChild(h.chat); h.chat.scrollTop = 0;   // the page's chatMount takes the root
  h.cw.page('lanes');
  assert.equal(el.hidden, false); assert.ok(el.contains(h.chat), 'the same conversation node comes back'); assert.equal(h.chat.scrollTop, 420, 'at its place');
  assert.equal(h.cw.el, el); assert.equal(box.value, 'a draft in the box');
});

test('W1 the minimized bar shows the state, the last line and the count', () => {
  const clock = { t: 13_000 }, h = mk({ clock, last: () => 'first line\nthe last line of the answer\n' });
  h.cw.page('lanes'); h.cw.project('norn');
  assert.equal(h.cw.el.dataset.mode, 'minimized', 'a first visit starts minimized');
  h.cw.status({ busy: true, doing: 'writing', since: 1_000 }); h.cw.count(3);
  const bar = h.cw.bar;
  assert.equal(bar.hidden, false); assert.equal(h.cw.el.find(c => c.classList.contains('cw-head')).hidden, true, 'minimized: the bar only');
  assert.match(bar.textContent, /norn/); assert.match(bar.textContent, /writing · 0:12/, 'what it does now, with a clock');
  assert.match(bar.textContent, /the last line of the answer/); assert.doesNotMatch(bar.textContent, /first line/, 'its last line only');
  assert.equal(bar.find(c => c.classList.contains('cw-count')).textContent, '3', 'what needs him');
  h.cw.status({ busy: false }); h.cw.count(0);
  assert.match(bar.textContent, /idle/); assert.equal(bar.find(c => c.classList.contains('cw-count')).hidden, true, 'no count at 0');
  assert.deepEqual(barParts({ st: { busy: true, doing: 'running Bash', since: 0 }, last: 'x', count: 2, now: 75_000 }), { state: 'running Bash · 1:15', last: 'x', count: '2' });
  bar.fire('click'); assert.equal(h.cw.el.dataset.mode, 'floating', 'the bar opens the window as it was last open');
});

test('W1 a reload restores mode and place', () => {
  const store = memStore(), a = mk({ store });
  a.cw.page('lanes'); btn(a.cw, 'floating').fire('click'); a.cw.move(120, 80); a.cw.size(500, 600);
  const b = mk({ store }); b.cw.page('lanes');
  assert.equal(b.cw.el.dataset.mode, 'floating'); assert.equal(b.cw.el.style.left, '120px'); assert.equal(b.cw.el.style.top, '80px');
  assert.equal(b.cw.el.style.width, '500px'); assert.equal(b.cw.el.style.height, '600px');
  btn(b.cw, 'docked').fire('click'); btn(b.cw, 'minimized').fire('click');
  const c = mk({ store }); c.cw.page('lanes');
  assert.equal(c.cw.el.dataset.mode, 'minimized'); c.cw.bar.fire('click'); assert.equal(c.cw.el.dataset.mode, 'docked', 'and the mode it opens to');
  assert.deepEqual(JSON.parse(store.m.get(KEY)), { mode: 'docked', open: 'docked', x: 120, y: 80, w: 500, h: 600 });
  // the place is kept on the screen: a smaller window brings it back in
  const d = mk({ store, w: 1200, h: 500 }); btn(d.cw, 'floating').fire('click'); d.cw.page('lanes');
  assert.equal(d.cw.el.style.height, '484px'); assert.equal(d.cw.el.style.top, '16px');
  // no storage (private mode, a full quota): the window works, nothing kept
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }, e = mk({ store: bad });
  e.cw.page('lanes'); btn(e.cw, 'docked').fire('click'); assert.equal(e.cw.el.dataset.mode, 'docked');
});

test('W1 Esc stops a running turn when the box has the focus, else it minimizes', () => {
  const h = mk(); h.cw.page('lanes'); btn(h.cw, 'floating').fire('click');
  h.cw.status({ busy: true, doing: 'writing', since: 0 });
  const ev = h.cw.box.fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1, 'a running turn: Esc in the box stops it'); assert.equal(h.cw.el.dataset.mode, 'floating'); assert.ok(ev.prevented);
  h.cw.status({ busy: false }); h.cw.box.fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1); assert.equal(h.cw.el.dataset.mode, 'minimized', 'nothing running: Esc minimizes');
  btn(h.cw, 'maximized').fire('click'); h.cw.status({ busy: true, since: 0 }); btn(h.cw, 'docked').fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1, 'focus elsewhere in the window: no stop'); assert.equal(h.cw.el.dataset.mode, 'minimized');
});

test('W1 the window follows the header\'s project; its sheet uses Norn\'s colour variables only', () => {
  const h = mk(); h.cw.page('lanes'); h.cw.project('norn'); btn(h.cw, 'floating').fire('click');
  assert.match(h.cw.el.find(c => c.classList.contains('cw-head')).textContent, /norn/);
  h.cw.project('sappers'); assert.match(h.cw.el.find(c => c.classList.contains('cw-head')).textContent, /sappers/); assert.match(h.cw.bar.textContent, /sappers/);
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const d of css.split(/[;{}]/)) assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|color-mix\(|opacity\s*:\s*0?\./.test(d), `a colour literal or a fade: ${d.trim()}`);
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /<link rel="stylesheet" href="\/css\/cwindow\.css">[^]*<link rel="stylesheet" href="\/norn\/norn\.css">/, 'linked before the Norn look');
});

test('W1 a phone shows no window (W2 is its form); a page paint reads no layout and writes the root only on a change (CI RUN-b-2416: held paint 151 ms)', () => {
  const h = mk({ w: 390, h: 844 }); h.cw.page('lanes');
  for (const m of ['minimized', 'floating', 'docked', 'maximized']) { h.cw.set(m); assert.equal(h.cw.el.hidden, true, `390 px, ${m}: no window over the page`); assert.equal(h.dock(), '0px'); }
  h.win.resize(1440); assert.equal(h.cw.el.hidden, false, 'a desktop width shows it again'); assert.equal(h.cw.el.dataset.mode, 'maximized');
  h.win.resize(390); assert.equal(h.cw.el.hidden, true);
  let tops = 0, writes = 0; const doc = fakeDoc(), win = fakeWin(), chat = doc.createElement('div'), set = doc.documentElement.style.setProperty;
  doc.documentElement.style.setProperty = (k, v) => { writes++; set(k, v); };
  const cw = createWindow({ doc, win, store: memStore(), chat, every: () => 0, clear: () => {}, top: () => { tops++; return 100; } });
  cw.project('norn'); cw.set('floating'); const w0 = writes;
  for (const tab of ['lanes', 'inbox', 'lanes', 'runs']) { cw.page(tab); cw.project('norn'); }
  assert.equal(tops, 0, 'top() (a layout read) only for a maximized window'); assert.equal(writes, w0, 'no root write while nothing changed: a root custom property restyles the page');
  cw.set('maximized'); assert.equal(tops, 1); assert.equal(doc.documentElement.style.getPropertyValue('--cw-top'), '100px');
});
