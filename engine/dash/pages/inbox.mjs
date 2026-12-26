// The owner's inbox (UI redesign 2026-11-20, owner: "an actual inbox from agents/controller to answer questions"): only what the owner
// must answer - the open questions agents and the controller ask (options, thread, answer box), a question closed with a reply he has
// not read yet (resolved, its thread, Got it: inbox-thread S7) and the owner cards that wait on a tap
// (a hold, a login, a hand-edited file, a drafted setup, an audit hunk, a curated file, a correction to enforce). Every text goes through
// the one prose renderer (prose.mjs). controller-window I1: the controller window's inbox panel (inboxPanel) draws them, its four views
// Needs you, Now, Orders, Resolved. X2e (DEC-a-903): the panel is their one place, the same on every page (no page of their own); the
// agents' mail is a kind on the Records page (X2d).
import { renderProse, pageProse } from '../prose.mjs';
import { esc, int, fmtMin, plural, chip, projTag, homeChip, pendingChips, fmtTime, minsSince, art } from '../cells.mjs';
import { holdRow, loginRow, editRow, setupRow, auditCard, enforceCard } from '../cards.mjs';
import { diffBlock } from '../diffview.mjs';
import { icon } from '../icons.mjs';
import { picStrip } from '../pics.mjs';   // pictures-view S2: the one picture strip - after the body (never in its clamp), in each message
import { replyLine, reloadBtn, retryBtn, nowRows, ruledRows, orderRows, sideBox, quotaBox, qOpts, answerBtn, recFrom } from '../home.mjs';   // inbox-live S2: the phase line of a reply on its way (who answers, what it does, the clock); S4: the reload that keeps the drafts

const CARD_TYPES = ['hold', 'login', 'handedit', 'setup', 'speed', 'context', 'audit', 'fixresult', 'enforce'];
// the dashboard's open speed breaches (routes/inbox.mjs speedRows): the worst in the title with the time it began, the rest folded; GET /api/speed has every budget.
// perf-decay D2: what is done about it - the speed-fix lane at work, or the two acts (queue one when a breach names a cause, waive the
// title's breach 7 days) and why no lane; the acts sit on their own wrapping line under the words, so a phone never scrolls sideways
// B3 (LOOK icon list): the folded rest of a card says its state by a chevron - right while shut, down while open
const otherSum = n => `<summary class="omore">${icon('right', 12)}${icon('down', 12)}the other ${int(n)}</summary>`;
const speedFixLine = i => (i.fix ? `speed-fix lane ${esc(i.fix.id)} is ${esc(i.fix.state)}: it works on ${esc(i.target)}`
  : i.can_fix ? `Cause: ${esc(i.cause)}. A fix lane would work on ${esc(i.target)}${i.last ? ` (its last lane ${esc(i.last.id)} ended ${esc(i.last.state)}, still over)` : ''}${i.refused ? `; the last queue was refused: ${esc(i.refused)}` : ''}`
    : `No fix lane: ${esc(i.why ?? '')}`);
// measured_at: a row of the daily bench, the time of that bench
const benchAt = (x, ctx) => (x.measured_at ? `, measured ${esc(fmtTime(x.measured_at, ctx.now))}` : '');
const speedRow = (i, ctx) => `<div class="item" id="inbox-speed">${chip('warn', 'speed')}<div style="flex:1;min-width:0"><b>${esc(i.title)}${benchAt(i, ctx) || ` since ${esc(fmtTime(i.since, ctx.now))}`}${esc(i.more)}</b><div class="small mute">${projTag(ctx, i.project)}${i.measured_at ? "the dashboard's daily bench on a large sample project; it clears when a later bench finds nothing over, at the latest 60 h after this one" : "the dashboard's own speed budgets (engine/dash/budgets.json); it clears after 24 h judged under budget"}${i.others?.length ? `<details>${otherSum(i.others.length)}${i.others.map(o => `<div class="mono">${esc(o.words)}${benchAt(o, ctx)}</div>`).join('')}</details>` : ''}</div>
  <div class="small">${speedFixLine(i)}</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">${i.can_fix ? `<button class="primary" data-act="speed-fix" data-project="${esc(i.project)}">Queue a fix lane</button>` : ''}<button data-act="speed-waive" data-project="${esc(i.project)}" data-budget="${esc(i.budget)}">Waive 7 days</button></div></div></div>`;
