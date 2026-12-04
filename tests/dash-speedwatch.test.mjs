// dash-speed S2 (PLAN.md section 4): the proof the watcher sees a slow loop. A fixture dashboard with the test-only o.testBlockMs route
// blocks its own event loop with Atomics.wait; the test drives the evaluation clock (o.speedEvalMs 0, o.speedClock). A 300 ms block is a
// loop breach at the next evaluation: in <meta>/local/dash-speed.jsonl (open), /api/strip's speed, the Inbox row and GET /api/speed. A
// 90 ms block is not. Then 24 h under budget clears it, and a restarted dashboard reads an open breach back from the file. Open breaches
// are one Inbox row the page draws (the badge once counted 19 rows the page never showed).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { speedwatch, countsOf, cmdOf, BUDGETS } from '../engine/dash/speedwatch.mjs';
import { snap, newSnap, readTextA, key } from '../engine/lib/fsnap.mjs';
import { inbox } from '../engine/dash/pages/inbox.mjs';
import { needsYou } from '../engine/dash/terms.mjs';
import { insViewFile } from '../engine/lib/guard-scan.mjs';

const MIN = 60000, H = 60 * MIN;
const loopBreach = vs => vs.filter(v => v.over && v.budget.startsWith('loop_'));

test('a 300 ms loop block is a breach at the next evaluation, a 90 ms one is not; 24 h under budget clears it', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const f = await fixture({ dash: { speedEvalMs: 0, speedClock: () => t, testBlockMs: 1000 } });
  const file = path.join(f.root, 'local', 'dash-speed.jsonl'), rows = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  try {
    const sw = f.app.speed;
    for (let i = 0; i < 4; i++) { assert.equal((await f.get('/api/test/block?ms=150')).status, 200); await new Promise(r => setTimeout(r, 50)); }   // a loaded runner's start-up stalls (over loop_over_ms, under loop_max_ms)
    // the start-up minute (fixture writes, module loads: on a loaded runner several stalls over loop_over_ms) may open a breach; it leaves
    // every loop window (loop_max_ms's 15 min, loop_over's loop_over_h) and any breach it opened clears (clear_h), so the evaluations below
    // decide on the blocks this test plants and the rows after n0 are theirs
    sw.evaluate(); t += Math.max(BUDGETS.alert.clear_h, BUDGETS.process.loop_over_h) * H + MIN;
    sw.evaluate();                   // the histogram's first tick after a reset is not recorded: one quiet evaluation first
    await sw.flushed(); const n0 = rows().length, mine = () => rows().slice(n0);
    await new Promise(r => setTimeout(r, 50));
    assert.equal((await f.get('/api/test/block?ms=90')).status, 200);
    await new Promise(r => setTimeout(r, 50)); t += MIN;
    assert.deepEqual(loopBreach(sw.evaluate()), [], '90 ms: no loop breach');
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'ok');
    // the 90 ms block leaves loop_over's window (a starved runner can run it late past loop_over_ms), so the 300 ms evaluation decides
    // on its own block; CI 47241142154's and 47351483105's loop_over 4 was the histogram estimate (the loop_over test below)
    t += BUDGETS.process.loop_over_h * H;

    assert.equal((await f.get('/api/test/block?ms=300')).status, 200);
    await new Promise(r => setTimeout(r, 50)); t += MIN;
    const b = loopBreach(sw.evaluate());
    assert.deepEqual(b.map(v => v.budget), ['loop_max_ms'], JSON.stringify(b));
    assert.ok(b[0].value >= 250, JSON.stringify(b));
    const sp = (await f.get('/api/strip?project=kestrel')).data.speed;
    assert.deepEqual([sp.state, sp.worst.budget, sp.worst.limit, sp.worst.since], ['slow', 'loop_max_ms', 250, new Date(t).toISOString()]);
    const row = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.type === 'speed');
    assert.ok(row && row.budget === 'loop_max_ms' && row.limit === 250 && row.since === sp.worst.since, JSON.stringify(row));
    const v = (await f.get('/api/speed')).data;
    assert.ok(v.budgets.some(x => x.budget === 'loop_max_ms' && x.over) && v.budgets.some(x => x.budget === '/api/lanes p95_ms'), 'every budget listed with its value');
    await sw.flushed();
    assert.deepEqual(mine().map(r => [r.ev, r.budget]), [['open', 'loop_max_ms']]);

    // still each hour while over; clear after 24 h under budget (the block left the window at once, so it clears 24 h after its last over)
    t += 25 * 60 * MIN; sw.evaluate(); await sw.flushed();
    assert.deepEqual(mine().map(r => r.ev), ['open', 'clear']);
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'ok');
  } finally { await f.done(); }
});

