// `norn tests` - history | check | for | index | run | ci-sync. Code only, no model. Writes <state>/tests/ only: git-history.json (tests vs code per day
//   over git: `history`, which the tick starts once a day), advisories.json (`check`: the merge-time copy-paste advisory of the changed
//   test files) and cases.json + impact.json + times.json (`index`, testindex.mjs: the tick starts it when impact.json is not at HEAD).
//   `for` answers from impact.json. testsView + testsPart read them (and the machine's per-case log) for the dash's Tests tab.
// `run`: a run's node tests, through the machine's result cache (testcache.mjs) under policy.tests (testpolicy.mjs).
// `ci-sync` (ciwatch.mjs ciJunit): the junit artifact of the project's CI runs into the machine's case log, marked ci; the tick starts it.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './atomic.mjs';
import { readJsonS } from './fsnap.mjs';
import { fail } from './clierr.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { advisory, crossings, placeOf, placeText } from './advisory.mjs';
import { subdirOf, inDir, projectHome } from './monorepo.mjs';
import { suiteKind, testsFor, classify, pythonOf, IMPACT_FILE, TIMES_FILE, NO_TEST } from './testtimes.mjs';
import { repoIndex, runCached, cacheDir, cacheDirOf, cacheLog, caseLog, casesFile, prune, recordedReads, redLines, endLogs } from './testcache.mjs';
import { buildIndex, writeIndex, median, isCode, CASES_FILE } from './testindex.mjs';
import { graphIndex, testGroups, groupLine, pickGraph, IMPACT_LIMITS, PYTEST_FILE, RUNNERS } from './testimpact.mjs';
import { builtGraphAt } from './codegraph.mjs';
import { CODE_STORE_SCHEMA } from './rustbin.mjs';
import { testsPolicy, pickInRepo, policyWords, BROWSER_SKIP_ENV } from './testpolicy.mjs';
import { isBrowserTest } from './cisuite.mjs';
import { ciJunit, junitMemoFile, CI_TTL_MS, JUNIT_ARTIFACT } from './ciwatch.mjs';

export const TESTS_USAGE = 'usage: norn tests history [--points N] | check --base REF | for FILE... | index | run [FILE...] [--changed [--base REF]] [--page FILE [--base REF]] [-- node flags] | ci-sync    '
  + '[--project P | --state D] [--repo DIR] [--json]   (check = the merge-time copy-paste advisory of the changed test files (node:test or pytest), exit 0; for = the test files that cover each FILE, from impact.json; '
  + 'index = cases.json, impact.json and times.json: every test case, what each test file reaches, the median time per file; '
  + 'run = node:test files (any FILE that imports node:test, in any repo) through the machine\'s result cache under policy.tests, --changed adds the files policy.tests.mode picks for the change, --page runs a browser test file the branch changed with its browser rows on (in a run under policy.tests.browser = ci: one file, once per run); exit 1 = a red; '
  + 'ci-sync = the junit of the project\'s completed CI runs (main and pull requests; the workflow\'s norn-junit artifact, docs/TESTING.md) into the machine\'s case log, 3 runs per call; exit 1 = gh failed)';
