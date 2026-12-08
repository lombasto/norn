// NORN-DASH-1123-SHELL (SPEC dash-owner-1123 s.5, 6, 7, 9, 10): the wiring lane - Talk becomes Controller (one name: label, id, URL), the
// Tests and Code pages wired and served, /api/source (was /api/tests/source), the close icon on every drawer, home names saved and shown,
// the header's per-project running (never the machine sum; its cap / reserve are the Workers box's since header-agents S6), and the queue entries' agent + priority.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixture, ENGINE } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { TABS, ONE_PROJECT, loadTab, renderTab } from '../engine/dash/ui.mjs';
import { BAR, MORE, PAGE_KEYS, PARTS, routeTab, renderStatus, renderBar } from '../engine/dash/shell.mjs';
import { TABS as SERVER_TABS } from '../engine/dash/server.mjs';
import { ledgerConfig } from '../engine/lib/ledger.mjs';
import { fedOf } from '../engine/lib/claimsref.mjs';
import { registerHome } from '../engine/lib/claims.mjs';

const DASH = path.join(ENGINE, 'dash');
const raw = (url, p) => new Promise((ok, no) => http.get(url + p, { agent: false }, r => { let t = ''; r.setEncoding('utf8'); r.on('data', c => { t += c; }); r.on('end', () => ok({ status: r.statusCode, text: t })); }).on('error', no));

test('N1-N3 + X2c: no page holds talk or controller (X2-PLAN 3 X2c, DEC-a-903: the window is the controller\'s one home); ?tab=talk and ?tab=controller open Lanes, no alias', () => {
  for (const [what, ids] of [['ui TABS', TABS.map(t => t[0])], ['BAR', BAR.map(b => b[0])], ['server TABS', SERVER_TABS], ['PAGE_KEYS', Object.keys(PAGE_KEYS)], ['ONE_PROJECT', ONE_PROJECT]]) {
    assert.ok(!ids.includes('controller'), `${what} holds no controller`); assert.ok(!ids.includes('talk'), `${what} holds no talk`);
  }
  assert.deepEqual(BAR.map(b => b[0]), ['lanes', 'runs', 'inbox'], 'the bar: Lanes, Runs, Inbox (+ More); the window\'s bar is the controller\'s');
  for (const id of ['talk', 'controller']) assert.equal(routeTab(id), 'lanes', `?tab=${id} is no page: the router's unknown-tab rule opens Lanes`);
  assert.doesNotMatch(renderBar('lanes', { project: 'kestrel' }), /controller/i);
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /'talk'|tab=talk|'controller'|chatMount|chat-slot|#chat-text|#chat-state/, 'index.html has no page path of the conversation');
});

// X2c: no file of the engine, the docs or the top-level docs names the retired page or links to it
test('X2c grep: engine/, docs/ and *.md name no tab=controller, Controller page, Controller tab, data-tab="controller"', () => {
  const ROOT = path.dirname(ENGINE), bad = /tab=controller|Controller page|Controller tab|data-tab="controller"/, hits = [];
  const scan = p => fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l, i) => { if (bad.test(l)) hits.push(`${path.relative(ROOT, p)}:${i + 1}`); });
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(mjs|js|html|css|md|json)$/.test(e.name)) scan(p); } };
  walk(ENGINE); walk(path.join(ROOT, 'docs')); for (const f of fs.readdirSync(ROOT)) if (f.endsWith('.md')) scan(path.join(ROOT, f));
  assert.deepEqual(hits, []);
});

test('K5: ?tab=code routes (More > Health after Tests); /api/code serves its parts, /api/source a repo file, /api/tests/source is a 404; the pages and sheets are served', async () => {
  assert.equal(routeTab('code'), 'code'); assert.deepEqual(TABS.find(t => t[0] === 'code'), ['code', 'Code']); assert.ok(SERVER_TABS.includes('code'));
  assert.deepEqual(MORE[0][1].slice(MORE[0][1].indexOf('tests'), MORE[0][1].indexOf('tests') + 2), ['tests', 'code']);
  assert.deepEqual(PAGE_KEYS.code, PARTS);   // a derived event names its parts (S11a); Code refetches on any of them
  const f = await fixture();
  try {
    const s = await f.get('/api/code?project=kestrel');
    assert.equal(s.status, 200); assert.equal(s.data.project, 'kestrel'); assert.equal(s.data.index, null);
    assert.deepEqual((await f.get('/api/code?project=kestrel&part=files')).data, { list: null });
    const src = await f.get('/api/source?project=kestrel&file=PLAN.md');
    assert.equal(src.status, 200); assert.equal(src.data.file, 'PLAN.md'); assert.match(src.data.text, /step one/);
    assert.equal((await f.get('/api/source?project=kestrel&file=..%2Fescape')).status, 403);
    assert.equal((await f.get('/api/tests/source?project=kestrel&file=PLAN.md')).status, 404, 'no alias for the old route');
    for (const p of ['/pages/tests.mjs', '/pages/code.mjs', '/css/tests.css', '/css/code.css']) assert.equal((await raw(f.url, p)).status, 200, p);
    const d = await loadTab('code', 'kestrel', async p => (await f.get(p)).data);
    assert.match(renderTab('code', d, {}), /<div id="panel-code">[^]*No code index yet/);
    const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
    for (const css of ['/css/tests.css', '/css/code.css']) assert.match(html, new RegExp(`<link rel="stylesheet" href="${css}">`));
    assert.doesNotMatch(html, /\/api\/tests\/source/); assert.match(html, /\/api\/source\?/);
  } finally { await f.done(); }
});

