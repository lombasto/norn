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
import { createChat, readThread, attach, chatWalk, chatSeat, seatMark } from '../engine/lib/chat.mjs';
import { threadFile, requestApproval } from '../engine/lib/chatact.mjs';
import { record } from '../engine/lib/records.mjs';
import { context, handle } from '../engine/lib/mcp.mjs';
import { homeEvents, renderThread, chatState, chatParts, sentState, chatHead } from '../engine/dash/home.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { settingsFor } from '../engine/lib/policy.mjs';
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
  const until = new Date(Date.now() + 90 * MIN).toISOString().replace(/\.\d{3}Z$/, 'Z');
  record(p.state, { kind: 'lane', ev: 'claim', id: 'L:water', by: 'controller', data: { until, holder: 'chat', why: 'the chat works on it', via: 'chat:chat' } }, { views: false });
  // GAP2: even with the same via, the controller must leave the chat's longer hold for the next executor.
  const ctx = context({ state: p.state, profile: 'controller', client: 'chat', env: {} });
  const params = { name: 'norn_decision_add', arguments: { lane: 'water', question: 'Carve?', choice: 'yes', why: 'relief' } };
  const { result } = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }, ctx);
  assert.ok(!result.isError, result.content[0].text);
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

// ---------- any-controller S10a: a seat that cannot run now (not ok, or a gate closed) hands the chat to the next member ----------
// the hub's rows of its own (other turns gated or not ok on st), walked by the real chatWalk as chatConfig walks them
const UNTIL = '2026-12-12T11:00:00.000Z', GATE = { gated: true, cause: 'limit', until: UNTIL, why: 'its usage limit is reached (resets 11:00Z)' };
const seats10 = st => [{ name: 'fake', label: 'fake', ok: true, models: ['fake-m'], model: 'fake-m' },
  { name: 'other', label: 'other', ok: !st.bad, ...(st.bad ? { why: 'its key variable NORN_TEST_KEY is not set', cause: 'signin' } : st.gated ? GATE : {}), models: ['other-model'], model: 'other-model', exe: process.execPath }];
const walked = (st, fix = r => r) => () => { const rows = seats10(st).map(fix), { seat, skipped, why } = chatWalk(st.list, rows);
  return { list: st.list, executor: seat?.name ?? null, exe: seat?.exe, model: seat?.model ?? null, skipped, ...(why ? { why } : {}), effort: 'high', idleMs: 60000, rawShell: 'off',
    context: { no_new_step_k: 90, handoff_k: 110, hard_max_k: 150 }, choices: { models: seat?.models ?? [], efforts: ['low', 'high'], alias: {}, executors: rows } }; };
const mk10 = (p, st, spawned, x = {}) => createChat({ project: p, config: walked(st), spawnFn: guarded(spawned), env: { ...process.env, NORN_TEST_KEY: KEY }, ...x });
const onModel = (s, m) => s.args.includes(m);
// (c), (d), (i): two turns on other, its row turns gated, a send: the move by Norn
let gatedRun = null;
const gatedMove = () => (gatedRun ??= (async () => {
  const p = proj(), spawned = [], st = { list: ['other', 'fake'] }, chat = await mk10(p, st, spawned);
  try {
    await say(chat, 'thread: fix the water'); await say(chat, 'second');
    const from = lines(p).length, before = spawned.length;
    st.gated = true;
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    const r = chat.send('three');
    const seg = await s2; await ans;
    return { p, spawned, before, r, seg, after: lines(p).slice(from) };
  } finally { await chat.close(); }
})());

test('S10a (a) chatWalk: a gated member before an open one is passed (in skipped with its why and cause); all ok members gated: the first of them, no why; none ok: the words of today', () => {
  const rows = seats10({ gated: true }), w = chatWalk(['other', 'fake'], rows);
  assert.equal(w.seat.name, 'fake'); assert.equal(w.why, null);
  assert.deepEqual(w.skipped, [{ name: 'other', label: 'other', why: GATE.why, cause: 'limit' }]);
  const all = chatWalk(['other'], rows);
  assert.deepEqual([all.seat.name, all.why, all.skipped], ['other', null, []]);
  const none = chatWalk(['other'], seats10({ bad: true }));
  assert.equal(none.seat, null); assert.equal(none.why, 'No executor of Settings › Controller executors can take the chat now: other: its key variable NORN_TEST_KEY is not set.');
});

test('S10a (b) chatSeat: a begun segment on X - open stays; gated or not ok moves to an open W by Norn (its cause, until); no open seat stays; a pick of X yields; a pick of Y wins', () => {
  const b = st => walked(st)(), t = { seg: { n: 1, executor: 'other' }, begun: true }, L = ['other', 'fake'];
  assert.deepEqual(chatSeat(null, t, b({ list: L })), { executor: 'other', walk: false, move: null });
  assert.deepEqual(chatSeat(null, t, b({ list: L, gated: true })), { executor: 'fake', walk: true, move: { cause: 'limit', by: 'norn', until: UNTIL } });
  assert.deepEqual(chatSeat(null, t, b({ list: ['other'], gated: true })), { executor: 'other', walk: false, move: null });
  assert.deepEqual(chatSeat(null, t, b({ list: L, bad: true })), { executor: 'fake', walk: true, move: { cause: 'signin', by: 'norn' } });
  assert.deepEqual(chatSeat(null, t, b({ list: ['other'], bad: true })), { executor: 'other', walk: false, move: null });
  assert.deepEqual(chatSeat({ executor: 'other' }, t, b({ list: L, gated: true })), { executor: 'fake', walk: true, move: { cause: 'limit', by: 'norn', until: UNTIL } });
  const onFake = { seg: { n: 1, executor: 'fake' }, begun: true };
  for (const st of [{ list: ['fake'], gated: true }, { list: ['fake'], bad: true }, { list: ['fake'] }]) assert.deepEqual(chatSeat({ executor: 'other' }, onFake, b(st)), { executor: 'other', walk: false, move: { cause: 'hand', by: 'owner' } });
});

