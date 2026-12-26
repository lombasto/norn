// dash-latency (owner 2026-11-18: "why norn can be slow to respond sometimes"): the page's render is not a request waterfall, one
// render fetches a URL once, and a render a newer one overtook never paints. Sandbox only: the shared dash fixture and a private
// headless browser; the page's fetch is wrapped so the test sees when each request starts. perf-decay D5: a tab switch posts its
// click-to-paint, once.
// reads: engine/dash/index.html
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { quietFlag } from '../engine/lib/tick.mjs';

// every request the page sends from now on: { u, t0, s, t1 } (page clock; s the answer's status, set before the page gets it; t1 once its body
// is in, which for a 304 is after the page painted it); a URL matching slow waits `ms` before it goes out
const wrap = (slow, ms) => `(() => { window.__req = []; const of = window.__of ??= window.fetch, re = new RegExp(${JSON.stringify(slow)});
  window.fetch = async (u, ...a) => { const x = { u: String(u), t0: performance.now() }; window.__req.push(x); if (re.test(String(u))) await new Promise(r => setTimeout(r, ${ms}));
    const res = await of(u, ...a); x.s = res.status; res.clone().text().finally(() => { x.t1 = performance.now(); }); return res; }; return true; })()`;
// every state-stream event the server sends (a second EventSource on the page's own /api/stream: pulse and derived go to every client):
// { e, t0, d } on the page clock, so a strip request no tap asked for names the event behind it (CI-45087248853 R2)
const listen = `(() => { window.__ev = []; const es = window.__es ??= new EventSource('/api/stream?project=kestrel');
  for (const k of ['hello', 'rec', 'pulse', 'derived', 'state', 'reset']) es.addEventListener(k, m => window.__ev.push({ e: k, t0: performance.now(), d: String(m.data).slice(0, 200) })); return true; })()`;
