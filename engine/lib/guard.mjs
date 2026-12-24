// META-GUARD R1 (DIR-23, DIR-30): Norn guards the tokens while runs run.
// RUNAWAY WATCH: every live Claude run, from its transcript as it grows (standing.mjs - the one reader: turns, context per call,
// cumulative cache reads + output). Alarm when it passes k x the median of its PEERS (ended runs of the same kind + agent + model family + effort,
// last peer_days) above a floor, or sits above its hand-off line for over_handoff_turns calls without handing off.
// CONTEXT GROWTH BY SOURCE: each piece of text a run appends (tool output by tool - test runners apart -, the model's own text,
// injected text) x the calls that re-read it from the cache = the cache reads it causes. TOOL-SPAM: one tool result over
// tool_result_k, or tool output over tool_share_pct of the run's cache reads.
// An alarm is a GRD record (guard.jsonl): the check-in reads it in the digest and rules it (let it run / mail it / stop it) - Norn
// never kills a run by itself. Chips on the run; notice class "usage" (batched into the FYI digest unless policy guard.push).
// usage-context S2 (RM-a-102): a tool-spam flag names its top class (standing.mjs toolKey: file read, search, test runner, build, git,
// norn, other; else the tool) and a NEW tool-spam alarm mails its run once with that class's rule (policy guard.mail_tool_spam): the
// alarm reaches the run that can change the habit, where before the check-in wrote that mail by hand. The check-in still rules the GRD.
// runs-look S1 (DIR-a-112): a flag carries its detail on its GRD - what was measured and against what; a tool-spam flag its commands
// (standing.mjs cmdLine) and files under the classes, its largest results, its stage peers' median tool share and the fixes - so the
// Runs drawer says whether the output is the work or a habit to fix without reading a transcript itself.
// usage-context S7b: a peer also shares the model family it ran on (models.mjs runKey): an Opus and a Fable run at one effort spend apart.
import { loadState, record, readEvents, recordsFile, fold, RecordError } from './records.mjs';
import { sendMail } from './mail.mjs';
import { measureRun, roleOfRun, familyOf, runTranscript, scan, transcriptTrace } from './standing.mjs';
import { POLICY_DEFAULTS } from './policy.mjs';
import { ctxRole, ctxLimits } from './ctxlimit.mjs';
import { TOKEN_METHOD } from './tokens.mjs';
import { pctOf } from './progress.mjs';
import { says as plural } from './collide.mjs';
import { runKey } from './models.mjs';

export const GUARD_DEFAULTS = POLICY_DEFAULTS.guard;   // policy.guard (policy.mjs: the defaults + settings rows)
export const GUARD_ACTIONS = ['let-run', 'mail', 'stop'];
export const SOURCES_METHOD = '~tokens of each piece of text a run appends (a tool result, the model\'s own text / thinking / tool inputs, '
  + 'injected user / hook / mail text; an image a fixed ~1,500, not measured): ' + TOKEN_METHOD + '. Each piece is cached by the next call and read again by every call after that (until a compaction drops the '
  + 'context below half), so the cache reads it causes = ~tokens x those calls; share = that / the run\'s cache reads (main transcript)';
const DAY = 86400000;
export const guardPolicy = policy => ({ ...GUARD_DEFAULTS, ...(policy?.guard || {}) });
const median = xs => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
export const M = x => (x === null || x === undefined ? '-' : x >= 1e6 ? (x / 1e6).toFixed(1) + 'M' : Math.round(x / 1e3) + 'k');
const label = key => key.replace(/^tool:/, '');

