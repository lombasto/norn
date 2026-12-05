# usage-onereading S1: every project page shows the one account usage reading (RM-a-129)

Check-in brief (home a). Repo: Norn. Read CLAUDE.md first (no shims, `norn tests run <files>`, never `git stash`, never the full suite / ci-suite - DIR-24). Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md (rule 9).
Directives: DIR-a-90 and DIR-a-107 (`norn rec show DIR-a-90`). Report: MAIL-a-617.
The owner, 12-03 ~8:20 PM CST: "sappers Norn dashboard reports 102% usage, that's not accurate - i already calibrated it for the norn project, not sure why both projects are keeping diff records".
Facts (controller): ~/dev/sdd-codex/local/budget.json is one file for every project (calib_pct 85 at 2026-12-04T01:56Z); state/sappers/STATUS.md and state/norn/STATUS.md both say ~86.3 %. So the 102 % comes from the dashboard's Sappers view.
Read first (line ranges only): engine/dash/server.mjs around `parseStatus` (line 158) and its callers; grep engine/dash and engine/lib for the other weekly readings (a cache, a snapshot, the usage block).
First step: `git fetch origin main` and bring norn/a/usage-onereading up to origin/main.
Stop rule: if the 102 % cannot be reproduced or traced to code within the budget, end `norn done --outcome stopped --why` with what each source read. Budget 90 min.

## Checklist
1. Trace the Sappers view's 102 %: name the source, why it did not take the calibration, with evidence.
2. Red-first test: two projects of one account, calibrated through one of them, show the same weekly and model readings on every page.
3. Fix the cause: one reading per account, one function every page reads; delete the second meter (no fallback to it).
4. Note in NOTES what the Fable meter reads against the account's refusal at 12-03 14:04Z (usage_limit_reached, reset 12-09), and whether RM-a-101 covers it; do not build RM-a-101 here.
5. Commit and push norn/a/usage-onereading. NOTES says whether the dashboard needs a restart.

End: `norn done`, or `--outcome stopped --why`, or `--outcome handoff --handoff-file` (with a `## Read next` list).

Resume (check-in, after RUN-a-2854's hand-off): do the three exact edits in the STATE block of ~/dev/sdd-codex-reviews/usage-onereading/NOTES.md; tests/helpers/dash-fixture.mjs, tests/dashboard.test.mjs and tests/norn-stream.test.mjs are now in Scope. NOTES' two questions are ruled (DEC-a-944, DEC-a-945) and built in S2, not here.

Builds on: none
Scope: engine/dash/server.mjs engine/dash/ui.mjs engine/dash/widgets.mjs engine/lib/usage.mjs engine/lib/usageweek.mjs engine/lib/usageguard.mjs engine/lib/status.mjs tests/usage-onereading.test.mjs tests/helpers/dash-fixture.mjs tests/dashboard.test.mjs tests/norn-stream.test.mjs ~/dev/sdd-codex-reviews/usage-onereading/**
Tests: `norn tests run tests/usage-onereading.test.mjs tests/usage-week.test.mjs tests/model-usage.test.mjs tests/dashboard.test.mjs tests/norn-stream.test.mjs`
Done: the Sappers view and the Norn view show the same weekly and model readings; covering tests green; committed and pushed on norn/a/usage-onereading.
