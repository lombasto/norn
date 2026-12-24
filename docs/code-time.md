# Code time: the contract

Where the CPU time of Norn's own JavaScript goes on this computer: per function and per line, over the last 7 days. A timed Norn
process samples its own call stacks with V8's sampling profiler and hands over at most one line per profile (`engine/lib/codetime.mjs`, lane
code-heat S1); the fold turns the lines into one file per day and the readers give the numbers (`engine/lib/codetimestore.mjs`, S2).
`norn code time`, the Code page and a lane read them through the functions below, nothing else. Its sister is code use
(docs/code-use.md): how often code runs. This is how long it runs.

## The definitions

- **Sample**: the call stack at one moment. V8 takes one about every interval (`interval_us` asked; Windows gives about 96 a second
  at 10 ms). Each sample is worth its own time delta (the microseconds since the sample before it, V8's `timeDeltas`), so the samples
  of a profile add up to its wall time.
- **Function**: a file, a name and the line it starts on. No name: `(anonymous)` and its line. A module's body: `(module)`.
- **Self time** of a function: the worth of the samples whose top frame is the function.
- **Total time** of a function: the worth of the samples that have the function anywhere on the stack, once per sample (a recursive
  function is not counted twice).
- **Line time**: a function's self time split by V8's `positionTicks` (the line the top frame stood on at each sample). A sample
  without them counts on the function's first line.
- **idle**, **gc**, **program**: samples in V8's `(idle)`, `(garbage collector)`, `(program)`. **other**: top frames outside the home
  project's root (Node's own code). **own**: top frames under it. wall = idle + gc + program + other + own; **busy** = wall - idle.
- **Share**: a function's self time over the busy time of its kind in the window. Never across kinds.
- **Window**: today and the 6 UTC days before it, as code use.
- **counted**: the call counters (code use) were on in the profiled process. Then the numbers are "time while the counters are on":
  block counters slow a tight loop several times, so a hot loop reads larger than it would run uncounted. `norn code time` says so
  in its first line.

Which processes are timed: the rule of code use (`useHome`, engine/lib/codeuse.mjs): never a test, a fixture, a temporary state or a
lane worktree's engine; `policy.code.use: false` turns timing off too. Today: `norn dash`, every run, one sample every 10 ms asked,
one profile every 15 minutes and one at the exit.
The hook's counting and timing share one gate budget (DEC-a-927): a hook run is counted one in 8 or timed one in 4, never both.

A profile writes a line only if at least one sampled stack contains a JavaScript frame and no frame of the profiler's own take.
JavaScript outside the project counts too, even below a native top frame. V8 can report `(program)` or `(garbage collector)`
while the server is idle. Neither alone warrants a line. A retained profile includes all samples, including both of those and
the take itself, so busy time is still wall minus idle.

## The hand-over line (v 1)

