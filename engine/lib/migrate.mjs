// `norn migrate --<conversion>`: stored data of an older shape to the current one, each conversion by its own flag; a second run finds
// nothing left. The tick runs the budget's by itself, once (cmd/ops.mjs). Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './atomic.mjs';
import { loadState } from './records.mjs';
import { placeOf } from './advisory.mjs';
import { readingWindow } from './status.mjs';
import { modelSplit } from './harness/claude.mjs';

export class MigrationError extends Error { constructor(msg) { super(msg); this.code = 2; } }
const fail = msg => { throw new MigrationError(msg); };
const noBom = s => s.replace(/^\uFEFF/, '');

// ---------- usage-priced S1 (DEC-a-879): local/budget.json cacheR_per_pct -> usd_per_pct ----------
// The cache-read calibration gives way to list-price $ per 1 %. The stored calibration (cacheR_per_pct, cache reads per 1 %) is
// priced at the $ per cache read of the stored reading's window ([its week start, calib_time_utc): status.readingWindow, the window
// norn calib derives from), and usd_per_pct takes cacheR_per_pct's place in the file. For a ratio norn calib derived from that reading
// this is the number norn calib would derive now ($ / pct); a ratio set by hand (two readings across a mid-week reset) keeps its
// measure; a reading under 10 % (a fresh week, or the account reset mid-week) needs no re-derivation. A budget that has usd_per_pct
// already only loses cacheR_per_pct. No reading time or nothing priced in its window = fail, the file as it was (norn calib --pct N
// sets the key). The file before the migration is kept as <file>.pre-migrate. o: the sources accountSpend sums { projectsDir,
// usageJson, stateRoot, env }.
export const CACHE_READ_CALIB = 'cacheR_per_pct';
export function migrateBudgetPriced(file, o = {}, { dryRun = false } = {}) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { fail(e.code === 'ENOENT' ? `no budget at ${file}` : e.message); }
  let B;
  try { B = JSON.parse(noBom(raw)); } catch (e) { fail(`${file}: ${e.message}`); }
  if (!Object.hasOwn(B, CACHE_READ_CALIB)) return [`${file}: nothing to migrate`];
  const had = Number(B.usd_per_pct) > 0, ratio = Number(B[CACHE_READ_CALIB]);
  let per = Number(B.usd_per_pct), line = `dropped ${CACHE_READ_CALIB} ${B[CACHE_READ_CALIB]} (usd_per_pct ${per} already set)`;
  if (!had) {
    const atMs = Date.parse(B.calib_time_utc ?? '');
    if (!(ratio > 0) || !Number.isFinite(atMs)) fail(`${file}: no stored calibration to convert (${CACHE_READ_CALIB} ${B[CACHE_READ_CALIB]} at ${B.calib_time_utc ?? 'unset'}): run norn calib --pct N`);
    const w = readingWindow(o, B, atMs);
    if (w.error) fail(`${file}: ${w.error}`);
    if (!(w.cr > 0)) fail(`${file}: no cache reads between the week start ${new Date(w.weekStartMs).toISOString().slice(0, 16)}Z and the reading: cannot price ${CACHE_READ_CALIB}`);
    per = Number((ratio * w.usd / w.cr).toPrecision(4));
    line = `${CACHE_READ_CALIB} ${B[CACHE_READ_CALIB]} -> usd_per_pct ${per} (x $${(w.usd / w.cr * 1e6).toFixed(4)} per M cache reads: $${w.usd.toFixed(2)} list price / ${(w.cr / 1e6).toFixed(1)}M cache reads from the week start ${new Date(w.weekStartMs).toISOString().slice(0, 16)}Z to the reading ${B.calib_time_utc})`;
  }
  if (dryRun) return [`would migrate ${file}: ${line}`];
  const next = Object.fromEntries(Object.entries(B).flatMap(([k, v]) => (k !== CACHE_READ_CALIB ? [[k, v]] : had ? [] : [['usd_per_pct', per]])));
  fs.writeFileSync(file + '.pre-migrate', raw);
  atomicWrite(file, JSON.stringify(next, null, 2) + '\n');
  return [`${file}: ${line} (old file: ${path.basename(file)}.pre-migrate)`];
}

// ---------- run-closure S1: the start commit of the ended runs of the last 30 days ----------
// A run launched before the launcher recorded data.base gets it only from a start commit that was recorded: its Done check's
// end.dod.base. Never inferred (the previous run's head, a merge-base): a run with none keeps no base and reads "start commit not
// recorded" (closure.mjs). Older runs stay without it. Returns [{ id, base }]: the runs to stamp.
export const RUN_BASE_DAYS = 30;
export function planRunBase(items, { now = Date.now(), days = RUN_BASE_DAYS } = {}) {
  return Object.values(items || {}).filter(r => r.kind === 'run' && r.end?.head && !r.data?.base && r.end?.dod?.base && now - Date.parse([...(r.history || [])].reverse().find(h => h.ev === 'end')?.ts ?? '') < days * 864e5)
    .map(r => ({ id: r.id, base: r.end.dod.base }));
}

