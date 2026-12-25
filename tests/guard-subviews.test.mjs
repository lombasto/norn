// META-UX-BUILD S2: ONE sub-view pattern for a dense tab (engine/dash/subviews.mjs) - a summary row of at most 4 numbers, a row of
// 3-4 sub-views, each loading its own capped part on demand, the chosen one in the URL - applied to the Guard page (guardparts.mjs).
// Sandbox only: pure renders, the shared dash fixture (temp dirs, no real ~/.claude) and a private headless browser.
// reads: engine/dash/routes/slop.mjs
// reads: engine/lib/slop/measure.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { SUB_CAP, capList, pickSub, subviewPage } from '../engine/dash/subviews.mjs';
import { GUARD_SUBS, guardSummary, guardPart, guardHead, HEAD_WHY, BATCH_ROWS, structureOf } from '../engine/dash/guardparts.mjs';
import { renderTab, loadTab, loadParts, partsKey } from '../engine/dash/ui.mjs';
import { goAttrs } from '../engine/dash/cells.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { crossings, crossingsAsync } from '../engine/lib/advisory.mjs';
import { slopHist, histFile } from '../engine/lib/slophist.mjs';

process.env.TZ = 'UTC';   // the page prints the reader's own days (cells.mjs fmtDate): pin the zone these expectations are written in

const n = k => Array.from({ length: k }, (_, i) => i);
// CI-49200816969: the 390 px rows went red once on the Windows runner only (457) and never here, so over 390 the row names its widest
// boxes in the test log before the assert fails. Page side: null when it fits, else one JSON line (at most 1500 chars); it never throws
const WIDE_EXPR = `(() => { try { const W = 390, de = document.documentElement; if (de.scrollWidth <= W) return null;
  const wide = [...document.body.querySelectorAll('*')].map(e => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.right > W || e.scrollWidth > e.clientWidth).sort((a, b) => b[1].right - a[1].right).slice(0, 8)
    .map(([e, r]) => { const cs = getComputedStyle(e); return { tag: e.tagName.toLowerCase(), id: e.id, cls: String(e.className?.baseVal ?? e.className ?? '').slice(0, 40), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), pos: cs.position, ws: cs.whiteSpace, text: (e.textContent || '').trim().slice(0, 30) }; });
  return JSON.stringify({ scrollWidth: de.scrollWidth, innerWidth, ready: document.readyState, fonts: document.fonts.status, loading: !!document.querySelector('#slop-sub-loading'), sub: document.querySelector('#slop-subs [aria-pressed=true]')?.dataset.sub ?? null, wide }).slice(0, 1500);
} catch (e) { return JSON.stringify({ error: 'wide read threw: ' + e }); } })()`;
// the read failing (no answer in time) is said in the log too; the caller's assert runs after it either way, so a failed read is never a pass
const sayWide = async (pg, t) => { const line = await pg.ev(WIDE_EXPR).catch(e => JSON.stringify({ error: `wide read failed: ${e.message}` }).slice(0, 1500)); if (line) t.diagnostic(`wide page: ${line}`); };
/** a Guard view as guardOf builds it: 100 rows, 12 of them rules rows */
function bigGuard() {
  const rows = n(100).map(i => ({ id: `A-${i}`, type: i < 12 ? 'rules' : 'instructions', severity: i < 30 ? 'medium' : 'low', new: i < 3, why: `why ${i}`, surface: 's',
    places: [{ file: 'C:/r/CLAUDE.md', line: i + 1 }], go: { tab: 'context' } }));
  const types = [['code', 'code', 'agents', 0], ['instructions', 'instruction files', 'instructions', 88], ['rules', 'rules', 'instructions', 12]]
    .map(([type, label, tab, open]) => ({ type, label, tab, open, warn: 0, new: 0 }));
  return { project: 'kestrel', rows, types, total: 100, new: 3, pending: false, slop: true, voice: { popups: 'off', daily_cap: 3 }, errors: [],
    ledger: { prose: 7, repeated: 1, enforced: 2, retired: 0 }, trend: { days: ['2026-11-13', '2026-11-14'], series: [{ key: 'rules', label: 'rules', points: [{ x: '2026-11-13', y: 1 }, { x: '2026-11-14', y: 12 }] }] } };
}

