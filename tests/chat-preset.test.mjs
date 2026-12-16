// any-controller S8a (RM-b-106, PLAN 3.5): a cli entry takes the chat seat. Its `chat` block says how its CLI is started for one message
// (new / resume), how its stdout is read (events), and how the role pack (system) and the Norn MCP server (mcp) reach it; the hub serves it
// in the style turns or cold. No vendor CLI starts: the entries are the fake chat (engine/bin/fake-chat.mjs) and a script this test writes.
// S8b: an entry may say its own tools are off (caps.chat_tools off, chat.tools_off); the hub watches the tool calls it prints and marks a breach.
// (chatProblems in executors.mjs, chatCommand in harness/cli.mjs; the header below is a list of files and nothing else: reads-headers.test.mjs)
// reads: engine/lib/executors.mjs, engine/lib/harness/cli.mjs, engine/lib/chat.mjs, engine/dash/routes/controller.mjs
// reads: engine/presets/*.json, tests/fixtures/chat/grok-*.jsonl
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { adapterFor, capsOf, chatExecutors } from '../engine/lib/harness/index.mjs';
import { checkProject } from '../engine/lib/config.mjs';
import { loadPresets, expandPresets } from '../engine/lib/presets.mjs';
import { createChat, readThread, rolePack, chatMcp, chatCost, toolsWhy, breachOf, seatMark, turnRunning } from '../engine/lib/chat.mjs';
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
    [{ ...FAKE_CLI, chat: { ...fc, style: 'turns' } }, RegExp(`${at}\\.style is not a known key \\(new \\| resume \\| events \\| system \\| mcp \\| tools_off\\)`)],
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
  const ev = line => adapterFor('cli').chatEvents(line, { ...BASE, chat: { events: 'claude-stream-json' } });   // the reader by its key: with none, none (S11 (p))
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

// ---------- S8b: the claim of off, the watch, the mark ----------
const TOOLS = path.join(SCRIPT_DIR, 'tools.mjs');
// the S8b stand-in, in Claude Code's stream-json: stdin to its end; an init line; for "tool <name>" (the last line of its input) a tool_use of that
// name, its result and a text, else a text; a result line; exit 0. Its session id is the one its arguments name
fs.writeFileSync(TOOLS, `const a = process.argv.slice(2), sid = a[a.indexOf(a.includes('--resume') ? '--resume' : '--session-id') + 1];
const out = j => process.stdout.write(JSON.stringify({ session_id: sid, ...j }) + '\\n');
let input = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; }).on('end', () => {
  const msg = input.trim().split('\\n').at(-1), tool = /^tool (\\S+)$/.exec(msg)?.[1];
  out({ type: 'system', subtype: 'init', model: 'm-off', mcp_servers: [] });
  if (msg === 'empty') return;
  if (msg.startsWith('end ')) {
    const text = text => out({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
    const result = (id, is_error) => out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content: is_error ? 'Invalid API key' : 'ok' }] } });
    text('Checking.');
    out({ type: 'assistant', message: { content: ['Read', 'List'].map(name => ({ type: 'tool_use', id: name + '1', name, input: {} })) } });
    result('Read1', true);
    if (msg === 'end answer') text('Here is the answer.');
    if (msg === 'end success') result('List1', false);
    if (msg === 'end reported') out({ type: 'result', subtype: 'success', is_error: false });
    if (msg === 'end crash') { process.stderr.write('it broke'); process.exitCode = 3; }
    if (msg === 'end wait') setTimeout(() => {}, 30000);
    return;
  }
  if (tool) {
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: tool, input: {} }] } });
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }] } });
  }
  out({ type: 'assistant', message: { content: [{ type: 'text', text: 'said ' + msg }] } });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'said ' + msg, total_cost_usd: 0 });
});
`);
const OFF = { ...BASE, model: 'm-off', caps: { chat: 'turns', chat_tools: 'off' }, chat: { new: [TOOLS, '{tools_off}', '--session-id', '{session}', '--mcp', '{mcp}'],
  resume: [TOOLS, '{tools_off}', '--resume', '{session}', '--mcp', '{mcp}'], events: 'claude-stream-json', system: 'first', mcp: 'flag', tools_off: ['--no-tools'] } };
