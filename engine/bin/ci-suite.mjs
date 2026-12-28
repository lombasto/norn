#!/usr/bin/env node
// Run the node suite and fail only on a red NOT listed in tests/KNOWN-REDS.txt.
// usage: node engine/bin/ci-suite.mjs [--known F] [--concurrency N] [--file-cap S] [--pulse S] [--shard-late MIN] [--gate-wait MIN]
//   [--changed BASE [--max N|all] [--plan]] [--windows | --node26] [--shard K/N [--times F]] [--json F [--census]] [glob ...]
//   (default: tests/KNOWN-REDS.txt, 3, FILE_CAP_S, PULSE_S, 18, GATE_WAIT_MIN, "tests/*.test.mjs", --max 20, tests/ci-times/<platform>.json).
//        node engine/bin/ci-suite.mjs --join GLOB --shards N [--known F] [--json F]
//   --pulse S prints a pulse line every S seconds while files run (lib/cisuite.mjs pulseLine: the running files, memory, the processes)
//   and, on Windows, a `ci-suite: tcp` line (lib/tcpcount.mjs tcpLine: the machine's TCP sockets by state, the pid and the TIME_WAIT port with the most).
//   --changed BASE runs only the matched files the change BASE...HEAD touches (lib/cisuite.mjs pickTests: the
//   fast PR job; the full suite runs after the merge and nightly); --max N caps the files picked only for importing a changed file, the
//   rest named as left to the full suite; --max all = no cap (pr.yml, DEC-a-713: a green PR must mean a green main).
//   --json F writes one time row per file (lib/cisuite.mjs timeRow: wall_ms, cases_ms, outside_ms, cases) to F; --census adds per file
//   the git and node processes it started (git_procs, node_procs: censusEnv), the children per spawn site (sites: { "<engine module>" |
//   "tests": n }) and those run under jobguard (jobguard: censusCount). The census costs time: ci.yml runs it on a dispatch only.
//   --shard K/N runs only shard K's time-balanced share of the files picked (lib/ciShards.mjs planShards over --times, a main run's
//   ci-times artifact); its --json report adds the shard, the files picked and its reds. --join GLOB reads every shard report GLOB matches and fails
//   when a shard is missing or a picked file ran in no shard or in two, then judges all their reds at once (ciShards joinShards); its
//   --json writes the shards' time rows as one file (the ci-times-<os> artifact). --plan prints the pick's files=, shards=, matrix= lines,
//   its Windows share's wfiles=, wshards=, wmatrix= and its Node-26-only share's nfiles=, nshards=, nmatrix= (GITHUB_OUTPUT: pr.yml
//   shards a large pick, ciShards prShards; wshards=0 starts no Windows job, nshards=0 no Node 26 job) and runs nothing. --windows keeps only
//   the Windows share (ciShards windowsTests: the files on WINDOWS_TESTS and, with --changed, the test files the change edited or added;
//   pr.yml's windows job), --node26 only the Node-26-only ones (NODE26_TESTS: its node26 job).
// The suite is one `node --test` per matched file, N at a time, plus a reporter that writes the reds; the SERIAL
// files (smoke and the speed files with a load-red wall-clock bound) then run alone (DEC-78, DEC-b-582). CI and the merge lanes call this script: it is the one home of the suite command.
// exit 0 = no new red, 1 = a new red, a file that left a process alive or one past the wall cap, or a browser that did not start in the
// warm-up's two tries (no browser file started: BROWSER RED; named on stdout), 2 = usage / the suite produced no result.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseKnown, judge, suiteEnv, pickTests, nameStatusOf, isBrowserTest, timeRow, pulseLine, pulseProgress, pulseAlarm, suiteWarning, machineProcs, endSurvivors, deathProcs, deathFlight, CENSUS_PRELOAD, censusEnv, censusCount } from '../lib/cisuite.mjs';
import { procsNaming, leakAfter } from '../lib/testprocs.mjs';
import { killTree } from '../lib/killtree.mjs';
import { treeOf } from '../lib/kills.mjs';
import { listProcsAsync } from '../lib/strays.mjs';
import { tcpCount, holder, tcpLine } from '../lib/tcpcount.mjs';
import { acquireGate, GATE_WAIT_MIN } from '../lib/gatelock.mjs';
import { holdJob, procList } from '../lib/jobguard.mjs';
import { lendJobguard } from '../lib/bounded.mjs';
import { mkScratch, tempEnv } from '../lib/scratch.mjs';
import { parseShard, planShards, timesOf, joinShards, exitName, noBrowserLine, prShards, WINDOWS_TESTS, windowsTests, winShards, node26Tests, node26Shards } from '../lib/ciShards.mjs';

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib');
const REPORTER = pathToFileURL(path.join(LIB, 'ci-reporter.mjs')).href;
const fwd = s => s.split('\\').join('/');
const argv = process.argv.slice(2), globs = [];
// CI-HANG-B7F6833: the per-file wall cap - a file that has not exited by then is a hang: its process tree is killed, its output so
// far printed and the suite fails naming it (a watchdog that turns a hang into a named red, well under the CI job's 60 min)
const FILE_CAP_S = 600;
// CI 47077236880: a runner lost mid-suite keeps no log but what streamed live: a pulse a minute names what ran when it went
const PULSE_S = 60;
// CI 49834181214 / 49926132863: shard 2/4 hit the 25 min job limit without a pulse warning. The slowest good shard took 15.5 min.
let shardLate = 18;
let known = 'tests/KNOWN-REDS.txt', conc = '3', capS = FILE_CAP_S, pulseS = PULSE_S, gateWait = GATE_WAIT_MIN, changed = null, max = null, json = null, census = false;
let shardArg = null, times = `tests/ci-times/${process.platform}.json`, plan = false, joinGlob = null, shardsN = null, windows = false, node26 = false;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--known') known = argv[++i];
  else if (argv[i] === '--gate-wait') gateWait = Number(argv[++i]);
  else if (argv[i] === '--changed') changed = argv[++i];
  else if (argv[i] === '--max') { const v = argv[++i]; max = v === 'all' ? Infinity : v == null || v === '' ? NaN : Number(v); }
  else if (argv[i] === '--concurrency') conc = argv[++i];
  else if (argv[i] === '--json') json = argv[++i];
  else if (argv[i] === '--census') census = true;
  else if (argv[i] === '--shard') shardArg = argv[++i] ?? '';
  else if (argv[i] === '--times') times = argv[++i];
  else if (argv[i] === '--plan') plan = true;
  else if (argv[i] === '--windows') windows = true;
  else if (argv[i] === '--node26') node26 = true;
  else if (argv[i] === '--join') joinGlob = argv[++i];
  else if (argv[i] === '--shards') shardsN = Number(argv[++i]);
  else if (argv[i] === '--file-cap') capS = Number(argv[++i]);
  else if (argv[i] === '--pulse') pulseS = Number(argv[++i]);
  else if (argv[i] === '--shard-late') shardLate = Number(argv[++i]);
  else if (argv[i].startsWith('--')) { console.error(`ci-suite: unknown flag ${argv[i]}`); process.exit(2); }
  else globs.push(argv[i]);
}
if (!globs.length) globs.push('tests/*.test.mjs');
if (!(capS > 0)) { console.error('ci-suite: --file-cap needs a number of seconds > 0'); process.exit(2); }
if (!(pulseS > 0)) { console.error('ci-suite: --pulse needs a number of seconds > 0'); process.exit(2); }
if (!(shardLate > 0)) { console.error('ci-suite: --shard-late needs a number of minutes > 0'); process.exit(2); }
if (!(gateWait >= 0)) { console.error('ci-suite: --gate-wait needs a number of minutes >= 0'); process.exit(2); }
if (max != null && !changed) { console.error('ci-suite: --max needs --changed BASE'); process.exit(2); }
if (max != null && !(max >= 0)) { console.error('ci-suite: --max needs a number of files >= 0 or all'); process.exit(2); }
if (json === undefined || json?.startsWith('--')) { console.error('ci-suite: --json needs a file'); process.exit(2); }
if (census && !json) { console.error('ci-suite: --census needs --json F'); process.exit(2); }
if (changed === undefined || changed?.startsWith('--')) { console.error('ci-suite: --changed needs a base ref'); process.exit(2); }
const shard = shardArg == null ? null : parseShard(shardArg);
if (shardArg != null && !shard) { console.error(`ci-suite: --shard needs K/N with 1 <= K <= N, got "${shardArg}"`); process.exit(2); }
if (plan && !changed) { console.error('ci-suite: --plan needs --changed BASE'); process.exit(2); }
if (plan && shard) { console.error('ci-suite: --plan plans the shards, --shard runs one: not both'); process.exit(2); }
if (plan && windows) { console.error('ci-suite: --plan prints the Windows share itself (wfiles=): not with --windows'); process.exit(2); }
if (plan && node26) { console.error('ci-suite: --plan prints the Node 26 share itself (nfiles=): not with --node26'); process.exit(2); }
if (windows && node26) { console.error('ci-suite: --windows and --node26 are two jobs\' shares: not both'); process.exit(2); }
if (!times || times.startsWith('--')) { console.error('ci-suite: --times needs a file'); process.exit(2); }
if ((joinGlob == null) !== (shardsN == null)) { console.error('ci-suite: --join GLOB and --shards N go together'); process.exit(2); }
if (joinGlob != null && (!joinGlob || joinGlob.startsWith('--') || !(Number.isInteger(shardsN) && shardsN >= 1))) { console.error('ci-suite: --join needs a glob of the shard reports and --shards a number >= 1'); process.exit(2); }

