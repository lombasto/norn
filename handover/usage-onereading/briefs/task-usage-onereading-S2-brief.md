# usage-onereading S2: the launcher's guard and the Spend page read the one account usage reading (RM-a-129)

Check-in brief (home a). Repo: Norn. Read CLAUDE.md first (no shims, `norn tests run <files>`, never `git stash`, never the full suite / ci-suite - DIR-24). Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md (rule 9).
Rulings: DEC-a-944 (guard) and DEC-a-945 (Spend headline); `norn rec show` each. Directive: DIR-a-90.
Read first (line ranges only): ~/dev/sdd-codex-reviews/usage-onereading/NOTES.md (S1: DECIDED, Questions); status.mjs usageReading / writeReading; engine/lib/usageguard.mjs statusText and its callers (grep statusFile); engine/lib/cost.mjs account; engine/dash/pages/spend.mjs headline.
First step: `git fetch origin main` and bring norn/a/usage-onereading up to origin/main (S1 and pr-fix-first are on it).
Stop rule: if replacing spec.statusFile needs a file outside Scope, end `norn done --outcome stopped --why` naming each file. Budget 120 min.

## Checklist
1. Red-first test: with a stale per-project STATUS.md and a fresh account reading, the launcher guard (and limitgate, supervisor, waitwords) decides on the account reading; a stale or missing reading fails safe as unknown.
2. The guard reads usageReading; delete the spec.statusFile reading path it replaces (no fallback), changing every caller and test.
3. The Spend page headline shows the one reading's weekly figure; delete the second weekly computation.
4. Commit and push norn/a/usage-onereading. NOTES says whether the dashboard needs a restart.

End: `norn done`, or `--outcome stopped --why`, or `--outcome handoff --handoff-file` (with a `## Read next` list).

Builds on: none
Scope: engine/lib/usageguard.mjs engine/lib/status.mjs engine/lib/runs.mjs engine/lib/supervisor.mjs engine/lib/limitgate.mjs engine/lib/waitwords.mjs engine/lib/tick.mjs engine/lib/cost.mjs engine/bin/norn.mjs engine/dash/pages/spend.mjs tests/usage-onereading.test.mjs tests/billing.test.mjs tests/dag.test.mjs tests/holds.test.mjs tests/model-limits.test.mjs tests/queue.test.mjs tests/status.test.mjs tests/waitwords.test.mjs tests/cost.test.mjs tests/spend-view.test.mjs ~/dev/sdd-codex-reviews/usage-onereading/**
Tests: `norn tests run tests/usage-onereading.test.mjs tests/billing.test.mjs tests/dag.test.mjs tests/holds.test.mjs tests/model-limits.test.mjs tests/queue.test.mjs tests/status.test.mjs tests/waitwords.test.mjs tests/cost.test.mjs`
Done: the guard and the Spend headline show and decide on the one account reading; covering tests green; committed and pushed on norn/a/usage-onereading.
