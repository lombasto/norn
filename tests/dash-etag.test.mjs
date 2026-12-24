// dash-speed S11c (PLAN-S11.md 4, DEC-b-388): ETag / 304 in the dashboard's `send`, by content hash. A JSON GET answer carries the hash of
// its body without the top-level stamps (now, at, ms, cached, generated); the same GET with that etag is 304 with no body, a record
// written between is 200 with a new etag. The watcher judges a 304 like a 200 but its kb row keeps the last full body, and GET
// /api/speed lists each route's answers in the window (n, n_304).
// S11d: the page sends it (home.mjs createGet), skips a paint whose reads were all 304, asks the Guard header by its key.
// reads: engine/dash/speedwatch.mjs, engine/dash/routes/speed.mjs, engine/dash/home.mjs, engine/dash/index.html
// reads: engine/dash/routes/shell.mjs, engine/lib/headcount.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fixture } from './helpers/dash-fixture.mjs';
import { bodyOf } from '../engine/dash/server.mjs';
import { speedwatch } from '../engine/dash/speedwatch.mjs';
import { record } from '../engine/lib/records.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createGet, samePaint, mayKeep, guardDue } from '../engine/dash/home.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';

// one connection per request (the fixture's own rule, CI-44593815866); the raw text, as a 304 has none to parse
const raw = (url, headers = {}) => new Promise((res, rej) => { http.get(url, { agent: false, headers }, x => { let t = ''; x.setEncoding('utf8');
  x.on('data', c => { t += c; }); x.on('end', () => res({ status: x.statusCode, etag: x.headers.etag ?? null, text: t })); x.on('error', rej); }).on('error', rej); });

test('bodyOf: answers that differ only in their stamps share an etag; the body still carries them; content moves the etag', () => {
  const a = bodyOf({ rows: [1, 2], now: '2026-12-06T10:00:00.000Z', at: 1 }), b = bodyOf({ now: '2026-12-06T10:00:09.000Z', rows: [1, 2], at: 2 });
  assert.equal(a.etag, b.etag);
  assert.deepEqual(JSON.parse(a.b), { rows: [1, 2], now: '2026-12-06T10:00:00.000Z', at: 1 });
  assert.notEqual(bodyOf({ rows: [1, 3], now: 'x' }).etag, a.etag, 'a changed row is a new etag');
  assert.notEqual(bodyOf({ rows: [1, 2], when: 'x' }).etag, bodyOf({ rows: [1, 2], when: 'y' }).etag, 'only the named stamps are left out');
  assert.deepEqual(JSON.parse(bodyOf({ now: 'x' }).b), { now: 'x' }, 'stamps alone');
  for (const d of [[1, { now: 'x' }], 'text', null, 3]) assert.deepEqual(JSON.parse(bodyOf(d).b), d, 'not a plain object: serialised whole');
  assert.match(a.etag, /^"[A-Za-z0-9_-]+"$/, 'a quoted strong etag');
});

test('the same GET with its etag is 304 with no body; a record written between is 200 with a new etag; /api/speed counts both', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), R = '/api/records?project=kestrel';
  try {
    const a = await raw(f.url + R);
    assert.equal(a.status, 200); assert.ok(a.etag && a.text.length > 0);
    const b = await raw(f.url + R, { 'if-none-match': a.etag });
    assert.deepEqual([b.status, b.text, b.etag], [304, '', a.etag], 'unchanged: 304, empty, the same etag');
    assert.equal((await raw(f.url + R, { 'if-none-match': '"other"' })).status, 200, 'another etag: the whole answer');
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'etag moves', via: 'cli' } });
    const c = await raw(f.url + R, { 'if-none-match': a.etag });
    assert.equal(c.status, 200); assert.notEqual(c.etag, a.etag, 'a written record: a new etag');
    assert.equal((await raw(f.url + R, { 'if-none-match': c.etag })).status, 304);
    // /api/home carries `now`: a repeat a moment later differs in it alone, shares the etag and is 304
    const H = '/api/home?project=kestrel', h1 = await raw(f.url + H); await new Promise(r => setTimeout(r, 15)); const h2 = await raw(f.url + H);
    const { now: n1, ...b1 } = JSON.parse(h1.text), { now: n2, ...b2 } = JSON.parse(h2.text);
    assert.notEqual(n1, n2); assert.deepEqual(b1, b2); assert.equal(h2.etag, h1.etag, 'only `now` moved: one etag');
    assert.deepEqual([(await raw(f.url + H, { 'if-none-match': h1.etag })).status], [304]);
    const v = JSON.parse((await raw(f.url + '/api/speed')).text), rec = v.answers.find(x => x.route === '/api/records'), home = v.answers.find(x => x.route === '/api/home');
    assert.deepEqual([rec.n, rec.n_304, home.n, home.n_304], [5, 2, 3, 1], JSON.stringify(v.answers));
    const kb = v.budgets.find(x => x.budget === '/api/records kb').value;
    assert.ok(kb > 0 && kb === Math.round(Buffer.byteLength(c.text) / 102.4) / 10, `the kb row is the last full body (${kb})`);
    assert.equal((await raw(f.url + '/api/records?project=nope')).etag, null, 'an error answer has no etag');
  } finally { await f.done(); }
});

