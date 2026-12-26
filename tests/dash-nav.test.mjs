// NORN-UI-NAV (SPEC 4.1): the shell - one flat bar (Lanes, Runs, More; X2c, X2e: the controller and its inbox are the window's) as link nav, the More sheet, the status strip
// from GET /api/strip (never the run tree), the router (unknown / retired ids open Lanes), keyed refetch (a pulse refreshes the strip
// only), one needs-you count (the window's bar, the title, the strip and each /api/lanes row's `needs`); the header (UI redesign 2026-11-20):
// the worker pool, the check-ins group box, the cog that opens Settings over the page, local times. Sandbox only: the shared dash
// fixture (temp dirs) and a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { isNeed } from '../engine/dash/terms.mjs';
import { TABS } from '../engine/dash/ui.mjs';
import { BAR, MORE, COG, routeTab, renderBar, renderMore, renderStatus, renderCog, checkinStatus, PAGE_KEYS, keysOf, refetchFor } from '../engine/dash/shell.mjs';
import { fmtTime, fmtDate } from '../engine/dash/cells.mjs';
import { workersBox } from '../engine/dash/widgets.mjs';
import { DOCK_W } from '../engine/dash/cwindow.mjs';
import { agentOf, agentSessions } from '../engine/lib/agentprocs.mjs';
import { reachOf } from '../engine/lib/reach.mjs';
import { fixture, ENGINE } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const RETIRED = ['overview', 'work', 'health', 'history', 'home', 'talk', 'controller', 'inbox'], IDS = TABS.map(t => t[0]);

