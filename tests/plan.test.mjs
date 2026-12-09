// META-PLAN R1 (norn DIR-13): engine/lib/plan.mjs - the Plan tab's model (Up next, Chains, Landing next, Forecast), pure over fixtures
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, loadPlan, formatPlan, dayClock, labelOf, estimator, forecastOf } from '../engine/lib/plan.mjs';
import { queueOf } from '../engine/lib/runs.mjs';
import { waitWords } from '../engine/lib/waitwords.mjs';

const NOW = Date.parse('2026-11-12T22:00:00Z');
const T = min => new Date(NOW + min * 60000).toISOString();
const run = (n, state, data = {}, o = {}) => {
  const id = `RUN-${n}`, created = o.created ?? T(-60);
  const history = [{ ev: state === 'queued' || state === 'filled' || state === 'withdrawn' ? 'queue' : 'start', ts: created }];
  const r = { id, kind: 'run', state, created, updated: created, data: { executor: 'claude', ...data }, history };
  if (o.end) { r.end = o.end; history.push({ ev: 'end', ts: o.endTs ?? T(-1), data: o.end }); }
  if (o.next) { r.fill = { next: o.next }; history.push({ ev: 'fill', ts: T(-30), data: r.fill }); }
  if (state === 'withdrawn') { r.withdraw = { why: o.why }; history.push({ ev: 'withdraw', ts: o.wTs ?? T(-10), data: r.withdraw }); }
  return r;
};
const after = (id, state = 'done') => ({ kind: 'run', id, state });
// the account's one usage reading (liveusage.mjs usageReading): what the forecast reads, never a project's STATUS.md
const READING = rate => ({ weekly: 35.9, rate, cap: 1.5, rateOK: true, next: '2026-11-18T14:00:00.000Z' });
const MAIN_RED = { main: { run: 7, sha: 'abc', at: T(-5) } };   // prcache.mjs fixFacts: main's last CI run is red

test('Up next: every queued run in the fill order itself (queueOf, priority then FIFO) - no second sort', () => {
  const runs = [run(5, 'queued', { lane: 'adopt', stage: 'A2' }), run(3, 'queued', { lane: 'adopt', stage: 'A1', priority: 'P3' }),
    run(7, 'queued', { lane: 'road', stage: 'S3', priority: 'P0' }), run(4, 'running', { lane: 'x' })];
  const p = buildPlan({ runs, ready: [], now: NOW });
  assert.deepEqual(p.upnext.map(u => u.id), queueOf(runs).map(q => q.id));
  assert.deepEqual(p.upnext.map(u => u.id), ['RUN-7', 'RUN-5', 'RUN-3']);
  assert.equal(p.upnext[1].label, 'Adopt A2'); assert.equal(p.upnext[0].position, 1);
});

test('hold-ups in plain words from the real walk terms (after / usage / resources / cap / not_before / question / worktree)', () => {
  const runs = [run(1, 'running', { lane: 'adopt', stage: 'A1' })];
  const w = t => waitWords(t, { label: id => labelOf({ ...runs.find(r => r.id === id).data, id }), now: NOW, clock: dayClock }).text;
  assert.equal(w('after run:RUN-1:merged unmet'), 'waits for Adopt A1 to merge');
  assert.equal(w('after run:RUN-1:done unmet'), 'waits for Adopt A1 to finish');
  assert.equal(w('usage: RATE_OK=0'), 'held: usage over the hourly cap');
  assert.equal(w('usage: weekly 96 % >= guard 95 %'), 'held: weekly usage at the stop (96 % of 95 %)');
  assert.equal(w('resources: free RAM 2.0 GB < fill.min_free_gb 4'), 'held: CPU / memory gate');
  assert.equal(w('cap max_claude_workers: kept for RUN-1 (fill order per cap)'), 'waits for a worker slot');
  assert.equal(w('cap: 2 claude workers running, budget max_claude_workers=2'), 'waits for a worker slot');
  assert.equal(w('not_before 2026-11-12T23:03:00.000Z'), 'not before today 23:03');   // R2: one day-aware clock
  assert.equal(w('after q:Q-12:answered unmet'), 'waits for your answer (Q-12)');
  assert.equal(w('worktree held by RUN-1'), 'waits for its folder (Adopt A1 is writing there)');
  assert.equal(w('PAUSED all (C:/x/PAUSED)'), 'held: paused');
  const p = buildPlan({ runs: [...runs, run(2, 'queued', { lane: 'adopt', stage: 'A2', after: [after('RUN-1', 'merged')] })],
    ready: [{ id: 'RUN-2', ready: false, terms: ['after run:RUN-1:merged unmet', 'usage: RATE_OK=0'] }], now: NOW });
  assert.deepEqual(p.upnext[0].holds, ['waits for Adopt A1 to merge', 'held: usage over the hourly cap']);
  assert.equal(p.upnext[0].status, 'held');
  const r = buildPlan({ runs: [run(9, 'queued', { lane: 'z' })], ready: [{ id: 'RUN-9', ready: true, terms: [] }], now: NOW });
  assert.equal(r.upnext[0].status, 'ready'); assert.deepEqual(r.upnext[0].holds, ['ready to start']);
});

