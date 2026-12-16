// Controller lifecycle replay: drive the pipes, child exit and disk completion independently. No vendor process or clock waits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, on } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { createChat, seatMark } from '../engine/lib/chat.mjs';
import { mkTmp } from './helpers/tmp.mjs';

// Only the hub's timers: the test runner and filesystem keep their own clocks.
const delays = { graceMs: 81001, idleMs: 81002, wakeMs: 81003, outboxMs: 81004, handoffMs: 81005 };
function timers(t) {
  const active = new Set();
  for (const kind of ['Timeout', 'Interval']) {
    const set = globalThis[`set${kind}`], clear = globalThis[`clear${kind}`];
    t.mock.method(globalThis, `set${kind}`, (fn, ms, ...args) => {
      if (!Object.values(delays).includes(ms)) return set(fn, ms, ...args);
      const token = { ms }; active.add(token); return token;
    });
    t.mock.method(globalThis, `clear${kind}`, token => { if (!active.delete(token)) clear(token); });
  }
  return active;
}

async function replay(t) {
  const active = timers(t), lines = [], writes = [], children = [], bus = new EventEmitter(), events = on(bus, 'input');
  const project = { name: 'p', state: mkTmp('chat-replay-', 'p') }, list = ['fake', 'claude'], settings = { model: 'first' };
  const config = () => {
    const mark = seatMark(project, 'fake');
    const executors = list.map(name => ({ name, label: name, ok: true, ...(name === 'fake' && mark ? { ...mark, gated: true, mark: true } : {}) }));
    return { ...settings, executor: mark ? 'claude' : 'fake', exe: 'unused', list, choices: { executors } };
  };
  function spawnFn() {
    const child = new EventEmitter();
    children.push(child);
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    const input = word => { writes.push(word); bus.emit('input', word); };
    child.stdin.write = raw => { const row = JSON.parse(raw); input(row.request?.subtype ?? row.message.content[0].text); };
    child.stdin.end = () => input('end');
    child.row = row => child.stdout.emit('data', Buffer.from(JSON.stringify(row) + '\n'));
    child.init = id => child.row({ type: 'system', subtype: 'init', session_id: id });
    child.echo = text => child.row({ type: 'user', isReplay: true, message: { content: text } });
    child.result = error => child.row({ type: 'result', subtype: error ? 'error' : 'success', result: error });
    child.exit = () => child.emit('close', 0);
    return child;
  }
  const chat = await createChat({ project, config, spawnFn, ...delays });
  chat.subscribe(line => lines.push(line));
  t.after(async () => {
    if (chat.status().running) children.at(-1).exit();
    await chat.close();
    await events.return();
  });
  const next = async () => (await events.next()).value[0];
  chat.send('one');
  assert.equal(await next(), 'one');
  const first = children[0];
  first.init(chat.status().session_id); first.echo('one');
  return { chat, first, children, settings, next, writes, lines, active };
}

test('replay settings during a turn: resume once, ignore retired pipes and deliver the queue in order', async t => {
  const { chat, first, children, settings, next, writes, lines } = await replay(t);
  settings.model = 'second';
  assert.ok(chat.send('two').queued); assert.ok(chat.send('three').queued);
  first.result();
  assert.equal(await next(), 'end'); first.exit();
  assert.equal(await next(), 'two'); assert.equal(await next(), 'three');
  first.init('retired'); first.result();
  children[1].result(); children[1].result();
  assert.deepEqual(writes, ['one', 'end', 'two', 'three']);
  assert.deepEqual(lines.filter(l => l.kind === 'start').map(l => [l.resume, l.model]), [[false, 'first'], [true, 'second']]);
  assert.equal(chat.status().segment, 1);
  assert.equal(lines.filter(l => l.kind === 'turn').length, 3);
});

test('replay interrupt before failover: retry only the failed message and its unacknowledged successor', async t => {
  const { chat, first, next, lines, children } = await replay(t);
  assert.ok(chat.interrupt()); assert.equal(await next(), 'interrupt');
  first.result('interrupted');
  chat.send('two'); chat.send('three');
  assert.equal(await next(), 'two'); assert.equal(await next(), 'three');
  first.echo('two'); first.result('Claude AI usage limit reached');
  assert.equal(await next(), 'end'); first.exit();
  assert.match(await next(), /^NORN CARRY-OVER[\s\S]*\ntwo$/);
  assert.equal(await next(), 'three');
  children[1].result(); children[1].result();
  assert.equal(chat.status().busy, false);
  assert.deepEqual(lines.filter(l => l.kind === 'owner').map(l => l.text), ['one', 'two', 'three']);
  assert.deepEqual(lines.filter(l => l.kind === 'takeover').map(l => l.cause), ['limit']);
});

test('replay compact: session chatter during handoff cannot move its divider to a different segment', async t => {
  const { chat, first, next, lines, children } = await replay(t);
  first.result(); chat.send('/compact');
  assert.match(await next(), /## Open threads/);
  assert.equal(chat.interrupt(), false);
  assert.ok(chat.send('two').queued);
  first.init('late-vendor-id');
  first.row({ type: 'assistant', message: { content: [{ type: 'text', text: 'keep this note' }] } });
  first.result();
  assert.equal(await next(), 'end'); first.exit();
  assert.match(await next(), /^NORN CARRY-OVER[\s\S]*keep this note[\s\S]*\ntwo$/);
  children[1].result();
  assert.deepEqual(lines.filter(l => l.kind === 'handoff').map(l => [l.phase, l.seg]), [['turn', 1], ['done', 1]]);
  assert.equal(chat.status().segment, 2);
  assert.equal(chat.status().busy, false);
});

test('replay close after exit: retain the lease through an outstanding handoff write', async t => {
  const { chat, first, next, lines, active } = await replay(t);
  const gate = Promise.withResolvers(), writing = Promise.withResolvers(), released = [];
  const { writeFile, readFile } = fs.promises;
  t.mock.method(fs.promises, 'writeFile', async (file, ...args) => {
    if (path.basename(file) === 'handoff-1.md') { writing.resolve(); await gate.promise; }
    return writeFile(file, ...args);
  });
  t.mock.method(fs.promises, 'readFile', (file, ...args) => {
    if (path.basename(file) === 'chat.lock') released.push(lines.at(-1).kind);
    return readFile(file, ...args);
  });
  first.result(); chat.send('/compact'); await next();
  first.exit(); await writing.promise;
  const closed = chat.close();
  gate.resolve(); await closed;
  assert.deepEqual(released, ['segment']);
  assert.equal(chat.status().segment, 2);
  assert.equal(active.size, 0);
});

test('replay close during settings rollover: one end, no timer, no restart or late send', async t => {
  const { chat, first, next, writes, active, settings, children } = await replay(t);
  first.result(); settings.model = 'second';
  assert.ok(chat.send('two').queued);
  assert.equal(await next(), 'end');
  const closed = chat.close();
  first.exit(); await closed;
  assert.equal(active.size, 0);
  assert.deepEqual(writes, ['one', 'end']);
  assert.equal(chat.status().busy, false);
  assert.throws(() => chat.send('late'), /closed/);
  assert.equal(children.length, 1);
});
