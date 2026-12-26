// The small cells every page shares - formatters, chips, the run / lane lines, the feed head and activity: moved down out of ui.mjs so
// that ui.mjs and pages/*.mjs both import them and no import goes back up (pages -> ui.mjs -> pages was a cycle).
import { meter, hoChip, fin, exClass } from './widgets.mjs';
import { esc } from './docs.mjs';
import { fmtDur } from './activity.mjs';
import { diffBlock } from './diffview.mjs';
import { iconSvg } from './norn/dwarf.mjs';
import { proseLine } from './prose.mjs';
// esc, fin and exClass have one home each (docs.mjs, widgets.mjs); a page takes them from here with the other cells
export { esc, fin, exClass };
// ---------- formatting ----------
export const dash = '<span class="mute">-</span>';
export const int = n => fin(n) ? Math.round(n).toLocaleString('en-US') : '-';
export const pct = (n, d = 1) => fin(n) ? `${n.toFixed(d)} %` : '-';
export const mTok = n => !fin(n) ? '-' : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`;
export function fmtMin(m) {
  if (!fin(m)) return '-';
  m = Math.max(0, Math.round(m));
  // past 48 h the hours stop reading at a glance: days + hours (stage NAV item 5)
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}
// ---------- the one filter-chip row every page uses (Lanes, Runs, Slop, Context, Ledger, Spend ...) ----------
// label = the group's aria-label; bs = [{ act, data: { show: 'x', ... }, text, n?, on, title? }]: a pressed chip filters, its <b> is the count.
// A page handles its own data-act; the look (.fchips, button.hf[aria-pressed]) lives once, in base.css.
export const filterChips = (label, bs, cls = '') => `<span class="fchips${cls ? ` ${cls}` : ''}" role="group" aria-label="${esc(label)}">${bs.map(b => `<button class="hf" data-act="${esc(b.act)}"${Object.entries(b.data || {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')} aria-pressed="${!!b.on}"${b.title ? ` title="${esc(b.title)}"` : ''}>${esc(b.text)}${fin(b.n) ? ` <b>${int(b.n)}</b>` : ''}</button>`).join('')}</span>`;
// the ONE place a time is formatted (bug 2, 2026-11-20): the viewer's local wall time, no zone letter - the records keep UTC, the
// reader sees their own clock. fmtTime: today "22:34", another day "10-30 22:20", another year "2025-10-30 22:20"; fmtDate: "2026-11-20"
const p2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export function fmtTime(iso, now = Date.now()) {
  const t = Date.parse(iso ?? ''); if (!Number.isFinite(t)) return '-';
  const d = new Date(t), hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`, day = ymd(d), today = ymd(new Date(now));
  return day === today ? hm : `${day.slice(0, 4) === today.slice(0, 4) ? day.slice(5) : day} ${hm}`;
}
export const fmtDate = iso => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? ymd(new Date(t)) : '-'; };
/** a run's dwarf (DWARVES 3.3): its display name, bold, a link to its dossier (?tab=dwarves&dwarf=<id>; index.html opens it in the page);
 * its stored look (3.4, the row's d.look) as the 16 px icon on a tile before the name, inside the link so the two never wrap apart; the
 * icon is aria-hidden (the name says who). No look (another home's run): the name alone. */
