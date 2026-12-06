// dash-speed S11c (PLAN-S11.md 4, DEC-b-388): ETag / 304 in the dashboard's `send`, by content hash. A JSON GET answer carries the hash of
// its body without the top-level stamps (now, at, ms, cached, generated); the same GET with that etag is 304 with no body, a record
// written between is 200 with a new etag. The watcher judges a 304 like a 200 but its kb row keeps the last full body, and GET
// /api/speed lists each route's answers in the window (n, n_304).
// reads: engine/dash/speedwatch.mjs, engine/dash/routes/speed.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fixture } from './helpers/dash-fixture.mjs';
import { bodyOf } from '../engine/dash/server.mjs';
import { speedwatch } from '../engine/dash/speedwatch.mjs';
import { record } from '../engine/lib/records.mjs';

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
