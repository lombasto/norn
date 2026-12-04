# NOTES: remote-header P1 (plan), 2026-12-02

Planner run on branch `norn/a/remote-header` (worktree `sdd-codex-remote-header`, main at `3f30ba88`). No code changed, no commit.
The plan is `PLAN.md` in this folder. `work/` holds the read-only capture of `tailscale serve status` and the script that printed
the shape of `tailscale status --json` (the raw status file was deleted: it held more of the tailnet than the plan needs).

## What was run
- Read-only only: `tailscale status --json`, `tailscale serve status [--json]`, `tailscale version`. No command that changes anything.
- Timed: `status --json` 922 ms, `serve status --json` 2955 ms (one run each, this PC, Tailscale 1.104.7).
- At ~22:18 CST the phone (`iphone-15-pro-max`) was `Online true` again; Serve still proxied `:443` to `http://127.0.0.1:8737`.

## Findings that shaped the plan
- The dashboard reads `dash.remote` once at start (`engine/dash/server.mjs` l.205), so a switch on the page needs live config or
  a restart. The plan makes it live (PLAN 3.1 option 1) and deletes the CLI's "now run: norn dash restart".
- `runTailscale` is `spawnSync` with a 30 s timeout (`engine/lib/remote.mjs` l.138-141). At 3 s a call it must not run in the
  dashboard's event loop: the plan moves both callers to one async runner.
- `/api/remote` is a 404 while remote is off (`engine/dash/ui.mjs` l.111-113): the off state has no payload today.
- The iOS peer's `HostName` is `localhost`; an online peer's `LastSeen` is the zero time. Both seen in the live JSON.
- The phone header has about 55 px free at 390 px (read off `header-agents/shots/after-S5-closed-phone-light.png`); a 44 px button
  with the 12 px gap needs 56. Hence the 8 px gap and the 4 px pair at <= 700 px, and a page test as the proof.
- "header-agents S7" of the brief is RM-a-100's `S7 n/max always` (queued, RUN-a-2691), with S8 and S9 after it
  (`norn road show RM-a-100 --project norn`; `header-agents/workers-box-D/NOTES.md`). No S7 brief is in the folder yet.

## DECIDED (rule 7 / rule 9; options and reasons in PLAN.md)
- The switch is one act for both halves (Serve + `dash.remote`), in process, applied live. Rejected: restart from the page, the
  CLI as a child, a Norn-only switch, a Serve-only switch, no switch (PLAN 3.1).
- On / off from the desktop only: the rule `/api/remote/pair` already has (`server.mjs` l.2304). The phone's `off` is question 1.
- The sample: 60 s stale-refresh on the strip request, the pattern of `agentsSample` (`server.mjs` l.627-638); fresh on opening
  the panel and after an act; none with no page open.
- The PC's end-to-end check is one self-probe of `https://<host>/` per sample, not config reading alone.
- The panel and the Settings pane draw one renderer; no new dashboard module (the renderer goes in `shell.mjs`, already served).
- Cloudflare Access: state from config and the probe only; no switch.

## Not verified
- That Tailscale Serve sends `X-Forwarded-For` with the device's tailnet address (needed to say which tailnet device a pairing
  belongs to). Tailscale's docs name only the identity headers. S2 checks it first and has a fallback (PLAN S2 item 3).
- `AllowFunnel` in the serve JSON: taken from Tailscale's `ipn/serve.go` and community configs, not seen on this PC.
- What `tailscale funnel --https=443 off` leaves behind: not run (stop rule). The plan prints the command, no button.
- The header widths: read off one picture, not measured in a browser. S1's page test and pictures are the proof.
- That the self-probe works from inside the dashboard process: the controller got 200 from the PC with a browser / curl; Node's
  `fetch` to the same address was not tried.

## Owner questions (filed by nobody yet; a worker run may not create a question)
1. May a paired phone turn phone access off? (PLAN 5, question 1)
2. On and healthy on the PC but no device on the tailnet: how loud is the icon? (PLAN 5, question 2)

## Checklist
1. done - PLAN.md section 1: twelve states, each with the field or check that finds it, the device rule, and the cadence
   (60 s while a page is open, none otherwise, fresh on opening the panel; 0.9 s + 3.0 s measured).
2. done - PLAN.md section 2: `#reach` right before the cog; 38 px at 1440 from the Check-ins status; at 390 the 8 px gap and the
   4 px pair with the arithmetic and the page test; header-agents notes read (PLAN, NOTES-S6, S6-CIFIX, workers-box-D); a tap
   opens `#reach-pop`, its five parts listed.
3. done - PLAN.md section 3: what the page can and cannot run; six options for the switch, the proper one first; desktop only,
   the two confirmation texts, Undo after on only.
4. done - PLAN.md section 4: S1 and S2, each with red-first tests, a Scope line naming every file, Tests, Done and Wait
   (header-agents S7 for S1; S8 re-measure rule; S1 for S2), and the measure that would show the design wrong.
5. done - PLAN.md section 5: two questions, each one question with options, none answered.

## DONE
