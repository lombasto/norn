// RM-b-106 S4 (any-controller, PLAN 3.1 / 3.6): the chat hub serves `cold` - one process per message as `turns`, but no session: nothing
// is resumed, every run gets Norn's cold carry (the last turns of the segment). And a CLI that reports no tokens: Norn estimates the context
// (usage { est: true }) and the cost line says the tokens are not reported. Every executor here is a runner-fake claude-compatible entry or
// the built-in fake: engine/bin/fake-chat.mjs, no vendor CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createChat, readThread, turnRunning, chatCost } from '../engine/lib/chat.mjs';
import { record } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const KEY = 'k-cold-not-in-any-file';
const COLD = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'cold-model', caps: { chat: 'cold' } };
const QUIET = { ...COLD, model: 'quiet-model', caps: { chat: 'turns', usage: 'none' } }, LOUD = { ...COLD, model: 'loud-model', caps: { chat: 'turns' } };
const row = (name, label, style) => ({ name, label, ok: true, style, models: [`${name}-model`], model: `${name}-model`, exe: process.execPath });
const ROWS = [{ name: 'fake', label: 'fake', ok: true, style: 'stream', models: ['fake-m'], model: 'fake-m' }, row('cold', 'Cold', 'cold'), row('quiet', 'Quiet', 'turns'), row('loud', 'Loud', 'turns')];
const CTX = { no_new_step_k: 90, handoff_k: 110, hard_max_k: 150 };
const config = (ex, context = CTX) => () => ({ executor: ex, exe: process.execPath, model: ex === 'fake' ? 'fake-m' : `${ex}-model`, effort: 'high', idleMs: 60000, rawShell: 'off', context,
  choices: { models: [ex === 'fake' ? 'fake-m' : `${ex}-model`], efforts: ['low', 'high'], alias: {}, executors: ROWS } });