test('the shared pattern: the view switch on the page title line (aria-pressed buttons, no tablist), at most 4 numbers, 3-4 sub-views, its part or a loading line; lists capped with their count', () => {
  const views = [['a', 'Alpha', 3], ['b', 'Beta', null], ['c', 'Gamma', 9]];
  const html = subviewPage('kx', { title: 'Kx', lead: '<p id="kx-lead"></p>', numbers: [{ n: 3, label: 'open' }, { n: 1, label: 'new', cls: 'warn' }], views, active: 'c', body: '<ol id="kx-list"></ol>' });
  assert.match(html, /^<div class="phead pagehead" id="kx-head"><h2 class="ptitle">Kx<\/h2><div class="subnav" id="kx-subs" role="group" aria-label="Kx views">/, 'the switch sits in the page header, on the title line');
  assert.ok(!/role="tab/.test(html), 'buttons with aria-pressed, not a tablist (A-10)');
  assert.ok(html.indexOf('id="kx-head"') < html.indexOf('id="kx-lead"') && html.indexOf('id="kx-lead"') < html.indexOf('id="kx-sum"'), 'the header first, then the lead, then the numbers');
  assert.match(html, /id="kx-sum"/);
  assert.equal((html.match(/class="subnum/g) || []).length, 2);
  assert.match(html, /id="kx-sub-c"[^>]*data-act="sub" data-sub="c"[^>]*aria-pressed="true"/);
  assert.match(html, /id="kx-sub-a"[^>]*aria-pressed="false"[^>]*>Alpha <span class="mute">3<\/span>/);
  assert.ok(html.indexOf('id="kx-subs"') < html.indexOf('id="kx-list"'), 'the sub-view row sits above the part');
  assert.match(subviewPage('kx', { numbers: [], views, active: 'a', loading: true }), /id="kx-sub-loading"/);
  assert.throws(() => subviewPage('kx', { numbers: n(5).map(i => ({ n: i, label: 'x' })), views, active: 'a' }), /at most 4 numbers/);
  assert.throws(() => subviewPage('kx', { numbers: [], views: [...views, ['d', 'D'], ['e', 'E']], active: 'a' }), /3-4 sub-views/);
  assert.equal(pickSub(views, 'b'), 'b'); assert.equal(pickSub(views, 'nope'), 'a'); assert.equal(pickSub(views, null), 'a');
  assert.deepEqual(capList(n(100)), { rows: n(SUB_CAP), n: 100 }); assert.equal(SUB_CAP, 40);
  assert.deepEqual(capList(n(100), 80).rows.length, 80);
});

test('the Guard parts: the summary has no list (counts + the top row for his line); each sub-view is one capped part', () => {
  const g = bigGuard(), s = guardSummary(g);
  assert.equal(s.rows, undefined); assert.equal(s.trend, undefined); assert.equal(s.types, undefined);
  assert.deepEqual([s.total, s.new, s.warn, s.ledger.prose], [100, 3, 30, 7]);
  assert.deepEqual(s.counts, { fix: 100, types: 2, rules: 12, age: null });
  assert.equal(s.top.length, 1); assert.equal(s.top[0].id, 'A-0');
  assert.equal(s.labels.rules, 'rules');
  assert.equal(typeof s.sig, 'string');
  assert.notEqual(guardSummary({ ...g, rows: g.rows.map((r, i) => (i ? r : { ...r, new: false })) }).sig, s.sig, 'a row turning old changes the sig');
  assert.deepEqual(GUARD_SUBS.map(x => x[0]), ['fix', 'types', 'rules', 'age']);
  // META-UX-BUILD S5: To fix = batches (check + kind of fix), each with its first BATCH_ROWS rows; one open batch has every row up to the limit
  const fix = guardPart(g, 'fix').fix; assert.deepEqual([fix.nb, fix.n, fix.batches.length], [2, 100, 2]);
  assert.ok(fix.batches.every(b => b.rows.length === BATCH_ROWS), 'a closed batch: its first rows');
  const open = guardPart(g, 'fix', 80, 'instructions|drafts').fix;
  assert.equal(open.open, 'instructions|drafts'); assert.equal(open.batches.find(b => b.key === 'instructions|drafts').rows.length, 80);
  const rules = guardPart(g, 'rules').rules; assert.equal(rules.n, 12); assert.ok(rules.rows.every(r => r.type === 'rules')); assert.equal(rules.ledger.prose, 7);
  assert.equal(guardPart(g, 'types').types.rows.length, 3);
  assert.equal(guardPart(g, 'age').age.trend.series.length, 1);
  assert.throws(() => guardPart(g, 'nope'), e => e.status === 400);
});

test('loadTab(slop): only the summary first; a part of this view already fetched paints at once; loadParts asks for the one sub-view', async () => {
  const g = bigGuard(), s = guardSummary(g), got = [];
  const d = await loadTab('slop', 'kestrel', async u => { got.push(u); return s; }, { sub: 'rules' });
  assert.deepEqual(got, ['/api/guard?project=kestrel&part=summary']);
  assert.deepEqual([d.sub, d.parts_loading, d.limit], ['rules', true, SUB_CAP]);
  const asked = [];
  const part = await loadParts('slop', 'kestrel', d, async u => { asked.push(u); return guardPart(g, new URL(u, 'http://x').searchParams.get('part')); });
  assert.deepEqual(asked, [`/api/guard?project=kestrel&part=rules&limit=${SUB_CAP}`]);
  const d2 = await loadTab('slop', 'kestrel', async () => s, { sub: 'rules', parts: { slop: { key: partsKey('slop', 'kestrel', d), data: part } } });
  assert.equal(d2.parts_loading, false); assert.equal(d2.rules.n, 12);
  const d3 = await loadTab('slop', 'kestrel', async () => s, { sub: 'fix', parts: { slop: { key: partsKey('slop', 'kestrel', d), data: part } } });
  assert.equal(d3.parts_loading, true, 'another sub-view = another part');
  assert.equal((await loadTab('slop', 'kestrel', async () => s, {})).sub, 'fix', 'no sub in the URL = the first sub-view');
  assert.equal((await loadTab('slop', 'kestrel', async () => s, { kind: 'ready' })).kind, 'ready', 'the To fix chip (&kind=) rides into the page');
});

test('the Slop page: no banner, no counter row, no footer - 4 sub-views, then the list; the lead holds only what is acted on', () => {
  const g = bigGuard(), s = guardSummary(g), base = { ...s, limit: SUB_CAP };
  const view = sub => renderTab('slop', { ...base, sub, ...guardPart(g, sub), parts_loading: false }, { project: 'kestrel' });
  const fix = view('fix');
  for (const id of ['slop-subs', 'slop-rows', 'slop-A-0']) assert.ok(fix.includes(`id="${id}"`), id);
  for (const id of ['slop-orc', 'slop-line', 'slop-sum', 'slop-about', 'slop-menu', 'slop-plain', 'slop-fixhead']) assert.ok(!fix.includes(`id="${id}"`), `${id} is gone`);
  assert.equal((fix.match(/class="subnum/g) || []).length, 0, 'no counter row');
  assert.ok(!/SloppaChoppa|data-act="orc-/.test(fix), 'no banner, no More menu');
  assert.equal((fix.match(/data-act="sub"/g) || []).length, 4);
  assert.match(fix, /data-act="slop-batch" data-batch="instructions\|drafts">all 88</, 'a batch shows its first rows; "all n" opens it');
  assert.match(renderTab('slop', { ...base, sub: 'fix', ...guardPart(g, 'fix', SUB_CAP, 'instructions|drafts'), parts_loading: false }, {}), /showing 40 of 88[^]*data-act="sub-more"/);
  assert.match(view('types'), /id="slop-types"/);
  assert.match(view('rules'), /id="slop-ledger"[^]*id="slop-rule-rows"[^]*id="slop-A-11"/);
  const age = view('age');
  assert.match(age, /id="slop-trend"/);
  assert.match(age, /<details class="lhelp" id="slop-trend-help"><summary aria-label="About this chart">\?<\/summary><div class="small">[^<]*not the open count over time/, 'the By age note is a ? popover');
  assert.match(renderTab('slop', { ...base, sub: 'rules', parts_loading: true }, {}), /id="slop-sub-loading"/);
});

// RM-42 S2: series.json days as the daily writes them (lib/slop/measure.mjs structurePoint), one with no structure (an older day)
const structDays = () => ({ '2026-11-15': { loc: {} }, '2026-11-16': { loc: {}, structure: { sha: 'a', functions: 6387, over: { complexity: 200, lines: 30, depth: 20, params: 9 }, over_any: 222, excess: 6350, files_over: [{ file: 'engine/norn.mjs', lines: 2337 }], tests_per_code: 1.05 } },
  '2026-12-06': { loc: {}, structure: { sha: 'b', functions: 16974, over: { complexity: 443, lines: 49, depth: 35, params: 14 }, over_any: 488, excess: 11268, files_over: [{ file: 'engine/dash/routes/runs.mjs', lines: 1681 }], tests_per_code: 1.14 } } });

test('RM-42 S2 row 5: Slop > By age carries the structure series as one chart beside the age chart; the page keeps its four views', () => {
  const S = structureOf(structDays());
  assert.deepEqual(S.days, ['2026-11-16', '2026-12-06'], 'only the days with a structure point');
  assert.deepEqual(S.series.map(s => [s.key, s.points.map(p => p.y)]), [['st-over_any', [222, 488]], ['st-complexity', [200, 443]], ['st-lines', [30, 49]], ['st-depth', [20, 35]], ['st-params', [9, 14]]]);
  assert.equal(structureOf({ '2026-11-15': { loc: {} } }), null, 'no point yet');
  const zero = { functions: 0, over: { complexity: 0, lines: 0, depth: 0, params: 0 }, over_any: 0, excess: 0, files_over: [], tests_per_code: 1.47 };
  assert.equal(structureOf({ ...structDays(), '2026-11-14': { structure: zero } }).days[0], '2026-11-16', 'a day that measured no function is no point of the line');
  const none = structureOf({ '2026-11-15': { structure: zero }, '2026-11-16': { loc: { totals: { code: 70896, tests: 104187 } }, structure: null } });
  const page = renderTab('slop', { ...guardSummary(bigGuard()), limit: SUB_CAP, sub: 'age', age: { trend: bigGuard().trend, structure: none }, parts_loading: false }, {});
  assert.match(page, /id="slop-structure-card">[^]*<p class="small mute">Not measured: this counts the functions of JavaScript code files, and this project has none\. Test lines per code line on 2026-11-16: 1\.47 \(non-blank lines\)\.<\/p>/, 'the Tests page counts every line: 1.50 of the same commit');
  assert.doesNotMatch(page, /id="slop-structure"|id="slop-structure-now"|No point yet/);
  const g = { ...bigGuard(), structure: S }, s = guardSummary(g);
  assert.equal(s.structure, undefined, 'the summary carries no series');
  assert.equal(guardPart(g, 'age').age.structure, S);
  const html = renderTab('slop', { ...s, limit: SUB_CAP, sub: 'age', ...guardPart(g, 'age'), parts_loading: false }, { project: 'kestrel' });
  assert.ok(html.indexOf('id="slop-trend"') < html.indexOf('id="slop-structure"'), 'the age chart, then the structure chart');
  assert.match(html, /id="slop-structure-now">2026-12-06: 488 of 16,974 functions over a cap · summed excess 11,268 · files over 1,500 code lines: <span class="mono">routes\/runs\.mjs<\/span> 1,681 · test lines per code line 1\.14 \(non-blank lines\)</);
  assert.match(html, /id="slop-structure-help"/);
  assert.equal((html.match(/data-act="sub"/g) || []).length, 4, 'four views, no fifth');
  assert.match(renderTab('slop', { ...s, limit: SUB_CAP, sub: 'age', age: { trend: g.trend, structure: null }, parts_loading: false }, {}), /id="slop-structure-card">[^]*No point yet/);
  assert.match(renderTab('slop', { ...s, limit: SUB_CAP, sub: 'age', age: { trend: g.trend, structure: { error: 'Unexpected token' } }, parts_loading: false }, {}), /could not be read: Unexpected token/);
});

// CI-48418615902: the state the 390 px row read across. A summary whose sig moved after the By age paint (the instruction scan landing
// flips `pending`) keys a new part: the stream render paints the loading mark, #slop-structure and its now line both gone, until it lands
test('RM-42 S2 row 5: a summary that changes after the By age paint repaints the loading mark, the structure chart and its now line gone together', async () => {
  const g = { ...bigGuard(), structure: structureOf(structDays()) }, s0 = guardSummary({ ...g, pending: true }), s1 = guardSummary(g);
  assert.notEqual(s0.sig, s1.sig, 'the scan landing moves the sig');
  const d0 = await loadTab('slop', 'kestrel', async () => s0, { sub: 'age' }), part = guardPart(g, 'age');
  const parts = { slop: { key: partsKey('slop', 'kestrel', d0), data: part } };
  assert.match(renderTab('slop', await loadTab('slop', 'kestrel', async () => s0, { sub: 'age', parts }), {}), /id="slop-structure"[^]*id="slop-structure-now"/, 'the first paint: both');
  const d1 = await loadTab('slop', 'kestrel', async () => s1, { sub: 'age', parts }), html = renderTab('slop', d1, {});
  assert.equal(d1.parts_loading, true);
  assert.match(html, /id="slop-sub-loading"/);
  assert.doesNotMatch(html, /id="slop-structure/);
});

test('RM-42 S2 row 5: at 390 px Slop > By age shows the structure chart and nothing scrolls sideways', { skip: skipWhy, timeout: 180000 }, async t => {
  const f = await fixture(); let pg;
  try {
    fs.mkdirSync(path.join(f.pa.state, 'slop'), { recursive: true });
    fs.writeFileSync(path.join(f.pa.state, 'slop', 'series.json'), JSON.stringify({ days: structDays() }));
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=slop&sub=age`);
    // one evaluation reads the chart, its now line and the width on the same paint: a stream render after the first paint (the
    // instruction scan landing moves the summary's sig, the row above) repaints the loading mark between two reads (CI-48418615902)
    const seen = JSON.parse(await pg.until(`document.querySelector('#slop-structure') && document.querySelector('#slop-structure-now') && JSON.stringify({ now: document.querySelector('#slop-structure-now').textContent, w: document.documentElement.scrollWidth })`, 60000));
    assert.match(seen.now, /488 of 16,974 functions over a cap/);
    await sayWide(pg, t);
    assert.equal(seen.w, 390, 'no sideways scroll on a phone');
  } finally { await pg?.close(); await f.done(); }
});

test('the Slop lead: the errors line, one primary action (Fix all), the sent line, the fixer cards', () => {
  const g = bigGuard(), s = guardSummary(g), base = { ...s, limit: SUB_CAP, offer: 3, fixable: 3, errors: ['tests: broke'], sent: [{ id: 'DEC-1', directive: 'DIR-1', open: 2, fixer: { at: 'queued', run: 'RUN-1' } }] };
  const fix = renderTab('slop', { ...base, sub: 'fix', ...guardPart(g, 'fix'), parts_loading: false }, { project: 'kestrel' });
  const lead = fix.slice(fix.indexOf('id="slop-head"'), fix.indexOf('id="slop-rows"'));
  assert.match(lead, /id="slop-errors">tests: broke</);
  assert.equal((lead.match(/class="primary"/g) || []).length, 1, 'one primary action');
  assert.match(lead, /<button class="primary" data-act="fixall-open" id="slop-fixall">Fix all \(3\)<\/button>/);
  assert.match(lead, /id="slop-sent">[^]*fixer RUN-1 queued/);
  assert.ok(lead.indexOf('id="slop-errors"') < lead.indexOf('id="slop-fixall"') && lead.indexOf('id="slop-fixall"') < lead.indexOf('id="slop-sent"'));
});

test('To fix: the Open / Ready chips (&kind=ready filters what the part holds) and plain section heads', () => {
  const g = bigGuard(), s = guardSummary(g), base = { ...s, limit: SUB_CAP, total: 100, kinds: { ...s.kinds, ready: 0 } };
  const fix = renderTab('slop', { ...base, sub: 'fix', ...guardPart(g, 'fix'), parts_loading: false }, {});
  assert.match(fix, /class="fchips slop-show"[^]*data-act="slop-kind" data-kind="" aria-pressed="true">Open <b>100<\/b>[^]*data-act="slop-kind" data-kind="ready" aria-pressed="false">Ready <b>0<\/b>/);
  assert.match(fix, /id="slop-drafts" data-kind="drafts"><h2>To draft <span class="mute small">\d+<\/span><\/h2>/, 'just the kind and its count');
  const ready = renderTab('slop', { ...base, sub: 'fix', kind: 'ready', ...guardPart(g, 'fix'), parts_loading: false }, {});
  assert.ok(!ready.includes('id="slop-drafts"') && !ready.includes('id="slop-count"'), 'Ready shows only the ready kind');
  assert.match(ready, /data-kind="ready" aria-pressed="true"/);
  assert.match(ready, /nothing ready/);
});

test('&finding=<id>: To fix, unfiltered, its batch open with the row kept past the cap, highlighted; a closed id says so', async () => {
  const g = bigGuard(), s = guardSummary(g), base = { ...s, limit: SUB_CAP };
  assert.equal(goAttrs({ tab: 'slop', sub: 'fix', finding: 'A-70' }), 'data-go="slop" data-gosub="fix" data-gofinding="A-70"', 'a link carries the row it opens');
  const d = await loadTab('slop', 'kestrel', async () => s, { sub: 'rules', kind: 'ready', finding: 'A-70' });
  assert.deepEqual([d.sub, d.kind, d.finding], ['fix', null, 'A-70'], 'the link opens To fix with no chip filter');
  const asked = []; await loadParts('slop', 'kestrel', d, async u => { asked.push(u); return {}; });
  assert.deepEqual(asked, [`/api/guard?project=kestrel&part=fix&limit=${SUB_CAP}&finding=A-70`]);
  assert.notEqual(partsKey('slop', 'kestrel', d), partsKey('slop', 'kestrel', { ...d, finding: null }), 'another finding = another part');
  const fix = guardPart(g, 'fix', SUB_CAP, null, 'A-70').fix, b = fix.batches.find(x => x.key === fix.open);
  assert.deepEqual([fix.found, b.rows.length, b.rows.at(-1).id], [true, SUB_CAP + 1, 'A-70'], 'its batch opens; the row rides past the cap');
  const html = renderTab('slop', { ...base, sub: 'fix', finding: 'A-70', fix, parts_loading: false }, {});
  assert.match(html, /<li class="grow hit" id="slop-A-70" aria-current="true">/);
  assert.equal((html.match(/class="grow hit"/g) || []).length, 1, 'one row highlighted');
  const gone = guardPart(g, 'fix', SUB_CAP, null, 'A-999').fix;
  assert.equal(gone.found, false);
  assert.match(renderTab('slop', { ...base, sub: 'fix', fix: gone, parts_loading: false }, {}), /id="slop-gone">[^]*A-999 is not open any more/);
});

test('Per type: the closed store (lib/slophist.mjs) adds closed and 7-day counts per bar, the types that never caught anything and the fastest growing', () => {
  const g = bigGuard(), s = guardSummary(g), base = { ...s, limit: SUB_CAP };
  const hist = { since: '2026-11-01T00:00:00.000Z', types: { instructions: { closed: 5, opened7: 9, closed7: 2, net7: 7 }, rules: { closed: 1, opened7: 0, closed7: 1, net7: -1 } } };
  const html = renderTab('slop', { ...base, sub: 'types', types: { ...guardPart(g, 'types').types, hist }, parts_loading: false }, {});
  assert.match(html, /id="slop-type-sum">Nothing caught since 2026-11-01: code\. Growing fastest \(7 days, opened minus closed\): instruction files \+7\.<\/p>/);
  assert.match(html, /5 closed · 7 days: \+9 \/ -2/);
  assert.match(renderTab('slop', { ...base, sub: 'types', ...guardPart(g, 'types'), parts_loading: false }, {}), /id="slop-type-sum">Closed findings are counted from the next full scan/, 'no store yet: one line says so');
  assert.equal(guardPart({ ...g, hist }, 'types').types.hist, hist, 'the part carries it');
  process.env.TZ = 'America/Chicago';
  try { assert.match(renderTab('slop', { ...base, sub: 'types', types: { ...guardPart(g, 'types').types, hist: { ...hist, since: '2026-11-21T03:39:28Z' } }, parts_loading: false }, {}), /Nothing caught since 2026-11-20: code/, 'the store began at 21:39 of the reader\'s 20 November'); }
  finally { process.env.TZ = 'UTC'; }
  const refused = { ...g, hist, rows: [...g.rows, { id: 'R-1', type: 'code', severity: 'medium' }, { id: 'R-2', type: 'code', severity: 'medium' }] };
  assert.match(renderTab('slop', { ...base, sub: 'types', ...guardPart(refused, 'types'), parts_loading: false }, {}), /0 closed · 7 days: \+0 \/ -0 \(2 refused calls not counted\)</, 'a refused call is open, and never counted as opened or closed');
});

test('GET /api/guard?part=: the summary + one part; header = the rows the header and the chips on other tabs read', { timeout: 180000 }, async () => {
  const f = await fixture();
  try {
    let s = (await f.get('/api/guard?project=kestrel&part=summary')).data;
    for (let i = 0; s.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); s = (await f.get('/api/guard?project=kestrel&part=summary')).data; }
    assert.equal(s.rows, undefined); assert.ok(Number.isInteger(s.total) && s.counts && s.sig);
    const fix = (await f.get('/api/guard?project=kestrel&part=fix&limit=2')).data.fix;
    assert.ok(fix.batches.length <= 2 && fix.n === s.total && Number.isInteger(fix.nb), JSON.stringify(fix).slice(0, 200));
    assert.equal((await f.get('/api/guard?project=kestrel&part=nope')).status, 400);
    // guard-speed S2b: no full view - an answer without a part is refused like an unknown part, naming the parts
    const none = await f.get('/api/guard?project=kestrel');
    assert.equal(none.status, 400); assert.match(none.data.error, /summary, header, or one of fix, types, rules, age, sheet/);
    const h =(await f.get('/api/guard?project=kestrel&part=header')).data;
    assert.deepEqual([h.total, h.slop, h.pending, h.rows.length > 0], [s.total, true, false, true], 'the counts the header reads, beside its rows');
  } finally { await f.done(); }
});

// guard-speed S2: the header part keeps what the header, Runs and Settings read of a row and nothing else
test('guardHead: no hint / tighten row; each row only the fields its readers use, the why cut; go and first_seen on the top and warn rows', () => {
  const long = 'w'.repeat(400), row = (id, severity, x = {}) => ({ id, type: 'code', severity, new: true, first_seen: '2026-12-01T00:00:00Z', why: long, go: { tab: 'slop', jump: 'slop-' + id },
    quote: 'q'.repeat(300), source: 's', places: [{ file: 'a.mjs', line: 1 }], action: 'rate it', rate: { fp: id }, ...x });
  const g = { project: 'kestrel', pending: false, slop: true, voice: { popups: 'on', daily_cap: 3 }, total: 5,
    rows: [row('V-1', 'low', { run: 'RUN-1' }), row('S-1', 'high', { run: 'RUN-2' }), row('M-x', 'medium', { type: 'models', cls: 'chores' }), row('V-2', 'low'), row('H-1', 'low'), row('T-S-1', 'low', { patch: '@@' })] };
  const h = guardHead(g);
  assert.deepEqual([h.project, h.pending, h.slop, h.voice, h.total], ['kestrel', false, true, g.voice, 5]);
  assert.deepEqual(h.rows.map(r => r.id), ['V-1', 'S-1', 'M-x', 'V-2'], 'the hints and the tightening candidates stay on Slop');
  assert.deepEqual(Object.keys(h.rows[0]).sort(), ['first_seen', 'go', 'id', 'new', 'run', 'severity', 'type', 'why'], 'the top row: his best action');
  assert.deepEqual(Object.keys(h.rows[2]).sort(), ['cls', 'first_seen', 'go', 'id', 'new', 'severity', 'type', 'why'], 'a warn row: the badge, a pop-up; a class: the Settings chip');
  assert.deepEqual(Object.keys(h.rows[3]).sort(), ['id', 'new', 'severity', 'type', 'why'], 'a low row past the top: its chip and its count');
  assert.ok(h.rows.every(r => r.why.length === HEAD_WHY && r.why.endsWith('…')));
});

// RM-18 S1 moved `const nav` into paintNav() and left render()'s scroll-into-view on the bare name: the FIRST visit to each tab threw
// "Refresh failed: nav is not defined" (S.navTab was already set, so a second click worked). Every nav tab, first visit, no error.
test('every page of the bar and the More sheet paints on its first visit: no "Refresh failed"', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([1280, 900]);
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes'`, 60000), 'lanes painted');
    const tabs = JSON.parse(await pg.ev(`JSON.stringify([...document.querySelectorAll('#tabs [data-tab], #more-sheet [data-tab]')].map(b => b.dataset.tab).filter(t => t !== 'lanes'))`));
    assert.ok(tabs.length >= 3, `nav tabs found: ${tabs}`);
    for (const t of tabs) {
      const was = await pg.ev(`document.body.dataset.tab`);
      if (was === t) continue;
      await pg.ev(`document.querySelector('#tabs [data-tab="${t}"], #more-sheet [data-tab="${t}"]').click()`);
      assert.ok(await pg.until(`document.body.dataset.tab !== '${was}' && (document.body.dataset.ready === document.body.dataset.tab || document.body.dataset.ready === 'error')`, 60000), `${t}: painted or failed`);
      assert.notEqual(await pg.ev(`document.body.dataset.ready`), 'error', `${t}: ${await pg.ev(`document.querySelector('#error').textContent`)}`);
      assert.equal(await pg.ev(`document.querySelector('#error').textContent`), '', `${t}: no error line`);
    }
  } finally { await pg.close(); await f.done(); }
});

test('the chosen sub-view lives in the URL: a shared link lands on it, a tap pushes it, Back returns, reload keeps it', { skip: skipWhy, timeout: 180000 }, async t => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });   // the phone, as the Instructions phone test
    const sel = () => pg.ev(`document.querySelector('#slop-subs [aria-pressed=true]')?.dataset.sub ?? null`);
    const painted = sub => pg.until(`document.querySelector('#slop-sub[data-sub=${sub}]') && !document.querySelector('#slop-sub-loading') && document.querySelector('#slop-subs [aria-pressed=true]')?.dataset.sub === '${sub}'`, 60000);
    await pg.go(`${f.url}/?project=kestrel&tab=slop&sub=rules`);
    assert.ok(await painted('rules'), 'a shared link lands on its sub-view');
    assert.equal(await sel(), 'rules');
    await pg.ev(`document.querySelector('#slop-sub-fix').click()`);
    assert.ok(await painted('fix'));
    assert.match(await pg.ev('location.search'), /[?&]sub=fix/);
    await pg.ev('history.back()');
    assert.ok(await painted('rules'), 'Back returns to the sub-view before');
    assert.match(await pg.ev('location.search'), /[?&]sub=rules/);
    await pg.go(`${f.url}/${await pg.ev('location.search')}`);
    assert.ok(await painted('rules'), 'reload keeps it');
    await sayWide(pg, t);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on a phone');
  } finally { await pg?.close(); await f.done(); }
});

// guard-speed S1 (RM-b-82): the Guard's logs are followed in memory (lib/slop/store.mjs), never re-read per answer - and never stale: an
// append, a bad line, a rewrite (bigger than before: only its head tells) and a removal are each in the very next answer
test('the Guard answer right after a write to its logs shows it: a check, an answer, a refusal, a rewrite, a removal', async () => {
  const f = await fixture(), S = f.pa.state, at = new Date().toISOString();
  const [chk, ans, ref] = [['slop', 'checks.jsonl'], ['slop', 'answers.jsonl'], ['scope', 'refusals.jsonl']].map(x => path.join(S, ...x));
  const add = (file, row) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, (typeof row === 'string' ? row : JSON.stringify(row)) + '\n'); };
  const refusal = target => JSON.stringify({ at, run: 'RUN-2', lane: 'render', tool: 'Edit', target, why: 'outside Scope (DIR-1)' });
  const ids = async () => (await f.get('/api/guard?project=kestrel&part=header')).data.rows.map(r => r.id);
  const m1 = async () => (await f.get('/api/guard?project=kestrel&part=rules')).data.rules.table.find(r => r.id === 'M1').handed;
  try {
    const was = new Set(await ids()), refused = async () => (await ids()).filter(x => x.startsWith('R-') && !was.has(x));
    add(chk, { branch: 'norn/b-1', base: 'a', head: 'h1', hash: 'x', at, voice_routed: true, asks: ['fp1'], findings: [{ rule: 'M1', fp: 'fp1', file: 'a.mjs', line: 1, msg: 'm', voice: true }] });
    assert.deepEqual(await m1(), { n: 1, fixed: 0, answered: 0, open: 1 }, 'a check appended: the rule row counts what it handed to an author');
    add(ans, { fp: 'fp1', rule: 'M1', branch: 'norn/b-1', why: 'right as it is', at });
    assert.deepEqual(await m1(), { n: 1, fixed: 0, answered: 1, open: 0 }, 'an answer appended');
    add(ref, '{ torn'); add(ref, refusal('a.mjs'));
    const one = await refused();
    assert.equal(one.length, 1, 'a refusal appended after a bad line: its row');
    fs.writeFileSync(ref, refusal('b.mjs') + '\n' + refusal('c.mjs') + '\n');
    const two = await refused();
    assert.equal(two.length, 2, 'rewritten: its two rows'); assert.ok(!two.includes(one[0]), 'the row of the line rewritten away goes');
    fs.rmSync(ref);
    assert.deepEqual(await refused(), [], 'removed: no refusal row');
  } finally { await f.done(); }
});

test('L-19: a corrupt seen.json or closed.json throws and is not written back; a missing one starts empty', async () => {
  const state = mkTmp('meta-l19-'), seen = path.join(state, 'advisory', 'seen.json'), closed = histFile(state);
  const list = [{ id: 'A-1', type: 'rules' }];
  assert.equal(crossings(state, list)[0].new, true, 'no store: the first sighting is new');
  assert.equal((await crossingsAsync(state, list))[0].new, true);
  fs.writeFileSync(seen, '{ torn');
  assert.throws(() => crossings(state, list), SyntaxError);
  await assert.rejects(crossingsAsync(state, list), SyntaxError);
  assert.equal(fs.readFileSync(seen, 'utf8'), '{ torn', 'the history is not overwritten');
  const rows = [{ id: 'A-1', type: 'rules' }];
  assert.ok(await slopHist(state, rows, { types: ['rules'] }), 'no store: it starts one');
  for (const bad of ['{ torn', '{"open":3}']) {
    fs.writeFileSync(closed, bad);
    await assert.rejects(slopHist(state, rows, { types: ['rules'] }), new RegExp('closed\.json|JSON'), bad);
    assert.equal(fs.readFileSync(closed, 'utf8'), bad, 'the closed history is not overwritten');
  }
});
