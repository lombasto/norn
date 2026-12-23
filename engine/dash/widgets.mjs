// META-TEND (REPORT s.5.3): the shared chart widgets, built once - `meter` (one value against a max), `bars` (a ranked list, one horizontal bar each), `columns` (one
// value over time, a column per point), `stack` (one bar split into its parts + a legend), `capStrip` (the Claude worker pool per
// project), `workersBox` / `workersList` / `listKey` (the header's Workers box), `ageBar` / `ageAxis` (a run's
// time against its budget, on one shared axis), `timeChart` / `nornChart` (a zoomable time series; the <norn-chart>
// element at the end) and `outliers` (a ranked top N + a log dot strip). Pure: data -> HTML on the palette's CSS variables (css/base.css
// .wbars / .wcols / .wstack / .wcap / .tchart / .wout); every chart carries its numbers as text and an aria-label.
import { LIVE } from '../lib/runchain.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fin = v => typeof v === 'number' && Number.isFinite(v);
// built-ins by name; every configured (typed) executor - API or cli - is an own-account executor ('prov')
export const exClass = ex => String(ex ?? '').startsWith('codex') ? 'codex' : ex === 'agy' ? 'agy' : !ex || ['claude', 'fake'].includes(ex) ? 'claude' : 'prov';
const w = (v, max) => (fin(v) && max > 0 ? Math.max(0, Math.min(100, 100 * v / max)).toFixed(1) : '0');

/** rows [{ label, value, note?, cls? }] -> a ranked list; fmt(value) the number shown; max (default the largest value) */
export function bars(rows, { fmt = String, max, id = '' } = {}) {
  const m = max ?? Math.max(0, ...rows.map(r => (fin(r.value) ? r.value : 0)));
  return `<ol class="wbars"${id ? ` id="${esc(id)}"` : ''}>${rows.map(r => `<li><div class="wbl"><span class="wbn">${esc(r.label)}</span><b class="mono">${esc(fmt(r.value))}</b></div>
    <div class="bar ${esc(r.cls ?? '')}"><i style="width:${w(r.value, m)}%"></i></div>${r.note ? `<div class="small mute wbnote">${r.note}</div>` : ''}</li>`).join('')}</ol>`;
}

/**
 * the live hand-off state (handoffs.mjs handoffOf, the `handoff` field every payload carries): ONE chip on every page - a pulsing dot
 * (.pulse, index.html: still under prefers-reduced-motion) + the server's words; amber while pending, blue once the next session talks.
 * self = the run the chip sits on: a chain's other run (the tip) is named after the words. short = the server's short words (a map label).
 */
export function hoChip(h, self = null, { short = false } = {}) {
  if (!h?.text) return '';
  return `<span class="ho ${h.phase === 'resumed' ? 'resumed' : 'pending'}" role="status"${short ? ` title="${esc(h.text)}"` : ''}><span class="pulse" aria-hidden="true"></span><span>${esc(short ? h.short ?? h.text : h.text)}${h.run && self && h.run !== self ? ` <span class="id">${esc(h.run)}</span>` : ''}</span></span>`;
}

/**
 * fair-slots item 8c: the machine's Claude worker pool per project (capacity.mjs capacityView: { cap, rows: [{ project, reserved, using,
 * queued, ceiling }] }) -> one line per project: a slot strip (one cell per slot of the cap: filled = in use, ringed = reserved and
 * free, faded = past the project's ceiling) and its numbers as text. Each line wraps under its name, so it fits a phone. mine = the
 * project the page shows (its name in bold).
 */
export function capStrip(v, { id = 'capstrip', mine = null } = {}) {
  if (!v?.rows?.length) return '';
  const cap = fin(v.cap) ? v.cap : null, used = v.rows.reduce((n, r) => n + (r.using || 0), 0);
  const words = r => `${r.using} using · ${r.queued} queued · reserve ${r.reserved} · max ${fin(r.ceiling) ? r.ceiling : 'any'}`;
  const cells = r => cap === null ? '' : `<span class="wslots" aria-hidden="true">${Array.from({ length: cap }, (_, i) => `<i class="${i < r.using ? 'use' : i < r.reserved ? 'res' : fin(r.ceiling) && i >= r.ceiling ? 'off' : ''}"></i>`).join('')}</span>`;
  const aria = `Claude worker pool: ${cap === null ? 'no machine cap' : `${used} of ${cap} in use`}; ${v.rows.map(r => `${r.project} ${words(r)}`).join('; ')}`;
  return `<div class="wcap"${id ? ` id="${esc(id)}"` : ''} role="group" aria-label="${esc(aria)}"><div class="small wtitle">Claude worker pool <b>${cap === null ? 'no machine cap' : `${used} of ${cap}`}</b>${cap === null ? '' : ' in use'} <span class="mute">· every project on this machine</span></div>
    <ol class="wcaprows">${v.rows.map(r => `<li data-project="${esc(r.project)}" title="${esc(`${r.project}: ${words(r)} (max = its ceiling; reserve = slots kept for it while it has queued work)`)}"><span class="wcapn">${r.project === mine ? `<b>${esc(r.project)}</b>` : esc(r.project)}</span>${cells(r)}<span class="small mute mono">${esc(words(r))}</span></li>`).join('')}</ol></div>`;
}

/**
 * header-agents S5 (SPEC-header-agents section 10, form D, DIR-a-94 / DEC-a-813): the Workers box - the header's project picker and agent
 * line in one group box. h = /api/strip's `headcount` (headcount.mjs; null = the strip has not answered yet). o: { project (the picked
 * name, 'all' = Total, null = no project yet), order (the project names in the picker's fixed order, never re-sorted), open, active (the
 * open list's active option index), label ('Total') }. The totals line (this home, every project) and the combobox row (the picked
 * project, or Total) share one grid of columns; beside them the synced sessions (header-agents S8, mock D: the other homes, `syncedArea`).
 * A number not known is a mute `?` with its reason.
 */
