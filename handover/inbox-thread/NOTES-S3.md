# NOTES inbox-thread S3 (implementer, "seen and one answerer") - RUN-a-2679

Commits on norn/a/inbox-thread: 75dfd726 fix(records) (records.mjs, qthread.mjs, gate.mjs, norn.mjs, tests/q-seen.test.mjs), 6ad295fb test (q-seen: one records import, the slop BLOCK LJ/no-duplicate-imports),
fc73c3b9 fix(inbox) (home.mjs, server.mjs, tests/inbox-live.test.mjs), c4e3b354 docs(prompts) (CHECKIN.md). Not pushed (the merge
step opens the PR).

## Checklist
(The brief has no `## Checklist`; these are its "Done" items.)
1. done - a seen mark exists: question event `seen` { seq, until } by controller | checkin (records.mjs KINDS.question.seen, from open);
   `norn rec seen Q-n [--seq N]` marks the newest waiting message (CLI test in q-seen: exit 0, mark.of = the say's seq).
2. done - a reply (or seen) by another writer while someone else's fresh seen stands is refused with exit 5 (HELD_EXIT), naming the
   holder and the times ("Q-1: the owner's message #3 was seen by the controller at HH:MMZ; it is theirs to answer until HH:MMZ -
   one answerer per message (exit 5) ..."); with no mark a check-in reply is taken (q-seen test 2, CLI test: exit 5, error last).
3. done - the page's line from the mark: "Seen by the controller HH:MM · it is answering · 0:42", "Seen by RUN-n (a check-in) HH:MM
   · it is answering · ...", "Seen by the controller HH:MM, no reply by HH:MM. Waiting for a check-in to start ...", or "Not seen
   yet: the controller is not connected. ..." (inbox-live node tests; /api/inbox carries reply.seen after a controller mark).
4. done - tests/q-seen.test.mjs seen red first (both D1 tests: "unknown event question \"seen\""; my 3 added tests red for the same
   reason), green after (`norn tests run tests/q-seen.test.mjs`: 5 tests, 0 red).
5. done - covering tests green: tests/inbox-live.test.mjs (node tests; browser ones skipped by policy), tests/gate.test.mjs,
   tests/inbox-replies.test.mjs, tests/q-close-reply.test.mjs (`norn tests run`: 0 red). NOT run: `norn tests run --changed` - the
   impact map maps records.mjs / gate.mjs to 326 files (the whole suite in effect; policy.tests light budget 3 min, DIR-24);
   CI runs them on the PR.
6. done - committed on the lane branch (4 commits above); `norn slop check` BLOCK (a duplicate import I added) fixed in 6ad295fb.

## Decisions (rule 9; the DIAG left these open)
- The lease is stored ON the mark (`until`, like a lane claim) rather than recomputed by each reader from the policy: the writer
  reads policy.inbox.seen_min once (the CLI: `project.policy.inbox.seen_min ?? SEEN_MIN`), and the records refusal, the gate and
  the page all agree with no policy read. A writer that gives no `until` (the D1 test, any caller without a project) gets the
  default lease SEEN_MIN = 10 min from the record core.
- "Another writer" = another ROLE (controller vs checkin), not another run: a hand-run controller writes with no run id from the CLI
  and might write with one elsewhere; check-ins are serialized by the gate. Same role re-marking = the lease is extended.
- The mark stands while its message waits (qthread.mjs seenOf: the newest mark naming one of the unanswered messages): any reply
  ends it - no separate release act. A newer owner message while the mark is fresh stays with the holder (first writer wins on the
  thread, NOTES-D1 DECIDED-3).
- First writer wins on the mark itself too: a seen by another role while a fresh mark stands is exit 5 (symmetric: a check-in that
  took the message first holds it against the controller for the lease). A seen on a message that already has a reply is refused
  (exit 2) naming the reply (#n by who, when) - a late second answerer learns at once that the message was answered.
- The gate: only the CONTROLLER's fresh mark removes the `thread:` wake (a check-in's mark is a running check-in's own); when the
  lease runs out with no reply the fact appears and a check-in is woken (q-seen test 3).
- The page: no grace period before "the controller is not connected" (the DIAG's wording, from the mark only). A running check-in
  without a mark is "running; it or the next one answers", never "is answering" (the guessed check-in, fault 3). answererOf drops
  `by` (it was always 'checkin') for `seen` (the mark, or null); the inbox-live tests that pinned `by: 'checkin'` and the guessed
  "is answering" were changed to the new contract (no assertion weakened: the same exact shapes, plus the new cases).
- The mark is no thread message: threadOf carries it (the D1 test, QUESTIONS.md "- controller (ts) saw the owner's message #n"),
  but /api/inbox sends `messagesOf(q)` (marks left out) and the mark reaches the page in `reply.seen`. This kept
  engine/dash/pages/inbox.mjs (outside Scope) unchanged: it would have drawn a mark as an owner message.

## Open / for later stages
- CONTROLLER.md and the controller's one page (NOTES-D1) do not yet tell the hand-run controller to run `norn rec seen Q-n` first
  (CONTROLLER.md is outside this Scope; S8 brings the page up to S1-S7). Until it does, the controller never marks, the line says
  "not connected", and its replies race check-ins as before - only a check-in's mark holds the thread.
- No MCP tool marks seen (mcp.mjs is outside Scope, lane chat-reads open): a controller chat on MCP would use the CLI.
- policy.inbox.seen_min is read but not listed in policy.mjs POLICY_DEFAULTS / SETTINGS (outside Scope): settable in project.json,
  not shown on the Settings page.
- S7 ("Got it" = an owner `seen`) needs records.mjs to widen `seen` to the owner on answered / applied Qs; S3 kept it to the DIAG's
  "by controller | checkin" on an open Q.
- A check-in that marks and then dies holds the thread against the controller until `until` (<= seen_min); another check-in is
  the same role and may still reply.

## Files shared with other lanes
- engine/bin/norn.mjs (lanes norn-relocate, lane-words, usage-priced, standing-context): the records import line (+ SEEN_MIN, isoSec)
  and a qthread import, the `seen` USAGE / FLAGS / ALL_USAGE entries, eventData's `seen` case, and a 5-line `seen` block in the rec
  dispatch. lane-words changes norn.mjs:48 and :799 only; the others had no diff on it (branches and worktrees checked). No overlap.
- engine/dash/server.mjs (runs-look; lane-words at :40, :62, :673-876): the qthread import (:26) and the Inbox items (:534-547). No overlap.

## Done check (second pass)
Norn's Done check called engine/dash/home.mjs and engine/dash/server.mjs outside Scope. The brief's Scope line (task-inbox-thread-S3-brief.md:14)
names both, and the DIAG S3 entry requires them (server.mjs:537 + home.mjs:318-331, the line from the seen mark). Not reverted: that would undo
Done item 3. The lane branch HEAD is now 80c944dd (a later stage's commit), so the check may be judging this branch against another stage's Scope.
Every test the check ran is green. Ended stopped ("Done check: ..."), as the check asked when its Scope reading is wrong.

## DONE
