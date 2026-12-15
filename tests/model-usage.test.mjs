// model-limits S2a (PLAN-S2 4.1 / 4.2): a usage reading per model beside the weekly one. The transcript cache keeps each record's
// model id and list $, the result JSONs split by their modelUsage, and STATUS prints one `model reading <family>` line per
// family with model_calib.<family>.pct + time_utc (its rate derived over [week start, calibration)), one `not calibrated` line for
// the rest. usage-priced S2 (RM-a-101): a family's reading is its own list-price spend (every token type at its model's price), as the
// weekly meter, never its cache reads. Temp dirs only (mkTmp), transcripts the test writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spendSince, jsonSpendSince, familyOf } from '../engine/lib/usage.mjs';
import { modelHold } from '../engine/lib/usageguard.mjs';
import { catalogueFile, loadCatalogue } from '../engine/lib/models.mjs';
import { buildStatus, modelReadings } from '../engine/lib/status.mjs';
import { parseReset, refreshAccountUsage } from '../engine/lib/cost.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const H = 3600000, D = 24 * H, R = Date.parse(parseReset('2026-11-04T08:00 local'));   // a reset instant; a week starts at R + k * 7 d
const FABLE = 'claude-fable-5-2', OPUS = 'claude-opus-5-5';
const iso = ms => new Date(ms).toISOString().replace(/:\d\d\.\d+Z$/, 'Z');
const utcMin = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';
// recs: [[ms, cacheR, model | undefined, output tokens?]] -> one transcript under a temp projects dir (mtime = the last record)
function fixture(recs) {
  const t = mkTmp('norn-model-usage-'), f = path.join(t, 'p', 'C--m', 'm.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, recs.map(([ms, cr, model, out], i) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), requestId: 'r' + i,
    message: { id: 'm' + i, ...(model ? { model } : {}), usage: { cache_read_input_tokens: cr, ...(out ? { output_tokens: out } : {}) } } })).join('\n') + '\n');
  const last = new Date(Math.max(...recs.map(r => r[0]))); fs.utimesSync(f, last, last);
  const state = path.join(t, 'state', 'demo'); fs.mkdirSync(state, { recursive: true });
  return { t, f, state, projectsDir: path.join(t, 'p') };
}
const budget = (extra = {}) => ({ reset: '2026-11-04T08:00 local', usage_rate_cap_pct_per_h: 0.43, weekly_stop_pct: 95, ...extra });
const weekly = calibMs => ({ calib_time_utc: iso(calibMs), calib_pct: 30, usd_per_pct: 2 });   // $2 per 1 % = 10M Opus 5.5 cache reads
const fableCalib = (pct, calibMs) => ({ model_calib: { fable: { pct, time_utc: iso(calibMs) } } });
const status = (fx, b, now) => buildStatus({ state: fx.state, project: 'demo', budget: b, projectsDir: fx.projectsDir, usageJson: {}, now: new Date(now) });
const line = (txt, re) => { const m = txt.split('\r\n').find(l => re.test(l)); assert.ok(m, `no ${re} in\n${txt}`); return m; };

test('a new Opus id inherits the family hold; refresh resolves an unknown alias even in cached usage', () => {
  const model = 'claude-opus-8-1', alias = 'claude-preview', fx = fixture([[R, 1e6, alias]]);
  const home = path.dirname(fx.state), cacheFile = path.join(fx.state, 'usage-cache.json'), before = loadCatalogue(home);
  const account = () => refreshAccountUsage({ cacheFile: path.join(fx.state, 'account-usage.json'), projectsDir: fx.projectsDir, now: R, entries: true });
  assert.equal(familyOf(alias, before), null);
  assert.deepEqual(spendSince(fx.projectsDir, 0, { cacheFile }).usdByFamily, {});
  assert.equal(account().entries[0][7], null);
  fs.writeFileSync(catalogueFile(home), JSON.stringify({ sources: { claude: { models: [{ id: model }], aliases: { [alias]: model } } } }));
  const cat = loadCatalogue(home), B = budget({ model_calib: { opus: { pct: 90, time_utc: iso(R) } } });
  assert.equal(modelHold({ model, budget: B }, fx.state, { models: [{ family: 'opus', reading: 96 }] })?.model, 'opus');
  assert.equal(familyOf(model + '[1m]'), 'opus');
  assert.equal(familyOf(alias, cat), 'opus');
  assert.equal(familyOf(alias, before), null);
  const after = spendSince(fx.projectsDir, 0, { cacheFile }), refreshed = account();
  assert.deepEqual([refreshed.bytesRead, refreshed.entries[0][7]], [0, 'opus']);
  assert.equal(after.bytesRead, 0);
  assert.equal(after.usdByFamily.opus, after.usd);
});

