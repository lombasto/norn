// dash-speed S15 (DIR-b-37 item 6, agreed with the owner: installable as a web app, nothing packaged): the dashboard serves a web app
// manifest (GET /manifest.webmanifest, application/manifest+json: name, start_url /, standalone, the Norn dark ground's colours, the
// 192 / 512 icons and a maskable one), the page links it (theme-color, apple-touch-icon), the CSP gains `manifest-src 'self'` and
// nothing else, the installed window's start_url is the page with its token and /api/token answers it, and a paired phone gets the
// same manifest while an unpaired one still gets only the pairing page. No service worker: the browser asks for none (NOTES-S15).
// reads: engine/dash/routes/files.mjs, engine/dash/routes/remote.mjs, engine/dash/manifest.webmanifest, engine/dash/index.html, engine/dash/norn/assets.mjs, engine/dash/norn/art/app-*.png
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { inflateSync } from 'node:zlib';
import { fixture, ENGINE } from './helpers/dash-fixture.mjs';
import { ASSETS } from '../engine/dash/norn/assets.mjs';

const DASH = path.join(ENGINE, 'dash'), HOST = 'pc.tail1234.ts.net', LOGIN = 'owner@example.com';
const REMOTE = { home: '/h', dash: { port: 0, bind: '127.0.0.1', remote: { enabled: true, trust: 'tailscale', hosts: [HOST], logins: [LOGIN] } } };
// raw HTTP, one connection per request: fetch cannot set Host (a forbidden header) and the remote tests must
const raw = (url, { route = '/', method = 'GET', headers = {}, body } = {}) => new Promise((res, rej) => {
  const u = new URL(url), q = http.request({ host: '127.0.0.1', port: u.port, path: route, method, agent: false, headers: { host: u.host, ...headers, ...(body ? { 'content-type': 'application/json' } : {}) } }, x => {
    const cs = []; x.on('data', c => cs.push(c));
    x.on('end', () => { const b = Buffer.concat(cs), t = b.toString('utf8'); let json = null; try { json = JSON.parse(t); } catch { /* html, png */ } res({ status: x.statusCode, headers: x.headers, buf: b, body: t, json }); }); x.on('error', rej); });
  q.on('error', rej); q.end(body ? JSON.stringify(body) : undefined); });
const tail = (h = {}) => ({ host: HOST, 'tailscale-user-login': LOGIN, ...h });   // what Tailscale Serve sends (faked)
const cspOf = r => Object.fromEntries(String(r.headers['content-security-policy']).split(';').map(s => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
// an 8-bit indexed PNG: its size, colour type and the alpha of every pixel (IDAT inflated + unfiltered, PNG spec 9)
function pngOf(b) {
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), ch = {}, idat = [];
  for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i), t = b.toString('latin1', i + 4, i + 8); if (t === 'IDAT') idat.push(b.subarray(i + 8, i + 8 + n)); else ch[t] = b.subarray(i + 8, i + 8 + n); i += 12 + n; }
  const raw = inflateSync(Buffer.concat(idat)), alphas = new Set(), prev = new Uint8Array(w), cur = new Uint8Array(w);
  for (let y = 0; y < h; y++) { const f = raw[y * (w + 1)];
    for (let x = 0; x < w; x++) { const v = raw[y * (w + 1) + 1 + x], a = x ? cur[x - 1] : 0, u = prev[x], c = x ? prev[x - 1] : 0, pa = Math.abs(u - c), pb = Math.abs(a - c), pc = Math.abs(a + u - 2 * c);
      cur[x] = (v + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : c][f]) & 255; alphas.add(ch.tRNS && cur[x] < ch.tRNS.length ? ch.tRNS[cur[x]] : 255); }
    prev.set(cur); }
  return { w, h, type: b[25], alphas };
}

