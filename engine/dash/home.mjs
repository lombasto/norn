// META-CONTROLLER C2 (SPEC sec. 8 + 10, owner Q-25 = Look 3 "Thread home"): the controller's thread - your messages, the controller's,
// check-in events, runs, merges, needs-you cards and shots in ONE time-ordered list with filters. Since X2c (DEC-a-903) it lives in the
// controller window (cwindow.mjs) on every page; the page that drew it with side columns is gone.
// Pure: the same module runs in the browser (/home.mjs) and in node --test. homeEvents assembles (the server feeds it the thread
// file, the run records, the ledger entries and the inbox rows); threadRow / renderThread draw its rows, chatFold folds the chat's lines
// one at a time - the conversation view (chatview.mjs, controller-window L3) is the component built on them; chatHead its head (the picker and the session's numbers, X2b); sideBox and the rows the inbox panel's Now and Orders views. C3: approval cards (Approve once / Deny -> POST /api/chat/approve)
// and done cards (Undo -> POST /api/chat/undo) come from the chat profile's outbox lines; a card without a verb keeps its button disabled.
import { dodChips, hoChip } from './widgets.mjs';   // META-DOD 1: a run's Ready / Done chips; the live hand-off chip
import { dwarfName, runWho, fmtTime, plural } from './cells.mjs';   // DWARVES 3.3: who ran a run
import { renderProse } from './prose.mjs';   // readable-text S5: the one renderer of a text (the Inbox's), no linker of its own
import { icon } from './icons.mjs';   // cw-looks B4: the window's icons on its Retry, its "..." head's buttons; B5: the run rows', the options' star
import { picStrip } from './pics.mjs';   // pictures-view S2: the one picture strip (a line's, a question's, an option's)
import { endEv, runEnd, runEndMs } from '../lib/runchain.mjs';
import { imagePaths } from '../lib/pictext.mjs';   // pictures-view S5: the pictures a text names (the doors judge the same paths)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fin = v => typeof v === 'number' && Number.isFinite(v);
const kTok = n => (fin(n) ? `${Math.round(n / 1000)}k` : '-');

// [filter id, label]; a filter shows one category (everything = all). Categories: chat (you + controller), needs, checkin, run, merge
export const HOME_FILTERS = [['all', 'everything'], ['talk', 'you + controller'], ['needs', 'needs you'], ['checkin', 'check-ins'], ['run', 'runs'], ['merge', 'merges']];
const FILTER_CAT = { talk: 'chat', needs: 'needs', checkin: 'checkin', run: 'run', merge: 'merge' };

/** The page's URL of a text file in the Docs reader (index.html tabUrl; server: GET /api/docs part=file, the same roots). GET /api/file
 *  serves images only: a hand-off's markdown got 415 there */
const docUrl = (project, p) => `/?project=${encodeURIComponent(project)}&tab=docs&doc=${encodeURIComponent(`path:${p}`)}`;

const tool = n => String(n ?? 'tool').replace(/^mcp__norn__/, '');
const startTs = r => r.history?.find(h => h.ev === 'start')?.ts ?? null;

// ---------- META-HOME-POLISH R1: a check-in event is ONE line from the records it wrote, never its ledger prose ----------
const FACT_KEYS = ['reviewed', 'ruled', 'alarms', 'dispatched', 'asked', 'landed'];
/** items (the fold's: records + runs, and the guard's) -> Map run id -> [[history event, its item]] for every event stamped with a run, in ONE pass.
 * home-speed S1: the Home asked checkinFacts per check-in line of the ledger's tail (up to 400), each a scan of every history event:
 * most of a live answer's time. */
export function stampedBy(items = []) {
  const m = new Map();
  for (const it of items) for (const h of it.history || []) if (h.run) { const a = m.get(h.run); if (a) a.push([h, it]); else m.set(h.run, [[h, it]]); }
  return m;
}
/**
 * The facts one check-in run left in the records: every history event stamped run = that check-in. items: the fold's items (records +
 * runs) and the guard's, whose log is its own. -> { reviewed, ruled (decisions), alarms (the guard's it ruled), dispatched, asked, landed }
 * (ids, in record order, once). A check-in reviewing an earlier check-in is bookkeeping, not counted.
 */
export const checkinFacts = (run, items = []) => factsOf(run ? stampedBy(items).get(run) : []);
function factsOf(stamped = []) {
  const f = Object.fromEntries(FACT_KEYS.map(k => [k, []])), evs = [...stamped];
  evs.sort((a, b) => (a[0].seq ?? 0) - (b[0].seq ?? 0) || String(a[0].ts).localeCompare(String(b[0].ts)));
  const add = (k, id) => { if (!f[k].includes(id)) f[k].push(id); };
  for (const [h, it] of evs) {
    if (it.kind === 'run') {
      if (it.data?.kind === 'checkin') continue;
      if (h.ev === 'review') add('reviewed', it.id);
      else if (h.ev === 'start' || h.ev === 'queue') add('dispatched', it.id);
      else if (h.ev === 'landed') add('landed', it.id);
    } else if (h.ev === 'create' && it.kind === 'decision') add('ruled', it.id);
    else if (h.ev === 'create' && it.kind === 'question') add('asked', it.id);
    else if (h.ev === 'rule' && it.kind === 'guard') add('alarms', it.id);
  }
  return f;
}
const ids3 = ids => ids.slice(0, 3).join(', ') + (ids.length > 3 ? ` +${ids.length - 3}` : '');
/** facts -> the one line ("reviewed RUN-31 · ruled DEC-9 · ruled 2 alarms · dispatched RUN-41"), "nothing to rule" when it wrote nothing; null without facts. */
export function checkinLine(f) {
  if (!f) return null;
  const parts = FACT_KEYS.filter(k => (f[k] || []).length).map(k => (k === 'alarms' ? `ruled ${plural(f.alarms.length, 'alarm')}` : `${k} ${ids3(f[k])}`));
  return parts.length ? parts.join(' · ') : 'nothing to rule';
}
// the check-in run that wrote a ledger line: the latest one started by the line's minute (+1, the ledger is minute-precise). The check-in types
// that minute itself: 669 of 1590 lines of two live ledgers stand more than a minute after its end, the last one 15 min. So an ended one is
// taken for an hour after its end; a lost one wrote nothing later, and one with no end counts for 30 min
function checkinRunAt(ts, checkins) {
  const t = Date.parse(ts ?? ''); if (!Number.isFinite(t)) return null;
  let best = null;
  for (const c of checkins) if (c.start <= t + 60000 && (c.end === null ? c.start >= t - 30 * 60000 : c.end >= t - (c.lost ? 1 : 60) * 60000) && (!best || c.start > best.start)) best = c;
  return best;
}

/** The project the dashboard opens on: the URL's, else the viewer's last pick (still registered), else the first that needs you, else the first. */
export function pickProject(projects = [], { url = null, saved = null } = {}) {
  const has = n => projects.some(p => p.name === n);
  if (url && (url === 'all' || has(url))) return url;
  if (saved && has(saved)) return saved;
  return (projects.find(p => (p.needs ?? 0) > 0) ?? projects[0])?.name ?? null;
}

// controller-window L3: a tool row's short argument from the tool line's input (the chat thread keeps the input, not the transcript's summary;
// harness/common.mjs argSummary reads node:fs's module and cannot load in the page) - the first known key, else the first string, one line
const ARG = ['file_path', 'command', 'pattern', 'path', 'url', 'query', 'skill', 'description', 'prompt'];
export const shortArg = (inp = {}) => { const v = ARG.map(k => inp?.[k]).find(x => typeof x === 'string' && x.trim()) ?? Object.values(inp ?? {}).find(x => typeof x === 'string' && x.trim()) ?? '';
  const t = v.split(/\r?\n/).map(x => x.trim()).find(Boolean) ?? ''; return t.length > 80 ? t.slice(0, 79) + '…' : t; };
const VERDICT = v => (v.verdict === 'approve' ? 'approved' : v.why === 'timeout' ? 'timeout' : 'denied');
/**
 * controller-window L3: the chat thread's lines folded one at a time - homeEvents folds a whole thread with it, the conversation view
 * (chatview.mjs) each line the stream brings. fold.line(l, i) -> { add: a new event | null, update: [events changed in place] } (a verdict
 * decides its card, an undone line its done card, a result closes its tool, the next session's first usage fills its hand-off divider, the
 * turn's end closes a tool left open). One row per tool: its name, short argument, and once closed its duration (result ts - tool ts).
 * An idle stop that is still the newest row follows the process: a window that opens starts it with no message (again: since when it is open),
 * the next idle stop closes it again - one row, not one per window opened.
 */
