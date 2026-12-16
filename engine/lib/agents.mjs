// Runs page data (META-GENERAL-DESIGN 6, 12-S6): one root per RUN, children from the transcript. Transcripts and Codex rollouts
// are tailed incrementally (byte offset cache; only complete appended lines are parsed). Unknown records are ignored (design 13).
import fs from 'node:fs';
import path from 'node:path';
import { runOrder } from './queueorder.mjs';
import { doerOf } from './crew.mjs';
import { handoffOf } from './handoffs.mjs';
import { findTranscript, findTranscriptA, usageCtx } from './harness/claude.mjs';
import { messageDelta, messageKey, usageUsd } from './livecost.mjs';
import { ctxView } from './ctxlimit.mjs';
import { critiqueOfNode } from './critique.mjs';
import { findRollout, findRolloutA, parseCodexLog } from './harness/codex.mjs';
import { usageCtx as agyUsageCtx } from './harness/agy.mjs';
import { claudeTranscript, runHarness } from './executors.mjs';
import { statS, statA, readdirS, readdirA, readJsonS, readText, readTextA } from './fsnap.mjs';

// the Runs page's window (owner 2026-11-19): ended runs stay in the tree for 2 h by default; the page widens it to 12 h, 24 h or
// since local midnight so last night's runs can be checked. windowMs(key, now) = the window in ms (null: not a window key)
export const RUN_WINDOWS = ['2h', '12h', '24h', 'today'];
export const windowMs = (key, now = Date.now()) => key === 'today' ? now - new Date(now).setHours(0, 0, 0, 0) : { '2h': 2, '12h': 12, '24h': 24 }[key] * 3600000 || null;
const RECENT_MS = windowMs('2h');
const BURN_MS = 30 * 60000;      // "burning" window (design 6)

// tail(file, cache, onRecord): parse the complete lines appended since the cached offset; returns { c, bytesRead }
// META-DASH-ASYNC R1: the stat is snapshot-aware; tailA (fs.promises) advances the same cache first, so inside a primed request the
// sync tail finds offset == size and reads nothing
function tailStart(file, cache, init, st) {
  let c = cache.get(file);
  if (!c || st.size < c.offset) { c = { offset: 0, ...init() }; cache.set(file, c); }
  return c;
}
function tailParse(c, buf, n, onRecord) {
  const nl = buf.subarray(0, n).lastIndexOf(10);
  if (nl < 0) return 0;
  for (const line of buf.subarray(0, nl).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    onRecord(c, j);
  }
  c.offset += nl + 1; return nl + 1;
}
export function tail(file, cache, init, onRecord) {
  const st = statS(file); if (!st) return null;
  const c = tailStart(file, cache, init, st);
  let bytesRead = 0;
  if (st.size > c.offset) {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(st.size - c.offset);
      bytesRead = tailParse(c, buf, fs.readSync(fd, buf, 0, buf.length, c.offset), onRecord);
    } finally { fs.closeSync(fd); }
  }
  return { c, bytesRead };
}
/** tail on fs.promises (the same cache and parse) */
export async function tailA(file, cache, init, onRecord) {
  const st = await statA(file); if (!st) return null;
  const c = tailStart(file, cache, init, st);
  let bytesRead = 0;
  if (st.size > c.offset) {
    const at = c.offset, fh = await fs.promises.open(file, 'r');
    try {
      const buf = Buffer.alloc(st.size - at);
      const { bytesRead: n } = await fh.read(buf, 0, buf.length, at);
      if (c.offset === at) bytesRead = tailParse(c, buf, n, onRecord);   // a concurrent tailA of the same file may have advanced it
    } finally { await fh.close(); }
  }
  return { c, bytesRead };
}

