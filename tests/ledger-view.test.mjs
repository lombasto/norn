// LEDGER-UX R1: the Ledger tab parses each ledger line into an entry (kind, label, ts, headline + labelled sub-lines) and renders
// it through the one prose renderer (prose.mjs: record ids link, shas / `code` are recognised, everything is escaped), one chip per
// kind (UI redesign 2026-11-20). Synthetic lines only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLedgerLine, splitClauses, parseLedger, LEDGER_KINDS } from '../engine/dash/ledger.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { ledgerView, renderRecord } from '../engine/dash/pages/ledger.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
process.env.TZ = 'UTC';   // the dash prints local time (cells.mjs fmtTime): pin the zone these expectations are written in

test('the Ledger text goes through the prose renderer: ids are chips, code stays code, all escaped', () => {
  const html = renderTab('ledger', { file: 'L.md', ledger: ['- meta 2026-01-02T03:04Z: DEC-3 and DIR-4 ruled Q-5 for RUN-6; dispatched: `x<y>`'], total: 1, count: 100, offset: 0, more: false }, { project: 'demo', now: Date.parse('2026-01-02T05:00Z') });
  for (const id of ['DEC-3', 'DIR-4', 'Q-5', 'RUN-6']) assert.match(html, new RegExp(`data-rid="${id}"`), id);
  assert.match(html, /<code>x&lt;y&gt;<\/code>/);
  assert.match(html, /class="prose pinline"/, 'the headline and sub-lines are inline prose');
});

test('XSS: a hostile ledger line renders escaped in the Ledger tab', () => {
  const bad = '- meta 2026-01-02T03:04Z: <img src=x onerror=alert(1)> "q" \'s\'; dispatched: <script>alert(2)</script>; `</code><b>`';
  const d = { file: 'L.md', ledger: [bad, '<script>alert(3)</script>', '# <i>h</i>'], total: 3, count: 100, offset: 0, more: false };
  const html = renderTab('ledger', d, { project: 'demo', now: Date.parse('2026-01-02T05:00Z') });
  assert.ok(!/<img|<script|<i>/i.test(html), html); assert.match(html, /<code>&lt;\/code&gt;&lt;b&gt;<\/code>/);
  assert.match(html, /&lt;img src=x/); assert.match(html, /&lt;script&gt;alert\(3\)/);
});