export function chatFold() {
  const cards = new Map(), dones = new Map(), dividers = new Map(), moved = new Map(), tools = new Map(), open = new Set(), none = { add: null, update: [] };   // tools: by id (its result closes it); open: every tool not closed
  const at = ts => { const v = Date.parse(ts ?? ''); return Number.isFinite(v) ? v : null; };
  let last = null;   // the newest row
  return { line(l, i) {
    const key = `c${i}`, add = (e, update = []) => { last = e ?? last; return { add: e, update }; }, upd = (...e) => ({ add: null, update: e.filter(Boolean) });
    if (last?.kind === 'stop' && last.why === 'idle' && (l.kind === 'start' || (l.kind === 'stop' && l.why === 'idle'))) { last.again = l.kind === 'start' ? l.ts : null; return upd(last); }
    if (l.kind === 'approval') { const e = { key, ts: l.ts, cat: 'needs', kind: 'approval', id: l.id, title: l.title ?? '', text: l.text ?? '', command: l.command ?? null,
      timeout_min: l.timeout_min ?? null, expires: l.expires ?? null, state: 'pending', line: i }; cards.set(l.id, e); return add(e); }
    if (l.kind === 'verdict') { const e = cards.get(l.id); if (e) { e.state = VERDICT(l); e.cat = 'chat'; } return upd(e); }
    if (l.kind === 'done') { const e = { key, ts: l.ts, cat: 'chat', kind: 'done', title: l.title ?? '', lines: l.lines || [], undo: l.undo ?? null, undone: false, line: i }; dones.set(i, e); return add(e); }
    if (l.kind === 'undone') { const e = dones.get(l.line); if (e) e.undone = true; return upd(e); }
    if (l.kind === 'show') return add({ key, ts: l.ts, cat: 'chat', kind: 'show', path: l.path ?? '', caption: l.caption ?? null, images: l.image ? [l.path] : [], excerpt: l.excerpt ?? null });
    if (l.kind === 'owner') return add({ key, ts: l.ts, cat: 'chat', kind: 'you', text: l.text ?? '' });
    if (l.kind === 'norn') return add({ key, ts: l.ts, cat: 'chat', kind: 'norn', text: l.text ?? '', cmd: l.cmd ?? null });   // META-CHAT-CONTROLS R1: Norn's answer to a command
    if (l.kind === 'text') return add({ key, ts: l.ts, cat: 'chat', kind: 'controller', text: l.text ?? '', images: imagePaths(l.text) });
    // controller-window E1: a wake - his words it carried (qsay: his on that question only) and the one thin line of what Norn told the controller
    if (l.kind === 'qsay') return add({ key, ts: l.ts, cat: 'chat', kind: 'qsay', q: l.q ?? null, text: l.text ?? '' });
    if (l.kind === 'event') return add({ key, ts: l.ts, cat: 'chat', kind: 'norn-event', text: l.text ?? '' });
    if (l.kind === 'tool') { const e = { key, ts: l.ts, cat: 'chat', kind: 'tool', id: l.id ?? null, name: tool(l.name), arg: shortArg(l.input), since: at(l.ts), ms: null, done: false, error: false };
      if (e.id) tools.set(e.id, e); open.add(e); return add(e); }
    if (l.kind === 'result') { const e = tools.get(l.id); if (!e) return none; tools.delete(l.id); open.delete(e);
      const t = at(l.ts); Object.assign(e, { done: true, error: !!l.is_error, ms: e.ms ?? (t !== null && e.since !== null ? t - e.since : null) }); return upd(e); }
    if (l.kind === 'turn' || l.kind === 'stop' || l.kind === 'interrupt') { const shut = [...open]; tools.clear(); open.clear(); for (const e of shut) e.done = true;   // cut off: ended, no duration
      // The tool row shows a cross, not the result text. A turn that ended there has no stop line of its own.
      if (l.kind === 'turn' && l.subtype === 'tool_failed') return add({ key, ts: l.ts, cat: 'chat', kind: 'stop', error: l.error }, shut);
      const own = l.kind === 'interrupt' ? { key, ts: l.ts, cat: 'chat', kind: 'interrupt' } : l.kind === 'stop' && l.why !== 'handoff' ? { key, ts: l.ts, cat: 'chat', kind: 'stop', why: l.why ?? null, code: l.code ?? null } : null;   // L2: the owner's Stop
      return add(own, shut); }
    // RM-b-106 S3: a takeover is ONE divider - its hand-off's done line lends it the file, its segment line is not drawn
    if (l.kind === 'handoff' && l.phase === 'done' && l.takeover) { moved.set(l.n, l.file ?? null); return none; }
    if (l.kind === 'takeover') { const c = l.carried || {}, n = l.handoff ?? null;
      return add({ key, ts: l.ts, cat: 'chat', kind: 'takeover', from: l.from?.executor ?? null, to: l.to?.executor ?? null, by: l.by ?? null, cause: l.cause ?? null, until: l.until ?? null, n, threads: c.threads ?? 0, holds: c.holds ?? 0, cards: c.cards ?? 0, file: n ? moved.get(n) ?? null : null }); }
    if (l.kind === 'handoff' && l.phase === 'done') { const c = l.carried || {}, e = { key, ts: l.ts, cat: 'chat', kind: 'handoff', n: l.n ?? null, threads: c.threads ?? 0, holds: c.holds ?? 0,
      cards: c.cards ?? 0, ctx_from: l.ctx ?? null, ctx_to: null, forced: !!l.forced, file: l.file ?? null }; dividers.set(l.seg + 1, e); return add(e); }
    if (l.kind === 'usage' && dividers.get(l.seg)?.ctx_to === null) { const e = dividers.get(l.seg); e.ctx_to = l.ctx ?? null; return upd(e); }   // the new session's first context
    if (l.kind === 'segment' && l.why !== 'handoff' && l.why !== 'takeover') return add({ key, ts: l.ts, cat: 'chat', kind: 'segment', n: l.n ?? null, why: l.why ?? null });
    return none;
  } };
}
/**
 * One time-ordered thread. o: { thread (chat lines), runs (run items of the records fold), items (all items of the fold and the guard's, for
 * the check-in facts; default runs), merges (dlvmerge.mjs mergeNews), opened (Map run id -> the PR it opened), ledger (ledger entries: kind and ts are read), needs (inbox rows),
 * count (the newest N, default 300) } -> [{ key, ts, cat, kind, ... }]. Check-in runs are not items (their ledger line is, with the facts line of the run that wrote it);
 * helpers neither; a merge is its deliverable's recorded merge, never the end of a MERGE run (a run like any other: it opened the PR, a median 68 min before the merge on
 * 21 December); only what needs you now (no answered-not-applied rows).
 * home-speed S1: a run row names its dwarf by id (the answer's `dwarves` map holds each name and look once: the look on every row was a
 * quarter of the bytes); a check-in row is its facts line at the time its run started - its ledger text is the expand's, loaded on its
 * first open by the time typed in the line (entry; checkinFull).
 */
export function homeEvents({ thread = [], runs = [], items = null, merges = [], opened = null, ledger = [], needs = [], count = 300 } = {}) {
  const out = [], fold = chatFold();
  thread.forEach((l, i) => { const r = fold.line(l, i); if (r.add) out.push(r.add); });
  for (const r of runs) {
    const d = r.data || {};
    if (d.kind === 'checkin' || d.role === 'helper') continue;
    const cat = 'run', head = { run: r.id, lane: d.lane ?? null, stage: d.stage ?? null, dwarf: d.dwarf ?? null };
    const from = startTs(r), end = endEv(r);   // a queue entry never started: the run that filled it has its own line
    if (from) out.push({ key: `r${r.id}`, ts: from, cat, kind: 'run-start', ...head, executor: d.executor ?? null, model: d.model ?? null, effort: d.effort ?? null });
    if (end) out.push({ key: `e${r.id}`, ts: runEnd(r).ts, cat, kind: 'run-end', ...head, outcome: end.data?.outcome ?? r.state, why: end.data?.why ?? null, dod_ready: d.dod_ready ?? null, dod: end.data?.dod ?? null, pr: opened?.get(r.id) ?? null,
      images: imagePaths(`${end.data?.why ?? ''} ${end.data?.summary ?? ''}`) });
  }
  for (const m of merges) out.push({ key: `m${m.id}`, ts: m.at, cat: 'merge', kind: 'merged', dlv: m.dlv, lane: m.lane, stages: m.stages, pr: m.pr });
  const checkins = runs.filter(r => r.data?.kind === 'checkin').map(r => ({ id: r.id, ts: startTs(r), start: Date.parse(startTs(r) ?? ''), end: runEndMs(r) || null, lost: runEnd(r)?.ev === 'lost' }))
    .filter(c => Number.isFinite(c.start));
  ledger.forEach((e, i) => { if (e.kind !== 'check-in' || !e.ts) return; const c = checkinRunAt(e.ts, checkins);
    out.push({ key: `l${i}`, ts: c?.ts ?? e.ts, entry: e.ts, cat: 'checkin', kind: 'checkin', ckrun: c?.id ?? null, line: null }); });
  for (const n of needs) {
    out.push({ ...n, key: `n${n.id}`, ts: n.created ?? null, cat: 'needs', kind: n.type });
  }
  const t = new Map(out.map(e => { const v = Date.parse(e.ts ?? ''); return [e, Number.isFinite(v) ? v : 0]; }));   // parsed once, not per comparison
  const kept = out.map((e, i) => [e, i]).sort((a, b) => t.get(a[0]) - t.get(b[0]) || a[1] - b[1]).map(x => x[0]).slice(-count);
  // the facts lines of the check-ins kept only, from one index of the stamped events
  const ck = kept.filter(e => e.kind === 'checkin' && e.ckrun), by = ck.length ? stampedBy(items ?? runs) : null;
  for (const e of ck) e.line = checkinLine(factsOf(by.get(e.ckrun)));
  return kept;
}
/** a check-in row's expand, asked on its first open (GET /api/home part=checkin): the check-in ledger entries at ts (minute-precise:
 * more than one when two passes wrote in one minute) -> [{ headline, subs, images }] */
export const checkinFull = (ledger = [], ts) => ledger.filter(e => e.kind === 'check-in' && e.ts === ts).map(e => ({ headline: e.headline, subs: e.subs || [], images: imagePaths(e.raw ?? e.headline) }));

