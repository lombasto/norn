// perf-decay D2 (RM-b-83, filed S3, DEC-b-183): the urge. A cause-named speed breach queues ONE speed-fix lane at once (P2, never a
// second while one is live, whatever more breaches open or taps come), its brief written from the breach (budget, value, limit, since,
// the census rows, the profile command, a Scope of the files the cause names); "Waive 7 days" drops a breach until `until` (a waive row
// and a decision) and it opens again then if still over; a starved-only period and a breach that names no cause queue nothing and say
// why; the check-in's digest lists the open breaches. The CLI the dashboard queues through is a test's fake (o.speedFixCli): it writes the
// lane and the queued run to the temp state, so no real lane or model run starts. The 390 px row is a browser case (CI).
// reads: engine/dash/routes/speed.mjs, engine/bin/cmd/lanes.mjs, engine/dash/routes/inbox.mjs, engine/dash/pages/inbox.mjs, engine/dash/pages/inbox-acts.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { causeOf, scopeOf, foldSpeed, SPEED_FIX_LANE, AUTO_QUEUE } from '../engine/lib/speedfix.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { needsYou } from '../engine/dash/terms.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { threadRow } from '../engine/dash/home.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { laneCmd } from '../engine/bin/cmd/lanes.mjs';

const MIN = 60000, D = 864e5;
const until = async (fn, ms, what) => { const t0 = Date.now(); for (;;) { if (await fn()) return true; if (Date.now() - t0 > ms) assert.fail(`timed out: ${what}`); await new Promise(r => setTimeout(r, 50)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const block = ms => ({ count: 0, p99: 0, max: ms, over: ms > BUDGETS.process.loop_over_ms ? 1 : 0 });
// the fake CLI: `lane new` records the lane once, `run --queue` records a queued run of the flags' lane / stage / brief (exit 0, QUEUED RUN-n)
function fakeCli(box, { refuse = false } = {}) {
  const calls = [];
  const cli = async args => { calls.push(args); const S = box.f.pa.state, flag = k => args[args.indexOf(k) + 1];
    if (refuse) return { code: 4, out: 'REFUSED: the test refuses', err: '' };
    if (args[0] === 'lane') { if (!Object.values(loadState(S).items).some(i => i.kind === 'lane' && i.data?.name === SPEED_FIX_LANE)) record(S, { kind: 'lane', ev: 'create', by: 'dashboard', data: { name: SPEED_FIX_LANE } }); return { code: 0, out: `LANE ${SPEED_FIX_LANE}\n`, err: '' }; }
    const r = record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: flag('--lane'), stage: flag('--stage'), brief: flag('--brief'), priority: flag('--priority') } });
    return { code: 0, out: `QUEUED ${r.id}\n`, err: '' }; };
  return { cli, calls, runs: () => calls.filter(a => a[0] === 'run') };
}
const lanesOf = S => Object.values(loadState(S).items).filter(i => i.kind === 'lane' && i.data?.name === SPEED_FIX_LANE);
const fixRunsOf = S => Object.values(loadState(S).items).filter(i => i.kind === 'run' && i.data?.lane === SPEED_FIX_LANE);
// a route's answers that start a git and read a log: its starts and log_reads over budget 0 (the first answer of a path warms up)
const slowAnswers = (sw, route) => { for (let i = 0; i < 3; i++) sw.answer(route, { ms: 20, bytes: 1024, starts: 1, log_reads: 1, cmds: ['git status'], logs: ['C:/m/state/kestrel/records.jsonl'], sync: [] }); };

