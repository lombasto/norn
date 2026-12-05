# Norn / lane `header-agents` / S6-CIFIX round 2: PR #396 is red on a browser that did not start

Directive DIR-a-88, roadmap item RM-a-77. The lane's deliverable DLV-a-253 is PR #396 (auto-merge on). Its `tests` check failed in
CI run 46940160170 at 4882b653; `slop` and `smoke` passed. The round 1 red (`tests/dash-nav.test.mjs`) is not in this list.

## The red

- `NEW RED: tests/chat-controls.test.mjs :: R1 the browser: a Home filter stays pressed and applied across a live re-render`
- `NEW RED: tests/branches.test.mjs :: the browser: Branches at 390 px has no sideways scroll; ...`
- `tests/branches.test.mjs :: no exit within the 600 s per-file cap (killed)` (1 hang)
- The log also has `browser warm-up 30056 ms (/usr/bin/microsoft-edge), failed: no DevTools port from /usr/bin/microsoft-edge
  (no exit, 30 s)`; the failing tests each took ~30 s, with `dbus/bus.cc` errors on the browser's stderr. Linux runner, 146 test
  files, concurrency 4. The stacks go through `engine/lib/shot.mjs:122` and `tests/helpers/cdp.mjs:22`.

## Start

- Worktree `~/dev/sdd-codex-header-agents`, branch `norn/a/header-agents`. Read `CLAUDE.md` and `docs/TESTING.md`
  ("Load reds and reruns", "Flaky tests and quarantine").
- `git fetch origin main`, then `git merge origin/main` (no rebase). A conflict you cannot settle from the two changes = end
  stopped and name the files.
- Notes: `~/dev/sdd-codex-reviews/header-agents/NOTES-S6-CIFIX2.md`. End with `norn done` (`--outcome stopped --why` /
  `--outcome handoff --handoff-file`; a hand-off needs a `## Read next` list).

## Read (these only, by line range)

- The CI log: `gh run view 46940160170 --log-failed`, filtered for `warm-up`, `DevTools port`, `NEW RED`, `per-file cap`.
- `engine/lib/shot.mjs` around the browser launch; `tests/helpers/cdp.mjs`; the two failing tests.
- The lane's diff against `origin/main`, only where it could reach those tests.

## Checklist

1. Find why the browser did not start or the test did not exit, and say which it is with evidence: the lane's change, a defect in
   how Norn launches / waits for / closes the browser, or the runner alone (a load red).
2. A cause in the code: fix it red-first (a test that fails without the fix). No retry, no longer timeout, no entry in
   `tests/KNOWN-REDS.txt`, no CI re-run to green it.
3. `branches.test.mjs` must end when its browser fails to start: a launch failure must not leave the file hanging to the 600 s cap.
4. The tests named below pass, plus any test file that covers code you changed (`norn tests for <file>`). Commit on the lane
   branch; push nothing to main.

## Limits

- Not this stage: S7, S8, S9. Do not restart or change the live dashboard on port 8737. A browser runs only headless,
  `--inprivate` / `--incognito`, with `--no-first-run --disable-sync` and a temp `--user-data-dir`.
- Stop rule: if the evidence shows only the runner failed and no code change is justified (item 3 included), or the fix needs a
  file outside Scope, end stopped with the evidence and your recommendation. Time budget 45 min.

Scope: engine/lib/shot.mjs tests/helpers/cdp.mjs tests/chat-controls.test.mjs tests/branches.test.mjs engine/dash/** tests/dash-nav.test.mjs tests/dash-strip.test.mjs tests/dash-shell-1123.test.mjs tests/workers-box.test.mjs tests/workers-why.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Tests: tests/chat-controls.test.mjs tests/branches.test.mjs
Done: the cause of the two reds and the hang is named with evidence; any code cause is fixed red-first; the two named test files pass; the work is committed on norn/a/header-agents
