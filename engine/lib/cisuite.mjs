// META-GTP-CI 1: the CI suite judge (GT-PARITY-PLAN 2.11). tests/KNOWN-REDS.txt lists the reds CI tolerates, one per line:
// `<file> :: <test name or name prefix>`; the run fails only on a red that no line names. Pure but censusCount (reads a dir): the runner is engine/bin/ci-suite.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { globToRe } from './dlvgit.mjs';
import { noHousekeeping } from './bounded.mjs';

const fwd = s => s.split('\\').join('/');

// task-NORN-TEST-READS (DEC-a-648): a test file declares the non-JS repo files it reads (a workflow, a doc, a data file) in its leading
// comment block, `// reads: .github/workflows/*.yml, docs/x.md` (repo-relative globs, globToRe: ** = any directories, * = one segment,
// ? = one character). A pass made on main's pr.yml was reused for a changed pr.yml: no key and no pick saw the read. The ONE parser and
// matcher of it: testcache keyOf (the key), pickTests + testpolicy pickRun (the picks), testindex impactOf (`norn tests for`).
// W9A (PLAN-W9 3.2): the same parser reads a module's `// loads: engine/dash/routes/*.mjs`, the folder it imports by a computed path
// (folder.mjs loadFolder); importsOf takes the files it matches as imports of that module, so the picks and the key follow a folder load.
const headerOf = (re, text) => {
  const out = [];
  for (const l of String(text ?? '').split(/\r?\n/)) {
    if (!/^\s*(\/\/|#!|$)/.test(l)) break;
    const m = re.exec(l);
    if (m) out.push(...m[1].split(',').map(g => fwd(g.trim())).filter(Boolean));
  }
  return out;
};
/** the globs of a test file's `// reads:` lines: the comment lines (and blanks, a #! line) before its first code line only */
export const readsOf = text => headerOf(/^\s*\/\/\s*reads:(.*)$/, text);
/** the globs of a module's `// loads:` lines, read as readsOf reads its lines */
export const loadsOf = text => headerOf(/^\s*\/\/\s*loads:(.*)$/, text);
// pick-lists S1 (RM-b-73): a test that checks a LISTING of a repo folder (every engine/lib file in one code-areas.json row) turns red
// when a file is added, removed or renamed there, never on an edit. PRs #748 and #756 each added an engine/lib file, went green and
// turned main red: no pick saw tests/codemapgraph.test.mjs, and `// reads: engine/lib/**` would pick it for every edit (a hub). Such a
// test declares `// lists: engine/lib/**`, read as readsOf reads its lines; pickTests matches it against the listed paths only.
/** the globs of a test file's `// lists:` lines, read as readsOf reads its lines */
export const listsOf = text => headerOf(/^\s*\/\/\s*lists:(.*)$/, text);
/** `git diff --name-status` output -> { changed: the paths --name-only gives (a rename's new side), listed: the paths a folder listing
 *  sees change: added, deleted, copied (new side) and renamed (both sides) } */
export const nameStatusOf = text => {
  const changed = [], listed = [];
  for (const l of String(text ?? '').split(/\r?\n/)) {
    const [st, ...ps] = l.split('\t'), p = ps.map(fwd).filter(Boolean);
    if (!st || !p.length) continue;
    changed.push(p.at(-1));
    if (/^[ADR]/.test(st)) listed.push(...p); else if (st.startsWith('C')) listed.push(p.at(-1));
  }
  return { changed: [...new Set(changed)], listed: [...new Set(listed)] };
};
/** does a repo-relative file match one of the globs (readsOf) */
export const readsMatch = (globs, file) => globs.some(g => globToRe(g).test(fwd(file)));

/** Parse KNOWN-REDS text -> [{ file, name }]; `#` comments and blank lines are skipped; a line without ` :: ` throws. */
export function parseKnown(text) {
  const out = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.trim();
    if (!l || l.startsWith('#')) return;
    const at = l.indexOf('::');
    if (at < 0) throw new Error(`KNOWN-REDS line ${i + 1}: expected "<file> :: <test name>", got: ${l}`);
    out.push({ file: fwd(l.slice(0, at).trim()), name: l.slice(at + 2).trim() });
  });
  return out;
}

