# Norn / lane `inbox-thread` / stage S7: the Inbox keeps a closed thread until the owner has seen its closing reply

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard.

The owner's words (2026-12-02): "these inbox controller chats have been rife with problems ... why can't it just work
flawlessly". This stage is stage S7 of the staged fix plan in
~/dev/sdd-codex-reviews/inbox-thread/DIAG.md (read "The nine points" and the "S7" entry of "Staged fix plan";
~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md for the DECIDED choices). The red tests of stage D1 are on this
lane's branch (commit b7b50357): run the ones named for this stage FIRST and see them red, then mend until green. Do exactly
the DIAG entry for S7; a choice the DIAG leaves open is decided by the rules file, the proper design, and written in NOTES.

Builds on: inbox-thread D1
Scope: engine/dash/server.mjs, engine/dash/pages/inbox.mjs, engine/dash/index.html, tests/inbox*.test.mjs, tests/dash-token.test.mjs, engine/lib/mailwait.mjs, tests/mail*.test.mjs
Tests: `norn tests run --changed`
Done: a question closed after the owner's last message, whose closing reply he has not seen, stays in the Inbox marked resolved with the reply; 'Got it' records his seen; both new tests were red and are green; committed on the lane branch.

Tests: a new node render test and an /api/inbox test, each red first; covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests beyond the fixture's.
Also (left open by S1b, NOTES-S1b.md "Not done / open"): engine/lib/mailwait.mjs:38 `--timeout-min wants minutes` is a shape error:
throw it with `{ shape: true }` so `norn mail wait --timeout-min x` prints usage + error again; one covering assertion.
Stop rule: a file outside Scope must change, or another lane's open work is in the same lines: stop with what and why. Long
command output goes to a file; print only the tail.
Time budget: 120 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S7.md
