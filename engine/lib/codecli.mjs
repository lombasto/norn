// `norn code history` (SPEC dash-owner-1123 s.7): writes <state>/code/index.json, codeindex.mjs's per-file index of the project folder
// (git only, no model). tickCode is the tick's hook: it starts the verb detached when HEAD moved past the index. codeAt answers the dash's
// /api/code: the summary (<= 4 numbers) or one part of the Code tab (files | growth | heat | file | map), read from that one file.
// Tokens (lane code-tokens S2): the index's per-file tokens summed per folder filter and per top-level area (codeindex.mjs sizeOf), and the
// file drawer's "to read whole" against the implementer's hand-off line (ctxlimit.mjs); an index without tokens_v has none (null: not built yet).
// RM-a-66: history also redraws the import-graph map (Code > Map) from the graph it read (codemapgraph.mjs, no model); `norn code map` draws only that.
// history also stores the code signals (codesignals.mjs, docs/code-signals.md); `norn code signals` prints them, the Files part joins them.
// RM-a-58: `norn code links` refreshes <state>/code/declinks.json (declinks.mjs: each decision / directive tied to the paths it governs) and
// prints its coverage; `norn code why <file>` lists a file's governing records. The hook starts `code links` when main or the records moved.
// `norn code suspects` ranks the recent landings against a trace or symptom words (codesuspects.mjs, RM-a-61).
// `norn code risk <base>..<head>` ranks a diff against the last 100 landings (coderisk.mjs, RM-a-68).
// `norn code card <file>..` prints each file's triage card, `--report` the A/B comparison of policy.code.card (codecard.mjs, RM-a-57).
// `norn code symbol <file>::<name>..` prints one symbol's source and exact lines, checked against the worktree file (codesymbol.mjs, RM-a-64).
// `norn code targets [--top N]` prints the refactoring targets as briefs and stores them for the Slop page (codetargets.mjs, RM-a-65).
// `norn code use [<file>] | fold` prints / folds the store of code use (codeusecli.mjs, RM-a-92); the tick starts the fold (tickUse).
// `norn code time [<file>]` prints where the dashboard's time goes, from its sampling profiles (codetimestore.mjs, code-heat S1).
// `norn code meaning <file>` prints what a file is for: its header comment, what it owns, who imports it (codemeaning.mjs, code-heat S9);
// part `file` carries the same as the drawer's first block, read from the blob at the index's sha.
// `norn code summary [<area>] | input | write | pin | unpin` keeps a model's checked summary per map area (codesummary.mjs, code-heat S10); S11:
// with policy.code.summary on, the tick writes one missing or week-old stale area at a time (tickSummary); part `map` carries the areas' cards.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { readJsonS } from './fsnap.mjs';
import { atomicWrite } from './atomic.mjs';
import { withDefaults } from './policy.mjs';
import { projectHome } from './monorepo.mjs';
import { codeIndex, areaOf, sizeOf, tokWord } from './codeindex.mjs';
import { TOKENS_V, readTokens } from './tokens.mjs';
import { num as int } from './slop/loc.mjs';
import { ctxLimits } from './ctxlimit.mjs';
import { graphMapAt } from './codemapgraph.mjs';
import { drawMap } from './codemapdata.mjs';
import { codeSignals, writeSignals, readSignals, readSignalsA, checkLine } from './codesignals.mjs';
import { graphAt, builtGraphAt, graphStatus, dependencies, dependents, cycles, reach, symbols, defsByHash, references, callers, ALL_KINDS, LIMITS } from './codegraph.mjs';
import { refreshLinks, whyOf, linksSummary, linksFresh } from './declinks.mjs';
import { deliverableConfig } from './deliverables.mjs';
import { suspects, suspectsLines } from './codesuspects.mjs';
import { codeRisk } from './coderisk.mjs';
import { cards, cardReport, reportLines, ageOf } from './codecard.mjs';
import { writeWarnTable, warnMarks } from './codewarn.mjs';
import { loadState } from './records.mjs';
import { readSymbols, symbolLines, symbolExit } from './codesymbol.mjs';
import { refactorTargets, targetLines, writeTargets, TARGET_LIMITS } from './codetargets.mjs';
import { useCmd, USE_USAGE } from './codeusecli.mjs';
import { fail } from './clierr.mjs';
import { pauseFiles, readPause, stopsTick } from './pausemode.mjs';
import { foldable } from './codeusestore.mjs';
import { timeCmd, timeFoldable, timeTop, timeFile, sessionsAt, TIME_USAGE } from './codetimestore.mjs';
import { rankCmd, readRank, RANK_USAGE, RANK_FILE } from './coderank.mjs';
import { useDir, rustDir, RUST_PROFILE_NAME } from './codeuse.mjs';
import { RUST_PARTS, covOf, CODE_STORE_SCHEMA } from './rustbin.mjs';
import { timeDir } from './codetime.mjs';
import { meaningCmd, meaningOf, MEANING_USAGE } from './codemeaning.mjs';
import { summaryCmd, SUMMARY_USAGE, readAreas, nextArea, inputsFile, summaryFile, triedFile } from './codesummary.mjs';

