# NOTES: REDRAW (lane header-agents, planner RUN-a-2361, 2026-11-30 19:52-20:20 CST)

Brief: `brief-REDRAW.md` (DIR-a-94, DIR-a-88, DEC-a-757, RM-a-77). No product code changed; the worktree is untouched
(`bc7faa62`). Time: about 30 min of the 60 min budget. RUN-a-2355 (the first try) hit the Fable limit after 7 minutes; its half-made
`mock/workers.html` was the start of this one (kept: the subgrid layout, the states; changed: everything below).

## What was made

- `mock/workers.html`: the owner's form D on a copy of the real CSS (`mock/real/`), with the real Check-ins words, `5 need you`,
  SloppaChoppa's badge and a 15 px page scrollbar, so the widths are honest. `?v=closed|open3|open12|variants|compare|blind`, `&m=1`
  prints the measured widths, `&ck=today` draws the Check-ins status as it is today.
- Pictures, all looked at: `shots/D-closed-{1440,phone}-{light,dark}.png` (busy; idle; sappers at its max, home b stale; Total picked;
  kestrel picked while paused), `shots/D-open3-…`, `shots/D-open12-…` (12 projects, two long names: the list scrolls, the header does not
  grow), `shots/D-variants-1440-{light,dark}.png` (label Norn; no home b chip), `shots/compare-D-1440-{light,dark}.png` (today, the old
  A, D closed, D open), `shots/D-blind.png`.
- `SPEC-header-agents.md` section 10 (form D; sections 7 and 8 point to it), `PLAN-header-agents.md` rewritten, `brief-S5.md` rewritten
  (the HOLD line removed), `brief-S6.md` new, `brief-S3.md` marked MERGED at its top, `brief-S4.md` pointed at the open list instead of
  S3's table (and `tests/headcount-detail.test.mjs` taken out of its test list).
- `question-body-D.md` + `file-question-D.sh`: the ONE owner question, "Workers box: is this the form? (pictures)", options
  yes / norn / nochip / redo, recommended yes.

## Measured (the mock on the real CSS, `norn shot`, 1440x600 and the phone preset)

- **The header at 1440 px** (MEASURED, light, 15 px scrollbar): Workers box 360 / 358 / 380 / 347 / 396 px and Check-ins 523 / 450 /
  553 / 393 / 430 px in busy / idle / sappers-at-max / Total / kestrel-paused; the Check-ins status and buttons on one line in all five
  (buttons 30 px tall, status 1 line); no sideways scroll; header 88 px tall, Workers box 70 px. In the sappers state with a tick
  running the status loses ` · live` to its ellipsis (7 px short).
- **Before the fixes** (MEASURED): with home b's chip at the end of the totals line and today's Check-ins rules, the Workers box was
  464-505 px, the Check-ins buttons wrapped to 2 lines (51 px) and the header ran 70-140 px past 1440 (sideways scroll).
- **Phone 390 px** (MEASURED): no sideways scroll in any state, closed or open (5 closed states, open with 3 and 12); the box 370 px.
- **Blind-label test** (helper RUN-a-2372, Grok, no context; the sheet `D-blind.png` only): pause bars "pause" (sure), slot meter
  "level meter" (fairly), ring "idle" (guess), chevron "dropdown" (fairly), play "play" (sure), `max` "maximum" (sure), `paused`
  "paused" (sure). All seven pass; out file `~/dev/sdd-codex/state/norn/delegate/RUN-a-2361-mx427ip507a1/out.md`.

## Decisions made here (DECISION-RULES: the smallest change that keeps the owner's form; each is in the pictures and the question)

