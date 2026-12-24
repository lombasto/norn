// Cost per lane (META-OPS-R1, META-OVERVIEW-2026-11-08 #7): tokens by type per RUN and their roll-up per day / lane / stage /
// executor, priced to a %-of-week through the budget's calibration (usd_per_pct: list-price $ per 1 %, usage-priced S1). Claude: an ended (also
// killed / lost) run counts its session - its transcript and its subagent files - from the account cache's per-session grouping (o.sessions:
// sessionUsage / homeSessions, usage-context S1a2 / S1b), never its CLI final usage; a running one its transcript (+ subagents), tailed incrementally.
// Codex: totals only (rollout token_count live, end.tokens at the end) - its own plan, no Claude %. Providers bill their own
// account. Node built-ins only; the transcript tail is the Runs page's (agents.mjs), the file finders the harness adapters'.
import { tail, codexInfo, codexInfoA, agyInfo, subFiles } from './agents.mjs';
import { runTranscript } from './standing.mjs';
import { findRollout, findRolloutA, parseCodexLog } from './harness/codex.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicWrite } from './atomic.mjs';
import { messageDelta, messageKey, usageUsd } from './livecost.mjs';
import { claudeTranscript, hasClaudeUsage, runHarness } from './executors.mjs';
import { familyOf, meterCatalogue } from './usage.mjs';
import { endMs, runEndMs } from './runchain.mjs';
import { hasRun } from './runcount.mjs';
import { localDay } from './clock.mjs';

// Price ratios to one cache read (cache read 0.1x base input, 5-min cache write 1.25x, 1-h cache write 2x, output 5x input), the same for
// every model: the relative token-type weights the class cost (classcost.mjs) ranks by. No %-of-week
// uses them: that is the priced spend (usd: each type x its model's list price, livecost.usageUsd). A write without the 5m / 1h split = 1 h.
export const WEIGHTS = { cache_read: 1, cache_create_5m: 12.5, cache_create_1h: 20, input: 10, output: 50 };
const TYPES = ['cache_read', 'cache_create', 'input', 'output'], SUMS = [...TYPES, 'thinking', 'weighted', 'usd'];
const zero = () => ({ cache_read: 0, cache_create: 0, input: 0, output: 0, thinking: 0, weighted: 0, usd: 0 });
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const add = (a, b) => { for (const k of SUMS) a[k] += b[k]; return a; };
const sum4 = t => t.cache_read + t.cache_create + t.input + t.output;

/** An API usage object (transcript message / CLI final json) on model -> { cache_read, cache_create, input, output, thinking, weighted, usd (list
 *  price, livecost.usageUsd; aggregate: a sum of many calls, so no long-prompt tier) }. thinking (usage-context S7c, PLAN-effort 3.3) is the part
 *  of output the model thought: billed inside output at the output price, so it is a display split - no weight, no price, never in a sum. */
export function fromUsage(u = {}, model, { aggregate = false } = {}) {
  const t = { cache_read: num(u.cache_read_input_tokens), cache_create: num(u.cache_creation_input_tokens), input: num(u.input_tokens), output: num(u.output_tokens) };
  t.thinking = Math.min(t.output, num(u.output_tokens_details?.thinking_tokens));
  const c5 = Math.min(t.cache_create, num(u.cache_creation?.ephemeral_5m_input_tokens));
  t.weighted = t.cache_read * WEIGHTS.cache_read + c5 * WEIGHTS.cache_create_5m + (t.cache_create - c5) * WEIGHTS.cache_create_1h
    + t.input * WEIGHTS.input + t.output * WEIGHTS.output;
  t.usd = usageUsd(u, model, null, { aggregate });
  return t;
}

const COST_KEY = '\u0000cost:';   // own entries in a shared tail cache (the Runs page keys its by plain path)
function onAssistant(c, j) {
  const m = j.message, us = m?.usage;
  if (j.type !== 'assistant' || !us || m.model === '<synthetic>' || Date.parse(j.timestamp) < c.since) return;
  const t = fromUsage(us, m.model), change = messageDelta(c.seen, messageKey(j), t.output, t.usd, t);
  if (!change) return;
  c.model ??= m.model;
  for (const k of SUMS) c.sum[k] += t[k] - (change.previous?.[k] ?? 0);
}
function tailUsage(file, cache, since) {
  const k = `${COST_KEY}${since}|${file}`, view = { get: () => cache.get(k), set: (_f, v) => cache.set(k, v) };
  return tail(file, view, () => ({ since, model: null, seen: new Map(), sum: zero() }), onAssistant);
}

/** One Claude transcript + its subagents (<sid>/subagents/agent-*.jsonl), from since (ms) on (a resumed session's file holds the earlier runs'
 *  legs too): { tokens, main (mainOf: the transcript's own requests, no subagent's), bytesRead } or null when missing. */
