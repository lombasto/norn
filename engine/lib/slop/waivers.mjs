// slop-ci-waivers (DEC-a-689): the waivers a slop check honours. The records (WVR-n, waivers.jsonl in the synced state) are the source of
// truth on a machine; slop-waivers.json at the root of the checked repo is their published copy, committed with the code, so a check with
// no state (`norn slop check --ci`: a public repo's CI gets no secret, so no ledger) still sees them. The check honours the copy at the
// merge base only (a branch cannot waive its own findings); a branch that changes the copy meets K28 (`waiverFile`): each entry it adds
// must match an active record by id, rule and scope. The writer is `norn rec add waiver` / `revoke` (writeWaiverFile).
// slop-rules-ui S4 (RM-39, Q-b-158 "copy"): the same pattern for a project's rules. The project folder (overrides.json, P-*.json) stays the
// source; slop-rules.json at the repo root is its published copy, written by check.mjs overridePlan beside the patch, read at the merge base
// by a check with no project folder (the PR job); a branch that changes it with no decision of the same change meets K29 (`rulesCopyFile`).
// Both guards are one function (copyChanges): the entries a branch adds, changes or drops in a copy.
import fs from 'node:fs';
import path from 'node:path';
import { loadShared, loadState } from '../records.mjs';
import { globToRe } from '../dlvgit.mjs';

export const WAIVER_FILE = 'slop-waivers.json';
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
  if (changed) fs.writeFileSync(file, text);
  return { file, changed };
}

// a published copy's entries a branch adds, changes or drops, base to head, each with its line. entries(text) -> [[key, entry]] (null
// text: no file; throws on a copy that does not parse), at(lines, key) -> the index of the line holding the key's entry (-1: line 1)
// -> { bad: one finding (the head does not parse) } | { changed: [{ key, entry (undefined: dropped), line }] }
function copyChanges(ctx, file, entries, at) {
  if (!ctx.entries.some(e => e.path === file)) return { changed: [] };
  const text = ctx.text('head', file), lines = (text ?? '').split('\n');
  let head, base;
  try { head = new Map(entries(text)); } catch (e) { return { bad: { file, line: 1, msg: e.message.split('\n')[0], snippet: 'unparsed' } }; }
  try { base = new Map(entries(ctx.text('base', file))); } catch { base = new Map(); /* a base copy that does not parse: every head entry reads as added */ }
  const keys = [...new Set([...head.keys(), ...base.keys()])].filter(k => canon(head.get(k)) !== canon(base.get(k)));
  return { changed: keys.map(k => ({ key: k, entry: head.get(k), line: Math.max(1, at(lines, k) + 1) })) };
}
// key order is no change: a hand-written entry and Norn's rewrite of it mean the same. isObj is check.mjs's too (it imports this module)
export const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const canon = v => JSON.stringify(v ?? null, (k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(y => [y, x[y]])) : x));

/** K28 (kind `waivers`, machine): every entry the branch adds to the copy (new, or changed from the base's) with no active record of the
 * same id, rule and scope is a finding; a copy that does not parse is one. No state: no record to match, so every added entry */
export function waiverFile(rule, ctx) {
  const c = copyChanges(ctx, WAIVER_FILE, t => parseWaiverFile(t).map(e => [e.id, e]), (lines, id) => lines.findIndex(l => l.includes(`"id":"${id}"`)));
  if (c.bad) return { head: [c.bad], base: [] };
  const recs = ctx.state ? new Map(activeWaivers(ctx.state).map(w => [w.id, w])) : new Map();
  return { head: c.changed.filter(({ entry: e }) => e && !(recs.get(e.id)?.data.rule === e.rule && recs.get(e.id)?.data.scope === e.scope))
    .map(({ entry: e, line }) => ({ file: WAIVER_FILE, line, snippet: `waiver ${e.id} ${e.rule} ${e.scope}`,
      msg: `${e.id} (${e.rule} ${e.scope}) is added with no active waiver record of that id, rule and scope${ctx.state ? '' : ' (no state: no records to match)'}` })), base: [] };
}

