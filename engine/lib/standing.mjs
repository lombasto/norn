// META-STANDING-CONTEXT R1 (DIR-21): the standing context - what one session loads before any work, re-read on EVERY turn.
// MEASURE: per run, from the transcripts Norn already reads (the cost / Runs page tails): turn-1 context (input + cache create +
// cache read of the first API call), its cache create, the run's total cache reads (each API message once: message id + request
// id; an ended run: its CLI final = that process's sum) and its turns; per role (worker, merge, check-in, chat; other harnesses
// apart) and per day: the median standing context + the day's cache-read total.
// EXPLAIN: the first request as the harness records it (Claude Code 2.1.3xx: api-request-shape + api-request-blob) split into its
// parts, each with ~tokens = the measured turn 1 shared out by characters; older transcripts: the attachments, the rest = base.
// PROFILES: lean launch profiles are DATA (policy.launch); the harness adapters own the flags (profileArgs). Never --bare.
// standing-context S1: START-UP = turn 1 + the role's mandatory reads - the context of the first call after the prompt / brief file
// (a check-in: and the rules it reads whole) is read, what a session really carries before any work. CALLED: every tool, skill,
// subagent and MCP server each role called (toolsUsed), against what its launch profile drops (droppedButUsed) - the safety net
// under every cut of the standing context: a called-but-dropped item is a doctor row and a suggest row.
// context-breakdown S3 (PLAN 3.1, 3.4): USE - an ended run's calls by item (main chain, side chain and subagents; a ToolSearch select:<name>
// counts for that tool) and COST - the $ of carrying one standing token through its main chain's API calls (each read from cache at the
// cache-read price, the part not read at that call's write price; livecost priceOf), both from the one read that finds its calls. That read
// also finds the files the harness gave the run later: a folder's CLAUDE.md, sent when the run first read a file there (nested).
// Reads only. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { atomicWrite } from './atomic.mjs';
import { resolveShim } from './paths.mjs';
import { readJsonS } from './fsnap.mjs';
import { tail, subFiles } from './agents.mjs';
import { findTranscript, usageCtx } from './harness/claude.mjs';
import { findRollout, parseCodexLog } from './harness/codex.mjs';
import { harnessOf } from './harness/index.mjs';
import { agentFiles } from './executors.mjs';
import { loadState } from './records.mjs';
import { threadFile } from './chatact.mjs';
import { profileOf, roleOfSpec, PROFILE_ROLES, LEAN_DROP_TOOLS, syncedPlugins } from './launchpolicy.mjs';
import { isTest } from './testcmd.mjs';
import { tokensOf } from './tokens.mjs';
import { localDay } from './clock.mjs';
import { itemsOf, tokensFor, setHash, roleItems } from './ctxitems.mjs';
import { messageDelta, messageKey, usageUsd, priceOf, PRICES } from './livecost.mjs';
// the launch profiles / memory switch live in launchpolicy.mjs (no import cycle with runs.mjs: META-QUEUE-SPEC R1)

export const STANDING_METHOD = 'standing context = the first API call of a session (input + cache create + cache read, from its transcript); '
  + 'the parts share that measured total out by their tokens (tokens.mjs) in the first request the harness recorded (Claude Code: api-request-shape '
  + '+ blobs; older transcripts: the attachments counted by tokens.mjs, the rest = the harness base); cache reads = every API message once '
  + '(message id + request id; an ended run: its CLI final), counted on the day the run started; Codex: the first token_count of the rollout';

/** the parts, in the order the tab shows them; ours = Norn / the owner can trim it */
export const PARTS = [
  { key: 'base', label: 'harness base prompt + tool schemas', ours: false },
  { key: 'agent', label: 'agent (role) prompt', ours: true },
  { key: 'norn', label: "Norn's appended prompt", ours: true },
  { key: 'dwarf_memory', label: 'dwarf memory', ours: true },   // dwarves S5b (DWARVES 1.4): its own part, next to the headless line it rides
  { key: 'claude_md', label: 'CLAUDE.md / AGENTS.md chain', ours: true },
  { key: 'memory', label: 'memory index', ours: true },
  { key: 'hooks', label: 'hook-injected text', ours: true },
  { key: 'skills', label: 'skills list', ours: true },
  { key: 'plugins', label: 'plugins (their skills)', ours: true },
  { key: 'agents', label: 'agents list', ours: true },
  { key: 'mcp', label: 'MCP servers: instructions + tools', ours: true },
  { key: 'prompt', label: 'the prompt (brief path / tick)', ours: true },
];
const DAY = 86400000;
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** each JSON line of a file in order, until onLine returns true or maxBytes are read; false = no such file */
function streamLines(file, onLine, maxBytes = 64 * 1024 * 1024) {
  let fd; try { fd = fs.openSync(file, 'r'); } catch { return false; }
  let rest = '', pos = 0, stop = false;
  const one = l => { if (!l.trim()) return false; let j; try { j = JSON.parse(l); } catch { return false; } return !!onLine(j); };
  try {
    const buf = Buffer.alloc(1024 * 1024);
    while (!stop && pos < maxBytes) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      pos += n;
      const lines = (rest + buf.subarray(0, n).toString('utf8')).split('\n');
      rest = lines.pop();
      for (const l of lines) if (one(l)) { stop = true; break; }
    }
    if (!stop && rest.trim()) one(rest);
  } finally { fs.closeSync(fd); }
  return true;
}

// ---------- the head of a transcript: everything up to the first API answer at / after `since` ----------
/** file -> { version, agent, model, cwd, ts, usage { input, cache_create, cache_read, context }, shape, messages, attachments } | null */
export function transcriptHead(file, { since = null, maxBytes = 64 * 1024 * 1024 } = {}) {
  const t0 = since ? Date.parse(since) : NaN, blobs = new Map();
  let out = { version: null, agent: null, cwd: null, shape: null, req: null, attachments: [] }, done = null;
  const onLine = j => {
    if (!out.cwd && typeof j.cwd === 'string') out.cwd = j.cwd;
    if (j.type === 'agent-setting') out.agent = j.agentSetting ?? out.agent;
    else if (j.type === 'api-request-shape') { out.shape = j.shape; out.version = j.version ?? out.version; }
    else if (j.type === 'api-request-blob') blobs.set(j.hash, j.message);
    else if (j.type === 'api-request') { out.req = j; out.version = j.version ?? out.version; }
    else if (j.type === 'attachment' && j.attachment) out.attachments.push(j.attachment);
    else if (j.type === 'assistant' && j.message?.usage) {
      if (Number.isFinite(t0) && Date.parse(j.timestamp) < t0) { out = { ...out, shape: null, req: null, attachments: [] }; return; }   // an earlier process (resume)
      const u = j.message.usage;
      done = { ts: j.timestamp ?? null, model: j.message.model ?? null, usage: { input: num(u.input_tokens), cache_create: num(u.cache_creation_input_tokens), cache_read: num(u.cache_read_input_tokens) } };
    }
    return !!done;
  };
  if (!streamLines(file, onLine, maxBytes) || !done) return null;
  const u = done.usage;
  const messages = (out.req?.tail || []).map(h => blobs.get(h)).filter(Boolean);
  return { file, version: out.version, agent: out.agent, model: done.model, cwd: out.cwd, ts: done.ts, usage: { ...u, context: u.input + u.cache_create + u.cache_read },
    shape: out.shape, messages, attachments: out.attachments };
}

// ---------- start-up: turn 1 + the role's mandatory reads ----------
const lowSlash = s => String(s ?? '').replace(/\\/g, '/').toLowerCase();
const WORK_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
/** a tool use that reads file w ({ path, base }): Read by its path, a shell command by the file's name (cat, Get-Content, sed -n ...) */
const readsFile = (b, w) => (b.name === 'Read' ? lowSlash(b.input?.file_path) === w.path : (b.name === 'Bash' || b.name === 'PowerShell') && lowSlash(b.input?.command).includes(w.base));
/**
 * The start-up context of a session: the context (usageCtx) of the first main-chain call after the first read of every mandatory file;
 * the wait ends early when work starts (an edit / write) - a mandatory file first read after that is work, not start-up. No mandatory
 * file read = turn 1; no call after the last read (the session died) = null. file, files [paths], { since } -> tokens | null
 */
