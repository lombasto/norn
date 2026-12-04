# Workers box: the synced home as its own panel - 3 mock-ups

Local design notes (not for the Norn repo). Nothing in the product changed. Pictures: 1440 px wide, the Norn look on the dark
ground, drawn with the dashboard's own `css/base.css` + `norn/norn.css`, fonts and art. `current.jpg` is the real `workersBox`;
A, B and C are hand-written markup on the same classes. Each has a `-2x.jpg` zoom crop and its `.html` source (self-contained,
opens from disk). `mock.mjs` writes the HTML; `norn shot file:///...html --size 1440x<h> --theme dark` took the pictures.

Mock data: this home = norn 1 worker of max 2 (picked), kestrel paused (no cap of its own), sappers max 4, machine cap 8. Home b
syncs norn only: 1 running (`code-use` S7, 41 min), 1 queued (`ui-pass` S2), last publish 4 min ago, its machine cap 4.

## Recommendation

**After the owner's feedback (he prefers C): D, and ship the n/max fix first on its own.** D is C moved inside the Workers box
as its own section, so it belongs to the Workers area and still reads as other sessions. It scales to any number of homes.
See "D" below.

First round, before the feedback: A (side panel), because it is the only option that shows a row per synced project without a
click. It costs about 200 px of header width. C's panel was the proposed second step.

## D - C inside the Workers box (`D-inside-box.jpg`, `D-1-home-2x.jpg`, `D-4-homes-2x.jpg`)

**How many homes Norn supports: any number.** The fetch copies every `home/<id>` branch of the ledger that is not this
home's (`engine/lib/sync.mjs` l.216-219); an id is a letter plus up to 7 letters or digits, with no count limit
(`engine/lib/records.mjs` l.202); one machine is one home (`sync.mjs` l.59). The head count returns one row per other home
(`engine/lib/headcount.mjs` l.71; `server.mjs` l.1038-1044 walks every `<state>/homes/<id>`). Only the box is limited: it
draws the first home and "+n" (`widgets.mjs` l.68, l.71, l.78).

**Inside or beside: inside, as a section with its own sign.** Beside the box, the strip is a fourth, unlabelled thing in the
header between Workers and Check-ins. Inside, the legend "Workers" gives it its topic. Three things keep it a separate
session: the sign (sync mark + "Synced sessions"), a dashed divider, a darker ground. It must sit beside this home's rows,
not under them, or the header grows (B's fault).

- Shows, one home: line 1 the sign, line 2 the home as a field like the picked-project row: mark, name, n/max, the running
  lane and its stage, sync age. A click opens that home's panel (C's panel: a row per project, each run under it).
- Shows, several homes: the sign with the count, then one line per home for the two that matter most (running first, the
  busiest; then stale; then idle). The rest is "+2 more" on the sign's line; it turns amber and says "1 stale" when a hidden
  home is stale. "+n more" opens every synced session (name, n/max, the projects it works on, lane, age); a row there
  opens that home's panel. Drawn with 1, 2, 4 and 6 homes; the box is the same height and about the same width for all.
- n/max per home = its running workers of its machine cap. Both are in `/api/strip` today (`headcount.homes[].running`,
  `.caps.claude`), so the lines need only the lane from the "Data" work; the panel needs the per-project part.
- Width: the box is 607 px at 1440 px (368 px today); the Check-ins box keeps its full status. Below 1280 px the section
  folds to the sign and a count that opens the all-sessions panel; on a phone it is a group at the end of the list sheet.
- Cost: `widgets.mjs` - `workersBox` (the section replaces the chip), `homeOf` becomes all homes, ranked; new exported parts
  for the lines, one home's panel and the all-sessions panel; `workersList` loses the home row and the sentence.
  `index.html` l.1005-1012 (paint) and a second pop-up state (which home is open, or all) with its keys, as `listKey` has.
  `css/base.css` as in A. About one stage more than A (the pop-ups).
- Risk: "Total" on the left counts this computer only, now in a box that also shows other sessions. Drawn with the legend
  "Workers · this computer" over the left part; renaming the row is an open choice (below).

## What is wrong today (`current.jpg`, `current-2x.jpg`)

- Closed: home b is a chip on the Workers box's own top edge (`widgets.mjs` l.76 `hbChip`, l.105), so it reads as part of
  this home's box.
- Open: home b is a row inside this home's list, followed by the sentence about which projects are not synced
  (`workersList` l.125-128).
- A project row shows the bare count unless it is at its max (`workersBox` l.101, `workersList` l.121: `n/ceiling` only when
  `atMax`), and the slot cells show only the used slots. The Total row always shows n/cap.

## In all three options

- **n/max on every row** (0/8, 0/4, 1/2), with one cell per slot. Max = the project's own max, else the machine cap.
- This home's list holds this home's projects only. The home b row and the sentence are gone: the projects a home syncs are
  the rows in its own box.
- The synced home is drawn with a dashed border, a darker ground, a sync mark and its name in bold, and
  "synced 4m ago" in the legend. Stale: the same words in amber with a `stale` tag; the numbers stay.
- The first box's legend reads "Workers · this computer".

## A - side panel (`A-side-panel.jpg`, `A-side-panel-2x.jpg`)

