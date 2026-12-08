// The Inbox page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// A chip shows or hides its group (Questions, Cards, Resolved, Mail); the view stays in pages/inbox.mjs through stream repaints. readable-text
// S8: Mail loads its mails (GET /api/mail) when it is turned on, and a MAIL chip in any text opens it there (open-mail).
// inbox-live S1 (owner DIR-a-89: "i hit send, then nothing"): the buttons that answer a question (an option, Send, "already answered in",
// "Yes, rule it", "Got it" - on the Inbox, the Controller's side column and the Tests page) show at once that the tap was taken: the pressed
// button reads "sending" and every answer button of that question is disabled until the repaint, typed words stand in the question's
// thread marked as being sent, a second tap or Enter in flight sends nothing. A refusal keeps the words and says why beside the control.
// dash-speed S14: the typed words leave the box for the thread at once (pending); refused, that row stays marked failed with the reason
// and a Retry, and the words go back to the box. A reply the state stream brings lands in its question's thread at once (recLand).
// readable-text S2: also the prose renderer's acts for every page's text (open a file, a doc, an alarm's run; copy a path; more / less).
import { inboxView, sendingMsg, failNote, liveMsg } from './inbox.mjs';
// inbox-live S3 (owner: "it should just be click to select the card itself (highlighting the card) and then the choose button is for
// choosing your selected card"): an option card is a radio of its question's group. A click, Space or an arrow key selects it; the
// question's one Choose button answers with the selected card and is disabled before. The selection is kept here, so a repaint keeps it.
import { replyParts, chatParts, chatState, chatStateClass, createOutbox } from '../home.mjs';
import { play } from '../norn/motion.mjs';
import { pathOpen, alarmOpen } from '../prose.mjs';

