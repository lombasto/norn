// any-controller S8a (RM-b-106, PLAN 3.5): a cli entry takes the chat seat. Its `chat` block says how its CLI is started for one message
// (new / resume), how its stdout is read (events), and how the role pack (system) and the Norn MCP server (mcp) reach it; the hub serves it
// in the style turns or cold. No vendor CLI starts: the entries are the fake chat (engine/bin/fake-chat.mjs) and a script this test writes.
// (chatProblems in executors.mjs, chatCommand in harness/cli.mjs; the header below is a list of files and nothing else: reads-headers.test.mjs)
// reads: engine/lib/executors.mjs, engine/lib/harness/cli.mjs, engine/lib/chat.mjs, engine/dash/routes/controller.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { adapterFor, capsOf, chatExecutors } from '../engine/lib/harness/index.mjs';
import { checkProject } from '../engine/lib/config.mjs';
import { loadPresets } from '../engine/lib/presets.mjs';
import { createChat, readThread, rolePack, chatMcp, chatCost } from '../engine/lib/chat.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const WORDS = 'Norn can neither turn off nor check its own tools: it takes the chat only while Settings › Chat raw shell is on';
const KEY = 'k-chat-preset-not-in-any-file';
const SCRIPT_DIR = mkTmp('meta-chat-preset-script-'), SCRIPT = path.join(SCRIPT_DIR, 'cli.mjs');
// the stand-in CLI: the files its arguments name read first, then stdin to its end; one got.jsonl line in its working folder (the key's LENGTH,
// never its value); two paragraphs, a three-byte character in two writes, no newline at the end; "fail" = one line and exit 1
fs.writeFileSync(SCRIPT, `import fs from 'node:fs';
const args = process.argv.slice(2), files = {};
for (const a of args) { try { if (fs.statSync(a).isFile()) files[a] = fs.readFileSync(a, 'utf8'); } catch { /* not a file */ } }
let input = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; }).on('end', () => {
  fs.appendFileSync('got.jsonl', JSON.stringify({ args, input, key: (process.env.NORN_TEST_KEY || '').length, files }) + '\\n');
  if (/(^|\\n)fail$/.test(input)) { process.stdout.write('it broke\\n'); process.exit(1); }
  const e = Buffer.from('\\u20ac');
  process.stdout.write('Para one.\\r\\n\\r\\nPara two costs ');
  process.stdout.write(e.subarray(0, 1), () => setTimeout(() => process.stdout.write(Buffer.concat([e.subarray(1), Buffer.from('\\r\\nlast line')])), 30));
});
`);
const ANSWER = 'Para one.\n\nPara two costs \u20ac\nlast line';
const BASE = { type: 'cli', exe: process.execPath, args: [], modes: { run: { access: 'write', args: [] } }, api_key_env: 'NORN_TEST_KEY' };
const FAKE_CLI = { ...BASE, model: 'm-turns', caps: { chat: 'turns' }, chat: { new: [FAKE_CHAT, '--turn', '--session-id', '{session}', '--model', '{model}', '--mcp-config', '{mcp}'],
  resume: [FAKE_CHAT, '--turn', '--resume', '{session}', '--model', '{model}', '--mcp-config', '{mcp}'], events: 'claude-stream-json', system: 'first', mcp: 'flag' } };
const scr = (chat = {}) => ({ ...BASE, model: 'm-cold', caps: { chat: 'cold' }, chat: { new: [SCRIPT, '--mcp', '{mcp_file}', '--pack', 'PACK.md'], events: 'plain', system: { file: 'PACK.md' }, mcp: 'flag', ...chat } });
const COLD = scr(), { chat: _block, ...NOBLOCK } = FAKE_CLI;
const proj0 = { schema: 1, name: 'p', title: 'P', root: 'C:/r' };
const loads = executors => checkProject({ ...proj0, executors });

