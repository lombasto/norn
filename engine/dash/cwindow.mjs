// controller-window W1 + W2 (PLAN 3.5, 6 W1 W2): the controller window on a desktop and on a phone. Mounted ONCE on the body, outside the page area (#main),
// so a page change never rebuilds it: the conversation (chatview.mjs's root), the draft in its box and its scroll place live through
// every page (cw-scroll B9: the place is the view's - when the chat shows again the window asks the view to put it back, view.back()). Four states: minimized (a bar at the bottom right: project, what the controller does now with a clock, its last line, the
// count of what needs the owner), floating (452 x 640, moved by its head, resizable), docked (a 460 px column on the right: the page
// gets narrower by it and nothing is covered; under 1,100 px it floats) and maximized (the page area). X2c (DEC-a-903): it is the
// controller's one home - no page shows the conversation, so it hosts it from its first paint on every page, and the first open on a
// desktop is docked (DEC-a-905, Q-a-150; a phone starts at the bar). Esc stops a running turn when the box has the focus, else minimizes
// (cw-looks B4: while a turn runs a Stop beside Send does the same for the mouse and the phone);
// W3: once per turn (a held Esc repeats; interrupt() keeps the guard), and the box and Send stay open while it works - a message written
// then waits for the next step (chatview's chip). The mode and place are kept per device (localStorage, each use in try/catch: without
// it the window works and keeps nothing). A phone (700 px or less, W2) gets the bar above the bottom tabs, and open a sheet over them
// (B6) with two tabs, Chat and Inbox (floating, docked and maximized are not offered; the desktop choice is kept for a desktop). The on-screen
// keyboard shrinks the visual viewport, not the layout viewport the fixed sheet sits in, so the sheet takes the visual viewport's place
// while it is up: its box, the last row, stays above the keys. The window runs inside every page paint (the index's paintMain), so it
// never reads layout there (the visual viewport only in its own events) and writes the root only on a change: a held paint (dash-speed
// S11e) stays at once.
// I1 (PLAN 3.6): the inbox panel, beside the conversation - on a desktop the head's Inbox button widens a floating window to 960 px (the
// panel left, the conversation right, grown to the left so the conversation stays put); docked, the panel opens over the page beside the
// dock; on a phone it is the sheet's Inbox tab. Four views (Needs you, Now, Orders, Resolved: the house limit), each drawn by the inbox's
// own code (o.inbox(view) -> HTML: pages/inbox.mjs inboxPanel, the question card), read when the panel shows, on a view change and on
// inboxPoke() (index.html: a records line on the state stream; for Now, whatever the Lanes page reads again on). X2e: no page draws the cards, so the panel draws every view on every
// page (one id per card). question(id) opens the window on a question (a #q=Q-n link: questionOf).
// X2a (X2-PLAN 3, RM-a-104): the window feeds itself. Shown with a project (or its project changed) it reads its project's feed
// (o.home: GET /api/home) and on feedPoke() (index.html: a stream event with a key of FEED_KEYS), one read out at a time (pokes meanwhile
// make one more), never in a page paint; it hands the events and status to the conversation (o.view: chatview's side / status / filter),
// so the run, check-in and merge rows show on every page. A filter row under the head (home.mjs HOME_FILTERS), kept per device with the
// mode; the "/" menu (o.menu: home.mjs slashMenu, from the feed's status) opens under the window's box.
// X2b (X2-PLAN 3): the chat's head - the model / effort picker, the context bar, the raw-shell note, today's cost, the foot line - behind
// a "..." in the window's head (on the phone sheet under the Chat tab), drawn by home.mjs chatHead from the feed's status. Redrawn only
// when its markup changes; open, a redraw keeps the picker open and the choice not yet applied (o.headDrawn then: index.html judges Make
// default again). Its buttons (data-act: chat-pick, chat-default, open-setting) are handled by the index's one click handler.
// X2c: the state words of the head and the bar keep a taken send said until its turn (sent(); home.mjs sentState, inbox-live S3).
// X2d (X2-PLAN 3): every link to a question or an owner's card opens the panel (question(id): the index's one act cw-panel, id optional - a
// question or a card's element id, marked). Under all projects (project 'all') the window shows the panel only: every project's
// questions, read by the index from GET /api/inbox?project=all; there is no one conversation, so its place says "choose a project".
// M1b (PLAN 3.5, 3.8, RM-a-104): a switcher in the head (a select of the registered projects: projects(names), the index's GET /api/projects)
// shows another project's controller in the window and leaves the page and the header's project alone: the window's project (shows) is the
// pick, else the header's. o.open(p) re-points the conversation when it changes (index.html: chatView.open and the window's own stream).
// The pick is kept per device with the header's project it was made under, and dropped when the header changes project (all projects too:
// there the window shows the panel only) or the picked project is no longer registered. One project registered: nothing to switch to.
// cw-looks B1 (RM-b-99, LOOK F1 F2 F3 F8 F13): the head and the bar drawn with icons.mjs. The head never leaves the window: the four places are
// one group of icon buttons, "..." the sliders, Inbox the tray and the count; the words beside them show only where there is room, judged
// from the width the window places (data-narrow under 560 px, data-wide from 700: never read from layout). The state is a dot and words
// (under 560 px the dot and the clock while it works, the words in its title); the bar is the chat mark, the project, the state, the last
// line, the bell and count, an open chevron.
// cw-looks B2 (RM-b-99, LOOK F2 F7 F16 F17 F19 F21 F24): the two rows under the head drawn with icons.mjs - the filters six icon buttons in
// one row (the pressed one with its word, the bell with the count, each named "Show: <name>" in its title and aria-label), the panel's views
// its head (icon + word, Needs you with the count) ending in a close X. The panel comes before the conversation in the element order (the
// Tab order reaches it first). Under 1,100 px a window with the panel takes the maximized place (it would cover the page's tab row).
// cw-looks B6 (RM-b-99, LOOK F6 F8 F18 F20, owner choice 6): the phone sheet takes the whole screen, over the page's nav (two things were
// called Inbox on one screen), with no ornamented frame; its tab row - Chat, Inbox with the count, Close - is its last row, in the nav's
// place under the thumb; the keys up it goes and the box is the last row. Its head keeps the mark, the project, the state and "..." only
// (no place button: Close is the way to the bar). The box is the "/" menu's containing block, and the menu takes the thread's height, read
// in the box's own events. A Stop clicked reads "Stopping" and stays off until the status says the turn ended.
// X2e r3 (Q-b-179): the words typed in the window's boxes - the chat box and every text box a card of the panel draws - live in ONE place,
// the window's `typed` map, keyed by the window's project (shows; never the page: the window is the same on every page) and the box's id.
// Noted on each input; put back by put() when a read draws the panel anew, and in the chat box when the project changes; handed over a
// reload by the index (kept() into reloadKeep's sessionStorage, keep() at the boot, before the first fill), with the panel's view and the
// sheet's tab, so the box's view is shown again. The index's unsaved() asks keeps(el): kept words never hold the self-reload. A send drops
// its box's words (drop); a box a fill of its view no longer draws (the question answered meanwhile) drops them too. Not the index's
// S.drafts: those are #main's, keyed by the page, rebuilt by every page paint; the window is never rebuilt and is no page's.
import { HOME_FILTERS, chatHead, sentState } from './home.mjs';
import { icon } from './icons.mjs';
import { esc, fmtTime } from './cells.mjs';
export const DOCK_W = 460, DOCK_MIN = 1100, FLOAT_W = 452, FLOAT_H = 640, PHONE = 700, KEY = 'meta-cw', PANEL_W = 508;
/** the state stream's keys the feed (GET /api/home: the thread's run, check-in and merge rows, the chat's status) may change on */
export const FEED_KEYS = ['records', 'runs', 'deliverables', 'state'];
const VIEWS = [['needs', 'Needs you', 'bell'], ['now', 'Now', 'play'], ['orders', 'Orders', 'orders'], ['resolved', 'Resolved', 'done']];
/** a link's hash -> the question id it opens the window on (#q=Q-n, a home's Q-b-n too), else null */
export const questionOf = h => /^#q=(Q-(?:[a-z][a-z0-9]{0,15}-)?\d+)$/.exec(h ?? '')?.[1] ?? null;
const MODES = ['minimized', 'floating', 'docked', 'maximized'], MARGIN = 8, MIN_W = 320, MIN_H = 240;
const LABEL = { minimized: ['min', 'Minimize to the bar'], floating: ['float', 'Float over the page'], docked: ['dock', 'Dock on the right (the page gets narrower)'], maximized: ['max', 'Take the page area'] };   // [icon, its title and aria-label]
const FICON = { all: 'layers', talk: 'chat', needs: 'bell', checkin: 'clock', run: 'play', merge: 'merge' };   // the filter row's icons (home.mjs HOME_FILTERS' keys)
const NARROW = 560, WIDE = 700;   // the head's words: the name and the state's words from NARROW px of window, the model's and "Inbox" from WIDE
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = v => (Number.isFinite(v) ? v : null);