1. **Home b's chip sits on the box's top edge, opposite the legend, not at the end of the totals line** (the brief's default). MEASURED:
   at the end of the line it widens the box by 76 px and the header no longer fits 1440 px with Check-ins on one line. On the edge it
   costs no width and no height. It stays the last section of the open list too. The question's `nochip` option is the other place.
2. **The Check-ins status drops ` in <project>`**: the Workers row right beside it and both Check-ins buttons name the project already.
3. **Check-ins never wraps**: buttons `white-space:nowrap` (today `normal`), the status ends in … with the full text in its title.
   I did not shorten the buttons' words (`Pause norn ▾`, `Run norn's tick now`, NORN-PAUSE-NAMES-PROJECT): they are what eats the
   width, but changing them is the owner's call; PLAN "Risks" names it.
4. **Header gap 16 -> 12 px above phone width, the spacer element -> `margin-left:auto`** (one gap fewer): 28 + 12 px for the box.
5. **The label Total** as the brief's default; `Norn` drawn as variation 1. The Total row of the open list is today's "All projects";
   picking it, the closed row reads `Total  3 projects · 2 working · 1 paused` while the totals line stays put (it never jumps).
6. **Marks**: the owner's state tokens (`--tk-running`, `--tk-idle`, `--tk-parked` in `norn.css`) for running, idle and paused; `paused`
   and `max` are words in a `--warn` box (DESIGN.md: status = shape + word + colour). New shapes: the slot meter and the chevron only.
7. **Workers' first number** sits beside `Total` under the legend `Workers`, and under the column head `workers` in the open list;
   every other number beside its own word (`merge 1`). The row repeats the words of the totals line: shared columns make that free.
8. **On a phone** merge and Codex leave the closed lines (they are in the open sheet); the box takes its own header row.

## The plan

- **S1** dropped (DEC-a-758). **S2** and **S4** stay; S4's brief now draws the caps in the Workers box if S5 has landed, else S5 does.
- **S3: merge into S6 (recommended).** The open list is S3's table per project already; what is left (the split by kind, why work
  waits, the outside sessions) becomes each row's tooltip and one foot line. Keeping S3 would make two tables with the same numbers.
- **S5 split in two.** S5: the box replaces the picker and the pool line (listbox, keys, phone sheet, Check-ins one line). S6: the
  `pool` payload and the strip's repeat go, plus S3's leftovers. S5 alone is a full run (a native control replaced by our own).
- **The tick hazard**: once this run ends DONE its folder's proposal is this run; S6 is then an OPEN stage while S5 is `later`
  (DEC-a-746, RM-a-85), so the tick would queue S6 first. S6's brief stops unless S5 is on main, and the check-in should rule it.

## Asks for the check-in or the controller (sent as MAIL-a-430 to role:checkin)

1. Run `sh ~/dev/sdd-codex-reviews/header-agents/file-question-D.sh` once (a worker run may not create a question).
2. Rule `norn proposal rule RUN-a-2361 S6 later` onto RM-a-85 (S5's item), so the tick does not queue S6 ahead of S5.
3. If you agree with the plan: `norn proposal rule RUN-a-2361 S3 drop` (merged into S6; RM-a-83 closes with S6).
4. Q-a-116 (the A / B / C question) is overtaken by question D; close it as the controller sees fit.

## Not verified

- **The real listbox's feel** (keys, focus, screen reader): the mock opens on a click only. S5's brief asks for a pure key function
  and CI's page tests.
- **Widths with a 12-letter project name picked at 1440 px.** Not drawn closed; the Check-ins buttons then carry the name twice and the
  status loses more to its ellipsis (GUESS: `tick running` too). The open list with long names is drawn.
- **The header between 700 and 1440 px.** Not drawn; S5 takes `after-S5-1100-light.png` and says from which width merge and Codex
  leave the closed lines.
- **The live header's height** (about 86 px today): READ from `live-norn-1440-light.png`, not measured.
- **Whether `norn proposal rule` accepts a stage of a run that ended minutes ago** before the tick runs: not tried.
- No test was run: no code changed (brief: "Tests: none").

## Mail

- MAIL-a-426 (usage guard: keep tool output small) read and acked.

PLAN READY
