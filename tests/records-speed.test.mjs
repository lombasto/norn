// records-speed S1 (RM-b-82): GET /api/records inside its budget (engine/dash/budgets.json: its KB, no start, no log read). Live on 6 Dec:
// 478 KB, 188 ms warm - every directive and decision of all homes (1,536 rows, 312 B each) on each GET, the weights worked out again on
// each. The answer is now one page of the view the page asks for (its filters and order, the newest PAGE rows of each table first, a
// page more per "Show older") with every count the page shows over all rows, and the weighed rows are kept per fold version.
// The fixture is the live shape, SYNTHETIC: a synced project with 1,600 directives and decisions (titles around the live median of 114
// chars, a sixth over the 160-char cap, 300 lanes, ages 0-60 d), 400 of them written by home b.
// reads: engine/dash/routes/records.mjs, engine/dash/pages/ledger.mjs, engine/dash/ui.mjs, engine/lib/recordweight.mjs, engine/dash/budgets.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record, readEvents } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { recView, recordsLoad, REC_KINDS, REC_STATES, REC_AGES } from '../engine/dash/pages/ledger.mjs';
import { recordsBuilds } from '../engine/dash/routes/records.mjs';

const U = '/api/records?project=kestrel', B = BUDGETS.routes['/api/records'], DAY = 864e5, NOW = Date.now(), iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const WORDS = 'the step waits for its review before it lands and the lane keeps its own branch while the queue holds the next one back'.split(' ');
const text = (n, len) => Array.from({ length: Math.ceil(len / 5) }, (_, k) => WORDS[(n + k * 7) % WORDS.length]).join(' ').slice(0, len);
// n -> its event lines: a sixth of the titles past the cap, a third with no lane, every 9th decision superseded / every 11th directive revoked
function events(n, seq, t, home = '') {
  const dir = n % 9 === 0, id = `${dir ? 'DIR' : 'DEC'}-${home}${n}`, len = n % 6 === 0 ? 220 : 60 + (n * 37) % 110, lane = n % 3 ? `lane-${n % 300}` : null, out = [];
  const ev = (e, data, by = 'owner', dt = 0) => out.push(JSON.stringify({ v: 1, seq: ++seq.n, ts: iso(t + dt), id, kind: dir ? 'directive' : 'decision', ev: e, by, run: null, data }));
  if (dir) ev('create', { text: `${text(n, len)}\n${text(n + 1, 300)}`, via: 'chat', ...(lane ? { lane } : {}) });
  else ev('create', { question: text(n, len), choice: text(n + 2, 200), why: text(n + 3, 300), ...(lane ? { lane } : {}), ...(n % 5 === 0 ? { fyi: true } : {}) }, 'checkin');
  if (!dir && n % 17 === 0) ev('overrule', { text: 'no' }, 'owner', 60e3);
  if (dir && n % 11 === 0) ev('revoke', { why: 'done with it' }, 'owner', 60e3);
  return out;
}
async function fx() {
  const f = await fixture({ synced: true, dash: { speedEvalMs: 0 } }), S = f.pa.state, own = path.join(S, 'records.jsonl'), seq = { n: readEvents(own).at(-1).seq }, lines = [];
  for (let n = 1; n <= 1200; n++) lines.push(...events(n, seq, NOW - (60 * DAY * (1200 - n)) / 1200));
  fs.appendFileSync(own, lines.join('\n') + '\n');
  const BR = path.join(f.root, 'home-b', 'kestrel', 'records.jsonl'), bseq = { n: readEvents(BR).at(-1).seq }, bl = [];
  for (let n = 1; n <= 400; n++) bl.push(...events(n, bseq, NOW - (30 * DAY * (400 - n)) / 400, 'b-'));
  fs.appendFileSync(BR, bl.join('\n') + '\n'); fs.copyFileSync(BR, path.join(S, 'homes', 'b', 'records.jsonl'));
  return f;
}
const IN_FORCE = ['active', 'in-force'], group = r => (IN_FORCE.includes(r.state) ? 'force' : 'ended');
const AGE = { '': () => true, 7: d => d < 7, 30: d => d >= 7 && d <= 30, old: d => d > 30 };
const get = f => async u => { const x = await f.get(u); assert.equal(x.status, 200, `${u}: ${JSON.stringify(x.data).slice(0, 300)}`); return x.data; };
/** every row of a view: as many pages as the page would fetch after enough "Show older" (2,000 rows a table) */
async function allOf(f, view) {
  const d = await recordsLoad('project=kestrel', get(f), { limit: 2000, view });
  assert.deepEqual([d.directives.length, d.decisions.length], [d.counts.shown.directive, d.counts.shown.decision], 'the pages hold the whole tables');
  return { directive: d.directives, decision: d.decisions, d };
}

