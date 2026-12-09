// ci-shards S1: the CI suite in parallel shards. ci-suite --shard K/N runs a time-balanced share of the files it picked (planShards: the
// per-OS times table tests/ci-times/<platform>.json, a copy of a main run's ci-times-<os> artifact); every shard writes a report (its
// --json) and the join (ci-suite --join GLOB --shards N) fails when a shard is missing or a picked file ran in no shard or in two, then
// judges every shard's reds against KNOWN-REDS in one place. Pure: the runner is engine/bin/ci-suite.mjs.
import { judge } from './cisuite.mjs';

// a pull request's pick of more than PR_SHARD_FILES test files runs in PR_SHARDS shards (pr.yml): a hub change picks 300+ files (~12 min
// in one job), a small pick runs in ~1 min where a shard's own start (checkout, node, the Rust cache) would be the larger cost
export const PR_SHARD_FILES = 60, PR_SHARDS = 3;
/** the shard count of a pull request's pick of `files` test files */
export const prShards = files => files > PR_SHARD_FILES ? PR_SHARDS : 1;

// pr-windows S1: pr.yml runs on ubuntu, ci.yml's 4 Windows shards only after the merge, so a Windows-only red reached main through
// auto-merge (#528: dash-write-async S7, a 221 ms loop stall from os.hostname() per lock retry). A PR whose pick holds one of these files
// also runs those files (and only those) on windows-latest. The set, decided from data: every test file with a NEW / LEAK / HANG red in
// a Windows shard of main's ci.yml while that run's ubuntu jobs passed, 21 Nov - 9 Dec 2026 (the run ids beside each; 37 runs, most of
// them dashboard servers, workers and streams on a slow Windows runner), plus a short named list of files that drive locks, child
// processes, process liveness or the dashboard's async writes with no such red yet. Add a file here when main's Windows shards turn red
// on it alone; tests/ci-shards.test.mjs checks every entry is a test file that exists. win-pick S1: the second way in is the PR's own diff
// (windowsTests' changed): a picked test file the PR added or edited runs on Windows too, listed or not, so a fix to a Windows-only red in
// an unlisted file is proved on its PR (#778 changed post-exit-lost.test.mjs and its Windows jobs ran 44 listed files without it).
export const WINDOWS_TESTS = new Set([
  // the dashboard server's handlers, streams and workers (a stalled event loop, a slow worker start, an SSE timing)
  'adopt-dash', // 47296009694 47308536839 47314029243 47325401813
  'chat-controls', // 47333684887
  'chat-wake', // 48239602886
  'context-tab', // 47339998759
  'dash-async-census', // 46607474419 46914123503
  'dash-budgets', // 47302569548 47397158051 47466891083
  'dash-homes', // 47296009694 47308548521
  'dash-hotloops', // 47374502151
  'dash-lanes', // 47291418460
  'dash-latency', // 47254617636
  'dash-live', // 46681522862
  'dash-nav', // 46681522862 47143199996
  'dash-shell-1123', // 47308548521
  'dash-speedwatch', // 47231097056 47308536839 47351483105
  'dash-strip', // 47359625813
  'dash-sync', // 47308548521 47386958707
  'dash-token', // 47302569548 47308548521
  'dash-write-async', // 47541145262 (#528, fixed by #529)
  'docs', // 47296009694 47308536839
  'feed-activity-dash', // 47302569548
  'feed-sse', // 47296009694 47302569548 47308548521
  'home', // 47308536839
  'home-polish', // 47302569548
  'inbox-live', // 46700787490 47420374445
  'inbox-replies', // 47225477575
  'instructions-fast', // 47302569548 47308536839 47308548521
  'ledger-view', // 47308548521
  'norn-look', // 47308548521
  'profile-pick', // 47302569548
  'run-progress-dash', // 47466891083
  'runs-view', // 47296009694 47308536839
  'settings-models', // 47296009694 47302569548 47308536839
  'stage-model', // 47255526541 47473880391
  'workclass', // 47308536839 47308548521
  // child processes, kills, the merge queue, scans and builds that spawn
  'closure-scan', // 47035546662
  'dupdirs', // 47308536839
  'merge-first', // 48190373740
  'mergeq-batch', // 46621013342
  'outside-kills', // 47333684887
  'post-exit-lost', // 47921379100 48214747934 48230357949
  'queue-after', // 47220488580
  'records-speed', // 48221242785
  'rustbin', // 47341763753
  'tree-kill', // 47162164054
  // named, no Windows-only red yet: locks (a held / stale lock file, a pid check), the Job Object, process trees, async dash I/O
  'gatelock', 'mergelock', // lock files and their holders' liveness
  'killtree', 'jobguard-isolation', // a tree kill; KILL_ON_JOB_CLOSE and breakaway exist only on Windows
  'supervisor', // a run's whole process tree ends with it
  'dash-async', // no sync I/O on the request paths: the Windows-CI readFileSync stall it was written for
  // pr-windows S2: the files that start a real or fake browser and remove its profile themselves. On Windows a dir cannot go while a
  // process still holds a file in it, so a teardown that does not wait is an EPERM there only (the same class as dash-sync, inbox-live,
  // feed-activity-dash above). The page tests that open their browser through tests/helpers/cdp.mjs share one teardown, which cdp covers.
  'cdp', // 47584371051: its after hook's rmSync met a meta-cdp dir a fake browser still held (fixed by #545, proven by a hand-run ci.yml)
  'shot', // shot's own launch / closeBrowser / removeProfile, the code every browser teardown goes through
  'instructions', // launches its 390 px browser itself and kills its tree, then removeProfile, outside the shared helper
  'pair-page', // the same: its own launchBrowser, killProfileProcs, removeProfile, then an rmSync of the profile's parent
].map(n => `tests/${n}.test.mjs`));
/** the Windows share of a pick, in its order: the listed files and the ones the PR's diff `changed` (none without --changed: the list alone) */
export const windowsTests = (files, changed = []) => { const c = new Set(changed); return files.filter(f => WINDOWS_TESTS.has(f) || c.has(f)); };
// the Windows job's shard count: the whole set is ~15 min of Windows time (tests/ci-times/win32.json, concurrency 3: ~5 min wall), so a
// pick of more than WIN_SHARD_FILES of them runs in WIN_SHARDS jobs and the Windows leg ends with the ubuntu shards
export const WIN_SHARD_FILES = 15, WIN_SHARDS = 2;
/** the Windows shard count of a pull request's Windows share of `files` files: 0 = no Windows job */
export const winShards = files => !files ? 0 : files > WIN_SHARD_FILES ? WIN_SHARDS : 1;

