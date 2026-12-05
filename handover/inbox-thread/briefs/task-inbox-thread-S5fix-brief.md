# task inbox-thread S5 round 2: clear the two Done-check reds of RUN-a-2723 / RUN-a-2726

Read (only): ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S5.md from "## Done check" to the end; CLAUDE.md of the worktree.

## Checklist
1. Add the `// reads:` header under the file comment header of tests/controller-todo-thread.test.mjs (the line NOTES-S5.md gives; check the modules `rec list` really drives).
2. Run `norn tests run tests/reads-headers.test.mjs tests/controller-todo-thread.test.mjs`.
3. Run tests/supervisor.test.mjs once, alone (docs/TESTING.md, load reds). Still red: find the cause; if it is not this lane's, stop with the evidence. No longer timeout, no retry loop.
4. Commit on norn/a/inbox-thread (conventional commit, no push, no merge, no attribution lines); NOTES: the results.

Never: `node engine/bin/ci-suite.mjs`, page tests, `git stash`.
Stop rule: a fix outside Scope: stop with what and why. Time budget: 30 min.
End: `norn done` / `--outcome stopped --why` / `--outcome handoff --handoff-file F` (with `## Read next`).

Scope: tests/controller-todo-thread.test.mjs
Tests: `norn tests run tests/reads-headers.test.mjs tests/controller-todo-thread.test.mjs tests/supervisor.test.mjs`
Done: the three test files are green on the committed tree and the tree is clean.