const PAUSED = { checkins: 'check-ins paused', queue: 'queue held', all: 'everything paused' };
const allWorkers = r => (r.workers ?? 0) + (r.codex ?? 0) + (r.own ?? 0);
const ran = r => allWorkers(r) + (r.merge ?? 0);
const atMax = r => fin(r.ceiling) && r.workers >= r.ceiling;
const unk = why => `<b class="mono wq" title="${esc(why)}">?</b>`;
// the marks: the owner's state tokens (norn.css draws --tk-running / --tk-idle / --tk-parked; the classic look a play, a ring, two bars)
const mk = (cls, words) => `<span class="wmk ${cls}" role="img" aria-label="${esc(words)}" title="${esc(words)}"></span>`;
const mark = r => (r.pause ? mk('parked', PAUSED[r.pause]) : ran(r) ? mk('running', 'running') : mk('idle', 'idle'));
// controller-window H2 (PLAN sec. 4 Deploy row): "is it deployed" read off the row, no model - only a project with a deploy step has the fact
const deployWords = (d, now) => (!d ? '' : d.result === 'ok' ? `deployed ${String(d.commit).slice(0, 7)} ${ageShort(now - Date.parse(d.at))}` : 'deploy failed');
const deployTag = (d, now) => (d ? `<span class="wtag${d.result === 'ok' ? '' : ' wold'}" title="${esc(`${deployWords(d, now)}: ${d.commit} at ${d.at}`)}">${esc(deployWords(d, now))}</span>` : '');
const CLS_ORDER = ['claude', 'codex', 'agy', 'prov'];
function segsOfRow(r) {
  const counts = Object.fromEntries(CLS_ORDER.map(c => [c, 0]));
  if (r.models?.length) {
    for (const m of r.models) counts[exClass(m.executor)] += m.n || 0;
  } else {
    counts.claude = r.workers ?? 0;
    counts.codex = r.codex ?? 0;
    counts.prov = r.own ?? 0;
  }
  return CLS_ORDER.filter(c => counts[c] > 0).map(c => ({ cls: c, n: counts[c] }));
}
function segsOfTotal(n) {
  const counts = Object.fromEntries(CLS_ORDER.map(c => [c, 0]));
  for (const p of poolEntries(n)) counts[p.cls] = (counts[p.cls] ?? 0) + (p.n || 0);
  return CLS_ORDER.filter(c => counts[c] > 0).map(c => ({ cls: c, n: counts[c] }));
}
function scaleSegs(segs, used, k, total) {
  const fill = Math.min(k, Math.round(k * used / total));
  let left = fill;
  const alloc = segs.map(s => ({ cls: s.cls, n: 0, want: used ? fill * s.n / used : 0 }));
  for (const a of alloc) if (left > 0) { a.n = 1; left--; }
  for (const a of alloc) { const add = Math.min(left, Math.max(0, Math.floor(a.want) - a.n)); a.n += add; left -= add; }
  for (const a of [...alloc].sort((x, y) => (y.want - y.n) - (x.want - x.n))) if (left > 0) { a.n++; left--; }
  const out = [];
  for (const a of alloc) for (let i = 0; i < a.n; i++) out.push(a.cls);
  return out;
}
function cells(segs, cap) {
  const used = segs.reduce((a, s) => a + s.n, 0), total = cap ?? used;
  if (total <= 0) return '';
  const k = Math.min(total, 12);
  const out = total <= 12 ? segs.flatMap(s => Array(s.n).fill(s.cls)).slice(0, k) : scaleSegs(segs, used, k, total);
  while (out.length < k) out.push(null);
  return `<span class="wsl" aria-hidden="true">${out.map(c => `<i${c ? ` class="use ${c}"` : ''}></i>`).join('')}</span>`;
}
const st = (word, val, cls = '') => `<span class="wst${cls ? ' ' + cls : ''}"><span class="mute">${word}</span> ${val}</span>`;
const nb = (v, cls = '') => `<b class="mono${cls ? ' ' + cls : ''}">${esc(v)}</b>`;
const nOf = x => (fin(x?.cap) ? `${x.n}/${x.cap}` : String(x?.n ?? 0));
// harness-agnostic worker pools: every active or positively capped harness pool (Claude, Codex, Antigravity, own-account)
const poolEntries = n => {
  if (!n) return [];
  const out = [];
  if (fin(n.workers?.cap) || (n.workers?.n ?? 0) > 0) out.push({ cls: 'claude', label: 'Claude', n: n.workers?.n ?? 0, cap: n.workers?.cap ?? null });
  if ((fin(n.codex?.cap) && n.codex.cap > 0) || (n.codex?.n ?? 0) > 0) out.push({ cls: 'codex', label: 'Codex', n: n.codex?.n ?? 0, cap: n.codex?.cap ?? null });
  for (const x of n.own ?? []) if ((fin(x.cap) && x.cap > 0) || (x.n ?? 0) > 0) out.push({ cls: exClass(x.name), label: x.name === 'agy' ? 'Antigravity' : x.name, n: x.n ?? 0, cap: x.cap ?? null });
  return out;
};
const totalPool = n => {
  const ps = poolEntries(n);
  const used = (n?.workers?.n ?? 0) + (n?.codex?.n ?? 0) + (n?.own ?? []).reduce((a, x) => a + (x.n ?? 0), 0);
  const cap = ps.length && ps.every(p => fin(p.cap)) ? ps.reduce((a, p) => a + p.cap, 0) : null;
  return { n: used, cap };
};
// header-agents S7 + harness-agnostic: a project row's max - its own Claude ceiling when only Claude runs on it, else combined caps
const maxOf = (n, r) => (fin(r.ceiling) ? r.ceiling : fin(n?.workers?.cap) ? n.workers.cap : null);
function ownCapSum(n, r) {
  if (!(r.own > 0)) return 0;
  const active = r.models?.length
    ? [...new Set(r.models.map(m => m.executor).filter(ex => ex && !['claude', 'fake'].includes(ex) && !String(ex).startsWith('codex')))]
    : (n?.own ?? []).filter(x => (x.n ?? 0) > 0).map(x => x.name);
  let sum = 0;
  for (const name of active) {
    const cap = (n?.own ?? []).find(x => x.name === name)?.cap;
    if (!fin(cap)) return null;
    sum += cap;
  }
  return sum;
}
function projectMax(n, r) {
  if (!fin(r.ceiling)) {
    const base = n?.workers?.cap, other = poolEntries(n).filter(p => p.cls !== 'claude');
    return !fin(base) || other.some(p => !fin(p.cap)) ? null : base + other.reduce((a, p) => a + p.cap, 0);
  }
  const codex = (r.codex ?? 0) > 0 ? (fin(n?.codex?.cap) ? n.codex.cap : null) : 0;
  const own = ownCapSum(n, r);
  return codex === null || own === null ? null : r.ceiling + codex + own;
}
// (tag: the closed row's max tag sits by its number; the open list's in the name column)
const slotsOf = (n, r, tag) => { const w = allWorkers(r), m = projectMax(n, r), mx = atMax(r); return `${nb(m === null ? w : `${w}/${m}`, mx ? 'wold' : '')}${tag && mx ? '<span class="wtag">max</span>' : ''}${cells(segsOfRow(r), m ?? w)}`; };
const poolChips = n => { const ps = poolEntries(n); return ps.length ? `<span class="wmods">${ps.map(p => `<span class="chip ${p.cls}">${esc(p.label)} ${esc(nOf(p))}</span>`).join('')}</span>` : ''; };
const modelChips = r => {
  if (r.models?.length) {
    return `<span class="wmods">${r.models.map(m => {
      const mod = m.model && m.executor && String(m.model).startsWith(m.executor + '-') ? String(m.model).slice(m.executor.length + 1) : m.model;
      const lbl = [m.executor, mod].filter(Boolean).join(' ');
      return `<span class="chip ${exClass(m.executor)}">${esc(lbl)}${m.n > 1 ? ` ×${m.n}` : ''}</span>`;
    }).join('')}</span>`;
  }
  const out = [];
  if (r.workers) out.push(`<span class="chip claude">Claude${r.workers > 1 ? ` ×${r.workers}` : ''}</span>`);
  if (r.codex) out.push(`<span class="chip codex">Codex${r.codex > 1 ? ` ×${r.codex}` : ''}</span>`);
  if (r.own) out.push(`<span class="chip prov">other${r.own > 1 ? ` ×${r.own}` : ''}</span>`);
  return out.length ? `<span class="wmods">${out.join('')}</span>` : '';
};
/** an age in the short form (2m, 1h36, 3d) */
export const ageShort = ms => { const m = Math.max(0, Math.floor(ms / 60e3)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${Math.floor(m / 1440)}d`; };
const ageLong = ms => { const m = Math.max(0, Math.floor(ms / 60e3)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
// header-agents S8 (DIR-a-105): a home's rank in the synced sessions - running first (the busiest first), then stale, then idle; by id within
const rankOf = b => (b.running ? 0 : b.stale ? 1 : 2);
const mostWork = (a, b) => b.n - a.n || b.queued - a.queued || String(a.project).localeCompare(String(b.project));
/** every other home, ranked (rankOf): its name, counts, its synced projects (n of max - max = that project's ceiling there, else that home's
 *  machine cap, null when it published no caps - and its lanes at work), `top` (the busiest project, the one its line shows) and `lane`
 *  (that project's first lane at work, running before queued), the age of its numbers (null = not known, with why), stale and why (SPEC
 *  section 5: the counts stay, never zeroed). o.now: the clock the age is counted on (the page's: the time of the strip answer; dash-speed S11:
 *  the headcount carries no clock of its own, a stamp in it made every /api/strip answer new) */
export function homesOf(h, o = {}) {
  const now = o.now ?? Date.now();
  return (h?.homes ?? []).map(x => {
    const name = x.name || `Home ${x.home}`, age = x.polled_at ? now - Date.parse(x.polled_at) : null;
    const why = x.fetch_error ? `the last fetch failed: ${x.fetch_error}` : x.stale && age !== null ? `${name} has not published for ${ageLong(age)}` : null;
    const projects = (x.by_project ?? []).map(p => ({ project: p.project, r: p.running ?? {}, n: allWorkers(p.running ?? {}), merge: p.running?.merge ?? 0, max: fin(p.max) ? p.max : null, queued: p.queued ?? 0, runs: p.runs ?? [] }));
    const top = [...projects].sort(mostWork)[0] ?? null;
    return { home: x.home, name, running: ran(x.running), queued: x.queued, r: x.running, cap: fin(x.caps?.claude) ? x.caps.claude : null, projects, top, lane: top?.runs[0] ?? null,
      age: age === null ? null : ageShort(age), stale: !!x.stale, why, unknown: `${name}'s heartbeat is not known (an older Norn there): these are the numbers of its last copy` };
  }).sort((a, b) => rankOf(a) - rankOf(b) || b.running - a.running || String(a.home).localeCompare(String(b.home)));
}
const ageCell = (b, suffix = '') => (b.age === null ? unk(b.unknown) : `<span class="${b.stale ? 'wold' : 'mute'}"${b.why ? ` title="${esc(b.why)}"` : ''}>${esc(b.age + suffix)}</span>`);
const runMk = n => (n ? mk('running', 'running') : mk('idle', 'idle'));
const nMax = (n, max) => (max === null ? String(n) : `${n}/${max}`);
// a lane of another home is stored under its home's prefix (b/code-use): the line already names the home
const laneName = (b, r) => { const l = String(r.lane ?? '?'), pre = `${b.home}/`; return l.startsWith(pre) ? l.slice(pre.length) : l; };
const laneW = (b, r) => `${laneName(b, r)}${r.stage ? ` ${r.stage}` : ''}${r.state === 'queued' ? ' (queued)' : ''}`;
/** a synced home in words (its line's tooltip, the area's aria): `laptop: 1 running, 1 queued; norn 1/2: code-use S7, ui-pass S2 (queued); as of 4m ago` */
export const homeWords = b => `${b.name}: ${b.running} running, ${b.queued} queued${b.projects.map(p => `; ${p.project} ${nMax(p.n, p.max)}${p.runs.length ? `: ${p.runs.map(r => laneW(b, r)).join(', ')}` : ''}`).join('')}${b.age === null ? '' : `; as of ${b.age} ago`}${b.why ? ` - stale: ${b.why}` : ''}`;
const SHOWN = 2;   // the lines the closed box draws; the rest is "+n more"
// header-agents S9: what opens a panel - a home (data-home: its own panel) or every synced session (data-all); o.panel = the open one
const opens = (o, id, t) => ` aria-haspopup="dialog" aria-expanded="${o.panel === id}" title="${esc(t)}"`;
const homeOpens = (o, b) => opens(o, b.home, `${homeWords(b)} - click to open ${b.name}'s panel`);
/** the synced sessions (DIR-a-105, mock D): the sign (sync mark + "Synced sessions", the count, "+n more" - amber with "n stale" when a hidden
 *  home is stale), then a line for each of the two first homes (homesOf's rank): mark, name, the busiest project's n/max and slots, the
 *  project and its lane, the age of the numbers. No other home: nothing. Below 1280 px the CSS folds it to the sync mark and the count
 *  (amber when a home is stale; the area's tooltip names every home). A line opens its home's panel, "+n more" and the count every session's. */
