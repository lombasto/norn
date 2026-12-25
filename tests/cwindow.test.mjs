// controller-window W1 + W2 (PLAN 3.5, 6 W1 W2): the controller window on a desktop and its phone form - mounted once outside the page area, minimized / floating /
// docked / maximized, its mode and place kept per device. Node tests of its state rules on a small fake DOM: the window builds its own
// few elements (createElement, appendChild, classList, style, dataset, listeners), so the fake below is all of the DOM it touches.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createWindow, layout, barParts, questionOf, DOCK_W, DOCK_MIN, KEY, PANEL_W, FEED_KEYS } from '../engine/dash/cwindow.mjs';
import { chatHead, slashMenu } from '../engine/dash/home.mjs';
import { createChatView } from '../engine/dash/chatview.mjs';
import { icon } from '../engine/dash/icons.mjs';
import { pageActions } from '../engine/dash/shell.mjs';

const DASH = path.join(import.meta.dirname, '..', 'engine', 'dash');
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.dataset = {}; this.attrs = {}; this.className = ''; this.hidden = false; this.id = ''; this.on = {}; this.value = ''; this.scrollTop = 0; this.title = '';
    this._text = ''; const props = {}; this.style = Object.assign(props, { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: k => props[k] ?? '' }); }
  get classList() { const el = this, has = () => el.className.split(/\s+/).filter(Boolean); return { contains: c => has().includes(c), add: c => { if (!has().includes(c)) el.className = [...has(), c].join(' '); }, remove: c => { el.className = has().filter(x => x !== c).join(' '); }, toggle: (c, on) => ((on ?? !has().includes(c)) ? el.classList.add(c) : el.classList.remove(c)) }; }
  set textContent(t) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = String(t); }
  get textContent() { return this._text + this.children.map(c => (c.hidden ? '' : c.textContent)).join(' '); }
  setAttribute(k, v) { this.attrs[k] = String(v); } removeAttribute(k) { delete this.attrs[k]; } getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn) { (this.on[k] ??= []).push(fn); }
  fire(k, e = {}) { const ev = { target: this, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...e }; for (let n = this; n; n = n.parentNode) for (const fn of n.on[k] ?? []) { ev.currentTarget = n; fn.call(n, ev); } return ev; }
  appendChild(c) { c.parentNode?.children.splice(c.parentNode.children.indexOf(c), 1); this.children.push(c); c.parentNode = this; return c; }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (sel.split(',').some(t => n.tagName === t.trim().toUpperCase())) return n; return null; }
  get offsetWidth() { return parseFloat(this.style.width) || 0; } get offsetHeight() { return parseFloat(this.style.height) || 0; }
  find(fn) { for (const c of this.children) { if (fn(c)) return c; const x = c.find(fn); if (x) return x; } return null; }
  // B9: the few calls of the conversation view (chatview.mjs) that hosts the window's chat; a template's content is its first tag, empty
  insertBefore(c, ref) { this.appendChild(c); const i = ref ? this.children.indexOf(ref) : -1; if (i >= 0) this.children.splice(i, 0, this.children.pop()); return c; }
  replaceWith(n) { const p = this.parentNode; if (p) { p.insertBefore(n, this); this.remove(); } }
  get firstChild() { return this.children[0] ?? null; }
  get content() { const m = /<([a-z]+)([^>]*)>/.exec(this.innerHTML ?? ''), e = m && new El(m[1]); if (e) { e.className = /class="([^"]*)"/.exec(m[2])?.[1] ?? ''; e.id = /id="([^"]*)"/.exec(m[2])?.[1] ?? ''; } return { firstElementChild: e }; }
}
const fakeDoc = () => { const doc = { createElement: t => new El(t), documentElement: new El('html'), body: new El('body'), activeElement: null }; doc.documentElement.appendChild(doc.body); return doc; };
const fakeWin = (w = 1440, h = 900) => ({ innerWidth: w, innerHeight: h, on: {}, addEventListener(k, fn) { (this.on[k] ??= []).push(fn); },
  visualViewport: { height: h, offsetTop: 0, scale: 1, on: {}, addEventListener(k, fn) { (this.on[k] ??= []).push(fn); } }, resize(w2, h2) { this.innerWidth = w2; this.innerHeight = h2 ?? this.innerHeight; for (const fn of this.on.resize ?? []) fn(); } });
const memStore = () => { const m = new Map(); return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); } }; };
// B9: the window's chat is a conversation view's root (index.html's hand-over), and the view owns the scroll place the window asks it for;
// tail: the thread the view reads when the window opens its project (then the window's open re-points the view, as index.html's does)
function mk({ w = 1440, h = 900, store = memStore(), last = () => '', lastAt, clock = { t: 0 }, inbox, home, view, menu, open, top = () => 100, tail = [] } = {}) {
  const doc = fakeDoc(), win = fakeWin(w, h), stops = [];
  const cv = createChatView({ doc, get: async () => ({ project: 'norn', cursor: 0, count: tail.length, lines: tail }), frame: () => {}, now: () => clock.t, every: () => 0, clear: () => {}, watch: () => ({ observe() {}, unobserve() {} }) }), chat = cv.root;
  chat.scrollHeight = 2000; chat.clientHeight = 500;
  const cw = createWindow({ doc, win, store, chat, last, lastAt, stop: () => stops.push(1), now: () => clock.t, every: () => 0, clear: () => {}, top: () => top(doc), inbox, home, view: view ?? cv, menu, open: open ?? (tail.length ? p => cv.open(p) : undefined), later: fn => fn() });
  cw.project('norn');
  return { doc, win, store, chat, cw, cv, stops, clock, dock: () => doc.documentElement.style.getPropertyValue('--cw-dock') };
}
const btn = (cw, m) => cw.el.find(c => c.dataset.cw === m);

test('W1 docking narrows the page by 460 px; under 1,100 px it floats', () => {
  const h = mk();
  assert.equal(DOCK_W, 460); assert.equal(DOCK_MIN, 1100);
  btn(h.cw, 'docked').fire('click');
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
  const h = mk(); btn(h.cw, 'floating').fire('click');
  const el = h.cw.el, box = h.cw.box;
  assert.equal(el.parentNode, h.doc.body, 'mounted on the body, outside the page area');
  assert.ok(el.contains(h.chat), 'it hosts the conversation');
  box.value = 'a draft in the box'; h.chat.scrollTop = 420; h.chat.fire('scroll');
  h.cw.project(null); assert.equal(el.hidden, true, 'no project (all projects): no chat, no window'); h.cw.project('norn'); assert.equal(el.hidden, false);
  assert.equal(h.cw.el, el); assert.equal(h.cw.box, box); assert.equal(h.doc.body.children.filter(c => c === el).length, 1, 'one window, never built again');
  assert.equal(box.value, 'a draft in the box', 'the draft stays'); assert.equal(h.chat.scrollTop, 420, 'and the scroll place');
});

test('W1 the minimized bar shows the state, the last line and the count', () => {
  const clock = { t: 13_000 }, h = mk({ clock, last: () => 'first line\nthe last line of the answer\n' });
  h.cw.project('norn');
  assert.equal(h.cw.el.dataset.mode, 'docked', 'a first visit on a desktop starts docked (X2c, Q-a-150)'); h.cw.set('minimized');
  h.cw.status({ busy: true, doing: 'writing', since: 1_000 }); h.cw.count(3);
  const bar = h.cw.bar;
  assert.equal(bar.hidden, false); assert.equal(h.cw.el.find(c => c.classList.contains('cw-head')).hidden, true, 'minimized: the bar only');
  assert.match(bar.textContent, /norn/); assert.match(bar.textContent, /writing · 0:12/, 'what it does now, with a clock');
  assert.match(bar.textContent, /the last line of the answer/); assert.doesNotMatch(bar.textContent, /first line/, 'its last line only');
  assert.match(bar.find(c => c.classList.contains('cw-count')).innerHTML, />3$/, 'what needs him');
  h.cw.status({ busy: false }); h.cw.count(0);
  assert.match(bar.textContent, /idle/); assert.equal(bar.find(c => c.classList.contains('cw-count')).hidden, true, 'no count at 0');
  assert.deepEqual(barParts({ st: { busy: true, doing: 'running Bash', since: 0 }, last: 'x', count: 2, now: 75_000 }), { state: 'running Bash · 1:15', last: 'x', count: '2' });
  bar.fire('click'); assert.equal(h.cw.el.dataset.mode, 'docked', 'the bar opens the window as it was last open');
});

// 24 December: "Nothing needs you now." of three days before stood in the bar beside the bell with 2: nothing said how old the words were
test('W1 the bar says when its last words were said, by the day too once that is over; words being written have no time', () => {
  const said = new Date(2026, 11, 21, 8, 45), at = h => new Date(2026, 11, h > 23 ? 24 : 21, h % 24).getTime(), of = (now, ts) => barParts({ last: 'a\nNothing needs you now.', at: ts, now }).last;
  assert.deepEqual([of(at(9), said.toISOString()), of(at(34), said.toISOString()), of(at(9), null)], ['08:45 · Nothing needs you now.', '12-21 08:45 · Nothing needs you now.', 'Nothing needs you now.']);
  assert.equal(barParts({ last: '', at: said.toISOString(), now: at(9) }).last, '', 'no words, no time');
  const h = mk({ clock: { t: at(34) }, last: () => 'Nothing needs you now.', lastAt: () => said.toISOString() }); h.cw.set('minimized');
  assert.match(h.cw.bar.textContent, /12-21 08:45 · Nothing needs you now\./);
});

// cw-looks B1 (RM-b-99, LOOK F1 F2 F3 F8 F13 F20): the head and the bar drawn with icons.mjs. The four places and "..." are icons alone
// with a title and an aria-label (the picture script and the tests find them by data-cw / data-cwp); the head never leaves the window:
// under 560 px of placed width (data-narrow, from the box the window places, never read from layout) the words give way
test('B1 the four places and "..." are icons with their names; the Inbox button is the tray and the count', () => {
  const h = mk(); h.cw.set('floating'); h.cw.count(5);
  for (const [m, name] of [['minimized', 'min'], ['floating', 'float'], ['docked', 'dock'], ['maximized', 'max']]) {
    const b = btn(h.cw, m);
    assert.equal(b.innerHTML, icon(name), `${m}: the ${name} icon`); assert.equal(b.textContent, '', `${m}: no text`);
    assert.ok(b.title && b.getAttribute('aria-label') === b.title, `${m}: a title and the same aria-label`);
  }
  assert.equal(btn(h.cw, 'floating').getAttribute('aria-pressed'), 'true', 'the place it is in is pressed');
  const more = h.cw.el.find(c => c.dataset.cwp === 'more');
  assert.ok(more.innerHTML.startsWith(icon('sliders')), '"..." is the sliders'); assert.equal(more.textContent, ''); assert.equal(more.getAttribute('aria-label'), more.title);
  const ib = h.cw.el.find(c => c.dataset.cwp === 'inbox');
  assert.ok(ib.innerHTML.startsWith(icon('inbox')), 'the tray'); assert.match(ib.innerHTML, />5<\/b>$/, 'and the count'); assert.equal(ib.textContent, '');
  assert.equal(ib.getAttribute('aria-label'), 'Inbox, 5 need you'); assert.ok(ib.title);
  h.cw.count(0); assert.equal(ib.getAttribute('aria-label'), 'Inbox', 'no count'); assert.doesNotMatch(ib.innerHTML, /<b/);
  const head = h.cw.el.find(c => c.classList.contains('cw-head'));
  assert.equal(head.children[0].innerHTML, icon('chat', 18), 'the head starts with the chat mark'); assert.ok(head.find(c => c.classList.contains('cw-seg')), 'the places one group');
  assert.equal(head.find(c => c.classList.contains('cw-seg')).getAttribute('role'), 'group');
});

test('B1 the bar: the chat mark first, the bell and number, the open chevron last; the state a dot whose class says busy', () => {
  const clock = { t: 2_000 }, h = mk({ clock, last: () => 'the last line' }); h.cw.set('minimized'); h.cw.count(5);
  const kids = h.cw.bar.children;
  assert.equal(kids[0].innerHTML, icon('chat', 18), 'the chat mark first'); assert.equal(kids.at(-1).innerHTML, icon('up'), 'the open chevron last');
  const need = h.cw.bar.find(c => c.classList.contains('cw-count'));
  assert.equal(need.innerHTML, `${icon('bell', 14)}5`, 'the bell + the number'); assert.equal(need.title, '5 need you'); assert.equal(need.hidden, false);
  const dotOf = x => x.find(c => c.classList.contains('cw-dot')), hs = () => h.cw.el.find(c => c.classList.contains('cw-head')).find(c => c.classList.contains('cw-state'));
  assert.ok(dotOf(h.cw.bar), 'the bar\'s state has a dot'); assert.equal(dotOf(h.cw.bar).classList.contains('busy'), false);
  h.cw.status({ busy: true, doing: 'running Bash', since: 0 });
  assert.equal(dotOf(h.cw.bar).classList.contains('busy'), true, 'busy: the dot says so'); assert.equal(dotOf(hs()).classList.contains('busy'), true, 'the head\'s too');
  assert.equal(hs().title, 'running Bash · 0:02', 'the words in the title'); assert.equal(hs().dataset.clock, '0:02', 'the clock for a narrow head');
  h.cw.status({ busy: false }); assert.equal(hs().dataset.clock, '', 'no clock while idle');
});

test('B1 data-narrow from the placed width (under 560 px), never read from layout', () => {
  const h = mk(); let reads = 0;
  for (const k of ['offsetWidth', 'clientWidth', 'getBoundingClientRect']) Object.defineProperty(h.cw.el, k, { get() { reads++; return 0; } });
  const at = m => { h.cw.set(m); return [h.cw.el.dataset.narrow, h.cw.el.dataset.wide]; };
  assert.deepEqual(at('floating'), ['true', 'false'], 'floating 452 px'); assert.deepEqual(at('docked'), ['true', 'false'], 'docked 460 px');
  assert.deepEqual(at('maximized'), ['false', 'true'], 'maximized 1440 px');
  h.cw.set('floating'); h.cw.el.find(c => c.dataset.cwp === 'inbox').fire('click'); assert.deepEqual([h.cw.el.dataset.narrow, h.cw.el.dataset.wide], ['false', 'true'], 'floating with the panel: 960 px');
  h.cw.el.find(c => c.dataset.cwp === 'inbox').fire('click'); h.cw.size(620, 640); assert.deepEqual([h.cw.el.dataset.narrow, h.cw.el.dataset.wide], ['false', 'false'], 'floating 620 px');
  assert.equal(reads, 0, 'no layout read');
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.cw\[data-narrow=true\] \.cw-name/, 'the name only from 560 px'); assert.match(css, /\.cw\[data-wide=true\]/, 'the words beside "..." and Inbox from 700 px');
  const norn = fs.readFileSync(path.join(DASH, 'norn', 'norn.css'), 'utf8');
  assert.match(norn, /:root\.norn\.motion \.cw-dot\.busy\s*\{[^}]*animation/, 'the dot pulses only under motion'); assert.doesNotMatch(css, /animation/, 'no animation in the window\'s sheet');
});

