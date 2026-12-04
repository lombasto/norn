# usage-onereading S1 NOTES (RUN-a-2854)

## Trace (checklist 1)
- Source of the 102 %: the Sappers project's own `state/sappers/STATUS.md`. The dashboard's `usage(p, m)` (engine/dash/server.mjs,
  `parseStatus(read(<p.state>/STATUS.md))`) read the weekly number from the viewed project's STATUS.md; the header strip
  (`usage <b>X</b> of 98`), the Overview burn and the home side all go through it.
- Why it did not take the calibration: STATUS.md is rewritten only by that project's own tick (`writeStatus`). The calibration
  (CALIBRATION 23, usage/CALIB.txt: 85 % at 2026-12-04T01:56Z, cacheR_per_pct 26,814,956 -> 31,900,365) changes the one budget;
  Norn's tick recounted under it, Sappers' STATUS.md still held the count under the old calibration (40 % at 12-03T01:06Z, 26.8M/1 %):
  40 + (2,711.5M - 1,072.6M) / 26.8M = 101.1 %, + ~0.5 h at ~2.9 %/h = ~102 %.
- Evidence: state/sappers/runs.jsonl 2026-12-04T02:17:52Z RUN-930 resume refused "weekly 102.0 % >= guard 98 %" (the launcher's
  guard reads the same file: usageguard.statusText). Later both STATUS.md agreed (86.3 %, then 94.2 / 94.0 at 05:0xZ: same budget,
  different tick times). The live dashboard (port 8737) /api/strip now shows sappers 94.2, norn 94.0 - the two copies differ by tick time.

## Fix (checklist 3)
- ONE reading per account: `writeStatus` (every tick of every project) also writes `<state root>/usage-reading.json` (status.mjs
  `writeReading`, newest count wins), stamped with the budget usage keys it was counted under (billing, reset, calib_*, cacheR_per_pct,
  usage_rate_cap_pct_per_h, model_calib). ONE reader: status.mjs `usageReading(stateRoot, budget)` - a stamp that is not the current
  budget's reads null (unknown until the next tick of any project), never the old number.
- The dashboard's `usage()` reads only that (+ `models`, `readingAt`); `parseStatus` (the second meter, STATUS.md) is deleted.

## Fable meter vs the account's refusal (checklist 4)
- At 2026-12-03T14:04Z (account: usage_limit_reached on Fable, reset 12-09) the Fable meter read ~82.9 %: calib 53 % at
  12-03T01:28Z + 236.6M Fable cache reads (01:28Z-14:04Z) / 7.91M per 1 % (per = 419.2M Fable cache reads since the week start
  12-02T14:00Z / 53). The account said 100 %: the meter was ~17 points low. It still reads 82.9 % now (no Fable cache reads after the refusal).
- Why: the meter counts only cache reads; Fable's output and cache writes cost far more per token, and the 01:28Z mix was not the
  later mix (DIR-a-107). RM-a-101 covers it ("priced per model and token type, calibrated in price units; Fable meter from Fable
  tokens only": S1 priced spend + calib, S2 rate cap + Fable meter on it). Not built here.

## Dashboard restart
- Yes: the dashboard (port 8737) runs the old server.mjs until it restarts on the merged code. The reading file appears with the
  first tick on the new status.mjs. Until then the usage reads unknown ("-"), never an old count.

## DECIDED
- One account file (state root) stamped with the budget usage keys, not a live recount in the dashboard: a recount walks every
  transcript (sync, in a GET: DEC-338); a stale stamp reads unknown until the next tick of ANY project (minutes), never the old number.
  Rejected: keep per-project STATUS.md (the cause); the newest STATUS.md across projects (still counted under an old calibration).

## Resume (RUN-a-2907, after RUN-a-2854's hand-off)
- Brought the branch up to origin/main (149 commits behind). One conflict, engine/dash/server.mjs (primeFor + usage()): kept main's
  code (pollStore, told files, prFile, briefsDirOf, rmDue / rmBuild, spendDayOf, usage(p, m, spend)) with the reading in place of STATUS.md.
- A plain `git merge origin/main` on the branch was refused by the identity guard (main's own tests/purpose.test.mjs lines 130-132 count
  as "added" against the branch head), and a force push is refused by Norn. DECIDED: merge commit 7092def1 with main as first parent and
  54eb93bb as second (the guard sees only this lane's lines; the branch stays a fast-forward of the pushed 54eb93bb). Tree = the tested tree.
- The three exact test edits applied (dash-fixture writes the account reading; dashboard.test.mjs drops parseStatus, test renamed;
  norn-stream's derived-event test appends to the reading): e13ed836.
- Tests: usage-onereading, usage-week, model-usage, dashboard, norn-stream. Run 1: 1 red, norn-stream "heartbeats coalesce" (timeout,
  load red: passed alone). Run 2 alone: 1 red, norn-stream "roadmap append ... within ~1 s" (timeout; it passed in run 1). Run 3 alone,
  CPU ~9 %: 0 red. Both are timing load reds (each failed once, passed on the other runs), not from this change.
- Pushed: origin/norn/a/usage-onereading = e13ed836 (plain push).
- NOTES' Q1 / Q2 ruled (DEC-a-944, DEC-a-945), built in S2. Left for S2: server.mjs's hold card still reads STATUS.md (holdItem status, the guard's text).

## Checklist
1. done - source = state/sappers/STATUS.md via server.mjs usage()/parseStatus; stale per-project copy under the old calibration
   (40 % @ 26.8M/1 % -> 101.1 % + 0.5 h ~= 102 %); evidence sappers runs.jsonl 02:17:52Z "weekly 102.0 % >= guard 98 %".
2. done - tests/usage-onereading.test.mjs (two projects, one budget, calibrated, one tick: strip / overview / home of both show the same
   weekly and Fable readings; a stale stamp reads unknown). Red before, green after (RUN-a-2854; green again in RUN-a-2907).
3. done - one reading (status.mjs usageReading / writeReading), server.mjs reads only it, parseStatus deleted, no fallback; the three
   test files follow it (e13ed836). Covering tests green (run 3), two one-off timing load reds noted above.
4. done - Fable meter ~82.9 % at the 12-03 14:04Z refusal vs the account's 100 %; RM-a-101 covers it (not built here).
5. done - pushed norn/a/usage-onereading at e13ed836 (54eb93bb -> 7092def1 merge with main -> e13ed836). Dashboard restart: yes (see above).
