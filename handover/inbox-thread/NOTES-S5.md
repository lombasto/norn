# NOTES inbox-thread S5 (implementer): a run's picks for the owner reach the Inbox owner-only

Branch norn/a/inbox-thread. Commits: f9c7e0dd (test), 80ee90f1 (fix), a41ce5b3 (docs). Not pushed (the brief does not ask for it).

## What changed
- engine/lib/laneout.mjs: ASK_RE also matches `owner[\s-]+only\s+questions?`. The asks of a section headed "Owner-only questions",
  or of a list after an "Owner-only questions:" lead-in line, carry `owner_only: true` (`ownerOnly()` reads the ask phrase that
  made it an ask). A ruling ask whose text opens with "None" / "Nothing" / "n/a" / "No (new|open|further|other) questions|asks|rulings|decisions"
  is no ask. "None of ..." is still an ask.
- engine/lib/runasks.mjs questionsFor: an owner_only ask puts `owner_only: true` in the question's create data. postRunAsks / sweepAsks
  then file it (by launcher / checkin), and records.mjs's existing guard (NORN-WATCH S3) keeps a check-in from ruling it.
- engine/prompts/HEADLESS.txt: the headless worker line names the one path. A run cannot file a question and writes no script for
  the controller. It writes the question in its NOTES under `Owner-only questions` (owner only) or `Questions for the owner` (a
  check-in may rule it), with a key per option and the one it would take. The launcher posts each question at the run's end.
- engine/prompts/RECORDS.md: the question row's create roles now list launcher, as records.mjs already allowed, and name this path.

## Tests (MEASURED, norn tests run)
- tests/asks-owner-only.test.mjs: red first (`0 !== 1`: "the owner-only section is an ask section: one question"), now green (2 pass).
  I added a second test, in Scope: postRunAsks on an empty META_ROOT files the Q with `data.owner_only === true` by launcher,
  keeping the options and the recommendation. A lead-in line marks its list. "None new (checklist 5)" and "- None." are no ask.
  "None of the three fits ..." is still an ask.
- Covering tests, all green: lane-outputs (20 pass), ask-options (11), lane-truth (16, 299 s). That spent the run's test budget.
- tests/qsource-para-list.test.mjs is named in the brief's Scope but does not exist in the tree (`ls tests`). It was not run.
- I did not run `norn tests run --changed`. `norn tests for engine/lib/laneout.mjs` lists hundreds of files (it imports
  records.mjs transitively), far past the 3-min budget. I ran the named covering files instead (the brief's second Tests line).
  No ci-suite and no page tests.
- `norn slop check`: 0 BLOCK. A shadow ratchet only: questionsFor complexity 28 -> 29 (the owner_only spread).

## DECIDED (rule 7 / rule 9)
- DECIDED-S5-1, where the worker / planner prompts name the one path. Options:
  a. engine/prompts/HEADLESS.txt plus RECORDS.md (in Scope). HEADLESS.txt is appended to the system prompt of every headless run
     (implementer, planner, runner) in the projects that name it as executors.*.headless (norn, kestrel and two more).
  b. engine/agents/{implementer,planner,runner}.md, beside their "A question for the owner" line (the generic role agents). Outside Scope.
  c. harness/common.mjs HEADLESS_CORE (every harness). Outside Scope.
  d. The project's own agents (norn-projects/sappers/agents/*.md). Outside the repo.
  I chose a. It meets the brief's Done inside Scope. b, c and d are not needed for the Done, so the stop rule does not fire.
  OPEN for the controller: sappers (where Q-81 happened) names no headless file and has its own agents, so its runs do not read
  this line yet. The code path itself works for every project: the heading is parsed whatever the prompt says. Proper follow-up:
  the same sentence in engine/agents/*.md (b) and in the sappers agents (d), for S8 or a small lane.
- DECIDED-S5-2, a section that says it has none is no ask. NOTES-D1.md in this folder has "## Owner-only questions / None new
  (checklist 5) ...". questionsFor reads every NOTES*.md in a run's notes folder at each run end. Without this rule, the new
  heading would post a bogus owner-only "None new" question to the owner. Options:
  a. a NONE rule on every ruling ask, in every ask section (chosen: one rule, and it also mends "Questions for the owner / None.");
  b. the rule for the owner-only heading only (two behaviours for one shape);
  c. edit NOTES-D1.md (treats the symptom: the next run that writes "None" hits it again).
- The heading form is `owner[\s-]+only\s+questions?` (NOTES-D1 DECIDED-7's "Owner-only questions"; hyphen or space, singular or plural).
  "Owner-only asks" stays prose: CHECKIN.md uses that phrase in running text, and no notes use it as a heading.

## Shared files
- laneout.mjs / runasks.mjs are shared with ask-options (per DIAG). None of the open lanes named for this run (usage-priced,
  chat-reads, runs-look, norn-relocate, lane-words) touches these files or engine/prompts. Nothing was rewritten wholesale.

## Checklist
1. done - an ask in an 'Owner-only questions' section is filed with the owner-only mark: questionsFor -> owner_only, and postRunAsks
   writes Q data.owner_only = true (asks-owner-only test 2, 80ee90f1).
2. done - the worker and planner prompts name the one path: HEADLESS.txt (every headless role run of the projects that use it)
   and the RECORDS.md question row (a41ce5b3). The sappers / engine/agents follow-up is under DECIDED-S5-1.
3. done - tests/asks-owner-only.test.mjs was red (0 !== 1) and is green (2 pass). Covering lane-outputs, ask-options and
   lane-truth are green.
4. done - committed on norn/a/inbox-thread: f9c7e0dd, 80ee90f1, a41ce5b3.

## Done check (RUN-a-2723 DoD, log state/norn/logs/RUN-a-2723-dod-light.log) - continued as RUN-a-2726
Six files were green: asks-owner-only, lane-outputs, layout, lint, norn-var, ootb. Two were red, and neither is in a file this stage changed:
- tests/reads-headers.test.mjs: "every test that starts the CLI ... has a header" lists tests/controller-todo-thread.test.mjs.
  Cause: S4's commits 3d0ea3f2 / 0e282bb9 added a `norn rec list` spawn to that test with no `// reads:` header. That red was on
  the branch before S5. The fix is one header line under the file's comment header:
  `// reads: engine/lib/qthread.mjs, engine/lib/qshown.mjs, engine/lib/mcp.mjs` (the modules `rec list` drives beyond norn.mjs,
  which is a hub and may not be named). Norn's scope hook REFUSED the edit, because the file is outside S5's Scope. Not changed.
- tests/supervisor.test.mjs: 2 timing tests failed. "a slow start-time probe" was swept lost with a 3 s staleMs under a
  4.5 s probe delay, and "run start: a lane worktree's part behind main's contract" gave `timeout waiting`. Neither touches
  ownerAsks or questionsFor. They look like load reds (lane-truth took 299 s on this machine during the same run).
  NOT VERIFIED: the rule is one rerun alone (docs/TESTING.md T4), and the scope hook refused it because the run's test budget
  (3 min) is spent.
Next step: a run whose Scope holds tests/controller-todo-thread.test.mjs (or the controller by hand) adds the header line above
and reruns tests/reads-headers.test.mjs and tests/supervisor.test.mjs alone. S5's own commits f9c7e0dd / 80ee90f1 / a41ce5b3 stand.

## STOPPED: Done check needs tests/controller-todo-thread.test.mjs (S4's file, outside S5 Scope) to get a `// reads:` header; supervisor.test.mjs reds look like load reds, not rerun (test budget spent)