test('GET /api/records on the live shape: one page inside its KB, no process start, no sync log read, a warm read builds nothing, warm well inside its time', { timeout: 300000 }, async () => {
  const f = await fx();
  try {
    const n0 = recordsBuilds.n, first = await fetch(f.url + U), body = await first.text();
    assert.equal(first.status, 200, body.slice(0, 300));
    const d = JSON.parse(body), ms = [], built = recordsBuilds.n;
    assert.equal(built - n0, 1, 'the cold GET weighs the rows once');
    assert.ok(Buffer.byteLength(body) <= B.kb * 1024, `${Math.round(Buffer.byteLength(body) / 1024)} KB > the budget's ${B.kb} KB`);
    assert.deepEqual([d.directives.length, d.decisions.length], [d.size, d.size], 'the newest page of each table');
    assert.ok(d.counts.shown.decision > 1000 && d.counts.shown.directive > 100, JSON.stringify(d.counts.shown));
    const h = renderTab('records', d, { now: NOW, project: 'kestrel', recView });
    assert.equal((h.match(/data-act="sub-more"/g) ?? []).length, 2, 'a "Show older" under each table');
    // records-speed S2: each warm read in the order read, with its answer's Server-Timing (app: the handler, prime: the store poll) and the
    // rebuilds it made - a slow read with 0 builds waited for the loop (a load red), a rebuild names the key that moved (CI 48221242785)
    for (let i = 0; i < 7; i++) { const t = performance.now(), n = recordsBuilds.n, r = await fetch(f.url + U); await r.arrayBuffer();
      const st = Object.fromEntries((r.headers.get('server-timing') ?? '').split(',').map(x => x.trim().match(/^(\w+);dur=([\d.]+)/)).filter(Boolean).map(m => [m[1], m[2]]));
      ms.push({ ms: performance.now() - t, app: st.app ?? '-', prime: st.prime ?? '-', builds: recordsBuilds.n - n }); }
    const warm = recordsBuilds.n - built, reads = ms.map(x => `${Math.round(x.ms)} ms (app ${x.app}, prime ${x.prime}, ${x.builds} builds)`).join('; ');
    assert.equal(warm, 0, `7 warm reads rebuilt ${warm} times, moved: ${recordsBuilds.why.slice(-warm).map(k => k.join('+')).join(', ')} (${reads})`);
    const sp = (await f.get('/api/speed')).data, c = sp.census?.['/api/records'] ?? {};   // a route with nothing to name has no census row
    assert.ok(sp.census, 'the speed watch counts the answers');
    assert.deepEqual(c.starts ?? [], [], 'no process start in the request');
    assert.deepEqual((c.log_reads ?? []).filter(x => /^sync /.test(x.path ?? x)), [], 'no sync log read in the request');
    assert.deepEqual(c.sync_reads ?? [], [], 'no sync file read in the request');
    const med = ms.map(x => x.ms).sort((a, b) => a - b)[3];
    assert.ok(med <= B.p95_ms * 2, `warm median ${med.toFixed(0)} ms (in read order: ${reads})`);
  } finally { await f.done(); }
});

