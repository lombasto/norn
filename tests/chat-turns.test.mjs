// RM-b-106 S2 (any-controller, PLAN 3.1): the chat hub serves `turns` - one process per message, resumed by the vendor's session id. The
// thread, the segment, the hand-off, the takeover and the wake stay; a message sent while a turn runs waits in the hub and gets a turn of
// its own. The `turns` executor is a runner-fake claude-compatible entry with caps.chat turns: engine/bin/fake-chat.mjs --turn, no vendor CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createChat, readThread, attach, turnRunning } from '../engine/lib/chat.mjs';
import { record } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const KEY = 'k-turns-not-in-any-file';
const TURNS = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'other-model', caps: { chat: 'turns' } };
const ROWS = [{ name: 'fake', label: 'fake', ok: true, models: ['fake-m'], model: 'fake-m' },
  { name: 'other', label: 'Other', ok: true, models: ['other-model', 'other-big'], model: 'other-model', exe: process.execPath }];
const config = ex => () => ({ executor: ex, exe: process.execPath, model: ex === 'other' ? 'other-model' : 'fake-m', effort: 'high', idleMs: 60000, rawShell: 'off',
  context: { no_new_step_k: 90, handoff_k: 110, hard_max_k: 150 }, choices: { models: ex === 'other' ? ['other-model', 'other-big'] : ['fake-m'], efforts: ['low', 'high'], alias: {}, executors: ROWS } });
