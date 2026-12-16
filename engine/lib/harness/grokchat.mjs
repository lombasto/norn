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
import { jsonObject } from './common.mjs';

// the context reading of a result line's camelCase usage: the same three kinds as claude.mjs usageCtx (input + cache read + cache write).
// It sums the turn's model calls, so a turn that calls tools reads above the context its next turn starts at
const ctxOf = u => (u?.inputTokens || 0) + (u?.cacheReadTokens || 0) + (u?.cacheWriteTokens || 0);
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

/** One stdout line of Grok Build -> Norn's chat events (common.mjs CHATS); a line that is no JSON object, or of a type Norn does not read: none */
export function grokEvents(line) {
  const j = jsonObject(line);
  if (!j) return [];
  if (j.type === 'system' && j.subtype === 'init') return [{ kind: 'session', session_id: j.session_id ?? null, model: j.model ?? null, permission_mode: null, mcp: [] }];
  if (j.type === 'assistant') return texts(j.message).flatMap(t => (j.timestamp_ms !== undefined ? (t ? [{ kind: 'piece', text: t }] : []) : t.trim() ? [{ kind: 'text', text: t }] : []));
  if (j.type === 'tool_call') return toolEvents(j);
  if (j.type === 'result') {
    const ok = !j.is_error && j.subtype === 'success', ctx = ctxOf(j.usage);
    return [...(ctx > 0 ? [{ kind: 'usage', ctx }] : []), { kind: 'turn', ok, subtype: j.subtype ?? null, session_id: j.session_id ?? null, ...(ok ? {} : { error: String(j.result ?? j.subtype ?? '') }) }];
  }
  return [];
}