export const CODE_USAGE = 'usage: norn code history [--project P | --state D] [--repo DIR] [--json]   (history = <state>/code/index.json: per tracked text file '
  + 'its lines, growth over 26 weeks, churn over 90 days, fan-in and importance, from git)\n'
  + 'usage: norn code map [--project P | --state D] [--repo DIR] [--json]   (map = <state>/code/graphmap: the import-graph map (Code > Map), '
  + 'drawn from the code graph with no model; history redraws it too)\n'
  + 'usage: norn code signals <file>.. | --top N [--project P | --state D] [--json]   (signals = <state>/code/signals.json, stored by history: the files '
  + 'that change together with a file, its fix history and the fix-first rank, from git; docs/code-signals.md)\n'
  + 'usage: norn code links [--project P | --state D] [--repo DIR] [--json]   (links = <state>/code/declinks.json: each in-force DEC / active DIR tied '
  + 'to the paths it governs - stated (--paths), else its runs\' files, else its lane\'s landings - and, for stated / runs links, whether one changed on main since)\n'
  + 'usage: norn code why <file> [--project P | --state D] [--repo DIR] [--json]   (the decisions and directives governing <file>, newest first, at most 10; each STALE / current, a landings link inferred)\n'
  + 'usage: norn code suspects "<symptom words>" | --trace <file> [--since <sha | Nd>] [--top N] [--project P | --state D] [--repo DIR] [--json]   (the recent '
  + 'landings to read first against a bug: trace files, their partners, then symptom words; a batch merge judged per member branch; docs/code-signals.md)\n'
  + 'usage: norn code risk <base>..<head> [--project P | --state D] [--repo DIR] [--json]   (where the diff stands against the last 100 landings before '
  + 'its merge base: a percentile, with the numbers that put it there; engine/lib/slop/rules/README.md)\n'
  + 'usage: norn code card <file>.. | --report [--project P | --state D] [--repo DIR] [--json]   (card = per file in at most ~800 tokens: language, lines and the tokens to read it whole, '
  + 'its dependents, the files that change with it, its fixes, its tests and the indexed commits; a part not indexed says so. --report = the policy.code.card '
  + 'A/B groups compared: tokens, files read and done rate per run, refused under 15 runs per group; docs/code-graph.md)\n'
  + 'usage: norn code warn --report [--project P | --state D] [--json]   (the policy.code.warn A/B groups (warn / control) compared like the card\'s: '
  + 'tokens, files read and done rate per run, refused under 15 runs per group; history writes the warn table; docs/code-signals.md)\n'
  + 'usage: norn code symbol <file>::<name>.. [--project P | --state D] [--repo DIR] [--json]   (one symbol\'s source with its exact line range, the indexed '
  + 'commit and its age; a file changed since the index re-locates it from the worktree file or says "moved since the index"; an unknown name lists the file\'s '
  + 'symbols; paths relative to the repo root; exit 0 all shown, 1 one moved / unknown, 3 n/a; docs/code-graph.md)\n'
  + 'usage: norn code targets [--top N] [--project P | --state D] [--repo DIR] [--json]   (the refactoring targets as briefs, ranked by the fix-first rank of their files: '
  + 'split a file over the file ratchet, break an import cycle, extract from a function over the function ratchet; proposed, never edited; stored for the Slop page)\n'
  + 'usage: norn code graph index|deps|dependents|cycles|reach|symbols|hash|refs|callers|status ...   (the code graph: the file imports and definitions of JS / TS, Python and Rust; '
  + '`norn code graph` alone prints its usage; docs/code-graph.md)\n' + USE_USAGE + '\n' + TIME_USAGE + '\n' + RANK_USAGE + '\n' + MEANING_USAGE + '\n' + SUMMARY_USAGE;
export const CODE_FILE = 'index.json', CODE_CAP = 40, CODE_SORTS = ['importance', 'fix_first', 'lines', 'tokens', 'growth', 'churn', 'fan_in', 'file'];
const FLAGS = { history: [], map: [], signals: ['top'], links: [], why: [], suspects: ['trace', 'since', 'top'], risk: [], card: ['report!'], symbol: [], warn: ['report!'], targets: ['top'] }, START_GAP_MS = 10 * 60e3, USE_FOLD_GAP_MS = 15 * 60e3;
const indexOf = state => path.join(state, 'code', CODE_FILE);

