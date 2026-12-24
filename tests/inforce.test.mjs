// An order of the owner (a directive) binds until somebody closes it - or until it is over by itself: its expiry passed, or every lane it was
// given to was archived since (engine/lib/inforce.mjs). Nobody writes a record for either, so on 2026-12-22 38 of one project's 56 active orders were
// such, and every check-in read all 56 as binding. Here: the rule, the readers that tell an agent or the owner what binds (the duplicate check,
// DIRECTIVES.md, the Records rows, the window's Orders view; STATUS: status.test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ordersInForce, ordersOver } from '../engine/lib/inforce.mjs';
import { dupOf } from '../engine/lib/dupdirs.mjs';
import { recordWeights } from '../engine/lib/recordweight.mjs';
import { renderDirectives } from '../engine/lib/views.mjs';
import { record, loadState, RecordError } from '../engine/lib/records.mjs';
import { orderRows } from '../engine/dash/home.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

process.env.TZ = 'UTC';   // the day an order ran out is this PC's
const NOW = Date.parse('2026-12-22T12:00:00Z');
const dir = (id, data = {}, state = 'active') => ({ id, kind: 'directive', state, created: '2026-12-01T00:00:00Z', data: { text: `text of ${id}`, via: 'chat', ...data }, history: [] });
// a lane as the fold has it: made, then its last record (an archived one's is its archive)
const lane = (id, state, created = '2026-12-01T00:00:00Z', updated = '2026-12-02T00:00:00Z') => ({ id, kind: 'lane', state, created, updated, data: {}, history: [{ ev: 'create', ts: created }, { ev: state === 'archived' ? 'archive' : 'claim', ts: updated }] });
const fold = (...xs) => Object.fromEntries(xs.map(x => [x.id, x]));
const whys = items => [...ordersOver(items, NOW)].map(([id, o]) => [id, o.why]);

test('the rule: an order is over once its expiry passed or every lane it was given to is archived; everything else that is active binds', () => {
  const items = fold(lane('L:done', 'archived'), lane('L:open', 'active'), lane('L:parked', 'parked'), lane('L:a/far', 'archived'), lane('L:both', 'archived'), lane('L:a/both', 'active'),
    dir('DIR-1'), dir('DIR-2', { expires_utc: '2026-12-22T11:59:00Z' }), dir('DIR-3', { expires_utc: '2026-12-23T00:00:00Z' }),
    dir('DIR-4', { scope: ['done'] }), dir('DIR-5', { scope: ['L:done', 'open'] }), dir('DIR-6', { scope: ['parked'] }), dir('DIR-7', { scope: ['far', 'L:done'] }),
    dir('DIR-8', { scope: ['all workers'] }), dir('DIR-9', { scope: [] }), dir('DIR-10', { scope: ['both'] }), dir('DIR-11', { scope: ['done'] }, 'done'), { id: 'DIR-12', kind: 'directive', state: 'active', history: [] });
  assert.deepEqual(whys(items), [['DIR-2', 'ran out 2026-12-22'], ['DIR-4', 'its lane done is archived'], ['DIR-7', 'its lanes are archived']]);
  assert.deepEqual(ordersInForce(items, NOW).map(d => d.id), ['DIR-1', 'DIR-3', 'DIR-5', 'DIR-6', 'DIR-8', 'DIR-9', 'DIR-10', 'DIR-12'],
    'one open lane, a parked one, a scope that names no lane, a lane of that name open at another home: it still binds');
  items['L:done'].state = 'active';
  assert.ok(ordersInForce(items, NOW).some(d => d.id === 'DIR-4'), 'its lane is opened again: the order binds again');
  assert.deepEqual([ordersInForce(undefined, NOW), ordersOver(null, NOW).size], [[], 0]);
});

