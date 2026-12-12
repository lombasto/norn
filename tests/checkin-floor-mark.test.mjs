// RM-26 S2: a decision a check-in records carries the model / effort its run started with (made_under) and the mark "below floor"
// when they were below the check-in floor; the dashboard marks it on Records / Overview, and Settings shows a notice while the check-in
// model / effort in force is below the floor (and not otherwise). Sandbox only: temp state, the shared dash fixture, a private browser.
// RM-b-106 S12 (Q-b-184 a): a check-in on a model the floor does not rank (another vendor's) is "not judged" until a replay score of its
// executor and model exists (<state>/eval/checkin-replay.json): the stamp says which (judged floor / replay / none), Records and Settings
// say "not judged" in words and name the model. Nothing is refused. codex-sol and agy are names only here: nothing of theirs runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, loadState } from '../engine/lib/records.mjs';
import { checkinBelow } from '../engine/lib/floor.mjs';
import * as F from '../engine/lib/floor.mjs';   // a namespace: one missing export reds its own rows, not the file
import { BUILTIN } from '../engine/lib/executors.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { decMark } from '../engine/dash/pages/ledger.mjs';
import * as L from '../engine/dash/pages/ledger.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture, budget0 } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const decData = { lane: 'gen', question: 'q', choice: 'c', why: 'w', cost: '', source: 's' };
const startRun = (dir, model, effort) => record(dir, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', model, effort } }, { views: false }).id;
const decide = (dir, by, run, data = decData) => record(dir, { kind: 'decision', ev: 'create', by, data }, { run, views: false });
const ID = BUILTIN['codex-sol'].model, AGY = BUILTIN.agy.model;
const codexRun = dir => record(dir, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'codex-sol', model: ID, effort: 'medium' } }, { views: false }).id;
const arm = (a, ticks, errors) => ({ arm: a, ticks, agree: 0, harmless: 0, refused: 0, recoverable: 0, harmful: 0, errors, tokens: 0, cost_usd: 0 });
// the report as `norn eval report --write` leaves it (only arms_total is read), or a text that is not JSON
const writeReport = (state, arms) => { const f = F.replayReportFile(state); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof arms === 'string' ? arms : JSON.stringify({ arms_total: arms })); };

test('checkinBelow: the model below Sonnet 5.5, the effort below medium on a Claude model; a non-Claude model is not judged', () => {
  assert.deepEqual(checkinBelow({ model: 'claude-opus-5-5', effort: 'medium' }), []);
  assert.deepEqual(checkinBelow({ model: 'claude-sonnet-5-5', effort: 'medium' }), [], 'Q-a-111: Sonnet 5.5 at medium meets the floor');
  assert.deepEqual(checkinBelow({ model: 'claude-haiku-5-5', effort: 'low' }).map(r => [r.kind, r.value, r.to]), [['model', 'claude-haiku-5-5', 'claude-sonnet-5-5'], ['effort', 'low', 'medium']]);
  assert.deepEqual(checkinBelow({ model: 'claude-sonnet-5-5', effort: 'low' }).map(r => r.kind), ['effort']);
  assert.deepEqual(checkinBelow({ model: 'gpt-5', effort: 'low' }), []);
});

test('S12 (a) checkinJudged: floor for a Claude model, replay for an executor:model with a score, none for any other', () => {
  assert.equal(F.checkinJudged({ executor: 'claude', model: 'claude-opus-5-5' }, new Set()), 'floor');
  assert.equal(F.checkinJudged({ executor: 'claude', model: 'claude-haiku-5-5' }, new Set()), 'floor');
  assert.equal(F.checkinJudged({ executor: 'codex-sol', model: ID }, new Set()), 'none');
  assert.equal(F.checkinJudged({ executor: 'codex-sol', model: ID }, new Set([`codex-sol:${ID}`])), 'replay');
  assert.equal(F.checkinJudged({ executor: 'fake', model: ID }, new Set([`codex-sol:${ID}`])), 'none', 'a score under another executor says nothing of this one');
  assert.equal(F.checkinJudged({ executor: 'codex-sol', model: '' }, new Set()), 'none');
  assert.deepEqual(checkinBelow({ model: 'gpt-5', effort: 'low' }), [], 'the floor itself still says nothing of it');
});

