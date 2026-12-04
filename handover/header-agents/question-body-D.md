Your form, drawn: the project picker and the agent line become one "Workers" box. Is this the form?

Closed, the box has two lines. On top, the totals for every project on this computer: Total, the worker slots as a meter with n / cap, merge, Codex, queue. Under it, the picker's row: the picked project's name in bold (the biggest thing in the box), its workers, merge, Codex and queue, and a chevron. Opened, it is a list with one row per project and the same numbers, in a fixed order that never re-sorts. "Total" at the top of the list is today's "All projects". Home b is the last section of the list, and a small chip on the box's top edge. Twelve projects scroll inside the list. The header does not grow. On a phone the box takes its own row and the list opens as a sheet from the bottom.

The whole idea on one sheet (today's header, the old option A, the new box closed, the new box open):

~/dev/sdd-codex-reviews/header-agents/shots/compare-D-1440-light.png
~/dev/sdd-codex-reviews/header-agents/shots/compare-D-1440-dark.png

Closed, in four states (busy; idle; sappers at its max with home b stale; Total picked), plus kestrel picked while paused:

~/dev/sdd-codex-reviews/header-agents/shots/D-closed-1440-light.png
~/dev/sdd-codex-reviews/header-agents/shots/D-closed-1440-dark.png
~/dev/sdd-codex-reviews/header-agents/shots/D-closed-phone-light.png
~/dev/sdd-codex-reviews/header-agents/shots/D-closed-phone-dark.png

Open, with 3 projects and with 12 (two of them with long names):

~/dev/sdd-codex-reviews/header-agents/shots/D-open3-1440-light.png
~/dev/sdd-codex-reviews/header-agents/shots/D-open3-1440-dark.png
~/dev/sdd-codex-reviews/header-agents/shots/D-open12-1440-light.png
~/dev/sdd-codex-reviews/header-agents/shots/D-open12-1440-dark.png
~/dev/sdd-codex-reviews/header-agents/shots/D-open3-phone-light.png
~/dev/sdd-codex-reviews/header-agents/shots/D-open3-phone-dark.png
~/dev/sdd-codex-reviews/header-agents/shots/D-open12-phone-light.png
~/dev/sdd-codex-reviews/header-agents/shots/D-open12-phone-dark.png

The two small choices, drawn one above the other: the label "Total" or "Norn", and home b with or without the chip on the box:

~/dev/sdd-codex-reviews/header-agents/shots/D-variants-1440-light.png
~/dev/sdd-codex-reviews/header-agents/shots/D-variants-1440-dark.png

Measured at 1440 px, with today's real Check-ins words: the Check-ins box stays on one line in every state, and nothing scrolls sideways on a phone (390 px). Three small changes were needed to fit, and all three are in the pictures:
- The Check-ins status drops "in norn". The Workers row beside it and both buttons already name the project.
- Check-ins never wraps. When it is short of room, its status ends in "…" and the full text is in the tooltip. Only one drawn state needs it: sappers with a tick running loses " · live".
- Home b's chip sits on the box's top edge, not at the end of the totals line. At the end of the line it made the box 76 px wider and pushed the header past 1440 px.

New marks: the pause bars and the word "paused" for a paused project, the word "max" for a project at its max, the slot meter, and the chevron. A helper with no context named all seven marks correctly (~/dev/sdd-codex-reviews/header-agents/shots/D-blind.png).

The numbers are made up to look like a real moment. The counting (S2) and home b's caps (S4) go ahead whatever you pick. Only the box (S5) and its follow-up (S6) wait for your yes.

Full reasoning: ~/dev/sdd-codex-reviews/header-agents/SPEC-header-agents.md section 10.