test('Tests wired: the &case= param reaches testsPart (the case part), the Suite part takes sort and q; ui.mjs renders through pages/tests.mjs', async () => {
  const f = await fixture(), T = path.join(f.pa.state, 'tests');
  fs.mkdirSync(T, { recursive: true });
  const c = id => ({ id, file: 'tests/a.test.mjs', name: id.split('::')[1], line: 3, span: 2 });
  fs.writeFileSync(path.join(T, 'cases.json'), JSON.stringify({ at: '2026-11-23T10:00:00Z', sha: 'abc', files: { 'tests/a.test.mjs': {} }, cases: [c('tests/a.test.mjs::alpha one'), c('tests/a.test.mjs::beta two')] }));
  try {
    const one = await f.get(`/api/tests?project=kestrel&part=case&case=${encodeURIComponent('tests/a.test.mjs::beta two')}`);
    assert.equal(one.status, 200); assert.equal(one.data.case?.name, 'beta two', 'the case id reaches testsPart');
    const l = (await f.get('/api/tests?project=kestrel&part=suite&sort=file&q=alpha')).data.list;
    assert.equal(l.sort, 'file'); assert.equal(l.q, 'alpha'); assert.deepEqual(l.rows.map(r => r.name), ['alpha one']);
    const d = await loadTab('tests', 'kestrel', async p => (await f.get(p)).data, { case: 'tests/a.test.mjs::beta two' });
    assert.equal(d.case?.name, 'beta two');
    assert.match(renderTab('tests', d, {}), /<div id="panel-tests">[^]*id="tests-case"/);
    // MAIL-a-192: Run time's "slowest" fills - the runtime part carries the per-case medians beside the per-run list
    const cache = path.join(path.dirname(path.resolve(f.pa.state)), 'testcache'), at = new Date().toISOString();
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, 'cases.jsonl'), [120, 140, 160].map(ms => JSON.stringify({ at, run: 'RUN-1', state: null, file: 'tests/a.test.mjs', id: 'tests/a.test.mjs::alpha one', ms, ok: true }) + '\n').join(''));
    const rt = (await f.get('/api/tests?project=kestrel&part=runtime')).data;
    assert.ok(Array.isArray(rt.rows),'the per-run list is still there');
    assert.deepEqual(rt.medians?.map(m => [m.id, m.value]), [['tests/a.test.mjs::alpha one', 140]], 'the slowest list has its medians');
    const rd = await loadTab('tests', 'kestrel', async p => (await f.get(p)).data, { sub: 'runtime' });
    assert.match(renderTab('tests', rd, {}), /id="tests-slowest"[^]*id="tests-outliers"/);
  } finally { await f.done(); }
  const ui = fs.readFileSync(path.join(DASH, 'ui.mjs'), 'utf8');
  assert.doesNotMatch(ui, /function testsSuite|const TESTS_PART/, 'the old Tests renderers are gone from ui.mjs');
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  assert.match(html, /q\.get\('case'\)/); assert.match(html, /&case=/);
});

