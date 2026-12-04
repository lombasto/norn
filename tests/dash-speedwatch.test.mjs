// dash-speed S2 (PLAN.md section 4): the proof the watcher sees a slow loop. A fixture dashboard with the test-only o.testBlockMs route
// blocks its own event loop with Atomics.wait; the test drives the evaluation clock (o.speedEvalMs 0, o.speedClock). A 300 ms block is a
// loop breach at the next evaluation: in <meta>/local/dash-speed.jsonl (open), /api/strip's speed, the Inbox row and GET /api/speed. A
// 90 ms block is not. Then 24 h under budget clears it, and a restarted dashboard reads an open breach back from the file. Open breaches
// are one Inbox row the page draws (the badge once counted 19 rows the page never showed).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { inbox } from '../engine/dash/pages/inbox.mjs';
import { needsYou } from '../engine/dash/terms.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';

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
    // the 90 ms block leaves loop_over's window: on a loaded runner it measures over loop_over_ms, and its over count plus the 300 ms
    // block's summed past loop_over_n (CI 47241142154: loop_over 4), so the 300 ms evaluation decides on its own block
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
