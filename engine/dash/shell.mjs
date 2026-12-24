// NORN-UI-NAV (SPEC 4.1 item 2): the dashboard shell - one flat bar of 3 (Lanes, Runs, More; X2c, X2e: the controller and its inbox panel are the
// window's, cwindow.mjs, its bar above this one on a phone, its count the one needs-you count) the same on desktop and phone, as link nav (`<nav>` + aria-current, not a tablist: the APG keeps tabs for panels on one page); the More sheet (the low-use
// pages under plain group headings, a popover on desktop and a bottom sheet on a phone); the status strip under the header (from
// GET /api/strip, which never builds the run tree); the router (a page id opens itself, anything else opens Lanes - the router's
// default rule, no alias table); and the keyed refetch contract: each page declares the state-stream keys it reads, so a pulse
// repaints the strip only and a record append refetches the open page only when the page reads that file. The header (UI redesign
// 2026-11-20, header-agents S5): the Workers box (widgets.mjs workersBox), the check-ins group box (checkinStatus + Pause + Run tick now) and the cog
// (renderCog), which opens Settings over the page - Settings is on neither the bar nor the More sheet; right of the cog, Norn's version (renderVersion).
// LANES and RUNS build on: BAR / MORE ids, renderBar / renderMore / renderStatus markup ids (#tabs, #tab-<id>, #more-sheet,
// #status-strip), PAGE_KEYS (from the page descriptors in ui.mjs), routeTab.
import { confirmAct } from './confirm.mjs';
import { TABS, PAGES, changeSubview } from './ui.mjs';
import { acts as inboxActs } from './pages/inbox-acts.mjs';
import { esc, fin, int, pct, fmtTime, worstState, scopeWords } from './cells.mjs';
import { reachPanel } from './pages/settings.mjs';
import { svg, G } from './icons.mjs';

// the bar's 2 pages, in order: [id, label]; each drawn with its glyph (icons.mjs G) beside the word
export const BAR = [['lanes', 'Lanes'], ['runs', 'Runs']];
// the More sheet: [group heading, page ids]
export const MORE = [['Health', ['spend', 'slop', 'tests', 'code', 'context']], ['History', ['records', 'ledger', 'docs', 'dwarves']], ['Plan', ['roadmap']]];
/** the page the header's cog opens (over the page: index.html #setview) - the one page on neither the bar nor the More sheet */
export const COG = 'settings';
const HEALTH = MORE[0][1];
const LABEL = Object.fromEntries(TABS);

/** the page a ?tab= value opens: a page id itself (or the setup page), anything else Lanes */
export const routeTab = id => (Object.hasOwn(PAGES, id) ? id : 'lanes');

// Shared navigation, viewers and the header's pause menu have no current-page owner.
const acts = {
  more: (b, c) => c.moreShow(!c.S.moreOpen),
  rid: (b, c, e) => { e.preventDefault(); c.ridGo(b.dataset.rid, b.dataset.project); },
  sub: ({ dataset: d }, { S, tabUrl, render }) => { changeSubview(S, d.sub); history.pushState(null, '', tabUrl()); render(); },
  'sub-more': (b, { S, render }) => { S.subLimit = (S.subLimit || S.last?.limit || 40) + 40; render(); },
  'reload-keep': (b, c) => c.reloadKeep(),
  'pic-open': (b, c) => c.picView.open(b),
  'pause-mode': ({ dataset: d }, { S, act, post }) => act(() => post('/api/pause', { project: S.project, mode: d.mode })),
  'pause-half': (b, { S, post, pausePaint, err }) => post('/api/pause/half', { project: S.project }).then(h => { S.half = h; pausePaint(); }, e => err(e.message)),
  'pause-half-go': ({ dataset: d }, { S, act, post }) => act(async () => { await post('/api/pause', { project: S.project, runs: d.runs.split(','), why: 'pause half' }); S.half = null; }),
  'pause-resume-all': (b, { S, act, post }) => act(() => post('/api/pause', { project: S.project, resume: 'all' })),
  'rate-lift': ({ dataset: d }, { S, act, post }) => { const t = prompt('Lift the rate hold for 2 h: new Claude work starts past the hourly cap in every project; the rate stays shown and the lift ends by itself. Why? (your words go in the decision)');
    if (t?.trim()) act(() => post('/api/rate', { project: d.project || S.project, lift: 120, why: t })); },
  'rate-end': (b, { S, act, post }) => { if (confirmAct({ does: 'End the rate hold lift now: the hourly cap holds again at once, in every project.', undo: 'Lift for 2 h again, in this menu' })) return act(() => post('/api/rate', { project: S.project, end: true })); },
};
// These must run before a nested row or the thread's own button listener can consume the same click.
const captureActs = {
  'diff-open': (b, c) => c.dvOpen(b),
  'chat-older': (b, c) => c.chatView.older(),
};

