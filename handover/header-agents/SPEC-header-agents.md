# SPEC: the header's agent line (lane `header-agents`, DIR-a-88, RM-a-77)

Planner RUN-a-2316, 2026-11-30. Code read at `bc7faa62` (main). Line numbers are of that commit.

## 1. What the owner wants from one look

How many agents work for him right now, on what, here and on the other machine, and whether there
is room for more. Today the header answers the first half for the whole computer only, as a run of
bold and plain words (`widgets.mjs` l.51-62 `poolLine`), and it wraps onto two lines at 1440 px
because the project picker beside it is 245 px wide (pictures `shots/live-*-1440-*.png`).

## 2. What is wrong today (each checked)

| # | Fault | Where |
|---|---|---|
| F1 | Nothing says how many agents run for the picked project. The only project part is `this project: reserve 0, max any`. | `widgets.mjs` l.60 |
| F2 | "Codex not counted / 2": the Codex number is the process sample (`s.codex.norn`), not the run records. The records know it (`running.codex.n` = 0 on the live strip) but the line does not use them. | `widgets.mjs` l.58; `server.mjs` l.895 |
| F3 | The process sample is `null` on the live dashboard for at least 13 minutes (`pool.sessions: null` at 00:06 and 00:19 UTC), so both session numbers read "not counted" all the time. A failed sample leaves no reason (`.catch(() => {})`). Cause not verified, see NOTES. | `server.mjs` l.543-554 |
| F4 | `merge n / cap` and the Codex cap are counted over the page's projects, the Claude number over every project: one line, two scopes. | `server.mjs` l.888-895 vs l.906-909 |
| F5 | The other home is not on the line at all. | - |
| F6 | The picker shows `name - title` and is as wide as its longest option (`norn - Norn - the meta controller (sdd-codex engine, dash, rules)`), with `min-width:14em`. | `index.html` l.808; `css/base.css` l.27 |
| F7 | The status strip under the header repeats the pool for the project in words: `norn: 1 running · cap any · reserve 0 · merge 0 / 1 reserved`. | `shell.mjs` l.65-66 |
| F8 | On a phone the line is hidden until More is open. | `css/base.css` l.436 |

## 3. What is counted, and its words

One vocabulary, used by the line, its tooltips and the detail.

| Word | What it is | In the header | Source |
|---|---|---|---|
| **workers** | Running lane runs on the Claude worker cap (planner, implementer, reviewer ...), not interactive, not a check-in, heartbeat fresh | yes: in use / cap for this Norn; a count for the project | `capacityOf` (`server.mjs` l.333-341): `rows[].using`, `cap` = `budget.max_claude_workers` |
| **merge** | Running landing-stage runs in the merge slots | this Norn: n / cap (A, B, C); project: C only, else in the tooltip | `claudePool` (`server.mjs` l.882-883), `mergeWorkers` (`runs.mjs` l.547), counted over **every** project (fixes F4) |
| **Codex** | Running runs whose executor starts with `codex` | this Norn: n / cap | run records (`statusStrip` l.889 `codexR`), cap `budget.max_codex`, over every project (fixes F2, F4) |
| **own-account** | Running runs of a configured executor that is not Claude or Codex (Grok ...) | no; the detail, one row per executor with its cap | `capsOfRun` (`executors.mjs` l.168), the rule `status.mjs` l.162 already prints |
| **queued** | Runs in state `queued` | yes: one count per view | `capacityOf` `rows[].queued` (Claude cap) plus queued Codex / own-account runs |
| **held** | Queued runs a pause or a hold keeps from starting | no; the detail, and the tooltip of "queued" says `5 queued, 4 of them held` | `/api/strip` `waiting.held` (`pauseView`) |
| **reserve / max** | The project's share of the pool | "at max" appears when the project's workers reach its max; the numbers are in the tooltip and the detail | `shareOf` (`server.mjs` l.338, l.885) |
| **check-in** | The tick's own run | no: the Check-ins box beside the line already says `tick running` | - |
| **chat** | The Controller chat session (kind `interactive`) | no; the detail | run records, kind `interactive` |
| **helpers** | Sub-agents a worker started (role `helper`) | no; the detail (`3 workers, 2 helpers under them`) | run records, `data.role === 'helper'` (as `progressOf` l.559 tells them apart) |
| **outside Norn** | Claude Code and Codex sessions on this computer that Norn did not start | no; the detail | `agentSessions` (`engine/lib/agentprocs.mjs`), sampled once a minute |

