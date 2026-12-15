// The model catalogue (settings-models S2, SPEC section 3): the models each harness offers, their aliases and the words a row shows.
// A leaf (Node built-ins and its JSON only) so executors.mjs and floor.mjs can import it. The shipped list is
// engine/presets/models/built-in.json; a Norn release updates it. A saved value is either an alias (follows the newest model of its
// family: Claude Code resolves it, Norn swaps nothing) or an id (pinned); a `[1m]` suffix chooses the 1M context marks (ctxlimit.mjs).
// S4: the live lists - each harness CLI asked for the models this login is offered (harness models / parseModels, no turn, no plan
// usage), cached per state home in model-catalogue.json and merged over the built-in list. The harness adapters and paths.mjs are its only
// imports outside Node (their own imports never reach this module). grok-support G1: a preset's CLI that declares a model_list (its args, the
// pattern of an id line and of the default's) is asked too, as data: one source per preset in the file's `presets`, beside `sources`.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { resolveShim, findExe } from './paths.mjs';
import claude from './harness/claude.mjs';
import codex from './harness/codex.mjs';
import agy from './harness/agy.mjs';

export const BUILT_IN = JSON.parse(fs.readFileSync(new URL('../presets/models/built-in.json', import.meta.url), 'utf8'));
export const LIVE_HARNESSES = { claude, codex, agy };
const HOW = { claude: 'claude -p stream-json initialize', codex: 'codex debug models', agy: 'agy models' };
export const REFRESH_MS = 24 * 3600e3;
/** <state home>/model-catalogue.json, beside vendor-status.json: { refreshed, sources: { <harness>: { at, ok, cli, how, error, models, aliases } },
 *  presets: { <preset>: { at, ok, cli, how, error, models: [{ id }], default } } } */
export const catalogueFile = stateHome => path.join(stateHome, 'model-catalogue.json');
const readLive = text => { try { const j = JSON.parse(text); return j && typeof j === 'object' && j.sources && typeof j.sources === 'object' ? j : null; } catch { return null; } };
/** the catalogue of state home `stateHome`: its cached live lists merged over the built-in list (no home, no file, a bad file = the built-in list). Sync: the CLI's form */
export function loadCatalogue(stateHome) {
  if (!stateHome) return BUILT_IN;
  let t; try { t = fs.readFileSync(catalogueFile(stateHome), 'utf8'); } catch { return BUILT_IN; }
  const live = readLive(t);
  return live ? mergeCatalogue(BUILT_IN, live) : BUILT_IN;
}
/** loadCatalogue on fs.promises: the dashboard's form (META-DASH-ASYNC: no sync read on a GET) */
export async function loadCatalogueA(stateHome) {
  if (!stateHome) return BUILT_IN;
  let t; try { t = await fs.promises.readFile(catalogueFile(stateHome), 'utf8'); } catch { return BUILT_IN; }
  const live = readLive(t);
  return live ? mergeCatalogue(BUILT_IN, live) : BUILT_IN;
}
// a live id the built-in list lacks: family and version read from the id (claude-<family>-<major>-<minor>[-date], gpt-<major>.<minor>-<line>, gemini-<major>[.<minor>]-<family>)
function idParts(harness, id) {
  const c = harness === 'claude' && id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  const x = harness === 'codex' && id.match(/^gpt-(\d+)(?:\.(\d+))?-([a-z]+)$/);
  const g = harness === 'agy' && id.match(/^gemini-(\d+)(?:\.(\d+))?-([a-z]+)$/);
  return c ? { family: c[1], version: [Number(c[2]), Number(c[3] ?? 0)] }
    : x ? { family: x[3], version: [Number(x[1]), Number(x[2] ?? 0)] }
    : g ? { family: g[3], version: [Number(g[1]), Number(g[2] ?? 0)] }
    : { family: null, version: [0, 0] };
}
/**
 * The built-in list with the live lists over it (pure). A harness with a list (read now, or the last good one of a failed refresh)
 * gets its live ids, `source: live`, `seen` = the list's time, `offered` = not hidden; tiers and coordinator come from the built-in
 * entry of the same id; a built-in id the live list lacks stays with `offered: false`. A harness without a list keeps its built-in
 * entries (`offered: null`, not known). `sources` = per harness { at, ok, cli, how, error }.
 */
