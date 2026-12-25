// The Context page (moved from ui.mjs, ui-context-docs): what every session loads before any work and what it costs - the summary
// numbers once under the view switch, Per role / Per file / Growth / Check-ins per day, and the checks page one link away
// (sub=checks: findings, text to tighten, lint hints, repeats, audits, memory; the rules themselves are Docs > Rules). Every file name opens the Docs reader. ui.mjs keeps the dispatch line.
// The shared steering-file cells (load words and chips, ~tokens, the memory gauge) live here; pages/docs.mjs imports them. The audit
// and enforce cards and the severity chips are cards.mjs's (the Inbox shows the same cards).
import { esc, fin, dash, int, plural, chip, fmtTime, goAttrs, filterChips } from '../cells.mjs';
import { bars, stack, nornChart } from '../widgets.mjs';
import { SUB_CAP, subviewPage, subMore } from '../subviews.mjs';
import { CONTEXT_SUBS, contextNumbers, standingRows, perDay, listedFiles, worstFiles, measuredRows, pctOf, switchDrops } from '../insparts.mjs';
import { ROLE_LABEL } from '../docparts.mjs';
import { alsoOpened, loadWord, dayScope, HINT_WORDS, TIGHTEN_WORDS } from '../../lib/instrwords.mjs';
import { SEV_CHIP, auditCard, enforceCard, baseName } from '../cards.mjs';
import { diffBlock } from '../diffview.mjs';
import { pageProse, proseLine } from '../prose.mjs';

// META-INSTRUCTIONS R1: every file that steers the agents - load class, ~size, what it cost today, drift, read-only hints; a row
// opens the file rendered.
export const INS_CHIP = { session: 'warn', checkin: 'claude', chat: 'claude', role: 'prov', 'on-read': 'claude', 'on-demand': 'idle', source: 'idle' };
const DRIFT_CHIP = { ok: 'ok', missing: 'bad', drift: 'bad', unmanaged: 'bad', stale: 'warn', adoptable: 'idle', same: 'idle' };
/** the scope of a day's figure as the line under it ('' = none to name) */
export const scopeLine = s => (s ? `<div class="small mute">${esc(s.trim())}</div>` : '');
export const tk = n => (!fin(n) ? '-' : n >= 1000 ? `~${(n / 1000).toFixed(1)}k` : `~${n}`);
// META-UX-BUILD S1: a rebuild in the worker (or the first scan) shows a chip, never a blank page; a part not here yet says so
// each part's title names its id (no-shim S3c); the checks page waits on these
const INS_TITLE = { findings: 'Findings', suggest: 'Suggestions', hints: 'Hints', repeats: 'Repeats' };
const insWait = k => `<div class="tablecard" id="ins-wait-${k}"><h3>${INS_TITLE[k]}</h3><p class="small mute inspart">loading ...</p></div>`;
function insRefreshing(d, now) {
  if (d.pending) return `<div class="card" id="ins-refreshing">${chip('run', 'refreshing')} <b>The first scan of ${esc(d.project ?? 'this project')} is running</b> in the background
    <div class="small mute">Every steering file is read once (a big project: under a minute); this page fills in when it lands. Other tabs answer meanwhile.</div></div>`;
  return `${d.refreshing ? `<div class="small" id="ins-refreshing" style="margin:0 0 6px">${chip('run', 'refreshing')} <span class="mute">the scan runs in the background; shown: the view of ${esc(fmtTime(d.at, now))}</span></div>` : ''}${d.error ? `<div class="small" style="margin:0 0 6px">${chip('bad', 'scan failed')} <span class="mute">${esc(d.error)}</span></div>` : ''}`;
}
const insMore = (shown, n, where) => (n > shown ? `<p class="small mute" style="padding:0 12px">showing ${int(shown)} of ${int(n)}${where ? ` · ${where}` : ''}</p>` : '');
// META-UX-BUILD S4 (REPORT s.2): Context = what a session loads before any work and what it costs. The sub-view pattern: the 4 numbers
// ONCE under the view switch (each marked low / medium / high), then Per role (what one session loads + the ONE standing table) / Per
// file (the files and their map in one view) / Growth / Check-ins per day. Reading is in the Docs reader (every file name lands
// there); the checks page (`sub=checks`, no fifth sub-view) is reached from Slop › Rules.
export function context(d, ctx) {
  const now = ctx.now ?? Date.now();
  if (d.pending || (d.error && !d.at)) return `${insRefreshing(d, now)}`;
  if (d.sub === 'checks') return `${insRefreshing(d, now)}${ctxChecks(d, pageProse(ctx))}`;
  const none = w => `<p class="small mute">${esc(w)}</p>`;
  const body = d.sub === 'file' ? ctxFile(d, now) : d.sub === 'growth' ? insTrend(d.measured) || none('no measured session in the last 30 days')
    : d.sub === 'checkins' ? insCheckins(d.checkins) || none('no check-in recorded yet') : `${insLoads(d)}${ctxRoles(d)}${ctxUnused(d)}`;
  return subviewPage('context', { title: 'Context', lead: insRefreshing(d, now), numbers: contextNumbers(d), views: CONTEXT_SUBS.map(([k, label]) => [k, label, k === 'file' ? d.counts?.files : undefined]), active: d.sub, body: d.parts_loading && d.sub !== 'role' ? '' : body, loading: d.parts_loading && d.sub !== 'role' });   // Per role paints at once; only its items wait
}
// Per file (UI redesign 2026-11-20: Files and the file map are ONE view): the files to look at first, then one card - the map's groups
// as filter chips, the chosen group's blocks (each named, sized by tokens per day; a tap opens the file in Docs) and the same
// files in the table under them. The skills list and the MCP servers join "every run" as measured rows: no file, so no link.
// The chosen group lives here (one per page): pages/context-acts.mjs flips it, a stream repaint keeps it.
export const ctxView = { show: 'all' };
// the three homes of PLAN-HOMES s.2 (every run, in a folder, on demand) name the groups; per role sits between the first two
export const FILE_SHOWS = [['session', 'every run'], ['role', 'per role'], ['on-read', 'in a folder'], ['on-demand', 'on demand'], ['top', 'most tokens per day'], ['all', 'all']];
// a file some roles start without (the memory index, where a role's memory is off) is no file of every run
const loadGroup = r => (r.some_roles ? 'role' : r.load);
const SHOW_LOADS = { session: ['session'], role: ['checkin', 'chat', 'role'], 'on-read': ['on-read'], 'on-demand': ['on-demand'] };
const MAP_STATE = { fresh: 'fresh', stale: 'stale paragraphs', conflict: 'conflict (two files say it)', 'generated-stale': 'generated, out of sync' };
const TOP_N = 10;
const stOf = r => (MAP_STATE[r.map_state] ? r.map_state : 'fresh');
/** the files of one group: a load class, the most tokens per day (the TOP_N that cost anything), or all; most tokens per day first */
export function filesOf(rows, show) {
  const xs = listedFiles(rows).sort((a, b) => perDay(b) - perDay(a) || (b.tokens ?? 0) - (a.tokens ?? 0));
  return show === 'top' ? xs.filter(r => perDay(r) > 0).slice(0, TOP_N) : SHOW_LOADS[show] ? xs.filter(r => SHOW_LOADS[show].includes(loadGroup(r))) : xs;
}
// a file's cost in words: the size a session loads, its loads and its tokens a day (what the runs loaded: no product of the first two when
// the file changed in the 7 days, or a run loads it in more than one form); nothing counts its loads (null): how often a run opened it, or not measured
const costWords = r => (fin(r.loads_day) ? `${tk(r.standing_tokens ?? r.tokens)} tokens · ${r.loads_day} loads/day${dayScope(r)} · ${tk(perDay(r))} / day` : `${tk(r.tokens)} tokens · ${r.load === 'on-demand' ? `opened ${int(r.reads || 0)}x in 30 d` : 'loads not measured'}`);
const NO_COST = r => (r.load === 'on-demand' && r.reads ? `opened ${int(r.reads)}x` : r.load === 'on-read' && !fin(r.loads_day) ? 'not measured' : null);
// one group's blocks: sized by tokens per day; a group with no such figure by size, and its line says why: on demand how often a run opened
// one, a file whose loads nothing counts not measured
function fmGroup(name, xs) {
  const live = xs.filter(r => r.exists);
  if (!live.length) return '';
  const sum = live.reduce((n, r) => n + perDay(r), 0), tsum = live.reduce((n, r) => n + (r.tokens ?? 0), 0) || 1, reads = live.reduce((n, r) => n + (r.reads || 0), 0);
  const cost = sum > 0 ? `${tk(sum)} tokens / day` : live.every(r => r.load === 'on-demand') ? `opened ${int(reads)}x in 30 d` : live.some(r => !fin(r.loads_day)) ? 'loads not measured' : '0 tokens / day';
  const blk = r => `<button class="fmblk st-${esc(stOf(r))}" data-ins="${esc(r.id)}" style="flex-basis:${(100 * (sum > 0 ? perDay(r) / sum : (r.tokens ?? 0) / tsum)).toFixed(2)}%" title="${esc(`${r.name} · ${costWords(r)} · ${MAP_STATE[stOf(r)]}${r.findings ? ` · ${plural(r.findings, 'finding')}` : ''}`)}">${esc(r.name)}</button>`;
  return `<div class="fmgroup"><div class="small">${name ? `<b>${esc(name)}</b> ` : ''}<span class="mute">${plural(live.length, 'file')} · ${cost}</span></div><div class="fmblocks">${live.map(blk).join('')}</div></div>`;
}
const MEASURED_ROLES = { chat: 'chat', checkin: 'check-ins', worker: 'workers', merge: 'merge runs' };
const mblkOf = all => m => { const tag = m.ins ? 'button' : 'span';
  return `<${tag} class="fmblk st-measured"${m.ins ? ` data-ins="${esc(m.ins)}"` : ''} style="flex-basis:${(100 * m.tokens / all.reduce((n, x) => n + x.tokens, 0)).toFixed(2)}%" title="${esc(`${m.name} · ${tk(m.tokens)} tokens per session · ${m.roles.map(r => MEASURED_ROLES[r] ?? r).join(', ')}`)}">${esc(m.name)}</${tag}>`; };