// S11 (RM-b-82): the strip, the page's most frequent GET, carried headcount.at (the count's clock, new on every answer) nested, where
// bodyOf's stamps do not reach, so it never repeated as 304. The Workers box ages the other homes from the client's clock now
test('GET /api/strip twice with no change, the second with the first\'s etag, is 304', async () => {
  const f = await fixture(), U = '/api/strip?project=kestrel';
  try {
    const a = await raw(f.url + U); assert.equal(a.status, 200, a.text.slice(0, 300));
    await new Promise(r => setTimeout(r, 15));
    const b = await raw(f.url + U, { 'if-none-match': a.etag });
    assert.equal(b.status, 304, `nothing changed, yet ${b.status}: ${b.text.slice(0, 300)}`);
    assert.equal(b.etag, a.etag);
  } finally { await f.done(); }
});

test('a 304 is judged like a 200 for ms and counts but does not lower the kb row', async () => {
  const t = Date.parse('2026-12-01T10:00:00Z'), sw = speedwatch({ file: null, evalMs: 0, clock: () => t });
  try {
    const kb = () => sw.view().budgets.find(b => b.budget === '/api/lanes kb').value;
    sw.answer('/api/lanes', { ms: 5, bytes: 300 * 1024, starts: 0, log_reads: 0 });
    sw.answer('/api/lanes', { ms: 900, bytes: 0, nm: true, starts: 2, log_reads: 0 });
    assert.equal(kb(), 300, 'the held body is 300 KB: the 304 says so, not 0');
    const bs = sw.evaluate({ count: 0, p99: 0, max: 0, over: 0 }), row = k => bs.find(b => b.budget === `/api/lanes ${k}`);
    assert.ok(row('kb').over, 'the 300 KB body is still over its budget');
    assert.deepEqual([row('max_ms').value, row('starts').value], [900, 2], "the 304's ms and starts are judged");
    assert.deepEqual(sw.view().answers, [{ route: '/api/lanes', n: 2, n_304: 1 }]);
  } finally { await sw.stop(); }
});

// dash-speed S11d (PLAN-S11.md 4): the page sends the etag (home.mjs createGet), a render whose page reads were all 304 paints nothing
// (samePaint), and the Guard header is asked for on a direct render, `all` or the key `guard` only (guardDue)
const resOf = (status, d, etag) => ({ ok: status < 400, status, headers: { get: k => (k.toLowerCase() === 'etag' ? etag ?? null : null) }, json: async () => (status === 304 ? Promise.reject(new Error('no body')) : d) });
const fakeFetch = answers => { const sent = []; return { sent, fetch: async (u, o = {}) => { sent.push({ u, inm: o.headers?.['if-none-match'] ?? null }); const a = answers.shift(); return typeof a === 'function' ? a() : a; } }; };

test('createGet: a 200 then a 304 hands back the same object; the held etag goes out as If-None-Match', async () => {
  const d = { rows: [1] }, f = fakeFetch([resOf(200, d, '"e1"'), resOf(304, null, '"e1"')]), G = createGet({ fetch: f.fetch });
  const a = await G.get('/api/lanes?project=k'), b = await G.get('/api/lanes?project=k');
  assert.equal(b, a, 'the held object, not a copy'); assert.equal(a, d);
  assert.deepEqual(f.sent.map(x => x.inm), [null, '"e1"']);
});