// ci-node26 S2 (DEC-b-534 item 3, DEC-b-553): every PR and main check runs Node 24, the homes and nightly.yml's node26 job Node 26, so a
// row that runs only on Node 26 ran in no check before the nightly: 687a692e passed them all and turned the nightly red three days later.
// A PR whose pick holds one of these files also runs those files (and only those) on Node 26 (pr.yml's node26 job). Each entry names the
// guard that skips its rows below 26; add a file here when it gains such a guard. tests/ci-shards.test.mjs checks every entry exists.
export const NODE26_TESTS = new Set([
  'codetime', // :120 TIMED skips 12 rows unless v8.startCpuProfile takes a sampling interval (Node 26)
].map(n => `tests/${n}.test.mjs`));
/** the Node-26-only files of a pick, in its order */
export const node26Tests = files => files.filter(f => NODE26_TESTS.has(f));
/** the node26 job's shard count: 0 = no job; the set is one file, so one shard holds any pick of it */
export const node26Shards = files => files ? 1 : 0;

/** "K/N" -> { k, n } (1 <= k <= n), else null */
export function parseShard(s) {
  const m = /^(\d+)\/(\d+)$/.exec(String(s ?? '')), k = m && Number(m[1]), n = m && Number(m[2]);
  return m && k >= 1 && k <= n ? { k, n } : null;
}

/** a ci-times JSON (ci-suite --json: { files: [{ file, wall_ms }] }) -> { file: wall_ms } */
export const timesOf = j => Object.fromEntries((j?.files ?? []).filter(r => r?.file && Number(r.wall_ms) >= 0).map(r => [r.file, Number(r.wall_ms)]));

/**
 * files, times { file: ms }, n -> { shards: [{ files (sorted), ms }], mean }. Longest first onto the least-loaded shard (ties: the file name,
 * the lower shard), so every shard computes the same plan from the same inputs. A file with no time (new since the table) weighs the mean
 * of the timed ones (1 when none is timed: an even split by count).
 */
export function planShards(files, times, n) {
  const known = files.filter(f => times[f] != null), mean = known.length ? known.reduce((s, f) => s + times[f], 0) / known.length : 1;
  const w = f => times[f] ?? mean, shards = Array.from({ length: n }, () => ({ files: [], ms: 0 }));
  for (const f of [...files].sort((a, b) => w(b) - w(a) || a.localeCompare(b))) {
    const s = shards.reduce((a, b) => b.ms < a.ms ? b : a);
    s.files.push(f); s.ms += w(f);
  }
  for (const s of shards) { s.files.sort(); s.ms = Math.round(s.ms); }
  return { shards, mean: Math.round(mean) };
}