// CI 47351483105 (Windows, loaded): the 300 ms block and one stall of the runner's own were loop_over 4 (limit 3). The count was an
// estimate off the minute histogram's percentile ladder (its steps halve: 2 stalls in a few dozen ticks read as 4); a stall is one late
// tick, counted once, the way a stall row is one
test('loop_over counts each stall once: a 300 ms block and one 150 ms stall are 2, not over loop_over_n; 3 more are', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const sw = speedwatch({ file: null, evalMs: 0, clock: () => t }), sleep = ms => new Promise(r => setTimeout(r, ms));
  const block = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), over = () => sw.evaluate().find(v => v.budget === 'loop_over');
  try {
    await sleep(50); sw.evaluate(); t += BUDGETS.process.loop_over_h * H + MIN;   // start-up stalls leave the window
    for (const ms of [300, 150]) { await sleep(20); block(ms); }
    await sleep(20); t += MIN;
    { const v = over(); assert.deepEqual([v.value, v.over], [2, false], JSON.stringify(v)); }
    for (const ms of [150, 150, 150]) { await sleep(20); block(ms); }
    await sleep(20); t += MIN;
    { const v = over(); assert.deepEqual([v.value, v.over], [5, true], JSON.stringify(v)); }
  } finally { await sw.stop(); }
});

test('a restarted dashboard reads its open breach back from dash-speed.jsonl', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    const at = new Date().toISOString();
    fs.writeFileSync(path.join(f.root, 'local', 'dash-speed.jsonl'), JSON.stringify({ ev: 'open', at, budget: '/api/lanes p95_ms', route: '/api/lanes', value: 2300, limit: 200, unit: 'ms', since: at }) + '\n');
    await f.restart();
    const sp = (await f.get('/api/strip?project=kestrel')).data.speed;
    assert.deepEqual([sp.state, sp.worst.route, sp.worst.value, sp.worst.limit], ['slow', '/api/lanes', 2300, 200]);
    assert.ok((await f.get('/api/inbox?project=kestrel')).data.items.some(i => i.type === 'speed' && i.title.startsWith('/api/lanes p95_ms 2300 ms (budget 200 ms)')));
  } finally { await f.done(); }
});

