# task MERGE header-agents - merge norn/a/header-agents into main in its own merge worktree (NORN-WATCH S2 MERGE stage; written by `norn merge-brief`)

You are the merge worker for lane header-agents of project norn. The check-in never merges; you do, on evidence.
Branch norn/a/header-agents, worktree ~/dev/sdd-codex-header-agents. YOUR merge worktree: ~/dev/sdd-codex/state/norn/mq/merge-header-agents (detached at main; Norn made it for this run and
removes it when the run ends). Other merges run beside you in their own worktrees: never write in ~/dev/sdd-codex (the owner's
checkout). main only takes a pull request: `norn merge-land` opens it and GitHub merges it when its checks pass (auto-merge); you never merge or push main.
Norn: node "~/dev/sdd-codex/engine/bin/norn.mjs". NOTES ~/dev/sdd-codex-reviews/header-agents/MERGE-NOTES.md (durable, outside every worktree); end with `node "~/dev/sdd-codex/engine/bin/norn.mjs" done` (or `node "~/dev/sdd-codex/engine/bin/norn.mjs" done --outcome stopped --why "<why>"`): your outcome. A merge run never hands off: what you cannot finish, abort the merge and end stopped.
Never force-push main, never push main by hand, never rewrite main, never loosen a test. A conflict you cannot resolve
with the lane's intent = STOPPED.

1. `git -C ~/dev/sdd-codex-header-agents fetch origin` and `git -C ~/dev/sdd-codex-header-agents rebase origin/main` (conflicts: resolve keeping both sides'
   intent; else STOPPED). Push the rebased branch (`git -C ~/dev/sdd-codex-header-agents push --force-with-lease origin norn/a/header-agents` is the ONE
   allowed lease push: the lane's own feat/* branch, never main).
2. SUITE SKIPPED (project policy merge.suite = skip): never the full suite (the project's merge gate `node engine/bin/ci-suite.mjs`): it runs in CI and after a merge batch, and Norn refuses it in a run. If step 1's rebase had conflicts, run
   only the test files of the conflicted areas in ~/dev/sdd-codex-header-agents (the project's own runner on one test file at a time; name them); a red there = `norn done --outcome stopped --why "red in a conflicted area"`, nothing merged. A clean rebase runs no test
   (the smoke of step 4 always runs).
   Then the TESTS CHECK (advisory, never a merge block): `node "~/dev/sdd-codex/engine/bin/norn.mjs" tests check --project norn --base origin/main --repo ~/dev/sdd-codex-header-agents`;
   copy its lines into NOTES and go on whatever it finds.
3. SHOTS AFTER (project policy merge.shots = after): take offscreen screenshots of every changed dash / UI view with `norn shot` (`node "~/dev/sdd-codex/engine/bin/norn.mjs" shot <url> --out <png> [--phone] [--theme dark]`; never start a browser by hand) from ~/dev/sdd-codex-header-agents into ~/dev/sdd-codex-reviews/header-agents/shots/ (never a gitignored folder of a worktree), then merge on evidence (suite + smoke + shots); the owner sees them in the notice of step 6.
4. `git -C ~/dev/sdd-codex/state/norn/mq/merge-header-agents fetch origin`, `git -C ~/dev/sdd-codex/state/norn/mq/merge-header-agents checkout --quiet --detach origin/main`, then
   `git -C ~/dev/sdd-codex/state/norn/mq/merge-header-agents merge --no-ff -m "merge: norn/a/header-agents (header-agents)" origin/norn/a/header-agents`, then `node "~/dev/sdd-codex/engine/bin/norn.mjs" smoke` in ~/dev/sdd-codex/state/norn/mq/merge-header-agents.
   A conflict you cannot resolve = `git -C ~/dev/sdd-codex/state/norn/mq/merge-header-agents merge --abort`, STOPPED; a red smoke =
   `node "~/dev/sdd-codex/engine/bin/norn.mjs" done --outcome stopped --why "smoke red, no PR opened"` (main was never touched).
5. Green smoke: open the PR - `node "~/dev/sdd-codex/engine/bin/norn.mjs" merge-land --project ~/dev/norn-projects/norn/project.json --worktree ~/dev/sdd-codex/state/norn/mq/merge-header-agents --branch norn/a/header-agents`. It pushes nothing to main: it opens (or finds open) the pull request of the lane
   branch to main and records it on the deliverable.
   - exit 0 `PR OPENED <url>` / `PR ALREADY OPEN <url>` (one line per branch): done.
   - exit 3 `NOT OPENED <branch>: <why>`: `node "~/dev/sdd-codex/engine/bin/norn.mjs" done --outcome stopped --why "<its words>"`.
   GitHub merges the PR when its checks pass (auto-merge; off or refused: the owner merges it); never merge or push main yourself.
6. Notify the owner (`node "~/dev/sdd-codex/engine/bin/norn.mjs" notify --class merge --title "PR norn/a/header-agents" --body "<PR url>, suite skipped (policy merge.suite = skip), conflicted-area tests <the test files run, or none> + smoke green"`; then send up to 3 key shots (the changed views, dark first) as attachments, one `node "~/dev/sdd-codex/engine/bin/norn.mjs" notify --class merge --title "<view>" --file <shot>` each - the phone cannot open a local path; the shots folder path may follow in the body).
   Write NOTES: the PR url, the tested merge sha, the merge-land line, suite skipped (policy merge.suite = skip), conflicted-area tests <the test files run, or none> counts + named reds, smoke result, shots paths; end with `node "~/dev/sdd-codex/engine/bin/norn.mjs" done`.

<!-- meta-merge {"mode":"rebase","lane":"header-agents","branch":"norn/a/header-agents","worktree":"~/dev/sdd-codex-header-agents","merge_wt":"~/dev/sdd-codex/state/norn/mq/merge-header-agents","repo":"~/dev/sdd-codex","slots":2,"main_branch":"main","remote":"origin","notes":"~/dev/sdd-codex-reviews/header-agents/MERGE-NOTES.md"} -->