const names = (k, f) => k.file === f.file && (f.name === k.name || f.name.startsWith(k.name));
/**
 * fails: [{ file (repo-relative, forward slashes), name }] = the failing leaf tests of a run; known: parseKnown output.
 * Returns { listed, fresh, fixed, ok }: fresh = reds no line names (ok iff none); fixed = lines whose red did not occur.
 */
export function judge(fails, known) {
  const listed = [], fresh = [];
  for (const f of fails) (known.some(k => names(k, f)) ? listed : fresh).push(f);
  const fixed = known.filter(k => !fails.some(f => names(k, f)));
  return { listed, fresh, fixed, ok: fresh.length === 0 };
}

// The identity a calling Norn run (supervisor) or agent CLI puts in its children's env. The suite must be hermetic: 11-13 a worker's
// own META_RUN_ID / META_ROLE / META_STATE turned 4 CLI test files red and hung the suite (RUN-471 / RUN-477 / RUN-481 / RUN-505).
// Test knobs (META_UPDATE_GOLDEN, META_WALL_STEP_MS, META_TEST_*, ...) are not identity and pass through.
// MAIL-33: META_JOB (the worker's reap job: runs.mjs spawns inside it) and META_PARENT_RUN (a helper's depth-1 mark) are identity too.
// wt-reds: META_RESULT / META_RESULT_DIR (the worker's own result file): a fake executor a test spawns would write into it (or throw).
export const CALLER_ENV = ['META_RUN_ID', 'META_RUN_STATE', 'META_ROLE', 'META_STATE', 'META_PROJECT', 'META_SESSION_ID', 'META_RESUMES',
  'META_NOTES', 'META_JOB', 'META_PARENT_RUN', 'META_RESULT', 'META_RESULT_DIR', 'CLAUDECODE'];
// META-TEST-TRIM: git's auto maintenance (after a commit, fetch or push) is one more process per git write
// in the suite's temp repos and nothing under test; on Windows it cost ~1/4 of a git-heavy test (one merge queue test 70 s -> 54 s).
/** env -> the suite's env: without NODE_TEST_CONTEXT (a ci-suite started from a test runs its files) and without CALLER_ENV; git
 *  auto maintenance off (noHousekeeping). */
export const suiteEnv = env => {
  const e = noHousekeeping(Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'NODE_TEST_CONTEXT' && !CALLER_ENV.includes(k.toUpperCase()))));
  e.NORN_NO_TOOL_INSTALL = '1';   // DEC-a-810: a test file installs no slop tool from the network; slop-secrets owns the one real install
  return e;
};