test('S8a (a) the checks at load: the two entries pass; each refused block with its words; a preset file with a bad block too', () => {
  assert.ok(loads({ mycli: FAKE_CLI, cold: COLD }));
  const fc = FAKE_CLI.chat, at = 'executors\\.x\\.chat';
  const cases = [
    [{ ...FAKE_CLI, chat: 'yes' }, /\$\.executors\.x\.chat must be object/],
    [{ ...FAKE_CLI, chat: { ...fc, style: 'turns' } }, RegExp(`${at}\\.style is not a known key \\(new \\| resume \\| events \\| system \\| mcp\\)`)],
    [NOBLOCK, RegExp(`${at} is required: caps\\.chat is turns \\(how its CLI is started for a message\\)`)],
    [{ ...FAKE_CLI, caps: { chat: 'stream' } }, RegExp(`${at}: caps\\.chat stream is one long-lived process on Claude Code's stream-json; a cli entry holds the chat as turns \\| cold`)],
    [{ ...FAKE_CLI, chat: { ...fc, new: 'go' } }, RegExp(`${at}\\.new must be a list of strings`)],
    [{ ...FAKE_CLI, chat: { ...fc, new: [...fc.new, '{cwd}'] } }, RegExp(`${at}\\.new: unknown placeholder \\{cwd\\}`)],
    [{ ...FAKE_CLI, chat: { ...fc, resume: undefined } }, RegExp(`${at}\\.resume is required: caps\\.chat is turns`)],
    [{ ...FAKE_CLI, chat: { ...fc, resume: ['--mcp-config', '{mcp}'] } }, RegExp(`${at}\\.resume must name \\{session\\}`)],
    [{ ...FAKE_CLI, chat: { ...fc, system: { file: 'P.md' }, new: [...fc.new, '{message}'] } }, RegExp(`${at}: \\{message\\} must be in new and in resume, or in neither \\(neither: the message goes in on stdin\\)`)],
    [{ ...FAKE_CLI, chat: { ...fc, events: 'json' } }, RegExp(`${at}\\.events must be claude-stream-json \\| plain`)],
    [{ ...FAKE_CLI, chat: { ...fc, events: 'plain' } }, RegExp(`${at}\\.events plain prints no session id and no end of a turn: it serves caps\\.chat cold only`)],
    [{ ...FAKE_CLI, chat: { ...fc, system: 'env' } }, RegExp(`${at}\\.system must be flag \\| first \\| \\{ file \\}`)],
    [{ ...FAKE_CLI, chat: { ...fc, system: 'flag' } }, RegExp(`${at}\\.system flag: new must name \\{system\\}`)],
    [scr({ new: [SCRIPT, '{system}', '{mcp_file}'] }), RegExp(`${at}\\.system \\{ file \\}: the args name \\{system\\} too`)],
    [scr({ system: 'first', new: [SCRIPT, '{message}', '{mcp_file}'] }), RegExp(`${at}\\.system first needs the message on stdin: the role pack does not fit a command line`)],
    [{ ...FAKE_CLI, chat: { ...fc, mcp: undefined } }, RegExp(`${at}\\.mcp must be flag \\| \\{ file \\}: the chat acts only through Norn's tools`)],
    [scr({ new: [SCRIPT] }), RegExp(`${at}\\.mcp flag: new and resume must each name \\{mcp\\} or \\{mcp_file\\}`)],
    [scr({ system: { file: '../up.md' } }), RegExp(`${at}\\.system\\.file must be a relative path inside the chat folder`)],
    [scr({ mcp: { file: 'C:/x.json' }, new: [SCRIPT] }), RegExp(`${at}\\.mcp\\.file must be a relative path inside the chat folder`)],
    [scr({ system: { file: 'thread.jsonl' } }), RegExp(`${at}\\.system\\.file thread\\.jsonl is a file Norn keeps in the chat folder`)],
    [scr({ mcp: { file: '.claude/settings.json' }, new: [SCRIPT] }), RegExp(`${at}\\.mcp\\.file \\.claude/settings\\.json is a file Norn keeps in the chat folder`)],
    // the other spellings Windows opens a kept file by (a dot or a space at its end, a stream, a short name), and a path that names a folder
    ...['thread.jsonl.', 'chat.lock ', 'thread.jsonl::$DATA', 'THREAD~1.JSO', 'sub/'].map(file => [scr({ system: { file } }), RegExp(`${at}\\.system\\.file must be a relative path inside the chat folder`)]),
    [scr({ mcp: { file: 'PACK.md' }, new: [SCRIPT] }), RegExp(`${at}\\.mcp\\.file is the file of chat\\.system too`)],
    [scr({ mcp: { file: 'pack.md' }, new: [SCRIPT] }), RegExp(`${at}\\.mcp\\.file is the file of chat\\.system too`)],   // one file where names differ by case only
    [{ ...FAKE_CLI, caps: { chat: 'turns', chat_tools: 'prompt' } }, RegExp(`${at}: caps\\.chat_tools prompt is Claude Code's own \\(its permission prompt and its read hook\\); a cli entry says none`)],
    [{ ...BASE, model: 'm', caps: { chat_tools: 'off' } }, RegExp(`${at}: caps\\.chat_tools off is a claim Norn cannot check yet; a cli entry says none`)],
    [{ type: 'claude-compatible', base_url: 'https://x.example', api_key_env: 'K', model: 'm', chat: fc }, RegExp(`${at} is a key of a cli entry`)],
  ];
  for (const [x, re] of cases) assert.throws(() => loads({ x }), re, String(re));
  assert.ok(loads({ x: { ...FAKE_CLI, caps: { chat: 'none' }, chat: { ...fc, resume: undefined } } }), 'a block with caps.chat none is allowed and unused');
  const qwen = JSON.parse(fs.readFileSync(path.join(path.dirname(FAKE_CHAT), '..', 'presets', 'qwen-code.json'), 'utf8')), d = mkTmp('meta-chat-preset-');
  fs.writeFileSync(path.join(d, 'bad.json'), JSON.stringify({ ...qwen, chat: { ...COLD.chat, system: { file: 'chat.lock' } } }));
  assert.throws(() => loadPresets(d), /preset bad: chat\.system\.file chat\.lock is a file Norn keeps in the chat folder/);
});

