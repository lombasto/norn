// META-CONTROLLER C0 (SPEC sec. 8): the streams recorded on the real login (tests/fixtures/chat, see its README) replay
// through the adapters' chatEvents parser into Norn's normalised chat events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adapterFor } from '../engine/lib/harness/index.mjs';
import { LIVE } from '../engine/lib/harness/common.mjs';
import { expandPresets } from '../engine/lib/presets.mjs';

const fx = name => fs.readFileSync(new URL(`./fixtures/chat/${name}`, import.meta.url), 'utf8');
const replay = (family, name) => fx(name).split('\n').flatMap(l => adapterFor(family).chatEvents(l));
const kinds = (evs, k) => evs.filter(e => e.kind === k);

test('chatEvents claude: one long-lived stream-json process, 3 turns, one session, the chat MCP connected', () => {
  const evs = replay('claude', 'claude-stream.jsonl');
  const sessions = kinds(evs, 'session');
  assert.equal(new Set(sessions.map(s => s.session_id)).size, 1);
  assert.deepEqual(sessions[0].mcp, [{ name: 'norn', status: 'connected' }]);
  assert.equal(sessions[0].permission_mode, 'default');
  const turns = kinds(evs, 'turn');
  assert.equal(turns.length, 3);
  assert.ok(turns.every(t => t.ok && t.session_id === sessions[0].session_id && t.cost_usd > 0));
  assert.deepEqual(kinds(evs, 'text').map(t => t.text).filter(t => t === 'OK' || t === '3'), ['OK', '3']);
  assert.ok(kinds(evs, 'usage').every(u => u.ctx > 0) && kinds(evs, 'usage').length > 0);
});

test('chatEvents claude: the MCP tool call, its result and the permission decision of the prompt tool', () => {
  const evs = replay('claude', 'claude-stream.jsonl');
  const call = kinds(evs, 'tool').find(t => t.name === 'mcp__norn__norn_status');
  assert.ok(call, 'tool call mcp__norn__norn_status');
  const res = kinds(evs, 'result').find(r => r.id === call.id);
  assert.equal(res.is_error, false);
  assert.match(res.text, /STATUS\.md/);
  assert.deepEqual(res.permission, { decision: 'accept', source: 'user_temporary' });
  // the --permission-prompt-tool side: the stub norn_approve was called for exactly that tool use
  const asked = fx('claude-approvals.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l));
  assert.deepEqual(asked.map(a => [a.args.tool_name, a.args.tool_use_id, a.verdict.behavior]), [['mcp__norn__norn_status', call.id, 'allow']]);
});

test('chatEvents claude: a killed session resumed by id keeps the conversation', () => {
  const first = kinds(replay('claude', 'claude-stream.jsonl'), 'session')[0].session_id;
  const evs = replay('claude', 'claude-resume.jsonl');
  assert.ok(kinds(evs, 'session').every(s => s.session_id === first));
  assert.deepEqual(kinds(evs, 'text').map(t => t.text), ['PLUM-7342']);
  assert.deepEqual(kinds(evs, 'turn').map(t => [t.ok, t.session_id]), [[true, first]]);
});

test('chatEvents codex: exec --json refused for quota = a session and a failed turn with the reason', () => {
  const evs = replay('codex', 'codex-exec-quota.jsonl');
  assert.deepEqual(kinds(evs, 'session').map(s => s.session_id), ['01a1d420-966c-7de2-9272-3403684f5b19']);
  const turns = kinds(evs, 'turn');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].ok, false);
  assert.match(turns[0].error, /usage limit/);
  assert.equal(kinds(evs, 'text').length, 0);
});

