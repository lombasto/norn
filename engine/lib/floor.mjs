// The worker floor: the lowest Claude model and effort any worker run may use, machine-wide (local/budget.json worker_min_model +
// worker_min_effort; blank or absent = no floor). Every place a worker model or effort is chosen obeys it:
//   - the launch (runs.mjs startRun / queueRun): a run below the floor is raised to it and the start record says so (floor: { from, to });
//     an explicit --model / --effort is raised too, never refused, so a check-in that asks for less still gets its work done
//   - Settings (policy.mjs applySettings): a worker setting saved below the floor is refused; raising the floor raises the settings
//     that are now below it in the same save (floorChanges)
//   - profiles (profiles.mjs): a profile's worker models / efforts are raised to the floor in force
//   - the check-in prompt (tick.mjs policyLine) and the generated policy lines name it
// Check-ins and the controller chat are not workers: their own model settings stand. Only Claude models are compared; a run on another
// family (codex, a typed executor's own model, fake) is left as it is.
// RM-b-106 S12: a check-in on a model the floor does not rank is judged by a replay score of its executor and model, else not judged
// (checkinJudged); the replay report's path and arm form live here so the stamp (records.mjs) reads them with no import cycle.
import { loadCatalogue, modelInfo } from './models.mjs';
import { readJsonS } from './fsnap.mjs';

export const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh'];
/**
 * A Claude model name -> { family (its index in the catalogue's family order, lowest first), version [major, minor] }, or null (not a
 * Claude model: a codex / typed-executor model, 'fake', blank). A catalogue alias, `default` (the account default) included, is its
 * model first, so an alias cannot pass a floor unchecked; a `[1m]` or other suffix keeps the model.
 */
