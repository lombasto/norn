# Norn / lane `header-agents` / S6: the old pool payload goes, and the open Workers list says why work waits

Directives DIR-a-94 and DIR-a-88, roadmap item RM-a-77 (with S5: RM-a-85; it closes S3's RM-a-83 too). Agent: implementer. From the
plan rewritten by REDRAW RUN-a-2361 (`~/dev/sdd-codex-reviews/header-agents/PLAN-header-agents.md`, "What S3 becomes";
the words are `SPEC-header-agents.md` section 3, the form section 10).

## STOP FIRST: S5 must have landed

First bring the worktree up to date: `git fetch origin main`, then `git merge --ff-only origin/main` (the branch has no commits of
its own; if the fast-forward is refused, end stopped and say why). Notes go in `NOTES-S6.md` beside this brief; end with `norn done`
(`--outcome stopped --why` / `--outcome handoff --handoff-file`, the hand-off with a `## Read next` list).

This stage changes the Workers box that S5 builds. Then: `git fetch origin main` and
`git grep -n "workersBox" origin/main -- engine/dash/widgets.mjs`. If it finds nothing, change nothing and end with
`norn done --outcome stopped --why "S6 waits for S5 (the Workers box) to land on main"`.

## What is there today (after S5; read these lines, not the files whole)

- `engine/dash/server.mjs` l.882-909 (`claudePool`, `statusStrip`: `pool`, `running.share`), `engine/dash/shell.mjs` l.57-66 (the
  status strip's Verdandi field repeats `cap · reserve · merge` for the project: SPEC F7), `poolOf` and `stripShare` (their readers).
- `/api/strip` `headcount` (S2): `norn.projects[]` carries `held`, `reserve`, `ceiling`, `checkin`, `chat`, `helpers`, `own`;
  `outside` carries the sample or why it is unknown; `homes[]` carries every other home.
- S5's `workersList` in `engine/dash/widgets.mjs` and `tests/workers-box.test.mjs`.

## What to build

1. **The old payload goes**: `/api/strip` `pool` and `running.share` are deleted with every reader (`statusStrip`, `poolOf`,
   `stripShare`, `tests/dash-strip.test.mjs`, `engine/dash/README.md`). The status strip's Verdandi field keeps `N running`, parked
   and slop and loses `cap · reserve · merge` (the Workers box says it).
2. **Each project row's tooltip** in the open list says its split and why its work waits, in words: `norn: 5 workers, 1 merge, 1 Codex,
   2 helpers under them, the chat; 4 queued: at its max (2)`; the reasons are held by a pause, at its max, the pool full, a reserve
   kept for another project. Total's tooltip says the same for the whole computer, with own-account executors by name and cap.
   **On a phone there is no hover and a tap selects the project** (critique RUN-a-2375): in the phone sheet the same words show
   as visible wrapping text under each row that has queued work.
3. **One foot line** in the open list, above `+ Add a project`: `3 queued are held: kestrel is paused · outside Norn: Claude 2, Codex 0
   at 18:07`. Outside sessions not known: `outside Norn: not sampled yet` or `sample failed at 18:07: <error>` (SPEC section 3).
   More than one other home: one row per home in the home section, the first by id on the box's edge.
4. Palette variables only; no new mark. The foot line wraps on a phone, never scrolls sideways.

## Limits

- No change to the closed box's lines. No fifth view on any page. Do not restart or change the live dashboard on port 8737.

## Look check

From a fixture dashboard (busy, kestrel paused with 3 held, outside sessions sampled; then the sample failed):
`after-S6-open-1440-light.png`, `after-S6-open-phone-light.png` and `after-S6-strip-1440-light.png` in
`~/dev/sdd-codex-reviews/header-agents/shots/`. Say in your notes what the foot line and two tooltips read, and that the
status strip no longer repeats the pool.

Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`.

Scope: engine/dash/server.mjs engine/dash/shell.mjs engine/dash/widgets.mjs engine/dash/README.md engine/dash/css/base.css tests/workers-why.test.mjs tests/workers-box.test.mjs tests/dash-strip.test.mjs tests/dash-shell-1123.test.mjs tests/headcount.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Done: S5 was on main when the run began; `pool` and `running.share` are gone from `/api/strip` with every reader changed; the status strip no longer repeats the pool; each open-list row's tooltip gives its split by kind and why its work waits; the foot line gives held runs and the outside sessions or why they are unknown; tests prove the reasons, the unknown sample and the phone width; after pictures saved and described
Tests: tests/workers-why.test.mjs tests/workers-box.test.mjs tests/dash-strip.test.mjs tests/dash-shell-1123.test.mjs tests/headcount.test.mjs
