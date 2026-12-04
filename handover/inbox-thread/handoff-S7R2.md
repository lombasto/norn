# Hand-off: inbox-thread S7R2 -> next run (S8 only)

## State
- Branch norn/a/inbox-thread, worktree ~/dev/sdd-codex-inbox-thread, clean after the commits below.
- S7 is done and green: 0a99d9a2 (tests/inbox-closed-thread.test.mjs, 3 tests) and c23a9ae9 (qthread.mjs closingOf, records.mjs
  owner seen, server.mjs inbox() + /api/answer { seen }, pages/inbox.mjs closedQ, pages/inbox-acts.mjs got-it, home.mjs resolved card).
  `norn tests run tests/inbox-closed-thread.test.mjs`: 3 pass 0 fail. Details and decisions: NOTES-S7R2.md.
- Checklist items 1-4 and 6 are done (NOTES-S7R2.md "## Checklist"). Item 5 (S8) is the only open item.

## The exact next step (S8: engine/prompts/CONTROLLER.md, in Scope)
Bring the controller's page up to what S1-S7 built, and remove every line that still states the old behaviour. It must say:
1. Close a question with a comment: `norn rec add decision --answers Q-n --owner-words "..." --reply "T"` writes the reply in the
   thread before the answer (one act); a text-only `norn rec reply Q-n --text T` also stands on an answered / applied Q (options /
   --propose / --recommend need an open Q; the owner reopens). Revise in the same reply (`--option`), never promise a revision.
2. The seen mark and one answerer: `norn rec seen Q-n` before replying to an owner message (lease policy.inbox.seen_min, default 10
   min); while a fresh mark of another writer stands, a reply or seen exits 5 - leave it to them; the controller's mark stops the
   gate from waking a check-in for that message.
3. The thread to-do: norn_inbox / the boot digest / `norn rec list` say "owner wrote: reply in the thread" (owner_wrote) for a message
   no reply has followed: reply in that thread.
4. A ruling outside the options: `--propose "|ruling text"` (empty key); the owner's tap answers with no choice. Never invent a key.
5. Owner-only asks: a run's NOTES "Owner-only questions" section is posted owner_only by the launcher; an open owner_only Q is ruled
   by the owner only (exit 7 for a controller / check-in decision on it).
6. No self-mail: `norn mail send` to the sender's own address is refused; reach the check-in with --to role:checkin, the owner with
   a directive / question.
7. The kept closed thread (S7): a Q closed after the owner wrote in it stays in his Inbox (and counts as needs-you) until he presses
   Got it on the closing reply - so always close an owner's thread WITH a reply (item 1), and a later `rec reply` on a closed Q
   holds it again until he sees it.
Then commit `docs(prompts): ...` and run no test for a prompt-only change unless `norn tests for engine/prompts/CONTROLLER.md` names a
small one (the budget is 3 min; this run spent about 35 s). Update NOTES-S7R2.md checklist item 5 and end with `norn done`.

## Open questions
- None for the owner. The PR's CI decides tests/supervisor.test.mjs (DEC-a-920) and runs inbox-replies / inbox-live / q-seen /
  q-close-reply / ruled, which this run read for impact but did not run.

## Read next
- ~/dev/sdd-codex-reviews/inbox-thread/task-inbox-thread-S7R2-brief.md - the brief (checklist item 5 is the open one)
- ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S7R2.md - what S7 built, the decisions, the checklist
- ~/dev/sdd-codex-inbox-thread/engine/prompts/CONTROLLER.md - the page to rewrite (49 lines)
- ~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md - the controller page draft S8 brings up to S1-S7
- ~/dev/sdd-codex-inbox-thread/engine/prompts/CHECKIN.md - the check-in lines S2 / S3 already wrote, to match wording
- ~/dev/sdd-codex-reviews/inbox-thread/DIAG.md:47-78 - the staged plan (S8 entry)