const oc = OFF.chat, unplaced = l => l.filter(a => a !== '{tools_off}'), { tools_off: _t, ...NOTOOLS } = oc, NONE_AT = { ...OFF, caps: { chat: 'turns', chat_tools: 'none' } };
const SEAT = /^it called a tool of its own \(Read, \d{4}-\d{2}-\d{2}\) although its entry says its own tools are off: it takes the chat only while Settings › Chat raw shell is on, until its entry in project\.json is changed$/;

test('S8b (l) the checks: off passes with tools_off and {tools_off} in both lists (and with [] and no place); the refusals with their words', () => {
  assert.ok(loads({ offcli: OFF }));
  assert.ok(loads({ offcli: { ...OFF, chat: { ...oc, tools_off: [], new: unplaced(oc.new), resume: unplaced(oc.resume) } } }), '[]: it has no tool of its own');
  assert.ok(loads({ offcli: NONE_AT }), 'tools_off with chat_tools none: allowed and unused');
  const at = 'executors\\.x\\.chat';
  const cases = [
    [{ ...OFF, chat: { ...NOTOOLS, new: unplaced(oc.new), resume: unplaced(oc.resume) } }, RegExp(`${at}: caps\\.chat_tools off needs chat\\.tools_off \\(the args that turn its own tools off; \\[\\] = it has none\\)`)],
    [{ ...COLD, caps: { chat: 'cold', chat_tools: 'off' }, chat: { ...COLD.chat, tools_off: [] } }, RegExp(`${at}: caps\\.chat_tools off needs a reader that shows tool calls \\(events plain shows none\\); say none`)],
    ...['--x', ['--x', 1], ['{model}']].map(t => [{ ...OFF, chat: { ...oc, tools_off: t } }, RegExp(`${at}\\.tools_off must be a list of strings with no placeholder`)]),
    [{ ...OFF, chat: { ...oc, resume: unplaced(oc.resume) } }, RegExp(`${at}\\.tools_off: new and resume must each hold the argument \\{tools_off\\} \\(the place of the args\\)`)],
    [{ ...OFF, chat: { ...oc, new: [...unplaced(oc.new), '--x={tools_off}'] } }, RegExp(`${at}\\.new: \\{tools_off\\} is an argument of its own and needs chat\\.tools_off`)],
    [{ ...OFF, caps: { chat: 'turns' }, chat: NOTOOLS }, RegExp(`${at}\\.resume: \\{tools_off\\} is an argument of its own and needs chat\\.tools_off`)],
    [{ ...OFF, caps: { chat: 'turns', chat_tools: 'prompt' } }, RegExp(`${at}: caps\\.chat_tools prompt is Claude Code's own`)],
  ];
  for (const [x, re] of cases) assert.throws(() => loads({ x }), re, String(re));
});

test('S8b (m) the command: at off the tools_off args stand where {tools_off} is, in new and in resume; at none neither holds them', () => {
  assert.deepEqual(cc(OFF).args.slice(0, 4), [TOOLS, '--no-tools', '--session-id', 'sid-1']);
  assert.deepEqual(cc(OFF, { resume: true }).args.slice(0, 4), [TOOLS, '--no-tools', '--resume', 'sid-1']);
  assert.deepEqual(cc(NONE_AT).args.slice(0, 3), [TOOLS, '--session-id', 'sid-1']);
  assert.deepEqual(cc(NONE_AT, { resume: true }).args.slice(0, 3), [TOOLS, '--resume', 'sid-1']);
  for (const c of [cc(OFF), cc(OFF, { resume: true }), cc(NONE_AT), cc(NONE_AT, { resume: true })]) noHole(c);
});