test('the bar is Lanes, Runs + More (X2c, X2e: the controller and its inbox panel live in the window): links with aria-current, no badge, no tablist; More lists every other page but Settings (the cog)', () => {
  assert.deepEqual(BAR.map(b => b[0]), ['lanes', 'runs']);
  for (const r of RETIRED) assert.ok(!IDS.includes(r), `${r} retired`);
  const more = MORE.flatMap(([, ids]) => ids);
  assert.deepEqual([...BAR.map(b => b[0]), ...more, COG].sort(), [...IDS].sort(), 'every page once: on the bar, in More or the cog');
  assert.equal(COG, 'settings'); assert.ok(!more.includes('settings'), 'Settings is not a page in More');
  assert.deepEqual(MORE.map(g => g[0]), ['Health', 'History', 'Plan']);
  const html = renderBar('runs', { project: 'p', needs: 4 });
  assert.match(html, /^<nav class="pagebar" id="tabs" aria-label="Pages">/); assert.ok(!/role="tab/.test(html), 'link nav, not a tablist');
  assert.equal((html.match(/<a /g) || []).length, BAR.length); assert.equal((html.match(/data-act="more"/g) || []).length, 1, 'the bar links + More');
  assert.match(html, /<a href="\?project=p&amp;tab=runs" id="tab-runs" data-tab="runs" aria-current="page">/);
  assert.doesNotMatch(html, /class="count"|tab-inbox/, 'no badge and no Inbox entry: the window\'s bar carries the needs-you count');
  for (const [k] of BAR) assert.match(html, new RegExp(`id="tab-${k}"[^>]*><svg [^>]*aria-hidden="true"`), `${k}: a drawn glyph beside its word`);
  assert.ok(!/[⚙☰✉⚑]/.test(html), 'no gear / burger / envelope glyph for a page');
  // a More page open: More is current, the sheet marks the page; a Health page in a bad state dots More and its entry
  const m = renderBar('slop', { project: 'p', health: { slop: 'warn' } });
  assert.match(m, /<button[^>]*id="tab-more"[^>]*data-act="more"[^>]*aria-current="page"/); assert.match(m, /class="dot tone-warn"/);
  const sh = renderMore('slop', { project: 'p', health: { slop: 'warn' } });
  for (const id of more) assert.match(sh, new RegExp(`<a href="\\?project=p&amp;tab=${id}" data-tab="${id}"`), `${id} in the sheet`);
  assert.match(sh, /data-tab="slop" aria-current="page"/); assert.match(sh, /<h3>Health<\/h3>/);
  assert.match(sh, /id="more-sheet"[^>]*role="dialog"[^>]*aria-label="More pages"/);
});

test('every page in More has its own drawn glyph before its word (a page added to MORE without one turns this red); no two glyphs alike; the health dot after the word', () => {
  const svgOf = (html, id) => (new RegExp(`data-tab="${id}"[^>]*>(<svg [^>]*aria-hidden="true"[^]*?</svg>)<span class="bl">${TABS.find(t => t[0] === id)[1]}</span>`).exec(html) || [])[1];
  const sh = renderMore('spend', { project: 'p', health: { slop: 'warn' } }), bar = renderBar('lanes', { project: 'p' }), cog = renderCog('lanes', { project: 'p' });
  const glyphs = {};
  for (const id of MORE.flatMap(([, ids]) => ids)) { glyphs[id] = svgOf(sh, id); assert.ok(glyphs[id], `${id}: a glyph before its word in the More sheet`); }
  for (const [k] of BAR) glyphs[k] = (new RegExp(`id="tab-${k}"[^>]*>(<svg[^]*?</svg>)`).exec(bar) || [])[1];
  glyphs.more = (/id="tab-more"[^>]*>(<svg[^]*?<\/svg>)/.exec(bar) || [])[1]; glyphs.settings = (/(<svg[^]*?<\/svg>)/.exec(cog) || [])[1];
  const all = Object.entries(glyphs);
  for (const [k, g] of all) assert.ok(g, `${k} has a glyph`);
  assert.equal(new Set(all.map(([, g]) => g)).size, all.length, 'no two glyphs of bar + sheet + cog + More are the same SVG');
  assert.ok(!/[⚙☰✉⚑]/.test(sh), 'no emoji glyph in the sheet');
  assert.match(sh, /data-tab="slop"[^>]*><svg[^]*?<\/svg><span class="bl">Slop<\/span><span class="dot tone-warn" role="img" aria-label="Slop needs a look"><\/span><\/a>/, 'the dot after the word');
  assert.match(sh, /data-tab="spend" aria-current="page"><svg/, 'the open page still marked');
});

test('the router: a page id opens itself; unknown or retired ids open Lanes (no alias table)', () => {
  for (const id of IDS) assert.equal(routeTab(id), id);
  assert.equal(routeTab('adopt'), 'adopt', 'the setup page');
  for (const id of [...RETIRED, null, '', 'nope']) assert.equal(routeTab(id), 'lanes', String(id));
  const html = fs.readFileSync(path.join(ENGINE, 'dash', 'index.html'), 'utf8');
  assert.ok(!/renderNav|renderBottomBar|destOf|\bNAV\./.test(html), 'the old bars are gone');
});

test('keyed refetch: a pulse refreshes the strip only; a rec refetches the open page only when it reads that file', () => {
  for (const t of IDS) assert.ok(Array.isArray(PAGE_KEYS[t]) && PAGE_KEYS[t].length, `${t} declares its keys`);
  assert.deepEqual(keysOf('pulse', {}), ['strip']);
  assert.deepEqual(refetchFor('runs', keysOf('pulse', {})), { strip: true, page: false });
  assert.deepEqual(refetchFor('runs', keysOf('rec', { file: 'runs' })), { strip: true, page: true });
  assert.deepEqual(refetchFor('records', keysOf('rec', { file: 'runs' })), { strip: true, page: true }, 'Records weights include run notes');
  assert.deepEqual(refetchFor('records', keysOf('rec', { file: 'records' })), { strip: true, page: true });
  assert.deepEqual(refetchFor('settings', keysOf('reset', { file: 'runs' })), { strip: true, page: true }, 'a reset refetches everything');
  assert.deepEqual(refetchFor('lanes', ['chat']), { strip: false, page: false }, 'a chat line is the thread only (Controller)');
  assert.deepEqual(refetchFor('spend', keysOf('derived', { parts: ['account'] })), { strip: false, page: true });
});

test('the status strip: running (never the machine sum of the caps), usage vs guard and hourly cap, the next check-in, the needs count; "…" until its data comes', () => {
  const none = renderStatus(null, { look: 'classic' });
  assert.match(none, /id="status-strip"/); assert.equal((none.match(/…/g) || []).length, 4);
  const s = { needs_you: 2, running: 2, usage: { weeklyUsed: 40, weeklyStopPct: 95, rate: 0.2, cap: 0.43, guard: 'ok' },
    checkin: { running: false, due: '2030-01-10T12:30:00.000Z' }, strip: { landed_today: 3, running: 2, parked: 1, questions: 2, queued: 4 } };
  const txt = h => h.replace(/<[^>]+>/g, '');
  const c = txt(renderStatus(s, { look: 'classic', project: 'p', now: Date.parse('2030-01-10T12:00:00.000Z') }));
  assert.match(c, /2 running/); assert.doesNotMatch(c, /running \/ 7/, 'never claude cap + codex cap (dash-owner-1123 s.9)'); assert.match(c, /40\.0 % of 95 %/); assert.match(c, /0\.20 %\/h of 0\.43/); assert.match(c, /next check-in/); assert.match(c, /2 need you/);
  assert.ok(!/Urd|Verdandi|Skuld/.test(c), 'classic: plain labels');
  const n = txt(renderStatus(s, { look: 'norn', project: 'p', now: Date.parse('2030-01-10T12:00:00.000Z') }));
  assert.match(n, /Urd[^]*Verdandi[^]*Skuld/); assert.match(n, /2 running/); assert.doesNotMatch(n, /running \/ 7/); assert.match(n, /2 need you/);
  // merge-slot: the merge slot is its own pool beside the lane workers - since header-agents S6 (SPEC F7) the header's Workers box shows it
  const p = { project: 'p', workers: 2, merge: 1, codex: 0, own: 0, queued: 0, held: 0, pause: null, reserve: 0, ceiling: null };
  const w = workersBox({ at: '2030-01-10T12:00:00.000Z', norn: { workers: { n: 2, cap: 8 }, merge: { n: 1, cap: 1 }, codex: { n: 0, cap: 1 }, own: [], queued: 0, held: 0, projects: [p] },
    homes: [], unsynced: [], outside: null }, { project: 'p', order: ['p'] });
  const ws = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.match(ws(w.match(/<div class="wktot"[^]*?<\/div>/)[0]), /^Total 2\/9 merge 1\/1 /, 'the Workers box counts the merge slot apart: 2 workers, merge 1 / 1');
  assert.match(ws(w.match(/<button[^>]*id="wk-row"[^]*?<\/button>/)[0]), /^p 2\/9 merge 1 /, "and the project's row: its 2 workers of the combined machine cap 9, its merge 1");
});

test('the header: the cog links Settings, the check-ins status line, the worker pool counted apart; times print local, no Z', () => {
  const cog = renderCog('lanes', { project: 'p' });
  assert.match(cog, /^<a href="\?project=p&amp;tab=settings" id="tab-settings" class="cog" data-tab="settings" title="Settings" aria-label="Settings"><svg /);
  assert.match(renderCog('settings', { project: 'p' }), /aria-current="page"/); assert.doesNotMatch(cog, /aria-current/);
  const prev = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Kolkata';   // +05:30, no DST: 22:34Z is 04:04 the next day there
    const now = Date.parse('2026-11-21T00:00:00Z');
    assert.equal(fmtTime('2026-11-20T22:34:00Z', now), '04:04', 'local wall time, no Z');
    assert.equal(fmtTime('2026-11-20T10:00:00Z', now), '11-20 15:30', 'another local day: month-day + time');
    assert.equal(fmtTime('2025-11-20T10:00:00Z', now), '2025-11-20 15:30', 'another year: the full date');
    assert.equal(fmtDate('2026-11-20T22:34:00Z'), '2026-11-21'); assert.equal(fmtTime('nope'), '-'); assert.equal(fmtDate(null), '-');
    const st = checkinStatus({ now: '2026-11-20T22:34:00Z', pause: null, checkin_locked: true }, { live: true });
    assert.equal(st.replace(/<[^>]+>/g, ''), `status ${fmtTime('2026-11-20T22:34:00Z')} · check-ins on · tick running · live`);
    assert.match(checkinStatus({ now: '2026-11-20T22:34:00Z', pause: { label: 'Hold the queue' } }, { live: false, remote: 'phone' }), /<b>Hold the queue<\/b> · reconnecting \.\.\. · remote: phone$/);
  } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
});

