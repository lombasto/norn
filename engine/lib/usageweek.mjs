// META-GUARD R1 item 2 (DIR-23): where the week's tokens went - one row per (project, lane, stage): runs, tokens by type (input /
// cache write / cache read / output - never summed: each has its own list price per model), list-price $ (usage-priced S1: each run's
// tokens x its model's price), ~share of the weekly plan ($ / the budget's usd_per_pct; "~" always), outcomes (done / stopped / handoff,
// merged = the merges the group's runs landed in: dlvmerge.mjs mergeRounds), tokens per merge; the top 5 spenders by $ with why (its own turns x
// their mean context, what its subagents read).
// Derived only: run records + cost.mjs (usageOfRun) + standing.mjs (turns, the context split) + deliverable facts (cv.mjs). model-limits S2c:
// each row names the catalogue families its runs ran on; the caller's readings (calib.readingsNow) ride along. usage-context S7c: one fact
// per run (its runKey: model version, window, effort - models.mjs) summed by ONE cell sum (cellSum) into the lane / stage rows, the key rows
// (norn usage --by model) and the cross block (a lane / agent that ran on 2+ keys), so the key rows cannot drift from the lane totals.
// usage-speed S1: usagePool, the dashboard's worker thread for the Spend page's roll-ups (at the end of this file). usage-context S1a: the sessions outside
// runs (outsideOf): each Claude session in a project's folders on no run record, and the account headline split into runs, hand sessions and elsewhere.
// usage-context S1a2: with the account cache (o.accountFile) an ended Claude run is priced from its session there (cost.mjs sessionUsage: the
// transcript and its subagent files), the source the split reads, so runs + hand + elsewhere = the headline.
// usage-context S3: each fact carries its hand-off churn (sizing.mjs runChurn); the cell sum adds the turns' median and max and the churn,
// shown on the lane / stage rows with ctx/turn, and a footer line: the window's churn as a share of its cache reads.
// usage-context S1c: Norn's own chat (its thread's segment sessions) is its own outside row, and each hand / chat session is keyed like a run
// (runKey: the model of its first request, the effort its transcript or segment records) and summed by the same cellSum into the key rows.
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { usageOfRun, weekStart, parseReset, costRollup, primeUsage, accountSessions, sessionUsage, runSession } from './cost.mjs';
import { classCost } from './classcost.mjs';
import { openStore, ctxStoreDir } from './ctxitems.mjs';
import { measureRun, runTranscript, transcriptTrace } from './standing.mjs';
import { contextSources, fileReads, FILES_METHOD, M } from './guard.mjs';
import { fwd } from './config.mjs';
import { threadFile } from './chatact.mjs';
import { runCounts, countsLine, hasRun } from './runcount.mjs';
import { loadCatalogue, runKey } from './models.mjs';
import { runChurn } from './sizing.mjs';
import { median } from './plan.mjs';

const DAY = 86400000;
const OUTS = ['done', 'stopped', 'handoff'];
const zero = () => ({ input: 0, cache_create: 0, cache_read: 0, output: 0, thinking: 0 });
// code-tokens S7: a file a run read -> the project's file: relative to the run's worktree, else a lane / Claude Code worktree copy (readev.mjs), else the full path
const wtRel = s => s.match(/\/(?:wt|worktrees)\/[^/]+\/(.+)$/)?.[1] ?? null;
function projectFile(file, wt) {
  const f = fwd(file), W = wt ? fwd(wt).replace(/\/+$/, '').toLowerCase() + '/' : null;
  return wtRel(f) ?? (W && f.toLowerCase().startsWith(W) ? f.slice(W.length) : f);   // a lane copy first: a main-checkout run reading state/<p>/wt/<lane>/x
}

// usage-context S7c: the effort a session ran on = its transcript's first assistant line's `effort` (Claude Code writes it on each; no
// record keeps it). Read from the head only (the final measures an ended run, so its transcript is otherwise not read whole), found once.
// S1c: and that line's model (a hand / chat session's key: no record names it). -> { model, effort } | null (no transcript, or no assistant line)
function txHead(file, cache) {
  const k = '\u0000head:' + file;
  if (cache.has(k)) return cache.get(k);
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }   // no transcript (moved, pruned): the effort it ran at is not known, no flag
  try {
    const b = Buffer.alloc(1 << 16), dec = new StringDecoder('utf8');
    let rest = '';
    for (let pos = 0, n; pos < 1 << 22 && (n = fs.readSync(fd, b, 0, b.length, pos)) > 0; pos += n) {
      const lines = (rest + dec.write(b.subarray(0, n))).split('\n');
      rest = lines.pop();
      for (const l of lines) {
        if (!l.includes('"type":"assistant"')) continue;
        let j = null;
        try { j = JSON.parse(l); } catch { continue; }   // a torn line: the next assistant line answers
        // a <synthetic> line (an interrupted request, Claude Code's own) ran no model: the first claude-* request, the ones the account counts
        if (j.type === 'assistant' && /^claude-/.test(j.message?.model ?? '')) { const h = { model: j.message?.model ?? null, effort: j.effort ?? null }; cache.set(k, h); return h; }
      }
    }
    return null;
  } finally { fs.closeSync(fd); }
}

