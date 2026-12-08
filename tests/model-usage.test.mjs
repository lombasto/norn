// model-limits S2a (PLAN-S2 4.1 / 4.2): a usage reading per model beside the weekly one. The transcript cache keeps each record's
// catalogue family (CACHE_V 2), the result JSONs split by their modelUsage, and STATUS prints one `model reading <family>` line per
// family with model_calib.<family>.pct + time_utc (its rate derived over [week start, calibration)), one `not calibrated` line for
// the rest. Temp dirs only (mkTmp), transcripts the test writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spendSince, jsonSpendSince } from '../engine/lib/usage.mjs';
import { buildStatus, modelReadings } from '../engine/lib/status.mjs';
import { parseReset } from '../engine/lib/cost.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const H = 3600000, D = 24 * H, R = Date.parse(parseReset('2026-11-04T08:00 local'));   // a reset instant; a week starts at R + k * 7 d
const FABLE = 'claude-fable-5-2', OPUS = 'claude-opus-5-5';
const iso = ms => new Date(ms).toISOString().replace(/:\d\d\.\d+Z$/, 'Z');
const utcMin = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';
// recs: [[ms, cacheR, model | undefined]] -> one transcript under a temp projects dir (mtime = the last record)
function fixture(recs) {
  const t = mkTmp('norn-model-usage-'), f = path.join(t, 'p', 'C--m', 'm.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, recs.map(([ms, cr, model], i) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), requestId: 'r' + i,
    message: { id: 'm' + i, ...(model ? { model } : {}), usage: { cache_read_input_tokens: cr } } })).join('\n') + '\n');
  const last = new Date(Math.max(...recs.map(r => r[0]))); fs.utimesSync(f, last, last);
  const state = path.join(t, 'state', 'demo'); fs.mkdirSync(state, { recursive: true });
  return { t, f, state, projectsDir: path.join(t, 'p') };
}
const budget = (extra = {}) => ({ reset: '2026-11-04T08:00 local', usage_rate_cap_pct_per_h: 0.43, weekly_stop_pct: 95, ...extra });
const weekly = calibMs => ({ calib_time_utc: iso(calibMs), calib_pct: 30, usd_per_pct: 2 });   // $2 per 1 % = 10M Opus 5.5 cache reads
const fableCalib = (pct, calibMs) => ({ model_calib: { fable: { pct, time_utc: iso(calibMs) } } });
const status = (fx, b, now) => buildStatus({ state: fx.state, project: 'demo', budget: b, projectsDir: fx.projectsDir, usageJson: {}, now: new Date(now) });
const line = (txt, re) => { const m = txt.split('\r\n').find(l => re.test(l)); assert.ok(m, `no ${re} in\n${txt}`); return m; };

test('(a) spendSince sums cache reads and list $ by family; a v2 cache file (no $) is rebuilt, never read; result JSONs split by modelUsage', () => {
  const now = Date.now(), fx = fixture([[now - 3 * H, 400e6, FABLE], [now - 2 * H, 300e6, OPUS], [now - H, 7e6, '<synthetic>'], [now - H / 2, 5e6, undefined]]);
  const cacheFile = path.join(fx.t, 'usage-cache.json'), size = fs.statSync(fx.f).size, c2 = x => Math.round(x * 100) / 100;
  fs.writeFileSync(cacheFile, JSON.stringify({ v: 2, files: { [fx.f]: { offset: size, entries: [[now - H, 'old:', 999, 'opus']] } } }));   // a v2 cache: no $
  const r = spendSince(fx.projectsDir, now - 4 * H, { cacheFile });
  assert.equal(r.cr, 712e6);
  assert.deepEqual(r.byFamily, { fable: 400e6, opus: 300e6 }, 'a synthetic or unrecorded model counts in cr only');
  // $0.2 / M cache reads on Fable 5.2 and Opus 5.5; a synthetic or unrecorded model at the table's default (Opus 5.5)
  assert.deepEqual([c2(r.usd), c2(r.usdByFamily.fable), c2(r.usdByFamily.opus)], [142.4, 80, 60]);
  assert.equal(r.bytesRead, size, 'the v2 cache was not read: the file was parsed from 0');
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).v, 3);
  assert.deepEqual(spendSince(fx.projectsDir, now - 4 * H, { cacheFile, until: now - 2 * H }).byFamily, { fable: 400e6 }, 'until is exclusive');
  const j = path.join(fx.t, 'ck');
  fs.mkdirSync(j);
  fs.writeFileSync(path.join(j, 'ck-1.json'), JSON.stringify({ usage: { cache_read_input_tokens: 9e6 }, modelUsage: { [OPUS]: { cacheReadInputTokens: 6e6 }, 'claude-sonnet-5-5': { cacheReadInputTokens: 3e6 } } }));
  fs.writeFileSync(path.join(j, 'ck-2.json'), JSON.stringify({ usage: { cache_read_input_tokens: 4e6 } }));
  const js = jsonSpendSince([path.join(j, 'ck-*.json')], 0);
  assert.deepEqual([js.cr, js.byFamily], [13e6, { opus: 6e6, sonnet: 3e6 }]);
  // each modelUsage model at its own price (Opus 5.5 $0.2, Sonnet 5.5 $0.1 / M cache reads); no modelUsage = the default model
  assert.deepEqual([c2(js.usd), c2(js.usdByFamily.opus), c2(js.usdByFamily.sonnet)], [2.3, 1.2, 0.3]);
});

