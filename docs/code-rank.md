# Code rank: the contract

One list per project that crosses a file's size, use, time and change: which files are hot and often fixed, which are big with a few hot
functions, which are big and never used, which change with files nothing ties them to. Size, use and change each have their own table;
the slop hides where they cross. A pure function over stored inputs (engine/lib/coderank.mjs): no model, no weight, every threshold in
one place (`RANK`).

## The inputs

| Input | From | Gives |
|---|---|---|
| size | `<state>/code/index.json` (codeindex.mjs) | per file: lines, tokens, language; the commit (`sha`) every other input is checked against |
| use | `useAt` (docs/code-use.md) | per file a `FileUse`: runs, `called_in`, `loaded_in`, calls, step, `last`, its most-called functions, `fns_total`, `fns_never`, `data_only` |
| time | `timeAt` (docs/code-time.md) | per file its self time and its functions' self time per kind; none until the time store has a fold |
| change | `readSignals` (docs/code-signals.md) | per file its partners (already cut at `min_shared` 3 and `min_share` 0.3) and its fixes |
| imports | `graphAt` at the index's commit, `noIndex` (docs/code-graph.md) | the edges: what the counted entries reach, and which partners an import joins |

The test files are the Code page's (codemapdata.mjs `testsOf`), browser code the map's (codemapgraph.mjs `browserOf`).

## "Not measured" against "measured and zero"

A file's `use` is an object only when one of these holds:

