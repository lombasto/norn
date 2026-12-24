// META-TEND P6: the Guard overview is a query over the advisory records (it owns no data): one row per open finding of every phase
// and of SloppaChoppa, typed, ranked, each linking to the tab that fixes it; counts per type, the trend, the rule ledger summary.
import test from 'node:test';
import assert from 'node:assert/strict';
import { advisory, placeOf } from '../engine/lib/advisory.mjs';
import { guardRows, guardView, rankRows, GUARD_TYPES, openRefusals } from '../engine/lib/guardview.mjs';
import { orcLine, bestAction } from '../engine/dash/norn/orc.mjs';
import { stepHist, histTypes } from '../engine/lib/slophist.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { fixResultCard } from '../engine/dash/pages/slop.mjs';
import { auditCard } from '../engine/dash/cards.mjs';
import { TESTS_SUBS } from '../engine/dash/testparts.mjs';

process.env.TZ = 'UTC';   // the trend counts by this PC's days (clock.mjs): pin the zone these expectations are written in

const adv = (o) => advisory({ source: 'test', fix: { tier: 'flag', kind: 'drafts', action: 'look' }, why: 'a finding', surface: 'x', severity: 'medium', ...o });

test('guardRows: every phase and SloppaChoppa typed, each with the tab that fixes it', () => {
  const ins = {
    rows: [{ id: 'r-claude', path: 'C:/p/CLAUDE.md' }, { id: 'r-mem', path: 'C:/m/MEMORY.md' }],
    findings: [adv({ check: 14, key: 'emphasis', places: [placeOf('C:/p/CLAUDE.md', 7)] }), adv({ check: 1, key: 'mem-big', places: [placeOf('C:/m/MEMORY.md')], severity: 'high' }),
      adv({ check: 13, key: 'pointer', places: [placeOf('C:\\p\\docs\\SPEC.md', 3)], severity: 'low' })],
    rules: { advisories: [adv({ phase: 'P3', check: '5.0-3', key: 'rule-drift-claim', places: [placeOf('C:/p/CLAUDE.md', 9)] })] },
  };
  const rows = guardRows({ ins, docs: [{ i: 2, path: 'C:/p/docs/SPEC.md' }],
    tests: { advisories: { list: [adv({ phase: 'TESTS', key: 'tests-copy-paste', places: [placeOf('tests/a.test.mjs')], severity: 'low' })] } },
    advice: { cards: [{ key: 'k1', id: 'chores', severity: 'medium', title: 'Chores on a top model', fix: 'set it to sonnet', source: { ref: 'opus-5-5' } }, { key: 'k2', id: 'docs', severity: 'low', title: 'gone', decided: true }] },
    holds: [{ branch: 'feat/x', run: 'RUN-9', blocks: [{ rule: 'K2', file: 'a.mjs', line: 4, msg: 'empty catch', fp: 'f00' }] }] });
  const by = Object.fromEntries(rows.map(r => [r.type + ':' + (r.places[0]?.file ?? r.surface), r]));
  assert.deepEqual(rows.map(r => r.type).sort(), ['code', 'docs', 'instructions', 'memory', 'models', 'rules', 'tests']);
  assert.deepEqual(by['instructions:C:/p/CLAUDE.md'].go, { tab: 'docs', ins: 'r-claude', line: 7 });   // META-UX-BUILD S4: a file is read and fixed in the Docs reader
  assert.deepEqual(by['memory:C:/m/MEMORY.md'].go, { tab: 'docs', ins: 'r-mem' });
  assert.deepEqual(by['docs:C:\\p\\docs\\SPEC.md'].go, { tab: 'docs', doc: 2 }, 'a finding on a listed doc is fixed on the Docs tab');
  assert.equal(by['rules:C:/p/CLAUDE.md'].go.ins, 'r-claude');
  assert.deepEqual(by['models:class chores'].go, { tab: 'spend', sub: 'advice' });
  assert.equal(by['models:class chores'].cls, 'chores');
  assert.ok(TESTS_SUBS.some(([k]) => k === by['tests:tests/a.test.mjs'].go.sub), 'the link opens a view the Tests page has');
  assert.ok(!rows.some(r => r.id === 'M-k2'), 'a decided advice card is closed');
  assert.deepEqual(by['code:a.mjs'].go, { tab: 'slop', jump: 'slop-S-f00' });
  assert.equal(by['code:a.mjs'].severity, 'high');
  assert.deepEqual(by['code:a.mjs'].places, [{ file: 'a.mjs', line: 4 }], 'a code finding has one place');
  assert.deepEqual(by['models:class chores'].places, [], 'a model card is about no file');
});

