// test-diet S1 (owner 2026-11-21, P1: "stop over-testing in runs"): policy.tests, the ONE home of what a claude run may test and how.
// Measured 2026-11-20 (norn speed, 123 norn worker runs in 48 h): a median 24 % of a run's wall time went to tests, five concurrent UI
// lanes ran the same browser page tests at once, and GitHub CI runs the full suite on every PR and nightly anyway. So:
//   mode            light (default: the test files that directly cover the changed files, picked by code: lightPick) | changed (every test
//                   file touching the change: ci-suite's pickTests) | off (CI only)
//   run_budget_min  the test wall time a run may spend (its transcript's test calls: testRunOf); past it the hook refuses the next test
//                   command with "stop testing and finish", but for `norn tests run` of the first run of each test file the brief's
//                   Tests line names (RM-35, owner Q-28), ONE rerun of files that failed earlier in the run (DEC-a-651 Q4) and the
//                   run's one `--page` command. 0 = no budget. The Done check (dod.mjs) keeps its own clock inside it.
//   browser         ci (default: `norn tests run` in a run sets META_TEST_BROWSER=skip, tests/helpers/cdp.mjs skips the browser rows; but
//                   for ONE `norn tests run --page FILE` per run, of a browser test file the branch changed (RM-35 page-row, owner 10 Dec:
//                   a new page row otherwise first runs on the PR) | allow
//   full_suite      deny (TEST-GOVERNANCE S1, owner Q-28) | allow
// testsCheck is the scope hook's test rule (scope.mjs scopeCheck); it supersedes TEST-GOVERNANCE S3's share budget (25 % / 50 % of the
// run's wall time, a budgets.jsonl nothing wrote) with one number the owner sets in Settings. Node tests in a guarded run go through `norn tests run`
// (testcache.mjs: one result per file and content, shared by every run on the machine), so a direct `node --test` is refused with that
// command. Pure but for readTestRun (a transcript read), the browser check (reads the named test files) and pickInRepo (the repo's tests,
// and git for the paths a folder listing sees change).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { classify } from './testcmd.mjs';
import { POLICY_DEFAULTS } from './policy.mjs';
import { isBrowserTest, directOf, pickTests, readsOf, listsOf, readsMatch, nameStatusOf } from './cisuite.mjs';
import { workInit, onWork } from './progress.mjs';
import { TIMES_FILE, IMPACT_FILE } from './testtimes.mjs';
import { fwd } from './config.mjs';
import { readText } from './fsnap.mjs';
import { clean } from './ready.mjs';

export const TEST_MODES = ['light', 'changed', 'off'], BROWSER_MODES = ['ci', 'allow'], FULL_SUITE = ['deny', 'allow'];
/** the env a run's test process gets while policy.tests.browser = ci: tests/helpers/cdp.mjs skipWhy reads it */
export const BROWSER_SKIP_ENV = { META_TEST_BROWSER: 'skip' };

/** a project policy -> its policy.tests with every default filled and every bad value replaced by the default */
export function testsPolicy(policy) {
  const d = POLICY_DEFAULTS.tests, t = policy?.tests ?? {}, b = Number(t.run_budget_min);
  return { mode: TEST_MODES.includes(t.mode) ? t.mode : d.mode, run_budget_min: Number.isFinite(b) && b >= 0 ? b : d.run_budget_min,
    browser: BROWSER_MODES.includes(t.browser) ? t.browser : d.browser, full_suite: FULL_SUITE.includes(t.full_suite) ? t.full_suite : d.full_suite };
}
/** nothing to enforce on a test command: the hook passes every one (norn-hook decides this from the scope file's tests_free) */
export const testsFree = t => t.full_suite === 'allow' && t.mode === 'changed' && t.browser === 'allow' && !(t.run_budget_min > 0);
/** one line naming the policy in force, for the hook's reasons, `norn tests run` and the Tests tab */
export const policyWords = t => `policy.tests: mode ${t.mode}, budget ${t.run_budget_min > 0 ? `${t.run_budget_min} min` : 'none'}, browser ${t.browser}, full suite ${t.full_suite}`;

