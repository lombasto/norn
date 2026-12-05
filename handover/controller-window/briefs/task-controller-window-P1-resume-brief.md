# Norn / lane `controller-window` / stage P1: the controller inside Norn, as live as a harness: what the owner needs, the design, the staged plan

Agent: planner. Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md
(rule 9: proper design by default). Worker: Fable 5.2, xhigh (the owner's own choice for this stage), the 1M window (it reads
transcripts and the dashboard widely). NOTES ONLY: no code, no commit. Mock-ups as pictures are wanted (see Checklist 5).

Written by the Sappers controller chat (a hand-run Claude Code session) on the owner's words of 2026-12-02, about 2:25 PM CST,
verbatim:

> "and yeah I go with your recommendation though i like having the instant responsiveness of this controller session as i work
> around in norn. that means our own controller shell per project should not just only be viewable in the controller tab /
> inbox, but maybe those things should be removed in favor of a floating controller session window that can be docked/minimized,
> and maybe the inbox would be like a sidepanel that pops up to that session to make answering questions more visual/attractive?
> thoughts? let's figure this out - it's worth a fable 5.2 extra high to help us plan this by gleening what we need by how i
> stated i use norn + controller sessions and how we can then move it to being entirely norn contained without needing to run a
> separate instance of a harness to control the controller, so to speak. it also needs to be just as fluid, fast as the actual
> harness i am using now (claude code) - the way it works doesn't feel "live" like the actual harness does, lots of response and
> input delays etc."

"Your recommendation" was: move each project's controller out of a hand-run Claude Code window into Norn's own controller chat,
and give the shell duties (gate and land, deploy, pictures and benchmark pairs) a home in Norn itself; usage-context PLAN R1,
owner question 1 (Q-a-141), recommends the same. Earlier the same hour: "make sure to create a norn fix lane for this, these
inbox controller chats have been rife with problems ... why can't it just work flawlessly" (lane `inbox-thread`, stage D1: its
fault list is evidence for this plan; do not redo its diagnosis).

## The goal, in his terms

1. ONE place: the controller of a project lives in Norn. No second harness window to "control the controller".
2. It feels like the harness he uses now: he types and it answers at once, he sees it work as it works (text and tool activity
   as they happen), he can write while it is busy, nothing waits on a page reload or a poll.
3. It is with him wherever he is in Norn: a controller session window that floats over any page, docks and minimizes, per
   project.
4. The inbox comes TO that session: a side panel of the questions, visual (the choices as cards, pictures inline, the
   recommendation, one tap), answered beside the conversation; his thread messages and the controller's replies are one flow.
5. Whether the Controller tab and the Inbox page are removed in favour of this is HIS call: put it to him with what each
   option costs (CLAUDE.md: no shims, a page has 3 or 4 views, one name per page, 390 px must not scroll sideways).

## Read first (by line range; grep to find places)