The project's one header number, **running**, is workers + merge + Codex + own-account runs of that
project: every agent doing work for it. Its tooltip gives the split.

### When a number is not known

- The header never prints "not counted". A number the server does not have is drawn as a mute `?`
  with a tooltip that says why and since when. A `0` is only ever a counted zero.
- Run-record numbers (workers, merge, Codex, own-account, queued) are always known: they need no
  process sample. That removes "Codex not counted" for good.
- The one sampled number, outside sessions, lives in the detail, where there is room for a
  sentence: `not sampled yet`, `sample failed at 18:07: <error>`, or the two counts with the
  sample's time. `/api/strip` `headcount` carries that state (`outside: { claude, codex, at }` or
  `{ unknown: '<why>', at }`), never a bare `null`.

## 4. The two views

**This Norn**: every project registered on this computer (this home). Workers in use against the
machine cap as a meter (one cell per slot), merge n / cap, Codex n / cap, queued.

**The picked project**: its running agents (the number F1 misses), its queue, and "at max" when its
workers reach its max. Reserve and max as numbers in the tooltip and the detail.

**"All projects" picked**: there is no picked project, so the project part is absent, not empty.
The detail then lists every project (it always does).

How the two sit together is the owner's pick (section 7): side by side as labelled boxes (A),
one strip where the picked project's slots have their own colour (B), or two rows of a grid (C).
None of the three switches views: both are on screen at once, because switching costs a click for a
number he wants at a glance.

## 5. The other home

What this home already has of home b, with no change to what b publishes:

| Fact | Source | Note |
|---|---|---|
| b's runs, running and queued, with kind, executor, lane, stage | b's read-only copy: `copyItemsAsync(p.state, 'run')` (`records.mjs` l.445), as the Runs page reads it (`agents(..., { homes: true })`, `server.mjs` l.644-647) | Only for a **synced** project. Live: `norn` is synced (home a), `kestrel` and `sappers` are not (`/api/settings` `sync.projects`). |
| b is alive: its heartbeat | b's receipt `homes/b/seen.json` `polled_at`, rounded down to 5 min (`sync.mjs` l.75-98; `homesStatus` l.343 reads it) | Live: `2026-12-01T00:15:00Z`, 5 min old. |
| when this home last fetched | `<ledger>/sync-fetch.json` `fetched_at`, `fetch_error` (`syncInfo`, `server.mjs` l.708-713) | Live: fetched 00:07:55Z, no error. |
| b's name | `home-names.json` (`homeNamesOf`, `server.mjs` l.886) | Live: `{}`: b has no name, so it reads `Home b`. |

What is **not** known: b's caps (`budget.json` is machine-local, nothing in `sync.mjs` publishes it),
b's sessions outside Norn, b's work on a project that is not synced, whether a run b records as
running still has a fresh heartbeat on b.

So the line shows for home b: **running** (a count, no cap), **queued**, and the **age** of the
numbers = time since b's heartbeat (`polled_at`), in the short form (`2m`, `1h36`).

- Fresh: age below `policy.sync.heartbeat_min` (default 15, `sync.mjs` l.324-326) and no fetch error.
- Stale: older than that, or `fetch_error` set. The age turns to the warning colour and the tooltip
  says which: `home b has not published for 1 h 36` or `the last fetch failed at 18:07: <error>`.
  The counts stay (they are the last known), never zeroed and never guessed.
