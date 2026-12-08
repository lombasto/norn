// dash-speed S4 (RM-b-82, PLAN.md 2.1): the state store. A long-lived process (the dashboard, from a later stage) follows each event
// log it names by its appended bytes: poll() stats the log and reads only [offset, size), so a GET no longer re-reads and re-parses
// 7 to 15 logs whole. readEvents (records.mjs) asks the store first, the way it asks the request snapshot (fsnap.mjs), so every fold
// reads memory with no change of its own; the folds the store memoises (memo) are keyed by the versions of the logs they read.
// Without a store (the CLI) nothing here is consulted. The store only reads: it never writes or deletes a log.
// parity() re-reads the logs plainly in a Worker, up to the store's offsets, and digests the fold: the check that following is right.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { key } from './fsnap.mjs';

const HEAD = 4096;   // the bytes hashed to tell an append from a rewrite of the same or a bigger size
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex');
// every log some open store holds (resolved path -> entry): one process-wide lookup, like fsnap's snapshot (the dashboard: a store per project)
const held = new Map();
// memoised folds: key -> { v, deps [[entry, version]] }; the frames collect the entries a fold read (a nested memo hands its deps up)
const memos = new Map(), frames = [];
// dash-speed S5: a write in this process (records.mjs record / recordAsync) or a new store marks its log dirty: until a poll has read
// past it the log is read plainly (and nothing is memoised), so this process reads its own write at once; a write plans on a plain
// read (plainRead)
const dirty = new Set();
let plainDepth = 0;

// the heap one parsed JSON value takes, estimated from its shape at intake (64-bit V8, no pointer compression, as Node ships): a
// string its 16-byte header + its chars, an object 24 + 8 per field, an array its header + 8 per slot, an integer a small int (0).
// Property names, and string values of up to 10 chars, are interned by JSON.parse: counted once per process (shorts). The shape
// misses the hidden classes and backing stores: x FIT (1.15), fitted on the live logs of home b (2026-12-01; NOTES-S4.md): 0.76 to
// 1.07 of the measured v8 growth, where a per-byte factor (PLAN.md's 1.4) misses by up to 45 % (the logs take 1.34 to 2.4 x bytes).
const r8 = n => (n + 7) & ~7, SHORT = 10, shorts = new Set(), FIT = 1.15;
function heapOf(v) {
  if (typeof v === 'string' && v.length <= SHORT) { if (shorts.has(v)) return 0; shorts.add(v); }
  if (typeof v === 'string') { let wide = false; for (let i = 0; i < v.length && !wide; i++) wide = v.charCodeAt(i) > 255; return r8(16 + v.length * (wide ? 2 : 1)); }
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 2 ** 31 ? 0 : 16;
  if (v === null || typeof v !== 'object') return 0;
  let s;
  if (Array.isArray(v)) { s = 48 + 8 * v.length; for (const x of v) s += heapOf(x); }
  else { s = 24; for (const k in v) s += 8 + heapOf(v[k]); }
  return s;
}
// every reader shares one parsed event: frozen, a caller that would change it (and so every other reader's view) throws instead
const freeze = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { for (const k in v) freeze(v[k]); Object.freeze(v); } return v; };

// stores: the open stores that follow it; tail: its reads, one at a time
const blank = file => ({ file, key: key(file), size: 0, ino: null, mtimeMs: 0, head: null, headLen: 0, offset: 0, lines: 0, events: Object.freeze([]), version: 0, broken: null, heap: 0, wrote: 0, stores: 0, tail: Promise.resolve() });
function clear(e) { Object.assign(e, { size: 0, ino: null, mtimeMs: 0, head: null, headLen: 0, offset: 0, lines: 0, events: Object.freeze([]), broken: null, heap: 0 }); }

