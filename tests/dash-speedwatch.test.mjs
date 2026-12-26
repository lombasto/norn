// dash-speed S2 (PLAN.md section 4): the proof the watcher judges a slow loop. The test drives the evaluation clock (o.speedEvalMs 0,
// o.speedClock) and feeds each evaluation the loop minute of the block it plants (evaluate(feed)): a 300 ms block is a loop breach at
// the next evaluation: in <meta>/local/dash-speed.jsonl (open), /api/strip's speed, the Inbox row and GET /api/speed. A 90 ms block is
// not. Then 24 h under budget clears it, and a restarted dashboard reads an open breach back from the file. Open breaches are one Inbox
// row the page draws (the badge once counted 19 rows the page never showed). The ticker's count of a stall it plants is the loop_over test's
// (no test here judges the runner's real loop: dash-latency's stall rows do).
// perf-decay D1 (RM-b-83): a stall counts only if the process used CPU over it (both clocks planted: tickClock, cpuClock), a stall names
// the refresher step in flight, a breach clears after 24 h of judged windows under, and an open row says its value now and its worst.
// perf-decay D5: a tab switch's click-to-paint is judged per tab (`paint <tab>`), posted outside the serial queue, kept in memory only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import dc from 'node:diagnostics_channel';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { speedwatch, countsOf, cmdOf, leadOf, BUDGETS } from '../engine/dash/speedwatch.mjs';
import { causeOf, breachWords, foldSpeed } from '../engine/lib/speedfix.mjs';
import { snap, newSnap, readTextA, key } from '../engine/lib/fsnap.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { needsYou } from '../engine/dash/terms.mjs';
import { insViewFile } from '../engine/lib/ctxitems.mjs';

const MIN = 60000;
const loopBreach = vs => vs.filter(v => v.over && v.budget.startsWith('loop_'));

test('a 300 ms loop block is a breach at the next evaluation, a 90 ms one is not; 24 h under budget clears it', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const f = await fixture({ dash: { speedEvalMs: 0, speedClock: () => t } });
  const file = path.join(f.root, 'local', 'dash-speed.jsonl'), rows = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  try {
    // a real block judged the loaded runner's own stalls too (CI 47563610500, Windows: a 90 ms block's window read max 284 ms and 4
    // stalls over loop_over_ms, at least 3 of them not the block): the test feeds the block it plants, one late tick of its size
    const sw = f.app.speed, block = ms => ({ count: 0, p99: 0, max: ms, over: ms > BUDGETS.process.loop_over_ms ? 1 : 0 });
    sw.evaluate(block(0)); await sw.flushed(); const n0 = rows().length, mine = () => rows().slice(n0);   // the rows after n0 are this test's
    t += MIN;
    assert.deepEqual(loopBreach(sw.evaluate(block(90))), [], '90 ms: no loop breach');
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'ok');

    t += MIN;
    const b = loopBreach(sw.evaluate(block(300)));
    assert.deepEqual(b.map(v => [v.budget, v.value]), [['loop_max_ms', 300]], JSON.stringify(b));
    const sp = (await f.get('/api/strip?project=kestrel')).data.speed;
    assert.deepEqual([sp.state, sp.worst.budget, sp.worst.limit, sp.worst.since], ['slow', 'loop_max_ms', 250, new Date(t).toISOString()]);
    const row = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.type === 'speed');
    assert.ok(row && row.budget === 'loop_max_ms' && row.limit === 250 && row.since === sp.worst.since, JSON.stringify(row));
    const v = (await f.get('/api/speed')).data;
    assert.ok(v.budgets.some(x => x.budget === 'loop_max_ms' && x.over) && v.budgets.some(x => x.budget === '/api/lanes p95_ms'), 'every budget listed with its value');
    await sw.flushed();
    assert.deepEqual(mine().map(r => [r.ev, r.budget]), [['open', 'loop_max_ms']]);

    // clear after 24 h of judged windows under budget (perf-decay D1: not 24 h of no value): the first window without the block starts the 24 h
    t += 16 * MIN; sw.evaluate(block(0)); t += 24 * 60 * MIN; sw.evaluate(block(0)); await sw.flushed();
    assert.deepEqual(mine().map(r => r.ev).filter(e => e !== 'still'), ['open', 'clear']);
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'ok');
  } finally { await f.done(); }
});

// CI 47351483105 (Windows, loaded): the 300 ms block and one stall of the runner's own were loop_over 4 (limit 3). The count was an
// estimate off the minute histogram's percentile ladder (its steps halve: 2 stalls in a few dozen ticks read as 4); a stall is one late
// tick, counted once, the way a stall row is one. The ticker reads the test's clock (o.tickClock): a real block counted the loaded
// runner's own stalls too (PR #552, Windows: 300 + 150 ms read 6, not 2; idle once 3: RUN-b-1897), so the test plants each stall as
// the clock's jump and waits one real tick (10 ms) for the ticker to read it; nothing else moves that clock. Each stall used its
// time in CPU (cpuClock): an own block (perf-decay D1), not a starved one
test('loop_over counts each stall once: a 300 ms block and one 150 ms stall are 2, not over loop_over_n; 3 more are', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z'), pt = 0, cpu = 0;
  const sw = speedwatch({ file: null, evalMs: 0, clock: () => t, tickClock: () => pt, cpuClock: () => cpu }), sleep = ms => new Promise(r => setTimeout(r, ms));
  const over = () => sw.evaluate().find(v => v.budget === 'loop_over');
  // a tick ms + 10 after the last one is ms late; the 20 ms sleep's timer is due after the 10 ms ticker's next run, so that run reads it
  const planted = async ms => { pt += ms + 10; cpu += ms; await sleep(20); t += MIN; return over(); };
  try {
    over(); await planted(300);   // the first: the start's minute, judged by no loop budget
    { const v = await planted(150); assert.deepEqual([v.value, v.over], [2, false], JSON.stringify(v)); }
    for (const ms of [150, 150]) await planted(ms);
    { const v = await planted(150); assert.deepEqual([v.value, v.over], [5, true], JSON.stringify(v)); }
  } finally { await sw.stop(); }
});