// context-breakdown S7: a project's Context flags (server.mjs contextRows): the worst in the title (a drop a run needed in red), the rest
// folded, a link to the tab; nothing to answer, it is not counted (inote: B3 CHOICE 7, inside the window it has no "waits for you" band)
const contextRow = (i, ctx) => `<div class="item inote" id="inbox-context-${esc(i.project)}">${chip(i.kind === 'dropped' ? 'bad' : 'warn', 'context')}<div style="flex:1;min-width:0"><b>${esc(i.title)}</b><div class="small mute">${projTag(ctx, i.project)}what its sessions load and never call (Context); nothing to answer · <button class="lnk" data-go="context">${icon('go', 14)}Open Context</button>${i.others?.length ? `<details>${otherSum(i.others.length)}${i.others.map(o => `<div>${esc(o)}</div>`).join('')}</details>` : ''}</div></div></div>`;

// RM-30 S1: the Inbox's text goes through the one prose renderer (prose.mjs) with its project's keys; readable-text S7: the page's keys
// (ctx.prose, GET /api/prose), as every page - /api/inbox carries none
const proseCx = (ctx, project, key) => ({ ...pageProse(ctx, project), ...(key ? { clamp: true, key } : {}) });
const line = (t, px) => renderProse(t ?? '', { ...px, inline: true });
// INBOX-REPLIES: a question's thread - the owner's messages, the controller's replies (each options revision shown), the ruling it
// proposed from the owner's words (one tap confirms it). (6b) where the options came from and whose recommendation it is.
// AS1 (RM-b-111): an open question with options and no recommend gets no star; the line says so, or gives the asker's why for none
const recNote = q => ((q.options || []).length < 2 || q.recommend ? '' : q.recommend_none ? ` · no recommendation: ${esc(q.recommend_none)}` : ' · no recommendation given');
const optsHead = (q, lead = plural((q.options || []).length, 'option')) => `<div class="small mute qsrc" id="qsrc-${esc(q.id)}">${lead}${q.origin ? ` · from <button class="lnk" data-ins="${esc(`path:${q.origin.file}`)}"${q.origin.line ? ` data-line="${esc(q.origin.line)}"` : ''} title="${esc(q.origin.file)}">${esc(`${String(q.origin.file).split(/[\\/]/).pop()}#${q.origin.section}`)}</button>` : ''}</div>`;
// inbox-thread S7: the reply that closed a held thread (q.closing) is marked, by its class and in words
const tmsg = (x, q, now, px) => {
  const shut = q.closing?.seq === x.seq, who = x.ev === 'reply' ? `${esc(x.who === 'checkin' ? 'controller (check-in)' : x.who)}${shut ? ' · closing reply' : ''}` : 'you';
  const body = x.ev === 'answer' ? `answered${x.choice ? ` <b>(${esc(x.choice)})</b>` : ''}${x.ruling ? ' - confirmed the ruling' : ''}: ${line(x.text, px)}` : x.ev === 'reopen' ? 'reopened' : renderProse(x.text, px);
  const rev = x.options ? `<div class="small qrev">revised the options: ${x.options.map(o => `<b>(${esc(o.key)})</b> ${line(o.text, px)}`).join(' · ')}</div>` : '';
  const prop = x.propose ? `<div class="small qprop">Rule: ${x.propose.key ? `<b>(${esc(x.propose.key)})</b> ` : ''}${line(x.propose.text, px)}?</div>` : '';
  return `<li class="qmsg ${x.ev === 'reply' ? 'ctl' : 'own'}${shut ? ' qclosing' : ''}" id="qm-${esc(q.id)}-${esc(x.seq)}"><span class="small mute">${who} · ${esc(fmtTime(x.ts, now))}</span><div>${body}</div>${picStrip(x.pics, q.project, { group: `q:${q.id}` })}${rev}${prop}</li>`;
};
// inbox-live S1: typed words stand in the thread from the tap on, marked, until the server's answer repaints it; a send the server
// refused (or that never got there) says why beside the control that sent it (pages/inbox-acts.mjs paints both); S4: a page too old for
// the running dashboard (stale: its token could not be renewed) offers a reload that keeps the words
// dash-speed S14: refused, the words stay in the thread marked failed, with the reason and a Retry (f: the page's outbox entry, home.mjs
// createOutbox); a refused tap with no words (a picked option's "already answered", a ruling, Got it) says why beside its button, with a Retry
const retry = r => (r ? ` ${retryBtn('answer-retry', { id: r.id, project: r.project })}` : '');
export const sendingMsg = (id, text, f = null) => (f ? `<li class="qmsg own qfailed" id="qsend-${esc(id)}" role="alert"><span class="small qfail">you · not sent: ${esc(f.msg)}</span><div>${esc(text)}</div><div class="small qretry">${retryBtn('answer-retry', { id, project: f.project })}${f.stale ? ` ${reloadBtn}` : ''}</div></li>`
  : `<li class="qmsg own qsending" id="qsend-${esc(id)}"><span class="small mute">you · sending ...</span><div>${esc(text)}</div></li>`);
