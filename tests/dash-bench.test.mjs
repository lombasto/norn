// perf-decay D3 (RM-b-83, filed S13, DEC-b-182): decay is measured. The daily bench builds a seeded large fixture (byte-equal from one
// seed), times each budget route on a dashboard in its own process and appends a row per route to <meta>/local/dash-bench.jsonl; the
// watcher reads that file and opens `decay <route>` through event() when a route's median is 25 % over its own 7-day median (budgets.json
// `decay`, at least min_days of history) or over its budget. The bench's GETs land on its own temp copy, never on the live breach or
// timing files. The tick starts it once a day after 02:00 local, never while one runs, and not while this PC is busy with other work: a
// time taken beside that is neither judged nor history. A newer run that finds a route fine ends its breach at once.
// reads: engine/bin/dash-bench.mjs, engine/dash/speedwatch.mjs, engine/dash/routes/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { buildFixture, tickBench, benchFile, SIZES, BUSY_PCT } from '../engine/lib/dashbench.mjs';
import { noteCpu, cpuLogFile } from '../engine/lib/cpu.mjs';
import { speedwatch, decayOf, leadOf, BUDGETS } from '../engine/dash/speedwatch.mjs';
import { breachWords, openBreaches } from '../engine/lib/speedfix.mjs';
import { loadState, readEvents, recordsFile } from '../engine/lib/records.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), BENCH = path.join(REPO, 'engine', 'bin', 'dash-bench.mjs');
const walk = (d, out = [], rel = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const r = rel ? `${rel}/${e.name}` : e.name;
  if (e.isDirectory()) { out.push(r + '/'); walk(path.join(d, e.name), out, r); } else out.push(r); } return out; };
const DAY = 864e5, T0 = Date.parse('2026-12-07T02:30:00Z');
// a bench history: one run a day for `days` days before the latest, each route at `ms`, then the latest run at `last` for /api/lanes
const history = (days, ms, last) => { const rows = [], row = (t, route, m) => ({ at: new Date(t).toISOString(), run: new Date(t).toISOString(), kind: 'fixture', route, median_ms: m, kb: 5, starts: 0, log_reads: 0 });
  for (let d = days; d >= 1; d--) for (const r of ['/api/lanes', '/api/strip']) rows.push(row(T0 - d * DAY, r, r === '/api/strip' ? 20 : ms));
  rows.push(row(T0, '/api/lanes', last), row(T0, '/api/strip', 20)); return rows; };

test.after(() => cleanTmp());

test('row 1: two builds of the fixture from one seed are byte-equal; it holds the plan sizes and folds as Norn state', () => {
  const a = mkTmp('meta-bench-a-'), b = mkTmp('meta-bench-b-'), c = mkTmp('meta-bench-c-');
  buildFixture(a, { seed: 7 }); buildFixture(b, { seed: 7 }); buildFixture(c, { seed: 8 });
  const fa = walk(a), fb = walk(b);
  assert.deepEqual(fa, fb, 'the same files');
  for (const f of fa.filter(x => !x.endsWith('/'))) assert.ok(fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))), `${f} byte-equal`);
  assert.ok(fa.filter(x => !x.endsWith('/')).some(f => !fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(c, f)))), 'another seed is another fixture');
  const S = path.join(a, 'state', 'bench'), st = loadState(S), items = Object.values(st.items);
  assert.deepEqual(SIZES, { lanes: 300, runs: 2500, decisions: 1100, refs: 180, copy_mb: 6 });
  assert.equal(items.filter(i => i.kind === 'lane' && i.id.startsWith('L:a/')).length, 300, 'its own lanes (home b adds 20)');
  assert.equal(items.filter(i => i.kind === 'decision').length, 1100);
  assert.equal(new Set(readEvents(recordsFile(S, 'run')).map(e => e.id)).size, 2500);
  assert.equal(readEvents(recordsFile(S, 'deliverable')).length, 180);
  assert.ok(fs.statSync(path.join(S, 'homes', 'b', 'copy', 'runs.jsonl')).size >= 6 * 1048576, 'a 6 MB other-home copy');
  const own = [a, a.replace(/\\/g, '/'), a.replace(/\\/g, '\\\\')];   // its paths are ${norn}-relative: the same bytes in any folder
  assert.deepEqual(fa.filter(f => !f.endsWith('/') && own.some(x => fs.readFileSync(path.join(a, f), 'utf8').includes(x))), [], 'no file names its own folder');
});

