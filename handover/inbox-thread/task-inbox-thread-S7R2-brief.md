# Norn / lane `inbox-thread` / stage S7 round 2: integration of S7 + S8 (the kept closed thread, then the controller's page)

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard.

The owner's words (2026-12-02): "these inbox controller chats have been rife with problems ... why can't it just work
flawlessly". Round 1 (RUN-a-2753) stopped before the Inbox code: files outside its Scope. It worked the design out.

This one run owns S7 and S8 (approach review DEC-a-925: keep S1-S6, do not redo them; `norn rec show DEC-a-925 --full`).

Read next:
- ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S7.md, section "The S7 design, worked out for the re-plan" and
  "For the re-brief": take the design as written. The PROPOSED choice is ruled: option a (a held closed thread counts as
  "needs you" everywhere, one count; home.mjs gets a resolved branch; terms.mjs stays).
- ~/dev/sdd-codex-reviews/inbox-thread/DIAG.md, the "S7" entry of "Staged fix plan".

The mailwait.mjs leftover is done (commit 4335fce0): do not redo it.

## Checklist
1. A closed (answered / applied) question whose closing reply the owner has not seen stays in the Inbox, marked resolved, with
   the reply; it is not also listed under Resolved.
2. 'Got it' records the owner's `seen` (records.mjs widened as the design says; a stale tap is refused).
3. Home draws the held thread with its resolved card: no answer buttons.
4. A node render test and an /api/inbox test in the new file tests/inbox-closed-thread.test.mjs, each red first, then green.
5. engine/prompts/CONTROLLER.md says what S1-S7 built (closing a question with a comment, the seen mark with `rec seen` and one
   answerer, the thread to-do, a ruling outside the options by an empty-key --propose, owner-only asks, no self-mail, the kept
   closed thread); nothing about the old behaviour stays.
6. NOTES name the hand-offs this lane does not carry: the prompt rollout to the engine's generic agents and to the sappers
   project's own agents, and tests/supervisor.test.mjs (decided by the PR's CI, DEC-a-920).

Builds on: inbox-thread D1
Scope: engine/lib/records.mjs, engine/lib/qthread.mjs, engine/dash/server.mjs, engine/dash/home.mjs, engine/dash/pages/inbox.mjs, engine/dash/pages/inbox-acts.mjs, engine/dash/index.html, tests/inbox*.test.mjs, tests/dash-token.test.mjs, engine/prompts/CONTROLLER.md
Tests: `norn tests run tests/inbox-closed-thread.test.mjs`
Done: items 1-6 hold; the new tests were red and are green; committed on the lane branch.

Testing: the run's test budget is small (policy.tests.run_budget_min = 3). Keep the new file small and run it alone; leave
tests/inbox-replies.test.mjs, tests/inbox-live.test.mjs and the rest to the PR's CI. Never the full suite (DIR-24), no page
(browser) tests. A browser, if any is driven: headless only, `--inprivate` / `--incognito` with `--no-first-run
--disable-sync` and a temp `--user-data-dir`.
Stop rule: a file outside Scope must change, or another lane's open work is in the same lines: stop with what and why. Long
command output goes to a file; print only the tail.
Time budget: 150 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S7R2.md