/**
 * The ONE cell sum (PLAN-effort 3.4: dyn-effort S4's `norn pick --report` calls it, no second sum). facts: one per run, as usageWeek builds
 * them ({ r (the fold item), family, key (runKey), state, outcome, tokens | null, usd, pct, other_tokens, merged (its project's and its round's id | null), turns (the
 * requests of its own thread, no subagent's; null: not known), main_read (the cache reads of those), effort_ran, churn (null: not read) }); keyOf(fact) -> a plain object.
 * -> [{ key, runs, running, pieces (runcount.mjs: a hand-off chain inside the cell is one),
 * tokens, usd (null: none of its runs was measured), pct, other_tokens, turns, turns_med, turns_max (of the runs whose turns are known; null none), ctx_mean (the cache reads
 * of those turns / their number), churn (its facts' summed; null: none read), outcomes, merged, per_done ($ of
 * all its runs / its done runs), per_merged, families, effort_differs }] in first-seen order
 */
export function cellSum(facts, keyOf) {
  const cells = new Map(), usdOf = new Map(facts.map(f => [f.r, f.usd]));
  for (const f of facts) {
    const key = keyOf(f), id = JSON.stringify(key);
    let c = cells.get(id);
    if (!c) cells.set(id, c = { key, rs: [], running: 0, tokens: zero(), usd: 0, pct: null, other_tokens: 0, turns: 0, turnCr: 0, ts: [], churn: null,
      outcomes: { done: 0, stopped: 0, handoff: 0, other: 0 }, branches: new Set(), families: new Set(), effort_differs: 0 });
    c.rs.push(f.r);
    if (f.tokens) c.read = true;
    if (f.family) c.families.add(f.family);
    if (f.state === 'running') c.running++; else c.outcomes[OUTS.includes(f.outcome) ? f.outcome : 'other']++;
    if (f.tokens) { for (const k of Object.keys(c.tokens)) c.tokens[k] += f.tokens[k]; c.usd += f.usd; }
    if (f.pct !== null) c.pct = (c.pct ?? 0) + f.pct;
    c.other_tokens += f.other_tokens;
    if (f.turns) { c.turns += f.turns; c.turnCr += f.main_read; c.ts.push(f.turns); }
    if (f.churn !== null && f.churn !== undefined) c.churn = (c.churn ?? 0) + f.churn;
    if (f.merged) c.branches.add(f.merged);
    if (f.effort_ran && f.effort_ran !== f.key.effort) c.effort_differs++;
  }
  return [...cells.values()].map(({ rs, branches, turnCr, ts, read, ...c }) => {
    const n = branches.size;
    if (!read) c.tokens = c.usd = null;   // no run of the cell was measured (a CLI that reports no tokens): not known, never 0
    return { ...c, turns: ts.length ? c.turns : null, turns_med: median(ts), turns_max: ts.length ? Math.max(...ts) : null, runs: rs.length, pieces: runCounts(rs, r => usdOf.get(r)).work.pieces, ctx_mean: c.turns ? turnCr / c.turns : null, outcomes: { ...c.outcomes, merged: n }, merged: n,
      per_done: read && c.outcomes.done ? c.usd / c.outcomes.done : null,
      per_merged: read && n ? { cache_read: c.tokens.cache_read / n, output: c.tokens.output / n, pct: c.pct === null ? null : c.pct / n, usd: c.usd / n } : null };
  });
}
// usage-speed S1: an ended run's transcript search, once - a run with none (pruned, never written) stat'ed every folder of the projects dir
// at each sum: 260 ms of a warm 350 ms dashboard ask
function txOf(r, x) {
  const k = '\u0000tx:' + r.id + '@' + r.updated, ended = r.state !== 'running';
  if (ended && x.cache.has(k)) return x.cache.get(k);
  const f = runTranscript(r, x.so); if (ended) x.cache.set(k, f); return f;
}
// one run's fact (cellSum's input): its usage, its key, its turns, the effort its transcript ran at. x: { p, ro, so (measureRun's o), merged, cat, perPct, cache,
// money (no measureRun) }
// a run's transcript reads: its measure (the context of its first turn) and the effort it ran at; none in money mode
function readsOf(r, u, x) {
  if (x.money) return { m: null, ran: null };
  const m = u.tokens ? measureRun(r, x.so) : null, tf = u.family === 'claude' && r.data?.effort ? m?.transcript ?? txOf(r, x) : null;
  return { m, ran: tf ? txHead(tf, x.cache)?.effort ?? null : null };
}
// usage-context S3: a continuation's churn (its and its predecessor's transcripts), once per ended pair; no predecessor 0; money mode reads none
function churnOfRun(r, x) {
  if (x.money) return null;
  const prev = r.data?.resume_of ? x.byId.get(r.data.resume_of) ?? null : null;
  if (!prev) return 0;
  const k = '\u0000churn:' + r.id + '@' + r.updated + '/' + prev.updated, ended = r.state !== 'running' && prev.state !== 'running';
  if (ended && x.cache.has(k)) return x.cache.get(k);
  const c = runChurn(r, prev, { projectsDir: x.so.projectsDir, cache: x.cache }).churn; if (ended) x.cache.set(k, c); return c;
}
function factOf(r, x) {
  const d = r.data || {}, u = usageOfRun(r, x.ro), { m, ran } = readsOf(r, u, x), key = runKey(r, { cat: x.cat, ran: u.main?.model });
  return { r, project: x.p.project, lane: d.lane ?? '-', stage: d.stage ?? '-', agent: d.agent || d.kind || '-', family: key.family, key, state: r.state,
    outcome: r.state === 'exited' ? r.end?.outcome : null, tokens: u.tokens ? Object.fromEntries(Object.keys(zero()).map(k => [k, u.tokens[k]])) : null, usd: u.tokens?.usd ?? 0,
    pct: u.tokens && u.family === 'claude' && x.perPct ? u.tokens.usd / x.perPct : null, other_tokens: !u.tokens && Number.isFinite(u.total) ? u.total : 0,
    merged: x.merged.get(r.id) ?? null, turns: u.main?.calls || null, main_read: u.main?.cache_read ?? 0, turn1: m?.turn1 ?? null, effort_ran: ran, churn: churnOfRun(r, x), account: u.family, why: u.why ?? null };   // account: whose plan bills it (claude | codex | provider | grok)
}
// the cross: the same lane / agent on 2+ keys, its cells side by side (PLAN-effort S7c) - a pointer for routing, not a measurement
function crossOf(facts) {
  const byAgent = new Map(), usd = x => x.cells.reduce((s, c) => s + c.usd, 0);
  for (const f of facts) { const k = [f.project, f.lane, f.agent].join('|'); if (!byAgent.has(k)) byAgent.set(k, []); byAgent.get(k).push(f); }
  return [...byAgent.values()].map(g => ({ project: g[0].project, lane: g[0].lane, agent: g[0].agent,
    cells: cellSum(g, f => f.key).map(({ families: _f, ...x }) => ({ ...x, usd_per_turn: x.turns ? x.usd / x.turns : null, turns_per_piece: x.turns ? x.turns / x.pieces : null })).sort(byPlan) }))
    .filter(x => x.cells.length > 1).sort((a, b) => usd(b) - usd(a));
}
// a top spender: its key, the effort its transcript ran at when that is another, why it cost (its own turns x their mean context, what its subagents
// read, output and its thinking)
function topOf(f) {
  const t = f.tokens, ctx = f.turns ? f.main_read / f.turns : null, subs = f.turns ? t.cache_read - f.main_read : 0;
  return { id: f.r.id, project: f.project, lane: f.lane, stage: f.stage, key: f.key, ...(f.effort_ran && f.effort_ran !== f.key.effort ? { effort_ran: f.effort_ran } : {}),
    state: f.state, outcome: f.outcome, usd: f.usd, pct: f.pct, cache_read: t.cache_read, output: t.output, thinking: t.thinking, turns: f.turns, ctx_mean: ctx, turn1: f.turn1,
    why: `${f.turns ? `${f.turns} turn${f.turns === 1 ? '' : 's'} x ~${M(ctx)} context` : 'turns not known'}${f.turn1 ? ` (turn 1 ${M(f.turn1)})` : ''}${subs ? `, its subagents read ${M(subs)} more` : ''}, output ${M(t.output)}${t.thinking ? ` (thinking ${M(t.thinking)})` : ''}` };
}
// --sources: one Claude run's context producers (per lane) and the files it read (per project file) added into prod / files
function addSources(r, p, o, cache, prod, files) {
  const d = r.data || {}, f = runTranscript(r, { projectsDir: o.projectsDir }), t = f ? transcriptTrace(f, cache) : null;
  if (!t) return;
  const s = contextSources(t), lane = d.lane ?? '-';
  for (const y of s.sources) {
    const k = lane + '|' + y.key;
    const z = prod.get(k) || { lane, key: y.key, cls: y.cls, tokens: 0, reread: 0, runs: 0 };
    z.tokens += y.tokens; z.reread += y.reread; z.runs++; prod.set(k, z);
  }
  const mine = new Set();   // one run counts once per project file, however many spellings of its path it read
  for (const y of fileReads(t)) {
    const file = projectFile(y.file, d.worktree), k = p.project + '|' + file.toLowerCase();
    const z = files.get(k) || { project: p.project, file, runs: 0, reads: 0, whole: 0, tokens: 0, reread: 0 };
    if (!mine.has(k)) { mine.add(k); z.runs++; }
    z.reads += y.reads; z.whole += y.whole; z.tokens += y.tokens; z.reread += y.reread; files.set(k, z);
  }
  if (o.lean) cache.delete('\u0000standing:' + f);   // a full-week scan: keep the memory flat
}
const byPlan = (a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.usd - a.usd;
// the window's totals over the lane / stage rows, but for the merges: one merge lands the runs of several stages, so it stands in several rows (209 for
// 173 in a week of one project); churn_share = the rows' churn / the window's cache reads (S3's footer)
function totalsOf(out, facts) {
  const sum = k => out.reduce((a, x) => a + (x[k] ?? 0), 0), t = { runs: sum('runs'), tokens: out.reduce((a, x) => { for (const k of Object.keys(a)) a[k] += x.tokens?.[k] ?? 0; return a; }, zero()),
    pct: out.some(x => x.pct !== null) ? sum('pct') : null, merged: new Set(facts.map(f => f.merged).filter(Boolean)).size, unmeasured: facts.filter(f => f.why).length,
    unpriced: facts.reduce((a, f) => (f.why ? { ...a, [f.why]: (a[f.why] ?? 0) + 1 } : a), {}), churn: out.some(x => x.churn !== null) ? sum('churn') : null };
  return { ...t, churn_share: t.churn !== null && t.tokens.cache_read ? t.churn / t.tokens.cache_read : null };
}

// ---------- usage-context S1a: the sessions outside runs (a hand-run controller chat is the biggest single cost and was only "outside") ----------
// Claude Code's folder of a cwd: every character but a letter or digit becomes '-' (relocate.mjs mangle: not imported, relocate > tick > status > here)
const claudeFolder = p => fwd(path.resolve(p)).replace(/[^A-Za-z0-9]/g, '-').toLowerCase();
// a part's folders: its root and its state exactly; its lane worktrees (<state>/wt/<lane>) and Claude Code's (<root>/.claude/worktrees/<n>) by
// prefix. Exact or by those prefixes only: a bare root prefix would take a sibling folder (norn-public2) and another project's state under the root
function folderTest(p) {
  const ex = [p.root, p.state].filter(Boolean).map(claudeFolder), pre = [p.state && claudeFolder(p.state) + '-wt-', p.root && claudeFolder(p.root) + '--claude-worktrees-'].filter(Boolean);
  return f => { const k = f.toLowerCase(); return ex.includes(k) || pre.some(x => k.startsWith(x)); };
}
// every session id on a run or check-in record of the parts (any time: a run started before the window spends in it): its session_id, its transcript's name
function runSessionIds(parts) {
  const ids = new Set();
  for (const p of parts) for (const r of p.items || []) if (r.kind === 'run') { const v = runSession(r); if (v) ids.add(v); }
  return ids;
}
const addS = (a, s) => { a.usd += s.usd; a.cache_read += s.cache_read; a.sessions++; return a; };
const sumS = () => ({ usd: 0, cache_read: 0, sessions: 0 });
// S1c: Norn's own chat - the sessions its thread's segment lines name (chat.mjs l.3), each with the model / effort the chat asked for; a part with no
// state or no thread has none. Read whole: one short line per event, and only `norn usage` and the Spend worker ask
function chatSessions(parts) {
  const m = new Map();
  for (const p of parts) {
    if (!p.state) continue;
    let t; try { t = fs.readFileSync(threadFile(p.state), 'utf8'); } catch { continue; }   // no chat thread in this project: no chat session
    for (const l of t.split('\n')) {
      if (!l.includes('"segment"')) continue;
      let j; try { j = JSON.parse(l); } catch { continue; }   // a torn last line (a write in flight): its segment is read at the next ask
      if (j.kind === 'segment' && j.session_id) m.set(j.session_id, { project: p.project, model: j.model ?? null, effort: j.effort ?? null });
    }
  }
  return m;
}
// a hand / chat session keyed like a run (runKey): the model its first request ran on, the window and effort the chat asked for (a hand session:
// the effort its transcript records, the window std - no record names it: PLAN-effort 1.2), kind hand | chat
function sessionKey(s, kind, chat, dir, cat, cache) {
  const h = txHead(path.join(dir, s.folder, s.id + '.jsonl'), cache);
  return { ...runKey({ data: { model: chat?.model ?? null, effort: chat?.effort ?? h?.effort ?? null }, end: { model: h?.model ?? null } }, { cat }), kind };
}
const sessionRow = (s, project, key, perPct) => ({ id: s.id, project, folder: s.folder, key, calls: s.messages, main: s.main, cache_read: s.cache_read, by_family: s.by_family,
  tokens: { input: s.input, cache_create: s.cache_create, cache_read: s.cache_read, output: s.output, thinking: s.thinking },
  ctx_mean: s.messages ? (s.cache_read + s.cache_create + s.input) / s.messages : null, usd: s.usd, pct: perPct ? s.usd / perPct : null, first: s.first, last: s.last, files: s.files });
/** the account headline split: runs (the runs table's Claude $), each project's hand sessions (rows), Norn chat (its thread's sessions, S1c), elsewhere
 *  (no project's folder), the residual (headline - the four: sessions missed or counted twice); run_sessions = the account side of the runs (their
 *  sessions' entries), for that check */
function outsideOf(parts, facts, o, since, now, perPct, cat, cache) {
  const A = o.accountFile ? accountSessions({ cacheFile: o.accountFile, since, until: now + 1, now }) : null;
  if (!A) return null;
  const ids = runSessionIds(parts), chats = chatSessions(parts), mine = parts.map(p => ({ project: p.project, has: folderTest(p) }));
  const hand = sumS(), chat = sumS(), elsewhere = sumS(), runSess = sumS(), sessions = [], chatRows = [];
  for (const s of A.sessions) {
    if (ids.has(s.id)) { addS(runSess, s); continue; }
    const c = chats.get(s.id);
    if (c) { addS(chat, s); chatRows.push(sessionRow(s, c.project, sessionKey(s, 'chat', c, A.projectsDir, cat, cache), perPct)); continue; }
    const p = mine.find(m => m.has(s.folder));
    if (!p) { addS(elsewhere, s); continue; }
    addS(hand, s);
    sessions.push(sessionRow(s, p.project, sessionKey(s, 'hand', null, A.projectsDir, cat, cache), perPct));
  }
  const runs = { usd: facts.filter(f => f.account === 'claude').reduce((a, f) => a + f.usd, 0) }, H = A.total, res = H.usd - runs.usd - hand.usd - chat.usd - elsewhere.usd, byUsd = (a, b) => b.usd - a.usd;
  return { at: A.at, age_s: A.age_s, headline: { usd: H.usd, cache_read: H.cache_read, messages: H.messages, pct: perPct ? H.usd / perPct : null }, runs, hand, chat, elsewhere,
    run_sessions: runSess, residual: { usd: res, pct: H.usd ? res / H.usd * 100 : null }, sessions: sessions.sort(byUsd), chat_sessions: chatRows.sort(byUsd) };
}
// S1c: a hand / chat session as a cellSum fact - one piece of work, no outcome, the calls of its own thread its turns - so its key row is summed as a run's is
const sessionFact = s => ({ r: { kind: 'run', id: s.id, state: 'exited' }, family: s.key.family, key: s.key, state: 'exited', outcome: null, tokens: s.tokens, usd: s.usd, pct: s.pct,
  other_tokens: 0, merged: null, turns: s.main.calls || null, main_read: s.main.cache_read, effort_ran: null, churn: null });

// usage-context S1b: the account cache's sessions every ended Claude run is priced from - handed (STATUS: homeSessions) or read from the file
// that also gives the sessions outside runs (norn usage, the Spend worker)
const sessionsOf = o => o.sessions ?? (o.accountFile ? sessionUsage(o.accountFile) : null);
/**
 * parts: [{ project, items (fold items), dlvs: [{ id, runs, merged_at }], root?, state? (its folders: the sessions outside runs) }]; o: { now, week (bool: the plan's weekly window from
 * resetAt), resetAt, usdPerPct, projectsDir, codexDir, cache, memo, store (ctxitems openStore: an ended run on record is not read again),
 * sources (bool: read every run's transcript for its producers), money (bool: the $ only - no run's first turn, churn or transcript effort,
 * so no transcript of an ended run is read - it is its session: STATUS's top-keys line, usage-context S7d),
 * readings (calib.readingsNow: the account's weekly + model readings, printed under the header; none = no line), accountFile (the account cache:
 * the ended Claude runs' sessions and the sessions outside runs; none = outside null), sessions (cost.mjs sessionUsage: the runs' sessions without
 * the outside block; S1b) }
 * -> { since, days, window, rows (per project / lane / stage; model: its runs' families joined by +, '-' none known), models (per runKey:
 * key { model, family, label, window, effort }, kind run | hand | chat: S1c, a hand / chat session keyed like a run), cross ([{ project, lane, agent, cells (per key, with usd_per_turn, turns_per_piece) }]),
 * totals (unmeasured: the runs with no transcript left, not priced), top (each with key and effort_ran when its transcript ran at another effort), outside ({ headline, runs, hand, chat, elsewhere, run_sessions, residual,
 * sessions (the hand sessions: key, calls, tokens, cache reads by family, mean context per call, $, first / last, folder), chat_sessions (the same, Norn chat's) } | null), readings?, producers?, files_read? }
 */
export function usageWeek(parts, o = {}) {
  const now = o.now ?? Date.now(), resetMs = Date.parse(parseReset(o.resetAt) ?? o.resetAt ?? '');
  const week = !!o.week && Number.isFinite(resetMs), since = week ? weekStart(resetMs, now) : now - 7 * DAY;
  const cache = o.cache || new Map(), memo = o.memo || new Map(), smemo = o.smemo || new Map(), perPct = o.usdPerPct || null;
  const facts = [], prod = new Map(), files = new Map(), windowRuns = [], cat = loadCatalogue(), sessions = sessionsOf(o);
  for (const p of parts) {
    const inWin = (p.items || []).filter(i => i.kind === 'run' && Date.parse(i.created) >= since && Date.parse(i.created) <= now);
    windowRuns.push(...inWin);
    const runs = inWin.filter(hasRun);   // OVERVIEW-TRUTH (6): a queue entry is no run of the group
    const ro = { projectsDir: o.projectsDir, codexDir: o.codexDir, cache, memo, project: p.project, sessions };
    const merged = new Map();
    for (const d of p.dlvs || []) if (d.merged_at) for (const id of d.runs || []) merged.set(id, `${p.project} ${d.id}`);   // DLV-1 of two projects is two merges
    const x = { p, ro, so: { projectsDir: o.projectsDir, codexDir: o.codexDir, cache, memo: smemo, project: p, store: o.store }, merged, cat, perPct, cache, money: !!o.money,
      byId: new Map((p.items || []).map(i => [i.id, i])) };
    for (const r of runs) {
      const fact = factOf(r, x);
      facts.push(fact);
      if (o.sources && fact.account === 'claude') addSources(r, p, o, cache, prod, files);
    }
  }
  const out = cellSum(facts, f => ({ project: f.project, lane: f.lane, stage: f.stage })).map(({ key, families, effort_differs: _e, ...x }) => ({ ...key, ...x, pct_approx: true,
    model: [...families].join('+') || '-' })).sort(byPlan);
  const outside = outsideOf(parts, facts, o, since, now, perPct, cat, cache), sfacts = outside ? [...outside.sessions, ...outside.chat_sessions].map(sessionFact) : [];
  // S1c: the runs' keys and the hand / chat sessions' in one cell sum (kind run | hand | chat), so the key rows = the lane totals + the outside rows
  const models = cellSum([...facts, ...sfacts], f => f.key).map(({ families: _f, key: { kind = 'run', ...key }, ...x }) => ({ ...x, key, kind, pct_approx: true })).sort(byPlan);
  const cross = crossOf(facts);
  const totals = totalsOf(out, facts);
  const top = facts.filter(f => f.tokens).sort((a, b) => b.usd - a.usd).slice(0, 5).map(topOf);
  // OVERVIEW-TRUTH (6): the one count rule (runcount.mjs); S1b: a run's $ there is its fact's (its session), the runs table's own figure
  const usdOf = new Map(facts.map(f => [f.r, f.usd])), c = runCounts(windowRuns, r => usdOf.get(r) ?? 0), counts = { ...c, text: countsLine(c) };
  const res = { now: new Date(now).toISOString(), since: new Date(since).toISOString(), days: Math.round((now - since) / DAY * 10) / 10, window: week ? 'week' : 'rolling', rows: out, models, cross, totals, counts, top };
  if (o.readings) res.readings = o.readings;
  res.outside = outside;
  if (o.sources) {
    const all = [...prod.values()], byKey = new Map();
    for (const z of all) { const k = byKey.get(z.key) || { key: z.key, cls: z.cls, tokens: 0, reread: 0, runs: 0 }; k.tokens += z.tokens; k.reread += z.reread; k.runs += z.runs; byKey.set(z.key, k); }
    const cr = totals.tokens.cache_read || null;
    res.producers = { method: 'norn guard sources, summed over the window\'s runs', ranked: [...byKey.values()].sort((a, b) => b.reread - a.reread).map(z => ({ ...z, share: cr ? z.reread / cr : null })),
      lanes: Object.fromEntries([...new Set(all.map(z => z.lane))].map(l => [l, all.filter(z => z.lane === l && z.cls !== 'model').sort((a, b) => b.reread - a.reread).slice(0, 3)])) };
    res.files_read = [...files.values()].sort((a, b) => b.reread - a.reread).map(z => ({ ...z, share: cr ? z.reread / cr : null }));
  }
  return res;
}

const pc = x => (x === null || x === undefined ? '-' : '~' + (x < 1 ? x.toFixed(2) : x.toFixed(1)) + ' %');
/** one row of the files read: file, reads (whole), runs, tokens written, cache reads caused (norn usage --sources, norn guard sources) */
export const fileLine = (z, pre = '') => `- ${pre}${z.file}: ${z.reads} read${z.reads === 1 ? '' : 's'} (${z.whole} whole)${z.runs ? ` in ${z.runs} run${z.runs === 1 ? '' : 's'}` : ''}, `
  + `~${M(z.tokens)} tokens written -> ${M(z.reread)} cache reads (${pc(z.share === null ? null : z.share * 100)} of the ${z.runs ? 'window' : 'run'}'s)`;
// the Readings line (PLAN-S2 4.4): the weekly estimate, each calibrated family (no rate yet: the per cent as calibrated), the rest not calibrated (as STATUS lists them)
const readingsLine = r => 'Readings: ' + [r.weekly === null ? 'weekly not calibrated' : `weekly ~${r.weekly.toFixed(1)} %`,
  ...r.models.map(x => (x.rated ? `${x.label} ~${x.reading.toFixed(1)} %` : `${x.label} ${x.reading} % as calibrated (no rate yet)`)),
  ...(r.uncalibrated.length ? [`not calibrated: ${r.uncalibrated.join(', ')}`] : [])].join(' · ');
const usd = x => (x === null || x === undefined ? '-' : '$' + x.toFixed(2));
const keyWords = k => [k.label ?? '-', ...(k.effort ? [k.effort] : [])].join(' ');
const dsh = o => `${o.done}/${o.stopped}/${o.handoff}`;
// usage-context S7c: the key table (norn usage --by model) and the cross block, from the same cells as the lane table
function keyLines(u) {
  const L = ['model             effort   runs  pieces  turns  cache-r  cache-w  output  thinking  ctx/turn  done/stop/hand  ~plan     list $   $/done  $/merged (n)'];
  for (const r of u.models) {
    const t = r.tokens ?? {};
    L.push(`${((r.key.label ?? '-') + (r.kind === 'run' ? '' : ` [${r.kind}]`)).padEnd(17)} ${(r.key.effort ?? '-').padEnd(7)} ${String(r.runs).padStart(5)}  ${String(r.pieces).padStart(6)}  ${String(r.turns ?? '-').padStart(5)}  ${M(t.cache_read).padStart(7)}  ${M(t.cache_create).padStart(7)}  `
      + `${M(r.tokens && t.output - t.thinking).padStart(6)}  ${M(t.thinking).padStart(8)}  ${M(r.ctx_mean).padStart(8)}  ${dsh(r.outcomes).padEnd(14)}  ${pc(r.pct).padEnd(8)}  ${usd(r.usd).padStart(7)}  ${usd(r.per_done).padStart(7)}  `
      + `${r.merged ? `${usd(r.per_merged?.usd)} (${r.merged})` : '-'}${r.effort_differs ? `  (${r.effort_differs} ran at another effort)` : ''}${r.other_tokens ? `  (+${M(r.other_tokens)} other-plan tokens)` : ''}`);
  }
  L.push('', `Cross (a lane / agent that ran on 2+ keys, the ${Math.min(10, u.cross.length)} that spent most of ${u.cross.length}; --json: all): $ per turn, turns per piece, hand-offs, stops - a pointer, not a measurement`);
  for (const x of u.cross.slice(0, 10)) L.push(`- ${x.project} ${x.lane} / ${x.agent}: ` + x.cells.map(c => `${keyWords(c.key)} ${c.runs} run${c.runs === 1 ? '' : 's'}, ${c.usd_per_turn === null ? '-' : '$' + c.usd_per_turn.toFixed(3)}/turn, `
    + `${c.turns_per_piece === null ? '-' : Math.round(c.turns_per_piece)} turns/piece, ${c.outcomes.handoff} hand-off${c.outcomes.handoff === 1 ? '' : 's'}, ${c.outcomes.stopped} stopped`).join(' | '));
  if (!u.cross.length) L.push('- none: no lane / agent ran on two keys in the window');
  return L;
}
// usage-context S3: turns as median / max of the row's runs, the cache reads per turn (both without the subagents'), the hand-off churn (its continuations')
const tmm = r => (r.turns_med === null ? '-' : `${Math.round(r.turns_med)}/${r.turns_max}`);
const laneLines = u => ['lane          stage    model       runs  turns med/max  ctx/turn  churn  input  cache-w  cache-r  output  ~plan     done/stop/hand  merged  per merged (cache-r / output)',
  ...u.rows.map(r => { const t = r.tokens ?? {}; return `${r.lane.padEnd(13)} ${r.stage.padEnd(8)} ${r.model.padEnd(11)} ${String(r.runs).padStart(4)}  ${tmm(r).padStart(13)}  ${M(r.ctx_mean).padStart(8)}  ${M(r.churn).padStart(5)}  `
    + `${M(t.input).padStart(5)}  ${M(t.cache_create).padStart(7)}  ${M(t.cache_read).padStart(7)}  ${M(t.output).padStart(6)}  ${pc(r.pct).padEnd(8)}  `
    + `${dsh(r.outcomes).padEnd(14)}  ${String(r.merged).padStart(6)}  ${r.per_merged ? `${M(r.per_merged.cache_read)} / ${M(r.per_merged.output)}` : '-'}`
    + `${r.other_tokens ? `  (+${M(r.other_tokens)} other-plan tokens)` : ''}`; })];
const topLine = t => `- ${t.id} ${t.lane} ${t.stage} ${keyWords(t.key)}${t.effort_ran ? ` (ran ${t.effort_ran})` : ''} ${t.outcome ?? t.state}: ${pc(t.pct)} plan, ${M(t.cache_read)} cache reads - ${t.why}`;
// the sessions outside runs: the split of the account headline, then the hand sessions (the ten that cost most)
const hm = s => (s ? s.slice(5, 16).replace('T', ' ') : '-');
function outsideLines(o) {
  const n = x => `${x.sessions} session${x.sessions === 1 ? '' : 's'}`, H = o.headline, r = o.residual;
  const L = [`Sessions outside runs (the account cache, ${Math.round(o.age_s / 60)} min old): account ${usd(H.usd)} (${pc(H.pct)}) = runs ${usd(o.runs.usd)} + hand sessions ${usd(o.hand.usd)} (${n(o.hand)}) `
    + `+ Norn chat ${usd(o.chat.usd)} (${n(o.chat)}) + elsewhere ${usd(o.elsewhere.usd)} (${n(o.elsewhere)}), residual ${usd(r.usd)}${r.pct === null ? '' : ` (${r.pct.toFixed(1)} %)`}; the runs' own sessions read ${usd(o.run_sessions.usd)} on the account`];
  for (const s of o.sessions.slice(0, 10)) L.push(`- ${s.id.slice(0, 8)} ${s.project}: ${s.calls} calls, ${M(s.cache_read)} cache reads (${Object.entries(s.by_family).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${M(v)}`).join(', ')}), `
    + `~${M(s.ctx_mean)} context/call, ${usd(s.usd)} ${pc(s.pct)}, ${hm(s.first)} - ${hm(s.last)}Z, ${s.folder}`);
  if (!o.sessions.length) L.push('- none: no session in the projects\' folders outside their runs');
  else if (o.sessions.length > 10) L.push(`- and ${o.sessions.length - 10} more (--json: all)`);
  return L;
}
/** text for `norn usage`; o.by: lane (the lane / stage table, default) | model (the runKey table and the cross) */
export function formatUsageWeek(u, { by = 'lane' } = {}) {
  const L = [`Where the tokens went: ${u.window === 'week' ? 'this plan week' : 'last 7 days'} since ${u.since.slice(0, 16)}Z (${u.days} d) - ${u.totals.runs} runs, ~plan ${pc(u.totals.pct)}, ${u.totals.merged} merge${u.totals.merged === 1 ? '' : 's'} of their work into main`];
  if (u.readings) L.push(readingsLine(u.readings));
  L.push(`  ${u.counts.text}${Object.entries(u.totals.unpriced).map(([w, n]) => ` · ${n} run${n === 1 ? '' : 's'} with ${w} (not priced)`).join('')}`);
  L.push(...(by === 'model' ? keyLines(u) : laneLines(u)));
  if (u.totals.churn !== null) L.push(`Hand-off churn ${M(u.totals.churn)} = ${pc(u.totals.churn_share === null ? null : u.totals.churn_share * 100)} of the window's cache reads `
    + '(a continuation\'s context before its first work edit + its predecessor\'s at or past the no-new-step mark it ran under; norn size RUN-n: the parts; '
    + 'wall minutes not counted: the trace has no time per request)');
  L.push('', 'Top 5 spenders:');
  L.push(...u.top.map(topLine));
  if (u.outside) L.push('', ...outsideLines(u.outside));
  if (u.producers) {
    L.push('', 'Context producers (cache reads each causes; norn guard sources RUN-n for one run):');
    for (const z of u.producers.ranked.slice(0, 10)) L.push(`- ${z.key.replace(/^tool:/, 'tool ')}: ~${M(z.tokens)} tokens written -> ${M(z.reread)} cache reads (${pc(z.share === null ? null : z.share * 100)} of the window's), ${z.runs} runs`);
    const fr = u.files_read || [], many = new Set(fr.map(z => z.project)).size > 1;
    L.push('', 'Files read most (the ten whose reads caused the most cache reads; --json: all):');
    for (const z of fr.slice(0, 10)) L.push(fileLine(z, many ? z.project + ': ' : ''));
    if (!fr.length) L.push('- none: no Read in the window\'s transcripts');
    L.push(FILES_METHOD);
  }
  L.push('', 'Tokens by type are never added up: each type has its own list price per model (engine/presets/prices/claude.json). ~plan = a run\'s list-price $ / the usage calibration (usd_per_pct). '
    + 'Turns and ctx/turn are a run\'s own: its subagents\' calls are in its tokens and its $, not in its turns.');
  if (by === 'model') L.push('A key = the model version a run ran on (its own thread\'s, not its subagents\'), the window it asked for (1M) and the effort it asked for. Thinking is part of output, priced as output, shown apart. $/done = all the key\'s runs\' $ over its done runs. '
    + '[hand] = sessions in a project\'s folders on no run, [chat] = Norn\'s chat (its thread\'s sessions): keyed by the model of the first request and the recorded effort, runs = sessions.');
  return L.join('\n');
}

