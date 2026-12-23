// run-chain S1: one list says which run continues another (engine/lib/runchain.mjs CONTINUES), and a run reads the mail of every run it
// continues through every field it carries. MAIL-b-348: a decision mailed to a queued resume was never read - the run that filled it named
// the queue entry as from_queue and the ended run as resume_of, and the mailbox took only the first. Temp state dirs only; no CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { record, RecordError, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { endEv, endMs, runEnd } from '../engine/lib/runchain.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const tmp = () => mkTmp('meta-runchain-');
const rec = (s, e, run = null) => record(s, e, { run });
const startRun = (s, data = {}) => rec(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', lane: 'demo', ...data } }).id;
const queueRun = (s, data = {}) => rec(s, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'fake', lane: 'demo', ...data } }).id;
const end = (s, id, outcome) => rec(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome, exit: 0 } });
const send = (s, to) => rec(s, { kind: 'mail', ev: 'create', by: 'checkin', data: { subject: 'S', body: 'hello', from: 'role:checkin', to } }).id;
const deliver = (s, m, run) => rec(s, { kind: 'mail', ev: 'deliver', id: m, by: 'worker', data: { run, via: 'hook' } }, run);
const ack = (s, m, run) => rec(s, { kind: 'mail', ev: 'ack', id: m, by: 'worker', data: {} }, run);
const refused = (fn, re) => assert.throws(fn, e => e instanceof RecordError && e.code === 2 && (!re || re.test(e.message)), String(re));

test('a queued resume that got a mail before it started: the run that filled it (from_queue beside resume_of) delivers and acks it', () => {
  const s = tmp(), r0 = startRun(s, { stage: 'S1' });
  end(s, r0, 'handoff');
  const q = queueRun(s, { stage: 'S1', resume_of: r0 }), m = send(s, q);
  const r = startRun(s, { stage: 'S1', from_queue: q, resume_of: r0 });
  rec(s, { kind: 'run', ev: 'fill', id: q, by: 'launcher', data: { next: r } });
  deliver(s, m, r); ack(s, m, r);
});

test('a norn requeue: mail to the replaced entry reaches the run that fills the new one (replaces)', () => {
  const s = tmp(), q1 = queueRun(s, { stage: 'S2' }), m = send(s, q1);
  const q2 = queueRun(s, { stage: 'S2', replaces: q1 });
  rec(s, { kind: 'run', ev: 'withdraw', id: q1, by: 'launcher', data: { why: 'norn requeue', next: q2 } });
  const r = startRun(s, { stage: 'S2', from_queue: q2 });
  rec(s, { kind: 'run', ev: 'fill', id: q2, by: 'launcher', data: { next: r } });
  deliver(s, m, r); ack(s, m, r);
});

test('a hand resume that names an ended run as parent reads its mail (MAIL-b-412); beside a parent still running the child is refused', () => {
  const s = tmp(), p = startRun(s), m = send(s, p);
  end(s, p, 'handoff');
  const c = startRun(s, { parent: p });
  deliver(s, m, c); ack(s, m, c);
  const live = startRun(s), m2 = send(s, live), kid = startRun(s, { parent: live });
  refused(() => deliver(s, m2, kid), /not addressed/);
  refused(() => ack(s, m2, kid), /not addressed/);
});

test('a helper and a check-in that name a run as parent never read its mail', () => {
  const s = tmp(), p = startRun(s), m = send(s, p);
  end(s, p, 'done');
  const helper = startRun(s, { parent: p, role: 'helper' }), checkin = startRun(s, { parent: p, kind: 'checkin' });
  refused(() => deliver(s, m, helper), /not addressed/);
  refused(() => deliver(s, m, checkin), /not addressed/);
});

