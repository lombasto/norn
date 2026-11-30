// code-tokens S5 (DIR-a-85): a brief's reading list priced before the run burns it. readingList takes the paths of a brief's
// `## Read first` / hand-off's `## Read next` list; priceList counts each with tokens.mjs readTokens (the file read whole, or the
// named lines); priceLine says it against the hand-off line of the run's role (ctxlimit.mjs). A line, never a gate: nothing refused,
// nothing stored (SPEC-code-tokens.md sec. 5). Readers: `norn run` at a launch, `norn size` (per session and --brief).
import fs from 'node:fs';
import path from 'node:path';
import { readTokens } from './tokens.mjs';
import { clean } from './ready.mjs';

export const MAX_ENTRIES = 200;   // a launch reads only what the list names, and at most this many of them
const HEAD = /^#{1,6}[ \t]+read[ \t]+(?:first|next)[ \t]*#*[ \t]*$/i, ANY_HEAD = /^#{1,6}[ \t]/, ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/;
const RANGED = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/;
// a path: no URL; a folder separator, or a file name with an extension (a bare name needs two letters of it: not "e.g")
const isPath = p => /[A-Za-z0-9]/.test(p) && !/:\/\//.test(p) && !/^\d/.test(p) && (/[\\/]/.test(p) || /^[\w.~@-]+\.[A-Za-z]\w{1,7}$/.test(p));

/** a brief's / hand-off's text -> [{ path, from, to }] of every path in the items of its `## Read first` / `## Read next` lists (once each) */
export function readingList(text) {
  const out = [], seen = new Set();
  let on = false;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (ANY_HEAD.test(line)) { on = HEAD.test(line.trim()); continue; }
    const m = on && ITEM.exec(line);
    if (!m) continue;
    for (const w of m[1].split(/\s+/).map(clean).filter(Boolean)) {
      const r = RANGED.exec(w);
      if (!r || !isPath(r[1])) continue;
      const e = { path: r[1], from: r[2] ? +r[2] : null, to: r[2] ? +(r[3] ?? r[2]) : null }, k = `${e.path}|${e.from}|${e.to}`;
      if (!seen.has(k)) { seen.add(k); out.push(e); }
    }
  }
  return out;
}

const binary = buf => buf.subarray(0, 8192).includes(0);
const range = e => (e.from ? `${e.path}:${e.from}-${e.to}` : e.path);

/**
 * entries (readingList) -> { tokens, files, heaviest: { path, tokens } | null, not_priced: [{ path, why }], rows: [{ path, from, to, tokens }],
 * entries, priced_entries }. Each path against `root` unless absolute; a folder, a missing file or a binary is not priced, never guessed.
 */
export function priceList(entries, { root = process.cwd() } = {}) {
  const rows = [], not_priced = [], take = entries.slice(0, MAX_ENTRIES);
  for (const e of take) {
    const f = path.isAbsolute(e.path) ? e.path : path.resolve(root, e.path);
    let st = null;
    try { st = fs.statSync(f); } catch { /* missing */ }
    if (!st) { not_priced.push({ path: range(e), why: 'missing' }); continue; }
    if (st.isDirectory()) { not_priced.push({ path: range(e), why: 'folder' }); continue; }
    let buf;
    try { buf = fs.readFileSync(f); } catch (x) { not_priced.push({ path: range(e), why: `unreadable (${x.code || x.message})` }); continue; }
    if (binary(buf)) { not_priced.push({ path: range(e), why: 'binary' }); continue; }
    const text = e.from ? buf.toString('utf8').split('\n').slice(e.from - 1, e.to).join('\n') : buf;
    rows.push({ path: e.path, from: e.from, to: e.to, tokens: readTokens(text) });
  }
  const top = rows.reduce((a, r) => (!a || r.tokens > a.tokens ? r : a), null);
  return { tokens: rows.reduce((n, r) => n + r.tokens, 0), files: rows.length, heaviest: top ? { path: top.path, tokens: top.tokens } : null,
    not_priced, rows, entries: entries.length, priced_entries: take.length };
}

/** a brief's text + where its paths live -> its price (null = no reading list in it) */
export function priceBrief(text, { root } = {}) {
  const list = readingList(text);
  return list.length ? priceList(list, { root }) : null;
}

const tk = n => (n < 1000 ? `~${n}` : `~${Math.round(n / 1000)}k`);
/** a price (null = no list) and the hand-off line in k tokens -> the one line `norn run` and `norn size` print */
export function priceLine(price, handoffK) {
  if (!price) return 'reading list: none in the brief';
  const share = handoffK ? ` = ${Math.round((price.tokens / (handoffK * 1000)) * 100)} % of the hand-off line (${handoffK}k)` : '';
  return `reading list: ${price.files} file${price.files === 1 ? '' : 's'}, ${tk(price.tokens)} tokens to read whole${share}`
    + (price.heaviest ? `; heaviest ${price.heaviest.path} ${tk(price.heaviest.tokens)}` : '')
    + (price.not_priced.length ? `; ${price.not_priced.length} not priced (${price.not_priced.slice(0, 3).map(x => `${x.path}: ${x.why}`).join(', ')}${price.not_priced.length > 3 ? ', ...' : ''})` : '')
    + (price.entries > price.priced_entries ? `; only the first ${price.priced_entries} of ${price.entries} entries priced` : '');
}