test('(b) Fable calibrated at 40 % with 400M Fable cache reads in [week start, T) = 10M per 1 %; 50M more after T reads ~45.0 %', () => {
  const ws = R + 7 * D, T = ws + 3 * D, now = T + 2 * H;
  const fx = fixture([[ws - H, 999e6, FABLE], [T - 2 * H, 400e6, FABLE], [T - H, 300e6, OPUS], [T + H, 50e6, FABLE], [T + H + 1000, 20e6, OPUS]]);
  const b = budget({ ...weekly(T), ...fableCalib(40, T) });
  const m = modelReadings({ budget: b, projectsDir: fx.projectsDir, usageJson: {} }, new Date(now));
  const fable = m.models.find(x => x.family === 'fable');
  assert.equal(fable.state, 'ok'); assert.equal(fable.per, 10e6); assert.equal(fable.cr, 50e6); assert.equal(fable.reading, 45);
  assert.deepEqual(m.uncalibrated, ['haiku', 'sonnet', 'opus']);
  const s = status(fx, b, now);
  assert.equal(line(s.text, /^- model reading fable:/), `- model reading fable: Fable ~45.0 % (calib 40 % at ${iso(T)}; Fable cache reads 50.0M since then at 10.0M per 1 %); reset ${utcMin(ws + 7 * D)}`);
  assert.equal(line(s.text, /^- model readings not calibrated:/), '- model readings not calibrated: haiku, sonnet, opus (norn calib --pct N --model <family>, or Settings > Usage calibration)');
  const L = s.text.split('\r\n'), at = re => L.findIndex(l => re.test(l));
  assert.ok(at(/^- estimated weekly now/) < at(/^- model reading fable/) && at(/^- model readings not/) < at(/^- dashboard chat/), 'after the weekly line, before the chat line');
  // 50M Fable + 20M Opus cache reads after T at $0.2 / M = $10 + $4 = $14 over $2 per 1 %
  assert.match(line(s.text, /^- since calibration/), /= 7\.00 % at \$2\.00 per 1 %; by model: Fable \$10\.00, Opus \$4\.00$/, 'the weekly since line: the families with spend, biggest first');
});

