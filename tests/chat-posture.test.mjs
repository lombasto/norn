// any-controller S7 (RM-b-106, PLAN 2.1 point 4 / 3.4): the posture of the controller chat off Claude. An executor says how its own tools
// are held (caps.chat_tools: prompt | off | none); one Norn cannot hold (none) takes the seat only while Settings › Chat raw shell is on - in
// the seat rows, the walk, a pick, a send and the hub, with one set of words. The claude chat names its built-in tools with ONE --tools
// (an allow list: F6). Every executor here is an entry on the fake runner (engine/bin/fake-chat.mjs); the built-in claude is sent to the
// same fake by the spawn function. No vendor CLI starts.
// reads: engine/lib/chat.mjs, engine/dash/routes/controller.mjs, engine/lib/harness/claude.mjs, engine/lib/chatact.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { capsOf, adapterFor } from '../engine/lib/harness/index.mjs';
import { checkProject } from '../engine/lib/config.mjs';
import { createChat, readThread, toolsWhy, rolePack } from '../engine/lib/chat.mjs';
import { chatReadSettings, chatTools, FILE_RO, WEB, RAW } from '../engine/lib/chatact.mjs';
import { settingsFor } from '../engine/lib/policy.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';
import { homeEvents, renderThread, chatHead } from '../engine/dash/home.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const WORDS = 'Norn can neither turn off nor check its own tools: it takes the chat only while Settings › Chat raw shell is on';
const KEY = 'k-chat-posture-not-in-any-file';
const HELD = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'held-model' };   // the fake's caps: off
const LOOSE = { ...HELD, model: 'loose-model', caps: { chat_tools: 'none' } };
const lines = state => readThread(state).items;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 15000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await sleep(50); } }

test('S7 (m) the cap: prompt for claude and a claude-compatible entry, off for an entry on the fake runner, none for loose, nothing for codex; a bad value is refused', () => {
  assert.equal(capsOf('claude').chat_tools, 'prompt');
  assert.equal(capsOf('glm', { type: 'claude-compatible', base_url: 'https://x.example', api_key_env: 'K', model: 'm' }).chat_tools, 'prompt');
  assert.equal(capsOf('held', HELD).chat_tools, 'off'); assert.equal(capsOf('loose', LOOSE).chat_tools, 'none');
  assert.equal(capsOf('codex-sol').chat_tools, undefined, 'absent: read as none');
  assert.throws(() => checkProject({ schema: 1, name: 'p', title: 'P', root: 'C:/r', executors: { loose: { ...LOOSE, caps: { chat_tools: 'sometimes' } } } }), /must be prompt \| off \| none/);
});

test('S7 (n) the words: none (and absent) at off and at ask, null at on; off and prompt null at every value; S8b: a mark gives the seat words at off and ask, null at on', () => {
  for (const ct of ['none', undefined]) { assert.equal(toolsWhy(ct, 'off'), WORDS); assert.equal(toolsWhy(ct, 'ask'), WORDS); assert.equal(toolsWhy(ct, 'on'), null); }
  for (const ct of ['off', 'prompt']) for (const raw of ['off', 'ask', 'on']) assert.equal(toolsWhy(ct, raw), null, `${ct} ${raw}`);
  const mark = { ts: '2026-12-01T10:00:00.000Z', tool: 'Read' }, seat = 'it called a tool of its own (Read, 2026-12-01) although its entry says its own tools are off: it takes the chat only while Settings › Chat raw shell is on, until its entry in project.json is changed';
  for (const ct of ['off', 'none']) { assert.equal(toolsWhy(ct, 'off', mark), seat); assert.equal(toolsWhy(ct, 'ask', mark), seat); assert.equal(toolsWhy(ct, 'on', mark), null); }
});