// A Fix all (data.fixall = its decision) asks for no more than the fixer runs the owner's taps approved. On 2026-12-23 6 of the 18 orders "in force"
// of one project were Fix alls whose runs had ended and been decided up to five weeks before: some of their findings had gone to no run, so no tap
// had given the last verdict that closes the record.
test('a Fix all is over once the fixer runs its taps approved have ended and each result has its verdict; one more approved run and it binds again', () => {
  const dec = (id, data) => ({ id, kind: 'decision', state: 'in-force', created: '2026-12-01T00:00:00Z', data });
  const order = (n, runs, ...rest) => [dir(`DIR-${n}`, { fixall: `DEC-${n}`, findings: ['F-1', 'F-2'] }), dec(`DEC-${n}`, { lane: 'fixall', runs }), ...rest];
  const run = (n, end = { outcome: 'done' }) => ({ id: `RUN-${n}`, kind: 'run', state: end ? 'exited' : 'running', created: '2026-12-01T01:00:00Z', ...(end ? { end } : {}), data: { lane: 'fixall', brief: `C:\\s\\fixer\\DIR-${n}-20261201T010000.brief.md` } });
  const said = n => dec(`DEC-${n}0`, { lane: 'fixall-result', directive: `DIR-${n}`, run: `RUN-${n}`, choice: 'discard', ids: ['F-1'] });
  const items = fold(...order(1, 1), ...order(2, 1, run(2, null)), ...order(3, 1, run(3)), ...order(4, 1, run(4), said(4)), ...order(5, 2, run(5), said(5)), ...order(6, 1, run(6, { outcome: 'crash' }), said(6)),
    ...order(8, 1, { ...run(8, null), state: 'lost' }));
  assert.deepEqual(whys(items), [['DIR-4', 'its fixer runs are done, their results decided']],
    'binds: no run yet, a run at work, a result that waits on its card, a second approved run to come, a crash (the tick starts it again), a lost run (it may come back)');
  items['DEC-7'] = dec('DEC-7', { lane: 'fixall', rest_of: 'DIR-4', runs: 1 });
  assert.equal(ordersOver(items, NOW).size, 0, 'the owner sends the fixer for the rest');
});

// an order that ended at 2026-11-27T00:00Z was over on the evening of the 26th in Chicago, and read "ran out 2026-11-27"
test('the day an order ran out is the day it was here', () => {
  process.env.TZ = 'America/Chicago';
  try { assert.deepEqual(whys(fold(dir('DIR-1', { expires_utc: '2026-11-27T00:00:00Z' }))), [['DIR-1', 'ran out 2026-11-26']]); } finally { process.env.TZ = 'UTC'; }
});

// Home a was paused on 12 December with its lanes open. Home b had taken four of them over, landed and archived them, and six orders to them still stood under "Your standing orders" (23 December)
test('the rule over two homes: a lane another home took over is open or archived as that home has it, not as the old copy of the first one says', () => {
  const at = d => `2026-12-${d}T12:00:00Z`, of = (...ls) => ordersInForce(fold(...ls, dir('DIR-1', { scope: ['x'] })), NOW).length === 1;
  assert.equal(of(lane('L:a/x', 'parked', at('01'), at('04')), lane('L:b/x', 'archived', at('05'), at('12'))), false, 'taken over, then archived there');
  assert.equal(of(lane('L:a/x', 'active', at('01'), at('04')), lane('L:b/x', 'active', at('05'), at('12'))), true, 'taken over and open there');
  assert.equal(of(lane('L:a/x', 'archived', at('01'), at('20')), lane('L:b/x', 'active', at('05'), at('12'))), true, 'the first home archives its old copy later: the lane goes on');
  assert.equal(of(lane('L:a/x', 'active', at('01'), at('20')), lane('L:b/x', 'archived', at('05'), at('12'))), true, 'the first home took it up again');
});

