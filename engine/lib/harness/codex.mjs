// Harness adapter: Codex CLI (`codex exec`, brief on stdin, final message to -o, banner + "tokens used" in the log).
// tests/golden/commands/matrix.json pins its command lines.
import path from 'node:path';
import { readdirS, readdirA } from '../fsnap.mjs';
import { scratchRoot } from '../scratch.mjs';
import { briefInput, modeOf, readText, readHeadA, detectExe, HEADLESS_CORE, HEADLESS_MAIL, feedFiles, logLine, oneLine, argSummary, located, jsonObject, plainText } from './common.mjs';

const caps = { modes: ['write', 'read-only'], resume: true, mcp: 'flag', output: 'log', usage: 'tokens', skills: 'agents',
  fork: true, hooks: 'settings', resume_style: 'subcommand', chat: 'none', noninteractive: 'exec' };   // codex exec fork | resume, features: hooks stable

// an openai-compatible executor (DEC-622): a Codex custom model provider by -c overrides; the key is read by Codex from the env
// var NAMED env_key (never written here); wire_api default "responses"
function providerArgs(o) {
  const p = o.provider;
  if (p?.type !== 'openai-compatible') return [];
  const n = o.executor, q = JSON.stringify, at = `model_providers.${n}`;
  return ['-c', `model_provider=${q(n)}`, '-c', `${at}.name=${q(n)}`, '-c', `${at}.base_url=${q(p.base_url)}`,
    '-c', `${at}.env_key=${q(p.api_key_env)}`, '-c', `${at}.wire_api=${q(p.wire_api || 'responses')}`];
}

/** o: { exe, brief, model, effort, final, writable_roots, sandbox?, readonly | mode, mcp, provider? (an openai-compatible entry) }
 *  sandbox 'off' (the project's executors.<name>.sandbox): a writing run gets no OS sandbox (danger-full-access), as a claude
 *  run has none: it may then launch a browser and write the repo's shared index; Norn's scope hook still bounds it */
function command(o) {
  // a run's own commands write beside the worktree and the lane's temp folder too: in its result directory (`norn done`), in Norn's scratch folder (`norn tests run`, the slop check), and in
  // the state and the repository's .git, which the project names in its writable_roots
  const mode = modeOf(o, 'codex', caps), roots = [...(o.writable_roots || []), ...(o.resultDir ? [o.resultDir] : []), scratchRoot()];
  const sandbox = mode === 'read-only' ? ['-s', 'read-only'] : o.sandbox === 'off' ? ['-s', 'danger-full-access']
    : ['-s', 'workspace-write', '-c', `sandbox_workspace_write.writable_roots=${JSON.stringify(roots)}`, '-c', 'sandbox_workspace_write.network_access=true'];
  // per-run MCP attach: -c overrides of [mcp_servers.<name>]; a JSON string / array is valid TOML, here and above
  const mcp = o.mcp ? ['-c', `mcp_servers.${o.mcp.name}.command=${JSON.stringify(o.mcp.command)}`, '-c', `mcp_servers.${o.mcp.name}.args=${JSON.stringify(o.mcp.args || [])}`] : [];
  const { brief, fields } = briefInput(o, true);
  return { exe: o.exe, stdin: brief, ...fields, stdout: 'log', parse: 'codex', args: [
    'exec', '--skip-git-repo-check', '--disable', 'code_mode', '-m', o.model, '-c', `model_reasoning_effort="${o.effort}"`, ...providerArgs(o), ...sandbox, ...mcp, '-o', o.final, '-'] };
}

// the pre-H2 parser: banner fields between the first two "--------" lines + the last "tokens used" count
export function parseCodexLog(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const seps = lines.reduce((a, l, i) => (l === '--------' ? [...a, i] : a), []);
  const banner = seps.length >= 2 ? lines.slice(seps[0] + 1, seps[1]) : [];
  const field = k => { const l = banner.find(x => x.startsWith(k + ': ')); return l ? l.slice(k.length + 2).trim() : null; };
  let tokens = null;
  for (let i = lines.length - 2; i >= 0; i--) if (lines[i].trim() === 'tokens used' && /^[\d,]+$/.test(lines[i + 1].trim())) { tokens = Number(lines[i + 1].trim().replace(/,/g, '')); break; }
  return { model: field('model'), effort: field('reasoning effort'), session_id: field('session id'), tokens };
}

