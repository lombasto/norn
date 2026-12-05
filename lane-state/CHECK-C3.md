# lane-state C3: the closing check (RM-a-87)

RUN-b-1780, home b, 5 December 2026 05:28Z to 05:47Z (4 December local), Fable 5.2, no subagent. Read-only on code and state: the only files written are in this folder (this file, c3-grep.mjs, c3-rows.mjs, c3-probe.mjs, c3-live.mjs, c3-stops.mjs, a `## C3` section in NOTES.md, one Result line in PLAN.md). One mail was acked (MAIL-b-553, the usage guard). No commit, no tick, nothing pushed.

Checked code: origin/main 8e011957 (PR #500 = S5 is merged there as f5376598; main moved twice during the run, PR #501 and PR #502, and neither touches a file read here). All code was read at origin/main through git. The two scripts that load code (c3-probe.mjs, c3-stops.mjs) load it from the worktree at 027b9ee2: lanestate.mjs and the test's fixture are the same there as on main; of what they load besides, engine/lib/records.mjs is behind main by PR #501's 7 lines.
"Read" means I read the code. "Ran" means a script in this folder printed it. "Judged from the line" means I saw only the grep's window of the line.

**Verdict: RM-a-87 cannot be marked shipped yet. Two things are missing.**
1. **One stage, S6 (section 6).** A lane with an open pull request reads one state on the Lanes page and another in STATUS.md, in the digest, in `norn plan`, in the controller's to-do and in the tick: the page reads GitHub's answer, the seven readers of a state dir never do. Live today on two lanes: the page said "Waits for you: approve PR #501 ... - you move it next", STATUS.md said "PR #501: state not read from GitHub yet - Norn resumes it by itself". S5's Done ("one state and one reason per lane on every surface") does not hold there, and check 5 of the test does not test it (section 3).
2. **The audit of Sappers' stopped lanes, on home a (section 4).** Sappers is not a project of this machine.

What holds: every old lane reader of PLAN 3.1 is gone and the guard keeps it so; no page works a lane's state out a second time (one chip left, section 1); of the 20 entries of PLAN 0.1, 13 are held by a row or a test, 2 read right today and have no row, and 5 are held for the lane line with a part outside the function (section 2); 31 of 33 open lanes of this home read the same line on the page and in STATUS.md (section 3).

## 1. A second derivation (Do 1)

Ran: `c3-grep.mjs <pattern>` in the worktree (`git grep` on origin/main over engine/lib, engine/bin and engine/dash, lanestate.mjs left out).

| pattern | lines | files |
|---|---|---|
| `end?.outcome` | 90 | 46 |
| `.landed` | 11 | 8 |
| `closure` | 75 | 20 |
| a deliverable (`dlv`, `dlvs`, `deliverable`, `deliverables`, `dlv_rows`) | 617 | 71 |
| a notes file (`data.notes`, `NOTES.md`, `statedTicks`, `readNotes`, `notesOf`) | 69 | 25 |

The deliverable lines were not each read. I read the 20 that name a lane and a landing word (merged, landed, shipped, dropped, superseded, revert) and the files of PLAN 1.2. The other four lists were read line by line.

**Gone, as PLAN 3.1 asks (read: tests/lane-state-guard.test.mjs on main).** lanesView, landState, boardOf, laneNext, laneNow, laneSays, laneClosure, awayClosure, laneRules, laneHooks, laneShipped, laneDropped, othersShipped, laneAsksOwner, laneSteps, prStep, the server's and the page's own derivations. `closure` now means runClosure (one run, PLAN 3.2) and unclosedWork (a branch or worktree, the standing check) in every one of its 75 lines.

**Lane-level reads that are left.** Each picks a lane's run or deliverable outside lanestate.mjs.

| # | file:line | what it reads | a lane-state read? |
|---|---|---|---|
| 1 | engine/dash/pages/lanes.mjs:47 (`laneKind`), fed by engine/lib/purpose.mjs:92-93 (`laneType`'s `now`) | the lane's newest run of any state; when it is a merge run that is queued or running, the Lanes row prints its stage in a chip of the `running` tone | **Yes, small.** A cell of the Lanes row that says what the lane does now, with its own run pick. PLAN 3.2 keeps the type chip; this word is not the type. On scenario 11 (a queued merge) the state says "To land" and the chip is the running tone. Read, not run. In S6. |
| 2 | engine/dash/server.mjs:1167 | the strip's `landed_today`: a run with a landed ruling, or a MERGE run that ended done | No lane state, but a second answer to "what landed": per run, at the merge run's end. A merge step opens a pull request and GitHub merges it later, so the count and the lanes' "landed as PR #n" can differ. S5 moved the strip's running and parked counts only. For the controller. |
| 3 | engine/lib/tick.mjs:486-495 (`sideOf`) | a collision case's side: the lane's runs and deliverables give `settled` and `how: merged, archived, ended` | Lane-level, its own rule for "is this lane's work merged" (the last of a deliverable's create, done and merged events). It closes a case; no page shows it as the lane's state. Not in PLAN 3.1. For the controller. |
| 4 | engine/lib/intents.mjs:159-166 | the lane's newest run of any kind, and "a deliverable of the lane merged after that run ended", give the `unlanded` intent | The same: its own run pick and its own landing rule, for the collision judge. Not in PLAN 3.1. For the controller. |
| 5 | engine/lib/lanepaths.mjs:37-39, 49, 78 (`tickPaths`) and engine/lib/mergeland.mjs:290-294 (`followerPrs`) | "the lane's last work run that is no merge", ended DONE, nothing live | PLAN 3.2 keeps tickPaths as the writer of a source. followerPrs shares its rule (`pathLane`) and acts on it (it opens a pull request). The pick is not PLAN 2.2's: `work.at(-1)` counts a withdrawn or filled queue entry, so a lane whose newest entry was withdrawn after a DONE run gets no path row and no follower PR. Read, not run. For the controller. |
| 6 | engine/lib/branches.mjs:377-384, 397 | a branch's verdict reads its lane's newest run (`lost`, `done`) and the lane record's state | A branch's state on `norn branches`, not a lane's. A second pick of "the lane's run". For the controller. |
| 7 | engine/lib/roadmap.mjs:118-126, 153-167, 184-198 | a roadmap stage is done when its run's end commit is on main, or a deliverable of its lane merged after the run ended | An item's and a stage's state, not a lane's. It is a second rule for "did this stage land", and laneState reads its result (the roadmap's stages left). Two fixes of PLAN 0.1 were made here (0e0452fe, 77cfa5cb). Outside the plan. For the controller. |
| 8 | engine/lib/dlvwhy.mjs:30-44 (`whyNotMerged`), printed by engine/dash/ui.mjs:199, 222 | why a done deliverable is not merged, from the lane's landing runs and a merge run's notes | A deliverable row's words on the Deliverables page (reader 18 of PLAN 1.2). The lane line answers the same question in other words ("awaits its merge - ..."). Not in PLAN 3.1. For the controller. |
| 9 | engine/lib/closure.mjs:191-194 (`unclosedWork`) | a branch's ahead and behind counts, with the words "nothing carries it" | A branch row of the standing check, kept by PLAN 3.1. Its words are the ones the owner asked about (section 2, entry 3). |
| 10 | engine/lib/plan.mjs:371, 430-435 | a plan row's status is its run chain's; its landing word is `landWords(lane)` | No: the landing word is laneState's (plan.mjs:224, 453). |
| 11 | engine/lib/cv.mjs:79; engine/lib/classcost.mjs:46-57 | the lane's last DONE run before a reverted merge; the runs of one stage | No: statistics. |
| 12 | engine/dash/server.mjs:755-756, 770 (`notesOf`), 871; engine/lib/laneout.mjs:63; engine/lib/lifecycle.mjs:200, 205; engine/lib/deliverables.mjs:367, 385 | the lane's notes file: a link on the output chip, the open row's "Summary for the owner", the archive's clean-up, a deliverable's title | No: links, a list and a title. No state is read from a notes file. |

**Run-level reads (one run's own end, a list of runs, a count). None picks a lane's run.** Judged from the line unless section 1's table names the range as read.
- `end?.outcome`: engine/bin/cmd/ops.mjs:246, 248; engine/bin/fake-executor.mjs:71; engine/dash/home.mjs:127; engine/dash/server.mjs:1043, 1684, 1810; engine/lib/after.mjs:76, 135, 137, 142, 144; agents.mjs:226; ask.mjs:74; audit.mjs:180, 203; branches.mjs:374; checkins.mjs:41; closure.mjs:99, 101, 150 (runClosure); codecard.mjs:114; collide.mjs:213; critique.mjs:51, 84, 86, 92; cv.mjs:35, 77; delegate.mjs:192; deliverables.mjs:219, 340 (the deliverable's writer); fixer.mjs:47, 50, 216, 301; handoffs.mjs:23, 31, 34; intents.mjs:227; laneout.mjs:196 (one run's word); lanes.mjs:70 (a bead's link); limitgate.mjs:52, 54, 55, 57; look.mjs:55; map.mjs:8; mcp.mjs:350; pause.mjs:89; plan.mjs:131, 235, 282, 346, 372, 410; progress.mjs:212, 318, 330 (runProgress); proposals.mjs:26; records.mjs:808; roadmap.mjs:106, 382; runasks.mjs:39; runcount.mjs:10; runs.mjs:235; sizing.mjs:46; smoke.mjs:147, 151; speed.mjs:128, 132; status.mjs:251 (the unreviewed runs list); stuck.mjs:51, 75, 136; usageweek.mjs:53; views.mjs:98.
- `.landed`: engine/bin/cmd/lanes.mjs:413; after.mjs:130; claims.mjs:63; closure.mjs:104 (runClosure); landing.mjs:128, 130; lifecycle.mjs:157 (ciFixPlan); roadmap.mjs:245, 464.
- `closure`: engine/bin/cmd/ops.mjs:17, 179, 225, 245, 246 (`norn runs`, `norn branches --unclosed`); engine/dash/cells.mjs:202-210 and pages/runs.mjs:8, 45, 123-128, 162, 218-220, 243 (a run's work cell on the Runs page; its Archive button reads `lane_acts`, the state's acts); engine/dash/server.mjs:45, 909-913, 1027-1046, 2559 (runClosure per run); engine/lib/closure.mjs:138; digest.mjs:42. The other lines are comments, help text and a vendored file.
- A notes file: engine/dash/server.mjs:375, 834, 842, 1259-1260; engine/lib/progress.mjs:157-179 (a running run's notes, read with their time since S4a); audit.mjs:57, 160, 203; critique.mjs:52, 85; fixer.mjs:214-301; proposals.mjs:64-89; dlvwhy.mjs:44; mcp.mjs:351-352; stuck.mjs:136. The rest are paths being built or passed on.

Finding of check 1: no surface of check 5 derives a lane's state beside lanestate.mjs. One cell of the Lanes row does (row 1). Rows 3, 4 and 5 are acts and judges with their own "is this lane's work merged" rule. That is the class claim-orphan was. PLAN 3.1 never listed them, so they are not a missing stage of this plan: the controller decides whether they get one.

## 2. The earlier instances of PLAN 0.1 against the table (Do 2)

Ran: `c3-rows.mjs` (the 87 rows of `SCENARIOS` in tests/lane-state.test.mjs on main; rows 31, 35 and 42 are tests of their own at lines 726, 734, 753) and `c3-probe.mjs` (what laneState says for a lane no row builds, through the test's own fixture).
The count: PLAN 0.1 holds 7 table entries and 13 list entries (15 commits). I could not find how the plan counts 18 (3 table entries that showed a wrong row plus the 15 commits is one reading). All 20 entries are judged below, so none is left out.

| # | instance | held by | missing |
|---|---|---|---|
| 1 | lost-false S7 (e2fc14bb, 0e318b90): "commits on no branch" on a merge run; "ready for archive" on home a's lanes | Rows 4 (a rewritten branch reads landed, never lost; also over a real repo, line 830), 33 and 33b (an ended merge run). Rows 3, 37a, 37b, 43 (another home's lane: never finished, no archive act). The scan's own rule: tests/closure-scan.test.mjs (PLAN 3.2, not read here) | nothing |
| 2 | claim-orphan S6 (719ad2f1) | Row 9, and check 4's claim test (line 530) | nothing |
| 3 | "+6 / -0 off main, nothing carries it" (38af3481, 17f26575) | The lane line: rows 5, 9, 50c ("2 commits not on main: no pull request, no run - open a pull request, or drop them"). lanestate.mjs prints no ahead or behind count | **The old words still print**, on a branch row: closure.mjs:194 writes "+a / -b off main; nothing carries it", and today's STATUS.md has it twice (Digest, lines 1218-1219: "norn/a/handover-notes unclosed-work: +2 / -3277 off main, more than 100 behind; nothing carries it"). Not a lane line; no row or NEVER word holds it. For the controller. |
| 4 | header-agents: three PRs with the first stage's title | tests/deliverables.test.mjs:293-304 (S4a: a second stage's `done` carries its own brief's heading); mergeland.mjs:204 titles the PR with `deliversOf`. Not a row cell, so not a table row | nothing |
| 5 | RM-a-105 lane-words: an eighth authority | laneSays and its helpers are dead names of the guard; its words are rows 1, 24, 46a to 46d, 23 | nothing |
| 6 | RM-a-96 (planned work on the Lanes page) | Not built, as PLAN 3.4 says. `backlog` on GET /api/lanes is the merge backlog, a count of deliverables | nothing to hold yet; its plan must read laneState |
| 7 | capacity-ux laneState (dropped) | No `laneState(lane, run, ctx)` outside lanestate.mjs (the guard forbids a `laneState(` call in the server and `laneSnap` in any dash file). Row 34 is built from that lane's records | nothing |
| 8 | 1cc89ccf: the PR track showed an older deliverable | Rows 1 (never "merged" or "PR #414" without RUN-1), 9, 23 (the `before` fact names RUN-1) | nothing |
| 9 | 9b01cc92: a reused deliverable kept its old PR | Row 23 (a `done` after the merged PR #75: "awaits its merge", before: "landed as PR #75"). Probe D1 reads the same with no hold. The row's own PR: tests/deliverables.test.mjs | nothing |
| 10 | 7bf8e130 + 3100c8f7 (LANE-TRUTH): parked, shipped, awaiting approval and to land at once | Rows 7a, 7b, 8, 10 | nothing |
| 11 | 2a8c2b28: an older shipped run archived a lane whose newest run was not reviewed | Rows 9 and 6a (no archive act before a review), check 4 on every row (line 476). Probe C1 (S1 landed, S2 stopped with no commit, not reviewed): Stopped, no act, the tick does not archive | no row for the no-commit form; it reads right today |
| 12 | 404ed913: a DONE run with no commit recorded a deliverable, the lane archived as shipped | The writer: tests/lane-truth.test.mjs:255 (no deliverable is recorded) | **No row has a DONE run with no commit** (47c is a stopped one, 50b and 54 are kills). Probe A1: "Finished: S1 done (RUN-1), no commit - you move it next", archive act, the tick does not archive: right. Live: ask-options, inbox-pictures. One pin row, in S6. |
| 13 | 3e4d9505: git ancestry said merged after a revert | Row 18 | nothing |
| 14 | b545ad9b, e6d37ffe: another home's lanes | Rows 3, 37a, 37b, 43; the test at line 783 (the copies by this home's lane name) | nothing |
| 15 | 0e0452fe: a stopped run hid a later landing on the roadmap | The lane's side: rows 6a, 6b, 47a to 47e | **The roadmap's own rule is outside the function** (section 1, row 7): no row of this table holds it |
| 16 | 77cfa5cb: branches on main shipped an item with a stage left | The lane's side: rows 2, 48c and the tests of 35 and 42 | the same as 15 |
| 17 | ceb01520: merges of main counted as the run's commits | The scan (a source's writer, PLAN 3.2): its own tests, not read here. The table's `own` counts are written by hand; the two real-repo tests (lines 830, 839) were not read for a merge of main | not a lane-state rule; not checked here |
| 18 | dc492447: a lost lane fell into Old | Rows 13b (silent, not swept yet), 26c and 27 (a lost with a pause or a why) | **No row has a run the sweep recorded lost** with no pause and no why. Probes B1 and B2 (lost 20 min and 30 h ago): "RUN-1 lost: heartbeat 201 s old; nothing queued: the controller decides", Stopped both times: right. One pin row, in S6. |
| 19 | 456988d9: no GitHub answer read as merged | Row 12b | nothing for the page. For the readers of a state dir, see section 3 |
| 20 | 6caae0fa: "stopped at 0 of n" | Row 22 and the test at line 420 | nothing |

Entries 8 to 20 are the 13 list entries (15 commits). Held whole: 1, 2, 4 to 10, 13, 14, 19, 20. No row, and right today by the probe: 12, 18, and one form of 11. A part outside the function: 3 (a branch row's words), 15 and 16 (the roadmap's own rule), 17 (the scan, not checked). None reads wrong on a lane line.

## 3. The live Lanes page against STATUS.md (Do 3)

Ran: `GET http://127.0.0.1:8737/api/lanes?project=norn` at 05:29:30Z and at 05:35:04Z, saved under %TEMP%; a copy of STATUS.md (written 05:33Z); `c3-live.mjs` over them. STATUS.md prints the line (reason and who), no state id and no group, so "same state" is judged by the line.

At 05:35:04Z against STATUS.md of 05:33Z: 33 open lanes of home b on both. **31 read the same line. 2 differ.**
- Same (state, group): running - subfeed, norn-relocate; running in Needs you - lane-state; blocked, Waiting - runs-look; idle, Waiting - wt-cleanup; parked - rate-override, speed-inbox; finished in Needs you - context-breakdown; finished, Done today - bg-wait, slop-k21, ci-fix, usage-onereading, ask-options, cli-faults, tick-speed, dash-speed, land-waits-for-checks, merge-only-branch; finished, Old - stage-model, norn-version, ci-shards, code-heat, held-reply, run-own-commits, b86-gaps, lost-false, ci-junit-tests, inbox-pictures, repeat-detect, ask-keys, stuck-rule.
- Different: usage-context and doc-findings-view. Page: "Finished: resolve landed as PR #501 (RUN-b-1776) - Norn archives it by itself". STATUS.md: "RUN-b-1776 done (resolve): PR #501: state not read from GitHub yet - Norn resumes it by itself". The same for PR #502. This part is time: the tick latched the two `merged` records at 05:34:20Z and 05:34:18Z, after STATUS.md was written.

At 05:29:30Z against the same STATUS.md, no record of the two lanes having changed in between (their last events were the `pr` events of 05:05Z):

| lane | the page, 05:29:30Z | STATUS.md, 05:33Z |
|---|---|---|
| usage-context | waits-you, Needs you: "Waits for you: approve PR #501 (RUN-b-1776, resolve) - you move it next" | "RUN-b-1776 done (resolve): PR #501: state not read from GitHub yet - Norn resumes it by itself" |
| doc-findings-view | waits-you, Needs you: "Waits for you: approve PR #502 (RUN-b-1775, resolve) - you move it next" | "RUN-b-1775 done (resolve): PR #502: state not read from GitHub yet - Norn resumes it by itself" |

(norn-relocate also differed then, by time only: the page had RUN-b-1781 queued since 05:28:58Z, STATUS.md has RUN-b-1782 running.)

**This difference is not time. It is the input.** Another state (waits-you against landing), another reason, another who (you against Norn).
- Read: only the dashboard hands GitHub's answer to the function (engine/dash/server.mjs:707). `laneWorld` sets `dlv_rows: null` (lanestate.mjs:669), and its seven callers pass none: status.mjs:337 (STATUS.md), digest.mjs:223, lifecycle.mjs:92 (the tick's archive), tick.mjs:314 (claims), mcp.mjs:106 (the controller's to-do), plan.mjs:453 (`norn plan`), engine/bin/cmd/lanes.mjs:303.
- Read: with the rows not read, the delivery fact is "PR #n: state not read from GitHub yet" and asks nothing, so the lane is `landing` and who is Norn (lanestate.mjs:209-211). The words are honest. The who is not: "Norn resumes it by itself" is said of a pull request that may wait for the owner.
- Ran (c3-probe.mjs E1, E2): one fixture lane, a DONE run with PR #12 open and auto-merge off. With the PR rows: "Waits for you: approve PR #12 (RUN-1, S1) - you move it next", Needs you. With `dlv_rows: null`: "RUN-1 done (S1): PR #12: state not read from GitHub yet - Norn resumes it by itself", To land.
- Read: the state dir does hold GitHub's answer. `deliverables-pr.json` has one entry per PR with its own time: `{ at, state, merged_at, merge_commit, review, closed_at }`. laneWorld's comment (lanestate.mjs:646-648) says no file holds the PR rows.
- Read: check 5 of the test does not compare STATUS.md with the row. tests/lane-state.test.mjs:607-610 compares STATUS.md's line with `laneState` over `laneWorld(fx.state)`, the state dir's own world, and the comment at 595 says so ("What only memory holds ... the two say 'not read' there"). So check 5 passes on rows 7a, 7b, 12a while STATUS.md says another line than the row. And no row of the table expects "Waits for you: approve PR #n" at all (0 matches in the file), the state these two lanes had.

This is cause 6 of PLAN section 0 again, in its mild form: the same function gets different inputs from each caller. It no longer gives a wrong positive state, it gives "not read" with a who that does not follow from it. PLAN section 4 check 5 and S5's Done ask for the same state id and reason on STATUS.md and the digest. That is not met. Section 6 is the stage.

Three more things the live rows showed:
1. **The page's GitHub fact is stamped newer than the answer it holds.** PR #501 merged at 05:24:09Z (ran: `gh pr view 501`). At 05:29:30Z the page still said "Waits for you: approve PR #501", with the fact's time 05:29:05Z and source github. That time is when the deliverables child answered the dashboard (server.mjs:707, `dl.at`); the answer it carried was older, GitHub had merged the PR five minutes before. The row was wrong for 10 minutes, until the tick's record of 05:34:20Z, and its `as_of` could not show it. In S6.
2. **lane-state sits in Needs you by a question that is the controller's.** Its row is "RUN-b-1780 running stage C3", group Needs you, and its `ask` fact reads "the lane asks the controller Q-b-122". The group is lifted because the Inbox names the lane (PLAN 2.1); the fact says the question is not the owner's. The function follows the plan; the Inbox's rule for what "needs you" is outside it (reader 19 of PLAN 1.2). For the controller.
3. S5's left item 1 (five callers build the world with no lane policy) is not live here: this project sets neither `idle_lanes` nor `done_lanes` (ran: its project.json). It stays a fault for a project that sets them. In S6.

Still standing from CHECK-C2 section 4, seen on both surfaces today: wt-cleanup "Idle: REMOVE done (RUN-b-1435), no commit; RUN-b-1343 (REMOVE) is not closed: not checked against git yet (git could not tell)"; stuck-rule "Finished: dropped - ... - you move it next"; inbox-pictures and ask-options "Finished: ... no commit - you move it next".

## 4. The audit of Sappers' stopped lanes (Do 4; CHECK-C2 section 3 item 9)

**Left for home a.** Ran: `norn project list` on this machine names two projects, solve-shack and norn. There is no Sappers project here, and no Sappers record was read or guessed.

The exact read it needs, on the machine that holds Sappers (read-only: no tick, nothing written):
1. `norn project list`, to get Sappers' state dir. The Norn checkout must be main with PR #500 (S5).
2. `node c3-stops.mjs <the Norn repo> <Sappers' state dir>` (the script is in this folder, 18 lines; this folder is not committed, so it goes by mail or is copied). It prints every lane of that home whose subject run was stopped from outside (a `kill`, or a `lost` with a why and no cause): the state, the group, who, the line, the stop's event, time, by and intent, the facts and the acts.
3. Judge each printed lane against rows 50 to 55 of tests/lane-state.test.mjs. RUN-1062 (bots) and RUN-1064 (botnav) must be among them. They were stopped before S4b, so their records hold no intent: each must read "RUN-n stopped by the controller: why (no intent recorded); ..." and never a guessed "paused until RUN-1066 (audit) ends". Rows 55a and 55b show what they would read had the stop carried its intent; they were built from the owner's mail, not from the records.
4. For a lane that reads "not checked against git yet", name the scan's time against the stop's time (the script's last line prints the scan's). For a lane that reads "uncommitted files", the names and the scan time must be in the line.
5. Beside it: `GET /api/lanes?project=<Sappers>` and that project's STATUS.md `## Lanes`, compared with `c3-live.mjs` as in section 3.

Ran here on the norn project, to show the read works: 3 of 176 lanes of this home. ci-fix2 and lane-truth are archived, their stops (18 and 21 November) hold no intent. ci-fix2's is a `lost` with a why and no cause, written by the sweep before it recorded a cause, so it reads as Norn's own stop: S5's note 6, found live once. runs-look is live: "RUN-b-1767 stopped by the controller: blocked on lane lane-state - ...; not checked against git yet (git could not tell) - the controller moves it next", Waiting, intent `{ kind: blocked, lane: lane-state }`. That is row 52a's form for a lane. It will read so until lane-state has no live run.

## 5. The open owner questions (Do 5)

None is answered here.

PLAN section 8, questions 1 to 4: **none is open.** The owner answered all four on 3 December (ran: the two records). DEC-b-224: none of a, b, c; "parked" is not used for work Norn holds; planned work reads "Awaiting queue assignment by the controller"; every pause or park names who, how long, why and what follows. DEC-b-225: an idle lane sits in Waiting (2b); the stage before is one muted named line (3a); the tick's acts read the function (4a).

Open, each decided by a stage and not seen by the owner:
1. **S4b, words only.** Norn says the condition a stopped run waits for and says when the records show it came about. It resumes nothing by itself. Should it queue the run again when the condition is met?
2. **S4b, scenario 27.** A run Norn stopped because its lane's claim was taken over reads Waiting, "blocked on lane x", who the controller. It read Stopped, failed. Waiting or Stopped?
3. **S4b, discarded does not drop commits.** A stop with the intent "discarded by DEC-n" and commits off main still reads "2 commits not on main: no pull request, no run - open a pull request, or drop them" (row 50c). Should the intent count as the drop ruling?
4. **S5, a paused run the sweep recorded lost** (row 26c) reads "lost: heartbeat 201 s old" on its Runs row while its lane line reads "paused by the controller: why". Which words does the Runs row say?
5. **CHECK-C2 4.1, a done lane that made no commit no longer archives by itself.** Live today: inbox-pictures (Old) and ask-options (Done today) read "Finished: ... no commit - you move it next" until someone archives them. Before S3a the tick aged them out. Is that wanted back?
6. **S2b, two counts on a running row.** The row's progress line counts the brief's items the notes tick; the open row's checklist also counts "What was built" lines and items a mail adds. Which count is the one?
7. **From this check.** Should STATUS.md, the digest, `norn plan` and the controller's to-do read GitHub's stored PR answer, so they say what the page says (S6, my recommendation)? Or do they keep "state not read from GitHub yet", with a who that does not claim Norn moves it?
8. **From this check.** Should the Needs you group hold a lane whose only open question is the controller's (lane-state today)?

The lists the stages left for the controller, not repeated here: NOTES.md `## S2b` (lines 328-334), `## S4a`, `## S4b` (101-110), `## S5` (47-56); CHECK-C2.md section 4.

## 6. What is missing, ready for a brief

### S6 - every reader gets the PR's state; the closing rows (Opus 5.5 high, 75 min, one run)

- Needs: nothing but main. It changes no state's rule: a landing still needs the `merged` record, so the tick archives and releases nothing new (the tick's and the claims' rows of check 4 must stay as they are).
- Scope: engine/lib/lanestate.mjs (laneWorld), engine/lib/deliverables.mjs (the reader of deliverables-pr.json), engine/dash/server.mjs (worldOf's `dlv_rows`, line 707), engine/lib/status.mjs, engine/lib/mcp.mjs, engine/lib/plan.mjs, engine/lib/tick.mjs (claimFree's world), engine/bin/cmd/lanes.mjs (line 303), engine/lib/purpose.mjs (laneType's `now`), engine/dash/pages/lanes.mjs (laneKind), tests/lane-state.test.mjs, tests/helpers/lane-fixture.mjs, tests/lane-state-guard.test.mjs, tests/status.test.mjs, state/norn/notes/lane-state/**
- Build:
  1. One builder of the PR rows `{ number, state, auto, approved, at }` from the state dir's files (deliverables-pr.json, and the auto-merge file if `auto` comes from it). laneWorld and the dashboard's worldOf both call it. No second rule beside the one the deliverable rows use today. First task: read how the rows get `pr.state` and `pr.auto` (deliverables.mjs; not read by this check).
  2. Each row carries the time GitHub gave that answer (the file's `at` per PR). The delivery fact's `at` is that time, not the time the dashboard rebuilt its rows.
  3. A PR whose answer is missing or was never read keeps the words "state not read from GitHub yet", and its who is not Norn: the line says who moves it only when the answer is read.
  4. The five callers S5 named pass `lanePolicy(project.policy)`. On main they are status.mjs:337, engine/bin/cmd/lanes.mjs:303 (S5 names it as norn.mjs:1540), mcp.mjs:106, plan.mjs:453, tick.mjs:314.
  5. Delete the Lanes row's landing chip: `laneKind` (pages/lanes.mjs:47) and `now` in laneType (purpose.mjs:92-93) with every reader. The state line says a merge is queued or running.
- Red first (each row in tests/lane-state.test.mjs, run red on main before the change):
  - Row 57, new: a DONE run, PR #12 open, auto-merge off, not parked. The row the owner must see: Needs you · "Waits for you: approve PR #12 (RUN-1, S1)" · you. Never: "Norn resumes it", "not read". Check 1 is green today (probe E1); it is red through check 5 below.
  - Check 5, changed: STATUS.md's lane line and the digest's lane row are compared with the table's row (`st`), not with `laneWorld(fx.state)`'s own answer. The fixture writes its PR rows into the state dir as deliverables-pr.json holds them. Red today on 7a, 7b, 12a and 57. Row 12b (no GitHub answer) keeps "state not read from GitHub yet" on both.
  - What a state dir cannot hold stays named, never guessed: a running run's live evidence (row 13a) and the Inbox's needs. The stage lists these rows in the test, with the reason, and STATUS.md's line there must not name another who than the row's.
  - Row 58, new: a lane with no run for 5 h in a project whose policy sets `idle_lanes.hours` to 4: STATUS.md's line equals the row's ("Idle: no run for 5 h - start it, park it or archive it"). Red today by S5's note 1; not run here.
  - Guard: `lane_type?.now` and `laneKind` are dead names in engine/dash/pages/lanes.mjs; `now` is no key of laneType's answer. Red today.
- Pin rows (green today, by c3-probe.mjs; they hold instances 11, 12 and 18 of section 2): 59 a DONE run with no commit, read by the scan after its end: "Finished: S1 done (RUN-1), no commit", you, archive act, the tick does not archive. 60a and 60b a run the sweep recorded lost 20 min and 30 h ago: Stopped, "RUN-1 lost: heartbeat 201 s old; nothing queued: the controller decides", never Old. 61 S1 landed, S2 stopped with no commit, not reviewed: Stopped, no act.
- Tests: `norn tests run tests/lane-state.test.mjs tests/lane-state-guard.test.mjs tests/status.test.mjs`, then tests/dash-budgets.test.mjs. tests/lane-state.test.mjs already takes 129 s of a run's 180 s (S5's note 8): run the new rows by name first.
- Done: check 5 passes on every row with STATUS.md's and the digest's line equal to the Lanes row's, but the rows named as "a state dir cannot hold it"; `c3-live.mjs` over the live page and STATUS.md shows no lane with a pull request reading two ways; guard green; `norn slop check` 0 BLOCK.

### The Sappers audit (Fable 5.2 xhigh, 20 min, on home a; read-only)

Section 4, steps 1 to 5. Done: a section "Sappers" added to CHECK-C3.md (or a mail to the controller of home b) that lists each stopped lane with its line and the row of 50 to 55 it matches, or the fault.

### After both

A C3 round 2 of 15 minutes: `c3-live.mjs` again, the Sappers section read, then RM-a-87 can be marked shipped. Not needed for that: section 1's rows 2 to 9 and the words "nothing carries it". They are outside PLAN 3.1 and are the controller's to place.

## Not checked

- The 597 deliverable lines of check 1 that name no lane together with a landing word.
- The lines marked "judged from the line" and "read, not run": section 1's rows 1 and 5 were not run on a fixture.
- Whether the dashboard process runs main's newest code. Its rows carry S5's fields (`card.state`, `card.line`), and the main checkout was at 7f3b93a9.
- Whether PR #501 and PR #502 were merged by auto-merge or by hand. GitHub shows no auto-merge request on a merged PR.
- The scan's tests for ceb01520 (closure-scan.test.mjs) and how the deliverable rows derive `pr.state` and `pr.auto`.
- No test was run: the brief asks for none. The probes import lanestate.mjs and the test's fixture from the worktree and write only mkTmp folders, which they remove.
