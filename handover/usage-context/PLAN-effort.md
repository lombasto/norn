# usage-context PLAN S7: usage by model, model version and effort (audit + staged plan)

Planner run RUN-a-2695, 2026-12-02 (CST evening; 2026-12-03 ~00:30Z). Adds to PLAN.md (R1); rewrites nothing in it. Source:
MAIL-a-542 (owner 12-02 ~1:44 / ~1:52 PM CST: "measure by model effort as that also drives cost"). No product code, no commit.
Tags: MEASURED (run here; `evidence/`), READ (code / records / docs), GUESS. Engine read at main 2dd94c53 (worktree
`sdd-codex-usage-context`). Plan week = since the budget reset 2026-12-02 14:00Z (Wed 08:00 CST) to 2026-12-03 00:32Z (10.5 h).

## 0. The answer first

1. **Norn already records almost everything; it shows the wrong half.** Each run's start record has the requested model and
   effort (`runs.mjs:671-673`). Its end record keeps the CLI's raw usage, thinking tokens included
   (`end.usage.output_tokens_details.thinking_tokens`, MEASURED on RUN-633), and its $ (`end.cost_usd`). The final result JSON
   splits usage per billed model (`modelUsage`: canonical id, $, thinking). Every transcript line carries the model and the
   effort of its request, also for hand-run sessions (MEASURED). But `norn usage` groups only by lane and stage, its top
   spenders name no model or effort, and STATUS shows model families only.
2. **Two model x effort tables already exist, keyed wrong.** The CV (`cv.mjs:21-29`, 7 and 30 days) and the Spend page's
   "Kind of work" grid (`classcost.mjs:56`, `spend.mjs:173`) group by the REQUESTED model string. So `fable[1m]`, `fable` and
   `claude-fable-5-2` are three keys, and the version an alias resolved to is invisible: 13 sappers runs asked for `fable[1m]`
   and ran on **Fable 5.1** (MEASURED). Neither shows thinking, turns, the plan week or hand sessions.
3. **First answer for the owner (MEASURED, sappers, plan week, 84 started runs, list $).** Fable 5.2 `[1m]` high: 8 runs,
   **$37.39 per done run**. Opus 5.5 `[1m]` xhigh: 7 runs, **$16.13**. Opus 5.5 standard high: 9 runs, **$11.67**. Opus 5.5
   standard xhigh: 7 runs, **$15.73**, but 4 of 7 handed off. Over 7 days, **xhigh costs about 18 % more per turn than high on
   Opus 5.5 standard** ($0.067 against $0.056). High costs **46 % more per turn than medium on Fable 5.2 `[1m]`** ($0.143
   against $0.098). Effort moves the thinking share of output: Opus medium 24 %, high 45 %, xhigh 63 % (section 2). The runs
   were not randomised: harder work got dearer settings.
4. **The controller is outside every table, and this week it is not even in a sappers folder.** The sappers controller chat
   (session 7a5ca181) runs in `~/dev`, on Fable 5.2 at **medium** effort: 463 requests, 119.8M cache reads,
   ~259k context per request, $45.19 list in 8 h (15:43Z to 23:35Z; MEASURED). With two more sessions of the same folder, the hand sessions add
   ~168M cache reads to the runs' 628M. PLAN R1 S1's folder rule (project root + worktrees) would miss all three.
5. **Thinking needs no new price.** Thinking tokens are inside `output_tokens` and billed at the output price. RUN-633's
   `costUSD` $6.1529 is exactly output 74,518 (30,766 of it thinking) x $20/M + cache and input (MEASURED). Thinking is shown
   as a split of output, never added on top.
6. **The plan: four small stages.** S7a records the per-model split at run end, fixes the run's main model and backfills old
   runs. S7b adds one key (model version, window, effort) and uses it in the class grid and the guard's peers. S7c adds
   `norn usage --by model`, the cross table and effort on the top spenders, and re-keys the CV. S7d brings it to the Spend
   page's existing "Agent CLI" view and one STATUS line. S7a and S7b can start before usage-priced S1 lands. S7c and S7d wait
   on it (shared `cost.mjs`, `usageweek.mjs`, `cv.mjs`, `status.mjs`, `spend.mjs`).

