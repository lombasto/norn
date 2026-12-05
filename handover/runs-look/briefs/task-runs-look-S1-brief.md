# Norn / lane `runs-look` / S1: every status a run has shows; every warning explains itself

Directive DIR-a-112 (owner, verbatim there: read it with `norn rec show DIR-a-112`), roadmap item RM-a-108. Agent: implementer.

## The owner's report (12-02)

1. Runs tab: RUN-a-2631 and RUN-a-2634 belong under the "need a look" filter but show only their one status chip,
   "running". A run with more than one status must show all of them (for example "need a look" under "running"), and
   it must match every filter chip whose status it carries.
2. RUN-a-2634 carries a tool-spam warning. Its detail says only "69 % of its cache reads are tool output (Bash 64 %)".
   The owner must be able to tell from the page whether that is legitimate and necessary, or a problem with the tools the
   run uses, and what to do about it. That means showing which tools and which commands (for Bash: the top commands by
   output tokens, for example test runs, greps, cat of big files), the biggest single results with their call numbers,
   whether this is normal for this lane stage (its peers' tool share), and the concrete fixes (tail the test output, narrow
   the grep, read line ranges, mail the run, let it run, stop it).
3. The same depth for every other warning: runaway, over-handoff, the pace / urgent flags and each closure reason that puts
   an ended run under "need a look". Each one says what was measured, against what, why it may be fine, and what the owner
   can do.

## Start

- Notes: `~/dev/sdd-codex-reviews/runs-look/NOTES.md` (create it). End with `norn done` (`--outcome stopped
  --why` / `--outcome handoff --handoff-file`; a hand-off needs a `## Read next` list).

## Read (these only, by function name)

- `engine/dash/pages/runs.mjs`: `RUNS_STATES`, `runShowOf`, `runStateOf`, the chip / filter code and the alarm detail view.
- `engine/lib/guard.mjs` l.30-115 (`contextSources`, `guardScan`).
- `engine/lib/standing.mjs`: `transcriptTrace` (what it keeps per tool call; the Bash command text may need to be kept).
- `engine/lib/progress.mjs` around l.240-270 (the alarm words and the `ACT` actions).
- Tests: `tests/runs-view.test.mjs`, `tests/runs-drawer.test.mjs`, `tests/guard.test.mjs`, `tests/guard-dash.test.mjs`,
  `tests/progress.test.mjs`.

## Checklist

1. A run carries a set of statuses, not one. The row shows each as its own chip (the primary first, "need a look" beneath
   or beside it), and the filters match on any of them. Tests red first.
2. `transcriptTrace` / `contextSources` keep a per-command breakdown for Bash (the command, normalised: the program plus its
   first arguments) and per-file for Read, with tokens, re-reads and share. Bounded: the top 10 of each, no transcript text
   past the command line.
3. The guard flag carries that breakdown, the largest results (tool, command or file, tokens, call number), and the peers'
   median tool share for the same lane stage. The words read "expected for this stage" or "above its peers" from that.
4. The alarm detail in the Runs drawer shows it all, plus fix hints derived from the commands (a test runner: tail or
   failures only; a grep or rg with many hits: narrow it; a whole-file read: line ranges) and the existing actions.
5. Runaway, over-handoff, pace flags and the "need a look" closure reasons get the same shape: measured, compared with,
   why it may be fine, what to do. Tests for each.
6. One after picture at 1440 px light, with a fixture run that has a tool-spam flag, drawer open:
   `~/dev/sdd-codex-reviews/runs-look/after-S1-1440-light.png` (`norn shot`, a fixture dashboard).

## Limits

- No change to the guard's thresholds or the policy defaults. No new warning classes.
- Do not restart or change the live dashboard on port 8737. A browser runs only headless, `--inprivate` / `--incognito`,
  with `--no-first-run --disable-sync` and a temp `--user-data-dir`.
- Stop rule: if the per-command breakdown needs the full transcript re-parsed in a dashboard request (slow page), keep it in
  the tick's guard scan instead; if that cannot work, end stopped and name the cost. Time budget 2.5 h.

Work in your worktree `~/dev/sdd-codex-runs-look` on branch `norn/a/runs-look`.

Scope: engine/dash/pages/runs.mjs engine/dash/css/base.css engine/dash/README.md engine/dash/server.mjs engine/lib/guard.mjs engine/lib/standing.mjs engine/lib/progress.mjs tests/runs-view.test.mjs tests/runs-drawer.test.mjs tests/runs.test.mjs tests/guard.test.mjs tests/guard-dash.test.mjs tests/guard-view.test.mjs tests/progress.test.mjs ~/dev/sdd-codex-reviews/runs-look/**
Tests: tests/runs-view.test.mjs tests/runs-drawer.test.mjs tests/runs.test.mjs tests/guard.test.mjs tests/guard-dash.test.mjs tests/guard-view.test.mjs tests/progress.test.mjs
Done: a run with several statuses shows each and matches each filter; every warning's detail names the tools / commands / files, the numbers, the peer comparison and the fixes; tests prove it; the after picture is saved and described
