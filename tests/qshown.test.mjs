// answer-pending S1 (RM-a-88): qShown words a question from the view alone - the state as today, `waiting` (answered here, its home has
// not committed it yet) or `refused` (its home refused the answer from here, the question is open again) - and says which list of this
// home it belongs to; asksOwner is the one "does it need the owner" test. Pure functions: synthetic views, no fold, no files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { qShown, asksOwner } from '../engine/lib/qshown.mjs';

const q = (state = 'open') => ({ id: 'Q-b-79', kind: 'question', state, data: { title: 't' } });
const wait = { home: 'b', choice: 'b', ts: '2026-12-01T12:23:51Z', seq: 1494 };
const why = 'your answer on Q-b-79 was not applied on home b: Q-b-79 is withdrawn';

test('waiting: the short and long words, the time through the caller\'s formatter, the resolved list; not asking the owner', () => {
  const v = { waits: { 'Q-b-79': wait }, refusals: {} };
  assert.deepEqual(qShown(v, q()), { key: 'waiting', list: 'resolved', home: 'b', choice: 'b', ts: wait.ts, seq: 1494,
    short: 'answered here (b), waiting for home b', long: 'answered here 2026-12-01T12:23:51Z: (b); waiting for home b' });
  assert.equal(qShown(v, q(), { time: () => '12:23' }).long, 'answered here 12:23: (b); waiting for home b');
  assert.equal(asksOwner(v, q()), false);
  const t = { waits: { 'Q-b-79': { ...wait, choice: null } } };
  assert.deepEqual([qShown(t, q()).short, qShown(t, q(), { time: () => '12:23' }).long], ['answered here, waiting for home b', 'answered here 12:23; waiting for home b']);
});

test('refused: open again with the owning home\'s why, the open list, asking the owner; a newer wait wins over an old refusal', () => {
  const v = { waits: {}, refusals: { 'Q-b-79': { home: 'b', why, ts: '2026-12-01T13:00:00Z' } } };
  assert.deepEqual(qShown(v, q()), { key: 'refused', list: 'open', home: 'b', why, ts: '2026-12-01T13:00:00Z',
    short: 'open again: home b refused the answer', long: `open again: ${why}` });
  assert.equal(asksOwner(v, q()), true);
  assert.equal(qShown({ ...v, waits: { 'Q-b-79': wait } }, q()).key, 'waiting');
});

test('any other case reads its state as today: a plain open question, a solo view without waits, a refusal on a question no longer open', () => {
  assert.deepEqual(qShown({ items: {} }, q()), { key: 'open', list: 'open', short: 'open', long: 'open' });
  assert.equal(asksOwner({}, q()), true);
  const v = { refusals: { 'Q-b-79': { home: 'b', why, ts: 'x' } } };
  for (const s of ['answered', 'applied', 'withdrawn', 'superseded']) {
    assert.deepEqual(qShown(v, q(s)), { key: s, list: 'resolved', short: s, long: s }, s);
    assert.equal(asksOwner(v, q(s)), false, s);
  }
});