// the start loads every module and folds every log: 0.7 to 1.2 s in a few blocks, once. After each update of Norn the header read "slow: loop max ms" for 15 minutes and
// "loop over" for 3 hours, with nothing slow since
test('the minute of the start is judged by no loop budget; the same blocks a minute later are', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z'), pt = 0, cpu = 0;
  const sw = speedwatch({ file: null, evalMs: 0, clock: () => t, tickClock: () => pt, cpuClock: () => cpu }), sleep = ms => new Promise(r => setTimeout(r, ms));
  const minute = async (n, ms) => { for (let i = 0; i < n; i++) { pt += ms + 10; cpu += ms; await sleep(20); } t += MIN; const vs = sw.evaluate(); return ['loop_max_ms', 'loop_over'].map(k => vs.find(v => v.budget === k)).map(v => [v.value, v.over]); };
  try {
    assert.deepEqual(await minute(5, 662), [[null, false], [null, false]]); assert.equal(sw.strip().state, 'ok');
    assert.deepEqual(await minute(1, 120), [[120, false], [1, false]], 'nor does it count later');
    assert.deepEqual(await minute(5, 662), [[662, true], [6, true]]); assert.equal(sw.strip().state, 'slow');
  } finally { await sw.stop(); }
});

// perf-decay D1 row 1 (RM-b-83): a stall is Norn's own only if the process used CPU over it; a late tick with none was the machine's
// other work starving it (92 % of the 64 h always-on alert's stalls named no request). Both clocks planted: the ticker's lateness
// (tickClock) and the process CPU (cpuClock), so a loaded runner's own stalls are not judged
test('a 300 ms late tick with CPU used opens loop_max_ms; the same lateness with no CPU used opens nothing and is 1 starved', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z'), pt = 0, cpu = 0;
  const sw = speedwatch({ file: null, evalMs: 0, clock: () => t, tickClock: () => pt, cpuClock: () => cpu }), sleep = ms => new Promise(r => setTimeout(r, ms));
  try {
    sw.evaluate(); pt += 310; await sleep(20); t += MIN;
    assert.deepEqual(loopBreach(sw.evaluate()), [], 'starved: no loop breach');
    assert.deepEqual([sw.view().starved.n, sw.breaches().length], [1, 0]);
    pt += 310; cpu += 300; await sleep(20); t += MIN;
    assert.deepEqual(loopBreach(sw.evaluate()).map(v => [v.budget, v.value]), [['loop_max_ms', 300]]);
    assert.equal(sw.view().starved.n, 1, 'the own block is not starved');
  } finally { await sw.stop(); }
});

// row 2: a stall row names the refresher's step in flight, not only the requests (the refresher's children were never named). The
// deliverables step's spawn (sync, in the step) is held 400 ms while no request runs
test('a stall while the refresher\'s deliverables step runs and no request is in flight names that step in its row', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0, deliverablesTtlMs: 100, refreshMs: 50 } }), sleep = ms => new Promise(r => setTimeout(r, ms));
  let armed = true;
  // the stack read 50 frames deep: the spawn sits 9+ frames under refreshDlv (kid's project gate, projgate.mjs, adds two), past V8's default 10
  const deep = () => { const n = Error.stackTraceLimit; Error.stackTraceLimit = 50; try { return new Error().stack; } finally { Error.stackTraceLimit = n; } };
  const on = () => { if (!armed || !deep().includes('refreshDlv')) return; armed = false; const t0 = performance.now(); while (performance.now() - t0 < 400) { /* the planted block */ } };
  dc.subscribe('child_process', on);
  try {
    for (let i = 0; armed && i < 750; i++) await sleep(20);
    assert.equal(armed, false, 'the refresher ran its deliverables step');
    await sleep(50); f.app.speed.check();
    const st = (await f.get('/api/timing')).data.stalls;
    assert.ok(st.some(s => s.ms >= 350 && s.steps.includes('deliverables kestrel') && !s.requests.length), JSON.stringify(st));
  } finally { dc.unsubscribe('child_process', on); await f.done(); }
});

// dash-process P2 (RM-b-82) row 1: the request ring (timing.recent, the last 50) kept each request's snapshot, so every file text the
// request read stayed held after its answer (41 MB on the live process, NOTES.md P1). Records reads the project's progress.md, padded to 1 MB
test('after 60 GETs of a route that reads a 1 MB file, no finished entry of timing.recent holds a snapshot', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), prog = path.join(f.pa.root, 'progress.md');
  fs.appendFileSync(prog, ('x'.repeat(1023) + '\n').repeat(1024));
  let first = null; const rec = f.app.timing.recent, push = rec.push.bind(rec); rec.push = r => { first ??= r.snap; return push(r); };
  try {
    for (let i = 0; i < 60; i++) assert.equal((await f.get('/api/records?project=kestrel')).status, 200);
    assert.ok([...first.files.values()].some(v => (v?.length ?? 0) > 1e6), 'the route read the 1 MB file into its snapshot');
    const done = rec.filter(r => r.t1 !== null);
    assert.ok(done.length >= 49, `${done.length} finished`);
    assert.deepEqual(done.filter(r => r.snap).map(r => r.url), [], 'no finished entry holds its snapshot');
  } finally { await f.done(); }
});

