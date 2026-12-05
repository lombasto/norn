# usage-context PLAN R1: cheaper runs - shell output, context marks, stage size, controller chat (RM-a-102)

Check-in brief (home a). Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Planning only: no product code.

## Source (read both in full)

`node engine/bin/norn.mjs mail list --to role:controller --json`, ids MAIL-a-523 (the four features and the evidence) and
MAIL-a-524 (the owner's correction: do NOT lower the default context marks; choose them per stage, erring generous; count
hand-off churn). The fifth idea (Fable only for specs) is withdrawn: do not plan it.

## Read what exists before designing (name it per feature: have / gap)

Roadmap items (`node engine/bin/norn.mjs road show RM-a-56`, RM-b-25, RM-b-70, RM-47, RM-a-99, RM-a-101, RM-a-79): output trimming,
work sizing, context marks, dynamic effort and context (lane dyn-effort, DIR-a-102 / DIR-a-104), priced usage (lane usage-priced).
Overlap with those lanes is stated, never built twice. Read code by line ranges.

## Checklist

1. Per feature (shell output, context marks, stage size, controller chat; and the stale per-model calibration flag): what exists, the gap, with file:line.
2. Measure the evidence cited in the mail where this home can (`norn usage`, `norn guard`); mark each number measured or taken from the mail.
3. A staged plan: each stage with its Scope, Tests and Done lines, a size estimate, its order and what it waits on (open lanes sharing files).
4. State the one measurement that would show a feature's design is wrong (kill criterion).
5. Owner-level choices (DECISION-RULES classes i-v) listed as questions with every real option; none answered by you.

Builds on: none
Scope: ~/dev/sdd-codex-reviews/usage-context/**
Tests: `git status --short` (planning only: no tracked file changes)
Done: PLAN.md in the reviews folder covers checklist 1-5; no tracked file changed.

Stop rule: the plan needs a product-code change to measure = say so in the plan, do not make it. Time budget: 45 min; 2x = stop.
Final message <= 10 lines. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a `## Read next` list).
End: `norn done` (or `--outcome stopped --why W`, or the hand-off above). NOTES: ~/dev/sdd-codex-reviews/usage-context/NOTES.md ; PLAN: ~/dev/sdd-codex-reviews/usage-context/PLAN.md