// a tap clicks each selector in turn (the bar's tab, or More then a sheet link: the owner's way to a More page); one no element has answers
// its selector, and `did` makes the row red with it (a throw in the page is not seen here: the row went on, and once tested nothing, RM-5)
const tap = (...sels) => `(() => { document.body.dataset.ready = ''; for (const s of ${JSON.stringify(sels.map(s => /^[a-z]+$/.test(s) ? `#tab-${s}` : s))}) { const e = document.querySelector(s);
  if (!e) return 'tap: no element on the page is ' + s; e.click(); } return true; })()`;
const did = (v, what) => assert.equal(v, true, typeof v === 'string' ? v : what);
// once every read of `url` the page sent has its body (t1; the wrap is on from the page's first script), `then` runs in the same task, so no
// read starts between: a tap joins a read still out (index.html shared), and one begun before a fresh wrap is not in its list
// (CI-47609002839: the Lanes render's or a stream poke's strip read was out at the Inbox tap, which sent none of its own). false: 30 s out
const settled = (then, url = '/api/strip?') => `new Promise(r => { const t = performance.now(), f = () => window.__req.filter(x => x.u.startsWith('${url}')).every(x => x.t1) ? r(${then}) : performance.now() - t > 30000 ? r(false) : setTimeout(f, 50); f(); })`;

// the server's own timing log: Server-Timing on every answer; a slow request and a loop stall (with the requests in its window) in
// GET /api/timing and <norn>/local/dash-timing-<port>.jsonl (A-21: one file per port, so a second dashboard never mixes into the live one's)
test('timing log: Server-Timing on every answer, slow requests and loop stalls in /api/timing and the jsonl', async () => {
  const f = await fixture({ dash: { slowMs: 0, stallMs: 200, speedEvalMs: 0 } });
  try {
    // the first read blocks the loop 450 ms too, as a cold snapshot read did on a slow Windows runner (418 ms, CI-47254617636): the
    // assert below must pick the stall it planted on /api/records, not the first one over 400 ms
    f.app.server.once('request', () => { const t = performance.now(); while (performance.now() - t < 450) { /* an early, unplanted-like stall */ } });
    const x = await fetch(f.url + '/api/lanes?project=kestrel'); await x.text();
    assert.match(x.headers.get('server-timing') ?? '', /^app;dur=[\d.]+, prime;dur=[\d.]+$/);
    const y = await fetch(f.url + '/ui.mjs'); await y.text();
    assert.match(y.headers.get('server-timing') ?? '', /^app;dur=[\d.]+$/, 'no snapshot read: no prime');
    // a stall row is the loop max growing past this minute's (speedwatch.mjs check): the 450 ms block plus a cold /api/lanes' own sync
    // first run (CI-47332062593: 626 ms) outgrew the 600 ms below and hid it. The test ends the minute here, as the watcher's timer does
    // each minute, then waits out the histogram's first tick after a reset (not recorded), so the next stall is judged on its own
    f.app.speed.evaluate(); await new Promise(r => setTimeout(r, 50));
    // a request that blocks the server's loop for 600 ms (a listener after the handler: the request is being served) -> a stall naming it
    f.app.server.once('request', () => { const t = performance.now(); while (performance.now() - t < 600) { /* the loop is blocked */ } });
    await fetch(f.url + '/api/records?project=kestrel').then(r => r.text()); await new Promise(r => setTimeout(r, 300));
    const d = (await f.get('/api/timing')).data;
    assert.ok(d.slow.some(s => s.url === 'GET /api/lanes?project=kestrel' && s.status === 200 && Number.isFinite(s.prime)), JSON.stringify(d.slow));
    // the planted stall: one of 400 ms or more naming /api/records (a shorter one in its window, e.g. its own cold read, is not it)
    assert.ok(d.stalls.some(s => s.ms >= 400 && s.requests.includes('GET /api/records?project=kestrel')), JSON.stringify(d.stalls));
    assert.deepEqual([d.file_lost, d.file_error], [0, null], 'every entry reached the jsonl');
    const file = path.join(f.root, 'local', `dash-timing-${new URL(f.url).port}.jsonl`);
    assert.equal(path.resolve(d.file), path.resolve(file));
    await f.app.close();
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.ok(lines.some(l => l.kind === 'slow') && lines.some(l => l.kind === 'stalls' && l.ms >= 400), JSON.stringify(lines));
  } finally { await f.done(); }
});

// two stalls in one minute, the second shorter: each is its own row (a row once came only when the minute's loop max grew, RUN-b-1629)
test('timing log: a shorter stall later in the same minute still reaches /api/timing and the jsonl', async () => {
  const f = await fixture({ dash: { slowMs: 60000, stallMs: 200, testBlockMs: 1000 } });
  try {
    for (const ms of [700, 400]) { assert.equal((await f.get(`/api/test/block?ms=${ms}`)).status, 200); await new Promise(r => setTimeout(r, 100)); }
    const d = (await f.get('/api/timing')).data, of = ms => s => s.ms >= ms - 50 && s.requests.includes(`GET /api/test/block?ms=${ms}`);
    assert.ok(d.stalls.some(of(700)) && d.stalls.some(of(400)), JSON.stringify(d.stalls));
    const file = path.join(f.root, 'local', `dash-timing-${new URL(f.url).port}.jsonl`);
    await f.app.close();
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => l.kind === 'stalls');
    assert.ok(lines.some(of(700)) && lines.some(of(400)), JSON.stringify(lines));
  } finally { await f.done(); }
});

test('the browser: a tab render fetches the header (/api/strip) and the tab at once; the header never asks for /api/overview', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    // every request from the page's first script on is seen (ready = 'lanes' is the tab's read only: the header's strip read may still be out)
    await pg.send('Page.addScriptToEvaluateOnNewDocument', { source: wrap('^$', 0) });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
    // the header's /api/strip is held 800 ms: the Runs page's own request must not wait behind it (X2e: Runs, the bar's other page)
    did(await pg.ev(settled(`(${wrap('/api/strip\\?', 800)}, ${tap('runs')})`)), 'the Lanes strip reads answered');
    assert.ok(await pg.until(`document.body.dataset.ready === 'runs'`, 30000), 'Runs painted');
    const r = await pg.ev('window.__req'), ov = r.find(x => x.u.startsWith('/api/strip?')), ib = r.find(x => x.u.startsWith('/api/agents?'));
    assert.ok(ov && ib, JSON.stringify(r));
    assert.ok(ib.t0 - ov.t0 < 400, `the Runs request went out ${Math.round(ib.t0 - ov.t0)} ms after the header's: a waterfall`);
    // a page change's render asks for the strip once (a state-stream event may refresh it later) and never for the run tree's
    // /api/overview (the strip reads the run records). The Runs page's held strip read answers first: a tap while it is out joins it (the
    // join row below), so a page tapped in its 800 ms sent no strip read at all (PR #563 CI 47606793108)
    did(await pg.ev(settled(`(${listen}, ${wrap('^$', 0)}, ${tap('lanes')})`)), 'the held strip read answered');
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 30000), 'Lanes painted');
    const o = await pg.ev('window.__req'), st = o.filter(x => x.u.startsWith('/api/strip?')), evs = await pg.ev('window.__ev');
    assert.ok(st.length >= 1, JSON.stringify(o)); assert.equal(st.filter(x => x.t0 - st[0].t0 < 50).length, 1, `one strip request per render: ${JSON.stringify(o)}
stream events: ${JSON.stringify(evs)}`);
    assert.ok(!o.some(x => x.u.startsWith('/api/overview')), JSON.stringify(o));
  } finally { await pg.close(); await f.done(); }
});