export function startupOf(file, files, { since = null } = {}) {
  const want = [...new Set(files.filter(Boolean).map(lowSlash))].map(p => ({ path: p, base: p.split('/').pop() }));
  const t0 = since ? Date.parse(since) : NaN, seen = new Set(), reqs = [], at = new Map();
  let end = null, out;
  streamLines(file, j => {
    const m = j.message;
    if (j.type !== 'assistant' || !m || j.isSidechain || (Number.isFinite(t0) && Date.parse(j.timestamp) < t0)) return false;
    const k = (m.id || '') + ':' + (j.requestId || '');
    if (m.usage && !seen.has(k)) { seen.add(k); reqs.push(usageCtx(m.usage)); if (end !== null && reqs.length - 1 > end) { out = reqs[end + 1]; return true; } }
    if (end !== null) return false;
    let work = false;
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type !== 'tool_use') continue;
      for (const w of want) if (!at.has(w.path) && readsFile(b, w)) at.set(w.path, reqs.length - 1);
      if (WORK_TOOLS.has(b.name)) work = true;
    }
    if (at.size === want.length || work) end = Math.max(-1, ...at.values());
    if (end === -1 && reqs.length) { out = reqs[0]; return true; }
    return false;
  });
  if (out !== undefined) return out;
  const last = end ?? Math.max(-1, ...at.values());
  return reqs[last + 1] ?? null;
}

// ---------- explain: the parts of the first request (context-breakdown S2: built on the items, ctxitems.mjs) ----------
/** an item set (ctxitems itemsOf) + a measured turn 1 -> { method: request | attachments, total, version, parts [{ key, label, ours, chars,
 *  tokens, items [{ kind, name, source, chars, tokens }] }] } (the mcp part also: servers { name: tokens }) */
export function splitOf(set, total) {
  if (!set) return null;
  const xs = tokensFor(set, total);
  const parts = PARTS.map(p => {
    const mine = xs.filter(x => x.part === p.key).sort((a, b) => b.tokens - a.tokens).map(({ part: _p, ...x }) => x);
    const out = { ...p, chars: mine.reduce((n, x) => n + x.chars, 0), tokens: mine.reduce((n, x) => n + x.tokens, 0), items: mine };
    if (p.key === 'mcp') { out.servers = {}; for (const x of mine) { const k = /^mcp__/.test(x.name) ? x.name.split('__')[1] : x.kind === 'prompt part' ? '' : x.name; out.servers[k] = (out.servers[k] || 0) + x.tokens; } }
    return out;
  });
  return { method: set.method, total, version: set.version ?? null, parts };
}
/** head -> its split (splitOf of its items and its turn 1); o.inventory: the sources (ctxitems inventoryOf) */
export const splitParts = (head, o = {}) => (head ? splitOf(itemsOf(head, o), head.usage.context) : null);