test('estimates: median of this lane-stage-executor history, budget_min as the fallback, no basis = no estimate', () => {
  const done = (n, min) => run(n, 'exited', { lane: 'adopt', stage: 'A1' }, { created: T(-200), endTs: T(-200 + min), end: { outcome: 'done', usage: { cache_read_input_tokens: 41e6 * min / 100 } } });
  const runs = [done(1, 30), done(2, 50), done(3, 70), run(4, 'exited', { lane: 'adopt', stage: 'A1' }, { end: { outcome: 'crash' } })];
  const e = estimator(runs, { per: 8.2 });   // $8.2 per 1 % = 41M Opus 5.5 cache reads at $0.2 / M
  const a = e({ lane: 'adopt', stage: 'A1', executor: 'claude' });
  assert.equal(a.min, 50); assert.equal(a.basis, 'history'); assert.equal(a.n, 3); assert.equal(a.word, '~50 min');
  assert.ok(Math.abs(a.cost - 0.5) < 1e-9, 'cost in weekly % = median list $ / usd_per_pct');
  const b = e({ lane: 'other', stage: 'A1', executor: 'claude', budget_min: 90 });
  assert.equal(b.min, 90); assert.equal(b.basis, 'budget'); assert.equal(b.word, '~1.5 h');
  // R2: no cost history of its own = the executor + model median %/h (0.6 %/h here) x its time, marked rough
  assert.ok(Math.abs(b.cost - 0.9) < 1e-9); assert.equal(b.costBasis, 'rough');
  const c = e({ lane: 'other', executor: 'claude' });
  assert.equal(c.min, null); assert.equal(c.word, 'no estimate');
});

test('chains: a 4-step chain done -> running -> waiting -> waiting, one line, shapes, an estimated finish, its roadmap item', () => {
  const runs = [
    run(1, 'exited', { lane: 'adopt', stage: 'A1' }, { end: { outcome: 'done' } }),
    run(2, 'filled', { lane: 'adopt', stage: 'A2', after: [after('RUN-1')], budget_min: 60 }, { next: 'RUN-5' }),
    run(5, 'running', { lane: 'adopt', stage: 'A2', budget_min: 60 }, { created: T(-20) }),
    run(3, 'queued', { lane: 'adopt', stage: 'A3', after: [after('RUN-2')], budget_min: 30 }),
    run(4, 'queued', { lane: 'adopt', stage: 'A4', after: [after('RUN-3')], budget_min: 30 }),
    run(8, 'queued', { lane: 'solo' }),
  ];
  const ready = [{ id: 'RUN-3', ready: false, terms: ['after run:RUN-2:done unmet'] }, { id: 'RUN-4', ready: false, terms: ['after run:RUN-3:done unmet'] }, { id: 'RUN-8', ready: true, terms: [] }];
  const roadmap = [{ id: 'RM-4', title: 'Adoption', links: ['lane:adopt'] }];
  const p = buildPlan({ runs, ready, roadmap, now: NOW });
  assert.equal(p.chains.length, 1, 'a lone queued run is no chain');
  const c = p.chains[0];
  // R2: a step = one lane + stage and the newest run wins: A2 is RUN-5, the run RUN-2 was filled into
  assert.deepEqual(c.steps.map(s => [s.id, s.status, s.shape]), [['RUN-1', 'done', 'check'], ['RUN-5', 'running', 'play'], ['RUN-3', 'waiting', 'ring'], ['RUN-4', 'waiting', 'ring']]);
  assert.equal(c.broken, null);
  // RUN-5 started 20 min ago with ~60 min: done in ~40, then +30, +30 = now + 100 min
  assert.equal(c.finish.at, T(100)); assert.match(c.finish.word, /^~/);
  assert.deepEqual(c.rm, { id: 'RM-4', title: 'Adoption' });
  assert.equal(p.upnext.find(u => u.id === 'RUN-4').start.at, T(70), 'start estimate = the upstream ETA');
});

