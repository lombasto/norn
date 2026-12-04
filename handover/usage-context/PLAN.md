# usage-context PLAN R1 (RM-a-102): cheaper runs - shell output, context marks, stage size, controller chat

Planner run RUN-a-2608, 2026-12-02. Planning only: no product code, no tracked file changed. Sources: MAIL-a-523 (four features +
evidence), MAIL-a-524 (owner correction: marks are NOT lowered; chosen per stage, erring generous; hand-off churn counted). The fifth
idea (Fable only for specs) is withdrawn and not planned. Tags: MEASURED (run here, `evidence/` next to this file), READ (code /
docs / records), MAIL (taken from the mail, not re-measured), GUESS. Window: sappers, the 7 days to 2026-12-02 ~17:40Z unless named.
Scratch measuring scripts (read-only on transcripts and records): `evidence/scripts/*.mjs`; their output: `evidence/*.txt`.

## 0. The answer first

1. **The biggest single item is the controller chat, and Norn counts none of it.** The sappers controller is a hand-run Claude Code
   session (`~/dev\sappers`, session d44eb797), Fable 5.2: 1,783 API calls, 350 owner turns, 30 compactions,
   **538.7M cache reads** in 31.6 h (11-30 00:45Z to 12-01 08:24Z), mean context **~302k per call**. That is **29.7 %** of the
   cache reads of every sappers session in the window (1,815.8M), more than all 203 check-ins together (166.6M). It never called
   `norn_boot`. MEASURED (`evidence/sessions-sappers.txt`, `evidence/controller-chat-reads.txt`). The mail's "68M outside the runs"
   covered the plan week only. Feature 4 comes first.
