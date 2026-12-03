// INBOX-REPLIES: the thread on an owner question, read from its history (records.mjs say / reply / answer events). The owner's typed
// words are a message to the controller (say), not a ruling: the Q stays open until the owner picks an option or confirms a ruling the
// controller proposed from their words. Pure; the dashboard, the views, STATUS and the CLI share it. Node built-ins only.

// an act of the owner's own: by a role that acts for him (records.mjs OWNER: the dashboard's buttons act for him; kept here, as this
// module imports nothing), and not relayed - a decision's answer from his words is stamped owner with relayed_by (records.mjs answerFrom)
// though the controller wrote it, in the same act as its closing reply
const byOwner = h => (h.by === 'owner' || h.by === 'dashboard') && !h.data?.relayed_by;
/** the thread: the owner's messages, the controller's replies (with each options revision and proposed ruling), the closing answer
 * and - inbox-thread S3 - each seen mark ({ ev: 'seen', who, run, of: the message's seq, until: the end of its lease }); S7: the
 * owner's own mark (who 'owner', of: the closing reply he read, no until) */
export function threadOf(q) {
  const out = [];
  for (const h of q?.history || []) {
    if (h.ev === 'say') out.push({ seq: h.seq, ts: h.ts, who: 'owner', ev: 'say', text: h.data.text, via: h.data.via ?? null });
    else if (h.ev === 'reply') out.push({ seq: h.seq, ts: h.ts, who: h.by, run: h.run ?? null, ev: 'reply', text: h.data.text,
      ...(h.data.options ? { options: h.data.options } : {}), ...(h.data.recommend ? { recommend: h.data.recommend } : {}), ...(h.data.propose ? { propose: h.data.propose } : {}) });
    else if (h.ev === 'answer') out.push({ seq: h.seq, ts: h.ts, who: 'owner', ev: 'answer', text: h.data.text, choice: h.data.choice ?? null, ruling: h.data.ruling ?? null });
    else if (h.ev === 'reopen') out.push({ seq: h.seq, ts: h.ts, who: 'owner', ev: 'reopen', text: 'reopened' });
    else if (h.ev === 'seen') out.push({ seq: h.seq, ts: h.ts, who: byOwner(h) ? 'owner' : h.by, run: h.run ?? null, ev: 'seen', of: h.data.seq, until: h.data.until });
  }
  return out;
}
/** the thread's messages: every entry but the seen marks (a mark is no message - the Inbox draws it in the line under the thread) */
export const messagesOf = q => threadOf(q).filter(x => x.ev !== 'seen');
/** the owner's messages the controller has not replied to yet (newest last); empty = nothing waits on the controller */
export function unanswered(q) {
  const t = messagesOf(q), i = t.findLastIndex(x => x.ev !== 'say');
  return q?.state === 'open' ? t.slice(i + 1) : [];
}
/** inbox-thread S3 (one answerer): the seen mark that stands on the messages waiting for a reply - the newest mark naming one of them,
 * { who, run, ts, of, until } - or null. A reply ends it (its message is no longer waiting); the clock ends it at `until`, which the
 * caller compares (fresh = until > now: records.mjs refuses another writer's reply, gate.mjs skips the wake, the Inbox line says it). */
export function seenOf(q) {
  const w = new Set(unanswered(q).map(x => x.seq));
  const m = w.size ? threadOf(q).findLast(x => x.ev === 'seen' && w.has(x.of)) : null;
  return m ? { who: m.who, run: m.run, ts: m.ts, of: m.of, until: m.until } : null;
}
/** inbox-thread S7 (the kept closed thread): the reply that closed the owner's thread and that he has not seen yet, on an answered /
 * applied Q - the newest reply after his last message (a decision's --reply, written in its batch before the answer, or a later rec
 * reply on the closed Q), when no act of his own follows it (byOwner: a message, an answer, a reopen, his seen mark; an answer tapped on the reply
 * answers on it, so he read it) -> { seq, ts, who, run, text } | null. The Inbox keeps such a Q as a resolved question until his "Got
 * it" (records.mjs: his seen names this seq); a Q he never wrote in, or closed with no reply after his last message, is Resolved at once. */
export function closingOf(q) {
  if (!['answered', 'applied'].includes(q?.state)) return null;
  const h = q.history || [], said = h.findLast(x => x.ev === 'say'), r = said ? h.findLast(x => x.ev === 'reply' && x.seq > said.seq) : null;
  return r && !h.some(x => x.seq > r.seq && byOwner(x)) ? { seq: r.seq, ts: r.ts, who: r.by, run: r.run ?? null, text: r.data.text } : null;
}
/** the standing seen mark at `now` (ms) when it is still fresh, else null */
export const seenFresh = (q, now) => { const s = seenOf(q); return s && Date.parse(s.until) > now ? s : null; };
/** the ruling the controller proposed and the owner may confirm with one tap: the latest reply's propose, unless the owner wrote since */
export function rulingOf(q) {
  if (q?.state !== 'open') return null;
  const t = messagesOf(q), last = t.at(-1);
  return last?.ev === 'reply' && last.propose ? { seq: last.seq, key: last.propose.key ?? null, text: last.propose.text } : null;
}
/** a typed reply that clearly picks an option: the bare key ("b", "(b)", "option b", "b."); anything else is a message */
export function pickOf(text, options = []) {
  const m = /^\s*(?:option\s+)?\(?([A-Za-z0-9_-]+)\)?\s*[.!]?\s*$/i.exec(String(text ?? ''));
  if (!m) return null;
  const o = options.find(x => x.key.toLowerCase() === m[1].toLowerCase());
  return o ? o.key : null;
}
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
/** STATUS.md lines under an open Q: the owner's words still waiting on the controller (the check-in replies in the thread), or the
 * ruling the controller proposed that waits on the owner's tap. Empty when the thread waits on nobody. */
export function threadStatus(q) {
  const w = unanswered(q), p = rulingOf(q);
  if (w.length) return [`  - owner wrote (${w.length}, ${w.at(-1).via ?? 'dashboard'}): "${clip(w.map(x => x.text).join(' / '), 300)}" -> reply in the thread: META rec reply ${q.id} --text T (not a ruling: the Q stays open)`];
  if (p) return [`  - proposed ruling waits on the owner's tap: ${p.key ? `(${p.key}) ` : ''}${clip(p.text, 160)}`];
  return [];
}
/** markdown lines of the thread (QUESTIONS.md, the Resolved view's text): one line per message, revision and proposal */
export function threadLines(q) {
  return threadOf(q).map(x => x.ev === 'say' ? `- owner (${x.ts}): "${x.text}"`
    : x.ev === 'reply' ? `- ${x.who} (${x.ts}): ${x.text}${x.options ? ` [options revised: ${x.options.map(o => `${o.key}) ${o.text}`).join('; ')}]` : ''}${x.propose ? ` [Rule: ${x.propose.key ? `(${x.propose.key}) ` : ''}${x.propose.text}?]` : ''}`
    : x.ev === 'seen' ? (x.who === 'owner' ? `- owner (${x.ts}) saw the reply #${x.of}` : `- ${x.who} (${x.ts}) saw the owner's message #${x.of}`)
    : x.ev === 'answer' ? `- owner (${x.ts}) answered${x.choice ? ` **${x.choice}**` : ''}${x.ruling ? ' (confirmed the proposed ruling)' : ''}: "${x.text}"`
    : `- owner (${x.ts}) reopened`);
}