test("agentSessions: the Claude Code and Codex CLI sessions on the machine, Norn's apart from the others; one per process tree; the desktop apps and their helpers are not sessions", () => {
  assert.equal(agentOf({ name: 'claude.exe', cmd: 'C:\\u\\x\\.local\\bin\\claude.exe -p' }), 'claude');
  assert.equal(agentOf({ name: 'node.exe', cmd: 'node C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js' }), 'claude');
  assert.equal(agentOf({ name: 'Claude.exe', cmd: '"C:\\u\\x\\AppData\\Local\\AnthropicClaude\\app-1.0\\Claude.exe"' }), null, 'the desktop app');
  assert.equal(agentOf({ name: 'codex', cmd: '/usr/bin/codex exec' }), 'codex'); assert.equal(agentOf({ name: 'node', cmd: 'node /x/@openai/codex/bin/codex.js' }), 'codex');
  assert.equal(agentOf({ name: 'node.exe', cmd: 'node server.mjs' }), null);
  // both apps from the Microsoft Store, open with no session in them: the header counted "outside Norn: Claude 1, Codex 2" for as long as they were open
  assert.equal(agentOf({ name: 'claude.exe', cmd: '"C:\\Program Files\\WindowsApps\\Claude_19.1.0.0_x64__abc\\app\\claude.exe" ' }), null, 'the Claude app');
  const codex = '"C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1.0.0_x64__abc\\app\\resources\\codex.exe" -c features.x=true';
  assert.equal(agentOf({ name: 'codex.exe', cmd: `${codex} app-server --analytics-default-enabled -c features.y=true` }), null, 'the Codex app\'s server');
  assert.equal(agentOf({ name: 'codex.exe', cmd: `${codex} -c "login=\\"chatgpt\\"" exec-server --concurrent-requests 32` }), null, 'and its other one');
  assert.equal(agentOf({ name: 'node', cmd: 'node /x/@openai/codex/bin/codex.js app-server' }), null, 'an editor\'s, started through npm');
  assert.equal(agentOf({ name: 'codex.exe', cmd: `${codex} exec "look at the app-server"` }), 'codex', 'a session whose words name one');
  const procs = [
    { pid: 10, ppid: 1, name: 'node.exe', cmd: 'node engine/bin/supervisor.mjs' },        // a Norn run's supervisor
    { pid: 11, ppid: 10, name: 'claude.exe', cmd: 'claude -p' },                           // its executor: Norn's
    { pid: 20, ppid: 1, name: 'pwsh.exe', cmd: 'pwsh' }, { pid: 21, ppid: 20, name: 'claude.exe', cmd: 'claude' },   // a terminal session
    { pid: 30, ppid: 1, name: 'Code.exe', cmd: 'Code.exe' }, { pid: 31, ppid: 30, name: 'node.exe', cmd: 'node /x/@anthropic-ai/claude-code/cli.js' },
    { pid: 32, ppid: 31, name: 'claude.exe', cmd: 'claude' },                              // under another Claude: the same session
    { pid: 40, ppid: 1, name: 'node.exe', cmd: 'node /x/@openai/codex/bin/codex.js' }, { pid: 41, ppid: 40, name: 'codex.exe', cmd: 'codex.exe' },
    { pid: 50, ppid: 1, name: 'Claude.exe', cmd: 'AnthropicClaude\\Claude.exe' }, { pid: 51, ppid: 50, name: 'Claude.exe', cmd: 'AnthropicClaude\\Claude.exe --type=renderer' },
    { pid: 52, ppid: 50, name: 'claude.exe', cmd: 'C:\\x\\claude-code\\2.1\\claude.exe' },  // a session the desktop app started
  ];
  assert.deepEqual(agentSessions(procs, { norn: new Set([10]) }), { claude: { norn: 1, other: 3 }, codex: { norn: 0, other: 1 }, agy: { norn: 0, other: 0 } });
  assert.deepEqual(agentSessions([], {}), { claude: { norn: 0, other: 0 }, codex: { norn: 0, other: 0 }, agy: { norn: 0, other: 0 } });
});

