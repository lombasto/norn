// Batch invariants: implicit lane events, local-only writes and cross-home order.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KINDS, record, recordAsync, loadState, loadShared, fold, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { VIEW_FILES } from '../engine/lib/views.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const write = (s, e) => record(s, { by: 'checkin', ...e }, { views: false });
const question = { kind: 'question', ev: 'create', data: { title: 'Which?', lane: 'x', blocks: ['x'], options: [] } };
const decision = { kind: 'decision', ev: 'create', data: { lane: 'x', question: 'new board layout', choice: 'blue', why: 'contrast', on_runs: [] } };
function homes() {
  const a = mkTmp('batch-'), b = path.join(a, 'homes', 'b');
  fs.mkdirSync(b, { recursive: true });
  for (const [s, id] of [[a, 'a'], [b, 'b']]) fs.writeFileSync(path.join(s, 'home.json'), JSON.stringify({ id, bare_home: 'a' }));
  return { a, b };
}

for (const reverse of [false, true]) for (const ev of ['withdraw', 'apply', 'supersede', 'decision']) test(`two blockers, ${ev}, reverse=${reverse}`, () => {
  const s = mkTmp('blocks-');
  const lane = write(s, { kind: 'lane', ev: 'create', data: { name: 'x' } }).id;
  const ids = [write(s, question).id, write(s, question).id];
  const [id, next] = reverse ? ids.reverse() : ids;
  if (ev === 'decision') write(s, { ...decision, data: { ...decision.data, answers: id, owner_words: 'blue' } });
  else {
    if (ev === 'apply') write(s, { kind: 'question', ev: 'answer', id, by: 'owner', data: { via: 'dashboard', text: 'blue' } });
    const data = ev === 'apply' ? { refs: ['DEC-1'] } : ev === 'supersede'
      ? { why: 'another', by: write(s, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'stop', via: 'cli' } }).id } : {};
    write(s, { kind: 'question', ev, id, data });
  }
  const l = loadState(s).items[lane];
  assert.deepEqual([l.state, l.park.q], ['parked', next]);
  write(s, { kind: 'question', ev: 'withdraw', id: next });
  assert.equal(loadState(s).items[lane].state, 'active');
});

test('closing a question leaves a manual park alone', () => {
  const s = mkTmp('manual-'), id = write(s, { kind: 'lane', ev: 'create', data: { name: 'x' } }).id;
  write(s, { kind: 'lane', ev: 'park', id, data: { why: 'manual' } });
  write(s, { kind: 'question', ev: 'withdraw', id: write(s, question).id });
  assert.equal(loadState(s).items[id].park.why, 'manual');
  assert.equal(loadState(s).items[id].state, 'parked');
});

test('local reminders never publish over shared question, decision and directive views', async () => {
  const { a, b } = homes();
  write(b, question); write(b, decision);
  write(b, { kind: 'directive', ev: 'create', by: 'owner', data: { via: 'cli', text: 'remote' } });
  record(a, { ...question, by: 'controller' });
  const views = () => ['questions', 'decisions', 'directives'].map(k => fs.readFileSync(path.join(a, 'views', VIEW_FILES[k]), 'utf8'));
  const before = views();
  ['Q-b-1', 'DEC-b-1', 'DIR-b-1'].forEach((id, i) => assert.ok(before[i].includes(id)));
  const data = { at: new Date().toISOString(), text: 'wake' };
  const { id } = record(a, { kind: 'reminder', ev: 'create', by: 'controller', data });
  assert.deepEqual(views(), before);
  await recordAsync(a, { kind: 'reminder', ev: 'fire', by: 'tick', id, data });
  assert.deepEqual(views(), before);
  assert.equal(loadShared(a, 'reminder').items[id].state, 'fired');
});

test('a local batch plans each creation once and a rejected suffix publishes nothing', () => {
  const s = mkTmp('batch-'), events = Array.from({ length: 12 }, () => ({ ...decision, by: 'checkin' }));
  // A pre-existing lane is visited by the initial fold, never by any of the new decision steps.
  const lane = write(s, { kind: 'lane', ev: 'create', data: { name: 'x' } });
  const def = KINDS.lane.events.create, { to } = def;
  let visits = 0;
  Object.defineProperty(def, 'to', { get() { visits++; return to; }, configurable: true });
  try {
    const out = record(s, events, { views: false });
    assert.equal(visits, 1);
    assert.deepEqual(out.map(e => e.id), events.map((_, i) => `DEC-${i + 1}`));
    const read = () => readEvents(recordsFile(s, 'decision'));
    assert.deepEqual(fold([lane, ...out]), fold(read()));
    assert.throws(() => record(s, [...events, { ...events[0], data: {} }], { views: false }), /lane/);
    assert.deepEqual(read(), [lane, ...out]);
  } finally { Object.defineProperty(def, 'to', { value: to, writable: true, configurable: true }); }
});
