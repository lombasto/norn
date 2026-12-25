// dash-speed S10a (RM-b-82): GET /api/records carried every record's data and history (3 MB live) to a page that lists titles, and
// tokenised every record for the duplicate check on each GET (65 % of its time in wordsOf). A row is now the list's part (title, the
// weight's counts, the data keys the chips and filters read), GET /api/record answers one record whole for its drawer, and
// recordWeights keeps each record's tokens by version. Every count and filter the page shows is the same as from the whole records.
// reads: engine/dash/routes/records.mjs, engine/lib/recordweight.mjs, engine/lib/dupdirs.mjs, engine/dash/pages/ledger.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record, readEvents } from '../engine/lib/records.mjs';
import { recordWeights } from '../engine/lib/recordweight.mjs';
import { wordsCalls } from '../engine/lib/dupdirs.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { recView, recordsLoad, renderRecord, REC_KINDS, REC_STATES, REC_AGES } from '../engine/dash/pages/ledger.mjs';

const DAY = 864e5, iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const ROW_KEYS = ['id', 'kind', 'state', 'by', 'created', 'title', 'data', 'superseded_by', 'weight', 'home', 'pending'];
const LONG = 'a long first line about the records page and its rows that goes on past the title cap of one hundred and sixty characters, so the row cuts it short somewhere around here, mid word';

// the synced kestrel fixture plus records of several kinds, states and ages: an active, a superseded (by a newer) and a revoked directive,
// an in-force (lane render, 40 days old), an overruled and a superseded decision (lane gen), a long title, and DIR-b-1 written by home b
async function many() {
  const f = await fixture({ synced: true }), S = f.pa.state, at = d => () => new Date(Date.now() - d * DAY);
  const R = (e, d = 0) => record(S, e, { now: at(d), views: false });
  const dir = (text, d) => R({ kind: 'directive', ev: 'create', by: 'owner', data: { text, via: 'chat' } }, d).id;
  const dec = (data, d) => R({ kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'gen', question: 'q', choice: 'c', why: 'w', ...data } }, d).id;
  const ids = { old: dir('ship the parser behind its flag\nthen the docs', 12), sup: dir('keep each module under four hundred lines', 9), gone: dir('pause the nightly bench runs', 3) };
  ids.neu = dir('keep every module under three hundred lines', 2);
  R({ kind: 'directive', ev: 'supersede', id: ids.sup, by: 'owner', data: { by: ids.neu, why: 'restated' } }, 1);
  R({ kind: 'directive', ev: 'revoke', id: ids.gone, by: 'owner', data: { why: 'done with it' } }, 1);
  ids.force = dec({ lane: 'render', question: `${LONG}\nand a second line`, choice: 'cut it' }, 40);
  ids.over = dec({ question: 'pick a door', choice: 'door one' }, 20);
  R({ kind: 'decision', ev: 'overrule', id: ids.over, by: 'owner', data: { text: 'door two' } }, 5);
  ids.dsup = dec({ question: '\n  pick a colour for DIR-1', choice: 'blue' }, 8);
  ids.dnew = dec({ question: 'pick a colour again', choice: 'green' }, 4);
  R({ kind: 'decision', ev: 'supersede', id: ids.dsup, by: 'controller', data: { by: ids.dnew, why: 'restated' } }, 4);
  const B = path.join(f.root, 'home-b', 'kestrel'), BR = path.join(B, 'records.jsonl');
  fs.appendFileSync(BR, JSON.stringify({ seq: readEvents(BR).at(-1).seq + 1, ts: iso(Date.now() - 1800e3), kind: 'directive', ev: 'create', id: 'DIR-b-1', by: 'owner', run: null, data: { text: 'keep the slop door small', via: 'chat' } }) + '\n');
  fs.copyFileSync(BR, path.join(S, 'homes', 'b', 'records.jsonl'));
  return { f, ids };
}