- Shows: a second group box right of the Workers box, two lines tall like it. Legend = the home's name + "synced 4m ago".
  One synced project: its row (mark, name, n/max, queue), then what it runs (lane, stage, age). Two projects: one row each
  with the running lane at the end. More: the two busiest + "+1 more" in the legend.
- Why: meets every point of the request at a glance; no change to the header's height; the two boxes read as two sessions.
- Cost: `widgets.mjs` - `workersBox` (drop the chip, n/max), a new exported `homePanel`, `workersList` (drop the home row
  and the sentence), `homeOf` (per-project rows instead of one total), `hbChip` deleted. `index.html` l.24 (a second
  fieldset) and the paint code l.1005-1012 (it patches `.whb` today). `css/base.css` l.53 `.whb`, l.64 `.wnote`, the
  1280 px and phone rules (l.27, l.513-517). Data: see "Data" below.
- Risk: width. Below 1280 px it has to fold (to C's strip); on a phone it becomes a group box in the list sheet.

## B - stacked group box (`B-stacked-box.jpg`, `B-stacked-box-2x.jpg`)

- Shows: the same box under the Workers box, on the Workers box's own columns (workers, merge, Codex, queue), one row per
  synced project. The open list covers it, so the list ends with the same group box (there with the running lane).
- Why: the numbers of both homes line up; costs no width, so it works on narrow screens unchanged.
- Cost: as A, plus a shared column grid over two fieldsets and the group box drawn a second time inside `workersList`.
- Why not: the header grows from 84 px to 137 px on every page with one synced project, and by 23 px for each further one.
  No room for what it runs without a third line.

## C - strip + its own panel (`C-strip-popover.jpg`, `C-strip-popover-2x.jpg`)

- Shows: closed, one strip beside the Workers box: name, running count, "on norn", age. A click opens the home's own panel
  (not the project list): a row per project, then each run under it (lane, stage, role, age; queued ones too), and links to
  its runs and the sync settings.
- Why: the smallest header cost (about 220 px, one line) and the most detail on demand.
- Cost: as A for data and the list; plus a second pop-up with its own open / close / Esc / focus handling in `index.html`
  (the Workers list has `listKey`; this needs the same care) and its phone sheet.
- Why not as the main form: closed, there are no per-project rows; the request asks for them at a glance.

## Considered, not drawn

- Keep the chip and only reword the list's sentence: cheapest, but home b still sits inside this home's box.
- Tabs in the open list ("This computer | Home b"): the synced session is hidden until a click.

## Data (the same for A, B and C)

- Already in `/api/strip`: `headcount.homes[].by_project` (running and queued per synced project), `polled_at`, `stale`
  (`engine/lib/headcount.mjs` l.71-81).
- Missing, small: the per-project max of the other home. Each home already publishes it (`homecaps.mjs` l.19-23: `caps.json`
  per synced project carries `ceiling`), but `server.mjs` `headcountOf` (l.1028-1050) keeps only the newest file and
  `capsOf` (`headcount.mjs` l.36) keeps only the machine caps.
- Missing, small: what it runs. `headcountOf` already reads the other home's run copies (lane, stage, start time) and only
  counts them; `headcount()` would pass the running (and queued) ones on per project.
- Not in the head count today: the other home's check-in state, its usage, its open questions. Whether sync carries them
  elsewhere was not checked; if not, home b would have to publish them as it publishes its caps.

## Build stages (for A)

1. n/max on every row: `workersBox` l.101, `workersList` l.121, the `aria` words. Test: `tests/workers-box.test.mjs` (a row
   with 0 workers reads 0/max; no project max = the machine cap; no cap at all = the bare count).
2. Data: per-project `max` and `runs` in `headcount.homes[].by_project`; `headcountOf` keeps the caps per project. Tests:
   the head count's unit tests (a project ceiling wins over the machine cap; no caps file = no max; queued and running lanes).
3. The panel: `homePanel`, the list without the home row, `index.html`, the CSS and its fold below 1280 px and on a phone.
   Tests: `tests/workers-box.test.mjs` (1, 2, 3 projects; stale; idle; no other home = no box) + one look check at 1440 px,
   1100 px and phone.
4. Optional: C's panel as what a click on the box opens.

## Open choices for the owner

1. Direction: A (recommended), B or C.
2. How much the closed box says about the synced session: (a) project rows only; (b) + the running lane, its stage and age
   (as drawn); (c) the rest on a click (C's panel: every run, queued lanes, role). Also wanted: its check-ins state, its
   usage, its open questions? Those need new published data.
3. A project with no max of its own: show the machine cap (0/8, as drawn) or the bare count.
4. Legend words: "Workers · this computer" or this home's name; "Home b · synced 4m ago".
5. More than two synced projects in A: the two busiest + "+n more" (as drawn), or let the box grow wider.
6. Should a row in the synced box be a link (to that home's runs of the project)?
7. Several synced homes: one box each, or one box with a header per home. Today only the first home is drawn (`homeOf`
   l.67-73) and the rest is "+n". (D answers this: one line per home, two shown, the rest behind "+n more".)

For D:

8. Which two homes are the lines: running first, then stale, then idle (as drawn), or a fixed order by name.
9. A home's line: the lane and its stage (as drawn), or the project and the lane. Both do not fit the width at 1440 px.
10. The left row's label: keep "Total" under the legend "Workers · this computer" (as drawn), or rename it "This computer".
11. The sign's words: "Synced sessions" (as drawn) or another name.