// question id -> the send in flight or the last refused one { act, choice, project, body, text, typed, draft, state, msg } (home.mjs
// createOutbox): kept here, so a stream repaint (it rebuilds #main) shows them again (index.html paintMain calls answerPaint)
const out = createOutbox();
// controller-window I1: the cards live in two homes, the page (#main) and the controller window's inbox panel (#cwin, cwindow.mjs); the
// panel never draws a card the page shows (on the Inbox page it says so), so a question's ids stay one per document
const inHomes = sel => ['#main', '#cwin'].flatMap(h => sel.split(',').map(x => `${h} ${x.trim()}`)).join(', ');
const ANS = '[data-act="answer"],[data-act="answer-text"],[data-act="answer-from"],[data-act="rule"],[data-act="got-it"]';
const btns = id => [...document.querySelectorAll(ANS)].filter(b => b.dataset.id === id);
const pressed = (id, x) => btns(id).filter(b => b.dataset.act === x.act && (b.dataset.choice ?? '') === (x.choice ?? ''));
// question id -> the key of its selected option card (S3). The page is drawn with nothing selected; pickPaint marks the selected card
// (aria-checked, the group's one Tab stop) and writes its key and answer text into the question's Choose button. A key the options
// no longer have (the controller revised them) is no selection.
const picked = new Map();
const RADIO = '.opt[role="radio"]', CHOOSE = '.qanswer [data-act="answer"]';
function pickPaint() {
  for (const g of document.querySelectorAll(inHomes('.opts[role="radiogroup"]'))) {
    const id = g.dataset.id, cards = [...g.querySelectorAll(RADIO)], on = cards.find(c => c.dataset.key === picked.get(id)), b = g.closest('.q')?.querySelector(CHOOSE);
    if (!on) picked.delete(id);
    cards.forEach((c, i) => { c.setAttribute('aria-checked', String(c === on)); c.tabIndex = (on ? c === on : !i) ? 0 : -1; });
    if (!b) continue;
    b.disabled = !on; b.textContent = on ? `Choose (${on.dataset.key})` : 'Choose';
    if (on) { b.dataset.choice = on.dataset.key; b.dataset.text = on.dataset.text; } else { delete b.dataset.choice; delete b.dataset.text; }
  }
}
function pick(card) { const id = card.dataset.id; if (out.pending(id)) return; picked.set(id, card.dataset.key); pickPaint(); }   // an answer on its way: its card stays
/** the key an arrow key or Space selects from `cur` in the group's keys (arrows wrap); null = not a key of the group */
export function pickStep(keys, cur, key) {
  const d = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : key === ' ' ? 0 : null; if (d === null) return null;
  return keys[(keys.indexOf(cur) + d + keys.length) % keys.length];
}
// index.html wires both: a click anywhere on a card selects it (a link or button inside the card keeps its own click); on a focused
// card the arrow keys move the selection with the focus and Space selects it. Neither answers.
export function pickClick(e) { const card = e.target.closest?.(RADIO); if (card && !e.target.closest('a,button,summary,input,textarea')) pick(card); }
export function pickKey(e) {
  const card = e.target.matches?.(RADIO) ? e.target : null; if (!card || e.ctrlKey || e.metaKey || e.altKey) return;
  const cards = [...card.parentElement.querySelectorAll(RADIO)], k = pickStep(cards.map(c => c.dataset.key), card.dataset.key, e.key); if (k === null) return;
  e.preventDefault(); const to = cards.find(c => c.dataset.key === k); pick(to); to.focus();
}
// a repaint rebuilds the cards: the focused card (or Choose button) of a question -> its place on the new page (index.html paintMain)
export function pickKeep() { const a = document.activeElement; return a?.matches?.(`#main ${RADIO}, #main ${CHOOSE}`) ? { id: a.dataset.id, key: a.matches(RADIO) ? a.dataset.key : null } : null; }
export function pickFocus(k) {
  if (!k) return; const art = document.getElementById('q-' + k.id);
  (k.key === null ? art?.querySelector(CHOOSE) : [...(art?.querySelectorAll(RADIO) ?? [])].find(c => c.dataset.key === k.key))?.focus({ preventScroll: true });
}
// a question's thread; one nobody wrote in yet has none: a mark or a landed message opens one
function threadOf(card, id) {
  let ol = card.querySelector('.qthread');
  if (!ol) { ol = document.createElement('ol'); ol.className = 'qthread'; ol.id = 'qt-' + id; card.querySelector('.qmaybe, .qanswer')?.before(ol); }
  return ol;
}
// fade: a mark new to the page fades in (S14); index.html paintMain passes false - its own scan of the page before and after covers them
const MARKS = inHomes('.qsending, .qfailed');
export function answerPaint(fade = true) {
  const had = new Set([...document.querySelectorAll(MARKS)].map(e => e.id));
  for (const el of document.querySelectorAll(inHomes('.qsending, .qfailed, .qfail'))) el.remove();
  for (const b of document.querySelectorAll(inHomes('[data-sending]'))) { b.innerHTML = b.dataset.sending; delete b.dataset.sending; b.disabled = false; }
  pickPaint();   // before the sends: the Choose button of an answer on its way has its key again, then reads "sending"
  for (const [id, x] of out.entries()) {
    const failed = x.state === 'failed';
    if (!failed) { for (const b of btns(id)) { b.dataset.sending = b.innerHTML; b.disabled = true; } for (const b of pressed(id, x)) b.textContent = 'sending ...'; }   // its own markup, put back as it was
    const card = document.getElementById('q-' + id);
    if (x.text && card) threadOf(card, id).insertAdjacentHTML('beforeend', sendingMsg(id, x.text, failed ? x : null));   // a choice stands as its "(b) text"
    else if (failed) pressed(id, x)[0]?.parentElement.insertAdjacentHTML('beforeend', failNote(x.msg, x.stale, { id, project: x.project }));
    const box = failed && document.getElementById('ans-' + id);
    if (box) { const t = out.back(id); if (t !== null && !box.value.trim()) { box.value = t; box.dispatchEvent(new Event('input', { bubbles: true })); } }   // the words back in the box, once (the draft keeps them)
  }
  if (fade) play([...document.querySelectorAll(MARKS)].filter(e => !had.has(e.id)), 'enter');
}
// one POST /api/answer for the outbox entry of question id; a refusal leaves it failed (its Retry sends it again)
async function go(c, id, x) {
  if (!out.send(id, x)) return;
  if (x.typed) { const box = document.getElementById('ans-' + id); if (box && box.value.trim() === x.text.trim()) box.value = ''; c.draftDrop(null, '#ans-' + id); }   // the words move from the box to the thread
  answerPaint(); c.step('pending:answer');
  try { await c.post('/api/answer', { project: x.project, id, ...x.body }); }
  catch (e) { out.fail(id, e.message, { stale: e.stale }); answerPaint(); c.err(e.message); return; }   // stale: home.mjs createPost
  if (x.draft && !x.typed) c.draftDrop(null, '#ans-' + id);   // a picked answer closes the question: its box's draft goes too
  out.ok(id); if (x.act === 'answer') picked.delete(id); c.err(''); await c.render(); answerPaint();   // the old page keeps its mark until the repaint; a failed refetch clears it here
}
// text: the typed words (typed) or a picked card's "(b) text" - either stands in the thread from the tap on
const send = (b, c, body, { text, typed = false, draft = true } = {}) => { const d = b.dataset;
  go(c, d.id, { act: d.act, choice: d.choice, project: d.project || c.S.project, body, text, typed, draft }); };
