// Harness adapter: Claude Code CLI (`claude -p`), also the path of every claude-compatible provider (GLM, Kimi, ...).
// Command lines are byte-same with the pre-H2 runs.mjs switch (tests/golden/commands/matrix.json).
import path from 'node:path';
import { readdirS, readdirA, existsS, existsA } from '../fsnap.mjs';
import { runTemp, tempNames } from '../scratch.mjs';
import { prompt, modeOf, readText, EMPTY, jsonObject, detectExe, HEADLESS_CORE, HEADLESS_HOOK_MAIL, feedFiles, logLine, oneLine, argSummary, located, promptArg, slimInput, clip, cut } from './common.mjs';
// a read-only helper (norn delegate, design sec. 3): no project agent file, no shell / edit / subagent tools, no MCP servers
export const CLAUDE_RO_NOPE = ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'Agent'];
const caps = { modes: ['write', 'read-only', 'no-tools'], resume: true, mcp: 'flag', output: 'final', usage: 'tokens+cost', skills: 'claude',
  fork: true, hooks: 'settings', resume_style: 'flag', noninteractive: '-p', chat: 'stream', chat_tools: 'prompt' };   // --fork-session, --settings, -r/--resume, -p/--print

/**
 * o: today's run spec ({ exe, promptText | brief/worktree/notes/resumes, agent, model, effort, session_id, project, lane, headless,
 * worktree, addDirs, readonly }) plus mode, mcp { name, command, args } and remote (bind to the owner's claude.ai: the
 * built-in claude executor only - a provider never).
 */
function command(o) {
  const mode = modeOf(o, 'claude', caps), ro = mode !== 'write', remote = !!o.remote;
  // proc-hygiene (4): the servers the project / lane names (profile.mcp_servers, launchpolicy.mcpServersOf) join Norn's own in one config
  const servers = { ...(o.profile?.mcp_servers || {}), ...(o.mcp ? { [o.mcp.name]: { command: o.mcp.command, args: o.mcp.args } } : {}) };
  const mcp = Object.keys(servers).length ? ['--mcp-config', JSON.stringify({ mcpServers: servers })] : [];
  const tools = mode === 'read-only' ? ['--disallowedTools', CLAUDE_RO_NOPE.join(','), ...mcp, '--strict-mcp-config']
    : mode === 'no-tools' ? ['--tools', '', ...mcp, '--strict-mcp-config'] : mcp.length ? [...mcp, '--strict-mcp-config'] : [];
  const extra = mergeArgs(tools, profileArgs(o.profile));   // META-STANDING-CONTEXT R1: before `tools` is spread (it may merge into it)
  const p = promptArg(prompt(o), { brief: o.brief });   // a long prompt: `claude -p` with no prompt argument reads it from stdin
  return { exe: o.exe, stdin: null, stdout: 'final', parse: 'claude', ...p.fields, args: [
    '-p', ...p.arg, ...(o.agent && !ro ? ['--agent', o.agent] : []),
    ...tools, '--model', o.model, '--effort', o.effort, ...(o.resumeSid ? ['--resume', o.resumeSid] : ['--session-id', o.session_id]),
    '--permission-mode', 'bypassPermissions', ...(remote ? ['--remote-control', `${o.project || 'norn'}-${o.lane}`] : []), '--output-format', 'json',
    ...(o.headless ? ['--append-system-prompt', o.headless] : []), ...[o.worktree, ...(o.addDirs || []), ...(o.scope && o.notes ? [path.dirname(path.resolve(o.notes))] : []), ...(o.scope && o.resultDir ? [o.resultDir] : []), ...(o.scope && o.state && existsS(runTemp(o)) ? tempNames(o) : [])].flatMap(d => ['--add-dir', d]),
    '--settings', JSON.stringify(runSettings(o)),
    ...extra] };
}
// the profile's flags after a command's own: --strict-mcp-config once, one --disallowedTools list (merged into the command's own)
function mergeArgs(own, extra) {
  const out = [];
  for (let i = 0; i < extra.length; i++) {
    const a = extra[i], j = own.indexOf(a);
    if (a === '--strict-mcp-config' && j >= 0) continue;
    if (a === '--disallowedTools' && j >= 0) { own[j + 1] = [...new Set([...own[j + 1].split(','), ...extra[i + 1].split(',')])].join(','); i++; continue; }
    out.push(a);
  }
  return out;
}
// META-STANDING-CONTEXT R1: a launch profile's switches (launchpolicy.mjs PROFILE_DEFAULTS; data in policy.launch) -> Claude Code 2.1.3xx
// flags. "full" (no switch) adds nothing: today's launch, byte-same. Never --bare: it never reads the OAuth login (a subscription).
export function profileArgs(p) {
  if (!p) return [];
  if (p.bare) throw new Error('launch profile ' + (p.name || '?') + ': never --bare (it never reads the OAuth login - a subscription session fails)');
  return [...(p.mcp === 'norn' || p.mcp === 'none' ? ['--strict-mcp-config'] : []), ...(p.user_setup === false ? ['--setting-sources', 'project,local'] : []),
    ...(p.skills === false ? ['--disable-slash-commands'] : []), ...(p.dynamic_prompt === false ? ['--exclude-dynamic-system-prompt-sections'] : []),
    ...(p.tools ? ['--tools', p.tools.join(',')] : []),
    // context-breakdown S4 (PLAN 4.1): a subagent type rides the deny list as Agent(<type>) (P10: it leaves the agent list)
    ...(p.disallowed_tools || p.agent_types_off?.length ? ['--disallowedTools', [...(p.disallowed_tools || []), ...(p.agent_types_off || []).map(t => `Agent(${t})`)].join(',')] : []),
    ...(p.plugin_dirs || []).flatMap(d => ['--plugin-dir', d]),   // a plugin loaded without the user setup (P14)
    ...(p.agents ? ['--agents', JSON.stringify(p.agents)] : [])];   // the user-level agent inline when the user setup is off (standing.inlineAgent)
}
/** context-breakdown S4 (PLAN 4.1): the profile's switches that are Claude Code settings, for the launch's one --settings JSON: skills_off
 *  -> skillOverrides off (P17, P19; a plugin's skill is not affected: P20), plugins_enabled -> enabledPlugins (P5), claude_md_excludes ->
 *  claudeMdExcludes (P15). None set = {} (the JSON of before, byte-same). */