test('guardRows: a finding sits on its first place (where the fix goes) and carries every place', () => {
  const ins = { rows: [{ id: 'r-claude', path: 'C:/p/CLAUDE.md' }, { id: 'r-rules', path: 'C:/p/RULES.md' }],
    rules: { advisories: [adv({ phase: 'P3', check: '5.0-5', key: 'rule-several-homes', subject: 'R-1', places: [placeOf('C:/p/RULES.md', 7, null, 'home'), placeOf('C:/p/CLAUDE.md', 19, null, 'copy'), placeOf('C:/p/CLAUDE.md', 40, null, 'copy')] })] } };
  const [r] = guardRows({ ins });
  assert.deepEqual(r.go, { tab: 'docs', ins: 'r-rules', line: 7 });
  assert.deepEqual(r.places.map(p => `${p.file}:${p.line}`), ['C:/p/RULES.md:7', 'C:/p/CLAUDE.md:19', 'C:/p/CLAUDE.md:40']);
  assert.ok(!('path' in r) && !('line' in r), 'no path / line on a row');
});

test('guardView: counts per type, new first, the trend = open findings by the day first seen, the ledger summary', () => {
  const now = Date.parse('2026-11-14T12:00:00Z');
  const rows = [
    { id: 'a', type: 'memory', severity: 'low', first_seen: '2026-11-01T00:00:00Z', new: false },
    { id: 'b', type: 'memory', severity: 'high', first_seen: '2026-11-10T00:00:00Z', new: false },
    { id: 'c', type: 'code', severity: 'high', first_seen: '2026-11-14T09:00:00Z', new: true },
    { id: 'd', type: 'tests', severity: 'medium', first_seen: null, new: false }];
  const v = guardView(rows, { rules: { prose: 4, repeated: 1, enforced: 2, retired: 0 }, now, days: 30 });
  assert.deepEqual(v.types.map(t => t.type), GUARD_TYPES.map(t => t[0]));
  const mem = v.types.find(t => t.type === 'memory');
  assert.deepEqual([mem.open, mem.warn, mem.new], [2, 1, 0]);
  assert.equal(v.new, 1);
  assert.deepEqual(v.rows.map(r => r.id), ['c', 'b', 'd', 'a'], 'new first, then severity');
  assert.equal(v.trend.days.length, 30);
  assert.equal(v.trend.days.at(-1), '2026-11-14');
  const ms = v.trend.series.find(s => s.key === 'memory');
  assert.equal(ms.points.find(p => p.x === '2026-11-05').y, 1);
  assert.equal(ms.points.at(-1).y, 2);
  assert.deepEqual(v.trend.series.map(s => s.key), ['code', 'tests', 'memory'], 'a type with no finding draws no line');
  assert.equal(v.trend.series.find(s => s.key === 'tests').points.at(-1).y, 1, 'never seen yet = seen today');
  assert.deepEqual(v.ledger, { prose: 4, repeated: 1, enforced: 2, retired: 0 });
});

test('the trend\'s days are the reader\'s own: at 19:33 of 23 December in UTC-6 the last one is the 23rd, and what was first seen at 22:00 of the 22nd is on the 22nd', () => {
  process.env.TZ = 'America/Chicago';
  try {
    const seen = (id, first_seen) => ({ id, type: 'memory', severity: 'low', first_seen, new: false });
    const { days, series: [m] } = guardView([seen('a', '2026-12-23T04:00:00Z'), seen('b', '2026-12-23T14:00:00Z')], { now: Date.parse('2026-12-24T01:33:00Z'), days: 60 }).trend, y = d => m.points.find(p => p.x === d).y;
    assert.deepEqual([days[0], days.at(-1), days.length, new Set(days).size], ['2026-10-25', '2026-12-23', 60, 60], 'one row a day, over the hour the clocks went back too');
    assert.deepEqual([y('2026-12-21'), y('2026-12-22'), y('2026-12-23')], [0, 1, 2]);
  } finally { process.env.TZ = 'UTC'; }
});

