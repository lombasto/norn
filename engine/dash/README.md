# Norn dashboard

Start: `norn dash` (serves http://127.0.0.1:8737 - machine.json `dash.port` / `dash.bind` - and opens the browser; `--port 0` picks a
random port, `--no-open` skips the browser, `--project <project.json>` limits it to named projects). Ctrl+C stops it. Node built-ins
only, bound to 127.0.0.1. Every POST needs the per-start token embedded in the page (a fresh random token each start).

## Where things are (stage NAV: 3 destinations, plain names, both looks)
The bar is **Lanes · Runs · More** (`shell.mjs` `BAR`), the same on a desktop and a phone (at the bottom there),
as link nav (`<nav>` + `aria-current`). Lanes is the landing page. **More** is a menu, not a page: a popover on a desktop, a
bottom sheet on a phone (`MORE`): **Health** = Spend, Slop, Tests, Code, Context; **History** = Records, Ledger, Docs; **Plan** =
Roadmap; each row shows its page's glyph before the word, as the bar does (`icons.mjs` `G`). Settings is no page of the bar or More: the cog at the top right of the header opens it over the page (`#setview`),
Close (Esc) puts the page back. When one of the More pages is open, More is marked current; a
Health page in a bad state puts a dot on More. Every page's label, tab id and URL are the same word (`?tab=runs` is Runs); an
unknown or retired id (`overview`, `work`, `health`, `history`, `home`, `talk`, `controller`, `inbox`) opens Lanes - there is no alias or redirect table.
Questions and the owner's cards are answered in the controller window's inbox panel, their one place (X2e: no page of their own); the
window's bar carries the one needs-you count. The strip's needs count and slow word, a question chip, a Lanes row's Answer, a Tests alert and a `#q=Q-n` link open the controller window's inbox panel (`cwindow.mjs`
`question`, the act `cw-panel`), and a MAIL chip opens Records with Mail on. A page with views (Slop, Context, Tests) shows its view switch on its own title
line, never as a row under the bar. One run URL: `?tab=runs&run=RUN-n` opens that run's feed; every Feed link goes there.
The status strip under the header (`renderStatus`, from `GET /api/strip`: the run records, never the run tree; `stripPainter` draws it again on the page's clock, so a time in it that passes is said to have passed) shows the page's
running count (its cap, reserve and merge slot are the Workers box's, never repeated), usage vs the weekly guard and the hourly cap, the next check-in (its latest time, as the last tick left it: the end of its quiet window and one more tick; a change brings it sooner) and the needs-you count; in the norn look as the three Norns.
The bar paints from the static page list before any fetch. `ui.mjs` registers each page in `PAGES` with its loader, renderer,
stream keys, project scope and any page query, selection and action handlers. `shell.mjs` derives `PAGE_KEYS` and builds the
counted action table (`pageActions` rejects duplicate names). A `pulse` refreshes the strip only; a record refetches the open
page only when the page reads that file.

`/api/strip` also carries `headcount`, the one count of the agents at work (`engine/lib/headcount.mjs`, pure; the server reads what
it counts over, `headcountOf`): `norn` = this home over every registered project, whatever the page shows (workers / merge / Codex
n of cap, own-account executors, queued, held, one row per project with its pause mode or `null`), `me` = this home's id and name (`null`
when nothing is synced), `homes` = each other home from its read-only run copy (without the runs whose work goes on here; `taken` =
how many queued ones of these this home took over, left out when none) with
its heartbeat (`polled_at`), the last fetch, `stale` (heartbeat older than `policy.sync.heartbeat_min`, or the fetch failed), its
machine caps (the newest of its published `caps.json`) and `by_project`: per synced project its running and queued counts, its `max`
(that project's published ceiling, else that home's machine cap; `null` when it published no caps for it) and `runs`, its lanes at work
(lane, stage, role - worker, helper or merge -, state, start; running first), `unsynced` = the projects with no `home.json`, `outside` = the sessions Norn did not start, as
`{ claude, codex, at }` or `{ unknown: '<why>', at }` (never a bare `null`). A number that is not known is `null` with its reason.
It is the header's one source: the old `pool` and `running.share` fields are gone (header-agents S6).

`/api/strip` also carries `reach`, phone access's state (`{ state, tone, words, at }`, remote-header S1): `engine/lib/reach.mjs`
`reachOf` folds one sample - `tailscale status --json` and `tailscale serve status --json` (execFile, side by side), machine.json
`dash.remote`, the paired devices and one self-probe of the address - into one of twelve states (off, Funnel on, not installed, not
running, signed out, Serve off, Serve elsewhere, Norn refuses, no answer, no device paired, no device online, ok). A strip request that
finds the sample older than 60 s starts the next in the background and answers with the last one: no page open, no `tailscale` call.
`GET /api/remote` answers on or off (`{ on: false, reach }` off); `?fresh=1` waits for a fresh sample (8 s at most, one younger than
5 s reused) and carries the chain (each link a tick or a cross with its fix) and the devices. The sampler is off in a test
unless `META_TAILSCALE` names a fake. `POST /api/remote/on` / `/off` (the desktop only, with the page token) run `remote.mjs`
`remoteApply`, the CLI's own core, and apply the new `dash.remote` at once (`setRemote`); a change to machine.json on disk (`norn remote
setup --apply` beside it) is taken the same way. No restart.

## What you see (from records, runs, heartbeats and transcripts - never from an LLM; re-renders on change via `/api/stream`, no timer)
- Header: the phone-access icon right before the cog (`shell.mjs` `renderReach`: a phone with the state's dot - a disc, a
  triangle or a square with !, none when off; its title the state's words); a tap opens `#reach-pop` (`renderReachPop`, drawing
  `pages/settings.mjs` `reachPanel`): the state, the address, the chain with the fix on each cross, your devices (online or last seen),
  Check again, Pair a device, Turn on / Turn off (each asked once; the steps and the done line show in the panel; a paired phone sees
  them greyed, "on the computer only"). Settings > Notifications > Reach Norn from your phone draws the same panel, with Revoke. At <= 700 px the header's gap is 6 px and the title gives up its tail, so the pair stays on the first row.
