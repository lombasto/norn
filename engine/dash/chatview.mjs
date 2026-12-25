// controller-window L3 (PLAN 3.2 "Page", 2.2 cause 4): the conversation - one component with its own root that draws the controller chat by
// ADDING. It reads the thread's last 80 lines once (GET /api/chat/tail) and older ones on scroll-up; after that every line and live event
// comes on the page's one state stream (the `chat` event, L2) and is drawn where it lands: a line is one row (threadRow), a text piece goes
// into ONE text node at most once a frame, a tool is a row that runs with a clock and closes with a tick and its duration. It never reads
// /api/home for a line (that read was 0.27 to 0.54 s a line, MEASURED in PLAN 2.1). The page's other events (runs, check-ins, merges, what
// needs the owner) come from the page's own read and are put among the rows by their time (side). Nothing here knows the tab: W1's window
// mounts the same root. Each turn records the ms from Enter to the owner's line, the first and last painted character and the end of
// "working" (turns: the liveness number of L3's kill). Pure DOM through `doc` (a node test's fake has the few calls used).
// controller-window W3 (PLAN 3.3): his line written while a turn runs shows "waiting" until the CLI takes it (the live `taken` event, its
// echo: at the turn's next step or as the next turn), then as his plain line; while one waits the chat stays busy (it goes in next).
// RM-b-106 S2: on a seat of the chat style turns the hub holds the line until the running turn ends, and the chip says so.
// controller-window I2 (PLAN 3.6 "one flow"): an open question's thread joins the conversation - his messages as his line and the replies
// as the controller's, each tagged with the question (the side's question rows carry the thread: GET /api/home's needs, routes/inbox.mjs
// messagesOf). The record stays the question's thread; a closed question's lines leave with its row. His words a wake already carried (a
// qsay chat line, E1) are drawn once: the chat's own line.
// chat-roll-status S1 (RM-b-110): a roll (a takeover, a hand-off, a Settings restart) is said from the status the page last read, and the
// lines never carry rolling / handing_off / queued: the card stayed after the answer. S2: the window's answer may land before, between or
// after the lines that end the waiting, so one rule for every order: a status that says something waits (a roll or a queued message: holds)
// is read again ONCE when a line that can end it - a hand-off's segment line, a start - came since the view last had a status
// (rolled: the window reads its feed, the truth, the executor and the model too). At such a line a held status asks at once; one that lands
// later (late) asks when it lands. A read out answers the lines that come before it is back; a status with no end line since asks nothing.
// any-controller S8b / S10b r2: a line after which the seat or its rows may differ asks one read whatever the status holds - a takeover's segment
// line (a move by Norn begins by itself), a turn that may have marked the seat (a breach can; a tool failure or interrupt cannot) and a stream
// seat's failed end (stop at exit or spawn: no turn line): else the chip and the picker keep the seat left; with a read out it is asked as that one lands.
import { chatFold, threadRow, renderThread, emptyRow, liveRow, filterCat } from './home.mjs';
import { esc } from './cells.mjs';
import { icon } from './icons.mjs';   // cw-looks B4 (F13): the waiting chip's clock

// cw-scroll B9 (RM-b-99, the owner: it "always starts scrolled to the very beginning"): the view owns the scroll place - the one owner;
// the window (cwindow.mjs) asks it to put the place back when the chat shows again (back). The first fill and his own send stand at the
// end; his scroll sets the place; while it is at the end every change follows it (a row, the words being written, a side event, a row's
// late height: a picture, a font, by the size observer); scrolled up, nothing pulls him down; older rows come in above the row he reads
const TAIL = 80, WORDS = new Set(['you', 'controller', 'norn']), END = 60;   // END: px from the bottom that still read as "at the end"
export const qRows = e => (e.kind !== 'question' || e.resolved ? [] : (e.thread || []).filter(x => x.ev === 'say' || x.ev === 'reply')
  .map(x => ({ key: `q:${e.id}:${x.seq}`, ts: x.ts, cat: 'chat', kind: x.ev === 'say' ? 'qsay' : 'controller', q: e.id, text: x.text ?? '', ...(x.pics ? { pics: x.pics } : {}) })));   // pictures-view S2: the message's judged pics (S1), drawn by the row