test('the worst pick: a low row (path not found), even a new one, never outranks a warn-level finding in the order, his line or the best action', () => {
  const rows = rankRows([
    { id: 'q', type: 'rules', severity: 'low', new: true, why: 'a rule names a path git never had: C:/x/.superpowers/QUIET does not exist', go: { tab: 'context' } },
    { id: 'm', type: 'memory', severity: 'medium', new: false, why: 'MEMORY.md is over 200 lines.', go: { tab: 'context', ins: 'm' } },
    { id: 'h', type: 'tests', severity: 'high', new: false, why: 'a test is red.', go: { tab: 'tests' } },
    { id: 'n', type: 'docs', severity: 'medium', new: true, why: 'a doc is stale.', go: { tab: 'docs', doc: 1 } }]);
  assert.deepEqual(rows.map(r => r.id), ['n', 'h', 'm', 'q'], 'warn level first (new first inside it), low last');
  assert.match(orcLine({ rows }), /The worst: a doc is stale\./);
  assert.equal(bestAction(rows).row.id, 'n');
  assert.match(orcLine({ rows: rankRows(rows.filter(r => r.id !== 'n')) }), /The worst: a test is red\./, 'not the new low row');
});

// owner 11-24: a scope refusal is an open finding only while its decision can still change something - its run is live, or it is its
// lane's last run and that work has not landed. The rest is history: in the run's drawer (scope.mjs refusalFeed), in no row and no count.
test('openRefusals: only a live run or the last unlanded run of its lane keeps its refusals open', () => {
  const run = (id, state, lane, created) => ({ id, kind: 'run', state, created, data: { lane } });
  const runs = [run('RUN-1', 'running', 'kelp', '2026-03-01T10:00:00Z'), run('RUN-2', 'exited', 'reef', '2026-03-01T10:00:00Z'),
    run('RUN-3', 'exited', 'tide', '2026-03-01T10:00:00Z'), run('RUN-4', 'exited', 'tide', '2026-03-02T10:00:00Z'),
    run('RUN-5', 'exited', 'shoal', '2026-03-01T10:00:00Z'), run('RUN-6', 'withdrawn', 'dune', '2026-03-01T10:00:00Z'),
    run('RUN-7', 'exited', 'cove', '2026-03-01T10:00:00Z'), run('RUN-8', 'withdrawn', 'cove', '2026-03-02T10:00:00Z'),
    run('RUN-9', 'exited', null, '2026-03-01T10:00:00Z'), run('RUN-10', 'running', 'tide', '2026-03-01T09:00:00Z')];
  const refs = ['RUN-1', 'RUN-2', 'RUN-3', 'RUN-4', 'RUN-5', 'RUN-6', 'RUN-7', 'RUN-9', 'RUN-10'].map(r => ({ at: '2026-03-01T11:00:00Z', run: r, tool: 'Write', target: 'x', why: 'outside' }));
  const open = openRefusals(refs, runs, { landed: l => l === 'shoal' }).map(r => r.run);
  assert.deepEqual(open, ['RUN-1', 'RUN-2', 'RUN-4', 'RUN-7', 'RUN-10'],
    'running (RUN-1, RUN-10 though older) and the last unlanded run (RUN-2, RUN-4; RUN-7: a withdrawn later run is no later run) stay; a lane that moved on (RUN-3), landed (RUN-5), a withdrawn run (RUN-6) and an ended run with no lane (RUN-9) are history');
  assert.equal(guardRows({ refusals: openRefusals(refs, runs, { landed: l => l === 'shoal' }) }).length, 5, 'only the open ones become rows');
});