- Header: the Workers box (`widgets.mjs` `workersBox` / `workersList` / `listKey`, drawn from `headcount`): its totals line
  (`Total`: workers in use of the machine cap with a slot meter, merge, Codex, queue, every project), the combobox row that is the
  project picker (the picked project's mark - running, idle or paused - its workers as n/max with one cell per slot, also `0/8`: its
  own max, else the machine cap, with neither the bare count; the same on every row of the open list; `max` at its ceiling, merge, Codex, queue; or
  `Total` = all projects). Beside them, when another home is synced, the synced sessions (`syncedArea`, header-agents S8): a sync mark
  and `Synced sessions` (with the count), then a line for each of the two first homes - running first (the busiest first), then stale,
  then idle - with its mark, name, the n/max of its busiest project (that project's max there, else that home's machine cap; the bare
  count when it published no caps), the project and its lane at work (`idle` when none) and, when it is stale, an amber tag with the age
  of its numbers (`stale 42m`; a fresh home's age is in the tooltip, the list and the panel); the other homes are `+n more`, amber
  with `n stale` when a hidden one is stale. Then the totals line is named after this home instead of `Total`. Below 1280 px, and where
  the header has no room for the lines (`index.html` `foldSynced`: it takes 1290 to 1660 px, by the project's name, the lane and the
  look), the area folds to the sync mark and the count (amber when a home is stale) on the box's top edge; on a phone it leaves the closed box.
  A click on a home's line (or its row in the open list) opens that home's panel (`homePanel`, S9:
  a row per synced project with its n/max, each run under it with lane, stage, role, queued and age; why when stale; no link to its runs,
  the Runs page has none for another home); `+n more` or the folded count opens every synced session (`allPanel`: a row per home, a
  click opens its panel). Esc, a click outside or a project change closes it, the focus back on its button; on a phone it is a sheet. Open, one row
  per project in the picker's order, Total, the synced sessions (every other home, a row each with a row per synced project under it:
  its n/max and its lanes at work, and what they cover), a foot line (`3 queued are held: hemline is paused · outside
  Norn: Claude 2, Codex 0 at 18:07`, or why the outside sessions are not known), `+ Add a project`, `Capacity settings`. Each
  project row's tooltip gives its split by kind and why its queue waits (held by a pause, at its max, the pool full, a reserve kept
  for another project; `widgets.mjs` `waitWhy`), Total's the whole computer with the own-account executors by name and cap; on a
  phone (no hover) those words show under each row with queued work. A number not known is a mute `?` with its reason in the tooltip. The
  Check-ins box (status time in local time, check-ins on / paused, tick running, live, on one line; Pause / Resume, Run tick now);
  the cog (Settings, with Look and Theme inside). On a phone the Workers box takes a header row of its own (its list a sheet from
  the bottom) and the Check-ins box sits behind More. Every time on the dashboard
  is the browser's local time (`cells.mjs` `fmtTime` / `fmtDate`). What the next tick starts reads "the first tick after the pause" while its
  project is under Pause everything (`cells.mjs` `nextTick`; each strip answer words the open page again). The tab title shows `(n)` when something needs you.
