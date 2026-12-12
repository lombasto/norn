// controller-window W3 (PLAN 3.3, 2.2 causes 3 and 8): writing while the controller works. The chat CLI echoes each message it takes
// (--replay-user-messages, MEASURED on claude: at a turn's start, a mid-turn one after the next tool result); that echo is the moment a
// message is taken, and the count of owed turns follows the echoes and the results - no quiet-time guess. The fake CLI does the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createChat, readThread } from '../engine/lib/chat.mjs';
import { chatEvents } from '../engine/lib/harness/claude.mjs';
import { adapterFor } from '../engine/lib/harness/index.mjs';
import { chatReadSettings, chatTools } from '../engine/lib/chatact.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const proj = () => { const state = mkTmp('meta-steer-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root }; };
const fakeChat = (p, o = {}) => createChat({ project: p, executor: 'fake', model: 'fake-m', effort: 'high', idleMs: 60000, ...o });
const next = (chat, pred, ms = 15000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
// n lines of one kind: ONE listener made before the sends - the chat hands out every line of a stdout chunk in one synchronous loop, so a
// second next() made after the first resolves can miss a line of the same chunk
const nextN = (chat, pred, n, ms = 15000) => new Promise((res, rej) => {
  const got = [], t = setTimeout(() => { off(); rej(new Error(`timeout waiting for ${n} chat events (${got.length} seen)`)); }, ms);
  const off = chat.subscribe(l => { if (pred(l) && got.push(l) === n) { clearTimeout(t); off(); res(got); } });
});
const lines = p => readThread(p.state).items;
const turn = l => l.kind === 'turn';

test('two turn ends handed out in one go are both seen by a wait for two', async () => {
  // the chat's subscribe contract: a Set of listeners, every listener called per line in one synchronous loop (chat.mjs append), and two
  // lines of one stdout chunk go out with no microtask between them - a second wait made after the first resolves never hears the second
  const subs = new Set(), stand = { subscribe: fn => { subs.add(fn); return () => subs.delete(fn); } };
  const both = () => { for (const l of [{ kind: 'turn' }, { kind: 'turn' }]) for (const fn of subs) fn(l); };
  const w = (async () => { await next(stand, turn, 200); return next(stand, turn, 200); })(); both();
  await assert.rejects(w, /timeout waiting for a chat event/, 'two next() in a row: the second listens too late');
  const two = nextN(stand, turn, 2, 200); both();
  assert.equal((await two).length, 2, 'one listener made first counts both');
});

test('W3 busy clears at the result when a message was folded into the turn', async () => {
  const p = proj(), chat = await fakeChat(p), taken = [], ends = [];
  const offL = chat.subscribeLive(e => { if (e.kind === 'taken') taken.push({ text: e.text, at: Date.now() }); });
  const offT = chat.subscribe(l => { if (l.kind === 'turn') ends.push({ busy: chat.status().busy, at: Date.now() }); });
  try {
    const tool = next(chat, l => l.kind === 'tool');
    chat.send('!slowtool 300');
    await tool;   // the turn runs: a tool is out
    const sent = Date.now(), r = chat.send('and also this');
    assert.ok(r.ok && !r.queued, 'a turn never holds a send: it goes to the CLI at once');
    assert.equal(chat.status().busy, true);
    await next(chat, l => l.kind === 'turn');
    assert.deepEqual(taken.map(t => t.text), ['!slowtool 300', 'and also this'], 'each message echoed once, as the CLI took it');
    assert.ok(taken[1].at - sent < 1000, `taken at the next step: ${taken[1].at - sent} ms`);
    assert.equal(ends.length, 1, 'one result for the two sends'); assert.equal(ends[0].busy, false, 'busy is false at that result');
    await new Promise(res => setTimeout(res, 500));
    assert.equal(lines(p).filter(l => l.kind === 'turn').length, 1, 'no second turn: the steered message was folded');
    assert.equal(chat.status().busy, false);
    const t = next(chat, l => l.kind === 'turn'); chat.send('next'); await t;
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /^heard next/, 'the next message is answered at once');
  } finally { offL(); offT(); await chat.close(); }
});

test('W3 a message the running turn did not take stays owed: busy holds through that result and clears at its own', async () => {
  const p = proj(), chat = await fakeChat(p), ends = [];
  const offT = chat.subscribe(l => { if (l.kind === 'turn') ends.push(chat.status().busy); });
  try {
    const writing = next(chat, l => l.kind === 'owner');
    const two = nextN(chat, turn, 2);   // before the sends: both results can come in one stdout chunk
    chat.send('!slow 300'); await writing;
    chat.send('after it');   // no tool step left in that turn: the CLI takes it as the next turn
    await two;
    assert.deepEqual(ends, [true, false], 'still owed at the first result, done at the second');
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /^heard after it/);
  } finally { offT(); await chat.close(); }
});

test('W3 the 15 s settle guess is gone from the chat', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'lib', 'chat.mjs'), 'utf8');
  assert.ok(!/SETTLE_MS|settleMs|\.settle\b/.test(src), 'no quiet-time guess: the echo and the result decide');
  const fake = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'bin', 'fake-chat.mjs'), 'utf8');
  assert.ok(!/!fold/.test(fake), 'the fake folds as the CLI does (a message taken at the next step), not on a scripted word');
});

test('W3 claude\'s echo of a taken message is the taken event; a tool result and an interrupt\'s note are not (shapes MEASURED, claude 2.x)', () => {
  const sid = 'ae4c7a83-0000-4000-8000-000000000000';
  const echo = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Also tell me the word BANANA at the end.' }] }, session_id: sid, parent_tool_use_id: null, uuid: 'u1', timestamp: '2026-12-08T01:13:10.795Z', isReplay: true };
  assert.deepEqual(chatEvents(JSON.stringify(echo)), [{ kind: 'taken', text: 'Also tell me the word BANANA at the end.' }]);
  const result = { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'toolu_1', type: 'tool_result', content: 'one', is_error: false }] }, parent_tool_use_id: null, session_id: sid, uuid: 'u2' };
  assert.deepEqual(chatEvents(JSON.stringify(result)).map(e => e.kind), ['result']);
  const cut = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] }, session_id: sid, parent_tool_use_id: null, uuid: 'u3' };
  assert.deepEqual(chatEvents(JSON.stringify(cut)), [], 'not a replay: no message of his was taken');
  assert.ok(adapterFor('claude').chatCommand({ exe: 'claude', model: 'm', effort: 'e', session_id: sid, readGuard: chatReadSettings(), tools: chatTools() }).args.includes('--replay-user-messages'));
});
