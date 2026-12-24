// dash-speed S4 (RM-b-82): the state store (engine/lib/livestate.mjs) - each log followed by its appended bytes, folds memoised by
// the versions of their logs, a parity digest from a plain read in a Worker, a bounded and reported heap.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createStore } from '../engine/lib/livestate.mjs';
import { record, readEvents, parseEvents, loadState, recordsFile, crewFile, RecordError } from '../engine/lib/records.mjs';
import { logRows } from '../engine/lib/slop/store.mjs';
import { readThread, readThreadA } from '../engine/lib/chat.mjs';
import { threadFile } from '../engine/lib/chatact.mjs';
import { snap, newSnap } from '../engine/lib/fsnap.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => mkTmp('meta-live-');
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 1, 2, 0, tick++));
const ask = (dir, title) => record(dir, { kind: 'question', ev: 'create', by: 'checkin', data: { title, lane: 'gen', body: 'b', options: [], class: 'i', blocks: [] } }, { now, views: false });
const line = (seq, title) => JSON.stringify({ v: 1, seq, ts: '2026-12-01T02:00:00Z', id: `Q-${seq}`, kind: 'question', ev: 'create', to: 'open', by: 'checkin', run: null, data: { title, lane: 'gen', body: 'b', options: [], class: 'i', blocks: [] } }) + '\n';
const plain = f => parseEvents(f, fs.readFileSync(f, 'utf8'));
// the files a store over one solo state dir follows
const filesOf = dir => [recordsFile(dir, 'question'), recordsFile(dir, 'run')];

test('S4: the store follows a log by its appended bytes and bumps its version; readEvents returns its events', async () => {
  const dir = tmp(), f = recordsFile(dir, 'question');
  ask(dir, 'one');
  const s = createStore({ files: filesOf(dir) });
  try {
    let r = await s.poll();
    assert.deepEqual(r.changed, [f]); assert.deepEqual(r.reset, []);
    const e = s.entry(f), v = e.version;
    assert.equal(e.offset, fs.statSync(f).size); assert.equal(e.size, e.offset); assert.equal(e.events.length, 1);
    assert.match(e.head, /^[0-9a-f]{40}$/); assert.ok(e.ino !== undefined);
    assert.deepEqual((await s.poll()).changed, [], 'no append: nothing changed');
    assert.equal(s.entry(f).version, v);
    ask(dir, 'two'); ask(dir, 'three');
    r = await s.poll();
    assert.deepEqual(r.changed, [f]);
    assert.equal(s.entry(f).version, v + 1); assert.equal(s.entry(f).offset, fs.statSync(f).size);
    assert.deepEqual(s.entry(f).events, plain(f));
    const got = readEvents(f);
    assert.equal(got, s.entry(f).events, 'readEvents is a lookup of the store');
    assert.deepEqual(got.map(x => x.data.title), ['one', 'two', 'three']);
    assert.ok(Object.isFrozen(got) && Object.isFrozen(got[0]) && Object.isFrozen(got[0].data), 'a caller cannot change what every reader shares');
  } finally { s.close(); }
});

test('S4: a torn last line waits for the next poll and then folds once, complete', async () => {
  const dir = tmp(), f = recordsFile(dir, 'question');
  fs.writeFileSync(f, line(1, 'a'));
  const s = createStore({ files: [f] });
  try {
    await s.poll();
    const t = line(2, 'torn'), v = s.entry(f).version;
    fs.appendFileSync(f, t.slice(0, 40));
    assert.deepEqual((await s.poll()).changed, []);
    assert.equal(s.entry(f).events.length, 1); assert.equal(s.entry(f).version, v); assert.equal(s.entry(f).offset, Buffer.byteLength(line(1, 'a')));
    assert.equal(readEvents(f).length, 1, 'the store answers the complete lines; the torn one is no error');
    fs.appendFileSync(f, t.slice(40));
    assert.deepEqual((await s.poll()).changed, [f]);
    assert.deepEqual(s.entry(f).events.map(e => e.data.title), ['a', 'torn']);
    assert.equal(s.entry(f).version, v + 1);
  } finally { s.close(); }
});

