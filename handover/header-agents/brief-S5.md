# Norn / lane `header-agents` / S5: the Workers box replaces the project picker and the agent line

Directives DIR-a-94 and DIR-a-88, ruling DEC-a-757, roadmap item RM-a-77 (S5: RM-a-85). Agent: implementer. From the plan rewritten
by REDRAW RUN-a-2361 (`~/dev/sdd-codex-reviews/header-agents/PLAN-header-agents.md`; the form is
`SPEC-header-agents.md` section 10, the words section 3, the payload section 9).

## STOP FIRST: this stage waits for the owner's yes on the pictures

The owner sees form D as pictures in the Inbox question on lane `header-agents` titled "Workers box: is this the form? (pictures)".
Before anything else:

1. Find it: `norn rec list --project norn --kind Q --lane header-agents`, then `norn rec show <its id> --project norn`.
2. If the owner answered `yes`, `norn` or `nochip`: build that, with whatever he wrote beside it. Quote his answer in your notes.
3. If he answered `redo`, if it is open, was never filed, or was answered by anyone but the owner: change nothing and end with
   `norn done --outcome stopped --why "S5 waits for the owner's yes on the Workers box pictures (question D)"`.
   A look is the owner's to pick; the recommendation in the question is not a default.

## The owner's words (2026-11-30)

"i really like A and C. but instead of 'This Norn' it should just say 'Norn' or 'Total' with all of it being in a 'Workers' groupbox
or something like that. ... I think this is easily fixed with a kind of combobox selection of the whole thing - this also gets rid of
the actual project selection combobox, now the whole session thing with the diagnostic info about workers is the row of the project
combobox. you can then put the 'session' meta counts above that."

## What is there today (read these lines, not the files whole)

- `engine/dash/index.html` l.24 (`<select id="project">`), l.26 (`#pool`), l.94 (the `poolLine` import), l.151 (the draw),
  l.794-799 (`pauseWords`: the Check-ins words name the project), l.808-810 (the picker's options), l.819 and l.829 (flows that set
  the picker), l.880 (its `onchange`).
- `engine/dash/widgets.mjs` l.44-62 `poolLine`; `engine/dash/shell.mjs` l.49 `checkinStatus`, l.51-54 `renderMore` (the sheet precedent).
- `engine/dash/css/base.css` l.17 (header gap), l.21-27 (`.pool`, `.ckbox`, `#status`, `header #project`), l.347, l.422, l.436-437
  (phone rules for the picker and the line).
- `/api/strip` `headcount` (S2): every number the box draws. `headcount.homes[].caps` once S4 has landed.
- The drawing: `~/dev/sdd-codex-reviews/header-agents/mock/workers.html` (`?v=closed|open3|open12|variants|compare`) and
  `shots/D-*.png`, `shots/compare-D-1440-*.png`. A drawing, not code to paste: build the form on the real payload and the real tokens.
- Tests that read the picker or the line: `tests/dash-shell-1123.test.mjs`, `tests/dash-timechart.test.mjs` l.92-106,
  `tests/pause-dash.test.mjs`, `tests/dash-nav.test.mjs` l.99-103 and l.240 (the page part: CI runs it, change it too).

## What to build

1. **The box** (`widgets.mjs`, pure renderers over `headcount`): `workersBox(h, { project, open, label })` draws the fieldset
   (legend `Workers`), the totals line and the combobox row; `workersList(h, { project, active })` the open list. SPEC section 10
   has every cell, mark and word; the pictures show them. The label is `Total` unless the owner picked `norn` (then `Norn`); home b's
   chip on the box's top edge unless he picked `nochip` (home b then only in the list).
2. **It replaces the picker.** `<select id="project">` goes; every place that reads or sets it (index.html l.808-810, l.819, l.829,
   l.880) uses the box instead. Picking `Total` is today's "All projects" (`S.project = 'all'`); `+ Add a project` starts today's add
   flow; `Capacity settings` opens Settings at Capacity. The projects keep today's picker order, never re-sorted.
3. **Keys and focus** (SPEC section 10): combobox + listbox roles, `aria-expanded`, `aria-controls`, `aria-activedescendant`; Enter,
   Space, Alt+Down or a click opens; Up / Down, Home / End, type-ahead, Enter picks, Esc closes and returns focus, Tab and a click
   outside close. Write the key handling as one pure function (`listKey(state, key) -> state`) so the test drives it without a page.