// S5 round 3: a breach that is no budget row (the store's parity): event() opens it and appends it, a second event keeps it open,
// evaluate() clears it after clear_h with no new event; a restart reads it back open
test('event() opens a non-budget breach in dash-speed.jsonl; it clears after clear_h with no new event', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');
  const dir = mkTmp('speed-event'), file = path.join(dir, 'dash-speed.jsonl'), rows = () => fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const sw = speedwatch({ file, evalMs: 0, clock: () => t });
  try {
    await sw.ready;
    sw.event('parity', { value: 1, limit: 0, unit: 'n', project: 'kestrel' }); await sw.flushed();
    assert.deepEqual(rows().map(r => [r.ev, r.budget, r.project]), [['open', 'parity', 'kestrel']]);
    assert.deepEqual(sw.view().open.map(b => [b.budget, b.value, b.limit, b.since]), [['parity', 1, 0, new Date(t).toISOString()]]);
    const sw2 = speedwatch({ file, evalMs: 0, clock: () => t }); await sw2.ready;
    assert.deepEqual(sw2.breaches().map(b => b.budget), ['parity'], 'a restart reads it back open'); await sw2.stop();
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

test('two open breaches are ONE Inbox row (the worst, the other folded in it), not counted in the badge, and the Inbox page draws it', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    const at = new Date().toISOString(), row = (budget, route, value, limit) => JSON.stringify({ ev: 'open', at, budget, route, value, limit, unit: 'ms', since: at });
    fs.writeFileSync(path.join(f.root, 'local', 'dash-speed.jsonl'), row('/api/lanes p95_ms', '/api/lanes', 2300, 200) + '\n' + row('/api/strip max_ms', '/api/strip', 1500, 1000) + '\n');
    await f.restart();
    const items = (await f.get('/api/inbox?project=kestrel')).data.items.filter(i => i.type === 'speed');
    assert.equal(items.length, 1, JSON.stringify(items));
    assert.ok(items[0].title.startsWith('/api/lanes p95_ms 2300 ms (budget 200 ms)') && items[0].title.endsWith('and 1 more budget over'), items[0].title);
    assert.deepEqual(items[0].others, ['/api/strip max_ms 1500 ms (budget 1000 ms)']);
    const ib = (await f.get('/api/inbox?project=kestrel')).data;
    assert.equal(ib.needs_you, needsYou(ib.items.filter(i => i.type !== 'speed')), 'the speed row asks nothing: not in the badge');
    assert.equal(needsYou(items), 0);
    const html = inbox({ items }, { now: Date.now(), inboxShow: new Set(['questions', 'cards', 'resolved']) });
    assert.match(html, /id="inbox-speed"/); assert.match(html, /\/api\/strip max_ms 1500 ms/); assert.doesNotMatch(html, /id="inbox-clear"/);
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
    const flags = { worker: [{ kind: 'never', key: 'worker', never_tokens: 25200, words: 'worker workers load 25.2k tokens per run that 126 runs never called (59 % of turn 1), about $29 a week at API list prices' }],
      checkin: [{ kind: 'dropped', key: 'checkin', what: 'tool', name: 'WebFetch', words: 'checkin runs called tool WebFetch that was not loaded (2 runs, 3 calls)' },
        { kind: 'above', key: 'checkin', name: 'C:/w/repo/CLAUDE.md', words: 'checkin sessions load C:/w/repo/CLAUDE.md from a folder above the project (1.2k tokens)' }] };
    fs.writeFileSync(insViewFile(f.pa.state), JSON.stringify({ at: new Date().toISOString(), hash: 'h1', paras: [], ages: [], v: { project: 'kestrel', rows: [], hints: [], suggest: [], findings: [], rules: null, measured: { roles: [], parts: {}, items: {}, flags } } }));
    assert.equal((await f.get('/api/instructions?project=kestrel')).status, 200);
    const ib = (await f.get('/api/inbox?project=kestrel')).data, rows = ib.items.filter(i => i.type === 'context');
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.equal(rows[0].title, 'kestrel: checkin runs called tool WebFetch that was not loaded (2 runs, 3 calls)', 'the worst first: a drop a run needed');
    assert.deepEqual(rows[0].others, [flags.checkin[1].words, flags.worker[0].words]);
    assert.equal(ib.needs_you, before.needs_you, 'the row asks nothing: the badge does not move'); assert.equal(needsYou(rows), 0);
    assert.ok(Buffer.byteLength(JSON.stringify(rows)) < 1024, 'under 1 KB');
    const html = inbox({ items: rows }, { now: Date.now(), inboxShow: new Set(['questions', 'cards', 'resolved']) });
    assert.match(html, /id="inbox-context-kestrel"/); assert.match(html, /data-go="context">Open Context<\/button>/); assert.match(html, /<summary>the other 2<\/summary>/);
  } finally { await f.done(); }
});