// the instruction files of folders above that runs started with (docparts filesAbove): no row of the scan, so measured like the skills list; the reader opens one by its path
const aboveRows = d => (d.above || []).map(x => { const at = x.path.split('/'); return { name: `${at.at(-1)} from ${at.at(-2)}, a folder above`, tokens: x.tokens, roles: x.got, ins: `path:${x.path}` }; });
function ctxFile(d, now) {
  const show = FILE_SHOWS.some(([k]) => k === ctxView.show) ? ctxView.show : 'all', all = filesOf(d.rows, 'all'), xs = filesOf(d.rows, show), shown = xs.slice(0, d.limit || SUB_CAP);
  const worst = worstFiles(all, d.stale_days), hot = new Set(worst.map(x => x.r.id)), started = [...aboveRows(d), ...measuredRows(d.measured)], meas = show === 'session' || show === 'all' ? started : [];
  const chips = filterChips('Files', FILE_SHOWS.map(([k, text]) => ({ act: 'ctx-show', data: { show: k }, text, n: filesOf(d.rows, k).length + (k === 'session' || k === 'all' ? started.length : 0), on: k === show })), 'ctxshow');
  const map = show === 'all' ? [['every run', 'session'], ['per role', 'role'], ['in a folder', 'on-read'], ['on demand', 'on-demand']].map(([n, k]) => fmGroup(n, filesOf(d.rows, k))).join('') : fmGroup('', xs);
  const mblk = meas.length ? `<div class="fmgroup"><div class="small"><b>measured</b> <span class="mute">skills${d.above?.length ? ', MCP servers and the files of folders above' : ' and MCP servers'}, per session</span></div><div class="fmblocks">${meas.map(mblkOf(meas)).join('')}</div></div>` : '';
  const n = k => all.filter(r => r.exists && stOf(r) === k).length;
  const legend = `<div class="stklegend small">${Object.entries(MAP_STATE).map(([k, w]) => `<span><i class="stkdot st-${k}"></i>${esc(w)} <b>${int(n(k))}</b></span>`).join('')}</div>`;
  const help = `<details class="lhelp"><summary aria-label="How these sizes are counted">?</summary><div class="small">${esc(d.method ?? '')}. Per day = a 7th of the tokens the runs of the last 7 days loaded, or size x loads per day for a file their requests do not show. What a run opens by itself is in no figure per day. Today = size x the sessions that loaded it today. An on-demand file loads only when a run opens it, a file in a folder when a run first reads there: neither has a figure for today. Measured = the skills list and MCP servers in the newest first request of each role, and the files of folders above that its runs started with.</div></details>`;
  const rows = shown.map(r => `<tr id="ins-row-${esc(r.id)}"${hot.has(r.id) ? ' class="ins-hot"' : ''}>
    <td><button class="lnk" data-ins="${esc(r.id)}"${r.exists ? '' : ' disabled'}>${esc(r.name)}</button>${r.exists || r.generated ? '' : ` ${chip('bad', 'missing')}`}${r.generated ? ` ${chip(DRIFT_CHIP[r.drift] ?? 'idle', `generated · ${r.drift || '?'}`)}` : ''}${r.stale ? ` ${chip('warn', `${r.stale} stale`)}` : ''}${r.findings ? ` ${chip('warn', `${r.findings} finding${r.findings > 1 ? 's' : ''}`)}` : ''}${insRuleChips(r.rules)}<div class="inspath mute">${esc(r.path)}</div></td>
    <td>${chip(INS_CHIP[r.load] ?? 'idle', loadWord(r))}${alsoOpened(r) ? `<div class="small mute">${esc(alsoOpened(r))}</div>` : ''}</td><td class="num">${tk(r.tokens)}</td><td class="num">${perDay(r) ? tk(perDay(r)) + scopeLine(dayScope(r)) : NO_COST(r) ? `<span class="small mute">${NO_COST(r)}</span>` : dash}</td>
    <td class="num insopt">${r.cost_today ? `${tk(r.cost_today)}${r.via ? ' <span class="mute small">via</span>' : ''}<div class="small mute">${int(r.loads_today)} load(s)</div>` : dash}</td>
    <td class="insopt">${r.changed ? `${esc(fmtTime(r.changed, now))} <span class="small mute">${esc(r.changed_by)}</span>` : dash}</td></tr>`).join('');
  const mrows = meas.map(m => `<tr class="ctxmeas"><td>${m.ins ? `<button class="lnk" data-ins="${esc(m.ins)}">${esc(m.name)}</button>` : esc(m.name)}<div class="inspath mute">${esc(m.roles.map(r => MEASURED_ROLES[r] ?? r).join(', '))}</div></td><td>${chip('idle', 'measured')}</td><td class="num">${tk(m.tokens)}</td><td class="num">${dash}</td><td class="num insopt">${dash}</td><td class="insopt">${dash}</td></tr>`).join('');
  return `${ctxWorst(worst)}
   <div class="tablecard" id="ins-files"><div class="ctxfhead">${chips}${help}</div>
   <div class="ctxmap" id="ins-filemap">${legend}${map}${mblk}</div>
   <div class="inswrap"><table class="instab" id="ins-table"><thead><tr><th>file</th><th>loaded</th><th>size</th><th>per day</th><th class="insopt">today</th><th class="insopt">changed</th></tr></thead><tbody>${rows + mrows || `<tr><td colspan="6" class="mute">no files in this group</td></tr>`}</tbody></table></div>${subMore(shown.length, xs.length)}</div>`;
}
// the worst offenders: the few files to look at first - what each costs a day and what to do about it, the worst problem first; what a check
// found is listed on the checks page, one tap away
function ctxWorst(worst) {
  if (!worst.length) return `<div class="card" id="ins-worst">${chip('ok', 'all clear')} <b>No file needs attention.</b></div>`;
  const li = worst.map(({ r, adv, day }, i) => `<li class="insworst"><div class="insworsthead"><span class="insrank">${i + 1}</span> <button class="lnk" data-ins="${esc(r.id)}"${r.exists ? '' : ' disabled'}><b>${esc(r.name)}</b></button>
    <span class="small mute">${day ? `${tk(day)} tokens / day${dayScope(r)}` : `${tk(r.tokens)} tokens`} · ${esc([loadWord(r), alsoOpened(r)].filter(Boolean).join('; '))}</span></div>
    <ul class="insadv">${adv.map(a => `<li>${chip(a.sev, a.sev === 'bad' ? 'fix' : a.sev === 'warn' ? 'improve' : 'minor')} ${esc(a.text)}${a.checks ? ' <button class="lnk" data-act="sub" data-sub="checks">in the checks</button>' : ''}</li>`).join('')}</ul></li>`).join('');
  return `<div class="tablecard" id="ins-worst"><h3>Look at these first</h3><ol class="insworstlist">${li}</ol></div>`;
}
// Per role: ONE standing table (META-UX-BUILD S4: "Standing context (measured)" + "Standing context per role" were two views of it) -
// each measured role (median per session, last 7 days) with the steering files' estimate per launch profile of that role beneath it.
// context-breakdown S3: + the never-called tokens per run (share of turn 1) and their $ per week (the role's never, ctxitems roleItems)
const usd = v => `$${(v ?? 0).toFixed(2)}`;
const neverCells = n => (n?.runs ? `<td class="num">${tk(n.never_tokens)} <span class="small mute">${esc(pctOf(n.share, 1))}</span></td><td class="num">${usd(n.usd_week)}</td>` : `<td class="num">${dash}</td><td class="num">${dash}</td>`);
function ctxRoles(d) {
  const m = d.measured, lab = k => esc(String(k).replace(/^(\w+)/, w => ROLE_LABEL[w] ?? w));
  const reads = n => (n >= 1e6 ? `~${(n / 1e6).toFixed(1)}M` : tk(n));
  // the estimates of a role: one profile inline, its label under its tokens (the row's runs are of every profile of the 7 days); several =
  // their range, each profile (label, sessions today, ~tokens) one tap away
  const est = ps => {
    if (!ps.length) return `<td class="num">${dash}</td><td class="num">${dash}</td>`;
    const ts = ps.map(p => p.tokens), lo = Math.min(...ts), hi = Math.max(...ts), n = ps.reduce((k, p) => k + p.sessions, 0);
    if (ps.length === 1) return `<td class="num">${int(n)}</td><td class="num">${tk(hi)}<div class="small mute">${esc(ps[0].label)}</div></td>`;
    return `<td class="num">${int(n)}</td><td class="num"><details class="ctxprofs"><summary>${lo === hi ? tk(hi) : `${tk(lo)}-${tk(hi).slice(1)}`} <span class="small mute">${int(ps.length)} profiles</span></summary>
      <ul class="small">${ps.map(p => `<li>${esc(p.label)} · ${int(p.sessions)} today · ${tk(p.tokens)}</li>`).join('')}</ul></details></td>`;
  };
  const rows = standingRows(m, d.standing).map(r => {
    const x = r.measured;
    const nosplit = x && x.split === 'none' && x.family !== 'claude' ? `<div class="small mute ctxnosplit">turn 1 only: no split (${esc(x.family)} records no first request)</div>` : '';
    return `<tr class="ctxrole"><td><b>${lab(r.key)}</b>${nosplit}</td>${x ? `<td class="num">${int(x.runs)}</td><td class="num"><b>${tk(x.median_turn1)}</b></td><td class="num insopt">${tk(x.median_create1)}</td><td class="num insopt">${x.median_turns ?? dash}</td><td class="num">${reads(x.cache_read)}</td>` : `<td class="num">${dash}</td><td class="num mute small">not measured</td><td class="insopt"></td><td class="insopt"></td><td class="num">${dash}</td>`}${neverCells(x?.never)}${est(r.profiles)}</tr>`;
  }).join('');
  return `<div class="tablecard" id="ctx-standing"><h3>Standing context per role <span class="mute small">measured: what one session loads before any work, re-read every turn, median per session, last ${int(m?.window_days ?? 7)} days · never called: the tokens per run of the items no run called and their $ per week at API list prices (the card below) · from files: the steering files' estimate per launch profile, today (tap a range for each profile)</span></h3>
   <div class="inswrap"><table class="instab" id="ctx-roles"><thead><tr><th>role</th><th>runs</th><th>turn 1</th><th class="insopt">cache create</th><th class="insopt">turns</th><th>cache reads</th><th>never called / run</th><th>$ / week</th><th>sessions today</th><th>~tokens from files</th></tr></thead><tbody>${rows || `<tr><td colspan="10">${dash}</td></tr>`}</tbody></table></div>
   ${m?.method ? `<div class="small mute" style="padding:6px 12px;overflow-wrap:anywhere">${esc(m.method)}</div>` : ''}</div>`;
}
// the checks page (one link from Context, not a sub-view): what the free checks found in the files a session loads
// px: the page's prose keys - a finding's why and fix, an audit card's why go through the inline renderer (readable-text S6)
function ctxChecks(d, px) {
  const wait = k => d.parts_loading && d[k] === undefined;
  return `<div class="small" id="ctx-checks-head"><button class="lnk" data-act="sub" data-sub="role">‹ Context</button> · <b>The checks</b> <span class="mute">of the files a session loads; tap a file to read it in Docs</span></div>
   ${insManaged(d.managed)}
   ${wait('findings') ? insWait('findings') : insFindings(d, px)}
   ${wait('suggest') ? insWait('suggest') : insKinds('suggest', 'text to shorten or delete, the most tokens saved first; nothing is edited before you apply it', d.suggest, d.suggest_n, TIGHTEN_WORDS, x => x.class, insTighten(px), 'norn instructions suggest prints them all')}
   ${wait('hints') ? insWait('hints') : insKinds('hints', 'what the lint found in the text, read-only', d.hints, d.hints_n, HINT_WORDS, x => x.kind, h => `${insAt(h.places[0])} ${proseLine(h.text, px)}`, 'norn instructions prints them all')}
   ${wait('repeats') ? insWait('repeats') : insRepeats(d.repeats)}
   ${insAudits(d.audits, px)}
   ${insMemory(d.memory_map)}
`;
}
// one list of the scan under its kinds: each kind once with its count, its rows behind it
const insAt = p => (p ? `<button class="lnk" ${goAttrs({ tab: 'docs', ins: `path:${p.file}`, line: p.line })}>${esc(`${baseName(p.file)}${p.line ? `:${p.line}` : ''}`)}</button>` : '');
function insKinds(part, sub, xs = [], n = xs.length, words, kindOf, row, rest) {
  const by = new Map(); for (const x of xs) by.set(kindOf(x), [...(by.get(kindOf(x)) ?? []), x]);
  const li = [...by].map(([k, ys]) => `<li><details class="insgroup"><summary><b>${int(ys.length)}</b> × ${esc(words[k] ?? k)}</summary><ul>${ys.map(y => `<li class="insfind">${row(y)}</li>`).join('')}</ul></details></li>`).join('');
  return `<div class="tablecard" id="ins-${part}-card"><h3>${INS_TITLE[part]} <span class="mute small">${int(n)} · ${sub}</span></h3>${li ? `<ul>${li}</ul>` : '<p class="mute" style="padding:0 12px">none</p>'}${insMore(xs.length, n, rest)}</div>`;
}
// a tightening candidate: where, what it saves a day, why, what to do; its ready patch and the command that applies it
const insTighten = px => x => `${insAt(x.places[0])} <span class="small mute">${x.saved_per_day ? `~${int(x.saved_per_day)} tokens / day · ` : ''}${esc(x.id)}</span> ${proseLine(x.why, px)}${x.head ? `<div class="small mute">"${esc(x.head)}"</div>` : ''}<div class="small">fix: <i>${proseLine(x.action, px)}</i></div>${x.patch
  ? `<div class="small">apply: ${proseLine(`\`norn instructions apply ${x.id}${x.owner_file ? ' --as owner' : ''}\``, px)}</div>${diffBlock({ patch: x.patch }, { title: baseName(x.places[0]?.file) })}` : ''}`;