test('a cause-named breach queues ONE speed-fix lane within one evaluation; a second breach and two taps leave one lane, P2, with a brief written from the breach', { timeout: 60000 }, async () => {
  let t = Date.parse('2026-12-06T10:00:00Z');
  const box = {}, fx = fakeCli(box);
  const f = box.f = await fixture({ dash: { speedEvalMs: 0, speedClock: () => t, speedFixCli: fx.cli } });
  try {
    const sw = f.app.speed, S = f.pa.state;
    slowAnswers(sw, '/api/lanes'); sw.evaluate(block(0));
    assert.ok(sw.breaches().some(b => b.budget === '/api/lanes starts'), JSON.stringify(sw.breaches()));
    await until(() => fx.runs().length === 1, 10000, 'the lane is queued by the refresher after the evaluation');
    const a = fx.runs()[0], flag = k => a[a.indexOf(k) + 1];
    assert.equal(flag('--lane'), SPEED_FIX_LANE); assert.equal(flag('--priority'), 'P2'); assert.match(flag('--stage'), /^SF-api-lanes-(starts|log_reads|log-reads)-1206T1000$/);
    assert.deepEqual(fx.calls[0].slice(0, 3), ['lane', 'new', SPEED_FIX_LANE], 'the lane is made (or kept) before its run is queued');
    // row 2: the brief holds the budget, value, limit, since, the census rows and the profile command; its Scope is the files the cause names
    const brief = fs.readFileSync(flag('--brief'), 'utf8');
    assert.match(brief, /- budget: \/api\/lanes (starts|log_reads)/); assert.match(brief, /- value: 1 n/); assert.match(brief, /- limit: 0 n/); assert.match(brief, /- since: 2026-12-06T10:00/);
    assert.match(brief, /`git status` x 2/, 'the census: the start command'); assert.match(brief, /`C:\/m\/state\/kestrel\/records\.jsonl` x 2/, 'the census: the log read');
    assert.match(brief, /node engine\/bin\/dash-prof\.mjs "\/api\/lanes\?project=kestrel"/, 'the profile command');
    assert.match(brief, /^Scope: engine\/dash\/routes\/lanes\.mjs tests\/dash-budgets\.test\.mjs/m, 'the route module the census names, and the budget test');
    assert.match(brief, /^Fix: \/api\/lanes: /m, 'a repair: the weekly growth limit lets it start');
    // a second breach while the lane is queued, more refresher turns, two taps: still ONE lane and ONE run
    t += MIN; slowAnswers(sw, '/api/agents'); sw.evaluate(block(0));
    assert.ok(sw.breaches().some(b => b.budget === '/api/agents starts'));
    await pause(2500);
    for (let i = 0; i < 2; i++) { const r = await f.post('/api/speed/fix', { project: 'kestrel' }); assert.equal(r.status, 409, JSON.stringify(r.data)); assert.match(r.data.error, /speed-fix RUN-\S+ is queued: one fix lane at a time/); }
    assert.equal(fx.runs().length, 1, 'one queue call'); assert.equal(lanesOf(S).length, 1, 'one speed-fix lane'); assert.equal(fixRunsOf(S).length, 1, 'one run on it');
    const sp = (await f.get('/api/speed')).data.fix;
    assert.equal(sp.lane, SPEED_FIX_LANE); assert.equal(sp.auto, AUTO_QUEUE); assert.equal(sp.live?.id, fixRunsOf(S)[0].id);
    // the Inbox row: a need while no lane works on it; with the lane queued it says so, and asks nothing
    const row = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.type === 'speed');
    assert.equal(row.fix?.id, fixRunsOf(S)[0].id); assert.equal(row.ask, false); assert.equal(needsYou([row]), 0);
  } finally { await f.done(); }
});