const proj = () => { const state = mkTmp('meta-cold-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root, executors: { cold: COLD, quiet: QUIET, loud: LOUD } }; };
const guarded = (exe, args, opts) => { if (exe !== process.execPath) throw new Error(`refused to start ${exe}`); return spawn(exe, args, { ...opts, windowsHide: true }); };   // never a vendor CLI
const mk = (p, ex = 'cold', context = CTX) => createChat({ project: p, config: config(ex, context), spawnFn: guarded, env: { ...process.env, NORN_TEST_KEY: KEY }, joinMs: 100, wakeMs: 100 });
const next = (chat, pred, ms = 30000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const lines = p => readThread(p.state).items, kinds = (p, k) => lines(p).filter(l => l.kind === k), texts = p => kinds(p, 'text').map(l => l.text);
const say = async (chat, text) => { const t = next(chat, l => l.kind === 'turn'); chat.send(text); return t; };
const sent = (p, sid) => JSON.parse(fs.readFileSync(path.join(p.state, 'chat', 'fake-sessions', `${sid}.json`), 'utf8')).messages;
const lastSent = p => sent(p, kinds(p, 'session').at(-1).session_id);
const idle = chat => until(() => !chat.status().running && !chat.status().busy, 'the turn\'s process to end');
async function until(fn, what, ms = 30000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`); await new Promise(r => setTimeout(r, 20)); } }

test('S4 (a)(b) three messages on a cold executor: three fresh processes, one segment, the third run sees the first two turns; the first carries nothing, nor the first after /clear', async () => {
  const p = proj(), chat = await mk(p);
  try {
    for (const m of ['m1', 'm2', 'm3']) await say(chat, m);
    const st = kinds(p, 'start'), ses = kinds(p, 'session'), sg = kinds(p, 'segment');
    assert.equal(st.length, 3); assert.equal(new Set(st.map(s => s.pid)).size, 3, 'one process per message');
    assert.deepEqual(st.map(s => s.resume), [false, false, false], 'nothing is resumed');
    assert.equal(sg.length, 1); assert.equal(sg[0].style, 'cold');
    assert.equal(kinds(p, 'stop').length, 0, 'a clean turn writes no stop line');
    assert.equal(ses.length, 3, 'a session line per process'); assert.equal(new Set([...ses.map(s => s.session_id), sg[0].session_id]).size, 4, 'each process its own id; the segment keeps Norn\'s');
    assert.deepEqual(sent(p, ses[0].session_id), ['m1'], '(b) the first message is his words alone');
    const third = sent(p, ses[2].session_id);
    assert.equal(third.length, 1);
    assert.match(third[0], /^NORN COLD CARRY \(from Norn, not the owner's words\)[\s\S]*norn_boot[\s\S]*m1[\s\S]*heard m1[\s\S]*m2[\s\S]*heard [\s\S]*m2[\s\S]*The owner's message:\nm3$/);
    await idle(chat);
    chat.send('/clear');
    await say(chat, 'after');
    assert.deepEqual(lastSent(p), ['after'], '(b) after /clear: none of the turns before it');
    assert.equal(kinds(p, 'segment').at(-1).why, 'clear');
  } finally { await chat.close(); }
});

test('S4 (c) a send while a slow turn runs waits for a turn of its own; an interrupt ends the turn; the next message is answered in the same segment', async () => {
  const p = proj(), chat = await mk(p);
  try {
    const up = next(chat, l => l.kind === 'session');
    chat.send('!slow 1500');
    await up;
    assert.equal(chat.send('two').queued, true);
    await until(() => kinds(p, 'turn').length === 2, 'two turns');
    assert.match(texts(p)[0], /^heard !slow 1500/); assert.match(texts(p)[1], /The owner's message:\ntwo \(turn 1;/);
    await idle(chat);
    chat.send('/clear');   // a segment's first message carries nothing: the fake reads "!slow" only as the whole message
    const up2 = next(chat, l => l.kind === 'session');
    chat.send('!slow 20000');
    await up2;
    const t = next(chat, l => l.kind === 'turn');
    assert.equal(chat.interrupt(), true);
    const turn = await t;
    assert.deepEqual([turn.ok, turn.subtype], [false, 'interrupted']);
    const ks = lines(p).map(l => l.kind);
    assert.equal(ks.lastIndexOf('interrupt') + 1, ks.lastIndexOf('turn'), 'interrupt, then the turn line');
    const ans = await say(chat, 'after');
    assert.equal(ans.ok, true); assert.equal(ans.seg, 2);
    assert.equal(kinds(p, 'segment').length, 2, 'no segment after the interrupt');
    assert.match(texts(p).at(-1), /The owner's message:\nafter \(turn 1;/);
  } finally { await chat.close(); }
});

test('S4 (d) /compact on a cold seat: Norn says there is no session to hand off; no hand-off, no process', async () => {
  const p = proj(), chat = await mk(p);
  try {
    await say(chat, 'hello');
    await idle(chat);
    chat.send('/compact');
    assert.match(kinds(p, 'norn').at(-1).text, /Cold keeps no session[\s\S]*nothing to hand off[\s\S]*\/clear/);
    assert.equal(kinds(p, 'handoff').length, 0); assert.equal(kinds(p, 'start').length, 1); assert.equal(chat.status().running, false);
  } finally { await chat.close(); }
});

test('S4 (e) a takeover from cold to stream: no hand-off turn, a FORCED hand-off that says the executor keeps no session, the stream executor carries it over', async () => {
  const p = proj(), chat = await mk(p);
  try {
    await say(chat, 'thread: fix the water');
    const from = lines(p).length;
    chat.pick({ executor: 'fake' });
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('what now?');
    const seg2 = await s2; await ans;
    assert.deepEqual(lines(p).slice(from).filter(l => l.kind === 'start').map(l => l.executor), ['fake'], 'no process of the cold executor after the pick');
    const done = kinds(p, 'handoff').filter(h => h.phase === 'done');
    assert.equal(kinds(p, 'handoff').length, 1); assert.equal(done[0].forced, true);
    assert.match(fs.readFileSync(done[0].file, 'utf8'), /FORCED: Cold keeps no session between messages/);
    assert.equal(kinds(p, 'takeover')[0].handoff, 1);
    assert.deepEqual([seg2.why, seg2.style], ['takeover', 'stream']);
    assert.match(sent(p, seg2.session_id)[0], /^NORN CARRY-OVER[\s\S]*FORCED[\s\S]*The owner's message:\nwhat now\?$/);
  } finally { await chat.close(); }
});

test('S4 (f) a takeover from stream to cold: the first cold message carries the hand-off, the second the cold carry naming its file, with no digest', async () => {
  const p = proj(), chat = await mk(p, 'fake');
  try {
    await say(chat, 'thread: fix the water');
    chat.pick({ executor: 'cold' });
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('what now?');
    const seg2 = await s2; await ans;
    assert.deepEqual([seg2.why, seg2.style, seg2.handoff], ['takeover', 'cold', 1]);
    await say(chat, 'and then?');
    const ses = kinds(p, 'session').filter(l => l.seg === 2);
    assert.equal(ses.length, 2);
    assert.match(sent(p, ses[0].session_id)[0], /^NORN CARRY-OVER[\s\S]*The owner's message:\nwhat now\?$/);
    const m2 = sent(p, ses[1].session_id)[0];
    assert.match(m2, /^NORN COLD CARRY[\s\S]*handoff-1\.md[\s\S]*what now\?[\s\S]*The owner's message:\nand then\?$/);
    assert.match(m2, /## The last turns, verbatim\n\*\*owner\*\* \([^)]*\): what now\?\n\*\*controller\*\*: heard NORN CARRY-OVER/, 'the turns of this segment, its first owner line too');
    const echo = kinds(p, 'text').find(l => l.seg === 2).text.slice(0, 2000), n = t => t.split('# State digest').length;
    assert.equal(n(m2), n(echo), 'no digest of its own: only the one in the echoed answer');
  } finally { await chat.close(); }
});

test('S4 (g) a wake on a cold seat is a turn of its own that starts with the cold carry', async () => {
  const p = proj();
  record(p.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'water' } });
  record(p.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which ores?', lane: 'water', options: [{ key: 'a', text: 'three' }, { key: 'b', text: 'four' }] } });
  const chat = await mk(p);
  try {
    await until(() => fs.existsSync(path.join(p.state, 'chat', 'news-cursor.json')), 'the chat\'s first look');
    await say(chat, 'hello');
    record(p.state, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'need more ores', via: 'dashboard' } });
    await until(() => kinds(p, 'turn').length === 2, 'the wake turn');
    assert.deepEqual(lines(p).filter(l => ['owner', 'event', 'start', 'turn'].includes(l.kind)).map(l => l.kind), ['owner', 'start', 'turn', 'event', 'start', 'turn']);
    assert.match(lastSent(p)[0], /^NORN COLD CARRY[\s\S]*hello[\s\S]*NORN EVENT/);
  } finally { await chat.close(); }
});

test('S4 (h) past the context limit a cold chat starts no hand-off and has no context reading', async () => {
  const p = proj(), chat = await mk(p, 'cold', { no_new_step_k: 0.01, handoff_k: 0.02, hard_max_k: 0.05 });
  try {
    for (let i = 0; i < 3; i++) await say(chat, `long ${i} ${'x'.repeat(2000)}`);
    await until(() => !chat.status().busy, 'the last turn');
    assert.equal(kinds(p, 'handoff').length, 0); assert.equal(kinds(p, 'segment').length, 1);
    assert.equal(kinds(p, 'usage').length, 0, 'nothing accumulates: no reading'); assert.equal(chat.status().ctx, null);
  } finally { await chat.close(); }
});

test('S4 (i) the estimate: a turns CLI with no usage gets usage { est } per turn, the hand-off starts past handoff_k; one that reports usage gets none', async () => {
  const p = proj(), chat = await mk(p, 'quiet', { no_new_step_k: 0.5, handoff_k: 1, hard_max_k: 50 });
  try {
    await say(chat, 'hello');
    const sid = kinds(p, 'segment')[0].session_id, u1 = kinds(p, 'usage');
    assert.equal(u1.length, 1); assert.equal(u1[0].est, true);
    assert.equal(u1[0].ctx, Math.ceil((sent(p, sid)[0].length + texts(p)[0].length) / 4), 'the characters written and given back / 4');
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2);
    await say(chat, 'y'.repeat(5000));
    const u2 = kinds(p, 'usage')[1];
    assert.equal(u2.est, true); assert.equal(u2.ctx, u1[0].ctx + Math.ceil((sent(p, sid)[1].length + texts(p)[1].length) / 4));
    const seg2 = await s2;
    assert.deepEqual(kinds(p, 'handoff').map(h => h.phase), ['turn', 'done']); assert.equal(kinds(p, 'handoff')[1].forced, false);
    await say(chat, 'what now?');
    assert.match(sent(p, seg2.session_id)[0], /^NORN CARRY-OVER[\s\S]*The owner's message:\nwhat now\?$/);
  } finally { await chat.close(); }
  const q = proj(), loud = await mk(q, 'loud');
  try {
    await say(loud, 'hello');
    assert.ok(kinds(q, 'usage').length > 0); assert.equal(kinds(q, 'usage').filter(l => l.est).length, 0, 'a CLI reading: no estimate');
  } finally { await loud.close(); }
});

test('S4 the estimate never stands over a reading: a segment whose CLI has given one keeps it through a turn with none (a Stop before the first model call), also after a restart', async () => {
  const stopped = async chat => { const up = next(chat, l => l.kind === 'session'), t = next(chat, l => l.kind === 'turn'); chat.send('!slow 20000'); await up; assert.equal(chat.interrupt(), true); assert.equal((await t).subtype, 'interrupted'); await idle(chat); };
  const p = proj();
  let chat = await mk(p, 'loud');
  try {
    await say(chat, 'hello');
    const real = kinds(p, 'usage').at(-1).ctx;
    assert.ok(Number.isFinite(real));
    await stopped(chat);
    assert.equal(kinds(p, 'usage').filter(l => l.est).length, 0, 'no estimate over the CLI\'s reading');
    await chat.close();
    chat = await mk(p, 'loud');
    await stopped(chat);
    assert.equal(kinds(p, 'usage').filter(l => l.est).length, 0, 'nor after a restart (the reading is in the thread)');
    assert.equal(chat.status().ctx, real);
  } finally { await chat.close(); }
  const q = proj(), first = await mk(q, 'loud');   // a first turn with no reading has nothing under it: it gets the estimate
  try { await stopped(first); assert.deepEqual(kinds(q, 'usage').map(l => l.est), [true]); } finally { await first.close(); }
});

test('S4 (j) chatCost counts the turns with no usage; /cost says the tokens are not reported by the executor', async () => {
  const ts = new Date().toISOString(), turn = u => ({ ts, kind: 'turn', ok: true, ...(u ? { usage: { input: 10, cache_read: 0, cache_write: 0, output: 5 } } : {}) });
  assert.deepEqual((({ turns, tokens, unreported }) => ({ turns, tokens, unreported }))(chatCost([{ ts, kind: 'start' }, turn(false), turn(false)])), { turns: 2, tokens: 0, unreported: 2 });
  assert.deepEqual((({ turns, tokens, unreported }) => ({ turns, tokens, unreported }))(chatCost([{ ts, kind: 'start' }, turn(true), turn(false)])), { turns: 2, tokens: 15, unreported: 1 });
  const p = proj(), chat = await mk(p, 'quiet');
  try {
    await say(chat, 'hello');
    chat.send('/cost');
    assert.match(kinds(p, 'norn').at(-1).text, /^chat today: 1 turn · tokens not reported by Quiet/);
  } finally { await chat.close(); }
});

test('S4 (k) turnRunning on a cold thread: two owner lines before the first turn line - one still owed', () => {
  const ls = [{ kind: 'segment', n: 1, style: 'cold' }, { kind: 'owner', text: 'a' }, { kind: 'start' }, { kind: 'owner', text: 'b' }, { kind: 'turn', ok: true }];
  assert.equal(turnRunning(ls), true);
  assert.equal(turnRunning([...ls, { kind: 'start' }, { kind: 'turn', ok: true }]), false);
});