export const dwarfName = d => (d ? ` <a class="aname" href="?tab=dwarves&amp;dwarf=${esc(encodeURIComponent(d.id))}" data-dwarf="${esc(d.id)}">${d.look ? `<span class="dwarf-tile" aria-hidden="true">${iconSvg(d.look)}</span>` : ''}${esc(d.name)}</a>` : '');
/** who ran a run: its dwarf, else its kind word (a check-in, a merge, a run from before the crew) - never a blank */
export const runWho = (d, kw) => (d ? dwarfName(d) : kw ? ` <span class="mute">${esc(kw)}</span>` : '');
export const chip = (cls, txt) => `<span class="chip ${esc(cls)}">${esc(txt ?? cls)}</span>`;
// The catalogue's Claude aliases (the strip's model_aliases, set by index.html): a run launched on an alias (`fable[1m]`) names its
// version like a pinned run (`claude-fable-5-2[1m]`); a `[1m]` suffix is kept, an unknown value shows as given.
let MODEL_ALIASES = Object.create(null);
export const setModelAliases = m => { MODEL_ALIASES = Object.assign(Object.create(null), m); };
const fullModel = v => { const m = String(v).match(/^(.*?)(\[1m\])?$/i); return MODEL_ALIASES[m[1]] ? MODEL_ALIASES[m[1]] + (m[2] ?? '') : v; };
export function exChip(ex, rawModel, effort) {
  const model = rawModel && fullModel(rawModel);
  const t = [ex, model && ex && String(model).startsWith(ex + '-') ? String(model).slice(ex.length + 1) : model].filter(Boolean).join(' ') + (effort && effort !== '-' ? ` · ${effort}` : '');
  return t ? chip(exClass(ex), t) : dash;
}
// Lane / run state text -> chip class + short word (lanes.mjs text grammar, design 5).
export function stateOf(text) {
  const t = String(text ?? '');
  if (t.startsWith('running') && t.includes(' - heartbeat late')) return ['warn', 'heartbeat late'];   // lanes.mjs: alive, its .hb behind
  if (t.startsWith('running')) return ['running', 'running'];
  if (t.startsWith('parked')) return ['parked', 'parked'];
  if (t === 'exited: DONE') return ['done', 'DONE'];
  if (t.startsWith('exited: STOPPED')) return ['stopped', 'STOPPED'];
  if (t.startsWith('exited: HANDOFF')) return ['handoff', 'HANDOFF'];
  if (t.startsWith('exited: no-result')) return ['no-result', 'no-result'];
  if (t.startsWith('exited: crash')) return ['bad', 'crash'];
  if (t === 'lost') return ['lost', 'lost'];
  if (t.startsWith('killed')) return ['bad', 'killed'];
  if (t.startsWith('waiting')) return ['warn', 'waiting'];
  if (t === 'no runs') return ['idle', 'no runs'];
  if (t.startsWith('shipped')) return ['done', 'shipped'];   // OVERVIEW-TRUTH (5): the lane's work is on main
  if (t.startsWith('withdrawn')) return ['idle', 'withdrawn'];
  return ['idle', t || '-'];
}
export const projTag = (ctx, p) => ctx.project === 'all' && p ? `<span class="id">${esc(p)}</span> ` : '';
// NORN-DASH-1123 item 6: the homes' display names (the strip's home_names, set by index.html); the id stays the key, a home with no name shows its id
let HOME_NAMES = Object.create(null);
export const setHomeNames = m => { HOME_NAMES = Object.assign(Object.create(null), m); };
export const homeName = id => HOME_NAMES[id] || id;
// When a project's tick next starts something. Under its "Pause everything" a tick ends before every step (pausemode.mjs stopsTick), and Slop said "the next tick starts the
// fixer" below that header. index.html hands in the pauses of each strip answer with the words that stand on the page (words): a pause alone paints no page again
let PAUSES = new Map();
const tickWords = p => (PAUSES.get(p) === 'all' ? 'the first tick after the pause' : 'the next tick');
export const nextTick = p => `<span data-next-tick="${esc(p)}">${tickWords(p)}</span>`;
export const setPauses = (projects, words = []) => { PAUSES = new Map(projects.map(x => [x.project, x.pause])); for (const w of words) w.textContent = tickWords(w.dataset.nextTick); };
export const homeChip = x => (x?.home ? `<span class="chip onhome" title="${esc(HOME_NAMES[x.home] ? `home ${x.home} (${HOME_NAMES[x.home]})` : `home ${x.home}`)}">on ${esc(homeName(x.home))}</span> ` : '');
export const pendingChips = x => (x?.pending || []).map(e => `<span class="chip pending" title="written here, applied once home ${esc(e.primary)} relays it">${esc(`${PAST[e.ev] ?? e.ev} on ${e.home}, pending ${e.primary}`)}</span>`).join(' ');
/** the worst of { page: 'ok'|'warn'|'bad'|null } states; null when none is known */
export const worstState = st => Object.values(st || {}).filter(v => v in RANK).reduce((w, v) => (w === null || RANK[v] > RANK[w] ? v : w), null);
// META-CTX-ENFORCE R1 (DIR-56): ONE context cell - the CURRENT context (last request) on a bar to the hard max, the tick = the hand-off
// line of the run's role (NORN-CTX-1M: "(1M tier)" when the run's model has the 1M window); red past the hand-off line, a chip naming which line it passed; the peak beside it when it was higher
export function ctxMeter(n, { codexNote = false } = {}) {
  if (!fin(n.ctx)) return `<span class="small mute">${codexNote && String(n.executor ?? '').startsWith('codex') ? 'n/a (codex: tokens at end)' : '-'}</span>`;
  const lim = fin(n.ctx_limit) ? n.ctx_limit : null, hard = fin(n.ctx_hard) ? n.ctx_hard : null;
  const over = hard && n.ctx >= hard ? 'over' : lim && n.ctx >= lim ? 'hot' : '';
  const flag = over === 'over' ? ` ${chip('bad', 'past hard max')}` : over === 'hot' ? ` ${chip('bad', 'past hand-off')}` : '';
  const peak = fin(n.ctx_peak) && n.ctx_peak > n.ctx ? ` · peak ${kTok(n.ctx_peak)}` : '';
  return `<span class="ctxm${over ? ' ' + over : ''}">${meter(n.ctx, Math.max(hard ?? 150000, n.ctx), lim, over)}<span class="small mute">${kTok(n.ctx)} ctx${lim ? ` / hand-off ${kTok(lim)}${/_1m$/.test(n.ctx_role ?? '') ? ' (1M tier)' : ''}` : ''}${hard ? ` · max ${kTok(hard)}` : ''}${peak}</span>${flag}</span>`;
}
// RM-37: a run row's pause action (Runs + Lanes, the menu's hand-offs) from its pauseState: Pause a running work run (the safe pause
// order), pausing once asked, Resume a paused hand-off (its resume queued first)
export const pauseAct = (pz, project, run) => { const at = `data-project="${esc(project)}" data-run="${esc(run)}"`;
  return pz === 'running' ? `<button class="ghost" data-act="run-pause" ${at} title="Ask ${esc(run)} to stop at a clean point and hand off">Pause</button>`
    : pz === 'asked' ? chip('warn', 'pausing') : pz === 'handoff' ? `<button data-act="run-resume" ${at} title="Queue the resume of ${esc(run)} first">Resume</button>` : ''; };