test('W1 a reload restores mode and place', () => {
  const store = memStore(), a = mk({ store });
  btn(a.cw, 'floating').fire('click'); a.cw.move(120, 80); a.cw.size(500, 600);
  const b = mk({ store });
  assert.equal(b.cw.el.dataset.mode, 'floating'); assert.equal(b.cw.el.style.left, '120px'); assert.equal(b.cw.el.style.top, '80px');
  assert.equal(b.cw.el.style.width, '500px'); assert.equal(b.cw.el.style.height, '600px');
  btn(b.cw, 'docked').fire('click'); btn(b.cw, 'minimized').fire('click');
  const c = mk({ store });
  assert.equal(c.cw.el.dataset.mode, 'minimized'); c.cw.bar.fire('click'); assert.equal(c.cw.el.dataset.mode, 'docked', 'and the mode it opens to');
  assert.deepEqual(JSON.parse(store.m.get(KEY)), { pick: null, mode: 'docked', open: 'docked', x: 120, y: 80, w: 500, h: 600, panel: false, filter: 'all' }, 'and whether the inbox panel is open (I1), its filter (X2a) and its project pick (M1b)');
  // the place is kept on the screen: a smaller window brings it back in
  const d = mk({ store, w: 1200, h: 500 }); btn(d.cw, 'floating').fire('click');
  assert.equal(d.cw.el.style.height, '484px'); assert.equal(d.cw.el.style.top, '16px');
  // no storage (private mode, a full quota): the window works, nothing kept
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }, e = mk({ store: bad });
  btn(e.cw, 'docked').fire('click'); assert.equal(e.cw.el.dataset.mode, 'docked');
});

test('W1 Esc stops a running turn when the box has the focus, else it minimizes', () => {
  const h = mk(); btn(h.cw, 'floating').fire('click');
  h.cw.status({ busy: true, doing: 'writing', since: 0 });
  const ev = h.cw.box.fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1, 'a running turn: Esc in the box stops it'); assert.equal(h.cw.el.dataset.mode, 'floating'); assert.ok(ev.prevented);
  h.cw.status({ busy: false }); h.cw.box.fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1); assert.equal(h.cw.el.dataset.mode, 'minimized', 'nothing running: Esc minimizes');
  btn(h.cw, 'maximized').fire('click'); h.cw.status({ busy: true, since: 0 }); btn(h.cw, 'docked').fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1, 'focus elsewhere in the window: no stop'); assert.equal(h.cw.el.dataset.mode, 'minimized');
});

test('W1 the window follows the header\'s project; its sheet uses Norn\'s colour variables only', () => {
  const h = mk(); h.cw.project('norn'); btn(h.cw, 'floating').fire('click');
  assert.match(h.cw.el.find(c => c.classList.contains('cw-head')).textContent, /norn/);
  h.cw.project('sappers'); assert.match(h.cw.el.find(c => c.classList.contains('cw-head')).textContent, /sappers/); assert.match(h.cw.bar.textContent, /sappers/);
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const d of css.split(/[;{}]/)) assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|color-mix\(|opacity\s*:\s*0?\./.test(d), `a colour literal or a fade: ${d.trim()}`);
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /<link rel="stylesheet" href="\/css\/cwindow\.css">[^]*<link rel="stylesheet" href="\/norn\/norn\.css">/, 'linked before the Norn look');
});

// controller-window W3 (PLAN 3.3, 6 W3): writing while it works - the box is never locked; Esc stops the turn, once
test('W3 Esc while busy posts one interrupt', () => {
  const h = mk(); btn(h.cw, 'floating').fire('click');
  h.cw.status({ busy: true, doing: 'writing', since: 0 });
  h.cw.box.fire('keydown', { key: 'Escape' }); h.cw.box.fire('keydown', { key: 'Escape' }); h.cw.box.fire('keydown', { key: 'Escape' });   // a held key repeats
  assert.equal(h.stops.length, 1, 'one interrupt for the running turn'); assert.equal(h.cw.el.dataset.mode, 'floating', 'a second Esc does not minimize the window under him');
  h.cw.status({ busy: true, doing: 'running Read', since: 0 }); h.cw.box.fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1, 'still the same turn');
  h.cw.status({ busy: false }); h.cw.status({ busy: true, doing: 'thinking', since: 5 });
  h.cw.box.fire('keydown', { key: 'Escape' }); assert.equal(h.stops.length, 2, 'the next turn: Esc stops it');
  h.cw.status({ busy: false }); h.cw.box.fire('keydown', { key: 'Escape' }); assert.equal(h.stops.length, 2, 'nothing running: nothing posted (Esc minimizes)');
});

test('W3 a turn never disables Send', () => {
  const h = mk(); btn(h.cw, 'floating').fire('click');
  const send = h.cw.el.find(c => c.dataset.act === 'chat-send'), off = () => [send.disabled, h.cw.box.disabled, h.cw.box.readOnly].some(Boolean);
  for (const st of [{ busy: true, doing: 'thinking', since: 0 }, { busy: true, doing: 'writing', since: 0 }, { busy: true, doing: 'running Bash', since: 0 }, { busy: false }]) {
    h.cw.status(st); assert.equal(off(), false, `${st.doing ?? 'idle'}: the box and Send are open`); }
  h.cw.status({ busy: true, doing: 'writing', since: 0 }); h.cw.box.fire('keydown', { key: 'Escape' });
  assert.equal(off(), false, 'stopping: still open (a message written now waits for the next turn)');
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /btn\.disabled = chatOut\.pending\('chat'\)/, 'the page disables Send only while its own POST is on the way, never for a turn');
  assert.ok(!/\.disabled\s*=[^;\n]*\bbusy\b/.test(html + fs.readFileSync(path.join(DASH, 'cwindow.mjs'), 'utf8') + fs.readFileSync(path.join(DASH, 'chatview.mjs'), 'utf8')), 'nothing disables a control on the busy state');
});

// cw-looks B4 (LOOK F4): the box row says how to stop a turn - while one runs a Stop (the stop icon and its word, red outline) stands left
// of Send, a click is the Esc of the box (one interrupt per turn); idle it is not in the row. Send carries its paper plane
test('B4 while a turn runs the box row has a Stop left of Send; a click stops the turn once; idle it is gone', () => {
  const h = mk(); btn(h.cw, 'floating').fire('click');
  const form = h.cw.box.parentNode, send = form.find(c => c.dataset.act === 'chat-send'), stop = form.find(c => c.classList.contains('stop'));
  assert.ok(send.innerHTML.includes(icon('send')) && /Send$/.test(send.innerHTML), `Send holds the send icon and its word: ${send.innerHTML}`); assert.equal(send.title, 'Send (Enter)');
  assert.ok(stop, 'a Stop in the box row'); assert.equal(stop.hidden, true, 'idle: no Stop');
  h.cw.status({ busy: true, doing: 'writing', since: 0 });
  assert.equal(stop.hidden, false, 'a turn runs: Stop shows'); assert.equal(form.children.indexOf(stop), form.children.indexOf(send) - 1, 'left of Send');
  assert.ok(stop.innerHTML.includes(icon('stop')) && /Stop$/.test(stop.innerHTML), `the stop icon and its word: ${stop.innerHTML}`); assert.equal(stop.title, 'Stop the running turn (Esc)'); assert.equal(stop.type, 'button');
  stop.fire('click'); stop.fire('click'); h.cw.box.fire('keydown', { key: 'Escape' });
  assert.equal(h.stops.length, 1, 'one interrupt for the turn, by click or by Esc'); assert.equal(send.disabled ?? false, false, 'Send stays open (W3)');
  assert.ok(/Stopping$/.test(stop.innerHTML) && stop.disabled === true, `B6: clicked, it reads Stopping and is off until the turn ends: ${stop.innerHTML}`);
  h.cw.status({ busy: true, doing: 'writing', since: 0 }); assert.equal(stop.disabled, true, 'the same turn still running: still Stopping');
  h.cw.status({ busy: false }); assert.equal(stop.hidden, true, 'the turn over: no Stop');
  h.cw.status({ busy: true, doing: 'thinking', since: 5 }); assert.ok(/Stop$/.test(stop.innerHTML) && !stop.disabled, 'the next turn: Stop again'); stop.fire('click'); assert.equal(h.stops.length, 2, 'the next turn: its own stop');
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8'), norn = fs.readFileSync(path.join(DASH, 'norn', 'norn.css'), 'utf8');
  assert.match(css, /\.cw-box>button\.stop\{[^}]*background:transparent[^}]*border-color:var\(--bad\)[^}]*color:var\(--bad\)/, 'a red outline, never filled');
  assert.doesNotMatch(norn, /\.send[^{]*\{[^}]*--gold/, 'choice 3: Send in the dashboard\'s primary colour, no gold rule');
});

// controller-window W2 (PLAN 3.5's Phone column, 6 W2): 700 px and less the window is the bar above the bottom tabs, and open a sheet above
// them with two tabs, Chat and Inbox; floating, docked and maximized are not offered. The on-screen keyboard is the visual viewport's
// (a phone browser shrinks it, not the layout viewport the fixed sheet sits in), read only in its own events: never in a page paint.
const vvOf = (win, height, offsetTop = 0) => { const vv = win.visualViewport; vv.height = height; vv.offsetTop = offsetTop; for (const fn of vv.on.resize ?? []) fn(); for (const fn of vv.on.scroll ?? []) fn(); };
const tabOf = (cw, name) => cw.el.find(c => c.getAttribute('role') === 'tab' && c.dataset.cwt === name.toLowerCase());
const pane = cw => cw.el.find(c => c.classList.contains('cw-inbox'));

test('W2 at 390 px the open window is a sheet and the document is 390 px wide', () => {
  const h = mk({ w: 390, h: 844 });
  assert.equal(h.cw.el.hidden, false, 'a phone shows the window'); assert.equal(h.cw.el.dataset.mode, 'minimized');
  h.cw.bar.fire('click');
  assert.equal(h.cw.el.dataset.mode, 'sheet', 'open on a phone = the sheet'); assert.equal(h.cw.mode, 'docked', 'the desktop choice stays (docked: the first open, X2c)');
  for (const k of ['left', 'top', 'width', 'height']) assert.equal(h.cw.el.style[k], '', `no floating ${k}: the sheet is the viewport's width (CSS)`);
  assert.equal(h.dock(), '0px', 'nothing narrows the page');
  for (const m of ['floating', 'docked', 'maximized']) { assert.equal(btn(h.cw, m).parentNode.hidden, true, `${m} not offered on a phone`); h.cw.set(m); assert.equal(h.cw.el.dataset.mode, 'sheet'); }
  assert.equal(btn(h.cw, 'minimized').parentNode.hidden, true, 'B6: no place button in a phone\'s head, Min neither: the tab row\'s Close goes back to the bar');
  for (const m of ['floating', 'docked', 'maximized']) assert.equal(layout({ mode: m, w: 452, h: 640 }, 700, 844).mode, 'sheet');
  assert.equal(layout({ mode: 'minimized', w: 452, h: 640 }, 390, 844).mode, 'minimized'); assert.equal(layout({ mode: 'docked', w: 452, h: 640 }, 701, 844).mode, 'floating');
  // two tabs, Chat and Inbox: Chat is the conversation and its box; Inbox is the inbox panel (I1: its rows are cwindow's I1 test's)
  const chatTab = tabOf(h.cw, 'Chat'), inboxTab = tabOf(h.cw, 'Inbox'), body = h.cw.el.find(c => c.classList.contains('cw-body'));
  assert.ok(chatTab && inboxTab, 'the Chat and Inbox tabs'); assert.equal(chatTab.parentNode.parentNode.hidden, false);
  assert.equal(chatTab.getAttribute('aria-selected'), 'true'); assert.equal(body.hidden, false); assert.equal(pane(h.cw).hidden, true);
  h.chat.scrollTop = 300; h.chat.fire('scroll'); inboxTab.fire('click');
  assert.equal(inboxTab.getAttribute('aria-selected'), 'true'); assert.equal(body.hidden, true); assert.equal(h.cw.box.parentNode.hidden, true, 'no box under the inbox');
  assert.equal(pane(h.cw).hidden, false); assert.match(pane(h.cw).find(c => c.dataset.cwv === 'needs')?.innerHTML ?? '', /Needs you/, 'the panel and its views');
  h.chat.scrollTop = 0; chatTab.fire('click'); assert.equal(body.hidden, false); assert.equal(h.chat.scrollTop, 300, 'back on Chat at its place');
  // the desktop again: W1's window, as it was
  h.win.resize(1440); assert.equal(h.cw.el.dataset.mode, 'maximized', 'the last choice'); assert.equal(chatTab.parentNode.parentNode.hidden, true, 'no tabs on a desktop'); assert.equal(pane(h.cw).hidden, true);
  for (const m of ['floating', 'docked', 'maximized', 'minimized']) assert.equal(btn(h.cw, m).hidden || btn(h.cw, m).parentNode.hidden, false);
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.cw\[data-mode=sheet\]\{[^}]*left:0;right:0/, 'the sheet spans the viewport, never wider'); assert.match(css, /\.cw\[data-mode=sheet\]\{[^}]*top:0;left:0;right:0;bottom:0/, 'B6 choice 6: the whole screen, over the page\'s nav (its own tab row in the nav\'s place)');
});

test('W2 the box stays above the on-screen keyboard (visualViewport)', () => {
  const h = mk({ w: 390, h: 844 }); h.cw.bar.fire('click');
  assert.equal(h.cw.el.style.bottom, '', 'no keyboard: the CSS place, the whole screen');
  vvOf(h.win, 500); assert.equal(h.cw.el.style.bottom, '344px', 'the keyboard up: the sheet ends where it starts, so the box at the sheet\'s foot is above it'); assert.equal(h.cw.el.style.top, '0px');
  vvOf(h.win, 500, 120); assert.equal(h.cw.el.style.top, '120px', 'the browser scrolled the visual viewport: the sheet follows it'); assert.equal(h.cw.el.style.bottom, '224px');
  assert.equal(h.cw.box.parentNode.parentNode, h.cw.el); assert.equal(h.cw.el.children.filter(c => !c.hidden).at(-1), h.cw.box.parentNode, 'the box is the sheet\'s last row: B6, the tab row hidden while the keys are up');
  vvOf(h.win, 844); assert.equal(h.cw.el.style.bottom, ''); assert.equal(h.cw.el.style.top, '', 'the keyboard down: the whole screen again');
  vvOf(h.win, 500); h.cw.set('minimized'); assert.equal(h.cw.el.style.bottom, '', 'the bar keeps its place (its CSS one)');
  h.cw.bar.fire('click'); assert.equal(h.cw.el.style.bottom, '344px'); h.win.resize(1440, 844); assert.equal(h.cw.el.style.bottom, '', 'a desktop window is never moved by it');
  vvOf(h.win, 422); assert.equal(h.cw.el.style.bottom, '');
  h.win.resize(390, 844); h.win.visualViewport.scale = 2; vvOf(h.win, 422, 200); assert.equal(h.cw.el.style.bottom, '', 'a pinch zoom shrinks the visual viewport too: not a keyboard');
});

