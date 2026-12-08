// controller-window W1 + W2 (PLAN 3.5, 6 W1 W2): the controller window on a desktop and on a phone. Mounted ONCE on the body, outside the page area (#main),
// so a page change never rebuilds it: the conversation (chatview.mjs's root), the draft in its box and its scroll place live through
// every page. Four states: minimized (a bar at the bottom right: project, what the controller does now with a clock, its last line, the
// count of what needs the owner), floating (452 x 640, moved by its head, resizable), docked (a 460 px column on the right: the page
// gets narrower by it and nothing is covered; under 1,100 px it floats) and maximized (the page area). On the Controller page the page
// is the conversation, so the window stands aside (the page's chatMount takes the root) until another page. Esc stops a running turn
// when the box has the focus, else minimizes; W3: once per turn (a held Esc repeats; interrupt() is the Controller page's box's way in,
// same guard), and the box and Send stay open while it works - a message written then waits for the next step (chatview's chip). The mode and place are kept per device (localStorage, each use in try/catch: without
// it the window works and keeps nothing). A phone (700 px or less, W2) gets the bar above the bottom tabs, and open a sheet above them
// with two tabs, Chat and Inbox (floating, docked and maximized are not offered; the desktop choice is kept for a desktop). The on-screen
// keyboard shrinks the visual viewport, not the layout viewport the fixed sheet sits in, so the sheet takes the visual viewport's place
// while it is up: its box, the last row, stays above the keys. The window runs inside every page paint (the index's paintMain), so it
// never reads layout there (the visual viewport only in its own events) and writes the root only on a change: a held paint (dash-speed
// S11e) stays at once.
export const DOCK_W = 460, DOCK_MIN = 1100, FLOAT_W = 452, FLOAT_H = 640, PHONE = 700, KEY = 'meta-cw';
const MODES = ['minimized', 'floating', 'docked', 'maximized'], MARGIN = 8, MIN_W = 320, MIN_H = 240;
const LABEL = { minimized: ['Min', 'Minimize to the bar'], floating: ['Float', 'Float over the page'], docked: ['Dock', 'Dock on the right (the page gets narrower)'], maximized: ['Max', 'Take the page area'] };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = v => (Number.isFinite(v) ? v : null);

/** the mode the window shows at a viewport (a docked choice under 1,100 px floats; open on a phone it is the sheet), the
 *  page's right inset (the dock), and the floating box kept on the screen. s: { mode, w, h, x, y } (x / y null = the bottom right) */
export function layout(s, vw, vh) {
  const mode = vw <= PHONE ? (s.mode === 'minimized' ? 'minimized' : 'sheet') : s.mode === 'docked' && vw < DOCK_MIN ? 'floating' : s.mode;
  const w = Math.max(Math.min(MIN_W, vw), Math.min(s.w, vw - 2 * MARGIN)), h = Math.max(Math.min(MIN_H, vh), Math.min(s.h, vh - 2 * MARGIN));
  return { mode, dock: mode === 'docked' ? DOCK_W : 0, box: { x: clamp(s.x ?? vw - w - MARGIN * 2, 0, vw - w), y: clamp(s.y ?? vh - h - MARGIN * 2, 0, vh - h), w, h } };
}
const clock = ms => { const t = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
/** the bar's words: what the controller does now with its clock (or idle), its last line (one line, cut), the count of what needs him ('' at 0) */
export function barParts({ st = {}, last = '', count = 0, now = Date.now() }) {
  const since = typeof st.since === 'number' ? st.since : Date.parse(st.since ?? ''), line = String(last ?? '').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean).at(-1) ?? '';
  return { state: st.busy ? `${st.doing ?? 'working'}${Number.isFinite(since) ? ' · ' + clock(now - since) : ''}` : 'idle', last: line.length > 160 ? line.slice(0, 159) + '…' : line, count: count > 0 ? String(count) : '' };
}
/** the on-screen keyboard from the visual viewport: { top, bottom } px of the layout viewport it leaves out (0, 0 = none). Under 80 px is a
 *  browser's toolbar, not keys; a pinch zoom shrinks the visual viewport too and is not a keyboard */