// ---------- the hub ----------
const guarded = spawned => (exe, args, opts) => {   // only node (the fake chat) may start: never a vendor CLI
  if (exe !== process.execPath) throw new Error(`refused to start ${exe}`);
  spawned.push({ args });
  return spawn(exe, args, { ...opts, windowsHide: true });
};
const proj = () => { const state = mkTmp('meta-posture-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root, executors: { loose: LOOSE, held: HELD } }; };
const ENV = { ...process.env, NORN_TEST_KEY: KEY };
const next = (chat, pred, ms = 20000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const say = async (chat, text) => { const t = next(chat, l => l.kind === 'turn'); chat.send(text); return t; };

test('S7 (o) the hub, fixed fields: loose with raw shell off or ask is refused before the lease, no process; with on a message is answered on loose', async () => {
  for (const rawShell of ['off', 'ask']) {
    const p = proj(), spawned = [];
    await assert.rejects(createChat({ project: p, executor: 'loose', exe: process.execPath, model: 'loose-model', effort: 'high', rawShell, spawnFn: guarded(spawned), env: ENV }), e => e.message.includes(WORDS));
    assert.ok(!fs.existsSync(path.join(p.state, 'chat', 'chat.lock')), `${rawShell}: no lease`); assert.equal(spawned.length, 0);
  }
  const p = proj(), spawned = [], chat = await createChat({ project: p, executor: 'loose', exe: process.execPath, model: 'loose-model', effort: 'high', rawShell: 'on', spawnFn: guarded(spawned), env: ENV });
  try {
    const t = await say(chat, 'hello');
    assert.equal(lines(p.state).find(l => l.kind === 'segment' && l.n === t.seg).executor, 'loose');
    const held = proj(), c2 = await createChat({ project: held, executor: 'held', exe: process.execPath, model: 'held-model', effort: 'high', rawShell: 'off', spawnFn: guarded([]), env: ENV });
    await c2.close();
  } finally { await chat.close(); }
});

test('S7 (p) the hub, a live config: a turn on loose with raw shell on; the config says off; the next send throws the words, no start line follows', async () => {
  const p = proj(), st = { raw: 'on' }, spawned = [];
  const config = () => ({ list: ['loose'], executor: 'loose', exe: process.execPath, model: 'loose-model', effort: 'high', skipped: [], rawShell: st.raw });
  const chat = await createChat({ project: p, config, spawnFn: guarded(spawned), env: ENV });
  try {
    await say(chat, 'one');
    const before = lines(p.state).length; st.raw = 'off';
    assert.throws(() => chat.send('two'), e => e.message.includes(WORDS));
    assert.deepEqual(lines(p.state).slice(before).filter(l => ['start', 'owner'].includes(l.kind)), []);
    assert.equal(spawned.length, 1);
  } finally { await chat.close(); }
});

// ---------- the server: the seat rows, the walk, a pick ----------
const spawnFn = calls => (exe, args, opts) => {   // claude's command line goes to the fake chat; a runner-fake entry starts node + the fake chat itself
  calls.push({ exe, args });
  if (exe === process.execPath) return spawn(exe, args, { ...opts, windowsHide: true });
  const k = args.includes('--resume') ? '--resume' : '--session-id';
  return spawn(process.execPath, [FAKE_CHAT, k, args[args.indexOf(k) + 1], '--model', args[args.indexOf('--model') + 1]], { ...opts, windowsHide: true });
};
async function served(raw, go) {
  const calls = [], f = await fixture({ project: { executors: { loose: LOOSE } }, budget: { chat_model: 'claude-sonnet-5-5', controller_executors: ['loose', 'claude'], chat_raw_shell: raw },
    dash: { env: ENV, chatSpawnFn: spawnFn(calls), chatIdleMs: 60000 } });
  try { return await go(f, calls); } finally { await f.done(); }
}
const rowOf = async (f, name) => (await f.get('/api/home?project=kestrel')).data.status.choices.executors.find(r => r.name === name);
const sendOk = async (f, text) => { const r = await f.post('/api/chat/send', { project: 'kestrel', text }); assert.equal(r.status, 200, JSON.stringify(r.data)); };
const turned = f => waitFor(() => lines(f.pa.state).some(l => l.kind === 'turn'));

test('S7 (q) the server, list [loose, claude]: off - loose not ok (cause tools), the chat starts on Claude Code with one norn line, a pick of loose is a 400; ask - not ok; on - answered on loose', async () => {
  await served('off', async (f, calls) => {
    const r = await rowOf(f, 'loose');
    assert.deepEqual([r.ok, r.cause, r.why], [false, 'tools', WORDS]);
    await sendOk(f, 'hello'); await turned(f);
    const all = lines(f.pa.state), norn = all.filter(l => l.kind === 'norn');
    assert.equal(all.find(l => l.kind === 'segment').executor, 'claude');
    assert.equal(norn.length, 1); assert.ok(norn[0].text.includes(`loose cannot run now (${WORDS})`), norn[0].text);
    const pick = await f.post('/api/chat/pick', { project: 'kestrel', executor: 'loose' });
    assert.equal(pick.status, 400); assert.ok(JSON.stringify(pick.data).includes(WORDS));
    const cl = calls.find(c => c.exe !== process.execPath), i = cl.args.indexOf('--tools');
    assert.ok(i > 0 && cl.args.indexOf('--tools', i + 1) < 0, 'the hub gives claude ONE --tools');
    assert.deepEqual(cl.args[i + 1].split(',').sort(), [...FILE_RO, ...WEB].sort());
  });
  await served('ask', async f => { const r = await rowOf(f, 'loose'); assert.deepEqual([r.ok, r.cause], [false, 'tools']); });
  await served('on', async f => {
    assert.equal((await rowOf(f, 'loose')).ok, true);
    await sendOk(f, 'hello'); await turned(f);
    assert.equal(lines(f.pa.state).find(l => l.kind === 'segment').executor, 'loose');
  });
});

test('S7 (u) raw shell leaves on under a chat on loose: its live process is asked nothing more - a send is a 400, and a pick of Claude Code takes the chat from a FORCED hand-off, with no hand-off turn', async () => {
  await served('on', async (f, calls) => {
    await sendOk(f, 'thread: old words'); await turned(f);
    const v = (await f.get('/api/settings?project=kestrel')).data.version;
    const set = await f.post('/api/settings', { project: 'kestrel', version: v, changes: { chat_raw_shell: 'off' } });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    const from = lines(f.pa.state).length;
    const no = await f.post('/api/chat/send', { project: 'kestrel', text: 'two' });
    assert.equal(no.status, 400); assert.ok(JSON.stringify(no.data).includes(WORDS));
    const pick = await f.post('/api/chat/pick', { project: 'kestrel', executor: 'claude' });
    assert.equal(pick.status, 200, JSON.stringify(pick.data));
    await sendOk(f, 'go on');
    await waitFor(() => lines(f.pa.state).slice(from).some(l => l.kind === 'turn'));
    const after = lines(f.pa.state).slice(from), done = after.find(l => l.kind === 'handoff' && l.phase === 'done');
    assert.deepEqual(after.filter(l => l.kind === 'handoff').map(l => l.phase), ['done'], 'no hand-off turn goes to loose');   // the process lives (idle 60 s): it was started while raw shell was on
    assert.equal(done.forced, true); assert.match(fs.readFileSync(done.file, 'utf8'), /FORCED: loose cannot answer: Norn can neither turn off nor check its own tools/);
    const tk = after.find(l => l.kind === 'takeover');
    assert.deepEqual([tk.cause, tk.by, tk.from.executor, tk.to.executor], ['hand', 'owner', 'loose', 'claude']);
    assert.deepEqual(after.filter(l => l.kind === 'start').map(l => l.executor), ['claude']);
    assert.equal(calls.filter(c => c.exe === process.execPath).length, 1, 'loose started once, while raw shell was on');
  });
});

test('S7 (r) the window: a takeover by Norn with cause tools says why; the picker greys the seat with the words as its title', () => {
  const T0 = '2026-12-11T10:00:00.000Z', thread = [{ ts: T0, seg: 1, kind: 'segment', n: 1, executor: 'loose', why: 'first' },
    { ts: T0, seg: 1, kind: 'takeover', from: { seg: 1, executor: 'loose', model: 'loose-model' }, to: { executor: 'claude', model: 'claude-opus-5-5' }, cause: 'tools', by: 'norn' },
    { ts: T0, seg: 2, kind: 'segment', n: 2, executor: 'claude', why: 'takeover' }];
  assert.match(renderThread(homeEvents({ thread }), { project: 'p' }), /loose cannot run now: Norn cannot hold its own tools while Chat raw shell is not on/);
  const rows = [{ name: 'claude', label: 'Claude Code', ok: true, models: ['claude-opus-5-5'], model: 'claude-opus-5-5' }, { name: 'loose', label: 'loose', ok: false, why: WORDS, cause: 'tools', models: ['loose-model'], model: 'loose-model' }];
  const html = chatHead({ executor: 'claude', first: 'claude', model: 'claude-opus-5-5', effort: 'high', pick: null, defaults: { model: 'claude-opus-5-5', effort: 'high' },
    choices: { models: ['claude-opus-5-5'], efforts: ['high'], executors: rows }, raw_shell: 'off', why: null });
  assert.ok(html.includes(`<option value="loose" disabled title="${WORDS}">`), 'greyed, the words its title');
});

test('S7 (s) the Settings row chat_raw_shell says when a seat Norn cannot hold may take the chat; the role pack names norn_read and norn_search', () => {
  const row = settingsFor().find(s => s.key === 'chat_raw_shell');
  assert.ok(JSON.stringify(row).includes('An executor whose own tools Norn can neither turn off nor check takes the chat only while this is on.'));
  const pack = rolePack({ name: 'p' }); assert.match(pack, /norn_read/); assert.match(pack, /norn_search/);
});

test('S7 (t) the allow list: one --tools - the read and web tools; with ask or on the shell and edit tools too; a launch profile narrows it; the fake has none', () => {
  const O = { exe: '/x/claude', model: 'm', effort: 'high', session_id: '11111111-2222-4333-8444-555555555555', cwd: '/s/chat', readGuard: chatReadSettings(), mcp: { name: 'norn', command: '/x/node', args: ['/m/norn.mjs'] } };
  const toolsOf = o => { const a = adapterFor('claude').chatCommand({ style: 'stream', ...O, ...o }).args, i = a.indexOf('--tools'); assert.ok(i > 0, 'a --tools'); assert.equal(a.indexOf('--tools', i + 1), -1, 'one --tools'); return a[i + 1].split(',').filter(Boolean).sort(); };
  const all = new Set([...FILE_RO, ...WEB, ...RAW]);
  assert.deepEqual(toolsOf({ rawShell: 'off', tools: chatTools('off') }), [...FILE_RO, ...WEB].sort());
  for (const raw of ['ask', 'on']) { const t = toolsOf({ rawShell: raw, tools: chatTools(raw) }); assert.deepEqual(t, [...FILE_RO, ...WEB, ...RAW].sort(), raw); }
  for (const raw of ['off', 'ask', 'on']) assert.ok(chatTools(raw).every(n => all.has(n)), 'every name from a set of chatact.mjs');
  assert.deepEqual(toolsOf({ rawShell: 'off', tools: chatTools('off'), profile: { name: 'lean', tools: ['Read'] } }), ['Read']);
  assert.throws(() => adapterFor('claude').chatCommand({ style: 'stream', ...O }), /tools/, 'no chat starts without its allow list');
  assert.ok(!adapterFor('fake').chatCommand({ ...O, style: 'stream', tools: chatTools('off') }).args.includes('--tools'));
});
