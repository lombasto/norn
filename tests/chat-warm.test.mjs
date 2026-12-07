// controller-window L4: the chat stays warm while a window is open. attach(state) (a page's state stream on that project, routes/stream.mjs)
// counts the windows per project; the first attach starts the process with no message (no turn, no usage line, no tokens), the idle
// stop waits until nobody is attached, a Settings change while attached restarts and warms again, and a hand-off's new segment is
// warmed but its first message still carries the hand-off over. A chat with no message yet is not warmed; a warm process that dies
// unused is not started again until a message. The spawn is the scripted fake CLI (engine/bin/fake-chat.mjs), no real claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createChat, readThread, attach, attached } from '../engine/lib/chat.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const proj = () => { const state = mkTmp('meta-warm-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root }; };
const CTX = { no_new_step_k: 90, handoff_k: 110, hard_max_k: 150 };
const mkChat = (p, cfg, o = {}) => createChat({ project: p, config: () => cfg, warmCheckMs: 50, ...o });
const cfgOf = (o = {}) => ({ executor: 'fake', model: 'fake-m', effort: 'high', idleMs: 60000, rawShell: 'off', context: { ...CTX }, ...o });
const next = (chat, pred, ms = 15000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const lines = p => readThread(p.state).items, kinds = p => lines(p).map(l => l.kind);
const say = async (chat, text) => { const t = next(chat, l => l.kind === 'turn'); chat.send(text); await t; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const sent = (p, sid) => JSON.parse(fs.readFileSync(path.join(p.state, 'chat', 'fake-sessions', `${sid}.json`), 'utf8')).messages;

test('L4: an attach starts the process with no turn and no usage line; the next message goes to that process', async () => {
  const p = proj(), chat = await mkChat(p, cfgOf({ idleMs: 150 }));
  let off = null;
  try {
    const idle = next(chat, l => l.kind === 'stop');
    await say(chat, 'hello');
    await idle;   // no window: stopped idle, as before
    assert.equal(chat.status().running, false);
    const before = lines(p).length, sid = lines(p)[0].session_id, started = next(chat, l => l.kind === 'start');
    off = attach(p.state);
    const st = await started;
    assert.deepEqual([st.warm, st.resume], [true, true], 'a warm start, the session resumed');
    await wait(200);   // the fake would have answered a message by now
    assert.deepEqual(lines(p).slice(before).map(l => l.kind), ['start'], 'no owner line, no turn, no usage: no message was sent');
    assert.deepEqual([chat.status().running, chat.status().busy], [true, false]);
    assert.equal(sent(p, sid).length, 1, 'the CLI was sent nothing more');
    await say(chat, 'again');
    assert.equal(lines(p).filter(l => l.kind === 'start').length, 2, 'the warm process answered: no third start');
    assert.deepEqual(lines(p).slice(before).map(l => l.kind).filter(k => k !== 'usage'), ['start', 'owner', 'session', 'text', 'turn']);
    assert.equal(attached(p.state), 1);
  } finally { off?.(); await chat.close(); }
  assert.equal(attached(p.state), 0, 'detached');
});

test('L4: a chat that has had no message is not warmed - its first message starts it, as before', async () => {
  const p = proj(), chat = await mkChat(p, cfgOf()), off = attach(p.state);
  try {
    await wait(300);
    assert.deepEqual(kinds(p), [], 'nothing started, nothing written');
    await say(chat, 'hello');
    assert.deepEqual(kinds(p).filter(k => k !== 'usage'), ['segment', 'owner', 'start', 'session', 'text', 'turn']);
    assert.equal(lines(p).find(l => l.kind === 'start').warm, undefined);
  } finally { off(); await chat.close(); }
});

test('L4: a warm process that dies unused is not started again by the next attach - only a message starts one', async () => {
  const p = proj(), first = await mkChat(p, cfgOf());
  await say(first, 'hello'); await first.close();
  const broken = (exe, args, opts) => spawn(process.execPath, ['-e', 'process.exit(1)'], { ...opts, windowsHide: true });
  const chat = await mkChat(p, cfgOf(), { spawnFn: broken });
  try {
    const died = next(chat, l => l.kind === 'stop' && l.why === 'exit');
    let off = attach(p.state);
    await died;
    off(); off = attach(p.state);
    await wait(300);
    off();
    const ls = lines(p).filter(l => l.kind === 'start');
    assert.equal(ls.length, 2, 'the first chat\'s start, then one warm start - not one per attach');
  } finally { await chat.close(); }
});

test('L4: a window opened before the chat exists counts - the chat warms when it is made; a second attach starts nothing more', async () => {
  const p = proj(), used = await mkChat(p, cfgOf());
  await say(used, 'hello'); await used.close();
  const off = attach(p.state), off2 = attach(p.state), chat = await mkChat(p, cfgOf());
  try {
    assert.equal((await next(chat, l => l.kind === 'start')).warm, true);
    await wait(100);
    assert.equal(lines(p).filter(l => l.kind === 'start').length, 2, 'two windows, one process (the first chat\'s start before)');
    off2(); off2();   // a second call of the same detach does nothing
    assert.equal(attached(p.state), 1);
  } finally { off(); await chat.close(); }
});

test('L4: the idle stop does not fire while attached and fires chat_idle_min after the last detach', async () => {
  const p = proj(), chat = await mkChat(p, cfgOf({ idleMs: 150 }));
  try {
    await say(chat, 'hello');   // no window: the idle clock runs from the turn's end ...
    const a = attach(p.state), b = attach(p.state);   // ... and an attach stops it
    await wait(450);
    assert.equal(chat.status().running, true, 'attached: no idle stop (3x the idle time)');
    assert.ok(!kinds(p).includes('stop'));
    await say(chat, 'again');   // a turn's end while attached arms no clock either
    await wait(450);
    a();
    await wait(450);
    assert.equal(chat.status().running, true, 'one window still open: no idle stop');
    const stop = next(chat, l => l.kind === 'stop'), t0 = Date.now();
    b();
    const s = await stop, took = Date.now() - t0;
    assert.deepEqual([s.why, s.code], ['idle', 0]);
    assert.ok(took >= 140 && took < 2000, `the idle stop came the idle time after the last detach (${took} ms)`);
    assert.equal(lines(p).filter(l => l.kind === 'start').length, 1, 'one process the whole time');
  } finally { await chat.close(); }
});

test('L4: a Settings change while attached restarts and warms again (the session resumed, nothing sent)', async () => {
  const p = proj(), cfg = cfgOf(), chat = await mkChat(p, cfg);
  let off = null;
  try {
    await say(chat, 'hello');
    off = attach(p.state);
    const restarted = next(chat, l => l.kind === 'start' && l.model === 'fake-n');
    cfg.model = 'fake-n';
    const st = await restarted;
    assert.deepEqual([st.warm, st.resume], [true, true], 'warm again, the session resumed');
    const ls = lines(p), stop = ls.filter(l => l.kind === 'stop').at(-1);
    assert.deepEqual([stop.why, stop.code], ['settings', 0]);
    assert.equal(ls.filter(l => l.kind === 'owner').length, 1, 'no message sent by the restart');
    assert.equal(ls.filter(l => l.kind === 'turn').length, 1, 'no turn');
    await wait(150);
    assert.equal(lines(p).filter(l => l.kind === 'start').length, 2, 'one restart, not a loop');
    await say(chat, 'after');
    assert.equal(lines(p).filter(l => l.kind === 'start').length, 2, 'the warm process answered');
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /^heard after \(turn 2; first: hello\)/, 'the same session');
  } finally { off?.(); await chat.close(); }
});

test('L4: no window, a Settings change does not start a process (the next message rolls it, as before)', async () => {
  const p = proj(), cfg = cfgOf(), chat = await mkChat(p, cfg);
  try {
    await say(chat, 'hello');
    cfg.model = 'fake-n';
    await wait(200);
    assert.equal(lines(p).filter(l => l.kind === 'start').length, 1);
    assert.ok(!kinds(p).includes('stop'));
  } finally { await chat.close(); }
});

test('L4: a hand-off while attached warms the new segment, and its first message still carries the hand-off over', async () => {
  const p = proj(), chat = await mkChat(p, cfgOf());
  let off = null;
  try {
    await say(chat, 'thread: fix the water');
    off = attach(p.state);
    const warm2 = next(chat, l => l.kind === 'start' && l.seg === 2);
    await say(chat, '!ctx 115000');
    const st = await warm2;
    assert.deepEqual([st.warm, st.resume], [true, false], 'the new segment: a fresh session, started warm');
    const sid2 = lines(p).filter(l => l.kind === 'segment').at(-1).session_id;
    await say(chat, 'what now?');
    const first = sent(p, sid2)[0];
    assert.match(first, /^NORN CARRY-OVER/, 'the warm process got the carry-over first');
    assert.match(first, /The owner's message:\nwhat now\?$/);
    await say(chat, 'and then?');
    assert.equal(sent(p, sid2)[1], 'and then?', 'carried once');
  } finally { off?.(); await chat.close(); }
});