// a trace's calls: their contexts, cache reads, and reads(at) = how many calls read again what was appended after call `at` (up to a compaction)
function rereads(t) {
  const e = t?.e || [], n = e.length, ctx = e.map(x => x[1] + x[2] + x[3]);
  const cr = e.reduce((a, x) => a + x[1], 0), resets = [];
  for (let i = 1; i < n; i++) if (ctx[i] < ctx[i - 1] / 2) resets.push(i);   // a compaction: what came before is gone
  return { n, ctx, cr, reads: at => Math.max(0, (resets.find(r => r > at) ?? n) - at - 1) };
}
export const TOP_N = 10, LARGEST_N = 5;   // runs-look S1: the breakdown keeps the top 10 commands and files, the 5 largest results
/**
 * a trace (transcriptTrace) -> { turns, cache_read, standing, sources [{ key, cls, calls, tokens, reread, share }], max, tool_share,
 *   commands [{ key, cmd, calls, tokens, reread, share }] (a shell / Grep / Glob result by its command: cmdLine; top 10),
 *   files (fileReads, top 10), largest [{ tool, what, tokens, at }] (the 5 biggest tool results, at = the call that read them) }
 */
export function contextSources(t) {
  const { n, ctx, cr, reads } = rereads(t);
  const by = new Map(), cmds = new Map(), big = [];
  for (const [at, src, tok, what] of t?.items || []) {
    let x = by.get(src);
    if (!x) by.set(src, x = { key: src, cls: src.startsWith('tool:') ? 'tool' : src, calls: 0, tokens: 0, reread: 0 });
    x.calls++; x.tokens += tok; x.reread += tok * reads(at);
    if (x.cls !== 'tool') continue;
    big.push({ tool: label(src), what: what ?? null, tokens: tok, at });
    if (src === 'tool:Read' || typeof what !== 'string') continue;
    const k = src + '\u0000' + what; let c = cmds.get(k);
    if (!c) cmds.set(k, c = { key: label(src), cmd: what, calls: 0, tokens: 0, reread: 0 });
    c.calls++; c.tokens += tok; c.reread += tok * reads(at);
  }
  const share = v => (cr ? v / cr : null), rank = m => [...m.values()].map(x => ({ ...x, share: share(x.reread) })).sort((a, b) => b.reread - a.reread);
  const sources = rank(by);
  const t1 = n ? ctx[0] : 0, sr = t1 * reads(0);
  const tool = sources.filter(x => x.cls === 'tool').reduce((a, x) => a + x.reread, 0);
  return { turns: n, cache_read: cr, standing: { tokens: t1, reread: sr, share: share(sr) }, sources,
    max: t?.max ? { ...t.max } : null, tool_share: share(tool), last_ctx: n ? ctx[n - 1] : null, ctx,
    commands: rank(cmds).slice(0, TOP_N), files: fileReads(t).slice(0, TOP_N), largest: big.sort((a, b) => b.tokens - a.tokens).slice(0, LARGEST_N) };
}

export const FILES_METHOD = 'per file read with the Read tool: reads (whole = no offset or limit), the ~tokens its results wrote into the context and the cache reads '
  + 'they caused (tokens x the calls after, as for a source); a read of lines counts what was read, not the file; share = of the cache reads';
/** code-tokens S7: a trace -> the files its Read results came from [{ file, reads, whole, tokens, reread, share }], ranked by reread */
export function fileReads(t) {
  const { cr, reads } = rereads(t), by = new Map();
  for (const [at, src, tok, file, whole] of t?.items || []) {
    if (src !== 'tool:Read' || !file) continue;
    let x = by.get(file);
    if (!x) by.set(file, x = { file, reads: 0, whole: 0, tokens: 0, reread: 0 });
    x.reads++; if (whole) x.whole++; x.tokens += tok; x.reread += tok * reads(at);
  }
  return [...by.values()].map(x => ({ ...x, share: cr ? x.reread / cr : null })).sort((a, b) => b.reread - a.reread);
}

