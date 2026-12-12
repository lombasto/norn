// RM-b-106 S3 (any-controller, PLAN 3.2): a change of the chat's executor is a TAKEOVER. Between turns the leaving executor writes the
// hand-off (its own session, its own config and key), Norn carries it over to the new executor's first message, and the thread says who
// took over from whom and why: handoff done (takeover: true), then a takeover line, then the segment why takeover. A session that has had no
// turn carries nothing (the line and the segment only); one that cannot answer, or a dashboard restarted on another executor, is forced.
// Both executors run engine/bin/fake-chat.mjs: the built-in fake and a runner-fake claude-compatible entry (S1's "other"). No vendor CLI starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createChat, readThread, attach } from '../engine/lib/chat.mjs';
import { threadFile, requestApproval } from '../engine/lib/chatact.mjs';
import { record } from '../engine/lib/records.mjs';
import { homeEvents, renderThread, chatState, chatParts, sentState } from '../engine/dash/home.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const KEY = 'k-takeover-not-in-any-file', MIN = 60000;
const OTHER = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'other-model' };
const rows = ok => [{ name: 'fake', label: 'fake', ok: true, models: ['fake-m'], model: 'fake-m' },
  { name: 'other', label: 'Other', ok, ...(ok ? {} : { why: 'its key variable NORN_TEST_KEY is not set' }), models: ['other-model'], model: 'other-model', exe: process.execPath }];
const config = st => () => ({ executor: 'fake', model: 'fake-m', effort: 'high', idleMs: 60000, rawShell: 'off', context: { no_new_step_k: 90, handoff_k: 110, hard_max_k: 150 },
  choices: { models: ['fake-m'], efforts: ['low', 'high'], alias: {}, executors: rows(st.ok) } });
