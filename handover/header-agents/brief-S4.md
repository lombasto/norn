# Norn / lane `header-agents` / S4: a home publishes its caps, so the other home's count reads n / cap

Directive DIR-a-88, roadmap item RM-a-77. Agent: implementer. From the plan of RUN-a-2316
(`~/dev/sdd-codex-reviews/header-agents/PLAN-header-agents.md`; the why is in `SPEC-header-agents.md` section 5).
This stage does not wait for the owner's pick of the line's form.

## The owner's words

"also it should show info about a synced system there as well (home b in our case)".

## Before you write code: home b is told

This stage changes what a home publishes to the shared ledger, and the two homes share one repo. Home b's controller said
(MAIL-b-239, relayed in MAIL-a-380): "If a stage needs b to publish its caps or worker counts to the ledger, b reads your mail
before it is queued." Check with `norn mail list --project norn` that a mail about this stage reached home b and what b
answered. If none did, send one (`norn mail send --project norn --to role:controller --subject ... --body ...`, asking the
controller to relay it to home b) that names the file, its fields and that an older Norn simply publishes none, then go on:
the change is additive and b's answer does not gate the code, only the merge. Say in your notes what was sent and answered.

## What is there today (read these lines, not the files whole)

- `engine/lib/sync.mjs` l.34 `HOME_FILES`: the files a home publishes per synced project (`home.json`, the shared logs,
  `relay.jsonl` ...); l.63-71 `homeWalk`; l.75-98 the receipt `seen.json` the fetch writes per project (the pattern to follow:
  written only when its bytes change, so an unchanged file costs no publish).
- The other home's files land under `<state>/<project>/homes/<id>/` (live: `home.json`, `records.jsonl`, `roadmap.jsonl`,
  `mail.jsonl`, `waivers.jsonl`, `seen.json`). Find the fetch step that writes them before you add a file.
- The caps are machine-local: `budget.json` (`max_claude_workers`, `merge_workers`, `max_codex`, the own-account caps, the
  per-project share: `shareOf`, `engine/dash/server.mjs` l.338 and l.885).
- `/api/strip` `headcount.homes[].caps` is `null` (S2) and nothing on the page draws caps yet.
- `docs/MULTI-HOME.md`: what a home publishes, in words.

## What to build

1. A home writes `caps.json` into each synced project's state and publishes it with the other home files:
   `{ max_claude_workers, merge_workers, max_codex, own: { <executor>: cap }, share: { reserve, ceiling }, at }` (`share` is that
   project's). (DEC-a-747) Publish the **effective** caps dispatch enforces: `merge_workers` through `mergeWorkers`
   (`engine/lib/runs.mjs` l.547), each own-account executor's configured or default cap (`engine/lib/executors.mjs` l.73);
   `null` only where no limit is enforced. Red-first test: with no override the file reads the default, not `null`. Written only
   when its content changes (`at` is the time of the change, not of the pass), so it adds no publish of its own.
2. The fetch brings the other home's `caps.json` beside its `seen.json`.
3. `headcount.homes[].caps` is that file's content, or `null` when the home publishes none (an older Norn there, or not fetched
   yet). `null` stays a real state: the page says "caps not published" for it (in the tooltip).
4. If S5 (the Workers box, `SPEC-header-agents.md` section 10) has landed, its home b chip and the home b row of its open list show the
   other home's workers, merge and Codex as n / cap when the caps are there, with `as of <at>` in the tooltip. If not, change no
   page code: S5 draws them from `headcount.homes[].caps`. (S3's table is merged into S6 and is not built: REDRAW RUN-a-2361.)
5. `docs/MULTI-HOME.md` names the new file.

## Limits

- Caps only. No heartbeats of runs, no process counts, no usage numbers leave the machine in this stage.
- No secret is in `caps.json` (it is numbers and executor names).
- Nothing is fetched or pushed by a test: temp dirs and a fixture git repo only (`tests/sync.test.mjs` shows how).
- Do not restart or change the live dashboard on port 8737, and run no sync against the real ledger.

## Look check

`after-S4-1440-light.png` and `after-S4-phone-light.png` in `~/dev/sdd-codex-reviews/header-agents/shots/`: the open
Workers list (or, before S5, the `/api/strip` answer) on a fixture where the other home publishes caps (reads `2 / 8`) and one where it does not (reads `2`, "caps not published").

Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`.

Scope: engine/lib/sync.mjs engine/lib/headcount.mjs engine/dash/server.mjs engine/dash/widgets.mjs docs/MULTI-HOME.md tests/home-caps.test.mjs tests/sync.test.mjs tests/syncloop.test.mjs tests/headcount.test.mjs tests/helpers/dash-fixture.mjs ~/dev/sdd-codex-reviews/header-agents/**
Done: home b was told and the notes say what it answered; a home publishes `caps.json` per synced project, written only on change; the other home's copy is fetched; `headcount.homes[].caps` carries it or `null`; the table reads n / cap when it is there and "caps not published" when not; `docs/MULTI-HOME.md` names the file; tests prove the write-on-change, the fetch, the null form and the table
Tests: tests/home-caps.test.mjs tests/sync.test.mjs tests/headcount.test.mjs