const FLAGS = { history: ['points'], check: ['base'], for: [], index: [], run: ['changed!', 'page!', 'base'], 'ci-sync': [] };
const POSITIONAL = new Set(['for', 'run']);   // for: the files to look up; run: the test files
const fwd = s => s.split('\\').join('/');
const TEST_GLOB = /^tests\/[^/]+\.test\.mjs$/;
const NODE_TEST = /['"]node:test['"]/;   // `run`: a named file is a node:test file when it imports node:test
// check reads a node:test or a pytest suite: any other folder is told so, rather than "no test file changed" on every merge
const NO_SUITE = repo => `this project's folder holds neither a node:test suite (tests/*.test.mjs) nor a pytest suite (tests/test_*.py) (${repo}) - nothing checked`;

function parse(verb, argv) {
  const spec = [...FLAGS[verb], 'project', 'state', 'repo', 'json!'], f = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const s = spec.find(x => '--' + x.replace(/!$/, '') === argv[i]);
    if (!s && POSITIONAL.has(verb) && !argv[i].startsWith('--')) { f._.push(argv[i]); continue; }
    if (!s) throw new Error(`unexpected ${argv[i]}`);
    if (s.endsWith('!')) f[s.slice(0, -1)] = true;
    else { if (i + 1 >= argv.length) throw new Error(`${argv[i]} needs a value`); f[s] = argv[++i]; }
  }
  return f;
}
const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const readJson = readJsonS;   // META-DASH-ASYNC R1: snapshot-aware (lib/fsnap.mjs)
const writeJson = (f, v) => atomicWrite(f, JSON.stringify(v), { dir: true });
// check, per suite kind: the changed test files vs base, the corpus they are judged against (minus the changed: texts) and the tokenizer's lang.
// --relative: from a monorepo project's folder the names are relative to it (as tests/x.test.mjs), never the repo's top
const diffNames = (repo, base, ...only) => git(repo, ['diff', '--name-only', '--relative', '--diff-filter=AMD', base, ...only]).split('\n').map(fwd);
const PYTEST_ANY = f => PYTEST_FILE.test(f) || /(^|\/)conftest\.py$/.test(f);   // conftest.py too: fixtures copied between conftests are the usual clone
const SUITES = {
  'node:test': { lang: 'js', changed: (repo, base) => diffNames(repo, base, '--', 'tests').filter(f => TEST_GLOB.test(f)),
    corpus: (repo, texts) => fs.readdirSync(path.join(repo, 'tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`).filter(x => !texts[x]) },
  // pytest: test_*.py / *_test.py anywhere under the project folder, not only tests/
  pytest: { lang: 'python', changed: (repo, base) => diffNames(repo, base).filter(PYTEST_ANY),
    corpus: (repo, texts) => git(repo, ['ls-files']).split('\n').map(fwd).filter(x => PYTEST_ANY(x) && !texts[x]) },
};

// ---------- history: tests vs code over git (the Tests tab's charts) ----------
// one test case per match: node:test / mocha / jest test( it(, pytest def test_, Rust #[test], Go func TestX(
const TEST_CASE = String.raw`^\s*((test|it)(\.(only|skip|todo))?\s*\(|(async\s+)?def\s+test_|#\[(\w+::)?test\]|func\s+Test\w*\()`;
const grepCounts = (repo, sha, pattern) => {
  let out = '';
  try { out = git(repo, ['grep', '-I', '-c', '-E', pattern, sha]); } catch (e) { if (e.status !== 1) throw e; }   // 1 = no match
  return out.split('\n').filter(Boolean).map(l => { const m = l.slice(sha.length + 1).match(/^(.*):(\d+)$/); return m ? [m[1], Number(m[2])] : null; }).filter(Boolean);
};
/** the numbers of one commit: { tests (cases), test_lines, code_lines, test_files (the files that hold a case: a helper under tests/ is none) } */
function countAt(repo, sha) {
  const r = { tests: 0, test_lines: 0, code_lines: 0, test_files: 0 };
  for (const [p, n] of grepCounts(repo, sha, '')) { const k = classify(p); if (k === 'test') r.test_lines += n; else if (k === 'code') r.code_lines += n; }
  for (const [p, n] of grepCounts(repo, sha, TEST_CASE)) if (classify(p) === 'test') { r.tests += n; r.test_files++; }
  return r;
}
/** tests vs code over the first-parent history of ref: one point per day, the last `points` days that have commits -> [{ day, sha, ... }] */
export function gitHistory(repo, { ref = 'HEAD', points = 24 } = {}) {
  const days = new Map();
  for (const l of git(repo, ['log', '--first-parent', '--format=%H %cI', ref]).split('\n').filter(Boolean)) {
    const [sha, iso] = l.split(' '), day = iso.slice(0, 10);
    if (!days.has(day)) days.set(day, sha);   // newest first: the day's last commit
  }
  const all = [...days.entries()].reverse(), step = Math.max(1, Math.ceil(all.length / points));
  const pick = all.filter((_, i) => (all.length - 1 - i) % step === 0).slice(-points);
  return pick.map(([day, sha]) => ({ day, sha: sha.slice(0, 12), ...countAt(repo, sha) }));
}

// ---------- check: copy-paste (jscpd-style, built-ins only), token windows that also occur elsewhere ----------
const TOKEN = /[A-Za-z_$][\w$]*|\d+(\.\d+)?|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|\S/g;
const blank = s => s.replace(/[^\n]/g, ' ');   // a comment's characters as spaces: the tokens' offsets and lines stay
const PY_COMMENT = /('''[\s\S]*?'''|"""[\s\S]*?"""|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|#[^\n]*/g;   // a string is matched first, so its `#` stays
/** src with its comments blanked: 'js' `/* *\/` and `//`; 'python' `#` outside strings (its `//` is floor division) */
const uncomment = (src, lang) => (lang === 'python' ? String(src).replace(PY_COMMENT, (m, str) => str ?? blank(m))
  : String(src).replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p) => p + blank(m.slice(p.length))));
/** tokens of source without comments; literals stay as written (jscpd's default "strict" mode compares them) */
const tokens = (src, lang) => uncomment(src, lang).match(TOKEN) ?? [];
/**
 * the share of `src`'s tokens inside a window of `min` tokens (jscpd's default min-tokens 50) that occurs twice - in src itself
 * or in one of `others` (texts). -> { pct, tokens, dup_tokens, clones: [{ line, with }] (the first line of each cloned run) }
 */
export function copyPaste(src, others = [], { min = 50, lang = 'js' } = {}) {
  const t = tokens(src, lang), seen = new Map();
  const key = (a, i) => a.slice(i, i + min).join('\u0001');
  others.forEach((o, k) => { const a = tokens(o.text, lang); for (let i = 0; i + min <= a.length; i++) if (!seen.has(key(a, i))) seen.set(key(a, i), o.name ?? `other ${k}`); });
  const own = new Map(), dup = new Uint8Array(t.length), hits = [];
  for (let i = 0; i + min <= t.length; i++) {
    const k = key(t, i), w = seen.get(k) ?? (own.has(k) && i - own.get(k) >= min ? 'itself' : null);
    if (!own.has(k)) own.set(k, i);
    if (w) { if (!dup[i]) hits.push({ i, with: w }); for (let j = i; j < i + min; j++) dup[j] = 1; }
  }
  const n = dup.reduce((a, b) => a + b, 0);
  // token index -> line: count newlines before each hit's first token
  const pos = [], re = new RegExp(TOKEN.source, 'g'), body = uncomment(src, lang);
  let m; while ((m = re.exec(body))) pos.push(m.index);
  const lineOf = i => body.slice(0, pos[i] ?? 0).split('\n').length;
  const clones = hits.filter((h, k) => k === 0 || h.i > hits[k - 1].i + 1).map(h => ({ line: lineOf(h.i), with: h.with }));
  return { pct: t.length ? Math.round(1000 * n / t.length) / 10 : 0, tokens: t.length, dup_tokens: n, clones };
}
const COPY_PCT = 25;
/** texts: { file: source } of the changed test files, corpus: [{ name, text }] of the others -> a tests-copy-paste advisory per file over COPY_PCT */
const mergeCheck = (texts, corpus, lang) => Object.entries(texts).flatMap(([file, text]) => {
  const c = copyPaste(text, corpus.filter(o => o.name !== file), { lang });
  return c.pct > COPY_PCT ? [advisory({ phase: 'TESTS', check: 'copy-paste', key: 'tests-copy-paste', severity: 'low', surface: 'test file',
    // the file as a whole first (its id hashes the file alone), then each clone line, then each file it copies
    places: [placeOf(file), ...c.clones.slice(0, 10).map(x => placeOf(file, x.line, null, 'clone')), ...[...new Set(c.clones.map(x => x.with))].filter(w => w !== 'itself').map(w => placeOf(w, null, null, 'copied'))],
    why: `${c.pct}% of its tokens are in a 50-token run that is repeated (limit ${COPY_PCT}%)`, source: 'owner DIR-19 + DIR-47 (lean tests); jscpd min-tokens 50',
    fix: { tier: 'card', action: 'fold the copies into one helper or a table of cases', kind: 'drafts' } })] : [];
});

/** o: { env, out, err, where(flags) -> { project, state }, build (codegraph.mjs builtGraphAt) } */
export function testsCmd(argv, { out = console.log, err = console.error, where, env = process.env, build } = {}) {
  const verb = argv[0], dd = verb === 'run' ? argv.indexOf('--') : -1, rest = dd >= 0 ? argv.slice(dd + 1) : [];   // run: `--` passes node flags on
  let f;
  try { if (!FLAGS[verb]) throw new Error(verb ? `unknown verb ${verb}` : 'missing verb'); f = parse(verb, (dd >= 0 ? argv.slice(0, dd) : argv).slice(1)); }
  catch (e) { return fail(err, e.message, TESTS_USAGE); }
  let w;
  try { w = where(f); } catch (e) { err('error: ' + e.message); return 2; }
  if (verb === 'ci-sync') {   // GitHub through gh only: no repo checkout, no suite
    const p = w.project;
    if (!p?.ci?.repo) { err('error: tests ci-sync: the project has no `ci: {repo}` in project.json - no CI to read'); return 2; }
    const r = ciJunit({ subdir: subdirOf(p), name: p.name, ...p.ci, state: w.state, cacheDir: cacheDirOf(w.state) });
    endLogs({ warn: err });   // a CI run's rows a held cases.jsonl kept: their last try (the memory marks the run read)
    const line = `tests ci-sync: ${p.ci.repo} ${r.workflow ?? '?'}: ${r.read.length} run(s) read (${r.read.reduce((n, x) => n + x.rows, 0)} case rows), ${r.none.length} without a ${JUNIT_ARTIFACT} artifact, ${r.waiting} waiting${r.error ? `; ${r.error}` : ''}`;
    (f.json ? [JSON.stringify(r, null, 1)] : [line]).forEach(l => out(l));
    return r.error ? 1 : 0;
  }
  const dir = path.join(w.state, 'tests');
  // gap #7: a monorepo project (project.subdir) reads its own folder: its tests/, its history. An explicit --repo is another checkout of the whole
  // repo (a MERGE brief's check names its merge worktree), so its folder in there; only `run` reads one as it stands: it tests files of any repo
  // `run` tests the checkout it is called in (a worker's worktree, not the project's main checkout); the other verbs the project's
  const top = fwd(git(f.repo || (verb === 'run' ? process.cwd() : w.project?.root) || process.cwd(), ['rev-parse', '--show-toplevel']));
  const repo = subdirOf(w.project) && !(f.repo && verb === 'run') ? fwd(inDir(top, subdirOf(w.project))) : top;
  const sha = () => git(top, ['rev-parse', '--short=12', 'HEAD']);
  const print = (v, text) => (f.json ? out(JSON.stringify(v, null, 1)) : text.forEach(l => out(l)));

  const kind = suiteKind(repo);
  if (verb === 'run') {
    // named files run in any repo (the scope hook sends every `node --test FILE` here); only --changed depends on the suite kind
    const notNode = f._.map(fwd).filter(x => fs.existsSync(path.join(repo, x)) && !NODE_TEST.test(fs.readFileSync(path.join(repo, x), 'utf8')));
    if (notNode.length) { err(`error: tests run: runs node:test files only; no node:test import in ${notNode.join(' ')} - run it with its own runner`); return 2; }
    if (kind === 'node:test' || !f.changed) return testsRun(f, { repo, state: w.state, project: w.project, rest, out, err, env, print });
    if (!f._.length) return graphChanged(f, { repo, state: w.state, project: w.project, err, print });
    err(`error: tests run: --changed with named files needs a node:test suite (tests/*.test.mjs); this project's suite is ${kind ?? 'neither node:test nor pytest'} - run the named files and --changed apart`); return 2;
  }
  if (verb === 'for') {
    if (!f._.length) { err('error: tests for needs one or more files (paths relative to the project folder)'); return 2; }
    const im = readJson(path.join(dir, IMPACT_FILE));
    if (!im) { err(`error: no impact map (${fwd(path.join(dir, IMPACT_FILE))} does not exist)`); return 2; }
    // NORN-IMPACT-READS: a row's recorded read edges carry their basis (the stored pass's key and age) - why the test was picked
    const a = testsFor(im, f._), py = pythonOf(w.project), groups = testGroups(im, a.tests, { python: py.python }), rows = a.rows.map(r => ({ ...r, recorded: im.recorded?.[r.file] ?? {} }));
    const age = at => { const h = (Date.now() - Date.parse(at)) / 3600e3; return h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h)} h`; };
    const recLine = r => (Object.keys(r.recorded).length ? [`  recorded reads: ${Object.entries(r.recorded).map(([t, x]) => `${t} (pass ${x.key.slice(0, 12)}, ${age(x.at)} old)`).join(', ')}`] : []);
    const basis = rows.some(r => Object.keys(r.recorded).length) ? 'inferred + recorded' : 'inferred';
    print({ ...a, rows, groups, python: py, basis, at: im.at, sha: im.sha, graph: im.graph ?? null }, [...rows.flatMap(r => [`${r.file}: ${r.tests.length ? r.tests.join(' ') : r.known ? `${NO_TEST} it (one that starts it as a program can be missed)` : 'not in the impact map\'s coverage'}`, ...recLine(r)]),
      ...groups.map(groupLine), ...pyLine(groups, py), `${a.tests.length} test file(s) to run, ${basis} (the impact map at ${im.sha ?? '?'}, ${im.at}${im.graph?.na ? `; the code graph n/a: ${im.graph.na}` : ''})`]);
    return 0;
  }
  if (verb === 'index') {
    const tests = kind === 'node:test' ? fs.readdirSync(path.join(repo, 'tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`) : [];
    const code = tests.length ? git(repo, ['ls-files']).split('\n').map(fwd).filter(x => classify(x) === 'code') : [], graph = graphPart(repo, { state: w.state, err, build });
    if (!tests.length && !graph) { err(`error: tests index: no test suite in ${repo}: no node:test files (tests/*.test.mjs), no pytest file and no .rs file`); return 2; }
    if (!tests.length && graph.na) { err(`error: tests index: no node:test suite (tests/*.test.mjs) in ${repo}, and the pytest / cargo index needs the code graph: n/a: ${graph.na}`); return 3; }
    const idx = buildIndex({ ix: repoIndex(repo), tests, code, log: cacheLog(cacheDirOf(w.state)), sha: sha(), graph, recorded: recordedReads(cacheDirOf(w.state), tests) });
    writeIndex(dir, idx);
    const n = Object.keys(idx.cases.files).length, by = RUNNERS.map(r => [r, idx.cases.cases.filter(c => c.runner === r)]).filter(([, cs]) => cs.length).map(([r, cs]) => `${cs.length} ${r}`).join(', ');
    print({ cases: idx.cases.cases.length, files: n, covered: coveredOf(idx.impact), uncovered: idx.impact.uncovered.length, timed: idx.times.files.length, sha: idx.cases.sha, suite: idx.impact.suite, graph: idx.impact.graph ?? null },
      [`tests index: ${idx.cases.cases.length} test cases in ${n} files; ${coveredOf(idx.impact)} source files covered, ${idx.impact.uncovered.length} with no importing test found; ${idx.times.files.length} files timed (at ${idx.cases.sha}); by runner: ${by || 'none'}; ${Object.keys(idx.impact.recorded ?? {}).length} non-code files with recorded readers${graph?.na ? `; pytest / cargo n/a: ${graph.na}` : ''}`]);
    return 0;
  }
  if (verb === 'history') {
    const h = gitHistory(repo, { points: Number(f.points) || 24 });
    writeJson(path.join(dir, 'git-history.json'), { at: new Date().toISOString(), repo, points: h });
    const l = h.at(-1);
    print(h, [`${h.length} day(s) of history; ${l ? `${l.day}: ${l.tests} test cases, ${l.test_lines} test lines vs ${l.code_lines} code lines (${(l.test_lines / (l.code_lines || 1)).toFixed(2)}:1)` : 'no commits'}`]);
    return 0;
  }
  // check: the test files the branch changed vs --base, each against the suite's other test files - advisory, a merge goes on whatever it finds.
  // Every check leaves its result for the Tests page, one that found no suite or no changed test file too: the page says when it ran, and shows the findings of the last one only.
  // A MERGE run checks before it commits, so HEAD is still the main it merges into: the commit under test is the one that comes in
  const commit = ref => { try { return git(top, ['rev-parse', '-q', '--verify', '--short=12', ref]); } catch { return null; /* no such commit: no merge is open, or the repository has none yet */ } };
  const head = commit('HEAD'), base = f.base && commit(f.base), incoming = base && base === head ? commit('MERGE_HEAD') : null, checked = { base: base ?? f.base, head: incoming ?? head, ...(incoming ? { merge: true } : {}) };
  const suite = SUITES[kind], leave = (files, list, more) => writeJson(path.join(dir, 'advisories.json'), { at: new Date().toISOString(), ...checked, files, list, ...more });
  if (!suite) { leave([], [], { suite: false }); print({ list: [], suite: false }, [`tests check: ${NO_SUITE(repo)}`]); return 0; }
  if (!f.base) { err('error: check needs --base REF'); return 2; }
  if (!base) { err(`error: check: --base ${f.base} is no commit here`); return 2; }
  const changed = suite.changed(repo, f.base);
  if (!changed.length) { leave([], []); print({ list: [] }, ['tests check: no test file changed']); return 0; }
  const read = x => fs.readFileSync(path.join(repo, x), 'utf8');
  const texts = Object.fromEntries(changed.filter(x => fs.existsSync(path.join(repo, x))).map(x => [x, read(x)]));
  const corpus = suite.corpus(repo, texts).filter(x => fs.existsSync(path.join(repo, x))).map(x => ({ name: x, text: read(x) }));
  const list = crossings(w.state, mergeCheck(texts, corpus, suite.lang));
  leave(changed, list);
  print(list, [`tests check: ${changed.length} changed test file(s), ${list.length} advisory finding(s) - advisory, never a merge block`,
    ...list.map(a => `  ${a.new ? 'NEW ' : ''}${a.key} ${a.places.map(placeText).join(', ')}: ${a.why}`)]);
  return 0;
}