// controller-window L1: the same CLI with --include-partial-messages (claude-partial.jsonl: a short reply, then a Read and a reply)
test('chatEvents claude L1: the partial-message lines are live events - the pieces join to the whole block, a tool starts before its whole line', () => {
  const evs = replay('claude', 'claude-partial.jsonl'), t1 = evs.slice(0, evs.findIndex(e => e.kind === 'turn'));
  const pieces = kinds(t1, 'piece');
  assert.ok(pieces.length > 1, 'the first reply came in pieces');
  assert.equal(pieces.map(p => p.text).join(''), kinds(t1, 'text')[0].text, 'the pieces joined = the whole block');
  assert.ok(t1.findIndex(e => e.kind === 'piece') < t1.findIndex(e => e.kind === 'text'));
  const start = kinds(evs, 'tool_start')[0], tool = kinds(evs, 'tool')[0];
  assert.deepEqual(start, { kind: 'tool_start', id: tool.id, name: 'Read' });
  assert.ok(evs.indexOf(start) < evs.indexOf(tool));
  assert.equal(kinds(evs, 'turn').length, 2); assert.equal(kinds(evs, 'text').length, 2, 'one text event per whole block, as before');
  const thread = ['session', 'text', 'tool', 'result', 'usage', 'turn', 'rate'];
  assert.deepEqual([...new Set(evs.map(e => e.kind).filter(k => !thread.includes(k)))].filter(k => !LIVE.includes(k)), [], "every other kind is one of the contract's live kinds");
});

