// The Records and Ledger pages (UI redesign 2026-11-20). Records: the directives and decisions in one table each, toggled by the
// filter-chip row (Directives / Decisions) and filtered by state, age and lane; each row (GET /api/records: one page of the view, the
// newest or most cited first, and every count the page shows; the title, the weight's counts) shows how much the record matters now (lib/recordweight.mjs: cited where, edits, conflicts, how long it stood, recorded
// violations) and opens its drawer (GET /api/record: the record whole, the runs, lanes and records that cite it, its history,
// Revoke / Overrule). X2d: a third kind chip, Mail (off by default) - the agents' mail, read-only, newest first (GET /api/mail, readable-text S8). Ledger: the project's ledger lines, newest first, a chip per kind, with the Homes / Claims blocks of a synced project. Every text goes through the one prose renderer (prose.mjs).
import { renderProse, idChip, proseLine, pageProse } from '../prose.mjs';
import { parseLedger, recordMarkdown, LEDGER_KINDS } from '../ledger.mjs';
import { esc, int, plural, chip, homeChip, pendingChips, fmtTime, filterChips } from '../cells.mjs';
import { SUB_CAP } from '../subviews.mjs';

// RM-26: the mark "below floor" - a decision a check-in recorded while its run's model / effort was below the check-in floor
// (records.mjs made_under.below_floor); RM-b-106 S12: the mark "not judged" - one on a model nobody judged (made_under.judged 'none': not
// Claude's, no replay score then). The model is in the title and the drawer's "made under" line (a phone shows no title). Else unmarked.
const underWords = m => `${m.model}${m.executor ? ` on ${m.executor}` : ''}, effort ${m.effort ?? 'default'}`;
const JUDGED_WORDS = { none: ' · not judged: no replay score when it was recorded', replay: ' · judged by a replay score', floor: ' · at or above the check-in floor' };
export const decMark = r => { const m = r.data?.made_under;
  return m?.below_floor ? ` <span class="chip warn below-floor" title="${esc(`made under ${m.model}, effort ${m.effort ?? 'default'}`)}">below floor</span>`
    : m?.judged === 'none' ? ` <span class="chip warn not-judged" title="${esc(`made under ${underWords(m)}: no replay score when it was recorded`)}">not judged</span>` : ''; };
const underLine = m => esc(underWords(m) + (m.below_floor ? ' · below the check-in floor' : JUDGED_WORDS[m.judged] ?? ''));

// the views live in this module (one per page: the acts flip them, a stream repaint keeps them)
export const REC_KINDS = [['directive', 'Directives'], ['decision', 'Decisions']];
const MAIL_ID = /^MAIL-(?:[a-z][a-z0-9]{0,15}-)?\d+$/, MAIL_MAX = 500;   // routes/inbox.mjs GET /api/mail: its id form and its largest limit
export const REC_STATES = [['force', 'In force'], ['ended', 'Ended']];
export const REC_AGES = [['', 'any age'], ['7', 'under 7 d'], ['30', '7-30 d'], ['old', 'over 30 d']];
export const recView = { kinds: new Set(['directive', 'decision']), states: new Set(['force', 'ended']), age: '', lane: '', sort: 'new' };
export const ledgerView = { kinds: new Set(LEDGER_KINDS) };

const IN_FORCE = ['active', 'in-force'];
const laneOf = r => r.data?.lane ?? null;
/** records-speed S1: the Records page's data - the view's first limit rows a table (routes/records.mjs filters, orders and counts over all
 *  rows: 1,536 rows were 478 KB live) in pages of SUB_CAP, each page its own URL, so "Show older" (sub-more: limit + SUB_CAP) fetches only the new one */
