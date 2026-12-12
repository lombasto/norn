// RM-b-106 S1 (any-controller): the chat seat by capability - the chat's executors are computed (every built-in but fake and every
// typed project executor whose caps.chat is not none and whose adapter speaks chat), each says whether it can take the seat now, and a
// pick may name one. The second executor here is a runner-fake claude-compatible entry: its chat process is engine/bin/fake-chat.mjs.
// No real CLI of any vendor is started (the spawn guard refuses every exe but node).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chatExecutors } from '../engine/lib/harness/index.mjs';
import { createChat, readThread, chatPick, attach, threadFlushed } from '../engine/lib/chat.mjs';
import { record } from '../engine/lib/records.mjs';
import { threadFile } from '../engine/lib/chatact.mjs';
import { sessionsOn } from '../engine/lib/instructions.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const OTHER = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'other-model' };
const EXECUTORS = { other: OTHER, nochat: { type: 'cli', exe: 'nochat-cli' }, oai: { type: 'openai-compatible', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'o-1' } };

test('S1 (a) the choices are computed: a runner-fake entry is one; a built-in with caps.chat none (codex-sol), fake and an entry without chat are not', () => {
  const ch = chatExecutors({ executors: EXECUTORS }), names = ch.map(c => c.name);
  assert.deepEqual(names, ['claude', 'other']);
  assert.deepEqual(ch.find(c => c.name === 'other'), { name: 'other', family: 'fake', style: 'stream', typed: true });
  assert.deepEqual(ch.find(c => c.name === 'claude'), { name: 'claude', family: 'claude', style: 'stream', typed: false });
  assert.deepEqual(chatExecutors().map(c => c.name), ['claude'], 'no project: the built-ins only');
});

// ---------- the hub (engine/lib/chat.mjs): a pick of an executor, the segment, the child env, the count ----------
const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];
const ROWS = [{ name: 'claude', label: 'Claude Code', ok: true, models: MODELS, model: 'claude-opus-5-5', exe: 'claude-never-run' },
  { name: 'other', label: 'other', ok: true, models: ['other-model'], model: 'other-model', exe: process.execPath }];
const CONFIG = () => ({ executor: 'claude', exe: 'claude-never-run', model: 'claude-opus-5-5', effort: 'high', idleMs: 60000,
  choices: { models: MODELS, efforts: ['low', 'medium', 'high'], alias: {}, executors: ROWS } });
const proj = () => { const state = mkTmp('meta-seat-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root, executors: EXECUTORS }; };
const lines = p => readThread(p.state).items, sleep = ms => new Promise(r => setTimeout(r, ms));
const turnEnd = chat => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for the turn')); }, 15000);
  const off = chat.subscribe(l => { if (l.kind === 'turn') { clearTimeout(t); off(); res(l); } });
});
const guarded = spawned => (exe, args, opts) => {   // only node (the fake chat) may start: never a vendor CLI
  if (exe !== process.execPath) throw new Error(`refused to start ${exe}`);
  spawned.push({ exe, args, env: opts.env });
  return spawn(exe, args, { ...opts, windowsHide: true });
};

