# NOTES inbox-thread S1 (implementer, CLI errors last) - RUN-a-2707

## State
- Commits on norn/a/inbox-thread (not pushed):
  - 2cfff27a fix(records): records.mjs:635-636 - the propose.key refusal now reads `propose.key must be one of a | b (got "ab"), or empty
    for a ruling that picks no one option: --propose "|ruling"`. Its prefix is unchanged (inbox-replies.test.mjs:63 pins it). No new key (DIAG point 5).
  - f6d14ab2 fix(cli): norn.mjs:159-161 `fail(err, msg, usage, code = 2)` prints the usage first and the error last, and returns the exit code.
    All 64 error + usage sites in norn.mjs go through it (grep: 0 direct `err('usage...` / `err(X_USAGE)` left). Exit codes are unchanged at every site.
    `norn remote` with no subcommand or an unknown one used to print only the usage. It now ends with an error line like every other verb. Header line 4 updated.
- Tests (norn tests run, MEASURED): cli-error-last went red first for the right reason (in both tests the last line was the usage). After the fix, 7 files
  ran with 0 red: cli-error-last, cli, inbox-replies, mail, mail-homes, records, records-text. A hand check of `norn remote`, `remote bogus`,
  `lane bogus`, `smoke --nope`, `sync nope` and `claim nope` showed each ends with `error: ...`. The run's test budget (3 min) was then used up, so
  `norn tests run --changed` was NOT run (CI runs it on the PR). mail-self.test.mjs is S6's red test, so it was left out.
- Other lanes in norn.mjs: I changed only the 64 error + usage lines, the helper after `class Usage` and header line 4. lane-words' committed
  hunks (:45, :796) do not overlap. None of the worktrees for standing-context, usage-priced, norn-relocate or lane-words has uncommitted
  changes to norn.mjs or records.mjs (MEASURED: git diff in each).

## Why stopped (the brief's stop rule: a file outside Scope must change)
1. "A semantic refusal prints no usage" cannot land in Scope. tests/cli.test.mjs:118-136 ("invalid input exits 2 with an error and a usage
   line") asserts `^usage: norn rec` on role refusals and unknown ids. Those are RecordErrors from records.mjs:933 ("role checkin may not
   ..."), hit by `checkin rec add directive` and `checkin rec answer Q-1`, plus `owner rec answer Q-9`. Any version of the rule turns that
   test red, and I would not leave a red test or write half the rule (rule 9: one rule, applied everywhere).
2. "Every norn verb" needs 5 CLI modules outside Scope that still print the error and then the usage:
   - engine/lib/codecli.mjs:91, 134, 156, 165, 178, 197, 205, 264 (and :191)
   - engine/lib/codeusecli.mjs:87, 107
   - engine/lib/eval/cli.mjs:39, 80, 84
   - engine/lib/slop/cli.mjs:49
   - engine/lib/testscli.mjs:133

   These modules cannot import fail() from bin/norn.mjs, because norn.mjs imports them (that would be a cycle).

## Exact next step (S1b, about 20 requests). Scope to add:
- engine/lib/clierr.mjs (new; the controller may pick the name)
- the 5 modules above
- tests/cli.test.mjs

a. Move fail() from norn.mjs:159-161 to engine/lib/clierr.mjs and import it in norn.mjs and in the 5 modules. In each module, replace
   `err('error: ' + m); err(U); return 2;` with `return fail(err, m, U);`. tests/codesuspects.test.mjs:146 matches the usage without regard
   to order, so it stays green.
b. Make a semantic refusal print the error alone (usage null):
   - Catches that pass a RecordError today: rec :1760, migrate :326, run :645, s5 :909, delegate :1274, ask :1316, dlv :1437,
     ins / critique / audit / fix :1924 / :1954 / :2001 / :2048 (these also catch RunRefused), crew :2209, road :2812, adopt, init, guard
     :3211, size :3315, mail :3437.
   - merge-brief :1132 and merge-land :1153 print the usage only on exit 2.
   - rec's semantic `Usage` throws become RecordError(msg, 2): :1696 "does not exist", :1734 "no owner message waits", :1738 openItem,
     :1739 "role may not link".
c. Split the case list in tests/cli.test.mjs:118-136. Usage errors keep `^usage: norn rec` and the error as the last line. Semantic refusals
   (role, unknown id) assert no usage line. Add a no-usage refusal case to cli-error-last.

PROPOSED for (b): which RecordErrors count as "a bad flag" (DIAG: "RecordError other than a bad flag")?
- a. (recommended) The shape errors of records.mjs:556-575 (str / list / oneOf / via / opts / rec: "title is required", "x is N chars
  (max M)", "via must be one of") are the command line's fault, so they keep the usage, which lists the flags. A refusal by state, role,
  existence or the current options is semantic and prints the error alone (propose.key, role may not, Q-n is answered, does not exist).
  Mechanism: the shape helpers throw a marked RecordError (e.g. `.shape = true`), and norn.mjs passes the usage when
  `e instanceof Usage || e.shape`. Source: git prints usage for a malformed command line and only the error for a refused act (clig.dev
  says the same).
- b. Every RecordError prints no usage. This is simpler, but a missing --title then gives no flag list, and cli.test case 1 (missing
  title) changes meaning.
- c. Leave things as now (usage before the error everywhere). This meets "error last" but not "no usage on a refusal" (the Done line).

## DECIDED
- fail(err, msg, usage, code = 2) puts exactly one `usage: ` prefix on the usage, whether or not the constant has one (as usageOf() does).
  It returns the exit code, so every site reads `return fail(...)`. A falsy usage means the error alone; the conditional sites (setup,
  notify, crew, shot) already used this.
- This run lands the order change at every norn.mjs site, because that is the fault the owner hit (`| tail -1` showed the usage). The
  semantic half waits for the wider Scope. The alternatives were applying the rule partly (inconsistent, rule 9) or leaving cli.test.mjs red.
- The helper lives in norn.mjs, as the DIAG says. The proper home once the lib CLIs share it is a lib module (next step a).

## Checklist (the brief's Done items)
1. not done (partly): every verb in norn.mjs prints its error last (64 sites, f6d14ab2). code, code use, eval, slop and tests still print
   the usage last, because their modules are outside Scope (Why stopped, 2).
2. not done: a semantic refusal still prints the usage. This is blocked by tests/cli.test.mjs:118-136, which is outside Scope (Why stopped, 1).
3. done: the propose-key refusal names the empty key (2cfff27a). cli-error-last test 1 asserts /empty/ as the last line.
4. done: tests/cli-error-last.test.mjs was red (the last line was the usage) and is now green (MEASURED, norn tests run).
5. done: committed on norn/a/inbox-thread as 2cfff27a and f6d14ab2.

## Read next
- ~/dev/sdd-codex-reviews/inbox-thread/NOTES-S1.md - this state and the next step
- engine/bin/norn.mjs:156-161 - fail() and the Usage class
- tests/cli.test.mjs:118-136 - the test that blocks the semantic half
- engine/lib/records.mjs:556-575, :930-934 - the shape helpers versus the role refusal (for the PROPOSED split)
- engine/lib/codecli.mjs:91 - the pattern the 5 lib CLIs share

## STOPPED: the Done line needs files outside Scope - tests/cli.test.mjs (it pins a usage line on semantic refusals) and 5 lib CLI modules (code, code use, eval, slop, tests); the in-scope part is committed and green