/** normalized: the log has only a total -> usage { input/cache_read/cache_write/output null, total } */
function parse(text) {
  const c = parseCodexLog(text);
  return { session_id: c.session_id, model: c.model, is_error: null,
    usage: c.tokens === null ? null : { input: null, cache_read: null, cache_write: null, output: null, total: c.tokens }, cost_usd: null };
}

/** the run `end` record fields (records schema unchanged) */
function endData({ log }) {
  const c = parseCodexLog(readText(log));
  return { tokens: c.tokens, usage: c.tokens === null ? null : { tokens: c.tokens },
    ...(c.model ? { model: c.model } : {}), ...(c.effort ? { effort: c.effort } : {}), ...(c.session_id ? { codex_session: c.session_id } : {}) };
}

/** <codex sessions>/YYYY/MM/DD/rollout-<ts>-<sid>.jsonl, newest day first, or null. */
export function findRollout(sessionsDir, sid) {
  if (!sessionsDir || !sid) return null;
  const want = `-${sid}.jsonl`;
  const walk = d => {   // META-DASH-ASYNC R1: snapshot-aware (findRolloutA primes the same walk)
    const ents = [...readdirS(d)].sort((a, b) => (a.name < b.name ? 1 : -1));
    for (const e of ents) if (e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith(want)) return path.join(d, e.name);
    for (const e of ents) if (e.isDirectory()) { const f = walk(path.join(d, e.name)); if (f) return f; }
    return null;
  };
  return walk(sessionsDir);
}
/** findRollout on fs.promises (the same walk, newest day first; primes the snapshot the sync form then reads) */
export async function findRolloutA(sessionsDir, sid) {
  if (!sessionsDir || !sid) return null;
  const want = `-${sid}.jsonl`;
  const walk = async d => {
    const ents = [...await readdirA(d)].sort((a, b) => (a.name < b.name ? 1 : -1));
    for (const e of ents) if (e.isFile() && e.name.startsWith('rollout-') && e.name.endsWith(want)) return path.join(d, e.name);
    for (const e of ents) if (e.isDirectory()) { const f = await walk(path.join(d, e.name)); if (f) return f; }
    return null;
  };
  return walk(sessionsDir);
}

