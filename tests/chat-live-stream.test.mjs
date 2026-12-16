// controller-window L2: the chat on the page's ONE state stream - GET /api/stream's `chat` events carry the thread's lines ({ i, line })
// and the live channel ({ live }: a joining page's snapshot first, then the pieces); the tail (GET /api/chat/tail: the last n lines and
// a cursor for the older ones) and the interrupt (POST /api/chat/interrupt -> chat.mjs interrupt(): the turn ends, the process stays).
// The dashboard runs the claude chat command; the spawn is the scripted fake CLI (engine/bin/fake-chat.mjs), no real claude.
// reads: engine/dash/routes/controller.mjs, engine/dash/routes/stream.mjs, engine/dash/stream.mjs, engine/bin/fake-chat.mjs, engine/dash/home.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { readThread } from '../engine/lib/chat.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';
import { homeEvents, threadRow } from '../engine/dash/home.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

// CI-49681700621: "mid-answer" was a race - on a loaded host a page's join (its greeting waits for the hub's poll) took longer than the
// ~600 ms the fake's pieces leave, so the late page joined after the turn line. hold() -> go: the next spawn's output stops after its
// first text piece until go() (the answer stays open while the page joins), then the rest in order
let gate = null;
const hold = () => { let go; gate = new Promise(r => { go = r; }); return () => go(); };
const gated = (src, g) => { const out = new PassThrough(); let q = Promise.resolve(), buf = '', shut = false;
  src.on('data', b => { buf += b; const ls = buf.split('\n'); buf = ls.pop();
    for (const l of ls) { q = q.then(() => { out.write(l + '\n'); }); if (!shut && l.includes('"text_delta"')) { shut = true; q = q.then(() => g); } } });
  src.on('end', () => q.then(() => out.end(buf))); return out; };
// the claude chat command -> the fake CLI with its session and the partial-messages flag (the pieces)
const toFake = (exe, args, opts) => { const i = args.findIndex(a => a === '--session-id' || a === '--resume');
  const c = spawn(process.execPath, [FAKE_CHAT, ...args.slice(i, i + 2), ...args.filter(a => a === '--include-partial-messages')], { ...opts, windowsHide: true });
  if (gate) { c.stdout = gated(c.stdout, gate); gate = null; } return c; };
const dash = () => fixture({ dash: { chatSpawnFn: toFake, chatIdleMs: 60000 } });
// one page's state stream: every event (name, data) as it lands; until(pred) resolves once one matches (it may have come already)
function page(url) {
  const ac = new AbortController(), evs = [], waits = [];
  let broke = null;   // the stream failed (not aborted): close() throws it
  const check = () => { for (const w of [...waits]) { const e = evs.find(w.pred); if (e) { waits.splice(waits.indexOf(w), 1); clearTimeout(w.t); w.res(e); } } };
  const done = (async () => {
    const r = await fetch(url, { signal: ac.signal }); assert.equal(r.status, 200);
    let buf = '';
    for await (const chunk of r.body) {
      buf += Buffer.from(chunk).toString('utf8');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const b = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = b.match(/^event: (.*)$/m)?.[1], data = b.match(/^data: (.*)$/m)?.[1];
        if (ev) evs.push({ ev, id: b.match(/^id: (.*)$/m)?.[1] ?? null, d: JSON.parse(data) });
      }
      check();
    }
  })().catch(e => { if (e.name !== 'AbortError') broke = e; });   // kept for close(): no unhandled rejection while a wait runs
  const until = (pred, ms = 15000) => new Promise((res, rej) => { const w = { pred, res, t: setTimeout(() => rej(broke ?? new Error('timeout waiting for a stream event')), ms) }; waits.push(w); check(); });
  return { evs, until, chat: () => evs.filter(e => e.ev === 'chat').map(e => e.d), close: async () => { ac.abort(); await done; if (broke) throw broke; } };
}
const isLine = k => e => e.ev === 'chat' && e.d.line?.kind === k, isLive = k => e => e.ev === 'chat' && e.d.live?.kind === k;
const pieces = cs => cs.filter(c => c.live?.kind === 'piece').map(c => c.live.text).join('');