// worker-speed: "tok/s 42 · model 35 % · tests 40 %" (the server's words; a live run's are its last 10 min)
export const speedLine = s => !s ? '' : `<div class="speed small mute" title="output tokens per second of model time; shares of the run's wall time${s.rolling ? ', last 10 min' : ''} (norn speed)">${esc(s.line)}${s.rolling ? ' (10 min)' : ''}</div>`;
/**
 * RM-39 item 5: the lane overview card - one component on the Lanes name and the Runs page's Lane cell. Hover (desktop) or focus / tap
 * (keyboard, phone) opens it over the row under the name, never over the row's buttons; Esc closes it (index.html); on a phone it is
 * a bottom sheet (CSS). `label` = what opens it (the lane name, or the Lane cell's link). line is the lane's one line - what it is
 * doing, why, who moves it next - and last and next are facts of its state, all as its row on Lanes says them (server.mjs cardOf:
 * lanestate.mjs's answer, the run before, and what is queued beside it or Norn's rule), never a second reading: they stand together at
 * the top, never under g, the row's own progress (runs-size S1: the answer says it once, on the row, not again on its card).
 */
export function laneCard(c, label, g) {
  if (!c) return label;
  const src = c.source ? `<span class="mute"> (${esc(c.source.id)})</span>` : '';
  return `<span class="lhov">${label}<div class="lcard" role="dialog" aria-label="${esc(`Lane ${c.lane}`)}">
    <div><b>${esc(c.lane)}</b> ${c.type ? chip('idle', c.type) : ''}</div>${c.line ? `<div class="small lc-line">${esc(c.line)}</div>` : ''}${c.last || c.next ? `<div class="small mute">${esc([c.last, c.next ? `next: ${c.next}` : null].filter(Boolean).join(' · '))}</div>` : ''}
    <div class="small">${c.objective ? `${esc(c.objective)}${src}` : chip('warn', c.finding ?? 'no recorded driver')}</div>${c.output ? `<div class="small mute">${esc(c.output)}</div>` : ''}
    ${g ? `<div class="small"><b>${esc(c.stage ?? '')}</b>: ${esc(g.line)}</div>${progDetail(g)}` : ''}</div></span>`;
}
// MERGE-FIRST (4): "done, not merged: N (oldest Xh)" - the finished work not on its way to main yet (Lanes, Plan); over
// policy.merge.backlog_max it warns: the check-in lands work before it starts new lanes
// backlog-error S2: a project's failed deliverables read leaves its count unknown - its words, never the number (a calm 0 hid a full queue)
export const backlogLine = b => (!b ? '' : `<p class="small backlog">${b.error ? `${chip('bad', 'done, not merged: could not be read')} <span class="mute">${esc(b.error)}</span>` : b.pending ?'<span class="mute">done, not merged: counting ...</span>'
  : `${chip(b.over ? 'warn' : b.n ? 'idle' : 'ok', b.text)}${b.over ? ` <span class="mute">over ${int(b.max)}: new lanes wait while finished work lands</span>` : ''}`}</p>`);