// A handler has one owner. Capture the owner at registration so the dispatched function and its count cannot drift.
export function pageActions(useCount, pages = PAGES) {
  const table = Object.create(null);
  function register(url, handlers, capture = false) {
    for (const [key, run] of Object.entries(handlers)) {
      if (table[key]) throw new Error(`duplicate dashboard action: ${key}`);
      table[key] = (b, c, e) => {
        if (e?.type === 'click' && (b.tagName === 'INPUT' || b.tagName === 'SELECT')) return;   // opening a picker is not a change
        useCount.count(url, key); return run(b, c, e);
      };
      table[key].capture = capture;
    }
  }
  for (const [id, page] of Object.entries(pages)) register(page.actsUrl ?? `/pages/${id}-acts.mjs`, page.acts);
  register('/pages/inbox-acts.mjs', inboxActs);   // controller window, on every page
  register('/shell.mjs', acts);
  register('/shell.mjs', captureActs, true);
  return table;
}

const href = (project, id) => esc(`?project=${encodeURIComponent(project ?? '')}&tab=${id}`);
const dot = (st, words) => (st === 'warn' || st === 'bad' ? `<span class="dot tone-${st}" role="img" aria-label="${esc(words)}"></span>` : '');
// ui-pass S2: the one go-to box (goto.mjs parses it, index.html gotoOpen opens it) - at the end of the bar from 900 px up, in the More sheet below
// (base.css shows one of the two). o.goto: { text, miss } keeps the typed text across a repaint and shows a miss on the box's own line
const goto = (id, g = {}) => `<form class="goto" role="search" data-goto><input id="${id}" type="search" name="q" aria-label="Go to" placeholder="go to" autocomplete="off" spellcheck="false" value="${esc(g.text ?? '')}">${g.miss ? `<div class="goto-miss" role="status">not found: ${esc(g.miss)}</div>` : ''}</form>`;
/** the bar: 2 links + the More button + the go-to box. o: { project, health: { spend|slop|tests|context: 'ok'|'warn'|'bad'|null }, goto } */
export function renderBar(tab, o = {}) {
  const inMore = MORE.some(([, ids]) => ids.includes(tab)), sick = worstState(o.health);
  const links = BAR.map(([k, l]) => `<a href="${href(o.project, k)}" id="tab-${k}" data-tab="${k}"${k === tab ? ' aria-current="page"' : ''}>${G[k]}<span class="bl">${l}</span></a>`).join('');
  return `<nav class="pagebar" id="tabs" aria-label="Pages">${links}<button type="button" id="tab-more" data-act="more" aria-haspopup="dialog" aria-expanded="${!!o.open}" aria-controls="more-sheet"${inMore ? ' aria-current="page"' : ''}>${G.more}<span class="bl">More</span>${dot(sick, 'a Health page needs a look')}</button>${goto('goto', o.goto)}</nav>`;
}
/** the header's cog: a link to Settings (a plain click opens the overlay, index.html), current while Settings is open */
export const renderCog = (tab, o = {}) => `<a href="${href(o.project, COG)}" id="tab-${COG}" class="cog" data-tab="${COG}" title="Settings" aria-label="Settings"${tab === COG ? ' aria-current="page"' : ''}>${G.settings}</a>`;
/** remote-header S1 (PLAN section 2): the header's phone-access icon right before the cog - a phone outline with the state's dot at its top
 *  right, each tone its own shape (ok a disc, warn a triangle, bad a square with !; off no dot, the phone muted), never colour alone; its
 *  title and aria-label are the state's words. r = /api/strip .reach (reach.mjs reachOf), null until the first sample; o.open: #reach-pop shown */
const RDOT = { ok: '<circle cx="12.5" cy="3.5" r="3.2"/>', warn: '<path d="M12.5 .2l3.5 6.3H9z"/>', bad: '<rect x="9.2" y=".2" width="6.6" height="6.6" rx="1"/><path d="M12.5 1.5v2.7M12.5 5.3v.1" class="rbang"/>' };
const PHONE = '<rect x="3.2" y="1.5" width="8" height="13" rx="1.6" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M6.2 12.2h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>';
export const renderReach = (r, o = {}) => { const words = r?.words ?? 'Phone access: not checked yet', tone = r?.tone ?? 'none';
  return `<button type="button" id="reach" class="reach tone-${esc(tone)}" title="${esc(words)}" aria-label="${esc(words)}" aria-haspopup="dialog" aria-expanded="${!!o.open}" aria-controls="reach-pop">${svg(PHONE + (RDOT[tone] ? `<g class="rdot">${RDOT[tone]}</g>` : ''))}</button>`; };
