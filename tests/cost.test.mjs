// META-OPS-R1 #7 cost per lane: tokens by type per run (ended = its session in the account cache, none = unpriced; running = live transcript tail), the
// priced roll-up per lane / stage / executor / day (usage-priced S1: tokens x their model's list price / usd_per_pct), the check-in
// baseline, and the ended-run memo. Temp dirs only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fromUsage, transcriptUsage, usageOfRun, primeUsage, costRollup, runsTotal, weekStart, WEIGHTS, refreshAccountUsage, sessionUsage } from '../engine/lib/cost.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const tmp = () => mkTmp('meta-cost-');
process.env.TZ = 'UTC';   // a run's day is this PC's (clock.mjs localDay): pin the zone these expectations are written in
const u = (cr, cc, inp, out, split) => ({ cache_read_input_tokens: cr, cache_creation_input_tokens: cc, input_tokens: inp, output_tokens: out,
  ...(split ? { cache_creation: { ephemeral_5m_input_tokens: split[0], ephemeral_1h_input_tokens: split[1] } } : {}) });
const line = (id, req, usage, ts = '2026-11-08T10:00:00.000Z', model = 'claude-opus-5-5') => JSON.stringify({ type: 'assistant', timestamp: ts, requestId: req,
  message: { id, model, role: 'assistant', content: [], usage } }) + '\n';
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''}: ${a} != ${b}`);
// list $ per million tokens (engine/presets/prices/claude.json): Opus 5.5 input 4 / output 20 / cache read 0.2, Fable 5.2 8 / 40 / 0.2,
// Sonnet 5.5 cache read 0.1; a cache write = input x 1.25 (5 min) or x 2 (1 h, also an unsplit write)
const OPUS = (cr, cc, inp, out, c5 = 0) => (cr * 0.2 + c5 * 4 * 1.25 + (cc - c5) * 4 * 2 + inp * 4 + out * 20) / 1e6;

test('fromUsage: four token types, the relative weight, and usd = each type x its model\'s list price (unsplit cache writes = 1 h)', () => {
  assert.deepEqual(WEIGHTS, { cache_read: 1, cache_create_5m: 12.5, cache_create_1h: 20, input: 10, output: 50 });
  const t = fromUsage(u(100, 10, 2, 3, [4, 6]), 'claude-opus-5-5');
  assert.deepEqual({ ...t, usd: 0 }, { cache_read: 100, cache_create: 10, input: 2, output: 3, thinking: 0, weighted: 100 + 4 * 12.5 + 6 * 20 + 20 + 150, usd: 0 });
  near(t.usd, OPUS(100, 10, 2, 3, 4), 'opus: cache read + 5 min write + 1 h write + input + output');
  near(fromUsage(u(100, 10, 2, 3, [4, 6]), 'claude-fable-5-2').usd, (100 * 0.2 + 4 * 8 * 1.25 + 6 * 8 * 2 + 2 * 8 + 3 * 40) / 1e6, 'fable: its own prices');
  assert.equal(fromUsage(u(100, 10, 2, 3)).weighted, 100 + 200 + 20 + 150);
  near(fromUsage(u(100, 10, 2, 3)).usd, OPUS(100, 10, 2, 3), 'no model: the default (opus 5.5); an unsplit write at 1 h');
  assert.deepEqual(fromUsage({}), { cache_read: 0, cache_create: 0, input: 0, output: 0, thinking: 0, weighted: 0, usd: 0 });
});

// usage-context S7c (PLAN-effort 3.3): thinking is a split of output, priced as output - shown apart, never added a second time
test('thinking is shown apart and the weighted / $ total is unchanged', () => {
  const plain = fromUsage(u(100, 10, 2, 1000), 'claude-opus-5-5'), split = fromUsage({ ...u(100, 10, 2, 1000), output_tokens_details: { thinking_tokens: 600 } }, 'claude-opus-5-5');
  assert.equal(split.thinking, 600); assert.equal(plain.thinking, 0);
  assert.equal(split.output, 1000, 'output keeps its thinking'); assert.equal(split.weighted, plain.weighted); near(split.usd, plain.usd, 'the $ total');
  assert.equal(fromUsage({ ...u(0, 0, 0, 10), output_tokens_details: { thinking_tokens: 50 } }).thinking, 10, 'never more than the output');
  const d = tmp(), f = path.join(d, 't.jsonl');
  fs.writeFileSync(f, line('m1', 'r1', { ...u(10, 0, 0, 100), output_tokens_details: { thinking_tokens: 40 } }) + line('m2', 'r2', u(10, 0, 0, 100)));
  assert.equal(transcriptUsage(f, new Map()).tokens.thinking, 40, 'a transcript sums it');
});

test('transcriptUsage: main + subagents, deduped on message id + request id, only appended bytes parsed', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'sid.jsonl');
    fs.writeFileSync(f, line('m1', 'r1', u(1000, 100, 1, 10)) + line('m1', 'r1', u(1000, 100, 1, 10)) + '{"type":"user"}\n' + line('m2', 'r2', u(2000, 0, 1, 20)));
    fs.mkdirSync(path.join(d, 'sid', 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(d, 'sid', 'subagents', 'agent-a1.jsonl'), line('s1', 'q1', u(300, 30, 0, 3)));
    const cache = new Map();
    const a = transcriptUsage(f, cache);
    assert.deepEqual({ ...a.tokens, usd: 0 }, { cache_read: 3300, cache_create: 130, input: 2, output: 33, thinking: 0, weighted: 3300 + 130 * 20 + 20 + 33 * 50, usd: 0 });
    near(a.tokens.usd, OPUS(3300, 130, 2, 33), 'each message at its model');
    assert.ok(a.bytesRead > 0);
    const b = transcriptUsage(f, cache);
    assert.equal(b.bytesRead, 0, 'nothing appended: nothing re-read');
    assert.equal(b.tokens.cache_read, 3300);
    fs.appendFileSync(f, line('m3', 'r3', u(500, 0, 0, 0)));
    const c = transcriptUsage(f, cache);
    assert.equal(c.tokens.cache_read, 3800);
    assert.ok(c.bytesRead > 0 && c.bytesRead < a.bytesRead, 'only the appended line');
    assert.equal(transcriptUsage(path.join(d, 'missing.jsonl'), cache), null);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// fold-shaped runs (records.mjs loadState): created / updated / data / end / history
const NOW = Date.parse('2026-11-08T12:00:00Z');
const at = h => new Date(NOW - h * 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
function run(id, h, data, end, state = end ? 'exited' : 'running', dur_s = 120) {
  const created = at(h), r = { id, kind: 'run', state, created, updated: created, data, history: [{ ev: 'start', ts: created }] };
  if (end) { const ts = new Date(Date.parse(created) + dur_s * 1000).toISOString(); r.end = end; r.updated = ts; r.history.push({ ev: 'end', ts }); }
  return r;
}
// usage-context S1b: an ended Claude run is priced from its session in the account cache only. Each run's usage here becomes its session's
// one call (a transcript named by the run id, a second after its start), the cache refreshed over them; the run keeps no end.usage (none is read)
function onAccount(runs) {
  const d = tmp(), wt = path.join(d, 'projects', 'C--wt'), cacheFile = path.join(d, 'state', 'account-usage.json');
  fs.mkdirSync(wt, { recursive: true });
  for (const r of runs) {
    const e = r.end;
    if (!e?.usage || !('cache_read_input_tokens' in e.usage) || r.data?.kind === 'provider') continue;
    fs.writeFileSync(path.join(wt, r.id + '.jsonl'), line('m-' + r.id, 'q-' + r.id, e.usage, new Date(Date.parse(r.created) + 1000).toISOString(), e.model ?? 'claude-opus-5-5'));
    r.data = { ...r.data, session_id: r.id }; delete e.usage;
  }
  refreshAccountUsage({ projectsDir: path.join(d, 'projects'), cacheFile, now: NOW });
  return sessionUsage(cacheFile);
}

test('usageOfRun: Claude ended = its session in the account cache, running = live transcript; Codex totals only; provider own account; unknown unpriced', () => {
  const d = tmp();
  try {
    const pd = path.join(d, 'projects'), wt = path.join(pd, 'C--wt');
    fs.mkdirSync(wt, { recursive: true });
    fs.writeFileSync(path.join(wt, 'live-sid.jsonl'), line('m1', 'r1', u(700, 70, 1, 7)));
    const e1 = run('RUN-1', 3, { kind: 'worker', executor: 'claude', lane: 'gen' }, { usage: u(1000, 100, 10, 50) });
    const e2 = run('RUN-1F', 3, { kind: 'worker', executor: 'claude', lane: 'gen', model: 'opus' }, { usage: u(1000, 0, 0, 50), model: 'claude-fable-5-2' });
    const k = run('RUN-3', 2, { kind: 'worker', executor: 'claude', lane: 'gen' }, { usage: u(400, 0, 0, 4) }, 'killed');
    const o = { projectsDir: pd, codexDir: path.join(d, 'codex'), cache: new Map(), memo: new Map(), sessions: onAccount([e1, e2, k]) };
    const ended = usageOfRun(e1, o);
    assert.deepEqual({ ...ended, tokens: { ...ended.tokens, usd: 0 } }, { family: 'claude', src: 'session', tokens: { cache_read: 1000, cache_create: 100, input: 10, output: 50, thinking: 0, weighted: 1000 + 2000 + 100 + 2500, usd: 0 }, total: 1160, main: { calls: 1, cache_read: 1000, model: 'claude-opus-5-5' } });
    near(ended.tokens.usd, OPUS(1000, 100, 10, 50), 'each call at its own model');
    near(usageOfRun(e2, o).tokens.usd, (1000 * 0.2 + 50 * 40) / 1e6, 'an ended run at the model its calls ran on');
    const live = usageOfRun(run('RUN-2', 3, { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'live-sid' }), o);
    assert.equal(live.src, 'live'); assert.equal(live.tokens.cache_read, 700); assert.equal(live.total, 778);
    const killed = usageOfRun(k, o);
    assert.equal(killed.src, 'session', 'a killed run has no final json: its session still counts');
    assert.equal(killed.tokens.cache_read, 400);
    assert.deepEqual(usageOfRun(e1, { ...o, sessions: null }), { family: 'claude', src: null, tokens: null, total: null, why: 'no account cache' }, 'no cache: unpriced, said, no other measure');
    assert.deepEqual(usageOfRun(run('RUN-4', 2, { kind: 'codex', executor: 'codex-sol', lane: 'r' }, { tokens: 7000, usage: { tokens: 7000 } }), o),
      { family: 'codex', src: 'end', tokens: null, total: 7000 });
    const prov = usageOfRun(run('RUN-5', 2, { kind: 'provider', executor: 'glm', lane: 'r' }, { usage: u(10, 0, 5, 5) }), o);
    assert.equal(prov.family, 'provider'); assert.equal(prov.total, 20);
    assert.deepEqual(usageOfRun(run('RUN-6', 2, { kind: 'worker', executor: 'grok', lane: 'r' }, { outcome: 'done' }), o), { family: 'unknown', src: null, tokens: null, total: null });
    assert.deepEqual(usageOfRun(run('RUN-7', 2, { kind: 'worker', executor: 'claude', lane: 'r', session_id: 'nope' }, { outcome: 'done' }), o),
      { family: 'claude', src: null, tokens: null, total: null, why: 'no transcript left' });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// dash-speed S6: primeUsage reads a codex run's rollout on fs.promises; usageOfRun then answers the primed measure with no read (the
// rollout grown after the prime is not seen until the next prime), and an ended run's goes to the memo
test('primeUsage: a live codex run answers its primed measure, read again only by the next prime; an ended one is memoised', async () => {
  const d = tmp();
  try {
    const cx = path.join(d, 'codex'), day = path.join(cx, '2026', '11', '08'), ro = path.join(day, 'rollout-2026-11-08T10-00-00-cx-sid.jsonl');
    const tc = n => JSON.stringify({ type: 'event_msg', timestamp: '2026-11-08T10:00:01Z', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: n } } } }) + '\n';
    fs.mkdirSync(day, { recursive: true }); fs.writeFileSync(ro, tc(900));
    const o = { projectsDir: path.join(d, 'projects'), codexDir: cx, cache: new Map(), memo: new Map() };
    const live = run('RUN-C1', 1, { kind: 'codex', executor: 'codex-sol', lane: 'r' }), ended = run('RUN-C2', 2, { kind: 'codex', executor: 'codex-sol', lane: 'r' }, { codex_session: 'cx-sid' });
    live.end = { codex_session: 'cx-sid' };
    await primeUsage([live, ended], o);
    fs.appendFileSync(ro, tc(1500));
    assert.deepEqual(usageOfRun(live, o), { family: 'codex', src: 'live', tokens: null, total: 900 }, 'the primed measure: the growth is not read');
    assert.equal(o.memo.get(`RUN-C2@${ended.updated}`).total, 900, 'an ended run: measured once, into the memo');
    await primeUsage([live], o);
    assert.equal(usageOfRun(live, o).total, 1500, 'the next prime reads the growth');
    assert.equal(usageOfRun({ ...live, updated: 'later' }, o).total, 1500, 'a changed record: measured again (sync), not the primed entry');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// lane-collide S3 (SPEC 4A.6 resolve_tokens, duplicate_tokens): the totals of a set of runs - tokens (subagents included) and minutes
test('runsTotal: tokens and minutes over a set of runs; a run with no measure is counted, not guessed', () => {
  const d = tmp();
  try {
    const rs = [run('RUN-1', 3, { kind: 'worker', executor: 'claude', lane: 'gen' }, { usage: u(1000, 100, 10, 50) }, 'exited', 600),
      run('RUN-2', 3, { kind: 'codex', executor: 'codex-sol', lane: 'gen' }, { tokens: 7000 }, 'exited', 300),
      run('RUN-3', 3, { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'nope' }, { outcome: 'done' }, 'exited', 60)];
    const o = { projectsDir: path.join(d, 'projects'), codexDir: path.join(d, 'codex'), cache: new Map(), sessions: onAccount(rs) };
    const t = runsTotal(rs, o);
    assert.deepEqual(t, { runs: 3, tokens: 1160 + 7000, min: 16, unmeasured: 1 });
    assert.deepEqual(runsTotal([], o), { runs: 0, tokens: 0, min: 0, unmeasured: 0 });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('costRollup: rows per day / lane / stage / executor; a row\'s %-of-week = its priced spend / usd_per_pct; check-in baseline', () => {
  const runs = [
    run('RUN-1', 3, { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S1' }, { usage: u(1000, 100, 10, 50) }),
    run('RUN-2', 2, { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S1' }, { usage: u(3000, 0, 0, 100) }),
    run('RUN-3', 2, { kind: 'codex', executor: 'codex-sol', lane: 'render', stage: 'BANK' }, { tokens: 7000, usage: { tokens: 7000 } }),
    run('RUN-4', 1, { kind: 'checkin', executor: 'claude', lane: 'checkin' }, { usage: u(2000, 50, 1, 10) }, 'exited', 100),
    run('RUN-5', 30, { kind: 'checkin', executor: 'claude', lane: 'checkin' }, { usage: u(4000, 150, 3, 30) }, 'exited', 200),
    run('RUN-6', 24 * 8, { kind: 'worker', executor: 'claude', lane: 'old' }, { usage: u(9e6, 0, 0, 0) }),   // before the window
    run('RUN-7', 2, { kind: 'provider', executor: 'glm', lane: 'gen', stage: 'S1' }, { usage: u(10, 0, 5, 5) }),
    { id: 'Q-1', kind: 'question', created: at(1), data: {} },
  ];
  const sessions = onAccount(runs), r = costRollup(runs, { now: NOW, days: 7, usdPerPct: 0.001, project: 'kestrel', sessions });
  assert.equal(r.since, new Date(NOW - 7 * 86400000).toISOString());
  assert.ok(!r.rows.some(x => x.lane === 'old'), 'runs started before the window are out');
  const gen = r.rows.find(x => x.lane === 'gen' && x.executor === 'claude');
  assert.deepEqual([gen.project, gen.day, gen.stage, gen.family, gen.runs, gen.running], ['kestrel', '2026-11-08', 'S1', 'claude', 2, 0]);
  assert.deepEqual([gen.cache_read, gen.cache_create, gen.input, gen.output], [4000, 100, 10, 150]);
  const codex = r.rows.find(x => x.executor === 'codex-sol');
  assert.deepEqual([codex.family, codex.tokens, codex.pct, codex.cache_read, codex.usd], ['codex', 7000, null, null, null], 'Codex: totals only, its own plan');
  const prov = r.rows.find(x => x.executor === 'glm');
  assert.equal(prov.pct, null); assert.equal(prov.family, 'provider');
  // the calibration: a row's % = its list-price $ / usd_per_pct; the rows sum to the total
  const claude = r.rows.filter(x => x.family === 'claude'), usd = claude.reduce((a, x) => a + x.usd, 0);
  assert.equal(r.totals.claude.cache_read, claude.reduce((a, x) => a + x.cache_read, 0));
  near(gen.usd, OPUS(1000, 100, 10, 50) + OPUS(3000, 0, 0, 100), 'gen: both runs at list price');
  near(gen.pct, gen.usd / 0.001, 'a row: its $ / usd_per_pct');
  near(r.totals.claude.usd, usd); near(r.totals.claude.pct, usd / 0.001);
  near(claude.reduce((a, x) => a + x.pct, 0), usd / 0.001, 'row % sum to the calibrated total');
  assert.deepEqual(r.calib, { usd_per_pct: 0.001 }, 'the one calibration key; no cache-read mix, no weights');
  assert.equal(r.totals.codex.tokens, 7000); assert.equal(r.totals.provider.tokens, 20);
  // check-ins: their own block (the event-driven baseline): ticks / day over the window, per-tick means, the last 24 h
  const c = r.checkins;
  assert.equal(c.ticks, 2); assert.ok(Math.abs(c.ticks_per_day - 2 / 7) < 1e-12);
  assert.deepEqual([c.per_tick.cache_read, c.per_tick.cache_create, c.per_tick.input, c.per_tick.output], [3000, 100, 2, 20]);
  assert.equal(c.mean_s, 150);
  assert.deepEqual([c.last24h.ticks, c.last24h.cache_read, c.last24h.cache_create], [1, 2000, 50]);
  near(c.last24h.pct, OPUS(2000, 50, 1, 10) / 0.001, 'the last 24 h of check-ins: priced');
  near(c.per_tick.pct * 2, claude.filter(x => x.lane === 'checkin').reduce((a, x) => a + x.pct, 0));
  assert.equal(r.cost.runs, 6, 'counted: the window\'s runs, as the rows have them, not every run on record'); assert.ok(Number.isFinite(r.cost.ms));
  assert.equal(costRollup(runs, { now: NOW, days: 7, usdPerPct: null, sessions }).totals.claude.pct, null, 'no calibration: no %');
});

// A queued start is recorded, and the run that takes it gets an id of its own: with both counted a week showed 726 "runs" for the 559 that ran
test('costRollup: a queue entry (waiting, withdrawn or filled) is no run: in no row, no total and not "not measured"', () => {
  const d = { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S1' };
  const runs = [run('RUN-1', 3, d, null, 'filled'), run('RUN-2', 3, { ...d, from_queue: 'RUN-1' }, { usage: u(1000, 0, 0, 0) }), run('RUN-3', 2, { ...d, stage: 'S2' }, null, 'withdrawn'),
    run('RUN-4', 1, { ...d, stage: 'S2' }, null, 'queued')];
  const r = costRollup(runs, { now: NOW, days: 7, sessions: onAccount(runs) });
  assert.deepEqual(r.rows.map(x => [x.lane, x.stage, x.runs, x.unmeasured]), [['gen', 'S1', 1, 0]]);
  assert.deepEqual([r.totals.claude.runs, r.totals.unmeasured, r.cost.runs], [1, 0, 1]);
});

// a week with 5 runs of a CLI that reports no tokens said "other providers 0 runs" and gave that CLI a row of 0k
// At 20:00 on 23 December "By day" had a row 2026-12-24, and 21 December stood with 158 runs for its 110: the days were UTC's
test('costRollup: a run stands under the day it started on this PC, not the UTC day', () => {
  process.env.TZ = 'America/Chicago';   // UTC-6
  try {
    const d = { kind: 'worker', executor: 'claude', lane: 'gen' }, r = costRollup([run('RUN-1', 8, d), run('RUN-2', 5, d)], { now: NOW, days: 7 });   // 04:00Z and 07:00Z on 8 November
    assert.deepEqual(r.rows.map(x => [x.day, x.runs]).sort(), [['2026-11-07', 1], ['2026-11-08', 1]]);
  } finally { process.env.TZ = 'UTC'; }
});

test('costRollup: a CLI that reports no tokens counts under the other providers; what was not measured is null, never 0', () => {
  const cli = id => run(id, 2, { kind: 'cli', executor: 'grok', lane: 'helper' }, { outcome: 'done' });
  const runs = [cli('RUN-1'), cli('RUN-2'), run('RUN-3', 2, { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'gone' }, { outcome: 'crash' }),
    run('RUN-4', 2, { kind: 'provider', executor: 'glm', lane: 'gen' }, { usage: u(10, 0, 5, 5) })];
  const o = { now: NOW, days: 7, usdPerPct: 1, sessions: onAccount(runs) }, r = costRollup(runs, o), row = x => r.rows.find(y => y.executor === x);
  assert.deepEqual(r.totals.provider, { runs: 3, tokens: 20, unmeasured: 2 });
  assert.deepEqual(r.totals.codex, { runs: 0, tokens: 0, unmeasured: 0 });
  assert.deepEqual(costRollup(runs.slice(0, 2), o).totals.provider, { runs: 2, tokens: null, unmeasured: 2 });
  for (const x of ['grok', 'claude']) assert.deepEqual([row(x).tokens, row(x).cache_read, row(x).output, row(x).usd, row(x).pct], [null, null, null, null, null], x);
  assert.deepEqual([r.totals.claude.runs, r.secondary.rolling.runs, r.secondary.last24h.runs], [1, 1, 1], 'the crash is one Claude run in every window');
  for (const s of [r.totals.claude, r.secondary.rolling, r.secondary.last24h]) assert.deepEqual([s.cache_read, s.usd, s.pct], [null, null, null], 'and what it used is not known in any of them');
  assert.deepEqual([r.totals.claude.tokens, r.headline.pct], [null, null]);
});

// usage-priced S1 (DEC-a-879): the meter is priced spend, so the % follows the dollars, not the cache reads
test('costRollup: a Fable-heavy window and an Opus-only window with the same list $ read the same %', () => {
  const opusOnly = [
    run('RUN-1', 3, { kind: 'worker', executor: 'claude', lane: 'gen', model: 'opus' }, { usage: u(2e6, 0, 0, 10000), model: 'claude-opus-5-5' }),   // $0.4 + $0.2
    run('RUN-2', 2, { kind: 'worker', executor: 'claude', lane: 'gen', model: 'opus' }, { usage: u(1e6, 0, 0, 0), model: 'claude-opus-5-5' }),       // $0.2
  ];
  const fableHeavy = [
    run('RUN-1', 3, { kind: 'worker', executor: 'claude', lane: 'gen', model: 'fable' }, { usage: u(1e6, 0, 0, 12500), model: 'claude-fable-5-2' }), // $0.2 + $0.5
    run('RUN-2', 2, { kind: 'worker', executor: 'claude', lane: 'gen', model: 'opus' }, { usage: u(250000, 0, 0, 2500), model: 'claude-opus-5-5' }), // $0.05 + $0.05
  ];
  const o = { now: NOW, days: 7, usdPerPct: 0.2 };
  const a = costRollup(opusOnly, { ...o, sessions: onAccount(opusOnly) }), b = costRollup(fableHeavy, { ...o, sessions: onAccount(fableHeavy) });
  assert.notEqual(a.totals.claude.cache_read, b.totals.claude.cache_read, 'the windows differ in cache reads (3M vs 1.25M)');
  near(a.totals.claude.usd, 0.8); near(b.totals.claude.usd, 0.8);
  near(a.totals.claude.pct, 4, 'opus-only: $0.8 / $0.2 per %'); near(b.totals.claude.pct, 4, 'fable-heavy: the same $, the same %');
});

test('costRollup: the same cache reads on two models read different % (each at its own list price)', () => {
  const on = (model, usage) => [run('RUN-1', 2, { kind: 'worker', executor: 'claude', lane: 'gen' }, { usage, model })];
  const o = { now: NOW, days: 7, usdPerPct: 0.1 };
  const pct = (model, usage) => { const rs = on(model, usage); return costRollup(rs, { ...o, sessions: onAccount(rs) }).totals.claude.pct; };
  near(pct('claude-opus-5-5', u(1e6, 0, 0, 0)), 2, 'opus 5.5: 1M cache reads = $0.2');
  near(pct('claude-sonnet-5-5', u(1e6, 0, 0, 0)), 1, 'sonnet 5.5: 1M cache reads = $0.1');
  near(pct('claude-opus-5-5', u(1e6, 0, 0, 10000)), 4, 'opus: + 10k output at $20/M');
  near(pct('claude-fable-5-2', u(1e6, 0, 0, 10000)), 6, 'fable: the same tokens, output at $40/M');
  // a running run: each transcript message priced at its own model
  const d = tmp();
  try {
    const pd = path.join(d, 'projects'), wt = path.join(pd, 'C--wt');
    fs.mkdirSync(wt, { recursive: true });
    fs.writeFileSync(path.join(wt, 'mix-sid.jsonl'), line('m1', 'r1', u(1e6, 0, 0, 0), undefined, 'claude-opus-5-5') + line('m2', 'r2', u(1e6, 0, 0, 0), undefined, 'claude-sonnet-5-5'));
    const live = costRollup([run('RUN-9', 3, { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'mix-sid' })], { ...o, projectsDir: pd, codexDir: path.join(d, 'codex') });
    assert.equal(live.totals.claude.cache_read, 2e6); near(live.totals.claude.pct, 3, 'opus $0.2 + sonnet $0.1');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('costRollup: with the budget reset the % of week is over the CURRENT weekly window (last reset -> now); rolling 7 d + 24 h are secondary', () => {
  const runs = [
    run('RUN-1', 2, { kind: 'worker', executor: 'claude', lane: 'gen' }, { usage: u(3000, 0, 0, 0) }),           // in the week, in 24 h
    run('RUN-2', 30, { kind: 'worker', executor: 'claude', lane: 'gen' }, { usage: u(1000, 0, 0, 0) }),          // in the week, not 24 h
    run('RUN-3', 24 * 4 + 1, { kind: 'worker', executor: 'claude', lane: 'old' }, { usage: u(5000, 0, 0, 0) }),  // 2026-11-04 11:00Z: before the reset
  ];
  // the reset is a recurring weekly instant: an older one steps forward by whole weeks to the last one <= now
  assert.equal(weekStart(Date.parse('2026-10-21T14:00:00Z'), NOW), Date.parse('2026-11-04T14:00:00Z'));
  assert.equal(weekStart(Date.parse('2026-11-11T14:00:00Z'), NOW), Date.parse('2026-11-04T14:00:00Z'), 'a future reset steps back');
  const per = OPUS(1000, 0, 0, 0), sessions = onAccount(runs);   // 1 % = 1000 opus cache reads
  const r = costRollup(runs, { now: NOW, days: 7, usdPerPct: per, resetAt: '2026-11-04T14:00:00.000Z', sessions });
  assert.equal(r.window, 'week');
  assert.equal(r.since, '2026-11-04T14:00:00.000Z'); assert.equal(r.next_reset, '2026-11-11T14:00:00.000Z');
  assert.ok(!r.rows.some(x => x.lane === 'old'), 'a run before the weekly reset is out of the headline and the lane rows');
  assert.equal(r.totals.claude.cache_read, 4000); near(r.totals.claude.pct, 4); assert.equal(r.cost.runs, 2, 'counted: the runs since the reset');
  near(r.rows.filter(x => x.lane === 'gen').reduce((a, x) => a + x.pct, 0), 4, 'per-lane % over the same weekly window');
  assert.deepEqual([r.secondary.rolling.days, r.secondary.rolling.runs, r.secondary.rolling.cache_read], [7, 3, 9000]); near(r.secondary.rolling.pct, 9);
  assert.deepEqual([r.secondary.last24h.runs, r.secondary.last24h.cache_read], [1, 3000]); near(r.secondary.last24h.pct, 3);
  const old = costRollup(runs, { now: NOW, days: 7, usdPerPct: per, sessions });
  assert.equal(old.window, 'rolling'); near(old.totals.claude.pct, 9, 'no reset known: the rolling window, as before');
});

// usage-context S1a2 (RM-a-102): a Claude run's $ is its whole session - the main transcript plus its subagent files, read from the account
// cache's per-session grouping (sessionUsage), the source the weekly split reads. The CLI's final usage left out subagents and most of the main thread
test('a run\'s $ is its session\'s transcript plus its subagent files', () => {
  const d = tmp(), pd = path.join(d, 'projects'), cacheFile = path.join(d, 'state', 'account-usage.json'), W = path.join(pd, 'C--wt');
  fs.mkdirSync(path.join(W, 'sid1', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(W, 'sid1.jsonl'), line('m1', 'r1', u(1000, 100, 10, 50)) + line('m2', 'r2', { ...u(2000, 0, 0, 100), output_tokens_details: { thinking_tokens: 30 } }));
  fs.writeFileSync(path.join(W, 'sid1', 'subagents', 'agent-a.jsonl'), line('a1', 'q1', u(5000, 500, 0, 20), undefined, 'claude-sonnet-5-5'));
  fs.writeFileSync(path.join(W, 'sid1', 'subagents', 'agent-b.jsonl'), line('b1', 'q2', u(7000, 0, 5, 30)));
  refreshAccountUsage({ projectsDir: pd, cacheFile, now: NOW });
  const sessions = sessionUsage(cacheFile), o = { projectsDir: pd, cache: new Map(), memo: new Map(), sessions };
  const r = run('RUN-S', 3, { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'sid1' }, { usage: u(1000, 100, 10, 50), outcome: 'done' }, 'exited', 2 * 3600);
  const m = usageOfRun(r, o), want = [1000, 2000, 5000, 7000].map((cr, i) => fromUsage(u(cr, [100, 0, 500, 0][i], [10, 0, 0, 5][i], [50, 100, 20, 30][i]), i === 2 ? 'claude-sonnet-5-5' : 'claude-opus-5-5'));
  assert.equal(m.src, 'session', 'priced from its session, not the final usage');
  assert.deepEqual([m.tokens.cache_read, m.tokens.cache_create, m.tokens.input, m.tokens.output, m.tokens.thinking], [15000, 600, 15, 200, 30], 'main 2 calls + 2 subagent files');
  near(m.tokens.usd, want.reduce((a, t) => a + t.usd, 0), 'each call at its own model');
  assert.equal(m.total, 15000 + 600 + 15 + 200);
  assert.deepEqual(m.main, { calls: 2, cache_read: 3000, model: 'claude-opus-5-5' }, 'its own thread\'s calls apart: the subagents\' are no turn of it');
  const byEnd = run('RUN-E', 3, { kind: 'worker', executor: 'claude', lane: 'gen', transcript: path.join(W, 'sid1.jsonl') }, { usage: u(1, 0, 0, 0), outcome: 'done' }, 'exited', 2 * 3600);
  assert.equal(usageOfRun(byEnd, o).tokens.cache_read, 15000, 'the session named by the transcript path');
});

test('a session two runs share (a resumed session) is priced once: each run its own span of it', () => {
  const d = tmp(), pd = path.join(d, 'projects'), cacheFile = path.join(d, 'state', 'account-usage.json');
  fs.mkdirSync(path.join(pd, 'C--wt', 'sid2', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(pd, 'C--wt', 'sid2.jsonl'), line('m1', 'r1', u(1000, 0, 0, 0), at(5.5)) + line('m2', 'r2', u(2000, 0, 0, 0), at(2.5)));
  fs.writeFileSync(path.join(pd, 'C--wt', 'sid2', 'subagents', 'agent-a.jsonl'), line('a1', 'q1', u(400, 0, 0, 0), at(2.4)));
  refreshAccountUsage({ projectsDir: pd, cacheFile, now: NOW });
  const o = { sessions: sessionUsage(cacheFile) }, d1 = { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'sid2' };
  const first = usageOfRun(run('RUN-A', 6, d1, { outcome: 'handoff' }, 'exited', 3600), o), second = usageOfRun(run('RUN-B', 3, d1, { outcome: 'done' }, 'exited', 3600), o);
  assert.deepEqual([first.tokens.cache_read, second.tokens.cache_read], [1000, 2400], 'the first its hour, the resume its hour with its subagent');
});

// A resumed run at work counted the whole session file, so its first leg stood in the totals twice until it ended; then the spend fell
test('a resumed run at work counts its own leg of the session, the one it will count once it has ended', () => {
  const d = tmp(), W = path.join(d, 'projects', 'C--wt'), sub = path.join(W, 'sid3', 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(W, 'sid3.jsonl'), line('m1', 'r1', u(1000, 0, 0, 0), at(5.5), 'claude-fable-5-2') + line('m2', 'r2', u(2000, 0, 0, 0), at(2.5)));
  fs.writeFileSync(path.join(sub, 'agent-a.jsonl'), line('a1', 'q1', u(70, 0, 0, 0), at(5.4))); fs.writeFileSync(path.join(sub, 'agent-b.jsonl'), line('b1', 'q2', u(400, 0, 0, 0), at(2.4)));
  const m = usageOfRun(run('RUN-B', 3, { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'sid3', resume_of: 'RUN-A' }), { projectsDir: path.join(d, 'projects'), cache: new Map() });
  assert.deepEqual([m.src, m.tokens.cache_read, m.main], ['live', 2400, { calls: 1, cache_read: 2000, model: 'claude-opus-5-5' }]);
});

test('a run with no transcript left falls back to nothing and says so (no guess)', () => {
  const d = tmp(), pd = path.join(d, 'projects'), cacheFile = path.join(d, 'state', 'account-usage.json');
  fs.mkdirSync(path.join(pd, 'C--wt'), { recursive: true });
  fs.writeFileSync(path.join(pd, 'C--wt', 'other.jsonl'), line('m1', 'r1', u(1000, 0, 0, 0)));
  refreshAccountUsage({ projectsDir: pd, cacheFile, now: NOW });
  const o = { projectsDir: pd, cache: new Map(), memo: new Map(), sessions: sessionUsage(cacheFile) };
  const gone = run('RUN-G', 3, { kind: 'worker', executor: 'claude', lane: 'gen', session_id: 'pruned' }, { usage: u(9000, 0, 0, 90), outcome: 'done' });
  assert.deepEqual(usageOfRun(gone, o), { family: 'claude', src: null, tokens: null, total: null, why: 'no transcript left' }, 'not the final usage: nothing, and why');
  const t = runsTotal([gone], o);
  assert.deepEqual([t.runs, t.unmeasured, t.tokens], [1, 1, 0]);
  assert.equal(sessionUsage(path.join(d, 'none.json')), null, 'no account cache: no sessions');
});
