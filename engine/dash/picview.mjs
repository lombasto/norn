// pictures-view S3 (RM-b-112, the owner: "so i don't have to leave norn to view ... that includes maximizing the picture"): the picture
// viewer. A tap on a picture (pics.mjs picStrip's .picopen, the page's act pic-open) opens ONE <dialog id="picview"> as a modal - the top
// layer, above the window's phone sheet, the page behind inert: the whole picture fitted, a switch to its real size (the stage scrolls, never
// the page), previous / next among the pictures of its group (data-group) inside the opener's own question or chat row only, stopping at the
// ends (Q-b-192 a, Q-b-195 a). The page has many Escape listeners and the controller window its own, and a dialog's cancel keeps the key
// from none of them: so ONE capture listener on the window takes the viewer's keys while it is open and stops them there. Nothing behind it
// moves: a wheel turn or a scroll key scrolls the stage at 100 % until its end and is stopped there, in Fit always (touch moves no page). Pure DOM through
// `doc` and `win` (tests/picview.test.mjs's fake has the few calls used); the browser loads it as /picview.mjs (engine/lib/dashserved.mjs).
import { esc } from './cells.mjs';
import { icon } from './icons.mjs';

const base = p => String(p).split(/[\\/]/).pop(), SCOPE = 'article.q, li.ev', SWIPE = 40, K = { Escape: 'close', ArrowLeft: -1, ArrowRight: 1, f: 'fit' };
// the scroll keys: a page is 90 % of the stage (a number below 1), an arrow 40 px, Home / End its top / bottom
const SCR = { PageDown: 0.9, PageUp: -0.9, ArrowDown: 40, ArrowUp: -40, Home: -Infinity, End: Infinity };
/** the place i moved by d, held inside 0 .. n-1: no wrap from the last to the first */
export const picStep = (i, n, d) => Math.max(0, Math.min(n - 1, i + d));
/** a key -> the viewer's act (close | -1 | 1 | fit), null for a key that is not the viewer's */
export const picKey = k => (Object.hasOwn(K, k) ? K[k] : null);
/** the stage's scroll numbers and a wheel turn -> true when the stage cannot scroll that way (at its end, one pixel of slack): stop it, the page gets nothing */
export const picWheelStop = ({ scrollTop, scrollHeight, clientHeight, scrollLeft, scrollWidth, clientWidth }, dx, dy) => {
  const end = (at, max, d) => (d < 0 && at <= 1) || (d > 0 && at >= max - 1); return end(scrollTop, scrollHeight - clientHeight, dy) || end(scrollLeft, scrollWidth - clientWidth, dx); };
const btn = (pv, label, inner, more = '') => `<button type="button" class="pvbtn${pv === 'close' ? ' pvclose' : ''}" data-pv="${pv}"${more} aria-label="${label}" title="${label}">${inner}</button>`;
/** the bar: the name, the place and the steps (more than one picture), Fit / 100 %, the new-tab link (the only one a picture keeps), close */
export const picBar = ({ name, i, n, fit, url }) => `<span class="pvname mono" title="${esc(name)}">${esc(name)}</span>`
  + (n > 1 ? `<span class="pvcount small">${i + 1} of ${n}</span>${btn('-1', 'Previous picture', icon('left'), i === 0 ? ' disabled' : '')}${btn('1', 'Next picture', icon('right'), i === n - 1 ? ' disabled' : '')}` : '')
  + btn('fit', fit ? 'Show at its real size (f)' : 'Fit to the screen (f)', '100 %', ` aria-pressed="${!fit}"`)
  + `<a class="pvbtn" href="${esc(url)}" target="_blank" rel="noopener" aria-label="Open in a new tab" title="Open in a new tab">${icon('newtab')}</a>${btn('close', 'Close (Esc)', icon('close'))}`;

