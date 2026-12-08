// controller-window M1 (PLAN 3.8): `/to <project> <text>` - the owner speaks to another project's controller from this project's window.
// Norn puts his exact words as HIS line in the target's thread (stamped with the window they came from) and starts its turn; the source
// thread gets his typed command and one Norn line, no model turn. Delivery goes through the target's own chat (createChat's peer hook).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createChat, readThread, threadFlushed } from '../engine/lib/chat.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const proj = name => { const state = mkTmp('meta-chatto-', name), root = path.join(path.dirname(path.dirname(state)), 'root-' + name); fs.mkdirSync(root, { recursive: true }); return { name, state, root }; };
const lines = p => readThread(p.state).items;
const next = (chat, pred, ms = 15000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
// two projects' chats in one process, each finding the other by name (what routes/controller.mjs wires through chatOf)
async function pair() {
  const a = proj('sappers'), b = proj('norn'), chats = {};
  const peers = () => Object.fromEntries(Object.keys(chats).map(n => [n, async (text, s) => chats[n].send(text, s)]));
  const mk = p => createChat({ project: p, executor: 'fake', model: 'fake-m', effort: 'high', idleMs: 60000, peers });
  chats.sappers = await mk(a); chats.norn = await mk(b);
  return { a, b, chats, close: () => Promise.all(Object.values(chats).map(c => c.close())) };
}

test('M1 /to norn <text>: his exact text is an owner line in norn\'s thread and its turn starts; the source gets one Norn line and no model turn', async () => {
  const { a, b, chats, close } = await pair();
  try {
    const turn = next(chats.norn, l => l.kind === 'turn');
    const r = await chats.sappers.send('/to norn make a fix lane for the inbox  thread faults');
    assert.equal(r.command, 'to'); assert.equal(r.sent, true);
    await turn; await threadFlushed(b.state); await threadFlushed(a.state);
    const own = lines(b).filter(l => l.kind === 'owner');
    assert.equal(own.length, 1); assert.equal(own[0].text, 'make a fix lane for the inbox  thread faults', 'his exact words, not the command');
    assert.equal(own[0].from, 'sappers', 'the delivered line says which project\'s window it came from');
    assert.ok(lines(b).some(l => l.kind === 'start'), 'the target\'s turn started');
    const src = lines(a);
    assert.deepEqual(src.filter(l => l.kind === 'norn').map(l => l.cmd), ['to'], 'one Norn line');
    assert.match(src.find(l => l.kind === 'norn').text, /norn/);
    assert.ok(!src.some(l => ['start', 'turn', 'text'].includes(l.kind)), 'no model turn in the source');
    assert.equal(src.filter(l => l.kind === 'owner').length, 1); assert.equal(src.find(l => l.kind === 'owner').cmd, 'to', 'his typed command, marked cmd');
  } finally { await close(); }
});

test('M1 /to refusals: an unknown project, no text, its own project, a command as the text - a Norn line each, nothing is sent', async () => {
  const { a, b, chats, close } = await pair();
  try {
    for (const [t, why] of [['/to nowhere do it', /nowhere is not a project.*norn/], ['/to', /\/to <project> <text>/], ['/to norn', /\/to <project> <text>/],
      ['/to norn   ', /\/to <project> <text>/], ['/to sappers hi', /this window's own project/], ['/to norn /clear', /a command is not sent/]]) {
      const r = await chats.sappers.send(t);
      assert.equal(r.sent, false, t); assert.match(lines(a).filter(l => l.kind === 'norn').at(-1).text, why, t);
    }
    await threadFlushed(b.state); await threadFlushed(a.state);
    assert.equal(lines(b).length, 0, 'nothing reached norn\'s thread');
    assert.ok(!lines(a).some(l => l.kind === 'start'), 'no model turn in the source');
  } finally { await close(); }
});

test('M1 /to without a peer hook (a chat outside the dashboard): refused in plain words', async () => {
  const p = proj('solo'), chat = await createChat({ project: p, executor: 'fake', model: 'fake-m', effort: 'high', idleMs: 60000 });
  try {
    const r = await chat.send('/to norn hi');
    assert.equal(r.sent, false); assert.match(lines(p).filter(l => l.kind === 'norn').at(-1).text, /not sent/i);
  } finally { await chat.close(); }
});

// the dashboard: one process serves every project's chat - /to reaches the other project's chat through its own chatOf
const toFake = (exe, args, opts) => { const i = args.findIndex(a => a === '--session-id' || a === '--resume'); return spawn(process.execPath, [FAKE_CHAT, ...args.slice(i, i + 2)], { ...opts, windowsHide: true }); };
test('M1 the route: POST /api/chat/send `/to other <text>` from kestrel puts the text in other\'s thread as his line; an unknown project sends nothing', async () => {
  const f = await fixture({ dash: { chatSpawnFn: toFake, chatIdleMs: 60000 } });
  try {
    const s = await f.post('/api/chat/send', { project: 'kestrel', text: '/to other check the queue' });
    assert.equal(s.status, 200); assert.equal(s.data.command, 'to'); assert.equal(s.data.sent, true);
    await threadFlushed(f.pb.state);
    const own = readThread(f.pb.state).items.filter(l => l.kind === 'owner');
    assert.deepEqual(own.map(l => [l.text, l.from]), [['check the queue', 'kestrel']]);
    assert.ok(readThread(f.pb.state).items.some(l => l.kind === 'start'), 'other\'s turn started');
    assert.ok(!readThread(f.pa.state).items.some(l => l.kind === 'start'), 'no model turn in kestrel');
    const u = await f.post('/api/chat/send', { project: 'kestrel', text: '/to ghost hi' });
    assert.equal(u.status, 200); assert.equal(u.data.sent, false); assert.match(u.data.text, /ghost is not a project/);
    assert.equal(readThread(f.pb.state).items.filter(l => l.kind === 'owner').length, 1, 'nothing more sent');
  } finally { await f.done(); }
});