// the rule chips on a file row (rowCounts: a rule counts on every row it sits in)
function insRuleChips(c) {
  if (!c?.total) return '';
  return ` ${chip('idle', `${c.total} rule${c.total > 1 ? 's' : ''}`)}${c.prose ? ` ${chip('warn', `${c.prose} prose only`)}` : ''}${c.repeated ? ` ${chip('bad', `${c.repeated} repeated`)}` : ''}${c.enforced ? ` ${chip('ok', `${c.enforced} enforced`)}` : ''}`;
}
const AUD_OUT = { done: 'ok', crash: 'bad', stopped: 'warn', limit: 'warn', auth: 'warn' };
function insAudits(a, px) {
  if (!a) return '';
  const runs = a.runs.map(r => `<tr><td class="id">${esc(r.id)}</td><td class="small">${esc(fmtTime(r.created))}</td><td>${chip(r.state === 'running' ? 'run' : AUD_OUT[r.outcome] ?? 'idle', r.state === 'running' ? 'running' : r.outcome ?? r.state)}</td>
    <td class="num">${int(r.accepted + r.declined + r.open)}</td><td class="num">${int(r.accepted)}</td><td class="num">${int(r.declined)}</td><td class="num">${int(r.open)}</td>
    <td class="small">${r.watch.length ? r.watch.map(w => (w.alarms.length ? chip('bad', `${w.alarms.length} alarm(s)`) : chip(w.done ? 'ok' : 'idle', `${w.seen} of ${w.of} runs ${w.done ? 'clean' : 'watched'}`))).join(' ') : dash}</td></tr>`).join('');
  const trig = a.triggers.map(t => `<li>${chip(t.key === 'never' ? 'idle' : 'warn', t.key)} ${esc(t.why)}</li>`).join('');
  return `<div class="tablecard" id="ins-audits"><h3>Audits <span class="mute small">the vendor prompt audit (/doctor prompt-audit), read-only · one card per proposed hunk · ${esc(a.rule.why)}</span></h3>
   <div style="padding:0 12px"><div class="small"><b>Triggers now</b> ${a.triggers.length ? `<span class="mute">(${a.rule.mode === 'auto' ? 'they may start an audit' : 'manual: start it with'} <span class="mono">${esc(a.command)}</span>)</span>` : '<span class="mute">none: no event calls for an audit</span>'}</div>${trig ? `<ul class="small" id="ins-audit-triggers">${trig}</ul>` : ''}</div>
   <div class="inswrap"><table class="instab" id="ins-audit-runs"><thead><tr><th>run</th><th>started</th><th>outcome</th><th>hunks</th><th>accepted</th><th>declined</th><th>open</th><th>watch after apply</th></tr></thead><tbody>${runs || '<tr><td colspan="8" class="mute">no audit has run yet</td></tr>'}</tbody></table></div>
   ${a.cards.length ? `<ul>${a.cards.map(c => auditCard(c, null, px)).join('')}</ul>` : ''}</div>`;
}
// META-TEND P5 (REPORT 5.3 view 1) + owner list 2026-11-23 item 2: Context growth - the median standing context per session, one line
// per role, 30 days, in a <norn-chart> (zoom, pan, the overview window; the window survives a repaint, widgets.mjs CHART_VIEWS)
function insTrend(m) {
  const rows = m?.trend?.rows || [];
  if (!rows.length) return '';
  const end = Date.parse(rows.map(r => r.day).sort().at(-1) + 'T00:00:00Z'), n = m.trend.days;
  const days = Array.from({ length: n }, (_, i) => new Date(end - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
  const keys = [...new Set(rows.map(r => r.key))], lab = k => k.replace(/^(\w+)/, w => ROLE_LABEL[w] ?? w);
  const series = keys.map(k => ({ key: k, label: lab(k), points: rows.filter(r => r.key === k && r.median_turn1 !== null).map(r => ({ x: r.day, y: r.median_turn1 })) }));
  return `<div class="tablecard" id="ins-trend"><h3>Context growth <span class="mute small">standing tokens per session (the median first request), per role and day, last ${int(n)} days</span></h3>
   <div style="padding:0 12px 8px">${nornChart(series, { days, fmt: tk, id: 'ctx-growth', title: 'standing tokens per session', unit: 'tokens' })}</div></div>`;
}
function insRepeats(L) {
  if (!L) return '';
  const cs = L.cards || [];
  return `<div class="tablecard" id="ins-repeats"><h3>Repeats <span class="mute small">${int(cs.length)} repeated correction(s), ranked · each card drafts the enforcement; Norn installs nothing (the Inbox holds the same cards)</span></h3>
    ${cs.length ? `<ul>${cs.map(c => enforceCard(c, null)).join('')}</ul>` : '<p class="mute" style="padding:0 12px">no correction said 3 times</p>'}</div>`;
}
// META-PRACTICE-P1: the static checks in place - one "managed" line, then the findings per file (severity chips, counts, the fix)
const SEVS = ['high', 'medium', 'low', 'count'];
function insManaged(m) {
  if (!m) return '';
  const sev = SEVS.filter(s => m.by_severity?.[s]).map(s => chip(SEV_CHIP[s], `${m.by_severity[s]} ${s}`)).join(' ');
  const roles = w => Object.entries(m.memory || {}).filter(([r, v]) => (r === 'chat' && m.chat_elsewhere ? 'elsewhere' : v) === w).map(([r]) => ROLE_LABEL[r] ?? r), off = roles('off');
  const rest = [off.length ? `off: ${off.join(', ')}` : '', m.chat_elsewhere ? 'not the chat: it works in another folder' : ''].filter(Boolean).join('; ');
  return `<div class="card" id="ins-managed"><b>Managed:</b> ${int(m.files)} files scanned · <b>${int(m.open)}</b> findings open ${sev}${m.since ? ` · ${int(m.fixed)} fixed since ${esc(fmtTime(m.since))}` : ''} · memory loaded by ${esc(roles('on').join(', ') || 'no role')}${rest ? ` <span class="mute">(${esc(rest)})</span>` : ''}
    <div class="small mute">Checks 1-28 (free, no model call). Read-only: a finding names the fix, nothing is edited.</div></div>`;
}
function insFindings(d, px) {
  const fs2 = d.findings || [];
  if (!fs2.length) return '<div class="tablecard" id="ins-findings-card"><h3>Findings</h3><p class="mute" style="padding:0 12px">none</p></div>';
  const groups = new Map();
  // doc-findings-view S2: a finding is listed under every file it has a place in, with its lines there
  const at = (x, p) => [...new Set(x.places.filter(q => q.file === p && q.line).map(q => q.line))].join(', ') || '-';
  for (const f of fs2) for (const p of new Set(f.places.filter(q => q.file).map(q => q.file))) { if (!groups.has(p)) groups.set(p, []); groups.get(p).push(f); }
  const li = [...groups].map(([p, xs]) => {
    const cnt = SEVS.filter(s => xs.some(x => x.severity === s)).map(s => chip(SEV_CHIP[s], `${xs.filter(x => x.severity === s).length} ${s}`)).join(' ');
    const name = p.split('/').pop(), id = xs.find(x => x.row)?.row;
    // DEC-273: one row per file x check (count, the check's title, the fix once); its lines in an expandable list
    const byCheck = new Map();
    for (const x of xs) { if (!byCheck.has(x.check)) byCheck.set(x.check, []); byCheck.get(x.check).push(x); }
    const rows = [...byCheck].map(([c, ys]) => {
      const top = SEVS.find(s => ys.some(y => y.severity === s)), fixes = [...new Set(ys.map(y => y.fix.action))];
      return `<li><details class="insgroup"><summary>${chip(SEV_CHIP[top], top)} <b>${int(ys.length)}</b> × ${esc(ys[0].surface)} <span class="small mute">C${esc(c)} · L${esc(ys.map(y => at(y, p)).slice(0, 8).join(', '))}${ys.length > 8 ? ' …' : ''}</span>${fixes.length === 1 ? `<div class="small">fix: <i>${proseLine(fixes[0], px)}</i></div>` : ''}</summary>
        <ul>${ys.map(y => `<li class="insfind">${chip(SEV_CHIP[y.severity], y.severity)} <span class="small mute">L${esc(at(y, p))}</span> ${proseLine(y.why, px)}${fixes.length > 1 ? `<div class="small">fix: <i>${proseLine(y.fix.action, px)}</i></div>` : ''}</li>`).join('')}</ul></details></li>`;
    }).join('');
    return `<li class="insfile"><div>${id ? `<button class="lnk" data-ins="${esc(id)}">${esc(name)}</button>` : `<b>${esc(name)}</b>`} ${cnt} <span class="inspath mute">${esc(p)}</span></div><ul>${rows}</ul></li>`;
  }).join('');
  return `<div class="tablecard" id="ins-findings-card"><h3>Findings <span class="mute small">${int(d.findings_n ?? fs2.length)} · static checks, read-only</span></h3><ul id="ins-findings">${li}</ul>${insMore(fs2.length, d.findings_n ?? 0, 'a file in Docs shows all of its own')}</div>`;
}
// META-CHECKIN-DIET R1: per day "check-ins: n (m mechanical, k minor, j full)" - mechanical = a routine end the tick handled by code
function insCheckins(days) {
  if (!days?.length) return '';
  const li = days.map(x => `<tr><td>${esc(x.day)}</td><td>check-ins: <b>${int(x.n)}</b> (${int(x.mechanical)} mechanical, ${int(x.minor)} minor, ${int(x.full)} full)</td></tr>`).join('');
  return `<div class="tablecard" id="ins-checkins"><h3>Check-ins per day <span class="mute small">mechanical = a routine end handled by code, no model · minor = the reduced tick · full = the full check-in</span></h3><div class="inswrap"><table class="instab"><tbody>${li}</tbody></table></div></div>`;
}
// META-TEND P1-VISUAL (REPORT 5.3 view 2): what one session loads - a stacked bar per role (the newest measured first request), the
// memory switch per role (policy.launch.memory). Parts in the REPORT's order; Norn's prompt, the agents list and the prompt follow.
const LOAD_ROLES = [['chat', 'controller / chat'], ['checkin', 'check-ins'], ['worker', 'workers'], ['merge', 'merge runs']];
const PART_ORDER = ['base', 'plugins', 'memory', 'skills', 'claude_md', 'hooks', 'agent', 'mcp', 'norn', 'dwarf_memory', 'agents', 'prompt'];
const partLabel = x => (x.ours === false ? `${x.label} (fixed)` : x.label);
// context-breakdown S1: a role's row opens into its categories, each into its items (name, tokens, share of turn 1). A fixed category names
// the items a launch switch can still drop (insparts switchDrops). A list, not a table, and long names wrap: no sideways scroll at 390 px.
// S2: the categories ride in the summary (with their item count); the items are the role's own part (?part=items&role=<role>, d.items_<role>),
// each with its source and "loaded in N of M" (the window's runs of the role that loaded it)
// dwarves S5b (DWARVES 1.4): the dwarf memory part - what the run's start loaded of its dwarf's memory (s.dwarf_memory, the start record):
// its lessons and characters beside the tokens; empty, a line that says why (the switch off, or no accepted lesson for the lane)
const memNote = m => (m?.on && m.lessons ? ` · ${plural(m.lessons, 'lesson')}, ${int(m.chars)} characters` : '');
const memEmpty = m => `<li data-part-empty="dwarf_memory">dwarf memory <span class="small mute">empty: ${m.on ? 'its dwarf had no accepted lesson for this lane (Dwarves › its Memory)' : 'policy.crew.memory is off (Settings), so no run loads a lesson; proposing and reviewing go on'}</span></li>`;
function loadItems(role, s, part) {
  const cats = [...(s.parts || [])].filter(p => p.tokens > 0 || p.n).sort((a, b) => PART_ORDER.indexOf(a.key) - PART_ORDER.indexOf(b.key));
  const all = part?.items || [], m = part?.runs ?? 0, share = v => esc(pctOf(v, s.total));
  const li = cats.map(p => {
    const xs = all.filter(x => x.part === p.key), fixed = p.ours === false, drop = fixed ? xs.filter(switchDrops) : [];
    const note = fixed ? `<div class="small mute">${drop.length ? `fixed: a switch can still drop ${int(drop.length)} of its ${int(xs.length)} items: ${esc(drop.map(x => x.name).join(', '))}` : 'fixed: no switch drops any of its items'}</div>` : '';
    const items = xs.map(x => `<li data-item="${esc(x.name)}"><span class="ctxname">${esc(x.name)}</span> <span class="mute">${esc(x.source)} · ${tk(x.tokens)} · ${share(x.tokens)} · loaded in ${int(x.loaded_in)} of ${int(m)}${x.called_in == null ? '' : ` · called in ${int(x.called_in)}${x.calls ? ` · ${plural(x.calls, 'call')}` : ''}`}</span>${fixed ? ` ${switchDrops(x) ? chip('ok', 'switch can drop') : chip('idle', 'no switch')}` : ''}</li>`).join('');
    return `<li><details data-part="${esc(p.key)}"><summary>${esc(partLabel(p))} <span class="small mute">${tk(p.tokens)} · ${share(p.tokens)} · ${plural(xs.length, 'item')}${p.key === 'dwarf_memory' ? esc(memNote(s.dwarf_memory)) : ''}</span></summary>${note}<ul class="small" style="margin:2px 0 6px;padding-left:18px">${items || '<li class="mute">no item named</li>'}</ul></details></li>`;
  }).join('') + (s.dwarf_memory && !cats.some(p => p.key === 'dwarf_memory') ? memEmpty(s.dwarf_memory) : '');
  if (!part) return `<details class="ctxitems" id="ctx-items-${esc(role)}"><summary class="small">${int(cats.length)} categories <span class="mute">· items loading ...</span></summary></details>`;
  const more = part.n > all.length ? ` <span class="mute">(showing ${int(all.length)} of ${int(part.n)})</span>` : '';
  return `<details class="ctxitems" id="ctx-items-${esc(role)}"><summary class="small">${int(part?.n ?? 0)} items in ${int(cats.length)} categories <span class="mute">(name, source, tokens, share of turn 1, loaded in N of ${int(m)} runs)</span>${more}</summary><ul class="small" style="margin:2px 0;padding-left:14px;list-style:none;overflow-wrap:anywhere">${li}</ul></details>`;
}
// context-breakdown S2 (PLAN 2.1): one chip per launch profile the role ran under in the window - N fresh runs and the median turn 1 (resumed
// runs apart: a resume keeps its first launch's switches); the profile of the role's newest run is the current one
const profChips = r => (r?.cells || []).map(c => `<span class="ctxprof" data-profile="${esc(c.profile)}">${chip(c.newest ? 'run' : 'idle', `${c.profile === 'none' ? 'no profile recorded' : c.profile}${c.newest ? ' (current)' : ''}`)} <span class="small mute">N ${int(c.fresh)}${c.resumed ? ` + ${int(c.resumed)} resumed` : ''} · median ${tk(c.median_turn1)}</span></span>`).join(' ');
function insLoads(d) {
  const ps = d.measured?.parts || {}, mem = d.managed?.memory || {};
  const li = LOAD_ROLES.map(([role, name]) => {
    const s = ps[role], sw = mem[role] ? chip(mem[role] === 'on' ? 'warn' : 'ok', `memory ${mem[role]}`) : '';
    const segs = s ? [...(s.parts || [])].sort((a, b) => PART_ORDER.indexOf(a.key) - PART_ORDER.indexOf(b.key)).map(x => ({ key: x.key, label: partLabel(x), value: x.tokens })) : [];
    const chips = profChips((d.measured?.roles || []).find(x => x.key === role));
    return `<li class="insload"><div><b>${esc(name)}</b> ${sw} ${s ? `<span class="mute small">${tk(s.total)} tokens · ${esc(s.run)}</span>` : ''}</div>${chips ? `<div class="small ctxprofs" style="overflow-wrap:anywhere">${chips}</div>` : ''}
      ${s ? `${stack(segs, { fmt: tk })}${loadItems(role, s, d[`items_${role}`])}` : `<div class="small mute">no session measured in the last ${int(d.measured?.window_days ?? 7)} days</div>`}</li>`;
  }).join('');
  return `<div class="tablecard" id="ins-loads"><h3>What one session loads <span class="mute small">before any work, per role · the newest measured first request (tap a role's items for each category) · memory on / off = the launch switch (policy.launch.memory)</span></h3><ul class="insloads">${li}</ul></div>`;
}
// META-TEND P1-VISUAL (REPORT 5.3 view 5): memory - the 200-line / 25 KB gauge, MEMORY.md -> topic files, entries in no index, broken links
// context-breakdown S3 (PLAN 3.3, 3.4): "Loaded, never called" - per role and launch profile (a cell, its ended runs) the items at least half its
// runs loaded and none called (subagents included), biggest first, with the figures they cost; the rarely called (in at most a quarter of the
// runs) listed apart and not counted. From the role's items part (?part=items&role=<role>). A list, not a table: names wrap at 390 px. No button yet.
const unusedCell = (role, name, c) => {
  const n = c.runs, prof = c.profile === 'none' ? 'no profile recorded' : c.profile;
  const nv = (c.never || []).map(x => `<li data-never="${esc(x.name)}">${esc(x.name)} <span class="mute">${esc(x.source)} · ${tk(x.tokens)} · loaded in ${int(x.loaded_in)} of ${int(n)}</span></li>`).join('');
  const rr = (c.rarely || []).map(x => `<li data-rare="${esc(x.name)}">${esc(x.name)} <span class="mute">${esc(x.source)} · ${tk(x.tokens)} · called in ${int(x.called_in)} of ${int(n)} · ${plural(x.calls, 'call')}</span></li>`).join('');
  const more = (shown, all) => (all > shown ? `<div class="mute">and ${int(all - shown)} more (counted in the figures)</div>` : '');
  return `<li data-cell="${esc(role)}:${esc(c.profile)}"><b>${esc(name)} · ${esc(prof)}</b> <span class="small mute">${plural(n, 'run')} · never called ${tk(c.never_tokens)} per run · ${esc(pctOf(c.share, 1))} of turn 1 · ${usd(c.usd_week)} / week · $${(c.rate_1k_week ?? 0).toFixed(3)} per 1k standing tokens / week</span>
    ${nv ? `<ul>${nv}</ul>${more((c.never || []).length, c.never_n)}` : '<div class="mute">nothing loaded and never called</div>'}${rr ? `<div class="mute">Rarely called (listed apart, not counted)</div><ul>${rr}</ul>${more((c.rarely || []).length, c.rarely_n)}` : ''}</li>`;
};
// context-breakdown S6 (PLAN 4.3): "Review the setup" of one role - the launch profile (full | lean, each with its turn 1), the items by kind
// with a tick each (an item without a switch greyed with the reason; one that goes with its plugin, the Agent or the Skill tool says so),
// "Keep what the runs used", the preview before any save (the change in words and as JSON, the predicted turn 1 range and the $ per week in the
// words `norn context setup` prints (the answer's say: ctxsetup setupLines), what cannot be switched), Save and Undo. ctxView.setup = { role, r (the review answer: POST /api/context/setup/review), busy, saved, note };
// pages/context-acts.mjs asks the server and repaints. Lists, wrapped names and a wrapped <pre>: no sideways scroll at 390 px.
const SETUP_KINDS = ['plugin', 'tool', 'deferred tool', 'skill', 'agent type', 'MCP server', 'MCP server state', 'MCP tool', 'instruction file', 'hook', 'prompt part'];
const setupRow = x => {
  const fixed = !x.switch || !!x.by, why = x.by ? `goes with ${x.by}` : x.why;
  const use = x.called_in == null ? '' : x.called_in ? ` · called in ${int(x.called_in)}${x.loaded_in ? ` of ${int(x.loaded_in)}` : ''}` : ' · never called';
  const parts = x.parts ? ` · ${Object.entries(x.parts).map(([k, n]) => plural(n, k)).join(', ')}` : '';
  return `<li data-setup-item="${esc(x.id)}"${fixed ? ' class="mute"' : ''}><label><input type="checkbox" data-act="ctx-setup-tick" data-id="${esc(x.id)}"${x.tick === 'kept' ? ' checked' : ''}${fixed ? ' disabled' : ''}> ${esc(x.name)}</label> <span class="mute">${esc(x.source ?? '')} · ${tk(x.tokens)}${use}${parts}${why ? ` · ${esc(why)}` : ''}</span></li>`;
};
export function setupDialog(u) {
  const r = u.r, role = u.role, name = LOAD_ROLES.find(([k]) => k === role)?.[1] ?? role;
  const head = `<div class="small" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><b>Review the setup · ${esc(name)}</b> <button class="lnk" data-act="ctx-setup-close">close</button>${u.busy ? ` ${chip('run', 'asking ...')}` : ''}</div>`;
  if (!r) return `<div class="card" id="ctx-setup" data-role="${esc(role)}">${head}</div>`;
  if (r.none) return `<div class="card" id="ctx-setup" data-role="${esc(role)}">${head}<p class="small mute">${esc(r.none)}</p><button class="btn ghost" data-act="ctx-setup-review">Back to the ticks</button></div>`;
  const prof = r.profile.options.map(o => `<label class="small"><input type="radio" name="ctx-setup-profile" data-act="ctx-setup-profile" data-profile="${esc(o.name)}"${o.name === r.profile.next ? ' checked' : ''}> ${esc(o.name)} <span class="mute">turn 1 ${o.turn1 == null ? 'not measured' : tk(o.turn1)}${o.measured ? ' (measured)' : o.turn1 == null ? '' : ' (predicted)'}</span></label>`).join(' ');
  const groups = SETUP_KINDS.map(k => [k, r.rows.filter(x => x.kind === k)]).filter(([, xs]) => xs.length)
    .map(([k, xs]) => `<li><details><summary>${esc(k)} <span class="mute">${plural(xs.length, 'item')} · ${int(xs.filter(x => x.tick === 'dropped').length)} dropped</span></summary><ul style="padding-left:14px;list-style:none">${xs.map(setupRow).join('')}</ul></details></li>`).join('');
  const lines = r.lines.length ? `<ul>${r.lines.map(l => `<li>${esc(l.text)}</li>`).join('')}</ul>` : '<p class="mute">no change: the ticks are the policy in force</p>';
  const json = `<details><summary class="mute">project.json policy.launch, before and after</summary><pre class="small" style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify({ before: r.diff.before, after: r.diff.after }, null, 1))}</pre></details>`;
  const ns = r.no_switch.length ? `<details><summary class="mute">cannot be switched: ${int(r.no_switch.length)}</summary><ul>${r.no_switch.map(x => `<li>${esc(x.name)} <span class="mute">${esc(x.why)}</span></li>`).join('')}</ul></details>` : '';
  const undo = r.undo ? `<button class="btn ghost" data-act="ctx-setup-undo" data-id="${esc(r.undo.id)}" title="${esc(r.undo.choice)}">Undo ${esc(r.undo.id)}</button>` : '';
  return `<div class="card small" id="ctx-setup" data-role="${esc(role)}" style="overflow-wrap:anywhere">${head}
    <div><b>1. Launch profile</b> ${prof}</div>
    <div><b>2. The items</b> <span class="mute">${int(r.runs)} runs measured · a tick keeps an item</span><ul style="padding-left:6px;list-style:none">${groups}</ul></div>
    <div><b>3.</b> <button class="btn ghost" data-act="ctx-setup-keep">Keep what the runs used</button>${r.why ? ` <span class="mute">${esc(r.why)}</span>` : ''}</div>
    <div id="ctx-setup-preview"><b>4. Preview</b> <span class="mute">nothing is written before Save</span><div data-predict>${esc(r.say?.[1] ?? '')}</div>${lines}${json}${ns}</div>
    <div style="display:flex;flex-wrap:wrap;gap:6px"><button class="btn primary" data-act="ctx-setup-save"${r.changed && !u.busy ? '' : ' disabled'}>Save</button>${undo}${u.note ? ` <span class="mute">${esc(u.note)}</span>` : ''}</div></div>`;
}
// context-breakdown S7 (PLAN 4.5, 5): under a role, its open flags (instructions measuredStanding: ctxitems flagsOf) - a call for a name the
// run did not load first, in red, with Undo while the last setup change of that role is in force (d.setup: server setupUndoOf) - and,
// after a save, "Since the change": the fresh runs on the launch_sig after it, their median turn 1 against the median before and the
// prediction; resumed runs (they keep their first launch's switches) counted beside
const sinceUndo = (role, u) => (u?.role === role ? ` <button class="btn ghost" data-act="ctx-since-undo" data-role="${esc(role)}" data-id="${esc(u.id)}" title="${esc(u.choice ?? '')}">Undo ${esc(u.id)}</button>` : '');
function roleFlags(d, role) {
  const fl = d.measured?.flags?.[role] || [], u = d.setup;
  return fl.map(f => `<li data-flag="${esc(f.kind)}"${f.kind === 'dropped' ? ' style="color:var(--bad)"' : ''}>${f.kind === 'dropped' ? '<b>asked for, not there:</b> ' : ''}${esc(f.words)}${f.kind === 'dropped' ? sinceUndo(role, u) : ''}</li>`).join('');
}
function sinceLine(d, role) {
  const u = d.setup; if (u?.role !== role) return '';
  const g = (d.measured?.sigs?.[role] || []).find(x => x.sig === u.after), p = u.predicted;
  const now = g?.fresh ? `${plural(g.fresh, 'fresh run')} on the new launch, median turn 1 ${tk(g.median_turn1)}` : 'no fresh run on the new launch yet';
  return `<li data-since="${esc(role)}"><b>Since the change</b> <span class="mute">(${esc(u.id)}, ${esc(fmtTime(u.at, Date.now()))})</span>: ${now} · before ${tk(u.median_before)} · predicted ${p ? `${tk(p.mid)} (${tk(p.lo)} - ${tk(p.hi)})` : '-'}${g?.resumed ? ` · ${plural(g.resumed, 'resumed run')} beside, not in the median` : ''}${sinceUndo(role, u)}</li>`;
}
function ctxUnused(d) {
  const li = LOAD_ROLES.filter(([role]) => d.measured?.parts?.[role]).map(([role, name]) => {
    const part = d[`items_${role}`], cells = part?.use?.cells || [];
    if (!part) return `<li data-cell="${esc(role)}"><b>${esc(name)}</b> <span class="small mute">loading ...</span></li>`;
    return `${roleFlags(d, role)}${sinceLine(d, role)}${cells.length ? cells.map(c => unusedCell(role, name, c)).join('') : `<li data-cell="${esc(role)}"><b>${esc(name)}</b> <span class="small mute">no ended run measured yet</span></li>`}<li data-setup="${esc(role)}"><button class="btn ghost" data-act="ctx-setup" data-role="${esc(role)}">Review the setup</button></li>`;
  }).join('');
  return `<div class="tablecard" id="ctx-unused"><h3>Loaded, never called <span class="mute small">per role and launch profile, last ${int(d.measured?.window_days ?? 7)} days: the items at least half the runs loaded and no run called (subagents included), their tokens per run, share of turn 1 and $ per week at API list prices · rarely called (in at most a quarter of the runs) listed apart, not counted · a prompt part, an instruction file or a hook is no call and is not listed</span></h3>
   ${ctxView.setup ? setupDialog(ctxView.setup) : ''}<ul class="small ctxunused" style="margin:2px 0 6px;padding-left:14px;list-style:none;overflow-wrap:anywhere">${li || '<li class="mute">no role measured</li>'}</ul></div><!--ctx-unused-->`;
}
// the MEMORY.md gauge (% of its load limit; over = full + red): Instructions' memory card and the head of the Docs Memory group
function memBars(m) {
  const g = (label, v, max, unit) => ({ label, value: 100 * v / max, cls: v > max ? 'over' : 'st-fresh', note: esc(`${v} of ${max} ${unit}`) });
  return bars([g('lines', m.lines, m.max_lines, 'lines'), g('size', m.kb, m.max_kb, 'KB')], { fmt: v => `${Math.round(v)} %`, max: 100 });
}
export function memGauge(m, id) {
  const over = m.lines > m.max_lines || m.kb > m.max_kb;
  return `<div class="docmem" id="${esc(id)}"><div class="small">${over ? `${chip('bad', 'over the limit')} past ${int(m.max_lines)} lines / ${int(m.max_kb)} KB the rest of MEMORY.md is not loaded` : `MEMORY.md loads whole: under ${int(m.max_lines)} lines and ${int(m.max_kb)} KB`}</div>${memBars(m)}
    <div class="small mute">${int(m.topics)} topic files${m.orphans ? ` · ${int(m.orphans)} in no index` : ''}${m.broken ? ` · ${int(m.broken)} broken links` : ''}</div></div>`;
}
function insMemory(m) {
  if (!m) return '<div class="tablecard" id="ins-memory"><h3>Memory</h3><p class="small mute" style="padding:0 12px">No MEMORY.md for this repo: its auto-memory folder is empty, so no session loads memory.</p></div>';
  const lk = m.topics.filter(t => t.linked).length, ago = iso => (iso ? esc(fmtTime(iso)) : '<span class="mute">not in 30 days</span>');
  const over = m.lines > m.max_lines || m.kb > m.max_kb, gauge = memBars(m);
  const shape = stack([{ key: 'linked', label: 'topic files in the index', value: lk }, { key: 'orphan', label: 'topic files in no index', value: m.orphans.length },
    { key: 'broken', label: 'broken links', value: m.broken.length }], { fmt: int });
  const broken = m.broken.map(e => `<li>${chip('bad', 'missing')} <span class="mute">L${esc(e.line)}</span> ${esc(e.title)} -&gt; ${esc(e.file)}</li>`).join('');
  const orphans = m.orphans.map(o => `<button class="lnk" data-ins="${esc(o.id)}">${esc(o.name)}</button>`).join(' · ');
  const tops = [...m.topics].sort((a, b) => String(b.opened ?? '').localeCompare(String(a.opened ?? '')) || a.name.localeCompare(b.name)).map(t => `<tr><td><button class="lnk" data-ins="${esc(t.id)}">${esc(t.name)}</button></td>
    <td>${t.linked ? chip('ok', `in index${t.linked > 1 ? ` x${t.linked}` : ''}`) : chip('warn', 'in no index')}</td><td>${ago(t.opened)}</td><td class="insopt">${t.changed ? esc(fmtTime(t.changed)) : dash}</td></tr>`).join('');
  return `<div class="tablecard" id="ins-memory"><h3>Memory <span class="mute small">MEMORY.md -&gt; ${int(m.topics.length)} topic files · the index last opened ${ago(m.index_opened)}</span></h3>
   <div style="padding:0 12px"><div class="small">${over ? `${chip('bad', 'over the limit')} past 200 lines / 25 KB the rest of MEMORY.md is silently not loaded` : 'MEMORY.md loads whole: under 200 lines and 25 KB'}</div>${gauge}${shape}
   ${broken ? `<div class="small" style="margin-top:6px"><b>Broken links</b></div><ul class="small">${broken}</ul>` : ''}
   ${orphans ? `<div class="small" style="margin-top:6px"><b>In no index</b> <span class="mute">(a session never finds them)</span></div><div class="small" style="overflow-wrap:anywhere">${orphans}</div>` : ''}
   <details style="margin:6px 0"><summary class="small">all ${int(m.topics.length)} topic files, last opened first</summary><div class="inswrap"><table class="instab"><thead><tr><th>file</th><th>index</th><th>last opened</th><th class="insopt">last changed</th></tr></thead><tbody>${tops}</tbody></table></div></details>
   <div class="small mute" style="padding-bottom:6px">${esc(m.opened_method)}</div></div></div>`;
}
