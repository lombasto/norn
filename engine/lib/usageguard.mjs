// CHECKIN-V2 piece 0 (GT-PARITY-PLAN sec. 0 FINDING): ONE home for "may this run start now on the account's usage" - the weekly
// guard (budget.weekly_stop_pct vs the week's reading: the live seven-day % when newer than the account's one reading, else its weekly,
// and model-limits S2b: vs each calibrated model's reading) and the usage-rate cap (the reading's rateOK, when the budget has a cap). The
// reading is liveusage.mjs usageReading (usage-onereading S4, RM-a-129), never a project's STATUS.md: that copy is as old as its own
// project's last tick, so one project's stale 102 % refused a resume on an account another project's tick had re-counted.
// The queue fill applies both to every run on the Claude account (a MERGE stage is exempt from RATE_OK only: NORN-WATCH S4, DEC-688);
// the HANDOFF auto-resume applies the guard (supervisor.mjs, its rule since S1). An unknown value refuses (fail closed).
import path from 'node:path';
import { isApi, apiRefusal } from './billing.mjs';
import { loadCatalogue, modelInfo, defaultModel } from './models.mjs';
import { liveNow, usageReading } from './liveusage.mjs';

export const isMergeStage = stage => String(stage ?? '').toUpperCase() === 'MERGE';
// a LANDING stage: a MERGE, or the resolve run that brings a branch up to main (landing priority, merge slot; it never hands off)
export const isLandingStage = stage => isMergeStage(stage) || String(stage ?? '').toLowerCase() === 'resolve';
// pr-fix-first (owner 12-03: "Can't our reserves merge workers get it fixed?"): a run of a lane whose open PR's checks failed fixes work
// that is already on its way to main - the queue fill ranks it with the landing runs and lets it take a merge-reserve slot. The fill's
// word only: no landing stage (it may hand off; no merge slot, prompt or headcount). d: run data { lane, stage, kind }; facts:
// prcache.mjs redPrLanes ({ red: { <lane>: { number, url } } })
export const isPrFix = (d, facts) => d?.kind !== 'checkin' && !isLandingStage(d?.stage) && !!facts?.red?.[d?.lane];
// work-order W6 (PLAN 5.3; evidence 4: on 5 Dec the fix of a red main waited 42 min behind a P1 merge, a land-first hold and an after: on
// another lane's PR): a run fixes main by a fact, not by a stage name - main's CI is red (<state>/ci-main.json, prcache.mjs mainRed) and the
// run is on THE fix lane (one lane for every red, lifecycle.mjs ciFixPlan). It sorts first (runs.mjs MAIN_FIX_KEY), takes a kept merge slot,
// is never held for shared files, holds the work that shares its files (collide.mjs), and takes no after: on another lane's work (checkinguards.mjs).
// Main green again: an ordinary run. d: run data or an intent { lane, kind, role }; facts: { main: the red run | null } (prcache.mjs fixFacts)
export const CI_FIX_LANE = 'ci-fix';
export const fixesMain = (d, facts) => !!facts?.main && d?.lane === CI_FIX_LANE && d?.kind !== 'checkin' && !d?.critique && !['helper', 'none', 'review'].includes(d?.role);
// a run on the Claude account = one the Claude worker cap counts (executors.BUILTIN claude / fake); typed executors have their own
export const onAccount = info => (info?.caps || []).includes('max_claude_workers');

/** null = may start; else the reason it may not. spec: a run spec { budget, stage, stateRoot? (default: state's parent) }; rate: false = the guard only. */
// Billing modes (billing.mjs): an API budget (billing api) has no weekly limit - the weekly guard and the rate cap are off; its only
// usage hold is the optional daily $ cap (api_usd_per_day) over the last 24 h of Claude runs on this machine.
export function usageRefusal(spec, state, { rate = true, now = Date.now() } = {}) {
  const B = spec?.budget || {};
  if (isApi(B)) return apiRefusal(B, state, { now, stateRoot: spec?.stateRoot, projectsDir: spec?.projectsDir });
  const wantGuard = typeof B.weekly_stop_pct === 'number';
  const wantRate = rate && typeof B.usage_rate_cap_pct_per_h === 'number' && !isMergeStage(spec.stage);
  if (!wantGuard && !wantRate) return null;
  const r = readingOf(spec, state);
  return (wantGuard && guardRefusal(spec, state, r, now)) || (wantRate && rateRefusal(r)) || null;
}
// the account's one reading under the spec's budget (null: none yet, or counted under other budget usage keys = unknown, fail closed);
// the state root is the writer's (status.mjs writeStatus: o.stateRoot, else the state dir's parent)
const readingOf = (spec, state) => usageReading(spec?.stateRoot ?? path.dirname(path.resolve(state)), spec?.budget || {});
/** usage-priced S1 (MAIL-b-324, DEC-a-882): the week's reading - Claude Code's own seven-day % (liveusage.liveNow: null once 30 min old;
 *  spec.live overrides the file: a reading or null) when it is newer than the account reading r (usageReading | null), else r.weekly (the
 *  priced estimate, anchored on the same live reading when it was counted). -> { pct: '96.0' (the text the refusal carries), live: true
 *  when it is the live reading } | null (unknown) */
