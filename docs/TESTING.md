# Testing in Norn

This is the one full copy of Norn's testing rules (owner ruling Q-32). Every other place points here: CLAUDE.md, each project's
RULES.md Testing section, the lane brief's `Tests:` line, the agent prompts and the hook's deny text. Change a rule here, not there.

The machine is shared. Several workers, merges and the dashboard run on it at once, so a test run costs every other run time.
The rules come from Kaner, Falk and Nguyen, *Testing Computer Software* (2nd ed.); "L" is a lesson number in the design notes
(state/norn/notes/test-governance/BOOK-LESSONS.md).

## The nine rules

| # | Rule | What it means for you | Source |
|---|---|---|---|
| T1 | **Tiers, not "run everything".** A test runs in the cheapest tier that can catch its bug. | In a run, only the tests of the files you changed (tier W). The full suite runs in CI or nightly, never in a lane. | L1, L4, L6; p. 143 |
| T2 | **A red ejects the lane, not the queue.** | A red in a merge batch bounces that one lane. A MERGE run tests its changed and conflicted files, not the world. | L2; p. 157 |
| T3 | **Correctness tests don't assert wall-clock time.** | Assert the work done (counts, calls, bytes). A real speed check goes to the nightly heavy tier against a measured baseline × tolerance, never a literal (ruling Q-34). | L17, L19, L38; p. 136 |
| T4 | **Load is a test condition, not an accident.** | A red under load that passes alone is a *load red*: report it, don't loop it. | L16, L18 |
| T5 | **Sometimes-reproducible failures are tracked, then ruled on.** | Load reds are counted per test. At 2 in 7 days the owner gets one question for that test (ruling Q-29). | L28, L31-L33 |
| T6 | **The tester reports, the owner decides.** | Every test alarm carries a recommended action and its alternatives. | L35, L40 |
| T7 | **Keep the battery lean.** | Prune duplicates and tests that cover nothing new, on measured evidence (coverage, mutant kill sets). | L7, L9, L11, L14 |
| T8 | **Feedback fast, report failures only.** | Tier W answers in minutes. | L25, L27 |
| T9 | **Untested is "unknown", not "pass".** | A skipped or quarantined test is a gap in the report, never a green. | L39 |

The book's "nothing to lose except computer time" (p. 142) does not hold on a shared machine; that is why T1 overrides it.

A row that reads a figure "of this week" places its data in the week itself: a fixed `now`, or a budget reset written around its data (tests/helpers/dash-fixture.mjs `fixture({ budget: { reset: localReset(t) } })`). The dashboard fixture's own week turns on the runner's Wednesday 08:00 local time, so data at "now minus an hour" falls out of it once a week (CI 48256110815).

No test installs a tool from the network: the runner sets NORN_NO_TOOL_INSTALL; a fixture keeps slop's tools off with tests/helpers/slop.mjs; one test owns each real install: tests/slop-secrets.test.mjs the scanner's (gitleaks), tests/code-graph-grade.test.mjs the grader's (the `grade` set).

## Tiers

