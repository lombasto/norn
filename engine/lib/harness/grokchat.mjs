// any-controller S11: the reader of Grok Build's chat stdout (`grok -p --output-format stream-json`, grok 2.0.21; the lines recorded in
// tests/fixtures/chat/grok-*): one JSON object per line -> Norn's chat events, the kinds and fields of claude.mjs chatEvents. The cli family
// picks it by a chat block's events grok-stream-json (cli.mjs), never by a line's shape. What the CLI prints, and what Norn makes of it:
//   system init { session_id, model, permissionMode }      session (permission_mode null: the CLI said default under --permission-mode dontAsk;
//                                                           no MCP list in it, so mcp [])
//   user { message }                                        none (the CLI's echo of the message it was given)
//   assistant { message.content [text], timestamp_ms }      with timestamp_ms (--include-partial-messages) a piece of the text: live pieces;
//                                                           without it the whole text: text (the pieces joined = it)
//   tool_call started { call_id, tool_call.function }       tool_start + tool. An MCP tool is called through the CLI's own use_tool with
//                                                           { tool_name: <server>__<tool>, tool_input }: Norn names it mcp__<server>__<tool>
//   tool_call completed { function.result }                 result: { success } its output text; { error: [content] } is_error, its words
//   result { subtype, is_error, session_id, usage }         usage (the context reading) then turn; no cost (the CLI prints none). A turn whose
//                                                           call was refused prints no result line: the hub writes its turn line at the exit
// S11 r2, the context reading: a result line's usage is the SUM over the turn's model calls, and each call reads the whole context from the cache
// again (grok-two-calls-one-step: 4 calls, a sum of 68,431 on a context of about 18,000). The reading is round(cache read / calls) + cache write
// + input: one call, the sum and exact; more, each call read at most what the last one read, so it is never below the real context and above it
// by less than what the turn itself wrote to the cache. The stream does not number model calls: calls = steps + 1, a step being one model call
// that asked for tools (the call that writes the answer prints no tool_call line). A tool_call started line opens a step when no call is open
// AND it is the process's first call or starts more than STEP_GAP_MS after the latest completedAtMs (strings of digits); with no usable time,
// when no call is open. The count lives in the memory the hub keeps per chat process (common.mjs CHATS), reset at init and at a result line
import { jsonObject } from './common.mjs';

// 500 ms, not lower: the calls of one step that do not overlap start within a few ms of each other (2 ms recorded), and the model call between
// two steps took 1,317 to 2,248 ms in the recordings. A short gap inside a step is never read as a model call; a model call faster than the gap
// is missed, which makes the reading higher (fewer calls to divide by): the safe side for a hand-off threshold
const STEP_GAP_MS = 500;
const msOf = v => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : Number.isFinite(v) ? v : null);
const reset = mem => Object.assign(mem, { open: new Set(), steps: 0, last: null });
function countCall(j, mem) {
  if (!mem.open) reset(mem);
  const t = j.tool_call ?? {}, id = j.call_id ?? null;
  if (j.subtype === 'started') {
    const at = msOf(t.startedAtMs);
    if (!mem.open.size && (at === null || mem.last === null || at - mem.last > STEP_GAP_MS)) mem.steps++;
    mem.open.add(id);
  } else if (j.subtype === 'completed') { mem.open.delete(id); const at = msOf(t.completedAtMs); if (at !== null) mem.last = Math.max(mem.last ?? at, at); }
}
// the reading of a result line's camelCase usage (the three kinds of claude.mjs usageCtx), the cache read divided by the turn's model calls
const ctxOf = (u, calls) => Math.round((u?.cacheReadTokens || 0) / calls) + (u?.cacheWriteTokens || 0) + (u?.inputTokens || 0);
const texts = m => (Array.isArray(m?.content) ? m.content : []).filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text);
// a result's text: an MCP tool's output values (OkayOutput ...), else the CLI's own tool's content, else the result as JSON
function outText(s) {
  const o = s?.output;
  if (typeof o === 'string') return o;
  if (o && typeof o === 'object') return Object.values(o).filter(v => typeof v === 'string').join('\n');
  return typeof s?.content === 'string' ? s.content : s === undefined ? '' : JSON.stringify(s);
}
const errText = e => (Array.isArray(e) ? e.map(x => x?.content?.text ?? x?.text ?? '').filter(Boolean).join('\n') : String(e ?? ''));

function toolEvents(j) {
  const f = j.tool_call?.function, args = typeof f?.arguments === 'string' ? jsonObject(f.arguments) : null;
  if (!f || !args) return [];   // arguments that are no JSON object: no call Norn can name or show
  const id = j.call_id ?? null;
  if (j.subtype === 'completed') {
    const r = f.result ?? {};
    return r.error !== undefined ? [{ kind: 'result', id, is_error: true, text: errText(r.error) }] : [{ kind: 'result', id, is_error: false, text: outText(r.success) }];
  }
  if (j.subtype !== 'started') return [];
  const mcp = f.name === 'use_tool' && typeof args.tool_name === 'string', name = mcp ? `mcp__${args.tool_name}` : String(f.name ?? 'tool');
  return [{ kind: 'tool_start', id, name }, { kind: 'tool', name, id, input: mcp ? (args.tool_input ?? {}) : args }];
}

/** One stdout line of Grok Build -> Norn's chat events (common.mjs CHATS); a line that is no JSON object, or of a type Norn does not read: none.
 * mem: the chat process's memory (the turn's model-call count); a call without one reads one line alone */
export function grokEvents(line, mem = {}) {
  const j = jsonObject(line);
  if (!j) return [];
  if (j.type === 'system' && j.subtype === 'init') { reset(mem); return [{ kind: 'session', session_id: j.session_id ?? null, model: j.model ?? null, permission_mode: null, mcp: [] }]; }
  if (j.type === 'assistant') return texts(j.message).flatMap(t => (j.timestamp_ms !== undefined ? (t ? [{ kind: 'piece', text: t }] : []) : t.trim() ? [{ kind: 'text', text: t }] : []));
  if (j.type === 'tool_call') { countCall(j, mem); return toolEvents(j); }
  if (j.type === 'result') {
    const ok = !j.is_error && j.subtype === 'success', ctx = ctxOf(j.usage, (mem.steps || 0) + 1);
    reset(mem);
    return [...(ctx > 0 ? [{ kind: 'usage', ctx }] : []), { kind: 'turn', ok, subtype: j.subtype ?? null, session_id: j.session_id ?? null, ...(ok ? {} : { error: String(j.result ?? j.subtype ?? '') }) }];
  }
  return [];
}
