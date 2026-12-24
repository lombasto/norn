// META-OPS-R1 #7: the Spend page - /api/usage over fixture state (Claude transcript fallback for a run with no final json, Codex
// live rollout total), cached one UI tick (15 s), the window clamp, All projects; the renderer and its group-by. Temp dirs only.
// reads: engine/dash/routes/shell.mjs, engine/dash/routes/spend.mjs, engine/dash/css/spend.css
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadTab, renderTab } from '../engine/dash/ui.mjs';
import { spendGroup, forecastCard } from '../engine/dash/pages/spend.mjs';
import { fixture, SID, localReset } from './helpers/dash-fixture.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { usageWeek } from '../engine/lib/usageweek.mjs';
import { costRollup, weekStart } from '../engine/lib/cost.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { SAVINGS_METHOD } from '../engine/lib/savings.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { fileURLToPath } from 'node:url';

process.env.TZ = 'UTC';   // the page prints local time (cells.mjs fmtTime): pin the zone these expectations are written in
const HERE_CSS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'dash', 'css');

const getter = f => async r => { const x = await f.get(r); if (x.status !== 200) throw new Error(`${r} -> ${x.status} ${x.data.error}`); return x.data; };
// usage-context S1b: an ended Claude run is priced from its session in the account cache only, and the fixture's transcript predates its
// runs: one call at the run's start is appended to its session (sid); the dashboard's refresher (f.app.accountRefresh) then writes the cache
const onSession = (f, id, sid, usage) => fs.appendFileSync(path.join(f.root, 'claude-projects', 'C--fx-wt', sid + '.jsonl'), JSON.stringify({ type: 'assistant',
  timestamp: loadState(f.pa.state).items[id].created, requestId: 'rq-' + id, message: { id: 'm-' + id, model: 'claude-opus-5-5', usage } }) + '\n');
const crOnly = cr => ({ cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 0 });

test('/api/usage: per-run rows from the fixture transcripts + rollout, list-price % via the budget calibration, cached one tick', async () => {
  const f = await fixture();
  try {
    onSession(f, 'RUN-1', SID, { cache_read_input_tokens: 2e6, cache_creation_input_tokens: 1000, input_tokens: 10, output_tokens: 5000 });
    assert.ok((await f.app.accountRefresh()).ok);
    const a = await f.get('/api/usage?project=kestrel');
    assert.equal(a.status, 200);
    assert.equal(a.data.parts.length, 1);
    const p = a.data.parts[0];
    assert.equal(p.project, 'kestrel'); assert.equal(p.days, 7); assert.equal(p.calib.usd_per_pct, 8.18);
    assert.equal(p.window, 'week', 'the budget reset sets the headline window'); assert.equal(p.since, new Date(weekStart(Date.parse('2026-11-04T08:00'), Date.parse(p.now))).toISOString());
    const seabed = p.rows.find(r => r.lane === 'seabed');
    assert.equal(seabed.family, 'claude'); assert.equal(seabed.runs, 1);
    assert.ok(seabed.cache_read > 0 && seabed.output > 0, 'the stopped run is priced from its session in the account cache');
    assert.ok(seabed.pct > 0 && Math.abs(p.totals.claude.pct - p.totals.claude.usd / 8.18) < 1e-12);
    const render = p.rows.find(r => r.lane === 'render');
    assert.deepEqual([render.family, render.executor, render.running, render.pct], ['codex', 'codex-sol', 1, null]);
    assert.equal(render.tokens, 60559, 'Codex: the live rollout total');
    assert.equal(a.data.cached, false); assert.ok(Number.isFinite(a.data.ms));
    const b = await f.get('/api/usage?project=kestrel');
    assert.equal(b.data.cached, true, 'a second view inside the 15 s tick is served from the cache');
    assert.equal((await f.get('/api/usage?project=kestrel&days=999')).data.parts[0].days, 30, 'window clamped to 30 days');
    const all = await f.get('/api/usage?project=all');
    assert.deepEqual(all.data.parts.map(x => x.project), ['kestrel', 'other']);
  } finally { await f.done(); }
});