test('the guard resolves explicit and default models against the current home, including live-only aliases', () => {
  const fx = fixture([[R, 1e6, OPUS]]), home = path.dirname(fx.state), alias = 'claude-preview', model = 'claude-opus-8-1';
  const B = budget({ claude_model: alias, model_calib: { opus: { pct: 90, time_utc: iso(R) } } });
  const hold = (spec, state = fx.state) => modelHold({ executor: 'claude', budget: B, ...spec }, state, { models: [{ family: 'opus', reading: 96 }] });
  assert.equal(hold({ model: alias }), null);
  fs.writeFileSync(catalogueFile(home), JSON.stringify({ sources: { claude: { models: [{ id: model }], aliases: { [alias]: model } } } }));
  assert.equal(hold({ model: alias })?.model, 'opus');
  assert.equal(hold({ stateRoot: home }, fx.t)?.model, 'opus');
  assert.equal(hold({ model: 'opus' })?.model, 'opus', 'launch still accepts built-in aliases absent from the live list');
  assert.equal(hold({ model: 'sonnet' }), null);
});

test('status refreshes the family of check-in, chat and transcript spend together across the calibration point', () => {
  const T = R + D, alias = 'claude-preview', fx = fixture([[T + H, 50e6, alias]]), home = path.dirname(fx.state);
  const result = (name, ms) => {
    const file = path.join(fx.t, name + '.json'), at = new Date(ms);
    fs.writeFileSync(file, JSON.stringify({ modelUsage: { [alias]: { cacheReadInputTokens: 100e6 } } }));
    fs.utimesSync(file, at, at);
    return [file];
  };
  const B = budget({ ...weekly(T), model_calib: { opus: { pct: 40, time_utc: iso(T) } } });
  const o = { budget: B, projectsDir: fx.projectsDir, usageJson: { checkin: result('checkin', T - H), chat: result('chat', T + H) }, live: null };
  const now = new Date(T + 2 * H), read = () => buildStatus({ ...o, state: fx.state, project: 'demo', now }).reading.models[0];
  assert.equal(read().rated, false);
  const model = 'claude-opus-8-1';
  fs.writeFileSync(catalogueFile(home), JSON.stringify({ sources: { claude: { models: [{ id: model }], aliases: { [alias]: model } } } }));
  assert.equal(read().reading, 100, '40 % on the check-in, then 40 % from chat and 20 % from the transcript');
  assert.equal(modelReadings({ ...o, stateRoot: home }, now).models[0].reading, 100, 'calibration has a state root but no project cache');
});

