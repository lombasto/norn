// DWARVES S2 (DWARVES.md 2.4, the box score): `norn runstats` - one row per ended worker run and one index row per group (lane, config
// or dwarf). A pure fold over the run records, the scope refusals (scope/refusals.jsonl) and the questions (ask.run); the CLI reads them.
// A field a run does not carry is "not recorded", never 0: a stat leaves those runs out, and the view says how many lack each field.
//   Stratum: role x model / effort x class x brief size x files in scope x attempt. A run's expected value is the mean of the crew's runs
//   in its stratum with the group's own runs left out; under 8 such runs the last key goes (attempt, scope, size, class, then config and
//   role) until 8 remain. Index = 100 (O + a) / (E + a), inverted for bad counts so above 100 is better; a = 5 runs at the crew's rate.
//   Range from O +- 1.96 sqrt(O) (Poisson); "better" / "worse" only when it leaves out 100. Gates: 10 recorded runs (per-line stats:
//   2,000 changed lines; reds: 10 landings). Tokens and $ compare with the stratum median, winsorized at the crew's p95.
//   The role is the start's agent_role (S2b: the resolved agent role, implementer / planner / runner; data.role names only a helper); a start
//   from before S2b has none: its role is derived the same way (ctxRole) and the run counts as "not recorded" for agent_role.
//   Redo links are an S2-era fact: a run whose start has no brief_stats predates them and reads "not recorded".
//   Refusals, questions and reds are on record from a project's first one on: a run started before it reads "not recorded", unless one is its own.
//   Only the scope guard writes a refusal, so a run launched without it (harness/index.mjs nornHooks) reads "not recorded" too; only Norn's own
//   landing check writes a red (landing.mjs), so a project whose landing runs none (policy.merge.suite skip) has none on record.
import { takesDwarf } from './crew.mjs';
import { ctxRole } from './ctxlimit.mjs';
import { runHarness } from './executors.mjs';
import { nornHooks } from './harness/index.mjs';
import { runEndMs } from './runchain.mjs';
import { classOfRun } from './workclass.mjs';

export const RS = { a: 5, min: 8, runs: 10, lines: 2000, z: 1.96 };
export const RS_BY = ['lane', 'config', 'dwarf'];
export const ENDED = ['exited', 'killed', 'lost'];
const n0 = v => Number(v) || 0;
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const median = xs => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const p95 = xs => { if (!xs.length) return Infinity; const s = [...xs].sort((a, b) => a - b); return s[Math.ceil(0.95 * s.length) - 1]; };
// an end record's tokens and $ (null = not recorded); the item's cost fold reads them too (stuck.mjs costOf, RM-37 S4a)
export const tokensOf = e => (e?.usage ? ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'].reduce((a, k) => a + n0(e.usage[k]), 0)
  : typeof e?.tokens === 'number' ? e.tokens : null);
export const usdOf = e => (typeof e?.cost_usd === 'number' ? e.cost_usd : null);
const configOf = d => `${d.model || '-'}/${d.effort || '-'}${d.memory === 'off' ? ' memory off' : ''}`;
const minutesOf = r => { const m = (runEndMs(r) - Date.parse(r.created)) / 60e3; return Number.isFinite(m) ? Math.round(m) : null; };
const key = (project, id) => `${project ?? ''}|${id}`;

/**
 * The rows. src: { runs (folded run items, each with .project), refusals ([{ run, project, watch? }]), questions (folded question
 * items with .project), merged ([{ project, run }]: the runs whose deliverable merged) }; since: ms (runs started before it are left out)
 * -> [{ id, project, lane, stage, dwarf (its name), dwarf_id, at (the start), role, agent_role, config, model, effort, class, brief_stats, attempt, outcome, landed, tokens, usd, own_diff,
 *    slop, refusals, reds, redo_of, redo_by, questions, minutes, ctx_peak }] (null = not recorded)
 */
