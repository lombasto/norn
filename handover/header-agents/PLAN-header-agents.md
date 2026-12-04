# PLAN: header-agents

Spec: `SPEC-header-agents.md` (same folder); the form is section 10 (form D, the owner's own Workers box, DIR-a-94). First
plan RUN-a-2316; rewritten by REDRAW RUN-a-2361 (2026-11-30) after the owner answered Q-a-116 with form D (DEC-a-757).

Each stage is one implementer run with its brief `brief-S<n>.md` in this folder: what `norn proposal list` shows and what the tick
queues, the first open stage when the lane is idle (`engine/lib/proposals.mjs` l.16 `BRIEF_RE`, l.58-80 `proposalsOf`, l.112-123
`tickProposals`). One proposal per notes folder: the newest planner run of the folder (this one, once it ends DONE) carries the
stages, and the picks made on RUN-a-2316's stages still count.

Rules for every stage: CLAUDE.md of the repo (no shims: what a stage replaces it deletes, with every caller, test and doc changed;
dense one-line JavaScript; `norn tests run <files>`, never `node --test tests/`; no page tests in a run). Where a named test file has
a browser part, the run changes it and CI runs it; the proof a run runs itself is in its pure asserts. A stage that changes the page
ends with pictures in `shots/` taken with `norn shot` against a dashboard on a fixture or the stage's own worktree, never by restarting
the live one on port 8737.

| Stage | What | Pick so far | Depends on | Tests that prove it | Look check |
|---|---|---|---|---|---|
| S1 | ~~The picker shows the name only~~ | **dropped** (DEC-a-758): the picker becomes the Workers box's row in S5 | - | - | - |
| S2 | The headcount: one pure count of every agent by kind, per project and for the other home, on `/api/strip` `headcount`; "Codex not counted" ends | as planned | none | new `tests/headcount.test.mjs`; `tests/dash-strip.test.mjs`, `tests/dash-timechart.test.mjs`, `tests/dash-shell-1123.test.mjs` | `after-S2-1440-light.png` |
| S3 | ~~The full table one click from the line~~ | later (DEC-a-744, RM-a-83). **Recommended now: merge into S6** (below) | - | - | - |
| S4 | A home publishes its caps (`caps.json` per synced project), so the other home reads n / cap; home b is told first | later (DEC-a-745, RM-a-84); stays as planned, its brief now points at the open Workers list instead of S3's table | S2 | new `tests/home-caps.test.mjs`; `tests/sync.test.mjs`, `tests/headcount.test.mjs` | `after-S4-1440-light.png`, `after-S4-phone-light.png` |
| S5 | **The Workers box replaces the picker and the pool line**: the totals line, the combobox row, the open list (our own listbox, keys, the phone sheet), home b's chip and section; the Check-ins box kept on one line; `#project`, `poolLine`, `#pool` deleted | later (DEC-a-746, RM-a-85); **waits for the owner's yes on question D** | S2 | new `tests/workers-box.test.mjs`; `tests/dash-shell-1123.test.mjs`, `tests/dash-timechart.test.mjs`, `tests/pause-dash.test.mjs`, `tests/norn-look.test.mjs` (`tests/dash-nav.test.mjs`: CI) | `after-S5-{closed,open}-{1440,phone}-{light,dark}.png`, `after-S5-1100-light.png`, beside the `D-*` pictures |
| S6 | **The rest**: `/api/strip` `pool` and `running.share` deleted with their readers; the status strip stops repeating the pool; what is left of S3 goes into the open list: each row's tooltip with the split by kind and why its work waits, one foot line for held runs and the sessions outside Norn | new: to be ruled with S5 (see below) | S5 | new `tests/workers-why.test.mjs`; `tests/dash-strip.test.mjs`, `tests/dash-shell-1123.test.mjs`, `tests/headcount.test.mjs` | `after-S6-open-1440-light.png`, `after-S6-open-phone-light.png` |

## What S3 becomes: merged into S6 (recommended)

S3 was "the full table one click from the line": this Norn per project, why work waits, the picked project by kind, each other
home with its age, the sessions outside Norn. Form D's open list is that table per project already (workers, merge, Codex, queue per
project, the Total, home b with its age), one click from the header. What it does not show is small: the split by kind beyond the
four columns (own-account, chat, helpers), why queued work waits (held by a pause, at its max, the pool full, a reserve kept), and the
outside sessions with their sample state.

