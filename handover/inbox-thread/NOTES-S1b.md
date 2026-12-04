# NOTES inbox-thread S1b (implementer, CLI errors last, round 2 of S1)

## State
Commits on norn/a/inbox-thread, not pushed. S1's 2cfff27a and f6d14ab2 stay.
- a39a3741 fix(cli): fail() moved to engine/lib/clierr.mjs. code, code use, code graph, eval, slop and tests now print the usage first and
  the error last. That is 13 sites: codecli 91 / 134 / 156 / 165 / 178 / 191 / 197 / 205 / 264, codeusecli 87 / 107, eval 39 / 80 / 84,
  slop 49, testscli 133.
- 21507c85 fix(cli): a semantic refusal prints the error alone, and a shape error keeps the usage (PROPOSED option a, as ruled). It also:
  - norn.mjs imports fail() and has shapeUsage(e, usage) next to `class Usage`. It is used at the 18 catches that pass a RecordError or a
    RunRefused: migrate, run, s5, delegate, ask, dlv, rec, ins, critique, audit, fix, crew, road, adopt, init, guard, size and mail.
  - merge-brief and merge-land print the usage only on exit 2.
  - Four of rec's `Usage` throws became RecordError(msg, 2): "does not exist", "no owner message waits", the roadmap-item check and
    "role may not link".
  - Header line 4 updated.
  - tests/cli.test.mjs: the invalid-input cases are split. Shape cases expect a usage line; refusal cases (role, role + missing id,
    unknown id) expect none. All of them expect the error as the last line.
  - tests/mail.test.mjs:581: a second `mail ack MAIL-1` is a refusal by state. It now asserts `^error: MAIL-1 is acked` and no usage.
  - tests/cli-error-last.test.mjs gets 2 new tests. One covers rec refusals (role, existence, rec show, the current options) against a
    shape error. The other covers the lib CLIs (code, code use, code graph, code signals, eval, eval report, slop, tests).

## Tests (MEASURED, norn tests run)
- Before the fix, cli-error-last was red for the right reasons. The refusal kept the usage line. On `code frob` the last line was the usage.
- After the fix, these are green: cli-error-last (4/4), cli (14/14) and mail (30/30).
- The run's test budget (3 min) was then used up, and the hook refused more test runs. So inbox-replies, codesuspects, records and
  `norn tests run --changed` did NOT run here. CI runs them on the PR.
  - codesuspects.test.mjs:146 matches `usage: norn code suspects` in any order, so I expect it to stay green.
  - inbox-replies.test.mjs:63 pins the propose.key prefix, which is unchanged.
  - records.mjs behaves the same except for the new `.shape` property, and no test checks for its absence.
- Hand check with the worktree's norn.mjs: `code frob`, `slop frob` and `tests frob` print the usage, then the error. `eval report`
  with no results file, `rec show Q-99` and `mail ack MAIL-9` print the error alone. `rec add question` with no --title prints the
  usage, then `error: title is required`. Every one exits 2.

## Decisions
- Option a, as ruled. In records.mjs, a shape error is thrown through `bad()`, which sets RecordError .shape = true. These count as shape:
  - the helpers str, list, oneOf, via and repoPaths
  - option grammar
  - value formats: ISO time, sha, RUN-n, Q-n, DEC/DIR ref, link, MAIL_TO_RE, booleans
  - "exactly one of" pairs and missing companion flags (`--reply needs --answers`, `--answers ... needs --owner-words`)
  - unknown kind, event or role, and `data must be an object`
  Every other fail() is a refusal by state, role, existence or the current options. That includes recommend.key, propose.key,
  choice, "is answered", "does not exist", "role may not ..." and the archive guards.
- An unknown --as role counts as shape, because the value comes from a fixed set like oneOf. cli.test keeps it in the usage group.
- Exit codes are unchanged everywhere. ins, critique, audit and fix still exit 2 on a RunRefused; they only drop the usage.
- The lib refusals that come from what a file is, not from the command line, print the error alone. These are code use add (no file,
  over 64 MB, not LCOV, outside the repo), eval report (no results.jsonl) and eval checkin (--state is a LIVE dir; this check now runs
  after the parse). `--out must not be inside --state` stays a shape error.
- ENOENT and MigrationError in rec and migrate keep the usage. The DIAG names only RecordError ("a RecordError other than a bad flag").

## Not done / open
- engine/lib/mailwait.mjs:38 (`--timeout-min wants minutes`) is a shape error thrown as a plain RecordError. So `norn mail wait
  --timeout-min x` now prints the error alone, not usage + error. The error is still the last line. The file is outside Scope, and
  checklist 2 names only records.mjs. The fix is one line: pass `{ shape: true }` as the third argument.
- Other lanes: in norn.mjs I changed only the 18 catch lines, the helper, one import, header line 4, merge-brief / merge-land and four rec
  throws. usage-context's worktree has no uncommitted change to records.mjs or norn.mjs, and its branch has no diff to records.mjs
  (MEASURED).

## Checklist
1. done - clierr.mjs exports fail(). norn.mjs and the 5 lib CLI modules (codecli, codeusecli, eval/cli, slop/cli, testscli) import it
   (a39a3741, 21507c85). A grep for `err(*USAGE)` across engine/bin and engine/lib finds 0 sites left.
2. done - a refusal by state, role, existence or the current options prints the error alone (shapeUsage + records.mjs `.shape`). The
   shape errors of records.mjs keep the usage. Hand-checked, and covered by cli-error-last test 3.
3. done - tests/cli.test.mjs (split cases) and tests/cli-error-last.test.mjs (+2 tests) cover both and are green (MEASURED). Committed
   on norn/a/inbox-thread.