const proj = (executors = { other: TURNS }) => { const state = mkTmp('meta-turns-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root, executors }; };
const guarded = (exe, args, opts) => { if (exe !== process.execPath) throw new Error(`refused to start ${exe}`); return spawn(exe, args, { ...opts, windowsHide: true }); };   // never a vendor CLI
const mk = (p, ex = 'other', x = {}) => createChat({ project: p, config: config(ex), spawnFn: guarded, env: { ...process.env, NORN_TEST_KEY: KEY }, joinMs: 100, wakeMs: 100, ...x });
const next = (chat, pred, ms = 30000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const lines = p => readThread(p.state).items, kinds = (p, k) => lines(p).filter(l => l.kind === k), texts = p => kinds(p, 'text').map(l => l.text);
const say = async (chat, text) => { const t = next(chat, l => l.kind === 'turn'); chat.send(text); return t; };
const sent = (p, sid) => JSON.parse(fs.readFileSync(path.join(p.state, 'chat', 'fake-sessions', `${sid}.json`), 'utf8')).messages;
async function until(fn, what, ms = 30000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`); await new Promise(r => setTimeout(r, 20)); } }
const idle = chat => until(() => !chat.status().running && !chat.status().busy, 'the turn\'s process to end');

test('S2 (a) five messages: five start lines with five pids, one segment of style turns, no stop line, the fifth answer still names the first', async () => {
  const p = proj(), chat = await mk(p);
  try {
    for (let i = 1; i <= 5; i++) await say(chat, `m${i}`);
    const st = kinds(p, 'start');
    assert.equal(st.length, 5);
    assert.equal(new Set(st.map(s => s.pid)).size, 5, 'one process per message');
    assert.deepEqual(st.map(s => s.resume), [false, true, true, true, true]);
    const sg = kinds(p, 'segment');
    assert.equal(sg.length, 1); assert.equal(sg[0].style, 'turns');
    assert.equal(kinds(p, 'stop').length, 0, 'a clean turn writes no stop line');
    assert.equal(kinds(p, 'session').length, 5, 'a session line per process');
    assert.match(texts(p).at(-1), /^heard m5 \(turn 5; first: m1\)/);
  } finally { await chat.close(); }
});

test('S2 (b)(l) sends while a turn runs wait in the hub, in order, one turn each; two sends in one tick start one process; turnRunning reads the thread', async () => {
  const p = proj(), chat = await mk(p);
  try {
    const up = next(chat, l => l.kind === 'session');
    chat.send('!slow 1500');
    await up;
    assert.equal(chat.send('two').queued, true); assert.equal(chat.send('three').queued, true);
    assert.equal(chat.status().queued, 2); assert.equal(chat.status().busy, true);
    const seen = [];
    const off = chat.subscribe(l => { if (l.kind === 'turn') seen.push([chat.status().queued, chat.status().busy]); });
    await until(() => kinds(p, 'turn').length === 3, 'three turns');
    off();
    assert.deepEqual(seen, [[2, true], [1, true], [0, false]], 'busy until the last waiting message is answered');
    assert.deepEqual(texts(p).map(t => t.split(' (')[0]), ['heard !slow 1500', 'heard two', 'heard three']);
    assert.equal(kinds(p, 'start').length, 3);
    const all = lines(p), first = all.findIndex(l => l.kind === 'turn');
    assert.equal(turnRunning(all.slice(0, first + 1)), true, 'two owner lines still wait after the first turn line');
    assert.equal(turnRunning(all), false);
    await idle(chat);
    assert.equal(chat.send('a').ok, true); assert.equal(chat.send('b').queued, true, 'the same tick: the second waits');
    await until(() => kinds(p, 'turn').length === 5, 'the two turns');
    const st = kinds(p, 'start').slice(3);
    assert.equal(st.length, 2); assert.notEqual(st[0].pid, st[1].pid);
    const tail = lines(p).slice(lines(p).findIndex(l => l.kind === 'owner' && l.text === 'a'));
    assert.ok(tail.findIndex(l => l.kind === 'turn') < tail.findLastIndex(l => l.kind === 'start'), 'the second process starts after the first turn');
  } finally { await chat.close(); }
});

test('S2 (c) an interrupt during a slow turn: the interrupt line, then turn interrupted; no stop line; the next message is answered in the same segment', async () => {
  const p = proj(), chat = await mk(p);
  try {
    const up = next(chat, l => l.kind === 'session');
    chat.send('!slow 20000');
    await up;
    const t = next(chat, l => l.kind === 'turn');
    assert.equal(chat.interrupt(), true);
    const turn = await t;
    assert.deepEqual([turn.ok, turn.subtype], [false, 'interrupted']);
    const ks = lines(p).map(l => l.kind);
    assert.equal(ks.indexOf('interrupt') + 1, ks.indexOf('turn'), 'interrupt, then the turn line');
    assert.equal(kinds(p, 'stop').length, 0);
    const ans = await say(chat, 'after');
    assert.equal(ans.ok, true); assert.equal(ans.seg, 1);
    assert.equal(kinds(p, 'start').at(-1).resume, true);
    assert.match(texts(p).at(-1), /^heard after/);
  } finally { await chat.close(); }
});

test('S2 (d) !crash: a failed turn and stop why exit; the next message is answered', async () => {
  const p = proj(), chat = await mk(p);
  try {
    const st = next(chat, l => l.kind === 'stop');
    const turn = await say(chat, '!crash');
    assert.equal(turn.ok, false);
    const stop = await st;
    assert.deepEqual([stop.why, stop.code], ['exit', 3]);
    assert.equal(turnRunning(lines(p)), false);
    const ans = await say(chat, 'still there?');
    assert.equal(ans.ok, true);
    assert.match(texts(p).at(-1), /^heard still there\?/);
  } finally { await chat.close(); }
});

test('S2 (e) past handoff_k the hand-off is a turn of its own: the file is written, the next message starts a new segment that carries it', async () => {
  const p = proj(), chat = await mk(p);
  try {
    await say(chat, 'thread: fix the water');
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2);
    await say(chat, '!ctx 115000');
    const seg2 = await s2, sid1 = kinds(p, 'segment')[0].session_id;
    assert.deepEqual([seg2.why, seg2.handoff, seg2.style], ['handoff', 1, 'turns']);
    assert.match(sent(p, sid1).at(-1), /^NORN HAND-OFF/, 'the hand-off turn ran on the old session');
    const ho = kinds(p, 'handoff');
    assert.deepEqual(ho.map(h => h.phase), ['turn', 'done']); assert.equal(ho[1].forced, false);
    assert.match(fs.readFileSync(ho[1].file, 'utf8'), /## Open threads\n- fix the water/);
    assert.equal(kinds(p, 'start').length, 3, 'the hand-off turn had a process of its own');
    assert.equal(kinds(p, 'start')[2].resume, true);
    await say(chat, 'what now?');
    const st = kinds(p, 'start').at(-1);
    assert.deepEqual([st.seg, st.resume], [2, false]);
    assert.match(sent(p, seg2.session_id)[0], /^NORN CARRY-OVER[\s\S]*## Open threads\n- fix the water[\s\S]*The owner's message:\nwhat now\?$/);
  } finally { await chat.close(); }
});

test('S2 (f)(g) an attach starts no process; a pick of another model applies to the next turn with no stop line and no roll', async () => {
  const p = proj(), chat = await mk(p);
  let off = null;
  try {
    await say(chat, 'hello');
    await idle(chat);
    off = attach(p.state);
    await new Promise(r => setImmediate(r));
    assert.equal(chat.status().running, false, 'no warm process for turns');
    assert.equal(kinds(p, 'start').length, 1);
    chat.pick({ model: 'other-big' });
    assert.equal(chat.status().rolling, null);
    await say(chat, 'bigger');
    assert.equal(kinds(p, 'start').at(-1).model, 'other-big');
    assert.equal(kinds(p, 'stop').length, 0);
    assert.equal(chat.status().rolling, null);
  } finally { off?.(); await chat.close(); }
});

test('S2 (h) a takeover from turns to stream: the leaving executor answers the hand-off turn in a process of its own, the stream executor carries it over', async () => {
  const p = proj(), chat = await mk(p);
  try {
    await say(chat, 'thread: fix the water');
    const sid1 = kinds(p, 'segment')[0].session_id, from = lines(p).length;
    chat.pick({ executor: 'fake' });
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('what now?');
    const seg2 = await s2; await ans;
    const roll = lines(p).slice(from).filter(l => ['handoff', 'stop', 'takeover', 'segment', 'start'].includes(l.kind)).map(l => [l.kind, l.phase ?? l.why ?? l.executor ?? null]);
    assert.deepEqual(roll, [['handoff', 'turn'], ['start', 'other'], ['handoff', 'done'], ['takeover', null], ['segment', 'takeover'], ['start', 'fake']]);
    assert.equal(lines(p).slice(from).find(l => l.kind === 'start').resume, true);
    assert.match(sent(p, sid1).at(-1), /^NORN HAND-OFF \(from Norn, not the owner\): the owner is moving this chat to fake\./);
    assert.equal(kinds(p, 'takeover')[0].handoff, 1);
    assert.equal(seg2.style, 'stream');
    assert.match(sent(p, seg2.session_id)[0], /^NORN CARRY-OVER[\s\S]*The owner's message:\nwhat now\?$/);
  } finally { await chat.close(); }
});

test('S2 (i) a takeover from stream to turns: no warm process after it, the first turns message carries the hand-off, the second resumes', async () => {
  const p = proj(), chat = await mk(p, 'fake');
  let off = null;
  try {
    await say(chat, 'thread: fix the water');
    off = attach(p.state);
    chat.pick({ executor: 'other' });
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('what now?');
    const seg2 = await s2; await ans;
    assert.deepEqual([seg2.why, seg2.style, seg2.executor], ['takeover', 'turns', 'other']);
    await say(chat, 'and then?');
    await idle(chat);
    const st = kinds(p, 'start').filter(l => l.seg === 2);
    assert.deepEqual(st.map(s => [s.resume, !!s.warm]), [[false, false], [true, false]], 'no warm start on turns');
    assert.equal(chat.status().running, false);
    const m = sent(p, seg2.session_id);
    assert.match(m[0], /^NORN CARRY-OVER[\s\S]*The owner's message:\nwhat now\?$/);
    assert.equal(m[1], 'and then?');
  } finally { off?.(); await chat.close(); }
});

test('S2 (j) a wake while a turn runs is a turn of its own after it', async () => {
  const p = proj();
  record(p.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'water' } });
  record(p.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which ores?', lane: 'water', options: [{ key: 'a', text: 'three' }, { key: 'b', text: 'four' }] } });
  const chat = await mk(p);
  try {
    await until(() => fs.existsSync(path.join(p.state, 'chat', 'news-cursor.json')), 'the chat\'s first look');
    const up = next(chat, l => l.kind === 'session');
    chat.send('!slow 1500');
    await up;
    record(p.state, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'need more ores', via: 'dashboard' } });
    await until(() => kinds(p, 'turn').length === 2, 'the wake turn');
    const ks = lines(p).filter(l => ['owner', 'event', 'start', 'turn'].includes(l.kind)).map(l => l.kind);
    assert.deepEqual(ks, ['owner', 'start', 'turn', 'event', 'start', 'turn']);
    assert.match(texts(p).at(-1), /^heard NORN EVENT/);
  } finally { await chat.close(); }
});

test('S2 (k) a cold seat is refused in words that name the executor and the style', async () => {
  const p = proj({ cold1: { ...TURNS, caps: { chat: 'cold' } } });
  await assert.rejects(createChat({ project: p, config: () => ({ ...config('other')(), executor: 'cold1' }), spawnFn: guarded }), /cold1[\s\S]*cold/);
  assert.equal(fs.existsSync(path.join(p.state, 'chat', 'chat.lock')), false, 'refused before the lease');
});

test('S2 a session command is refused on turns in plain words: the session lists none', async () => {
  const p = proj(), chat = await mk(p);
  try {
    await say(chat, 'hello');
    const r = chat.send('/context');
    assert.equal(r.sent, false);
    assert.match(kinds(p, 'norn').at(-1).text, /\/context[\s\S]*one process per message/);
  } finally { await chat.close(); }
});