## 1. Audit: what Norn records and shows of model, version, window, effort, thinking

### 1.1 Recorded per run (a Norn run: worker, check-in, helper)

| Fact | Where it is recorded | file:line | State |
|---|---|---|---|
| Requested model (alias or id, `[1m]` suffix = the 1M form) | start / queue record `data.model` | `runs.mjs:671-673` (startFields) | READ, MEASURED in records |
| Requested effort | start / queue record `data.effort` (after the worker floor raise, `runs.mjs:687-691`) | same | READ; 0 of 430 runs without it (MEASURED) |
| The row's context marks | `data.ctx_marks` (no-new-step / hand-off / hard max) | records | MEASURED (RUN-633: 270/300/350) |
| Resolved model | `end.model` = the FIRST key of the final's `modelUsage` | `harness/claude.mjs:116-119` | **Wrong main model on 5 of 430** runs (7 d): a side model came first (MEASURED) |
| Tokens by type, thinking inside output | `end.usage` = the CLI's raw usage, incl. `output_tokens_details.thinking_tokens` | `harness/claude.mjs:118` | MEASURED; summed over every model of the run |
| $ (list) | `end.cost_usd` = `total_cost_usd` | `harness/claude.mjs:118` | MEASURED |
| Per billed model: canonical id, tokens, thinking, $, `contextWindow` | final result JSON only (`data.final`, `logs/*.json`), never in the records | - | MEASURED: 33 of 430 runs bill 2+ models (Haiku side calls, an advisor model) |
| Window as an API fact | **nowhere**: `contextWindow` is 1,000,000 on every final (all models, both rows) and the request carries no 1M beta | - | MEASURED (448 finals; `params.betas` of 4 transcripts) |
| Turns, context per request | transcript (`standing.mjs` measureRun), `end.ctx` (requests, peak, first edit) | records | READ |

### 1.2 Recorded per hand-run session (controller, other chats): only the transcript

- Each assistant line has `message.model` (the full version id), `effort` and `perTurnEffort`, `requestedModel`,
  `advisorModel`, and `usage.output_tokens_details.thinking_tokens`. Each `api-request` line has `params.output_config.effort`
  and `params.thinking`. MEASURED on d44eb797, 7a5ca181, 53840be4, and 6 sampled transcripts of 11-09 to 11-16 (Claude Code
  2.1.314: every assistant line had `perTurnEffort`). So **a hand session's effort IS in its transcript**, per request.
- The window is not. It can only be inferred from the compaction point: d44eb797 compacted 14 times at preTokens ~468k
  (`compact_boundary.compactMetadata.preTokens`), the 1M form's compaction (dyn-effort SPEC 2.4: 467k). MEASURED; inferred,
  not recorded.
- The project and role are not recorded. The sappers controller's cwd is `~/dev` this week; it was attributed
  here only by content (468 mentions of `sdd-codex/state/sappers`, 15 of MAIL-a-542). That is not a rule. (MEASURED)
- Norn's own dashboard chat records model and effort per segment and per pick (`chat.mjs:3-10`, `chat.mjs:76-85`). READ.

### 1.3 What is shown

