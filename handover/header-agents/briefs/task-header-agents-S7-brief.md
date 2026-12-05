# Norn / lane `header-agents` / S7: every Workers row reads n/max

Directive DIR-a-105, roadmap item RM-a-100 (its first stage), mail MAIL-a-522. Small stage. Agent: implementer.

## Resume: the S7 paths are accepted

RUN-a-2852 finished all five items (head 1b08734f, NOTES-S7.md); its Done check failed only because tests/dash-nav.test.mjs was
outside Scope, which now holds it. Do not redo the work or the picture: confirm the tree is clean, merge origin/main if behind,
run the Tests line, then `norn done`.

## Start

- This stage starts after S6 (DLV-a-253) landed. Bring the worktree up to date: `git fetch origin main`, then
  `git merge origin/main` (no rebase). A conflict only in work S6 already landed takes main's side; any other conflict = end
  stopped and name the files.
- Notes: `~/dev/sdd-codex-reviews/header-agents/NOTES-S7.md`. End with `norn done` (`--outcome stopped --why` /
  `--outcome handoff --handoff-file`; a hand-off needs a `## Read next` list).

## Read (these only)

- `~/dev/sdd-codex-reviews/header-agents/workers-box-D/NOTES.md`: "In all three options" and "Build stages (for A)"
  point 1. Its line numbers predate S6: find the functions by name.
- `engine/dash/widgets.mjs`: `atMax`, `cells`, `nOf`, `workersBox`, `workersList`.
- `tests/workers-box.test.mjs`.

## Checklist

1. The closed box's picked-project row and every project row of the open list read `n/max`, also at 0 (`0/2`). Max = the
   project's own max (`ceiling`), else the machine cap; with neither, the bare count.
2. One slot cell per slot of that max, the used ones filled.
3. The `max` tag still shows only when the project is at its max; the aria words and the row tooltips say the same numbers.
4. Tests red first in `tests/workers-box.test.mjs`: a row with 0 workers reads 0/max; no project max = the machine cap; no cap
   at all = the bare count.
5. No sideways scroll at 390 px. One after picture of the open list at 1440 px light:
   `~/dev/sdd-codex-reviews/header-agents/shots/after-S7-open-1440-light.png` (`norn shot`, a fixture dashboard).

## Limits

- Not this stage: the synced-sessions area, the home chip, the left top row's name (S8), the home panel (S9).
- Do not restart or change the live dashboard on port 8737. A browser runs only headless, `--inprivate` / `--incognito`, with
  `--no-first-run --disable-sync` and a temp `--user-data-dir`.
- Stop rule: if n/max needs data `/api/strip` does not carry, end stopped and name it. Time budget 40 min.

Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`.

Scope: engine/dash/widgets.mjs engine/dash/css/base.css engine/dash/README.md tests/workers-box.test.mjs tests/workers-why.test.mjs tests/dash-shell-1123.test.mjs tests/dash-nav.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Tests: tests/workers-box.test.mjs tests/workers-why.test.mjs tests/dash-shell-1123.test.mjs tests/dash-nav.test.mjs
Done: every project row in the closed box and the open list reads n/max (also 0/max; no own max = the machine cap) with one cell per slot; the tests prove it; the after picture is saved and described