/** the findings of one run or one class of work (the header's chips: lib/pagechips.mjs [{ severity, why }]) as one chip in the worst one's colour; go = where it links */
export function findingsChip(rows, go = null) {
  if (!rows?.length) return '';
  const cls = rows.some(r => r.severity === 'high') ? 'bad' : rows.some(r => r.severity === 'medium') ? 'warn' : 'idle';
  const t = plural(rows.length, 'finding'), title = esc(`${t}: ${rows[0].why}`);
  return go ? ` <button class="lnk gchip" ${goAttrs(go)} title="${title}">${chip(cls, t)}</button>` : ` <span class="gchip" title="${title}">${chip(cls, t)}</span>`;
}
export function renderFeedHead(h) {
  const st = h.state === 'exited' ? `exited: ${OUTCOME[h.outcome] ?? h.outcome ?? 'no-result'}` : h.state;
  const [cls, word] = stateOf(st);
  const over = fin(h.elapsed_min) && fin(h.budget_min) && h.elapsed_min > h.budget_min;
  const c = h.commit;
  return `<div class="fh-top">${dwarfName(h.dwarf)}<span class="id">${esc(h.run)}</span>${h.dwarf ? '' : runWho(null, h.kind_word)}${h.lane ? `<span class="tag">${esc(h.lane)}</span>` : ''}${chip(cls, word)}${h.marker ? chip(MARK[h.marker] ?? 'idle', h.marker) : ''}</div>${h.handoff ? `<div class="fh-ho">${hoChip(h.handoff, h.run)}</div>` : ''}
   <div class="fh-ex">${exChip(h.executor, h.model, h.effort)}${h.role === 'helper' ? ' <span class="tag">helper</span>' : ''}</div>
   <div class="kv small fh-kv"><span class="mute">elapsed</span><span>${fmtMin(h.elapsed_min)}${fin(h.budget_min) ? ` of ${fmtMin(h.budget_min)} budget` : ''}${fin(h.budget_min) ? meter(h.elapsed_min, Math.max(h.budget_min, h.elapsed_min ?? 0), h.budget_min, over ? 'over' : '') : ''}</span>
   <span class="mute">context</span><span>${fin(h.ctx) ? ctxMeter(h) : kTok(h.ctx)}${fin(h.ctx_window) ? ` <span class="small mute">(window ${kTok(h.ctx_window)})</span>` : ''}</span>
   <span class="mute">last commit</span><span>${c ? `<span class="mono">${esc(c.sha)}</span> ${esc(c.subject)} <span class="mute">${fmtMin(c.age_min)} ago</span>` : dash}</span></div>`;
}
// readable-text S4: the worker's own words (the words kinds, text and step) are the kind of text a run summary is - chips, path chips and
// values (px: the run's prose keys, pageProse); a tool, marker or error line is a command or a fact and stays as written
const WORDS = ['text', 'step'];
export function renderFeedEvent(e, px = {}) {
  const k = FEED_KINDS.includes(e.kind) ? e.kind : 'text', diff = k === 'tool' && (e.name === 'Edit' || e.name === 'Write') ? editDiff(e.input) : '';
  const tid = k === 'tool' && e.id ? ` data-tid="${esc(e.id)}"` : '', line = `<span class="ts">${hms(e.ts)}</span><span class="fk">${esc(k === 'tool' ? e.name ?? 'tool' : k)}</span><span class="fs">${WORDS.includes(k) ? proseLine(e.summary ?? '', px) : esc(e.summary)}</span><span class="dur"></span>`;
  return diff ? `<details class="fl fl-x k-${k}"${tid}><summary>${line}</summary>${diff}</details>` : `<div class="fl k-${k}"${tid}>${line}</div>`;
}

