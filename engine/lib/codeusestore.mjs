// RM-a-92 code-use S2 (PLAN-code-use 5.2, SPEC 6.2 / 6.7; the contract is docs/code-use.md): the store of code use. foldUse turns S1's
// spool (<state>/code/use/spool/<YYYYMMDD>-<HHMM>[-<tag>].jsonl, one hand-over line per counted run) into one file per UTC day
// (days/<YYYY-MM-DD>.json, each listing the slots it holds) and meta.json (since, as_of, each path's last call and first sight, each file
// content's definitions). Kept 30 days, under 50 MB (blocks dropped from the oldest days first). useAt / useFile read it and never write.
// One state-level lock covers a whole fold: two folds claiming different slots would still read the same day totals and overwrite each
// other. A slot is claimed by a rename; a day file lists its slots, so a claim a crashed fold left after writing the day is deleted, not
// folded again. What the counter cannot give (the files a run loaded, a file's functions) comes from the code graph, read with noIndex:
// no graph gives null, never a guess.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { USE, useDir } from './codeuse.mjs';
import { atomicWrite } from './atomic.mjs';
import { readJsonS, readdirS, readText, readTextA, readdirA } from './fsnap.mjs';
import { withLock, HOME_RE } from './records.mjs';
import { graphAt, reach, symbols, LOAD_KINDS } from './codegraph.mjs';

export const USE_STORE = { v: 1, keep_days: 30, window_days: 7, max_bytes: 50 * 1024 * 1024, redraw_min: 15, bounds: [0.01, 0.10, 0.50] };
export const USE_STEPS = ['never ran', 'under 1 %', '1 to 10 %', '10 to 50 %', 'over 50 %'];
const CLAIM_STALE_MS = 10 * 60e3, DAY_MS = 86400e3, FN_KINDS = ['function', 'method'];

/** the step of a file's use: 0 when ranIn is 0; else by its share of the source's runs (bounds: < 1 %, < 10 %, <= 50 %, above) */
export function stepOf(ranIn, runs) {
  if (!ranIn || !runs) return 0;
  const s = ranIn / runs, [a, b, c] = USE_STORE.bounds;
  return s < a ? 1 : s < b ? 2 : s <= c ? 3 : 4;
}

const dayOf = ms => new Date(ms).toISOString().slice(0, 10);
/** the store's folders and files (sync.mjs's loop primes days/ before closedDays lists it) */
export const dirs = state => { const d = useDir(state); return { d, spool: path.join(d, 'spool'), claim: path.join(d, 'claim'), days: path.join(d, 'days'), meta: path.join(d, 'meta.json'), lock: path.join(d, 'fold.lock') }; };
/** a spool file's name -> { id, day, end } | null (UTC; end = the slot's end, slot_min after its start) */
function slotOf(name) {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(?:-[^.]+)?\.jsonl$/.exec(name);
  if (!m) return null;
  const start = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return { id: name.slice(0, -'.jsonl'.length), day: `${m[1]}-${m[2]}-${m[3]}`, end: start + USE.slot_min * 60000 };
}
const claimOf = name => { const m = /^(.+\.jsonl)\.(\d+)\.claim$/.exec(name); return m && { spool: m[1], at: +m[2] }; };
const ls = d => { try { return fs.readdirSync(d); } catch { return []; } };
/** the window's UTC days, oldest first: today and the 6 before it */
const windowDays = now => Array.from({ length: USE_STORE.window_days }, (_, i) => dayOf(now - (USE_STORE.window_days - 1 - i) * DAY_MS));
/** RM-a-93 S1: the window's closed days that have a day file -> their paths under the state, 'code/use/days/<d>.json', oldest first.
 * Today's is left out: every fold rewrites it. sync.mjs publishes these on the home branch; read through fsnap (the dashboard's loop) */
export function closedDays(state, now) {
  const { days } = dirs(state), have = new Set(readdirS(days).map(e => e.name)), rel = path.relative(state, days).split(path.sep).join('/');
  return windowDays(now).slice(0, -1).filter(d => have.has(d + '.json')).map(d => `${rel}/${d}.json`);
}
/** a file's text as the counter hashes it (S1: utf-8, BOM dropped; len in UTF-16 units) -> { len, sha, starts } */
function contentOf(text) {
  text = text.replace(/^﻿/, '');
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return { len: text.length, sha: crypto.createHash('sha1').update(text, 'utf8').digest('hex'), starts };
}
/** a character offset -> its 1-based line */
function lineAt(starts, off) { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= off) lo = m; else hi = m - 1; } return lo + 1; }