test('Spend page: one screen (tiles, top 5, the check-ins line), the drawer views on demand (lane, stage, agent CLI, day, check-ins, tokens); All projects one section each', async () => {
  const f = await fixture();
  try {
    const get = getter(f);
    const ck = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude', lane: 'checkin', session_id: 'ck-session' } });
    onSession(f, ck.id, 'ck-session', { cache_read_input_tokens: 1361736, cache_creation_input_tokens: 53419, input_tokens: 36, output_tokens: 9867 });
    record(f.pa.state, { kind: 'run', ev: 'end', id: ck.id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    onSession(f, 'RUN-1', SID, crOnly(1e6));
    assert.ok((await f.app.accountRefresh()).ok);
    const d = await loadTab('spend', 'kestrel', get), view = (sub, x = d) => renderTab('spend', { ...x, sub }, { project: 'kestrel' }), page = view(null);
    for (const id of ['panel-spend', 'spend-head', 'spend-adv', 'spend-more', 'spend-24h', 'spend-total', 'spend-runs', 'spend-guard', 'spend-top', 'spend-checkins']) assert.ok(page.includes(`id="${id}"`), id);
    assert.ok(!page.includes('id="spend-drawer"'), 'the breakdowns open on demand, in the drawer');
    assert.ok(!/class="banner"/.test(page), 'no explanation banner');
    const VIEWS = [['lane', 'spend-lane'], ['stage', 'spend-stage'], ['cli', 'spend-executor'], ['day', 'spend-day'], ['checkins', 'spend-ck'], ['tokens', 'spend-summary']];
    for (const [sub, id] of VIEWS) { const v = view(sub); assert.ok(v.includes('id="spend-drawer"') && v.includes(`id="${id}"`), sub); assert.match(v, new RegExp(`data-sub="${sub}" aria-pressed="true"`), `${sub}: its chip is on`); }
    const html = [page, ...VIEWS.map(([sub]) => view(sub))].join('');
    for (const s of ['since the weekly reset', 'rolling 7 days', 'seabed', 'codex-sol', '% of week', 'per check-in, on average', 'check-ins per day', '1.4M cache read', '10k output']) assert.ok(html.includes(s), s);
    // SHIP-READY R1: the words for someone who never read the records - units and spans spelled out, no internal shorthand
    for (const s of ['of your weekly Claude limit', 'at list price = 1 % of your week', 'k = thousand, M = million tokens', 'cache read (stored context re-read on every turn']) assert.ok(html.includes(s), s);
    for (const s of ['heartbeat', 'roll-up', 'grok', 'tok<', 'own-account', 'transcripts root', 'tokens / tick', 'ticks / day', '~plan', 'cache create', 'usd_per_pct']) assert.ok(!html.includes(s), 'jargon left: ' + s);
    assert.doesNotMatch(html, /\b1 runs\b/, 'one run is "1 run"');
    // NAME-W2 item 5: no calibration = the headline says what to do; no '- of week', no 'unknown'
    const raw = await loadTab('spend', 'kestrel', get), part = raw.parts[0];
    const nc = { ...raw, parts: [{ ...part, account: null, headline: { ...(part.headline || {}), pct: null }, calib: { ...part.calib, usd_per_pct: null },
      totals: { ...part.totals, claude: { ...part.totals.claude, pct: null, runs: 1 } }, secondary: { rolling: { days: 7, pct: null, runs: 1, cache_read: 0 }, last24h: { pct: null, runs: 1, cache_read: 0 } }, week: part.week && { ...part.week, totals: { ...part.week.totals, pct: null } } }] };
    const u = view(null, nc) + view('tokens', nc) + view('stage', nc);
    assert.ok(u.includes('Weekly share not known: set it in Settings > Usage calibration'), 'the uncalibrated headline');
    assert.ok(u.includes('% of week not known'));
    for (const bad of ['>unknown<', '- of week', '- of your weekly', '1 runs']) assert.ok(!u.includes(bad), 'left: ' + bad);
    const all = renderTab('spend', await loadTab('spend', 'all', get), { project: 'all' });
    assert.ok(all.includes('id="spend-p-kestrel"') && all.includes('id="spend-p-other"'));
  } finally { await f.done(); }
});

// a project's figures as /api/usage answers them, at a fixed time: a view's words alone, no dashboard
const AT = Date.parse('2026-12-23T20:00:00Z'), tok = (o = {}) => ({ runs: 0, tokens: 0, cache_read: 0, cache_create: 0, input: 0, output: 0, weighted: 0, usd: 0, pct: null, ...o });
const fixed = (o = {}) => ({ project: 'x', window: 'rolling', days: 7, since: '2026-12-16T20:00:00Z', next_reset: null, rows: [], totals: { claude: tok({ runs: 2, cache_read: 3e6, usd: 0.6 }), codex: tok(), agy: tok(), provider: tok(), unmeasured: 0 },
  checkins: { ticks: 0 }, calib: { usd_per_pct: null }, cost: { runs: 2, ms: 1, bytesRead: 0 }, secondary: { rolling: { days: 7, pct: null, runs: 2, cache_read: 3e6 }, last24h: { pct: null, runs: 1, cache_read: 1e6 } },
  headline: { source: 'runs', provider: null, pct: null }, account: null, week: null, ...o });
const words = (sub, part, usage = null) => renderTab('spend', { parts: [part], sub }, { project: 'x', now: AT, strip: usage && { usage } }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// the same part from Claude runs made here: rolled(runs, got) is their roll-up; got = { run id: [cache read, cache write, input, output] }, a run not in it has no transcript left
const claudeRun = (id, h, kind = 'worker', secs = 60) => { const at = s => new Date(AT - h * 3600e3 + s * 1000).toISOString();
  return { id, kind: 'run', state: 'exited', created: at(0), updated: at(secs), data: { kind, executor: 'claude', lane: kind, session_id: id }, end: { outcome: 'done' }, history: [{ ev: 'start', ts: at(0) }, { ev: 'end', ts: at(secs) }] }; };
const rolled = (runs, got, o = {}) => ({ ...costRollup(runs, { now: AT, days: 7, project: 'x', ...o,
  sessions: new Map(Object.entries(got).map(([id, t]) => [id, { e: [[Date.parse(runs.find(r => r.id === id).created), ...t, 0, 0.5, 'opus', 0, 'claude-opus-5-5']], main: [] }])) }), week: null });
const API = { billing: { type: 'api' } };

// "38.1 (267 in 7.0 days)" stood beside the 268 check-in runs of By lane: one whose transcript was gone was left out of the count
test('Spend: every check-in is counted; its tokens are the measured ones\', and how many were not measured is said', () => {
  const runs = [claudeRun('RUN-1', 1, 'checkin', 100), claudeRun('RUN-2', 30, 'checkin', 200), claudeRun('RUN-3', 2, 'checkin', 60)], got = { 'RUN-1': [2e6, 5e4, 10, 1e4], 'RUN-2': [4e6, 15e4, 30, 3e4] };
  const part = rolled(runs, got), scaled = rolled(runs, got, { usdPerPct: 1 }), bare = rolled(runs.slice(2), {});
  assert.match(words(null, part, API), /Check-ins details 2 in 24 h · 0\.4 a day · 2\.0 min each$/);
  assert.match(words('checkins', part, API), /last 24 h 2 check-ins · 2\.0M cache read · 50k cache write · 1 not measured check-ins per day 0\.4 \(3 in 7\.0 days\) · 2\.0 min each on average per check-in, on average 3\.0M cache read · 100k cache write · 20 input · 20k output · 1 not measured$/);
  assert.match(words('lane', part, API), /Antigravity \/ other tokens checkin 3 claude /, 'as many as By lane has');
  assert.match(words(null, scaled), /Check-ins details 2 in 24 h · 0\.50 % of week · 0\.4 a day · 2\.0 min each · 0\.14 % of the week a day · 1 not measured$/, 'on a plan: a share of the week leaves it out too');
  assert.match(words('checkins', scaled), /last 24 h 2 check-ins · 2\.0M cache read · 50k cache write · 0\.50 % of week · 1 not measured .* 20k output · 0\.50 % of week · 1 not measured % of week per day 0\.14 % · 1 not measured$/);
  assert.match(words(null, bare, API), /Check-ins details 1 in 24 h · 0\.1 a day · 60 s each$/);
  assert.match(words('checkins', bare, API), /last 24 h 1 check-in · tokens not known check-ins per day 0\.1 \(1 in 7\.0 days\) · 60 s each on average per check-in, on average tokens not known$/);
  assert.match(words(null, rolled([], {}), API), /Check-ins details none in this window$/);
  assert.match(words('checkins', rolled([], {}), API), /No check-in in this window\.$/);
});

// two Claude runs whose transcripts were gone read "0.00 % of your weekly Claude limit" and "0k cache read" beside "not measured 2 runs"
test('Spend: what Claude runs that nobody measured used is not known, never 0k or 0.00 %; no run in the window is a true 0', () => {
  const runs = [claudeRun('RUN-1', 2), claudeRun('RUN-2', 30)], scaled = rolled(runs, {}, { usdPerPct: 10 }), bare = rolled(runs, {});
  for (const p of [scaled, bare]) for (const sub of [null, 'tokens']) assert.doesNotMatch(words(sub, p), /\b0k (cache|input|output)|0\.00 %/, `${sub} ${p.calib.usd_per_pct}`);
  for (const p of [scaled, bare]) assert.match(words(null, p), / - last 24 h · tokens not known · 1 run - tokens not known · Norn runs · last 7 days 2 runs · last 7 days /);
  assert.match(words('tokens', scaled), /Weekly share not known: none of these runs was measured the runs Norn started, the last 7 days .* rolling 7 days % of week not known · 2 runs · tokens not known last 24 h % of week not known · 1 run · tokens not known Claude tokens 2 runs · tokens not known Codex tokens 0 runs .* not measured 2 runs /);
  assert.match(words('tokens', bare), /Weekly share not known: set it in Settings > Usage calibration /, 'no scale: that is the reason');
  assert.match(words('tokens', bare, API), / Tokens the runs Norn started, the last 7 days rolling 7 days 2 runs · tokens not known last 24 h 1 run · tokens not known Claude tokens 2 runs · tokens not known /);
  const tick = rolled([claudeRun('RUN-1', 2, 'checkin')], {}, { usdPerPct: 10 });
  assert.match(words(null, tick), /Check-ins details 1 in 24 h · % of week not known · 0\.1 a day · 60 s each$/);
  assert.match(words('checkins', tick), /last 24 h 1 check-in · tokens not known .* per check-in, on average tokens not known % of week per day not known$/);
  const some = rolled([...runs, claudeRun('RUN-3', 3)], { 'RUN-3': [2e6, 0, 0, 0] }, { usdPerPct: 10 });
  assert.match(words(null, some), / 0\.050 % last 24 h · of the week · 2 runs · 1 not measured /);
  assert.match(words('tokens', some), /0\.050 % of your weekly Claude limit .* rolling 7 days 0\.050 % of week · 3 runs · 2\.0M cache read · 2 not measured last 24 h 0\.050 % of week · 2 runs · 2\.0M cache read · 1 not measured Claude tokens 3 runs · 2\.0M cache read /);
  const none = rolled([], {}, { usdPerPct: 10 });
  assert.match(words(null, none), / 0\.00 % last 24 h · of the week · 0 runs 0\.00 % of the week · Norn runs · last 7 days 0 runs · last 7 days /);
  assert.match(words('tokens', none), /0\.00 % of your weekly Claude limit .* rolling 7 days 0\.00 % of week · 0 runs · 0k cache read last 24 h 0\.00 % of week · 0 runs · 0k cache read Claude tokens 0 runs · 0k cache read /);
});

test('Spend: By day says from when its first day counts: the window starts in the middle of it', () => {
  assert.match(words('day', fixed()), /By day the day the run started · from 12-16 20:00 on /);
});

// the report's time was cut out of its ISO text: 2026-12-22T01:05 (UTC) for the evening of 21 December
test('Spend: the replay test card says when it ran in this PC\'s time', () => {
  const total = { arm: 'claude:claude-haiku-4-5:low', ticks: 3, agree: 3, harmless: 0, refused: 0, recoverable: 0, harmful: 0, errors: 0, tokens: 1000 };
  const part = fixed({ replay: { at: '2026-12-22T01:05:00.000Z', project: 'x', arms: [total.arm], arms_total: [total], classes: [], ticks: [], choices: [] } });
  const at = tz => { process.env.TZ = tz; try { return words('checkins', part).match(/re-run offline on the same inputs · x · (.*?) Ticks that agree/)?.[1]; } finally { process.env.TZ = 'UTC'; } };
  assert.deepEqual([at('UTC'), at('America/Chicago')], ['12-22 01:05', '12-21 19:05']);
});

// the Tokens view read "none weekly: API billing has no weekly limit" and right below it "Weekly share not known: set it in Settings > Usage calibration"
test('Spend under API billing: no share of a weekly limit is shown, asked for or called unknown, also with an old calibration; the top spenders show dollars', () => {
  const pct = 0.3, t = { input: 10, cache_create: 1e4, cache_read: 3e6, output: 5e3 }, outcomes = { done: 2, stopped: 0, handoff: 0 };
  const part = fixed({ calib: { usd_per_pct: 2 }, headline: { source: 'runs', provider: null, pct }, secondary: { rolling: { days: 7, pct, runs: 2, cache_read: 3e6 }, last24h: { pct, runs: 1, cache_read: 1e6 } },
    rows: [{ day: '2026-12-23', lane: 'build', executor: 'claude', family: 'claude', runs: 2, running: 0, tokens: 3e6, ...t, pct }],
    checkins: { ticks: 14, days: 7, ticks_per_day: 2, mean_s: 60, pct_per_day: pct, per_tick: { ...t, pct }, last24h: { ticks: 2, ...t, pct } },
    week: { window: 'rolling', totals: { runs: 2, pct, merged: 1 }, counts: { text: '2 runs as 2 pieces of work' }, rows: [{ lane: 'build', stage: 'S1', runs: 2, running: 0, pct, merged: 1, tokens: t, outcomes, per_merged: { cache_read: 3e6, output: 5e3, pct } }],
      top: [{ id: 'RUN-7', lane: 'build', stage: 'S1', state: 'exited', outcome: 'done', pct, usd: 0.6, cache_read: 3e6, why: '30 turns x ~100k context' }],
      models: [{ key: { label: 'Opus 5.5', window: 'std', effort: 'medium' }, cli: 'claude', runs: 2, turns: 30, ctx_mean: 1e5, usd: 0.6, pct, per_done: 0.3, outcomes }] } });
  const api = { billing: { type: 'api', usd: 3, cap: 20, runs: 2, ended_usd: 3, live_usd: 0 } }, SHARE = /of (the |your )?week\b|weekly (share|Claude)|claude\.ai usage page|Claude %/i;
  for (const sub of [null, 'lane', 'stage', 'cli', 'day', 'checkins', 'tokens']) { assert.match(words(sub, part), SHARE, `${sub}: a plan's page shows it`); assert.doesNotMatch(words(sub, part, api), SHARE, `${sub}`); }
  // dollars stood here for a run that the total beside the card counts among those "that recorded no cost": these are its tokens at list price
  assert.match(words(null, part, api), /Top 5 spenders last 7 days · \$ at list price RUN-7 build S1 done \$0\.60 · 3\.0M cache read .*Check-ins details 2 in 24 h · 2\.0 a day · 60 s each/);
  assert.match(words(null, part), /Top 5 spenders last 7 days RUN-7 build S1 done ~0\.30 % /, 'a plan shows its share of the week, no $');
  assert.match(words('checkins', part, api), /last 24 h 2 check-ins · 3\.0M cache read · 10k cache write check-ins per day 2\.0 \(14 in 7\.0 days\) · 60 s each on average per check-in, on average 3\.0M cache read · 10k cache write · 10 input · 5k output/);
  assert.match(words('tokens', part, api), /none weekly: API billing has no weekly limit Tokens the runs Norn started, the last 7 days rolling 7 days 2 runs · 3\.0M cache read last 24 h 1 run · 1\.0M cache read Claude tokens 2 runs /);
  assert.match(words('lane', part, api), /By lane .* input output Codex tokens Antigravity \/ other tokens build 2 claude 3\.0M 10k 0k 5k - -/);
});

// it read "88 runs · 9 merges into main" in a week in which main got 14: three were made by hand that day
test('Spend: Lane and stage counts the merges that its runs\' work landed in, and says so', () => {
  const head = merged => words('stage', fixed({ week: { window: 'rolling', totals: { runs: 88, pct: null, merged }, counts: null, rows: [] } }), { billing: { type: 'api' } }).match(/Lane and stage (last 7 days .*?) lane stage runs/)[1];
  assert.equal(head(9), 'last 7 days · 88 runs · 9 merges of their work into main');
  assert.equal(head(1), 'last 7 days · 88 runs · 1 merge of their work into main');
});

test('spendGroup: Claude types and % summed per key, Codex / provider tokens apart, executors listed', () => {
  const rows = [
    { lane: 'gen', stage: 'S1', executor: 'claude', day: 'd1', family: 'claude', runs: 2, running: 1, tokens: 160, cache_read: 100, cache_create: 10, input: 0, output: 50, weighted: 2850, pct: 0.5 },
    { lane: 'gen', stage: 'S2', executor: 'claude', day: 'd2', family: 'claude', runs: 1, running: 0, tokens: 40, cache_read: 40, cache_create: 0, input: 0, output: 0, weighted: 40, pct: 0.25 },
    { lane: 'gen', stage: 'S2', executor: 'codex-sol', day: 'd2', family: 'codex', runs: 1, running: 0, tokens: 7000, cache_read: null, cache_create: null, input: null, output: null, weighted: null, pct: null },
    { lane: 'gen', stage: 'S2', executor: 'glm', day: 'd2', family: 'provider', runs: 1, running: 0, tokens: 20, cache_read: 10, cache_create: 0, input: 5, output: 5, weighted: 360, pct: null },
  ];
  const [g] = spendGroup(rows, ['lane']);
  assert.deepEqual([g.lane, g.runs, g.running, g.cache_read, g.output, g.pct, g.codex, g.provider], ['gen', 5, 1, 140, 50, 0.75, 7000, 20]);
  assert.deepEqual(g.executors, ['claude', 'codex-sol', 'glm']);
  assert.deepEqual(spendGroup(rows, ['lane', 'stage']).map(x => x.stage), ['S1', 'S2'], 'sorted by % first');
  assert.equal(spendGroup(rows.slice(2, 3), ['lane'])[0].pct, null, 'no Claude row: no %');
});

// usage-context S1b (RM-a-102): the Spend page prices an ended Claude run from its session in the account cache, the one source norn usage
// reads - its runs $ is norn usage's on the same state (onSession: a call inside RUN-1's span)
test('Spend: the page\'s runs $ is norn usage\'s - an ended Claude run is its session in the account cache', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, pd = path.join(f.root, 'claude-projects');
    onSession(f, 'RUN-1', SID, crOnly(50e6));
    assert.ok((await f.app.accountRefresh()).ok);
    const p = (await f.get('/api/usage?project=kestrel')).data.parts[0];
    const u = usageWeek([{ project: 'kestrel', items: Object.values(loadState(S).items), dlvs: [] }], { now: Date.parse(p.now), projectsDir: pd, accountFile: path.join(S, 'account-usage.json') });
    assert.ok(Math.abs(u.outside.runs.usd - 10) < 1e-9, `norn usage: RUN-1's span of its session, 50M Opus 5.5 cache reads = $10 (${u.outside.runs.usd})`);
    assert.ok(Math.abs(p.totals.claude.usd - u.outside.runs.usd) < 1e-9, `the page's runs $ ${p.totals.claude.usd} = norn usage's`);
    assert.ok(Math.abs(p.week.models.reduce((a, m) => a + m.usd, 0) - u.outside.runs.usd) < 1e-9, 'its key rows too');
  } finally { await f.done(); }
});

test('/api/usage account headline (META-OPS-R3): never scanned inline - a background refresh writes the cache, the view reads it', async () => {
  const f = await fixture();
  try {
    const now = new Date().toISOString(), fresh = path.join(f.root, 'claude-projects', 'C--fx-wt', 'interactive.jsonl');
    fs.writeFileSync(fresh, JSON.stringify({ type: 'assistant', timestamp: now, requestId: 'rq', message: { id: 'mx', model: 'claude-opus-5-5',
      usage: { cache_read_input_tokens: 409000000, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 0 } } }) + '\n');
    const a = (await f.get('/api/usage?project=kestrel')).data;
    assert.equal(a.parts[0].headline.source, 'runs', 'no cache yet: the runs headline'); assert.equal(a.parts[0].account, null);
    assert.equal(a.account_refresh.running, true, 'the first view starts the background refresh');
    const done = await f.app.accountRefresh();
    assert.ok(done.ok && done.files >= 1 && Number.isFinite(done.ms));
    const b = (await f.get('/api/usage?project=kestrel&days=6')).data, p = b.parts[0];
    assert.equal(p.headline.source, 'account');
    assert.ok(p.account.cache_read >= 409000000 && p.account.usd >= 81.8 - 1e-9 && Math.abs(p.headline.pct - p.account.usd / 8.18) < 1e-9);
    assert.ok(Number.isFinite(p.account.age_s) && b.account_refresh.last.ok);
    const html = renderTab('spend', { ...b, sub: 'tokens' }, { project: 'kestrel' });
    for (const s of ['id="spend-account"', 'outside runs (interactive)', 'account, since the weekly reset', 'cache age']) assert.ok(html.includes(s), s);
    const na = renderTab('spend', { ...a, sub: 'tokens' }, { project: 'kestrel' });
    assert.ok(na.includes('account: n/a'), 'no account number: n/a + the runs headline');
  } finally { await f.done(); }
});

// usage-context S7d (RM-a-102): the Agent CLI view lists each CLI's key rows (usageweek cellSum by runKey: model version x window x
// effort) under the executor table - one row per key, grouped under the CLI whose plan runs that model
// "3 runs" stood beside "1 done · 0 stopped · 1 handoff": a run that crashed, or that the nudge ended, was in none of the three
test('Spend: the Agent CLI view shows Opus 5.5 std high and xhigh as two rows under claude; how the runs ended adds up to the runs, there and per stage', async () => {
  const f = await fixture();
  try {
    const run = (effort, cr, outcome = 'done') => { const sid = `key-${cr}`, r = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'keys', stage: 'S1', model: 'claude-opus-5-5', effort, session_id: sid } });
      onSession(f, r.id, sid, crOnly(cr)); record(f.pa.state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 0, outcome, model: 'claude-opus-5-5' } }); };
    run('high', 2e6); run('xhigh', 6e6); run('xhigh', 1e6); run('xhigh', 5e5, 'crash'); assert.ok((await f.app.accountRefresh()).ok);
    const d = await loadTab('spend', 'kestrel', getter(f)), w = d.parts[0].week;
    const ks = w.models.filter(m => m.key.label === 'Opus 5.5');
    assert.deepEqual(ks.map(m => [m.cli, m.key.window, m.key.effort, m.runs]).sort(), [['claude', 'std', 'high', 1], ['claude', 'std', 'xhigh', 3]]);
    assert.deepEqual(Object.keys(ks[0]).sort(), ['cli', 'ctx_mean', 'key', 'outcomes', 'pct', 'per_done', 'running', 'runs', 'turns', 'usd'], 'only what the view shows');
    const html = renderTab('spend', { ...d, sub: 'cli' }, { project: 'kestrel' }), txt = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    assert.ok(html.includes('id="spend-executor"') && html.includes('id="spend-keys"'), 'the executor table, then the key rows');
    const keys = html.slice(html.indexOf('id="spend-keys"')), rows = [...keys.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(m => txt(m[1]));
    const at = rows.indexOf('claude'), opus = rows.slice(at + 1).filter(r => r.startsWith('Opus 5.5'));
    assert.ok(at > 0, 'a claude group row: ' + rows.join(' | '));
    assert.equal(opus.length, 2, opus.join(' | '));
    assert.match(opus.find(r => / high /.test(r)), /^Opus 5\.5 std high 1 .* 1 done · 0 stopped · 0 handoff$/);
    assert.match(opus.find(r => / xhigh /.test(r)), /^Opus 5\.5 std xhigh 3 .*\$1\.50 .*\$0\.75 2 done · 0 stopped · 0 handoff · 1 other$/);
    assert.equal(rows.at(-1), '- std - 2 1 live - - - - - 0 done · 1 stopped · 0 handoff', 'the run still at work is named beside the count, as per stage');
    assert.match(txt(renderTab('spend', { ...d, sub: 'stage' }, { project: 'kestrel' })), / keys S1 4 .*? 3 done · 0 stopped · 0 handoff · 1 other 0 /);
  } finally { await f.done(); }
});

