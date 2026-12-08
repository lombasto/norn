// usage-onereading S1 (RM-a-129): one usage reading per account. Two projects of one account (one budget, one state root): the owner
// calibrates, one project's tick counts it, the other's STATUS.md still holds the count under the old calibration (its tick has not
// run: the Sappers view showed 102 % while Norn's showed 86 %). Every page of both projects shows the same weekly and model readings.
// reads: engine/bin/cmd/lanes.mjs, engine/lib/plan.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cleanTmp, mkTmp } from './helpers/tmp.mjs';
import { fixture, budget0 } from './helpers/dash-fixture.mjs';
import { writeStatus } from '../engine/lib/status.mjs';
import { usageReading, readingFile, readingStamp } from '../engine/lib/liveusage.mjs';
import { usageUsd } from '../engine/lib/livecost.mjs';
import { usageRefusal, modelHold } from '../engine/lib/usageguard.mjs';

after(cleanTmp);
const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const H = 3600e3, pad = n => String(n).padStart(2, '0');
const localKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())} local`;
const isoMin = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';
// one assistant message of a Claude transcript: its cache reads, its model, its time; its list price through the one pricer (usage-priced)
const use = cr => ({ cache_read_input_tokens: cr, input_tokens: 1, output_tokens: 1 });
const msg = ([id, ms, model, cr]) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), requestId: 'r' + id, message: { id: 'm' + id, model, usage: use(cr) } });
const spend = (ms, sinceMs) => ms.filter(m => m[1] >= sinceMs).reduce((s, [, , model, cr]) => s + usageUsd(use(cr), model), 0);

test('two projects of one account, calibrated through one, show the same weekly and model readings on every page', async () => {
  const f = await fixture();
  try {
    fs.writeFileSync(path.join(f.root, 'live-usage.json'), JSON.stringify({ seven_day_pct: 10, at_utc: '2026-01-01T00:00:00Z' }));   // no fresh live reading: the estimate
    const now = Date.now(), ws = Math.floor((now - 50 * H) / 60000) * 60000;   // the week started 50 h ago (a local minute)
    const tr = path.join(f.root, 'claude-projects', 'C--acct', 'acct.jsonl');
    fs.mkdirSync(path.dirname(tr), { recursive: true });
    const ms = [[1, ws + 1 * H, 'claude-fable-5', 100e6], [2, ws + 3 * H, 'claude-opus-5-5', 200e6], [3, now - 0.5 * H, 'claude-fable-5', 50e6], [4, now - 0.5 * H, 'claude-opus-5-5', 50e6]];
    fs.writeFileSync(tr, ms.map(msg).join('\n') + '\n');
    const old = { ...budget0, reset: localKey(new Date(ws)), weekly_stop_pct: 98, usage_rate_cap_pct_per_h: 500, calib_time_utc: isoMin(ws + 2 * H), calib_pct: 40, usd_per_pct: 2,
      model_calib: { fable: { pct: 20, time_utc: isoMin(ws + 2 * H) } } };
    const tick = (p, budget) => writeStatus({ state: p.state, project: p.name, budget, projectsDir: path.join(f.root, 'claude-projects'), usageJson: {}, cacheFile: path.join(p.state, 'usage-cache.json') });
    tick(f.pb, old);   // the other project's last tick: under the old calibration
    const calibrated = { ...old, calib_time_utc: isoMin(now - H), calib_pct: 85, usd_per_pct: 3 };   // the owner calibrates
    fs.writeFileSync(f.budgetFile, JSON.stringify(calibrated, null, 2) + '\n');
    tick(f.pa, calibrated);   // kestrel's tick counts it
    // usage-priced: the weekly estimate = calib % + the list price since the calibration / its $ per 1 % (old: $40 + $50 + $10 at $2 ~ 90 %,
    // now: $50 + $10 at $3 ~ 105 %); a model reading the same on its family's own list price (usage-priced S2): Fable's $ since its
    // calibration over its $ in [week start, calibration) / 20 %
    const oldWeekly = 40 + spend(ms, ws + 2 * H) / 2, weekly = 85 + spend(ms, now - H) / 3, fab = ms.filter(m => m[2] === 'claude-fable-5');
    const fable = 20 + spend(fab, ws + 2 * H) / ((spend(fab, ws) - spend(fab, ws + 2 * H)) / 20);
    assert.ok(fs.readFileSync(path.join(f.pb.state, 'STATUS.md'), 'utf8').includes(`estimated weekly now ~${oldWeekly.toFixed(1)} %`), 'the other STATUS.md still says the old count');
    assert.notEqual(oldWeekly.toFixed(1), weekly.toFixed(1));
    for (const p of [f.pa, f.pb]) {
      const q = `?project=${p.name}`, strip = (await f.get('/api/strip' + q)).data.usage, home = (await f.get('/api/home' + q)).data.side.usage;
      assert.ok(Math.abs(strip.weeklyUsed - weekly) < 0.01, `${p.name} strip weekly ${strip.weeklyUsed} != ${weekly}`);
      assert.equal(home.used, strip.weeklyUsed, `${p.name} home`);
      const fr = strip.models.find(m => m.family === 'fable');   // model-limits S2e: the strip's model readings are { family, label, pct }
      assert.ok(Math.abs(fr?.pct - fable) < 0.01, `${p.name} fable ${fr?.pct} != ${fable}`);
    }
    // the reading names the calibration it was counted under: one counted before a budget change reads unknown, never the old number
    const r = JSON.parse(fs.readFileSync(readingFile(path.dirname(f.pa.state)), 'utf8'));
    assert.equal(usageReading(path.dirname(f.pa.state), calibrated).weekly, r.weekly);
    assert.equal(usageReading(path.dirname(f.pa.state), { ...calibrated, calib_pct: 90 }), null);
    assert.equal(usageReading(path.dirname(f.pa.state), { ...calibrated, usd_per_pct: 4 }), null, 'a new $ per 1 % is a new calibration');
    fs.writeFileSync(f.budgetFile, JSON.stringify({ ...calibrated, calib_pct: 90 }, null, 2) + '\n');
    const u = (await f.get(`/api/strip?project=${f.pb.name}`)).data.usage;
    assert.equal(u.weeklyUsed, null); assert.equal(u.guard, 'unknown'); assert.deepEqual(u.models, []);
  } finally { await f.done(); }
});

// usage-onereading S3: the Spend page's Forecast (/api/plan runs `norn plan --json`: engine/bin/cmd/lanes.mjs planCmd -> plan.mjs loadPlan)
// reads the same one reading. Before, loadPlan regex-read the viewed project's STATUS.md: as old as that project's last tick (the Sappers view's 102 %)
test('the Forecast: two projects whose STATUS.md say 102 % and 86 % show the one reading; a reading under another budget = not measured yet', () => {
  const root = path.dirname(mkTmp('meta-onereading-plan-', 'sappers')), now = Date.now(), next = new Date(now + 50 * H).toISOString();
  const B = { weekly_stop_pct: 98, usage_rate_cap_pct_per_h: 1.5, calib_time_utc: isoMin(now - H), calib_pct: 85, usd_per_pct: 3 };
  const states = [['sappers', 102], ['norn', 86]].map(([name, pct]) => {
    const state = path.join(root, name);
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, 'STATUS.md'), `# STATUS\r\n- trailing 2 h since x: $9 list price over 2.0 h = 2.90 %/h vs cap 1.5 -> OVER CAP\r\n- estimated weekly now ~${pct}.0 % (calib 40 %); reset 2026-12-09T14:00Z\r\nRATE_OK=0\r\n`);
    return state;
  });
  fs.writeFileSync(readingFile(root), JSON.stringify({ v: 1, at: new Date(now - 60e3).toISOString(), stamp: readingStamp(B), weekly: 94, rate: 0.05, cap: 1.5, rateOK: true, models: [], uncalibrated: [], next }));
  const plan = (state, budget) => {
    const bf = path.join(root, 'budget.json');
    fs.writeFileSync(bf, JSON.stringify(budget));
    const x = spawnSync(process.execPath, [NORN, 'plan', '--json', '--state', state, '--budget', bf], { encoding: 'utf8', windowsHide: true, timeout: 120000, env: { ...process.env, META_ROOT: path.dirname(root), META_NO_TICK: '1' } });
    assert.equal(x.status, 0, x.stderr);
    return JSON.parse(x.stdout).forecast;
  };
  for (const state of states) {
    const f = plan(state, B);
    assert.deepEqual([f.weekly, f.rate, f.cap, f.rateOk, f.reset], [94, 0.05, 1.5, true, next], path.basename(state));
    assert.match(f.line, /^at this rate it lasts to the reset/, '4 % left at 0.05 %/h = 80 h; the reset is 50 h away');
  }
  const stale = plan(states[0], { ...B, calib_pct: 90 });   // the owner calibrated since: the reading's stamp is not this budget's
  assert.deepEqual([stale.weekly, stale.rate, stale.cap, stale.rateOk, stale.reset, stale.line], [null, null, null, null, null, 'usage not measured yet']);
});