export function renderActivity(v, o = {}) {
  const n = v.now, sec = (k, open, head, body) => `<details class="fa-sec" data-k="${k}"${open ? ' open' : ''}><summary>${head}</summary>${body}</details>`;
  const now = `<section class="fa-now" id="fa-now">${n ? `<div><b>Now</b> <span class="fa-sent">${esc(n.text)}</span>${n.since && !o.ended ? ` <span class="mute" id="fa-dur" data-since="${esc(n.since)}">${esc(fmtDur(n.secs))}</span>` : ''}${n.more > 0 ? ` <span class="small mute">+${int(n.more)} more running</span>` : ''}</div>` : '<div class="mute">nothing yet</div>'}
    ${v.words?.text ? `<div class="fa-words small" title="its latest own words, ${esc(hms(v.words.ts))}">${proseLine(v.words.text, o.prose)}</div>` : ''}</section>`;
  const p = v.plan, pdone = p.items.filter(i => i.state === 'done').length;
  const plan = p.items.length ? sec('plan', true, `<b>Plan</b> <span class="small mute">${int(pdone)} of ${int(p.items.length)} done · ${p.source === 'todos' ? 'its todo list' : "the brief's items (done = stated in its NOTES)"}</span>`,
    `<ol class="fa-plan small">${p.items.map(i => `<li class="fa-p-${i.state}">${chip(i.state === 'done' ? 'ok' : i.state === 'current' ? 'run' : 'idle', i.state)} ${esc(i.text)}</li>`).join('')}</ol>`) : '';
  const f = v.files, nf = f.read.length + f.edited.length + f.created.length;
  const fileRow = r => `<li><button class="ghost fa-file" data-act="feed-doc" data-path="${esc(r.path)}" title="${esc(r.path)}">${esc(r.rel)}</button>
    <span class="small mute">${[r.reads ? plural(r.reads, 'read') : '', r.edits ? plural(r.edits, 'edit') : '', r.writes ? plural(r.writes, 'write') : ''].filter(Boolean).join(' · ')} · ${esc(hms(r.last))}</span>
    ${r.diffs.length ? `<details class="fa-diff" data-k="d:${esc(r.path)}"><summary class="small">${r.group === 'created' ? 'content' : plural(r.diffs.length, 'edit')}</summary>${r.diffs.map(d => `<div class="small mute">${esc(hms(d.ts))}${d.all ? ' · every match' : ''}${d.lines ? ` · ${int(d.lines)} lines` : ''}</div>${editDiff(d.write ? { content: d.new } : { old_string: d.old, new_string: d.new })}`).join('')}</details>` : ''}</li>`;
  const grp = (k, label, rows) => (rows.length ? `<h4 class="small" id="fa-g-${k}">${label} <span class="mute">${int(rows.length)}</span></h4><ul class="fa-files">${rows.slice(0, 60).map(fileRow).join('')}</ul>${rows.length > 60 ? `<p class="small mute">+${int(rows.length - 60)} more</p>` : ''}` : '');
  const files = sec('files', true, `<b>Files</b> <span class="small mute">${int(nf)} touched this run · tap one to open it in Docs</span>`,
    nf ? grp('edited', 'Edited', f.edited) + grp('created', 'Created', f.created) + grp('read', 'Read', f.read) : '<p class="small mute">none yet</p>');
  const tests = v.cmds.filter(c => c.tests), cmdRow = c => { const [cls, word] = CMD_CHIP[c.outcome] ?? ['idle', c.outcome];
    return `<li class="fa-cmd">${chip(cls, word)}${c.tests ? ` ${chip(c.tests.fail ? 'bad' : 'ok', testWords(c.tests))}` : ''} <code class="fa-c">${esc(c.cmd)}</code> <span class="small mute">${esc(hms(c.ts))}${fin(c.secs) ? ` · ${esc(fmtDur(c.secs))}` : ''}</span></li>`; };
  const cmds = sec('cmds', false, `<b>Commands and tests</b> <span class="small mute">${int(v.cmds.length)} commands · ${int(tests.length)} test runs${tests[0] ? ` · last: ${esc(testWords(tests[0].tests))}` : ''}</span>`,
    v.cmds.length ? `<ul class="fa-cmds">${v.cmds.slice(0, 40).map(cmdRow).join('')}</ul>${v.cmds.length > 40 ? `<p class="small mute">+${int(v.cmds.length - 40)} older</p>` : ''}` : '<p class="small mute">none yet</p>');
  const commits = sec('commits', true, `<b>Commits</b> <span class="small mute">${int(v.commits.length)} this run</span>`,
    v.commits.length ? `<ul class="fa-commits small">${v.commits.map(c => `<li>${c.sha ? `<span class="mono">${esc(c.sha)}</span> ` : ''}${esc(c.subject)} <span class="mute">${esc(hms(c.ts))}</span></li>`).join('')}</ul>` : '<p class="small mute">none yet</p>');
  return `<div class="fa" id="fa">${now}${plan}${files}${cmds}${commits}</div>`;
}

