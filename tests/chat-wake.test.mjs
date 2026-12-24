// controller-window E1 (PLAN 3.4, owner DEC-a-905 (1): always): Norn wakes the controller chat for the events that matter, with or without a
// window open. A wake-now event starts ONE turn whose line to the model starts "NORN EVENT (from Norn, not the owner's words)"; events within
// 2 s make one turn; past the hourly cap they ride along; his words in a question's thread are his for THAT question only; the chat marks the
// message it took seen, so the gate wakes no check-in for it (one answerer). Fake chat CLI only (engine/bin/fake-chat.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createChat, readThread, attached } from '../engine/lib/chat.mjs';
import { eventsSince, fireDue } from '../engine/lib/chatevents.mjs';
import { ownerSaid } from '../engine/lib/chatact.mjs';
import { record, readEvents, recordsFile, lockRecord } from '../engine/lib/records.mjs';
import { facts } from '../engine/lib/gate.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';

const MIN = 60000, iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
function proj() {
  const state = mkTmp('meta-wake-', 'p');
  for (const name of ['water', 'relief']) record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name } });
  for (const t of ['which ores?', 'which map?']) record(state, { kind: 'question', ev: 'create', by: 'controller', data: { title: t, lane: 'water', options: [{ key: 'a', text: 'three' }, { key: 'b', text: 'four' }] } });
  return { name: 'p', state };
}
const say = (p, text, q = 'Q-1') => record(p.state, { kind: 'question', ev: 'say', id: q, by: 'dashboard', data: { text, via: 'dashboard' } });
const fakeChat = (p, o = {}) => createChat({ project: p, executor: 'fake', model: 'fake-m', effort: 'high', idleMs: 60000, wakeMs: 100, ...o });
const lines = p => readThread(p.state).items;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000, what = 'a condition') { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`); await sleep(50); } }
const turns = p => lines(p).filter(l => l.kind === 'turn').length;
// n acts gap ms apart -> the ms from the first act's start to the last act's end. Act i is due at i * gap from the first, not gap after
// the one before: a slow act (a record on a loaded runner) delays only itself, never stretches the burst past the 2 s join (CI 48011259368)
async function burst(n, gap, act) {
  const t0 = Date.now();
  for (let i = 0; i < n; i++) { await sleep(t0 + i * gap - Date.now()); act(i); }
  return Date.now() - t0;
}

test('E1 his message in a question\'s thread starts ONE turn whose line starts NORN EVENT; the thread shows a thin line', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    await sleep(300);   // the chat's first look: what was there before it is not news
    say(p, 'need more than 3-4 types');
    await until(() => turns(p) === 1, 15000, 'the wake turn');
    await sleep(2500);
    assert.equal(turns(p), 1, 'one turn');
    const reply = lines(p).filter(l => l.kind === 'text').at(-1).text;
    assert.match(reply, /^heard NORN EVENT \(from Norn, not the owner's words\)/);
    assert.match(reply, /Q-1 thread: the owner wrote \(#\d+\): "need more than 3-4 types"/);
    const ev = lines(p).filter(l => l.kind === 'event');
    assert.equal(ev.length, 1); assert.match(ev[0].text, /^Norn told the controller: Q-1 thread: the owner wrote/);
    assert.equal(lines(p).filter(l => l.kind === 'owner').length, 0, 'no owner line: the event is Norn\'s, not his');
  } finally { await chat.close(); }
});

test('E1 with no window attached the turn still starts (the wake starts the process: a cold start)', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    assert.equal(attached(p.state), 0); assert.equal(chat.status().running, false, 'no message yet: no process');
    await sleep(300);
    say(p, 'go ahead with four');
    await until(() => turns(p) === 1, 15000, 'the cold-started turn');
    assert.ok(lines(p).some(l => l.kind === 'start'), 'the process was started by the wake');
  } finally { await chat.close(); }
});

test('E1 his thread words may be recorded for that question and no other', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    await sleep(300);
    say(p, 'make it four ore types');
    await until(() => turns(p) === 1, 15000, 'the wake turn');
    const l = lines(p), q = l.find(x => x.kind === 'qsay');
    assert.deepEqual([q.q, q.text], ['Q-1', 'make it four ore types'], 'his words carried as a thread line of their own kind');
    assert.equal(ownerSaid(l, 'make it four ore types', 'Q-1'), true, 'for Q-1: his words');
    assert.equal(ownerSaid(l, 'make it four ore types', 'Q-2'), false, 'for another question: not his');
    assert.equal(ownerSaid(l, 'make it four ore types'), false, 'for a directive: not his');
    assert.equal(ownerSaid(l, 'Norn told the controller'), false, 'nothing else in an event is his');
  } finally { await chat.close(); }
});

test('E1 five events in 2 s make one turn', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    await sleep(300);
    const span = await burst(5, 300, i => say(p, `point ${i}`));
    await until(() => turns(p) >= 1, 15000, 'the wake turn');
    await sleep(2500);
    assert.equal(turns(p), 1, `one turn for five events (they landed within ${span} ms)`);
    const reply = lines(p).filter(l => l.kind === 'text').at(-1).text;
    for (let i = 0; i < 5; i++) assert.match(reply, new RegExp(`point ${i}`));
  } finally { await chat.close(); }
});

// CI 48011259368: on a loaded windows-latest a say (a sync record: lock, append + fsync, views) took ~250 ms; paced "say, then sleep 300"
// the five events spanned over 2 s and the join rightly made a second turn for the late ones. The burst must hold 2 s however slow a record.
test('E1 the burst lands within 2 s even when each record takes 250 ms (a loaded runner)', async () => {
  const block = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const span = await burst(5, 300, () => block(250));
  assert.ok(span < 2000, `five acts 300 ms apart spanned ${span} ms: past the 2 s join`);
});

test('E1 the 13th wake of an hour rides along', async () => {
  const p = proj(), now = Date.now();
  fs.mkdirSync(path.join(p.state, 'chat'), { recursive: true });
  fs.writeFileSync(path.join(p.state, 'chat', 'thread.jsonl'), Array.from({ length: 12 }, (_, i) => JSON.stringify({ ts: iso(now - (50 - i) * MIN), seg: null, kind: 'event', text: 'Norn told the controller: x', woke: true }) + '\n').join(''));
  const chat = await fakeChat(p);
  try {
    await sleep(300);
    say(p, 'the 13th');
    await sleep(3500);
    assert.equal(turns(p), 0, 'past the cap: no turn');
    const t = new Promise(r => { const off = chat.subscribe(l => { if (l.kind === 'turn') { off(); r(); } }); });
    chat.send('anything new?'); await t;
    const reply = lines(p).filter(l => l.kind === 'text').at(-1).text;
    assert.match(reply, /^heard NEWS since your last turn/); assert.match(reply, /the 13th/, 'it rode along in front of the next turn');
  } finally { await chat.close(); }
});

test('E1 a run ending on a lane the chat does not hold wakes nothing; one on a lane it holds does', async () => {
  const p = proj();
  record(p.state, { kind: 'lane', ev: 'claim', id: 'L:water', by: 'controller', data: { until: iso(Date.now() + 30 * MIN), why: 'the chat works on it', via: 'chat:chat' } });
  const run = lane => record(p.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane } }, { run: null });
  const a = run('relief'), b = run('water'), chat = await fakeChat(p);
  try {
    await sleep(300);
    record(p.state, { kind: 'run', ev: 'end', id: a.id, by: 'launcher', data: { outcome: 'done', exit: 0 } }, { run: null });
    await sleep(3000);
    assert.equal(turns(p), 0, 'not its lane: no wake');
    record(p.state, { kind: 'run', ev: 'end', id: b.id, by: 'launcher', data: { outcome: 'done', exit: 0 } }, { run: null });
    await until(() => turns(p) === 1, 15000, 'the held lane\'s wake');
    const reply = lines(p).filter(l => l.kind === 'text').at(-1).text;
    assert.match(reply, new RegExp(`${b.id} ended DONE \\(lane water\\), a lane you hold`));
    assert.match(reply, new RegExp(`NEWS since your last turn[\\s\\S]*${a.id} ended DONE \\(lane relief\\)`), 'the other run rides along with it');
  } finally { await chat.close(); }
});

test('E1 no check-in is woken for a message the chat marked seen (one answerer)', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    await sleep(300);
    const m = say(p, 'three is too few');
    const wake = () => [...facts(readEvents(recordsFile(p.state, 'question')), [], { at: Date.now() })].filter(x => x.startsWith('thread:'));
    assert.deepEqual(wake(), [`thread:Q-1:${m.seq}`], 'not taken yet: a check-in would be woken');
    await until(() => turns(p) === 1, 15000, 'the wake turn');
    // the mark is recorded after the line went to the process, under the question log's lock (chat.mjs wakeTurn); the turn line takes
    // no lock, so it can be counted first (CI 48239602886, the row below forces that order). A refused mark times out with its name
    await until(() => !wake().length, 15000, 'the seen mark');
    assert.deepEqual(wake(), [], 'the chat took it: no check-in is woken for it');
  } finally { await chat.close(); }
});

// CI-48239602886: the seen mark is recorded after the line went to the process (chat.mjs wakeTurn), under the question log's lock; the
// turn line needs no lock. A fresh lock planted after his message holds the mark back, so the turn is counted first: the order a slow
// Windows runner took. The planted lock is this process's, fresh: withLockAsync waits on it (the wake read takes it only on a torn line);
// the turn's wait stays under its 10 s stale break, so the lock is still held when the fact is read
test('E1 the turn can be counted before the seen mark: the mark comes once the question log\'s lock is free', async () => {
  const p = proj(), chat = await fakeChat(p), lock = recordsFile(p.state, 'question').replace(/\.jsonl$/, '.lock');
  try {
    await sleep(300);
    const m = say(p, 'three is too few');
    const wake = () => [...facts(readEvents(recordsFile(p.state, 'question')), [], { at: Date.now() })].filter(x => x.startsWith('thread:'));
    fs.writeFileSync(lock, lockRecord());
    await until(() => turns(p) === 1, 8000, 'the wake turn (the question log locked)');
    assert.deepEqual(wake(), [`thread:Q-1:${m.seq}`], 'the turn is counted, the mark still waits on the lock');
    fs.rmSync(lock, { force: true });
    await until(() => !wake().length, 15000, 'the seen mark');
  } finally { fs.rmSync(lock, { force: true }); await chat.close(); }
});

test('E1 the classes: the chat\'s own writes are never news; no cursor = nothing is news', () => {
  const recs = [{ seq: 5, kind: 'question', ev: 'reply', id: 'Q-1', by: 'controller', data: { text: 'x', via: 'chat:chat' } }];
  const runs = [{ seq: 3, kind: 'run', ev: 'start', id: 'RUN-1', by: 'launcher', data: { kind: 'worker', lane: 'x' } }], l = { recs, runs, dlvs: [] };
  assert.deepEqual(eventsSince(null, l).events, []);
  assert.deepEqual(eventsSince({ seq: 0, runs_seq: 0, dlv_seq: 0 }, l).events, []);
});

// 21 December, one project: 13 PRs merged, none was told to the chat (80 events in all), and its "I'll tell you when it merged" was kept by a clock. A lost run was told nothing,
// a hand-off that went on read as an end. Lane mine is held by the chat, lane other is not
test('what becomes of a run and its work: the merge, a death and a hand-off nothing resumes wake the chat on a lane it holds, and ride along on any other', () => {
  const T = i => `2026-12-21T15:${String(i).padStart(2, '0')}:00Z`;
  let n = 0; const ev = (id, ev, data = {}, o = {}) => ({ seq: ++n, ts: T(n), kind: 'run', id, ev, by: 'launcher', data, ...o });
  const start = (id, lane, stage) => ev(id, 'start', { kind: 'worker', executor: 'claude', lane, stage });
  const runs = ['mine', 'other'].flatMap((lane, i) => { const id = k => `RUN-${i * 10 + k}`; return [
    start(id(1), lane, 'S4'), ev(id(1), 'end', { outcome: 'handoff' }), start(id(2), lane, 'S4'), ev(id(1), 'resume', { next: id(2) }), ev(id(2), 'end', { outcome: 'done' }),   // goes on by itself, then DONE
    start(id(3), lane, 'MERGE'), ev(id(3), 'end', { outcome: 'done' }),                                       // it opens the PR
    start(id(4), lane, 'S5'), ev(id(4), 'lost', { why: 'gone' }, { by: 'status' }), ev(id(4), 'end', { outcome: 'crash' }),   // dead; the sweep's own end of it later
    start(id(5), lane, 'S5'), ev(id(5), 'end', { outcome: 'handoff' }), ev(id(5), 'resume', { refused: 'cap 6/6' }),
    start(id(6), lane, 'S5'), ev(id(6), 'kill', { why: 'wrong brief' }, { by: 'controller' }), start(id(7), lane, 'S5'), ev(id(7), 'kill', { why: 'not now' }, { by: 'owner' })]; });
  n = 0; const dlvs = ['mine', 'other'].flatMap((lane, i) => { const id = `DLV-${i + 1}`, d = (e, data) => ({ seq: ++n, ts: T(20 + n), kind: 'deliverable', id, ev: e, by: 'launcher', data }), pr = 345 + i;
    return [d('create', { lane, branch: lane, repo: 'C:/r', run: `RUN-${i * 10 + 2}`, delivers: 'x' }), d('done', { run: `RUN-${i * 10 + 3}` }), d('pr', { number: pr, run: `RUN-${i * 10 + 3}` }), d('merged', { how: 'pr', pr, merged_at: T(50 + i) })]; });
  const l = { recs: [], runs, dlvs, held: new Set(['mine']) }, { events, cursor } = eventsSince({ seq: 0, runs_seq: 0, dlv_seq: 0 }, l), of = cls => events.filter(e => e.cls === cls).map(e => e.line);
  assert.deepEqual(of('wake'), ['- RUN-2 ended DONE (lane mine), a lane you hold', '- RUN-3 ended DONE (lane mine), a lane you hold: it opened PR #345', '- RUN-4 is lost (lane mine), a lane you hold: its process is gone',
    '- RUN-5 is not resumed (lane mine), a lane you hold: cap 6/6', '- RUN-6 was killed by the controller (lane mine), a lane you hold: wrong brief', '- PR #345 merged: lane mine, S4, a lane you hold']);
  assert.deepEqual(of('ride'), ['- RUN-1 handed off (lane mine), a lane you hold: it goes on as RUN-2', '- RUN-5 handed off (lane mine), a lane you hold', '- RUN-7 was killed by the owner (lane mine), a lane you hold: not now',
    '- RUN-11 handed off (lane other): it goes on as RUN-12', '- RUN-12 ended DONE (lane other)', '- RUN-13 ended DONE (lane other): it opened PR #346', '- RUN-14 is lost (lane other): its process is gone',
    '- RUN-15 handed off (lane other)', '- RUN-15 is not resumed (lane other): cap 6/6', '- RUN-16 was killed by the controller (lane other): wrong brief', '- RUN-17 was killed by the owner (lane other): not now', '- PR #346 merged: lane other, S4']);
  assert.deepEqual(eventsSince(cursor, l).events, [], 'told once');
  assert.deepEqual(eventsSince({ seq: 0, runs_seq: cursor.runs_seq }, l).events, [], 'a cursor written before the chat read this log: its first look, the old merges are no news');
  // S4's PR merged once S5 had ended, so no event names that merge (dlvmerge.mjs lateMerges): each PR is told with the stage it took
  n = 0; const url = k => `https://github.com/o/r/pull/${k}`, two = [['create', { lane: 'mine', branch: 'mine', repo: 'C:/r', run: 'RUN-2', delivers: 'x' }], ['pr', { number: 345, url: url(345) }], ['done', { run: 'RUN-5' }], ['pr', { number: 346, url: url(346) }],
    ['merged', { how: 'pr', pr: 346, url: url(346), merged_at: T(52) }]].map(([e, data]) => ({ seq: ++n, ts: T(20 + n), kind: 'deliverable', id: 'DLV-1', ev: e, by: 'launcher', data }));
  assert.deepEqual(eventsSince({ seq: 0, runs_seq: cursor.runs_seq, dlv_seq: 0 }, { ...l, dlvs: two, prs: { [url(345)]: { state: 'MERGED', merged_at: T(51) } } }).events.map(e => e.line), ['- PR #345 merged: lane mine, S4, a lane you hold', '- PR #346 merged: lane mine, S5, a lane you hold']);
  // a run that only stalled: lost, then heard of again, and its real end still counts
  n = 0; const back = [start('RUN-1', 'mine', 'S1'), ev('RUN-1', 'lost', {}, { by: 'status' }), ev('RUN-1', 'alive'), ev('RUN-1', 'end', { outcome: 'crash' })];
  assert.deepEqual(eventsSince({ seq: 0, runs_seq: 2, dlv_seq: 0 }, { ...l, runs: back, dlvs: [] }).events.map(e => [e.cls, e.line]), [['ride', '- RUN-1 runs after all (lane mine), a lane you hold: it had only stalled'], ['wake', '- RUN-1 ended CRASH (lane mine), a lane you hold']]);
});