test('W2 the bar sits above the bottom tabs', () => {
  const h = mk({ w: 390, h: 844 });
  assert.equal(h.cw.bar.hidden, false); assert.ok(h.doc.documentElement.classList.contains('cw-barred'), 'the page keeps room below its last row for the bar');
  h.cw.bar.fire('click'); assert.ok(!h.doc.documentElement.classList.contains('cw-barred'), 'open, the sheet covers the page');
  h.cw.set('minimized'); h.cw.project(null); assert.ok(!h.doc.documentElement.classList.contains('cw-barred'), 'no project (all projects): no bar');
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), phone = css.slice(css.indexOf('@media (max-width:700px)'));
  assert.ok(phone.length < css.length, 'a phone block');
  assert.match(phone, /\.cw\[data-mode=minimized\]\{left:0;right:0;bottom:58px;width:auto/, 'B6 (F8): the bar joins the 58 px bottom tabs\' top edge, one strip the phone\'s width');
  assert.match(phone, /\.cw-barred body\{padding-bottom:/, 'and the page scrolls its last row out from under it');
});

// cw-scroll B11 (RM-b-99, LOOK F8): minimized on a desktop the bar (right:16px;bottom:16px) lay over the page's last 36 to 66 px - a finding's
// last line, the Inbox card's answer row - and no scroll took them out. The class is on while the bar shows at every width, off in every
// other mode; the foot is a CSS rule outside the phone block (in --px, the Norn look's frame), and the phone's own stays the later one
test('B11 minimized on a desktop the page keeps a foot under the bar', () => {
  const h = mk({ w: 1440, h: 900 }), on = () => h.doc.documentElement.classList.contains('cw-barred');
  h.cw.set('minimized'); assert.ok(on(), 'the bar shows: the page keeps a foot');
  h.cw.set('docked'); assert.ok(!on(), 'docked: no foot'); h.cw.set('minimized'); h.cw.set('floating'); assert.ok(!on(), 'floating: no foot');
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), at = css.indexOf('@media (max-width:700px)'), to = css.indexOf('\n}', at), phone = css.slice(at, to), wide = css.slice(0, at) + css.slice(to);
  assert.match(wide, /\.cw-barred body\{padding-bottom:calc\([^}]*var\(--cw-edge, *1px\)/, 'outside the phone block: a foot as high as the bar and its edges');
  assert.match(wide, /:root\.norn\{--cw-edge:calc\(8 \* var\(--px\)\)\}/, 'the Norn look\'s edge is its frame, in --px (pixel.mjs sets --px in both looks)');
  assert.match(phone, /\.cw-barred body\{padding-bottom:/, 'the phone keeps its own (B6)'); assert.ok(wide.indexOf('.cw-barred body{') < at, 'and its rule is the later one');
});

// cw-looks B7 (RM-b-99) hid the minimized bar's bell + 5 while the nav's Inbox entry showed the same S.needs. X2e: the nav has no Inbox
// entry, so the bar's count is the page's one needs-you count - no rule hides it, on a phone or wider
test('X2e the minimized bar shows the needs-you count: no rule hides it, the nav has no badge of its own', () => {
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#tab-inbox/, 'no rule keyed on a bar entry that is gone');
  assert.doesNotMatch(css, /\.cw-count\{[^}]*display:none/, 'no rule hides the minimized bar\'s count');
  const h = mk({ w: 390, h: 844 }); h.cw.set('minimized'); h.cw.count(5); const need = h.cw.bar.find(c => c.classList.contains('cw-count'));
  assert.equal(need.hidden, false, 'the phone\'s minimized bar carries the count'); assert.equal(need.title, '5 need you');
});

// cw-looks B7: the started run's dot was --run, in the Norn look's dark the --mute grey, a grey square beside the grey stop icon. It is the
// head's busy mark (the accent with its ring), without the pulse: a start row is history, the run may have ended
test('B7 the started run\'s dot is the head\'s busy mark', () => {
  const base = fs.readFileSync(path.join(DASH, 'css', 'base.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rdot = /\.runline \.rdot\{([^}]*)\}/.exec(base)?.[1] ?? '', busy = /\.cw-dot\.busy\{([^}]*)\}/.exec(css)?.[1] ?? '';
  for (const d of ['background:var(--accent)', 'box-shadow:0 0 0 2px var(--accent-bg)']) { assert.ok(busy.includes(d), `the head's busy dot: ${d}`); assert.ok(rdot.includes(d), `the run's dot: ${d} (${rdot})`); }
  assert.doesNotMatch(rdot + busy, /animation/, 'no motion in either rule'); assert.match(rdot, /margin:0 2px/, 'its ring has room inside .runline\'s overflow:hidden');
  assert.match(fs.readFileSync(path.join(DASH, 'norn', 'norn.css'), 'utf8'), /:root\.norn \.runline \.rdot \{ border-radius: 0; \}/, 'the Norn look still squares it');
});

// cw-looks B8 (RM-b-99): on a phone the header's "123 need you" and the orc's 577 cut the wordmark to "NORI". The header button draws the
// number as the bar does, the bell + the count, from ONE function; its words move to its accessible name
test('B8 the header\'s needs button is the bar\'s mark', async () => {
  const { needsMark } = await import('../engine/dash/cwindow.mjs');
  assert.equal(typeof needsMark, 'function', 'cwindow.mjs exports the mark'); assert.equal(needsMark(5), `${icon('bell', 14)}5`, 'the bell + the number');
  const h = mk(); h.cw.set('minimized'); h.cw.count(5);
  assert.equal(h.cw.bar.find(c => c.classList.contains('cw-count')).innerHTML, needsMark(5), 'the bar paints its count with it');
  const src = fs.readFileSync(path.join(DASH, 'cwindow.mjs'), 'utf8'), html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.equal(src.split("icon('bell', 14)").length - 1, 1, 'one place draws the mark'); assert.doesNotMatch(html, /icon\('bell'/, 'index.html draws no copy');
  assert.match(html, /import \{[^}]*\bneedsMark\b[^}]*\} from '\/cwindow\.mjs'/, 'index.html takes it from cwindow.mjs');
  assert.match(html, /\$\('#needs-btn'\)\.innerHTML = needsMark\(S\.needs\)/, 'the header button is painted with it');
  assert.match(html, /\$\('#needs-btn'\)\.setAttribute\('aria-label', `\$\{S\.needs\} need you`\)/, 'its accessible name keeps the words');
  assert.doesNotMatch(html, /\$\('#needs-btn'\)\.textContent/, 'no text paint of the words');
  assert.match(html, /<button class="ghost" id="needs-btn" data-act="cw-panel" hidden title="What needs you, in the controller window's inbox"><\/button>/, 'its act, hidden and title stay');
});

test('B8 the phone header lays the mark out', () => {
  const css = fs.readFileSync(path.join(DASH, 'css', 'base.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), at = css.indexOf('@media (max-width:700px){\n', css.indexOf('#needs-btn{display:none}')), phone = css.slice(at, css.indexOf('\n}', at));
  assert.ok(at > 0, 'the phone block after #needs-btn{display:none}');
  const btn = /#needs-btn:not\(\[hidden\]\)\{([^}]*)\}/.exec(phone)?.[1] ?? '';
  for (const d of [/display:inline-flex/, /align-items:center/, /gap:\d+px/, /margin-left:auto/]) assert.match(btn, d, `the phone's needs button: ${d} (${btn})`);
  assert.match(css.replace(phone, ''), /#needs-btn\{display:none\}/, 'above 700 px the button stays hidden');
  const h1 = /header h1\{([^}]*)\}/.exec(phone)?.[1] ?? '';
  assert.match(h1, /flex:1 1 0/, 'the title still gives way (remote-header S1)'); assert.match(h1, /min-width:0/); assert.doesNotMatch(h1, /flex:none/);
});

test('W2 a held tab still paints at once with the bar shown: a page paint reads no layout and writes the root only on a change (dash-speed S11e)', () => {
  let tops = 0, writes = 0, vvReads = 0; const doc = fakeDoc(), win = fakeWin(390, 844), chat = doc.createElement('div'), set = doc.documentElement.style.setProperty, vv = win.visualViewport;
  doc.documentElement.style.setProperty = (k, v) => { writes++; set(k, v); }; const cls = doc.documentElement.classList; let toggles = 0;
  Object.defineProperty(doc.documentElement, 'classList', { get: () => ({ ...cls, toggle: (c, on) => { toggles++; cls.toggle(c, on); }, contains: c => cls.contains(c) }) });
  let hgt = 844; Object.defineProperty(vv, 'height', { get: () => { vvReads++; return hgt; }, set: v => { hgt = v; } });
  const cw = createWindow({ doc, win, store: memStore(), chat, every: () => 0, clear: () => {}, top: () => { tops++; return 100; } });
  cw.project('norn'); const w0 = writes, t0 = toggles, r0 = vvReads;
  assert.equal(cw.el.hidden, false); assert.equal(cw.bar.hidden, false, 'the bar shown');
  for (let i = 0; i < 4; i++) cw.project('norn');   // X2e: a page paint tells the window its project only (index.html chatFollow)
  assert.equal(tops, 0, 'no top() (a layout read)'); assert.equal(vvReads, r0, 'no visual viewport read in a page paint'); assert.equal(writes, w0, 'no root property write'); assert.equal(toggles, t0, 'no root class write');
  cw.set('floating'); for (let i = 0; i < 2; i++) cw.project('norn');
  assert.equal(tops, 0, 'the sheet needs no top(): it is the whole page'); assert.equal(vvReads, r0);
  // W1's rule on a desktop, kept: top() only for a maximized window, the root written only on a change
  win.resize(1440); const w1 = writes; for (let i = 0; i < 3; i++) cw.project('norn');
  assert.equal(tops, 0); assert.equal(writes, w1, 'no root write while nothing changed: a root custom property restyles the page');
  cw.set('maximized'); assert.equal(tops, 1); assert.equal(doc.documentElement.style.getPropertyValue('--cw-top'), '100px');
});

// cw-looks B6 (RM-b-99, LOOK F6 F8 F18 F20, owner choice 6): the phone sheet takes the whole screen, over the page's nav, without the
// ornamented frame; its tab row - Chat, Inbox with the count, Close - stands at its foot in the nav's place (54 px), the pressed tab
// filled; the head keeps the mark, the project, the state and "..." only (no place button, no hidden Min); the keys up, the tab row goes
// and the box is the last row. One filter row of 44 px, the view row four equal cells; the box is the "/" menu's containing block
const shownIn = (cw, n) => { for (let x = n; x && x !== cw.el; x = x.parentNode) if (x.hidden) return false; return true; };
test('B6 the phone sheet: Chat, Inbox and Close at its foot; the head keeps the mark, the project, the state and "..." only', () => {
  const h = mk({ w: 390, h: 844 }); h.cw.count(5); h.cw.bar.fire('click');
  const tabs = h.cw.el.find(c => c.classList.contains('cw-tabs')), chat = tabOf(h.cw, 'Chat'), inb = tabOf(h.cw, 'Inbox'), close = tabs.find(c => c.dataset.cwt === 'close');
  assert.equal(tabs.hidden, false); assert.equal(h.cw.el.children.at(-1), tabs, 'the tab row is the sheet\'s foot: the nav\'s place, under the thumb (and last in the Tab order)');
  assert.ok(chat.innerHTML.includes(icon('chat')) && chat.innerHTML.includes('<span>Chat</span>'), `Chat: the chat icon and its word: ${chat.innerHTML}`);
  assert.ok(inb.innerHTML.includes(icon('inbox')) && inb.innerHTML.includes('<span>Inbox</span><b class="cw-n">5</b>'), `Inbox: the tray, its word and the count: ${inb.innerHTML}`);
  assert.ok(close, 'a Close in the tab row'); assert.equal(close.getAttribute('role'), null, 'Close is no tab'); assert.equal(close.type, 'button');
  assert.ok(close.innerHTML.includes(icon('down')) && close.innerHTML.includes('<span>Close</span>'), `Close: the down chevron and its word: ${close.innerHTML}`);
  assert.equal(close.getAttribute('aria-label'), 'Close the controller'); assert.equal(close.title, 'Close the sheet');
  const head = h.cw.el.find(c => c.classList.contains('cw-head'));
  for (const m of ['minimized', 'floating', 'docked', 'maximized']) assert.equal(shownIn(h.cw, btn(h.cw, m)), false, `${m}: no place button in a phone's head`);
  assert.equal(shownIn(h.cw, head.find(c => c.dataset.cwp === 'more')), true, '"..." stays'); assert.equal(shownIn(h.cw, head.find(c => c.dataset.cwp === 'inbox')), false, 'no Inbox button: the tab is it');
  assert.equal(shownIn(h.cw, head.find(c => c.classList.contains('cw-mark'))), true, 'the mark stays');
  close.fire('click'); assert.equal(h.cw.el.dataset.mode, 'minimized', 'Close minimizes to the bar'); assert.equal(h.cw.mode, 'minimized');
  h.cw.bar.fire('click'); assert.equal(h.cw.el.dataset.mode, 'sheet'); inb.fire('click'); assert.equal(tabs.hidden, false, 'the tab row under the sheet\'s Inbox tab too');
  chat.fire('click'); vvOf(h.win, 500); assert.equal(tabs.hidden, true, 'the keys up: no tab row');
  assert.equal(h.cw.el.children.filter(c => !c.hidden).at(-1), h.cw.box.parentNode, 'the box is the sheet\'s last row, above the keys');
  vvOf(h.win, 844); assert.equal(tabs.hidden, false, 'the keys down: the tab row again');
  h.win.resize(1440); assert.equal(tabs.hidden, true, 'no tab row on a desktop'); for (const m of ['minimized', 'floating', 'docked', 'maximized']) assert.equal(shownIn(h.cw, btn(h.cw, m)), true, `${m} on a desktop`);
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), norn = fs.readFileSync(path.join(DASH, 'norn', 'norn.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.cw\[data-mode=sheet\]\{[^}]*z-index:5/, 'over the page\'s nav (base.css .pagebar: z-index 4)');
  assert.match(css, /\.cw\[data-mode=sheet\] \.cw-tabs button\{[^}]*height:54px/, 'the tab row 54 px, the nav\'s place');
  assert.match(css, /\.cw-tabs button\[aria-selected=true\]\{[^}]*background:var\(--ink\)/, 'the pressed tab filled');
  assert.doesNotMatch(css, /\.cw-box\{position:static\}/, 'the "/" menu\'s containing block is the box (F6: static put the menu above the sheet, off the screen)');
  assert.match(css, /\.cw\[data-mode=sheet\] \.fb\{[^}]*height:44px;min-width:44px/, 'one filter row of 44 px buttons');
  assert.match(css, /\.cw\[data-mode=sheet\] \.vb\{[^}]*flex:1 1 0/, 'the view row: four equal cells');
  assert.doesNotMatch(css, /\.cw\[data-mode=sheet\] \.(fb|vb)[^{]*\{[^}]*text-overflow:ellipsis/, 'N1 N2: a word is whole or gone, never cut');
  assert.match(css, /\.cw-seg button\[aria-pressed=true\]\{background:var\(--ink\)/, 'N3: one pressed look for the window\'s toggles (the ink fill of the filters, views and tabs)');
  assert.match(norn, /:root\.norn \.cw\[data-mode=sheet\]\s*\{[^}]*border:\s*0[^}]*border-image:\s*none/, 'choice 6: no ornamented frame on the sheet');
  assert.match(norn, /\.cw\[data-mode=minimized\]\s*\{[^}]*border-image:\s*none/, 'F8: the phone\'s bar has no frame touching the card above');
  assert.match(css, /\.cw button:disabled\{[^}]*opacity:1;color:var\(--mute\)/, 'a disabled button stays readable (the controller\'s look at B4: "Make this the default")'); assert.match(norn, /:root\.norn \.cw button:disabled\s*\{[^}]*color:\s*var\(--mute\)/, 'in the Norn look too (its --dim was too faint)');
});

// ---- controller-window I1 (PLAN 3.6, 6 I1): the inbox panel. Four views (Needs you, Now, Orders, Resolved), drawn by the page's
// code (inbox(view) -> its HTML: pages/inbox.mjs inboxPanel, the question card); desktop: the window widens to 960 px, panel
// left, conversation right (docked: the panel over the page beside the dock); phone: the sheet's Inbox tab. A link with a question id
// (#q=Q-n) opens the window on that question.
const flush = () => new Promise(r => setImmediate(r));
const VIEW_OF = { 'Needs you': 'needs', Now: 'now', Orders: 'orders', Resolved: 'resolved' }, viewBtn = (cw, name) => cw.el.find(c => c.dataset.cwv === VIEW_OF[name]);
const panelOf = cw => cw.el.find(c => c.classList.contains('cw-inbox'));
const toggle = cw => cw.el.find(c => c.dataset.cwp === 'inbox');

test('I1 a link with a question id opens the panel on it', async () => {
  assert.equal(questionOf('#q=Q-7'), 'Q-7'); assert.equal(questionOf('#q=Q-b-12'), 'Q-b-12', 'a home-tagged id');
  for (const x of ['', '#', '#q=', '#q=Q-', '#q=DEC-3', '#q=Q-7x', '#rec=Q-7', null, undefined]) assert.equal(questionOf(x), null, String(x));
  const loads = [], h = mk({ inbox: async v => { loads.push(v); return `<p>${v}</p>`; } }); h.cw.set('floating'); h.cw.set('minimized');
  assert.equal(h.cw.el.dataset.mode, 'minimized'); assert.equal(panelOf(h.cw).hidden, true, 'closed, the panel is not shown'); assert.deepEqual(loads, [], 'and not read');
  h.cw.question('Q-7'); await flush();
  assert.equal(h.cw.el.dataset.mode, 'floating', 'the window opens (its last open mode)'); assert.equal(panelOf(h.cw).hidden, false, 'with the panel');
  assert.equal(viewBtn(h.cw, 'Needs you').getAttribute('aria-pressed'), 'true', 'on Needs you, where an open question is');
  assert.deepEqual(loads, ['needs']); assert.equal(panelOf(h.cw).dataset.q, 'Q-7', 'the question it was opened on');
  // a phone: on the sheet's Inbox tab
  const p = mk({ w: 390, h: 844, inbox: async v => `<p>${v}</p>` }); p.cw.question('Q-b-3'); await flush();
  assert.equal(p.cw.el.dataset.mode, 'sheet'); assert.equal(tabOf(p.cw, 'Inbox').getAttribute('aria-selected'), 'true'); assert.equal(panelOf(p.cw).hidden, false);
  assert.equal(p.cw.box.parentNode.hidden, true, 'the sheet\'s Inbox tab: no chat box under it'); assert.equal(panelOf(p.cw).dataset.q, 'Q-b-3');
  // the index reads the link at its start and on each hash change, and hands the id to the window
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /questionOf\(location\.hash\)/, 'the index reads #q= from the address'); assert.match(html, /addEventListener\('hashchange'/, 'and on a hash change');
});

test('I1 the panel: four views; on a desktop beside the conversation (960 px), docked over the page beside the dock', async () => {
  const loads = [], h = mk({ inbox: async v => { loads.push(v); return `<p>${v} rows</p>`; } }); h.cw.set('floating'); h.cw.move(900, 200);
  assert.ok(toggle(h.cw), 'an Inbox button in the head'); assert.equal(panelOf(h.cw).hidden, true);
  assert.equal(h.cw.el.style.width, '452px');
  toggle(h.cw).fire('click'); await flush();
  assert.equal(toggle(h.cw).getAttribute('aria-pressed'), 'true'); assert.equal(panelOf(h.cw).hidden, false);
  assert.equal(PANEL_W + 452, 960, 'the window widens to 960 px'); assert.equal(h.cw.el.style.width, '960px');
  assert.equal(h.cw.el.style.left, (900 + 452 - 960) + 'px', 'it grows to the left: the conversation stays where it was');
  assert.ok(h.cw.el.classList.contains('cw-paneled'), 'panel left, conversation right (CSS grid)');
  assert.deepEqual(h.cw.el.find(c => c.classList.contains('cw-views')).children.filter(c => c.dataset.cwv).map(c => c.dataset.cwv), ['needs', 'now', 'orders', 'resolved'], 'four views, the house limit');
  assert.deepEqual(loads, ['needs']);
  for (const [name, v] of [['Now', 'now'], ['Orders', 'orders'], ['Resolved', 'resolved']]) { viewBtn(h.cw, name).fire('click'); await flush(); assert.equal(loads.at(-1), v); assert.equal(viewBtn(h.cw, name).getAttribute('aria-pressed'), 'true'); }
  // a fresh read (index.html: a records line on the state stream) repaints the view shown, only while the panel is shown
  const n = loads.length; h.cw.inboxPoke(); await flush(); assert.equal(loads.length, n + 1); assert.equal(loads.at(-1), 'resolved');
  // Now holds the lanes' lines, which change with no record of their own (a pull request's checks, the queue): a poke of its own, nothing to another view
  h.cw.inboxPoke('now'); await flush(); assert.equal(loads.length, n + 1); viewBtn(h.cw, 'Now').fire('click'); await flush(); h.cw.inboxPoke('now'); await flush(); assert.deepEqual(loads.slice(n + 1), ['now', 'now']);
  viewBtn(h.cw, 'Resolved').fire('click'); await flush(); loads.splice(n + 1);
  h.cw.set('minimized'); h.cw.inboxPoke(); await flush(); assert.equal(loads.length, n + 1, 'minimized: nothing read');
  // docked: the window keeps its 460 px column, the panel opens over the page beside it
  h.cw.set('docked'); assert.equal(h.dock(), DOCK_W + 'px', 'the page narrower by the dock only'); assert.equal(panelOf(h.cw).hidden, false);
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.cw\[data-mode=docked\] \.cw-inbox\{[^}]*position:fixed[^}]*right:460px/, 'docked: the panel over the page beside the dock');
  assert.match(css, /\.cw-paneled\{[^}]*display:grid/, 'panel left, conversation right');
  // X2e: no page draws the cards (DEC-a-903): the panel draws every view on every page, and the window is told no page
  assert.equal(h.cw.page, undefined, 'no page() to stand aside for');
  for (const [b, v] of [['Needs you', 'needs'], ['Resolved', 'resolved'], ['Now', 'now']]) { viewBtn(h.cw, b).fire('click'); await flush(); assert.equal(loads.at(-1), v, `${b}: read and drawn`); }
  assert.doesNotMatch(panelOf(h.cw).textContent + (panelOf(h.cw).find(c => c.classList.contains('cw-inlist'))?.innerHTML ?? ''), /answer them there/, 'no note that sends him to a page');
  toggle(h.cw).fire('click'); assert.equal(panelOf(h.cw).hidden, true, 'the button closes it'); h.cw.set('floating'); assert.equal(h.cw.el.style.width, '452px');
});

// ---- controller-window X2a (X2-PLAN 3, RM-a-104): the window feeds itself. It reads GET /api/home for its project when it is shown and
// on a poke (index.html: a stream event with a key of FEED_KEYS), one read at a time, never in a page paint; it hands the read's events and
// status to the conversation (chatview's side / status), keeps a filter per device with its mode, and opens the "/" menu under its own box.
const FEED = { events: [
  { key: 'c4', ts: '2026-12-07T10:00:00.000Z', cat: 'chat', kind: 'you', text: 'hello' },
  { key: 'rRUN-b-1', ts: '2026-12-07T10:01:00.000Z', cat: 'run', kind: 'run-start', run: 'RUN-b-1' },
  { key: 'l3', ts: '2026-12-07T10:02:00.000Z', cat: 'checkin', kind: 'checkin', line: null },
  { key: 'mDLV-b-2#1', ts: '2026-12-07T10:03:00.000Z', cat: 'merge', kind: 'merged', dlv: 'DLV-b-2', lane: 'x', stages: ['S1'], pr: 7 }],
  gone: { 4: 'RUN-7 started as RUN-9' }, status: { busy: false, norn_commands: { status: 'what runs now' }, commands: [] }, needs_you: 2, approvals: 1 };
const spyView = () => { const v = { sides: [], statuses: [], filters: [], backs: 0 }; return Object.assign(v, { side: (e, gone) => { v.sides.push(e); v.gone = gone; }, status: s => v.statuses.push(s), filter: f => v.filters.push(f), back: () => { v.backs++; } }); };
const filterBtn = (cw, f) => cw.el.find(c => c.dataset.cwf === f);
const menuOf = cw => cw.el.find(c => c.classList.contains('slashmenu'));

test('X2a a fresh load on Lanes shows the run, check-in and merge rows in the window', async () => {
  const reads = [], view = spyView(), h = mk({ view, home: async p => { reads.push(p); return FEED; } });
  await flush();
  assert.deepEqual(reads, ['norn'], 'shown on Lanes: it reads its project\'s feed once');
  assert.deepEqual(view.sides.at(-1)?.map(e => e.cat).filter(c => c !== 'chat'), ['run', 'checkin', 'merge'], 'the run, check-in and merge rows go to the conversation (chatview side)');
  assert.equal(view.statuses.at(-1), FEED.status, 'and its status'); assert.equal(view.gone, FEED.gone, 'and what became of the runs its done cards could undo');
  for (let i = 0; i < 4; i++) h.cw.project('norn'); await flush();
  assert.equal(reads.length, 1, 'a page paint reads nothing');
  h.cw.feedPoke(); h.cw.feedPoke(); h.cw.feedPoke(); await flush(); await flush();
  assert.equal(reads.length, 3, 'a poke reads once; pokes while a read is out make one more read, not one each');
  h.cw.project(null); h.cw.feedPoke(); await flush(); assert.equal(reads.length, 3, 'no project: no window, no read');
  h.cw.project('norn'); await flush(); assert.equal(reads.length, 4, 'shown again: read once');
  // a project change: the new project read; an answer for the old one that comes late is dropped
  let slow; const r2 = [], v2 = spyView(), g = mk({ view: v2, home: p => { r2.push(p); return p === 'norn' ? new Promise(res => { slow = res; }) : Promise.resolve({ ...FEED, events: [] }); } });
  g.cw.project('kestrel'); await flush(); slow(FEED); await flush();
  assert.deepEqual(r2, ['norn', 'kestrel']); assert.deepEqual(v2.sides, [[]], 'only kestrel\'s rows');
  // the index: the window reads GET /api/home for its project and hands it to the one chatView
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /home: p => get\(`\/api\/home\?project=\$\{encodeURIComponent\(p\)\}`\)/, 'the window\'s read'); assert.match(html, /view: chatView/, 'the conversation\'s own side / status / filter');
  assert.match(html, /FEED_KEYS\.includes\(x\)/, 'poked on the feed\'s keys'); assert.deepEqual(FEED_KEYS, ['records', 'runs', 'deliverables', 'state']); assert.match(html, /cwin\.feedPoke\(\)/);
});

test('X2a the window\'s filter `runs` hides the chat rows and is kept over a reload', () => {
  const store = memStore(), view = spyView(), h = mk({ store, view }); h.cw.set('floating');
  assert.deepEqual(['all', 'talk', 'needs', 'checkin', 'run', 'merge'].map(f => !!filterBtn(h.cw, f)), Array(6).fill(true), 'the six filters (home.mjs HOME_FILTERS)');
  assert.equal(filterBtn(h.cw, 'all').getAttribute('aria-pressed'), 'true'); assert.equal(view.filters.at(-1), 'all', 'the window gives the conversation its filter');
  filterBtn(h.cw, 'run').fire('click');
  assert.equal(view.filters.at(-1), 'run', 'runs: chatview hides the other categories (filterCat: the chat rows too)'); assert.equal(filterBtn(h.cw, 'run').getAttribute('aria-pressed'), 'true');
  assert.equal(JSON.parse(store.m.get(KEY)).filter, 'run', 'kept per device with the mode');
  const v2 = spyView(), again = mk({ store, view: v2 });
  assert.equal(again.cw.el.dataset.mode, 'floating'); assert.equal(v2.filters.at(-1), 'run', 'a reload keeps it'); assert.equal(filterBtn(again.cw, 'run').getAttribute('aria-pressed'), 'true');
  h.cw.count(2); assert.equal(filterBtn(h.cw, 'needs').getAttribute('aria-label'), 'Show: needs you, 2', 'the needs filter carries the count');
  h.cw.set('minimized'); assert.equal(h.cw.el.find(c => c.classList.contains('cw-filters')).hidden, true, 'minimized: the bar only');
  for (const bad of ['{"mode":"floating","filter":"x"}', 'not json']) { const s = memStore(); s.setItem(KEY, bad); const v = spyView(); mk({ store: s, view: v }); assert.equal(v.filters.at(-1), 'all', bad); }
});

test('X2a the "/" menu opens under the window\'s box', async t => {
  const view = spyView(), h = mk({ view, home: async () => FEED, menu: (t, st) => (t === '/' ? `<ul class="slash"><li>/status ${Object.keys(st?.norn_commands ?? {}).join(' ')}</li></ul>` : '') });
  h.cw.set('floating'); await flush();
  const m = menuOf(h.cw); assert.ok(m, 'a menu in the window'); assert.equal(m.parentNode, h.cw.box.parentNode, 'under its box (the box\'s composer)'); assert.equal(m.hidden, true);
  h.cw.box.value = '/'; h.doc.activeElement = h.cw.box; h.cw.box.fire('input');
  assert.equal(m.hidden, false, 'a "/" opens it'); assert.match(m.innerHTML, /status/, 'with the session\'s commands from the window\'s own feed');
  h.cw.box.fire('keydown', { key: 'Escape' }); assert.equal(m.hidden, true, 'Esc closes the menu'); assert.equal(h.cw.el.dataset.mode, 'floating', 'and not the window');
  h.cw.box.fire('focus'); assert.equal(m.hidden, false, 'the box focused again with "/" in it'); h.doc.activeElement = null; h.cw.box.fire('blur'); assert.equal(m.hidden, true, 'gone when the box loses the focus');
  h.cw.box.value = 'hello'; h.doc.activeElement = h.cw.box; h.cw.box.fire('input'); assert.equal(m.hidden, true, 'no "/": no menu');
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /menu: slashMenu/);
  const old = globalThis.document, box = { focus() {} };
  t.after(() => { if (old === undefined) delete globalThis.document; else globalThis.document = old; });
  globalThis.document = { querySelectorAll: () => [m] };
  pageActions({ count() {} }).slash({ dataset: { slash: '/status' } }, { chatBox: () => box, draftNote() {} });
  assert.equal(box.value, '/status '); assert.equal(m.hidden, true);
});

// cw-looks B4 (controller note, CI PR #758): "/" typed before the first feed passed a null state to the menu, which threw - the menu draws
// what it has, and the feed's arrival draws it again with the session's commands. F18: the arrows move the active row, Tab takes it
test('B4 "/" typed before the first state opens the menu, filled in when the state arrives; the arrows move its active row', async () => {
  let go; const view = spyView(), h = mk({ view, home: () => new Promise(r => { go = r; }), menu: slashMenu });
  h.cw.set('floating'); await flush();
  const m = menuOf(h.cw); h.cw.box.value = '/'; h.doc.activeElement = h.cw.box;
  assert.doesNotThrow(() => h.cw.box.fire('input'), 'no state yet: no TypeError');
  assert.equal(m.hidden, false, 'the menu opens with what it has'); assert.doesNotMatch(m.innerHTML, /data-slash="\/status"/);
  go(FEED); await flush();
  assert.match(m.innerHTML, /data-slash="\/status"/, 'the state arrived: the session\'s commands are in the open menu');
  const FEED2 = { ...FEED.status, commands: ['compact', 'context'] };
  const h2 = mk({ view: spyView(), home: async () => ({ ...FEED, status: FEED2 }), menu: slashMenu }); h2.cw.set('floating'); await flush();
  const m2 = menuOf(h2.cw); h2.cw.box.value = '/'; h2.doc.activeElement = h2.cw.box; h2.cw.box.fire('input');
  const on = () => /id="(slash-o\d+)"[^>]*aria-selected="true"/.exec(m2.innerHTML)?.[1];
  assert.equal(on(), 'slash-o0', 'the first row is active');
  assert.ok(h2.cw.box.fire('keydown', { key: 'ArrowDown' }).prevented, 'the arrow moves the row, not the caret'); assert.equal(on(), 'slash-o1');
  h2.cw.box.fire('keydown', { key: 'ArrowUp' }); h2.cw.box.fire('keydown', { key: 'ArrowUp' }); assert.equal(on(), 'slash-o2', 'up from the first: the last');
  h2.cw.box.fire('input'); assert.equal(on(), 'slash-o0', 'typing starts at the first again');
  // B6 (controller's look at B4): the menu takes the thread's height, read in the box's own event (never a page paint), not a fixed 280 px
  h2.cw.el.find(c => c.classList.contains('cw-body')).clientHeight = 512; h2.cw.box.fire('input'); assert.equal(m2.style.maxHeight, '512px', 'the thread\'s height');
  const base = fs.readFileSync(path.join(DASH, 'css', 'base.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(base, /\.slash\{[^}]*max-height:280px/, 'no fixed 280 px'); assert.match(base, /\.slash \[role=option\]\{[^}]*flex-wrap:wrap/, 'the description on the command\'s own line when it fits, else on its own (wrapped, never cut)');
});

test('X2a a page paint off the window reads no layout (the S11e rule stays with the feed)', async () => {
  let tops = 0, writes = 0; const reads = [], view = spyView(), doc = fakeDoc(), win = fakeWin(1440, 900), chat = doc.createElement('div'), set = doc.documentElement.style.setProperty;
  doc.documentElement.style.setProperty = (k, v) => { writes++; set(k, v); };
  const cw = createWindow({ doc, win, store: memStore(), chat, every: () => 0, clear: () => {}, top: () => { tops++; return 100; }, view, home: async p => { reads.push(p); return FEED; }, later: fn => fn() });
  cw.project('norn'); await flush(); const w0 = writes;
  assert.equal(reads.length, 1); assert.equal(view.sides.length, 1, 'fed');
  for (let i = 0; i < 4; i++) { cw.project('norn'); cw.count(2); }
  cw.feedPoke(); await flush();
  assert.equal(tops, 0, 'no top() (a layout read)'); assert.equal(writes, w0, 'no root write'); assert.equal(reads.length, 2, 'the paints read nothing; the poke once');
});

// X2b (X2-PLAN 3, RM-a-104): the window's head carries the model / effort picker, the context bar, the raw-shell note, today's cost and
// the foot line - behind a "..." in its head (on the phone sheet under the Chat tab), drawn by home.mjs chatHead from the window's own
// feed's status
const PST = { busy: false, executor: 'claude', model: 'claude-sonnet-5-5', effort: 'low', pick: { model: 'claude-sonnet-5-5', effort: 'low' }, defaults: { model: 'claude-opus-5-5', effort: 'medium' },
  choices: { models: ['claude-opus-5-5', 'claude-sonnet-5-5'], efforts: ['low', 'medium', 'high'] }, raw_shell: 'off', ctx: 62000, handoff_k: 110, no_new_step_k: 90,
  cost: { turns: 3, tokens: 130000, usd: 0.05, weekly_pct: 0.12 }, norn_commands: {}, commands: [] };
const moreBtn = cw => cw.el.find(c => c.dataset.cwp === 'more');
const headOf = cw => cw.el.find(c => c.classList.contains('cw-chead'));

test('X2b the window\'s head shows model, effort, the context bar and today\'s cost from the status', async () => {
  let st = PST; const view = spyView(), h = mk({ view, home: async () => ({ ...FEED, status: st }) });
  h.cw.set('floating'); await flush();
  const more = moreBtn(h.cw), hd = headOf(h.cw);
  assert.ok(more, 'a "..." in the head'); assert.equal(more.parentNode, h.cw.el.find(c => c.classList.contains('cw-head')), 'in the head row'); assert.equal(hd.hidden, true, 'closed at first');
  more.fire('click');
  assert.equal(hd.hidden, false, 'the "..." opens it'); assert.equal(more.getAttribute('aria-expanded'), 'true');
  assert.match(hd.innerHTML, /Claude Code · sonnet/, 'the model'); assert.match(hd.innerHTML, /<span class="heff"> · low<\/span>/, 'the effort');
  assert.match(hd.innerHTML, /class="hctx"[\s\S]*62k[\s\S]*\/ 110k/, 'the context bar vs the hand-off point');
  assert.match(hd.innerHTML, /chat today[^<]*130\.0k tokens[^<]*~0\.12 % of the week[^<]*3 turns/, 'today\'s cost');
  assert.match(hd.innerHTML, /data-act="open-setting" data-setting="chat_raw_shell"[^>]*><svg[^]*?<\/svg>[^<]*no shell, no file edits/, 'the raw-shell note');
  assert.match(hd.innerHTML, /<select id="pick-model"[\s\S]*<select id="pick-effort"/, 'the picker');
  assert.match(hd.innerHTML, /data-act="chat-pick"[\s\S]*data-act="chat-default"/, 'its two buttons');
  assert.match(hd.innerHTML, /DIRECTIVE in your words/, 'the foot line');
  assert.equal(hd.innerHTML, chatHead(PST), 'drawn by chatHead from the feed\'s status');
  st ={ ...PST, ctx: 99000, cost: { ...PST.cost, turns: 4 } }; h.cw.feedPoke(); await flush();
  assert.match(hd.innerHTML, /class="hctx amber"[\s\S]*99k/, 'a new feed redraws it: past the no-new-step mark it is amber'); assert.match(hd.innerHTML, /4 turns/);
  more.fire('click'); assert.equal(hd.hidden, true, 'the "..." closes it'); assert.equal(more.getAttribute('aria-expanded'), 'false');
  more.fire('click'); h.cw.set('minimized'); assert.equal(hd.hidden, true, 'minimized: the bar only');
  // the phone sheet: under the Chat tab, not the sheet's Inbox tab; at 390 px it wraps (no sideways scroll)
  const p = mk({ w: 390, h: 844, view: spyView(), home: async () => ({ ...FEED, status: PST }) }); p.cw.bar.fire('click'); await flush();
  assert.equal(p.cw.el.dataset.mode, 'sheet'); assert.equal(moreBtn(p.cw).hidden, false, 'the "..." on the sheet'); moreBtn(p.cw).fire('click');
  assert.equal(headOf(p.cw).hidden, false, 'shown under the Chat tab'); tabOf(p.cw, 'Inbox').fire('click'); assert.equal(headOf(p.cw).hidden, true, 'not under the sheet\'s Inbox tab');
  tabOf(p.cw, 'Chat').fire('click'); assert.equal(headOf(p.cw).hidden, false);
  const kids = p.cw.el.children; assert.equal(kids.slice(kids.indexOf(p.cw.el.find(c => c.classList.contains('cw-head'))) + 1).find(c => !c.hidden), headOf(p.cw), 'right under the head (the hidden panel between them; B6: the tabs are at the foot)');
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.chead\{[^}]*flex-wrap:wrap/, 'the head wraps: never wider than the window at 390 px'); assert.match(css, /\.chead \.hpop\{[^}]*left:\d+px;right:\d+px[^}]*width:auto/, 'its picker pops inside the head\'s width');
});

test('X2b Use from the next turn posts /api/chat/pick from the window', async () => {
  const view = spyView(), h = mk({ view, home: async () => ({ ...FEED, status: PST }) }); h.cw.set('floating'); await flush(); moreBtn(h.cw).fire('click');
  const hd = headOf(h.cw);
  assert.match(hd.innerHTML, /<button type="button" class="primary" data-act="chat-pick"><svg[^]*?<\/svg>Use from the next turn<\/button>/, 'the page\'s button, handled by the page\'s one click handler (data-act)');
  assert.equal(h.cw.fed?.model, 'claude-sonnet-5-5', 'the window\'s status (its feed) is what pickDirty compares against');
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /const pickOf = k => \$\(`#pick-\$\{k\}`\)/, 'pickDirty / pickNow read the window\'s picker');
  assert.match(html, /const pickNow = \(\) => \{ const ex = pickOf\('executor'\)\?\.value, sw = !!ex && ex !== pickSt\(\)\?\.executor;\s*return post\('\/api\/chat\/pick', \{ project: cwin\.shows, \.\.\.\(sw \? \{ executor: ex \} : \{ model: pickOf\('model'\)\.value \}\), effort: pickOf\('effort'\)\.value \}\); \};/, 'and post the window\'s choice: its project, the executor when it changed (else the model), the effort');
  assert.match(html, /pickSt = \(\) => cwin\.fed/, 'the Make-default button is judged against the window\'s status');
  const order = [];
  await pageActions({ count() {} })['chat-pick']({}, { act: fn => fn(), pickNow: () => order.push('pick'), cwin: { feedPoke: () => order.push('feed') } });
  assert.deepEqual(order, ['pick', 'feed']);
  assert.match(html, /\/\^pick-\(executor\|model\|effort\)\$\/\.test\(e\.target\.id\)/, 'a change in the picker (executor, model, effort) re-judges Make default');
  // a feed redraw while the picker is open keeps what he chose in the selects (the page's homeKeep rule)
  const sel = { id: 'pick-model', value: 'claude-opus-5-5' }, dt = { open: true };
  const g = mk({ view: spyView(), home: async () => ({ ...FEED, status: PST }) });
  g.cw.set('floating'); await flush(); moreBtn(g.cw).fire('click');
  const gh = headOf(g.cw); gh.querySelector = q => (q === 'details.hpick' ? dt : q === '#pick-model' ? sel : null); gh.querySelectorAll = () => [sel];
  g.cw.feedPoke(); await flush();
  assert.equal(sel.value, 'claude-opus-5-5', 'the choice not yet applied stays'); assert.match(gh.innerHTML, /<details class="hpick" open>/, 'and the picker stays open');
});

// ---- X2c (X2-PLAN 3, RM-a-104, DEC-a-903): the Controller tab is gone and the window is the controller's one home. It hosts the
// conversation from its first paint on any page (no page stands it aside), the first open on a desktop is docked (DEC-a-905, Q-a-150),
// and the state line's rule of a taken send (inbox-live S3: never "idle" between the send and the turn) is the window's head's
const stateOf = cw => cw.el.find(c => c.classList.contains('cw-head')).find(c => c.classList.contains('cw-state')).textContent.trim();   // the fake joins the dot's empty text with a space
test('X2c a boot on any page paints the window with the conversation; the first open on a desktop is docked', async () => {
  const reads = [], view = spyView(), h = mk({ view, home: async p => { reads.push(p); return FEED; } });
  assert.ok(h.cw.el.contains(h.chat), 'the conversation is in the window before any page paints'); assert.equal(h.cw.el.hidden, false, 'shown once a project is set');
  await flush(); assert.deepEqual(reads, ['norn'], 'its feed read once'); assert.equal(view.sides.length, 1);
  assert.equal(h.cw.el.dataset.mode, 'docked', 'a first visit on a desktop: docked (Q-a-150)'); assert.equal(h.dock(), '460px', 'the page narrower by the column');
  for (let i = 0; i < 3; i++) { h.cw.project('norn'); assert.equal(h.cw.el.hidden, false, `paint ${i}: shown`); assert.ok(h.cw.el.contains(h.chat), `paint ${i}: the conversation stays in the window`); }
  await flush(); assert.equal(reads.length, 1, 'a page paint reads nothing');
  h.cw.set('minimized'); h.cw.bar.fire('click'); assert.equal(h.cw.el.dataset.mode, 'docked', 'the bar opens it docked: the first open mode');
  const n = mk({ w: 1000 }); assert.equal(n.cw.el.dataset.mode, 'floating', 'under 1,100 px the docked first open floats'); assert.equal(n.cw.mode, 'docked');
  const p = mk({ w: 390, h: 844 }); assert.equal(p.cw.el.dataset.mode, 'minimized', 'a phone: the bar above the bottom tabs'); p.cw.bar.fire('click'); assert.equal(p.cw.el.dataset.mode, 'sheet');
  p.win.resize(1440); assert.equal(p.cw.el.dataset.mode, 'docked', 'opened on a phone, a desktop shows it docked');
  const src = fs.readFileSync(path.join(DASH, 'cwindow.mjs'), 'utf8');
  assert.doesNotMatch(src, /\baside\b|'controller'|Controller page/, 'no rule of a page that shows the conversation');
});

test('X2c a taken send stays said in the window\'s head until its turn (inbox-live S3)', () => {
  const h = mk(); h.cw.set('floating');
  h.cw.status({ running: true, busy: false, queued: 0 }); assert.equal(stateOf(h.cw), 'session open', 'the status\'s own words');
  h.cw.sent(); h.cw.status({ running: true, busy: false, queued: 1 }); assert.equal(stateOf(h.cw), 'sent / waiting for the controller to start');
  h.cw.status({ running: true, busy: false, queued: 1 }); assert.equal(stateOf(h.cw), 'sent / waiting for the controller to start', 'a repaint before the turn: the line holds');
  assert.match(h.cw.bar.textContent, /sent \/ waiting/, 'the bar says it too');
  h.cw.status({ running: true, busy: true, since: 0, doing: 'thinking', queued: 0 }); assert.match(stateOf(h.cw), /^thinking · 0:00/, 'the status shows the turn');
  h.cw.status({ running: true, busy: false, queued: 0 }); assert.equal(stateOf(h.cw), 'session open', 'the turn over: the status\'s words again');
  h.cw.sent(); h.cw.status({ running: false, busy: false, queued: 0 }); assert.equal(stateOf(h.cw), 'sent / no turn is running', 'a send the status knows nothing of');
});

// ---- controller-window X2d (X2-PLAN 3, RM-a-104): the panel takes the old page's other jobs and every link opens it. One act, cw-panel
// (optional id), opens it on Needs you; under all projects the window shows the panel only (GET /api/inbox?project=all: every project's
// questions, each tagged with its project) and the conversation says "choose a project"; a reply record lands in its open thread in the
// panel at once (pages/inbox-acts.mjs recLand finds the card wherever it is shown, the page's or the panel's).
const noteOf = cw => cw.el.find(c => c.classList.contains('cw-pick'));
test('X2d under all projects the window shows the panel only: every project\'s questions, the conversation says "choose a project"', async () => {
  const loads = [], reads = [], h = mk({ inbox: async v => { loads.push(v); return `<p>${v}</p>`; }, home: async p => { reads.push(p); return FEED; }, view: spyView() });
  await flush(); const fed = reads.length; h.cw.set('floating'); h.cw.project('all'); await flush();
  assert.equal(h.cw.el.hidden, false, 'the window is there under all projects'); assert.equal(panelOf(h.cw).hidden, false, 'with its panel, no button needed');
  assert.equal(viewBtn(h.cw, 'Needs you').getAttribute('aria-pressed'), 'true'); assert.equal(loads.at(-1), 'needs', 'read (the index: GET /api/inbox?project=all)');
  assert.equal(h.cw.box.parentNode.hidden, true, 'no box: no conversation to write to'); assert.equal(h.chat.parentNode.hidden, true, 'no conversation');
  assert.equal(noteOf(h.cw).hidden, false); assert.match(noteOf(h.cw).textContent, /choose a project/i, 'the conversation\'s place says why');
  assert.equal(toggle(h.cw).hidden, true, 'the Inbox button would close the only thing shown'); assert.equal(reads.length, fed, 'no feed read: all projects have no one chat');
  assert.equal(h.cw.bar.find(c => c.classList.contains('cw-proj')).textContent, 'all projects');
  h.cw.set('minimized'); assert.equal(h.cw.el.hidden, false, 'minimized: the bar, with the count'); h.cw.set('floating');
  h.cw.project('norn'); await flush(); assert.equal(noteOf(h.cw).hidden, true); assert.equal(h.chat.parentNode.hidden, false, 'one project: the conversation again');
  assert.ok(reads.length > fed, 'and its feed read');
  // a phone: the sheet's Chat tab says it too
  const p = mk({ w: 390, h: 844, inbox: async v => `<p>${v}</p>` }); p.cw.project('all'); p.cw.question(); await flush();
  assert.equal(p.cw.el.dataset.mode, 'sheet'); assert.equal(panelOf(p.cw).hidden, false); tabOf(p.cw, 'Chat').fire('click'); assert.equal(noteOf(p.cw).hidden, false);
  // the index hands 'all' to the window (no project = none yet) and reads the panel for it from the Inbox's route
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /cwin\.project\(S\.project\)/, 'all projects is a project to the window'); assert.match(html, /\/api\/inbox\?\$\{q\}/);
});

