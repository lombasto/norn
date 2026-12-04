# Norn / lane `inbox-thread` / stage S5: a run's questions for the owner reach the Inbox owner-only, one at a time

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard.

The owner's words (2026-12-02): "these inbox controller chats have been rife with problems ... why can't it just work
flawlessly". This stage is stage S5 of the staged fix plan in
~/dev/sdd-codex-reviews/inbox-thread/DIAG.md (read "The nine points" and the "S5" entry of "Staged fix plan";
~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md for the DECIDED choices). The red tests of stage D1 are on this
lane's branch (commit b7b50357): run the ones named for this stage FIRST and see them red, then mend until green. Do exactly
the DIAG entry for S5; a choice the DIAG leaves open is decided by the rules file, the proper design, and written in NOTES.

Builds on: inbox-thread D1
Scope: engine/lib/laneout.mjs, engine/lib/runasks.mjs, engine/prompts/, tests/asks-owner-only.test.mjs, tests/ask-options.test.mjs, tests/lane-outputs.test.mjs, tests/lane-truth.test.mjs, tests/qsource-para-list.test.mjs
Tests: `norn tests run --changed`
Done: an 'Owner-only questions' ask of a run is filed with the owner-only mark; the worker and planner prompts name the one path; tests/asks-owner-only.test.mjs was red and is green; committed on the lane branch.

Tests: tests/asks-owner-only.test.mjs green, with the covering runasks and laneout tests; covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests beyond the fixture's.
Stop rule: a file outside Scope must change, or another lane's open work is in the same lines: stop with what and why. Long
command output goes to a file; print only the tail.
Time budget: 120 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S5.md