export function syncedArea(h, o = {}) {
  const bs = homesOf(h, o); if (!bs.length) return '';
  const hid = bs.slice(SHOWN), late = hid.filter(b => b.stale).length, words = bs.map(homeWords);
  const more = hid.length ? `<button type="button" class="wsmore${late ? ' wold' : ''}" data-all="1"${opens(o, 'all', `${hid.map(homeWords).join('\n')} - click to see every synced session`)}>+${hid.length} more${late ? ` · ${late} stale` : ''}</button>` : '';
  const line = b => { const t = b.top, l = b.lane;
    return `<button type="button" class="wsh${b.stale ? ' stale' : ''}" data-home="${esc(b.home)}"${homeOpens(o, b)}>${runMk(b.running)}<b class="wsn">${esc(cut(b.name))}</b>`
      + `<span class="wn">${nb(t ? nMax(t.n, t.max) : '0')}${t ? cells(segsOfRow(t.r), t.max ?? t.n) : ''}</span>`
      + `<span class="wsp">${t ? `<span class="mute">${esc(t.project)}</span> ${l ? esc(laneW(b, l)) : '<span class="mute">idle</span>'}` : '<span class="mute">no synced project</span>'}</span>`
      + `${ageCell(b)}${b.stale ? '<span class="wtag">stale</span>' : ''}</button>`; };
  const aria = `Synced sessions, ${bs.length} other ${bs.length === 1 ? 'home' : 'homes'}: ${words.join('; ')}`;
  return `<div class="wsync${bs.length === 1 ? ' one' : ''}" role="group" aria-label="${esc(aria)}" title="${esc(['Synced sessions', ...words].join('\n'))}"><div class="wsign"><span class="wsyn" aria-hidden="true">⇄</span><span class="wsw">Synced sessions</span>`
    + `<button type="button" class="mono wsc${bs.some(b => b.stale) ? ' late' : ''}" data-all="1" aria-haspopup="dialog" aria-expanded="${o.panel === 'all'}" aria-label="${many(bs.length, 'synced session')} - open every synced session" title="${esc(['Synced sessions', ...words].join('\n'))}">${bs.length}</button>${more}</div>`
    + `${bs.slice(0, SHOWN).map(line).join('')}</div>`;
}
const panelHead = (inner, stale) => `<div class="wph"><span class="wsyn" aria-hidden="true">⇄</span>${inner}${stale ? '<span class="wtag">stale</span>' : ''}<button type="button" class="wpx" data-close="1" aria-label="Close">×</button></div>`;
const staleNote = b => (b.why ? `<div class="wnote"><span class="wold">${esc(b.why[0].toUpperCase() + b.why.slice(1))}: the last known numbers.</span></div>` : '');
/** one synced home's own panel (mock C, header-agents S9): its name, its counts and the age of its numbers (why when stale), then a row per
 *  synced project (n/max and its slots) and under it each run at work there - lane, stage, role, queued, how long ago it started - or idle.
 *  No link to its runs: the Runs page has no link form for another home's runs. An unknown home (gone from the count): nothing. */
export function homePanel(h, home, o = {}) {
  const b = homesOf(h, o).find(x => x.home === home); if (!b) return '';
  const now = o.now ?? Date.now(), when = r => { const t = Date.parse(r.at ?? ''); return Number.isFinite(t) ? ageShort(now - t) : '?'; };
  const run = r => `<div class="wpr"><span class="wpl">${esc(laneName(b, r))}</span>${r.stage ? `<span>${esc(r.stage)}</span>` : ''}${r.role ? `<span class="mute">${esc(r.role)}</span>` : ''}${r.state === 'queued' ? '<span class="wtag">queued</span>' : ''}<span class="mute">${when(r)}</span></div>`;
  const proj = p => `<div class="wpj"><span class="nm">${esc(p.project)}</span><span class="wn">${nb(nMax(p.n, p.max))}${cells(segsOfRow(p.r), p.max ?? p.n)}</span></div>${p.runs.length ? p.runs.map(run).join('') : '<div class="wpr mute">idle</div>'}`;
  return `<div class="wkpanel" id="wk-panel" role="dialog" aria-label="${esc(`${b.name}'s synced session`)}" tabindex="-1">`
    + panelHead(`<b>${esc(b.name)}</b><span class="mute">${b.running} running, ${b.queued} queued</span>${b.age === null ? unk(b.unknown) : `<span class="${b.stale ? 'wold' : 'mute'}">as of ${esc(b.age)} ago</span>`}`, b.stale)
    + `${staleNote(b)}${b.projects.length ? b.projects.map(proj).join('') : '<div class="wpr mute">no synced project</div>'}</div>`;
}
/** every synced session ("+n more" or the folded count, header-agents S9): a row per other home in homesOf's rank - name, its running of its
 *  machine cap, the projects it works on (the busiest first) and its lane, the age - each opening that home's panel */
export function allPanel(h, o = {}) {
  const bs = homesOf(h, o); if (!bs.length) return '';
  const row = b => { const at = [...b.projects].sort(mostWork).filter(p => p.runs.length).map(p => p.project);
    return `<button type="button" class="wpa${b.stale ? ' stale' : ''}" data-home="${esc(b.home)}" title="${esc(`${homeWords(b)} - click to open ${b.name}'s panel`)}">${runMk(b.running)}<b class="wsn">${esc(b.name)}</b>`
      + `<span class="wn">${nb(nMax(allWorkers(b.r), b.cap))}</span><span class="wsp">${at.length ? `<span class="mute">${esc(at.join(', '))}</span>${b.lane ? ` · ${esc(laneW(b, b.lane))}` : ''}` : '<span class="mute">idle</span>'}</span>${ageCell(b)}${b.stale ? '<span class="wtag">stale</span>' : ''}</button>`; };
  return `<div class="wkpanel all" id="wk-panel" role="dialog" aria-label="Synced sessions, ${bs.length} other ${bs.length === 1 ? 'home' : 'homes'}" tabindex="-1">`
    + `${panelHead(`<b>Synced sessions</b><span class="mute">${bs.length} other ${bs.length === 1 ? 'home' : 'homes'}</span>`, false)}${bs.map(row).join('')}</div>`;
}
const rowOf = (h, name) => h?.norn?.projects?.find(r => r.project === name) ?? null;
const NOT_YET = 'not counted yet: the dashboard waits for its first count';
const cut = s => (s.length > 12 ? s.slice(0, 11) + '…' : s);
// header-agents S6 (SPEC section 3, the merged S3): the split by kind and why queued work waits, in words - each list row's tooltip, the
// phone sheet's visible line under a row with queued work, Total's tooltip and the list's foot line. The reasons follow the fill's own
// order (runs.mjs walkQueue: a pause holds starts; share.mjs slotVerdict: the project's max, then the pool's cap, then the reserves of
// the other projects that wait); a queue with none of them says no reason (it waits for the next fill, or for a condition of its own).
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const andList = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const extras = r => [...(r.helpers ? [`${r.helpers} helper${r.helpers === 1 ? '' : 's'} under them`] : []), ...(r.chat ? ['the chat'] : []), ...(r.checkin ? ['the check-in'] : [])];
/** a project's running split: `5 workers, 1 merge, 1 Codex, 2 helpers under them, the chat` (kinds at 0 left out); with its max (header-agents
 *  S7: the row's n/max in words) the workers part always, `0 of 8 workers` */