test('X2d the act cw-panel opens the panel on Needs you, on a question or a card when it names one', async () => {
  const loads = [], h = mk({ inbox: async v => { loads.push(v); return `<p>${v}</p>`; } }); h.cw.set('floating'); h.cw.set('minimized');
  h.cw.question(); await flush();
  assert.equal(h.cw.el.dataset.mode, 'floating', 'opened'); assert.equal(panelOf(h.cw).hidden, false); assert.equal(viewBtn(h.cw, 'Needs you').getAttribute('aria-pressed'), 'true');
  assert.equal(panelOf(h.cw).dataset.q, undefined, 'no id: nothing marked'); assert.deepEqual(loads, ['needs']);
  viewBtn(h.cw, 'Orders').fire('click'); await flush(); h.cw.question('inbox-speed'); await flush();
  assert.equal(viewBtn(h.cw, 'Needs you').getAttribute('aria-pressed'), 'true', 'back on Needs you'); assert.equal(panelOf(h.cw).dataset.q, 'inbox-speed', 'a card id is marked too');
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  const ids = [];
  pageActions({ count() {} })['cw-panel']({ dataset: { id: 'Q-1' } }, { cwin: { question: id => ids.push(id) } });
  assert.deepEqual(ids, ['Q-1']);
  assert.match(html, /<button class="ghost" id="needs-btn" data-act="cw-panel"/, 'the phone header\'s needs button opens the panel');
  assert.doesNotMatch(html, /tab=inbox/, 'no link to a page of questions: the panel is their one place');
});