// CI-47602361825: a stream-poked render still waiting on the header when a tab is tapped (on a slow Windows runner the first instruction
// scan's derived event re-rendered the Inbox 41 ms before the tap; X2e: the poked page is Runs) - the tap's render joins those reads, never a second one
// (S11d: a state-poked render reads no Slop header part, so the one /api/slop is the tap's own)
test('the browser: a tap while a stream-poked render waits on the header joins its /api/strip and /api/slop', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=runs`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'runs'`, 90000), 'Runs painted');
    // the first instruction scan has ended and its derived event has gone out (the stream polls each second): no event of its own lands between
    // the poked render's reads and the tap (an event there makes them stale: a new read is right). Runs starts no scan: Context's route does
    const scanned = async () => (await f.get('/api/instructions?project=kestrel')).data.pending !== true;
    let over = await scanned(); for (let t = Date.now(); !over && Date.now() - t < 60000; over = await scanned()) await new Promise(r => setTimeout(r, 200));
    assert.ok(over, 'the first instruction scan ended');
    await new Promise(r => setTimeout(r, 2000));
    // the header's reads are held 3 s; a flag flips (QUIET): the stream's state event pokes Runs (keysOf: a state event holds 'strip')
    await pg.ev(wrap('/api/(strip|slop)\\?', 3000));
    const q = quietFlag(f.pa); fs.mkdirSync(path.dirname(q), { recursive: true }); fs.writeFileSync(q, '');
    assert.ok(await pg.until(`window.__req.some(x => x.u.startsWith('/api/strip?'))`, 30000), 'a poked render sent its strip read');
    const k = await pg.ev('window.__req.length'); did(await pg.ev(tap('lanes')));
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 30000), 'Lanes painted');
    // the tap's render sends its page read, a strip read if it joined none, then its Slop read, all in one task: the reads up to that one count, a later stream
    // refresh is another render. A limit of 50 ms after the page read stood here: that task took 56 ms on a slow runner
    const o = await pg.ev('window.__req'), own = o.slice(k), end = own.findIndex(x => x.u.startsWith('/api/slop?')), n = re => o.slice(0, end < 0 ? o.length : k + end + 1).filter(x => re.test(x.u)).length;
    assert.ok(own.some(x => x.u.startsWith('/api/lanes?')), JSON.stringify(o));
    assert.deepEqual({ strip: n(/^\/api\/strip\?/), slop: n(/^\/api\/slop\?/) }, { strip: 1, slop: 1 }, JSON.stringify(o));
  } finally { await pg.close(); await f.done(); }
});

// RM-5: the slow page is Records (More > Records, its read GET /api/records: pages/ledger.mjs recordsLoad), opened as the owner opens it;
// its render resumes after Runs painted, and index.html's renderSeq check must drop it (a page with no tab once made this row test nothing)
test('the browser: a slow render that a click overtook does not paint over the newer tab', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
    const rec = `window.__req.filter(x => x.u.startsWith('/api/records?'))`;
    await pg.ev(wrap('/api/records\\?', 1500)); did(await pg.ev(tap('#tab-more', '#more-sheet a[data-tab="records"]')));   // Records waits 1.5 s on its read ...
    assert.ok(await pg.until(`${rec}.length > 0 && ${rec}.every(x => !x.t1)`, 5000), 'the Records read is out and held');
    did(await pg.ev(tap('runs')));                                               // ... and Runs is tapped meanwhile
    assert.ok(await pg.until(`document.body.dataset.ready === 'runs'`, 30000), 'Runs painted');
    assert.ok(await pg.until(`${rec}.every(x => x.t1)`, 30000), 'the held Records read answered');
    await new Promise(r => setTimeout(r, 500));                                  // the overtaken render has resumed by now
    const st = await pg.ev(`JSON.stringify({ ready: document.body.dataset.ready, tab: document.body.dataset.tab, error: document.querySelector('#error')?.textContent || '',
      runs: /RUN-\\d/.test(document.querySelector('#main #panel-runs')?.textContent ?? ''), records: !!document.querySelector('#main #panel-records') })`);
    assert.deepEqual(JSON.parse(st), { ready: 'runs', tab: 'runs', error: '', runs: true, records: false });
  } finally { await pg.close(); await f.done(); }
});

