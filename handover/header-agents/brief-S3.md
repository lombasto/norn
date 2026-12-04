> MERGED (REDRAW RUN-a-2361, 2026-11-30): do NOT build from this brief. Form D's open Workers list is this table per project
> (SPEC section 10); what is left of it (the split by kind, why work waits, the outside sessions) is in brief-S6.md. See PLAN, "What S3 becomes".

# Norn / lane `header-agents` / S3: the full table one click from the header's agent line

Directive DIR-a-88, roadmap item RM-a-77. Agent: implementer. From the plan of RUN-a-2316
(`~/dev/sdd-codex-reviews/header-agents/PLAN-header-agents.md`; the why is in `SPEC-header-agents.md` sections 3, 5 and 6).
This stage does not wait for the owner's pick of the line's form: the table is the same for every form, and it opens from the line
as it is today.

## The owner's words

"a Norn (all project) wide view of workers active, reserved, etc across all projects on this norn session, as well as a per-project
view that shows how many workers are active in your currently active/selected project, and other relevant metrics ... info about a
synced system there as well (home b in our case) ... make it look proper".

## What is there today (read these lines, not the files whole)

- `/api/strip` `headcount` (S2; shape in SPEC section 9, counted by `engine/lib/headcount.mjs`).
- `engine/dash/widgets.mjs` l.34-42 `capStrip`: the pool per project as slot cells and numbers, used only in Settings > Capacity
  (`engine/dash/pages/settings.mjs` l.180). CSS `.wcap`, `.wslots` (`engine/dash/css/base.css` l.148-149).
- `engine/dash/index.html` l.26 `#pool`, l.151 where the line is drawn; l.31 `#pause-pop` and its handlers: the header's one
  popover today (`.ppop`, `css/base.css` l.377; phone l.423). l.186-192: on a phone the header controls sit behind More.
- Home b's planner (RUN-b-633, lane capacity-ux, RM-b-21) planned a stage "the capacity view - one machine-wide answer to what
  runs, what waits, why". This table is that view; see the last point below.

## What to build

1. A click (and Enter / Space) on the agent line opens a popover under it; Esc, a click outside or a second click closes it. One
   pure renderer `headcountDetail(h, { project })` in `widgets.mjs`; the page only places it. `aria-expanded` on the line.
2. Its parts, top to bottom:
   - **This Norn**: the `capStrip` rows for every project (reuse it; the picked project's name bold), fed from `headcount.norn`,
     then one line each for merge n / cap, Codex n / cap and every own-account executor n / cap.
   - **Why work waits**, one line per project with a queue, from the numbers only: `sappers: 5 queued - at its max (2)`,
     `pool full (8 / 8)`, `held by a pause: <its label>`, `reserve kept for norn`. No per-run reasons.
   - **The picked project** (not on "All projects"): its running agents by kind in words and numbers (`3 workers, 1 merge,
     1 Codex; check-in running; chat open; 2 helpers under workers`), queued, held, reserve, max. A link "Runs" to its Runs page.
   - **Each other home**: name or `Home <id>`, running by kind, queued, per synced project; `as of <time> (<age>)` from
     `polled_at`; the stale reason in the warning colour; `caps not published` where `caps` is null; the projects of `unsynced` named
     as "not synced: home b's work on them is not known".
   - **Outside Norn on this computer**: the two counts with the sample's time, or the reason it is unknown.
   - A link "Settings > Capacity".
3. Phone (390 px): the popover is a sheet as wide as the screen, nothing scrolls sideways; it opens from the line where the line
   is today (behind More).
4. Palette variables only, no opacity or `color-mix` (`engine/dash/norn/norn.css` l.1-6). Marks: running = play triangle,
   idle = hollow ring; everything else is a word.
5. Say in your notes whether home b's capacity-ux S2 is fully covered ("what runs, what waits, why") or what is left of it
   (expected: only per-run reasons), so home b can mark it overtaken.

## Limits

- The line's own form does not change in this stage (S5 does, after the owner's pick).
- Settings > Capacity keeps `capStrip`; do not copy it, call it.
- No fifth view on any page: this is a popover of the header, not a view.
- Do not restart or change the live dashboard on port 8737.

## Look check

`norn shot` with `--steps` that click the line, from a fixture dashboard with two projects, a queue, a synced copy of another home
(`tests/helpers/dash-fixture.mjs` has `homeCopy`) and one stale: `after-S3-1440-light.png`, `after-S3-1440-dark.png`,
`after-S3-phone-light.png`, `after-S3-phone-dark.png` in `~/dev/sdd-codex-reviews/header-agents/shots/`. Say in your
notes what you see: every number of the line is in the table with its word, the stale home reads as stale, nothing is cut at 390 px.

Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`.

Scope: engine/dash/widgets.mjs engine/dash/index.html engine/dash/shell.mjs engine/dash/css/base.css engine/dash/norn/norn.css engine/dash/README.md tests/headcount-detail.test.mjs tests/dash-capacity.test.mjs tests/norn-look.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Done: a click on the agent line opens the full table (this Norn per project, why work waits, the picked project by kind, each other home with its age and stale reason, outside sessions with the reason when unknown, the link to Settings > Capacity); it closes on Esc and outside click; it fits 390 px; a test proves each part, the unknown forms and "All projects"; after pictures saved and described; the notes say what is left of capacity-ux S2
Tests: tests/headcount-detail.test.mjs tests/dash-capacity.test.mjs tests/norn-look.test.mjs