One JSON object on one line, UTF-8, ended by `\n`, appended in one write to
`<home state>/code/time/spool/<YYYYMMDD>-<HHMM>[-<tag>].jsonl` (UTC; `HHMM` the start of the 15-minute slot holding `at`: the use
spool's naming):

```
{ "v": 1, "src": "node", "kind": "dash" | "supervisor" | "cli" | "hook" | "tick", "cmd": "<word>", "at": <ms>, "w": <N of one run in N>,
  "interval_us": <asked>, "counted": true | false, "load_ms": <ms before the session, short kinds only>,
  "wall_us": n, "idle_us": n, "gc_us": n, "program_us": n, "other_us": n, "own_us": n, "rest_us": n,
  "files": { "<path>": { "len": n, "sha": "<sha1>", "f": [["<name>", <line>, <self_us>, <total_us>]], "l": [[<line>, <self_us>]] } } }
```

- `<path>`: relative to the home project's root, `/` separators. `len` and `sha`: the length (UTF-16 units) and the sha1 of the
  executed source as UTF-8 text, a leading BOM dropped (the use line's rule). The source is the file, read at the take when it is
  older than the process, through the use line's sha cache (`<state>/code/src.json`). A file changed since the process started has neither field (the text on disk is no longer the text that
  ran), so the fold keeps its file totals only. The time line does not ask V8 for the old text as the use line does: that call
  stalled a fixture dashboard for 397 to 533 ms the first time (engine/lib/codetime.mjs, the header).
- `f`: the functions with time, line 1-based. `l`: the lines with self time. `rest_us`: the own time the line places on no source
  line (the functions and lines cut by the bounds).
- Bounded: at most 400 functions and 2,000 lines, and under 64 KB (lines halve first, then functions).
- `w`: one run in N is timed; the line stands for N runs and its times are multiplied by N. So the times of `cli` (one in 8), `hook` and
  `tick` (one in 4) are an estimate of all their runs, and the readers say so: "busy about X s ... in all runs, estimated from P
  profiles (one run in N)", and `~` before each such time.
- Never stored: a stack, the node tree, an argument, a value, a request URL, a path outside the root. Nothing is sent anywhere.

## The store

`<state>/code/time/`: `spool/` (the lines), `claim/` (slots a fold is folding), `days/<YYYY-MM-DD>.json` (one per UTC day, each
listing the slots it holds), `meta.json` (`since`, `as_of`, `lines_dropped`), `fold.lock`. The steps are the use store's, on files of
its own.

- **The fold** (`foldTime`, `norn code time fold`, started detached by the tick at most every 15 minutes when a slot can be folded;
  its mark is `<state>/code/time.started`): takes every spool file whose slot ended more than 60 s ago (`USE.grace_ms`), so no writer
  still appends to it. One lock per state covers the whole fold. A slot is claimed by renaming it into `claim/`; a claim a dead fold
  left for 10 minutes is claimed again. A slot a day file already lists is removed, not folded. Day files and `meta.json` are written
  atomically; the claim is removed last. The fold owns the spool: nothing else removes a spool file.
- **A line**: `v` not 1 -> skipped (`old_version`); not JSON -> skipped (`torn`); a day file of another version is neither read nor
  written (its slot's lines are `old_version`); nothing is migrated. The line goes to its slot's UTC day, its times `w` times.
- **Below file level** a time belongs to one content (its sha). A line whose `len` or `sha` is not the file's on disk at the fold
  keeps the file's totals and drops its functions and lines (`stale_content`).
- **A day file**:

```
{ v: 1, day: 'YYYY-MM-DD', slots: ['<YYYYMMDD-HHMM>', ...],
  kinds: { <kind>: { profiles, wall_us, idle_us, gc_us, program_us, other_us, own_us, rest_us, unplaced_us, counted, interval_us, unit } },
  files: { <kind>: { <path>: { self_us, total_us, c: { <sha>: { f: { "<line>": [name, self_us, total_us] }, l: { "<line>": self_us } } } } } },
  unplaced?: { <kind>: { <name>: [self_us, total_us] } }, skipped: { old_version, torn, stale_content }, lines_dropped?: true }
```

  `profiles` counts lines (not `w`); `counted` is true when every profile of the kind was counted. A file's `total_us` is the largest
  total of its functions per profile, added up: the line keeps no stack, so it is a lower bound of the time the file was on the stack.
  Two functions that start on one line share its entry, their names joined by `, `. A line of another source than `node` (see
  "Feeding a source") is summed under the kind `<kind>:<source>`, `<kind>:<source>:samples` when its `unit` is `samples`. `unit` is `us`
  or `samples`; `unplaced_us` and `unplaced` are a fed source's frames with no file. A day folded before S8 has no `unplaced_us`: the
  readers count it as another version (`old_version`), and the next fold of that day starts it over.
- **Keeping**: day files older than 30 days are removed at each fold. When `days/` is over 20 MB, the line maps (`l`) of the oldest
  days are dropped first (`lines_dropped`); `norn code time` names those days.
- **Shared with the other homes** (RM-a-93): on a synced project, each publish (`engine/lib/sync.mjs`) puts the closed day files of
  the 7-day window on the home branch, verbatim: `closedDays(state, now)` lists them, the window's days before today that have a file
  (`code/time/days/<YYYY-MM-DD>.json`). Today's file is never shared, since every fold rewrites it, so the other homes see a day once
  it has closed: a day late at most. A day that leaves the window leaves the branch. Another home's fetch writes the copy at
  `<state>/homes/<h>/code/time/days/<YYYY-MM-DD>.json`, and keeps a copy whose day left the branch. A publish where no closed day
  changed makes no commit.

## The readers (never fold, never write)

```js
import { TIME_STORE, timeFoldable, foldTime, timeAt, timeTop, timeFile } from '<norn>/engine/lib/codetimestore.mjs';
TIME_STORE                                 // { v: 1, keep_days: 30, window_days: 7, max_bytes: 20 * 1024 * 1024, top: 20 }
timeFoldable(state, now)                   // -> the number of slots a fold would take now
foldTime({ state, repo, now })             // -> { ok, slots, profiles, skipped: { old_version, torn, stale_content }, days_dropped, lines_dropped: [days], as_of }
timeAt({ state, now })                     // sync -> Time | { ok: false, why }
await timeTop({ state, now })              // fs.promises only (the Code page's Heat) -> Time with fns cut to TIME_STORE.top | { ok: false, why }
await timeFile({ state, repo, file, now }) // fs.promises only (a request path) -> FileTime
```

```
Time      { ok: true, v: 1, window: { days: 7, from, to } (UTC days), homes: { [home id]: { to } } (the other homes joined), since ('YYYY-MM-DD', the store's first day), as_of (ISO, the last fold),
            lines_dropped: [days], kinds: { [kind]: { profiles, wall_us, idle_us, busy_us, gc_us, program_us, other_us, own_us, rest_us,
            unplaced_us, counted, interval_us (null: no rate given), unit ('us' | 'samples': its _us fields hold samples),
            every (one run in how many is timed: over 1, the times are an estimate) } },
            fns: [{ kind, file, name, line, self_us, total_us, share }] (most self first; a function's times add up over its contents),
            files: Map<path, { self_us, total_us, estimated (a kind of it has `every` over 1) }> (kinds in us only: samples are no time),
            unplaced: [{ kind, name, self_us, total_us, share }] (most self first), skipped: { old_version, torn, stale_content } }
FileTime  { measured: false, why } | { measured: true, kinds: [the us kinds whose profiles hold the file], self_us, total_us, estimated (as in files),
            samples: { [kind]: the file's self samples } (the kinds in samples, kept out of every time field, fns and lines),
            stale (bool: the file on disk is no content measured in the window: totals only, fns and lines empty),
            fns: [[name, line, end_line (null), self_us, total_us]] (most self first), lines: [[line, self_us]] (most first): of the
            content on disk only, the totals of every content; the drawer says how much of self_us they hold when it is less }
```

- Both computers (RM-a-93 S2): the window holds this computer's day files plus each other home's copy of its closed days
  (`<state>/homes/<h>/code/time/days/`, see "Shared with the other homes"), every day file read once and summed with the rest. A copy
  ends a day back: today's file never rides, so `homes.<h>.to` is the last day that home has in the window (at best yesterday); a home with
  no day in the window is not joined. A copy that left the window stays on disk and is not read.
- The meta is this computer's: since, as_of, the days whose line times were dropped. A share is over the busy time of its kind summed over
  both computers. The repo is the same, so a path only the other home ran reads its counts without them.
- The first line of `norn code time` says "this computer" with no copy joined, else "2 computers (here and home b to <day>)".

## The command

`norn code time [<file>] [--top N] [--json] [--project P | --state D] [--repo DIR]`: exit 0; 3 with the reason when nothing is folded
or no profile is in the window. The first line says what the numbers are: the computers (this one, or how many and where each copy ends), the last 7 days, per kind the profiles, busy
against idle, where the busy time went (Norn's own code, Node's, gc, program), measured with the counters on or off, the interval
asked, what was skipped, the days whose line times were dropped, since and as of. A kind of which one run in N is timed says "busy about"
and from how many profiles it is estimated. Then the top N functions (default 20): self ms, total ms (`~`: an estimate), share of busy,
`file:line name (kind)` (a kind in samples: samples, not ms): a function that several kinds run has a row in each, as in the Code
page's "Where the time goes". Then, when a fed source has frames with no file, "not placed in a file" and the top N of them by name.
For a file: its self time, its time on the stack (a lower bound) and its functions. `norn code time fold [--json]` folds now.
`norn code time add` feeds a profile (below).

## Feeding a source (another language)

Norn profiles only its own JavaScript. A project in another language hands over a profile from one of its own sessions, as it hands
over an LCOV file for code use (docs/code-use.md, "Feeding a source"), and its functions then show their time like Norn's
(engine/lib/codetimeadd.mjs, lane code-heat S8):

`norn code time add <file> --source <name> [--hz N] [--project P | --state D] [--repo DIR] [--json]`

- One file is one profile of `<name>` (`^[a-z0-9][a-z0-9 _-]{0,39}$`, not `node`). It is written as one time line (`src: <name>`,
  `kind: "file"`, `cmd: "add"`, `counted: false`, `w: 1`) in its own spool file `<slot>-add-<pid>-<at>.jsonl`, whole (atomic, never
  appended); the numbers show after the next fold. The line also carries `unit` (`us` or `samples`), `unplaced_us` and `unplaced`
  (`[[name, self, total]]`, most self first, at most 400).
- Its kind in the store is `file:<name>` (`file:<name>:samples` without a rate): its shares are over its own busy time and never mix
  with `node`'s kinds or another source's.
- Two formats, told apart by the content, never by the file's name:
  - **A V8 profile** (JSON with `nodes`, `samples`, `timeDeltas`: `node --cpu-prof`, Chrome's `Profiler.stop`, a session's
    `.cpuprofile`): compacted by the dashboard's own `compactProfile` with the repo's root, so its numbers follow the definitions
    above. Its file URLs are taken in their long form (a temp folder may come as an 8.3 short name). `--hz` is refused: the profile
    carries its own times.
  - **A browser profile** of the dashboard is such a V8 profile too (the DevTools protocol's `Profiler.start` / `Profiler.stop`,
    its `profile` saved as JSON), fed as `--source browser`. DevTools > Performance > save writes a trace (`traceEvents`), not a V8
    profile: refused as neither format. The browser names its scripts by the URLs it loaded them from: a URL of
    `http://127.0.0.1`, `localhost` or `[::1]` (any port, the query dropped) is the repo file the dashboard serves for its path
    (`engine/lib/dashserved.mjs` `servedFile`, the table `engine/dash/routes/files.mjs` serves from: `/ui.mjs` -> `engine/dash/ui.mjs`,
    `/lib/nid.mjs` -> `engine/lib/nid.mjs`, `/pages/<f>`, `/norn/<f>`, `/` -> `engine/dash/index.html`). Another host's frame, or a
    path the dashboard serves no file for, adds to `other`. Only Norn's own repo holds these files, so feed it with `--project norn`.
  - **Collapsed stacks**: one stack a line, frames joined by `;`, the sample count at the end. py-spy's `--format raw` writes a frame
    as `name (<path>:<line>)`, the line the frame stood on, and a sample with no Python frame as ` 1` (other). inferno's folded
    output (`inferno-collapse-perf`, `cargo flamegraph`) has symbol names only. `--hz N` is the sampler's rate (py-spy's default is
    100): each sample is worth 1/N s. Without it the line holds samples (`unit: "samples"`) and the reader shows shares and sample
    counts, never milliseconds; such a kind adds nothing to a file's time (`Time.files`, `FileTime`: its count stands apart in
    `samples`) nor to the code rank's hot functions of a file (docs/code-rank.md), and the Code page prints its numbers as samples.
