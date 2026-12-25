// Record weight (UI redesign 2026-11-20, the Records page): how much each directive and decision matters NOW - where it is cited
// (other records, runs, notes files, ledger lines), the runs / lanes / records that cite it, what it supersedes, its conflicts
// (a possible duplicate directive, an owner overrule), its age and how long it stood in force (an order that ended by itself: until
// that end, inforce.mjs), and its recorded violations (only what a guard or Norn's scope hook wrote down, citing it - nothing is
// guessed). Pure over the folded items and the texts the caller read (the dash reads the ledger, the notes and the refusals on
// fs.promises). Node built-ins only.
import { dupPairs, tokensOf } from './dupdirs.mjs';
import { ordersOver } from './inforce.mjs';
import { NID } from './nid.mjs';

const ID = new RegExp(`\\b(?:${NID('DIR')}|${NID('DEC')})\\b`, 'g');   // DIR-a-5 too: a home's ids (NID)
const DAY = 864e5;
const IN_FORCE = ['active', 'in-force'];
const idsIn = t => [...new Set(String(t ?? '').match(ID) || [])];
// the text of a record: its data and its history events' data (ids, prose, reasons), never its own id field
const textOf = i => JSON.stringify([i.data ?? null, (i.history || []).map(h => h.data ?? null), i.end ?? null, i.park ?? null]);
// a record's tokens (the ids its text names; an active directive's words for dupPairs) by its version: updated + its event count (two events
// in one second share an updated). The dash asks every GET: re-tokenising every record each time was most of GET /api/records (S10a).
function tokens(cache, i) {
  const k = `${i.updated ?? ''}|${(i.history || []).length}`;
  let c = cache.get(i.id);
  if (!c || c.k !== k) { c = { k, ids: idsIn(textOf(i)) }; cache.set(i.id, c); }
  return c;
}
// an active directive's tokens for dupPairs, kept beside its ids (no data: no words, as dupPairs reads it); keep() drops the records no longer in the fold
const dupTokens = cache => i => { const c = tokens(cache, i); return (c.dup ??= tokensOf(i.data?.text)); };
const keep = (cache, all) => { const live = new Set(all.map(i => i.id)); for (const id of cache.keys()) if (!live.has(id)) cache.delete(id); };
// the DIR / DEC ids of the ledger's lines, once per lines array (the dash keeps the array per file version: records-speed S1); the regex
// over every line of a 0.8 MB ledger was a third of each weighing
const ledgerIds = new WeakMap(), idsOfLines = ls => ledgerIds.get(ls) ?? ledgerIds.set(ls, ls.flatMap(idsIn)).get(ls);

/**
 * recordWeights(items, { ledger: [line], notes: [{ lane, path, text }] (a file once per lane that shares it: it counts once), refusals: [{ run, rule, why, at, tool, target, watch? }], now, cache, laneOf })
 * laneOf = a record -> the lane it is or names, as this home types it (records.mjs laneHere: two homes may each have a lane of one name); items = the folded records ({ id: item } or a list, every kind); cache = a Map the caller keeps per project (each record's tokens by
 * version; a record gone from items leaves it). -> { <DIR|DEC id>: { cited: { records, runs, notes, ledger, total },
 * by: { runs: [id], lanes: [name], records: [id], notes: [path] }, supersedes: [id], superseded_by, conflicts: [{ id, why }],
 * age_days, stood_days, violations: [{ source, run?, why, at? }] } }
 */
export function recordWeights(items, { ledger = [], notes = [], refusals = [], now = Date.now(), cache = new Map(), laneOf = i => (i.kind === 'lane' ? i.id.slice(2) : i.data?.lane) } = {}) {
  const all = Object.values(items || {}), out = {};
  keep(cache, all);
  const targets = all.filter(i => i.kind === 'directive' || i.kind === 'decision'), over = ordersOver(items, now, { closed: true });
  for (const t of targets) out[t.id] = { cited: { records: 0, runs: 0, notes: 0, ledger: 0, total: 0 }, by: { runs: new Set(), lanes: new Set(), records: new Set(), notes: new Set() },
    supersedes: [], superseded_by: t.superseded_by ?? null, conflicts: [], violations: [],
    age_days: ageOf(t.created, now), stood_days: ageOf(t.created, Math.min(over.get(t.id)?.end ?? now, endOf(t) ?? now)) };
  const hit = (id, f) => { const w = out[id]; if (w) f(w); };
  for (const i of all) {
    const lane = laneOf(i);
    for (const id of tokens(cache, i).ids) if (id !== i.id) hit(id, w => {
      if (i.kind === 'run') { w.cited.runs++; w.by.runs.add(i.id); } else { w.cited.records++; w.by.records.add(i.id); }
      if (lane) w.by.lanes.add(lane);
      // a guard record that cites the id is a violation a check wrote down (META-GUARD); the rest are citations only
      if (i.kind === 'guard') w.violations.push({ source: 'guard', run: i.data?.run ?? null, why: i.data?.why ?? '', at: i.created ?? null });
    });
    if (i.superseded_by) hit(i.superseded_by, w => w.supersedes.push(i.id));
  }
  // a notes file is its lane's, not one run's: it names no run that cites the id
  for (const n of notes) for (const id of idsIn(n.text)) hit(id, w => { w.by.notes.add(n.path); if (n.lane) w.by.lanes.add(n.lane); });
  for (const id of idsOfLines(ledger)) hit(id, w => { w.cited.ledger++; });
  for (const r of refusals) for (const id of idsIn(r.why)) hit(id, w => { w.violations.push({ source: 'scope hook', run: r.run ?? null, rule: r.rule ?? null, why: r.why, at: r.at ?? null, ...(r.watch ? { watch: true } : {}) }); });
  for (const p of dupPairs(items, dupTokens(cache), now)) { hit(p.older, w => w.conflicts.push({ id: p.newer, why: `possible duplicate: ${p.why}` })); hit(p.newer, w => w.conflicts.push({ id: p.older, why: `possible duplicate: ${p.why}` })); }
  for (const t of targets) for (const h of (t.history || []).filter(x => x.ev === 'overrule')) out[t.id].conflicts.push({ id: h.by ?? 'owner', why: `overruled${h.data?.why ? `: ${h.data.why}` : ''}` });
  for (const w of Object.values(out)) {
    w.cited.notes = w.by.notes.size;
    w.cited.total = w.cited.records + w.cited.runs + w.cited.notes + w.cited.ledger;
    w.by = Object.fromEntries(Object.entries(w.by).map(([k, s]) => [k, [...s].sort((a, b) => String(a).localeCompare(String(b), 'en', { numeric: true }))]));
  }
  return out;
}
/** whole days from an ISO time to until (ms); null for no time */
export const ageOf = (iso, until) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? Math.max(0, Math.floor((until - t) / DAY)) : null; };
// when the record left force: its last history event that set a state outside force (a supersede, revoke, overrule, done); null = still in force
function endOf(i) {
  if (IN_FORCE.includes(i.state)) return null;
  const h = [...(i.history || [])].reverse().find(x => x.ev !== 'create' && x.ev !== 'notanswer');
  const t = Date.parse(h?.ts ?? i.updated ?? '');
  return Number.isFinite(t) ? t : null;
}
