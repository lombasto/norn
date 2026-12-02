// inbox-thread D1 fault 3 (sappers Q-76, 2026-12-02): the owner's thread message had two answerers who did not know of each other -
// the check-in the gate woke for it (gate.mjs: an unanswered thread message is a MAJOR wake; CHECKIN.md: reply in the thread) and the
// hand-run controller, polling on its own. At 20:19:10Z both replied to message #734 (#735 by checkin RUN-609 with new options,
// #736 by the controller with a proposed ruling). Nothing recorded that a controller had seen the message, so the page could not
// say it either. Chosen form (NOTES-D1 DECIDED-3, the lane hold's first-writer-wins pattern): the answerer marks the message seen;
// the thread shows it; while that mark is fresh another writer's reply is refused (exit 5, as a held lane's), naming who holds it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { record, loadState, RecordError, HELD_EXIT } from '../engine/lib/records.mjs';
import { threadOf, unanswered } from '../engine/lib/qthread.mjs';
import { mkTmp } from './helpers/tmp.mjs';

function said() {
  const st = mkTmp('meta-q-seen-');
  record(st, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'p3' } });
  record(st, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which ores?', lane: 'p3', options: [{ key: 'a', text: 'three' }, { key: 'b', text: 'four' }] } });
  const m = record(st, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'need more than 3-4 types', via: 'dashboard' } });
  return { st, seq: m.seq };
}

test('the controller marks the owner\'s message seen: the thread carries who saw it and when; the message still waits for its reply', () => {
  const { st, seq } = said();
  record(st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'controller', data: { seq } });
  const q = loadState(st).items['Q-1'], seen = threadOf(q).filter(x => x.ev === 'seen');
  assert.equal(seen.length, 1); assert.equal(seen[0].who, 'controller');
  assert.deepEqual(unanswered(q).map(x => x.text), ['need more than 3-4 types'], 'seen is no reply');
});

test('one answerer: while the controller\'s seen mark is fresh a check-in\'s reply to that message is refused (exit 5, naming the controller); with no mark it is taken', () => {
  const a = said();
  record(a.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'controller', data: { seq: a.seq } });
  assert.throws(() => record(a.st, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'checkin', data: { text: 'new choices', options: [{ key: 'c', text: 'twelve' }] } }),
    e => e instanceof RecordError && e.code === HELD_EXIT && /controller/.test(e.message));
  const b = said();
  assert.doesNotThrow(() => record(b.st, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'checkin', data: { text: 'taken in' } }));
});