2. **Shell output is mostly file reading, not build or test logs.** Shell results cause 30.5 % of the 7-day cache reads (MEASURED,
   `norn usage --sources`; the mail's 36 % was the plan week). In worker runs sed / cat / grep cause **70 %** of the shell
   output's re-reads; cargo is not in the top 18, because agents already cut 99 % of cargo calls (1,653 of 1,672). The shipped
   output replay (RM-a-56 S1) gives a test / build trim a ceiling of **0.000 %** of cache reads on sappers. So "build output to a
   file, print the tail" is already the practice; a rule or a wrap for it saves nothing. Feature 1 is re-aimed at what the alarm
   actually sees (1.1, S2).
3. **Hand-off churn is small in tokens, large on lowered marks.** Continuations' start-up (cache reads before their first edit)
   10.3M + hand-off runs' reads past their no-new-step mark 13.2M = **~2.1 %** of worker context (MEASURED, `churn-sappers.txt`).
   But a hand-off session's first edit comes at a median **~165k** context (MEASURED, `norn size`), so sappers' 170k no-new-step
   mark (live since today) leaves almost no work room: p2 / S4 already reads **thrashing** (64 % of the mark used before the first
   edit). Feature 2 is dyn-effort's per-stage marks pick (RM-a-99), fed by a measured start-up signal from this lane, erring
   generous: it only ever raises.
4. **Long runs carry most of the cost.** Requests per worker run: p50 39, p75 58, p90 80, max 167. The 39 of 172 runs over 60
   requests carry **57.3 %** of the context summed (MEASURED). Feature 3 stands as filed.

## 1. Per feature: what exists (have), the gap, file:line

### 1.1 Shell output out of the context
- Have: the output replay `norn tests output-replay` (`engine/lib/outreplay.mjs` header l.1-9, `engine/lib/testscli.mjs:22-27`),
  RM-a-56 S1 shipped; its wrap (S2-S5) is parked by its own gate (output-trim SPEC section 6). READ.
- Have: the guard's split by source, test runners apart (`engine/lib/standing.mjs:203-207` `toolKey`); the tool-spam flag
  (`engine/lib/guard.mjs:103-111`: tool share >= `policy.guard.tool_share_pct` 40 % above 2M, or one result >= 36k tokens; rows
  `policy.mjs:91`, `:165`). The alarm is a GRD record the check-in rules (`guard.mjs:126-147` `guardWatch`; actions let-run /
  mail / stop, `guard.mjs:17`). READ.
- Have (Claude Code itself): each shell result is capped at 30,000 chars (MEASURED: 0 of 6,712 worker results above 30k).
- Gap 1: "tool" lumps file reads done through Bash with logs; the alarm cannot say WHAT filled the context. `toolKey` splits only
  test runners out of Bash.
- Gap 2: the alarm does not reach the run by itself: it waits for the check-in's ruling (one wake, up to 15 min), and the mail
  text is written by hand each time.
- Gap 3: no worker rule on reading files by range through the shell (cat results average ~3.0k chars, sed ~4.8k; MEASURED,
  `bashmix-sappers.txt`).
- Not a gap: a build / test log trim (replay ceiling 0.000 %, gate not met). Overlap with RM-a-56 stated; never built twice.

### 1.2 Context marks chosen per stage (erring generous) + hand-off churn
- Have: the role rows and the `[1m]` rows (`policy.mjs:62-66`); `ctxRole` / `ctxLimits` (`ctxlimit.mjs:18-27`); the orders
  (`ctxlimit.mjs:84-118`); the marks recorded at each start (`ctx_marks`, runs.mjs ~977, as cited by the dyn-effort SPEC 2.2);
  the sizing verdict thrashing / tight / fits / loose (`sizing.mjs:24-31` `sizeOfRun`, `:38-55` `stageSizes`, `:61-83`
  `verdict`); `norn size --brief` (the reading list priced against the hand-off line). READ.
- Have (planned, live now): dyn-effort PLAN-R2 (RUN-a-2606), item 8: model + effort + window / marks predicted before the first
  run from the brief and the lane (`dynpick.mjs`, not built yet), the pick and its reason on the run record. Owner answer
  Q-a-137: home a's implementer row stays 170/200/220. READ (its brief).
- Gap 1: no churn number anywhere: nothing counts a continuation's start-up re-read, the handing-off run's tail past its mark, or
  the wall time lost, per run or per stage.
- Gap 2: no measured mean context per run on the usage rows (`usageweek.mjs:59-62` gives turns x mean context for the top 5 only).
- Gap 3: the pick has no start-up signal. The peers' first-edit context is in `sizeOfRun`, but nothing that picks marks reads it.
  A mark below the peers' first edit thrashes by construction.

### 1.3 Stage size
- Have: `norn size` per stage and `--brief` (reading-list tokens only; `sizing.mjs`, `norn.mjs:1653`); the guard's runaway flag vs
  the peers' median turns (`guard.mjs:96-97`); the top-5 "turns x context" line (`usageweek.mjs:59-62`). READ.
- Gap 1: no predicted turns for a brief at queue time; no line asking for a split.
- Gap 2: `norn usage` rows show runs and tokens, not turns per stage (median / max) or mean context.
- Gap 3: the check-in digest has no "this stage ran past N turns" row.

### 1.4 Controller chat: counted and trimmed
- Have: Norn's own chat (`chat.mjs` header l.1-13) with the controller row and a hand-off to a fresh session (`ctxlimit.mjs:65-80`
  HANDOFF_PROMPT); its cost line `chatCost` (`chat.mjs:235-252`); the account headline's "outside the runs" slice
  (`cost.mjs:162-168`); the weekly estimate reads every transcript (`status.mjs:78-85` `accountCacheR`); MCP `norn_boot` = role
  pack + generated state digest (`mcp.mjs:216-228`); the check-in's generated brief (`tick.mjs:106-122`,
  `<state>/CHECKIN.rendered.md`). READ.
- Gap 1: `norn usage` has no row for a session outside runs / check-ins. The hand controller session (538.7M, MEASURED) is only an
  unattributed part of the account headline's "outside", with no model split.
