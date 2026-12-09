// W9D1 (PLAN-W9 3.4, stage D1): a dashboard route registers by being a module of engine/dash/routes/: its table of `METHOD path` keys,
// its refresher step, its share for other pages (cx.use). Roadmap is the first module. The rows: its routes are answered from the module
// and server.mjs names neither; a key in two modules or a use of a name no module has stops createDashboard; the context's project
// list is live after a project is added; the refresher still rebuilds the tree after an item append; close leaves no child behind
// (the fixture's folder is removed); no route module imports server.mjs or another route module. W9D2: the Runs page is the second
// module: its keys, none of their literals nor the first helper of its stretches left in server.mjs, the census
// counts its GETs. W9D3: Lanes is the third, with its module-level views (cardOf,
// laneCounts, stopSaid) exported from it alone; every cx.use names a module. W9D4: the Inbox (with its
// hand-edit card's two routes) and Records are the fourth and fifth: replyNow off the core, checkinStarting read through cx. W9D5: the
// shell (strip, project list) and Spend (usage, the account worker, advice) are the sixth and seventh. W9D6: Context (the
// instruction scan cache and its workers, the setup review) and Docs (the one reader) are the eighth and ninth. W9D7: Slop (the Guard,
// the meter the strip shows, the fixer's POSTs), Tests and Code (the code viewer, Code > Map) are the tenth to twelfth. W9D8: the
// controller (the chat, its event stream and close, the Home view, the thread's images, the check-in) and adopt (Add a project) are the
// thirteenth and fourteenth: their POSTs outside the serial queue say `free`, the repo list `stateless`. W9D9: Settings (the save with
// its schedule step, the review, Undo, the models refresh, the notify test, Settings > Sync's POSTs) and the Ledger page (the Homes
// and Claims blocks Settings > Sync reads too) are the last: the REST table of the pages not moved yet is gone. W9D10, the end: the core
// answers no /api path of its own outside the gate (the guarantor switch, phone access, the timings, the token, the served files and
// the state stream are modules), primeFor reads only the core's files and asks each module's prime, pages/ and css/ are served by
// folder, and server.mjs imports nothing it does not use. H6c: Docs' POST /api/docs/propose (free, `norn register propose <row> --queue`,
// one at a time) and the Rules part's proposals. Temp dirs only.
// reads: engine/dash/routes/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDashboard } from '../engine/dash/server.mjs';
import { loadFolder } from '../engine/lib/folder.mjs';
import { loadsOf } from '../engine/lib/cisuite.mjs';
import { record } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { registerFile } from '../engine/lib/slop/register.mjs';
import { proposalFile } from '../engine/lib/fixer.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), DASH = path.join(HERE, '..', 'engine', 'dash'), ROUTES_DIR = path.join(DASH, 'routes');
const SERVER = fs.readFileSync(path.join(DASH, 'server.mjs'), 'utf8');
const ROUTES = await loadFolder(pathToFileURL(ROUTES_DIR + path.sep));
/** a temp folder of route modules (name -> source), loaded as the server loads its own */
const extra = async mods => { const d = mkTmp('dash-routes-'); for (const [n, src] of Object.entries(mods)) fs.writeFileSync(path.join(d, n + '.mjs'), src); return loadFolder(pathToFileURL(d + path.sep)); };
const until = async (fn, ms, what) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`not within ${ms} ms: ${what}`); await new Promise(r => setTimeout(r, 250)); } };
const fwdp = p => p.replace(/\\/g, '/');
// W9D2: the Runs page's keys
const RUNS_KEYS = ['GET /api/agents', 'GET /api/feed', 'GET /api/run', 'POST /api/pause', 'POST /api/pause/half', 'POST /api/requeue', 'POST /api/stop'];

test('server.mjs loads routes/ and names no roadmap route; roadmap.mjs carries both keys', () => {
  assert.deepEqual(loadsOf(SERVER), ['engine/dash/routes/*.mjs'], 'the pick sees a change of a route module (PLAN-W9 3.2)');
  assert.ok(!SERVER.includes('/api/roadmap'), 'the roadmap literals are gone from the GET and POST chains');
  const rm = ROUTES.find(m => m.name === 'roadmap');
  assert.ok(rm, 'routes/roadmap.mjs is loaded');
  const built = rm.mod.default({ projects: [], use: () => ({}) });
  assert.deepEqual(Object.keys(built.routes).sort(), ['GET /api/roadmap', 'POST /api/roadmap/*']);
});

