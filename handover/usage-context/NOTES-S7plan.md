# usage-context S7plan NOTES (RUN-a-2695, planner, 2026-12-02 CST / 2026-12-03 ~00:30Z)

Brief: task-usage-context-S7plan-brief.md. Wrote PLAN-effort.md (this folder), evidence/s7-* and evidence/scripts/s7-*.mjs,
q/s7-q1.md, q/s7-q2.md, q/file-S7-questions.sh. No tracked file changed, no commit (notes-only stage).

## Measurements (read-only; all in evidence/)
- `norn usage --week --json` on sappers -> evidence/s7-usage-week.json (620.7M cache reads, ~27.4 %, "104 runs").
- scripts/s7-model-effort.mjs -> evidence/s7-model-effort.txt: sappers by model x window x effort, plan week and 7 d; billed
  models; lane / agent pairs; hand sessions of the sappers folders; the all-models and Fable calibration. `node
  scripts/s7-model-effort.mjs` ran (rc 0, ~29 s) and prints the tables (the brief's read-only check).
- scripts/s7-hand.mjs: per hand session in named folders, model | effort per request (found the controller in ~-dev).
- scripts/s7-effortkeys.mjs, s7-linekeys.mjs, s7-betas.mjs, s7-peek.mjs: the transcript / record field probes behind section 1.

## DECIDED (rule 7; the controller reviews after)
- Version key = the canonical id of the run's main billed model (largest $ in modelUsage). Options: requested string (as CV and
  class grid now: rejected, aliases split and the resolved version hidden: 13 runs ran on Fable 5.1 under `fable[1m]`),
  end.model as recorded (rejected: first key, wrong on 5 of 430), contextWindow (impossible: 1M on every run). Source: the
  finals (MEASURED).
- Thinking gets no weight: it is a split of output at the output price (RUN-633 costUSD reconciles exactly). Options: a
  thinking weight beside output (double count, rejected), thinking only in the model table (rejected).
- Where it lives: one key + one per-run fact used by `norn usage --by model`, the CV and the class grid; the Spend page's
  existing "Agent CLI" view; one STATUS line. Options and why rejected: PLAN-effort.md 3.1. Rule 9: one accounting path.
- Old runs get the per-model split by a one-time migration (`norn migrate --run-models`, precedent run-closure S3's `base`
  event), not a read-time fallback to the final JSON (CLAUDE.md: no fallback to an old format).
- Guard peers gain the model family (S7b), with a kill number on the peer count.
- Owner questions not filed: a planner writes only its notes (role rule); scripted in q/file-S7-questions.sh.

## Notes for the controller
- The sappers controller chat this week is session 7a5ca181 in `~/dev` (no sappers folder), Fable 5.2 at MEDIUM
  effort (last week's d44eb797 ran xhigh). PLAN R1 S1's folder rule misses it; owner question 1.
- Side finding: `norn usage` / runCounts count the 20 queue entries not yet started as runs ("104 runs as 96 pieces of work";
  84 started). `usageweek.mjs:36`, `runcount.mjs:27` (BOOKKEEPING = withdrawn, filled). Not in this lane's scope.
- usage-priced: its NOTES-S1 l.89 item (keep modelUsage on the end record) is S7a here; drop it from its S2 list.
- dyn-effort S4: use S7c's cell sum for "$ per finished task" (same definition), not a second sum.
- R1 S1: add two checklist lines: keep model / effort / thinking per request for hand sessions, and the inferred window.
- The heredoc that held the first s7-hand.mjs was refused by the harness as an unreadable command; the Write tool worked.

## Checklist
1. done - PLAN-effort.md section 1 (1.1-1.5): recorded per run and per session, shown, recorded-not-shown, not recorded, file:line each.
2. done - PLAN-effort.md section 2 + evidence/s7-model-effort.txt from evidence/scripts/s7-model-effort.mjs (runs, prints the
   tables); plan-week model x window x effort table for sappers; what could not be measured is listed with why.
3. done - PLAN-effort.md section 3: where it lives (A-E), version keying, thinking in WEIGHTS, what is not built twice.
4. done - PLAN-effort.md section 4: S7a-S7d with Scope, red-first tests, Done, waits, kill number; S7a and S7b start before usage-priced S1.
5. done - PLAN-effort.md section 5: two owner-only questions, one question each, none answered; scripted in q/file-S7-questions.sh
   (planner may not file; reason in the script header).

## DONE
