// CHECKIN-V2 piece 0 (GT-PARITY-PLAN sec. 0 FINDING): ONE home for "may this run start now on the account's usage" - the weekly
// guard (budget.weekly_stop_pct vs STATUS "estimated weekly now", and model-limits S2b: vs each calibrated model's reading) and the usage-rate cap (STATUS RATE_OK, when the budget has a
// cap). The queue fill applies both to every run on the Claude account (a MERGE stage is exempt from RATE_OK only: NORN-WATCH S4,
// DEC-688); the HANDOFF auto-resume applies the guard (supervisor.mjs, its rule since S1). An unknown value refuses (fail closed).
import fs from 'node:fs';
import path from 'node:path';
import { isApi, apiRefusal } from './billing.mjs';
// a cycle (limitgate -> records -> checkinguards -> usageguard): safe, each side calls the other's exports only inside functions
import { specModel } from './limitgate.mjs';

export const isMergeStage = stage => String(stage ?? '').toUpperCase() === 'MERGE';
// a LANDING stage: a MERGE, or the resolve run that brings a branch up to main (landing priority, merge slot; it never hands off)
export const isLandingStage = stage => isMergeStage(stage) || String(stage ?? '').toLowerCase() === 'resolve';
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
  if (wantGuard) {
    const m = txt.match(/estimated weekly now ~([\d.]+) %/);
    if (!m) return 'weekly unknown';
    if (Number(m[1]) >= B.weekly_stop_pct) return `weekly ${m[1]} % >= guard ${B.weekly_stop_pct} %`;
    const h = modelHold(spec, state, { txt });
    if (h) return h.unknown ? `${h.label} unknown` : `${h.label} ${h.reading} % >= guard ${h.stop} %`;
  }
  if (wantRate) {
    const m = txt.match(/^RATE_OK=([01])\b/m);
    if (!m) return 'RATE_OK unknown';
    if (m[1] === '0') return 'RATE_OK=0';
  }
  return null;
}
const statusText = (spec, state) => { try { return fs.readFileSync(spec.statusFile || path.join(state, 'STATUS.md'), 'utf8'); } catch { return ''; } };   // unreadable = unknown
/**
 * model-limits S2b (PLAN-S2 4.3): the hold of spec `spec`'s model (its family: limitgate.specModel) at the weekly stop, else null.
 * Only a calibrated family (budget model_calib.<family> with pct + time_utc, the rule STATUS lists it by) is held: calibrating opts in.
 * { model, label, reading (the STATUS text, '96.0'), stop (weekly_stop_pct), reset (the line's reset, or null) } at or over the stop;
 * { model, label, unknown: true } when STATUS has no reading for it (fail closed, as 'weekly unknown'). API billing: none (no weekly).
 */
export function modelHold(spec, state, { txt } = {}) {
  const B = spec?.budget || {}, fam = typeof B.weekly_stop_pct === 'number' && !isApi(B) ? specModel(spec) : null, cal = fam && B.model_calib?.[fam];
  if (!(Number.isFinite(cal?.pct) && Number.isFinite(Date.parse(cal?.time_utc ?? '')))) return null;
  const line = (txt ?? statusText(spec, state)).match(new RegExp(`^- model reading ${fam}: (.*)$`, 'm'))?.[1] ?? '';
  const m = line.match(/^(\S+) ~([\d.]+) %/), label = m?.[1] ?? fam.charAt(0).toUpperCase() + fam.slice(1);
  if (!m) return { model: fam, label, unknown: true };   // no line, or one with no number (a reading under 10 %, no reset set): not measured
  if (Number(m[2]) < B.weekly_stop_pct) return null;
  return { model: fam, label, reading: m[2], stop: B.weekly_stop_pct, reset: line.match(/reset (\d{4}-\d\d-\d\dT\d\d:\d\dZ)/)?.[1] ?? null };
}