const kTok = n => fin(n) ? `${Math.round(n / 1000)}k` : '-';
// RM-46 S3 (SPEC 3.3, 4.7): a row another home wrote = an "on b" chip (that home commits its changes); an event written here on it and not
// yet committed by its home = "answered on a, pending b" (the server's foreign(): home, pending [{ ev, home, primary }])
const PAST = { answer: 'answered', say: 'said', archive: 'archived', unarchive: 'unarchived', revoke: 'revoked', overrule: 'overruled', edit: 'edited', move: 'moved', link: 'linked', unlink: 'unlinked', drop: 'dropped', reopen: 'reopened' };
const RANK = { ok: 0, warn: 1, bad: 2 };
// OVERVIEW-TRUTH (4): the scope words of a page's figures - what the page shows (one project or all) vs the machine / account
export const scopeWords = ctx => (ctx.project === 'all' ? 'all projects' : ctx.project ? `project ${ctx.project}` : 'this project');
/** RM-39: a run's progress against its brief (progress.mjs runProgress) in detail: the checklist with its evidence, the pace, why slow, the
 *  alarms in words and the owner's moves */
export const progDetail = g => !g ? '' : `<ol class="prog-items small">${g.items.map(it => `<li class="prog-${esc(it.state)}"><span aria-hidden="true">${ITEM_MARK[it.state]}</span> ${esc(it.title)}<span class="mute"> - ${esc(it.state)}${it.evidence ? `: ${esc(it.evidence)}` : ''}</span></li>`).join('')}</ol>
  <div class="small"><b>Pace</b> ${esc(g.pace.words)}</div>${g.slow?.line ? `<div class="small"><b>Why</b> ${esc(g.slow.line)}</div>` : ''}
  ${(g.alarms || []).map(a => `<div class="small prog-alarm">${chip(a.cls === 'runaway' ? 'bad' : 'warn', a.cls)} ${esc(a.words)}<div class="mute">${esc(a.numbers)}</div><div>${a.ruled ? `${esc(a.ruled)}. ` : ''}You can: ${esc(a.act.join(' / '))}</div></div>`).join('')}`;
/** a link to where a finding is fixed: data-go (the tab) + the tab's own target (a file + line, a doc, an element id; finding: pinned in the file Docs opens) */
export const goAttrs = go => [`data-go="${esc(go.tab)}"`, go.sub ? `data-gosub="${esc(go.sub)}"` : '', go.ins ? `data-goins="${esc(go.ins)}"` : '', go.line ? `data-goline="${esc(go.line)}"` : '',
  go.doc !== undefined ? `data-godoc="${esc(go.doc)}"` : '', go.jump ? `data-gojump="${esc(go.jump)}"` : '', go.finding ? `data-gofinding="${esc(go.finding)}"` : ''].filter(Boolean).join(' ');
const OUTCOME = { done: 'DONE', stopped: 'STOPPED', handoff: 'HANDOFF' };
const MARK = { DONE: 'done', STOPPED: 'stopped', HANDOFF: 'handoff' };
const hms = ts => { const t = Date.parse(ts ?? ''); if (!Number.isFinite(t)) return ''; const d = new Date(t); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };   // the feed's seconds, local like fmtTime
const FEED_KINDS = ['tool', 'text', 'step', 'marker', 'error'];
// RM-36: an Edit / Write line opens to its diff (old -> new; a Write: its content as added lines), drawn by the shared diff component (RM-35)
const editDiff = i => (i && (typeof i.new_string === 'string' || typeof i.content === 'string')
  ? diffBlock({ before: i.old_string ?? '', after: i.new_string ?? i.content ?? '' }, { title: String(i.file_path ?? '').split(/[\\/]/).pop(), sub: typeof i.new_string === 'string' ? 'edit' : 'write', cls: 'fxdiff' }) : '');