export function weeklyReading(spec, r, now = Date.now()) {
  const live = liveNow(spec, now), at = Date.parse(r?.at ?? '');
  if (live && !(Date.parse(live.at_utc) <= at)) return { pct: live.seven_day_pct.toFixed(1), live: true };   // no account reading (at NaN): the live one alone
  return Number.isFinite(r?.weekly) ? { pct: r.weekly.toFixed(1), live: false } : null;
}
// the weekly guard: the week's reading, then (model-limits S2b) the reading of the spec's model, each against weekly_stop_pct
function guardRefusal(spec, state, r, now) {
  const stop = spec.budget.weekly_stop_pct, w = weeklyReading(spec, r, now);
  if (w === null) return 'weekly unknown';
  // model-limits S3c: the term names its number's source - (live) for Claude Code's own reading, nothing for the estimate (waitwords reads both)
  if (Number(w.pct) >= stop) return `weekly ${w.pct} %${w.live ? ' (live)' : ''} >= guard ${stop} %`;
  const h = modelHold(spec, state, r);
  return h && (h.unknown ? `${h.label} unknown` : `${h.label} ${h.reading} % >= guard ${h.stop} %`);
}
// the words keep STATUS's RATE_OK form: waitwords.mjs and lanestate.mjs read them
const rateRefusal = r => (typeof r?.rateOK !== 'boolean' ? 'RATE_OK unknown' : r.rateOK ? null : 'RATE_OK=0');
/** the catalogue family of a model value ('fable', 'claude-opus-5-5' -> 'opus'); null = none given */
export const familyOf = model => (model ? modelInfo(loadCatalogue(), model).family : null);
/**
 * The model family run spec `spec` launches on: spec.model, else (when the spec says what it is launched for: a project, a budget, a
 * lane or a class) the launch default of its executor (models.mjs defaultModel, the one resolver). The check-in's bare { executor }
 * resolves to none, so only a family entry refuses it (stage 1b passes its model). The one resolver of a spec's family: the limit gate's
 * model entries (limitgate.mjs) and the model hold below. It lives here, not in limitgate.mjs: limitgate -> records -> checkinguards ->
 * usageguard, so the guard importing limitgate would close a cycle.
 */
export function specModel(spec) {
  if (spec.model) return familyOf(spec.model);
  if (!(spec.project || spec.budget || spec.lane || spec.cls || spec.class)) return null;
  return familyOf(defaultModel(spec.executor, { project: typeof spec.project === 'object' ? spec.project : undefined, budget: spec.budget || {} }).model);
}
// family `fam` has a calibration the reading counts (pct + time_utc: status.modelReadings' rule)
const calibrated = (B, fam) => { const c = fam ? B.model_calib?.[fam] : null; return Number.isFinite(c?.pct) && Number.isFinite(Date.parse(c?.time_utc ?? '')); };
const utcMin = iso => (Number.isFinite(Date.parse(iso ?? '')) ? new Date(iso).toISOString().slice(0, 16) + 'Z' : null);   // the reset as STATUS prints it
/**
 * model-limits S2b (PLAN-S2 4.3): the hold of spec `spec`'s model (its family: specModel above) at the weekly stop, else null.
 * Only a calibrated family (budget model_calib.<family> with pct + time_utc, the rule the reading counts it by) is held: calibrating opts in.
 * r: the account reading (usageReading | null); omitted = read under the spec's budget from `state`'s root.
 * { model, label, reading ('96.0'), stop (weekly_stop_pct), reset (the reading's next reset, or null) } at or over the stop, plus
 * calibratedAt (the calibration time) when the reading is as calibrated (rated false: no rate yet, DEC-a-821);
 * { model, label, unknown: true } only when the reading has no entry for it (fail closed, as 'weekly unknown'). API billing: none (no weekly).
 */
export function modelHold(spec, state, r = readingOf(spec, state)) {
  const B = spec?.budget || {}, fam = typeof B.weekly_stop_pct === 'number' && !isApi(B) ? specModel(spec) : null;
  if (!calibrated(B, fam)) return null;
  const x = r?.models?.find(m => m.family === fam), label = x?.label ?? fam.charAt(0).toUpperCase() + fam.slice(1);
  if (!Number.isFinite(x?.reading)) return { model: fam, label, unknown: true };   // no reading, or one counted under another budget: not measured
  if (x.reading < B.weekly_stop_pct) return null;
  return { model: fam, label, reading: x.rated ? x.reading.toFixed(1) : String(x.reading), stop: B.weekly_stop_pct, reset: utcMin(r?.next), ...(x.rated ? {} : { calibratedAt: x.calib_at }) };
}