export const splitOf = (r, max = null) => [...(fin(max) ? [`${r.workers} of ${many(max, 'worker')}`] : r.workers ? [many(r.workers, 'worker')] : []), ...(r.merge ? [`${r.merge} merge`] : []), ...(r.codex ? [`${r.codex} Codex`] : []), ...(r.own ? [`${r.own} own-account`] : []), ...extras(r)].join(', ') || 'nothing running';
/** why a project's queued work waits (n = headcount.norn), or null: held by a pause, at its max, the pool full, a reserve kept for another */
export function waitWhy(n, r) {
  if (!r?.queued) return null;
  if (r.held) return 'held by a pause';
  if (atMax(r)) return `at its max (${r.ceiling})`;
  const cap = n?.workers?.cap; if (!fin(cap)) return null;
  if (n.workers.n >= cap) return `the pool full (${n.workers.n}/${cap})`;
  const kept = (n.projects ?? []).filter(p => p.project !== r.project && p.queued > 0 && !p.held && !atMax(p)).map(p => [p.project, Math.min(Math.max(0, (p.reserve ?? 0) - p.workers), p.queued)]).filter(([, k]) => k > 0);
  return kept.length && cap - n.workers.n <= kept.reduce((a, [, k]) => a + k, 0) ? `a reserve kept for ${andList(kept.map(([p]) => p))}` : null;
}
/** a list row's words: `norn: 5 workers, 1 merge, 1 Codex, 2 helpers under them, the chat; 4 queued: at its max (2)` */
export const rowWhy = (n, r) => { const y = waitWhy(n, r); return `${r.project}${r.pause ? ` (${PAUSED[r.pause]})` : ''}: ${splitOf(r, maxOf(n, r))}${r.queued ? `; ${r.queued} queued${y ? `: ${y}` : ''}` : ''}`; };
const capW = x => `${x.n}${fin(x.cap) ? ` of ${x.cap}` : ''}`;
/** Total's words: the whole computer, the own-account executors by name and cap, each waiting project's reason */
export function totalWhy(n) {
  const rs = n.projects ?? [], sum = k => rs.reduce((a, r) => a + (r[k] ?? 0), 0), waits = rs.map(r => [r, waitWhy(n, r)]).filter(([, y]) => y);
  const parts = [`${capW(n.workers)} workers`, `${capW(n.merge)} merge`, `${capW(n.codex)} Codex`, ...(n.own ?? []).map(x => `${x.name} ${capW(x)}`), ...extras({ helpers: sum('helpers'), chat: sum('chat'), checkin: sum('checkin') })];
  return `every project on this computer: ${parts.join(', ')}${n.queued ? `; ${n.queued} queued${waits.length ? `: ${waits.map(([r, y]) => `${r.project} ${r.queued} ${y}`).join(', ')}` : ''}` : ''}`;
}
const hm = at => { const d = new Date(at); return Number.isFinite(d.getTime()) ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '?'; };
/** the sessions Norn did not start (headcount.outside): the two counts, or why they are not known; at o.now, the page's clock at the strip
 *  answer (the refresher samples each minute; the headcount carries no sample time, dash-speed S11) */
export function outsideWords(x, o = {}) {
  const at = o.now ?? Date.now();
  if (!x) return `outside Norn: ${NOT_YET}`;
  if (!('unknown' in x)) return `outside Norn: Claude ${x.claude}, Codex ${x.codex}${x.agy ? `, Antigravity ${x.agy}` : ''} at ${hm(at)}`;
  const failed = /^the sample failed: ([\s\S]*)$/.exec(x.unknown);
  return `outside Norn: ${failed ? `sample failed at ${hm(at)}: ${failed[1]}` : x.unknown}`;
}
/** the open list's foot line: `3 queued are held: hemline is paused · outside Norn: Claude 2, Codex 0 at 18:07` */
export function footWords(h, o = {}) {
  const n = h?.norn, held = (n?.projects ?? []).filter(r => r.held).map(r => r.project);
  return [...(n?.held ? [`${n.held} queued ${n.held === 1 ? 'is' : 'are'} held: ${andList(held)} ${held.length === 1 ? 'is' : 'are'} paused`] : []), outsideWords(h?.outside, o)].join(' · ');
}
/** the closed box: legend Workers, the harness-agnostic totals line (named after this home while other homes are synced) and the combobox
 *  row (the picked project, Total, or no project yet), the synced sessions beside them; o.panel (a home id or 'all'): that open panel */
export function workersBox(h, o = {}) {
  const label = o.label ?? 'Total', order = o.order ?? [], pick = o.project ?? null, n = h?.norn, why = n ? null : NOT_YET;
  const self = h?.homes?.length && h.me ? h.me.name || `Home ${h.me.home}` : label;
  const tp = n ? totalPool(n) : null;
  const tot = n ? `<span class="wn">${nb(nOf(tp))}${fin(tp.cap) ? cells(segsOfTotal(n), tp.cap) : ''}</span>${st('merge', nb(nOf(n.merge)), 'px')}${st('queue', nb(n.queued))}`
    : `<span class="wn">${unk(why)}</span>${st('merge', unk(why), 'px')}${st('queue', unk(why))}`;
  const totT = n ? `${self}: ${totalWhy(n)}` : `${self}: ${why}`;
  const r = pick && pick !== 'all' ? rowOf(h, pick) : null;
  let row, aria;
  if (!pick) { row = '<span class="who"><span class="nm">no project yet</span></span><span class="wst wspan"></span>'; aria = 'No project yet'; }
  else if (pick === 'all') {
    const rs = n?.projects ?? [], work = rs.filter(x => ran(x) > 0).length, pz = rs.filter(x => x.pause).length, all = order.length || rs.length;
    row = `<span class="who"><span class="nm">${esc(label)}</span></span><span class="wst wspan">${nb(all)} <span class="mute">projects</span>${n ? ` · ${nb(work)} <span class="mute">working</span>${pz ? ` · ${nb(pz)} <span class="mute">paused</span>` : ''}` : ''}</span>`;
    aria = `${label}: all ${all} projects${n ? `, ${work} working${pz ? `, ${pz} paused` : ''}` : ''}`;
  } else if (!r) {
    const w = n ? `${pick} is not in the last count yet` : why;
    row = `<span class="who"><span class="nm">${esc(cut(pick))}</span></span><span class="wn">${unk(w)}</span>${st('merge', unk(w), 'px')}${st('queue', unk(w))}`; aria = `Project ${pick}: ${w}`;
  } else {
    const mx = atMax(r), w = allWorkers(r), pm = projectMax(n, r);
    row = `<span class="who">${mark(r)}<span class="nm">${esc(cut(pick))}</span>${r.pause ? '<span class="wtag">paused</span>' : ''}${deployTag(r.deploy, o.now ?? Date.now())}</span><span class="wn">${slotsOf(n, r, true)}</span>${st('merge', nb(r.merge), 'px')}${st('queue', nb(r.queued))}`;
    aria = `Project ${pick}${r.pause ? `, ${PAUSED[r.pause]}` : ''}: ${w} workers${fin(r.ceiling) && (r.codex ?? 0) + (r.own ?? 0) === 0 ? ` of its max ${r.ceiling}` : fin(pm) ? ` of the machine cap ${pm}` : ''}${mx ? ' (at its max)' : ''}, merge ${r.merge}, ${r.queued} queued${r.held ? `, ${r.held} of them held` : ''}${r.deploy ? `, ${deployWords(r.deploy, o.now ?? Date.now())}` : ''}`;
  }
  const act = o.open && o.active >= 0 ? ` aria-activedescendant="wk-opt-${o.active}"` : '';
  return `<fieldset class="wkbox" id="workers"><legend>Workers</legend><div class="wkg"><div class="wktot" title="${esc(totT)}"><span class="lab mute">${esc(cut(self))}</span>${tot}<span></span></div>`
    + `<button type="button" class="wkrow" id="wk-row" role="combobox" aria-haspopup="listbox" aria-controls="wk-list" aria-expanded="${!!o.open}"${act} aria-label="${esc(aria)}" title="${esc(`${aria} - click to pick a project`)}">${row}<span class="chev" aria-hidden="true"></span></button></div>`
    + `${syncedArea(h, o)}${o.open ? workersList(h, o) : ''}${o.panel === 'all' ? allPanel(h, o) : o.panel ? homePanel(h, o.panel, o) : ''}</fieldset>`;
}
/** the open list's options in their order: the every-project option ('all', named by the box's label) with 2 projects or more, as the
 *  picker had it; every project; + Add a project; Capacity settings */
export const listOpts = (order = [], label = 'Total') => [...(order.length > 1 ? [{ id: 'all', label }] : []), ...order.map(x => ({ id: x, label: x })), { id: '+add', label: '+ Add a project' }, { id: '+cap', label: 'Capacity settings' }];
/** the open list: a head of words, Total (with per-harness pools), one row per project (with running model chips), the synced sessions
 *  (every other home, ranked, a row each and a row per synced project under it: n/max and its lanes at work; the phone's form of the
 *  box's area), the foot line, the foot */
