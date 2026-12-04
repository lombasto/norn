# Norn / lane `usage-context` / stage S7plan: usage by model, model version and effort (audit and staged plan)

Agent: planner. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Opus xhigh. Window: standard. NOTES ONLY: no code, no commit.

Written by the Sappers controller chat on the owner's words of 2026-12-02 (CST):
- about 1:44 PM: "we need norn to measure by model effort as that also drives cost, sometimes considerably."
- about 1:52 PM: "Get some norn lanes going so we accurately track usage by model, model version, and effort in addition to
  all those other metrics like context bloat etc".
The request as filed: `norn mail list --to role:controller --project ~/dev/norn-projects/norn/project.json`,
MAIL-a-542 (read it whole; MAIL-a-523 and MAIL-a-524 are this lane's PLAN R1).

## Read first

1. ~/dev/sdd-codex-reviews/usage-context/PLAN.md: section 0, section 3 (the stages S1 to S6 and which lanes share
   files), section 5. This stage adds to that plan; it does not rewrite it.
2. By line range, found with grep: `engine/lib/usage.mjs` and `engine/lib/cost.mjs` (the per-lane / stage table, the top
   spenders, WEIGHTS), `engine/lib/status.mjs` lines 215-245 (the Usage section: by model family), `engine/lib/guard.mjs`
   (peers are "worker / implementer / high"), where a run's model and effort are recorded (the queue event's `data.model`,
   `data.effort`; `runs.mjs`), and what a run's final result JSON holds (`modelUsage`: the canonical model, `contextWindow`,
   `thinkingTokens`; `usage.output_tokens_details.thinking_tokens`).
3. Lane dyn-effort's PLAN-R2 (~/dev/sdd-codex-reviews/dyn-effort/): what it already measures or predicts per
   model / effort / window, so nothing is built twice.

## What the owner wants to be able to read

For the plan week and the last 7 days, per project and for the account, WITHOUT a hand-written script:
- usage by MODEL (the full id, not only the family), by MODEL VERSION (a family's versions apart: e.g. Opus 5.5 against an
  older Opus; the 1M-window form of a model apart from its standard form), and by EFFORT (low to max), and the cross of them;
- for each cell: runs, pieces of work, turns, cache reads, cache writes, output tokens with THINKING tokens apart, mean
  context per turn, hand-offs and stops, ~plan %, and the cost per finished piece of work and per merged one;
- the per-model weekly limit beside the all-models one (Fable's meter this week ran about 3.3 times the all-models rate per
  token: 6.8M against 22.7M cache reads per 1 %), with a stale or missing per-model calibration flagged (PLAN R1 1.5);
- the controller and other hand-run chat sessions in the same tables (PLAN R1 S1 counts them; say what S1 must record so
  model, version and effort are known for them: a hand-run session's effort may not be in its transcript: find out, do not guess);
- where one lane / stage kind ran at two efforts or two models, the two side by side, so a routing rule is judged on
  measurements;
- "all those other metrics" kept beside them in one place: standing context at turn 1, context producers (tool output by
  class, PLAN R1 S2), hand-off churn, stage size in turns.

## Checklist

1. The audit, with file:line: what Norn records today per run and per session of model id, version, window, effort, thinking
   tokens; what `norn usage`, STATUS and the dashboard show of it; what is recorded but not shown; what is not recorded at all.
2. Measured on this machine's state (read-only; `norn usage --json`, the run records, final result JSONs): one table of the
   plan week by model x effort for sappers, made by a throwaway script kept in the lane's evidence folder, so the plan's
   numbers are real and the owner has a first answer today. Name what could not be measured and why.
3. The options (the proper one first, every real alternative): where the breakdown lives (usage.mjs's table, STATUS, a
   dashboard view: mind the page rule of 3 or 4 views), how versions are keyed, how thinking tokens are priced in WEIGHTS.
4. The staged plan: each stage small (one implementer run inside about 60 requests, PLAN R1's own finding), red-first tests,
   its Scope, what it waits on (usage-priced S1 shares cost.mjs / status.mjs / usage.mjs; dyn-effort shares the picker), a
   kill number. Say which stages can start before usage-priced S1 lands.
5. Owner questions written as owner-only questions, each ONE question, none answered; filed if your role may, else left as a
   script beside the plan with the reason.

Builds on: usage-context PLAN R1
Scope: ~/dev/sdd-codex-reviews/usage-context/**
Tests: none - a plan stage changes no code
Done: ~/dev/sdd-codex-reviews/usage-context/PLAN-effort.md holds the audit with file:line, the measured model x effort table of the plan week with its script in evidence/, the options, and a staged plan whose stages name Scope, tests, waits and a kill number; owner questions are filed or scripted, none answered.

Tests: none to run beyond a read-only check that the evidence script runs (`node <script>` prints the table).
Stop rule: if a number the plan needs is recorded nowhere (for example a hand-run session's effort), say so with the file you
looked in; do not estimate it. Long command output goes to a file; print only the tail.
Time budget: 120 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/usage-context/NOTES-S7plan.md
