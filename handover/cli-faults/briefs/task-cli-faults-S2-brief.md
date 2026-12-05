# cli-faults S2: the chat act's collide case id uses the one pattern

Check-in brief (home a). Repo: Norn. Read CLAUDE.md first (no shims, `norn tests run <files>`, never `git stash`, never the full suite / ci-suite - DIR-24). Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md (rule 9).
S1 (RUN-a-2899) added `COL_ID_RE` in engine/lib/collide.mjs, but engine/lib/chatact.mjs (near line 161) still keeps its own `/^COL-\d+$/`, so the chat act refuses a home-prefixed case id (COL-b-n). The S1 resume asked for this and it was not done.
First step: reset the lane branch to origin/main (S1 has landed).
Read first (line ranges only): the collide act in engine/lib/chatact.mjs (around line 150-180); `COL_ID_RE` in engine/lib/collide.mjs; the collide cases in tests/chat-act.test.mjs.
Stop rule: not reproduced red after a real attempt = `norn done --outcome stopped --why`. Budget 30 min.

## Checklist
1. Red-first test: the chat act for `norn collide` finds an open case with a home-prefixed id (COL-b-n).
2. Import `COL_ID_RE` from ./collide.mjs and use it; no second copy of the pattern remains in engine/.
3. Commit and push the lane branch.

End: `norn done`, or `--outcome stopped --why`, or `--outcome handoff --handoff-file` (with a `## Read next` list).

Builds on: none
Scope: engine/lib/chatact.mjs tests/chat-act.test.mjs ~/dev/sdd-codex-reviews/cli-faults/**
Tests: `norn tests run tests/chat-act.test.mjs`
Done: the chat act accepts COL-<home>-n through COL_ID_RE, with a red-first test; covering tests green; committed and pushed.