// the Runs table's counts (owner 2026-11-20 "what tools, words, commits"): tool calls, words the agent wrote and git commits it ran;
// a message's blocks come one per transcript line, so every line counts (the usage below is per message)
const GIT_COMMIT = /\bgit\s+(?:-C\s+\S+\s+)?commit\b/;
function countActs(c, m) {
  for (const b of Array.isArray(m?.content) ? m.content : []) {
    if (b?.type === 'tool_use') { c.tools++; if (GIT_COMMIT.test(String(b.input?.command ?? ''))) c.commits++; }
    else if (b?.type === 'text') c.words += String(b.text ?? '').split(/\s+/).filter(Boolean).length;
  }
}
function onTranscript(c, j) {
  if (j.timestamp && (!c.first || j.timestamp < c.first)) c.first = j.timestamp;
  if (j.timestamp && (!c.last || j.timestamp > c.last)) c.last = j.timestamp;
  const m = j.message, u = m?.usage;
  if (j.type === 'assistant') countActs(c, m);
  if (j.type !== 'assistant' || !u) return;
  // Replacing a Map value keeps the call's position. Keep its first timestamp too, for burn30.
  const key = messageKey(j), prev = c.seen.get(key)?.row;
  messageDelta(c.seen, key, u.output_tokens, usageUsd(u, m.model), { t: prev?.t ?? Date.parse(j.timestamp),
    cr: u.cache_read_input_tokens || 0, cc: u.cache_creation_input_tokens || 0, ctx: usageCtx(u), model: m.model || prev?.model, effort: j.effort || prev?.effort });
}
const tInit = () => ({ seen: new Map(), first: null, last: null, tools: 0, words: 0, commits: 0 });

/** One transcript: { model, effort, first, last, ctx (last call in+cacheR+cacheC), peak (its largest call), cacheR (sum), burn30, acts { tools, words, commits }, bytesRead }. */
export function transcriptInfo(file, cache = new Map(), { now = Date.now() } = {}) {
  const r = tail(file, cache, tInit, onTranscript);
  if (!r) return null;
  const { c } = r;
  let cacheR = 0, burn30 = 0, model = null, effort = null, ctx = null, peak = null;
  for (const { row } of c.seen.values()) {
    cacheR += row.cr; if (row.t >= now - BURN_MS) burn30 += row.cr + row.cc;
    model = row.model ?? model; effort = row.effort ?? effort;
    ctx = row.ctx; peak = Math.max(peak ?? 0, ctx);   // a replacement can lower the old peak
  }
  return { model, effort, first: c.first, last: c.last, ctx, peak, cacheR, burn30, acts: { tools: c.tools, words: c.words, commits: c.commits }, said: c.seen.size > 0, bytesRead: r.bytesRead };
}

const readJson = readJsonS;

export const subNames = ents =>ents.map(e => e.name).filter(n => /^agent-.+\.jsonl$/.test(n)).sort();
export const subDir = mainFile =>path.join(mainFile.replace(/\.jsonl$/, ''), 'subagents');
/** the subagent transcripts of a main transcript, <sid>/subagents/agent-<id>.jsonl (the cost and standing readers too) */
export const subFiles = mainFile => { const dir = subDir(mainFile); return subNames(readdirS(dir)).map(n => path.join(dir, n)); };
/** what a subagent's meta file says of it (Claude Code writes agent-<id>.meta.json at the launch and sets finished at its end):
 * foreground = the main session waits on it (its Agent call has no result until it ends; requestShape), tool_use_id = that call */
export const subFacts = (id, meta) => ({ id, kind: 'subagent', agentType: meta?.agentType ?? null, description: meta?.description ?? null,
  foreground: meta?.requestShape === 'foreground', tool_use_id: meta?.toolUseId ?? null, finished: meta?.finished === true });
/** a subagent's state: finished (its meta says so), running, or ended (its run ended first: nothing runs under a dead session) */
export const subState = (finished, runLive) => finished ? 'finished' : runLive ? 'running' : 'ended';
/** Subagents of a main transcript: <sid>/subagents/agent-<id>.jsonl + agent-<id>.meta.json. live = its run is running (subState). */
export function subagents(mainFile, cache = new Map(), { now = Date.now(), live = true } = {}) {
  const dir = subDir(mainFile), names = subNames(readdirS(dir));
  return names.map(n => {
    const id = n.slice('agent-'.length, -'.jsonl'.length);
    const meta = readJson(path.join(dir, `agent-${id}.meta.json`)) || {};
    const t = transcriptInfo(path.join(dir, n), cache, { now }) || {};
    const f = subFacts(id, meta);
    return { ...f, model: t.model ?? null, effort: meta.effort ?? t.effort ?? null, state: subState(f.finished, live), first: t.first ?? null,
      last: t.last ?? null, ctx: t.ctx ?? null, cacheR: t.cacheR ?? 0, burn30: t.burn30 ?? 0 };
  });
}