// joinShards' two checks, each pushing its findings onto errors. shardsPresent: one report per shard 1..n -> those reports, by shard
const shardsPresent = (reports, n, errors) => {
  const byK = new Map();
  for (const r of reports) {
    if (r?.shard?.n !== n) errors.push(`a report of shard ${r?.shard?.k ?? '?'}/${r?.shard?.n ?? '?'}, not of ${n} shards`);
    else if (byK.has(r.shard.k)) errors.push(`shard ${r.shard.k}/${n} reported twice`);
    else byK.set(r.shard.k, r);
  }
  for (let k = 1; k <= n; k++) if (!byK.has(k)) errors.push(`shard ${k}/${n} missing (no report: it did not run, or stopped before its end)`);
  return [...byK.values()].sort((a, b) => a.shard.k - b.shard.k);
};
// coverage: every shard picked the same files, and each of them ran in exactly one shard (none unpicked); a file a broken shard left
// unrun is in that shard's one error (joinShards), not one more each; one a shard with no browser did not start (nobrowser) is in that
// shard's BROWSER RED, and is still an error when another shard ran it (it was the first shard's share)
const coverage = (rs, n, errors) => {
  const picked = rs[0]?.picked ?? [], key = JSON.stringify(picked), ran = new Map(), unrun = new Set(rs.flatMap(r => r.unrun ?? []));
  const held = new Map(rs.flatMap(r => (r.nobrowser?.files ?? []).map(f => [f, r.shard.k])));
  for (const r of rs) if (JSON.stringify(r.picked) !== key) errors.push(`shard ${r.shard.k}/${n} picked another file list (${r.picked?.length} files, shard ${rs[0].shard.k}: ${picked.length})`);
  for (const r of rs) for (const { file } of r.files ?? []) ran.set(file, [...ran.get(file) ?? [], r.shard.k]);
  for (const f of picked) {
    const ks = ran.get(f) ?? [];
    if (held.has(f)) { if (ks.length) errors.push(`${f} ran in shard ${ks.join(', ')} but shard ${held.get(f)} lists it as not started (no browser)`); }
    else if (ks.length !== 1 && !(!ks.length && unrun.has(f))) errors.push(ks.length ? `${f} ran in shards ${ks.join(', ')}` : `${f} ran in no shard`);
  }
  const pickedSet = new Set(picked);
  for (const f of ran.keys()) if (!pickedSet.has(f)) errors.push(`${f} ran in shard ${ran.get(f).join(', ')} but was not picked`);
};

/** browser-failfast S2: the cause of a run whose browser warm-up failed twice (ci-suite's nobrowser: { exe, files }), its BROWSER RED line
 *  in the suite and, per shard, in the join. The 30 s is waitDevToolsPort's bound (engine/lib/shot.mjs). */
export const noBrowserLine = nb => `no browser on this runner: ${nb.exe} did not open its DevTools port in two starts (30 s each); ${nb.files.length} browser test file(s) not started`;

/** an exit status as printed: a Windows NTSTATUS (0xC0000142 = STATUS_DLL_INIT_FAILED, the process could not start) also in hex */
export const exitName = s => s > 0xffff ? `${s} = 0x${s.toString(16).toUpperCase()}` : String(s);

/**
 * The join of one run's shard reports (ci-suite --shard K/N --json: { shard: { k, n }, picked, files: [{ file }], fails, leaks, hangs,
 * quiet, exit, wall_ms }) against n shards and the KNOWN-REDS list -> { ok, errors, listed, fresh, fixed, leaks, hangs, slowest }.
 * errors: a shard missing or reported twice, a report of another N, a shard that picked another file list, a picked file that ran in no
 * shard or in two, a file run that was not picked, a shard that exited non-zero; a broken shard (broken: { file, status, signal }, a
 * file that wrote no result, and unrun: the files it then did not start) is one error naming that file. The reds are judged over the union (one KNOWN-REDS read).
 * browser: [{ shard, exe, files }], one per shard whose browser warm-up failed twice (nobrowser): its files count as not run by design and
 * its red exit is that one cause, not one more error.
 */
export function joinShards(reports, n, known) {
  const errors = [], rs = shardsPresent(reports, n, errors);
  coverage(rs, n, errors);
  for (const r of rs) if (r.broken) errors.push(`shard ${r.shard.k}/${n}: ${r.broken.file} wrote no result (exit ${exitName(r.broken.status)}, signal ${r.broken.signal}); ${r.unrun?.length ?? 0} file(s) left unrun`);
    else if (r.exit !== 0 && !r.nobrowser) errors.push(`shard ${r.shard.k}/${n} exited ${r.exit}`);
  for (const r of rs) for (const f of r.quiet ?? []) errors.push(`${f} (shard ${r.shard.k}/${n}) exited non-zero with no red reported`);
  const at = (r, x) => ({ ...x, shard: r.shard.k }), j = judge(rs.flatMap(r => (r.fails ?? []).map(x => at(r, x))), known);
  const leaks = rs.flatMap(r => (r.leaks ?? []).map(x => at(r, x))), hangs = rs.flatMap(r => (r.hangs ?? []).map(x => at(r, x)));
  const browser = rs.filter(r => r.nobrowser).map(r => ({ shard: r.shard.k, ...r.nobrowser }));
  const slowest = rs.reduce((a, b) => !a || b.wall_ms > a.wall_ms ? b : a, null);
  return { ok: !errors.length && j.ok && !leaks.length && !hangs.length && !browser.length, errors, listed: j.listed, fresh: j.fresh, fixed: j.fixed, leaks, hangs, browser,
    slowest: slowest && { k: slowest.shard.k, wall_ms: slowest.wall_ms, files: slowest.files?.length ?? 0 } };
}
