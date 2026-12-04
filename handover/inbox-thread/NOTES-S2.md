# NOTES inbox-thread S2 (implementer, "close with a comment") - RUN-a-2676

Commits on norn/a/inbox-thread: 5273c992 fix(records) (records.mjs, norn.mjs, mcp.mjs, tests/mcp.test.mjs), cf281529 docs(prompts)
(CONTROLLER.md, CHECKIN.md). Not pushed (the merge step opens the PR).

## Checklist
1. done - tests/q-close-reply.test.mjs seen red first (both tests: "Q-1 is applied; reply needs open", "unknown flag --reply"), green
   after the fix (`norn tests run tests/q-close-reply.test.mjs`: 0 red).
2. done - a reply is taken on an open, answered or applied Q: records.mjs KINDS.question.reply from ['open','answered','applied'];
   on a non-open Q options / recommend / propose are refused (exit 2, "a reply on it is a closing note, text only - ... need an open
   question (the owner reopens it)"); test 1 of q-close-reply covers applied + the refused revision.
3. done - `rec add decision --reply T` (norn.mjs usage, FLAGS, data) and `norn_decision_add { reply }` (mcp.mjs schema; decisionAdd
   already passes fields through): the batch strips `reply` from the DEC data and pushes a question `reply` event right after the
   DEC create, before closeQ's answer + apply - one lock, one write. Thread reads say, reply, answer (q-close-reply test 2).
   New covering test in tests/mcp.test.mjs ("inbox-thread S2: norn_decision_add carries the reply ..."): history create, reply,
   answer, apply; DEC data holds no reply; reply without answers refused (/--reply needs --answers/). Green.
4. done - CONTROLLER.md: the closing note on an answered / applied Q (text only) + `reply` / `--reply T` on the closing decision;
   CHECKIN.md: an answered Q whose owner words have no reply after them gets a closing `rec reply --text` with the apply.
5. not done (not verified) - the covering tests/inbox-replies.test.mjs and tests/records*.test.mjs, and `norn tests run --changed`:
   the scope hook refused further test runs at 3.9 min (policy.tests.run_budget_min = 3; two runs of mcp.test.mjs at ~105 s each
   took it). Static check instead: no test pins the open-only reply (grep "needs open", reply throws in tests/); inbox-replies:63
   (propose.key on an open Q) and cli-error-last:20 (propose on an open Q) are unaffected. CI runs them on the PR.
6. done - committed on the lane branch (2 commits above).

## Decisions (rule 9, the DIAG left them open)
- The decision carries the reply as input `data.reply`, written as its OWN question `reply` event (not kept on the DEC): the thread
  is the one place a reply lives; storing it on the DEC too would duplicate it. Rejected: a mixed batch [reply, DEC create] (a
  batch holds one kind; the DEC create must come first so the batch can name it) and two record() calls (not one act).
- `--reply` needs `--answers` (refused otherwise, before every other guard). With `--answers` on a Q that this act does not close
  (already answered / applied, or open without owner words) the reply is still written there - a reply is valid on all three
  states; on a superseded / withdrawn Q the whole act is refused (all-or-nothing).
- The reply is written as the DEC's writer (`caller`): an owner-written DEC with --reply is refused by the reply's role check
  (replies are controller / check-in) - the MCP tool is CK-only anyway.
- qthread.mjs: no change needed. unanswered / rulingOf already gate on state open, threadOf / threadLines list a reply after the
  answer as-is; the Inbox keeping a closed thread is S7.
- The "carry the revision in the same reply, never promise one" use line (point 1) is not S2's: left for S8.

## Load red
- tests/mcp.test.mjs "setup walk over MCP ..." (mcp.test.mjs:371, s1 undefined after 43.8 s) red once, green on the rerun:
  a load red (docs/TESTING.md T4), unrelated to this change (adopt / setup tools).

## Files outside the lane's own stage
- engine/bin/norn.mjs (lanes norn-relocate, lane-words, usage-priced) and engine/lib/mcp.mjs (chat-reads): only the `rec add
  decision` / `rec reply` usage lines, the add-decision FLAGS entry and data builder (norn.mjs:120,125,146,225) and the
  norn_decision_add schema line (mcp.mjs:128). lane-words changes norn.mjs:48 and :799 only; the others had no diff on these
  files (branch and worktree checked). No overlap.

## DONE