export function workersList(h, o = {}) {
  const label = o.label ?? 'Total', order = o.order ?? [], pick = o.project ?? null, n = h?.norn, bs = homesOf(h, o), opts = listOpts(order, label), why = n ? null : NOT_YET;
  const tp = n ? totalPool(n) : null;
  const opt = (id, cls, inner, title) => { const i = opts.findIndex(x => x.id === id); return `<div class="lr${cls}${i === o.active ? ' act' : ''}" role="option" id="wk-opt-${i}" data-pick="${esc(id)}" aria-selected="${id === pick}"${title ? ` title="${esc(title)}"` : ''}>${inner}</div>`; };
  const num = v => `<span class="n mono">${esc(v)}</span>`, unk3 = w => `<span class="wn">${unk(w)}</span>${['', ''].map(() => `<span class="n">${unk(w)}</span>`).join('')}`;
  const prow = name => {
    const r = rowOf(h, name);
    if (!r) return opt(name, '', `<span></span><span class="who"><span class="nm">${esc(name)}</span></span>${unk3(n ? `${name} is not in the last count yet` : why)}`, name);
    const mx = atMax(r);
    const why = rowWhy(n, r);
    return opt(name, '', `<span>${mark(r)}</span><span class="who"><span class="nm">${esc(name)}</span>${r.pause ? '<span class="wtag">paused</span>' : ''}${mx ? '<span class="wtag">max</span>' : ''}</span><span class="wn">${slotsOf(n, r, false)}</span>${num(r.merge)}${num(r.queued)}${modelChips(r)}${r.queued ? `<span class="wwhy">${esc(why)}</span>` : ''}`, why);
  };
  const total = order.length > 1 ? opt('all', ' fix', `<span></span><span class="who"><span class="nm">${esc(label)}</span><span class="mute">all ${order.length} projects</span></span>${n ? `<span class="wn">${nb(nOf(tp))}${fin(tp.cap) ? cells(segsOfTotal(n), tp.cap) : ''}</span>${num(nOf(n.merge))}${num(n.queued)}${poolChips(n)}` : unk3(why)}`, n ? `${label}: ${totalWhy(n)}` : `${label}: ${why}`) : '';
  const off = order.filter(x => (h?.unsynced ?? []).includes(x)), on = order.filter(x => !off.includes(x));
  const covers = !off.length ? 'Its work on every project.' : !on.length ? 'No project is synced: its work is not known.' : `Its work on ${on.join(', ')} only: ${off.length > 3 ? 'the other projects are' : `${off.join(' and ')} ${off.length === 1 ? 'is' : 'are'}`} not synced.`;
  const homeRow = x => `<button type="button" class="lr fix info wsh" data-home="${esc(x.home)}" aria-haspopup="dialog" title="${esc(`${homeWords(x)} - click to open ${x.name}'s panel`)}"><span>${runMk(x.running)}</span><span class="who"><span class="nm">${esc(x.name)}</span>${ageCell(x, ' ago')}${x.stale ? '<span class="wtag">stale</span>' : ''}</span><span class="wn">${nb(nMax(allWorkers(x.r), x.cap))}${cells(segsOfRow(x.r), x.cap ?? allWorkers(x.r))}</span>${num(x.r.merge)}${num(x.queued)}</button>`
    + x.projects.map(p => `<div class="lr fix info wsj"><span></span><span class="who"><span class="nm">${esc(p.project)}</span><span class="mute">${esc(p.runs.length ? p.runs.map(r => laneW(x, r)).join(', ') : 'idle')}</span></span><span class="wn">${nb(nMax(p.n, p.max))}${cells(segsOfRow(p.r), p.max ?? p.n)}</span>${num(p.merge)}${num(p.queued)}</div>`).join('')
    + staleNote(x);
  const home = bs.length ? `<div class="wsyncl" role="group" aria-label="Synced sessions"><div class="wsign"><span class="wsyn" aria-hidden="true">⇄</span><span>Synced sessions</span></div>${bs.map(homeRow).join('')}<div class="wnote">${esc(covers)}</div></div>` : '';
  return `<div class="wklist${order.length > 8 ? ' long' : ''}" id="wk-list" role="listbox" aria-label="Projects and their workers"><span class="grip" aria-hidden="true"></span>`
    + `<div class="lr hd fix" aria-hidden="true"><span></span><span>project</span><span>workers</span><span class="n">merge</span><span class="n">queue</span></div>${total}`
    + `<div class="scr" role="group" aria-label="Projects">${order.map(prow).join('')}</div>${home}`
    + `<div class="wsum" id="wk-sum">${esc(footWords(h, o))}</div><div class="wfoot">${opt('+add', ' lnk', '+ Add a project')}${opt('+cap', ' lnk', 'Capacity settings')}</div></div>`;
}
/**
 * the Workers combobox's keys as one pure step (SPEC section 10): s = { open, active, pick, query, at, opts: [{ id, label }] }, k = { key,
 * alt, ctrl, meta, now } -> the next state. Closed: Enter, Space or Alt+Down opens on the picked option. Open: Up / Down move, Home / End
 * jump, typed letters jump to the next option whose label starts with them (700 ms without a key starts a new word), Enter or Space picks
 * (chose = its id; focus = give the row its focus back), Esc closes with the focus back, Tab closes without picking. Other keys: unchanged.
 */
export function listKey(s, k) {
  const n = s.opts.length, key = k.key, now = k.now ?? 0, at = i => Math.max(0, Math.min(n - 1, i));
  if (!s.open) return key === 'Enter' || key === ' ' || (key === 'ArrowDown' && k.alt) ? { ...s, open: true, active: Math.max(0, s.opts.findIndex(x => x.id === s.pick)), query: '', chose: null, focus: false } : s;
  if (key === 'ArrowDown') return { ...s, active: at(s.active + 1) };
  if (key === 'ArrowUp') return { ...s, active: at(s.active - 1) };
  if (key === 'Home') return { ...s, active: 0 };
  if (key === 'End') return { ...s, active: n - 1 };
  if (key === 'Enter' || key === ' ') return { ...s, open: false, chose: s.opts[s.active]?.id ?? null, focus: true, query: '' };
  if (key === 'Escape') return { ...s, open: false, chose: null, focus: true, query: '' };
  if (key === 'Tab') return { ...s, open: false, chose: null, focus: false, query: '' };
  if (key.length !== 1 || k.ctrl || k.meta) return s;
  const q = (s.query && now - (s.at ?? 0) < 700 ? s.query : '') + key.toLowerCase(), from = q.length === 1 ? s.active + 1 : s.active;
  for (let j = 0; j < n; j++) { const i = (from + j) % n; if (s.opts[i].label.toLowerCase().startsWith(q)) return { ...s, active: i, query: q, at: now }; }
  return { ...s, query: q, at: now };
}
/** the open synced panel's keys as one pure step, as listKey (header-agents S9): s = { panel, from } (from: what opened it, so the page gives
 *  that button its focus back), k = { key, shift, first, last } (first / last: the focus is on the panel's first / last focusable). Esc
 *  closes with the focus back; Tab past its last (Shift+Tab before its first) closes and lets the focus move on. Other keys: unchanged. */
export function panelKey(s, k) {
  if (!s.panel) return s;
  if (k.key === 'Escape') return { ...s, panel: null, focus: true };
  return k.key === 'Tab' && (k.shift ? k.first : k.last) ? { ...s, panel: null, focus: false } : s;
}

/** one value against a max -> a single bar, an optional tick at `mark` (a p90, a hand-off line); no data = a dash */
export function meter(v, max, mark, cls = '') {
  if (!fin(v) || !fin(max) || max <= 0) return '<span class="mute">-</span>';
  return `<div class="bar ${esc(cls)}" title="${esc(v)} of ${esc(max)}"><i style="width:${Math.min(100, 100 * v / max).toFixed(1)}%"></i>${fin(mark) ? `<u style="left:${Math.min(100, 100 * mark / max).toFixed(1)}%"></u>` : ''}</div>`;
}

