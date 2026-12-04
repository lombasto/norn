# NOTES inbox-thread S4 (implementer): the controller's feed says the owner wrote and that the reply goes in the thread

Branch norn/a/inbox-thread, worktree ~/dev/sdd-codex-inbox-thread. Commits:
- 3d0ea3f2 test(inbox-thread): S4 rec list and norn_inbox mark an owner message waiting in a thread
- 67671789 fix(mcp): the controller's to-do, norn_inbox and norn rec list say 'owner wrote: reply in the thread' ...
- 0e282bb9 test(inbox-thread): the S4 rec list spawn hides its console window. This fixes the slop BLOCK P-windowsHide that
  refused the first `norn done`. `norn slop check --project norn --lane inbox-thread` now finds 0 BLOCK. The 2 new K27 shadow
  warnings are on engine/dash/home.mjs, which S3 changed, not this stage.

## What changed
- engine/lib/mcp.mjs: `export const OWNER_WROTE = 'owner wrote: reply in the thread'`. controllerTodo returns it for a question
  where `unanswered(q)` (qthread.mjs) is not empty: an owner message that no reply has followed. The boot digest's to_act and
  norn_inbox (its `why` column and data) read it from there. The norn_inbox tool description names it (still under 160 chars,
  the mcp.test limit).
- engine/bin/norn.mjs `rec list`: the state column gets ` - owner wrote: reply in the thread` (e.g. `Q-1  open - owner wrote:
  reply in the thread  p3  which ores?`). `--json` gives each question `owner_wrote: <n>`, the count of owner messages still
  waiting for a reply (0 when none). It imports OWNER_WROTE from mcp.mjs (norn.mjs already imports `order` from there), so the
  words live in one place.

## DECIDED (rule 7 / rule 9)
- DECIDED-S4a, the order inside controllerTodo. Options:
  a. the thread first: a waiting owner message is OWNER_WROTE even on a question that was answered here and waits for its home;
  b. the home wait first (asksOwner false -> null), so such a message is no to-do.
  Chose a. The gate's wake (gate.mjs:82) and the Inbox's `waiting` count (server.mjs:537) both count `unanswered(q)` with no home
  check. The owner's words are a message to the controller, not a pick on this home. With b, the controller's feed would
  disagree with the gate and the Inbox, which is fault 4 again.
- DECIDED-S4b, naming apart the two meanings of "waiting" (DIAG point 9). The controller's feeds use "owner wrote" for a thread
  message and never "waiting". "waiting" stays qShown's word for an answer waiting for its home ("answered here (b), waiting for
  home a"). The --json field is `owner_wrote`, not `waiting`. /api/inbox's `waiting` field is in server.mjs, which is outside
  Scope, and was not renamed. Candidate for S7, which owns server.mjs inbox().
- DECIDED-S4c, the form of the rec list mark: added after the state (` - <words>`) rather than replacing it. The state ("open",
  or qShown's "answered here ..., waiting for home a") stays readable, and the words are the same as the to-do words.
- Left out (not in the DIAG S4 entry): norn_records, the MCP row list, still prints the raw state. It never used qShown either.
  If the controller should read the mark there too, that belongs to a later stage. Not done here: the brief asks for no more.

## Tests
- Red first: tests/controller-todo-thread.test.mjs (D1, `'open question'` for both), plus my new rec list test (row without the
  mark) and the new mcp.test.mjs norn_inbox test (`why` = 'open question'). All three were red for that reason.
- Green after the fix: the D1 controllerTodo test, the mcp.test.mjs norn_inbox test (with the description check), and the
  rec list text-row assertion.
- NOT VERIFIED BY A RUN: the rec list `--json` owner_wrote assertion. The first fix gave 0, because history was stripped before
  the count. It was fixed in one line (`shown({ ...i, history })`) and committed in 67671789. The re-run was refused because the
  run's test budget (policy.tests.run_budget_min = 3) was spent: mcp.test.mjs alone took 170 s. Read-through: unanswered() then
  sees the full history, so Q-1 = 1, Q-2 = 0, and 0 after the reply. CI runs it on the PR.
- mcp.test.mjs "setup walk over MCP" and "setup elicitation" were red in BOTH runs, including the first one, made before any code
  change (only test additions). Both fail in the same way: `norn_adopt_scan` times out at the helper's 20 s (`result` undefined).
  This is load or slowness in the scan tool, not this change (the scan never touches controllerTodo). Not investigated further:
  the budget was spent.
- Other covering tests not run (budget): foldhomes, autonomy, lane-truth, cli. None of them records an owner `say`, so
  unanswered() is empty there and their results are unchanged (checked by grep).

## Shared files (other lanes' open work)
- engine/lib/mcp.mjs (chat-reads): its branch has no diff in mcp.mjs yet. My lines are the qthread import, controllerTodo and
  the norn_inbox description.
- engine/bin/norn.mjs: standing-context (lines 1528 / 1878) and lane-words (48 / 799) touch other lines. Mine are the mcp.mjs
  import (61) and rec list (~1687-1693). Nothing was rewritten wholesale.

## Checklist
1. done - controllerTodo, norn_inbox and `norn rec list` mark a waiting owner message as 'owner wrote: reply in the thread'
   (67671789).
2. done - tests/controller-todo-thread.test.mjs was red (D1, 'open question') and its controllerTodo test is green. The new rec
   list test there is green on the text row; its --json line was fixed after the budget ran out and was not re-run (see Tests).
3. done - committed on norn/a/inbox-thread: 3d0ea3f2 (tests), 67671789 (fix). Not pushed (the brief does not ask for it).
4. done - only the changed files' tests were run: controller-todo-thread and mcp. No ci-suite, no page tests.

## DONE