test('the Overview parts re-homed: Lanes shows the first task + setup gaps from the strip, Spend its tiles from the strip and the forecast from /api/plan', async () => {
  const { stripCards, loadTab, renderTab } = await import('../engine/dash/ui.mjs');
  const s = { first_run: { project: 'tide', lane: 'first', caps: {} }, setup: { project: 'tide', rules: false, rules_from: [], gate: null, roadmap: 0, caps: {} },
    usage: { billing: { type: 'api', usd: 3, cap: 20, runs: 2, live_usd: 0 } } };
  const l = stripCards('lanes', s); assert.match(l, /^<div id="strip-cards">/); assert.match(l, /id="first-task"/); assert.match(l, /id="setup-gaps"/); assert.doesNotMatch(l, /burn-api/);
  assert.equal(stripCards('spend', s), '<div id="strip-cards"></div>', 'Spend reads the strip in its tiles: no strip card');
  assert.equal(stripCards('lanes', null), '<div id="strip-cards"></div>', 'the strip not here yet: an empty slot the strip fills');
  const asked = [], get = async r => { asked.push(r.split('?')[0]); return r.startsWith('/api/plan') ? { parts: [{ project: 'tide', forecast: { weekly: null } }] } : { parts: [] }; };
  const d = await loadTab('spend', 'tide', get, { sub: 'forecast' });
  assert.deepEqual(asked.sort(), ['/api/plan', '/api/usage']); assert.deepEqual(d.forecasts, { tide: { weekly: null } }); assert.equal(d.sub, 'forecast');
  assert.match(renderTab('spend', d, { project: 'tide', strip: s }), /id="panel-spend"[^]*id="spend-head"[^]*id="spend-drawer"[^]*id="spend-view-forecast"/);
});

test('shared fixes: fmtMin shows days past 48 h; the server sets the wordmark src (no empty <img> before the art loads)', async () => {
  const { fmtMin } = await import('../engine/dash/cells.mjs');
  assert.equal(fmtMin(59), '59 min'); assert.equal(fmtMin(2879), '47 h 59'); assert.equal(fmtMin(2880), '2 d 0 h'); assert.equal(fmtMin(4 * 1440 + 5 * 60 + 30), '4 d 5 h');
  const f = await fixture();
  try { assert.match(await (await fetch(`${f.url}/`)).text(), /<img class="art h1-norn" data-asset="wordmark" src="\/norn\/art\/wordmark\.png"/); } finally { await f.done(); }
});

test('/api/strip: counts from the run records, never the run tree; a /api/lanes row is in Needs you (st.group) exactly when an Inbox isNeed row names it', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state;
    // a parked lane on an answered question (not a need), an open question on render (a need), an answered one on seabed
    record(S, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'render: which pass', lane: 'render', options: [{ key: 'a', text: 'x' }] } });
    const q3 = record(S, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'seabed: depth', lane: 'seabed', options: [{ key: 'a', text: 'x' }] } });
    record(S, { kind: 'question', ev: 'answer', id: q3.id, by: 'owner', data: { text: 'a', via: 'chat' } });
    const items = (await f.get('/api/inbox?project=kestrel')).data.items, lanes = (await f.get('/api/lanes?project=kestrel')).data.lanes;
    // lane-state S2a: the row has no count of its own - the Inbox's rows are the world's needs (server.mjs worldOf), and a lane with one is in Needs you
    for (const l of lanes) assert.equal(l.st.group === 'needs', items.some(i => isNeed(i) && i.lane === l.name && i.project === l.project), l.name);
    assert.deepEqual(lanes.filter(l => l.st.group === 'needs').map(l => l.name).sort(), ['gen', 'render'], 'gen parks on the open Q-1, render has the new question; seabed\'s is answered');
    assert.ok(!items.some(i => i.id === q3.id && isNeed(i)), 'answered: not a need');
    // the strip never builds the run tree: its builder names no agents() call, and it answers with the transcripts gone
    const src = fs.readFileSync(path.join(ENGINE, 'dash', 'routes', 'shell.mjs'), 'utf8'), body = src.slice(src.indexOf('async function statusStrip('), src.indexOf('// end statusStrip'));
    assert.ok(body.length > 50 && !/\bagents\(/.test(body), 'statusStrip reads records, not the tree');
    fs.rmSync(path.join(f.root, 'claude-projects'), { recursive: true, force: true });
    assert.equal((await f.get('/api/strip?project=kestrel')).status, 200);
    assert.equal((await f.get('/api/strip?project=all')).status, 200, 'All projects sums');
  } finally { await f.done(); }
});