// RM-36: the activity view (activity.mjs activityView) - Now (the open call as a sentence, how long, the worker's latest words),
// Plan, Files (Read / Edited / Created; a file opens in the Docs reader, an edited one shows its edits), Commands (duration,
// outcome, test counts), Commits. A component: the feed drawer paints it, a lane's page can embed it. <details data-k> keep their
// open state across repaints (the page restores them by key). o.prose: the run's prose keys for the latest words (readable-text S4).
const CMD_CHIP = { ok: ['ok', 'ok'], error: ['bad', 'failed'], background: ['idle', 'background'] };
const testWords = t => `${int(t.pass ?? 0)} pass, ${int(t.fail)} fail${t.failed?.length ? ` - ${t.failed[0]}${t.failed.length > 1 ? ` (+${t.failed.length - 1})` : ''}` : ''}`;
// NAME-W2 item 5: '1 run' / '2 runs'; a share of the week that is not known says so (never '- of week')
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** the Claude runs a $ figure leaves out (billing.mjs no_cost), said beside it; '' for none */
export const noCost = n => (n ? `without ${plural(n, 'run')} that recorded no cost` : '');
const ITEM_MARK = { done: '✓', doing: '…', todo: '·', skipped: '⊘' };
// ---------- run-closure S4: where a run's or a lane's work is (closure.mjs; the page invents no state, mark or word) ----------
// four shapes that differ without colour (SPEC 2.5): check in a ring, arrow in a ring, triangle, square; the muted ring for dropped
const MARK_SVG = { 'check-ring': '<circle cx="8" cy="8" r="6.5"/><path d="M5 8.3l2.1 2.1L11 6.3"/>', 'arrow-ring': '<circle cx="8" cy="8" r="6.5"/><path d="M4.8 8h6M8.6 5.6L11 8l-2.4 2.4"/>',
  triangle: '<path d="M8 1.8l6.6 12H1.4z"/><path d="M8 6.2v3.6M8 11.6v.4"/>', square: '<rect x="2" y="2" width="12" height="12" rx="1"/><path d="M5 8h6"/>', ring: '<circle cx="8" cy="8" r="6.5"/>' };
const TONE = { green: 'ok', amber: 'warn', red: 'bad', blue: 'run', muted: 'mute' };
export const closureMark = m => !m ? '' : `<svg class="cmark" data-shape="${esc(m.shape)}" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" style="color:var(--${TONE[m.tone] ?? 'mute'})">${MARK_SVG[m.shape] ?? ''}</svg>`;
/** the work cell of a run (Runs): the closure's mark and its words; c = runClosure */
export const closureCell = c => !c ? '' : `<span class="closure c-${esc(c.state)}">${closureMark(c.mark)}<span>${esc(c.words)}</span></span>`;
// lane-state S2b: a lane's work or delivery fact has a tone (lanestate.mjs whereOf) and the tone is its mark, in the shapes a run's
// closure has: on main, on its way, off main or lost, not checked or uncommitted, dropped. A fact with no tone has no mark
const TONE_SHAPE = { green: 'check-ring', blue: 'arrow-ring', red: 'triangle', amber: 'square', muted: 'ring' };
/** the work cell of a lane (Lanes): one fact as the row says it (lanes.mjs laneRows said: { key, tone, words }) - its mark and words */
export const factCell = f => `<span class="closure c-${esc(f.tone ?? 'none')}">${TONE_SHAPE[f.tone] ? closureMark({ shape: TONE_SHAPE[f.tone], tone: f.tone }) : ''}<span>${esc(f.words)}</span></span>`;
/** ahead / behind main ("+3 / -286"), "branch gone", or a dash: b = a closure's branch (or a branchesView row) */
export const aheadCell = b => !b ? dash : b.exists === false ? '<span class="small mute">branch gone</span>' : fin(b.ahead) || fin(b.behind) ? `<span class="mono small">+${b.ahead ?? '?'} / -${b.behind ?? '?'}</span>` : dash;
// minutes since an ISO time (null when it does not parse)
export const minsSince = (iso, now) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? (now - t) / 60000 : null; };
// a picked art image (the asset map) - Norn look only, and only where the page passes its asset function (none in node)
export const art = (ctx, name, cls = '') => (ctx.look === 'norn' && ctx.art ? ctx.art(name, cls) : '');