const O = { style: 'turns', message: 'hello', exe: process.execPath, model: 'm1', effort: 'high', session_id: 'sid-1', resume: false, system: 'THE PACK\nline 2', cwd: 'C:/st/chat',
  mcp: { name: 'norn', command: 'node', args: ['norn.mjs', 'mcp', '--profile', 'chat'] } };
const cc = (x, o = {}) => adapterFor('cli').chatCommand({ ...O, provider: x, ...o });
const MCP_JSON = JSON.stringify({ mcpServers: { norn: { command: 'node', args: ['norn.mjs', 'mcp', '--profile', 'chat'] } } });
const noHole = c => assert.ok(!c.args.some(a => /\{[a-z_]+\}/.test(a)), `no placeholder left: ${c.args.join(' ')}`);
test('S8a (b) the command, a pure function: new or resume, the placeholders, the message, the pack, the MCP server; the reader', () => {
  const a = cc(FAKE_CLI), b = cc(FAKE_CLI, { resume: true });
  assert.deepEqual(a.args, [FAKE_CHAT, '--turn', '--session-id', 'sid-1', '--model', 'm1', '--mcp-config', MCP_JSON]);
  assert.deepEqual(b.args.slice(0, 4), [FAKE_CHAT, '--turn', '--resume', 'sid-1']);
  assert.equal(a.stdin, 'message'); assert.equal(a.input, 'THE PACK\nline 2\n\nhello', 'first: the pack, an empty line, the message'); assert.equal(b.input, undefined);
  assert.equal(JSON.parse(a.args.at(-1)).mcpServers.norn.command, 'node'); noHole(a); noHole(b);
  const eff = cc(scr({ new: [SCRIPT, '--effort', '{effort}', '{mcp_file}'] }));
  assert.deepEqual(eff.args, [SCRIPT, '--effort', 'high', path.join('C:/st/chat', 'norn-mcp.json')]);
  assert.deepEqual(eff.files, [{ name: 'PACK.md', text: O.system }, { name: 'norn-mcp.json', text: MCP_JSON }]); assert.equal(eff.out, 'plain'); assert.equal(eff.input, undefined);
  const arg = scr({ new: [SCRIPT, '-p', '{message}', '{mcp_file}'] }), m = cc(arg);
  assert.equal(m.stdin, null); assert.equal(m.args[2], 'hello');
  assert.throws(() => cc(arg, { message: 'x'.repeat(8001) }), /8001/);
  const fl = cc(scr({ system: 'flag', new: [SCRIPT, '--sys', '{system}', '{mcp_file}'] }));
  assert.equal(fl.args[2], O.system); assert.deepEqual(fl.files.map(f => f.name), ['norn-mcp.json']);
  const mf = cc(scr({ new: [SCRIPT], mcp: { file: '.cli/settings.json' } }));
  assert.deepEqual(mf.files, [{ name: 'PACK.md', text: O.system }, { name: '.cli/settings.json', text: MCP_JSON }]); noHole(mf);
  assert.throws(() => cc({ ...BASE, model: 'm' }), /no chat block/);
  const ev = adapterFor('cli').chatEvents;
  assert.deepEqual(ev(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } })), []);
  assert.deepEqual(ev(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi there' }] } })), [{ kind: 'text', text: 'hi there' }]);
});

