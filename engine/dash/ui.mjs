// Engine dashboard UI (META-GENERAL-DESIGN 7, 12-S7): pure renderers, data -> HTML strings, fed by the S6 /api endpoints.
// The same module runs in the browser (index.html imports /ui.mjs) and in node --test (server-side render check of the ids).
// Rules (section 7): status = text + colour (a chip always carries a word), numbers with units, ids everywhere, tabular
// numerals (CSS), one accent colour for "needs you", no animation and no timer (index.html re-renders from the /api/stream state stream).
import { renderProse, idChip } from './prose.mjs';
import { renderAdopt, adoptStep } from './adopt.mjs';
import { CONTEXT_SUBS, contextParts } from './insparts.mjs';
import { SUB_CAP, pickSub } from './subviews.mjs';
import { GUARD_SUBS } from './guardparts.mjs';
import { firstDoc, DOCS_SUBS } from './docparts.mjs';
import { esc, fin, plural, chip, pauseAct, fmtTime, nextTick } from './cells.mjs';
import { lanesPage, LANES_SUBS, LANE_SHOW, LANE_SHOW_DEFAULT } from './pages/lanes.mjs';
import { runs, runsViewOf, runsViewQs } from './pages/runs.mjs';
import { context } from './pages/context.mjs';
import { docs } from './pages/docs.mjs';
import { roadmap } from './pages/roadmap.mjs';
import { spend } from './pages/spend.mjs';
import { slopPage } from './pages/slop.mjs';
import { settings, acts as settingsActs } from './pages/settings.mjs';
import { tests, testsLoad } from './pages/tests.mjs';
import { code, codeLoad } from './pages/code.mjs';
import { records, ledger, recordsLoad } from './pages/ledger.mjs';
import { dwarves, dwarvesLoad } from './pages/dwarves.mjs';
import { acts as adoptActs } from './pages/adopt-acts.mjs';
import { acts as testsActs } from './pages/tests-acts.mjs';
import { acts as codeActs } from './pages/code-acts.mjs';
import { acts as docsActs, docShowQs } from './pages/docs-acts.mjs';
import { acts as roadmapActs } from './pages/roadmap-acts.mjs';
import { acts as laneActs } from './pages/lanes-acts.mjs';
import { acts as runActs } from './pages/runs-acts.mjs';
import { acts as contextActs } from './pages/context-acts.mjs';
import { acts as spendActs } from './pages/spend-acts.mjs';
import { acts as slopActs } from './pages/slop-acts.mjs';
import { acts as recordActs, ledgerActs } from './pages/ledger-acts.mjs';
import { acts as dwarfActs } from './pages/dwarves-acts.mjs';

// Stream parts (routes/stream.mjs sig and urgent). A page not traced part by part reads them all.
export const PARTS = ['ledger', 'reading', 'live', 'branches', 'docs', 'dlv', 'plan', 'lanes', 'roadmap', 'account', 'guard', 'ins'];
const param = (key, v) => v ? `&${key}=${encodeURIComponent(v)}` : '';
const laneShowQs = v => { const k = String(v ?? '').split(',').filter(x => LANE_SHOW.some(c => c[0] === x)); return new Set(v == null ? LANE_SHOW_DEFAULT : k); };
const detail = (key, field) => ({ read: q => ({ [field]: q.get(key) || null }), write: s => param(key, s[field]) });
const byProject = load => ({ project, get, ctx }) => load(project, get, ctx);

