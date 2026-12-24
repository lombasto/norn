// code-heat S6 (PLAN-code-heat 3; the contract is docs/code-rank.md): the ranked cross-view. rank() crosses a file's size (the code
// index), its use (the use store), its time (the time store), its change (the code signals) and its imports (the code graph) into four
// readings - risk, split, delete, tangled - with every threshold in RANK, the one place. No model, no weight. It is pure: the same input
// gives the same JSON text. "Not measured" is never "zero": a file's use is an object only when a source listed it, or when the store
// counts node, the file is server JavaScript and the graph reaches it from a counted entry (a script run by hand or by CI is reached by
// none); every other file has use null with the reason, and no reading that needs use. `norn code rank` prints it; --write stores
// <state>/code/rank.json, which readRank (fs.promises) reads for the page; the tick starts the write (codecli.mjs tickRank).
import fs from 'node:fs';
import path from 'node:path';
import { readJsonS } from './fsnap.mjs';
import { atomicWrite } from './atomic.mjs';
import { projectHome } from './monorepo.mjs';
import { USE_STORE, useAt, homesText } from './codeusestore.mjs';
import { TIME_STORE, timeAt } from './codetimestore.mjs';
import { readSignals } from './codesignals.mjs';
import { graphAt, FAN_KINDS, reachableFiles } from './codegraph.mjs';
import { testsOf } from './codemapdata.mjs';
import { browserOf } from './codemapgraph.mjs';
import { PK_PAGE } from './codemap/pick.mjs';

/** every rule's threshold (docs/code-rank.md gives each one's reason); entries: the processes that count their use (codeuse callers) */
export const RANK = Object.freeze({ big_lines: 150, split_lines: 400, split_min_fns: 10, split_never_share: 0.6, split_hot_share: 0.8, split_max_hot: 5, hot_step: 3, hot_time_share: 0.01,
  fixes_90d: 3, tangled_min: 3, min_days: 14, min_runs: 200, entries: Object.freeze(['engine/bin/norn.mjs', 'engine/lib/supervisor.mjs', 'engine/bin/exit-watch.mjs']),
  reach_kinds: Object.freeze(['import', 'reexport', 'require', 'dynamic']) });
export const READINGS = ['risk', 'split', 'delete', 'tangled'], RANK_FILE = 'rank.json';
export const RANK_USAGE = 'usage: norn code rank [--reading risk|split|delete|tangled] [--top N] [--json] [--write] [--project P | --state D] [--repo DIR]   (size x use x change: '
  + 'the files to look at, from the index, the use and time stores, the signals and the code graph; first line: what was measured and what not; --write stores '
  + '<state>/code/rank.json (the tick does it when an input is newer); exit 0, 3 no code index; docs/code-rank.md)';
const DAY = 86400e3, SERVER = new Set(['javascript', 'typescript']), FED = { rust: 'Rust', python: 'Python' }, TOP = 20;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0), r4 = x => Math.round(x * 1e4) / 1e4;
const stemOf = f => f.split('/').pop().replace(/\.[^.]+$/, '');
/** a test and the file it is named after: <stem>.test.mjs, <stem>-x.test.mjs, <stem>_test.py, test_<stem>.py */
const ownTest = (f, p, tests) => {
  if (tests.has(f) === tests.has(p)) return false;
  const [src, t] = tests.has(f) ? [p, f] : [f, p], s = stemOf(src), b = t.split('/').pop();
  return ['.', '-', '_'].some(c => b.startsWith(s + c)) || b.startsWith('test_' + s);
};
/** the fewest functions holding split_hot_share of the total, most first; null: the list never gets there */
function fewest(fns, total) {
  if (!(total > 0)) return null;
  const out = []; let sum = 0;
  for (const x of fns) { out.push(x); sum += x.n; if (sum >= RANK.split_hot_share * total) return out; }
  return null;
}

/** a file's use: a FileUse x of `runs` runs (null: listed by none, measured and zero; its source `src`) -> Rank's use */
const useOf = (x, runs, browser = true, src = 'browser') => (x ? { listed: true, source: x.source, runs, called_in: x.called_in, loaded_in: x.loaded_in, calls: x.calls, step: x.step, last: x.last, fns_total: x.fns_total, fns_never: x.fns_never, data_only: x.data_only, browser }
  : { listed: false, source: src, runs, called_in: 0, loaded_in: 0, calls: 0, step: 0, last: null, fns_total: null, fns_never: null, data_only: null, browser });

/**
 * o: { index (index.json), signals (readSignals | null), use (useAt's answer | null), time (timeAt's answer | null), graph (graphAt's,
 * noIndex), tests (Set of project paths), browser (Set of project paths), now (ms) } -> Rank (docs/code-rank.md). Pure.
 */
