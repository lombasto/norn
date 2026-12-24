// savings S1 (RM-b-23, SAVINGS.md 3.1): what the hand-offs saved - the same work's cost as ONE plain session per unit of work, no hand-off.
// ACTUAL: each ended Claude run's model calls from its transcript (standing.mjs transcriptTrace: one row per message id + request id, the
// line with the most output) inside its own time (start - 5 s .. end + 2 min: a resumed session's file holds the earlier run's lines too),
// plus its subagents', each priced at the list price table (livecost.mjs usageUsd). priced_ratio = that / the CLI's own cost_usd.
// COUNTERFACTUAL: a unit's sessions in start order become one session. A call keeps its own output, input and cache write; its cache read
// grows by `off` = the plain context at the end of the previous session minus this session's first context. A later session's first call
// writes nothing new (its write becomes a cache read: a plain session starts once); a call that missed the cache writes `off` again too.
// When the plain context reaches A the harness compacts: one summarising call (reads the context from the cache, writes S_OUT output),
// then the context is C0 (the unit's first context) + W, and that call reads C0 and writes W. Subagents cost the same on both sides.
// ASSUMPTION (written in SAVINGS_METHOD): the plain session makes the same calls with the same outputs; it only carries more context.
// RANGE: unit (resume links | lane + stage, a merge in both its resume links: classcost.mjs unitKey) x A (200k, 570k, 967k) x drop (calls a plain session would not make:
// the hand-off writing, and reads of the brief / hand-off / notes / rules / a file an earlier session of the unit read) or keep.
// Central = lane + stage, 967k, drop. lane and all are the what-if (one session per lane, one for the whole project). Check-ins are
// priced apart (`checkins`): net = saved - check-in cost, shown as it is when negative (Q-b-14). Node built-ins only.
// savings S2: the tick (tickSavings, at most once an hour) stores the reading in <state>/savings.json for the Spend page, which reads it and
// never replays a transcript inside a request (RM-b-82), and one line per closed week in savings-weeks.jsonl (storeSavings).
// savings S3 (SAVINGS.md 7.2 to 7.4): replay splits the plain cost by session (`per`), so a unit row carries a figure per run (`per_run`);
// laneLine / runLine / weekLine are the words of `norn savings --lane | --run | --weeks` (the Lanes row and the Runs drawer: S3b).
import path from 'node:path';
import fs from 'node:fs';
import { transcriptTrace, runTranscript } from './standing.mjs';
import { subFiles } from './agents.mjs';
import { usageUsd } from './livecost.mjs';
import { unitKey } from './classcost.mjs';
import { runCounts, outcomeOf, hasRun } from './runcount.mjs';
import { endMs } from './runchain.mjs';
import { readEvents, loadState } from './records.mjs';
import { weekStart, parseReset } from './cost.mjs';
import { atomicWrite } from './atomic.mjs';
import { localDay } from './clock.mjs';

// SAVINGS.md 3.2, the 47 compactions recorded on this machine: before = 203k minimum, 570k median, 967k a full window (no idle gap)
export const A_POINTS = [200000, 570000, 967000];
export const A_CENTRAL = 967000;
export const W = 41000;       // SAVINGS.md 3.2: the cache write of the first call after a compaction, median (27k to 76k)
export const S_OUT = 8000;    // SAVINGS.md 3.1: the output of one summarising call (the transcripts do not record its usage)
const DAY = 86400000, ENDED = ['exited', 'killed', 'lost'], RANGE_UNITS = ['links', 'stage'], WHAT_IF_A = [570000, 967000];