- (a) a source in the use store listed it (Norn's own counter, or an LCOV file fed with `norn code use add`);
- (b) the store has the source `node`, the file is JavaScript or TypeScript, not a test, not browser code, AND the code graph reaches it
  from one of `RANK.entries` over `RANK.reach_kinds`. Such a file the store never listed was never loaded and never called: it is
  measured, and zero (`use.listed` false).

The same exclusions as the map hold for (a): a test is never measured. Browser code follows the map's rule (docs/code-use.md "The
map's browser files"): with the source `browser` in the window, a JavaScript or TypeScript browser file is measured by the browser's
entry (`use.source` "browser", useAt's pick or `each.browser`), or measured and zero (`use.listed` false) when the page never named it; at
0 calls its `why` says the page counts only its pages' renders and its actions. With no `browser` source, browser code the server never
ran is "browser code" (its runs in the browser are not counted), and browser code the server ran keeps the server's use. Either way
browser code (`use.browser` true) gets neither `delete` nor `split`: both rest on "never ran", and the page does not count every call.

Every other file has `use: null` and its reason in `why`, the first that holds: "no use store", "a test", "browser code", "Rust: no
hit-count file fed", "Python: no hit-count file fed", "<language>: not counted" (markdown, json, css...), "the use store has no node
source", "no code graph" (or "the code graph is of X, the index of Y"), "no counted process imports it" (a script run by hand or by CI).
A file with `use: null` gets no reading that needs use: not measured is never zero.

## The thresholds (`RANK`, frozen, the one place)

| key | value | reason |
|---|---|---|
| `big_lines` | 150 | under this a never-used file costs little to keep; over it, a reader pays for it on every search |
| `split_lines` | 400 | the size where a file is worth splitting at all; below it a split adds a file for little |
| `split_min_fns` | 10 | with fewer functions "most never run" is two or three functions, not a shape |
| `split_never_share` | 0.6 | most of the file never runs: the part that does is the minority worth moving out |
| `split_hot_share` | 0.8 | the hot core: the functions that carry four fifths of the file's work |
| `split_max_hot` | 5 | a core of at most five functions is small enough to name in a brief and move |
| `hot_step` | 3 | use step 3 = called in 10 % of runs or more (codeusestore.mjs `stepOf`): a fault there is met often |
| `hot_time_share` | 0.01 | a process loads a few hundred files: one that takes a hundredth of the busy time on its own is among the hottest |
| `fixes_90d` | 3 | three fix landings in 90 days is a pattern, not chance; the warn-on-edit table uses the same count (`WARN_LIMITS.fixes`) |
| `tangled_min` | 3 | one or two unexplained partners happen in any feature; three is a hidden coupling |
| `min_days` | 14 | a file used every other week (a monthly task, a rare command) needs two weeks to show up |
| `min_runs` | 200 | under 200 runs of the file's source a never-called file may simply be a rare path |
| `entries` | `engine/bin/norn.mjs`, `engine/lib/supervisor.mjs`, `engine/bin/exit-watch.mjs` | the processes that count their use (the callers of `countProcess`) |
| `reach_kinds` | `import`, `reexport`, `require`, `dynamic` | the edges that load code at run time; `type` and the Rust/Python kinds do not load server JavaScript |

These are a starting point, stated so they can be argued with. After two weeks of real rows the controller checks them against what the
owner found useful.

## The readings

| Reading | Rule |
|---|---|
| `risk` (hot and often fixed) | (`use.step >= hot_step` OR the file's self time is `hot_time_share` or more of one kind's busy time) AND the signals measured fixes (their commit is the index's, `fixes.status` measured) AND `fixes.n_90d >= fixes_90d` |
| `split` (big, mostly unused, a few hot functions) | use measured; `lines >= split_lines`; `fns_total >= split_min_fns`; `fns_never / fns_total >= split_never_share`; `called_in > 0`; the fewest functions that hold `split_hot_share` of the file's calls (of its self time when the time store has the file) number `split_max_hot` or fewer. `hot_fns` names them |
| `delete` (big and never used) | use measured; `lines >= big_lines`; `called_in === 0` and `last === null` (never called since the store began); a data-only file (or one whose shape is unknown): `loaded_in === 0`; the store counted for `min_days` days or more - from the file's own first day when it is younger than the store - and `min_runs` runs or more of the file's source. Under a floor: no reading, `why` "counted for N days: too early to say" (with the runs when they are short) |
| `tangled` | the file's change partners that no import edge joins in either direction (the graph's edges of `FAN_KINDS`) and that are not its own test (a test named after the file: `<stem>.test.mjs`, `<stem>-x.test.mjs`, `<stem>_test.py`, `test_<stem>.py`, either way round); `tangled_min` or more. `unexplained` names them, strongest partner first. No graph (or one of another commit): not given, `why` says so |

Signals of another commit than the index, or none: no change-based reading (`risk`, `tangled`), `change: null`, and `why` says "the signals
are of X, the index of Y: no change reading" (or "no code signals stored"). A hot file whose history is untyped says "hot, but fixes n/a".

`time: null` while the time store has no fold: every rule then uses counts only, and the first line says "time: not measured".

## Order

One list. A row's first key is its strongest reading in the order risk, split, delete, tangled; then, inside the reading: risk by
`fixes.n_90d`, then the use step, then the time share; split and delete by lines; tangled by the number of unexplained partners. Rows with
no reading follow, by lines. Last key: the path. A file with two readings is one row with both, in that order.

## The stored object (`<state>/code/rank.json`)

```
{ v: 1, commit (the index's sha), as_of (ISO, the run),
  measured: { files (use measured), not_measured, why: { <reason>: n } (most first),
              use: { since, as_of, days (since the store began), homes, runs: { <source>: n } (of the last 7 days, as every count and
                time of a row; only a row's `last` is over the whole store) } | null,
              time: { since, as_of } | null, signals (their sha) | null, graph (its commit, 12 hex) | null,
              why_none: [why a whole input is missing] },
  rows: [{ file, lines, tokens, readings: ['risk' | 'split' | 'delete' | 'tangled'],
           use: { listed, source, runs, called_in, loaded_in, calls, step, last, fns_total, fns_never, data_only, browser,
                  since (the store's first day, or the file's own when it is younger) } | null,
           time: { self_us, total_us, estimated (docs/code-time.md, `files`), share (the largest over the kinds, 4 decimals), kind } | null,
           change: { landings, fixes: { n_90d, n_365d } | null, partners (count) } | null,
           hot_fns: [[name, line, calls (null: not among the store's 20 most called), self_us | null (null: by calls)]],
           unexplained: [file], why (the reasons joined by '; ') | null }] }
```

Every file of the index has a row. The same input gives the same JSON text.

## The readers

```js
import { RANK, rank, rankInputs, readRank } from '<norn>/engine/lib/coderank.mjs';
rank(input)                          // pure -> the stored object
rankInputs({ state, repo, now })     // sync: reads the five inputs -> rank's input | { ok: false, why } (no index)
await readRank(state)                // fs.promises only (the page) -> the stored object | null (none written yet)
```

## On the page

The Code page's Heat view (engine/dash/pages/code.mjs, `sub=heat`; `/api/code?part=heat` from codecli.mjs `codeAt`) answers "where should
I look", top to bottom:

1. **Where the time goes**: the top functions of the code time store (docs/code-time.md), each with its process; no store: "not measured yet".
2. **Ranked**: `readRank`'s rows with a reading (codeAt drops the others), in rank.json's order. The title line says what was measured, at
   which commit, as of when, "use of the last 7 days (N runs; counted since D)", the time the same way or "time: not measured", and "N
   files not measured" with the reasons. A row: the file with its reading chips (risk, split, delete, tangled), its lines, its use in
   words ("called in 3 of 2,140 runs"), its fixes in 90 days and the proof: split's hot functions, tangled's partners no import
   explains. A file whose use or change was not measured shows "not measured" (with the reason for use) as words in a mute chip, never
   a 0 or an empty cell. A filter chip per reading (with its count) narrows the list; 40 rows, then "show more". A row opens the file
   drawer. No rank.json: "not built yet (`norn code rank --write`)".
3. **Sessions**: the profiles of `norn code time run` (codetimestore.mjs `sessionsAt`), newest first: date, command, seconds, the top
   function with its file and line, the profile's path.
4. The three outlier lists (size, growth, churn; Tukey fences), unchanged.

## The command

`norn code rank [--reading R] [--top N] [--json] [--write] [--project P | --state D] [--repo DIR]`: the first line says what was measured,
the runs of the last 7 days and since when the stores count, how many files are not measured and why, and whether time, change and
imports were there; then the rows with a reading (only reading R with `--reading`), at most N (default 20), each with its numbers and its
`why`. `--json`: the stored object with the rows cut the same way. `--write` stores `rank.json` atomically (all rows). Exit 0; 2 usage;
3 no code index.

## The tick

`tickRank` (codecli.mjs) starts `norn code rank --write` detached when rank.json is older than index.json, the use store's meta.json or the
time store's meta.json (or there is none), and none started in the last 15 minutes (`<state>/code/rank.started`).

## Not a slop rule

The readings judge the whole repo on this computer's use; a slop check judges a diff and must give the same answer on every machine
(PLAN-code-heat 3.5). `norn code targets` is where the rank turns into work.

## The refactoring targets read it

`norn code targets` (engine/lib/codetargets.mjs) reads `rank.json` through `readRank` and nothing else of the rank, and only a rank of the
code graph's commit. No rank.json, an unreadable one or one of another commit: the targets are exactly those without a rank, and the
stamp line says `use: not read (<why>)`; else `use from the rank at <commit>`. A row with `use: null` (not measured) is never read.

- **split**: a split target whose file reads `split` carries `hot_fns` (`[{ name, line, calls, self_us }]`, the rank's) and its brief says
  "these N functions hold X % of the file's calls: keep them in one module, move the rest" (of its self time when a count is past the
  store's 20 most called). The grouping (greedy modularity over call edges) is unchanged.
- **remove** (a fourth kind): a file that reads `delete` and that no file but tests imports in the graph (any edge kind). Its brief names
  the file, its lines, since when it was never called (the use store's start or its own first day, the days, the runs of the last 7),
  the tests that import it, and the checks to run first: `norn code graph dependents <file>`, `git log -1 -- <file>`. A `delete` file
  that something else still imports is no target (listed n/a with the importers): the brief would be wrong.
- **Order**: the targets of a hot file (use step >= `hot_step`, or a time share >= `hot_time_share`; a cycle when any of its files is) come
  first, then every remove, then the rest; inside each, today's order (the fix-first rank, the kind, the lines).

The Slop page lists the targets from targets.json with the day they were made: only this command renews them, so the page also says when the
code index is of a newer commit (the `sha` of warn.json, docs/code-signals.md). No new slop rule: see above.