- Gap 2: the sappers controller is not Norn's chat (no `<state>/chat/thread.jsonl`; MEASURED), so it has no marks and no hand-off;
  it rides Claude Code's auto-compact (peak 467k, 30 resets; MEASURED).
- Gap 3: no generated controller state FILE for a session not on the MCP: `norn_boot` is only an MCP tool, and the hand session
  never called it (0 hits; MEASURED). kestrel's hand-kept HANDOVER-LATEST.md is 309,538 bytes (MEASURED). Which brief the sappers
  controller re-reads on a wake was not identified; it read notes files whole (e.g. SPEC-p3-S2.md 3 x ~94k chars; MEASURED).

### 1.5 Stale per-model calibration flag
- Have: `modelReadings` (`status.mjs:98-118`): rate = the family's cache reads in the calibration's week / its per cent; states
  ok / too little / no reset; settings rows `policy.mjs:228-234`. READ.
- Gap: no age and no "taken in an older week" state: an old rate is read as `ok`. The per-model week start is the ONE weekly reset
  (`status.mjs:105-106`); if a model's limit resets at another time, the anchor is wrong (GUESS; see the budget row in 2).
- Overlap: usage-priced S1 (RUN-a-2599 queued, RM-a-101) replaces `cacheR_per_pct` with price units; its S2 moves the Fable meter
  to Fable tokens priced. The flag is one checklist line of usage-priced S2 (same file), not a stage here.

## 2. The evidence: measured here or taken from the mail

| Number | Mail | Here | Tag |
|---|---|---|---|
| Standing context at turn 1 | 37k | 35-37k on every sappers session `norn size` listed; 37k x 7,668 worker requests ~ 25 % of worker context | MEASURED |
| Shell output share of cache reads | 36 % (43 % RUN-539) | 30.5 % (7 d); 34.7 % (plan week, 0.2 d old); replay "all shell output" 39.6 % (no compaction) | MEASURED |
| What the shell output is | - | workers: sed 31.6 %, cat 21.5 %, grep 17.1 % of shell re-reads; cargo 99 % already cut | MEASURED |
| Test / build trim ceiling | - | 0.000 % of cache reads; with git diff / show / log 2.37 % | MEASURED |
| Tool-spam alarms GRD-59..62 | 4 live runs | not re-read | MAIL |
| Top runs | 104-169 turns at 150-217k | RUN-551 166 x ~223k, RUN-539 169 x ~150k, RUN-537 113 x ~168k, RUN-538 104 x ~164k | MEASURED (`norn usage --week`) |
| Hand-offs | 4 of 9 stages | 19 of 172 worker runs ended handoff (7 d); 21 of 365 pieces continued | MEASURED |
| Churn | - | continuation start-up 10.3M + tail past the mark 13.2M = ~2.1 % of 1,125.7M | MEASURED |
| First edit, hand-off sessions | - | 161-205k (5 of 6), 90k (RUN-560) | MEASURED (`norn size`) |
| Runs over 60 requests | - | 39 of 172 carry 57.3 % of context; done 24 / handoff 10 / stopped 5 | MEASURED |
| Controller outside runs | ~68M of 188.7M, ~26M Fable | hand session 538.7M, all Fable, in 31.6 h (7-d window) | MEASURED |
| Fable reading 2.7 % vs 11 % | 2.7 vs 11 | budget recalibrated 17:17Z today: weekly 11 %, Fable 14 %, 3.3 h after the 14:00Z weekly reset | MAIL / MEASURED (budget file) |
| A lower shell cap | - | 10k chars cuts 12.6 % of shell re-reads (5.3 % of results truncated); 5k: 32.5 % (14.9 %) | MEASURED (`capsave-sappers.txt`) |

Not measurable here: the owner's own usage-page readings, so the 2.7 % vs 11 % gap itself stays MAIL. No measurement in this plan
needed a product-code change.

## 3. The staged plan