// test-diet S1: `norn tests run [FILE...] [--changed [--base REF]] [-- node flags]`. Each file runs through the machine's result cache (a pass
// on the same content in the last day is reused, a copy running in another run is waited for); --changed adds the files policy.tests.mode
// picks for the branch's change against the merge base (committed, uncommitted and untracked). Inside a run (META_RUN_ID) browser tests
// skip while policy.tests.browser = ci, but for --page (RM-35 page-row, owner 10 Dec: a run's new page row otherwise first runs on the
// PR): ONE browser test file the branch changed runs with them on, once per run (pageWhy); outside a run or under allow --page changes
// nothing. One line per file, a red's output tail (failures only); exit 1 = a red, 2 = nothing runnable.
const sec = ms => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
/** the branch's changed files against the merge base with base (committed, uncommitted, untracked), repo-relative */
export const changedFiles = (repo, base) => { const mb = git(repo, ['merge-base', base, 'HEAD']);
  return [...new Set([...git(repo, ['diff', '--name-only', '--relative', mb]).split('\n'), ...git(repo, ['ls-files', '--others', '--exclude-standard']).split('\n')].map(fwd).filter(Boolean))]; };
// RM-a-55: the pytest + cargo part of `index`: the code graph at HEAD (codegraph.mjs builtGraphAt, o its state, err and build) -> graphIndex's part | { na: why } | null
// (null: the repo tracks no pytest file and no .rs file, so no graph is built for it)
function graphPart(repo, o) {
  const root = fwd(git(repo, ['rev-parse', '--show-toplevel'])), tracked = git(root, ['ls-files']).split('\n').map(fwd).filter(Boolean);
  if (!tracked.some(x => PYTEST_FILE.test(x) || x.endsWith('.rs'))) return null;
  const g = builtGraphAt({ repo, ...o });
  if (!g.ok) return { na: g.why };
  return graphIndex(g, { tracked, read: x => { try { return fs.readFileSync(path.join(root, x), 'utf8'); } catch { return null; } } });
}
// RM-b-20 S4: which python a pytest group command names, and why (merge.gate.cmd, the project's .venv or the PATH)
const pyLine = (groups, py) => (groups.some(g => g.runner === 'pytest') ? [`pytest runs on ${py.python} (from ${py.from})`] : []);
// `run --changed` of a project with no node:test suite: the pytest / cargo tests impact.json infers for the change, per group with its
// runner command; it runs none of them (norn tests run runs node:test files only)
function graphChanged(f, { repo, state, project, err, print }) {
  const t = testsPolicy(project?.policy), base = f.base || 'origin/main', im = readJson(path.join(state, 'tests', IMPACT_FILE));
  if (!im) { err(`error: tests run --changed: no impact map (${fwd(path.join(state, 'tests', IMPACT_FILE))}): run norn tests index`); return 2; }
  let changed;
  try { changed = changedFiles(repo, base); } catch (e) { err(`error: tests run --changed: no diff against ${base} (${String(e.stderr || e.message).trim().split('\n')[0]})`); return 2; }
  const py = pythonOf(project), p = pickGraph(im, changed, { per: t.mode === 'changed' ? Infinity : IMPACT_LIMITS.light_per, python: py.python });
  print({ policy: t, changed, basis: 'inferred', sha: im.sha, python: py, ...p }, [`tests run: ${changed.length} file(s) changed since ${base}: ${p.tests.length} test file(s) inferred by policy.tests.mode = ${t.mode} (the impact map at ${im.sha ?? '?'})${p.none.length ? `; ${NO_TEST} ${p.none.join(' ')}` : ''} - run them with their runner:`,
    ...[...p.groups.map(groupLine), ...pyLine(p.groups, py)].map(l => `  ${l}`)]);
  return 0;
}
/** why a run's `--page` may not run file x (the four conditions, in order; one line), else null. Each run gets ONE page file: the run's
 *  rows in the test cache log (dir) say whether it had one; base: the ref the branch's change is against */
