// Harness adapter: any headless CLI, defined by DATA (project.json executors.<name> with type "cli"; META-AGNOSTIC-EXEC, DIR-66).
// The entry (spec.provider) gives exe, model, effort, turns?, brief "file" | "stdin", output "plain", common `args` with {cwd}
// {brief} {model} {effort} {turns} placeholders ("{mode}" = where the mode's args go; absent = appended), and NAMED modes
// { access: write | read-only | no-tools, args }. A run asks for a mode by name, else by access (the first mode with it).
// Output is plain text: no usage, no tool echo; the feed is the log + final text.
// exit_after_s (optional): the run goes through the EXIT WATCH (engine/bin/exit-watch.mjs) - a CLI that finished (it wrote its
// result: norn done) but stays alive with no output for that long has its process tree ended (grok RUN-1616 sat idle 51 min after DONE).
// chat? (any-controller S8a): the entry's chat block { new, resume, events, system, mcp } - how its CLI holds the controller chat for one message
// (chatCommand, in the style caps.chat says: turns | cold); executors.mjs chatProblems checks it at load. S8b: its tools_off args stand at the
// argument {tools_off} while caps.chat_tools is off (else the argument goes); chatEvents marks a tool call that is not a Norn tool own (chat.mjs watches it).
// S11: chatEvents(line, entry, mem) reads by the entry's chat.events (claude-stream-json: claude.mjs; grok-stream-json: grokchat.mjs, which keeps its
// count of the turn's model calls in mem, the hub's memory of the chat process).
import { briefInput, EMPTY, detectExe, HEADLESS_CORE, HEADLESS_MAIL, logFeed, plainText, PROMPT_ARG_MAX } from './common.mjs';
import { chatEvents as streamJsonEvents } from './claude.mjs';
import { grokEvents } from './grokchat.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { presetEnv } from '../presets.mjs';
import { cliMode } from '../executors.mjs';

export const WATCH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'exit-watch.mjs');

const caps = { modes: ['write', 'read-only', 'no-tools'], resume: true, mcp: 'config', output: 'final', usage: 'none', skills: 'none',
  fork: false, hooks: 'none', resume_style: 'none', noninteractive: null, chat: 'none' };   // claims nothing: an entry's caps (or its preset's) say more

/** o: { exe, worktree, brief, model, effort, provider (the cli entry), readonly | mode, turns? } */
function command(o) {
  const x = o.provider;
  if (!x || x.type !== 'cli') throw new Error(`executor ${o.executor}: no cli entry in the run spec`);
  if (o.mcp) throw new Error(`${o.executor} attaches MCP servers by config, not per run: norn harness install --family ${o.executor}`);
  let mode;
  try { mode = cliMode(x, o.mode || (o.readonly ? 'read-only' : 'write'))[1]; } catch (e) { throw new Error(`${o.executor}: ${e.message}`); }
  const turns = o.turns ?? x.turns;
  const stdin = x.brief === 'stdin', { brief, fields } = briefInput(o, stdin);
  const vals = { cwd: o.worktree, brief, model: o.model, effort: o.effort, turns: turns === undefined ? undefined : String(turns) };
  const sub = a => a.replace(/\{(cwd|brief|model|effort|turns)\}/g, (_, k) => {
    if (vals[k] === undefined || vals[k] === null) throw new Error(`${o.executor}: {${k}} has no value (set ${k} in the entry or the run)`);
    return vals[k];
  });
  const args = x.args.includes('{mode}') ? x.args.flatMap(a => (a === '{mode}' ? mode.args.map(sub) : [sub(a)])) : [...x.args.map(sub), ...mode.args.map(sub)];
  const cmd = { exe: o.exe, stdin: stdin ? brief : null, ...fields, stdout: 'final', parse: 'none', args };
  // the exit watch needs the run's result file (the supervisor's; a probe has none) and wraps the same stdio: stdin / final / log reach the CLI unchanged
  if (x.exit_after_s !== undefined && o.result) return { ...cmd, exe: process.execPath, args: [WATCH, '--after', String(x.exit_after_s), '--result', o.result, '--', o.exe, ...args] };
  return cmd;
}

/** doctor --probe: the read-only command line, one turn */
const probe = o => command({ ...o, readonly: true, mode: undefined, turns: 1, result: undefined });   // no result file: never the exit watch

// Live feed: plain output has no tool echo and no usage, so the feed is the text of the log and the final file, one event per line.
const feed = (run, cursor, env) => logFeed([['log', run.data?.log], ['final', run.data?.final]], cursor, env);

/**
 * any-controller S8a: one chat process of a cli entry, from its chat block - the args of `new`, or of `resume` when o.resume, each placeholder
 * filled; the message on stdin unless the args name {message} (then at most PROMPT_ARG_MAX characters). The role pack: system flag = the arg at
 * {system}; { file } = a file of the chat folder (files); first = in front of a session's first message (input). The Norn MCP server (o.mcp): mcp
 * flag = its JSON at {mcp}, or norn-mcp.json in the chat folder at {mcp_file}; { file } = that JSON in the block's own file. events plain: out plain.
 * o: { style, message, exe, provider (the entry), model, effort, session_id, resume, system, mcp, cwd (the chat folder) } -> the command (common.mjs CHATS)
 */