- The controller window (`cwindow.mjs`, no page since X2c): the controller chat and the check-in thread beside every page - docked on a desktop at the first open, a bar above the tabs on a phone.
  Its inbox panel (Needs you, Now, Orders, Resolved) answers questions; under all projects the window shows the panel only, every project's questions.
- Tests: the suite, its cases (`&case=` opens one), sort and search; Code: the code map (`&file=` opens one file). Both read a file's text from `GET /api/source`.
- The inbox panel (`pages/inbox.mjs` `inboxPanel`): open questions with their options as small cards (key, text, cost; the recommended one marked, with its why) and a
  free-text answer; answered-not-applied questions. Its text goes through the one prose renderer
  (`prose.mjs`, on the Docs markdown stack): ids, lanes, PRs and commits as chips, file paths shortened (full path in the title, a
  copy button, the Docs reader when it can show the file), measurements, before -> after pairs, ranges and >= <= != ~ as symbols; a long
  body is a 3-line preview + "more" on the phone. A repeat-detector card its directive already asks for reads "Asked as DIR-n".
- Plan (`norn plan`): up next (every queued run in start order, what it waits for, its time estimate and start), the chains
  of runs that wait for other runs, landing next (finished work heading to main, in merge order).
- Spend: one screen - the last 24 h, the window total, runs, the guard and the top 5 spenders; Details opens the drawer with every
  breakdown (by lane, lane and stage, agent CLI, day, kind of work, check-ins, tokens) and the forecast (from `norn plan`). The
  advice icon shows the open model-advice cards. With API billing, which has no weekly limit, the last 24 h of spend against the
  daily cap in place of every % of the week: ~ marks a sum with an estimate in it (a run at work, or one cut off before the CLI
  wrote its cost), and a sum says how many runs recorded no cost.
- Roadmap (`norn road`): themes and items with a status derived from the linked lanes, runs and records (never typed); a tree
  or a board, filters, and this home's unplaced work that has no item yet. An item reads "queued" until its first run starts,
  then "building" with a run live or queued and "started, nothing running" with neither. `next:` names the first declared
  stage no run has carried, as `norn road next` does; with none the row says how what is left ended ("S3 ended stopped").
  `2/5 stages DONE` leaves out the runs that only brought the work to main (a merge, a resolve, a fix of a red check), unless
  the item lists one among its stages. A stage whose last run did not end done is over all the same when its work is on main, a record drops it, rules it landed or
  counts it done at its commit, or another run went on with it and is done. A declared stage that ran in lettered parts (S2a,
  S2c of S2) names them in place of "planned" and stays open until the item's stages say otherwise: no record tells which
  part was the last. An item with no work of its own whose items are all over says so ("under it: 3 shipped") and stays open
  too: what is filed under it need not be the whole of it.