test('S10a (c) hub: two turns on other, its row turns gated: ONE forced hand-off (its words), no process of other for it, the takeover by norn with until, segment 2 on fake answers once; no start line; no key', async () => {
  const { p, spawned, before, r, seg, after } = await gatedMove();
  assert.equal(r.queued, true);
  const ho = after.filter(l => l.kind === 'handoff');
  assert.deepEqual(ho.map(l => l.phase), ['done']); assert.equal(ho[0].forced, true);
  const md = fs.readFileSync(ho[0].file, 'utf8');
  assert.match(md, /FORCED: [^\n]*its usage limit is reached/);
  assert.ok(!spawned.slice(before).some(s => onModel(s, 'other-model')), 'no process of other for the hand-off');
  const tk = after.filter(l => l.kind === 'takeover');
  assert.equal(tk.length, 1); assert.deepEqual([tk[0].cause, tk[0].by, tk[0].until, tk[0].to.executor], ['limit', 'norn', UNTIL, 'fake']);
  assert.deepEqual([seg.executor, seg.why], ['fake', 'takeover']);
  assert.equal(after.filter(l => l.kind === 'turn' && l.seg === 2).length, 1, 'answered there once');
  assert.ok(!after.some(l => l.kind === 'norn'), 'no "This chat starts on" line');
  assert.ok(!fs.readFileSync(threadFile(p.state), 'utf8').includes(KEY)); assert.ok(!md.includes(KEY));
});