/** the mode the window shows at a viewport (a docked choice under 1,100 px floats, with the panel it is maximized; open on a phone it is the sheet), the
 *  page's right inset (the dock), and the floating box kept on the screen. s: { mode, w, h, x, y } (x / y null = the bottom right) */
export function layout(s, vw, vh) {
  const m = vw <= PHONE ? (s.mode === 'minimized' ? 'minimized' : 'sheet') : s.mode === 'docked' && vw < DOCK_MIN ? 'floating' : s.mode;
  const mode = m === 'floating' && s.panel && vw < DOCK_MIN ? 'maximized' : m;   // F24: 452 + 508 px would cover the page's tab row: under it instead
  const w = Math.max(Math.min(MIN_W, vw), Math.min(s.w, vw - 2 * MARGIN)), h = Math.max(Math.min(MIN_H, vh), Math.min(s.h, vh - 2 * MARGIN));
  return { mode, dock: mode === 'docked' ? DOCK_W : 0, box: { x: clamp(s.x ?? vw - w - MARGIN * 2, 0, vw - w), y: clamp(s.y ?? vh - h - MARGIN * 2, 0, vh - h), w, h } };
}
/** the bar's words: what the controller does now with its clock (home.mjs chatState; a taken send said until its turn: sent { at }), its last
 *  line (one line, cut) behind the time it was said (at; null: being written), the count of what needs the owner ('' at 0) */
export function barParts({ st = {}, last = '', at = null, count = 0, now = Date.now(), sent = null }) {
  const since = typeof st.since === 'number' ? st.since : Date.parse(st.since ?? ''), line = String(last ?? '').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean).at(-1) ?? '';
  return { state: sentState({ ...st, since: Number.isFinite(since) ? since : null }, sent, now).text, last: (line && at ? `${fmtTime(at, now)} · ` : '') + (line.length > 160 ? line.slice(0, 159) + '…' : line), count: count > 0 ? String(count) : '' };
}
/** cw-looks B8: the mark of what needs the owner, the bell + the count - the bar's and the phone header's (index.html #needs-btn), one look
 *  for one number. n is a count of ours (markup, not text) */
export const needsMark = n => icon('bell', 14) + n;
/** the on-screen keyboard from the visual viewport: { top, bottom } px of the layout viewport it leaves out (0, 0 = none). Under 80 px is a
 *  browser's toolbar, not keys; a pinch zoom shrinks the visual viewport too and is not a keyboard */