export function profileSettings(p) {
  return { ...(p?.skills_off?.length ? { skillOverrides: Object.fromEntries(p.skills_off.map(n => [n, 'off'])) } : {}),
    ...(p?.plugins_enabled ? { enabledPlugins: p.plugins_enabled } : {}), ...(p?.claude_md_excludes?.length ? { claudeMdExcludes: p.claude_md_excludes } : {}) };
}
// META-GTP-MAIL delivery (a): the launcher's PostToolUse hook (--settings JSON; merged with the user's settings) - its stdout
// (hookSpecificOutput.additionalContext) reaches the model at the next tool round; no mail = no output
// META-DOD 2: a guarded run's scope part (scope.mjs scopeSettings: deny rules, the write block, the PreToolUse hook) rides the same JSON;
// its NOTES folder is a working directory (the write block would refuse the NOTES otherwise)
// NO_ATTRIBUTION: the owner forbids Co-Authored-By / "Generated with Claude Code" lines in commits and PRs (2026-06-22). A lean run loads no
// user settings (launchpolicy.mjs user_setup: false), so the user's own attribution setting never reached a worker: every run says it here
export const NO_ATTRIBUTION = { commit: '', pr: '' };
// context-breakdown S4: the profile's settings switches join the same JSON (one --settings per launch)
const runSettings = o => { const m = o.mail_hook ? mailSettings(o.mail_hook) : { hooks: {} };
  return envUp({ ...(o.scope ? { ...o.scope, hooks: { ...o.scope.hooks, ...m.hooks } } : m), attribution: NO_ATTRIBUTION, ...profileSettings(o.profile) }); };