export function transcriptUsage(file, cache = new Map(), since = -Infinity) {
  const r = tailUsage(file, cache, since);
  if (!r) return null;
  const tokens = add(zero(), r.c.sum);
  let bytesRead = r.bytesRead;
  for (const f of subFiles(file)) { const s = tailUsage(f, cache, since); if (s) { add(tokens, s.c.sum); bytesRead += s.bytesRead; } }
  return { tokens, main: { calls: r.c.seen.size, cache_read: r.c.sum.cache_read, model: r.c.model }, bytesRead };
}

const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const NONE = family => ({ family, src: null, tokens: null, total: null });

const PRIMED_KEY = '\u0000codex-live:';   // a live codex run's measure, primed by primeUsage into the same shared cache
/**
 * Usage of one run (a records fold item). o: { projectsDir, codexDir, cache (tail Map), memo (Map: ended runs, never re-read), stats,
 * sessions (sessionUsage: an ended Claude run is its session there) } -> { family: billing account, harness (for providers), src: end | live |
 * transcript | session | null, tokens (Claude / provider types) | null, total, main? ({ calls, cache_read, model }: the requests of its own thread,
 * its turns - the tokens hold its subagents' too; a measure off a transcript only), why? (no measure: the reason) }.
 * A live codex run primed in o.cache (primeUsage) answers its primed measure: no read here
 */
export function usageOfRun(r, o = {}) {
  const live = r.state === 'running', memo = o.memo, mk = r.id + '@' + r.updated;
  if (!live && onAccount(r.data || {})) return ofSession(r, o.sessions);   // a Map lookup: no memo (the cache grows under an ended run's tail)
  if (!live && memo?.has(mk)) return memo.get(mk);
  const pr = live ? o.cache?.get(PRIMED_KEY + r.id) : null;
  if (pr?.mk === mk) return pr.v;
  const v = attributed(r, measure(r, o, live));
  if (!live && memo) memo.set(mk, v);
  return v;
}
// The adapter supplies the measure, not the bill. Both the async prime and the sync read cache the attributed result.
const attributed = (r, v) => r.data?.kind === 'provider' ? { ...v, family: 'provider', harness: runHarness(r.data, r.end) ?? 'unknown' } : v;
const codexFin = end => end.tokens ?? end.usage?.tokens;
// the measure from the log's facts (b) and the rollout's tail (ci): the rollout's running total, else the log's
const codexTotal = (b, ci, live) => (ci && ci.total !== null ? { family: 'codex', src: live ? 'live' : 'transcript', tokens: null, total: ci.total }
  : Number.isFinite(b.tokens) ? { family: 'codex', src: 'end', tokens: null, total: b.tokens } : NONE('codex'));
function measureCodex(d, end, o, cache, live) {
  const fin = codexFin(end);
  if (!live && Number.isFinite(fin)) return { family: 'codex', src: 'end', tokens: null, total: fin };
  const b = d.log ? parseCodexLog(readText(d.log)) : {};
  const ro = findRollout(o.codexDir, end.codex_session ?? b.session_id), ci = ro ? codexInfo(ro, cache) : null;
  return codexTotal(b, ci, live);
}
// a session's rollout file, once found (it never moves): the dashboard's primes walk the sessions tree once per session, not per GET
const ROLLOUTS = new Map();
async function measureCodexA(d, end, o, cache, live) {
  const b = d.log ? parseCodexLog(await fs.promises.readFile(d.log, 'utf8').catch(() => null)) : {}, sid = end.codex_session ?? b.session_id, rk = `${o.codexDir}\0${sid}`;
  const ro = ROLLOUTS.get(rk) ?? await findRolloutA(o.codexDir, sid);
  if (ro) ROLLOUTS.set(rk, ro);
  return codexTotal(b, ro ? await codexInfoA(ro, cache) : null, live);
}
/** dash-speed S6: the codex runs' measures read on fs.promises before a GET's sync roll-ups (costRollup, usageWeek, classCost) run. An
 *  ended run's goes to o.memo (what usageOfRun would keep), a live run's into o.cache under PRIMED_KEY (usageOfRun answers it while the
 *  run's record is unchanged). So a caller that shares o.cache primes before each roll-up: the primed measure is as fresh as its prime */
export async function primeUsage(runs, o = {}) {
  const cache = o.cache || new Map();
  await Promise.all(runs.filter(r => runHarness(r.data, r.end) === 'codex').map(async r => {
    const live = r.state === 'running', mk = r.id + '@' + r.updated, end = r.end || {};
    if (!live) cache.delete(PRIMED_KEY + r.id);   // an ended run is measured from its end (or memo): its live entry goes
    if (!live && (o.memo?.has(mk) || Number.isFinite(codexFin(end)))) return;
    const v = attributed(r, await measureCodexA(r.data, end, o, cache, live));
    if (live) cache.set(PRIMED_KEY + r.id, { mk, v }); else o.memo?.set(mk, v);
  }));
}

