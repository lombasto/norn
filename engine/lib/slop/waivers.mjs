// slop-ci-waivers (DEC-a-689): the waivers a slop check honours. The records (WVR-n, waivers.jsonl in the synced state) are the source of
// truth on a machine; engine/lib/slop/waivers.json in the checked repo is their published copy, committed with the code, so a check with
// no state (`norn slop check --ci`: a public repo's CI gets no secret, so no ledger) still sees them. The check honours the copy at the
// merge base only (a branch cannot waive its own findings); a branch that changes the copy meets K28 (`waiverFile`): each entry it adds
// must match an active record by id, rule and scope. The writer is `norn rec add waiver` / `revoke` (writeWaiverFile).
import fs from 'node:fs';
import path from 'node:path';
import { loadShared } from '../records.mjs';
import { globToRe } from '../dlvgit.mjs';

export const WAIVER_FILE = 'engine/lib/slop/waivers.json';
const live = (until, now) => !(until && Date.parse(until) <= now);

// waiver is a shared kind: in a synced dir a waiver written on another home covers the block here too
export function activeWaivers(state, now = Date.now()) {
  return Object.values(loadShared(state, 'waiver').items).filter(w => w.kind === 'waiver' && w.state === 'active' && live(w.data.until, now));
}
export const covers = (w, f) => w.data.rule === f.rule && (w.data.scope === f.fp || globToRe(w.data.scope).test(f.file));

/** the copy's entries [{ id, rule, scope, why, by, at, until? }]; null text (no file) = []. Throws on a copy that is not { waivers: [...] } */
export function parseWaiverFile(text) {
  if (text == null) return [];
  const j = JSON.parse(text);
  if (!Array.isArray(j?.waivers) || j.waivers.some(e => !(e && typeof e.id === 'string' && typeof e.rule === 'string' && typeof e.scope === 'string'))) throw new Error(`${WAIVER_FILE}: wants { "waivers": [{ id, rule, scope, why, by, at, until? }] }`);
  return j.waivers;
}
/** the copy's live entries in the record's shape, so `covers` reads both the same */
export const fileWaivers = (text, now = Date.now()) => parseWaiverFile(text).filter(e => live(e.until, now)).map(e => ({ id: e.id, kind: 'waiver', state: 'active', data: e }));

// one entry per line: a diff names the entry it adds, and K28 its line
const render = entries => `{ "waivers": [\n${entries.map(e => '  ' + JSON.stringify(e)).join(',\n')}\n] }\n`;
const entryOf = w => ({ id: w.id, rule: w.data.rule, scope: w.data.scope, why: w.data.why, by: w.by, at: w.created, ...(w.data.until ? { until: w.data.until } : {}) });
/** the writer: the checkout's copy made to hold the active records it already holds plus `add` (a record id), less the revoked and the
 * expired ones -> { file, changed }. Only the waivers this checkout's copy names (or `add`) are written: a copy is per repo */
export function writeWaiverFile(state, dir, { add = null, now = Date.now() } = {}) {
  const file = path.join(dir, WAIVER_FILE), had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, ids = new Set(parseWaiverFile(had).map(e => e.id));
  if (add) ids.add(add);
  const active = new Map(activeWaivers(state, now).map(w => [w.id, w]));
  const keep = [...ids].filter(id => active.has(id)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(id => entryOf(active.get(id)));
  const text = render(keep), changed = text !== had && !(had === null && !keep.length);
  if (changed) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
  return { file, changed };
}

/** K28 (kind `waivers`, machine): every entry the branch adds to the copy (new, or changed from the base's) with no active record of the
 * same id, rule and scope is a finding; a copy that does not parse is one. No state: no record to match, so every added entry */
export function waiverFile(rule, ctx) {
  if (!ctx.entries.some(e => e.path === WAIVER_FILE && e.status !== 'D')) return { head: [], base: [] };
  const text = ctx.text('head', WAIVER_FILE), lines = text.split('\n');
  let head, base;
  try { head = parseWaiverFile(text); } catch (e) { return { head: [{ file: WAIVER_FILE, line: 1, msg: e.message.split('\n')[0], snippet: 'unparsed' }], base: [] }; }
  try { base = new Map(parseWaiverFile(ctx.text('base', WAIVER_FILE)).map(e => [e.id, JSON.stringify(e)])); } catch { base = new Map(); }
  const recs = ctx.state ? new Map(activeWaivers(ctx.state).map(w => [w.id, w])) : new Map();
  return { head: head.filter(e => base.get(e.id) !== JSON.stringify(e)).filter(e => { const w = recs.get(e.id); return !(w && w.data.rule === e.rule && w.data.scope === e.scope); })
    .map(e => ({ file: WAIVER_FILE, line: Math.max(1, lines.findIndex(l => l.includes(`"id":"${e.id}"`)) + 1), snippet: `waiver ${e.id} ${e.rule} ${e.scope}`,
      msg: `${e.id} (${e.rule} ${e.scope}) is added with no active waiver record of that id, rule and scope${ctx.state ? '' : ' (no state: no records to match)'}` })), base: [] };
}