test('X2d a reply record lands in its open thread in the panel at once; a run beat reads the answerer\'s heartbeat while a reply is on its way there', () => {
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8'), on = html.slice(html.indexOf("for (const k of ['rec', 'pulse'"), html.indexOf("es.addEventListener('chat'"));
  assert.match(on, /if \(k === 'rec'\) \{ recLand\(d\.records, C\); cwin\.inboxPoke\(\); \}/, 'every records line: lands in its thread in the panel, then the panel reads again');
  assert.match(on, /else if \(k === 'derived' && refetchFor\('lanes', keysOf\(k, d\)\)\.page\) cwin\.inboxPoke\('now'\);/, 'the Now rows are the lanes\' lines: read again when the Lanes page is');
  assert.doesNotMatch(on, /S\.tab === 'inbox'/, 'on every page');
  assert.match(on, /k === 'pulse' && document\.querySelector\('#cwin \.cw-inbox:not\(\[hidden\]\) \.qlive'\)/, 'the heartbeat: a reply on its way in the shown panel (X2e: no page draws one)');
  const acts = fs.readFileSync(path.join(DASH, 'pages', 'inbox-acts.mjs'), 'utf8'), land = acts.slice(acts.indexOf('export function recLand'), acts.indexOf('export function livePaint'));
  assert.match(land, /document\.getElementById\('q-' \+ r\.id\)/, 'the card by its one id: the panel draws each card once');
});

