// inbox-live S4 (owner DIR-a-89: "I got a 'missing token, reload dashboard' so i refreshed the page and tried again"): the dashboard
// makes its page token anew at every start, so every page open across `norn dash restart` lost its next send. The page now renews
// the token from its own origin (GET /api/token: on the stream's new start mark, and once on a refused POST) and sends again, once.
// The token still does what it is for: no other origin gets it, no POST passes without it, an unpaired remote device gets nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fixture } from './helpers/dash-fixture.mjs';
import { createPost, reloadHold, newerLine } from '../engine/dash/home.mjs';
import { failNote } from '../engine/dash/pages/inbox.mjs';
import { icon } from '../engine/dash/icons.mjs';

// one connection per request (the fixture's rule: a pooled socket does not outlive the restart)
const raw = (url, { route = '/', method = 'GET', headers = {}, body } = {}) => new Promise((res, rej) => {
  const q = http.request(url + route, { agent: false, method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, x => {
    let t = ''; x.setEncoding('utf8'); x.on('data', c => { t += c; });
    x.on('end', () => { const json = /json/.test(x.headers['content-type'] ?? '') ? JSON.parse(t) : null; res({ status: x.statusCode, headers: x.headers, body: t, json }); }); x.on('error', rej); });
  q.on('error', rej); q.end(body ? JSON.stringify(body) : undefined); });
// the page's fetch, as createPost uses it (status, ok, json()), with every call noted
const pageFetch = (url, calls) => async (p, o = {}) => { calls.push(`${o.method ?? 'GET'} ${p}`);
  const r = await raw(url, { route: p, method: o.method, headers: o.headers, body: o.body ? JSON.parse(o.body) : undefined });
  return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.json }; };
const thread = async f => (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.id === 'Q-1' && i.type === 'question').thread ?? [];
// the first hello of the state stream
const hello = url => new Promise((res, rej) => { const q = http.get(url + '/api/stream?project=kestrel', { agent: false }, x => { let t = ''; x.setEncoding('utf8');
  x.on('data', c => { t += c; const m = /event: hello\ndata: (.*)\n/.exec(t); if (m) { q.destroy(); res(JSON.parse(m[1])); } }); }); q.on('error', e => { if (e.code !== 'ECONNRESET') rej(e); }); });

test('a page loaded before a dashboard restart sends its answer once, with no act of the owner: the refused POST renews the token from the page\'s own origin and goes again', async () => {
  const f = await fixture();
  try {
    const old = f.app.token, calls = [], page = createPost({ fetch: pageFetch(f.url, calls), token: old });
    await f.restart();
    assert.notEqual(f.app.token, old, 'a start makes a new token');
    const no = await raw(f.url, { route: '/api/answer', method: 'POST', headers: { 'x-dash-token': old }, body: { project: 'kestrel', id: 'Q-1', text: 'never' } });
    assert.equal(no.status, 403); assert.equal(no.json.stale_token, true, 'the refusal says it is the token'); assert.match(no.json.error, /token/i);
    await page.post('/api/answer', { project: 'kestrel', id: 'Q-1', text: 'take the cheap model' });
    assert.deepEqual(calls, ['POST /api/answer', 'GET /api/token', 'POST /api/answer'], 'refused, renewed, sent again - once');
    assert.deepEqual((await thread(f)).map(x => [x.ev, x.text]), [['say', 'take the cheap model']], 'ONE message in the thread');
    await page.post('/api/answer', { project: 'kestrel', id: 'Q-1', text: 'and then' });
    assert.equal(calls.length, 4, 'the renewed token holds: the next send is one request');
    assert.equal(page.sending(), 0);
  } finally { await f.done(); }
});