// "other providers 0 runs · 0k tokens" stood beside five runs of a CLI that reports no tokens, and that CLI's own row read 0k four times
test('Spend: a CLI that reports no tokens has its runs counted and its tokens said not known, never 0k', async () => {
  const f = await fixture();
  try {
    onSession(f, 'RUN-1', SID, crOnly(2e6)); assert.ok((await f.app.accountRefresh()).ok);
    for (const stage of ['R1', 'R2']) { const r = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'cli', executor: 'grok', lane: 'reviews', stage, model: 'gpt-6.3-astra' } });
      record(f.pa.state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 0, outcome: 'done' } }); }
    const d = await loadTab('spend', 'kestrel', getter(f)), txt = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), view = sub => renderTab('spend', { ...d, sub }, { project: 'kestrel' });
    const rows = (sub, id) => { const h = view(sub), t = h.slice(h.indexOf(`id="${id}"`)); return [...t.slice(0, t.indexOf('</table>')).matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map(m => txt(m[1])); };
    assert.equal(rows('cli', 'spend-executor').find(r => r.startsWith('grok')), 'grok 2 grok - - - - - - -');
    assert.equal(rows('lane', 'spend-lane').find(r => r.startsWith('reviews')), 'reviews 2 grok - - - - - - -');
    assert.match(rows('stage', 'spend-stage').find(r => r.startsWith('reviews R1')), /^reviews R1 1 - - - - - 1 done/);
    assert.match(txt(view('tokens')), /other providers 2 runs · tokens not known \(/);
    const all = d.parts[0].rows.reduce((a, r) => a + r.runs, 0);
    assert.match(txt(view(null)), new RegExp(`\\b${all} runs · since the weekly reset`), 'the runs tile counts them');
  } finally { await f.done(); }
});