export const SAVINGS_METHOD = 'saved = the cost of the same work run as ONE plain session per unit of work (no hand-off) minus its actual cost. '
  + 'Actual: every ended Claude run\'s model calls from its transcript (and its subagents\'), priced at the list price table; priced_ratio = that / the CLI\'s own cost_usd, both '
  + 'over the runs with one of their own, shown because the price table is an estimate. Plain: the unit\'s sessions in start order as one session - each call keeps its output, input and cache write and reads '
  + 'from the cache the context the earlier sessions left (a later session\'s first write becomes a read); at A the harness compacts (one call reads the context and '
  + 'writes 8k output; the context is then the first context + 41k). Assumption: the plain session makes the same calls with the same outputs, it only carries more '
  + 'context; nothing recorded can test that. Range: unit = a resume chain or a lane + stage (each merge is a unit of its own); A = 200k, 570k or 967k (smallest, median, full window of the compactions '
  + 'measured here); drop or keep the calls a plain session would not make (hand-off writing; reads of the brief, hand-off, notes, rules or a file an earlier session read). '
  + 'Central: lane + stage, 967k, drop. Net = saved - the check-ins\' cost. Not in it: the reading a hand-off saves, prevented waste (counted, not priced), '
  + 'shell reads of files (the drop variant cannot see them: the true low end is slightly lower), runs with no transcript (not measured), running runs';

const norm = p => String(p ?? '').toLowerCase().replace(/\\/g, '/').replace(/\/+/g, '/');
const pos = v => Math.max(0, v);
/** one call at its model's list price with the given cache read and 5-min / 1-h writes (livecost usageUsd: the one price formula) */
const priced = (c, cr, w5, w1) => usageUsd({ input_tokens: c.inp, output_tokens: c.out, cache_read_input_tokens: pos(cr), cache_creation_input_tokens: pos(w5) + pos(w1),
  cache_creation: { ephemeral_5m_input_tokens: pos(w5) } }, c.model);
const actualUsd = c => priced(c, c.cr, c.cw5, c.cw - c.cw5), callsUsd = cs => cs.reduce((a, c) => a + actualUsd(c), 0);

// ---------- one run's calls ----------
// trace rows [ts, cache_read, input, cache_create, output, model, write_5m]; tools by request # (uses: main chain only, so a transcript with
// side-chain lines, older Claude Code, maps none and its drop variant drops nothing); a call's results = the tool items written after it
function callsOf(file, from, to, cache) {
  const t = transcriptTrace(file, cache); if (!t) return null;
  const tools = new Map(), tok = new Map();
  if (t.reqs.length === t.e.length) for (const [i, name, arg] of t.uses) { if (!tools.has(i)) tools.set(i, []); tools.get(i).push({ name, path: /^(Read|Write|Edit|NotebookEdit)$/.test(name) ? norm(arg) : '', cmd: /^(Bash|PowerShell)$/.test(name) ? String(arg ?? '') : '' }); }
  for (const [at, src, n] of t.items) if (String(src).startsWith('tool:')) tok.set(at - 1, (tok.get(at - 1) ?? 0) + n);
  return t.e.map((x, i) => ({ t: x[0], cr: x[1], inp: x[2], cw: x[3], out: x[4], model: x[5] || null, cw5: x[6] ?? 0, ctx: x[1] + x[2] + x[3], tools: tools.get(i) ?? [], tok: tok.get(i) ?? 0 }))
    .filter(c => c.ctx > 0 && c.t >= from && c.t <= to).sort((a, b) => a.t - b.t);
}
/** an ended run (fold item) -> { calls, sub, usd } | null (no transcript); o: { projectsDir, cache } */
export function callsOfRun(r, o = {}) {
  const file = runTranscript(r, o); if (!file) return null;
  const from = Date.parse(r.created) - 5000, to = (endMs(r) || Date.parse(r.updated)) + 120000, calls = callsOf(file, from, to, o.cache);
  if (!calls) return null;
  const sub = subFiles(file).flatMap(f => callsOf(f, from, to, o.cache) ?? []);
  return { calls, sub, usd: callsUsd(calls) + callsUsd(sub) };
}