// Page order = bar, More, cog, then the setup page (no nav entry). read/write own the page-specific query,
// clear lists selections incompatible with a different subview. Records and Ledger share one actions module.
export const PAGES = {
  lanes: { render: lanesPage, load: loadLanes, acts: laneActs, keys: ['records', 'runs', 'deliverables', 'mail', 'collide', 'dlv', 'plan', 'lanes', 'branches', 'roadmap', 'state'], clear: ['place', 'placeGo'],   // state: a pause holds every queued lane
    read: q => ({ laneShow: laneShowQs(q.get('show')), laneType: q.get('type') || null }),
    write: s => '&show=' + [...s.laneShow].join(',') + param('type', s.laneType) },
  runs: { render: runs, load: loadRuns, acts: runActs, keys: ['runs', 'records', 'deliverables', 'mail', ...PARTS], clear: ['run'],   // deliverables: where a run's work is
    read: q => ({ run: q.get('run') || null, runsView: runsViewOf(q) }), write: s => param('run', s.run) + runsViewQs(s.runsView) },
  spend: { render: spend, load: loadSpend, acts: spendActs, keys: ['records', 'runs', ...PARTS] },
  slop: { render: slopPage, load: loadSlop, acts: slopActs, keys: ['records', 'runs', 'waivers', ...PARTS], one: true, clear: ['finding', 'findScroll', 'slopKind'],
    read: q => ({ finding: q.get('finding'), findScroll: !!q.get('finding'), slopKind: q.get('kind') === 'ready' ? 'ready' : null }),
    write: s => param('finding', s.finding) + param('kind', s.slopKind) },
  tests: { acts: testsActs, render: tests, load: byProject(testsLoad), keys: ['records', 'runs', ...PARTS], one: true, ...detail('case', 'case'), clear: ['case'] },
  code: { acts: codeActs, render: code, load: byProject(codeLoad), keys: PARTS, one: true, ...detail('file', 'codeFile'), clear: ['codeFile'] },
  context: { render: context, load: loadContext, acts: contextActs, keys: ['records', ...PARTS], one: true },
  records: { render: records, module: 'ledger', acts: recordActs, actsUrl: '/pages/ledger-acts.mjs', keys: ['records', 'mail', 'runs', 'ledger'], one: true,   // Mail and weights from run notes and ledger lines
    load: ({ q, get, ctx }) => recordsLoad(q, get, { limit: ctx.limit, open: ctx.place?.tab === 'records' ? ctx.place.id : null }) },
  ledger: { render: ledger, acts: ledgerActs, keys: ['ledger'], one: true,
    load: ({ q, get, ctx }) => get(`/api/ledger?${q}${ctx.ledgerN ? `&count=${ctx.ledgerN}` : ''}`) },
  docs: { acts: docsActs, render: docs, load: loadDocs, keys: ['docs', 'ins'], viewKeys: { rules: ['runs'] }, one: true, clear: ['doc', 'docLine', 'docFind', 'docScroll'],
    read: q => ({ doc: q.get('doc') || null, docLine: Number(q.get('line')) || null, docFind: q.get('find') || null, docScroll: !!q.get('line'), docShow: docShowQs(q.get('show')) }),
    write: s => (s.sub === 'rules' && s.docShow !== 'all' ? param('show', s.docShow) : '') + (s.doc ? param('doc', s.doc) + param('line', s.docLine) + param('find', s.docFind) : '') },
  dwarves: { render: dwarves, load: byProject(dwarvesLoad), acts: dwarfActs, keys: ['runs', 'records', 'deliverables'], ...detail('dwarf', 'dwarf'), leave: ['dwarf'] },
  roadmap: { acts: roadmapActs, render: roadmap, load: loadRoadmap, keys: ['roadmap', 'records', 'runs', 'deliverables'] },
  settings: { render: settings, load: loadSettings, acts: settingsActs, actsUrl: '/pages/settings.mjs', keys: ['state', 'records', 'runs', ...PARTS], one: true },
  adopt: { acts: adoptActs, render: renderAdopt, load: loadAdopt, url: '/adopt.mjs', keys: ['adopt', 'records', 'runs', ...PARTS], setup: true },
};
const ids = Object.keys(PAGES);
export const TABS = ids.filter(id => !PAGES[id].setup).map(id => [id, id[0].toUpperCase() + id.slice(1)]);
export const ONE_PROJECT = ids.filter(id => PAGES[id].one);
export const pageFn = tab => { const p = PAGES[tab]; return [p.url ?? `/pages/${p.module ?? tab}.mjs`, p.render.name]; };

// Apply only the active page's parameters; e.g. &lane= on Lanes is a place, not a Runs filter.
export function pageState(tab, q) {
  const empty = new URLSearchParams(), state = { tab, sub: q.get('sub'), subLimit: null, batch: null, fixall: null };
  for (const id of ids) if (PAGES[id].read) Object.assign(state, PAGES[id].read(id === tab ? q : empty));
  return state;
}
export const pageQuery = s => param('sub', s.sub) + (PAGES[s.tab].write?.(s) ?? '');
export function changeSubview(s, sub) {
  if (s.sub !== sub) for (const key of PAGES[s.tab].clear ?? []) s[key] = null;
  s.sub = sub; s.subLimit = null; s.batch = null; s.fixall = null;
}
// A fresh navigation clears details but preserves list filters. A dossier stays selected across its own views only.
export function selectPage(s, tab, sub = null) {
  for (const page of Object.values(PAGES)) for (const key of page.leave ?? page.clear ?? []) s[key] = null;
  s.tab = tab; s.place = null; s.placeGo = false;
  s.adoptAdd = false; s.adoptScan = null; s.adoptAsk = null;
  changeSubview(s, sub);
}


const panel = (tab, html) => `<div id="panel-${tab}">${html}</div>`;
const oneProject = tab => panel(tab, `<div class="card"><p class="mute">Choose one project in the header: the ${esc(tab)} tab belongs to one project (its own records / files).</p></div>`);

export const needsCount = ov => (ov && fin(ov.needs_you) ? ov.needs_you : 0);
export const pageTitle = (n, project, look = 'classic') => `${n > 0 ? `(${n}) ` : ''}${look === 'norn' ? 'Norn' : 'norn'} - ${project === 'all' ? 'all projects' : project}`;
/** the Health pages' states from what the header holds: spend = the overview's burn.usage (guard STOP or over the hourly cap = bad,
 *  guard ok = ok), slop / tests / context = the Guard rows of their types (a warn-level row = warn, else ok); null = not known */
