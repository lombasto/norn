// The Inbox page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// A chip shows or hides its group (Questions, Cards, Resolved); the view stays in pages/inbox.mjs through stream repaints.
// inbox-live S1 (owner DIR-a-89: "i hit send, then nothing"): the buttons that answer a question (an option, Send, "already answered in",
// "Yes, rule it" - on the Inbox, the Controller's side column and the Tests page) show at once that the tap was taken: the pressed
// button reads "sending" and every answer button of that question is disabled until the repaint, typed words stand in the question's
// thread marked as being sent, a second tap or Enter in flight sends nothing. A refusal keeps the words and says why beside the control.
import { inboxView, sendingMsg, failNote } from './inbox.mjs';
import { replyParts, chatParts, chatState } from '../home.mjs';

// question id -> the send in flight { act, choice, text } / the last refused one { act, choice, msg }: kept here, so a stream repaint
// (it rebuilds #main) shows them again (index.html paintMain calls answerPaint)
const out = new Map(), fails = new Map();
const ANS = '[data-act="answer"],[data-act="answer-text"],[data-act="answer-from"],[data-act="rule"]';
const btns = id => [...document.querySelectorAll(ANS)].filter(b => b.dataset.id === id);
const pressed = (id, x) => btns(id).filter(b => b.dataset.act === x.act && (b.dataset.choice ?? '') === (x.choice ?? ''));
export function answerPaint() {
  for (const el of document.querySelectorAll('#main .qsending, #main .qfail')) el.remove();
  for (const b of document.querySelectorAll('#main [data-sending]')) { b.innerHTML = b.dataset.sending; delete b.dataset.sending; b.disabled = false; }
  for (const [id, x] of out) {
    for (const b of btns(id)) { b.dataset.sending = b.innerHTML; b.disabled = true; }   // its own markup, put back as it was
    for (const b of pressed(id, x)) b.textContent = 'sending ...';
    const card = x.text ? document.getElementById('q-' + id) : null; if (!card) continue;
    let ol = card.querySelector('.qthread');   // a question nobody wrote in yet has no thread: the mark opens one
    if (!ol) { ol = document.createElement('ol'); ol.className = 'qthread'; ol.id = 'qt-' + id; card.querySelector('.qmaybe, .qanswer')?.before(ol); }
    ol.insertAdjacentHTML('beforeend', sendingMsg(id, x.text));
  }
  for (const [id, x] of fails) pressed(id, x)[0]?.parentElement.insertAdjacentHTML('beforeend', failNote(x.msg, x.stale));
}
// one POST /api/answer; text = the typed words (the box keeps them until the server took them)
async function send(b, c, body, { text, draft = true } = {}) {
  const d = b.dataset, id = d.id, x = { act: d.act, choice: d.choice }; if (out.has(id)) return;
  out.set(id, { ...x, text }); fails.delete(id); answerPaint();
  try { await c.post('/api/answer', { project: d.project || c.S.project, id, ...body }); }
  catch (e) { out.delete(id); fails.set(id, { ...x, msg: e.message, stale: !!e.stale }); answerPaint(); c.err(e.message); return; }   // stale: home.mjs createPost
  // the owner may have typed on while the post was out: only the sent words leave the box
  const box = document.getElementById('ans-' + id), same = !text || !box || box.value.trim() === text;
  if (text && box && same) box.value = '';
  if (draft && same) c.draftDrop(null, '#ans-' + id);
  out.delete(id); c.err(''); await c.render(); answerPaint();   // the old page keeps its mark until the repaint; a failed refetch clears it here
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
export function liveTick() { livePaint(); setTimeout(liveTick, 1000); }
export const acts = {
  'inbox-show': (b, { render }) => { const s = inboxView.show, k = b.dataset.show; if (s.has(k)) s.delete(k); else s.add(k); render(); },
  answer: (b, c) => send(b, c, { choice: b.dataset.choice, text: b.dataset.text }),
  'answer-from': (b, c) => send(b, c, { from: b.dataset.from }),
  // INBOX-REPLIES: a bare key picks; other words = a message in the Q's thread; a sent answer drops its draft
  'answer-text': (b, c) => { const text = document.getElementById('ans-' + b.dataset.id)?.value.trim(); if (text) send(b, c, { text }, { text }); },
  rule: (b, c) => send(b, c, { ruling: Number(b.dataset.ruling) }, { draft: false }),   // INBOX-REPLIES: one tap confirms the ruling the controller proposed
};
