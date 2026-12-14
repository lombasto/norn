# Task buildprune BP1: a lane's build output does not outlive its work

12-12: Sappers' 89 lane worktrees held 1.1 TB, nearly all Rust `target/` folders (10-20 GB each); the drive fell
to 7 GB free and the controller deleted 63 idle lanes' build folders by hand (705 GB free after).
Fix at the root, project-agnostic: a project names its build-output folders per worktree (project.json, e.g.
`worktree.build_dirs: ["target"]`; Node's node_modules likewise). Norn removes them from a lane's worktree when the
lane goes idle (its run ended and nothing is queued or paused on it) for longer than a policy age, and also keeps
the sum under a policy disk budget, oldest idle lane first, never a lane with a live, queued or paused run, never
anything but the named folders. `norn doctor` and the digest show the space lanes hold and what was pruned.
Tests on fixture worktrees: idle and old pruned; live, queued, paused kept; the budget order; only named folders.

Scope: engine/lib/ engine/bin/cmd/ engine/schema/ tests/ docs/

Ready.
Tests: `norn tests run --changed`
Done: prune by age and budget, the digest/doctor line, tests green, docs, PR opened.