- b's heartbeat unknown (an older Norn on b): age reads `?` with that tooltip.
- A picked project that is not synced: the home part is still shown (it is this Norn's other
  half), and its tooltip says `sappers is not synced: home b's work on it is not known`.
- No synced project at all (a solo Norn): no home part.
- Several other homes: one part per home in the detail; the header shows the first by id and
  `+1` (not drawn: there is one other home today).

b's caps (`2 / 8`) need a new published field: a stage of its own (PLAN S4), home b told first.

## 6. How it reads

- Meters, counts and marks; no sentence. Every part has exactly one tooltip (`title`) and the whole
  line one `aria-label` that says everything in words for a screen reader.
- Marks keep the owner's universal shapes: running = play triangle, idle = hollow ring. No other
  icon: queued, merge, Codex, max are short words, so the blind-label test has only two shapes to
  pass, both from the standing set.
- Palette variables only (`--accent`, `--mute`, `--warn`, `--line` ...), no opacity or
  `color-mix` (norn.css PALETTE LOCK, l.1-6). The stale colour is `--warn`.
- One click on the line opens the detail (a popover like `#pause-pop`, `.ppop`,
  `css/base.css` l.377; a sheet at phone width): the `capStrip` rows for every project
  (`widgets.mjs` l.34-42, built already), the picked project's runs by kind, the other home's
  runs by project, outside sessions, and a link to Settings > Capacity. The detail is the same for
  all three options.
- 1440 px: the line fits on one header row with the picker at its name's width (pictures).
  Between 700 and 1440 px the line gives up parts in this order: Codex, merge, the home's age.
- Phone (390 px): the line is on screen (not behind More, fixes F8) in its short form: this Norn's
  meter and n / cap, the project's running and queued, home b's running and age. No sideways scroll.
- The status strip's Verdandi field drops `cap · reserve · merge` (F7): the header says it.

## 7. The three options (the owner picks one)