/** the panel #reach opens, under the header like #pause-pop (closed: hidden); o: { open, remote (/api/remote), fresh (a fresh check is on its way) } */
export const renderReachPop = (r, o = {}) => `<div id="reach-pop" class="ppop rpop" role="dialog" aria-label="Phone access"${o.open ? '' : ' hidden'}>${o.fresh ? '<p class="small mute" role="status">Checking ...</p>' : ''}${reachPanel(r, o)}</div>`;
/** norn-version S1: the header's last item, small and muted right of the cog: v<version> of the code the dashboard runs (v = /api/strip
 *  .version; null = not come yet), its sha and date in the title; `update` when the checkout's HEAD is newer (a restart runs it) */
export const renderVersion = v => v?.version ? `<span id="nver" class="nver" title="norn ${esc(v.version)} (${v.sha ? `${esc(v.sha)}, ${esc(v.date)}` : 'no git'})">v${esc(v.version)}${v.update ? `<span class="nup" title="restart to run ${esc(v.update)}">update</span>` : ''}</span>` : '<span id="nver" class="nver" hidden></span>';
// the pause in the check-ins box: the project's mode; on the page of all projects how many of them are paused (ov.pause is the first one's)
const pauseWords = ov => { const rows = ov.projects?.length > 1 ? ov.headcount.norn.projects : null, n = rows?.filter(r => r.pause).length;
  return n ? `<b>${n} of ${rows.length} projects paused</b>` : !rows && ov.pause ? `<b>${esc(ov.pause.label)}</b>` : 'check-ins <b>on</b>'; };
/** the check-ins group box's status line (ov = the /api/strip answer): the status time (local), check-ins on / the pause mode, a
 *  tick running, the stream live; o: { live, remote (a remote viewer's name) }. It does not name the project: the Workers row beside it
 *  and both buttons do (header-agents S5: the box stays one line at 1440 px) */
export const checkinStatus = (ov, o = {}) => `status ${esc(fmtTime(ov.now))} · ${pauseWords(ov)}${ov.checkin_locked ? ' · tick running' : ''} · ${o.live ? 'live' : 'reconnecting ...'}${o.remote ? ` · remote: ${esc(o.remote)}` : ''}`;
/** the More sheet (hidden until More opens it): the phone's go-to box, then every page not on the bar under its group heading; the open page marked */
export function renderMore(tab, o = {}) {
  const h = o.health || {};
  const group = ([name, ids]) => `<section>${name ? `<h3>${esc(name)}</h3>` : ''}<ul>${ids.map(k => `<li><a href="${href(o.project, k)}" data-tab="${k}"${k === tab ? ' aria-current="page"' : ''}>${G[k]}<span class="bl">${esc(LABEL[k])}</span>${HEALTH.includes(k) ? dot(h[k], `${LABEL[k]} needs a look`) : ''}</a></li>`).join('')}</ul></section>`;
  return `<div id="more-sheet" class="sheet" role="dialog" aria-label="More pages"${o.open ? '' : ' hidden'}>${goto('goto-m', o.goto)}${MORE.map(group).join('')}</div>`;
}