test('L2: a text piece reaches a stream client as a chat event; a page that joins mid-answer gets the join snapshot first, then the pieces', async () => {
  const f = await dash(), S = f.url + '/api/stream?project=kestrel';
  const a = page(S); let go = () => {};
  try {
    await a.until(e => e.ev === 'hello');   // no chat exists yet: the stream waits for it, it makes none (the chat takes a lease)
    go = hold(); assert.equal((await f.post('/api/chat/send', { project: 'kestrel', text: '!slowtool 150' })).status, 200);
    await a.until(isLive('piece'));
    const b = page(S);   // mid-answer: its first chat event is the snapshot of what is open
    try {
      await b.until(isLive('join')); go();   // CI-49681700621: the answer is held open until the late page has joined
      await b.until(isLine('turn'));
      const bc = b.chat(), first = bc[0];
      assert.equal(first.live?.kind, 'join', 'the snapshot comes first');
      assert.ok(first.live.text.length > 0, 'it carries the text so far');
      await a.until(isLine('turn'));
      const ac = a.chat(), text = readThread(f.pa.state).items.filter(l => l.kind === 'text').map(l => l.text);
      assert.equal(ac[0].live?.kind, 'join');
      assert.deepEqual(ac.filter(c => c.line).map(c => c.line.kind).filter(k => k !== 'usage'), ['segment', 'owner', 'start', 'session', 'tool', 'result', 'text', 'turn']);
      assert.deepEqual(ac.filter(c => c.line).map(c => c.i), ac.filter(c => c.line).map((_, k) => k), 'i = the thread line number');
      assert.ok(ac.some(c => c.live?.kind === 'tool_start') && ac.some(c => c.live?.kind === 'tool_done' && Number.isFinite(c.live.ms)), 'the tool, started and done');
      assert.equal(pieces(ac), text[0], 'the pieces make the whole text line');
      assert.equal(first.live.text + pieces(bc), text[0], 'the late page: the text so far, then the rest - no piece twice, none lost');
      assert.ok(a.chat().every(c => c.project === 'kestrel'));
      assert.ok(a.evs.filter(e => e.ev === 'chat').every(e => e.id === null), 'a chat event moves no record cursor (no id)');
    } finally { await b.close(); }
  } finally { go(); await a.close(); await f.done(); }
});

test('L2: two pages get each line once', async () => {
  const f = await dash(), S = f.url + '/api/stream?project=kestrel', pages = [];
  try {
    assert.equal((await f.get('/api/chat/tail?project=kestrel')).status, 200);   // the chat exists before the pages join
    const a = page(S), b = page(S); pages.push(a, b);
    await a.until(e => e.ev === 'hello'); await b.until(e => e.ev === 'hello');
    for (const t of ['one', 'two']) { const at = a.chat().filter(c => c.line?.kind === 'turn').length + 1;
      await f.post('/api/chat/send', { project: 'kestrel', text: t });
      for (const x of [a, b]) await x.until(() => x.chat().filter(c => c.line?.kind === 'turn').length >= at); }
    const n = readThread(f.pa.state).count;
    for (const x of [a, b]) {
      const is = x.chat().filter(c => c.line).map(c => c.i);
      assert.deepEqual(is, [...Array(n).keys()], 'every line once, in order');
      assert.deepEqual(x.chat().filter(c => c.live?.kind === 'join').length, 1, 'one snapshot per page');
      assert.equal(pieces(x.chat()), readThread(f.pa.state).items.filter(l => l.kind === 'text').map(l => l.text).join(''), 'each piece once');
    }
  } finally { for (const x of pages) await x.close(); await f.done(); }
});

test('L2: the tail gives the last n thread lines and a cursor for the older ones', async () => {
  const f = await dash();
  try {
    const empty = await f.get('/api/chat/tail?project=kestrel');
    assert.equal(empty.status, 200); assert.deepEqual(empty.data, { project: 'kestrel', cursor: 0, count: 0, lines: [] });
    const a = page(f.url + '/api/stream?project=kestrel');
    try { await a.until(e => e.ev === 'hello'); await f.post('/api/chat/send', { project: 'kestrel', text: 'hi' }); await a.until(isLine('turn')); } finally { await a.close(); }
    const all = readThread(f.pa.state).items, n = all.length;
    const t = await f.get('/api/chat/tail?project=kestrel&n=3');
    assert.equal(t.status, 200);
    assert.deepEqual(t.data, { project: 'kestrel', cursor: n - 3, count: n, lines: all.slice(n - 3) }, 'the last 3; cursor = the first one\'s line number');
    const older = await f.get(`/api/chat/tail?project=kestrel&n=2&before=${t.data.cursor}`);
    assert.deepEqual(older.data, { project: 'kestrel', cursor: n - 5, count: n, lines: all.slice(n - 5, n - 3) }, 'the 2 before the cursor');
    assert.deepEqual((await f.get('/api/chat/tail?project=kestrel&before=1')).data.lines, all.slice(0, 1), 'the start: fewer than n');
    assert.equal((await f.get('/api/chat/tail?project=kestrel')).data.lines.length, n, '80 by default');
    for (const q of ['n=0', 'n=501', 'n=x', 'before=-1']) assert.equal((await f.get('/api/chat/tail?project=kestrel&' + q)).status, 400, q);
  } finally { await f.done(); }
});

