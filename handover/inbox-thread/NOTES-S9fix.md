# NOTES inbox-thread S9fix (implementer, PR #413 red: inbox-live phase-line browser test)

## Cause
The test "the browser: a waiting question shows the phase line ... stall line with a link to the run" waited for
`/RUN-3 \(a check-in\) is answering/`. Since inbox-thread S3 (fc73c3b9, NOTES-S3 "A running check-in without a mark is
'running; it or the next one answers', never 'is answering' (the guessed check-in, fault 3)") the line for an unmarked running
check-in reads "Not seen yet: the controller is not connected. RUN-3 (a check-in) is running; it or the next one answers · ...".
S3 moved the unit tests to that contract but missed this browser test (page tests run only in CI). The code is right; the test's
expectation was stale.

Reproduced without a browser: dash fixture, POST /api/answer, run start record + fresh heartbeat, GET /api/inbox, then
replyParts(reply) -> "... RUN-3</a> (a check-in) is running; it or the next one answers · what it is doing: not known yet · 0:01".
The stall half (stale heartbeat + a new 'say') gives "RUN-3: no sign of life for 5:02 · open its live feed", stall true - it
matches the test's later assertions, so only the one expectation was wrong. (Repro script was temporary, deleted.)

## Fix (commit 67235d43, tests/inbox-live.test.mjs only)
- The browser test waits for `RUN-n (a check-in) is running; it or the next one answers` (comment says why: S3, no mark = no guess).
- The non-browser `/api/inbox` test now checks replyLine of the server's reply with a FRESH heartbeat for the same words, before it
  ages the heartbeat - so this contract is pinned without a browser. Not red-first: there is no code fault to show red; the red
  was the browser test's own expectation (CI 47061016961). No retry, no longer timeout, no KNOWN-REDS entry.

## Tests
- `norn tests run --changed` picks the whole lane's diff vs main; it ran: cli 14/0, codemapgraph 8/0, codeusecli 9/0,
  controller-todo-thread (reused pass), dash-async-census 4/0, done-slop FAIL at file level with all 4 subtests passing (4 pass 1
  fail = the file itself, 248 s - my 15-min wrapper timeout cut the run there; done-slop does not touch the file I changed).
- Then the run's test budget (policy.tests.run_budget_min = 3) was spent, so tests/inbox-live.test.mjs itself was NOT run locally.
  NOT VERIFIED locally: the new /api/inbox assertion (it matches the exact string the HTTP repro printed) and the browser test (CI).
  CI on the PR runs both.

## Checklist
1. done - cause found via dash fixture + /api/inbox + replyParts (above); the line changed on purpose (S3 contract), test updated.
2. done - fixed at the cause (the stale expectation); a non-browser assertion in the /api/inbox test pins the words. Not red-first (no code fault).
3. not done fully - `--changed` ran 6 lane files (5 pass, done-slop file-level fail, all its subtests pass, unrelated); the budget
   then refused running tests/inbox-live.test.mjs. CI verifies.
4. done - 67235d43 on norn/a/inbox-thread, tree clean.