/** the hand-off line of a run's role (policy.context: ctxlimit.mjs ctxRole - check-ins their own row, the chat the controller's) */
export const handoffK = (r, policy) => ctxLimits(policy, ctxRole(r.data || {})).handoff_k;   // META-CTX-ENFORCE R1: the one role mapping
// ran: the transcript model measureRun read (an ended run killed before its final); a live run's family is its request's (an alias names its family)
const peerKey = (r, o) => { const k = runKey(r, o); return [roleOfRun(r), r.data?.agent || '-', k.family || '-', k.effort || '-'].join(' / '); };
// runs-look S1: is a run's tool share normal for its stage? Its stage peers = the ended runs of its role and work class (data.class:
// implementation, review, planning ...) whose transcripts still exist, the newest STAGE_PEERS of them; each one's tool share from its
// trace (contextSources). Read in the tick's scan only for a flag not raised yet, so a dashboard request never parses a transcript
export const STAGE_PEERS = 8, PEER_MARGIN = 0.1;   // within 10 points of the peers' median = expected for this stage
const stageGroup = r => [roleOfRun(r), r.data?.class].filter(Boolean).join(' · ');
const r3 = x => (x === null || x === undefined ? null : Math.round(x * 1000) / 1000);
function stagePeers(r, ended, o, cache, memo) {
  const g = stageGroup(r), shares = [];
  for (const p of ended.filter(x => stageGroup(x) === g).sort((a, b) => Date.parse(b.created) - Date.parse(a.created))) {
    if (shares.length >= STAGE_PEERS) break;
    const k = 'tool_share:' + p.id;
    if (!memo.has(k)) { const f = runTranscript(p, o); memo.set(k, f ? contextSources(transcriptTrace(f, cache)).tool_share : null); }
    if (Number.isFinite(memo.get(k))) shares.push(memo.get(k));
  }
  return { group: g, n: shares.length, median_share: r3(median(shares)) };
}
const verdictOf = (share, peers, G) => !peers || peers.n < G.min_peers ? null : share <= peers.median_share + PEER_MARGIN ? 'expected for this stage' : 'above its peers';
/** the fixes a tool-spam breakdown calls for, from its commands, files and largest results (the class rule where no command says more); <= 5 */
export function spamFixes(d, G = GUARD_DEFAULTS) {
  const out = [], of = x => `${plural(x.calls, 'call')}, ${pctOf(x.share ?? 0)} of the cache reads`;
  for (const c of (d.commands || []).slice(0, 3)) {
    if (!(c.share >= 0.05)) continue;
    const cut = / \| \S+$/.test(c.cmd), rule = c.key === 'test runner' || c.key === 'build' ? (cut ? 'already cut: run fewer test files, or only the failing test' : LOG_RULE)
      : c.key === 'search' || c.key === 'Grep' || c.key === 'Glob' ? SPAM_RULES.search : c.key === 'file read' ? READ_RULE : Object.hasOwn(SPAM_RULES, c.key) ? SPAM_RULES[c.key] : OTHER_RULE;
    out.push(`${c.cmd} (${of(c)}): ${rule}`);
  }
  for (const f of (d.files || []).filter(x => x.share >= 0.05 && (x.reads > 1 || x.whole)).slice(0, 2))
    out.push(`${f.file} read ${plural(f.reads, 'time')} (${f.whole} whole, ${pctOf(f.share)} of the cache reads): ${READ_RULE}`);
  const b = (d.largest || [])[0];
  if (b && b.tokens >= G.tool_result_k * 1000) out.push(`call ${b.at}: one ${b.tool} result ~${Math.round(b.tokens / 1000)}k tokens${b.what ? ` (${b.what})` : ''}: cut it where it is printed (a line range, a tail, a narrower pattern)`);
  return out.slice(0, 5);
}

/**
 * Read-only: every live Claude run of project p with its numbers, its peers and its flags.
 * o: { projectsDir, now, cache (tail Map), memo, cat (the model catalogue: models.mjs) } -> { at, policy, runs: [{ id, lane, stage, key, turns, ctx, cache_read, output, handoff_k,
 *   peers { n, median_cr, median_turns }, ratio, sources, flags [{ cls, why }] }] }
 */