const OFF_ROW = { name: 'offcli', label: 'offcli', ok: true, style: 'turns', models: ['m-off'], model: 'm-off' };
const offProj = (x = OFF) => ({ ...proj(), executors: { offcli: x } });
const mkOff = (p, { rawShell = 'off', starts = [] } = {}) => createChat({ project: p, spawnFn: guarded(starts), env: { ...process.env, NORN_TEST_KEY: KEY },
  config: () => ({ ...config('offcli', rawShell)(), model: 'm-off', choices: { models: ['m-off'], efforts: ['high'], alias: {}, executors: [OFF_ROW] } }) });
const markFile = p => path.join(p.state, 'chat', 'breach.json'), entryOf = x => JSON.stringify([x.exe, x.chat, x.caps]);
const writeMark = (state, x) => { fs.mkdirSync(path.join(state, 'chat'), { recursive: true }); fs.writeFileSync(path.join(state, 'chat', 'breach.json'), JSON.stringify({ offcli: { ts: '2026-12-01T10:00:00.000Z', tool: 'Read', entry: entryOf(x) } })); };
// the message "tool Read": its turn line, then no process, then the mark on disk
const breach = async (p, chat) => { const t = await say(chat, 'tool Read'); await until(() => !chat.status().running, 'no process'); await until(() => fs.existsSync(markFile(p)), 'the mark file'); return t; };

test('S8b (n) the watch, raw shell off: a tool of its own ends the turn as a breach - one Norn line, no stop, no process; the mark names the executor and the tool', async () => {
  const p = offProj(), starts = [], chat = await mkOff(p, { starts });
  try {
    const t = await breach(p, chat);
    assert.deepEqual([t.ok, t.subtype], [false, 'breach']); assert.equal(kinds(p, 'stop').length, 0); assert.equal(chat.status().running, false);
    assert.ok(starts[0].includes('--no-tools'));
    const n = kinds(p, 'norn'); assert.equal(n.length, 1);
    assert.match(n[0].text, /^offcli called a tool of its own \(Read\) although its entry says its own tools are off\. Norn ended the turn\. .*offcli now takes the chat only while Settings › Chat raw shell is on, until its entry in project\.json is changed\.$/);
    const raw = fs.readFileSync(markFile(p), 'utf8'), m = JSON.parse(raw);
    assert.deepEqual(Object.keys(m), ['offcli']); assert.equal(m.offcli.tool, 'Read'); assert.equal(m.offcli.entry, entryOf(OFF));
    assert.ok(!raw.includes(KEY)); assert.ok(!raw.includes('"env"'));
  } finally { await chat.close(); }
});

test('S8b (o) after it: the next send is refused with the seat words, as toolsWhy gives them; a mark on file refuses createChat before the lease', async () => {
  const p = offProj(), chat = await mkOff(p);
  try {
    await breach(p, chat);
    assert.throws(() => chat.send('again'), e => SEAT.test(e.message));
    assert.match(toolsWhy('off', 'off', breachOf(p, 'offcli')), SEAT);
  } finally { await chat.close(); }
  const q = offProj(), starts = []; writeMark(q.state, OFF);
  await assert.rejects(mkOff(q, { starts }), e => SEAT.test(e.message));
  assert.ok(!fs.existsSync(path.join(q.state, 'chat', 'chat.lock'))); assert.equal(starts.length, 0);
});

test('S8b (p) a Norn tool is no breach: ok, no mark', async () => {
  const p = offProj(), starts = [], chat = await mkOff(p, { starts });
  try {
    assert.equal((await sayIdle(chat, 'tool mcp__norn__norn_boot')).ok, true); assert.ok(starts[0].includes('--no-tools'));
    assert.ok(kinds(p, 'tool').some(l => l.name === 'mcp__norn__norn_boot')); assert.ok(!fs.existsSync(markFile(p))); assert.equal(breachOf(p, 'offcli'), null);
  } finally { await chat.close(); }
});