Order: S1 (count every session) and S2 (shell classes + the mail) first, in parallel; S3 (turns, mean context, churn) next; S4
(start-up signal) waits on dyn-effort; S5 (queue-time size line) after S3; S6 (controller state file) after S1. Each stage: one
implementer run, Opus high, standard window; its own PR; covering tests only through `norn tests run <file>` (never the suite).

**S1 - Every session counted, the controller chat first.** ~2-3 h.
- Scope: `engine/lib/usageweek.mjs`, `engine/lib/cost.mjs` (the account split), `engine/lib/standing.mjs` (reuse its transcript
  readers), `engine/bin/norn.mjs` (usage words); tests `tests/usageweek.test.mjs`, `tests/cost.test.mjs`.
- What: `norn usage` (and the dashboard card on the same roll-up) lists "sessions outside runs": every Claude transcript in the
  project's folders (its root and its worktrees) whose session id is on no run or check-in record, plus Norn's own chat thread.
  Per session: API calls, cache reads by model family, mean context, first / last time, folder. The account headline's "outside"
  splits into "this project's hand sessions" and "elsewhere". Read-only, no new records.
- Tests (red first): "a transcript in the project root with no run record is a hand-session row with its model split"; "a run's
  own transcript is never counted twice".
- Done: the 7-day sappers `norn usage` shows the d44eb797 row at ~538.7M Fable; runs + hand sessions + elsewhere = the account
  headline within 1 %.
- Waits on: usage-priced S1 (RUN-a-2599; shares cost.mjs / status.mjs). Land after it; price the new rows through its one
  priced-spend function, never a second sum.

**S2 - The shell split and an alarm that reaches the run.** ~2-3 h.
- Scope: `engine/lib/standing.mjs` (`toolKey` classes), `engine/lib/guard.mjs` (flag words + the mail), `engine/lib/policy.mjs`
  (row `guard.mail_tool_spam`); tests `tests/guard.test.mjs`, `tests/standing.test.mjs`. Project agent files
  (`norn-projects/*/agents/*.md`) are the owner's: not edited by the build.
- What: Bash / PowerShell output keyed by class: file read (cat, sed -n, head, tail of a file, Get-Content), search (grep, rg,
  Select-String), test runner (as now), build, git, norn, other. The tool-spam flag names the top class. A new alarm mails its
  run once (default on) with that class's rule: file read = read by line range (Read offset / limit, or a sed line range), never
  a whole file already read; build / test = log to a file, print the tail or the failures. The check-in still rules the GRD.
  (Today the check-in writes that mail by hand: MAIL-a-535 to this very run, GRD-a-109, said "Bash output is 57 %".)
- Tests: "a sed -n result is keyed file read, a cargo build is build"; "a new tool-spam alarm mails its run once, never twice
  for one GRD".
- Done: `norn guard sources RUN-n` on a recorded sappers run shows the classes; the file-read share matches
  `bashmix-sappers.txt` within 5 points.

**S3 - Turns, mean context and churn on every usage row.** ~2-3 h.
- Scope: `engine/lib/usageweek.mjs`, `engine/lib/sizing.mjs` (churn from `sizeOfRun`), `engine/bin/norn.mjs` (`norn size`
  words); tests `tests/usageweek.test.mjs`, `tests/sizing.test.mjs`.
- What: each lane / stage row gets turns (median, max), mean context per request, and churn = a continuation's context before
  its first work edit + the handing-off run's context past its no-new-step mark + the continuation's wall minutes before that
  edit. Per run in `norn size`, summed per row in `norn usage`, a footer "churn X % of the window".
- Tests: "a continuation's churn is its context before its first edit plus its predecessor's tail past the mark".
- Done: the 7-day sappers churn reads ~2.1 % (`churn-sappers.txt`) and the hand-off chains list their parts.
- Waits on: S1 (same file, usageweek.mjs).