// META-PR-FAST (RM-29) + pr-pick S1 (DEC-a-794): the test files a change touches. A test file is picked when (1) it changed, (2) its
// name starts with the stem of a changed module (engine/lib/mergeq.mjs -> mergeq.test.mjs, mergeq-remote-main.test.mjs), (3) it names a
// changed fixture's folder (`fixtures/<dir>`), (4) its `// reads:` header matches a changed file, or its `// lists:` header a listed
// one (added, removed or renamed: an edit leaves a folder's listing as it was), or (5) it imports a changed file.
// (1)-(4) are the close picks and always run. A test that starts the CLI, the dashboard server or another process does not import the
// code it tests: it declares that code with `// reads:` (e.g. `// reads: engine/lib/slop/**`), or no pick can see it.
// (5) differs by caller. A worker (testpolicy pickRun, dod; no option) takes ONE import level, most-changed-imports first, capped
// (max 20, its test budget), the rest named as left: through tests/helpers/tmp.mjs nearly every file reaches runs.mjs, so a closure
// picks most of the suite for a hub change, past a worker's 3 min (measured on PRs #11-#17: 79-157 files). The pull request job
// (ci-suite --max all -> { graph: true }) takes every test that reaches a changed file through the whole relative-import graph, any
// depth: one level let PR #332 (slop/host.mjs, reached by long-prompt.test.mjs two steps away) and #310 merge green and turn main
// red. A green PR must mean the tests that can see the change ran; a hub change running nearly the whole suite is that price.
// A module a `// loads:` header matches is an import of its loader at both depths. No path table, no name search, no hub list.
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
// META-CI-WORKCLASS R4 + test-diet S1: a browser (page) test file is one that imports norn shot's launcher or the CDP helper; ci-suite
// warms a browser for it, and policy.tests.browser = ci skips its browser tests in a lane run (tests/helpers/cdp.mjs skipWhy)
export const isBrowserTest = text => /shot\.mjs|helpers\/cdp\.mjs/.test(String(text ?? ''));
const norm = p => { const out = []; for (const s of p.split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return out.join('/'); };
const loadedOf = (file, text, files) => { const lo = loadsOf(text); return lo.length ? files().map(fwd).filter(f => f !== file && readsMatch(lo, f)) : []; };
/** the repo-relative files a module imports by a relative specifier (file: its repo-relative path; text: its source), and the files of
 *  files() (the repo's listing, asked for only when the module has a `// loads:` header) its loads globs match */
export const importsOf = (file, text, files = () => []) => {
  const dir = file.split('/').slice(0, -1).join('/');
  return [...new Set([...text.matchAll(IMPORT)].map(m => norm(`${dir}/${m[1]}`)).concat(loadedOf(file, text, files)))];
};
/** one import level: the files a module imports, and the files the modules it imports load (a loaded module counts with its loader, as
 *  if the loader imported it by name). read(f) -> text | null, files: as importsOf */
export const directOf = (file, text, read, files = () => []) => {
  const d = importsOf(file, text, files);
  return [...new Set(d.concat(d.flatMap(f => loadedOf(f, read(f), files))))];
};
const base = f => f.split('/').at(-1);
const stemOf = f => /\.m?js$/.test(f) && !f.startsWith('tests/') ? base(f).replace(/\.m?js$/, '') : null;
const fixtureOf = f => { const p = f.split('/'); return p[0] === 'tests' && p[1] === 'fixtures' && p.length > 3 ? `fixtures/${p[2]}` : null; };
/** changed: repo-relative paths; tests: the suite's test files (repo-relative); read(f) -> text | null; max: the importers' cap (Infinity
 *  = none); impact: a `norn tests index` impact.json, whose recorded readers of a changed file (NORN-IMPACT-READS) rank with the importers,
 *  under the cap; graph: an importer is any test whose relative imports reach a changed file at any depth (rank: the changed files it
 *  reaches), else a direct importer only (directOf: with the modules its imports load). files() -> the repo's files, which `// loads:`
 *  globs match: the changed files are always among them (a deleted loaded module is in the diff, not in the listing), and they are all
 *  one level needs; the graph needs the listing (an unchanged loaded module that imports a changed one). listed: the added, removed and
 *  renamed paths (nameStatusOf), which `// lists:` globs match.
 *  -> { run: the test files to run, sorted; left: the importers past the cap, sorted } */
export function pickTests(changed, tests, read, max = Infinity, impact = null, { graph = false, files = () => [], listed = [] } = {}) {
  const ch = new Set(changed.map(fwd)), ls = listed.map(fwd), stems = [...ch].map(stemOf).filter(Boolean), fx = [...ch].map(fixtureOf).filter(Boolean);
  const close = [], importers = [], mods = new Map(), texts = new Map();
  let all = null;
  const repoFiles = () => (all ??= [...new Set([...files().map(fwd), ...ch])]), src = f => { if (!texts.has(f)) texts.set(f, read(f)); return texts.get(f); };
  // each module read and parsed once; a file that cannot be read has no imports
  const imps = f => { if (!mods.has(f)) { const x = src(f); mods.set(f, x == null ? [] : importsOf(f, x, repoFiles)); } return mods.get(f); };
  const reach = (t, text) => { const seen = new Set(), todo = importsOf(t, text, repoFiles); while (todo.length) { const f = todo.pop(); if (!seen.has(f)) { seen.add(f); todo.push(...imps(f)); } } return [...seen]; };
  for (const t of tests.map(fwd)) {
    const name = base(t);
    if (ch.has(t) || stems.some(s => name === `${s}.test.mjs` || name.startsWith(`${s}-`))) { close.push(t); continue; }
    const text = read(t);
    if (text == null) continue;
    if (fx.some(k => text.includes(k))) { close.push(t); continue; }
    const rd = readsOf(text);
    if (rd.length && [...ch].some(f => readsMatch(rd, f))) { close.push(t); continue; }
    const li = ls.length ? listsOf(text) : [];
    if (li.length && ls.some(f => readsMatch(li, f))) { close.push(t); continue; }
    const n = (graph ? reach(t, text) : directOf(t, text, src, repoFiles)).filter(f => ch.has(f)).length + [...ch].filter(f => impact?.recorded?.[f]?.[t]).length;
    if (n) importers.push({ t, n });
  }
  importers.sort((a, b) => b.n - a.n || a.t.localeCompare(b.t));
  const cut = importers.slice(0, max).map(x => x.t);
  return { run: [...close, ...cut].sort(), left: importers.slice(max).map(x => x.t).sort() };
}

// RM-26 S0 (lean-suite SPEC 8): the per-file time row of `ci-suite --json`. lines: the file's ci-reporter lines; a `{ top, ms }` line is
// one finished top-level case. cases_ms = their sum; outside_ms = the rest of the file's wall (process start, imports, hooks, teardown).
/** (file, wall ms, reporter lines) -> { file, wall_ms, cases_ms, outside_ms, cases } */
export function timeRow(file, wallMs, lines) {
  const tops = lines.filter(x => x.top != null), cases = Math.round(tops.reduce((s, x) => s + (Number(x.ms) || 0), 0)), wall = Math.round(wallMs);
  return { file, wall_ms: wall, cases_ms: cases, outside_ms: wall - cases, cases: tops.length };
}
// CI 47077236880: the Windows job lost its runner 53 min into the suite and GitHub kept no log. ci-suite prints this line every --pulse S,
// so the live log of a lost runner still names the files running (longest first), the memory left and the process pile under the suite.
// CI-48960970015: the second 0xC0000142 shard death kept only the count under the suite, which cannot tell a leak (one image by the
// hundred outside the suite's temp dir: conhost.exe, msedge.exe) from a runner fault; so the pulse and the death line also name the
// machine-wide count and its top images, both from machineProcs.
/** (process listing [{ name }], when it finished ms) -> { n, top: 'conhost.exe 7, ...' (the 5 most), at } | null (empty: a failed listing) */
export function machineProcs(ps, at) {
  if (!ps.length) return null;
  const by = {}; for (const p of ps) by[p.name] = (by[p.name] ?? 0) + 1;
  return { n: ps.length, top: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, k]) => `${n} ${k}`).join(', '), at };
}
// ps rounds ages to seconds: even the step shell can look younger than the suite. Visit each listed parent at most once.
export function endSurvivors(ps, suitePid, started, roots, platform, omit = new Set()) {
  const parents = new Map(ps.map(p => [p.pid, p.ppid])), ancestors = new Set();
  for (let pid = suitePid; pid != null && !ancestors.has(pid); pid = parents.get(pid)) ancestors.add(pid);
  // Keep procsNaming's path segment boundary, but POSIX paths are case-sensitive and only the supplied PIDs count here.
  const dirs = roots.map(d => fwd(d).replace(/\/+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
  if (!dirs.length) return [];
  const namesRoot = new RegExp(String.raw`(?:${dirs.join('|')})(?![\w.~-])`, platform === 'win32' ? 'i' : '');
  return ps.filter(p => p.created > started && !ancestors.has(p.pid) && !omit.has(p.pid) && !/^\[.*\] <defunct>$/.test(p.cmd)
    && namesRoot.test(fwd(p.cmd || '')));
}
// A workflow command's message ends at a line end and reads % as an escape (actions/toolkit escapeData).
export const suiteWarning = (title, text) => `::warning title=ci-suite ${title}::${text.split('%').join('%25').split('\r').join('%0D').split('\n').join('%0A')}`;
// The signal handler can still say this much even before the first pulse, without a process listing.
export function pulseProgress({ t0, now, running, done, total }) {
  const min = ms => (ms / 60000).toFixed(1), rs = [...running].sort((a, b) => a[1] - b[1]);
  return `${min(now - t0)} min: ${rs.length} running${rs.length ? ` (${rs.map(([f, s]) => `${f} ${min(now - s)} min`).join(', ')})` : ''}, ${done} of ${total} done`;
}
/** { t0, now, running: [[file, startMs]], done, total, freeMem, totalMem (bytes), procs (count | null: the listing failed), machine (machineProcs) } -> one line */
export function pulseLine(o) {
  const { freeMem, totalMem, procs, machine } = o, gb = b => (b / 2 ** 30).toFixed(1);
  return `ci-suite: pulse ${pulseProgress(o)}, memory free ${gb(freeMem)} of ${gb(totalMem)} GB, ${procs == null ? 'processes not listed' : `${procs} process(es) under the suite${machine ? `, ${machine.n} on the machine (most: ${machine.top})` : ''}`}`;
}
// the death line's own listing cannot start when no process can (CI-48960970015: `the process listing failed too`), so it falls to the
// last pulse listing, its age named: a minute-old count still tells a pile of one image from a machine at its normal count
/** { ps (the death's own listing), under (its count under the suite), last (the last pulse's machineProcs | null), now } -> the death line's tail */
export function deathProcs({ ps, under, last, now }) {
  const m = machineProcs(ps, now);
  if (m) return `${m.n} process(es) on the machine, ${under} under the suite (most: ${m.top})`;
  return last ? `the process listing failed too; the last pulse listing, ${Math.round((now - last.at) / 1000)} s old: ${last.n} process(es) on the machine (most: ${last.top})`
    : 'the process listing failed too, and no pulse listing had finished';
}
// CI-52329968397: the third death could not say whether a headless Edge was up (its own listing cannot start, the last pulse's is up to
// a minute old), so the line also names the files in flight from the suite's own start times: no process is needed. It names, not blames.
/** { running: [[file, startMs]] (the others in flight), browser (file -> isBrowserTest), now } -> 'in flight: a (browser, 4.2 s), b' */
export function deathFlight({ running, browser, now }) {
  const rs = [...running].sort((a, b) => a[1] - b[1]);
  return `in flight: ${rs.length ? rs.map(([f, s]) => browser(f) ? `${f} (browser, ${((now - s) / 1000).toFixed(1)} s)` : f).join(', ') : 'no other file'}`;
}
// CI 48447160960 / 48367075740: shard 2/4 lost its runner twice (47, 48 min) and GitHub kept no step log, so the pulse lines went too.
// A lost job keeps its check run's annotations (the server's own "lost communication" one is there): the runner sends a workflow
// command's annotation as it reads it. So a pulse that sees trouble also prints a `::warning`, the pulse line in it: a file past the
// slow mark (half the file cap; the slowest green Windows file runs 2.7 min), the pulse itself late (3 periods: the suite's loop was
// starved), free memory under 15% or a late shard even with no slow file. key: the trouble without its numbers, not a warning each tick.
/** pulseLine's fields + { last (the previous pulse, ms), pulseMs, slowMs, shardLateMs } -> null (calm) | { key, line } */
export function pulseAlarm(o) {
  const { now, last, pulseMs, slowMs, running, freeMem, totalMem } = o, min = ms => (ms / 60000).toFixed(1), gb = b => (b / 2 ** 30).toFixed(1);
  const slow = [...running].sort((a, b) => a[1] - b[1]).filter(([, s]) => now - s > slowMs), late = now - last > 3 * pulseMs, low = freeMem < 0.15 * totalMem;
  const shardLate = now - (o.shardStart ?? o.t0) > o.shardLateMs;
  if (!slow.length && !late && !low && !shardLate) return null;
  const why = [...slow.map(([f, s]) => `${f} running ${min(now - s)} min`), ...late ? [`the pulse came ${Math.round((now - last) / 1000)} s after the last (every ${Math.round(pulseMs / 1000)} s: the suite was starved)`] : [],
    ...low ? [`memory free ${gb(freeMem)} of ${gb(totalMem)} GB`] : [], ...shardLate ? [`shard past ${o.shardLateMs / 60000} min`] : []];
  const key = [...slow.length ? [`slow ${slow.map(([f]) => f).join(', ')}`] : [], ...late ? ['late'] : [], ...low ? ['memory'] : [], ...shardLate ? ['shard late'] : []].join('; ');
  return { key, line: suiteWarning('pulse', `${why.join('; ')} - ${pulseLine(o)}`) };
}
// `ci-suite --census`: a `--require` preload (census-preload.cjs, written into the suite's temp dir) appends one line per node process
// (main thread) to the file NORN_CENSUS_NODE names; git writes one trace2 event file per process into the GIT_TRACE2_EVENT directory
// (git-config(1) trace2.eventTarget: a directory target). A CommonJS --require, not an --import: any --import makes node load the
// entry through the ESM loader, so `node chk.txt` (slop-fix.test.mjs's Done check) failed with ERR_UNKNOWN_FILE_EXTENSION under the
// census (CI 45728652472). The env a file's `node --test` gets for it: the caller's NODE_OPTIONS kept, a census preload of an outer
// suite (a ci-suite test running ci-suite --census) replaced, so each process lands in the innermost census only.
// RM-26 S6B-0 (census v2): the preload also wraps node:child_process (every thread) and appends one `{ exe, sub, site }` line per child
// it starts to spawn.jsonl beside the NORN_CENSUS_NODE file (the file's census dir): sub = git's subcommand (past -C / -c), site = the engine module below engine/ of the first stack frame
// that is not a git wrapper (bounded, dlvgit, gitfacts: their caller is the product path; SPEC-S6B work/spawnlog.cjs), else `tests`
// (a test file, a fixture helper, node's own test runner). A Windows boundedSync child is `jobguard run <ms> <cwd> "<exe> <args>"`: the
// line names the inner exe, `jg: true` (two process starts). exec routes through the exported execFile, so it is not wrapped again.
// Each line costs one stack capture and one append, on a census dispatch only.
function censusPreload() {
  const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), { isMainThread } = require('node:worker_threads');
  // its own fs references, taken before any test runs: a test that patches fs (dash-async-census.test.mjs counts sync fs calls per route)
  // never sees the census's appends (not appendFileSync: node's calls the exported writeFileSync, CI 45766140327)
  const { openSync, writeSync, closeSync, existsSync: exists } = fs;
  const append = (f, s) => { const fd = openSync(f, 'a'); try { writeSync(fd, s); } finally { closeSync(fd); } };
  const NODE = process.env.NORN_CENSUS_NODE;
  if (!NODE) return;
  if (isMainThread) try { append(NODE, `${process.pid}\n`); } catch { /* the count misses this process; the test still runs untouched */ }
  const LOG = path.join(path.dirname(NODE), 'spawn.jsonl');
  const WRAP = /\/engine\/lib\/(bounded|dlvgit|gitfacts)\.mjs:/, PRE = /census-preload\.cjs|\(node:|^at node:/;
  const site = () => {
    const lim = Error.stackTraceLimit; Error.stackTraceLimit = 64;
    const st = String(new Error().stack).split('\n').slice(1).map(x => x.trim().split('\\').join('/')).filter(x => !PRE.test(x));
    Error.stackTraceLimit = lim;
    const eng = st.filter(x => x.includes('/engine/')), pick = eng.find(x => !WRAP.test(x)) ?? eng[0];
    if (!pick) return 'tests';
    const m = pick.slice(pick.lastIndexOf('/engine/') + 8).match(/^[^:)]+/);
    return m ? m[0] : 'tests';
  };
  const subOf = (exe, args) => {
    if (!/(^|[\\/])git(\.exe)?$/i.test(exe)) return null;
    for (let i = 0; i < args.length; i++) { const a = String(args[i]); if (a === '-C' || a === '-c') { i++; continue; } if (!a.startsWith('-')) return a; }
    return null;
  };
  const unJg = (exe, args) => {
    if (!/jobguard/i.test(path.basename(exe)) || args[0] !== 'run') return null;
    const t = String(args[3] ?? '').match(/"[^"]*"|\S+/g) || [];
    return { exe: (t[0] || '').replace(/"/g, ''), args: t.slice(1).map(x => x.replace(/^"|"$/g, '')) };
  };
  const log = (file, args) => {
    try {
      // exec hands execFile the whole command line as its file (shell: true): its first word is the exe
      const f0 = String(file), cl = /\s/.test(f0) && !exists(f0) ? f0.trim().split(/\s+/) : null;
      const e0 = cl ? cl[0].replace(/^"|"$/g, '') : f0, a0 = cl ? cl.slice(1) : Array.isArray(args) ? args : [], j =unJg(e0, a0), e = j ? j.exe : e0, a = j ? j.args : a0;
      append(LOG, JSON.stringify({ exe: path.basename(e.split('\\').join('/')), sub: subOf(e, a), site: site(), ...(j ? { jg: true } : {}) }) + '\n');
    } catch { /* the census misses this child; the child still starts below, as without the census */ }
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']) {
    const orig = cp[name];
    cp[name] = function (file, args, ...rest) { log(name === 'fork' ? process.execPath : file, name === 'fork' ? [file] : args); return orig.call(this, file, args, ...rest); };
  }
  const ex = cp.execSync;
  cp.execSync = function (cmd, ...rest) { const w = String(cmd).trim().split(/\s+/); log(w[0].replace(/^"|"$/g, ''), w.slice(1)); return ex.call(this, cmd, ...rest); };
  require('node:module').syncBuiltinESMExports();
}
export const CENSUS_PRELOAD = `(${censusPreload})();\n`;
/** (the caller's NODE_OPTIONS value, the preload's path, the file's census dir) -> the env entries a census run sets */
export const censusEnv = (nodeOptions, preload, dir) => ({ GIT_TRACE2_EVENT: path.join(dir, 'trace2'), NORN_CENSUS_NODE: path.join(dir, 'node.txt'),
  NODE_OPTIONS: [String(nodeOptions ?? '').replace(/\s*--require="[^"]*census-preload\.cjs"/g, '').trim(), `--require="${preload}"`].filter(Boolean).join(' ') });
/** the census dir -> { git_procs, node_procs, sites: { "<engine module>" | "tests": children started there }, jobguard: children run under jobguard } */
export const censusCount = dir => {
  // no trace2 dir / no node.txt / no spawn.jsonl: that file started no git / no node process / no child (the preload appends on demand)
  const t2 = path.join(dir, 'trace2'), nf = path.join(dir, 'node.txt'), sf = path.join(dir, 'spawn.jsonl');
  const spawns = fs.existsSync(sf) ? fs.readFileSync(sf, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];
  const sites = {};
  for (const x of spawns.map(x => x.site).sort()) sites[x] = (sites[x] ?? 0) + 1;
  return { git_procs: fs.existsSync(t2) ? fs.readdirSync(t2).length : 0, node_procs: fs.existsSync(nf) ? fs.readFileSync(nf, 'utf8').split('\n').filter(Boolean).length : 0,
    sites, jobguard: spawns.filter(x => x.jg).length };
};
