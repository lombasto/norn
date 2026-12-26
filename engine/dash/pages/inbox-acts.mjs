// The inbox's handlers (the cards of pages/inbox.mjs, drawn in the controller window's inbox panel): data-act -> fn(el, c), dispatched by
// index.html's one registry (see pages/lanes-acts.mjs for c). X2d: the agents' mail is a kind on the Records page (pages/ledger-acts.mjs
// open-mail); X2e: the panel is the cards' one place, on every page.
// inbox-live S1 (owner DIR-a-89: "i hit send, then nothing"): the buttons that answer a question (Answer, "already answered in",
// "Yes, rule it", "Got it" - in the controller window's inbox panel and on the Tests page) show at once that the tap was taken: the pressed
// button reads "sending" and every answer button of that question is disabled until the repaint, typed words stand in the question's
// thread marked as being sent, a second tap or Enter in flight sends nothing. A refusal keeps the words and says why beside the control.
// dash-speed S14: the typed words leave the box for the thread at once (pending); refused, that row stays marked failed with the reason
// and a Retry, and the words go back to the box. A reply the state stream brings lands in its question's thread at once (recLand).
// readable-text S2: also the prose renderer's acts for every page's text (open a file, a doc, an alarm's run; copy a path; more / less).
import { confirmAct } from '../confirm.mjs';
import { sendingMsg, failNote, liveMsg } from './inbox.mjs';
// inbox-live S3 (owner: "it should just be click to select the card itself (highlighting the card) and then the choose button is for
// choosing your selected card"): an option card is a radio of its question's group. A click, Space or an arrow key selects it. The
// selection is kept here, so a repaint keeps it. B3 (LOOK F10): the question's ONE button is Answer - the selected card, else the words
// in its field; off (with why in its title) while it has neither.
import { replyParts, chatParts, createOutbox } from '../home.mjs';
import { play } from '../norn/motion.mjs';
import { pathOpen, alarmOpen } from '../prose.mjs';
import { icon } from '../icons.mjs';

// question id -> the send in flight or the last refused one { act, choice, project, body, text, typed, draft, state, msg } (home.mjs
// createOutbox): kept here, so a stream repaint (it rebuilds #main) shows them again (index.html paintMain calls answerPaint)
const out = createOutbox();
// X2e: a question card lives in the controller window's inbox panel (#cwin, cwindow.mjs); an answer button also on a page (#main: the
// Tests page's alerts), so both are searched. Each card is drawn once, so a question's ids stay one per document
const inHomes = sel => ['#main', '#cwin'].flatMap(h => sel.split(',').map(x => `${h} ${x.trim()}`)).join(', ');
const ANS = '[data-act="answer"],[data-act="answer-from"],[data-act="rule"],[data-act="got-it"]';
const btns = id => [...document.querySelectorAll(ANS)].filter(b => b.dataset.id === id);
const pressed = (id, x) => btns(id).filter(b => b.dataset.act === x.act && (b.dataset.choice ?? '') === (x.choice ?? ''));
// question id -> the key of its selected option card (S3). The page is drawn with nothing selected; pickPaint marks the selected card
// (aria-checked, the group's one Tab stop) and writes its key and answer text into the question's Answer button, which is on once
// a card is selected or its field holds words. A key the options no longer have (the controller revised them) is no selection.
const picked = new Map();
const RADIO = '.opt[role="radio"]', ANSWER = '.qanswer [data-act="answer"]', ANS_OFF = 'Pick an option or write your answer';
function pickPaint() {
  for (const g of document.querySelectorAll(inHomes('.opts[role="radiogroup"]'))) {
    const id = g.dataset.id, cards = [...g.querySelectorAll(RADIO)], on = cards.find(c => c.dataset.key === picked.get(id));
    if (!on) picked.delete(id);
    cards.forEach((c, i) => { c.setAttribute('aria-checked', String(c === on)); c.tabIndex = (on ? c === on : !i) ? 0 : -1; });
  }
  for (const b of document.querySelectorAll(inHomes(ANSWER))) {
    if (b.dataset.sending !== undefined) continue;   // an answer on its way: "sending ..." and off until answerPaint puts it back
    const id = b.dataset.id, on = [...(b.closest('.q')?.querySelectorAll(RADIO) ?? [])].find(c => c.dataset.key === picked.get(id)), words = !!document.getElementById('ans-' + id)?.value.trim();
    const html = icon('tick') + (on ? `Answer (${on.dataset.key})` : 'Answer');
    if (b.innerHTML !== html) b.innerHTML = html;   // a keystroke repaints: an unchanged button keeps its nodes
    b.disabled = !on && !words; if (b.disabled) b.setAttribute('title', ANS_OFF); else b.removeAttribute('title');
    if (on) { b.dataset.choice = on.dataset.key; b.dataset.text = on.dataset.text; } else { delete b.dataset.choice; delete b.dataset.text; }
  }
}
// index.html wires it: words typed into (or cleared from) a question's field turn its Answer on or off
export function pickInput(e) { if (e.target?.id?.startsWith('ans-')) pickPaint(); }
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
  pickPaint();   // before the sends: the Answer button of an answer on its way has its key again, then reads "sending"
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
  if (x.typed) { const box = document.getElementById('ans-' + id); if (box && box.value.trim() === x.text.trim()) box.value = ''; c.cwDrop('ans-' + id); }   // the words move from the box to the thread (and out of the window's kept words)
  answerPaint(); c.step('pending:answer');
  try { await c.post('/api/answer', { project: x.project, id, ...x.body }); }
  catch (e) { out.fail(id, e.message, { stale: e.stale }); answerPaint(); c.err(e.message); return; }   // stale: home.mjs createPost
  if (x.draft && !x.typed) c.cwDrop('ans-' + id);   // a picked answer closes the question: its box's draft goes too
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
// controller thread's live row) from the data the last paint left on them, and calls `also` (index.html: the status strip) - it reads nothing from the server; the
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
  }
}
export function liveTick(also) { setTimeout(liveTick, 1000, also); livePaint(); also(); }

