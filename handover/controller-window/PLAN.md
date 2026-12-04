# controller-window P1: the controller inside Norn, as live as a harness

Plan stage (RUN-a-2657, resumed from the lost RUN-a-2639). No code changed. Base: main 0775b3bb.
Every claim is marked MEASURED (a number taken here), READ (code or a record, with file:line) or GUESS.
Evidence: `evidence/` beside this file. Pictures: `evidence/shots/`. Probe model: claude-sonnet-5-5, medium, CLI 2.1.334.

## 0. The answer first

1. **He works by interrupting.** 119 of his own messages in three hand sessions: 64 (54 %) were typed while the controller was
   mid-task, 41 of them (34 %) were handed in mid-turn. And the hand session was woken 676 times by events (647 task
   notifications, 29 timers) against 119 owner messages. MEASURED. A controller that only answers when he types, and that he
   cannot steer or stop, is not his way of working.
2. **Norn's chat is not slow at the model. It holds the answer back.** Warm, the first character exists after about 0.4 s in
   Norn's process, the same as in the raw CLI. Norn shows a text block only when the whole block is complete: a 1,400-character
   answer appears after 3.6 to 4.3 s, not 0.4 s. Then the page fetches 149 to 432 kB for every thread line (136 to 404 ms plus a
   120 ms wait). The turn reads "working" 1.1 to 6.7 s after the answer is finished. A message after 15 idle minutes pays a
   process start (first text at 1.2 to 4.3 s). MEASURED, section 2.
3. **One CLI flag carries most of it.** `--include-partial-messages` streams the characters and also brings the turn's end line
   0.5 to 0.9 s after the last character instead of 4.3 to 5.0 s. MEASURED (`evidence/turngap.txt`). The CLI also takes an
   interrupt (4 ms) and a message written mid-turn (steer). MEASURED (`evidence/interrupt.txt`). Norn uses none of the three.
4. **The window is a shell part, not a page.** The dashboard already changes pages without a reload, so a controller window
   mounted outside the page area lives across pages. The inbox panel reuses the Inbox page's own question card. Section 3.
5. **The shell duties need homes before the cut-over.** The hand sessions ran 1,555 shell lines. Landing by hand (191 git merge
   lines, 81 pushes), deploy over ssh (48), pictures (94) and benchmark pairs (51) are Norn's jobs, not a chat's. Norn has a merge
   queue with the project gate; it has no deploy step and no picture stage. Section 4.
6. **One gap to close first.** A chat may read any file on the machine today, keys included (READ, `chatact.mjs:44`,
   `mcp.mjs:630-631`: the read tools are allowed with no look at the path). Stage S0.
7. The plan: 19 small stages (section 6). Seven owner questions, scripted and not filed (section 7).

## 1. The requirement: how he uses a controller session

Source: his own turns only, pulled by `evidence/scripts/turns.mjs` from three transcripts, classed by reading
(`evidence/classes.tsv`), counted by `evidence/scripts/tally.mjs` into `evidence/requirement-table.txt`. MEASURED.

| Session | When (CST) | His messages | Typed while busy | Event wakes (notifications + timers) |
|---|---|---|---|---|
| 7a5ca181 (dev folder, "meta") | 12-02 09:43 to 14:40 | 26 | 10 | 111 + 8 |
| 8e9cecbe (dev folder) | 12-01 08:30 to 12-02 09:37 | 20 | 8 | 67 + 2 |
| d44eb797 (sappers) | 11-29 to 12-01, 31.8 h | 73 | 46 | 469 + 19 |
| all | | 119 | 64 (54 %) | 647 + 29 |

How a message arrived: typed while idle 43; taken from the queue with no turn running 12; typed while a turn ran and taken as
the next turn 23; typed while busy and handed in mid-turn 41. The wait of a queued message, per session: p50 about 0 s; p75 0 / 8 / 31 s;
p90 3 / 175 / 301 s; max 539 s. MEASURED (`evidence/acts-*.txt`).

### 1.1 The requirement table (a message can have two classes, so the shares pass 100 %)

| Class | Messages | Busy | His words (one example) | Norn's chat today (READ) | Gap |
|---|---|---|---|---|---|
| B why / how (usage, Norn's or the controller's behaviour) | 28 (24 %) | 11 | "why does sappers show only 1 active worker right now" | reads records and state (tier 0) | `norn usage`, `guard`, `size`, git are not reachable |
| C a ruling or standing order in chat | 26 (22 %) | 17 | "Deploy now, yourself (certain). and make sure this is remembered for future sessions." | `norn_answer`, `norn_directive`, verbatim guard | none; works |
| G playtest feedback, design direction | 18 (15 %) | 11 | "when someone dies and their blocks fall, it looks like their corpse just stays there forever" | `lane new --task` in his words | none in the chat; briefs are a planner's |
| D set up work (lanes, a feature to plan) | 17 (14 %) | 12 | "Get some norn lanes going so we accurately track usage by model, model version, and effort" | `lane new`, `run --queue` in ITS project | no way to order work in another project |
| E settings change or usage reading | 16 (13 %) | 8 | "2 workers for sappers, 1 for norn" | `norn_settings` with an approval card | no usage-reading verb, no burn-read reset |
| I a Norn fault seen on the dashboard | 14 (12 %) | 8 | "p1 is showing "merged" on lanes status ... this is a bug" | reads state | the fix is a lane in project norn: same gap as D |
| H go / continue / ack | 12 (10 %) | 5 | "continue" | works | none |
| A status | 12 (10 %) | 4 | "is run-600 ok? we merging it or is something wrong" | `norn_status`, `norn_run_show` | he must ask; nothing tells him |
| F land / deploy order, "is it deployed" | 8 (7 %) | 6 | "make sure it gets pushed to remote and make sure our vps gets the newest versions" | `mergeq --run` behind a card | no deploy at all |
| P the project's code or numbers | 7 (6 %) | 4 | "how modular is our character system" | Read / Grep / Glob over the project | no git |
| L waiting on an inbox thread reply | 5 (4 %) | 4 | "i'm waiting for the reply to q-76, where is it?" | the check-in replies, not the chat | inbox-thread D1; section 3.4 |
| M about the session itself | 5 (4 %) | 1 | "do you think this session should be autocompacted now, handed off, or kept as is?" | `/cost`, `/compact`, `/clear`, hand-off by Norn | none |
| K machine / ad-hoc shell task | 4 (3 %) | 2 | "make sure our norn is up to date and dashboard refreshed" | off (tier 3) | by design; section 4 |
| S correction of his last message | 2 (2 %) | 2 | "oh wait no do n't keep fable for secs only" | goes into the CLI's input | no sign on the page that it was taken |
| T remind me / look again later | 2 (2 %) | 0 | "re-evaluate in about 6 hrs" | nothing | no timer |
| J pictures wanted | 2 (2 %) | 0 | "Show me some pictures of what you need answers for on Q50 and Q51" | `norn_show` shows a file that exists | cannot make a picture |