function parse(verb, argv) {
  const spec = [...FLAGS[verb], 'project', 'state', 'repo', 'json!'], f = ['signals', 'suspects', 'risk', 'card', 'symbol'].includes(verb) ? { _: [] } : {};
  for (let i = 0; i < argv.length; i++) {
    if (f._ && !argv[i].startsWith('--')) { f._.push(argv[i]); continue; }   // signals, card: the files named; suspects: the symptom words; risk: the range
    const s = spec.find(x => '--' + x.replace(/!$/, '') === argv[i]);
    if (!s && verb === 'why' && f.file === undefined && !argv[i].startsWith('--')) { f.file = argv[i]; continue; }   // why's one operand
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) f[s.slice(0, -1)] = true;
    else { if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`); f[s] = argv[++i]; }
  }
  if (verb === 'why' && !f.file) throw new Error('why needs a file');
  return f;
}
/** o: { out, err, where(flags) -> { project, state }, now, build (codegraph.mjs builtGraphAt) } -> exit code */
export function codeCmd(argv, { out, err, where, now, build } = {}) {
  const verb = argv[0];
  if (verb === 'graph') return graphCmd(argv.slice(1), { out, err, where });
  if (verb === 'use') return useCmd(argv.slice(1), { out, err, where, now });
  if (verb === 'time') return timeCmd(argv.slice(1), { out, err, where, now });
  if (verb === 'rank') return rankCmd(argv.slice(1), { out, err, where, now });
  if (verb === 'summary') return summaryCmd(argv.slice(1), { out, err, where, now });
  if (verb === 'meaning') return meaningCmd(argv.slice(1), { out, err, where, shaOf: state => readJsonS(indexOf(state))?.sha ?? 'HEAD' });
  let f, w;
  try { if (!FLAGS[verb]) throw new Error(verb ? `unknown verb ${verb}` : 'missing verb'); f = parse(verb, argv.slice(1)); w = verb === 'symbol' && !f.project && !f.state ? whereOr(where, f) : where(f); }
  catch (e) { return fail(err, e.message, CODE_USAGE); }
  const dir = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd()), t0 = Date.now();
  if (verb === 'map') return mapCmd(f, w.state, dir, { out, err });
  if (verb === 'signals') return signalsCmd(f, w.state, { out, err });
  if (verb === 'links' || verb === 'why') return linksCmd(verb, f, w, dir, { out, err, now });
  if (verb === 'suspects') return suspectsCmd(f, w.state, dir, { out, err, now });
  if (verb === 'risk') return riskCmd(f, w.state, dir, { out, err });
  if (verb === 'card') return cardCmd(f, w.state, dir, { out, err, now });
  if (verb === 'warn') return warnCmd(f, w.state, { out, err });
  if (verb === 'symbol') return symbolCmd(f, w.state, dir, { out, err });
  if (verb === 'targets') return targetsCmd(f, w.state, dir, { out, err });
  let ix, sig, graph;
  // the graph first: fan_in is its fan-in (norn-code indexes HEAD when the store does not hold it yet)
  try { graph = builtGraphAt({ state: w.state, repo: dir, err, build }); ix = codeIndex(dir, { now: now ?? Date.now(), graph }); sig = codeSignals(dir, ix, { now: now ?? Date.now(), state: w.state }); } catch (e) { err(`error: code history: ${String(e.stderr || e.message).trim()} (${dir})`); return 2; }
  const file = indexOf(w.state), ms = Date.now() - t0, s = sizeOf(ix.files), lines = s.lines;
  const gm = drawMap({ state: w.state, graph, index: ix, now: now ?? Date.now() });   // the import-graph map from the same graph and index (n/a stored as n/a)
  writeSignals(w.state, sig); writeWarnTable(w.state, sig); atomicWrite(file, JSON.stringify(ix));   // the index last: its sha and tokens_v are what the tick checks
  if (f.json) out(JSON.stringify({ files: ix.files.length, lines, tokens: s.tokens, test_tokens: s.test_tokens, sha: ix.sha, ms }));
  else out(`code history: ${ix.files.length} files, ${int(lines)} lines, ${tokWord(s.tokens)} tokens (${s.w1m.toFixed(1)} x a 1M window; tests ${s.tests_pct ?? 0} %) at ${ix.sha} in ${(ms / 1000).toFixed(1)} s -> ${file}; signals: fixes ${sig.fixes.status}, ${sig.landings} landings; graph map: ${gm.drawn ? `drawn at ${gm.sha}` : `n/a: ${gm.why}`}`);
  return 0;
}

/** `norn code links` / `norn code why <file>`: refresh the index when main or the records moved, then its coverage / the file's records */
function linksCmd(verb, f, w, repo, { out, err, now = Date.now() }) {
  let r;
  try { r = refreshLinks({ state: w.state, repo, main: deliverableConfig(w.project || {}).main, now }); } catch (e) { err(`error: code ${verb}: ${String(e.stderr || e.message).trim()} (${repo})`); return 2; }
  const ix = r.ix, how = 'stated = measured; runs / landings = inferred';
  if (verb === 'links') {
    const s = linksSummary(ix);
    if (f.json) out(JSON.stringify({ ...s, sha: ix.sha, main: ix.main, built: r.built, file: r.file }));
    else out(`code links: ${s.linked} of ${s.records} records linked (stated ${s.by_source.stated}, runs ${s.by_source.runs}, landings ${s.by_source.landings}), ${s.links} links at ${ix.main} ${ix.sha} (${how}) -> ${r.file}`);
    return 0;
  }
  const y = whyOf(ix, f.file, now);
  if (f.json) { out(JSON.stringify(y)); return 0; }
  out([`code why ${y.file}: ${y.matched} records at ${y.sha} (${how})${y.matched > y.rows.length ? `, newest ${y.rows.length} shown` : ''}`,
    ...y.rows.map(x => `  ${x.id}  ${x.age_d} d  ${x.source}${x.from.length ? ` (${x.from.join(', ')})` : ''}  ${x.status === 'stale' ? `STALE: changed in ${x.stale.sha} ${x.stale.at}` : x.status === 'landed' ? `landed in ${x.landed}` : x.status}  ${x.title}`)].join('\n'));
  return 0;
}

/** `norn code signals <file>.. | --top N`: the stored signals (readSignals) printed -> exit code (1 = a named file is not in the index) */
function signalsCmd(f, state, { out, err }) {
  const top = f.top === undefined ? null : Number(f.top);
  if (top === null ? !f._.length : f._.length || !(Number.isInteger(top) && top > 0)) return fail(err, 'code signals: name files, or --top N (N > 0)', CODE_USAGE);
  let s;
  try { s = readSignals(state); } catch (e) { err(`error: code signals: ${e.message}`); return 2; }
  if (!s) { err(`error: code signals: none stored yet (\`norn code history\` writes them; the ${stopsTick(readPause(pauseFiles(state))) ? 'first tick after the pause' : 'next tick'} starts it)`); return 2; }
  const head = { sha: s.sha, at: s.at, basis: s.basis, window: s.window, fixes: s.fixes }, na = s.fixes.status === 'measured' ? null : `n/a (${s.fixes.reason})`;
  const stamp = `${s.basis} from git at ${s.sha}, ${s.at.slice(0, 16)}Z · window ${s.window.days} days (${s.window.from} to ${s.window.to}) · ${s.landings} landings, ${s.batches_skipped} batches skipped`;
  if (top) {
    const rows = Object.entries(s.files).filter(([, x]) => x.fix_first !== null).sort(([a, x], [b, y]) => y.fix_first - x.fix_first || y.importance - x.importance || (a < b ? -1 : 1)).slice(0, top);
    if (f.json) { out(JSON.stringify({ ...head, files: rows.map(([file, x]) => ({ file, ...x })) })); return 0; }
    if (na) out(`fix first: ${na}`);
    else { out('fix first  fixes 365 d  churn 90 d  importance  file'); for (const [file, x] of rows) out(`${String(x.fix_first).padStart(9)}  ${String(x.fixes.n_365d).padStart(11)}  ${String(x.churn_90d).padStart(10)}  ${String(x.importance).padStart(10)}  ${file}`); }
    out(stamp); return 0;
  }
  const pick = f._.map(x => x.replace(/\\/g, '/').replace(/^\.\//, '')), miss = pick.filter(x => !s.files[x]).length;
  if (f.json) { out(JSON.stringify({ ...head, files: pick.map(file => (s.files[file] ? { file, ...s.files[file] } : { file, missing: 'not in the index' })) })); return miss ? 1 : 0; }
  for (const file of pick) fileLines(file, s, na).forEach(l => out(l));
  out(stamp);
  return miss ? 1 : 0;
}
/** `norn code suspects "<words>" | --trace F`: codesuspects.mjs's ranking -> exit code (1 = no suspect found) */
function suspectsCmd(f, state, dir, { out, err, now }) {
  const top = f.top === undefined ? undefined : Number(f.top);
  if ((!f._.length && !f.trace) || (top !== undefined && !(Number.isInteger(top) && top > 0))) return fail(err, 'code suspects: symptom words or --trace <file>, and --top N with N > 0', CODE_USAGE);
  let r;
  try { r = suspects({ dir, state, words: f._.join(' '), trace: f.trace ?? null, since: f.since, top, now: now ?? Date.now() }); } catch (e) { err(`error: code suspects: ${String(e.stderr || e.message).trim()}`); return 2; }
  if (f.json) out(JSON.stringify(r)); else suspectsLines(r).forEach(l => out(l));
  return r.found ? 0 : 1;
}
/** `norn code risk <base>..<head>`: coderisk.mjs's rank -> exit code (0 also when n/a: the line says why; 2 = no such range) */
function riskCmd(f, state, dir, { out, err }) {
  const m = f._.length === 1 && /^(.+?)\.\.(.+)$/.exec(f._[0]);
  if (!m) return fail(err, 'code risk: one range <base>..<head>', CODE_USAGE);
  let r;
  try { r = codeRisk({ dir, state, base: m[1], head: m[2] }); } catch (e) { err(`error: code risk: ${String(e.stderr || e.message).trim().split('\n')[0]}`); return 2; }
  if (f.json) { out(JSON.stringify(r)); return 0; }
  out(r.line);
  const n = r.numbers;
  out(`  ${n.files} files, ${n.lines} lines${n.fixes === undefined ? '' : `; fixes 365 d ${n.fixes ?? 'n/a'}, top fix first ${n.fix_first ?? 'n/a'}, companions left out ${n.companions}`}`);
  for (const x of r.left_out) out(`  left out: ${x.partner} (changes with ${x.file}: ${x.shared} of ${x.landings} landings)`);
  return 0;
}
/** `norn code targets [--top N]`: codetargets.mjs's ranked briefs, stored for the Slop page (at least its page's count) -> exit code (3 = no graph) */
async function targetsCmd(f, state, dir, { out, err }) {
  const top = f.top === undefined ? TARGET_LIMITS.top : Number(f.top);
  if (!Number.isInteger(top) || top < 1) return fail(err, 'code targets: --top needs a whole number from 1', CODE_USAGE);
  const r = await refactorTargets({ state, repo: dir, top: Math.max(top, TARGET_LIMITS.page) });
  if (r.ok === false) { if (f.json) out(JSON.stringify(r)); else err(`n/a: ${r.why}`); return 3; }
  writeTargets(state, r);
  const shown = { ...r, targets: r.targets.slice(0, top) };
  out(f.json ? JSON.stringify(shown) : targetLines(shown).join('\n'));
  return 0;
}
// symbol, like graph: no --project / --state and none found = the repo's own store (<git common dir>/norn), not an error
const whereOr = (where, f) => { try { return where(f); } catch { return { project: null, state: null }; } };
/** `norn code symbol <file>::<name>..`: codesymbol.mjs's reads -> exit code (0 all shown, 1 one moved / unknown, 2 usage, 3 n/a) */
function symbolCmd(f, state, dir, { out, err }) {
  let r;
  try { if (!f._.length) throw new Error('name one or more symbols as <file>::<name>'); r = readSymbols({ state, repo: dir, specs: f._ }); } catch (e) { return fail(err, `code symbol: ${e.message}`, CODE_USAGE); }
  if (f.json) out(JSON.stringify(r)); else symbolLines(r).forEach(l => out(l));
  return symbolExit(r);
}
/** `norn code card <file>.. | --report`: codecard.mjs's cards, or its A/B report -> exit code (1 = the report has too few runs) */
function cardCmd(f, state, dir, { out, err, now }) {
  if (Boolean(f.report) === Boolean(f._.length)) return fail(err, 'code card: name files, or --report', CODE_USAGE);
  if (f.report) { const r = cardReport({ state, items: loadState(state).items }); if (f.json) out(JSON.stringify(r)); else reportLines(r).forEach(l => out(l)); return r.ok ? 0 : 1; }
  const r = cards({ state, repo: dir, files: f._, now: now ?? Date.now() });
  if (f.json) out(JSON.stringify(r)); else out(r.cards.map(c => c.text).join('\n'));
  return 0;
}
/** `norn code warn --report`: the warn-on-edit A/B report (codewarn.mjs marks, codecard.mjs cardReport) -> exit code (1 = too few runs) */
function warnCmd(f, state, { out, err }) {
  if (!f.report) return fail(err, 'code warn: --report', CODE_USAGE);
  const r = cardReport({ state, items: loadState(state).items, marks: warnMarks(state), names: ['warn', 'control'] });
  if (f.json) out(JSON.stringify(r)); else reportLines(r, 'the warn line').forEach(l => out(l));
  return r.ok ? 0 : 1;
}
/** one file's signals in words: the rank line, the fixes line, the partners line */
function fileLines(file, s, na) {
  const x = s.files[file];
  if (!x) return [`${file}: not in the index (new, removed, or the index is older than it)`];
  const fx = x.fixes, last = fx?.last[0];
  return [`${file} · fix first ${x.fix_first ?? 'n/a'} · importance ${x.importance}`,
    `  fixes: ${na ?? `${fx.n_90d} in ${s.limits.fix_short_days} days, ${fx.n_365d} in ${s.window.days} days${last ? `; last ${last.day} ${last.sha.slice(0, 8)} ${last.subject}` : ''}`}`,
    `  changes with: ${x.partners.length ? x.partners.map(p => `${p.file} ${p.shared} shared (${Math.round(100 * p.share)} % of ${x.landings} landings; it has ${p.landings})`).join(', ') : `none over the thresholds (${x.landings} landings)`}`];
}

/** `norn code map`: draw the import-graph map from the code graph (no model) -> exit code (3: the graph is n/a, stored as n/a) */
function mapCmd(f, state, repo, { out }) {
  const g = drawMap({ state, repo });
  if (f.json) out(JSON.stringify(g)); else out(g.drawn ? `code map: graph map at ${g.sha} -> ${g.file}` : `code map: graph map n/a: ${g.why}`);
  return g.drawn ? 0 : 3;
}

// ---- `norn code graph <verb>`: the code graph's reader (codegraph.mjs, docs/code-graph.md) on the command line ----
export const GRAPH_USAGE = 'usage: norn code graph index | deps <file> [--depth N] [--kinds K,..] | dependents <file> [--depth N] [--kinds K,..] | cycles [--within GLOB]... [--kinds K,..]'
  + ' | reach <file>... [--forward] [--to GLOB]... | symbols <file>... | hash <body hash>... | refs <name> | callers <symbol id | file:name> [--depth N] | status   common: [--project P | --state D] [--repo DIR] [--at REV] [--worktree] [--no-index] [--json]'
  + '   (paths are relative to the repo root; exit 0 answer, 2 usage, 3 n/a; docs/code-graph.md)';
const GRAPH_FLAGS = { index: [], deps: ['depth', 'kinds'], dependents: ['depth', 'kinds'], cycles: ['within*', 'kinds'], reach: ['forward!', 'to*'], symbols: [], hash: [], refs: [], callers: ['depth'], status: [] };
const GRAPH_ARGS = { index: [0, 0], deps: [1, 1], dependents: [1, 1], cycles: [0, 0], reach: [1, Infinity], symbols: [1, Infinity], hash: [1, Infinity], refs: [1, 1], callers: [1, 1], status: [0, 0] };
function graphArgs(verb, argv) {
  const spec = [...GRAPH_FLAGS[verb], 'project', 'state', 'repo', 'at', 'worktree!', 'no-index!', 'json!'], f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { f._.push(argv[i].replace(/\\/g, '/').replace(/^\.\//, '')); continue; }
    const s = spec.find(x => '--' + x.replace(/[!*]$/, '') === argv[i]), k = s?.replace(/[!*]$/, '');
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) { f[k] = true; continue; }
    if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`);
    if (s.endsWith('*')) (f[k] ||= []).push(argv[++i]); else f[k] = argv[++i];
  }
  const [lo, hi] = GRAPH_ARGS[verb];
  if (f._.length < lo || f._.length > hi) throw new Error(lo ? `${verb} needs ${verb === 'refs' ? 'one name' : verb === 'callers' ? 'one symbol' : verb === 'hash' ? 'one or more body hashes' : hi === 1 ? 'one file' : 'one or more files'}` : `${verb} takes no file`);
  if (['symbols', 'hash', 'refs', 'callers'].includes(verb) && f['no-index']) throw new Error(`${verb} indexes the asked commit when needed: no --no-index`);
  if (f.depth !== undefined && !(Number.isInteger(Number(f.depth)) && Number(f.depth) > 0)) throw new Error('--depth needs a whole number over 0');
  const bad = f.kinds?.split(',').filter(k => !ALL_KINDS.includes(k));
  if (bad?.length) throw new Error(`unknown kind ${bad.join(', ')} (kinds: ${ALL_KINDS.join(', ')})`);
  return f;
}
const stampLine = s => `at ${s.commit.slice(0, 12)} (${ageOf(s.age_s)}), ${s.exact ? 'exact' : `asked ${s.asked}`}${s.worktree ? `, worktree (${s.dirty.length} changed)` : ''}`;
const statusLines = s => [`norn-code: ${s.built ? 'built' : `not usable: ${s.why}`} (${s.binary}), store schema ${s.store_schema} at ${s.store}`, `head: ${s.head ?? 'none indexed'}`,
  ...s.indexed.map(e => `  ${e.commit.slice(0, 12)} ${e.indexed_at.slice(0, 16)}Z ${e.counts?.files ?? '?'} files, ${e.counts?.edges ?? '?'} edges, parsed ${e.parsed}, ${e.ms} ms`)].join('\n');
const callerLine = x => `${String(x.depth).padStart(3)}  ${x.file}:${x.line}:${x.col}  ${x.how}${x.candidates > 1 ? ` of ${x.candidates}: ${x.targets.join(', ')}${x.more ? ` +${x.more} more` : ''}` : ''}  in ${x.caller ? x.caller.qual : '(top level)'}`;
/** `norn code graph <verb>` -> exit code (0 answer, 2 usage, 3 n/a) */
function graphCmd(argv, { out, err, where }) {
  const verb = argv[0];
  let f, w = { project: null, state: null };
  try {
    if (!GRAPH_FLAGS[verb]) throw new Error(verb ? `unknown graph verb ${verb}` : 'missing graph verb');
    f = graphArgs(verb, argv.slice(1));
    // no --project / --state and none found: the repo's own store (<git common dir>/norn), not an error
    if (f.project || f.state) w = where(f); else try { w = where(f); } catch { /* the repo's own store */ }
  } catch (e) { return fail(err, e.message, GRAPH_USAGE); }
  const repo = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd()), na = why => { if (f.json) out(JSON.stringify({ ok: false, why })); else err(`n/a: ${why}`); return 3; };
  if (verb === 'status') { const s = graphStatus({ state: w.state, repo }); if (s.ok === false) return na(s.why); out(f.json ? JSON.stringify(s) : statusLines(s)); return 0; }
  if (['symbols', 'hash', 'refs', 'callers'].includes(verb)) {   // through norn-code query: no file-level Graph needed
    const o = { state: w.state, repo, at: f.at || 'HEAD', worktree: Boolean(f.worktree) };
    const r = verb === 'symbols' ? symbols({ ...o, ...(f._.length > 1 ? { files: f._ } : { file: f._[0] }) }) : verb === 'hash' ? defsByHash({ ...o, hashes: f._ }) : verb === 'refs' ? references({ ...o, name: f._[0] }) : callers({ ...o, symbol: f._[0], depth: f.depth === undefined ? 1 : Number(f.depth) });
    if (r.ok === false) return na(r.why);
    if (f.json) { out(JSON.stringify(r)); return 0; }
    out(stampLine(r.stamp));
    const def = d => `${d.kind.padEnd(8)} ${d.qual}  ${d.file}:${d.line}..${d.end_line}${d.exported ? '  exported' : ''}`;
    const defLines = ds => { if (!ds.length) out('  none'); for (const d of ds) out(`  ${def(d)}`); };
    if (verb === 'symbols' && r.files) { for (const [file, x] of Object.entries(r.files)) { out(x.ok === false ? `${file}  n/a: ${x.why}` : file); if (x.defs) defLines(x.defs); } return 0; }
    if (verb === 'hash') { for (const [h, ds] of Object.entries(r.defs)) { out(h); defLines(ds); } if (r.truncated) out(`+${r.truncated} more`); return 0; }
    if (verb === 'symbols') { if (!r.defs.length) out('no definitions'); for (const d of r.defs.slice(0, LIMITS.rows)) out(def(d)); if (r.defs.length > LIMITS.rows) out(`+${r.defs.length - LIMITS.rows} more`); return 0; }
    if (verb === 'callers') { out(`callers of ${def(r.symbol)}`); if (!r.rows.length) out('none'); for (const x of r.rows) out(callerLine(x)); if (r.truncated) out(`+${r.truncated} more`); return 0; }
    for (const d of r.defs) out(`def ${def(d)}`);
    for (const x of r.rows) out(`${x.file}:${x.line}:${x.col}${x.def_ids ? `  -> ${x.def_ids.join(', ')} (${x.how})` : ''}`);
    if (r.truncated) out(`+${r.truncated} more`);
    return 0;
  }
  const t0 = Date.now(), g = graphAt({ state: w.state, repo, at: f.at || 'HEAD', worktree: Boolean(f.worktree), noIndex: Boolean(f['no-index']) });
  if (!g.ok) return na(g.why);
  const kinds = f.kinds ? { kinds: f.kinds.split(',') } : {}, depth = f.depth === undefined ? 1 : Number(f.depth);
  const r = verb === 'index' ? { stamp: g.stamp, files: g.files.size, edges: g.edges.length, unresolved: g.unresolved.length, parsed: g.indexed?.parsed ?? 0, reused: g.indexed?.reused ?? null, ms: g.indexed?.ms ?? Date.now() - t0 }
    : verb === 'deps' ? dependencies(g, f._[0], { depth, ...kinds })
      : verb === 'dependents' ? dependents(g, f._[0], { depth, ...kinds })
        : verb === 'cycles' ? cycles(g, { within: f.within ?? null, ...kinds })
          : reach(g, f._, { reverse: !f.forward, to: f.to ?? null });
  if (r.ok === false) return na(r.why);
  if (f.json) { out(JSON.stringify(r)); return 0; }
  out(stampLine(r.stamp));
  if (verb === 'index') out(`${r.files} files, ${r.edges} edges, ${r.unresolved} unresolved; ${g.indexed ? `parsed ${r.parsed}, reused ${r.reused} in ${r.ms} ms` : 'already indexed'}`);
  else if (verb === 'cycles') { if (!r.cycles.length) out('no cycles'); for (const c of r.cycles) out(c.join(' -> ')); }
  else if (verb === 'reach') { if (!r.rows.length) out('nothing'); for (const x of r.rows) out(`${String(x.depth).padStart(3)}  ${x.file}  (${x.path.join(f.forward ? ' -> ' : ' <- ')})`); }
  else { if (!r.rows.length) out('none'); for (const x of r.rows) out(`${String(x.depth).padStart(3)}  ${x.file}  ${x.via.kind}/${x.via.how} ${x.via.from}:${x.via.line}`); }
  if (r.truncated) out(`+${r.truncated} more`);
  return 0;
}

/** the tick's hook: `norn code history` detached when HEAD is not the index's sha, or the index is of another counter or code graph (tokens_v, graph_v; not while one started in the last 10 min; the mark is
 *  the start time; history redraws the map too), and `norn code links` when main or the records moved -> the tick-log words | null */
export function tickCode(p, state, { metaCmd, spawnFn, now = Date.now() } = {}) {
  if (!p?.file || !p.root) return null;
  let head;
  try { head = execFileSync('git', ['-C', projectHome(p), 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8', windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; /* no git repo, or git gave no answer in a minute: nothing to index */ }
  const said = [tickHistory(p, state, { metaCmd, spawnFn, now, head }), tickLinks(p, state, { metaCmd, spawnFn, now }), tickUse(p, state, { metaCmd, spawnFn, now }), tickRust(p, state, { metaCmd, spawnFn, now }), tickTime(p, state, { metaCmd, spawnFn, now }), tickRank(p, state, { metaCmd, spawnFn, now }), tickSummary(p, state, { metaCmd, spawnFn, now, head })].filter(Boolean);
  return said.length ? said.join('; ') : null;
}
function tickHistory(p, state, { metaCmd, spawnFn, now, head }) {
  const ix = readJsonS(indexOf(state));
  if (head === ix?.sha && ix?.tokens_v === TOKENS_V && ix.graph_v === CODE_STORE_SCHEMA) return null;   // a new counter or code graph, or an index from before either was named, re-counts as a new commit does
  const mark = path.join(state, 'code', 'history.started');
  try { if (now - Number(fs.readFileSync(mark, 'utf8')) < START_GAP_MS) return null; } catch { /* never started: start it now */ }
  fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, String(now));
  const args = [metaCmd, 'code', 'history', '--project', p.file, '--state', state];
  let r = spawnFn ? spawnFn(process.execPath, args) : null;
  if (!r) { const c = spawn(process.execPath, args, { cwd: p.root, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
  return `code history: started pid ${r?.pid ?? '?'}`;
}

/** RM-a-92: `norn code use fold` detached when a slot of the use spool can be folded (codeusestore.mjs foldable); code-heat S2: `norn code
 *  time fold` when one of the time spool can (codetimestore.mjs timeFoldable). Neither while one started in the last 15 minutes (the
 *  mark <state>/code/<use|time>.started is the start time) -> the tick-log words | null */
export const tickUse = (p, state, o = {}) => tickFold('use', foldable, p, state, o);
export const tickTime = (p, state, o = {}) => tickFold('time', timeFoldable, p, state, o);
function tickFold(store, can, p, state, o) { return can(state, o.now ?? Date.now()) ? startGapped(store, ['fold'], p, state, o) : null; }
/** RM-a-95 S5: `norn code use rust export <part>` detached per Rust part whose profiles wait (codeuse.mjs rustUse writes them): one named
 *  by a cov variant the store holds (what the export takes; an orphan it would only name again), not while one started in the last 15
 *  minutes (the mark <state>/code/rust-<part>.started), so at most once a fold -> the tick-log words | null */
export function tickRust(p, state, o = {}) {
  const waits = part => { try { return fs.readdirSync(rustDir(state, part)).some(n => { const sha = RUST_PROFILE_NAME.exec(n)?.[1]; return sha && fs.existsSync(covOf(part, { source: sha, ...o.rust })); }); } catch { return false; /* no folder: no counted process of the part yet */ } };
  return Object.keys(RUST_PARTS).filter(waits).map(part => startGapped('use', ['rust', 'export', part], p, state, { ...o, mark: `rust-${part}`, words: `code use rust export ${part}` })).filter(Boolean).join('; ') || null;
}
/** code-heat S6: `norn code rank --write` detached when rank.json is older than index.json, the use store's meta.json or the time store's
 *  (a missing store counts as never written; no index: nothing to rank), not while one started in the last 15 minutes -> the tick-log words | null */
export function tickRank(p, state, o = {}) {
  const mt = f => { try { return fs.statSync(f).mtimeMs; } catch { return null; /* no such file: never written (no index: nothing to rank; no rank: due) */ } }, ix = mt(indexOf(state)), have = mt(path.join(state, 'code', RANK_FILE));
  if (ix === null) return null;
  const newest = Math.max(ix, mt(path.join(useDir(state), 'meta.json')) ?? 0, mt(path.join(timeDir(state), 'meta.json')) ?? 0);
  return have === null || have < newest ? startGapped('rank', ['--write'], p, state, o) : null;
}
/** code-heat S11 (PLAN-code-heat 4.4): with policy.code.summary 'on' (default off), `norn code summary write <area>` detached for ONE area
 *  (codesummary.mjs nextArea: the largest missing one, else the oldest stale text at least every_days old; never a pinned one), not while one
 *  started in the last 15 minutes; and `norn code summary` (no model: it stores every area's input hash) when the stored inputs are of
 *  another commit than HEAD, under its own mark -> the tick-log words | null. head: HEAD's short sha (tickCode's) */
export function tickSummary(p, state, o = {}) {
  if (withDefaults({ policy: p?.policy || {} }).policy.code.summary !== 'on') return null;
  const ins = readJsonS(inputsFile(state)), said = [];
  if (!ins || (o.head && !String(ins.commit ?? '').startsWith(o.head))) said.push(startGapped('summary', ['--json'], p, state, { ...o, mark: 'summary-inputs', words: 'code summary inputs' }));
  const a = ins && nextArea({ inputs: ins, store: readJsonS(summaryFile(state)), tried: readJsonS(triedFile(state)), now: o.now ?? Date.now() });
  if (a) said.push(startGapped('summary', ['write', a], p, state, { ...o, words: `code summary write ${a}` }));
  return said.filter(Boolean).join('; ') || null;
}
/** `norn code <verb> <args>` detached unless one started in the last 15 minutes (the mark <state>/code/<mark: the verb>.started is the start time) */
function startGapped(verb, rest, p, state, { metaCmd, spawnFn, now = Date.now(), mark: name = verb, words = `code ${verb}${rest[0] === 'fold' ? ' fold' : ''}` }) {
  const mark = path.join(state, 'code', `${name}.started`);
  try { if (now - Number(fs.readFileSync(mark, 'utf8')) < USE_FOLD_GAP_MS) return null; } catch { /* never started: start it now */ }
  fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, String(now));
  const args = [metaCmd, 'code', verb, ...rest, '--project', p.file, '--state', state];
  let r = spawnFn ? spawnFn(process.execPath, args) : null;
  if (!r) { const c = spawn(process.execPath, args, { cwd: p.root, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
  return `${words}: started pid ${r?.pid ?? '?'}`;
}

// RM-a-58: `norn code links` detached when main or the records moved past the stored index (not while one started in the last 10 min;
// never in a project with no in-force decision or active directive: nothing to link)
function tickLinks(p, state, { metaCmd, spawnFn, now }) {
  const lf = linksFresh({ state, repo: projectHome(p), main: deliverableConfig(p).main });
  if (lf.fresh || !lf.governing || !lf.head) return null;
  const mark = path.join(state, 'code', 'links.started');
  try { if (now - Number(fs.readFileSync(mark, 'utf8')) < START_GAP_MS) return null; } catch { /* never started: start it now */ }
  fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, String(now));
  const args = [metaCmd, 'code', 'links', '--project', p.file, '--state', state];
  let r = spawnFn ? spawnFn(process.execPath, args) : null;
  if (!r) { const c = spawn(process.execPath, args, { cwd: p.root, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
  return `code links: started pid ${r?.pid ?? '?'}`;
}

// ---- the Code tab's parts ----
const rowOf = (x, sg) => { const g = x.growth, d = g.at(-1) - g[0];   // sg: the file's signals (none stored for this index: null)
  return { file: x.file, lines: x.lines, tokens: x.tokens ?? null, test_tokens: x.test_tokens ?? null, per_line: x.tokens != null && x.lines ? Math.round(10 * x.tokens / x.lines) / 10 : null, lang: x.lang, growth: g, delta: d, pct: g[0] ? Math.round(100 * d / g[0]) : null, churn_90d: x.churn_90d, rel_churn: x.rel_churn, commits_90d: x.commits_90d, fan_in: x.fan_in, fan_in_why: x.fan_in_why ?? null, importance: x.importance,
    fix_first: sg?.fix_first ?? null, fixes_365d: sg?.fixes?.n_365d ?? null }; };
const SORT = { importance: (a, b) => b.importance - a.importance || b.churn_90d - a.churn_90d, fix_first: (a, b) => (b.fix_first ?? -1) - (a.fix_first ?? -1) || b.importance - a.importance, lines: (a, b) => b.lines - a.lines, tokens: (a, b) => (b.tokens ?? -1) - (a.tokens ?? -1), growth: (a, b) => b.delta - a.delta,
  churn: (a, b) => b.churn_90d - a.churn_90d, fan_in: (a, b) => (b.fan_in ?? -1) - (a.fan_in ?? -1), file: () => 0 };
const sorted = (rows, k) => [...rows].sort((a, b) => SORT[k](a, b) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
/** the folders a filter offers: every directory one or two levels deep, with its file count -> [[folder, n]] by name */
function foldersOf(files) {
  const m = new Map();
  for (const { file } of files) { const p = file.split('/').slice(0, -1); for (let k = 1; k <= Math.min(2, p.length); k++) { const d = p.slice(0, k).join('/'); m.set(d, (m.get(d) ?? 0) + 1); } }
  return [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
/** a file's tokens as the Read tool hands it to an agent (tokens.mjs readTokens), from its blob at the index's sha: read when the drawer asks,
 *  as the card reads lines -> a promise of the count | null (no repo, or git cannot show it). dash-speed S6: an async `git show` (the sync
 *  one held the dashboard's loop for the whole child), kept per (repo, sha, file): a blob at a sha never changes. The last TOK_KEEP asks */
const tokAt = new Map(), TOK_KEEP = 200;
function readTokensAt(p, sha, file) {
  if (!p.root) return Promise.resolve(null);
  const repo = projectHome(p), k = `${repo}\0${sha}\0${file}`;
  if (!tokAt.has(k)) {
    tokAt.set(k, new Promise(ok => execFile('git', ['-C', repo, 'show', `${sha}:./${file}`], { encoding: 'buffer', maxBuffer: 1 << 28, windowsHide: true, timeout: 60000 }, (e, out) => ok(e ? null : readTokens(out)))));   // gone from git: no number
    if (tokAt.size > TOK_KEEP) tokAt.delete(tokAt.keys().next().value);
  }
  return tokAt.get(k);
}
/** p: { name, state, root, file (its project.json: the implementer's hand-off line) }; url: the request's URL (part, limit, sort, folder, file) -> the summary | a part ({ list: null } etc. while no index) */
export async function codeAt(p, url) {
  const ix = await fs.promises.readFile(indexOf(p.state), 'utf8').then(JSON.parse, () => null), q = k => url.searchParams.get(k), part = q('part');
  if (part === null) {
    if (!ix) return { project: p.name, index: null, total: null, commands: { history: 'norn code history' } };
    const top = sorted(ix.files.map(rowOf), 'importance')[0], s = sizeOf(ix.files, Boolean(ix.tokens_v));
    return { project: p.name, index: { at: ix.at, sha: ix.sha }, total: { files: s.files, lines: s.lines, tokens: s.tokens, test_tokens: s.test_tokens, w1m: s.w1m, w200k: s.w200k, net_30d: ix.net_30d, hotspot: top?.file ?? null },
      commands: { history: 'norn code history' } };
  }
  if (part === 'map') {   // RM-a-66: the import-graph map's line (codemapgraph.mjs); code-heat S11: the areas' summary cards (codesummary.mjs readAreas) and the switch
    const sw = withDefaults({ policy: p.policy || {} }).policy.code.summary;
    try { return { map: graphMapAt(p.state), areas: await readAreas(p.state), summary_switch: sw }; } catch (e) { return { map: graphMapAt(p.state), areas: null, areas_error: e.message, summary_switch: sw }; }   // a broken summaries.json: said on the page, the map still shows
  }
  let sig = part === 'files' || part === 'file' ? await readSignalsA(p.state) : null;
  if (sig?.sha !== ix?.sha) sig = null;   // signals of another commit say nothing about this index
  const rows = ix ? ix.files.map(x => rowOf(x, sig?.files[x.file])) : null;
  if (part === 'files') {
    if (!rows) return { list: null };
    const sort = CODE_SORTS.includes(q('sort')) ? q('sort') : 'importance', folder = String(q('folder') ?? '').replace(/\/+$/, ''), lim = Number(q('limit'));
    const hit = sorted(rows.filter(r => !folder || r.file.startsWith(`${folder}/`)), sort), shown = hit.slice(0, Number.isInteger(lim) && lim > 0 ? lim : CODE_CAP);
    return { list: { sort, folder, folders: foldersOf(ix.files), limit: shown.length, matched: hit.length, shown: shown.length, size: sizeOf(hit, Boolean(ix.tokens_v)), rows: shown, fixes: sig ? sig.fixes : null,
      checks: ['fix_first', 'importance'].map(k => ({ rank: k, status: sig?.check?.status === 'measured' ? sig.check[k].status : sig?.check?.status ?? null, line: checkLine(sig?.check ?? null, k) })) } };
  }
  if (part === 'growth') {
    if (!ix?.gone) return { days: null };   // no index yet, or one that left the deleted files out of the past weeks: the tick writes it again
    const by = new Map(Object.entries(ix.gone));
    for (const x of ix.files) { const a = areaOf(x.file), s = by.get(a) ?? ix.weeks.map(() => 0); x.growth.forEach((n, i) => { s[i] += n; }); by.set(a, s); }
    const areas = [...by].sort((a, b) => b[1].at(-1) - a[1].at(-1) || (a[0] < b[0] ? -1 : 1)).map(([a, s]) => ({ key: a, label: a, points: s.map((y, i) => ({ x: ix.weeks[i], y })) }));
    const sizes = areas.map(a => ({ area: a.key, ...sizeOf(ix.files.filter(x => areaOf(x.file) === a.key), Boolean(ix.tokens_v)) })).filter(s => s.files);   // the chart's areas that still hold a file, in its order
    return { days: ix.weeks, areas, sizes, fastest: sorted(rows.filter(r => r.delta > 0), 'growth').slice(0, 10) };
  }
  if (part === 'heat') {   // code-heat S3/S7: where the time goes (timeTop; null = no store yet), the stored rank (its rows with a reading; null = none written), the sessions
    const [t, R] = await Promise.all([timeTop({ state: p.state }), readRank(p.state)]), time = t.ok ? { window: t.window, kinds: t.kinds, fns: t.fns, as_of: t.as_of } : null;
    const heat = { time, rank: R && { commit: R.commit, as_of: R.as_of, measured: R.measured, rows: R.rows.filter(x => x.readings.length) }, sessions: sessionsAt(p.state) };
    if (!rows) return { size: [], growth: [], churn: [], ...heat };
    const pts = k => rows.map(r => ({ id: r.file, label: r.file, value: r[k] }));
    return { size: pts('lines'), growth: pts('delta'), churn: pts('churn_90d'), ...heat };
  }
  if (part === 'file') {
    const x = ix?.files.find(f => f.file === q('file')), time = q('file') ? await timeFile({ state: p.state, repo: p.root ? projectHome(p) : null, file: q('file') }) : null;   // the drawer's Time block
    const sg = x && sig?.files[x.file], read = x && ix.tokens_v ? await readTokensAt(p, ix.sha, x.file) : null, handoff = 1000 * ctxLimits(p.policy, 'implementer').handoff_k;   // the loaded project's policy (re-read on a project.json change): no read here
    const meaning = x && p.root ? await meaningOf({ state: p.state, repo: projectHome(p), file: x.file, sha: ix.sha }) : null;   // the drawer's "What it is for"
    return { file: x ? { ...rowOf(x, sg), read_tokens: read, handoff, read_pct: read === null ? null : Math.round(100 * read / handoff), born: x.born, bytes: x.bytes, last: x.last, days: ix.weeks, signals: sig ? sig.sha : null, partners: sg ? sg.partners : null, fixes: sg?.fixes ?? null,
      fixes_na: sig && sig.fixes.status !== 'measured' ? sig.fixes.reason : null } : null, time, meaning };
  }
  throw new Error(`unknown code part ${part}`);
}