test('S4: a rewritten log (shrunk, a changed head, a new file in its place) is re-read whole and reported as reset', async () => {
  const dir = tmp(), f = recordsFile(dir, 'question');
  fs.writeFileSync(f, line(1, 'a') + line(2, 'b'));
  const s = createStore({ files: [f] });
  try {
    await s.poll();
    let v = s.entry(f).version;
    fs.writeFileSync(f, line(1, 'a'));   // shrank
    let r = await s.poll();
    assert.deepEqual(r.reset, [f]); assert.deepEqual(s.entry(f).events.map(e => e.data.title), ['a']); assert.ok(s.entry(f).version > v);
    v = s.entry(f).version;
    fs.writeFileSync(f, line(1, 'X') + line(2, 'b') + line(3, 'c'));   // grew, but its start changed: not an append
    r = await s.poll();
    assert.deepEqual(r.reset, [f]); assert.deepEqual(s.entry(f).events.map(e => e.data.title), ['X', 'b', 'c']); assert.ok(s.entry(f).version > v);
    v = s.entry(f).version;
    const t = f + '.tmp'; fs.writeFileSync(t, line(1, 'X') + line(2, 'b') + line(3, 'c') + line(4, 'd'));
    fs.rmSync(f); fs.renameSync(t, f);   // a sync fetch writes the copy aside and moves it in
    r = await s.poll();
    assert.deepEqual(r.reset, [f], 'a new file (ino) is re-read whole'); assert.equal(s.entry(f).events.length, 4); assert.ok(s.entry(f).version > v);
    assert.equal(s.entry(f).ino, fs.statSync(f, { bigint: true }).ino);
  } finally { s.close(); }
});

// NTFS counts how often a file's place was used again in the top 16 bits of its number: from the 32nd use on the number passes 2^53, a JS number drops its
// last digits, and two files made one after the other had one number (a busy runner's Temp: the row above was red in CI 51625700770)
test('a log put in the place of another is told by its whole number: the store, the slop logs and the chat thread read it from its start', async t => {
  const a = tmp(), b = tmp(), f = recordsFile(a, 'question'), checks = path.join(a, 'checks.jsonl'), logs = [f, checks, threadFile(a), threadFile(b)], put = text => { for (const p of logs) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); } };
  let place = 1000n; const { stat } = fs.promises, { statSync } = fs, numbered = (p, s, whole) => { if (logs.includes(String(p))) { const n = (40n << 48n) | place; s.ino = whole ? n : Number(n); } return s; };
  t.mock.method(fs.promises, 'stat', async (p, o) => numbered(p, await stat(p, o), o?.bigint)); t.mock.method(fs, 'statSync', (p, o) => numbered(p, statSync(p, o), o?.bigint));
  const s = createStore({ files: [f] }), title = rows => rows.map(e => e.data.title[0]).join('');
  const read = async () => { await s.poll(); return [s.entry(f).events, (await logRows([checks]))[0], readThread(a).items, await snap.run(newSnap(), async () => { await readThreadA(b); return readThread(b).items; })].map(title); };
  try {
    const long = line(1, 'x'.repeat(5000));   // more than the start the stores compare
    put(long + line(2, 'b')); assert.deepEqual(await read(), ['xb', 'xb', 'xb', 'xb']);
    place = 1001n; put(long + line(2, 'B') + line(3, 'c')); assert.deepEqual(await read(), ['xBc', 'xBc', 'xBc', 'xBc']);
  } finally { s.close(); }
});

test('S4: a line that does not parse marks the log broken with the same RecordError text as parseEvents', async () => {
  const dir = tmp(), f = recordsFile(dir, 'question');
  fs.writeFileSync(f, line(1, 'a'));
  const s = createStore({ files: [f] });
  try {
    await s.poll();
    fs.appendFileSync(f, line(2, 'b') + '{"half\n' + line(4, 'd'));
    let want; try { plain(f); } catch (e) { want = e; }
    assert.ok(want instanceof RecordError);
    const r = await s.poll();
    assert.deepEqual(r.broken, [f]);
    assert.equal(s.entry(f).broken, want.message);
    assert.throws(() => readEvents(f), e => e instanceof RecordError && e.message === want.message && e.code === want.code);
    fs.writeFileSync(f, line(1, 'a') + line(2, 'b'));   // repaired: re-read whole
    assert.deepEqual((await s.poll()).reset, [f]);
    assert.equal(s.entry(f).broken, null); assert.equal(readEvents(f).length, 2);
  } finally { s.close(); }
});