/** the slots a fold would take now: in the spool and ended more than the grace ago, or claimed by a fold dead for 10 minutes -> count */
export function foldable(state, now = Date.now()) {
  const o = dirs(state);
  return ls(o.spool).filter(n => { const s = slotOf(n); return s && s.end + USE.grace_ms < now; }).length
    + ls(o.claim).filter(n => { const c = claimOf(n); return c && now - c.at > CLAIM_STALE_MS; }).length;
}

/** fold every foldable slot into the day files and meta.json, under the state's fold lock ->
 *  { ok, slots, runs, skipped: { old_version, torn, stale_content }, days_dropped, as_of } */
export function foldUse({ state, repo, now = Date.now() }) {
  const o = dirs(state);
  fs.mkdirSync(o.d, { recursive: true });
  return withLock(o.lock, () => foldLocked(o, { state, repo, now }), { staleMs: CLAIM_STALE_MS, timeoutMs: CLAIM_STALE_MS });
}

function foldLocked(o, { state, repo, now }) {
  fs.mkdirSync(o.claim, { recursive: true }); fs.mkdirSync(o.days, { recursive: true });
  const held = [];   // [{ file (the claim), slot }]
  const claim = (from, name) => { const s = slotOf(name), to = path.join(o.claim, `${name}.${now}.claim`); try { fs.renameSync(from, to); held.push({ file: to, slot: s }); } catch { /* another took it */ } };
  for (const n of ls(o.claim)) { const c = claimOf(n); if (c && now - c.at > CLAIM_STALE_MS && slotOf(c.spool)) claim(path.join(o.claim, n), c.spool); }
  for (const n of ls(o.spool)) { const s = slotOf(n); if (s && s.end + USE.grace_ms < now) claim(path.join(o.spool, n), n); }
  const meta = readJsonS(o.meta) || { v: USE_STORE.v, since: null, as_of: null, paths: {}, blocks_dropped: [] };
  const skipped = { old_version: 0, torn: 0, stale_content: 0 }, days = new Map(), asIso = new Date(now).toISOString();
  const day = k => {
    if (!days.has(k)) {
      const x = readJsonS(path.join(o.days, k + '.json'));
      days.set(k, x ?? { v: USE_STORE.v, day: k, slots: [], sources: {}, files: {}, skipped: { old_version: 0, torn: 0, stale_content: 0 } });
    }
    return days.get(k);
  };
  const disk = new Map();   // path -> its content now (null: gone or no repo), read once per fold
  const onDisk = p => { if (!disk.has(p)) { let c = null; try { if (repo) c = contentOf(fs.readFileSync(path.join(repo, p), 'utf8')); } catch { /* gone or unreadable: c stays null, so its lines are file-level only */ } disk.set(p, c); } return disk.get(p); };
  let graph, runs = 0, slots = 0;
  const g = () => (graph ??= repo ? graphAt({ state, repo, noIndex: true }) : { ok: false, why: 'no repo' });
  const reached = new Map();
  const reachOf = entry => { if (!reached.has(entry)) { const gr = g(), r = gr.ok && gr.files.has(entry) ? reach(gr, [entry], { reverse: false, kinds: LOAD_KINDS }) : null; reached.set(entry, r?.rows && !r.truncated ? r.rows.map(x => x.file) : null); } return reached.get(entry); };
  const seePath = (p, src) => { const m = (meta.paths[p] ??= { src, seen: now, last: null, sha: null, gone: false, contents: {} }), c = onDisk(p); if (c) { m.sha = c.sha; m.contents[c.sha] ??= { since: asIso, defs: null, day: null }; } return m; };

  function addLine(line, slotDay) {
    const w = Number(line.w) > 0 ? Number(line.w) : 1, src = String(line.src || 'node'), kind = String(line.kind || '?'), cmd = String(line.cmd || '?');
    const D = day(Number.isFinite(line.at) ? dayOf(line.at) : slotDay);
    if (D.v !== USE_STORE.v) { skipped.old_version++; return; }
    const S = (D.sources[src] ??= { runs: 0, kinds: {}, every: {}, nograph: 0 }), F = (D.files[src] ??= {}), files = line.files || {};
    S.runs += w; S.kinds[kind] = (S.kinds[kind] || 0) + w; S.every[kind] = w; runs += w;
    const loaded = new Set(Object.keys(files));
    if (line.entry) { const r = reachOf(line.entry); if (r) for (const f of r) loaded.add(f); else S.nograph += w; }
    const entryOf = p => (F[p] ??= { called: 0, loaded: 0, calls: 0, cmds: {}, fns: {}, c: {} });
    for (const p of loaded) { entryOf(p).loaded += w; seePath(p, src); }
    for (const [p, x] of Object.entries(files)) {
      const e = entryOf(p), m = meta.paths[p], fc = (x.f || []).reduce((n, r) => n + Math.max(0, Number(r[2]) || 0), 0);
      const bmax = line.unit === 'line' ? (x.b || []).reduce((n, r) => Math.max(n, Number(r[2]) || 0), 0) : 0;
      if (fc > 0 || bmax > 0) { e.called += w; e.calls += w * (fc || bmax); e.cmds[cmd] = (e.cmds[cmd] || 0) + w; m.last = Math.max(m.last ?? 0, line.at || 0); }
      if (!(x.f?.length || x.b?.length)) continue;
      const c = onDisk(p), same = c && (line.unit === 'line' || (x.len === c.len && x.sha === c.sha));
      if (!same) { skipped.stale_content++; D.skipped.stale_content++; continue; }   // another content: file-level numbers only
      const ln = v => (line.unit === 'line' ? Number(v) : lineAt(c.starts, Number(v)));
      const C = (e.c[c.sha] ??= { f: {}, b: {} });
      m.contents[c.sha].day = D.day;
      for (const [name, start, calls] of x.f || []) {
        const at = ln(start), n = w * Math.max(0, Number(calls) || 0);
        const fe = (e.fns[name] ??= [0, at]); fe[0] += n; fe[1] = at;
        const ce = (C.f[at] ??= [name, 0]); ce[1] += n;
      }
      if (!D.blocks_dropped) for (const [s, t, n] of x.b || []) { const k = `${ln(s)}-${ln(line.unit === 'line' ? t : Math.max(Number(s), Number(t) - 1))}`; C.b[k] = (C.b[k] || 0) + w * Math.max(0, Number(n) || 0); }
    }
  }

  for (const h of held) {
    const D = day(h.slot.day);
    if (D.v === USE_STORE.v && D.slots.includes(h.slot.id)) continue;   // a crash after the day was written: its claim is only removed
    let text = '';
    try { text = fs.readFileSync(h.file, 'utf8'); } catch { continue; }
    slots++;
    for (const raw of text.split('\n')) {
      if (!raw.trim()) continue;
      let line;
      try { line = JSON.parse(raw); } catch { skipped.torn++; if (D.v === USE_STORE.v) D.skipped.torn++; continue; }
      if (line?.v !== USE.v) { skipped.old_version++; if (D.v === USE_STORE.v) D.skipped.old_version++; continue; }
      addLine(line, h.slot.day);
    }
    if (D.v === USE_STORE.v) D.slots.push(h.slot.id);
  }

  // the definitions of each content first seen now, when the graph's commit holds that very content (one norn-code run for all)
  const want = Object.entries(meta.paths).filter(([p, m]) => m.sha && m.contents[m.sha]?.defs === null && disk.get(p)?.sha === m.sha).map(([p]) => p);
  if (want.length && g().ok) {
    const gr = g(); let changed = null;
    try { changed = new Set(execFileSync('git', ['-C', repo, 'diff', '--name-only', gr.stamp.commit], { encoding: 'utf8', windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean)); } catch { /* no git: no defs */ }
    const ask = changed ? want.filter(p => gr.files.has(p) && !changed.has(p)) : [];
    const r = ask.length ? symbols({ state, repo, files: ask, at: gr.stamp.commit }) : null;
    for (const p of ask) { const x = r?.files?.[p]; if (x?.defs) meta.paths[p].contents[meta.paths[p].sha].defs = x.defs.filter(d => FN_KINDS.includes(d.kind)).map(d => [d.name, d.line, d.end_line]); }
  }

  // keeping: 30 days by name; gone paths; the size cap (blocks off from the oldest days first)
  const keepFrom = dayOf(now - (USE_STORE.keep_days - 1) * DAY_MS);
  for (const [k, D] of days) if (D.v === USE_STORE.v && k >= keepFrom) atomicWrite(path.join(o.days, k + '.json'), JSON.stringify(D));
  let days_dropped = 0;
  for (const n of ls(o.days)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(n) && n.slice(0, 10) < keepFrom) { fs.rmSync(path.join(o.days, n), { force: true }); days_dropped++; }
  const sized = () => ls(o.days).filter(n => n.endsWith('.json')).sort().map(n => ({ n, size: fs.statSync(path.join(o.days, n)).size }));
  let all = sized(), total = all.reduce((s, x) => s + x.size, 0);
  for (const x of all) {
    if (total <= USE_STORE.max_bytes) break;
    const f = path.join(o.days, x.n), D = readJsonS(f);
    if (!D || D.v !== USE_STORE.v || D.blocks_dropped) continue;
    for (const F of Object.values(D.files)) for (const e of Object.values(F)) for (const c of Object.values(e.c)) c.b = {};
    D.blocks_dropped = true; atomicWrite(f, JSON.stringify(D));
    total += fs.statSync(f).size - x.size;
    meta.blocks_dropped = [...new Set([...(meta.blocks_dropped || []), D.day])].sort();
  }
  all = sized();
  meta.blocks_dropped = (meta.blocks_dropped || []).filter(k => k >= keepFrom);
  for (const [p, m] of Object.entries(meta.paths)) {
    if (repo) m.gone = !onDisk(p) && !fs.existsSync(path.join(repo, p));
    for (const [sha, c] of Object.entries(m.contents)) if (sha !== m.sha && (!c.day || c.day < keepFrom)) delete m.contents[sha];
  }
  meta.since = all.length ? all[0].n.slice(0, 10) : meta.since;
  meta.as_of = asIso;
  atomicWrite(o.meta, JSON.stringify(meta));
  for (const h of held) fs.rmSync(h.file, { force: true });   // last: a crash before this leaves claims the day files already list
  return { ok: true, slots, runs, skipped, days_dropped, as_of: asIso };
}

// ---- the readers: never fold, never write ----

// RM-a-93 S2: a store's window is this computer's days plus every other home's copy of its closed days (<state>/homes/<h>/, S1's publish
// then the fetch, which never copies this home's own branch). Each home's day file of a day is that home's own count, so each is read
// once and merged with the rest; a copy that left the window stays on disk and is not read. The copy ends a day back (today never rides).
const roots = (state, ents) => { const hs = ents.filter(d => d.isDirectory() && HOME_RE.test(d.name)).map(d => d.name).sort(); return { hs, at: [state, ...hs.map(h => path.join(state, 'homes', h))] }; };
/** each root's window texts -> { texts: all of them (null: no day file), homes: { <id>: { to: its last day with a file } } (none in the window: not joined) } */
const joined = (hs, per, wd) => ({ texts: per.flat(), homes: Object.fromEntries(hs.flatMap((h, i) => { const j = per[i + 1].findLastIndex(t => t !== null); return j < 0 ? [] : [[h, { to: wd[j] }]]; })) });
/** the window's day texts of a store at this computer and every other home (daysOf: the store's days folder under a state) -> joined's answer */
export function homeWindow(state, daysOf, wd) {
  const { hs, at } = roots(state, readdirS(path.join(state, 'homes')));
  return joined(hs, at.map(r => wd.map(k => readText(path.join(daysOf(r), k + '.json')))), wd);
}
/** homeWindow for a request path: fs.promises only */
export async function homeWindowA(state, daysOf, wd) {
  const { hs, at } = roots(state, await readdirA(path.join(state, 'homes')));
  return joined(hs, await Promise.all(at.map(r => Promise.all(wd.map(k => readTextA(path.join(daysOf(r), k + '.json')))))), wd);
}
/** the computers an answer counts, for a head line: this computer, or how many and up to which day each other home's copy goes */
export const homesText = homes => { const hs = Object.entries(homes); return hs.length ? `${hs.length + 1} computers (here and ${hs.map(([h, x]) => `home ${h} to ${x.to}`).join(' and ')})` : 'this computer'; };
const daysOf = r => dirs(r).days;

/** the window's day files (parsed) -> { days: [day objects of v 1], old: count of another version } */
function windowOf(texts) {
  const out = { days: [], old: 0 };
  for (const t of texts) { if (t == null) continue; let D; try { D = JSON.parse(t); } catch { continue; } if (D?.v === USE_STORE.v) out.days.push(D); else out.old++; }
  return out;
}
/** per source and per path over the window's days -> { sources, nograph, paths: Map<path, Map<src, merged entry>>, skipped } */
function merge(days) {
  const sources = {}, nograph = {}, paths = new Map(), skipped = { old_version: 0, torn: 0, stale_content: 0 };
  for (const D of days) {
    for (const k of Object.keys(skipped)) skipped[k] += D.skipped?.[k] || 0;
    for (const [src, S] of Object.entries(D.sources)) {
      const T = (sources[src] ??= { runs: 0, kinds: {}, every: {} });
      T.runs += S.runs; for (const [k, n] of Object.entries(S.kinds)) T.kinds[k] = (T.kinds[k] || 0) + n;
      Object.assign(T.every, S.every); nograph[src] = (nograph[src] || 0) + (S.nograph || 0);
    }
    for (const [src, F] of Object.entries(D.files)) for (const [p, e] of Object.entries(F)) {
      const bySrc = paths.get(p) || paths.set(p, new Map()).get(p);
      const M = bySrc.get(src) || bySrc.set(src, { called: 0, loaded: 0, calls: 0, cmds: {}, fns: {}, c: {} }).get(src);
      M.called += e.called; M.loaded += e.loaded; M.calls += e.calls;
      for (const [c, n] of Object.entries(e.cmds)) M.cmds[c] = (M.cmds[c] || 0) + n;
      for (const [name, [n, line]] of Object.entries(e.fns)) { const f = (M.fns[name] ??= [0, line]); f[0] += n; f[1] = line; }
      for (const [sha, C] of Object.entries(e.c)) {
        const T = (M.c[sha] ??= { f: {}, b: {} });
        for (const [l, [name, n]] of Object.entries(C.f)) { const x = (T.f[l] ??= [name, 0]); x[1] += n; }
        for (const [k, n] of Object.entries(C.b)) T.b[k] = (T.b[k] || 0) + n;
      }
    }
  }
  return { sources, nograph, paths, skipped };
}
/** a path's sources, the one it was called in most runs of first, then loaded */
const ordered = bySrc => [...bySrc.entries()].sort((a, b) => b[1].called - a[1].called || b[1].loaded - a[1].loaded);
/** a path's source: ordered's first, then the store's first */
const pick = (bySrc, fallback) => (bySrc ? ordered(bySrc)[0] : null) ?? (fallback ? [fallback, null] : null);
const EMPTY = { called: 0, loaded: 0, calls: 0, cmds: {}, fns: {}, c: {} };
/** the counted function starts (lines) of a content inside a definition */
const ranIn = (starts, [, line, end]) => starts.some(l => l >= line && l <= end);

/** the store as the map reads it (sync) -> Use | { ok: false, why } */
export function useAt({ state, now = Date.now() }) {
  const o = dirs(state), meta = readJsonS(o.meta);
  if (!meta) return { ok: false, why: `no code use store: nothing folded yet in ${o.d}` };
  if (meta.v !== USE_STORE.v) return { ok: false, why: `the code use store is version ${meta.v}, this Norn reads ${USE_STORE.v}` };
  const wd = windowDays(now), hw = homeWindow(state, daysOf, wd), w = windowOf(hw.texts);
  const m = merge(w.days), files = new Map();
  m.skipped.old_version += w.old;
  for (const p of new Set([...Object.keys(meta.paths), ...m.paths.keys()])) {
    const mp = meta.paths[p] || {}, bySrc = m.paths.get(p), [src, e0] = pick(bySrc, mp.src) || [];
    if (!src) continue;
    const defs = mp.sha ? mp.contents?.[mp.sha]?.defs ?? null : null, data_only = defs ? defs.length === 0 : null;
    const entryOf = (src, e) => {
      const runs = m.sources[src]?.runs || 0, starts = Object.keys(e.c[mp.sha]?.f || {}).map(Number), loaded_in = m.nograph[src] ? null : e.loaded;
      return { source: src, runs, called_in: e.called, loaded_in, calls: e.calls,
        step: data_only ? stepOf(loaded_in ?? 0, runs) : stepOf(e.called, runs), last: mp.last ?? null, seen: mp.seen ?? null,
        cmds: Object.entries(e.cmds).sort((a, b) => b[1] - a[1]),
        fns: Object.entries(e.fns).map(([name, [n, line]]) => [name, line, n]).sort((a, b) => b[2] - a[2]).slice(0, 20),
        fns_total: defs ? defs.length : null, fns_never: defs ? defs.filter(d => !ranIn(starts, d)).length : null, data_only, gone: !!mp.gone };
    };
    const x = entryOf(src, e0 || EMPTY);
    // RM-a-95 S3: the map steps a browser file by the page's own counts and shows the server's beside them, so a path both counted
    // carries every source's entry, in the pick's order; every other path keeps the one pick
    if (bySrc?.has('browser') && bySrc.size > 1) x.each = Object.fromEntries(ordered(bySrc).map(([k, e]) => [k, entryOf(k, e)]));
    files.set(p, x);
  }
  const sources = Object.fromEntries(Object.entries(m.sources).map(([k, S]) => [k, { runs: S.runs, kinds: S.kinds, every: S.every }]));
  return { ok: true, v: USE_STORE.v, window: { days: USE_STORE.window_days, from: wd[0], to: wd.at(-1) }, homes: hw.homes, since: meta.since, as_of: meta.as_of, sources, files, skipped: m.skipped };
}

/** a file's lines as the viewer reads them (a request path: fs.promises only) -> FileLines */
export async function useFile({ state, repo, file, now = Date.now() }) {
  const fp = fs.promises, o = dirs(state), read = f => fp.readFile(f, 'utf8').catch(() => null);
  const mt = await read(o.meta);
  let meta = null; try { meta = JSON.parse(mt); } catch { /* none or torn: meta stays null and the answer below is "no store" */ }
  if (!meta || meta.v !== USE_STORE.v) return { measured: false, why: `no code use store in ${o.d}` };
  const w = windowOf((await homeWindowA(state, daysOf, windowDays(now))).texts);
  const m = merge(w.days), mp = meta.paths[file], [src, e] = pick(m.paths.get(file), null) || [];
  if (!src) return { measured: false, why: `no source counted ${file} in the last ${USE_STORE.window_days} days` };
  const text = await read(path.join(repo, file)), c = text == null ? null : contentOf(text), C = c && e.c[c.sha];
  const base = { measured: true, source: src, runs: m.sources[src]?.runs || 0, called_in: e.called, calls: e.calls };
  if (!C) return { ...base, since: null, stale: true, max: 0, lines: [], fns: [] };
  const defs = mp?.contents?.[c.sha]?.defs ?? null, starts = Object.entries(C.f).map(([l, [name, n]]) => [Number(l), name, n]);
  const callsOf = d => starts.filter(([l]) => l >= d[1] && l <= d[2] && innermost(defs, l) === d).reduce((s, x) => s + x[2], 0);
  const fns = defs ? defs.map(d => [d[0], d[1], d[2], callsOf(d)]) : starts.map(([l, name, n]) => [name, l, l, n]);
  const paint = new Array(c.starts.length + 1), lay = (a, b, n) => { for (let i = Math.max(1, a); i <= Math.min(b, c.starts.length); i++) paint[i] = n; };
  for (const d of [...fns].sort((a, b) => (b[2] - b[1]) - (a[2] - a[1]))) if (defs) lay(d[1], d[2], d[3]);
  for (const [a, b, n] of Object.entries(C.b).map(([k, n]) => [...k.split('-').map(Number), n]).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))) lay(a, b, n);
  const lines = [];
  for (let i = 1; i < paint.length; i++) { if (paint[i] === undefined) continue; const last = lines.at(-1); if (last && last[1] === i - 1 && last[2] === paint[i]) last[1] = i; else lines.push([i, i, paint[i]]); }
  return { ...base, since: mp?.contents?.[c.sha]?.since ?? null, stale: false, max: lines.reduce((x, r) => Math.max(x, r[2]), 0), lines, fns: fns.sort((a, b) => b[3] - a[3] || a[1] - b[1]) };
}
/** the smallest definition holding a line */
const innermost = (defs, l) => defs.filter(d => l >= d[1] && l <= d[2]).sort((a, b) => (a[2] - a[1]) - (b[2] - b[1]))[0];