// the queue's `norn lane new` goes through the real CLI (laneCmd: its LANE_FLAGS check, then newLane on a git repo), not the fake:
// a flag `lane new` does not take (RUN-b-2263: `--state`) is refused there, and no lane is made
test('the queue makes the speed-fix lane through the real `norn lane new` argument check, then queues its run', { timeout: 60000 }, async () => {
  let t = Date.parse('2026-12-06T10:00:00Z');
  const box = {}, fx = fakeCli(box), seen = [];
  const cli = async args => { if (args[0] !== 'lane') return fx.cli(args);
    // the CLI the dashboard starts inherits its META_ROOT: here the fixture's root, so the project's state is the fixture's (laneCmd is sync)
    seen.push(args); const out = [], err = [], was = process.env.META_ROOT; process.env.META_ROOT = box.f.root;
    try { const code = laneCmd(args.slice(1), {}, s => out.push(s), s => err.push(s)); return { code, out: out.join('\n') + '\n', err: err.join('\n') }; }
    finally { if (was === undefined) delete process.env.META_ROOT; else process.env.META_ROOT = was; } };
  const f = box.f = await fixture({ project: { lane_defaults: { worktree: '${state}/wt/${lane}' } }, dash: { speedEvalMs: 0, speedClock: () => t, speedFixCli: cli } });
  try {
    const g = a => { const r = spawnSync('git', ['-C', f.pa.root, ...a], { encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
    g(['init', '-q', '-b', 'main']); g(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init']);
    const sw = f.app.speed, S = f.pa.state;
    slowAnswers(sw, '/api/lanes'); sw.evaluate(block(0));
    await until(async () => fx.runs().length === 1 || !!(await f.get('/api/speed')).data.fix?.refused, 20000, 'the lane is queued or refused');
    assert.equal((await f.get('/api/speed')).data.fix.refused, null, 'the CLI took the lane new call');
    assert.equal(seen.length, 1); assert.equal(lanesOf(S).length, 1, 'the speed-fix lane is made by norn lane new');
    assert.equal(fx.runs().length, 1, 'its run is queued');
  } finally { await f.done(); }
});

test('"Waive 7 days" appends a waive row with until and records a decision; the strip and the Inbox drop the breach; at until, still over, it opens again', { timeout: 60000 }, async () => {
  let t = Date.parse('2026-12-06T10:00:00Z');
  const box = {}, fx = fakeCli(box);
  const f = box.f = await fixture({ dash: { speedEvalMs: 0, speedClock: () => t, speedFixCli: fx.cli } });
  const file = path.join(f.root, 'local', 'dash-speed.jsonl'), rows = () => fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  try {
    const sw = f.app.speed;
    sw.evaluate(block(300));
    assert.ok(sw.breaches().some(b => b.budget === 'loop_max_ms'));
    const row0 = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.type === 'speed');
    assert.equal(row0.ask, true, 'a breach nobody works on asks the owner'); assert.equal(needsYou([row0]), 1, 'the row is a need');
    const r = await f.post('/api/speed/waive', { project: 'kestrel', budget: 'loop_max_ms' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.until, new Date(t + 7 * D).toISOString()); assert.match(r.data.decision, /^DEC-/);
    await sw.flushed();
    const w = rows().find(x => x.ev === 'waive');
    assert.deepEqual({ budget: w.budget, until: w.until, dec: w.dec }, { budget: 'loop_max_ms', until: new Date(t + 7 * D).toISOString(), dec: r.data.decision });
    const dec = loadState(f.pa.state).items[r.data.decision];
    assert.equal(dec?.kind, 'decision'); assert.match(dec.data.question, /loop_max_ms/); assert.match(dec.data.choice, /waive 7 days/);
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'ok', 'the strip drops it');
    assert.ok(!(await f.get('/api/inbox?project=kestrel')).data.items.some(i => i.type === 'speed'), 'the Inbox drops it');
    t += MIN; sw.evaluate(block(300));
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'ok', 'still over while waived: no breach');
    assert.equal((await f.post('/api/speed/waive', { project: 'kestrel', budget: 'nope' })).status, 404, 'no open breach of that name');
    // a restart reads the waive back
    await f.restart(); await f.app.speed.ready;
    assert.ok(!f.app.speed.breaches().some(b => b.budget === 'loop_max_ms'), 'the restart keeps it waived');
    t += 7 * D; f.app.speed.evaluate(block(300));
    assert.ok(f.app.speed.breaches().some(b => b.budget === 'loop_max_ms'), 'at until, still over: open again');
    assert.equal((await f.get('/api/strip?project=kestrel')).data.speed.state, 'slow');
  } finally { await f.done(); }
});

test('a starved-only period and a breach that names no cause queue nothing, and say why', { timeout: 60000 }, async () => {
  let t = Date.parse('2026-12-06T10:00:00Z');
  const box = {}, fx = fakeCli(box);
  const f = box.f = await fixture({ dash: { speedEvalMs: 0, speedClock: () => t, speedFixCli: fx.cli } });
  try {
    const sw = f.app.speed;
    sw.evaluate({ count: 0, p99: 0, max: 0, over: 0, starved: 6, starved_max: 900 });
    assert.deepEqual(sw.breaches(), [], 'starved: no breach');
    await pause(2500);
    const sp = (await f.get('/api/speed')).data;
    assert.equal(sp.starved.n, 6); assert.equal(sp.fix.live, null); assert.match(sp.fix.why, /no breach is open.*6 starved/);
    t += MIN; sw.evaluate(block(400));   // an own stall the test feeds: no step and no request named
    assert.ok(sw.breaches().some(b => b.budget === 'loop_max_ms'));
    await pause(2500);
    assert.equal(fx.calls.length, 0, 'nothing queued');
    const row = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.type === 'speed');
    assert.equal(row.cause, null); assert.match(row.why, /name no step and no request/); assert.equal(row.can_fix, false);
    assert.match((await f.get('/api/speed')).data.fix.why, /name no step and no request/);
    const tap = await f.post('/api/speed/fix', { project: 'kestrel' });
    assert.equal(tap.status, 409); assert.match(tap.data.error, /name no step and no request/);
    assert.equal(fx.calls.length, 0);
  } finally { await f.done(); }
});

test('the cause: a route budget names its route, an own stall its steps, a decay its route; memory, paint and a stall naming nothing name none', () => {
  const census = { '/api/lanes': { answers: 4, starts: [{ cmd: 'git status', n: 3 }], log_reads: [], sync_reads: [] } };
  assert.deepEqual(causeOf({ budget: '/api/lanes kb', route: '/api/lanes' }, { census }).cause, { kind: 'route', route: '/api/lanes', census: census['/api/lanes'], steps: [], requests: [] });
  assert.equal(causeOf({ budget: 'decay /api/home', route: '/api/home' }).cause.kind, 'decay');
  const st = causeOf({ budget: 'loop_over', route: null }, { stalls: [{ steps: ['deliverables kestrel'], requests: ['/api/stream'] }, { steps: [], requests: ['/api/records?project=kestrel'] }] }).cause;
  assert.deepEqual([st.kind, st.steps, st.requests], ['stall', ['deliverables kestrel'], ['/api/records?project=kestrel']]);
  const files = new Map([['engine/dash/routes/lanes.mjs', "'GET /api/lanes': x"], ['engine/dash/routes/records.mjs', "'GET /api/records': x"]]);
  assert.deepEqual(scopeOf(st, files), ['engine/dash/routes/lanes.mjs', 'engine/dash/routes/records.mjs', 'tests/dash-budgets.test.mjs']);
  for (const b of [{ budget: 'rss_mb' }, { budget: 'paint lanes' }, { budget: 'loop_max_ms' }]) { const c = causeOf({ route: null, ...b }, { stalls: [{ steps: [], requests: ['/api/stream'] }] }); assert.equal(c.cause, null); assert.ok(c.why, b.budget); }
  // the log's fold: a waive drops an open breach and keeps its until
  const at = '2026-12-06T10:00:00.000Z', fold = foldSpeed([{ ev: 'open', at, budget: 'rss_mb', value: 500, limit: 400, unit: 'MB', since: at }, { ev: 'waive', at, budget: 'rss_mb', until: '2026-12-13T10:00:00.000Z' }].map(r => JSON.stringify(r)).join('\n'));
  assert.equal(fold.open.size, 0); assert.equal(fold.waived.get('rss_mb'), Date.parse('2026-12-13T10:00:00.000Z'));
});

test("the check-in's digest lists the open breaches of the machine's breach log", () => {
  const d = mkTmp('speed-fix-digest-'), S = path.join(d, 'state'), file = path.join(d, 'local', 'dash-speed.jsonl');
  record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const at = '2026-12-06T10:00:00.000Z', row = (ev, budget, more = {}) => JSON.stringify({ ev, at, budget, route: budget.split(' ')[0], value: 2, limit: 0, unit: 'n', since: at, ...more });
  fs.writeFileSync(file, [row('open', '/api/lanes starts'), row('open', '/api/guard log_reads'), row('clear', '/api/guard log_reads')].join('\n') + '\n');
  const g = () => null;
  const dg = digest(S, {}, { now: Date.parse('2026-12-06T11:00:00Z'), git: g, dlv: [], speedFile: file });
  assert.deepEqual(dg.sections.speed, [{ id: '/api/lanes starts', budget: '/api/lanes starts', route: '/api/lanes', value: 2, worst: 2, limit: 0, unit: 'n', since: at, words: '/api/lanes: 2 process starts when last measured (budget 0)' }]);
  assert.equal(digest(S, {}, { now: Date.parse('2026-12-06T11:00:00Z'), git: g, dlv: [], speedFile: path.join(d, 'none.jsonl') }).sections.speed, undefined, 'no breach: no section');
});

test('a fix lane goes to the breach the Inbox leads with: a route at 11x its time, not one process start over a budget of 0', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    const at = new Date().toISOString(), row = (budget, value, limit, unit) => JSON.stringify({ ev: 'open', at, budget, route: budget.split(' ')[0], value, limit, unit, since: at }) + '\n';
    fs.writeFileSync(path.join(f.root, 'local', 'dash-speed.jsonl'), row('/api/guard starts', 1, 0, 'n') + row('/api/lanes p95_ms', 2300, 200, 'ms'));
    await f.restart();
    const i = (await f.get('/api/inbox?project=kestrel')).data.items.find(x => x.type === 'speed');
    assert.deepEqual([i.budget, i.target, i.others], ['/api/lanes p95_ms', '/api/lanes p95_ms', [{ words: '/api/guard: 1 process start when last measured (budget 0)', measured_at: null }]]);
  } finally { await f.done(); }
});

