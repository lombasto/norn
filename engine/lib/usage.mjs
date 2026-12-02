// Usage (META-GENERAL-DESIGN 6, 12-S5): the account's spend from transcripts, the port of usage/tokens.js with a byte-offset cache
// (only appended bytes are parsed on the next call), plus the no-persistence result jsons status.ps1 adds. Node built-ins only.
// Semantics = tokens.js: files with mtime >= since, records with timestamp >= since, dedupe on message.id + requestId.
// usage-priced S1 (DEC-a-879): each message is priced at its model's list price per token type (livecost.usageUsd, the one pricer):
// usd is the measure STATUS's weekly estimate and 2 h rate divide by usd_per_pct; the cache reads stay beside it (the per-model
// readings of model-limits S2a still split cache reads by catalogue family: byFamily).
import fs from 'node:fs';
import path from 'node:path';
import { modelInfo, loadCatalogue } from './models.mjs';
import { usageUsd, resultUsd } from './livecost.mjs';

const CACHE_V = 3;   // 3: entries carry the message's usd; an older cache is rebuilt (derived data), never read
function loadCache(file) {
  try { const c = JSON.parse(fs.readFileSync(file, 'utf8')); if (c.v === CACHE_V) return c; } catch { /* none / torn */ }
  return { v: CACHE_V, files: {} };
}
function walk(dir, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else if (p.endsWith('.jsonl')) out.push(p); }
  return out;
}
// Claude-plan traffic: a claude-* model, a synthetic message or none recorded; any other model came from a provider endpoint
export const claudePlan = model => typeof model !== 'string' || !model || model.startsWith('claude') || model.startsWith('<');
// a model id -> its catalogue family (null: synthetic / unknown / none); memoised, one transcript repeats few ids
const FAM = new Map();
export const familyOf = model => { const k = String(model ?? ''); if (!FAM.has(k)) FAM.set(k, k ? modelInfo(loadCatalogue(), k).family : null); return FAM.get(k); };
const addTo = (o, fam, v) => { if (fam && v) o[fam] = (o[fam] || 0) + v; };
// parse complete lines of buf; entries = [tMs, key, cacheR, family, usd]; unknown record types / fields ignored (design 13: tolerant reader)
function parse(buf, entries) {
  const nl = buf.lastIndexOf(10);
  if (nl < 0) return 0;
  for (const line of buf.subarray(0, nl).toString('utf8').split('\n')) {
    if (!line.includes('"usage"')) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const m = j.message;
    if (!m || !m.usage || !j.timestamp) continue;
    if (!claudePlan(m.model)) continue;  // a claude-compatible provider run (GLM / Kimi ...) bills its own account (META-EXEC-S1)
    const t = Date.parse(j.timestamp);
    if (Number.isNaN(t)) continue;
    entries.push([t, m.id + ':' + (j.requestId || ''), m.usage.cache_read_input_tokens || 0, familyOf(m.model), usageUsd(m.usage, m.model)]);
  }
  return nl + 1;
}

/** The spend over transcripts under projectsDir in [sinceMs, until): { usd (list price), cr (cache reads), byFamily { <family>: cr },
 *  usdByFamily { <family>: usd }, bytesRead, files }. A message on several content-block lines counts once, at its largest usd (livecost's rule). */
export function spendSince(projectsDir, sinceMs, { cacheFile, until = Infinity } = {}) {
  const cache = cacheFile ? loadCache(cacheFile) : { v: CACHE_V, files: {} };
  let bytesRead = 0, files = 0;
  const seen = new Map();
  let cr = 0, usd = 0;
  const byFamily = {}, usdByFamily = {};
  for (const f of walk(projectsDir)) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    if (st.mtimeMs < sinceMs) continue;
    files++;
    let c = cache.files[f];
    if (!c || st.size < c.offset) c = cache.files[f] = { offset: 0, entries: [] };
    if (st.size > c.offset) {
      const fd = fs.openSync(f, 'r');
      try {
        const buf = Buffer.alloc(st.size - c.offset);
        const n = fs.readSync(fd, buf, 0, buf.length, c.offset);
        const used = parse(buf.subarray(0, n), c.entries);
        c.offset += used; bytesRead += used;
      } finally { fs.closeSync(fd); }
    }
    for (const [t, k, v, fam, $] of c.entries) {
      if (t < sinceMs || t >= until) continue;
      const was = seen.get(k);
      if (was === undefined) { cr += v; addTo(byFamily, fam, v); }
      if (was === undefined || $ > was) { usd += $ - (was ?? 0); addTo(usdByFamily, fam, $ - (was ?? 0)); seen.set(k, $); }
    }
  }
  if (cacheFile) {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    const tmp = `${cacheFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cache));
    fs.renameSync(tmp, cacheFile);
  }
  return { usd, cr, byFamily, usdByFamily, bytesRead, files };
}

// "dir/prefix-*.json" (one * in the file name) -> files; result jsons (claude -p --output-format json) with mtime >= since
function globFiles(pattern) {
  const dir = path.dirname(pattern), base = path.basename(pattern);
  const [pre, post = ''] = base.split('*');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter(n => base.includes('*') ? n.startsWith(pre) && n.endsWith(post) && n.length >= pre.length + post.length : n === base).map(n => path.join(dir, n));
}
// -> { usd, cr, byFamily, usdByFamily }: usd = the file at list price (livecost.resultUsd: each modelUsage model at its own price; no
// modelUsage = its usage at the default model), cr from its usage, the family splits from its modelUsage (keys = model ids)
export function jsonSpendSince(patterns = [], sinceMs, { until = Infinity } = {}) {
  let cr = 0, usd = 0;
  const byFamily = {}, usdByFamily = {};
  for (const p of patterns) for (const f of globFiles(p)) {
    try {
      const mt = fs.statSync(f).mtimeMs;
      if (mt < sinceMs || mt >= until) continue;
      const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
      cr += Number(j.usage?.cache_read_input_tokens) || 0; usd += resultUsd(j);
      for (const [model, u] of Object.entries(j.modelUsage || {})) {
        addTo(byFamily, familyOf(model), Number(u?.cacheReadInputTokens) || 0); addTo(usdByFamily, familyOf(model), resultUsd({ usage: j.usage, modelUsage: { [model]: u } }));
      }
    } catch { /* torn / not a result json */ }
  }
  return { usd, cr, byFamily, usdByFamily };
}