test('the Ledger tab: newest first, one row per entry, time + kind chip, a filter chip per kind, search, show older', () => {
  const now = Date.parse('2026-01-02T05:00Z');
  const lines = ['# Ledger', '- meta 2026-01-01T22:20Z: older RUN-1 entry; rate 1 %/h', '- auto 2026-01-02T02:14Z: lane z HANDOFF', '- meta 2026-01-02T03:00Z minor: quiet'];
  const d = { file: 'L.md', ledger: lines, total: 120, count: 100, offset: 0, more: true };
  const html = renderTab('ledger', d, { project: 'demo', now });
  const rows = [...html.matchAll(/<tr id="led-(\d+)" data-state="([\w-]+)"/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(rows.map(r => r[1]), ['minor', 'auto', 'check-in', 'other'], 'newest first, kind in data-state');
  assert.match(html, />03:00</); assert.match(html, />02:14</); assert.match(html, />01-01 22:20</);
  assert.match(html, /<span class="chip [^"]*">check-in<\/span>/); assert.match(html, /<span class="chip [^"]*">auto<\/span>/);
  assert.match(html, /class="fchips"[^>]*aria-label="Kinds"/, 'the kinds are one filter-chip row');
  assert.match(html, /data-act="ledger-kind" data-show="check-in" aria-pressed="true">check-in <b>1<\/b>/);
  assert.match(html, /data-filter="ledger"/); assert.match(html, /data-rows="ledger"/); assert.doesNotMatch(html, /data-filter-state="ledger"/);
  assert.match(html, /data-act="ledger-more"/, 'more lines exist: a show-older button');
  assert.match(html, /class="ledsub"><b>rate<\/b>/);
  assert.match(html, /class="ph"><b>Ledger<\/b>/, 'a heading line renders through prose');
  const off = renderTab('ledger', d, { project: 'demo', now, ledgerView: { kinds: new Set(['auto']) } });
  assert.deepEqual([...off.matchAll(/data-state="([\w-]+)"/g)].map(m => m[1]), ['auto'], 'a chip turned off hides its kind');
  assert.equal(ledgerView.kinds.size, LEDGER_KINDS.length, 'every kind shows by default');
  const none = renderTab('ledger', { ...d, total: 4, more: false }, { project: 'demo', now });
  assert.ok(!none.includes('data-act="ledger-more"'));
});

// no-shim S3c (RM-38): a kind's chip and its filter chip say the kind's own name (`other` was shown as "notes")
test('the Ledger shows each kind by its own name', () => {
  const lines = ['- meta 2026-01-02T03:00Z: a check-in', '- meta 2026-01-02T03:01Z minor: quiet', '- auto 2026-01-02T03:02Z: x', '# a heading'];
  const html = renderTab('ledger', { file: 'L.md', ledger: lines, total: 4, count: 100, offset: 0, more: false }, { project: 'demo', now: Date.parse('2026-01-02T05:00Z') });
  for (const k of LEDGER_KINDS) assert.match(html, new RegExp(`data-act="ledger-kind" data-show="${k}" aria-pressed="true">${k} <b>`), `the ${k} filter chip says ${k}`);
  assert.match(html, /data-state="other"><td[^>]*>[^<]*<\/td><td class="ledk"><span class="chip [^"]*">other<\/span>/, 'the row chip says other');
  assert.doesNotMatch(html, />notes</, 'no second word for the kind');
});

test('parseLedger keeps the entry shapes (the Talk thread reads them too)', () => {
  const e = parseLedgerLine('- meta 2026-01-02T03:04Z minor: a; rate 1 %/h; records: none new');
  assert.equal(e.kind, 'minor'); assert.equal(e.headline, 'a'); assert.deepEqual(e.subs, [{ label: 'rate', text: '1 %/h' }, { label: 'records', text: 'none new' }]);
  assert.deepEqual(splitClauses('a (b; c); d'), ['a (b; c)', 'd']);
  assert.equal(parseLedger(['', '- auto 2026-01-02T03:04Z: x']).length, 1);
});

test('/api/ledger: default 100 lines, count + offset page older lines, total / more, no prose key (readable-text S7: GET /api/prose has them)', async () => {
  const f = await fixture();
  try {
    const all = (await f.get('/api/ledger')).data;
    assert.equal(all.ledger.length, 30); assert.equal(all.total, 30); assert.equal(all.more, false); assert.ok(!('prose' in all), 'the renderer\'s keys ride GET /api/prose only');
    const pg = (await f.get('/api/ledger?count=10&offset=5')).data;
    assert.deepEqual([pg.ledger[0], pg.ledger.at(-1)], ['p16', 'p25']); assert.equal(pg.more, true); assert.equal(pg.count, 10); assert.equal(pg.offset, 5);
    assert.equal((await f.get('/api/ledger?count=99999')).data.count, 2000, 'count is capped');
  } finally { await f.done(); }
});

// readable-text S6: the record drawer's history lines, conflicts and violations go through the inline renderer; its chips are idChip
test('readable-text S6: a record\'s history, conflicts and violations carry chips, paths and values; its id chips are the page\'s idChip', () => {
  const r = { id: 'DIR-4', kind: 'directive', state: 'active', by: 'owner', created: '2026-01-01T00:00:00Z', data: { text: 'do x', lane: 'gen' },
    history: [{ seq: 1, ts: '2026-01-01T00:00:00Z', ev: 'create', by: 'owner', data: { text: 'do x' } }, { seq: 2, ts: '2026-01-02T00:00:00Z', ev: 'edit', by: 'owner', data: { text: 'per DEC-3 keep docs/A.md' } }],
    weight: { cited: { total: 1, records: 1, runs: 0, notes: 0, ledger: 0 }, edits: 1, supersedes: ['DIR-1'], superseded_by: null, conflicts: [{ id: 'DIR-2', why: 'same words as DIR-2 (RUN-b-5)' }, { id: 'owner', why: 'overruled 2 d ago' }],
      age_days: 1, stood_days: 1, violations: [{ source: 'scope', run: 'RUN-b-6', at: null, why: 'wrote engine/x.mjs outside its scope' }], by: { runs: ['RUN-b-7'], lanes: ['gen'], records: ['DEC-5'], notes: [] } } };
  const h = renderRecord(r, { project: 'demo' }, { now: Date.parse('2026-01-03T00:00:00Z'), prose: { demo: { lanes: ['gen'], homes: [], repo: null } } });
  assert.match(h, /edit by owner: <span class="prose pinline">per <a class="rid r-dec" href="#" data-rid="DEC-3" data-project="demo">DEC-3<\/a> keep <span class="ppath" data-path="docs\/A.md"/, 'a history line');
  assert.match(h, /<li><a class="rid r-dir" href="#" data-rid="DIR-2" data-project="demo">DIR-2<\/a>: <span class="prose pinline">same words as <a class="rid r-dir"[^>]*>DIR-2<\/a> <span class="pnb">\(<a class="rid r-run"[^>]*data-rid="RUN-b-5"/, 'a conflict');   // "(" holds the chip after it (R3b)
  assert.match(h, /<li>owner: <span class="prose pinline">overruled <span class="pv">2/, 'a conflict that is no record: its name as it was');
  assert.match(h, /<li>scope <a class="rid r-run" href="#" data-rid="RUN-b-6" data-project="demo">RUN-b-6<\/a>: <span class="prose pinline">wrote <span class="ppath" data-path="engine\/x.mjs"/, 'a violation');
  for (const id of ['DIR-1', 'RUN-b-7', 'L:gen', 'DEC-5']) assert.match(h, new RegExp(`<a class="rid r-[a-z]+" href="#" data-rid="${id}" data-project="demo">${id}</a>`), id);
});

// readable-text S7: one source for the renderer's keys - the Records rows, the record drawer and the Ledger lines read ctx.prose (GET
// /api/prose: lanes, homes, repo); a prose key on the answer is read by none of them
test('readable-text S7: Records, the record drawer and the Ledger read the page\'s keys (ctx.prose), not a key of the answer', () => {
  const KEYS = { lanes: ['ci-fix'], homes: ['b'], repo: 'acme/norn' }, now = Date.parse('2026-01-03T00:00:00Z'), text = 'b/ci-fix landed PR #5 for ci-fix';
  const r = { id: 'DIR-4', kind: 'directive', state: 'active', by: 'owner', created: '2026-01-01T00:00:00Z', title: text, data: { text }, history: [] };   // a row (title) and the drawer's record (data) in one
  const rec = { project: 'demo', directives: [r], decisions: [], size: 40, counts: { kind: { directive: 1, decision: 0 }, group: { force: 1, ended: 0 }, lane: {}, shown: { directive: 1, decision: 0 } } }, led = { file: 'L.md', ledger: [`- meta 2026-01-02T03:04Z: ${text}; next: ci-fix again`], total: 1, count: 100, offset: 0, more: false };
  const marks = h => [/data-rid="L:b\/ci-fix"/.test(h), /href="https:\/\/github\.com\/acme\/norn\/pull\/5"/.test(h), /data-rid="L:ci-fix"/.test(h)];
  for (const [name, h] of [['a Records row', renderTab('records', rec, { project: 'demo', now, prose: { demo: KEYS } })], ['the drawer', renderRecord(r, rec, { now, prose: { demo: KEYS } })],
    ['a Ledger line', renderTab('ledger', led, { project: 'demo', now, prose: { demo: KEYS } })]]) assert.deepEqual(marks(h), [true, true, true], `${name}: the other home's lane, the PR link and the lane, from ctx.prose`);
  for (const [name, h] of [['a Records row', renderTab('records', { ...rec, prose: KEYS }, { project: 'demo', now })], ['the drawer', renderRecord(r, { ...rec, prose: KEYS }, { now })],
    ['a Ledger line', renderTab('ledger', { ...led, prose: KEYS }, { project: 'demo', now })]]) assert.deepEqual(marks(h), [false, false, false], `${name}: an answer's prose key is not read`);
});