// limit: the page sends S.subLimit, null until "Show older" (a default parameter covers only undefined: null was 0 pages, no answer).
// X2d: with Mail on, the mails too (GET /api/mail, as many as the tables' rows); open: the page's place - a mail (a MAIL chip followed, its
// link reloaded) turns Mail on and is asked for by id, so it is listed past the limit. A failed mail read is the Mail part's, not the page's
export async function recordsLoad(q, get, { limit, view: v = recView, open = null } = {}) {
  const mailId = MAIL_ID.test(open ?? '') ? open : null; if (mailId) v.kinds.add('mail');
  const u = `/api/records?${q}&kind=${REC_KINDS.map(k => k[0]).filter(k => v.kinds.has(k)).join(',')}&group=${[...v.states].join(',')}&age=${v.age}&lane=${encodeURIComponent(v.lane)}&sort=${v.sort}&size=${SUB_CAP}`, n = Math.max(1, Math.ceil((limit ?? SUB_CAP) / SUB_CAP));
  const mail = v.kinds.has('mail') ? get(`/api/mail?${q}&limit=${Math.min(MAIL_MAX, n * SUB_CAP)}${mailId ? `&id=${encodeURIComponent(mailId)}` : ''}`).catch(e => ({ error: e?.message ?? String(e) })) : null;
  const ps = await Promise.all(Array.from({ length: n }, (_, i) => get(`${u}&page=${i}`)));
  return { ...ps[0], limit: n * SUB_CAP, directives: ps.flatMap(p => p.directives), decisions: ps.flatMap(p => p.decisions), ...(mail ? { mail: await mail } : {}) };
}
// readable-text S7: the page's keys (ctx.prose, GET /api/prose), as every page - /api/records and /api/ledger carry none
const proseCx = (d, ctx, key) => ({ ...pageProse(ctx, d.project ?? ctx.project), ...(key ? { clamp: true, key } : {}) });
const days = n => (n === null || n === undefined ? '-' : `${int(n)} d`);
/** a record's text as markdown: a directive's text; a decision's question, its choice (bold label) and its why */
export const recMarkdown = r => (r.kind === 'directive' ? recordMarkdown(r.data.text)
  : [recordMarkdown(r.data.question), r.data.choice ? `**choice** ${recordMarkdown(r.data.choice)}` : '', r.data.why ? `**why** ${recordMarkdown(r.data.why)}` : ''].filter(Boolean).join('\n\n'));