- Lanes: the attention board (stage LANES), one list grouped by what the owner must do: Needs you (an Inbox row names the lane; a question every idle lane waits for is a row of its own),
  Running, Stopped, Waiting (the queued lanes in fill order, then the others, newest activity first), Planned (roadmap items, not lanes: below), To land; At another home (another home's lanes whose work is not on main, or with a run still waiting there for work taken over here: only that home moves them, and their line says what the copy of its records says; landed there, or taken over with nothing left there, they are under Old), Parked and Done,
  last 24 h folded; Old and Archived as links with counts. The group buttons are the filter (`&show=`), a type filter beside them. A row: the state tile, name + type, the now line, progress and pace (the elapsed-vs-budget
  bar is a CSS animation, no timer), the run strip (the retired Map's lane band as beads, the six newest runs by stage, each stage oldest first: a hand-off's next session joined, helpers, the open question),
  the PR track (done -> PR -> merged -> installed) and at most 3 actions. The chevron opens the lane in place (its run chain, one line per stage, each run
  marked hand-off, round n or fresh start; the brief checklist, why slow, the goal and its links); Esc closes it. No strip legend: the words are in the bead titles and the ? popover. Under 700 px a row is a card.
  A new project's first task and setup gaps on top.
  Planned (lanes-planned S3) = roadmap items with work left and no run queued or running, in the roadmap's order (horizon now, next, none,
  later): horizon now drawn, the others folded one line each with its count; a row is the item's chip (opens it in the Roadmap), its title,
  its lanes as `L:` chips, its next stage (by its code, S3; a declared line without one is said whole) and why it has not started (the
  state of a lane open for it, else the lane that ran it last). No strip, track or action: it is an item, not a lane.
- Runs: every running, queued and recent run as a tree (main session + subagents, Codex runs), tokens and context from the transcripts.
  Running first (stalled, slow, then the rest; newest start first in each), then the queue in fill order (project by project), then
  ended (latest end first). The `age` column: how long it ran (start to end, or to now), how long ago it ended; how long a queued run
  has waited. Chips filter by state (running / need a look / queued / finished / failed), kind (worker / check-in / helper) and
  project, a box by lane, and the window of ended runs (2 h / 12 h / 24 h / all today);
  the view lives in the URL (`&state=`, `&kind=`, `&proj=`, `&lane=`, `&window=`).
- Where the work is (run-closure S4, look C): every ended worker run carries its closure (`engine/lib/closure.mjs`, from the records
  and the cached `branches.json`; no git in a poll). Runs shows two columns after `lane · stage`: `ahead / behind` (its branch against
  main, or "branch gone") and `work`, the verdict as a mark and words (`cells.mjs` `closureCell`): check in a ring = closed (made no
  commit, or its commits are on main), arrow in a ring = carried (a run, an open PR or a deliverable carries commits not on main; the
  words say when that deliverable is parked or refused, and why), triangle = lost or off main (needs a look; a PR closed without a
  merge, or a merge reverted on main, leaves the work there), square = uncommitted files (never the check, even at 0 ahead), the muted ring =
  dropped; "waits for review" and "unknown" are words only. The shapes differ without colour. The ended line under pace reads why it
  ended · who reviewed it and what that review names (or waits for review) · what followed (its run id opens that run; that nothing
  did is said only of a badly ended run whose work is open); the drawer's Result adds own commits, branch ("none": a merge run's
  worktree stands on no branch; "not recorded": its end record names none), worktree and the facts' age past 20 min. An ended run that
  is dirty, lost or off main counts under "need a look" and stays listed whatever the window (at most 50, oldest first, then "n more").