export const failNote = (msg, stale, r = null) => `<span class="small qfail" role="alert">Not sent: ${esc(msg)}${stale ? ` ${reloadBtn}` : ''}${retry(r)}</span>`;
/** S14: a question's thread message the state stream brought (a records line: a reply or the owner's words from elsewhere), drawn as
 *  the page draws it (tmsg; lib/qthread.mjs threadOf maps the history the same way) - in the row at once, no refetch first. null: no message */
export function liveMsg(r, ctx = {}) {
  if (r?.kind !== 'question' || (r.ev !== 'reply' && r.ev !== 'say')) return null;
  const d = r.data ?? {}, x = r.ev === 'say' ? { seq: r.seq, ts: r.ts, who: 'owner', ev: 'say', text: d.text }
    : { seq: r.seq, ts: r.ts, who: r.by, run: r.run ?? null, ev: 'reply', text: d.text, ...(d.options ? { options: d.options } : {}), ...(d.propose ? { propose: d.propose } : {}) };
  return tmsg(x, { id: r.id }, ctx.now ?? Date.now(), proseCx(ctx, r.project ?? ctx.project));
}
function qThread(q, now, px, stale) {
  const t = q.thread || [], P = q.proposal;
  if (!t.length) return '';
  const wait = q.waiting ? replyLine(q.reply, now, stale) : '';
  const conf = P ? `<div class="card needs qconfirm" id="qconfirm-${esc(q.id)}"><span>Rule: ${P.key ? `<b>(${esc(P.key)})</b> ` : ''}${line(P.text, px)}?</span> <button class="primary" data-act="rule" data-project="${esc(q.project)}" data-id="${esc(q.id)}" data-ruling="${esc(P.seq)}">Yes, rule it</button></div>` : '';
  return `<ol class="qthread" id="qt-${esc(q.id)}">${t.map(x => tmsg(x, q, now, px)).join('')}${wait}</ol>${conf}`;
}
// one open question: its head, body, options, thread and the answer row; ask-options S2: a question with no options says so in their
// place (with its source), so "no choices were given" is not read as "the choices failed to load".
// B3 (LOOK F10: two Sends, a white box, a picking button off at 3.44:1): the answer row is the theme's field (the pencil inside) and ONE primary,
// "Answer" - it sends the picked card ("Answer (c)", pickPaint writes the key in) or the words in the field; off with neither, saying why
// cw-looks B5: the option rows and the Answer are home.mjs's (qOpts, answerBtn): the thread's question draws the same ones
const answerRow = q => `<div class="qanswer"><label class="qfield">${icon('pencil', 14)}<textarea id="ans-${esc(q.id)}" rows="1" placeholder="or answer in your words" title="Enter sends, Shift+Enter for a new line" aria-label="Answer ${esc(q.id)} in your words"></textarea></label>${answerBtn(q)}</div>`;
const sentLine = q => `<div class="small mute qpending">Answer sent: home ${esc(q.home)} applies it at its next sync.</div>`;
function question(q, d, ctx) {
  if (q.resolved) return closedQ(q, ctx);
  const { key: rk = null } = q.recommend ?? {}, opts = q.options || [], px = proseCx(ctx, q.project);
  const answered = (q.pending || []).some(e => e.ev === 'answer');   // RM-46 S3: answered here, its home relays it - no second answer (SPEC 3.8)
  return `<article class="q openq" id="q-${esc(q.id)}"><div class="qhead">${chip('open qopen', q.id + ' open')}${homeChip(q)}${pendingChips(q)}<b class="qtitle">${line(q.title, px)}</b><span class="spacer"></span><span class="small mute">${projTag(ctx, q.project)}${esc(q.lane ?? '-')} · ${fmtMin(minsSince(q.created, ctx.now))} ago${q.class ? ` · class ${esc(q.class)}` : ''}</span></div>
    ${q.body ? `<div class="qbody">${renderProse(q.body, proseCx(ctx, q.project, `${q.project}:${q.id}`))}</div>` : ''}${picStrip(q.pics, q.project, { group: `q:${q.id}` })}
    ${opts.length ? `${optsHead(q, plural(opts.length, 'option') + recNote(q))}${qOpts(q, px, !answered, `q:${q.id}`)}` : optsHead(q, `${q.unshaped ? `${esc(q.unshaped)}. ` : ''}No options were given: write your answer below.`)}
    ${rk && !opts.some(o => o.key === rk) ? `<div class="small owhy"><b>Recommendation (${esc(rk)}${recFrom(q.recommend) ? `, ${esc(recFrom(q.recommend))}` : ''}):</b> ${line(q.recommend.why, px)}</div>` : ''}
    ${qThread(q, ctx.now ?? Date.now(), px, d.stale_ms)}
    ${q.answered_by ? `<div class="card needs qmaybe"><span class="small">Possibly answered in <b class="mono">${esc(q.answered_by.id)}</b>${q.answered_by.words ? `: <q>${line(q.answered_by.words, px)}</q>` : ` (${line(q.answered_by.why, px)})`}</span>
      ${q.answered_by.words ? `<button class="primary" data-act="answer-from" data-project="${esc(q.project)}" data-id="${esc(q.id)}" data-from="${esc(q.answered_by.id)}">Yes - already answered in ${esc(q.answered_by.id)}</button>` : ''}</div>` : ''}
    ${answered ? sentLine(q) : answerRow(q)}</article>`;
}
// the answer that closed a question (its option, its words). B3 (LOOK F22): a picked card's words already start "(a) ", so the key
// is printed once, bold, in front of the rest
const ansLine = (r, px) => { if (!r.answer) return ''; const c = r.answer.choice, t = String(r.answer.text ?? ''), pre = c ? `(${c}) ` : null;
  return `<p class="small qans">${c ? `<b>(${esc(c)})</b> ` : ''}${line(pre && t.startsWith(pre) ? t.slice(pre.length) : t, px)}</p>`; };
