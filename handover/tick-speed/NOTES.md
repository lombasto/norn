# tick-speed S1 - NOTES (RUN-a-2871, lane branch norn/a/tick-speed)

Commit: d4e26fb4 feat(tick): fill before the tick lock and after the upkeep; one phase-timing line per tick
(engine/lib/tick.mjs, tests/tick-fill.test.mjs, tests/tick-phases.test.mjs). Not pushed (the brief does not ask for it).

## 1. Measured phase table
How: a `norn tick --dry` on the live state is NOT read-only (it sweeps, fills real queued runs with their real executor, commits
the ledger), so I did not profile one. The tick logs no per-phase time yet (item 4 adds it), so the wall times come from tick.log's
line timestamps (each row = from one logged line to the next; the steps between them run in code order). Git calls: measured
for the fill walk only (`GIT_TRACE` on the read-only dry walk `norn ready`, warm caches); the other phases cannot be counted
without running the live tick - from now on the new phase line gives each phase's wall time every tick.

Tick A: schedule tick 2026-12-03, lock taken ~22:18Z (busy afternoon, 3 schedule ticks alive). Tick B: schedule tick
2026-12-04 06:15Z (quiet night).

| phase (code order)                                   | A wall    | B wall | git calls                         |
|------------------------------------------------------|-----------|--------|-----------------------------------|
| lost sweep, orphans, derelicts, guard, claims        | ~3.5 min  | ~0.5 min | not measured                    |
| FILL (fillAll over every project state) + hold step  | 11.1 min  | 70 s   | warm walk: norn 6.0 s / 2 git, sappers 3.3 s / 1 git |
| mergeq spawn, follower PRs, fix, slop, models, tests | 3.7 min   | 48 s   | not measured (gh calls in PRs)    |
| code, branches (detached spawns)                     | 22 s      | 2 s    | 0 in the tick (children)          |
| routine ends, overlap, merge latch                   | 7.5 min   | 54 s   | not measured (gh + fetch)         |
| questions, PR questions, auto-merge, asks, paths, plans | 7.3 min | ~93 s (to collide) | not measured            |
| lanes, collide, fold, stuck, status, gate, ledger/sync | >= 7.5 min (lock 41 min old at 22:59Z) | - | sync publish often "home.lock held > 20000 ms" |
| total                                                | >= 41 min | ~5 min |                                   |

Tick 2026-12-03 21:40Z: claims 21:40:23 -> mergeq 22:03:18 = a 22.9 min fill. The fill is the largest single phase, and it ran INSIDE
the tick lock, so every exit tick in that window ("lock held (5/7/11 min) - exit", 22:23-22:28Z) did nothing.

Why the fill walk is slow under load: fillAll (fair-slots item 1) fills EVERY project state on the machine (norn, sappers, kestrel,
kestrel, crew, example...). Each queued row's collision term (runs.mjs collideTerm -> judgeLaunch -> intents.mjs gatherIntents ->
gitfacts.mjs worktreeFacts) diffs each running lane's worktree (`git diff --name-only <merge-base>`, plus merge-base / rev-list).
That is the `git -C state/sappers/wt/<lane> diff --name-only` the controller saw under a Norn fill. A cache already exists:
worktreeFacts keeps a worktree's file list per (HEAD, merge-base) for WALK_TOUCH_TTL_MS = 10 min, and merge-base is memoized, so
a warm walk costs 1-2 git calls (measured above). Cold (past 10 min) or under the 3-tick contention it re-diffs every worktree.
Not changed here: intents.mjs / gitfacts.mjs are outside this brief's Scope (follow-up below).

## 2. Design (proper option first)
Built: the fill leaves the tick lock.
- `fillStep` = fillAll + holdStep. fillAll already runs under each project's own queue lock (runs.mjs fillQueue: one filler at a
  time; a loser leaves a flag and the holder walks again, so no wakeup is lost) - that IS the fill's own short lock.