// row 2: the stall rule reads the main thread's CPU. The process's counts the worker threads (the instruction scan, the usage worker):
// a late tick while one ran read as our own block. Both counters planted (no cpuClock: the watcher's own reading is what is tested)
test('a 300 ms late tick with 10 ms of main-thread CPU and 400 ms of process CPU is starved', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z'), pt = 0, thread = 0, all = 0;
  const p0 = process.cpuUsage, t0 = process.threadCpuUsage, sleep = ms => new Promise(r => setTimeout(r, ms));
  process.cpuUsage = () => ({ user: all * 1000, system: 0 }); process.threadCpuUsage = () => ({ user: thread * 1000, system: 0 });
  const rows = [], sw = speedwatch({ file: null, evalMs: 0, clock: () => t, tickClock: () => pt, onStall: r => rows.push(r) });
  try {
    sw.evaluate(); pt += 310; thread += 10; all += 400; await sleep(20); sw.check(); t += MIN;
    assert.deepEqual(rows.map(r => [r.ms, r.cpu_ms, r.starved]), [[300, 10, true]]);
    assert.deepEqual([loopBreach(sw.evaluate()), sw.view().starved.n], [[], 1]);
  } finally { process.cpuUsage = p0; process.threadCpuUsage = t0; await sw.stop(); }
});

// row 3: a stall row names a step in `steps` only when its own sync part ran in the window; a step awaiting its promise through the
// block is `waiting`, and a loop breach's cause (speedfix causeOf) does not name it
test('a step waiting on a promise through a planted block is not in steps, a step that blocks is', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z'), pt = 0, cpu = 0, release;
  const rows = [], sw = speedwatch({ file: null, evalMs: 0, clock: () => t, tickClock: () => pt, cpuClock: () => cpu, onStall: r => rows.push(r) }), sleep = ms => new Promise(r => setTimeout(r, ms));
  try {
    sw.evaluate(); const waits = sw.step('waits', () => new Promise(r => { release = r; }));
    sw.step('blocks', () => { const a = performance.now(); while (performance.now() - a < 300) { /* the planted block */ } });
    pt += 310; cpu += 300; await sleep(20); sw.check(); release(); await waits; t += MIN;
    assert.deepEqual(rows.map(r => [r.steps, r.waiting]), [[['blocks'], ['waits']]], JSON.stringify(rows));
    const b = loopBreach(sw.evaluate())[0]; assert.ok(b, 'the own block opens a loop breach');
    assert.deepEqual(causeOf({ budget: b.budget, route: null }, sw.causes()).cause.steps, ['blocks']);
  } finally { await sw.stop(); }
});

// no budget judges the minute of the start, yet its block stood as the cause of a breach open since before the restart, and a fix run was queued on it
test('a block in the minute of the start is in the stall log and is no cause of an open breach; the same block a minute later is', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z'), pt = 0, cpu = 0;
  const rows = [], sw = speedwatch({ file: null, evalMs: 0, clock: () => t, tickClock: () => pt, cpuClock: () => cpu, onStall: r => rows.push(r.steps) });
  const block = async () => { sw.step('blocks', () => { const a = performance.now(); while (performance.now() - a < 300) { /* the planted block */ } }); pt += 310; cpu += 300; await new Promise(r => setTimeout(r, 20)); sw.check(); };
  const cause = () => causeOf({ budget: 'loop_max_ms', route: null }, sw.causes()).cause?.steps ?? null;
  try {
    await block(); t += MIN; sw.evaluate(); assert.deepEqual([rows, cause()], [[['blocks']], null]);
    await block(); assert.deepEqual([rows, cause()], [[['blocks'], ['blocks']], ['blocks']]);
  } finally { await sw.stop(); }
});

// row 3: a breach clears after 24 h of windows that judged it under, not 24 h of no value: a KB budget nobody asks is not under
test('a KB breach whose route gets no answer for 25 h is still open; 24 h of judged windows under clear it', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const sw = speedwatch({ file: null, evalMs: 0, clock: () => t }), quiet = { count: 0, p99: 0, max: 0, over: 0 };
  const ask = kb => sw.answer('/api/lanes', { ms: 5, bytes: kb * 1024, starts: 0, log_reads: 0 }), open = () => sw.breaches().some(b => b.budget === '/api/lanes kb');
  try {
    ask(300); sw.evaluate(quiet); assert.ok(open(), 'over its 200 KB: open');
    for (let h = 0; h < 25; h++) { t += 60 * MIN; sw.evaluate(quiet); }
    assert.ok(open(), 'no answer for 25 h: still open');
    ask(10); sw.evaluate(quiet); t += 12 * 60 * MIN; ask(10); sw.evaluate(quiet);
    assert.ok(open(), '12 h of judged windows under: still open');
    t += 12 * 60 * MIN; ask(10); sw.evaluate(quiet);
    assert.ok(!open(), '24 h of judged windows under: cleared');
  } finally { await sw.stop(); }
});

