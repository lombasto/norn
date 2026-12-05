# Norn / lane `remote-header` / stage S1: see phone access (the sample, the header icon, the panel; read-only)

Agent: implementer. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md.
Roadmap RM-a-112, DIR-a-115. Plan: ~/dev/sdd-codex-reviews/remote-header/PLAN.md - read sections 1-3 for the
states and the page, and "S1" in section 4 (line-ranged; not the whole file at once).

Start: `git fetch origin main`, `git merge --ff-only origin/main` (a merge commit if the lane branch has its own work). Stop if
header-agents S7 (RM-a-100) is not on main.

## Rulings that change the plan
- DEC-a-922: `reachPanel` is exported from engine/dash/pages/settings.mjs and engine/dash/shell.mjs imports it. Importing the
  renderer from shell into settings makes a `ui -> settings -> shell -> ui` cycle that crashes dashboard start-up.
- Q-a-165 (owner, 2026-12-03): the icon is AMBER as soon as no paired device is online. Not the plan's recommended quiet 24 h:
  there is no 24 h threshold. The amber state says to open the Tailscale app on the phone.
- S1 is read-only: no on / off button, and no `tailscale` command that changes anything (tests use a fake via META_TAILSCALE).
- Browser looks: headless Edge / Chrome ONLY as `--inprivate` / `--incognito` with `--no-first-run --disable-sync` and a temp
  `--user-data-dir`, against a fixture dashboard, never the live one on 8737.

## Checklist
1. Red first: tests/reach.test.mjs - `reachOf` for every row of PLAN section 1 (with Q-a-165's amber), `renderReach`, `reachPanel`.
2. engine/lib/reach.mjs (`reachOf`, the two JSON readers, the words) and an async `tailscaleA` in engine/lib/remote.mjs.
3. engine/dash/server.mjs: the sampler (60 s, one at a time, off in tests without a fake), `reach` on `/api/strip`, `/api/remote`
   answering always with `?fresh=1`; engine/dash/ui.mjs reads `on` instead of a 404.
4. The page: `#reach` and `#reach-pop`, the paint from the strip, open / close / Check again / Pair a device; the renderers, base.css.
5. Server tests in tests/remote.test.mjs with the fake `tailscale`: 20 strip requests make one sample; a strip answer never waits
   for a sample; `/api/remote` when off.
6. Page test in tests/dash-nav.test.mjs (CI runs it): first header row at 1440 and 390 px with `123 need you`, no sideways scroll.
7. Look: S1-{ok,device-offline,serve-off,off}-{1440,phone}-light.png, one dark, the 1440 status text before and after, saved
   under ~/dev/sdd-codex-reviews/remote-header/.

The measure that would show the design wrong: at 390 px the icon pair cannot stay on the first header row with a two-digit needs
count, or the 1440 px status loses `check-ins on`. Two rounds without progress on it = stop and re-plan.

Scope: engine/lib/reach.mjs engine/lib/remote.mjs engine/dash/server.mjs engine/dash/ui.mjs engine/dash/shell.mjs engine/dash/pages/settings.mjs engine/dash/index.html engine/dash/css/base.css engine/dash/README.md tests/reach.test.mjs tests/remote.test.mjs tests/dash-nav.test.mjs tests/dash-shell-1123.test.mjs tests/dash-strip.test.mjs tests/settings-ia.test.mjs ~/dev/sdd-codex-reviews/remote-header/**
Tests: tests/reach.test.mjs tests/remote.test.mjs tests/dash-shell-1123.test.mjs tests/dash-strip.test.mjs tests/settings-ia.test.mjs
Done: the header shows the reach state beside the cog at 1440 and 390 px with no sideways scroll; every state of the plan's table is found from a sample at most a minute old with no `tailscale` call on a page paint; the panel lists the chain, each fix and each device's reach; tests prove each state, the cadence and the first-row fit; pictures saved.

Run only the test files above with `norn tests run`; never the full suite. Commit small conventional commits on the lane branch.
Time budget: 90 min; 2x = stop. End: `norn done` (or `--outcome stopped --why W`, or `--outcome handoff --handoff-file F` with a
`## Read next` list). Notes: ~/dev/sdd-codex-reviews/remote-header/NOTES.md; end marker as its LAST line.