// row 5 (CI's browser case): the inbox panel's speed row with its two acts fits a phone; the fake CLI refuses, so no lane is queued and both acts show
test('the inbox panel\'s speed row with its two acts does not scroll sideways at 390 px', { timeout: 120000 }, async t => {
  if (skipWhy) { t.diagnostic(`browser part skipped: ${skipWhy}`); return; }
  const box = {}, fx = fakeCli(box, { refuse: true });
  const f = box.f = await fixture({ dash: { speedEvalMs: 0, speedFixCli: fx.cli } });
  try {
    slowAnswers(f.app.speed, '/api/lanes'); f.app.speed.evaluate(block(0));
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await pg.go(`${f.url}/?project=kestrel&tab=lanes`); await pg.ev(`document.querySelector('#needs-btn').click(), true`);   // X2e: the cards are the controller window's panel: the needs button's act opens it on Needs you
      assert.ok(await pg.until(`document.querySelector('#inbox-speed [data-act="speed-waive"]')`, 60000), 'the row shows with its waive act');
      assert.ok(await pg.ev(`!!document.querySelector('#inbox-speed [data-act="speed-fix"]')`), 'and its queue act (none was queued)');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on a phone');
      assert.ok(await pg.ev(`[...document.querySelectorAll('#inbox-speed button')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width > 0; })`), 'both acts on screen');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});

// the title held the hour of the UTC text: "since 17:25" stood for 11:25 on this PC, sixteen days before
test('the speed row says since when in the reader\'s own time, with the day; so does its row in the timeline', () => {
  const zone = process.env.TZ, since = '2026-12-07T17:25:13.270Z', row = { type: 'speed', id: 'speed', project: 'kestrel', budget: '/api/strip p95_ms', title: '/api/strip p95_ms 689.9 ms (budget 50 ms)', more: ' and 19 more, 3 of them over now', since, others: [], ask: true, can_fix: false, why: 'x', fix: null };
  try {
    process.env.TZ = 'America/Chicago';
    assert.match(inboxPanel('needs', { items: [row] }, { now: Date.parse('2026-12-24T01:33:00Z') }), /<b>\/api\/strip p95_ms 689\.9 ms \(budget 50 ms\) since 12-07 11:25 and 19 more, 3 of them over now<\/b>/);
    // what the daily bench found has the time of that bench in place of a "since", and its own way to clear
    const html = inboxPanel('needs', { items: [{ ...row, title: 'daily bench: /api/home median 300 ms, more than 25 % over its 7-day median 80 ms', measured_at: '2026-12-23T08:00:20Z', more: ' and 1 more, not over now', others: [{ words: 'daily bench: other', measured_at: '2026-12-23T08:00:20Z' }] }] }, { now: Date.parse('2026-12-24T01:33:00Z') });
    assert.match(html, /7-day median 80 ms, measured 02:00 and 1 more, not over now<\/b>/); assert.match(html, />daily bench: other, measured 02:00</);
    assert.match(html, /it clears when a later bench finds nothing over/); assert.doesNotMatch(html, /speed budgets|judged under budget/);
    const li = threadRow({ ...row, key: 'nspeed', ts: since, cat: 'needs', kind: 'speed' }, { project: 'kestrel' });
    assert.match(fmtTime(since), /12-07 11:25$/); assert.ok(li.includes(`<span class="mute small">${fmtTime(since)}</span>`), li);
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});

test('the inbox panel draws the speed row with its acts: queue when none was queued, waive always; with a lane queued, the lane', () => {
  const base = { type: 'speed', id: 'speed', project: 'kestrel', budget: '/api/lanes kb', title: '/api/lanes kb 300 KB (budget 200 KB)', more: '', since: '2026-12-06T10:00:00Z', others: [], created: '2026-12-06T10:00:00Z' };
  const show = { now: Date.now() };
  const a = inboxPanel('needs', { items: [{ ...base, ask: true, can_fix: true, cause: 'the answers of /api/lanes', fix: null }] }, show);
  assert.match(a, /<span class="chip warn">speed<\/span>/, 'the card holds a size as well, over now or not: its label is what the budgets are about');
  assert.match(a, /data-act="speed-fix"[^>]*data-project="kestrel"/); assert.match(a, /data-act="speed-waive"[^>]*data-budget="\/api\/lanes kb"/); assert.match(a, /Queue a fix lane/); assert.match(a, /Waive 7 days/);
  const b = inboxPanel('needs', { items: [{ ...base, ask: false, can_fix: false, cause: 'the answers of /api/lanes', fix: { id: 'RUN-7', state: 'queued' } }] }, show);
  assert.doesNotMatch(b, /data-act="speed-fix"/); assert.match(b, /RUN-7/); assert.match(b, /data-act="speed-waive"/);
  const c = inboxPanel('needs', { items: [{ ...base, budget: 'rss_mb', ask: true, can_fix: false, cause: null, why: 'rss_mb is the whole process\'s', fix: null }] }, show);
  assert.doesNotMatch(c, /data-act="speed-fix"/); assert.match(c, /the whole process/);
});
