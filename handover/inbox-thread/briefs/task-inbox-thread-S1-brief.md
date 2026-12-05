# Norn / lane `inbox-thread` / stage S1: CLI errors last

Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md (rule 9: proper design).
Owner directive: DIR-a-108. D1 counted done: DEC-a-892.

## Read (line ranges only)
- ~/dev/sdd-codex-reviews/inbox-thread/DIAG.md: the rows for faults 5 and 6 and the S1 entry of "Staged fix plan".
- ~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md: DECIDED-6.
- tests/cli-error-last.test.mjs (on this branch, commit b7b50357).
- engine/bin/norn.mjs around the CLI catches (grep `usage:`; the rec catch ~:1753, the mail catch ~:3434), engine/lib/records.mjs ~:626.

## Checklist
1. One `fail(err, msg, usage)` helper in engine/bin/norn.mjs: the usage first, the error last. Every CLI catch that prints
   `error:` then `usage:` goes through it; the old pattern is deleted (no shim).
2. A semantic refusal (a RecordError other than a bad flag) prints no usage, only the error.
3. The `propose.key` refusal (engine/lib/records.mjs ~:626) names the empty key (`--propose "|ruling"`).
4. tests/cli-error-last.test.mjs is green; tests that pin the old order are changed to the new one.

## Limits
The branch also carries red tests for later stages (q-close-reply, q-seen, controller-todo-thread, asks-owner-only, mail-self):
leave them red and unchanged. The branch is NOT ready to merge after this stage; do not write "READY TO MERGE".
usage-context S6 also changes norn.mjs: if it has landed on main, rebase onto it first.

Builds on: norn/a/inbox-thread at b7b50357 (the D1 red tests)
Scope: engine/bin/norn.mjs engine/lib/records.mjs tests/cli-error-last.test.mjs tests/inbox-replies.test.mjs tests/mail.test.mjs
Tests: `norn tests run tests/cli-error-last.test.mjs tests/inbox-replies.test.mjs tests/mail.test.mjs`
Done: tests/cli-error-last.test.mjs, tests/inbox-replies.test.mjs and tests/mail.test.mjs pass; a refused `rec reply` / `mail send` prints the error as its last line; committed on the lane branch.

Tests: covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests.
Kill criterion: if a CLI path cannot go through the one helper without changing what a caller parses, stop and say which.
Stop rule: two rounds without progress on cli-error-last = stop and re-plan.
Time budget: 60 min; 2x = stop. Notes: the lane's NOTES file, with `## Checklist` (`N. done - <evidence>` / `N. not done - <why>`).
End: `norn done` (or `--outcome stopped --why W`, or `--outcome handoff --handoff-file F` with a `## Read next` list).