function pageWhy(f, { repo, run, dir }) {
  const x = path.posix.normalize(fwd(f._[0] ?? '')), base = f.base || 'origin/main';
  if (f._.length !== 1 || f.changed) return 'takes exactly one test file and no --changed';
  if (!fs.existsSync(path.join(repo, x))) return null;   // the missing-file check names it
  if (!isBrowserTest(fs.readFileSync(path.join(repo, x), 'utf8'))) return `${x} is no browser test file (it reads neither helpers/cdp.mjs nor shot.mjs): run it without --page`;
  let ch; try { ch = changedFiles(repo, base); } catch (e) { return `no diff against ${base} (${String(e.stderr || e.message).trim().split('\n')[0]})`; }
  if (!ch.includes(x)) return `this branch did not change ${x} since its merge base with ${base}: --page runs only a page file the branch changed (CI runs the others)`;
  if (cacheLog(dir).some(r => r.run === run && r.page)) return 'this run has already run its one --page file (once per run, red or green): commit, write your NOTES and finish; CI runs it on the PR';
  return null;
}
async function testsRun(f, { repo, state, project, rest, out, err, env, print }) {
  const t = testsPolicy(project?.policy), run = env.META_RUN_ID || null, ci = !!run && t.browser === 'ci', page = ci && !!f.page, cdir = cacheDir(env);
  if (run && t.mode === 'off') { err('error: tests run: policy.tests.mode = off - tests do not run in a run of this project; CI runs them on the PR'); return 2; }
  const no = page && pageWhy(f, { repo, run, dir: cdir });
  if (no) { err(`error: tests run --page: ${no}`); return 2; }
  let files = f._.map(fwd), picked = null;
  if (f.changed) {
    const base = f.base || 'origin/main';
    let changed;
    try { changed = changedFiles(repo, base); } catch (e) { err(`error: tests run --changed: no diff against ${base} (${String(e.stderr || e.message).trim().split('\n')[0]})`); return 2; }
    picked = pickInRepo(repo, state, t.mode, changed, base);
    if (!f.json) out(`tests run: ${changed.length} file(s) changed since ${base}: ${picked.run.length} test file(s) by policy.tests.mode = ${t.mode}${picked.none.length ? `; no test found that is named after ${picked.none.join(' ')} or imports ${picked.none.length === 1 ? 'it' : 'them'} directly (left to CI)` : ''}${picked.left.length ? `; ${picked.left.length} more importers left to CI` : ''}`);
    files = [...new Set([...files, ...picked.run])];
    const gp = pickGraph(readJson(path.join(state, 'tests', IMPACT_FILE)), changed, { per: t.mode === 'changed' ? Infinity : IMPACT_LIMITS.light_per, python: pythonOf(project).python });
    if (!f.json && gp.tests.length) for (const g of gp.groups) out(`tests run: not run here (its own runner), inferred: ${groupLine(g)}`);
  }
  if (!files.length) { print({ files: [], picked }, ['tests run: no test file to run']); return 0; }
  const gone = files.filter(x => !fs.existsSync(path.join(repo, x)));
  if (gone.length) { err(`error: tests run: no such test file in ${repo}: ${gone.join(' ')}`); return 2; }
  const skip = ci && !page, ix = repoIndex(repo), rows = [];
  prune(cdir);
  for (const x of files) {
    const r = await runCached(x, { ix, dir: cdir, run, env, childEnv: skip ? BROWSER_SKIP_ENV : {}, extra: skip ? 'browser:skip' : '', page, nodeArgs: rest, say: l => !f.json && out(`tests run: ${l}`) });
    rows.push(r);
    if (f.json) continue;
    const c = r.counts ? `${r.counts.pass} pass ${r.counts.fail} fail` : '';
    out(r.how === 'ran' ? `${r.ok ? 'pass' : 'FAIL'} ${x} ${sec(r.ms)}${c ? ` (${c})` : ''}${r.timed_out ? ' - timed out' : ''}`
      : `pass ${x} - ${r.how === 'waited' ? 'waited for' : 'reused'} the pass of ${r.by ?? 'a hand run'} at ${r.at.slice(11, 16)}Z on the same content (${sec(r.saved_ms)} saved)`);
    if (!r.ok && r.tail) out(r.tail.trimEnd());
  }
  endLogs({ warn: err });   // the batch has ended: the last try of the log rows a held file kept, one stderr line per file still held
  if (!f.json) for (const l of redLines(rows)) out(l);   // the red rows by name just above the closing line: a `| tail` keeps them
  const bad = rows.filter(r => !r.ok), n = h => rows.filter(r => r.how === h).length, saved = rows.reduce((a, r) => a + r.saved_ms, 0);
  print({ policy: t, picked, files: rows.map(({ tail: _t, ...r }) => r) }, [`tests run: ${rows.length} file(s): ${n('ran')} ran, ${n('reused') + n('waited')} reused (${sec(saved)} saved), ${bad.length} red${skip ? ' - browser tests skipped (CI runs them)' : page ? ' - browser tests on (--page: this run\'s one page file)' : ''} · ${policyWords(t)}`]);
  return bad.length ? 1 : 0;
}

