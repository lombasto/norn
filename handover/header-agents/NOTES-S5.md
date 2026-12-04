# NOTES S5: the Workers box (lane `header-agents`, RM-a-85)

## Round 2 (this run): HANDOFF at the context limit, two commits on `norn/a/header-agents`

The owner's answer to Q-a-126 (event #1477, 2026-12-01T12:14:36Z, by owner, via chat): choice `yes`, "Agree with your
recommendations on all open Qs except Q-b-79". So form D as drawn: label `Total`, home b as a chip on the box's top edge.

Branch merged `origin/main` first (tip then `73e9eb92`).

### Commits
- `f213e68c` feat(headcount): each project's effective pause mode in headcount (`pause`: checkins | queue | all | null).
  `engine/dash/server.mjs`: ONE line changed in `headcountOf` (the row's `holds: holdsStarts(...)` became
  `pause: pz ? parsePause(pz[1], pz[0]).mode : null`), as the brief allowed; `headcount.mjs` now derives `held` from the mode.
  Tests: `tests/headcount.test.mjs` (new test: modes, a paused empty project), `tests/dash-strip.test.mjs` (served payload: a
  paused, empty kestrel reads `queue` while `?project=other` is shown; `checkins` holds nothing but is said). Both green.
- `b01d4fdd` feat(dash): the Workers box replaces the picker and the pool line.
  - `widgets.mjs`: `workersBox(h, { project, order, open, active, label })`, `workersList`, `listOpts`, `listKey(state, key)`
    (pure keys), `homeOf`, `ageShort`. `poolLine` deleted.
  - `index.html`: `<fieldset id="workers">` in place of `<select id="project">`, `#pool` and the spacer; `paintWorkers()` paints
    in place (the `#wk-row` button stays the same element, so focus survives; an open list keeps its scroll); `choose(id)` is the
    old `onchange` (`+add` = add flow, `+cap` = Settings at Workers > Capacity via `S.setCat='workers'`,
    `S.jump='sub-workers-capacity'`); keydown on `#wk-row` runs `listKey`; click toggles / picks / closes outside. Every
    `$('#project').value = ...` removed; `set-project` calls `choose`. `#status` gets `title` = its full text.
  - `shell.mjs`: `checkinStatus` no longer names the project. `README.md` updated.
  - `base.css`: header gap 12 px; no spacer (`#orc` / `#orc[hidden]+#ckbox` take `margin-left:auto`); `.ckbox button` nowrap,
    `#status` one line with ellipsis; the box / list / marks CSS; phone: own row, `.px` (merge, Codex) hidden, list as bottom
    sheet with 44 px rows. `.pool`, `.psep`, `header #project` and the phone picker / `#pool` rules deleted.
  - `norn.css`: `.wmk.running|idle|parked` = `--tk-running|idle|parked` at 16 px.
  - Tests changed for the removals: `dash-timechart` (poolLine tests removed), `dash-shell-1123` (index.html has no
    `#project`/`#pool`/`poolLine`, draws `paintWorkers()`), `dash-nav` (unit poolLine part removed; page part now checks the
    Workers box at 1440 and its full-width row at 390 - NOT run, page tests are CI's). All three files green (unit parts).

### Not done / not verified
- `tests/workers-box.test.mjs` not written (four states, paused project, 12 projects in fixed order, unknown + stale forms,
  `listKey` keys, 390 px width).
- No browser look at all: the box has never been rendered. Grid/subgrid widths, the chip position (`.whb top:-9px`), header
  height 88 px, Check-ins one line at 1440, 390 px no sideways scroll: all unmeasured.
- `tests/pause-dash.test.mjs`, `tests/norn-look.test.mjs` not checked for `#project` / pool readers (grep found none for
  `#project`/`poolLine` in tests after the edits, but run them).
- No after pictures.

## Checklist
1. done - `f213e68c`; headcount.test.mjs + dash-strip.test.mjs green (a paused, empty kestrel reads `queue` with `?project=other`); workers-box.test.mjs: a paused project with an empty queue reads paused in the list while another is picked.
2. done - workersBox / workersList from `headcount` (b01d4fdd); workers-box.test.mjs (four states, paused, 12 in order, unknown / stale) green; after-S5-*.png match the drawing.
3. done - `#project`, `poolLine`, `#pool`, `.pool`, `.psep`, `header #project` gone (grep clean in engine/ and tests/; workers-box + dash-shell-1123 assert it); pause-dash's browser part picks through the box.
4. done - listKey keys tested (open / move / clamp / Home / End / type-ahead 700 ms / pick / Esc / Tab); paintWorkers paints in place; phone sheet seen in after-S5-open*-phone-*.png (above the page bar, 44 px rows); 390 px: no sideways scroll in the pictures (by eye; CI's dash-nav measures it).
5. done - one line at 1440 in every drawn state (after-S5-{closed,busy,idle,total,paused,open,open12}-1440-*.png); nowrap + ellipsis rules asserted in workers-box.test.mjs.
6. done - after pictures saved in shots/ and described under Round 3 "Look check".

## Round 3 (RUN-a-2497): tests, look check, fixes - DONE

Resumed from HANDOFF-S5 (RUN-a-2484). Commits on `norn/a/header-agents` this round:
- `bd0036c9` test(dash): `tests/workers-box.test.mjs` (new, pure, 12 tests) + `tests/pause-dash.test.mjs` (the status line no longer names
  the project - asserted absent; the CI browser part now picks through `#wk-row` + `#wk-list [data-pick]` instead of `#project`).
- `57f7b6e1` fix(dash): look fixes found in the pictures (below).
- `origin/main` merged: already up to date at the end (road-hardening, COL-a-433 / MAIL-a-482, had not landed yet; acked).

Tests run green: workers-box, pause-dash, norn-look, dash-shell-1123, dash-timechart (reused), headcount + dash-strip (round 2),
layout, lint (they cover base.css). No page tests run (CI's).

### What workers-box.test.mjs proves
Four states (busy: running mark, one cell per worker, numbers; idle: idle mark, no cells; at its max: `2/2` in `.wold` + `max` tag,
with home b stale: chip age `42m` in `.wold` with its why in the title; Total: `3 projects · 2 working · 1 paused`); a paused project
(parked mark + `paused` tag with an empty queue, every mode's words, still paused in the list while another project is picked); the
open list (option order = `listOpts`, ids, active row, aria-activedescendant, home b note, unsynced cover words, no Total with one
project); 12 projects in the given (unsorted) order inside `.scr`, `.long`; unknown forms (no headcount: eight `?` with the reason; a
project absent from the count; home b `polled_at` null; no project yet; a long name cut); keys (closed Enter / Space / Alt+Down open
on the pick, other keys inert; Up/Down clamp, Home/End, Enter/Space pick with focus back, Esc closes with focus back, Tab closes
without focus, Ctrl+key inert; type-ahead with the 700 ms reset); the phone and mid-width CSS rules (390 px rules, 1280 / 1100 rules,
Check-ins nowrap + ellipsis), and no `#pool` / `.pool` / `.psep` / `#project` left in the CSS.

### Look check (fixture `s5work/after-S5-fixture.mjs`: tests/helpers/dash-fixture.mjs synced kestrel + other + prism, then the same
+ 9 = 12; home b's poll 42 min old = stale; heartbeats refreshed so the counts stay live). Pictures in `shots/`:
`after-S5-closed-1440-{light,dark}` (kestrel at its max 2/2, home b stale), `after-S5-busy-1440-*` (prism 5 workers, merge 1, Codex 1),
`after-S5-idle-1440-*` (hemline, 0), `after-S5-total-1440-*` (Total: 3 projects · 2 working · 1 paused), `after-S5-paused-1440-*`
(other, parked mark + paused tag, queue 3), `after-S5-open-1440-*` (3 projects), `after-S5-open12-1440-*` (12),
`after-S5-closed-phone-*`, `after-S5-open-phone-*`, `after-S5-open12-phone-*`, `after-S5-1100-light`.

What I see, beside `D-closed-1440-light`, `D-open3-1440-light`, `D-open12-phone-light`:
- It matches the drawing: legend Workers, home b's chip on the top edge (right), the Total line over the combobox row in shared columns,
  the chevron, the marks in the owner's tokens, `max` / `paused` in warn boxes; the open list has the head, Total, the projects, home b
  with its stale note, + Add a project / Capacity settings.
- The header stays one row at 1440 in every state; its bottom edge sits at ~86-88 px in each picture (measured by eye on the
  screenshots: norn shot has no eval step).
- The Check-ins box is one line at 1440 in every drawn state (busy, idle, max, Total with its long legend, paused, open).
- The 12-project list scrolls inside (scrollbar on the rows only; head, Total, home b and the foot stay); the header does not grow.
- 390 px: the box on its own full-width row, merge and Codex gone from the closed lines; the list a bottom sheet with 44 px rows above
  the page bar; no horizontal scrollbar in any phone picture (by eye; the CI page test dash-nav checks scrollWidth at 390).

Fixed from the pictures (`57f7b6e1`):
- home b's chip sat on the totals line (fieldset padding box starts under the legend): `top:-17px` puts it on the border.
- a long list's scrollbar shifted the project rows' numbers ~14 px left of the head / Total / home b columns: above phone, a thin
  scrollbar and the rows' right padding given to it (`.wklist.long .scr .lr{padding-right:1px}`).
- the phone sheet's foot (+ Add a project, Capacity settings) was under the 58 px page bar (the header's stacking context is below it):
  `bottom:58px`, as the More sheet; `Total` was cut to `To…` on the phone: its `all n projects` hides there.
- at 1100 and 760 px the header scrolled sideways (the Check-ins buttons no longer wrap). Decision: **below 1280 px merge and Codex
  leave the closed lines** (they stay in the list); from 1100 px up the Check-ins status gives up width (…, full text in its title);
  **below 1100 px the header wraps** (Check-ins box and cog to a second row, right-aligned) rather than scroll sideways. A `flex-wrap`
  at all widths broke the cog alone onto a row at 1100 (wrap is decided before shrink), so it is only below 1100.

### Not verified
- No scripted measurement of header height / scrollWidth (the browser parts of dash-nav / pause-dash are CI's); by eye only.
- The browser part of pause-dash (now picking through the box) and of dash-nav have not run here.

### Slop check
- `131c7f8` fixes the two BLOCKs `norn done` listed: K1 (a blank line at the end of dash-timechart.test.mjs) and K16 on
  `listOpts`' `{ id: 'all', label: 'Total' }` - `all` is the `?project=all` value the brief keeps; the label is now the box's `label`
  parameter (one label for box, list and type-ahead), which also removed a real inconsistency. 0 BLOCK after.
- Shadow (non-blocking) ratchets reported: `workersBox` complexity 56, `listKey` 26, headcount's row mapper 20 -> 21 (cap 20). Left
  as is: splitting them is a refactor beyond this stage; a follow-up can extract the row builders.

## Round 3b (RUN-a-2509): Done check RED outside Scope - STOPPED
Norn's Done check ran two more test files that read the removed picker / pool line; both are outside the brief's Scope:
- `tests/dashboard.test.mjs:134` asserts the shell has `id="project"` and `id="pool"` (now gone by checklist item 3). Fix: replace
  `'project', ... 'pool'` with `'workers'` in that id list.
- `tests/ui.test.mjs:106` (phone test) asserts a `header select` rule with `min-width:0` / `max-width:100%` (the picker's phone rule,
  deleted by brief point 6). Fix: assert the Workers box's phone rule instead (`.wkbox{order:9;flex:1 1 100%` in the <=700 px block)
  and retitle "the project select shrinks" -> "the Workers box takes its own row".
Both are reader changes the brief itself demands (point 8: every reader changed), but its stop rule forbids files outside Scope, so
the next run needs `tests/dashboard.test.mjs` and `tests/ui.test.mjs` added to Scope. Everything else is committed (`131c7f8`) and green.

## Round 3c (this run): the two reds fixed - DONE
`origin/main` merged first (clean). Both files now in Scope (DEC-a-836); fixed as Round 3b described, meaning kept:
- `tests/dashboard.test.mjs` (`GET / serves the UI shell`): id list `project` / `pool` -> `workers` (the box's fieldset id).
- `tests/ui.test.mjs` (`phone width`): the deleted `header select` shrink rule -> the Workers box's own phone rule
  (`.wkbox{order:9;flex:1 1 100%` in the <=700 px block); title "the project select shrinks" -> "the Workers box takes its own row".
Commit `020170d7`. `norn tests run`: dashboard.test.mjs 10/10 pass, ui.test.mjs 15/15 pass, workers-box.test.mjs pass (reused).
No page code changed. Checklist items 1-6 unchanged from Round 3's evidence (section "## Checklist" above, all done).

### Round 3c, Done check red: dash-shell-1123
The `origin/main` merge brought road-hardening S4's All-projects "Open <project>" click, which set `$('#project').value` and fired
`change` on the removed select (dead, and dash-shell-1123 asserts no `#project` in index.html). It now calls `choose(id)`, the
Workers box's pick. Commit `74270ae5`; dash-shell-1123.test.mjs 7/7 pass.