test('createGet: a failed GET drops the held entry (the next one sends no If-None-Match); an answer without an etag is not held; at most 40 held', async () => {
  const f = fakeFetch([resOf(200, { n: 1 }, '"e1"'), resOf(500, { error: 'boom' }), resOf(200, { n: 2 }, '"e2"'), () => { throw new Error('offline'); }, resOf(200, { n: 3 }, '"e3"')]), G = createGet({ fetch: f.fetch });
  const u = '/api/strip?project=k';
  await G.get(u); await assert.rejects(G.get(u), /boom/);
  assert.equal((await G.get(u)).n, 2); await assert.rejects(G.get(u), /offline/);
  assert.equal((await G.get(u)).n, 3);
  assert.deepEqual(f.sent.map(x => x.inm), [null, '"e1"', null, '"e2"', null], 'a failure (an error answer or no answer) forgets the etag');
  const g = fakeFetch([resOf(200, { a: 1 }), resOf(200, { a: 2 })]), H = createGet({ fetch: g.fetch });
  await H.get('/x'); await H.get('/x'); assert.deepEqual(g.sent.map(x => x.inm), [null, null], 'no etag: nothing held');
  const many = fakeFetch(Array.from({ length: 42 }, (_, i) => resOf(200, { i }, `"e${i}"`)).concat([resOf(200, { i: 0 }, '"e0"'), resOf(304, null, '"e41"')])), M = createGet({ fetch: many.fetch });
  for (let i = 0; i < 42; i++) await M.get(`/u${i}`);
  assert.equal(M.size(), 40);
  await M.get('/u0'); await M.get('/u41');
  assert.deepEqual(many.sent.slice(-2).map(x => x.inm), [null, '"e41"'], 'the oldest went first; the newest is held');
});

test('samePaint: the same reads (by object) on the same tab and view; any new object, URL or tab is a paint', () => {
  const a = { x: 1 }, b = { y: 2 }, prev = { key: 'lanes', reads: new Map([['/a', a], ['/b', b]]) };
  assert.equal(samePaint(prev, { key: 'lanes', reads: new Map([['/b', b], ['/a', a]]) }), true);
  assert.equal(samePaint(prev, { key: 'lanes', reads: new Map([['/a', a], ['/b', { y: 2 }]]) }), false, 'a 200 is a new object');
  assert.equal(samePaint(prev, { key: 'runs', reads: new Map([['/a', a], ['/b', b]]) }), false, 'another tab or view');
  assert.equal(samePaint(prev, { key: 'lanes', reads: new Map([['/a', a]]) }), false, 'fewer reads');
  assert.equal(samePaint(null, { key: 'lanes', reads: new Map([['/a', a]]) }), false, 'nothing painted yet');
  assert.equal(samePaint({ key: 'x', reads: new Map() }, { key: 'x', reads: new Map() }), false, 'a page of no reads always paints');
});

// dash-speed CI fix 2 (PR #634): a record appended is a live change - its render paints although the page's reads came back 304 (an
// Inbox directive changes no Inbox read); a reset, a derived part, state or pulse only re-reads, and an all-304 render of those paints nothing
test('mayKeep: only a stream render that re-reads may skip its paint; a record (the reason rec), a direct or a forced render paints; index.html pokes rec on a stream record', () => {
  assert.deepEqual([[], ['all'], ['dlv'], ['state', 'strip'], ['records', 'strip', 'rec'], ['rec', 'again']].map(w => mayKeep(w)), [false, true, true, true, false, false]);
  assert.equal(mayKeep(['all'], true), false, 'a forced render paints');
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('const keep = mayKeep(why, force);'), 'render decides by mayKeep');
  assert.ok(html.includes("if (k === 'rec') sched.poke('rec');"), 'the stream listener pokes rec on a record');
});

