# Norn / lane `header-agents` / S2: the headcount - one count of every agent, per project and for the other home, on `/api/strip`

Directive DIR-a-88, roadmap item RM-a-77. Agent: implementer. From the plan of RUN-a-2316
(`~/dev/sdd-codex-reviews/header-agents/PLAN-header-agents.md`; the why is in `SPEC-header-agents.md` sections 2, 3, 5 and 9).
This stage does not wait for the owner's pick of the line's form: every form draws the same numbers.

## The owner's words

"the most glaring flaw is that it doesn't tell you how many agents of various kinds are active on the specific project. we need two
views in here - a Norn (all project) wide view of workers active, reserved, etc across all projects on this norn session, as well as
a per-project view ... also it should show info about a synced system there as well (home b in our case)".

## What is there today (read these lines, not the files whole)

- `engine/dash/server.mjs` l.887-902 `statusStrip`: `running` = Claude / merge / Codex counted over the page's projects (l.888-889,
  l.895), `pool` = `poolOf()` (l.906-909): Claude in use over every project + the process sample.
- l.333-341 `capacityOf`: per registered project `{ project, reserved, using, queued, ceiling }` and the machine cap. l.882-883
  `claudePool`: merges apart from lane workers. l.885 `stripShare`.
- l.543-554 `agentsSample`: the Claude / Codex sessions on this computer, once a minute; a failed sample is swallowed
  (`.catch(() => {})`) and the count stays `null`.
- l.644-647: the other homes' runs from their read-only copies (`copyItemsAsync(p.state, 'run')`, `engine/lib/records.mjs` l.434-449).
- `engine/lib/sync.mjs` l.75-98 (a home's receipt `seen.json` with `polled_at`, its heartbeat), l.324-326 `alertLimits`
  (`policy.sync.heartbeat_min`), l.343 `homesStatus`. `server.mjs` l.703-715 `syncInfo` (`fetched_at`, `fetch_error`), l.886 `homeNamesOf`.
- `engine/dash/widgets.mjs` l.51-62 `poolLine`: l.58 takes the Codex number from the process sample (`s.codex.norn`).
- `engine/lib/executors.mjs` l.168 `capsOfRun`; `engine/lib/status.mjs` l.162 (own-account executors, n / cap).

Three faults this stage ends (SPEC section 2): F2 "Codex not counted / 2" (the run records know the number), F3 the sample is
`null` on the live dashboard with no reason given, F4 merge and Codex counted over the page's projects while Claude is counted
over all of them.

## What to build

1. `engine/lib/headcount.mjs`, new, pure: run records in, counts out. One function counts a list of runs by kind
   (`workers`, `merge`, `codex`, `own` by executor name, `checkin`, `chat`, `helpers`, `queued`), used for this home's runs and for
   another home's copy alike. Use the split the engine already has (`capsOfRun`, `isLandingStage`, `mergeWorkers`,
   the heartbeat-fresh rule of `capacityOf`); do not write a second rule for what a worker or a merge is.
   (DEC-a-747) The heartbeat-fresh rule filters this home's runs only: sync publishes no run heartbeats, so another home's runs
   count by their recorded state, shown with the receipt's age. Red-first test: a copied running run older than `STALE_MS` still counts.
2. `/api/strip` gets the field `headcount` in the shape of SPEC section 9: `norn` (this home, **every** registered project:
   workers / merge / Codex n and cap, own-account executors, queued, held, and one row per project with its kinds, queue, held,
   reserve and ceiling), `homes` (per other home: running by kind, queued, per project, `polled_at`, `fetched_at`, `fetch_error`,
   `stale`, `caps: null`), `unsynced` (projects with no `home.json`), `outside`.
3. `outside` is `{ claude, codex, at }` or `{ unknown: '<why>', at }`, never a bare `null`: "not sampled yet", "process listing is
   off in a test", or the error of the failed sample. Find why the live sample stays `null` (NOTES of RUN-a-2316 names two suspects:
   a rejected promise at l.546-551 when a heartbeat file does not parse, and `listAgents` being `null`) and fix the cause you find.
4. The other home's `stale` = its `polled_at` older than `policy.sync.heartbeat_min`, or `fetch_error` set. `polled_at` missing
   (an older Norn there) is `null`, not stale. Reads on `fs.promises` only (a GET never reads sync: `tests/dash-async-census`).
5. The present line stops saying "Codex not counted": `poolLine` takes the Codex number from `headcount.norn.codex`. This is the
   one change to the line in this stage; its form is S5's.
6. `pool` and `running` stay as they are for the present line and the status strip (S5 removes what it replaces). No reader of
   `headcount` is built here beyond point 5.

## Limits

- No new page, no new look. No change to what a home publishes (that is S4).
- A number that is not known is `null` with its reason beside it; never 0, never a guess. Another home's cap is not known: `caps: null`.
- Nothing under `~/dev/sappers`, `sappers-wt` or `sdd-sappers` is opened or changed.
- Do not restart or change the live dashboard on port 8737.

## Look check

One picture of the present line with a Codex cap set and no Codex run live, from a fixture dashboard, saved as
`~/dev/sdd-codex-reviews/header-agents/shots/after-S2-1440-light.png`: it reads `Codex 0 / 2`, not "not counted".
Paste the fixture's `headcount` JSON into your notes.

Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`.

Scope: engine/lib/headcount.mjs engine/dash/server.mjs engine/dash/widgets.mjs engine/dash/README.md tests/headcount.test.mjs tests/dash-strip.test.mjs tests/dash-timechart.test.mjs tests/dash-shell-1123.test.mjs tests/dash-homes.test.mjs tests/dash-nav.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Done: `headcount` on `/api/strip` in the shape of SPEC section 9, counted by one pure module over this home's runs and the other home's copy; merge and Codex counted over every project; the outside sample carries its reason when unknown and the live cause of `null` is found and fixed; the present line reads the Codex number from the run records; tests prove each kind, the stale rule, the unknown forms and the all-projects scope
Tests: tests/headcount.test.mjs tests/dash-strip.test.mjs tests/dash-timechart.test.mjs tests/dash-shell-1123.test.mjs