export function runRows({ runs, refusals = [], questions = [], merged = [] }, { since = 0 } = {}) {
  // one kind of fact ([{ project, run, at }]) -> how many a run has on record. With none it is 0 only when the run could have had one (can) and started after the project's first: before that nothing
  // wrote them (null, not 0). The run that asked the first question started before it asked, so its own come first
  const tally = xs => { const own = new Map(), from = new Map();
    for (const x of xs) { const k = key(x.project, x.run); own.set(k, (own.get(k) || 0) + 1); if (!(from.get(x.project) <= x.at)) from.set(x.project, x.at); }
    return (r, can = true) => own.get(key(r.project, r.id)) ?? (can && r.created >= from.get(r.project) ? 0 : null); };
  const refused = tally(refusals.filter(r => r.run && !r.watch)), asked = tally(questions.filter(q => q.data?.ask?.run).map(q => ({ project: q.project, run: q.data.ask.run, at: q.created })));
  const red = tally(runs.flatMap(r => (r.history || []).filter(h => h.ev === 'red').map(h => ({ project: r.project, run: r.id, at: h.ts }))));
  const redoBy = new Map(), landed = new Set(merged.map(m => key(m.project, m.run)));
  for (const r of runs) if (r.data?.redo_of) { const k = key(r.project, r.data.redo_of); redoBy.set(k, [...(redoBy.get(k) || []), r.id]); }
  return runs.filter(r => r.kind === 'run' && ENDED.includes(r.state) && takesDwarf(r.data) && !(Date.parse(r.created) < since)).map(r => {
    const d = r.data, e = r.end || {}, k = key(r.project, r.id);
    return { id: r.id, project: r.project ?? null, lane: d.lane ?? null, stage: d.stage ?? null, dwarf: d.dwarf_name ?? d.dwarf ?? null, dwarf_id: d.dwarf ?? null, at: r.created ?? null, role: d.agent_role ?? ctxRole(d), agent_role: d.agent_role ?? null,
      config: configOf(d), model: d.model ?? null, effort: d.effort ?? null, class: d.class ? classOfRun(d).class : null, brief_stats: d.brief_stats ?? null,
      attempt: d.resume_of || d.resumes ? 'resume' : 'first', outcome: r.state === 'exited' ? e.outcome ?? null : r.state, landed: !!r.landed || landed.has(k),
      tokens: tokensOf(e), usd: usdOf(e), own_diff: e.own_diff ?? null, slop: e.slop ?? null,
      refusals: refused(r, nornHooks(runHarness(d, e))), reds: red(r), redo_of: d.brief_stats ? d.redo_of ?? null : null,
      redo_by: redoBy.get(k) || [], questions: asked(r), minutes: minutesOf(r), ctx_peak: e.ctx?.peak ?? null };
  });
}

/** the fields a row may lack -> { field: runs that lack it } */
export const MISSING = ['dwarf', 'agent_role', 'brief_stats', 'own_diff', 'slop', 'refusals', 'reds', 'questions', 'tokens', 'usd', 'minutes', 'ctx_peak'];
export const missingOf = rows => Object.fromEntries(MISSING.map(f => [f, rows.filter(r => r[f] === null).length]));

// the stratum keys, most general first: a fallback drops them from the end
const sizeBin = b => (!b ? '?' : b.bytes < 1536 ? '<1.5kB' : b.bytes <= 4096 ? '1.5-4kB' : '>4kB');
const scopeBin = b => (!Number.isFinite(b?.scope_files) ? '?' : b.scope_files <= 3 ? '1-3' : b.scope_files <= 10 ? '4-10' : '>10');
export const STRATUM = [['role', r => r.role], ['config', r => r.config], ['class', r => r.class ?? '?'], ['size', r => sizeBin(r.brief_stats)],
  ['scope', r => scopeBin(r.brief_stats)], ['attempt', r => r.attempt]];
/** every row's stratum prefix at each depth (0 = the whole crew .. all keys) -> Map row -> [prefix]; keys: STRATUM less the grouping's own
 *  key (--by config compares configs: a stratum keyed on config would hold none of the crew) */
export function prefixTable(rows, keys = STRATUM) {
  return new Map(rows.map(r => { const ks = keys.map(([, f]) => f(r)); return [r, ks.map((_, d) => ks.slice(0, d).join('|')).concat(ks.join('|'))]; }));
}

// the + stats (2.4): good counts score O over E, bad ones E over O; exp = a run's exposure (changed lines for a per-line stat)
const lines = r => n0(r.own_diff?.added) + n0(r.own_diff?.removed);
export const STATS = [
  { key: 'done', label: 'DONE+', good: true, val: r => (r.outcome === null ? null : +(r.outcome === 'done')) },
  { key: 'handoff', label: 'HO+', val: r => (r.outcome === null ? null : +(r.outcome === 'handoff')) },
  { key: 'err', label: 'ERR+', val: r => (r.slop && r.own_diff ? n0(r.slop.block) + n0(r.slop.warn) : null), exp: lines, gate: 'lines' },
  { key: 'scope', label: 'SCOPE+', val: r => r.refusals },
  { key: 'red', label: 'RED+', val: r => r.reds, gate: 'landed' },
  { key: 'tokens', label: 'TOK+', val: r => r.tokens, median: true },
  { key: 'usd', label: '$+', val: r => r.usd, median: true },
];