// ---------- slop-rules-ui S4: slop-rules.json, the project folder's rules published in its repo ----------
export const RULES_FILE = 'slop-rules.json';
/** the copy -> { overrides: { <id>: <overrides.json entry> }, rules: { P-<name>: <the rule file> } }; null text (no file) = null. Throws on another shape */
export function parseRulesCopy(text) {
  if (text == null) return null;
  const j = JSON.parse(text);
  if (!isObj(j) || !isObj(j.overrides) || !isObj(j.rules) || Object.keys(j).length !== 2 || Object.keys(j.rules).some(id => !/^P-[\w-]+$/.test(id))) throw new Error(`${RULES_FILE}: wants { "overrides": { <rule id>: <overrides.json entry> }, "rules": { "P-<name>": <the rule file> } }`);
  return j;
}
// one entry a line, ids sorted: a diff names the entry it changes, and K29 its line
const byId = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const part = o => Object.keys(o).sort(byId).map(k => `  ${JSON.stringify(k)}: ${JSON.stringify(o[k])}`).join(',\n');
/** the copy's text of a patch (overrides.json, parsed) and the P- rules (by id) */
export const renderRulesCopy = (overrides, rules) => `{ "overrides": {\n${part(overrides)}\n}, "rules": {\n${part(rules)}\n} }\n`;
const copyEntries = t => { const c = parseRulesCopy(t); return c ? [...Object.entries(c.overrides).map(([k, e]) => [`overrides/${k}`, e]), ...Object.entries(c.rules).map(([k, e]) => [`rules/${k}`, e])] : []; };
const copyLine = (lines, key) => {
  const [sec, id] = key.split(/\/(.*)/s), mid = lines.findIndex(l => l.startsWith('}, "rules"')), [from, to] = sec === 'rules' ? [mid + 1, lines.length] : [0, mid < 0 ? lines.length : mid];
  return lines.findIndex((l, i) => i >= from && i < to && l.startsWith(`  ${JSON.stringify(id)}:`));
};
// the rule-file changes this home's decisions made: a switch / `norn slop rule` / an undo (data.slop_rule: its rule's entry in `after`),
// found / accept (data.rule_files: every entry of each file's `after`) -> Set(key + entry); a slop proposal's Install (data.proposal: its
// decision keeps no text, so it backs its rule's P- file and patch entry whatever they say) -> Set(P- id)
function decidedChanges(state) {
  const made = new Set(), installed = new Set(), put = (k, e) => made.add(`${k} ${canon(e)}`), parse = t => { try { return t == null ? {} : JSON.parse(t); } catch { return {}; /* a decision whose text does not parse backs no entry */ } };
  for (const d of Object.values(loadState(state).items)) {
    if (d.kind !== 'decision' || !d.data) continue;
    const { slop_rule: s, rule_files: files, proposal: p } = d.data;
    if (s?.id) put(`overrides/${s.id}`, parse(s.after)[s.id]);
    for (const [name, f] of Object.entries(isObj(files) ? files : {})) {
      if (f?.after === undefined) continue;
      if (name === 'overrides.json') for (const [id, e] of Object.entries(parse(f.after))) put(`overrides/${id}`, e);
      else if (/^P-[\w-]+\.json$/.test(name)) put(`rules/${name.slice(0, -5)}`, f.after === null ? undefined : parse(f.after));
    }
    if (p?.id && d.data.choice?.startsWith('install')) installed.add(p.id);
  }
  return { made, installed };
}
/** K29 (kind `rulecopy`, machine): every entry of slop-rules.json the branch adds, changes or drops with no decision of the same change
 * (the same rule, the same entry after it) is a finding; a copy that does not parse is one. So a run cannot loosen the gate of its own
 * PR: the copy is what the PR job reads at the merge base. No state: no decision to match, so every changed entry */
export function rulesCopyFile(rule, ctx) {
  const c = copyChanges(ctx, RULES_FILE, copyEntries, copyLine);
  if (c.bad) return { head: [c.bad], base: [] };
  const { made, installed } = ctx.state ? decidedChanges(ctx.state) : { made: new Set(), installed: new Set() };
  return { head: c.changed.filter(({ key, entry }) => !made.has(`${key} ${canon(entry)}`) && !installed.has(key.split('/')[1])).map(({ key, entry, line }) => ({ file: RULES_FILE, line, snippet: `rule copy ${key}`,
    msg: `${key.replace('/', ' ')} is ${entry === undefined ? 'dropped' : 'set'} with no decision of that change${ctx.state ? '' : ' (no state: no decisions to match)'}` })), base: [] };
}
