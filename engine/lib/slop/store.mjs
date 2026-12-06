// guard-speed S1 (RM-b-82): the event logs the Guard answer reads (slop/checks.jsonl, slop/ratings.jsonl, scope/refusals.jsonl), kept
// parsed in memory and followed by their appended bytes - the records store's way (lib/livestate.mjs). A GET stats each log and reads
// only [offset, size) when it moved; a log rewritten (smaller, a new inode, its head changed) is read anew. The dashboard read each of
// them whole on every change (dash-speed S13's perChange): on a live machine every few answers, since a check or a refusal lands often.
// Unlike livestate a line that does not parse is skipped, never a stop: the old readers skipped it too (scope.mjs refusals), and one
// torn line of a hook's append must not hide every refusal after it. Only reads; the writers are host.mjs and the scope hook.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { key } from '../fsnap.mjs';

const HEAD = 4096;   // the bytes hashed to tell an append from a rewrite of the same or a bigger size
const sha1 = b => crypto.createHash('sha1').update(b).digest('hex');
const logs = new Map(), kept = new Map();   // key(file) -> its entry; k -> { sig, v }
// one counter for every log: a version is never reused, so a log read anew never matches a sig made before
let ver = 0;
const blank = () => ({ size: 0, mtimeMs: 0, ino: null, offset: 0, head: null, headLen: 0, rows: [] });

async function readOn(e) {
  const st = await fs.promises.stat(e.file).catch(() => null);
  if (!st) { if (e.ino !== null || e.offset) Object.assign(e, blank(), { version: ++ver }); return; }   // gone: no rows, as the readers took a missing file
  if (st.size === e.size && st.mtimeMs === e.mtimeMs && st.ino === e.ino) return;
  const fh = await fs.promises.open(e.file, 'r');
  try {
    const head = async n => { const b = Buffer.alloc(n); const { bytesRead } = await fh.read(b, 0, n, 0); return sha1(b.subarray(0, bytesRead)); };
    const anew = e.ino !== null && (st.ino !== e.ino || st.size < e.offset || (e.headLen > 0 && await head(e.headLen) !== e.head));
    let rows = anew ? [] : e.rows, offset = anew ? 0 : e.offset;
    if (st.size > offset) {   // the complete lines appended; a torn last line waits for its newline
      const b = Buffer.alloc(st.size - offset); await fh.read(b, 0, b.length, offset);
      const nl = b.lastIndexOf(10);
      if (nl >= 0) { let t = b.subarray(0, nl).toString('utf8'); if (!offset) t = t.replace(/^﻿/, '');
        rows = rows.concat(t.split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; /* a bad line: no row, the lines after it read on */ } })); offset += nl + 1; }
    }
    const headLen = Math.min(HEAD, offset), changed = anew || rows !== e.rows;
    Object.assign(e, { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino, offset, rows, ...(anew || headLen > e.headLen ? { headLen, head: await head(headLen) } : {}), ...(changed ? { version: ++ver } : {}) });
  } finally { await fh.close(); }
}
// one read of a log at a time: two at once would append the same [offset, size) twice
const follow = f => { const k = key(f); let e = logs.get(k); if (!e) logs.set(k, e = { file: f, ...blank(), version: 0, tail: Promise.resolve() });
  return (e.tail = e.tail.then(() => readOn(e), () => readOn(e))).then(() => e); };

/** the parsed rows of each file now, oldest first ([] for a missing file); the arrays are shared: a caller never changes them */
export const logRows = async files => (await Promise.all(files.map(follow))).map(e => e.rows);
/** fn(...rows of each file) kept under k until one of the files changes or extra (what else the value was made from) does */
export async function keep(k, files, fn, extra = '') {
  const es = await Promise.all(files.map(follow)), sig = es.map(e => e.version).join('|') + '|' + extra, c = kept.get(k);
  if (c?.sig === sig) return c.v;
  const v = fn(...es.map(e => e.rows)); kept.set(k, { sig, v }); return v;
}