const MCP_FILE = 'norn-mcp.json';
function chatCommand(o) {
  const c = o.provider?.chat;
  if (!c) throw new Error('this cli entry has no chat block (executors.<name>.chat): it cannot hold the chat');
  const off = o.provider.caps?.chat_tools === 'off', list = (o.resume ? c.resume : c.new).flatMap(a => (a === '{tools_off}' ? (off ? c.tools_off : []) : [a])), msg = o.message ?? '', byArg = list.some(a => a.includes('{message}'));
  if (byArg && msg.length > PROMPT_ARG_MAX) throw new Error(`the message is ${msg.length} characters: a command line takes at most ${PROMPT_ARG_MAX} (its chat block puts the message in the args)`);
  const mcp = o.mcp ? JSON.stringify({ mcpServers: { [o.mcp.name]: { command: o.mcp.command, args: o.mcp.args } } }) : null;
  const vals = { model: o.model, effort: o.effort, session: o.session_id, message: msg, system: o.system, mcp, mcp_file: path.join(o.cwd, MCP_FILE) };
  const args = list.map(a => a.replace(/\{(model|effort|session|message|system|mcp_file|mcp)\}/g, (_, k) => {
    if (vals[k] === undefined || vals[k] === null) throw new Error(`the chat block's {${k}} has no value`);
    return vals[k];
  }));
  const files = fileNames(c, list).map(([name, k]) => ({ name, text: k === 'system' ? o.system : mcp }));
  return { exe: o.exe, cwd: o.cwd, args, stdin: byArg ? null : 'message', ...(c.system === 'first' && !o.resume ? { input: `${o.system}\n\n${msg}` } : {}),
    ...(files.length ? { files } : {}), ...(c.events === 'plain' ? { out: 'plain' } : {}) };
}
// a block's files in the chat folder, [name, what it holds: system | mcp], for the args list (new or resume): the role pack's { file }, the MCP
// JSON's { file } or norn-mcp.json where the list names {mcp_file}
const fileNames = (c, list) => [...(c.system?.file ? [[c.system.file, 'system']] : []),
  ...(c.mcp?.file ? [[c.mcp.file, 'mcp']] : list.some(a => a.includes('{mcp_file}')) ? [[MCP_FILE, 'mcp']] : [])];
/** S11: the names of the files an entry's chat block writes into the chat folder (new or resume); [] = none. chat.mjs removes them when another
 *  executor takes the seat: that seat's CLI runs in the same folder, and a CLI may read a file there by itself (an AGENTS.md, a .mcp.json) */
const chatFiles = entry => { const c = entry?.chat; return c ? [...new Set(fileNames(c, [...(c.new || []), ...(c.resume || [])]).map(([n]) => n))] : []; };

// the line readers by a block's events (common.mjs CHAT_EVENTS). claude-stream-json: Claude Code's lines, without its rate events (the Claude
// account's weekly reading: a cli entry is not on that account). plain: none - its stdout is not read by lines (chat.mjs keeps it whole)
const READERS = { 'claude-stream-json': line => streamJsonEvents(line).filter(e => e.kind !== 'rate'), 'grok-stream-json': grokEvents, plain: () => [] };
// S11: the entry's chat.events picks the reader (the hub hands the entry; executors.mjs chatProblems requires the key). No entry, no block or a key
// with no reader: no event - a reader picked without the key would read the lines the wrong way without a word. mem goes to the reader. S8b: a tool call (or its live start) whose name is not a Norn MCP tool is own - a tool
// of the CLI's own (chatact.mjs promptTier's rule)
const chatEvents = (line, entry, mem) => (Object.hasOwn(READERS, entry?.chat?.events ?? '') ? READERS[entry.chat.events](line, mem) : []).map(e => ((e.kind === 'tool' || e.kind === 'tool_start') && !/^mcp__norn__/.test(e.name) ? { ...e, own: true } : e));

/** `norn harness install --family <cli name>`: the entry's mcp_add template -> [exe, ...args]; null = the entry has none. */
export function mcpAddCommand(entry, { name, scope, command: cmd, args = [] }) {
  const t = entry?.mcp_add;
  if (!t) return null;
  const scopes = t.scopes || ['user'];
  const vals = { name, scope: scopes.includes(scope) ? scope : scopes[0] };
  return [entry.exe, ...t.args.flatMap(a => (a === '{command}' ? [cmd, ...args] : [a.replace(/\{(name|scope)\}/g, (_, k) => vals[k])]))];
}

// META-INSTRUCTIONS R1: the files a cli PRESET loads by itself, keyed by preset name (the cli family claims nothing of its own).
// Gemini CLI (geminicli.com/docs/cli/gemini-md): GEMINI.md from the repo root down to the working dir every session, nested ones
// below on demand, the user's ~/.gemini/GEMINI.md every session; `@file.md` lines import.
export const instructions = { 'gemini-cli': { family: 'gemini', label: 'Gemini CLI', repo: ['GEMINI.md'], user: ['${home}/.gemini/GEMINI.md'], imports: true } };

export default {
  family: 'cli', vendor: null, finalExt: '.json', needsSessionId: false, hasCtxMarks: false,
  caps, instructions, command, chatCommand, chatEvents, chatFiles, profileArgs: () => [], profileGap: "no lean launch flags for cli presets (each CLI has its own config): a profile is ignored (today's launch), with the role's items (tools_off, agent_types_off, skills_off, plugins, agents), claude_md_excludes and what a lane or a brief's Needs: adds", probe, feed,
  parse: () => EMPTY(),          // plain output: no usage
  finalText: plainText,
  endData: () => ({}),
  detect: entry => detectExe(entry?.exe, presetEnv(entry)),
  headless: HEADLESS_CORE + ' Use only the tools you are given.' + HEADLESS_MAIL,
};
