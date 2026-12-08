// CHECKIN-V2 piece 0 (GT-PARITY-PLAN sec. 0 FINDING): ONE home for "may this run start now on the account's usage" - the weekly
// guard (budget.weekly_stop_pct vs the week's reading: the live seven-day % when newer than STATUS, else STATUS "estimated weekly now", and model-limits S2b: vs each calibrated model's reading) and the usage-rate cap (STATUS RATE_OK, when the budget has a
// cap). The queue fill applies both to every run on the Claude account (a MERGE stage is exempt from RATE_OK only: NORN-WATCH S4,
// DEC-688); the HANDOFF auto-resume applies the guard (supervisor.mjs, its rule since S1). An unknown value refuses (fail closed).
import fs from 'node:fs';
import path from 'node:path';
import { isApi, apiRefusal } from './billing.mjs';
import { loadCatalogue, modelInfo, defaultModel } from './models.mjs';
import { liveNow } from './liveusage.mjs';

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

/** null = may start; else the reason it may not. spec: a run spec { budget, stage, statusFile }; rate: false = the guard only. */
// Billing modes (billing.mjs): an API budget (billing api) has no weekly limit - the weekly guard and the rate cap are off; its only
// usage hold is the optional daily $ cap (api_usd_per_day) over the last 24 h of Claude runs on this machine.
export function usageRefusal(spec, state, { rate = true, now = Date.now() } = {}) {
  const B = spec?.budget || {};
  if (isApi(B)) return apiRefusal(B, state, { now, stateRoot: spec?.stateRoot, projectsDir: spec?.projectsDir });
  const wantGuard = typeof B.weekly_stop_pct === 'number';
  const wantRate = rate && typeof B.usage_rate_cap_pct_per_h === 'number' && !isMergeStage(spec.stage);
  if (!wantGuard && !wantRate) return null;
  const txt = statusText(spec, state);
  return (wantGuard && guardRefusal(spec, state, txt, now)) || (wantRate && rateRefusal(txt)) || null;
}
/** usage-priced S1 (MAIL-b-324, DEC-a-882): the week's reading - Claude Code's own seven-day % (liveusage.liveNow: null once 30 min old;
 *  spec.live overrides the file: a reading or null) when it is newer than STATUS.md, else STATUS's "estimated weekly now" (the priced
 *  estimate, anchored on the same reading when STATUS was written). -> { pct: '96.0' (the text the refusal carries), live: true when it is
 *  the live reading } | null (unknown) */
export function weeklyReading(spec, state, txt, now = Date.now()) {
  const live = liveNow(spec, now);
  let written = -Infinity; try { written = fs.statSync(spec.statusFile || path.join(state, 'STATUS.md')).mtimeMs; } catch { /* no STATUS: the live reading alone */ }
  if (live && Date.parse(live.at_utc) > written) return { pct: live.seven_day_pct.toFixed(1), live: true };
  const pct = txt.match(/estimated weekly now ~([\d.]+) %/)?.[1];
  return pct === undefined ? null : { pct, live: false };
}
// the weekly guard: the week's reading, then (model-limits S2b) the reading of the spec's model, each against weekly_stop_pct
function guardRefusal(spec, state, txt, now) {
  const stop = spec.budget.weekly_stop_pct, w = weeklyReading(spec, state, txt, now);
  if (w === null) return 'weekly unknown';
  // model-limits S3c: the term names its number's source - (live) for Claude Code's own reading, nothing for the estimate (waitwords reads both)
  if (Number(w.pct) >= stop) return `weekly ${w.pct} %${w.live ? ' (live)' : ''} >= guard ${stop} %`;
  const h = modelHold(spec, state, { txt });
  return h && (h.unknown ? `${h.label} unknown` : `${h.label} ${h.reading} % >= guard ${h.stop} %`);
}
function rateRefusal(txt) {
  const m = txt.match(/^RATE_OK=([01])\b/m);
  return !m ? 'RATE_OK unknown' : m[1] === '0' ? 'RATE_OK=0' : null;
}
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
// family `fam` has a calibration STATUS reads (pct + time_utc: status.modelReadings' rule)
const calibrated = (B, fam) => { const c = fam ? B.model_calib?.[fam] : null; return Number.isFinite(c?.pct) && Number.isFinite(Date.parse(c?.time_utc ?? '')); };
const statusText = (spec, state) => { try { return fs.readFileSync(spec.statusFile || path.join(state, 'STATUS.md'), 'utf8'); } catch { return ''; } };   // unreadable = unknown
/**
 * model-limits S2b (PLAN-S2 4.3): the hold of spec `spec`'s model (its family: specModel above) at the weekly stop, else null.
 * Only a calibrated family (budget model_calib.<family> with pct + time_utc, the rule STATUS lists it by) is held: calibrating opts in.
 * { model, label, reading (the STATUS text, '96.0'), stop (weekly_stop_pct), reset (the line's reset, or null) } at or over the stop, plus
 * calibratedAt (the calibration time) when the reading is as calibrated (no rate yet, DEC-a-821: STATUS prints it without the ~);
 * { model, label, unknown: true } only when STATUS has no line for it (fail closed, as 'weekly unknown'). API billing: none (no weekly).
 */
export function modelHold(spec, state, { txt } = {}) {
  const B = spec?.budget || {}, fam = typeof B.weekly_stop_pct === 'number' && !isApi(B) ? specModel(spec) : null;
  if (!calibrated(B, fam)) return null;
  const line = (txt ?? statusText(spec, state)).match(new RegExp(`^- model reading ${fam}: (.*)$`, 'm'))?.[1] ?? '';
  const m = line.match(/^(\S+) ~?([\d.]+) %( as calibrated at (\S+))?/), label = m?.[1] ?? fam.charAt(0).toUpperCase() + fam.slice(1);
  if (!m) return { model: fam, label, unknown: true };   // no line (STATUS unreadable, or written by an older engine): not measured
  if (Number(m[2]) < B.weekly_stop_pct) return null;
  return { model: fam, label, reading: m[2], stop: B.weekly_stop_pct, reset: line.match(/reset (\d{4}-\d\d-\d\dT\d\d:\d\dZ)/)?.[1] ?? null, ...(m[4] ? { calibratedAt: m[4] } : {}) };
}