/** Codex rollout: the last token_count event -> { total, last, window, ts }. */
const cInit = () => ({ total: null, last: null, window: null, ts: null });
function onRollout(c, j) {
  const info = j.type === 'event_msg' && j.payload?.type === 'token_count' ? j.payload.info : null;
  if (!info) return;
  c.total = info.total_token_usage?.total_tokens ?? c.total;
  c.last = info.last_token_usage?.total_tokens ?? c.last;
  c.window = info.model_context_window ?? c.window;
  c.ts = j.timestamp ?? c.ts;
}
const codexOf = r => (r ? { total: r.c.total, last: r.c.last, window: r.c.window, ts: r.c.ts } : null);
export const codexInfo = (file, cache = new Map()) => codexOf(tail(file, cache, cInit, onRollout));
/** codexInfo on fs.promises (tailA: the same cache and parse) */
export const codexInfoA = async (file, cache = new Map()) => codexOf(await tailA(file, cache, cInit, onRollout));

/** Antigravity CLI stream-json file (spec.final) -> { model, ctx, peak, total, acts { tools, words, commits }, said }. */
const aInit = () => ({ model: null, ctx: null, peak: null, total: null, tools: 0, words: 0, commits: 0, said: false });
const agyTokens = u => ['input_tokens', 'output_tokens', 'cache_read_tokens', 'thinking_tokens'].reduce((a, k) => a + (Number(u?.[k]) || 0), 0);
function onAgyStep(c, s) {
  if (s.step_type === 'tool' && s.state !== 'DONE') {
    c.tools++;
    if (GIT_COMMIT.test(String(s.tool_info?.parameters?.CommandLine ?? s.tool_info?.parameters?.command ?? ''))) c.commits++;
    return;
  }
  if (s.step_type !== 'agent_response') return;
  if (typeof s.text_delta === 'string' && s.text_delta.trim()) c.words += s.text_delta.trim().split(/\s+/).filter(Boolean).length;
  if (s.state !== 'DONE' || !s.usage) return;
  c.said = true;
  const ctx = agyUsageCtx(s.usage), stepTot = agyTokens(s.usage);
  if (ctx > 0) { c.ctx = ctx; c.peak = Math.max(c.peak ?? 0, ctx); }
  if (stepTot > 0) c.total = (c.total ?? 0) + stepTot;
}
function onAgyStream(c, j) {
  if (j.event === 'init' && j.init?.model) c.model = j.init.model;
  else if (j.event === 'step_update' && j.step_update) onAgyStep(c, j.step_update);
  else if (j.event === 'result' && j.result?.usage) { c.said = true; const tot = agyTokens(j.result.usage); if (tot > 0) c.total = tot; }
}
export function agyInfo(file, cache = new Map()) {
  const r = tail(file, cache, aInit, onAgyStream);
  return r ? { model: r.c.model, ctx: r.c.ctx, peak: r.c.peak, total: r.c.total, acts: { tools: r.c.tools, words: r.c.words, commits: r.c.commits }, said: r.c.said } : null;
}

/**
 * handoffOf's talked(id) (lanes.mjs): has run r's session produced its first model event? Claude: an assistant call with usage in
 * its transcript (the prompt line alone is not the session talking); Codex: a token_count event in its rollout; an executor with
 * no session file (cli) has nothing to wait for: true. o: { projectsDir, codexDir, cache } (the tree's own tail cache).
 */
export function runTalked(r, o = {}) {
  const d = r?.data || {}, end = r?.end || {}, cache = o.cache || new Map(), fam = runHarness(d, end);
  if (fam === 'codex') { const b = d.log ? parseCodexLog(readText(d.log)) : {}, f = findRollout(o.codexDir, end.codex_session ?? b.session_id); return !!(f && codexInfo(f, cache)?.ts); }
  if (fam === 'agy') return !!(d.final && agyInfo(d.final, cache)?.said);
  if (!claudeTranscript(fam)) return fam === 'cli';
  const f = end.transcript || d.transcript || findTranscript(o.projectsDir, d.session_id);
  return !!(f && transcriptInfo(f, cache)?.said);
}
const ended = r => r.state !== 'running';
/** when run r ended: the ts of its last end / lost / kill event (a later review or resume verdict is no end); null while running */
export const endedAt = r => ended(r) ? [...(r.history || [])].reverse().find(h => h.ev === 'end' || h.ev === 'lost' || h.ev === 'kill')?.ts ?? null : null;
const QUEUE_STATES = ['queued', 'claimed', 'filled', 'withdrawn'];   // claimed: a node runs it under its own id
// a queue entry is no session: the Runs page lists the queued ones apart (META-GT12); ended runs stay `win` ms (RECENT_MS)
const shown = (r, now, win = RECENT_MS) => !QUEUE_STATES.includes(r.state) && !(ended(r) && now - Date.parse(endedAt(r)) > win);
// NORN-UI-RUNS: the Runs page asks its live runs first (part 'live') and the ended ones after (part 'history'); no part = both
export const RUN_PARTS = ['live', 'history'];
// a helper goes with its parent run (it nests under it), so a live run keeps its ended helpers
const inPart = (r, part, items) => { const p = r.data?.role === 'helper' && items[r.data.parent]; return !part || (part === 'live') === !ended(p || r); };
/** why run r ended: its last end / lost / kill event as { ev, by, why } (who stopped it and the reason); null while running */
export const stopOf = r => { const h = ended(r) ? [...(r.history || [])].reverse().find(x => x.ev === 'end' || x.ev === 'lost' || x.ev === 'kill') : null;
  return h ? { ev: h.ev, by: h.by ?? null, why: h.data?.why ?? null } : null; };

