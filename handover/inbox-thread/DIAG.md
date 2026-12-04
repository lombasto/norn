# inbox-thread D1: diagnosis of the inbox thread faults of 2026-12-02 (sappers / norn)

Base: main 0775b3bb. Red tests: commit b7b50357 on norn/a/inbox-thread (6 files, 9 tests, all seen red: MEASURED).
Sources: the records (`norn rec show ... --full`), sappers runs.jsonl, norn mail.jsonl, and the Sappers controller transcript
(~/.claude/projects/~-dev/7a5ca181-....jsonl: owner chat lines with queue timestamps).

## Timeline of Q-76 (MEASURED: records + transcript, UTC)
- 20:06:52 owner `say` #698 "should be metals, gems ... more than just 3-4 types". RUN-606 (check-in) was running since 20:06:19.
- 20:07:55 controller `reply` #700: text only, PROMISES "this question comes back to you with the new list". No options.
- 20:11:55 owner in chat: "i'm waiting for the reply to q-76, where is it?"; 20:12:09 controller: "a refresh should show it".
- 20:14:20 owner: "q-76... still waiting on the controller reply?"
- 20:14:57 controller `reply` #727 with options (four / five / own). 20:15:07 owner (typed before it): "it responded and said it'd
  give me updated choices but i don't see anything reflecting that, still the same choices".
- 20:15:29 #728 revises again (eight / ten / twelve / own) and says "reload the page if it still shows iron / malachite".
- 20:18:09 owner `say` #734. 20:18:22 the gate starts check-in RUN-609. 20:19:10 BOTH reply: #735 by checkin RUN-609 (new options
  twelve / fourteen / sixteen) and #736 by the controller (a proposed ruling). Two answerers, different content, same second.

## The nine points

| # | Verdict | Cause (file:line) | Red test |
|---|---------|-------------------|----------|
| 1 | NOT a page fault: the controller's use | The live path works (MEASURED on the fixture: the `rec` stream event 1012 ms after a reply, `keysOf` -> `records` -> `refetchFor('inbox').page = true`, /api/inbox carries the new options, the page draws them; probe not kept). Reply #700 promised a revision instead of carrying it; the owner's three complaints fall between 20:07:55 and 20:14:57, when no revision existed. The proper use: revise in the same reply (`rec reply --option ...`), as CHECKIN.md:67-69 already tells the check-in. "waiting": 0 after #700 is right by rule (qthread.mjs:18-21: a reply ends the wait). Phone: the same page code (ui.mjs PAGE_KEYS, shell.mjs:105-115); not replayed in a browser (no page tests here). | none (not a fault) |
| 2 | FAULT | `reply` is open-only (records.mjs:44); `rec add decision --answers --owner-words` answers AND applies in one batch (records.mjs:1205-1225 closeQ) with no place for a reply; the Inbox then drops the question from Questions (inbox.mjs:15 default view, :92 open only), so the owner's thread vanishes with no answer. | q-close-reply (2 tests) |
| 3 | FAULT | No "seen" act exists (records.mjs:31-45 has none); the reply line always names a check-in (server.mjs:537 answererOf -> `by: 'checkin'`, MEASURED in the probe; home.mjs:318-331). The gate wakes a check-in for every waiting message (gate.mjs:80) and CHECKIN.md:67-69 tells it to reply, while the hand-run controller replies from its own 45 s poll: two answerers, no claim (#735 / #736). Where the controller runs = usage-context PLAN R1 owner question 1 (not repeated). | q-seen (2 tests) |
| 4 | FAULT (feed) + use error (the watcher) | `rec show` tells them apart (`say` = a message, `answer` = a pick); the watch script's `(say|answer) by` count was the use error. But the controller's own feed hides it: controllerTodo (mcp.mjs:95) words every open Q "open question", so `norn_inbox` / the boot digest never say "the owner wrote". Today's correct feeds: STATUS.md's "owner wrote" line (status.mjs:212 + qthread.mjs:38-43) and /api/inbox `waiting`. | controller-todo-thread |
| 5 | NOT a fault: the controller's use | A ruling outside the options is first-class already: `--propose "|ruling"` (empty key; norn.mjs:238, records.mjs:626), and its tap answers with no choice (records.mjs:633). A new key must not be added: a key names an option (answer.choice feeds briefs and lane lines). The refusal does not name the empty key: folded into 6. | cli-error-last (assert 2) |
| 6 | FAULT | Every CLI catch prints `error:` then `usage:` (rec: norn.mjs:1753-1756; mail: :3434; 63 such lines in norn.mjs, MEASURED by grep). Reproduced live in this run: `norn mail ack` printed only the usage on its last line. | cli-error-last (2 tests) |
| 7 | Refusal MEANT; FAULT in the path | Runs may not create questions (records.mjs:32: controller, checkin, launcher); the one path is: the run's NOTES ask -> the launcher posts each as ONE question at run end (runasks.mjs:1-7, :57-60). That path carries no owner-only mark (runasks.mjs:59, laneout.mjs:83 ASK_RE has no "owner-only"), so Q-81 came "by launcher" without owner_only and a check-in may rule it (DIR-47). | asks-owner-only |
| 8 | FAULT | sendMail sets from = roleAddr(by) and to = qualify(typed) with no check (mail.mjs:44-47): role:controller@a -> role:controller@a. MAIL-a-542 came back on the sender's own `mail check` (deliver by controller 19:52:48Z); 523 / 524 were taken by a check-in 22 min later (MEASURED, norn mail.jsonl). | mail-self |
| 9 | see below | | |

## 9. Yesterday's fixes (12-01 UTC) and whether today's faults pass through them
- inbox-live S1 06c9eed3 (a send shows it was taken): held - every owner say today was recorded.
- inbox-live S2 7d509669 (who answers, a clock): fault 3 passes through it - the line can only name a check-in; it never says "seen".
- inbox-live S3 d82e6ea4 / da44f578 (option cards, one Choose; a revised list drops the selection): held for fault 1.
- inbox-live S4 fd09d2fa (a page across a restart) and a6610269 (recordAsync rename retry): held (probe green).
- answer-pending S1 e98172ae / 02a72b2a, S2 8e1bd72e / 769733f6 (qShown; controllerTodo through it): fault 4 passes through it -
  controllerTodo got the cross-home "waiting" but not the thread's waiting message. Two meanings of "waiting" now (qShown =
  answered here, waiting for its home; /api/inbox = owner messages without a reply): name them apart in stage S4.