test('a row is the list part only; GET /api/record answers the record whole, a missing id a 404', async () => {
  const { f, ids } = await many();
  try {
    const d = (await f.get('/api/records?project=kestrel')).data, rows = [...d.directives, ...d.decisions], by = id => rows.find(r => r.id === id);
    for (const r of rows) {
      assert.deepEqual(Object.keys(r).filter(k => !ROW_KEYS.includes(k)), [], `${r.id}: only the list's keys`);
      assert.deepEqual(Object.keys(r.data).filter(k => !['lane', 'fyi', 'via', 'made_under'].includes(k)), [], `${r.id}: only the data keys the row reads`);
      assert.ok(r.title.length <= 160 && !r.title.includes('\n'), r.title);
    }
    assert.equal(by(ids.old).title, 'ship the parser behind its flag');
    assert.equal(by(ids.force).title, LONG.slice(0, 159) + '…', 'cut at 160 chars');
    assert.equal(by(ids.dsup).title, 'pick a colour for DIR-1', 'the first line with words');
    assert.equal(by(ids.force).data.lane, 'render');
    assert.equal(by(ids.sup).superseded_by, ids.neu); assert.equal(by(ids.dsup).superseded_by, ids.dnew);
    assert.equal(by('DIR-b-1').home, 'b', 'the foreign record keeps its home');
    assert.equal(by(ids.dsup).weight.cited, undefined, 'a zero count is left out');
    assert.equal(by('DIR-1').weight.cited, 1, 'DIR-1 is cited by the decision that names it');
    const one = await f.get(`/api/record?project=kestrel&id=${ids.over}`);
    assert.equal(one.status, 200);
    assert.deepEqual([one.data.record.data.choice, one.data.record.history.map(h => h.ev)], ['door one', ['create', 'overrule']]);
    assert.equal(one.data.record.weight.conflicts.length, 1, 'the drawer has the weight in full');
    assert.deepEqual((await f.get('/api/record?project=kestrel&id=DIR-1')).data.record.weight.by.records, [ids.dsup]);
    assert.equal((await f.get('/api/record?project=kestrel&id=DIR-b-1')).data.record.home, 'b');
    assert.equal((await f.get('/api/record?project=kestrel&id=DEC-999')).status, 404);
    assert.equal((await f.get('/api/record?project=kestrel&id=RUN-1')).status, 404, 'a run is no record of this page');
    const k = (await f.get('/api/records?project=kestrel&kind=directive&state=active')).data;
    assert.deepEqual([k.decisions.length, k.directives.every(r => r.state === 'active'), k.directives.some(r => r.id === ids.neu)], [0, true, true], '?kind= / ?state= stay');
  } finally { await f.done(); }
});

