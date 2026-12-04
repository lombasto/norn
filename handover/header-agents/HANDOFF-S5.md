# HANDOFF S5 (lane `header-agents`, branch `norn/a/header-agents`, worktree `~/dev/sdd-codex-header-agents`)

## State
Context limit reached. Two commits: `f213e68c` (pause mode in headcount; item 1 done and tested) and `b01d4fdd` (the Workers box
built and wired, picker / pool removed; unit tests of touched files green; never rendered in a browser). Details: NOTES-S5.md.

## Exact next step
1. Write `tests/workers-box.test.mjs` (pure, no page): build a `headcount` by hand (3 projects as the mock: kestrel paused `queue`
   with 3 queued, norn 5 workers, sappers 2/2 at ceiling 2; home b) and assert with `workersBox` / `workersList` / `listKey`:
   busy, idle, sappers at max (`max` tag, `wold`) with home b stale (`.wold` age + title), Total picked (`3 projects · 2 working ·
   1 paused`), a paused project row (`wmk parked` + `paused` tag) even with 0 queued, 12 projects in the given order (never
   sorted, `.long`), unknown forms (`h` null -> `?` with title; a project absent from the count -> `?`; home `polled_at` null ->
   `?`), and the keys (Enter / Space / Alt+Down open on the pick, Up/Down clamp, Home/End, type-ahead with 700 ms reset, Enter
   picks, Esc focus back, Tab closes). Run `norn tests run tests/workers-box.test.mjs`.
2. Run `tests/pause-dash.test.mjs` and `tests/norn-look.test.mjs`; fix any reader of the old header.
3. Look check with `norn shot` on a fixture dashboard (`shots/after-S2-fixture.mjs` is a precedent): the pictures named in
   brief-S5 "Look check"; measure header height (88), Check-ins one line at 1440, 390 px no sideways scroll; fix CSS. Decide the
   width below which `.px` (merge, Codex) drop between 700 and 1440 and note it.
4. Update NOTES-S5.md checklist, then `norn done`.

## Open questions
- None for the owner. Judgement calls taken: a `checkins` pause also draws the paused mark (the mode word is in the tooltip);
  `Capacity settings` and `+ Add a project` are options of the listbox (reachable by keys).

## Read next
- ~/dev/sdd-codex-reviews/header-agents/NOTES-S5.md - what was built, what is unverified
- ~/dev/sdd-codex-reviews/header-agents/brief-S5.md - the spec of the stage, the look-check list
- engine/dash/widgets.mjs:62-185 - workersBox / workersList / listKey (search `header-agents S5`)
- engine/dash/index.html - search `paintWorkers` / `function choose` (the wiring)
- engine/dash/css/base.css:20-62 - the box, list and Check-ins CSS; the phone block (search `header-agents S5`)