test('the token route gives the token to the page\'s own origin only; a POST with no or a wrong token, or from another origin, is still refused and writes nothing', async () => {
  const f = await fixture();
  try {
    const T = f.app.token, body = { project: 'kestrel', id: 'Q-1', text: 'from elsewhere' }, post = headers => raw(f.url, { route: '/api/answer', method: 'POST', headers, body });
    const own = await raw(f.url, { route: '/api/token', headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(own.status, 200); assert.equal(own.json.token, T); assert.match(own.json.boot, /\S/);
    assert.equal(own.headers['cache-control'], 'no-store'); assert.equal(own.headers['access-control-allow-origin'], undefined, 'no other origin may read it');
    for (const [why, headers] of [['a cross-site fetch', { 'sec-fetch-site': 'cross-site' }], ['another port of this machine', { 'sec-fetch-site': 'same-site' }], ['typed into the address bar', { 'sec-fetch-site': 'none' }],
      ['another origin', { origin: 'http://evil.example' }], ['another origin that says same-origin', { origin: 'http://evil.example', 'sec-fetch-site': 'same-origin' }], ['another host name', { host: 'evil.example' }]]) {
      const r = await raw(f.url, { route: '/api/token', headers }); assert.equal(r.status, 403, why); assert.ok(!r.body.includes(T), why + ': no token in the refusal');
    }
    assert.equal((await post({})).status, 403, 'no token'); assert.equal((await post({ 'x-dash-token': 'wrong' })).status, 403, 'a wrong token');
    assert.equal((await post({ 'x-dash-token': T, origin: 'http://evil.example' })).status, 403, 'another origin, even with the token');
    assert.equal((await post({ 'x-dash-token': T, 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.deepEqual(await thread(f), [], 'nothing was written');
    assert.equal((await post({ 'x-dash-token': T })).status, 200);
  } finally { await f.done(); }
});

test('remote on: a device that is not paired gets no token from the token route', async () => {
  const HOST = 'pc.tail1234.ts.net', f = await fixture({ dash: { machine: { home: '/h', dash: { port: 0, bind: '127.0.0.1', remote: { enabled: true, trust: 'tailscale', hosts: [HOST], logins: ['owner@example.com'] } } } } });
  try {
    const r = await raw(f.url, { route: '/api/token', headers: { host: HOST, 'tailscale-user-login': 'owner@example.com', 'sec-fetch-site': 'same-origin' } });
    assert.equal(r.status, 403); assert.match(r.json?.error ?? '', /pair this device/i); assert.ok(!r.body.includes(f.app.token));
    assert.equal((await raw(f.url, { route: '/api/token', headers: { host: HOST, 'sec-fetch-site': 'same-origin' } })).status, 403, 'no identity header');
    assert.equal((await raw(f.url, { route: '/api/token' })).json.token, f.app.token, 'the desktop: as before');
  } finally { await f.done(); }
});

test('the page and the state stream carry the start mark of the server; a restart gives a new one', async () => {
  const f = await fixture();
  try {
    const boot = (await raw(f.url, { route: '/api/token' })).json.boot, html = (await raw(f.url)).body;
    assert.ok(html.includes(`BOOT = ${JSON.stringify(boot)}`), 'the page knows the start it was loaded from'); assert.ok(!html.includes('__BOOT__'));
    assert.equal((await hello(f.url)).boot, boot, 'the stream says the same start');
    await f.restart();
    const h2 = await hello(f.url);
    assert.match(h2.boot, /\S/); assert.notEqual(h2.boot, boot, 'the reconnect after a restart carries the new start');
  } finally { await f.done(); }
});

// ---------- the pure parts: the page's POST with a fake fetch, the hold rule of the self-reload, the two lines ----------
const res = (status, d) => ({ status, ok: status >= 200 && status < 300, json: async () => d });
test('the page\'s POST: a renewal that fails leaves the send refused with the reason (no second POST); two refused sends share one renewal; another refusal renews nothing', async () => {
  const calls = []; let tokenRoute = () => { throw new TypeError('fetch failed'); }, good = 'new';
  const fake = async (p, o = {}) => { calls.push(`${o.method ?? 'GET'} ${p}`);
    if (p === '/api/token') return tokenRoute();
    if (p === '/api/dup') return res(409, { error: 'already there', dup: 'DIR-1' });
    return o.headers['x-dash-token'] === good ? res(200, { ok: true, token: o.headers['x-dash-token'] }) : res(403, { error: 'Missing dashboard token. Reload the page.', stale_token: true }); };
  const page = createPost({ fetch: fake, token: 'old' });
  await assert.rejects(page.post('/api/answer', { id: 'Q-1' }), e => e.stale === true && e.status === 403 && /older than the running dashboard/.test(e.message) && !/token/i.test(e.message));
  assert.deepEqual(calls, ['POST /api/answer', 'GET /api/token'], 'the renewal failed: nothing is sent again');
  tokenRoute = () => res(403, { error: 'Cross-origin request refused' });
  await assert.rejects(page.post('/api/answer', {}), e => e.stale === true, 'a refused renewal is a failed one');
  calls.length = 0; tokenRoute = async () => { await new Promise(r => setTimeout(r, 20)); return res(200, { token: 'new', boot: 'b2' }); };
  const two = Promise.all([page.post('/api/answer', { n: 1 }), page.post('/api/chat/send', { n: 2 })]);
  assert.equal(page.sending(), 2, 'both count as in flight');
  assert.deepEqual((await two).map(d => d.token), ['new', 'new']);
  assert.equal(calls.filter(c => c === 'GET /api/token').length, 1, 'one renewal for both'); assert.equal(calls.length, 5, 'each sent again once');
  assert.equal(page.sending(), 0);
  calls.length = 0;
  await assert.rejects(page.post('/api/dup', {}), e => e.status === 409 && e.body.dup === 'DIR-1' && !e.stale && e.message === 'already there');
  assert.deepEqual(calls, ['POST /api/dup'], 'any other refusal is told as it is');
  good = 'newer'; tokenRoute = () => res(200, { token: 'newer', boot: 'b3' });
  assert.deepEqual(await page.renew(), { token: 'newer', boot: 'b3' }, 'the page may renew ahead of a send (the stream told it of a restart)');
  calls.length = 0; await page.post('/api/answer', {}); assert.deepEqual(calls, ['POST /api/answer'], 'then the first send is ONE request');
});

test('the self-reload waits while anything would be lost - a send in flight, an open panel, a box with text that is no draft, a hand still typing - and says which', () => {
  const none = { sending: 0, overlay: false, unsaved: false, typing: false };
  assert.equal(reloadHold(none), null, 'nothing to lose: reload');
  assert.match(reloadHold({ ...none, sending: 1 }), /send/); assert.match(reloadHold({ ...none, overlay: true }), /panel/);
  assert.match(reloadHold({ ...none, unsaved: true }), /unsaved text/); assert.match(reloadHold({ ...none, typing: true }), /typing/);
  assert.match(reloadHold({ sending: 2, overlay: true, unsaved: true, typing: true }), /send/, 'the send first');
});

test('the two lines: the quiet "older page" line with its reload button, and a refusal\'s reload button beside the control', () => {
  assert.equal(newerLine('you stop typing'), 'This page is older than the running dashboard · it reloads by itself once you stop typing · <button class="lnk" data-act="reload-keep" title="Reload this page now: what you typed is kept">reload now</button>');
  assert.match(newerLine(null), /^This page is older than the running dashboard · reloading \.\.\.$/);
  assert.equal(failNote('this page <old>', true), `<span class="small qfail" role="alert">Not sent: this page &lt;old&gt; <button class="ghost" data-act="reload-keep">${icon('reload')}Reload (your text is kept)</button></span>`);
});