test('the closed-findings store: a refusal leaving the view (its lane moved on) is not a closed finding - Per type never says "fixed"', () => {
  const t0 = Date.parse('2026-03-01T00:00:00Z'), r = id => ({ id, type: 'code', first_seen: '2026-03-01T00:00:00Z' });
  const old = { since: '2026-02-01T00:00:00Z', open: { 'S-a': ['code', '2026-03-01T00:00:00Z'], 'R-1': ['code', '2026-03-01T00:00:00Z'], 'R-2': ['code', '2026-03-01T00:00:00Z'] }, closed: [['R-0', 'code', '2026-02-27T00:00:00Z', '2026-02-28T00:00:00Z']] };
  const { h, dirty } = stepHist(old, [r('S-a'), r('R-1')], { types: ['code'], now: t0 + 86400000 });
  assert.ok(dirty);
  assert.deepEqual([Object.keys(h.open), h.closed.length], [['S-a'], 1], 'the store drops every refusal id, open or still shown, and closes none');
  assert.deepEqual(histTypes(h, t0 + 86400000).types.code, { closed: 0, opened7: 1, closed7: 0, net7: 1 }, 'an old closed refusal line counts nothing');
  assert.equal(stepHist(h, [r('S-a')], { types: ['code'], now: t0 + 2 * 86400000 }).h.closed.length, 1, 'the next step closes nothing');
});

// the first look after the ended branches left the Slop page: 90 code findings "closed" in 7 days, 88 of them of branches that had landed or were archived up to four weeks before
test('the closed-findings store: a finding that left with its branch is not a closed finding; one that was fixed is, and only a branch finding that is gone asks which left', () => {
  const at = '2026-03-01T00:00:00Z', now = Date.parse(at) + 86400000, r = (id, type = 'code') => ({ id, type, first_seen: at }), all = ['S-fixed', 'S-left', 'S-stays'].map(id => r(id));
  let asked = 0;
  const left = () => { asked++; return new Set(['S-left', 'S-stays']); }, step = (h, rows) => stepHist(h, rows, { types: ['code', 'tests'], now, left }).h;
  const h0 = step(null, [...all, r('T-1', 'tests')]), h1 = step(h0, all);
  assert.deepEqual([asked, h1.closed.map(([id]) => id)], [0, ['T-1']], 'no branch finding is gone: nothing asked');
  const h2 = step(h1, [r('S-stays')]);
  assert.deepEqual([asked, Object.keys(h2.open), h2.closed.map(([id]) => id)], [1, ['S-stays'], ['T-1', 'S-fixed']]);
  assert.deepEqual(histTypes(h2, now).types.code, { closed: 1, opened7: 2, closed7: 1, net7: 1 }, 'Per type: 1 closed · 7 days: +2 / -1');
});

test('the closed-findings store counts a lint hint and a tightening candidate like any finding: two new ones in a week are growth; a hint an edit above moved is neither closed nor opened', () => {
  const at = d => new Date(Date.parse('2026-03-20T00:00:00Z') + d * 86400000).toISOString(), now = d => Date.parse(at(d));
  const hint = (id, line, first_seen) => ({ id, type: 'instructions', surface: 'hint: missing-path', why: 'docs/a.md does not exist', places: [{ file: 'C:/r/CLAUDE.md', line }], first_seen });
  const stale = (n, first_seen) => ({ id: `T-S-${n}`, type: 'instructions', first_seen });
  const { h } = stepHist(null, [hint('H-a', 4, at(-19)), hint('H-b', 9, at(-19)), stale(1, at(-19)), stale(2, at(-1)), stale(3, at(-1))], { types: ['instructions'], now: now(0) });
  assert.deepEqual(histTypes(h, now(0)).types.instructions, { closed: 0, opened7: 2, closed7: 0, net7: 2 });
  const next = stepHist(h, [hint('H-c', 6, at(1)), hint('H-d', 11, at(1)), stale(2, at(-1)), stale(3, at(-1))], { types: ['instructions'], now: now(1) }).h;
  assert.deepEqual(histTypes(next, now(1)).types.instructions, { closed: 1, opened7: 2, closed7: 1, net7: 1 }, 'the paragraph that was cut is the one closed finding');
});