/** minutes in the short form a narrow cell or an axis label reads: "56m", "3h", "1h40" */
export const fmtShort = m => { if (!fin(m)) return '-'; m = Math.max(0, Math.round(m)); const h = Math.floor(m / 60), r = m % 60; return !h ? `${r}m` : r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`; };
const pc = (x, top) => (100 * Math.max(0, Math.min(x, top)) / top).toFixed(1);
/**
 * A run's age as one bar (owner 11-24): the track is 2x the budget (the stop line), a tick at 1x; the fill is the time ran (amber past
 * 1x, red from 1.75x). top = the shared axis's end (the track's
 * width on it); tip = the status, on hover and for a screen reader. No ran or no budget: ''.
 */
export function ageBar({ ran, budget, top = null, tip = '', cls = '' }) {
  if (!fin(ran) || !fin(budget) || budget <= 0) return '';
  const end = 2 * budget, r = ran / budget, k = `abar${r > 1 ? ' over' : ''}${r >= 1.75 ? ' stop' : ''}${cls ? ` ${cls}` : ''}`;
  return `<span class="${esc(k)}" role="img" aria-label="${esc(tip)}" title="${esc(tip)}" style="width:${pc(end, fin(top) && top >= end ? top : end)}%"><i style="width:${pc(ran, end)}%"></i><u class="ab-1x" style="left:50%"></u></span>`;
}
const AX_STEPS = [5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1440];
/** the shared time axis above a column of age bars, 0..top minutes: at most 5 round labels (minutes, then hours) */
export function ageAxis(top) {
  if (!fin(top) || top <= 0) return '';
  const step = AX_STEPS.find(s => top / s <= 4) ?? Math.ceil(top / 4 / 1440) * 1440, ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
  return `<span class="aaxis" aria-hidden="true">${ticks.map(v => `<span style="left:${pc(v, top)}%">${v ? fmtShort(v) : '0'}</span>`).join('')}</span>`;
}

// UX review 6: every time chart says what it plots and over what - the y axis starts at a labelled 0 (the baseline) and its top is the
// largest value with its unit; the x axis names the first and last point and the period (n points / n days); the title is visible text.
const yAxis = (top, unit) => `<div class="wyax small mute" aria-hidden="true"><span>${esc(top)}${unit ? ` ${esc(unit)}` : ''}</span><span>0</span></div>`;
const chartTitle = (title, unit) => (title ? `<div class="small wtitle">${esc(title)}${unit ? ` <span class="mute">(${esc(unit)})</span>` : ''}</div>` : '');

/** points [{ label, value, cls? }] in time order -> one column each from a 0 baseline; the y axis 0 .. max (unit), the x axis first / last
 * label and the period (`per`: what one column is, e.g. 'day' -> "14 days") */
export function columns(points, { fmt = String, title = '', id = '', unit = '', per = 'point', showTitle = false } = {}) {
  const m = Math.max(0, ...points.map(p => (fin(p.value) ? p.value : 0)));
  const aria = `${title}${unit ? ` (${unit})` : ''}: ${points.map(p => `${p.label} ${fmt(p.value)}`).join(', ')}`;
  return `<div class="wcols"${id ? ` id="${esc(id)}"` : ''} role="img" aria-label="${esc(aria)}">${showTitle ? chartTitle(title, unit) : ''}<div class="wplot">${yAxis(fmt(m), unit)}<div class="wcolrow">${points.map(p => `<span class="wcol ${esc(p.cls ?? '')}" style="height:${w(p.value, m)}%" title="${esc(`${p.label}: ${fmt(p.value)}${unit ? ' ' + unit : ''}`)}"></span>`).join('')}</div></div>
    <div class="wcolax small mute"><span>${esc(points[0]?.label ?? '')}</span><span>${esc(`${points.length} ${per}${points.length === 1 ? '' : 's'}`)}</span><span>${esc(points.at(-1)?.label ?? '')}</span></div></div>`;
}

/** parts [{ key, label, value }] -> one bar split by value + a legend; colour class seg-<key> */
export function stack(parts, { fmt = String, id = '' } = {}) {
  const ps = parts.filter(p => fin(p.value) && p.value > 0), tot = ps.reduce((n, p) => n + p.value, 0) || 1;
  return `<div class="wstack"${id ? ` id="${esc(id)}"` : ''}><div class="insbar" role="img" aria-label="${esc(ps.map(p => `${p.label} ${fmt(p.value)}`).join(', '))}">${ps.map(p => `<span class="insseg seg-${esc(p.key)}" style="width:${(100 * p.value / tot).toFixed(2)}%" title="${esc(`${p.label} ${fmt(p.value)}`)}"></span>`).join('')}</div>
    <div class="small inslegend">${ps.map(p => `<span><i class="insdot seg-${esc(p.key)}"></i>${esc(p.label)} ${esc(fmt(p.value))}</span>`).join(' ')}</div></div>`;
}

/** cols [{ key, label, cards: [html], note?, more? }] -> a board: one column per state, its count in the header, the cards stacked (META-TEND P3: the ladder) */
export function board(cols, { id = '', aria = '' } = {}) {
  return `<div class="wboard"${id ? ` id="${esc(id)}"` : ''} role="list" aria-label="${esc(aria || cols.map(c => `${c.label} ${c.cards.length + (c.more || 0)}`).join(', '))}">${cols.map(c => `<section class="wbcol wb-${esc(c.key)}" role="listitem">
    <h4>${esc(c.label)} <b>${c.cards.length + (c.more || 0)}</b></h4>${c.cards.length ? c.cards.map(x => `<div class="wbcard">${x}</div>`).join('') : `<p class="small mute">${esc(c.note ?? 'none')}</p>`}${c.more ? `<p class="small mute">+${c.more} more</p>` : ''}</section>`).join('')}</div>`;
}

/** series [{ key, label, points: [{ x (a day, YYYY-MM-DD), y }] }] over `days` (the x axis, in order) -> one SVG line per series + a
 * legend with each series' last value (META-TEND P5: "is it growing forever?"); colour class ln-<n> (the --k series) */
export function lines(series, { days = [], fmt = String, id = '', title = '', unit = '' } = {}) {
  const W = 600, H = 150, P = 4, max = Math.max(1, ...series.flatMap(s => s.points.map(p => p.y)).filter(fin));
  const X = d => (days.length > 1 ? P + (W - 2 * P) * days.indexOf(d) / (days.length - 1) : W / 2), Y = v => H - P - (H - 2 * P) * v / max;
  const pts = s => s.points.filter(p => fin(p.y) && days.includes(p.x)).sort((a, b) => days.indexOf(a.x) - days.indexOf(b.x));
  const last = s => pts(s).at(-1);
  const aria = `${title}${unit ? ` (${unit})` : ''}, ${days[0] ?? ''} to ${days.at(-1) ?? ''}: ${series.map(s => `${s.label} ${last(s) ? fmt(last(s).y) : 'none'}`).join(', ')}`;
  const svg = series.map((s, i) => { const ps = pts(s); return `<g class="ln ln-${(i % 9) + 1}">${ps.length > 1 ? `<polyline points="${ps.map(p => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ')}"/>` : ''}${ps.map(p => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3"><title>${esc(`${s.label} ${p.x}: ${fmt(p.y)}`)}</title></circle>`).join('')}</g>`; }).join('');
  return `<div class="wlines"${id ? ` id="${esc(id)}"` : ''}><div class="wplot">${yAxis(fmt(max), unit)}<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(aria)}"><line class="lnax" x1="0" y1="${H - P}" x2="${W}" y2="${H - P}"/>${svg}</svg></div>
    <div class="wcolax small mute"><span>${esc(days[0] ?? '')}</span><span>${esc(`${days.length} day${days.length === 1 ? '' : 's'}`)}</span><span>${esc(days.at(-1) ?? '')}</span></div>
    <div class="small inslegend">${series.map((s, i) => `<span><i class="insdot ln-${(i % 9) + 1}"></i>${esc(s.label)} ${last(s) ? `<b>${esc(fmt(last(s).y))}</b>` : '-'}</span>`).join(' ')}</div></div>`;
}

// META-DOD 1 (DIR-68): a run's Definition of Ready (its brief's Scope / Tests / Done lines at norn run) and Definition of Done (Norn's
// own run-end check) as two chips with the evidence; ready = the start record's dod_ready, done = the end record's dod (null = not checked)
// a gate job also names its suite mode, files and time (lib/dod.mjs testLine: "gate: changed, 6 files, 41 s"; a cut run "209/227 files")
const dodSuite = (s, ms) => `gate: ${s.mode}${s.files == null ? '' : `, ${s.done < s.files ? `${s.done}/` : ''}${s.files} file${s.files === 1 ? '' : 's'}`}${ms != null ? `, ${Math.round(ms / 1000)} s` : ''}`;
export const dodTest = x => `${x.name} exit ${x.code}${x.counts ? `, ${x.counts.pass} pass ${x.counts.fail} fail` : ''}${x.suite ? ` (${dodSuite(x.suite, x.ms)})` : ''}`;
export function dodEvidence(ready, done) {
  const r = ready ? (ready.ok ? 'Ready: Scope / Tests / Done lines present' : `Ready: the brief lacks ${(ready.missing || []).join(', ')} (policy ${ready.mode})`) : null;
  const d = done ? `Done: ${done.ok ? 'green' : done.why}${(done.tests || []).length ? ` · ${done.tests.map(dodTest).join(' · ')}` : ''}` : null;
  return [r, d].filter(Boolean);
}
export function dodChips(ready, done, { evidence = false } = {}) {
  if (!ready && !done) return '';
  const [er, ed] = [ready ? dodEvidence(ready, null)[0] : '', done ? dodEvidence(null, done)[0] : ''];
  const one = (v, word, ev) => `<span class="chip ${v.ok ? 'ok' : 'bad'}" title="${esc(ev)}">${word} ${v.ok ? '✓' : '✗'}</span>`;
  const chips = [ready ? one(ready, 'Ready', er) : '', done ? one(done, 'Done', ed) : ''].filter(Boolean).join(' ');
  return `<span class="dod">${chips}</span>${evidence ? `<div class="small mute dodev">${dodEvidence(ready, done).map(esc).join('<br>')}</div>` : ''}`;
}
// META-DOD 3: a plan run's fresh-eyes review (agents.mjs node.critique): queued / running / reviewed ✓ (n findings) / review ✗ (its end)
export function critiqueWord(c) {
  const n = c.findings, done = c.state === 'exited' && c.outcome === 'done';
  return LIVE.includes(c.state) ? ['warn', `review ${c.state}`] : done ? ['ok', `reviewed ✓ (${n ?? '?'} finding${n === 1 ? '' : 's'})`] : ['bad', `review ✗ (${c.outcome ?? c.state})`];
}
export function critiqueChip(c) {
  if (!c) return '';
  const [cls, word] = critiqueWord(c);
  return ` <span class="dod"><span class="chip ${cls}" title="${esc(`${c.run}${c.file ? ': ' + c.file : ''}`)}">${word}</span></span>`;
}

// ---- owner list 2026-11-23 item 2 (SPEC dash-owner-1123 s.2): a real time-series chart, own SVG (no vendored library: string-testable,
// palette-locked). Axis ticks are Heckbert's "nice numbers" (Graphics Gems 1990, as d3-scale `ticks`); the window is focus + context
// (an overview strip, the d3-brush / ECharts dataZoom pattern). The viewBox keeps its aspect (meet), so a dot stays round; the plot clips
// at the window's edges plus a dot's radius, so an edge dot stays whole.
const niceNum = (x, round) => { const e = Math.floor(Math.log10(x)), f = x / 10 ** e;
  return (round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10)) * 10 ** e; };
/** lo..hi -> about n nice ticks covering it (the first <= lo, the last >= hi) */
export function niceTicks(lo, hi, n = 5) {
  if (!(hi > lo)) hi = lo + 1;
  const step = niceNum(niceNum(hi - lo, false) / (n - 1), true), out = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + step / 2; v += step) out.push(+v.toPrecision(12));
  return out;
}
const tickFmt = v => (Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `${+(v / 1e3).toFixed(2)}k` : `${+v.toFixed(2)}`);
const TC = { W: 600, H: 200, l: 44, r: 10, t: 10, b: 22, OH: 36 }, TPW = TC.W - TC.l - TC.r, TPH = TC.H - TC.t - TC.b;
const f1 = v => v.toFixed(1);
/** the window [x0, x1] (day indexes) clamped to 0..n-1, at least one day wide; null = everything */
export function clampView(v, n) {
  const hi = Math.max(0, n - 1);
  if (!v || !fin(v[0]) || !fin(v[1])) return [0, hi];
  const span = Math.min(hi, Math.max(Math.min(1, hi), v[1] - v[0])), x0 = Math.max(0, Math.min(hi - span, v[0]));
  return [x0, x0 + span];
}