// the page's chips and tables (the view's answer: records-speed S1 filters and counts on the server) against the same filters over the
// whole records (GET /api/record per id): each count, each table's ids and each weight cell
const IN_FORCE = ['active', 'in-force'];
const AGE = { '': () => true, 7: d => d < 7, 30: d => d >= 7 && d <= 30, old: d => d > 30 };
test('every count, filter and weight cell of the Records page is the same as from the whole records', async () => {
  const { f } = await many();
  try {
    const d = (await f.get('/api/records?project=kestrel')).data, ids = [...d.directives, ...d.decisions].map(r => r.id);
    const full = await Promise.all(ids.map(async id => (await f.get(`/api/record?project=kestrel&id=${id}`)).data.record));
    const lanes = [...new Set(full.map(r => r.data.lane).filter(Boolean))];
    assert.ok(lanes.length && full.some(r => r.home) && full.some(r => r.superseded_by) && new Set(full.map(r => r.state)).size >= 5, 'the fixture has every case');
    const views = [];
    for (const kinds of [['directive', 'decision'], ['directive'], ['decision']]) for (const states of [['force', 'ended'], ['force'], ['ended']])
      for (const [age] of REC_AGES) for (const lane of ['', ...lanes]) views.push({ ...recView, kinds: new Set(kinds), states: new Set(states), age, lane });
    for (const v of views) {
      const dv = await recordsLoad('project=kestrel', async u => (await f.get(u)).data, { view: v }), html = renderTab('records', dv, { project: 'kestrel', now: Date.now(), recView: v }), tag = JSON.stringify({ ...v, kinds: [...v.kinds], states: [...v.states] });
      const pass = (r, skip) => (skip === 'kind' || v.kinds.has(r.kind)) && (skip === 'state' || v.states.has(IN_FORCE.includes(r.state) ? 'force' : 'ended'))
        && (skip === 'age' || r.weight.age_days === null || AGE[v.age](r.weight.age_days)) && (skip === 'lane' || !v.lane || r.data.lane === v.lane);
      const n = (skip, g) => full.filter(r => pass(r, skip) && g(r)).length;
      for (const [k, t] of REC_KINDS) assert.match(html, new RegExp(`data-show="${k}"[^>]*>${t}[^<]*<[^>]*>${n('kind', r => r.kind === k)}<`), `${tag}: the ${t} count`);
      for (const [k, t] of REC_STATES) assert.match(html, new RegExp(`data-show="${k}"[^>]*>${t}[^<]*<[^>]*>${n('state', r => (IN_FORCE.includes(r.state) ? 'force' : 'ended') === k)}<`), `${tag}: the ${t} count`);
      for (const l of lanes) assert.match(html, new RegExp(`data-show="${l}"[^>]*>${l}[^<]*<[^>]*>${n('lane', r => r.data.lane === l)}<`), `${tag}: the lane ${l} count`);
      const shown = [...html.matchAll(/<tr id="rec-([^"]+)"/g)].map(m => m[1]).sort();
      assert.deepEqual(shown, full.filter(r => pass(r)).map(r => r.id).sort(), `${tag}: the rows shown`);
    }
    const html = renderTab('records', d, { project: 'kestrel', now: Date.now(), recView });
    for (const r of full) {
      const w = r.weight, cell = html.match(new RegExp(`<tr id="rec-${r.id}"[\\s\\S]*?<span class="rweight small">([\\s\\S]*?)</span></td>`))?.[1] ?? '';
      assert.match(cell, new RegExp(`cited <b>${w.cited.total}</b>`), r.id);
      assert.equal(/conflict/.test(cell), w.conflicts.length > 0, `${r.id} conflicts`);
      // the text of an order or a decision never changes (records.mjs has no event for it): the close of one stood here as "1 edit", a "not the answer to Q-n" mark as one more (24 December)
      assert.doesNotMatch(cell + renderRecord(r, d), /\bedits?\b/, `${r.id}: ${r.history.map(h => h.ev).join(', ')}`);
      assert.equal(/supersedes \d/.test(cell), w.supersedes.length > 0, `${r.id} supersedes`); assert.match(cell, new RegExp(`stood ${w.stood_days} d`), `${r.id} stood`);
    }
  } finally { await f.done(); }
});

// the runs of a lane share its one NOTES.md: a decision named there read "cited 39" where five places name it, and its drawer listed the lane's 35 runs as citing it, 14 of them over before it was made (24 December)
test('a notes file counts once, whatever number of runs share it; a run cites a record only where its own record names it', async () => {
  const { f } = await many(), notes = path.join(f.root, 'NOTES.md'), fwd = notes.replace(/\\/g, '/');
  try {
    fs.writeFileSync(notes, 'kept to DIR-1, and to DIR-1 again\n');
    const run = (lane, o = {}) => record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, notes, ...o } }, { views: false }).id;
    const own = run('gen', { q: 'per DIR-1' }); run('gen'); run('gen', { notes: fwd }); run('gen', { notes: fwd[0].toLowerCase() + fwd.slice(1) }); run('render');
    const { cited, by } = (await f.get('/api/record?project=kestrel&id=DIR-1')).data.record.weight;
    assert.deepEqual(cited, { records: 1, runs: 1, notes: 1, ledger: 0, total: 3 });
    assert.deepEqual([by.runs, by.lanes, by.notes], [[own], ['gen', 'render'], [fwd]], 'the lanes that share the file and its path stay listed');
  } finally { await f.done(); }
});

