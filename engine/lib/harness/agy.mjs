// Harness adapter: Antigravity CLI (`agy -p`, `--output-format stream-json`, NDJSON events ending in a `result` envelope).
// Model discovery via `agy models` (tab-separated slug + label); live feed tails the NDJSON stream written to spec.final.
import path from 'node:path';
import { existsS, existsA } from '../fsnap.mjs';
import { prompt, modeOf, readText, EMPTY, jsonObject, detectExe, HEADLESS_CORE, HEADLESS_MAIL, feedFiles, logLine, oneLine, argSummary, promptArg, slimInput, clip, cut } from './common.mjs';

const caps = { modes: ['write', 'read-only'], resume: true, mcp: 'config', output: 'final', usage: 'tokens', skills: 'agents',
  fork: false, hooks: 'settings', resume_style: 'flag', noninteractive: '-p', chat: 'none' };   // -p/--print, -r/--resume, --settings

const EFFORT_SUFFIX = /-(low|medium|high|xhigh|max)$/;
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];

/**
 * o: { exe, promptText | brief/worktree/notes/resumes, model, effort, resumeSid, worktree, addDirs, readonly | mode, mcp, profile }
 * Uses `--output-format stream-json` so `spec.final` receives live NDJSON step updates AND the terminal `result` envelope.
 */
function command(o) {
  const mode = modeOf(o, 'agy', caps);
  if (o.mcp) throw new Error('agy attaches MCP servers by config, not per run: norn harness install --family agy');
  // RM-b-121: agy's -p takes the prompt as its value, so a long one is a file it reads (fileIn), never a bare -p with stdin
  const p = promptArg(o.promptText ?? prompt(o), { brief: o.brief, fileIn: o.resultDir ?? null });
  const modeArgs = mode === 'read-only' ? ['--mode', 'plan'] : ['--dangerously-skip-permissions'];
  const effort = o.effort && !EFFORT_SUFFIX.test(String(o.model || '')) ? ['--effort', o.effort] : [];
  const dirs = [...new Set([o.worktree, ...(o.addDirs || []), ...(p.fields.input_via ? [o.resultDir] : [])].filter(Boolean))];
  return { exe: o.exe, stdin: null, stdout: 'final', parse: 'agy', ...p.fields, args: [
    '-p', ...p.arg,
    ...(o.model ? ['--model', o.model] : []), ...effort,
    ...modeArgs,
    ...(o.resumeSid ? ['--resume', o.resumeSid] : []),
    '--output-format', 'stream-json',
    ...(o.profile?.skills === false ? ['--disable-slash-commands'] : []),
    ...dirs.flatMap(d => ['--add-dir', d]),
  ] };
}

/** doctor --probe: read-only plan mode, no MCP. */
const probe = o => command({ ...o, mode: 'read-only', readonly: true, mcp: null });

/** settings-models S4: `agy models` prints tab-separated `<slug>\t<display label>` lines (no model turn, no quota spent). */
const models = o => ({ exe: o.exe, args: ['models'], timeout_ms: 20000 });

/**
 * `agy models` -> { models: [{ id, label, efforts, hidden }], aliases: {} }, or null when stdout has no `<slug>\t<label>` rows.
 * Effort-suffixed Gemini slugs (`gemini-4-neon-high` -> `gemini-4-neon`) are grouped into one base model with its supported efforts;
 * other slugs (orchestrators, 3P models like `claude-opus-5-5-high`) stay verbatim so they never collide with another harness's ids.
 */
