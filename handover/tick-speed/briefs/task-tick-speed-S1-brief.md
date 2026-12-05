# Norn / lane `tick-speed` / stage S1: a finished run's slot is filled in seconds, not behind a 20-55 min tick

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md (rule 9).
Worker: Opus 5.5, high.

The owner, 2026-12-03 ~4:45 PM CST, verbatim: "Speed up the tick then I guess." Context: with 3 Norn worker slots free, one run ran for
hours of the afternoon; queued P0 fix runs of red PRs waited for a tick.

## What was found (controller, 4:50 PM CST, state/norn/tick.log 20:00-22:51Z)
- A norn tick holds the project's tick lock 20-55 min (20:57Z "tick lock (stale 55 min) taken over"). Inside it: mergeq (refused,
  leader b, ~3 min), tests ci-sync, code links / use fold / rank / history, branches refresh, claims, sync publish (often "lock busy:
  norn-ledger.git/home.lock held > 20000 ms"), then the fill.
- Every run end fires an exit tick; while a schedule tick holds the lock it exits at once ("lock held (7 min) - exit", 22:25Z,
  22:28Z), so a freed slot waits for the next hourly schedule tick or the end of the long one.
- Three schedule ticks (12:00, 13:00, 14:00) were alive at once at 2:30 PM; their git calls slow each other.
- `norn fill` itself is slow (5:17 PM CST): a Norn fill started at 4:56 PM was still running 20 min later with nothing started, its
  children running `git -C state/sappers/wt/<lane> diff --name-only ...` and `merge-base` over EVERY Sappers lane worktree (tweaks,
  deploy, bots-tab ...). A Norn fill walks another project's worktrees through git on each call. Find which check does it (claims /
  overlap / collide over all projects' lanes), make it read a cached per-worktree changed-file set (keyed by HEAD + index mtime) or
  only the worktrees whose scope could meet the run, and measure the fill before/after. This is likely the biggest single cost.

## Checklist
1. Measure first: `norn code time run -- tick --project norn --dry` (home b's code-heat S5 profiler, docs/code-time.md) or the tick's
   own phase timings; write the phase table (phase, wall time, git calls) to NOTES. No guess.
2. Design, the proper option first: the fill (start queued runs into free slots) does not wait behind the upkeep. Expected shape: the
   fill takes its own short lock and runs at the start of every tick and on every exit tick even when the long upkeep holds the
   tick lock; the upkeep phases keep the tick lock. Name every alternative (async upkeep children, a separate upkeep schedule,
   per-phase locks) with why not. Fill correctness rules stay (caps, claims, holds, priority): read engine/lib/runs.mjs fill and
   engine/lib/tick.mjs.
3. Build it red-first: an exit tick while a long tick holds the tick lock starts the queued run into a free slot within the same
   call (a new tests/tick-fill.test.mjs; tests/queue.test.mjs covers the tick lock today).
4. The phase timings land in tick.log once per tick (one line: phase=ms ...), so the next slow phase is visible.

Coordinate: home b's dash-speed lane works on dashboard speed (RM-b-82); do not change engine/dash/**. Mail role:controller@b if a
phase you change is one b's lanes own.

Never: `node engine/bin/ci-suite.mjs`, page tests, a push or merge to main, `git stash`.
Stop rule: if the fill cannot leave the tick lock without a correctness risk you cannot test, stop with the design and the risk.
Time budget: 120 min; 2x = stop. End: `norn done` / `--outcome stopped --why W` / handoff with `## Read next`.

Builds on: none
Scope: engine/lib/tick.mjs engine/lib/runs.mjs engine/bin/norn.mjs tests/queue.test.mjs tests/tick-fill.test.mjs tests/tick-phases.test.mjs ~/dev/sdd-codex-reviews/tick-speed/**
Tests: `norn tests run tests/queue.test.mjs tests/tick-fill.test.mjs tests/tick-phases.test.mjs`
Done: NOTES gives the measured phase table and the design with alternatives; an exit tick fills a free slot while a long tick holds the tick lock (red-first test green); tick.log carries one phase-timing line per tick; committed on the lane branch.