// ---------- usage-context S7a: the per-model split of the ended runs (norn migrate --run-models) ----------
// A run ended before its end record kept `models` gets them from its final JSON (data.final), by the rule a run ending now records them
// (harness/claude.mjs modelSplit: model = the billed one it was started on, else the largest $). No final, or one that
// names no model (a codex .md, a crash before the result) = none. A run that has models is left: a second pass finds nothing.
// Returns [{ id, model, models, usd (the rows' sum), total (the final's total_cost_usd or null) }]; read: the file reader (tests).
export const SPLIT_TOLERANCE = 0.005;   // the PLAN's kill: rows off total_cost_usd by more than 0.5 % mean modelUsage is no full split
export function planRunModels(items, { read = f => fs.readFileSync(f, 'utf8') } = {}) {
  return Object.values(items || {}).filter(r => r.kind === 'run' && r.end && !r.end.models && r.data?.final).flatMap(r => {
    let j; try { j = JSON.parse(noBom(read(r.data.final))); } catch { /* final gone (logs pruned), never written (a crash) or no JSON (a codex .md): no models */ return []; }
    const { model, models } = modelSplit(j, r.data.model);
    if (!models) return [];
    const usd = Number(Object.values(models).reduce((s, m) => s + m.usd, 0).toFixed(6));
    return [{ id: r.id, model, models, usd, total: Number.isFinite(j.total_cost_usd) ? j.total_cost_usd : null }];
  });
}
export const splitOff = x => x.total !== null && Math.abs(x.usd - x.total) > SPLIT_TOLERANCE * Math.abs(x.total);

// ---------- doc-findings-view S2: every stored finding to `places` (norn migrate --places) ----------
// The old form named one path + line, a conflict's other side (`other`) and a copy's file in `items[].path`. The stores that keep findings
// are rewritten once per project: the repeat cards of instructions/rules.json, the list of tests/advisories.json, the rows of
// fixer/<DIR>.findings.json of the active Fix all directives; the scan cache instructions-view.json is deleted (the next scan writes it).
// A finding that has places already is left as it is: a second run changes nothing.
const isOld = a => a && !Array.isArray(a.places);
/** one finding of the old form -> its places form (home first, then the other side, then each copy; an item keeps only its quoted text) */
export function placesOf(a) {
  if (!isOld(a)) return a;
  const { path: file = null, line = null, other, items, ...rest } = a;
  const copies = (items || []).filter(x => x.path || (x.line && file)), texts = (items || []).filter(x => !x.path && !(x.line && file)).map(({ text }) => ({ text }));
  const places = [...(file ? [placeOf(file, line)] : []), ...(other ? [placeOf(other)] : []), ...copies.map(x => placeOf(x.path || file, x.line ?? null, null, x.path ? 'copy' : undefined))];
  return { ...rest, places, ...(texts.length ? { items: texts } : {}) };
}
/** state -> [{ file, changed, deleted? }] (dryRun: nothing written); items = the records (the active Fix all directives) */
export function migratePlaces(state, { dryRun = false, items = loadState(state).items } = {}) {
  const out = [];
  const rewrite = (f, list, put) => {
    let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    const xs = list(j) || [], n = xs.filter(isOld).length;
    out.push({ file: f, changed: n });
    if (n && !dryRun) { put(j, xs.map(placesOf)); atomicWrite(f, JSON.stringify(j)); }
  };
  rewrite(path.join(state, 'instructions', 'rules.json'), j => j.cards, (j, v) => { j.cards = v; });
  rewrite(path.join(state, 'tests', 'advisories.json'), j => j.list, (j, v) => { j.list = v; });
  for (const d of Object.values(items).filter(i => i.kind === 'directive' && i.state === 'active' && i.data?.fixall))
    rewrite(path.join(state, 'fixer', `${d.id}.findings.json`), j => j.rows, (j, v) => { j.rows = v; });
  const cache = path.join(state, 'instructions-view.json');
  if (fs.existsSync(cache)) { if (!dryRun) fs.rmSync(cache); out.push({ file: cache, changed: 0, deleted: true }); }
  return out;
}

// ---------- doc-findings-view H1: the rule register's rows to `guarantor` (norn migrate --register) ----------
// The old row named where a rule is checked (`home`: slop | hook | tests | ci) and the rule ids of its breaches (`checks`); `guarantor`
// { kind, ids } replaces both, so "home" means only the file a rule is written in. home tests -> kind test; checks with no home -> kind
// slop (they are slop rule ids); no home and no checks -> no guarantor. Ids nothing named stay empty: the owner adds them. The file
// before is kept as register.json.pre-migrate; a register with no old row is left as it is (a second run changes nothing).
const KIND_OF_HOME = { slop: 'slop', hook: 'hook', tests: 'test', ci: 'ci' };
/** one row of the old form -> the new form (a row of the new form as it is) */
export function guarantorRow(w) {
  if (!('home' in w) && !('checks' in w)) return w;
  const { home, checks, ...rest } = w, kind = home === undefined ? (checks?.length ? 'slop' : null) : KIND_OF_HOME[home];
  if (home !== undefined && !kind) fail(`register.json ${w.id}: home ${JSON.stringify(home)} is none of ${Object.keys(KIND_OF_HOME).join(', ')}`);
  const out = {};
  for (const [k, v] of Object.entries(rest)) { out[k] = v; if (k === 'class' && kind) out.guarantor = { kind, ids: checks || [] }; }
  if (kind && !out.guarantor) out.guarantor = { kind, ids: checks || [] };
  return out;
}
/** <projectDir>/rules/slop/register.json -> { file, rows, changed } (dryRun: nothing written); no register -> changed 0, rows 0 */
export function migrateRegister(projectDir, { dryRun = false } = {}) {
  const file = path.join(projectDir, 'rules', 'slop', 'register.json');
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { file, rows: 0, changed: 0 }; throw e; }
  let r;
  try { r = JSON.parse(noBom(raw)); } catch (e) { fail(`${file}: ${e.message}`); }
  const rows = r.rows || [], next = rows.map(guarantorRow), changed = next.filter((w, i) => w !== rows[i]).length;
  if (changed && !dryRun) {
    fs.writeFileSync(file + '.pre-migrate', raw);
    atomicWrite(file, JSON.stringify({ ...r, rows: next }, null, 1) + '\n');
  }
  return { file, rows: rows.length, changed };
}