// ---------- the hook's reasons: one line each, with the command that works ----------
const CI = 'GitHub CI runs the full suite on every PR and nightly';
export function fullSuiteDeny(r) {
  const how = r.runner === 'pytest' ? '`python -m pytest <tests/test_x.py>` (the test files of the modules you changed, one at a time)'
    : '`norn tests run --changed` (the tests that directly cover the files your branch changed) or `norn tests run tests/<file>.test.mjs`';
  return `a full test suite (${r.runner}) never runs in a worker or MERGE run, a resumed run and a hand-off's "then one full suite" included (owner rulings Q-26 / Q-28; policy.tests.full_suite = deny): `
    + `the full suite runs in CI on every PR and on main after a batch lands. Run only the tests relevant to your change: ${how}; docs/TESTING.md has the rules`;
}
const offDeny = () => `tests do not run in a run of this project (policy.tests.mode = off): ${CI}. Commit, write your NOTES and finish without running tests`;
// Past the budget a `norn tests run <files>` still runs when every file it names is the FIRST run of a test file the brief's Tests line
// names (no row of this run yet: RM-35, owner Q-28 - a slow red-first file spent the budget and left the brief's other files unrun) or,
// while the run's ONE rerun is unspent, a file that failed earlier in the run (DEC-a-651 Q4: the file the worker is fixing). A rerun is a
// row written past the budget for a file the run already had a row of (testRunOf), so a first run spends none. Files compare by name.
// RM-35 page-row: and while the run has no page row, a `norn tests run --page` of one file (testscli.mjs checks it is a browser test file
// the branch changed); a page row spends no rerun, and a red page file is a failed file like any (the one rerun reruns it, browser off).
const RERUNS = 1;
const pastBudget = (t, ms) => t.run_budget_min > 0 && Number.isFinite(ms) && ms >= t.run_budget_min * 60000;
const nameOf = f => fwd(String(f)).split('/').pop();
/** the files that may still run past the budget: { rerun: the failed ones (rerun unspent), first: the named ones this run never ran } */
const stillOk = ({ failed, reruns, named, ran }) => { const had = new Set(ran.map(nameOf)); return { rerun: reruns < RERUNS ? failed : [], first: named.filter(f => !had.has(nameOf(f))) }; };
const pageOk = (r, o) => r.runner === 'norn' && r.page === true && r.files.length === 1 && !o.pages.length;
const budgetOk = (r, o) => { const s = stillOk(o), ok = new Set([...s.rerun, ...s.first].map(nameOf)); return pageOk(r, o) || (r.runner === 'norn' && r.files.length > 0 && r.files.every(f => ok.has(f))); };
function budgetDeny(ms, t, o) {
  const s = stillOk(o), one = [...s.rerun, ...s.first];   // a failed file has a row, so it is never in first
  const why = [s.rerun.length && 'the one rerun of the files that failed earlier in this run', s.first.length && "the first run of the files the brief's Tests line names"].filter(Boolean).join(', and ');
  return `this run has spent ${(ms / 60000).toFixed(1)} min in tests, past its budget (policy.tests.run_budget_min = ${t.run_budget_min}): stop testing and finish - commit, write your NOTES, \`norn done\`. `
    + (o.reruns >= RERUNS ? 'Its one rerun of a file that failed earlier in this run is spent. ' : '') + (one.length ? `Past it ONE more command passes: \`norn tests run ${one.join(' ')}\` (${why}). ` : '')
    + (o.pages.length ? '' : 'A browser test file this branch changed may still run once with `--page`. ') + CI;
}
const browserDeny = files => `${files.join(' ')} hold${files.length === 1 ? 's' : ''} browser (page) tests, which a lane run skips (policy.tests.browser = ci; ${CI}): \`norn tests run ${files.join(' ')}\` runs the other tests of the file with the browser ones skipped; \`norn tests run --page ${files[0]}\` runs one file the branch changed with them on, once per run`;
const viaNorn = (r, t) => r.runner === 'ci-suite'
  ? `in a run the changed-file tests go through Norn: \`norn tests run --changed\` (${t.mode === 'light' ? 'policy.tests.mode = light: the test files that directly cover the files you changed' : 'policy.tests.mode = changed: the pick of ci-suite --changed'}; a file another run already passed on the same content is reused, not rerun)`
  : `in a run node tests go through Norn: \`norn tests run ${r.paths?.length ? r.paths.join(' ') : 'tests/<file>.test.mjs'}\` (the same files with an empty META_ROOT; a file another run already passed on the same content is reused and one running now is waited for, never started twice; ${policyWords(t)})`;

