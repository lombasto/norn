# Norn / lane `usage-context` / stage S7a: the per-model split on the run's end record; the right main model

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Time budget: 120 min.

## Read (line ranges, never whole long files)

- ~/dev/sdd-codex-reviews/usage-context/PLAN-effort.md: section 4, S7a (about lines 206-218); section 1.4 and 3.2.
- DEC-a-914 (`norn rec show DEC-a-914`): the plan review's finding. A run billed on several models puts every model's token and
  dollar columns under that model's own `models` entry; the main-model key is only the run's outcome / routing key.
- `engine/lib/harness/claude.mjs` (`endData`), `engine/lib/records.mjs` (the `base` run event, near line 360),
  `engine/lib/migrate.mjs`, the `migrate` verb in `engine/bin/norn.mjs` (find the ranges with Grep).

## Stop rule

The summed models' $ differs from `total_cost_usd` by more than 0.5 % on more than 1 % of runs: `modelUsage` is not a full
split. Stop (`norn done --outcome stopped --why ...`) with the numbers.

## Checklist

1. `endData` writes `models: { <canonicalModel>: { usd, input, cache_read, cache_create, output, thinking } }`; `model` is the
   entry with the largest `costUSD`. Red-first: "a final whose modelUsage lists Haiku first and Opus with the larger $ records
   model claude-opus-5-5 and both rows", each row holding its own tokens.
2. `records.mjs` folds one `models` run event.
3. `norn migrate --run-models` appends `models` once to each ended run from its final JSON; a run with no final gets none.
   Red-first: "the migration adds models to an ended run once, never twice".
4. Real check, read-only (a copy of the state, never the live one): on sappers (30 d) every ended Claude run with a final gets
   `models`; the models' $ sum equals `end.cost_usd` within $0.01 per run. Report the numbers.

End: `norn done`, or `--outcome stopped --why`, or `--outcome handoff --handoff-file` (with a `## Read next` list).

Builds on: none
Scope: engine/lib/harness/claude.mjs, engine/lib/records.mjs, engine/lib/migrate.mjs, engine/bin/norn.mjs, tests/adapters.test.mjs, tests/records.test.mjs, tests/migrate.test.mjs
Tests: tests/adapters.test.mjs tests/records.test.mjs tests/migrate.test.mjs
Done: the three test files are green through `norn tests run`, checklist item 4 is measured in NOTES, and the work is committed on the lane branch.