/**
 * series [{ key, label, points: [{ x (YYYY-MM-DD), y, t? (y formatted) }] }] over `days` (the x axis, in order) -> one SVG chart: nice y
 * ticks + gridlines, day ticks, a line + round dots per series (colour class ln-<n>, n = its place), a per-day read-out (hover a day), an
 * overview strip with the window, a legend whose buttons toggle series, a Reset button. view [x0, x1] = the window in day indexes
 * (fractions allowed; null = all); hidden = the series keys not drawn. The aria label is the text summary.
 */
export function timeChart(series, { days = [], view = null, hidden = [], fmt = String, unit = '', id = '', title = '' } = {}) {
  const n = days.length, [x0, x1] = clampView(view, n), span = x1 - x0 || 1, all = x0 === 0 && x1 === Math.max(0, n - 1);
  const ix = new Map(days.map((d, i) => [d, i])), hid = new Set(hidden), inW = i => i >= x0 - 1e-9 && i <= x1 + 1e-9;
  const S = series.map((s, k) => ({ ...s, k: (k % 9) + 1, hidden: hid.has(s.key), pts: s.points.filter(p => fin(p.y) && ix.has(p.x)).map(p => ({ ...p, i: ix.get(p.x), t: p.t ?? fmt(p.y) })).sort((a, b) => a.i - b.i) }));
  const shown = S.filter(s => !s.hidden), win = s => s.pts.filter(p => inW(p.i));
  const ticks = niceTicks(0, Math.max(0, ...shown.flatMap(s => win(s).map(p => p.y))) || 1), top = ticks.at(-1);
  const X = i => (n > 1 ? TC.l + TPW * (i - x0) / span : TC.l + TPW / 2), Y = v => TC.t + TPH * (1 - v / top), base = TC.t + TPH;
  const lastOf = s => win(s).at(-1), cid = `tcclip-${id || 'chart'}`, from = days[Math.ceil(x0 - 1e-9)] ?? '', to = days[Math.floor(x1 + 1e-9)] ?? '';
  const aria = `${title}${unit ? ` (${unit})` : ''}, ${from} to ${to}: ${S.map(s => (s.hidden ? `${s.label} hidden` : `${s.label} ${lastOf(s)?.t ?? 'none'}`)).join(', ')}`;
  const grid = ticks.map(v => `<line class="tcgrid" x1="${TC.l}" y1="${f1(Y(v))}" x2="${TC.W - TC.r}" y2="${f1(Y(v))}"/><text class="tcy" x="${TC.l - 6}" y="${f1(Y(v) + 4)}" text-anchor="end">${esc(tickFmt(v))}</text>`).join('');
  const step = [1, 2, 7, 14, 28, 56].find(s => span / s <= 7) ?? Math.ceil(span / 7), xi = [];
  for (let i = Math.ceil(x0 - 1e-9); i <= Math.floor(x1 + 1e-9); i++) if ((n - 1 - i) % step === 0) xi.push(i);
  const xax = xi.map(i => `<text class="tcx" x="${f1(X(i))}" y="${TC.H - 6}" text-anchor="${X(i) > TC.W - 40 ? 'end' : X(i) < TC.l + 20 ? 'start' : 'middle'}">${esc(days[i].slice(5))}</text>`).join('');
  const bw = n > 1 ? TPW / (span + 1) : TPW, hov = [];
  for (let i = Math.ceil(x0 - 1e-9); i <= Math.floor(x1 + 1e-9); i++) {
    const on = shown.map(s => [s, s.pts.find(p => p.i === i)]).filter(([, p]) => p), hx = Math.max(TC.l, X(i) - bw / 2);
    if (on.length) hov.push(`<rect class="tchov" x="${f1(hx)}" y="${TC.t}" width="${f1(Math.min(bw, TC.W - TC.r - hx))}" height="${TPH}"><title>${esc(`${days[i]}: ${on.map(([s, p]) => `${s.label} ${p.t}`).join(' · ')}`)}</title></rect>`);
  }
  const lines = shown.map(s => `<g class="ln ln-${s.k}" clip-path="url(#${cid})">${s.pts.length > 1 ? `<polyline points="${s.pts.map(p => `${f1(X(p.i))},${f1(Y(p.y))}`).join(' ')}"/>` : ''}${win(s).map(p => `<circle cx="${f1(X(p.i))}" cy="${f1(Y(p.y))}" r="3"><title>${esc(`${s.label} ${p.x}: ${p.t}`)}</title></circle>`).join('')}</g>`).join('');
  // the overview: every shown series over every day on its own scale, the window drawn on it (dragged by the element)
  const om = Math.max(1, ...shown.flatMap(s => s.pts.map(p => p.y))), OX = i => (n > 1 ? TC.l + TPW * i / (n - 1) : TC.l + TPW / 2), OY = v => TC.OH - 3 - (TC.OH - 6) * v / om;
  const wx = n > 1 ? OX(x0) : TC.l, ww = n > 1 ? TPW * (x1 - x0) / (n - 1) : TPW;
  const ov = `<svg class="tcov" viewBox="0 0 ${TC.W} ${TC.OH}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><rect class="tcovbg" x="${TC.l}" y="1" width="${TPW}" height="${TC.OH - 2}"/>${shown.map(s => (s.pts.length > 1 ? `<g class="ln ln-${s.k}"><polyline points="${s.pts.map(p => `${f1(OX(p.i))},${f1(OY(p.y))}`).join(' ')}"/></g>` : '')).join('')}<rect class="tcwin" x="${f1(wx)}" y="1" width="${f1(Math.max(4, ww))}" height="${TC.OH - 2}"/></svg>`;
  const legend = S.map(s => `<button type="button" class="tcleg ln-${s.k}" data-series="${esc(s.key)}" aria-pressed="${!s.hidden}"><i class="insdot ln-${s.k}"></i>${esc(s.label)} ${s.hidden ? '<span class="mute">hidden</span>' : lastOf(s) ? `<b>${esc(lastOf(s).t)}</b>` : '-'}</button>`).join('');
  return `<div class="tchart"${id ? ` data-chart="${esc(id)}"` : ''}><div class="tchead"><span class="small wtitle">${esc(title)}${unit ? ` <span class="mute">(${esc(unit)})</span>` : ''}</span><span class="small mute">${esc(from)} to ${esc(to)}</span><button type="button" class="tcreset"${all ? ' disabled' : ''} title="show every day (or double-click, or the 0 key)">Reset</button></div>
    <svg class="tcplot" viewBox="0 0 ${TC.W} ${TC.H}" preserveAspectRatio="xMidYMid meet" role="img" tabindex="0" aria-label="${esc(aria)}"><defs><clipPath id="${esc(cid)}"><rect x="${TC.l - 4}" y="0" width="${TPW + 8}" height="${TC.H}"/></clipPath></defs>${grid}<line class="lnax" x1="${TC.l}" y1="${base}" x2="${TC.W - TC.r}" y2="${base}"/>${xax}${hov.join('')}${lines}</svg>
    ${ov}<div class="small mute tchint">wheel or pinch = zoom · drag = pan · drag the strip = move the window · +, -, arrows, 0</div><div class="small inslegend tclegend">${legend}</div></div>`;
}

/** the zoom window and the hidden series of every <norn-chart>, by chart id: a stream repaint renders a new element, which takes these up */
export const CHART_VIEWS = new Map();
/** timeChart wrapped in <norn-chart>: the data rides in a JSON script child (each point with its formatted value `t`); the kept window applies */
export function nornChart(series, opts = {}) {
  const fmt = opts.fmt ?? String, st = CHART_VIEWS.get(opts.id), data = series.map(s => ({ key: s.key, label: s.label, points: s.points.map(p => ({ x: p.x, y: p.y, t: p.t ?? fmt(p.y) })) }));
  const json = JSON.stringify({ series: data, days: opts.days ?? [], unit: opts.unit ?? '', title: opts.title ?? '', id: opts.id ?? '' }).replace(/</g, '\\u003c');
  return `<norn-chart id="${esc(opts.id ?? '')}"><script type="application/json">${json}</script>${timeChart(data, { ...opts, view: st?.view ?? null, hidden: st?.hidden ?? [] })}</norn-chart>`;
}