// inbox-thread S7 (the kept closed thread): a question closed after the owner wrote in it, whose closing reply he has not seen, stays
// among the questions - resolved, its answer, its thread with that reply marked, and ONE act: "Got it" (his seen on the reply; then it
// goes to Resolved). No options to pick and no answer box: the question is closed.
function closedQ(q, ctx) {
  const px = proseCx(ctx, q.project);
  return `<article class="q openq qheld" id="q-${esc(q.id)}"><div class="qhead">${chip(q.state, `${q.id} resolved`)}${homeChip(q)}${pendingChips(q)}<b class="qtitle">${line(q.title, px)}</b><span class="spacer"></span><span class="small mute">${projTag(ctx, q.project)}${esc(q.lane ?? '-')} · ${fmtTime(q.updated, ctx.now)}</span></div>
    ${q.origin || q.options.length ? optsHead(q) : ''}${ansLine(q, px)}${qThread({ ...q, waiting: 0, proposal: null }, ctx.now ?? Date.now(), px)}
    <div class="qanswer"><span class="small mute">Closed with a reply to you.</span> <button class="primary" data-act="got-it" data-project="${esc(q.project)}" data-id="${esc(q.id)}" data-seen="${esc(q.closing.seq)}">${icon('tick')}Got it</button></div></article>`;
}
// a resolved (answered / applied) question, newest first, its thread kept; one answered here whose home has not written it yet says so
function resolved(r, ctx) {
  const px = proseCx(ctx, r.project);
  return `<article class="q" id="qr-${esc(r.id)}"><div class="qhead">${chip(r.state, `${r.id} ${r.state}`)}${homeChip(r)}${pendingChips(r)}<b class="qtitle">${line(r.title, px)}</b><span class="spacer"></span><span class="small mute">${projTag(ctx, r.project)}${esc(r.lane ?? '-')} · ${fmtTime(r.updated, ctx.now)}</span></div>
    ${r.origin || r.options.length ? optsHead(r) : ''}${ansLine(r, px)}${(r.thread || []).some(x => x.ev !== 'answer') ? qThread({ ...r, waiting: 0, proposal: null }, ctx.now, px) : ''}${r.pending ? sentLine(r) : ''}</article>`;
}
// the ONE result card of a curation run (Docs: "Curate this file"; lib/fixer.mjs fixCards): each file's whole change as ONE diff - its hunks that apply under one ---/+++ header (each
// patch's first two lines) -, a hunk that does not apply apart with its reason, Skip this file, then Apply all n or Discard = POST /api/fixresult (one decision, with Apply also one directive:
// the check-in applies the hunks). A run that drafted nothing and says why is declined (Close); one with nothing that applies is failed (Discard). The diffs are the
// shared component (diffview.mjs; RM-35), Open = the diff viewer
const wholeDiff = f => { const ok = f.hunks.filter(h => h.applies);
  return ok.length ? diffBlock({ patch: ok.map((h, i) => (i ? h.patch.split('\n').slice(2).join('\n') : h.patch)).join('') }, { title: f.file, sub: `the whole change: ${plural(ok.length, 'hunk')}`, cls: 'fxdiff' }) : ''; };