export function rank({ index, signals, use, time, graph, tests, browser, now }) {
  const sha = index.sha, u = use?.ok ? use : null, t = time?.ok ? time : null;
  const gWhy = !graph?.ok ? 'no code graph' : !graph.stamp.commit.startsWith(sha) ? `the code graph is of ${graph.stamp.commit.slice(0, 12)}, the index of ${sha}` : null;
  const g = gWhy ? null : graph, pre = g?.prefix || '';
  const reached = g ? reachableFiles(g, RANK.entries.filter(f => g.files.has(f)), RANK.reach_kinds) : new Set();
  const joined = new Set();
  for (const e of g?.edges || []) if (FAN_KINDS.includes(e.kind)) { joined.add(e.from + '\0' + e.to); joined.add(e.to + '\0' + e.from); }
  const sWhy = !signals ? 'no code signals stored: no change reading' : signals.sha !== sha ? `the signals are of ${signals.sha}, the index of ${sha}: no change reading` : null;
  const S = sWhy ? null : signals, fixesOk = S?.fixes?.status === 'measured';
  const daysOf = day => Math.max(0, Math.floor((now - Date.parse(day + 'T00:00:00Z')) / DAY));
  // time per file: its self time per kind (the share is over its kind's busy time, never across kinds) and its functions over the kinds
  const tk = new Map(), tf = new Map();
  for (const x of t?.fns || []) {
    if (t.kinds[x.kind]?.unit === 'samples') continue;   // a count is no microseconds: it would outweigh us in tf and in the 80 % cut over T.self_us (us only)
    const k = tk.get(x.file) || tk.set(x.file, new Map()).get(x.file); k.set(x.kind, (k.get(x.kind) || 0) + x.self_us);
    const fm = tf.get(x.file) || tf.set(x.file, new Map()).get(x.file), id = x.name + '\0' + x.line, e = fm.get(id) || fm.set(id, { name: x.name, line: x.line, n: 0 }).get(id); e.n += x.self_us;
  }
  const whyN = {}, rows = [];
  let measured = 0;
  for (const r of index.files) {
    const f = r.file, p = pre + f, why = [], readings = [];
    // use: measured, or null with the reason
    let use = null, nu = null;
    const x = u?.files.get(p) ?? null;
    if (!u) nu = 'no use store';
    else if (tests.has(f)) nu = 'a test';
    // RM-a-95 S3: with the page's own counts in the window a browser file is the browser's (its entry, or measured and never called)
    else if (browser.has(f) && u.sources.browser && SERVER.has(r.lang)) use = useOf(x?.source === 'browser' ? x : x?.each?.browser ?? null, u.sources.browser.runs);
    else if (browser.has(f) && !(x?.step > 0)) nu = 'browser code';
    else if (x) use = useOf(x, x.runs, browser.has(f));
    else if (FED[r.lang]) nu = `${FED[r.lang]}: no hit-count file fed`;
    else if (!SERVER.has(r.lang)) nu = `${r.lang}: not counted`;
    else if (!u.sources.node) nu = 'the use store has no node source';
    else if (gWhy) nu = gWhy;
    else if (!reached.has(p)) nu = 'no counted process imports it';
    else use = useOf(null, u.sources.node.runs, false, 'node');
    if (nu) { why.push(nu); whyN[nu] = (whyN[nu] || 0) + 1; }
    else { measured++; use.since = r.born > u.since ? r.born : u.since; }   // a file younger than the store is counted from its own first day
    // time: the file's self time and its largest share of one kind's busy time
    const T = t?.files.get(p) ?? null;
    let time = null;
    if (T) {
      let kind = null, share = null;
      for (const [k, us] of [...(tk.get(p) || [])].sort((a, b) => cmp(a[0], b[0]))) { const busy = t.kinds[k]?.busy_us, s = busy > 0 ? us / busy : null; if (s !== null && (share === null || s > share)) { share = s; kind = k; } }
      time = { ...T, share: share === null ? null : r4(share), kind };
    }
    const fx = S?.files[f] ?? null;
    const change = fx ? { landings: fx.landings, fixes: fixesOk && fx.fixes ? { n_90d: fx.fixes.n_90d, n_365d: fx.fixes.n_365d } : null, partners: (fx.partners || []).length } : null;
    if (sWhy) why.push(sWhy);
    // risk: hot (by use or by time) and often fixed
    const hot = (use && use.step >= RANK.hot_step) || (time?.share != null && time.share >= RANK.hot_time_share);
    if (hot && S && !fixesOk) why.push(`hot, but fixes n/a: ${S.fixes?.reason ?? 'not measured'}`);
    if (hot && change?.fixes && change.fixes.n_90d >= RANK.fixes_90d) readings.push('risk');
    // split: big, mostly unused, a few hot functions (by self time when the time store has the file, else by calls)
    let hot_fns = [];
    const loose = use && !use.browser;
    if (loose && r.lines >= RANK.split_lines && use.fns_total !== null && use.fns_total >= RANK.split_min_fns && use.fns_never / use.fns_total >= RANK.split_never_share && use.called_in > 0) {
      const callsOf = new Map(x.fns.map(([name, line, n]) => [name + '\0' + line, n]));
      const byTime = T && T.self_us > 0 && tf.has(p);
      const list = byTime ? [...tf.get(p).values()] : x.fns.map(([name, line, n]) => ({ name, line, n }));
      const few = fewest(list.sort((a, b) => b.n - a.n || a.line - b.line || cmp(a.name, b.name)), byTime ? T.self_us : use.calls);
      if (few && few.length <= RANK.split_max_hot) { readings.push('split'); hot_fns = few.map(h => [h.name, h.line, byTime ? callsOf.get(h.name + '\0' + h.line) ?? null : h.n, byTime ? h.n : null]); }
    }
    // delete: big and never used, once it was counted long and deep enough to say so (two files that had landed 6 hours before read delete beside a store of 23 days: 24 December)
    if (use?.browser && use.called_in === 0) why.push(use.source === 'browser' ? `browser code: ${PK_PAGE}` : 'browser code: its runs in the browser are not counted');
    if (loose && r.lines >= RANK.big_lines && use.called_in === 0 && use.last === null) {
      if (use.data_only !== false && use.loaded_in === null) why.push('no code graph at the fold: its loads are not known');
      else if (use.data_only === false || use.loaded_in === 0) {
        const days = daysOf(use.since);
        if (days >= RANK.min_days && use.runs >= RANK.min_runs) readings.push('delete');
        else why.push(`counted for ${days} day${days === 1 ? '' : 's'}${use.runs < RANK.min_runs ? `, ${use.runs} runs of ${use.source} in the last ${USE_STORE.window_days}` : ''}: too early to say`);
      }
    }
    // tangled: change partners no import joins, the file's own test aside
    let unexplained = [];
    const partners = (fx?.partners || []).map(q => q.file);
    if (S && !g && partners.length >= RANK.tangled_min) why.push(`${gWhy}: tangled not judged`);
    if (S && g) {
      unexplained = partners.filter(q => !joined.has(p + '\0' + pre + q) && !ownTest(f, q, tests));
      if (unexplained.length >= RANK.tangled_min) readings.push('tangled');
    }
    rows.push({ file: f, lines: r.lines, tokens: r.tokens ?? null, readings, use, time, change, hot_fns, unexplained, why: why.length ? why.join('; ') : null });
  }
  const first = x => (x.readings.length ? READINGS.indexOf(x.readings[0]) : READINGS.length);
  const within = (a, b, k) => k === 0 ? (b.change.fixes.n_90d - a.change.fixes.n_90d) || ((b.use?.step ?? -1) - (a.use?.step ?? -1)) || ((b.time?.share ?? -1) - (a.time?.share ?? -1))
    : k === 3 ? b.unexplained.length - a.unexplained.length : b.lines - a.lines;
  rows.sort((a, b) => first(a) - first(b) || within(a, b, first(a)) || cmp(a.file, b.file));
  return { v: 1, commit: sha, as_of: new Date(now).toISOString(),
    measured: { files: measured, not_measured: rows.length - measured, why: Object.fromEntries(Object.entries(whyN).sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))),
      use: u ? { since: u.since, as_of: u.as_of, days: daysOf(u.since), homes: u.homes, runs: Object.fromEntries(Object.keys(u.sources).sort(cmp).map(k => [k, u.sources[k].runs])) } : null,
      time: t ? { since: t.since, as_of: t.as_of } : null, signals: S ? S.sha : null, graph: g ? g.stamp.commit.slice(0, 12) : null, why_none: [!u && use?.why, !t && time?.why, sWhy, gWhy].filter(Boolean) },
    rows };
}