1. **Merge into S6 (chosen).** The leftovers become each row's tooltip (`norn: 5 workers, 1 merge, 1 Codex, 2 helpers under them,
   the chat; 4 queued: at its max`) and one foot line in the list (`3 queued are held: kestrel is paused · outside Norn: Claude 2,
   Codex 0 at 18:07`). No second table, so no second place where the same numbers can drift. Small: one run with the payload clean-up.
2. Keep S3 as its own popover. Not chosen: two tables with the same per-project numbers, one click apart.
3. Shrink S3 and keep it separate. Not chosen: a run of its own for two tooltips and one line.
4. Merge into S5. Not chosen: S5 is a full run already (a listbox of our own with its keys and a phone sheet).

`brief-S3.md` carries a MERGED line at its top and is not built from. If the check-in or the controller agrees, it rules
`norn proposal rule RUN-a-2361 S3 drop`; RM-a-83 then closes with S6.

## Why S5 is split into S5 and S6

The old S5 drew the line from the payload. Form D also replaces a native control with one of our own (a combobox and a listbox with
their keys, a click outside, type-ahead, a phone sheet), changes every place that sets the picker (`index.html` l.808-810, l.819,
l.829, l.880) and keeps the Check-ins box on one line. That is one run's worth on its own. The payload clean-up and the strip touch
`server.mjs` and `shell.mjs` and other tests; with S3's leftovers they make a second run that a reviewer can judge apart.

The order matters and the tick does not know it: once this run ends DONE, S6 is an **open** stage while S5 sits at "later", so the
tick would queue S6 first when the lane is idle. Two guards: S6's brief begins with a stop (S5 must have landed on main), and the
check-in or the controller rules `norn proposal rule RUN-a-2361 S6 later` onto the same roadmap item as S5 (RM-a-85) right after this run.

## The owner's question (question D)

One owner-only question, "Workers box: is this the form?", with the pictures (`question-body-D.md`, the command in
`file-question-D.sh`; a worker run may not create a question, `engine/lib/records.mjs` l.32, so the check-in or the controller runs
`sh file-question-D.sh` once). It carries the two small variations (the label, home b's place) as options of the same question. No
`--blocks`: S2 and S4 may run meanwhile. S5's brief begins with a stop: without the owner's yes it changes nothing.

## Options weighed for the order (kept from RUN-a-2316, updated)

1. **Count, the home's caps, the box, then the rest (chosen).** S2 and S4 do not depend on the form and go ahead. S5 waits only for
   the owner's yes on pictures he has seen. S6 follows S5.
2. Build S5 before S4. Possible: S4 is not needed by S5 (the box draws home b's running count; caps add `n / cap` once S4 lands).
   Whichever lands second draws the caps; both briefs say so.
3. One big stage. Not chosen: the listbox, the payload, the strip and the why touch `index.html`, `widgets.mjs`, `shell.mjs`,
   `server.mjs`, two style sheets and seven test files; a run that size hands off twice and cannot be judged from one set of pictures.

## What this plan covers of home b's capacity-ux S2

Home b's planner (RUN-b-633, RM-b-21; DEC-a-698: it waits) planned "the capacity view - one machine-wide answer to what runs, what
waits, why". Form D's open list with S6's tooltips and foot line is that view. What it leaves out: the reason one single queued run
waits (that is the Runs page's). Nothing of b's branch `norn/b/capacity-ux` is used.

## Risks

- **The header at 1440 px is full.** MEASURED: in the sappers state with a tick running the Check-ins status loses ` · live` to its
  ellipsis; a longer project name costs it more, because the Check-ins buttons name the project twice (NORN-PAUSE-NAMES-PROJECT).
  Nothing wraps and nothing scrolls sideways. If the owner wants the status whole at every name length, the buttons' words are the
  place to win it (`Pause ▾` / `Run tick`, the Workers row naming the project beside them): his call, not taken here.
- **A listbox of our own** has to match a native select's keyboard and screen-reader behaviour. S5's tests drive the key handling as a
  pure function; the page part is CI's.
- **The live process sample is `null` and the cause is not found** (SPEC F3). S2 has to find it; no header number depends on it.
- **S4 changes what a home publishes.** One small file per synced project, written only on change; home b is told first.
- **Test files with a browser part** (`dash-nav`, `dash-strip`, `dash-capacity`, `dash-homes`): a run changes them and cannot run them;
  CI on the pull request is their proof. `tests/dash-nav.test.mjs` l.240 waits for the text `Claude n / 2·`: S5 changes it.