test('S4: folds are memoised by the versions of their logs (a change folds a NEW object); without a store every loadState folds anew', async () => {
  const dir = tmp();
  ask(dir, 'one');
  const before = loadState(dir);
  assert.notEqual(loadState(dir), before, 'no store: a fresh fold each call');
  const s = createStore({ files: filesOf(dir) });
  try {
    await s.poll();
    const a = loadState(dir);
    assert.equal(loadState(dir), a, 'no append: the same object');
    await s.poll();
    assert.equal(loadState(dir), a, 'a poll that found nothing keeps it');
    ask(dir, 'two'); await s.poll();
    const b = loadState(dir);
    assert.notEqual(b, a); assert.equal(Object.keys(b.items).length, 2);
    assert.deepEqual(b, (s.close(), loadState(dir)), 'the memoised fold is the fold of the file');
  } finally { s.close(); }
  assert.notEqual(loadState(dir), loadState(dir), 'closed: back to the plain read');
});

test('S5: a write in this process plans on the file and is read back at once (dirty until the next poll); no seq reused', async () => {
  const dir = tmp(), f = recordsFile(dir, 'question');
  ask(dir, 'one');
  const s = createStore({ files: filesOf(dir) });
  try {
    await s.poll();
    const a = ask(dir, 'two'), b = ask(dir, 'three');   // no poll between: the store still holds one event
    assert.deepEqual([a.seq, b.seq], [2, 3], 'each write checked against the file, not the store');
    assert.equal(Object.keys(loadState(dir).items).length, 3, 'this process reads its own writes before a poll');
    assert.equal(s.entry(f).events.length, 1);
    await s.poll();
    assert.equal(s.entry(f).events.length, 3);
    const v = loadState(dir); assert.equal(loadState(dir), v, 'polled past the writes: memoised again');
  } finally { s.close(); }
});

// the dashboard's case: a store per project, and the machine's crew log is in each. A second entry for it took the first's place,
// the first was never polled again and its start mark turned every memo off (dash-hotloops: each GET folded anew)
test('S5: two stores that name one log share its entry: each polls it, the folds stay memoised, it is held until the last one closes', async () => {
  const root = tmp(), a = path.join(root, 'a'), b = path.join(root, 'b'), crew = crewFile(a);
  const hire = (seq, name) => JSON.stringify({ v: 1, seq, at: '2026-12-01T02:00:00Z', id: 'd1', kind: 'dwarf', ev: seq > 1 ? 'rename' : 'hire', by: 'launcher', data: { name } }) + '\n';
  assert.equal(crewFile(b), crew, 'one crew log for both state dirs');
  fs.mkdirSync(path.dirname(crew), { recursive: true }); fs.writeFileSync(crew, hire(1, 'One'));
  ask(a, 'one'); ask(b, 'two');
  const sa = createStore({ files: [...filesOf(a), crew] }), sb = createStore({ files: [...filesOf(b), crew] });
  try {
    await sa.poll(); await sb.poll();
    assert.equal(sa.entry(crew), sb.entry(crew), 'one entry for the log');
    const va = loadState(a), vb = loadState(b);
    assert.equal(loadState(a), va, 'both stores polled: the first store\'s fold is memoised'); assert.equal(loadState(b), vb);
    fs.appendFileSync(crew, hire(2, 'Two'));
    assert.deepEqual((await sa.poll()).changed, [crew], 'the first store polls the shared log');
    assert.notEqual(loadState(a), va, 'and its fold is folded anew'); assert.notEqual(loadState(b), vb, 'the other store\'s too, with no poll of its own');
    fs.appendFileSync(crew, hire(3, 'Three'));
    await Promise.all([sa.poll(), sb.poll()]);
    assert.equal(readEvents(crew).length, 3, 'two polls at once read the append once');
    sb.close();
    assert.equal(sa.entry(crew).events, readEvents(crew), 'the other store closed: still held');
    const v = loadState(a); assert.equal(loadState(a), v, 'and still memoised');
  } finally { sa.close(); sb.close(); }
  assert.notEqual(readEvents(crew), readEvents(crew), 'both closed: the plain read');
});