test('S10a (d) hub: the first message of that segment carries the move in Norn\'s words, not the owner\'s', async () => {
  const { p, seg } = await gatedMove(), first = sent(p, seg.session_id)[0];
  assert.match(first, /^NORN CARRY-OVER/);
  assert.match(first, /Norn moved this chat from other \(other-model\) to you: other cannot run now \(its usage limit is reached/);
  assert.doesNotMatch(first, /the owner moved/);
});

test('S10a (e) hub: one member only, gated: a send is answered on it - no 400, no takeover, no norn line', async () => {
  const p = proj(), spawned = [], chat = await mk10(p, { list: ['other'], gated: true }, spawned);
  try {
    await say(chat, 'one'); await say(chat, 'two');
    assert.deepEqual(lines(p).filter(l => l.kind === 'turn').map(l => l.seg), [1, 1]); assert.deepEqual(segs(p).map(s => s.executor), ['other']);
    assert.ok(!lines(p).some(l => l.kind === 'takeover' || l.kind === 'norn'));
  } finally { await chat.close(); }
});

test('S10a (f) hub: the chat sits on its picked executor and its row turns gated: the same move, a pick line drops the executor, the next send is answered on fake', async () => {
  const p = proj(), spawned = [], st = { list: ['fake', 'other'] }, chat = await mk10(p, st, spawned);
  try {
    chat.pick({ executor: 'other', effort: 'low' });
    await say(chat, 'thread: one'); await say(chat, 'two');
    assert.equal(segs(p)[0].executor, 'other');
    const from = lines(p).length; st.gated = true;
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('three'); await ans;
    const after = lines(p).slice(from), tk = after.find(l => l.kind === 'takeover'), pk = after.filter(l => l.kind === 'pick');
    assert.deepEqual([tk.cause, tk.by, tk.to.executor], ['limit', 'norn', 'fake']);
    assert.deepEqual(pk.map(l => [l.executor, l.model, l.effort]), [[null, null, 'low']]); assert.ok(after.indexOf(pk[0]) > after.indexOf(tk), 'the pick line follows');
    await say(chat, 'four');
    assert.equal(lines(p).filter(l => l.kind === 'turn').at(-1).seg, 2); assert.equal(segs(p).length, 2);
  } finally { await chat.close(); }
});

test('S10a (g) hub: a pick of a gated row is taken - a takeover by the owner after the leaving executor\'s own hand-off turn', async () => {
  const p = proj(), spawned = [], chat = await mk10(p, { list: ['fake', 'other'], gated: true }, spawned);
  try {
    await say(chat, 'thread: one'); await say(chat, 'two');
    const from = lines(p).length;
    chat.pick({ executor: 'other' });
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('three'); await ans;
    const after = lines(p).slice(from), tk = after.filter(l => l.kind === 'takeover');
    assert.equal(tk.length, 1); assert.deepEqual([tk[0].by, tk[0].cause, tk[0].to.executor], ['owner', 'hand', 'other']);
    assert.deepEqual(after.filter(l => l.kind === 'handoff').map(l => l.phase), ['turn', 'done']);
    assert.equal(after.find(l => l.kind === 'handoff' && l.phase === 'done').forced, false);
  } finally { await chat.close(); }
});

test('S10a (h) hub: the row turns gated while a turn runs: that turn ends on other, a message sent meanwhile is answered in the new segment, one takeover', async () => {
  const p = proj(), spawned = [], st = { list: ['other', 'fake'] }, chat = await mk10(p, st, spawned);
  try {
    await say(chat, 'thread: one');
    const slowEnd = next(chat, l => l.kind === 'turn'), ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('!slow 1200'); await sleep(150);
    st.gated = true;
    assert.equal(chat.send('queued words').queued, true);
    assert.equal((await slowEnd).seg, 1, 'the running turn ends on other');
    await ans;
    assert.equal(lines(p).filter(l => l.kind === 'takeover').length, 1);
    assert.ok(sent(p, segs(p)[1].session_id).some(x => /queued words$/.test(x)));
  } finally { await chat.close(); }
});

test('S10a (i) hub: the move by Norn starts the new seat with the arguments a pick of it gives (all but the session id and the project\'s folders)', async () => {
  const { p, spawned, before } = await gatedMove();
  const p2 = proj(), sp2 = [], chat = await mk10(p2, { list: ['other', 'fake'] }, sp2);
  try {
    await say(chat, 'thread: one'); await say(chat, 'two');
    chat.pick({ executor: 'fake' });
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('three'); await ans;
  } finally { await chat.close(); }
  const norm = (s, q) => s.args.map(a => String(a).split(q.state).join('<state>').split(q.root).join('<root>').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<sid>'));
  const byNorn = spawned.slice(before).find(s => onModel(s, 'fake-m')), byPick = sp2.slice(1).find(s => onModel(s, 'fake-m'));
  assert.ok(byNorn && byPick);
  assert.deepEqual(norm(byNorn, p), norm(byPick, p2));
});

test('S10a (n) the page: the divider for limit (with its reset) and login; a gated option is a choice with its words; the pop-over says where Norn moved the chat; the Settings row', () => {
  const T0 = '2026-12-12T10:00:00.000Z', tk = cause => [{ ts: T0, seg: 1, kind: 'segment', n: 1, executor: 'other', why: 'first' },
    { ts: T0, seg: 1, kind: 'takeover', from: { seg: 1, executor: 'other', model: 'other-model' }, to: { executor: 'fake', model: 'fake-m' }, cause, by: 'norn', ...(cause === 'limit' ? { until: UNTIL } : {}) },
    { ts: T0, seg: 2, kind: 'segment', n: 2, executor: 'fake', why: 'takeover' }];
  assert.ok(renderThread(homeEvents({ thread: tk('limit') }), { project: 'p' }).includes(`other cannot run now: its usage limit is reached, resets ${fmtTime(UNTIL)} · nothing to carry`));
  assert.match(renderThread(homeEvents({ thread: tk('login') }), { project: 'p' }), /other cannot run now: it is signed out · nothing to carry/);
  const rows = seats10({ gated: true }), st = { executor: 'fake', first: 'other', model: 'fake-m', effort: 'high', pick: null, defaults: { model: 'fake-m', effort: 'high' },
    choices: { models: ['fake-m'], efforts: ['high'], executors: rows }, raw_shell: 'off', why: null };
  const html = chatHead(st);
  assert.ok(html.includes(`<option value="other" title="its usage limit is reached, resets ${fmtTime(UNTIL)}">other (cannot run now)</option>`), 'a choice, its words the title (S10b: the reset in local time)');
  assert.doesNotMatch(html, /Norn moved this chat here/);
  assert.match(chatHead({ ...st, moved: { from: 'other', cause: 'limit', until: UNTIL } }), /Norn moved this chat here from other: its usage limit is reached/);
  const row = JSON.stringify(settingsFor().find(s => s.key === 'controller_executors'));
  assert.ok(row.includes('When a chat under way moves to it, by your pick or by itself, the hand-off and the last turns go to it too.'));
  assert.doesNotMatch(row, /moves only when/, 'the old sentence is gone');
});

// ---------- any-controller S10b: the chat reads its own failed turn, marks the seat, and S10a's rule moves it ----------
// the fake fails a seat by its file (fake-fail.json in the chat folder); the rows read the hub's mark as chatSeats does (after a hard why and a gate)
const reset = () => Math.floor(Date.now() / 1000) + 3600, LIMIT = e => `Claude AI usage limit reached|${e}`, SIGNIN = 'Invalid API key · Please run /login';
const failFile = p => path.join(p.state, 'chat', 'fake-fail.json'), seatFile = p => path.join(p.state, 'chat', 'seat.json');
const failWith = (p, f) => { fs.mkdirSync(path.dirname(failFile(p)), { recursive: true }); fs.writeFileSync(failFile(p), JSON.stringify({ 'other-model': f })); };
const marks = p => { try { return JSON.parse(fs.readFileSync(seatFile(p), 'utf8')).marks; } catch { return null; /* no seat.json yet (or being renamed into place): no mark, the caller polls again */ } };
const markFix = (p, clock) => r => { const m = !r.why && !r.gated && seatMark(p, r.name, clock()); return m ? { ...r, gated: true, cause: m.cause, until: m.until, why: `marked ${m.cause}`, mark: true } : r; };
const mkS = (p, st, spawned, x = {}) => createChat({ project: p, config: walked(st, markFix(p, x.now ?? Date.now)), spawnFn: x.spawnFn ?? guarded(spawned), env: { ...process.env, NORN_TEST_KEY: KEY }, ...x });
const TURNS = { ...OTHER, caps: { chat: 'turns' } }, projT = () => ({ ...proj(), executors: { other: TURNS } });
const waitMark = async p => { for (const t0 = Date.now(); !marks(p)?.other; await sleep(50)) if (Date.now() - t0 > 10000) assert.fail('no mark in seat.json'); return marks(p).other; };
const answeredIn = (p, n, re) => sent(p, segs(p)[n - 1].session_id).filter(m => re.test(m));
// (a), (i): one ok turn on other, then its turn fails with a limit text: the mark, the move, the message answered on fake
let limitRun = null;
const limitMove = () => (limitRun ??= (async () => {
  const p = proj(), spawned = [], st = { list: ['other', 'fake'] }, chat = await mkS(p, st, spawned), e = reset();
  try {
    await say(chat, 'thread: fix the water');
    failWith(p, { error: LIMIT(e) });
    const from = lines(p).length, ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('two'); await ans;
    return { p, e, mark: await waitMark(p), after: lines(p).slice(from) };
  } finally { await chat.close(); }
})());

test('S10b (a) stream: the turn fails with a usage limit: the mark (limit, until from the epoch), a forced hand-off, the takeover with until, the message answered once in segment 2', async () => {
  const { p, e, mark, after } = await limitMove(), until = new Date(e * 1000).toISOString();
  assert.deepEqual([mark.cause, mark.until], ['limit', until]);
  assert.deepEqual(after.filter(l => l.kind === 'handoff').map(l => [l.phase, l.forced]), [['done', true]]);
  const tk = after.filter(l => l.kind === 'takeover');
  assert.equal(tk.length, 1); assert.deepEqual([tk[0].by, tk[0].cause, tk[0].until, tk[0].to.executor], ['norn', 'limit', until, 'fake']);
  assert.equal(after.filter(l => l.kind === 'owner').length, 1, 'no second owner line');
  const got = answeredIn(p, 2, /two$/);
  assert.equal(got.length, 1); assert.match(got[0], /Its last turn failed \(limit\)\. It may have acted before it failed: read the records before you repeat a step\./);
});

test('S10b (b) turns: the process prints a sign-in text on stderr and exits 1: cause login, until in 60 min, the message answered on fake', async () => {
  const p = projT(), spawned = [], chat = await mkS(p, { list: ['other', 'fake'] }, spawned);
  try {
    await say(chat, 'thread: one');
    failWith(p, { stderr: SIGNIN, code: 1 });
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2), t0 = Date.now();
    chat.send('two'); await ans;
    const m = await waitMark(p);
    assert.equal(m.cause, 'login'); assert.ok(Math.abs(Date.parse(m.until) - t0 - 60 * MIN) < 30000, m.until);
    assert.equal(answeredIn(p, 2, /two$/).length, 1);
  } finally { await chat.close(); }
});

test('S10b (c) stream: a second message typed during the failing turn - both answered on fake, once each, in order', async () => {
  const p = proj(), spawned = [], chat = await mkS(p, { list: ['other', 'fake'] }, spawned);
  try {
    await say(chat, 'thread: one');
    failWith(p, { error: LIMIT(reset()) });
    const s2 = next(chat, l => l.kind === 'segment' && l.n === 2);
    chat.send('two'); chat.send('three');
    await s2;
    for (const t0 = Date.now(); lines(p).filter(l => l.kind === 'turn' && l.seg === 2).length < 2; await sleep(50)) if (Date.now() - t0 > 15000) assert.fail('two answers in segment 2');
    const got = sent(p, segs(p)[1].session_id);
    assert.equal(got.length, 2); assert.match(got[0], /two$/); assert.match(got[1], /three$/); assert.doesNotMatch(got[1], /two/);
    assert.equal(lines(p).filter(l => l.kind === 'owner').length, 3, 'no second owner line');
  } finally { await chat.close(); }
});

test('S10b (d) turns: a start that fails (spawn): cause exe, the message answered on fake', async () => {
  const p = projT(), spawned = [], st = { list: ['other', 'fake'] }, g = guarded(spawned);
  const chat = await mkS(p, st, spawned, { spawnFn: (exe, args, o) => { if (st.broken && args.includes('other-model')) throw new Error('spawn other ENOENT'); return g(exe, args, o); } });
  try {
    await say(chat, 'thread: one');
    st.broken = true;
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('two'); await ans;
    assert.equal((await waitMark(p)).cause, 'exe');
    assert.equal(answeredIn(p, 2, /two$/).length, 1);
  } finally { await chat.close(); }
});

test('S10b (e) one crash moves nothing; the second in a row moves (cause crash); an ok turn between resets the count', async () => {
  const crash = async (chat, text) => { const s = next(chat, l => l.kind === 'stop' && l.why === 'exit'); chat.send(text); await s; };
  const p = proj(), spawned = [], chat = await mkS(p, { list: ['other', 'fake'] }, spawned);
  try {
    await say(chat, 'thread: one');
    failWith(p, { stderr: 'something broke', code: 1 });
    await crash(chat, 'two'); await sleep(300);
    assert.equal(marks(p)?.other, undefined); assert.ok(!lines(p).some(l => l.kind === 'takeover'), 'one crash moves nothing');
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2);
    chat.send('three'); await ans;
    assert.equal((await waitMark(p)).cause, 'crash');
  } finally { await chat.close(); }
  const q = proj(), sq = [], c2 = await mkS(q, { list: ['other', 'fake'] }, sq);
  try {
    await say(c2, 'one');
    failWith(q, { stderr: 'something broke', code: 1 }); await crash(c2, 'two');
    fs.rmSync(failFile(q)); await say(c2, 'three');
    failWith(q, { stderr: 'something broke', code: 1 }); await crash(c2, 'four'); await sleep(300);
    assert.equal(marks(q)?.other, undefined); assert.ok(!lines(q).some(l => l.kind === 'takeover'), 'the ok turn reset the count');
  } finally { await c2.close(); }
});

