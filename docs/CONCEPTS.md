# Norn concepts

## Version

Norn's version is one line in `engine/VERSION`, in semver form (`major.minor.patch`). `norn version` (or `norn --version`) prints it with the checkout's short commit sha and commit date. The dashboard shows it as `v<version>` at the top right of the header, right of the cog. The hover text gives the sha and date. The dashboard shows the code it started with, so after a pull it marks "update" until you restart it.

- **Patch** (`0.1.0` to `0.1.1`): a fix with nothing new to learn. Only the owner bumps it, for a fix they want to name (one another home must pull). Lanes leave it alone, because the sha already tells two checkouts apart.
- **Minor** (`0.1.0` to `0.2.0`): a feature the owner can see or use: a page, a command, a setting, a new behaviour. The lane that ships it bumps minor in its own pull request. Any other change leaves `engine/VERSION` alone.
- **Major**: `0` while Norn is a beta and its formats (records, policy, state files) may still change without a migration. `1.0.0` is the owner's call, the day those formats are promised to stay readable.

Norn has no tag and no release step, and nothing bumps the version automatically. The pull request that changes `engine/VERSION` is the release.

## Harness capabilities

To move a hand-run controller into the dashboard chat, see [Carry a hand-off into chat](CARRY.md).

`norn executors --caps` describes the CLI's switches. A `resume_style` of `flag` does not mean Norn automatically reopens a worker's conversation.

A preset (`engine/presets/<name>.json`) is the data of a CLI executor. Norn can discover its models before a project lists it, but starts work with it only when the project lists it and Norn finds its program. Two fields help Norn find the program and its models:

- `install_dirs`: the folders its installer uses (`{home}` is the home folder). Norn looks there after PATH, so a process started before the install still finds the program.
- `model_list`: how the CLI lists the models this login is offered. It holds the `args`, a `line` pattern whose group is a model id, and a `default` pattern for the default's line. `norn doctor` and `norn models refresh` ask each installed preset CLI that has one. `norn models` prints its list beside the harness lists.

The Grok preset's `switches` turn off the 13 external compatibility settings for each process. Only the listed Grok switch names and the literal string `"0"` are allowed in a preset. To turn one back on for an executor, set e.g. `"env": { "GROK_CLAUDE_RULES_ENABLED": "1" }` on its project entry. This does not isolate the session: user plugins can still supply MCP servers, hooks and skills, and shared user skills can still appear.

Grok `ro` allows only file reads, text search and directory listings. On Windows there is no file isolation: a read-only session can read any file the user can read. `no-tools` allows one reader and then removes it because an empty `--tools` argument did not disable tools in Grok Build 2.0.21. Both modes explicitly remove the MCP tools that survive `--tools`. This limits what the model can call, not what a plugin or hook can do independently.

The tick refreshes the lists daily, or sooner if it finds an installed preset with `model_list` and no source row. A failed request counts as a row and keeps the last good list. The tick waits at least 30 minutes between starts.

For a preset, the work-class row must name the project executor, not `auto`. Its model must be blank, the entry's own model or an id on that preset's stored list. Otherwise Norn ignores the whole row, including effort. Each explicit flag wins over its cell. A blank cell uses the entry's value or the default.

Once Norn has stored ids for a preset with `model_list`, `--model` must name one of them or the entry's own model. An old list still counts, even if the latest refresh failed. Without a list Norn leaves the check to the CLI.

For Antigravity, `agy --resume` takes a conversation ID (`--conversation` in the [recorded help](../tests/fixtures/help/agy.txt)). A fresh `agy` run starts without a Norn-assigned session ID. Norn records the CLI's `conversation_id`, when present, as `agy_session` on the run's end record. This is telemetry: the supervisor does not use it to resume a session. A hand-off passes the brief and hand-off file to a fresh worker. A Done or Slop correction passes the findings, without promising the previous conversation.

Codex can run workers and scheduled check-ins, but not the dashboard chat (`chat: none`). Its worker feed reads the rollout or the run log. The separate `chatEvents` parser handles a [recorded quota refusal](../tests/fixtures/chat/README.md) replayed in `tests/chat-events.test.mjs`. That fixture covers no successful turn, and the adapter has no command to start a chat.

