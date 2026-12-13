// RM-b-106 S5 (any-controller, PLAN 3.7 / 3.2): one ordered list in Settings, controller_executors. A chat with nothing said yet starts on
// the first member that is one of the chat's seats and can run (its program and its key found); a chat under way moves by a pick in
// its window, or (S10a) by itself when its seat cannot run now (not ok, or a gate closed). The walk says what it did (a norn line when
// it passed a member over; a takeover by norn when it moves a segment). "Make this the default" puts the executor in use first. The second
// executor is S1's runner-fake entry ("other"): its chat process is engine/bin/fake-chat.mjs, and the built-in claude is sent to the same
// fake. No vendor CLI starts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { settingsFor, sectionOf, scopeOf, withDefaults, applySettings } from '../engine/lib/policy.mjs';
import { createChat, readThread, chatWalk, attach } from '../engine/lib/chat.mjs';
import { markAuthDown, authFile, loginCommand } from '../engine/lib/authguard.mjs';
import { harnessOf } from '../engine/lib/harness/index.mjs';
import { threadFile } from '../engine/lib/chatact.mjs';
import { record } from '../engine/lib/records.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';
import { homeEvents, renderThread, chatHead } from '../engine/dash/home.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const KEY = 'k-controller-list-not-in-any-file', WHY = 'its key variable NORN_TEST_KEY is not set';
const OTHER = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'other-model' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 15000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await sleep(50); } }
// a thread line is read only once its JSON parses (a line being appended is torn: the reader skips it and waits)
const lines = state => readThread(state).items;

// ---------- (a), (b): the Settings row ----------
test('S5 (a) the row: an ordered list of executor names, machine scope, the first row of chat/session, default [claude]; its checks', () => {
  const rows = settingsFor(), r = rows.find(s => s.key === 'controller_executors');
  assert.ok(r, 'the row'); assert.equal(r.type, 'list'); assert.equal(scopeOf(r.key), 'machine'); assert.equal(r.label, 'Controller executors');
  assert.deepEqual(sectionOf(r), ['chat', 'session']);
  assert.equal(rows.find(s => (sectionOf(s) ?? []).join('/') === 'chat/session').key, 'controller_executors', 'the first row of its section');
  assert.deepEqual(withDefaults({}).controller_executors, ['claude']);
  assert.deepEqual(applySettings({}, { controller_executors: ['other', 'claude'] }).controller_executors, ['other', 'claude']);
  const refused = v => { try { applySettings({}, { controller_executors: v }); } catch (e) { return e.message; } return null; };
  const words = [[], ['claude', 'claude'], ['Bad_Name'], 'claude'].map(refused);
  assert.match(words[0], /at least one/); assert.match(words[1], /no name twice/); assert.match(words[2], /"Bad_Name" is no executor name/); assert.match(words[3], /must be a list of executor names/);
  assert.equal(new Set(words).size, 4, 'each refusal has its own words');
  assert.throws(() => applySettings({}, { 'policy.critical_lanes': ['Bad'] }), /a list of lane names/, 'the lane rows keep their words');
  assert.ok(!rows.some(s => /^chat_.*executor/.test(s.key)), 'no row has the key of the old one');
});