test('chatEvents L1: thinking on at its block start and off at its whole block; a subagent piece is none; streams without partial lines have no pieces', () => {
  const c = adapterFor('claude'), se = (event, ptu = null) => JSON.stringify({ type: 'stream_event', parent_tool_use_id: ptu, event });
  assert.deepEqual(c.chatEvents(se({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } })), [{ kind: 'thinking', on: true }]);
  assert.deepEqual(c.chatEvents(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'x' }] } })), [{ kind: 'thinking', on: false }]);
  assert.deepEqual(c.chatEvents(se({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x' } }, 'toolu_1')), [], "a subagent's piece");
  assert.deepEqual(c.chatEvents(se({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{' } })), [], "a tool's input piece");
  for (const [f, n] of [['claude', 'claude-stream.jsonl'], ['claude', 'claude-resume.jsonl'], ['codex', 'codex-exec-quota.jsonl']])
    assert.deepEqual(replay(f, n).filter(e => e.kind === 'piece' || e.kind === 'tool_start'), [], n);
});

// any-controller S11: Grok Build's stream-json (tests/fixtures/chat/grok-*, see its README), read by the cli family's chatEvents with the entry
// whose chat block says events grok-stream-json - the shipped preset grok, listed as a project entry. The key picks the reader, never a line's shape
const GROK = expandPresets({ executors: { 'grok-astra': { preset: 'grok', model: 'gpt-6.3-astra' } } }).executors['grok-astra'];
const AS_CLAUDE = { ...GROK, chat: { ...GROK.chat, events: 'claude-stream-json' } };
// one memory for the lines of one recorded process (the hub keeps one per chat process: chat.mjs line)
const grok = (name, entry = GROK, mem = {}) => fx(name).split('\n').flatMap(l => adapterFor('cli').chatEvents(l, entry, mem));
const sumOf = (name) => { const u = JSON.parse(fx(name).trim().split('\n').at(-1)).usage; return u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens; };

test('S11 (a) grok-new-plain: the session (its id, its model), one text, a turn ok, the context reading from the camelCase usage', () => {
  const evs = grok('grok-new-plain.jsonl');
  assert.deepEqual(kinds(evs, 'session'), [{ kind: 'session', session_id: 'fa2150c4-15f6-467d-ae13-fadab37ad3b6', model: 'gpt-6.3-astra', permission_mode: null, mcp: [] }]);
  assert.deepEqual(kinds(evs, 'text'), [{ kind: 'text', text: 'ready' }]);
  assert.deepEqual(kinds(evs, 'turn'), [{ kind: 'turn', ok: true, subtype: 'success', session_id: 'fa2150c4-15f6-467d-ae13-fadab37ad3b6' }]);
  assert.deepEqual(kinds(evs, 'usage'), [{ kind: 'usage', ctx: 3 + 0 + 13252 }]); assert.equal(sumOf('grok-new-plain.jsonl'), 13255);
  assert.ok(evs.findIndex(e => e.kind === 'usage') < evs.findIndex(e => e.kind === 'turn'), 'the reading before the turn: the hub reads it as the turn\'s own');
  assert.deepEqual(evs.map(e => e.kind), ['session', 'text', 'usage', 'turn'], 'the echoed message is no event');
});

test('S11 (b) grok-resume-partial: the pieces are live pieces in order, joined they are the one text; the session is the resumed one', () => {
  const evs = grok('grok-resume-partial.jsonl'), pieces = kinds(evs, 'piece'), texts = kinds(evs, 'text');
  assert.equal(pieces.length, 20);
  assert.deepEqual(pieces.slice(0, 3).map(p => p.text), ['I', ' called', ' the']);
  assert.equal(texts.length, 1);
  assert.equal(pieces.map(p => p.text).join(''), texts[0].text);
  assert.ok(evs.indexOf(pieces.at(-1)) < evs.indexOf(texts[0]));
  const first = kinds(grok('grok-mcp-allowed.jsonl'), 'session')[0].session_id;
  assert.deepEqual(kinds(evs, 'session').map(s => s.session_id), [first]);
  assert.deepEqual(kinds(evs, 'turn').map(t => [t.ok, t.session_id]), [[true, first]]);
});

test('S11 (c) grok-mcp-allowed: search_tool is a tool of its own; use_tool is the Norn tool with its input; each result by its id; then text, turn', () => {
  const evs = grok('grok-mcp-allowed.jsonl'), tools = kinds(evs, 'tool');
  assert.equal(tools.length, 2);
  const [search, use] = tools;
  assert.equal(search.name, 'search_tool'); assert.equal(search.own, true); assert.deepEqual(search.input, { query: 'norn__norn_status' });
  assert.equal(use.name, 'mcp__norn__norn_status'); assert.deepEqual(use.input, {}); assert.ok(!('own' in use), 'a Norn tool is no tool of its own');
  assert.match(use.id, /^call_985f0f72f1b043c79fb5b078315322b2\nfc_/, 'the id is the call_id, its line break kept');
  for (const t of tools) assert.deepEqual(kinds(evs, 'tool_start').filter(s => s.id === t.id).map(s => [s.name, evs.indexOf(s) < evs.indexOf(t)]), [[t.name, true]], `${t.name}: its live start first`);
  const res = id => kinds(evs, 'result').filter(r => r.id === id);
  assert.equal(res(search.id).length, 1); assert.equal(res(search.id)[0].is_error, false); assert.match(res(search.id)[0].text, /"tool_name": "norn_status"/);
  assert.equal(res(use.id).length, 1); assert.equal(res(use.id)[0].is_error, false);
  assert.match(res(use.id)[0].text, /^# META STATUS 2026-12-16T03:06Z/); assert.match(res(use.id)[0].text, /RATE_OK=1/);
  assert.deepEqual(evs.map(e => e.kind).slice(-3), ['text', 'usage', 'turn']);
  assert.equal(kinds(evs, 'text')[0].text, 'The `norn_status` call succeeded.');
});

test('S11 (d) grok-mcp-refused: the use_tool result is an error with the refusal\'s words; the CLI printed no result line, so no turn', () => {
  const evs = grok('grok-mcp-refused.jsonl'), use = kinds(evs, 'tool').find(t => t.name === 'mcp__norn__norn_status');
  const r = kinds(evs, 'result').find(x => x.id === use.id);
  assert.equal(r.is_error, true);
  assert.equal(r.text, 'User rejected MCP: norn-norn_status - No one can approve this action in a non-interactive session, so it was not run. Do not retry it.');
  assert.deepEqual(kinds(evs, 'turn'), []); assert.deepEqual(kinds(evs, 'text'), []);
});

test('S11 (e) a line that is not JSON, a tool_call whose arguments are not JSON, an unknown type: no event, no throw', () => {
  const ev = l => adapterFor('cli').chatEvents(l, GROK), call = sub => JSON.stringify({ type: 'tool_call', subtype: sub, call_id: 'c1', tool_call: { function: { name: 'use_tool', arguments: '{"tool_name":', ...(sub === 'completed' ? { result: { success: {} } } : {}) } } });
  for (const l of ['not json {', '', '42', 'null', call('started'), call('completed'), JSON.stringify({ type: 'telemetry', x: 1 }), JSON.stringify({ type: 'tool_call', subtype: 'started', call_id: 'c2' })])
    assert.deepEqual(ev(l), [], l);
  assert.deepEqual(ev(call('started').replace('"{\\"tool_name\\":"', '"{\\"query\\":\\"x\\"}"')).map(e => e.kind), ['tool_start', 'tool'], 'the same line with JSON arguments is a call');
});

test('S11 (f) the key picks the reader: the grok lines read as claude-stream-json are not these events; a Claude stream through a claude-stream-json cli entry reads as before', () => {
  for (const n of ['grok-new-plain.jsonl', 'grok-resume-partial.jsonl', 'grok-mcp-allowed.jsonl']) {
    const evs = grok(n, AS_CLAUDE);
    assert.deepEqual([kinds(evs, 'piece'), kinds(evs, 'tool'), kinds(evs, 'result'), kinds(evs, 'usage')].map(k => k.length), [0, 0, 0, 0], n);
  }
  assert.equal(kinds(grok('grok-resume-partial.jsonl', AS_CLAUDE), 'text').length, 21, "read as Claude Code's, every piece is a whole text");
  const cliEntry = { type: 'cli', chat: { events: 'claude-stream-json' } };
  for (const n of ['claude-stream.jsonl', 'claude-partial.jsonl']) {
    const via = fx(n).split('\n').flatMap(l => adapterFor('cli').chatEvents(l, cliEntry)), own = replay('claude', n).filter(e => e.kind !== 'rate');
    assert.deepEqual(via.map(({ own: _, ...e }) => e), own, `${n}: the same events, without the rate ones`);
  }
});

// any-controller S11 r2: the context reading of a turn that calls tools. A result line sums its turn's model calls, and each call reads the whole context
// from the cache again: the reading is round(cache read / calls) + cache write + input, calls = the steps that asked for tools + 1, counted from the
// stream (grokchat.mjs). grok-two-calls-one-step, grok-two-calls-serial, grok-plain-after: one session, turns 1-3; grok-usage-after.json: `grok usage` of it
const USAGE = JSON.parse(fx('grok-usage-after.json')), TURNS = ['grok-two-calls-one-step.jsonl', 'grok-two-calls-serial.jsonl', 'grok-plain-after.jsonl'];
const usageOf = name => JSON.parse(fx(name).trim().split('\n').at(-1)).usage;
const ctxs = (name, mem) => kinds(grok(name, GROK, mem), 'usage').map(u => u.ctx);

test('S11 (k) grok-two-calls-one-step through one memory: the events in order, the reading 30,470', () => {
  const evs = grok('grok-two-calls-one-step.jsonl'), named = evs.map(e => (e.kind === 'tool' || e.kind === 'tool_start' ? `${e.kind}:${e.name}` : e.kind));
  const search = ['tool_start:search_tool', 'tool:search_tool', 'result'];
  assert.deepEqual(named, ['session', ...search, ...search, ...search, 'tool_start:mcp__norn__norn_status', 'tool:mcp__norn__norn_status', 'tool_start:mcp__norn__norn_inbox', 'tool:mcp__norn__norn_inbox', 'result', 'result', 'piece', 'text', 'usage', 'turn']);
  const [st, inb] = kinds(evs, 'tool').slice(3), [r1, r2] = kinds(evs, 'result').slice(3);
  assert.deepEqual([r1.id, r2.id], [st.id, inb.id], 'each Norn tool its own result');
  assert.equal(kinds(evs, 'text')[0].text, 'done'); assert.equal(kinds(evs, 'turn')[0].ok, true);
  assert.deepEqual(kinds(evs, 'usage'), [{ kind: 'usage', ctx: 30470 }], 'no est mark, no other field');
});

test('S11 (l) the reading against the CLI\'s own count of model calls: each of the three turns; grok-mcp-allowed 23,258; (a) and (b) keep theirs', () => {
  assert.deepEqual(USAGE.turns.map(t => t.modelCalls), [4, 3, 1]);
  TURNS.forEach((n, i) => {
    const u = usageOf(n), calls = USAGE.turns[i].modelCalls;
    assert.equal(u.cacheReadTokens, USAGE.turns[i].cachedReadTokens, `${n}: the fixture is that turn`);
    assert.deepEqual(ctxs(n), [Math.round(u.cacheReadTokens / calls) + u.cacheWriteTokens + u.inputTokens], n);
  });
  assert.deepEqual(TURNS.map(n => ctxs(n)[0]), [30470, 18748, 18558]);
  assert.deepEqual(ctxs('grok-mcp-allowed.jsonl'), [23258], '3 calls: 9,033 + 14,216 + 9');
  assert.deepEqual(ctxs('grok-new-plain.jsonl'), [13255]); assert.deepEqual(ctxs('grok-resume-partial.jsonl'), [14291], 'one call: the sum, exact');
});

// lines the row writes: a call's started / completed (its times strings of digits, as the CLI prints them), and a result whose cache read is 1,200
const INIT = JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', model: 'm' });
const tc = (sub, id, start, done) => JSON.stringify({ type: 'tool_call', subtype: sub, call_id: id, timestamp_ms: 5, tool_call: { ...(start === undefined ? {} : { startedAtMs: String(start) }), ...(done === undefined ? {} : { completedAtMs: String(done) }),
  function: { name: 'search_tool', arguments: '{"query":"x"}', ...(sub === 'completed' ? { result: { success: { content: 'ok' } } } : {}) } } });
const RES = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's1', usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 1200, cacheWriteTokens: 10 } });
const ctxAfter = rows => { const mem = {}; return [INIT, ...rows, RES].flatMap(l => adapterFor('cli').chatEvents(l, GROK, mem)).filter(e => e.kind === 'usage').map(e => e.ctx); };
const ONE_STEP = 1200 / 2 + 10 + 1, TWO_STEPS = 1200 / 3 + 10 + 1;

test('S11 (m) steps by time: 2 ms after the last completed is the same step; 600 ms after a new one; overlapping calls one step; a start with no time while none is open a new one', () => {
  assert.deepEqual(ctxAfter([]), [1200 + 10 + 1], 'no tool: one call');
  assert.deepEqual(ctxAfter([tc('started', 'a', 1000), tc('completed', 'a', 1000, 1050), tc('started', 'b', 1052), tc('completed', 'b', 1052, 1080)]), [ONE_STEP], '2 ms');
  assert.deepEqual(ctxAfter([tc('started', 'a', 1000), tc('completed', 'a', 1000, 1050), tc('started', 'b', 1650), tc('completed', 'b', 1650, 1680)]), [TWO_STEPS], '600 ms');
  assert.deepEqual(ctxAfter([tc('started', 'a', 1000), tc('started', 'b', 1010), tc('completed', 'a', 1000, 1050), tc('completed', 'b', 1010, 1060)]), [ONE_STEP], 'overlap');
  assert.deepEqual(ctxAfter([tc('started', 'a', 1000), tc('completed', 'a', 1000, 1050), tc('started', 'b'), tc('completed', 'b')]), [TWO_STEPS], 'no startedAtMs, none open');
});

test('S11 (n) the count resets at a process\'s init and at a result: a refused turn (no result line) leaks into no next process, a turn into no next turn', () => {
  const mem = {};
  assert.deepEqual(ctxs('grok-mcp-refused.jsonl', mem), [], 'two steps, no result line');
  assert.deepEqual(ctxs('grok-plain-after.jsonl', mem), [18558]);
  const m2 = {}; ctxs('grok-mcp-refused.jsonl', m2);
  assert.deepEqual(ctxs('grok-two-calls-serial.jsonl', m2), [18748], 'its own two steps, not four');
  const m3 = {};
  assert.deepEqual([...ctxs('grok-two-calls-one-step.jsonl', m3), ...ctxs('grok-two-calls-serial.jsonl', m3)], [30470, 18748]);
  const tail = fx('grok-two-calls-serial.jsonl').trim().split('\n').filter(l => JSON.parse(l).type !== 'system'), m4 = {};
  ctxs('grok-two-calls-one-step.jsonl', m4);
  assert.deepEqual(tail.flatMap(l => adapterFor('cli').chatEvents(l, GROK, m4)).filter(e => e.kind === 'usage').map(e => e.ctx), [18748], 'the result line resets it, with no init between');
});

test('S11 (p) no entry, no reader: no event and no throw for a Claude Code result line and a Grok one, with no entry, an entry with no chat block, a key with no reader', () => {
  const lastOf = n => fx(n).trim().split('\n').filter(l => JSON.parse(l).type === 'result').at(-1), ev = adapterFor('cli').chatEvents;
  for (const l of [lastOf('claude-stream.jsonl'), lastOf('grok-new-plain.jsonl')]) {
    assert.deepEqual(ev(l), [], 'no entry'); assert.deepEqual(ev(l, { type: 'cli' }), [], 'no chat block'); assert.deepEqual(ev(l, { type: 'cli', chat: { events: 'no-such-reader' } }), [], 'no reader');
  }
  assert.ok(ev(lastOf('claude-stream.jsonl'), { type: 'cli', chat: { events: 'claude-stream-json' } }).length > 0, 'the same line with its key reads');
});
