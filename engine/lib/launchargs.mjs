// GAP-4 (the check-in invents launch arguments: `--agent worker` once, launchpolicy.mjs agentRefusal): every value a `norn run` caller
// can make up is checked against what exists BEFORE the run starts or is queued, and a refusal names the valid choices - a model that
// reads it can fix its line in the same pass. One home for the value lists: `norn run` checks with them (norn.mjs runSpec) and the
// check-in prompt shows them on its launch line (tick.mjs renderCheckin, CHECKIN.md {{executors}} {{models}} {{efforts}}).
//   --executor  a built-in or an enabled typed executor of the project (executors.mjs)
//   --model     claude: the catalogue's Claude ids and aliases (models.mjs workerModels) + any Claude model the budget / policy /
//               executor entry names; codex-*: the catalogue's listed ids of its own model line (models.mjs codexModels: the caps
//               max_sol / max_astra count by executor) + the entry's. A listed preset: its stored ids + the entry's model.
//               No preset list, other typed executors and fake: not checked.
//   --effort    claude / codex-*: floor.mjs EFFORT_ORDER; fake / typed: not checked
//   --stage     a stage name (STAGE_RE): stages are the lane plan's own names (A1, S3, MERGE ...), so only the shape is checked
//   --lane      an existing lane record, or a new name matching the lane naming rule (lanenew.mjs LANE_RE)
//   --round / --budget-min   whole numbers
//   --brief     an existing file ('-' = no brief file)
//   --worktree / --notes   for a CHECK-IN caller with a project: inside the project's roots (launchRoots); the owner may point anywhere
// settings-models S5: a --model the good live list of its harness (younger than 48 h, models.mjs notOfferedNow) does not offer: a
// CHECK-IN caller is refused, naming the offered models and the fallback setting; an owner's run starts and its start record carries a
// note (modelOfferNote). No list, an old or a failed one: nothing is refused or noted. The model is never swapped.
// --after / --inputs are parsed by after.mjs (a parse error is a usage error) and their records checked by queueRun (checkRefs).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BUILTIN, isTyped } from './executors.mjs';
import { harnessOf } from './harness/index.mjs';
import { EFFORT_ORDER, claudeRank } from './floor.mjs';
import { loadCatalogue, workerModels, codexModels, agyModels, notOfferedNow, fallbackKey, listTime } from './models.mjs';
import { POLICY_DEFAULTS } from './policy.mjs';
import { LANE_RE } from './lanenew.mjs';
import { loadState } from './records.mjs';
import { expandLate } from './config.mjs';
import { worktreeList } from './gitfacts.mjs';

export const STAGE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
// the budget keys that name a Claude model (Settings: policy.mjs)
const BUDGET_MODEL_KEYS = ['claude_model', 'checkin_model', 'checkin_minor_model', 'chat_model', 'worker_min_model'];
const uniq = a => [...new Set(a.filter(x => typeof x === 'string' && x))];
const words = a => a.join(', ') || 'none';