test('S8b (q) raw shell on: the first tool of its own still marks and ends the turn; the seat answers on; a second call ends ok', async () => {
  const p = offProj(), chat = await mkOff(p, { rawShell: 'on' });
  try {
    assert.equal((await breach(p, chat)).subtype, 'breach');
    assert.equal((await sayIdle(chat, 'hello')).ok, true); assert.equal(kinds(p, 'text').at(-1).text, 'said hello');
    assert.equal((await sayIdle(chat, 'tool Read')).ok, true);
    assert.equal(kinds(p, 'norn').length, 1); assert.equal(kinds(p, 'segment').length, 1);
  } finally { await chat.close(); }
});

test('S8b (r) an entry at none, raw shell on: a tool of its own is no breach', async () => {
  const p = offProj(NONE_AT), starts = [], chat = await mkOff(p, { rawShell: 'on', starts });
  try {
    assert.equal((await sayIdle(chat, 'tool Read')).ok, true); assert.ok(!fs.existsSync(markFile(p)));
    assert.ok(!starts[0].some(a => a === '--no-tools' || a === '{tools_off}'), starts[0].join(' '));
  } finally { await chat.close(); }
});

test('S8b (s) the way back: another tools_off in the same entry is a new claim - no mark, the seat taken with raw shell off', async () => {
  const p = offProj({ ...OFF, chat: { ...oc, tools_off: ['--no-tools', '--none-at-all'] } }); writeMark(p.state, OFF);
  assert.equal(breachOf(p, 'offcli'), null);
  const starts = [], chat = await mkOff(p, { starts });
  try { assert.equal((await sayIdle(chat, 'hi')).ok, true); assert.ok(starts[0].includes('--none-at-all')); } finally { await chat.close(); }
});

async function servedOff(mark, go) {
  const f = await fixture({ project: { executors: { offcli: OFF } }, budget: { chat_model: 'claude-sonnet-5-5', controller_executors: ['offcli', 'claude'], chat_raw_shell: 'off' },
    dash: { env: { ...process.env, NORN_TEST_KEY: KEY }, chatSpawnFn: guarded([]), chatIdleMs: 60000 } });
  try { if (mark) writeMark(f.pa.state, OFF); return await go(f); } finally { await f.done(); }
}
test('S8b (v) the server, raw shell off: an entry at off is a seat with tools off; with its mark it is greyed (tools) with the seat words and no tools key', async () => {
  await servedOff(false, async f => {
    const r = await rowOf(f, 'offcli'); assert.deepEqual([r.ok, r.tools], [true, 'off']);
    assert.ok(!Object.hasOwn(await rowOf(f, 'claude'), 'tools'));
  });
  await servedOff(true, async f => {
    const r = await rowOf(f, 'offcli'); assert.deepEqual([r.ok, r.cause, Object.hasOwn(r, 'tools')], [false, 'tools', false]); assert.match(r.why, SEAT);
  });
});

test('S8b (w) a message that waits while the breach turn runs is not given to the marked seat: no start after the turn, one stop (spawn) with the seat words', async () => {
  const p = offProj(), chat = await mkOff(p);
  try {
    const stop = next(chat, l => l.kind === 'stop');
    chat.send('tool Read'); assert.equal(chat.send('then this').queued, true);
    const s = await stop, ls = lines(p), ti = ls.findIndex(l => l.kind === 'turn');
    assert.equal(s.why, 'spawn'); assert.match(s.err, SEAT);
    assert.equal(ls[ti].subtype, 'breach'); assert.ok(!ls.slice(ti).some(l => l.kind === 'start')); assert.equal(kinds(p, 'stop').length, 1);
  } finally { await chat.close(); }
});