export function guardScan(state, p = {}, o = {}) {
  const G = guardPolicy(p.policy), now = o.now ?? Date.now(), cache = o.cache || new Map(), memo = o.memo || new Map();
  const items = loadState(state).items, known = o.known || new Set();
  const runs = Object.values(items).filter(i => i.kind === 'run' && familyOf(i.data || {}, p) === 'claude'), at = new Date(now).toISOString(), live = runs.filter(r => r.state === 'running');
  // the ended runs are a live run's peers and nothing else: with none live their transcripts (1.4 and 2.2 GB) were read by every tick for no answer, 87 minutes a day
  if (!live.length) return { at, policy: G, runs: [] };
  const peers = new Map(), ended = runs.filter(r => r.state === 'exited' && Date.parse(r.created) >= now - G.peer_days * DAY);
  for (const r of ended) {
    const m = measureRun(r, { projectsDir: o.projectsDir, cache, memo, project: p });
    if (!Number.isFinite(m.cache_read)) continue;
    const k = peerKey(r, { cat: o.cat, ran: m.model });
    if (!peers.has(k)) peers.set(k, []);
    peers.get(k).push(m);
  }
  const out = [];
  for (const r of live) {
    const file = runTranscript(r, o), t0 = Date.parse(r.created) - 5000;
    const tot = file ? scan(file, t0, cache) : null, tr = file ? transcriptTrace(file, cache) : null;
    if (!tot) continue;
    const s = contextSources(tr), key = peerKey(r, { cat: o.cat }), pm = peers.get(key) || [];
    const mc = median(pm.map(x => x.cache_read)), mt = median(pm.map(x => x.turns)), hk = handoffK(r, p.policy);
    const x = { id: r.id, lane: r.data?.lane ?? null, stage: r.data?.stage ?? null, key, turns: tot.turns, ctx: s.last_ctx, cache_read: tot.cache_read, output: tot.output,
      handoff_k: hk, peers: { n: pm.length, median_cr: mc, median_turns: mt }, ratio: mc ? tot.cache_read / mc : null, flags: [],
      sources: { standing: s.standing, top: s.sources.slice(0, 5), tool_share: s.tool_share, max: s.max } };
    // runs-look S1: each flag's detail - what was measured and against what - goes on its GRD for the Runs drawer (progress.mjs alarmWords)
    // 1. runaway: k x the peers' median (cache reads or turns), above the floor
    const highReads = mc > 0 && tot.cache_read > G.k * mc, highTurns = mt > 0 && tot.turns > G.k * mt;
    if (pm.length >= G.min_peers && tot.cache_read >= G.floor_m * 1e6 && (highReads || highTurns)) {
      const comparison = highReads
        ? `${M(tot.cache_read)} cache reads = ${x.ratio.toFixed(1)}x the median ${M(mc)} of ${pm.length} peers (${key}); ${tot.turns} turns (median ${mt ?? '-'})`
        : `${tot.turns} turns (${(tot.turns / mt).toFixed(1)}x the median ${mt} of ${pm.length} peers, ${key}); ${M(tot.cache_read)} cache reads (median ${M(mc)})`;
      x.flags.push({ cls: 'runaway', why: comparison,
        detail: { metric: highReads ? 'cache_read' : 'turns', cache_read: tot.cache_read, turns: tot.turns, ctx: s.last_ctx, ratio: r3(x.ratio), k: G.k, floor_m: G.floor_m, peers: { key, n: pm.length, median_cr: mc, median_turns: mt } } });
    }
    // 2. above the hand-off line for the last N calls and still going
    let above = 0;
    for (let i = s.ctx.length - 1; i >= 0 && s.ctx[i] > hk * 1000; i--) above++;
    if (above >= G.over_handoff_turns) x.flags.push({ cls: 'over-handoff', why: `context ${M(s.last_ctx)} above the hand-off line (${hk}k) for the last ${above} calls, no HANDOFF yet`,
      detail: { ctx: s.last_ctx, handoff_k: hk, above, limit: G.over_handoff_turns, turns: tot.turns } });
    // 3. tool spam: tool output's share of the cache reads, one oversized result
    const why = [];
    let top = null;   // the class the mail's rule is for: the tool source that causes most cache reads, else the one oversized result's
    if (s.tool_share !== null && s.tool_share * 100 >= G.tool_share_pct && s.cache_read >= G.tool_share_floor_m * 1e6) {
      const t = s.sources.find(y => y.cls === 'tool');
      top = label(t.key);
      why.push(`${Math.round(s.tool_share * 100)} % of its cache reads are tool output (${top} ${Math.round(t.share * 100)} %)`);
    }
    if (s.max && s.max.tokens >= G.tool_result_k * 1000) { top ??= s.max.tool; why.push(`one ${s.max.tool} result ~${Math.round(s.max.tokens / 1000)}k tokens (call ${s.max.at})`); }
    if (why.length) {
      const sh = y => ({ ...y, share: r3(y.share) }), peersOf = known.has(`${r.id}|tool-spam`) ? null : stagePeers(r, ended, o, cache, memo);
      const d = { tool_share: r3(s.tool_share), cache_read: s.cache_read, limit_pct: G.tool_share_pct, result_k: G.tool_result_k,
        classes: s.sources.filter(y => y.cls === 'tool').slice(0, 5).map(y => ({ key: label(y.key), calls: y.calls, tokens: y.tokens, share: r3(y.share) })),
        commands: s.commands.map(sh), files: s.files.map(({ file, reads, whole, tokens, share }) => ({ file, reads, whole, tokens, share: r3(share) })), largest: s.largest,
        peers: peersOf, verdict: verdictOf(s.tool_share ?? 0, peersOf, G) };
      x.flags.push({ cls: 'tool-spam', why: why.join('; '), top, detail: { ...d, fixes: spamFixes(d, G) } });
    }
    out.push(x);
  }
  return { at, policy: G, runs: out };
}