export function curationCard(c, project, px = { project }) {
  const at = ` data-project="${esc(project)}" data-run="${esc(c.run)}"`, declined = c.state === 'declined', failed = c.state === 'failed';
  const misfit = (f, h) => `<p class="small fxmisfit">${chip('bad', 'does not apply')} ${line(h.why, px)} · not in Apply all</p>${diffBlock({ patch: h.patch }, { title: f.file + (h.line ? ':' + h.line : ''), sub: 'a drafted hunk', cls: 'fxdiff' })}`;
  const files = c.files.map(f => `<div class="fxfile" data-file="${esc(f.file)}" data-n="${int(f.n)}"><div class="fxfilehead"><span class="mono">${esc(f.file)}</span> <span class="small mute">${plural(f.hunks.length, 'hunk')}</span><span class="spacer"></span>${f.n ? `<button class="ghost" data-act="fx-skip" data-file="${esc(f.file)}"${at} aria-pressed="false">Skip this file</button>` : ''}</div>
    ${f.hunks.filter(h => !h.applies).map(h => misfit(f, h)).join('')}${wholeDiff(f)}</div>`).join('');
  const say = declined ? `The run changed nothing and says why: ${line(c.why, px)}` : c.bad && !failed ? `${plural(c.bad, 'hunk')} ${c.bad === 1 ? 'does' : 'do'} not apply` : !failed ? ''
    : `${c.bad ? 'No hunk applies to the files as they are' : 'The run ended without one hunk in the format of its brief'}: nothing to apply. Discard it; Curate this file (Docs) starts a new run.`;
  return `<li class="fxcard" id="fxcard-${esc(c.run)}"><div class="fxtop">${failed ? chip('bad', `failed: ${c.why}`) : declined ? chip('idle', 'declined') : chip('needs', 'to apply')} <b>Curation of ${esc(c.curate)}</b> <span class="small mute">${esc(c.run)} · ${esc(c.directive)} · ${esc(c.dec)} · ${plural(c.n, 'hunk')} in ${plural(c.files.length, 'file')}</span></div>
    ${say ? `<p class="small">${say}</p>` : ''}${files}
    <div class="fxbtns">${c.state === 'ready' ? `<button class="primary" data-act="fixresult" data-choice="apply"${at}>Apply all <span class="fx-kept">${int(c.n)}</span></button> ` : ''}<button data-act="fixresult" data-choice="discard"${at}${declined ? ' data-declined="1"' : ''}>${declined ? 'Close' : 'Discard'}</button></div></li>`;
}
// the owner cards: the machine rows (hold, login, hand edit, setup) in one card, then the audit hunks, curated files and enforce cards
function cards(items, ctx) {
  const of = t => items.filter(i => i.type === t), px = i => proseCx(ctx, i.project);
  const rows = [...of('hold').map(i => holdRow(i, ctx)), ...of('login').map(i => loginRow(i, ctx)), ...of('handedit').map(i => editRow(i, ctx, px(i))), ...of('setup').map(i => setupRow(i, ctx)), ...of('speed').map(i => speedRow(i, ctx)), ...of('context').map(i => contextRow(i, ctx))].join('');
  const aud = of('audit'), cur = of('fixresult'), enf = of('enforce');
  return (rows ? `<section class="card needs" id="inbox-machine">${rows}</section>` : '')
    + (aud.length ? `<section class="tablecard" id="inbox-audit"><h3>Audit hunks <b>${int(aud.length)}</b></h3><ul>${aud.map(i => auditCard(i.card, i.project)).join('')}</ul></section>` : '')
    + (cur.length ? `<section class="tablecard" id="inbox-fixer"><h3>Curated files <b>${int(cur.length)}</b> <span class="mute small">Apply = the check-in applies the hunks; Norn edits nothing</span></h3><ul class="fxres">${cur.map(i => curationCard(i.card, i.project, px(i))).join('')}</ul></section>` : '')
    + (enf.length ? `<section class="tablecard" id="inbox-enforce"><h3>Make it enforced? <b>${int(enf.length)}</b></h3><ul>${enf.map(i => enforceCard({ ...i.card, approve: i.approve, asked: i.asked }, i.project, px(i))).join('')}</ul></section>` : '');
}