// ---------- the calls a plain session would not make ----------
// a shell write into a hand-off file counts too: the trace keeps a command's first 400 characters (standing.mjs useArg), so the `norn done
// --outcome handoff` after a heredoc that writes the hand-off is often cut off (norn 11-16..11-21: 55 dropped calls fewer without it)
const SHELL_HANDOFF = /norn(\.mjs)?\s+done\s+--outcome\s+handoff|(>|\b(tee|set-content|out-file)\s)\s*["']?[^\s|;&"']*hand-?off/i;
const isHandoffWrite = t => (/^(Write|Edit)$/.test(t.name) && /handoff/i.test(t.path)) || (/^(Bash|PowerShell)$/.test(t.name) && SHELL_HANDOFF.test(t.cmd));
/** a Read of session r: 'brief' | 'handoff' | 'notes' | 'rules' | 'reread' (a file an earlier session of the unit read) | null */
function readClass(t, r, seenBefore) {
  if (t.name !== 'Read' || !t.path) return null;
  const d = r.data || {}, brief = norm(d.brief), notes = norm(d.notes);
  if (brief && t.path === brief) return 'brief';
  if (/handoff/i.test(t.path)) return 'handoff';
  if (notes && (t.path === notes || t.path.startsWith(path.posix.dirname(notes) + '/'))) return 'notes';
  if (/(^|\/)(claude|agents)\.md$|\/instructions\/|decision-rules|\/packs\//.test(t.path)) return 'rules';
  return seenBefore.has(t.path) ? 'reread' : null;
}

// ---------- the replay ----------
/** unit: [{ run, m }] in start order; v: { A, W, drop } -> { usd, per (what each session adds to usd), compactions, peak, dropped } (the plain session's cost and context) */
export function replay(unit, v) {
  let usd = 0, compactions = 0, peak = 0, dropped = 0, E = null, C0 = null;
  const seen = new Set(), at = [];   // files read by earlier sessions of the unit; usd at each session's start
  for (let s = 0; s < unit.length; s++) {
    const { run, m } = unit[s], calls = m.calls;
    at.push(usd);
    usd += callsUsd(m.sub);   // subagents: the same in a plain session
    if (!calls.length) continue;
    C0 ??= calls[0].ctx;
    // the hand-off tail: from the first call that writes the hand-off to the session's end (not the last session's: nothing follows it)
    const hand = outcomeOf(run) === 'handoff' && s < unit.length - 1 ? calls.findIndex(c => c.tools.some(isHandoffWrite)) : -1;
    let off = E === null ? 0 : E - calls[0].ctx;
    const here = new Set();
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i], cls = c.tools.map(t => readClass(t, run, seen));
      for (const t of c.tools) if (t.name === 'Read' && t.path) here.add(t.path);
      // a later session's call whose every action re-reads what one session already holds, or the hand-off tail: not made; what it appended is not carried
      if (v.drop && ((E !== null && c.tools.length > 0 && cls.every(Boolean)) || (hand >= 0 && i >= hand))) { dropped++; off -= c.tok + c.out; continue; }
      const ctx = c.ctx + off;
      if (ctx >= v.A) {   // the harness compacts before this call, which then reads C0 and writes W
        usd += usageUsd({ cache_read_input_tokens: ctx, output_tokens: S_OUT }, c.model) + usageUsd({ input_tokens: c.inp, output_tokens: c.out, cache_read_input_tokens: C0, cache_creation_input_tokens: v.W }, c.model);
        compactions++; off = C0 + v.W - c.ctx; peak = Math.max(peak, C0 + v.W);
        continue;
      }
      peak = Math.max(peak, ctx);
      const first = E !== null && i === 0, miss = i > 0 && c.cr < 0.5 * c.ctx;   // miss: the cache had expired, the carried context is written again too
      usd += first ? priced(c, c.cr + off + c.cw, 0, c.cw5) : miss ? priced(c, c.cr, c.cw5, c.cw - c.cw5 + off) : priced(c, c.cr + off, c.cw5, c.cw - c.cw5);
    }
    const L = calls.at(-1);
    E = L.ctx + L.out + off;
    for (const x of here) seen.add(x);
  }
  return { usd, per: at.map((a, s) => (at[s + 1] ?? usd) - a), compactions, peak, dropped };
}