test('H5: POST /api/sync/name names a home on the claims ref; /api/strip then carries home_names; a bad name is refused', async () => {
  const remote = path.join(mkTmp('shell-names-remote-'), 'remote.git').split(path.sep).join('/');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', remote], { windowsHide: true }).status, 0);
  const t = mkTmp('shell-names-'), ledgerDir = path.join(t, 'ledger.git').split(path.sep).join('/');
  let f;
  try {
    f = await fixture({ synced: true, dash: { machine: { home: t, ledger: { dir: ledgerDir, remote } } } });
    const m = { ledger: { dir: ledgerDir, state_root: path.dirname(f.pa.state), remote } };
    const cfg = ledgerConfig(m, { metaRoot: f.root });
    assert.equal(registerHome(fedOf(cfg), { id: 'a', projects: ['kestrel'], now: Date.now() }).ok, true);
    assert.equal(registerHome(fedOf(cfg), { id: 'b', projects: ['kestrel'], now: Date.now() }).ok, true);
    const r = await f.post('/api/sync/name', { project: 'kestrel', home: 'b', name: ' Laptop ' });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.ok, true); assert.deepEqual(r.data.names, { b: 'Laptop' });
    assert.deepEqual((await f.get('/api/strip?project=kestrel')).data.home_names, { b: 'Laptop' });
    const bad = await f.post('/api/sync/name', { project: 'kestrel', home: 'b', name: 'no<script>' });
    assert.equal(bad.status, 400, JSON.stringify(bad.data));
  } finally { await f?.done(); }
});

test('W1-W4: the strip shows the page project\'s n running, never the machine sum; its cap, reserve and merge slot are the Workers box\'s (header-agents S6)', async () => {
  const s = { projects: ['kestrel'], running: { claude: { n: 3, cap: 8 }, merge: { n: 1, cap: 1, reserved: true }, codex: { n: 0, cap: 2 } }, usage: {}, checkin: {}, needs_you: 0, strip: { parked: 2, queued: 0 } };
  for (const look of ['classic', 'norn']) {
    const html = renderStatus(s, { project: 'kestrel', now: 0, look });
    assert.match(html, /kestrel: <b>3 running<\/b><\/a>/, `${look}: n running, nothing after it`);
    assert.doesNotMatch(html, /\/ 10\b|\/ 11\b/, 'W1: no claude cap + codex cap sum');
    assert.doesNotMatch(html, /cap any|cap \d|reserve|merge/, `${look}: SPEC F7 - the strip no longer repeats cap · reserve · merge`);
  }
  assert.match(renderStatus(s, { project: 'kestrel', look: 'norn' }), /<b>Verdandi<\/b><span><a [^>]*>kestrel: <b>3 running<\/b><\/a> · 2 parked<\/span>/, 'Verdandi keeps n running and parked');
  assert.match(renderStatus({ ...s, projects: ['kestrel', 'other'] }, { project: 'all' }), /">3 running<\/b>|"><b>3 running<\/b>/, 'every project: no name before it');
  const f = await fixture();
  try {
    const b = JSON.parse(fs.readFileSync(f.budgetFile, 'utf8'));
    fs.writeFileSync(f.budgetFile, JSON.stringify({ ...b, project_workers: { kestrel: { reserve_claude_workers: 2 } } }));
    const d = (await f.get('/api/strip?project=kestrel')).data;
    assert.ok(!('share' in d.running) && !('pool' in d), 'the old share / pool payload is gone');
    assert.equal(d.headcount.norn.projects.find(p => p.project === 'kestrel').reserve, 2, 'the reserve is in headcount, where the Workers box reads it');
    assert.equal(d.running.merge.reserved, true);
  } finally { await f.done(); }
  const idx = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');   // header-agents S5: the Workers box replaced the picker and the pool line
  assert.match(idx, /paintWorkers\(\); setHomeNames/); assert.doesNotMatch(idx, /id="project"|id="pool"|#project|#pool|poolLine/);
});

test('queue entries carry agent and priority', async () => {
  const f = await fixture(), { record } = await import('../engine/lib/records.mjs');
  try {
    record(f.pa.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', priority: 'P1', agent: 'kestrel-implementer' } });
    const q = (await f.get('/api/agents?project=kestrel&part=live')).data.queue.find(x => x.lane === 'gen');
    assert.equal(q.agent, 'kestrel-implementer'); assert.equal(q.priority, 'P1');
  } finally { await f.done(); }
});

test('no text "Close" button is left in engine/dash: every drawer closes with closeBtn (the icon)', () => {
  const files = fs.readdirSync(DASH, { recursive: true }).filter(x => /\.(mjs|html)$/.test(x) && !String(x).startsWith('vendor'));
  const hits = files.flatMap(x => (fs.readFileSync(path.join(DASH, x), 'utf8').match(/<button[^>]*>\s*Close\s*<\/button>/g) || []).map(m => `${x}: ${m}`));
  assert.deepEqual(hits, []);
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  for (const id of ['srcview-close', 'dlv-close', 'rmed-close', 'dvpip-close']) assert.match(html, new RegExp(`data-close="id=&quot;${id}&quot;"`), id);
  assert.match(html, /closeBtn\(/);
  assert.match(fs.readFileSync(path.join(DASH, 'pages', 'spend.mjs'), 'utf8'), /closeBtn\(/);
});
