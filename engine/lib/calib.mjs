// model-limits S2c: what one usage reading changes in the budget, and the words it is said in. The weekly reading: calib_time_utc +
// calib_pct, and at >= 10 % usd_per_pct re-derived from the week start (usage-priced S1). A model's reading: model_calib.<family>.pct /
// .time_utc only, no stored rate (PLAN-S2 4.1): the rate is the one status.modelReadings derives from the family's own list-price spend
// (usage-priced S2: $ per 1 %, as usd_per_pct).
// norn calib saves the changes (applySettings, as a dash Settings save); norn usage prints readingsNow.
import { BUILT_IN, loadCatalogue, modelInfo } from './models.mjs';
import { weeklyEstimate, perPctFrom, modelReadings, weekReset } from './status.mjs';
import { weekStart } from './cost.mjs';
import { liveNow } from './liveusage.mjs';
import { isApi } from './billing.mjs';

export class CalibError extends Error {}

const usd = x => (typeof x === 'number' && Number.isFinite(x) ? `$${x.toLocaleString('en-US', { maximumFractionDigits: 4 })}` : 'unset');
const min = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';

/** --model's value -> its catalogue family: a family, alias, id or label modelInfo maps to one of BUILT_IN.families; else CalibError naming them */
export function calibFamily(value) {
  const f = modelInfo(loadCatalogue(), value).family;
  if (!BUILT_IN.families.includes(f)) throw new CalibError(`--model ${value} is no catalogue family: ${BUILT_IN.families.join(', ')}`);
  return f;
}

/** one reading (pct at the ISO minute at, src 'owner reports' | 'live reading'; model = a --model value, none = the weekly reading)
 * against o { budget, ...spend sources } -> { changes (the Settings keys to save), family (model only), lines: [the saved keys + the
 * rate, the estimate now], calib (the CALIB.txt words after "CALIBRATION n at: ") } | throws CalibError (an unknown family; a weekly
 * reading >= 10 % with no reset or no priced spend to derive from) */
export function calibChanges(o, { pct, at, model, src = 'owner reports', now = Date.now() }) {
  return model ? modelChanges(o, { pct, at, family: calibFamily(model), src, now }) : weeklyChanges(o, { pct, at, src, now });
}

// the weekly reading (usage-priced S1): calib_time_utc + calib_pct, usd_per_pct re-derived at >= 10 %, the weekly estimate after it
function weeklyChanges(o, { pct, at, src, now }) {
  const B = o.budget || {}, changes = { calib_time_utc: at, calib_pct: pct }, old = B.usd_per_pct;
  const d = pct >= 10 ? perPctFrom(o, B, Date.parse(at), pct) : null;   // the same priced spend the status sums, over [week start, the reading)
  if (d?.error) throw new CalibError(d.error);
  if (d) changes.usd_per_pct = d.usd_per_pct;
  const est = weeklyEstimate({ ...o, budget: { ...B, ...changes } }, new Date(now), { liveCalib: false });   // the reading just recorded is the calibration point; a live one sets only the week
  const perLine = d ? `usd_per_pct ${usd(old)} -> ${usd(changes.usd_per_pct)} (${usd(Math.round(d.usd * 100) / 100)} list price since the week start ${min(d.weekStartMs)} / ${pct} %)`
    : `usd_per_pct ${usd(old)} kept (under 10 %: too little data to re-derive)`;
  return { changes, lines: [`calib_time_utc ${at}, calib_pct ${pct} % (${src}); ${perLine}`, `estimated weekly now ~${est.weekly.toFixed(1)} % (${est.inWeek ? `calib ${pct} %` : 'new week: base 0 %'})`],
    calib: `${src} ${pct}% weekly (norn calib; next reset ${est.next ? est.next.slice(0, 16) + 'Z' : '?'}). ${perLine}.` };
}

// a model's reading: the two keys, and the rate + estimate modelReadings reads off the budget with the reading in it (PLAN-S2 4.4 words)
function modelChanges(o, { pct, at, family, src, now }) {
  const B = o.budget || {}, nb = { ...B, model_calib: { ...B.model_calib, [family]: { ...B.model_calib?.[family], pct, time_utc: at } } };
  const m = modelReadings({ ...o, budget: nb }, new Date(now)), x = m.models.find(r => r.family === family), L = x.label;
  const ws = x.state === 'no reset' ? null : weekStart(Date.parse(weekReset(B, liveNow(o, now)).iso), Date.parse(at));
  const c2 = v => usd(Math.round(v * 100) / 100), rate = x.per !== null ? `${L} ${c2(x.per * pct)} list price since the week start ${min(ws)} = ${c2(x.per)} per 1 %`
    : x.state === 'no reset' ? `no weekly reset set (Settings > Weekly reset): the ${L} rate cannot be set yet`
    : pct < 10 ? `a reading under 10 % cannot set the ${L} rate yet (calibrate again at >= 10 %)`
    : `no ${L} list-price spend between the week start ${min(ws)} and the reading: the ${L} rate cannot be set yet`;
  const est = x.reading !== null ? `estimated ${L} now ~${x.reading.toFixed(1)} % (${x.inWeek ? `calib ${pct} %` : 'new week: base 0 %'})` : `estimated ${L} now ${x.asCalibrated} % as calibrated (no rate yet)`;
  return { changes: { [`model_calib.${family}.pct`]: pct, [`model_calib.${family}.time_utc`]: at }, family, lines: [`model_calib.${family} ${pct} % at ${at} (${src}); ${rate}`, est],
    calib: `${src} ${pct}% ${L} (norn calib --model ${family}; next reset ${m.next ? m.next.slice(0, 16) + 'Z' : '?'}). ${rate}.` };
}

/** the account's readings now, for norn usage: { weekly (the weekly estimate; null = not calibrated), models: [{ family, label, reading,
 * rated (false: the calibrated per cent, no rate yet) }] (each calibrated family), uncalibrated (families) }; null on API billing (no weekly limit) */
export function readingsNow(o, now = new Date()) {
  const B = o.budget || {}, per = Number(B.usd_per_pct);
  if (isApi(B)) return null;
  const w = per > 0 && Number.isFinite(per) ? weeklyEstimate(o, now).weekly : NaN, m = modelReadings(o, now);
  return { weekly: Number.isFinite(w) ? w : null, models: m.models.map(x => ({ family: x.family, label: x.label, reading: x.reading ?? x.asCalibrated, rated: x.reading !== null })),
    uncalibrated: m.uncalibrated };
}
