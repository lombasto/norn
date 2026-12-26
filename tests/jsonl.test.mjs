// A full disk or a power cut leaves the last line of a log half written (engine/lib/jsonl.mjs). A log that is only read from goes on without
// that line, and its next line is one of its own: one torn line of slop/checks.jsonl stopped every merge check, one of orders.jsonl every
// order, until somebody edited the file. A record log refuses to be read until its end is whole again, and mendLogs (the tick's) makes it
// whole: the half line is kept beside it, never guessed at.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { jsonLines, appendLines, appendLinesAsync, endsWhole, mendTail } from '../engine/lib/jsonl.mjs';
import { mendLogs, readEvents, record, recordsFile } from '../engine/lib/records.mjs';
import { hostWrite, storedCheck, voiceReadsToday, fixOff, slopLandings, slopAnswers } from '../engine/lib/slop/host.mjs';
import { readOrders, ordersFile } from '../engine/lib/orders.mjs';
import { flushNotices } from '../engine/lib/notify.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const file = text => { const f = path.join(mkTmp('meta-jsonl-'), 'x.jsonl'); if (text !== undefined) fs.writeFileSync(f, text); return f; };
const read = f => fs.readFileSync(f, 'utf8');

test('appendLines: a row goes on a line of its own behind a half-written one; the reader leaves that one out', async () => {
  for (const add of [appendLines, appendLinesAsync]) {
    const f = file('{"n":1}\n{"n":');
    await add(f, [{ n: 2 }, { n: 3 }]); await add(f, [{ n: 4 }]); await add(f, []);
    assert.equal(read(f), '{"n":1}\n{"n":\n{"n":2}\n{"n":3}\n{"n":4}\n');
    assert.deepEqual(jsonLines(read(f)).map(x => x.n), [1, 2, 3, 4]);
    const fresh = file();
    await add(fresh, [{ n: 1 }]); assert.equal(read(fresh), '{"n":1}\n', 'a missing file: no empty first line');
  }
  assert.deepEqual(jsonLines(null), []);
});

test('mendTail: a half line is cut off and kept in <log>.torn; a whole line that lacks its break gets it; a whole, an empty and a missing log stay', () => {
  const f = file('{"n":1}\n{"n":2,"wor');
  assert.equal(endsWhole(f), false);
  assert.equal(mendTail(f), 11); assert.equal(read(f), '{"n":1}\n'); assert.equal(read(f + '.torn'), '{"n":2,"wor\n');
  assert.equal(mendTail(f), 0); assert.equal(read(f + '.torn'), '{"n":2,"wor\n', 'once');
  const zeros = file('{"n":1}\n\0\0\0\0');   // what a power cut leaves of a write NTFS had not finished
  assert.equal(mendTail(zeros), 4); assert.equal(read(zeros), '{"n":1}\n');
  const all = file('{"n":');
  assert.equal(mendTail(all), 5); assert.equal(read(all), '');
  const unbroken = file('{"n":1}\n{"n":2}');
  assert.equal(mendTail(unbroken), 0); assert.equal(read(unbroken), '{"n":1}\n{"n":2}\n'); assert.equal(fs.existsSync(unbroken + '.torn'), false);
  for (const t of ['{"n":1}\n', '', undefined]) { const w = file(t); assert.equal(mendTail(w), 0); assert.equal(fs.existsSync(w) ? read(w) : undefined, t); }
});

test('mendLogs: a torn record log is refused by its readers and writers until it is mended; then the next event lands; a bad line inside a log stays an error', () => {
  const state = mkTmp('meta-mend-'), run = recordsFile(state, 'run'), start = () => record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x' } }).id;
  assert.equal(start(), 'RUN-1');
  fs.appendFileSync(run, '{"seq":2,"kind":"run","ev":"en');
  assert.throws(() => readEvents(run), /torn last line/); assert.throws(start, /torn last line/);
  assert.deepEqual(mendLogs(state), [{ file: 'runs.jsonl', cut: 30 }]);
  assert.deepEqual(readEvents(run).map(e => e.id), ['RUN-1']); assert.equal(start(), 'RUN-2');
  assert.deepEqual(mendLogs(state), []);
  fs.writeFileSync(run, '{ torn\n' + read(run));
  assert.deepEqual(mendLogs(state), [], 'not its last line: nobody guesses'); assert.throws(() => readEvents(run), /line 1 is not JSON/);
});

test('a torn line in a log of the checks, the orders or the notices costs that line, not the readers', async () => {
  const state = mkTmp('meta-jsonlread-'), at = new Date().toISOString(), tear = f => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, '{"half":'); };
  const check = head => hostWrite(state, { type: 'check', branch: 'feat/x', base: 'b', head, hash: 'r', at, blocks: [], findings: [], voice_reads: 1 });
  for (const n of ['checks', 'landings', 'answers', 'outcomes']) tear(path.join(state, 'slop', `${n}.jsonl`));
  check('h1');
  assert.equal(storedCheck(state, { branch: 'feat/x', base: 'b', head: 'h1', hash: 'r' }).head, 'h1'); assert.equal(voiceReadsToday(state), 1);
  hostWrite(state, { type: 'landings', points: [{ sha: 's1' }] });
  assert.deepEqual(slopLandings(state), [{ sha: 's1' }]); assert.deepEqual(slopAnswers(state), []); assert.equal(fixOff(state).size, 0);
  tear(ordersFile(state)); fs.appendFileSync(ordersFile(state), '\n{"ev":"queue","run":"RUN-1"}\n');
  assert.deepEqual(readOrders(state).map(o => o.run), ['RUN-1']);
  const batch = path.join(state, 'notify-batch.jsonl');
  tear(batch); fs.appendFileSync(batch, `\n${JSON.stringify({ ts: at, title: 'DEC-9 ruled', body: 'b' })}\n`);
  assert.deepEqual((({ sent, count }) => ({ sent, count }))(await flushNotices({ state, force: true, machine: { notify: { backend: 'none' } } })), { sent: true, count: 1 });
});