export function healthStates({ usage = null, rows = null } = {}) {
  const u = !usage || usage.billing?.type === 'api' ? null : usage.guard === 'STOP' || usage.rateOK === false ? 'bad' : usage.guard === 'ok' ? 'ok' : null;
  const of = types => (rows ? (rows.some(r => types.includes(r.type) && (r.severity === 'high' || r.severity === 'medium')) ? 'warn' : 'ok') : null);
  return { spend: u, slop: of(['code']), tests: of(['tests']), context: of(['instructions', 'memory', 'rules', 'docs']) };
}

// ---------- data: one loader per tab over the S6 endpoints; get(path) -> JSON (throws on non-200) ----------
// META-TEND P6: the Guard rows for the chips in place (one project; a missing / failing /api/guard never breaks the tab). guard-speed S2:
// the header part (guardparts.mjs guardHead), the same URL as the page header's (index.html guardHeader), so one answer serves both
export const guardHeadUrl = q => `/api/guard?${q}&part=header`;
const guardGet = (get, q, all) => (all ? Promise.resolve(null) : Promise.resolve().then(() => get(guardHeadUrl(q))).catch(() => null));
// META-UX-BUILD S1 + S2: the ONE part loader. Instructions: its 5 parts of one view (project + its scan time), fetched in parallel after
// the summary paints. A sub-view tab (subviews.mjs): the chosen sub-view's part of one view (project + sig + sub + limit).
// META-UX-BUILD S3: Docs - the open file is its one part (&file=<key>) of one list (project + sig).
// META-UX-BUILD S4: Context (the Instructions view's cost half) - the parts its sub-view needs (contextParts), of one view (project + scan
// time + sub); its route stays /api/instructions (the Norn vocabulary rule: routes stay, labels and the URL tab move).
// Stage RUNS: Runs paints the live part (running + queue) first; its one part is the history (the ended runs in the window), keyed by
// the live answer's time so a stream repaint fetches it afresh
const PART_NAMES = { context: d => contextParts(d.sub), slop: d => [d.sub], docs: d => (d.file ? ['file'] : []), runs: () => ['history'] };
const PART_API = { context: 'instructions', slop: 'guard', runs: 'agents' };   // META-UX-BUILD S5: Slop (was Guard) keeps its route /api/guard
const runsWin = w => (w && w !== '2h' ? `&window=${w}` : '');
export const partsKey = (tab, project, d) => (tab === 'runs' ? `${project}|${d.window}|${d.at}` : tab === 'context' ? `${project}|${d.at}|${d.sub}` : tab === 'docs' ? `${project}|${d.sig}|${d.file}` : `${project}|${d.sig}|${d.sub}|${d.limit}|${d.batch ?? ''}|${d.finding ?? ''}`);
export async function loadParts(tab, project, d, get) {
  const q = `project=${encodeURIComponent(project)}`, lim = tab === 'docs' ? `&file=${encodeURIComponent(d.file)}` : d.limit && tab !== 'context' ? `&limit=${d.limit}${d.batch ? `&batch=${encodeURIComponent(d.batch)}` : ''}${d.finding ? `&finding=${encodeURIComponent(d.finding)}` : ''}` : '';
  if (tab === 'runs') { const h = await get(`/api/agents?${q}&part=history${runsWin(d.window)}`); return { ended: h.tree, ended_dwarves: h.dwarves, ended_lane_cards: h.lane_cards }; }   // the Ended band, the dwarves it names by id and its lanes' cards (their own keys: `tree`, `dwarves` and `lane_cards` are the live part's)
  const xs = await Promise.all(PART_NAMES[tab](d).map(k => get(`/api/${PART_API[tab] ?? tab}?${q}&part=${k}${lim}`)));
  return Object.assign({}, ...xs);
}
/** the parts of this view already fetched (ctx.parts[tab] = { key, data }) or null */
const partsHave = (ctx, tab, project, d) => (ctx.parts?.[tab]?.key === partsKey(tab, project, d) ? ctx.parts[tab].data : null);
export async function loadTab(tab, project, get, ctx = {}) {
  if (!Object.hasOwn(PAGES, tab)) throw new Error('unknown tab ' + tab);
  const page = PAGES[tab], all = project === 'all';
  if (all && ONE_PROJECT.includes(tab)) return { one: true };
  return page.load({ project, get, ctx, q: `project=${encodeURIComponent(project)}`, all });
}

