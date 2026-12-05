# usage-onereading S1 round 2: close S1 under the brief's full Scope (RM-a-129)

Check-in brief (home a). Repo: Norn. Read CLAUDE.md first (`norn tests run <files>`, never `git stash`, never the full suite / ci-suite - DIR-24).
RUN-a-2907 finished the S1 work (pushed e13ed836) and recorded done, but its Done check compared against the Scope snapshot taken before
the three test files were added to the S1 brief. This round gets a fresh snapshot. No new feature work; S2 stays in its own run.
Read first: ~/dev/sdd-codex-reviews/usage-onereading/NOTES.md, sections "Resume (RUN-a-2907" and "Checklist". Budget 30 min.
Stop rule: a covering test red twice on the same test = `norn done --outcome stopped --why` with the failure.

## Checklist
1. `git status` clean on norn/a/usage-onereading, e13ed836 (or a descendant) is HEAD and pushed.
2. The covering tests below are green; fix only a red caused by this lane's diff.
3. NOTES states S1's result and whether the dashboard needs a restart.

End: `norn done`, or `--outcome stopped --why`, or `--outcome handoff --handoff-file` (with a `## Read next` list).

Builds on: none
Scope: engine/dash/server.mjs engine/dash/ui.mjs engine/dash/widgets.mjs engine/lib/usage.mjs engine/lib/usageweek.mjs engine/lib/usageguard.mjs engine/lib/status.mjs tests/usage-onereading.test.mjs tests/helpers/dash-fixture.mjs tests/dashboard.test.mjs tests/norn-stream.test.mjs ~/dev/sdd-codex-reviews/usage-onereading/**
Tests: `norn tests run tests/usage-onereading.test.mjs tests/usage-week.test.mjs tests/model-usage.test.mjs tests/dashboard.test.mjs tests/norn-stream.test.mjs`
Done: the Sappers view and the Norn view show the same weekly and model readings; covering tests green; committed and pushed on norn/a/usage-onereading.