// ---- SPEC dash-owner-1123 s.1.4: the outlier chart - the slowest N as ranked bars, then every point on a log axis; past Tukey's upper
// fence (Q3 + 1.5 IQR, the box-plot standard; Tukey 1977) is marked `out`, a point whose max is over 3x its median is marked `spread`.
/** values -> { q1, q3, fence }: quartiles by linear interpolation (type 7, as d3.quantile / numpy); no value = null */
export function tukey(values) {
  const s = values.filter(fin).sort((a, b) => a - b);
  if (!s.length) return null;
  const q = p => { const h = (s.length - 1) * p, lo = Math.floor(h); return s[lo] + (h - lo) * ((s[lo + 1] ?? s[lo]) - s[lo]); }, q1 = q(0.25), q3 = q(0.75);
  return { q1, q3, fence: q3 + 1.5 * (q3 - q1) };
}
/** points [{ id, label, value (a median), max? }] -> the ranked top N + the log strip; every bar and dot a button with data-act = act, data-id */
export function outliers(points, { fmt = String, unit = '', top = 15, id = '', act = '' } = {}) {
  const ps = points.filter(p => fin(p.value));
  if (!ps.length) return '';
  const t = tukey(ps.map(p => p.value)), out = p => p.value > t.fence, spread = p => fin(p.max) && p.value > 0 && p.max / p.value > 3;
  const cls = p => `${out(p) ? ' out' : ''}${spread(p) ? ' spread' : ''}`, attrs = p => `${act ? ` data-act="${esc(act)}"` : ''} data-id="${esc(p.id)}"`;
  const why = p => `${p.label}: ${fmt(p.value)}${fin(p.max) ? `, max ${fmt(p.max)}` : ''}${out(p) ? ' · past the fence' : ''}${spread(p) ? ' · slow sometimes (max over 3x the median)' : ''}`;
  const ranked = [...ps].sort((a, b) => b.value - a.value).slice(0, top), m = ranked[0].value;
  // the log axis: whole decades from the smallest positive value to the largest (a zero sits on the left edge)
  const pos = ps.filter(p => p.value > 0).map(p => p.value), a = pos.length ? Math.floor(Math.log10(Math.min(...pos))) : 0, b0 = pos.length ? Math.ceil(Math.log10(Math.max(...pos))) : 1;
  const b = b0 > a ? b0 : a + 1, L = v => (100 * (Math.log10(Math.min(10 ** b, Math.max(v, 10 ** a))) - a) / (b - a)).toFixed(1), nOut = ps.filter(out).length, nSp = ps.filter(spread).length;
  const aria = `${ps.length} measured, Q1 ${fmt(t.q1)}, Q3 ${fmt(t.q3)}, fence ${fmt(t.fence)}, ${nOut} past the fence, ${nSp} slow sometimes`;
  return `<div class="wout"${id ? ` id="${esc(id)}"` : ''} role="group" aria-label="${esc(aria)}"><ol class="wobars">${ranked.map(p => `<li><button type="button" class="wobar${cls(p)}"${attrs(p)} title="${esc(why(p))}"><span class="wbn">${esc(p.label)}</span><span class="bar"><i style="width:${w(p.value, m)}%"></i></span><b class="mono">${esc(fmt(p.value))}</b></button></li>`).join('')}</ol>
    <div class="small wtitle">All ${ps.length} measured (log${unit ? ` ${esc(unit)}` : ''}) <span class="mute">fence ${esc(fmt(t.fence))}</span> · outliers (${nOut})${nSp ? ` · <span class="mute">slow sometimes (${nSp})</span>` : ''}</div>
    <div class="wostrip"><span class="woq" style="left:${L(t.q1)}%" title="${esc(`Q1 ${fmt(t.q1)}`)}"></span><span class="woq" style="left:${L(t.q3)}%" title="${esc(`Q3 ${fmt(t.q3)}`)}"></span><span class="wofence" style="left:${L(t.fence)}%" title="${esc(`fence ${fmt(t.fence)} (Q3 + 1.5 IQR)`)}"></span>${ps.map(p => `<button type="button" class="wodot${cls(p)}"${attrs(p)} style="left:${L(p.value)}%" title="${esc(why(p))}" aria-label="${esc(why(p))}"></button>`).join('')}</div>
    <div class="woax small mute"><span>${esc(fmt(10 ** a))}</span><span>${esc(fmt(10 ** b))}</span></div></div>`;
}

// ---- <norn-chart>: the browser half of nornChart (defined only where custom elements exist, so node imports this module as-is). Its own
// listeners (the web-platform way, as GitHub's <relative-time>): wheel / pinch zoom around the pointer, drag pan, the overview window
// drag, double-click / Reset / 0 = everything, + / - / arrows. Every change repaints through timeChart and lands in CHART_VIEWS.
if (globalThis.customElements && !globalThis.customElements.get('norn-chart')) {
  globalThis.customElements.define('norn-chart', class extends HTMLElement {
    connectedCallback() {
      try { this.data = JSON.parse(this.querySelector('script[type="application/json"]')?.textContent || 'null'); } catch { this.data = null; }
      if (!this.data) return;
      if (CHART_VIEWS.has(this.id)) this.paint();
      if (this.wired) return;
      this.wired = true; this.ptrs = new Map();
      this.addEventListener('wheel', e => { const c = this.at(e, '.tcplot'); if (c === null) return; e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.25 : 0.8, c); }, { passive: false });
      this.addEventListener('pointerdown', e => this.down(e)); this.addEventListener('pointermove', e => this.move(e));
      for (const k of ['pointerup', 'pointercancel']) this.addEventListener(k, e => { this.ptrs.delete(e.pointerId); if (!this.ptrs.size) this.drag = null; });
      this.addEventListener('dblclick', e => { if (e.target.closest('.tcplot, .tcov')) this.set(null); });
      this.addEventListener('click', e => { const g = e.target.closest('.tcleg'); if (e.target.closest('.tcreset')) this.set(null);
        else if (g) { const h = new Set(this.st.hidden); if (!h.delete(g.dataset.series)) h.add(g.dataset.series); this.st.hidden = [...h]; this.paint(); } });
      this.addEventListener('keydown', e => { if (e.target.closest('button')) return; const [x0, x1] = this.view(), s = x1 - x0, c = (x0 + x1) / 2;
        const go = { '+': () => this.zoom(0.8, c), '=': () => this.zoom(0.8, c), '-': () => this.zoom(1.25, c), '_': () => this.zoom(1.25, c),
          ArrowLeft: () => this.set([x0 - s / 10, x1 - s / 10]), ArrowRight: () => this.set([x0 + s / 10, x1 + s / 10]), 0: () => this.set(null) }[e.key];
        if (go) { e.preventDefault(); e.stopPropagation(); go(); } });
    }
    get st() { let s = CHART_VIEWS.get(this.id); if (!s) CHART_VIEWS.set(this.id, s = { view: null, hidden: [] }); return s; }
    get n() { return this.data.days.length; }
    view() { return clampView(this.st.view, this.n); }
    set(v) { const c = v && clampView(v, this.n); this.st.view = c && (c[0] > 0 || c[1] < this.n - 1) ? c : null; this.paint(); }
    zoom(f, c) { const [x0, x1] = this.view(), s = x1 - x0 || 1, ns = Math.min(this.n - 1, Math.max(Math.min(1, this.n - 1), s * f)), a = c - (c - x0) * ns / s; this.set([a, a + ns]); }
    // a pointer in the viewBox units of the svg matching sel; at() = that place as a day index on the main plot (null = not over it)
    vb(e, sel) { const m = this.querySelector(sel)?.getScreenCTM(); return m ? new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()) : null; }
    at(e, sel) { if (!e.target.closest?.(sel)) return null; const p = this.vb(e, sel), [x0, x1] = this.view(); return p ? x0 + (p.x - TC.l) / TPW * (x1 - x0) : null; }
    down(e) {
      const ov = e.target.closest('.tcov'); if (!ov && !e.target.closest('.tcplot')) return;
      this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { this.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has no capture: the drag still works while over the chart */ }
      if (ov) { const p = this.vb(e, '.tcov'), v = this.view(), i = p ? (p.x - TC.l) / TPW * (this.n - 1) : v[0]; if (i < v[0] || i > v[1]) { const h = (v[1] - v[0]) / 2; this.set([i - h, i + h]); } }
      const ps = [...this.ptrs.values()], two = ps.length > 1, sc = this.querySelector(ov ? '.tcov' : '.tcplot')?.getScreenCTM()?.a || 1;
      this.drag = { ov: !!ov, x: e.clientX, v: this.view(), sc, dist: two ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0,
        mid: two ? this.at({ target: e.target, clientX: (ps[0].x + ps[1].x) / 2, clientY: (ps[0].y + ps[1].y) / 2 }, '.tcplot') : null };
    }
    move(e) {
      const d = this.drag; if (!d || !this.ptrs.has(e.pointerId)) return;
      this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [x0, x1] = d.v, s = x1 - x0, ps = [...this.ptrs.values()];
      if (ps.length > 1 && d.dist && d.mid !== null) { const ns = s * d.dist / (Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) || 1), a = d.mid - (d.mid - x0) * ns / (s || 1); this.set([a, a + ns]); return; }
      const dx = (e.clientX - d.x) / d.sc / TPW, di = d.ov ? dx * (this.n - 1) : -dx * s;
      this.set([x0 + di, x1 + di]);
    }
    paint() {
      const old = this.querySelector('.tchart'); if (!old) return;
      const had = this.contains(document.activeElement), t = document.createElement('div');
      t.innerHTML = timeChart(this.data.series, { ...this.data, view: this.st.view, hidden: this.st.hidden });
      old.replaceWith(t.firstElementChild); if (had) this.querySelector('.tcplot')?.focus();
    }
  });
}