test('S5 (b) a budget key no row names is kept: the view and a save of another key work, the written file still holds it', async () => {
  const f = await fixture({ budget: { gone_row: 7 } });
  try {
    const g = await f.get('/api/settings');
    assert.equal(g.status, 200);
    assert.deepEqual(g.data.settings.find(s => s.key === 'controller_executors').value, ['claude']);
    const r = await f.post('/api/settings', { version: g.data.version, changes: { chat_idle_min: 20 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const b = JSON.parse(fs.readFileSync(f.budgetFile, 'utf8'));
    assert.equal(b.chat_idle_min, 20); assert.equal(b.gone_row, 7);
  } finally { await f.done(); }
});

// ---------- the server: the walk, the default ----------
// claude's command line goes to the fake chat (its session flag and model); a runner-fake entry starts node + the fake chat itself
const spawnFn = calls => (exe, args, opts) => {
  calls.push({ exe, args });
  if (exe === process.execPath) return spawn(exe, args, { ...opts, windowsHide: true });
  const k = args.includes('--resume') ? '--resume' : '--session-id';
  return spawn(process.execPath, [FAKE_CHAT, k, args[args.indexOf(k) + 1], '--model', args[args.indexOf('--model') + 1]], { ...opts, windowsHide: true });
};
const envOf = key => { const e = { ...process.env }; if (key) e.NORN_TEST_KEY = KEY; else delete e.NORN_TEST_KEY; return e; };
const serve = (key, budget = {}) => fixture({ project: { executors: { other: OTHER } }, budget: { chat_model: 'claude-sonnet-5-5', ...budget }, dash: { env: envOf(key), chatSpawnFn: spawnFn([]), chatIdleMs: 60000 } });
const homeStatus = async f => (await f.get('/api/home?project=kestrel')).data.status;
const send = async (f, text) => { const r = await f.post('/api/chat/send', { project: 'kestrel', text }); assert.equal(r.status, 200, JSON.stringify(r.data)); };
const turns = f => lines(f.pa.state).filter(l => l.kind === 'turn').length;
async function scenarioC() {
  const f = await serve(true, { controller_executors: ['other', 'claude'] });
  try {
    const h = await homeStatus(f);
    await send(f, 'hello'); await waitFor(() => turns(f) === 1);
    return { h, h2: await homeStatus(f), all: lines(f.pa.state), file: fs.readFileSync(threadFile(f.pa.state), 'utf8') };
  } finally { await f.done(); }
}
async function scenarioD() {
  const f = await serve(false, { controller_executors: ['other', 'claude'] });
  try {
    const h = await homeStatus(f);
    await send(f, 'hello'); await waitFor(() => turns(f) === 1);
    return { h, all: lines(f.pa.state), file: fs.readFileSync(threadFile(f.pa.state), 'utf8') };
  } finally { await f.done(); }
}
async function scenarioK() {
  const f = await serve(false, { controller_executors: ['other'] });
  try {
    const h = await homeStatus(f), refused = await f.post('/api/chat/send', { project: 'kestrel', text: 'hello' });
    const picked = await f.post('/api/chat/pick', { project: 'kestrel', executor: 'claude' });
    await send(f, 'hello again'); await waitFor(() => turns(f) === 1);
    return { h, refused, picked, all: lines(f.pa.state), file: fs.readFileSync(threadFile(f.pa.state), 'utf8') };
  } finally { await f.done(); }
}

test('S5 (c) server, list [other, claude], key set, no segment: the status names other and its own model; the first message is answered there; no norn line', async () => {
  const { h, h2, all } = await scenarioC();
  assert.equal(h.executor, 'other'); assert.equal(h.model, 'other-model'); assert.equal(h.defaults.model, 'other-model');
  assert.equal(h2.executor, 'other');
  const seg = all.find(l => l.kind === 'segment'), start = all.find(l => l.kind === 'start');
  assert.equal(seg.executor, 'other'); assert.equal(seg.model, 'other-model'); assert.equal(start.model, 'other-model');
  assert.ok(all.some(l => l.kind === 'turn' && l.seg === seg.n), 'answered in that segment');
  assert.ok(!all.some(l => l.kind === 'norn'), 'nothing passed over: no norn line');
});

test('S5 (d) the same with the key variable unset: claude with the Settings chat_model, one norn line that names other and the variable, no takeover', async () => {
  const { h, all } = await scenarioD();
  assert.equal(h.executor, 'claude'); assert.equal(h.model, 'claude-sonnet-5-5');
  const seg = all.find(l => l.kind === 'segment'), norn = all.filter(l => l.kind === 'norn');
  assert.equal(seg.executor, 'claude'); assert.equal(seg.model, 'claude-sonnet-5-5');
  assert.equal(norn.length, 1); assert.match(norn[0].text, /This chat starts on Claude Code: other cannot run now \(its key variable NORN_TEST_KEY is not set\)\./);
  assert.ok(!all.some(l => l.kind === 'takeover'));
});

// ---------- the hub: a config as routes/controller.mjs chatConfig builds it, the walk over st.list ----------
const ROWS = st => [{ name: 'fake', label: 'fake', ok: true, models: ['fake-m'], model: 'fake-m' },
  { name: 'claude', label: 'Claude Code', ok: true, models: ['claude-opus-5-5'], model: 'claude-opus-5-5', exe: 'claude-never-run' },
  { name: 'other', label: 'other', ok: st.ok, ...(st.ok ? {} : { why: WHY, cause: 'signin' }), models: ['other-model'], model: 'other-model', exe: process.execPath }];
const hubConfig = st => () => {   // S10a: the real walk over the hub's own rows
  const rows = ROWS(st), { seat, skipped, why } = chatWalk(st.list, rows);
  return { list: st.list, executor: seat?.name ?? null, exe: seat?.exe, model: seat?.model ?? null, skipped, ...(why ? { why } : {}),
    effort: 'high', idleMs: 60000, rawShell: 'off', choices: { models: seat?.models ?? [], efforts: ['low', 'high'], alias: {}, executors: rows } };
};
const guarded = spawned => (exe, args, opts) => {   // only node (the fake chat) may start: never a vendor CLI
  if (exe !== process.execPath) throw new Error(`refused to start ${exe}`);
  spawned.push({ args });
  return spawn(exe, args, { ...opts, windowsHide: true });
};
const proj = () => { const state = mkTmp('meta-clist-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root, executors: { other: OTHER } }; };
const mk = (p, st, spawned, x = {}) => createChat({ project: p, config: hubConfig(st), spawnFn: guarded(spawned), env: { ...process.env, NORN_TEST_KEY: KEY }, ...x });
const next = (chat, pred, ms = 20000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const say = async (chat, text) => { const t = next(chat, l => l.kind === 'turn'); chat.send(text); return t; };
const ROLL = ['handoff', 'takeover', 'stop', 'segment'];

test('S5 (e) hub, a thread under way and the walk changes: the next message is answered in the same segment, no hand-off, takeover, stop or segment', async () => {
  const p = proj(), spawned = [], st = { ok: true, list: ['fake', 'other'] }, chat = await mk(p, st, spawned);
  try {
    await say(chat, 'one'); await say(chat, 'two');
    const from = lines(p.state).length;
    st.list = ['other', 'fake'];
    const t = await say(chat, 'three');
    assert.equal(t.seg, 1, 'the same segment');
    assert.deepEqual(lines(p.state).slice(from).filter(l => ROLL.includes(l.kind)), []);
    assert.equal(spawned.length, 1, 'the same process');
  } finally { await chat.close(); }
});

test('S10a (j) hub, under way on other, its row turns not ok (signin), no pick: the next message is answered on fake after a forced hand-off; the divider says why; with other alone a send is a 400', async () => {
  const p = proj(), spawned = [], st = { ok: true, list: ['other', 'fake'] }, chat = await mk(p, st, spawned);
  try {
    await say(chat, 'thread: hi'); await say(chat, 'two');
    assert.equal(lines(p.state).find(l => l.kind === 'segment').executor, 'other');
    st.ok = false;
    const from = lines(p.state).length, t = await new Promise((res, rej) => { next(chat, l => l.kind === 'turn' && l.seg === 2).then(res, rej); chat.send('again'); });
    const after = lines(p.state).slice(from), done = after.find(l => l.kind === 'handoff' && l.phase === 'done');
    assert.equal(t.seg, 2); assert.equal(done.forced, true); assert.match(fs.readFileSync(done.file, 'utf8'), /FORCED: other cannot run now: its key variable NORN_TEST_KEY is not set/);
    assert.deepEqual(after.filter(l => l.kind === 'handoff').map(l => l.phase), ['done']);
    assert.match(renderThread(homeEvents({ thread: lines(p.state) }), { project: 'p' }), /fake took over from other · other cannot run now: its key is not set/);
  } finally { await chat.close(); }
  const q = proj(), sq = [], alone = { ok: true, list: ['other'] }, c2 = await mk(q, alone, sq);
  try {
    await say(c2, 'hi'); alone.ok = false;
    assert.throws(() => c2.send('again'), e => e.status === 400 && e.message.includes(WHY));
  } finally { await c2.close(); }
});

const T0 = '2026-12-11T10:00:00.000Z';
const segOnOther = p => { fs.mkdirSync(path.dirname(threadFile(p.state)), { recursive: true });
  fs.writeFileSync(threadFile(p.state), JSON.stringify({ ts: T0, seg: 1, kind: 'segment', n: 1, session_id: 'seg-one', executor: 'other', model: 'other-model', effort: 'high', why: 'first' }) + '\n'); };

test('S5 (g) hub, a segment with no turn and no hand-off on an executor that cannot run: takeover by norn (cause signin, no hand-off), the segment on the walk, answered there', async () => {
  const p = proj(), spawned = []; segOnOther(p);
  const chat = await mk(p, { ok: false, list: ['other', 'fake'] }, spawned);
  try {
    const t = await say(chat, 'hello');
    const all = lines(p.state), tk = all.find(l => l.kind === 'takeover'), seg = all.filter(l => l.kind === 'segment')[1];
    assert.deepEqual([tk.cause, tk.by], ['signin', 'norn']); assert.ok(!('handoff' in tk) && !('carried' in tk), 'nothing to carry');
    assert.deepEqual(tk.from, { seg: 1, executor: 'other', model: 'other-model' }); assert.equal(tk.to.executor, 'fake');
    assert.equal(seg.why, 'takeover'); assert.equal(seg.executor, 'fake'); assert.ok(!('handoff' in seg));
    assert.ok(all.indexOf(tk) < all.indexOf(seg), 'the takeover line before the segment');
    assert.equal(t.seg, 2, 'answered in the new segment');
  } finally { await chat.close(); }
});

test("S5 (h) the window on (g)'s thread: one divider with both labels, the reason, nothing to carry, no \"you picked it\"", () => {
  const thread = [{ ts: T0, seg: 1, kind: 'segment', n: 1, executor: 'other', why: 'first' },
    { ts: T0, seg: 1, kind: 'takeover', from: { seg: 1, executor: 'other', model: 'other-model' }, to: { executor: 'claude', model: 'claude-opus-5-5' }, cause: 'signin', by: 'norn' },
    { ts: T0, seg: 2, kind: 'segment', n: 2, executor: 'claude', why: 'takeover' }, { ts: T0, seg: 2, kind: 'owner', text: 'hello' }];
  const evs = homeEvents({ thread });
  assert.equal(evs.filter(e => e.kind === 'takeover').length, 1);
  const html = renderThread(evs, { project: 'p' });
  assert.match(html, /Claude Code took over from other · other cannot run now: its key is not set · nothing to carry/);
  assert.doesNotMatch(html, /you picked it/);
  assert.match(renderThread(homeEvents({ thread: thread.map(l => (l.kind === 'takeover' ? { ...l, cause: 'exe' } : l)) }), { project: 'p' }), /other cannot run now: its program was not found · nothing to carry/);
});

test('S5 (i) server: other picked on a thread under way on claude, then make default: other first in the list, no chat_model, the pick stays, the next message is a takeover by the owner', async () => {
  const f = await serve(true);
  try {
    await send(f, 'hi'); await waitFor(() => turns(f) === 1);
    const before = JSON.parse(fs.readFileSync(f.budgetFile, 'utf8'));
    assert.equal((await f.post('/api/chat/pick', { project: 'kestrel', executor: 'other' })).status, 200);
    const d = await f.post('/api/chat/default', { project: 'kestrel' });
    assert.equal(d.status, 200, JSON.stringify(d.data));
    const b = JSON.parse(fs.readFileSync(f.budgetFile, 'utf8'));
    assert.deepEqual(b.controller_executors, ['other', 'claude']); assert.equal(b.chat_model, before.chat_model, 'chat_model is not written');
    assert.equal((await homeStatus(f)).pick?.executor, 'other', 'the pick that has not taken the seat yet stays');
    await send(f, 'next');
    await waitFor(() => lines(f.pa.state).some(l => l.kind === 'turn' && l.seg === 2), 30000);
    const tk = lines(f.pa.state).find(l => l.kind === 'takeover');
    assert.deepEqual([tk.cause, tk.by, tk.to.executor], ['hand', 'owner', 'other']);
  } finally { await f.done(); }
});

test('S5 (j) server: Claude Code in use and not first: make default puts it first, writes chat_model and chat_effort, the pick is null', async () => {
  const f = await serve(false, { controller_executors: ['other', 'claude'] });
  try {
    const h = await homeStatus(f);
    assert.equal(h.executor, 'claude'); assert.equal(h.first, 'other');
    assert.equal((await f.post('/api/chat/pick', { project: 'kestrel', effort: 'low' })).status, 200);
    const d = await f.post('/api/chat/default', { project: 'kestrel' });
    assert.equal(d.status, 200, JSON.stringify(d.data));
    const b = JSON.parse(fs.readFileSync(f.budgetFile, 'utf8'));
    assert.deepEqual(b.controller_executors, ['claude', 'other']); assert.equal(b.chat_model, 'claude-sonnet-5-5'); assert.equal(b.chat_effort, 'low');
    const h2 = await homeStatus(f);
    assert.equal(h2.pick, null); assert.equal(h2.first, 'claude');
  } finally { await f.done(); }
});

test('S5 (k) server, no member can take the chat: the status has choices, executor null and the reason; a send is a 400 with it; a pick of claude, then the message goes through', async () => {
  const { h, refused, picked, all } = await scenarioK();
  assert.ok(h.choices, 'the picker opens'); assert.equal(h.executor, null); assert.match(h.why, /NORN_TEST_KEY/);
  assert.equal(refused.status, 400); assert.match(JSON.stringify(refused.data), /NORN_TEST_KEY/); assert.match(JSON.stringify(refused.data), /Pick another in the chat window: Claude Code/);
  assert.equal(picked.status, 200, JSON.stringify(picked.data));
  assert.equal(all.find(l => l.kind === 'segment').executor, 'claude'); assert.ok(all.some(l => l.kind === 'turn'));
  assert.ok(!all.some(l => l.kind === 'norn'), 'a picked seat passes no member over');
});

test("S5 (l) the key's value is in no thread line, no norn line and no status of (c), (d) and (k)", async () => {
  const c = await scenarioC(), d = await scenarioD(), k = await scenarioK();
  for (const [n, s] of [['c', c], ['d', d], ['k', k]]) {
    assert.ok(s.file.length > 0 && !s.file.includes(KEY), `${n}: the thread`);
    assert.ok(!JSON.stringify(s.h).includes(KEY) && !JSON.stringify(s.h2 ?? {}).includes(KEY), `${n}: the status`);
  }
  assert.ok(!JSON.stringify(k.refused.data).includes(KEY));
});

// ---------- (m), (n): the picker ----------
const ROWS_PAGE = [{ name: 'claude', label: 'Claude Code', ok: true, models: ['claude-opus-5-5'], model: 'claude-opus-5-5' },
  { name: 'other', label: 'other', ok: false, why: WHY, models: ['other-model'], model: 'other-model' }, { name: 'third', label: 'third', ok: true, models: ['third-model'], model: 'third-model' }];
const PST = { executor: 'claude', first: 'claude', model: 'claude-opus-5-5', effort: 'medium', pick: null, defaults: { model: 'claude-opus-5-5', effort: 'medium' },
  choices: { models: ['claude-opus-5-5'], efforts: ['low', 'medium'], executors: ROWS_PAGE }, raw_shell: 'off', why: null };
const picker = html => html.match(/<details class="hpick"[\s\S]*?<\/details>/)[0];

test('S5 (m) the picker with no seat: the chip reads "no executor", the reason first, both selects; with no choices its words name the model and the effort', () => {
  const why = `No executor of Settings › Controller executors can take the chat now: other: ${WHY}.`;
  const html = picker(chatHead({ ...PST, executor: null, model: null, why }));
  assert.match(html, /<summary[^>]*><i><\/i>no executor<\/summary>/, 'the chip: no model and no effort beside "no executor"');
  assert.ok(html.indexOf('Controller executors can take the chat now') < html.indexOf('pick-executor'), 'the reason above the selects');
  // the real-window trial: "In use:  · medium" and a model select with no option stood here; nothing is in use, and a model is chosen once an executor is
  assert.doesNotMatch(html, /In use:/); assert.doesNotMatch(html, /id="pick-model"/);
  assert.match(html, /<select id="pick-executor"/); assert.match(html, /<select id="pick-effort"/);
  const none = picker(chatHead({ ...PST, choices: null }));
  assert.match(none, /the chat's model or effort in Settings is not valid: see Settings › Controller chat/); assert.doesNotMatch(none, /harness/i);
});

test('S5 (n) the picker: "Make this the default" is greyed only when nothing is picked and the executor in use is the first choice', () => {
  assert.match(picker(chatHead(PST)), /data-act="chat-default" disabled title="this is the first choice in Settings already"/);
  assert.match(picker(chatHead({ ...PST, executor: 'third', model: 'third-model' })), /data-act="chat-default">/);
  assert.match(picker(chatHead({ ...PST, pick: { executor: null, model: null, effort: 'low' } })), /data-act="chat-default">/);
});

// ---------- (o), (p): found by the controller's real-window trial ----------
// (o) is a test of the pure walk, with no dashboard: a fixture closed at once after its first GET can wait for ever on this kind of
// machine (the close kills the Inbox's `git remote get-url` child while it starts and waits for a close event that never comes)
test('S5 (o) the walk (chatWalk): the first member that is a seat and can run; the seats passed over; with no seat the reason in plain words', () => {
  const seats = [{ name: 'claude', label: 'Claude Code', ok: true, exe: 'x' }, { name: 'other', label: 'other', ok: false, why: WHY, cause: 'signin', exe: 'y' }];
  const NONE = 'No executor of Settings › Controller executors can take the chat now: ';
  assert.deepEqual(chatWalk(['claude', 'other'], seats), { seat: seats[0], skipped: [], why: null });
  assert.deepEqual(chatWalk(['nope', 'other', 'claude'], seats), { seat: seats[0], skipped: [{ name: 'other', label: 'other', why: WHY, cause: 'signin' }], why: null }, 'an unknown name is passed over without a word; a seat that cannot run is named (no exe in it)');
  assert.equal(chatWalk(['other'], seats).why, `${NONE}other: ${WHY}.`);
  assert.equal(chatWalk(['nope'], seats).why, `${NONE}nope is not an executor of this chat.`);
  assert.equal(chatWalk(['nope', 'gone'], seats).why, `${NONE}none of nope, gone is an executor of this chat.`);
  assert.equal(chatWalk(['nope', 'other'], seats).why, `${NONE}other: ${WHY}.`, 'a seat that cannot run is the reason, the unknown name beside it is not');
});

test('S5 (p) the browser: with no seat the picker has no model select and no "In use" line; after a pick of Claude Code its model select shows the model (no blank select)', { skip: skipWhy, timeout: 180000 }, async () => {
  const env = { ...process.env }; delete env.NORN_TEST_KEY;
  const f = await fixture({ project: { executors: { other: OTHER } }, budget: { controller_executors: ['other'] }, dash: { env } }); let pg;
  try {
    pg = await openPage([1440, 900]);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: 'floating', open: 'floating' })), true`);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === 'floating'`, 90000), 'Lanes painted with the window open');
    await pg.ev(`document.querySelector('#cwin [data-cwp="more"]').click(), true`);
    assert.ok(await pg.until(`!!document.querySelector('#cwin .cw-chead:not([hidden]) #pick-executor')`, 20000), 'the "..." shows the picker');
    await pg.ev(`document.querySelector('#cwin details.hpick').open = true`);
    const head = () => pg.ev(`({ chip: document.querySelector('#cwin .hpick summary').textContent.trim(), model: (s => s && { v: s.value, i: s.selectedIndex, n: s.options.length })(document.querySelector('#pick-model')),
      ex: [...document.querySelectorAll('#pick-executor option')].map(o => o.value + (o.disabled ? ' off' : '')), inUse: /In use:/.test(document.querySelector('#cwin .hpop').textContent) })`);
    assert.deepEqual(await head(), { chip: 'no executor', model: null, ex: ['claude', 'other off'], inUse: false }, 'no seat: the chip, no model select, no "In use" line');
    await pg.ev(`(s => { s.value = 'claude'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })(document.querySelector('#pick-executor'))`);
    await pg.ev(`document.querySelector('#cwin [data-act=chat-pick]').click(), true`);
    assert.ok(await pg.until(`/Claude Code · /.test(document.querySelector('#cwin .hpick summary').textContent)`, 20000), 'the chip names Claude Code and its model');
    const m = (await head()).model, want = (await f.get('/api/home?project=kestrel')).data.status.model;
    assert.ok(want && m.n > 0 && m.i >= 0 && m.v === want, `the model select shows Claude Code's model, not a blank: ${JSON.stringify(m)} (in use ${want})`);
  } finally { await pg?.close(); await f.done(); }
});

// ---------- S10a: the gates read into the rows (the fixture's own temp state; no gate is written by the read, no probe runs) ----------
const limitEnd = (state, reset) => { const r = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'other', lane: 'x' } });
  record(state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 1, outcome: 'limit', reset, limit_line: 'resets soon' } }); return r.id; };