- 72316264 (controllerTodo / to_act): fault 4 passes through.
- asks 60fdb5a5, 3f100655, dd397a50, qsource 3f15a2cc / cd7e7556 (run-end asks carry their alternatives): fault 7 passes through -
  the asks are posted, but none owner-only.
- ask-options S2 e2c9db8b (no options says so): unrelated, held.
- d371ff22 (livestate memo): no sign of staleness (the controller's curl and the probe both read fresh).

## Staged fix plan (one implementer run each, ~25-60 requests; GUESS from peer stages)
Order: S1, S2, S3, S4, S5, S6 independent of each other except as named; S7 after S2 + S3; S8 last.

- **S1 CLI errors last** (~25 req). Scope: engine/bin/norn.mjs (one `fail(err, msg, usage)` helper: usage first, the error last;
  a semantic refusal (RecordError other than a bad flag) prints no usage), engine/lib/records.mjs:626 (name the empty key).
  Tests: tests/cli-error-last.test.mjs green; covering: tests/inbox-replies.test.mjs, tests/mail.test.mjs. Shares norn.mjs with
  usage-context S6 (norn boot). Waits on: none.
- **S2 close with a comment** (~40 req). Scope: records.mjs (reply from open|answered|applied; options / propose / recommend only
  on open), norn.mjs + mcp.mjs (`--reply T` / `reply` on `rec add decision` and `norn_decision_add`: the reply goes in the batch
  before the answer), qthread.mjs, engine/prompts/CONTROLLER.md + CHECKIN.md lines. Tests: tests/q-close-reply.test.mjs green;
  covering inbox-replies, records tests. Waits on: none. Shares mcp.mjs with usage-context S6.
- **S3 seen and one answerer** (~55 req). Scope: records.mjs (`seen` {seq} by controller | checkin; a reply by another writer
  while a fresh seen of someone else stands = exit 5, like a held lane, lease policy.inbox.seen_min, default 10), qthread.mjs
  (threadOf carries seen), gate.mjs:80 (a message seen fresh by the controller is no wake), server.mjs:537 + home.mjs:318-331
  (the line says "seen by the controller HH:MM" / "the controller is not connected" from the seen mark, never a guessed check-in),
  norn.mjs (`norn rec seen Q-n`), CHECKIN.md:67 (mark seen first). Tests: tests/q-seen.test.mjs green; covering inbox-live
  (node tests), gate tests. Shares server.mjs / home.mjs with header-agents. Waits on: none; usage-context R1 Q1 changes who marks.
- **S4 the controller's feed** (~25 req). Scope: mcp.mjs controllerTodo ("owner wrote: reply in the thread"), norn_inbox text,
  `norn rec list` marks it. Tests: tests/controller-todo-thread.test.mjs green; covering tests/mcp.test.mjs. Shares mcp.mjs with
  usage-context S6 (land before or after, not beside).
- **S5 owner-only asks from runs** (~30 req). Scope: laneout.mjs (ASK_RE: "Owner-only questions"; the ask carries owner_only),
  runasks.mjs:57-60, engine/prompts docs for workers / planners. Tests: tests/asks-owner-only.test.mjs green; covering
  tests/runasks*.test.mjs, laneout tests. Shares laneout.mjs / runasks.mjs with ask-options. Waits on: none.
- **S6 no self-mail** (~20 req). Scope: mail.mjs sendMail (to == from -> refused, naming role:checkin and a directive).
  Tests: tests/mail-self.test.mjs green; covering tests/mail.test.mjs, mail-homes. Waits on: none.
- **S7 the Inbox keeps a closed thread until seen** (~45 req). Scope: server.mjs inbox() (a question closed after the owner's last
  say, whose thread has a closing reply the owner has not seen, stays a `question` item marked resolved), inbox.mjs (the card says
  resolved + the reply; "Got it" = an owner `seen`), index.html act. Tests: a new node render test + /api/inbox test (red first).
  Waits on: S2 (the closing reply), S3 (the `seen` event). Shares server.mjs with header-agents.
- **S8 the controller's page** (~15 req). Scope: engine/prompts/CONTROLLER.md: the page in NOTES-D1 brought up to S1-S7.
  Waits on: S1-S7.
Kill criterion: after S3 + S7, a thread message in the sappers records that gets two replies from two writers, or an owner chat
line "waiting for the reply" while the records hold one = the design is wrong; stop and re-plan.