/** read the five inputs of a project -> rank's input | { ok: false, why } */
export function rankInputs({ state, repo, now = Date.now() }) {
  const index = readJsonS(path.join(state, 'code', 'index.json'));
  if (!index?.files) return { ok: false, why: `no code index in ${path.join(state, 'code')}: run norn code history` };
  const graph = graphAt({ state, repo, at: index.sha, noIndex: true }), files = index.files.map(r => r.file);
  const browser = graph.ok ? browserOf(graph, index.files.filter(r => r.lang === 'html').map(r => r.file)) : new Set();
  return { ok: true, index, signals: readSignals(state), use: useAt({ state, now }), time: timeAt({ state, now }), graph, tests: testsOf(files, index), browser, now };
}
/** the stored rank (fs.promises: a request path) -> Rank | null (none written yet) */
export async function readRank(state) {
  let s;
  try { s = await fs.promises.readFile(path.join(state, 'code', RANK_FILE), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return JSON.parse(s);
}

/** the first line: what was measured (the runs and times of the stores' window, and each store's first day), what not and why */
export function rankHead(R) {
  const m = R.measured, use = m.use ? `use of the last ${USE_STORE.window_days} days (runs ${Object.entries(m.use.runs).map(([k, n]) => `${k} ${n}`).join(', ')}; counted since ${m.use.since}; ${homesText(m.use.homes)})` : 'use: not measured';
  const not = Object.entries(m.why).map(([w, n]) => `${n} ${w}`).join(', ');
  return `rank at ${R.commit} as of ${R.as_of}: ${m.files} files measured, ${m.not_measured} not${not ? ` (${not})` : ''}; ${use}; ${m.time ? `time of the last ${TIME_STORE.window_days} days (counted since ${m.time.since})` : 'time: not measured'}; `
    + `${m.signals ? `change: signals at ${m.signals}` : 'change: not measured'}; ${m.graph ? `imports: graph at ${m.graph}` : 'imports: no code graph'}`;
}
const rowLine = x => [`${x.readings.join(', ').padEnd(16)} ${x.file}  ${x.lines} lines`,
  x.use ? `use: step ${x.use.step}, called in ${x.use.called_in} of ${x.use.runs} runs${x.use.fns_total !== null ? `, ${x.use.fns_never} of ${x.use.fns_total} functions never ran` : ''}` : null,
  x.time ? `time: ${x.time.estimated ? '~' : ''}${(x.time.self_us / 1000).toFixed(0)} ms self${x.time.share !== null ? ` (${(x.time.share * 100).toFixed(1)} % of ${x.time.kind})` : ''}` : null,
  x.change?.fixes ? `fixes 90 d: ${x.change.fixes.n_90d}` : null,
  x.hot_fns.length ? `hot: ${x.hot_fns.map(([n, l]) => `${n}:${l}`).join(', ')}` : null,
  x.unexplained.length && x.readings.includes('tangled') ? `changes with, no import: ${x.unexplained.join(', ')}` : null].filter(Boolean).join('  ');

/** `norn code rank`; o.compute: (where, repo, now) -> Rank | { ok: false, why } (tests hand one in) -> exit code */
export function rankCmd(argv, { out, err, where, now = Date.now(), compute = null }) {
  const f = {};
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], k = a.replace(/^--/, '');
      if (['json', 'write'].includes(k) && a.startsWith('--')) { f[k] = true; continue; }
      if (!['reading', 'top', 'project', 'state', 'repo'].includes(k) || !a.startsWith('--')) throw new Error(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      f[k] = argv[++i];
    }
    if (f.reading !== undefined && !READINGS.includes(f.reading)) throw new Error(`--reading is one of ${READINGS.join(', ')}`);
    if (f.top !== undefined && !(Number(f.top) > 0 && Number.isInteger(Number(f.top)))) throw new Error('--top needs a whole number over 0');
  } catch (e) { err('error: ' + e.message); err(RANK_USAGE); return 2; }
  const w = where(f), repo = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd());
  let R;
  try {
    if (compute) R = compute(w, repo, now);
    else { const i = rankInputs({ state: w.state, repo, now }); R = i.ok ? rank(i) : i; }
  } catch (e) { err(`error: code rank: ${String(e.stderr || e.message).trim()}`); return 2; }
  if (R.ok === false) { err(`code rank: ${R.why}`); return 3; }
  if (f.write) atomicWrite(path.join(w.state, 'code', RANK_FILE), JSON.stringify(R), { dir: true });
  const shown = R.rows.filter(x => (f.reading ? x.readings.includes(f.reading) : x.readings.length)).slice(0, f.top ? Number(f.top) : TOP);
  if (f.json) { out(JSON.stringify({ ...R, rows: shown })); return 0; }
  out(rankHead(R));
  if (!shown.length) out(f.reading ? `no file reads ${f.reading}` : 'no file has a reading');
  for (const x of shown) { out(rowLine(x)); if (x.why) out(`${' '.repeat(17)}(${x.why})`); }
  if (f.write) out(`-> ${path.join(w.state, 'code', RANK_FILE)}`);
  return 0;
}