const rowOf = (h, name) => h.choices.executors.find(c => c.name === name);

test('S10a (l) server: a limit end of a run of other gates its row in Norn\'s words (its reset, no run id); a chat with nothing said goes to the next member; a reset in the past gates nothing', async () => {
  const f = await serve(true, { controller_executors: ['other', 'claude'] });
  try {
    const reset = new Date(Date.now() + 3600000).toISOString(), run = limitEnd(f.pa.state, reset), h = await homeStatus(f), r = rowOf(h, 'other');
    assert.deepEqual([r.ok, r.gated, r.cause, r.until], [true, true, 'limit', reset]);
    assert.match(r.why, /^its usage limit is reached \(resets \d\d:\d\dZ\)$/); assert.ok(!r.why.includes(run));
    assert.equal(h.executor, 'claude');
    limitEnd(f.pa.state, new Date(Date.now() - 3600000).toISOString());
    const h2 = await homeStatus(f);
    assert.equal(rowOf(h2, 'other').gated, undefined); assert.equal(h2.executor, 'other');
  } finally { await f.done(); }
});

test('S10a (m) server: the login gate of other\'s family gates its row with the sign-in command, never the stored line; the read changes no file', async () => {
  const f = await serve(true, { controller_executors: ['other', 'claude'] });
  try {
    markAuthDown(f.pa.state, { harness: harnessOf('other', OTHER), line: 'stored CLI words 401', run: 'RUN-b-1' });
    const before = fs.readFileSync(authFile(f.pa.state), 'utf8'), h = await homeStatus(f), r = rowOf(h, 'other');
    assert.deepEqual([r.ok, r.gated, r.cause], [true, true, 'login']);
    assert.equal(r.why, `it is signed out (sign in with: ${loginCommand('other', OTHER)})`);
    assert.equal(h.executor, 'claude');
    assert.equal(fs.readFileSync(authFile(f.pa.state), 'utf8'), before, 'the read wrote nothing');
  } finally { await f.done(); }
});

