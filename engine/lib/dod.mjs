// META-DOD 1 (owner DIR-68: "physical hooks force a DoR and DoD"). Definition of Ready: a brief carries three plain lines - Scope:
// (the paths / globs the run may change), Tests: (the test files or a `command` that prove it), Done: (the marker) - checked by
// `norn run` per project policy.dod.ready (off | warn | refuse). Definition of Done: at the run end Norn itself checks the branch -
// no uncommitted / untracked files, every changed path inside Scope (+ the NOTES file and its shots), the brief's Tests and the
// project's fast gate (merge.gate) run by Norn with exit code, counts and log path. The run's DONE counts only on Norn's own green
// record (the supervisor); a fail resumes the worker once with this evidence (as the slop check does), a second fail is STOPPED.
// work-order W7: landGate - at "norn done" the tip is merged in memory against main (fetched) and the DONE work of other lanes ahead.
import fs from 'node:fs';
import path from 'node:path';
import { gitRun } from './slop/check.mjs';
import { branchBase } from './slop/runend.mjs';
import { runGate } from './mergeq.mjs';
import { parseReady, inScope, clean } from './ready.mjs';
import { suiteMode } from './mergebrief.mjs';
import { classify } from './testcmd.mjs';
import { testsPolicy, policyWords, pickInRepo, BROWSER_SKIP_ENV } from './testpolicy.mjs';
import { repoIndex, runCached, cacheDir } from './testcache.mjs';
import { pickGraph } from './testimpact.mjs';
import { IMPACT_FILE, pythonOf } from './testtimes.mjs';
import { readJsonS } from './fsnap.mjs';
import { ensureParts, partsOf } from './rustbin.mjs';
import { makeGit } from './dlvgit.mjs';
import { DEFAULTS, aheadOf, landCheck } from './deliverables.mjs';
import { resultDir } from './result.mjs';

// The paths CI's ci.yml ignores (its push paths-ignore; tests/dod.test.mjs pins the lists equal): a change only here is docs.
export const DOCS_ONLY = ['**/*.md', 'docs/**', '**/docs/**', '**/*.png', '**/*.html'];

export const READY_MODES = ['off', 'warn', 'refuse'];
const fwd = p => String(p).replace(/\\/g, '/');

const modeOf = policy => { const m = policy?.dod?.ready ?? 'off'; return READY_MODES.includes(m) ? m : 'off'; };
/**
 * The Ready gate of `norn run`: { refused: reason | null, warning: text | null, dod: the spec's dod part | null }. A MERGE stage
 * brief is Norn's own (merge-brief) and exempt. dod = { mode, ok, missing, ready, gate, test_cmd, timeout_min, tests } (null when off);
 * gate.suite = the project's suiteMode (policy.merge.suite: changed | skip), which the Done check's gate follows; tests = the project's
 * policy.tests at dispatch (testpolicy.mjs testsPolicy), which picks what the Done check runs.
 */
export function readyGate({ brief, policy, stage, gate = null }) {
  const mode = modeOf(policy);
  if (mode === 'off' || String(stage ?? '').toUpperCase() === 'MERGE') return { refused: null, warning: null, dod: null };
  let text = null;
  try { text = brief && brief !== '-' ? fs.readFileSync(brief, 'utf8') : null; } catch { /* unreadable: text stays null, the gate names it not readable */ }
  const ready = parseReady(text), ok = text !== null && !ready.missing.length;
  const why = text === null ? `brief ${fwd(brief ?? '-')} is not readable` : `brief ${fwd(brief)} lacks ${ready.missing.join(', ')}`;
  const msg = `${why} (policy.dod.ready = ${mode}): add the lines Scope: / Tests: / Done: (the paths the run may change, the tests that prove it, what done means)`;
  const dod = { mode, ok, missing: ready.missing, ...(ok ? { ready } : {}), ...(gate?.cmd ? { gate: { cmd: gate.cmd, timeout_min: gate.timeout_min, suite: suiteMode({ policy }), ...(gate.dir ? { dir: gate.dir } : {}), ...(gate.env ? { env: gate.env } : {}) } } : {}),
    ...(policy?.dod?.test_cmd ? { test_cmd: policy.dod.test_cmd } : {}), timeout_min: policy?.dod?.timeout_min ?? 20, tests: testsPolicy(policy), ...(ok ? {} : { why: msg }) };
  if (ok) return { refused: null, warning: null, dod };
  return mode === 'refuse' ? { refused: msg, warning: null, dod } : { refused: null, warning: msg, dod };
}