export function parseModels(text) {
  const rows = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const t = raw.trim();
    const tab = t.indexOf('\t');
    if (tab <= 0) continue;
    const slug = t.slice(0, tab).trim(), label = t.slice(tab + 1).trim();
    if (!slug || /\s/.test(slug)) continue;
    rows.push({ slug, label: label || slug });
  }
  if (!rows.length) return null;
  const byId = new Map();
  for (const r of rows) {
    const gm = r.slug.match(/^(gemini-[a-z0-9.-]+)-(low|medium|high|xhigh|max)$/);
    const id = gm ? gm[1] : r.slug;
    const eff = gm ? gm[2] : null;
    const cleanLabel = gm ? r.label.replace(/\s*\((?:low|medium|high|xhigh|max)\)\s*$/i, '').trim() || id : r.label;
    const cur = byId.get(id) || { id, label: cleanLabel, efforts: [], hidden: false };
    if (eff && !cur.efforts.includes(eff)) cur.efforts.push(eff);
    byId.set(id, cur);
  }
  const list = [...byId.values()].map(m => ({
    ...m,
    efforts: m.efforts.sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b)),
  }));
  return { models: list, aliases: {} };
}

/** Extract { init, result } from either NDJSON (`--output-format stream-json`) or a single `--output-format json` envelope. */
export function parseOutput(text) {
  const s = String(text ?? '').trim();
  if (!s) return { init: null, result: null };
  let init = null, result = null;
  for (const line of s.split(/\r?\n/)) {
    const j = jsonObject(line.trim());
    if (!j) continue;
    if (j.event === 'init') init = { conversation_id: j.conversation_id ?? null, ...(j.init || {}) };
    else if (j.event === 'result' && j.result && typeof j.result === 'object') result = j.result;
    else if (!j.event && ('conversation_id' in j || 'status' in j || 'response' in j || 'usage' in j)) result = j;
  }
  return { init, result };
}

/** Final response text from `agy` JSON or stream-json output (for read-only helpers, audits, critiques, slop second voice). */
export function finalText(text) {
  const { result } = parseOutput(text);
  return typeof result?.response === 'string' ? result.response : '';
}

const totalTokens = u => {
  if (!u || typeof u !== 'object') return null;
  const parts = [u.input_tokens, u.output_tokens, u.cache_read_tokens, u.thinking_tokens].filter(Number.isFinite);
  if (!parts.length) return Number.isFinite(u.total_tokens) ? u.total_tokens : null;
  return parts.reduce((a, b) => a + b, 0);
};

/** Normalized: { session_id, model, is_error, usage { input, cache_read, cache_write, output, total }, cost_usd }. */
function parse(text) {
  const { init, result } = parseOutput(text);
  if (!init && !result) return EMPTY();
  const u = result?.usage && typeof result.usage === 'object' ? result.usage : null;
  const status = typeof result?.status === 'string' ? result.status : null;
  return {
    session_id: result?.conversation_id ?? init?.conversation_id ?? null,
    model: init?.model ?? null,
    is_error: status ? status.toUpperCase() !== 'SUCCESS' : null,
    usage: u ? { input: Number.isFinite(u.input_tokens) ? u.input_tokens : null, cache_read: Number.isFinite(u.cache_read_tokens) ? u.cache_read_tokens : null, cache_write: null, output: Number.isFinite(u.output_tokens) ? u.output_tokens : null, total: totalTokens(u) } : null,
    cost_usd: null,
  };
}

/** Run `end` record fields from spec.final (stream-json or json). */
function endData({ final }) {
  const { init, result } = parseOutput(readText(final));
  const u = result?.usage && typeof result.usage === 'object' ? result.usage : null;
  const tokens = totalTokens(u);
  const sid = result?.conversation_id ?? init?.conversation_id ?? null;
  const model = init?.model ?? null;
  return {
    usage: u ?? null,
    ...(tokens !== null ? { tokens } : {}),
    ...(model ? { model } : {}),
    ...(sid ? { agy_session: sid } : {}),
  };
}

export const usageCtx = u => (Number(u?.input_tokens) || 0) + (Number(u?.cache_read_tokens) || 0);

/** ~/.gemini/antigravity-cli/brain/<sid>/.system_generated/logs/transcript.jsonl, or null. */
export function findTranscript(brainDir, sid) {
  if (!brainDir || !sid) return null;
  const f = path.join(brainDir, sid, '.system_generated', 'logs', 'transcript.jsonl');
  return existsS(f) ? f : null;
}
export async function findTranscriptA(brainDir, sid) {
  if (!brainDir || !sid) return null;
  const f = path.join(brainDir, sid, '.system_generated', 'logs', 'transcript.jsonl');
  return (await existsA(f)) ? f : null;
}