/**
 * The test rule of the scope hook: shell command -> { rule, why } (rule: its scope.mjs HOOK_RULES id) | null. t = testsPolicy(...); o: { testMs: the run's test time so far
 * (null = unknown: no budget check), failed: the test files that failed earlier in the run, reruns: the reruns past the budget so far,
 * ran: the test files the run has run, pages: the files of its `--page` rows (these four testRunOf), named: the node test files of the brief's Tests line (testFilesOf), cwd:
 * where relative test paths resolve, read(abs) -> text | null (the browser check) }.
 */
export function testsCheck(cmd, t, { testMs = null, failed = [], reruns = 0, ran = [], pages = [], named = [], cwd = '.', read = readOr } = {}) {
  const r = classify(cmd);
  if (r.kind !== 'test' && r.kind !== 'full') return null;
  if (r.kind === 'full' && t.full_suite === 'deny') return { rule: 'H-full-suite', why: fullSuiteDeny(r) };
  if (t.mode === 'off') return { rule: 'H-tests-off', why: offDeny() };
  const past = { failed, reruns, ran, pages, named };
  if (pastBudget(t, testMs) && !budgetOk(r, past)) return { rule: 'H-tests-budget', why: budgetDeny(testMs, t, past) };
  if (testsFree(t) || (r.runner !== 'node' && r.runner !== 'ci-suite')) return null;
  if (t.browser === 'ci' && r.runner === 'node') {
    const br = (r.paths || []).filter(p => isBrowserTest(read(path.resolve(cwd, p))));
    if (br.length) return { rule: 'H-tests-browser', why: browserDeny(br) };
  }
  return { rule: 'H-tests-direct', why: viaNorn(r, t) };
}
// the hook must answer whatever the disk says: a file it may not read (EACCES, a lock) counts as missing, the check goes on without it
const readOr = f => { try { return readText(f); } catch { return null; } };

// ---------- the run's test time, from its own transcript (the same fold as norn speed: progress.mjs onWork + testcmd classify) ----------
/** the wall time of a set of finished calls' test calls (their union: background calls may overlap), ms */
function unionMs(calls) {
  const iv = calls.filter(x => x.kind === 'test').map(x => [Date.parse(x.ts), Date.parse(x.end)]).filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0]);
  let sum = 0, cur = null;
  for (const [a, b] of iv) { if (!cur || a > cur[1]) { if (cur) sum += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b); }
  return cur ? sum + cur[1] - cur[0] : 0;
}
/**
 * a transcript's test facts + its run's test cache log -> { ms: the wall time of the transcript's finished test calls, failed: the test
 * files of the run's log rows with ok false, ran: the test files of all its rows, reruns: 1 when the run's log holds a row written after
 * the test call that brought ms to budgetMs ended for a file an earlier row of the run already holds (one command may write several rows:
 * one rerun; a first run past the budget is none, RM-35; so is a page row, which spends none; a refused command writes none), else 0, pages:
 * the files of its page rows (`norn tests run --page`: one per run) }. log: { run: the run id (null: a
 * session that is no run reads no rows), rows: cacheLog rows }. DEC-a-683: the rows, not the output's result lines - a pipe
 * (`| tail -30`) cuts those, while `norn tests run` writes its rows whatever happens to its output.
 */
