# cli-faults S1: requeue keeps every --after and re-points dependants; collide allow takes COL-<home>-n

Check-in brief (home a). Repo: Norn. Read CLAUDE.md first (no shims, `norn tests run <files>`, never `git stash`, never the full suite / ci-suite - DIR-24). Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md (rule 9).
Reports: MAIL-a-619 (Sappers controller), MAIL-b-428 (home b controller).
Facts as reported (not checked by the check-in):
- `norn requeue RUN-n` withdraws RUN-n and queues a new id, but queued runs waiting on `run:RUN-n:merged` kept the old id and never started (Sappers: waiters on RUN-928, RUN-944, RUN-946, RUN-947). The usage line of requeue says dependants are rewired.
- `norn requeue` given two `--after` flags kept only the last.
- `norn collide allow COL-b-287` says `no case`: the id pattern takes COL-n only.
Read first (line ranges only): `requeueRun` and `afterOf` in engine/lib/runs.mjs; the flag parsing and the requeue verb in engine/bin/norn.mjs (around line 570); the collide allow verb (around line 2470-2490).
First step: bring the lane branch up to origin/main.
Stop rule: a fault that does not reproduce red-first after a real attempt is reported in NOTES with what was tried; if none reproduces, end `norn done --outcome stopped --why`. Budget 90 min.

## Checklist
1. Red-first test: a requeue re-points every queued run's after list from the old id, for each condition kind (`:merged`, `:ended`, `:done`, `:reviewed`) and across projects if a waiter can live in another one.
2. Red-first test: `norn requeue` and `norn run --queue` keep every `--after` given.
3. Red-first test: `norn collide allow` accepts a home-prefixed case id (COL-b-n).
4. Fix each cause; one id pattern and one flag reader, no second copy.
5. Commit and push the lane branch.

## Resume after RUN-a-2860 (its commits 804b0ccb, 05d12649 are pushed; keep them, read its NOTES first)
- The Done check failed: tests/reads-headers.test.mjs names tests/cli-faults.test.mjs, which has no `// reads:` header. Add the header naming the engine code its commands drive.
- Item 4 is not complete: engine/lib/chatact.mjs (near line 161) keeps its own `/^COL-\d+$/`. Import `COL_ID_RE` from ./collide.mjs and use it, with a covering test (now in Scope).
- Fault 1 did not reproduce: that finding stands, do not redo it.

End: `norn done`, or `--outcome stopped --why`, or `--outcome handoff --handoff-file` (with a `## Read next` list).

Builds on: none
Scope: engine/lib/runs.mjs engine/bin/norn.mjs engine/lib/collide.mjs engine/lib/chatact.mjs tests/cli-faults.test.mjs ~/dev/sdd-codex-reviews/cli-faults/**
Tests: `norn tests run tests/cli-faults.test.mjs tests/queue.test.mjs tests/collide.test.mjs tests/reads-headers.test.mjs`
Done: the three reported faults are fixed with a red-first test each, or shown not to reproduce; covering tests green; committed and pushed.
