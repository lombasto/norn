# NOTES S6 (lane `header-agents`, branch `norn/a/header-agents`)

## Start
`git fetch origin main` + `git merge --ff-only origin/main`: fast-forwarded to `7f40b3b0` (the S5 commits were already on main).
`git grep -n workersBox origin/main -- engine/dash/widgets.mjs` finds `workersBox` (l.84): S5 had landed, so the stage went ahead.

## Commits
- `f2972875` refactor(dash): `/api/strip` drops `pool` and `running.share` (`poolOf`, `stripShare` deleted); the status strip keeps
  `N running` (+ parked, slop in the Norn look) and no longer shows `cap · reserve · merge`. Readers changed: `shell.mjs` `fields`,
  `tests/dash-strip.test.mjs` (asserts both fields are gone), `tests/dash-shell-1123.test.mjs` W1-W4 (rewritten: no cap/reserve/merge in
  either look, Verdandi = `kestrel: 3 running · 2 parked`; the reserve read from `headcount`).
- `f23dc125` feat(dash): in `widgets.mjs`: `splitOf` / `waitWhy` / `rowWhy` / `totalWhy` / `outsideWords` / `footWords`; each list row's
  tooltip, Total's tooltip, a `.wwhy` line under each row with queued work (shown on the phone only), the `.wsum` foot line above
  `+ Add a project`, one row per other home (`homeOf(h, i)`). CSS: `.wsum`, `.lr .wwhy` (palette variables only, no new mark).
  README updated. New test `tests/workers-why.test.mjs`; `tests/workers-box.test.mjs` follows the new row tooltip.

## Decisions
- Reasons and their order follow the fill: held by a pause (`held` > 0) -> at its max (workers >= ceiling) -> the pool full (this
  Norn's workers >= `max_claude_workers`) -> a reserve kept for another (the free slots are no more than the other waiting, unheld
  projects' unmet reserves, as share.mjs `slotVerdict`). If none applies, the row says `n queued` with no reason; the display does not
  guess (e.g. a run waiting on `after:` or on Codex's cap). The reasons are about the Claude pool only (headcount gives no per-kind
  queue split).
- The words for a failed sample come from the server's `the sample failed: <error>` (headcount.outside.unknown) and are rewritten to
  the SPEC form `sample failed at HH:MM: <error>` (local time). Other reasons (`not sampled yet`, `process listing is off in a test`)
  are printed as they are.
- The strip's `kestrel:` prefix stays when the page shows one project (it was tied to `running.share`; now to `projects.length === 1`).
- `running.claude / merge / codex` stay in `/api/strip` (the brief deletes only `pool` and `running.share`; `running` is still the
  strip's `N running`).
- Total's own-account executors: every configured one is listed with its cap (`grok 1 of 2, kimi 0`), at 0 too.
- The commit guard rejected the private project name used by the brief (`kestrel`) in the code and tests: they use `hemline` / `prism`.
  The look-check fixture's paused project is `other` (the dash fixture's names).

## Look check (`shots/`, fixture `s6work/after-S6-fixture.mjs`: kestrel at its max 2/2 + 1 queued, other paused `queue` with 3
held, prism 5 workers + 1 helper + merge + Codex + 2 queued (the pool 8/8 full), home b stale 42 min, home c fresh; A: 2 outside
Claude sessions sampled, B: the sample fails)
- `after-S6-open-1440-light.png`: the open list; the foot line reads
  `3 queued are held: other is paused · outside Norn: Claude 2, Codex 0 at 09:26`; Home b and Home c each have a row (b first, on the box's
  edge as `Home b … +1`).
- `after-S6-open-failed-1440-light.png` (B): the foot line reads
  `3 queued are held: other is paused · outside Norn: sample failed at 09:26: tasklist timed out`.
- `after-S6-open-phone-light.png`: under each row with queued work the visible wrapping line, e.g.
  `kestrel: 2 workers; 1 queued: at its max (2)`, `other (queue held): nothing running; 3 queued: held by a pause`,
  `prism: 6 workers, 1 merge, 1 Codex, 1 helper under them; 2 queued: the pool full (8/8)`; the foot line wraps onto two lines; no
  sideways scroll seen at 390.
- `after-S6-strip-1440-light.png`: Verdandi reads `kestrel: 2 running · 1 parked`: the status strip no longer repeats the pool
  (no cap, reserve or merge).
- The two tooltips (same fixture, from `rowWhy` / `totalWhy`; norn shot cannot hover): prism's row
  `prism: 6 workers, 1 merge, 1 Codex, 1 helper under them; 2 queued: the pool full (8/8)`; Total's
  `Total: every project on this computer: 8 of 8 workers, 1 of 2 merge, 1 of 2 Codex, 1 helper under them; 6 queued: kestrel 1 at its
  max (2), other 3 held by a pause, prism 2 the pool full (8/8)`.
- Note: a helper counts as its kind (prism's 6 workers include the helper), as headcount.mjs `kindOf` says.

## Tests (norn tests run, one file at a time)
workers-why 6/6, workers-box 12/12, dash-strip, dash-shell-1123, headcount: all pass; also norn-look 10/10 and dash-counts 3/3
(they read the strip). Not run: page (browser) tests (CI's).

## Not verified
- No scripted scrollWidth measure at 390 px (by eye on the phone picture; the CSS wraps the foot line and the why lines with
  `white-space:normal;overflow-wrap:anywhere`, asserted in workers-why).
- Tooltips not seen as hover pop-ups (headless shot); their text is asserted in tests and listed above.

## Checklist
1. done - S5 was on main when the run began: ff-only merge to `7f40b3b0`, `git grep workersBox origin/main` found it.
2. done - `pool` and `running.share` gone from `/api/strip` with every reader (`poolOf`, `stripShare`, `shell.mjs`, dash-strip and
   dash-shell-1123 tests, README); `f2972875`; fixture payload keys list no `pool`.
3. done - the status strip no longer repeats the pool: `after-S6-strip-1440-light.png`, W1-W4 test.
4. done - each open-list row's tooltip gives its split by kind and why its work waits; Total's the whole computer with own-account
   executors by name and cap; on the phone visible text: `f23dc125`, workers-why tests 2-4, phone picture.
5. done - the foot line gives held runs and the outside sessions or why unknown (sampled / not sampled yet / sample failed at HH:MM):
   workers-why test 5, the two 1440 pictures.
6. done - more than one other home: one row each, the first on the box's edge (workers-why test 6, open picture).
7. done - tests prove the reasons, the unknown sample and the phone width (CSS rules) - `tests/workers-why.test.mjs`.
8. done - after pictures saved in `shots/` and described above.