async function loadAdopt({ project, q, get, ctx }) {
  // META-ADOPT A3: the setup page (not a nav tab) - Add a project with no project (or "+ Add a project"), else GET /api/adopt
  if (ctx.adoptScan) return ctx.adoptScan;
  if (!project || project === 'all' || ctx.adoptAdd) return { project: null, repos: (await get('/api/adopt/repos')).repos, projects: ctx.projects ?? [] };
  return get(`/api/adopt?${q}`);
}
async function loadLanes({ q, get, ctx }) {   // the lane table and plan, or the cached branch/worktree scan
    const sub = pickSub(LANES_SUBS, ctx.sub), limit = ctx.limit || SUB_CAP;
    if (sub !== 'lanes') return { ...(await get(`/api/branches?${q}`)), sub, limit };
    // dash-speed S13: the archived rows (most of the lanes) come only when the Archived group is shown or a link points at one not in the default rows
    const arch = () => get(`/api/lanes?${q}&archived=1`), shown = new Set(ctx.laneShow ?? []).has('archived');
    const [l, plan, a0] = await Promise.all([get(`/api/lanes?${q}`), Promise.resolve().then(() => get(`/api/plan?${q}`)).catch(() => null), shown ? arch() : null]);
    const id = ctx.place?.tab === 'lanes' ? ctx.place.id : null, a = a0 ?? (id && l.archived_n > 0 && !(l.lanes || []).some(x => x.name === id) ? await arch() : null);
    return { ...l, lanes: a ? [...(l.lanes || []), ...(a.lanes || [])] : l.lanes, dwarves: { ...l.dwarves, ...a?.dwarves }, rm_titles: { ...l.rm_titles, ...a?.rm_titles }, archived_loaded: !!a, plan, sub, limit };   // lanes-size S1: each answer names its rows' dwarves and roadmap items once
}
async function loadRuns({ project, q, all, get, ctx }) {   // the live part + the queue's plan; the last history part stands in until the new one lands
    const [a, plan, guard] = await Promise.all([get(`/api/agents?${q}&part=live${runsWin(ctx.runsWindow)}`), Promise.resolve().then(() => get(`/api/plan?${q}`)).catch(() => null), guardGet(get, q, all)]);
    const old = ctx.parts?.runs, keep = old && old.key.startsWith(`${project}|${a.window}|`);
    return { ...a, plan, guard, ended: keep ? old.data.ended : undefined, ended_dwarves: keep ? old.data.ended_dwarves : undefined, ended_lane_cards: keep ? old.data.ended_lane_cards : undefined, parts_loading: true };
}
async function loadRoadmap({ q, get }) {
    const d = await get(`/api/roadmap?${q}`);
    if (d && !d.all && !d.error && !(d.themes || []).length) {   // META-ADOPT A3: an empty roadmap names what the repository holds and offers the draft
      const a = await Promise.resolve().then(() => get(`/api/adopt?${q}`)).catch(() => null);
      const f = a?.facts;
      if (f) d.adopt = { plans: (f.plans || []).length, items: (f.plans || []).reduce((n, p) => n + p.items, 0), branches: (f.branches || []).filter(b => !b.merged).length };
    }
    return d;
}
async function loadDocs({ project, q, get, ctx }) {   // grouped list first; the open file is its own part
    // doc-findings-view H3: the view (&sub=); Rules and Guarantors fetch their part with the list, only Files opens a file
    const limit = ctx.limit || SUB_CAP, sub = pickSub(DOCS_SUBS, ctx.sub), [l, part] = await Promise.all([get(`/api/docs?${q}&limit=${limit}`), sub === 'files' ? {} : get(`/api/docs?${q}&part=${sub}`)]);
    const d = { ...l, ...part, sub, limit, picked: !!ctx.doc, line: ctx.docLine ?? null, src: !!ctx.docSrc };
    d.file = sub !== 'files' ? null : ctx.doc || (ctx.wide ? firstDoc(d) : null);
    const have = d.file ? partsHave(ctx, 'docs', project, d) : null;
    return { ...d, doc: have?.doc ?? null, parts_loading: !!d.file && !have };
}
async function loadContext({ project, q, get, ctx }) {   // the summary first, then the sub-view and its parts
    const sub = ctx.sub === 'checks' ? 'checks' : pickSub(CONTEXT_SUBS, ctx.sub), v = { ...(await get(`/api/instructions?${q}`)), sub, limit: ctx.limit || SUB_CAP };
    const need = !v.pending && !(v.error && !v.at) && contextParts(sub).length > 0, have = need ? partsHave(ctx, 'context', project, v) : null;
    return { ...v, ...(have || {}), parts_loading: need && !have };
}
async function loadSettings({ q, all, get }) {
    const [d, remote, guard] = await Promise.all([get(`/api/settings?${q}`), get('/api/remote'), guardGet(get, q, all)]);
    return { ...d, remote: remote.on ? remote : null, guard };
}
async function loadSpend({ q, get, ctx }) {
  const [u, pl] = await Promise.all([get(`/api/usage?${q}`), get(`/api/plan?${q}`).catch(() => null)]);
  return { ...u, forecasts: Object.fromEntries((pl?.parts || []).map(p => [p.project, p.forecast])), sub: ctx.sub ?? null };
}
async function loadSlop({ project, q, get, ctx }) {
    const sub = ctx.finding ? 'fix' : pickSub(GUARD_SUBS, ctx.sub), finding = ctx.finding || null;   // &finding=<id>: To fix, unfiltered, its batch open
    const d = { ...(await get(`/api/guard?${q}&part=summary`)), sub, kind: finding ? null : ctx.kind ?? null, ...(finding ? { finding } : {}), limit: ctx.limit || SUB_CAP, ...(sub === 'fix' && ctx.batch ? { batch: ctx.batch } : {}) };
    const have = partsHave(ctx, 'slop', project, d);
    // META-UX-BUILD S6: the Fix all sheet, open (ctx.fixall) = its own part of the same view, fetched when it opens
    const sheet = ctx.fixall ? (await get(`/api/guard?${q}&part=sheet`)).sheet : null;
    return { ...d, ...(have || {}), parts_loading: !have, ...(sheet ? { sheet, sheet_sent: ctx.fixall.sent ?? null, sheet_sel: ctx.fixall } : {}) };
}