/** pass / fail counts of a test log (node test spec / TAP summary lines, a pytest summary), or null when it has none */
export function testCounts(text) {
  const s = String(text ?? ''), c = { pass: 0, fail: 0 };
  let seen = false;
  for (const m of s.matchAll(/^\s*(?:#|ℹ)\s*(pass|fail)\s+(\d+)\s*$/gm)) { c[m[1]] += Number(m[2]); seen = true; }
  if (seen) return c;
  const py = [...s.matchAll(/=+ (.*\b(?:passed|failed)\b.*) in [\d.]+s/g)].at(-1)?.[1];
  if (!py) return null;
  return { pass: Number(py.match(/(\d+) passed/)?.[1] ?? 0), fail: Number(py.match(/(\d+) failed/)?.[1] ?? 0) };
}

/** the commands of a Tests: line - every `backticked` command, else its test files that exist in the worktree through test_cmd */
function testCmds(tests, worktree, testCmd) {
  const ticks = [...String(tests ?? '').matchAll(/`([^`]+)`/g)].map(m => m[1].trim()).filter(Boolean);
  if (ticks.length) return { cmds: ticks };
  const files = [...new Set(String(tests ?? '').split(/[\s,+]+/).map(clean).filter(w => /[\\/.]/.test(w) && fs.statSync(path.join(worktree, w), { throwIfNoEntry: false })?.isFile()))];
  if (!files.length) return { problem: 'Tests: nothing runnable (name test files or a `command`)' };
  if (!testCmd) return { problem: `Tests: no policy.dod.test_cmd to run ${files.join(' ')}` };
  return { cmds: [testCmd.includes('{files}') ? testCmd.replace('{files}', files.join(' ')) : `${testCmd} ${files.join(' ')}`] };
}

// test-diet S1: policy.tests.mode = light - the Done check runs the light set, never the brief's whole Tests line: the node test files
// the Tests line names (bare, or inside a node --test / norn tests run command) plus pickRun's light pick of the branch's changed files,
// through the machine's test cache (a file the worker already passed on the same content is reused, not rerun); a Tests command that
// is not a node test (pytest of a file, a `node -e` check) still runs as written. A node suite command (ci-suite --changed, norn tests
// run --changed) adds nothing: the pick replaces it.
const NODE_RUNNERS = new Set(['node', 'ci-suite', 'norn']), NODE_TEST = /\.test\.[cm]?js$/;
function lightJobs(tests, worktree, testCmd, changed, state, gate) {
  const files = new Set(), cmds = [], ticks = [...String(tests ?? '').matchAll(/`([^`]+)`/g)].map(m => m[1].trim()).filter(Boolean);
  const exists = w => fs.statSync(path.join(worktree, w), { throwIfNoEntry: false })?.isFile();
  if (ticks.length) for (const c of ticks) { const r = classify(c); if (NODE_RUNNERS.has(r.runner)) for (const p of r.paths || []) files.add(fwd(p)); else cmds.push(c); }
  else {
    const words = [...new Set(String(tests ?? '').split(/[\s,+]+/).map(clean).filter(w => /[\\/.]/.test(w) && exists(w)))].map(fwd), other = words.filter(w => !NODE_TEST.test(w));
    for (const w of words.filter(w => NODE_TEST.test(w))) files.add(w);
    if (other.length && testCmd) cmds.push(testCmd.includes('{files}') ? testCmd.replace('{files}', other.join(' ')) : `${testCmd} ${other.join(' ')}`);
  }
  const pick = pickInRepo(worktree, state, 'light', changed), gp = pickGraph(readJsonS(state ? path.join(state, 'tests', IMPACT_FILE) : null), changed, { python: projectPython(worktree, gate).python });
  for (const f of pick.run) files.add(f);
  for (const g of gp.groups) cmds.push({ cmd: g.cmd, dir: g.dir === '.' ? undefined : g.dir });   // RM-a-55: the nearest inferred pytest / cargo tests, by their runner
  return { files: [...files].filter(exists).sort(), cmds, uncovered: [...new Set([...pick.none, ...gp.none])] };
}
// RM-b-20 S4: the Done check knows no project.json, only its gate (merge.gate; dir = the project's subdir) and the worktree. The project's
// .venv lives in its main checkout (a lane worktree has none): the folder of the worktree's git common dir.
function projectPython(worktree, gate) {
  let root = worktree;
  try { root = path.dirname(path.resolve(worktree, gitRun(worktree, ['rev-parse', '--git-common-dir']).trim())); } catch { /* not a git checkout: the worktree itself */ }
  try { return pythonOf({ root, subdir: gate?.dir, merge: gate ? { gate } : {} }); } catch { return pythonOf(null); }   // a gate dir that is no subdir: the PATH's
}

// NORN-DOD-GATE-FAST (test governance #73, DIR-23: never the full suite in a worker run): the Done check's gate follows the project's
// suiteMode, as mergeq and landing do. changed: a ci-suite gate runs on the change only (`--changed <the branch's merge base>`, ci-suite's
// pickTests; RUN-1491 timed out at file 209/227 of the full suite); skip: no gate; a gate that is not ci-suite runs as configured.
const CI_SUITE = /\bci-suite\.mjs\b/;
function gateJob(gate, base) {
  if (gate.suite === 'skip') return { skipped: 'policy merge.suite = skip: the Done check runs no gate (as the batch gate and the landing check)' };
  if (!CI_SUITE.test(gate.cmd)) return { cmd: gate.cmd, mode: 'as-configured' };
  if (/\s--changed\b/.test(gate.cmd)) return { cmd: gate.cmd, mode: 'changed' };
  if (!base) return { skipped: 'no merge base to run the changed-file tests from (never the full suite in a run)' };
  return { cmd: `${gate.cmd} --changed ${base}`, mode: 'changed' };
}
/** a ci-suite log -> { files: the test files it runs, done: the files finished } (null, null when the log has no suite lines) */
export function gateProgress(text) {
  const s = String(text ?? ''), m = s.match(/^ci-suite: (\d+) test file\(s\) to run/m), none = /^ci-suite: no test file to run/m.test(s);
  return m || none ? { files: m ? Number(m[1]) : 0, done: (s.match(/^ci-suite: done /gm) || []).length } : { files: null, done: null };
}

// RM-a-117 (RUN-a-2740): the scope hook reads the brief at every call, so a brief widened after the queue (a fix brief, a controller
// note) let the worker write a file the Done check, reading the queued copy, then failed the run for. The check reads the brief again;
// the queued copy (dod.ready.scope) is the base the growth is measured from. A worker cannot widen its own Scope: a brief inside the
// run's own writable folders keeps the base. A brief that cannot be read leaves the Scope unknown - one problem, never the old copy.
const under = (p, d) => { const r = path.relative(path.resolve(d), path.resolve(p)); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
/** the Done check's Scope -> { scope: [entry] | null (unknown, problem says why), added: [entry], why: text (added ones not counted) } */
function scopeNow(base, brief, dirs) {
  if (!brief || brief === '-') return { scope: base, added: [] };
  let text;
  try { text = fs.readFileSync(brief, 'utf8'); } catch (e) { return { scope: null, added: [], problem: `brief ${fwd(brief)} cannot be read (${e.code ?? e.message}): its Scope is unknown` }; }
  const now = parseReady(text).scope, added = now.filter(x => !base.includes(x)), mine = dirs.find(d => under(brief, d));
  if (!now.length) return { scope: null, added: [], problem: `brief ${fwd(brief)} has no Scope: line now: its Scope is unknown` };
  return mine ? { scope: base, added, why: `the brief lies inside the run's own writable folders (${fwd(mine)}): a worker cannot widen its own Scope, so the added entries do not count` } : { scope: now, added };
}

/**
 * Norn's Done check on the worktree's branch. dod = the spec's dod part ({ ready, gate, test_cmd, timeout_min, notes }); logDir
 * gets one log per command (<run>-dod-<name>.log). -> { ok, why, at, branch, base, head, dirty: [path], changed: [path],
 * out_of_scope: [path], tests: [{ name, cmd, code, ok, ms, counts, log, timed_out }], problems: [text] }. locksDir: the machine's
 * locks dir - the project gate waits there for the machine gate lock (fair-slots 5a); the brief's own tests take none.
 * test-diet S1: dod.tests (policy.tests) picks the tests. changed: the brief's Tests line and the gate, as written. light: the light
 * set (lightJobs) one file at a time through the test cache (cache: its dir; state: the project state dir, for the last measure's
 * times), no gate; once run_budget_min is spent no further file starts - the rest is named in tests_left, left to CI (unknown, not a
 * pass, not red). off: no tests at all. out.tests_policy names the policy, out.tests_uncovered the changed modules no test covers directly.
 * NORN-DOD-NOCOMMIT (#155, #161): since = the HEAD the run started on (the supervisor's spec.dod_since). The changed set is measured
 * from it when it lies on the lane line (the merge base its ancestor, itself HEAD's), so a run is charged only with what IT did: a
 * review run in another lane's worktree is not charged with that lane's commits. out.since names it when used.
 * NORN-RUST-FRESH: before any test, the Rust parts of the worktree's own engine (a checkout of Norn: its tests import that engine) are
 * built when missing (ensure: rustbin.mjs ensureParts); out.rust_built names what was built. One that cannot be had is the check's
 * ONE problem (out.rust names it) and no test runs: a test that needs the part would only read red or skipped on its absence.
 * RM-a-117: brief = the run's brief, read again here (scopeNow); dirs = the run's writable folders (scope.mjs ownDirs). out.scope_added
 * names the Scope entries added since the queue (with a brief only), out.scope_added_why why they do not count.
 */
export async function doneCheck({ worktree, dod, logDir, run, locksDir, brief = null, dirs = [], state = null, cache = cacheDir(), since = null, ensure = wt => ensureParts(partsOf({ parts: [], worktree: wt })) }) {
  const ready = dod.ready, tp = testsPolicy({ tests: dod.tests }), out = { ok: false, why: null, at: new Date().toISOString(), dirty: [], changed: [], out_of_scope: [], tests: [], problems: [], tests_policy: policyWords(tp) };
  const st = gitRun(worktree, ['status', '--porcelain', '-z', '--untracked-files=all']).split('\0').filter(Boolean);
  out.dirty = st.filter(l => /^.. /.test(l)).map(l => l.slice(3));
  const bb = branchBase(worktree);
  out.head = gitRun(worktree, ['rev-parse', 'HEAD']).trim();
  const from = sinceOf(worktree, since, bb?.base) ?? bb?.base;
  if (bb) Object.assign(out, { branch: bb.branch, base: bb.base });
  if (from && from !== bb?.base) out.since = from;
  // NORN-DOD-NOCOMMIT: a `Tests: none` run with no lane branch and a clean tree has nothing to diff - its intended outcome, not a problem
  const none = /^\s*none\b/i.test(String(ready.tests ?? ''));
  const sc = scopeNow(ready.scope, brief, dirs);
  if (brief && brief !== '-') Object.assign(out, { scope_added: sc.added }, sc.why ? { scope_added_why: sc.why } : {});
  if (sc.problem) out.problems.push(sc.problem);
  if (from) {
    out.changed = gitRun(worktree, ['diff', '--name-only', '--no-renames', '-z', from, 'HEAD']).split('\0').filter(Boolean);
    // the NOTES file and the shots beside it (images in its folder) belong to the run whatever Scope says
    const nd = dod.notes ? fwd(path.relative(worktree, path.dirname(path.resolve(dod.notes)))) : null, nf = dod.notes ? fwd(path.relative(worktree, path.resolve(dod.notes))) : null;
    const own = p => p === nf || (nd !== null && !nd.startsWith('..') && path.posix.dirname(p) === (nd || '.') && /\.(png|jpe?g|webp|gif)$/i.test(p));
    out.out_of_scope = sc.scope ? out.changed.filter(p => !inScope(p, sc.scope) && !own(p)) : [];
  } else if (!none) out.problems.push('no lane branch to diff against main');
  // NORN-DOD-TESTS-NONE: a design run's `Tests: none - ...` is green only on a branch that changed nothing (no commit, no edit of a
  // tracked or untracked file); with any change it is red, so a writing run cannot dodge its tests by writing "none"
  const touched = none ? new Set([...out.changed, ...out.dirty]).size : 0;
  const rust = none || tp.mode === 'off' ? { ok: true, built: [] } : await ensure(worktree), noRust = !rust.ok;
  if (rust.built?.length) out.rust_built = rust.built;
  if (noRust) { out.rust = rust.why; out.problems.push(`Rust part: ${rust.why}`); }
  const light = !noRust && !none && tp.mode === 'light' ? lightJobs(ready.tests, worktree, dod.test_cmd, out.changed, state, dod.gate) : null;
  const t = noRust || none || tp.mode === 'off' ? {} : light ? { cmds: light.cmds } : testCmds(ready.tests, worktree, dod.test_cmd);
  if (t.problem) out.problems.push(t.problem);
  if (none && touched) out.problems.push(`the branch changed ${touched} file${touched === 1 ? '' : 's'} but the brief declares no tests`);
  else if (none) out.tests_none = 'none declared, nothing changed';
  if (!none && tp.mode === 'off') out.tests_off = 'policy.tests.mode = off: the Done check runs no tests and no gate - CI runs them on the pull request';
  if (light?.uncovered.length) out.tests_uncovered = light.uncovered;
  // a docs-only branch runs no gate: CI ignores such a push and its MERGE runs no suite (RUN-1063 / RUN-1072 timed out on README + pictures)
  const docs = bb && out.changed.length > 0 && out.changed.every(p => inScope(p, DOCS_ONLY));
  if (docs && dod.gate?.cmd) out.gate_skipped = `docs-only branch (every changed path in the CI paths-ignore: ${DOCS_ONLY.join(' ')})`;
  else if (tp.mode !== 'changed' && dod.gate?.cmd) out.gate_skipped = tp.mode === 'off' ? 'policy.tests.mode = off: no gate in a run' : 'policy.tests.mode = light: the light set replaces the gate; CI runs the rest';
  const g = noRust || docs || tp.mode !== 'changed' || !dod.gate?.cmd ? null : gateJob(dod.gate, bb?.base);
  if (g?.skipped) out.gate_skipped = g.skipped;
  // the budget clock starts with the first job (that one always runs); a job that would start past it is left to CI
  const budget = tp.run_budget_min > 0 ? tp.run_budget_min * 60000 : Infinity, left = [];
  let t0 = null;
  const spent = () => { if (!light) return false; t0 ??= Date.now(); return Date.now() - t0 >= budget; };
  if (light?.files.length) {
    const log = path.join(logDir, `${run}-dod-light.log`), skip = tp.browser === 'ci', ix = repoIndex(worktree);
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(log, `the Done check's light set (${policyWords(tp)}): ${light.files.join(' ')}\n`);
    for (const f of light.files) {
      if (spent()) { left.push(f); continue; }
      const r = await runCached(f, { ix, dir: cache, run, childEnv: skip ? BROWSER_SKIP_ENV : {}, extra: skip ? 'browser:skip' : '', capMs: (dod.timeout_min ?? 20) * 60000 });
      fs.appendFileSync(log, `${r.ok ? 'pass' : 'FAIL'} ${f} ${r.how}${r.how === 'ran' ? '' : ` (the pass of ${r.by ?? 'a hand run'} at ${r.at})`} ${Math.round(r.ms / 1000)} s\n${r.ok || !r.tail ? '' : r.tail.trimEnd() + '\n'}`);
      out.tests.push({ name: f, cmd: `norn tests run ${f}`, code: r.ok ? 0 : 1, ok: r.ok, ms: r.ms, counts: r.counts ?? null, log: fwd(log), cached: r.how,
        ...(r.how === 'ran' ? {} : { by: r.by, saved_ms: r.saved_ms }), ...(r.timed_out ? { timed_out: true, timeout_min: dod.timeout_min ?? 20 } : {}) });
    }
  }
  const jobs = [...(t.cmds || []).map((c, i) => ({ name: t.cmds.length > 1 ? `tests-${i + 1}` : 'tests', ...(typeof c === 'string' ? { cmd: c } : c), timeout_min: dod.timeout_min ?? 20, heavy: false })),
    ...(g?.cmd ? [{ name: 'gate', cmd: g.cmd, mode: g.mode, dir: dod.gate.dir, env: dod.gate.env, timeout_min: dod.gate.timeout_min ?? dod.timeout_min ?? 20, heavy: true }] : [])];
  for (const j of jobs) {
    if (spent()) { left.push(j.cmd); continue; }
    const log = path.join(logDir, `${run}-dod-${j.name}.log`), r = await runGate({ cmd: j.cmd, timeout_min: j.timeout_min, ...(j.dir ? { dir: j.dir } : {}), ...(j.env ? { env: j.env } : {}) }, { cwd: worktree, log, heavy: j.heavy, ...(locksDir ? { locksDir } : {}),
      cases: { dir: cache, state, home: worktree, run } });   // RM-b-20 S3: a pytest job's case times reach the case log (the impact groups' dirs are relative to the worktree)
    let text = '';
    try { text = fs.readFileSync(log, 'utf8'); } catch { /* no log */ }
    out.tests.push({ name: j.name, cmd: j.cmd, code: r.code, ok: r.ok, ms: r.ms, counts: testCounts(text), log: fwd(log),
      ...(j.mode ? { suite: { mode: j.mode, ...gateProgress(j.mode === 'as-configured' ? '' : text) } } : {}), ...(r.timedOut ? { timed_out: true, timeout_min: j.timeout_min } : {}) });
  }
  if (left.length) Object.assign(out, { tests_left: left, tests_left_why: `policy.tests.run_budget_min = ${tp.run_budget_min} spent in the Done check: left to CI (unknown, not a pass)` });
  const why = [out.dirty.length ? `${out.dirty.length} uncommitted / untracked file(s)` : null, out.out_of_scope.length ? `${out.out_of_scope.length} changed path(s) outside Scope` : null,
    ...out.tests.filter(x => !x.ok).map(x => `${x.name} exit ${x.code}${x.timed_out ? ` (timed out after ${x.timeout_min} min${x.suite ? `: ${x.suite.mode}${x.suite.files != null ? `, ${x.suite.done}/${x.suite.files} files done` : ''}` : ''})` : ''}`), ...out.problems].filter(Boolean);
  out.ok = !why.length;
  out.why = why.length ? why.join('; ') : null;
  return out;
}

// ---------- work-order W7 (PLAN 5.4 item 1): land in order, at `norn done` ----------
// A conflict with main used to be met at the landing, after the worker had gone: a resolve run read the branch cold, or the owner merged
// by hand. The worker that wrote the branch merges main best, while it has the context, so a DONE whose tip conflicts with main is
// refused - once: the second `norn done` passes (the marker in its result folder), so a worker that cannot merge is never trapped and
// the landing meets the conflict as before. A conflict with DONE work of another lane only gets a line: the deliverable lands after
// it (deliverables.mjs onRunDone records the automatic after). Any git failure refuses nothing.
const LAND_MARK = 'main-conflict.json';
/** landGate(spec, run, state, out, { git, fetch }) -> true = the DONE is refused (the files and what to do are printed) */
export function landGate(spec, run, state, out, { git = makeGit(), fetch = true } = {}) {
  const wt = spec.worktree;
  if (!wt || spec.readonly || spec.role === 'helper' || spec.kind === 'checkin' || !fs.existsSync(wt)) return false;
  const { main, remote } = DEFAULTS, ref = `refs/remotes/${remote}/${main}`, mark = path.join(resultDir(state, run), LAND_MARK);
  let tip, c;
  try {
    if (fetch) git(wt, ['fetch', '-q', remote, main], { allowFail: true });   // main as it is now; offline: as last fetched
    tip = git(wt, ['rev-parse', 'HEAD']).trim();
    c = landCheck(wt, tip, { git, ref, ahead: aheadOf(state, spec.lane, { cwd: wt, git, ref }) });
  } catch { return false; /* git could not answer (no HEAD, a broken worktree): the DONE goes on unchecked, the landing still meets a conflict */ }
  for (const a of c.after) out(`${run}: your tip conflicts with ${a.dlv} (lane ${a.lane}, DONE, not merged) in ${a.files.join(', ')}: it lands after ${a.dlv} (automatic after). Do not merge that branch into yours; once it lands, main brings its change.`);
  if (!c.main?.length || fs.existsSync(mark)) return false;
  fs.mkdirSync(path.dirname(mark), { recursive: true });
  fs.writeFileSync(mark, JSON.stringify({ at: new Date().toISOString(), tip, files: c.main }) + '\n');
  out(`${run} DONE refused (once): your tip ${tip.slice(0, 7)} conflicts with ${remote}/${main} in ${c.main.join(', ')}. No result written. merge ${remote}/${main}, then done: "git merge ${remote}/${main}", resolve, test, commit, "norn done" (a second "norn done" is not refused).`);
  return true;
}

/** the run's start HEAD when it lies on the lane line (base, the merge base if any, is its ancestor; it is HEAD's), else null */
function sinceOf(worktree, since, base) {
  if (!since) return null;
  const anc = (a, b) => { try { gitRun(worktree, ['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
  return (!base || anc(base, since)) && anc(since, 'HEAD') ? since : null;
}

/** one line of a Done check's evidence (Agents, the feed, the resume prompt) */
export const testLine = x => `${x.name} exit ${x.code}${x.counts ? `, ${x.counts.pass} pass ${x.counts.fail} fail` : ''}${x.suite ? ` (${suiteLine(x)})` : ''}`;
/** a gate job's mode, files and time: "gate: changed, 6 files, 41 s" (a cut run: "209/227 files"); dash/widgets.mjs dodTest says the same */
const suiteLine = x => `gate: ${x.suite.mode}${x.suite.files == null ? '' : `, ${x.suite.done < x.suite.files ? `${x.suite.done}/` : ''}${x.suite.files} file${x.suite.files === 1 ? '' : 's'}`}${x.ms != null ? `, ${Math.round(x.ms / 1000)} s` : ''}`;

/** the resume prompt of a failed Done check: the evidence and what to do with it */
export function dodPrompt(d, brief) {
  return [`Norn's Done check failed on your branch (${d.why}). Your DONE does not count until Norn's own check is green:`,
    ...d.dirty.map(p => `- uncommitted / untracked: ${p}`), ...d.out_of_scope.map(p => `- changed outside the brief's Scope: ${p}`),
    ...(d.scope_added_why ? [`- Scope entries added since the queue that do not count: ${d.scope_added.join(' ')} (${d.scope_added_why})`] : []),
    ...d.tests.map(x => `- ${x.ok ? 'green' : 'RED'}: \`${x.cmd}\` ${testLine(x)} (log ${x.log})`), ...d.problems.map(p => `- ${p}`),
    'Fix each one in this worktree (commit your work; revert what the brief\'s Scope does not allow; make the tests green - never loosen one), then end with `norn done` as before.',
    'If the Scope or the Tests line itself is wrong, say so and end with `norn done --outcome stopped --why "Done check: <why>"`: the brief\'s owner widens the Scope with a `Scope+:` line, which the check reads when it runs.',
    ...(brief ? [`Your brief: ${brief}`] : [])].join('\n');
}
