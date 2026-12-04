# Norn / lane `inbox-thread` / stage D1: the owner's inbox threads with a controller: every fault of 2026-12-02, reproduced, with red tests and a staged fix plan

Agent: planner (diagnosis). Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard. This stage writes NOTES and RED TESTS only; it mends
nothing.

Written by the Sappers controller chat on the owner's words of 2026-12-02 about 2:17 PM CST: "make sure to create a norn fix
lane for this, these inbox controller chats have been rife with problems, thought we fixed most of them yesterday but still
having issues. why can't it just work flawlessly". Earlier the same hour, twice: "i'm waiting for the reply to q-76, where is
it?" and "q-76... still waiting on the controller reply?" and "it responded and said it'd give me updated choices but i don't
see anything reflecting that, still the same choices."

The bar he sets: an owner who writes in a question's thread on the dashboard sees, without reloading and without asking in
another window, (1) that the controller has seen it, (2) the controller's reply, (3) the choices as they stand now. And a
controller can always answer in the thread it was asked in.

## The faults seen today (project sappers; read each record with `norn rec show Q-n --full --project sappers`)

1. **Q-76: revised choices not seen.** The owner wrote at 20:06:52Z (seq 698). The controller replied in text at 20:07:55Z
   (seq 700, no options) and replaced the whole option list at about 20:15Z (seq 727, `rec reply --option ...`), and again
   later. `/api/inbox?project=sappers` then carried the new options; the owner's page still showed the old three. Find out
   whether the page shows a thread reply and a revised option list live (the stream / poll that feeds the inbox page), on the
   desktop page and on the phone, and what the owner sees between his message and a reply ("waiting": 0 in the API both
   before and after).
2. **A reply is refused once a question is applied.** Q-74: the controller recorded the owner's sentence as the answer
   (`rec add decision --answers Q-74 --owner-words ...`) and then `rec reply Q-74` answered "Q-74 is applied; reply needs open -
   first writer wins". The owner was waiting for a reply in that thread and got none there. Decide the proper form: a closing
   note on an applied question, or the answer and the reply as one act.
3. **No sign to the owner that a hand-run controller has seen his message.** The Sappers controller is a Claude Code session
   outside Norn; it learns of a thread message only from its own polling script (45 s) and nothing on the page says "seen" or
   "the controller is not connected". Tie to usage-context PLAN R1 question 1 (where the controller runs); do not duplicate it.
4. **A dashboard ANSWER and a thread SAY look alike to a watcher.** Both are lines " (say|answer) by dashboard" in
   `rec show --full`; a controller that counts them is told "the owner wrote" for a plain option tap. Is there a proper feed of
   "messages that await the controller" (the API's `waiting`)? What should a controller session read?
5. **`rec reply --propose` with a new key**: "propose.key must be one of split | both | lower | other" when the owner's own rule
   is none of the options; the empty key works. Say whether a proposal outside the options should be first-class.
6. **Errors hidden behind the usage text.** `rec reply` and `mail send` print the one-line usage as their LAST line and the real
   error as the first, so a caller reading the tail sees only usage (hit four times today: a subject over 120 characters, the
   applied question, the propose key). One clear error line, last.
7. **A worker or planner run cannot file an owner-only question** ("role worker may not question create (allowed: controller,
   checkin, launcher)"). Four spec runs today (sappers RUN-574, 580, 584, 587) wrote shell scripts for the controller to run
   instead; one of them was then filed "by launcher" as Q-81 without owner-only. Is the refusal meant? What is the one path by
   which a spec's owner questions reach the inbox, owner-only, one at a time?
8. **Mail to `role:controller` from a controller lands in the sender's own box** (norn project: MAIL-a-523, 524, 542 came back
   to the sender on `mail check`); only the check-in's take after 15 minutes moves it on.
9. Whatever else you find in yesterday's fixes that did not hold: `git log --since=2026-12-01 --oneline -- engine/lib/inbox*
   engine/lib/qsource.mjs engine/dash` and the tests they added; name each fix and whether today's faults pass through it.

## Checklist

1. Each fault reproduced on an empty META_ROOT with a test fixture (tests/helpers/dash-fixture.mjs for the page), or read from
   today's records where it cannot be replayed; for each: the cause with file:line, or "not a fault: the controller's use" with
   the proper use named.
2. A red test for each real fault, committed on the lane branch (tests only), each seen red.
3. The staged fix plan: small stages (one implementer run inside about 60 requests), Scope, tests, what each waits on, which
   lanes share files (ask-options, header-agents, usage-context S6).
4. The one page a controller session should read to work the inbox correctly, as it is TODAY (commands, order: reply first,
   then record), in NOTES, so the hand-run controller can be handed it at once.
5. Owner questions as owner-only questions, each ONE question, none answered.

Builds on: none
Scope: tests/ (new red tests only); notes
Tests: `norn tests run --changed`
Done: ~/dev/sdd-codex-reviews/inbox-thread/DIAG.md names each of the nine points as a fault with cause and file:line or as a use error; a red test exists and was seen red for each fault; a staged fix plan with Scope, tests and waits is written; the controller's one page is in NOTES.

Tests: covering tests only, never `node engine/bin/ci-suite.mjs` (DIR-24). No page (browser) tests beyond the fixture's.
Stop rule: a fault you cannot reproduce or read from the records: say so with what you tried; do not guess its cause.
Time budget: 150 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/inbox-thread/NOTES-D1.md