// ---- the status strip: the page project's n running (its cap, reserve and merge slot are the header's Workers box's: header-agents S6,
// SPEC F7 - the strip never repeats them), usage vs the weekly guard and the hourly cap, the next check-in, the needs-you count, the slop meter. Each
// field shows "…" until /api/strip answers (index.html keeps the last answer while a newer one loads). Norn look: the three Norns -
// Urd what was (landed by the lanes today, usage spent), Verdandi what is (running, parked), Skuld what shall be (needs you, queued, next check-in).
// OVERVIEW-TRUTH (4): the strip names its scope - the counts are the page's project(s), the usage is the account's (every project)
const WAIT = '<span class="mute">…</span>';
const besideWeekly = (ms = []) => ms.map(x => ` · ${esc(x.label)} <b>${pct(x.pct)}</b>`).join('');   // model-limits S2e: each model reading after the weekly
function fields(s, ctx) {
  if (!s) return { running: WAIT, usage: WAIT, checkin: WAIT, needs: WAIT };
  const u = s.usage || {}, ck = s.checkin || {};
  const who = s.projects?.length === 1 && ctx.project && ctx.project !== 'all' ? `${esc(ctx.project)}: ` : '';
  // rate-override S3 (DEC-b-200): a lift in force keeps the measured rate and says until when the hold is lifted (who: the Pause menu)
  const usage = u.billing?.type === 'api' ? esc(u.billing.label ?? 'API billing')
    : `usage <b>${pct(u.weeklyUsed)}</b>${besideWeekly(u.models)} of ${pct(u.weeklyStopPct, 0)}${fin(u.rate) ? ` · ${u.rate.toFixed(2)} %/h of ${fin(u.cap) ? u.cap.toFixed(2) : '-'}` : ''}${u.lift ? ` · hold lifted until <b>${esc(fmtTime(u.lift.until, ctx.now))}</b>` : ''}`;
  // due: the latest time (a change brings one at the next tick); past = no tick has come since, for the tick that finds the wait over is in it (tick.mjs)
  const due = ck.due ? `<b>${esc(fmtTime(ck.due, ctx.now))}</b>` : null;
  const checkin = ck.paused ? 'check-ins paused' : ck.running ? 'check-in <b>running</b>' : !due ? 'next check-in: not known yet' : Date.parse(ck.due) > ctx.now ? `next check-in by ${due}` : `check-in due since ${due}`;
  // slop-meter S1: the meter from the last daily report (one project, SloppaChoppa on): score, band, the 7-day change (up = sloppier)
  const m = s.slop, turn = fin(m?.delta) && Math.round(m.delta) ? ` ${m.delta > 0 ? '↑' : '↓'}${int(Math.abs(Math.round(m.delta)))}` : '';
  return { running: `${who}<b>${int(s.running)} running</b>`, usage, checkin, needs: `<b>${int(s.needs_you ?? 0)}</b> need you`,
    slop: m ? `slop <b>${int(Math.round(m.score))}</b> ${esc(m.band)}${turn}` : '', slow: slowWord(s.speed) };
}
// dash-speed S2: the speed breach over now furthest over its budget (speedwatch.mjs strip), "slow: lanes 2.3 s (budget 0.2 s)"; both in seconds from
// a value of 1 s up, else both in ms (a 331 ms loop in seconds read "0.3 s (budget 0.3 s)")
const amount = (v, unit, s) => (unit === 'ms' ? (s ? `${(v / 1000).toFixed(1)} s` : `${int(Math.round(v))} ms`) : unit === 'n' ? int(v) : `${v} ${esc(unit)}`);
const slowWord = sp => { const w = sp?.worst; if (!w) return '';
  return `slow: <b>${esc(w.route ? w.route.replace(/^\/api\//, '') : w.budget.replace(/_/g, ' '))}</b> ${amount(w.value, w.unit, w.value >= 1000)} (budget ${amount(w.limit, w.unit, w.value >= 1000)})`; };
/** s: the /api/strip answer (null = not come yet); ctx: { look, project, now } */
export function renderStatus(s, ctx = {}) {
  const f = fields(s, { now: ctx.now ?? Date.now(), project: ctx.project }), st = s?.strip, slop = f.slop ? `<a href="${href(ctx.project, 'slop')}" data-tab="slop" id="strip-slop" title="the slop meter: 0-100, higher is sloppier; the arrow is the change in 7 days">${f.slop}</a>` : '', scope = ` title="counts for ${esc(scopeWords(ctx))}; usage: your Claude account (every project)"`, link = (id, html) => `<a href="${href(ctx.project, id)}" data-tab="${id}">${html}</a>`,
    // X2d: what needs him opens the controller window's inbox panel on Needs you (index.html's act cw-panel), the slow word with its card marked
    needs = `<button type="button" class="lnk" data-act="cw-panel" title="what needs you, in the controller window's inbox">${f.needs}</button>`,
    slow = f.slow ? `<button type="button" class="lnk" data-act="cw-panel" data-id="inbox-speed" id="strip-slow" title="a dashboard speed budget is over: its row in the inbox says since when">${f.slow}</button>` : '';
  if (ctx.look === 'norn') {
    const part = (tone, name, html) => `<span class="np tone-${tone}"><b>${name}</b><span>${html}</span></span>`;
    return `<div class="sstrip norns" id="status-strip" aria-label="Status"${scope}>${part('urd', 'Urd', `${st ? `${int(st.landed_today)} landed by lanes today · ` : ''}${f.usage}`)}`
      + `${part('verd', 'Verdandi', `${link('runs', f.running)}${st ? ` · ${int(st.parked)} parked` : ''}${slop ? ` · ${slop}` : ''}${slow ? ` · ${slow}` : ''}`)}`
      + `${part('skuld', 'Skuld', `${needs}${st ? ` · ${int(st.queued)} queued` : ''} · ${f.checkin}`)}</div>`;
  }
  return `<div class="sstrip" id="status-strip" aria-label="Status"${scope}>${link('runs', f.running)}<span>${f.usage}</span><span>${f.checkin}</span>${needs}${slop}${slow}</div>`;
}