// usage-onereading S4 (RM-a-129): the launch guard reads the same one reading. Before, it regex-read the project's own STATUS.md: Sappers'
// copy said 102 % and refused a resume (RUN-930, "weekly 102.0 % >= guard 98 %") on an account Norn's tick had re-counted at 86 %
test('the usage guard: the account reading, never the project\'s STATUS.md; another budget\'s reading = unknown; models[] holds; rateOK', () => {
  const root = path.dirname(mkTmp('meta-onereading-guard-', 'sappers')), state = path.join(root, 'sappers'), now = Date.now(), next = now + 50 * H;
  const calAt = isoMin(now - 2 * H), B = { weekly_stop_pct: 98, usage_rate_cap_pct_per_h: 1.5, calib_time_utc: isoMin(now - H), calib_pct: 85, usd_per_pct: 3 };
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(state, 'STATUS.md'), `## Usage\r\n- estimated weekly now ~102.0 % (calib 40 %)\r\n- model reading fable: Fable ~10.0 % (calib)\r\nRATE_OK=1\r\n`);
  const reading = (budget, x = {}) => fs.writeFileSync(readingFile(root), JSON.stringify({ v: 1, at: new Date(now - 60e3).toISOString(), stamp: readingStamp(budget), weekly: 86, rate: 0.05, cap: 1.5, rateOK: true, models: [], uncalibrated: [], next: new Date(next).toISOString(), ...x }));
  const spec = (budget, x = {}) => ({ budget, live: null, ...x });
  reading(B);
  assert.equal(usageRefusal(spec(B), state), null, 'STATUS.md says 102 %, the account reading 86 %: not refused');
  assert.equal(usageRefusal(spec({ ...B, calib_pct: 90 }), state), 'weekly unknown', 'counted under another budget: unknown, fail closed');
  assert.equal(usageRefusal(spec({ ...B, calib_pct: 90 }), state, { rate: false }), 'weekly unknown');
  const F = { ...B, model_calib: { fable: { pct: 98, time_utc: calAt } } };
  reading(F, { models: [{ family: 'fable', label: 'Fable', state: 'too little', reading: 98, rated: false, calib_pct: 98, calib_at: calAt }] });
  assert.equal(usageRefusal(spec(F, { model: 'fable' }), state), 'Fable 98 % >= guard 98 %', 'the Fable entry of models[], not STATUS\'s 10 %');
  assert.deepEqual(modelHold(spec(F, { model: 'fable' }), state), { model: 'fable', label: 'Fable', reading: '98', stop: 98, reset: isoMin(next), calibratedAt: calAt });
  reading(F, { models: [{ family: 'fable', label: 'Fable', state: 'ok', reading: 99.04, rated: true, calib_pct: 98, calib_at: calAt }] });
  assert.deepEqual(modelHold(spec(F, { model: 'fable' }), state), { model: 'fable', label: 'Fable', reading: '99.0', stop: 98, reset: isoMin(next) }, 'rated: no as calibrated');
  reading(F, { models: [] });
  assert.equal(usageRefusal(spec(F, { model: 'fable' }), state), 'Fable unknown', 'a calibrated family the reading has no entry for: fail closed');
  reading(B, { rateOK: false });
  assert.equal(usageRefusal(spec(B), state), 'RATE_OK=0', 'STATUS.md says RATE_OK=1, the reading rateOK false');
  assert.equal(usageRefusal(spec(B, { stage: 'MERGE' }), state), null, 'a MERGE stage is exempt from RATE_OK only');
  assert.equal(usageRefusal(spec(B), state, { rate: false }), null);
});