// ---------- the hub ----------
const ROWS = [{ name: 'mycli', label: 'mycli', ok: true, style: 'turns', models: ['m-turns'], model: 'm-turns' }, { name: 'cold', label: 'cold', ok: true, style: 'cold', models: ['m-cold'], model: 'm-cold' }];
const config = (ex, rawShell) => () => ({ executor: ex, exe: process.execPath, model: ex === 'mycli' ? 'm-turns' : 'm-cold', effort: 'high', idleMs: 60000, rawShell,
  context: { no_new_step_k: 90, handoff_k: 110, hard_max_k: 150 }, choices: { models: ['m-turns', 'm-cold'], efforts: ['low', 'high'], alias: {}, executors: ROWS } });
const proj = (cold = COLD) => { const state = mkTmp('meta-chat-preset-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root, executors: { mycli: FAKE_CLI, cold } }; };
const guarded = starts => (exe, args, opts) => { if (exe !== process.execPath) throw new Error(`refused to start ${exe}`); starts.push(args); return spawn(exe, args, { ...opts, windowsHide: true }); };   // never a vendor CLI
const mk = (p, ex, { rawShell = 'on', starts = [] } = {}) => createChat({ project: p, config: config(ex, rawShell), spawnFn: guarded(starts), env: { ...process.env, NORN_TEST_KEY: KEY } });
const next = (chat, pred, ms = 30000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const lines = p => readThread(p.state).items, kinds = (p, k) => lines(p).filter(l => l.kind === k);
const say = async (chat, text) => { const t = next(chat, l => l.kind === 'turn'); chat.send(text); return t; };
const sayIdle = async (chat, text) => { const t = await say(chat, text); await until(() => !chat.status().running && !chat.status().busy, 'the process to end'); return t; };
const got = p => fs.readFileSync(path.join(p.state, 'chat', 'got.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
async function until(fn, what, ms = 30000) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`); await new Promise(r => setTimeout(r, 20)); } }
const packHead = p => rolePack(p).split('\n')[0];

test('S8a (c) turns on the fake chat as a cli entry: three processes in one segment, the pack in front of the first message only, the MCP JSON in every start', async () => {
  const p = proj(), starts = [], chat = await mk(p, 'mycli', { starts });
  try {
    for (const m of ['m1', 'm2', 'm3']) await sayIdle(chat, m);
    assert.deepEqual(kinds(p, 'start').map(s => s.resume), [false, true, true]);
    const sg = kinds(p, 'segment'); assert.equal(sg.length, 1); assert.deepEqual([sg[0].style, sg[0].executor], ['turns', 'mycli']);
    const msgs = JSON.parse(fs.readFileSync(path.join(p.state, 'chat', 'fake-sessions', `${sg[0].session_id}.json`), 'utf8')).messages;
    assert.ok(msgs[0].startsWith(packHead(p)), msgs[0].slice(0, 80)); assert.ok(msgs[0].endsWith('m1'));
    assert.equal(msgs[1], 'm2');
    assert.equal(starts.length, 3); for (const a of starts) assert.ok(a.includes(JSON.stringify({ mcpServers: { norn: { command: chatMcp(p).command, args: chatMcp(p).args } } })));
    assert.match(kinds(p, 'text').at(-1).text, /^heard m3 \(turn 3; first: /);
  } finally { await chat.close(); }
});

test('S8a (d) cold and plain, the pack by file: two processes, each answer ONE text line, no stop, no usage, the file written once, the carry without the pack', async () => {
  const p = proj(), chat = await mk(p, 'cold'), pack = path.join(p.state, 'chat', 'PACK.md');
  try {
    await sayIdle(chat, 'one'); const t1 = fs.statSync(pack).mtimeMs;
    await sayIdle(chat, 'two');
    assert.equal(kinds(p, 'start').length, 2);
    assert.deepEqual(kinds(p, 'text').map(l => l.text), [ANSWER, ANSWER]);
    assert.deepEqual(kinds(p, 'turn').map(l => l.ok), [true, true]); assert.equal(kinds(p, 'stop').length, 0); assert.equal(kinds(p, 'usage').length, 0);
    const c = chatCost(lines(p)); assert.deepEqual([c.turns, c.unreported], [2, 2]);
    const g = got(p);
    assert.equal(g[0].files['PACK.md'], rolePack(p), 'the pack was there before the CLI read stdin');
    assert.equal(fs.statSync(pack).mtimeMs, t1, 'the same text is not written again');
    assert.match(g[1].input, /^NORN COLD CARRY/); assert.ok(!g[1].input.includes(packHead(p)));
  } finally { await chat.close(); }
});

test('S8a (e) cold with system first: every message carries the pack', async () => {
  const p = proj(scr({ system: 'first' })), chat = await mk(p, 'cold');
  try {
    await sayIdle(chat, 'one'); await sayIdle(chat, 'two');
    assert.deepEqual(got(p).map(g => g.input.startsWith(packHead(p))), [true, true]);
  } finally { await chat.close(); }
});

test('S8a (f) the MCP config by file, by {mcp_file}, and the message by argument', async () => {
  const p = proj(scr({ new: [SCRIPT, '{message}'], mcp: { file: '.cli/settings.json' } })), chat = await mk(p, 'cold');
  try {
    await sayIdle(chat, 'hello there');
    const cfg = JSON.parse(fs.readFileSync(path.join(p.state, 'chat', '.cli', 'settings.json'), 'utf8')).mcpServers.norn;
    assert.ok(cfg.args.join(' ').includes('--profile chat'), cfg.args.join(' '));
    const g = got(p)[0]; assert.ok(g.args.some(a => a.endsWith('hello there'))); assert.equal(g.input, '');
  } finally { await chat.close(); }
  const q = proj(), c2 = await mk(q, 'cold');
  try {
    await sayIdle(c2, 'hi');
    const f = path.join(q.state, 'chat', 'norn-mcp.json');
    assert.deepEqual(JSON.parse(got(q)[0].files[f]), { mcpServers: { norn: { command: chatMcp(q).command, args: chatMcp(q).args } } });
  } finally { await c2.close(); }
});

test('S8a (g) a CLI that fails: its line, a failed turn, a stop line; the next message is answered in the same segment', async () => {
  const p = proj(), chat = await mk(p, 'cold');
  try {
    await sayIdle(chat, 'fail');
    assert.deepEqual(kinds(p, 'text').map(l => l.text), ['it broke']);
    assert.equal(kinds(p, 'turn')[0].ok, false);
    assert.deepEqual((({ why, code }) => ({ why, code }))(kinds(p, 'stop')[0]), { why: 'exit', code: 1 });
    await sayIdle(chat, 'again');
    assert.equal(kinds(p, 'text').at(-1).text, ANSWER); assert.equal(kinds(p, 'segment').length, 1);
  } finally { await chat.close(); }
});

test('S8a (h) the posture: both entries are seats; raw shell off or ask refuses the entry before the lease, no process; no chat_tools on either entry', async () => {
  assert.deepEqual(chatExecutors({ executors: { mycli: FAKE_CLI, cold: COLD } }).filter(c => c.typed).map(c => [c.name, c.style]), [['mycli', 'turns'], ['cold', 'cold']]);
  for (const rawShell of ['off', 'ask']) {
    const p = proj(), starts = [];
    await assert.rejects(mk(p, 'mycli', { rawShell, starts }), e => e.message.includes(WORDS));
    assert.ok(!fs.existsSync(path.join(p.state, 'chat', 'chat.lock'))); assert.equal(starts.length, 0);
  }
  assert.equal(capsOf('mycli', FAKE_CLI).chat_tools, undefined); assert.equal(capsOf('cold', COLD).chat_tools, undefined);
});

const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
test('S8a (i) the key: in no file below the state folder, in no argument of any start; the CLI saw it in its environment', async () => {
  const ps = [proj(), proj()], starts = [];
  for (const [i, ex] of [[0, 'mycli'], [1, 'cold']]) { const chat = await mk(ps[i], ex, { starts }); try { await sayIdle(chat, `hi ${ex}`); } finally { await chat.close(); } }
  for (const f of ps.flatMap(p => walk(p.state))) assert.ok(!fs.readFileSync(f, 'utf8').includes(KEY), f);
  assert.equal(starts.length, 2); assert.ok(!starts.flat().some(a => a.includes(KEY)));
  assert.equal(got(ps[1])[0].key, KEY.length);
});

// ---------- the server: the seat rows ----------
const GHOST = { preset: 'qwen-code', exe: 'no-such-cli-of-this-test', model: 'q', caps: { chat: 'turns' },
  chat: { new: ['--mcp-config', '{mcp_file}'], resume: ['--mcp-config', '{mcp_file}', '--resume', '{session}'], events: 'claude-stream-json', system: 'first', mcp: 'flag' } };
async function served(raw, go, env = { ...process.env, NORN_TEST_KEY: KEY }) {
  const f = await fixture({ project: { executors: { mycli: FAKE_CLI, ghost: GHOST } }, budget: { chat_model: 'claude-sonnet-5-5', controller_executors: ['mycli', 'claude'], chat_raw_shell: raw },
    dash: { env, chatSpawnFn: guarded([]), chatIdleMs: 60000 } });
  try { return await go(f); } finally { await f.done(); }
}
const rowOf = async (f, name) => (await f.get('/api/home?project=kestrel')).data.status.choices.executors.find(r => r.name === name);
test('S8a (j) the server: mycli a seat of style turns and answered on; ghost greyed (exe); raw shell off greys mycli; an unset key is named', async () => {
  await served('on', async f => {
    const r = await rowOf(f, 'mycli');
    assert.deepEqual([r.ok, r.style, r.label], [true, 'turns', 'mycli']);
    const g = await rowOf(f, 'ghost'); assert.deepEqual([g.ok, g.cause], [false, 'exe']);
    const s = await f.post('/api/chat/send', { project: 'kestrel', text: 'hello' }); assert.equal(s.status, 200, JSON.stringify(s.data));
    await until(() => readThread(f.pa.state).items.some(l => l.kind === 'turn'), 'the turn');
    const all = readThread(f.pa.state).items;
    assert.equal(all.find(l => l.kind === 'segment').executor, 'mycli'); assert.match(all.find(l => l.kind === 'text').text, /^heard /);
  });
  await served('off', async f => { const r = await rowOf(f, 'mycli'); assert.deepEqual([r.ok, r.cause, r.why], [false, 'tools', WORDS]); });
  const { NORN_TEST_KEY: _, ...bare } = process.env;
  await served('on', async f => { const r = await rowOf(f, 'mycli'); assert.equal(r.ok, false); assert.match(r.why, /NORN_TEST_KEY/); }, bare);
});