// ---------- tabs ----------
/** the cards that read the status strip (/api/strip, ctx.strip), not the page's endpoint - the retired Overview's onboarding on Lanes (the first
 *  task, the setup gaps). index.html repaints #strip-cards when a newer strip lands. */
export const stripCards = (tab, s) => `<div id="strip-cards">${!s ? '' : tab === 'lanes' ? firstTask(s.first_run) + setupGaps(s.setup) : ''}</div>`;
/** CI-47706194942: Spend reads the strip in the page itself (the API tiles, Tokens' #spend-burn, the forecast's models), not in a
 *  #strip-cards slot a later strip refills - so before the first strip has come, its paint waits on the strip read already in flight
 *  (a page load whose /api/usage beat /api/strip painted plan-mode Spend and kept it) */
export const paintWaitsStrip = (tab, s) => tab === 'spend' && !s;
export function renderTab(tab, d, ctx = {}) {
  const page = PAGES[tab];
  if (page.setup) return panel(tab, page.render(adoptStep(d, ctx.adoptAsk), d, ctx));
  if (d?.one) return oneProject(tab);
  const now = ctx.now ?? Date.now();
  return panel(tab, (tab === 'lanes' ? stripCards(tab, ctx.strip) : '') + page.render(d, { ...ctx, now }));
}

