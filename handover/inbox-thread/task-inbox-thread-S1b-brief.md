# Norn / lane `inbox-thread` / stage S1: a CLI error is the last line: usage first, the error last, and no usage on a semantic refusal

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard.

The owner's words (2026-12-02): "these inbox controller chats have been rife with problems ... why can't it just work
flawlessly". This stage is stage S1 of the staged fix plan in
~/dev/sdd-codex-reviews/inbox-thread/DIAG.md (read "The nine points" and the "S1" entry of "Staged fix plan";
~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md for the DECIDED choices). The red tests of stage D1 are on this
lane's branch (commit b7b50357): run the ones named for this stage FIRST and see them red, then mend until green. Do exactly
the DIAG entry for S1; a choice the DIAG leaves open is decided by the rules file, the proper design, and written in NOTES.

Builds on: inbox-thread S1 (RUN-a-2707)
Scope: engine/bin/norn.mjs, engine/lib/records.mjs, engine/lib/clierr.mjs, engine/lib/codecli.mjs, engine/lib/codeusecli.mjs, engine/lib/eval/cli.mjs, engine/lib/slop/cli.mjs, engine/lib/testscli.mjs, tests/cli.test.mjs, tests/cli-error-last.test.mjs, tests/inbox*.test.mjs, tests/mail*.test.mjs, tests/records*.test.mjs
Tests: `norn tests run --changed`
Done: every norn verb's failure prints its error as the last line; a semantic refusal prints no usage; the propose-key refusal names the empty key; tests/cli-error-last.test.mjs was red and is green; committed on the lane branch.

Tests: tests/cli-error-last.test.mjs green, with the covering inbox-replies and mail tests; covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests beyond the fixture's.
Stop rule: a file outside Scope must change, or another lane's open work is in the same lines: stop with what and why. Long
command output goes to a file; print only the tail.
Time budget: 60 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S1b.md

Round 2: resume from NOTES-S1.md (read its "Why stopped", "Exact next step" and "Read next"). Its in-scope commits 2cfff27a and
f6d14ab2 stay. Do its steps a, b and c with PROPOSED option a (ruled: the decision answering Q-a-155).

## Checklist
1. fail() lives in engine/lib/clierr.mjs; norn.mjs and the 5 lib CLI modules use it, so every verb prints its error last.
2. A refusal by state, role, existence or current options prints the error alone; shape errors of records.mjs keep the usage.
3. tests/cli.test.mjs and tests/cli-error-last.test.mjs cover both and are green; committed on the lane branch.
