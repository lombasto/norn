// An order of the owner (a directive) binds until somebody closes it - or until it is over by itself: its expiry passed, or every lane it was
// given to is archived (engine/lib/inforce.mjs). Nobody writes a record for either, so on 2026-12-22 38 of one project's 56 active orders were
// such, and every check-in read all 56 as binding. Here: the rule, the readers that tell an agent or the owner what binds (the duplicate check,
// DIRECTIVES.md, the Records rows, the window's Orders view; STATUS: status.test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ordersInForce, ordersOver } from '../engine/lib/inforce.mjs';
import { dupOf } from '../engine/lib/dupdirs.mjs';
import { renderDirectives } from '../engine/lib/views.mjs';
import { record, loadState, RecordError } from '../engine/lib/records.mjs';
import { orderRows } from '../engine/dash/home.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const dir = (id, data = {}, state = 'active') => ({ id, kind: 'directive', state, created: '2026-12-01T00:00:00Z', data: { text: `text of ${id}`, via: 'chat', ...data }, history: [] });
const lane = (id, state) => ({ id, kind: 'lane', state, data: {} });
const fold = (...xs) => Object.fromEntries(xs.map(x => [x.id, x]));

test('the rule: an order is over once its expiry passed or every lane it was given to is archived; everything else that is active binds', () => {
  const items = fold(lane('L:done', 'archived'), lane('L:open', 'active'), lane('L:parked', 'parked'), lane('L:a/far', 'archived'), lane('L:both', 'archived'), lane('L:a/both', 'active'),
    dir('DIR-1'), dir('DIR-2', { expires_utc: '2026-12-22T11:59:00Z' }), dir('DIR-3', { expires_utc: '2026-12-23T00:00:00Z' }),
    dir('DIR-4', { scope: ['done'] }), dir('DIR-5', { scope: ['L:done', 'open'] }), dir('DIR-6', { scope: ['parked'] }), dir('DIR-7', { scope: ['far', 'L:done'] }),
    dir('DIR-8', { scope: ['all workers'] }), dir('DIR-9', { scope: [] }), dir('DIR-10', { scope: ['both'] }), dir('DIR-11', { scope: ['done'] }, 'done'), { id: 'DIR-12', kind: 'directive', state: 'active', history: [] });
  assert.deepEqual([...ordersOver(items, NOW)], [['DIR-2', 'ran out 2026-12-22'], ['DIR-4', 'its lane done is archived'], ['DIR-7', 'its lanes are archived']]);
  assert.deepEqual(ordersInForce(items, NOW).map(d => d.id), ['DIR-1', 'DIR-3', 'DIR-5', 'DIR-6', 'DIR-8', 'DIR-9', 'DIR-10', 'DIR-12'],
    'one open lane, a parked one, a scope that names no lane, a lane of that name open at another home: it still binds');
  items['L:done'].state = 'active';
  assert.ok(ordersInForce(items, NOW).some(d => d.id === 'DIR-4'), 'its lane is opened again: the order binds again');
  assert.deepEqual([ordersInForce(undefined, NOW), ordersOver(null, NOW).size], [[], 0]);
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
    R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gone' } }); R({ kind: 'lane', ev: 'archive', id: 'L:gone', by: 'owner', data: { why: 'done' } });
    const had = (await f.get('/api/home?project=kestrel')).data.side.orders.length;
    const over = add({ text: 'gone lane: land it first', scope: ['gone'] }), ran = add({ text: 'no merges tonight', expires_utc: '2026-01-01T00:00Z' }), fix = add({ text: 'Fix all', fixall: 'DEC-1', findings: ['F-1'] }), binds = add({ text: 'small commits' });
    const side = (await f.get('/api/home?project=kestrel')).data.side, ids = side.orders.map(o => o.id);
    assert.deepEqual([ids.length, ids.includes(binds), side.orders_more], [had + 1, true, 0]);
    for (const id of [over, ran, fix]) assert.ok(!ids.includes(id), id);
    const d = (await f.get('/api/records?project=kestrel')).data, row = id => d.directives.find(r => r.id === id);
    assert.deepEqual([row(over).over, row(ran).over, row(binds).over, row(fix).over], ['its lane gone is archived', 'ran out 2026-01-01', undefined, undefined]);
    const shown = async q => (await f.get(`/api/records?project=kestrel&${q}`)).data.directives.map(r => r.id);
    assert.ok((await shown('group=ended')).includes(over)); assert.ok(!(await shown('group=force')).includes(over));
    assert.equal((await f.get(`/api/record?project=kestrel&id=${over}`)).data.record.over, 'its lane gone is archived');
    for (let n = 0; n < 9; n++) add({ text: `order number ${n}` }, n + 1);
    const more = (await f.get('/api/home?project=kestrel')).data.side;
    assert.deepEqual([more.orders.map(o => o.text), more.orders_more], [[8, 7, 6, 5, 4, 3, 2, 1].map(n => `order number ${n}`), had + 2], 'the newest eight');
    assert.match(orderRows(more), new RegExp(`${had + 2} older: the Records page lists them`));
  } finally { await f.done(); }
});