| Surface | Shows | file:line |
|---|---|---|
| `norn usage` | rows by project / lane / stage; top 5 spenders: turns x context; no model, no effort, no thinking | `usageweek.mjs:41`, `:60-63`, `:112` |
| STATUS per-run line | the requested model and effort of each live run | `status.mjs:153` |
| STATUS Usage | cache reads by model FAMILY; per-family calibration lines | `status.mjs:133`, `:239`, `:98-118` |
| CV (`norn cv`, check-in pack) | per routing key executor / requested model / effort / agent; 7 and 30 days; $ per run, ~plan % | `cv.mjs:14`, `:21-29` |
| Spend page, "Kind of work" view | class x agent x requested model x effort per COMPLETED stage, cost per done stage in weighted tokens | `classcost.mjs:56`, `:74`; `spend.mjs:144-174` |
| Runs page, feed | model and effort per run (the transcript's last line, `agents.mjs:86-87`); a chip | `agents.mjs:203`, `dash/home.mjs:124`, `dash/cells.mjs:46-48` |
| Usage guard | peers = role / agent / effort: **no model**, so a Fable and an Opus run are peers | `guard.mjs:67` |
| Price table | per version (Opus 5.5 vs 5, Fable 5.2 vs 5.1); `[1m]` stripped (same price) | `livecost.mjs:18-23`, `presets/prices/claude.json` |

### 1.4 Recorded but not shown

- Thinking tokens per run (`end.usage.output_tokens_details`) and per request (transcripts).
- The version a run really ran on (the final's `canonicalModel`; Fable 5.1 vs 5.2 on the same alias).
- The per-model split of a run (final JSON), so the Fable meter cannot count Fable tokens billed inside an Opus run.
- Effort per request of hand sessions; model and effort of Norn's chat segments in any usage table.
- The `[1m]` form beside the standard form of the same model (only inside the requested string).

### 1.5 Not recorded at all

- The effective window of a session as a fact (section 1.1). For runs, the requested suffix and `ctx_marks` are the record. For
  hand sessions only an inference exists.
- Which project and role a hand-run session belongs to.
- A per-model calibration for Opus and Sonnet (only `model_calib.fable` exists, budget.json). And when the Fable meter resets
  (PLAN R1 1.5 GUESS; owner question 2).

## 2. Measured: sappers by model x window x effort (script `evidence/scripts/s7-model-effort.mjs`, output `evidence/s7-model-effort.txt`)

Plan week, 2026-12-02 14:00Z to 2026-12-03 00:32Z (10.5 h), 84 started Claude runs (+ 20 queue entries not started). list $ =
the CLI's `costUSD`, or the transcript at list price for the 24 live runs. ~plan = norn usage's own (cost.mjs WEIGHTS x window
mix / 22.7M cache reads per 1 %).

| model | window | effort | runs | pieces | turns | cache reads | output (not thinking) | thinking | ctx / turn | done / stop / hand-off | ~plan | list $ | $ per done | $ per merged (n) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Fable 5.2 | 1M | high | 8 | 7 | 831 | 144.1M | 457k | 561k | 173k | 3 / 3 / 1 | ~6.5 % | 112.17 | 37.39 | - |
| Opus 5.5 | 1M | xhigh | 7 | 6 | 1,281 | 231.1M | 465k | 432k | 180k | 5 / 1 / 1 | ~8.3 % | 80.66 | 16.13 | 20.16 (4) |
| Opus 5.5 | std | high | 9 | 7 | 865 | 114.0M | 316k | 243k | 132k | 4 / 2 / 2 | ~4.6 % | 46.69 | 11.67 | 46.69 (1) |
| Opus 5.5 | std | xhigh | 7 | 4 | 565 | 65.0M | 187k | 247k | 115k | 2 / 0 / 4 | ~2.9 % | 31.47 | 15.73 | 15.73 (2) |
| Fable 5.2 | std | high | 4 | 4 | 209 | 21.7M | 103k | 145k | 104k | 2 / 0 / 0 | ~1.3 % | 26.04 | 13.02 | - |
| Sonnet 5.5 | std | medium | 42 | 42 | 640 | 33.8M | 218k | 95k | 53k | 42 / 0 / 0 | ~3.0 % | 19.65 | 0.47 | - |
| Fable 5.2 | std | xhigh | 2 | 1 | 178 | 11.5M | 63k | 70k | 65k | 1 / 0 / 1 | ~0.6 % | 12.80 | 12.80 | 12.80 (1) |
| Opus 5.5 | std | medium | 4 | 4 | 80 | 6.6M | 42k | 8k | 82k | 4 / 0 / 0 | ~0.4 % | 4.92 | 1.23 | - |
| Fable 5.2 | 1M | medium | 1 | 1 | 5 | 0.2M | 2k | 0.5k | 44k | 0 / 0 / 0 | ~0.1 % | 1.60 | - | - |
| **all runs** | | | **84** | **76** | **4,654** | **627.9M** | **1.9M** | **1.8M** | **135k** | **63 / 6 / 9** | **~27.7 %** | **336.00** | **5.33** | **56.00 (6)** |

Check against `norn usage --week --json` 7 min earlier (`evidence/s7-usage-week.json`): 620.7M cache reads, ~27.4 %; the gap is
live runs' growth (+1.2 %). MEASURED.

Hand-run sessions of the plan week (no run record; `evidence/scripts/s7-hand.mjs`; attributed to sappers by content only):

| session | model | effort | requests | cache reads | thinking | ctx / request | list $ |
|---|---|---|---|---|---|---|---|
| 7a5ca181 (the controller, MAIL-a-542's author) | Fable 5.2 | medium | 463 | 119.8M | 41k | 259k | 45.19 |
| 8e9cecbe | Fable 5.2 / Opus 5.5 | medium / medium | 59 / 33 | 23.5M / 11.2M | 6k / 8k | 398k / 341k | 12.64 / 5.52 |
| be8da901 | Opus 5.5 | medium | 128 | 13.8M | 18k | 108k | 6.35 |

7 days (2026-11-26 00:32Z on, 430 started runs), the effort pairs with enough runs (same file, section 2):

| model, window | effort | runs | turns / run | $ / turn | thinking share of output | hand-off | $ per done |
|---|---|---|---|---|---|---|---|
| Opus 5.5, std | medium | 115 | 18 | 0.053 | 24 % | 4 | 0.99 |
| Opus 5.5, std | high | 11 | 88 | 0.056 | 45 % | 2 | 9.05 |
| Opus 5.5, std | xhigh | 11 | 83 | 0.067 | 63 % | 6 | 15.14 |
| Fable 5.2, 1M | medium | 97 | 53 | 0.098 | 43 % | 6 | 8.76 |
| Fable 5.2, 1M | high | 27 | 86 | 0.143 | 60 % | 1 | 17.58 |

- Opus medium is mostly check-ins and small stages, so it is not a peer of high (READ from the lane / agent split in the
  file). The lane-level pairs in the file are 1-3 runs each. Example: items / implementer ran Opus 1M xhigh (2 runs, 609 turns,
  $37.79, 2 done) beside Opus std high (3 runs, 230 turns, $10.03, 1 done, 1 hand-off). That is a pointer, not a measurement
  a routing rule can stand on.
- Billed models inside the runs, 7 d: Fable 5.2 $855.63, Opus 5.5 $300.29, **Fable 5.1 $123.06**, Sonnet 5.5 $61.32,
  Haiku 5.5 $0.72 (side calls in 33 runs).
- Weekly calibration, MEASURED with the `modelReadings` rule: all models 22.7M cache reads per 1 % (11 % at 17:17Z). Fable:
  94.6M Fable cache reads in [14:00Z, 17:17Z) / 14 % = **6.8M per 1 %, 3.4x the all-models rate**. Taken 7.3 h ago, this week,
  from 3.3 h of data.

What could not be measured, and why:
- The window as a fact (section 1.1): keyed here by the requested `[1m]` suffix.
- Hand sessions' project: by content only (section 1.2). Their window: not recorded; inferable from compaction.
- Effort applied against effort requested for runs: not compared in this run. The transcripts carry it per request; S7c's
  test fixture checks it.
- Opus and Sonnet per-model limits: no calibration exists.
- $ per merged: only 6 merged deliverables in the plan week, too few to read per cell.
- 8 of 430 runs (7 d) have no final JSON: their thinking split is missing in the table.
- Side finding (not this lane): `norn usage` counts the 20 queue entries not yet started as runs ("104 runs as 96 pieces of
  work"; 84 started). `usageweek.mjs:36` and `runcount.mjs:27` drop only `withdrawn` / `filled`. MEASURED. For the controller.

## 3. Options

### 3.1 Where the breakdown lives (proper first)

| Option | What | Verdict |
|---|---|---|
| **A. One fact per run, grouped by any key** | One key function (model version, window, effort) on records that carry the per-model split. `norn usage` groups by it (`--by model`, `--json` both). The two tables that exist (CV, class grid) switch to the same key. The Spend page shows it inside its existing "Agent CLI" view. STATUS gets one line (top cells), not a table: every check-in reads STATUS. The billing-export shape (one cost row per charge, dimensions as tags: FinOps FOCUS; the Anthropic and OpenAI consoles break usage down by model and key) - GUESS from docs memory, not re-read this run | **Chosen** (rule 9: one accounting path, the industry shape) |
| B. A third table beside the CV and class grid | Quick | Three tables keyed three ways; the version problem stays in two. Rejected |
| C. A new Spend drawer view "By model" | One view | The drawer already has 9 views (`spend.mjs:12-13`); the page rule says fold into an existing one. Rejected |
| D. STATUS carries the full table | Every agent sees it | ~1-2k tokens on every check-in read (standing context, PLAN R1 Q5). Rejected: one line + the command |
| E. Leave it to dyn-effort's `norn pick --report` | No new code here | It is keyed by pick row, not by model x effort, and starts only after dyn-effort S4. Rejected; it reads the same fact rows (3.4) |

### 3.2 How versions are keyed

| Option | Verdict |
|---|---|
| **Canonical id of the run's main billed model** (the `modelUsage` entry with the largest $; `canonicalModel`), family and label from the catalogue (`models.mjs`); window = `1m` when the requested model ends in `[1m]`, else `std`; effort = `data.effort` | **Chosen**. The version a run ran on, never the alias. |
| The requested string (`data.model`, as CV and class grid do now) | Rejected: 3 keys for one model, and the resolved version is hidden (13 runs ran on Fable 5.1 under `fable[1m]`) |
| `end.model` as recorded (the first key) | Rejected: wrong main model on 5 of 430 runs; S7a fixes it to "largest $" |
| Window from `contextWindow` | Impossible: 1M on every run |

### 3.3 Thinking tokens in WEIGHTS

| Option | Verdict |
|---|---|
| **No new weight: thinking is a split of output, shown apart, priced as output** | **Chosen**. MEASURED: the CLI's `costUSD` reconciles with output incl. thinking at the output price. After usage-priced S1 the $ table replaces WEIGHTS; the split stays a display split |
| `WEIGHTS.thinking` = 50 added beside output | Rejected: counts thinking twice |
| Thinking only in the model table, not on runs | Rejected: the per-run line and top spenders are where an expensive run is found |

### 3.4 Not built twice (dyn-effort, usage-priced, R1)

- dyn-effort S4 (`norn pick --report`, SPEC 5) computes "$ per finished task" per pick row. Its definition (all runs' $ over
  done runs) is the one used here. S7c exports the cell sum. dyn-effort S4 calls it instead of a second sum. A line for the
  dyn-effort controller, not a change to its plan.
- usage-priced S1 (RUN-a-2664 hand-off) reprices every sum in $ and renames the calibration. S7c and S7d land after it and use
  its one priced function. Its NOTES-S1 l.89 item ("keep modelUsage in the run end record") **is S7a**. usage-priced S2 drops
  it.
- usage-priced S2 owns the per-model meter in $ and the stale flag (PLAN R1 1.5). S7d adds the Fable "own-limit %" column
  only after it.
- R1 S1 (sessions outside runs) must keep model, effort and thinking per request for each hand session, plus the inferred
  window (section 1.2). Without that, its rows cannot enter the S7c table. Its project rule must also handle a controller whose
  cwd is no project folder (owner question 1). Two lines added to R1 S1's checklist; no new stage.

## 4. The staged plan

Each stage is one implementer run (Opus high, standard row), its own PR, inside ~60 requests (PLAN R1's p75 was 58). Red-first
tests run only through `norn tests run <file>`.

**S7a - The per-model split on the run's end record; the right main model.** ~2 h.
- Scope: `engine/lib/harness/claude.mjs` (`endData`: `models: { <canonicalModel>: { usd, input, cache_read, cache_create,
  output, thinking } }`; `model` = the entry with the largest `costUSD`, not the first key). `engine/lib/records.mjs`: fold
  one `models` run event, as run-closure S3 folds `base` (`records.mjs:360`). `engine/lib/migrate.mjs` + `engine/bin/norn.mjs`:
  `norn migrate --run-models` appends `models` once to each ended run from its final JSON; a run with no final gets none.
  Tests `tests/adapters.test.mjs`, `tests/records.test.mjs`, `tests/migrate.test.mjs`.
- Red-first tests: "a final whose modelUsage lists Haiku first and Opus with the larger $ records model claude-opus-5-5 and
  both rows"; "the migration adds models to an ended run once, never twice".
- Done: on sappers (30 d), every ended Claude run with a final has `models`. The models' $ sum equals `end.cost_usd` within
  $0.01 per run.
- Waits on: nothing. `migrate.mjs` / `norn.mjs` are shared with usage-priced S1 in other functions: rebase only.
- Kill: the summed models' $ differs from `total_cost_usd` by > 0.5 % on > 1 % of runs. Then `modelUsage` is not a full split.
  Stop and key from transcripts instead.

**S7b - One key: model version, window, effort.** ~1.5-2 h.
- Scope: `engine/lib/models.mjs` (`runKey(r) -> { model, family, label, window, effort }` from `end.models`, else the running
  run's transcript model, else `data.model` resolved through the catalogue for a run that never started a model). Callers:
  `engine/lib/classcost.mjs:56` and `engine/lib/guard.mjs:67` (peers = role / agent / family / effort). Tests
  `tests/models.test.mjs`, `tests/workclass.test.mjs` (class cost), `tests/guard.test.mjs`.
- Red-first tests: "`fable[1m]` that ran on claude-fable-5-1 keys as Fable 5.1, 1M"; "an Opus and a Fable run at one effort are
  not peers".
- Done: the Spend grid on sappers shows one Fable 5.2 row per window x effort, where today it shows `fable[1m]`, `fable` and
  `claude-fable-5-2` apart.
- Waits on: S7a. Not on usage-priced S1 (none of these files is in its list).
- Kill: after the peer split, under half the live runs reach `min_peers`, so the guard goes blind. Then key peers by family
  only on cache reads, and re-plan.

**S7c - `norn usage --by model`: the table, the cross and effort on every run line.** ~2-3 h.
- Scope: `engine/lib/usageweek.mjs`: rows by `runKey` with runs, pieces, turns, cache reads / writes, output with thinking
  apart, mean context per turn, done / stopped / hand-off, ~plan %, $ per done, $ per merged. A cross block: each lane / agent
  that ran on 2+ keys, side by side with $ per turn, turns per piece, hand-offs, stops. The top spenders and `--json` carry the
  key. `engine/lib/cost.mjs` (`fromUsage` keeps `thinking` as a split of output). `engine/lib/cv.mjs:21-29` (FIELDS.model =
  `runKey`). `engine/bin/norn.mjs` (`--by lane|model`). Tests `tests/usage-week.test.mjs`, `tests/cost.test.mjs`,
  `tests/cv.test.mjs`.
- Red-first tests: "two runs of one lane at high and xhigh give two rows and one cross line"; "thinking is shown apart and the
  weighted / $ total is unchanged"; "a run whose transcript effort differs from data.effort is keyed by data.effort and
  flagged".
- Done: `norn usage --week --by model --now 2026-12-03T00:32Z` on sappers matches `evidence/s7-model-effort.txt` within 1 %
  per cell on ended runs. The hand-session rows appear once R1 S1 has landed.
- Waits on: usage-priced S1 (`cost.mjs`, `usageweek.mjs`, `cv.mjs`), S7b. R1 S1 and R1 S3 edit `usageweek.mjs` too: order
  usage-priced S1 -> R1 S1 -> S7c -> R1 S3.
- Kill: the `--by model` rows do not sum to the lane / stage totals of the same window. Then there are two accounting paths:
  stop.

**S7d - The Spend page and one STATUS line.** ~2 h.
- Scope: `engine/dash/pages/spend.mjs`: the existing "Agent CLI" view lists each CLI's model version x window x effort rows
  with the S7c columns; no new view. `engine/dash/server.mjs` (`/api/usage` passes the `--by model` rows it already computes
  per project). `engine/lib/status.mjs` (## Usage: one line of the week's top 3 cells, `norn usage --by model` for the rest;
  the Fable cells' "own-limit %" from the per-model meter). Tests `tests/spend-view.test.mjs`, `tests/status.test.mjs`.
- Red-first tests: "the Agent CLI view shows Opus 5.5 std high and xhigh as two rows"; "STATUS has one model line, under 200
  chars".
- Done: the phone width (390 px) does not scroll sideways (the existing check). STATUS grows by one line.
- Waits on: S7c; usage-priced S1 and S2 (`status.mjs`, `server.mjs`, `spend.mjs`; the per-model meter in $).
- Kill: the page needs a fifth column group to fit the cells at 390 px. Then the cross moves to `norn usage` only; re-plan
  the view.

Before usage-priced S1 lands: **S7a and S7b**. After it: S7c, then S7d (after usage-priced S2 too). Sizes: ~8-9 h of implementer
time in all (GUESS from peers of this shape, 39-58 requests each).

## 5. Owner questions (owner-only; none answered here; scripted in `q/file-S7-questions.sh`, see NOTES-S7plan.md for why)

1. Hand-run Claude sessions that are in no project folder (this week: the sappers controller, in `~/dev`): how
   should they show in the model x effort tables? (class ii) Cost: a/c/d none extra; b ~1 h in R1 S1.
   a. **By declaration**: a session counts for a project when it says so (`norn boot` / the dashboard chat) or its cwd is in the
      project; the rest is one "elsewhere" row per model x effort. Recommended: a declared fact, no guess. The account total
      already reads every transcript.
   b. By what its commands name most (state folders, `--project`): it finds this week's controller (468 sappers mentions), but
      a session that works on two projects is split by guess.
   c. One row per session, named by folder, with no project.
   d. Not shown (runs only, as today).
2. Does the Fable weekly meter reset at the same moment as the all-models meter (Wednesday 08:00 CST)? The per-model rate
   (6.8M Fable cache reads per 1 %) is anchored on that reset. (A fact only the owner's account page shows.) Cost: one
   Settings row if not.
   a. Yes, the same moment: the per-model meter keeps the one weekly reset.
   b. No, its own moment: Settings gets a reset per model (`model_calib.<family>.reset`), and usage-priced S2 anchors on it.
   c. Not known yet: STATUS marks the Fable rate "reset assumed" until it is checked. **Recommended until the owner has looked**;
      then a or b.

## 6. Kill criteria (one line each; the stage text has the detail)

- S7a: models' $ sum against `total_cost_usd` off by > 0.5 % on > 1 % of runs.
- S7b: under half the live runs reach `min_peers` after the split.
- S7c: `--by model` rows do not sum to the lane / stage totals.
- S7d: the view needs a fifth column group at 390 px.
- The whole S7: two weeks after S7c, no routing row has changed or been confirmed with these tables. Then the table is not
  what decides routing (dyn-effort's report is). Stop at S7c and fold the cross into dyn-effort S4.