test('L2: an interrupt ends the turn, the thread says stopped by the owner, the next message is answered', async () => {
  const f = await dash();
  const a = page(f.url + '/api/stream?project=kestrel');
  try {
    await a.until(e => e.ev === 'hello');
    assert.equal((await f.post('/api/chat/interrupt', { project: 'kestrel' })).status, 409, 'no turn runs: nothing to stop');
    assert.equal((await f.post('/api/chat/interrupt', { project: 'kestrel' }, { 'x-dash-token': 'wrong' })).status, 403);
    await f.post('/api/chat/send', { project: 'kestrel', text: '!slowtool 300' });
    await a.until(isLive('piece'));
    const r = await f.post('/api/chat/interrupt', { project: 'kestrel' });
    assert.equal(r.status, 200); assert.equal(r.data.ok, true);
    const turn = (await a.until(isLine('turn'))).d.line;
    assert.equal(turn.ok, false, 'the turn ended cut short');
    const items = readThread(f.pa.state).items, k = items.findIndex(l => l.kind === 'interrupt');
    assert.ok(k >= 0 && items[k].by === 'owner', 'the thread says the owner stopped it');
    assert.ok(k < items.indexOf(items.find(l => l.kind === 'turn')), 'before the turn line');
    assert.equal(items.filter(l => l.kind === 'text').length, 0, 'the cut answer left no whole text line');
    assert.equal((await f.get('/api/home?project=kestrel')).data.status.busy, false);
    await f.post('/api/chat/send', { project: 'kestrel', text: 'after' });
    await a.until(e => isLine('text')(e) && /^heard after/.test(e.d.line.text));
    const after = readThread(f.pa.state).items;
    assert.equal(after.filter(l => l.kind === 'start').length, 1, 'the same process answered: an interrupt is no stop');
    // the page's row for the line (home.mjs): "stopped by you"
    const ev = homeEvents({ thread: after, runs: [], items: [], ledger: [], needs: [] }).find(e => e.kind === 'interrupt');
    assert.match(threadRow(ev, { project: 'kestrel' }), /stopped by you/);
  } finally { await a.close(); await f.done(); }
});

test('L4: a page holding the project\'s stream keeps its chat warm - started with no message, the idle stop only after the page leaves; a stream of all projects warms none', async () => {
  const f = await fixture({ dash: { chatSpawnFn: toFake, chatIdleMs: 300 } }), all = page(f.url + '/api/stream?project=all');
  const starts = () => readThread(f.pa.state).items.filter(l => l.kind === 'start').length;
  try {
    await all.until(e => e.ev === 'hello');
    assert.equal((await f.post('/api/chat/send', { project: 'kestrel', text: 'hi' })).status, 200);   // only the all-projects stream is open
    assert.equal((await all.until(isLine('stop'))).d.line.why, 'idle', 'no window of the project: the idle stop, as before');
    const n = readThread(f.pa.state).count, a = page(f.url + '/api/stream?project=kestrel');
    let gone = 0;
    try {
      const st = (await a.until(isLine('start'))).d.line;
      assert.deepEqual([st.warm, st.resume], [true, true]);
      await new Promise(r => setTimeout(r, 900));
      assert.deepEqual(readThread(f.pa.state).items.slice(n).map(l => l.kind), ['start'], 'attached: no turn, no usage, no idle stop (3x the idle time)');
    } finally { await a.close(); gone = Date.now(); }
    const stop = (await all.until(e => isLine('stop')(e) && e.d.i >= n)).d.line;
    assert.equal(stop.why, 'idle');
    assert.ok(Date.now() - gone >= 250, 'the idle time after the page left');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(starts(), 2, 'the all-projects stream warms nothing again');
  } finally { await all.close(); await f.done(); }
});

test('L4: a Settings save while a window holds the warm process restarts it once with the new model (the budget read fresh, no loop)', async () => {
  const f = await fixture({ dash: { chatSpawnFn: toFake, chatIdleMs: 300 } }), all = page(f.url + '/api/stream?project=all');
  const starts = () => readThread(f.pa.state).items.filter(l => l.kind === 'start');
  let a = null;
  try {
    await all.until(e => e.ev === 'hello');
    await f.post('/api/chat/send', { project: 'kestrel', text: 'hi' });
    await all.until(isLine('stop'));   // idle-stopped: the window's attach makes the warm start (in its primed snapshot)
    a = page(f.url + '/api/stream?project=kestrel');
    const first = (await all.until(e => isLine('start')(e) && e.d.line.warm)).d.line;
    assert.equal(first.model, 'claude-opus-5-5');
    fs.writeFileSync(f.budgetFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(f.budgetFile, 'utf8')), chat_model: 'claude-sonnet-5-5' }));
    const again = (await all.until(e => isLine('start')(e) && e.d.line.model === 'claude-sonnet-5-5')).d.line;
    assert.deepEqual([again.warm, again.resume], [true, true], 'warm again, the session resumed');
    assert.equal(readThread(f.pa.state).items.filter(l => l.kind === 'stop').at(-1).why, 'settings');
    await new Promise(r => setTimeout(r, 3000));   // past the next Settings checks
    assert.deepEqual(starts().map(s => s.model), ['claude-opus-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5'], 'one restart, not a loop');
  } finally { await a?.close(); await all.close(); await f.done(); }
});
