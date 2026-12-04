# NOTES inbox-thread D1 (planner, diagnosis) - RUN-a-2634

The diagnosis, the nine points and the staged plan are in DIAG.md (same folder). Red tests: commit b7b50357 on norn/a/inbox-thread.

## Checklist
1. done - every point reproduced on an empty META_ROOT or read from the records: 2, 3, 4, 6, 7, 8 by the red tests (fixture-free
   record / CLI tests); 1 by a dashboard-fixture probe with a real /api/stream client (MEASURED: rec event 1012 ms after the
   reply, Inbox refetch, new options drawn; not kept, browser not used); 3 and 8 also from the records (Q-76 #735 / #736;
   MAIL-a-523 / 524 / 542); 6 also live in this run (`norn mail ack` tail = usage). Causes with file:line in DIAG.md;
   1 and 5 = the controller's use, the proper use named.
2. done - 9 tests in 6 files, each seen red for the fault's own reason (norn tests run: 6 files, 6 red): cli-error-last (last line
   = usage), q-close-reply ("reply needs open", "unknown flag --reply"), q-seen ("unknown event question seen"),
   controller-todo-thread ('open question' both), asks-owner-only (0 asks from "Owner-only questions"), mail-self (no exception).
3. done - DIAG.md "Staged fix plan": S1-S8, Scope, tests, waits, shared files (usage-context S6: norn.mjs, mcp.mjs; header-agents:
   server.mjs, home.mjs, index.html; ask-options: laneout.mjs, runasks.mjs, qsource.mjs).
4. done - "The controller's one page" below.
5. done - no new owner question: every choice follows from the owner's stated bar or an engine / industry standard (DECIDED below);
   the one owner matter, where the controller runs, is usage-context PLAN R1 owner question 1 and is not repeated.

## DECIDED (rule 7 / rule 9)
- DECIDED-2 (fault 2): "close with a comment". Options: a. a text-only reply allowed on answered / applied questions AND
  `--reply` on the closing decision (one act); b. only the one act; c. keep open-only and order the controller's acts (today's
  workaround). Chose a: issue trackers allow both a comment on a closed issue and "close with comment" (GitHub, Jira); b leaves a
  check-in's apply of a dashboard answer with no reply; c is a use rule that already failed once (Q-74). Options / proposals
  stay open-only (a revision on a closed question means reopen).
- DECIDED-3 (fault 3): a `seen` mark + first writer wins on the thread, with a lease (the lane hold's claim pattern, records.mjs
  C4: exit 5). Options: a. seen + lease; b. the check-in never answers threads (a thread then waits whenever no controller is up);
  c. the controller registers presence and the gate skips threads (ties to R1 Q1, a second mechanism). Chose a: it serves every
  answer to R1 Q1 and reuses the existing claim pattern; ticketing systems' "assign to me" and chat read receipts are the standard.
- DECIDED-7 (fault 7): the run's NOTES are the one path; a section "Owner-only questions" posts each ask as ONE owner_only question.
  Rejected: letting runs create questions (breaks the role table; floods the Inbox mid-run); the controller running scripts the
  runs write (today: it lost the owner-only mark, Q-81).
- DECIDED-8 (fault 8): refuse self-addressed mail and name role:checkin / a directive. A per-session address for a hand-run
  controller depends on R1 Q1 (not decided here).
- DECIDED-6 (fault 6): usage before the error, the error last; no usage on a semantic refusal (clig.dev: the important line last;
  git prints only the error for a refused act).

## The controller's one page (as the code is TODAY, 0775b3bb) - hand this to the hand-run controller now
1. What waits on you: `norn status --project P` - under each open Q, a line "owner wrote (N, via): ... -> reply in the thread".
   Or `curl -s "http://127.0.0.1:8737/api/inbox?project=P"`: items with `waiting > 0`. Never count "(say|answer) by" lines:
   `say` = a message to you, `answer` = a pick (already his ruling), `reply` = yours.
2. Re-read the thread just before you reply: `norn rec show Q-n --full --project P`. A check-in may have replied already (the
   gate starts one for every waiting message: Q-76 #735 and #736 came the same second). Reply only to what is still unanswered.
3. REPLY FIRST, and carry the change in the same reply - never promise one (Q-76 #700):
   `norn rec reply Q-n --text "T" --project P --as controller` + `--option "key|text|cost"` once per option (replaces the whole
   list) + `--recommend "key|why"`, or `--propose "key|ruling"` for one tap; a ruling that picks no single option: `--propose "|ruling"`.
4. THEN record. His words are a ruling: prefer `--propose` (he taps "Yes, rule it"). If you rule from his sentence:
   `norn rec add decision --lane L --question Q --choice C --why W --answers Q-n --owner-words "<verbatim>" --project P --as controller`
   - only AFTER your reply: it answers and applies the Q, and `rec reply` is refused on an applied Q (until fix S2).
   A pick he gave in chat: `norn rec answer Q-n --text "<verbatim>" --via chat --choice key`.
5. An error: read the FIRST stderr line (`2>&1 | head -1`); the last line is only the usage (until fix S1).
6. Mail: never `--to role:controller` from your own session - it comes back to you (MAIL-a-523/524/542). Work for Norn = a
   directive or a lane; a note for the check-in = `--to role:checkin`. Subject <= 120 characters.
7. An owner-only pick a spec run needs: runs cannot file questions and their NOTES asks are posted at run end WITHOUT owner-only
   (Q-81). File it yourself, one question each: `norn rec add question --lane L --title T --option "k|text|cost"... --recommend "k|why"
   --owner-only --project P --as controller`.
8. Nothing on the page tells him you saw his message (until fix S3): reply within minutes, or say in the thread when you will.

## Owner-only questions
None new (checklist 5). Faults 3 and 8 have a second half that waits on usage-context PLAN R1 owner question 1 (where the
controller runs); asking it again would duplicate it.

## Notes for the next run
- Context ran past 220k (the reads of server.mjs / index.html / records.mjs were the bulk); the plan stages are sized for that.
- The red tests pin these names an implementer may rename with the plan: event `seen` {seq}, flag `--reply` on `rec add decision`,
  the heading "Owner-only questions", controllerTodo words matching /owner wrote/.

## DONE