test('no route module imports server.mjs or another route module (pages share through cx.use)', () => {
  for (const f of fs.readdirSync(ROUTES_DIR).filter(x => x.endsWith('.mjs'))) {
    const text = fs.readFileSync(path.join(ROUTES_DIR, f), 'utf8'), specs = [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(m => m[1]);
    for (const s of specs.filter(x => x.startsWith('.'))) {
      const to = path.resolve(ROUTES_DIR, s);
      assert.notEqual(to, path.join(DASH, 'server.mjs'), `${f} imports server.mjs`);
      assert.notEqual(path.dirname(to), ROUTES_DIR, `${f} imports the route module ${s}`);
    }
  }
});

test('the Runs page is routes/runs.mjs: its keys there, their literals and the first helper of each of its stretches gone from server.mjs', () => {
  const runs = ROUTES.find(m => m.name === 'runs');
  assert.ok(runs, 'routes/runs.mjs is loaded');
  const built = runs.mod.default({ o: {}, projects: [], use: () => ({}), track: x => x });
  try { assert.deepEqual(Object.keys(built.routes).sort(), RUNS_KEYS); } finally { built.close(); }   // close: its CPU timer and the feeds
  for (const k of RUNS_KEYS) assert.ok(!SERVER.includes(`'${k.split(' ')[1]}'`), `server.mjs still names ${k}`);
  for (const n of ['cpuSample', 'txNeeds', 'agents', 'closureCtx', 'lockFreshA'])   // regions.mjs MARKS of the runs stretches
    assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
});

test('the census counts every GET of the Runs page (the event stream aside)', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(ROUTES.some(m => m.name === 'runs'), 'routes/runs.mjs is loaded');
  for (const k of RUNS_KEYS.filter(x => x.startsWith('GET ') && x !== 'GET /api/feed')) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D3: the Lanes page's keys (its rows, a lane's details, the Branches and Deliverables sub-views, the plan, a stale claim's take over)
const LANES_KEYS = ['GET /api/branches', 'GET /api/deliverables', 'GET /api/lane', 'GET /api/lanes', 'GET /api/plan', 'POST /api/branches/act', 'POST /api/branches/refresh', 'POST /api/claim/take', 'POST /api/lane/archive'];
test('the Lanes page is routes/lanes.mjs: its keys there, their literals, its stretches and its module-level views gone from server.mjs', () => {
  const lanes = ROUTES.find(m => m.name === 'lanes');
  assert.ok(lanes, 'routes/lanes.mjs is loaded');
  assert.deepEqual(Object.keys(lanes.mod.default({ o: {}, projects: [], use: () => ({}) }).routes).sort(), LANES_KEYS);
  for (const k of LANES_KEYS) assert.ok(!SERVER.includes(`'${k.split(' ')[1]}'`), `server.mjs still names ${k}`);
  for (const n of ['keepW', 'briefsDirOf', 'progressOf', 'branchesOf'])   // regions.mjs MARKS of the lanes stretches
    assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  for (const n of ['cardOf', 'laneCounts', 'stopSaid']) {   // lane-state S5's pure views: one home, imported from it (no re-export)
    assert.ok(!new RegExp(`\\b(?:function|const) ${n}\\b`).test(SERVER), `server.mjs still declares ${n}`);
    assert.equal(typeof lanes.mod[n], 'function', `routes/lanes.mjs exports ${n}`);
  }
});

test('every cx.use of a route module names a module', () => {
  for (const m of ROUTES) for (const [, n] of fs.readFileSync(m.file, 'utf8').matchAll(/cx\.use\('(\w+)'\)/g))
    assert.ok(ROUTES.some(x => x.name === n), `${path.basename(m.file)} uses ${n}: no module`);
});

test('the census counts every GET of the Lanes page', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(ROUTES.some(m => m.name === 'lanes'), 'routes/lanes.mjs is loaded');
  for (const k of LANES_KEYS.filter(x => x.startsWith('GET '))) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D4: the Inbox page's keys (its rows, the answer, a directive, the first task, the hand-edit card's two, the prose context and its resolve call: readable-text S2, the Mail group's mails: S8) and the Records page's
const INBOX_KEYS = ['GET /api/handedit/diff', 'GET /api/inbox', 'GET /api/mail', 'GET /api/prose', 'POST /api/answer', 'POST /api/directive', 'POST /api/first-task', 'POST /api/handedit', 'POST /api/prose/resolve'];
const RECORDS_KEYS = ['GET /api/record', 'GET /api/records', 'POST /api/decision/overrule', 'POST /api/directive/revoke'];
test('the Inbox and Records pages are routes/inbox.mjs and routes/records.mjs: their keys there, their literals and stretches gone from server.mjs', () => {
  for (const [name, keys, firsts] of [['inbox', INBOX_KEYS, ['lazy', 'replyNow']], ['records', RECORDS_KEYS, ['noteTexts']]]) {   // regions.mjs MARKS of their stretches
    const m = ROUTES.find(x => x.name === name);
    assert.ok(m, `routes/${name}.mjs is loaded`);
    assert.deepEqual(Object.keys(m.mod.default({ o: {}, projects: [], use: () => ({}) }).routes).sort(), keys);
    for (const k of keys) assert.ok(!SERVER.includes(`'${k.split(' ')[1]}'`), `server.mjs still names ${k}`);
    for (const n of firsts) assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  }
  assert.ok(!/\bcheckinStarting\b/.test(SERVER), 'the check-in flag is the controller\'s (W9D8: /api/checkin moved there); the Inbox reads it through cx.use');
});

test('the census counts every GET of the Inbox and Records pages (the hand-edit diff aside: it needs a hand-edited file)', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(['inbox', 'records'].every(n => ROUTES.some(m => m.name === n)), 'routes/inbox.mjs and routes/records.mjs are loaded');
  for (const k of [...INBOX_KEYS, ...RECORDS_KEYS].filter(x => x.startsWith('GET ') && x !== 'GET /api/handedit/diff')) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D5: the shell (the strip, the project list, the timed rate lift (S3); dash-speed S16 removed the Overview's route) and the Spend page (usage, the account refresh worker, the advice tap)
const SHELL_KEYS = ['GET /api/projects', 'GET /api/strip', 'POST /api/rate'], SPEND_KEYS = ['GET /api/usage', 'POST /api/advice'];
test('the shell and the Spend page are routes/shell.mjs and routes/spend.mjs: their keys there, their literals and stretches gone from server.mjs', () => {
  const stub = { o: {}, projects: [], firstP: () => null, metaRootDir: mkTmp('dash-routes-spend-'), use: () => ({}) };
  for (const [name, keys, firsts] of [['shell', SHELL_KEYS, ['spendDayOf']], ['spend', SPEND_KEYS, ['apiOn', 'accountRefresh']]]) {   // regions.mjs MARKS of their stretches
    const m = ROUTES.find(x => x.name === name);
    assert.ok(m, `routes/${name}.mjs is loaded`);
    const built = m.mod.default(stub);
    try { assert.deepEqual(Object.keys(built.routes).sort(), keys); } finally { built.close?.(); }
    for (const k of keys) assert.ok(!SERVER.includes(`'${k.split(' ')[1]}'`), `server.mjs still names ${k}`);
    for (const n of firsts) assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  }
  const shell = ROUTES.find(x => x.name === 'shell').mod.default(stub);
  assert.equal(shell.routes['GET /api/projects'].every, true, 'the project list reads every project: the route says so and the core primes them all');
  assert.ok(!/\bacct\b/.test(SERVER), 'the account refresh worker is the Spend module\'s (its close hook ends it)');
});

test('the census counts every GET of the shell and the Spend page', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(['shell', 'spend'].every(n => ROUTES.some(m => m.name === n)), 'routes/shell.mjs and routes/spend.mjs are loaded');
  for (const k of [...SHELL_KEYS, ...SPEND_KEYS].filter(x => x.startsWith('GET '))) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D6: the Context page (the instruction scan, its setup review) and the Docs page (the one reader); the scan cache both read is Context's
const CONTEXT_KEYS = ['GET /api/instructions', 'POST /api/context/setup', 'POST /api/context/setup/review'], DOCS_KEYS = ['GET /api/docs', 'POST /api/docs/propose'];
test('the Context and Docs pages are routes/context.mjs and routes/docs.mjs: their keys there, their literals and stretches gone from server.mjs', () => {
  for (const [name, keys, firsts] of [['context', CONTEXT_KEYS, ['insCache', 'insOf', 'rulesFile']], ['docs', DOCS_KEYS, ['docsList', 'fwdLow']]]) {   // regions.mjs MARKS of their stretches
    const m = ROUTES.find(x => x.name === name);
    assert.ok(m, `routes/${name}.mjs is loaded`);
    const built = m.mod.default({ o: {}, projects: [], use: () => ({}) });
    try { assert.deepEqual(Object.keys(built.routes).sort(), keys); } finally { built.close?.(); }
    for (const k of keys) assert.ok(!SERVER.includes(`'${k.split(' ')[1]}'`), `server.mjs still names ${k}`);
    for (const n of firsts) assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  }
  assert.ok(!/\binsWorkers\b/.test(SERVER), 'the scan\'s workers are the Context module\'s (its close hook ends them)');
});

test('the census counts every GET of the Context and Docs pages', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(['context', 'docs'].every(n => ROUTES.some(m => m.name === n)), 'routes/context.mjs and routes/docs.mjs are loaded');
  for (const k of [...CONTEXT_KEYS, ...DOCS_KEYS].filter(x => x.startsWith('GET '))) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D7: the Slop page (the Guard, the fixer's POSTs: Fix all, its result and declines, an audit hunk, a second-voice thumb), the Tests
// page and the code viewer (the file, its history and blame, the Code page, Code > Map); slop's share carries the strip's meter
const SLOP_KEYS = ['GET /api/guard', 'POST /api/audit', 'POST /api/fixall', 'POST /api/fixdecline', 'POST /api/fixresult', 'POST /api/slop/rate', 'POST /api/slop/rules'], TESTS_KEYS = ['GET /api/tests'];
const CODE_KEYS = ['GET /api/code', 'GET /api/source', 'GET /api/source/blame', 'GET /api/source/history', 'GET /code-map/'];
test('the Slop, Tests and Code pages are routes/slop.mjs, routes/tests.mjs and routes/code.mjs: their keys there, their literals and stretches gone from server.mjs', () => {
  for (const [name, keys, firsts] of [['slop', SLOP_KEYS, ['insForGuard', 'fixUsage']], ['tests', TESTS_KEYS, ['testedView', 'gitCwd']], ['code', CODE_KEYS, ['repoSource']]]) {   // regions.mjs MARKS of their stretches
    const m = ROUTES.find(x => x.name === name);
    assert.ok(m, `routes/${name}.mjs is loaded`);
    const built = m.mod.default({ o: {}, projects: [], use: () => ({}) });
    try { assert.deepEqual(Object.keys(built.routes).sort(), keys); } finally { built.close?.(); }
    for (const k of keys) assert.ok(!SERVER.includes(`'${k.split(' ')[1]}'`), `server.mjs still names ${k}`);
    for (const n of firsts) assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  }
  assert.equal(typeof ROUTES.find(x => x.name === 'slop').mod.default({ o: {}, projects: [], use: () => ({}) }).share?.meterView, 'function', 'the strip reads the meter through cx.use(\'slop\')');
});

test('the census counts every GET of the Slop, Tests and Code pages (the source viewer and Code > Map aside: they need a repo file, a code graph)', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(['slop', 'tests', 'code'].every(n => ROUTES.some(m => m.name === n)), 'routes/slop.mjs, routes/tests.mjs and routes/code.mjs are loaded');
  for (const k of [...SLOP_KEYS, ...TESTS_KEYS, ...CODE_KEYS].filter(x => x.startsWith('GET /api/') && !x.startsWith('GET /api/source'))) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D8: the controller (the Home view, a thread image, the chat's event stream and its five POSTs, the check-in) and adopt (the Add a
// project page: the repos near, a scan, project new, the proposal's steps under /api/adopt/)
const CONTROLLER_KEYS = ['GET /api/chat/tail', 'GET /api/file', 'GET /api/home', 'POST /api/chat/approve', 'POST /api/chat/default', 'POST /api/chat/interrupt', 'POST /api/chat/pick', 'POST /api/chat/send', 'POST /api/chat/undo', 'POST /api/checkin'];
const ADOPT_KEYS = ['GET /api/adopt', 'GET /api/adopt/repos', 'POST /api/adopt/*', 'POST /api/adopt/scan', 'POST /api/project/new'];
const FREE = ['POST /api/chat/approve', 'POST /api/chat/default', 'POST /api/chat/interrupt', 'POST /api/chat/pick', 'POST /api/chat/send', 'POST /api/chat/undo', 'POST /api/checkin', 'POST /api/adopt/scan'];
test('the controller and Add a project are routes/controller.mjs and routes/adopt.mjs: their keys there, their literals and stretches gone from server.mjs', () => {
  const built = {};
  for (const [name, keys, firsts] of [['controller', CONTROLLER_KEYS, ['chatModel', 'homeOf', 'fileOf', 'openChat']], ['adopt', ADOPT_KEYS, ['keyOf', 'scanRoot', 'adoptView', 'adoptPost']]]) {   // regions.mjs MARKS of their stretches
    const m = ROUTES.find(x => x.name === name);
    assert.ok(m, `routes/${name}.mjs is loaded`);
    const b = built[name] = m.mod.default({ o: {}, projects: [], use: () => ({}) });
    assert.deepEqual(Object.keys(b.routes).sort(), keys);
    for (const k of keys) assert.ok(!SERVER.includes(`'${k.split(' ')[1].replace(/\*$/, '')}`), `server.mjs still names ${k}`);
    for (const n of firsts) assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  }
  const all = { ...built.controller.routes, ...built.adopt.routes };
  for (const k of Object.keys(all).filter(x => x.startsWith('POST '))) assert.equal(all[k].free === true, FREE.includes(k), `${k} ${FREE.includes(k) ? 'runs outside' : 'waits in'} the serial queue, as it did`);
  assert.equal(all['GET /api/adopt/repos'].stateless, true, 'the repo list reads no project state: the core primes no snapshot for it');
  assert.ok(!/adopt|chat\b/.test(/^const NO_STATE = .*$/m.exec(SERVER)?.[0] ?? ''), 'NO_STATE names no route of a module (the route says stateless)');
  assert.equal(typeof built.adopt.share?.factsKnown, 'function', 'the setup review asks cx.use(\'adopt\').factsKnown');
  assert.equal(built.controller.share?.IMAGE?.png, 'image/png', 'Docs asks cx.use(\'controller\').IMAGE');
  assert.equal(built.controller.share?.checkinStarting, false, 'the Inbox reads and sets the check-in flag through cx.use(\'controller\')');
  assert.equal(typeof built.controller.share?.chatFeed, 'function', 'the state stream carries the chat through cx.use(\'controller\').chatFeed (controller-window L2)');
  for (const n of ['factsKnown', 'IMAGE', 'chats', 'chatFeed', 'scans']) assert.ok(!new RegExp(`\\b${n}\\b`).test(SERVER), `server.mjs still names ${n}`);
});

test('the census counts every GET of the controller and Add a project (the chat\'s stream and the image are its stream / file rows)', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(['controller', 'adopt'].every(n => ROUTES.some(m => m.name === n)), 'routes/controller.mjs and routes/adopt.mjs are loaded');
  for (const k of [...CONTROLLER_KEYS, ...ADOPT_KEYS].filter(x => x.startsWith('GET '))) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D9: Settings (the page, the save with its schedule step, the review, Undo, the models refresh, the notify test, Settings > Sync's
// POSTs under /api/sync/) and the Ledger page (its Homes and Claims blocks; Settings > Sync builds its own Homes rows)
const SETTINGS_KEYS = ['GET /api/settings', 'POST /api/models/refresh', 'POST /api/notify-test', 'POST /api/settings', 'POST /api/settings/capacity-undo', 'POST /api/settings/review', 'POST /api/sync/*'];
const LEDGER_KEYS = ['GET /api/ledger'];
test('Settings and the Ledger page are routes/settings.mjs and routes/ledger.mjs: their keys there, their literals and stretches gone from server.mjs', () => {
  const built = {};
  for (const [name, keys, firsts] of [['settings', SETTINGS_KEYS, ['catalogueOf', 'settingsInfo', 'saveSettings', 'syncInfo', 'syncPost']], ['ledger', LEDGER_KEYS, ['ledgerPage', 'syncBlocks']]]) {   // regions.mjs MARKS of their stretches
    const m = ROUTES.find(x => x.name === name);
    assert.ok(m, `routes/${name}.mjs is loaded`);
    const b = built[name] = m.mod.default({ o: {}, projects: [], machine: {}, use: () => ({}) });
    try { assert.deepEqual(Object.keys(b.routes).sort(), keys); } finally { b.close?.(); }
    for (const k of keys) assert.ok(!SERVER.includes(`'${k.split(' ')[1].replace(/\*$/, '')}`), `server.mjs still names ${k}`);
    for (const n of firsts) assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  }
  for (const k of SETTINGS_KEYS.filter(x => x.startsWith('POST '))) assert.equal(built.settings.routes[k].free === true, k === 'POST /api/notify-test', `${k} ${k === 'POST /api/notify-test' ? 'runs outside' : 'waits in'} the serial queue, as it did`);
  for (const n of ['saveSettings', 'catalogueOf', 'capsRec', 'profileFor', 'profileNow', 'decNum']) assert.equal(typeof built.settings.share?.[n], 'function', `Settings shares ${n} (cx.use('settings'))`);
  assert.equal(built.ledger.share, undefined, 'the ledger module shares nothing: Settings > Sync builds its own Homes rows (settings-speed S1)');
  for (const n of ['syncWork', 'schedule', 'catalogueOf', 'capsRec', 'profileFor', 'profileNow', 'decNum']) assert.ok(!new RegExp(`\\b${n}\\b`).test(SERVER), `server.mjs still names ${n}`);
});

test('the REST table is gone: every page is a module, cx.use answers only from the modules', async () => {
  assert.ok(!/\bREST\b/.test(SERVER), 'server.mjs has no REST table nor a word of it');
  const meta = mkTmp('dash-routes-rest-'), lost = await extra({ lost: "export default cx => { cx.use('settingz'); return {}; };\n" });
  assert.throws(() => createDashboard({ metaRoot: meta, routes: [...ROUTES, ...lost] }), e => /settingz/.test(e.message) && !/REST/.test(e.message), 'a name no module has stops the start, and the error names no REST');
});

test('the census counts every GET of Settings and the Ledger page', () => {
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(['settings', 'ledger'].every(n => ROUTES.some(m => m.name === n)), 'routes/settings.mjs and routes/ledger.mjs are loaded');
  for (const k of [...SETTINGS_KEYS, ...LEDGER_KEYS].filter(x => x.startsWith('GET '))) assert.ok(census.includes(`'${k.slice(4)}`), `the census does not ask ${k}`);
});

// W9D10: the core's own routes are modules too - the guarantor switch, phone access (the reach sample, pairing), the server's timings, the
// files the browser loads (the page with its token, the token's renewal, the modules, sheets, vendor libs, the Norn look and art) and the
// state stream; only the gate (an unpaired phone's pairing page and claim) stays in server.mjs
const D10_KEYS = { guarantor: ['POST /api/guarantor'], remote: ['GET /api/remote', 'POST /api/remote/off', 'POST /api/remote/on', 'POST /api/remote/pair', 'POST /api/remote/revoke'],
  speed: ['GET /api/speed', 'GET /api/test/block', 'GET /api/timing', 'POST /api/speed/fix', 'POST /api/speed/paint', 'POST /api/speed/waive'], stream: ['GET /api/stream'] };
const stub = () => ({ o: {}, projects: [], machine: {}, use: () => ({}), fail: (s, m) => Object.assign(new Error(m), { status: s }) });
test('server.mjs has no route === test for an /api path outside the gate, no REST, no post; the core\'s routes are in their modules', () => {
  assert.deepEqual([...SERVER.matchAll(/route === '(\/api[^']*)'/g)].map(m => m[1]), ['/api/remote/claim'], 'only the gate\'s claim (an unpaired phone) is tested by literal');
  assert.ok(!/\bREST\b/.test(SERVER) && !/\bpost\(/.test(SERVER), 'no REST, no post()');
  const built = {};
  for (const [name, keys] of Object.entries(D10_KEYS)) {
    const m = ROUTES.find(x => x.name === name); assert.ok(m, `routes/${name}.mjs is loaded`);
    const b = built[name] = m.mod.default(stub());
    try { assert.deepEqual(Object.keys(b.routes).sort(), keys); } finally { b.close?.(); }
  }
  for (const k of ['GET /api/remote', 'GET /api/speed', 'GET /api/test/block', 'GET /api/timing']) assert.equal(built[k.split('/')[2] === 'remote' ? 'remote' : 'speed'].routes[k].stateless, true, `${k} reads no project state`);
  for (const k of ['POST /api/remote/pair', 'POST /api/remote/revoke', 'POST /api/remote/on', 'POST /api/remote/off']) assert.equal(built.remote.routes[k].free, true, `${k} runs outside the serial queue (on / off: one switch at a time of their own)`);
  assert.equal(built.speed.routes['POST /api/speed/paint'].free, true, 'a paint row (perf-decay D5) waits on no write: outside the serial queue');
  assert.equal(built.speed.routes['POST /api/speed/fix'].free, true, 'Queue a fix lane (perf-decay D2) waits on a CLI child, not on a write of this server: outside the serial queue');
  assert.equal(built.speed.routes['POST /api/speed/waive'].free, undefined, 'Waive 7 days writes a decision record: in the serial queue');
  assert.equal(built.guarantor.routes['POST /api/guarantor'].free, undefined, 'the guarantor switch waits in the serial queue, as it did');
  const files = ROUTES.find(x => x.name === 'files'); assert.ok(files, 'routes/files.mjs is loaded');
  const fk = Object.keys(files.mod.default(stub()).routes);
  for (const k of ['GET /', 'GET /api/token', 'GET /ui.mjs', 'GET /pages/*', 'GET /css/*', 'GET /vendor/*', 'GET /norn/*', 'GET /lib/nid.mjs']) assert.ok(fk.includes(k), `routes/files.mjs answers ${k}`);
  assert.equal(typeof built.remote.share?.reachStrip, 'function', 'the strip reads phone access through cx.use(\'remote\').reachStrip');
  for (const n of ['switchGuarantor', 'proposalAct', 'registerApply', 'reachTake', 'reachStrip', 'remoteView', 'openStream', 'streamSource']) assert.ok(!new RegExp(`^ {2}(?:async )?(?:function|const|let) ${n}\\b`, 'm').test(SERVER), `server.mjs still declares ${n}`);
  for (const n of ['NO_STATE', 'PAGES', 'SHEETS', 'VENDOR', 'NORN', 'ART', 'createStreams']) assert.ok(!new RegExp(`\\b${n}\\b(?!-)`).test(SERVER), `server.mjs still names ${n}`);   // (?!-): a tag such as NORN-UI-SYNC is no name
  assert.ok(SERVER.split('\n').length < 500, `server.mjs is ${SERVER.split('\n').length} lines (under 500 asked)`);
});

test('primeFor names only the core\'s files and asks every module\'s prime', () => {
  const pf = /^ {2}const primeFor = [\s\S]*?\n {2}(?=const |function |async function |let )/m.exec(SERVER)?.[0] ?? '';
  assert.ok(pf, 'server.mjs declares primeFor');
  assert.match(pf, /hooks\('prime'/, 'it asks each module\'s prime');
  for (const n of ['cx.use', 'AUTO_FILE', 'laneRulesFile', 'lanePathsFile', 'branchesFile', 'overlapFile', 'fixFiles', 'auditFiles', 'authFile', 'vendorCacheFile', 'readingFile', 'loadPath', 'resultPath', 'hbPath', 'primeAgents', 'policy_targets', 'quietFile', 'liveUsage', 'docs'])
    assert.ok(!pf.includes(n), `primeFor names ${n}: a module's file (its prime reads it)`);
  for (const name of ['runs', 'lanes', 'context', 'shell', 'settings', 'slop']) {
    const b = ROUTES.find(x => x.name === name).mod.default(stub());
    try { assert.equal(typeof b.prime, 'function', `routes/${name}.mjs has a prime`); } finally { b.close?.(); }
  }
});

test('a page module added to a temp copy of pages/ is served with no other file changed; a name outside the folders is 404', { timeout: 120000 }, async () => {
  const d = mkTmp('dash-routes-pages-'); fs.cpSync(path.join(DASH, 'pages'), path.join(d, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(d, 'pages', 'probe.mjs'), 'export const probe = 1;\n');
  const f = await fixture({ dash: { dashDir: d } });
  try {
    const x = await fetch(f.url + '/pages/probe.mjs');
    assert.equal(x.status, 200); assert.match(x.headers.get('content-type'), /javascript/); assert.equal(await x.text(), 'export const probe = 1;\n');
    assert.equal((await fetch(f.url + '/pages/lanes.mjs')).status, 200, 'a page of the copy');
    for (const r of ['/pages/nope.mjs', '/server.mjs', '/syncwork.mjs', '/routes/files.mjs', '/pages/%2e%2e%2fserver.mjs', '/norn/make-palette.mjs']) assert.equal((await fetch(f.url + r)).status, 404, `${r} is 404`);
  } finally { await f.done(); }
});

test('no import of server.mjs is unused', () => {
  const body = SERVER.replace(/^import [\s\S]*?;$/gm, ''), names = [...SERVER.matchAll(/^import ([\s\S]*?) from /gm)].flatMap(m => m[1].replace(/[{}]/g, '').split(',').map(s => s.trim().split(/\s+as\s+/).pop()).filter(Boolean));
  assert.ok(names.length > 5, 'the imports are read');
  assert.deepEqual(names.filter(n => !new RegExp(`\\b${n}\\b`).test(body)), [], 'every imported name is used');
});

test('close ends a state stream that carries the chat: the fixture\'s folder is removed with the chat\'s feed open', { timeout: 120000 }, async () => {
  const f = await fixture(), tf = path.join(f.pa.state, 'chat', 'thread.jsonl');
  fs.mkdirSync(path.dirname(tf), { recursive: true }); fs.writeFileSync(tf, JSON.stringify({ kind: 'note', text: 'one line in the tail' }) + '\n');
  assert.match(JSON.stringify((await f.get('/api/chat/tail?project=kestrel')).data.lines), /one line in the tail/, 'the tail made the chat');
  const x = await fetch(f.url + '/api/stream?project=kestrel');
  assert.equal(x.status, 200);
  const rd = x.body.getReader(), dec = new TextDecoder();
  let got = ''; for (let r; !/event: chat/.test(got);) { r = await rd.read(); if (r.done) break; got += dec.decode(r.value); }
  assert.match(got, /event: chat/, 'the chat\'s join snapshot came: its feed is on (controller-window L2)');
  const ended = (async () => { try { for (;;) if ((await rd.read()).done) return true; } catch { return true; /* the connection was cut at close: ended too */ } })();
  await f.done();
  assert.equal(await Promise.race([ended, new Promise(r => setTimeout(() => r(false), 5000))]), true, 'the stream ended at close');
  assert.equal(fs.existsSync(f.root), false);
});

test('a key in two modules stops createDashboard naming both files; so does cx.use of a name no module has', async () => {
  const meta = mkTmp('dash-routes-meta-');
  const dup = await extra({ dup: "export default () => ({ routes: { 'GET /api/roadmap': () => ({}) } });\n" });
  assert.throws(() => createDashboard({ metaRoot: meta, routes: [...ROUTES, ...dup] }), e => /GET \/api\/roadmap/.test(e.message) && /roadmap\.mjs/.test(e.message) && /dup\.mjs/.test(e.message));
  const lost = await extra({ lost: "export default cx => { cx.use('nope'); return {}; };\n" });
  assert.throws(() => createDashboard({ metaRoot: meta, routes: [...ROUTES, ...lost] }), /nope/);
});

test('the route is the module\'s: without routes/roadmap.mjs both roadmap routes are 404; with it, 200', { timeout: 120000 }, async () => {
  const bare = await fixture({ dash: { routes: ROUTES.filter(m => m.name !== 'roadmap') } });
  try {
    assert.equal((await bare.get('/api/roadmap?project=kestrel')).status, 404);
    assert.equal((await bare.post('/api/roadmap/add', { project: 'kestrel', title: 'x', kind: 'theme' })).status, 404);
  } finally { await bare.done(); }
  const f = await fixture();
  try {
    const r = await f.post('/api/roadmap/add', { project: 'kestrel', title: 'From the module', kind: 'theme' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(r.data.tree.themes.some(t => t.title === 'From the module'), 'the reply carries the rebuilt tree');
    assert.ok((await f.get('/api/roadmap?project=kestrel')).data.themes.some(t => t.title === 'From the module'));
    assert.equal((await f.post('/api/roadmap/zap', { project: 'kestrel' })).status, 404, 'an op the module does not know');
  } finally { await f.done(); }
});

test('after a project is added the context sees it (a getter, not a copy) and the moved route answers for it', { timeout: 120000 }, async () => {
  const f = await fixture(), mf = path.join(f.root, 'local', 'machine.json');
  const put = names => fs.writeFileSync(mf, JSON.stringify({ schema: 1, home: fwdp(f.root), claude: { exe: 'claude', config_dir: fwdp(path.join(f.root, 'cfg')), projects_dir: fwdp(path.join(f.root, 'claude-projects')) }, node: 'node',
    scheduler: { kind: 'cron', name: 'norn', interval_min: 30 }, dash: { port: 0, bind: '127.0.0.1' }, projects: names.map(n => ({ name: n, config: fwdp((n === 'kestrel' ? f.pa : f.pb).file) })) }, null, 2) + '\n');
  put(['kestrel']);
  const probe = await extra({ probe: "export default cx => ({ routes: { 'GET /api/probe': () => ({ names: cx.projects.map(p => p.name) }) } });\n" });
  const app = createDashboard({ projects: [f.pa], machine: { home: f.root }, metaRoot: f.root, budgetFile: f.budgetFile, platform: { tick: async () => ({ pid: 1 }), setInterval: async () => ({ ok: true }) },
    projectsDir: path.join(f.root, 'claude-projects'), codexDir: path.join(f.root, 'codex-sessions'), artDir: path.join(f.root, 'art'), routes: [...ROUTES, ...probe] });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${app.server.address().port}`, get = async r => { const x = await fetch(url + r); return { status: x.status, data: await x.json() }; };
  try {
    assert.deepEqual((await get('/api/probe')).data.names, ['kestrel']);
    await new Promise(r => setTimeout(r, 20)); put(['kestrel', 'other']);   // Add a project: machine.json names one more
    await get('/api/projects');
    assert.deepEqual((await get('/api/probe')).data.names, ['kestrel', 'other'], 'cx.projects follows reloadProjects');
    const r = await get('/api/roadmap?project=other');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.project, 'other');
  } finally { await app.feeds.close(); await app.close(); await f.done(); }
});

test('the refresher still rebuilds the roadmap after an item append (no roadmap GET asks for it)', { timeout: 120000 }, async () => {
  const look = await extra({ look: "export default cx => ({ routes: { 'GET /api/look': ({ url }) => ({ titles: (cx.use('roadmap').treeOf(cx.pick(url)[0])?.themes ?? []).map(t => t.title) }) } });\n" });
  const f = await fixture({ dash: { routes: [...ROUTES, ...look] } });
  try {
    await f.get('/api/roadmap?project=kestrel');   // the first tree
    assert.deepEqual((await f.get('/api/look?project=kestrel')).data.titles, []);
    record(f.pa.state, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'Appended', kind: 'theme' } }, { views: false });
    await until(async () => (await f.get('/api/look?project=kestrel')).data.titles.includes('Appended'), 60000, 'the appended theme in the shared tree');
  } finally { await f.done(); }
});

test('close leaves no child of a roadmap build: the fixture\'s folder is removed right after an append', { timeout: 120000 }, async () => {
  const f = await fixture();
  await f.get('/api/roadmap?project=kestrel');
  record(f.pa.state, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'In flight', kind: 'theme' } }, { views: false });
  await new Promise(r => setTimeout(r, 1200));   // the store's poll saw it: a `road show` child is building
  await f.done();
  assert.equal(fs.existsSync(f.root), false);
});

// H6c: "Propose a guarantor" = ONE `norn register propose <row> --queue` (a test's CLI: it records the queued run and its job file as the
// real one does, and starts nothing); a second tap while the first CLI runs, or while its run is in flight, is refused; a row with a
// guarantor or no register row is refused by name; the Rules part then shows the row's run, its check and its card
test('H6c: POST /api/docs/propose starts exactly one propose run for a register row with no guarantor and refuses a second while one is in flight; the Rules part follows it', { timeout: 120000 }, async () => {
  const calls = []; let f, release; const gate = new Promise(r => { release = r; });
  const cli = async args => { calls.push(args); await gate;
    const brief = path.join(f.pa.state, 'fixer', `G-${args[2]}-2026120${calls.length}T000000000.brief.md`); fs.mkdirSync(path.dirname(brief), { recursive: true });
    fs.writeFileSync(brief, '# brief\n'); fs.writeFileSync(brief.replace(/\.brief\.md$/, '.job.json'), JSON.stringify({ kind: 'guarantor', row: { id: args[2] } }));
    const r = record(f.pa.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'audit', executor: 'fake', lane: 'fixall', stage: 'guarantor', brief, notes: brief.replace(/\.brief\.md$/, '.md') } });
    return { code: 0, out: `QUEUED-noise\n${JSON.stringify({ run: r.id, queued: true, row: args[2], kind: 'command', brief })}\n`, err: '' }; };
  f = await fixture({ dash: { proposeCli: cli } });
  try {
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), 'Never use git stash in a worktree.\nRun tests through norn tests run.\n');
    fs.mkdirSync(path.dirname(registerFile(f.pa.project_dir)), { recursive: true });
    fs.writeFileSync(registerFile(f.pa.project_dir), JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: 'D-free', source: 'CLAUDE.md', text: 'Never use git stash in a worktree.', class: 'mechanical' },
      { id: 'D-held', source: 'CLAUDE.md', text: 'Run tests through norn tests run.', class: 'mechanical', guarantor: { kind: 'hook', ids: ['H-tests-direct'] } }] }));
    const ask = row => f.post('/api/docs/propose', { project: 'kestrel', row }), part = async () => (await f.get('/api/docs?project=kestrel&part=rules')).data.proposals;
    assert.deepEqual(await part(), {}, 'no proposal yet');
    const a = ask('D-free'); await until(() => calls.length === 1, 10000, 'the CLI asked');
    const b = await ask('D-free');   // free: answered while the first CLI still runs (its run not recorded yet)
    assert.equal(b.status, 409); assert.match(b.data.error, /a proposal run is starting: one proposal at a time/);
    release(); const r = await a;
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.deepEqual({ ...r.data, run: null }, { ok: true, row: 'D-free', run: null, queued: true, kind: 'command' }); assert.match(r.data.run, /^RUN-\d+$/);
    assert.deepEqual(calls[0].slice(0, 9), ['register', 'propose', 'D-free', '--queue', '--json', '--project', f.pa.file, '--state', f.pa.state]); assert.deepEqual(calls[0].slice(-2), ['--as', 'dashboard']);
    assert.ok(await until(async () => (await part())['D-free']?.state === 'queued', 10000, 'the Rules part shows the queued run'));
    assert.deepEqual((await part())['D-free'], { state: 'queued', run: r.data.run });
    const c = await ask('D-free');
    assert.equal(c.status, 409); assert.match(c.data.error, new RegExp(`proposal run ${r.data.run} is queued: one proposal at a time`));
    assert.equal(calls.length, 1, 'exactly one propose run'); assert.equal((await ask('D-held')).status, 409, 'a row with a guarantor');
    assert.match((await ask('D-held')).data.error, /D-held has a guarantor \(hook H-tests-direct\): Docs > Guarantors shows it/);
    const gone = await ask('D-nope'); assert.equal(gone.status, 404); assert.match(gone.data.error, /no register row D-nope/); assert.equal(calls.length, 1);
    // its run as the queue fills it (the queued one taken, a run on its brief) and ends: checking until `norn fix keep` marks the job
    const brief = fs.readdirSync(path.join(f.pa.state, 'fixer')).filter(n => n.endsWith('.brief.md')).map(n => path.join(f.pa.state, 'fixer', n))[0];
    record(f.pa.state, { kind: 'run', ev: 'withdraw', id: r.data.run, by: 'owner', data: { why: 'the test runs it' } });
    const run = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'audit', executor: 'fake', lane: 'fixall', stage: 'guarantor', brief } }).id;
    assert.ok(await until(async () => (await part())['D-free']?.state === 'running', 10000, 'running'));
    record(f.pa.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { outcome: 'done', exit: 0 } });
    assert.ok(await until(async () => (await part())['D-free']?.state === 'checking', 10000, 'ended, its answer not checked yet'));
    const jf = brief.replace(/\.brief\.md$/, '.job.json'), job = JSON.parse(fs.readFileSync(jf, 'utf8'));
    fs.writeFileSync(jf, JSON.stringify({ ...job, checked: { at: new Date().toISOString(), state: 'failed', why: 'the fixture fails: hit a.py finds nothing' } }));
    assert.deepEqual((await part())['D-free'], { state: 'failed', run, why: 'the fixture fails: hit a.py finds nothing' });
    fs.mkdirSync(path.dirname(proposalFile(f.pa.state, 'D-free')), { recursive: true });
    fs.writeFileSync(proposalFile(f.pa.state, 'D-free'), JSON.stringify({ at: new Date().toISOString(), state: 'card', row: { id: 'D-free' }, rule: { id: 'PH-free' } }));
    assert.deepEqual((await part())['D-free'], { state: 'card', id: 'PH-free' }, 'the kept card');
    assert.equal(calls.length, 1, 'no GET started a propose run');
    const again = await ask('D-free'); assert.equal(again.status, 200, 'with no run in flight the act starts one again'); assert.equal(calls.length, 2);
  } finally { await f.done(); }
});