export function claudeRank(model) {
  const s = String(model ?? '').trim().toLowerCase();
  if (!s) return null;
  const cat = loadCatalogue(), id = modelInfo(cat, s).id.toLowerCase();
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?(?:[-@\[].*)?$/) || id.match(/^claude-(\d+)(?:-(\d+))?-([a-z]+)(?:[-@\[].*)?$/);
  if (!m) return null;
  const [fam, maj, min] = /^\d/.test(m[1]) ? [m[3], m[1], m[2]] : [m[1], m[2], m[3]], family = cat.families.indexOf(fam);
  return family < 0 ? null : { family, version: [Number(maj), Number(min ?? 0)] };
}
/** a < b: -1, equal: 0, a > b: 1 (both Claude ranks) */
function cmpRank(a, b) {
  if (a.family !== b.family) return a.family < b.family ? -1 : 1;
  for (const i of [0, 1]) if (a.version[i] !== b.version[i]) return a.version[i] < b.version[i] ? -1 : 1;
  return 0;
}
/** true when Claude model `model` is below Claude model `floor` (false for a non-Claude model or no floor) */
export function modelBelow(model, floor) {
  const a = claudeRank(model), b = claudeRank(floor);
  return !!(a && b && cmpRank(a, b) < 0);
}
/** true when effort `e` is below effort floor `floor` (blank = the executor default: not below; an unknown effort is not judged) */
export function effortBelow(e, floor) {
  const i = EFFORT_ORDER.indexOf(String(e ?? '')), f = EFFORT_ORDER.indexOf(String(floor ?? ''));
  return i >= 0 && f >= 0 && i < f;
}
/** the floor in force from a machine budget: { model, effort } (each '' = none), or null when neither is set */
export function floorOf(budget = {}) {
  const model = claudeRank(budget?.worker_min_model) ? String(budget.worker_min_model) : '';
  const effort = EFFORT_ORDER.includes(budget?.worker_min_effort) ? budget.worker_min_effort : '';
  return model || effort ? { model, effort } : null;
}
/** the floor in words: "claude-opus-5-5 at medium effort or higher" */
export const floorText = f => (!f ? 'none' : [f.model && `${f.model} or a stronger Claude model`, f.effort && `effort ${f.effort} or higher`].filter(Boolean).join(', '));

/**
 * { model, effort } raised to floor f -> { model, effort, raised: { model?: [from, to], effort?: [from, to] } | null }.
 * Only a Claude model is raised; the effort is raised only on a Claude model (or no model given), since effort names are Claude's here.
 */
export function raiseToFloor({ model, effort } = {}, f) {
  if (!f) return { model, effort, raised: null };
  const raised = {}, claude = !model || claudeRank(model);
  let m = model, e = effort;
  if (f.model && model && modelBelow(model, f.model)) { raised.model = [model, f.model]; m = f.model; }
  if (f.effort && claude && effortBelow(effort, f.effort)) { raised.effort = [effort, f.effort]; e = f.effort; }
  return { model: m, effort: e, raised: Object.keys(raised).length ? raised : null };
}
// RM-26 the check-in floor: a check-in decides and delegates on its own, so it needs a competent model and effort (owner 2026-11-18;
// Sonnet 5.5 since Q-a-111, 2026-12-01: a check-in on Haiku or at low effort is still flagged).
// Fixed, not a setting. Unlike the worker floor it never refuses or raises (a check-in keeps its own model): the settings review flags
// a checkin_model / checkin_effort below it (policy checkinBelowFloor), the dashboard shows a notice while one is in force, and a
// decision a check-in run below it records is marked (records.mjs made_under.below_floor). It ranks Claude models only: another
// vendor's model is "not judged" (Q-b-184 a) until a replay score exists (checkinJudged), never refused.
export const CHECKIN_FLOOR = { model: 'claude-sonnet-5-5', effort: 'medium' };
export const CHECKIN_FLOOR_TEXT = `the check-in floor (${CHECKIN_FLOOR.model}, effort ${CHECKIN_FLOOR.effort})`;
/** a check-in's { model, effort } below CHECKIN_FLOOR: [{ kind: 'model' | 'effort', value, to }] (the effort only on a Claude model) */
export function checkinBelow({ model, effort } = {}) {
  const out = [];
  if (modelBelow(model, CHECKIN_FLOOR.model)) out.push({ kind: 'model', value: model, to: CHECKIN_FLOOR.model });
  if (claudeRank(model) && effortBelow(effort, CHECKIN_FLOOR.effort)) out.push({ kind: 'effort', value: effort, to: CHECKIN_FLOOR.effort });
  return out;
}
/** Where `norn eval report --write` puts a project's replay report (the Spend page and the stamp read it): beside the state, never a record. */
export const replayReportFile = state => `${state}/eval/checkin-replay.json`;
/** a replay arm's one form, executor:model:effort, and back (split at the first and the last colon: a model id may hold one) */
export const armOf = ({ executor, model, effort }) => `${executor}:${model}:${effort}`;
export const armParts = a => { const s = String(a), i = s.indexOf(':'), j = s.lastIndexOf(':'); return { executor: s.slice(0, i), model: s.slice(i + 1, j), effort: s.slice(j + 1) }; };
/** the executor:model of each arm of report `rep` with a scored tick (not every tick an error), at any effort: a Set (empty for none) */
export const replayScores = rep => new Set((rep?.arms_total || []).filter(t => (t.ticks || 0) - (t.errors || 0) > 0).map(t => { const a = armParts(t.arm); return `${a.executor}:${a.model}`; }));
export const replayScoresOf = state => replayScores(readJsonS(replayReportFile(state)));
/** how a check-in on { executor, model } is judged: 'floor' (a Claude model the floor ranks), 'replay' (scores holds executor:model), 'none' */
export const checkinJudged = ({ executor, model } = {}, scores) => (claudeRank(model) ? 'floor' : scores?.has(`${executor}:${model}`) ? 'replay' : 'none');
/** the run kinds the floor binds: every run except a check-in (its own checkin_model / checkin_effort) */
export const floorBinds = o => o?.kind !== 'checkin';