// the browser: hold the given routes server-side until release()
function hold(f, re) {
  const srv = f.app.server, hs = srv.listeners('request'), waiting = [];
  srv.removeAllListeners('request');
  srv.on('request', (req, res) => { if (re.test(req.url)) waiting.push(() => hs.forEach(h => h(req, res))); else hs.forEach(h => h(req, res)); });
  return () => { srv.removeAllListeners('request'); hs.forEach(h => srv.on('request', h)); waiting.splice(0).forEach(go => go()); };
}
const BAR_IDS = `[...document.querySelectorAll('#tabs > a, #tabs > button')].map(x => x.id).join()`;

// speedEvalMs 0: the window's count is the inbox's needs, and since perf-decay D2 an open speed breach is one (terms.mjs isNeed); the watcher's
// minute would judge this loaded runner's own 2 minutes of page loads (CI 47706010878: a breach at the first minute moved the badge off
// `need`). The finally: a red closes the server, or its timers hold the file past the 600 s cap
test('the browser: the bar paints before /api/strip answers; both looks; the window\'s needs count on every page at 1440 and 390 px', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    const need = String((await f.get('/api/inbox?project=kestrel')).data.needs_you);
    for (const size of [[1440, 900], [390, 844]]) {
      const pg = await openPage(size);
      try {
        const release = hold(f, /^\/api\/strip\b/);
        await pg.send('Page.navigate', { url: `${f.url}/?project=kestrel&tab=lanes` });
        assert.equal(await pg.until(BAR_IDS, 30000), 'tab-lanes,tab-runs,tab-more', 'the bar while the strip is held');
        assert.ok(await pg.until(`document.querySelector('#status-strip')?.textContent.includes('…')`), 'the strip waits with "…"');
        release();
        for (const look of ['norn', 'classic']) for (const t of [...IDS, ...RETIRED]) {
          await pg.go(`${f.url}/?project=kestrel&tab=${t}&look=${look}`, 90000);
          const open = RETIRED.includes(t) ? 'lanes' : t;
          assert.equal(await pg.ev('document.body.dataset.tab'), open, `${t} -> ${open}`);
          assert.equal(await pg.ev(BAR_IDS), 'tab-lanes,tab-runs,tab-more', `${look} ${t}: 3 items`);
          assert.ok(await pg.until(`document.querySelector('#cwin .cw-count')?.textContent.trim() === '${need}'`), `${look} ${t} ${size[0]}: the window's needs count`);
          // the bar is drawn, not squashed by another .bar rule (the 6 px meter): full height, its items inside it
          assert.ok(await pg.ev(`(() => { const n = document.querySelector('#tabs').getBoundingClientRect(), b = document.querySelector('#tab-runs').getBoundingClientRect(); return n.height >= 36 && b.height > 0 && b.top >= n.top - 1 && b.bottom <= n.bottom + 1; })()`), `${look} ${t} ${size[0]}: the bar shows its items`);
          assert.ok(!(await pg.ev(`[...document.querySelectorAll('.pages, .subnav')].some(x => !x.closest('.phead'))`)), `${t}: no second nav row`);
          assert.ok(await pg.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), `${look} ${t} ${size[0]}: no sideways scroll`);
          if (look === 'norn' && size[0] === 1440) assert.equal(await pg.ev(`document.title`), `(${need}) Norn - kestrel`);
        }
        if (size[0] === 390) {   // phone: 44 px targets, the project name shows
          const small = await pg.ev(`[...document.querySelectorAll('header button:not([hidden]), header select, #tabs a, #tabs button, .hf')].filter(x => x.offsetParent && x.getBoundingClientRect().height < 44).map(x => x.id || x.className || x.tagName).join()`);
          assert.equal(small, '', 'every phone control is at least 44 px tall');
          assert.ok(await pg.ev(`(() => { const w = document.querySelector('#workers').getBoundingClientRect(); return w.width >= innerWidth - 40 && !!document.querySelector('#wk-row .nm')?.textContent; })()`), 'the Workers box takes its own full-width row; the project name shows');
        }
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

test('the browser: ?tab=runs&run=RUN-n opens that run\'s document and feed, a reload keeps it, Back leaves it; More opens and Escape returns focus', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=runs&run=RUN-2`, 90000);
    assert.ok(await pg.until(`document.querySelector('#run-doc')?.dataset.run === 'RUN-2' && !!document.querySelector('#run-doc #run-feed #feed-head')?.textContent.includes('RUN-2')`, 30000), 'the run document and its feed show RUN-2');
    assert.match(await pg.ev('location.search'), /tab=runs&run=RUN-2/, 'opening the feed keeps the run URL');
    await pg.go(`${f.url}/?project=kestrel&tab=runs&run=RUN-2`, 90000);
    assert.ok(await pg.until(`document.querySelector('#run-doc')?.dataset.run === 'RUN-2' && !!document.querySelector('#run-feed') && location.search.includes('run=RUN-2')`, 30000), 'a reload keeps it open');
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`, 90000);
    assert.ok(await pg.until(`!!document.querySelector('#main [data-act="lane-feed"]')`, 30000), 'a lane row with a Feed button');
    await pg.ev(`document.querySelector('#main [data-act="lane-feed"]').click()`);
    assert.ok(await pg.until(`document.body.dataset.tab === 'lanes' && !!document.querySelector('#main .lrow #run-feed')`, 30000), 'ui-pass S5: a lane row\'s Feed opens the feed inside the row, no page change');
    await pg.ev(`document.querySelector('#main .lrow .lopen[aria-expanded="true"]').click()`);
    assert.ok(await pg.until(`!document.querySelector('#run-feed')`, 30000), 'closing the row stops its feed');
    await pg.ev(`document.querySelector('#tab-more').focus(); document.querySelector('#tab-more').click()`);
    assert.ok(await pg.until(`!document.querySelector('#more-sheet').hidden`), 'More opens');
    await pg.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    assert.ok(await pg.until(`document.querySelector('#more-sheet').hidden && document.activeElement?.id === 'tab-more'`), 'Escape closes it, focus back on More');
    // CI-45772325077: a render landing after Escape (a stream poke; here a same-URL popstate) repaints the bar; More keeps the focus
    await pg.ev(`window.oldMore = document.querySelector('#tab-more'); dispatchEvent(new PopStateEvent('popstate'))`);
    assert.ok(await pg.until(`document.querySelector('#tab-more') !== window.oldMore && document.activeElement?.id === 'tab-more'`), 'a repaint of the bar keeps the focus on More');
  } finally { await pg.close(); await f.done(); }
});