// META-ADOPT A3 (SPEC sec. 5): the setup gaps of one project - each names what is missing in one line and offers the next action
function setupGaps(g) {
  if (!g) return '';
  const p = esc(g.project), rows = [];
  const row = (what, text, acts) => rows.push(`<div class="item">${chip('warn', what)}<div><b>${text}</b><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${acts}</div></div></div>`);
  if (!g.roadmap) row('roadmap', 'No roadmap yet.', `<button data-act="adopt-open" data-project="${p}">Draft it from the repository</button><button class="ghost" data-tab="roadmap">Open the roadmap</button>`);
  if (!g.rules) row('rules', 'No project rules yet: no rules/RULES.md and no agent rules file (CLAUDE.md, AGENTS.md) in the repo.',
    `<button data-act="adopt-open" data-project="${p}">Draft them</button><button class="ghost" data-act="adopt-rule" data-project="${p}">Write one rule</button>`);
  const c = g.caps || {}, cap = (k, u) => (c[k] === null || c[k] === undefined ? `${u} unset (no limit)` : `${c[k]} ${u}`);
  if (!g.caps_chosen && !g.caps_kept) row('caps', `No caps profile is on record. Nobody chose them: the caps in force are ${cap('max_claude_workers', 'Claude workers')}, ${cap('max_codex', 'Codex runs')}${c.max_agy != null ? `, ${cap('max_agy', 'Antigravity runs')}` : ''}, weekly stop ${cap('weekly_stop_pct', '%')}.`,
    `<button data-tab="settings">Choose a profile</button><button class="ghost" data-act="adopt-caps-keep" data-project="${p}">Keep the starter caps</button>`);
  if (!g.gate) row('merge gate', `Merges are not gated. ${g.found_gate ? `Proposed: <span class="mono">${esc(g.found_gate)}</span>.` : 'No test command is on record.'}`,
    g.found_gate ? `<button class="primary" data-act="setup-gate" data-project="${p}" data-cmd="${esc(g.found_gate)}" data-version="${esc(g.version ?? '')}">Set it</button><button class="ghost" data-act="adopt-open" data-project="${p}">Another command</button>`
      : `<button data-act="adopt-open" data-project="${p}">Set it</button>`);
  // what is already in place, named (which rules file, the caps and where they were chosen), so a short card says why a row is gone
  const have = [g.rules && (g.rules_from || []).length ? `rules: ${esc(g.rules_from.join(', '))}` : '', g.caps_chosen ? `caps (${g.caps_from === 'budget' ? 'budget.json' : 'a recorded profile'}): ${cap('max_claude_workers', 'Claude workers')}, ${cap('max_codex', 'Codex runs')}${c.max_agy != null ? `, ${cap('max_agy', 'Antigravity runs')}` : ''}, weekly stop ${cap('weekly_stop_pct', '%')}` : '',
    g.gate ? `merge gate: <span class="mono">${esc(g.gate)}</span>` : ''].filter(Boolean);
  return rows.length ? `<section class="card" id="setup-gaps" style="margin-bottom:12px"><h2>Set up ${p}</h2>${rows.join('')}${have.length ? `<p class="small mute" id="setup-have" style="margin:8px 0 0">In place: ${have.join(' · ')}</p>` : ''}</section>` : '';
}
// META-OOTB F-1: a project with no records yet - one text box = an owner directive + lane `first` with its own worktree and branch
const capShown = v => (v === null || v === undefined ? 'unset (no limit)' : String(v));
function firstTask(f) {
  if (!f) return '';
  const c = f.caps || {}, unit = (v, u) => (v === null || v === undefined ? capShown(v) : `${v} ${u}`);
  return `<section class="card" id="first-task" style="margin-bottom:12px"><h2>Give Norn its first task</h2>
   <p class="small mute">Say in one sentence what Norn should do in <b>${esc(f.project)}</b>. It is recorded as your directive, lane <b>${esc(f.lane)}</b> gets its own git worktree on branch <span class="mono">norn/${esc(f.lane)}</span> and a first brief, and the next check-in picks it up.</p>
   <div style="display:flex;gap:8px;flex-wrap:wrap"><input type="text" id="first-task-text" placeholder="e.g. Add a usage section to the README" style="flex:1;min-width:260px"><button class="primary" data-act="first-task" data-project="${esc(f.project)}">Start</button></div>
   <p class="small" style="margin:10px 0 0">Or let Norn look at the repo and draft a roadmap, rules and a first task <button data-tab="adopt">Look at the repo</button></p>
   <div class="small mute" style="margin-top:8px">Caps in force: <b>${esc(capShown(c.max_claude_workers))}</b> Claude worker(s) · <b>${esc(capShown(c.max_codex))}</b> Codex${c.max_agy != null ? ` · <b>${esc(capShown(c.max_agy))}</b> Antigravity` : ''} · weekly stop <b>${esc(unit(c.weekly_stop_pct, '%'))}</b> · rate cap <b>${esc(unit(c.usage_rate_cap_pct_per_h, '%/h'))}</b> (Settings, Workers &amp; budget)</div></section>`;
}
// rate-override S3 (DEC-b-200): the Pause menu's rate row (u = the strip's usage) - while the rate cap holds (rateOK false) the measured
// rate and "Lift for 2 h"; while a lift holds who lifted it, until when, and "End now"; nothing otherwise. The lift binds every project
// (one machine-level RATE-LIFT), so its buttons name none; the decision lands in the project the menu is on (index.html posts S.project)
const rateRow = (u, ctx) => u?.lift ? `<div id="pause-rate"><b class="small">Rate hold lifted by ${esc(u.lift.by ?? '-')} until ${esc(fmtTime(u.lift.until, ctx.now))}</b><div class="small">New Claude work starts past the hourly cap; it ends by itself. <button data-act="rate-end" title="The rate cap holds again at once">End now</button></div></div>`
  : u?.rateOK === false ? `<div id="pause-rate"><b class="small">Rate hold</b><div class="small">${fin(u.rate) ? `${u.rate.toFixed(2)} %/h over the ${fin(u.cap) ? u.cap.toFixed(2) : '-'} %/h cap` : 'over the hourly cap'}: no new Claude work starts. <button data-act="rate-lift" title="New Claude work starts past the cap for 2 h, every project; the rate stays shown and the lift ends by itself">Lift for 2 h</button></div></div>` : '';
// RM-37: the header's pause menu (index.html #pause-pop) from the overview: the mode in force (who, when, why), one button per mode with
// its one-line effect, what waits on the pause (queued runs held, runs asked to pause, paused hand-offs with a Resume each), Pause half
// (ctx.half = its pick: the confirm line + Confirm) and Resume all; each button names ctx.project, the one project it acts on
export function pauseMenu(o, ctx = {}) {
  const of = ctx.project ? ` in ${esc(ctx.project)}` : '', pz = o.pause, w = o.waiting || { held: 0, asked: [], handoffs: [] }, half = ctx.half, run = r => `${esc(r.run)}${r.lane ? ` (${esc(r.lane)})` : ''}`;
  const now = pz ? `<div><b>Now: ${esc(pz.label)}</b><div class="small mute">${[pz.by && `by ${esc(pz.by)}`, pz.at && esc(fmtTime(pz.at, ctx.now)), pz.why && esc(pz.why)].filter(Boolean).join(' · ')}</div></div>` : '<div><b>Now: nothing paused</b></div>';
  const modes = (o.modes || []).map(m => `<div class="pm-mode"><button data-act="pause-mode" data-mode="${esc(m.mode)}"${pz?.mode === m.mode ? ' aria-pressed="true" disabled' : ''}>${esc(m.label)}${of}</button><span class="small">${esc(m.says)}</span></div>`).join('');
  const wait = [w.held ? `<div class="small">${plural(w.held, 'queued run')} held until release</div>` : '', w.asked.length ? `<div class="small">Asked to pause: ${w.asked.map(run).join(', ')}</div>` : '',
    ...w.handoffs.map(r => `<div class="small">Paused hand-off ${run(r)} ${pauseAct('handoff', r.project, r.run)}</div>`)].join('');
  const pick = half ? `<div class="small" id="pause-half">${esc(half.line)}${half.pick.length ? ` <button data-act="pause-half-go" data-runs="${esc(half.pick.map(r => r.id).join(','))}">Confirm</button>` : ''}</div>` : '';
  return `${now}${modes}${wait ? `<div><b class="small">Waiting on the pause</b>${wait}</div>` : ''}${rateRow(o.usage, ctx)}
    <div class="acts"><button class="ghost" data-act="pause-half" title="Ask the newer half of the running runs to stop at a clean point and hand off">Pause half${of}</button><button data-act="pause-resume-all"${pz || w.handoffs.length ? '' : ' disabled'}>Resume all${of}</button></div>${pick}`;
}