// S7e (RM-a-102): a model reading whose rate comes from an older week's calibration (status state 'stale') shows a stale chip beside
// that model on the guard row and in the Forecast card; a fresh one shows none
test('Spend: the guard row shows stale beside a model calibrated in an older week, and the forecast card too', async () => {
  const txt = h => h.replace(/<[^>]+>/g, ''), m = (state, reading) => ({ family: 'fable', label: 'Fable', state, reading, rated: true, ...(state === 'stale' ? { stale: true } : {}), calib_pct: 40, calib_at: '2026-11-20T09:00Z' });
  const shows = async models => {
    const f = await fixture({ reading: { weekly: 78, models } });
    try {
      fs.rmSync(path.join(f.root, 'live-usage.json'));   // the weekly is the reading's, not a live figure
      const get = getter(f), strip = await get('/api/strip?project=kestrel');
      const spend = renderTab('spend', await loadTab('spend', 'kestrel', get), { project: 'kestrel', strip });
      return { u: strip.usage, guard: spend.match(/id="spend-guard">.*?<\/div>/)[0], fc: forecastCard({ weekly: 78, stop: 95, rate: 0.1, cap: 0.43, reset: null, line: 'x' }, Date.now(), strip.usage.models) };
    } finally { await f.done(); }
  };
  const s = await shows([m('stale', 3), { ...m('ok', 83), family: 'opus', label: 'Opus' }]);
  assert.deepEqual(s.u.models, [{ family: 'fable', label: 'Fable', pct: 3, stale: true }, { family: 'opus', label: 'Opus', pct: 83 }]);
  assert.match(txt(s.guard), /guard · 78\.0 % weekly · Fable 3\.0 % stale · Opus 83\.0 % of 95 %/);
  assert.equal((s.guard.match(/class="chip warn">stale</g) || []).length, 1, 'the chip on Fable only');
  assert.match(txt(s.fc), /Fable ~3\.0 % of the 95 % stop stale/); assert.equal((s.fc.match(/class="chip warn">stale</g) || []).length, 1);
  const ok = await shows([m('ok', 83)]);
  assert.doesNotMatch(ok.guard + ok.fc, /stale/);
});