export function keyboard(vv, vh) {
  const bottom = !vv || (vv.scale ?? 1) > 1.01 ? 0 : Math.round(vh - vv.height - vv.offsetTop);
  return bottom < 80 ? { top: 0, bottom: 0 } : { top: Math.max(0, Math.round(vv.offsetTop)), bottom };
}
function load(store) {
  try { const v = JSON.parse(store.getItem(KEY) ?? 'null'); if (!v || typeof v !== 'object') return {};
    const k = v.pick, pick = k && typeof k.on === 'string' && typeof k.to === 'string' ? { on: k.on, to: k.to } : null;   // M1b: { on: the header's project, to: the pick }
    return { pick, mode: MODES.includes(v.mode) ? v.mode : 'minimized', open: MODES.includes(v.open) && v.open !== 'minimized' ? v.open : 'docked', x: num(v.x), y: num(v.y), w: num(v.w) ?? FLOAT_W, h: num(v.h) ?? FLOAT_H, panel: v.panel === true,
      filter: HOME_FILTERS.some(f => f[0] === v.filter) ? v.filter : 'all' }; }
  catch { return {}; }   // no storage (private mode, a blocked site) or a value that is not JSON: the window starts minimized with its default place
}

/** o: { doc, win, store (localStorage), chat (the conversation's root node), last () -> its newest words, lastAt () -> when they were said, stop () the running turn,
 *  now, every / clear (setInterval / clearInterval: the bar's clock), top () -> px above the page area (the header and the page bar),
 *  inbox (view) -> Promise<HTML> the panel's view, drawn (el) after each panel paint (index.html: the answer marks, the prose chips),
 *  home (project) -> Promise<GET /api/home> the feed, view { side, status, filter, back } the conversation's, menu (text, status) -> HTML the "/" menu,
 *  open (p) the window's project changed to one with a conversation (M1b: re-point the chat), later (fn, ms) setTimeout, fail (error) a feed read that failed, headDrawn () the head redrawn with a choice kept in its selects }
 *  -> { el, bar, box, mode, fed, shows, set, project, projects, status, count, paint, move, size, place, question, sent, inboxPoke, feedPoke, slash, keeps, kept, keep, drop } */