test('the browser: the header holds the pool, the check-ins box and the cog; the cog opens Settings over the page (Look and Theme inside), Close puts the page back; 1440 and 390 px', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture();
  try {
    for (const size of [[1440, 900], [390, 844]]) {
      const pg = await openPage(size);
      try {
        await pg.go(`${f.url}/?project=kestrel&tab=lanes`, 90000);
        assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && /^status \\d\\d:\\d\\d · /.test(document.querySelector('#ckbox #status')?.textContent ?? '')`, 30000), 'the status line in the check-ins box: a local time, no Z');
        assert.ok(await pg.ev(`!!document.querySelector('#ckbox #pause') && !!document.querySelector('#ckbox #tick') && !document.querySelector('header #look, header #theme, #more-sheet [data-tab=settings]')`), 'Pause + Run tick in the box; no Look / Theme in the header, no Settings in More');
        assert.ok(await pg.until(`/^Total\\s*\\d+\\/7/.test(document.querySelector('#workers .wktot')?.textContent.trim() ?? '') && !!document.querySelector('#workers #wk-row[role=combobox]')`, 30000), 'the Workers box: Total, workers in use / combined machine cap; the project row is the combobox');
        await pg.ev(`document.querySelector('#tab-settings').click()`);
        assert.ok(await pg.until(`document.body.dataset.ready === 'settings' && !document.querySelector('#setview').hidden && !!document.querySelector('#setview .settings')`, 60000), 'the cog opens Settings in the overlay');
        assert.ok(await pg.ev(`!!document.querySelector('#main #panel-lanes') && document.querySelector('#tab-settings').getAttribute('aria-current') === 'page'`), 'the page under it stays; the cog is current');
        const modes = ['system', 'light', 'dark'], was = (await pg.ev(`document.querySelector('#setview [data-act=theme]').textContent`)).slice(7);
        assert.match(await pg.ev(`document.querySelector('#setview [data-act=look]').textContent`), /^Look: (norn|classic)$/); assert.ok(modes.includes(was), was);
        await pg.ev(`document.querySelector('#setview [data-act=theme]').click()`);
        assert.equal(await pg.ev(`document.querySelector('#setview [data-act=theme]').textContent`), `Theme: ${modes[(modes.indexOf(was) + 1) % 3]}`, 'Theme cycles in place');
        assert.ok(await pg.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), `${size[0]}: no sideways scroll with Settings open`);
        await pg.ev(`document.querySelector('#setview [data-act=settings-close]').click()`);
        assert.ok(await pg.until(`document.querySelector('#setview').hidden && document.body.dataset.ready === 'lanes' && /tab=lanes/.test(location.search)`, 60000), 'Close puts the page back');
        assert.ok(await pg.ev(`document.documentElement.scrollWidth <= innerWidth + 1`), `${size[0]}: no sideways scroll`);
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

// remote-header S1 (PLAN section 2): the phone-access icon right before the cog. The design is wrong if at 390 px the pair cannot stay on
// the first header row beside a three-digit needs count, or the 1440 px status loses "check-ins on". The strip, /api/remote and Slop's
// header part are rewritten in flight (123 need you; a reach of the ok state - the sampler is off in a test; cw-looks B8: the orc's 577 % of the
// weekly limit in its mood colour, as wide as the count that once cut the wordmark to NORI). A 304 ends with no body (a quiet strip repeats by etag): it passes as is,
// and the page keeps the rewritten answer it holds
function rewrite(f, re, fn) {
  const srv = f.app.server, hs = srv.listeners('request');
  srv.removeAllListeners('request');
  srv.on('request', (req, res) => { if (re.test(req.url)) { const end = res.end.bind(res); res.end = b => (b === undefined ? end() : end(JSON.stringify(fn(JSON.parse(b), req.url)))); } hs.forEach(h => h(req, res)); });
}
test('the browser: the phone-access icon and the cog share the first header row at 1440 and 390 px with 123 need you; no sideways scroll; the status keeps check-ins on; the panel opens inside the viewport, light and dark', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), reach = reachOf({ remote: { enabled: true, trust: 'cloudflare-access', hosts: ['norn.example.com'] }, probe: { ok: true, ms: 9 }, paired: 0 });
  rewrite(f, /^\/api\/(strip\b|remote\b|slop\?.*\bpart=header\b)/, (d, url) => (url.startsWith('/api/slop') ? { ...d, growth: { net: 17310, limit: 3000 }, voice: { ...d.voice, mood_colour: true } } : 'on' in d ? { ...d, reach } : { ...d, needs_you: 123, reach: { state: reach.state, tone: reach.tone, words: reach.words, at: reach.at } }));
  const mid = el => `(r => r.top + r.height / 2)(document.querySelector('${el}').getBoundingClientRect())`;
  try {
    for (const theme of ['light', 'dark']) for (const size of [[1440, 900], [390, 844]]) {
      const pg = await openPage(size), at = `${theme} ${size[0]}`;
      try {
        if (size[0] === 390) await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // a headless window is wider than 390
        await pg.go(`${f.url}/?project=kestrel&tab=lanes&theme=${theme}`, 90000);
        assert.ok(await pg.until(`document.querySelector('#reach')?.getAttribute('aria-label') === ${JSON.stringify(reach.words)}`, 30000), `${at}: the icon says the state`);
        assert.ok(await pg.ev(`document.querySelector('#reach').nextElementSibling.nextElementSibling.id === 'tab-settings'`), `${at}: right before the cog (its panel between)`);
        assert.ok(await pg.ev(`Math.abs(${mid('#reach')} - ${mid('#tab-settings')}) < 4 && document.querySelector('#tab-settings').getBoundingClientRect().left - document.querySelector('#reach').getBoundingClientRect().right <= 6`), `${at}: the pair on one row, 4 px apart`);
        if (size[0] === 390) {
          assert.ok(await pg.until(`(b => !b.hidden && b.getAttribute('aria-label') === '123 need you' && b.textContent === '123')(document.querySelector('#needs-btn'))`), `${at}: the bell + 123, named 123 need you`);
          assert.ok(await pg.until(`document.querySelector('#orc .obadge')?.textContent === '577%'`), `${at}: the orc's 577%`);
          assert.ok(await pg.ev(`Math.abs(${mid('#reach')} - ${mid('#needs-btn')}) < 4 && Math.abs(${mid('#reach')} - ${mid('#orc')}) < 4 && Math.abs(${mid('#reach')} - ${mid('header h1')}) < 4`), `${at}: the icon, the cog, the needs count and the orc on the first header row`);
          assert.ok(await pg.ev(`document.querySelector('header img.h1-norn').getBoundingClientRect().right <= document.querySelector('header h1').getBoundingClientRect().right + 0.5`), `${at}: the wordmark whole beside 123 and 577% (cw-looks B8)`);
          assert.ok(await pg.ev(`(r => r.width >= 44 && r.height >= 44)(document.querySelector('#reach').getBoundingClientRect())`), `${at}: a 44 px target`);
        } else assert.ok(await pg.ev(`(s => s.textContent.includes('check-ins on') && s.scrollWidth <= s.clientWidth + 1)(document.querySelector('#status'))`), `${at}: the status shows whole, check-ins on in it`);
        assert.ok(await pg.ev(`document.documentElement.scrollWidth <= innerWidth && (innerWidth > 400 || document.documentElement.scrollWidth === 390)`), `${at}: no sideways scroll`);
        await pg.ev(`document.querySelector('#reach').click()`);
        assert.ok(await pg.until(`!document.querySelector('#reach-pop').hidden && !!document.querySelector('#reach-pop .rchain') && document.querySelector('#reach').getAttribute('aria-expanded') === 'true'`, 30000), `${at}: a tap opens the panel with the chain`);
        assert.ok(await pg.ev(`(r => r.left >= 0 && r.right <= innerWidth)(document.querySelector('#reach-pop').getBoundingClientRect()) && document.documentElement.scrollWidth <= innerWidth`), `${at}: the panel inside the viewport`);
        await pg.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
        assert.ok(await pg.until(`document.querySelector('#reach-pop').hidden && document.activeElement?.id === 'reach'`), `${at}: Escape closes it, focus back on the icon`);
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});

// the synced homes' lines folded at a fixed 1,280 px, but the header needs 1,290 to 1,660 px for them (the project's name, the lane, the look): between, "Run kestrel's tick now" lay over the phone icon
test('the browser: the synced homes\' lines show where the header has room for them, and fold to their sign where its buttons would run out of their box', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), at = m => new Date(Date.now() - m * 60e3).toISOString(), running = { workers: 1, merge: 0, codex: 0, own: 0 };
  const home = (home, name) => ({ home, name, running, queued: 0, by_project: [{ project: 'kestrel', running, queued: 0, max: 4, runs: [{ lane: `${home}/api-split`, stage: 'S3', state: 'running', at: at(41) }] }], polled_at: at(5), fetched_at: null, fetch_error: null, stale: false, caps: null });
  rewrite(f, /^\/api\/strip\b/, d => ({ ...d, headcount: { ...d.headcount, homes: [home('b', 'laptop'), home('c', 'tower')] } }));
  const pg = await openPage([2000, 900]), click = q => pg.ev(`document.querySelector('${q}').click(), true`), width = w => pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
  const seen = () => pg.ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))).then(() => { const b = document.querySelector('#ckbox'), shown = q => !!document.querySelector(q).getClientRects().length; return { lines: shown('.wsync .wsh'), sign: shown('.wsync .wsc'), past: b.scrollWidth - b.clientWidth }; })`);
  // the window's width less the free room in the header and what the status can still give: other fonts, another number
  const need = `(() => { const r = q => document.querySelector(q).getBoundingClientRect(), least = parseFloat(getComputedStyle(document.querySelector('#status')).minWidth); return Math.ceil(innerWidth - (r('#orc').left - r('#workers').right - 12) - (r('#status').width - least)); })()`;
  try {
    await width(2000); await pg.go(`${f.url}/?project=kestrel&tab=lanes&look=norn`, 90000); assert.ok(await pg.until(`document.querySelectorAll('.wsync .wsh').length === 2 && !document.querySelector('#orc').hidden`, 30000));
    await click('#cwin .cw-head [data-cw=minimized]'); assert.deepEqual(await seen(), { lines: true, sign: true, past: 0 }, '2,000 px: the lines');
    const px = await pg.ev(need); await width(px + 20); assert.deepEqual(await seen(), { lines: true, sign: true, past: 0 }, `${px} px is what it needs: 20 px more, the lines`);
    await width(px - 20); assert.deepEqual(await seen(), { lines: false, sign: true, past: 0 }, `${px} px is what it needs: 20 px less, the sign alone, and the buttons inside their box`);
    await click('#cwin .cw-bar'); assert.deepEqual(await seen(), { lines: true, sign: true, past: 0 }, 'the chat docked: the header wraps, the lines have room again');
  } finally { await pg.close(); await f.done(); }
});

// ui-pass S2 round 4: the box has its own breakpoint - the bar from 900 px of page up (208 px), the More sheet below (the desktop dropdown
// from 701 to 899 px, the phone sheet at 390), so it never cuts a tab label; checked in both looks. X2c: from 1,100 px a desktop's first
// open docks the controller window and the page is 460 px narrower, so 1,100 and 1,440 are 640 and 980 px of page (base.css)
test('the browser: the go-to box - from 900 px of page up at the end of the bar (208 px), below 900 px of page in the More sheet (the docked window takes its column); no tab label cut, no sideways scroll; both looks', { skip: skipWhy, timeout: 400000 }, async () => {
  const f = await fixture();
  try {
    for (const w of [1440, 1100, 900, 899, 820, 701, 390]) {
      const pg = await openPage([Math.max(w, 500), 900]);
      try {
        await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 700 });
        for (const look of ['norn', 'classic']) {
          await pg.go(`${f.url}/?project=kestrel&tab=lanes&look=${look}`, 90000);
          assert.equal(await pg.ev('innerWidth'), w, `${look} ${w}: the width is set`);
          assert.ok(await pg.ev(`document.documentElement.scrollWidth <= innerWidth`), `${look} ${w}: no sideways scroll`);
          const cut = JSON.parse(await pg.ev(`JSON.stringify([...document.querySelectorAll('.pagebar .bl')].filter(b => b.offsetParent && b.scrollWidth > b.clientWidth).map(b => b.textContent + ' ' + b.scrollWidth + '/' + b.clientWidth))`));
          assert.deepEqual(cut, [], `${look} ${w}: no tab label is cut`);
          const box = JSON.parse(await pg.ev(`(() => { const i = document.querySelector('#goto'), r = i.getBoundingClientRect(), t = document.querySelector('#tabs').getBoundingClientRect(); return JSON.stringify({ shown: !!i.offsetParent && r.width > 0, left: r.left, right: r.right, form: i.form.getBoundingClientRect().width, end: t.right - parseFloat(getComputedStyle(document.querySelector('#tabs')).paddingRight) }); })()`));
          const page = w - (await pg.ev(`document.documentElement.classList.contains('cw-docked')`) ? DOCK_W : 0);
          if (page >= 900) {
            assert.ok(box.shown, `${look} ${w}: the box shows in the bar`);
            assert.equal(Math.round(box.form), 208, `${look} ${w}: its form is 208 px`);
            assert.ok(box.right <= w && box.left >= 0, `${look} ${w}: #goto lies wholly inside the page (right ${box.right})`);
            assert.ok(box.right <= box.end + 0.5, `${look} ${w}: #goto ends inside the bar's padding (right ${box.right}, bar content edge ${box.end})`);
            assert.equal(await pg.ev(`!!document.querySelector('#goto-m').offsetParent`), false, `${look} ${w}: the sheet has no box`);
            continue;
          }
          assert.equal(box.shown, false, `${look} ${w}: no box in the bar`);
          await pg.ev(`document.querySelector('#tab-more').click()`);
          assert.ok(await pg.until(`!document.querySelector('#more-sheet').hidden`, 10000), `${look} ${w}: More opens the sheet`);
          const m = JSON.parse(await pg.ev(`(() => { const i = document.querySelector('#goto-m'), r = i.getBoundingClientRect(), s = document.querySelector('#more-sheet').getBoundingClientRect(); return JSON.stringify({ shown: !!i.offsetParent && r.width > 0, left: r.left, right: r.right, sl: s.left, sr: s.right }); })()`));
          assert.ok(m.shown, `${look} ${w}: the sheet has the box`);
          assert.ok(m.left >= m.sl && m.right <= m.sr + 0.5 && m.right <= w, `${look} ${w}: the sheet box lies inside the sheet (${m.left}-${m.right} in ${m.sl}-${m.sr})`);
          assert.ok(await pg.ev(`document.documentElement.scrollWidth <= innerWidth`), `${look} ${w}: no sideways scroll with More open`);
        }
      } finally { await pg.close(); }
    }
  } finally { await f.done(); }
});