// ---------- the thread component ----------
/** a chat line's pictures: named in its text (imagePaths), not judged by the server - GET /api/file refuses one outside its roots */
const linePics = (imgs, project, group) => picStrip({ shown: imgs || [], out: [] }, project, { group });
const rid = id => `<a href="#" class="id" data-rid="${esc(id)}">${esc(id)}</a>`;   // a chip beside a text, not in it (S6 gives prose.mjs the one idChip)
// readable-text S5: every text of the thread goes through prose.mjs with the page's keys of its project (ctx.prose, GET /api/prose), so
// the Inbox's question body reads the same here: a message or a body as a block (lists, tables, code), a line inside a card inline
const pcx = (ctx, p = ctx.project) => ({ ...(ctx.prose?.[p] || {}), project: p, sanitize: ctx.sanitize });
const block = (t, ctx) => renderProse(t, pcx(ctx)), line = (t, ctx) => renderProse(t, { ...pcx(ctx), inline: true });
const tag = (cls, word) => `<span class="tag tag-${cls}">${esc(word)}</span>`;
// cw-looks B5 (LOOK F10: "the same question is word buttons in the thread and radio cards in the panel"): ONE question component - the
// option rows and the one Answer - drawn by the inbox panel's card (pages/inbox.mjs) and the thread's question row alike; the page's
// pick (pages/inbox-acts.mjs pickPaint) marks both, and both Answers are the one act
// an option = one row: its radio mark, its key, then its title (the recommended one marked by the star and the word: B3, LOOK F10 - the
// needs token said "open" too), its pictures, its cost and why in the muted ink.
// inbox-live S3 (owner: "click to select the card itself"): pick = the question can still be answered here, so the card is a radio of
// its question's group - never drawn selected (the recommended one neither); the page holds the selection (pages/inbox-acts.mjs
// pickPaint) and the first card takes the Tab until one is selected. data-text = the answer text the card's Answer sends.
// controller-window I2 (PLAN 3.6): an option's pictures (pictures-view S2: the one strip); S3: a tap on one opens the viewer on the question's
// group g (Q-b-194 a), a tap anywhere else on the card selects it (pickClick skips a button)
function optCard(o, rk, q, px, pick, i, g) {
  const k = o.key, rec = k === rk, cost = o.cost;
  const radio = pick ? ` role="radio" aria-checked="false" tabindex="${i ? -1 : 0}" data-id="${esc(q.id)}" data-text="${esc(`(${k}) ${o.text ?? ''}`)}"` : '';
  return `<div class="opt${rec ? ' rec' : ''}" data-key="${esc(k)}"${radio}><div class="ohead"><b class="okey">${esc(k)}</b><div class="obody"><div class="otitle">${renderProse(o.text, px)}${rec ? `<span class="orec">${icon('star', 12)}recommended${recFrom(q.recommend) ? ` · ${esc(recFrom(q.recommend))}` : ''}</span>` : ''}${o.added_by ? `<span class="small mute qadded">added by ${esc(o.added_by)}</span>` : ''}</div>${picStrip(o.pics, q.project, { group: g, label: `(${k}) ` })}
    ${cost ? `<div class="ocost"><span class="olab">cost</span>${renderProse(cost, px)}</div>` : ''}${rec && q.recommend.why ? `<div class="owhy"><span class="olab">why</span>${renderProse(q.recommend.why, px)}</div>` : ''}</div></div></div>`;
}
export const recFrom = r => (!r?.from ? '' : r.from === 'source' ? 'plan default' : r.from === 'checkin' || r.from === 'controller' ? "the controller's own" : `${r.from}'s own`);
/** a question's option rows: a radio group while it can be answered here (pick), else the plain rows */
export const qOpts = (q, px, pick, g) => { const { key: rk = null } = q.recommend ?? {};
  return `<div class="opts"${pick ? ` role="radiogroup" aria-label="Options of ${esc(q.id)}" data-id="${esc(q.id)}"` : ''}>${(q.options || []).map((o, i) => optCard(o, rk, q, px, pick, i, g)).join('')}</div>`; };
// B3 (LOOK F10): the question's ONE primary - it sends the picked option ("Answer (c)", pickPaint writes the key in) or the words; off with neither, saying why
const ANS_OFF = 'Pick an option or write your answer';
export const answerBtn = q => `<button class="primary" data-act="answer" data-project="${esc(q.project)}" data-id="${esc(q.id)}" disabled title="${ANS_OFF}">${icon('tick')}Answer</button>`;
const SHORT = m => String(m ?? '').replace(/^claude-/, '').replace(/-\d.*$/, '');
// cw-looks B5 (LOOK F9, F26, owner choice 9): a run or merge row is ONE quiet line - its icon (play started; done, stop, or retry for a
// hand-off, at its end; merge for a merge), the id, the worker, lane and stage, a note cut to the line, the time always at its right end. No
// pixel tag: the eye goes to the one loud row, what needs the owner. B6 (the controller's look at B5) + B7: a started run's mark is the
// head's busy mark, the accent dot with its ring (the 12 px play read as a disclosure arrow before a row that opens nothing); the line's whole words
// (full: the note's plain words) are its title, so a cut line is read on hover (a phone wraps it: base.css)
const END = { done: ['done', 'ok'], stopped: ['stop', 'bad'], killed: ['stop', 'bad'], lost: ['stop', 'bad'], handoff: ['retry', 'run'] };
const quietLine = (e, ic, who, stage, note, words) => `<div class="runline" title="${esc([...words, fmtTime(e.ts)].filter(Boolean).join(' · '))}">${ic === 'dot' ? '<i class="rdot" aria-hidden="true"></i>' : icon(ic, 12)}${who}${e.lane ? ` <b>${esc(e.lane)}</b>` : ''}${stage ? ` · ${esc(stage)}` : ''}${note ? `<span class="rnote">${note}</span>` : ''}<span class="rtime">${fmtTime(e.ts)}</span></div>`;
const runLine = (e, ctx, ic, note, full) => quietLine(e, ic, rid(e.run) + dwarfName(ctx.dwarves?.[e.dwarf] ?? null), e.stage, note, [e.run, ctx.dwarves?.[e.dwarf]?.name, e.lane, e.stage, full]);
// a merge: the deliverable (it opens its drawer: the whole path), the lane, the stages whose work reached main, the PR
const mergeLine = (e, ctx) => { const stages = e.stages.join(', '), as = e.pr ? ` as PR #${e.pr}` : '';
  return quietLine(e, 'merge', `<a href="#" class="id" data-dlv="${esc(e.dlv)}" data-project="${esc(ctx.project)}">${esc(e.dlv)}</a>`, stages, `<span class="rout ok">merged</span>${line(as, ctx)}`, [e.dlv, e.lane, stages, `merged${as}`]); };

const APPROVAL_SAID = { approved: 'approved once', denied: 'denied', timeout: 'no tap in time - denied' };
const UNDO_SAID = { revoke: 'revoke the directive', stop: 'withdraw the queued run', requeue: 'put the run back on its old conditions' };
// inbox-live S1: the one send rule of the chat box and an Inbox answer box - Enter sends, Shift+Enter is a new line, never while a
// composition is open (an IME's Enter picks a candidate), never on a coarse pointer (a phone's Enter key is its new line)
export const sendKey = (e, coarse) => e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse;
// dash-speed S14 (DIR-b-37: answering "doesn't feel as fluid"): a send shows in its list at once, pending, before the POST answers.
// The server's answer confirms it (ok: the entry goes, the next paint draws the server's own row) or refuses it (fail: the row stays,
// failed, with the reason and a Retry; back() hands the typed words to the box once). One outbox per kind of send - key: a question
// id, 'chat', a directive's number. Pure state, so node tests drive it; the page paints from it after every repaint.
export function createOutbox() {
  const m = new Map();
  return {
    /** a send under key -> false while one is pending there (a second tap sends nothing); a failed one is replaced */
    send(key, x) { if (m.get(key)?.state === 'pending') return false; m.set(key, { ...x, state: 'pending', msg: '', stale: false, back: false }); return true; },
    ok(key) { m.delete(key); },
    fail(key, msg, { stale = false } = {}) { const x = m.get(key); if (!x) return null; const f = { ...x, state: 'failed', msg: String(msg), stale: !!stale }; m.set(key, f); return f; },
    drop(key) { m.delete(key); },
    /** a refused send's typed words, once (the box takes them back); null after, for a pending one, one with no typed words or one whose line landed */
    back(key) { const x = m.get(key); if (x?.state !== 'failed' || !x.typed || x.back || x.landed) return null; m.set(key, { ...x, back: true }); return x.text; },
    /** a pending send whose own line the stream already brought: the page draws that line, not the mark */
    landed(key) { const x = m.get(key); if (x?.state === 'pending') m.set(key, { ...x, landed: true }); },
    get: key => m.get(key) ?? null,
    pending: key => m.get(key)?.state === 'pending',
    entries: () => [...m],
  };
}
// a refused send's one button: it sends the same words again (a reload instead, beside it, when the page is too old to send). B12: each its
// icon - retry (the words again) and reload (the page again), two acts side by side, so two drawings
export const retryBtn = (act, data = {}) => `<button class="ghost" data-act="${esc(act)}"${Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}>${icon('retry')}Retry</button>`;
// the owner's words in the thread from the tap on, until the server's own line replaces them; S14: refused, they stay, marked failed
// with the reason and a Retry (f: the outbox entry). cw-looks B4 (F12): said here only (no page banner, the words not back in the box), so
// its Retry is the one act: the retry icon and its word, 28 px (cwindow.css)
export const sendingRow = (text, f = null) => (f ? `<li class="ev ev-you ev-failed" data-cat="chat" role="alert"><div class="who">you · not sent: ${esc(f.msg)}</div><div class="bubble txt">${esc(text)}</div><div class="small qretry"><button class="ghost retry" data-act="chat-retry">${icon('retry')}Retry</button>${f.stale ? ` ${reloadBtn}` : ''}</div></li>`
  : `<li class="ev ev-you ev-sending" data-cat="chat"><div class="who">you · sending ...</div><div class="bubble txt">${esc(text)}</div></li>`);