async function primeOne(r, o, cache) {
  const d = r.data || {}, end = r.end || {}, fam = runHarness(d, end);
  if (fam === 'codex') {
    const b = d.log ? parseCodexLog(await readTextA(d.log).catch(() => null)) : {};
    const rollout = await findRolloutA(o.codexDir, end.codex_session ?? b.session_id);
    if (rollout) await tailA(rollout, cache, cInit, onRollout);
  } else if (fam === 'agy') {
    if (d.final) await tailA(d.final, cache, aInit, onAgyStream);
  } else if (claudeTranscript(fam)) {
    const file = end.transcript || d.transcript || await findTranscriptA(o.projectsDir, d.session_id);
    if (!file || !await tailA(file, cache, tInit, onTranscript)) return;
    const dir = subDir(file), names = subNames(await readdirA(dir));
    await Promise.all(names.flatMap(n => [readTextA(path.join(dir, n.replace(/\.jsonl$/, '.meta.json'))).catch(() => null), tailA(path.join(dir, n), cache, tInit, onTranscript)]));
  }
}

/**
 * META-DASH-ASYNC R1: every file agentsTree(runs, o) reads, read on fs.promises into the request snapshot (lib/fsnap.mjs) and the
 * transcript / rollout tails advanced in o.cache - the same file choices as agentsTree, so its sync reads are lookups after this.
 */
export async function primeAgents(runs, o = {}) {
  const now = o.now ?? Date.now(), cache = o.cache || new Map();
  const items = Object.fromEntries([...runs].map(x => [x.id, x]));
  await Promise.all([...runs].filter(x => x.kind === 'run' && shown(x, now, o.window) && inPart(x, o.part, items)).map(r => primeOne(r, o, cache)));
}

const sumEndUsage = u => ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'].reduce((a, k) => a + (Number(u[k]) || 0), 0);

function baseNode(r, runs, items, ho, now) {
  const d = r.data || {}, end = r.end || {}, endT = endedAt(r);
  return { id: r.id, ...doerOf(r), agent: d.agent ?? null, priority: d.priority ?? null, kind: d.kind ?? null, executor: d.executor ?? null, lane: d.lane ?? null, stage: d.stage ?? null,
    model: end.model ?? d.model ?? null, effort: end.effort ?? d.effort ?? null, state: r.state, outcome: end.outcome ?? null, stop: stopOf(r),
    critique: d.class === 'planning' ? critiqueOfNode(runs, r.id) : null,
    dod_ready: d.dod_ready ?? null, dod: end.dod ? { ok: end.dod.ok, why: end.dod.why ?? null, tests: (end.dod.tests || []).map(({ name, code, counts, log, ms, suite }) => ({ name, code, counts, log, ms, suite })) } : null,
    started: r.created, ended: endT, ran_min: Math.max(0, Math.round(((ended(r) ? Date.parse(endT) : now) - Date.parse(r.created)) / 60000)), budget_min: d.budget_min ?? null,
    ctx: null, ctx_peak: null, ctx_limit: null, ctx_hard: null, cacheR: null, burn30: null, tokens: null, tokens_src: null, acts: null, children: [],
    handoff: d.role === 'helper' ? null : handoffOf(r, items, ho) };
}

function attachCodex(node, d, end, o, cache) {
  const b = d.log ? parseCodexLog(readText(d.log)) : {};
  node.model = b.model ?? node.model; node.effort = b.effort ?? node.effort;
  const rollout = findRollout(o.codexDir, end.codex_session ?? b.session_id);
  const ci = rollout ? codexInfo(rollout, cache) : null;
  if (ci && ci.total !== null) { node.tokens = ci.total; node.tokens_src = 'live'; node.ctx = ci.last; }
  else if (Number.isInteger(end.tokens ?? end.usage?.tokens ?? b.tokens)) { node.tokens = end.tokens ?? end.usage?.tokens ?? b.tokens; node.tokens_src = 'end'; }
}