- A Python function is its file and name; its line is the lowest line a sample stood on (py-spy names the current line, not the
  `def`). Two functions sampled on one line share one entry in the store (as two JavaScript functions that start on one line).
- **A frame without a file** (a Rust symbol) is placed in a file only when the code graph (docs/code-graph.md, `symbols`) has exactly
  one definition of its name: the symbol's last `::` segment, generic arguments and a legacy `::h<hash>` dropped (`game::physics::step`
  -> `step`). It is then that definition's function at its line. Otherwise (no definition, two or more, no graph) its time is kept
  under `unplaced` with the symbol as written, and `norn code time` lists it under "not placed in a file". No guess. The process
  name inferno puts first on every stack is such a frame too.
- Kept: paths under the repo (relative, `/`), function names, lines, times or samples. A frame whose path is no file under the repo
  (`<frozen runpy>`, the standard library, site-packages) adds to `other`.
- Refused with exit 2 and nothing written: a bad name, `node`, a file over 64 MB, neither format (an empty file too), no frame under
  the repo, `--hz` that is not a whole number from 1.

The project makes the file itself, each from its repo root:

```
# Python (run here: py-spy 0.4.4, Python 3.13, Windows 11)
py-spy record --format raw --full-filenames -o session.txt -- python -m game
norn code time add session.txt --source "play session" --hz 100 --project hero

# Rust (Linux; not run on this machine: no perf on Windows): perf's stacks folded by inferno, or the folded output of the sampler
# the project already uses
perf record -g -- ./target/release/game && perf script | inferno-collapse-perf > session.folded
norn code time add session.folded --source "play session" --project hero

# JavaScript (run here: Node 26.14, Windows 11)
node --cpu-prof --cpu-prof-dir prof game.js
norn code time add prof/<the .cpuprofile written> --source "play session" --project hero

# The dashboard in a browser (not run here yet: tests/codetimeadd.test.mjs feeds a profile of the same shape): a DevTools protocol
# session on the dashboard's tab sends Profiler.enable, Profiler.start, then Profiler.stop and saves its `profile` as dash.cpuprofile
norn code time add dash.cpuprofile --source browser --project norn
```