// DIR-b-43 was given to a lane three days after its archive (17 December) and read as over from its first minute: no check-in would have been told of it
test('an order given to a lane that had ended binds until somebody closes it: the lane\'s end ends only the orders older than it', () => {
  const at = d => `2026-12-${d}T12:00:00Z`, binds = (...ls) => ordersInForce(fold(...ls, { ...dir('DIR-1', { scope: ls.map(l => l.id) }), created: at('17') }), NOW).length === 1;
  const old = (...later) => { const l = lane('L:a/x', 'parked', at('01'), at('04')); for (const [ev, d] of later) { l.history.push({ ev, ts: at(d) }); Object.assign(l, { state: { archive: 'archived', unpark: 'active' }[ev] ?? l.state, updated: at(d) }); } return l; }, gone = lane('L:b/x', 'archived', at('05'), at('14'));
  assert.equal(binds(gone), true, 'archived three days before the order');
  assert.equal(binds(lane('L:x', 'archived', at('05'), at('20'))), false, 'archived three days after it');
  assert.equal(binds(gone, lane('L:y', 'archived', at('05'), at('20'))), true, 'two lanes, one of them archived before the order');
  assert.equal(binds(lane('L:y', 'archived', at('05'), at('20')), lane('L:z', 'archived', at('05'), at('21'))), false, 'two lanes, both archived after it');
  assert.equal(binds(old(), gone), true, 'taken over from another home and archived there before the order, the old copy still parked');
  assert.equal(binds(old(['archive', '20'], ['release', '21']), gone), true, 'the first home clears its old copy away after the order, and lets go of its hold: nothing of the order was done');
  assert.equal(binds(old(['unpark', '18'], ['archive', '20']), gone), false, 'the first home took the lane up again after the order, then archived it');
});

// DIR-44 ran out six days after it was given and read "stood 34 d", a day more every day (23 December)
test('how long an order stood in force ends with its own end: the expiry, the last archive of its lanes, the last verdict of a Fix all; whoever closes it later changes nothing', () => {
  const at = d => `2026-12-${d}T12:00:00Z`, closed = (day, d) => ({ ...d, state: 'revoked', history: [{ ev: 'create', ts: d.created }, { ev: 'revoke', ts: at(day) }] });
  const fixer = (n, ...ends) => [dir(`DIR-${n}`, { fixall: `DEC-${n}` }), { id: `DEC-${n}`, kind: 'decision', state: 'in-force', created: at('01'), data: { lane: 'fixall', runs: ends.length } },
    ...ends.flatMap(([ran, said], k) => [{ id: `RUN-${n}${k}`, kind: 'run', state: said ? 'exited' : 'killed', created: at('02'), ...(said ? { end: { outcome: 'done' } } : {}), history: [{ ev: said ? 'end' : 'kill', ts: at(ran) }], data: { lane: 'fixall', brief: `DIR-${n}-${k}.brief.md` } },
      ...(said ? [{ id: `DEC-${n}${k}`, kind: 'decision', state: 'in-force', created: at(said), data: { lane: 'fixall-result', directive: `DIR-${n}`, run: `RUN-${n}${k}` } }] : [])])];
  const items = fold(dir('DIR-1'), dir('DIR-2', { expires_utc: at('07') }), lane('L:x', 'archived', at('01'), at('04')), lane('L:y', 'archived', at('01'), at('09')), dir('DIR-3', { scope: ['x', 'y'] }),
    ...fixer(4, ['03', '11'], ['05', '06']), ...fixer(5, ['03', '06'], ['08', null]), closed('20', dir('DIR-6', { expires_utc: at('07') })), closed('10', dir('DIR-7', { expires_utc: at('19') })));
  const W = recordWeights(items, { now: NOW });
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => [`DIR-${n}`, W[`DIR-${n}`].stood_days]), [['DIR-1', 21], ['DIR-2', 6], ['DIR-3', 8], ['DIR-4', 10], ['DIR-5', 7], ['DIR-6', 6], ['DIR-7', 9]],
    'it binds: its age; ran out; the last of two lanes; the last verdict; a killed run waits for none; ran out, then revoked; revoked before it ran out');
});