A preset or a project's CLI entry can also hold the dashboard chat when it has a `chat` block: how its CLI starts for one message (`new`, `resume`), how its output is read (`events`), and how the role pack and the Norn MCP server reach it (`system`, `mcp`). Its `caps.chat` says `turns` or `cold`. Of the shipped presets only `grok` (Grok Build) has one: an entry such as `"grok-astra": { "preset": "grok", "model": "gpt-6.3-astra" }` can take the chat seat, one process per message, its session resumed with `-r`. Its `caps.chat_tools` is `none`, so it takes the seat only while Settings › Chat raw shell is on. Grok Build gets the role pack as `AGENTS.md` and the Norn server as `.mcp.json` in the chat folder, and the hub removes both when another executor takes the seat. Its command passes `--trust`, which marks the chat folder trusted in Grok Build's own user settings (without it the CLI does not start a server from that folder). The [recorded lines](../tests/fixtures/chat/README.md) are replayed in `tests/chat-events.test.mjs`.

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

## Build folders of idle lanes

A lane's worktree stays on disk after its last run, and so does its build output (a Rust `target/` can be 10 to 20 GB per worktree). A project can name its build folders in `project.json`: `"build_dirs": ["target", "web/node_modules"]`, paths relative to a worktree's root. Without the key, or with an empty list, nothing is ever removed. Norn guesses no folder name. Each entry must be a plain relative path: segments of letters, digits, `.`, `_` and `-`, joined by `/`. An absolute path, a drive letter, a backslash, a `.` or `..` segment, an empty segment, a `*` or `?`, or a `.git` segment in any letter case is refused, with the entry named, and the command removes nothing.

`norn lane prune [<name>] [--apply] [--json] [--as <role>] --project <project.json>` lists, for each lane worktree that lane records name, each named folder that exists, with its size and whether it would go or why it stays. It changes nothing. With `--apply` it removes the folders that would go, after it checks each lane again. Each removal is one line in `<state>/buildprune.jsonl` (time, lane, entry, bytes, who ran it). Who ran it is `--as <role>`, else `META_ROLE`. With neither, the command is refused, a look too: there is no default role. If a folder holds a file in use, it is left partly removed: its row gives the error code, the other folders are still done, and the exit code is 1.

What is never removed:
- the project's own checkout (its `root`) or the merge queue's worktree, even when a lane record names it
- a repository's own checkout (its `.git` is a folder, where a lane worktree's is a file), or a folder with no `.git` at all
- any folder of a lane whose state is not one of `idle`, `finished`, `parked`, `waits-you`, `stopped`, `failed`, `off-main` or `archived`. A lane that is running, starting, queued, paused, landing, new or of another home stays, and so does a lane in a state added later or a lane whose state is not known.
- any folder of a lane with a run that has not ended (queued, held, starting or running), whatever its heartbeat. The row names the run and its state.
- any folder of a lane whose newest run started or ended less than 15 minutes ago (the quiet time: a hand-off, a resume or a landing may follow), or of a lane held by a live `norn lane claim`
- a folder that is itself a symbolic link or junction, a folder whose real path is outside the worktree, or a folder with any file git tracks under it, in any letter case. A link inside a removed folder is unlinked, and what it points to is not touched.
- anything outside a lane's worktree

The tick does the same by itself, once an hour, with one more rule: the lane's idle age. A lane is idle since the newest start or end of its runs, or, with no run, since its lane record was made. The tick removes a lane's named folders only when every rule above lets them go and the lane has been idle for `policy.build_prune.idle_hours` (default 24) or more. A lane whose age is not known keeps them. With `0` the tick removes none, and `norn lane prune --apply` still works, with no age rule. Each removal is a line of `buildprune.jsonl` by `tick`. One pass stops starting new folders after 2 minutes. The next tick goes on from the first lane that pass did not reach (`<state>/buildprune.next`) and wraps around to the first lane. `norn doctor` prints one line per project that names `build_dirs`: the folders, the age in force, and the count and bytes removed in the last 7 days. The look ends the row of a folder that would go with the lane's idle age, for example `(idle 51 h)`, and `--json` gives it as `idle_h`.

## What Norn removes from the disk