// ---- readable-text S2: the prose renderer's acts, for the text of every page (prose.mjs). They live here, not in a module of their own:
// server.mjs serves pages/ by a list, and server.mjs is lane wo-routes' to edit. A path opens its file in Code at its line, or its doc; a GRD
// its run; a chip of another project switches to it first. Each open is a new history entry, so Back returns.
const projTo = (c, p) => { if (p && c.S.project !== p) { c.S.project = p; c.openStream(); } };
const lineOf = d => Number(String(d.line ?? '').split('-')[0]) || null;
// cw-scroll B14: in the phone sheet a copy control's box is 44 px around an icon on a 21 px line (cwindow.css, B13), so two paths that end at
// the same place on adjacent lines have overlapping boxes, and the later one paints over the earlier one's middle and is the one the browser
// names (B13's open case: CSS cannot order them per control). The click's point decides: of the copy boxes ([x, { left, top, width, height }])
// that hold it, the one whose middle is nearest. No point (Enter or Space) or none holding it: the control the click named
export const copyPick = (named, boxes, pt) => { const d = ([, r]) => (r.left + r.width / 2 - pt.x) ** 2 + (r.top + r.height / 2 - pt.y) ** 2;
  const on = pt ? boxes.filter(([, r]) => pt.x >= r.left && pt.x <= r.left + r.width && pt.y >= r.top && pt.y <= r.top + r.height) : [];
  return on.length ? on.reduce((a, b) => (d(b) < d(a) ? b : a))[0] : named; };
