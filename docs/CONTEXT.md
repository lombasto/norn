# Context: what a session loads before any work

Every Claude Code session Norn starts (a worker, a merge run, a check-in, the chat) sends a first request that already carries tool
schemas, skills, agent types, MCP servers, hooks, instruction files and the system prompt. That request is turn 1, and every later turn
reads it again from the cache. The Context tab measures it from the runs' transcripts, shows which parts the runs never call, and changes
the launch so they are not loaded. The design is in state/norn/notes/context-breakdown/PLAN.md; this page is how to use it.

## The tab

Context has four views, switched on its title line:

- **Per role**: the measured turn 1 per role (median per session, last 7 days), each role opened into its categories and its items (name,
  source, tokens, share of turn 1, "loaded in N of M", "called in K"), the profile chips (one per launch profile the window's runs used,
  with N and the median) and the card **Loaded, never called**: per role and profile the items at least half the runs loaded and no run
  called, their tokens per run, share of turn 1 and $ per week at API list prices. Rarely called items (in at most a quarter of the runs)
  are listed apart and not counted.
- **Per file**: the instruction files, their loads per day and their tokens.
- **Growth**: the median turn 1 per role and day over 30 days.
- **Check-ins per day**.

Under each role on Per role:

- **The flags** (below), a call for a name that was not loaded first and in red.
- **Since the change**, after a setup change of the role is saved: the fresh runs on the launch after it (grouped by the run record's
  `launch_sig`), their median turn 1 against the median before and the predicted range. Resumed runs keep their first launch's switches:
  they are counted beside it, not in the median. **Undo** writes the launch before back while the change is still in force.
- **Review the setup**: a dialog per role. Pick the launch profile, tick the items to keep, or press **Keep what the runs used** (it needs
  at least 20 ended runs and never drops an item a run called). The preview shows the change in words, the `policy.launch` JSON before and
  after, the predicted turn 1 range and what cannot be switched. Nothing is written before **Save**. A save writes only `policy.launch`
  of project.json and records a "context setup" decision with the launch before and after, their `launch_sig`, the median before and the
  prediction.

Nothing on the tab stores an item's text: the item store (`<state>/context-items/`) and the answers hold names and sizes only.

## The flags

| Flag | When it is open | Where |
|---|---|---|
| Loaded, never called | the role's never-called items are at least 2,000 tokens per run or 10 % of turn 1, over at least 20 runs of the role's current launch (the newest run's profile; the fresh runs of its `launch_sig`) | tab, Inbox, doctor |
| An instruction file of another project | a file loads from a folder above the project's own repository | tab, Inbox, doctor |
| Asked for, not there | a run's main chain called a tool, skill or agent type that its first request did not carry (a dropped item a run needed) | tab (red, with Undo), Inbox, doctor |

The marks are `ADVISE` in engine/lib/ctxitems.mjs (`flagsOf`). The turn-1 marks (under 20k low, under 40k medium, 40k and over high) stay
on the standing table. The safety row `dropped-but-used` stays in Slop; the saving of a lean launch is only the advisory here.

Where a flag shows:

- **Inbox**: one information row per project: the worst role's flag in the title, the others folded, a link to the tab. It asks nothing,
  so it does not count as a need and does not move the badge. It comes from the view the dashboard keeps; before the project's first
  scan since the dashboard started there is no row.
- **`norn doctor`**: one `warn context:` line per flagged role (its worst flag, and how many more), read from the kept view.

## The policy keys (project.json `policy.launch`)

| Key | What it does |
|---|---|
| `roles.<role>` | the launch profile of a role (`worker`, `merge`, `checkin`, `chat`): `full` (the launch as without a profile) or `lean` |
| `profiles.<name>` | a profile's own settings over the defaults (`lean`: `mcp: "norn"`, `user_setup: false`, `dynamic_prompt: false`, `disallowed_tools` Artifact, Workflow, ScheduleWakeup, ReportFindings) |
| `items.<role>.tools_off` | built-in tools the role does not load |
| `items.<role>.agent_types_off` | subagent types the role does not load |
| `items.<role>.skills` | `false`: no skills and no Skill tool |
| `items.<role>.skills_off` | single skills off (a bundled or user skill by its name, an account-synced one as `anthropic-skills:<name>`) |
| `items.<role>.plugins` | the only plugins the role loads (`<name>@<marketplace>`, an organisation plugin as `<name>@synced`) |
| `items.<role>.agents` | user agents passed inline |
| `claude_md_excludes` | instruction files no role loads (every role) |
| `lanes.<glob>` | what a lane's runs get in addition: `mcp_servers`, `plugins`, `skills`, `tools`, `agents` |

A brief can ask for an item with one line, `Needs: plugin <id>, skill <name>, agent <name>, tool <name>, mcp <server>`. A skill, plugin,
agent or tool loads at once. An MCP server loads only when the project or the lane's `lanes.<glob>.mcp_servers` names it; else the launch
is refused before it starts.

A project without these keys launches as before them, argument for argument (the golden test in tests/launch-args.test.mjs).

## The switches (Claude Code 2.1.335, measured by `norn context probe`)

Turn 1 in tokens on Haiku; the lean base is 21,967.

| Item kind | Switch | Measured | Verdict |
|---|---|---|---|
| a built-in tool | `--disallowedTools Name` | PowerShell -3,880 | works |
| all skills and the Skill tool | `--disable-slash-commands` | -3,303 | works |
| one bundled, user or account-synced skill | `skillOverrides` off | 3 bundled -1,393; 14 synced -2,718 | works; over the skills budget a user skill saves almost nothing |
| one skill of a plugin | none | 0 | no switch |
| a plugin the user enabled | `enabledPlugins` false | -3,091 | works |
| a plugin the organisation synced | `enabledPlugins` false | 0 | no switch under the user setup |
| one plugin without the user setup | `--plugin-dir <folder>` | +3,771; a synced plugin +880 to +910 | works |
| a subagent type | `--disallowedTools Agent(type)` | web-fetch -629, Explore -196, Plan -137 | works per type |
| MCP servers | `--strict-mcp-config` + `--mcp-config` | no connector in a lean launch | works |
| an instruction file of a folder above | `claudeMdExcludes` | -1,390 | works |
| the whole user setup | `--setting-sources project,local` | +13,981 | works |
| one MCP server's instructions, a hook, the system prompt, a tool's schema | none | - | no switch |

A switch without effect on this PC is a `no_switch` entry of the profile, never a silent flag. The switches change with the Claude Code
version: run the probe again after an update.

## The commands

- `norn context probe [--cwd D] [--exe F] [--project P | --state D] [--machine F] [--json]`: 21 one-word launches on Haiku, no session
  kept, about $0.03. Prints what each switch takes off turn 1 on this CLI version and writes `<state home>/context-probe.json`.
- `norn context use [--role R] [--project P] [--json]`: per role, what the runs called and in how many runs, and the never-called items per
  launch profile. Reads the dashboard's kept Context view; with none it measures now and says so.
- `norn context setup --role R [--keep-used] [--dry] [--as WHO] [--project P] [--json]`: the review of "Review the setup" with the same
  numbers as the page; `--keep-used` is Keep what the runs used. Without `--dry` a change is saved as the page saves it.
