#!/usr/bin/env node
// META-CONTROLLER C1: the scripted chat CLI for tests and smoke - speaks `claude -p --input-format stream-json --output-format
// stream-json` as recorded in C0 (tests/fixtures/chat): one user line in -> system init (re-emitted EVERY turn, as claude does),
// assistant text + usage, result. Each session's messages live in <cwd>/fake-sessions/<id>.json, so a new process with --resume
// keeps the conversation; --session-id of an existing session is refused (as claude: "already in use").
// The reply: "heard <text> (turn <n>; first: <the session's first message>)". Messages starting "!": scripted behaviour -
// "!crash" exits 3 mid-turn, "!slow <ms>" answers after ms; C5: "!ctx <n>" sets the context size, "!no-handoff" kills the hand-off turn. stdin end = exit 0 (C0 finding 3).
// controller-window L1: with --include-partial-messages it writes claude's stream_event lines (as tests/fixtures/chat/claude-partial.jsonl):
// a thinking block, then the reply in 4 text pieces, each block's whole assistant line before its stop. "!slowtool <ms>": a Read first,
// its result ms later, then the pieces ms apart (a subscriber can join mid-tool and mid-block).
// controller-window L2: an interrupt control request is answered at once (control_response), not queued behind the turn; the running turn
// stops at its next wait and ends with an error result (no whole text line for the cut block); the process stays for the next message.
// controller-window W3: --replay-user-messages echoes a message when it is taken (a slash command is not echoed: claude's own, MEASURED).
// As claude, a message written while a turn runs is taken at that turn's next step (after "!slowtool"'s tool result: echoed, folded into
// the turn, one result for all) or, with no step left, starts the next turn.
// RM-b-106 S2: --turn = the chat style turns - one message as plain text on stdin (to its end), that one turn's lines, exit 0.
// S4: --no-usage = a CLI that reports no tokens: no usage on any line, no total_cost_usd.
// any-controller S10b: <cwd>/fake-fail.json { <model>: { error } | { stderr, code, ms? } } - every turn of that model fails: an error result holding the
// text, or the text on stderr and an exit with code (ms later: a Stop can come first). A file, read at each turn: a scripted message would go to the next seat too.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const argv = process.argv.slice(2), flag = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const sid = flag('--resume') || flag('--session-id'), model = flag('--model') || 'fake';
const store = path.join(process.cwd(), 'fake-sessions'), file = path.join(store, `${sid}.json`);
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
const partial = argv.includes('--include-partial-messages'), replay = argv.includes('--replay-user-messages'), nou = argv.includes('--no-usage');
const used = (u, cost) => nou ? {} : { ...(cost === undefined ? {} : { total_cost_usd: cost }), usage: u };   // S4: --no-usage drops both
const ev = event => { if (partial) out({ type: 'stream_event', event, session_id: sid, parent_tool_use_id: null }); };
// one block: its start, its pieces (gap ms apart), the whole assistant line, its stop - in claude's order
async function block(msg, b, pieces = [], gap = 0) {
  ev({ type: 'content_block_start', index: 0, content_block: b.type === 'text' ? { type: 'text', text: '' } : b.type === 'tool_use' ? { type: 'tool_use', id: b.id, name: b.name, input: {} } : { type: b.type, thinking: '' } });
  for (const p of pieces) { ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } }); if (gap) await wait(gap); }
  out({ ...msg, message: { ...msg.message, content: [b] } });
  ev({ type: 'content_block_stop', index: 0 });
}
const quarters = t => { const q = Math.ceil(t.length / 4); return [0, 1, 2, 3].map(i => t.slice(i * q, (i + 1) * q)).filter(Boolean); };
const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

if (!sid) { process.stderr.write('fake-chat: --session-id or --resume is required\n'); process.exit(2); }
if (flag('--session-id') && load()) { process.stderr.write(`Error: Session ID ${sid} is already in use.\n`); process.exit(1); }
if (flag('--resume') && !load()) { process.stderr.write(`No conversation found with session ID: ${sid}\n`); process.exit(1); }
fs.mkdirSync(store, { recursive: true });
if (!load()) fs.writeFileSync(file, JSON.stringify({ messages: [] }));