// RM-a-95 S5: a counted run's cov norn-hook entry (rustbin.mjs hookEntry) carries the env that names its LLVM profile. Claude Code passes
// a hook the session's env and not an entry's own (measured on 2.1.340), so it goes up to the settings' env; no entry with one: unchanged
function envUp(s) {
  let env = null;
  const hooks = Object.fromEntries(Object.entries(s.hooks).map(([ev, gs]) => [ev, gs.map(g => (g.hooks ? { ...g, hooks: g.hooks.map(({ env: e, ...h }) => { if (e) env = { ...env, ...e }; return h; }) } : g))]));
  return env ? { ...s, hooks, env } : s;
}
// hook-fast S1: not after Read / Grep / Glob - a worker's most frequent calls; their mail waits for its next other call. Claude Code
// tests a matcher that is not a plain name list as a RegExp against the tool name (seen on 2.1.329: Read, Glob, Grep skipped, Bash hit)
export const MAIL_MATCHER = '^(?!(?:Read|Grep|Glob)$)';
export const mailSettings = hook => ({ hooks: { PostToolUse: [{ matcher: MAIL_MATCHER, hooks: [hook] }] } });

/** doctor --probe: the CLI path without --remote-control, the agent kept (proves it resolves), no shell / edit tools or MCP, 1 turn. */
function probe(o) {
  const c = command({ ...o, mode: 'write', readonly: false, remote: false, mcp: null });
  c.args.push('--disallowedTools', CLAUDE_RO_NOPE.join(','), '--strict-mcp-config', '--max-turns', '1');
  return c;
}

/**
 * settings-models S4: the models this login is offered, asked without a turn - the `initialize` control request of stream-json mode
 * (Agent SDK SDKControlInitializeResponse.models). No user message is written, so no model turn runs and no plan usage is spent; stdin
 * closes after the request and the CLI exits once it has answered. No hooks, MCP servers or slash commands load; the user settings do
 * (measured 2026-12-01 on 2.1.333: without them the list names `claude-fable-5-2` where a launch, which loads them, has the alias `fable`).
 */
export const MODELS_REQUEST = JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }) + '\n';
function models(o) {
  return { exe: o.exe, timeout_ms: 20000, stdin: MODELS_REQUEST, args: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
    ...profileArgs({ mcp: 'none', skills: false }), '--settings', JSON.stringify({ disableAllHooks: true })] };
}
/**
 * The `initialize` answer -> { models: [{ id, label, alias_of?, efforts, hidden }], aliases { alias: id } }, or null (not that shape:
 * the source reads down). Only `models` is read: the answer's account block is never kept. An entry whose value is not its
 * resolvedModel is an alias (`default`, `opus`, ...).
 */
export function parseModels(text) {
  for (const l of String(text ?? '').split(/\r?\n/)) {
    const j = jsonObject(l.trim()), ms = j?.type === 'control_response' ? j.response?.response?.models : undefined;
    if (ms === undefined) continue;
    if (!Array.isArray(ms) || !ms.length || !ms.every(m => typeof m?.value === 'string' && m.value && (m.resolvedModel === undefined || typeof m.resolvedModel === 'string'))) return null;
    const list = ms.map(m => { const to = m.resolvedModel || m.value;
      return { id: m.value, label: String(m.displayName ?? m.value), ...(to !== m.value ? { alias_of: to } : {}), efforts: Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.map(String) : [], hidden: false }; });
    return { models: list, aliases: Object.fromEntries(list.filter(m => m.alias_of).map(m => [m.id, m.alias_of])) };
  }
  return null;
}

const num = v => (Number.isFinite(v) ? v : null);
const n0 = v => (Number.isFinite(v) ? v : 0);
/**
 * usage-context S7a: a final's modelUsage -> { model, models }. model = the billed key of the model the run was started on (asked: an alias or an
 * id; the subagents' can cost more: 11 runs on Fable stood as Opus runs), else the key whose costUSD is largest (a Haiku helper listed first
 * named the wrong main model on 5 of 430 runs; no $ anywhere = the first key). models = one row per canonicalModel
 * { usd, input, cache_read, cache_create, output, thinking } (two keys of one model, a window alias, add up). parse and endData both read it.
 */