/** the tick's hook, each verb detached so the Tests tab fills without anyone running it: `norn tests history` (git only, cheap) once a day
 * (not while one started in the last 30 min); `norn tests index` (node:test and pytest suites) when impact.json is not at the repo's HEAD, or holds the graph of another norn-code (not while one
 * started in the last 10 min; the mark is the start time: the stamp tells a fresh map); `norn tests ci-sync` at most every 10 min for a project
 * with `ci`. -> the tick-log words | null */
export function tickTests(p, state, { metaCmd, spawnFn, now = Date.now() } = {}) {
  if (!p?.file) return null;
  const start = (verb, gapMs) => {
    const mark = path.join(state, 'tests', `${verb}.started`);
    try { if (now - Number(fs.readFileSync(mark, 'utf8')) < gapMs) return null; } catch { /* never started: start it now */ }
    fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, String(now));
    const args = [metaCmd, 'tests', verb, '--project', p.file, '--state', state];
    let r = spawnFn ? spawnFn(process.execPath, args) : null;
    if (!r) { const c = spawn(process.execPath, args, { cwd: p.root, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); r = { pid: c.pid }; }
    return `tests ${verb}: started pid ${r?.pid ?? '?'}`;
  };
  const at = readJson(path.join(state, 'tests', 'git-history.json'))?.at, day = d => new Date(d).toISOString().slice(0, 10), said = [];
  if (!at || day(at) !== day(now)) said.push(start('history', 30 * 60e3));
  const home = p.root ? projectHome(p) : null, im = readJson(path.join(state, 'tests', IMPACT_FILE)), have = im?.sha;
  const head = () => { try { return git(home, ['rev-parse', '--short=12', 'HEAD']); } catch { return null; /* no git repo: no map to index */ } };
  // a node:test or pytest suite is indexed from the first tick; any other (cargo), once indexed by hand, is kept at HEAD too
  if (home && (['node:test', 'pytest'].includes(suiteKind(home)) || have)) { const h = head(); if (h && (h !== have || (im.graph && im.graph.v !== CODE_STORE_SCHEMA))) said.push(start('index', 10 * 60e3)); }
  if (p.ci?.repo) said.push(start('ci-sync', CI_TTL_MS));   // the CI runs' junit (ciwatch ciJunit): gh downloads, so detached like the rest
  return said.filter(Boolean).join('; ') || null;
}