// the weight in one line from a row's counts (routes/records.mjs: a zero is left out): cited n, edits, conflicts, how long it stood, violations (recorded only)
function weightCell(w) {
  if (!w) return '<span class="mute">-</span>';
  const bits = [`cited <b>${int(w.cited ?? 0)}</b>`, w.edits ? plural(w.edits, 'edit') : '', w.supersedes ? `supersedes ${int(w.supersedes)}` : '',
    w.conflicts ? chip('warn', plural(w.conflicts, 'conflict')) : '', `stood ${days(w.stood_days)}`,
    w.violations ? chip('bad', `${plural(w.violations, 'violation')} recorded`) : ''].filter(Boolean);
  return `<span class="rweight small">${bits.join(' · ')}</span>`;
}
// ui-pass S6: each button states its effect before the click
export const recAct = (r, project) => (r.state === 'active' && r.kind === 'directive' ? `<button class="ghost" data-act="revoke" data-project="${esc(project)}" data-id="${esc(r.id)}" title="${esc(`Revoke ${r.id}: the check-in no longer reads it (asks first; can't be undone)`)}">Revoke</button>`
  : r.state === 'in-force' && r.kind === 'decision' ? `<button class="ghost" data-act="overrule" data-project="${esc(project)}" data-id="${esc(r.id)}" title="${esc(`Overrule ${r.id}: a new decision you type replaces it; this one ends`)}">Overrule</button>` : '');
const stateChip = r => (r.over ? `${chip('idle', 'over')} <span class="small mute">${esc(r.over)}</span>` : chip(r.state));   // over: active in the records, but it binds nobody any more (lib/inforce.mjs)
// the home that wrote it comes first: behind the reason it read as part of it ("over its lane usage-priced is archived on a": it was archived on b)
const states = r => `${homeChip(r)}${stateChip(r)}${r.data.fyi ? ' ' + chip('needs', 'FYI') : ''}${r.kind === 'decision' ? decMark(r) : ''} ${pendingChips(r)}`;
function row(r, d, ctx) {
  const by = r.kind === 'directive' ? r.data.via ?? r.by : r.by;
  return `<tr id="rec-${esc(r.id)}" data-state="${esc(r.state)}"><td class="id rnw"><button class="lnk" data-act="rec-open" data-id="${esc(r.id)}" title="Open ${esc(r.id)}: who cites it, its history">${esc(r.id)}</button></td>
    <td>${states(r)}</td><td class="rt">${renderProse(recordMarkdown(r.title), proseCx(d, ctx))}${laneOf(r) ? `<div class="small mute">lane ${esc(laneOf(r))}</div>` : ''}</td>
    <td>${weightCell(r.weight)}</td><td class="small mute rnw">${fmtTime(r.created, ctx.now)} · ${esc(by ?? '-')}</td><td>${recAct(r, d.project)}</td></tr>`;
}
function table(kind, rs, d, ctx) {
  const label = REC_KINDS.find(k => k[0] === kind)[1], total = d.counts.shown[kind], more = Math.min(d.size, total - rs.length);
  return `<div class="tablecard" id="rec-${kind}s"><h3>${label} <b>${int(total)}</b></h3><table class="rectab" data-rows="records"><thead><tr><th>id</th><th>state</th><th>text</th><th>weight</th><th>when · by</th><th></th></tr></thead>
    <tbody>${rs.map(r => row(r, d, ctx)).join('') || `<tr><td colspan="6" class="mute">no ${label.toLowerCase()} under these filters</td></tr>`}</tbody></table>
    ${more > 0 ? `<div style="padding:10px 14px"><button class="ghost" data-act="sub-more">Show older (${int(more)} more of ${int(total - rs.length)})</button></div>` : ''}</div>`;
}
// X2d (readable-text S8, DEC-b-391): one mail, read-only - who sent it to whom, its subject, its state, its body through the renderer, clamped
// like a question's. Its card id is the Records page's place element (rec-<id>, lanes-acts.mjs placeEl), so a followed MAIL chip is marked
const MAIL_STATE = { queued: 'open', delivered: 'idle', acked: 'done' };
const addr = (a, px) => (/^RUN-/.test(a ?? '') ? idChip(a, px) : `<span class="mono">${esc(a ?? '-')}</span>`);
export function mailCard(m, d, ctx) {
  const px = proseCx(d, ctx);
  return `<article class="q qmail" id="rec-${esc(m.id)}"><div class="qhead">${chip(MAIL_STATE[m.state] ?? 'idle', m.state)}${m.urgent ? chip('warn', 'urgent') : ''}<span class="mono small">${esc(m.id)}</span><b class="qtitle">${proseLine(m.subject ?? '', px)}</b><span class="spacer"></span><span class="small mute">${addr(m.from, px)} → ${addr(m.to, px)} · ${esc(fmtTime(m.created, ctx.now))}${m.where && m.where !== m.state ? ` · ${esc(m.where)}` : ''}</span></div>
    ${m.body ? `<div class="qbody">${renderProse(m.body, proseCx(d, ctx, `${m.project}:${m.id}`))}</div>` : ''}</article>`;
}
// the Mail part: the mails as read with the page, newest first; the older ones with the tables' "Show older" while the route allows more
function mailTable(m, d, ctx) {
  const head = n => `<h3>Mail${n === undefined ? '' : ` <b>${int(n)}</b>`} <span class="small mute">what the agents wrote to each other: to read, nothing to answer</span></h3>`;
  if (m.error) return `<div class="tablecard" id="rec-mails">${head()}<p class="small" style="padding:10px 14px">Could not read the mail: ${esc(m.error)}</p></div>`;
  const left = m.n - m.mails.length, more = left > 0 && m.limit < m.max;
  return `<div class="tablecard" id="rec-mails">${head(m.n)}<div class="rmails">${m.mails.map(x => mailCard(x, d, ctx)).join('') || '<p class="mute">no mail</p>'}</div>
    ${more ? `<div style="padding:10px 14px"><button class="ghost" data-act="sub-more">Show older (${int(Math.min(SUB_CAP, left))} more of ${int(left)})</button></div>` : ''}</div>`;
}
const HELP = `<details class="lhelp"><summary aria-label="About the records">?</summary><div class="small">Only <b>active</b> directives and <b>in-force</b> decisions bind the check-in.
  A directive is <b>over</b> once its expiry has passed, the lanes it was given to have been archived since or, for a Fix all, its fixer runs are done and their results decided: it binds nobody, though nobody closed it.
  <b>Weight</b>: <b>cited</b> counts the other records, runs, run notes and ledger lines that name the record; <b>conflicts</b> are possible duplicate directives and owner overrules;
  <b>stood</b> is how long it was in force; a <b>violation</b> shows only where a guard or Norn's scope hook recorded one citing it. Tap an id for who cites it.
  <b>Mail</b> is what the agents wrote to each other, newest first: to read, nothing to answer.</div></details>`;

// the rows come filtered and ordered (recordsLoad); each count is the server's over all rows (d.counts: a chip's passes every filter but its own)
export function records(d, ctx) {
  const v = ctx.recView ?? recView, n = d.counts;
  const kinds = filterChips('Show', [...REC_KINDS.map(([k, t]) => ({ act: 'rec-kind', data: { show: k }, text: t, n: n.kind[k], on: v.kinds.has(k) })),
    { act: 'rec-kind', data: { show: 'mail' }, text: 'Mail', n: d.mail?.n, on: v.kinds.has('mail') }]);   // X2d: its count once read (the mails are read with Mail on only)
  const st = filterChips('State', REC_STATES.map(([k, t]) => ({ act: 'rec-state', data: { show: k }, text: t, n: n.group[k], on: v.states.has(k) })));
  const age = filterChips('Age', REC_AGES.map(([k, t]) => ({ act: 'rec-age', data: { show: k }, text: t, on: v.age === k })));
  const lanes = Object.keys(n.lane).sort();
  const lane = lanes.length ? `<details class="rlane"><summary class="small">lane: <b>${esc(v.lane || 'all')}</b></summary>${filterChips('Lane', [{ act: 'rec-lane', data: { show: '' }, text: 'all', on: !v.lane },
    ...lanes.map(l => ({ act: 'rec-lane', data: { show: l }, text: l, n: n.lane[l], on: v.lane === l }))])}</details>` : '';
  const sort = filterChips('Order', [{ act: 'rec-sort', data: { show: 'new' }, text: 'newest', on: v.sort !== 'cited' }, { act: 'rec-sort', data: { show: 'cited' }, text: 'most cited', on: v.sort === 'cited' }]);
  const shown = k => (k === 'directive' ? d.directives : d.decisions);
  return `<div class="phead pagehead" id="records-head"><h2 class="ptitle">Records</h2>${kinds}<span class="spacer"></span><button class="strong" data-act="directive" data-project="${esc(d.project)}">Add directive</button>${HELP}</div>
   <div class="filters rfilters"><input type="search" data-filter="records" placeholder="search id, lane, title" aria-label="Search the records">${st}${age}${lane}${sort}</div>
   ${REC_KINDS.filter(([k]) => v.kinds.has(k)).map(([k]) => table(k, shown(k), d, ctx)).join('')}${v.kinds.has('mail') && d.mail ? mailTable(d.mail, d, ctx) : ''}${v.kinds.size ? '' : '<p class="mute">Pick Directives, Decisions or Mail above.</p>'}`;
}

// the drawer (index.html #srcview, pages/ledger-acts.mjs rec-open): the record whole, its weight in numbers and who cites it - each run,
// lane and record a link where it lives (prose.mjs idChip), each note its path; readable-text S6: a history line's text, a conflict's and
// a violation's why go through the inline renderer with the record's keys (px)
function history(r, ctx, px) {
  return `<ol class="small mono rhist">${(r.history || []).map(h => `<li>${esc(h.seq)} ${fmtTime(h.ts, ctx.now)} ${esc(h.ev)} by ${esc(h.by)}${h.data?.text && h.ev !== 'create' ? ': ' + proseLine(h.data.text, px) : ''}</li>`).join('')}</ol>`;
}
export function recordHead(r) { return `<b>${esc(r.id)}</b> <span class="small">${r.kind} ${stateChip(r)}</span>`; }
export function renderRecord(r, d, ctx = {}) {
  if (!r) return '<p class="small mute">record not found (refresh the page)</p>';
  const w = r.weight, p = d.project, px = proseCx(d, ctx), kv = (k, v) => `<dt>${esc(k)}</dt><dd>${v}</dd>`, list = (xs, f) => (xs.length ? xs.map(f).join(' ') : '<span class="mute">none</span>');
  const fids = Array.isArray(r.data.findings) && r.data.findings.length ? kv('findings', `<details class="small"><summary>${int(r.data.findings.length)} finding ids${r.data.fixall ? ` · ${esc(r.data.fixall)}` : ''}</summary><span class="mono">${esc(r.data.findings.join(' '))}</span></details>`) : '';
  const nums = w ? `${kv('cited', `${int(w.cited.total)} <span class="mute">(records ${int(w.cited.records)} · runs ${int(w.cited.runs)} · notes ${int(w.cited.notes)} · ledger lines ${int(w.cited.ledger)})</span>`)}
    ${kv('edits', int(w.edits))}${kv('supersedes', list(w.supersedes, x => idChip(x, px)))}${w.superseded_by ? kv('superseded by', idChip(w.superseded_by, px)) : ''}
    ${kv('conflicts', w.conflicts.length ? `<ul class="rlist">${w.conflicts.map(c => `<li>${/^(DIR|DEC)-/.test(c.id) ? idChip(c.id, px) : esc(c.id)}: ${proseLine(c.why, px)}</li>`).join('')}</ul>` : '<span class="mute">none</span>')}
    ${kv('age', `${days(w.age_days)} · stood ${days(w.stood_days)}${IN_FORCE.includes(r.state) && !r.over ? ' (still in force)' : ''}`)}
    ${kv('violations', w.violations.length ? `<ul class="rlist">${w.violations.map(x => `<li>${esc(x.source)}${x.run ? ` ${idChip(x.run, px)}` : ''}${x.at ? ` · ${fmtTime(x.at, ctx.now)}` : ''}: ${proseLine(x.why, px)}</li>`).join('')}</ul>` : '<span class="mute">none recorded</span>')}
    ${kv('cited by runs', list(w.by.runs, x => idChip(x, px)))}${kv('lanes', list(w.by.lanes, x => idChip(`L:${x}`, px)))}${kv('records', list(w.by.records, x => idChip(x, px)))}
    ${kv('notes', w.by.notes.length ? `<ul class="rlist mono small">${w.by.notes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<span class="mute">none</span>')}` : '';
  return `<div class="recd">${renderProse(recMarkdown(r), px)}
    <dl class="reckv">${kv('state', states(r))}${r.kind === 'decision' && r.data.made_under ? kv('made under', underLine(r.data.made_under)) : ''}${laneOf(r) ? kv('lane', idChip(`L:${laneOf(r)}`, px)) : ''}${kv('when', `${fmtTime(r.created, ctx.now)} · by ${esc(r.kind === 'directive' ? r.data.via ?? r.by : r.by)}${r.data.source ? ` · source ${esc(r.data.source)}` : ''}`)}${fids}${nums}</dl>
    <h4>History</h4>${history(r, ctx, px)}<div class="recacts">${recAct(r, p)}</div></div>`;
}

// ---------- Ledger: one row per entry, newest first - time, kind chip, headline + labelled sub-lines, all through the prose renderer ----------
const LED_CHIP = { 'check-in': 'ok', minor: 'idle', auto: 'warn', controller: 'claude', other: 'idle' };
export function ledgerRows(entries, d, ctx) {
  const px = pageProse(ctx), inl = t => proseLine(t, px);
  const subOf = x => `${x.label ? `<b>${esc(x.label)}</b> ` : ''}${inl(x.text)}`;
  return [...entries].map((e, i) => [e, i]).reverse().map(([e, i]) => {
    const body = e.kind === 'other' ? renderProse(e.raw, px) : `<div class="ledhead">${inl(e.headline)}</div>${e.subs.map(x => `<div class="ledsub">${subOf(x)}</div>`).join('')}`;
    const who = e.kind === 'controller' ? `<div class="id">${esc(e.label)}</div>` : '';
    return `<tr id="led-${i}" data-state="${esc(e.kind)}"><td class="small mute ledt">${e.ts ? fmtTime(e.ts, ctx.now) : ''}</td><td class="ledk">${chip(LED_CHIP[e.kind], e.kind)}${who}</td><td class="ledb">${body}</td></tr>`;
  }).join('');
}
// RM-46 S3: a synced project's Homes + Claims blocks, above the ledger lines on the same page (no new tab); secs = a duration in words
const secs = v => v == null ? '-' : v < 120 ? `${v} s` : v < 7200 ? `${Math.round(v / 60)} min` : `${Math.round(v / 3600)} h`;
// dash-process P4: a home's lag counted here from its newest record time - the answer carries no clock field of its own, so it stays 304
const lagOf = (r, now) => (r.newest_at ? Math.max(0, Math.round(((now ?? Date.now()) - Date.parse(r.newest_at)) / 1000)) : null);
function syncBlocks(d, ctx) {
  if (!d.homes) return '';
  const h = d.homes, c = d.claims || { work: [] };
  const homes = `<div class="tablecard" id="ledger-homes"><h3>Homes <span class="mute small">this home: ${esc(h.home)} · last fetch ${h.fetched_at ? fmtTime(h.fetched_at, ctx.now) : 'never'}${h.fetch_error ? ` · ${esc(h.fetch_error)}` : ''}</span></h3>
   <table><thead><tr><th>home</th><th>head</th><th>lag</th><th>clock ahead</th></tr></thead><tbody>${h.rows.map(r => `<tr><td>${homeChip(r)}</td><td class="id">${esc(String(r.head).slice(0, 10))}</td><td>${secs(lagOf(r, ctx.now))}</td><td>${secs(r.ahead_s)}</td></tr>`).join('') || '<tr><td colspan="4" class="mute">no other home fetched yet</td></tr>'}</tbody></table></div>`;
  const work = c.work.map(w => `<tr><td>${homeChip(w)}<b>${esc(w.lane)}</b></td><td class="id">${esc(w.run ?? '-')} n=${esc(w.n)}</td><td class="small">${w.renewed_at ? fmtTime(w.renewed_at, ctx.now) : '-'}</td>
    <td>${w.stale ? `${chip('bad', 'stale')} <button class="ghost" data-act="claim-take" data-project="${esc(ctx.project ?? '')}" data-lane="${esc(`${w.home}/${w.lane}`)}" title="${esc(`Take over ${w.home}/${w.lane}: its home stops the run at its next renew and this home claims the lane (asks first)`)}">Take over</button>` : chip('ok', 'active')}</td></tr>`).join('');
  const claims = `<div class="tablecard" id="ledger-claims"><h3>Claims <span class="mute small">merge leader: ${c.leader ? `${esc(c.leader.home)} · renewed ${fmtTime(c.leader.renewed_at, ctx.now)}` : 'none'}</span></h3>
   <table><thead><tr><th>lane</th><th>run</th><th>renewed</th><th>state</th></tr></thead><tbody>${work || '<tr><td colspan="4" class="mute">no work claims</td></tr>'}</tbody></table></div>`;
  return homes + claims;
}
export function ledger(d, ctx) {
  const v = ctx.ledgerView ?? ledgerView, all = parseLedger(d.ledger), entries = all.filter(e => v.kinds.has(e.kind));
  const more = d.more ? `<button class="ghost" data-act="ledger-more">Show older (${esc(d.count ?? 100)} more lines)</button>` : '';
  const kinds = filterChips('Kinds', LEDGER_KINDS.map(k => ({ act: 'ledger-kind', data: { show: k }, text: k, n: all.filter(e => e.kind === k).length, on: v.kinds.has(k) })));
  return `<div class="phead pagehead" id="ledger-head"><h2 class="ptitle">Ledger</h2>${kinds}</div>${syncBlocks(d, ctx)}
   <div class="filters"><input type="search" data-filter="ledger" placeholder="search text, ids  (e.g. RUN-12, merged)" aria-label="Search the ledger"><span class="small mute">${esc(d.file ?? 'no ledger file in project.json')} · ${esc(d.ledger.length)} of ${esc(d.total ?? d.ledger.length)} lines</span></div>
   <div class="tablecard"><table class="ledtab" id="ledger-lines" data-rows="ledger"><thead><tr><th>when</th><th>kind</th><th>entry</th></tr></thead><tbody>${ledgerRows(entries, d, ctx) || '<tr><td colspan="3" class="mute">empty</td></tr>'}</tbody></table>
   ${more ? `<div style="padding:10px 14px">${more}</div>` : ''}</div>`;
}