- tickPass: pause exit -> fillStep -> take the tick lock -> upkeep. An exit tick that meets a held lock has already filled.
- The in-lock fill moved from after the claims step to after the upkeep that frees or queues work (lost sweep, claims released,
  merge latch, path-to-main MERGE stages, plan stages, folds) and before the status, so that work starts in the same tick (before,
  a MERGE stage or plan stage queued by the tick waited for the NEXT tick's fill) and the digest still carries the hold row.
- Correctness rules unchanged: the walk (caps, claims, holds, priority, collisions, pauses) is the same walk; it already runs
  without the tick lock in the supervisor's end-of-run fill and in `norn fill`, so leaving the lock adds no new interleaving. The
  start fill uses the last fetched claim copies (as those two do); startRun's claim door still judges each start.
Alternatives considered:
- Per-phase locks (each upkeep phase its own lock): many locks, ordering between phases (claims before fill, latch before
  paths) becomes cross-process; large change, no gain beyond the fill. Not taken.
- Async upkeep children (the tick spawns the long phases detached and returns): the phases write the same records and depend on
  one another's order; detached children re-create the overlap the lock prevents. Not taken.
- A separate upkeep schedule (fill-only ticks every N min + an hourly upkeep task): a second scheduler entry per OS and per
  project; still leaves the exit tick blocked unless it is fill-only - which is what the built design does inside one entry. Not taken.
- A shorter LOCK_STALE_MIN: would let a second tick take over a live 50+ min tick (more concurrent git), not faster fills. Not taken.
- Cutting fillAll to the own project in the tick: breaks fair-slots item 1 (machine-wide caps). Not taken.
Known gap (minor, pre-existing order): a tick that exits at "check-in RUN-x running" (after the branches step) skips the refill;
its start fill ran, and the supervisor's end-of-run fill covers freed slots.

## 3. Red-first
- tests/tick-fill.test.mjs: a live 7-min tick lock held, a slot freed by a stop, an exit tick -> red on main
  ("the exit tick started the queued run": undefined), green after: the run starts in the same call, the lock text untouched,
  no check-in.
- tests/tick-phases.test.mjs: phaseClock unit (fake clock) + one phase line for a full pass and one for a lock-held exit -> red on
  the old tick.mjs (no phaseClock export), green after.
- `norn tests run tests/queue.test.mjs tests/tick-fill.test.mjs tests/tick-phases.test.mjs`: 3 files, 0 red.
- Also run: tests/status.test.mjs, tests/mergeq.test.mjs, tests/derelict.test.mjs green; tests/gate.test.mjs RED (see below).
  The run's test budget (3 min) then ran out: tests/checkin-diet, lifecycle, holds, norn-project NOT run (CI runs them).

## 4. Phase line
tick() writes one line per tick, after the ledger and sync steps: `<ts> tick <name> (<reason>): phases total=ms pause=.. fill=..
lock=.. lost=.. claims=.. mergeq=.. ... refill=.. stuck=.. status=.. rest=.. notices=.. ledger=.. sync=..` (0 ms phases left
out). A lock-held exit writes it too (pause / fill / lock only).

## Files outside the brief's Scope
- tests/gate.test.mjs line 205 MUST change and I could not: the scope hook refuses the edit (it is not in Scope:). It asserts the
  gate's `skip:` line is the LAST line of tick.log (`/skip: no change since RUN-1\n$/`); item 4 adds the phase line after it, so the
  test is red now. The exact change (as strict as before - the skip is still the tick's last event, then its phase line):
  `assert.match(fs.readFileSync(path.join(state, 'tick.log'), 'utf8'), /skip: no change since RUN-1\n\S+ tick \S+ \([^)]*\): phases [^\n]+\n$/, 'the skip, then the tick\'s phase line (tick-speed S1)');`
  No other test asserts tick.log's last line or line count (grep).

## Follow-up (not built; outside Scope)
- The fill walk's git cost (intents.mjs / gitfacts.mjs): key worktreeFacts' touched list on (HEAD, merge-base, index mtime) instead
  of the 10-min ttl so a cold walk re-diffs only changed worktrees, and skip gathering another project's intents when none of its
  queued rows can start (caps full). Measure the fill before/after with the new `fill=` phase.

## Questions for the owner
- Q1 tests/gate.test.mjs:205 (outside this brief's Scope, the hook refuses it) must take the one-line change above before the PR's CI
  is green. Options: A = a short follow-up stage with Scope tests/gate.test.mjs applies the line given above (I would take A);
  B = the controller applies it by hand on norn/a/tick-speed; C = write the phase line elsewhere than tick.log (against the brief).

## Checklist
1. done - phase table above (tick.log timestamps of two real ticks; git calls measured for the fill walk via GIT_TRACE; the live
   dry tick was not run because it is not read-only).
2. done - design + 5 alternatives with why not (section 2).
3. done - tests/tick-fill.test.mjs red on the old code, green after (d4e26fb4).
4. done - one `phases ...` line per tick (tests/tick-phases.test.mjs) - but it turns tests/gate.test.mjs red (outside Scope, Q1).

## STOPPED: tests/gate.test.mjs:205 needs the one-line change in NOTES (outside Scope, the hook refuses it); all else done in d4e26fb4
