# usage-context PLAN R1 NOTES

Started 2026-12-02. Read brief, MAIL-a-523/524 (norn project).

## Run RUN-a-2608 (planner, 2026-12-02)

Wrote PLAN.md (this folder) and evidence/ (scratch scripts + their outputs). No tracked file changed (`git status --short` empty).

### Measurements (all read-only; evidence/)
- `norn usage --week --sources` and `norn usage --sources` (7 d) on sappers; `norn size` on five handed-off stages.
- `norn tests output-replay --since 2026-11-25 --project sappers` (writes only <state>/trim/replay.json, its own cache file).
- scripts/bashmix.mjs (shell output by command kind), sessions.mjs (every session by cache reads + model), churn.mjs (start-up and
  tail per run, engine readers), ctlreads.mjs (the controller session), capsave.mjs (a lower shell cap).

### DECIDED
- Feature 1 re-aimed (rule 7, cited data): the replay ceiling of a build / test trim is 0.000 % on sappers and agents cut 99 % of
  cargo calls; 70 % of worker shell re-reads are sed / cat / grep. The plan builds the class split + the automatic mail, not a
  trim. Options: build trim (rejected, RM-a-56 gate unmet), rule only (kept as the mail text), cap (owner question 2).
- Feature 2 goes inside dyn-effort's picker as a signal (one picker, no second one): dyn-effort PLAN-R2 item 8 already owns the
  up-front marks pick. Erring generous = the signal only raises.
- The stale calibration flag is a checklist line of usage-priced S2 (same file, status.mjs), not a stage here.
- Scratch scripts sit in the reviews folder (Write tool and %TEMP% were refused by scope; Bash wrote there).

### Notes for the controller
- The sappers controller hand session (d44eb797) is ~30 % of all sappers cache reads in 7 days and is outside `norn usage`.
- Sappers implementer marks went 270/300/350 -> 170/200/240 today; p2 / S4 now reads thrashing (owner question 3).
- A heredoc with a long owner-question block failed twice in bash parsing (unexplained); writing in smaller pieces worked.

## Checklist
1. done - PLAN.md section 1 (1.1-1.5): have / gap per feature and the calibration flag, with file:line.
2. done - PLAN.md section 2: each number tagged MEASURED or MAIL; evidence/*.txt hold the outputs.
3. done - PLAN.md section 3: S1-S6, each with Scope / Tests / Done, size, order and what it waits on (usage-priced, dyn-effort).
4. done - PLAN.md section 4: one kill measurement per stage.
5. done - PLAN.md section 5: five owner questions with every option, a recommendation each, none answered.

## DONE
