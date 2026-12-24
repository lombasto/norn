// ui-spend-slop: the Slop page's past - which findings closed, per type. The seen store (advisory.mjs seen.json) keeps id -> first_seen
// only (no type, no close), so this keeps <state>/advisory/closed.json:
//   { since (when the store began), open: { id: [type, first_seen] }, closed: [[id, type, first_seen, closed_at]] (the last KEEP) }
// Stepped on a full Guard view (server.mjs guardOf, never while the instruction scan is pending or a part failed): an id gone from the
// view closes, only for the types the view covers (SloppaChoppa off = code ids stay as they were). A lint hint (H-) is kept by what it says
// and where, not by its id: that one holds its line, so an edit above it would close it and open another. A scope refusal
// (R- id) stays out: it is never fixed, it leaves the view when its lane moves on or lands (guardview.mjs openRefusals) - closed it
// would read as fixed. A store that still holds R- ids drops them on its next step, never as closed; its old closed R- lines count nothing.
// Nor is a branch's finding (S- id) closed when its branch is over (landed, dropped, its lane archived): it left with the branch, unfixed.
// Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicWriteAsync } from './atomic.mjs';

const DAY = 86400000, KEEP = 5000;
export const histFile = state => path.join(state, 'advisory', 'closed.json');
const tracked = r => typeof r?.id === 'string' && !r.id.startsWith('R-');
/** the rows' ids in the store: a hint's is its kind, file and text, and its number among equals */
const keysOf = rows => { const n = new Map(); return rows.map(r => {
  if (!String(r?.id).startsWith('H-')) return r?.id;
  const k = [r.surface, r.places?.[0]?.file, r.why].join('|');
  n.set(k, (n.get(k) ?? 0) + 1);
  return 'H-' + createHash('sha1').update(`${k}|${n.get(k)}`).digest('hex').slice(0, 10); }); };

/** the pure step: h (null = no store yet) + the view's rows + the types it covers -> { h, dirty } (dirty = write it back). left() -> the ids that
 * left with a branch (slop/host.mjs leftWithBranch), asked only when a branch's finding is gone */
export function stepHist(h0, rows, { types, now = Date.now(), left = () => new Set() }) {
  const iso = new Date(now).toISOString(), cover = new Set(types), here = new Set(), keys = keysOf(rows);
  const h = { since: h0?.since ?? iso, open: { ...(h0?.open || {}) }, closed: [...(h0?.closed || [])] };
  let dirty = !h0;
  for (const [i, r] of rows.entries()) {
    if (!tracked(r) || !cover.has(r.type)) continue;
    const id = keys[i];
    here.add(id);
    if (!h.open[id]) { h.open[id] = [r.type, r.first_seen ?? iso]; dirty = true; }
  }
  for (const id of Object.keys(h.open)) if (!tracked({ id })) { delete h.open[id]; dirty = true; }
  const gone = Object.entries(h.open).filter(([id, [type]]) => cover.has(type) && !here.has(id)), over = gone.some(([id]) => id.startsWith('S-')) ? left() : new Set();
  for (const [id, [type, first]] of gone) { delete h.open[id]; if (!over.has(id)) h.closed.push([id, type, first, iso]); dirty = true; }
  if (h.closed.length > KEEP) h.closed = h.closed.slice(-KEEP);
  return { h, dirty };
}

/** h -> { since, types: { <type>: { closed, opened7, closed7, net7 } } } (a type with nothing open or closed is absent); null -> null */
export function histTypes(h, now = Date.now()) {
  if (!h) return null;
  const cut = now - 7 * DAY, recent = t => Date.parse(t) >= cut, out = {}, of = t => (out[t] ??= { closed: 0, opened7: 0, closed7: 0, net7: 0 });
  for (const [id, [type, first]] of Object.entries(h.open)) { if (!tracked({ id })) continue; of(type); if (recent(first)) out[type].opened7++; }
  for (const [id, type, first, at] of h.closed) { if (!tracked({ id })) continue; const x = of(type); x.closed++; if (recent(first)) x.opened7++; if (recent(at)) x.closed7++; }
  for (const x of Object.values(out)) x.net7 = x.opened7 - x.closed7;
  return { since: h.since, types: out };
}

// a missing store starts one; a corrupt one throws: read as none it would be written over, the closed history lost
const valid = (h, f) => { if (h && typeof h === 'object' && h.open && typeof h.open === 'object' && Array.isArray(h.closed)) return h; throw new Error(`${f}: not a closed-findings store (open + closed)`); };
/** read the store, step it with the view (step = false: read only), write it back when it changed -> histTypes (null: no store yet) */
export async function slopHist(state, rows, { types, now = Date.now(), step = true, left } = {}) {
  if (!state) return null;
  const f = histFile(state);
  const t = await fs.promises.readFile(f, 'utf8').catch(e => { if (e.code === 'ENOENT') return null; throw e; });
  const h0 = t === null ? null : valid(JSON.parse(t), f);
  if (!step) return histTypes(h0, now);
  const { h, dirty } = stepHist(h0, rows, { types, now, left });
  if (dirty) {
    try { await atomicWriteAsync(f, JSON.stringify(h), { dir: true }); } catch { /* read-only state: this answer counts from memory, nothing is kept */ }
  }
  return histTypes(h, now);
}
