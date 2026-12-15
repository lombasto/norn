// META-OPS-R3: the account's weekly number - every Claude assistant message in the transcripts root since the weekly reset
// (deduped msg id + request id, claude-* models), offset-cached per file in a state-dir cache file, read by the dash (never
// scanned inline); headline = account %, "outside runs" = account - runs (clamped). Temp dirs only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refreshAccountUsage, readAccountUsage, accountUsage, accountSessions, sessionUsage, ACCOUNT_SOURCES, costRollup, usageOfRun, pricedFrom, beforePriceWindow, transcriptUsage } from '../engine/lib/cost.mjs';
import { liveRunCost, usageUsd } from '../engine/lib/livecost.mjs';
import { spendSince } from '../engine/lib/usage.mjs';
import { transcriptTrace } from '../engine/lib/standing.mjs';
import { transcriptInfo } from '../engine/lib/agents.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const tmp = () => mkTmp('meta-acct-');
const u = cr => ({ cache_read_input_tokens: cr, cache_creation_input_tokens: 0, input_tokens: 0, output_tokens: 0 });
const line = (id, req, cr, ts, model = 'claude-opus-5-5') => JSON.stringify({ type: 'assistant', timestamp: ts, requestId: req,
  message: { id, model, role: 'assistant', content: [], usage: u(cr) } }) + '\n';
const NOW = Date.parse('2026-11-08T12:00:00Z'), SINCE = Date.parse('2026-11-04T14:00:00Z');
function setup() {
  const d = tmp(), pd = path.join(d, 'projects'), cacheFile = path.join(d, 'state', 'account-usage.json');
  fs.mkdirSync(path.join(pd, 'C--a', 'sid', 'subagents'), { recursive: true }); fs.mkdirSync(path.join(pd, 'C--b'), { recursive: true });
  return { d, pd, cacheFile, f: n => path.join(pd, n) };
}

test('all transcript meters replace partial usage once, both in a single read and after a tail refresh', () => {
  const s = setup(), transcript = s.f('C--a/sid.jsonl'), cache = new Map(), cacheFile = path.join(s.d, 'weekly.json');
  const block = cr => line('m', 'r', cr, '2026-11-08T11:50:00Z');
  const check = (cr, expected = u(cr)) => {
    const tokens = transcriptUsage(transcript, cache).tokens, trace = transcriptTrace(transcript, cache);
    const runs = transcriptInfo(transcript, cache, { now: NOW });
    const weekly = spendSince(s.pd, SINCE, { cacheFile }), live = liveRunCost({ transcript }, { now: NOW });
    refreshAccountUsage({ projectsDir: s.pd, cacheFile: s.cacheFile, now: NOW });
    const account = readAccountUsage({ cacheFile: s.cacheFile, since: SINCE, now: NOW });
    assert.deepEqual([tokens.cache_read, account.cache_read, weekly.cr, trace.e[0][1], runs.cacheR], Array(5).fill(cr));
    assert.equal(trace.reqs[0], cr + expected.cache_creation_input_tokens + expected.input_tokens);
    assert.deepEqual([runs.ctx, runs.peak, runs.burn30], [trace.reqs[0], trace.reqs[0], cr + expected.cache_creation_input_tokens]);
    assert.equal(trace.e[0][4], expected.output_tokens);
    assert.deepEqual([account.messages, trace.e.length], [1, 1]);
    for (const usd of [tokens.usd, account.usd, weekly.usd, weekly.usdByFamily.opus, live.usd])
      assert.ok(Math.abs(usd - usageUsd(expected, 'claude-opus-5-5')) < 1e-12);
  };
  fs.writeFileSync(transcript, block(100) + block(200) + block(200));
  check(200);
  fs.appendFileSync(transcript, block(400) + block(400) + block(100));
  check(400);
  check(400);
  // A partial block without the cache split looks more expensive. It loses in either order, even across refreshes.
  const partial = { ...u(400), cache_creation_input_tokens: 9000, output_tokens: 20 };
  const full = { ...partial, cache_read_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 9000 }, output_tokens: 700 };
  for (const [usage, expected] of [[partial, partial], [full, full], [partial, full]]) {
    const j = JSON.parse(block(400)); j.message.usage = usage;
    fs.appendFileSync(transcript, JSON.stringify(j) + '\n');
    check(expected.cache_read_input_tokens, expected);
  }
});