test('recordWeights tokenises each record once per version: wordsOf at most once a record, 0 on a repeat, 1 after one directive changes', () => {
  const items = {}, now = Date.parse('2026-12-01T00:00Z');
  for (let n = 1; n <= 30; n++) items[`DIR-${n}`] = { id: `DIR-${n}`, kind: 'directive', state: 'active', by: 'owner', created: '2026-11-01T00:00Z', updated: '2026-11-01T00:00Z', data: { text: `rule ${n}: keep module ${n} small and its tests fast and named` }, history: [{ ev: 'create', data: {} }] };
  for (let n = 1; n <= 20; n++) items[`DEC-${n}`] = { id: `DEC-${n}`, kind: 'decision', state: 'in-force', by: 'controller', created: '2026-11-01T00:00Z', updated: '2026-11-01T00:00Z', data: { question: `per DIR-${n}?`, choice: 'yes' }, history: [{ ev: 'create', data: {} }] };
  const cache = new Map(), calls = () => { const n0 = wordsCalls.n; const w = recordWeights(items, { now, cache }); return [wordsCalls.n - n0, w]; };
  const [first, w1] = calls();
  assert.ok(first <= Object.keys(items).length, `${first} wordsOf calls on the first request`);
  assert.ok(w1['DIR-1'].conflicts.length > 0 && w1['DIR-3'].cited.records === 1, 'the weights are worked out');
  const [again, w2] = calls();
  assert.equal(again, 0, 'nothing changed: no record tokenised again');
  assert.deepEqual(w2, w1);
  items['DIR-7'] = { ...items['DIR-7'], data: { text: 'something else entirely now' }, updated: '2026-11-02T00:00Z', history: [...items['DIR-7'].history, { ev: 'note', data: {} }] };
  const [one, w3] = calls();
  assert.equal(one, 1, 'one directive changed: one tokenised');
  assert.ok(!w3['DIR-7'].conflicts.length, 'its new text is no duplicate');
  delete items['DIR-2'];
  calls();
  assert.ok(!cache.has('DIR-2'), 'a record gone leaves the cache');
});

test('the route keeps the tokens per project: a repeat GET tokenises nothing, a new directive one', async () => {
  const { f } = await many();
  try {
    const get = async () => { const n0 = wordsCalls.n; assert.equal((await f.get('/api/records?project=kestrel')).status, 200); return wordsCalls.n - n0; };
    const n = (await f.get('/api/records?project=kestrel')).data, first = await get();
    assert.ok(first <= n.decisions.length + n.directives.length, `${first}`);
    assert.equal(await get(), 0, 'a repeat GET with no record changed');
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'name every lane after its goal', via: 'chat' } }, { views: false });
    assert.equal(await get(), 1, 'one new directive');
    assert.equal((await f.get('/api/record?project=kestrel&id=DIR-1')).status, 200); assert.equal(await get(), 0, 'the drawer GET shares the cache');
  } finally { await f.done(); }
});

// 1,000 decisions, each with a long question, choice and why and four notanswer events of long text: the rows answer stays within the
// route's kb (budgets.json) - before S10a the same fixture's answer was the history and data whole (NOTES S10a: the bytes before / after)
function thousand(S) {
  const file = path.join(S, 'records.jsonl'), body = 'and the reasons it needs, spelled out at the length a check-in writes them. '.repeat(8), t0 = Date.now() - 50 * DAY;
  let seq = readEvents(file).at(-1).seq;
  const lines = [];
  for (let n = 1; n <= 1000; n++) {
    const id = `DEC-${1000 + n}`, ts = iso(t0 + n * 3600e3), ev = (e, data, by = 'checkin') => lines.push(JSON.stringify({ v: 1, seq: ++seq, ts, id, kind: 'decision', ev: e, by, run: null, data }));
    ev('create', { ...(n % 3 ? { lane: `lane-${n % 7}` } : {}), question: `Should the step ${n} wait for its review before it lands?\n${body}`, choice: `wait for it: ${body}`, why: body });
    for (let k = 0; k < 4; k++) ev('notanswer', { q: `Q-${n + k}`, why: `not the answer to Q-${n + k}: ${body}` });
  }
  fs.appendFileSync(file, lines.join('\n') + '\n');
}
test('1,000 decisions with long history: the rows answer is at most 250 KB', async () => {
  const f = await fixture();
  try {
    thousand(f.pa.state);
    const x = await f.get('/api/records?project=kestrel'), bytes = Buffer.byteLength(JSON.stringify(x.data));
    assert.ok(x.data.counts.shown.decision >= 1000, `${x.data.counts.shown.decision} decisions`);   // records-speed S1: a page of them, the newest
    assert.ok(bytes <= 250 * 1024, `${bytes} B`);
    const one = (await f.get('/api/record?project=kestrel&id=DEC-1500')).data.record;
    assert.equal(one.history.length, 5, 'the drawer still has the long history');
  } finally { await f.done(); }
});