// ---------- S10b: the chat's own failed turn marks the seat (seat.json), read into the row ----------
test('S10b (l) server: the fake of other fails its turn with a limit text: the row is gated with mark, the message is answered on claude, the divider names the cause and the reset', async () => {
  const f = await serve(true, { controller_executors: ['other', 'claude'] }), e = Math.floor(Date.now() / 1000) + 3600, until = new Date(e * 1000).toISOString();
  try {
    fs.mkdirSync(path.join(f.pa.state, 'chat'), { recursive: true });
    fs.writeFileSync(path.join(f.pa.state, 'chat', 'fake-fail.json'), JSON.stringify({ 'other-model': { error: `Claude AI usage limit reached|${e}` } }));
    await send(f, 'hello');
    await waitFor(() => lines(f.pa.state).some(l => l.kind === 'turn' && l.seg === 2));
    const h = await homeStatus(f), r = rowOf(h, 'other'), all = lines(f.pa.state);
    assert.deepEqual([r.ok, r.gated, r.mark, r.cause, r.until], [true, true, true, 'limit', until]);
    assert.equal(h.executor, 'claude'); assert.equal(all.findLast(l => l.kind === 'segment').executor, 'claude');
    assert.equal(all.filter(l => l.kind === 'turn' && l.seg === 2).length, 1);
    assert.ok(renderThread(homeEvents({ thread: all }), { project: 'kestrel' }).includes(`other cannot run now: its usage limit is reached, resets ${fmtTime(until)}`));
  } finally { await f.done(); }
});

