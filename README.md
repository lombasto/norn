# Home a -> home b lane hand-over, 2026-12-04 (DIR-a-119)

The owner's order of 2026-12-04: home a finishes its lanes in flight (hand-landing, outside-kills, usage-priced) and then pauses its Norn development; home b takes over every other current home-a lane. This branch is never merged: it only carries each lane's notes (briefs, plans, specs; `.md` only) from home a's `sdd-codex-reviews/<lane>/` to home b. Copy `handover/<lane>/` into home b's reviews folder and point the lanes' briefs there.

| Lane | Branch on origin | Last queued at home a (withdrawn) | Notes |
|---|---|---|---|
| usage-context | none | S2 RUN-a-2700, S7a RUN-a-2724; S7crit RUN-a-2717 ended with no result | handover/usage-context |
| runs-look | none | S1 RUN-a-2701 (after usage-context S2) | handover/runs-look/briefs (S1 brief; no NOTES.md was ever written) |
| controller-window | none | L1 RUN-a-2702 | handover/controller-window |
| norn-relocate | none | S1 RUN-a-2703 | handover/norn-relocate |
| remote-header | none | S1 RUN-a-2762 | handover/remote-header |
| usage-onereading | norn/a/usage-onereading | S1 RUN-a-2914, S2 RUN-a-2861 | handover/usage-onereading |
| tick-speed | norn/a/tick-speed (1 commit) | S1b RUN-a-2875 (P0) | handover/tick-speed |
| cli-faults | norn/a/cli-faults | S2 RUN-a-2902 | handover/cli-faults |
| header-agents | norn/a/header-agents | S7 RUN-a-2869 (stopped) | handover/header-agents |
| inbox-thread | norn/a/inbox-thread (S1 landed #413) | APPROACH-REVIEW RUN-a-2756 ended with no result | handover/inbox-thread |

Three runs (usage-context S2, norn-relocate S1, controller-window L1) waited on `run:RUN-a-2689:merged`. RUN-a-2689 was usage-priced S1 round 1; its hand-off chain ended in RUN-a-2935 (S1 round 2, DLV-a-268), which landed as PR #475 on 2026-12-04: the condition is met.

`handover/<lane>/briefs/` (added 2026-12-04 evening) holds the stage briefs home a kept outside the reviews folder (`task-<lane>-<stage>-brief.md`), one per stage queued since 2026-12-02.