const proj = () => { const state = mkTmp('meta-take-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root, executors: { other: OTHER } }; };
const guarded = spawned => (exe, args, opts) => {   // only node (the fake chat) may start: never a vendor CLI
  if (exe !== process.execPath) throw new Error(`refused to start ${exe}`);
  spawned.push({ args, env: opts.env });
  return spawn(exe, args, { ...opts, windowsHide: true });
};
const mk = (p, spawned, st = { ok: true }, x = {}) => createChat({ project: p, config: config(st), spawnFn: guarded(spawned), env: { ...process.env, NORN_TEST_KEY: KEY }, ...x });
const next = (chat, pred, ms = 20000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const lines = p => readThread(p.state).items, segs = p => lines(p).filter(l => l.kind === 'segment'), sleep = ms => new Promise(r => setTimeout(r, ms));
const say = async (chat, text) => { const t = next(chat, l => l.kind === 'turn'); chat.send(text); await t; };
const sent = (p, sid) => JSON.parse(fs.readFileSync(path.join(p.state, 'chat', 'fake-sessions', `${sid}.json`), 'utf8')).messages;
const ROLL = ['handoff', 'stop', 'takeover', 'segment'];
const roll = (p, from) => lines(p).slice(from).filter(l => ROLL.includes(l.kind)).map(l => [l.kind, l.phase ?? l.why ?? null]);
// pick the other executor, then a message: the takeover runs, the message is answered in segment 2
async function moveAndSend(chat, text) {
  chat.pick({ executor: 'other' });
  const s2 = next(chat, l => l.kind === 'segment' && l.n === 2), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
  chat.send(text);
  return { seg: await s2, turn: await ans };
}
const TAKEN = [['handoff', 'turn'], ['stop', 'handoff'], ['handoff', 'done'], ['takeover', null], ['segment', 'takeover']];

test('S3 (a) a pick after two turns: the hand-off turn on the leaving session, then handoff done (takeover), the takeover line, the segment why takeover on the new executor', async () => {
  const p = proj(), spawned = [], chat = await mk(p, spawned);
  try {
    await say(chat, 'thread: fix the water'); await say(chat, 'second');
    const sid1 = segs(p)[0].session_id, from = lines(p).length;
    const { seg } = await moveAndSend(chat, 'what now?');
    assert.deepEqual(roll(p, from), TAKEN);
    const done = lines(p).find(l => l.kind === 'handoff' && l.phase === 'done'), tk = lines(p).find(l => l.kind === 'takeover');
    assert.equal(done.takeover, true); assert.equal(done.forced, false);
    assert.deepEqual([tk.cause, tk.by, tk.handoff], ['hand', 'owner', 1]);
    assert.deepEqual(tk.from, { seg: 1, executor: 'fake', model: 'fake-m' }); assert.deepEqual(tk.to, { executor: 'other', model: 'other-model' });
    assert.deepEqual(tk.carried, done.carried);
    assert.deepEqual([seg.why, seg.handoff, seg.executor, seg.model], ['takeover', 1, 'other', 'other-model']);
    const ho = sent(p, sid1).at(-1);
    assert.match(ho, /^NORN HAND-OFF \(from Norn, not the owner\): the owner is moving this chat to Other\./, 'the hand-off turn ran on the leaving session');
    assert.match(ho, /## Open threads[\s\S]*## Promises to the owner[\s\S]*## Holds[\s\S]*## Next step/);
    assert.match(fs.readFileSync(done.file, 'utf8'), /## Open threads\n- fix the water/);
  } finally { await chat.close(); }
});

test('S3 (b) the new process\'s first message: NORN CARRY-OVER naming the move, the hand-off, a live hold, a waiting card, the last turns; answered "heard"', async () => {
  const p = proj(), spawned = [];
  record(p.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'water' } }, { views: false });
  const until = new Date(Date.now() + 30 * MIN).toISOString().replace(/\.\d{3}Z$/, 'Z');
  record(p.state, { kind: 'lane', ev: 'claim', id: 'L:water', by: 'controller', data: { until, holder: 'chat', why: 'the chat works on it', via: 'chat:chat' } }, { views: false });
  const waiting = requestApproval(p.state, { title: 'Pause p', ms: 60000, pollMs: 20 });
  const chat = await mk(p, spawned);
  try {
    await say(chat, 'thread: fix the water'); await say(chat, 'second');
    const { seg } = await moveAndSend(chat, 'what now?');
    const first = sent(p, seg.session_id)[0];
    assert.match(first, /^NORN CARRY-OVER/);
    assert.match(first, /the owner moved this chat from fake \(fake-m\) to you/);
    assert.doesNotMatch(first, /reached its context limit/);
    assert.match(first, /## Open threads\n- fix the water/);
    assert.match(first, /L:water held by the controller chat/); assert.match(first, /AP-[0-9a-f]{8}: Pause p/);
    assert.match(first, /\*\*owner\*\* \([^)]*\): second/, 'the last turns verbatim');
    assert.match(first, /The owner's message:\nwhat now\?$/);
    assert.match(lines(p).filter(l => l.kind === 'text' && l.seg === 2).at(-1).text, /^heard /);
  } finally {
    await chat.close();
    for (const f of fs.readdirSync(path.join(p.state, 'chat', 'approvals'))) if (!f.includes('verdict')) fs.writeFileSync(path.join(p.state, 'chat', 'approvals', f.replace('.json', '.verdict.json')), '{"verdict":"deny"}');
    await waiting;
  }
});

test('S3 (c) a pick before any turn: the takeover line and the segment only - no hand-off, no file, no leaving process', async () => {
  const p = proj(), spawned = [];
  fs.mkdirSync(path.dirname(threadFile(p.state)), { recursive: true });
  fs.writeFileSync(threadFile(p.state), JSON.stringify({ ts: new Date().toISOString(), seg: 1, kind: 'segment', n: 1, session_id: 'seg-one', executor: 'fake', model: 'fake-m', effort: 'high', why: 'first' }) + '\n');
  const chat = await mk(p, spawned);
  try {
    const { seg } = await moveAndSend(chat, 'hello');
    assert.deepEqual(roll(p, 1), [['takeover', null], ['segment', 'takeover']]);
    const tk = lines(p).find(l => l.kind === 'takeover');
    assert.deepEqual(tk.from, { seg: 1, executor: 'fake', model: 'fake-m' }); assert.ok(!('handoff' in tk) && !('carried' in tk), 'nothing to carry');
    assert.ok(!('handoff' in seg)); assert.equal(seg.executor, 'other');
    assert.ok(!fs.readdirSync(path.join(p.state, 'chat')).some(f => f.startsWith('handoff-')), 'no hand-off file');
    assert.equal(spawned.length, 1, 'only the new executor started');
    assert.equal(sent(p, seg.session_id)[0], 'hello', 'nothing carried');
  } finally { await chat.close(); }
});

test('S3 (d) a pick mid-turn waits for the turn; a message sent meanwhile waits in Norn and is answered in the new segment', async () => {
  const p = proj(), spawned = [], chat = await mk(p, spawned);
  try {
    await say(chat, 'thread: one');
    const slowEnd = next(chat, l => l.kind === 'turn'), handing = next(chat, l => l.kind === 'handoff' && l.phase === 'turn');
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('!slow 1200');
    await sleep(150);
    chat.pick({ executor: 'other' });
    assert.equal(chat.send('queued words').queued, true);
    assert.equal((await slowEnd).seg, 1, 'the running turn ends in the old session');
    await handing;
    assert.equal(chat.send('more words').queued, true, 'a message during the hand-off turn waits too');
    await ans;
    const ss = segs(p);
    assert.ok(!sent(p, ss[0].session_id).includes('queued words'));
    // the second waiting message follows the first at once and the fake rewrites its session file for it: a read just after the first
    // turn can meet that write (a torn file, seen red once). Read once the session holds both
    let got = null;
    for (const t0 = Date.now(); !got; await sleep(50)) {
      try { const m = sent(p, ss[1].session_id); if (m.some(x => /more words$/.test(x))) got = m; } catch { /* the fake is rewriting the file: it is read again in 50 ms */ }
      if (!got && Date.now() - t0 > 10000) assert.fail('the new session never held both waiting messages');
    }
    assert.match(got[0], /^NORN CARRY-OVER/); assert.match(got[0], /The owner's message:\nqueued words$/);
    assert.ok(!got.slice(1).some(x => /^NORN CARRY-OVER/.test(x)), 'the carry-over goes once, in front of the first message');
  } finally { await chat.close(); }
});

test('S3 (e) a leaving session whose hand-off turn dies gives a forced hand-off; the takeover still completes', async () => {
  const p = proj(), spawned = [], chat = await mk(p, spawned);
  try {
    await say(chat, 'thread: x'); await say(chat, '!no-handoff');
    const from = lines(p).length;
    const { seg, turn } = await moveAndSend(chat, 'go on');
    assert.deepEqual(roll(p, from).map(r => r[0]), ['handoff', 'stop', 'handoff', 'takeover', 'segment']);
    const done = lines(p).find(l => l.kind === 'handoff' && l.phase === 'done');
    assert.equal(done.forced, true); assert.match(fs.readFileSync(done.file, 'utf8'), /FORCED/);
    assert.equal(seg.why, 'takeover'); assert.equal(turn.ok ?? true, true);
    assert.match(sent(p, seg.session_id)[0], /^NORN CARRY-OVER/);
  } finally { await chat.close(); }
});

test('S3 (f) a restart: a hub made on a thread whose segment is on another executor forces the takeover at the first message (no leaving process)', async () => {
  const p = proj(), spawned = [], t0 = new Date().toISOString();
  fs.mkdirSync(path.dirname(threadFile(p.state)), { recursive: true });
  fs.writeFileSync(threadFile(p.state), [{ seg: 1, kind: 'segment', n: 1, session_id: 'seg-one', executor: 'fake', model: 'fake-m', effort: 'high', why: 'first' },
    { seg: 1, kind: 'owner', text: 'thread: old words' }, { seg: 1, kind: 'session', session_id: 'seg-one', model: 'fake-m' }, { seg: 1, kind: 'text', text: 'heard thread: old words' },
    { seg: 1, kind: 'turn', ok: true }, { seg: 1, kind: 'pick', executor: 'other', model: null, effort: null }].map(l => JSON.stringify({ ts: t0, ...l })).join('\n') + '\n');
  const chat = await mk(p, spawned);
  try {
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('hello again');
    const seg = await s2; await ans;
    assert.deepEqual(roll(p, 6), [['handoff', 'done'], ['takeover', null], ['segment', 'takeover']]);
    const done = lines(p).find(l => l.kind === 'handoff' && l.phase === 'done'), md = fs.readFileSync(done.file, 'utf8');
    assert.equal(done.forced, true); assert.match(md, /FORCED: [^\n]*restart/); assert.match(md, /thread: old words/);
    assert.equal(spawned.length, 1, 'no process of the leaving executor');
    assert.equal(seg.executor, 'other');
    const first = sent(p, seg.session_id)[0];
    assert.match(first, /^NORN CARRY-OVER/); assert.match(first, /thread: old words/); assert.match(first, /The owner's message:\nhello again$/);
  } finally { await chat.close(); }
});

test('S3 (g) the window: one divider per takeover - both labels, you picked it, the carried counts, the link; no extra segment, stop or hand-off line', () => {
  const T = '2026-12-11T10:00:';
  const thread = [
    { ts: T + '00Z', seg: 1, kind: 'segment', n: 1, executor: 'claude', why: 'first' }, { ts: T + '01Z', seg: 1, kind: 'owner', text: 'hi' },
    { ts: T + '02Z', seg: 1, kind: 'handoff', phase: 'turn', n: 1, ctx: 40000 }, { ts: T + '03Z', seg: 1, kind: 'stop', why: 'handoff', code: 0 },
    { ts: T + '04Z', seg: 1, kind: 'handoff', phase: 'done', n: 1, from_seg: 1, ctx: 40000, forced: false, file: '/s/chat/handoff-1.md', carried: { threads: 2, holds: 1, cards: 1 }, takeover: true },
    { ts: T + '05Z', seg: 1, kind: 'takeover', from: { seg: 1, executor: 'claude', model: 'claude-opus-5-5' }, to: { executor: 'codex', model: 'o-1' }, cause: 'hand', by: 'owner', handoff: 1, carried: { threads: 2, holds: 1, cards: 1 } },
    { ts: T + '06Z', seg: 2, kind: 'segment', n: 2, executor: 'codex', why: 'takeover', handoff: 1 }, { ts: T + '07Z', seg: 2, kind: 'owner', text: 'go' }, { ts: T + '08Z', seg: 2, kind: 'usage', ctx: 9000 }];
  const evs = homeEvents({ thread });
  assert.equal(evs.filter(e => e.kind === 'takeover').length, 1);
  assert.ok(!evs.some(e => e.kind === 'handoff' || e.kind === 'segment' && e.n === 2 || e.kind === 'stop'), 'one divider: no hand-off, segment or stop line beside it');
  const html = renderThread(evs, { project: 'p' });
  assert.match(html, /class="ev ev-takeover ev-line"/);
  assert.match(html, /Codex took over from Claude Code · you picked it · carried over 2 open threads, 1 hold, 1 card waiting · <a href="\/\?project=p&amp;tab=docs&amp;doc=path%3A%2Fs%2Fchat%2Fhandoff-1\.md"[^>]*>hand-off 1<\/a>/);
  // r2 (a real-window trial): the link was to GET /api/file, which serves images only and answered 415; its target is the Docs reader
  // by the page's own URL (index.html tabUrl: &tab=docs&doc=path:<file>, in the thread's project), opened in a new tab as before
  assert.doesNotMatch(html, /\/api\/file/, 'the image route is no target for a hand-off file');
  const bare = homeEvents({ thread: [thread[0], { ...thread[5], handoff: undefined, carried: undefined }, { ...thread[6], handoff: undefined }] });
  assert.equal(bare.filter(e => e.kind === 'takeover' || e.kind === 'segment').length, 2, 'the first segment and the divider');
  assert.match(renderThread(bare, { project: 'p' }), /Codex took over from Claude Code · you picked it · nothing to carry/);
});

test('S3 (h) a picked executor whose row is not ok: a send is a 400, the thread gains no hand-off / takeover / stop / segment line, the leaving process stays up', async () => {
  const p = proj(), spawned = [], st = { ok: true }, chat = await mk(p, spawned, st, { warmCheckMs: 20, outboxMs: 20 });
  let off = () => {};
  try {
    await say(chat, 'hi');
    chat.pick({ executor: 'other' });
    st.ok = false;
    const from = lines(p).length;
    assert.throws(() => chat.send('go'), e => e.status === 400 && /NORN_TEST_KEY is not set/.test(e.message));
    off = attach(p.state);   // a window open: its settings check must not stop the process for a seat nobody can take
    await sleep(400);
    assert.deepEqual(roll(p, from), []);
    assert.equal(chat.status().running, true, 'the leaving process stays up');
  } finally { off(); await chat.close(); }
});

test('S3 (i) the keys stay apart: the leaving child (restarted for the hand-off turn) has no key of the new executor; the key is in no thread line and no hand-off file', async () => {
  const p = proj(), spawned = [], chat = await mk(p, spawned);
  try {
    await say(chat, 'thread: one'); await say(chat, 'two');
    const gone = next(chat, l => l.kind === 'stop'); chat.stop('idle'); await gone;
    await moveAndSend(chat, 'three');
    assert.equal(spawned.length, 3, 'the first process, the leaving one resumed for its hand-off turn, the new one');
    assert.ok(spawned[1].args.includes('--resume') && spawned[1].args.includes('fake-m'), 'the leaving executor, resumed, its own model');
    assert.notEqual(spawned[1].env.ANTHROPIC_AUTH_TOKEN, KEY, "the leaving child has not the new executor's key");
    assert.equal(spawned[2].env.ANTHROPIC_AUTH_TOKEN, KEY, 'the new child has its own key');
    assert.ok(!fs.readFileSync(threadFile(p.state), 'utf8').includes(KEY), 'the key is in no thread line');
    for (const f of fs.readdirSync(path.join(p.state, 'chat')).filter(f => f.startsWith('handoff-'))) assert.ok(!fs.readFileSync(path.join(p.state, 'chat', f), 'utf8').includes(KEY), `no key in ${f}`);
    assert.ok(!sent(p, segs(p)[0].session_id).at(-1).includes(KEY));
  } finally { await chat.close(); }
});

test('S3 (j) the status says rolling takeover while the hand-off turn runs; the window says "handing over to"', async () => {
  const p = proj(), spawned = [], chat = await mk(p, spawned);
  try {
    await say(chat, 'thread: one'); await say(chat, 'two');
    chat.pick({ executor: 'other' });
    const handing = next(chat, l => l.kind === 'handoff' && l.phase === 'turn'), s2 = next(chat, l => l.kind === 'segment' && l.n === 2);
    chat.send('three');
    await handing;
    const st = chat.status();
    assert.equal(st.rolling, 'takeover'); assert.equal(st.busy, true);
    const win = { ...st, choices: { executors: rows(true) } };
    assert.match(chatState(win), /^handing over to Other \.\.\. · 1 message waiting$/);
    assert.equal(chatParts(win).html, 'The controller is handing over to Other · 1 message waiting');
    assert.match(sentState(win, { at: 1 }).text, /^handing over to Other/, "the window's head after a send says it too");
    await s2;
  } finally { await chat.close(); }
});

test('S3 (k) a second pick before the first message of the new segment: the hand-off that segment never delivered goes on to the next one (the line, the segment, the carry-over)', async () => {
  const p = proj(), spawned = [], chat = await mk(p, spawned, { ok: true }, { warmCheckMs: 20, outboxMs: 20 });
  let off = () => {};
  try {
    await say(chat, 'thread: fix the water'); await say(chat, 'second');
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2);
    chat.pick({ executor: 'other' });
    off = attach(p.state);   // a window open: the takeover runs with no message (the settings check), and the new executor is warmed
    assert.equal((await s2).handoff, 1, 'segment 2 is born with hand-off 1');
    // back before a word was said in segment 2: its first message would have carried hand-off 1
    const s3 = next(chat, l => l.kind === 'segment' && l.n === 3);
    chat.pick({ executor: 'fake' });
    const seg = await s3, ans = next(chat, l => l.kind === 'turn' && l.seg === 3);
    chat.send('what now?'); await ans;
    const dones = lines(p).filter(l => l.kind === 'handoff' && l.phase === 'done'), tk = lines(p).filter(l => l.kind === 'takeover').at(-1);
    assert.equal(dones.length, 1, 'segment 2 had no turn: no second hand-off');
    assert.deepEqual([tk.from.executor, tk.to.executor, tk.handoff], ['other', 'fake', 1], 'the takeover line names the hand-off that goes on');
    assert.deepEqual(tk.carried, dones[0].carried);
    assert.deepEqual([seg.why, seg.handoff, seg.executor], ['takeover', 1, 'fake']);
    const first = sent(p, seg.session_id)[0];
    assert.match(first, /^NORN CARRY-OVER/, 'the first message of segment 3 carries it');
    assert.match(first, /## Open threads\n- fix the water/); assert.match(first, /The owner's message:\nwhat now\?$/);
  } finally { off(); await chat.close(); }
});