// dwarves-speed S1: what one stat shares across the groups of a table - its recorded rows, the cap, every recorded row bucketed by
// its stratum prefixes - kept per prefix table; a group's stratum is a bucket less its own rows. Bucketed again per group it was 250 ms
// of each Dwarves answer (12 dwarves x 7 stats on 1,100 runs)
const shared = new WeakMap();
function sharedOf(s, rows, pre) {
  let m = shared.get(pre); if (!m) shared.set(pre, m = { keys: new Map([...pre].map(([r, ps]) => [r, ps.map((p, d) => `${d}#${p}`)])), stats: new Map() });
  let c = m.stats.get(s); if (c?.rows === rows) return c;
  const rec = rows.filter(r => s.val(r) !== null), cap = s.median ? p95(rec.map(s.val)) : Infinity, buckets = new Map();
  for (const x of rec) for (const k of m.keys.get(x)) { const b = buckets.get(k); if (b) b.push(x); else buckets.set(k, [x]); }
  m.stats.set(s, c = { rows, rec, v: r => Math.min(s.val(r), cap), buckets, keys: m.keys }); return c;
}
// a group's observed count O and expected E over its own runs (each in the deepest stratum of the pool with RS.min runs), and how many fell back
function expected(s, { v, buckets, keys }, mine, own, top) {
  const byDepth = Array.from({ length: top + 1 }, (_, i) => top - i), exp = s.exp || (() => 1), ownN = new Map(), cut = new Map();
  for (const x of mine) for (const k of keys.get(x)) ownN.set(k, (ownN.get(k) || 0) + 1);
  // a stratum of the pool: the bucket less the group's own rows, in the bucket's order (the sums add in the order they always did), once per key
  const stOf = k => { let c = cut.get(k); if (!c) { const st = (buckets.get(k) || []).filter(x => !own(x)); cut.set(k, c = { n: st.length, se: sum(st, exp), sv: sum(st, v), med: s.median && st.length ? median(st.map(v)) : null }); } return c; };
  let O = 0, E = 0, fallback = 0;
  for (const r of mine) {
    let k = '', depth = 0;
    for (depth of byDepth) { k = keys.get(r)[depth]; if ((buckets.get(k)?.length || 0) - (ownN.get(k) || 0) >= RS.min) break; }
    if (depth < top) fallback++;
    O += v(r);
    const st = stOf(k);
    if (!st.n) continue;
    E += s.median ? st.med * exp(r) : st.se ? (st.sv / st.se) * exp(r) : 0;
  }
  return { O, E, fallback };
}

/**
 * One + stat of one group: rows = every row, own = the group's test. -> { O, E, a, index, range: [lo, hi], verdict: better | worse |
 * level | null, shown, too_few?: [have, need], runs, fallback (own runs whose stratum dropped a key), missing }
 */
export function statIndex(s, rows, own, pre = prefixTable(rows)) {
  const c = sharedOf(s, rows, pre), { rec, v } = c, mine = rec.filter(own), pool = rec.filter(r => !own(r)), exp = s.exp || (() => 1);
  const top = pre.get(rows[0])?.length - 1 || 0, { O, E, fallback } = expected(s, c, mine, own, top);
  const a =pool.length ? RS.a * (s.median ? median(pool.map(v)) : sum(pool, v) / pool.length) : null;
  const idx = o => { if (a === null) return null; const [n, d] = s.good ? [o + a, E + a] : [E + a, o + a]; return d ? (100 * n) / d : n ? null : 100; };
  // a count's range is Poisson, O +- 1.96 sqrt(O) (O = 0 spreads as 1: no count is sure from none); a median stat's (tokens, $) is the
  // spread of the group's own runs, 1.96 x their sd x sqrt(n): a Poisson range on a token sum would have no width
  const own_ = mine.map(v), mu = own_.length ? sum(own_, x => x) / own_.length : 0;
  const sd = RS.z * (s.median ? Math.sqrt(sum(own_, x => (x - mu) ** 2) / Math.max(1, own_.length - 1) * own_.length) : Math.sqrt(Math.max(O, 1)));
  const ends = [idx(Math.max(0, O - sd)), idx(O + sd)];
  const range = ends.includes(null) ? null : [Math.min(...ends), Math.max(...ends)];
  const have = s.gate === 'lines' ? sum(mine, exp) : s.gate === 'landed' ? mine.filter(r => r.landed).length : mine.length;
  const need = s.gate === 'lines' ? RS.lines : RS.runs, shown = have >= need && idx(O) !== null;
  return { O, E, a, index: idx(O), range, verdict: !shown || !range ? null : range[0] > 100 ? 'better' : range[1] < 100 ? 'worse' : 'level',
    shown, ...(have < need ? { too_few: [have, need] } : {}), runs: mine.length, fallback, missing: rows.filter(own).length - mine.length };
}

