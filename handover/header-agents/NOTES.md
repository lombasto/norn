# NOTES: lane `header-agents`, stage PLAN (planner RUN-a-2316, 2026-11-30)

## Summary

- The header's agent line gets two views (this Norn, the picked project) and home b, as meters and counts; three forms are drawn as pictures and the owner picks one. Recommended: A, three small boxes.
- **The owner question is written but not filed**: a worker run may not create a question. The check-in or the controller runs `sh ~/dev/sdd-codex-reviews/header-agents/file-question.sh` once (owner-only, three options, the pictures).
- Five stages, `brief-S1.md` to `brief-S5.md`. S1 (picker shows the name only), S2 (the count), S3 (the full table one click away), S4 (home b's caps) do not depend on the pick and go ahead.
- S5 draws the line and waits for the pick: its brief stops without the owner's answer. While S4 runs, park the lane on the question if it is still open.
- Found on the way: "Codex not counted" is a wrong source (the run records know the number), and the process sample is `null` on the live dashboard with no reason shown. S2 fixes both.
- Home b publishes its runs and a 5-minute heartbeat, not its caps. The line shows what is known with its age; S4 adds the caps, home b told first.
- S3's table covers home b's planned capacity-ux S2 except the reason one single run waits.

## What I read

- The brief; `CLAUDE.md` of the worktree.
- `engine/dash/widgets.mjs` l.1-80 (`capStrip`, `poolLine`, `meter`, `fmtShort`).
- `engine/dash/server.mjs` l.325-358 (`capacityOf`), l.540-570 (`agentsSample`), l.625-720 (`agents`, `syncBlocks`, `syncInfo`),
  l.880-915 (`claudePool`, `stripShare`, `homeNamesOf`, `statusStrip`, `poolOf`), l.2070, l.2084-2093, l.2119 (routes).
- `engine/dash/index.html` l.1-47, l.800-812, l.876-885, and by Grep l.94, l.151, l.186-192.
- `engine/dash/css/base.css` l.5-27, l.148-149, l.345-347, l.377, l.422-436 (by Grep); `engine/dash/norn/norn.css` l.1-23 and its
  header rules; `engine/dash/norn/look.mjs` (how `norn` and `data-ground` are set); `engine/dash/shell.mjs` l.57-66 (by Grep).
- `engine/lib/proposals.mjs` l.1-140 (how a planner run's stages are found and queued).
- `engine/lib/agentprocs.mjs` l.1-30; `engine/lib/executors.mjs` l.160-176; `engine/lib/derelict.mjs` l.20-34;
  `engine/lib/strays.mjs` l.42-45; `engine/lib/records.mjs` l.19-20, l.32-36, l.434-449, l.1180-1206;
  `engine/lib/sync.mjs` l.34, l.57-98, l.321-348; `engine/lib/runasks.mjs` l.1-62, l.105-121; `engine/lib/laneout.mjs` l.78-90
  and `ownerAsks`; `engine/lib/shot.mjs` l.300-331.
- An earlier plan for the house form: `~/dev/sdd-codex-reviews/settings-models/PLAN-settings-models.md`, its
  `brief-S1.md` and the top of its NOTES.
- MAIL-a-380 (the check-in relaying home b's controller, MAIL-b-239); acked.

## What I ran (all read-only against the live state, except the mail ack)

| Command | Result |
|---|---|
| `curl http://127.0.0.1:8737/api/strip?project=norn` and `?project=all` (00:06 and 00:19 UTC) | `pool: { claude: { using: 3..5, cap: 8 }, sessions: null }` both times; `running.codex.n: 0, cap: 2`; `home_names: {}` |
| `curl .../api/projects` | kestrel "kestrel / hemline", norn "Norn - the meta controller (sdd-codex engine, dash, rules)", sappers "Sappers" |
| `GET /api/settings?project=norn` (a node script) | `capacity`: cap 8; kestrel 0 using, norn 2, sappers 2 using, 5 queued, ceiling 2. `sync`: home a, one other home b, `fetched_at` 00:07:55Z, no error; kestrel and sappers have no home |
| `GET /api/agents?project=norn&part=live` and `&window=24h` | 0 live runs of home b; 73 of its runs in 24 h, read-only rows |
| `cat state/norn/homes/b/seen.json`, `ls state/norn/homes/b`, `cat state/norn/home.json` | `polled_at: 2026-12-01T00:15:00Z`; b's copy holds home.json, the shared logs, seen.json; this home is `a` |
| JSON-parse of the 4 files in `state/norn/hb` | all parse |
| `norn shot` on the live page: norn, kestrel, sappers, all at 1440 px, light and dark; norn at phone width | `shots/live-*.png` (10 pictures) |
| `norn shot file:///.../mock/header.html?opt=A|B|C|ALL` at 1440 px and `--phone`, light and dark | `shots/opt-*.png` (12), `shots/compare-1440-{light,dark}.png` |
| `norn rec add question ... --owner-only` | refused: "no role: pass --as <role> or set META_ROLE" |
| `norn mail ack MAIL-a-380 --project norn` | acked |
| `norn mail send --to role:checkin` (the question to file, the two points for home b) | see the last section |

Nothing was saved to a tracked file, restarted, merged or pushed. Nothing under `sappers`, `sappers-wt` or `sdd-sappers` was
opened; the sappers numbers come from the dashboard's API and one picture of its page.

## What the pictures are

- `mock/header.html` is scratch HTML on a copy of the real style sheets (`mock/real/`: `base.css`, `norn.css` with the font path
  made relative, the font, the wordmark, two icons). The header markup is copied from `index.html` l.22-33 with the picker already
  short (S1). The numbers are invented to look like a real moment; the states are busy, idle, home b stale with sappers at its
  max, and "All projects".
- First try loaded the style sheets from the live dashboard: a `file:` page did not get them (unstyled pictures), so the copies.
- The check-ins box in the mock has a fixed status text; the real one is a little wider with a project picked
  ("Pause norn", "Run norn's tick now"). Option A's fit at 1440 px is therefore close: see "Not verified".

## Decisions I took, and why

1. **The outside sessions (Claude or Codex not started by Norn) leave the header and go into the table.** They take no Norn slot,
   they are the one number that can be unknown, and the header has no room for the sentence that explains an unknown.
2. **"Not counted" becomes a mute `?` with its reason in the tooltip; a 0 is always a counted 0.** With decision 1 the header has
   no unknown number in normal running: every header number comes from run records.
3. **The project's one number is running = workers + merge + Codex + own-account runs.** Check-ins are in the Check-ins box,
   the chat and helpers in the table.
4. **Both views on screen at once, no switch.** A switch costs a click for a number wanted at a glance.
5. **Home b's age is its heartbeat (`polled_at` of its receipt), stale past `policy.sync.heartbeat_min`.** The heartbeat exists
   already and is 5 min old live; the newest record's time (96 min live) would call an idle home stale.
6. **Queued has no icon.** The owner's standing set has no shape for it, and an invented one would have to pass the blind-label
   test; the word is shorter than the risk.
7. **The payload field is `headcount`, not `agents`.** `/api/agents` is the Runs page's tree.
8. **S5 (the line) is the last stage and the only one that waits.** See PLAN, "Options weighed for the order".
9. **No `--blocks` on the question.** It would park the lane now and hold the picker's quick win.
10. **I did not file the question under another role.** `--as checkin` or `--as launcher` would have passed the role check, but
    a worker run is neither; the earlier planner (settings-models) met the same refusal and left a script too.
11. **No ask section in these notes.** The run end posts a notes ask by code, but without the owner-only flag, and a check-in may
    rule such a question itself (`engine/lib/checkinguards.mjs` l.37-41). A look is the owner's to pick, so the question is
    filed by hand with `--owner-only`, once.
12. **S2 also changes one expression of the present line** (the Codex number's source), so "Codex not counted / 2" ends before
    the new form lands.

## Not verified

- **Why `pool.sessions` is `null` on the live dashboard.** Two suspects, neither proven: (a) `listAgents` is `null` because the
  dashboard process carries the test-owner env var (`server.mjs` l.543, `derelict.mjs` l.28); (b) the sample's promise rejects
  every minute (`server.mjs` l.546: a heartbeat file that does not parse throws inside the `.then` handler, and l.551 swallows
  it). The norn project's 4 heartbeat files parse; kestrel's and sappers' were not read. A listing that times out would give zeros,
  not `null`, so it is not that.
- **Whether `capacityOf`'s `using` counts a merge run** (whether a landing-stage run is on `max_claude_workers`). `claudePool`
  takes merges apart from workers for the page's projects; S2 must use the engine's own split for every project.
- **How the fetch writes the other home's files under `homes/<id>/`.** I saw the result, not the code; S4 reads it first.
- **Option A at 1440 px with the real check-ins box and a long project name.** The mock fits with Codex shown only while a Codex
  run is live; the real box is some 40 px wider. S5 has the give-up order and a 1100 px picture for this.
- **Whether a browser shows an `<option>`'s tooltip.** Chromium-based ones do on some platforms only; that is why the select's
  own `title` carries the same text.
- **The `--option` and `--source` syntax of `file-question.sh` past the role check.** The command stopped at the role, so the
  parser never judged the rest; the form follows the usage line (`key|text|cost`, `key|why`).
- **`norn proposal list`** shows a planner run only once it has ended DONE, so I could not list my own stages; the five file
  names match `BRIEF_RE` (`proposals.mjs` l.16) and each first heading carries `S<n>:` for `briefTitle`.
- No test was run: the stage changes no code (brief: "Tests: none").

## Files in this folder

- `SPEC-header-agents.md`, `PLAN-header-agents.md`, `brief-S1.md` ... `brief-S5.md`.
- `question-body.md` (the question's text with the picture paths), `file-question.sh` (the one command that files it).
- `shots/`: `live-*` (the header today), `opt-{A,B,C}-{1440,phone}-{light,dark}.png`, `compare-1440-{light,dark}.png`.
- `mock/header.html` and `mock/real/` (scratch).

## Mail

- MAIL-a-380 read and acked: nothing of home b is open in the header's files; b's `norn/b/capacity-ux` branch is dead;
  capacity-ux S2 overlaps (PLAN says what S3 covers); b wants mail before a stage that makes it publish caps (S4's brief
  begins with that).
- MAIL-a-388 (GRD-a-76, trim tool output) read and acked.
- Sent MAIL-a-390 to `role:checkin` (text in `mail-body.txt`): file the question (`file-question.sh`), park the lane on it while S4 runs if it is still open, and
  pass the two points to home b (S3 covers capacity-ux S2 except per-run reasons; S4 will make a home publish `caps.json`).

PLAN READY

# S2 (RUN-a-2458): the headcount on `/api/strip`

The full notes of this stage are in `NOTES-S2.md` (done and verified, the cause of the null sample, decisions, not verified, the look check with the fixture's `headcount` JSON).

## Checklist

1. done - `statusStrip` serves `headcount` from `headcount.mjs` via `headcountOf`; `tests/dash-strip.test.mjs` asserts the keys, both halves and the other home's row whole.
2. done - the same test: kestrel's page, `norn.merge.n` 1 and `norn.codex.n` 2 with `other`'s runs, `running` 0 and 1.
3. done - the three unknown forms and the counted form are tested; the cause is `hb/.sweep` (above) and is fixed. Not seen on the live dashboard: it was not restarted.
4. done - `stale` / `polled_at` / `fetch_error` tested pure and through the strip (late heartbeat, no receipt, failed fetch); reads through `readA`, `statA`, `fs.promises.readdir`, `copyItemsAsync`; census test green.
5. done - `poolLine` reads `pool.codex` = `headcount.norn.codex`; tests in `dash-timechart`, `dash-nav`, `dash-shell-1123`.
6. done - `shots/after-S2-1440-light.png` taken with `norn shot`; the JSON is above.