test('S1 (b)(d)(e) picked, the next message starts a new segment on it (S3: a takeover with nothing to carry; its model, its key in the child env only); a pick back to claude clears its model; the count names it', async () => {
  const p = proj(), spawned = [];
  fs.mkdirSync(path.dirname(threadFile(p.state)), { recursive: true });
  fs.writeFileSync(threadFile(p.state), JSON.stringify({ ts: new Date().toISOString(), seg: 1, kind: 'segment', n: 1, session_id: 'seg-one', executor: 'claude', model: 'claude-opus-5-5', effort: 'high', why: 'first' }) + '\n');
  // CI-48978602342: a slow disk (Windows CI) - the hub hands a line on before its queue writes it, so every thread append lands late here
  const tf = path.resolve(threadFile(p.state)), append = fs.promises.appendFile;
  fs.promises.appendFile = async (file, ...a) => { if (path.resolve(String(file)) === tf) await sleep(50); return append.call(fs.promises, file, ...a); };
  const chat = await createChat({ project: p, config: CONFIG, spawnFn: guarded(spawned), env: { ...process.env, NORN_TEST_KEY: 'k-not-in-any-file' } });
  try {
    assert.throws(() => chat.pick({ executor: 'codex-sol' }), e => e.status === 400 && /codex-sol is not an executor of this chat/.test(e.message));
    let st = chat.pick({ executor: 'other' });
    assert.equal(st.executor, 'other'); assert.equal(st.model, 'other-model', "the executor's own model");
    assert.deepEqual(chatPick(lines(p)), { executor: 'other', model: null, effort: null });
    assert.throws(() => chat.pick({ model: 'claude-sonnet-5-5' }), e => e.status === 400, 'a model of another executor is no model of this one');
    const t = turnEnd(chat); chat.send('hello'); await t;
    const segs = lines(p).filter(l => l.kind === 'segment');
    assert.equal(segs.length, 2); assert.equal(segs[1].executor, 'other'); assert.equal(segs[1].model, 'other-model'); assert.equal(segs[1].why, 'takeover', 'S3: a switch is a takeover');
    assert.deepEqual(lines(p).filter(l => l.kind === 'takeover').map(l => [l.cause, l.by, l.from.executor, l.to.executor, l.handoff ?? null]), [['hand', 'owner', 'claude', 'other', null]], 'no turn before it: nothing carried');
    const start = lines(p).find(l => l.kind === 'start');
    assert.equal(start.executor, 'other'); assert.equal(start.model, 'other-model');
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /^heard hello/);
    assert.equal(spawned.length, 1); const env = spawned[0].env;
    assert.equal(env.ANTHROPIC_BASE_URL, 'http://127.0.0.1:9'); assert.equal(env.ANTHROPIC_AUTH_TOKEN, 'k-not-in-any-file'); assert.equal(env.ANTHROPIC_MODEL, 'other-model');
    assert.ok(!('ANTHROPIC_API_KEY' in env), 'a null value deletes the variable');
    await threadFlushed(p.state);   // the file reads below (the key check, the day's count) wait for the lines the turn queued
    assert.ok(!fs.readFileSync(threadFile(p.state), 'utf8').includes('k-not-in-any-file'), 'the key is never a thread line');
    // (e) the day's count of chat processes names the segment's executor and its family
    const chats = sessionsOn(p.state, p).filter(s => s.kind === 'chat');
    assert.deepEqual(chats, [{ kind: 'chat', family: 'fake', executor: 'other', agent: null, tick: null }]);
    // (d) back to claude: the other's model pick is cleared, unless the same call names a model of claude
    chat.pick({ executor: 'other', model: 'other-model' });
    st = chat.pick({ executor: 'claude' });
    assert.equal(st.executor, 'claude'); assert.equal(st.model, 'claude-opus-5-5');
    assert.deepEqual(chatPick(lines(p)), { executor: 'claude', model: null, effort: null });
    st = chat.pick({ executor: 'other' }); st = chat.pick({ executor: 'claude', model: 'claude-sonnet-5-5' });
    assert.equal(st.model, 'claude-sonnet-5-5');
  } finally { await chat.close(); fs.promises.appendFile = append; }
});

// ---------- the server: the choices on /api/home, a refused pick, the default stays a Settings row ----------
test('S1 (c) server: with its key variable unset the choice is listed ok false, the reason names the variable, a pick of it is a 400', async () => {
  const env = { ...process.env }; delete env.NORN_TEST_KEY;
  const f = await fixture({ project: { executors: { other: OTHER } }, dash: { env } });
  try {
    const h = (await f.get('/api/home?project=kestrel')).data.status;
    const o = h.choices.executors.find(c => c.name === 'other');
    assert.equal(o.ok, false); assert.match(o.why, /NORN_TEST_KEY/); assert.deepEqual(o.models, ['other-model']);
    assert.equal(h.choices.executors.find(c => c.name === 'claude').ok, true);
    const r = await f.post('/api/chat/pick', { project: 'kestrel', executor: 'other' });
    assert.equal(r.status, 400); assert.match(JSON.stringify(r.data), /NORN_TEST_KEY/);
    assert.equal((await f.post('/api/chat/pick', { project: 'kestrel', executor: 3 })).status, 400, 'executor must be a string or null');
  } finally { await f.done(); }
});