// a tool's name is text the CLI prints (a model can call a tool by any name): it reaches the thread, the mark and the picker only cleaned
test('S8b (x) a tool\'s name is the CLI\'s text: the Norn line, the mark and the seat words carry it cleaned (letters, digits, _ . : / -) and cut at 64', async () => {
  for (const [name, clean] of [['<b>"x"</b>', '?b??x??/b?'], ['R'.repeat(200), 'R'.repeat(64)]]) {
    const p = offProj(), chat = await mkOff(p);
    try {
      const t = await say(chat, `tool ${name}`); await until(() => !chat.status().running, 'no process'); await until(() => fs.existsSync(markFile(p)), 'the mark file');
      assert.equal(t.subtype, 'breach');
      assert.ok(kinds(p, 'norn')[0].text.startsWith(`offcli called a tool of its own (${clean}) although`), kinds(p, 'norn')[0].text.slice(0, 140));
      const raw = fs.readFileSync(markFile(p), 'utf8'); assert.equal(JSON.parse(raw).offcli.tool, clean); assert.ok(!raw.includes('<b>'));
      assert.ok(toolsWhy('off', 'off', breachOf(p, 'offcli')).startsWith(`it called a tool of its own (${clean}, `));
    } finally { await chat.close(); }
  }
  // a mark file is read as it stands (a hand edit): its tool and its day are cleaned where the words are made
  assert.ok(toolsWhy('off', 'off', { ts: '<u>1</u>-and-more', tool: `<i>${'y'.repeat(90)}` }).startsWith(`it called a tool of its own (?i?${'y'.repeat(61)}, ?u?1?/u?-a) although`));
});

test('S8b (y) a breach.json that holds no object (a hand edit) is no mark: one warning names the file, and the next mark is written whole', async () => {
  const p = offProj(), warned = [], on = w => warned.push(String(w.message));
  fs.mkdirSync(path.dirname(markFile(p)), { recursive: true }); fs.writeFileSync(markFile(p), '[]');
  process.on('warning', on);
  try {
    const chat = await mkOff(p);
    try { assert.equal((await say(chat, 'tool Read')).subtype, 'breach'); } finally { await chat.close(); }   // close waits for the mark's write
    assert.equal(JSON.parse(fs.readFileSync(markFile(p), 'utf8')).offcli?.tool, 'Read');
    assert.equal(warned.filter(w => w.includes('breach.json') && /read as no mark/.test(w)).length, 1, warned.join(' | '));
  } finally { process.off('warning', on); }
});

// ---------- any-controller S10b: seat.json, the hub's mark of a seat whose turn failed ----------
test('S10b (k) seat.json is refused as the name of an entry\'s own file (a file Norn keeps in the chat folder)', () => {
  assert.throws(() => loads({ x: scr({ system: { file: 'seat.json' } }) }), /executors\.x\.chat\.system\.file seat\.json is a file Norn keeps in the chat folder/);
  assert.throws(() => loads({ x: scr({ mcp: { file: 'Seat.json' }, new: [SCRIPT] }) }), /executors\.x\.chat\.mcp\.file Seat\.json is a file Norn keeps in the chat folder/);
});

test('S10b (h) a breach ends the turn and marks no seat (Norn cut it: its turn is not read)', async () => {
  const p = offProj(), chat = await mkOff(p);
  try { await breach(p, chat); } finally { await chat.close(); }
  assert.ok(!fs.existsSync(path.join(p.state, 'chat', 'seat.json')));
});