// the exec tool's input is a script: its first cmd / command string literal is what it runs
function scriptSummary(s) {
  const m = String(s ?? '').match(/\b(?:cmd|command)\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (m) { try { return oneLine(JSON.parse(`"${m[1]}"`), 80); } catch { return oneLine(m[1], 80); } }
  return argSummary(String(s ?? ''));
}
function parseArgs(a) { if (typeof a !== 'string') return a; try { return JSON.parse(a); } catch { return a; } }
const outputs = new Set(['function_call_output', 'custom_tool_call_output']);
/** One rollout record -> normalised events (LANE-MAP-DESIGN 2); session / world / developer records are not events. */
export function rolloutEvents(text) {
  const j = JSON.parse(text), ts = j.timestamp ?? null, p = j.payload;
  if (!p || typeof p !== 'object') return [];
  if (j.type === 'response_item') {
    if (p.type === 'function_call') return [{ ts, kind: 'tool', name: p.namespace ? `${p.namespace}.${p.name}` : String(p.name ?? 'tool'), id: p.call_id ?? null, summary: argSummary(parseArgs(p.arguments)) }];
    if (p.type === 'custom_tool_call') return [{ ts, kind: 'tool', name: String(p.name ?? 'tool'), id: p.call_id ?? null, summary: scriptSummary(p.input) }];
    if (outputs.has(p.type)) return [{ ts, kind: 'tool', id: p.call_id ?? null, done: true, summary: '' }];
    if (p.type === 'message' && p.role === 'assistant') {
      const t = (p.content || []).map(c => c?.text ?? '').join('\n');
      return t.trim() ? [{ ts, kind: 'text', summary: oneLine(t) }] : [];
    }
    if (p.type === 'reasoning') {
      const t = (p.summary || []).map(c => c?.text ?? '').join('\n').replace(/\*\*/g, '');
      return t.trim() ? [{ ts, kind: 'step', summary: oneLine(t) }] : [];
    }
    return [];
  }
  if (j.type === 'event_msg' && p.type === 'token_count' && Number.isFinite(p.info?.last_token_usage?.total_tokens)) {
    const ctx = p.info.last_token_usage.total_tokens;
    return [{ ts, kind: 'usage', summary: `context ${Math.round(ctx / 1000)}k`, ctx, ...(Number.isFinite(p.info.model_context_window) ? { window: p.info.model_context_window } : {}) }];
  }
  if (j.type === 'event_msg' && p.type === 'error') return [{ ts, kind: 'error', summary: oneLine(p.message ?? 'error') }];
  return [];
}

/**
 * Live feed: the rollout <codex sessions>/.../rollout-*-<sid>.jsonl (session id from the run end or the log banner); before the
 * banner names a session, the run log itself. env: { codexDir, memo }.
 */
async function feed(run, cursor, env = {}) {   // META-DASH-ASYNC R1: every lookup + read on fs.promises (the dash polls it)
  const d = run.data || {}, end = run.end || {};
  const sid = end.codex_session || await located(env, 'codex-sid', async () => (d.log ? parseCodexLog(await readHeadA(d.log)).session_id : null), 1000);
  const file = sid ? await located(env, 'rollout', () => findRolloutA(env.codexDir, sid)) : null;
  if (file) return feedFiles([['rollout', file]], cursor, rolloutEvents, env);
  return feedFiles([['log', d.log]], cursor, logLine, env);
}

/**
 * tests/chat-events.test.mjs replays the C0 `codex exec --json` quota refusal here. This covers session, notice and
 * failed turn only. No chatCommand or chat seat (caps.chat is none); the worker feed reads rolloutEvents above.
 */
export function chatEvents(line) {
  const j = jsonObject(line);
  if (j?.type === 'thread.started') return [{ kind: 'session', session_id: j.thread_id ?? null }];
  if (j?.type === 'item.completed' && j.item?.type === 'error') return [{ kind: 'notice', text: String(j.item.message ?? '') }];
  if (j?.type === 'turn.failed') return [{ kind: 'turn', ok: false, error: String(j.error?.message ?? '') }];
  return [];
}

/**
 * settings-models S4: the models the Codex CLI Norn launches is offered: `codex debug models` (the catalogue request every Codex start
 * makes; no prompt). Never --bundled (the list in the binary, not the account's) and never ~/.codex/models_cache.json (another Codex
 * client on the machine writes its own version's list there).
 */
const models = o => ({ exe: o.exe, args: ['debug', 'models'], timeout_ms: 20000 });
/** `codex debug models` -> { models: [{ id, label, efforts, hidden, upgrade? }], aliases {} }, or null (not that shape: the source reads down) */
export function parseModels(text) {
  const ms = jsonObject(String(text ?? '').trim())?.models;
  if (!Array.isArray(ms) || !ms.length || !ms.every(m => typeof m?.slug === 'string' && m.slug)) return null;
  return { aliases: {}, models: ms.map(m => ({ id: m.slug, label: String(m.display_name ?? m.slug),
    efforts: Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels.map(x => String(x?.effort ?? x)) : [], hidden: m.visibility === 'hide',
    ...(typeof m.upgrade?.model === 'string' ? { upgrade: m.upgrade.model } : {}) })) };
}

// META-INSTRUCTIONS R1: the files Codex CLI loads by itself (developers.openai.com/codex/guides/agents-md): AGENTS.override.md /
// AGENTS.md from the repo root down to the working dir every session (deeper ones only under them), the user's ~/.codex/AGENTS.md
// every session (a `norn gen` target: harness-global.md). No imports.
export const instructions = { family: 'codex', label: 'Codex CLI', repo: ['AGENTS.md', 'AGENTS.override.md'], user: ['${home}/.codex/AGENTS.md'],
  imports: false, skills: '.codex/skills' };

export default {
  family: 'codex', vendor: 'OpenAI', finalExt: '.md', needsSessionId: false, hasCtxMarks: false,
  caps, instructions, command, profileArgs: () => [], profileGap: "no lean launch flags are mapped for Codex yet: its MCP servers, skills and instructions come from ~/.codex/config.toml and AGENTS.md, with no verified per-run switch - a profile is ignored (today's launch). Not switched either: the role's items (tools_off, agent_types_off, skills_off, plugins, agents), claude_md_excludes and what a lane or a brief's Needs: adds (context-breakdown S4)", models, parseModels, parse, finalText: plainText, endData, feed, chatEvents,
  // never probed: a probe would spend the Codex plan (a real run proves it). `models` is no probe: `codex debug models` sends no prompt
  probe: () => { throw new Error('Codex is not probed (it would spend the Codex plan; a real run proves it)'); },
  detect: machine => detectExe(machine?.codex?.exe),
  headless: HEADLESS_CORE + ' The brief arrives on stdin; your sandbox is the worktree plus its writable roots: never write outside them.' + HEADLESS_MAIL,
};
