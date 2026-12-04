// usage-onereading S1 (RM-a-129): one usage reading per account. Two projects of one account (one budget, one state root): the owner
// calibrates, one project's tick counts it, the other's STATUS.md still holds the count under the old calibration (its tick has not
// run: the Sappers view showed 102 % while Norn's showed 86 %). Every page of both projects shows the same weekly and model readings.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanTmp } from './helpers/tmp.mjs';
import { fixture, budget0 } from './helpers/dash-fixture.mjs';
import { writeStatus, usageReading, readingFile } from '../engine/lib/status.mjs';

after(cleanTmp);
const H = 3600e3, pad = n => String(n).padStart(2, '0');
const localKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())} local`;
const isoMin = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';
// one assistant message of a Claude transcript: its cache reads, its model, its time
const msg = (id, ms, model, cr) => JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), requestId: 'r' + id, message: { id: 'm' + id, model, usage: { cache_read_input_tokens: cr, input_tokens: 1, output_tokens: 1 } } });

test('two projects of one account, calibrated through one, show the same weekly and model readings on every page', async () => {
  const f = await fixture();
  try {
    fs.writeFileSync(path.join(f.root, 'live-usage.json'), JSON.stringify({ seven_day_pct: 10, at_utc: '2026-01-01T00:00:00Z' }));   // no fresh live reading: the estimate
    const now = Date.now(), ws = Math.floor((now - 50 * H) / 60000) * 60000;   // the week started 50 h ago (a local minute)
    const tr = path.join(f.root, 'claude-projects', 'C--acct', 'acct.jsonl');
    fs.mkdirSync(path.dirname(tr), { recursive: true });
    fs.writeFileSync(tr, [msg(1, ws + 1 * H, 'claude-fable-5', 100e6), msg(2, ws + 3 * H, 'claude-opus-5-5', 200e6), msg(3, now - 0.5 * H, 'claude-fable-5', 50e6), msg(4, now - 0.5 * H, 'claude-opus-5-5', 50e6)].join('\n') + '\n');
    const old = { ...budget0, reset: localKey(new Date(ws)), weekly_stop_pct: 98, usage_rate_cap_pct_per_h: 500, calib_time_utc: isoMin(ws + 2 * H), calib_pct: 40, cacheR_per_pct: 2e6,
      model_calib: { fable: { pct: 20, time_utc: isoMin(ws + 2 * H) } } };
    const tick = (p, budget) => writeStatus({ state: p.state, project: p.name, budget, projectsDir: path.join(f.root, 'claude-projects'), usageJson: {}, cacheFile: path.join(p.state, 'usage-cache.json') });
    tick(f.pb, old);   // the other project's last tick: under the old calibration
    const calibrated = { ...old, calib_time_utc: isoMin(now - H), calib_pct: 85, cacheR_per_pct: 3e6 };   // the owner calibrates
    fs.writeFileSync(f.budgetFile, JSON.stringify(calibrated, null, 2) + '\n');
    tick(f.pa, calibrated);   // kestrel's tick counts it
    assert.match(fs.readFileSync(path.join(f.pb.state, 'STATUS.md'), 'utf8'), /estimated weekly now ~190\.0 %/, 'the other STATUS.md still says the old count');
    const weekly = 85 + 100e6 / 3e6, fable = 20 + 50e6 / (100e6 / 20);
    for (const p of [f.pa, f.pb]) {
      const q = `?project=${p.name}`, strip = (await f.get('/api/strip' + q)).data.usage, ov = (await f.get('/api/overview' + q)).data.burn.usage, home = (await f.get('/api/home' + q)).data.side.usage;
      assert.ok(Math.abs(strip.weeklyUsed - weekly) < 0.01, `${p.name} strip weekly ${strip.weeklyUsed} != ${weekly}`);
      assert.equal(ov.weeklyUsed, strip.weeklyUsed, `${p.name} overview`); assert.equal(home.used, strip.weeklyUsed, `${p.name} home`);
      const fr = strip.models.find(m => m.family === 'fable');
      assert.ok(Math.abs(fr.reading - fable) < 0.01, `${p.name} fable ${fr.reading} != ${fable}`); assert.deepEqual(ov.models, strip.models);
    }
    // the reading names the calibration it was counted under: one counted before a budget change reads unknown, never the old number
    const r = JSON.parse(fs.readFileSync(readingFile(path.dirname(f.pa.state)), 'utf8'));
    assert.equal(usageReading(path.dirname(f.pa.state), calibrated).weekly, r.weekly);
    assert.equal(usageReading(path.dirname(f.pa.state), { ...calibrated, calib_pct: 90 }), null);
    fs.writeFileSync(f.budgetFile, JSON.stringify({ ...calibrated, calib_pct: 90 }, null, 2) + '\n');
    const u = (await f.get(`/api/strip?project=${f.pb.name}`)).data.usage;
    assert.equal(u.weeklyUsed, null); assert.equal(u.guard, 'unknown'); assert.equal(u.models, null);
  } finally { await f.done(); }
});
