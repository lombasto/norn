# Norn / lane `header-agents` / S6-CIFIX: PR #396 is red on one test

Directive DIR-a-88, roadmap item RM-a-77. The lane's deliverable DLV-a-253 is PR #396 (auto-merge on). Its `tests` check failed in
CI run 46936375400 at 37101ade; `slop` and `smoke` passed. Small stage. Agent: implementer.

## The red

`NEW RED: tests/dash-nav.test.mjs :: the status strip: running (never the machine sum of the caps), ...` (the assert at
`tests/dash-nav.test.mjs:93`): expected `/2 running · merge 1 \/ 1/`, the strip's text is
`2 runningusage 40.0 % of 95 % · 0.20 %/h of 0.43next check-in 12:302 need you`. It was the only new red of 146 test files.

## Start

- Worktree `~/dev/sdd-codex-header-agents`, branch `norn/a/header-agents`. Read `CLAUDE.md`.
- Notes: `~/dev/sdd-codex-reviews/header-agents/NOTES-S6-CIFIX.md`. End with `norn done` (`--outcome stopped --why` /
  `--outcome handoff --handoff-file`; a hand-off needs a `## Read next` list).

## Read (these only, by line range)

- `tests/dash-nav.test.mjs` around line 80-96.
- `engine/dash/widgets.mjs` / `engine/dash/shell.mjs`: `renderStatus` and what the lane's diff against `origin/main` changed there.
- The lane's own notes and the owner's picked design for the Workers box under `~/dev/sdd-codex-reviews/header-agents/`,
  only the parts that say where the merge slot is shown.

## Checklist

1. Reproduce the red: `norn tests run tests/dash-nav.test.mjs`.
2. Find the cause and say which it is, citing the design or the commit: the strip lost the merge slot by mistake (fix the code), or
   the design moved it elsewhere on purpose (change the test to assert it where it now shows, keeping the test's meaning: the merge
   slot is counted apart from the lane workers). No shim, no entry in `tests/KNOWN-REDS.txt`, no retry or longer timeout.
3. The tests named below pass, plus any other test file that covers code you changed (`norn tests for <file>`). Commit on the lane
   branch; push nothing to main.

## Limits

- Not this stage: S7, S8, S9. Do not restart or change the live dashboard on port 8737. A browser runs only headless,
  `--inprivate` / `--incognito`, with `--no-first-run --disable-sync` and a temp `--user-data-dir`.
- Stop rule: if the design does not say where the merge slot belongs, or the fix needs a file outside Scope, end stopped and say
  which. Time budget 30 min.

Scope: engine/dash/widgets.mjs engine/dash/shell.mjs engine/dash/css/base.css engine/dash/README.md tests/dash-nav.test.mjs tests/dash-strip.test.mjs tests/dash-shell-1123.test.mjs tests/workers-box.test.mjs tests/workers-why.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Tests: tests/dash-nav.test.mjs tests/dash-strip.test.mjs tests/dash-shell-1123.test.mjs tests/workers-box.test.mjs tests/workers-why.test.mjs
Done: the cause of the red is named with its source; tests/dash-nav.test.mjs and the other named test files pass; the fix is committed on norn/a/header-agents