test('S10b (f) no other member: ONE Norn line in the words of the decision, no takeover, nothing waits; the next send goes to the same seat', async () => {
  const p = proj(), spawned = [], chat = await mkS(p, { list: ['other'] }, spawned);
  try {
    await say(chat, 'one');
    failWith(p, { error: LIMIT(reset()) });
    const n = next(chat, l => l.kind === 'norn'); chat.send('two');
    assert.equal((await n).text, 'other cannot go on: its usage limit is reached. No other executor of Settings › Controller executors can take the chat now: it is the only one in the list. Your message was not answered: send it again.');
    await sleep(200);
    assert.equal(chat.status().queued, 0); assert.equal(lines(p).filter(l => l.kind === 'norn').length, 1); assert.ok(!lines(p).some(l => l.kind === 'takeover'));
    fs.rmSync(failFile(p)); await say(chat, 'three');
    assert.deepEqual(segs(p).map(s => s.executor), ['other']); assert.equal(lines(p).filter(l => l.kind === 'turn').at(-1).ok, true);
  } finally { await chat.close(); }
});

test('S10b (g) with the clock past until the row is open again; a turn that ends ok clears the mark and the file', async () => {
  let t = Date.now();
  const p = proj(), spawned = [], chat = await mkS(p, { list: ['other'] }, spawned, { now: () => t });
  try {
    await say(chat, 'one');
    failWith(p, { error: LIMIT(reset()) });
    const n = next(chat, l => l.kind === 'norn'); chat.send('two'); await n;
    const m = await waitMark(p);
    assert.ok(seatMark(p, 'other', t)); t = Date.parse(m.until) + 1; assert.equal(seatMark(p, 'other', t), null, 'open again');
    fs.rmSync(failFile(p)); await say(chat, 'three');
  } finally { await chat.close(); }
  assert.deepEqual(marks(p), {}, 'the ok turn cleared it');
});

test('S10b (h) the owner\'s Stop, a hand-off turn that fails and an ok turn that says "usage limit reached" mark nothing', async () => {
  const p = projT(), spawned = [], chat = await mkS(p, { list: ['other', 'fake'] }, spawned);
  try {
    await say(chat, 'one');
    failWith(p, { stderr: LIMIT(reset()), code: 1, ms: 4000 });
    const st = next(chat, l => l.kind === 'start'), cut = next(chat, l => l.kind === 'turn');
    chat.send('two'); await st; await sleep(1000);
    assert.equal(chat.interrupt(), true); assert.equal((await cut).subtype, 'interrupted');
  } finally { await chat.close(); }
  const q = proj(), sq = [], c2 = await mkS(q, { list: ['other', 'fake'] }, sq);
  try {
    await say(c2, `say ${LIMIT(reset())}`);
    await say(c2, 'thread: two');
    failWith(q, { error: LIMIT(reset()) });
    c2.pick({ executor: 'fake' });
    const ans = next(c2, l => l.kind === 'turn' && l.seg === 2); c2.send('three'); await ans;
    assert.deepEqual(lines(q).filter(l => l.kind === 'handoff').map(l => l.phase), ['turn', 'done']);
  } finally { await c2.close(); }
  for (const x of [p, q]) { assert.equal(marks(x)?.other, undefined); assert.ok(!lines(x).some(l => l.kind === 'takeover' && l.by === 'norn')); }
});