/** S14: the records a state-stream rec event carried -> each question reply or owner message for a question on the page lands in its
 *  thread at once (inbox.mjs liveMsg); a reply ends the "waiting" line under it. The stream's poke still reads the Inbox after, which
 *  draws the same row (same id): nothing moves. -> the rows landed */
export function recLand(records, c) {
  let n = 0;
  for (const r of records || []) {
    const card = r?.kind === 'question' && document.getElementById('q-' + r.id), html = card && !document.getElementById(`qm-${r.id}-${r.seq}`) && liveMsg(r, { project: c.S.project, prose: proseKeys(c) });
    if (!html) continue;
    const ol = threadOf(card, r.id), wait = ol.querySelector('.qlive, .qsending, .qfailed');
    if (wait) wait.insertAdjacentHTML('beforebegin', html); else ol.insertAdjacentHTML('beforeend', html);
    if (r.ev === 'reply') ol.querySelector('.qlive')?.remove();
    play([document.getElementById(`qm-${r.id}-${r.seq}`)], 'enter'); n++;
  }
  return n;
}
// inbox-live S2: the page's one clock. Each second it re-words the lines of a reply on its way (an Inbox question's phase line, the
// Controller thread's line and its header twin) from the data the last paint left on them - it reads nothing from the server; the
// mark's element stays, so its movement (CSS, the motion policy) never restarts. now: a test's clock.
const CLOCK = '<b class="lclock">';
export function livePaint(now = Date.now()) {
  for (const el of document.querySelectorAll('.qlive')) {
    const d = el.dataset, p = d.reply ? replyParts(JSON.parse(d.reply), now, d.stale ? Number(d.stale) : null) : d.chat ? chatParts(JSON.parse(d.chat), now) : null; if (!p) continue;
    const t = el.querySelector('.ltext'), m = el.querySelector('.lmark');
    const at = p.html.indexOf(CLOCK), end = at < 0 ? -1 : p.html.indexOf('<', at + CLOCK.length), frame = at < 0 ? p.html : p.html.slice(0, at) + p.html.slice(end);
    if (el._live !== frame) { t.innerHTML = p.html; el._live = frame; }   // new words: the line is redrawn
    else if (at >= 0) t.querySelector('.lclock').textContent = p.html.slice(at + CLOCK.length, end);   // the same words: only the clock's text moves (a link in the line keeps its element under a click)
    if (m.textContent !== p.mark) m.textContent = p.mark;
    m.classList.toggle('pulse', !p.stall && p.mark === '▶'); el.classList.toggle('qstall', p.stall);
    const hd = d.chat && document.getElementById('chat-state'); if (hd) hd.textContent = chatState(JSON.parse(d.chat), now);
  }
}
/** inbox-live S3: the Controller's state line once a send was taken (sent: { at }, null = none). Until the status shows the turn the
 * line says the message waits - never the status's "idle" / "session open", which a repaint between the send and the turn put there.
 * A turn (busy) settles the send; a hand-off or a restart says itself and the send still waits; a status with no turn and nothing
 * waiting is said as that. -> { text, cls, sent: the send still to show } */
export function sentState(st = {}, sent = null, now = Date.now()) {
  const own = { text: chatState(st, now), cls: chatStateClass(st) };
  if (st.busy) return { ...own, sent: null };
  if (!sent || st.handing_off || (st.rolling === 'settings' && !st.since)) return { ...own, sent };
  return st.queued ? { text: 'sent / waiting for the controller to start', cls: 'small chat-live', sent } : { text: 'sent / no turn is running', cls: 'mute small', sent };
}
export function liveTick() { livePaint(); setTimeout(liveTick, 1000); }