Work leaves files behind: a finished lane's worktree is 10 to 200 MB, a snapshot of the code graph 2 MB, a set of checkers 50 MB. Once an hour the tick starts a clean-up pass in a process of its own. `norn clean --project <project.json>` shows what that pass would remove and what stays, each with its size and the reason. It changes nothing. `norn clean --apply [--as <role>]` removes it at once. Who ran it is `--as <role>`, else `META_ROLE`. With neither, it is refused. `--only <step>` runs one step.

The first pass on a project removes nothing. It sends one notice with the size, and the removals start a day later. Each removal writes a line to `<state>/clean.jsonl` before it and one after it, with the lane, the branch and its commit. A pass takes nothing new after 10 minutes, and the next one goes on. `norn doctor` prints one line per project: the last pass, and what went in the last 7 days.

**`worktrees`**: a lane's worktree (a folder under `<state>/wt`) goes `policy.clean.worktree_days` days (default 1) after the lane is archived, whoever archived it. With `0` it stays for good. The branch always stays, so `git worktree add <folder> <branch>` brings the folder back. The folder stays when one of these holds:
- a lane that names it (by its name, its record, or a run that worked there) is not archived, was archived less than that ago, or has a run that has not ended; or no lane record names it
- it is locked (`git worktree lock`), or a run is about to work in it
- it has uncommitted changes, a merge or a rebase under way, or commits that are not on main
- it has an ignored file that no build makes again. Git deletes those with the worktree and says nothing. `node_modules`, `target`, `.venv`, `__pycache__`, `dist`, `build`, `coverage` and the like are made again, and so are the project's `build_dirs`
- its work was ruled dropped

The check-in's digest lists each worktree that holds such changes, commits or files as work at risk. A folder git no longer lists goes only when Norn itself had begun to remove it. A link under `<state>/wt` is left alone, and a link inside a removed folder is unlinked, never followed.

**`lane-temp`**: a run does not work in the machine's temp folder. Its `TEMP` and `TMPDIR` name its lane's own folder, `<temp>/norn-lanes/<project>-<id>/<lane>`, which all runs of the lane share. A check-in has one of its own. The scope hook lets a run delete what is in it. The folder goes when no run of the lane is live and one of these holds:
- its lane was archived `policy.clean.worktree_days` days ago, or one day ago when that setting is `0`
- it is a check-in's, or belongs to a run of no recorded lane, and the last such run ended that long ago
- no lane and no run has its name, and nothing was written in it for 14 days

A git worktree somebody made in it is judged like a lane's worktree, and keeps the folder while it holds work. A program that still works in the folder keeps it whole. `TMP`, and with it Git Bash's `/tmp`, stays the machine's: every Git Bash on the machine shares one `/tmp`, that of the first one started. What must outlive the lane goes in its NOTES folder.

Once a day the pass also takes what Norn makes again when it is needed, what a killed process left, and what only grows:
- **`graph`**: files of the code graph in an older format, its snapshots past the newest 40, and the facts no kept snapshot needs. A commit asked for later is read again.
- **`partial`**: half-written files in the state folder, a day old or more.
- **`logs`**: the older half of a log over 5 MB: the tick's, the kills, the notices, the merge queue's, the backup's, and the dashboard's load times. The load times of a port nobody used for 14 days go whole. A record is never cut.
- **`builds`**: programs built from older sources of Norn's Rust helpers, 14 days after a newer one was built; cargo's build folders when nothing was built in them for 14 days.
- **`tools`**: the checkers' installs of an older lock file after 14 days, and the folders of checks that were killed.
- **`temp`**: folders in `<temp>/norn` that nothing touched for a day and no process names.
- **`git`**: git's own housekeeping (`git maintenance run`) in the project's repository, once it has 6,700 loose objects or more than 50 packs, git's own limits. Git starts it by itself at the end of a commit or a fetch. Cut there by a time limit, it leaves a lock, and from then on it never runs again. So the git of Norn and of its runs starts none, and this step does it, with 30 minutes to finish. It also removes such a lock after a day. As always with git, a commit that no branch, tag or log has named for two weeks may go.

`builds`, `tools` and `temp` belong to the machine, not to one project: the first project's pass of a day takes them for all.