test('(c) a reading under 10 % is "too little": no rate, it reads its calibrated per cent while its week lasts (DEC-a-821), 0 % in a later week', () => {
  const ws = R + 7 * D, T = ws + 3 * D, now = T + 2 * H;
  const fx = fixture([[T - 2 * H, 400e6, FABLE], [T + H, 50e6, FABLE]]);
  const b = budget({ ...weekly(T), ...fableCalib(8, T) });
  const fable = modelReadings({ budget: b, projectsDir: fx.projectsDir, usageJson: {} }, new Date(now)).models[0];
  assert.equal(fable.state, 'too little'); assert.equal(fable.reading, null); assert.equal(fable.asCalibrated, 8);
  const l = line(status(fx, b, now).text, /^- model reading fable:/);
  assert.equal(l, `- model reading fable: Fable 8 % as calibrated at ${iso(T)} (does not advance: no rate yet; a reading under 10 % cannot set the rate: calibrate again at >= 10 %); reset ${utcMin(ws + 7 * D)}`);
  assert.doesNotMatch(l, /~/);
  const later = ws + 7 * D + 2 * H, next = modelReadings({ budget: b, projectsDir: fx.projectsDir, usageJson: {} }, new Date(later)).models[0];
  assert.equal(next.state, 'too little'); assert.equal(next.asCalibrated, 0);
  assert.equal(line(status(fx, b, later).text, /^- model reading fable:/),
    `- model reading fable: Fable 0 % (new week; calib 8 % at ${iso(T)} no longer counts; no rate yet: calibrate again at >= 10 %); reset ${utcMin(ws + 14 * D)}`);
});

test('(d) no model_calib: every model "not calibrated", the weekly lines as without the feature; API billing prints neither', () => {
  const ws = R + 7 * D, T = ws + 3 * D, now = T + 2 * H;
  const recs = [[T - 2 * H, 400e6], [T + H, 50e6], [now - 10 * 60000, 3e6]];
  const plain = fixture(recs), modeled = fixture(recs.map(([t, cr], i) => [t, cr, i % 2 ? OPUS : FABLE]));
  const b = budget(weekly(T)), sp = status(plain, b, now).text, sm = status(modeled, b, now).text;
  assert.equal(line(sp, /^- model readings not calibrated:/), '- model readings not calibrated: haiku, sonnet, opus, fable (norn calib --pct N --model <family>, or Settings > Usage calibration)');
  assert.doesNotMatch(sp, /^- model reading /m);
  for (const re of [/^- trailing 2 h/, /^- estimated weekly now/, /^RATE_OK=/, /^- dashboard chat/]) assert.equal(line(sm, re), line(sp, re), re + ' unchanged');
  assert.equal(line(sp, /^- since calibration/), `- since calibration ${iso(T)}: transcripts $10.60 (+ check-ins $0.00) = 5.30 % at $2.00 per 1 %`, 'no model recorded: priced at the default model, no by-model part');
  assert.equal(line(sm, /^- since calibration/), line(sp, /^- since calibration/) + '; by model: Opus $10.00, Fable $0.60');
  const api = status(modeled, budget({ ...weekly(T), ...fableCalib(40, T), billing: 'api' }), now).text;
  assert.doesNotMatch(api, /model reading/);
});

// S7e (RM-a-102): base 0 from the week start, the rate from that older week applied to this one - still computed, but the reading says so
test('(e) a Fable calibration from last week with a rate reads state stale and its STATUS line says stale (calibrated in an older week: calibrate again)', () => {
  const T = R + 5 * D, ws = R + 7 * D, now = ws + D;
  const fx = fixture([[T - H, 400e6, FABLE], [T + H, 70e6, FABLE], [ws + H, 30e6, FABLE]]);
  const b = budget(fableCalib(40, T));
  const fable = modelReadings({ budget: b, projectsDir: fx.projectsDir, usageJson: {} }, new Date(now)).models[0];
  assert.deepEqual([fable.state, fable.inWeek, fable.per, fable.cr, fable.reading], ['stale', false, 10e6, 30e6, 3]);
  const st = status(fx, b, now);
  assert.deepEqual(st.reading.models, [{ family: 'fable', label: 'Fable', state: 'stale', reading: 3, rated: true, stale: true, calib_pct: 40, calib_at: iso(T) }]);
  assert.equal(line(st.text, /^- model reading fable:/),
    `- model reading fable: Fable ~3.0 % stale (calibrated in an older week: calibrate again) (new week: base 0 %; calib 40 % at ${iso(T)}; Fable cache reads 30.0M since week start ${utcMin(ws)} at 10.0M per 1 %); reset ${utcMin(ws + 7 * D)}`);
});