export function modelSplit(j, asked = null) {
  const mu = Object.entries(j?.modelUsage || {}).filter(([, u]) => u && typeof u === 'object');
  if (!mu.length) return { model: null, models: null };
  const models = {};
  for (const [k, u] of mu) {
    const r = models[u.canonicalModel || k] ??= { usd: 0, input: 0, cache_read: 0, cache_create: 0, output: 0, thinking: 0 };
    r.usd += n0(u.costUSD); r.input += n0(u.inputTokens); r.cache_read += n0(u.cacheReadInputTokens); r.cache_create += n0(u.cacheCreationInputTokens); r.output += n0(u.outputTokens); r.thinking += n0(u.thinkingTokens);
  }
  const own = asked ? mu.filter(([k]) => k.includes(asked.replace(/\[1m\]$/i, ''))) : [];
  return { model: (own.length ? own : mu).reduce((a, b) => (n0(b[1].costUSD) > n0(a[1].costUSD) ? b : a))[0], models };
}
/** normalized: { session_id, model, is_error, usage { input, cache_read, cache_write, output }, cost_usd } */
function parse(text) {
  let j;
  try { j = JSON.parse(text); } catch { return EMPTY(); }
  if (!j || typeof j !== 'object') return EMPTY();
  const u = j.usage;
  return { session_id: j.session_id ?? null, model: modelSplit(j).model, is_error: j.is_error ?? null,
    usage: u ? { input: num(u.input_tokens), cache_read: num(u.cache_read_input_tokens), cache_write: num(u.cache_creation_input_tokens), output: num(u.output_tokens) } : null,
    cost_usd: j.total_cost_usd ?? null };
}

/**
 * the run `end` record fields: the raw claude usage (not parse's normalised one: the records keep what claude wrote) + cost_usd when
 * known + settings-models S6: model = the id the run resolved to when the final names one (asked: the model it was started on) + usage-context
 * S7a: models, the per-model split (modelSplit, the rule parse reads too)
 */
function endData({ final, model: asked }) {
  const j = jsonObject(readText(final)), { model, models } = modelSplit(j, asked);
  return { usage: j?.usage ?? null, ...(j?.total_cost_usd != null ? { cost_usd: j.total_cost_usd } : {}), ...(model ? { model, models } : {}) };
}

/** projects_dir/<any>/<sid>.jsonl (D8) or null. */
export function findTranscript(projectsDir, sid) {
  if (!projectsDir || !sid) return null;
  for (const d of readdirS(projectsDir)) { const f = path.join(projectsDir, d.name, sid + '.jsonl'); if (existsS(f)) return f; }   // META-DASH-ASYNC R1: snapshot-aware
  return null;
}
/** findTranscript on fs.promises (primes the snapshot the sync form then reads) */
export async function findTranscriptA(projectsDir, sid) {
  if (!projectsDir || !sid) return null;
  const fs_ = (await readdirA(projectsDir)).map(d => path.join(projectsDir, d.name, sid + '.jsonl'));
  const has = await Promise.all(fs_.map(existsA));
  return fs_.find((_, i) => has[i]) ?? null;
}