// every count the page shows and every table's rows under a view, against the same filters over all the rows (the default view's pages,
// newest first): the counts come from the server now, the rows a page at a time
test('every count and filter of the Records page is the same as over all the rows; the pages are the whole list, newest first or most cited', { timeout: 300000 }, async () => {
  const f = await fx();
  try {
    const whole = await allOf(f, recView), full = [...whole.directive, ...whole.decision];
    assert.equal(full.length, new Set(full.map(r => r.id)).size, 'no row twice over the pages');
    assert.ok(full.length >= 1600 && full.some(r => r.home === 'b'), `${full.length} rows`);
    for (const k of ['directive', 'decision']) assert.ok(whole[k].every((r, i, a) => !i || a[i - 1].created >= r.created), `${k}s newest first`);
    const lanes = [...new Set(full.map(r => r.data.lane).filter(Boolean))];
    const views = [];
    for (const kinds of [['directive', 'decision'], ['directive'], ['decision'], []]) for (const states of [['force', 'ended'], ['force'], ['ended']])
      for (const [age] of REC_AGES) for (const lane of ['', 'lane-1', 'lane-200']) views.push({ ...recView, kinds: new Set(kinds), states: new Set(states), age, lane });
    views.push({ ...recView, sort: 'cited' }, { ...recView, sort: 'cited', lane: 'lane-7', states: new Set(['force']) });
    for (const v of views) {
      // the first page as the page loads it (the counts, its rows; limit null: index.html's S.subLimit before "Show older" - it was 0 pages
      // and no answer, CI 47719403809); every page of the view for the two orders and one filtered view
      const all = v.sort === 'cited' || v === views[0], d = all ? (await allOf(f, v)).d : await recordsLoad('project=kestrel', get(f), { limit: null, view: v }), tag = JSON.stringify({ ...v, kinds: [...v.kinds], states: [...v.states] });
      const cut = rs => (all ? rs : rs.slice(0, d.size));
      const pass = (r, skip) => (skip === 'kind' || v.kinds.has(r.kind)) && (skip === 'state' || v.states.has(group(r))) && (skip === 'age' || AGE[v.age](r.weight.age_days)) && (skip === 'lane' || !v.lane || r.data.lane === v.lane);
      const n = (skip, g) => full.filter(r => pass(r, skip) && g(r)).length, N = (skip, g) => n(skip, g).toLocaleString('en-US');   // N: as the page prints it (1,423)
      const order = rs => (v.sort === 'cited' ? [...rs].sort((a, b) => (b.weight?.cited ?? 0) - (a.weight?.cited ?? 0)) : rs);
      assert.deepEqual([d.directives.map(r => r.id), d.decisions.map(r => r.id)], [cut(order(whole.directive.filter(r => pass(r)))).map(r => r.id), cut(order(whole.decision.filter(r => pass(r)))).map(r => r.id)], `${tag}: the rows`);
      const html = renderTab('records', { ...d, directives: d.directives.slice(0, d.size), decisions: d.decisions.slice(0, d.size) }, { project: 'kestrel', now: NOW, recView: v });
      for (const [k, t] of REC_KINDS) assert.match(html, new RegExp(`data-show="${k}"[^>]*>${t}[^<]*<[^>]*>${N('kind', r => r.kind === k)}<`), `${tag}: the ${t} count`);
      for (const [k, t] of REC_STATES) assert.match(html, new RegExp(`data-show="${k}"[^>]*>${t}[^<]*<[^>]*>${N('state', r => group(r) === k)}<`), `${tag}: the ${t} count`);
      for (const l of ['lane-1', 'lane-200', 'lane-299']) assert.match(html, new RegExp(`data-show="${l}"[^>]*>${l}[^<]*<[^>]*>${N('lane', r => r.data.lane === l)}<`), `${tag}: the lane ${l} count`);
      assert.equal((html.match(/data-act="rec-lane"/g) ?? []).length, lanes.length + 1, `${tag}: every lane a chip`);
      for (const [k, t] of REC_KINDS) if (v.kinds.has(k)) {   // the table's part of the page: its count, and "Show older" only with more rows than a page
        const seg = html.split(`id="rec-${k}s"`)[1].split('class="tablecard"')[0], total = n(null, r => r.kind === k);
        assert.match(seg, new RegExp(`^><h3>${t} <b>${total.toLocaleString('en-US')}</b>`), `${tag}: the ${t} table's count`);
        assert.equal(/data-act="sub-more"/.test(seg), total > d.size, `${tag}: ${t} "Show older" only with more`);
      }
    }
  } finally { await f.done(); }
});

test('no answer goes stale after a write: a new directive, a revoke, a decision citing a directive, a ledger line - the next GET shows each', { timeout: 300000 }, async () => {
  const f = await fx(), S = f.pa.state, g = get(f);
  try {
    const d0 = await g(U), top = d0.directives[0];
    const id = record(S, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'name every lane after its goal', via: 'chat', lane: 'lane-new' } }, { views: false }).id;
    const d1 = await g(U);
    assert.equal(d1.directives[0].id, id, 'the new directive heads its table'); assert.equal(d1.counts.lane['lane-new'], 1, 'its lane a chip');
    assert.equal(d1.counts.shown.directive, d0.counts.shown.directive + 1);
    assert.equal((await f.post('/api/directive/revoke', { project: 'kestrel', id })).status, 200);
    const d2 = await g(U);
    assert.equal(d2.directives[0].state, 'revoked'); assert.equal(d2.counts.group.ended, d1.counts.group.ended + 1, 'the Ended count');
    const cited = d2.directives.find(r => r.id === top.id).weight.cited ?? 0;
    record(S, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'lane-1', question: `per ${top.id}?`, choice: 'yes', why: 'w' } }, { views: false });
    assert.equal((await g(U)).directives.find(r => r.id === top.id).weight.cited, cited + 1, 'a decision that names it');
    fs.appendFileSync(path.join(f.pa.root, 'progress.md'), `- minor ${iso(Date.now())}: kept to ${top.id}\n`);
    assert.equal((await g(U)).directives.find(r => r.id === top.id).weight.cited, cited + 2, 'a ledger line that names it');
  } finally { await f.done(); }
});