// ---------- the Tests tab: a summary + three sub-views, each its own part (dash/testparts.mjs TESTS_SUBS) ----------
// A source that does not exist yet says so, never a number. An alert the machinery raises is an open Inbox question with data.area
// 'tests' (the server lists them: the tab links, never copies).
const read = (state, f) => readJson(path.join(state, 'tests', f));
/** the files the summary + a part read, for the dash to prime on fs.promises (off the sync path) */
export const testsFiles = (state, sub = null) => [...['git-history.json', 'advisories.json', TIMES_FILE, ...(['suite', 'case'].includes(sub) ? [CASES_FILE] : []), ...(['impact', 'case'].includes(sub) ? [IMPACT_FILE] : [])].map(f => path.join(state, 'tests', f)),
  ...(['suite', 'case', 'runtime'].includes(sub) ? [casesFile(cacheDirOf(state)), junitMemoFile(state)] : [])];
/** which suite the project folder holds ('node:test' | 'pytest' | false = neither; null = no project folder), off the sync path */
export const suiteOf = project => (project?.root ? fs.promises.access(path.join(projectHome(project), 'tests')).then(() => suiteKind(projectHome(project)) ?? false, () => false) : Promise.resolve(null));
/** the Tests tab's summary: small files only; a missing file = null (not there yet). suite = suiteOf's answer; index = the index's counts
 *  { tests, test_files }, for all three views. guardview reads advisories from it (the merge check's findings are Slop rows) */