test('guardDue: a direct render, `all` and the key `guard` ask for the Guard header; other stream renders do not; index.html asks only through it', () => {
  assert.deepEqual([[], ['all'], ['guard'], ['strip', 'guard'], ['strip'], ['records', 'strip'], ['runs'], ['again']].map(guardDue), [true, true, true, true, false, false, false, false]);
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8'), at = html.indexOf('async function render(');
  const body = html.slice(at, html.indexOf('\n}\n', at));
  const calls = body.match(/[^\n;{}]*guardHeader\(\)/g) ?? [];
  assert.ok(calls.length > 0, 'render asks for the Guard header');
  for (const c of calls) assert.match(c, /(if \(guardDue\(why\)\) |guardDue\(why\) && )guardHeader\(\)$/, `a guardHeader call in render without guardDue(why): ${c.trim()}`);
});

// dash-process P4 (RM-b-82, PLAN 3): Settings > Sync's and the Ledger page's Homes rows carried lag_s, the other home's lag counted on
// the server's clock. Nested, so the etag (it leaves out top-level stamps only) moved each second and a repeat with nothing changed was
// 200. The rows carry the newest record's time now; the page counts the lag. The ledger repo: one other home's head and the fetch's file
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, args, input = '') => execFileSync('git', args, { env: { ...GENV, GIT_DIR: dir }, input, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
test('a synced project with one other home, nothing changed: /api/settings and /api/ledger asked 5 s later with the etag are 304', { timeout: 120000 }, async () => {
  const f = await fixture({ synced: true }), L = f.ledgerDir, US = ['/api/settings?project=kestrel', '/api/ledger?project=kestrel'];
  try {
    fs.writeFileSync(path.join(f.root, 'local', 'machine.json'), JSON.stringify({ home: f.root, ledger: { dir: L, state_root: path.dirname(f.pa.state), remote: 'file:///nowhere-synthetic', home_id: 'a' } }));   // Settings > Sync: home a's ledger
    execFileSync('git', ['init', '-q', '--bare', L], { env: GENV, windowsHide: true });
    git(L, ['update-ref', 'refs/sync/home/' + 'b', git(L, ['commit-tree', git(L, ['mktree']), '-m', 'b1'])]);
    fs.writeFileSync(path.join(L, 'sync-fetch.json'), JSON.stringify({ fetched_at: new Date(Date.now() - 30e3).toISOString(), fetch_error: null, failed_at: null, gone: [], pushed_at: { b: new Date(Date.now() - 600e3).toISOString() } }));
    const first = [];
    for (const u of US) { const a = await raw(f.url + u); assert.equal(a.status, 200, a.text.slice(0, 300)); first.push(a); }
    const [s, l] = first.map(a => JSON.parse(a.text));
    assert.deepEqual([s.sync.homes.map(h => h.home), l.homes.rows.map(r => r.home)], [['b'], ['b']], 'both list the other home');
    // no lag on the server's clock: the newest record's time, and each page prints it (a lag counted at the paint stood still while the answer stayed 304)
    const t = s.sync.homes[0].newest_at, now = Date.parse(t) + 600e3;
    assert.deepEqual([Object.keys(s.sync.homes[0]).sort(), Object.keys(l.homes.rows[0]).sort(), l.homes.rows[0].newest_at], [['ahead_s', 'home', 'newest_at'], ['ahead_s', 'head', 'home', 'newest_at'], t]);
    const sync = renderTab('settings', s, { now, setCat: 'sync', project: 'kestrel' }), homes = renderTab('ledger', l, { now, project: 'kestrel' });
    assert.ok(sync.includes(`home <b>b</b> <span class="mute">last record ${fmtTime(t, now)}</span>`), 'Settings > Sync');
    assert.equal(/<th>last record<\/th>[^]*?<td class="id">[0-9a-f]{10}<\/td><td>([^<]*)<\/td>/.exec(homes)?.[1], fmtTime(t, now), 'the Ledger page\'s Homes block');
    await new Promise(r => setTimeout(r, 5000));
    for (const [i, u] of US.entries()) {
      const b = await raw(f.url + u, { 'if-none-match': first[i].etag });
      assert.equal(b.status, 304, `${u}: nothing changed in 5 s, yet ${b.status}: ${b.status === 200 ? b.text.slice(0, 200) : ''}`);
    }
  } finally { await f.done(); }
});