// a reply's row is the controller's row with the question's tag in its head (home.mjs draws the tag on his qsay row; this is its other half)
const QWHO = '<div class="who">controller · ', qTag = q => `<div class="who">controller · in the thread of <a href="#" class="id" data-rid="${esc(q)}">${esc(q)}</a> · `;
/** o: { doc, get (the page's GET -> JSON), frame (requestAnimationFrame), now (ms clock), every / clear (setInterval / clearInterval), ctx () -> the rows' ctx
 *  (prose keys, sanitize, open check-ins, loaded check-in text, dwarves), added (li, e, again) a row just drawn (the page fades it in)
 *  or redrawn (again: its marks only), state (st) the chat's state changed (the page's state line), turned (t) a turn's record closed,
 *  rolled () a line may have ended what the held status says waits (the window reads its feed: status() answers),
 *  opened () open() swapped in the fresh thread (CI-49044869201: the page paints its outbox again, a send made before the tail answered),
 *  watch (fn) -> a ResizeObserver calling fn (B9: a size change of the thread or the scroller) } -> { root, open, event, side, status, filter, sent, older, back, day, turns, project, last } */
export function createChatView({ doc = globalThis.document, get, frame = fn => globalThis.requestAnimationFrame(fn), now = () => Date.now(), every = (fn, ms) => globalThis.setInterval(fn, ms), clear = h => globalThis.clearInterval(h), ctx = () => ({}), added = () => {}, state = () => {}, turned = () => {}, rolled = () => {}, opened = () => {}, watch = fn => new globalThis.ResizeObserver(fn) } = {}) {
  const root = doc.createElement('div'); root.className = 'hscroll chatview'; root.id = 'thread';
  const more = doc.createElement('button'); more.className = 'ghost small chat-older'; more.type = 'button'; more.dataset.act = 'chat-older'; more.hidden = true; more.innerHTML = icon('up', 14) + '<span>older messages</span>';   // B12: the rows above, as "newest" points down
  let ol = doc.createElement('ol'); ol.className = 'thread'; root.appendChild(more); root.appendChild(ol);
  // B9: the scroll place - his last place (top), or at the end (end: follow the newest)
  let pin = { top: 0, end: true };
  const toEnd = () => { root.scrollTop = root.scrollHeight; }, follow = () => { if (pin.end) toEnd(); };
  const sized = watch(follow); sized.observe(root); sized.observe(ol);   // the scroller resized (a mode, the keyboard), a row grew late
  // B10 (RM-b-99): scrolled up, nothing pulls him down - so a "newest" button says lines came (fresh: his, the controller's and Norn's rows
  // added since he left the end; not a redraw, a tool, the words being written) and a press is toEnd(). Its holder is a line of 0 px kept at
  // the thread's foot (cwindow.css: sticky), always there, so showing the button changes no height and moves no row
  const foot = doc.createElement('div'), nb = doc.createElement('button'); foot.className = 'chat-newest-at'; nb.className = 'chat-newest'; nb.type = 'button'; nb.hidden = true;
  foot.appendChild(nb); root.appendChild(foot);
  let fresh = 0, drawn = '';
  function badge() {
    if (pin.end) fresh = 0; const k = `${pin.end}:${fresh}`; if (k === drawn) return; drawn = k; nb.hidden = pin.end;
    nb.innerHTML = icon('down', 14) + `<span>newest${fresh ? ` · ${fresh}` : ''}</span>`;
    nb.setAttribute('aria-label', fresh ? `${fresh} new message${fresh === 1 ? '' : 's'}, go to the newest` : 'go to the newest message');
  }
  const arrived = e => { if (!pin.end && WORDS.has(e?.kind)) { fresh++; badge(); } };
  // B10b: the press hides the focused button, which dropped the focus to the page body; it goes to the scroller (a script-only stop: the
  // arrow keys and Page Up scroll the thread, Tab goes on to the box), not to the box - on a phone that opens the keyboard over the lines
  // A Tab from the scroller itself would enter its first control (older messages, at the top: the thread jumps up), so it starts from the
  // foot, its last child, and the browser's own Tab goes on past the thread
  // B10c (CI-48437430531): End on the scroller or its foot is the button's act. The browser's End is a smooth scroll to the end as it stood at
  // the press: a row that grew in its flight (not yet "at the end", so nothing followed) left the thread short of the end it asked for
  // (measured in Edge: a row 40 or 120 px taller 30 ms after End). end-hold S1: a jump made while a scroll still glides (Page Up, End in its
  // flight) is pulled back by the glide's rest, applied after it (43 to 152 px short). CI-48951203380: a hold ended at scrollend ended at the
  // jump's own (an instant scroll fires one), and the rest after it left the thread 103 px short with the button. So the jump holds the end
  // (going) until his next input on the thread (a wheel, a touch, a press, a key other than End): a scroll in the hold is no scroll of his
  // (a glide's rest, a late row) and takes the end again; his own scroll up always starts with an input, which ends the hold first
  root.tabIndex = -1; foot.tabIndex = -1;
  let going = false;   // End's hold
  const latest = () => { pin = { top: root.scrollTop, end: true }; toEnd(); badge(); going = true; }, his = () => { going = false; };
  for (const k of ['wheel', 'touchstart', 'pointerdown']) root.addEventListener(k, his, { passive: true });
  root.addEventListener('keydown', e => { if (e.target !== root && e.target !== foot) return his();   // End in a row's field moves its caret
    if (e.key === 'End' && !e.shiftKey && !e.altKey) { e.preventDefault(); latest(); return; } his(); if (e.key === 'Tab' && !e.shiftKey && e.target === root) foot.focus({ preventScroll: true }); });
  nb.addEventListener('click', () => { latest(); root.focus({ preventScroll: true }); });
  let project = null, fold = chatFold(), cursor = 0, next = 0, loading = null, early = [], st = {}, filter = 'all', side = [], gone = {}, have = [], seq = 0;   // have: the thread's lines from cursor on
  const rows = new Map(), liveTools = new Map(), turns = [];   // key -> { e, li }; a tool id -> its row's key (a live start before its line)
  let stream = null, turn = null, ticker = null, asked = false, late = false, seats = false;   // stream: the answer being written { li, node, buf, queued }; turn: the open turn record; asked: a read asked, not yet answered (status()); late: an end line came that no read asked after it answers; seats: a seat line (seatLine) came while a read was out
  const holds = s => !!(s.rolling || s.handing_off || s.queued);   // a status that says something waits: a line may have ended it
  const seatLine = l => (l.kind === 'segment' && l.why === 'takeover') || (l.kind === 'turn' && !l.ok && !['interrupted', 'tool_failed'].includes(l.subtype)) || (l.kind === 'stop' && ['exit', 'spawn'].includes(l.why));
  const held = [];   // written rows a tool start closed before their whole text line came: each line takes the oldest one's place
  const waits = new Set();   // W3: the keys of his rows written while busy and not yet taken by the CLI
  const cx = () => ({ ...ctx(), project, filter, now: now(), gone });
  const rowHtml = e => { const h = threadRow(e, cx()); return e.q && e.kind === 'controller' ? h.split(QWHO).join(qTag(e.q)) : h; };
  const said = e => e.kind === 'qsay' && [...rows.values()].some(r => !r.side && r.e?.kind === 'qsay' && r.e.q === e.q && r.e.text === e.text);   // a wake's line has his words
  const fromHtml = h => { const t = doc.createElement('template'); t.innerHTML = h; return t.content.firstElementChild; };
  const keyed = li => !!li?.dataset?.key;
  const kids = () => [...ol.children];
  const tail = () => kids().find(li => !keyed(li) && !li.classList.contains('thread-empty') && !li.classList.contains('ev-held')) ?? null;   // the stream row, the page's sending row, the live row
  const at = ts => { const v = Date.parse(ts ?? ''); return Number.isFinite(v) ? v : 0; };
  // ---- rows
  function put(e, before) {
    const html = rowHtml(e), li = fromHtml(html); rows.set(e.key, { e, li, html }); ol.insertBefore(li, before); added(li, e); return li;
  }
  // cw-looks B6: a redrawn row goes to added too (again = true: the page paints its marks on the new node - a question's pick - without the fade)
  function redraw(e) { const r = rows.get(e.key); if (!r) return; const html = rowHtml(e), li = fromHtml(html); r.li.replaceWith(li); Object.assign(r, { li, e, html }); if (waits.has(e.key)) chip(li); added(li, e, true); }
  // W3: the waiting chip on his row (a redraw puts it back); taken() takes it off - the row stays, as his line. B4: a clock on it, the bubble dimmed (CSS): waiting is not sent
  // RM-b-106 S2: a seat that chats in turns (one process per message; S4: or cold) cannot take a line into the turn that runs: it gets a turn of its own
  const waitWords = () => ['turns', 'cold'].includes(st.choices?.executors?.find(c => c.name === st.executor)?.style) ? 'answered after this turn' : 'goes in at the next step';
  function chip(li) { li.classList.add('ev-waiting'); if ([...li.children].some(c => c.classList?.contains('cw-wait'))) return;
    const c = doc.createElement('span'); c.className = 'chip cw-wait'; c.innerHTML = icon('clock', 12) + 'waiting · ' + waitWords(); li.appendChild(c); }
  function unwait(k) { waits.delete(k); const li = rows.get(k)?.li; if (!li) return; li.classList.remove('ev-waiting'); for (const c of [...li.children]) if (c.classList?.contains('cw-wait')) c.remove(); }
  function taken(text) { const k = [...waits].find(x => rows.get(x)?.e?.text === text); if (k) unwait(k); }
  const sideAt = e => kids().find(li => keyed(li) && at(li.dataset.ts) > at(e.ts)) ?? tail();   // a side event among the rows by its time
  function empty() {
    for (const li of kids()) if (li.classList.contains('thread-empty')) li.remove();
    const h = emptyRow([...rows.values()].map(r => r.e), { project, filter }); if (h) ol.insertBefore(fromHtml(h), ol.firstChild);
  }
  function tick() {   // a running tool's clock, once a second while one runs
    const run = [...rows.values()].filter(r => r.e.kind === 'tool' && !r.e.done);
    for (const r of run) redraw(r.e);
    if (!run.length && ticker !== null) { clear(ticker); ticker = null; } follow();
  }
  const clock = () => { if (ticker === null) ticker = every(tick, 1000); };
  // ---- the chat's state (the live row where the reply will appear)
  function setState(s) {
    st = s; const old = kids().find(li => li.id === 'chat-live-row'), h = (filterCat(filter) ?? 'chat') === 'chat' ? liveRow(st, now()) : '';
    if (old) old.remove(); if (h) ol.appendChild(fromHtml(h));
    state(st);
  }
  // ---- the answer being written: pieces gather in buf, one frame writes them into the one text node
  function piece(text) {
    if (!stream) { const li = doc.createElement('li'); li.className = 'ev ev-controller ev-stream'; li.dataset.cat = 'chat';
      const who = doc.createElement('div'); who.className = 'who'; who.innerHTML = 'controller · writing';
      const msg = doc.createElement('div'); msg.className = 'msg txt pre'; const node = doc.createTextNode(''); msg.appendChild(node);
      li.appendChild(who); li.appendChild(msg); ol.insertBefore(li, kids().find(x => x.id === 'chat-live-row') ?? null);
      if (filterCat(filter) && filterCat(filter) !== 'chat') li.hidden = true;
      stream = { li, node, buf: '', queued: false }; added(li, { kind: 'stream' }); }
    stream.buf += text;
    if (!stream.queued) { stream.queued = true; const s = stream; frame(() => flush(s)); }
  }
  function flush(s) {
    s.queued = false; if (!s.buf || s !== stream) return;
    s.node.appendData(s.buf); s.buf = ''; follow();
    if (turn) { const t = now() - turn.enter; turn.first ??= t; turn.last = t; }
  }
  function streamEnd() { if (stream) { stream.li.remove(); stream = null; } for (const li of held.splice(0)) li.remove(); }
  function busy(doing) { if (!st.busy || st.doing !== doing) setState({ ...st, busy: true, since: st.since ?? now(), doing }); }
  // ---- a thread line (i: its number in the thread file)
  function line(l, i) {
    if (i < next) return; next = i + 1; have.push(l);
    const was = !!st.busy, r = fold.line(l, i); draw(l, r);
    if (l.kind === 'owner' && was && r.add) { waits.add(r.add.key); const li = rows.get(r.add.key)?.li; if (li) chip(li); }   // W3: written while a turn runs
    mark(l, r);
  }
  function draw(l, r) {   // the line's row: a tool's live row renamed, the written row replaced, else a row added; the rows it changed redrawn
    if (r.add?.kind === 'tool' && r.add.id && liveTools.has(r.add.id)) {   // its live row was drawn at the start: the line names it
      const k = liveTools.get(r.add.id), old = rows.get(k); liveTools.delete(r.add.id);
      Object.assign(r.add, { since: old.e.since, ms: old.e.ms, done: old.e.done, error: old.e.error }); rows.delete(k); rows.set(r.add.key, { e: r.add, li: old.li }); redraw(r.add); }
    else if (l.kind === 'text') { if (stream?.buf) flush(stream); const old = held.shift() ?? stream?.li ?? null; if (old && old === stream?.li) stream = null;   // the whole block takes the written row's place
      put(r.add, old ?? tail()); old?.remove(); empty(); arrived(r.add); }
    else if (r.add) { put(r.add, tail()); empty(); arrived(r.add); }
    if (r.add?.kind === 'qsay') for (const [k, x] of rows) if (x.side && x.e.kind === 'qsay' && x.e.q === r.add.q && x.e.text === r.add.text) { x.li.remove(); rows.delete(k); }   // I2: his words once
    for (const e of r.update) redraw(e);
    if (r.add?.kind === 'tool' && !r.add.done) clock();
  }
  function mark(l, r) {   // the chat's state and the turn's record
    if (l.kind === 'start' || (l.kind === 'segment' && l.why === 'handoff')) { if (holds(st) && !asked) { asked = true; late = false; rolled(); } else late = true; }
    if (seatLine(l)) { if (asked) seats = true; else { asked = true; late = false; rolled(); } }   // S8b / S10b r2: the seat or its rows may differ
    if (l.kind === 'start' && l.warm) setState({ ...st, running: true });   // a window opened: the head's "session open" by the line that says it in the thread (a seat that chats in turns has no warm start: nothing runs between its turns)
    if (l.kind === 'owner') { if (turn && turn.own === undefined) turn.own = now() - turn.enter; busy(st.doing ?? 'thinking'); }
    else if (l.kind === 'tool') busy(`running ${r.add?.name ?? l.name}`);
    else if (l.kind === 'turn' || l.kind === 'stop' || l.kind === 'interrupt' || l.kind === 'norn') {   // the turn's real end (L1: busy is false at its line)
      streamEnd();
      if (l.kind === 'stop') for (const k of [...waits]) unwait(k);   // the process went: what it never took shows as written (no chip that never clears)
      // W3: a line still waiting goes in next (an interrupt keeps it too): the chat stays busy until it is taken and answered
      if (waits.size) { if (l.kind !== 'interrupt') setState({ ...st, busy: true, since: now(), doing: 'thinking' }); return; }   // the stopped turn's own end, then a new start: the next turn (cwindow's one Esc per turn)
      setState({ ...st, busy: false, since: null, doing: null, ...(l.kind === 'stop' ? { running: false } : {}) });
      if (turn && turn.idle === undefined && turn.own !== undefined) { turn.idle = now() - turn.enter; turned(turn); turn = null; }
    }
  }
  // ---- a live event (L1's LIVE: join, piece, thinking, tool_start, tool_done)
  function live(v) {
    if (v.kind === 'join') { if (v.text) piece(v.text); for (const t of v.tools || []) toolStart(t.id, t.name, t.since); if (v.text || v.tools?.length || v.thinking) busy(v.thinking ? 'thinking' : 'writing'); return; }
    if (v.kind === 'piece') { piece(v.text ?? ''); busy('writing'); return; }
    if (v.kind === 'taken') { taken(v.text); busy(st.busy ? st.doing ?? 'thinking' : 'thinking'); return; }   // W3: the CLI took a line: a turn runs on it
    if (v.kind === 'thinking') { if (v.on) busy('thinking'); return; }
    if (v.kind === 'tool_start') { toolStart(v.id, v.name, now()); busy(`running ${String(v.name).replace(/^mcp__norn__/, '')}`); return; }
    if (v.kind === 'tool_done') { const k = liveTools.get(v.id) ?? [...rows.values()].find(r => r.e.kind === 'tool' && r.e.id === v.id)?.e.key, r = rows.get(k);
      if (r) { Object.assign(r.e, { done: true, ms: v.ms ?? r.e.ms, error: !!v.is_error }); redraw(r.e); } }
  }
  function toolStart(id, name, since) {
    if (!id || liveTools.has(id) || [...rows.values()].some(r => r.e.kind === 'tool' && r.e.id === id)) return;
    if (stream) { if (stream.buf) flush(stream); stream.li.classList.add('ev-held'); held.push(stream.li); stream = null; }   // a tool after text: the text so far stays where it is until its whole line comes
    const e = { key: `t:${id}`, ts: new Date(since ?? now()).toISOString(), cat: 'chat', kind: 'tool', id, name: String(name ?? 'tool').replace(/^mcp__norn__/, ''), arg: '', since: since ?? now(), ms: null, done: false, error: false };
    liveTools.set(id, e.key); put(e, tail()); empty(); clock();
  }
  // ---- the page's side events (runs, check-ins, merges, needs: GET /api/home's events that are not chat lines), put by their time; and what
  // became of the runs and orders its done cards could undo (past, home.mjs): a card whose words changed is drawn again
  function setSide(events, past = gone) {
    const was = gone; gone = past; for (const { e } of [...rows.values()]) if (e.kind === 'done' && was[e.line] !== gone[e.line]) redraw(e);
    side = events.filter(e => !/^c\d+$/.test(e.key)).flatMap(e => [e, ...qRows(e)]).filter(e => !said(e));
    const want = new Set(side.map(e => e.key));
    for (const [k, r] of rows) if (r.side && !want.has(k)) { r.li.remove(); rows.delete(k); }
    for (const e of side) { const r = rows.get(e.key);
      if (!r) { put(e, sideAt(e)); rows.get(e.key).side = true; arrived(e); }   // B10: a reply in a question's thread is the controller's line too
      else if (rowHtml(e) !== r.html) { redraw(e); r.side = true; } }   // a row that reads the same is left alone (an open check-in stays open)
    empty(); follow();
  }
  // ---- first load and scroll-up
  const caught = () => { const wait = early; early = []; for (const x of wait) event(x); };   // the lines that came while a read was out, drawn after it (event)
  async function open(p) {
    if (p !== project) { side = []; gone = {}; }   // the old project's: its runs stood in the new one's thread until the new feed came, its line numbers are not these
    const my = ++seq; project = p; loading = get(`/api/chat/tail?project=${encodeURIComponent(p)}&n=${TAIL}`);
    const d = await loading; if (my !== seq) return; loading = null;
    fold = chatFold(); rows.clear(); liveTools.clear(); waits.clear(); stream = null; cursor = d.cursor; next = d.cursor; have = [...d.lines];
    const evs = []; d.lines.forEach((l, j) => { const r = fold.line(l, d.cursor + j); if (r.add) evs.push(r.add); }); next = d.cursor + d.lines.length;
    const fresh = fromHtml(renderThread(evs, { ...cx(), status: null })); ol.replaceWith(fresh); sized.unobserve(ol); sized.observe(fresh); ol = fresh;
    const by = new Map(evs.map(e => [e.key, e])); for (const li of kids()) if (keyed(li)) rows.set(li.dataset.key, { e: by.get(li.dataset.key), li, html: null });
    pin = { top: 0, end: true }; badge();   // B9: the first fill (a page load, a project switch) shows the newest, wherever the old thread stood
    more.hidden = cursor === 0; setSide(side); setState(st);
    if (evs.some(e => e.kind === 'tool' && !e.done)) clock();
    caught();
    opened(); toEnd();   // CI-49044869201: what the page paints there (its outbox) is part of what the first fill shows
  }
  async function older() {
    if (!project || cursor === 0 || loading) return;
    const p = project, my = seq; loading = get(`/api/chat/tail?project=${encodeURIComponent(p)}&n=${TAIL}&before=${cursor}`);
    let d; try { d = await loading; } catch (e) { if (my === seq) { loading = null; caught(); } throw e; }
    if (my !== seq) return; loading = null;
    // a row is drawn once every line after it is read, those the view has too: drawn line by line, each call stood as running for good, a decided card kept its buttons
    const f = chatFold(), evs = d.lines.map((l, j) => f.line(l, d.cursor + j).add), first = kids().find(keyed) ?? tail(); have.forEach((l, j) => f.line(l, cursor + j));
    // B9: the row he reads (the first whose bottom is under the scroller's top, read now: he may have scrolled while the lines came) keeps its y
    const y = root.getBoundingClientRect().top, look = kids().find(li => keyed(li) && !li.hidden && li.getBoundingClientRect().bottom > y), was = look?.getBoundingClientRect().top;
    for (const e of evs) if (e && !rows.has(e.key)) put(e, first);
    have = [...d.lines, ...have]; cursor = d.cursor; more.hidden = cursor === 0; empty();
    if (look) root.scrollTop += look.getBoundingClientRect().top - was;
    caught();
  }
  more.addEventListener('click', () => older());
  // B9: his scroll sets the place; a hidden root (display: none, minimized or the sheet's other tab) reads 0 and is not his scroll. In End's
  // hold (going) the place is the end he asked for, wherever the glide's rest put it: the scroll takes it again
  root.addEventListener('scroll', () => { if (!root.clientHeight) return; if (going && root.scrollHeight - root.scrollTop - root.clientHeight > 1) toEnd();
    pin = { top: root.scrollTop, end: going || root.scrollHeight - root.scrollTop - root.clientHeight < END }; badge(); if (root.scrollTop < 40) older(); });
  const newest = () => kids().map(li => rows.get(li.dataset?.key)?.e).findLast(e => e && WORDS.has(e.kind)) ?? null;
  /** a state stream `chat` event: { project, i, line } | { project, live } */
  function event(d) {
    if (!d || d.project !== project) return;
    if (loading && !d.live) { early.push(d); return; }   // the tail is on its way: its lines first, then these (a line it has is skipped)
    if (d.live) live(d.live); else if (Number.isInteger(d.i) && d.line) line(d.line, d.i);
    follow();
  }
  return {
    root, turns, open, older, event, side: setSide,
    /** B9: put the scroll place back after the root was hidden or moved (it lost its offset): the window asks this when the chat shows again */
    back() { root.scrollTop = pin.end ? root.scrollHeight : pin.top; },
    /** this PC's day changed (index.html dayTurn): a time of the day before is printed with its day, and no feed read draws the chat's own lines again. A row that reads the same is left alone */
    day() { for (const r of [...rows.values()]) if (rowHtml(r.e) !== r.html) redraw(r.e); follow(); },
    get project() { return project; },
    /** the newest words (W1's minimized bar): the answer being written, else the newest row of the owner, the controller or Norn; and when that was said (null: it is being written, or there is none) */
    get last() { return stream ? stream.node.data + stream.buf : newest()?.text ?? ''; },
    get lastAt() { return stream ? null : newest()?.ts ?? null; },
    /** the page's read of the chat's state (GET /api/home status): the live row and the state line */
    status: s => { const again = seats || (late && holds(s ?? {})); asked = false; late = false; seats = false; setState({ ...(s ?? {}) }); follow(); if (again) { asked = true; rolled(); } },   // S2: it may be older than the end line (S8b: than a breach's mark): the read asked now is sent after it
    /** a filter of the page's (HOME_FILTERS): the rows of other categories hide */
    filter(f) { filter = f; const show = filterCat(f); for (const { e, li } of rows.values()) li.hidden = !!show && e.cat !== show; if (stream) stream.li.hidden = !!show && show !== 'chat'; empty(); setState(st); follow(); },
    /** the owner pressed Enter: a new turn record (its own line, first and last character, "working" cleared: ms after this); B9: he asked to see his line, the end */
    sent() { turn = { enter: now() }; turns.push(turn); pin = { top: root.scrollTop, end: true }; toEnd(); badge(); },
  };
}