export function testsView(state, suite = null) {
  const t = read(state, TIMES_FILE);
  return { suite, git: read(state, 'git-history.json'), index: t?.test_files ? { tests: t.tests, test_files: t.test_files } : null, advisories: read(state, 'advisories.json'), commands: { history: 'norn tests history', for: 'norn tests for' } };
}
// SPEC dash-owner-1123 s.1: per-case times come from the machine's case log (testcache cases.jsonl), this project's rows only (a run's
// state folder is the project's; a hand run has none) and only the ids its cases.json knows. A row with `ci` ran on a CI runner
// (ciwatch.mjs ciJunit): another machine's speed, so every number is this machine's or the runner's, never one median of both.
export const CASE_DAYS = 7, CI_TOP = 15;
const caseRows = (state, ids, since = 0) => { const me = path.basename(path.resolve(state)); return caseLog(cacheDirOf(state), { since }).filter(r => (!r.state || r.state === me) && (!ids || ids.has(r.id))); };
const local = rs => rs.filter(r => !r.ci), onCi = rs => rs.filter(r => r.ci);
/** a case's CI rows (oldest first) -> { runs, last (ms of the newest), ok (its result), at, run (its GitHub run id), median } | null */
const ciOf = rs => { const l = rs.at(-1); return rs.length ? { runs: rs.length, last: l.ms ?? null, ok: l.ok === true, at: l.at ?? null, run: l.ci.run ?? null, median: median(rs.map(r => r.ms)) } : null; };
/** why a project's suite shows no time at all, in one line (the CI sync's memory, ciwatch.mjs junitMemoFile, tells which) */
function noRunWhy(state, rowsSeen) {
  const m = readJson(junitMemoFile(state)), runs = Object.values(m?.runs ?? {}), got = runs.filter(r => r.how === 'read');
  if (got.length) return `no run recorded for an indexed test: ${got.length} CI run(s) gave ${got.reduce((n, r) => n + (r.rows || 0), 0)} case rows, none with an id of cases.json (${rowsSeen ? 'their file paths differ from the project folder\'s' : 'pruned from the case log'})`;
  if (runs.length) return `no run recorded: this project's suite runs in GitHub CI and its workflow uploads no junit artifact (${runs.length} run(s) read, none with a ${JUNIT_ARTIFACT} artifact: docs/TESTING.md, Test times from CI)`;
  if (m?.error) return `no run recorded: no test of this project ran on this machine, and reading its CI failed: ${m.error}`;
  return 'no run recorded: no test of this project ran on this machine (norn tests run, the Done check) and no CI run was read (project.json has no ci, or norn tests ci-sync has not run yet)';
}
/** the last CI run of main among this project's rows (a pull request's run is not main) -> { run, sha, branch, at, cases, ms, fails,
 *  slow: [{ id, label, file, ms, ok }], files: [{ file, ms, cases }] } (CI_TOP each, slowest first) | null */