export function mergeCatalogue(builtIn, live) {
  const src = live?.sources || {}, sources = {}, aliases = { ...builtIn.aliases };
  let models = builtIn.models;
  for (const [h, s] of Object.entries(src)) {
    if (!s || typeof s !== 'object') continue;
    sources[h] = { at: s.at ?? null, ok: !!s.ok, cli: s.cli ?? null, how: s.how ?? null, error: s.error ?? null };
    if (!Array.isArray(s.models) || !s.models.length) continue;
    const got = new Map();
    for (const m of s.models) {
      const id = m.alias_of || m.id, label = m.alias_of && m.id === 'default' ? null : m.label;
      const was = got.get(id);
      got.set(id, { id, label: was?.label ?? label, efforts: m.efforts?.length ? m.efforts : was?.efforts ?? [], hidden: !!m.hidden && (was ? was.hidden : true), upgrade: m.upgrade ?? was?.upgrade });
    }
    const base = id => builtIn.models.find(x => x.id === id && x.harness === h);
    const fresh = [...got.values()].map(g => { const b = base(g.id), p = b ? { family: b.family, version: b.version } : idParts(h, g.id);
      return { id: g.id, harness: h, ...p, label: b?.label ?? g.label ?? g.id, tiers: b?.tiers ?? [], efforts: g.efforts, coordinator: b?.coordinator ?? false,
        ...(h === 'codex' ? { visibility: g.hidden ? 'hide' : 'list' } : {}), ...(g.upgrade ? { upgrade: g.upgrade } : {}), source: 'live', seen: s.at ?? null, offered: !g.hidden }; });
    const gone = builtIn.models.filter(x => x.harness === h && !got.has(x.id)).map(x => ({ ...x, offered: false }));
    models = [...models.filter(x => x.harness !== h), ...fresh, ...gone];
    if (h === 'claude' && s.aliases && Object.keys(s.aliases).length) aliases.claude = { ...s.aliases };
  }
  const ps = presetPart(live);   // a preset's list goes after every harness's: an id two lists share (claude-opus-5-5 on grok) stays its harness's (modelInfo takes the first)
  return { ...builtIn, sources: { ...sources, ...ps.sources }, aliases, models: ps.models.length ? [...models, ...ps.models] : models };
}
const hasId = id => typeof id === 'string' && id.trim().length > 0;
// the preset sources of a live file -> { sources: { <preset>: { ..., preset, default } }, models: its ids as catalogue entries (no family or
// version: no built-in entry; the default's label says so) }
function presetPart(live) {
  const ps = Object.entries(live?.presets || {}).filter(([, s]) => s && typeof s === 'object');
  return { sources: Object.fromEntries(ps.map(([n, s]) => [n, { at: s.at ?? null, ok: !!s.ok, cli: s.cli ?? null, how: s.how ?? null, error: s.error ?? null, preset: n, default: s.default ?? null }])),
    models: ps.flatMap(([n, s]) => (Array.isArray(s.models) ? s.models : []).filter(m => hasId(m?.id)).map(m => ({ id: m.id, harness: n, family: null, version: [0, 0],
      label: m.id === s.default ? `${m.id} (default)` : m.id, tiers: [], efforts: [], coordinator: false, source: 'live', seen: s.at ?? null, offered: true }))) };
}
/** the default `run` of a refresh: the command spec spawned (an npm shim resolved), stdin written, 20 s at most -> { status, stdout, stderr, error } */
export function runModels(spec) {
  const sp = resolveShim(spec.exe, spec.args);
  const r = spawnSync(sp.exe, sp.args, { input: spec.stdin ?? '', encoding: 'utf8', timeout: spec.timeout_ms ?? 20000, windowsHide: true, maxBuffer: 64 << 20, cwd: os.tmpdir() });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? r.error.code || r.error.message : null };
}
const firstLine = s => String(s ?? '').trim().split(/\r?\n/)[0].slice(0, 200);
/** a preset CLI's answer read by its model_list (line: the id in group 1; default: the default's line) -> { models: [{ id }], default }, or null (no id line) */
export function readModelList(text, list) {
  const line = new RegExp(list.line), dflt = new RegExp(list.default), models = [];
  let def = null;
  for (const l of String(text ?? '').split(/\r?\n/)) { const id = line.exec(l)?.[1]; if (!hasId(id)) continue; models.push({ id }); if (!def && dflt.test(l)) def = id; }
  return models.length ? { models, default: def } : null;
}
/** the file's `presets` after asking each of `presets` with a model_list (none without env: the old ones stay) -> { presets } | {} (none ever asked) */
function askPresets(old, { env, presets, run, at }) {
  const kept = { ...(old?.presets || {}) };
  for (const [n, p] of Object.entries(env ? presets || {} : {})) if (p?.model_list) kept[n] = askPreset(p, kept[n] || {}, { env, run, at });
  return Object.keys(kept).length ? { presets: kept } : {};
}
/** preset p's source after asking its CLI (found in env) by its model_list; a failure keeps `was`'s list and time, with the error */
function askPreset(p, was, { env, run, at }) {
  const exe = findExe(p.exe, p.install_dirs, { env }), how = [p.exe, ...p.model_list.args].join(' ');
  let got = null, error = exe ? null : `${p.exe} not detected (${['PATH', ...(p.install_dirs || [])].join(', ')})`;
  if (exe) try {
    const r = run({ exe, args: p.model_list.args, timeout_ms: 20000 });
    got = !r.error && r.status === 0 ? readModelList(r.stdout, p.model_list) : null;
    if (!got) error = r.error ? `no answer (${r.error})` : r.status ? `exit ${r.status}: ${firstLine(r.stderr) || 'no list'}` : 'no id line in its answer';
  } catch (e) { error = e.message; }   // the spawn failed: an error row for this preset, the other sources go on
  return got ? { at, ok: true, cli: exe, how, error: null, models: got.models, default: got.default }
    : { at: was.at ?? null, ok: false, cli: exe, how, error, models: was.models ?? [], default: was.default ?? null };
}
/**
 * Ask each harness CLI the machine has (machine.<harness>.exe present) and write <state home>/model-catalogue.json atomically. A
 * source that fails (no answer, a shape parseModels does not know) keeps its last good list and its `at`, with the error. -> the file's object.
 * G1: with `env` (where a CLI is found: PATH, the home of install_dirs), each of `presets` ({ name: preset }) with a model_list is asked too;
 * not detected, a failure or nothing readable = an error row for it alone. No env (norn doctor): no preset is asked, its source stays.
 */