// ---------- any-controller S11: Grok Build through the shipped preset grok (its chat block; the lines its CLI prints: tests/fixtures/chat/grok-*) ----------
const FX = name => path.join(import.meta.dirname, 'fixtures', 'chat', name);
// the stand-in for grok: stdin to its end, then one got-grok.jsonl line (its args, stdin, the block's two files as it found them), then the recorded lines of
// the fixture it is given, their session id replaced by the one of -s / -r (as the CLI prints the id it was given), exit 0
const GSCRIPT = path.join(SCRIPT_DIR, 'grok.mjs');
fs.writeFileSync(GSCRIPT, `import fs from 'node:fs';
const [fx, ...args] = process.argv.slice(2), sid = args[args.findIndex(a => a === '-s' || a === '-r') + 1];
const has = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
let input = ''; process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; }).on('end', () => {
  const switches = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^GROK_(CLAUDE|CURSOR|CODEX)_\\w+_ENABLED$/.test(k)));
  fs.appendFileSync('got-grok.jsonl', JSON.stringify({ args, input, switches, agents: has('AGENTS.md'), mcp: has('.mcp.json') }) + '\\n');
  const rows = fs.readFileSync(fx, 'utf8').trim().split('\\n'), old = JSON.parse(rows[0]).session_id;
  process.stdout.write(rows.map(r => r.split(old).join(sid)).join('\\n') + '\\n');
});
`);
const GROK_ENTRY = expandPresets({ executors: { 'grok-astra': { preset: 'grok', model: 'gpt-6.3-astra' } } }).executors['grok-astra'];
const grokish = fixture => ({ ...BASE, model: 'gk-model', caps: { chat: 'turns', chat_tools: 'none' }, chat: { ...GROK_ENTRY.chat, new: [GSCRIPT, FX(fixture), '-s', '{session}', '-m', '{model}'], resume: [GSCRIPT, FX(fixture), '-r', '{session}', '-m', '{model}'] } });
const OTHER = { type: 'claude-compatible', runner: 'fake', base_url: 'http://127.0.0.1:9', api_key_env: 'NORN_TEST_KEY', model: 'other-model' };
const GK_ROWS = [{ name: 'gk', label: 'gk', ok: true, style: 'turns', models: ['gk-model'], model: 'gk-model', exe: process.execPath }, { name: 'other', label: 'other', ok: true, style: 'stream', models: ['other-model'], model: 'other-model', exe: process.execPath }];
const gkProj = fixture => ({ ...proj(), executors: { gk: grokish(fixture), other: OTHER } });
const mkGk = (p, spawnFn, env = process.env) => createChat({ project: p, spawnFn, env: { ...env, NORN_TEST_KEY: KEY },
  config: () => ({ ...config('gk', 'on')(), model: 'gk-model', choices: { models: ['gk-model', 'other-model'], efforts: ['high'], alias: {}, executors: GK_ROWS } }) });
const gotGrok = p => fs.readFileSync(path.join(p.state, 'chat', 'got-grok.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

for (const preset of ['grok', 'qwen-code']) test(`preset switches: ${preset} chat new and resume`, async () => {
  const p = gkProj('grok-new-plain.jsonl');
  p.executors.gk = expandPresets({ executors: { gk: { preset, ...p.executors.gk } } }).executors.gk;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GROK_.*_ENABLED$/i.test(k)));
  const chat = await mkGk(p, guarded([]), env);
  try {
    await sayIdle(chat, 'one'); await sayIdle(chat, 'two');
    const rows = gotGrok(p), expected = preset === 'grok' ? GROK_ENTRY.switches : {};
    assert.deepEqual(rows.map(r => r.args[0]), ['-s', '-r']);
    assert.deepEqual(rows.map(r => r.switches), [expected, expected]);
  } finally { await chat.close(); }
});

test('S11 (g) a refused MCP call and no result line: the failed tool result in the thread, the turn line at the exit, the next message resumes with -r on the same session', async () => {
  const p = gkProj('grok-mcp-refused.jsonl'), starts = [], chat = await mkGk(p, guarded(starts));
  try {
    const t = await sayIdle(chat, 'call norn_status');
    const tool = kinds(p, 'tool').find(l => l.name === 'mcp__norn__norn_status'), res = kinds(p, 'result').find(l => l.id === tool?.id);
    assert.ok(tool, 'the Norn tool call is in the thread'); assert.deepEqual(tool.input, {});
    assert.equal(res.is_error, true); assert.match(res.text, /^User rejected MCP: norn-norn_status - No one can approve this action/);
    assert.deepEqual([t.ok, t.subtype], [false, 'tool_failed']);
    assert.equal(t.error, `The turn ended without an answer because norn_status failed. Your next message continues in the same session. Tool error: ${res.text}`);
    const ls = lines(p); assert.ok(ls.findIndex(l => l.kind === 'result' && l.id === res.id) < ls.findIndex(l => l.kind === 'turn'), 'the failed result, then the turn');
    assert.equal(kinds(p, 'stop').length, 0, 'a clean exit is no stop');
    await sayIdle(chat, 'again');
    const [a, b] = gotGrok(p), sid = kinds(p, 'segment')[0].session_id;
    assert.deepEqual(a.args.slice(0, 2), ['-s', sid]); assert.deepEqual(b.args.slice(0, 2), ['-r', sid], 'the second process resumes the same session');
    assert.equal(b.input, 'again', 'the message on stdin'); assert.equal(kinds(p, 'segment').length, 1);
    assert.deepEqual(kinds(p, 'start').map(s => s.resume), [false, true]);
  } finally { await chat.close(); }
});

