# NOTES inbox-thread S7R2 (implementer, S7 + S8 integration) - Opus xhigh

Commits on norn/a/inbox-thread (not pushed; the merge step opens the PR):
- 0a99d9a2 test(inbox-thread): tests/inbox-closed-thread.test.mjs (3 tests)
- c23a9ae9 feat(inbox): qthread.mjs, records.mjs, server.mjs, home.mjs, pages/inbox.mjs, pages/inbox-acts.mjs
- 41ae7335 docs(prompts): engine/prompts/CONTROLLER.md (S8, by the resumed run after RUN-a-2758's hand-off)
RUN-a-2758 reached the context no-new-step mark (176k) right after the S7 commit and handed off S8 (handoff-S7R2.md); the resumed
run wrote S8 (section "S8" below).

## S8 (the controller's page; the resumed run)
- NOTES-D1's page, brought up to S1-S7: each claim read in the code before it went in (records.mjs reply / seen rules and the
  HELD_EXIT check at :1200, norn.mjs rec seen + USAGE, mcp.mjs OWNER_WROTE / norn_decision_add reply, qthread.mjs closingOf,
  checkinguards.mjs guard B, mail.mjs notSelf, records.mjs subject max 120).
- DECIDED-S8-1: the hand-off said "exit 7" for a ruling on an owner_only Q. The code says exit 2 (checkinguards.mjs OWNER_ONLY_EXIT
  = 2, "tests/owner-ask pin it") and only for a check-in (ownerOnlyRefusal returns null for the controller). The page says exit 2 for
  a check-in, and tells the controller the rule (never rule it yourself; only his own words). Exit 7 in norn.mjs is the stuck item's.
- DECIDED-S8-2: "work for Norn = a directive" (mail.mjs's refusal wording) is written "a lane (a directive only in the owner's
  words)" on the controller's page, because the same page says norn_directive records the OWNER verbatim.
- Found, outside Scope, not changed (hand-offs): records.mjs:1238 comment says "exit 7" for guard B (the code is 2); RECORDS.md:54
  still says "reply (open, no state change)" and lists no `seen` (S2 made reply stand on answered / applied, S3 / S7 added seen):
  engine/prompts/RECORDS.md is outside this brief's Scope - the generic-prompt rollout below carries it.

## What S7 built (the NOTES-S7 design, taken as written; PROPOSED option a as ruled)
- qthread.mjs `closingOf(q)`: on an answered / applied Q, the newest `reply` after the owner's last `say`, when no act of his own
  follows it -> { seq, ts, who, run, text } | null. "His own act" = by owner | dashboard and NOT relayed.
- records.mjs: `seen` roles [...CK, ...OWNER], from open | answered | applied; the check is by role. OWNER: refused on an open Q
  ("role dashboard may not question seen on an open question ...", the role-table wording, which keeps q-seen.test.mjs:63's meaning);
  on a closed Q d.seq must be closingOf(target).seq (a stale tap is refused: "not a closing reply waiting for the owner"); no
  `until` (a read receipt; the default lease is set for CK only). CK: refused on a closed Q, else the S3 rule unchanged.
- threadOf: an owner seen reads who 'owner'; threadLines "- owner (ts) saw the reply #n".
- server.mjs inbox(): such a Q is pushed as { type: 'question', resolved: true, state, answer, thread, closing, waiting: 0, ... }
  and is left out of Resolved. terms.mjs is unchanged: isNeed counts it (one count: status strip, Inbox, badge, Lanes needs, Home).
  /api/answer { seen: seq }: 409 "Reload." when seq is not the unread closing reply, else rec seen by dashboard { seq }.
- pages/inbox.mjs: question() branches to closedQ(): chip "<id> resolved", the answer line (ansLine, shared with resolved()), the
  thread with the closing reply marked (class qclosing + "· closing reply" in its who line), one "Got it" (data-act got-it,
  data-seen); no radios, no Choose, no answer box. The help text says it. pages/inbox-acts.mjs: `got-it` act (send { seen }) and the
  button joins ANS (reads "sending ...", disabled in flight). index.html unchanged (it spreads `acts`).
- home.mjs card(): a resolved question = RESOLVED tag, title, the reply (who: text), Got it + open; no answer buttons.

## DECIDED (rule 7)
- DECIDED-1: a decision's answer relayed from the owner's words is not his act. Found by the red run: records.mjs answerFrom stamps
  that answer `by: 'owner'` with data.relayed_by = the controller, in the same batch right after the closing reply; counting it as
  an owner act let every decision-closed thread go to Resolved at once (the fault this stage fixes). Options: (a) skip relayed acts
  in byOwner (chosen: the controller wrote it; the owner never saw the reply), (b) change answerFrom's stamp (outside S7, it feeds
  every reader of who answered), (c) look only at event kinds (wrong: a relayed answer and his dashboard tap are the same kind).
  Edge: a pick the owner gave in chat AFTER reading a thread reply, relayed by a decision, still holds the thread until Got it - safe
  direction (an unread reply is never hidden), one extra tap.