// row 4: an open row shows its value now beside its worst (the Inbox said 494 MB while the process held 165 MB). Memory is planted
// (o.speedMemory), the loop fed quiet, so the one breach is the memory's
test('memory over, then under: the open row and the Inbox line say the value now and the worst', async () => {
  let rss = 500;
  const f = await fixture({ dash: { speedEvalMs: 0, speedMemory: () => ({ rss: rss * 1048576, heapUsed: 0 }) } }), quiet = { count: 0, p99: 0, max: 0, over: 0 };
  try {
    const sw = f.app.speed;
    for (const mb of [500, 500, 500, 520, 160]) { rss = mb; sw.evaluate(quiet); }   // open at the third sample over (rss_samples)
    const b = sw.breaches().find(x => x.budget === 'rss_mb');
    assert.deepEqual([b?.value, b?.worst, b?.limit], [160, 520, 400], JSON.stringify(sw.breaches()));
    const row = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.type === 'speed');
    assert.ok(row && [row.title, ...row.others].some(x => x.startsWith('The dashboard rss_mb 160 MB now, worst 520 MB (budget 400 MB)')), JSON.stringify(row));
  } finally { await f.done(); }
});

// slow-now S1: the restart reads the breach back open (its Inbox row stays), but not over now: the header says "slow:" again only when
// a judged window is over
test('a restarted dashboard reads its open breach back from dash-speed.jsonl; it is not over now until a judged window says so', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    const at = new Date().toISOString();
    fs.writeFileSync(path.join(f.root, 'local', 'dash-speed.jsonl'), JSON.stringify({ ev: 'open', at, budget: '/api/lanes p95_ms', route: '/api/lanes', value: 2300, limit: 200, unit: 'ms', since: at }) + '\n');
    await f.restart();
    const sp = (await f.get('/api/strip?project=kestrel')).data.speed;
    assert.deepEqual(sp, { state: 'ok', worst: null }, 'nothing over now: no worst (slow-now S2)');
    const row = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.type === 'speed');
    assert.equal(row?.title, '/api/lanes p95_ms 2300 ms when last measured (budget 200 ms)', JSON.stringify(row));
    assert.deepEqual([row.value, row.worst, row.limit, row.since], [2300, 2300, 200, at], 'the Inbox row still leads with the open breach');
    const sw = f.app.speed; for (let i = 0; i <= BUDGETS.alert.min_answers; i++) sw.answer('/api/lanes', { ms: 900, bytes: 100, starts: 0, log_reads: 0 });
    sw.evaluate({ count: 0, p99: 0, max: 0, over: 0 });
    const s2 = (await f.get('/api/strip?project=kestrel')).data.speed;
    assert.deepEqual([s2.state, s2.worst.budget, s2.worst.value, s2.worst.worst], ['slow', '/api/lanes p95_ms', 900, 2300], 'a judged window over: slow again');
  } finally { await f.done(); }
});

test('a restart ends the breach of a route that has no budget row any more; the bench\'s and the parity check\'s stay open', async () => {
  const file = path.join(mkTmp('speed-gone-'), 'dash-speed.jsonl'), at = '2026-12-01T10:00:00.000Z', row = (budget, route) => JSON.stringify({ ev: 'open', at, budget, route, value: 300, limit: 100, unit: 'ms', since: at });
  fs.writeFileSync(file, [row('/api/gone p95_ms', '/api/gone'), row('/api/lanes p95_ms', '/api/lanes'), row('decay /api/gone', '/api/gone'), row('parity', null)].join('\n') + '\n');
  const sw = speedwatch({ file, evalMs: 0 });
  try {
    await sw.ready; await sw.flushed();
    assert.deepEqual(sw.breaches().map(b => b.budget), ['/api/lanes p95_ms', 'decay /api/gone', 'parity']);
    assert.deepEqual([...foldSpeed(fs.readFileSync(file, 'utf8')).open.keys()], ['/api/lanes p95_ms', 'decay /api/gone', 'parity'], 'the file says so too: the check-in\'s digest reads it');
  } finally { await sw.stop(); cleanTmp(); }
});

// S5 round 3: a breach that is no budget row (the store's parity): event() opens it and appends it, a second event keeps it open,
// evaluate() clears it after clear_h with no new event; a restart reads it back open
test('event() opens a non-budget breach in dash-speed.jsonl; it clears after clear_h with no new event', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const dir = mkTmp('speed-event-'), file = path.join(dir, 'dash-speed.jsonl'), rows = () => fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const sw = speedwatch({ file, evalMs: 0, clock: () => t });
  try {
    await sw.ready;
    sw.event('parity', { value: 1, limit: 0, unit: 'n', project: 'kestrel' }); await sw.flushed();
    assert.deepEqual(rows().map(r => [r.ev, r.budget, r.project]), [['open', 'parity', 'kestrel']]);
    assert.deepEqual(sw.view().open.map(b => [b.budget, b.value, b.limit, b.since]), [['parity', 1, 0, new Date(t).toISOString()]]);
    const sw2 = speedwatch({ file, evalMs: 0, clock: () => t }); await sw2.ready;
    assert.deepEqual(sw2.breaches().map(b => b.budget), ['parity'], 'a restart reads it back open');
    assert.equal(sw2.breaches()[0].over_now, true, 'an event breach has no window: open is over now'); await sw2.stop();
    t += 20 * 60 * MIN; sw.event('parity', { value: 1, limit: 0, unit: 'n', project: 'kestrel' }); sw.evaluate();
    t += 20 * 60 * MIN; sw.evaluate(); await sw.flushed();
    assert.deepEqual(sw.breaches().map(b => b.budget), ['parity'], 'a new event keeps it open past 24 h from its open');
    assert.equal(rows().filter(r => r.ev === 'clear').length, 0);
    t += 5 * 60 * MIN; sw.evaluate(); await sw.flushed();
    assert.deepEqual(sw.breaches(), [], 'cleared 24 h after its last event');
    assert.deepEqual(rows().map(r => r.ev).filter(e => e !== 'still'), ['open', 'clear']);
  } finally { await sw.stop(); cleanTmp(); }
});