Three facts the table does not show by itself:

- **He needs to write while it works.** 54 % of his messages. A third were steered into the running turn. MEASURED.
- **The session works without him.** 676 event wakes, 5.7 per owner message. The hand session built this itself: a watch
  script ("Sappers watch: Norn run states, open PRs, origin/main, owner questions and thread messages"), 79 Monitor calls, 117
  ScheduleWakeup calls, 93 sleep loops. MEASURED. He also dislikes the polling kind: "stop the /loop thing since it's wasting
  tokens at this point" (8e9cecbe #3).
- **One session, two projects.** The dev-folder session controls sappers and orders Norn work: 9 of its 26 messages on 12-02
  are class D, and four name Norn lanes (#3, #13, #17, #25). Its shell lines name `--project sappers` 48 times and
  `--project norn` 0 times. MEASURED (`evidence/cmds-*.txt`). GUESS: the Norn lanes were made from Norn's own folder, where
  the CLI needs no project flag.

### 1.2 What the hand session did (2,622 tool calls, 1,555 shell lines; one line can count in several rows)

MEASURED from `evidence/acts-*.txt` (sums of the three sessions). No Norn MCP tool was called; Norn was driven through the CLI.

| The hand session ... | Shell lines | Can Norn's chat do it today? (READ) | Whose job is it properly |
|---|---|---|---|
| ran the `norn` CLI | 248 | most verbs, as MCP tools or `norn_cli` (`chatact.mjs:60`) | the controller's |
| read Norn state files directly | 295 | yes (Read) | the controller's, through the tools |
| git read (log, status, diff, show) | 500 | no (no shell) | a read-only Norn tool, tier 0 (stage H5) |
| gh read (PR checks, runs) | 159 | no | Norn's: the merge queue knows the PR (H1, H5) |
| landed by hand: its own gate script 43, git merge / rebase 191, push 81, gate parts 69 | 384 | `mergeq --run` behind a card | **Norn's**: the merge queue with the project gate (`mergeq.mjs:1-2`; sappers `merge.gate.cmd` = `cargo xtask gate`, 45 min). Why it was not used: stage H1 |
| deployed over ssh (its own `deploy-vps.sh`) | 48 | no | **Norn's**: a deploy step after a landing (H2) |
| made pictures for him (shots, copies to `out/owner/`) | 94 | shows existing files only | **a runner stage** (H3) |
| ran benchmark pairs (`tools/bench.mjs --pair`) | 51 | no | **a runner stage** (H3) |
| touched `budget.json` / `project.json` in the shell | 136 (7 edits) | `norn_settings` behind a card | Norn Settings, **an approval card** (H4) |
| wrote briefs and agent files | 27 + 1 edits | no (edits are tier 3) | a planner stage; `norn instructions` verbs exist |
| kept its own memory and scratchpad | 476 + 107 lines, 273 edits | not needed: the records are the memory (`CHAT.md:5-8`) | nobody's; Norn's hand-off carries the rest |
| waited: sleep loops 93, background jobs 142 | 235 | no timer, no wake | Norn's: events pushed in (3.4), a reminder (H4) |
| restarted the dashboard, curl'd its API | 29 | no; the chat is the dashboard's child | Norn's own update path, an approval card |
| read Norn's source | 63 | yes (Read) | a Norn fault is a lane in project norn (3.8) |

## 2. Why Norn's chat does not feel live

### 2.1 Measured times (ms after the message is sent; this machine; n beside each)

`evidence/scripts/chatlive.mjs` ran Norn's own `createChat` (what the dashboard runs) and the very command it builds, the second
time with `--include-partial-messages` (what Claude Code's own window draws from). Scratch state under `%TEMP%`; no live
project was touched. Results: `evidence/chatlive-sonnet55-medium.log`. MEASURED.

| Case | Norn: first text reaches the thread | Raw CLI: first character streams | Norn: turn ends | Raw CLI: turn ends |
|---|---|---|---|---|
| Warm, short answer (5 chars), n=3 | 415 / 451 / 463 | 412 / 415 / 433 | 5,967 / 7,579 / 7,071 | 1,275 / 920 / 966 |
| Warm, long answer (about 1,400 chars), n=2 | 3,588 / 4,335 | 394 / 388 | 9,347 / 6,620 | 4,727 / 4,812 |
| Warm, a turn with a tool call, n=2 | tool line 704 / 565, text 2,064 / 1,255 | tool starts 509 / 446, text 2,268 / 1,131 | 3,765 / 2,829 | 2,691 / 1,692 |
| After Norn's idle stop (resume by session id), n=2 | 1,170 / 4,273 (init 769 / 3,831) | 1,341 / 1,040 (init 899 / 638) | 4,753 / 6,302 | 1,614 / 2,754 |
| A fresh session, n=1 | 2,957 (init 2,461) | 3,120 (init 2,651) | 8,885 | 7,875 |

What the page adds after a line exists (MEASURED parts; the sum is arithmetic, not a stopwatch):

| Part | Time | Where |
|---|---|---|
| The page waits before it renders | 120 ms | `engine/dash/norn/motion.mjs:14,31` |
| It fetches the whole Controller page data for one line | sappers 136 ms (149 kB), kestrel 156 ms (176 kB), norn 404 ms (432 kB), medians of 7 | `index.html:387-391`; `evidence/sendcost.txt`, `page-get-times.txt` |
| It sets the whole thread again (300 events) | 9 to 10 ms at 1440x900 and at 390x844 (headless Edge, main thread only) | `index.html:391`; `evidence/paint-times.txt` |
| The same result by adding one row | 0.2 ms | `evidence/paint-times.txt` |
| One streamed piece of text written into the last row | 0.1 ms | `evidence/paint-times.txt` |

So today, warm, on sappers: a short answer is on screen about 0.7 s after Enter (0.4 s model + 0.27 s page). A 1,400-character
answer is on screen after about 3.9 to 4.6 s; its first character existed at 0.4 s. On the norn project add 0.27 s per line.

Claude Code's own window cannot be timed headless (it is a terminal program). What the record gives: in his three sessions the
request left 135 to 432 ms (p50) after his message; the first complete block came after 2.7 to 9.8 s (p50); the turn ended after
26 to 84 s (p50). MEASURED from the transcripts (`evidence/acts-*.txt`). OPEN: the moment the first character showed on his
screen is not in a transcript. He can see it: type "reply with only the word ready" in both windows side by side. Stage L3 puts
the number on every turn (Enter to first painted character), so it stops being a guess.

A real controller turn is long: in the one real Norn chat thread on record (kestrel, 11-30) the session came up at 1.8 s, the first
tool line at 3.8 s, then 18 tools in 72.8 s and no text before an approval card. MEASURED (`evidence/thread-kestrel-timeline.txt`).

### 2.2 The causes, each with its place

1. **Text is held until its block is complete.** The chat command has no partial-message flag
   (`engine/lib/harness/claude.mjs:215-218`) and the adapter turns only whole `assistant` lines into events
   (`claude.mjs:174-180`). Cost: the whole writing time of the block, 3.2 to 3.9 s for 1,400 characters. MEASURED.
2. **The turn ends late.** Without the flag the CLI's `result` line comes 4.3 to 5.0 s after the last assistant line; with it,
   0.5 to 0.9 s (n=3 each, `evidence/turngap.txt`; the CLI reports `duration_ms` 4,788 to 5,700 against 847 to 1,460). Norn's
   "working" clears on that line (`chat.mjs:344-351`, `:573`). Across the seven warm cases above Norn's turn ended 1.1 to 6.7 s
   after the raw CLI's, median 4.6 s. MEASURED. Why the CLI is slower without the flag: not known (GUESS: work it does after a turn).
3. **A steered message leaves "working" on for 15 s.** A message written mid-turn is often folded into the running turn (one
   result for two sends). Norn then still counts a turn as owed and drops it only after 15 quiet seconds (`chat.mjs:202`,
   `:348-350`). READ, not measured: the Norn probe's second message became its own turn. 41 of his 119 messages were steered.
4. **Every thread line costs a full page-data fetch.** A chat line pokes the scheduler (`index.html:402-403`), which waits
   120 ms, then `paintThread` fetches `/api/home` and sets the whole thread (`index.html:387-394`). `/api/home` builds much more
   than the thread: the inbox, the runs, 400 ledger lines, the agents, the usage (`server.mjs:1558-1585`). While one render runs,
   later lines wait for it (`motion.mjs:20-24`): a burst of tool lines paints in steps of 0.27 to 0.54 s. MEASURED. The repaint
   itself is small (9 to 10 ms): the fetch is the cost, not the drawing.
5. **The idle stop.** The process is stopped 15 minutes after the last turn (`chat.mjs:37`, `:440-443`; `policy.mjs:264`,
   `:411`). The next message pays the start and the resume: first text at 1,170 / 4,273 ms against 415 to 463 ms warm. MEASURED.
   His messages come in bursts with long gaps (12-02: 09:58, then 11:12, then 13:25. READ, `evidence/turns-7a5ca181.txt`), so
   the first message of a burst usually meets a stopped process.
6. **The send path does work before it answers.** Each send reads the records and the runs files whole for the NEWS block
   (`chat.mjs:462`, `:140-152`): 11 ms on sappers, 35 ms on norn, 57 ms on kestrel (medians of 7). The POST answers only once the
   thread lines are on disk (`server.mjs:2307`), then the page fetches `/api/home` again (`index.html:443`). MEASURED. Small.
   His own line shows at once as "sending" (`index.html:439`): that part is right.
7. **He cannot stop a turn.** The chat routes are approve, undo, pick, default and send (`server.mjs:2308-2327`). There is no
   interrupt. The CLI takes one: answered in 4 ms, the turn's result 13 ms later, the session answers again after. MEASURED.
8. **Writing while it works is not refused, but it is blind.** The message goes straight into the CLI's input
   (`chat.mjs:454-468`) and the CLI takes it at the next step or as the next turn. MEASURED (both). The page shows no "waiting"
   and no "taken". While a hand-off or a Settings restart rolls the process, messages wait in Norn (`chat.mjs:281`, `:482-486`).
9. **Nothing is pushed into the session.** What the check-ins did and the mail to the controller ride "in front of the owner's
   next message" only (`chat.mjs:460-468`; `CHAT.md:29-30`). Nothing but his message and Norn's hand-off starts a turn. His
   message in a question's thread wakes a check-in, not the chat (`gate.mjs:80`, READ in inbox-thread DIAG point 3).
10. **Polls on the way.** The approval cards and done cards reach the thread through a folder polled every 500 ms
    (`chat.mjs:314`). Record changes reach a page through the state stream, which polls the files every 1,000 ms
    (`engine/dash/stream.mjs:30`, `:140`); inbox-thread D1 measured 1,012 ms from a reply to the page's event.
11. **The chat lives on one page.** The chat stream is opened only while the Controller tab is shown (`index.html:277`,
    `:398-404`). Every paint rebuilds the page area (`index.html:300-304`, `:347`). Leave the tab and the controller is out of
    sight. The process itself is not tied to the tab (`server.mjs:1502`, `:1513-1521`).
12. **Tool activity is names only.** A run of tools is one row of names (`engine/dash/home.mjs:110`). Arguments, results and
    durations are not drawn (results are kept, 4,000 characters, `chat.mjs:38`, `:340`). Thinking is no event (`claude.mjs:166`).

Not a cause: the Norn MCP server. It answers `initialize` in 600 to 1,105 ms (n=3) but starts beside the CLI; a fresh session
reached its init at 2,461 to 2,651 ms with it and 1,059 / 3,155 ms without it (n=2). MEASURED: no clear cost.

OPEN: the model's own time to the first character with his real context (84k to 300k tokens) and a cold prompt cache. The probe's
context was tiny. Stage L3's per-turn number shows it on the real thread.

## 3. The design

Each part: the proper option first, then every real alternative and why it loses.

### 3.1 The session's process

**Proper: one session per project, kept warm while a Norn window for that project is open, resumed otherwise.** The dashboard
server owns it, as now (`server.mjs:1513-1521`; one chat per project, `chat.mjs:169-188`). New: a page that shows the window
"attaches"; the first attach starts the process and resumes the session with no message, so the first message never pays the
start. The idle clock runs only while no page is attached. Cost: 200 to 400 MB of RAM per warm process (READ, `policy.mjs:264`),
normally one. No tokens while idle (GUESS until L4's test: a resume with no message makes no model call).
What major tools do: the agent runs as a long-lived process on a server and the view attaches and detaches (Claude Code's remote
control, VS Code remote, a Jupyter kernel). READ from memory of their public docs.

Alternatives:
- As now: start on a message, stop after 15 idle minutes. Costs 0.75 to 3.9 s on the first message of every burst. Rejected.
- Always warm, every project. RAM for projects nobody looks at (kestrel had 0 record events in 8 h, MEASURED). Rejected.
- Keep the prompt cache warm with a timed ping. Each ping re-reads the whole context (up to 300k tokens) every few minutes for
  nothing. Rejected: it spends usage to save about a second.
- Call the model API directly, without the CLI. No process to start, but Norn would rebuild the harness (tools, permissions,
  MCP, resume) and leave the subscription for API billing. Rejected; a money matter if ever wanted.
- The vendor's SDK instead of the CLI process. It starts the same CLI underneath. No gain. Rejected.

The hand-off at the controller's context row stays as it is (270 / 300 / 350k, `policy.mjs:63`; `ctxlimit.mjs:65-80`).

### 3.2 Streaming text and tool activity to the page

**Proper: stream every character and every tool step, on one pushed stream, and draw by adding, never by fetching.**
- Adapter: add `--include-partial-messages`; map the CLI's `stream_event` lines to live events: a text piece, thinking on and
  off, a tool starting, a tool's result with its duration. The thread file keeps one line per whole block, as now: the record
  does not change shape.
- `chat.mjs`: a second, in-memory channel for live events. A page that joins mid-answer first gets the text so far and the open
  tools, then the pieces.
- Server: the chat's lines and live events ride on the page's one existing state stream (`/api/stream`), not on a second
  connection. A browser allows about 6 connections per site over HTTP/1.1; two streams per open tab would use them up at three
  tabs. READ (browser rule, from memory). The separate `/api/chat?live=1` stream is removed with its page code (no shim).
- Page: one conversation component with its own root. A line adds one row (0.2 ms). A text piece is written into a text node
  (0.1 ms), at most once per frame. It loads the last 80 events once (`GET /api/chat/tail`) and older ones on scroll-up. It
  never fetches `/api/home` for a line.
- Tool rows show the tool, its short argument, a running clock, then a tick and the duration. A click opens the kept result.
- The state line clears on the turn's real end (0.5 to 0.9 s after the last character with the flag, MEASURED).
What major tools do: the model API streams text pieces over server-sent events and chat pages append them as they arrive.

Alternatives:
- Fix the page only (add rows, keep whole blocks). Removes cause 4, keeps causes 1 to 3: long answers still land whole. Rejected.
- A WebSocket instead of server-sent events. One socket both ways, outside the 6-connection rule. Costs a framing layer or a
  dependency in a hand-written server, and it must also pass the paired-phone path. Server-sent events plus a POST is what the
  chat products use and what Norn already has. Rejected.
- Polling. Rejected.

### 3.3 Writing while it works

**Proper: the box is never locked. Enter sends now; Esc stops the turn.** MEASURED: the CLI takes a mid-turn message at the next
step, or as the next turn, and takes an interrupt in 4 ms.
- Enter while it works: the message shows at once with a "waiting, goes in at the next step" chip. `--replay-user-messages`
  (READ: `claude --help`) makes the CLI echo a message when it takes it; the chip turns into the plain line then. The same echo
  replaces the 15 s guess of cause 3.
- Esc or the Stop button: an interrupt (`POST /api/chat/interrupt`). The thread says "stopped by you". Waiting messages stay.
- Nothing else by default. Two keys, as in the harness he uses.
What major tools do: Claude Code queues typed messages and stops on Esc; Codex calls the mid-turn kind "steer".

Alternatives:
- Norn holds messages until the turn ends. Simple, but it drops steering, which a third of his messages used. Rejected.
- Every new message stops the turn. Loses work in flight. Rejected as the default.
- Editing or withdrawing a waiting message. The CLI's reply to an interrupt lists what is still queued (`still_queued`,
  MEASURED), but a withdraw call is not known. Left out; GUESS that it is possible.

### 3.4 Events pushed into the session

**Proper: Norn starts a turn for the events that matter, classed in code, counted and capped.** The session stops being
something he must poke with "status?".

| Class | Events | What happens |
|---|---|---|
| Wake now | his message or pick in a question's thread; a run ending on a lane the chat holds; a refused landing or a red gate; urgent mail to the controller; a reminder coming due | one turn starts (or the event is steered into the running one) |
| Ride along | check-in acts, other mail, runs of lanes it does not hold | in front of the next turn, as today's NEWS |
| Never | the chat's own writes, heartbeats | nothing |

- One reader: `eventsSince(cursor)` replaces `newsSince` (`chat.mjs:140`) and feeds both the wake and the NEWS block.
- The wake is a line to the model that starts "NORN EVENT (from Norn, not the owner's words)". The thread shows a thin line:
  "Norn told the controller: RUN-612 ended DONE".
- His words in a question's thread ARE his words. The event carries them as a thread line of their own kind, and the verbatim
  guard (`chatact.mjs:116-121`) accepts them for that question only. Nothing else in an event can be recorded as his.
- Events within 2 s make one turn. A cap per hour (a Settings row, default 12): past it, events ride along.
  Rate today: sappers had 421 record and run events in 8 h; 30 % of minutes had at least one; in such a minute the median is 2,
  the p90 6, the max 22. MEASURED (`evidence/evrate.txt`). So classes and a cap are needed; a turn per event would be 143
  minutes of the 480 with a turn.
- One answerer. The gate must not also wake a check-in for a message the chat took. This is inbox-thread S3 ("seen and one
  answerer"); E1 builds on it and does not redo it.
- Faster source: watch the records folder for a change, keep the 1,000 ms poll as the net.
- With no window open, who acts is an owner question (7.3).

Alternatives:
- The model polls (a loop or timers, as the hand session did: 117 timers, 79 monitors). Burns turns on nothing. Rejected; he
  stopped one himself.
- NEWS only, as now. He must ask (12 status messages, 5 "where is the reply"). Rejected.

### 3.5 The window

**Proper: a controller window that is part of the dashboard's shell, per project, with three states and a phone form.**
The dashboard changes pages in place (`index.html:263-299` swaps the page area), so a window mounted outside that area is never
rebuilt by a page change. Its state (mode, size, place, project) is kept per device in the browser.

| State | Desktop | Phone (700 px and less) |
|---|---|---|
| Minimized | a bar at the bottom right: project, what the controller does now with a clock, its last line, a count of what needs him | the same bar above the bottom tabs |
| Floating | 452 x 640 px, moved by its head, resizable, over any page | not offered |
| Docked | a 460 px column on the right; the page gets narrower and nothing is covered; below 1,100 px it floats instead | not offered |
| Open on a phone | | a full sheet above the bottom tabs with two tabs: Chat, Inbox |
| Maximized | the window takes the page area (needed if a page is removed, 3.7) | the sheet already is |

- It follows the header's project. A switcher in its head changes project (3.8).
- Esc stops a running turn when the box has the focus; otherwise it minimizes.
- 390 px: the mock page reports a document width of 390 px in a 390 px viewport, no sideways scroll. MEASURED on the mock only.
What major tools do: editor assistants dock a chat column on the right and can float it; support messengers minimize to a
launcher with an unread count. READ from memory of the products.

Alternatives:
- A real second browser window (pop-up). Floats outside the tab, but pop-ups are blocked by default and do not exist on a
  phone. Rejected.
- The browser's always-on-top document window. It would stay over other programs. One browser family only. Not now; a later
  option if he wants the controller over his editor.
- A page only, as now. Fails goal 3. Rejected.

Known cost of floating: it covers part of the page (in `cw-min-1440.png` the bar sits on a lane row's buttons). Docked covers
nothing and costs 460 px of width.

### 3.6 The inbox side panel

**Proper: the Inbox comes to the window as a panel beside the conversation, built from the Inbox page's own card.**
- The panel uses the same question card as the Inbox page (`engine/dash/pages/inbox.mjs`): options as cards, the
  recommendation with its why, the thread, the answer box. New: a picture on an option card (the option carries image paths;
  they are served by the existing `/api/file`, inside the allowed roots only, `server.mjs:1594-1607`).
- One tap: pick a card, then one "Choose" button. The dashboard records the answer itself, his words exactly as typed, with no
  model in between (as the Inbox page does today). The controller is told in the same second (a wake event) and replies.
- When he answers in the conversation instead ("q7: your recommendation is ok q8: ...", d44eb797 #30), the controller records
  each answer with `norn_answer` in the same turn, in his words (`CHAT.md:22-24`).
- One flow: his message in a question's thread shows in the conversation as his line, tagged with the question; the reply shows
  as the controller's line with the same tag. The record stays the question's thread.
- A new question opens nothing by itself. The count on the window goes up and the conversation gets a line with an "open" button.
- Four views in the panel: Needs you (questions and cards that wait on a tap), Now (what runs and waits), Orders (his standing
  orders and today's rulings), Resolved. The last three are the Controller page's side columns today (`server.mjs:1579-1584`)
  and the Inbox page's third view (`inbox.mjs:13`). Four views is the limit of the house rule.
- Desktop: the window widens to 960 px, panel left, conversation right. Docked: the panel opens over the page beside the dock.
  Phone: the sheet's Inbox tab.

Alternatives:
- A link from the window to the Inbox page. He leaves the conversation to answer. Fails goal 4. Rejected.
- Questions only as cards inside the conversation. A question with four pictures between tool rows scrolls away while the
  controller works. Rejected as the only place; a short line with a button stays in the conversation.

### 3.7 The Controller tab and the Inbox page

His call (questions 7.1 and 7.2). What each option costs, under the house rules (no shims; one name per page; 3 or 4 views):

| Option | What he gets | Cost |
|---|---|---|
| A. Remove both pages; the window is the one home | one place, as he put it | every link, id, test and doc of `controller` and `inbox` moves or goes (`ui.mjs:27,30`, `shell.mjs:100,106-111`, notification links, the inbox-live and home tests); the bottom bar on a phone drops from five entries to three plus the window bar; the window needs the maximized state. About 2 stages (GUESS) |
| B. Keep both pages; the window is added | least to build | the conversation exists twice (tab and window): two boxes, two scroll places, two drafts. Against "one place" |
| C. Remove the Controller tab; keep the Inbox page | the window is the controller; the Inbox page stays the wide list | one page removed (about 1 stage); the question cards live in two places, from one component |
| D. Remove the Inbox page; keep the Controller tab | | the tab is then a second copy of the window. No gain. Rejected |

Whatever he picks, the removal is the last stage (X2), after the window has met its numbers and Sappers has moved. Until that
stage the two pages are the product as it is, not a fallback.

### 3.8 Work across projects

Today he orders Norn work from the conversation that controls sappers (1.1, classes D and I).

**Proper: one controller per project, a switcher in the window, and one command to speak to another project's controller.**
- The window's head switches project. Each project keeps its own session, records, holds and memory.
- `/to norn make a fix lane for the inbox thread faults`: a Norn command (no model turn in the project he is in). Norn puts his
  exact words as HIS message into the norn controller's thread and starts its turn. Both threads get a line. His words stay
  his: the verbatim guard holds in the target thread.
- Controller to controller: mail to the other project's controller address, which exists; with 3.4 urgent mail wakes it.

Alternatives:
- One machine-wide controller over all projects. It is what the hand session is. One context for everything (the sappers hand
  session averaged about 302k tokens per call, usage-context PLAN section 0), and a second kind of controller beside the
  per-project ones. Rejected as the default; it is question 7.4's option b.
- Let a project's chat pass `--project other`. Norn injects that flag itself and refuses it from the model
  (`chatact.mjs:52`). One controller would write in another's records behind its back. Rejected.
- Keep a hand session for the cross-project work. Fails goal 1. Rejected.

## 4. The shell duties

| Duty | How often by hand (1.2) | Proper home | Stage | Meanwhile with `chat_raw_shell = ask` |
|---|---|---|---|---|
| Gate and land, push | 384 shell lines | Norn's merge queue: code only, the project's gate as its check (`mergeq.mjs:1-2`). It exists; the hand session still landed by hand | H1: first find why from the record (12-01 04:19 to 05:25Z: it read the queue's gate code and noted "the merge queue landed the refused tip"), then close each gap red-first | `mergeq --run` behind one card. By hand it is a card per git command: not workable |
| Deploy | 48 | a deploy step of the project (`deploy.cmd`, a time limit, "after a landing" or "on order"), run by Norn after a landing as code, recorded (commit, result, log). The strip says "deployed <commit> HH:MM", so "is it deployed" needs no model. His standing order of 11-30 ("Deploy now, yourself (certain) ...") and Q-31 already rule when | H2 | a card per ssh command |
| Pictures and benchmark pairs | 94 + 51 | a runner stage: the project's own tool run by a worker under the GPU lock and the QUIET rule, results in the lane's notes folder; pictures attach to the question's options | H3 | a card per command; the GPU lock is then the chat's to respect by hand |
| Settings files | 136 lines, 7 edits | Norn Settings through `norn_settings`: a card with the change shown (`mcp.mjs` `cardOf`). New verbs: enter a usage reading, reset the burn read, a reminder | H4 | a card per edit of `budget.json` / `project.json`: possible, but it goes round the Settings checks |
| git and PR reading | 659 | a read-only tool: log, status, diff, show on the project and the lane worktrees; `norn usage`, `guard`, `size` as read verbs | H5 | a card per read: far too many |
| Briefs, agent files | 28 edits | a planner stage writes briefs; `norn instructions suggest / confirm / apply` exist for agent files | none | a card per edit |

What `ask` is: every shell, edit and sub-agent call of the chat becomes an approval card that waits 30 minutes and then denies
(`chatact.mjs:39-47`, `:18`). READ. The hand sessions ran about 13 shell lines per owner message. So `ask` is a bridge for the
rare odd job, never a way to work. The frequent duties (land, deploy, pictures) need their homes before Sappers moves.

**Never reachable from a chat:**
- Keys and tokens: every `local/` folder, ssh keys, the harness's credential files, `.env` files, the dashboard's own token.
  TODAY THIS IS NOT ENFORCED: Read, Grep and Glob are allowed for any path (`chatact.mjs:38,44`; `mcp.mjs:630-631` allows
  without looking at the path). READ, not exercised here. Stage S0 proves it red and closes it.
- Force-push, history rewrites, deleting branches or worktrees, money on outside services (DECISION-RULES class iii).
- Widening its own reach: the rows `chat_raw_shell` and the approval settings are not the chat's to change, not even behind a
  card (today a Settings change from the chat is a card, `chatact.mjs:32`). S0 refuses those rows outright.
- `chat_raw_shell = on`. With it the chat needs no tap for anything.

## 5. Mock-ups

Pictures in `evidence/shots/`, made with `norn shot` from `evidence/mock/cw.html`. Nothing here is called right: he judges.

| Picture | Shows |
|---|---|
| `cw-float-1440.png` | the window floating over the Lanes page: a pushed event line, an approval card, live tool rows with durations, an answer mid-stream, one waiting message, Stop |
| `cw-dock-1440.png` | docked: the page narrower beside it |
| `cw-min-1440.png` | minimized: the bar with the state, the last line and a count of 3 |
| `cw-inbox-1440.png` | the inbox panel beside the conversation: a question with four option cards, each with a picture, one recommended and selected |
| `cw-float-390.png`, `cw-min-390.png`, `cw-inbox-390.png` | the phone forms: the sheet with Chat and Inbox tabs, the bar, the question card |

What is real: the page behind the window is a screenshot of the live Lanes page (`bg-lanes-*.png`); the thread rows and the
question card are drawn by the dashboard's own components and CSS; the tower pictures are real game pictures from
`sappers/out/owner/p2-base-tower-plans`. What is only drawn: the window and its states, the live tool rows, the stream caret,
the waiting chip, Stop, the pushed-event line, pictures on option cards, the panel's four views. All data is made up.
Seen faults, left for his eye: floating and the bar cover the page under them; on the phone the selected card's head wraps to
three lines.

## 6. The staged plan

One implementer run per stage, inside about 60 requests (GUESS from peers: inbox-thread's stages are sized 20 to 55). Each
stage is its own pull request. Tests are red first and run with `norn tests run <file>`; page tests run in CI only.

Order: S0 first. L1 to L4 in a row. W1 after L3. H1 to H5 beside the L and W stages (other files). E1 after inbox-thread S3 and
S4. I1 after W1. X1 when its waits are green. X2 last, on his word.

**S0. A chat reads no secret.** Scope: `engine/lib/chatact.mjs` (the read tools are judged by real path), `engine/lib/mcp.mjs`
(`approveTool` passes the input), `engine/prompts/CHAT.md`, `tests/chatact.test.mjs`. Tests: "a Read of a file in a `local`
folder from the chat is denied and says why"; "a Grep whose path is a `local` folder is denied"; "a Read inside the project is
allowed"; "a Settings change of `chat_raw_shell` from the chat is refused". Waits on: nothing. Kill: none (a refusal).

**L1. Streamed text and an on-time turn end.** Scope: `engine/lib/harness/claude.mjs` (`chatCommand`, `chatEvents`),
`engine/lib/harness/fake.mjs`, `engine/lib/chat.mjs` (the live channel, the join snapshot), their tests. Tests: "a text piece
is a live event and no thread line"; "the whole block still makes ONE thread line equal to the pieces joined"; "a subscriber
that joins mid-block gets the text so far, then the pieces"; "busy is false at the turn's result line". Waits on: nothing.
Kill: with the real CLI (`evidence/scripts/chatlive.mjs` on the new path), Norn's first live piece more than 50 ms (p50) after
the CLI's first text piece, or Norn's turn end more than 200 ms after the CLI's result = the channel is wrong.

**L2. One stream to the page, the tail, the interrupt.** Scope: `engine/dash/server.mjs` (chat events on `/api/stream`;
`GET /api/chat/tail`; `POST /api/chat/interrupt`; `/api/chat?live=1` removed), `engine/dash/stream.mjs`, `engine/lib/chat.mjs`
(`interrupt()`), tests on `tests/helpers/dash-fixture.mjs`. Tests: "a text piece reaches a stream client as a chat event";
"the tail gives the last N events and a cursor"; "an interrupt ends the turn, the thread says stopped by the owner, the next
message is answered"; "two pages get each line once". Waits on: L1; shares `server.mjs` with header-agents and inbox-thread S3
and S7 (land after them, not beside). Kill: measured in L3.

**L3. The page draws the stream.** Scope: `engine/dash/chatview.mjs` (new: the conversation component), `engine/dash/home.mjs`
(row functions per event), `engine/dash/index.html` (the Controller tab mounts it; `paintThread`, `chatLive` and the chat poke
removed), CSS, node render tests. Tests: "a line adds exactly one row and fetches nothing"; "80 pieces are written into one
text node"; "a tool start draws a running row and its result closes it with the duration"; "each turn records Enter to first
painted character". Waits on: L2. **Kill (the liveness number):** on the live sappers thread, warm: the first character is
painted within 100 ms (p50) and 250 ms (p95) of the CLI's first text piece (today 3.5 to 4.4 s late for a 1,400-character
answer, 0.27 to 0.54 s for a short one); his own line shows within 50 ms of Enter; "working" clears within 1 s of the last
character. Two rounds short of it = stop and re-plan the transport.

**L4. Warm while a window is open.** Scope: `engine/lib/chat.mjs` (attach, detach, warm start, the idle clock only when nobody
is attached), `engine/dash/server.mjs` (a stream opening or closing attaches or detaches), `engine/lib/policy.mjs` (the words of
`chat_idle_min`), tests. Tests: "an attach starts the process with no turn and no usage line"; "the idle stop does not fire
while attached and fires `chat_idle_min` after the last detach"; "a Settings change while attached restarts and warms again".
Waits on: L2. Kill: the first message after 20 idle minutes with a window open is more than 150 ms slower to its first
character than a warm one (today 0.75 to 3.9 s slower); or a warm start spends tokens.

**W1. The window on a desktop.** Scope: `engine/dash/cwindow.mjs` (new: the mount outside the page area, minimized / floating /
docked / maximized, move, resize, state per device, project follow), `engine/dash/index.html`, `engine/dash/css/cwindow.css`,
node tests of the state rules. Tests: "docking narrows the page by 460 px; under 1,100 px it floats"; "a page change keeps the
window's element (same node)"; "the minimized bar shows the state, the last line and the count"; "a reload restores mode and
place". Waits on: L3; header-agents (it reshapes the header and shares `index.html` and CSS). Kill: a page change that rebuilds
the conversation (a lost draft or scroll place) on the fixture = the mount is wrong.

**W2. The window on a phone.** Scope: `cwindow.mjs`, CSS, page tests (CI). Tests: "at 390 px the open window is a sheet and the
document is 390 px wide"; "the box stays above the on-screen keyboard"; "the bar sits above the bottom tabs". Waits on: W1.
Kill: on his own phone the box is covered by the keyboard or the page scrolls sideways (his eye).

**W3. Writing while it works.** Scope: `chatview.mjs`, `cwindow.mjs`, `engine/lib/chat.mjs` (the CLI's echo of a taken
message; the 15 s settle guess removed), `claude.mjs` (`--replay-user-messages`), tests. Tests: "a message sent while busy shows
waiting until its echo"; "Esc while busy posts one interrupt"; "a turn never disables Send"; "busy clears at the result when a
message was folded into the turn". Waits on: L2, L3. Kill: a message typed while busy that is neither shown waiting nor taken
within 1 s on the fixture.

**E1. Events into the session.** Scope: `engine/lib/chatevents.mjs` (new: `eventsSince`, the classes), `engine/lib/chat.mjs`
(wake, the 2 s join, the hourly cap; `newsSince` folded in), `engine/dash/stream.mjs` (watch the records folder),
`engine/lib/gate.mjs` (no check-in wake for a message the chat took), `engine/lib/policy.mjs` (two rows),
`engine/prompts/CHAT.md`, tests. Tests: "his message in a question's thread, with a window attached, starts ONE turn whose line
starts NORN EVENT"; "his thread words may be recorded for that question and no other"; "five events in 2 s make one turn"; "the
13th wake of an hour rides along"; "a run ending on a lane the chat does not hold wakes nothing"; "no check-in is woken for a
message the chat marked seen". Waits on: inbox-thread S3 and S4; L1. Kill: replaying the last 8 h of sappers records gives more
than 12 wake turns in any hour, or one event answered by both a check-in and the chat.

**I1. The inbox panel.** Scope: `cwindow.mjs` (the panel, four views), `engine/dash/pages/inbox.mjs` (the card for both homes),
`engine/dash/server.mjs` (a link that opens a question in the window), tests. Tests: "Choose posts the option key and his typed
words unchanged"; "a link with a question id opens the panel on it"; "at 390 px the option cards are two columns with no
sideways scroll" (CI). Waits on: W1, W2; inbox-thread S2 and S7. Kill: none of its own (I2 carries it).

**I2. Pictures on options, one flow.** Scope: `pages/inbox.mjs` (an option's pictures), `server.mjs` (`/api/inbox` carries them;
thread lines of open questions join the conversation), `chatview.mjs`, tests. Tests: "an option's picture inside the allowed
roots is drawn; one outside is not"; "his message in Q-n shows in the conversation tagged Q-n, the reply too". Waits on: I1,
E1; ask-options (the shape of an option). Kill: on the fixture a reply to his thread message is not in the conversation within
2 s of its record; or, after the stage, the sappers records hold a "waiting for the reply" message while a reply exists.

**M1. Another project's controller.** Scope: `engine/lib/chat.mjs` (the `/to` command), `engine/dash/server.mjs` (delivery into
the other project's chat as his message), `cwindow.mjs` (the switcher), tests. Tests: "`/to norn <text>` puts his exact text as
an owner line in norn's thread and starts its turn; the source thread gets one Norn line and no model turn"; "an unknown
project is refused and nothing is sent". Waits on: W1, L4. Kill: none.

**H1. Landing without a hand.** Scope: diagnosis first, in NOTES (why the hand session landed by hand: the 12-01 record named
in section 4), then `engine/lib/mergeq.mjs`, `mergecfg.mjs`, `landing.mjs` as the diagnosis names, one red test per gap. May be
two runs. Waits on: nothing. Kill: a week after it, a controller session still ran `git merge` or `git push` on the sappers
main branch.

**H2. Deploy as a Norn step.** Scope: the project schema (`deploy`), `engine/lib/deploy.mjs` (new, code only),
`engine/lib/tick.mjs` (after a landing), `engine/bin/norn.mjs` (`norn deploy`, `--run`, `status`), `chatact.mjs` (allow-list:
status tier 0, `--run` tier 2), the strip's fact, tests. Tests: "a landing with `deploy.when = landing` runs the command once
and records commit, result and log"; "a failed deploy is recorded and mailed to the controller, never retried by itself";
"`norn deploy --run` from the chat shows a card". Waits on: H1. Kill: he asks "is it deployed" in the chat after the strip
shows it (the fact is not where he looks).

**H3. Pictures and pairs as runner stages.** Scope: the project schema (`tools.pictures`, `tools.bench_pair`), a runner brief
made by Norn from a template, the attach of results to a question, tests. Tests: "a picture order queues ONE runner run with
the project's command and the GPU lock"; "its pictures attach to the question's options". Waits on: ask-options; I2. Kill: the
controller asks for the raw shell to make a picture after the stage.

**H4. Settings verbs and a reminder.** Scope: `chatact.mjs` (allow-list and tiers: a usage reading, the burn-read reset),
`engine/lib/mcp.mjs` (`norn_remind`), the records kind, the tick's delivery as a wake event, tests. Tests: "a usage reading is
recorded in his numbers and refused when they are not in his message"; "a reminder due at T wakes the chat once at T"; "the
burn-read reset is a card". Waits on: E1; the lane he ordered on 12-02 for the reset ("that should also be an option that i can
force reset", #25): check `norn lane list` first and build on it, not beside it.

**H5. Read-only git and usage verbs.** Scope: `engine/lib/mcp.mjs` (`norn_git`: an argument list, read verbs only, inside the
allowed roots), `chatact.mjs` (tier 0; `usage`, `guard`, `size` on the allow-list), tests. Tests: "`norn_git push` is refused";
"a repository outside the roots is refused"; "`norn_git log` on a lane worktree answers". Waits on: nothing.

**X1. The cut-over for Sappers. One controller at a time.** Scope: a small verb `norn chat carry --project P --file F` (starts
a fresh segment whose first message is Norn's carry-over of that file, reusing `chat.mjs:421-429`), its test, and a runbook in
the notes. The steps:
1. The hand session writes its hand-off in Norn's four headings (`ctxlimit.mjs:65-80`): open threads with record ids, promises
   to him, holds, next step. Its sources are its own files (the working brief and the resume pointer it re-reads on each wake).
2. Standing orders it kept only in its memory become records. Each is quoted with the message it came from; he confirms them
   in the Norn chat, which records them in his words. Timed ones become reminders ("re-evaluate in about 6 hrs").
3. It releases every lane hold, stops its watch scripts and timers, and ends. From that minute it writes nothing to Norn.
4. Settings for sappers: the chat's model and effort as he runs it now, the wake on, the shell switch as he rules (7.5).
5. `norn chat carry` starts the Norn controller from the hand-off. It calls `norn_boot`.
6. Check: `norn usage` shows the chat's row and no new hand-session row for sappers.
Waits on: S0, L1 to L4, W1 to W3, E1, I1, I2, H1, H2; inbox-thread S1 to S7; usage-context S1 (the count) and S6 (the generated
controller state the carry-over starts from). H3 to H5 before it or after it per 7.5.
Kill: in the 3 days after the cut he opens a hand harness session for a sappers controller duty more than twice (a transcript
with `norn` calls for sappers) = the requirement table missed a duty. Stop, list the duties from that transcript, re-plan.

**X2. The pages go (per 7.1 and 7.2).** Scope: delete the Controller tab and / or the Inbox page with every link, id, test and
doc, moved to the window. Waits on: X1 and his word. Kill: none.

## 7. Owner questions (none answered)

Not filed by this run: a planner run may not create a question (inbox-thread DIAG point 7), and the run-end path would post
them without the owner-only mark, so a check-in could rule them. They are in `owner-questions.sh` beside this plan: seven
`norn rec add question ... --owner-only` calls for the controller to run, one question each.

1. **Does the Controller tab go once the window works?** Cost of removing: about 1 stage; every link and test moves.
   a. Yes: the window, with a maximized state, is the one home. b. No: keep the tab beside the window (the conversation exists
   twice). Recommended: a. One place is the goal he stated; two boxes for one conversation is the trouble he is leaving.
2. **Does the Inbox page go in favour of the window's inbox panel?** Cost of removing: about 1 stage; notification links must
   open the panel.
   a. Yes: questions are answered in the panel, maximized for a long list. b. No: keep the page as the wide list; the panel
   shows the same cards. Recommended: a, as the last stage, for the same reason as 1.
3. **When no Norn window is open, who acts on an event?** Cost: a wake turn re-reads the controller's context (up to 300k
   tokens), capped at 12 an hour.
   a. The controller session only while a window is open or on lanes it holds; otherwise the check-ins, as today.
   b. The controller session always; it is woken with no window open. c. Never: events only ride with his next message.
   Recommended: a. It is how lanes are already shared (`CHAT.md:25-28`), and it bounds the cost while he is away.
4. **How does he order work in another project from the window?** Cost: one stage (M1) for a.
   a. One controller per project, a switcher, and `/to <project>` that hands his exact words to that project's controller.
   b. One machine-wide controller over all projects (one context for everything; a second kind of controller).
   c. Keep a hand session for cross-project work. Recommended: a. Each project keeps its own memory and cost.
5. **At the Sappers cut-over, is the chat's shell switch off or ask?** Cost of off: the cut-over waits for H3 to H5 (three more
   stages). Cost of ask: a tap for every shell command the controller falls back to.
   a. Off: every duty has its home first. b. Ask for the first days; H3 to H5 follow. c. On (no taps): not advised; S0 or not,
   the chat could then run anything. Recommended: a. The hand sessions ran about 13 shell lines per message; cards do not
   carry that.
6. **Which state does the window open in the first time, on a desktop?** Cost: none; it remembers his last choice after.
   a. Docked (nothing covered, 460 px of width). b. Floating (covers part of the page). c. Minimized.
   Recommended: a at 1,280 px and wider, for the reason in 3.5; the pictures are his to judge.
7. **Is the whole plan a go?** Cost: 19 stages, about 19 implementer runs (GUESS).
   a. All of it, in the order of section 6. b. The live window, the events and the inbox panel only (S0, L, W, E, I, M: 12
   stages); a hand session stays for the shell duties. c. Liveness only (S0, L1 to L4: 5 stages), then decide.
   Recommended: a. Only a ends the second harness; L3's kill number is the checkpoint whichever he picks.
