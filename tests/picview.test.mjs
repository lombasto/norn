// pictures-view S3 (RM-b-112): the picture viewer (engine/dash/picview.mjs) - a tap on a picture opens it full size inside the page, next /
// previous walk the pictures of its group inside its own question or row, Escape or close go back to the opener. The pure parts (step, bar,
// key) and the viewer on a small fake DOM: elements with a dataset, children, closest / querySelectorAll for the few selectors it uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { picStep, picBar, picKey, picWheelStop, createPicView } from '../engine/dash/picview.mjs';
import { icon } from '../engine/dash/icons.mjs';

class El {
  constructor(tag, w, cls = '', data = {}) { Object.assign(this, { tagName: tag.toUpperCase(), w, className: cls, dataset: { ...data }, children: [], parentNode: null, attrs: {}, hidden: false, open: false, on: {}, _html: '', q: new Map(), scrollTop: 0, scrollLeft: 0 }); }
  get classList() { const el = this, has = () => el.className.split(/\s+/).filter(Boolean); return { contains: c => has().includes(c), toggle: (c, on) => { el.className = [...has().filter(x => x !== c), ...((on ?? !has().includes(c)) ? [c] : [])].join(' '); } }; }
  set innerHTML(h) { this._html = String(h); this.q.clear(); } get innerHTML() { return this._html; }
  set src(v) { this.attrs.src = v; } get src() { return this.attrs.src; } setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(k, fn, how) { (this.on[k] ||= []).push(fn); (this.how ||= {})[k] = how; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; } remove() { const p = this.parentNode; if (p) p.children.splice(p.children.indexOf(this), 1); this.parentNode = null; }
  focus() { this.w.active = this; } showModal() { this.open = true; this.w.modal++; } close() { this.open = false; }
  get isConnected() { let e = this; while (e.parentNode) e = e.parentNode; return e === this.w.body; }
  is(sel) { return sel.split(',').some(s => { const [t, c] = s.trim().split('.'); return (!t || this.tagName === t.toUpperCase()) && (!c || this.classList.contains(c)); }); } closest(sel) { for (let e = this; e; e = e.parentNode) if (e.is?.(sel)) return e; return null; }
  querySelectorAll(sel) { return this.children.flatMap(c => [...(c.is(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
  querySelector(sel) { if (this._html) { if (!this.q.has(sel)) this.q.set(sel, new El('button', this.w, sel.slice(1))); return this.q.get(sel); } return this.querySelectorAll(sel)[0] ?? null; }
}
// a page: questions (article.q) holding picture buttons [group, pic]
function page(...qs) {
  const w = { modal: 0, active: null }, body = new El('body', w); w.body = body;
  const doc = { w, body, createElement: t => new El(t, w), querySelectorAll: s => body.querySelectorAll(s), get activeElement() { return w.active; } };
  const win = { addEventListener: (k, fn, cap) => { win.key = fn; win.cap = cap; } };
  const add = (bs, at = body) => { const q = at.appendChild(new El('article', w, 'q openq')); for (const [g, p] of bs) { const b = q.appendChild(new El('button', w, 'picopen', { act: 'pic-open', group: g, pic: p })); b.appendChild(new El('img', w)).attrs.src = `/api/file?path=${p}`; } return q; };
  const els = qs.map(bs => add(bs)), pv = createPicView({ doc, win });
  const dlg = () => body.children.find(c => c.id === 'picview'), part = c => dlg().children.find(x => x.classList.contains(c));
  return { doc, win, w, pv, add, els, dlg, bar: () => part('pvbar'), stage: () => part('pvstage'), img: () => part('pvstage').children[0], btns: i => els[i].querySelectorAll('.picopen') };
}
const key = (k, o = {}) => ({ key: k, ...o, stopped: 0, prevented: 0, stopImmediatePropagation() { this.stopped++; }, preventDefault() { this.prevented++; } });

test('S3c picStep stops at the first and the last picture: no wrap', () => {
  assert.equal(picStep(0, 3, -1), 0); assert.equal(picStep(2, 3, 1), 2); assert.equal(picStep(1, 3, 1), 2); assert.equal(picStep(0, 1, 1), 0); assert.equal(picStep(0, 1, -1), 0);
});

test('S3d picBar: the name and "2 of 5"; one picture has no count and no previous / next; the ends disabled; the new-tab link; the switch pressed at 100 %; escaped', t => {
  const url = '/api/file?project=k&path=C%3A%2Fa.png', h = picBar({ name: 'a.png', i: 1, n: 5, fit: true, url }); t.diagnostic(h);
  assert.ok(h.includes('>a.png<') && h.includes('2 of 5'), h); for (const d of ['-1', '1']) assert.match(h, new RegExp(`<button [^>]*data-pv="${d}"(?![^>]*disabled)[^>]*>`), `step ${d} on`);
  assert.match(h, /<a [^>]*href="\/api\/file\?project=k&amp;path=C%3A%2Fa\.png" target="_blank" rel="noopener"/, 'the one new-tab link');
  assert.match(h, /data-pv="fit" aria-pressed="false"/); assert.match(picBar({ name: 'a.png', i: 1, n: 5, fit: false, url }), /data-pv="fit" aria-pressed="true"/, 'pressed at 100 %');
  const one = picBar({ name: 'a.png', i: 0, n: 1, fit: true, url }); assert.ok(!/ of 1|data-pv="-?1"/.test(one), one); assert.match(one, /data-pv="close"/);
  assert.match(picBar({ name: 'a', i: 0, n: 3, fit: true, url }), /data-pv="-1"[^>]*disabled/); assert.match(picBar({ name: 'a', i: 2, n: 3, fit: true, url }), /data-pv="1"[^>]*disabled/);
  assert.doesNotMatch(picBar({ name: 'a', i: 2, n: 3, fit: true, url }), /data-pv="-1"[^>]*disabled/); const bad = picBar({ name: '<b>"x.png', i: 0, n: 1, fit: true, url }); assert.ok(bad.includes('&lt;b&gt;&quot;x.png') && !bad.includes('<b>'), bad);
});

test('S3e picKey: Escape closes, the arrows step, f switches; every other key is not the viewer\'s', () => {
  assert.deepEqual(['Escape', 'ArrowLeft', 'ArrowRight', 'f'].map(picKey), ['close', -1, 1, 'fit']);
  for (const k of ['a', 'Tab', 'Enter', 'constructor', 'F5']) assert.equal(picKey(k), null, k);
});

test('S3f open: the dialog shown once as a modal, at the opener\'s place among its group in its own question, Fit, focus on close', t => {
  const p = page([['q:Q-1', 'C:/a.png'], ['q:Q-2', 'C:/x.png'], ['q:Q-1', 'C:/b.png'], ['q:Q-1', 'C:/c.png']], [['q:Q-1', 'C:/a.png']]);
  p.pv.open(p.btns(0)[2]);
  assert.equal(p.w.modal, 1); assert.equal(p.dlg().open, true); assert.equal(p.dlg().hidden, false, 'hidden in step with open (the page\'s reload hold)');
  assert.deepEqual(p.pv.state(), { i: 1, n: 3, fit: true }); t.diagnostic(p.bar().innerHTML);
  assert.ok(p.bar().innerHTML.includes('2 of 3') && p.bar().innerHTML.includes('>b.png<')); assert.equal(p.img().src, '/api/file?path=C:/b.png');
  assert.equal(p.doc.activeElement, p.bar().querySelector('.pvclose'), 'focus on the close button');
  p.pv.open(p.btns(1)[0]); assert.deepEqual(p.pv.state(), { i: 0, n: 1, fit: true }, 'the same question drawn twice: its own copy only'); assert.equal(p.w.modal, 1, 'open already: not shown twice');
});

test('S3g a key the viewer handles is stopped in the capture phase and acts; closed, it stops nothing; another key passes', () => {
  const p = page([['g', 'C:/a.png'], ['g', 'C:/b.png']]); assert.equal(p.win.cap, true, 'the capture phase');
  for (const k of ['Escape', 'ArrowRight', 'f']) { const e = key(k); p.win.key(e); assert.deepEqual([e.stopped, e.prevented], [0, 0], `closed: ${k} passes`); }
  p.pv.open(p.btns(0)[0]);
  const a = key('a'); p.win.key(a); assert.deepEqual([a.stopped, a.prevented], [0, 0], 'an unhandled key passes');
  const c = key('f', { ctrlKey: true }); p.win.key(c); assert.equal(c.stopped, 0, 'Ctrl+F is the browser\'s');
  const r = key('ArrowRight'); p.win.key(r); assert.deepEqual([r.stopped, r.prevented], [1, 1]); assert.equal(p.pv.state().i, 1);
  const x = key('Escape'); p.win.key(x); assert.deepEqual([x.stopped, x.prevented], [1, 1]); assert.equal(p.dlg().open, false);
});

test('S3h close: focus back on the opener; a redrawn question: on the button with the same picture in the same group; cancel is prevented and closes', () => {
  const p = page([['q:Q-1', 'C:/a.png'], ['q:Q-1', 'C:/b.png']]);
  p.pv.open(p.btns(0)[1]); p.pv.close(); assert.equal(p.dlg().open, false); assert.equal(p.dlg().hidden, true); assert.equal(p.doc.activeElement, p.btns(0)[1]);
  p.pv.open(p.btns(0)[1]); p.els[0].remove(); p.add([['q:Q-9', 'C:/b.png']]); const q = p.add([['q:Q-1', 'C:/a.png'], ['q:Q-1', 'C:/b.png']]);
  p.pv.close(); assert.equal(p.doc.activeElement, q.querySelectorAll('.picopen')[1], 'the redrawn button of its question');
  p.pv.open(q.querySelectorAll('.picopen')[0]); const e = key('Escape'); p.dlg().on.cancel[0](e); assert.equal(e.prevented, 1); assert.equal(p.dlg().open, false);
});

test('S3i a step changes the picture, the name and the count and sets Fit again; the switch flips the stage\'s class', () => {
  const p = page([['g', 'C:/a.png'], ['g', 'C:/b.png'], ['g', 'C:/c.png']]); p.pv.open(p.btns(0)[0]);
  assert.equal(p.stage().classList.contains('pvfull'), false); p.win.key(key('f')); assert.equal(p.stage().classList.contains('pvfull'), true); assert.equal(p.pv.state().fit, false);
  p.win.key(key('ArrowRight')); assert.deepEqual(p.pv.state(), { i: 1, n: 3, fit: true }); assert.equal(p.stage().classList.contains('pvfull'), false);
  assert.equal(p.img().src, '/api/file?path=C:/b.png'); assert.ok(p.bar().innerHTML.includes('>b.png<') && p.bar().innerHTML.includes('2 of 3'));
  p.win.key(key('ArrowLeft')); p.win.key(key('ArrowLeft')); assert.equal(p.pv.state().i, 0, 'stops at the first');
});

test('S4k the new-tab link draws newtab (a square with an arrow leaving it), not go (it read as a second "next")', () => {
  const h = picBar({ name: 'a.png', i: 0, n: 2, fit: true, url: '/u' }), a = /<a class="pvbtn"[^>]*>([\s\S]*?)<\/a>/.exec(h)[1];
  assert.equal(a, icon('newtab')); assert.ok(!h.includes(icon('go')), h);
});

test('S4n picWheelStop: a stage with room lets the wheel scroll it; at an end, or with nothing to scroll, the turn that way is stopped (nothing for the page)', () => {
  const at = (top, left = 0, h = 2000, w = 2000) => ({ scrollTop: top, scrollHeight: h, clientHeight: 500, scrollLeft: left, scrollWidth: w, clientWidth: 800 });
  assert.deepEqual([picWheelStop(at(700), 0, -100), picWheelStop(at(700), 0, 100)], [false, false], 'the middle: both ways scroll');
  assert.deepEqual([picWheelStop(at(0), 0, -100), picWheelStop(at(0), 0, 100)], [true, false], 'the top'); assert.deepEqual([picWheelStop(at(1500), 0, -100), picWheelStop(at(1499.5), 0, 100)], [false, true], 'the bottom, one pixel of slack');
  assert.deepEqual([picWheelStop(at(0, 0, 500, 800), 0, -100), picWheelStop(at(0, 0, 500, 800), 0, 100)], [true, true], 'nothing to scroll');
  assert.deepEqual([picWheelStop(at(700, 600), -100, 0), picWheelStop(at(700, 600), 100, 0), picWheelStop(at(700, 0), -100, 0), picWheelStop(at(700, 1200), 100, 0)], [false, false, true, true], 'sideways the same');
});

const wheel = (target, deltaY, o = {}) => key('', { target, deltaX: 0, deltaY, ...o });
test('S4o the dialog\'s one wheel listener: Fit stops every turn; at 100 % the stage scrolls until its end; over the bar it is stopped; Ctrl+wheel is the browser\'s', () => {
  const p = page([['g', 'C:/a.png']]); assert.equal(p.dlg(), undefined, 'no dialog, no listener before an open'); p.pv.open(p.btns(0)[0]);
  assert.equal(p.dlg().on.wheel.length, 1); assert.deepEqual(p.dlg().how.wheel, { passive: false }, 'it may prevent');
  const go = e => (p.dlg().on.wheel[0](e), e.prevented), s = Object.assign(p.stage(), { scrollHeight: 2000, clientHeight: 500, scrollWidth: 800, clientWidth: 800 });
  assert.equal(go(wheel(p.img(), 100)), 1, 'Fit: stopped'); assert.equal(go(wheel(p.img(), 100, { ctrlKey: true })), 0, 'the zoom passes');
  p.win.key(key('f')); assert.equal(go(wheel(p.img(), 100)), 0, '100 % with room: the stage scrolls'); assert.equal(go(wheel(s, -100)), 1, 'at its top, up: stopped');
  s.scrollTop = 1500; assert.equal(go(wheel(p.img(), 100)), 1, 'at its bottom: stopped'); assert.equal(go(wheel(p.bar(), -100)), 1, 'over the bar: stopped');
});

test('S4p closed, PageDown passes; open, the scroll keys are the viewer\'s: Fit does nothing, 100 % scrolls the stage (a page 90 %, an arrow 40 px, Home, End)', () => {
  const p = page([['g', 'C:/a.png'], ['g', 'C:/b.png']]), k = (n, o) => { const e = key(n, o); p.win.key(e); return [e.stopped, e.prevented]; };
  assert.deepEqual(k('PageDown'), [0, 0], 'closed: passes'); p.pv.open(p.btns(0)[0]); const s = Object.assign(p.stage(), { scrollHeight: 2000, clientHeight: 500 });
  for (const n of ['PageDown', 'ArrowDown', 'Home']) assert.deepEqual(k(n), [1, 1], n); assert.equal(s.scrollTop, 0, 'Fit: no scroll');
  assert.deepEqual(k('PageDown', { altKey: true }), [0, 0], 'with Alt: passes'); p.win.key(key('f'));
  const tops = ['PageDown', 'ArrowDown', 'End', 'Home', 'PageUp'].map(n => (k(n), s.scrollTop)); assert.deepEqual(tops, [450, 490, 1500, 0, 0]);
});