// ---------- units ----------
const linksKey = (r, byId) => unitKey({ ...r, data: { ...r.data, stage: null } }, byId);
const KEYS = { links: linksKey, stage: unitKey, lane: (r, byId) => r.data?.lane ?? linksKey(r, byId), all: () => 'all' };
/** runs (fold items) -> [{ key, runs }] for unit mode links | stage | lane | all, each in start order */
export function unitsOf(runs, mode, byId) {
  const g = new Map();
  for (const r of runs) { const k = KEYS[mode](r, byId); if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  return [...g.entries()].map(([key, rs]) => ({ key, runs: rs.sort((a, b) => Date.parse(a.created) - Date.parse(b.created)) }));
}
const vkey = (A, drop) => `${A}|${drop ? 'drop' : 'keep'}`;
// an ended unit's replays, memoised on its runs' ids + updated (as cost.mjs usageOfRun): every A x drop / keep
function unitResult(u, measured, memo) {
  const mk = 'savings:' + u.runs.map(r => r.id + '@' + r.updated).join(',');
  if (memo.has(mk)) return memo.get(mk);
  const unit = u.runs.map(run => ({ run, m: measured.get(run.id) })), by = {};
  for (const A of A_POINTS) for (const drop of [true, false]) by[vkey(A, drop)] = replay(unit, { A, W, drop });
  const v = { actual: unit.reduce((a, x) => a + x.m.usd, 0), peak: Math.max(0, ...unit.flatMap(x => x.m.calls.map(c => c.ctx))), by };
  memo.set(mk, v);
  return v;
}
const span = xs => ({ low: Math.min(...xs), high: Math.max(...xs) });

// ---------- counted, not priced (SAVINGS.md 3.4) ----------
function countsOf(p, runs, since, now) {
  const real = runs.filter(hasRun), c = runCounts(runs, () => 0);
  const resumes = real.flatMap(r => (r.history || []).filter(h => h.ev === 'resume').map(h => [r, h.data || {}]));
  const refused = {}, orders = { no_new_step: 0, handoff: 0 }, ruled = {};
  for (const [, d] of resumes) if (d.refused) { const k = String(d.refused).replace(/\s*\d+\s*\/\s*\d+\s*$/, '').trim() || 'other'; refused[k] = (refused[k] ?? 0) + 1; }
  for (const r of p.state ? real : []) {
    let x = null; try { x = JSON.parse(fs.readFileSync(path.join(p.state, 'ctx', r.id + '.json'), 'utf8')); } catch { /* no order sent to this run */ }
    for (const k of Object.keys(orders)) if (x?.sent?.includes(k)) orders[k]++;
  }
  const g = p.state ? readEvents(path.join(p.state, 'guard.jsonl')).filter(e => Date.parse(e.ts) >= since && Date.parse(e.ts) <= now) : [];
  for (const e of g.filter(e => e.ev === 'rule')) { const k = e.data?.action ?? 'other'; ruled[k] = (ruled[k] ?? 0) + 1; }
  return { pieces: c.work.pieces, chained: c.work.chained, auto_resumes: resumes.filter(([r, d]) => d.next && outcomeOf(r) === 'handoff').length, refused,
    slop_resumes: real.filter(r => r.data?.slop_of).length, orders, alarms: { raised: g.filter(e => e.ev === 'create').length, ruled } };
}

// ---------- one project ----------
function projectOf(p, { now, since, ro, memo }) {
  const all = (p.items || []).filter(i => i.kind === 'run'), byId = new Map(all.map(i => [i.id, i]));
  const inWin = all.filter(i => Date.parse(i.created) >= since && Date.parse(i.created) <= now), ended = inWin.filter(i => ENDED.includes(i.state));
  const measured = new Map();
  for (const r of ended) { const m = callsOfRun(r, ro); if (m) measured.set(r.id, m); }
  const ok = ended.filter(r => measured.has(r.id)), work = ok.filter(r => r.data?.kind !== 'checkin'), checks = ok.filter(r => r.data?.kind === 'checkin');
  // a run that resumes its predecessor's session (same session id) gets a CLI cost_usd of the WHOLE session, the predecessor's calls included
  // (norn 11-16..11-21: all 23 runs priced below 0.98 of the CLI; the other 173 at 1.010): out of the CLI side of the ratio, never priced twice
  const sameSession = r => !!r.data?.resume_of && byId.get(r.data.resume_of)?.data?.session_id === r.data.session_id;
  const runsUsd = rs => rs.reduce((a, r) => a + measured.get(r.id).usd, 0);
  const actual = runsUsd(work), cli = work.filter(r => Number.isFinite(r.end?.cost_usd) && !sameSession(r)), cliUsd = cli.reduce((a, r) => a + r.end.cost_usd, 0);
  const results = Object.fromEntries(['links', 'stage', 'lane', 'all'].map(mode => [mode, unitsOf(work, mode, byId).map(u => ({ u, x: unitResult(u, measured, memo) }))]));
  const plainOf = (mode, A, drop) => results[mode].reduce((a, { x }) => a + x.by[vkey(A, drop)].usd, 0);
  const range = RANGE_UNITS.flatMap(mode => A_POINTS.flatMap(A => [true, false].map(drop => plainOf(mode, A, drop))));
  const plain = { ...span(range), central: plainOf('stage', A_CENTRAL, true) };
  const saved = { low: plain.low - actual, central: plain.central - actual, high: plain.high - actual };
  const checkins = { ticks: checks.length, usd: runsUsd(checks) };
  const whatIf = mode => span(WHAT_IF_A.flatMap(A => [true, false].map(drop => plainOf(mode, A, drop) - actual)));
  const units = results.stage.map(({ u, x }) => {
    const ps = A_POINTS.flatMap(A => [true, false].map(drop => x.by[vkey(A, drop)].usd)), c = x.by[vkey(A_CENTRAL, true)], d = u.runs[0].data || {};
    return { key: u.key, lane: d.lane ?? null, stage: d.stage ?? null, sessions: u.runs.length, runs: u.runs.map(r => r.id), actual_usd: x.actual, plain_usd: c.usd,
      plain_low: Math.min(...ps), plain_high: Math.max(...ps), saved_usd: c.usd - x.actual, peak: x.peak, plain_peak: c.peak,
      per_run: u.runs.map((r, i) => { const xs = A_POINTS.flatMap(A => [true, false].map(drop => x.by[vkey(A, drop)].per[i]));
        return { id: r.id, actual_usd: measured.get(r.id).usd, plain_usd: c.per[i], plain_low: Math.min(...xs), plain_high: Math.max(...xs) }; }) };
  }).sort((a, b) => b.saved_usd - a.saved_usd);
  return { project: p.project, runs: work.length, actual_usd: actual, cli_usd: cliUsd, priced_ratio: cliUsd > 0 ? runsUsd(cli) / cliUsd : null,
    plain, saved, checkins, net: { low: saved.low - checkins.usd, central: saved.central - checkins.usd, high: saved.high - checkins.usd },
    what_if: { lane: whatIf('lane'), all: whatIf('all'), a: WHAT_IF_A }, units, counts: countsOf(p, inWin, since, now), unmeasured: ended.length - ok.length,
    unmeasured_runs: ended.filter(r => !measured.has(r.id)).map(r => r.id) };
}

/**
 * parts: [{ project, items (fold items), state (its state dir: ctx/ orders, guard.jsonl) }] (as usageWeek); o: { now, since | days (7), projectsDir,
 * cache (transcript tails), memo (ended units) } -> { now, since, days, window, projects: [{ project, runs, actual_usd, cli_usd, priced_ratio,
 * plain, saved, net: { low, central, high }, checkins: { ticks, usd }, what_if: { lane, all: { low, high }, a (the compaction points it spans) }, units (per lane + stage,
 * each with per_run: [{ id, actual_usd, plain_usd, plain_low, plain_high }]), counts, unmeasured, unmeasured_runs (their ids) }], method }
 */
export function savingsOf(parts, o = {}) {
  const now = o.now ?? Date.now(), since = o.since ?? now - (o.days ?? 7) * DAY, ro = { projectsDir: o.projectsDir, cache: o.cache || new Map() }, memo = o.memo || new Map();
  return { now: new Date(now).toISOString(), since: new Date(since).toISOString(), days: Math.round((now - since) / DAY * 10) / 10, window: 'rolling',
    projects: parts.map(p => projectOf(p, { now, since, ro, memo })), method: SAVINGS_METHOD };
}

// ---------- savings S2: the stored reading and the closed weeks (SAVINGS.md 7.4) ----------
export const savingsFile = state => path.join(state, 'savings.json');
export const weeksFile = state => path.join(state, 'savings-weeks.jsonl');
const HOUR = 3600000, MONDAY = Date.parse('1970-01-05T00:00:00Z');   // no plan reset: a week ends Monday 00:00Z
/**
 * a savingsOf reading -> savings.json (whole, atomic: the dashboard reads it at any moment), and the week that closed last (at the plan
 * reset, o.resetAt, else Monday 00:00Z) its one line in savings-weeks.jsonl when this reading is its first in the day after it closed:
 * the line names the window the reading covers (a rolling 7 days, not the week's exact bounds - no second replay); a later reading skips it.
 * -> the week row it wrote, or null (none due, or already written)
 */
export function storeSavings(state, s, o = {}) {
  atomicWrite(savingsFile(state), JSON.stringify(s), { dir: true });
  const now = Date.parse(s.now), r = Date.parse(parseReset(o.resetAt) ?? o.resetAt ?? ''), end = weekStart(Number.isFinite(r) ? r : MONDAY, now), to = new Date(end).toISOString();
  if (now - end > DAY) return null;
  let lines = ''; try { lines = fs.readFileSync(weeksFile(state), 'utf8'); } catch { /* no week written yet */ }
  if (lines.split('\n').some(l => { try { return JSON.parse(l).week_to === to; } catch { return false; /* a torn last line: not this week's */ } })) return null;
  const row = { week_to: to, since: s.since, now: s.now, projects: s.projects.map(p => ({ project: p.project, runs: p.runs,
    actual_usd: p.actual_usd, saved: p.saved, checkins: p.checkins, net: p.net, unmeasured: p.unmeasured })) };
  fs.appendFileSync(weeksFile(state), JSON.stringify(row) + '\n');
  return row;
}
/**
 * the tick's phase: the tick's project read again and stored when its reading is an hour old (the replay reads every ended run's
 * transcript: seconds). The start mark keeps a second tick (or a replay that failed) from starting another inside the hour.
 * p: the project; o: { now, projectsDir (machine.json's claude.projects_dir, as the guard watch), resetAt } -> a tick.log line (with the week it closed), or null (not due)
 */
export function tickSavings(p, state, o = {}) {
  const now = o.now ?? Date.now(), mark = path.join(state, 'savings.started'), age = f => { try { return now - f(); } catch { return Infinity; /* none yet: due */ } };
  if (age(() => Date.parse(JSON.parse(fs.readFileSync(savingsFile(state), 'utf8')).now)) < HOUR || age(() => Number(fs.readFileSync(mark, 'utf8'))) < HOUR) return null;
  fs.writeFileSync(mark, String(now));
  const s = savingsOf([{ project: p.name, items: Object.values(loadState(state).items), state }], { now, projectsDir: o.projectsDir });
  const w = storeSavings(state, s, { resetAt: o.resetAt }), x = s.projects[0];
  return `savings: stored (${x.runs} runs${x.runs ? `, saved about ${usd0(x.saved.central)}, net about ${sgn(x.net.central)}` : ''})${w ? `; ${weekLine(w)}` : ''}`;
}

// ---------- the words (SAVINGS.md 7.2 / 7.3: always "about", always the range, the check-ins and the net beside the saving) ----------
const usd2 = v => `${Number(v.toFixed(2)) < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`, usd0 = v => `${Math.round(v) < 0 ? '-' : ''}$${Math.abs(Math.round(v))}`, sgn = v => (Math.round(v) > 0 ? '+' : '') + usd0(v);
const k = v => `${Math.round(v / 1000)}k`;
const rng = (x, f = usd0) => `${f(x.low)} to ${f(x.high)}`;
const NONE = 'none: no hand-off', plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const placeOf = u => `${u.lane ?? '-'} | ${u.stage ?? u.key.split('|').pop()}`;   // a unit as people know it: its key names a merge by its first run
// units (one, or a lane's) summed and worded: the figures the lane line and the table rows of `norn savings` both print - one set of words
function unitWords(us) {
  const t = us.reduce((a, u) => ({ sessions: a.sessions + u.sessions, actual: a.actual + u.actual_usd, plain: a.plain + u.plain_usd, low: a.low + u.plain_low, high: a.high + u.plain_high,
    peak: Math.max(a.peak, u.peak), plain_peak: Math.max(a.plain_peak, u.plain_peak) }), { sessions: 0, actual: 0, plain: 0, low: 0, high: 0, peak: 0, plain_peak: 0 });
  return { sessions: t.sessions, actual: usd2(t.actual), plain: usd2(t.plain), range: rng(t, usd2), saved: usd2(t.plain - t.actual),
    saved_range: rng({ low: t.low - t.actual, high: t.high - t.actual }, usd2), peak: k(t.peak), plain_peak: k(t.plain_peak) };
}
/** a reading + a project's name (none: its first) -> that project's row with the reading's time, window and method, as laneLine, runLine and the Spend page read it; null: no such row */
export const rowOf = (s, name) => { const x = s?.projects?.find(q => name === undefined || q.project === name); return x ? { ...x, at: s.now, since: s.since, days: s.days, method: s.method } : null; };
/** a stored reading the words can read: S3's per_run on every unit and unmeasured_runs (a file the tick wrote before S3 has neither: no line until it writes again) */
export const wordable = p => Array.isArray(p?.units) && p.units.every(u => Array.isArray(u.per_run)) && Array.isArray(p.unmeasured_runs);
/** a project's reading (rowOf) + a lane -> SAVINGS.md 7.2's lane line: its units (one per stage) summed. It names the reading's days: the page prints it under the lane's cost to date */
export function laneLine(p, lane) {
  const us = p.units.filter(u => u.lane === lane), at = `${lane}, last ${plural(p.days, 'day')}: `;
  if (!us.length) return `${at}no ended work run with a transcript`;
  const w = unitWords(us), head = `${at}${plural(w.sessions, 'session')}, ${w.actual}`;
  if (us.every(u => u.sessions === 1)) return `${head} · ${NONE}`;
  return `${head}. As one plain session per stage about ${w.plain} (${w.range}); hand-offs saved about ${w.saved} (${w.saved_range}). Context peaked at ${w.peak}; one session would have reached ${w.plain_peak}.`;
}
/**
 * a project's reading + a run id -> SAVINGS.md 7.4's run line: its own calls, plain minus actual. A first session carries nothing over, but one plain session would not have
 * written its hand-off: the lines of a unit's runs add up to what the unit saved.
 * p: rowOf. A run in no unit says why (SAVINGS.md 7.3): it started before the reading's days, or (started, ended: its times) it ended after the dashboard's reading, the tick's of the
 * last hour. The CLI reads afresh and passes no end.
 */
export function runLine(p, id, { started, ended } = {}) {
  const u = p.units.find(x => x.per_run.some(r => r.id === id));
  if (!u) return p.unmeasured_runs.includes(id) ? `${id}: not measured (no transcript)` : Date.parse(started) < Date.parse(p.since) ? `${id}: older than the ${plural(p.days, 'day')} this reading covers`
    : Date.parse(ended) > Date.parse(p.at) ? `${id}: not read yet (the tick reads the savings hourly)` : `${id}: not in this reading (no ended work run with a transcript)`;
  const i = u.per_run.findIndex(r => r.id === id), r = u.per_run[i], head = `${id} (${placeOf(u)}, session ${i + 1} of ${u.sessions}): cost ${usd2(r.actual_usd)}`;
  if (u.sessions === 1) return `${head} · ${NONE}`;
  const lo = r.plain_low - r.actual_usd, hi = r.plain_high - r.actual_usd;
  return `${head}; its calls in one plain session about ${usd2(r.plain_usd)} (${usd2(r.plain_low)} to ${usd2(r.plain_high)}): saved about ${usd2(r.plain_usd - r.actual_usd)} (${usd2(lo)} to ${usd2(hi)})`;
}
/** one savings-weeks.jsonl row -> SAVINGS.md 7.2's weekly sentence, its projects summed (the row keeps the priced figures, not the counts) */
export function weekLine(w) {
  const sum = f => w.projects.reduce((a, p) => a + f(p), 0), tri = f => ({ low: sum(p => f(p).low), central: sum(p => f(p).central), high: sum(p => f(p).high) });
  const runs = sum(p => p.runs), ticks = sum(p => p.checkins.ticks), ck = usd2(sum(p => p.checkins.usd)), nm = sum(p => p.unmeasured), saved = tri(p => p.saved), net = tri(p => p.net);
  const head = `Week to ${localDay(w.week_to)}: `, tail = nm ? ` Not measured (${nm}): no transcript.` : '';
  if (!runs) return `${head}no ended work run with a transcript · check-ins ${ck} (${ticks}).${tail}`;
  return `${head}${plural(runs, 'work run')} ${usd2(sum(p => p.actual_usd))}, ${plural(ticks, 'check-in')} ${ck}. Hand-offs saved about ${usd0(saved.central)} (${rng(saved)}) against one session per task; net about ${sgn(net.central)} (${rng(net, sgn)}).${tail}`;
}
/** savingsOf -> the text of `norn savings` */
export function formatSavings(s) {
  const out = [];
  for (const p of s.projects) {
    out.push(`${p.project}: the last ${s.days} days (since ${s.since.slice(0, 16)}Z), ended runs`);
    if (!p.runs) { out.push(`  no ended work run with a transcript${p.unmeasured ? `; not measured (${p.unmeasured})` : ''}`, ''); continue; }
    out.push(`  The work cost ${usd2(p.actual_usd)} in ${p.runs} runs. Run as one plain session per task, with no hand-off, the same model calls would have cost about ${usd0(p.plain.central)} (${rng(p.plain)}).`,
      `  saved about ${usd0(p.saved.central)} (${rng(p.saved)}) · check-ins cost ${usd2(p.checkins.usd)} (${p.checkins.ticks}) · net about ${sgn(p.net.central)} (${rng(p.net, sgn)})`,
      `  what if one plain session per lane: saved ${rng(p.what_if.lane)}; one for the whole project: ${rng(p.what_if.all)} (A ${k(p.what_if.a[0])} to ${k(p.what_if.a.at(-1))})`,
      `  priced / CLI cost: ${p.priced_ratio === null ? '-' : p.priced_ratio.toFixed(3)}, both over the runs with a CLI cost of their own (the price table is an estimate; the CLI's own figure ${usd2(p.cli_usd)})${p.unmeasured ? ` · not measured (${p.unmeasured}): no transcript` : ''}`);
    const multi = p.units.filter(u => u.sessions > 1), one = p.units.length - multi.length;
    if (multi.length) {
      out.push('  lane | stage                          sessions    actual  one plain session (range)        saved   peak context Norn / plain');
      for (const u of multi) { const w = unitWords([u]); out.push(`  ${placeOf(u).slice(0, 38).padEnd(38)} ${String(w.sessions).padStart(5)}  ${w.actual.padStart(9)}  ${w.plain.padStart(9)} (${w.range})  ${w.saved.padStart(8)}   ${w.peak} / ${w.plain_peak}`); }
    }
    if (one) out.push(`  ${plural(one, 'unit')} of one session: ${NONE}`);
    const c = p.counts, ref = Object.entries(c.refused).map(([w, n]) => `${n} ${w}`).join(', '), ru = Object.entries(c.alarms.ruled).map(([w, n]) => `${n} ${w}`).join(', ');
    out.push(`  counted, not priced: ${c.auto_resumes} auto-resumes after a hand-off · resumes refused ${ref || '0'} · ${c.slop_resumes} sent back by the slop check · orders ${c.orders.no_new_step} no-new-step / ${c.orders.handoff} hand-off · ${c.alarms.raised} usage alarms${ru ? ` (rulings: ${ru})` : ''} · ${c.pieces} pieces of work, ${c.chained} continued in a later run`, '');
  }
  out.push(`how this is estimated: ${s.method}`);
  return out.join('\n');
}