test('(a) spendSince sums cache reads, and list $ by family; a v2 cache file (no $) is rebuilt, never read; result JSONs split by modelUsage', () => {
  const now = Date.now(), fx = fixture([[now - 3 * H, 400e6, FABLE], [now - 2 * H, 300e6, OPUS], [now - H, 7e6, '<synthetic>'], [now - H / 2, 5e6, undefined]]);
  const cacheFile = path.join(fx.t, 'usage-cache.json'), size = fs.statSync(fx.f).size, c2 = x => Math.round(x * 100) / 100;
  fs.writeFileSync(cacheFile, JSON.stringify({ v: 2, files: { [fx.f]: { offset: size, entries: [[now - H, 'old:', 999, 'opus']] } } }));   // a v2 cache: no $
  const r = spendSince(fx.projectsDir, now - 4 * H, { cacheFile });
  assert.equal(r.cr, 712e6);
  assert.deepEqual(Object.keys(r).sort(), ['bytesRead', 'cr', 'files', 'usd', 'usdByFamily'], 'no per-family cache reads (usage-priced S2)');
  // $0.2 / M cache reads on Fable 5.2 and Opus 5.5; a synthetic or unrecorded model at the table's default (Opus 5.5)
  assert.deepEqual([c2(r.usd), c2(r.usdByFamily.fable), c2(r.usdByFamily.opus)], [142.4, 80, 60]);
  assert.deepEqual(Object.keys(r.usdByFamily).sort(), ['fable', 'opus'], 'a synthetic or unrecorded model counts in usd only');
  assert.equal(r.bytesRead, size, 'the v2 cache was not read: the file was parsed from 0');
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).v, 5);
  assert.deepEqual(spendSince(fx.projectsDir, now - 4 * H, { cacheFile, until: now - 2 * H }).usdByFamily, { fable: 80 }, 'until is exclusive');
  const j = path.join(fx.t, 'ck');
  fs.mkdirSync(j);
  fs.writeFileSync(path.join(j, 'ck-1.json'), JSON.stringify({ usage: { cache_read_input_tokens: 9e6 }, modelUsage: { [OPUS]: { cacheReadInputTokens: 6e6 }, 'claude-sonnet-5-5': { cacheReadInputTokens: 3e6 } } }));
  fs.writeFileSync(path.join(j, 'ck-2.json'), JSON.stringify({ usage: { cache_read_input_tokens: 4e6 } }));
  const js = jsonSpendSince([path.join(j, 'ck-*.json')], 0);
  assert.deepEqual([js.cr, Object.keys(js).sort()], [13e6, ['cr', 'usd', 'usdByFamily']]);
  // each modelUsage model at its own price (Opus 5.5 $0.2, Sonnet 5.5 $0.1 / M cache reads); no modelUsage = the default model
  assert.deepEqual([c2(js.usd), c2(js.usdByFamily.opus), c2(js.usdByFamily.sonnet)], [2.3, 1.2, 0.3]);
});

// usage-priced S2: 400M cache reads ($80) + 1M output ($40) of Fable 5.2 = $120 in [week start, T); after T 50M cache reads ($10) + 0.5M
// output ($20) = $30. A rate from the cache reads alone (10M per 1 %) would read 45 %.
test('(b) Fable calibrated at 40 % with $120 of Fable spend in [week start, T) = $3 per 1 %; $30 more after T reads 40 + 30 / 3 = 50.0 %', () => {
  const ws = R + 7 * D, T = ws + 3 * D, now = T + 2 * H;
  const fx = fixture([[ws - H, 999e6, FABLE], [T - 2 * H, 400e6, FABLE, 1e6], [T - H, 300e6, OPUS], [T + H, 50e6, FABLE, 0.5e6], [T + H + 1000, 20e6, OPUS]]);
  const b = budget({ ...weekly(T), ...fableCalib(40, T) });
  const m = modelReadings({ budget: b, projectsDir: fx.projectsDir, usageJson: {} }, new Date(now));
  const fable = m.models.find(x => x.family === 'fable');
  assert.deepEqual([fable.state, fable.per, fable.usd, fable.reading, 'cr' in fable], ['ok', 3, 30, 50, false]);
  assert.deepEqual(m.uncalibrated, ['haiku', 'sonnet', 'opus']);
  const s = status(fx, b, now);
  assert.equal(line(s.text, /^- model reading fable:/), `- model reading fable: Fable ~50.0 % (calib 40 % at ${iso(T)}; Fable $30.00 list price since then at $3.00 per 1 %); reset ${utcMin(ws + 7 * D)}`);
  assert.equal(line(s.text, /^- model readings not calibrated:/), '- model readings not calibrated: haiku, sonnet, opus (norn calib --pct N --model <family>, or Settings > Usage calibration)');
  const L = s.text.split('\r\n'), at = re => L.findIndex(l => re.test(l));
  assert.ok(at(/^- estimated weekly now/) < at(/^- model reading fable/) && at(/^- model readings not/) < at(/^- dashboard chat/), 'after the weekly line, before the chat line');
  // after T: Fable $30 + Opus 20M cache reads at $0.2 / M = $4: $34 over $2 per 1 %
  assert.match(line(s.text, /^- since calibration/), /= 17\.00 % at \$2\.00 per 1 %; by model: Fable \$30\.00, Opus \$4\.00$/, 'the weekly since line: the families with spend, biggest first');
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
  assert.deepEqual([fable.state, fable.inWeek, fable.per, fable.usd, fable.reading], ['stale', false, 2, 6, 3]);   // $80 / 40 %; 30M at $0.2 / M
  const st = status(fx, b, now);
  assert.deepEqual(st.reading.models, [{ family: 'fable', label: 'Fable', state: 'stale', reading: 3, rated: true, stale: true, calib_pct: 40, calib_at: iso(T) }]);
  assert.equal(line(st.text, /^- model reading fable:/),
    `- model reading fable: Fable ~3.0 % stale (calibrated in an older week: calibrate again) (new week: base 0 %; calib 40 % at ${iso(T)}; Fable $6.00 list price since week start ${utcMin(ws)} at $2.00 per 1 %); reset ${utcMin(ws + 7 * D)}`);
});