export const usageCtx = u => (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
const resultText = b => typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map(x => x?.text ?? '').join('\n') : '';
/**
 * One transcript record -> normalised events (LANE-MAP-DESIGN 2). The human prompt (the brief) and thinking are not events.
 * RM-36: a tool event carries its input (slimInput), a result its text (clip), a text event its words (cut), a TodoWrite step
 * its whole list - the activity view (dash/activity.mjs) is derived from these.
 */
export function transcriptEvents(text) {
  const j = JSON.parse(text), ts = j.timestamp ?? null, m = j.message;
  if (j.type === 'assistant' && m && Array.isArray(m.content)) {
    const out = [];
    for (const b of m.content) {
      if (b?.type === 'text' && String(b.text ?? '').trim()) out.push({ ts, kind: 'text', summary: oneLine(b.text), text: cut(String(b.text).trim(), 2000) });
      else if (b?.type === 'tool_use' && b.name === 'TodoWrite') {
        const todos = slimInput(b.input).todos || [], t = todos.find(x => x.status === 'in_progress');
        out.push({ ts, kind: 'step', name: 'TodoWrite', summary: t ? oneLine(t.activeForm || t.content) : `plan: ${todos.filter(x => x.status === 'completed').length} of ${todos.length} done`, todos });
      } else if (b?.type === 'tool_use') out.push({ ts, kind: 'tool', name: String(b.name ?? 'tool'), id: b.id ?? null, summary: argSummary(b.input), input: slimInput(b.input) });
    }
    if (m.usage) { const ctx = usageCtx(m.usage); out.push({ ts, kind: 'usage', summary: `context ${Math.round(ctx / 1000)}k`, ctx }); }
    return out;
  }
  if (j.type === 'user' && Array.isArray(m?.content))
    return m.content.filter(b => b?.type === 'tool_result').map(b => ({ ts, kind: b.is_error ? 'error' : 'tool', id: b.tool_use_id ?? null, done: true,
      summary: b.is_error ? oneLine(resultText(b).replace(/<\/?tool_use_error>/g, '')) : '', text: clip(resultText(b)) }));
  return [];
}

/**
 * META-CONTROLLER C0 (SPEC sec. 1): one stream-json line of a chat session -> Norn's normalised chat events:
 * session { session_id, model, permission_mode, mcp [{ name, status }] } | text { text } | tool { name, id, input } |
 * result { id, is_error, text, permission? { decision, source } } | usage { ctx } | turn { ok, subtype, session_id, cost_usd, denials, error? }.
 * rate { event } (the raw rate_limit_event: model-limits S3a, liveusage.mjs reads the weekly window). Hooks and progress lines are no events.
 * taken { text } (W3: the CLI's echo of a message it took, --replay-user-messages; chat.mjs counts the owed turns by it).
 * controller-window L1: the --include-partial-messages lines (stream_event) -> the LIVE events of common.mjs: piece, thinking on (its block
 * starts; off = its whole block, which the CLI writes before the block's stop), tool_start. A subagent's partial lines are none.
 */
export function chatEvents(line) {
  const j = jsonObject(line), m = j?.message;
  if (!j) return [];
  if (j.type === 'stream_event') return j.parent_tool_use_id ? [] : liveEvents(j.event);
  if (j.type === 'system' && j.subtype === 'init')
    return [{ kind: 'session', session_id: j.session_id ?? null, model: j.model ?? null, permission_mode: j.permissionMode ?? null,
      mcp: (j.mcp_servers || []).map(s => ({ name: s.name, status: s.status })), ...(Array.isArray(j.slash_commands) ? { commands: j.slash_commands.map(String) } : {}) }];
  if (j.type === 'assistant' && Array.isArray(m?.content)) {
    const out = m.content.flatMap(b => b?.type === 'text' && String(b.text ?? '').trim() ? [{ kind: 'text', text: b.text }]
      : b?.type === 'tool_use' ? [{ kind: 'tool', name: String(b.name ?? 'tool'), id: b.id ?? null, input: b.input ?? {} }]
      : THINKING.has(b?.type) ? [{ kind: 'thinking', on: false }] : []);
    // R1: a local command's reply (/context ...) is a synthetic line with all-zero usage - no model call, so no context reading
    if (m.usage && usageCtx(m.usage) > 0) out.push({ kind: 'usage', ctx: usageCtx(m.usage) });
    return out;
  }
  // W3: --replay-user-messages - the CLI echoes a message from stdin when it takes it (a turn's start, a mid-turn one at the next step;
  // a local slash command is not echoed, MEASURED): the echo carries the line's words as written
  if (j.type === 'user' && j.isReplay) { const c = m?.content; return [{ kind: 'taken', text: typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => b?.type === 'text' ? b.text ?? '' : '').join('') : '' }]; }
  if (j.type === 'user' && Array.isArray(m?.content)) {
    const decided = new Map((j.tool_result_meta || []).filter(x => x?.permission_decision).map(x => [x.id, x.permission_decision]));
    return m.content.filter(b => b?.type === 'tool_result').map(b => {
      const p = decided.get(b.tool_use_id);
      return { kind: 'result', id: b.tool_use_id ?? null, is_error: !!b.is_error, text: resultText(b), ...(p ? { permission: { decision: p.decision, source: p.source } } : {}) };
    });
  }
  if (j.type === 'rate_limit_event') return [{ kind: 'rate', event: j }];
  if (j.type === 'result') {
    const ok = !j.is_error && j.subtype === 'success';
    // C5: the turn's own token use (result.usage sums the turn's model calls; the assistant lines repeat a call's usage per content
    // block, so they are no token count) - cost_usd stays the CLI's per-process running total (the cost line takes deltas)
    const u = j.usage && typeof j.usage === 'object' ? { usage: { input: num(j.usage.input_tokens), cache_read: num(j.usage.cache_read_input_tokens),
      cache_write: num(j.usage.cache_creation_input_tokens), output: num(j.usage.output_tokens) } } : {};
    return [{ kind: 'turn', ok, subtype: j.subtype ?? null, session_id: j.session_id ?? null, cost_usd: j.total_cost_usd ?? null,
      denials: (j.permission_denials || []).length, ...u, ...(ok ? {} : { error: String(j.result ?? j.subtype ?? '') }) }];
  }
  return [];
}
const THINKING = new Set(['thinking', 'redacted_thinking']);
// one partial-message event of the model API stream -> live events (a tool's input pieces and the message frame lines are none)
function liveEvents(e) {
  if (e?.type === 'content_block_delta') return e.delta?.type === 'text_delta' && e.delta.text ? [{ kind: 'piece', text: e.delta.text }] : [];
  const b = e?.type === 'content_block_start' ? e.content_block : null;
  if (THINKING.has(b?.type)) return [{ kind: 'thinking', on: true }];
  if (b?.type === 'tool_use') return [{ kind: 'tool_start', id: b.id ?? null, name: String(b.name ?? 'tool') }];
  return [];
}