// a copied control -> { html: its markup before the tap, timer }: the tick stands 1.2 s, then that markup again (a path's copy icon, the Slop
// page's "⧉"); a second tap inside the 1.2 s keeps the first markup, never the tick
const copied = new WeakMap();
const COPY_FAIL = 'Copy failed: the browser has no clipboard here or refused it';
const proseActs = {
  'open-doc': (b, c) => { const d = b.dataset, S = c.S; projTo(c, d.project); S.tab = 'docs'; S.sub = null; S.doc = d.doc; S.docLine = lineOf(d); S.docScroll = !!S.docLine; S.docFind = null; history.pushState(null, '', c.tabUrl()); c.render(); },
  'open-file': (b, c) => { const d = b.dataset, S = c.S; projTo(c, d.project); S.tab = 'code'; S.sub = null; S.codeFile = d.file; history.pushState(null, '', c.tabUrl()); c.render(); c.openSrc(d.file, lineOf(d)); },
  'open-alarm': (b, c) => c.feedGo(b.dataset.project, b.dataset.run),   // the run's document opens on Summary, where its alarm cards are
  // the click (index.html hands it on): its point picks among the copy controls under it, elementsFromPoint gives only those that take a tap
  'copy-path': (b, c, e) => { const t = e?.detail ? copyPick(b, [...new Set([b, ...document.elementsFromPoint(e.clientX, e.clientY).map(x => x.closest?.('[data-act="copy-path"]')).filter(Boolean)])].map(x => [x, x.getBoundingClientRect()]), { x: e.clientX, y: e.clientY }) : b;
    const cb = navigator.clipboard; if (!cb?.writeText) { c.err(COPY_FAIL); return; }
    cb.writeText(t.dataset.copy).then(() => { const w = copied.get(t) ?? { html: t.innerHTML }; clearTimeout(w.timer); t.innerHTML = icon('tick');
      w.timer = setTimeout(() => { t.innerHTML = w.html; copied.delete(t); }, 1200); copied.set(t, w); }, () => c.err(COPY_FAIL)); },
  'prose-more': (b, c) => { const t = b.previousElementSibling, open = !t.classList.contains('open'); t.classList.toggle('open', open); b.setAttribute('aria-expanded', String(open)); b.textContent = open ? 'less' : 'more';
    if (t.dataset.key) { if (open) c.S.proseOpen.add(t.dataset.key); else c.S.proseOpen.delete(t.dataset.key); } },
};
/** RM-30 S1: a long text is a 3-line preview + "more" on the phone; an opened one stays open over re-renders (index.html calls it after a paint) */
export function proseFit(c) { for (const t of document.querySelectorAll('.prose.pclamp')) if (c.S.proseOpen.has(t.dataset.key)) { t.classList.add('open'); const b = t.nextElementSibling; if (b) { b.textContent = 'less'; b.setAttribute('aria-expanded', 'true'); } } }
// project -> the renderer's keys { lanes, homes, repo } (GET /api/prose, once a session; null while asked): index.html hands them to every page as ctx.prose
const keys = new Map();
let repaint = false;   // S7b: the keys come after the first paint, so they repaint it - once for all the answers that land together
export function proseKeys(c) {
  const S = c.S, want = S.project === 'all' ? (S.projects ?? []).map(x => x.name) : S.project ? [S.project] : [];   // All: its texts are every project's
  for (const p of want) if (!keys.has(p)) { keys.set(p, null); c.get(`/api/prose?project=${encodeURIComponent(p)}`).then(k => { keys.set(p, k); if (!repaint) { repaint = true; queueMicrotask(() => { repaint = false; c.render(); }); } }, () => keys.delete(p)); }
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
export const acts = {
  'cw-panel': (b, { cwin }) => cwin.question(b.dataset.id),
  'slash': ({ dataset: d }, { chatBox, draftNote }) => { const t = chatBox(); t.value = d.slash + ' '; draftNote(t); t.focus(); for (const m of document.querySelectorAll('.slashmenu')) m.hidden = true; },
  'chat-pick': (b, { act, pickNow, cwin }) => act(async () => { await pickNow(); cwin.feedPoke(); }),
  'chat-default': (b, { act, pickNow, post, cwin }) => act(async () => { await pickNow(); await post('/api/chat/default', { project: cwin.shows }); cwin.feedPoke(); }),
  'chat-send': (b, { chatSend }) => chatSend(),
  'chat-retry': (b, { chatOut, chatSend }) => { const x = chatOut.get('chat'); if (x?.state === 'failed') chatSend(x.text); },
  'approve': ({ dataset: d }, { act, post }) => act(() => post('/api/chat/approve', { project: d.project, id: d.id, verdict: d.verdict })),
  'undo': ({ dataset: d }, { act, post }) => { if (confirmAct({ does: 'Undo this: Norn takes back what this card did.' })) return act(() => post('/api/chat/undo', { project: d.project, line: Number(d.line) })); },
  'handedit': ({ dataset: d }, { act, post }) => act(() => post('/api/handedit', { project: d.project, file: d.file, choice: d.choice })),
  'hold-resume': ({ dataset: d }, { act, post }) => act(() => post('/api/pause', { project: d.project, resume: 'all' })),
  'audit-accept': ({ dataset: d }, { act, post }) => { if (confirmAct({ does: 'Accept this change: Norn records a decision and a directive that ask the next check-in to make it. Norn edits no file itself.', undo: 'Revoke the directive on the Records page' })) return act(() => post('/api/audit', { project: d.project, id: d.id, verdict: 'accept' })); },
  'audit-decline': ({ dataset: d }, { act, post }) => act(() => post('/api/audit', { project: d.project, id: d.id, verdict: 'decline' })),
  // a curated file's card (inbox.mjs curationCard): the files left out live in S.fxSkip (index.html fxPaint draws them), Apply all n counts the rest
  'fx-skip': ({ dataset: d }, { S, fxPaint }) => { const k = (S.fxSkip ??= {})[d.run] ??= new Set(); if (k.has(d.file)) k.delete(d.file); else k.add(d.file); fxPaint(); },
  'fixresult': ({ dataset: d }, { S, act, post }) => { if (d.declined === '1' || confirmAct({ does: d.choice === 'discard' ? `Discard the draft of ${d.run}: its changes are thrown away and nothing is applied.` : 'Apply these changes: Norn records a decision and a directive that ask the next check-in to make them. Norn edits no file itself.', undo: d.choice === 'discard' ? null : 'Revoke the directive on the Records page' })) return act(() => post('/api/fixresult', { project: d.project, run: d.run, choice: d.choice, skip: [...(S.fxSkip?.[d.run] || [])] })); },
  'adv-approve': ({ dataset: d }, { dirSend }) => { dirSend({ project: d.project, text: d.text, card: d.id }); },
  // a question's one Answer (B3; the thread's question draws the same card and Answer since cw-looks B5, home.mjs qOpts / answerBtn; the Tests page's buttons carry their choice). With a
  // card selected it answers with it - I1 (PLAN 3.6): words in the question's box go with it exactly as he typed them (no trim, no
  // rewrite: the dashboard records them itself); an empty box = the card's own "(b) text". With none, INBOX-REPLIES: the words are a
  // message in the question's thread (a bare key picks); with neither it sends nothing
  answer: (b, c) => { const d = b.dataset, w = document.getElementById('ans-' + d.id)?.value ?? '', typed = !!w.trim();
    if (d.choice) { const text = typed ? w : d.text; send(b, c, { choice: d.choice, text }, { text, typed }); }
    else if (typed) send(b, c, { text: w.trim() }, { text: w.trim(), typed: true }); },
  'answer-from': (b, c) => send(b, c, { from: b.dataset.from }),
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
