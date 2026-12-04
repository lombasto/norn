# Norn / lane `controller-window` / stage L1: streamed text and an on-time turn end

Repo: Norn. Read CLAUDE.md first. Rules: ~/dev/norn-projects/kestrel/rules/DECISION-RULES.md (rule 3: red first).
The owner ruled the whole controller-window plan a go (Q-a-151, DEC-a-905). This is its first liveness stage: the adapter and
the chat's in-memory live channel. No server route and no page code here: those are L2 and L3.

## Read (line ranges, never whole long files)

- ~/dev/sdd-codex-reviews/controller-window/PLAN.md: lines 100-185 (the measured times and the 12 causes, each
  with file:line), 211-227 (the stream's design: the "Adapter" and "`chat.mjs`" bullets are this stage), 426-431 (L1).
- `engine/lib/harness/claude.mjs` lines 160-246 (`chatEvents`, `chatCommand`); `engine/lib/harness/fake.mjs` (35 lines);
  `engine/lib/harness/common.mjs` about lines 30-40 (the chat contract of an adapter).
- `engine/lib/chat.mjs` (593 lines): its header, lines 261-340 (`createChat`, the loop over `chatEvents`) and the ranges
  PLAN 2.2 names. Check each file:line of the plan against main first: main has moved since the plan was written.
- `tests/chat-events.test.mjs` and `tests/fixtures/chat/README.md` (how a recorded stream replays through `chatEvents`).

## Checklist

1. Red tests first, in `tests/chat-events.test.mjs` (the adapter) and `tests/chat.test.mjs` (the channel):
   - a text piece is a live event and makes no thread line;
   - the whole block still makes ONE thread line, equal to the pieces joined;
   - a subscriber that joins mid-block gets the text so far and the open tools, then the pieces;
   - busy is false at the turn's result line.
2. Adapter: `chatCommand` adds `--include-partial-messages`; `chatEvents` maps the CLI's `stream_event` lines to live events:
   a text piece, thinking on and off, a tool starting, a tool's result with its duration. The fake adapter's scripted CLI
   (`engine/bin/fake-chat.mjs`) emits the same lines, so no test needs a real claude.
3. The live event kinds are Norn's own names, written down once in `common.mjs`'s chat contract, and say nothing of one CLI
   (the hub stays harness-agnostic). An adapter with no partial output (`codex.mjs` today) emits none; whole blocks still
   arrive as now. Do not change `codex.mjs`.
4. `chat.mjs`: a second, in-memory channel for live events beside the thread file (subscribe, unsubscribe, the join
   snapshot). The thread file keeps one line per whole block: the record's shape does not change. Busy clears at the turn's
   result line (PLAN 2.2, the late turn end).
5. The kill number, measured once with the real CLI: run `evidence/scripts/chatlive.mjs` from the plan's folder against the
   new channel (the plan's probe: claude-sonnet-5-5, medium; at least 5 warm turns). Write to NOTES: Norn's first live piece
   after the CLI's first text piece (p50) and Norn's turn end after the CLI's result. More than 50 ms or more than 200 ms =
   the channel is wrong: end STOPPED with the numbers; do not tune a test to pass.

Builds on: none
Scope: engine/lib/harness/claude.mjs engine/lib/harness/fake.mjs engine/lib/harness/common.mjs engine/lib/chat.mjs engine/bin/fake-chat.mjs tests/chat.test.mjs tests/chat-events.test.mjs tests/harness.test.mjs tests/fixtures/chat/** ~/dev/sdd-codex-reviews/controller-window/**
Tests: `norn tests run tests/chat.test.mjs tests/chat-events.test.mjs tests/harness.test.mjs`
Done: the four tests above pass, the two measured numbers are in NOTES and inside the kill line, committed on the lane branch.

Stop rule: `engine/dash/**` is not this stage (L2, L3): a change needed there = stop and name it. A new recorded stream in
tests/fixtures/chat follows that folder's README and holds no secret. Never print anything from a `local/` folder. Long
command output goes to a file; print only the tail. Run the covering test files only (DIR-24), never the full suite.
Time budget: 120 min; 2x = stop. End: `norn done` (or `--outcome stopped --why W`, or `--outcome handoff --handoff-file F` with a
`## Read next` list). The notes file is NOTES-L1.md: append your end marker as its LAST line.
