# NOTES S2: the headcount on `/api/strip` (RUN-a-2458, lane `header-agents`, RM-a-82)

Branch `norn/a/header-agents`, fast-forwarded to `origin/main` (b6359f00) first. Two commits: `7cdfcb48` (the count's shape),
`ddefa9d5` (the wiring, the sample fix, the line's Codex number, README).

## Done and verified

- `engine/lib/headcount.mjs` now answers in SPEC section 9's shape: `{ at, norn, homes, unsynced, outside }`. Still pure, still the
  one count (home b's module from PR #321 / #323, reshaped; no second count written). `tests/headcount.test.mjs`: 8 pass.
- `engine/dash/server.mjs` `headcountOf` reads what it counts over on `fs.promises` only and `statusStrip` serves it as `headcount`:
  every registered project (never the page's), each other home's run copy of every synced project, its `seen.json` `polled_at`,
  its `caps.json`, the ledger dir's `sync-fetch.json`. `tests/dash-async-census.test.mjs` still passes (4 pass).
- The present line: `poolLine` prints `Codex n / cap` from `pool.codex`, which the server sets to `headcount.norn.codex`.
  "Codex not counted" is gone from the code.
- `outside` is `{ claude, codex, at }` or `{ unknown, at }`. The reasons: `process listing is off in a test`, `not sampled yet`,
  `the sample failed: <error>`.
- Tests run, one call each group, all green: `tests/headcount.test.mjs` (8), `tests/dash-strip.test.mjs` (4, two new),
  `tests/dash-timechart.test.mjs` (9), `tests/dash-shell-1123.test.mjs` (7), `tests/dash-nav.test.mjs` (10),
  `tests/dash-homes.test.mjs` (5), `tests/dash-async-census.test.mjs` (4). Browser tests were skipped by policy (CI runs them).

## The cause of the live `null` sample (F3)

Found: suspect (b). Every project's `hb/` folder holds `.sweep`, the supervisor's stamp (`supervisor.mjs` l.89), which is a bare
time, not JSON. `hbPids` read every file in `hb/` and parsed it inside the read's own fulfilled handler, so the throw was not
caught by that `.then`'s second argument; `Promise.all` rejected, the `.catch(() => {})` swallowed it, and the count stayed
`null` every minute for good. Checked on this machine: `state/norn/hb/.sweep` and `state/kestrel/hb/.sweep` both fail `JSON.parse`;
every `*.hb` file there parses. Suspect (a) is not it: the live strip's `pool.claude` is served and the process is no test.

Fixed: `hbPids` reads only `*.hb` files and each parse failure gives no pids instead of sinking the sample. A failed sample now
records its error. A listing that comes back empty (what `listProcsAsync` answers when the listing fails) is a failure too, not a
counted zero.

**Not verified on the live dashboard**: it was not restarted (the brief forbids it), so port 8737 still serves `sessions: null`
until it restarts on this code. The fixture test puts a `.sweep` file in `hb/` and the sample lands.

## Decisions I took

1. **`headcount.mjs`'s output changed shape** (it had `kinds / caps / projects[].by / total / homes[].by + runs + received + age_min
   / outside.why`). Nothing but its own test read it. Gone with no shim: `picked`, `kinds`, `total`, `homes[].runs`, `received`,
   `age_min`, `outside.norn`. S3 can add a home's run list back if its table needs one. `homes[].caps` stays filled.
2. **`index.html` is outside Scope**, and `tests/dash-shell-1123.test.mjs` pins its call `poolLine(ov.pool ?? null, ov.running)`.
   So the line gets the number through `pool.codex` (= `headcount.norn.codex`, the same object) and not through a third
   argument. `running` is untouched (brief-S2 point 6); `pool` gained that one field. S5 removes both.
3. **A helper counts in its kind** (it holds that slot, as `capacityOf` counts it) and again in `helpers`. So `workers` is the
   slots in use and `helpers` says how many of the running are helpers.
4. **`own`**: any run with an executor that is neither on the Claude cap nor Codex, by executor name; plus every `max_<name>` key of
   the budget that is no pool cap or built-in sub-cap (`max_sol`, `max_astra`), so a configured executor with no run reads 0.
5. **`held`** = the queued agent runs of a project whose pause holds starts (mode `queue` / `all`), the rule of `pauseView`.
6. **`queued`** is one number: queued workers, merges, Codex and own-account runs. A queued check-in is not in it.
7. **A home over several projects**: `polled_at` is the newest of its receipts, `caps` the newest published, the heartbeat limit
   the smallest of the projects' `policy.sync.heartbeat_min`. `fetched_at` / `fetch_error` are the machine's last fetch.
8. **`polled_at` missing** gives `polled_at: null, stale: false` (a failed fetch still makes it stale).
9. **A reason wins over an older sample**: after a failed listing `outside` is `{ unknown, at }`, not the last numbers.
   `pool.sessions` keeps the last count as before.
10. `by_project[].running` is the same `{ workers, merge, codex, own }` object as the home's `running`.

## Not verified

- No census run of `/api/strip` on a **synced** fixture: `policyOf(p)` and `homeIdOf(p.state)` are called for every synced
  project in `headcountOf`. The census test passes as it stands; whether it walks a synced strip I did not check.
- The picture shows the fixture, not the live header.
- `norn tests for engine/dash/server.mjs` names 290 files; I ran the seven above (the brief's four, the three others in Scope
  or reading the changed reads). CI runs the rest.

## Look check

`shots/after-S2-1440-light.png`: fixture dashboard, project kestrel, 1440 x 900, light. The header's line reads
`Claude 2 / 8 · merge 0 / 1 (reserved) · Codex 0 / 2 · other Claude not counted · this project: reserve 0, max any`.
Codex cap 2, no Codex run live: `Codex 0 / 2`, where it read "Codex not counted / 2". "other Claude not counted" stays: that is
the sampled number, and the fixture's listing is off. The fixture script is `shots/after-S2-fixture.mjs`; its full answer is
`shots/after-S2-headcount.json`. The `headcount` of that fixture:

```json
{
  "at": "2026-12-01T12:26:17.089Z",
  "norn": {
    "workers": { "n": 1, "cap": 8 },
    "merge": { "n": 1, "cap": 1 },
    "codex": { "n": 0, "cap": 2 },
    "own": [],
    "queued": 0,
    "held": 0,
    "projects": [
      { "project": "kestrel", "workers": 1, "merge": 0, "codex": 0, "own": 0, "queued": 0, "held": 0, "reserve": 0, "ceiling": null, "checkin": 0, "chat": 0, "helpers": 0 },
      { "project": "other", "workers": 0, "merge": 1, "codex": 0, "own": 0, "queued": 0, "held": 0, "reserve": 0, "ceiling": null, "checkin": 0, "chat": 0, "helpers": 0 }
    ]
  },
  "homes": [
    { "home": "b", "name": null, "running": { "workers": 1, "merge": 0, "codex": 0, "own": 0 }, "queued": 0,
      "by_project": [{ "project": "kestrel", "running": { "workers": 1, "merge": 0, "codex": 0, "own": 0 }, "queued": 0 }],
      "polled_at": "2026-12-01T12:25:00Z", "fetched_at": null, "fetch_error": null, "stale": false, "caps": null }
  ],
  "unsynced": ["other"],
  "outside": { "unknown": "process listing is off in a test", "at": null }
}
```

The page shows kestrel only; `norn.merge.n` is 1 from the project `other`, while `running.merge.n` on the same answer is 0.

## Checklist

1. done - `statusStrip` serves `headcount` from `headcount.mjs` via `headcountOf`; `tests/dash-strip.test.mjs` asserts the keys, both halves and the other home's row whole.
2. done - the same test: kestrel's page, `norn.merge.n` 1 and `norn.codex.n` 2 with `other`'s runs, `running` 0 and 1.
3. done - the three unknown forms and the counted form are tested; the cause is `hb/.sweep` (above) and is fixed. Not seen on the live dashboard: it was not restarted.
4. done - `stale` / `polled_at` / `fetch_error` tested pure and through the strip (late heartbeat, no receipt, failed fetch); reads through `readA`, `statA`, `fs.promises.readdir`, `copyItemsAsync`; census test green.
5. done - `poolLine` reads `pool.codex` = `headcount.norn.codex`; tests in `dash-timechart`, `dash-nav`, `dash-shell-1123`.
6. done - `shots/after-S2-1440-light.png` taken with `norn shot`; the JSON is above.