// CI-47296009694: on Windows a log open in a poll keeps its folder from being deleted; the dashboard's close() awaits store.close()
test('close() settles once the poll in flight has read and closed its log; a closed store\'s poll reads nothing, a shared log stays the other\'s', async () => {
  const root = tmp(), a = path.join(root, 'a'), b = path.join(root, 'b'), crew = crewFile(a), f = recordsFile(a, 'question');
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Array.from({ length: 4000 }, (_, i) => line(i + 1, 'q' + i)).join(''));
  fs.mkdirSync(path.dirname(crew), { recursive: true }); fs.writeFileSync(crew, '');
  const sa = createStore({ files: [...filesOf(a), crew] }), sb = createStore({ files: [...filesOf(b), crew] });
  try {
    let polled = false; const p = sa.poll().then(() => { polled = true; });
    await sa.close();
    assert.equal(polled, true, 'close() waited for the poll it found running'); await p;
    fs.appendFileSync(crew, JSON.stringify({ v: 1, seq: 1, at: '2026-12-01T02:00:00Z', id: 'd1', kind: 'dwarf', ev: 'hire', by: 'launcher', data: { name: 'One' } }) + '\n');
    assert.deepEqual(await sa.poll(), { changed: [], reset: [], broken: [] }, 'closed: no log read');
    assert.deepEqual((await sb.poll()).changed, [crew], 'the shared log is the open store\'s to read');
  } finally { await sa.close(); await sb.close(); }
});

// CI-48036554342: every GET polls the store (primeFor); a busy runner gives each serial fs round a CPU slice, so a poll that stats
// its N logs one after another waited N slices (ledger-speed's warm median 337 ms). Round of a stat = stats that ended before it began
test('one poll stats every log of the store at once (0 serial rounds for 10 logs) and reports them in file order', async () => {
  const dir = tmp(), files = Array.from({ length: 10 }, (_, i) => path.join(dir, `log${i}.jsonl`));
  for (const f of files) fs.writeFileSync(f, line(1, 'a'));
  const s = createStore({ files }), stat = fs.promises.stat;
  try {
    await s.poll();
    for (const f of files.toReversed()) fs.appendFileSync(f, line(2, 'b'));
    let ended = 0; const rounds = [];
    fs.promises.stat = async (...a) => { rounds.push(ended); try { return await stat(...a); } finally { ended++; } };
    let r; try { r = await s.poll(); } finally { fs.promises.stat = stat; }
    assert.equal(rounds.length, 10, 'one stat a log');
    assert.equal(Math.max(...rounds), 0, `no stat waits for another: ${rounds.join(' ')}`);
    assert.deepEqual(r.changed, files, 'changed in file order');
  } finally { await s.close(); }
});

test('S5: a relay-only append (home a refuses b\'s answer) changes b\'s pending and conflicts through the store, no parity rebuild', async () => {
  const homeDir = id => { const d = path.join(tmp(), 'state', 'demo'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'home.json'), JSON.stringify({ id, bare_home: 'a', cut_at: '2026-11-20T09:00:00Z' }) + '\n'); return d; };
  const a = homeDir('a'), b = homeDir('b'), copyA = path.join(b, 'homes', 'a');
  const q = ask(a, 'which').id;
  fs.mkdirSync(copyA, { recursive: true }); fs.copyFileSync(recordsFile(a, 'question'), path.join(copyA, 'records.jsonl'));   // the fetch of a's log
  const ans = record(b, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a', via: 'dashboard' } }, { now, views: false });
  const relay = path.join(copyA, 'relay.jsonl');
  const s = createStore({ files: [...filesOf(b), path.join(b, 'relay.jsonl'), path.join(copyA, 'records.jsonl'), relay] });
  try {
    await s.poll();
    const v1 = loadState(b);
    assert.equal(v1.pending[q].length, 1); assert.deepEqual(v1.conflicts, []);
    fs.writeFileSync(relay, JSON.stringify({ home: 'b', seq: ans.seq, file: 'records', id: q, ev: 'answer', why: 'the role may not answer', ts: '2026-11-20T10:02:00Z' }) + '\nnot json\n');   // a's refusal, fetched; a bad line is skipped
    assert.deepEqual((await s.poll()).changed, [], 'the broken line: the entry is broken, the lines before it stand');
    const v2 = loadState(b);
    assert.notEqual(v2, v1, 'the relay is a dependency of the memoised fold');
    assert.deepEqual([v2.pending[q], v2.conflicts.map(c => [c.kind, c.home, c.id])], [undefined, [['refused', 'b', q]]]);
    assert.deepEqual(v2, (s.close(), loadState(b)), 'the same view as the plain read');
  } finally { s.close(); }
});

