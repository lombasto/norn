// lanes-speed: a records fold's items grouped by lane, in one pass, for the per-lane readers (purpose.mjs, laneout.mjs, the dash's
// Lanes rows). A fold's items object has thousands of keys (V8 keeps it in dictionary mode): one Object.values of it cost 1.4 ms on
// home b, and the Lanes rows took ~8 of them per lane (223 lanes = 4 s a request). The caller that reads many lanes builds the index
// once and hands it on; a reader called alone builds its own. Plain data of the call: no cache here (a caller that edits its items
// builds a new index; the dash keeps one beside its fold, which is replaced, never edited).
import { idNum as num } from './nid.mjs';
import { laneHere } from './records.mjs';

/** laneIndex(items, home) -> { all: the items array, runs(lane): its runs, every role, newest first; questions(lane), records(lane): the lane's questions / every record on that lane, in the items' order },
 *  lane as this home types it. home: homeOf's | null (a solo dir): a question or a decision may be another home's, on its own lane of the name (laneHere). Treat the arrays as read-only: they are shared. */
export function laneIndex(items, home = null) {
  const all = Object.values(items || {}), by = new Map(), runs = new Map(), qs = new Map(), at = (m, k) => m.get(k) ?? (m.set(k, []), m.get(k));
  for (const r of all) { if (r?.data?.lane == null) continue; const l = r.kind === 'run' ? r.data.lane : laneHere(r, home, items); at(by, l).push(r); if (r.kind === 'run') at(runs, l).push(r); else if (r.kind === 'question') at(qs, l).push(r); }
  for (const rs of runs.values()) rs.sort((a, b) => num(b.id) - num(a.id));   // stable: equal numbers keep the items' order
  return { all, runs: l => runs.get(l) ?? [], questions: l => qs.get(l) ?? [], records: l => by.get(l) ?? [] };
}