| Tier | What runs | Where | When |
|---|---|---|---|
| **W: worker** | The light set (policy.tests): the test files that directly cover what you changed, through `norn tests run`; no browser tests, but for ONE browser test file your branch changed, once: `norn tests run --page <file>` | your run, local | while building |
| **L: landing** | The quick check: syntax plus the changed test files. A MERGE run: the changed and conflicted files' tests plus smoke (ruling Q-26) | the tick (code) or the MERGE run | each deliverable |
| **P: PR check** | slop, smoke, `node engine/bin/ci-suite.mjs --changed --max all` (.github/workflows/pr.yml): the changed files' tests, every test file whose `// reads:` header matches a changed file, and every test file that reaches a changed file through the whole import graph (any depth, through engine modules and tests/helpers), no cap (DEC-a-713, DEC-a-794: a green PR must mean a green main; a change to a hub such as runs.mjs runs nearly the whole suite). The PR check runs Node 24; a picked file whose rows run only on Node 26 (engine/lib/ciShards.mjs `NODE26_TESTS`: codetime's `TIMED` rows) also runs on its `node26` leg, on Node 26 (DEC-b-553) | GitHub runner | each PR |
| **B: batch / main** | The full suite in shards, Rust checks and smoke (.github/workflows/ci.yml) | GitHub runner, never local for norn | on main, nightly and on dispatch |
| **H: heavy** | Timing and speed checks (tests/heavy/*.test.mjs, outside the main suite's `tests/*.test.mjs`: dash-loop-delay, the S7 event-loop ceiling), 390 px browser walks, load tests (.github/workflows/nightly.yml); its `node26` job runs the whole suite on Node 26 with the read recorder's `--import` in NODE_OPTIONS, as `norn tests run` does on a machine, so a Node-version red shows in CI first (RM-a-91) | alone on the runner | nightly |

The owner makes the PR check's `slop` job a required status (Settings > Rules > Rulesets: "Require status checks to pass", check
`slop`); only that repository setting lets it hold a merge. engine/lib/slop/rules/README.md ("On a pull request") has the details.

The B tier's times (RM-26 S0): each ci.yml run uploads the artifact `ci-times-<os>` (the join's `--json`), one row per test file with
`wall_ms`, `cases_ms` (its top-level cases), `outside_ms` (the rest: start, imports, teardown) and `cases`. A dispatch is its own
concurrency group, and nothing cancels a running suite, so a baseline finishes. `gh workflow run ci.yml -f census=true` adds
`git_procs` and `node_procs` per file (ci-suite `--census`: git trace2 files and a node `--require` preload). The census costs time,
so it runs only on such a dispatch.

Shards (ci-shards S1): ci.yml runs the suite in time-balanced shards (Windows 4, ubuntu 2) and pr.yml runs a pick of more than 60
files in 3. `ci-suite --shard K/N` runs shard K's share (lib/ciShards.mjs: longest file first onto the least-loaded shard, from the
times table tests/ci-times/<platform>.json; a file not in it weighs the mean), and the join, `ci-suite --join GLOB --shards N`, fails
when a shard is missing or a file ran in no shard or in two, and lists every shard's reds in one place; the join job (`suite` in
ci.yml, `tests` in pr.yml) is the check to require. To run one shard by hand: `node engine/bin/ci-suite.mjs --shard 2/4 [glob ...]`
(without a glob it is a quarter of the full suite: CI's job, and a run's hook refuses it). To refresh the times table, copy a green main run's artifact over it:
`gh run download <run id> -n ci-times-windows-latest -D <tmp>`, then copy `<tmp>/ci-times.json` to tests/ci-times/win32.json (and
`ci-times-ubuntu-latest` to linux.json). A stale table only skews the balance; it never changes which files run.

Windows on a PR (pr-windows S1): pr.yml runs on ubuntu, so a red seen only on Windows used to surface after the merge, in ci.yml's
Windows shards. A PR's Windows share also runs, and only it, on windows-latest (the `windows` job, 1 shard, 2 over 15 files;
`ci-suite --windows`), and `tests` joins its reports too; a pick with none starts no Windows job. The share has two ways in
(lib/ciShards.mjs `windowsTests`): a test file the PR itself changes (added or edited) always runs on Windows, so a fix to a
Windows-only red is proved on its own PR (win-pick S1); and a picked file on the list `WINDOWS_TESTS`: every test file main's
Windows shards turned red on while that run's ubuntu jobs passed (the run ids are beside each entry), plus a few named files that drive
locks, child processes, process liveness or the dashboard's async writes, and every file that starts a browser and removes its profile
itself (a held profile is an EPERM on Windows only). When main's Windows shards go red on a file alone, add it there: it then runs on
every PR that picks it, not only on one that changes it.

ci.yml's `rust` job builds norn-hook, norn-code and norn-jobguard once per OS (RM-26 S2), through rustbin `ensurePart` as pr.yml does,
with the store's bin/ cached by the parts' sources, and runs norn-code's cargo test, fmt and clippy in that build's target dir. Each
shard restores the same cache, so its ensurePart and the suite's `test.before(rustReady)` find the binaries and build nothing (on a
cache miss they build them). The `rust` job's ubuntu leg also saves the slop check's locked tools (ESLint, ast-grep, gitleaks), which the PR
check's `slop` job restores: GitHub gives a pull request its own caches and main's, never another PR's, so a cache that PRs share is saved here.
The `smoke` job in ci.yml runs `norn smoke` and `tests/guide.test.mjs`. A failed leg fails `suite`, so the CI watch sees it (Q-b-218).
On a push, `rust` and `smoke` run on Windows and ubuntu. Both add macOS only nightly and on dispatch because GitHub can leave several runs in a row without a macOS runner.
A macOS `rust` leg that GitHub never gave a runner (cancelled after 15 min with no step; `needs.rust.result` reads `abandoned`) is not
run, not red: `suite` passes it with a `::warning::` that names the gap (ciwatch `legVerdicts`). GitHub's run page still calls that
run `failure`; the CI watch reads the run's jobs once and calls it green with the gap, clearing an older red, and STATUS says
`CI main: green <sha> <age> (macOS not checked on <sha7>: GitHub gave no runner)` (RM-5). Any other macOS end that is not success fails `suite`.

## The run budget: policy.tests (ruling Q-28, test-diet S1)

One policy, `policy.tests`, sets what a claude run (worker, MERGE, check-in, resumed) may test. It shows in Settings (agents /
rounds); the scope hook enforces it at each test command and the run-end Done check follows it. Briefs say "Tests: light
(policy.tests)" instead of naming page tests. The Tests tab's **Run time** view shows each run's test time against its wall time.

| Setting | Default | What it does |
|---|---|---|
| `mode` | `light` | `light`: only the test files that directly cover what you changed (your changed test files, then per changed module its own test, else one named after it, else one that imports it). `changed`: every test file touching the change (ci-suite's pick). `off`: no tests in a run; CI runs them. |
| `run_budget_min` | 3 | The test wall time a run may spend, from its own transcript. Past it the hook refuses the next test command: stop testing and finish. Past it a `norn tests run <files>` still runs when every file it names is either the first run of a test file the brief's `Tests:` line names (no `norn tests run` result of this run yet; RM-35, owner Q-28) or a file that FAILED earlier in the same run, for the run's ONE rerun (DEC-a-651 Q4); one command may hold both, and the first run of a named file spends no rerun. `--changed`, a file the Tests line does not name, a file that passed and a second rerun are refused; the refusal names the one command that still passes. The Done check keeps its own clock inside it: what it could not start is left to CI (unknown, not a pass, not red). 0 = no budget. |
| `browser` | `ci` | Browser (page) tests do not run in a run: `norn tests run` skips them, a direct `node --test` of such a file is refused. CI runs them. One exception: `norn tests run --page tests/<file>.test.mjs` runs ONE browser test file the branch changed (against the merge base, as `--changed`) with its browser tests on, once per run, red or green; it also passes past the test budget while unspent and spends no rerun (a red page file is a failed file: the one rerun reruns it, browser off). The Done check still skips browser tests. `allow` lets a run start them all (then `--page` changes nothing). |
| `full_suite` | `deny` | The hook refuses a full suite in every run, even when a hand-off asks for "one full suite". The full suite is `node engine/bin/ci-suite.mjs` without `--changed`, `node --test tests/`, bare `pytest` or `pytest tests`, `npm test`. |

- **Node tests in a run go through `norn tests run`.** It runs each file on an empty META_ROOT through the machine's test-result
  cache: a file another run already passed on the same content (the file, everything it imports, the node version) in the last
  day is reused, and one running now in another run is waited for, never started twice. A direct `node --test` or
  `ci-suite --changed` is refused with the `norn tests run` command to use. A red run names each red row, one
  `red: <file> :: <row title>` line per row, in the lines before its closing `tests run:` line, so the closing lines alone say what failed.
- **A `test cache: <n> time row(s) not recorded` line on stderr is not a red.** The cache keeps two time logs beside its results,
  `log.jsonl` and `cases.jsonl`. When a backup or scan program holds one of them open, Norn keeps the rows in the process, writes
  them with the next append or at the end of the command, and says this line for the rows it could not write. The verdicts and
  the exit code are unchanged.
- **A pass carries the repo files its test read.** `norn tests run` records the files read and the folders listed through node's
  fs by the test process and its node children (a killed child included), inside the repo but not `.git/`, `node_modules/`, the
  top-level `state/` or a git-ignored file, and stores them with their hashes beside the pass. A pass is reused only when it has
  that record and none of it changed; otherwise the file runs again and the line that says so names the changed path; a file listing git cannot give (3 tries) is an
  error, never a guess, and stores nothing. The
  `// reads:` header below stays: it feeds the key and the picks (`--changed`, the PR pick, `norn tests for`). `norn tests index`
  turns the record into read edges too: a non-code file (a prompt, a preset, a schema, a doc) that a stored pass younger than a day
  read lists that test in impact.json, with its basis (`recorded`, the pass's key and age) that `norn tests for` prints;
  the lane picks use them: `--changed` ranks them with the importers (under the cap of 20: a worker's `norn tests run --changed`
  keeps it, to stay inside the run's test budget; the PR job has no cap), the light pick runs each one. The PR
  pick (GitHub CI, no machine cache) has no recorded edges. Code files keep their import edges only. Not recorded: a
  child that is not node (git, cargo, norn-code, a browser), a node child started without its parent's env, and a probe that
  reads nothing (`existsSync`, `statSync`).
- **A test that reads a repo file it does not import declares it.** The cache key holds only the file and the modules it reaches,
  so a test that asserts on a workflow, a doc or a data file it reads with fs would be reused on a stale pass when that file
  changes (and no pick would run it). Declare such files in the test file's leading comment, before its first code line:
  `// reads: .github/workflows/*.yml, docs/TESTING.md` (repo-relative globs split on commas: `**` any directories, `*` within
  one segment, `?` one character; several lines add up). The matched files join the key, `--changed` and the PR pick run the
  test when one changes, and `norn tests for <file>` names it. A test that starts the CLI, the dashboard server or another process does not import the code it tests: it declares that code with `// reads:` (tests/done-slop.test.mjs: `// reads: engine/lib/slop/**`), or no pick sees a change to it (PR #332, DEC-a-794).
- **A test that checks a folder's listing declares it.** A test that asserts on what a repo folder holds (every engine/lib file in
  one code-areas.json row, every `pages/*-acts.mjs` module) turns red when a file there is added, removed or renamed, never when
  one is edited; `// reads: engine/lib/**` would pick it for every edit (a hub, refused). It says `// lists: engine/lib/**` in the
  same leading comment, with the same globs: the PR pick (`git diff --name-status` of its range) and `--changed` (against the merge
  base, plus the untracked files) run it when a listed path, an added, removed or either side of a renamed one, matches. The Done
  check, which knows no status, counts a changed path HEAD does not hold or the tree lost. tests/reads-headers.test.mjs finds the
  tests whose code lists a repo folder (`readdirSync`, `git ls-files`) and asks for a header that covers it, or a reason on its
  list (PRs #748 and #756 each added an engine/lib file and turned main red on tests/codemapgraph.test.mjs).
- **A content grep over the tree runs in every pick.** A row that reads the text of every engine/ or docs/ file (a retired name is
  gone, a key has a reader) turns red on an edit anywhere, which no import or listing pick sees. The ones under 2 s live in
  tests/repo-greps.test.mjs, which says `// reads: **` and so is picked by every change, beside tests/lint.test.mjs and
  tests/layout.test.mjs (the whole-tree checks of tests/reads-headers.test.mjs). A file whose every row reads one shared walk
  stays whole and says `// reads: **` itself: tests/lane-state-guard.test.mjs and tests/tmpdir-guard.test.mjs.
- **A module that loads a folder declares it.** A module imported by a computed path (engine/lib/folder.mjs `loadFolder`: a
  command or route module registers by being in its folder) is in no import line, so no pick and no key would see it. The
  module that loads the folder says so in its leading comment, beside where a test says `// reads:`, and with the same globs:
  `// loads: engine/dash/routes/*.mjs`. The tracked files it matches are imports of that module: the worker's pick counts them
  at the loader's level (a test that imports the loader runs when one changes), the PR pick and the cache key follow them
  through the whole graph, and tests/reads-headers.test.mjs fails on a `// loads:` glob that matches no tracked file.
- This replaces TEST-GOVERNANCE S3's share budget (25 % warn / 50 % stop of the run's wall time, budgets.jsonl).

## Load reds and reruns

- A browser, timing or load-sensitive test that fails: rerun that one file **once, alone**.
  - It passes alone: it is a load red. Report it as such (test id, machine load if known) and move on.
  - It fails alone: it is a real red. Fix it or report it.
- To look into a red, `NORN_KEEP_TMP=1` keeps the temp folders of the test file or the suite; each folder has a `reap.json` that lists the
  processes its end stopped. Delete the folders when you are done: the clean-up takes them after a day.
- Never loop a test, never a third run of the same red in one run, never a longer timeout to get it green.
- A row with a wall-clock bound that was red under load moves to the suite's serial phase (`SERIAL` in engine/bin/ci-suite.mjs, with
  the red run's id; DEC-78, DEC-b-582) before a quarantine is asked for.
- A new row with a time bound (an assert that an elapsed time is under a fixed number) is refused by tests/time-bounds.test.mjs. Its
  `SPEED` list is today's rows and only shrinks: lower its line in the commit that takes a row out. A row that proves a time limit
  ends a wait goes on `LIMIT`, with the limit it proves.
- A `BROWSER RED` (the suite's browser warm-up failed twice, so no browser test file started) is a runner fault: rerun the job once.
  Two in 7 days is T5's question.
- A `HANG RED` is a test file whose process did not exit within the 600 s per-file cap (ci-suite killed it). Its line names what was
  alive under the file and, for a file that loads the probe (every browser test file, through tests/helpers/cdp.mjs), what the process
  said 5, 60 and 300 s after its rows. `idle 0 ms` with an `fs_event <folder> active unref` row is a folder watcher on a deleted folder
  (engine/lib/watchdir.mjs); a ref'd handle is named as what it is; "the process said nothing" means the file does not load
  tests/helpers/hangprobe.mjs. Read the line before a rerun: a rerun that passes keeps no trace of it.
- If the job loses its log, check its annotations: `ci-suite pulse` warns when trouble changes (a slow file, a late pulse, low memory or a shard past `--shard-late MIN`, default 18), `ci-suite stopped` names the signal and progress, and `ci-suite end` lists processes born during the shard that still run and name the checkout or the suite's temp directory (excluding the suite, its ancestors and its helper trees) or says the listing failed.
- Before checkout, each Windows shard in ci.yml records Defender's product, engine and signature versions and limits updates to
  file shares (the runner has none). After the suite it compares versions. A `Defender changed during the job` warning means
  the machine may already have started an update when the job began, or the setting no longer holds.
- A red naming `ERR_NO_BUFFER_SPACE`, `ENOBUFS` or `EADDRINUSE` on a connect is a Windows machine out of ports (16,384) or socket
  buffers: read that shard's `ci-suite: tcp` lines before the test. The process after `most:` and the listener of the `TIME_WAIT`
  port are the suspects. A lost machine keeps no log, so the lines are read on jobs that ended.

## Flaky tests and quarantine (ruling Q-29)

- After 2 load reds of one test in 7 days, the owner gets ONE Inbox question for that test: quarantine it for 14 days, open a fix
  lane, rerun it when the machine is idle, or ignore. (The ledger and the question are stage S5.)
- The quarantine list is tests/KNOWN-REDS.txt, one line per tolerated red, with its owner and why. A quarantine line also names
  its ruling and its expiry; past the expiry it no longer tolerates the red. The list only shrinks: a fixed red is removed in the
  fixing commit.

## Waiting on a test

Wait on the command's exit, with a timeout. Never poll its log with `tail -f`, an `until grep` loop or `Get-Content -Wait`: such a
watcher never exits and outlives your run. If you need one, bound it (`timeout N`, `grep -m1`, a counted loop).

## Commands

| Need | Command |
|---|---|
| The test files that cover a source file (node, pytest, cargo; from `norn tests index`), with the runner command per group | `norn tests for engine/lib/testcmd.mjs` |
| One node test file (or a few), kept off the live state, through the machine's test cache | `norn tests run tests/<file>.test.mjs` |
| The tests that directly cover the files your branch changed (policy.tests.mode picks them; node runs, pytest / cargo are named with their command) | `norn tests run --changed` |
| One pytest file | `python -m pytest tests/test_<module>.py -q -p no:cacheprovider` |
| What trimming command logs would save on a project's recorded runs, and the output-trim gate (below, "Output replay") | `norn tests output-replay --project P` |
| The per-test times of a project's CI runs into the case log now, not at the next tick (below, "Test times from CI") | `norn tests ci-sync --project P` |

Project-specific details (the interpreter, META_ROOT, the temp-folder helpers) live in the project's CLAUDE.md or RULES.md, which
point back here.

## Impacted tests: pytest and cargo (RM-a-55)

`norn tests index` writes one index (`<state>/tests/cases.json`, `impact.json`) for every runner a repo has; each case and each test
row names its `runner` (`node:test`, `pytest`, `cargo`). The tick starts it for a pytest suite as for a node:test one (a cargo index, once
made by hand, is kept at HEAD). engine/lib/testimpact.mjs finds the pytest and cargo part:

- **Discovery.** pytest: the files `test_*.py` / `*_test.py`, their module-level `test*` functions and the `test*` methods of `Test*`
  classes (nested too), id = the pytest node id (`file::Class::test_x`). cargo: every `#[test]` / `#[<path>::test]` function in a
  non-excluded .rs file, named by its module path as libtest names it (`water::tests::first`).
- **Impact.** A test covers a source file when the test's file reaches it through the code graph's import edges
  (docs/code-graph.md, its reader only); a pytest file also through the `conftest.py` files above it. A Rust `mod` edge is taken only
  down the test file's own module tree: a crate root it reaches (`lib.rs`) does not pull in every module of the crate. A Python
  package `__init__.py` reached only by its implicit `package-init` edge (a test imports `pkg.a`, so the package's `__init__.py` runs) is covered
  but is a leaf: what it re-exports is not pulled in. One a test imports itself (`from pkg import B`) is walked as usual. Each source
  lists its tests nearest first. Every test row says `basis: 'inferred'` (static imports); `measured` is kept for a coverage report,
  not built. impact.json carries the graph's commit (`graph`), or `graph: { na: why }` when the graph cannot be had.
- **Commands per group.** pytest: one `<python> -m pytest <node ids>` per pytest root (the folder of the nearest pytest.ini /
  pyproject.toml / tox.ini / setup.cfg). `<python>` is the project's own interpreter: the first word of its merge gate command when
  that is a python, else its `.venv`'s, else the `python` on PATH; the output says which (`pytest runs on ... (from ...)`). cargo: `cargo test -p <crate>` with `--test <x>` for an integration test, `--bin <x>`,
  `--lib`, or the file's module path as the filter (a filter is a substring: it can run more than the file), in the workspace folder.
- **Picks.** `norn tests run --changed` and the Done check's light set take per changed source the nearest `IMPACT_LIMITS.light_per`
  (1) covering tests, plus every changed test file; mode `changed` takes all of them. `norn tests run` runs node:test files only:
  the pytest / cargo groups are printed with their command, and the Done check runs them as commands in their folder.
- Thresholds (testimpact.mjs `IMPACT_LIMITS`): `light_per` = 1.
- Known limits: a test that drives code through a subprocess or reads files at run time has no import edge, so it is not inferred;
  the `native` edge to a Rust extension and `__init__.py` files a test imports make the full sets large.
- Measured (a replay of the last 30 merged branches of a mono-repo, 24 of them changing sources and tests, 795 edited test files of
  1579): the full set holds 746 of the edited tests (94 %), the light set 120 (15 %); full set size p50 / p90 / max 509 / 1172 / 1269
  (before the `package-init` leaf rule: 829 / 1238 / 1432, the same 746 hits). `light_per` 2 or 3 for pytest raised the light hits to
  19 % / 22 % but the light set's median from 6 to 11 / 13, so it stays 1.
- **Per-test time (pytest).** Norn never runs pytest on its own for times: the merge queue's batch gate and the Done check's jobs
  (runGate, engine/lib/mergeq.mjs) append `--junitxml=<temp>/norn/norn-junit-*/junit.xml -o junit_family=xunit1` to the child's
  `PYTEST_ADDOPTS` (after any value already set, which stays as it is), read the file after exit with engine/lib/junit.mjs (one row
  per node id: the params of a parametrized test summed, a skipped case left out) into the machine's case log `cases.jsonl` with the
  run's state, and remove the folder. Nothing is written in the repo and the command is not rewritten. Not assumed: that the command
  is pytest (no file: no row), that pytest is installed where Norn runs (the reader parses a file; its tests use a recorded junit.xml),
  that the junit is readable (no row, one `norn:` log line). Norn adds nothing, and says so in one `norn:` line, when a junit option
  (`--junitxml` or `--junit-xml`) is already there, because pytest takes the last one and Norn's would override it (DEC-b-138, RM-b-76):
  on the gate command itself, or in the `PYTEST_ADDOPTS` the child gets (from the gate's `env`, or inherited, as an outer gate sets
  it). One limit: a `--junitxml` in the project's pytest config file (`addopts` in pytest.ini or pyproject.toml) is overridden during
  a gate run, because pytest reads `PYTEST_ADDOPTS` after the config file; put the option on the gate command to keep it.
  The gate's result is the same either way. A nested pytest (pytester) inherits `PYTEST_ADDOPTS` and can overwrite the file: that
  run's rows are lost, never wrong.

## Test times from CI

A project whose suite runs in GitHub Actions (not on this machine) gets its per-test times from its CI runs. One convention: the
workflow uploads an artifact named **`norn-junit`** holding one pytest junit xml written with `-o junit_family=xunit1` (each case
carries `file`; xunit2 has no `file` and gives no row). In the workflow, two additions:

```yaml
      - name: Tests
        run: python -m pytest tests ... --junitxml=junit.xml -o junit_family=xunit1
      - name: Junit for Norn
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4   # pin it by commit like the workflow's other actions
        with: { name: norn-junit, path: <the project folder>/junit.xml, retention-days: 14 }
```

`path` is from the top of the repository, not the step's `working-directory`. Norn needs nothing else: project.json's `ci: {repo}`
(the same key as the `CI main:` line; `ci.workflow` when the workflow's file is neither `ci.yml` nor named after the project).

- `norn tests ci-sync --project P` (the tick starts it every 10 minutes for a project with `ci`; engine/lib/ciwatch.mjs `ciJunit`)
  lists the workflow's last 30 runs, reads each completed run of main or of a pull request once, newest first, at most 3 per call
  (a first sync of a long history spreads over ticks), with `gh run download <run> --name norn-junit` into a folder under `<temp>/norn` it then
  removes (never a repo). A run without the artifact (never uploaded, or deleted by GitHub after its retention time) is remembered and
  skipped. Its memory: `<state>/tests/ci-junit.json`.
- The rows go into the machine's case log `cases.jsonl` (engine/lib/testcache.mjs `appendCases`) with the project's state and
  `ci: { run, sha, branch, event }`; a local row has `ci: null`. A file path the junit writes from the repository's top
  (`<project folder>/tests/...`) is read from the project folder, as cases.json keys it.
- The runner is another machine: its times are never in one median with this machine's. The Tests tab shows them apart (Suite: CI
  last and CI runs per test; the test's drawer: its CI runs; Run time: the last CI run of main, its slowest files and tests first).
  pytest writes one time per case, setup and teardown included: no split is shown.
- `times.json` (the fastest-first order of `norn tests run`) reads this machine's `ran` rows of the cache log only, never a CI row.
- A project with no time at all says why in one line on Suite (no run here and no CI run read; or its workflow uploads no
  `norn-junit` artifact) instead of a row of zeros per test.

## Output replay (output-trim S1)

`norn tests output-replay [--project P | --state D] [--since YYYY-MM-DD] [--json]` measures what trimming command logs before the
agent reads them WOULD have saved on a project's recorded runs, and says whether that crosses the gate that releases building the
trim (stages S2-S5 of the output-trim plan). It only measures: it reads the run logs and transcripts, changes no hook and calls no
model. Code: `engine/lib/outreplay.mjs`. It writes `<state>/trim/replay.json` (the printed numbers, as JSON).

### What it reads

- **Claude runs.** Each run's final JSON, `<state>/logs/<lane>-<YYYYMMDD>-<HHMMSS>-<id>.json`, gives the `session_id`, the usage and
  `total_cost_usd`. The tool output is in the session transcript, `<claude projects>/<slug>/<session_id>.jsonl` (the projects folder:
  `CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`). Every Bash / PowerShell call and its result is read.
- **Codex runs.** A `.log` with no `.json` beside it whose banner reads `OpenAI Codex v...` is a `codex exec` log; its `exec` blocks
  and their results are paired in order, and the shell wrapper Codex logs (`powershell.exe -Command '...'`, `bash -lc '...'`) is
  removed before the family is matched. A Codex log has no per-call token use and no cost, so Codex calls appear in the family table
  only, never in the saving or the gate.
- Check-in runs (`checkin-*`) are not worker runs and are left out. A run whose final JSON is unreadable, names no `session_id` or
  whose transcript is missing is listed as `n/a` with the reason, and its usage is not counted.

### What it prints

1. Per harness and command family (pytest, cargo, maturin, install, git, other): results, how many the agent already cut itself
   (piped to `tail` / `grep` / ..., `-q`, or sent to a log file), characters, and p50 / p90 / max characters per result.
2. The saving per option, as cache-read tokens saved, their share of the runs' cache reads, dollars and their share of spend:
   - `strict`: the filters' listed noise lines dropped (every line that names a failure, error or warning is kept: `KEEP`);
   - `collapse`: strict plus repeated git CRLF warnings kept once;
   - `crlf_all`: the CRLF collapse on every shell result;
   - `ceiling`: test / build / install output cut to its KEEP lines plus 400 characters (no real filter does better);
   - `ceiling_git`: the same over every named family, git diff / show / log included (not acceptable: that is content);
   - `excluded_strict`, `excluded_ceiling`: the strict and ceiling cuts on the calls the wrap would skip (not reachable);
   - `all_shell`: all shell output, for scale.
3. The saving range (strict to ceiling), the re-run signal, and the gate verdict.

Only calls the wrap would take count in strict / collapse / crlf_all / ceiling / ceiling_git (DEC-a-582): a call of a filtered family
(git: fetch / pull / push / clone only) whose output the agent left whole. Piped, redirected, quiet, heredoc and background calls are
counted by reason (`skipped`) and their cuts reported in the `excluded_*` rows.

### How a saving is counted

Tokens are counted by tokens.mjs `tokensOf` (one pass over the text's bytes, six character classes weighted by a fit to Claude's own
counts; no tokenizer, no model call): an **estimate**, off by 3 % per turn at the median and 9 % at the 90th centile. A saving is the
output's tokens less the kept text's. A cut token saves one 1 h cache write when it
enters the context, and one cache read for each later API call of its session (the transcript's distinct assistant messages after the
call). Dollars are that weighted share of the run's recorded `total_cost_usd`, using the price weights in `cost.mjs` `WEIGHTS`. It is an
upper bound: it assumes the session never compacted.

### Thresholds (`REPLAY` in outreplay.mjs, the one place)

| Key | Value | Meaning |
|---|---|---|
| `gate_share` | 0.01 | gate: the `ceiling` saving is >= 1 % of the runs' cache reads |
| `rerun_window` | 3 | re-run signal: the same command (before its first pipe), cut, run again with another cut within 3 shell calls |
| `ceiling_extra` | 400 | characters of the other lines the ceiling keeps on top of the KEEP lines |
| `since_days` | 31 | the default window |
| `w_write`, `w_read` | `WEIGHTS.cache_create_1h`, `WEIGHTS.cache_read` | the weights of a cache write and a cache read |

### The gate

Build past S1 only when a project's `ceiling` (wrap-eligible test / build / install calls) reaches `gate_share` of its cache reads.
The re-run signal is reported but does not release the gate (DEC-a-582): the wrap skips the cut calls it measures. With no Claude run
with recorded cache reads in the window, the gate reads `n/a` with the reason. Re-measure: a check-in runs this once a month per
project, or when a new project or harness joins.