test('S4 parity: the store digest equals a plain read in a Worker after 500 appends from another process, a torn write, a shrink and a copy rewrite', async () => {
  const dir = tmp(), f = recordsFile(dir, 'question');
  ask(dir, 'seed');
  const s = createStore({ files: filesOf(dir) });
  const check = async what => { const [mine, theirs] = await Promise.all([s.digest(dir), s.parity(dir)]); assert.match(theirs, /^[0-9a-f]{40}$/); assert.equal(mine, theirs, what); };
  try {
    await s.poll(); await check('start');
    const child = spawn(process.execPath, [path.join(HERE, 'helpers', 'append-worker.mjs'), dir, '9', '500'], { stdio: 'ignore', windowsHide: true });
    const exit = new Promise(r => child.on('exit', r));
    let polls = 0, done = false; exit.then(() => { done = true; });
    while (!done) { await s.poll(); polls++; await new Promise(r => setTimeout(r, 5)); }
    assert.equal(await exit, 0);
    await s.poll();
    assert.equal(s.entry(f).events.length, 501); assert.ok(polls > 1, 'polled while the other process appended');
    await check('500 appends');
    fs.appendFileSync(f, line(9999, 'torn').slice(0, 30)); await s.poll();
    await check('a torn write: both stop at the last newline');
    const keep = fs.readFileSync(f, 'utf8').split('\n').slice(0, 200).join('\n') + '\n';
    fs.writeFileSync(f, keep); assert.deepEqual((await s.poll()).reset, [f]);
    await check('a shrink');
    const t = f + '.tmp'; fs.writeFileSync(t, keep.replace('"w9-0"', '"w9-Z"')); fs.rmSync(f); fs.renameSync(t, f);
    assert.deepEqual((await s.poll()).reset, [f]);
    await check('a copy rewrite');
    assert.deepEqual(loadState(dir), (s.close(), loadState(dir)), "the store's fold deepEquals loadState from disk");
  } finally { s.close(); }
});

test('S4 memory: stats() gives bytes and a heap estimate <= 1.5 x bytes and within 20 % of the measured heap growth (6 MB log)', async () => {
  v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc');
  const dir = tmp(), f = recordsFile(dir, 'run'), out = fs.openSync(f, 'w');
  // run-like events: a create with paths and ids, then its transitions (the shape of runs.jsonl, the biggest log)
  let seq = 0, n = 0;
  for (let w = 0; fs.fstatSync(out).size < 6e6; w++) {
    const id = `RUN-b-${w}`, ts = new Date(Date.UTC(2026, 10, 1) + w * 6e4).toISOString().replace(/\.\d+Z/, 'Z'), base = `D:\\work\\checkouts\\sample-project\\proj\\state\\proj`;   // run-like paths; not a home path (tests/lint.test.mjs forbids those in tracked files)
    const rows = [{ v: 1, seq: ++seq, ts, id, kind: 'run', ev: 'queue', to: 'queued', by: 'launcher', run: null, data: { lane: `lane-${w % 37}`, kind: 'worker', brief: `${base}\\briefs\\task-lane-${w}-brief.md`, notes: `${base}\\notes\\lane-${w}\\NOTES.md`, priority: 'P1', budget_min: 60, inputs: [`Q-b-${w}`, `DIR-b-${w % 9}`] } },
      { v: 1, seq: ++seq, ts, id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { pid: 10000 + w, log: `${base}\\logs\\lane-${w}-20261201-195203-${(w * 7919).toString(16)}.log`, session_id: `66a43268-39af-4da1-ae2b-${String(w).padStart(12, '0')}`, base: 'f'.repeat(40) } },
      { v: 1, seq: ++seq, ts, id, kind: 'run', ev: 'end', to: 'done', by: 'supervisor', run: id, data: { exit: 0, outcome: 'done', why: `the brief's Done holds (${w} tests green)`, cost_usd: w / 100 } }];
    fs.writeSync(out, rows.map(r => JSON.stringify(r) + '\n').join('')); n += 3;
  }
  fs.closeSync(out);
  gc(); gc(); const h0 = v8.getHeapStatistics().used_heap_size;
  const s = createStore({ files: [f] });
  try {
    await s.poll();
    gc(); gc(); const grew = v8.getHeapStatistics().used_heap_size - h0, st = s.stats();
    assert.equal(s.entry(f).events.length, n);
    assert.equal(st.bytes, fs.statSync(f).size);
    assert.ok(st.heap_est <= 1.5 * st.bytes, `heap_est ${st.heap_est} > 1.5 x ${st.bytes}`);
    assert.ok(Math.abs(st.heap_est - grew) <= 0.2 * grew, `heap_est ${st.heap_est} vs measured growth ${grew} (${(st.heap_est / grew).toFixed(3)})`);
  } finally { s.close(); }
});