- Every status a run has (runs-look S1, DIR-a-112): `runShowsOf` is the run's statuses, its primary (running, queued, finished, failed)
  first and "need a look" after it when it needs one (`lookOf`: a stalled or slow pace, a usage alarm, a dirty / lost / off-main
  closure). The row's state cell stacks both chips, each state chip counts every run that carries it, and the filter matches any of
  them. The drawer's Summary opens with "Needs a look": one card per reason - measured, compared with, may be fine, fixes, You can
  (`progress.mjs` `alarmWords` and `paceLook`, `runs.mjs` `closureLook`). A tool-spam card adds the breakdown its GRD keeps (by tool,
  the commands, the files read, the largest results by call number) and its stage peers' median tool share; that detail is measured in
  the tick's guard scan (`guard.mjs`), so a page request never parses a transcript. Lanes shows the same shapes beside the lane's one line
  (lanestate.mjs laneState, joined by the server as the row's `st` and `line`: what the lane is doing, why, and who moves it next), but
  from the state's facts, never from a run's closure: the row's `said` is `st.facts` as it prints them (`{ key, tone, words, track }`), a
  work or delivery fact is a work cell with the mark of its tone (`cells.mjs` `factCell`: green = on main or no commit, blue = on its
  way, red = off main or lost, amber = not checked or uncommitted, muted = dropped), the PR track is the delivery fact's `track`
  (dropped, superseded and reverted are words off the track), and every other fact is one muted line under the now line; only a
  lane whose `st.acts` hold archive leads with Archive, the primary act (never as advice), and its runs' rows offer Archive lane.
- Records: directives and decisions with their history; Add / Revoke directive, Overrule decision. Its Mail kind (off by default) lists the agents' mail, read-only (`GET /api/mail`).
- Docs: the project's `docs` list rendered as markdown (docs.mjs + pinned vendor/ libs, contents sidebar, record-id chips).
  Ledger: the project ledger, one row per entry, newest first (`ledger.mjs` parses check-in / minor / auto / controller lines into a headline + labelled sub-lines, record ids link to where they live, headings / prose as markdown), search + kind filter, 100 lines then "Show older" (`/api/ledger?count=&offset=`). Settings: categories from the schema (policy.mjs `SECTIONS`) with left nav, search (`@modified`),
  per-row file tag (machine `local/budget.json` | project `project.json` `policy`), modified marker + reset; Review changes shows
  a diff, Save writes atomically and refuses a stale version (409).

## Words (UX review 4: one name per thing, one count per thing)
The dashboard says these words and only these; a count of the same thing comes from one function, so every place agrees.
- **Controller window**: the controller chat and the check-in thread, beside every page (a page until X2c, named Talk before that; `talk` stays only as a run kind).
- **Lane** (`L:<name>`): one line of work with its own branch and worktree (a LANE record). Not "thread", not "task".
- **Run** (`RUN-n`): one session of an agent on a lane, from start to end. The Runs page lists them; the status strip's "running" counts
  runs in flight against the caps. **Worker** appears only in the cap names (`max_claude_workers`, `merge_workers`): the most runs at once.
  The Workers box shows the merge slot apart ("merge 1/1"): the merges in it are not counted against `max_claude_workers`.
- **Needs you**: an inbox row that waits for you - an open question, a curated file to apply, an approval card, a login or setup to do.
  Answered questions (waiting for the next check-in), model advice and an enforce card already
  asked for (its directive exists) are listed in the inbox panel for information but are not counted. ONE count: `terms.mjs` `needsYou` - the status strip, the window's bar and its Inbox button, the page
  title, the controller window's "needs you" filter and the project picker all show it (`tests/dash-counts.test.mjs`). Pending chat approvals in the controller thread
  are counted beside it by name ("+ n to approve"). The Roadmap says it of an item only for a linked question among those rows; an item held by a parked lane reads "parked".
- **Finding**: one open problem a check reports, shown where it is fixed: a file's on Context > Checks and beside its line in Docs, a run's
  (a code finding that holds its branch, a call the scope hook refused) as a chip on its row and a list in its drawer
  (`engine/lib/pagechips.mjs`). No page lists them all. What a code finding means and what to do (RM-27) is its rule's `explain` in
  `engine/lib/slop/rules/<id>.json`, printed under it by `norn slop check` and to the run that must fix it; a rule without it does not load.
- **Growth**, **chop**: the **Slop** page's words. Growth = the lines of code main gained in 7 days, tests, docs and config apart; SloppaChoppa's
  badge is its percent of the limit. A chop = one run that takes one piece of old slop out.
- **Hunk**: one proposed edit to one file, shown as a diff (a curated file or an audit card). Apply counts hunks.
- **Directive / Decision / Question** (`DIR-n` / `DEC-n` / `Q-n`): the record kinds; the Records page lists the first two.

## Status colours (UX review 3)
ok = green, warn = amber, bad = red, run (in progress) = blue, accent = needs you (cyan; Norn look: teal / mint). The accent is never the
bad colour, so an error never reads as a highlight; every chip's text is WCAG AA on its background in both looks and grounds
(`tests/dash-colours.test.mjs`). The Norn look picks the nearest palette.hex entries (palette lock).

## Writes
Every button writes through the records library (`engine/lib/records.mjs`, rules in `engine/prompts/RECORDS.md`): answers,
directives, overrules and stops become events; the generated views are re-rendered. The controller window talks to Norn's chat
(`engine/lib/chat.mjs`, prompt `engine/prompts/CHAT.md`), which records what you order through its own tools. Settings writes `local/budget.json`
and the project's `project.json` and regenerates the marked policy lines (`<!-- policy:<key> -->`) in `project.policy_targets`.

## API (GET, `?project=<name>`; strip / inbox / lanes / agents also take `all`)
Every route is a module of `engine/dash/routes/` (PLAN-W9 3.4), loaded by folder: `server.mjs` names no route, only the gate (the
127.0.0.1 / Host / Origin checks, a paired phone's cookie, an unpaired phone's pairing page and claim) and the POST token check run
before them. A module's default export takes the core's context `cx` and returns `{ routes: { 'METHOD /path': q => body }, prime(p,
folded), refresh(p), polled(p), sig(p), close(), share }`; a `path/*` key gets the rest of the path as `q.rest`; a GET that reads no
project state says `stateless` (no snapshot primed), one that reads every project `every`; a POST waits in the serial queue unless it
says `free`; `prime` adds the module's files to a GET's snapshot (`primeFor`: the core's files + every module's prime); another page's
share is `cx.use(name)`. A key in two modules or a use of a name no module has stops the start. The GETs, by module:
- `routes/shell.mjs`: `/api/projects`, `/api/strip`; `routes/inbox.mjs`: `/api/inbox`, `/api/handedit/diff`, `/api/mail` (Records' Mail kind) (and `POST /api/audit`, `POST /api/fixresult`: the tap on an audit's hunk, on a curated file); `routes/records.mjs`: `/api/records` (the list rows),
  `/api/record?id=` (one record whole, its drawer)
- `routes/lanes.mjs`: `/api/lanes`, `/api/lane`, `/api/branches`, `/api/deliverables`, `/api/plan`; `routes/roadmap.mjs`: `/api/roadmap`
- `routes/runs.mjs`: `/api/agents` (`&window=2h|12h|24h|today`: ended runs kept; default 2h), `/api/feed?run=RUN-n` (SSE live feed of one run)
- `routes/controller.mjs`: `/api/home`, `/api/chat/tail` and the chat POSTs (its lines and live events ride `/api/stream`), `/api/file`; `routes/adopt.mjs`: `/api/adopt`, `/api/adopt/repos`
- `routes/spend.mjs`: `/api/usage`; `routes/slop.mjs`: `/api/slop?part=` - a part is required (`growth`, `chops`, `rules`: a view each; `header`: what the page header, Runs and Settings read; none or another: 400 naming them) (and `POST /api/slop/chop`: find, start or skip the next chop, `norn slop chop` in a child; `POST /api/slop/rules`: the rule files' Record as found / Accept a hand edit / Undo, lib/slop/rulestore.mjs); `routes/tests.mjs`: `/api/tests`; `routes/code.mjs`: `/api/code`, `/api/source?file=` (a repo file's text), `/api/source/history`, `/api/source/blame`, `/code-map/`
- `routes/context.mjs`: `/api/instructions`; `routes/docs.mjs`: `/api/docs` (and `POST /api/curate`: "Curate this file"; `POST /api/docs/propose`, free: Docs > Rules' "Propose a guarantor"); `routes/ledger.mjs`: `/api/ledger`; `routes/settings.mjs`: `/api/settings`
- `routes/stream.mjs`: `/api/stream` (SSE state stream: record appends, flag flips, heartbeat pulse, derived changes - the page re-renders from it)
- `routes/remote.mjs`: `/api/remote` (and the desktop's `POST /api/remote/pair`, `/revoke`, `/on`, `/off`); `routes/guarantor.mjs`: `POST /api/guarantor`
- `routes/speed.mjs`: `/api/speed`, `/api/timing`, `/api/test/block` (test only); `routes/files.mjs`: `/` (the page), `/api/token`, the
  browser modules, `/pages/*`, `/css/*`, `/vendor/*` (by their folder's listing: a new page module needs no line), `/norn/*`

`/api/lanes` answers `{ lanes, planned, backlog, archived_n }` (`&archived=1`: `{ lanes }`, the archived rows alone). `planned` = the Planned group's rows (`engine/lib/planned.mjs`
`plannedRows` over the roadmap tree the dashboard holds, each with its `project`): `{ item, title, parent, horizon, rev, status, stage, says, left,
lanes: [{ lane, group }], reason, startable, place, next, project }`; `null` until a shown project's first tree is built (the page says the
roadmap is not read yet), a project whose tree is not in adds no row.
`/api/timing`: the server's own timings - requests slower than 1 s and event-loop stalls over 250 ms (with the requests that ran in
the stall, the refresher steps whose own sync part ran in it as `steps` and those awaiting a promise through it as `waiting`, and the
main thread's CPU over it: with less than half the stall's length it is `starved`, the machine's other work), the last 100 of each; also appended to `local/dash-timing-<port>.jsonl` (one file per port), held in memory and written each minute and at close, never by the request that noticed the row. Every answer carries `Server-Timing` (`app` = ms in
the server, `prime` = the snapshot read of a GET), shown in the browser's network panel. A GET reads one records fold per project (cached until a records file changes) and, beside it, that fold's lane index (`engine/lib/laneindex.mjs`), so the Lanes rows look up each lane's runs and questions instead of scanning every record per lane.

## Look
Norn (default; `engine/dash/norn/`: pixel kit, 9-slice panels, palette lock to `palette.hex`, integer art scale, state tokens and art behind one asset map `norn/assets.mjs`, drop-in folder `norn/art/`) or classic: Settings > Look, `?look=classic`, remembered per browser.
Norn vocabulary (display only; tab ids, routes, record kinds, paths and the CLI are unchanged): the bar is the same plain bar as
classic (the Norn group frames left the bar in UX review 2); the title says Norn and the header shows the wordmark; empty lists show
the empty-state art. In the Norn look the header's status strip is the strip of the three Norns (RM-18 S2), each part in its colour: Urd
(landed by the lanes today, usage), Verdandi (running, a link to Runs; parked), Skuld (need you, opens the controller window's inbox panel; queued; the next check-in). The picked art is vendored in `norn/art/` (source + name map in
its README). The classic look keeps the plain "norn" title and no art.

## Tests
`norn tests run tests/dashboard.test.mjs tests/ui.test.mjs tests/dash-counts.test.mjs tests/dash-colours.test.mjs tests/norn-look.test.mjs tests/norn-vocab.test.mjs tests/lanes-page.test.mjs` (fixture server on a random port, temp state).