function measureAgy(d, end, cache, live) {
  const u = end.usage;
  const fin = end.tokens ?? (u ? ['input_tokens', 'output_tokens', 'cache_read_tokens', 'thinking_tokens'].reduce((a, k) => a + (Number(u[k]) || 0), 0) : null);
  if (!live && Number.isFinite(fin) && fin > 0) return { family: 'agy', src: 'end', tokens: null, total: fin };
  const ai = d.final ? agyInfo(d.final, cache) : null;
  if (ai && ai.total !== null) return { family: 'agy', src: live ? 'live' : 'transcript', tokens: null, total: ai.total };
  return Number.isFinite(fin) ? { family: 'agy', src: 'end', tokens: null, total: fin } : NONE('agy');
}

// a running Claude run (its transcript's tail), or a provider run: its own account, so its end usage at the model it resolved to is its bill
function measureClaude(r, d, end, o, cache, live) {
  const family = 'claude', st = o.stats || {};
  if (!live && d.kind === 'provider' && hasClaudeUsage(end.usage)) { const t = fromUsage(end.usage, end.model ?? d.model, { aggregate: true }); return { family, src: 'end', tokens: t, total: sum4(t) }; }
  const file = runTranscript(r, o), tu = file ? transcriptUsage(file, cache, Date.parse(r.created)) : null;
  if (!tu) return NONE(family);
  st.bytesRead = (st.bytesRead || 0) + tu.bytesRead;
  return { family, src: live ? 'live' : 'transcript', tokens: tu.tokens, total: sum4(tu.tokens), main: tu.main };
}

// usage-context S1a2: the CLI's final usage left out the subagents and most of the main thread (RUN-804: $7.53 of a $66.67 session), so the
// runs table missed the account by 15 %. A session gone from the cache (pruned, never written) is not priced: no guess from that usage.
// A run takes its session's calls from its start to its end: a resumed session (a hand-off on the same id) is two runs, each its own span, once.
// S1b: the cache is the only source - with none handed (no refresh has written one) an ended run is unpriced and says so, no other measure.
// S1d (DEC-b-525): a run that started before the cache's span (pricedFrom) has only the tail of its session there, or none: before the price window
const onAccount = d => d.kind !== 'provider' && d.kind !== 'cli' && claudeTranscript(runHarness(d));
export const PRE_WINDOW = 'before the price window';
function ofSession(r, sessions) {
  if (!sessions) return { ...NONE('claude'), why: 'no account cache' };
  if (beforePriceWindow(r, pricedFrom(sessions))) return { ...NONE('claude'), why: PRE_WINDOW };
  const s = sessions.get(runSession(r)), end = endMs(r), since = Date.parse(r.created), until = Number.isFinite(end) ? end + 1 : Infinity;
  if (!s) return { ...NONE('claude'), why: 'no transcript left' };
  const { provider: _p, messages: _m, by_family: _b, first: _f, last: _l, files: _n, at: _a, age_s: _s, ...t } = sumEntries(s.e, null, { since, until });
  return { family: 'claude', src: 'session', tokens: t, total: sum4(t), main: mainOf(s.main, since, until) };
}
/** The Claude session a run ran in: its session id, else its transcript's name (end.transcript: a check-in; data.transcript), null none. */
export function runSession(r) { const v = r.data?.session_id ?? r.end?.transcript ?? r.data?.transcript; return v ? path.basename(v, '.jsonl') : null; }

function measure(r, o, live) {
  const d = r.data || {}, end = r.end || {}, cache = o.cache || new Map(), fam = runHarness(d, end);
  if (fam === 'codex') return measureCodex(d, end, o, cache, live);
  if (fam === 'agy') return measureAgy(d, end, cache, live);
  if (d.kind === 'cli') return NONE('cli');
  if (claudeTranscript(fam)) return measureClaude(r, d, end, o, cache, live);
  return NONE(fam ?? 'unknown');
}