// rate-override S3 (DEC-b-200): the Forecast card's rate row keeps the measured rate over the cap and says who lifted the hold until when
// (forecastOf's lift); no lift = no such words
test('Spend: the forecast card\'s rate row says the hold is lifted, by whom and until when, beside the true rate', () => {
  const txt = h => h.replace(/<[^>]+>/g, ''), now = Date.parse('2026-12-08T15:00:00Z'), until = '2026-12-08T16:35:00Z';
  const f = { weekly: 40, stop: 95, rate: 0.9, cap: 0.43, over: true, rateOk: true, lift: { by: 'dashboard', until }, reset: null, line: 'x' };
  const fc = forecastCard(f, now);
  assert.match(txt(fc), new RegExp(`0\\.90 %/h of the [\\d.]+ %/h cap · hold lifted by dashboard until ${fmtTime(until, now)}`));
  assert.match(fc, /class="bar hot"/, 'the measured rate is still over the cap');
  assert.doesNotMatch(txt(forecastCard({ ...f, lift: null, rateOk: false }, now)), /lifted/);
});

// usage-context S1c (DEC-b-510): the outside figure split as norn usage splits it - hand sessions (a project's folders, on no run), Norn chat
// (the thread's segment sessions) and elsewhere (no project's folder) - from the same account cache and window
test('Spend: the outside line shows hand sessions, Norn chat and elsewhere, summing to the outside figure', async () => {
  // usage-week S1 (CI 48256110815): the week begins 2 h ago, before the sessions (1 h ago): budget0's Wednesday 08:00 reset left them out
  // from the runner's Wednesday 08:00 to 09:00
  const f = await fixture({ budget: { reset: localReset(Date.now() - 2 * 3600e3) } });
  try {
    const pd = path.join(f.root, 'claude-projects'), folder = p => path.resolve(p).split(path.sep).join('/').replace(/[^A-Za-z0-9]/g, '-'), at = new Date(Date.now() - 3600e3).toISOString();
    const put = (dir, sid, cr) => { fs.mkdirSync(path.join(pd, dir), { recursive: true }); fs.writeFileSync(path.join(pd, dir, sid + '.jsonl'), JSON.stringify({ type: 'assistant', timestamp: at,
      requestId: 'rq-' + sid, effort: 'high', message: { id: 'm-' + sid, model: 'claude-opus-5-5', usage: crOnly(cr) } }) + '\n'); };
    put(folder(f.pa.root), 'hand-s', 10e6); put(folder(path.join(f.pa.state, 'chat')), 'chat-s', 20e6); put('C--elsewhere', 'away-s', 30e6);
    fs.mkdirSync(path.join(f.pa.state, 'chat'), { recursive: true });
    fs.writeFileSync(path.join(f.pa.state, 'chat', 'thread.jsonl'), JSON.stringify({ ts: at, seg: 1, kind: 'segment', n: 1, session_id: 'chat-s', executor: 'claude', model: 'claude-opus-5-5', effort: 'high', why: 'first' }) + '\n');
    onSession(f, 'RUN-1', SID, crOnly(1e6));
    assert.ok((await f.app.accountRefresh()).ok);
    const d = await loadTab('spend', 'kestrel', getter(f)), out = d.parts[0].account.outside, s = out.split;
    assert.deepEqual([s.hand, s.chat, s.elsewhere].map(x => Math.round(x * 1e6) / 1e6), [2, 4, 6], 'Opus 5.5 cache reads at $0.2 / M');
    assert.ok(Math.abs(s.hand + s.chat + s.elsewhere - out.usd) < 1e-9, `hand + chat + elsewhere = the outside figure ${out.usd}`);
    const html = renderTab('spend', { ...d, sub: 'tokens' }, { project: 'kestrel' }).replace(/<[^>]+>/g, '');
    assert.match(html, /outside runs \(interactive\).*hand sessions \$2\.00 · Norn chat \$4\.00 · elsewhere \$6\.00/s);
  } finally { await f.done(); }
});

