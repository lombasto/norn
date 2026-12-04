# Norn / lane `remote-header` / stage P1: phone access from the header (plan)

Agent: planner. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). NOTES ONLY: no code, no commit. One feature: a plan of a few pages.
Roadmap RM-a-112, DIR-a-115. The owner, 2026-12-02 ~5:35 PM CST, verbatim: "also is our tailscale working? i go to
main.<tailnet>.ts.net and nothing. is there a way to turn on tailscale in norn? maybe a heading icon by settings icon?
would be a great lane for norn"

## What was found (controller, 5:40 PM CST)
- On the PC everything worked: `tailscale serve status` proxies https://main.<tailnet>.ts.net to 127.0.0.1:8737, and both
  addresses answered 200 from the PC. machine.json dash.remote.enabled = true.
- The phone was the gap: `tailscale status` listed iphone-15-pro-max "offline, last seen 10d ago". The Tailscale app on
  the phone was off, and nothing in Norn could show that.
- Today: `norn remote setup [--apply]` / `norn remote off [--apply]` (engine/bin/norn.mjs), the Settings pane
  "Reach Norn from your phone" (`engine/dash/pages/settings.mjs` lines 119-131, `remotePane`), `/api/remote`.

## Checklist
1. What the icon must tell at a glance, each state with how Norn finds it out cheaply (no tailscale call per page
   paint): Tailscale missing / logged out / Serve off / Serve on but pointing at the wrong port / on and working, and
   the reach of each paired device (online or last seen, from `tailscale status --json`). Say how often it is checked.
2. Where the icon sits: beside Settings in the header, at 1440 px and at 390 px (no sideways scroll; the header-agents
   lane reshapes the header: read its notes in sdd-codex-reviews/header-agents/ and fit it). What a tap opens.
3. Turning it on or off from the dashboard: which steps can run from the page (Serve on / off) and which cannot (an
   install, a login, the phone's app). The proper option first and every real alternative; what is owner-only (it opens
   the dashboard to his tailnet) and how the page confirms it.
4. The staged plan: one or two implementer stages inside about 60 requests each, red-first tests, Scope naming every file
   (no bare folder), waits (header-agents S7 shares the header files).
5. Owner questions, if any, each ONE question with options, under a notes heading, none answered.

Builds on: none
Scope: ~/dev/sdd-codex-reviews/remote-header/**
Tests: none - a plan stage changes no code
Done: ~/dev/sdd-codex-reviews/remote-header/PLAN.md gives the states with how each is found, the icon's place and tap, the on/off design with alternatives, a staged plan with Scope, tests and waits, and the owner questions.

Stop rule: run no `tailscale` command that changes anything (status and serve status only). Never print anything from a
`local/` folder. Long command output goes to a file; print only the tail.
Time budget: 60 min; 2x = stop. End: `norn done` (or `--outcome stopped --why W`). The notes file is NOTES.md: append your
end marker as its LAST line.