// S13: the census names what the counts count. A request (its snapshot) that starts a process, reads one log on fs.promises and one
// sync, and reads another file sync: /api/speed's census lists the command, both log paths (the sync one marked) and the sync file,
// each with its number of times over the judged answers (a path's first answer is the warm-up: not listed, as it is not counted)
test('the census names each start (its command) and each log read (its path, a sync read marked), top 10 per route', async () => {
  const dir = mkTmp('speed-census-'), log = path.join(dir, 'records.jsonl'), log2 = path.join(dir, 'mail.jsonl'), cfg = path.join(dir, 'home.json');
  for (const f of [log, log2, cfg]) fs.writeFileSync(f, '{}\n');
  const sw = speedwatch({ file: null, evalMs: 0 });
  try {
    const ask = () => snap.run(newSnap(), async () => {
      await new Promise(ok => cp.spawn(process.execPath, ['-e', '0'], { windowsHide: true }).on('exit', ok));
      await readTextA(log); fs.readFileSync(log2, 'utf8'); fs.readFileSync(cfg, 'utf8');
      const c = countsOf(snap.getStore());
      sw.answer('/api/strip', { ms: 1, bytes: 10, ...c });
      return c;
    });
    await ask();   // the warm-up
    const c = await ask(); await ask();
    assert.deepEqual([c.starts, c.log_reads], [1, 2], 'a sync read of a log is a log read');
    const v = sw.view(), k = v.census['/api/strip'], exe = path.basename(process.execPath).replace(/\.exe$/i, '');
    assert.deepEqual(k, { answers: 2, starts: [{ cmd: `${exe} -e`, n: 2 }], log_reads: [{ path: key(log), n: 2 }, { path: 'sync ' + log2, n: 2 }], sync_reads: [{ path: cfg, n: 2 }] });
    assert.deepEqual(v.budgets.filter(b => b.route === '/api/strip' && /starts|log_reads/.test(b.budget)).map(b => b.value), [1, 2]);
    fs.readFileSync(cfg, 'utf8');   // outside a request: not kept
    assert.equal(cmdOf({ spawnfile: 'C:\\Program Files\\Git\\cmd\\git.exe', spawnargs: ['git', '-C', 'C:\\repo', 'rev-parse', 'HEAD'] }), 'git rev-parse');
    // a node script: its name and first argument (ci-suite.mjs, not the CLI entry: naming that makes this a CLI-starting test to reads-headers)
    assert.equal(cmdOf({ spawnfile: '/usr/bin/node', spawnargs: ['node', '/r/engine/bin/ci-suite.mjs', '--changed', '--json'] }), 'node ci-suite.mjs --changed');
  } finally { await sw.stop(); cleanTmp(); }
});

test('GET /api/speed carries the census: a budget route with no start and no log read has no entry', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    for (let i = 0; i < 2; i++) assert.equal((await f.get('/api/strip?project=kestrel')).status, 200);
    assert.deepEqual((await f.get('/api/speed')).data.census, {});
  } finally { await f.done(); }
});

// perf-decay D2: with no speed-fix lane at work the row asks (queue one or waive): ONE need in the badge, however many budgets are over
test('two open breaches are ONE Inbox row (the worst, the other folded in it), one need in the count, and the inbox panel draws it', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    const at = new Date().toISOString(), row = (budget, route, value, limit) => JSON.stringify({ ev: 'open', at, budget, route, value, limit, unit: 'ms', since: at });
    fs.writeFileSync(path.join(f.root, 'local', 'dash-speed.jsonl'), row('/api/lanes p95_ms', '/api/lanes', 2300, 200) + '\n' + row('/api/strip max_ms', '/api/strip', 1500, 1000) + '\n');
    await f.restart();
    const items = (await f.get('/api/inbox?project=kestrel')).data.items.filter(i => i.type === 'speed');
    assert.equal(items.length, 1, JSON.stringify(items));
    assert.deepEqual([items[0].title, items[0].since, items[0].more], ['/api/lanes p95_ms 2300 ms when last measured (budget 200 ms)', at, ' and 1 more, not over now']);   // after a restart nothing is measured yet
    assert.deepEqual(items[0].others, [{ words: '/api/strip max_ms 1500 ms when last measured (budget 1000 ms)', measured_at: null }]);
    const ib = (await f.get('/api/inbox?project=kestrel')).data;
    assert.equal(ib.needs_you, needsYou(ib.items.filter(i => i.type !== 'speed')) + 1, 'the speed row is one need, not one per budget');
    assert.equal(needsYou(items), 1);
    const html = inboxPanel('needs', { items }, { now: Date.now() });
    assert.match(html, /id="inbox-speed"/); assert.match(html, /\/api\/strip max_ms 1500 ms/); assert.doesNotMatch(html, /Nothing needs you/);
    // the title counts what is over now apart from what only was; what the daily bench found is of its night, never of now
    const title = async more => { fs.appendFileSync(path.join(f.root, 'local', 'dash-speed.jsonl'), more.join('\n') + '\n'); await f.restart(); const i = (await f.get('/api/inbox?project=kestrel')).data.items.find(x => x.type === 'speed'); return i.title + i.more; };
    const bench = (route, value, limit, median) => JSON.stringify({ ...JSON.parse(row(`decay ${route}`, route, value, limit)), why: `${route} median ${value} ms, more than 25 % over its 7-day median ${median} ms`, run: at });
    assert.match(await title([bench('/api/home', 300, 100, 80), bench('/api/usage', 40, 20, 16)]), /^\/api\/lanes p95_ms 2300 ms when last measured .* and 3 more, not over now$/);
    assert.match(await title([row('parity', null, 1, 0), row('parity 2', null, 1, 0)]), /^The dashboard.* now .* and 5 more, 1 of them over now$/);
    const clear = b => JSON.stringify({ ev: 'clear', at, budget: b });
    assert.equal(await title([clear('/api/lanes p95_ms'), clear('/api/strip max_ms'), clear('parity'), clear('parity 2')]), 'daily bench: /api/home median 300 ms, more than 25 % over its 7-day median 80 ms and 1 more, not over now');
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'ok', 'no "slow:" in the header');
  } finally { await f.done(); }
});