test('account usage: deduped on message id + request id across files and within one; claude-* only; subagents count', () => {
  const s = setup();
  try {
    fs.writeFileSync(s.f('C--a/sid.jsonl'), line('m1', 'r1', 100, '2026-11-08T10:00:00Z') + line('m1', 'r1', 100, '2026-11-08T10:00:01Z')
      + '{"type":"user","timestamp":"2026-11-08T10:00:02Z"}\n' + line('m2', 'r2', 200, '2026-11-08T10:01:00Z')
      + line('m3', 'r3', 999, '2026-11-08T10:02:00Z', 'glm-4.6') + line('m4', 'r4', 999, '2026-11-08T10:02:00Z', '<synthetic>'));
    fs.writeFileSync(s.f('C--a/sid/subagents/agent-x.jsonl'), line('s1', 'q1', 30, '2026-11-08T10:03:00Z'));
    fs.writeFileSync(s.f('C--b/other.jsonl'), line('m1', 'r1', 100, '2026-11-08T10:00:00Z') + line('m1', 'r9', 7, '2026-11-08T10:04:00Z'));
    const r = refreshAccountUsage({ projectsDir: s.pd, cacheFile: s.cacheFile, now: NOW });
    assert.equal(r.files, 3); assert.ok(r.bytesRead > 0); assert.ok(Number.isFinite(r.ms));
    const a = readAccountUsage({ cacheFile: s.cacheFile, since: SINCE, now: NOW });
    assert.equal(a.cache_read, 100 + 200 + 30 + 7, 'm1:r1 once (dup line + copy in another file), m1:r9 is a new request, glm / synthetic out');
    assert.equal(a.messages, 4); assert.equal(a.provider, 'claude'); assert.equal(a.files, 3);
  } finally { fs.rmSync(s.d, { recursive: true, force: true }); }
});

test('account usage: the window edge is the exact reset instant (timestamp >= since), not the bucket or the day', () => {
  const s = setup();
  try {
    fs.writeFileSync(s.f('C--a/sid.jsonl'), line('a', '1', 1, '2026-11-04T13:59:59.999Z') + line('b', '2', 10, '2026-11-04T14:00:00.000Z')
      + line('c', '3', 100, '2026-11-04T09:00:00Z') + line('d', '4', 1000, '2026-11-08T11:59:00Z'));
    refreshAccountUsage({ projectsDir: s.pd, cacheFile: s.cacheFile, now: NOW });
    assert.equal(readAccountUsage({ cacheFile: s.cacheFile, since: SINCE, now: NOW }).cache_read, 1010);
    assert.equal(readAccountUsage({ cacheFile: s.cacheFile, since: Date.parse('2026-11-04T13:59:59.999Z'), now: NOW }).cache_read, 1011);
    assert.equal(readAccountUsage({ cacheFile: s.cacheFile, since: SINCE, until: Date.parse('2026-11-08T11:59:00Z'), now: NOW }).cache_read, 10,
      'until is exclusive (a reading at a past instant)');
  } finally { fs.rmSync(s.d, { recursive: true, force: true }); }
});