test('GET /manifest.webmanifest: application/manifest+json, Norn, start_url /, standalone, the dark ground\'s colours, the 192 / 512 / maskable icons served as PNG at their sizes', async () => {
  const f = await fixture();
  try {
    const r = await raw(f.url, { route: '/manifest.webmanifest' });
    assert.equal(r.status, 200); assert.match(r.headers['content-type'], /^application\/manifest\+json/);
    const m = r.json, css = fs.readFileSync(path.join(DASH, 'norn', 'norn.css'), 'utf8'), dark = css.match(/:root\.norn\[data-ground=dark\]\s*\{([^}]*)\}/)[1];
    assert.equal(m.name, 'Norn'); assert.ok(m.short_name && m.short_name.length <= 12, 'a short_name a launcher shows whole');
    assert.equal(m.start_url, '/'); assert.equal(m.scope, '/'); assert.equal(m.display, 'standalone');
    assert.equal(m.theme_color, dark.match(/--panel:\s*(#[0-9a-f]{6})/)[1], 'theme = the Norn header (the dark ground\'s panel)');
    assert.equal(m.background_color, dark.match(/--bg:\s*(#[0-9a-f]{6})/)[1], 'background = the dark ground');
    const want = [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']];
    assert.deepEqual(m.icons.map(i => [i.sizes, i.purpose]), want);
    for (const i of m.icons) {
      assert.equal(i.type, 'image/png');
      const a = Object.values(ASSETS).find(x => `/norn/art/${x.file}` === i.src); assert.ok(a, `${i.src} is an art file of the asset map (served by its allowlist)`);
      const g = await raw(f.url, { route: i.src }); assert.equal(g.status, 200, i.src); assert.match(g.headers['content-type'], /image\/png/);
      const p = pngOf(g.buf); assert.equal(`${p.w}x${p.h}`, i.sizes, i.src); assert.equal(`${a.w}x${a.h}`, i.sizes); assert.equal(p.type, 3, `${i.src}: palette-indexed like all the art`);
      if (i.purpose === 'maskable') assert.deepEqual([...p.alphas], [255], 'maskable: opaque to its edges (a launcher crops it to any shape)');
    }
  } finally { await f.done(); }
});

test('the CSP: manifest-src \'self\' added, img-src still covers the icons, nothing else loosened', async () => {
  const f = await fixture();
  try {
    const want = { 'default-src': "'none'", 'script-src': "'self' 'unsafe-inline'", 'style-src': "'self' 'unsafe-inline'", 'font-src': "'self'", 'connect-src': "'self'",
      'img-src': "'self' data:", 'manifest-src': "'self'", 'frame-src': "'self'", 'frame-ancestors': "'none'", 'base-uri': "'none'", 'form-action': "'none'" };
    for (const route of ['/', '/manifest.webmanifest', '/norn/art/app-192.png']) assert.deepEqual(cspOf(await raw(f.url, { route })), want, route);
  } finally { await f.done(); }
});

test('the page links the manifest (with its cookie), the theme colour and the touch icon; the installed window\'s start_url is the page with its token, and /api/token answers it', async () => {
  const f = await fixture();
  try {
    const m = (await raw(f.url, { route: '/manifest.webmanifest' })).json, page = await raw(f.url, { route: m.start_url, headers: { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' } });
    assert.equal(page.status, 200); assert.match(page.headers['content-type'], /text\/html/);
    const head = page.body.slice(0, page.body.indexOf('</head>'));
    assert.match(head, /<link rel="manifest" href="\/manifest\.webmanifest" crossorigin="use-credentials">/, 'use-credentials: a paired phone\'s manifest request carries its device cookie');
    assert.equal(head.match(/<meta name="theme-color" content="([^"]+)">/)[1], m.theme_color);
    assert.ok(m.icons.some(i => i.src === head.match(/<link rel="apple-touch-icon" href="([^"]+)">/)[1]), 'the touch icon is a manifest icon');
    assert.ok(page.body.includes(JSON.stringify(f.app.token)), 'the installed window gets the page token');
    assert.ok(!/serviceWorker/.test(page.body), 'no service worker: the browser asks for none and the data is live');
    const t = await raw(f.url, { route: '/api/token', headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(t.json.token, f.app.token, 'the app window is the same origin: the token renews (inbox-live S4)');
    assert.equal((await raw(f.url, { route: '/api/token', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403, 'still refused to another site');
  } finally { await f.done(); }
});

test('remote on: a paired phone gets the same manifest and icons; an unpaired one still gets only the pairing page', async () => {
  const f = await fixture({ dash: { machine: REMOTE } });
  try {
    const desk = await raw(f.url, { route: '/manifest.webmanifest' }), O = { origin: `https://${HOST}` };
    const un = await raw(f.url, { route: '/manifest.webmanifest', headers: tail() });
    assert.equal(un.status, 403); assert.match(un.json?.error ?? '', /pair this device/i);
    assert.equal((await raw(f.url, { route: '/norn/art/app-192.png', headers: tail() })).status, 403, 'pairing unchanged: no art either');
    assert.match((await raw(f.url, { route: '/', headers: tail() })).body, /api\/remote\/claim/, 'the unpaired root is the pairing page');
    const code = (await raw(f.url, { method: 'POST', route: '/api/remote/pair', headers: { 'x-dash-token': f.app.token }, body: {} })).json.code;
    const cookie = String((await raw(f.url, { method: 'POST', route: '/api/remote/claim', headers: tail(O), body: { code, name: 'Pixel' } })).headers['set-cookie']?.[0] ?? '').split(';')[0];
    const ph = await raw(f.url, { route: '/manifest.webmanifest', headers: tail({ cookie }) });
    assert.equal(ph.status, 200); assert.match(ph.headers['content-type'], /^application\/manifest\+json/); assert.equal(ph.body, desk.body, 'the same manifest');
    for (const i of ph.json.icons) assert.equal((await raw(f.url, { route: i.src, headers: tail({ cookie }) })).status, 200, i.src);
  } finally { await f.done(); }
});
