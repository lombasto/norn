# header-agents S7: every Workers row reads n/max (DIR-a-105, RM-a-100 stage 1, MAIL-a-522)

Branch `norn/a/header-agents`, worktree `~/dev/sdd-codex-header-agents`.

## Start
- `git fetch origin main` + `git merge origin/main`: a fast-forward to `92650c82` (S6 had landed), no conflicts.

## Commits
- `905b2ade` test(dash): the red tests (workers-box: a new n/max test + two updated rows; workers-why: the tooltip words).
- `7d08fe4b` feat(dash): `widgets.mjs` - `maxOf` (its own `ceiling`, else `headcount.norn.workers.cap`, else null) and `slotsOf`
  (n/max in warn at its max, the max tag, one cell per slot of that max; bare count + one cell per worker with no max). Used by the
  closed box's picked row and every project row of the open list. Aria: `N workers of its max M` / `of the machine cap M`.
  `splitOf(r, max)`: with a max the workers part is always there, `0 of 8 workers` (so `rowWhy`, the row tooltip and the phone line,
  say the row's numbers). Also the old assertion in `tests/workers-box.test.mjs` (hemline's tooltip) and `tests/dash-nav.test.mjs:101`.
- `1b08734f` docs(dash): `engine/dash/README.md` one sentence of the Workers box description.

## Verified
- Red first: `norn tests run tests/workers-box.test.mjs` failed on `prism 0 merge` (wanted `0/8`) before the code change.
- Green after: workers-box, workers-why, dash-nav, pause-dash, dash-shell-1123, layout, lint (`norn tests run`, one file each; the
  browser parts skipped as policy says, CI runs them).
- `/api/strip` carries all the data (`headcount.norn.workers.cap`, each project's `ceiling`): no stop.

## Look check (fixture `s7work/after-S7-fixture.mjs`, a copy of S6's: kestrel 2 workers at its max 2 + 1 queued, other paused with
0 workers and 3 held, prism 6 workers + merge + Codex + 2 queued, machine cap 8; home b stale, home c fresh)
- `shots/after-S7-open-1440-light.png` (the one asked for): the open list reads Total `8/8` 8 filled cells; kestrel `max` tag +
  `2/2` with 2 filled cells; other `paused` + `0/8` with 8 empty cells; prism `6/8` with 6 filled, 2 empty cells. The closed row
  above it reads `other paused 0/8` + 8 empty cells, merge 0, Codex 0, queue 3.
- Extra: `shots/after-S7-closed-1440-light.png`, `shots/after-S7-closed-phone-light.png`, `shots/after-S7-open-phone-light.png`.
  At 390 px the closed row `0/8` + 8 cells and the sheet's rows fit, no part cut off on the right; the phone lines read
  `kestrel: 2 of 2 workers; 1 queued: at its max (2)`, `other (queue held): 0 of 8 workers; 3 queued: held by a pause`,
  `prism: 6 of 8 workers, 1 merge, 1 Codex, 1 helper under them; 2 queued: the pool full (8/8)`.
- Not verified: scrollWidth at 390 measured by a script (norn shot cannot evaluate); the browser phone-width tests in
  dash-nav run in CI.

## Decisions
- The tooltip/phone line now says `0 of 8 workers` where it said `nothing running` (when a max is known), so it reads the same
  numbers as the row (checklist 3). With no max at all it is unchanged (`nothing running`, `3 workers`).
- Over its max (workers > ceiling, e.g. a ceiling lowered): cells = the max, all filled; the number reads e.g. `3/2` in warn + max.
- The max tag stays where it was: by the number in the closed row, in the name column in the list.

## Files outside the stage's Scope / shared with other lanes
- `tests/dash-nav.test.mjs` (outside Scope): one assertion (l.101) read the picked row's bare count `^p 2 merge 1`; it now reads
  `^p 2\/8 merge 1`. Changed because the brief's behaviour makes it false; nothing else in the file touched.
- `engine/dash/README.md` (lanes runs-look and remote-header change it too): one sentence in the Workers box paragraph (l.33-34), not
  moved or rewritten.
- `engine/dash/widgets.mjs` (lane usage-onereading changes it): only the Workers box helpers, `splitOf`, `rowWhy`, `workersBox`,
  `workersList` lines.

## Checklist
1. done - closed row and every list row read n/max, also `0/8` (test `n/max on every row`; shot after-S7-open-1440-light: other 0/8); max = ceiling (kestrel 1/3 in the test, 2/2 in the shot), else the machine cap (prism 0/8, sappers 3/8), neither = bare count (test, `cap = null`).
2. done - one cell per slot, the used ones filled (test `cellsOf` [8,0], [3,1], [8,3], [3,3]; shot: 8 empty cells for other, 6+2 for prism).
3. done - the max tag only at the max (test: `doesNotMatch(list, /wtag/)` with nobody at max; coreengine one tag); aria `0 workers of the machine cap 8` / `1 workers of its max 3`; tooltips `prism: 0 of 8 workers`, `kestrel: 1 of 3 workers` (workers-box, workers-why tests).
4. done - red first in `tests/workers-box.test.mjs` (commit 905b2ade failed on `prism 0 merge`): 0 workers reads 0/max; no project max = the machine cap; no cap = the bare count.
5. done - no sideways scroll seen at 390 (shots after-S7-closed-phone-light / after-S7-open-phone-light; not measured by script); after picture `shots/after-S7-open-1440-light.png` saved and described above.

## Done check (after the first norn done)
- Norn's Done check failed: `tests/dash-nav.test.mjs` is outside the brief's Scope. It cannot be reverted: its l.101 asserts the
  picked row's bare count (`/^p 2 merge 1 /`), which checklist 1 replaces with `2/8` (machine cap 8, no own max). Reverted, the file is
  red; keeping it red or loosening it is not allowed. So the brief's Scope (and Tests) line misses `tests/dash-nav.test.mjs`.
- Left in place: the one-line update (commit `7d08fe4b`), green (`norn tests run tests/dash-nav.test.mjs`: 10 pass, 0 fail).
- Ended stopped. Next step for the owner / planner: add `tests/dash-nav.test.mjs` to the stage's Scope and Tests and accept the run;
  nothing else is open.

## Round 2 (S7r2)
- State: Scope now holds `tests/dash-nav.test.mjs` (DEC-a-943); the "Done check" stop above is resolved.
- Tree clean; `git fetch origin main` + `git merge origin/main`: merge commit `8d8a11c8`, no conflicts. Branch is 0 behind the fetched main.
- `norn tests run` on the merged head: workers-box 13/0, workers-why 6/0, dash-shell-1123 7/0, dash-nav 10/0 (pass/fail);
  4 ran, 0 red, browser tests skipped (CI runs them).
- Branch diff against origin/main: engine/dash/README.md, engine/dash/widgets.mjs, tests/dash-nav, workers-box, workers-why.
- No code change, no new picture (the S7 after picture predates this merge). Not pushed.

## Checklist (S7r2)
1. done - tree clean, merged origin/main (`8d8a11c8`), no conflicts.
2. done - the four test files green: 36 pass, 0 fail.
3. done - this section; the commit is the merge commit on the branch (the notes folder is not a git repo, so nothing to commit there); `norn done` follows.
