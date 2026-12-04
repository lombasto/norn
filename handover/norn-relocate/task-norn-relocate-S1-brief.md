# Norn / lane `norn-relocate` / S1: `norn relocate` moves a Norn install to a new folder

Directive DIR-a-113, roadmap item RM-a-111. Agent: implementer.

## Why

On home a, the Norn checkout still sits in `~/dev\sdd-codex`, an old name; the repo is `owner-org/norn`. The
owner wants it at `~/dev\norn`. A plain folder rename breaks the install. Build the command that moves it
correctly, for any user. The controller runs it on this machine afterwards; this run does NOT move the live checkout.

## Start

- Notes: `~/dev/sdd-codex-reviews/norn-relocate/NOTES.md` (create it). End with `norn done` (`--outcome
  stopped --why` / `--outcome handoff --handoff-file`; a hand-off needs a `## Read next` list).

## Read (find them; read only what you need)

- How `norn setup` writes the PATH shims (`~/.local/bin/norn`) and `local/machine.json`, and how `norn project new`
  records a project's paths (`norn-projects/<name>/project.json`).
- Every other place an absolute path to the Norn checkout is stored on disk: budget / caps files, `.claude` hook settings
  that Norn writes, lane worktree paths (`<checkout>-<lane>` siblings, git's own worktree records), the scheduler entry
  (`norn sched`), the dashboard's launcher. Grep for how the checkout root is derived (`META_ROOT`, `engine/bin`).

## Checklist

1. `norn relocate --to <dir>` prints a dry run by default: every file and record it would rewrite (old -> new), every
   worktree it would move or repair, the folder rename itself, and the Claude Code memory folder the user should move
   (`~/.claude/projects/<mangled old path>` -> `<mangled new path>`; printed, never moved by Norn). `--apply` does it.
2. Refused while any run of any project on this machine is running or a tick holds the lock; the message names them.
   Refused when the target exists.
3. Lane worktrees: keep their folder names unless `--rename-worktrees` is given (then `<old base>-<lane>` ->
   `<new base>-<lane>`); either way `git worktree repair` leaves every one valid. Running a worker's `git status` in each
   is part of the check.
4. After `--apply`, it runs the same checks as `norn doctor` and prints the result.
5. Tests red first (`tests/relocate.test.mjs`) on a temp install built from fixtures (`mkTmp`): dry run lists every path;
   apply rewrites them and leaves no old root anywhere in the rewritten files; refused with a running run; worktrees valid
   after the move. Document it in SETUP.md (one short section).

## Limits

- Do not run `--apply` against this machine's real install, and do not move `~/dev\sdd-codex`. The
  controller does that after the merge.
- No compatibility shim for the old path (no redirect, no symlink left behind): CLAUDE.md "No compatibility shims".
- Stop rule: if a stored path cannot be found from the install itself (only from a user's shell profile), print it as a
  manual step instead of guessing, and note it. Time budget 2.5 h.

Scope: engine/lib/relocate.mjs engine/bin/norn.mjs engine/lib/setup.mjs engine/lib/machine.mjs SETUP.md tests/relocate.test.mjs tests/helpers/** ~/dev/sdd-codex-reviews/norn-relocate/**
Tests: tests/relocate.test.mjs
Done: norn relocate --to D dry-runs every rewrite, worktree repair and the memory-folder hint; --apply moves a fixture install with no old path left and every worktree valid; refused while a run runs or D exists; tests prove it; SETUP.md documents it