test('S10b (i) seat.json holds cause, since and until only; the error text and the key are in no thread line but the turn line, and not in the hand-off file', async () => {
  const { p, e, after } = await limitMove(), file = fs.readFileSync(seatFile(p), 'utf8');
  assert.deepEqual(Object.keys(JSON.parse(file).marks.other).sort(), ['cause', 'since', 'until']);
  assert.ok(!file.includes('usage limit') && !file.includes(KEY));
  assert.deepEqual([...new Set(lines(p).filter(l => JSON.stringify(l).includes(LIMIT(e))).map(l => l.kind))], ['turn']);
  assert.ok(!fs.readFileSync(threadFile(p.state), 'utf8').includes(KEY));
  const md = fs.readFileSync(after.find(l => l.kind === 'handoff').file, 'utf8');
  assert.ok(!md.includes(LIMIT(e)) && !md.includes(KEY)); assert.match(md, /FORCED: other cannot run now: marked limit/);
});

test('S10b (j) a restart: a hub made on the state reads the mark from seat.json; one that holds no object reads as no mark, with one warning', async () => {
  const p = proj(), until = new Date(Date.now() + 30 * MIN).toISOString();
  fs.mkdirSync(path.dirname(seatFile(p)), { recursive: true });
  fs.writeFileSync(seatFile(p), JSON.stringify({ marks: { other: { cause: 'limit', since: new Date().toISOString(), until } } }));
  const chat = await mkS(p, { list: ['other', 'fake'] }, []);
  try { assert.equal(chat.status().executor, 'fake'); assert.equal(seatMark(p, 'other').until, until); } finally { await chat.close(); }
  const q = proj(), warned = [], on = w => warned.push(String(w.message));
  fs.mkdirSync(path.dirname(seatFile(q)), { recursive: true }); fs.writeFileSync(seatFile(q), '[1]');
  process.on('warning', on);
  try { assert.equal(seatMark(q, 'other'), null); assert.equal(seatMark(q, 'fake'), null); await sleep(20); } finally { process.off('warning', on); }
  assert.equal(warned.filter(w => w.includes('seat.json') && /read as no mark/.test(w)).length, 1, warned.join(' | '));
});

test('S10b (m) the page: CANT crash; the pop-over\'s moved line for a mark, and for login the sign-in command of the row\'s why; a gated option\'s title reads the reset in local time', () => {
  const T0 = '2026-12-12T10:00:00.000Z', th = [{ ts: T0, seg: 1, kind: 'segment', n: 1, executor: 'other', why: 'first' },
    { ts: T0, seg: 1, kind: 'takeover', from: { seg: 1, executor: 'other', model: 'other-model' }, to: { executor: 'fake', model: 'fake-m' }, cause: 'crash', by: 'norn', until: UNTIL },
    { ts: T0, seg: 2, kind: 'segment', n: 2, executor: 'fake', why: 'takeover' }];
  assert.match(renderThread(homeEvents({ thread: th }), { project: 'p' }), /other cannot run now: it stopped twice with an error · nothing to carry/);
  const st = { executor: 'fake', first: 'other', model: 'fake-m', effort: 'high', pick: null, defaults: { model: 'fake-m', effort: 'high' },
    choices: { models: ['fake-m'], efforts: ['high'], executors: seats10({ gated: true }) }, raw_shell: 'off', why: null };
  assert.match(chatHead({ ...st, moved: { from: 'other', cause: 'crash', until: UNTIL } }), /Norn moved this chat here from other: it stopped twice with an error\./);
  assert.match(chatHead({ ...st, moved: { from: 'other', cause: 'login', why: 'it is signed out (sign in with: claude auth login)' } }), /Norn moved this chat here from other: it is signed out \(sign in with: claude auth login\)\./);
  assert.ok(chatHead(st).includes(`<option value="other" title="its usage limit is reached, resets ${fmtTime(UNTIL)}">other (cannot run now)</option>`));
});

// (n), (o), (p): a pick of a gated row holds; a window open (settingsCheck runs every tick)
const heldPick = async (p, st, spawned) => {
  const chat = await mkS(p, st, spawned, { outboxMs: 50, warmCheckMs: 0 });
  chat.pick({ executor: 'other' });
  await say(chat, 'one');
  return chat;
};
const picks = p => lines(p).filter(l => l.kind === 'pick').map(l => [l.executor, l.held ?? false]);

test('S10b (n) a pick of a gated row holds: held on the pick line, both messages answered there, settingsCheck between them moves nothing', async () => {
  const p = proj(), spawned = [], st = { list: ['fake', 'other'], gated: true }, off = attach(p.state), chat = await heldPick(p, st, spawned);
  try {
    assert.deepEqual(picks(p), [['other', true]]);
    await sleep(800);
    await say(chat, 'two');
    assert.deepEqual(lines(p).filter(l => l.kind === 'turn').map(l => l.seg), [1, 1]); assert.deepEqual(segs(p).map(s => s.executor), ['other']);
    assert.ok(!lines(p).some(l => l.kind === 'takeover')); assert.deepEqual(picks(p), [['other', true]]);
  } finally { off(); await chat.close(); }
});

test('S10b (o) the held pick, then that seat\'s turn fails with a limit: the pick line loses held, the mark, the move by Norn, the message answered on fake', async () => {
  const p = proj(), spawned = [], st = { list: ['fake', 'other'], gated: true }, chat = await heldPick(p, st, spawned);
  try {
    failWith(p, { error: LIMIT(reset()) });
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 2); chat.send('two'); await ans;
    assert.deepEqual(picks(p), [['other', true], ['other', false], [null, false]]);
    assert.equal(lines(p).find(l => l.kind === 'takeover').by, 'norn'); assert.equal(answeredIn(p, 2, /two$/).length, 1);
  } finally { await chat.close(); }
});

test('S10b (p) the held pick\'s row reads open at one settingsCheck and gated at a later one: the chat moves by Norn', async () => {
  const p = proj(), spawned = [], st = { list: ['fake', 'other'], gated: true }, off = attach(p.state), chat = await heldPick(p, st, spawned);
  try {
    const open = next(chat, l => l.kind === 'pick' && l.executor === 'other' && !l.held);
    st.gated = false; await open;
    const tk = next(chat, l => l.kind === 'takeover');
    st.gated = true;
    assert.deepEqual([(await tk).by, (await tk).cause], ['norn', 'limit']);
  } finally { off(); await chat.close(); }
});