test('the readers: a new order that says the same as one that is over is no duplicate; DIRECTIVES.md lists what is over apart, with the reason', () => {
  const text = 'never merge a stage before its checks are green', items = fold(lane('L:done', 'archived'), dir('DIR-1', { text, scope: ['done'] }), dir('DIR-2', { text: 'keep it short' }));
  assert.equal(dupOf(items, text, NOW), null);
  assert.equal(dupOf({ ...items, 'L:done': lane('L:done', 'active') }, text, NOW)?.id, 'DIR-1', 'while its lane is open it is the duplicate');
  const md = renderDirectives({ items }, NOW);
  assert.match(md, /^## Active \(1\)\n\n- DIR-2 /m);
  assert.match(md, /^## Over, though nobody closed them \(1\)\n\n- DIR-1 .* - over: its lane done is archived$/m);
  assert.doesNotMatch(renderDirectives({ items: fold(dir('DIR-2')) }, NOW), /Over/, 'none over: no section');
});

test('norn rec add directive: an expiry that is no date is refused (it would never pass)', () => {
  const s = mkTmp('norn-inforce-'), add = expires_utc => record(s, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'stop the bench', via: 'chat', expires_utc } }, { views: false });
  assert.throws(() => add('tomorrow'), e => e instanceof RecordError && /expires_utc "tomorrow" is no date/.test(e.message));
  const { id } = add('2026-12-24T18:00Z');
  assert.equal(loadState(s).items[id].data.expires_utc, '2026-12-24T18:00Z');
});

test('the dashboard: the Orders view lists the owner\'s orders that bind, never a Fix all; the Records page puts an order that is over with the ended ones, with why', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, R = (e, min = 0) => record(S, e, { views: false, now: () => new Date(Date.now() + min * 60000) }).id, add = (data, min) => R({ kind: 'directive', ev: 'create', by: 'owner', data: { via: 'chat', ...data } }, min);
    const had = (await f.get('/api/home?project=kestrel')).data.side.orders.length;
    R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gone' } }, -9 * 1440);
    const over = add({ text: 'gone lane: land it first', scope: ['gone'] }, -9 * 1440); R({ kind: 'lane', ev: 'archive', id: 'L:gone', by: 'owner', data: { why: 'done' } }, -2 * 1440);
    const ran = add({ text: 'no merges tonight', expires_utc: '2026-01-01T00:00Z' }), fix = add({ text: 'Fix all', fixall: 'DEC-1', findings: ['F-1'] }), binds = add({ text: 'small commits' });
    const side = (await f.get('/api/home?project=kestrel')).data.side, ids = side.orders.map(o => o.id);
    assert.deepEqual([ids.length, ids.includes(binds), side.orders_more], [had + 1, true, 0]);
    for (const id of [over, ran, fix]) assert.ok(!ids.includes(id), id);
    const d = (await f.get('/api/records?project=kestrel')).data, row = id => d.directives.find(r => r.id === id);
    assert.deepEqual([row(over).over, row(ran).over, row(binds).over, row(fix).over], ['its lane gone is archived', 'ran out 2026-01-01', undefined, undefined]);
    const shown = async q => (await f.get(`/api/records?project=kestrel&${q}`)).data.directives.map(r => r.id);
    assert.ok((await shown('group=ended')).includes(over)); assert.ok(!(await shown('group=force')).includes(over));
    const { record: whole } = (await f.get(`/api/record?project=kestrel&id=${over}`)).data, ages = w => [w.age_days, w.stood_days];
    assert.equal(whole.over, 'its lane gone is archived');
    assert.deepEqual([ages(row(over).weight), ages(whole.weight)], [[9, 7], [9, 7]], 'given nine days ago, its lane archived two days ago: it stood seven days, on its row and in its drawer');
    for (let n = 0; n < 9; n++) add({ text: `order number ${n}` }, n + 1);
    const more = (await f.get('/api/home?project=kestrel')).data.side;
    assert.deepEqual([more.orders.map(o => o.text), more.orders_more], [[8, 7, 6, 5, 4, 3, 2, 1].map(n => `order number ${n}`), had + 2], 'the newest eight');
    assert.match(orderRows(more), new RegExp(`${had + 2} older: the Records page lists them`));
  } finally { await f.done(); }
});