// context-breakdown S7 (PLAN 5): the Context flags are ONE information row per project, from the view the dashboard keeps (no scan, no
// transcript on the Inbox's path): the worst flag in the title (a drop a run needed first), the others folded, a link to the tab; it asks
// nothing, so the badge does not move
test('the Context flags are ONE Inbox information row per project (the worst in the title, the rest folded), not counted in the badge', async () => {
  const f = await fixture({ dash: { insTtlMs: 1e9 } });
  try {
    const before = (await f.get('/api/inbox?project=kestrel')).data;
    assert.ok(!before.items.some(i => i.type === 'context'), 'no view kept: no row');
    const flags = { worker: [{ kind: 'never', key: 'worker', never_tokens: 25200, words: 'workers load 25.2k tokens per run that 126 runs never called (59 % of turn 1), about $29 a week at API list prices' }],
      checkin: [{ kind: 'dropped', key: 'checkin', what: 'tool', name: 'WebFetch', words: 'checkin runs called tool WebFetch that was not loaded (2 runs, 3 calls)' },
        { kind: 'above', key: 'checkin', name: 'C:/w/repo/CLAUDE.md', words: 'checkin sessions load C:/w/repo/CLAUDE.md from a folder above the one they run in (1.2k tokens)' }] };
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ at: new Date().toISOString(), hash: 'h1', paras: [], ages: [], v: { project: 'kestrel', rows: [], hints: [], suggest: [], findings: [], rules: null, measured: { roles: [], parts: {}, items: {}, flags } } }));
    assert.equal((await f.get('/api/instructions?project=kestrel')).status, 200);
    const ib = (await f.get('/api/inbox?project=kestrel')).data, rows = ib.items.filter(i => i.type === 'context');
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.equal(rows[0].title, 'kestrel: checkin runs called tool WebFetch that was not loaded (2 runs, 3 calls)', 'the worst first: a drop a run needed');
    assert.deepEqual(rows[0].others, [flags.checkin[1].words, flags.worker[0].words]);
    assert.equal(ib.needs_you, before.needs_you, 'the row asks nothing: the badge does not move'); assert.equal(needsYou(rows), 0);
    assert.ok(Buffer.byteLength(JSON.stringify(rows)) < 1024, 'under 1 KB');
    const html = inboxPanel('needs', { items: rows }, { now: Date.now() });
    assert.match(html, /id="inbox-context-kestrel"/); assert.match(html, /data-go="context">(<svg[^>]*>.*?<\/svg>)?Open Context<\/button>/); assert.match(html, /<summary class="omore">(<svg[^>]*>.*?<\/svg>)*the other 2<\/summary>/);
  } finally { await f.done(); }
});

// perf-decay D5 row 2 (RM-b-83): what the owner feels is judged. A tab switch's click-to-paint (the page's POST /api/speed/paint) goes
// into a ring per tab; `paint <tab>` opens when the window's p95 is over budgets.json paint.p95_ms with at least paint.min_n switches
test('5 paints of 1.5 s on one tab open `paint lanes`; 5 of 0.5 s do not, nor 4 of 1.5 s', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const sw = speedwatch({ file: null, evalMs: 0, clock: () => t }), quiet = { count: 0, p99: 0, max: 0, over: 0 };
  try {
    for (let i = 0; i < 5; i++) { sw.paint('lanes', 1500); sw.paint('inbox', 500); }
    for (let i = 0; i < 4; i++) sw.paint('records', 1500);
    const vs = sw.evaluate(quiet).filter(v => v.budget.startsWith('paint '));
    assert.deepEqual(vs.map(v => [v.budget, v.value, v.limit, v.over]).sort(), [['paint inbox', 500, 1000, false], ['paint lanes', 1500, 1000, true], ['paint records', 1500, 1000, false]]);
    assert.deepEqual(sw.breaches().map(b => [b.budget, b.value, b.limit, b.unit]), [['paint lanes', 1500, 1000, 'ms']]);
    assert.deepEqual(sw.strip().worst.budget, 'paint lanes', 'the strip word names it');
    assert.deepEqual(sw.view().paint.map(p => [p.tab, p.n, p.p95_ms]).sort(), [['inbox', 5, 500], ['lanes', 5, 1500], ['records', 4, 1500]], 'GET /api/speed lists the p95 of each tab opened');
  } finally { await sw.stop(); }
});