// perf-decay D5 row 1 (RM-b-83): what the owner feels is measured. A tab switch posts ONE row (the tab, the ms from the click to `ready`)
// of under 200 B; a re-render a stream event poked posts none (no click: the GETs' own budgets judge it), nor a switch on a hidden page
const paints = `(() => { window.__paint = []; const of = window.__pf ??= window.fetch;
  window.fetch = (u, o) => { if (String(u) === '/api/speed/paint') window.__paint.push(String(o?.body ?? '')); return of(u, o); }; return true; })()`;
test('the browser: a tab switch posts one paint row of under 200 B; a stream re-render and a hidden page post none', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    await pg.send('Page.addScriptToEvaluateOnNewDocument', { source: `${wrap('^$', 0)}, ${paints}` });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
    assert.deepEqual(await pg.ev('window.__paint'), [], 'the first load is no switch');
    did(await pg.ev(tap('runs')));
    assert.ok(await pg.until(`document.body.dataset.ready === 'runs' && window.__paint.length > 0`, 30000), 'Runs painted, its row posted');
    const [row, ...more] = await pg.ev('window.__paint'), d = JSON.parse(row);
    assert.deepEqual([more.length, Object.keys(d).sort(), d.tab, Number.isFinite(d.ms) && d.ms >= 0], [0, ['ms', 'tab'], 'runs', true], row);
    assert.ok(Buffer.byteLength(row) < 200, row);
    // a flag flips (QUIET): the stream's state event re-renders Runs, which sends its strip read again
    const strips = `window.__req.filter(x => x.u.startsWith('/api/strip?') && x.t1).length`, n0 = await pg.ev(strips);
    const q = quietFlag(f.pa); fs.mkdirSync(path.dirname(q), { recursive: true }); fs.writeFileSync(q, '');
    assert.ok(await pg.until(`${strips} > ${n0}`, 30000), 'a poked render ran');
    await new Promise(r => setTimeout(r, 1000));
    assert.equal((await pg.ev('window.__paint')).length, 1, 'a stream re-render posts none');
    await pg.ev(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); return true; })()`);
    did(await pg.ev(tap('lanes')));
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 30000), 'Lanes painted');
    await new Promise(r => setTimeout(r, 500));
    assert.equal((await pg.ev('window.__paint')).length, 1, 'a hidden page posts none');
    assert.ok((await f.get('/api/speed')).data.paint.some(p => p.tab === 'runs' && p.n === 1), 'the watcher has the row');
  } finally { await pg.close(); await f.done(); }
});

// dash-speed S11d (PLAN-S11.md 4): the page sends each read's etag; a stream render whose page reads all come back 304 paints nothing,
// so the scroll position, the focus and the painted nodes stay (a reset event: the stream's `all`, every read of the page goes again)
test('the browser: a stream render whose reads were all 304 keeps the scroll position and paints nothing', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    // CI fix 2: the refresher's first deliverables / plan answer comes after the first GET ("pending": true), and its derived event
    // repaints Lanes with real news; on a slow runner that render was still out when the node was marked. The page opens once they are in
    for (let i = 0; i < 300 && (await Promise.all(['lanes', 'plan'].map(r => f.get(`/api/${r}?project=kestrel`)))).some(x => /"pending":true/.test(JSON.stringify(x.data))); i++) await new Promise(r => setTimeout(r, 200));
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
    await new Promise(r => setTimeout(r, 2000));   // the first loads' own stream events are out
    await pg.ev(`(() => { window.__nm = []; const of = window.__nf ??= window.fetch; window.fetch = async (u, o) => { const r = await of(u, o); window.__nm.push({ u: String(u), inm: o?.headers?.['if-none-match'] ?? null, s: r.status }); return r; };
      document.body.style.minHeight = '6000px'; scrollTo(0, 900); document.querySelector('#main').firstElementChild.dataset.mark = 'kept'; return true; })()`);
    const y0 = await pg.ev('scrollY');
    f.app.streams.reset('kestrel');
    assert.ok(await pg.until(`window.__nm.some(x => x.u.startsWith('/api/lanes?'))`, 30000), 'the reset re-read Lanes');
    await new Promise(r => setTimeout(r, 1500));
    const reads = await pg.ev('window.__nm'), page = reads.filter(x => !/^\/api\/(strip|slop)\?/.test(x.u));
    assert.ok(page.length && page.every(x => x.s === 304 && x.inm), JSON.stringify(reads));
    assert.deepEqual(await pg.ev(`JSON.stringify({ y: scrollY, mark: document.querySelector('#main').firstElementChild?.dataset.mark ?? null, ready: document.body.dataset.ready })`), JSON.stringify({ y: y0, mark: 'kept', ready: 'lanes' }));
  } finally { await pg.close(); await f.done(); }
});

// dash-speed S11e (RM-b-82, Q-b-164 held-off): a tab the page painted before paints its last content in the click's own task, under
// #main[data-stale] with its buttons and inputs off (disabled, not hidden); the fresh answer clears the mark and turns them on. The
// kill number (PLAN-S11.md S11e): the held paint of Lanes over 100 ms means a skeleton instead. 390 px: no sideways scroll meanwhile.
// The row runs three rounds and judges the kill number on the smallest: load only adds time to a synchronous task, so one loaded click
// (101 and 111 ms on a busy CI shard, 25 to 97 ms at CPU throttle 4) measures the machine, and the smallest of three the paint's own cost.
// controller-window W2: the controller window's bar is shown above the bottom tabs all the while (it is outside #main; it runs in every page paint)
test('the browser: a tap on a held tab paints its last rows at once under data-stale, buttons off, until its GET answers; 390 px', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Page.addScriptToEvaluateOnNewDocument', { source: wrap('^$', 0) });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 90000), 'Lanes painted');
    const ms = []; for (let round = 0; round < 3; round++) {   // a round: Runs, then a held Lanes tap, timed and checked, then its fresh answer
    did(await pg.ev(tap('runs')));
    assert.ok(await pg.until(`document.body.dataset.ready === 'runs'`, 30000), 'Runs painted');
    // the Lanes GET is held back 3 s. The keys of the links come after the first paint and read Lanes again: a tap joins that read while it is out
    did(await pg.ev(settled(wrap('/api/lanes\\?', 3000), '/api/lanes?')), 'the older Lanes reads answered');
    // render runs up to its first await in the click's task: the held paint is in by the time click() returns
    const held = JSON.parse(await pg.ev(`(() => { document.body.dataset.ready = ''; const t = performance.now(); document.querySelector('#tab-lanes').click(); const ms = performance.now() - t, m = document.querySelector('#main');
      const ctl = [...m.querySelectorAll('button, input, select, textarea')];
      return JSON.stringify({ ms, stale: m.hasAttribute('data-stale'), rows: m.querySelectorAll('.lrow').length, ctl: ctl.length, on: ctl.filter(x => !x.disabled).map(x => x.outerHTML.slice(0, 80)), hidden: ctl.filter(x => x.hidden).length,
        ready: document.body.dataset.ready, step: document.body.dataset.step, wide: document.documentElement.scrollWidth <= innerWidth + 1,
        bar: !!document.querySelector('#cwin:not([hidden]) .cw-bar:not([hidden])')?.getClientRects().length }); })()`));
    ms.push(Math.round(held.ms));
    assert.deepEqual({ stale: held.stale, rows: held.rows > 0, ctl: held.ctl > 0, on: held.on, hidden: held.hidden, ready: held.ready, step: held.step, wide: held.wide, bar: held.bar },
      { stale: true, rows: true, ctl: true, on: [], hidden: 0, ready: '', step: 'render:loadTab lanes', wide: true, bar: true }, JSON.stringify(held));
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 30000), 'Lanes painted fresh');
    // `lanes` asks for the answer (s), not for its body's end: a 304 is painted at its headers, and this look came before its t1 (CI-51869136405)
    const { req, ...fresh } = JSON.parse(await pg.ev(`JSON.stringify({ stale: document.querySelector('#main').hasAttribute('data-stale'), on: [...document.querySelectorAll('#main button')].filter(x => !x.disabled).length, lanes: window.__req.some(x => x.u.startsWith('/api/lanes?') && x.s), wide: document.documentElement.scrollWidth <= innerWidth + 1,
      req: window.__req.map(x => [x.u.split('?')[0], x.s ?? 0, Math.round(x.t0), Math.round(x.t1 ?? 0)]) })`));
    assert.deepEqual({ ...fresh, on: fresh.on > 0 }, { stale: false, on: true, lanes: true, wide: true }, JSON.stringify({ ...fresh, req }));
    }
    assert.ok(Math.min(...ms) < 100, `kill: held paint ${ms.join(', ')} ms (the smallest of three counts)`);
  } finally { await pg.close(); await f.done(); }
});