test('account usage: no cache file reads null; a provider without an account source is n/a; the cache age is reported', () => {
  const s = setup();
  try {
    assert.equal(readAccountUsage({ cacheFile: s.cacheFile, since: SINCE, now: NOW }), null);
    assert.ok(ACCOUNT_SOURCES.claude && !ACCOUNT_SOURCES.codex);
    assert.equal(accountUsage('codex', { cacheFile: s.cacheFile, since: SINCE }), null);
    fs.writeFileSync(s.f('C--a/sid.jsonl'), line('a', '1', 5, '2026-11-08T10:00:00Z'));
    refreshAccountUsage({ projectsDir: s.pd, cacheFile: s.cacheFile, now: NOW - 60000 });
    const a = accountUsage('claude', { cacheFile: s.cacheFile, since: SINCE, now: NOW });
    assert.equal(a.at, new Date(NOW - 60000).toISOString()); assert.equal(a.age_s, 60);
  } finally { fs.rmSync(s.d, { recursive: true, force: true }); }
});

const NOWR = Date.parse('2026-11-08T12:00:00Z');
const runAt = id => ({ id, kind: 'run', state: 'exited', created: '2026-11-08T10:00:00Z', updated: '2026-11-08T10:05:00Z',
  data: { kind: 'worker', executor: 'claude', lane: 'gen', session_id: id }, end: {}, history: [{ ev: 'start', ts: '2026-11-08T10:00:00Z' }] });
// usage-context S1b: an ended Claude run is priced from its session in the account cache only: the run's one call, a minute after its start
function runSessions(id, cr) {
  const s = setup();
  fs.writeFileSync(s.f('C--a/' + id + '.jsonl'), line('m-' + id, 'q-' + id, cr, '2026-11-08T10:01:00Z'));
  try { refreshAccountUsage({ projectsDir: s.pd, cacheFile: s.cacheFile, now: NOWR }); return sessionUsage(s.cacheFile); }
  finally { fs.rmSync(s.d, { recursive: true, force: true }); }
}

test('costRollup: headline = account % since the reset, lanes stay runs, outside runs = account - runs; clamped with the raw delta', () => {
  // list $: the run's session in the account cache and the account at the default model (Opus 5.5, $0.2 / M cache reads); $2 per 1 %
  const o = { now: NOWR, days: 7, usdPerPct: 2, resetAt: '2026-11-04T14:00:00.000Z', sessions: runSessions('RUN-1', 30e6) }, r6 = x => Math.round(x * 1e6) / 1e6;
  const acct = cr => ({ provider: 'claude', cache_read: cr, usd: cr * 0.2 / 1e6, messages: 3, files: 2, at: '2026-11-08T11:59:00.000Z', age_s: 60 });
  const r = costRollup([runAt('RUN-1')], { ...o, account: acct(50e6) });
  assert.deepEqual([r.headline.source, r6(r.headline.pct)], ['account', 5]);
  assert.equal(r6(r.totals.claude.pct), 3, 'runs total unchanged'); assert.equal(r6(r.rows[0].pct), 3, 'lane rows stay runs');
  assert.deepEqual([r6(r.account.pct), r6(r.account.outside.usd), r6(r.account.outside.pct), r6(r.account.outside.raw_pct), r.account.outside.clamped], [5, 4, 2, 2, false]);
  const neg = costRollup([runAt('RUN-1')], { ...o, account: acct(25e6) });
  assert.deepEqual([neg.account.outside.pct, r6(neg.account.outside.raw_pct), neg.account.outside.clamped], [0, -0.5, true]);
  const na = costRollup([runAt('RUN-1')], o);
  assert.deepEqual([na.headline.source, r6(na.headline.pct), na.account], ['runs', 3, null], 'no account source: account n/a, the runs headline');
});