1. `engine/prompts/CHAT.md` (whole, short): what the chat controller is told today.
2. `engine/lib/chat.mjs` (header lines 1-13, the turn loop, how a turn's text reaches the page, `chatCost`), `chatact.mjs`
   (tiers, cards), `mcp.mjs` near `chat_raw_shell` and `norn_boot`, `ctxlimit.mjs:65-80` (hand-off), `policy.mjs` near
   `chat_idle_min`, `chat_hold_min`, `chat_raw_shell`. The dashboard's chat and inbox pages (find them from `subviewPage`).
3. ~/dev/sdd-codex-reviews/usage-context/PLAN.md: section 0 item 1, section 1.4, section 5 question 1.
4. ~/dev/sdd-codex-reviews/inbox-thread/task-inbox-thread-D1-brief.md: the nine faults of 2026-12-02.
5. HOW HE USES A CONTROLLER SESSION, from the record, not from guesswork. The transcripts are large: do NOT read them whole.
   Pull only the owner's own turns (type user, not tool results) and the kind of act that followed each, with a throwaway script
   kept in the lane's evidence folder:
   - ~/.claude/projects/~-dev/7a5ca181-8ca6-4726-bc80-5d22e627d7cf.jsonl (2026-12-02, about 9:40 AM
     to 2:30 PM CST: the day this brief comes from)
   - ~/.claude/projects/~-dev/8e9cecbe-*.jsonl (the same morning, earlier)
   - ~/.claude/projects/~-dev-sappers/ (the long controller session d44eb797 of 11-29 to 12-01)
   Class what he asks for: status; "why" questions about usage or behaviour; rulings relayed in chat; "set up lanes"; settings
   changes (caps, slots, marks); "is it deployed"; messages sent while the controller is mid-task; and what the controller did
   that needs a shell (gate, merge, push, deploy over ssh, pictures, benchmark pairs, file edits of project.json / budget.json /
   AGENTS.md). Count them. That table is the requirement.

## Checklist

1. **The requirement table** (above), with counts, and the list of things the hand session does that Norn's chat cannot do
   today, each with: is it a controller's job at all, or Norn's (the merge queue with the project's gate as its check, a deploy
   step after a landing, a runner stage for pictures), or an approval card.
2. **Why Norn's chat does not feel live: MEASURED, not guessed.** Time from Enter to first visible character and to the end of
   a short answer, in Norn's chat and in Claude Code on this machine, for: a warm session, a session Norn stopped as idle
   (`chat_idle_min`), a turn with tool calls. Where each delay sits (process start and resume by session id, the MCP start, a
   poll interval in the page, text held until the turn ends instead of streamed, input refused or queued while a turn runs).
   Name each cause with file:line. If a number cannot be measured headless, say how the owner can see it and leave it open.
3. **The design, the proper option first and every real alternative** for: the session's process (kept warm while a dashboard is
   open, or resumed; one per project); streaming of text and tool activity to the page; writing while it works (queue,
   interrupt, steer); events pushed into the session (an owner's thread message, a run ending, mail) instead of polled; the
   floating / docked / minimized window across pages and on a phone; the inbox side panel (cards, pictures, one tap, his words
   recorded verbatim in the same act: norn_answer); what happens to the Controller tab and the Inbox page; the "meta" work he
   does today from one session across projects (setting up lanes in the norn project from the sappers controller): one window
   per project, or a way to speak to another project's controller.
4. **The shell duties**: for each (gate and land, deploy, pictures / pairs, settings files) the proper home and the stage that
   builds it; what `chat_raw_shell = ask` covers meanwhile; what must never be reachable from a chat (keys, `local/`).
5. **Mock-ups**: three or four pictures (HTML mock pages shot with `norn shot`, kept in the lane's evidence folder, not in the
   repo): the window floating over a page, docked, minimized with a badge; the inbox side panel with a question card that has
   pictures. Desktop and 390 px. He judges looks by eye: no look is called right in the notes.
6. **The staged plan**: small stages (one implementer run inside about 60 requests), each with Scope, red-first tests, what it
   waits on (inbox-thread's fixes, usage-context S1 and S6, ask-options, header-agents), a kill number where a design could be
   wrong (for liveness: a time to first character it must beat). The cut-over for Sappers as its own stage: the hand-off from
   the hand session (open threads, holds, what is owed), one controller at a time.
7. **Owner questions** as owner-only questions, each ONE question, none answered; filed if your role may, else as a script
   beside the plan with the reason.

Builds on: usage-context PLAN R1; inbox-thread D1 (evidence only)
Scope: ~/dev/sdd-codex-reviews/controller-window/**
Tests: none - a plan stage changes no code
Done: ~/dev/sdd-codex-reviews/controller-window/PLAN.md holds the counted requirement table from his own turns, the measured causes of the delay with file:line, the design with its alternatives, the shell duties' homes, mock-up pictures in evidence/, a staged plan with Scope, tests, waits and kill numbers, and the owner questions filed or scripted, none answered.

Tests: none to run beyond the evidence scripts (read-only).
Stop rule: a claim about his use that the transcripts do not show: leave it out or mark it GUESS. Long command output goes to
a file; print only the tail. Never print anything from a `local/` folder.
Time budget: 240 min; 2x = stop. Hand off at the context line (`norn done --outcome handoff --handoff-file F` with a
`## Read next` list). End: `norn done` (or `--outcome stopped --why W`, or the hand-off).
NOTES: ~/dev/sdd-codex-reviews/controller-window/NOTES-P1.md

## Resume (RUN-a-2639 was lost at 2026-12-02 21:30Z when its claim was taken over; it wrote no NOTES and no result)

Do not start over. First list `evidence/` beside this brief and keep what is there: the transcript turns and tallies, the
requirement table, the chat timing measurements, the helper scripts, `mock/cw.html` and the pictures in `evidence/shots/`.
Check those results, re-run only what is missing or wrong, then write NOTES.md early and fill it as you go. Tool output was 75 %
of that run's cache reads (chat.mjs and dash/home.mjs read whole): read line ranges found by Grep.