/** every GRD record. A records error throws (the tick logs it): read as none, the watch would close every alarm as "run gone" or raise each one again */
export const guards = state => Object.values(fold(readEvents(recordsFile(state, 'guard'))).items);
/** open GRD records (the digest rows) */
export const openGuards = state => guards(state).filter(g => g.state === 'open');

// the rule a tool-spam mail gives, by the top class (PLAN S2: file read and build / test are the measured habits; the rest one line each)
const READ_RULE = "read by line range (the Read tool's offset / limit, or a sed line range), as sed -n '120,180p' file; never a whole file you already read - find the lines first (grep -n), then read those";
const LOG_RULE = 'log to a file (cmd > <temp>/x.log 2>&1) and print the tail or the failures (tail -n 40, or grep the failing lines), never the whole log';
const SPAM_RULES = { 'file read': READ_RULE, Read: READ_RULE, build: LOG_RULE, 'test runner': LOG_RULE,
  search: 'narrow each search: a path or a glob, the file names first (grep -l, files_with_matches), then a line limit (-m N, head_limit)',
  git: 'ask git for the short form first (--stat, --name-only, a path, log -n N --oneline), then the one diff you need',
  norn: 'ask Norn for the one record or section you need (an id, a filter), not a whole listing' };
const OTHER_RULE = 'print only what you need: cut long output with head / tail or a filter, or write it to a file and read the part you need';
/** a tool-spam GRD -> the mail to its run (subject <= 120, body well under the 2 KB mail limit); f.top: the flag's top class */
export const spamMail = (id, f) => ({ subject: `${id} tool-spam: ${f.top} output fills your context`.slice(0, 120),
  body: `Norn's usage guard raised ${id} on this run: ${f.why}.\nThe rule for ${f.top} output: ${Object.hasOwn(SPAM_RULES, f.top) ? SPAM_RULES[f.top] : OTHER_RULE}.\n`
    + `Go on with your work - this mail is the rule, not a stop. The check-in rules ${id} (let it run, mail it, stop it).` });
// the mail of a new tool-spam GRD -> { mail } | { mail_error } (a refused mail leaves the alarm to the check-in)
function mailSpam(state, id, run, f) {
  try { return { mail: sendMail(state, { by: 'tick', to: run, ...spamMail(id, f) }).id }; }
  catch (e) { if (!(e instanceof RecordError)) throw e; return { mail_error: e.message }; }
}

/**
 * The watch (the tick runs it before its status): guardScan + one GRD record per (run, class) ever + close the alarms of ended runs.
 * A new tool-spam GRD also mails its run its rule (policy guard.mail_tool_spam): sent right after the create, which happens once per
 * (run, class), so never twice for one GRD (a crash between the two loses the mail, never repeats it).
 * -> { scan, raised [{ id, run, cls, why, mail? }], closed [ids] }
 */