function toolStepEvent(s, id) {
  const name = String(s.tool_name ?? s.tool_info?.name ?? 'tool'), params = s.tool_info?.parameters;
  if (s.state === 'DONE') return [{ kind: s.error ? 'error' : 'tool', id, done: true, summary: s.error ? oneLine(s.error) : '', ...(s.error ? { text: clip(String(s.error)) } : {}) }];
  return [{ kind: 'tool', name, id, summary: argSummary(params), input: slimInput(params) }];
}

function responseStepEvents(s) {
  const out = [];
  if (typeof s.text_delta === 'string' && s.text_delta.trim()) out.push({ kind: 'text', summary: oneLine(s.text_delta), text: cut(s.text_delta.trim(), 2000) });
  const ctx = s.state === 'DONE' && s.usage ? usageCtx(s.usage) : 0;
  if (ctx > 0) out.push({ kind: 'usage', summary: `context ${Math.round(ctx / 1000)}k`, ctx });
  return out;
}

/**
 * One `agy --output-format stream-json` NDJSON line -> normalised feed events (LANE-MAP-DESIGN 2).
 * Handles step_update (tool ACTIVE/DONE, agent_response text_delta & usage, errors) and terminal result errors.
 */
export function streamEvents(text) {
  const j = jsonObject(text);
  if (!j) return [];
  if (j.event === 'step_update' && j.step_update && typeof j.step_update === 'object') {
    const s = j.step_update, id = s.step_index != null ? String(s.step_index) : null;
    if (s.step_type === 'tool') return toolStepEvent(s, id);
    if (s.step_type === 'agent_response') return responseStepEvents(s);
    return s.error ? [{ kind: 'error', summary: oneLine(s.error) }] : [];
  }
  if (j.event === 'result' && j.result && typeof j.result === 'object') {
    const status = String(j.result.status || '');
    if (status && status.toUpperCase() !== 'SUCCESS') return [{ kind: 'error', summary: oneLine(j.result.error || j.result.response || status) }];
  }
  return [];
}

/** Live feed: tail the run's NDJSON stream (d.final) directly, or d.log before d.final is written. */
async function feed(run, cursor, env = {}) {
  const d = run.data || {};
  if (d.final && await existsA(d.final)) return feedFiles([['stream', d.final]], cursor, streamEvents, env);
  return feedFiles([['log', d.log]], cursor, logLine, env);
}

// Antigravity CLI instructions (agy-customizations SKILL.md): GEMINI.md and AGENTS.md walking up to repo root,
// .agents/rules/*.md and .agents/skills/*/SKILL.md, and global config under ~/.gemini/config/ + ~/.gemini/GEMINI.md.
export const instructions = {
  family: 'agy', label: 'Antigravity CLI',
  repo: ['GEMINI.md', 'AGENTS.md'],
  user: ['${home}/.gemini/GEMINI.md'],
  imports: false, skills: '.agents/skills',
  verified: { version: '1.5.24', date: '2026-12-04', source: 'agy --help + agy-customizations SKILL.md' },
};

const mcpInstall = ({ name, command: cmd, args }) => [['agy', 'mcp', 'add', name, '--', cmd, ...args]];

export default {
  family: 'agy', vendor: 'Google', finalExt: '.jsonl', needsSessionId: false, hasCtxMarks: true,
  caps, instructions, command,
  profileArgs: () => [],
  profileGap: 'only skills: false (--disable-slash-commands) is mapped for Antigravity CLI; MCP servers and rules come from ~/.gemini/config/ and .agents/',
  probe, models, parseModels, parse, finalText, endData, feed, mcpInstall,
  detect: machine => detectExe(machine?.agy?.exe),
  headless: HEADLESS_CORE + HEADLESS_MAIL + ' Never end a turn waiting for a background job.',
};