// controller-window I1 (PLAN 3.6): the inbox panel of the controller window (cwindow.mjs), one view at a time: Needs you (the open
// questions and the cards that wait on a tap, d: GET /api/inbox), Now (what runs, is queued or is on its way to main) and Orders (today's rulings, the standing
// orders; X2c: under Now the executors out of quota), drawn by home.mjs's rows (d: GET /api/home side), Resolved (d: GET /api/inbox). The cards
// are this page's own (question, cards, resolved), so an answer in the panel is the same act with the same marks as on the page
// B3 (LOOK F23): a standing order the controller wrote down verbatim starts "Owner 12-02 ~7:35 PM CST, Norn chat, verbatim: '...'", and the
// row is one cut line - so the order's own words go first and that preamble (its quotes dropped) last
const PREAMBLE = /^(Owner\b.{0,80}?\bverbatim):\s*/;
const orderWords = t => { const m = PREAMBLE.exec(t ?? ''); if (!m) return t;
  const w = t.slice(m[0].length), q = /^(['"‘“])([\s\S]*?)(['"’”])\s*$/.exec(w); return `${q ? q[2] : w} - ${m[1]}`; };
// X2f: the all-clear draws its picture, as the all-clear card of the page this panel replaced did (Norn look only: art() is '' in any other)
export function inboxPanel(view, d, ctx) {
  const items = d.items || [];
  if (view === 'needs') { const qs = items.filter(i => i.type === 'question'), cs = items.filter(i => CARD_TYPES.includes(i.type));
    return qs.length || cs.length ? qs.map(q => question(q, d, ctx)).join('') + cards(cs, ctx) : `<p class="cw-none">${art(ctx, 'empty-no-questions', 'empty')}${chip('ok', 'all clear')} Nothing needs you.</p>`; }
  if (view === 'resolved') { const rs = items.filter(i => i.type === 'resolved'); return rs.length ? rs.map(r => resolved(r, ctx)).join('') : '<p class="cw-none small mute">Nothing resolved yet.</p>'; }
  // X2d: under all projects the panel lists every project's questions; Now and Orders are one project's (GET /api/home)
  if ((view === 'now' || view === 'orders') && ctx.project === 'all') return '<p class="cw-none small mute">Now and Orders are one project\'s: choose a project in the header.</p>';
  if (view === 'now') return sideBox('Now', nowRows(d, ctx)) + quotaBox(d);
  if (view === 'orders') return sideBox('Ruled for you today', ruledRows(d)) + sideBox('Your newest orders that nobody closed', orderRows({ ...d, orders: (d.orders || []).map(o => ({ ...o, text: orderWords(o.text) })) }));
  throw new Error(`no panel view ${view}`);
}