const onMain = r => r.state === 'merged' || r.state === 'installed';
// DLV-MERGED-TRUTH: why Norn cannot tell, and the one Inbox ruling that settles it (its chip and the question's: prose.mjs idChip, readable-text S6)
const dlvWhy = r => r.state === 'unknown' ? `<div class="small mute">${esc(r.unknown_why ?? '')}${r.ruling ? ` · ruling ${idChip(r.ruling, { project: r.project })} in the Inbox` : ` · ${nextTick(r.project)} asks you`}</div>` : '';
// OVERVIEW-TRUTH (2): why a DONE row is not merged (deliverablesView why_not, dlvwhy.mjs), in words with its link: the run opens in the
// live feed drawer, the PR on GitHub; 'no merge queued' and a stopped merge are warn chips
const whyLink = (w, r) => w.url ? ` <a href="${esc(w.url)}" target="_blank" rel="noopener">open</a>`
  : w.run ? ` <span class="link" role="button" tabindex="0" data-feed="${esc(w.run)}" data-project="${esc(r.project)}" title="Open ${esc(w.run)} in the live feed">${esc(w.run)}</span>` : '';
export const dlvWhyNot = r => (!r.why_not ? '' : `<div class="small dlvwhy" data-why="${esc(r.why_not.kind)}">${r.why_not.warn ? chip('warn', r.why_not.text) : `<span class="mute">${esc(r.why_not.text)}</span>`}${whyLink(r.why_not, r)}</div>`);
// RM-b-69 S2: the row's PR in the words of the CLI listing (deliverables.mjs prWords); closed or stuck = the owner is asked (warn); pr-ask S4:
// its GitHub auto-merge - on (merges when its checks pass), refused (warn), or a draft; look-pr S4: held for the controller's or the look
// verdict (no warn: it waits for the controller, nothing is wrong). Who moves it is the 'not merged' line's to say (dlvmerge.mjs prWaits)
const dlvPr = pr => { const n = `PR #${pr.number ?? '?'}`, w = (pr.state === 'closed' ? `${n} closed` : pr.stuck ? `${n} open (stuck)` : `${n} ${pr.state}`)
    + (pr.state === 'closed' ? '' : pr.draft ? ' (draft)' : pr.auto ? ': merges when its checks pass' : pr.held ? `: auto-merge held (${pr.held})` : pr.refused ? `: auto-merge refused (${pr.refused})` : '');
  return `${pr.state === 'closed' || pr.stuck || (pr.refused && !pr.auto) ? chip('warn', w) : esc(w)} <a href="${esc(pr.url)}" target="_blank" rel="noopener">open</a>`; };