// slop C2: a home's runs are RUN-b-n - the newest run of a step is picked by its number there too, never by the order of the log
test('chains on home b: a step\'s newest RUN-b-n wins (RUN-b-12 over RUN-b-3), as on a solo dir', () => {
  const runs = [run('b-3', 'exited', { lane: 'adopt', stage: 'A1' }, { end: { outcome: 'stopped' } }),
    run('b-12', 'exited', { lane: 'adopt', stage: 'A1' }, { end: { outcome: 'done' } }),
    run('b-13', 'queued', { lane: 'adopt', stage: 'A2', after: [after('RUN-b-12')] })];
  const c = buildPlan({ runs, ready: [{ id: 'RUN-b-13', ready: false, terms: ['after run:RUN-b-12:done unmet'] }], now: NOW }).chains[0];
  assert.deepEqual(c.steps.map(s => [s.id, s.status]), [['RUN-b-12', 'done'], ['RUN-b-13', 'waiting']]);
});

test('chains: a withdrawn chain is broken for 24 h - "chain broken: X stopped, Y..Z withdrawn" - then drops out', () => {
  const runs = (wTs) => [
    run(1, 'exited', { lane: 'adopt', stage: 'A1' }, { end: { outcome: 'stopped' } }),
    run(2, 'withdrawn', { lane: 'adopt', stage: 'A2', after: [after('RUN-1')] }, { why: 'after: run:RUN-1:done: RUN-1 ended stopped', wTs }),
    run(3, 'withdrawn', { lane: 'adopt', stage: 'A3', after: [after('RUN-2')] }, { why: 'after: run:RUN-2:done: RUN-2 withdrawn', wTs }),
  ];
  const c = buildPlan({ runs: runs(T(-60)), ready: [], now: NOW }).chains[0];
  assert.equal(c.broken, 'chain broken: Adopt A1 stopped, Adopt A2..Adopt A3 withdrawn');
  assert.equal(c.shape, '!');
  assert.deepEqual(c.steps.map(s => s.shape), ['stop', 'stop', 'stop']);
  assert.equal(c.finish.word, 'no estimate: the chain is broken');
  assert.equal(buildPlan({ runs: runs(T(-25 * 60)), ready: [], now: NOW }).chains.length, 0, 'older than 24 h: gone');
});

test('landing next: merging now, then the merge queue in its order, plain-words state; CI red on main blocks', () => {
  const runs = [run(1, 'running', { lane: 'road', stage: 'MERGE' }), run(2, 'queued', { lane: 'adopt', stage: 'MERGE' })];
  const ready = [{ id: 'RUN-2', ready: false, terms: ['merge slots full: 2 merge(s) running in /r (RUN-1, RUN-9; policy.merge.parallel 2)'] }];
  const merges = { rows: [{ id: 'DLV-7', lane: 'cv', branch: 'feat/cv', word: 'clean', delivers: 'cv view' }, { id: 'DLV-3', lane: 'adopt', branch: 'feat/adopt', word: 'conflict: a.mjs' }] };
  const p = buildPlan({ runs, ready, merges, now: NOW });
  assert.deepEqual(p.landing.map(l => [l.id, l.word]), [['RUN-1', 'merging now'], ['DLV-7', 'ready to merge'], ['DLV-3', 'waits for a merge slot (2 merges running)']]);
  const red = buildPlan({ runs: [], ready: [], merges, now: NOW, prs: MAIN_RED });
  assert.deepEqual(red.landing.map(l => l.word), ['blocked: CI red on main', 'blocked: CI red on main']);
});

