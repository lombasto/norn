# Norn / lane `header-agents` / REDRAW: the owner's own form - the project picker and the agent line become one "Workers" box - drawn as pictures, the plan and S5 rewritten

Directives DIR-a-94 and DIR-a-88, ruling DEC-a-757, roadmap item RM-a-77. Agent: planner. Written by the home a Norn
chat on the owner's order, 2026-11-30. You change no product code: you write mock-ups, pictures, the plan and briefs.

## The owner's words (2026-11-30, 6:55 PM CST, after the pictures of Q-a-116)

"i really like A and C. but instead of 'This Norn' it should just say 'Norn' or 'Total' with all of it being in a
'Workers' groupbox or something like that. the problem is C is more complete than A - it shows each project, the
workers, merge, codex, and queue, and then the total workers, but it's ugly and if we had a bunch of projects like 10+
it would not work. option a is prettier but also suffers that same multi-project pitfall. I think this is easily fixed
with a kind of combobox selection of the whole thing - this also gets rid of the actual project selection combobox,
now the whole session thing with the diagnostic info about workers is the row of the project combobox. you can then
put the 'session' meta counts above that. i think that would work really well."

## What is decided (his) and what is a default to draw (the controller's, his to correct)

His:
- The look of A (boxes with a legend, the slot meter) with the completeness of C (per project: workers, merge, Codex,
  queue; and the total).
- One group box named "Workers" (or close to it). "This Norn" becomes "Norn" or "Total".
- The control is a combobox: closed, its row is the picked project with its numbers; opened, one row per project with
  the same numbers. It REPLACES the project picker (`engine/dash/index.html` l.24, `<select id="project">`).
- The session's totals stand above that row.

Defaults to draw:
- The label "Total": a project is itself named norn and the logo beside it reads NORN. Draw "Norn" once beside it.
- The Total line doubles as today's "All projects" entry: picking it shows all projects.
- Home b in two places, both drawn: a chip with its age at the end of the totals line; a last section of the open list.
- The projects keep a fixed order (today's picker order), never re-sorted by activity. A paused project (kestrel today)
  and a project at its max carry a mark that passes the owner's icon rule.
- A native select cannot hold such rows. It is a listbox of our own: combobox + listbox semantics, arrows, Home / End,
  type-ahead, Enter, Esc, closes on a click outside; on a phone it opens as a sheet (the More sheet is the precedent,
  `engine/dash/shell.mjs` l.51-54 `renderMore`). The numbers in an open list stay live without moving the rows.

## Read (these parts, not the files whole)

`SPEC-header-agents.md` section 7 (the three forms and why), `PLAN-header-agents.md`, `question-body.md` and
`file-question.sh` (the form of the first question), the mock-ups in `mock/`, the pictures in `shots/`
(`compare-1440-light.png` first).

## What to produce

1. Mock-ups (in `mock/`) and pictures (in `shots/`, names `D-*`): the closed control in four states (busy; idle; the
   picked project at its max; Total picked); the open list with 3 projects and with 12 projects, two of them with long
   names (the list scrolls, the header does not grow); phone, closed and open; 1440 px; light and dark. One sheet
   `compare-D-1440-light.png` / `-dark.png`: today's header, the old option A, the new form closed, the new form open.
2. Hold it to these: at 1440 px the Check-ins box beside it stays on ONE line in every state (in option A's pictures
   it wrapped to two lines in two states); nothing scrolls sideways at 390 px; the project's name is the most
   prominent thing in the closed row and the row reads as something that opens (a chevron); every number sits under
   or beside a word naming it. A blind-label test for every new mark.
3. The plan: update `PLAN-header-agents.md`. S1 (the name-only picker) is dropped into S5 (DEC-a-758). Say what S3
   (the full table one click from the line) becomes now that the open list is a table per project: keep, shrink or
   merge into S5 - recommend one and say why. S2 (the count) and S4 (home b's caps) stay. Rewrite `brief-S5.md` for
   the new form (it carries a HOLD line today; remove it when the brief is yours); split S5 if it is more than one run.
4. ONE owner question in the form of the first: `question-body-D.md` + `file-question-D.sh`. "Is this the form?" with
   the pictures' paths, two to four options; the two small variations (the label, home b's place) are drawn in the
   same pictures and belong in that one question, not in questions of their own.

## Limits

- No product code. S2 and S4 may run meanwhile.
- Time budget 60 min; at twice that, stop and say where it stands.

Write your notes to ~/dev/sdd-codex-reviews/header-agents/NOTES-REDRAW.md, ending PLAN READY.

Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a `## Read next` list).
End with `norn done` (or `norn done --outcome stopped --why "<why>"`).

Scope: ~/dev/sdd-codex-reviews/header-agents/**
Done: the D pictures and the compare sheets taken and looked at; PLAN-header-agents.md and brief-S5.md rewritten for the form; question-body-D.md and file-question-D.sh written; NOTES-REDRAW.md ends PLAN READY
Tests: none