const DAY = 86400000, WEEK = 7 * DAY;
/** The start of the current weekly window: the budget's reset instant stepped by whole weeks to the last one <= now. */
export function weekStart(resetMs, now = Date.now()) { return resetMs + Math.floor((now - resetMs) / WEEK) * WEEK; }
// the NEXT weekly reset after now (VISUAL-B S1 bug 2): the budget's reset key is one past reset; roll it forward by weeks
export function nextReset(iso, now = Date.now()) {
  const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? new Date(weekStart(t, now) + 7 * 86400000).toISOString() : null;
}
// the budget reset string ("YYYY-MM-DDTHH:MM local") -> ISO instant, else null
export function parseReset(value) {
  if (typeof value !== 'string') return null;
  const s = value.replace(/\s+local$/i, '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return null;
  const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** lane-collide S3 (SPEC 4A.6 resolve_tokens, duplicate_tokens): the totals of a set of runs (records fold items) -> { runs, tokens (usageOfRun
 *  totals: a Claude transcript with its subagents), min (start to end; a running run to o.now), unmeasured (no measure: counted, never guessed) } */
export function runsTotal(runs, o = {}) {
  const t = { runs: 0, tokens: 0, min: 0, unmeasured: 0 }, now = o.now ?? Date.now();
  for (const r of runs) {
    const u = usageOfRun(r, o), s = Date.parse(r.history?.find(h => h.ev === 'start')?.ts ?? r.created), e = r.state === 'running' ? now : runEndMs(r);
    t.runs++; if (u.total === null) t.unmeasured++; else t.tokens += u.total;
    if (Number.isFinite(s) && Number.isFinite(e)) t.min += Math.max(0, e - s) / 60000;
  }
  t.min = Math.round(t.min);
  return t;
}

/**
 * The roll-up: o { now, days (rolling window), resetAt (budget weekly reset: the headline window is last reset -> now), usdPerPct (budget calibration), project, projectsDir, codexDir, cache, memo }.
 * rows: one per (day of start on this PC, lane, stage, executor, account, harness) with runs / running / unmeasured / tokens by type / weighted / usd / pct (Claude
 * only); a sum is null where none of its runs was measured. totals.provider = every CLI and provider but Claude, Codex and Antigravity.
 * %-of-week (usage-priced S1): a row's priced spend (usd: its tokens x their model's list price) / usd_per_pct, the calibration's own measure.
 */
export function costRollup(items, o = {}) {
  const t0 = process.hrtime.bigint(), now = o.now ?? Date.now(), days = o.days ?? 7, rollSince = now - days * DAY, perPct = o.usdPerPct || null;
  const resetMs = typeof o.resetAt === 'number' ? o.resetAt : Date.parse(o.resetAt ?? ''), week = Number.isFinite(resetMs);
  const since = week ? weekStart(resetMs, now) : rollSince, winDays = week ? Math.max((now - since) / DAY, 1 / 24) : days;
  const stats = { bytesRead: 0 }, rows = new Map();
  const ck = { ticks: 0, unmeasured: 0, ...zero(), dur: [], last24h: { ticks: 0, unmeasured: 0, ...zero() } };
  const sec = { rolling: { days, since: new Date(rollSince).toISOString(), runs: 0, unmeasured: 0, cache_read: 0, usd: 0 }, last24h: { runs: 0, unmeasured: 0, cache_read: 0, usd: 0 } };
  for (const r of items.filter(hasRun)) {
    const c = Date.parse(r.created);
    if (!(c >= Math.min(since, rollSince))) continue;
    const d = r.data || {}, u = usageOfRun(r, { ...o, stats });
    if (u.family === 'claude') for (const [s, from] of [[sec.rolling, rollSince], [sec.last24h, now - DAY]]) if (c >= from) {   // secondary rows: Claude spend, rolling N days + 24 h
      s.runs++; if (u.tokens) { s.cache_read += u.tokens.cache_read; s.usd += u.tokens.usd; } else s.unmeasured++;
    }
    if (!(c >= since)) continue;
    const harness = runHarness(d, r.end) ?? 'unknown';
    const day = localDay(c), key = [day, d.lane ?? '-', d.stage ?? '-', d.executor || d.kind || '-', u.family, harness].join('|');
    let x = rows.get(key);
    if (!x) rows.set(key, x = { project: o.project ?? null, day, lane: d.lane ?? '-', stage: d.stage ?? '-',
      executor: d.executor || d.kind || '-', family: u.family, harness, runs: 0, running: 0, unmeasured: 0, tokens: 0, ...zero(), pct: null });
    x.runs++; if (r.state === 'running') x.running++;
    if (d.kind === 'checkin') {   // each one counts, as in its rows; the tokens and their averages are the measured ones'
      const e = runEndMs(r); if (Number.isFinite(e)) ck.dur.push((e - c) / 1000);
      for (const k of c >= now - DAY ? [ck, ck.last24h] : [ck]) { k.ticks++; if (u.tokens) add(k, u.tokens); else k.unmeasured++; }
    }
    if (u.total === null) { x.unmeasured++; continue; }
    x.tokens += u.total;
    if (u.tokens) add(x, u.tokens);
  }
  const out = [...rows.values()];
  for (const x of out) {   // no sum where none was read: a CLI that reports no tokens did not use 0
    if (x.unmeasured === x.runs) x.tokens = null;
    if (x.tokens === null || !claudeTranscript(x.harness)) for (const k of SUMS) x[k] = null;
  }
  const pctOf = usd => (perPct && usd !== null ? usd / perPct : null);
  /** the sums s of its runs (or ticks), and their share of the week: null, never 0, where none of them was measured; no run at all = a true 0 */
  const known = s => { const none = s.unmeasured > 0 && s.unmeasured === (s.runs ?? s.ticks);
    return { ...s, ...(none ? Object.fromEntries(SUMS.filter(k => k in s).map(k => [k, null])) : {}), pct: none ? null : pctOf(s.usd) }; };
  const claude = out.filter(x => x.family === 'claude'), count = k => claude.reduce((a, x) => a + x[k], 0), tot = known({ runs: count('runs'), unmeasured: count('unmeasured'), ...claude.reduce(add, zero()) });
  for (const x of claude) x.pct = pctOf(x.usd);
  // the runs outside the Claude plan: Codex's, Antigravity's, every other CLI's and provider's; tokens null = none of them was measured
  const plan = is => { const xs = out.filter(x => is(x.family)), sum = k => xs.reduce((a, x) => a + x[k], 0), runs = sum('runs'), unmeasured = sum('unmeasured');
    return { runs, tokens: runs && unmeasured === runs ? null : sum('tokens'), unmeasured }; };
  const per = (s, n) => (n ? { ...Object.fromEntries(SUMS.map(k => [k, s[k] / n])), pct: pctOf(s.usd / n) } : null);
  // account headline (META-OPS-R3): o.account = the provider's account usage since the same reset (readAccountUsage), or none
  const A = o.account;
  let account = null;
  if (A && perPct) {
    const raw = A.usd - tot.usd;
    account = { provider: A.provider, cache_read: A.cache_read, usd: A.usd, messages: A.messages, files: A.files, at: A.at, age_s: A.age_s, pct: A.usd / perPct,
      outside: { usd: Math.max(0, raw), pct: Math.max(0, raw) / perPct, raw_usd: raw, raw_pct: raw / perPct, clamped: raw < 0 } };
  }
  const headline = account ? { source: 'account', provider: account.provider, pct: account.pct } : { source: 'runs', provider: null, pct: tot.pct };
  const meanS = ck.dur.length ? ck.dur.reduce((a, b) => a + b, 0) / ck.dur.length : null, read = ck.ticks - ck.unmeasured;
  return {
    project: o.project ?? null, now: new Date(now).toISOString(), since: new Date(since).toISOString(), days,
    window: week ? 'week' : 'rolling', next_reset: week ? new Date(since + WEEK).toISOString() : null,
    secondary: { rolling: known(sec.rolling), last24h: known(sec.last24h) },
    headline, account,
    calib: { usd_per_pct: perPct },
    rows: out.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.tokens - a.tokens),
    totals: { claude: { ...tot, tokens: tot.usd === null ? null : sum4(tot) },
      codex: plan(f => f === 'codex'), agy: plan(f => f === 'agy'), provider: plan(f => !['claude', 'codex', 'agy'].includes(f)), unmeasured: out.reduce((a, x) => a + x.unmeasured, 0) },
    checkins: { ticks: ck.ticks, unmeasured: ck.unmeasured, ticks_per_day: ck.ticks / winDays, days: winDays, mean_s: meanS, per_tick: per(ck, read),
      pct_per_day: read ? pctOf(ck.usd / winDays) : null,
      last24h: known(ck.last24h) },
    cost: { runs: out.reduce((a, x) => a + x.runs, 0), bytesRead: stats.bytesRead, ms: Number(process.hrtime.bigint() - t0) / 1e6 },
  };
}

// ---------- account usage (META-OPS-R3): the account's weekly number, not only the norn runs ----------
// Every assistant message in the Claude transcripts root (machine.json claude.projects_dir) with a claude-* model, deduped on
// message id + request id across all files, kept per file as [ts, cache_read, cache_create, input, output, weighted, usd, family, thinking, model] entries
// (exact window edges; usd: the message at its model's list price; family: its model's catalogue family, null unknown; thinking: inside output) and offset-cached in one state-dir JSON file (version ACCOUNT_V,
// {files: {path: {size, offset, head, keys, e}}}; a cache of another version is rebuilt: derived data, never read). A shrunk
// file or one whose head changed is rescanned (its entries and keys dropped first); a deleted one leaves. Entries / keys older
// than RETAIN_DAYS are pruned at save. The first scan reads the whole root (minutes): run it OFF the request path
// (account-refresh.mjs: the dash's background worker or the CLI); readers only read the cache file.
const RETAIN_DAYS = 10, HEAD = 256, CHUNK = 8 << 20, ACCOUNT_V = 7;   // 7: recompute the winning block by cumulative output before price
const keyOf = j => createHash('sha1').update(messageKey(j)).digest('base64url').slice(0, 16);
function jsonlFiles(dir, out = []) {
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) jsonlFiles(p, out); else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}
// replaced: the bytes both heads cover differ (a grown file keeps its old head as a prefix)
const replaced = (a, b) => { const x = Buffer.from(a || '', 'base64'), y = Buffer.from(b, 'base64'), n = Math.min(x.length, y.length); return !x.subarray(0, n).equals(y.subarray(0, n)); };
function readHead(fd, size) { const b = Buffer.alloc(Math.min(HEAD, size)); fs.readSync(fd, b, 0, b.length, 0); return b.toString('base64'); }
/** Scan the appended bytes of one file into its cache entry x; seen points at the original rows across files. Returns bytes consumed. */
function scanFile(file, x, size, seen, floor, cat) {
  const fd = fs.openSync(file, 'r');
  let used = 0;
  try {
    let pos = x.offset, carry = Buffer.alloc(0);
    while (pos < size) {
      const b = Buffer.alloc(Math.min(CHUNK, size - pos)), n = fs.readSync(fd, b, 0, b.length, pos);
      if (n <= 0) break;
      pos += n;
      const buf = carry.length ? Buffer.concat([carry, b.subarray(0, n)]) : b.subarray(0, n), nl = buf.lastIndexOf(10);
      if (nl < 0) { carry = buf; continue; }
      for (const ln of buf.subarray(0, nl).toString('utf8').split('\n')) {
        if (!ln.includes('"assistant"') || !ln.includes('"usage"')) continue;
        let j; try { j = JSON.parse(ln); } catch { continue; }
        const m = j.message, us = m?.usage;
        if (j.type !== 'assistant' || !us || !/^claude-/.test(m.model || '')) continue;
        const ts = Date.parse(j.timestamp);
        if (!(ts >= floor)) continue;
        const k = keyOf(j), t = fromUsage(us, m.model), row = seen.get(k)?.row ?? [ts];
        if (!messageDelta(seen, k, t.output, t.usd, row)) continue;
        if (row.length === 1) { x.keys.push(k); x.e.push(row); }
        row.splice(1, row.length, t.cache_read, t.cache_create, t.input, t.output, t.weighted, t.usd, familyOf(m.model, cat), t.thinking, m.model);
      }
      used += nl + 1; carry = buf.subarray(nl + 1);
    }
  } finally { fs.closeSync(fd); }
  x.offset += used;
  return used;
}
const validCache = c => (c?.version === ACCOUNT_V && c.files ? c : null);
const loadCache = f => { try { return validCache(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch { return null; } };   // none or torn: a refresh rescans, a reader shows n/a

/** o: { projectsDir, cacheFile, now?, entries? } -> { files, bytesRead, rescanned, opened, ms, at, entries? (o.entries) }; writes the cache file atomically. */
export function refreshAccountUsage(o) {
  const t0 = process.hrtime.bigint(), now = o.now ?? Date.now(), floor = now - RETAIN_DAYS * DAY;
  const prev = loadCache(o.cacheFile), old = prev && prev.projectsDir === path.resolve(o.projectsDir) ? prev.files : {};
  const files = {}, seen = new Map(), cat = o.cat ?? meterCatalogue(o.cacheFile);
  const list = jsonlFiles(o.projectsDir).sort();
  for (const f of list) if (old[f]) old[f].e.forEach((row, i) => {
    if (row[0] < floor) return;
    row[7] = familyOf(row[9], cat);
    seen.set(old[f].keys[i], { output: row[4], usd: row[6], row });
  });
  let bytesRead = 0, rescanned = 0, opened = 0;
  for (const f of list) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    let x = old[f];
    const prune = y => { const keep = y.e.map((e, i) => e[0] >= floor ? i : -1).filter(i => i >= 0);
      if (keep.length !== y.e.length) { y.e = keep.map(i => y.e[i]); y.keys = keep.map(i => y.keys[i]); } return y; };
    // cheap paths (an open costs ~20 ms here: the AV hook): unchanged size + mtime -> not opened; a file last written before the
    // retention floor holds no entry we keep -> not read, marked skipped (any later change rescans it from 0)
    if (x && st.size === x.size && st.mtimeMs === x.mtimeMs) { files[f] = prune(x); continue; }
    if (x?.skipped) x = null;
    if (!x && st.mtimeMs < floor) { files[f] = { size: st.size, offset: st.size, mtimeMs: st.mtimeMs, head: '', skipped: true, keys: [], e: [] }; continue; }
    let fd; try { fd = fs.openSync(f, 'r'); } catch { continue; }
    opened++;
    let head; try { head = readHead(fd, st.size); } finally { fs.closeSync(fd); }
    if (x && (st.size < x.offset || replaced(x.head, head))) {
      x.keys.forEach((k, i) => { if (seen.get(k)?.row === x.e[i]) seen.delete(k); });
      x = null; rescanned++;
    }
    x ??= { size: 0, offset: 0, head: '', keys: [], e: [] };
    x.head = head;
    try { bytesRead += scanFile(f, x, st.size, seen, floor, cat); } catch { /* unreadable now: keep what we had */ }
    x.size = st.size; x.mtimeMs = st.mtimeMs;
    files[f] = prune(x);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6, at = new Date(now).toISOString();
  atomicWrite(o.cacheFile, JSON.stringify({ version: ACCOUNT_V, provider: 'claude', projectsDir: path.resolve(o.projectsDir), at, scan_ms: ms, bytes_read: bytesRead, files }), { dir: true });
  const res = { files: list.length, bytesRead, rescanned, opened, ms, at };
  if (o.entries) res.entries = Object.values(files).flatMap(x => x.e);   // for the dash worker: read without parsing the cache
  return res;
}

const readMemo = new Map();   // cacheFile -> { mtimeMs, size, c }: the dash re-parses the cache only when it changed
function cacheOf(cacheFile) {
  let st; try { st = fs.statSync(cacheFile); } catch { return null; }   // no cache yet (no refresh has run): the caller shows account n/a
  let h = readMemo.get(cacheFile);
  if (!h || h.mtimeMs !== st.mtimeMs || h.size !== st.size) { const c = loadCache(cacheFile); if (!c) return null; readMemo.set(cacheFile, h = { mtimeMs: st.mtimeMs, size: st.size, c }); }
  return h.c;
}
/** o: { cacheFile, since, until?, now? } -> { provider, cache_read, cache_create, input, output, weighted, usd, messages, files, at, age_s, scan_ms } | null */
export function readAccountUsage(o) {
  const c = cacheOf(o.cacheFile);
  if (!c) return null;
  return { ...sumEntries(Object.values(c.files).flatMap(x => x.e), c.at, o), provider: c.provider || 'claude', files: Object.keys(c.files).length, scan_ms: c.scan_ms ?? null };
}
/** Entries [ts, cacheR, cacheC, input, output, weighted, usd, family, thinking] in [since, until) -> sums + messages + cache reads by family + first / last
 *  (ISO, null none) + the cache age. */
function sumEntries(entries, at, o) {
  const since = o.since ?? -Infinity, until = o.until ?? Infinity, now = o.now ?? Date.now(), s = { ...zero(), messages: 0 }, fam = {};
  let first = Infinity, last = -Infinity;
  for (const e of entries) {
    if (!(e[0] >= since && e[0] < until)) continue;
    s.cache_read += e[1]; s.cache_create += e[2]; s.input += e[3]; s.output += e[4]; s.weighted += e[5]; s.usd += e[6]; s.thinking += e[8]; s.messages++;
    const k = e[7] ?? 'other'; fam[k] = (fam[k] || 0) + e[1];
    if (e[0] < first) first = e[0]; if (e[0] > last) last = e[0];
  }
  const iso = t => (Number.isFinite(t) ? new Date(t).toISOString() : null);
  return { provider: 'claude', ...s, by_family: fam, first: iso(first), last: iso(last), files: null, at, age_s: Math.round((now - Date.parse(at)) / 1000) };
}
// the session a transcript file belongs to: <folder>/<sid>.jsonl (main: its own thread's), or a file under <folder>/<sid>/ (its subagents: the parent's)
const sessionOf = rel => { const p = rel.split(/[\\/]/), main = p.length === 2; return { folder: p[0], id: main ? p[1].replace(/\.jsonl$/, '') : p[1], main }; };
const addFile = (g, s, x) => { g.e.push(...x.e); if (s.main) g.main.push(...x.e); return g; };   // g.e: every entry of the session; g.main: its own thread's
// a session's own requests in [since, until): how many, the cache reads they caused, the model of the first
const mainOf = (entries, since = -Infinity, until = Infinity) => { const mine = entries.filter(e => e[0] >= since && e[0] < until);
  return { calls: mine.length, cache_read: mine.reduce((n, e) => n + e[1], 0), model: mine[0]?.[9] ?? null }; };
/** usage-context S1a: the window's account entries grouped by session. o: { cacheFile, since, until?, now? } -> { at, age_s, projectsDir (S1c: where a session's transcript is), total (the
 *  headline: readAccountUsage's sums), sessions: [{ id, folder, files, ...sums (sumEntries), main (mainOf) }] (only sessions with an entry in the window) } | null */
export function accountSessions(o) {
  const c = cacheOf(o.cacheFile);
  if (!c) return null;
  const by = new Map();
  for (const [f, x] of Object.entries(c.files)) {
    if (!x.e.length) continue;
    const s = sessionOf(path.relative(c.projectsDir, f)), k = s.folder + '/' + s.id;
    const g = by.get(k) || { folder: s.folder, id: s.id, files: 0, e: [], main: [] }; g.files++; by.set(k, addFile(g, s, x));
  }
  const sessions = [...by.values()].map(({ e, main, ...g }) => { const { provider: _p, files: _f, at: _a, age_s: _s, ...sum } = sumEntries(e, c.at, o); return { ...g, ...sum, main: mainOf(main, o.since, o.until) }; }).filter(g => g.messages);
  const total = sumEntries(Object.values(c.files).flatMap(x => x.e), c.at, o);
  return { at: c.at, age_s: total.age_s, projectsDir: c.projectsDir, total, sessions };
}
const SESS = new WeakMap();   // the cache read -> its sessions' entries: one pass per cache, every run a lookup and a sum of its own
/** usage-context S1a2: every session's entries in the account cache -> Map(session id -> { e: entries [ts, cacheR, cacheC, input, output, weighted,
 *  usd, family, thinking, model], subagent files under their parent (sessionOf), main: its own thread's alone }); null no cache. usageOfRun's o.sessions (a run sums its span) */
export function sessionUsage(cacheFile) { const c = cacheOf(cacheFile); return c ? sessionsOf(c) : null; }
/** sessionUsage on fs.promises, for a dashboard request (no sync fs call in a GET, META-DASH-ASYNC): the same memo per cache read */
export async function sessionUsageA(cacheFile) {
  let st; try { st = await fs.promises.stat(cacheFile); } catch { return null; }   // no cache yet (no refresh has run): ended Claude runs unpriced, as sessionUsage
  let h = readMemo.get(cacheFile);
  if (!h || h.mtimeMs !== st.mtimeMs || h.size !== st.size) {
    let c; try { c = validCache(JSON.parse(await fs.promises.readFile(cacheFile, 'utf8'))); } catch { return null; }   // torn or old-version cache: unpriced until the refresher rewrites it
    if (!c) return null;
    readMemo.set(cacheFile, h = { mtimeMs: st.mtimeMs, size: st.size, c });
  }
  return sessionsOf(h.c);
}
function sessionsOf(c) {
  if (SESS.has(c)) return SESS.get(c);
  const m = new Map();
  for (const [f, x] of Object.entries(c.files)) {
    if (!x.e.length) continue;
    const s = sessionOf(path.relative(c.projectsDir, f)); m.set(s.id, addFile(m.get(s.id) ?? { e: [], main: [] }, s, x));
  }
  SESS.set(c, m); SESS_AT.set(m, c.at);
  return m;
}
const SESS_AT = new WeakMap();   // a sessions read -> its cache's refresh time (pricedFrom)
/** usage-context S1d (DEC-b-525): where the account cache's prices start (ms; null no cache): its last refresh minus RETAIN_DAYS - every entry
 *  older was pruned at that save. Not the oldest entry: a session's first call comes after its run's start, so that would cut a whole run.
 *  src: a sessions read (sessionUsage / homeSessions) or a refresh's hand-over ({ at, entries }); a time read, no file read */
export function pricedFrom(src) {
  const t = Date.parse((src instanceof Map ? SESS_AT.get(src) : src?.at) ?? '');
  return Number.isFinite(t) ? t - RETAIN_DAYS * DAY : null;
}
/** an ended Claude run on the account that started before from (pricedFrom): not priced, counted "before the price window" (a live run is its transcript) */
export const beforePriceWindow = (r, from) => from !== null && r.state !== 'running' && onAccount(r.data || {}) && Date.parse(r.created) < from;
/** usage-context S1b: the account cache every reader prices an ended Claude run from. The dashboard's refresher keeps it in its first project's
 *  state, and a project that was first before left an older one beside it (a stale cache prices last week's sessions), so a reader with only
 *  its own state takes the newest of the home's project states (state's siblings); none: its own state's name (no file: sessionUsage null) */
export function accountCacheFile(state) {
  const root = path.dirname(path.resolve(state));
  let best = { f: path.join(path.resolve(state), 'account-usage.json'), m: -Infinity }, dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()); } catch { /* no state root yet: its own state's name */ }
  for (const d of dirs) { const f = path.join(root, d.name, 'account-usage.json'); try { const m = fs.statSync(f).mtimeMs; if (m > best.m) best = { f, m }; } catch { /* this project keeps no cache */ } }
  return best.f;
}
/** the home's sessions for a reader that has a project state (STATUS, the tick, cv, code card, collide): usageOfRun's o.sessions */
export const homeSessions = state => sessionUsage(accountCacheFile(state));
/** Claude account usage from the entries a refresh handed over (o.entries + o.at) or else from the cache file (o.cacheFile). */
const readClaude = o => (o.entries ? sumEntries(o.entries, o.at, o) : readAccountUsage(o));
/** Account-usage sources per provider (harness-agnostic): a provider without one has no account number ("account: n/a"). */
export const ACCOUNT_SOURCES = { claude: { refresh: refreshAccountUsage, read: readClaude } };
export function accountUsage(provider, o) { const s = ACCOUNT_SOURCES[provider]; return s ? s.read(o) : null; }
