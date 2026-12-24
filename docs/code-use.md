# Code use: the contract

How often Norn's own code really runs on this computer: per file, in how many of the last 7 days' runs it was called. A counted Norn
process hands over one line when it ends (`engine/lib/codeuse.mjs`, lane code-use S1); the fold turns the lines into one file per day
and the readers give the numbers (`engine/lib/codeusestore.mjs`, S2). The map, the viewer, `norn code use` and a lane read them
through the functions below, nothing else. The day files' and `meta.json`'s shape is private to the store.

How long the code runs (CPU time per function and line, from V8's sampling profiler) is code time: docs/code-time.md.

## The hand-over line (v 1)

One JSON object on one line, UTF-8, ended by `\n`, appended in one write to
`<home state>/code/use/spool/<YYYYMMDD>-<HHMM>[-<tag>].jsonl` (UTC; `HHMM` the start of the 15-minute slot holding `at`):

```
{ "v": 1, "src": "node", "kind": "cli" | "hook" | "tick" | "supervisor" | "dash", "cmd": "<word>", "entry": "engine/bin/norn.mjs",
  "at": <ms, when the line was written>, "w": <N of one run in N, 1 = every run>, "unit": "offset",
  "files": { "<path>": { "len": <the script's length>, "sha": "<sha1>", "f": [["<function name>", <start>, <calls>], ...], "b": [[<start>, <end>, <count>], ...] } } }
```

- `<path>`: relative to the repo root of the home project, `/` separators, as the code graph names files.
- `len` and `sha`: the length (UTF-16 units) and the sha1 of the executed source as UTF-8 text, a leading BOM dropped. The fold reads
  the file under the repo and takes positions below file level only when both match (a file's time is no test).
  The writer takes them from a machine cache, `<state>/code/src.json` (path, mtime and size -> len, sha; shared with the time line), so
  an unchanged file is not read again; the rule's answer is kept in `<META_ROOT>/local/code-rule.json` until machine.json or a project file it read changes.
- `f`: every function with a name and at least one call. `b`: the block ranges inside called functions (end exclusive), absent when
  blocks are off for that kind; a count of 0 is a block that did not run. A file listed with an empty `f` was loaded and not called.
- `unit: "offset"`: positions are character offsets. `unit: "line"`: positions are 1-based lines, `len` and `sha` are absent (a
  hit-count file: `src` is the source's name, `kind` `"file"`, `cmd` `"add"`, `entry` null); `b` is `[line, line, count]` per measured line.
  The dashboard page's line is also `unit: "line"` (see "The browser").
- `cmd`: the command's first word when it matches `^[a-z][a-z-]*$`, else `?`. Never an argument: the line holds paths, function names,
  offsets and counts only.
- `w`: one run in N is counted (`USE.kinds` in codeuse.mjs, per kind); the line stands for N runs and its counts are multiplied by N.

## The store

`<state>/code/use/`: `spool/` (the lines), `claim/` (slots a fold is folding), `days/<YYYY-MM-DD>.json` (one per UTC day, each listing
the slots it holds), `meta.json` (since, as of, each path's last call and first sight, each file content's definitions), `fold.lock`.

- **The fold** (`foldUse`, `norn code use fold`, started by the tick at most every 15 minutes when a slot can be folded): takes every
  spool file whose slot ended more than `USE.grace_ms` (60 s) ago, so no writer still appends to it. One lock per state covers the
  whole fold. A slot is claimed by renaming it into `claim/`; a claim a dead fold left for 10 minutes is claimed again. A slot a day
  file already lists is deleted, not folded. Day files and `meta.json` are written atomically; the claim is removed last.
- **A line**: `v` not 1 -> skipped (`old_version`); not JSON -> skipped (`torn`); a day file of another version is neither read nor
  written (its lines are `old_version`); nothing is migrated. `w` runs are added to the line's source and kind on the UTC day of `at`.
  A file was called in a run only with a positive function count, or, for a line-only report, a positive line count. Every listed
  file, and everything the line's `entry` reaches by static imports in the code graph, was loaded.
- **Below file level**: counts belong to one content (its sha). `unit: "offset"` lines whose `len` or `sha` is not the file's keep the
  file-level numbers and drop the functions and blocks (`stale_content`). A content's counts start at the first fold that saw it.
- **From the code graph**, read with `noIndex: true` (never indexed by the fold): the loads (`reach`, forward, `LOAD_KINDS`) and a
  content's functions (definitions of kind `function` or `method`, `symbols`, one run for every new content, taken only when the
  graph's commit holds that very content). A definition ran when a counted function starts inside its lines. No graph: `loaded_in`,
  `fns_total`, `fns_never` and `data_only` are `null`, never a guess.
- **Keeping**: day files older than 30 days are removed at each fold; each path's `last` and `seen` stay. When `days/` is over 50 MB,
  the blocks of the oldest days are dropped first, and `norn code use` names those days.
- **Shared with the other homes** (RM-a-93): on a synced project, each publish (`engine/lib/sync.mjs`) puts the closed day files of
  the 7-day window on the home branch, verbatim: `closedDays(state, now)` lists them, the window's days before today that have a file
  (`code/use/days/<YYYY-MM-DD>.json`). Today's file is never shared, since every fold rewrites it, so the other homes see a day once
  it has closed: a day late at most. A day that leaves the window leaves the branch. Another home's fetch writes the copy at
  `<state>/homes/<h>/code/use/days/<YYYY-MM-DD>.json`, and keeps a copy whose day left the branch. A publish where no closed day
  changed makes no commit.
- **The map**: a fold that folded at least one run redraws Code > Map (`codemapdata.mjs` `drawMap`) when the drawn page's counts
  (`map.json` `use.as_of`) are `USE_STORE.redraw_min` (15) minutes old or more, from the stored graph (`noIndex`); no graph keeps the
  drawn page. The fold's answer carries `map`: `null` (not due) or `{ drawn, sha | why }`. The map counts what the readers join (below):
  MapData's `window.homes` is useAt's `homes` and `window.where` its words (`homesText`), so the legend reads "real use on this computer" or
  "real use on 2 computers (here and home b to <day>)", the drawer adds "counted on 2 computers (...)" when a copy was joined, and the
  Code page's map line (`map.json` `use.where`) says the same.
- **The map's browser files** (codemapgraph.mjs `browserOf`, RM-a-95 S3): with the source `browser` in the window, a browser file takes
  the browser's step (its pick, or `each.browser`). One the page never named, JavaScript or TypeScript, is step 0, "loaded, not called in
  the browser", never "not measured". Its use carries flag 4 and, as its 8th entry, the other source's counts `[called_in, loaded_in,
  source]`: the drawer's line is the browser's ("in the browser: ran in 30 of 40 runs, 75 %"), its second line the server's ("node: ran
  in 3 of 2,140 runs, under 1 %"), and a step 0 adds that the page counts only its renders and its actions (see "The browser"). The
  legend's "never ran" then names browser code the page never called, and "not measured" no longer lists browser code. With no `browser`
  source in the window the map reads as before: browser code the server never ran is "not measured", browser code the server ran keeps
  the server's step and flag 2 ("also runs in the browser, not counted there").

## The readers (never fold, never write)

```js
import { USE_STORE, USE_STEPS, stepOf, foldUse, useAt, useFile } from '<norn>/engine/lib/codeusestore.mjs';
USE_STORE  // { v: 1, keep_days: 30, window_days: 7, max_bytes: 50 * 1024 * 1024, redraw_min: 15, bounds: [0.01, 0.10, 0.50] }
USE_STEPS  // ['never ran', 'under 1 %', '1 to 10 %', '10 to 50 %', 'over 50 %']
stepOf(ranIn, runs)                       // 0 when ranIn is 0; else by ranIn / runs: < 0.01 -> 1, < 0.10 -> 2, <= 0.50 -> 3, else 4
foldUse({ state, repo, now })             // -> { ok, slots, runs, skipped: { old_version, torn, stale_content }, days_dropped, as_of }
useAt({ state, now })                     // sync -> Use | { ok: false, why }; both computers' days (below)
await useFile({ state, repo, file, now }) // fs.promises only (a request path) -> FileLines
```

```
Use       { ok: true, v: 1, window: { days: 7, from, to } (UTC days, 'YYYY-MM-DD'), homes: { [home id]: { to } } (the other homes joined), since ('YYYY-MM-DD', the store's first day), as_of (ISO, the last fold),
            sources: { [name]: { runs, kinds: { [kind]: runs }, every: { [kind]: N } } },
            files: Map<path, FileUse>, skipped: { old_version, torn, stale_content } }
FileUse   { source, runs (its source's runs in the window), called_in, loaded_in (number | null: no graph at the fold), calls,
            step (0..4, by called_in; by loaded_in when data_only), last (ms | null: its last call, kept beyond the window),
            seen (ms: the first fold that saw this path), cmds: [[cmd, runs]] (most first), fns: [[name, line, calls]] (most first, at most 20),
            fns_total (number | null), fns_never (number | null), data_only (bool | null: no function at all), gone (bool: the path is no longer in the repo),
            each?: { [source]: FileUse } (only on a path both `browser` and another source counted: every source's own entry, in the pick's order) }
FileLines { measured: false, why } | { measured: true, source, runs, called_in, calls, since (ISO: this content's counts start), stale (bool: the file on
            disk is not the counted content: no line is given), max, lines: [[from, to, count]], fns: [[name, line, end_line, calls]] }
            lines: 1-based, inclusive, sorted, not overlapping; count 0 = code in a function or a block that never ran; a line in no entry = it runs
            at load only, or it is not code
```

- The window is today and the 6 UTC days before it. `runs` and every share are per source, never across sources.
- A path absent from `files` was counted by no source in the store. A path seen before the window and not in it has `called_in` 0 and
  its `last`.
- A file's source is the one it was called in most runs of (then loaded). A path counted by `browser` and another source also carries
  `each`, every source's own entry, since the map and the rank read a browser file by `browser` whichever source the pick is.
- Both computers (RM-a-93 S2): the window holds this computer's day files plus each other home's copy of its closed days
  (`<state>/homes/<h>/code/use/days/`, see "Shared with the other homes"), every day file read once and summed with the rest. A copy
  ends a day back: today's file never rides, so `homes.<h>.to` is the last day that home has in the window (at best yesterday); a home with
  no day in the window is not joined. A copy that left the window stays on disk and is not read.
- The meta is this computer's: since, as_of, a path's `last` and `seen`, a content's definitions (`fns_total`, `fns_never`, `data_only`; useFile's `since` and the
  definitions it paints). The repo is the same, so a path only the other home ran reads its counts without them.
- The first line of `norn code use` and of `norn code rank` says "this computer" with no copy joined, else "2 computers (here and home b to <day>)".

## The command

`norn code use [<file>] [--json] [--project P | --state D] [--repo DIR]`: exit 0; 3 with the reason when there is no store. The text
form's first line says what the numbers are: the computers (this one, or how many and where each copy ends), the last 7 days, the runs per source and kind, counted since, as of, what
was taken (one run in N, blocks off, per kind) and what was skipped; then the five steps with their file counts. For a file: its
`FileUse` in words and its most-called functions. `norn code use fold [--json]` folds now.

## Feeding a source (another language)

Norn counts only its own JavaScript. A project in another language hands over a standard LCOV hit-count file from one of its own
sessions (a play session, a test run), and its files then show their use like Norn's:

`norn code use add <file> --source <name> [--project P | --state D] [--repo DIR] [--json]`

- One file is one run of `<name>` (`^[a-z0-9][a-z0-9 _-]{0,39}$`, not `node`). LCOV cannot say in how many runs a file ran, so there
  is no flag that makes one file stand for several: feed one file per session. Shares are per source, so a source's runs never mix
  with Norn's own.
- Read: `SF` (absolute, or relative to the repo; either separator), `FN`, `FNDA`, `DA`. Kept: paths, function names and counts; `TN`,
  checksums, branches and totals are dropped. A path outside the repo is left out and named. A file listed with no hit reads never
  ran; a file the file does not list stays "not measured".
- Written as one hand-over line (`unit: "line"`, `kind` `"file"`, `cmd` `"add"`) in its own spool file `<slot>-add-<pid>-<at>.jsonl`,
  whole (atomic, never appended); the numbers show after the next fold (`norn code use fold`, or the tick within 15 minutes).
- Refused with exit 2 and nothing written: a bad name, no `SF` record, a file over 64 MB, every path outside the repo.

The project makes the file itself, from its repo root:

```
# Rust: run the game under instrumentation, then write the session's counts
cargo llvm-cov run --lcov --output-path session.lcov
norn code use add session.lcov --source "play session" --project hero

# Python: coverage run, then the LCOV report (relative paths)
coverage run -m game && coverage lcov -o session.lcov
norn code use add session.lcov --source "play session" --project hero

# JavaScript: c8 around the session (absolute paths)
npx c8 --reporter=lcov --report-dir cov node game.js
norn code use add cov/lcov.info --source "play session" --project hero
```

## The browser

The dashboard page counts its own use in the owner's browser (RM-a-95 S2): real use, never a test number. It cannot run V8's counter on
itself, so it counts what it knows without instrumenting a module (`engine/dash/usecount.mjs`):

- **A paint** is one call of the page module's render function (`pageFn`: `lanesPage` in `/pages/lanes.mjs`, `runs` in
  `/pages/runs.mjs`, as `engine/dash/ui.mjs` `renderTab` renders the page), a stream's repaint included.
- **An action** (a `data-act` click, its Enter key) is one call of its acts module's handler, by its key (`lane-open` in
  `/pages/lanes-acts.mjs`); the page's own actions are `engine/dash/index.html`'s.
- **Not counted**: everything those functions call. A shared part (`engine/dash/cells.mjs`, `engine/dash/widgets.mjs`, a view's builder) reads as loaded (the line's
  `entry` is `engine/dash/index.html`, so the fold marks every module it imports as loaded), never as called. A paint the page keeps
  (the same HTML) still counts its render.

The page holds the counts in memory and posts them as `{ files: { "<served URL>": { "<name>": <calls> } } }` to
`POST /api/code/use` at most once per 15 minutes (on the count that comes due) and at `pagehide`, as a keepalive fetch: the post needs
the dashboard token header, which `sendBeacon` cannot carry. The server's POST checks (the token, the origin) refuse any other sender;
`engine/lib/codeuse.mjs` `countBrowser` refuses (400) a URL `servedFile` does not map to a file, a name not `^[\w$-]{1,80}$`, a count not a positive
integer, over 200 files or 400 names in a file. Then the counting rule decides, as for the server's own count: `useHome`
(never a test process, a state or `META_ROOT` under the temp folder, a lane worktree's dashboard) and `policy.code.use`; `USE.kinds.page`
takes every post (`w: 1`).

A counted post is one hand-over line in the home state's spool, appended like the others:

```
{ "v": 1, "src": "browser", "kind": "page", "cmd": "page", "entry": "engine/dash/index.html", "at": <ms>, "w": 1, "unit": "line",
  "files": { "<path>": { "f": [["<name>", <line>, <calls>], ...] } }, "skipped": <names left out> }
```

- Each name goes on the line of the code graph's definition of it in that file (`symbols` at the home repo's HEAD, one norn-code run per
  post), a function or a method. An action's handler has no definition of its own (a property of the module's `acts` object): it goes
  on its property's line when that line is inside a definition the graph has. A name placed neither way is left out and counted in
  `skipped`; a file with no name placed is not listed. No graph: nothing is written (`counted: false`, the reason).
- The page's own actions sit in `engine/dash/index.html`, which the graph gives no definitions: they are always `skipped`.
- The defs are HEAD's: a page served from uncommitted work may place a name a few lines off.
- Each post is one run of the source `browser`: its shares are per post, never mixed with `node`'s runs.

## Norn's Rust parts

Norn's own Rust parts (rustbin.mjs `RUST_PARTS`: hook, code, jobguard) are counted the same way, from a coverage build run in real
use. Counting the crates' own tests (`cargo llvm-cov`) would measure the tests, not use; counters written into the Rust code would
drift from it. So:

`norn code use rust build <part> [--json] [--project P | --state D] [--repo DIR]`

- Builds the part's cov variant `<bin>-<sha12>-cov[.exe]` beside its release binary in the shared store (docs/code-graph.md "The
  norn-code binary"), named by the same source hash: `RUSTFLAGS="-C instrument-coverage" cargo build --release --locked` into its own
  target dir `target/<part>-cov` under its own lock `<part>-cov.lock`. It is the one builder of rustbin.mjs (`ensurePart` with `cov`):
  the clean first, the binary's `version` proof of its source.
- The flags instrument the build's own build scripts and proc macros too, and each writes a profile when it runs. So the build gets
  `LLVM_PROFILE_FILE=target/<part>-cov/build-%m.profraw` (one file per instrumented module, merged by LLVM), and the `version` proof
  `target/<part>-cov/version.profraw`. Unset, LLVM writes `default_%m_%p.profraw` into the folder each runs in: the crate in the repo
  and the cargo registry. These are not use counts; export never reads them.
- Built on ask only: `norn setup`, a run start, the Done check and the tick's index commands build release binaries alone (a cold
  norn-code takes minutes).
- The variant writes its counts at every exit to `LLVM_PROFILE_FILE`. The command prints the value to run it with:
  `<state>/code/use/rust/<part>/<sha12>-%p-%m.profraw`, one profile per process, named by the variant that wrote it (llvm-cov reads a
  profile only against that binary); `%m` makes a reused pid merge into its file instead of overwriting it.

`norn code use rust export <part> [--json] [--project P | --state D] [--repo DIR]`

- Needs the Rust toolchain's own llvm-profdata and llvm-cov (`<sysroot>/lib/rustlib/<host>/bin`, the LLVM of the rustc that built the
  variant). Without them: exit 2, one reason naming `rustup component add llvm-tools-preview`.
- Per variant (the sha in a profile's name) whose binary is in the store: its profiles are taken (moved into a folder of this
  process), merged (`llvm-profdata merge -sparse`), exported (`llvm-cov export -format=lcov`) and read like `add` (`parseLcov`), as ONE
  run of the source `rust` (`cmd` `"rust export"`). llvm-cov names the crate's files by the folder the variant was built in, maybe
  another worktree's: the folder holding `<dir>/src/main.rs` is renamed `engine/<dir>` (codeuselcov.mjs `rebaseCrate`). The cargo
  registry and std lie outside the repo and are left out.
- The profiles it handed over are removed; a failed merge or export, or an export with no file in the repo, puts them back (exit 2),
  so a later export takes them. A profile with no sha in its name, or whose variant is gone from the store, is left and named. No
  profile to take: exit 3.
- Function names are kept as llvm-cov writes them (mangled, `_RNv...`); the lines carry the counts.

In real use (RM-a-95 S5) one choice decides which binary a process of a part runs (codeuse.mjs `rustUse`), under the same switch and
rule as the Node counter (`policy.code.use`, `useHome`: never a test, a fixture or temporary state, or a lane worktree's engine).
When a process is drawn and the rule passes, it runs the cov variant with `LLVM_PROFILE_FILE` set to the home state's
`<state>/code/use/rust/<part>/<sha12>-%p-%m.profraw`. Otherwise it runs the release binary.

| part | drawn | where it is chosen | cost per counted one (NOTES-S4, 20-core Windows) |
| --- | --- | --- | --- |
| hook (norn-hook) | one claude run in 20 | at the launch, per hook entry (rustbin.mjs `hookEntry`): its command is fixed in the run's settings, so a counted run's every tool call runs the cov hook and leaves one profile | the cov variant runs 1.5-2x slower; a profile per call until the next export |
| code (norn-code) | one spawn in 10 | per spawn (codegraph.mjs `codeExe`: the CLI, the tick's index, the dashboard's reads) | a cold `index` 21.4 s against 11.1 s, a warm one 2.8 s against 1.9 s; 6.2 MB of profile |
| jobguard (norn-jobguard) | never | - | - |

- Claude Code gives a hook the session's env, not an entry's own (measured on 2.1.340). So a counted hook entry carries the env, and the
  claude harness moves it to the settings' `env` (harness/claude.mjs). Every process of that session sees `LLVM_PROFILE_FILE`. Release
  binaries ignore it, and a counted norn-code sets its own.
- jobguard is not counted: its profile path would have to reach the helper's env, and bounded.mjs (a leaf the git modules import)
  takes only the helper's path.
- A cov variant that is not built is never built here. The process runs the release binary, and the one reason is kept in
  `<state>/code/use/rust/<part>/unbuilt`: `norn code use` prints it as `rust <part>: not counted: ... norn code use rust build <part>`.
  It is removed once a counted process runs the variant, or `norn code use rust build` builds it.
- The tick runs `norn code use rust export <part>` detached when profiles wait under the part's folder (a profile named by a variant
  the store holds: an orphan would only be named again), at most once every 15 minutes, a fold's gap (codecli.mjs `tickRust`).
  The export costs about 1 s per 6 MB profile. The next fold takes its line, and the map's Rust files step by the source `rust`.
- On the map, a Rust file not in the store says why. With the source `rust`, it is in no export yet: its part ran no counted process,
  or it has no function. Without the source, it is counted only by its part's coverage build (`norn code use rust build <part>`).

## Three limits

- A process killed before its end hands over nothing: its counts are lost (a supervisor or hook killed by its parent).
- A module imported lazily (a dynamic `import()` after the entry's static imports) counts the calls its own load makes, since the
  counter is already on when it loads.
- A renamed file starts again under its new name: its old path keeps its numbers until they age out, marked `gone`.