// S10b round 2 (a real window, trial case E): the messages to send again are the hub's own list of those told and not answered (not a scan of the
// thread: a takeover's own message has its owner line before the new segment's), and a move goes only to an open seat
const markOther = p => { fs.mkdirSync(path.dirname(seatFile(p)), { recursive: true }); fs.writeFileSync(seatFile(p), JSON.stringify({ marks: { other: { cause: 'limit', since: new Date().toISOString(), until: new Date(Date.now() + 30 * MIN).toISOString() } } })); };
const tookLast = p => lines(p).filter(l => l.kind === 'takeover').at(-1);

test('S10b (q) the owner picks other (open) and sends ONE message; other\'s turn fails with a limit: one owner line, answered once where the chat moves, by Norn with failed', async () => {
  const p = proj(), spawned = [], chat = await mkS(p, { list: ['fake', 'other'] }, spawned);
  try {
    await say(chat, 'one'); failWith(p, { error: LIMIT(reset()) }); chat.pick({ executor: 'other' });
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 3, 12000); chat.send('two'); await ans;
    assert.equal(lines(p).filter(l => l.kind === 'owner').length, 2, 'no second owner line');
    assert.deepEqual([tookLast(p).by, tookLast(p).failed, tookLast(p).to.executor], ['norn', true, 'fake']); assert.equal(answeredIn(p, 3, /two$/).length, 1);
  } finally { await chat.close(); }
});

test('S10b (r) other marked, the fail file in place, a held pick of it and ONE message (the takeover\'s own): the pick loses held, the move by Norn, answered once on fake', async () => {
  const p = proj(), spawned = []; markOther(p); failWith(p, { error: LIMIT(reset()) });
  const chat = await mkS(p, { list: ['fake', 'other'] }, spawned);
  try {
    await say(chat, 'one'); chat.pick({ executor: 'other' });
    const ans = next(chat, l => l.kind === 'turn' && l.seg === 3, 12000); chat.send('two'); await ans;
    assert.deepEqual(picks(p), [['other', true], ['other', false], [null, false]]);
    assert.equal(tookLast(p).by, 'norn'); assert.equal(answeredIn(p, 3, /two$/).length, 1);
  } finally { await chat.close(); }
});

test('S10b (s) both members fail in turn: ONE Norn line of Decision 6 after the second, no takeover to a marked seat, the message not answered; the file removed, the next send is answered', async () => {
  const p = proj(), spawned = [], chat = await mkS(p, { list: ['other', 'fake'] }, spawned), f = { error: LIMIT(reset()) };
  try {
    await say(chat, 'one'); failWith(p, f); fs.writeFileSync(failFile(p), JSON.stringify({ 'other-model': f, 'fake-m': f }));
    const n = next(chat, l => l.kind === 'norn', 15000); chat.send('two');
    assert.match((await n).text, /^fake cannot go on: its usage limit is reached\. No other executor of Settings › Controller executors can take the chat now: other: .+\. Your message was not answered: send it again\.$/);
    await sleep(300);
    assert.deepEqual(lines(p).filter(l => l.kind === 'takeover').map(l => l.to.executor), ['fake']); assert.equal(lines(p).filter(l => l.kind === 'norn').length, 1);
    assert.ok(!lines(p).some(l => l.kind === 'turn' && l.ok && l.seg > 1), 'two is not answered');
    fs.rmSync(failFile(p)); const ok = next(chat, l => l.kind === 'turn' && l.ok); chat.send('three'); await ok;
  } finally { await chat.close(); }
});

test('S10b (t) a crash that moves nothing, a message answered by an ok turn, then a limit: only that last message is sent again', async () => {
  const p = proj(), spawned = [], chat = await mkS(p, { list: ['other', 'fake'] }, spawned);
  try {
    await say(chat, 'one');
    failWith(p, { stderr: 'something broke', code: 1 }); const s = next(chat, l => l.kind === 'stop' && l.why === 'exit'); chat.send('two'); await s;
    fs.rmSync(failFile(p)); await say(chat, 'three');
    failWith(p, { error: LIMIT(reset()) }); const ans = next(chat, l => l.kind === 'turn' && l.seg === 2); chat.send('four'); await ans;
    assert.deepEqual(sent(p, segs(p)[1].session_id).map(m => m.match(/(two|three|four)$/)?.[1]), ['four']);
  } finally { await chat.close(); }
});

// ---------- any-controller S10c: the way back - an episode in seat.json (away), ONE return to the first choice when it can run again ----------
const W = 8000, awayOf = p => { try { return JSON.parse(fs.readFileSync(seatFile(p), 'utf8')).away ?? null; } catch { return null; /* no seat.json yet (or being renamed into place) */ } };
const awaySaved = async (p, ok) => { for (const t0 = Date.now(); !ok(awayOf(p)); await sleep(50)) if (Date.now() - t0 > 5000) assert.fail(`seat.json away: ${JSON.stringify(awayOf(p))}`); return awayOf(p); };
// other's turn fails with a limit whose reset is 10 min after the hub's clock t: the chat moves by Norn, text is answered in segment n; -> the time other opens again
async function failMove(p, chat, t, n, text) {
  const e = Math.floor(t / 1000) + 600, a = next(chat, l => l.kind === 'turn' && l.seg === n, W);
  failWith(p, { error: LIMIT(e) }); chat.send(text); await a; fs.rmSync(failFile(p));
  return e * 1000 + 1;
}
const sendIn = async (chat, n, text) => { const a = next(chat, l => l.kind === 'turn' && l.seg === n, W); chat.send(text); await a; };
const HEAD_BACK = /^NORN HAND-OFF \(from Norn, not the owner\): Norn moves this chat back to other: it can run again\. The owner did not pick this move\./;

test('S10c (a) chatSeat: an open episode and home open gives home by Norn (return); home gated, marked or not ok, back set, a pick, the segment on home: no return', () => {
  const b = (st, fix) => walked(st, fix)(), L = ['other', 'fake'], t = { seg: { n: 2, executor: 'fake' }, begun: true }, ep = { home: 'other', cause: 'limit', since: UNTIL }, stay = { executor: 'fake', walk: false, move: null };
  assert.deepEqual(chatSeat(null, t, b({ list: L }), ep), { executor: 'other', walk: false, move: { cause: 'return', by: 'norn' } });
  for (const st of [{ list: L, gated: true }, { list: L, bad: true }]) assert.deepEqual(chatSeat(null, t, b(st), ep), stay);
  assert.deepEqual(chatSeat(null, t, b({ list: L }, r => (r.name === 'other' ? { ...r, ...GATE, mark: true } : r)), ep), stay, 'marked');
  assert.deepEqual(chatSeat(null, t, b({ list: L }), { ...ep, back: UNTIL }), stay, 'one return per episode');
  assert.deepEqual(chatSeat({ executor: 'fake' }, t, b({ list: L }), ep), { executor: 'fake', walk: false, move: { cause: 'hand', by: 'owner' } });
  assert.deepEqual(chatSeat(null, { seg: { n: 3, executor: 'other' }, begun: true }, b({ list: L }), ep), { executor: 'other', walk: false, move: null });
});