// ---- M1b (RM-a-104, PLAN 3.5 + 3.8): the window's project switcher. A select in its head lists the registered projects; a pick shows that
// project's conversation in the window (its feed, its chat: o.open) and leaves the page and the header's project alone. The pick is kept per
// device with the header's project it was made under, until the header changes project
const switchOf = cw => cw.el.find(c => c.classList.contains('cw-switch'));
const pickIn = (cw, p) => { const sw = switchOf(cw); sw.value = p; sw.fire('change'); };
test('M1b picking another project in the window\'s head shows that project\'s conversation and keeps the page where it is', async () => {
  const opens = [], reads = [], view = spyView(), h = mk({ view, open: p => opens.push(p), home: async p => { reads.push(p); return { ...FEED, events: [] }; } });
  h.cw.set('floating'); h.cw.projects(['norn', 'sappers', 'kestrel']); await flush();
  const sw = switchOf(h.cw); assert.ok(sw, 'a switcher in the head'); assert.equal(sw.parentNode.classList.contains('cw-head'), true); assert.equal(sw.hidden, false);
  assert.equal(sw.tagName, 'SELECT'); assert.equal(sw.getAttribute('aria-label'), 'Project of this window'); assert.equal(sw.value, 'norn', 'it shows the header\'s project');
  assert.equal(h.cw.shows, 'norn'); assert.deepEqual(opens, ['norn'], 'the first project re-points the chat once');
  pickIn(h.cw, 'sappers'); await flush();
  assert.equal(h.cw.shows, 'sappers'); assert.deepEqual(opens, ['norn', 'sappers'], 'the window\'s chat mount re-pointed to sappers (o.open)');
  assert.equal(reads.at(-1), 'sappers', 'its feed is sappers\'s'); assert.match(h.cw.bar.textContent, /sappers/); assert.equal(sw.value, 'sappers');
  assert.equal(h.cw.el.dataset.mode, 'floating', 'the window stays as it was');
  h.cw.project('norn'); assert.equal(h.cw.shows, 'sappers', 'a page paint (the same header project) keeps the pick'); assert.deepEqual(opens, ['norn', 'sappers']);
  pickIn(h.cw, 'norn'); assert.equal(h.cw.shows, 'norn', 'back to the header\'s own'); assert.deepEqual(opens, ['norn', 'sappers', 'norn']);
  // the index: the pick re-points the conversation, the sends and the picker go to the window's project, the page and the header stay
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8'), on = html.slice(html.indexOf('open: p =>'), html.indexOf('\n', html.indexOf('open: p =>')));
  assert.match(on, /chatView\.open\(p\)[^\n]*cwStream\(p\)/, 'the window\'s chat mount re-pointed, its live lines with it'); assert.doesNotMatch(on, /S\.project =|render\(|goTo\(|history\./, 'the page stays where it is');
  assert.match(html, /post\('\/api\/chat\/send', \{ project: cwin\.shows, text \}\)/, 'his words go to the project the window shows');
  assert.match(html, /const pickNow = [^\n]*\n\s*return post\('\/api\/chat\/pick', \{ project: cwin\.shows,/, 'the picker\'s post names the window\'s project (cwin.shows)');
  const defaults = [];
  await pageActions({ count() {} })['chat-default']({}, { act: fn => fn(), pickNow() {}, post: (...a) => defaults.push(a), cwin: { shows: 'k', feedPoke() {} } });
  assert.deepEqual(defaults, [['/api/chat/default', { project: 'k' }]]);
  // its live lines: the page's stream is the header's one project, so another project's lines ride a stream of its own while the two differ
  const ws = html.slice(html.indexOf('function cwStream'), html.indexOf('\n}', html.indexOf('function cwStream')));
  assert.match(ws, /p === S\.project \|\| S\.project === 'all'/, 'none while the window shows the header\'s project'); assert.match(ws, /new EventSource\(`\/api\/stream\?project=\$\{encodeURIComponent\(p\)\}`\)/);
  assert.match(ws, /addEventListener\('chat'[^\n]*chatView\.event\(d\)/, 'its chat lines go to the conversation'); assert.match(ws, /cwin\.feedPoke\(\)/, 'its records poke the window\'s feed');
});

test('M1b the window remembers the picked project per device until the header changes project', () => {
  const store = memStore(), h = mk({ store }); h.cw.projects(['norn', 'sappers', 'kestrel']); pickIn(h.cw, 'sappers');
  assert.deepEqual(JSON.parse(store.m.get(KEY)).pick, { on: 'norn', to: 'sappers' }, 'kept with the header\'s project it was picked under');
  const opens = [], again = mk({ store, open: p => opens.push(p) }); again.cw.projects(['norn', 'sappers', 'kestrel']);
  assert.equal(again.cw.shows, 'sappers', 'a reload under the same header project shows the pick'); assert.equal(opens.at(-1), 'sappers');
  again.cw.project('kestrel'); assert.equal(again.cw.shows, 'kestrel', 'the header changed project: the window follows it'); assert.equal(JSON.parse(store.m.get(KEY)).pick, null, 'and the pick is gone');
  again.cw.project('norn'); assert.equal(again.cw.shows, 'norn', 'not back to the old pick');
  const s2 = memStore(), a = mk({ store: s2 }); a.cw.projects(['norn', 'sappers']); pickIn(a.cw, 'sappers'); a.cw.project('all');
  assert.equal(a.cw.shows, 'all', 'all projects is a header change too'); assert.equal(switchOf(a.cw).hidden, true, 'under all projects no switcher (the panel only, X2d)');
  const s3 = memStore(), b = mk({ store: s3 }); b.cw.projects(['norn', 'sappers']); pickIn(b.cw, 'sappers');
  const c = mk({ store: s3 }); c.cw.project(null); c.cw.project('norn'); c.cw.projects(['norn', 'sappers']); assert.equal(c.cw.shows, 'sappers', 'no project yet (the boot) is no change');
  for (const bad of ['{"pick":"sappers"}', '{"pick":{"on":1,"to":"sappers"}}']) { const s = memStore(); s.setItem(KEY, bad); const x = mk({ store: s }); x.cw.projects(['norn', 'sappers']); assert.equal(x.cw.shows, 'norn', bad); }
});

test('M1b the switcher lists only registered projects', () => {
  const opens = [], h = mk({ open: p => opens.push(p) }); h.cw.set('floating');
  assert.equal(switchOf(h.cw).hidden, true, 'the registry not read yet: no switcher, the name only');
  h.cw.projects(['norn', 'sappers']);
  assert.deepEqual(switchOf(h.cw).children.map(o => [o.tagName, o.value, o.textContent]), [['OPTION', 'norn', 'norn'], ['OPTION', 'sappers', 'sappers']], 'one option per registered project');
  assert.equal(h.cw.el.find(c => c.classList.contains('cw-head')).find(c => c.classList.contains('cw-proj')).hidden, true, 'the select names the project: no second name');
  pickIn(h.cw, 'ghost'); assert.equal(h.cw.shows, 'norn', 'a name not registered is no pick'); assert.deepEqual(opens, ['norn']);
  pickIn(h.cw, 'sappers'); h.cw.projects(['norn', 'kestrel']);
  assert.equal(h.cw.shows, 'norn', 'a picked project no longer registered: back to the header\'s'); assert.deepEqual(switchOf(h.cw).children.map(o => o.value), ['norn', 'kestrel']);
  const one = mk(); one.cw.set('floating'); one.cw.projects(['norn']); assert.equal(switchOf(one.cw).hidden, true, 'one project: nothing to switch to');
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8'), lp = html.slice(html.indexOf('async function loadProjects'), html.indexOf('\n}', html.indexOf('async function loadProjects')));
  assert.match(lp, /cwin\.projects\(projects\.map\(p => p\.name\)\)/, 'the registry: GET /api/projects');
});

test('M1b at 390 px the head does not overflow', () => {
  const h = mk({ w: 390, h: 844 }); h.cw.projects(['norn', 'a-project-with-a-very-long-name-indeed']); h.cw.bar.fire('click');
  assert.equal(h.cw.el.dataset.mode, 'sheet'); assert.equal(switchOf(h.cw).hidden, false, 'the sheet\'s head has the switcher');
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.cw-switch\{[^}]*flex:0 1 auto[^}]*min-width:96px[^}]*max-width:12em/, 'it shrinks, to 96 px at least (the name readable: cw-looks F3), never wider than the bar\'s name');
  assert.match(css, /\.cw-head\{[^}]*min-width:0[^}]*overflow:hidden/, 'the head itself shrinks to the sheet and never scrolls');
});

