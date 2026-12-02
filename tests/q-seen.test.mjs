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

// inbox-thread S3: the rest of "one answerer" - the gate, the CLI, a late mark, first writer wins on the mark itself
import { readEvents, recordsFile } from '../engine/lib/records.mjs';
import { facts } from '../engine/lib/gate.mjs';
import { main } from '../engine/bin/norn.mjs';

test('the gate: a message the controller saw is no wake while its mark is fresh; past the lease (or seen only by a check-in) it wakes', () => {
  const { st, seq } = said(), t0 = Date.now(), wake = at => [...facts(readEvents(recordsFile(st, 'question')), [], { at })].filter(x => x.startsWith('thread:'));
  assert.deepEqual(wake(t0), [`thread:Q-1:${seq}`], 'unseen: a wake');
  const m = record(st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'controller', data: { seq } });
  assert.ok(Math.abs(Date.parse(m.data.until) - Date.parse(m.ts) - 10 * 60000) <= 1000, `no until given: the lease is policy.inbox.seen_min's default, 10 min (${m.ts} -> ${m.data.until})`);
  assert.deepEqual(wake(t0 + 60000), [], 'the controller holds it: no check-in is woken for it');
  assert.deepEqual(wake(Date.parse(m.data.until) + 1000), [`thread:Q-1:${seq}`], 'the lease ran out with no reply: a check-in is woken');
  const b = said();
  record(b.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'checkin', data: { seq: b.seq } });
  assert.equal([...facts(readEvents(recordsFile(b.st, 'question')), [], { at: t0 + 60000 })].filter(x => x.startsWith('thread:')).length, 1, 'a check-in\'s mark is no reason to skip');
});

test('first writer wins on the mark: another writer\'s seen while a fresh one stands is refused (exit 5); a mark on a message that already has a reply is refused naming that reply; the holder\'s reply ends the hold', () => {
  const a = said();
  record(a.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'checkin', data: { seq: a.seq } });
  assert.throws(() => record(a.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'controller', data: { seq: a.seq } }), e => e.code === HELD_EXIT && /check-in/.test(e.message));
  assert.doesNotThrow(() => record(a.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'checkin', data: { seq: a.seq } }), 'the holder marks again: its lease is extended');
  record(a.st, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'checkin', data: { text: 'twelve, fourteen, sixteen' } });
  assert.throws(() => record(a.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'controller', data: { seq: a.seq } }), e => e.code === 2 && /already has a reply .*checkin/.test(e.message));
  assert.doesNotThrow(() => record(a.st, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'controller', data: { text: 'a note after it' } }), 'no message waits: the hold ended with the reply');
  assert.throws(() => record(a.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'controller', data: { seq: 1 } }), e => e.code === 2 && /not an owner message/.test(e.message));
  assert.throws(() => record(a.st, { kind: 'question', ev: 'seen', id: 'Q-1', by: 'dashboard', data: { seq: a.seq } }), e => e.code === 2 && /may not question seen/.test(e.message));
});

test('norn rec seen Q-n marks the newest waiting message; a check-in\'s reply then exits 5 naming the controller and the time; nothing waiting = a usage error', () => {
  const { st, seq } = said();
  const cli = (args, as) => { const out = [], err = []; const c = main(['rec', ...args, '--state', st, '--as', as], {}, x => out.push(x), x => err.push(x)); return { c, out: out.join('\n'), err: err.join('\n') }; };
  const s = cli(['seen', 'Q-1'], 'controller');
  assert.equal(s.c, 0, s.err); assert.match(s.out, /^Q-1 open$/);
  const mark = threadOf(loadState(st).items['Q-1']).find(x => x.ev === 'seen');
  assert.equal(mark.of, seq); assert.equal(mark.who, 'controller');
  const r = cli(['reply', 'Q-1', '--text', 'new choices', '--option', 'c|twelve'], 'checkin');
  assert.equal(r.c, HELD_EXIT); assert.match(r.err.split('\n').at(-1), /^error: .*seen by the controller at \d\d:\d\dZ/);
  assert.equal(cli(['reply', 'Q-1', '--text', 'eight, ten or twelve', '--option', 'c|twelve'], 'controller').c, 0);
  const n = cli(['seen', 'Q-1'], 'controller');
  assert.equal(n.c, 2); assert.match(n.err, /no owner message waits for a reply/);
});
