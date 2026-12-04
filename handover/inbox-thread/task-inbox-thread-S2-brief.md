# Norn / lane `inbox-thread` / stage S2: a question is closed with a comment: a reply is taken on an answered or applied question, and an answer can carry its reply

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard.

The owner's words (2026-12-02): "these inbox controller chats have been rife with problems ... why can't it just work
flawlessly". This stage is stage S2 of the staged fix plan in
~/dev/sdd-codex-reviews/inbox-thread/DIAG.md (read "The nine points" and the "S2" entry of "Staged fix plan";
~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md for the DECIDED choices). The red tests of stage D1 are on this
lane's branch (commit b7b50357): run the ones named for this stage FIRST and see them red, then mend until green. Do exactly
the DIAG entry for S2; a choice the DIAG leaves open is decided by the rules file, the proper design, and written in NOTES.

Builds on: inbox-thread D1
Scope: engine/lib/records.mjs, engine/bin/norn.mjs, engine/lib/mcp.mjs, engine/lib/qthread.mjs, engine/prompts/CONTROLLER.md, engine/prompts/CHECKIN.md, tests/q-*.test.mjs, tests/inbox*.test.mjs, tests/records*.test.mjs, tests/mcp*.test.mjs
Tests: `norn tests run --changed`
Done: a reply is accepted on an open, answered or applied question (options, propose and recommend only on open); rec add decision and norn_decision_add take a reply that is written before the answer in one act; tests/q-close-reply.test.mjs was red and is green; committed on the lane branch.

Tests: tests/q-close-reply.test.mjs green, with the covering inbox-replies and records tests; covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests beyond the fixture's.
Stop rule: a file outside Scope must change, or another lane's open work is in the same lines: stop with what and why. Long
command output goes to a file; print only the tail.
Time budget: 120 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S2.md
