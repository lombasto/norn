// The Slop page (moved from ui.mjs, ui-spend-slop): every open finding of every check in one list (/api/guard; guardparts.mjs cuts the
// parts), its sub-views To fix / Per type / Rules / By age, the Fix all sheet, the fixer's result cards (the Inbox shows the same cards) and the slop meter's gauge.
// readable-text S6: a finding's texts (its why, its rule's what / why / what to do, a decline's reason) go through the one inline renderer
// with the page's keys (px = pageProse), so an id, a path or a figure in them reads as on the Inbox; every id chip is prose.mjs idChip.
import { esc, int, plural, chip, goAttrs, filterChips, fmtDate, nextTick } from '../cells.mjs';
import { bars, stack, lines } from '../widgets.mjs';
import { subviewPage, subMore } from '../subviews.mjs';
import { GUARD_SUBS } from '../guardparts.mjs';
import { idChip, pageProse, proseLine } from '../prose.mjs';
import { diffBlock } from '../diffview.mjs';

const G_TAB = { context: 'Context', tests: 'Tests', spend: 'Spend', runs: 'Runs', docs: 'Docs', slop: 'Slop' };
const G_SEV = { high: 'bad', medium: 'warn', low: 'idle', count: 'idle' };
// RM-43: a second-voice row is rated here (thumbs: the finding is right / wrong), not fixed; its quote is the added line it read
// (a rating is read by lib/slop/host.mjs alone: voicePrecision counts it, voiceFindings leaves the rated row out)
export const voiceThumbs = r => [[1, 'right', '&#128077;'], [0, 'wrong', '&#128078;']].map(([up, word, icon]) => `<button class="ghost" data-act="slop-rate" data-fp="${esc(r.rate.fp)}" data-up="${up}" aria-label="${word}" title="Rate this finding ${word}: it counts for how often this rule is right (Rules view), and the row leaves the list and its count; the second voice does not read it">${icon} ${word}</button>`).join(' ');
const shortPath = p => String(p).replace(/\\/g, '/').split('/').slice(-2).join('/');
// doc-findings-view S2: a row names every place it has (the list answer caps them at 12: places_n keeps the count); a file place is a
// link that opens Docs at that file and line with the finding pinned (S3: &find=, its lines lit, the bar walks its places); a record place
// opens the record (data-rid, as a record chip in Docs)
const placeLabel = p => (p.record ?? `${shortPath(p.file)}${p.line ? ':' + p.line : ''}`);
const placeLinks = (r, px) => { const ps = r.places || []; if (!ps.length) return '';
  const more = r.places_n > ps.length ? ` <span class="mute">+${int(r.places_n - ps.length)}</span>` : '';
  const link = p => (p.file ? `<button class="lnk" ${goAttrs({ tab: 'docs', ins: `path:${p.file}`, line: p.line, finding: r.id })}>${esc(placeLabel(p))}</button>`
    : p.record ? idChip(p.record, px) : '');
  return ` · <span class="gplaces">${ps.map(link).filter(Boolean).join(', ')}${more}</span>`; };
// a finding the fixer declined with a reason (fixer.mjs markDeclines): the reason, and the owner's two answers - accept the decline (the
// finding closes) or re-scope it (a new fix sentence, e.g. "trim in place" for "move to an on-demand file": Fix all offers it again)
const declinedLine = (r, px) => `<div class="small gdecl">${chip('idle', 'declined')} declined by ${idChip(r.declined.run, px)}: ${proseLine(r.declined.why, px)}
    <div class="fxbtns"><button data-act="fixdecline" data-verdict="accept" data-id="${esc(r.id)}">Accept the decline</button> <input class="gscope" id="gscope-${esc(r.id)}" aria-label="the new fix" placeholder="the new fix, e.g. trim it in place" value="">
    <button data-act="fixdecline" data-verdict="rescope" data-id="${esc(r.id)}">Re-scope</button></div></div>`;
// RM-27: a SloppaChoppa finding explains itself - its rule's what / why / what to do and the waiver path, folded under the row
const slopExplain = (x, px) => `<details class="sexplain"><summary class="small">what this is, why it matters, what to do</summary><dl class="small">
    <dt>What</dt><dd>${proseLine(x.what, px)}</dd><dt>Why</dt><dd>${proseLine(x.why, px)}</dd><dt>What to do</dt><dd>${proseLine(x.fix, px)}</dd>${x.waiver ? `<dt>If it must stay</dt><dd>only the owner or the controller waives it: <code>${esc(x.waiver)}</code></dd>` : ''}</dl></details>`;
