# PLAN: phone access from the header (lane `remote-header`, RM-a-112, DIR-a-115)

Planner run P1, 2026-12-02. The owner: "is our tailscale working? i go to main.<tailnet>.ts.net and nothing. is there a way to
turn on tailscale in norn? maybe a heading icon by settings icon?" Nothing in the product changed in this run.

## 0. What is there today (read in this worktree, main at `3f30ba88`)

- `engine/lib/remote.mjs` (227 lines): `remoteOf` l.32, `classify` l.47, pairing l.87-127, `findTailscale` l.134, `runTailscale`
  l.138 (**`spawnSync`, 30 s timeout**), `tailscaleFacts` l.144 (version, host, login, running), `serveCmd` / `serveOffCmd` l.156-157,
  `remoteSetup` l.163, `remoteOff` l.200, `remoteDoctor` l.213. Nothing reads `tailscale serve status` and nothing reads the peers.
- `engine/dash/server.mjs`: `const remote = ... remoteOf(machine)` l.205, read **once at start**; `/api/remote` l.2208 answers only
  while remote is on (404 = off, `ui.mjs` l.111-113); `/api/remote/pair` l.2304 is refused for a remote device ("made on the
  desktop only"); `/api/remote/revoke` l.2305. The CLI therefore ends with "now run: norn dash restart" (`remote.mjs` l.185, l.195, l.208).
- The page: `settings.mjs` l.119-133 `remotePane` (off = "run norn remote setup" as text; on = address, devices, Pair, Revoke),
  acts `remote-pair` / `remote-revoke` in `index.html` l.854-856. The header (`index.html` l.22-31): brand, wordmark, `#workers`,
  `#needs-btn`, `#orc`, `#ckbox`, `#pause-pop`, the cog (`shell.mjs` l.61 `renderCog`, `.cog` 34 px, 44 px on a phone: `base.css` l.72, l.513).
- Measured on this PC (read-only, 2026-12-02 ~22:20 CST, Tailscale 1.104.7): `tailscale status --json` **0.9 s**,
  `tailscale serve status --json` **3.0 s**. So no call per page paint, and never `spawnSync` inside the dashboard.
- The JSON the states are read from (captured live, shape only):
  - status: `BackendState` ("Running"), `Health` (a list, empty when well), `AuthURL`, `Self.DNSName` (`main.<tailnet>.ts.net.`),
    `Self.Online`, `Self.KeyExpiry`, `Self.UserID`, `User[id].LoginName`, `Peer{}` each with `DNSName`, `OS`, `Online`, `LastSeen`,
    `UserID`, `KeyExpiry`. Seen: the phone's `HostName` is `localhost` (iOS), so the name is the first label of `DNSName`
    (`iphone-15-pro-max`); an online peer has `LastSeen` `0001-01-01T00:00:00Z`, so "last seen" is said only when `Online` is false.
  - serve: `{"TCP":{"443":{"HTTPS":true}},"Web":{"main.<tailnet>.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8737"}}}}}`.
    Funnel is the config's `AllowFunnel{"host:443":true}` (Tailscale `ipn/serve.go` `ServeConfig`; not seen on this PC).
- By 22:18 CST the phone was back: `Online true`. At 17:40 it was "offline, last seen 10d ago" and Norn could not show it.

## 1. The states, how each is found, how often

One pure fold, `reachOf(facts)`, in a new `engine/lib/reach.mjs`; the server collects the facts, the page only draws the answer.
First row that applies wins. Tone is never colour alone: each has its own dot shape and its words (title + `aria-label`).

| # | State (the icon's words) | Tone / dot | How Norn finds it |
|---|---|---|---|
| 1 | Phone access off | none, icon in `--mute` | `dash.remote.enabled` is not true **and** Serve has no web handler on `<Self>:443`. Off by choice: no alarm. |
| 2 | Public internet (Funnel) is on | bad, `!` on red | serve json `AllowFunnel["<host>:443"] === true`. Checked before every other row. |
| 3 | Tailscale is not installed | warn | `findTailscale()` is null (PATH, then the installer's default place; file checks only, `remote.mjs` l.134). Only when 1 does not apply (remote is switched on). |
| 4 | Tailscale is not running | warn | `status --json` exits non-zero or gives no JSON, or `BackendState` is `Stopped` / `NoState` / `Starting`. |
| 5 | Tailscale is signed out | warn | `BackendState` `NeedsLogin` or `NeedsMachineAuth` (a key past `Self.KeyExpiry` shows up here); the words add the expiry date. |
| 6 | Serve is off | warn | Running, but no `Web["<Self.DNSName>:443"].Handlers["/"]`. |
| 7 | Serve points somewhere else | warn | That handler's `Proxy` is not `http://127.0.0.1:<dash.port>`; the words name what it points at. |
| 8 | Norn refuses the address | warn | Serve is right but `dash.remote` is off, or `hosts` lacks `Self.DNSName` (the PC or the tailnet was renamed), or `logins` lacks this login. |
| 9 | The address does not answer | warn | Rows 2-8 pass but the self-probe fails: one `GET https://<host>/` from the dashboard to itself through Tailscale (4 s timeout) must return the pairing page. This is the PC's half of "end to end": MagicDNS, the HTTPS certificate, Serve and Norn's own host / login check in one request. The words carry the error (`certificate`, `ENOTFOUND`, a 403 text). |
| 10 | On, no device paired | ring | All of the above pass, `pairing.list()` is empty. |
| 11 | On, no device online | ring; warn after 24 h (question 2) | All pass; no device of the allowed logins has `Online true`. Words: `iphone-15-pro-max last seen 10d ago`. This is the owner's case of 17:40. |
| 12 | On and working | ok, filled dot | All pass and at least one such device is `Online`. |

Rows 3-9 are faults only while phone access is switched on (`dash.remote.enabled` true, or Serve has a handler on `:443`).
Switched off, the state is row 1 whatever Tailscale does, and the panel lists the same findings as the steps left before `Turn on`.

**Devices** (rows 10-12 and the open panel): every `Peer` whose `User[UserID].LoginName` is in `dash.remote.logins` (no logins set:
the peers of `Self.UserID`), without tagged nodes (Serve sends them no identity header, so they can never use Norn). Per device: the
name (first label of `DNSName`), `OS`, `online` or `last seen <age>` from `LastSeen`, `key expired` when `KeyExpiry` is past. From
S2 also whether Norn has paired it and when it last used Norn (`remote-devices.json` `last_seen`). Trust `cloudflare-access`: only
rows 1, 8 and 9 apply (config and the probe); no device list and no switch, because Norn does not manage `cloudflared`.

**How often.** The sample is taken by the server, kept in memory and sent on `/api/strip` as `reach` (the header already reads the
strip on every repaint). The rule is the agents sample's (`server.mjs` l.627-638 `agentsSample`): a strip request that finds the
sample older than **60 s** starts a new one in the background and answers with the old one; one sample at a time.
- No page open: no strip request, so no `tailscale` call at all.
- A page open: at most one sample a minute = 2 child processes run side by side (`status --json`, `serve status --json`, about
  3 s of wall time, `execFile`, never blocking the event loop) and 1 local HTTPS request.
- Opening the panel, "Check again", and every on / off: one fresh sample at once (`GET /api/remote?fresh=1` waits for it, at most
  8 s; a sample younger than 5 s is reused). The panel shows `checked 18:07:32`.
- In tests the sampler is off unless `META_TAILSCALE` names a fake (as `listAgents` is off under `testOwner`, `server.mjs` l.623):
  a test never runs this machine's `tailscale`.

## 2. Where the icon sits and what a tap opens

**Place.** A button `#reach` right before the cog, after `#pause-pop` (so `header>#orc[hidden]+#ckbox`, `base.css` l.24, still
matches). Glyph: a phone outline with the state dot at its top right, drawn like `shell.mjs` `G` (16 px SVG, `currentColor`; the
dot in `--ok` / `--warn` / `--bad`, palette variables only, no new art). `title` and `aria-label` = the state's words, e.g.
`Phone access: on, no device online (iphone-15-pro-max last seen 10d ago)`. Rendered by a new `renderReach` beside `renderCog`.

- **1440 px.** The button is 34 px like the cog and the two sit as a pair (4 px between them, not the header's 12 px): 38 px, taken
  from the Check-ins status, the one flexible item (`#status` ellipsis, `base.css` l.29-31). The header-agents plan measured the
  header full at 1440 (`PLAN-header-agents.md` l.79-82), so S1 must show the status text at 1440 with a tick running, before and after.
- **1100-1279 px**: the same; below 1100 the header already wraps (`base.css` l.27). The pair never splits (`white-space:nowrap` group).
- **390 px.** From `shots/after-S5-closed-phone-light.png` (780 px wide, 2x): the first row holds brand, wordmark, `2 need you`,
  the orc and the cog with about 55 px of free room (the two `margin-left:auto` gaps). A 44 px button plus a 12 px gap needs 56 px:
  it would wrap the cog to a row of its own. So, at <= 700 px only: the header's gap goes from 12 to 8 px and the pair sits 4 px
  apart. Need 48 px, room about 75 px: it fits with a three-digit needs count. Both targets stay 44 x 44 px. These numbers are read
  off one picture; S1's page test is the proof: `scrollWidth === 390` and `#reach`, the cog and `#needs-btn` share one `offsetTop`,
  with `123 need you`. The header wraps before it scrolls (`flex-wrap`), so a miss shows as a wrapped row, never a sideways scroll.

**A tap opens** `#reach-pop`, a panel under the header built like `#pause-pop` (`.ppop`, `base.css` l.452: `width:min(440px,
calc(100vw - 20px))`, right-aligned; on a phone `right:10px`), closed by Escape, a click outside or the button; listed in
`OVERLAYS` (`index.html` l.568) so a self-reload waits for it. Not a fifth view and not a page. It shows, top to bottom:
1. The state as a chip and one sentence; when on, the address as a link with a copy button.
2. The chain, one line each with a tick or a cross and, on a cross, the fix: Tailscale installed (version) · signed in as `<login>` ·
   this PC `<host>` · Serve -> `127.0.0.1:<port>` · Norn accepts it · the address answers (`<n>` ms).
3. Your devices: name, OS, `online` / `last seen 10d ago`, with the hint `open the Tailscale app on it and switch it on` when offline.
4. Buttons: `Check again`; `Pair a device` (the existing act, desktop only, the code shown in the panel); from S2 `Turn on` / `Turn off`.
5. `checked HH:MM:SS` and a link to Settings > Notifications > Reach Norn from your phone, which keeps Revoke.

One renderer, `reachPanel` in `shell.mjs`, draws both the panel and the Settings pane (S2 replaces `remotePane`'s body with it), so
the two places cannot drift.

## 3. Turning it on or off from the dashboard

**What the page can do** (each is one local command or one file write): Serve on (`tailscale serve --bg http://127.0.0.1:<port>`),
Serve off (`tailscale serve --https=443 off`), write `machine.json` `dash.remote`, apply it to the running dashboard, make a
pairing code, revoke a device.
**What it cannot do, and says with a link or the command to copy**: install Tailscale (Norn never installs network software,
`remote.mjs` l.3-4); sign in or re-authenticate (an account step in Tailscale's own window); start the Tailscale service; turn on
HTTPS certificates for the tailnet (the admin console; the first `serve` prints the link, the panel shows that line); anything on
the phone (install the app, sign in with the same account, switch it on, type the code).

### 3.1 The switch: options

1. **One switch for both halves, in process, applied live (recommended).** `Turn on` = Serve on, then `dash.remote = { enabled:
   true, trust: 'tailscale', hosts: [Self.DNSName], logins: [login] }`, then the running dashboard takes the new config at once.
   `Turn off` = Norn refuses first (`enabled: false`, live), then Serve off; paired devices stay paired, so turning on again needs
   no new code. One async core in `remote.mjs` (`remoteApply({ on })` returning `{ ok, steps: [{ what, cmd, ok, said }] }`) is used
   by the CLI and by the server; `runTailscale` becomes `execFile`-based for both (no second runner). The server reads
   `dash.remote` through one `setRemote(cfg)`: at start, after its own write, and when `machine.json` changes on disk (it already
   watches the file's signature for the project list, `server.mjs` l.231-234). The CLI's "now run: norn dash restart" lines and
   SETUP.md's go (no shim: the restart step is deleted, not kept as advice). Cost: S2, the larger stage. Risk: the request path's
   `remote ?` branches (l.205, 2133, 2190, 2208, 2304-2305) become reads of live state; `tests/remote.test.mjs` l.195 ("remote off
   = today's behaviour bit for bit") guards the off path and must stay green unchanged.
2. Restart the dashboard from the page (`norn dash restart` as a child). Not chosen: it cuts every open stream and the open
   pairing code, reloads every open page, and a restart that fails leaves no dashboard to say why.
3. The switch calls the CLI (`metaCli(['remote','setup','--apply'])`, `server.mjs` l.1697) and the file watch applies it. A real
   alternative with the least new code. Not chosen: the page would parse printed text to know which step failed; option 1 returns the steps.
4. A Norn-only switch (`dash.remote.enabled`), Serve left as it is. Not chosen: "off" would leave the tailnet's door open onto a
   page that answers 403, and a first "on" would open nothing.
5. A Serve-only switch. Not chosen: a first "on" leaves Norn refusing every request; "off" leaves `dash.remote` on with no way in.
6. No switch: the panel only shows state and prints the two commands. Not chosen: the owner asked for the switch; half a measure (rule 9).

Rows 3-5 of the table: `Turn on` is disabled and says the missing step. Row 7: the confirmation names what Serve points at now
("replaces https://<host>/ -> http://127.0.0.1:3000"). Row 2 (Funnel): no `Turn on`; the panel prints `tailscale funnel --https=443
off` to copy (S2 may add it to `Turn off` once its exact effect is read from Tailscale's CLI reference; not verified here).

### 3.2 Owner-only, and how the page confirms

- **Who.** `POST /api/remote/on` and `/off` are accepted from the desktop only (`who.remote === false`: the `127.0.0.1` address with
  no proxy header), with the page token and the Origin check like every write: the rule `/api/remote/pair` has today (`server.mjs`
  l.2304). A paired phone reads the state and sees the buttons greyed with "on the computer only" (question 1 asks about `off`).
  Funnel stays refused everywhere (`norn.mjs` l.965, `remote.mjs` l.55).
- **Confirm.** Through `confirmAct` (`confirm.mjs` l.7-9), two lines that state the reach:
  `Turn phone access on: any device signed in to your Tailscale network as <login> can open https://<host>/. It sees only a pairing
  page until you pair it with a code from this computer. Runs: tailscale serve --bg http://127.0.0.1:<port>.` / `Undo: Turn off, in this panel.`
  Off: `Turn phone access off: your paired devices can no longer open Norn (they stay paired).` / `Undo: Turn on again.`
- **After.** The panel shows each step with its tick, then a fresh sample. The done line (`doneLine`) offers `Undo` after an
  **on** only (off closes a door, so its inverse asks again). A failed step leaves the safer half: on = nothing written unless
  Serve came up; off = Norn refuses even if `serve off` failed, and the panel says which command to run by hand.

## 4. The stages

Both stages: CLAUDE.md (no shims, `norn tests run <files>`, no page tests in a run, dense one-line JavaScript). Look checks with
`norn shot` against a fixture dashboard whose `META_TAILSCALE` is a fake, never the live dashboard on 8737 and never the real
`tailscale` (the stop rule of this lane: no `tailscale` command that changes anything).

**Waits (header-agents, RM-a-100).** S7 "n/max always" is queued (RUN-a-2691); S8 and S9 follow. They own `engine/dash/widgets.mjs`
and share `engine/dash/index.html` (header markup, the paint code, the pop-up state), `engine/dash/css/base.css` (l.27 and the phone
block l.495-519) and `engine/dash/server.mjs` (S8's data) with this lane. Rules: (a) remote-header S1 starts only after
header-agents S7 has landed on main, and not while a header-agents run is running; its brief begins with `git fetch origin main`,
`git merge --ff-only origin/main` and a stop if RM-a-100's S7 is not done. (b) This lane does not touch `widgets.mjs`. (c) S8 widens
the Workers box at 1440 px (`workers-box-D/NOTES.md`: 607 px against 368 px today): whichever of S8 and remote-header S1 lands
second re-measures the header at 1440, 1280, 1100 and 390 px with both in. (d) S2 changes no header width and waits only for S1.

### S1: see it (the sample, the icon, the panel; read-only)

1. Red first: `tests/reach.test.mjs`, pure. `reachOf` on fixture JSON for every row of section 1 (missing exe; status fails;
   `NeedsLogin`; `Stopped`; serve `{}`; a foreign `Proxy`; `AllowFunnel`; Serve on with `dash.remote` off; a renamed host; the probe
   failing; no device paired; the device offline with its last-seen words; online with the zero `LastSeen`; a tagged peer and another
   user's peer left out; `cloudflare-access`). `renderReach`: the label says the state, each tone has its own dot shape.
   `reachPanel`: the chain with a fix on each cross, the devices, no on / off button yet.
2. `engine/lib/reach.mjs`: `reachOf`, the two JSON readers, the words. `engine/lib/remote.mjs`: an async `tailscaleA` (`execFile`).
3. `engine/dash/server.mjs`: the sampler (60 s, one at a time, off in tests without a fake), `reach` on `/api/strip`,
   `/api/remote` answering always (`{ on, ..., reach }`, `?fresh=1`); `engine/dash/ui.mjs` l.111-113 reads `on` instead of a 404.
4. The page: `#reach` and `#reach-pop` in `index.html`, the paint from the strip, open / close / `Check again` / `Pair a device`;
   `shell.mjs` `renderReach`, `reachPanel`, the glyph; `base.css` the pair, the dot, the <= 700 px gap.
5. Server tests in `tests/remote.test.mjs` with the fake `tailscale` (extended to answer `serve status --json`): 20 strip requests
   make one sample (the fake logs its calls); a strip answer never waits for a sample; `/api/remote` when off.
6. Page test (CI runs it) in `tests/dash-nav.test.mjs`: the pair on the first header row at 1440 and at 390 with `123 need you`,
   `scrollWidth === 390`, the open panel inside the viewport, light and dark.
7. Look: `S1-{ok,device-offline,serve-off,off}-{1440,phone}-light.png`, one dark, and the 1440 status text before and after.

Scope: engine/lib/reach.mjs engine/lib/remote.mjs engine/dash/server.mjs engine/dash/ui.mjs engine/dash/shell.mjs engine/dash/index.html engine/dash/css/base.css engine/dash/README.md tests/reach.test.mjs tests/remote.test.mjs tests/dash-nav.test.mjs tests/dash-shell-1123.test.mjs tests/dash-strip.test.mjs ~/dev/sdd-codex-reviews/remote-header/**
Tests: tests/reach.test.mjs tests/remote.test.mjs tests/dash-shell-1123.test.mjs tests/dash-strip.test.mjs
Done: the header shows the reach state beside the cog at 1440 and 390 px with no sideways scroll; every state of the table is
found from a sample at most a minute old with no `tailscale` call on a page paint; the panel lists the chain, each fix and each
device's reach; tests prove each state, the cadence and the first-row fit; pictures saved.
Wait: header-agents S7 landed on main (RM-a-100).

### S2: switch it (on / off, live config, one panel in two places)

1. Red first, in `tests/remote.test.mjs`: on a dashboard started with remote off, `POST /api/remote/on` from the desktop runs the
   fake's `serve --bg http://127.0.0.1:<port>`, writes `dash.remote`, and the **same process** then answers the tailnet host with
   the pairing page (no restart); `off` refuses the host again and runs `serve --https=443 off`; both are 403 from a paired remote
   device and without the token; a failed `serve` writes nothing; `norn remote setup --apply` beside a running dashboard is picked
   up from the file; "remote off = today's behaviour bit for bit" unchanged.
2. `remote.mjs`: `remoteApply` (the one core), `remoteSetup` / `remoteOff` print from its steps, the restart lines deleted;
   `runTailscale` replaced by the async runner everywhere (`remoteDoctor` and `norn.mjs` callers changed with it).
3. `server.mjs`: `setRemote`, the machine.json watch, the two routes. Pairing: a claim and a touch store the tailnet device behind
   the request, so the panel can say which device is paired. **Not verified**: that Serve sends `X-Forwarded-For` with the device's
   tailnet address (Norn lists it as a proxy marker, `remote.mjs` l.27; Tailscale's docs name only the identity headers). S2 logs
   one real request's header names first; without it the paired mark is matched by login when the login has one device, else left out.
4. The page: `Turn on` / `Turn off` with the confirmations of 3.2, the steps and the done line; `settings.mjs` `remotePane` draws
   `reachPanel` (with Revoke); `confirm.mjs` `UNDO['remote-on']`.
5. Docs: SETUP.md "Reach Norn from your phone" (the header switch first, the CLI second, no restart), the `norn remote` usage text.
6. Look: `S2-{confirm-on,steps,off}-1440-light.png`, `S2-settings-phone-light.png`.

Scope: engine/lib/remote.mjs engine/lib/reach.mjs engine/bin/norn.mjs engine/dash/server.mjs engine/dash/shell.mjs engine/dash/index.html engine/dash/confirm.mjs engine/dash/pages/settings.mjs engine/dash/css/base.css engine/dash/README.md SETUP.md tests/remote.test.mjs tests/reach.test.mjs tests/settings-ia.test.mjs tests/dash-nav.test.mjs ~/dev/sdd-codex-reviews/remote-header/**
Tests: tests/remote.test.mjs tests/reach.test.mjs tests/settings-ia.test.mjs
Done: from the desktop one confirmed tap turns phone access on or off with no dashboard restart; a remote device and a request
without the token are refused; the CLI and the page run the same core; Settings and the panel draw the same renderer; the restart
step is gone from the CLI and SETUP.md; tests prove each of these on a fake `tailscale`.
Wait: remote-header S1 landed on main.

**The measure that would show the design wrong** (two rounds without progress = stop and re-plan): at 390 px the pair cannot stay
on the first header row with a two-digit needs count, or the 1440 px status loses `check-ins on`. Then the header has no room for
a fifth control and the state belongs on the cog itself (a dot on the cog, the panel reached from Settings).

## 5. Owner questions (none answered; the stages are written for option 1 of each)

**Question 1. May a paired phone turn phone access off?**
1. No: on and off are on the computer only, as making a pairing code is today (recommended: a wrong tap on the phone locks it
   out until you are back at the PC; a lost phone is handled by Revoke).
2. Yes, off only, behind a confirmation that says "this phone loses Norn until you turn it on at the computer".
Changes: S2's route check and the greyed button, a few lines.

**Question 2. Phone access is on and healthy on the PC, but none of your devices is on the tailnet. How loud is the icon?**
1. Quiet (a ring) for the first 24 h, amber after that with "open the Tailscale app on your phone" (recommended: a phone that
   sleeps or is out of coverage is normal; 10 days offline, as on 2026-12-02, is not).
2. Amber as soon as no device is online.
3. Never amber: the ring and the words only.
Changes: one threshold in `reachOf` (S1).

Sources: [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) (identity headers, Funnel carries none),
[tailscale serve command](https://tailscale.com/docs/reference/tailscale-cli/serve), [tailscale funnel command](https://tailscale.com/docs/reference/tailscale-cli/funnel).