// ---------- S10c: the way back, end to end (a window open: the 2-s check runs) ----------
test('S10c (l) server: other fails with a limit whose reset is 4 s ahead (2 s raced the first status read): the status shows away (home other); after the reset the 2-s check brings the chat back (the divider, moved return)', async () => {
  const f = await serve(true, { controller_executors: ['other', 'claude'] }), e = Math.floor(Date.now() / 1000) + 4, fail = path.join(f.pa.state, 'chat', 'fake-fail.json'), off = attach(f.pa.state);
  try {
    fs.mkdirSync(path.dirname(fail), { recursive: true });
    fs.writeFileSync(fail, JSON.stringify({ 'other-model': { error: `Claude AI usage limit reached|${e}` } }));
    await send(f, 'hello');
    await waitFor(() => lines(f.pa.state).some(l => l.kind === 'turn' && l.seg === 2)); fs.rmSync(fail);
    const h = await homeStatus(f);
    assert.deepEqual([h.executor, h.away?.home, h.away?.back], ['claude', 'other', undefined]);
    await waitFor(() => lines(f.pa.state).some(l => l.kind === 'segment' && l.n === 3), 20000);
    const h2 = await homeStatus(f), all = lines(f.pa.state);
    assert.deepEqual([h2.executor, h2.moved?.from, h2.moved?.cause], ['other', 'claude', 'return']); assert.ok(h2.away?.back);
    assert.match(renderThread(homeEvents({ thread: all }), { project: 'kestrel' }), /other can run again: it took the chat back from Claude Code · carried over/);
  } finally { off(); await f.done(); }
});