// ---- cw-looks B2 (RM-b-99, LOOK F2 F7 F11 F14 F15 F16 F17 F19 F21 F24 F27): the two rows under the head drawn with icons.mjs (the filters, the
// panel's views), the panel's close, the edges, and three bugs the look found (Max from Dock with a stale top, a click that widened a
// floating window by the panel again, the panel after the thread in the Tab order)
test('B2 the filter row: six icons with "Show: <name>", the pressed one with its word, the bell with the count', () => {
  const h = mk(); h.cw.set('floating'); h.cw.count(5);
  const FI = [['all', 'everything', 'layers'], ['talk', 'you + controller', 'chat'], ['needs', 'needs you', 'bell'], ['checkin', 'check-ins', 'clock'], ['run', 'runs', 'play'], ['merge', 'merges', 'merge']];
  for (const [f, name, ic] of FI) {
    const b = filterBtn(h.cw, f), on = f === 'all';
    assert.ok(b.innerHTML.startsWith(icon(ic)), `${f}: the ${ic} icon`); assert.equal(b.textContent, '', `${f}: no bare text`);
    assert.equal(b.title, f === 'needs' ? 'Show: needs you, 5' : `Show: ${name}`, `${f}: its plain name in the title`); assert.equal(b.getAttribute('aria-label'), b.title, `${f}: the same aria-label`);
    assert.equal(b.innerHTML.includes(`<span>${name}</span>`), on, `${f}: its word only when pressed`);
  }
  assert.match(filterBtn(h.cw, 'needs').innerHTML, /<b class="cw-n">5<\/b>$/, 'the count beside the bell');
  filterBtn(h.cw, 'run').fire('click');
  assert.match(filterBtn(h.cw, 'run').innerHTML, /<span>runs<\/span>/, 'pressed: its word'); assert.doesNotMatch(filterBtn(h.cw, 'all').innerHTML, /<span>/, 'no longer pressed: the icon');
  h.cw.count(0); assert.doesNotMatch(filterBtn(h.cw, 'needs').innerHTML, /cw-n/, 'no count at 0'); assert.equal(filterBtn(h.cw, 'needs').title, 'Show: needs you');
});

test('B2 the view row is the panel\'s head: icon + word, Needs you with the count, and a close X that sets the panel off and keeps it', async () => {
  const store = memStore(), h = mk({ store, inbox: async v => `<p>${v}</p>` }); h.cw.set('floating'); h.cw.count(5); toggle(h.cw).fire('click'); await flush();
  for (const [name, ic] of [['Needs you', 'bell'], ['Now', 'play'], ['Orders', 'orders'], ['Resolved', 'done']]) {
    const b = viewBtn(h.cw, name); assert.ok(b.innerHTML.startsWith(icon(ic)), `${name}: the ${ic} icon`); assert.ok(b.innerHTML.includes(`<span>${name}</span>`), `${name}: and its word`);
  }
  assert.match(viewBtn(h.cw, 'Needs you').innerHTML, /<b class="cw-n">5<\/b>$/, 'the count where one switches'); assert.doesNotMatch(viewBtn(h.cw, 'Now').innerHTML, /cw-n/);
  const x = h.cw.el.find(c => c.dataset.cwp === 'close');
  assert.ok(x, 'a close button'); assert.equal(x.parentNode.classList.contains('cw-views'), true, 'at the end of the view row'); assert.equal(x.parentNode.children.at(-1), x);
  assert.equal(x.title, 'Close the inbox panel'); assert.equal(x.getAttribute('aria-label'), 'Close the inbox panel'); assert.equal(x.innerHTML, icon('close'));
  x.fire('click');
  assert.equal(panelOf(h.cw).hidden, true, 'closed'); assert.equal(JSON.parse(store.m.get(KEY)).panel, false, 'and kept'); assert.equal(toggle(h.cw).getAttribute('aria-pressed'), 'false');
  assert.equal(h.cw.el.style.width, '452px', 'the window back to its own width');
});

test('B2 N1 the head\'s state dot carries the full state line in its title and aria-label', () => {
  const clock = { t: 2_000 }, h = mk({ clock }); h.cw.set('floating');
  h.cw.status({ busy: true, doing: 'running Bash', since: 0 });
  const dot = h.cw.el.find(c => c.classList.contains('cw-head')).find(c => c.classList.contains('cw-dot'));
  assert.equal(dot.title, 'running Bash · 0:02'); assert.equal(dot.getAttribute('aria-label'), 'running Bash · 0:02'); assert.equal(dot.getAttribute('role'), 'img', 'a labelled image, read by a screen reader');
});

test('B2 F17 a press and release inside a floating window with the panel open keeps its width', async () => {
  const store = memStore(), h = mk({ store, inbox: async v => `<p>${v}</p>` }); h.cw.set('floating'); toggle(h.cw).fire('click'); await flush();
  assert.equal(h.cw.el.style.width, '960px');
  panelOf(h.cw).fire('pointerdown'); for (const fn of h.win.on.pointerup) fn();
  assert.equal(h.cw.el.style.width, '960px', 'the placed width stays'); assert.equal(JSON.parse(store.m.get(KEY)).w, 452, 'and the kept width (without the panel)');
  // a real resize with the panel open keeps the width without the panel's
  panelOf(h.cw).fire('pointerdown'); h.cw.el.style.width = '1060px'; for (const fn of h.win.on.pointerup) fn();
  assert.equal(JSON.parse(store.m.get(KEY)).w, 552, 'the panel\'s 508 px are not kept'); assert.equal(h.cw.el.style.width, '1060px');
});

test('B2 F16 docked -> maximized reads top() after the page lost the dock\'s class', () => {
  const h = mk({ top: doc => (doc.documentElement.classList.contains('cw-docked') ? 180 : 100) }); h.cw.set('docked');
  h.cw.set('maximized'); assert.equal(h.doc.documentElement.style.getPropertyValue('--cw-top'), '100px', 'the header unwrapped, not the docked one');
});

test('B2 F21 the panel stands before the conversation in the window\'s element order (the Tab order)', () => {
  const h = mk(), kids = h.cw.el.children, at = cls => kids.findIndex(c => c.classList.contains(cls));
  assert.ok(at('cw-inbox') >= 0 && at('cw-inbox') < at('cw-body'), `inbox ${at('cw-inbox')} before the conversation ${at('cw-body')}`);
  assert.ok(at('cw-inbox') < at('cw-filters'), 'and before the filters');
});

test('B2 F24 under 1,100 px a window with the panel takes the maximized place', async () => {
  const h = mk({ w: 1000, inbox: async v => `<p>${v}</p>` }); h.cw.set('floating');
  assert.equal(h.cw.el.dataset.mode, 'floating', 'no panel: it floats');
  toggle(h.cw).fire('click'); await flush(); assert.equal(h.cw.el.dataset.mode, 'maximized', 'with the panel: under the tabs, not over them'); assert.equal(h.cw.mode, 'floating', 'the choice stays');
  assert.equal(h.cw.el.style.width, '', 'no floating box');
  h.win.resize(1440); assert.equal(h.cw.el.dataset.mode, 'floating', 'wide again, it floats with its panel'); assert.equal(h.cw.el.style.width, '960px');
});

test('B2 the edges: one row of filters, the docked frame on the left only, hard shadows, thin themed scrollbars, one grip, a centred max column', () => {
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), norn = fs.readFileSync(path.join(DASH, 'norn', 'norn.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.cw-filters\{[^}]*flex-wrap:nowrap/, 'the filters one row'); assert.match(css, /\.cw-views\{[^}]*flex-wrap:nowrap/, 'the views one row');
  assert.match(css, /\.cw\{[^}]*scrollbar-color:var\(--[a-z-]+\) var\(--[a-z-]+\)/, 'scrollbars in the theme\'s colours'); assert.match(css, /scrollbar-width:thin/, 'thin');
  assert.match(css, /\.cw-box textarea\{[^}]*resize:none/, 'one grip: the window\'s'); assert.match(css, /\.cw\[data-mode=maximized\][^{]*\{[^}]*860px/, 'maximized: a column of 860 px at most');
  assert.match(norn, /:root\.norn \.cw\[data-mode=docked\] \{[^}]*border-image-width: 0 0 0 calc\(8 \* var\(--px\)\)/, 'F27: docked, the frame\'s image on the left only');
  const shadows = [...norn.matchAll(/(:root\.norn[^{}]*\.cw[^{}]*)\{[^}]*box-shadow:\s*([^;}]+)/g)].filter(m => m[2].trim() !== 'none');
  assert.ok(shadows.some(m => /floating/.test(m[1])) && shadows.some(m => /minimized/.test(m[1])), `a shadow under the floating window and the bar: ${shadows.map(m => m[1]).join(' | ')}`);
  for (const [, sel, v] of shadows) assert.match(v.trim(), /^(calc\(-?\d+ \* var\(--px\)\)|0) (calc\(-?\d+ \* var\(--px\)\)|0) 0 var\(--[a-z-]+\)$/, `${sel}: hard (no blur), a palette variable`);
  assert.match(norn, /:root\.norn \.cw\[data-mode=docked\] \.cw-inbox \{[^}]*border-image:/, 'F7: docked, the panel has the frame\'s left edge');
});

// cw-scroll B9 (RM-b-99, the owner 9 Dec: the controller chat "always starts scrolled to the very beginning"): a desktop's window is open
// (docked) when the page loads, and its tail comes after - nobody opened it from the bar, so the window's own put-back never ran. The view
// owns the place (chatview.mjs): the first fill ends at the newest, and the window asks the view for the place when the chat shows again
test('B9 a window that is open when the tail arrives ends at the newest; minimized and opened again it is still there, a place he chose is kept', async () => {
  const tail = Array.from({ length: 30 }, (_, k) => ({ ts: new Date(Date.UTC(2026, 11, 9, 10, k)).toISOString(), kind: k % 2 ? 'text' : 'owner', text: `line ${k}` }));
  const h = mk({ tail }), gap = () => h.chat.scrollHeight - h.chat.scrollTop - h.chat.clientHeight;
  assert.equal(h.cw.el.dataset.mode, 'docked', 'a desktop\'s window is open at the page\'s load');
  await flush();
  assert.equal(h.cv.project, 'norn', 'the tail came'); assert.ok(gap() <= 0, `the thread at its newest (scrollTop ${h.chat.scrollTop}, scrollHeight ${h.chat.scrollHeight})`);
  h.cw.set('minimized'); h.chat.scrollTop = 0; h.cw.set('docked');   // a node hidden (display: none) loses its offset
  assert.ok(gap() <= 0, 'opened from the bar: at the newest again');
  h.chat.scrollTop = 700; h.chat.fire('scroll'); h.cw.set('minimized'); h.chat.scrollTop = 0; h.cw.set('floating');
  assert.equal(h.chat.scrollTop, 700, 'a place the reader chose is kept over minimize');
});

// cw-scroll B13 (RM-b-99, the controller's look at B12): in the phone sheet a path's copy control was a framed 44 x 44 box inside the sentence -
// norn.css's button frame (0,2,1) under the sheet's rule, the line pushed apart, 44 px between the path and the next word. The sheet's rule
// draws no frame and no fill, keeps its 44 px box (the thumb's) but takes 24 px of the flow (-10 px each side) and no height (its margin box
// is 0 tall); B12's icon-at-the-foot rule is gone; the path's own stacking is off in the sheet, so the prose's links paint (and are hit) above
// the box that reaches over them (cwindow-page.test.mjs measures it)
test('B13 the sheet\'s copy control: no frame, no fill, 24 px in the flow, no line height; B12\'s foot rule gone', () => {
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = css.match(/\.cw\[data-mode=sheet\] \.pcopy\{([^}]*)\}/)?.[1] ?? '';
  assert.match(rule, /min-width:44px/); assert.match(rule, /min-height:44px/);
  assert.match(rule, /(^|;)border:(0|none)(;|$)/, `no frame (norn.css's button rule loses to the sheet's): ${rule}`);
  assert.match(rule, /(^|;)background:(none|transparent)(;|$)/, `no fill: ${rule}`);
  assert.match(rule, /(^|;)margin:-22px -10px(;|$)/, `24 px of the flow (44 - 2 x 10) and a margin box 0 tall: ${rule}`);
  assert.doesNotMatch(css, /\.pcopy\{[^}]*align-items:flex-end/, 'B12\'s icon-at-the-foot rule is gone');
  assert.match(css, /\.cw\[data-mode=sheet\] \.ppath\{position:static\}/, 'the box paints with the text, under the prose\'s links');
});

