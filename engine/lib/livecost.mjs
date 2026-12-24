// Live $ of a RUNNING Claude run (gap #9: spend showed only after a run ended). A Norn run calls `claude -p --output-format json`:
// its stdout is ONE result object written at exit (total_cost_usd), and its log carries no running total - so while it runs the only
// record of what it spent is its session transcript (<projects_dir>/<any>/<session_id>.jsonl + <sid>/subagents/agent-*.jsonl), whose
// assistant lines carry each model call's usage and model. Live $ = those tokens x the list price of the model
// (engine/presets/prices/claude.json): an ESTIMATE, always labelled so; the run's end record replaces it with the CLI's own figure, or keeps
// it (cost_est_usd) when the run was cut off before the CLI wrote one.
// A message is priced on its own: a row's long-prompt tier (over) when its prompt passes over.prompt_tokens, its fast price on usage.speed "fast".
// Tail-read: each transcript is read from the byte offset of the last read (a shrunk file starts over), never parsed whole again.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findTranscript } from './harness/claude.mjs';

const PRICES_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'presets', 'prices', 'claude.json');
export const PRICES = JSON.parse(fs.readFileSync(PRICES_FILE, 'utf8').replace(/^﻿/, ''));
const BY_LEN = Object.keys(PRICES.models).sort((a, b) => b.length - a.length);

/** a model id or alias -> { model (the table row used), input, output, cache_read, over?, fast? } in $ per million tokens */
export function priceOf(model, fallback = null) {
  const id = String(model ?? '').toLowerCase().replace(/\[.*\]$/, '').trim();
  const hit = BY_LEN.find(k => id.startsWith(k)) ?? (PRICES.aliases[id] ? PRICES.aliases[id] : null);
  if (hit) return { model: hit, ...PRICES.models[hit] };
  return fallback ? priceOf(fallback) : { model: PRICES.default, ...PRICES.models[PRICES.default] };
}

const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
/**
 * THE priced-spend function (usage-priced S1, DEC-a-879): one API usage object x its model's list price per token type -> $ (input,
 * output, cache read, 5-min and 1-h cache write, the long-prompt tier, fast mode). Every usage meter prices through it: the live $, the
 * cost roll-up, STATUS's weekly estimate and the 2 h rate. aggregate: the usage sums many calls (a CLI final json, a run's end record):
 * no message to judge the long-prompt tier by, so the base tier.
 */
export function usageUsd(u = {}, model, fallback = null, { aggregate = false } = {}) {
  const row = priceOf(model, fallback), M = 1e6, cw = n(u.cache_creation_input_tokens);
  const c5 = Math.min(cw, n(u.cache_creation?.ephemeral_5m_input_tokens)), c1 = cw - c5;   // no split = 1 h (the CLI's default)
  // the prompt counts input + cache reads + cache writes; exactly over.prompt_tokens is still the lower tier
  const t = !aggregate && row.over && n(u.input_tokens) + n(u.cache_read_input_tokens) + cw > row.over.prompt_tokens ? row.over : row;
  // fast: the caching multipliers apply on top of the fast input price (no fast cache-read price is published: scale it the same)
  const p = u.speed === 'fast' && row.fast ? { input: row.fast.input, output: row.fast.output, cache_read: t.cache_read * row.fast.input / t.input } : t;
  return (n(u.input_tokens) * p.input + n(u.output_tokens) * p.output + n(u.cache_read_input_tokens) * p.cache_read
    + c5 * p.input * PRICES.cache_write_5m_x + c1 * p.input * PRICES.cache_write_1h_x) / M;
}
/** a CLI final json (claude -p --output-format json: check-ins, dashboard chats) -> $: each modelUsage entry at its own model's price
 *  (an aggregate); a json without modelUsage prices its usage at the default model (claude.json default) */