test('row 2: against 7 days of history +30 % opens decay /api/lanes through the watcher, +20 % does not; under 4 days nothing is judged', async () => {
  const run = async rows => { const dir = mkTmp('meta-bench-w-'), file = path.join(dir, 'local', 'dash-speed.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(benchFile(dir), rows.map(r => JSON.stringify(r) + '\n').join(''));
    const sw = speedwatch({ file, evalMs: 0, clock: () => T0 + 60e3, tickClock: () => 0, cpuClock: () => 0 });
    try { await sw.ready; await sw.decay(); sw.evaluate({ count: 6000, p99: 1, max: 1, over: 0 }); return sw.breaches().filter(b => b.budget.startsWith('decay ')); } finally { await sw.stop(); } };
  const hit = await run(history(7, 100, 130));
  assert.deepEqual(hit.map(b => b.budget), ['decay /api/lanes']);
  assert.equal(hit[0].value, 130); assert.equal(hit[0].limit, 125); assert.match(hit[0].why, /25 % over its 7-day median 100 ms/);
  assert.deepEqual(await run(history(7, 100, 120)), [], '+20 % is no decay');
  assert.deepEqual(await run(history(3, 100, 200)), [], 'under 4 days of history: not judged');
  // crossing a budget opens it too: a count over its limit that the week was within; over all week is no decay (the live watcher's)
  const counted = history(7, 100, 100); counted.at(-1).log_reads = 2;
  assert.deepEqual((await run(counted)).map(b => [b.budget, b.why]), [['decay /api/strip', '/api/strip log_reads 2 over its budget 0 (its 7-day median 0 was within)']]);
  const always = history(7, 100, 100).map(x => ({ ...x, kb: 900 }));
  assert.deepEqual(await run(always), [], 'over its KB budget all week: no decay breach');
});

test('row 3: the bench writes its rows to dash-bench.jsonl and no row to the live dash-speed.jsonl or any dash-timing-<port>.jsonl', async () => {
  const meta = mkTmp('meta-bench-live-');
  const r = cp.spawnSync(process.execPath, [BENCH, '--meta', meta, '--scale', '0.05', '--seed', '3'], { encoding: 'utf8', windowsHide: true, timeout: 240e3 });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const local = path.join(meta, 'local'), rows = fs.readFileSync(benchFile(meta), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(rows.map(x => x.route).sort(), Object.keys(BUDGETS.routes).sort(), 'one row per budget route');
  for (const x of rows) { assert.equal(x.kind, 'fixture'); for (const k of ['median_ms', 'kb', 'cpu', 'starts', 'log_reads']) assert.ok(Number.isFinite(x[k]), `${x.route} ${k}`); }
  assert.deepEqual(fs.readdirSync(local).filter(f => f === 'dash-speed.jsonl' || /^dash-timing-\d+\.jsonl$/.test(f)), [], 'the bench\'s GETs judged nowhere live');
});

test('row 4: the tick starts the bench at most once a day after 02:00 local, never while one runs', () => {
  const meta = mkTmp('meta-bench-tick-'), p = { meta, root: meta }, starts = [], spawnFn = (exe, args) => { starts.push(args); return { pid: process.pid }; };
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(tickBench(p, null, { spawnFn, now: at(7, 2, 5) }), null, 'no dashboard on this install (a sandbox tick): no bench');
  fs.mkdirSync(path.join(meta, 'local'), { recursive: true }); fs.writeFileSync(path.join(meta, 'local', 'dash.json'), JSON.stringify({ pid: process.pid, port: 8737 }));
  assert.equal(tickBench(p, null, { spawnFn, now: at(7, 1, 50) }), null, 'before 02:00: not due');
  const cpu = (pct, t) => noteCpu(pct, 'dash', { file: cpuLogFile(meta), now: t });
  cpu(3, at(7, 1, 58)); cpu(90, at(7, 2, 4)); cpu(60, at(7, 2, 5));   // the sample of 01:58 is too old to count
  assert.equal(tickBench(p, null, { spawnFn, now: at(7, 2, 5) }), 'dash bench: waits for a quiet moment (CPU 75 %)');
  assert.ok(!starts.length && !fs.existsSync(path.join(meta, 'local', 'dash-bench.started')), 'no start and no mark: the next tick looks again');
  cpu(BUSY_PCT + 10, at(7, 2, 19)); cpu(BUSY_PCT - 10, at(7, 2, 20));
  assert.match(tickBench(p, null, { spawnFn, now: at(7, 2, 20) }), /dash bench: started pid/, 'as busy as BUSY_PCT and no more: it starts');
  assert.equal(starts.length, 1); assert.ok(starts[0].includes('--low') && starts[0].includes('--copy') && starts[0].includes(meta));
  assert.equal(tickBench(p, null, { spawnFn, now: at(7, 23, 0) }), null, 'once a day');
  assert.equal(tickBench(p, null, { spawnFn, now: at(8, 2, 5) }), null, 'the next day, while the last one runs (its pid alive): not a second');
  const dead = cp.spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
  fs.writeFileSync(path.join(meta, 'local', 'dash-bench.started'), JSON.stringify({ pid: dead, at: new Date(at(7, 2, 5)).toISOString() }));
  assert.match(tickBench(p, null, { spawnFn, now: at(8, 2, 5) }), /dash bench: started pid/, 'the next day, the last one ended: due');
  assert.equal(starts.length, 2);
});

test('row 5: budgets.json decay\'s pct and days judge the bench (its reader in engine code: tests/repo-greps.test.mjs)', () => {
  const rows = history(7, 100, 130), loose = { ...BUDGETS, decay: { ...BUDGETS.decay, pct: 50 } };
  assert.deepEqual(decayOf(rows).map(d => d.route), ['/api/lanes']);
  assert.deepEqual(decayOf(rows, { budgets: loose }), [], 'pct 50: +30 % is no decay');
  assert.deepEqual(decayOf(rows, { budgets: { ...BUDGETS, decay: { ...BUDGETS.decay, min_days: 8 } } }), [], 'min_days 8: 7 days are too few');
  assert.deepEqual(decayOf(rows, { time: false }), [], 'counts and KB only (GitHub\'s nightly): no time rule');
});

test('row 6: a time taken while this PC was busy with other work is neither judged nor history; its counts and KB are judged', () => {
  const on = (rows, pct) => rows.map(x => (x.run === new Date(T0).toISOString() ? { ...x, cpu: pct } : x)), rows = history(7, 100, 300);
  assert.deepEqual(decayOf(on(rows, BUSY_PCT + 1)), [], 'three times its median on a busy PC: no decay');
  assert.deepEqual(decayOf(on(rows, BUSY_PCT)).map(d => [d.route, d.value]), [['/api/lanes', 300]], 'the same on a PC that was not');
  const kb = on(rows, 100); kb.at(-2).kb = 50;
  assert.deepEqual(decayOf(kb).map(d => [d.route, d.value, d.unit]), [['/api/lanes', 50, 'KB']], 'a busy PC makes no answer larger');
  // four busy nights at 300 ms and three quiet ones at 100: with the busy ones as history 400 ms would be over their median
  const nights = history(7, 100, 400), busy = nights.map(x => (Date.parse(x.run) < T0 - 3 * DAY ? { ...x, cpu: 90, median_ms: 300 } : x));
  assert.deepEqual(decayOf(busy), [], 'three quiet nights are too few to judge a time by');
  const mixed = nights.map(x => { const d = (T0 - Date.parse(x.run)) / DAY; return d === 0 ? { ...x, median_ms: 150 } : d > 4 ? { ...x, cpu: 90, median_ms: 300 } : { ...x, median_ms: 90 + 10 * d }; });
  assert.deepEqual(decayOf(mixed).filter(d => d.route === '/api/lanes').map(d => d.limit), [143.8], '25 % over the median of the four quiet nights (115), not of all seven (130)');
  assert.deepEqual(decayOf(busy.map(({ cpu: _c, ...x }) => x)).map(d => d.route), ['/api/lanes'], 'a row from before the load was noted counts as quiet');
});

test('row 7: a newer run that judged a route and found nothing over ends its breach at once; one on a busy PC leaves it open', async () => {
  const dir = mkTmp('meta-bench-e-'), file = path.join(dir, 'local', 'dash-speed.jsonl'), H = 36e5; let now = T0 + 60e3;
  const add = rows => fs.appendFileSync(benchFile(dir), rows.map(r => JSON.stringify(r) + '\n').join(''));
  const run = (h, ms, cpu) => add(['/api/lanes', '/api/strip'].map(route => ({ run: new Date(T0 + h * H).toISOString(), kind: 'fixture', route, median_ms: route === '/api/strip' ? 20 : ms, kb: 5, cpu, starts: 0, log_reads: 0 })));
  fs.mkdirSync(path.dirname(file), { recursive: true }); add(history(7, 100, 130));
  const sw = speedwatch({ file, evalMs: 0, clock: () => now, tickClock: () => 0, cpuClock: () => 0 });
  const open = async () => { await sw.decay(); return sw.breaches().filter(b => b.budget.startsWith('decay ')).map(b => b.budget); };
  try {
    await sw.ready; assert.deepEqual(await open(), ['decay /api/lanes']);
    now += H; run(1, 100, 90); assert.deepEqual(await open(), ['decay /api/lanes'], 'fine on a busy PC: its time was not judged');
    now += H; run(2, 100, 4); assert.deepEqual(await open(), [], 'fine on a quiet one: over two hours after it opened, not a day');
    now += H; run(3, 100, 4); assert.deepEqual(await open(), []); await sw.flushed();
    assert.deepEqual(fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(r => [r.ev, r.budget]), [['open', 'decay /api/lanes'], ['clear', 'decay /api/lanes']], 'one open and one clear row');
  } finally { await sw.stop(); }
});

// live: the header read "slow: deliverables 15 ms (budget 12 ms)" and the Inbox "15.1 ms now (budget 12.1 ms)": last night's time on the bench's sample, 25 % over the
// route's own week, by day and with a budget of 100 ms
test('row 8: a route the bench found slower is not "slow" now; the Inbox and the digest say what the bench measured, when, and against what', async () => {
  const dir = mkTmp('meta-bench-w-'), file = path.join(dir, 'local', 'dash-speed.jsonl'), odd = history(4, 9.1, 13.6).map((x, i) => (i % 4 === 0 && x.route === '/api/lanes' && x.median_ms === 9.1 ? { ...x, median_ms: 9.2 } : x));
  const says = 'daily bench: /api/lanes median 13.6 ms, more than 25 % over its 7-day median 9.15 ms', ran = new Date(T0).toISOString(), watch = () => speedwatch({ file, evalMs: 0, clock: () => T0 + 6 * 36e5, tickClock: () => 0, cpuClock: () => 0 });
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(benchFile(dir), odd.map(r => JSON.stringify(r) + '\n').join(''));
  for (const at of ['found', 'read back after a restart']) {
    const sw = watch();
    try { await sw.ready; if (at === 'found') await sw.decay(); sw.evaluate({ count: 6000, p99: 1, max: 1, over: 0 }); assert.deepEqual([sw.strip().state, breachWords(leadOf(sw.breaches())), leadOf(sw.breaches()).run], ['ok', says, ran], at); } finally { await sw.stop(); }
    assert.deepEqual(openBreaches(file).map(b => [breachWords(b), b.measured_at]), [[says, ran]], `the digest, ${at}`);
  }
  // a later bench's row carries its own words: the log keeps the first one's `open` row
  fs.appendFileSync(file, JSON.stringify({ ev: 'still', at: ran, budget: 'decay /api/lanes', route: '/api/lanes', value: 20, limit: 11.5, unit: 'ms', why: '/api/lanes median 20 ms, more than 25 % over its 7-day median 9.15 ms', run: ran, worst: 20 }) + '\n');
  assert.equal(breachWords(openBreaches(file)[0]), 'daily bench: /api/lanes median 20 ms, more than 25 % over its 7-day median 9.15 ms');
});