// row 3: the POST runs outside the serial write queue (a paint waits on no write) and keeps its row in memory only; a breach it opens is
// the one append, at the evaluation, as every budget's
test('POST /api/speed/paint is free, writes no file per paint, and refuses a row that is no tab switch', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), local = path.join(f.root, 'local'), files = () => (fs.existsSync(local) ? fs.readdirSync(local).sort() : []);
  try {
    const mod = (await import('../engine/dash/routes/speed.mjs')).default({ o: {}, fail: (s, m) => Object.assign(new Error(m), { status: s }) });
    assert.equal(mod.routes['POST /api/speed/paint'].free, true, 'outside the serial queue');
    const before = files(), size = fs.existsSync(path.join(local, 'dash-speed.jsonl')) ? fs.statSync(path.join(local, 'dash-speed.jsonl')).size : 0;
    for (let i = 0; i < 5; i++) assert.equal((await f.post('/api/speed/paint', { tab: 'lanes', ms: 1500 })).status, 200);
    await f.app.speed.flushed();
    assert.deepEqual(files(), before, 'no file per paint');
    assert.equal(fs.existsSync(path.join(local, 'dash-speed.jsonl')) ? fs.statSync(path.join(local, 'dash-speed.jsonl')).size : 0, size, 'no breach row per paint');
    for (const bad of [{ tab: 'Lanes!', ms: 5 }, { tab: 'x'.repeat(40), ms: 5 }, { tab: 'lanes', ms: -1 }, { tab: 'lanes', ms: 'slow' }, { tab: 'lanes' }]) assert.equal((await f.post('/api/speed/paint', bad)).status, 400, JSON.stringify(bad));
    assert.deepEqual((await f.get('/api/speed')).data.paint, [{ tab: 'lanes', n: 5, p95_ms: 1500 }]);
  } finally { await f.done(); }
});

// slow-now S1 (RM-b-22, TRIAGE-P9 2 (b) option 1): the header says "slow:" only for a breach over NOW on a judged window. The header word
// was any open breach for 24 h with its value now, the value from the first cold answers after a restart ("slow: strip 623 ms" from 4
// answers); a thin window counted as under, so 24 h of them cleared a breach over all along. A memory-only watcher on a planted clock:
// '/api/strip' (p95 budget 50 ms, min_answers 20), its first answer the warm-up
const W = 16 * MIN, QUIET = { count: 0, p99: 0, max: 0, over: 0 }, N = BUDGETS.alert.min_answers;
const slowNow = (o = {}) => { const box = { t: Date.parse('2026-12-01T10:00:00Z') }, sw = speedwatch({ file: null, evalMs: 0, clock: () => box.t, ...o });
  const ask = (n, ms, route = '/api/strip') => { for (let i = 0; i < n; i++) sw.answer(route, { ms, bytes: 100, starts: 0, log_reads: 0 }); };
  const isOpen = b => sw.breaches().some(x => x.budget === b), word = () => { const s = sw.strip(); return s.state === 'slow' ? s.worst.budget : 'ok'; };
  return { box, sw, ask, isOpen, word, next: () => { box.t += W; } };
};
const P95 = '/api/strip p95_ms';

test('an open breach whose window now holds fewer than min_answers answers: strip() says ok, the breach is still open', async () => {
  const { sw, ask, isOpen, word, next } = slowNow();
  try {
    ask(N + 1, 200); sw.evaluate(QUIET); assert.equal(word(), P95, 'opened on a judged window: slow');
    next(); ask(4, 300); sw.evaluate(QUIET);
    assert.equal(word(), 'ok', '4 answers judge nothing: no header word'); assert.ok(isOpen(P95), 'still open');
    assert.equal(sw.breaches().find(b => b.budget === P95).value, 300, 'its row says the value now');
  } finally { await sw.stop(); }
});

test('an open breach whose value now is under its limit: strip() says ok, the breach is still open and still listed', async () => {
  const { sw, ask, isOpen, word, next } = slowNow();
  try {
    ask(N + 1, 200); sw.evaluate(QUIET); next(); ask(N, 10); sw.evaluate(QUIET);
    assert.equal(word(), 'ok'); assert.ok(isOpen(P95));
    assert.deepEqual(sw.view().open.map(b => [b.budget, b.value, b.worst]), [[P95, 10, 200]], 'GET /api/speed lists it');
    assert.equal(sw.view().state, 'ok', "view() carries the strip's word; its open list is every open breach");
  } finally { await sw.stop(); }
});

test('an open breach over now on a judged window: strip() says slow and names it', async () => {
  const { sw, ask, word, next } = slowNow();
  try {
    ask(N + 1, 200); sw.evaluate(QUIET); assert.equal(word(), P95);
    next(); ask(N, 10); sw.evaluate(QUIET); assert.equal(word(), 'ok');
    next(); ask(N, 300); sw.evaluate(QUIET);
    const s = sw.strip(); assert.deepEqual([s.state, s.worst.budget, s.worst.value, s.worst.limit], ['slow', P95, 300, 50]);
  } finally { await sw.stop(); }
});

// live: "5 of them over now" stood above a list that gave 11 of 18 budgets a value "now" over the budget; one of those values was 17 days old
test('a breach says "now" for the value of a window that judged it; with no answer or too few it says when last measured', async () => {
  const { sw, ask, next } = slowNow(), said = () => { sw.evaluate(QUIET); return breachWords(sw.breaches().find(b => b.budget === P95)); };
  try {
    ask(N + 1, 200); sw.evaluate(QUIET); next(); ask(N, 60); assert.equal(said(), '/api/strip p95_ms 60 ms now, worst 200 ms (budget 50 ms)', 'over now');
    next(); assert.equal(said(), '/api/strip p95_ms 60 ms when last measured, worst 200 ms (budget 50 ms)', 'no answer in the window');
    ask(4, 90); assert.equal(said(), '/api/strip p95_ms 90 ms when last measured, worst 200 ms (budget 50 ms)', '4 answers judge nothing');
    next(); ask(N, 10); assert.equal(said(), '/api/strip p95_ms 10 ms now, worst 200 ms (budget 50 ms)', 'judged under');
  } finally { await sw.stop(); }
});