// ---------- usage-speed S1 (RM-b-82): the Spend page's roll-ups off the dashboard's event loop ----------
// GET /api/usage summed the window's transcripts sync in the request: 10-17 s on the first ask after a dashboard start, the loop blocked
// all that time (state/norn/notes/usage-speed/NOTES.md). The dashboard keeps ONE long-lived worker thread: the transcript tails (cache)
// and the ended runs' measures (memo, smemo) live in it across asks, so the first ask (the refresher's, at boot) pays the reads on this
// thread and every later one only the new and the live runs'. One ask = one project: its state, its run items, its deliverable facts,
// its policy. An ended run the project's context-items store holds (the Context page's scan measured it) is not read at all: read only
// here, its writer has the inventory of the items' sources that this thread has not; re-read when its runs file changed size.
function storeOf(state, m) {
  let n = -1; try { n = fs.statSync(path.join(ctxStoreDir(state), 'runs.jsonl')).size; } catch { /* no store yet: every run is measured here */ }
  let x = m.stores.get(state); if (!x || x.n !== n) m.stores.set(state, x = { n, s: { runs: openStore(state).runs, set: () => null, put: () => {} } });
  return x.s;
}
async function spendFigures({ project, state, root, items, dlvs, policy }, o, m) {
  // usage-context S1b: every roll-up prices an ended Claude run from its session in the dashboard's account cache (o.accountFile), as norn usage does
  const uo = { projectsDir: o.projectsDir, codexDir: o.codexDir, cache: m.cache, memo: m.memo, sessions: o.accountFile ? sessionUsage(o.accountFile) : null }, err = e => ({ error: String(e.message).slice(0, 200) });
  await primeUsage(items, uo);
  const r = costRollup(items, { ...uo, project, now: o.now, days: o.days, resetAt: o.resetAt, usdPerPct: o.usdPerPct, account: o.account });
  try { r.week = usageWeek([{ project, items, dlvs, state, root }], { ...uo, accountFile: o.accountFile, now: o.now, week: !!o.resetAt, resetAt: o.resetAt, usdPerPct: o.usdPerPct, smemo: m.smemo, store: storeOf(state, m) }); } catch (e) { r.week = err(e); }
  try { r.classes = classCost([{ project, items, dlvs, policy }], { ...uo, now: o.now, since: o.since ?? o.now - 7 * DAY }); } catch (e) { r.classes = err(e); }
  return r;
}
if (!isMainThread && workerData?.usagePool) {
  const m = { cache: new Map(), memo: new Map(), smemo: new Map(), stores: new Map() };
  parentPort.on('message', ({ id, part, o }) => spendFigures(part, o, m).then(v => parentPort.postMessage({ id, ok: true, v }), e => parentPort.postMessage({ id, ok: false, error: String(e?.stack || e) })));
}
/** the dashboard's handle on the worker: ask(part, o) -> costRollup's answer + week (usageWeek) + classes (classCost); o: { now, days,
 *  resetAt, usdPerPct, since, account, accountFile (the account cache: the ended Claude runs' sessions), projectsDir, codexDir }. Started on the first ask; a worker that dies fails its open asks and the
 *  next ask starts another (its memos lost: one slow ask) */
export function usagePool() {
  let w = null, n = 0, shut = false;   // shut: closed - a late ask (a boot step that resolved after close) starts no worker over a removed state
  const asks = new Map(), drop = (x, e) => { if (w && w !== x) return; w = null; for (const a of asks.values()) a.rej(e); asks.clear(); };
  const start = () => { const x = new Worker(new URL(import.meta.url), { workerData: { usagePool: true } });
    x.unref(); x.on('message', ({ id, ok, v, error }) => { const a = asks.get(id); asks.delete(id); if (a) (ok ? a.res(v) : a.rej(new Error(error))); });
    x.on('error', e => drop(x, e)); x.on('exit', c => drop(x, new Error(`the usage worker exited ${c}`))); return x; };
  return {
    ask: (part, o) => new Promise((res, rej) => { if (shut) return rej(new Error('the dashboard is closing')); const id = ++n; asks.set(id, { res, rej }); (w ??= start()).postMessage({ id, part, o }); }),
    close: () => { const x = w; w = null; shut = true; return x ? x.terminate().catch(() => { /* a worker already gone: nothing left to end */ }) : null; },
  };
}