test('S1 server: with the key set the pick takes it (status names it, its model); "make default" on it is a 200 (S5: it goes first in the list)', async () => {
  const f = await fixture({ project: { executors: { other: OTHER } }, dash: { env: { ...process.env, NORN_TEST_KEY: 'k' } } });
  try {
    let h = (await f.get('/api/home?project=kestrel')).data.status;
    assert.equal(h.choices.executors.find(c => c.name === 'other').ok, true);
    const r = await f.post('/api/chat/pick', { project: 'kestrel', executor: 'other' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    h = (await f.get('/api/home?project=kestrel')).data.status;
    assert.equal(h.executor, 'other'); assert.equal(h.model, 'other-model'); assert.equal(h.pick.executor, 'other');
    // r2 (d): no status the server sends carries an executor's exe (a machine path): the home status's rows, the pick's answer
    assert.ok(h.choices.executors.length >= 2 && h.choices.executors.every(c => !('exe' in c)), 'the home status: no exe in choices.executors');
    assert.ok((r.data.status.choices?.executors ?? []).every(c => !('exe' in c)), 'the pick answer: no exe');
    assert.ok(!JSON.stringify(r.data).includes(process.execPath.replace(/\\/g, '\\\\')) && !JSON.stringify(h).includes(process.execPath.replace(/\\/g, '\\\\')), 'no exe path anywhere in either');
    const d = await f.post('/api/chat/default', { project: 'kestrel' });
    assert.equal(d.status, 200, JSON.stringify(d.data));
  } finally { await f.done(); }
});

// ---------- round 2: a picked executor that can no longer take the seat (its row turned ok: false after the pick) ----------
test('S1 r2 a picked executor that cannot take the seat: an attach writes no segment / start line and spawns nothing; a wake starts no turn; a send is a 400 with the reason', async () => {
  const p = proj(), spawned = [], why = 'its key variable NORN_TEST_KEY is not set';
  for (const name of ['water']) record(p.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name } });
  record(p.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which ores?', lane: 'water', options: [{ key: 'a', text: 'three' }, { key: 'b', text: 'four' }] } });
  fs.mkdirSync(path.dirname(threadFile(p.state)), { recursive: true });
  const t0 = new Date().toISOString();
  fs.writeFileSync(threadFile(p.state), [{ ts: t0, seg: 1, kind: 'segment', n: 1, session_id: 'seg-one', executor: 'claude', model: 'claude-opus-5-5', effort: 'high', why: 'first' },
    { ts: t0, seg: 1, kind: 'owner', text: 'hello' }, { ts: t0, seg: 1, kind: 'pick', executor: 'other', model: null, effort: null }].map(l => JSON.stringify(l)).join('\n') + '\n');
  const config = () => { const c = CONFIG(); c.choices.executors = ROWS.map(r => (r.name === 'other' ? { ...r, ok: false, why } : r)); return c; };
  const chat = await createChat({ project: p, config, spawnFn: guarded(spawned), env: { ...process.env, NORN_TEST_KEY: 'k' }, wakeMs: 100, joinMs: 50 });
  const before = lines(p).length, off = attach(p.state);
  try {
    await sleep(400);
    assert.deepEqual(lines(p).slice(before).map(l => l.kind), [], '(a) an attach: no segment line, no start line');
    assert.equal(spawned.length, 0, '(a) no process');
    off();
    record(p.state, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'go ahead with four', via: 'dashboard' } });
    await sleep(1500);
    assert.deepEqual(lines(p).slice(before).map(l => l.kind).filter(k => k !== 'event'), [], '(b) a wake: no segment, no start, no turn');
    assert.equal(spawned.length, 0, '(b) no process');
    assert.throws(() => chat.send('hi'), e => e.status === 400 && e.message.includes(why), '(c) a send says why');
  } finally { off(); await chat.close(); }
});

// ---------- round 3 (a real-window trial): the window keeps the open picker's selects across a redraw (cwindow.mjs headPaint). After a
// switch of executor the kept model is no option of the new list: the select showed blank and the next "Use from the next turn" sent '' ----------
test('S1 r3 the browser: after a pick of another executor the model select shows its model, and a second "Use from the next turn" (another effort) is taken', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture({ project: { executors: { other: OTHER } }, dash: { env: { ...process.env, NORN_TEST_KEY: 'k' } } }); let pg;
  try {
    pg = await openPage([1440, 900]);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: 'floating', open: 'floating' })), true`);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === 'floating'`, 90000), 'Lanes painted with the window open');
    await pg.ev(`document.querySelector('#cwin [data-cwp="more"]').click(), true`);
    assert.ok(await pg.until(`!!document.querySelector('#cwin .cw-chead:not([hidden]) #pick-executor')`, 20000), 'the "..." shows the picker with its executor select');
    await pg.ev(`document.querySelector('#cwin details.hpick').open = true`);
    const choose = (id, v) => pg.ev(`(s => { s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })(document.querySelector('#${id}'))`);
    const press = () => pg.ev(`document.querySelector('#cwin [data-act=chat-pick]').click(), true`), chip = re => pg.until(`(t => ${re}.test(t) && t)(document.querySelector('#cwin .hpick summary').textContent)`, 20000);
    await choose('pick-executor', 'other'); await press();
    assert.match(await chip('/other-model/'), /other · other-model/, 'the chip names the picked executor and its model');
    assert.deepEqual(await pg.ev(`(s => [s.value, [...s.options].map(o => o.value)])(document.querySelector('#pick-model'))`), ['other-model', ['other-model']], 'the model select shows the new executor\'s model, not a blank');
    assert.equal(await pg.ev(`document.querySelector('#pick-executor').value`), 'other', 'the executor select keeps the pick');
    await choose('pick-effort', 'high'); await press();
    assert.match(await chip('/high/'), /other · other-model · high/, 'the second pick is taken (the page sent a model the executor has)');
    assert.equal((await f.get('/api/home?project=kestrel')).data.status.pick.effort, 'high');
  } finally { await pg?.close(); await f.done(); }
});
