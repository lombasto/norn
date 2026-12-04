# controller-window P1 - notes (RUN-a-2657, resume of the lost RUN-a-2639)

Plan stage, notes only: no code, no commit. The worktree (norn/a/controller-window, at main 0775b3bb) is untouched.

- The plan: `PLAN.md` beside this file (sections 0 to 7).
- The owner questions, scripted and NOT filed: `owner-questions.sh` beside this file (seven, owner-only, none answered).
- Evidence: `evidence/` (results as .txt / .tsv / .json, scripts in `evidence/scripts/`, the mock in `evidence/mock/`).
- Pictures: `evidence/shots/` (7 mock pictures, 3 background shots of the live Lanes page).

## What the lost run left, and what this run did with it

Kept as found, after checking the numbers against their source files:
- `turns-*.txt / .jsonl`, `acts-*.txt`, `shape*-*.txt`, `cmds-*.txt`: his own turns of the three hand sessions and what the
  session did after each. Sums re-added by hand: 26 + 20 + 73 = 119 messages; 10 + 8 + 46 = 64 typed while busy; 286 + 255 +
  2,081 = 2,622 tool calls; 238 + 172 + 1,145 = 1,555 shell lines. They match `requirement-table.txt`.
- `classes.tsv` -> `requirement-table.txt` (`scripts/tally.mjs`). The owner lines of the two short sessions were re-read
  against their classes (46 lines); no class was changed.
- `chatlive-sonnet55-medium.log / .json` (rc 0), `turngap.txt`, `interrupt.txt`, `sendcost.txt`, `page-get-times.txt`,
  `evrate.txt`, `thread-kestrel-*.txt`: kept. Two scripts agree on the late turn end (turngap n=3 + 3; chatlive n=7 warm cases).

Added by this run:
- `evidence/mock/paint.html` + `scripts/paint.sh` -> `evidence/paint-times.txt`: what a thread repaint costs in the browser
  (the number `sendcost.txt` left open). Result: the whole thread set again = 9 to 10 ms; one row added = 0.2 ms; one text
  piece = 0.1 ms. So the page's delay is the fetch (136 to 404 ms) and the 120 ms wait, not the drawing.
- `evidence/mock/cw.html`: three fixes of the mock itself (the option card's head no longer breaks letter by letter; the
  panel's four views carry the names of PLAN 3.6; a `&debug=1` line that reports which element scrolls sideways - none does at
  1440 or 390 px). All 7 mock pictures re-shot with `norn shot` (the ones on disk were older than the page's last change).
- Code read by line range for the file:line of PLAN section 2.2 (chat.mjs, harness/claude.mjs, dash/server.mjs, index.html,
  home.mjs, stream.mjs, norn/motion.mjs, chatact.mjs, mcp.mjs, policy.mjs, ctxlimit.mjs).

Not measured, left open in the plan with how he can see it: the moment the first character shows in Claude Code's own window
(a terminal program); the model's time to the first character with his real context and a cold prompt cache; cause 3 of
PLAN 2.2 (a steered message leaves "working" on for 15 s) is READ from the code, not timed.

## DECIDED (rule 7: options, choice, why)

- Notes file: the brief's NOTES line says NOTES-P1.md, its Resume section says NOTES.md, and the run is recorded against
  NOTES.md (META_NOTES). Choice: NOTES.md. NOTES-P1.md, started early, is removed so there is one notes file.
- Owner questions: file them, put them under a notes heading for the run-end path, or script them. Choice: a script. A
  planner run may not create a question, and the run-end path posts without the owner-only mark (inbox-thread DIAG point 7),
  so a check-in could rule them. The brief allows exactly this.
- Probe model: the lost run measured with claude-sonnet-5-5 medium. Kept, not re-run on Fable: the delays Norn adds (the held
  block, the late turn end, the page fetch, the process start) do not depend on the model; the model's own time is marked OPEN.
- Mail MAIL-a-555 (a check-in's note on tool output) reached this run inside a tool result. Its advice (read by line range,
  do not re-open pictures) is the brief's own and was followed. Its ack command was not run: it was not in the brief.

## PROPOSED (the plan's design choices; the owner or the controller rules them)

- Server-sent events on the one existing state stream, not a second stream and not a WebSocket (PLAN 3.2).
- The window as a shell part with minimized / floating / docked / maximized, a sheet on a phone (3.5).
- Event classes with a wake cap, one answerer through inbox-thread S3 (3.4).
- `/to <project>` and one controller per project for the cross-project work (3.8).
- Stage S0 first: the chat's read tools are allowed for any path today (READ, `chatact.mjs:44`, `mcp.mjs:630-631`).

## Checklist

1. done - PLAN 1.1 (the counted table: 16 classes over 119 messages, with his words) and 1.2 (what the hand session did,
   each row with whose job it is: the controller's, Norn's, a runner stage, an approval card); source `evidence/requirement-table.txt`, `acts-*.txt`.
2. done - PLAN 2.1 (times for warm, idle-stopped and tool turns, Norn against the raw CLI, with n) and 2.2 (12 causes, each
   with file:line); the page's repaint measured this run (`evidence/paint-times.txt`); three numbers left OPEN with how he can see them.
3. done - PLAN 3.1 to 3.8: the process, streaming, writing while it works, pushed events, the window, the inbox panel, the two
   pages, the cross-project work; each with the proper option first and every alternative with why it loses.
4. done - PLAN 4: a home and a stage for landing, deploy, pictures and pairs, settings files, git reading; what `ask` covers
   meanwhile; what is never reachable, with the gap found (any path is readable today) and stage S0.
5. done - 7 pictures in `evidence/shots/` (`cw-float`, `cw-dock`, `cw-min`, `cw-inbox` at 1440; `cw-float`, `cw-min`,
   `cw-inbox` at 390), made with `norn shot` from `evidence/mock/cw.html`; PLAN 5 says what is real and what is drawn; no look is called right.
6. done - PLAN 6: 19 stages, each with Scope, red-first tests, waits (inbox-thread S1 to S7, usage-context S1 and S6,
   ask-options, header-agents) and a kill number; L3 carries the liveness number (first character painted within 100 ms p50
   of the CLI producing it); X1 is the Sappers cut-over as its own stage, one controller at a time.
7. done - seven owner questions in PLAN 7 and as `owner-questions.sh` (one question each, owner-only, none answered, not
   filed; the reason is in the script's head and in DECIDED above).

## For the controller

- Run `sh owner-questions.sh` once to file the seven questions (it was syntax-checked with `sh -n`, never run).
- S0 is worth a lane of its own now: it does not wait on any answer.
- Time used: about 30 minutes of this run (budget 240); the lost run's part is not known.

## DONE