4. **Live numbers** update in place in fixed-width columns: an open list keeps its rows, its active row and its scroll.
5. **Marks**: the state tokens of `norn.css` (`--tk-running`, `--tk-idle`, `--tk-parked`) at chip size; `paused` and `max` are words
   in a `--warn` box. No other icon. Palette variables only, no opacity, no `color-mix`. A number not known is a mute `?` with its
   reason in the tooltip; "not counted" is gone from the page.
6. **Phone** (below 700 px): the box takes its own header row, full width, merge and Codex leave the closed lines; the list opens as a
   sheet from the bottom with 44 px rows. Delete the `#pool` part of the rule at `base.css` l.436 and the picker's phone rules.
7. **The Check-ins box stays on one line at 1440 px**: its status drops ` in <project>` (`checkinStatus`, `shell.mjs` l.49); its
   buttons and status never wrap (`.ckbox button{white-space:nowrap}`; the status ends in … with the full text in its `title` when
   short of room); the header gap is 12 px above phone width and the header's spacer becomes `margin-left:auto` on the next item.
8. **No shims**: `#project`, `header #project{min-width:14em}`, `poolLine`, `#pool`, `.pool`, `.psep` are deleted with every reader
   changed (`shell.mjs` l.7 and l.58 comments, `engine/dash/README.md` l.24). `/api/strip` `pool`, `running.share` and the status
   strip's repeat are S6's: leave them for S6.

9. **Pause state per project** (critique RUN-a-2375, DEC below the plan): `headcount.norn.projects[]` carries no pause state and
   the API exposes only the selected scope's, so a paused project with an empty queue would read as idle. Add each project's
   effective pause mode to the headcount payload (`engine/lib/headcount.mjs`) and draw the marks and the paused total from it.
   A test covers: another project selected, a paused project with an empty queue still reads paused.

## Limits

- One form: the one he said yes to. No switch between forms, no setting for it. No fifth view on any page.
- The header stays one row at 1440 px and keeps its height (88 px in the drawing).
- Do not restart or change the live dashboard on port 8737.

## Look check

From a fixture dashboard (three projects as in the drawing, then twelve): the closed box in the four states (busy; idle; the picked
project at its max with home b stale; Total picked) and a paused project picked; the open list with 3 and with 12 projects; phone
closed and open; light and dark: `after-S5-closed-{1440,phone}-{light,dark}.png`, `after-S5-open-{1440,phone}-{light,dark}.png`,
and one at `--size 1100x400` (`after-S5-1100-light.png`), in `~/dev/sdd-codex-reviews/header-agents/shots/`. Put them
beside `D-closed-1440-light.png`, `D-open3-1440-light.png`, `D-open12-phone-light.png` and say in your notes what you see: it matches
the drawing, the Check-ins box is one line at 1440 px in every state, nothing scrolls sideways at 390 px, the 12-project list scrolls
inside and the header does not grow. Between 700 and 1440 px the box may drop merge and Codex from its closed lines (they stay in the
list); say from which width.

Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`.

Scope: engine/dash/widgets.mjs engine/dash/index.html engine/dash/shell.mjs engine/dash/css/base.css engine/dash/norn/norn.css engine/dash/README.md tests/workers-box.test.mjs tests/dash-shell-1123.test.mjs tests/dash-timechart.test.mjs tests/pause-dash.test.mjs tests/dash-nav.test.mjs tests/norn-look.test.mjs engine/lib/headcount.mjs engine/dash/server.mjs tests/headcount.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Done: each project's pause mode is in the headcount payload and a paused, empty project reads paused while another is selected; the owner's answer is quoted in the notes; the Workers box draws the totals line, the combobox row and the open list from `headcount` as SPEC section 10 says; it replaces `<select id="project">` everywhere it was read or set; keys, focus and the phone sheet work; the Check-ins box is one line at 1440 px in every drawn state; `#project`, `poolLine` and `#pool` are gone with every reader changed; tests prove the four states, a paused project, 12 projects in fixed order, the unknown and stale forms, the keys and the 390 px width; after pictures saved and described
Tests: tests/workers-box.test.mjs tests/headcount.test.mjs tests/dash-shell-1123.test.mjs tests/dash-timechart.test.mjs tests/pause-dash.test.mjs tests/norn-look.test.mjs
