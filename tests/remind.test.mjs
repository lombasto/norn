// controller-window H4 (PLAN sec. 6 H4): a timed promise of the chat ("re-evaluate in about 6 hrs") is a reminder record, never a memory:
// norn_remind writes it (profile chat, tier 1), lists and cancels it; the tick fires it once when it is due, and that fire is one wake
// event on E1's path (chatevents.mjs eventsSince) - the chat's own writes (setting, cancelling) are no news.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handle, context } from '../engine/lib/mcp.mjs';
import { tierOf, drain } from '../engine/lib/chatact.mjs';
import { remindAt, fireDue, eventsSince } from '../engine/lib/chatevents.mjs';
import { tick } from '../engine/lib/tick.mjs';
import { record, loadState, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const MIN = 60000, iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const ctxOf = state => context({ state, project: null, profile: 'chat', client: 'chat', env: {}, cli: () => 0, approvalMs: 60000, pollMs: 10, notifyFn: () => {} });
let n = 0;
const call = async (ctx, a = {}) => (await handle({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name: 'norn_remind', arguments: a } }, ctx)).result;
const txt = r => r.content.map(c => c.text).join('\n');
const rems = s => Object.values(loadState(s).items).filter(i => i.kind === 'reminder');
const logs = s => ({ recs: readEvents(recordsFile(s, 'question')), runs: readEvents(recordsFile(s, 'run')), dlvs: readEvents(recordsFile(s, 'deliverable')) });

test('H4 norn_remind { in | at, text } writes a reminder record (the controller, via the chat); a bad time is refused, nothing written', async () => {
  const s = mkTmp('meta-remind-'), ctx = ctxOf(s), t0 = Date.now();
  const r = await call(ctx, { in: '6h', text: 're-evaluate the rate hold' });
  assert.ok(!r.isError, txt(r));
  const [rem] = rems(s);
  assert.match(rem.id, /^REM-/); assert.equal(rem.state, 'open');
  assert.deepEqual([rem.by, rem.data.via, rem.data.text], ['controller', 'chat:chat', 're-evaluate the rate hold']);
  assert.ok(Math.abs(Date.parse(rem.data.at) - (t0 + 360 * MIN)) < 2 * MIN, rem.data.at);
  assert.match(txt(r), new RegExp(`${rem.id} .*${rem.data.at}`));
  // the owner's card: "looks again at 2026-12-16T19:56:33Z" stood there, six hours off what their clock would show
  const at = new Date(rem.data.at), two = k => String(k).padStart(2, '0');
  assert.deepEqual((await drain(s)).filter(l => l.kind === 'done').map(l => l.title), [`${rem.id}: the controller looks again on ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} at ${two(at.getHours())}:${two(at.getMinutes())}`]);
  for (const a of [{ in: '6h' }, { text: 'x' }, { in: '6h', at: iso(t0 + 60 * MIN), text: 'x' }, { in: 'soon', text: 'x' }, { at: iso(t0 - 60 * MIN), text: 'x' },
    { in: '45d', text: 'x' }, { at: 'tomorrow', text: 'x' }, { at: '2030-01-01T10:00', text: 'x' }, { in: '6h', text: '   ' }]) {
    const b = await call(ctx, a);
    assert.ok(b.isError, JSON.stringify(a));
  }
  assert.equal(rems(s).length, 1, 'a refused call writes nothing');
  const now = Date.parse('2030-01-01T00:00:00Z');
  assert.equal(remindAt({ in: '1h30m' }, now), '2030-01-01T01:30:00Z');
  assert.equal(remindAt({ in: '2d' }, now), '2030-01-03T00:00:00Z');
  assert.equal(remindAt({ at: '2030-01-02T03:04Z' }, now), '2030-01-02T03:04:00Z');
  assert.deepEqual([tierOf('norn_remind', {}), tierOf('norn_remind', { in: '1h', text: 'x' }), tierOf('norn_remind', { cancel: 'REM-1' })], [0, 1, 1]);
});

test('H4 a reminder is listed and can be cancelled; a cancelled one never fires', async () => {
  const s = mkTmp('meta-remind-'), ctx = ctxOf(s);
  await call(ctx, { in: '2h', text: 'check the PR' });
  await call(ctx, { in: '30m', text: 'look at the gate' });
  const [a, b] = rems(s).map(x => x.id);
  assert.match(txt(await call(ctx, {})), new RegExp(`${b} .*look at the gate[\\s\\S]*${a} .*check the PR`), 'listed, the soonest first');
  const c = await call(ctx, { cancel: a });
  assert.ok(!c.isError, txt(c));
  assert.equal(loadState(s).items[a].state, 'cancelled');
  assert.doesNotMatch(txt(await call(ctx, {})), /check the PR/);
  assert.ok((await call(ctx, { cancel: a })).isError, 'cancelled already');
  assert.ok((await call(ctx, { cancel: 'Q-1' })).isError, 'not a reminder');
  assert.deepEqual(fireDue(s, { now: Date.now() + 3 * 3600e3 }), [b], 'the cancelled one does not fire');
  assert.match(txt(await call(ctx, {})), /no open reminders/);
});

test('H4 a reminder due at T fires once at T, not before, and is ONE wake event of the chat', async () => {
  const s = mkTmp('meta-remind-'), ctx = ctxOf(s);
  await call(ctx, { in: '1h', text: 're-evaluate in about 6 hrs' });
  const [rem] = rems(s), T = Date.parse(rem.data.at);
  const cur = eventsSince(null, logs(s)).cursor;   // the chat's first look
  assert.deepEqual(fireDue(s, { now: T - MIN }), [], 'not before T');
  assert.deepEqual(eventsSince(cur, logs(s)).events, [], "setting it is the chat's own write: no news");
  assert.deepEqual(fireDue(s, { now: T }), [rem.id]);
  assert.deepEqual(fireDue(s, { now: T + MIN }), [], 'once');
  const { events, cursor } = eventsSince(cur, logs(s));
  assert.equal(events.length, 1); assert.equal(events[0].cls, 'wake');
  assert.match(events[0].line, new RegExp(`^- ${rem.id} reminder due at ${rem.data.at}: "re-evaluate in about 6 hrs"`));
  assert.deepEqual(eventsSince(cursor, logs(s)).events, [], 'read once');
  assert.equal(loadState(s).items[rem.id].state, 'fired');
});

test('H4 the tick fires a due reminder (a dry tick of a bare project)', () => {
  const t = mkTmp('meta-remind-t-'), state = path.join(t, 'state', 'demo'), wt = path.join(t, 'wt');
  for (const d of [state, path.join(t, 'state', 'locks'), wt]) fs.mkdirSync(d, { recursive: true });
  const due = record(state, { kind: 'reminder', ev: 'create', by: 'controller', data: { at: iso(Date.now() - MIN), text: 'look again' } }).id;
  const later = record(state, { kind: 'reminder', ev: 'create', by: 'controller', data: { at: iso(Date.now() + 60 * MIN), text: 'later' } }).id;
  const project = { name: 'demo', root: wt, state, ledger: path.join(t, 'progress.md'), policy: {} };
  tick({ project, machine: {}, budget: {}, reason: 'test', dry: true, mergeq: false, fix: false, slop: false, tests: false, overlap: false, derelicts: false });
  const it = loadState(state).items;
  assert.deepEqual([it[due].state, it[later].state], ['fired', 'open']);
  assert.match(fs.readFileSync(path.join(state, 'tick.log'), 'utf8'), new RegExp(`reminder ${due} due`));
});