test('S13 turns: an answer or a later success clears the error; a reported turn, empty exit, crash and interrupt keep their endings', async () => {
  const p = offProj(NONE_AT), chat = await mkOff(p, { rawShell: 'on' });
  try {
    for (const [msg, ok, subtype, error] of [['end answer', true, null], ['end success', true, null], ['end reported', true, 'success'],
      ['empty', true, null], ['end crash', false, null, 'it broke']]) {
      const t = await sayIdle(chat, msg);
      assert.deepEqual([t.ok, t.subtype, t.error], [ok, subtype, error], msg);
    }
    const result = next(chat, l => l.kind === 'result'), turn = say(chat, 'end wait');
    await result; assert.equal(chat.interrupt(), true); assert.equal((await turn).subtype, 'interrupted');
  } finally { await chat.close(); }
});

test('S13 a failed tool marks no seat and moves nothing; a later failed start still finds the unanswered message', async () => {
  const p = gkProj('grok-mcp-refused.jsonl'), starts = [];
  const chat = await createChat({ project: p, env: { ...process.env, NORN_TEST_KEY: KEY },
    spawnFn(exe, args, opts) { if (starts.length && args.includes(GSCRIPT)) throw new Error('could not start'); return guarded(starts)(exe, args, opts); },
    config() {
      const mark = seatMark(p, 'gk'), [a, b] = GK_ROWS, seat = mark ? b : a;
      return { ...config(seat.name, 'on')(), list: ['gk', 'other'], model: seat.model,
        choices: { models: seat.models, efforts: ['high'], alias: {}, executors: [mark ? { ...a, gated: true, mark: true, cause: mark.cause, why: 'marked' } : a, b] } };
    } });
  try {
    await sayIdle(chat, 'first question');
    assert.equal(seatMark(p, 'gk'), null); assert.equal(chat.status().executor, 'gk'); assert.equal(kinds(p, 'takeover').length, 0);
    assert.equal(turnRunning(lines(p)), false, 'unanswered, not still running');
    const reply = next(chat, l => l.kind === 'text' && l.seg === 2);
    chat.send('second question');
    assert.match((await reply).text, /first question \(turn 1;/, 'only the later start failure moves the chat; the first question still comes first');
  } finally { await chat.close(); }
});

test('S13 turns on another reader: a failed result names its own call, even with another tool open and text before the error', async () => {
  const p = offProj(NONE_AT), chat = await mkOff(p, { rawShell: 'on' });
  try {
    const t = await sayIdle(chat, 'end error');
    assert.equal(t.subtype, 'tool_failed'); assert.match(t.error, /Read failed\..*Invalid API key/); assert.equal(seatMark(p, 'offcli'), null);
  } finally { await chat.close(); }
});

test('S11 (h) the preset\'s block through chatCommand: new and resume with every placeholder filled, the message on stdin, the pack and the MCP JSON as files', () => {
  const o = { model: 'gpt-6.3-astra', effort: 'high' }, a = cc(GROK_ENTRY, o), b = cc(GROK_ENTRY, { ...o, resume: true });
  const tail = ['--output-format', 'stream-json', '--include-partial-messages', '-m', 'gpt-6.3-astra', '--reasoning-effort', 'high', '--permission-mode', 'dontAsk', '--allow', 'mcp__norn__*', '--no-subagents', '--disable-web-search', '--no-memory'];
  assert.deepEqual(a.args, ['--trust', '-p', '-s', 'sid-1', ...tail]); assert.deepEqual(b.args, ['--trust', '-p', '-r', 'sid-1', ...tail]);
  for (const c of [a, b]) {
    noHole(c); assert.equal(c.stdin, 'message'); assert.equal(c.input, undefined, 'the message alone on stdin: the pack is a file'); assert.equal(c.out, undefined);
    assert.deepEqual(c.files, [{ name: 'AGENTS.md', text: O.system }, { name: '.mcp.json', text: MCP_JSON }]);
  }
  assert.deepEqual(GROK_ENTRY.caps.chat_tools, 'none'); assert.equal(GROK_ENTRY.chat.tools_off, undefined);
  assert.ok(loads({ 'grok-astra': { preset: 'grok', model: 'gpt-6.3-astra' } }), 'a project entry on the preset passes the checks at load');
});

test('S11 (i) the files of a cli block leave the chat folder when another executor takes the seat, before its process starts; back on the block they are written again', async () => {
  // the Claude seat's chat runs in the same folder: it reads MCP servers only from --mcp-config (--strict-mcp-config), but whether Claude Code
  // reads an AGENTS.md there is not something Norn can show (ctxsetup.mjs: it loads one beside an excluded CLAUDE.md), so the hub removes them
  const cl = adapterFor('claude').chatCommand({ style: 'stream', exe: 'claude', model: 'm', effort: 'high', session_id: 's', cwd: 'C:/st/chat', mcp: O.mcp, system: 'P', readGuard: { hooks: { PreToolUse: [] } }, tools: [] });
  assert.ok(cl.args.includes('--strict-mcp-config'), "Claude Code's chat: MCP servers from --mcp-config alone");
  const p = gkProj('grok-new-plain.jsonl'), seen = [], dir = path.join(p.state, 'chat');
  const spawnFn = (exe, args, opts) => { seen.push({ fake: args.includes(FAKE_CHAT), agents: fs.existsSync(path.join(dir, 'AGENTS.md')), mcp: fs.existsSync(path.join(dir, '.mcp.json')) }); return guarded([])(exe, args, opts); };
  const chat = await mkGk(p, spawnFn);
  try {
    await sayIdle(chat, 'one');
    assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), rolePack(p)); assert.ok(fs.existsSync(path.join(dir, '.mcp.json')));
    chat.pick({ executor: 'other' });
    chat.send('two');
    await until(() => kinds(p, 'turn').some(l => l.seg === 2), 'the other seat to answer');
    const at = seen.find(s => s.fake);
    assert.deepEqual(at, { fake: true, agents: false, mcp: false }, 'the other seat\'s process found neither file');
    assert.ok(!fs.existsSync(path.join(dir, 'AGENTS.md')) && !fs.existsSync(path.join(dir, '.mcp.json')));
    chat.pick({ executor: 'gk' });
    chat.send('three');
    await until(() => gotGrok(p).some(g => g.input.endsWith('three')), 'the block\'s CLI to take the message');
    const last = gotGrok(p).find(g => g.input.endsWith('three'));
    assert.equal(last.agents, rolePack(p), 'back on the block: the pack is there again before its CLI reads stdin');
    assert.deepEqual(JSON.parse(last.mcp), { mcpServers: { norn: { command: chatMcp(p).command, args: chatMcp(p).args } } });
  } finally { await chat.close(); }
});

// any-controller S11 r2: the hub keeps one memory per chat process and hands it to the reader with each line - the Grok reader counts the turn's model calls in it
test('S11 (o) the hub passes the memory: a block on grok-stream-json whose CLI prints grok-mcp-allowed - the turn\'s usage line reads 23,258 (3 model calls), not the sum', async () => {
  const p = gkProj('grok-mcp-allowed.jsonl'), chat = await mkGk(p, guarded([]));
  try {
    await sayIdle(chat, 'call norn_status');
    assert.deepEqual(kinds(p, 'usage').filter(l => !l.est).map(l => l.ctx), [23258]);
  } finally { await chat.close(); }
});