export function testRunOf(text, budgetMs = Infinity, { run = null, rows = [] } = {}) {
  const c = workInit();
  let spent = null;   // when the transcript's test time reached the budget
  for (const l of String(text ?? '').split('\n')) {
    if (!l) continue;
    let j; try { j = JSON.parse(l); } catch { continue; }
    onWork(c, j);
    if (spent === null && j.type === 'user' && unionMs(c.calls) >= budgetMs) spent = Date.parse(j.timestamp);
  }
  const mine = run ? rows.filter(r => r?.run === run) : [], file = r => fwd(String(r.file)), set = rs => [...new Set(rs.map(file))].sort();
  const rerun = spent !== null && mine.some((r, i) => !r.page && Date.parse(r.at) > spent && mine.slice(0, i).some(p => file(p) === file(r)));   // the log is appended in order
  return { ms: unionMs(c.calls), failed: set(mine.filter(r => r.ok === false)), ran: set(mine), reruns: rerun ? 1 : 0, pages: set(mine.filter(r => r.page === true)) };
}
/** the wall time of a transcript's finished test calls, ms */
export const testMsOf = text => testRunOf(text).ms;
// the test cache log of a run's state dir: testcache.mjs logFile(cacheDirOf(state)), spelled here because testcache.mjs reaches scope.mjs
// (gatelock -> runs), so the hook importing it is an import cycle; the tests write their rows through testcache's own names, pinning both
const cacheLogOf = state => path.join(path.dirname(path.resolve(state)), 'testcache', 'log.jsonl');
/** testRunOf a transcript file (Claude Code's hook payload names it: transcript_path) and the test cache log of run state dir `state`;
 *  null when the transcript cannot be read (a missing or unreadable log: no rows) */
export function readTestRun(file, budgetMs, { run = null, state = null } = {}) {
  const t = file ? readOr(file) : null;
  if (t === null) return null;
  const rows = (run && state ? readOr(cacheLogOf(state)) ?? '' : '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  return testRunOf(t, budgetMs, { run, rows });
}

// ---------- which test files a run runs (norn tests run --changed; the Done check) ----------
const NODE_RUNNERS = new Set(['node', 'ci-suite', 'norn']), NODE_TEST = /\.test\.[cm]?js$/;
/** a brief's Tests line -> { files: the node test files it names (inside backticked node --test / norn tests run commands, else the bare
 *  paths), cmds: its backticked commands that are no node test run, other: its bare paths that are no node test file }; exists(path) ->
 *  bool picks a bare word as a path. The Done check's light set (dod.mjs lightJobs) and the hook past the budget (scope.mjs testsHook)
 *  read the line through this one reader. It lives here, not in dod.mjs: the hook imports this module, and dod.mjs imports scope.mjs. */
export function testFilesOf(tests, exists) {
  const files = new Set(), cmds = [], other = [], ticks = [...String(tests ?? '').matchAll(/`([^`]+)`/g)].map(m => m[1].trim()).filter(Boolean);
  if (ticks.length) for (const c of ticks) { const r = classify(c); if (NODE_RUNNERS.has(r.runner)) for (const p of r.paths || []) files.add(fwd(p)); else cmds.push(c); }
  else for (const w of new Set(String(tests ?? '').split(/[\s,+]+/).map(clean).map(fwd).filter(w => /[/.]/.test(w) && exists(w)))) if (NODE_TEST.test(w)) files.add(w); else other.push(w);
  return { files: [...files], cmds, other };
}
const stem = f => (/\.m?js$/.test(f) && !f.startsWith('tests/') ? f.split('/').pop().replace(/\.m?js$/, '') : null);
/**
 * mode light: the test files that DIRECTLY cover the changed files - every changed test file, then per changed source module `per` (1)
 * of: its own test (<stem>.test.mjs), the tests named after it (<stem>-*.test.mjs), the tests that import it directly, or import the
 * module whose `// loads:` header matches it (cisuite directOf; the changed files are listing enough for one level) (when an impact
 * map from `norn tests index` exists, only those its coverage confirms); fastest first by `ms` (file -> its median ms, times.json). A
 * module none of them reaches is named in `none` (left to CI). Besides: every test whose `// reads:` header matches a changed file, and
 * every test impact.recorded names for a changed file, and every test whose `// lists:` header matches a listed path (listed: the added,
 * removed and renamed ones). mode changed: ci-suite's pick (cisuite.mjs pickTests, importers and recorded readers capped at 20).
 * -> { run: [test files], none: [changed modules no test covers directly], left: [importers past the cap] }
 */
export function pickRun({ mode, changed, tests, read, impact = null, ms = {}, per = 1, listed = [] }) {
  const ch = [...new Set(changed.map(fwd))], all = tests.map(fwd), ls = listed.map(fwd);
  if (mode === 'changed') { const p = pickTests(ch, all, read, 20, impact, { listed: ls }); return { run: p.run, none: [], left: p.left }; }
  const run = new Set(all.filter(t => ch.includes(t))), none = [], text = new Map();
  const src = f => { if (!text.has(f)) text.set(f, read(f)); return text.get(f); };
  const fast = (a, b) => (ms[a] ?? Infinity) - (ms[b] ?? Infinity) || a.localeCompare(b);
  for (const f of ch) {
    const s = stem(f);
    if (!s) continue;
    const name = t => t.split('/').pop(), own = all.filter(t => name(t) === `${s}.test.mjs`), named = all.filter(t => name(t).startsWith(`${s}-`)).sort(fast);
    const cov = impact?.sources?.[f], imp = all.filter(t => !own.includes(t) && !named.includes(t) && (!cov || cov.includes(t)) && directOf(t, src(t) ?? '', src, () => ch).includes(f)).sort(fast);
    const pick = [...own, ...named, ...imp].slice(0, per);
    if (!pick.length) none.push(f);
    for (const t of pick) run.add(t);
  }
  // DEC-a-648: a test that declares a changed file in its `// reads:` header asserts on its content - it runs, whatever the per pick
  for (const t of all) { const rd = readsOf(src(t)); if (rd.length && ch.some(f => readsMatch(rd, f))) run.add(t); }
  // pick-lists S1: a test whose `// lists:` header matches an added, removed or renamed path checks that folder's listing - it runs
  if (ls.length) for (const t of all) { const li = listsOf(src(t)); if (li.length && ls.some(f => readsMatch(li, f))) run.add(t); }
  // DEC-a-677: a test whose stored pass read a changed file (impact.json recorded, NORN-IMPACT-READS) runs too, if it still exists
  for (const f of ch) for (const t of Object.keys(impact?.recorded?.[f] ?? {})) if (all.includes(t)) run.add(t);
  return { run: [...run].sort(), none, left: [] };
}
const gitIn = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 64 * 2 ** 20, stdio: ['ignore', 'pipe', 'pipe'] });
/** the paths a folder listing sees change (pick-lists S1). base given (`norn tests run --changed`): `git diff --name-status` of the work
 *  tree against the merge base with base (cisuite nameStatusOf: adds, deletes, both sides of a rename) plus the untracked files. No
 *  base (the Done check knows the changed paths, not their status): a changed path HEAD does not hold (untracked or newly added) or
 *  the work tree no longer has (removed). A git that fails leaves the removed ones only. */
