# Norn / lane `inbox-thread` / stage S4: the controller's feed says an owner wrote in a thread and that the reply goes there

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard.

The owner's words (2026-12-02): "these inbox controller chats have been rife with problems ... why can't it just work
flawlessly". This stage is stage S4 of the staged fix plan in
~/dev/sdd-codex-reviews/inbox-thread/DIAG.md (read "The nine points" and the "S4" entry of "Staged fix plan";
~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md for the DECIDED choices). The red tests of stage D1 are on this
lane's branch (commit b7b50357): run the ones named for this stage FIRST and see them red, then mend until green. Do exactly
the DIAG entry for S4; a choice the DIAG leaves open is decided by the rules file, the proper design, and written in NOTES.

Builds on: inbox-thread D1
Scope: engine/lib/mcp.mjs, engine/bin/norn.mjs, tests/controller-todo-thread.test.mjs, tests/mcp*.test.mjs
Tests: `norn tests run --changed`
Done: the controller's to-do, norn_inbox and norn rec list mark a waiting owner message as 'owner wrote: reply in the thread'; tests/controller-todo-thread.test.mjs was red and is green; committed on the lane branch.

Tests: tests/controller-todo-thread.test.mjs green, with the covering mcp tests; covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests beyond the fixture's.
Stop rule: a file outside Scope must change, or another lane's open work is in the same lines: stop with what and why. Long
command output goes to a file; print only the tail.
Time budget: 120 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S4.md