// (b), (e), (d), (j): one hub - other fails, the next message brings the chat back; 31 min on other close the episode; a new failure, a second
// return; other fails again within 30 min of that: no return at the 2-s checks (a window open) nor at a message
let chainRun = null;
const backChain = () => (chainRun ??= (async () => {
  let t = Date.now();
  const p = proj(), chat = await mkS(p, { list: ['other', 'fake'] }, [], { now: () => t, outboxMs: 50, warmCheckMs: 0 }), r = { p }, from = () => lines(p).length;
  try {
    await say(chat, 'thread: fix the water');
    t = await failMove(p, chat, t, 2, 'two'); r.opened = await awaySaved(p, a => !!a);
    let i = from(); await sendIn(chat, 3, 'three'); r.b = lines(p).slice(i); r.file = fs.readFileSync(seatFile(p), 'utf8');
    t += 31 * MIN; chat.status(); r.closed = await awaySaved(p, a => !a);
    t = await failMove(p, chat, t, 4, 'four'); r.reopened = await awaySaved(p, a => !!a && !a.back);
    i = from(); await sendIn(chat, 5, 'five'); r.e = lines(p).slice(i);
    t = await failMove(p, chat, t, 6, 'six'); i = from();
    const off = attach(p.state);
    try { await sleep(400); await sendIn(chat, 6, 'seven'); await sleep(200); } finally { off(); }
    r.d = lines(p).slice(i);
    return r;
  } finally { await chat.close(); }
})());

