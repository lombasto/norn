# cli-faults S1 NOTES

Branch norn/a/cli-faults (brought up to origin/main 92650c82). Commits: 804b0ccb (tests), 05d12649 (fix). Pushed.

## Findings
- Fault 1 (requeue does not re-point dependants): DOES NOT REPRODUCE. Tried: tests/cli-faults.test.mjs test 1 queues waiters on the
  old id with each run condition kind (:merged :ended :done :reviewed, plus one waiter naming the old id twice) and runs
  `norn requeue` from the CLI as controller: every waiter's after: and queue spec name the new id - green before any fix.
  Sappers' own log (state/sappers/runs.jsonl) shows the rewires were recorded: seq 2485 (RUN-870 RUN-869 -> RUN-928), 2565
  (RUN-933 RUN-928 -> RUN-957), 2575 (RUN-947 -> RUN-961), 2578 (RUN-948), 2581 (RUN-945). The controller then withdrew /
  re-queued those dependants by hand (seq 2517, 2567, 2577), so "kept the old id" looks like a misreading of the REQUEUED line
  or the views, not a code fault. Cross-project: a waiter cannot live in another project (checkRefs refuses an --after id that is
  not in the run's own state dir), so there is nothing to rewire there.
- Fault 2 (second --after dropped): reproduced red (norn run --queue and norn requeue). Fix: runFlags (the one run-flag reader)
  joins a repeated --after / --inputs with commas (LIST_FLAGS).
- Fault 3 (collide allow COL-b-n: "no case"): reproduced red. Fix: collide.mjs exports COL_ID_RE (built from records.mjs NID, the
  shared home-id pattern); norn.mjs collideCase uses it; `collide list` sorts by idNum (slice(4) gave NaN for COL-b-n).

## Decisions
- engine/lib/chatact.mjs:161 keeps its own `/^COL-\d+$/` (the chat act for norn_cli collide): the Scope hook refused the edit.
  The proper fix is a two-line change: import COL_ID_RE from ./collide.mjs and test with it. Left for a follow-up brief.
- Changed engine/bin/norn.mjs (shared with lanes usage-priced, usage-context, norn-relocate, tick-speed, orphan-loops): small
  line edits in runFlags, the collide import, collideCase; no move or rewrite.

## Checklist
1. done - test 1 in tests/cli-faults.test.mjs covers all four kinds; green before the fix (not reproduced, see Findings); cross-project impossible (checkRefs).
2. done - test 2 red before 05d12649, green after.
3. done - test 3 red ("no case COL-b-1") before 05d12649, green after.
4. done - one flag reader (runFlags LIST_FLAGS), one id pattern (COL_ID_RE from NID); chatact.mjs copy remains (outside Scope, see Decisions).
5. done - committed 804b0ccb, 05d12649; pushed norn/a/cli-faults.

Verified: norn tests run tests/cli-faults.test.mjs tests/queue.test.mjs tests/collide.test.mjs tests/autonomy.test.mjs tests/collide-door.test.mjs - 5 files, 0 red.

## Done check fix
- tests/reads-headers.test.mjs was red: cli-faults.test.mjs lacked a `// reads:` header. Added one (after, collide, intents; runs.mjs is a hub, not allowed). Commit on top of 05d12649; reads-headers + cli-faults green.