// S14: a directive on its way stands first in the Records page's directive table, in a record row's six cells (pages/ledger.mjs row):
// "sending", then the server's row at the next paint - or "not sent", the reason and a Retry (it opens the box again with the words)
export const pendingDirRow = (k, x) => { const f = x.state === 'failed';
  return `<tr class="rec-pending${f ? ' rec-failed' : ''}" id="rec-pending-${esc(k)}" data-state="${f ? 'failed' : 'pending'}"${f ? ' role="alert"' : ''}><td class="id rnw mute">new</td><td><span class="chip ${f ? 'bad' : 'idle'}">${f ? 'not sent' : 'sending ...'}</span></td>
    <td class="rt">${esc(x.text)}${f ? `<div class="small qfail">Not sent: ${esc(x.msg)}</div>` : ''}</td><td><span class="mute">-</span></td><td class="small mute rnw">now · you</td><td>${f ? `${retryBtn('directive-retry', { k })}${x.stale ? ` ${reloadBtn}` : ''}` : ''}</td></tr>`; };
// inbox-live S4 (owner: "I got a 'missing token, reload dashboard'"): the page's one POST. The dashboard makes its token anew at every
// start; a POST refused for its token (403 stale_token) renews it from the page's own origin (GET /api/token) and goes once more - one
// renewal for the sends refused together, none when another send renewed it meanwhile. A renewal that fails leaves the send refused:
// e.stale, a reason without the word token (the box keeps the words; failNote offers a reload that keeps them). fetch: the page's (a
// test's fake); renew(): ahead of a send (the stream told of a restart); sending(): the POSTs in flight (the self-reload waits for them).
const STALE_SAY = 'this page is older than the running dashboard and could not catch up with it';
export function createPost({ fetch, token }) {
  let cur = token, renewing = null, n = 0;
  const renew = () => renewing ??= Promise.resolve().then(async () => { const r = await fetch('/api/token', { cache: 'no-store' }), d = await r.json();
    if (!r.ok || typeof d?.token !== 'string') throw new Error(d?.error || String(r.status)); cur = d.token; return d; }).finally(() => { renewing = null; });
  const once = async (p, body, t) => { const r = await fetch(p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dash-token': t }, body: JSON.stringify(body) }); return { r, d: await r.json() }; };
  const stale = (r, d) => r.status === 403 && d?.stale_token === true, staleErr = d => Object.assign(new Error(STALE_SAY), { status: 403, body: d, stale: true });
  async function post(p, body) {
    n++;
    try {
      const used = cur; let { r, d } = await once(p, body, used);
      if (stale(r, d)) { if (cur === used) await renew().catch(() => { throw staleErr(d); }); ({ r, d } = await once(p, body, cur)); if (stale(r, d)) throw staleErr(d); }
      if (!r.ok) throw Object.assign(new Error(d.error || r.status), { status: r.status, body: d });   // body: a refusal's data (a 409's dup)
      return d;
    } finally { n--; }
  }
  return { post, renew, sending: () => n };
}
// dash-speed S11d (PLAN-S11.md 4): the page's one GET. It holds each URL's last answer with its ETag (at most `max`, the oldest use
// goes first) and sends If-None-Match; a 304 hands back the held object itself, so a render can tell by identity that nothing changed
// (samePaint). A failed GET (an error answer, no answer, a 304 for nothing held) forgets the URL: the next GET of it asks in full.
export function createGet({ fetch, max = 40 }) {
  const held = new Map();
  async function get(u) {
    const h = held.get(u);
    try {
      const r = await fetch(u, h ? { headers: { 'if-none-match': h.etag } } : {});
      if (r.status === 304 && h) { if (held.get(u) === h) { held.delete(u); held.set(u, h); } return h.d; }   // the latest use goes last
      const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status);
      const etag = r.headers.get('etag');
      if (etag) { held.delete(u); held.set(u, { etag, d }); while (held.size > max) held.delete(held.keys().next().value); }
      return d;
    } catch (e) { held.delete(u); throw e; }
  }
  return { get, size: () => held.size };
}
// a render whose page reads are the objects the last paint used, on the same tab and view, paints nothing (a page of no reads always does)
// - but only a render the stream asks to re-read (mayKeep): a record appended (the stream's `rec`, poked as the reason 'rec') is a live
// change, so its render paints even when the page's reads come back 304 (an Inbox answer box, a picked card: the repaint keeps them).
// Reset / hello (`all`), derived parts, state and pulse re-read only; a direct or forced render always paints.
export const mayKeep = (why = [], force = false) => why.length > 0 && !force && !why.includes('rec');
export const samePaint = (prev, next) => !!prev && prev.key === next.key && next.reads.size > 0 && prev.reads.size === next.reads.size && [...next.reads].every(([u, d]) => prev.reads.get(u) === d);
// what the header shows of Slop (/api/slop ... part=header) is read on a direct render (no reasons), on `all` and on the stream key `slop` only
export const slopDue = (why = []) => !why.length || why.includes('all') || why.includes('slop');
// a page older than the running dashboard says so in one quiet line (#newer) and reloads by itself once nothing would be lost;
// reloadHold names the first thing it waits for (null: nothing - it reloads now). "reload now" keeps the drafts.
const HOLD = { sending: 'your send is answered', overlay: 'the open panel is closed', unsaved: 'no box holds unsaved text', typing: 'you stop typing' };
export const reloadHold = ({ sending = 0, overlay = false, unsaved = false, typing = false } = {}) => (sending ? HOLD.sending : overlay ? HOLD.overlay : unsaved ? HOLD.unsaved : typing ? HOLD.typing : null);
export const newerLine = hold => `This page is older than the running dashboard · ${!hold ? 'reloading ...' : `it reloads by itself once ${esc(hold)} · <button class="lnk" data-act="reload-keep" title="Reload this page now: ${hold === HOLD.typing ? 'what you typed is kept' : 'your drafts are kept, what is no draft is not'}">reload now</button>`}`;
export const reloadBtn = `<button class="ghost" data-act="reload-keep">${icon('reload')}Reload (your text is kept)</button>`;   // beside a send refused for good
// RM-b-106 S5 / S7: why the walk moved the chat off an executor (a takeover by norn's cause; an unknown cause reads as exe). S10a: a gate's
// cause, and a limit's reset when the line has one (the divider and the picker's pop-over say it alike)
const CANT = { exe: 'its program was not found', signin: 'its key is not set', tools: 'Norn cannot hold its own tools while Chat raw shell is not on', limit: 'its usage limit is reached', login: 'it is signed out', crash: 'it stopped twice with an error' };
// S10b: a reset is a limit's (a mark of another cause has an until too: when Norn reads the seat as open again, no reset)
const cantWords = (cause, until) => `${CANT[cause] ?? CANT.exe}${until && cause === 'limit' ? `, resets ${fmtTime(until)}` : ''}`;
function card(e, ctx) {
  const at = fmtTime(e.ts), g = `row:${e.key}`;   // pictures-view S3: a row's pictures are its viewer group: two lines never share one
  if (e.kind === 'you') return `<div class="who">you · ${at}</div><div class="bubble txt">${block(e.text, ctx)}</div>`;
  if (e.kind === 'controller') return `<div class="who">controller · ${at}</div><div class="msg txt">${block(e.text, ctx)}</div>${e.pics ? picStrip(e.pics, ctx.project, { group: g }) : linePics(e.images, ctx.project, g)}`;
  if (e.kind === 'norn') return `<div class="who">norn · ${at}</div><div class="msg txt pre">${line(e.text, ctx)}</div>`;
  if (e.kind === 'qsay') return `<div class="who">you · in the thread of ${e.q ? rid(e.q) : "a question"} · ${at}</div><div class="bubble txt">${block(e.text, ctx)}</div>${picStrip(e.pics, ctx.project, { group: g })}`;
  if (e.kind === 'norn-event') return `<span class="line">${line(e.text, ctx)} · ${at}</span>`;
  if (e.kind === 'tool') { const now = ctx.now ?? Date.now(), s = fin(e.since) ? Math.max(0, Math.floor((now - e.since) / 1000)) : null;   // L3: running with its clock, then a tick and the duration
    return `<span class="tmark" aria-label="${e.done ? (e.error ? 'failed' : 'done') : 'running'}">${e.done ? (e.error ? '✗' : '✓') : '▸'}</span><code>${esc(e.name)}</code>${e.arg ? ` <span class="targ">${esc(e.arg)}</span>` : ''}`
      + (e.done ? (fin(e.ms) ? ` <span class="tdur">${e.ms < 1000 ? `${Math.round(e.ms)} ms` : e.ms < 60000 ? `${(e.ms / 1000).toFixed(1)} s` : mss(Math.round(e.ms / 1000))}</span>` : '') : ` <b class="tclock">${s === null ? '…' : mss(s)}</b>`); }
  if (e.kind === 'segment') return `<span class="line">${e.n > 1 ? `new session · segment ${esc(e.n)}${e.why ? ` (${esc(e.why)})` : ''}` : 'the conversation starts'} · ${at}</span>`;
  if (e.kind === 'handoff' || e.kind === 'takeover') { const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const carried = [pl(e.threads, 'open thread', 'open threads'), ...(e.holds ? [pl(e.holds, 'hold', 'holds')] : []), ...(e.cards ? [`${pl(e.cards, 'card', 'cards')} waiting`] : [])].join(', ');
    const link = e.file ? ` · <a href="${esc(docUrl(ctx.project, e.file))}" target="_blank" rel="noopener" title="the hand-off file">hand-off ${esc(e.n)}</a>` : '';
    // S5: the walk moved a segment that held nothing off an executor that cannot run (its cause)
    const cant = e.by === 'norn' ? ` · ${esc(exLabel(e.from))} cannot run now: ${esc(cantWords(e.cause, e.until))}` : '';
    // S10c: a return - Norn took the chat back to the seat it left
    if (e.kind === 'takeover') return `<span class="line">${esc(exLabel(e.to))} ${e.cause === 'return' ? `can run again: it took the chat back from ${esc(exLabel(e.from))}` : `took over from ${esc(exLabel(e.from))}${e.by === 'owner' ? ' · you picked it' : cant}`} · ${e.n ? `carried over ${carried}${link}` : 'nothing to carry'} · ${at}</span>`;
    return `<span class="line">new session${e.forced ? ` (forced at ${kTok(e.ctx_from)})` : ''} · carried over ${carried} · context ${kTok(e.ctx_from)} → ${fin(e.ctx_to) ? kTok(e.ctx_to) : '…'}${link} · ${at}</span>`; }
  if (e.kind === 'interrupt') return `<span class="line">stopped by you · ${at}</span>`;
  if (e.kind === 'stop' && e.error) return `<span class="line bad">${esc(e.error)} · ${at}</span>`;
  if (e.kind === 'stop') return `<span class="line">chat ${e.why === 'idle' ? `idle - stopped; ${e.again ? `session open again since ${fmtTime(e.again)}` : 'the next message resumes it'}` : `stopped (${esc(e.why ?? '?')}${fin(e.code) ? ` ${e.code}` : ''})`} · ${at}</span>`;
  if (e.kind === 'checkin') return `<details class="ck" data-ck="${esc(e.entry)}"${ctx.open?.has?.(e.key) ? ' open' : ''}><summary class="line" title="Show the check-in">check-in${e.ckrun ? ` ${rid(e.ckrun)}` : ''} · ${at} · ${e.line ? line(e.line, ctx) : 'no run record'}<span class="ckmark">${icon('right', 12)}${icon('down', 12)}</span></summary>`
    + `<div class="ck-full">${checkinBody(ctx.full?.get?.(e.entry), ctx, g)}</div></details>`;
  if (e.kind === 'run-start') { const w = [e.executor, SHORT(e.model), e.effort].filter(Boolean).join(' · '); return runLine(e, ctx, 'dot', esc(w), w); }
  if (e.kind === 'run-end') { const [ic, c] = END[e.outcome] ?? ['stop', 'idle'];
    const did = e.pr ? `opened PR #${e.pr}` : null, said = [did, e.why].filter(Boolean);
    return runLine(e, ctx, ic, `<span class="rout ${c}">${esc(e.outcome ?? 'ended')}</span>${said.map(x => ` ${line(x, ctx)}`).join('')}${e.dod_ready || e.dod ? ` ${dodChips(e.dod_ready, e.dod, { evidence: true })}` : ''}`, [e.outcome ?? 'ended', ...said].join(' ')) + linePics(e.images, ctx.project, g); }
  if (e.kind === 'merged') return mergeLine(e, ctx);
  // inbox-thread S7: a question closed with a reply the owner has not read (the Inbox keeps it, resolved): the reply and Got it, no answer buttons
  if (e.kind === 'question' && e.resolved) return `<div class="head">${tag('ok', 'RESOLVED')}${rid(e.id)} <b class="ttl">${line(e.title, ctx)}</b><span class="spacer"></span><span class="mute small">${esc(e.lane ?? '')} · ${at}</span></div>
    <div class="txt"><span class="mute">${esc(e.closing.who === 'checkin' ? 'controller (check-in)' : e.closing.who)}:</span> ${line(e.closing.text, ctx)}</div>
    <div class="acts"><button class="primary" data-act="got-it" data-project="${esc(e.project ?? ctx.project)}" data-id="${esc(e.id)}" data-seen="${esc(e.closing.seq)}">${icon('tick')}Got it</button><button class="ghost" data-act="cw-panel" data-id="${esc(e.id)}">${icon('go', 14)}open</button></div>`;
  // B5: the card's option rows and its one Answer in a .q (the page's pick finds both there); the words go in the panel, opened on it
  if (e.kind === 'question') { const pj = e.project ?? ctx.project, q = { ...e, project: pj };   // the body as the Inbox draws it (pages/inbox.mjs proseCx)
    return `<div class="head">${tag('needs', 'NEEDS YOU')}${rid(e.id)} <b class="ttl">${line(e.title, ctx)}</b><span class="spacer"></span><span class="mute small">${esc(e.lane ?? '')} · ${at}</span></div>
    ${e.body ? `<div class="txt">${renderProse(e.body, { ...pcx(ctx, pj), clamp: true, key: `${pj}:${e.id}` })}</div>` : ''}${picStrip(e.pics, pj, { group: `cq:${e.id}` })}<div class="q tq">${(e.options || []).length ? qOpts(q, pcx(ctx, pj), true, `cq:${e.id}`) : ''}
      <div class="qanswer">${answerBtn(q)}<button class="ghost" data-act="cw-panel" data-id="${esc(e.id)}">${icon('pencil', 14)}answer in your words</button></div></div>`; }
  if (e.kind === 'approval') { const live = e.state === 'pending' && e.id, pj = esc(e.project ?? ctx.project);
    const acts = e.state && e.state !== 'pending' ? `<span class="tag tag-${e.state === 'approved' ? 'ok' : 'bad'}">${esc(APPROVAL_SAID[e.state] ?? e.state)}</span>`
      : live ? `<button class="approve" data-act="approve" data-id="${esc(e.id)}" data-verdict="approve" data-project="${pj}">${icon('tick')}Approve once</button><button class="deny" data-act="approve" data-id="${esc(e.id)}" data-verdict="deny" data-project="${pj}">${icon('close')}Deny</button>`
      : `<button class="approve" disabled title="no approval id: nothing to decide">${icon('tick')}Approve once</button><button class="deny" disabled title="no approval id: nothing to decide">${icon('close')}Deny</button>`;
    return `<div class="head">${tag('ok', 'YOUR OK')}<b class="ttl">${line(e.title, ctx)}</b>${e.id ? `<span class="spacer"></span><span class="mute small">${esc(e.id)} · ${at}</span>` : ''}</div><div class="txt">${line(e.text, ctx)}${e.command ? ` <code>${esc(e.command)}</code>` : ''}</div>
    <div class="acts">${acts}${live && fin(e.timeout_min) ? `<span class="mute">waits ${e.timeout_min} min, then denies</span>` : ''}</div>`; }
  if (e.kind === 'done') { const gone = ctx.gone?.[e.line], undo = e.undone ? '<span class="mute">undone</span>' : gone ? `<span class="mute">${line(gone, ctx)}</span>`
      : e.undo && Number.isInteger(e.line) ? `<button data-act="undo" data-line="${e.line}" data-project="${esc(e.project ?? ctx.project)}" title="${esc(UNDO_SAID[e.undo.verb] ?? 'undo')}">${icon('undo')}Undo</button>`
      : `<button disabled title="this act has no undo verb">${icon('undo')}Undo</button>`;
    return `<div class="head">${tag('ok', 'DONE')}<b class="ttl">${line(e.title, ctx)}</b><span class="spacer"></span><span class="mute small">${at}</span></div>${(e.lines || []).map(l => `<div class="txt">${line(l, ctx)}</div>`).join('')}
    <div class="acts">${undo}</div>`; }
  if (e.kind === 'show') return `<div class="who">shown · ${at}</div><div class="txt">${e.caption ? `${line(e.caption, ctx)} ` : ''}<code>${esc(e.path)}</code></div>${linePics(e.images, ctx.project, g)}${e.excerpt ? `<pre class="excerpt">${esc(e.excerpt)}</pre>` : ''}`;
  // the other needs-you rows of the inbox: a login to redo, a drafted setup, a hold, an owner card. X2d: each "open" (and a question's
  // "answer in your words" above) opens the window's inbox panel (index.html's act cw-panel), on the question when it is one
  return `<div class="head">${tag('needs', 'NEEDS YOU')}<span class="txt">${esc(e.title ?? e.id)}</span><span class="spacer"></span>${e.ts ? `<span class="mute small">${at}</span>` : ''}<button class="ghost" data-act="cw-panel">${icon('go', 14)}open</button></div>`;
}
/** a check-in's expand: its entries (checkinFull) once loaded, the reason it could not load (a string), else a wait line the page fills on its first open */
export const checkinBody = (full, ctx, g) => (Array.isArray(full) ? full.map(x => [line(x.headline, ctx), ...(x.subs || []).map(s => `${s.label ? `<b>${esc(s.label)}</b> ` : ''}${line(s.text, ctx)}`)].map(t => `<div class="txt">${t}</div>`).join('') + linePics(x.images, ctx.project, g)).join('')
  : `<div class="txt mute small">${typeof full === 'string' ? `could not load the check-in's text: ${esc(full)}` : 'loading ...'}</div>`);
const LINE = new Set(['segment', 'stop', 'interrupt', 'checkin', 'handoff', 'takeover', 'norn-event']), PLAIN = new Set(['you', 'qsay', 'controller', 'tool', 'show', 'norn']), RUN = new Set(['run-start', 'run-end', 'merged']);
// META-CHAT-CONTROLS R1 (owner DIR-58): a filter with nothing in it says what it shows and why it is empty - never a blank screen
const TALK_EMPTY = p => `This is Norn's own controller chat${p ? ` for ${esc(p)}` : ''}: a conversation of its own, separate from any Claude Code session in VS Code or a terminal (those are not shown here). It has no messages yet - type below to start; / shows the commands.`;
const EMPTY = { needs: 'Nothing needs you right now.', checkin: 'No check-ins in the thread yet.', run: 'No runs in the thread yet.', merge: 'No merges in the thread yet.' };
/** The thread list: one <li> per item (data-cat for the filters; hidden when the filter is another category). ctx: { project, filter, open (Set of
 * expanded check-in keys), full (Map ts -> a check-in's loaded expand), dwarves and gone (GET /api/home's: id -> { id, name, look }; a done card's thread
 * line -> what became of its run or order, once its Undo comes too late) } */
/** one event's row of the thread (renderThread; L3: each row the conversation view adds or redraws, chatview.mjs) */
export function threadRow(e, ctx = {}) {
  const show = FILTER_CAT[ctx.filter] ?? null;
  return `<li class="ev ev-${esc(e.kind)}${LINE.has(e.kind) ? ' ev-line' : PLAIN.has(e.kind) ? '' : RUN.has(e.kind) ? ' ev-runline' : ' ev-card'}${e.kind === 'tool' && !e.done ? ' running' : ''}" data-cat="${esc(e.cat)}"${show && e.cat !== show ? ' hidden' : ''} data-ts="${esc(e.ts ?? '')}" data-key="${esc(e.key)}">${card(e, ctx)}</li>`;
}
/** the list's empty line for a filter, '' when a row shows (L3: the conversation view redraws it as rows come and the filter changes) */
export function emptyRow(events, ctx = {}) {
  const show = FILTER_CAT[ctx.filter] ?? null;
  if (!events.length && !show) return '<li class="thread-empty mute">Nothing in the thread yet: say something to the controller below. Check-ins, runs and questions appear here as they happen.</li>';
  return show && !events.some(e => e.cat === show) ? `<li class="thread-empty mute">${show === 'chat' ? TALK_EMPTY(ctx.project) : EMPTY[show]}</li>` : '';
}
/** the whole list at once: the view's first paint of a tail (chatview.mjs open) and the pure tests' */
export function renderThread(events, ctx = {}) {
  const show = FILTER_CAT[ctx.filter] ?? null;
  return `<ol class="thread">${emptyRow(events, ctx)}${events.map(e => threadRow(e, ctx)).join('')}${ctx.status && (!show || show === 'chat') ? liveRow(ctx.status, ctx.now) : ''}</ol>`;   // inbox-live S2: the chat's state where its reply will appear
}
/** a filter id -> the category it shows (null: everything) */
export const filterCat = f => FILTER_CAT[f] ?? null;

// ---------- the chat head and the inbox panel's Now / Orders rows ----------
export const HARNESS = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity', fake: 'fake' };   // a built-in's label (routes/controller.mjs chatSeats)
// an executor's label: its row of the chat's choices (st: a status), else a built-in's, else its name
const exLabel = (ex, st = null) => st?.choices?.executors?.find(c => c.name === ex)?.label ?? HARNESS[ex] ?? ex ?? '?';
/** one box of the inbox panel's Now and Orders views (a head, its rows; I1) */
export const sideBox = (h, body) => `<section class="hs"><h4>${esc(h)}</h4>${body}</section>`;
const NOW_GLYPH = { running: ['run', '▶'], starting: ['run', '▷'], landing: ['run', '↑'], queued: ['idle', '‖'] };
/** the inbox panel's Now view's rows (GET /api/home side.now; I1): what runs, with its minutes and context; what starts, is queued or is on its way to main, with its lane's line: what it
 *  waits for and who moves it */
export const nowRows = (s, ctx = {}) => (s.now || []).map(n => { const [c, g] = NOW_GLYPH[n.state];
    return `<div class="hnow"><div class="hrow"><span class="gl gl-${c}" aria-label="${esc(n.state)}">${g}</span>${rid(n.run)}${runWho(n.dwarf, n.kind_word)} <span class="ell">${esc([n.lane, n.stage].filter(Boolean).join(' · '))}</span><span class="spacer"></span><span class="mute small">${n.state === 'running' ? `${fin(n.ran_min) ? `${Math.round(n.ran_min)} min` : ''}${fin(n.ctx) ? ` · ${kTok(n.ctx)}` : ''}` : esc(n.state)}</span></div>${n.line ? `<div class="hline small mute">${line(n.line, ctx)}</div>` : ''}${n.handoff ? `<div class="hrow ho-row">${hoChip(n.handoff, n.run)}</div>` : ''}</div>`; }).join('')
    || '<div class="mute small">nothing runs, is queued or is on its way to main</div>';
/** META-LIMIT-GATE: an executor family out of quota (norn run refuses it, the fill holds it until the reset), '' when none - under the inbox
 *  panel's Now view (X2c: the side column it stood in went with its page) */
export const quotaBox = s => ((s.limits || []).length ? sideBox('Out of quota', s.limits.map(l => `<div class="small">${esc(l)}</div>`).join('')) : '');
const srow = (id, text, note) => `<div class="hrow">${rid(id)} <span class="ell">${esc(text)}</span><span class="spacer"></span><span class="mute small">${esc(note ?? '')}</span></div>`;
/** today's rulings and the newest orders that nobody closed (GET /api/home side): the inbox panel's Orders view (I1) */
export const ruledRows = s => (s.ruled || []).map(r => srow(r.id, r.text, fmtTime(r.created))).join('') + (s.ruled_more ? `<div class="mute small">${s.ruled_more} more today: the Records page lists them</div>` : '') || '<div class="mute small">no ruling today</div>';
export const orderRows = s => (s.orders || []).map(o => srow(o.id, o.text, fmtTime(o.created))).join('') + (s.orders_more ? `<div class="mute small">${s.orders_more} older: the Records page lists them</div>` : '') || '<div class="mute small">no open order</div>';
// META-CHAT-CONTROLS R1 (owner DIR-58: "is that necessary"): the raw-shell row (Settings chat_raw_shell, policy.mjs) in plain words -
// what the chat can and cannot do and why; the default (off) stays
const SHELL_WHY = 'Why: a paired phone reaches this chat too, so a typed message never becomes a command on this PC without you.';
export function shellLine(v) {
  if (v === 'on') return { short: 'shell + file edits ON, no tap', long: `This chat can run shell commands and edit files with no tap, besides Norn's own tools. ${SHELL_WHY.replace(' without you', '')} Settings › Chat raw shell sets it (off / ask / on).` };
  if (v === 'ask') return { short: 'shell / file edits: your tap each time', long: `This chat acts through Norn's own tools (records, runs, lanes, approval cards) and reads files; it runs a shell command or edits a file only after you approve each one on a card. ${SHELL_WHY} Settings › Chat raw shell sets it (off / ask / on).` };
  return { short: 'Norn tools only · no shell, no file edits', long: `This chat acts through Norn's own tools (records, runs, lanes, approval cards) and reads files; it cannot run shell commands or edit files. ${SHELL_WHY} Settings › Chat raw shell sets it (off / ask / on).` };
}
/** R1: the "/" menu under the chat box for what is typed so far ("/" + letters, no space): Norn's commands first, then the session's own.
 *  st: the feed's status, null before the window's first feed (then only the line that they come). cw-looks B4 (F18): one plain list,
 *  each row a command and its description on a second line; active: the active row's number (the window's arrows), wrapped */
export function slashMenu(text, st, active = 0) {
  const m = String(text ?? '').match(/^\/([\w:.-]*)$/);
  if (!m) return '';
  const q = m[1].toLowerCase(), mine = st?.norn_commands || {}, cmds = st?.commands;
  const rows = Object.entries(mine).filter(([k]) => k.startsWith(q));
  const own = (cmds || []).filter(c => !mine[c] && c.toLowerCase().includes(q));
  for (const c of own.slice(0, 40)) rows.push([c, 'this session · passed to the CLI']);
  const on = rows.length ? ((active % rows.length) + rows.length) % rows.length : -1;
  const item = ([n, w], i) => `<li role="none"><button type="button" role="option" id="slash-o${i}" aria-selected="${i === on}" data-act="slash" data-slash="/${esc(n)}"><b>/${esc(n)}</b><span class="sdesc">${esc(w)}</span></button></li>`;
  const more = own.length > 40 ? [`<li class="mute small">+${own.length - 40} more - type to narrow</li>`] : [];
  const tail = cmds ? [] : ['<li class="mute small">This session\'s own commands are listed once the chat has started.</li>'];
  const none = !rows.length && cmds ? [`<li class="mute small">no command matches /${esc(q)} - it would not be sent</li>`] : [];
  return `<ul class="slash" role="listbox" aria-label="Commands">${[...rows.map(item), ...more, ...none, ...tail].join('')}</ul>`;
}
/** The chat's state line in the thread header: while a turn runs, what it is doing (its last tool), for how long, and the messages
 * waiting in Norn; the page ticks the clock each second (the thread-only repaint refreshes the rest). */
export function chatState(st = {}, now = Date.now()) {
  const q = st.queued ? ` · ${st.queued} message${st.queued === 1 ? '' : 's'} waiting` : '';
  if (st.handing_off) return `handing off ...${q}`;
  if (st.rolling === 'takeover' && !st.since) return `handing over to ${exLabel(st.executor, st)} ...${q}`;   // RM-b-106 S3
  if (st.rolling === 'settings' && !st.since) return `restarting with the new settings ...${q}`;
  if (!st.busy) return st.running ? 'session open' : 'idle';
  const s = Number.isFinite(st.since) ? Math.max(0, Math.floor((now - st.since) / 1000)) : null;
  return `${st.doing ?? 'thinking'}${s === null ? ' ...' : ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}${q}`;
}
// ---------- inbox-live S2 (owner DIR-a-89: "it says the controller is replying but there is no movement ... i need to not worry about
// stall"): the phases of a reply, each said as the records have it. inbox-thread S3: who took the message is its seen mark (qthread.mjs
// seenOf: the controller or a check-in marks it first), never a guess; with no mark the line says that alone: a controller that is connected can answer without one
// and which check-in may take it. Pure: the server builds the answerer, the page words it with a `now`. ----------
/** who answers a message that waits since `since`: the running check-in { run, since = its start, doing, beat } - the one whose seen
 * mark stands, else the newest; beat(run) = its heartbeat's time, doing(run) = its last tool, each null when not read - else nobody
 * yet { since = the message, due = when the next check-in is due, why = the reason no check-in runs (a pause, the last tick's skip) }.
 * asked = the message's time; seen = the mark { who, run, ts, of, until } or null (the page compares until with its now).
 * held-reply S1 (DIR-b-39): hold = the live hold on the question's lane (records.mjs holdOnLane) - a check-in skips a held lane, so its
 * holder answers, worded by the server ({ who = records.mjs holdWho, until, why }): + { by: 'holder', who, until, held = its why }. */
export function answererOf({ since, seen = null, runs = [], beat = () => null, doing = () => null, due = null, why = null, hold = null }) {
  const ck = runs.filter(x => x.kind === 'run' && x.data?.kind === 'checkin' && x.state === 'running'), r = ck.find(x => x.id === seen?.run) ?? ck.at(-1);
  const a = r ? { run: r.id, since: r.created, asked: since, doing: doing(r) ?? null, beat: beat(r) ?? null, due: null, why: null, seen }
    : { run: null, since, asked: since, doing: null, beat: null, due, why, seen };
  return hold ? { ...a, by: 'holder', who: hold.who, until: hold.until, held: hold.why ?? null } : a;   // the check-in parts stay: the line once the hold ends
}
/** the phase of a reply at `now` -> { phase, secs }: 'seen' (the controller's mark is fresh: secs since the mark), 'answering' (secs since the run's start), 'stalled' (its heartbeat is older than
 * staleMs, the Runs page's mark: secs since that beat), 'waiting' (nobody yet: secs since the message), 'overdue' (nobody, and the
 * tick gave a reason or the next check-in is staleMs past due), 'held' (held-reply S1: the lane is held until r.until - its holder answers;
 * secs since the message). A part that is not known (no heartbeat, no due time) is never a stall. */
export function replyPhase(r, now, staleMs) {
  const ms = t => Date.parse(t ?? ''), secs = t => Math.max(0, Math.floor((now - ms(t)) / 1000)), st = fin(staleMs);
  if (r.seen?.who === 'controller' && ms(r.seen.until) > now) return { phase: 'seen', secs: secs(r.seen.ts) };   // a taken message first: it is being answered
  if (r.by === 'holder' && ms(r.until) > now) return { phase: 'held', secs: secs(r.asked) };
  if (r.run) return st && now - ms(r.beat) > staleMs ? { phase: 'stalled', secs: secs(r.beat) } : { phase: 'answering', secs: secs(r.since) };
  const late = st && now - ms(r.due) > staleMs && now - ms(r.since) > staleMs;
  return { phase: r.why || late ? 'overdue' : 'waiting', secs: secs(r.since) };
}
const mss = s => (fin(s) ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : null);
const clock = s => `<b class="lclock">${mss(s)}</b>`;
/** the words of the phase line -> { stall, mark, html }; r null = the server did not say who answers */
export function replyParts(r, now, staleMs) {
  if (!r) return { stall: false, mark: '○', html: 'Who answers: not known yet' };
  const { phase, secs } = replyPhase(r, now, staleMs), run = r.run ? rid(r.run) : '';
  const due = r.due ? `${Date.parse(r.due) > now ? 'next check-in due' : 'it was due'} ${esc(fmtTime(r.due, now))}` : 'next check-in: not known yet';
  if (phase === 'held') return { stall: false, mark: '▶', html: `${esc(r.who)} holds this lane until ${esc(fmtTime(r.until, now))}${r.held && r.held.length <= 60 ? ` (${esc(r.held)})` : ''}: a check-in skips it, so ${esc(r.who)} answers · ${clock(secs)}` };
  // inbox-thread S3: the head is the seen mark - who saw it and when (and that its lease ran out with no reply), or none yet
  const s = r.seen, fresh = s && Date.parse(s.until) > now, who = s?.who === 'controller' ? 'the controller' : s?.run ? `${rid(s.run)} (a check-in)` : 'a check-in';
  const head = s ? `Seen by ${who} ${esc(fmtTime(s.ts, now))}${fresh ? '' : `, no reply by ${esc(fmtTime(s.until, now))}`}` : 'Not seen yet';
  if (phase === 'seen') return { stall: false, mark: '▶', html: `${head} · it is answering · ${clock(secs)}` };
  if (phase === 'stalled') return { stall: true, mark: '‖', html: `${head}. ${run}: no sign of life for ${clock(secs)} · <a href="#" data-rid="${esc(r.run)}">open its live feed</a>` };
  if (phase === 'overdue') return { stall: true, mark: '‖', html: `${head}. No check-in is answering: ${esc(r.why ?? 'the reason is not known yet')} · ${due} · waiting ${clock(secs)}` };
  if (phase === 'waiting') return { stall: false, mark: '▶', html: `${head}. Waiting for a check-in to start · ${due} · ${clock(secs)}` };
  const doing = `${esc(r.doing ?? 'what it is doing: not known yet')} · ${clock(secs)}`;
  if (fresh && s.who === 'checkin' && s.run === r.run) return { stall: false, mark: '▶', html: `${head} · it is answering · ${doing}` };   // the check-in that took it
  const early = Date.parse(r.since) < Date.parse(r.asked);   // it started before the message: it may have read the thread already
  return { stall: false, mark: '▶', html: `${head}. ${run} (a check-in) ${early ? 'was already running when you wrote' : 'is running'}; it or the next one answers · ${doing}` };
}
// the line's mark: the play triangle moves (.pulse, the motion policy: still under reduced motion or QUIET) while a reply is on its way
const liveMark = p => `<span class="lmark${p.stall || p.mark !== '▶' ? '' : ' pulse'}" aria-hidden="true">${p.mark}</span><span class="ltext">${p.html}</span>`;
/** the phase line under a waiting question's thread; the page's one clock (pages/inbox-acts.mjs livePaint) re-words it each second from data-reply */
export function replyLine(r, now, staleMs) {
  const p = replyParts(r, now, staleMs);
  return `<li class="small qwait qlive${p.stall ? ' qstall' : ''}" role="status" data-reply="${esc(JSON.stringify(r ?? null))}" data-stale="${esc(staleMs ?? '')}">${liveMark(p)}</li>`;
}
/** the Controller chat's line where its reply will appear (the same mark and weight); null = the chat is not working */
export function chatParts(st = {}, now = Date.now()) {
  const q = st.queued ? ` · ${st.queued} message${st.queued === 1 ? '' : 's'} waiting` : '';
  if (st.handing_off) return { stall: false, mark: '▶', html: `The controller is handing off to a new session${q}` };
  if (st.rolling === 'takeover' && !st.since) return { stall: false, mark: '▶', html: `The controller is handing over to ${esc(exLabel(st.executor, st))}${q}` };
  if (st.rolling === 'settings' && !st.since) return { stall: false, mark: '▶', html: `The controller is restarting with the new settings${q}` };
  if (!st.busy) return null;
  const s = fin(st.since) ? Math.max(0, Math.floor((now - st.since) / 1000)) : null;
  return { stall: false, mark: '▶', html: `The controller is answering · ${esc(st.doing ?? 'thinking')} · ${s === null ? 'how long: not known yet' : clock(s)}${q}` };
}
export function liveRow(st = {}, now = Date.now()) {
  const p = chatParts(st, now);
  return p ? `<li class="ev ev-live qlive" id="chat-live-row" data-cat="chat" role="status" data-chat="${esc(JSON.stringify(st))}">${liveMark(p)}</li>` : '';
}
/** the state line's class: the pulsing dot while the chat works */
export const chatStateClass = (st = {}) => (st.busy || st.handing_off ? 'small chat-live' : 'mute small');
/** inbox-live S3: the chat's state words once a send was taken (sent: { at }, null = none) - the controller window's head and bar (X2c). Until
 * the status shows the turn they say the message waits - never the status's "idle" / "session open", which a read between the send and the
 * turn put there. A turn (busy) settles the send; a hand-off or a restart says itself and the send still waits; a status with no turn and
 * nothing waiting is said as that. -> { text, cls, sent: the send still to show } */
export function sentState(st = {}, sent = null, now = Date.now()) {
  const own = { text: chatState(st, now), cls: chatStateClass(st) };
  if (st.busy) return { ...own, sent: null };
  if (!sent || st.handing_off || (['settings', 'takeover'].includes(st.rolling) && !st.since)) return { ...own, sent };
  return st.queued ? { text: 'sent / waiting for the controller to start', cls: 'small chat-live', sent } : { text: 'sent / no turn is running', cls: 'mute small', sent };
}
// any-controller S8b: a seat that sits on its entry's word that its own tools are off (the seat row's tools) - the picker says what Norn checks of it
// a choice that cannot take the seat now is listed greyed, its reason the title (the server refuses it too); S10a: a gated one stays a choice
const exOption = (c, on) => `<option value="${esc(c.name)}"${on ? ' selected' : ''}${c.ok ? (c.gated ? ` title="${esc(c.cause === 'limit' && c.until ? cantWords(c.cause, c.until) : c.why)}"` : '') : ` disabled title="${esc(c.why)}"`}>${esc(c.label)}${c.gated ? ' (cannot run now)' : ''}</option>`;
// S10a: while the chat sits where Norn moved it (the status's moved), the pop-over says from where and why (S10b: a login's own why names the sign-in command).
// S10c: a return says so; away (the episode) adds the way back while the chat is off home - still to come, or used up
const movedLine = st => { const m = st.moved, a = st.away, from = m && esc(exLabel(m.from, st)), here = esc(exLabel(st.executor, st)), home = a && esc(exLabel(a.home, st));
  const said = [m?.cause === 'return' ? `Norn moved this chat back here from ${from}: ${here} can run again.` : m ? `Norn moved this chat here from ${from}: ${esc(m.why ?? cantWords(m.cause, m.until))}.` : '',
    a && st.executor !== a.home ? (a.back ? `${home} failed again after Norn went back to it. The chat stays on ${here} until you pick.` : `Norn goes back to ${home} by itself when it can run again.`) : ''];
  return said.filter(Boolean).map(x => `
    <div class="small">${x}</div>`).join(''); };
const claimNote = seat => (seat?.tools === 'off' ? ` ${esc(seat.label)} says its own tools are off. Norn cannot check that: it watches the tool calls ${esc(seat.label)} prints and ends the turn at the first one that is not a Norn tool.` : '');
/** chatHead's executor / model / effort picker (R1; RM-b-106 S1 the executor): the chip opens the three, from the next turn. S5: a chat with no
 *  seat (no member of the list can run, nothing picked) reads "no executor", the reason first in the pop-over */
function chatPicker(st, sl, open) {
  // none = no seat: nothing is in use and no model can be chosen yet (an executor first) - the chip says so alone, the pop-over has no "In use"
  // line and no model select (one with no option showed blank, and stayed blank after the pick)
  const seats = st.choices?.executors ?? [], seat = seats.find(c => c.name === st.executor), none = !!st.choices && !st.executor;
  const harness = none ? 'no executor' : `${esc(seat?.label ?? HARNESS[st.executor] ?? st.executor ?? '')}${st.model ? ` · ${esc(SHORT(st.model))}` : ''}${st.effort ? `<span class="heff"> · ${esc(st.effort)}</span>` : ''}`;
  const ch = st.choices, pk = st.pick, df = st.defaults || {};
  const opt = (list, cur, fmt) => list.map(v => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(fmt(v))}</option>`).join('');
  const exOpt = seats.map(c => exOption(c, c.name === st.executor)).join('');
  const inUse = pk ? `picked for this chat · Settings default: ${esc(SHORT(df.model))} · ${esc(df.effort ?? '')}` : 'the Settings default';
  return `<details class="hpick"${open ? ' open' : ''}><summary class="hchip" title="executor, model and effort of this chat - tap to change"><i></i>${harness}</summary><div class="hpop">${st.why ? `
    <div class="small">${esc(st.why)}</div>` : ''}${movedLine(st)}${none ? '' : `
    <div class="small"><b>In use:</b> ${esc(SHORT(st.model))} · ${esc(st.effort ?? '')} <span class="mute">(${inUse})</span></div>`}
    ${ch ? `<div class="hpick-row">${seats.length ? `<label class="small">executor <select id="pick-executor">${exOpt}</select></label>` : ''}${none ? '' : `<label class="small">model <select id="pick-model">${opt(seat?.models ?? ch.models ?? [], st.model, SHORT)}</select></label>`}<label class="small">effort <select id="pick-effort">${opt(ch.efforts || [], st.effort, x => x)}</select></label></div>
    <div class="acts"><button type="button" class="primary" data-act="chat-pick">${icon('tick')}Use from the next turn</button><button type="button" data-act="chat-default"${pk || st.executor !== st.first ? '' : ' disabled title="this is the first choice in Settings already"'}>${icon('pin')}Make this the default</button></div>`
    : '<div class="small mute">the chat\'s model or effort in Settings is not valid: see Settings › Controller chat</div>'}
    <div class="small mute">A new model or effort keeps the conversation. A new executor takes over from a hand-off: the open threads and the last turns go to it. When the executor in use cannot run, the chat moves by itself to the first executor of Settings › Controller executors that can run, and goes back by itself, once, when the one it left can run again. In the box: /model, /effort - and / for every command.${seat?.style === 'cold' ? ` ${esc(seat.label)} keeps no session: every message is a fresh run that Norn gives the last turns.` : ''}${claimNote(seat)}</div>
    <div class="small hshell">${esc(sl.long)}</div><div class="acts"><button type="button" class="ghost" data-act="open-setting" data-setting="chat_raw_shell">${icon('gear')}open that setting</button></div></div></details>`;   // B6: its own row under the paragraph (it hung at the end and wrapped with its last words)
}
// C5 cost line: tokens are counted (per turn), the weekly % is an estimate (~); API-equivalent $ only in the hover (not money on a plan).
// RM-b-106 S4: turns whose CLI reported no tokens (c.unreported) are no 0 - all of them: the line names the seat's executor (label), no figure
function costLine(c, label) {
  const n = c?.turns ? `${c.turns} turn${c.turns === 1 ? '' : 's'}` : '';
  return c ? `<div class="hcost small mute"${fin(c.usd) && c.turns ? ` title="~${c.usd.toFixed(2)} API-equivalent (the CLI's figure; on a subscription it is plan share, not money)"` : ''}>${!c.turns ? 'chat today: no turns'
    : c.unreported === c.turns ? `chat today: ${n} · tokens not reported by ${esc(label)}`
    : `chat today ${c.tokens >= 1e6 ? (c.tokens / 1e6).toFixed(2) + 'M' : (c.tokens / 1000).toFixed(1) + 'k'} tokens${fin(c.weekly_pct) ? ` · ~${c.weekly_pct.toFixed(2)} % of the week` : ''} · ${n}${c.unreported ? ` · ${c.unreported} without a token count` : ''}`}</div>` : '';
}
/** X2b (X2-PLAN 3, RM-a-104): the chat's head - the model / effort picker (R1: the chip opens model + effort, from the next turn; a pick is
 *  this chat's, "make default" writes the Settings rows), the context bar, the raw-shell note, today's cost line and the foot line. The
 *  controller window draws it under the "..." in its head (cwindow.mjs). st: the feed's status (GET /api/home status); ctx: { pickOpen } */
export function chatHead(st = {}, ctx = {}) {
  const lim = fin(st.handoff_k) ? st.handoff_k * 1000 : null;
  const amber = fin(st.ctx) && fin(st.no_new_step_k) && st.ctx >= st.no_new_step_k * 1000;
  // S4: ctx_est = Norn's estimate (the CLI reports no tokens): ~ in front of the figure
  const est = st.ctx_est ? ' - Norn estimated it from the characters of the turns: the CLI reports no tokens' : '';
  const ctxBar = fin(st.ctx) ? `<span class="hctx${amber ? ' amber' : ''}" title="context of this session vs the hand-off point${amber ? ' - past the no-new-step mark: a hand-off comes soon' : ''}${est}"><span class="hbar"><i style="width:${lim ? Math.min(100, st.ctx / lim * 100) : 0}%"></i></span>${est ? '~' : ''}${kTok(st.ctx)}${lim ? `<span class="hlim"> / ${kTok(lim)}</span>` : ''}</span>` : '';
  const sl = shellLine(st.raw_shell), label = st.choices?.executors?.find(c => c.name === st.executor)?.label ?? st.executor;
  return `<div class="chead">${chatPicker(st, sl, ctx.pickOpen)}${ctxBar}<button type="button" class="hnote link" data-act="open-setting" data-setting="chat_raw_shell" title="${esc(sl.long)}">${icon('shield', 14)}${esc(sl.short)}</button>${costLine(st.cost, label)}<div class="hfoot small mute">An instruction becomes a DIRECTIVE in your words. Buttons write records directly - no model in between.</div></div>`;
}