test('account sessions: each entry carries its model family; the window\'s entries grouped by session (a subagent file is its parent\'s)', () => {
  const s = setup();
  try {
    fs.writeFileSync(s.f('C--a/sid.jsonl'), line('a', '1', 100, '2026-11-08T10:00:00Z') + line('b', '2', 40, '2026-11-08T10:05:00Z', 'claude-fable-5-2')
      + line('o', '0', 9, '2026-11-01T10:00:00Z'));
    fs.writeFileSync(s.f('C--a/sid/subagents/agent-x.jsonl'), line('c', '3', 7, '2026-11-08T10:02:00Z', 'claude-haiku-5-5'));
    fs.writeFileSync(s.f('C--b/other.jsonl'), line('d', '4', 5, '2026-11-08T11:00:00Z'));
    refreshAccountUsage({ projectsDir: s.pd, cacheFile: s.cacheFile, now: NOW });
    assert.equal(JSON.parse(fs.readFileSync(s.cacheFile, 'utf8')).files[s.f('C--a/sid.jsonl')].e[0][7], 'opus', 'the tuple ends in the family');
    const g = accountSessions({ cacheFile: s.cacheFile, since: SINCE, now: NOW });
    assert.equal(g.total.cache_read, 152, 'the headline: the sum of every session (the entry before the window out)');
    assert.equal(g.total.usd, readAccountUsage({ cacheFile: s.cacheFile, since: SINCE, now: NOW }).usd, 'one sum: the same $ as the account headline');
    const a = g.sessions.find(x => x.id === 'sid'), b = g.sessions.find(x => x.id === 'other');
    assert.deepEqual([g.sessions.length, a.folder, a.messages, a.cache_read, a.by_family], [2, 'C--a', 3, 147, { opus: 100, fable: 40, haiku: 7 }]);
    assert.deepEqual([a.first, a.last], ['2026-11-08T10:00:00.000Z', '2026-11-08T10:05:00.000Z']);
    assert.deepEqual([b.folder, b.cache_read], ['C--b', 5]);
    assert.equal(accountSessions({ cacheFile: path.join(s.d, 'none.json'), since: SINCE, now: NOW }), null, 'no cache: null');
  } finally { fs.rmSync(s.d, { recursive: true, force: true }); }
});

// usage-context S1d (DEC-b-525): the cache keeps RETAIN_DAYS (10), so its prices start at its last refresh minus 10 days - one reader
// (pricedFrom) for a sessions read (cv, costRollup) and a refresh's hand-over (the Spend page); a run that started before it is not priced
test('pricedFrom: the account cache\'s span starts at its refresh minus 10 days; an ended Claude run that started before it is before the price window', () => {
  const s = setup();
  try {
    fs.writeFileSync(s.f('C--a/sid.jsonl'), line('a', '1', 100, '2026-11-08T10:00:00Z'));
    const hand = refreshAccountUsage({ projectsDir: s.pd, cacheFile: s.cacheFile, now: NOW, entries: true }), S = sessionUsage(s.cacheFile), from = NOW - 10 * 86400000;
    assert.deepEqual([pricedFrom(S), pricedFrom({ at: hand.at, entries: hand.entries }), pricedFrom(null)], [from, from, null]);
    const r = (created, state = 'exited') => ({ id: 'RUN-1', kind: 'run', state, created, updated: created, data: { kind: 'worker', executor: 'claude', session_id: 'sid' },
      history: [{ ev: 'end', ts: '2026-11-08T11:00:00Z' }] });
    assert.equal(usageOfRun(r('2026-10-29T11:00:00Z'), { sessions: S }).why, 'before the price window', 'its session in the cache is only a part: not priced');
    assert.equal(usageOfRun(r('2026-11-08T09:00:00Z'), { sessions: S }).tokens.cache_read, 100);
    assert.deepEqual([beforePriceWindow(r('2026-10-29T11:00:00Z'), from), beforePriceWindow(r('2026-10-29T11:00:00Z', 'running'), from), beforePriceWindow(r('2026-11-08T09:00:00Z'), from),
      beforePriceWindow(r('2026-10-29T11:00:00Z'), null)], [true, false, false, false], 'a live run is its transcript, not the cache');
  } finally { fs.rmSync(s.d, { recursive: true, force: true }); }
});
