// usage-speed S1 (RM-b-82): GET /api/usage answers from memory. Its roll-ups (costRollup, usageWeek, classCost) sum every window run's
// transcript; that ran sync in the request, 10-17 s on the first ask after a live dashboard start (state/norn/notes/usage-speed/NOTES.md).
// They now run in the usage worker (usageweek.mjs usagePool), asked by the refresher at boot and kept per project while its fold is the
// same object. On a week of run logs (RUNS Claude runs, each with its own transcript): the first page ask after a restart answers kept,
// fast, with no process start and no sync file read in its request; the answer carries only what the Spend page shows (KB); and a run
// recorded after an answer is in the next one (the kept answer is never served for a fold it was not summed from).
// reads: engine/dash/routes/spend.mjs, engine/lib/usageweek.mjs, engine/lib/cost.mjs, engine/lib/liveusage.mjs, engine/dash/budgets.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fixture, localReset } from './helpers/dash-fixture.mjs';
import { recordsFile, record } from '../engine/lib/records.mjs';
import { snap } from '../engine/lib/fsnap.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';

// a week of runs: 1,153 ran on the live norn project in the measured week; 240 keep the test's build under 2 s and its cold sum well
// over what a request may block (the old code: ~2 s of sync reads here, in the request)
const RUNS = 240, TURNS = 30, DAY = 864e5;
// what the first ask after a restart may take once the boot ask has landed: a kept answer is a Map lookup and ~50 KB of JSON (10-40 ms
// here); 1 s is 25x that for a hosted Windows runner, and the brief's own target for the live machine
const FIRST_MS = 1000;
// the answer's size: the Spend page shows per lane x stage (the week's rows), per day x lane x agent CLI (the cost rows) and per key (S7d); the
// fixture's 240 runs on 12 lanes x 4 stages answer ~50 KB. The cut fields (the cross table, $ and model per lane row) doubled it
const MAX_KB = 80;
const LANES = Array.from({ length: 12 }, (_, i) => `lane-${i}`), STAGES = ['S1', 'S2', 'S3', '-'];
const iso = t => new Date(t).toISOString();
const sid = i => `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`;
/** a Claude transcript of TURNS assistant turns (each with its usage) and their tool results */
function transcript(i, t0) {
  const L = [];
  for (let k = 0; k < TURNS; k++) { const ts = iso(t0 + k * 20000);
    L.push(JSON.stringify({ type: 'user', timestamp: ts, sessionId: sid(i), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${k}`, content: 'x'.repeat(900) }] } }));
    L.push(JSON.stringify({ type: 'assistant', timestamp: ts, sessionId: sid(i), requestId: `rq-${i}-${k}`, effort: 'high', message: { model: 'claude-opus-5-5', id: `msg-${i}-${k}`, type: 'message', role: 'assistant',
      content: [{ type: 'text', text: 'y'.repeat(300) }], usage: { input_tokens: 3, cache_creation_input_tokens: 1500, cache_read_input_tokens: 30000 + k * 900, output_tokens: 250 } } })); }
  return L.join('\n') + '\n';
}
/** RUNS ended Claude runs over the last 6 days, appended to kestrel's runs log as record() writes them (its lock and fsync per event:
 *  seconds for this many), each with its transcript in the fixture's Claude projects dir */
function weekOfRuns(f) {
  const file = recordsFile(f.pa.state, 'run'), lines = fs.readFileSync(file, 'utf8').trim().split('\n'), dir = path.join(f.root, 'claude-projects', 'C--fx-week');
  let seq = Math.max(...lines.map(l => JSON.parse(l).seq)); const out = [], now = Date.now(); fs.mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= RUNS; i++) { const t = now - 6 * DAY + i * (6 * DAY / RUNS), id = `RUN-${100 + i}`, lane = LANES[i % LANES.length];
    out.push({ v: 1, seq: ++seq, ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane, stage: STAGES[i % STAGES.length], effort: i % 2 ? 'high' : 'xhigh', session_id: sid(i) } });
    out.push({ v: 1, seq: ++seq, ts: iso(t + TURNS * 20000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: i % 5 ? 'done' : 'stopped' } });
    fs.writeFileSync(path.join(dir, sid(i) + '.jsonl'), transcript(i, t)); }
  fs.appendFileSync(file, out.map(e => JSON.stringify(e)).join('\n') + '\n');
  return out.filter(e => e.ev === 'start').map(e => Date.parse(e.ts));
}
// the census of tests/dash-async-census.test.mjs, narrowed to the request: every sync fs call and every process start (sync or not) made
// inside a request's snapshot - the refresher's own snapshot (its children, its boot ask) is not the request
const SYNC = ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'readdirSync', 'openSync', 'readSync', 'fstatSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'renameSync', 'realpathSync'];
const STARTS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
function census() {
  const seen = [], orig = new Map(), inReq = () => { const s = snap.getStore(); return !!s && !s.refresher; };
  const spy = (mod, k) => { const fn = mod[k]; orig.set([mod, k], fn); mod[k] = function (...a) { if (inReq()) seen.push(`${k} ${String(a[0]).slice(-80)}`); return fn.apply(this, a); }; };
  for (const k of SYNC) spy(fs, k); for (const k of STARTS) spy(cp, k);
  syncBuiltinESMExports();   // the engine's named imports see the patched forms
  return { seen, undo: () => { for (const [[mod, k], fn] of orig) mod[k] = fn; syncBuiltinESMExports(); } };
}
async function timedGet(f, r) { const t = performance.now(), x = await f.get(r); return { ...x, ms: performance.now() - t }; }
const until = async (ok, ms) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await new Promise(r => setTimeout(r, 50)); } return true; };

test('the first /api/usage after a restart answers kept: under FIRST_MS, no start and no sync read in its request, under MAX_KB; a new run is never answered stale', async t => {
  // usage-week S1 (CI 48256110815): the week begins an hour before the oldest run (weekOfRuns: now - 6 d on), so every run lies in it at
  // any hour - budget0's Wednesday 08:00 reset left 1 run in it from the runner's Wednesday 08:00 to about Friday 08:00
  const f = await fixture({ budget: { reset: localReset(Date.now() - 6 * DAY - 3600e3) } });
  try {
    const starts = weekOfRuns(f);
    // the first dashboard's own boot ask lands first (once per project: it writes no advice cache after it), so the file the new one is
    // waited on below is the new one's - on a slow runner that ask landed during the account refresh below and the page asked early (CI 48068798763)
    const adv = path.join(f.pa.state, 'advice.json');
    assert.ok(await until(() => fs.existsSync(adv), 60000), 'the first dashboard\'s boot ask landed'); fs.rmSync(adv, { force: true });
    // usage-context S1b: an ended Claude run's $ is its session in the account cache, which a live home keeps on disk across restarts
    assert.ok((await f.app.accountRefresh()).ok);
    await f.restart();   // a new dashboard: a new usage worker, its memos empty
    // the boot ask (the refresher's, off the request) writes the advice cache when its figures land: then the page asks
    assert.ok(await until(() => fs.existsSync(adv), 60000), 'the refresher summed the week at boot');
    const c = census(); let a;
    try { a = await timedGet(f, '/api/usage?project=kestrel'); } finally { c.undo(); }
    assert.equal(a.status, 200, JSON.stringify(a.data).slice(0, 300));
    const p = a.data.parts[0], bytes = Buffer.byteLength(JSON.stringify(a.data));
    assert.equal(a.data.cached, true, 'the first page ask after the boot ask is answered kept');
    assert.ok(a.ms < FIRST_MS, `first ask after the restart: ${Math.round(a.ms)} ms (limit ${FIRST_MS})`);
    assert.deepEqual(c.seen, [], 'no process start and no sync fs call in the request');
    const inWeek = starts.filter(t => t >= Date.parse(p.since)).length, laneRuns = rows => rows.filter(x => x.lane.startsWith('lane-')).reduce((n, x) => n + x.runs, 0);
    assert.ok(inWeek === RUNS && laneRuns(p.rows) === inWeek && laneRuns(p.week.rows) === inWeek, `every run since the weekly reset: ${inWeek}`);
    assert.equal(p.week.top.length, 5);
    t.diagnostic(`first ask after the boot ask: ${Math.round(a.ms)} ms, ${Math.round(bytes / 1024)} KB, ${inWeek} runs in the week`);
    assert.ok(bytes < MAX_KB * 1024, `answer ${Math.round(bytes / 1024)} KB (limit ${MAX_KB})`);
    assert.ok(bytes < BUDGETS.routes['/api/usage'].kb * 1024, 'within its budgets.json row');
    // what the page does not show is not sent (each one checked against engine/dash/pages/spend.mjs)
    for (const k of ['cross', 'since', 'days']) assert.ok(!(k in p.week), `week.${k}`);
    // usage-context S7d: the key rows ride along (the Agent CLI view lists them), with only the fields it shows
    const ks = p.week.models.filter(m => m.key.effort);   // the fixture's own runs name no effort
    assert.deepEqual(ks.map(m => m.key.effort).sort(), ['high', 'xhigh'], 'one row per key: the week at high and at xhigh');
    assert.equal(ks.reduce((n, m) => n + m.runs, 0), inWeek, 'every week run in one key row');
    assert.deepEqual(Object.keys(p.week.models[0]).sort(), ['cli', 'ctx_mean', 'key', 'outcomes', 'pct', 'per_done', 'running', 'runs', 'turns', 'usd']);
    assert.deepEqual(Object.keys(p.week.models[0].key).sort(), ['effort', 'label', 'window']);
    assert.deepEqual(Object.keys(p.rows[0]).sort(), ['cache_create', 'cache_read', 'day', 'executor', 'family', 'input', 'lane', 'output', 'pct', 'running', 'runs', 'tokens']);
    assert.ok(!('cache' in a.data.account_refresh), 'no state path in the answer');
    // a run recorded after the answer: the next answer has it (an append folds a new object; a kept answer of the old fold is not served)
    const r = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'late-lane', stage: 'S9', session_id: sid(999) } });
    record(f.pa.state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    const b = await timedGet(f, '/api/usage?project=kestrel');
    assert.equal(b.data.cached, false, 'a new fold is summed, not answered from the kept one');
    assert.equal(b.data.parts[0].week.totals.runs, p.week.totals.runs + 1);
    assert.ok(b.data.parts[0].week.rows.some(x => x.lane === 'late-lane' && x.stage === 'S9'), 'the new run\'s lane and stage');
    assert.ok(b.ms < FIRST_MS * 2, `a sum on the warm worker: ${Math.round(b.ms)} ms`);
  } finally { await f.done(); }
});

// model-limits S3b: the Spend page's week starts at Claude Code's own reset (the fresh live reading's resets_at_utc), not the budget's
// guess of it; the live file is read on the route's async read (readA), so the request stays free of sync reads
test('/api/usage: a fresh live reading with resets_at_utc sets the week the page sums (since = that reset - 7 d); without one, the budget reset', async () => {
  const f = await fixture(), lf = path.join(f.root, 'live-usage.json'), L = Date.now() + DAY + 0.5 * 3600000;
  const since = async () => { await f.restart(); const a = await f.get('/api/usage?project=kestrel'); assert.equal(a.status, 200, JSON.stringify(a.data).slice(0, 300)); return a.data.parts[0].since; };
  try {
    const budget = await since();
    fs.writeFileSync(lf, JSON.stringify({ seven_day_pct: 40, resets_at_utc: iso(L), at_utc: iso(Date.now()) }));
    assert.equal(await since(), iso(L - 7 * DAY), 'Claude Code\'s week');
    assert.notEqual(budget, iso(L - 7 * DAY));
    fs.writeFileSync(lf, JSON.stringify({ seven_day_pct: 40, resets_at_utc: iso(L), at_utc: iso(Date.now() - 31 * 60000) }));
    assert.equal(await since(), budget, 'a stale reading: the budget reset');
  } finally { await f.done(); }
});