**S4 - A start-up signal for the per-stage marks pick (in dyn-effort's picker).** ~2 h.
- Scope: `engine/lib/sizing.mjs` (a pure `startupNeed(state, { lane, stage, agent })`) and its one call in dyn-effort's
  `dynpick.mjs` context pick; tests `tests/sizing.test.mjs`, `tests/dynpick.test.mjs`.
- What: the pick never sets a no-new-step mark below the peers' first-edit context (p75) plus their median growth after the first
  edit (lane + stage first, else the agent's runs); it only RAISES the row (erring generous, MAIL-a-524); a raise past the
  standard row's hard max picks the `[1m]` row (the tier stays the model suffix). The reason goes on the pick's record.
  Ruled after the critique (RUN-a-2614): a raise is judged against the no-new-step mark, not the hard max. Select the existing
  policy row whose no-new-step mark covers the requirement and pass that row through dyn-effort's window selection (a ~231k
  need must not stay on 170/200/240k, which orders the hand-off at 200k).
- Tests: "a stage whose peers first edit at 165k never gets a 170k no-new-step mark"; "with no peers the row is unchanged".
- Done: replayed on the 7-day sappers runs, no hand-off session would have started under a mark below its own first edit.
- Waits on: dyn-effort PLAN-R2 (RUN-a-2606) and its S2 / S3 (`dynpick.mjs`). One picker: this stage adds a signal, not a picker.

**S5 - Stage size at queue time.** ~2-3 h.
- Scope: `engine/lib/sizing.mjs` (`predictTurns`), the `norn run` launch line, `engine/lib/digest.mjs` (one row), `policy.mjs`
  (`sizing.split_turns`, default per owner question 4); tests `tests/sizing.test.mjs`, `tests/digest.test.mjs`.
- What: a brief's predicted turns = its peers' median and p75 (same lane + stage kind, else agent + class); when p75 > split_turns
  the launch prints one line and the check-in digest shows a "split?" row with the peers. A line, never a refusal (as `norn size`).
- Tests: "a brief whose peers ran 80, 95, 110 turns gets the split line at 60"; "no peers, no line".
- Done: replayed on the 39 sappers runs over 60 requests, at least half had a predicted p75 over 60 at queue time.
- Waits on: S3 (turns per stage).

**S6 - A generated controller state file.** ~3 h.
- Scope: `engine/lib/mcp.mjs` (`boot` -> one renderer shared with the CLI), `engine/lib/tick.mjs` (writes
  `<state>/CONTROLLER.rendered.md` as it writes CHECKIN.rendered.md), `engine/bin/norn.mjs` (`norn boot --role controller`);
  tests `tests/mcp.test.mjs`, `tests/tick.test.mjs`.
- What: the `norn_boot` text (role pack + state digest) also as a CLI and a file the tick keeps current, so a controller in any
  session reads one generated file (target <= 15k tokens) instead of a hand-kept brief. Where the controller runs is owner
  question 1; this stage serves every answer but d.
- Tests: "the file and norn_boot are the same text"; "the file stays under its token budget (the digest's oldest rows go first)".
- Done: the file exists for sappers and kestrel; its size in tokens is in the NOTES.
- Waits on: S1 (to measure the controller before and after).

Not a stage: the stale calibration flag goes into usage-priced S2 as one checklist line: "a calibration taken in an older week, or
older than N hours, reads `stale` on STATUS and the dashboard; the per-model week start is the model's own reset when known".

Sizes: six stages of ~2-3 h, ~15 h of implementer time in all (GUESS from peers: stages of this shape ran 39-58 requests).
Lanes sharing files: usage-priced (cost.mjs, status.mjs, usage.mjs: S1 and S3 land after it), dyn-effort (dynpick.mjs: S4
goes inside it). No other open roadmap item names guard.mjs, mcp.mjs or tick.mjs (READ, `norn road show` of the named items).

Industry practice (READ / GUESS from public docs): Claude Code caps a shell result at 30k chars and spills big results to
`tool-results/*.txt` files (seen in the controller transcript); Codex keeps head + tail of long output. Billing tools attribute
usage per key, workspace and session, which is what S1 does for the sessions outside runs.

## 4. Kill criteria (the one measurement that shows a design is wrong)

- S1: runs + hand sessions + elsewhere differ from the account headline by more than 5 % on a 7-day window = the attribution is
  wrong (sessions missed or counted twice): stop and re-plan before anything is built on it.
- S2: 7 days after the mail is live, the file-read share of worker shell re-reads has not fallen by 5 points (from 70 %) = the rule
  mail does not change behaviour; the mechanism is then a cap or a hook (owner question 2), not more words. Two rounds without
  progress = stop.
- S3: churn above 10 % of worker context for 7 days (~2.1 % now) = churn, not run length, is the driver: re-plan marks before S5.
- S4: after the signal is on, a stage whose mark it raised still reads thrashing = start-up size is not what makes stages thrash
  (the brief's reading list is): stop and re-plan.
- S5: split stages' summed cache reads per merged branch are not lower than their unsplit peers' (or their done rate is lower) =
  splitting does not pay: turn the line off.
- S6: the controller's mean context per call does not fall below 200k with the generated file (302k now) = the cost is the
  conversation, not the reading; only owner question 1 changes it.

## 5. Owner questions (DECISION-RULES classes i-v; none answered here)

1. Where does the sappers controller run? (class ii: the owner's workflow; the biggest item, 538.7M cache reads in 31.6 h.)
   Cost: no code beyond S6; the owner changes the window he types in.
   a. **In Norn's chat (dashboard).** The controller row's marks and the hand-off to a fresh session apply; the generated boot is
      read at each fresh session; every turn is counted. One controller path, the one Norn was designed with. Recommended.
   b. A hand Claude Code session as now, reading the S6 file at each start; the owner clears it at a mark by hand.
   c. A hand session plus a project-level hook so Norn sends it the controller-row orders: a second enforcement path beside the
      chat; rejected under rule 9 unless the owner wants hand sessions kept.
   d. Count only (S1); the ~30 % stays.
2. A shell-output cap below the 30,000 chars Claude Code keeps now? (class i-like: it cuts content an agent asked for, a fidelity
   trade.) Cost: one launch setting.
   a. **No cap; the S2 rule mail first** (recommended: quality first; re-decide on the S2 kill number).
   b. 15,000 chars: cuts 4.6 % of shell re-reads, 2.1 % of results truncated.
   c. 10,000: 12.6 %, 5.3 %.
   d. 5,000: 32.5 %, 14.9 %.
   A cap would be a Claude Code launch environment setting for the shell output length (GUESS from docs memory; verify first).
3. The sappers implementer row is 170/200/240 since today (the default is 270/300/350); p2 / S4 now reads thrashing; MAIL-a-524
   says marks are not lowered. (class iv: touches a live setting the owner may have chosen.) Cost: one Settings change.
   a. **Back to the default 270/300/350 for sappers now; S4 raises per stage after** (recommended: the measured first edit is
      ~165k, so a 170k mark leaves no work room).
   b. Keep 170/200/240 until S4 lands (thrashing until then).
   c. The [1m] row for every sappers implementer stage (about 5x per run; dyn-effort option C, rejected there).
4. The split line of S5 (class ii). Cost: one policy default.
   a. **60 turns, the owner number in MAIL-a-523** (recommended).
   b. The project p75 of turns (58 on sappers now).
   c. No line: turns shown only (S3); the check-in judges.
5. Standing context (37k at turn 1, ~25 % of worker context) is not one of the four features (class ii, a new item). Cost: a
   new plan.
   a. **File it as its own roadmap item** (the lean launch profile exists, `launchpolicy.mjs:19`), recommended.
   b. Fold it into S6.
   c. Leave it.