// the complete lines of [e.offset, size) onto e (a torn last line waits: offset stays before it); the RecordError text is parseEvents'
// (records.mjs), line numbers counted from the file's start. A line that does not parse stops the log: broken until it is rewritten.
async function readOn(e, fh, size) {
  if (size <= e.offset) return false;
  const b = Buffer.alloc(size - e.offset); await fh.read(b, 0, b.length, e.offset);
  const nl = b.lastIndexOf(10); if (nl < 0) return false;
  let text = b.subarray(0, nl).toString('utf8'); if (e.offset === 0) text = text.replace(/^﻿/, '');
  const add = [];
  for (const l of text.split('\n')) {
    let ev; try { ev = JSON.parse(l); } catch { e.broken = `${e.file}: line ${e.lines + add.length + 1} is not JSON - integrity error`; break; }
    add.push(freeze(ev)); e.heap += 8 + heapOf(ev);
  }
  if (!e.broken) { e.offset += nl + 1; e.lines += add.length; }
  e.events = Object.freeze(e.events.concat(add));
  return true;
}
// the head hash over the first min(HEAD, offset) bytes: a log that grew keeps it, one rewritten from its start does not
async function headOf(fh, n) { const b = Buffer.alloc(n); const { bytesRead } = await fh.read(b, 0, n, 0); return sha1(b.subarray(0, bytesRead)); }

// one log, one poll -> 'changed' | 'reset' | 'broken' | null; a dirty mark from before its stat is read past, so it clears. One read
// of a log at a time (e.tail): the stores that share it poll on their own chains, and two reads of one [offset, size) append it twice
const follow = e => (e.tail = e.tail.then(() => followOne(e), () => followOne(e)));
async function followOne(e) { const w = e.wrote, r = await followOn(e); if (e.wrote === w) dirty.delete(e); return r; }
async function followOn(e) {
  const st = await fs.promises.stat(e.file).catch(() => null);
  if (!st) { if (e.ino === null && !e.offset) return null; clear(e); e.version++; return 'reset'; }   // gone: it reads as empty, as readEvents does
  if (st.size === e.size && st.mtimeMs === e.mtimeMs && st.ino === e.ino) return null;
  const fh = await fs.promises.open(e.file, 'r');
  try {
    const rewritten = e.ino !== null && (st.ino !== e.ino || st.size < e.offset || !!e.broken || (e.headLen > 0 && await headOf(fh, e.headLen) !== e.head));
    if (rewritten) clear(e);
    const grew = await readOn(e, fh, st.size);
    Object.assign(e, { size: st.size, ino: st.ino, mtimeMs: st.mtimeMs });
    if (e.headLen < HEAD && e.offset > e.headLen) { e.headLen = Math.min(HEAD, e.offset); e.head = await headOf(fh, e.headLen); }
    if (!grew && !rewritten) return null;
    e.version++;
    return e.broken ? 'broken' : rewritten ? 'reset' : 'changed';
  } finally { await fh.close(); }
}

/** the digest of a fold: sha1 of its sorted `id state updated history-length` lines (PLAN.md 2.1, the parity check) */
export const digestOf = st => sha1(Object.values(st.items).map(i => `${i.id} ${i.state} ${i.updated} ${i.history.length}`).sort().join('\n'));

/**
 * createStore({ files }) -> { poll, entry, stats, offsets, digest, parity, close }. poll() -> { changed, reset, broken } (the files,
 * as given); entry(file) -> { size, ino, mtimeMs, head, offset, events, version, broken, ... }; stats() -> { bytes, heap_est }.
 * close() -> a promise that settles once no poll of this store is mid-read (its logs open: Windows deletes no folder under them).
 */