// R1: as claude's init, the commands this session can dispatch (a sample of the real 2.1.314 list + one custom command)
const SLASH = ['clear', 'compact', 'context', 'model', 'effort', 'usage', 'norn-ping'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const queue = [];   // the lines not yet taken, in order
let running = false, closed = false;
let cut = false;   // an interrupt came for the running turn
const CUT = Symbol('interrupted');
const wait = async ms => { await sleep(ms); if (cut) throw CUT; };
const asLine = text => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
if (argv.includes('--turn')) { let t = ''; process.stdin.on('data', b => { t += b; }).on('end', () => turn(asLine(t)).then(() => process.exit(0))); }
else readline.createInterface({ input: process.stdin }).on('line', line => {
  let j = null; try { j = JSON.parse(line); } catch { /* not JSON: turn() skips it */ }
  if (j?.type === 'control_request' && j.request?.subtype === 'interrupt') { cut = true; out({ type: 'control_response', response: { subtype: 'success', request_id: j.request_id } }); return; }
  queue.push(line); pump();
})
  .on('close', () => { closed = true; if (!running) process.exit(0); });
async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const line = queue.shift(); cut = false;
    try { await turn(line); } catch (e) { if (e !== CUT) throw e;
      out({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: sid, permission_denials: [], ...used({ input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 }, spent) }); }
  }
  running = false;
  if (closed) process.exit(0);
}
const words = line => { try { return JSON.parse(line).message.content.map(c => c.text ?? '').join(''); } catch { return null; } };   // not a user line (bad JSON, no content): null, and turn() skips it as claude ignores it
const echo = text => { if (replay && !text.startsWith('/')) out({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, session_id: sid, parent_tool_use_id: null, uuid: randomUUID(), isReplay: true }); };

const failOf = () => { try { return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'fake-fail.json'), 'utf8'))[model] ?? null; } catch { return null; /* no file: no failure */ } };
let spent = 0;
async function turn(line) {
  const text = words(line);
  if (text === null) return;
  out({ type: 'system', subtype: 'init', session_id: sid, model, permissionMode: 'default', mcp_servers: [], slash_commands: SLASH });
  echo(text);
  if (text === '!crash') process.exit(3);
  const f = failOf();
  if (f?.stderr !== undefined) { process.stderr.write(f.stderr + '\n'); await sleep(f.ms ?? 0); process.exit(f.code ?? 1); }
  if (f?.error !== undefined) return out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: f.error, session_id: sid, permission_denials: [] });
  const slow = text.match(/^!slow (\d+)$/);
  if (slow) await sleep(Number(slow[1]));
  const s = load();
  // C5: Norn's hand-off turn - a session told "!no-handoff" dies on it; else the hand-off lists its "thread: x" messages
  const handoff = text.startsWith('NORN HAND-OFF');
  if (handoff && s.messages.includes('!no-handoff')) process.exit(3);
  s.messages.push(text);
  const ctx = text.match(/^!ctx (\d+)$/);
  if (ctx) s.ctx = Number(ctx[1]);   // "!ctx N": the context is N tokens from now on (fake usage for the hand-off thresholds)
  fs.writeFileSync(file, JSON.stringify(s));
  const n = s.messages.length, read = s.ctx ? s.ctx - 10 : 1000 * n;
  const threads = s.messages.filter(m => m.startsWith('thread: ')).map(m => '- ' + m.slice(8));
  const reply = handoff ? `## Open threads\n${threads.join('\n') || '- none'}\n## Promises to the owner\n- none\n## Holds\n- none\n## Next step\n- go on`
    : `heard ${text} (turn ${n}; first: ${s.messages[0]})`;
  const usage = { input_tokens: 10, cache_read_input_tokens: read, cache_creation_input_tokens: 0, output_tokens: 5 };
  // as claude: one model call can arrive as several assistant lines (thinking, then text), each repeating the call's usage
  const msg = k => ({ type: 'assistant', session_id: sid, message: { id: `msg-${n}${k}`, model, ...used(usage) } }), tool = text.match(/^!slowtool (\d+)$/), gap = tool ? Number(tool[1]) : 0;
  ev({ type: 'message_start', message: { id: `msg-${n}`, model } });
  await block(msg(''), { type: 'thinking', thinking: '...' });
  if (tool) {
    const id = `toolu_fake_${n}`;
    await block(msg(''), { type: 'tool_use', id, name: 'Read', input: { file_path: 'a.txt' } });
    ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }); ev({ type: 'message_stop' });
    await wait(gap);
    out({ type: 'user', session_id: sid, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: '1\tfake file' }] } });
    // the messages written meanwhile go in at this step, in order (a slash command waits for its own turn)
    for (let i = 0; i < queue.length;) { const t = words(queue[i]); if (t === null || t.startsWith('/')) { i++; continue; } queue.splice(i, 1); echo(t); s.messages.push(t); }
    fs.writeFileSync(file, JSON.stringify(s));
    await wait(gap);
    ev({ type: 'message_start', message: { id: `msg-${n}b`, model } });
  }
  await block(msg(tool ? 'b' : ''), { type: 'text', text: reply }, quarters(reply), gap);
  ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }); ev({ type: 'message_stop' });
  spent = Math.round((spent + 0.001) * 1e6) / 1e6;   // claude's total_cost_usd is the PROCESS's running total (C2 finding)
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sid, permission_denials: [], ...used(usage, spent) });
}