test('S12 (b) the arm and the scores: armOf and its inverse, a scored arm counts, an arm of errors alone does not', () => {
  const a = { executor: 'codex-sol', model: 'vendor:model-1', effort: 'high' };
  assert.equal(F.armOf(a), 'codex-sol:vendor:model-1:high');
  assert.deepEqual(F.armParts(F.armOf(a)), a, 'split at the first and the last colon: a model id may hold one');
  const s = F.replayScores({ arms_total: [arm(`codex-sol:${ID}:high`, 3, 1), arm('agy:x:medium', 2, 2)] });
  assert.ok(s.has(`codex-sol:${ID}`));
  assert.deepEqual([...s].filter(k => k.startsWith('agy')), []);
  assert.equal(F.replayScores(null).size, 0);
  assert.equal(F.replayScores({}).size, 0);
});

test('S12 (c) the stamp, no report: a Claude check-in is judged by the floor, another vendor\'s model is not judged and has no below_floor', () => {
  const dir = mkTmp('meta-ckfloor-');
  const low = startRun(dir, 'claude-haiku-5-5', 'medium'), ok = startRun(dir, 'claude-sonnet-5-5', 'medium'), bare = record(dir, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin' } }, { views: false }).id;
  const d1 = decide(dir, 'checkin', low), d2 = decide(dir, 'checkin', ok), d3 = decide(dir, 'owner', low), d4 = decide(dir, 'checkin', bare), d5 = decide(dir, 'checkin', null);
  const d6 = decide(dir, 'checkin', ok, { ...decData, made_under: { model: 'claude-haiku-5-5', effort: 'low', below_floor: true } });
  const items = loadState(dir).items;
  assert.deepEqual(items[d1.id].data.made_under, { model: 'claude-haiku-5-5', effort: 'medium', judged: 'floor', below_floor: true });
  assert.deepEqual(items[d2.id].data.made_under, { model: 'claude-sonnet-5-5', effort: 'medium', judged: 'floor', below_floor: false });
  assert.equal(items[d3.id].data.made_under, undefined, 'an owner decision is not a check-in\'s');
  assert.equal(items[d4.id].data.made_under, undefined, 'a run start without a model: no stamp');
  assert.equal(items[d5.id].data.made_under, undefined, 'no run: no stamp');
  assert.deepEqual(items[d6.id].data.made_under, { model: 'claude-sonnet-5-5', effort: 'medium', judged: 'floor', below_floor: false }, 'a caller\'s own made_under is replaced by the run\'s');
  const cx = codexRun(dir), n1 = decide(dir, 'checkin', cx), n2 = decide(dir, 'checkin', cx, { ...decData, made_under: { judged: 'replay' } }), all = loadState(dir).items;
  assert.deepEqual(all[n1.id].data.made_under, { executor: 'codex-sol', model: ID, effort: 'medium', judged: 'none' });
  assert.equal(Object.hasOwn(all[n1.id].data.made_under, 'below_floor'), false, 'a model the floor does not rank has no below_floor');
  assert.deepEqual(all[n2.id].data.made_under, { executor: 'codex-sol', model: ID, effort: 'medium', judged: 'none' }, 'a caller\'s own judgment is replaced by the run\'s');
  assert.match(decMark(items[d1.id]), /below-floor[^>]*title="made under claude-haiku-5-5, effort medium">below floor</);
  assert.equal(decMark(items[d2.id]), '');
  assert.equal(decMark(items[d3.id]), '', 'a record without made_under (as every older one) is simply unmarked');
  const html = renderTab('records', { project: 'p', decisions: [items[d1.id], items[d2.id]], directives: [], size: 40,
    counts: { kind: { directive: 0, decision: 2 }, group: { force: 2, ended: 0 }, lane: { gen: 2 }, shown: { directive: 0, decision: 2 } } }, { project: 'p' });   // the route's answer shape (records-speed S1)
  assert.equal(html.match(/>below floor</g)?.length, 1, 'Records marks the below-floor decision only');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('S12 (d) the stamp with a report: a scored arm of the executor and model (any effort) gives replay; no score, errors alone or bad JSON give none', () => {
  const dir = mkTmp('meta-ckjudge-'), cx = codexRun(dir), before = decide(dir, 'checkin', cx);
  writeReport(dir, [arm(`codex-sol:${ID}:high`, 1, 0)]);
  const after = decide(dir, 'checkin', cx);
  let items = loadState(dir).items;
  assert.equal(items[after.id].data.made_under.judged, 'replay');
  assert.equal(Object.hasOwn(items[after.id].data.made_under, 'below_floor'), false);
  assert.equal(items[before.id].data.made_under.judged, 'none', 'fixed when it was recorded');
  writeReport(dir, [arm(`codex-sol:${ID}:high`, 2, 2)]);
  const errs = decide(dir, 'checkin', cx);
  writeReport(dir, '{ not json');
  const bad = decide(dir, 'checkin', cx);
  items = loadState(dir).items;
  assert.equal(items[errs.id].data.made_under.judged, 'none', 'an arm whose ticks all ended in an error is no score');
  assert.equal(items[bad.id].data.made_under.judged, 'none', 'a report that is not JSON is no score');
  fs.rmSync(dir, { recursive: true, force: true });
});

const stamp = (judged, extra = {}) => ({ id: 'DEC-' + judged, kind: 'decision', state: 'in-force', by: 'checkin', created: '2026-12-01T10:00:00Z', history: [], weight: null,
  data: { ...decData, made_under: { executor: 'codex-sol', model: ID, effort: 'medium', judged, ...extra } } });
test('S12 (e) the mark: the chip not judged with the model in its title, nothing for a replay or an old stamp; the drawer line names model and executor', () => {
  const none = stamp('none'), m = decMark(none);
  assert.match(m, /class="chip warn not-judged"/);
  assert.match(m, new RegExp(`title="[^"]*${ID.replace(/[.]/g, '\\.')}[^"]*codex-sol[^"]*no replay score when it was recorded"`));
  assert.match(m, />not judged<\/span>/);
  assert.equal(decMark(stamp('replay')), '');
  assert.equal(decMark({ ...none, data: { ...decData, made_under: { model: ID, effort: 'medium', below_floor: false } } }), '', 'an old stamp without judged: no guess');
  const low = { ...stamp('floor', { below_floor: true }), id: 'DEC-low', data: { ...decData, made_under: { model: 'claude-haiku-5-5', effort: 'medium', judged: 'floor', below_floor: true } } };
  const html = renderTab('records', { project: 'p', decisions: [low, none, stamp('replay')], directives: [], size: 40,
    counts: { kind: { directive: 0, decision: 3 }, group: { force: 3, ended: 0 }, lane: { gen: 3 }, shown: { directive: 0, decision: 3 } } }, { project: 'p' });
  assert.equal(html.match(/>below floor</g)?.length, 1);
  assert.equal(html.match(/>not judged</g)?.length, 1);
  const d = L.renderRecord(none, { project: 'p' }, {});
  for (const w of ['made under', ID, 'codex-sol', 'not judged: no replay score']) assert.ok(d.includes(w), w);
});

test('S12 (f) the Records route: a not-judged decision carries its stamp, a replay one and a Claude one above the floor do not', async () => {
  const f = await fixture();
  try {
    const cx = codexRun(f.pa.state), none = decide(f.pa.state, 'checkin', cx);
    writeReport(f.pa.state, [arm(`codex-sol:${ID}:medium`, 1, 0)]);
    const rep = decide(f.pa.state, 'checkin', cx), ok = decide(f.pa.state, 'checkin', startRun(f.pa.state, 'claude-opus-5-5', 'medium'));
    const r = await f.get('/api/records?project=kestrel'), row = id => r.data.decisions.find(x => x.id === id);
    assert.equal(row(none.id).data.made_under.judged, 'none');
    assert.equal(row(rep.id).data.made_under, undefined);
    assert.equal(row(ok.id).data.made_under, undefined);
  } finally { await f.done(); }
});

test('S12 (g) the Settings page: a notice names each list member that would run a check-in not judged, in order; a score takes one off', async () => {
  const f = await fixture({ budget: { controller_executors: ['codex-sol', 'agy', 'claude'] } });
  try {
    let s = (await f.get('/api/settings?project=kestrel')).data;
    assert.deepEqual(s.checkin_unjudged?.map(r => [r.executor, r.model]), [['codex-sol', ID], ['agy', AGY]]);
    const html = renderTab('settings', s, {});
    for (const w of ['id="checkin-unjudged-notice"', 'codex-sol', 'agy', ID, AGY, 'not judged', 'Nothing is refused']) assert.ok(html.includes(w), w);
    assert.doesNotMatch(html, /checkin-floor-notice/);
    writeReport(f.pa.state, [arm(`codex-sol:${ID}:medium`, 1, 0)]);
    s = (await f.get('/api/settings?project=kestrel')).data;
    assert.deepEqual(s.checkin_unjudged.map(r => r.executor), ['agy']);
    fs.writeFileSync(f.budgetFile, JSON.stringify(budget0, null, 2) + '\n');
    s = (await f.get('/api/settings?project=kestrel')).data;
    assert.deepEqual(s.checkin_unjudged, []);
    assert.doesNotMatch(renderTab('settings', s, {}), /checkin-unjudged-notice/);
  } finally { await f.done(); }
});

test('S12 (h) Review changes: the line of Controller executors flags each member not judged; a score, a Claude-only list or another key flag nothing', async () => {
  const f = await fixture();
  try {
    const review = async changes => { const g = (await f.get('/api/settings?project=kestrel')).data, r = await f.post('/api/settings/review', { project: 'kestrel', version: g.version, changes });
      assert.equal(r.status, 200, JSON.stringify(r.data)); return Object.fromEntries(r.data.lines.map(l => [l.key, l.flags])); };
    const before = fs.readFileSync(f.budgetFile, 'utf8');
    let fl = (await review({ controller_executors: ['codex-sol', 'claude'] })).controller_executors;
    assert.equal(fl.length, 1, JSON.stringify(fl));
    assert.ok(fl[0].startsWith(`codex-sol runs a check-in on ${ID}: not judged (no replay score`), fl[0]);
    assert.match(fl[0], /not refused/);
    assert.deepEqual((await review({ controller_executors: ['claude'] })).controller_executors, []);
    writeReport(f.pa.state, [arm(`codex-sol:${ID}:medium`, 1, 0)]);
    assert.deepEqual((await review({ controller_executors: ['codex-sol', 'claude'] })).controller_executors, []);
    assert.equal(fs.readFileSync(f.budgetFile, 'utf8'), before, 'a review writes nothing');
  } finally { await f.done(); }
  const g = await fixture({ budget: { controller_executors: ['codex-sol', 'claude'] } });
  try {
    const v = (await g.get('/api/settings?project=kestrel')).data.version, before = fs.readFileSync(g.budgetFile, 'utf8');
    const r = await g.post('/api/settings/review', { project: 'kestrel', version: v, changes: { checkin_effort: 'low' } });
    const fl = r.data.lines.find(l => l.key === 'checkin_effort').flags;
    assert.equal(fl.filter(x => /not judged/.test(x)).length, 0, JSON.stringify(fl));
    assert.equal(fs.readFileSync(g.budgetFile, 'utf8'), before);
  } finally { await g.done(); }
});

test('Settings: the notice shows while the check-in model / effort is below the floor, not otherwise; Records marks the decision', async () => {
  const f = await fixture();
  try {
    let s = await f.get('/api/settings?project=kestrel');
    assert.deepEqual(s.data.checkin_below, [], 'the fixture budget (Opus 5.5, medium) meets the floor');
    assert.doesNotMatch(renderTab('settings', s.data, {}), /checkin-floor-notice/);
    fs.writeFileSync(f.budgetFile, JSON.stringify({ ...budget0, checkin_model: 'claude-sonnet-5-5', checkin_effort: 'medium' }, null, 2) + '\n');
    s = await f.get('/api/settings?project=kestrel');
    assert.deepEqual(s.data.checkin_below, [], 'Q-a-111: Sonnet 5.5 at medium raises no notice');
    assert.doesNotMatch(renderTab('settings', s.data, {}), /checkin-floor-notice/);
    fs.writeFileSync(f.budgetFile, JSON.stringify({ ...budget0, checkin_model: 'claude-haiku-5-5', checkin_effort: 'low' }, null, 2) + '\n');
    s = await f.get('/api/settings?project=kestrel');
    assert.deepEqual(s.data.checkin_below.map(r => r.key), ['checkin_model', 'checkin_effort']);
    assert.match(renderTab('settings', s.data, {}), /id="checkin-floor-notice".*Model claude-haiku-5-5 \(floor claude-sonnet-5-5\) · Effort low \(floor medium\)/s);
    const run = startRun(f.pa.state, 'claude-haiku-5-5', 'low'), dec = decide(f.pa.state, 'checkin', run);
    const r = await f.get('/api/records?project=kestrel');
    assert.equal(r.data.decisions.find(x => x.id === dec.id).data.made_under.below_floor, true, '/api/records carries the stamp');
  } finally { await f.done(); }
});

test('the browser: the Settings notice and the Records mark at 390 px, no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    fs.writeFileSync(f.budgetFile, JSON.stringify({ ...budget0, checkin_model: 'claude-haiku-5-5', checkin_effort: 'low' }, null, 2) + '\n');
    decide(f.pa.state, 'checkin', startRun(f.pa.state, 'claude-sonnet-5-5', 'low'));
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=settings`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'settings' && !!document.querySelector('#checkin-floor-notice')`, 90000), 'Settings shows the notice');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Settings at 390 px');
    await pg.go(`${f.url}/?project=kestrel&tab=records`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'records' && !!document.querySelector('.below-floor')`, 90000), 'Records marks the decision');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Records at 390 px');
  } finally { await pg.close(); await f.done(); }
});

test('S12 (i) the browser: the not-judged notice, the Records chip and its drawer line at 390 px, no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture({ budget: { controller_executors: ['codex-sol', 'claude'] } }), pg = await openPage([390, 844]);
  try {
    const dec = decide(f.pa.state, 'checkin', codexRun(f.pa.state));
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=settings`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'settings' && !!document.querySelector('#checkin-unjudged-notice')`, 90000), 'Settings shows the notice');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Settings at 390 px');
    await pg.go(`${f.url}/?project=kestrel&tab=records`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'records' && !!document.querySelector('#rec-${dec.id} .not-judged')`, 90000), 'Records marks the decision');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Records at 390 px');
    await pg.ev(`document.querySelector('#rec-${dec.id} [data-act="rec-open"]').click()`);
    assert.ok(await pg.until(`[...document.querySelectorAll('.reckv dt')].some(x => x.textContent === 'made under')`, 90000), 'the drawer shows the made under line');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll with the drawer open at 390 px');
  } finally { await pg.close(); await f.done(); }
});