export function guardWatch(state, p = {}, o = {}) {
  const have = new Set(guards(state).map(g => `${g.data?.run}|${g.data?.cls}`)), s = guardScan(state, p, { ...o, known: have }), raised = [], closed = [];
  const by = o.by || 'launcher';
  for (const r of s.runs) for (const f of r.flags) {
    if (have.has(`${r.id}|${f.cls}`)) continue;
    const ev = record(state, { kind: 'guard', ev: 'create', by, data: { run: r.id, cls: f.cls, why: f.why, lane: r.lane ?? undefined,
      cache_read: r.cache_read, turns: r.turns, ctx: r.ctx, ratio: r.ratio === null ? undefined : Number(r.ratio.toFixed(2)), detail: f.detail } });
    raised.push({ id: ev.id, run: r.id, cls: f.cls, why: f.why, lane: r.lane, ...(f.cls === 'tool-spam' && s.policy.mail_tool_spam ? mailSpam(state, ev.id, r.id, f) : {}) });
  }
  const items = loadState(state).items;
  for (const g of guards(state)) {
    if (g.state !== 'open' && g.state !== 'ruled') continue;
    const run = items[g.data?.run];
    if (run && run.state === 'running') continue;
    try { record(state, { kind: 'guard', ev: 'close', id: g.id, by: 'launcher', data: { why: `run ${run?.state ?? 'gone'}` } }); closed.push(g.id); }
    catch (e) { if (!(e instanceof RecordError)) throw e; }
  }
  return { scan: s, raised, closed };
}

/** gate probe: an open alarm is a material change - it wakes the check-in */
export const guardProbe = state => ({ at }) => openGuards(state).filter(g => Date.parse(g.created) <= at).map(g => 'guard:' + g.id);

/** run id -> [{ id, cls, why, state, action, at, detail }] for the run chips (open + ruled; closed alarms leave); detail = the flag's (runs-look S1) */
export function guardChips(state) {
  const m = new Map();
  for (const g of guards(state)) {
    if (g.state !== 'open' && g.state !== 'ruled') continue;
    const run = g.data?.run;
    if (!m.has(run)) m.set(run, []);
    m.get(run).push({ id: g.id, cls: g.data.cls, why: g.data.why, state: g.state, action: g.rule?.action ?? null, at: g.created, detail: g.data.detail ?? null });
  }
  return m;
}

/** the digest rows: one per open alarm */
export const guardRows = state => openGuards(state).map(g => ({ id: g.id, run: g.data.run, cls: g.data.cls, lane: g.data.lane ?? null, why: g.data.why, created: g.created }));

/** text for `norn guard` */
export function formatGuard(s, open = []) {
  const L = [`Usage guard ${s.at.slice(0, 16)}Z - k ${s.policy.k} x the peers' median, floor ${s.policy.floor_m}M cache reads; tool spam ${s.policy.tool_share_pct} % / ${s.policy.tool_result_k}k`];
  L.push('', 'Live runs:');
  for (const r of s.runs) {
    L.push(`- ${r.id} ${r.lane ?? '-'} (${r.key}): ${r.turns} turns, context ${M(r.ctx)}, cache reads ${M(r.cache_read)}${r.ratio !== null ? ` = ${r.ratio.toFixed(1)}x ${r.peers.n} peers` : ` (${r.peers.n} peers)`}, output ${M(r.output)}`
      + `${r.sources.tool_share !== null ? `; tool output ${Math.round(r.sources.tool_share * 100)} % of cache reads` : ''}`);
    for (const f of r.flags) L.push(`  ! ${f.cls}: ${f.why}`);
  }
  if (!s.runs.length) L.push('- (none)');
  L.push('', `Open alarms (${open.length}) - the check-in rules each: norn guard rule GRD-n --action let-run|mail|stop --why W`);
  for (const g of open) L.push(`- ${g.id} ${g.data.run} ${g.data.cls}: ${g.data.why}`);
  return L.join('\n');
}