const groupOf = by => r => (by === 'lane' ? `${r.project ?? '-'}/${r.lane ?? '-'}` : by === 'config' ? r.config : r.dwarf ?? '(no dwarf)');
/** the group rows: { by, groups: [{ group, G, avg, rw, q, crash, stopped, lost, stats: { key: statIndex } }] } */
export function groupStats(rows, by = 'dwarf') {
  if (!RS_BY.includes(by)) throw new Error(`--by must be ${RS_BY.join(' | ')} (got ${by})`);
  const g = groupOf(by), names = [...new Set(rows.map(g))].sort(), pre = prefixTable(rows, STRATUM.filter(([k]) => k !== by));
  return { by, groups: names.map(name => {
    const own = r => g(r) === name, mine = rows.filter(own), out = o => mine.filter(r => r.outcome === o).length;
    return { group: name, G: mine.length, avg: mine.length ? mine.filter(r => r.landed).length / mine.length : null, rw: mine.filter(r => r.redo_by.length).length,
      q: sum(mine, r => r.questions ?? 0), crash: out('crash'), stopped: out('stopped'), lost: out('lost'),
      stats: Object.fromEntries(STATS.map(s => [s.key, statIndex(s, rows, own, pre)])) };
  }) };
}

/** the whole view: { rows, missing, by, groups } */
export const runStats = (src, { by = 'dwarf', since = 0 } = {}) => { const rows = runRows(src, { since }); return { rows, missing: missingOf(rows), ...groupStats(rows, by) }; };

// ---------- text ----------
const q = v => (v === null || v === undefined ? '?' : v);
export const kTok = n => (n === null ? '?' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}k`);
const briefWords = b => (!b ? 'brief ?' : `brief ${(b.bytes / 1024).toFixed(1)}kB ${b.items} item(s) ${b.scope_globs} glob(s) ${q(b.scope_files)} file(s)${b.tests ? ' tests' : ''}`);
const rowLine = r => [r.id, r.project ?? '-', `${r.lane ?? '-'}${r.stage ? '/' + r.stage : ''}`, r.dwarf ?? '?', r.role, r.config, r.class ?? '?', r.attempt,
  r.outcome ?? '?', r.landed ? 'landed' : '-', `tok ${kTok(r.tokens)}`, `$${r.usd === null ? '?' : r.usd.toFixed(2)}`,
  `own diff ${r.own_diff ? `${r.own_diff.files}f +${r.own_diff.added}/-${r.own_diff.removed}` : '?'}`, `slop ${r.slop ? `${r.slop.block}/${r.slop.warn}/${r.slop.info}` : '?'}`,
  `refused ${q(r.refusals)}`, `reds ${q(r.reds)}`, `redo_by ${r.redo_by.join(',') || '-'}`, `q ${q(r.questions)}`, `${q(r.minutes)}m`,
  `ctx ${kTok(r.ctx_peak)}`, briefWords(r.brief_stats)].join('  ');
/** one + stat in words (the CLI's cell, the Dwarves page's): not recorded, no crew runs, too few (n of 10), else index (range) and a verdict */
export const statWords = x => (!x.runs ? 'not recorded' : x.index === null ? 'no crew runs' : x.too_few ? `too few (${Math.round(x.too_few[0])} of ${x.too_few[1]})` : `${Math.round(x.index)} (${x.range.map(Math.round).join('-')})${x.verdict === 'level' ? '' : ' ' + x.verdict}`);
/** the text of runStats */
export function formatRunStats(v) {
  const n = v.rows.length, lack = Object.entries(v.missing).filter(([, k]) => k).map(([f, k]) => `${f} ${k}`);
  return [`${n} ended worker run(s)`, ...v.rows.map(rowLine), '',
    `not recorded (of ${n} runs; each stat leaves these runs out): ${lack.join(', ') || 'none'}`, '',
    `by ${v.by}:`,
    ...v.groups.flatMap(g => [`${g.group}: ${g.G} run(s), AVG ${g.avg === null ? '-' : g.avg.toFixed(3).replace(/^0/, '')}, RW ${g.rw}, Q ${g.q}, crash ${g.crash}, stopped ${g.stopped}, lost ${g.lost}`,
      '  ' + STATS.map(s => `${s.label} ${statWords(g.stats[s.key])}`).join('   ')]),
    '', `Each + number compares the group with what the crew does on runs like its own: same role${v.by === 'config' ? '' : ' and model / effort'}, class, brief size, files in scope, first run or a resume${v.by === 'config' ? ', on all other models / efforts' : ''} (with under ${RS.min} such runs the last of these keys goes). 100 is the crew; above 100 is better. A number shows from ${RS.runs} runs (per-line ERR+: ${RS.lines.toLocaleString('en')} changed lines; RED+: ${RS.runs} landings); the range in brackets is how sure it is, and "better" / "worse" shows only when it leaves out 100.`].join('\n');
}