export function keyboard(vv, vh) {
  const bottom = !vv || (vv.scale ?? 1) > 1.01 ? 0 : Math.round(vh - vv.height - vv.offsetTop);
  return bottom < 80 ? { top: 0, bottom: 0 } : { top: Math.max(0, Math.round(vv.offsetTop)), bottom };
}
function load(store) {
  try { const v = JSON.parse(store.getItem(KEY) ?? 'null'); if (!v || typeof v !== 'object') return {};
    return { mode: MODES.includes(v.mode) ? v.mode : 'minimized', open: MODES.includes(v.open) && v.open !== 'minimized' ? v.open : 'floating', x: num(v.x), y: num(v.y), w: num(v.w) ?? FLOAT_W, h: num(v.h) ?? FLOAT_H }; }
  catch { return {}; }   // no storage (private mode, a blocked site) or a value that is not JSON: the window starts minimized with its default place
}

/** o: { doc, win, store (localStorage), chat (the conversation's root node), last () -> its newest words, stop () the running turn,
 *  now, every / clear (setInterval / clearInterval: the bar's clock), top () -> px above the page area (the header and the page bar) }
 *  -> { el, bar, box, mode, set, page, project, status, count, paint, move, size, place, interrupt } */
export function createWindow({ doc = globalThis.document, win = globalThis.window, store = globalThis.localStorage, chat, last = () => '', stop = () => {}, now = () => Date.now(), every = (fn, ms) => globalThis.setInterval(fn, ms), clear = h => globalThis.clearInterval(h), top = () => 0 } = {}) {
  const s = { mode: 'minimized', open: 'floating', x: null, y: null, w: FLOAT_W, h: FLOAT_H, ...load(store) };
  let aside = true, proj = '', st = {}, n = 0, ticker = null, keep = { top: 0, end: true }, drag = null, resizing = false, rootDock = null, rootTop = null, rootBar = null, pane = 'chat', kb = { top: 0, bottom: 0 }, stopped = false;   // aside: the Controller page shows the conversation (or no page painted yet); pane: the sheet's tab; kb: keyboard()
  const mk = (tag, cls, text) => { const x = doc.createElement(tag); if (cls) x.className = cls; if (text) x.textContent = text; return x; };
  const el = mk('div', 'cw'); el.id = 'cwin'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Controller'); el.hidden = true;
  const bar = mk('div', 'cw-bar'); bar.setAttribute('role', 'button'); bar.setAttribute('tabindex', '0'); bar.title = 'Open the controller';
  const bProj = mk('b', 'cw-proj'), bState = mk('span', 'cw-state'), bLast = mk('span', 'cw-last'), bCount = mk('span', 'cw-count');
  for (const x of [bProj, bState, bLast, bCount]) bar.appendChild(x);
  const head = mk('div', 'cw-head'), hName = mk('b', 'cw-name', 'Controller'), hProj = mk('span', 'cw-proj'), hState = mk('span', 'cw-state'), tools = mk('span', 'cw-tools');
  for (const x of [hName, hProj, hState, mk('span', 'spacer'), tools]) head.appendChild(x);
  const btns = new Map(MODES.map(m => { const b = mk('button', 'ghost', LABEL[m][0]); b.type = 'button'; b.dataset.cw = m; b.title = LABEL[m][1]; b.setAttribute('aria-label', LABEL[m][1]); b.addEventListener('click', () => set(m)); tools.appendChild(b); return [m, b]; }));
  // the phone sheet's two tabs: Chat (the conversation and its box) and Inbox (the inbox panel is stage I1's of RM-a-104: the tab says so)
  const tabs = mk('div', 'cw-tabs'), inbox = mk('div', 'cw-inbox', 'The inbox panel comes in I1. Until then, what needs you is on the Inbox page.');   // RM-a-104 I1 builds the panel
  tabs.setAttribute('role', 'tablist'); inbox.setAttribute('role', 'tabpanel');
  const tabBtns = new Map(['Chat', 'Inbox'].map(name => { const b = mk('button', 'ghost', name), p = name.toLowerCase(); b.type = 'button'; b.setAttribute('role', 'tab'); b.addEventListener('click', () => show(p)); tabs.appendChild(b); return [p, b]; }));
  const body = mk('div', 'cw-body'), form = mk('form', 'composer cw-box'), box = mk('textarea'), send = mk('button', 'primary send', 'Send');
  box.id = 'cw-text'; box.rows = 1; box.maxLength = 8000; box.placeholder = 'Message the controller'; box.setAttribute('aria-label', 'Message to the controller');
  send.type = 'button'; send.dataset.act = 'chat-send';   // the page's one send (index.html chatSend: the box shown, this one off the Controller page)
  form.appendChild(box); form.appendChild(send); form.addEventListener('submit', e => e.preventDefault());
  for (const x of [bar, head, tabs, body, inbox, form]) el.appendChild(x);   // the box last: on a phone the sheet's foot, above the keyboard
  doc.body.appendChild(el);

  const save = () => { try { store.setItem(KEY, JSON.stringify({ mode: s.mode, open: s.open, x: s.x, y: s.y, w: s.w, h: s.h })); } catch { /* private mode, a full quota: kept for this page only */ } };
  const shown = () => layout(s, win.innerWidth, win.innerHeight);
  const atEnd = () => chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
  const back = () => { chat.scrollTop = keep.end ? chat.scrollHeight : keep.top; };   // a moved or re-shown node lost its scroll offset: put it back (pinned to the newest if it was)
  chat.addEventListener('scroll', () => { if (body.contains(chat) && !aside && shown().mode !== 'minimized') keep = { top: chat.scrollTop, end: atEnd() }; });
  function paint() {
    const P = barParts({ st, last: last(), count: n, now: now() });
    bProj.textContent = proj; hProj.textContent = proj; bState.textContent = P.state; hState.textContent = P.state; bLast.textContent = P.last; bLast.title = P.last;
    bCount.textContent = P.count; bCount.hidden = !P.count; bCount.title = P.count ? `${P.count} need you` : '';
    bState.classList.toggle('busy', !!st.busy); hState.classList.toggle('busy', !!st.busy);
  }
  function place() {
    const L = shown(), f = L.mode === 'floating', min = L.mode === 'minimized', sh = L.mode === 'sheet', k = sh && kb.bottom > 0, b = L.box, root = doc.documentElement, off = aside || !proj;   // no project (none yet, or all projects): no chat to show
    el.hidden = off; el.dataset.mode = L.mode;
    bar.hidden = !min; head.hidden = min; tabs.hidden = !sh; body.hidden = form.hidden = min || (sh && pane === 'inbox'); inbox.hidden = !sh || pane !== 'inbox';
    Object.assign(el.style, { left: f ? b.x + 'px' : '', top: f ? b.y + 'px' : k ? kb.top + 'px' : '', width: f ? b.w + 'px' : '', height: f ? b.h + 'px' : '', bottom: k ? kb.bottom + 'px' : '' });
    // a root custom property restyles the whole page, and top() reads layout: each only when it changes / when it is used (maximized)
    const dock = off ? 0 : L.dock, t = !off && L.mode === 'maximized' ? top() : rootTop ?? 0;
    if (dock !== rootDock) { rootDock = dock; root.style.setProperty('--cw-dock', dock + 'px'); root.classList.toggle('cw-docked', !!dock); }
    if (t !== rootTop) { rootTop = t; root.style.setProperty('--cw-top', t + 'px'); }
    const barred = !off && min; if (barred !== rootBar) { rootBar = barred; root.classList.toggle('cw-barred', barred); }   // a phone's page keeps room for the bar (CSS)
    for (const [m, x] of btns) { x.setAttribute('aria-pressed', String(m === L.mode)); x.hidden = sh && m !== 'minimized'; }
    for (const [p, x] of tabBtns) x.setAttribute('aria-selected', String(p === pane));
    if (st.busy && !off && ticker === null) ticker = every(paint, 1000); else if ((!st.busy || off) && ticker !== null) { clear(ticker); ticker = null; }
    paint();
  }
  function set(m) {
    if (!MODES.includes(m)) return;
    const was = shown().mode; s.mode = m; if (m !== 'minimized') s.open = m; save(); place();
    if (was === 'minimized' && m !== 'minimized' && !aside) { back(); if (shown().mode !== 'sheet') box.focus?.(); }   // a phone's keyboard would cover half the sheet just opened to read
  }
  function show(p) { pane = p; place(); if (p === 'chat' && !aside && !body.hidden) back(); }   // the chat came back from display:none without its scroll offset
  // the keyboard, read in the visual viewport's own events (never in a page paint): a change moves an open sheet
  const vv = win.visualViewport, keys = () => { const x = keyboard(vv, win.innerHeight); if (x.top !== kb.top || x.bottom !== kb.bottom) { kb = x; place(); } };
  vv?.addEventListener('resize', keys); vv?.addEventListener('scroll', keys);
  function move(x, y) { const b = layout({ ...s, x, y }, win.innerWidth, win.innerHeight).box; s.x = b.x; s.y = b.y; save(); place(); }
  function size(w, h) { s.w = Math.max(MIN_W, Math.round(w)); s.h = Math.max(MIN_H, Math.round(h)); save(); place(); }
  bar.addEventListener('click', () => set(s.open));
  bar.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set(s.open); } });
  el.addEventListener('keydown', e => { if (e.key !== 'Escape' || shown().mode === 'minimized') return; e.preventDefault(); e.stopPropagation();
    if (e.target === box && st.busy) interrupt(); else set('minimized'); });
  // W3: the running turn's one interrupt - a turn is the same while busy holds with the same start (since); a new one can be stopped again
  function interrupt() { if (!st.busy || stopped) return false; stopped = true; stop(); return true; }
  // moved by its head, resized by its corner (CSS resize): the size is read when the hand lets go
  head.addEventListener('pointerdown', e => { const L = shown(); if (L.mode !== 'floating' || e.target.closest?.('button')) return; drag = { dx: e.clientX - L.box.x, dy: e.clientY - L.box.y }; head.setPointerCapture?.(e.pointerId); });
  head.addEventListener('pointermove', e => { if (drag) move(e.clientX - drag.dx, e.clientY - drag.dy); });
  head.addEventListener('pointerup', () => { drag = null; });
  el.addEventListener('pointerdown', e => { resizing = shown().mode === 'floating' && !head.contains(e.target); });
  win.addEventListener('pointerup', () => { if (!resizing) return; resizing = false; const b = shown().box; if (el.offsetWidth && (el.offsetWidth !== b.w || el.offsetHeight !== b.h)) size(el.offsetWidth, el.offsetHeight); });
  win.addEventListener('resize', () => place());
  place();
  return {
    el, bar, box, get mode() { return s.mode; }, set, move, size, place, paint,
    /** the page painted: tab 'controller' = the page shows the conversation (its chatMount takes the root), any other = the window hosts it */
    page(tab) {
      if (tab === 'controller') { if (!aside && body.contains(chat) && shown().mode !== 'minimized') keep = { top: chat.scrollTop, end: atEnd() }; aside = true; place(); return; }
      const moved = !body.contains(chat); if (moved) body.appendChild(chat);
      aside = false; place(); if (moved && !el.hidden && !body.hidden) back();   // hidden or minimized it has no scroll to put back (set() does it on open), and a read here is a forced layout
    },
    project(p) { proj = p ?? ''; place(); },
    /** the chat's state (chatview's state callback): { busy, doing, since } */
    status(x) { const y = { ...(x ?? {}) }; if (!y.busy || y.since !== st.since) stopped = false; st = y; place(); },
    interrupt,
    count(c) { n = Number(c) || 0; paint(); },
  };
}