test('a run that resumes a run which ended DONE still reads its mail; a loop of fields ends', () => {
  const s = tmp(), a = startRun(s), m = send(s, a);
  end(s, a, 'done');
  const a2 = startRun(s, { resume_of: a });
  deliver(s, m, a2); ack(s, m, a2);
  const n = Number(a2.split('-').at(-1)), x = startRun(s, { requeue_of: `RUN-${n + 2}` }), y = startRun(s, { resume_of: x });   // x names y, y names x
  assert.equal(y, `RUN-${n + 2}`);
  const m2 = send(s, x);
  deliver(s, m2, y); ack(s, m2, y);
});

// mail-ended S1: a mail to a run that ended and that no run continues has no reader - refused at the send, naming the lane's address
test('a mail to a run that ended and that no run continues is refused, and the refusal names its lane', () => {
  const s = tmp(), a = startRun(s);
  end(s, a, 'done');
  refused(() => send(s, a), new RegExp(`to ${a} ended \\(done\\) and no run continues it: no run will read this mail - the next run of its lane reads lane:demo$`));
  const q = queueRun(s);
  rec(s, { kind: 'run', ev: 'withdraw', id: q, by: 'launcher', data: { why: 'not needed' } });
  refused(() => send(s, q), new RegExp(`to ${q} ended \\(withdrawn\\) and no run continues it: .*lane:demo$`));
  assert.equal(readEvents(recordsFile(s, 'mail')).length, 0, 'no mail record written');
});

test('a mail to an ended run is accepted while a queued or running run continues it, and refused once that run has ended too', () => {
  const s = tmp(), r0 = startRun(s);
  end(s, r0, 'handoff');
  const q = queueRun(s, { resume_of: r0 }), m = send(s, r0);
  const r = startRun(s, { from_queue: q, resume_of: r0 });
  rec(s, { kind: 'run', ev: 'fill', id: q, by: 'launcher', data: { next: r } });
  deliver(s, m, r);
  send(s, q);
  end(s, r, 'done');
  refused(() => send(s, r0), /ended \(handoff\) and no run continues it/);
  refused(() => send(s, q), /ended \(filled\) and no run continues it/);
  refused(() => send(s, r), /ended \(done\) and no run continues it/);
});

// some twenty modules each read a run's end: those that took the first of these events, or `end` alone, printed "outcome=undefined", let a killed run's
// minutes grow with the clock or left it out of the digest
test('endEv: a run ended with the last of end, lost and kill; back alive after lost, or never ended, it has none', () => {
  const T = m => new Date(Date.parse('2026-12-22T10:00:00Z') + m * 60000).toISOString(), r = (...evs) => ({ history: evs.map(([ev, m]) => ({ ev, ts: T(m) })) });
  const of = (...evs) => { const h = endEv(r(['start', 0], ...evs)); return h && [h.ev, h.ts]; };
  assert.deepEqual([of(['end', 5], ['review', 9]), of(['kill', 5], ['drop', 9]), of(['lost', 5]), of(['lost', 5], ['end', 9])], [['end', T(5)], ['kill', T(5)], ['lost', T(5)], ['end', T(9)]]);
  assert.deepEqual([of(), of(['lost', 5], ['alive', 7]), of(['lost', 5], ['alive', 7], ['end', 20])], [null, null, ['end', T(20)]]);
  assert.deepEqual([endEv(undefined), endEv({}), endMs(r(['queue', 0])), endMs(r(['start', 0], ['kill', 5]))], [null, null, NaN, Date.parse(T(5))]);
});