// fair-slots item 2: finished work on its way to main reads the lane's own state words (lanestate.mjs laneState, the Lanes row's): a
// landing lane (its build done, its MERGE queued) and a PR that waits for your approval (waits-you on its delivery) - never plain 'queued'
const st = (lane, state, reason, facts = []) => ({ lane, state, reason, facts });
test('landing next + up next + chains: the lane\'s landing words; a PR waiting for approval in its own words', () => {
  const runs = [run(1, 'exited', { lane: 'adopt', stage: 'A1' }, { end: { outcome: 'done' } }), run(2, 'queued', { lane: 'adopt', stage: 'MERGE' }),
    run(3, 'exited', { lane: 'cv' }, { end: { outcome: 'done' } }), run(4, 'exited', { lane: 'cv', stage: 'MERGE' }, { end: { outcome: 'done' } }),
    run(5, 'queued', { lane: 'adopt', stage: 'A2' }, { created: T(-5) })];
  runs[4].data.after = [after('RUN-1')];
  const merges = { rows: [{ id: 'DLV-7', lane: 'cv', branch: 'feat/cv', word: 'clean', pr: { url: 'https://github.com/o/r/pull/9', number: 9 } }, { id: 'DLV-3', lane: 'adopt', branch: 'feat/adopt', word: 'clean' }] };
  const landing = st('adopt', 'landing', 'RUN-1 done (A1); its merge RUN-2 is queued'), approve = st('cv', 'waits-you', 'Waits for you: approve PR #9 (RUN-3)', [{ key: 'delivery' }]);
  const p = buildPlan({ runs: runs.slice(0, 4), ready: [{ id: 'RUN-2', ready: true, terms: [] }], merges, states: [landing, approve], now: NOW });
  assert.deepEqual(p.landing.map(l => [l.id, l.land_words, l.word]), [['DLV-7', approve.reason, approve.reason], ['DLV-3', landing.reason, 'starts next']]);
  assert.equal(p.landing[0].pr.number, 9);
  assert.equal(p.upnext.find(u => u.id === 'RUN-2').land_words, landing.reason);
  const red = buildPlan({ runs: runs.slice(0, 4), ready: [], merges, states: [landing, approve], now: NOW, prs: MAIN_RED });
  assert.equal(red.landing[0].word, approve.reason, 'a PR to approve is not blocked by CI red on main: it waits for the owner');
  // a lane that waits for you on a question, not on its PR, is not on its way to main; no lane state: the PR in plain words
  const asks = buildPlan({ runs: runs.slice(0, 4), ready: [], merges, states: [st('cv', 'waits-you', 'Waits for you: Q-3 "which?"', [{ key: 'ask' }])], now: NOW });
  assert.deepEqual(asks.landing.map(l => [l.land_words, l.word]), [[null, 'PR #9 open'], [null, 'waits to start']]);
  const c = buildPlan({ runs: [...runs.slice(0, 2), runs[4]], ready: [], merges, states: [st('adopt', 'held', 'Queued: RUN-5 (stage A2), held by the slots')], now: NOW }).chains[0];
  assert.equal(c.steps.find(s => s.id === 'RUN-1').word, 'done', 'the lane\'s subject is A2 (queued), not its MERGE: not landing');
  const a2done = run(5, 'exited', { lane: 'adopt', stage: 'A2', after: [after('RUN-1')] }, { end: { outcome: 'done' } });
  const c2 = buildPlan({ runs: [runs[0], a2done, run(6, 'queued', { lane: 'adopt', stage: 'MERGE' })], ready: [], merges, states: [st('adopt', 'landing', 'RUN-5 done (A2); its merge RUN-6 is queued')], now: NOW }).chains[0];
  assert.equal(c2.steps.find(s => s.id === 'RUN-1').word, 'RUN-5 done (A2); its merge RUN-6 is queued');
});

