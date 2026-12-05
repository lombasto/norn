# Norn / lane `inbox-thread` / stage S8: the controller's page brought up to S1-S7

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default).

This is the last stage of the staged fix plan in ~/dev/sdd-codex-reviews/inbox-thread/DIAG.md (read the "S8" entry
of "Staged fix plan"; the page to bring up to date is in ~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md).
Check each statement against what S1-S7 built on this branch (their NOTES-S*.md, `git log`), and write the new form only.

## Checklist
1. engine/prompts/CONTROLLER.md says what S1-S7 built (closing a question with a comment, the seen mark and one answerer, the
   thread to-do, owner-only asks, no self-mail, the kept closed thread); nothing about the old behaviour stays.
2. Every test of stage D1 on this branch (commit b7b50357) is run and green; one that is still red is named.

Builds on: inbox-thread S7
Scope: engine/prompts/CONTROLLER.md
Tests: `norn tests run --changed`
Done: engine/prompts/CONTROLLER.md matches S1-S7; the covering tests are green; committed on the lane branch.

Covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests.
Stop rule: a file outside Scope must change, or a D1 test is still red: stop with what and why. Long command output goes to a
file; print only the tail. Time budget: 45 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff
--handoff-file F` with a `## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S8.md