/**
 * META-CONTROLLER C1 (SPEC sec. 1 + 3; C0 facts 1 + 4): the owner's controller chat = ONE long-lived process, stream-json in and out,
 * stdin kept open (one user line per message), a fresh session by --session-id, a later process on the same thread by --resume.
 * Read-only file tools (the shell / edit / subagent tools refused), MCP only from --mcp-config and its tools allowed without a prompt
 * (C3 adds the approval tool). o: { exe, model, effort, session_id, resume?, mcp? { name, command, args }, system? (the role pack),
 * cwd, addDirs?, rawShell? off | ask | on (C5 Settings: off = the shell / edit tools refused by flag; ask / on = they reach the permission
 * prompt, where norn_approve shows a card or allows), readGuard (chatact chatReadSettings: the read hook), tools (chatact chatTools: the
 * built-in tools it may offer, one --tools; a launch profile's tools narrow it, never widen it) } -> { exe, args, cwd, stdin: 'stream' }.
 */
function chatCommand(o) {
  if (!o.session_id) throw new Error('chat needs a session_id');
  if (!o.readGuard?.hooks?.PreToolUse) throw new Error('chat needs its read hook (readGuard: chatact chatReadSettings) - no chat starts without it');
  if (!Array.isArray(o.tools)) throw new Error('chat needs its allow list of built-in tools (tools: chatact chatTools) - no chat starts without it');
  // F6: a deny list ages with every CLI release (2.1.346 offered some twenty tools Norn never named); --tools offers these alone
  const allow = o.profile?.tools ? o.tools.filter(t => o.profile.tools.includes(t)) : o.tools;
  // META-CONTROLLER C3: every prompt of the CLI goes to the owner's approval card (C0 fact 2: the tool is called in -p mode)
  const mcp = o.mcp ? ['--mcp-config', JSON.stringify({ mcpServers: { [o.mcp.name]: { command: o.mcp.command, args: o.mcp.args } } }), '--allowedTools', `mcp__${o.mcp.name}`,
    '--permission-prompt-tool', `mcp__${o.mcp.name}__norn_approve`] : [];
  const chatOwn = [...(o.rawShell && o.rawShell !== 'off' ? [] : ['--disallowedTools', CLAUDE_RO_NOPE.join(',')]), '--tools', allow.join(','), ...mcp, '--strict-mcp-config'], chatExtra = mergeArgs(chatOwn, profileArgs(o.profile && { ...o.profile, tools: null }));   // the chat is always strict
  // L1: --include-partial-messages streams each text piece as it is written, and the turn's result line then comes on time (PLAN 2.2);
  // W3: --replay-user-messages echoes each message as the CLI takes it (chatEvents' taken: the moment a message written mid-turn goes in)
  return { exe: o.exe, cwd: o.cwd, stdin: 'stream', args: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
    '--model', o.model, '--effort', o.effort, ...(o.resume ? ['--resume', o.session_id] : ['--session-id', o.session_id]),
    ...chatOwn, ...(o.system ? ['--append-system-prompt', o.system] : []),
    ...(o.addDirs || []).flatMap(d => ['--add-dir', d]), ...chatExtra, ...chatSettings(o)],
    // a tier-2 call waits up to 30 min for the owner's tap: the CLI's MCP tool timeout must outlast it
    ...(o.mcp ? { env: { MCP_TOOL_TIMEOUT: String(CHAT_TOOL_TIMEOUT_MS) } } : {}) };
}
const CHAT_TOOL_TIMEOUT_MS = 35 * 60000;
// chat-read-guard S1: one --settings per chat - the profile's settings switches and o.readGuard, the read hook (chatact chatReadSettings:
// every call of the CLI's read tools is judged, inside the working folders too). The caller gives it: chatact.mjs reaches models.mjs,
// which reads this adapter at load, so this module cannot import it
const chatSettings = o => ['--settings', JSON.stringify({ ...profileSettings(o.profile), ...o.readGuard })];