// usage-context S1d (DEC-b-525): the account cache keeps 10 days, so a Claude run that started before it is unpriced; where the page's window
// reaches past it (a 30-day rolling window) its window line names where the prices start and the runs left out; inside it, nothing
test('Spend: a window that reaches past the account cache names the price window\'s start and the runs before it', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, ts = d => new Date(Date.now() - d * 86400000).toISOString(), data = { kind: 'worker', executor: 'claude', model: 'claude-opus-5-5', lane: 'seabed', session_id: 'old-s' };
    fs.appendFileSync(path.join(S, 'runs.jsonl'), [{ seq: 9001, ts: ts(15), id: 'RUN-90', ev: 'start', data }, { seq: 9002, ts: ts(14.9), id: 'RUN-90', ev: 'end', data: { exit: 0, outcome: 'done' } }]
      .map(e => JSON.stringify({ v: 1, kind: 'run', by: 'launcher', run: null, ...e })).join('\n') + '\n');
    onSession(f, 'RUN-1', SID, crOnly(1e6));
    assert.ok((await f.app.accountRefresh()).ok);
    const wide = (await f.get('/api/usage?project=kestrel&days=30')).data, p = wide.parts[0];
    assert.equal(p.priced?.before, 1, 'RUN-90 (15 d ago) started before the cache\'s 10 days');
    assert.ok(Math.abs(Date.parse(p.priced.from) - (Date.parse(p.account.at) - 10 * 86400000)) < 1000, p.priced.from);
    const html = renderTab('spend', { ...wide, sub: 'tokens' }, { project: 'kestrel' });
    assert.match(html, /id="spend-summary">.*priced from [^<]*; 1 run before it unpriced/s);
    const near = (await f.get('/api/usage?project=kestrel&days=7')).data;
    assert.equal(near.parts[0].priced, null, 'a window inside the cache: no note');
    assert.doesNotMatch(renderTab('spend', { ...near, sub: 'tokens' }, { project: 'kestrel' }), /priced from/);
  } finally { await f.done(); }
});

