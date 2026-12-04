# NOTES inbox-thread S7 (implementer, "the Inbox keeps a closed thread until seen") - RUN-a-2753

Commit on norn/a/inbox-thread: 4335fce0 fix(mail) (engine/lib/mailwait.mjs, tests/mail.test.mjs). Not pushed (the merge step opens the PR).
No S7 Inbox code was written: the brief's stop rule fired before it (below). Nothing is uncommitted.

## Why stopped (the brief's stop rule: "a file outside Scope must change")
1. "'Got it' records his seen" cannot be done inside Scope. The owner `seen` is a records event, and records.mjs refuses it today:
   records.mjs:54 `seen: { from: ['open'], to: null, roles: CK }`. It is CK only and open only, and :642-648 wants `seq` to name an owner
   `say`. NOTES-S3 "Open" already said this: "S7 needs records.mjs to widen `seen` to the owner on answered / applied Qs". The
   brief's Scope and the DIAG's S7 entry both leave records.mjs out. A dashboard-side "seen" file instead would be a second system
   beside the records event (DECISION-RULES 7 LIMIT, and not the DIAG's "an owner `seen`"), so I rejected it.
2. The needs-you count also reaches outside Scope. A held closed thread as a `question` item (the DIAG's words) counts as a need
   (terms.mjs:7 isNeed = every type but 'resolved'). Home then draws it with home.mjs:205-209, the open-question card with one answer
   button per option and "answer in your words". On a closed Q that answer is refused. So home.mjs (and maybe terms.mjs) must change
   too, and both are outside Scope.
3. The test budget ran out before any S7 test could run. policy.tests.run_budget_min = 3, and tests/mail.test.mjs takes 199 s per run.
   The mailwait red run plus its green run spent 6.6 min, and the hook now refuses every test command (MEASURED: "this run has
   spent 7.7 min in tests, past its budget"). So the Done item "both new tests were red and are green" could not be met in this run.

## Checklist
(The brief has no `## Checklist`; these are its "Done" items.)
1. not done - a closed question whose closing reply the owner has not seen staying in the Inbox, marked resolved, with the reply. Stopped
   before the code: the hold needs the owner's seen to end (item 2), and that is outside Scope.
2. not done - 'Got it' records his seen. records.mjs is outside Scope (why 1).
3. not done - the two new tests (a node render test, an /api/inbox test). The test budget is spent (why 3). They are not written: a red
   test I cannot run would be unverified.
4. done - the S1b leftover: mailwait.mjs:38 `--timeout-min wants minutes` is thrown with `{ shape: true }`, and its doc comment says
   which error keeps the usage. tests/mail.test.mjs ("norn mail wait ...") asserts the first stderr line is the usage and the last is
   the error. The test ran red first (`actual: 'error: --timeout-min wants minutes (a number >= 0)'`, expected /^usage: norn mail send/)
   and green after (`norn tests run tests/mail.test.mjs`: 30 pass, 0 fail).
5. done - committed on the lane branch (4335fce0).

## The S7 design, worked out for the re-plan (DECIDED, rule 9; the re-brief can take it as written)
- The rule: a question in state answered or applied stays a `question` item, marked `resolved: true`, when all three hold:
  - the owner wrote in its thread (a `say`);
  - the thread has a closing reply: the newest `reply` whose seq is above his last say. A `--reply` on the closing decision is
    written before the answer (records.mjs closeQ batch), and a later `rec reply` on a closed Q is written after it. Both count.
  - no owner act follows that reply. An owner act is an event by an OWNER role (owner | dashboard) with a higher seq: a say, an
    answer, a reopen, or the new owner `seen`.
  Why an owner act counts: his tap on "Yes, rule it" answers on the reply itself, so he saw it. That keeps the existing case in
  inbox-replies.test.mjs:156 green ("the Inbox closes it": say, reply(propose), dashboard answer). A Q closed with no reply after his
  say goes to Resolved as today. The DIAG's S7 entry asks for the closing reply, and S2's prompts tell the controller to send one.
  This is chat read receipts (any reply implies the read) plus an explicit "mark read" (GitHub notifications "Done", email "read").
- Put the rule in qthread.mjs as a pure `closingOf(q)` (-> { seq, ts, who, text } | null). qthread.mjs is the module "the dashboard,
  the views, STATUS and the CLI share". server.mjs inbox() then calls it, and a held Q is NOT also listed in Resolved (one place).
- The records event: `seen` by OWNER on answered | applied, data { seq: the closing reply's seq }. It has no `until`, because the
  owner's mark is a read receipt, not a claim:
  - records.mjs:54 becomes roles [...CK, ...OWNER], from ['open', 'answered', 'applied'];
  - :642-648 checks by role: CK keeps today's open-only / say-seq rule; OWNER needs a `reply` seq and no until;
  - :1189 leaves `until` unset for OWNER (no default lease);
  - :1192 already returns null on a closed Q (seenOf reads unanswered(), which is open only), so nothing changes there.
  qthread.mjs:15 threadOf already carries it ({ who: by, of }). :62 threadLines needs owner wording ("- owner (ts) saw the reply #n").
  :31 seenOf ignores it (it is on a closed Q).
- The act: `/api/answer { seen: seq }` (the Inbox's one answer route) refuses with 409 when seq is no longer the unseen closing reply
  (like a stale ruling tap). Otherwise it records rec({ kind: 'question', ev: 'seen', by: 'dashboard', data: { seq } }). The button's
  handler belongs in pages/inbox-acts.mjs `acts` beside answer / rule. index.html:618 only spreads them, so index.html needs no change,
  but inbox-acts.mjs must join the Scope.
- The card (pages/inbox.mjs question()): for a q.resolved item, a chip `<state>` with "resolved", the answer line (as in resolved()),
  the thread with the closing reply marked, and a primary button "Got it" (data-act="got-it", data-seq). It has no option radios
  (pick = false) and no answer box. To write again the owner reopens the Q (a later stage, not S7).
- PROPOSED (the controller rules): does a held closed thread count as "needs you"? This is the one choice the DIAG leaves open.
  The rules decide most of it, but it changes Home's card and the lane counts, which go beyond the DIAG's S7 entry.
  a. (recommended) Yes, everywhere. An unread reply is unread mail: GitHub notifications and email count it until it is read. One
     count (terms.mjs's contract: the status strip, the Inbox, the badge, the Lanes needs and the Controller filter agree). Cost:
     home.mjs:205 gets a resolved branch (title, "resolved", the reply, Got it / open, no answer buttons). terms.mjs stays as it is.
  b. Count it in the Inbox and Home, but not in the lane need map (server.mjs:2235). That gives two counts, which breaks terms.mjs's
     one-count rule. Rejected.
  c. Not a need: type 'resolved' plus a held flag, drawn under Questions. It fits in today's Scope and leaves Home untouched, but the
     badge and Home never tell him a reply is waiting, which is fault 2 again from another page. Rejected (rule 9).
- What stays outside S7: superseded / withdrawn Qs keep today's Resolved rule (only answered / applied are "resolved"). A reply on
  them is refused anyway (records.mjs reply from open | answered | applied).

## For the re-brief
- Scope: records.mjs, qthread.mjs, server.mjs, pages/inbox.mjs, pages/inbox-acts.mjs, home.mjs, and a NEW small test file
  (tests/inbox-closed-thread.test.mjs). The test budget (3 min) fits about one run of a large file. inbox-replies.test.mjs and
  inbox-live.test.mjs are the covering tests: name at most one of them for a local run and leave the rest to CI.
- Other lanes (MEASURED: branch diffs from the merge-base, plus worktree status): norn/a/usage-context and norn/a/header-agents have
  no changes to records.mjs, qthread.mjs, home.mjs, terms.mjs, pages/inbox-acts.mjs, pages/inbox.mjs or server.mjs. No overlap today.
- mailwait.mjs is done. It needs no further S7 work.

## Files outside Scope
None changed. mailwait.mjs and tests/mail.test.mjs are both in Scope.

## STOPPED: the owner's 'Got it' seen needs records.mjs (and the needs-you card home.mjs), outside Scope; test budget spent