/** the executors `norn run` takes for this project: the built-ins (fake = the test executor) + its enabled typed executors */
export function knownExecutors(project, { fake = true } = {}) {
  const ex = project?.executors || {};
  return [...Object.keys(BUILTIN).filter(n => (fake || n !== 'fake') && ex[n]?.enabled !== false),
    ...Object.entries(ex).filter(([n, x]) => isTyped(x) && !BUILTIN[n] && x.enabled !== false).map(([n]) => n)];
}
const builtinHarness = executor => (BUILTIN[executor] && executor !== 'fake' ? harnessOf(executor) : null);
/** the models of executor `executor` in catalogue `cat` (default: the built-in list) -> [ids], or null = not checked */
export function knownModels(executor, { project, budget = {}, cat = loadCatalogue() } = {}) {
  const xc = project?.executors?.[executor] || {}, h = builtinHarness(executor);
  if (h === 'claude') {
    const pol = project?.policy || {};
    const named = [...BUDGET_MODEL_KEYS.map(k => budget[k]), xc.model, pol.checkin?.merge_model, ...Object.values(pol.executors || {}).map(e => e?.model)];
    const aliases = Object.keys(cat.aliases?.claude || {}), ids = workerModels(cat).filter(m => !aliases.includes(m));
    return uniq([...ids, ...named.filter(m => claudeRank(m) && !aliases.includes(m)), ...aliases]);
  }
  if (h === 'codex') return uniq([...codexModels(cat, executor), xc.model]);
  if (h === 'agy') return uniq([...agyModels(cat), budget.agy_model, xc.model]);
  if (xc.preset && xc.model_list && !Object.hasOwn(BUILTIN, executor)) {
    const ids = presetIds(cat, xc.preset);
    if (ids.length) return uniq([...ids, xc.model]);
  }
  return null;
}
/** the catalogue of the state home of project state dir `state` (its live lists; no state = the built-in list) */
export const catalogueOf = state => loadCatalogue(state ? path.dirname(path.resolve(state)) : null);
/** Read the preset's own rows: modelInfo gives a shared id to its built-in harness first. */
export const presetIds = (cat, preset) => cat.sources?.[preset]?.preset === preset ? cat.models.filter(m => m.harness === preset).map(m => m.id) : [];
/** the models of a launch line or a refusal: the built-in list's and the live list's (a not-offered id is known: S5 checks it apart) */
export function launchModels(executor, { project, budget, cat }) {
  const live = knownModels(executor, { project, budget, cat });
  const base = knownModels(executor, { project, budget });
  return base ? uniq([...base, ...(live || [])]) : live;   // a preset has no built-in list
}
/** the models the good list of executor's harness offers (workerModels / codexModels / agyModels) */
const offeredOf = (cat, ex) => ({ claude: () => workerModels(cat), agy: () => agyModels(cat) }[builtinHarness(ex)]?.() ?? codexModels(cat, ex));
/** the fallback of not-offered model `a` (notOfferedNow) -> { key, value } | null (only a Fable has one: policy.fallbacks.fable_unavailable) */
export function fallbackOf(a, project) {
  const key = fallbackKey(a);
  return key ? { key, value: project?.policy?.fallbacks?.[key.split('.').pop()] ?? POLICY_DEFAULTS.fallbacks[key.split('.').pop()] } : null;
}
/** executor ex's --model `model` not offered by its harness's good list younger than 48 h -> the availability (+ .list, .fallback), else null */
export function notOfferedModel({ executor: ex, model, project, state, cat = catalogueOf(state), now = Date.now() }) {
  const h = builtinHarness(ex), a = h && model ? notOfferedNow(cat, model, now) : null;
  return a && a.harness === h ? { ...a, offered_now: offeredOf(cat, ex), fallback: fallbackOf(a, project) } : null;
}
const fbWords = a => (a.fallback ? `a run that asks for it takes ${a.fallback.key} (${a.fallback.value})` : 'no fallback setting covers it: pick an offered model');
/** the note an owner's run on a not-offered --model carries on its start record (it starts as asked) -> text | null */
export function modelOfferNote(o) {
  const a = notOfferedModel(o);
  return a ? `--model ${o.model}: not offered to this account (${a.harness} list of ${listTime(a.list.at)}); started as asked - ${fbWords(a)}` : null;
}
/** the efforts of executor `executor` -> [names], or null = not checked */
export const knownEfforts = executor => (builtinHarness(executor) ? EFFORT_ORDER : null);

/** the existing lane names of a state dir (sorted) */
export function laneNames(state) {
  try { return Object.values(loadState(state).items).filter(i => i.kind === 'lane').map(i => i.data.name).filter(Boolean).sort(); } catch { return []; }
}

// the folder part of a lane_defaults template: what comes before ${lane} (the whole path when it names none)
function templateRoot(tpl, root) {
  if (!tpl) return null;
  try { const s = expandLate(tpl, { lane: '\u0000' }), cut = s.indexOf('\u0000'); return path.resolve(root || '.', cut < 0 ? s : path.dirname(s.slice(0, cut) + 'x')); } catch { return null; }
}
/**
 * The folders a check-in's --worktree / --notes may name: the project root and state, its briefs dir, the lane_defaults worktree /
 * notes folders, every worktree and notes folder a lane or run record names, and every git worktree of the project repo.
 */
