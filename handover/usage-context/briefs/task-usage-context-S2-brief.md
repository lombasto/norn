# Norn / lane `usage-context` / stage S2: the shell split and an alarm that reaches the run (RM-a-102)

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus high. Window: standard.

## Read first

~/dev/sdd-codex-reviews/usage-context/PLAN.md: section 1 (the shell-output feature), section 2, section 3 stage S2,
section 4 (the S2 kill number). Then by line range: `engine/lib/standing.mjs` (`toolKey`), `engine/lib/guard.mjs` (the tool-spam
flag), `engine/lib/policy.mjs` (the guard rows).

Ruled: no shell-output cap (DEC-a-887); the rule mail is the mechanism. Project agent files (`norn-projects/*/agents/*.md`) are the
owner's: do not edit them.

## Checklist

1. Red first: "a sed -n result is keyed file read, a cargo build is build" and "a new tool-spam alarm mails its run once, never
   twice for one GRD". Run them, see them fail.
2. Bash / PowerShell output keyed by class: file read (cat, sed -n, head, tail of a file, Get-Content), search (grep, rg,
   Select-String), test runner (as now), build, git, norn, other. The old single key is replaced, not kept beside it.
3. The tool-spam flag names the top class.
4. A new tool-spam alarm mails its run once (policy row `guard.mail_tool_spam`, default on, with its Settings row if the guard rows
   have one) with that class's rule; file read = read by line range (Read offset / limit, or a sed line range), never a whole file
   already read; build / test = log to a file, print the tail or the failures. The check-in still rules the GRD.
5. `norn guard sources RUN-n` on a recorded sappers run (read-only) shows the classes; compare the file-read share with
   ~/dev/sdd-codex-reviews/usage-context/evidence/bashmix-sappers.txt (within 5 points) and put both numbers in NOTES.

Builds on: none
Scope: engine/lib/standing.mjs, engine/lib/guard.mjs, engine/lib/policy.mjs, tests/guard.test.mjs, tests/standing.test.mjs
Tests: `norn tests run tests/guard.test.mjs tests/standing.test.mjs`
Done: the two named tests pass; a new tool-spam alarm names the top class and mails its run once; the guard sources share is within 5 points of the evidence file; committed on the lane branch.

Tests: covering tests only (the files above plus any this run changes), never `node engine/bin/ci-suite.mjs` (DIR-24).
Stop rule: if the share differs from the evidence by more than 5 points and the cause is not in your classing, stop with both numbers.
Time budget: 150 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a `## Read next`
list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/usage-context/NOTES-S2.md