test('a merge on a lane the chat holds starts a turn that names the PR and its stage, as it is recorded', async () => {
  const p = proj();
  record(p.state, { kind: 'lane', ev: 'claim', id: 'L:water', by: 'controller', data: { until: iso(Date.now() + 30 * MIN), why: 'the chat works on it', via: 'chat:chat' } });
  const run = record(p.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'water', stage: 'S2' } }, { run: null }).id;
  record(p.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { outcome: 'done', exit: 0 } }, { run: null });
  const d = record(p.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/water', lane: 'water', tip: 'a'.repeat(40), run, delivers: 'x' } }).id, chat = await fakeChat(p);
  try {
    await sleep(300);
    record(p.state, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', pr: 7, url: 'https://github.com/o/r/pull/7', merged_at: iso(Date.now()) } });
    await until(() => turns(p) === 1, 15000, 'the wake turn');
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /^heard NORN EVENT [^]*PR #7 merged: lane water, S2, a lane you hold/);
  } finally { await chat.close(); }
});

// E1b: the dashboard's chat reads the cap from the Settings row on every wake (chatConfig), not from the project it was made with
test('E1b the wake cap is live from Settings: saved 0, his message wakes nothing; saved back, the next one wakes', async () => {
  const calls = [], f = await fixture({ dash: { chatSpawnFn: (exe, args, opts) => { calls.push(args); const i = args.findIndex(a => a === '--session-id' || a === '--resume'); return spawn(process.execPath, [FAKE_CHAT, ...args.slice(i, i + 2)], { ...opts, windowsHide: true }); }, chatIdleMs: 60000 } });
  const save = async v => assert.equal((await f.post('/api/settings', { project: 'kestrel', version: (await f.get('/api/settings?project=kestrel')).data.version, changes: { 'policy.chat.wakes_per_hour': v } })).status, 200);
  const evs = () => readThread(f.pa.state).items.filter(l => l.kind === 'event');
  try {
    const q = record(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which ores?', lane: 'gen', options: [{ key: 'a', text: 'three' }] } }).id;
    assert.equal((await f.get('/api/chat/tail?project=kestrel')).status, 200);   // makes the chat with the project's 12 (its first look: nothing before is news)
    await sleep(1500);
    await save(0);
    record(f.pa.state, { kind: 'question', ev: 'say', id: q, by: 'dashboard', data: { text: 'held by the cap', via: 'dashboard' } });
    await sleep(3500);
    assert.equal(evs().length, 0, 'cap 0 (the saved row): no wake'); assert.equal(calls.length, 0, 'no process started');
    await save(12);
    record(f.pa.state, { kind: 'question', ev: 'say', id: q, by: 'dashboard', data: { text: 'now it wakes', via: 'dashboard' } });
    await until(() => evs().length === 1, 15000, 'the wake once the cap is back');
    assert.match(evs()[0].text, /now it wakes/);
  } finally { await f.done(); }
});

// controller-window H4: a reminder the chat set (norn_remind) wakes it once when due - the tick's fire is the event, on this same path
test('H4 a due reminder wakes the chat once: one turn whose NORN EVENT names it; setting it wakes nothing', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    await sleep(300);
    const id = record(p.state, { kind: 'reminder', ev: 'create', by: 'controller', data: { at: iso(Date.now() - 1000), text: 're-evaluate the burn in about 6 hrs', via: 'chat:chat' } }).id;
    await sleep(1500);
    assert.equal(turns(p), 0, "setting it is the chat's own write: no turn");
    assert.deepEqual(fireDue(p.state), [id]);
    await until(() => turns(p) === 1, 15000, 'the reminder turn');
    assert.deepEqual(fireDue(p.state), [], 'fired once');
    await sleep(2500);
    assert.equal(turns(p), 1, 'one turn');
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, new RegExp(`^heard NORN EVENT .*${id} reminder due at .*re-evaluate the burn in about 6 hrs`, 's'));
  } finally { await chat.close(); }
});