test('loadPlan: the lanes\' states come from one laneWorld of the state dir - a done build with its MERGE queued reads landing in Up next', async () => {
  const fs = await import('node:fs'), path = await import('node:path'), { mkTmp } = await import('./helpers/tmp.mjs');
  const { record } = await import('../engine/lib/records.mjs');
  const t = mkTmp('meta-plan-land-'), state = path.join(t, 'state', 'demo');
  fs.mkdirSync(state, { recursive: true });
  record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'adopt' } });
  const a1 = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'adopt', stage: 'A1', worktree: t, brief: 'b' } }).id;
  record(state, { kind: 'run', ev: 'end', id: a1, by: 'launcher', data: { exit: 0, outcome: 'done' } });
  const m = record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'adopt', stage: 'MERGE', brief: 'b' } }).id;
  const p = loadPlan({ state });
  assert.deepEqual(p.upnext.map(u => [u.id, u.land_words]), [[m, `${a1} done (A1); its merge ${m} is queued`]]);
  assert.ok(formatPlan(p).includes(`(${m}) [${a1} done (A1); its merge ${m} is queued]`), 'the text prints the words in the Up next line');
});

test('forecast arithmetic: rate vs cap, weekly vs the stop, "lasts to the reset" or the stop time, queued cost vs headroom', () => {
  const f = forecastOf({ reading: READING(0.62), budget: { weekly_stop_pct: 95 }, now: NOW, queuedCost: { pct: 2, n: 2, of: 3 } });
  assert.equal(f.rate, 0.62); assert.equal(f.cap, 1.5); assert.equal(f.weekly, 35.9); assert.equal(f.stop, 95);
  assert.ok(Math.abs(f.headroom - 59.1) < 1e-9);
  assert.equal(f.reset, '2026-11-18T14:00:00.000Z');
  // 59.1 % left / 0.62 %/h = 95.3 h; the reset is 136 h away -> the stop comes first
  assert.equal(f.line, 'at this rate the weekly stop is reached Mon 21:19');   // R2: within the week = the weekday
  assert.equal(f.costLine, 'queued work ~2 % of the 59.1 % left (2 of 3 runs estimated)');
  const slow = forecastOf({ reading: READING(0.3), budget: { weekly_stop_pct: 95 }, now: NOW });
  assert.equal(slow.line, 'at this rate it lasts to the reset (Wed 14:00)');   // 197 h > 136 h
  const over = forecastOf({ reading: { ...READING(0.3), weekly: 96 }, budget: { weekly_stop_pct: 95 }, now: NOW });
  assert.equal(over.line, 'weekly stop reached: new Claude work waits for the reset (Wed 14:00)');
  assert.equal(forecastOf({ reading: null, budget: {}, now: NOW }).line, 'usage not measured yet', 'no reading (none yet, or counted under another budget): unknown');
});

test('forecastOf: the owner\'s rate lift from the reading (lift { until, by }), null with none; the measured rate and over stay', () => {
  const until = '2026-11-12T12:00:00.000Z', f = forecastOf({ reading: { ...READING(2.5), rateOK: true, lift: { by: 'owner', until } }, budget: { weekly_stop_pct: 95 }, now: NOW });
  assert.deepEqual(f.lift, { until, by: 'owner' }); assert.equal(f.over, true); assert.equal(f.rateOk, true); assert.equal(f.rate, 2.5);
  assert.equal(forecastOf({ reading: READING(0.62), budget: { weekly_stop_pct: 95 }, now: NOW }).lift, null);
  assert.equal(forecastOf({ reading: null, budget: {}, now: NOW }).lift, null);
});