test('two open breaches, only one over now: the word names that one', async () => {
  const { sw, ask, word, next } = slowNow();
  try {
    ask(N + 1, 100); ask(N + 1, 900, '/api/lanes'); sw.evaluate(QUIET);
    assert.equal(word(), '/api/lanes p95_ms', 'both over: the one furthest over (4.5x against 2x; under max_ms)');
    next(); ask(N, 100); ask(4, 900, '/api/lanes'); sw.evaluate(QUIET);
    assert.equal(word(), P95, 'lanes is thin now: the word names the strip, over on a judged window');
    assert.deepEqual(sw.breaches().map(b => b.budget).sort(), ['/api/lanes p95_ms', P95], 'both still open');
  } finally { await sw.stop(); }
});

test("a path's first answer after a start does not count in the p95 (one slow warm answer, one slow and 19 fast ones: no breach)", async () => {
  const { sw, ask, isOpen } = slowNow();
  try {
    ask(1, 5000); ask(1, 300); ask(N - 1, 10);
    const v = sw.evaluate(QUIET).find(x => x.budget === P95);
    assert.deepEqual([v.value, v.over], [10, false], JSON.stringify(v)); assert.ok(!isOpen(P95));
    const b = slowNow(); b.ask(1, 5000); b.ask(3, 10);
    assert.equal(b.sw.evaluate(QUIET).find(x => x.budget === P95).value, 10, "the shown value is the judged answers', not the cold one's"); await b.sw.stop();
  } finally { await sw.stop(); }
});

test('24 h of thin windows whose value is over the limit do not clear the breach', async () => {
  const { box, sw, ask, isOpen, word } = slowNow();
  try {
    ask(N + 1, 200); sw.evaluate(QUIET);
    for (let h = 0; h < 26; h++) { box.t += 60 * MIN; ask(4, 200); sw.evaluate(QUIET); }
    assert.ok(isOpen(P95), 'thin windows neither clear nor keep: still open'); assert.equal(word(), 'ok');
    assert.equal(sw.breaches().find(b => b.budget === P95).under_since, null, 'no clear clock started');
  } finally { await sw.stop(); }
});

test('judged-under windows for clear_h clear it, with thin windows between them', async () => {
  const { box, sw, ask, isOpen } = slowNow();
  try {
    ask(N + 1, 200); sw.evaluate(QUIET);
    box.t += W; const t0 = box.t; ask(N, 10); sw.evaluate(QUIET);   // the clear clock starts
    for (let h = 1; h <= 25; h++) { box.t = t0 + h * 60 * MIN; ask(4, 200); sw.evaluate(QUIET); }
    assert.ok(isOpen(P95), 'a thin window past clear_h does not clear it');
    assert.equal(sw.breaches().find(b => b.budget === P95).under_since, new Date(t0).toISOString(), 'nor reset the clock');
    box.t += W; ask(N, 10); sw.evaluate(QUIET);
    assert.ok(!isOpen(P95), 'the next judged window under, past clear_h: cleared');
  } finally { await sw.stop(); }
});

// live: "slow: other 2 (budget 0)" was two log reads, while the loop had been blocked 59 times and a route took 3x its time: a count over a budget of 0 was infinitely
// far over it, so it always led
test('only a time over now puts "slow" in the header: log reads over a budget of 0 do not, alone or beside a slow route; the Inbox says what they count', async () => {
  const { sw, ask, word, next } = slowNow(), read = () => { for (let i = 0; i < 3; i++) sw.answer('other', { ms: 5, bytes: 100, starts: 0, log_reads: 2 }, '/api/x'); };
  try {
    read(); sw.evaluate(QUIET);
    assert.deepEqual(sw.breaches().map(b => [b.budget, b.over_now]), [['other log_reads', true]]);
    assert.deepEqual([word(), breachWords(leadOf(sw.breaches()))], ['ok', 'other: 2 log reads now (budget 0)']);
    next(); read(); ask(N + 1, 60); sw.evaluate(QUIET);
    assert.deepEqual([word(), leadOf(sw.breaches()).budget], [P95, P95], '60 ms over a budget of 50 leads two log reads over one of 0');
    for (const v of sw.evaluate(QUIET).filter(x => x.unit === 'n')) assert.match(breachWords({ ...v, value: 2, worst: 5, limit: 1 }), /^(\/api\/[\w/]+|other|The dashboard): 2 [a-z ]+s (now|when last measured), worst 5 \(budget 1\)$/, v.budget);
  } finally { await sw.stop(); }
});

test('a process budget over now says slow when it is a time; memory over its own does not', async () => {
  let rss = 500;
  const { sw, isOpen, word } = slowNow({ memory: () => ({ rss: rss * 1048576, heapUsed: 0 }) });
  try {
    for (let i = 0; i < 3; i++) sw.evaluate(QUIET);
    assert.deepEqual([word(), leadOf(sw.breaches())?.budget], ['ok', 'rss_mb'], 'memory over now: the Inbox leads with it, the header does not call it slow');
    rss = 160; sw.evaluate(QUIET); assert.ok(isOpen('rss_mb'));
    sw.evaluate({ count: 0, p99: 0, max: 300, over: 1 }); assert.equal(word(), 'loop_max_ms', "the loop's own block over now: slow");
  } finally { await sw.stop(); }
});