// owner 11-24: how stale a finding is - its first-seen day and its age in the viewer's local days ("today" on the same day); '' with no
// first_seen (no state). A batch header gives its oldest row's (guardview.mjs batch_oldest).
export function ageLine(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const d = new Date(t), n = new Date(now), days = Math.round((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  return `first seen ${fmtDate(iso)} · ${days > 0 ? `${days} d` : 'today'}`;
}
const ageSpan = (iso, pre = '') => { const a = ageLine(iso); return a ? ` <span class="gage">${pre}${esc(a)}</span>` : ''; };
// hit = the row a link named (&finding=<id>): highlighted, and index.html scrolls to it once
const guardRow = (r, labels, px, hit = false) => `<li class="grow${hit ? ' hit' : ''}" id="slop-${esc(r.id)}"${hit ? ' aria-current="true"' : ''}><div>${chip(G_SEV[r.severity] ?? 'idle', r.severity)} ${chip('idle', labels[r.type] ?? r.type)}${r.new ? ' ' + chip('needs', 'new') : ''}
    ${proseLine(r.why, px)}${ageSpan(r.first_seen)}</div><div class="small mute">${r.sent ? chip('prov', `sent ${esc(r.sent)}`) + ' ' : ''}${esc(r.surface ?? '')}${placeLinks(r, px)} ${r.rate ? voiceThumbs(r) : `<button class="lnk" ${goAttrs(r.go)}>fix in ${esc(G_TAB[r.go?.tab] ?? r.go?.tab)}</button>`}</div>${r.quote ? `<code class="small">${esc(r.quote)}</code>` : ''}${r.explain ? slopExplain(r.explain, px) : ''}${r.declined ? declinedLine(r, px) : ''}${r.apply ? `<details><summary class="small">patch (norn instructions apply ${esc(r.apply)})</summary>${typeof r.patch === 'string' ? `<pre class="inspatch">${esc(r.patch)}</pre>` : ''}</details>` : ''}</li>`;
// META-UX-BUILD S5 (REPORT s.2-3): To fix = ONE list in batches (check + the kind of fix the check declares), the kinds apart:
// ready (the exact text is known), to draft (a worker writes the text), your call (two ways), and the rows that only count (folded).
// A batch shows its first rows; "all n" opens it (one batch at a time, every row, capped + show more). The two ways are named here;
// picking one is the Fix all sheet (slice 6).
const KIND_HEAD = { ready: 'Ready', drafts: 'To draft', call: 'Your call' };
function slopBatch(b, labels, px, open, hit = null) {
  const paths = b.rows.filter(r => r.places?.length).map(r => placeLabel(r.places[0]));
  const all = b.n > b.rows.length ? ` <button class="lnk" data-act="slop-batch" data-batch="${esc(b.key)}">all ${int(b.n)}</button>` : '';
  return `<li class="sbatch" id="slop-b-${esc(b.key.replace(/[^\w-]/g, '_'))}"><div><b>${esc(b.title)}</b> <span class="mute">× ${int(b.n)}</span> ${chip(G_SEV[b.severity] ?? 'idle', b.severity)}${b.new ? ' ' + chip('needs', `${int(b.new)} new`) : ''}${ageSpan(b.rows[0]?.batch_oldest, 'oldest: ')}</div>
    ${open ? '' : `<div class="small mute sbpaths">${esc(paths.join(' · '))}${b.n > paths.length && paths.length ? ` +${int(b.n - paths.length)}` : ''}</div>`}
    ${b.action ? `<div class="small"><i>fix: ${esc(b.action)}</i></div>` : ''}${b.ways ? `<div class="small sbways">${b.ways.map(w => chip('prov', w)).join(' ')}</div>` : ''}
    ${open ? `<ol class="glist">${b.rows.map(r => guardRow(r, labels, px, r.id === hit)).join('')}</ol>${subMore(b.rows.length, b.n)} <button class="lnk" data-act="slop-batch" data-batch="">close</button>`
      : `<details class="sbrows"><summary class="small">the first ${int(b.rows.length)}</summary><ol class="glist">${b.rows.map(r => guardRow(r, labels, px)).join('')}</ol></details>${all}`}</li>`;
}
// ui-spend-slop: one filter-chip row - Open (every kind) / Ready (only the rows whose exact text is known); the pick is &kind=ready in
// the URL (pages/slop-acts.mjs), a filter on what this view already holds (no refetch)
function slopFix(P, d, labels, px) {
  const only = d.kind === 'ready' ? 'ready' : null;
  const of = k => P.batches.filter(b => b.kind === k), rows = k => of(k).reduce((n, b) => n + b.n, 0);
  const sec = k => !of(k).length || (only && k !== only) ? '' : `<section class="card slopkind" id="slop-${k}" data-kind="${k}"><h2>${KIND_HEAD[k]} <span class="mute small">${int(rows(k))}</span></h2>
    <ul class="sblist">${of(k).map(b => slopBatch(b, labels, px, P.open === b.key, P.finding)).join('')}</ul></section>`;
  const counts = only ? [] : of('count'), nc = rows('count');
  const fold = counts.length ? `<details class="small" id="slop-count"${P.open && counts.some(b => b.key === P.open) ? ' open' : ''}><summary>${plural(nc, 'more row')} only count something (${esc(counts.map(b => b.title).join(', '))}): nothing to fix</summary>
    <ul class="sblist">${counts.map(b => slopBatch(b, labels, px, P.open === b.key, P.finding)).join('')}</ul></details>` : '';
  const gone = P.finding && !P.found ? `<p class="small" id="slop-gone">${chip('ok', 'closed')} ${esc(P.finding)} is not open any more: fixed, or its file changed</p>` : '';
  const empty = P.n && !(only && !of(only).length) ? '' : `<p class="mute">${chip('ok', 'all clear')} nothing ${only ? 'ready' : 'open'}</p>`;
  const more = P.nb > P.batches.length ? subMore(P.batches.length, P.nb) : '';
  const chips = filterChips('Show', [{ act: 'slop-kind', data: { kind: '' }, text: 'Open', n: d.total ?? P.n, on: !only }, { act: 'slop-kind', data: { kind: 'ready' }, text: 'Ready', n: d.kinds?.ready ?? 0, on: !!only }], 'slop-show');
  return `${chips}${gone}${sec('ready')}${sec('drafts')}${sec('call')}${fold}${empty}${more}`;
}
// META-UX-BUILD S6 (REPORT s.3 "End to end" 1-2, DIR-65 Q2 A): the Fix all sheet - ready + to draft ticked, your call as its two ways
// (a pick adds it), the owner's own files offered unticked; Send the fixer (n) = one decision + one directive (POST /api/fixall). Nothing
// is edited and no run starts on this tap (the tick starts them); each run's one result card (slice 7) is where a change lands, on Apply.
const FX_HEAD = { ready: 'Ready now · the exact text is known', drafts: 'The fixer drafts these', call: 'Your call · not included until you pick' };
function fixItem(i, sel) {
  const head = `<b>${esc(i.title)}</b> <span class="mute">× ${int(i.n)}</span> ${chip(G_SEV[i.severity] ?? 'idle', i.severity)}${i.new ? ' ' + chip('needs', `${int(i.new)} new`) : ''}${i.own ? ' ' + chip('parked', 'your own file: not ticked for you') : ''}`;
  const more = `<div class="small mute">${esc(i.paths.join(' · '))}${i.n > i.paths.length && i.paths.length ? ` +${int(i.n - i.paths.length)}` : ''}</div>${i.action ? `<div class="small"><i>fix: ${esc(i.action)}</i></div>` : ''}`;
  if (i.kind === 'call') return `<li class="fxitem fxcall"><div class="fxbody"><span class="fxq" aria-hidden="true">?</span> ${head}${more}</div>
    <div class="fxways">${i.ways.map(w => `<button class="ghost" data-act="fx-way" data-key="${esc(i.key)}" data-way="${esc(w)}" data-n="${i.n}" aria-pressed="${sel?.picks?.[i.key] === w}">${esc(w)}</button>`).join('')}</div></li>`;
  return `<li class="fxitem"><label class="fxbody"><input type="checkbox" data-fx-key="${esc(i.key)}" data-n="${i.n}"${(sel?.keys ? sel.keys.has(i.key) : i.tick) ? ' checked' : ''}> ${head}${more}</label></li>`;
}
// META-UX-BUILD S7 (REPORT s.3 step 4): the fixer's ONE result card per run - every file (Skip this file), every hunk as a diff, Apply all n
// (minus skipped files) / Discard = POST /api/fixresult (one decision + one directive: the audit accept path); the rest = a new tap.
// A run with no parsable hunk is failed: Discard only. A run that skipped every finding with a reason is declined (not failed): Close
// only; each decline stands on its finding on the Slop page. Each hunk is the shared diff component (diffview.mjs; RM-35), Open = the diff viewer.
// doc-findings-view S5: a curation's card (c.curate = the file) shows each file's whole change as ONE diff - its applying hunks under one
// ---/+++ header (each patch's first two lines); a hunk that does not apply stays apart with its reason
const wholeDiff = f => { const ok = f.hunks.filter(h => h.applies !== false);
  return ok.length ? diffBlock({ patch: ok.map((h, i) => (i ? h.patch.split('\n').slice(2).join('\n') : h.patch)).join('') }, { title: f.file, sub: `the whole change: ${plural(ok.length, 'hunk')}`, cls: 'fxdiff' }) : ''; };
export function fixResultCard(c, project, px = { project }) {
  const pj = ` data-project="${esc(project)}" data-run="${esc(c.run)}"`, failed = c.state === 'failed', declined = c.state === 'declined', st = c.status || [];
  const count = ['drafted', 'skipped', 'missing'].map(k => [k, st.filter(x => x.state === k).length]).filter(([, n]) => n).map(([k, n]) => `${int(n)} ${k}`).join(' · ');
  const why = st.filter(x => x.state !== 'drafted'), fn = f => f.n ?? f.hunks.filter(h => h.applies !== false).length;
  const misfit = h => (h.applies === false ? `<p class="small fxmisfit">${chip('bad', 'does not apply')} ${proseLine(h.why ?? '', px)} · not in Apply all; its finding stays open</p>` : '');
  const hunkDiff = (f, h) => diffBlock({ patch: h.patch }, { title: f.file + (h.line ? ':' + h.line : ''), sub: 'fixer hunk', cls: 'fxdiff' });
  const files = (c.files || []).map(f => `<div class="fxfile" data-file="${esc(f.file)}" data-n="${int(fn(f))}"><div class="fxfilehead"><span class="mono">${esc(f.file)}</span> <span class="small mute">${plural(f.hunks.length, 'hunk')}</span><span class="spacer"></span>${fn(f) ? `<button class="ghost" data-act="fx-skip" data-file="${esc(f.file)}"${pj} aria-pressed="false">Skip this file</button>` : ''}</div>
    ${c.curate ? `${f.hunks.filter(h => h.applies === false).map(h => misfit(h) + hunkDiff(f, h)).join('')}${wholeDiff(f)}` : f.hunks.map(h => misfit(h) + hunkDiff(f, h)).join('')}</div>`).join('');
  const rest = c.more ? `<p class="small"><button class="lnk" data-act="fixall-rest" data-dir="${esc(c.directive)}" data-project="${esc(project)}">${int(c.left)} left: send the fixer for the rest (${plural(c.more, 'run')})</button></p>` : '';
  return `<li class="fxcard" id="fxcard-${esc(c.run)}"><div class="fxtop">${failed ? chip('bad', `failed: ${c.fail || 'no parsable hunk'}`) : declined ? chip('idle', 'declined') : chip('needs', 'to apply')} <b>${c.curate ? `Curation of ${esc(c.curate)}` : `Fixer result ${esc(c.run)}`}</b> <span class="small mute">${c.curate ? `${esc(c.run)} · ` : ''}${esc(c.directive)} · ${esc(c.dec ?? '')} · ${plural(c.n, 'hunk')} in ${plural((c.files || []).length, 'file')}</span></div>
    ${count || c.bad ? `<p class="small">${[count, c.bad ? `${plural(c.bad, 'hunk')} ${c.bad === 1 ? 'does' : 'do'} not apply` : ''].filter(Boolean).join(' · ')}</p>` : ''}${why.length && !declined ? `<details><summary class="small">not drafted (${int(why.length)})</summary><ul class="small">${why.map(x => `<li><span class="mono">${esc(x.id)}</span> ${esc(x.state)}${x.why ? ': ' + proseLine(x.why, px) : ''}</li>`).join('')}</ul></details>` : ''}
    ${declined ? `<p class="small">The fixer declined every finding, each with a reason: nothing to apply. The reasons stand on the findings (Slop page): accept a decline or re-scope it; the fixer is not offered them again until the finding or its file changes.</p><ul class="small fxdecl">${st.map(x => `<li><span class="mono">${esc(x.id)}</span>: ${proseLine(x.why ?? '', px)}</li>`).join('')}</ul>` : failed ? `<p class="small">${c.fail === 'no hunk applies' ? 'No hunk applies to the files as they are: nothing to apply. Discard it; the findings stay open.' : 'The run ended without one hunk in the audit format: nothing to apply. Discard it; the findings stay open.'}</p>${c.fail === 'no hunk applies' ? files : ''}` : files}
    <div class="fxbtns">${failed || declined ? '' : `<button class="primary" data-act="fixresult" data-choice="apply"${pj}>Apply all <span class="fx-kept">${int(c.n)}</span></button> `}<button data-act="fixresult" data-choice="discard"${pj}${declined ? ' data-declined="1"' : ''}>${declined ? 'Close' : 'Discard'}</button></div>${rest}</li>`;
}
export const fxSection = (cards, id, wrap) => (cards.length ? `<section class="${wrap}" id="${id}" style="margin-bottom:12px"><h3>Fixer results <span class="mute small">${plural(cards.length, 'run')} to decide · Apply = the check-in applies the hunks; Norn edits nothing</span></h3><ul class="fxres">${cards.map(([c, p, px]) => fixResultCard(c, p, px)).join('')}</ul></section>` : '');
// where a sent Fix all is (lib/fixer.mjs fixerAt); a failed run never reads "with the fixer"
function fixerWords(x) {
  const f = x.fixer || {}, run = esc(f.run ?? '');
  const w = { queued: [chip('prov', 'with the fixer'), `fixer ${run} queued`], running: [chip('prov', 'with the fixer'), `fixer ${run} running`], card: [chip('needs', 'to apply'), `${run} drafted: apply on its card`],
    failed: [chip('bad', 'failed'), `${run} failed: ${esc(f.fail)} (Discard it on its card)`], declined: [chip('idle', 'declined'), `${run} declined every finding with a reason (Close its card; accept or re-scope each on its row)`], starting: [chip('prov', 'with the fixer'), 'the engine starts the fixer'] }[f.at];
  return w ? `${w[0]} ${esc(x.id)} + ${esc(x.directive)}: ${int(x.open)} finding(s), ${w[1]}` : `${chip('ok', 'sent')} ${esc(x.id)} + ${esc(x.directive)}: ${int(x.open)} finding(s)`;
}
function fixAll(project, sh, sent, sel = null) {
  const of = k => sh.items.filter(i => i.kind === k), n = k => of(k).reduce((a, i) => a + i.n, 0);
  const on = sh.items.reduce((a, i) => a + ((i.kind === 'call' ? sel?.picks?.[i.key] : sel?.keys ? sel.keys.has(i.key) : i.tick) ? i.n : 0), 0);
  const sec = k => (of(k).length ? `<h3 class="fxhead" id="fixall-${k}">${FX_HEAD[k]} <span class="mute small">${int(n(k))}</span></h3><ul class="fxlist">${of(k).map(i => fixItem(i, sel)).join('')}</ul>` : '');
  const done = sent ? `<p class="small" id="fixall-sent">${chip('ok', 'sent')} ${esc(sent.id)} + ${esc(sent.directive)}: ${int(sent.n)} finding(s)${sent.again ? ' (sent already: no second record)' : ''}. Nothing is edited; ${nextTick(project)} starts the fixer, and each run's card is where you apply.</p>` : '';
  return `<section class="card fixall" id="fixall"><h2>Fix all <span class="mute small">${int(sh.ticked)} ticked of ${int(n('ready') + n('drafts') + n('call'))} · nothing is edited when you tap</span></h2>
    <p class="small">The fixer drafts every change. You get <b>one card per run</b> with the exact text, and you apply it there.</p>
    ${sec('ready')}${sec('drafts')}${sec('call')}${sh.items.length ? '' : `<p class="mute">${chip('ok', 'all clear')} nothing to fix or decide</p>`}
    ${done}<div class="fxfoot"><span class="small mute" id="fixall-usage">${sh.usage?.batch ? `<b id="fx-runs" data-batch="${int(sh.usage.batch)}">${plural(Math.ceil(on / sh.usage.batch), 'fixer run')}</b> of at most ${int(sh.usage.batch)} findings ${esc(sh.usage.run ?? '')}` : esc(sh.usage?.line ?? '')}</span><span class="fxbtns"><button class="ghost" data-act="fixall-close">${sent ? 'Close' : 'Cancel'}</button>
    <button class="strong" data-act="fixall-send" data-sig="${esc(sh.sig)}"${sent || !on ? ' disabled' : ''}>Send the fixer (<span id="fx-n">${int(on)}</span>)</button></span></div></section>`;
}
// ui-spend-slop: Per type = the open count per type, and from the closed store (lib/slophist.mjs) what each type closed, what came and
// went in the last 7 days, the types that never caught anything since the store began and the ones growing fastest
function slopTypes(P, total, fresh) {
  const H = P.hist?.types || {}, h = t => H[t.type] || { closed: 0, opened7: 0, closed7: 0, net7: 0 };
  const quiet = P.hist ? P.rows.filter(t => !t.open && !h(t).closed).map(t => t.label) : [];
  const grow = P.rows.filter(t => h(t).net7 > 0).sort((a, b) => h(b).net7 - h(a).net7).slice(0, 3).map(t => `${t.label} +${int(h(t).net7)}`);
  const past = t => (P.hist ? ` <span class="small mute">${int(h(t).closed)} closed · 7 days: +${int(h(t).opened7)} / -${int(h(t).closed7)}${t.type === 'code' && P.refused ? ` (${plural(P.refused, 'refused call')} not counted)` : ''}</span>` : '');
  const sum = P.hist ? `<p class="small" id="slop-type-sum">${quiet.length ? `Nothing caught since ${fmtDate(P.hist.since)}: ${esc(quiet.join(', '))}.` : `Every type caught something since ${fmtDate(P.hist.since)}.`} ${grow.length ? `Growing fastest (7 days, opened minus closed): ${esc(grow.join(', '))}.` : 'Nothing grew in the last 7 days.'}</p>`
    : '<p class="small mute" id="slop-type-sum">Closed findings are counted from the next full scan.</p>';
  return `<section class="card" id="slop-count-types"><h2>Open per type <span class="mute small">${plural(total, 'open finding')} · ${fresh} new at warn level</span></h2>${sum}${bars(P.rows.map(t => ({ label: t.label, value: t.open, cls: t.warn ? 'hot' : '',
    note: `${t.warn ? chip('warn', `${t.warn} warn`) : chip('ok', 'no warning')}${t.new ? ' ' + chip('needs', `${t.new} new`) : ''}${past(t)} <button class="lnk" ${goAttrs({ tab: t.tab })}>fix in ${esc(G_TAB[t.tab] ?? t.tab)}</button>` })), { id: 'slop-types', fmt: n => `${n} open` })}</section>`;
}
// RM-42 S2: By age's structure chart (guardparts.mjs structureOf: the daily's series) - functions over a cap per day, one line per cap,
// and the last day's numbers under it. It shows numbers only: nothing holds a merge by them.
const STRUCT_HELP = '<details class="lhelp" id="slop-structure-help"><summary aria-label="About this chart">?</summary><div class="small">Once a day the daily report measures every JavaScript code file: the functions over a cap (complexity 20, lines 80 of its own code, depth 4, params 6), their summed excess over the caps and the files over 1,500 code lines. A day it missed is filled from git. Numbers only: nothing holds a merge by them.</div></details>';
/** the count is named: the Tests page has a ratio of the same name over every line of the files */
const perCode = v => `${esc(v.toFixed(2))} (non-blank lines)`;
/** the card's line when there is no series to draw */
const noStructure = S => (!S ? 'No point yet: the next daily report stores one.' : S.error ? `The series could not be read: ${esc(S.error)}`
  : `Not measured: this counts the functions of JavaScript code files, and this project has none.${S.tests_per_code === null ? '' : ` Test lines per code line on ${esc(S.day)}: ${perCode(S.tests_per_code)}.`}`);
function structureCard(S) {
  const head = sub => `<h2>Structure over time <span class="mute small">${sub}</span> ${STRUCT_HELP}</h2>`;
  if (!S || S.error || S.none) return `<section class="card" id="slop-structure-card">${head('')}<p class="small mute">${noStructure(S)}</p></section>`;
  const l = S.last, files = l.files_over.length ? l.files_over.map(f => `<span class="mono">${esc(shortPath(f.file))}</span> ${int(f.lines)}`).join(', ') : 'none';
  return `<section class="card" id="slop-structure-card">${head(`functions over a cap, per day · since ${esc(S.days[0])}`)}
    ${S.days.length > 1 ? lines(S.series, { days: S.days, id: 'slop-structure', title: 'functions over a cap, per day', unit: 'functions' }) : ''}
    <p class="small sstruct" id="slop-structure-now">${esc(l.day)}: ${int(l.over_any)} of ${int(l.functions)} functions over a cap · summed excess ${int(l.excess)} · files over 1,500 code lines: ${files}${l.tests_per_code === null ? '' : ` · test lines per code line ${perCode(l.tests_per_code)}`}</p></section>`;
}
const AGE_HELP = '<details class="lhelp" id="slop-trend-help"><summary aria-label="About this chart">?</summary><div class="small">Each line climbs on the day a finding still open today was first seen. Fixed findings are not in it, so it is not the open count over time: a flat line means nothing still open is that old.</div></details>';
// slop-rules-ui S1 (RM-39): the rule table - every rule of the project, an off one too: its level built-in / here / on the PR job (a patch
// or a P- rule holds on this machine only), what overrides.json changes, its new findings in 30 days and the waivers in force. A model
// row carries the second voice's precision from the thumbs (RM-43: it was a card of its own). S2: each row's Change is the switch (data-act
// slop-rule: POST /api/guarantor with the owner's why) - on / watch / off and the level; the server writes one decision, then overrides.json.
const VOICE_SUGGEST = { BLOCK: ['ok', 'may go to BLOCK'], TREND: ['warn', 'drop to TREND'] };
const RULES_HELP = '<details class="lhelp" id="slop-rules-help"><summary aria-label="About the rule table">?</summary><div class="small">Every rule of this project, an off one too. Its level is the one its findings get; brackets name the kinds of finding with another level, and the languages in whose files it only watches. A rule that is on and fails while it runs holds the merge whatever its level; a model rule does not, a growth rule only at BLOCK. Change sets a rule here: on, watch (it reports, never holds) or off, and its level, which is then the level of every finding of the rule; each change asks your reason and is a decision. History lists those decisions per rule; Undo puts a change back, as a new decision. A rule file edited outside Norn says so on its rows until you Accept the edit. Here means this machine: a change and a project rule (P-) hold only here; the PR job runs the built-in files, or the project\'s slop-rules.json at main where it has one, another home its own copy. The precision of a model rule comes from your thumbs: at 90 % over 20 rated its row says that it may go to BLOCK, under 50 % that it should drop to TREND; the level is yours to change.</div></details>';
const RULE_STATE = { on: 'ok', watch: 'idle', off: 'parked' };
const RULE_LEVELS = ['BLOCK', 'WARN', 'TREND', 'LIST'];   // lib/slop/check.mjs LEVELS (a page module loads no node code)
// a row's Change: the other two states, then each level some finding of the rule does not have (its state kept), and from a level set here back to a file with more than one; data-from / data-was are what the row shows (stale: 409)
const ruleSet = r => { const btn = (to, label, level) => `<button class="lnk small" data-act="slop-rule" data-id="${esc(r.id)}" data-from="${esc(r.state)}" data-was="${esc(r.level)}" data-to="${esc(to)}"${level ? ` data-level="${esc(level)}"` : ''}>${esc(label)}</button>`;
  return `<details class="srule-set small"><summary>Change</summary>${['on', 'watch', 'off'].filter(s => s !== r.state).map(s => btn(s, s === 'on' ? 'switch on' : s === 'watch' ? 'watch only' : 'switch off')).join(' ')} · ${RULE_LEVELS.filter(l => RULE_LEVELS.some(x => x !== l && r.level.includes(x))).map(l => btn(r.state, l, l)).join(' ')}${r.patch.includes('level') && !RULE_LEVELS.includes(r.base) ? ' ' + btn(r.state, "the file's own levels", 'none') : ''}</details>`; };
// S3 (lib/slop/rulestore.mjs): a rule file edited by hand says so on its rows with the day (Accept: one decision with the difference); a
// row opens its history - each decision in order, who, before -> after, why - with Undo on a change (data-act slop-store, POST
// /api/slop/rules); before the first run one Record as found. F = the part's files (storeView)
const storeBtn = (label, a) => `<button class="lnk small" data-act="slop-store"${Object.entries(a).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}>${esc(label)}</button>`;
const HIST_WHAT = { found: 'as found', change: 'changed', undo: 'undone', accept: 'hand edit accepted', install: 'installed' };
const ruleEdited = (r, F) => { const e = F?.edited?.[r.id]; return e ? ` <span class="srule-edit">${chip('warn', `edited by hand${e.at ? ` ${fmtDate(e.at)}` : ''}`)} ${storeBtn('Accept', { store: 'accept', file: e.file })}</span>` : ''; };
function ruleHist(r, F) {
  const h = F?.history?.[r.id];
  if (!h?.length) return '';
  const li = e => `<li><span class="mono">${esc(e.dec)}</span> ${fmtDate(e.at)} · ${esc(e.by)} · ${esc(HIST_WHAT[e.what] ?? e.what)}${e.cite ? ` · made by <span class="mono">${esc(e.cite)}</span>` : ''}: <span class="mono">${esc(e.from)}</span> → <span class="mono">${esc(e.to)}</span>${e.why ? ` <span class="mute">${esc(e.why)}</span>` : ''}${e.undo ? ' ' + storeBtn('Undo', { store: 'undo', id: r.id, dec: e.dec }) : ''}</li>`;
  return `<details class="srule-hist small" id="slop-hist-${esc(r.id)}"><summary>History (${int(h.length)})${F.made?.[r.id] ? ` · made by ${esc(F.made[r.id])}` : ''}</summary><ol>${h.map(li).join('')}</ol></details>`;
}
// the store's line above the table: Record as found before the first run; a hand edit with no row of its own (a P- file removed)
function storeLine(rows, F) {
  if (!F) return '';
  if (!F.recorded) return `<p class="small" id="slop-store">The rule files have no history yet on this machine. ${storeBtn('Record as found', { store: 'found' })} <span class="mute">(one decision; after it a hand edit shows here)</span></p>`;
  const ids = new Set(rows.map(r => r.id)), loose = (F.notices || []).filter(n => !n.rules.some(id => ids.has(id)));
  return loose.length ? `<p class="small" id="slop-store">${loose.map(n => `${chip('warn', `${n.file} edited by hand${n.at ? ` ${fmtDate(n.at)}` : ' (removed)'}`)} ${storeBtn('Accept', { store: 'accept', file: n.file })}`).join(' ')}</p>` : '';
}
const thumbs = p => (p.precision === null ? '<span class="mute">none rated</span>' : `${int(Math.round(p.precision * 100))} % <span class="mute small">(${int(p.up)} of ${int(p.rated)})</span>${p.suggest ? ' ' + chip(...VOICE_SUGGEST[p.suggest]) : ''}`);
function rulesTable(rows = [], F = null) {
  if (!rows.length) return '';
  const own = rows.filter(r => r.source === 'project').length, patched = rows.filter(r => r.patch.length).length;
  const row = r => `<tr id="slop-rule-${esc(r.id)}"${r.patch.length ? ' class="patched"' : ''}><td><b class="mono">${esc(r.id)}</b> ${esc(r.title)} <span class="small mute">${esc(r.kind)} · ${esc(r.source)}</span></td>
    <td>${chip(RULE_STATE[r.state], r.here)}${r.levels === r.here ? '' : ` <span class="small">${esc(r.levels)}</span>`}${r.patch.length ? ' ' + chip('warn', `patch: ${r.patch.join(', ')}`) : ''}${ruleEdited(r, F)}${ruleSet(r)}${ruleHist(r, F)}</td>
    <td class="small">${int(r.found)} new in 30 d${r.waivers ? ` · ${plural(r.waivers, 'waiver')}` : ''}${r.precision ? ` · ${thumbs(r.precision)}` : ''}</td></tr>`;
  return `<h3>The rules <span class="mute small">${plural(rows.length, 'rule')} · ${int(rows.length - own)} built-in, ${int(own)} project · ${int(patched)} patched</span> ${RULES_HELP}</h3>${storeLine(rows, F)}<div class="tablecard"><table id="slop-ruletable" class="srules"><thead><tr><th>Rule</th><th>Level</th><th>30 days</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`;
}
// NORN-DASH-1123 item 8: the Linters section of the Rules view (lib/slop/linters.mjs) - per tool its pinned version, lock and the rules that
// run it, its own rules by level ('*' = every other rule), the open findings per rule and the could-not-run findings with their why
const LINT_LV = { BLOCK: 'bad', WARN: 'warn', TREND: 'idle', LIST: 'idle', shadow: 'idle' };
const lintNames = xs => xs.map(x => (x === '*' ? '<i>every other rule (*)</i>' : `<span class="mono">${esc(x)}</span>`)).join(' ');
function lintersCard(L, px) {
  if (!L?.tools?.length) return '';
  const tool = t => `<li class="lint-tool" id="slop-lint-${esc(t.tool)}"><div><b>${esc(t.tool)} ${esc(t.version ?? 'not pinned')}</b> <span class="small mute">(tools/${esc(t.set)}${t.lock ? `, lock ${esc(t.lock.slice(0, 8))}` : ''} · ${t.rules.length === 1 ? 'rule' : 'rules'} ${esc(t.rules.join(', ') || 'none')})</span>
    <span class="small">${chip(t.open.n ? 'warn' : 'ok', `${int(t.open.n)} open`)} ${chip(t.could_not_run.length ? 'bad' : 'ok', `could not run: ${int(t.could_not_run.length)}`)}</span></div>
    <dl class="lint-levels small">${Object.entries(t.levels).filter(([, xs]) => xs.length).map(([lv, xs]) => `<dt>${chip(LINT_LV[lv], lv)}</dt><dd>${lintNames(xs)} <span class="mute">(${int(xs.length)})</span></dd>`).join('')}</dl>
    ${t.open.n ? `<div class="small">${Object.entries(t.open.by).map(([r, n]) => `<span class="mono">${esc(r)}</span> × ${int(n)}`).join(' · ')}</div>` : ''}
    ${t.could_not_run.length ? `<ul class="small lint-cnr">${t.could_not_run.map(c => `<li>${chip('bad', 'could not run')} <span class="mono">${esc(c.rule)}</span>${c.branch ? ` on ${esc(c.branch)}` : ''}: ${proseLine(c.why, px)}</li>`).join('')}</ul>` : ''}</li>`;
  return `<section class="card" id="slop-linters"><h2>Linters <span class="mute small">the pinned tools the rules run, by level</span></h2><ul class="lint-tools">${L.tools.map(tool).join('')}</ul></section>`;
}
// slop-meter S1: the gauge above the views (m = the server's meterView: the last daily report's meter) - the bands as segments, the
// needle at the score, the number, the band word, the 7-day change; it opens the drawer: the group bars worst first, 30 days of the
// total, the 10 worst offenders (each opens its file at the line in Docs). No sub-view of its own, no counter row.
function meterGauge(m) {
  if (!m) return '';
  const n = Math.round(m.score), d = Number.isFinite(m.delta) ? Math.round(m.delta) : 0, turn = d ? `${d > 0 ? '↑' : '↓'}${int(Math.abs(d))}` : '';
  const bands = m.bands || [], seg = bands.map(([lo], i) => `<i class="smseg smseg-${i}" style="width:${(i + 1 < bands.length ? bands[i + 1][0] : 100) - lo}%"></i>`).join('');
  const groups = bars(Object.entries(m.groups || {}).sort((a, b) => b[1] - a[1]).map(([g, s]) => ({ label: g, value: Math.round(s), cls: s >= 60 ? 'hot' : '' })), { id: 'slop-meter-groups', max: 100 });
  const trend = (m.trend || []).length > 1 ? lines([{ key: 'meter', label: 'slop meter', points: m.trend.map(p => ({ x: p.day, y: p.score })) }], { days: m.trend.map(p => p.day), id: 'slop-meter-trend', title: 'the slop meter, 30 days', unit: 'score' }) : '';
  const top = (m.top || []).map(o => `<li><button class="lnk mono" data-ins="${esc(`path:${o.abs}`)}"${o.line ? ` data-line="${esc(o.line)}"` : ''} title="${esc(o.file)}">${esc(shortPath(o.file))}${o.line ? ':' + esc(o.line) : ''}</button> <span class="small">${esc(o.what)}</span> <span class="small mute">${esc(o.signal)} · ${esc(o.pts)}</span></li>`).join('');
  return `<details class="smeter" id="slop-meter"><summary aria-label="${esc(`slop meter ${n} of 100, ${m.band}${d ? `, ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} in 7 days` : ''}`)}"><b class="mono smnum">${int(n)}</b> <b class="smband">${esc(m.band)}</b>${turn ? ` <span class="smturn ${d > 0 ? 'up' : 'down'}">${turn}</span>` : ''}
    <span class="smbar" aria-hidden="true">${seg}<u style="left:${Math.max(0, Math.min(100, m.score))}%"></u></span></summary>
    <div class="smdrawer">${groups}${trend}${top ? `<ol class="smtop" id="slop-meter-top">${top}</ol>` : ''}</div></details>`;
}
// RM-a-65: the top refactoring targets `norn code targets` stored (guardOf's targets part: T.list, already cut to TARGET_LIMITS.page);
// each copies as the brief a lane runs (the copy-path act, pages/inbox-acts.mjs). It proposes; nothing here edits. Nothing stored: no card.
function targetsCard(T) {
  if (!T?.list?.length) return '';
  const row = t => `<li class="tgt"><div class="tgthead"><b>${esc(t.title)}</b> <button class="ghost" data-act="copy-path" data-copy="${esc(t.text)}" aria-label="Copy as brief" title="Copy as brief">⧉</button></div>
    <div class="small mute">${chip('idle', t.kind)} fix first ${t.rank === null || t.rank === undefined ? 'n/a' : esc(t.rank)} · Scope: <span class="mono">${esc(t.scope.join(', '))}</span></div></li>`;
  return `<section class="card" id="slop-targets"><h2>Refactor targets <span class="mute small">ranked by fix first, from <span class="mono">norn code targets</span> of ${fmtDate(T.at)} at ${esc(T.stamp?.graph ?? 'n/a')}${T.rank_na ? ` · fix first n/a: ${esc(T.rank_na)}` : ''}${T.older ? ' · older than the code index, so lines may have moved: run it again' : ''}</span></h2><ol class="tgts">${T.list.map(row).join('')}</ol></section>`;
}
// META-UX-BUILD S2: the sub-view pattern (subviews.mjs): To fix / Per type / Rules / By age, the chosen part; the lead holds only what
// is acted on (the errors, Fix all, the sent line, the fixer's cards). d = the summary (guardparts.mjs) + d[d.sub] once its part is here.
// META-UX-BUILD S5 (DIR-64): the tab is Slop (the route /api/guard stays). ui-spend-slop: no banner, no counter row, no footer.
export function slopPage(d, ctx) {
  const px = pageProse(ctx, d.project), fresh = d.new || 0, total = d.total ?? 0, labels = d.labels || {}, K = d.kinds || {};
  const offer = d.offer ?? (K.ready ?? 0) + (K.drafts ?? 0) + (K.call ?? 0), sentL = d.sent || [];
  const fixBtn = offer ? `<button class="primary" data-act="fixall-open" id="slop-fixall">Fix all (${int(d.fixable ?? 0)})</button>` : '';
  // findings already sent (an active Fix all directive): said here, so a Send is not lost when the tab is left; Fix all leaves them out
  const sentLine = sentL.length ? `<div class="small" id="slop-sent">${sentL.map(fixerWords).join(' · ')}. The engine starts the fixer by code; its card is where you apply. ${offer ? 'Fix all offers only the rest.' : 'Nothing else to send.'}</div>` : '';
  const cards = fxSection((d.fixcards || []).map(c => [c, d.project, px]), 'slop-fixcards', 'card');
  const P = d[d.sub];
  const body = !P ? '' : d.sub === 'fix' ? `<div id="slop-rows">${slopFix(P, d, labels, px)}</div>${targetsCard(d.targets)}`
    : d.sub === 'types' ? slopTypes(P, total, fresh)
    : d.sub === 'rules' ? `<section class="card" id="slop-ledger-card"><h2>The rule ledger <span class="mute small">every must / never rule by how it is enforced</span></h2>${P.ledger ? `${stack([['prose', 'prose only'], ['repeated', 'repeated'], ['enforced', 'enforced'], ['retired', 'retired']].map(([key, label]) => ({ key: 'rl-' + key, label, value: P.ledger[key] ?? 0 })), { id: 'slop-ledger' })}
    <div class="small">${chip(P.ledger.prose ? 'warn' : 'ok', `${P.ledger.prose ?? 0} prose only`)} rules that no hook, test or gate enforces · <button class="lnk" id="slop-docs-rules" ${goAttrs({ tab: 'docs', sub: 'rules' })}>every rule (Docs › Rules)</button> · <button class="lnk" ${goAttrs({ tab: 'context', sub: 'checks' })}>the file checks, audits and said-again cards (Context › checks)</button></div>` : '<p class="small mute">The rule ledger is not scanned yet.</p>'}
    ${rulesTable(P.table, P.files)}<h3>Open rule findings <span class="mute small">${int(P.n)}</span></h3><ol class="glist" id="slop-rule-rows">${P.rows.map(r => guardRow(r, labels, px)).join('') || `<li class="mute">${chip('ok', 'all clear')} no rule finding open</li>`}</ol>${subMore(P.rows.length, P.n)}</section>${lintersCard(P.linters, px)}`
    : `<section class="card" id="slop-trend-card"><h2>Open findings by age <span class="mute small">the findings open now, per type, counted from the day each was first seen · last ${int(P.trend?.days?.length ?? 30)} days</span> ${AGE_HELP}</h2>
    ${P.trend?.series?.length ? lines(P.trend.series, { days: P.trend.days, id: 'slop-trend', title: 'findings open now, by the day first seen', unit: 'findings' }) : '<p class="small mute">No open finding.</p>'}</section>${structureCard(P.structure)}`;
  if (d.sheet) return fixAll(ctx.project, d.sheet, d.sheet_sent, d.sheet_sel);
  const act = fixBtn || sentLine ? `<div class="slop-act" id="slop-act">${fixBtn}${sentLine}</div>` : '';
  return subviewPage('slop', { title: 'Slop', lead: `${meterGauge(d.meter)}${(d.errors || []).length ? `<div class="small mute" id="slop-errors">${d.errors.map(esc).join(' · ')}</div>` : ''}${act}${cards}`, views: GUARD_SUBS.map(([k, label]) => [k, label, d.counts?.[k]]), active: d.sub, body, loading: d.parts_loading || !P });
}
