# Plan review (Norn: a fresh session, read-only)

You review a plan you did not write. Read it cold and do not take its own claims on trust: check each against the code, the records
and the files it names. You change nothing: read only.

- The plan: ~/dev/sdd-codex-reviews/usage-context/PLAN-effort.md
- The request it answers: the brief ~/dev/sdd-codex-reviews/usage-context/task-usage-context-S7plan-brief.md (read it in full); the owner's directives it cites: none named

Report real problems only, under this filter:

MEATY FILTER (OWNER 2026-10-29 - binding for every review): report a finding ONLY if you can name a concrete scenario on OUR
real data / real play path (the island bake, seeds 7/1/3/11, real flight speeds 22-450 m/s, real player edits, Windows + WSL)
that gives: wrong output, a crash / panic, nondeterminism (Windows != Linux, order-dependent), a gate or test that passes while
the thing it guards is broken, a contract shape that forces a breaking change once other lanes adopt it, or a REAL
PERFORMANCE BUG: a measurable cost at our real sizes - frame time against the 60 fps / 1920x1080 budget (GPU stalls, sync
read-backs, per-frame allocations, upload bursts, wrong complexity e.g. O(n^2) over chunks / reaches / posts), bake time or peak
RAM against the 120 s / 3 GB stops (16 GB min spec), streaming that cannot keep up at 450 m/s. State the expected cost and why.
DO NOT report: hypothetical inputs outside the domain, states the code cannot reach, "add validation / a refusal code for X",
defensive hardening, style / naming / doc nits, micro-optimisation with no measurable effect at our sizes (< 0.1 ms, < 2 %).
Over-engineering is a defect: if the code is more complex than its job needs, that IS reportable. Each finding: the scenario,
file:line, the simplest correct fix (no new layers). P1 / P2 only; at most 3 one-line P3s; list anything you dropped in one
line at the end.

Write no file. Your final message IS the findings (Norn saves it as ~/dev/sdd-codex-reviews/usage-context/NOTES-CRITIQUE-S7.md), in this form:
- one line per finding: `- [P1] <the scenario> - <plan section or file:line> - <the simplest correct fix>` (P1 / P2; at most three P3);
- no findings: the one line `No findings.`;

Scope: ~/dev/sdd-codex-reviews/usage-context/**
Tests: none - a read-only review
Done: the final message holds the findings in the form above.
