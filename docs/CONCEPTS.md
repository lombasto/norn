# Norn concepts

## Version

Norn's version is one line in `engine/VERSION`, in semver form (`major.minor.patch`). `norn version` (or `norn --version`) prints it with the checkout's short commit sha and commit date. The dashboard shows it as `v<version>` at the top right of the header, right of the cog. The hover text gives the sha and date. The dashboard shows the code it started with, so after a pull it marks "update" until you restart it.

- **Patch** (`0.1.0` to `0.1.1`): a fix with nothing new to learn. Only the owner bumps it, for a fix they want to name (one another home must pull). Lanes leave it alone, because the sha already tells two checkouts apart.
- **Minor** (`0.1.0` to `0.2.0`): a feature the owner can see or use: a page, a command, a setting, a new behaviour. The lane that ships it bumps minor in its own pull request. Any other change leaves `engine/VERSION` alone.
- **Major**: `0` while Norn is a beta and its formats (records, policy, state files) may still change without a migration. `1.0.0` is the owner's call, the day those formats are promised to stay readable.

Norn has no tag and no release step, and nothing bumps the version automatically. The pull request that changes `engine/VERSION` is the release.

## Pictures and benchmark pairs (orders)

Norn's chat has no raw shell, so it orders pictures and benchmark pairs: `norn_order` queues ONE runner run that runs the project's own command. The commands are keys of `project.json`: `tools.pictures` and `tools.bench_pair`, each `{ "cmd": ..., "timeout_min": 30, "out": "out/owner" }`. There is no default command: a project without the key refuses the order and the refusal names the key to set. `cmd` is a string or an argument list; `out` is the folder the command writes into (required for pictures).

- A picture order names a question and, per option, the folder to run in (default the project root) and extra arguments. A bench pair names two folders, A and B, and runs the same command line on each.
- Norn writes the run's brief from `engine/prompts/ORDER-PICTURES.md` or `ORDER-BENCH-PAIR.md`: the command, its time limit, the project's GPU lock (`gpu_lock_file`: wait while it exists, hold it while the command runs) and the QUIET rule. Each order has its own lane (`shots-<time>`, `pair-<time>`) and notes folder. The outputs land there, in Norn's state, never in a repository and never committed.
- When the run has ended, `norn_order` with `attach: RUN-n` reads the outputs once. Each option's pictures (`<notes folder>/<option>/`) go onto that option of the question, and the Inbox card draws them. A pair's `pair.json` gives both numbers, and they are recorded only when both sides ran the order's exact command line. The numbers are also said in the question's thread.

Orders are recorded in `<state>/orders.jsonl`: `queue` (run, kind, question, lane, command line, folders) and `attach` (the pictures or the two numbers).

## Deploy

A project can have a deploy step: `deploy: { "cmd": ..., "when": "landing" | "order", "timeout_min": 30 }` in its `project.json`. There is no default command. A project without the key never deploys, and the dashboard says nothing about deploys for it.

- `cmd` is a string, which runs through the shell, or an argument list such as `["bash", "deploy-vps.sh"]`, which runs without one. It runs in the project root. The variable `NORN_DEPLOY_COMMIT` holds the commit being deployed.
- `when: "landing"`: after a landing, when main's tip (as the tick last fetched it) is a commit no deploy has had yet, the tick starts one deploy of it. The first tick that sees the step only arms it at the current tip, so turning the step on does not deploy what is already on main. One deploy runs at a time.
- `when: "order"`: only `norn deploy --run` deploys. From the chat, `norn deploy --run` is a card you approve.
- `timeout_min` (default 30): past it, Norn stops the process tree it started and records the deploy as timed out.

Every deploy is recorded in `<state>/deploy.jsonl` with its commit, result (`ok`, `failed` or `timeout`), exit code and log (`<state>/logs/deploy/<id>.log`). A deploy that fails mails the controller once. Norn never retries it by itself: the next landing deploys its new commit, or you order one with `norn deploy --run`. `norn deploy` lists the step and the last deploys. The Workers row of the picked project says `deployed <sha> <age>` or `deploy failed`.