// cw-scroll B14 (RM-b-99): the copy act (pages/inbox-acts.mjs copy-path) wrote the character "⧉" back after its tick, over the copy icon a
// path's control holds since cw-looks B5; and in the sheet B13's 44 px boxes overlap a line apart, so of two icons stacked within 22 px the
// later control took a tap at the earlier one's middle (B13's open case). The click names the control the browser hit; the act copies the
// control whose box holds the click's point and whose middle is nearest to it (copyPick), and puts back the markup it showed before the tap
const copyBox = (left, top) => ({ left, top, width: 44, height: 44 });
test('B14 copyPick: of the copy boxes holding the point, the one whose middle is nearest; one box or no point: the named one', async () => {
  const { copyPick } = await import('../engine/dash/pages/inbox-acts.mjs'), up = copyBox(122, 660), lo = copyBox(136, 681), both = [['up', up], ['lo', lo]];
  assert.equal(copyPick('lo', both, { x: 144, y: 682 }), 'up', 'at the upper middle: the upper, though the lower was hit (paints later)');
  assert.equal(copyPick('up', both, { x: 158, y: 703 }), 'lo', 'at the lower middle: the lower');
  assert.equal(copyPick('lo', both, { x: 124, y: 662 }), 'up', 'in the upper box only: the upper');
  assert.equal(copyPick('up', both, { x: 178, y: 722 }), 'lo', 'in the lower box only: the lower');
  assert.equal(copyPick('lo', both, null), 'lo', 'no point (Enter or Space): the named one');
  assert.equal(copyPick('lo', both, { x: 5, y: 5 }), 'lo', 'a point in no box: the named one');
});

const NAV = Object.getOwnPropertyDescriptor(globalThis, 'navigator');   // node's own, put back after each row
const copyEnv = (t, clipboard) => { Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true });
  t.after(() => (NAV ? Object.defineProperty(globalThis, 'navigator', NAV) : delete globalThis.navigator)); };
test('B14 the copy act: copies the control\'s text, shows the tick icon, and after 1.2 s exactly the markup it had; a second tap inside never keeps the tick', async t => {
  const { acts } = await import('../engine/dash/pages/inbox-acts.mjs'), got = [], errs = [], c = { err: m => errs.push(m) };
  copyEnv(t, { writeText: x => { got.push(x); return Promise.resolve(); } }); t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = icon('copy'), b = { dataset: { copy: 'engine/lib/look.mjs' }, innerHTML: first };
  acts['copy-path'](b, c, { detail: 0 }); await flush();
  assert.deepEqual(got, ['engine/lib/look.mjs']); assert.equal(b.innerHTML, icon('tick'), 'the tick icon');
  t.mock.timers.tick(600); acts['copy-path'](b, c, { detail: 0 }); await flush(); assert.equal(b.innerHTML, icon('tick'), 'tapped again: the tick');
  t.mock.timers.tick(1199); assert.equal(b.innerHTML, icon('tick'), 'the tick for 1.2 s after the last tap');
  t.mock.timers.tick(1); assert.equal(b.innerHTML, first, 'then exactly the markup before the first tap'); assert.ok(!b.innerHTML.includes('⧉'));
  const s = { dataset: { copy: 'brief' }, innerHTML: '⧉' }; acts['copy-path'](s, c); await flush(); t.mock.timers.tick(1200);
  assert.equal(s.innerHTML, '⧉', 'the Slop page\'s "Copy as brief" keeps its character'); assert.deepEqual(errs, []);
});

test('B14 the copy act with no clipboard (plain http) or a refused one says why on the page', async t => {
  const { acts } = await import('../engine/dash/pages/inbox-acts.mjs'), errs = [], c = { err: m => errs.push(m) }, b = { dataset: { copy: 'x.mjs' }, innerHTML: icon('copy') };
  copyEnv(t, undefined); acts['copy-path'](b, c); await flush();
  assert.equal(errs.length, 1, 'no clipboard: one error line'); assert.match(errs[0], /^Copy failed: /); assert.equal(b.innerHTML, icon('copy'));
  copyEnv(t, { writeText: () => Promise.reject(new Error('NotAllowed')) }); acts['copy-path'](b, c); await flush();
  assert.deepEqual(errs, [errs[0], errs[0]], 'a refusal: the same line'); assert.equal(b.innerHTML, icon('copy'));
});

test('B14 index.html\'s one click listener hands the click to the act (its point picks the copy control)', () => {
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /const ab = e\.target\.closest\('\[data-act\]'\), af = ab && ACTS\[ab\.dataset\.act\]; if \(af\) \{ af\(ab, C, e\); return; \}/);
  const event = { clientX: 12 }, table = pageActions({ count() {} }, { example: { acts: { point: (b, c, e) => e } } });
  assert.equal(table.point({}, {}, event), event, 'the counting wrapper hands the click on too');
});

// ---- X2e round 3 (Q-b-179): the window's typed words live through a reload. index.html keeps #main's drafts only, and the window hangs on
// the body: a panel answer box or the chat box holding words held the self-reload for ever (unsaved), and the refused send's "Reload (your
// text is kept)" emptied them. The window's own store keeps them now: noted on input, keyed by the window's project, handed over a reload
// (kept / keep), put back in the chat box at once and in a panel box by the fill that draws it, dropped on a send or when the box is gone.
// the panel's list on the fake: its markup's elements with an id as nodes (in the window for its events); querySelectorAll = its textareas
function boxesOn(cw) {
  const list = cw.el.find(c => c.classList.contains('cw-inlist')); let h = '', kids = [];
  Object.defineProperty(list, 'innerHTML', { configurable: true, get: () => h, set: v => { h = v; kids = [...String(v).matchAll(/<([a-z]+) id="([^"]+)"/g)].map(m => { const t = new El(m[1]); t.id = m[2]; t.parentNode = list; return t; }); } });
  const boxes = () => kids.filter(t => t.tagName === 'TEXTAREA');
  list.querySelectorAll = boxes; list.querySelector = s => kids.find(t => '#' + t.id === s) ?? null; return boxes;
}
const viaJSON = x => JSON.parse(JSON.stringify(x));   // sessionStorage's road

test('X2e r3 the chat box\'s typed words are kept by the window, keyed by its project: over a reload they are back at once; a send drops them', () => {
  const h = mk(), b = h.cw.box;
  assert.equal(h.cw.keeps(b), false, 'an empty box: nothing to keep');
  b.value = 'hello there'; b.fire('input');
  assert.equal(h.cw.keeps(b), true, 'typed words are kept (index.html unsaved: no hold on them)');
  b.value = 'set by no hand'; assert.equal(h.cw.keeps(b), false, 'words the store does not hold are not kept'); b.value = 'hello there';
  const k = viaJSON(h.cw.kept());
  const h2 = mk({ store: h.store }); h2.cw.keep(k);
  assert.equal(h2.cw.box.value, 'hello there', 'after the reload the chat box has its words'); assert.equal(h2.cw.keeps(h2.cw.box), true);
  // the window's project, never the page: another project's chat box has its own words
  h.cw.project('kestrel'); assert.equal(b.value, '', 'kestrel\'s controller has no draft'); b.value = 'to kestrel'; b.fire('input');
  h.cw.project('norn'); assert.equal(b.value, 'hello there', 'norn\'s draft is back');
  h.cw.drop('cw-text'); assert.equal(h.cw.keeps(b), false, 'sent: dropped');
  const h3 = mk({ store: h.store }); h3.cw.keep(viaJSON(h.cw.kept())); assert.equal(h3.cw.box.value, '', 'a sent line is not put back by the next reload');
  h3.cw.project('kestrel'); assert.equal(h3.cw.box.value, 'to kestrel');
});

test('X2e r3 a panel answer box\'s words: kept over a re-read and a reload (the panel open again on its view), dropped on a send or once its question is gone', async () => {
  let rows = '<div id="q-Q-1"><textarea id="ans-Q-1"></textarea></div>';
  const h = mk({ inbox: async v => (v === 'needs' ? rows : `<p>${v}</p>`) }), kids = boxesOn(h.cw);
  toggle(h.cw).fire('click'); await flush();
  const t = kids()[0]; t.value = 'second thought'; t.fire('input');
  assert.equal(h.cw.keeps(t), true, 'a panel box with typed words is kept');
  rows += '<p>a new card</p>'; h.cw.inboxPoke(); await flush();
  assert.notEqual(kids()[0], t, 'a new read drew a new box'); assert.equal(kids()[0].value, 'second thought', 'with the words of the one place that holds them');
  const k = viaJSON(h.cw.kept());
  const h2 = mk({ store: h.store, inbox: async v => (v === 'needs' ? rows : `<p>${v}</p>`) }), kids2 = boxesOn(h2.cw); h2.cw.keep(k); await flush();
  assert.equal(panelOf(h2.cw).hidden, false, 'the reload opens the panel again (kept per device)');
  assert.equal(kids2()[0]?.value, 'second thought', 'its first fill puts the words back');
  h2.cw.drop('ans-Q-1'); assert.equal(h2.cw.keeps(kids2()[0]), false, 'an answer sent: dropped');
  // answered meanwhile: the needs view draws its box no more, so the kept words go (not kept for ever)
  rows = '<p>all clear</p>'; h.cw.inboxPoke(); await flush();
  assert.deepEqual(h.cw.kept().typed, [], 'a kept draft whose box never comes back is dropped');
  // a phone: the sheet's Inbox tab and the view are handed over the reload too (they are not kept per device)
  rows = '<div id="q-Q-1"><textarea id="ans-Q-1"></textarea></div>';
  const p = mk({ w: 390, h: 844, inbox: async v => (v === 'needs' ? rows : `<p>${v}</p>`) }), pk = boxesOn(p.cw); p.cw.question('Q-1'); await flush();
  pk()[0].value = 'on the phone'; pk()[0].fire('input');
  const p2 = mk({ w: 390, h: 844, store: p.store, inbox: async v => (v === 'needs' ? rows : `<p>${v}</p>`) }), pk2 = boxesOn(p2.cw); p2.cw.keep(viaJSON(p.cw.kept())); await flush();
  assert.equal(tabOf(p2.cw, 'Inbox').getAttribute('aria-selected'), 'true', 'the sheet is on its Inbox tab again'); assert.equal(pk2()[0]?.value, 'on the phone');
});

test('X2e r3 index.html: unsaved() passes a window box the window keeps, reloadKeep hands the window\'s words over, the boot gives them back first, a send drops them', () => {
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8'), acts = fs.readFileSync(path.join(DASH, 'pages', 'inbox-acts.mjs'), 'utf8');
  assert.match(html, /const unsaved = [^\n]*\n[^\n]*cwin\.keeps\(el\)/, 'a window box whose words the window keeps does not hold the self-reload');
  assert.match(html, /function reloadKeep\(\) \{[^\n]*\n[^\n]*cw: cwin\.kept\(\)/, 'the reload keeps them');
  assert.match(html, /\(async \(\) => \{\s*const kept = keptTake\(\); if \(kept\?\.cw\) cwin\.keep\(kept\.cw\);/, 'handed back before the projects load (the window\'s first fill)');
  assert.match(html, /t\.value = ''; cwin\.drop\(t\.id\);/, 'a chat line sent: its draft goes');
  assert.match(acts, /c\.cwDrop\('ans-' \+ id\)/, 'an answer sent: its draft goes'); assert.doesNotMatch(acts, /draftDrop\(null, '#ans-'/, 'no #main draft for a box #main never draws');
  assert.match(html, /cwDrop: id => cwin\.drop\(id\)/);
});

// ---- X2e round 4: a redraw of the panel's list keeps the focus of a focused option card or Answer button (inbox-live S3 "the focus in the
// group survives a live repaint"). The deleted page did it for #main; the panel's put() kept only a textarea's caret.
// the fake list: each tag of the markup with a data-id as a node (data-key / data-act read off it); querySelector finds one by its data attributes
function cardsOn({ cw, doc }) {
  const list = cw.el.find(c => c.classList.contains('cw-inlist')); let h = '', kids = [];
  Object.defineProperty(list, 'innerHTML', { configurable: true, get: () => h, set: v => { h = v; kids = [...String(v).matchAll(/<([a-z]+)((?: [a-z-]+="[^"]*")*)>/g)].filter(m => /data-id=/.test(m[2])).map(m => {
    const t = new El(m[1]); for (const [, k, x] of m[2].matchAll(/data-([a-z]+)="([^"]*)"/g)) t.dataset[k] = x; t.parentNode = list; t.focus = () => { doc.activeElement = t; }; return t; }); } });
  list.querySelectorAll = () => []; list.querySelector = s => kids.find(t => [...s.matchAll(/\[data-([a-z]+)="([^"]*)"\]/g)].every(([, k, x]) => t.dataset[k] === x) && /\[data-/.test(s)) ?? null;
  return () => kids;
}
test('X2e r4 a redraw of the panel keeps the focus of a focused option card or Answer button, found again by its question and data-key / data-act', async () => {
  let rows = '<div class="opt" data-key="a" role="radio" data-id="Q-1"></div><div class="opt" data-key="b" role="radio" data-id="Q-1"></div><button data-act="answer" data-id="Q-1"></button>';
  const h = mk({ inbox: async v => (v === 'needs' ? rows : `<p>${v}</p>`) }), kids = cardsOn(h);
  toggle(h.cw).fire('click'); await flush();
  const b = kids().find(t => t.dataset.key === 'b'); h.doc.activeElement = b;
  rows += '<p>a new question</p>'; h.cw.inboxPoke(); await flush();
  assert.notEqual(kids().find(t => t.dataset.key === 'b'), b, 'a new read drew new cards');
  assert.equal(h.doc.activeElement, kids().find(t => t.dataset.key === 'b'), 'the focus is on card b of Q-1 again');
  h.doc.activeElement = kids().find(t => t.dataset.act === 'answer'); rows += '<p>another</p>'; h.cw.inboxPoke(); await flush();
  assert.equal(h.doc.activeElement?.dataset.act, 'answer', 'and on its Answer button'); assert.equal(h.doc.activeElement, kids().find(t => t.dataset.act === 'answer'));
  h.doc.activeElement = null; rows += '<p>a third</p>'; h.cw.inboxPoke(); await flush();
  assert.equal(h.doc.activeElement, null, 'no focus in the list: none is taken');
});

// X2e r4 (inbox-live S3 at 390 px, "the answer box is not a sliver on a phone", >= 180 px): the sheet's list and its card's edges leave ~334 px,
// and a 14em field beside "Answer (a)" left the textarea under 180 (the page's column was wider). On the sheet the field takes the row, Answer under it
test('X2e r4 on the phone sheet a panel card\'s answer field takes the whole row (Answer under it), so the typed box keeps a usable width', () => {
  const css = fs.readFileSync(path.join(DASH, 'css', 'cwindow.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.cw\[data-mode=sheet\] \.qfield\{flex-basis:100%\}/);
});