test('norn plan: the text and --json from a state dir (read-only), usage errors exit 2', async () => {
  const { spawnSync } = await import('node:child_process');
  const fs = await import('node:fs'), path = await import('node:path'), { mkTmp } = await import('./helpers/tmp.mjs');
  const { record } = await import('../engine/lib/records.mjs');
  const { queueSpecPath } = await import('../engine/lib/runs.mjs');
  const META = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
  const t = mkTmp('meta-plan-'), state = path.join(t, 'state', 'demo');
  fs.mkdirSync(state, { recursive: true });
  const env = { ...process.env, META_NO_TICK: '1', META_ROOT: t };
  for (const k of ['META_STATE', 'META_PROJECT']) delete env[k];
  const meta = (...a) => spawnSync(process.execPath, [META, ...a], { env, encoding: 'utf8' });
  const empty = meta('plan', '--state', state);
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /^Plan - demo   \(times in UTC\)\n\nUp next\n  nothing is waiting to start\n\nChains\n  no queued run waits for another\n\nLanding next\n  nothing is heading to main/);
  record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'adopt', stage: 'A1', budget_min: 30, not_before: '2099-01-01T00:00:00Z' } });
  fs.mkdirSync(path.dirname(queueSpecPath(state, 'RUN-1')), { recursive: true });
  fs.writeFileSync(queueSpecPath(state, 'RUN-1'), JSON.stringify({ state, executor: 'fake', lane: 'adopt', stage: 'A1', worktree: t, budget_file: path.join(t, 'budget.json') }));
  const before = fs.readFileSync(path.join(state, 'runs.jsonl'), 'utf8');
  const txt = meta('plan', '--state', state);
  assert.equal(txt.status, 0, txt.stderr);
  assert.match(txt.stdout, /1\. Adopt A1 \(RUN-1\)  ~30 min  start ~Thu 01-01 00:00  - not before Thu 01-01 00:00/);
  const js = JSON.parse(meta('plan', '--json', '--state', state).stdout);
  assert.equal(js.upnext[0].id, 'RUN-1'); assert.equal(js.upnext[0].estimate.basis, 'budget');
  assert.equal(fs.readFileSync(path.join(state, 'runs.jsonl'), 'utf8'), before, 'read-only: no record written');
  const bad = meta('plan', '--nope');
  assert.equal(bad.status, 2); assert.match(bad.stderr, /usage: norn plan/);
});

test('ui: the Plan page is gone (owner 2026-11-20: Up next folds into Lanes); Runs shows the queue as queued rows; the forecast renders on Spend', async () => {
  const { TABS, renderTab } = await import('../engine/dash/ui.mjs');
  const { MORE } = await import('../engine/dash/shell.mjs');
  const { forecastCard } = await import('../engine/dash/pages/spend.mjs');
  const { TABS: SERVER_TABS } = await import('../engine/dash/server.mjs');
  assert.ok(!MORE.some(g => g[1].includes('plan')), 'no Plan page in More');
  assert.ok(!TABS.some(t => t[0] === 'plan') && !SERVER_TABS.includes('plan'), 'no plan tab');
  const queue = [{ id: 'RUN-4', position: 1, lane: 'qlane', state: 'queued', project: 'demo' }];
  const ag = renderTab('runs', { tree: [], queue }, { project: 'demo' });
  assert.match(ag, /<tr class="rrow queued" id="node-RUN-4"[^]*?qlane/, 'the queued run is a row of the Runs table');
  const fc0 = forecastCard(buildPlan({ project: 'demo', now: NOW }).forecast, NOW);
  for (const s of ['id="spend-forecast"', 'Forecast', 'Usage not measured yet.']) assert.ok(fc0.includes(s), s);
  assert.equal(forecastCard(null, NOW), '');
  const runs = [run(1, 'running', { lane: 'adopt', stage: 'A1', budget_min: 60 }, { created: T(-20) }), run(2, 'queued', { lane: 'adopt', stage: 'A2', after: [after('RUN-1', 'merged')] })];
  const p = buildPlan({ project: 'demo', runs, ready: [{ id: 'RUN-2', ready: false, terms: ['after run:RUN-1:merged unmet'] }], reading: READING(0.62), budget: { weekly_stop_pct: 95 }, now: NOW });
  assert.ok(forecastCard(p.forecast, NOW).includes('at this rate the weekly stop is reached'));
  // Up next on Lanes: the queued lane in the Waiting group carries its priority control and what it waits for, in words
  const lanes = [{ project: 'demo', name: 'adopt', run: 'RUN-2', run_state: 'queued', line: 'Queued: RUN-2 (stage A2)', before: null, priority: { p: 'P2', dflt: true, live: true }, position: 1, runs: [],
    st: { lane: 'adopt', state: 'held', reason: 'Queued: RUN-2 (stage A2)', who: 'Norn', run: 'RUN-2', group: 'waiting', facts: [], acts: [] } }];
  const lh = renderTab('lanes', { lanes, plan: { parts: [p] }, sub: 'lanes' }, { project: 'demo', now: NOW, laneShow: ['waiting'] });
  assert.match(lh, /<select class="pl-prio" data-act="prio" data-project="demo" data-run="RUN-2"/);
  assert.match(lh, /class="lane-up small mute">[^<]*waits for Adopt A1 to merge/);
});