- DECIDED-2: the records rule also refuses a stale owner seen (not only the route), so the CLI and the dashboard share one rule; the
  route checks first only to give the page its "Reload." wording (as the ruling tap does).
- DECIDED-3: the held row keeps `created: q.created` (Home places it where its question card always stood); `updated` is carried
  for the card's time.
- No CSS (css/base.css is outside Scope): the closing reply is marked in words; `.qclosing` / `.qheld` are hooks only.

## Tests (budget 3 min; spent about 35 s on S7 + 54 s on S8)
- `norn tests run tests/inbox-closed-thread.test.mjs` only. Red logs: s7r2-logs/red.log (the module import, then each test red on its
  behaviour once closingOf existed: the role table refused the owner's seen; the card drew radios + answer box; /api/inbox gave
  [['resolved', undefined, 'applied']]), mid.log (two left red: the relayed-answer finding, DECIDED-1, and a test regex the prose
  renderer's DEC-1 link broke - the fixture text changed, not the assertion). Green: green.log / green2.log "3 pass 0 fail".
- Not run here (left to the PR's CI, as the brief says): tests/inbox-replies.test.mjs, tests/inbox-live.test.mjs, tests/q-seen.test.mjs,
  tests/q-close-reply.test.mjs, tests/ruled.test.mjs. Read for impact: q-seen:63 (owner seen on open, kept by the wording above),
  inbox-replies:156 (say, reply, dashboard answer -> Resolved: an owner act follows the reply, unchanged), ruled:51 (no say ->
  Resolved, unchanged), mcp.test.mjs:205 (controllerTodo reads open Qs only, unchanged).
- S8 (prompt only): `norn tests run tests/rec-paths.test.mjs` (it reads CONTROLLER.md: the --paths lines) 5 pass 0 fail, 54 s. The
  impact map names layout / lint / norn-var / ootb / supervisor for the page: left to the PR's CI (no content check on it; mcp.test
  matches only /NORN CONTROLLER/, kept).

## Hand-offs this lane does not carry (checklist 6)
- The prompt rollout to the engine's generic agents (engine/prompts beyond CONTROLLER.md / CHECKIN.md: the S2 close-with-a-comment,
  the S3 seen / one answerer, the S5 owner-only asks, the S6 no-self-mail lines) and to the sappers project's own agents (sappers does
  not read HEADLESS.txt, NOTES-S5): never touched by this lane; a controller re-brief or the sappers project's own lane. It includes
  RECORDS.md:54 (reply still "open, no state change", no seen) and the records.mjs:1238 comment "exit 7" (guard B is exit 2).
- tests/supervisor.test.mjs (3 failures alone in an earlier round, 16 pass): decided by the PR's CI (DEC-a-920); not run or changed here.
- The owner has no CLI path to his own seen (`norn rec seen` marks the newest waiting message, CK only); the dashboard's Got it is his
  surface. Reopening a held thread from the dashboard to write again is a later stage (NOTES-S7).
- Controller location / delivery topology stays with usage-context R1 Q1 (DEC-a-925 #3, #8).

## Files outside Scope
None changed. Other lanes: server.mjs is also open in usage-priced, runs-look and lane-words; my hunks are inbox() and the
/api/answer route only (lines ~537-555, ~1918-1925), nowhere near those lanes' areas as far as the brief lists them.

## Checklist
1. done - server.mjs inbox() keeps a closed (answered / applied) Q whose closing reply is unread as a question row marked resolved,
   with the reply (closing) and thread, and drops it from Resolved; tests/inbox-closed-thread.test.mjs test 3 ("one row, in
   Questions, not also under Resolved"), green.
2. done - 'Got it' (/api/answer { seen }) records seen by dashboard { seq }; records.mjs widened (roles, states, the by-role check,
   no lease for the owner); a stale tap is 409 at the route and refused by records.mjs; tests 1 and 3, green.
3. done - home.mjs draws the held thread as a RESOLVED card with the reply, Got it and open, no answer buttons; test 2, green.
4. done - tests/inbox-closed-thread.test.mjs: a node render test (test 2) and an /api/inbox test (test 3), plus the records rule
   (test 1); each seen red (s7r2-logs/red.log), then green (green2.log: 3 pass 0 fail).
5. done - 41ae7335 engine/prompts/CONTROLLER.md: sections "Owner-only asks" and "Inbox threads" (close with a comment in one act +
   the text-only closing note, `rec seen` first and one answerer with exit 5, the thread to-do "owner wrote: reply in the thread",
   `--propose "|ruling"` with no invented key, the kept closed thread until Got it), Mail (no self-mail), Errors (the error last,
   exit 5 for a fresh seen). No line states the old behaviour (the S2 / S3 / S5 / S6 workarounds of NOTES-D1's page are not in it).
   tests/rec-paths.test.mjs (reads the page): 5 pass 0 fail (s7r2-logs/s8-rec-paths.log).
6. done - the section "Hand-offs this lane does not carry" above (generic agents' and sappers' prompts, tests/supervisor.test.mjs by
   CI, DEC-a-920).

## DONE
