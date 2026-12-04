# NOTES inbox-thread (RUN-a-2634, stage D1) - the full notes are NOTES-D1.md (the brief's NOTES path); the diagnosis is DIAG.md

## Checklist
1. done - each point reproduced on an empty META_ROOT (red tests; a dashboard-fixture stream probe for point 1, MEASURED 1012 ms
   rec event, Inbox refetch, new options drawn) or read from the records (Q-76 #735/#736, MAIL-a-523/524/542); cause with file:line
   or "the controller's use" (points 1, 5) in DIAG.md.
2. done - 9 red tests in 6 files, commit b7b50357 on norn/a/inbox-thread, each seen red (norn tests run: 6 files, 6 red).
3. done - DIAG.md "Staged fix plan" S1-S8: Scope, tests, waits, files shared with ask-options, header-agents, usage-context S6.
4. done - NOTES-D1.md "The controller's one page" (today's commands, reply first, then record).
5. done - no new owner question; the one owner matter (where the controller runs) is usage-context PLAN R1 question 1, not repeated.

## DONE

# S5 round 2 (RUN-a-2741): the two Done-check reds of RUN-a-2723 / RUN-a-2726

## Results
- Commit 47749cab on norn/a/inbox-thread: `// reads: engine/lib/qthread.mjs, engine/lib/qshown.mjs, engine/lib/mcp.mjs` in
  tests/controller-todo-thread.test.mjs (checked in norn.mjs `rec list`: qShown, unanswered, order / OWNER_WROTE; records.mjs is a hub).
  Not pushed, not merged. Tree clean.
- tests/reads-headers.test.mjs 4 pass 0 fail; tests/controller-todo-thread.test.mjs 2 pass 0 fail.
- tests/supervisor.test.mjs alone, once: 16 pass 3 fail, 289.5 s. Log: s5fix-supervisor.log (this folder).
  1. :172 "proc-hygiene: boundedAsync kills the whole tree" - ENOENT g.pid: the child node did not write the pid file inside the 1500 ms
     bound. New in this run (passed in RUN-a-2723).
  2. :358 "a slow start-time probe" - RUN-1 swept lost (staleMs 3000). Also red in RUN-a-2723.
  3. :395 "run start: a lane worktree's part behind main's contract" - `timeout waiting` (waitFor 30 s). Also red in RUN-a-2723.

## Cause (evidence)
- Process start on this machine is slow and erratic although CPU load read 2-3 %: `node -e 0` 107-676 ms (5 tries), node spawned from
  node 37-1123 ms, `git --version` 385-1670 ms. All three reds hold a fixed deadline over process starts (1.5 s, 3 s, 30 s).
  Why the starts are slow: not established.
- Not this lane's, by reading: `git diff <merge-base 0775b3bb> HEAD` has no change to tests/supervisor.test.mjs, engine/lib/runs.mjs,
  bounded.mjs, jobguard.mjs, rustbin.mjs or engine/hook-rs. Red 1 drives only bounded.mjs (unchanged). Importing runs.mjs (which does
  reach lane-changed records / gate / laneout / mail) takes 57-80 ms in both this worktree and the main checkout (3 tries each).
- NOT VERIFIED: supervisor.test.mjs on main / the merge base (run test budget of 3 min spent; no third run, docs/TESTING.md). So reds 2
  and 3 are not proven independent of the lane by a run.

## Next step
The controller: either run tests/supervisor.test.mjs when the machine's process starts are normal (or let PR CI decide it), and compare
with main if it stays red. It failed alone, so docs/TESTING.md counts it a real red until a green run says otherwise.

## Checklist
1. done - header added, commit 47749cab; modules checked against `rec list` in engine/bin/norn.mjs.
2. done - `norn tests run tests/reads-headers.test.mjs tests/controller-todo-thread.test.mjs`: 2 files, 0 red (4 + 2 pass).
3. done - run once alone: still red (3 of 19); cause and evidence above; stopped, no timeout change, no rerun.
4. done - committed on norn/a/inbox-thread (no push, no merge, no attribution lines); results in this section.

## STOPPED: tests/supervisor.test.mjs still red alone (3 of 19, fixed deadlines over slow process starts; outside Scope, no supervisor-path code changed by the lane, not compared with main)