/** { doc, win } -> { open(btn) a .picopen's group from it, close(), state() { i, n, fit } } */
export function createPicView({ doc, win }) {
  let dlg = null, bar, stage, img, list = [], st = { i: 0, n: 0, fit: true }, opener = null, group = '', x0 = null, swiped = false;
  const paint = () => { const b = list[st.i], name = base(b.dataset.pic), url = b.querySelector('img')?.getAttribute('src') ?? '', was = doc.activeElement?.dataset?.pv;
    bar.innerHTML = picBar({ name, ...st, url }); img.src = url; img.alt = name; stage.classList.toggle('pvfull', !st.fit); stage.scrollTop = stage.scrollLeft = 0;
    if (was) { const e = bar.querySelector(`[data-pv="${was}"]`); (e && !e.disabled ? e : bar.querySelector('.pvclose')).focus(); } };   // the bar is redrawn: the focus stays on its control
  const act = a => { if (a === 'close') return close();
    if (a === 'fit') st.fit = !st.fit; else { const i = picStep(st.i, st.n, a); if (i === st.i) return; st = { ...st, i, fit: true }; }
    paint(); };
  const build = () => { dlg = doc.createElement('dialog'); dlg.id = 'picview'; dlg.hidden = true; dlg.setAttribute('aria-label', 'Picture');
    bar = dlg.appendChild(doc.createElement('div')); bar.className = 'pvbar'; stage = dlg.appendChild(doc.createElement('div')); stage.className = 'pvstage'; img = stage.appendChild(doc.createElement('img'));
    bar.addEventListener('click', e => { const a = e.target.closest?.('[data-pv]')?.dataset.pv; if (a) act(a === 'close' || a === 'fit' ? a : Number(a)); });
    dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });
    // a modal dialog does not keep the wheel from the page behind it: Fit has nothing to scroll; at 100 % the stage scrolls until its end (Ctrl: the browser's zoom)
    dlg.addEventListener('wheel', e => { if (!e.ctrlKey && (st.fit || e.target.closest?.('.pvstage') !== stage || picWheelStop(stage, e.deltaX, e.deltaY))) e.preventDefault(); }, { passive: false });
    // a tap on the dark around the picture closes; the click that ends a swipe does not
    dlg.addEventListener('click', e => { if (swiped) swiped = false; else if (e.target === dlg || e.target === stage) close(); });
    stage.addEventListener('pointerdown', e => { swiped = false; x0 = st.fit ? e.clientX : null; });   // at 100 % the stage scrolls: no swipe
    stage.addEventListener('pointerup', e => { if (x0 === null) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) >= SWIPE) { swiped = true; act(dx < 0 ? 1 : -1); } });
    doc.body.appendChild(dlg); };
  // the page's reload waits while an overlay is not hidden (index.html OVERLAYS): hidden is kept in step with open
  function open(b) {
    if (!dlg) build();
    group = b.dataset.group; list = [...(b.closest(SCOPE) ?? doc).querySelectorAll('.picopen')].filter(x => x.dataset.group === group);
    if (!list.includes(b)) list = [b];
    opener = b; st = { i: list.indexOf(b), n: list.length, fit: true }; paint();
    if (!dlg.open) { dlg.hidden = false; dlg.showModal(); }
    bar.querySelector('.pvclose').focus();
  }
  // back where he was: the opener, or its redrawn twin (the same picture in the same group) when a repaint replaced it
  function close() {
    if (!dlg?.open) return;
    dlg.close(); dlg.hidden = true; const o = opener; opener = null; list = [];
    (o?.isConnected ? o : [...doc.querySelectorAll('.picopen')].find(x => x.dataset.pic === o?.dataset.pic && x.dataset.group === group))?.focus();
  }
  win.addEventListener('keydown', e => { if (!dlg?.open || e.ctrlKey || e.metaKey || e.altKey) return; const a = picKey(e.key), d = Object.hasOwn(SCR, e.key) ? SCR[e.key] : null; if (a === null && d === null) return;
    e.stopImmediatePropagation(); e.preventDefault(); if (a !== null) act(a);
    else if (!st.fit) stage.scrollTop = Math.max(0, Math.min(stage.scrollHeight - stage.clientHeight, stage.scrollTop + (Math.abs(d) < 1 ? d * stage.clientHeight : d))); }, true);
  return { open, close, state: () => ({ ...st }) };
}