// ---------- measure: one run ----------
/** Same as launch: check-in first, MERGE and resolve together, otherwise worker (chat is measured apart). */
export const roleOfRun = r => roleOfSpec(r.data || {});
const KEY = '\u0000standing:';
// META-GUARD R1: the one transcript reader also keeps the run's TRACE - per API message [ts, cache_read, input, cache_create, output]
// and each piece of text appended to the context ([after call #, source, tokens (tokens.mjs)]: tool:<key> = a tool result, model = the model's own
// text / thinking / tool inputs, injected = user / hook / mail text) - for the runaway watch and the context-growth split (guard.mjs).
// savings S1 (RM-b-23): the row also carries the model and the 5-min part of the cache write - [ts, cache_read, input, cache_create, output,
// model, write_5m] - so savings.mjs prices each call through livecost usageUsd from this one parser; a later line of the same message id +
// request id with more output replaces the row's usage (the CLI streams one message as several lines; the last carries the final output).
// code-tokens S7: a Read result's item also names its file and whether the read was whole: [call, 'tool:Read', tokens, path, whole] (guard.mjs fileReads).
// runs-look S1: a shell, Grep or Glob result's item names its command: [call, 'tool:<key>', tokens, command] (cmdLine; guard.mjs contextSources).
// usage-context S2 (RM-a-102): shell output keyed by what printed it, so the tool-spam flag and its mail name the habit, not "Bash"
// (70 % of worker shell re-reads were sed / cat / grep, PLAN sec. 2). testcmd.mjs isTest stays the one test classifier (toolKey asks it
// first); this sorts the rest. A command line -> statements (split at && || ; & and newlines outside quotes), each a pipeline of stages
// (split at |), each stage its words. A heredoc / here-string body is data, not commands: dropped before the split.
function pipelines(cmd) {
  const text = String(cmd ?? '').replace(/(<<-?\s*['"]?(\w+)['"]?[^\n]*)\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$)/g, '$1').replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, '""');
  const out = []; let st = [], ws = [], w = '', has = false, q = null;
  const word = () => { if (has) ws.push(w); w = ''; has = false; }, stage = () => { word(); if (ws.length) st.push(ws); ws = []; }, stmt = () => { stage(); if (st.length) out.push(st); st = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === q) q = null; else w += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (ch === '\n') { stmt(); continue; }
    if (/\s/.test(ch)) { word(); continue; }
    if (ch === '|' && text[i + 1] !== '|') { stage(); continue; }
    if (ch === '|' || ch === ';' || (ch === '&' && !/[0-9>]$/.test(w) && text[i + 1] !== '>')) { stmt(); if (text[i + 1] === ch) i++; continue; }   // 2>&1 and &> stay words
    w += ch; has = true;
  }
  stmt();
  return out;
}
const cmdBase = w => String(w ?? '').replace(/\\/g, '/').split('/').pop().replace(/\.(exe|cmd|ps1)$/i, '').toLowerCase();
const CMD_WRAP = /^(sudo|command|nohup|time|exec|env|nice|call|do|then|else|&|\{|\(|!|npx|bunx)$/;   // + the call operator, the loop words, npx (npx tsc = tsc)
// the classes, bulkiest first: of two commands in one line (git log -3 && sed -n 1,80p a), the kind that prints more is what the result is
const SHELL_RANK = ['build', 'file read', 'search', 'git', 'norn', 'other'];
// file read: a command that prints a file. sed is a read unless -i (an edit prints nothing); head / tail / sed / cat AFTER a pipe only
// cut what they get, so they count only as a pipeline's first stage. PowerShell's type / gc are Get-Content.
const FILE_READ = /^(cat|type|get-content|gc|sed|head|tail|less|more|nl|bat)$/;
// search: grep and its kin, find / fd (names of files), PowerShell's Select-String; also after a pipe (Get-ChildItem -r | sls x)
const SEARCH = /^(grep|egrep|fgrep|rg|ag|ack|select-string|sls|findstr|find|fd)$/;
// build: compilers and build tools; cargo test is caught before by isTest, so any other cargo is a build; npm-likes only install / build
const BUILD = /^(cargo|make|cmake|ninja|msbuild|gradle|gradlew|mvn|tsc|rustc|gcc|g\+\+|clang|javac|webpack|esbuild|rollup)$/;
const BUILD_SUB = { vite: /^build$/, dotnet: /^(build|publish|restore|pack)$/, go: /^(build|vet|install|generate)$/, npm: /^(install|i|ci|add|build)$/ };
const isBuild = (name, a, sub = '') => BUILD.test(name) || BUILD_SUB[name]?.test(sub) || (/^(yarn|pnpm|bun)$/.test(name) && BUILD_SUB.npm.test(sub))
  || (/^(npm|yarn|pnpm|bun)$/.test(name) && sub === 'run' && /build|compile|bundle|typecheck|lint/.test(a[a.indexOf('run') + 1] ?? ''));
/** a stage's words -> the index of its command: VAR=x, $x = (PowerShell), wrappers and `timeout [flags] N` in front dropped */
function cmdStart(ws) {
  let i = 0;
  for (let prev = -1; prev !== i;) {
    prev = i;
    while (i < ws.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(ws[i]) || CMD_WRAP.test(cmdBase(ws[i])))) i++;
    if (/^\$[\w:]+$/.test(ws[i] ?? '') && ws[i + 1] === '=') i += 2;
    if (cmdBase(ws[i]) === 'timeout') { i++; while (i < ws.length && ws[i].startsWith('-')) i++; if (/^\d+(\.\d+)?[smhd]?$/.test(ws[i] ?? '')) i++; }
  }
  return i;
}
function stageClass(ws, first, depth) {
  const i = cmdStart(ws), name = cmdBase(ws[i]), a = ws.slice(i + 1), sub = a.find(x => !x.startsWith('-'));
  if (/^(sh|bash|zsh|dash|powershell|pwsh)$/.test(name) && depth < 4) { const k = a.findIndex(x => /^-(c|command)$/i.test(x)); return k >= 0 && a[k + 1] !== undefined ? shellClass(a.slice(k + 1).join(' '), depth + 1) : 'other'; }
  if (SEARCH.test(name)) return 'search';
  if (!first) return 'other';
  if (FILE_READ.test(name)) return name === 'sed' && a.some(x => /^(-i|--in-place)/.test(x)) ? 'other' : 'file read';
  if (name === 'git') return a.filter((x, k) => !x.startsWith('-') && !/^-[Cc]$/.test(a[k - 1] ?? ''))[0] === 'grep' ? 'search' : 'git';
  if (name === 'gh') return 'git';
  if (name === 'norn' || (name === 'node' && /(^|[\\/])norn\.mjs$/.test(sub ?? ''))) return 'norn';
  return isBuild(name, a, sub) ? 'build' : 'other';
}
/** a shell command that runs no tests -> 'file read' | 'search' | 'build' | 'git' | 'norn' | 'other' (the bulkiest kind of its statements;
 *  a pipeline is its first stage's kind, or a search later in it: gci -r | sls x) */
const pipeClass = (st, depth = 0) => { const c0 = stageClass(st[0], true, depth); return c0 !== 'other' || !st.slice(1).some(ws => stageClass(ws, false, depth) === 'search') ? c0 : 'search'; };
export function shellClass(cmd, depth = 0) {
  return SHELL_RANK[Math.min(SHELL_RANK.length - 1, ...pipelines(cmd).map(st => SHELL_RANK.indexOf(pipeClass(st, depth))))];
}
// runs-look S1 (DIR-a-112): the guard's per-command breakdown. A redirection (2>&1, > f, 2>/dev/null) is no argument; a later stage that
// cuts the output (| tail, | head, | grep) is said after the command, so "tail it" is never advised for a command already cut
const REDIR = /^(\d*>>?|&>|<|\d*>&\d+)/, CUT = /^(head|tail|select-object|grep|egrep|rg|select-string|sls|findstr|less|more)$/;
/** a shell command + its toolKey -> the command as the breakdown names it: the statement that printed (a test run, else the first of the
 *  key's class, else the first that is not a cd), its program and its first 3 args, the cut a pipe applies; <= 100 chars, no output */
export function cmdLine(cmd, key) {
  const sts = pipelines(cmd), text = st => st.map(ws => ws.join(' ')).join(' | ');
  const st = sts.find(x => key === 'test runner' ? isTest(text(x)) : pipeClass(x) === key) ?? sts.find(x => !/^(cd|pushd|set-location|sl)$/.test(cmdBase(x[0][cmdStart(x[0])]))) ?? sts[0];
  if (!st) return '';
  const k = Math.max(0, pipeClass(st) === 'search' ? st.findIndex(ws => SEARCH.test(cmdBase(ws[cmdStart(ws)]))) : 0), ws = st[k], i = cmdStart(ws);
  const args = []; for (let j = i + 1; j < ws.length && args.length < 3; j++) { if (REDIR.test(ws[j])) { if (/[<>]$/.test(ws[j])) j++; continue; } args.push(ws[j].slice(0, 40)); }
  const cut = st.slice(k + 1).map(x => cmdBase(x[cmdStart(x)])).find(x => CUT.test(x));
  return [cmdBase(ws[i]), ...args].join(' ').concat(cut ? ` | ${cut}` : '').slice(0, 100);
}
/** a tool use -> its producer key: Bash / PowerShell = 'test runner' (isTest) or its shellClass; mcp__* = 'MCP'; else the tool name */
export function toolKey(name, input) {
  if (name === 'Bash' || name === 'PowerShell') return isTest(input?.command) ? 'test runner' : shellClass(input?.command);
  return /^mcp__/.test(name || '') ? 'MCP' : name || 'tool';
}
// an image's tokens are not measured: a fixed guess, the same 1,500 the trace counted before the one counter
const IMAGE_TOKENS = 1500;
const ctok = c => (typeof c === 'string' ? tokensOf(c) : Array.isArray(c) ? c.reduce((n, b) => n + (b?.type === 'text' ? tokensOf(String(b.text ?? ''))
  : b?.type === 'image' ? IMAGE_TOKENS : tokensOf(JSON.stringify(b ?? ''))), 0) : c ? tokensOf(JSON.stringify(c)) : 0);
// WORK-SIZING S1: the MAIN chain's requests too - reqs = the context of each (usageCtx), uses = [request #, tool, path or command] of
// each tool use - so sizing.mjs finds the first edit and the commits from this one tailed pass (no second read of the transcript)
const traceInit = () => ({ seen: new Map(), e: [], items: [], tools: {}, reads: {}, cmds: {}, max: null, reqs: [], uses: [], nested: [] });
// a folder's CLAUDE.md, sent when the main chain first read a file there (a side chain's is its own) -> [its path, its tokens] | null
const nestedLoad = j => (j.attachment?.type === 'nested_memory' && !j.isSidechain ? [j.attachment.path, tokensOf(j.attachment.content?.content)] : null);
// runs-look S1: what a shell / Grep / Glob result's item names - its command (cmdLine) or its pattern and path, never its output
const cmdOf = (name, i = {}, key) => name === 'Bash' || name === 'PowerShell' ? cmdLine(i.command, key) : name === 'Grep' || name === 'Glob' ? [name, i.pattern, i.path].filter(Boolean).join(' ').slice(0, 100) : null;
const useArg = (name, i = {}) => (name === 'Bash' || name === 'PowerShell' ? String(i.command ?? '').slice(0, 400) : i.file_path ?? i.notebook_path ?? i.path ?? null);
function onTrace(c, j) {
  const m = j.message, put = (src, n, ...rd) => { if (n > 0) c.items.push([c.e.length, src, n, ...rd]); };
  if (j.type === 'assistant' && m) {
    const u = m.usage;
    if (u && m.model !== '<synthetic>') {
      // Keep the first block's time and position: content written here is read from the NEXT call on.
      const k = messageKey(j), pos = c.seen.get(k)?.row ?? { at: c.e.length, req: j.isSidechain ? null : c.reqs.length };
      if (messageDelta(c.seen, k, u.output_tokens, usageUsd(u, m.model), pos)) {
        const cw = num(u.cache_creation_input_tokens), ts = c.e[pos.at]?.[0] ?? Date.parse(j.timestamp);
        c.e[pos.at] = [ts, num(u.cache_read_input_tokens), num(u.input_tokens), cw, num(u.output_tokens), String(m.model ?? ''), Math.min(cw, num(u.cache_creation?.ephemeral_5m_input_tokens))];
        if (pos.req !== null) c.reqs[pos.req] = usageCtx(u);
      }
    }
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type === 'tool_use' && !j.isSidechain) c.uses.push([c.reqs.length - 1, String(b.name ?? ''), useArg(b.name, b.input ?? {})]);   // the lines of one message are contiguous: its request is the last
      if (b?.type === 'tool_use') {
        c.tools[b.id] = toolKey(b.name, b.input); put('model', tokensOf(JSON.stringify(b.input ?? {})));
        if (b.name === 'Read' && b.input?.file_path) c.reads[b.id] = [String(b.input.file_path), b.input.offset == null && b.input.limit == null];   // the result names its file by tool use id
        const what = cmdOf(b.name, b.input ?? {}, c.tools[b.id]); if (what) c.cmds[b.id] = what;
      }
      else if (b?.type === 'text') put('model', tokensOf(String(b.text ?? '')));
      else if (b?.type === 'thinking') put('model', tokensOf(String(b.thinking ?? '')));
    }
  } else if (j.type === 'user' && m) {
    if (!Array.isArray(m.content)) { put('injected', ctok(m.content)); return; }
    for (const b of m.content) {
      if (b?.type !== 'tool_result') { put('injected', ctok([b])); continue; }
      const key = c.tools[b.tool_use_id] ?? 'tool', n = ctok(b.content);
      put('tool:' + key, n, ...(key === 'Read' && c.reads[b.tool_use_id] ? c.reads[b.tool_use_id] : c.cmds[b.tool_use_id] ? [c.cmds[b.tool_use_id]] : []));
      if (!c.max || n > c.max.tokens) c.max = { tool: key, tokens: n, at: c.e.length };
    }
  } else if (j.type === 'attachment' && j.attachment?.content) {
    const sent = nestedLoad(j); if (sent) c.nested.push([Date.parse(j.timestamp), ...sent]);
    put('injected', ctok(j.attachment.content));
  }
}
/** the trace of one transcript (tailed: only appended lines are parsed again) -> { e, items, max } | null */
export function transcriptTrace(file, cache = new Map()) {
  const view = { get: () => cache.get(KEY + file), set: (_f, v) => cache.set(KEY + file, v) };
  const r = tail(file, view, traceInit, onTrace);
  return r ? r.c : null;
}
const entries = (file, cache) => transcriptTrace(file, cache)?.e ?? null;
/** the cache reads + output + turns of a transcript (and its subagents' reads / output) since t0 (ms; NaN = all), nested: { path: tokens }
 *  of the files its main chain got when it first read in their folder */
export function scan(file, t0, cache) {
  const tr = transcriptTrace(file, cache);
  if (!tr) return null;
  const since = ([t]) => !Number.isFinite(t0) || !Number.isFinite(t) || t >= t0, mine = tr.e.filter(since);
  let cr = mine.reduce((n, x) => n + x[1], 0), out = mine.reduce((n, x) => n + x[4], 0);
  for (const f of subFiles(file)) for (const [t, x, , , o] of entries(f, cache) || []) if (!Number.isFinite(t0) || t >= t0) { cr += x; out += o; }
  return { cache_read: cr, output: out, turns: mine.length, nested: Object.fromEntries(tr.nested.filter(since).map(([, p, n]) => [p, n])) };
}
/** the Claude transcript of a run (its end / start record, else found by its session id) or null */
export function runTranscript(r, o = {}) {
  const d = r.data || {}, end = r.end || {};
  return end.transcript || d.transcript || findTranscript(o.projectsDir, d.session_id) || null;
}
function codexMeasure(file, cache) {
  const view = { get: () => cache.get(KEY + file), set: (_f, v) => cache.set(KEY + file, v) };
  const r = tail(file, view, () => ({ first: null, total: null, last: -1, turns: 0 }), (c, j) => {
    const info = j.type === 'event_msg' && j.payload?.type === 'token_count' ? j.payload.info : null;
    if (!info) return;
    const tt = num(info.total_token_usage?.total_tokens);
    if (c.first === null && info.last_token_usage) c.first = num(info.last_token_usage.input_tokens);
    if (tt > c.last) { c.turns++; c.last = tt; }
    c.total = info.total_token_usage ?? c.total;
  });
  return r ? { turn1: r.c.first, cache_read: r.c.total ? num(r.c.total.cached_input_tokens) : null, turns: r.c.turns } : null;
}

/** family of a run's executor: claude | codex | <provider name> | null (fake, grok, cli helpers: not measured) */
export function familyOf(d, p) {
  const ex = d.executor || 'claude', entry = p?.executors?.[ex];
  const h = harnessOf(ex, entry) ?? null;
  if (h === 'claude') return ex === 'claude' ? 'claude' : ex;
  if (h === 'codex') return 'codex';
  return null;
}

// context-breakdown S2: the fields an ended run's record keeps (ctxitems openStore) - names, sizes and counts, never text
const REC_KEYS = ['role', 'family', 'executor', 'agent', 'profile', 'resumed', 'model', 'version', 'created', 'turn1', 'startup', 'create1', 'cache_read', 'turns', 'src', 'transcript', 'calls', 'used', 'unit_usd', 'nested'];
/**
 * One run (a records fold item) -> { id, role, family, executor, agent, profile, resumed, model, version, day (this PC's), created, live, turn1, startup,
 * create1, cache_read, turns, src, items (its item set: ctxitems itemsOf; null = no split, e.g. Codex), calls (main chain, toolsUsed), used (calls
 * by key, subagents included: useOf), unit_usd (the $ of one standing token through the run), nested (the files it got when it first read in
 * their folder: useOf; a live run's so far, from the tail of its scan), transcript }
 * o: { projectsDir, codexDir, cache (tail Map), memo (ended runs), project, store (ctxitems openStore: an ended run on record is never read
 * again; one measured here is recorded), inventory (ctxitems inventoryOf: the items' sources) }
 */
export function measureRun(r, o = {}) {
  const live = r.state === 'running', mk = r.id + '@' + r.updated;
  if (!live && o.memo?.has(mk)) return o.memo.get(mk);
  const d = r.data || {}, end = r.end || {}, cache = o.cache || new Map(), family = familyOf(d, o.project) ?? 'claude';
  const base = { id: r.id, role: roleOfRun(r), family, executor: d.executor || 'claude', agent: d.agent ?? null, profile: d.launch_profile ?? null, resumed: !!d.resume_of,
    model: d.model ?? null, version: null, day: localDay(r.created), created: r.created, live,
    turn1: null, startup: null, create1: null, cache_read: null, turns: null, src: null, items: null, calls: null, used: null, unit_usd: null, nested: null, transcript: null,
    dwarf_memory: d.dwarf_memory ?? null };   // S5b: what the start loaded of its dwarf's memory (runs.mjs withDwarf), from the record: never stored
  const rec = !live && o.store?.runs.get(r.id);
  if (rec) {
    // The start has the kind and stage; a stored role may have been guessed from the lane.
    const v = { ...base, ...Object.fromEntries(REC_KEYS.filter(k => k !== 'role' && k in rec).map(k => [k, rec[k]])), items: o.store.set(rec.set) };
    if (o.memo) o.memo.set(mk, v);
    return v;
  }
  let v = base;
  if (family === 'codex') {
    let sid = end.codex_session ?? d.session_id;
    if (!sid && d.log) { try { sid = parseCodexLog(fs.readFileSync(d.log, 'utf8')).session_id; } catch { /* no log */ } }
    const f = sid ? findRollout(o.codexDir, sid) : null, c = f ? codexMeasure(f, cache) : null;
    if (c) v = { ...base, turn1: c.turn1, cache_read: c.cache_read, turns: c.turns, src: 'rollout' };
  } else {
    const file = runTranscript(r, o);
    const t0 = Date.parse(r.created) - 5000, since = Number.isFinite(t0) ? new Date(t0).toISOString() : null, head = file ? transcriptHead(file, { since }) : null;
    const fin = !live && end.usage && 'cache_read_input_tokens' in end.usage;
    const s = fin ? null : file ? scan(file, t0, cache) : null;
    const turns = fin ? (readJson(d.final)?.num_turns ?? null) : s?.turns ?? null;
    const mandatory = [d.brief, ...(base.role === 'checkin' ? o.project?.rules_read_whole || [] : [])];   // the prompt file; a check-in's rules read whole
    const use = !live && file ? useOf(file, t0, head?.usage.context ?? 0, cache) : null;
    v = { ...base, model: head?.model ?? base.model, version: head?.version ?? null, turn1: head?.usage.context ?? null, startup: head ? startupOf(file, mandatory, { since }) : null, create1: head?.usage.cache_create ?? null,
      cache_read: fin ? num(end.usage.cache_read_input_tokens) : s?.cache_read ?? null, turns, src: fin ? 'end' : s ? 'transcript' : null,
      items: itemsOf(head, { inventory: o.inventory }), calls: use?.calls ?? null, used: use?.used ?? null, unit_usd: use?.unit_usd ?? null, nested: (use ?? s)?.nested ?? null, transcript: file };
  }
  if (!live && o.store) o.store.put({ run: r.id, set: v.items ? setHash(v.items) : null, ...Object.fromEntries(REC_KEYS.map(k => [k, v[k]])) }, v.items);
  if (!live && o.memo) o.memo.set(mk, v);
  return v;
}

/** every measured session of project p in the last `days` days: the runs (claude + codex + providers) and the chat's segments */
export function standingRuns(state, p, o = {}) {
  const now = o.now ?? Date.now(), since = now - (o.days ?? 7) * DAY, out = [];
  const items = loadState(state).items;
  for (const it of Object.values(items)) {
    if (it.kind !== 'run' || it.history?.[0]?.ev !== 'start') continue;
    const t = Date.parse(it.created);
    if (!(t >= since && t <= now) || !familyOf(it.data || {}, p)) continue;
    out.push(measureRun(it, { ...o, project: p }));
  }
  for (const l of fs.existsSync(threadFile(state)) ? fs.readFileSync(threadFile(state), 'utf8').split('\n') : []) {
    let j; try { j = JSON.parse(l); } catch { continue; }
    if (j?.kind !== 'segment' || !j.session_id) continue;
    const t = Date.parse(j.ts);
    if (!(t >= since && t <= now)) continue;
    const m = measureRun({ id: `chat#${j.n ?? '?'}`, state: 'running', created: j.ts, updated: j.ts, data: { kind: 'chat', executor: j.executor || 'claude', session_id: j.session_id } }, { ...o, project: p });
    out.push({ ...m, role: 'chat' });
  }
  return out.sort((a, b) => String(a.created).localeCompare(String(b.created)));
}

const median = xs => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const keyOf = r => r.role + (r.family !== 'claude' ? ` (${r.family})` : '');
const ROLE_ORDER = ['worker', 'merge', 'checkin', 'chat'];
// context-breakdown S2 (PLAN 2.1): a cell = role x launch profile; a run with no profile recorded (before the record had one) = "none".
// Resumed runs are counted apart and kept out of the medians: a resume keeps its first launch's switches.
const PROFILE_NONE = 'none';
/** the runs of one role key -> [{ profile, runs, fresh, resumed, measured, median_turn1, min_turn1, max_turn1, models [{ model, n, median_turn1 }], newest }], most runs first */
function cellsOf(rs) {
  const by = new Map();
  for (const r of rs) { const k = r.profile || PROFILE_NONE; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const newest = rs.at(-1)?.profile || PROFILE_NONE;
  return [...by].map(([profile, xs]) => {
    const fresh = xs.filter(r => !r.resumed), t = fresh.map(r => r.turn1).filter(Number.isFinite), models = new Map();
    for (const r of fresh) if (Number.isFinite(r.turn1)) { const m = r.model || 'unknown'; if (!models.has(m)) models.set(m, []); models.get(m).push(r.turn1); }
    return { profile, runs: xs.length, fresh: fresh.length, resumed: xs.length - fresh.length, measured: t.length, median_turn1: median(t), min_turn1: t.length ? Math.min(...t) : null, max_turn1: t.length ? Math.max(...t) : null,
      models: [...models].map(([model, v]) => ({ model, n: v.length, median_turn1: median(v) })).sort((a, b) => b.n - a.n), newest: profile === newest };
  }).sort((a, b) => b.runs - a.runs || a.profile.localeCompare(b.profile));
}
/** measured runs -> { method, roles [{ key, role, family, runs, measured, median_turn1, median_startup, median_create1, median_turns, max_turn1, cache_read, cells, split: request | attachments | none }],
 *  days [{ day, key, role, runs, median_turn1, cache_read }], parts { key: split + run } (the newest run with items), items { key: ctxitems roleItems } }.
 *  S3: each role's never { runs, never_tokens, share, usd_week } (its items' use without the lists; null = no split); days = the window's length */
export function standingSummary(runs, { days: windowDays = 7 } = {}) {
  const groups = new Map(), days = new Map(), parts = {}, pick = {};
  for (const r of runs) {
    const k = keyOf(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
    const dk = `${r.day}\u0000${k}`;
    if (!days.has(dk)) days.set(dk, { day: r.day, key: k, role: r.role, family: r.family, rs: [] });
    days.get(dk).rs.push(r);
    if (r.items && Number.isFinite(r.turn1) && (!pick[k] || (r.items.method === 'request') >= (pick[k].items.method === 'request'))) pick[k] = r;
  }
  for (const [k, r] of Object.entries(pick)) parts[k] = { run: r.id, created: r.created, profile: r.profile || PROFILE_NONE, ...splitOf(r.items, r.turn1), ...(r.dwarf_memory ? { dwarf_memory: r.dwarf_memory } : {}) };
  const sum = rs => rs.reduce((n, r) => n + (r.cache_read || 0), 0);
  const items = Object.fromEntries([...groups].filter(([k]) => parts[k]).map(([k, rs]) => [k, roleItems(rs, { days: windowDays })]));
  const never = k => { const u = items[k]?.use; return u ? { runs: u.runs, never_tokens: u.never_tokens, share: u.share, usd_week: u.usd_week } : null; };
  const rank = k => { const i = ROLE_ORDER.indexOf(k.split(' ')[0]); return (i < 0 ? 9 : i) * 10 + (k.includes('(') ? 1 : 0); };
  const roles = [...groups].map(([key, rs]) => ({ key, role: rs[0].role, family: rs[0].family, runs: rs.length, measured: rs.filter(r => r.turn1 !== null).length,
    median_turn1: median(rs.map(r => r.turn1 ?? NaN)), median_startup: median(rs.map(r => r.startup ?? NaN)), median_create1: median(rs.map(r => r.create1 ?? NaN)), median_turns: median(rs.map(r => r.turns ?? NaN)),
    max_turn1: Math.max(0, ...rs.map(r => r.turn1 || 0)), cache_read: sum(rs), cells: cellsOf(rs), split: parts[key]?.method ?? 'none', never: never(key) })).sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key));
  const dayRows = [...days.values()].map(({ rs, ...d }) => ({ ...d, runs: rs.length, median_turn1: median(rs.map(r => r.turn1 ?? NaN)), cache_read: sum(rs) }))
    .sort((a, b) => b.day.localeCompare(a.day) || rank(a.key) - rank(b.key));
  return { method: STANDING_METHOD, roles, days: dayRows, parts, items };
}

// ---------- called: what each role really calls, and what a profile drops of it ----------
const USED = '\u0000used:';
const KINDS = ['tools', 'skills', 'subagents', 'mcp'];
const W5 = PRICES.cache_write_5m_x, W1 = PRICES.cache_write_1h_x, M = 1e6;
/** a call's cache-write $ per token: its 5 m / 1 h split as its usage gives it (no split = 1 h, the CLI's default) */
const writeUsd = (row, u) => { const e5 = num(u.cache_creation?.ephemeral_5m_input_tokens), e1 = num(u.cache_creation?.ephemeral_1h_input_tokens); return row.input * (e5 + e1 > 0 ? (W5 * e5 + W1 * e1) / (e5 + e1) : W1) / M; };
/**
 * A transcript since t0 (ms) + its turn 1 (P) -> { calls: the main chain's { tools, skills, subagents, mcp: { name: calls } } (toolsUsed: a
 * subagent's calls are its own tools), used: every call by key - tool:<name> (a ToolSearch select:<a>,<b> also counts tool:<a>, tool:<b>),
 * skill:<skill>, agent:<subagent_type>, mcp:<server> - of the main chain, its side chain and its subagent files (PLAN 3.1: a denied tool is
 * denied for them too), unit_usd: the $ of one standing token through the main chain's API calls (PLAN 3.4), nested: { path: tokens } of the
 * files the harness gave the main chain when it first read in their folder (its nested_memory entries; sent again after a compaction: one
 * load) } | null. Only assistant and nested_memory lines are parsed; cache: an ended file is read once (keyed by its size + mtime)
 */
function useOf(file, t0, P, cache) {
  let st; try { st = fs.statSync(file); } catch { return null; }
  const ck = USED + file + '@' + t0 + '@' + P, hit = cache?.get(ck);
  if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.out;
  const calls = { tools: {}, skills: {}, subagents: {}, mcp: {} }, used = {}, nested = {}, ids = new Set(), seen = new Set(), inc = (m, k) => { m[k] = (m[k] || 0) + 1; };
  let usd = 0;
  const onUse = (b, main) => {
    const n = String(b.name ?? ''), srv = n.match(/^mcp__(.+?)__/)?.[1], skill = n === 'Skill' && b.input?.skill ? String(b.input.skill) : null;
    const agent = n === 'Agent' || n === 'Task' ? String(b.input?.subagent_type || '(none)') : null;
    inc(used, 'tool:' + n);
    if (srv) inc(used, 'mcp:' + srv);
    if (skill) inc(used, 'skill:' + skill);
    if (agent) inc(used, 'agent:' + agent);
    if (n === 'ToolSearch') for (const t of String(b.input?.query ?? '').match(/^\s*select:(.+)$/)?.[1].split(',') || []) if (t.trim()) inc(used, 'tool:' + t.trim());
    if (!main) return;
    if (srv) { inc(calls.mcp, srv); return; }
    inc(calls.tools, n);
    if (skill) inc(calls.skills, skill);
    if (agent) inc(calls.subagents, agent);
  };
  const onSay = (j, main) => {
    const m = j.message, own = main && !j.isSidechain, k = (m?.id || '') + ':' + (j.requestId || '');
    for (const b of Array.isArray(m?.content) ? m.content : []) if (b?.type === 'tool_use' && !ids.has(b.id)) { ids.add(b.id); onUse(b, own); }
    if (!own || !m?.usage || m.model === '<synthetic>' || !(P > 0) || seen.has(k)) return;
    seen.add(k);   // one API call: the standing P read from cache at the read price, the rest at this call's write (or input) price
    const row = priceOf(m.model), u = m.usage, rd = Math.min(P, num(u.cache_read_input_tokens));
    usd += rd * row.cache_read / M + (P - rd) * (num(u.cache_creation_input_tokens) > 0 ? writeUsd(row, u) : row.input / M);
  };
  const onSent = j => { const x = nestedLoad(j); if (x) nested[x[0]] = x[1]; };
  const read = (f, main) => {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { return false; }   // gone or locked: the main file -> no use measured (null); a subagent file -> its calls are not counted
    for (const l of text.split('\n')) {
      if (!l.includes('"assistant"') && !(main && l.includes('"nested_memory"'))) continue;
      let j; try { j = JSON.parse(l); } catch { continue; }
      if (Number.isFinite(t0) && Date.parse(j.timestamp) < t0) continue;
      if (j.type === 'assistant') onSay(j, main); else if (main) onSent(j);
    }
    return true;
  };
  if (!read(file, true)) return null;
  for (const f of subFiles(file)) read(f, false);
  const out = { calls, used, nested, unit_usd: P > 0 && seen.size ? usd / P : null };
  cache?.set(ck, { size: st.size, mtime: st.mtimeMs, out });
  return out;
}
/**
 * The measured runs' calls per role (Claude-harness transcripts; a codex rollout is not read) -> { [role key]: { role, sessions,
 * tools, skills, subagents, mcp: { name: { calls, sessions } } } }; a subagent's own_calls, own_sessions: those of the runs that have it as their
 * own agent. o: { cache (a Map kept across views) }
 */
export function toolsUsed(runs, { cache = null } = {}) {
  const by = {};
  for (const r of runs) {
    if (r.family === 'codex' || (!r.calls && !r.transcript)) continue;
    const c = r.calls ?? useOf(r.transcript, Date.parse(r.created) - 5000, r.turn1 ?? 0, cache)?.calls;   // context-breakdown S2: an ended run's calls ride in its record
    if (!c) continue;
    const g = by[keyOf(r)] ??= { role: r.role, sessions: 0, tools: {}, skills: {}, subagents: {}, mcp: {} };
    g.sessions++;
    for (const k of KINDS) for (const [n, v] of Object.entries(c[k])) {
      const x = g[k][n] ??= { calls: 0, sessions: 0 }; x.calls += v; x.sessions++;
      if (k === 'subagents' && n === r.agent) { x.own_calls = (x.own_calls ?? 0) + v; x.own_sessions = (x.own_sessions ?? 0) + 1; }
    }
  }
  return by;
}
/** the agents a launch without the user setup loses: the user-level ones (<claude config>/agents) the project's repo does not also hold */
export const userOnlyAgents = (claudeDir, root) => { const own = new Set(root ? agentFiles(path.join(root, '.claude', 'agents')) : []); return agentFiles(path.join(claudeDir, 'agents')).filter(n => !own.has(n)); };
/** the MCP servers a project's launches load by name, whatever the profile (policy.launch.mcp_servers + every lanes.<glob>.mcp_servers list) */
export const keptMcp = policy => [...new Set([...(policy?.launch?.mcp_servers || []), ...Object.values(policy?.launch?.lanes || {}).flatMap(v => v?.mcp_servers || [])].map(String))];
// context-breakdown S4: the plugins a profile loads, by plugin name (ids are name@marketplace): null = all the user setup has (no list)
const pluginsIn = p => { const ids = Array.isArray(p.plugins) ? p.plugins : p.user_setup === false ? p.plugins_add || [] : null; return ids && new Set(ids.map(id => String(id).split('@')[0])); };
/**
 * What a launch profile drops of a role's calls (toolsUsed row) -> [{ what: tool | skill | subagent | mcp, name, calls, sessions, why }]:
 * a tool denied (the profile's list and the role's tools_off) or not on the allow list; every skill (skills: false), one in skills_off, a
 * user-level one (o.userSkills: ~/.claude/skills) without the user setup (Claude Code 2.1.334, probe P4), a plugin's (name:skill) when its
 * plugin does not load; a subagent type in agent_types_off, a user-level (o.userAgents: userOnlyAgents) or plugin subagent without the
 * user setup or its plugin (built-ins stay, and a run's own agent: the launch passes it inline, launchpolicy.mjs inlineAgent); an MCP
 * server the profile's MCP switch leaves out (Norn's own stays under "norn"; o.keepMcp: the servers the policy names) or a plugin's.
 */
export function droppedButUsed(profile, used, { userAgents = [], userSkills = [], keepMcp = [] } = {}) {
  if (!profile || !used) return [];
  const out = [], deny = new Set(profile.disallowed_tools || []), allow = Array.isArray(profile.tools) ? new Set(profile.tools) : null, noUser = profile.user_setup === false;
  const plugins = pluginsIn(profile), off = new Set(profile.skills_off || []), types = new Set(profile.agent_types_off || []);
  const plugGone = n => n.includes(':') && (plugins ? !plugins.has(n.split(':')[0]) : false);   // a plugin item whose plugin does not load
  const plugWhy = noUser ? 'user_setup: false' : 'not in the role\'s plugins';
  const add = (what, name, x, why) => out.push({ what, name, calls: x.calls, sessions: x.sessions,
    why: `${profile.name} ${why} - role ${used.role} called it ${x.calls}x in ${x.sessions} of ${used.sessions} sessions` });
  for (const [n, x] of Object.entries(used.tools || {})) if (deny.has(n) || (allow && !allow.has(n))) add('tool', n, x, `drops the ${n} tool (${deny.has(n) ? 'disallowed_tools' : 'not on its tools list'})`);
  for (const [n, x] of Object.entries(used.skills || {})) {
    const why = profile.skills === false ? 'skills: false' : off.has(n) ? 'skills_off' : plugGone(n) || (noUser && !plugins && n.includes(':')) ? `a plugin skill; ${plugWhy}`
      : noUser && userSkills.includes(n) ? 'a user-level skill; user_setup: false' : null;
    if (why) add('skill', n, x, `drops the skill ${n} (${why})`);
  }
  for (const [n, x] of Object.entries(used.subagents || {})) {
    const why = types.has(n) ? 'agent_types_off' : plugGone(n) || (noUser && !plugins && n.includes(':')) ? `a plugin agent; ${plugWhy}` : null, others = { calls: x.calls - (x.own_calls ?? 0), sessions: x.sessions - (x.own_sessions ?? 0) };
    if (why) add('subagent', n, x, `drops the subagent ${n} (${why})`);
    else if (others.calls && noUser && userAgents.includes(n) && !profile.agents?.[n]) add('subagent', n, others, `drops the subagent ${n} (a user-level agent; user_setup: false)`);
  }
  for (const [n, x] of Object.entries(used.mcp || {})) {
    const strict = (profile.mcp === 'none' || (profile.mcp === 'norn' && n !== 'norn')) && !keepMcp.includes(n);
    const plug = n.startsWith('plugin_') && (plugins ? ![...plugins].some(p => n.startsWith(`plugin_${p}_`)) : noUser);
    if (strict || plug) add('mcp', n, x, `drops the MCP server ${n} (${strict ? `mcp: ${profile.mcp}` : `a plugin server; ${plugWhy}`})`);
  }
  return out;
}


/**
 * What a profile drops that a role's files name: [{ what: skill | mcp | tool, name, file, why }] (the doctor's rows).
 * o: { role, files [paths: agent files, briefs], skills [names available], userSkills? [the ~/.claude/skills: without the user setup they
 * go too (Claude Code 2.1.334, probe P4; on 2.1.314 they loaded); plugin skills (name:skill) go with them] }. skills_off drops its names.
 */
export function profileDrops(profile, { role, files = [], skills = [], userSkills = [] } = {}) {
  const out = [], texts = files.map(f => [f, (() => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } })()]);
  const names = s => new RegExp(`(?<![\\w:-])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
  const lost = new Set([...(profile.skills === false ? skills : []), ...(profile.skills_off || []), ...(profile.user_setup === false ? [...skills.filter(s => s.includes(':')), ...userSkills] : [])]);
  for (const t of [...(profile.disallowed_tools || [])]) for (const [f, x] of texts) if (names(t).test(x)) out.push({ what: 'tool', name: t, file: f, why: `${profile.name} drops the ${t} tool; ${path.basename(f)} names it - role ${role}` });
  for (const s of lost) for (const [f, t] of texts) if (names(s).test(t)) out.push({ what: 'skill', name: s, file: f, why: `${profile.name} drops the skill ${s} (${profile.skills === false ? 'skills: false' : profile.skills_off?.includes(s) ? 'skills_off' : 'user_setup: false'}); ${path.basename(f)} names it - role ${role}` });
  if (profile.mcp === 'norn' || profile.mcp === 'none')
    for (const [f, t] of texts) for (const m of new Set([...t.matchAll(/mcp__([\w.-]+)/g)].map(x => x[1].split('__')[0]))) if (!(profile.mcp === 'norn' && m === 'norn'))
      out.push({ what: 'mcp', name: m, file: f, why: `${profile.name} keeps ${profile.mcp === 'norn' ? "only Norn's" : 'no'} MCP server; ${path.basename(f)} names mcp__${m} - role ${role}` });
  return out;
}

const mdIn = d => { try { return fs.readdirSync(d).filter(n => /\.md$/i.test(n)).map(n => path.join(d, n)); } catch { return []; } };
const skillsIn = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(d, e.name, 'SKILL.md'))).map(e => e.name); } catch { return []; } };
/**
 * norn doctor: one line per thing a non-full launch profile of project p drops that a role's files name (its agent files, the rules
 * read whole, the newest briefs), and one per tool / skill / subagent / MCP server it drops that the role's own runs called in the
 * last 7 days (a full role is not read). o: { home, claudeDir, projectsDir, now } -> [text]
 */
export function profileDoctorLines(p, { home = '', claudeDir = null, projectsDir = null, now = Date.now() } = {}) {
  const out = [], cfg = claudeDir || path.join(home, '.claude');
  const cut = PROFILE_ROLES.map(role => [role, profileOf(p.policy, role, { claudeDir: cfg })]).filter(([, pr]) => pr.name !== 'full'), userSkills = skillsIn(path.join(cfg, 'skills'));
  if (cut.length && p.state) {
    const used = toolsUsed(standingRuns(p.state, p, { projectsDir: projectsDir || path.join(cfg, 'projects'), now, days: 7 })), userAgents = userOnlyAgents(cfg, p.root);
    for (const [role, pr] of cut) for (const u of Object.values(used).filter(x => x.role === role))
      for (const d of droppedButUsed(pr, u, { userAgents, userSkills, keepMcp: keptMcp(p.policy) })) out.push(`${p.name}: called but dropped: ${d.why}`);
  }
  const skills = [...new Set([...skillsIn(p.install?.skills || ''), ...(p.root ? skillsIn(path.join(p.root, '.claude', 'skills')) : []), ...userSkills])];
  const briefs = p.briefs_dir ? mdIn(p.briefs_dir).map(f => [f, fs.statSync(f).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(0, 30).map(x => x[0]) : [];
  const agents = [...mdIn(p.install?.agents || ''), ...(p.root ? mdIn(path.join(p.root, '.claude', 'agents')) : [])];
  for (const role of PROFILE_ROLES) {
    const pr = profileOf(p.policy, role, { claudeDir: cfg });
    for (const x of pr.no_switch || []) out.push(`${p.name}: no switch: role ${role} ${x.key} ${x.name} - ${x.why}`);   // a full role's items apply too
    if (pr.name === 'full') continue;
    const files = [...(role === 'checkin' ? [p.checkin_extra, ...(p.rules_read_whole || [])].filter(Boolean) : role === 'chat' ? [] : [...agents, ...briefs])];
    const seen = new Set();
    for (const d of profileDrops(pr, { role, files, skills, userSkills })) { const k = `${d.what}:${d.name}`; if (seen.has(k)) continue; seen.add(k); out.push(`${p.name}: ${d.why}`); }
  }
  return out;
}

// ---------- context-breakdown S4: norn context probe - the switches of PLAN 4.1 measured on this PC's Claude Code ----------
// The 21 calibration launches of RUN-b-1455 (notes scripts/probe-launch.mjs) as a command: each one headless one-word launch (Haiku,
// --no-session-persistence: no session kept, about $0.03 for all), its turn 1 against its base launch. A probe whose target is not on
// this PC (no user plugin, no user skill) is skipped, never guessed. Kept: the CLI version, per probe its flags, turn 1, the
// delta and the COUNTS of the init event (tools, skills, agents, plugins, MCP servers) - names only in memory to pick the next targets.
export const PROBE_PROMPT = 'Reply with the single word: ok';
export const probeFile = stateHome => path.join(stateHome, 'context-probe.json');
const LEAN_BASE = ['--strict-mcp-config', '--setting-sources', 'project,local', '--exclude-dynamic-system-prompt-sections'];
const leanWith = (deny = []) => [...LEAN_BASE, '--disallowedTools', [...LEAN_DROP_TOOLS, ...deny].join(',')];
const settingsArg = o => ['--settings', JSON.stringify(o)];
const own = xs => (xs || []).filter(n => !String(n).includes(':'));
const accountSkill = n => String(n).startsWith('anthropic-skills:');   // an account-synced skill: skillOverrides switches it, a plugin's <plugin>:<skill> it does not
/** the probes: { id, what, base (the probe it is measured against), flags(ctx) -> [flags] | null (no target here), cwd?: 'empty' } */
export const LAUNCH_PROBES = [
  { id: 'P0', what: 'lean (the base of the lean probes)', base: null, flags: () => leanWith() },
  { id: 'P0b', what: 'lean again (turn 1 repeatable: delta 0)', base: 'P0', flags: () => leanWith() },
  { id: 'P1', what: 'a built-in tool off (--disallowedTools PowerShell)', base: 'P0', flags: () => leanWith(['PowerShell']) },
  { id: 'P2', what: 'two deferred tools off (ListAgents, ShareOnboardingGuide)', base: 'P0', flags: () => leanWith(['ListAgents', 'ShareOnboardingGuide']) },
  { id: 'P3', what: 'all skills off (--disable-slash-commands)', base: 'P0', flags: () => [...leanWith(), '--disable-slash-commands'] },
  { id: 'P4', what: 'the whole user setup (strict MCP only; the base of the user probes)', base: 'P0', flags: () => ['--strict-mcp-config'] },
  { id: 'P5', what: 'one user plugin off (enabledPlugins false)', base: 'P4', flags: c => (c.userPlugins[0] ? ['--strict-mcp-config', ...settingsArg({ enabledPlugins: { [c.userPlugins[0]]: false } })] : null) },
  { id: 'P6', what: 'the organisation plugins off too (enabledPlugins: expected no effect)', base: 'P5',
    flags: c => (c.userPlugins[0] && c.synced.length   // the organisation's own (syncedPlugins), not every plugin of P4: the built-in cc-plugin-* are no @synced ones
      ? ['--strict-mcp-config', ...settingsArg({ enabledPlugins: { [c.userPlugins[0]]: false, ...Object.fromEntries(c.synced.map(s => [`${s.name}@synced`, false])) } })] : null) },
  { id: 'P7', what: 'a Skill(name) deny rule (blocks the call only: expected no saving)', base: 'P0', flags: c => (own(c.seen.P0?.skills)[0] ? leanWith([`Skill(${own(c.seen.P0.skills)[0]})`]) : null) },
  { id: 'P7b', what: 'the same deny rule in --settings (expected no saving)', base: 'P0', flags: c => (own(c.seen.P0?.skills)[0] ? [...leanWith(), ...settingsArg({ permissions: { deny: [`Skill(${own(c.seen.P0.skills)[0]})`] } })] : null) },
  { id: 'P10', what: 'three subagent types off (Agent(type))', base: 'P0', flags: c => { const t = own(c.seen.P0?.agents).slice(0, 3); return t.length ? leanWith(t.map(x => `Agent(${x})`)) : null; } },
  { id: 'P14', what: 'lean + one plugin by --plugin-dir', base: 'P0', flags: c => (c.pluginDir ? [...leanWith(), '--plugin-dir', c.pluginDir] : null) },
  { id: 'P14b', what: 'lean + one organisation plugin by --plugin-dir (its synced folder)', base: 'P0', flags: c => (c.synced[0] ? [...leanWith(), '--plugin-dir', c.synced[0].dir] : null) },
  { id: 'P15', what: "the folder's CLAUDE.md excluded by glob (claudeMdExcludes)", base: 'P0', flags: c => (c.claudeMd ? [...leanWith(), ...settingsArg({ claudeMdExcludes: [`**/${path.basename(c.cwd)}/CLAUDE.md`] })] : null) },
  { id: 'P15b', what: "the folder's CLAUDE.md excluded by absolute path", base: 'P0', flags: c => (c.claudeMd ? [...leanWith(), ...settingsArg({ claudeMdExcludes: [c.claudeMd] })] : null) },
  { id: 'P15c', what: "the folder's CLAUDE.md and AGENTS.md excluded", base: 'P0', flags: c => (c.claudeMd ? [...leanWith(), ...settingsArg({ claudeMdExcludes: [c.claudeMd, c.claudeMd.replace(/CLAUDE\.md$/, 'AGENTS.md')] })] : null) },
  { id: 'P16', what: 'lean in an empty folder (no instruction file of its own)', base: 'P0', cwd: 'empty', flags: () => leanWith() },
  // every one, not three: some skills of the lean list are not in the model's skills list at all, so three of them off read 0 (2.1.335)
  { id: 'P17', what: 'every lean skill off (skillOverrides)', base: 'P0', flags: c => { const s = own(c.seen.P0?.skills); return s.length ? [...leanWith(), ...settingsArg({ skillOverrides: Object.fromEntries(s.map(n => [n, 'off'])) })] : null; } },
  { id: 'P18', what: 'every bundled skill off (disableBundledSkills)', base: 'P0', flags: () => [...leanWith(), ...settingsArg({ disableBundledSkills: true })] },
  { id: 'P19', what: 'the user and account-synced skills off (skillOverrides)', base: 'P4',
    flags: c => { const s = (c.seen.P4?.skills || []).filter(n => !(c.seen.P0?.skills || []).includes(n) && (own([n]).length || accountSkill(n))); return s.length ? ['--strict-mcp-config', ...settingsArg({ skillOverrides: Object.fromEntries(s.map(n => [n, 'off'])) })] : null; } },
  { id: 'P20', what: "a plugin's skills by skillOverrides (expected no effect)", base: 'P4',
    flags: c => { const s = (c.seen.P4?.skills || []).filter(n => String(n).includes(':') && !accountSkill(n)).slice(0, 3); return s.length ? ['--strict-mcp-config', ...settingsArg({ skillOverrides: Object.fromEntries(s.map(n => [n, 'off'])) })] : null; } },
];
/** one probe's stream-json answer -> { version, names { tools, skills, agents, plugins, mcp }, turn1, cost_usd } (names: memory only) */
export function probeAnswer(stdout) {
  const out = { version: null, names: null, turn1: null, cost_usd: null }, nm = v => (Array.isArray(v) ? v.map(x => String(typeof x === 'string' ? x : x?.name ?? x?.id ?? '')) : []);
  for (const l of String(stdout ?? '').split(/\r?\n/)) {
    let j; try { j = JSON.parse(l); } catch { continue; }   // a line that is not JSON (a CLI warning): not an event, the next line is read
    if (j?.type === 'system' && j.subtype === 'init') { out.version = j.claude_code_version ?? null; out.names = { tools: nm(j.tools), skills: nm(j.skills), agents: nm(j.agents), plugins: nm(j.plugins), mcp: nm(j.mcp_servers) }; }
    else if (j?.type === 'assistant' && j.message?.usage && out.turn1 === null) out.turn1 = usageCtx(j.message.usage);
    else if (j?.type === 'result') out.cost_usd = j.total_cost_usd ?? null;
  }
  return out;
}
/**
 * Run the probes with Claude Code `exe` in folder `cwd` (o.emptyDir: P16's), the user's plugins read from claudeDir; o.run(exe, args, cwd)
 * -> { status, stdout } (the spawn). Writes <stateHome>/context-probe.json. -> { at, version, model, cwd, rows [{ id, what, base, flags,
 * turn1, delta, exit, counts, cost_usd } | { id, what, skipped }] }
 */
export function contextProbe(stateHome, { exe, cwd: cwdIn, emptyDir: emptyIn, claudeDir, run = runProbe, model = 'haiku', now = Date.now() } = {}) {
  // the long real path: os.tmpdir() on Windows can be spelled with the 8.3 short name of a long home folder (LONGNA~1), and a launch whose cwd
  // is spelled so loads ~/.claude's skills and agents as a project folder above it (Claude Code 2.1.335: +951 on P16's empty folder)
  const real = d => { try { return fs.realpathSync.native(d); } catch { return d; } };   // a folder realpath cannot read: launched as given (the spawn names its failure)
  const cwd = real(cwdIn), emptyDir = emptyIn && real(emptyIn);
  const cfg = claudeDir || path.join(process.env.USERPROFILE || process.env.HOME || '', '.claude'), read = readJsonS;
  const userPlugins = Object.entries(read(path.join(cfg, 'settings.json'))?.enabledPlugins || {}).filter(([, v]) => v).map(([k]) => k);
  const pluginDir = userPlugins.map(id => read(path.join(cfg, 'plugins', 'installed_plugins.json'))?.plugins?.[id]?.[0]?.installPath).find(Boolean)?.replace(/\\/g, '/') ?? null;
  const md = path.join(cwd, 'CLAUDE.md'), ctx = { cwd, userPlugins, pluginDir, synced: syncedPlugins(cfg), claudeMd: fs.existsSync(md) ? md.replace(/\\/g, '/') : null, seen: {} };
  const rows = [], turn = {};
  for (const p of LAUNCH_PROBES) {
    const flags = p.flags(ctx);
    if (!flags) { rows.push({ id: p.id, what: p.what, skipped: 'no target on this PC' }); continue; }
    const r = run(exe, ['-p', PROBE_PROMPT, '--model', model, '--output-format', 'stream-json', '--verbose', '--no-session-persistence', ...flags], p.cwd === 'empty' ? emptyDir : cwd);
    const a = probeAnswer(r.stdout);
    if (a.names) ctx.seen[p.id] = a.names;
    turn[p.id] = a.turn1;
    const b = p.base ? turn[p.base] : null;
    rows.push({ id: p.id, what: p.what, base: p.base, flags: flags.join(' '), turn1: a.turn1, delta: a.turn1 != null && b != null ? a.turn1 - b : null, exit: r.status ?? null,
      version: a.version, counts: a.names ? Object.fromEntries(Object.entries(a.names).map(([k, v]) => [k, v.length])) : null, cost_usd: a.cost_usd });
  }
  const version = rows.find(r => r.version)?.version ?? null, out = { at: new Date(now).toISOString(), version, model, rows: rows.map(({ version: _v, ...r }) => r) };
  atomicWrite(probeFile(stateHome), JSON.stringify(out, null, 1), { dir: true });
  return out;
}
/** the default spawn of a probe: an npm shim resolved, 3 min at most, no input */
export function runProbe(exe, args, cwd) {
  const sp = resolveShim(exe, args), r = spawnSync(sp.exe, sp.args, { cwd, input: '', encoding: 'utf8', timeout: 180000, windowsHide: true, maxBuffer: 64 << 20 });
  return { status: r.status, stdout: r.stdout || '' };
}
/** the probe's table: one line per probe (turn 1, the delta against its base, what it switched) */
export function probeTable(res) {
  const n = v => (v == null ? '-' : v.toLocaleString('en-US')), d = v => (v == null ? '-' : (v > 0 ? '+' : '') + v.toLocaleString('en-US'));
  return [`Claude Code ${res.version ?? '?'} (${res.model}), ${res.at.slice(0, 16).replace('T', ' ')}Z`, `${'probe'.padEnd(6)} ${'turn 1'.padStart(8)} ${'delta'.padStart(8)}  vs    what`,
    ...res.rows.map(r => (r.skipped ? `${r.id.padEnd(6)} ${'-'.padStart(8)} ${'-'.padStart(8)}  -     ${r.what} (skipped: ${r.skipped})`
      : `${r.id.padEnd(6)} ${n(r.turn1).padStart(8)} ${d(r.delta).padStart(8)}  ${(r.base || '-').padEnd(5)} ${r.what}${r.exit ? ` (exit ${r.exit})` : ''}`))];
}