/**
 * Live feed: the run's transcript <projects_dir>/<proj>/<session_id>.jsonl, incremental by byte offset; a run without one
 * (a check-in, a provider that writes none) tails its log instead. env: { projectsDir, memo }.
 */
async function feed(run, cursor, env = {}) {   // META-DASH-ASYNC R1: every lookup + read on fs.promises (the dash polls it)
  const d = run.data || {}, end = run.end || {};
  const file = end.transcript || d.transcript || await located(env, 'transcript', () => findTranscriptA(env.projectsDir, d.session_id));
  if (file && await existsA(file)) return feedFiles([['transcript', file]], cursor, transcriptEvents, env);
  return feedFiles([['log', d.log]], cursor, logLine, env);
}

// META-INSTRUCTIONS R1: the files Claude Code loads by itself (code.claude.com/docs memory): the repo's CLAUDE.md, CLAUDE.local.md and
// .claude/CLAUDE.md at the session root every session, nested ones when the session reads files under them (on demand), the user's
// <config dir>/CLAUDE.md every session; a `@path` line imports that file into the importer's load. --agent <role> loads one agent file.
export const instructions = { family: 'claude', label: 'Claude Code', repo: ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'],
  user: ['${claude_config}/CLAUDE.md'], imports: true, agents: '.claude/agents', skills: '.claude/skills',
  verified: { version: '2.1.314', date: '2026-11-14', source: 'code.claude.com/docs memory (META-PRACTICE-P1 check 23: re-check on a CLI update)' } };

export const finalText = raw => { try { const j = JSON.parse(raw); return j && typeof j === 'object' ? String(j.result ?? '') : null; } catch { return null; } };
const mcpInstall = ({ name, scope, setup, command: cmd, args }) => [['claude', 'mcp', 'add', '--scope', scope || (setup ? 'user' : 'local'), name, '--', cmd, ...args]];

export default {
  family: 'claude', vendor: 'Anthropic', finalExt: '.json', needsSessionId: true, hasCtxMarks: true, appendsSystem: true,   // appendsSystem: --append-system-prompt carries o.headless (a dwarf's memory rides it: lessons.mjs withMemory)
  caps, instructions, mailHook: true, command, profileArgs, profileSettings, probe, models, parseModels, parse, finalText, endData, feed, chatCommand, chatEvents, mcpInstall,
  detect: machine => detectExe(machine?.claude?.exe),
  headless: HEADLESS_CORE + HEADLESS_HOOK_MAIL + ' Tools: Claude Code tools; Bash is Git Bash (POSIX). Never end a turn waiting for a background job (it dies with you).',
};