export function launchRoots(project, state) {
  const items = (() => { try { return Object.values(loadState(state).items); } catch { return []; } })();
  const recs = items.filter(i => i.kind === 'lane' || i.kind === 'run');
  const git = project?.root ? spawnSync('git', ['-C', project.root, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }) : null;
  const wts = git?.status === 0 ? worktreeList(git.stdout).map(w => w.path) : [];
  return uniq([project?.root, state, project?.state, project?.briefs_dir, templateRoot(project?.lane_defaults?.worktree, project?.root), templateRoot(project?.lane_defaults?.notes, project?.root),
    ...recs.flatMap(i => [i.data.worktree, i.data.notes && path.dirname(String(i.data.notes))]), ...wts]).map(r => path.resolve(r));
}
const inside = (roots, f, { self = false } = {}) => {
  const key = p => (process.platform === 'win32' ? p.toLowerCase() : p);
  return roots.some(r => { const rel = path.relative(key(r), key(path.resolve(f))); return (self && rel === '') || (rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)); });
};

// A preset passes the literal id to its CLI. Only built-in harnesses interpret a context suffix.
function unknownModel({ executor, model, project, budget }, cat) {
  const ms = launchModels(executor, { project, budget, cat });
  if (!ms) return null;
  const preset = project?.executors?.[executor]?.preset;
  if (ms.includes(preset ? model : String(model).replace(/\[[^\]]*\]$/, ''))) return null;
  const source = preset ? `${preset} models, live list of ${listTime(cat.sources[preset].at)}; ` : '';
  return `--model ${model}: not a model of executor ${executor} (known: ${words(ms)}; ${source}or leave --model out for the policy's)`;
}

/**
 * null = every value exists; else the refusal text naming the valid choices. o: { executor, model?, effort? (the flags as given, not the
 * policy's), stage?, lane, round?, budgetMin?, brief?, worktree?, notes?, project (loaded) | null, budget, state, caller }
 */
export function launchArgsRefusal(o) {
  const { executor: ex, project } = o;
  const exs = knownExecutors(project);
  const x = project?.executors?.[ex], disabled = x?.enabled === false && (BUILTIN[ex] || isTyped(x));   // a disabled one: its own message (norn.mjs)
  if (!exs.includes(ex) && !disabled) return `unknown executor ${JSON.stringify(ex)} (known here: ${words(exs)})`;
  const cat = catalogueOf(o.state);
  if (o.model) {   // blank = the policy's
    const bad = unknownModel(o, cat);
    if (bad) return bad;
    const no = o.caller === 'checkin' ? notOfferedModel({ ...o, cat }) : null;
    if (no) return `--model ${o.model}: not offered to this account (${no.harness} list of ${listTime(no.list.at)}; offered: ${words(no.offered_now)}); ${fbWords(no)}, or leave --model out for the policy's`;
  }
  if (o.effort) {
    const es = knownEfforts(ex);
    if (es && !es.includes(o.effort)) return `--effort ${o.effort}: not an effort of executor ${ex} (known: ${words(es)}; or leave --effort out for the policy's)`;
  }
  if (o.stage !== undefined && !STAGE_RE.test(o.stage)) return `--stage ${JSON.stringify(o.stage)}: a stage name is letters, digits, _ . - (up to 40, starting with a letter or digit), e.g. A1, S3, MERGE`;
  if (!LANE_RE.test(o.lane || '')) {
    const ls = laneNames(o.state);
    return `--lane ${JSON.stringify(o.lane)}: not a lane name (lanes here: ${words(ls)}; a new lane name is letters, digits, _ . - starting with a letter or digit)`;
  }
  for (const [k, v] of [['round', o.round], ['budget-min', o.budgetMin]]) if (v !== undefined && !/^\d+$/.test(String(v))) return `--${k} ${v}: a whole number`;
  if (o.brief && o.brief !== '-' && !fs.existsSync(o.brief)) return `--brief ${o.brief.replace(/\\/g, '/')}: no such file (write the brief first)`;
  if (o.caller === 'checkin' && project) {
    const roots = launchRoots(project, o.state), show = () => roots.map(r => r.replace(/\\/g, '/')).join(', ');
    if (o.worktree && !inside(roots, o.worktree, { self: true })) return `--worktree ${String(o.worktree).replace(/\\/g, '/')}: outside the project's folders (${show()}); leave it out for the lane's own worktree`;
    if (o.notes && !inside(roots, o.notes)) return `--notes ${String(o.notes).replace(/\\/g, '/')}: outside the project's folders (${show()}); leave it out for the lane's own notes`;
  }
  return null;
}