// readable-text S6: the texts a finding carries go through the one inline renderer with the page's keys (ids chips, paths, values)
test('readable-text S6: a Slop finding\'s why, what / why / what to do and a decline\'s reason; a fixer card\'s reasons; the audit card\'s why - the inline renderer', () => {
  const row = { id: 'S-1', type: 'code', severity: 'medium', why: 'engine/dash/ui.mjs:40 grew in RUN-b-9', first_seen: null, places: [{ record: 'DIR-4' }], go: { tab: 'slop' },
    explain: { what: 'A catch in `x.mjs` is empty.', why: 'DEC-3 ruled it.', fix: 'Handle it; >= 2 words.', waiver: 'norn rec add waiver --rule K2' }, declined: { run: 'RUN-b-7', why: 'per DIR-5 the text stays in docs/A.md' } };
  const d = { project: 'p', sub: 'rules', rules: { ledger: null, table: [], rows: [row], n: 1, linters: null }, counts: {}, labels: { code: 'code' } };
  const h = renderTab('slop', d, { project: 'p', prose: { p: { lanes: [], homes: [], repo: null } } }), li = h.slice(h.indexOf('id="slop-S-1"'));
  assert.match(li, /<span class="prose pinline"><span class="ppath" data-path="engine\/dash\/ui.mjs" data-project="p" data-line="40">[^]*?<a class="rid r-run" href="#" data-rid="RUN-b-9" data-project="p">RUN-b-9<\/a><\/span>/, 'the why');
  assert.match(li, /<span class="gplaces"><a class="rid r-dir" href="#" data-rid="DIR-4" data-project="p">DIR-4<\/a><\/span>/, 'a record place: idChip');
  assert.match(li, /<dt>What<\/dt><dd><span class="prose pinline">A catch in <span class="ppath"/);
  assert.match(li, /<dt>Why<\/dt><dd><span class="prose pinline"><a class="rid r-dec" href="#" data-rid="DEC-3" data-project="p">DEC-3<\/a> ruled it\.<\/span><\/dd>/);
  assert.match(li, /<dt>What to do<\/dt><dd><span class="prose pinline">Handle it; <span class="pv">≥/);
  assert.match(li, /<code>norn rec add waiver --rule K2<\/code>/, 'the waiver command stays a command');
  assert.match(li, /class="small gdecl">[^]*?declined by <a class="rid r-run" href="#" data-rid="RUN-b-7" data-project="p">RUN-b-7<\/a>: <span class="prose pinline">per <a class="rid r-dir"[^>]*>DIR-5<\/a> the text stays in <span class="ppath" data-path="docs\/A.md"/, 'a decline\'s reason');
  const card = fixResultCard({ run: 'RUN-b-8', state: 'declined', status: [{ id: 'S-1', state: 'skipped', why: 'kept per DEC-9' }], files: [], directive: 'DIR-6', n: 0 }, 'p', { project: 'p' });
  assert.match(card, /<li><span class="mono">S-1<\/span>: <span class="prose pinline">kept per <a class="rid r-dec" href="#" data-rid="DEC-9" data-project="p">DEC-9<\/a><\/span><\/li>/, 'the fixer card: each decline\'s reason');
  const aud = auditCard({ id: 'AUD-1', severity: 'medium', places: [{ file: 'C:/v/CLAUDE.md', line: 3 }], why: 'repeats DIR-2 of RULES.md', run: 'RUN-b-1', fix: { patch: '' } }, 'p');
  assert.match(aud, /<b>CLAUDE.md:3<\/b> <span class="prose pinline">repeats <a class="rid r-dir" href="#" data-rid="DIR-2" data-project="p">DIR-2<\/a> of <span class="ppath"/, 'the audit card\'s why');
});

test('no-shim S3b: a voice row says what its rule does - a shadow rule records, a plain WARN (M2) warns in the PR; one title per batch', () => {
  const f = (rule, shadow) => ({ rule, level: 'WARN', file: 'src/a.mjs', line: 1, msg: `${rule} finding`, snippet: 'x', fp: 'fp-' + rule, new: true, voice: true, ...(shadow ? { shadow } : {}) });
  const rows = guardRows({ voice: [{ branch: 'feat/v', run: 'RUN-1', findings: [f('M2'), f('M1', true)] }] }), by = Object.fromEntries(rows.map(r => [r.rate.rule, r]));
  assert.doesNotMatch(by.M2.source, /shadow/); assert.match(by.M2.source, /warns in the PR, holds nothing/); assert.doesNotMatch(by.M2.title, /shadow/);
  assert.match(by.M1.source, /shadow: recorded, never holds/); assert.match(by.M1.title, /shadow/);
  assert.notEqual(by.M1.batch, by.M2.batch, 'two batches, each with its one title');
});
