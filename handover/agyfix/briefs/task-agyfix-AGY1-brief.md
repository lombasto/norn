# Lane agyfix, stage AGY1 (P0): an agy implementer run crashes at launch, its prompt lost

From the Sappers controller, 2026-12-05. Opus 5.5 high, implementer.

## The case
Sappers RUN-1301 (executor agy, model gemini-4-neon, effort high, **agent implementer**, lane jewels, stage J3) exited
at once, exit 2. Its log (`state/sappers/logs/jewels-20261205-043403-1b72b1.log`), whole:
  `Error: -p took "--model" as its prompt, so the intended prompt was left as an argument and ignored.`
  `Attach the prompt to the flag (-p='your prompt') and move --model elsewhere on the command line.`
The same project's agy runs with **agent planner** started and finished fine (RUN-1280, RUN-1281, RUN-1285; same
model and effort). So the prompt `-p` gets is empty or missing for the implementer agent (or for this brief), and the
next argument, `--model`, is taken as the prompt.

## The stage
Find where an agy run's command line is built (`engine/bin/cmd/run.mjs`, `engine/lib/launchargs.mjs`,
`launchpolicy.mjs`, the agents in `engine/agents/`) and why the implementer's prompt is empty there; mend it so the
prompt is always attached to `-p` (as agy asks: `-p=<prompt>` or the prompt right after `-p`) and an empty prompt is
refused before launch with a plain message, never sent. Tests: the agy command line for each agent (planner,
implementer, runner) carries a non-empty prompt bound to `-p`; an empty prompt is refused. Then say in the notes how a
held agy implementer run is restarted.

Follow sdd-codex's CLAUDE.md (no shims, light tests via `norn tests run`, no git stash, PR via norn merge-land).
Scope: engine/ tests/
Tests: `norn tests run tests/<the files covering launchargs, launchpolicy and the run command>` (`norn tests for <file>`)
Done: the cause named, the mend, tests green, norn done.

**Controller:** this lane was cut from the local branch `fix/workers-box-colors` (one commit ahead of origin/main, 01cbd911, another session's work). Before anything else, rebase your branch onto `origin/main` so that commit is not in your PR; never push or change `fix/workers-box-colors`.

## Cause found (Sappers check-in, MAIL-675) — this supersedes the planner/implementer guess above
RUN-1301's prompt was 8445 chars (a long collision line). `promptArg` (`engine/lib/harness/common.mjs:24`) moves a prompt over 8000 chars to stdin, but `engine/lib/harness/agy.mjs:25` still passes a bare `-p`, which then takes `--model` as its prompt. Mend: when the prompt goes by stdin, agy gets the form agy reads from stdin (or no `-p`); test both sides of the 8000 mark for agy (and check claude/codex harnesses for the same pattern).