export function createWindow({ doc = globalThis.document, win = globalThis.window, store = globalThis.localStorage, chat, last = () => '', lastAt = () => null, stop = () => {}, now = () => Date.now(), every = (fn, ms) => globalThis.setInterval(fn, ms), clear = h => globalThis.clearInterval(h), top = () => 0, inbox: read = null, drawn = () => {},
  home = null, view: conv = null, menu = null, later = (fn, ms) => globalThis.setTimeout(fn, ms), fail = () => {}, headDrawn = () => {}, open = () => {} } = {}) {
  const s = { mode: win.innerWidth > PHONE ? 'docked' : 'minimized', open: 'docked', x: null, y: null, w: FLOAT_W, h: FLOAT_H, panel: false, filter: 'all', pick: null, ...load(store) };
  let hosting = false, fSeq = 0, fOut = false, fAgain = false, fed = null, approvals = 0, hOn = false, hHtml = null, act = 0;   // hOn: the "..." head shown; hHtml its last markup; act: the "/" menu's active row   // X2a: the window hosts the conversation (its feed read on the change), the feed's read number / one out / a poke meanwhile, its last status, its approvals
  let view = 'needs', qOn = null, qGo = false, pOn = false, seq = 0, html = null;   // the panel's view, the question a link opened it on (qGo: not yet brought into view), the panel shown, its read's number, its last HTML
  let sent = null, proj = '', st = {}, n = 0, ticker = null, drag = null, resizing = false, placed = null, rootDock = null, rootTop = null, rootBar = null, pane = 'chat', kb = { top: 0, bottom: 0 }, stopped = false, hp = '', names = null, swKey = null;   // hp: the header's project, names: the registered ones (M1b); sent: a taken send its turn has not shown yet (X2c); pane: the sheet's tab; kb: keyboard()
  const typed = new Map(), at = id => `${proj}|${id}`;   // X2e r3: `${project}|${box id}` -> { id, v: its words, view: the panel view that drew it (null: the chat box) }
  const mk = (tag, cls, text) => { const x = doc.createElement(tag); if (cls) x.className = cls; if (text) x.textContent = text; return x; };
  const el = mk('div', 'cw'); el.id = 'cwin'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Controller'); el.hidden = true;
  const bar = mk('div', 'cw-bar'); bar.setAttribute('role', 'button'); bar.setAttribute('tabindex', '0'); bar.title = 'Open the controller';
  const ico = (cls, name, size) => { const x = mk('span', cls); x.innerHTML = icon(name, size); return x; };
  // the state: a dot and the words (the words in its title too: a narrow head shows the dot and data-clock only, CSS; the dot is labelled with them, N1)
  const stateEl = () => { const x = mk('span', 'cw-state'), d = x.appendChild(mk('i', 'cw-dot')); d.setAttribute('role', 'img'); x.appendChild(mk('span', 'cw-words')); x.dataset.clock = ''; return x; };
  const bProj = mk('b', 'cw-proj'), bState = stateEl(), bLast = mk('span', 'cw-last'), bCount = mk('span', 'cw-count');
  for (const x of [ico('cw-mark', 'chat', 18), bProj, bState, bLast, bCount, ico('cw-open', 'up')]) bar.appendChild(x);
  const head = mk('div', 'cw-head'), hMark = ico('cw-mark', 'chat', 18), hName = mk('b', 'cw-name', 'Controller'), hProj = mk('span', 'cw-proj'), hState = stateEl(), tools = mk('span', 'cw-seg');
  hMark.title = 'Controller'; tools.setAttribute('role', 'group'); tools.setAttribute('aria-label', 'Window place');
  // M1b: the switcher - the select names the window's project (hProj then hidden: one name)
  const sw = mk('select', 'cw-switch'); sw.setAttribute('aria-label', 'Project of this window'); sw.title = "Talk to another project's controller here (the page stays)"; sw.hidden = true; sw.addEventListener('change', () => pickTo(sw.value));
  const ibtn = mk('button', 'ghost cw-ibtn'); ibtn.type = 'button'; ibtn.dataset.cwp = 'inbox'; ibtn.title = 'The inbox beside the conversation'; ibtn.addEventListener('click', () => { s.panel = !s.panel; save(); place(); });
  // X2b: the "..." opens the chat's head (home.mjs chatHead) under the head row
  const more = mk('button', 'ghost cw-more'); more.type = 'button'; more.dataset.cwp = 'more'; more.title = "Model, effort, context and today's cost"; more.setAttribute('aria-label', more.title); more.addEventListener('click', () => { hOn = !hOn; place(); });
  const cHead = mk('div', 'cw-chead');
  for (const x of [hMark, hName, hProj, sw, hState, mk('span', 'spacer'), more, ibtn, tools]) head.appendChild(x);
  // X2a: the six filters (home.mjs HOME_FILTERS) under the head; the choice goes to the conversation and is kept per device. B2: icons, drawn by paint()
  const filters = mk('div', 'cw-filters'); filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Show');
  const fBtns = new Map(HOME_FILTERS.map(([f]) => { const b = mk('button', 'ghost fb'); b.type = 'button'; b.dataset.cwf = f; b.addEventListener('click', () => { s.filter = f; save(); conv?.filter(f); place(); }); filters.appendChild(b); return [f, b]; }));
  const btns = new Map(MODES.map(m => { const b = mk('button', 'ghost cw-ib'); b.innerHTML = icon(LABEL[m][0]); b.type = 'button'; b.dataset.cw = m; b.title = LABEL[m][1]; b.setAttribute('aria-label', LABEL[m][1]); b.addEventListener('click', () => set(m)); tools.appendChild(b); return [m, b]; }));
  // the phone sheet's two tabs: Chat (the conversation and its box) and Inbox (the inbox panel: its four views and the list of the one shown)
  const tabs = mk('div', 'cw-tabs'), tlist = mk('div', 'cw-tablist'), inbox = mk('div', 'cw-inbox'), views = mk('div', 'cw-views'), list = mk('div', 'cw-inlist');
  tlist.setAttribute('role', 'tablist'); tabs.appendChild(tlist); inbox.setAttribute('role', 'tabpanel'); inbox.setAttribute('aria-label', 'Inbox'); views.setAttribute('role', 'group'); views.setAttribute('aria-label', 'Inbox views');
  const viewBtns = new Map(VIEWS.map(([v]) => { const b = mk('button', 'ghost vb'); b.type = 'button'; b.dataset.cwv = v; b.addEventListener('click', () => { view = v; qOn = null; qGo = false; delete inbox.dataset.q; place(); fill(); }); views.appendChild(b); return [v, b]; }));
  const pClose = mk('button', 'ghost cw-ib cw-pclose'); pClose.type = 'button'; pClose.dataset.cwp = 'close'; pClose.title = 'Close the inbox panel'; pClose.setAttribute('aria-label', pClose.title); pClose.innerHTML = icon('close');
  pClose.addEventListener('click', () => { s.panel = false; save(); place(); });
  views.appendChild(mk('span', 'spacer')); views.appendChild(pClose); inbox.appendChild(views); inbox.appendChild(list);
  const tabBtns = new Map([['chat', 'Chat'], ['inbox', 'Inbox']].map(([p, name]) => { const b = mk('button', 'ghost'); b.type = 'button'; b.dataset.cwt = p; b.setAttribute('role', 'tab'); b.innerHTML = icon(p) + `<span>${name}</span>`; b.addEventListener('click', () => show(p)); tlist.appendChild(b); return [p, b]; }));
  // B6: the sheet's way to the bar, beside the tabs (no tab itself: it opens no pane)
  const tClose = mk('button', 'ghost cw-tclose'); tClose.type = 'button'; tClose.dataset.cwt = 'close'; tClose.title = 'Close the sheet'; tClose.setAttribute('aria-label', 'Close the controller'); tClose.innerHTML = icon('down') + '<span>Close</span>';
  tClose.addEventListener('click', () => set('minimized')); tabs.appendChild(tClose);
  // X2d: under all projects the conversation's place says why there is none
  const pick = mk('p', 'cw-pick small mute', 'All projects: choose a project in the header to talk to its controller. The inbox lists every project\'s questions.');
  const body = mk('div', 'cw-body'), form = mk('form', 'composer cw-box'), box = mk('textarea'), send = mk('button', 'primary send'), stopB = mk('button', 'stop'), slashEl = mk('div', 'slashmenu');
  box.id = 'cw-text'; box.rows = 1; box.maxLength = 8000; box.placeholder = 'Message, or / for commands'; box.setAttribute('aria-label', 'Message to the controller'); slashEl.id = 'cw-slash'; slashEl.hidden = true;
  send.type = 'button'; send.dataset.act = 'chat-send'; send.title = 'Send (Enter)'; send.innerHTML = icon('send') + 'Send';   // index.html chatSend
  // B4 (LOOK F4): the turn's Stop beside Send while one runs - the mouse's and the phone's Esc (one interrupt per turn); Send stays, a line written meanwhile waits
  stopB.type = 'button'; stopB.title = 'Stop the running turn (Esc)'; stopB.innerHTML = icon('stop') + 'Stop'; stopB.hidden = true; stopB.addEventListener('click', () => interrupt());
  form.appendChild(box); form.appendChild(stopB); form.appendChild(send); form.appendChild(slashEl); form.addEventListener('submit', e => e.preventDefault());   // the menu hangs above the box (base.css .slashmenu)
  for (const x of [bar, head, inbox, cHead, filters, pick, body, form, tabs]) el.appendChild(x);   // the panel before the conversation (F21: the Tab order reaches it first); the box, then the phone's tab row (B6: the nav's place; the keys up, it goes and the box is the foot)
  body.appendChild(chat); doc.body.appendChild(el);   // X2c: the conversation's one home, from the first paint
  el.addEventListener('input', e => note(e.target));   // X2e r3: the box's words into the one store

  const save = () => { try { store.setItem(KEY, JSON.stringify({ pick: s.pick, mode: s.mode, open: s.open, x: s.x, y: s.y, w: s.w, h: s.h, panel: s.panel, filter: s.filter })); } catch { /* private mode, a full quota: kept for this page only */ } };
  const shown = () => layout(s, win.innerWidth, win.innerHeight);
  const back = () => conv?.back();   // a moved or re-shown node lost its scroll offset: the view puts its place back (B9: the place is the view's)
  function paint() {
    const P = barParts({ st, last: last(), at: lastAt(), count: n, now: now(), sent });
    const all = proj === 'all', name = all ? 'all projects' : proj, state = all ? '' : P.state, line = all ? '' : P.last;   // all projects: no one chat to say
    bProj.textContent = name; hProj.textContent = name; bLast.textContent = line; bLast.title = line; bLast.hidden = !line;   // none: the project takes its room (CSS)
    const clock = st.busy ? / · (\d+:\d\d)\b/.exec(state)?.[1] ?? '' : '';   // home.mjs chatState: "doing · m:ss"
    for (const x of [bState, hState]) { const d = x.children[0]; x.children[1].textContent = state; x.title = d.title = state; d.setAttribute('aria-label', state); x.dataset.clock = clock; x.classList.toggle('busy', !!st.busy); d.classList.toggle('busy', !!st.busy); }
    html1(bCount, P.count ? needsMark(P.count) : ''); bCount.hidden = !P.count; bCount.title = P.count ? `${P.count} need you` : '';
    html1(ibtn, icon('inbox') + '<span class="cw-wd">Inbox</span>' + (P.count ? `<b class="cw-n">${P.count}</b>` : '')); ibtn.setAttribute('aria-label', P.count ? `Inbox, ${P.count} need you` : 'Inbox');
    const mw = fed?.model ? [String(fed.model).replace(/^claude-/, '').replace(/-\d.*$/, ''), fed.effort].filter(Boolean).join(' · ') : '';   // the model's words as the picker's chip says them
    html1(more, icon('sliders') + (mw ? `<span class="cw-wd">${esc(mw)}</span>` : ''));
    const cnt = n > 0 ? `<b class="cw-n">${n}</b>` : '';
    for (const [f, name] of HOME_FILTERS) { const b = fBtns.get(f), on = f === s.filter, nd = f === 'needs', t = `Show: ${name}${nd && n > 0 ? ', ' + n : ''}${nd && approvals > 0 ? ` + ${approvals} to approve` : ''}`;
      html1(b, icon(FICON[f]) + (on ? `<span>${name}</span>` : '') + (nd ? cnt : '')); if (b.title !== t) { b.title = t; b.setAttribute('aria-label', t); } }
    for (const [v, name, ic] of VIEWS) html1(viewBtns.get(v), icon(ic) + `<span>${name}</span>` + (v === 'needs' ? cnt : ''));
    html1(tabBtns.get('inbox'), icon('inbox') + '<span>Inbox</span>' + (P.count ? `<b class="cw-n">${P.count}</b>` : ''));
  }
  // a node's markup set only when it changes: paint runs every second while a turn works, and a focused button keeps its node
  function html1(x, h) { if (x.innerHTML !== h) x.innerHTML = h; }
  // the panel's part of place(): shown (the sheet's Inbox tab, or the desktop's Inbox button), panel left and conversation right (docked:
  // the panel is beside the dock, CSS), the buttons' pressed state -> the floating box's left and width, widened to the left by the panel
  // so the conversation stays where it was. Just shown, it reads its view (a hidden panel reads nothing)
  function panelPlace(L, off, b, all) {
    const f = L.mode === 'floating', sh = L.mode === 'sheet', was = pOn; pOn = !off && L.mode !== 'minimized' && (sh ? pane === 'inbox' : s.panel || all);
    if (pOn && !was) fill();
    el.classList.toggle('cw-paneled', pOn && (f || L.mode === 'maximized')); inbox.hidden = !pOn; ibtn.hidden = pClose.hidden = sh || all; ibtn.setAttribute('aria-pressed', String(!sh && s.panel));
    for (const [v, x] of viewBtns) x.setAttribute('aria-pressed', String(v === view));
    const w = f && pOn ? Math.min(b.w + PANEL_W, win.innerWidth) : b.w; return { w, x: f && pOn ? clamp(b.x + b.w - w, 0, win.innerWidth - w) : b.x };
  }
  function place() {
    const L = shown(), f = L.mode === 'floating', min = L.mode === 'minimized', sh = L.mode === 'sheet', k = sh && kb.bottom > 0, b = L.box, root = doc.documentElement, off = !proj, all = proj === 'all';   // no project yet: nothing to show; all projects: the panel only (X2d)
    const P = panelPlace(L, off, b, all), away = min || (sh && pane === 'inbox');
    el.hidden = off; el.dataset.mode = L.mode;
    const w = min ? 0 : f ? P.w : L.mode === 'docked' ? DOCK_W : win.innerWidth, nw = String(!sh && w < NARROW), ww = String(w >= WIDE);   // the placed width, not a layout read (the window paints inside every page paint); the sheet's head has room for the state's words (its name and tools are gone, B6)
    if (el.dataset.narrow !== nw) el.dataset.narrow = nw; if (el.dataset.wide !== ww) el.dataset.wide = ww;
    bar.hidden = !min; head.hidden = min; stopB.hidden = !st.busy; tabs.hidden = !sh || k; tools.hidden = sh; body.hidden = form.hidden = filters.hidden = away || all; pick.hidden = away || !all; more.hidden = all; cHead.hidden = !hOn || body.hidden; more.setAttribute('aria-expanded', String(hOn));
    for (const [f, x] of fBtns) x.setAttribute('aria-pressed', String(f === s.filter));
    const swOn = !off && !all && names?.length > 1 && names.includes(proj); sw.hidden = !swOn; hProj.hidden = swOn; if (swOn && sw.value !== proj) sw.value = proj;   // M1b
    placed = f ? { w: P.w, h: b.h, panel: P.w - b.w } : null;
    Object.assign(el.style, { left: f ? P.x + 'px' : '', top: f ? b.y + 'px' : k ? kb.top + 'px' : '', width: f ? P.w + 'px' : '', height: f ? b.h + 'px' : '', bottom: k ? kb.bottom + 'px' : '' });
    // a root custom property restyles the whole page, and top() reads layout: each only when it changes / when it is used (maximized)
    // F16: the dock's class first - docked, the header wraps taller, so a top() read before it comes off is the docked header's height
    const dock = off ? 0 : L.dock; if (dock !== rootDock) { rootDock = dock; root.style.setProperty('--cw-dock', dock + 'px'); root.classList.toggle('cw-docked', !!dock); }
    const t = !off && L.mode === 'maximized' ? top() : rootTop ?? 0;
    if (t !== rootTop) { rootTop = t; root.style.setProperty('--cw-top', t + 'px'); }
    const barred = !off && min; if (barred !== rootBar) { rootBar = barred; root.classList.toggle('cw-barred', barred); }   // while the bar shows, the page at every width keeps a foot under its last row for it (CSS, B11)
    for (const [m, x] of btns) x.setAttribute('aria-pressed', String(m === L.mode));
    html1(stopB, icon('stop') + (stopped ? 'Stopping' : 'Stop')); stopB.disabled = stopped;   // B6: a click shows at once; off until the status says the turn ended
    for (const [p, x] of tabBtns) x.setAttribute('aria-selected', String(p === pane));
    if (st.busy && !off && !all && ticker === null) ticker = every(paint, 1000); else if ((!st.busy || off || all) && ticker !== null) { clear(ticker); ticker = null; }
    paint(); headPaint();
    // X2a: it starts hosting the conversation (a project set): its filter, and one read of its feed
    if (off || all) hosting = false; else if (!hosting) { hosting = true; conv?.filter(s.filter); feed(); }
  }
  // X2a: the feed, read and handed to the conversation (chatview side / status). One read out at a time: a poke meanwhile makes one more
  // after it; a project change starts a new one (fSeq: the older answer is dropped)
  async function feed() {
    if (!home || !conv || !hosting) return; if (fOut) { fAgain = true; return; }
    const my = ++fSeq, p = proj; fOut = true; let d = null;
    try { d = await home(p); } catch (e) { if (my === fSeq) fail(e); }
    if (my !== fSeq) return; fOut = false;
    if (d && p === proj && hosting) { fed = d.status ?? null; approvals = Number(d.approvals) || 0; conv.side(d.events ?? [], d.gone ?? {}); conv.status(d.status); paint(); headPaint(); slash(); }   // a "/" typed before the first feed: the menu gets the session's commands
    if (fAgain) { fAgain = false; feed(); }
  }
  // X2b: the chat's head from the feed's status, drawn while shown and only when its markup changes; the picker open, its choice is kept
  function headPaint() {
    if (cHead.hidden) return; const open = !!cHead.querySelector?.('details.hpick')?.open, kept = open ? [...(cHead.querySelectorAll?.('select[id]') ?? [])].map(x => [x.id, x.value]) : [];
    const h = chatHead(fed ?? {}, { pickOpen: open }); if (h === hHtml) return; hHtml = h; cHead.innerHTML = h;
    // RM-b-106 S1: a kept value the new select does not list (the model of the executor before a switch) leaves the drawn choice:
    // a select set to a value it has no option for shows blank and the next pick sends ''
    for (const [id, v] of kept) { const x = cHead.querySelector?.('#' + id), drawn = x?.value; if (x) { x.value = v; if (x.value !== v) x.value = drawn; } }
    if (kept.length) headDrawn();
  }
  // X2a: the "/" menu under the box - the commands that start with what follows the "/" (o.menu, from the feed's status: none before the
  // first one), while the box has the focus. B4 (F18): its active row (act, wrapped by the menu) is the box's aria-activedescendant
  // B6: open, it takes the thread's height (its rows, not a fixed 280 px): a layout read in the box's own events, never in a page paint
  function slash() { const h = menu && doc.activeElement === box ? menu(box.value, fed, act) : ''; slashEl.innerHTML = h; slashEl.hidden = !h; const th = h ? body.clientHeight : 0; slashEl.style.maxHeight = th > 0 ? th + 'px' : '';
    const on = h ? slashEl.querySelector?.('[aria-selected=true]') : null; if (on) { box.setAttribute('aria-activedescendant', on.id); on.scrollIntoView?.({ block: 'nearest' }); } else box.removeAttribute('aria-activedescendant'); }
  const slashNew = () => { act = 0; slash(); };   // new words: the first row again
  box.addEventListener('input', slashNew); box.addEventListener('focus', slashNew);
  box.addEventListener('blur', () => later(() => { if (!slashEl.contains(doc.activeElement)) slashEl.hidden = true; }, 150));   // a tap on an item takes the focus first
  // the panel's view, read and drawn; a later read wins over an earlier one still on its way
  async function fill() {
    if (!pOn || !read) return; const n0 = ++seq, v = view;
    let h; try { h = await read(v); } catch (e) { if (n0 === seq) { html = null; list.textContent = `Could not read the inbox: ${e?.message ?? e}`; } return; }
    if (n0 !== seq || !pOn) return;
    put(h, v);
    // the question a link opened it on: marked, and brought into view once (a later read does not scroll him back); answered since, it is under Resolved
    // X2d: an id that is no question is a card's own element id (the strip's slow word: inbox-speed)
    const q = qOn && (list.querySelector?.(`#q-${qOn}`) ?? list.querySelector?.(`#qr-${qOn}`) ?? list.querySelector?.(`#${qOn}`));
    if (q) { q.classList.add('hit'); q.setAttribute('aria-current', 'true'); if (qGo) { qGo = false; q.scrollIntoView?.({ block: 'start' }); } }
    else if (qGo && v === 'needs' && /^Q-/.test(qOn) && list.querySelector) { view = 'resolved'; place(); fill(); }
  }
  // the same HTML is not drawn again (a selected card, a caret stay); a new one gets its boxes' words from typed (a re-read and a reload
  // alike), the focused box its caret, a focused option card or Answer button its focus (X2e r4, inbox-live S3: found again by its question
  // and its data-key / data-act, as the deleted page did for #main), the list its scroll place. A kept box of this view the new HTML does not draw is gone: its words go
  function put(h, v) {
    if (h === html) return; html = h;
    const f = [...(list.querySelectorAll?.('textarea[id]') ?? [])].find(t => doc.activeElement === t), sel = f && [f.id, f.selectionStart, f.selectionEnd], y = list.scrollTop;
    const a = doc.activeElement, ak = !f && list.contains?.(a) && a.dataset?.id ? (a.dataset.key != null ? ['key', a.dataset.key] : a.dataset.act ? ['act', a.dataset.act] : null) : null, aq = ak && `[data-id=${JSON.stringify(a.dataset.id)}][data-${ak[0]}=${JSON.stringify(ak[1])}]`;
    list.innerHTML = h;
    for (const t of list.querySelectorAll?.('textarea[id]') ?? []) { const x = typed.get(at(t.id)); if (x) t.value = x.v; }
    for (const [k, x] of typed) if (x.view === v && k === at(x.id) && list.querySelector && !list.querySelector('#' + x.id)) typed.delete(k);
    const t = sel && list.querySelector?.('#' + sel[0]); if (t) { t.focus(); t.setSelectionRange(sel[1], sel[2]); }
    if (aq) list.querySelector?.(aq)?.focus({ preventScroll: true });
    list.scrollTop = y; drawn(list);
  }
  // X2e r3: a box of the window with an id: its words noted under the window's project (empty: nothing to keep)
  function note(t) { if (!t?.id || t.tagName !== 'TEXTAREA' || !el.contains(t)) return; if (t.value) typed.set(at(t.id), { id: t.id, v: t.value, view: t === box ? null : view }); else typed.delete(at(t.id)); }
  const boxPut = () => { const x = typed.get(at(box.id)); if (x) box.value = x.v; return !!x; };
  function set(m, focus = true) {
    if (!MODES.includes(m)) return;
    const was = shown().mode; s.mode = m; if (m !== 'minimized') s.open = m; save(); place();
    if (was === 'minimized' && m !== 'minimized') { back(); if (focus && shown().mode !== 'sheet') box.focus?.(); }   // a phone's keyboard would cover half the sheet just opened to read; a question link opens it to read the question
  }
  // M1b: the window's project - the pick made under the header's project (still registered), else the header's. A change re-points the
  // conversation first (o.open), then drops what the old project's reads were (the inbox's, the feed's) and reads the new one's
  const picked = () => { const k = s.pick; return k && hp && hp !== 'all' && k.on === hp && (!names || names.includes(k.to)) ? k.to : hp; };
  function follow() {
    const was = proj, on = pOn, host = hosting; proj = picked(); const moved = proj !== was;
    if (moved) { if (proj && proj !== 'all') { open(proj); if (!boxPut() && was) box.value = ''; } html = null; fSeq++; fOut = fAgain = false; fed = null; approvals = 0; if (was) { qOn = null; qGo = false; delete inbox.dataset.q; } }
    place(); if (moved && proj && on) fill(); if (moved && host && hosting) feed();
  }
  function pickTo(p) { if (!names?.includes(p) || !hp || hp === 'all') { sw.value = proj; return; } s.pick = p === hp ? null : { on: hp, to: p }; save(); follow(); }   // a name not registered is no pick
  function show(p) { pane = p; place(); if (p === 'chat' && !body.hidden) back(); }   // the chat came back from display:none without its scroll offset
  // the keyboard, read in the visual viewport's own events (never in a page paint): a change moves an open sheet
  const vv = win.visualViewport, keys = () => { const x = keyboard(vv, win.innerHeight); if (x.top !== kb.top || x.bottom !== kb.bottom) { kb = x; place(); } };
  vv?.addEventListener('resize', keys); vv?.addEventListener('scroll', keys);
  function move(x, y) { const b = layout({ ...s, x, y }, win.innerWidth, win.innerHeight).box; s.x = b.x; s.y = b.y; save(); place(); }
  function size(w, h) { s.w = Math.max(MIN_W, Math.round(w)); s.h = Math.max(MIN_H, Math.round(h)); save(); place(); }
  bar.addEventListener('click', () => set(s.open));
  bar.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set(s.open); } });
  el.addEventListener('keydown', e => {
    if (e.target === box && !slashEl.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); act += e.key === 'ArrowDown' ? 1 : -1; slash(); return; }   // the menu open: the arrows move its active row
    if (e.target === box && !slashEl.hidden && (e.key === 'Tab' || e.key === 'Escape')) { e.preventDefault(); e.stopPropagation();   // Tab takes the active command, Esc closes the menu (not the window)
      const on = slashEl.querySelector?.('[aria-selected=true]'); if (e.key === 'Tab' && on) box.value = on.dataset.slash + ' '; slashEl.hidden = true; box.removeAttribute('aria-activedescendant'); return; }
    if (e.key !== 'Escape' || shown().mode === 'minimized') return; e.preventDefault(); e.stopPropagation();
    if (e.target === box && st.busy) interrupt(); else set('minimized'); });
  // W3: the running turn's one interrupt - a turn is the same while busy holds with the same start (since); a new one can be stopped again
  function interrupt() { if (!st.busy || stopped) return false; stopped = true; stop(); place(); return true; }
  // moved by its head, resized by its corner (CSS resize): the size is read when the hand lets go
  head.addEventListener('pointerdown', e => { const L = shown(); if (L.mode !== 'floating' || e.target.closest?.('button, select')) return; drag = { dx: e.clientX - L.box.x, dy: e.clientY - L.box.y }; head.setPointerCapture?.(e.pointerId); });
  head.addEventListener('pointermove', e => { if (drag) move(e.clientX - drag.dx, e.clientY - drag.dy); });
  head.addEventListener('pointerup', () => { drag = null; });
  el.addEventListener('pointerdown', e => { resizing = shown().mode === 'floating' && !head.contains(e.target); });
  // F17: the element's size against the PLACED one (with the panel's width), and the width kept without the panel's: else a click widened it by 508 px again
  win.addEventListener('pointerup', () => { if (!resizing) return; resizing = false; const p = placed; if (p && el.offsetWidth && (el.offsetWidth !== p.w || el.offsetHeight !== p.h)) size(el.offsetWidth - p.panel, el.offsetHeight); });
  win.addEventListener('resize', () => place());
  place();
  return {
    el, bar, box, get mode() { return s.mode; }, /** X2b: the feed's last status (index.html pickDirty) */ get fed() { return fed; }, set, move, size, place, paint,
    /** M1b: the project the window shows (its chat, its sends, its picker): the pick, else the header's */
    get shows() { return proj; },
    // another project's inbox: read again if it was shown (newly shown, place() reads it); a link's question is kept through the first project the page sets
    // X2a: another project's feed too - the read out for the old one is dropped; hosting already, read it now (newly hosting, place() reads it)
    // M1b: the header's project; another one (no project yet at the boot is none) drops the pick
    project(p) { const h = p ?? ''; if (h && s.pick && s.pick.on !== h) { s.pick = null; save(); } hp = h; follow(); },
    /** M1b: the registered projects' names (GET /api/projects): the switcher's options; a pick no longer registered is dropped */
    projects(list) { names = [...(list ?? [])]; if (s.pick && !names.includes(s.pick.to)) { s.pick = null; save(); }
      const k = names.join('|'); if (k !== swKey) { swKey = k; sw.textContent = ''; for (const n of names) { const o = mk('option', '', n); o.value = n; sw.appendChild(o); } }
      follow(); },
    /** the chat's state (chatview's state callback): { busy, doing, since } */
    status(x) { const y = { ...(x ?? {}) }; if (!y.busy || y.since !== st.since) stopped = false; if (y.busy) sent = null; st = y; place(); },   // a turn settles a taken send
    /** X2c: a send was taken (index.html chatSend): the state words say so until the status shows its turn */
    sent() { sent = { at: now() }; paint(); },
    count(c) { n = Number(c) || 0; paint(); },
    /** a link with a question id (#q=Q-n, a Q chip) or the act cw-panel (X2d, id optional: a question or a card's element id): the window
     *  opens with its panel on Needs you, the id marked (a question answered since: Resolved) */
    question(id = null) { const was = pOn; qOn = id || null; qGo = !!qOn; if (qOn) inbox.dataset.q = qOn; else delete inbox.dataset.q; view = 'needs'; s.panel = true; pane = 'inbox'; save();
      if (shown().mode === 'minimized') set(s.open, false); else place(); if (was) fill(); },
    /** what the panel shows may have changed (a records line on the state stream, an answer sent): read it again if it is shown; v: only the view v may have */
    inboxPoke(v = null) { if (pOn && (!v || v === view)) fill(); },
    /** X2a: the feed may have changed (a stream event with a key of FEED_KEYS): read it again if the window hosts the conversation */
    feedPoke() { if (hosting) feed(); },
    /** X2a: the "/" menu again (index.html: the box emptied by a send) */
    slash,
    /** X2e r3: a box of the window whose words the window keeps (index.html unsaved: they live through a reload) */
    keeps: t => !!t?.id && el.contains(t) && typed.get(at(t.id))?.v === t.value,
    /** X2e r3: what a reload hands over (index.html reloadKeep): the typed words, the panel's view and the sheet's tab (not kept per device) */
    kept: () => ({ typed: [...typed], view, pane }),
    /** X2e r3: ... and takes back at the boot, before the first fill: the chat box at once, a panel box by the fill that draws it */
    keep(k) { for (const [key, x] of k?.typed ?? []) if (x?.id && typeof x.v === 'string') typed.set(key, x);
      if (VIEWS.some(w => w[0] === k?.view)) view = k.view; if (k?.pane === 'inbox' || k?.pane === 'chat') pane = k.pane; boxPut(); place(); },
    /** X2e r3: a box's words sent (index.html chatSend, inbox-acts go): not put back by a re-read or the next reload */
    drop(id) { typed.delete(at(id)); },
  };
}