function lastCiMain(rows, label) {
  const main = rows.filter(r => r.ci && r.ci.event !== 'pull_request');
  if (!main.length) return null;
  const top = main.reduce((a, r) => (String(r.at) > String(a.at) ? r : a)), xs = main.filter(r => r.ci.run === top.ci.run), files = new Map();
  for (const r of xs) { const f = files.get(r.file) ?? { file: r.file, ms: 0, cases: 0 }; f.ms += r.ms || 0; f.cases++; files.set(r.file, f); }
  return { run: top.ci.run, sha: top.ci.sha ?? null, branch: top.ci.branch ?? null, at: top.at, cases: xs.length, ms: Math.round(xs.reduce((n, r) => n + (r.ms || 0), 0)), fails: xs.filter(r => !r.ok).length,
    slow: [...xs].sort((a, b) => b.ms - a.ms || a.id.localeCompare(b.id)).slice(0, CI_TOP).map(r => ({ id: r.id, label: label.get(r.id) ?? r.id.slice(r.file.length + 2), file: r.file, ms: r.ms, ok: r.ok })),
    files: [...files.values()].map(f => ({ ...f, ms: Math.round(f.ms) })).sort((a, b) => b.ms - a.ms || a.file.localeCompare(b.file)).slice(0, CI_TOP) };
}
const byId = rows => { const m = new Map(); for (const r of rows) m.set(r.id, [...(m.get(r.id) ?? []), r]); return m; };
const coveredOf = im => Object.keys(im.sources).filter(isCode).length;   // its sources hold the docs and pictures a test reads too
/** a test file's static reach (impact.json sources) and the sources it alone covers */
const guardOf = (im, file) => { const xs = Object.entries(im?.sources ?? {}).filter(([, ts]) => ts.includes(file)); return { reaches: xs.map(([s]) => s), sole: xs.filter(([, ts]) => ts.length === 1).map(([s]) => s) }; };
const areaOf = f => { const d = f.split('/').slice(0, -1); return d.slice(0, 2).join('/') || '.'; };
const SORT = { slowest: (a, b) => (b.median ?? -1) - (a.median ?? -1) || (b.ci?.median ?? -1) - (a.ci?.median ?? -1), ci: (a, b) => (b.ci?.median ?? -1) - (a.ci?.median ?? -1), longest: (a, b) => b.lines - a.lines, file: (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
  newest: (a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')) };
/**
 * one sub-view's part of the Tests tab -> its data. o: { picked: { files, lane, lanes } (impact: the server resolves a lane's changed
 * files), limit / sort / q (suite: the cap, a key of SORT, a
 * name or file filter), case (the case part's id), alerts (case: the open test alerts; one whose title starts with the id is its own) }.
 * Suite = the case list (the summary's git charts at its head): per case this machine's last / median / runs and `ci` (ciOf: the runner's),
 * `none` = the one line saying why no case has a time; case = one case's detail, its runs here and in CI apart; runtime = this machine's
 * per-case medians for the outlier chart and ci_main (lastCiMain: the slowest cases and files of the last CI run of main) (the per-run
 * list is the server's runtimePart: run records + transcripts)
 */
export function testsPart(state, name, { picked = null, limit = 40, sort = 'slowest', q = '', case: id = null, alerts = [], now = Date.now() } = {}) {
  if (name === 'suite') {
    const cs = read(state, CASES_FILE);
    if (!cs) return { list: null };
    const mine = caseRows(state, null), ids = new Set(cs.cases.map(c => c.id)), st = byId(mine.filter(r => ids.has(r.id))), s = SORT[sort] ? sort : 'slowest', needle = String(q ?? '').trim().toLowerCase();
    const all = cs.cases.map(c => { const rs = st.get(c.id) ?? [], h = local(rs); return { ...c, last: h.at(-1)?.ms ?? null, at: h.at(-1)?.at ?? null, median: median(h.map(r => r.ms)), runs: h.length, ci: ciOf(onCi(rs)) }; });
    const none = all.some(c => c.runs || c.ci) ? null : noRunWhy(state, mine.some(r => r.ci));
    const hit = all.filter(c => !needle || c.name.toLowerCase().includes(needle) || c.file.toLowerCase().includes(needle)).sort((a, b) => SORT[s](a, b) || a.file.localeCompare(b.file) || a.line - b.line);
    const rows = hit.slice(0, Math.max(1, Number(limit) || 40));
    return { list: { at: cs.at, sha: cs.sha, total: all.length, files: Object.keys(cs.files ?? {}).length, sort: s, q: needle, limit: rows.length, matched: hit.length, shown: rows.length, none, rows } };
  }
  if (name === 'case') {
    const c = read(state, CASES_FILE)?.cases.find(x => x.id === id);
    if (!c) return { case: null };
    const all = caseRows(state, new Set([c.id])).reverse(), rs = local(all), ms = rs.map(r => r.ms).filter(Number.isFinite), cr = onCi(all), cms = cr.map(r => r.ms).filter(Number.isFinite);
    return { case: { ...c, runs: rs.slice(0, 20).map(({ at, run, state: s, ms: m, ok }) => ({ at, run, state: s, ms: m, ok })), median: median(ms), max: ms.length ? Math.max(...ms) : null, fails: rs.filter(r => !r.ok).length,
      ci: cr.length ? { runs: cr.slice(0, 20).map(({ at, ms: m, ok, ci }) => ({ at, ms: m, ok, ...ci })), count: cr.length, median: median(cms), max: cms.length ? Math.max(...cms) : null, fails: cr.filter(r => !r.ok).length } : null,
      ...guardOf(read(state, IMPACT_FILE), c.file), alerts: alerts.filter(a => String(a.title ?? '').startsWith(c.id)) } };
  }
  if (name === 'runtime') {
    const cs = read(state, CASES_FILE), label = new Map((cs?.cases ?? []).map(c => [c.id, c.name])), mine = caseRows(state, null);
    const st = byId(local(mine).filter(r => label.has(r.id) && Date.parse(r.at) >= now - CASE_DAYS * 86400e3));
    return { ci_main: lastCiMain(mine, label), medians: [...st].map(([cid, rs]) => { const ms = rs.map(r => r.ms).filter(Number.isFinite); return { id: cid, label: label.get(cid), file: rs[0].file, value: median(ms), max: ms.length ? Math.max(...ms) : null, runs: rs.length }; })
      .filter(c => Number.isFinite(c.value)).sort((a, b) => b.value - a.value || a.id.localeCompare(b.id)), case_days: CASE_DAYS };
  }
  if (name === 'impact') {
    const im = read(state, IMPACT_FILE), tests = [...new Set(Object.values(im?.sources ?? {}).flat())];
    const files = tests.map(t => { const g = guardOf(im, t), areas = new Map(); for (const s of g.reaches) areas.set(areaOf(s), (areas.get(areaOf(s)) ?? 0) + 1);
      return { file: t, reaches: g.reaches.length, sole: g.sole, areas: [...areas].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) }; })
      .sort((a, b) => b.reaches - a.reaches || b.sole.length - a.sole.length || a.file.localeCompare(b.file));
    return { impact: im ? { at: im.at, sha: im.sha, suite: im.suite, covered: coveredOf(im), sources: Object.keys(im.sources).sort() } : null, lanes: picked?.lanes ?? [], files, uncovered: im?.uncovered ?? [],
      picked: picked && (picked.files?.length || picked.lane) ? { lane: picked.lane ?? null, error: picked.error ?? null, files: picked.files ?? [], ...(im ? testsFor(im, picked.files ?? []) : { rows: [], tests: [] }) } : null };
  }
  throw new Error(`unknown tests part ${name}`);
}
/**
 * test-diet S1: the Tests tab's Run time part - per worker run of the last RUNTIME_DAYS: its wall time, its time in test commands and
 * the share (speed.mjs speedOf over its transcript), the duplicate test files the machine's test cache spared it (testcache.mjs log rows
 * how reused | waited: count, saved_ms) and whether it went past policy.tests.run_budget_min. runs: [{ id, lane, state, started, ended,
 * speed: { wall_ms, test_ms } | null }] (the server reads them); cache: the cache log rows; policy: the project policy.
 */
export const RUNTIME_DAYS = 3, RUNTIME_SETTINGS = ['policy.tests.mode', 'policy.tests.run_budget_min', 'policy.tests.browser', 'policy.tests.full_suite'];
export function runtimePart({ runs, cache, policy, now = Date.now() }) {
  const t = testsPolicy(policy), since = now - RUNTIME_DAYS * 86400e3, budget = t.run_budget_min > 0 ? t.run_budget_min * 60000 : null, by = new Map();
  for (const c of cache) if (c.run && (c.how === 'reused' || c.how === 'waited')) { const x = by.get(c.run) ?? { n: 0, saved_ms: 0 }; x.n++; x.saved_ms += c.saved_ms || 0; by.set(c.run, x); }
  const rows = runs.filter(r => Date.parse(r.ended ?? r.started) >= since).map(r => { const s = r.speed, d = by.get(r.id) ?? { n: 0, saved_ms: 0 };
    return { id: r.id, lane: r.lane ?? null, state: r.state, started: r.started, ended: r.ended ?? null, wall_ms: s?.wall_ms ?? null, test_ms: s?.test_ms ?? null,
      test_pct: s?.wall_ms > 0 ? Math.round(1000 * s.test_ms / s.wall_ms) / 10 : null, over: budget !== null && (s?.test_ms ?? 0) > budget, dup: d.n, saved_ms: d.saved_ms }; })
    .sort((a, b) => String(b.started).localeCompare(String(a.started)));
  return { policy: t, words: policyWords(t), settings: RUNTIME_SETTINGS, days: RUNTIME_DAYS, rows };
}