export function resultUsd(j = {}) {
  const mu = Object.entries(j.modelUsage || {}), speed = j.usage?.speed;
  if (!mu.length) return usageUsd(j.usage || {}, PRICES.default, null, { aggregate: true });
  return mu.reduce((s, [model, x]) => s + usageUsd({ input_tokens: x?.inputTokens, output_tokens: x?.outputTokens, cache_read_input_tokens: x?.cacheReadInputTokens,
    cache_creation_input_tokens: x?.cacheCreationInputTokens, cache_creation: { ephemeral_5m_input_tokens: x?.cacheCreationEphemeral5mInputTokens }, speed }, model, null, { aggregate: true }), 0);
}

// Output grows across a message's blocks. An earlier snapshot missing the cache split can cost MORE
// than the final one. Keep the whole row with the most output, using price only to break ties.
export const messageKey = j => (j.message.id || '') + ':' + (j.requestId || '');
export function messageDelta(seen, key, outputTokens, usd, row) {
  const prev = seen.get(key), output = n(outputTokens);
  if (prev && (output < prev.output || (output === prev.output && usd <= prev.usd))) return null;
  seen.set(key, { output, usd, row });
  return { previous: prev?.row, delta: usd - (prev?.usd ?? 0) };
}

// ---------- the tail cache: key = file + the run's start (a resumed session's file holds the earlier run's lines: those are its own $) ----------
const tails = new Map();
const IDLE_DROP_MS = 3600000;
function tailUsd(file, fromMs, fallback, now) {
  let st; try { st = fs.statSync(file); } catch { return null; }
  const k = `${file}|${fromMs}|${fallback ?? ''}`;
  let c = tails.get(k);
  if (!c || st.size < c.offset) { c = { offset: 0, seen: new Map(), usd: 0, mtime: 0 }; tails.set(k, c); }
  c.used = now; c.mtime = st.mtimeMs;
  if (st.size > c.offset) {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(st.size - c.offset), got = fs.readSync(fd, buf, 0, buf.length, c.offset), nl = buf.subarray(0, got).lastIndexOf(10);
      if (nl >= 0) {
        for (const line of buf.subarray(0, nl).toString('utf8').split('\n')) {
          if (!line.includes('"usage"')) continue;
          let j; try { j = JSON.parse(line); } catch { continue; }
          const m = j.message;
          if (j.type !== 'assistant' || !m?.usage || m.model === '<synthetic>') continue;
          if (fromMs && Date.parse(j.timestamp ?? '') < fromMs) continue;
          const change = messageDelta(c.seen, messageKey(j), m.usage.output_tokens, usageUsd(m.usage, m.model, fallback));
          if (change) c.usd += change.delta;
        }
        c.offset += nl + 1;
      }
    } finally { fs.closeSync(fd); }
  }
  return c;
}
function sweep(now) { for (const [k, c] of tails) if (now - (c.used ?? 0) > IDLE_DROP_MS) tails.delete(k); }

/**
 * The live $ of one running Claude run. run: { session_id, started (ms), model?, transcript? } o: { projectsDir, now }
 * -> { usd, estimate: true, mtime (latest transcript write, ms), files } or null (no transcript yet: nothing spent that can be seen).
 */
export function liveRunCost(run, { projectsDir, now = Date.now() } = {}) {
  sweep(now);
  const file = run.transcript || findTranscript(projectsDir, run.session_id);
  if (!file) return null;
  const main = tailUsd(file, run.started, run.model, now);
  if (!main) return null;
  let usd = main.usd, mtime = main.mtime, files = 1;
  const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
  let names = []; try { names = fs.readdirSync(dir).filter(x => /^agent-.+\.jsonl$/.test(x)); } catch { /* no subagents */ }
  for (const x of names) { const s = tailUsd(path.join(dir, x), run.started, run.model, now); if (s) { usd += s.usd; mtime = Math.max(mtime, s.mtime); files++; } }
  return { usd, estimate: true, mtime, files };
}
