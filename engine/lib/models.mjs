// The model catalogue (settings-models S2, SPEC section 3): the models each harness offers, their aliases and the words a row shows.
// A leaf (Node built-ins and its JSON only) so executors.mjs and floor.mjs can import it. The shipped list is
// engine/presets/models/built-in.json; a Norn release updates it. A saved value is either an alias (follows the newest model of its
// family: Claude Code resolves it, Norn swaps nothing) or an id (pinned); a `[1m]` suffix chooses the 1M context marks (ctxlimit.mjs).
import fs from 'node:fs';

export const BUILT_IN = JSON.parse(fs.readFileSync(new URL('../presets/models/built-in.json', import.meta.url), 'utf8'));
/** the catalogue of state home `stateHome` (this stage: the built-in list on every home; no home = the built-in list too) */
export const loadCatalogue = () => BUILT_IN;

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const cmpVer = (a, b) => a[0] - b[0] || a[1] - b[1];
const fold = s => s.toLowerCase().replace(/[\s-]+/g, ' ');
/**
 * What saved value `value` names: { id, alias, tier, family, harness, label, follows, offered, source, seen, newer }.
 * alias = the alias it was saved as (null for an id); tier = '1m' or null; newer = the label of a newer model of a pinned id's family
 * (null for an alias: it follows). A label in prose ("Fable 5.2", "opus-5.5") reads as its id. A name the catalogue does not know:
 * harness / family null, label = the name itself.
 */
export function modelInfo(cat, value) {
  const v = String(value ?? '').trim(), tm = v.match(/^(.*)\[1m\]$/i), base = tm ? tm[1] : v, tier = tm ? '1m' : null;
  const hit = Object.entries(cat.aliases || {}).find(([, a]) => Object.hasOwn(a, base)), alias = hit ? base : null, id = hit ? hit[1][base] : base;
  const m = cat.models.find(x => x.id === id) || (hit ? null : cat.models.find(x => fold(x.label) === fold(base)));
  if (!m) return { id, alias, tier, family: null, harness: hit?.[0] ?? null, label: v, follows: !!alias, offered: null, source: null, seen: null, newer: null };
  const top = alias ? null : cat.models.filter(x => x.harness === m.harness && x.family === m.family && cmpVer(x.version, m.version) > 0).sort((a, b) => cmpVer(b.version, a.version))[0];
  return { id: m.id, alias, tier, family: m.family, harness: m.harness, label: m.label, follows: !!alias, offered: m.offered ?? null, source: m.source, seen: m.seen ?? null, newer: top?.label ?? null };
}
/** the words of saved value `value`: "Fable 5.2 · follows the newest Fable", "Opus 5.5 · pinned", "... · 1M context marks" */
export function labelOf(cat, value) {
  const i = modelInfo(cat, value);
  if (!i.source) return `${i.label} · not in the model list`;
  const how = !i.alias ? 'pinned' : i.alias === 'default' ? 'follows the Claude Code default' : `follows the newest ${cap(i.family)}`;
  return [i.label, how, ...(i.tier ? ['1M context marks'] : [])].join(' · ');
}
/** the values a work-class routing row offers: blank, every Claude alias and id, every listed Codex id */
export const routingModels = cat => ['', ...Object.keys(cat.aliases?.claude || {}),
  ...cat.models.filter(m => m.harness === 'claude' || (m.harness === 'codex' && m.visibility === 'list')).map(m => m.id)];
/**
 * The model a launch of `executor` takes when none is given -> { model, from } (from = the words the page shows). The ONE resolver of a
 * blank: launchpolicy.mjs launchParts and the Settings rows both call it. A role agent runs as a Claude worker; `auto` is the check-in's
 * pick, said as the Claude worker default; a typed executor (project.json executors.<name> with a type) brings its own model.
 */
export function defaultModel(executor, { project, budget = {}, cat = BUILT_IN } = {}) {
  const d = cat.defaults, xc = project?.executors?.[executor], claude = budget.claude_model || d.claude;
  if (executor === 'codex-sol' || executor === 'codex-astra') return { model: d[executor], from: `the ${executor} executor` };
  if (executor === 'fake') return { model: 'fake', from: 'the fake executor' };
  if (executor === 'fable') return { model: 'fable', from: 'the fable executor' };
  if (executor === 'auto') return { model: claude, from: 'the Claude worker model (claude_model) when the check-in picks a Claude worker' };
  if (executor !== 'claude' && typeof xc?.type === 'string') return { model: xc.model, from: `the ${executor} executor (project.json)` };
  return { model: claude, from: 'the Claude worker model (claude_model)' };
}
const offeredClaude = cat => cat.models.filter(m => m.harness === 'claude' && m.offered !== false);
/** the values a worker row offers (claude_model, the staged-merge model; `norn run --model` on claude): every Claude alias, then every offered Claude id */
export const workerModels = cat => [...Object.keys(cat.aliases?.claude || {}), ...offeredClaude(cat).map(m => m.id)];
/** the values the check-in, minor check-in and chat rows offer: the Claude ids marked `coordinator` (owner Q2: no Fable there) */
export const coordinatorModels = cat => offeredClaude(cat).filter(m => m.coordinator).map(m => m.id);
export const isCoordinatorModel = (cat, m) => coordinatorModels(cat).includes(m);
/** the newest offered Claude id of each family, in the catalogue's family order (lowest first): the minimum worker model's choices */
export const newestPerFamily = cat => cat.families.map(f => offeredClaude(cat).filter(m => m.family === f).sort((a, b) => cmpVer(b.version, a.version))[0]?.id).filter(Boolean);
/** the listed Codex ids a built-in codex executor takes: its default's model line only (the caps max_sol / max_astra count by executor) */
export function codexModels(cat, executor) {
  const line = cat.models.find(m => m.id === cat.defaults?.[executor] && m.harness === 'codex')?.family;
  return line ? cat.models.filter(m => m.harness === 'codex' && m.visibility === 'list' && m.family === line && m.offered !== false).map(m => m.id) : [];
}
