# Norn / lane `header-agents` / S7 round 2: verify the finished work and end DONE

The S7 work is finished (head 1b08734f, NOTES-S7.md, all five checklist items done). RUN-a-2852 and RUN-a-2865 ended stopped only because
tests/dash-nav.test.mjs was outside the Scope. It is inside Scope below (DEC-a-943). Do not end stopped for that again; do not redo the work or the picture.

Read: `~/dev/sdd-codex-reviews/header-agents/NOTES-S7.md` (checklist and "Done check" only). Worktree `~/dev/sdd-codex-header-agents`, branch `norn/a/header-agents`.

## Checklist
1. Confirm the tree is clean; `git fetch origin main`, `git merge origin/main` (no rebase). A conflict only in work S6 already landed takes main's side; any other conflict = end stopped, naming the files.
2. Run the Tests line below with `norn tests run`; all green.
3. Update NOTES-S7.md (State: Scope now holds dash-nav), commit, then `norn done`.

Scope: engine/dash/widgets.mjs engine/dash/css/base.css engine/dash/README.md tests/workers-box.test.mjs tests/workers-why.test.mjs tests/dash-shell-1123.test.mjs tests/dash-nav.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Tests: tests/workers-box.test.mjs tests/workers-why.test.mjs tests/dash-shell-1123.test.mjs tests/dash-nav.test.mjs
Done: branch holds current main, the four test files are green, norn done recorded DONE

Limits: do not touch the live dashboard (port 8737). Stop rule: a red you cannot fix inside Scope = stopped, naming it. Time budget 20 min.
End: `norn done` (`--outcome stopped --why` / `--outcome handoff --handoff-file` with a `## Read next` list).