export function renderDeliverable(r, ctx = {}) {
  if (!r) return '<div class="small mute">deliverable not found (refresh the page)</div>';
  const reached = { done: 1, unknown: 1, merged: 2, installed: 3 }[r.state] ?? 0;
  const steps = ['done', 'merged', 'installed'].map((s, i) => chip(i < reached ? 'ok' : 'idle', s.toUpperCase())).join(' <span class="mute">&rarr;</span> ');
  const kv = (k, v) => `<span class="mute small">${esc(k)}</span><div>${v}</div>`;
  const nat = r.native == null ? '<span class="mute">not known</span>' : r.native
    ? `${chip('bad', 'native')}<div class="mono small">${(r.native_files || []).map(esc).join('<br>')}</div>` : 'no native code';
  return `<div class="dlvd"><h3 style="margin:10px 0 4px"><span class="id">${esc(r.id)}</span> ${esc(r.branch)}</h3><div class="small" style="margin-bottom:8px">${esc(r.delivers ?? '')}</div>
   <div style="margin:6px 0 12px">${steps} <span class="small mute">target ${esc(r.target)}${r.at_target ? ' · reached' : ''}</span></div>
   <div class="kv">${kv('repo', `<span class="mono small">${esc(r.repo)}</span>`)}${kv('tip', `<span class="mono">${esc(String(r.tip ?? '-').slice(0, 9))}</span>${r.branch_exists === false ? ' <span class="small mute">(branch gone: the tip recorded at DONE)</span>' : ''}`)}
   ${kv('lane / run', `${esc(r.lane ?? '-')} · ${esc(r.run ?? '-')}`)}${kv('done', `${esc(fmtTime(r.done_utc, ctx.now ?? Date.now()))} · ${fin(r.days) ? r.days.toFixed(1) + ' d ago' : '-'}`)}
   ${kv('vs main', fin(r.behind) ? `${r.behind} behind · ${r.ahead ?? '?'} ahead` : onMain(r) ? 'on main' : '-')}${kv('native', nat)}
   ${onMain(r) ? kv('merged', `${esc(r.state_word ?? r.state)}${r.merge_commit ? ` · ${r.merge_commit === r.merge_tip ? 'its last commit' : 'merge commit'} <span class="mono">${esc(String(r.merge_commit).slice(0, 9))}</span>` : ''}${r.merged_at ? ` · ${esc(fmtTime(r.merged_at, ctx.now ?? Date.now()))}` : ''}`) : ''}
   ${r.state === 'unknown' && !r.superseded && !r.dropped ? kv('merged?', `${chip('needs', 'cannot tell')} ${dlvWhy(r)}`) : ''}
   ${r.rehearsal ? kv('merge rehearsal', r.rehearsal.clean ? chip('ok', 'clean') : `${chip('bad', 'conflict')}<div class="mono small">${r.rehearsal.files.map(esc).join('<br>')}</div>`) : ''}
   ${r.dropped ? kv('dropped', `${chip('dropped', 'dropped')} ${esc(r.dropped.why)} <span class="small mute">by ${esc(r.dropped.by ?? '-')}: ended, not merged; nothing to ask</span>`) : ''}
   ${r.superseded ? kv('superseded', `${chip('dropped', 'superseded')} by <span class="mono">${esc(r.superseded.by ?? '-')}</span>: ${esc(r.superseded.why ?? '')} <span class="small mute">ended: that carries its work; nothing to ask</span>`) : ''}
   ${kv('park', r.park ? `${chip('parked', `parked ${Math.floor(r.park.days)} d`)} ${esc(r.park.why)} <span class="small mute">by ${esc(r.park.by ?? '-')}${r.park.expired ? ' · expired: back on the list' : ''}</span>` : `<span class="mute">${r.record_state === 'parked' ? `parked at home ${esc(r.home ?? '-')}` : 'not parked'}</span>`)}
   ${r.why_not ? kv('not merged', dlvWhyNot(r)) : ''}${r.pr ? kv('pull request', dlvPr(r.pr)) : ''}${r.readonly ? '' : kv('question', r.asked ? `${idChip(r.asked, { project: r.project })} (one per deliverable)` : r.due ? `${chip('open', 'question due')} ${r.pr?.state === 'closed' || r.pr?.stuck ? nextTick(r.project) : 'the next check-in'} asks` : '<span class="mute">none</span>')}</div>
   ${r.ended || r.readonly ? '' : `<h3 style="margin:14px 0 4px">Move it</h3><div class="mono small" style="white-space:pre-wrap">norn deliverables park ${esc(r.id)} --why "&lt;the owner's reason&gt;"
norn deliverables unpark ${esc(r.id)}
norn deliverables ask ${esc(r.id)}      (one question per deliverable)${r.resolve ? `
norn deliverables resolve ${esc(r.id)}  (${esc(r.resolve.why)}; native = door work)` : ''}</div>`}
   <div class="small mute" style="margin-top:8px">MERGED comes from the PR on GitHub, else git, else the change itself found on main (equivalent); INSTALLED from the last install receipt.</div></div>`;
}

/**
 * RM-30 S1: a directive the page sent was refused as a restatement of an active one (/api/directive 409 { dup }). x = { text, dup:
 * { id, line, why } } -> the plain-words notice: which directive it matches, Open it, Replace it with this wording (supersede, recorded),
 * Keep both (new: true), Cancel. '' when there is nothing to say.
 */
export function dupRefusal(x) {
  if (!x?.dup?.id) return '';
  const id = esc(x.dup.id);
  return `<div class="dupask" role="alert"><b>Not written: this says the same as ${id}, an active directive.</b>
    <div class="dupcmp small"><div><span class="olab">${id} says</span>${renderProse(x.dup.line ?? '')}</div><div><span class="olab">you wrote</span>${renderProse(String(x.text ?? '').slice(0, 400))}</div></div>
    <div class="small mute">Matched by ${esc(x.dup.why ?? 'its words')}. Two active directives that say the same thing get read twice at every check-in.</div>
    <div class="dupbtns"><button data-act="dup-open" data-id="${id}">Open ${id}</button><button class="primary" data-act="dup-replace" data-id="${id}">Replace it with this wording</button><button class="ghost" data-act="dup-new">Keep both</button><button class="ghost" data-act="dup-close">Cancel</button></div></div>`;
}