let list;
try { list = parseKnown(fs.readFileSync(known, 'utf8')); } catch (e) { console.error(`ci-suite: ${e.message}`); process.exit(2); }
// ci-shards S1: the join of one run's shard reports, one place for every shard's reds; it runs no test file
if (joinGlob != null) {
  const found = fs.globSync(fwd(joinGlob)).sort(), reports = [];
  for (const f of found) { try { reports.push(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (e) { console.error(`ci-suite: ${f}: ${e.message}`); process.exit(2); } }
  const j = joinShards(reports, shardsN, list), rs = reports.filter(r => r?.shard?.n === shardsN).sort((a, b) => a.shard.k - b.shard.k);
  console.log(`ci-suite join: ${reports.length} report(s) for ${shardsN} shard(s), ${rs[0]?.picked?.length ?? 0} file(s) picked`);
  for (const r of rs) console.log(`shard ${r.shard.k}/${shardsN}: ${r.files.length} file(s) in ${(r.wall_ms / 1000).toFixed(0)} s, exit ${r.exit}`);
  if (j.slowest) console.log(`slowest shard: ${j.slowest.k}/${shardsN}, ${(j.slowest.wall_ms / 1000).toFixed(0)} s (${j.slowest.files} file(s))`);
  for (const f of j.listed) console.log(`listed red: ${f.file} :: ${f.name} (shard ${f.shard})`);
  for (const k of j.fixed) console.log(`listed red now passes (remove it): ${k.file} :: ${k.name}`);
  for (const f of j.fresh) console.log(`NEW RED: ${f.file} :: ${f.name} (shard ${f.shard})`);
  for (const f of j.leaks) console.log(`LEAK RED: ${f.file} :: ${f.name} (shard ${f.shard})`);
  for (const f of j.hangs) console.log(`HANG RED: ${f.file} :: ${f.name} (shard ${f.shard})`);
  for (const b of j.browser) console.log(`BROWSER RED: ${noBrowserLine(b)} (shard ${b.shard})`);
  for (const e of j.errors) console.log(`JOIN RED: ${e}`);
  console.log(`ci-suite join: ${j.listed.length} listed red(s), ${j.fresh.length} new, ${j.leaks.length} leak(s), ${j.hangs.length} hang(s), ${j.errors.length} join error(s)`);
  if (json && rs.length) {
    const rows = rs.flatMap(r => r.files).sort((a, b) => a.file.localeCompare(b.file)), { platform, node, concurrency, census: c } = rs[0];
    fs.mkdirSync(path.dirname(path.resolve(json)), { recursive: true });
    fs.writeFileSync(json, JSON.stringify({ platform, node, concurrency, census: c, files: rows }, null, 1) + '\n');
    console.log(`ci-suite join: ${rows.length} time row(s) written to ${json}`);
  }
  process.exit(j.ok ? 0 : 1);
}
// DEC-78 / DEC-b-582: a file whose row has a wall-clock bound that was red under load goes here with the run's id (it runs alone,
// concurrency 1, after the parallel set, so its bound measures the file, not the runner); a row that only counts (reads, process
// starts) stays in the parallel set. Both phases feed ONE red report and ONE exit code.
const SERIAL = new Set([
  'smoke.test.mjs', // DEC-78: its < 60 s budget
  'ledger-speed.test.mjs', // 48031761908 48036554342 48043210270 48269254329
  'records-speed.test.mjs', // 47906944386 48221242785
  'strip-speed.test.mjs', // 48168018564
  'agents-speed.test.mjs', // 47927055539
  'auth-vendor.test.mjs', // 48390129123: its real request (a node child, 5 s) read null 35 s into a loaded shard
]);
let files = [...new Set(globs.flatMap(g => fs.globSync(fwd(g))).map(fwd))].sort();
// win-pick S1: the paths the diff BASE...HEAD changed (--changed only); a picked test file among them joins the Windows share (ciShards windowsTests)
let touched = [];
if (!files.length) { console.error(`ci-suite: no test file matches ${globs.join(' ')}`); process.exit(2); }
// browser-failfast S2: { exe, files } once the browser warm-up failed twice (the browser files this run did not start), else null
let nobrowser = null;
// the --json report: the time rows, and for the join (ciShards joinShards) the shard, every file picked before the split, the reds, the exit
const report = ({ picked, rows = [], fails = [], leaks = [], hangs = [], quiet = [], exit = 0, wallMs = 0, broken }) => {
  if (!json) return;
  fs.mkdirSync(path.dirname(path.resolve(json)), { recursive: true });
  fs.writeFileSync(json, JSON.stringify({ platform: process.platform, node: process.version, concurrency: Number(conc), census, ...(shard ? { shard } : {}),
    wall_ms: Math.round(wallMs), exit, picked, fails, leaks, hangs, quiet, ...(broken ? { broken: broken.at, unrun: broken.unrun } : {}), ...(nobrowser ? { nobrowser } : {}), files: [...rows].sort((a, b) => a.file.localeCompare(b.file)) }, null, 1) + '\n');
  console.log(`ci-suite: ${rows.length} time row(s) written to ${json}`);
};
if (changed) {
  let diff;
  try { diff = execFileSync('git', ['diff', '--name-status', '--relative', `${changed}...HEAD`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
  catch (e) { console.error(`ci-suite: git diff ${changed}...HEAD failed: ${String(e.stderr || e.message).trim()}`); process.exit(2); }
  // pick-lists S1: --name-status, so the pick also knows the paths a folder listing sees change (added, removed, both sides of a rename)
  const { changed: paths, listed } = nameStatusOf(diff);
  touched = paths;
  const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  // pr-pick S1 (DEC-a-794): --max all is the pull request pick, the whole import graph; a number (or the default 20) is the worker's one level
  // the tracked files a `// loads:` header matches (W9A: a folder load is an import of its loader); listed only when a module has one
  const listing = () => execFileSync('git', ['ls-files'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, maxBuffer: 64 * 2 ** 20 }).split('\n').map(fwd).filter(Boolean);
  const graph = max === Infinity, p = pickTests(paths, files, read, max ?? 20, null, { graph, files: listing, listed });
  console.log(`ci-suite: ${paths.length} file(s) changed since ${changed}${listed.length ? ` (${listed.length} added, removed or renamed)` : ''}: ${p.run.length} test file(s) picked${graph ? ' (whole import graph)' : ''}`);
  if (p.left.length) console.log(`ci-suite: ${p.left.length} more import a changed file, left to the full suite after the merge: ${p.left.join(' ')}`);
  if (!p.run.length) { console.log('ci-suite: no test file to run'); if (plan) planLines([]); report({ picked: [] }); process.exit(0); }
  files = p.run;
}
// ci-shards S1 / pr-windows S1 / ci-node26 S2: pr.yml's plan job reads these lines into its outputs; the shards it starts pick the same files
// from the same base sha. An empty pick still runs one ubuntu shard (its report says so); a pick with no Windows file (none on the list,
// none changed here) starts no windows job, one with no Node-26-only file no node26 job.
// win-pick S1: the Windows share's two reasons, counted apart (a listed file the PR also changed counts as on the list)
const winWhy = w => { const on = w.filter(f => WINDOWS_TESTS.has(f)).length; return `(${on} on the list, ${w.length - on} changed here)`; };
function planLines(files) {
  const n = prShards(files.length), w = windowsTests(files, touched), wn = winShards(w.length), v = node26Tests(files), vn = node26Shards(v.length), ks = k => `[${Array.from({ length: k }, (_, i) => i + 1)}]`;
  if (w.length) console.log(`ci-suite: ${w.length} Windows file(s) picked ${winWhy(w)}: ${w.join(' ')}`);
  if (v.length) console.log(`ci-suite: ${v.length} Node-26-only file(s) picked: ${v.join(' ')}`);
  console.log(`files=${files.length}\nshards=${n}\nmatrix=${ks(n)}\nwfiles=${w.length}\nwshards=${wn}\nwmatrix=${ks(wn)}\nnfiles=${v.length}\nnshards=${vn}\nnmatrix=${ks(vn)}`);
}
if (plan) { planLines(files); process.exit(0); }
// pr-windows S1 / win-pick S1: the windows job's share, the picked files main's Windows shards have turned red on alone (ciShards
// WINDOWS_TESTS) and the picked ones this change edited or added
if (windows) {
  files = windowsTests(files, touched);
  console.log(`ci-suite: ${files.length} Windows test file(s) of the pick ${winWhy(files)}`);
  if (!files.length) { report({ picked: [] }); process.exit(0); }
}
// ci-node26 S2: the node26 job's share, the picked files whose rows run only on Node 26 (ciShards NODE26_TESTS)
if (node26) {
  files = node26Tests(files);
  console.log(`ci-suite: ${files.length} Node-26-only test file(s) of the pick`);
  if (!files.length) { report({ picked: [] }); process.exit(0); }
}
const picked = files;
if (shard) {
  // the times of a main run on this OS: a file not in the table (or no table) weighs the mean, so a stale table skews the balance, never the set
  let t = {};
  try { t = timesOf(JSON.parse(fs.readFileSync(times, 'utf8'))); } catch (e) { console.log(`ci-suite: no times table ${times} (${e.code ?? e.message}): every file weighs the same`); }
  const p = planShards(files, t, shard.n), mine = p.shards[shard.k - 1];
  console.log(`ci-suite: shard ${shard.k} of ${shard.n}: ${mine.files.length} of ${files.length} files, ~${Math.round(mine.ms / 1000 / Math.max(1, Number(conc) || 1))} s expected`);
  if (!mine.files.length) { report({ picked }); process.exit(0); }
  files = mine.files;
}
// NORN-DOD-GATE-FAST: the files to run and one `done` line per finished file (lib/dod.mjs gateProgress: a timed-out Done check names
// how far it got, e.g. 209/227)
console.log(`ci-suite: ${files.length} test file(s) to run`);
let parFiles = files.filter(f => !SERIAL.has(path.basename(f))), serFiles = files.filter(f => SERIAL.has(path.basename(f)));
// fair-slots 5a: one heavy gate per machine (gatelock.mjs) - a second full suite waits for the first, then runs (never fails on it)
const gate = await acquireGate({ what: `ci-suite ${globs.join(' ')}`, waitMs: gateWait * 60e3, say: l => console.log(`ci-suite: ${l}`) });
if (!gate.held) console.log(`ci-suite: no machine gate lock taken (${gate.why})`);
// a ci-suite started from inside a test must run its files (no NODE_TEST_CONTEXT), and a calling run's identity stays out (suiteEnv);
// a project gate its files start runs under this suite's gate lock (META_GATE_HELD)
const childEnv = { ...suiteEnv(process.env), ...gate.env };
const tmp = mkScratch('ci-');
// what a file made goes when the file is done, the suite's folder at its end (NORN_KEEP_TMP=1 keeps both); one still held stays in
// Norn's temp folder (lib/scratch.mjs). A removal that fails is no red: the leak check is what judges a file
const drop = (...ps) => { if (process.env.NORN_KEEP_TMP !== '1') for (const p of ps) try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 }); } catch { /* still held */ } };
const preload = census ? path.join(tmp, 'census-preload.cjs') : null;
if (preload) fs.writeFileSync(preload, CENSUS_PRELOAD);
// fair-slots 5b / 6b: nothing a test file starts outlives the suite. Windows: the suite holds itself in a Job Object (jobguard.mjs,
// KILL_ON_JOB_CLOSE) before the first file, so every process born below it - detached supervisors, headless Edge, orphans whose parent
// already exited - dies when the suite ends however it ends (exit, crash, a hard kill of this process: its hold sees the exit). Any
// platform: an exit before the files are done (a throw, SIGINT / SIGTERM / SIGHUP) kills every process naming the suite's temp dir.
const running = new Map(), started = performance.timeOrigin;
let filesDone = false, doneN = 0;
// process.exit need not flush a queued write. A closed runner pipe must not change the exit code.
const warnAtExit = (title, text) => { try { fs.writeSync(1, suiteWarning(title, text) + '\n'); } catch { /* no reader left */ } };
process.on('exit', () => { if (!filesDone) for (const p of procsNaming([tmp])) killTree(p.pid); drop(tmp); });
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => {
  console.error(`ci-suite: ${s}: stopping, the test processes are killed`);
  warnAtExit('stopped', `${s}: ${pulseProgress({ t0: started, now: Date.now(), running, done: doneN, total: files.length })}`);
  process.exit(130);
});
if (process.platform === 'win32') { const j = await holdJob(process.pid, { name: `meta-ci-suite-${process.pid}-${Date.now()}` }); if (j.error) console.log(`ci-suite: no job object (${j.error}): a hard kill of the suite leaves its test processes`); }
// META-TEST-PROCS (DEC-219, SPEC 9.6 PR-14; Jest's --detectOpenHandles, made a hard check): each test file runs as its own
// `node --test` with its own temp dir (TEMP / TMP / TMPDIR), so every temp state it makes - and every process it starts there -
// names that dir. When the file is done, a process whose command line still names it is that file's leak: the file fails, naming
// the pids (never a listed red: KNOWN-REDS cannot hold it), and the suite kills them. 11-13: 22 supervisor + fake-executor pairs.
// inbox-hang S1 (CI 48181076613: inbox-live sat to the cap after its rows with nothing named) is why this listing was built; that hang was
// not this case but a folder watcher on the fixture's deleted state folder (engine/lib/watchdir.mjs). Under the runner's default isolation
// a grandchild that inherits the file subprocess's stdout holds the runner's pipe after that subprocess ended, and names no temp dir
// (fixture ci-suite-held/runner-held.test.mjs). So the cap names, from the listing its kill then
// walks: the runner's tree, and every process born since the file started whose parent is gone (Windows keeps an orphan's dead parent
// pid, POSIX hands it to init) with its tree, less another running file's tree - an orphan's own file cannot be told; and whether the
// file's test subprocess had ended. A hang stays red: this only says what held it.
const runners = new Map();
const tail2 = p => p.split(/[\\/]+/).filter(Boolean).slice(-2).join('/');
// a command line's head, every absolute path cut to its last two parts: no home path or user name in a CI log
const cmdHead = cmd => { const s = String(cmd || '').replace(/"((?:[A-Za-z]:)?[\\/][^"]*)"|(?<![\w.\\/])((?:[A-Za-z]:)?[\\/][^\s"]*)/g, (m, q, u) => tail2(q ?? u)).replace(/"/g, '').replace(/\s+/g, ' ').trim(); return s.length > 120 ? `${s.slice(0, 120)}...` : s; };
// fixci-pr767 (CI 48216033130, user `runner`): the last two parts of a home path still name the user (Users/<user>), and a process's
// words can carry either - so the whole HANG line has the home dir cut to ~ and the user name to <user>, any case, either slash.
const userName = (() => { try { return os.userInfo().username; } catch { return ''; /* a uid with no passwd entry (a container): no user name to cut, the home dir still is */ } })();
const reOf = s => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/(\\\\|\/)+/g, '[\\\\/]+'), 'gi');
const scrub = s => [[os.homedir(), '~'], [userName, '<user>']].reduce((t, [v, to]) => v ? t.replace(reOf(v), to) : t, s);
// inbox-hang S3: the probe's lines joined with " / ", one line in the log. Over SAID_CUT it keeps the first line and the end (whole lines
// from the end that fit: the last sample is the one to read), not the start only; S2's 600 cut a 3-sample text at its first sample
const SAID_CUT = 1500;
const saidCut = text => {
  const ls = text.split(/\s*\n\s*/).map(l => l.replace(/\s+/g, ' ')).filter(Boolean), all = ls.join(' / ');
  if (all.length <= SAID_CUT) return all;
  const first = ls[0].length > SAID_CUT / 2 ? `${ls[0].slice(0, SAID_CUT / 2)}...` : ls[0];
  let i = ls.length; while (i > 1 && first.length + ls.slice(i - 1).join(' / ').length + 9 <= SAID_CUT) i--;
  const end = ls.slice(Math.max(i, 1)).join(' / ');
  return `${first} / ... / ${end || `...${all.slice(-(SAID_CUT - first.length - 12))}`}`;
};
const heldAt = (pid, f, t0, ps, others) => {
  if (!ps.length) return 'the process listing at the cap failed';
  const now = Date.now(), byPid = new Map(ps.map(p => [p.pid, p])), tree = treeOf(pid, ps).filter(p => byPid.has(p.pid)), mine = new Set(tree.map(p => p.pid));
  const elsewhere = new Set(others.flatMap(o => treeOf(o, ps).map(p => p.pid)));
  const gone = p => { const par = byPid.get(p.ppid); return !par || (process.platform !== 'win32' && p.ppid === 1) || (par.created != null && p.created != null && par.created > p.created); };
  // POSIX lists a start time in whole seconds: a second of slack before the file's start
  const orphans = ps.filter(p => !mine.has(p.pid) && !elsewhere.has(p.pid) && p.created != null && p.created >= t0 - 1000 && gone(p)).sort((a, b) => a.created - b.created)
    .flatMap(o => treeOf(o.pid, ps)).filter(p => !mine.has(p.pid) && !elsewhere.has(p.pid) && (mine.add(p.pid), true));
  const sub = tree.find(p => p.ppid === pid && fwd(p.cmd).toLowerCase().includes(path.basename(f).toLowerCase())), all = [...tree, ...orphans];
  const one = p => `pid ${p.pid} ${p.name || '?'} ${p.created != null ? Math.round((now - p.created) / 1000) : '?'} s old "${cmdHead(p.cmd)}"${p.pid === pid ? ' [node --test]' : p === sub ? ' [subprocess]' : orphans.includes(p) && gone(p) ? ' [parent gone]' : ''}`;
  return `at the cap its test subprocess ${sub ? `was alive (pid ${sub.pid})` : 'had ended'}, alive under it: ${all.length ? all.slice(0, 12).map(one).join('; ') : 'nothing listed'}${all.length > 12 ? `; ${all.length - 12} more` : ''}`;
};
const runFile = (name, f, i) => new Promise(resolve => {
  // short names: git stops at Windows' 260 characters, and a test's repo sits below <temp>/norn/ci-X/p12/norn/<its own folder>
  const ft = path.join(tmp, `${name[0]}${i}`), out = `${ft}.jsonl`;
  fs.mkdirSync(ft); lendJobguard(ft);
  // the census dir sits beside the file's temp dir, never in it: a test that lists or cleans its TEMP sees nothing of the census
  const cd = `${ft}.census`;
  // inbox-hang S2: what the file's own process says holds it (tests/helpers/hangprobe.mjs), read at the cap; beside the temp dir, as the census
  const probe = `${ft}.probe`;
  if (census) fs.mkdirSync(path.join(cd, 'trace2'), { recursive: true });
  const t0 = Date.now();
  running.set(f, t0);
  console.log(`ci-suite: start ${f}`);
  const child = spawn(process.execPath, ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout',
    `--test-reporter=${REPORTER}`, `--test-reporter-destination=${out}`, f], { env: { ...childEnv, ...tempEnv(ft), NORN_HANG_PROBE: probe, ...(census ? censusEnv(childEnv.NODE_OPTIONS, fwd(preload), cd) : {}) }, windowsHide: true });
  const buf = [];
  child.stdout.on('data', d => buf.push(d)); child.stderr.on('data', d => buf.push(d));
  let hung = false, ended = false, held = false;
  // DEC-1088: its kills are receipted (kills.mjs: the calling run's state, else <temp>/norn/kills.jsonl)
  runners.set(f, child.pid);
  let atCap = '';
  // inbox-hang S1: the listing is taken BEFORE the kill (heldAt names what was alive), and the kill walks that same listing. S2: then what
  // the process itself said (CI 48208355532: no child alive, the hold was inside it), its lines joined with " / ", capped: one line in the log
  const cap = setTimeout(() => { hung = true; const ps = procList(); atCap = heldAt(child.pid, f, t0, ps, [...runners].filter(([g]) => g !== f).map(([, p]) => p));
    const said = saidCut((fs.existsSync(probe) ? fs.readFileSync(probe, 'utf8') : '').trim());
    atCap += said ? `; the process said: ${said}` : '; the process said nothing';
    killTree(child.pid, { killer: `ci-suite pid ${process.pid}`, reason: `${f}: no exit within the ${capS} s per-file cap` }, ps.length ? { list: () => ps } : {}); }, capS * 1000);
  // close-exit: 'close' waits for every holder of the file's stdout/stderr, so a grandchild that keeps them ended a file never (the
  // cap then killed a dead pid and no 'exit' came again: the shard sat to the job's 60 min timeout). Every exit arms a 5 s bound; past
  // it the file ends with its exit code, a LEAK names the held stdio, and our ends of the pipes are dropped. The cap is for no exit only.
  child.on('exit', (code, sig) => { clearTimeout(cap); setTimeout(() => { held = !ended; end(code, sig); child.stdout.destroy(); child.stderr.destroy(); }, 5000).unref(); });
  const end = (status, signal) => {
    if (ended) return; ended = true; clearTimeout(cap); running.delete(f); runners.delete(f); doneN++;
    const wall = Date.now() - t0;
    process.stdout.write(Buffer.concat(buf));
    console.log(`ci-suite: done ${f}`);
    const hang = hung ? { file: f, name: `no exit within the ${capS} s per-file cap (killed); ${scrub(atCap)}` } : null;
    const lines = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : null;
    const row = { ...timeRow(f, wall, lines ?? []), phase: name, ...(census ? censusCount(cd) : {}) };
    const fails = lines ? lines.filter(x => x.top == null)
      .map(x => ({ file: x.file ? fwd(path.relative(process.cwd(), x.file)) : f, name: x.name })) : hung ? [] : null;
    const { left, leak: alive } = leakAfter(f, ft);
    for (const p of left) killTree(p.pid, { killer: `ci-suite pid ${process.pid}`, reason: `${f}: left alive after the file (its command line names ${fwd(ft)})` });
    const stdio = held ? 'left its stdio still held 5 s after its exit (a process it started keeps the pipe open)' : null;
    const leak = alive || stdio ? { file: f, name: [stdio, alive?.name].filter(Boolean).join('; ') } : null;
    drop(ft, out, cd, probe);
    resolve({ f, status, signal, fails, leak, hang, row });
  };
  child.on('close', end);
});
const phase = async (name, c, files) => {
  console.log(`ci-suite: ${name} phase: ${name === 'serial' ? files.join(' ') : `${files.length} file(s)`}, concurrency ${c}`);
  // CI-47761405625: a file that wrote no result (its `node --test` could not start: 0xC0000142) ends the suite red whatever follows, and
  // on a runner that can start no process every later file fails the same way in ms: the first one stops the starts, the rest is unrun
  const t0 = Date.now(), res = [], todo = files.map((f, i) => [f, i]);
  let none = null;
  const worker = async () => { while (todo.length && !none) { const [f, i] = todo.shift(), r = await runFile(name, f, i); res.push(r); if (!r.fails) none ??= { ...r, flight: deathFlight({ running: [...running], browser: f => browserSet.has(f), now: Date.now() }) }; } };
  await Promise.all(Array.from({ length: Math.max(1, Number(c) || 1) }, worker));
  const status = Math.max(0, ...res.map(r => r.status ?? 1));
  console.log(`ci-suite: ${name} phase took ${((Date.now() - t0) / 1000).toFixed(2)} s (exit ${status})`);
  if (none) return { name, rows: res.map(r => r.row), broken: { at: { file: none.f, status: none.status, signal: none.signal }, unrun: todo.map(([f]) => f), flight: none.flight } };
  const quiet = res.filter(r => r.status !== 0 && !r.fails.length && !r.hang).map(r => r.f);
  return { name, status, quiet, rows: res.map(r => r.row), fails: res.flatMap(r => r.fails), leaks: res.map(r => r.leak).filter(Boolean), hangs: res.map(r => r.hang).filter(Boolean) };
};
// CI 44335427788: a fresh runner's first browser launch is slow (ubuntu: 25-36 s; two at once passed the 30 s DevTools wait). With a
// browser test in the run, one launch to the DevTools port and down goes first: the one-time cost lands here, measured, not on a
// test's clock. browser-failfast S2: a failed warm-up is tried once more on a new profile, the same 30 s (about 13 of 15 failed ones then
// came up). Twice failed, the runner has no browser: CI 48252200659 (main, branches.test red) and 48333516819 (PR #823, three reds in
// files it did not touch, one to the 600 s cap) each cost a rerun by hand and a reader. So no browser file starts, every other file runs
// and is judged, and ONE BROWSER RED line names the cause and fails the suite; the report's nobrowser lets the join count them as unrun.
const browserFiles = files.filter(f => isBrowserTest(fs.readFileSync(f, 'utf8'))), browserSet = new Set(browserFiles);
if (browserFiles.length) {
  const { findBrowser, warmBrowser } = await import('../lib/shot.mjs'), browser = findBrowser();
  for (let n = 1; browser && n <= 2; n++) {
    const w = await warmBrowser({ browser, tmp });
    console.log(`ci-suite: browser warm-up ${w.ms} ms (${browser.exe})${w.error ? `, failed: ${w.error}` : ''}`);
    if (w.ms > 5000 && !w.error && w.stderr) console.log(`ci-suite: the slow warm-up's browser stderr ends:\n${w.stderr}`);
    if (!w.error) break;
    if (n === 2) nobrowser = { exe: browser.exe, files: browserFiles };
  }
  if (nobrowser) { const out = new Set(browserFiles), keep = f => !out.has(f); files = files.filter(keep); parFiles = parFiles.filter(keep); serFiles = serFiles.filter(keep); }
}
// the pulse prints on time with the last finished process listing (a Windows listing can take longer than a pulse on a starved runner)
// and starts the next one; an empty listing while files run is a failed one (each running file's command line names the suite's temp dir).
// CI 48411212189 (ERR_NO_BUFFER_SPACE: a Windows machine out of ports) left no socket count: on Windows each tick also starts one netstat
// (never a second while one runs) and prints its tcp line when it returns, its pids named from the last finished listing
const t0 = Date.now(), NETSTAT = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'NETSTAT.EXE');
// CI 48447160960: a lost runner keeps no log but its annotations - a pulse that sees trouble (lib/cisuite.mjs pulseAlarm) also prints a
// ::warning when the trouble changes, at most 10 (GitHub shows 10 warnings a step), so the next lost shard names its file in the check run
let procsN = null, procs = [], machine = null, listing = false, counting = false, lastPulse = t0, alarmKey = null, alarms = 0;
const pulse = setInterval(() => {
  const tick = { t0, now: Date.now(), running: [...running], done: doneN, total: files.length, freeMem: os.freemem(), totalMem: os.totalmem(), procs: procsN, machine };
  console.log(pulseLine(tick));
  const alarm = pulseAlarm({ ...tick, last: lastPulse, pulseMs: pulseS * 1000, slowMs: capS * 500, shardStart: started, shardLateMs: shard ? shardLate * 60000 : Infinity }); lastPulse = tick.now;
  if (alarm && alarm.key !== alarmKey && alarms < 10) { console.log(alarm.line); alarms++; }
  alarmKey = alarm?.key ?? null;
  if (!listing) { listing = true; listProcsAsync().then(ps => { procs = ps; procsN = ps.length ? procsNaming([tmp], ps).length : null; machine = machineProcs(ps, Date.now()); listing = false; }); }
  if (process.platform === 'win32' && !counting) {
    counting = true;
    // a netstat that failed, timed out, could not start or gave text the parse threw on prints `not listed` (the error is the finding
    // the line reports); the suite never fails on its count and the next tick tries again
    const done = out => { let line; try { line = tcpLine({ t0, now: Date.now(), count: out == null ? null : tcpCount(out), who: pid => holder(pid, procs, [...runners]) }); } catch { line = tcpLine({ t0, now: Date.now(), count: null }); /* the parse threw: say not listed, the next tick counts again */ } console.log(line); counting = false; };
    try { execFile(NETSTAT, ['-anoq', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 64 << 20 }, (e, out) => done(e ? null : out)); } catch { done(null); /* netstat did not start: not listed */ }
  }
}, pulseS * 1000);
const runs = [];
if (parFiles.length) runs.push(await phase('parallel', conc, parFiles));
if (serFiles.length && !runs[0]?.broken) runs.push(await phase('serial', '1', serFiles));
const broke = runs.find(r => r.broken)?.broken;
if (broke) {
  // the one cause, named once; the machine's processes at that moment (or at the last pulse, when no listing can start) tell a leak
  // (one image by the hundred) from a runner fault
  const ps = await listProcsAsync();
  const unrun = [...broke.unrun, ...(runs.length === 1 && parFiles.length ? serFiles : [])], { file, status, signal } = broke.at;
  console.error(`ci-suite: ${file} wrote no result (exit ${exitName(status)}, signal ${signal}): no more files started, ${unrun.length} left unrun; ${broke.flight}; ${deathProcs({ ps, under: procsNaming([tmp], ps).length, last: machine, now: Date.now() })}`);
  report({ picked, rows: runs.flatMap(r => r.rows), exit: 2, wallMs: process.uptime() * 1000, broken: { at: broke.at, unrun } });
  process.exit(2);
}
filesDone = true;   // every file ended and its leftovers were swept (runFile)
clearInterval(pulse);
const fails = runs.flatMap(r => r.fails), j = judge(fails, list), leaks = runs.flatMap(r => r.leaks), hangs = runs.flatMap(r => r.hangs);
const quiet = runs.flatMap(r => r.quiet.map(f => `${f} (${r.name} phase)`)), exit = j.ok && !leaks.length && !hangs.length && !quiet.length && !nobrowser ? 0 : 1;
report({ picked, rows: runs.flatMap(r => r.rows), fails, leaks, hangs, quiet, exit, wallMs: process.uptime() * 1000 });
for (const f of j.listed) console.log(`listed red: ${f.file} :: ${f.name}`);
// a shard ran only its share: a listed red in another shard's file did not "pass" here; the join judges them over the union
if (!shard) for (const k of j.fixed) console.log(`listed red now passes (remove it): ${k.file} :: ${k.name}`);
for (const f of j.fresh) console.log(`NEW RED: ${f.file} :: ${f.name}`);
for (const f of leaks) console.log(`LEAK RED: ${f.file} :: ${f.name}`);
for (const f of hangs) console.log(`HANG RED: ${f.file} :: ${f.name}`);
if (nobrowser) console.log(`BROWSER RED: ${noBrowserLine(nobrowser)}`);
console.log(`ci-suite: ${j.listed.length} listed red(s), ${j.fresh.length} new, ${leaks.length} leak(s), ${hangs.length} hang(s)`);
for (const f of quiet) console.error(`ci-suite: ${f} exited non-zero with no red reported`);
// In run 49948279240 all six healthy jobs warned about system workers or the step shell. Require a checkout or temp path
// outside our ancestors and helper trees: a breakaway can lose its parent and still name the checkout.
if (shard) {
  let ps;
  try { ps = procList(); } catch { ps = []; /* a thrown listing gets the same warning as an empty one; keep the verdict */ }
  if (!ps.length) warnAtExit('end', 'the process listing failed');
  else {
    const helpers = ps.filter(p => p.ppid === process.pid && /^(ps|powershell\.exe|netstat\.exe|(?:meta|norn)-jobguard.*\.exe)$/i.test(p.name));
    const omit = new Set(helpers.flatMap(p => treeOf(p.pid, ps).map(c => c.pid)));
    const left = endSurvivors(ps, process.pid, started, [process.cwd(), tmp], process.platform, omit), now = Date.now();
    const one = p => `${scrub(p.name || '?')} ${Math.round((now - p.created) / 1000)} s old "${cmdHead(scrub(p.cmd || ''))}"`;
    if (left.length) warnAtExit('end', `${left.length} process(es) of this checkout or the suite's temp dir born during the suite still alive: ${left.slice(0, 5).map(one).join('; ')}`);
  }
}
process.exit(exit);
