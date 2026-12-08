// model-limits S3c: the status strip (engine/dash/routes/shell.mjs usage) takes the account's own reading through liveusage.liveOf - the
// one freshness rule - and a fresh reading's resets_at_utc is its week's reset (status.weekReset), as STATUS, the guard and calib take them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture, budget0 } from './helpers/dash-fixture.mjs';
import { nextReset, parseReset } from '../engine/lib/cost.mjs';

test("the strip: a fresh live reading's resets_at_utc is the reset; a stale one is no reading and the budget's reset stands", async () => {
  const f = await fixture(), lf = path.join(f.root, 'live-usage.json');
  try {
    const r = new Date(Math.floor(Date.now() / 3600000) * 3600000 + 3 * 86400000 + 37 * 60000).toISOString();   // :37 - never the budget's hour mark
    fs.writeFileSync(lf, JSON.stringify({ seven_day_pct: 40, resets_at_utc: r, at_utc: new Date().toISOString() }));
    let u = (await f.get('/api/strip')).data.usage;
    assert.equal(u.source, 'live'); assert.equal(u.weeklyUsed, 40);
    assert.equal(u.resetAt, nextReset(r), "a fresh reading: Claude Code's reset");
    assert.notEqual(u.resetAt, nextReset(parseReset(budget0.reset)), 'not the budget\'s');
    fs.writeFileSync(lf, JSON.stringify({ seven_day_pct: 40, resets_at_utc: r, at_utc: new Date(Date.now() - 31 * 60000).toISOString() }));
    u = (await f.get('/api/strip')).data.usage;
    assert.equal(u.source, 'estimate'); assert.equal(u.resetAt, nextReset(parseReset(budget0.reset)), "stale: the budget's reset");
    fs.writeFileSync(lf, '{"seven_day_pct": 4');   // a torn file: no reading
    u = (await f.get('/api/strip')).data.usage;
    assert.equal(u.source, 'estimate'); assert.equal(u.resetAt, nextReset(parseReset(budget0.reset)));
  } finally { await f.done(); }
});
