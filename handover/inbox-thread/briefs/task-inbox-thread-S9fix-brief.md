# task inbox-thread fix-ci: PR #413 is red in CI (head 41ae7335, run 47061016961)

Agent: implementer. Repo: Norn. Read CLAUDE.md of the worktree first.

Why: the `tests` check of https://github.com/owner-org/norn/pull/413 fails with one NEW RED (slop and smoke pass):
tests/inbox-live.test.mjs :: "the browser: a waiting question shows the phase line with a clock that advances; a check-in with a stale heartbeat turns it into the stall line with a link to the run"
`until(/RUN-3 \(a check-in\) is answering/.test(#qt-Q-1 .qlive .ltext))` still false after 30000 ms.
Auto-merge is on: a green push lands the lane.

Read (only): that test and the code it covers; NOTES-S*.md of ~/dev/sdd-codex-reviews/inbox-thread for what the lane changed about the thread's waiting line and the one-answerer rule (grep, do not read whole);
the failing lines of `gh run view --job 144096227380 --log-failed -R owner-org/norn` (never print the whole log).

## Checklist
1. Find the cause without running the page (browser) test: reproduce what the phase line gets for this fixture (dash fixture, plain HTTP / module loads). Decide from the lane's intent whether the line changed on purpose (update the test's expectation, say why) or by a fault (fix the code).
2. Fix at the cause, red-first with a non-browser test where one can show it. No retry, no longer timeout, no KNOWN-REDS entry.
3. Run the covering tests: `norn tests run --changed`.
4. Commit on norn/a/inbox-thread (conventional commit; no push, no merge, no attribution lines). NOTES: cause, what covers it, test counts.

Never: `node engine/bin/ci-suite.mjs`, page (browser) tests (CI on the PR runs them), a push or a merge to main, `git stash`.
Stop rule: a cause needing a design choice or a file outside Scope: stop with what and why. Two rounds without finding the cause = stop.
Time budget: 45 min. End: `norn done` / `--outcome stopped --why` / `--outcome handoff --handoff-file F` (with `## Read next`).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S9fix.md

Scope: engine/dash/pages/*.mjs, engine/dash/server.mjs, engine/dash/ui.mjs, engine/lib/*.mjs, tests/inbox-live.test.mjs, tests/inbox*.test.mjs
Tests: `norn tests run --changed`
Done: the cause of the PR #413 red is fixed and committed on norn/a/inbox-thread, the covering tests are green, the tree is clean.
