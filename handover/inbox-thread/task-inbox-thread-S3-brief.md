# Norn / lane `inbox-thread` / stage S3: seen, and one answerer: the owner sees that his message was seen and by whom, and two writers never both reply

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard.

The owner's words (2026-12-02): "these inbox controller chats have been rife with problems ... why can't it just work
flawlessly". This stage is stage S3 of the staged fix plan in
~/dev/sdd-codex-reviews/inbox-thread/DIAG.md (read "The nine points" and the "S3" entry of "Staged fix plan";
~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md for the DECIDED choices). The red tests of stage D1 are on this
lane's branch (commit b7b50357): run the ones named for this stage FIRST and see them red, then mend until green. Do exactly
the DIAG entry for S3; a choice the DIAG leaves open is decided by the rules file, the proper design, and written in NOTES.

Builds on: inbox-thread D1
Scope: engine/lib/records.mjs, engine/lib/qthread.mjs, engine/lib/gate.mjs, engine/dash/server.mjs, engine/dash/home.mjs, engine/bin/norn.mjs, engine/prompts/CHECKIN.md, tests/q-*.test.mjs, tests/inbox*.test.mjs, tests/records*.test.mjs, tests/gate*.test.mjs, tests/home*.test.mjs
Tests: `norn tests run --changed`
Done: a seen mark exists (norn rec seen Q-n); a reply by another writer while someone else's fresh seen stands is refused with exit 5; the page's line says who saw it and when, or that the controller is not connected, from the mark; tests/q-seen.test.mjs was red and is green; committed on the lane branch.

Tests: tests/q-seen.test.mjs green, with the covering inbox-live (node) and gate tests; covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests beyond the fixture's.
Stop rule: a file outside Scope must change, or another lane's open work is in the same lines: stop with what and why. Long
command output goes to a file; print only the tail.
Time budget: 120 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S3.md