// savings S2 (RM-b-23, SAVINGS.md 7.2-7.5): the hand-off savings the tick stored (<state>/savings.json, savings.mjs storeSavings) - a read,
// never a replay in the request. Q-b-14: the net shown as it is, the check-in cost beside it, even when negative.
const unit = (key, sessions, actual, plain, saved, peak, pp) => ({ key, lane: key.split(' | ')[0], stage: key.split(' | ')[1], sessions, runs: [], actual_usd: actual, plain_usd: plain,
  plain_low: plain - 1, plain_high: plain + 2, saved_usd: saved, peak, plain_peak: pp });
const reading = (project, net) => ({ now: new Date().toISOString(), since: new Date(Date.now() - 7 * 86400000).toISOString(), days: 7, window: 'rolling', method: SAVINGS_METHOD,
  projects: [{ project, runs: 97, actual_usd: 130.1, cli_usd: 131, priced_ratio: 0.993, plain: { low: 133, central: 147, high: 159 }, saved: { low: 3, central: 17, high: 29 },
    checkins: { ticks: 86, usd: 21.84 }, net, what_if: { lane: { low: 741, high: 1472 }, all: { low: 900, high: 2100 }, a: [570000, 967000] },
    units: [unit('seabed | S1', 3, 4, 5.5, 1.5, 90000, 200000), unit('render | S2', 4, 10.12, 19.98, 9.86, 160000, 537000), unit('reef | S1', 1, 2, 2, 0, 50000, 50000)],
    counts: { pieces: 5, chained: 2, auto_resumes: 28, refused: { cap: 1 }, slop_resumes: 2, orders: { no_new_step: 1, handoff: 3 }, alarms: { raised: 1, ruled: {} } }, unmeasured: 2 }] });
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('Spend: the page\'s head carries one line - hand-offs, last 7 days: saved about $X ($a to $b) · check-ins cost $c · net about $n, the net in the warning colour when negative', async () => {
  const f = await fixture();
  try {
    const get = getter(f);
    fs.writeFileSync(path.join(f.pa.state, 'savings.json'), JSON.stringify(reading('kestrel', { low: -19, central: -5, high: 7 })));
    const d = await loadTab('spend', 'kestrel', get);
    assert.equal(d.parts[0].savings.saved.central, 17, '/api/usage carries the stored reading');
    const page = renderTab('spend', d, { project: 'kestrel' }), line = page.match(/<p [^>]*id="spend-saved"[^]*?<\/p>/)?.[0];
    assert.ok(line, 'the line under the title');
    assert.ok(page.indexOf('id="spend-head"') < page.indexOf('id="spend-saved"') && page.indexOf('id="spend-saved"') < page.indexOf('id="spend-p-kestrel"'), 'between the title line and the tiles');
    assert.match(text(line), /^Hand-offs, last 7 days: saved about \$17 \(\$3 to \$29\) · check-ins cost \$21\.84 · net about -\$5 \(-\$19 to \+\$7\)/);
    assert.match(line, /<b class="spend-neg">-\$5<\/b>/, 'a negative net in the warning colour, never hidden');
    assert.match(line, /data-act="sub" data-sub="saved"/, 'the line opens the Saved view');
    assert.match(fs.readFileSync(path.join(HERE_CSS, 'spend.css'), 'utf8'), /\.spend-neg\{color:var\(--warn\)/);
    fs.writeFileSync(path.join(f.pa.state, 'savings.json'), JSON.stringify(reading('kestrel', { low: 1, central: 12, high: 25 })));
    const pos = renderTab('spend', { ...d, parts: [{ ...d.parts[0], savings: (await loadTab('spend', 'kestrel', get)).parts[0].savings }] }, { project: 'kestrel' });
    assert.match(text(pos), /net about \+\$12 \(\+\$1 to \+\$25\)/); assert.doesNotMatch(pos, /spend-neg/);
  } finally { await f.done(); }
});

// a reading of five days ago stood there word for word as one of this hour, above By lane's $ for the same check-ins, counted now
test('Spend: the hand-offs line says when the tick read it', () => {
  const [x] = reading('x', { low: -19, central: -5, high: 7 }).projects, front = (at, o) => words(null, fixed({ savings: { ...x, days: 7, at, ...o } }));
  assert.match(front('2026-12-23T19:43:16.144Z'), /Hand-offs, last 7 days: saved about \$17 \(\$3 to \$29\) · check-ins cost \$21\.84 · net about -\$5 \(-\$19 to \+\$7\) · read 19:43 details /);
  assert.match(front('2026-12-18T19:43:16.144Z'), / net about -\$5 \(-\$19 to \+\$7\) · read 12-18 19:43 details /);
  assert.match(front('2026-12-18T19:43:16.144Z', { runs: 0 }), /Hand-offs, last 7 days: no ended work run with a transcript · not measured \(2\) · read 12-18 19:43 /);
});

test('Spend: the Saved chip opens the table per lane and stage, largest saving first, the what-if as one labelled sentence, counted, not priced, and the method fold-out', async () => {
  const f = await fixture();
  try {
    fs.writeFileSync(path.join(f.pa.state, 'savings.json'), JSON.stringify(reading('kestrel', { low: -19, central: -5, high: 7 })));
    const d = await loadTab('spend', 'kestrel', getter(f)), v = renderTab('spend', { ...d, sub: 'saved' }, { project: 'kestrel' });
    assert.match(v, /data-sub="saved" aria-pressed="true"/, 'a drawer chip, on');
    assert.ok(v.includes('id="spend-saved-view"'));
    const rows = [...v.matchAll(/<tr class="spend-unit"[^]*?<\/tr>/g)].map(m => text(m[0]));
    assert.deepEqual(rows.map(r => r.split(' ')[0]), ['render', 'seabed'], 'units of 2+ sessions, the largest saving first');
    assert.match(rows[0], /^render S2 4 \$10\.12 \$19\.98 \(\$18\.98 to \$21\.98\) \$9\.86 160k \/ 537k$/);
    assert.match(text(v), /1 unit of one session: none: no hand-off/);
    assert.match(text(v), /The work cost \$130\.10 in 97 runs\. Run as one plain session per task, with no hand-off, the same model calls would have cost about \$147 \(\$133 to \$159\)\./);
    const wi = text(v).match(/What if[^.]*\./g) || [];
    assert.equal(wi.length, 1, 'the what-if is one sentence');
    assert.match(wi[0], /^What if \(not a saving Norn made\): one plain session per lane would have cost \$741 to \$1472 more; one for the whole project \$900 to \$2100 more \(compacting at 570k to 967k\)\.$/);
    assert.match(text(v), /Counted, not priced: 28 auto-resumes after a hand-off · resumes refused 1 cap · 2 sent back by the slop check .* · 5 pieces of work, 2 continued in a later run /);
    assert.match(text(v), /not measured \(2\): no transcript/);
    // beside "The work cost $130.10 in 97 runs" a ratio over other runs reads as wrong: 1.000 stood next to two sums 4 % apart
    assert.match(text(v), /0\.993 priced \/ CLI cost, both over the runs with a CLI cost of their own · the CLI's own figure \$131\.00/);
    assert.match(v, /<details class="spend-method"><summary>How this is estimated<\/summary><p class="small">saved = the cost of the same work/);
    for (const s of ['about', ' to ']) assert.ok(text(v).includes(s), s);
  } finally { await f.done(); }
});

test('Spend: no savings.json = not measured yet (the tick writes it), never a zero', async () => {
  const f = await fixture();
  try {
    const d = await loadTab('spend', 'kestrel', getter(f));
    assert.equal(d.parts[0].savings, null);
    const page = renderTab('spend', d, { project: 'kestrel' }), v = renderTab('spend', { ...d, sub: 'saved' }, { project: 'kestrel' });
    assert.match(text(page.match(/<p [^>]*id="spend-saved"[^]*?<\/p>/)[0]), /^Hand-offs: not measured yet \(the tick writes it\)$/);
    assert.match(text(v), /Not measured yet \(the tick writes it\)\./);
    assert.doesNotMatch(text(page) + text(v), /saved about \$0|\$0\.00/);
  } finally { await f.done(); }
});

// SAVINGS.md 7.5: the head line wraps, the figures make a 2 x 2 grid, the lane table stacks; nothing scrolls sideways (a page test: CI runs it)
test('Spend at 390 px: the savings line and the Saved view scroll nothing sideways', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    fs.writeFileSync(path.join(f.pa.state, 'savings.json'), JSON.stringify(reading('kestrel', { low: -19, central: -5, high: 7 })));
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const sub of ['', '&sub=saved']) {
      await pg.go(`${f.url}/?project=kestrel&tab=spend${sub}`, 60000);
      assert.ok(await pg.until(`!!document.querySelector('#spend-saved')${sub ? ` && !!document.querySelector('#spend-saved-view')` : ''}`, 60000), `painted: ${sub || 'page'}`);
      assert.equal(Number(await pg.ev('document.documentElement.scrollWidth')), 390, `no sideways scroll: ${sub || 'page'}`);
    }
  } finally { await pg.close(); await f.done(); }
});