function attachAgy(node, r, d, end, cache) {
  const ai = d.final ? agyInfo(d.final, cache) : null;
  if (ai) {
    Object.assign(node, { ctx: ai.ctx, ctx_peak: ai.peak, acts: ai.acts, model: ai.model ?? node.model });
    if (ai.total !== null) { node.tokens = ai.total; node.tokens_src = r.state === 'running' ? 'live' : 'end'; }
  }
  if (node.tokens === null && Number.isInteger(end.tokens)) { node.tokens = end.tokens; node.tokens_src = 'end'; }
}

function attachClaude(node, d, end, o, cache, now) {
  const file = end.transcript || d.transcript || findTranscript(o.projectsDir, d.session_id);
  const t = file ? transcriptInfo(file, cache, { now }) : null;
  if (t) {
    Object.assign(node, { ctx: t.ctx, ctx_peak: t.peak, cacheR: t.cacheR, burn30: t.burn30, acts: t.acts, model: t.model ?? node.model, effort: t.effort ?? node.effort });
    node.children = subagents(file, cache, { now, live: node.state === 'running' });
  }
  if (d.kind === 'provider') {
    node.burn30 = null; node.children = node.children.map(c => ({ ...c, burn30: null }));
  }
}

function attachHarness(node, r, o, cache, now) {
  const d = r.data || {}, end = r.end || {}, fam = runHarness(d, end);
  node.harness = fam ?? 'unknown';
  if (d.kind === 'provider') node.billing = d.executor || '';
  if (fam === 'codex') attachCodex(node, d, end, o, cache);
  else if (fam === 'agy') attachAgy(node, r, d, end, cache);
  else if (fam === 'cli') node.tokens = '-';
  else if (claudeTranscript(fam)) attachClaude(node, d, end, o, cache, now);
  if (d.kind !== 'interactive' && fam && fam !== 'cli') { const v = ctxView(d, o.policy); node.ctx_limit = v.ctx_limit; node.ctx_hard = v.ctx_hard; node.ctx_role = v.ctx_role; }
  if (d.role === 'helper') Object.assign(node, { kind: 'helper', parent: d.parent ?? null, q: d.q ?? null, class: d.class ?? null });
  if (node.tokens === null && end.usage && claudeTranscript(fam)) { node.tokens = sumEndUsage(end.usage); node.tokens_src = 'end'; }
}

function nestHelpers(roots) {
  const byId = new Map(roots.map(n => [n.id, n]));
  for (const n of [...roots]) {
    const p = n.kind === 'helper' && byId.get(n.parent);
    if (!p || p === n) continue;
    roots.splice(roots.indexOf(n), 1);
    p.children.push(n);
    const h = p.helpers ??= { n: 0, running: 0, tokens: 0 };
    h.n++; if (n.state === 'running') h.running++; if (Number.isFinite(n.tokens)) h.tokens += n.tokens;
  }
}

/**
 * Agents tree (design 6): one root per RUN (running, or ended within o.window ms, default 2 h) + one root per talk session.
 * o: { projectsDir, codexDir, cache (Map, kept by the server), now, window, part ('live' | 'history' | none: RUN_PARTS), policy (the project's: each run's context lines), sessions [{name, model, effort, alive, context}] }
 */
export function agentsTree(runs, o = {}) {
  const now = o.now ?? Date.now(), cache = o.cache || new Map();
  const roots = [], items = Object.fromEntries([...runs].map(x => [x.id, x]));
  const ho = { now, wrote: o.wrote, talked: id => runTalked(items[id], { ...o, cache }) };
  for (const r of [...runs].filter(x => x.kind === 'run').sort(runOrder)) {
    if (!shown(r, now, o.window) || !inPart(r, o.part, items)) continue;
    const node = baseNode(r, runs, items, ho, now);
    attachHarness(node, r, o, cache, now);
    roots.push(node);
  }
  nestHelpers(roots);
  for (const s of o.part === 'history' ? [] : o.sessions || []) roots.push({ id: `talk:${s.name}`, kind: 'talk', executor: 'claude', lane: null, model: s.model ?? null,
    effort: s.effort ?? null, state: s.alive ? 'alive' : 'stopped', started: s.created ?? null, ctx: s.context ?? null, children: [] });
  return roots;
}