- py-spy on Windows: started with a bare `python` (from Git Bash and from cmd on this machine) it stopped with "A device attached
  to the system is not functioning. (os error 31)"; with the interpreter's whole path it ran. If it says so, name the path.
- The interpreter's start (`<frozen runpy>`, `<frozen importlib...>`) is other: 0.19 s of a 0.86 s run here.

## The limits (what the profile cannot show)

- **Which property**, which expression: a line with two reads is one line. The line itself is right within one or two lines (a hot
  loop's time lands partly on its `for` line).
- **How many times** something ran: time only. The counts are code use's (blocks on in the dashboard and the supervisor; off in cli,
  hook and tick).
- **Short work**: a function that costs under about one sample in a profile (10 ms in the dashboard) may not appear in one profile.
  Over a day it does.
- **Time while the counters are on**: in a counted process a hot loop reads larger than it would run uncounted. A getter shows as its
  own function only while counted (uncounted, V8 inlines it and its time shows in the caller).
- **A killed process** hands over nothing for its last profile.
- **A file's time on the stack** is a lower bound (the line keeps no stack).

## A session

When the always-on profiles are not enough, a person profiles one command: `norn code time run [--seconds N] [--out FILE]
[--project P | --state D] -- <command> [<args>]` (engine/lib/codetimerun.mjs, lane code-heat S5). It runs that one Norn command as a
child with `NORN_TIME_SESSION=<file>`. From the entry's first line the child holds one profile: the profiler alone, one sample every
0.1 ms asked (Windows gives one about every 1.6 ms; the file records the real interval), and **not counted**: no use line, no time
line. So the code runs optimised at its real speed, and the profile names the right function (a profiler attached late gives an
inlined function's time to its caller: PLAN-code-heat 0, "start order"). The child removes the variable from its own environment:
a Norn process it starts is measured as always.

- The file: `<state>/code/time/sessions/<YYYYMMDD>-<HHMMSS>-<cmd>.cpuprofile` (UTC; or `--out FILE`), the raw V8 profile. Chrome
  DevTools (Performance, load profile) and VS Code open it as a flame chart. Beside it `<same name>.top.json`:
  `{ v, at, cmd, seconds, samples, interval_us (real: wall over samples), busy_us, fns: the top 20 [[file, name, line, self_us,
  total_us]], lines: the top 20 [[file, line, self_us]] }`, paths under the repo root relative, others whole; Node's own code in
  neither list. If no sample qualifies for a line, the raw profile stays but both lists are empty and `busy_us` is zero.
  The command prints the top 15 functions and lines, then the file's path; it exits with the child's code (2 usage,
  3 no profile written).
- `--seconds N` ends a command that does not end by itself: the child calls `process.exit(0)` after N seconds, so its exit writes
  the file (no signal). `dash` needs it and runs as a **second** dashboard on `--port 0 --no-open`: it never attaches to the live
  dashboard and never restarts it (`restart`, `--background` and `--port` are refused).
- What it holds: function names, file paths, line numbers and times. V8's call frames carry no argument and no value.
- Kept: the newest 10 sessions, at most 100 MB together (the newest always stays); older ones are removed when a new one is
  written. A session never enters the 7-day store: its speed is not the counted processes' speed. `sessionsAt(state)`
  (codetimestore.mjs) lists them for the page, newest first: `[{ file, at, cmd, seconds, busy_us, top: fns[0] }]`.
- The start of the profiler is in the profile: about 45 ms of total time under `sessionProcess` (V8 walks the heap once).

What a property read in a tight loop shows: the function that does the reads comes first by self time, its whole time (measured:
4e8 reads, 1,087.6 ms; the profile 1,088.0 ms), and among the top lines the read's line and the loop's `for` line share it (880.8 ms
and 205.6 ms). Uncounted, a getter is inlined: its time shows in the caller, not under `get value`.

What it cannot show (PLAN-code-heat 2.2): **which property** (a line with two reads is one line), **how many reads** (time only: the
counts are code use's, and a session counts nothing), and work under about one sample (1.6 ms here) in one run.