// usage-priced S2 (RM-a-101, DIR-a-107): a family's meter is priced like the weekly one, so the model mix shows. Fable 5.2 and Opus 5.5
// cost the same per cache read ($0.2 / M) but not per output token ($40 vs $20 / M).
test('(f) a model reading prices its family\'s spend: two families with equal cache reads and different prices read different per cents', () => {
  const ws = R + 7 * D, T = ws + 3 * D, now = T + 2 * H;
  const fx = fixture([[T - 3 * H, 400e6, FABLE], [T - 2 * H, 400e6, OPUS], [T + H, 50e6, FABLE, 0.5e6], [T + H + 1000, 50e6, OPUS, 0.5e6]]);
  const b = budget({ ...weekly(T), model_calib: { fable: { pct: 40, time_utc: iso(T) }, opus: { pct: 40, time_utc: iso(T) } } });
  const r = Object.fromEntries(modelReadings({ budget: b, projectsDir: fx.projectsDir, usageJson: {} }, new Date(now)).models.map(x => [x.family, x]));
  // each $80 in the window = $2 per 1 %; after T Fable $10 + $20 = $30 -> 55 %, Opus $10 + $10 = $20 -> 50 % (cache reads alone: both 45)
  assert.deepEqual([r.fable.per, r.fable.usd, r.fable.reading], [2, 30, 55]);
  assert.deepEqual([r.opus.per, r.opus.usd, r.opus.reading], [2, 20, 50]);
});

test('(g) Opus spend never moves the Fable reading: not in the calibration window, not after it', () => {
  const ws = R + 7 * D, T = ws + 3 * D, now = T + 2 * H, fable = [[T - 2 * H, 400e6, FABLE], [T + H, 50e6, FABLE]];
  const b = budget({ ...weekly(T), ...fableCalib(40, T) });
  const read = recs => modelReadings({ budget: b, projectsDir: fixture(recs).projectsDir, usageJson: {} }, new Date(now)).models[0];
  const alone = read(fable), mixed = read([...fable, [T - H, 900e6, OPUS, 3e6], [T + H + 1000, 200e6, OPUS, 2e6], [T + 2 * 1000, 10e6, undefined, 1e6]]);
  assert.deepEqual([alone.per, alone.usd, alone.reading], [2, 10, 45]);
  assert.deepEqual([mixed.per, mixed.usd, mixed.reading], [alone.per, alone.usd, alone.reading]);
});