test('S10c (b) hub: with the clock past other\'s mark the next message brings the chat back - fake\'s own hand-off turn, the takeover by norn (return), answered on other, back in seat.json', async () => {
  const { p, opened, b, file } = await backChain();
  assert.deepEqual([opened.home, opened.cause, opened.back], ['other', 'limit', undefined]);
  assert.deepEqual(b.filter(l => l.kind === 'handoff').map(l => [l.phase, l.forced ?? null]), [['turn', null], ['done', false]]);
  const tk = b.filter(l => l.kind === 'takeover');
  assert.equal(tk.length, 1); assert.deepEqual([tk[0].cause, tk[0].by, tk[0].from.executor, tk[0].to.executor, tk[0].until, tk[0].failed], ['return', 'norn', 'fake', 'other', undefined, undefined]);
  assert.match(sent(p, segs(p)[1].session_id).at(-1), HEAD_BACK, "fake's own hand-off turn, on its session");
  const got = answeredIn(p, 3, /three$/);
  assert.equal(got.length, 1); assert.equal(b.filter(l => l.kind === 'owner').length, 1);
  assert.match(got[0], /Norn moved this chat back to you from fake \(fake-m\): you can run again\. The hand-off below is fake's own\./);
  assert.ok(Date.parse(JSON.parse(file).away.back) > 0);
});

test('S10c (c) no return while a turn runs; once it has ended the 2-s check (settingsCheck) brings the chat back with no message', async () => {
  let t = Date.now();
  const p = proj(), off = attach(p.state), chat = await mkS(p, { list: ['other', 'fake'] }, [], { now: () => t, outboxMs: 50, warmCheckMs: 0 });
  try {
    await say(chat, 'one');
    const open = await failMove(p, chat, t, 2, 'two'), slow = next(chat, l => l.kind === 'turn' && l.seg === 2, W), tk = next(chat, l => l.kind === 'takeover' && l.cause === 'return', W);
    chat.send('!slow 1200'); await sleep(150);
    t = open; await sleep(500);
    assert.ok(!lines(p).some(l => l.kind === 'takeover' && l.cause === 'return'), 'no return while the turn runs');
    await slow;
    assert.deepEqual([(await tk).by, (await tk).to.executor], ['norn', 'other']);
    assert.equal(lines(p).filter(l => l.kind === 'owner').length, 3, 'no message brought it');
  } finally { off(); await chat.close(); }
});

test('S10c (d) other fails again within 30 min of back: the chat leaves by Norn; past that mark no second return (two checks, one message: answered on fake)', async () => {
  const { p, d } = await backChain();
  assert.ok(!d.some(l => l.kind === 'takeover'), d.filter(l => l.kind === 'takeover').map(l => l.cause).join());
  assert.equal(answeredIn(p, 6, /seven$/).length, 1); assert.equal(segs(p).at(-1).executor, 'fake');
  assert.ok(awayOf(p).back, 'the episode is kept as it is');
});

test('S10c (e) 31 min on other after back: away is gone at the next seat question; a later failure opens a new episode with a return of its own', async () => {
  const { p, closed, reopened, e } = await backChain();
  assert.equal(closed, null); assert.deepEqual([reopened.home, reopened.cause], ['other', 'limit']);
  assert.deepEqual(e.filter(l => l.kind === 'takeover').map(l => [l.cause, l.to.executor]), [['return', 'other']]);
  assert.equal(answeredIn(p, 5, /five$/).length, 1);
});

test('S10c (f) a chat whose first message is answered on fake (other gated at the start): the episode\'s home is other; the chat goes back once its row opens', async () => {
  const p = proj(), st = { list: ['other', 'fake'], gated: true }, chat = await mkS(p, st, []);
  try {
    await say(chat, 'one');
    const a = await awaySaved(p, x => !!x);
    assert.deepEqual([segs(p)[0].executor, a.home, a.cause], ['fake', 'other', 'limit']);
    st.gated = false; await sendIn(chat, 2, 'two');
    assert.deepEqual([tookLast(p).cause, tookLast(p).to.executor], ['return', 'other']); assert.equal(answeredIn(p, 2, /two$/).length, 1);
    assert.ok((await awaySaved(p, x => !!x?.back)).back);
  } finally { await chat.close(); }
});

test('S10c (g) a pick of an executor closes the episode (no return after, away gone); so does "Make this the default"; a pick of a model alone does not', async () => {
  const p = proj(), st = { list: ['other', 'fake'], gated: true }, chat = await mkS(p, st, []);
  try {
    await say(chat, 'one'); await awaySaved(p, x => !!x);
    chat.pick({ model: 'fake-m' }); await sleep(150); assert.equal(awayOf(p)?.home, 'other', 'a model pick keeps it');
    chat.pick({ executor: 'fake' }); await awaySaved(p, x => !x);
    chat.pick({ executor: null }); st.gated = false; await say(chat, 'two');
    assert.ok(!lines(p).some(l => l.kind === 'takeover'), 'no return after the pick');
  } finally { await chat.close(); }
  const q = proj(), sq = { list: ['other', 'fake'], gated: true }, c2 = await mkS(q, sq, []);
  try {
    await say(c2, 'one'); await awaySaved(q, x => !!x);
    sq.list = ['fake', 'other']; c2.pick({ executor: null, model: null, effort: null });   // as POST /api/chat/default: fake first, then the pick cleared
    await awaySaved(q, x => !x);
  } finally { await c2.close(); }
});

test('S10c (h) a restart between the move and the return: the new hub reads the episode; the return\'s hand-off is fake\'s own on its resumed session, not forced', async () => {
  let t = Date.now();
  const p = proj(), st = { list: ['other', 'fake'] }, x = { now: () => t };
  let chat = await mkS(p, st, [], x);
  try { await say(chat, 'one'); t = await failMove(p, chat, t, 2, 'two'); await awaySaved(p, a => !!a); } finally { await chat.close(); }
  chat = await mkS(p, st, [], x);
  try {
    await sendIn(chat, 3, 'three');
    assert.equal(lines(p).findLast(l => l.kind === 'handoff' && l.phase === 'done').forced, false); assert.equal(tookLast(p).cause, 'return');
    assert.match(sent(p, segs(p)[1].session_id).at(-1), HEAD_BACK);
  } finally { await chat.close(); }
});

test('S10c (i) fake closes while other is open: S10a\'s move lands on other and sets back; other failing within 30 min brings no second return', async () => {
  let t = Date.now();
  const p = proj(), st = { list: ['other', 'fake'] }, shut = r => (r.name === 'fake' && st.shut ? { ...r, ...GATE } : markFix(p, () => t)(r));
  const chat = await mkS(p, st, [], { now: () => t, config: walked(st, shut) });
  try {
    await say(chat, 'one'); const open = await failMove(p, chat, t, 2, 'two');
    st.shut = true; t = open; await sendIn(chat, 3, 'three');
    assert.deepEqual([tookLast(p).cause, tookLast(p).to.executor], ['limit', 'other']);
    assert.ok((await awaySaved(p, a => !!a?.back)).back);
    st.shut = false; t = await failMove(p, chat, t, 4, 'four'); await sendIn(chat, 4, 'five');
    assert.ok(!lines(p).some(l => l.kind === 'takeover' && l.cause === 'return'));
  } finally { await chat.close(); }
});

test('S10c (j) seat.json holds marks and away only; away holds home, cause, since and back only; no CLI text, no key', async () => {
  const { file } = await backChain(), j = JSON.parse(file);
  assert.deepEqual(Object.keys(j).sort(), ['away', 'marks']); assert.deepEqual(Object.keys(j.away).sort(), ['back', 'cause', 'home', 'since']);
  assert.ok(!file.includes('usage limit') && !file.includes(KEY));
});

test('S10c (k) the page: the divider of a return; the three pop-over lines from away and moved; at 390 px no word of them is longer than the pop-over', () => {
  const T0 = '2026-12-12T10:00:00.000Z', th = [{ ts: T0, seg: 2, kind: 'segment', n: 2, executor: 'fake', why: 'takeover' },
    { ts: T0, seg: 2, kind: 'takeover', from: { seg: 2, executor: 'fake', model: 'fake-m' }, to: { executor: 'other', model: 'other-model' }, cause: 'return', by: 'norn', handoff: 1, carried: { threads: 1, holds: 0, cards: 0 } },
    { ts: T0, seg: 3, kind: 'segment', n: 3, executor: 'other', why: 'takeover' }];
  assert.match(renderThread(homeEvents({ thread: th }), { project: 'p' }), /other can run again: it took the chat back from fake · carried over 1 open thread/);
  const st = { executor: 'fake', first: 'other', model: 'fake-m', effort: 'high', pick: null, defaults: { model: 'fake-m', effort: 'high' },
    choices: { models: ['fake-m'], efforts: ['high'], executors: seats10({}) }, raw_shell: 'off', why: null }, gone = { from: 'other', cause: 'limit', until: UNTIL };
  const away = chatHead({ ...st, moved: gone, away: { home: 'other' } }), home = chatHead({ ...st, executor: 'other', moved: { from: 'fake', cause: 'return' }, away: { home: 'other', back: T0 } }),
    again = chatHead({ ...st, moved: gone, away: { home: 'other', back: T0 } });
  const said = [[away, /Norn goes back to other by itself when it can run again\./], [home, /Norn moved this chat back here from fake: other can run again\./],
    [again, /other failed again after Norn went back to it\. The chat stays on fake until you pick\./]];
  for (const [h, re] of said) {
    const div = h.match(new RegExp(`<div class="small">${re.source}</div>`));
    assert.ok(div, re.source); assert.ok(Math.max(...div[0].replace(/<[^>]+>/g, '').split(/\s+/).map(w => w.length)) <= 24, 'a phone breaks the line');
  }
  assert.doesNotMatch(home, /goes back to|failed again|Norn moved this chat here/); assert.doesNotMatch(away, /failed again/); assert.doesNotMatch(again, /goes back to/);
});

test('S10c (m) "next one" is worded again: the Settings row and the picker\'s help say the first that can run, and the one way back', () => {
  const row = JSON.stringify(settingsFor().find(s => s.key === 'controller_executors'));
  assert.ok(row.includes('or by itself to the first executor of this list that can run when the one it is on cannot run (out of quota, signed out, its program or key not found, its own tools not held), and back by itself, once, when the one it left can run again'));
  assert.ok(chatHead({ executor: 'fake', model: 'fake-m', effort: 'high', choices: { models: ['fake-m'], efforts: ['high'], executors: seats10({}) }, defaults: {}, raw_shell: 'off' })
    .includes('When the executor in use cannot run, the chat moves by itself to the first executor of Settings › Controller executors that can run, and goes back by itself, once, when the one it left can run again.'));
  assert.doesNotMatch(row, /next one/);
});