/** the strip on the page: paint(answer, { look, project }) draws an answer, tick() the held one again. Its words change with the clock too - "next check-in
 * by 21:05" is "check-in due since 21:05" a minute later - and the answer of an idle project stays the same for hours, which repaints nothing (a 304): so
 * index.html calls tick() on the page's clock. put(html) is called only when the html differs from the one shown: a focused link in it stays */
export function stripPainter(put) {
  let ov = null, ctx = {}, shown = null;
  const tick = (now = Date.now()) => { const h = ctx.project ? renderStatus(ov, { ...ctx, now }) : '<div class="sstrip" id="status-strip" hidden></div>'; if (h !== shown) put(shown = h); };
  return { tick, paint: (s, c, now) => { ov = s; ctx = c; tick(now); } };
}

// ---- keyed refetch (SPEC 4.1 item 2, concepts/AUDIT.md A-02): the state stream's events as keys - 'strip' (the status strip), a
// records file name (records, runs, deliverables ...), a part of the `derived` event (a watched non-record file or server cache:
// PARTS), 'state' (the pause / quiet / tick flags), 'all' (a reset or a reconnect: anything may have changed). A page refetches only
// for its own keys. Lanes and Runs: 'mail' too - a mail to a lane is an item of its running run's checklist (progress.mjs runProgress)
// (CI-47466891083). dash-speed S11a (RM-b-82, DEC-b-387): `derived` names its parts - a quiet Lanes page refetched 12 of 16 tabs at the
// 15 s cap of one coarse event. A page key is a file or a part: roadmap is both (the tree's hash, roadmap.jsonl: the roadmap changed),
// guard both (the Guard's logs, guard.jsonl's alarms: the pages listing every part show either); the strip tells them apart.
export const PAGE_KEYS = Object.fromEntries(Object.entries(PAGES).map(([id, page]) => [id, page.keys]));
// what /api/strip reads (routes/shell.mjs statusStrip): the fold (records, runs), the lane counts (worldOf: deliverables, the deliverables
// from git, the plan, the clock's part, the branch scan, the tree), the setup gaps (roadmap), the needs-you rows (adopt), the usage reading and live usage,
// the slop meter (the guard part) - never mail, collide, guard / waiver / instruction records, the ledger, the docs, the account usage
export const STRIP_FILES = ['records', 'runs', 'deliverables', 'adopt', 'roadmap'], STRIP_PARTS = ['reading', 'live', 'branches', 'dlv', 'plan', 'lanes', 'roadmap', 'guard'];
const withStrip = (keys, read) => (keys.some(k => read.includes(k)) ? ['strip', ...keys] : keys);
/** a stream event -> its keys */
export function keysOf(ev, data = {}) {
  if (ev === 'pulse') return ['strip'];
  if (ev === 'rec') return withStrip([String(data.file ?? '').replace(/\.jsonl$/, '')], STRIP_FILES);
  if (ev === 'derived') return withStrip((data.parts ?? []).map(String), STRIP_PARTS);   // one key per part
  if (ev === 'state') return ['strip', 'state'];
  return ['all'];   // reset, hello (a reconnect may have missed events)
}
/** what a render with these reasons refetches on page tab. Reasons outside the keys (the scheduler's 'again' / 'visible', a chat
 *  line - the Controller's thread repaints itself) add nothing; an empty list is a direct render (both) */
export function refetchFor(tab, why = [], sub = null) {
  if (!why.length || why.includes('all')) return { strip: true, page: true };
  const keys = new Set(why), views = PAGES[tab]?.viewKeys;
  const extra = views && Object.hasOwn(views, sub) ? views[sub] : [];
  return { strip: keys.has('strip'), page: [...(PAGE_KEYS[tab] || []), ...extra].some(k => keys.has(k)) };
}