// ---- readable-text S2: the prose renderer's acts, for the text of every page (prose.mjs). They live here, not in a module of their own:
// server.mjs serves pages/ by a list, and server.mjs is lane wo-routes' to edit. A path opens its file in Code at its line, or its doc; a GRD
// its run; a chip of another project switches to it first. Each open is a new history entry, so Back returns.
const projTo = (c, p) => { if (p && c.S.project !== p) { c.S.project = p; c.openStream(); } };
const lineOf = d => Number(String(d.line ?? '').split('-')[0]) || null;
const proseActs = {
  'open-doc': (b, c) => { const d = b.dataset, S = c.S; projTo(c, d.project); S.tab = 'docs'; S.sub = null; S.doc = d.doc; S.docLine = lineOf(d); S.docScroll = !!S.docLine; S.docFind = null; history.pushState(null, '', c.tabUrl()); c.render(); },
  'open-file': (b, c) => { const d = b.dataset, S = c.S; projTo(c, d.project); S.tab = 'code'; S.sub = null; S.codeFile = d.file; history.pushState(null, '', c.tabUrl()); c.render(); c.openSrc(d.file, lineOf(d)); },
  'open-alarm': (b, c) => c.feedGo(b.dataset.project, b.dataset.run),   // the run's document opens on Summary, where its alarm cards are
  'copy-path': (b, c) => { navigator.clipboard?.writeText(b.dataset.copy).then(() => { b.textContent = '✓'; setTimeout(() => { b.textContent = '⧉'; }, 1200); }, () => c.err('Copy failed: the browser refused the clipboard')); },
  'prose-more': (b, c) => { const t = b.previousElementSibling, open = !t.classList.contains('open'); t.classList.toggle('open', open); b.setAttribute('aria-expanded', String(open)); b.textContent = open ? 'less' : 'more';
    if (t.dataset.key) { if (open) c.S.proseOpen.add(t.dataset.key); else c.S.proseOpen.delete(t.dataset.key); } },
};
/** RM-30 S1: a long text is a 3-line preview + "more" on the phone; an opened one stays open over re-renders (index.html calls it after a paint) */
export function proseFit(c) { for (const t of document.querySelectorAll('.prose.pclamp')) if (c.S.proseOpen.has(t.dataset.key)) { t.classList.add('open'); const b = t.nextElementSibling; if (b) { b.textContent = 'less'; b.setAttribute('aria-expanded', 'true'); } } }
// project -> the renderer's keys { lanes, homes, repo } (GET /api/prose, once a session; null while asked): index.html hands them to every page as ctx.prose
const keys = new Map();
export function proseKeys(c) {
  const p = c.S.project;
  if (p && p !== 'all' && !keys.has(p)) { keys.set(p, null); c.get(`/api/prose?project=${encodeURIComponent(p)}`).then(k => keys.set(p, k), () => keys.delete(p)); }
  return Object.fromEntries([...keys].filter(([, k]) => k));
}
// project -> { paths, grd: Map(name -> undefined while asked, null for nothing, the hit) }: what this page asked the server this session
const asked = new Map();
/** the chips found [{ project, path } | { project, grd }] -> { project: { paths, grd } } to ask about: each name once a session (seen marks
 *  it asked); All projects is no project to ask in */
export function proseAsk(found, seen = asked) {
  const out = {};
  for (const x of found) {
    if (!x.project || x.project === 'all') continue;
    const k = x.path != null ? 'paths' : 'grd', v = x.path ?? x.grd, s = seen.get(x.project) ?? seen.set(x.project, { paths: new Map(), grd: new Map() }).get(x.project);
    if (s[k].has(v)) continue;
    s[k].set(v, undefined); ((out[x.project] ??= { paths: [], grd: [] })[k]).push(v);
  }
  return out;
}
// the chips of the page no key opened yet: a known answer swaps in the opener now; the rest are asked (one POST per project) and swapped after
const chipsOf = c => [...document.querySelectorAll('.ppath[data-path], .r-grd[data-grd]')].map(el => ({ el, project: el.dataset.project || c.S.project, ...(el.dataset.path != null ? { path: el.dataset.path } : { grd: el.dataset.grd }) }));
function proseSwap(c) {
  for (const x of chipsOf(c)) {
    const s = asked.get(x.project), hit = x.path != null ? s?.paths.get(x.path) : s?.grd.get(x.grd);
    if (!hit) continue;
    if (x.path == null) { x.el.outerHTML = c.sanitize(alarmOpen(x.grd, hit, x.project, x.el.textContent)); continue; }
    x.el.querySelector('code.pp')?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: c.sanitize(pathOpen(x.path + (x.el.dataset.line ? `:${x.el.dataset.line}` : ''), hit, x.project)) }).content);
    x.el.removeAttribute('data-path');
  }
}
export function proseLinks(c) {
  proseSwap(c);
  for (const [project, q] of Object.entries(proseAsk(chipsOf(c)))) for (let i = 0; i < Math.max(q.paths.length, q.grd.length); i += 200) {   // the route takes 200 a call
    c.post('/api/prose/resolve', { project, paths: q.paths.slice(i, i + 200), grd: q.grd.slice(i, i + 200) }).then(r => { const s = asked.get(project);
      for (const [k, m] of [['paths', r.paths], ['grd', r.grd]]) for (const [v, hit] of Object.entries(m || {})) s[k].set(v, hit ?? null);
      proseSwap(c); }, () => { /* unanswered: the chips stay copy chips this session */ });
  }
}
// ---- readable-text S8 (DEC-b-391): the Mail group's mails, asked for only when the group is turned on or a MAIL chip is followed - never
// with /api/inbox. The list is the one of its read (the group says when): a stream repaint does not refetch it, "Read again" does.
// limit: the route's default unless "older" doubles it (up to the route's max); the group shows "loading" from the tap on
async function mailLoad(c, { id = null, limit = null } = {}) {
  const p = c.S.project; inboxView.mail = { ...(inboxView.mail?.project === p ? inboxView.mail : {}), project: p, loading: true };
  try { const v = await c.get(`/api/mail?project=${encodeURIComponent(p)}${limit ? `&limit=${limit}` : ''}${id ? `&id=${encodeURIComponent(id)}` : ''}`);
    inboxView.mail = { project: p, mails: v.mails, n: v.n, limit: v.limit, max: v.max, at: new Date().toISOString() }; }
  catch (e) { inboxView.mail = null; c.err(`Mail failed: ${e.message}`); }   // the group offers its read again; the bar says why
}
const mailRead = (c, o) => { const done = mailLoad(c, o); c.render(); done.then(() => c.render()); };   // painted at once as loading, then with the mails
/** a MAIL chip (prose.mjs idChip): the Inbox, in the chip's project, with Mail on and that mail as the page's place - marked and scrolled to
 *  after the paint like a found question (lanes-acts.mjs placeEl: q-<id>); a new history entry, so Back returns. The go-to box (index.html
 *  gotoOpen) opens a typed MAIL through it too */
