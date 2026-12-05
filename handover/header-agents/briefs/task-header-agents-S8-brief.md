# Norn / lane `header-agents` / S8: synced sessions inside the Workers box (mock D)

Directive DIR-a-105, roadmap item RM-a-100. Agent: implementer. S7 (n/max on every row) is done: PR #469.

## Start

- Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`. `git fetch origin main`, then
  `git merge origin/main` (no rebase). A conflict only in work an earlier stage already landed takes main's side; any other conflict =
  end stopped and name the files.
- Notes: `~/dev/sdd-codex-reviews/header-agents/NOTES-S8.md`.

## Read (these only)

- `~/dev/sdd-codex-reviews/header-agents/workers-box-D/NOTES.md`: option D and "Build stages (for A)" points 2 and 3
  (line numbers predate S7: find functions by name). The picks below decide its open choices. Look at `D-1-home-2x.jpg` and `D-4-homes-2x.jpg`.
- `engine/lib/headcount.mjs`: `headcount`; `engine/dash/server.mjs`: `headcountOf` only.
- `engine/dash/widgets.mjs`: `homeOf`, `hbChip`, `workersBox`, `workersList`.
- `tests/headcount.test.mjs`, `tests/workers-box.test.mjs`.

## Owner picks (DIR-a-105)

- Direction D. The two shown synced homes are the busiest first (running, then stale, then idle); the rest behind `+n more`, amber
  when a hidden home is stale. Any number of synced homes.
- A home's line = n/max, then project + lane (the stage belongs to the click-open panel, S9).
- The left top row = this home's own name, under the legend `Workers`. The sign = sync mark + `Synced sessions`.
- Always n/max, also at 0; a project with no max of its own shows the machine cap.
- No other home = no synced area.

## Checklist

1. Data: per-project `max` and `runs` for each other home in the head count (`by_project`), caps kept per project. Tests red first in
   `tests/headcount.test.mjs`: a project ceiling wins over the machine cap; no caps file = no max; queued and running lanes.
2. The synced-sessions area inside the Workers box as mock D, with the picks above; the old `+n` home chip is deleted (no shim).
3. CSS and its fold below 1280 px and on a phone; no sideways scroll at 390 px.
4. Tests in `tests/workers-box.test.mjs`: 1, 2, 3 other homes; ordering; stale; idle; no other home.
5. `engine/dash/README.md` says what the area shows. After pictures (`norn shot`, fixture dashboard) at 1440 px, 1100 px and phone:
   `~/dev/sdd-codex-reviews/header-agents/shots/after-S8-*.png`.

## Limits

- Not this stage: the home's click-open panel (S9). Do not restart or change the live dashboard on port 8737. A browser runs only
  headless, `--inprivate` / `--incognito`, with `--no-first-run --disable-sync` and a temp `--user-data-dir`.
- Tests: only the covering files via `norn tests run`, never the full suite.
- Stop rule: if an area needs data no home publishes, end stopped and name it. A changed test or file outside Scope = name it and stop.
  Time budget 75 min.
- End: `norn done` (`--outcome stopped --why` / `--outcome handoff --handoff-file`; a hand-off needs a `## Read next` list).

Scope: engine/lib/headcount.mjs engine/dash/server.mjs engine/dash/widgets.mjs engine/dash/index.html engine/dash/css/base.css engine/dash/README.md tests/headcount.test.mjs tests/workers-box.test.mjs tests/workers-why.test.mjs tests/dash-shell-1123.test.mjs tests/dash-nav.test.mjs tests/dash-strip.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Tests: tests/headcount.test.mjs tests/workers-box.test.mjs tests/workers-why.test.mjs tests/dash-shell-1123.test.mjs tests/dash-nav.test.mjs tests/dash-strip.test.mjs
Done: the Workers box shows every synced home as mock D with the DIR-a-105 picks, per-project n/max from published data, no sideways scroll at 390 px, the listed tests green, after pictures saved
