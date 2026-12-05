# tick-speed S1b: tests/gate.test.mjs follows the tick's new phase line

Check-in brief (home a). Repo: Norn, lane worktree ~/dev/sdd-codex-tick-speed, branch of S1 (HEAD d4e26fb4). Read CLAUDE.md first (no shims, `norn tests run <files>`, never `git stash`, never `node --test tests/`, never the full suite / ci-suite - DIR-24). Ruling: Q-a-172 option A.

## Read
- ~/dev/sdd-codex-reviews/tick-speed/NOTES.md, sections "Phase line" and "Files outside the brief's Scope" only.
- tests/gate.test.mjs lines 190-215.

## Checklist
1. Change the assertion at tests/gate.test.mjs:205 to the line NOTES gives (the skip, then the tick's phase line); keep it as strict as before.
2. Run the covering tests; all green.
3. Commit, push the branch, append to NOTES ending READY TO MERGE <sha>.

Scope: tests/gate.test.mjs ~/dev/sdd-codex-reviews/tick-speed/**
Tests: `norn tests run tests/gate.test.mjs tests/tick-phases.test.mjs tests/tick-fill.test.mjs`
Done: the three files are green, the change is committed and pushed, NOTES end READY TO MERGE <sha>.

Stop rule: another file must change = stopped, naming it. Time budget: 20 min; 2x = stop. End: `norn done` (or `--outcome stopped --why W`, or `--outcome handoff --handoff-file F` with a `## Read next` list). Final message <= 5 lines.
NOTES: ~/dev/sdd-codex-reviews/tick-speed/NOTES.md