export function createStore({ files = [] } = {}) {
  // one entry a log, process-wide: a log an open store follows already is shared (the machine's crew log is in every project's
  // store), so each of them polls it. A second entry took the first's place in `held`, the first was never polled again and its
  // start mark never cleared: one mark turns every memo off, so each GET folded anew (dash-hotloops: closureCtx built per ask).
  // a log no poll has read yet is dirty: its blank entry is no view of the file (a POST at the dashboard's start read no runs)
  const mine = []; let open = true;
  for (const f of files) { let e = held.get(key(f)); if (!e) { e = blank(f); held.set(e.key, e); dirty.add(e); } if (!mine.includes(e)) { e.stores++; mine.push(e); } }
  const pollAll = async () => {
    const out = { changed: [], reset: [], broken: [] };
    if (!open) return out;   // closed: a log another store still holds is its to read
    // every log at once (each keeps its own read chain, e.tail): one after another, a busy machine gave each stat its own CPU slice
    // and every GET (primeFor) waited N of them (CI-48036554342). out stays in file order
    const rs = await Promise.all(mine.map(e => (held.get(e.key) === e ? follow(e) : null)));
    rs.forEach((r, i) => { if (r) out[r].push(mine[i].file); });
    return out;
  };
  let last = Promise.resolve();
  const store = {
    // one poll at a time, chained: two reads of the same [offset, size) at once would append its lines twice. A poll that threw
    // (its caller got the error) still lets the next one run: it starts over from the offsets the failed one left
    poll: () => (last = last.then(pollAll, pollAll)),
    entry: f => mine.find(e => e.key === key(f)) ?? null,
    stats: () => ({ files: mine.length, bytes: mine.reduce((n, e) => n + e.offset, 0), heap_est: Math.round(FIT * mine.reduce((n, e) => n + e.heap, 0)) }),
    offsets: () => mine.map(e => [e.file, e.offset]),
    async digest(dir) { const { loadState } = await import('./records.mjs'); return digestOf(loadState(dir)); },
    // a plain loadState of dir from disk in a Worker, each held log read up to this store's offset (what the store has folded)
    parity: dir => new Promise((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), { workerData: { livestateParity: { dir, upto: store.offsets() } } });
      w.once('message', m => (m.error ? reject(new Error(m.error)) : resolve(m.digest))); w.once('error', reject);
      w.once('exit', c => reject(new Error(`parity worker exited ${c}`)));
    }),
    // a log another open store still follows stays held; the memos over a log that went are dropped. A poll after it reads nothing
    // (its logs are no longer held); the one running finishes its read, and the promise waits for it (CI-47296009694)
    close() { const done = last.then(() => {}, () => {}); if (!open) return done; open = false; for (const e of mine) if (!--e.stores) { held.delete(e.key); dirty.delete(e); }
      for (const [k, m] of memos) if (m.deps.some(([e]) => held.get(e.key) !== e)) memos.delete(k);
      return done; },
  };
  return store;
}

/** the store's entry for file, or undefined (no store holds it: read the file); a fold in a memo frame records it as a dependency */
export function heldEntry(file) {
  if (!held.size || plainDepth) return undefined;
  const e = held.get(key(file));
  if (dirty.has(e)) return undefined;
  if (e) for (const f of frames) f.set(e, e.version);
  return e;
}
/** fn() memoised under k while every log it read through the store keeps its version; no store: fn() each call. A log fn reads that
 * no store holds is not a dependency: the store's owner names every log its folds read. */
export function memo(k, fn) {
  if (!held.size || plainDepth || dirty.size) return fn();
  const m = memos.get(k);
  if (m && m.deps.length && m.deps.every(([e, v]) => held.get(e.key) === e && e.version === v)) { for (const f of frames) for (const [e, v] of m.deps) f.set(e, v); return m.v; }
  const deps = new Map(); frames.push(deps);
  let v; try { v = fn(); } finally { frames.pop(); }
  for (const f of frames) for (const [e, ver] of deps) f.set(e, ver);
  memos.set(k, { v, deps: [...deps] });
  return v;
}

/** this process appended to file: a store holding it reads it plainly until its next poll */
export function wrote(file) { const e = held.get(key(file)); if (e) { e.wrote++; dirty.add(e); } }
/** fn() (sync) with every log read plainly: a write's checks never plan on what a store has not polled yet */
export function plainRead(fn) { plainDepth++; try { return fn(); } finally { plainDepth--; } }

// the parity Worker: each log read whole with the plain parser, cut at the store's offset, held as a pinned entry; then loadState
if (!isMainThread && workerData?.livestateParity) {
  const { dir, upto } = workerData.livestateParity;
  // no top-level await: records.mjs imports this module, and an await here would hold its evaluation (exit 13, a cycle)
  import('./records.mjs').then(({ parseEvents, loadState }) => {
    for (const [file, n] of upto) {
      const e = blank(file); held.set(e.key, e);
      let raw; try { raw = fs.readFileSync(file).subarray(0, n).toString('utf8').replace(/^﻿/, ''); } catch { raw = ''; }
      try { e.events = parseEvents(file, raw); } catch (err) { e.broken = err.message; }
    }
    parentPort.postMessage({ digest: digestOf(loadState(dir)) });
  }).catch(err => parentPort.postMessage({ error: String(err?.stack || err) }));
}