Replaced by section 10 (form D, the owner's own). Kept as the record of what he saw.

All three show the same numbers from the same payload; they differ in form, width and build cost.
Pictures: `shots/opt-{A,B,C}-{1440,phone}-{light,dark}.png`, four states each (busy; idle; the other
home stale with `sappers` at its max; "All projects"). Scratch page: `mock/header.html?opt=A|B|C`.

| | A: three boxes | B: one slot strip | C: a small grid |
|---|---|---|---|
| Form | Three small boxes with a legend each (`This Norn`, the project's name, `Home b`), the look of the Check-ins box beside them | One strip of slots: the picked project's in the accent colour, other projects' in grey, free hollow; a legend line under it; home b as a chip | Rows `This Norn` / project / `Home b`, columns workers, merge, Codex, queue |
| Width at 1440 | 400-470 px, the widest; Codex shows only while a Codex run is live | about 300 px | about 320 px |
| Phone | Its own header row (+44 px) | On the cog's row, no extra height | A 3-row block (+50 px) |
| Answers "how many on this project" | A labelled box: `norn ▶ 5 · 4 queued` | A legend entry: `■ norn 3` (workers only) | A row with every kind |
| Weak point | Needs the give-up order between 700 and 1440 px | Colour carries "mine / others"; the project's merge and Codex runs are only in the tooltip | Small text (11.5 px), reads as a table, not a glance; no marks |
| Build cost | Highest of the three (boxes + give-up order), still one run | Middle | Lowest |

**Recommended: A.** It maps one to one on what the owner asked for (this Norn, this project, the
synced home), every number sits under a word that names its view, and it uses a form the header
already has (the Check-ins box), so nothing new has to be learned. B is the choice if header width
matters more than labels; C if he wants every kind per project always on screen.

Considered and not drawn: **count chips without meters** (`▶ 7/8 · merge 1/1 · norn ▶ 5`): the
cheapest, but it is today's line with icons, still a run of text, which is the complaint. **A view
switch** (click to flip between this Norn and the project): halves the width, costs a click for a
number wanted at a glance, and hides one view at any time. **Colour per project in the strip**:
does not scale past three projects and breaks the palette's meaning of colour.

## 8. The project picker

Replaced by section 10: the picker becomes the Workers box's combobox row. S1 was dropped (DEC-a-758).

- Each option's text is the project's name only (`norn`, `kestrel`, `sappers`), then `All projects`,
  `+ Add a project` as today.
- The control is as wide as the **picked** name, not the longest option. A native select sizes to
  its longest option (`+ Add a project`), so the width is set from the picked label (a CSS variable
  the script sets, so the phone rule at `css/base.css` l.422 still wins), on load and on change.
- Title and folder: each `<option>` carries `title="<title> · <folder>"` (browsers that show option
  tooltips do), and the select's own `title` is the picked project's `<name> - <title> · <folder>`,
  which every browser shows on hover. `/api/projects` (`server.mjs` l.2070) gains `root`.
- `header #project{min-width:14em}` (`css/base.css` l.27) and its comment go.
- Gain at 1440 px: the picker goes from 245 px to about 70-100 px.

## 9. The payload

`/api/strip` gets one field, `headcount`, that holds everything the line and the detail draw; the old
`pool` and `running.share` go with the old line (no field kept for an old reader). The name is
`headcount` everywhere (the field, the module, the renderers `headcountLine` / `headcountDetail`, the
element `#headcount`): `agents` is taken by `/api/agents`, the Runs page's tree.

```
headcount: {
  at,                                  // when counted
  norn: {                              // this home, every registered project
    workers: { n, cap },               // cap null = no machine cap
    merge:   { n, cap },
    codex:   { n, cap },
    own:     [{ name, n, cap }],       // configured own-account executors
    queued, held,
    projects: [{ project, workers, merge, codex, own, queued, held, reserve, ceiling,   // ceiling null = any
                 checkin, chat, helpers }]
  },
  homes: [{ home, name,                // name null = no name set
            running: { workers, merge, codex, own }, queued,
            by_project: [{ project, running, queued }],
            polled_at, fetched_at, fetch_error, stale,     // stale by policy.sync.heartbeat_min
            caps: null }],             // S5 fills it when the home publishes its caps
  unsynced: [project names],           // projects whose other-home work is not known
  outside: { claude, codex, at } | { unknown: '<why>', at }
}
```

The counting is one pure function over run records (`engine/lib/headcount.mjs`, new), used for this
home's runs and for a home's copy alike, so the two halves cannot drift.

## 10. Form D: the Workers box (the owner's form, DIR-a-94, DEC-a-757; drawn by REDRAW RUN-a-2361)

Sections 7 and 8 are replaced by this one: the owner answered Q-a-116 with a form of his own. Section 7 is kept only as
the record of the options he saw. The words of section 3, the unknowns (section 3), the other home (section 5) and the
payload (section 9) stay.

Pictures: `shots/D-{closed,open3,open12}-{1440,phone}-{light,dark}.png`, `shots/D-variants-1440-{light,dark}.png`,
`shots/compare-D-1440-{light,dark}.png`, `shots/D-blind.png`. Scratch page: `mock/workers.html?v=closed|open3|open12|variants|compare|blind`.

**The control.** One group box, legend `Workers`, the Check-ins box's look. It replaces the project picker
(`index.html` l.24 `<select id="project">`) and the pool line (`#pool`). Inside, two lines share one set of columns:

| Line | Cells |
|---|---|
| Totals (mute label) | `Total` · workers `n/cap` + a slot meter (one cell per slot) · `merge n/cap` · `Codex n/cap` · `queue n` |
| The combobox row (bordered, reads as a select) | the picked project's mark + its name (15 px bold, the most prominent thing; cut at 12 characters with …, the full name in the tooltip) · workers `n` (or `n/max` + a `max` tag at its max) + one cell per worker · `merge n` · `Codex n` · `queue n` · a chevron |

- Home b: a chip on the box's top edge, opposite the legend (`Home b ▶ 2 2m`; the age in `--warn` when stale), and the
  last section of the open list. At the end of the totals line it widened the box by 76 px and pushed the header past
  1440 px (MEASURED), so it sits on the edge, where it costs no width and no height.
- Total picked (today's "All projects"): the row reads `Total  3 projects · 2 working · 1 paused`. The totals line stays put.
- Marks (the owner's state tokens, `norn.css` `--tk-running`, `--tk-idle`, `--tk-parked`): running = play, idle = ring,
  paused = pause bars + the word `paused`. At its max: the word `max` in a `--warn` box and the number in `--warn`. No
  other icon. The chevron and the slot meter are the two new shapes.
- Every number sits beside its word (`merge 1`), or, for workers, beside `Total` under the legend `Workers` and under the
  column head `workers` in the open list.

**The open list.** Our own listbox (a native select cannot hold these rows): a head row of words (`project`, `workers`,
`merge`, `Codex`, `queue`), then `Total  all 3 projects` (= today's "All projects", picking it shows every project),
then one row per project in the picker's fixed order (never re-sorted by activity), then `Home b  2m ago` with its
numbers and one line on what it covers (`Its work on norn only: kestrel and sappers are not synced.`), then a foot:
`+ Add a project` (today's last option) and `Capacity settings`. The head, Total, Home b and the foot stay put; past 8
projects the project rows scroll inside the list (picture `D-open12-*`); the header never grows. Numbers update in place
in fixed-width columns, so an open list's rows never move.

- Keys: the row is a `combobox` (`aria-haspopup=listbox`, `aria-expanded`, `aria-controls`, `aria-activedescendant`);
  Enter, Space, Alt+Down or a click opens; Up / Down move, Home / End jump, typed letters jump to the next name that
  starts with them, Enter picks, Esc closes and gives focus back to the row, Tab and a click outside close without
  picking. Home b and the head are not options.
- Phone (below 700 px): the box takes its own header row, full width (370 px at 390); merge and Codex leave the closed
  lines (they are in the open list); the list opens as a sheet from the bottom with 44 px rows (the More sheet,
  `shell.mjs` l.51-54, is the precedent). No sideways scroll in any state (MEASURED).

**The header around it (1440 px).** MEASURED with the mock on the real CSS, a 15 px page scrollbar, the real Check-ins
words (`Pause norn ▾`, `Run norn's tick now`), `5 need you` and SloppaChoppa's badge shown:

| State | Workers box | Check-ins box | Check-ins on one line |
|---|---|---|---|
| busy, norn, a tick running | 360 px | 523 px | yes, nothing cut |
| idle, norn | 358 px | 450 px | yes |
| sappers at its max, a tick running, home b stale | 380 px | 553 px | yes; its status loses ` · live` to … |
| Total picked | 347 px | 393 px | yes |
| kestrel picked (paused) | 396 px | 430 px | yes |

Header height 88 px in every state (Workers box 70 px). Three small changes make this fit, all in S5:
1. The Check-ins status drops ` in <project>`: the Workers row beside it and both buttons name the project already.
2. A Check-ins button and its status never wrap (today `.ckbox button{white-space:normal}`): short of room the status
   loses its tail to an ellipsis, the full text in its tooltip. The buttons name the project twice, so a long project
   name costs the status more; that is the price of NORN-PAUSE-NAMES-PROJECT, not changed here.
3. The header's gap goes from 16 to 12 px above phone width, and the spacer element becomes `margin-left:auto` on the
   item after it (one gap fewer).

**Blind-label test** (`shots/D-blind.png`, read by a helper with no context, RUN-a-2372, Grok): pause bars "pause"
(sure), slot meter "level meter" (fairly), ring "idle" (guess), chevron "dropdown" (fairly), play "play" (sure),
`max` "maximum" (sure), `paused` "paused" (sure). All seven pass.

**The two small variations** (pictures `D-variants-*`, the owner's to pick in the one question): the label `Norn` in
place of `Total`; no home b chip (home b only in the open list).