export function refreshCatalogue(stateHome, { machine, env, presets, run = runModels, now = Date.now() } = {}) {
  const file = catalogueFile(stateHome), at = new Date(now).toISOString();
  let old = null; try { old = readLive(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const sources = { ...(old?.sources || {}) };
  for (const [h, a] of Object.entries(LIVE_HARNESSES)) {
    const exe = machine?.[h]?.exe;
    if (!exe || !fs.existsSync(exe)) continue;
    let got = null, error = null;
    try {
      const r = run(a.models({ exe }));
      got = a.parseModels(r.stdout);
      if (!got) error = r.error ? `no answer (${r.error})` : r.status ? `exit ${r.status}: ${firstLine(r.stderr) || 'no list'}` : 'an answer of an unknown shape';
    } catch (e) { error = e.message; }
    const was = sources[h] || {};
    sources[h] = got ? { at, ok: true, cli: exe, how: HOW[h], error: null, models: got.models, aliases: got.aliases }
      : { at: was.at ?? null, ok: false, cli: exe, how: HOW[h], error, models: was.models ?? [], aliases: was.aliases ?? {} };
  }
  const out = { refreshed: at, sources, ...askPresets(old, { env, presets, run, at }) };
  fs.mkdirSync(stateHome, { recursive: true });
  const tmp = `${file}.${process.pid}-${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 1) + '\n');
  fs.renameSync(tmp, file);
  return out;
}
/** whether the tick should refresh: no refresh yet on this home, or the last one is older than 24 h */
export function refreshDue(stateHome, now = Date.now()) {
  let j = null; try { j = readLive(fs.readFileSync(catalogueFile(stateHome), 'utf8')); } catch { /* none yet */ }
  const t = Date.parse(j?.refreshed);
  return !(now - t < REFRESH_MS);
}
const NAMES = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' }, when = s => (s ? s.slice(0, 16).replace('T', ' ') + 'Z' : 'never');
/** one line per asked harness, then per asked preset: "Claude models: 14 offered (list of 2026-11-30 17:19Z)" (a preset: ", default <id>") or its error, the kept list named */
export function sourceLines(live) {
  return [...Object.entries(live?.sources || {}), ...Object.entries(live?.presets || {})].map(([h, s]) => { const n = (s.models || []).filter(m => !m.hidden).length, name = `${NAMES[h] || h} models`;
    return s.ok ? `${name}: ${n} offered (list of ${when(s.at)})${s.default ? `, default ${s.default}` : ''}` : `${name}: refresh failed: ${s.error}${s.at ? ` (list of ${when(s.at)} kept, ${n} offered)` : Object.hasOwn(live.sources || {}, h) ? ' (the built-in list stands)' : ' (no list yet)'}`; });
}

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const cmpVer = (a, b) => a[0] - b[0] || a[1] - b[1];
const fold = s => s.toLowerCase().replace(/[\s-]+/g, ' ');
/**
 * What saved value `value` names: { id, alias, tier, family, harness, label, follows, offered, source, seen, newer }.
 * alias = the alias it was saved as (null for an id); tier = '1m' or null; newer = the label of a newer model of a pinned id's family
 * (null for an alias: it follows). A label in prose ("Fable 5.2", "opus-5.5") reads as its id. An unlisted Claude version
 * still identifies a calibrated family, without claiming the version is offered or changing its label.
 */
export function modelInfo(cat, value) {
  const v = String(value ?? '').trim(), tm = v.match(/^(.*)\[1m\]$/i), base = tm ? tm[1] : v, tier = tm ? '1m' : null;
  const hit = Object.entries(cat.aliases || {}).find(([, a]) => Object.hasOwn(a, base)), alias = hit ? base : null, id = hit ? hit[1][base] : base;
  const m = cat.models.find(x => x.id === id) || (hit ? null : cat.models.find(x => fold(x.label) === fold(base)));
  // A version known only to a preset still counts toward its calibrated Claude family in the usage meter.
  const parsed = m?.family ?? idParts('claude', m?.id ?? id).family, family = m?.family ?? (cat.families?.includes(parsed) ? parsed : null);
  if (!m) {
    return { id, alias, tier, family, harness: hit?.[0] ?? (family ? 'claude' : null), label: v, follows: !!alias, offered: null, source: null, seen: null, newer: null };
  }
  const top = alias ? null : cat.models.filter(x => x.harness === m.harness && x.family === m.family && cmpVer(x.version, m.version) > 0).sort((a, b) => cmpVer(b.version, a.version))[0];
  return { id: m.id, alias, tier, family, harness: m.harness, label: m.label, follows: !!alias, offered: m.offered ?? null, source: m.source, seen: m.seen ?? null, newer: top?.label ?? null };
}
/** the words of saved value `value`: "Fable 5.2 · follows the newest Fable", "Opus 5.5 · pinned", "... · 1M context marks" */
export function labelOf(cat, value) {
  const i = modelInfo(cat, value);
  if (!i.source) return `${i.label} · not in the model list`;
  const how = !i.alias ? 'pinned' : i.alias === 'default' ? 'follows the Claude Code default' : `follows the newest ${cap(i.family)}`;
  return [i.label, how, ...(i.tier ? ['1M context marks'] : [])].join(' · ');
}
// settings-models S6: what runs ran on. A launch with --class and no --model takes the routing row (launchpolicy rowFor), but a run
// can still differ from it (--model, a row that does not fit the executor), so the page shows the last runs of each class beside it. One model counts once whether a run named its alias or its id; the 1M marker
// stays in the words but not in the differs rule (the same model either way).
const ranKey = i => i.id + (i.tier ? '[1m]' : '');
/** the models runs ran on (null = not recorded) -> [{ model, label, n }], the most used first (a tie: the one seen first) */
export function ranOn(cat, models) {
  const by = new Map();
  for (const v of models) {
    const i = v ? modelInfo(cat, v) : null, k = i ? ranKey(i) : null;
    if (!by.has(k)) by.set(k, { model: k, label: i ? [i.label, ...(i.tier ? ['1M context marks'] : [])].join(' · ') : 'model not recorded', n: 0 });
    by.get(k).n++;
  }
  return [...by.values()].sort((a, b) => b.n - a.n);
}
// usage-context S7b: the ONE key of what a run ran on - model version, window, effort. Keyed by the requested string, `fable[1m]`, `fable`
// and `claude-fable-5-2` were three rows and an alias that resolved to an older version (13 sappers runs on Fable 5.1) was invisible.
// The version: end.model (S7a: the main model of end.models; Codex: its log's), else the transcript's model the caller read (`ran`: a run
// killed before its final, a live one), else data.model through the catalogue (a run that never started a model). The window is the
// request's `[1m]` (no API fact records it: PLAN-effort 1.1); the effort the request's.
const guessParts = id => ['claude', 'codex', 'agy'].map(h => idParts(h, id)).find(p => p.family) ?? { family: null };
/** a run (records fold item) -> { model (version id | null), family, label ("Fable 5.1 1M", "Opus 5.5"; null = no model), window ('1m' | 'std'), effort | null }; o: { cat, ran } */
export function runKey(r, { cat = BUILT_IN, ran = null } = {}) {
  const d = r.data || {}, window = /\[1m\]$/i.test(String(d.model ?? '')) ? '1m' : 'std', effort = d.effort || null;
  const v = r.end?.model || ran || d.model;
  if (!v) return { model: null, family: null, label: null, window, effort };
  const i = modelInfo(cat, v), family = i.family ?? guessParts(i.id).family, words = i.source ? i.label : i.id;
  return { model: i.id, family, label: window === '1m' ? `${words} 1M` : words, window, effort };
}
/** the differs rule: the most used model is not the one the row names or resolves to (`rowModel`); false when either is not known */
export const ranDiffers = (cat, groups, rowModel) => !!(groups[0]?.model && rowModel) && modelInfo(cat, groups[0].model).id !== modelInfo(cat, rowModel).id;
/** the values a work-class routing row offers: blank, every Claude alias and id, every listed Codex id, every offered Antigravity id, every id of a preset's list (G1), each once */
export const routingModels = cat => [...new Set(['', ...Object.keys(cat.aliases?.claude || {}),
  ...cat.models.filter(m => m.harness === 'claude' || (m.harness === 'codex' && m.visibility === 'list') || (m.harness === 'agy' && m.offered !== false) || cat.sources?.[m.harness]?.preset).map(m => m.id)])];
/** the lists the Settings page names: the harnesses', then each asked preset's (G1) */
export const listNames = cat => [...Object.keys(LIVE_HARNESSES), ...Object.keys(cat.sources || {}).filter(h => cat.sources[h].preset)];
/**
 * The model a launch of `executor` takes when none is given -> { model, from } (from = the words the page shows). The ONE resolver of a
 * blank: launchpolicy.mjs launchParts and the Settings rows both call it. A role agent runs as a Claude worker; `auto` is the check-in's
 * pick, said as the Claude worker default; a typed executor (project.json executors.<name> with a type) brings its own model.
 */
export function defaultModel(executor, { project, budget = {}, cat = BUILT_IN } = {}) {
  const d = cat.defaults, xc = project?.executors?.[executor], claude = budget.claude_model || d.claude;
  if (executor === 'codex-sol' || executor === 'codex-astra') return { model: d[executor], from: `the ${executor} executor` };
  if (executor === 'agy') return { model: budget.agy_model || d.agy, from: 'the Antigravity worker model (agy_model)' };
  if (executor === 'fake') return { model: 'fake', from: 'the fake executor' };
  if (executor === 'fable') return { model: 'fable', from: 'the fable executor' };
  if (executor === 'auto') return { model: claude, from: 'the Claude worker model (claude_model) when the check-in picks a Claude worker' };
  if (executor !== 'claude' && typeof xc?.type === 'string') return { model: xc.model, from: `the ${executor} executor (project.json)` };
  return { model: claude, from: 'the Claude worker model (claude_model)' };
}
const offeredClaude = cat => cat.models.filter(m => m.harness === 'claude' && m.offered !== false);
/** the values a worker row offers (claude_model, the staged-merge model; `norn run --model` on claude): every Claude alias, then every offered Claude id */
export const workerModels = cat => [...Object.keys(cat.aliases?.claude || {}), ...offeredClaude(cat).map(m => m.id)];
/** the values the check-in, minor check-in and chat rows offer: the Claude ids marked `coordinator` (Opus, Sonnet and Fable: Q-a-112) */
export const coordinatorModels = cat => offeredClaude(cat).filter(m => m.coordinator).map(m => m.id);
export const isCoordinatorModel = (cat, m) => coordinatorModels(cat).includes(m);
/** the newest offered Claude id of each family, in the catalogue's family order (lowest first): the minimum worker model's choices */
export const newestPerFamily = cat => cat.families.map(f => offeredClaude(cat).filter(m => m.family === f).sort((a, b) => cmpVer(b.version, a.version))[0]?.id).filter(Boolean);
/** the listed Codex ids a built-in codex executor takes: its default's model line only (the caps max_sol / max_astra count by executor) */
export function codexModels(cat, executor) {
  const line = cat.models.find(m => m.id === cat.defaults?.[executor] && m.harness === 'codex')?.family;
  return line ? cat.models.filter(m => m.harness === 'codex' && m.visibility === 'list' && m.family === line && m.offered !== false).map(m => m.id) : [];
}
/** the offered Antigravity CLI ids (agy executor) */
export const agyModels = cat => cat.models.filter(m => m.harness === 'agy' && m.offered !== false).map(m => m.id);

// settings-models S5: availability on the page and at launch. A model is "not offered" only by a GOOD list of its harness (the last
// refresh succeeded): a failed refresh or no list never says so (offered = null, not known). Nothing here swaps a model.
export const STALE_MS = 48 * 3600e3;
/**
 * The list harness `h` stands on -> { harness, kind: 'live' | 'failed' | 'built-in', at, error, stale, good }. stale = asked on this home and
 * no good refresh for 48 h; good = the last refresh succeeded and its list is younger than 48 h (what the launch refusal needs).
 */
export function listOf(cat, h, now = Date.now()) {
  const s = cat.sources?.[h], at = s?.at ?? null, young = at !== null && now - Date.parse(at) < STALE_MS;
  const kind = !at && !s?.preset ? 'built-in' : s.ok ? 'live' : 'failed';
  return { harness: h, kind, at, error: s?.error ?? null, stale: !!s && !(s.ok && young), good: !!s?.ok && young };
}
/** the page's line of list `l` (listOf): "Claude models: live list of …" / "list of … (refresh failed: …)" / "built-in list of <date> (never asked on this home)" */
export function listWords(cat, l) {
  const name = `${NAMES[l.harness] || l.harness} models`;
  if (l.kind === 'live') return `${name}: live list of ${when(l.at)}`;
  if (l.kind === 'failed' && !l.at) return `${name}: no list yet (refresh failed: ${l.error})`;
  if (l.kind === 'failed') return `${name}: list of ${when(l.at)} (refresh failed: ${l.error})`;
  return `${name}: built-in list of ${cat.built_in ?? 'this release'} (${l.error ? `refresh failed: ${l.error}` : 'never asked on this home'})`;
}
/** modelInfo + what its harness's good list says: offered true / false / null (no good list, or a name the catalogue lacks); newer = the
 *  label of the newest OFFERED model of a pinned id's family or line (null for an alias, or when offered is not known) */
export function availability(cat, value) {
  const i = modelInfo(cat, value), s = i.harness ? cat.sources?.[i.harness] : null, offered = s?.ok && i.source ? i.offered ?? null : null;
  const m = offered === null || i.alias ? null : cat.models.find(x => x.id === i.id);
  const top = m && cat.models.filter(x => x.harness === m.harness && x.family === m.family && x.offered === true && cmpVer(x.version, m.version) > 0).sort((a, b) => cmpVer(b.version, a.version))[0];
  return { ...i, offered, newer: top?.label ?? null, at: s?.at ?? null };
}
/** the one chip of a model row's saved value -> { kind: 'warn' | 'plain', text } | null: not offered, else a newer model, else nothing */
export function modelChip(cat, value) {
  if (!value || typeof value !== 'string') return null;
  const a = availability(cat, value);
  return a.offered === false ? { kind: 'warn', text: 'not offered to this account' } : a.offered && a.newer ? { kind: 'plain', text: `newer: ${a.newer}` } : null;
}
/** the fallback setting a run that asks for a not-offered model takes: a Fable -> policy.fallbacks.fable_unavailable; else none (null) */
export const fallbackKey = a => (a.family === 'fable' ? 'policy.fallbacks.fable_unavailable' : null);
/** the time words of a list ("2026-11-30 17:19Z") */
export const listTime = when;
/**
 * The launch's check: `value` is not offered by its harness's good list younger than 48 h -> the availability (+ .list), else null.
 * An old list, a failed refresh, no list or a name the catalogue lacks: null (nothing is refused or noted).
 */
export function notOfferedNow(cat, value, now = Date.now()) {
  if (!value) return null;
  const a = availability(cat, value), l = a.harness ? listOf(cat, a.harness, now) : null;
  return a.offered === false && l?.good ? { ...a, list: l } : null;
}