export async function mailGo(c, id, project) {
  projTo(c, project); inboxView.show.add('mail'); await mailLoad(c, { id });
  const S = c.S; S.tab = 'inbox'; S.sub = null; S.place = { tab: 'inbox', id }; S.placeGo = true; history.pushState(null, '', c.tabUrl()); c.render();
}
export const acts = {
  'inbox-show': (b, c) => { const s = inboxView.show, k = b.dataset.show; if (s.has(k)) { s.delete(k); c.render(); return; }
    s.add(k); if (k === 'mail') mailRead(c); else c.render(); },
  'inbox-mail-read': (b, c) => mailRead(c),
  'inbox-mail-more': (b, c) => { const v = inboxView.mail; mailRead(c, { limit: Math.min(v.max, v.limit * 2) }); },
  'open-mail': (b, c) => mailGo(c, b.dataset.mail, b.dataset.project),
  // the Inbox's Choose carries a choice only once a card is selected. I1 (PLAN 3.6): words in the question's box go with it exactly as he
  // typed them (no trim, no rewrite: the dashboard records them itself); an empty box = the card's own "(b) text"
  answer: (b, c) => { const d = b.dataset; if (!d.choice) return; const w = document.getElementById('ans-' + d.id)?.value ?? '', typed = !!w.trim(), text = typed ? w : d.text;
    send(b, c, { choice: d.choice, text }, { text, typed }); },
  'answer-from': (b, c) => send(b, c, { from: b.dataset.from }),
  // INBOX-REPLIES: a bare key picks; other words = a message in the Q's thread; a sent answer drops its draft
  'answer-text': (b, c) => { const text = document.getElementById('ans-' + b.dataset.id)?.value.trim(); if (text) send(b, c, { text }, { text, typed: true }); },
  // S14: a refused send's Retry: the same body again (its words leave the box again if they went back there)
  'answer-retry': (b, c) => { const x = out.get(b.dataset.id); if (x?.state === 'failed') go(c, b.dataset.id, x); },
  rule: (b, c) => send(b, c, { ruling: Number(b.dataset.ruling) }, { draft: false }),   // INBOX-REPLIES: one tap confirms the ruling the controller proposed
  // inbox-thread S7: "Got it" on a closed thread (the Inbox, Home) = the owner read its closing reply (his seen on it); a stale tap is a 409
  'got-it': (b, c) => send(b, c, { seen: Number(b.dataset.seen) }, { draft: false }),
  // perf-decay D2: the speed row's two acts (routes/speed.mjs); the button is disabled while its POST runs, a refusal says why on the page
  'speed-fix': (b, c) => { b.disabled = true; c.act(() => c.post('/api/speed/fix', { project: b.dataset.project })).finally(() => { b.disabled = false; }); },
  'speed-waive': (b, c) => { b.disabled = true; c.act(() => c.post('/api/speed/waive', { project: b.dataset.project, budget: b.dataset.budget })).finally(() => { b.disabled = false; }); },
  ...proseActs,
};