// four runs of 18 to 20 November were lost and got the sweep's crash end up to 44 h later: the digest, the run's page and the thread each gave that hour as its end
test('runEnd: a run the sweep closed stopped when it was recorded lost or killed; its own late end, and every other reading, is endEv\'s', () => {
  const T = m => new Date(Date.parse('2026-12-22T10:00:00Z') + m * 60000).toISOString(), r = (end, ...evs) => ({ history: [['start', 0], ...evs].map(([ev, m]) => ({ ev, ts: T(m) })), end });
  const of = (end, ...evs) => { const h = runEnd(r(end, ...evs)); return h && [h.ev, h.ts]; }, sweep = { outcome: 'crash', outcome_source: 'sweep' }, own = { outcome: 'done', outcome_source: 'result' };
  assert.deepEqual([of(sweep, ['lost', 5], ['end', 2662]), of(sweep, ['kill', 5], ['end', 9]), of(sweep, ['lost', 5], ['alive', 7], ['lost', 20], ['end', 90])], [['lost', T(5)], ['kill', T(5)], ['lost', T(20)]]);
  assert.deepEqual([of(own, ['lost', 5], ['end', 9]), of(sweep, ['end', 9]), of(own, ['end', 9], ['review', 12])], [['end', T(9)], ['end', T(9)], ['end', T(9)]], 'the run\'s own end after a lost record, and an end with nothing before it, stand');
  assert.deepEqual([of(undefined, ['lost', 5]), of(undefined, ['kill', 5], ['drop', 9]), of(undefined), of(undefined, ['lost', 5], ['alive', 7]), runEnd(undefined), runEnd({})], [['lost', T(5)], ['kill', T(5)], null, null, null, null]);
});

test('a lost run still takes mail (it may come back)', () => {
  const s = tmp(), a = startRun(s);
  rec(s, { kind: 'run', ev: 'lost', id: a, by: 'status', data: { why: 'heartbeat 300 s old', cause: 'stale' } });
  assert.match(send(s, a), /^MAIL-/);
});

test('before gives the run and every run it continues, each once; CONTINUES holds the six fields runTail writes', async () => {
  const { before, CONTINUES } = await import('../engine/lib/runchain.mjs');
  assert.deepEqual([...CONTINUES].sort(), ['fallback_of', 'from_queue', 'parent', 'replaces', 'requeue_of', 'resume_of']);
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'lib', 'runs.mjs'), 'utf8');
  const tail = src.slice(src.indexOf('const runTail ='), src.indexOf('launch_sig:', src.indexOf('const runTail =')));
  for (const k of CONTINUES) assert.match(tail, new RegExp(`\\b${k}: o\\.`), `runTail writes ${k}`);
  const r = (id, state, data = {}) => [id, { id, kind: 'run', state, data }];
  const runs = Object.fromEntries([
    r('R0', 'exited', { replaces: 'W' }), r('W', 'withdrawn', { parent: 'P' }), r('P', 'exited'), r('Q', 'filled', { resume_of: 'R0' }),
    r('R', 'running', { from_queue: 'Q', resume_of: 'R0', fallback_of: 'F' }), r('F', 'exited', { requeue_of: 'R0' }),
    r('L', 'running'), r('K', 'running', { parent: 'L', resume_of: 'X' }), r('H', 'running', { parent: 'P', role: 'helper' }),
    r('C', 'running', { parent: 'P', kind: 'checkin', resume_of: 'R0' }), r('Y', 'exited', { resume_of: 'Z' }), r('Z', 'exited', { requeue_of: 'Y' })]);
  const b = before(runs, 'R');
  assert.equal(b[0], 'R'); assert.equal(new Set(b).size, b.length, 'each once');
  assert.deepEqual([...b].sort(), ['F', 'P', 'Q', 'R', 'R0', 'W'], 'every field, to the end');
  assert.deepEqual(before(runs, 'K'), ['K'], 'a parent still running is not continued; a named run with no record is no run');
  assert.deepEqual(before(runs, 'H'), ['H'], 'a helper never continues its parent');
  assert.deepEqual([...before(runs, 'C')].sort(), ['C', 'P', 'R0', 'W'], 'a check-in: every field but parent');
  assert.deepEqual([...before(runs, 'Y')].sort(), ['Y', 'Z'], 'a loop ends');
  assert.deepEqual(before(runs, 'none'), []);
});