export function listedIn(repo, changed, base = null) {
  const gone = changed.map(fwd).filter(f => !fs.existsSync(path.join(repo, f)));
  try {
    if (base) { const mb = gitIn(repo, ['merge-base', base, 'HEAD']).trim();
      return [...new Set([...nameStatusOf(gitIn(repo, ['diff', '--name-status', '--relative', mb])).listed, ...gitIn(repo, ['ls-files', '--others', '--exclude-standard']).split('\n').map(fwd).filter(Boolean)])]; }
    const head = new Set(gitIn(repo, ['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').map(fwd));
    return [...new Set([...changed.map(fwd).filter(f => !head.has(f)), ...gone])];
  } catch { return gone; /* not a git repo, or no merge base: what the work tree shows */ }
}
/** pickRun over a repo's own tests/*.test.mjs (none when it has no tests/ folder: a project that is not node-tested), with the last
 * `norn tests index` of project state dir `state` (its times.json for fastest-first, impact.json) when there (state null: none);
 * base: the ref the changed paths are against (listedIn) */
export function pickInRepo(repo, state, mode, changed, base = null) {
  let tests = [];
  try { tests = fs.readdirSync(path.join(repo, 'tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`); } catch { /* no tests folder */ }
  const m = f => { const t = state ? readOr(path.join(state, 'tests', f)) : null; try { return t === null ? null : JSON.parse(t); } catch { return null; } };
  const ms = Object.fromEntries((m(TIMES_FILE)?.files ?? []).map(x => [x.file, x.ms]));
  return pickRun({ mode: mode === 'off' ? 'light' : mode, changed, tests, read: f => readOr(path.join(repo, f)), impact: m(IMPACT_FILE), ms, listed: listedIn(repo, changed, base) });
}
