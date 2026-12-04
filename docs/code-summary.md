# Area summaries: the contract

Per area of the code map, a short text that says what the area is for, what it owns and what calls into it. A model writes it from a
small input (the file headers the authors wrote, the exported names, the graph's importers), never from code bodies; code checks every
sentence against the lines it cites before anything is stored. Lane code-heat S10 writes it by hand (`norn code summary write`); S11
adds the tick (behind `policy.code.summary`) and the Map's cards, which read the stored inputs below and the one reader, nothing else.

## The one reader

```js
import { readSummaries } from '<norn>/engine/lib/codesummary.mjs';
const s = await readSummaries(state, hashes);   // hashes: Map<area, the hash of its input now> -> { [area]: { state, ...stored } }
```

The caller hands in the areas it shows and the hash of each one's input now (`areaInput(...).hash`); the reader answers for those areas
only. From the shell: `norn code summary [<area>] --json`.

## What an area is

The map's area: `areaOf` of engine/lib/codemapgraph.mjs (the folder cut to two segments; `(root)` for a file in the project root). When
the map's areas get finer, the summaries follow through the same function: the new areas read `missing` and are written once.

The files of an area are the code graph's first-party sources in it (JavaScript / TypeScript, Python, Rust; vendored and generated files
left out) that are not tests or test fixtures (slop/classes.mjs `classOf`). An area with no such file (`tests`, `tests/fixtures`) gets no
summary.

## The input (`areaInput`, pure)

`areaInput({ graph, index, area, read })` returns `{ area, files, text, hash, sources, cut, tokens, over }`. `text` holds, in this order:

1. `Area <area>: <n> files (tests left out)` and the areas this area imports from (names, sorted).
2. Per file, largest first: its path; its header comment (codemeaning.mjs `headerOf`) cut at `head_chars` characters, with the line range
   of the part shown; the names it exports (the code graph's exported top-level definitions, at most `max_exports`, then "and N more");
   the areas whose non-test files import it (names, sorted).

It never holds a file's body, and no number that moves with an ordinary edit: no line count, no call count, no use, no importer count.
"Largest first" orders by a size band (the power of two of the file's lines, from the index; then the path), so a body edit moves a file
only when it doubles or halves it.

`sources` maps each file with a header to the `{ from, to }` lines shown. Those lines are the only ones a sentence may cite.

## The hash

`hash` = sha1 of `text`. It changes with a header, an export name, a file added or removed, or a new importing or imported area. Editing
a function body does not change it. A stored summary whose hash is not the input's hash now is stale.

## The token cap

Over `max_input_tokens` (engine/lib/tokens.mjs `tokensOf`) the headers are cut shorter, 600 then 300 then 150 characters, until the input
fits. The cut it was written from is stored (`cut`). Still over at 150: `over: true`, and a write is refused before any call. Nothing is
cut silently.

## The call

One model call, no tools, through the second voice's route and launcher (engine/lib/slop/voice.mjs `voiceRoute`, `askVoice`), at the
policy table's row `summary` (`policy.executors.summary` in the project's policy; default the runner role on claude at Sonnet 5.5,
medium effort: the owner's pick, DEC-b-199). It is not a work class: no Settings row, no worker floor, no allowed-classes check (one call
without tools, like the voice). The route takes that row in place of the voice's first (review) row. The
prompt asks for at most `max_words` words in three parts, one sentence a line, each line starting with `for:`, `owns:` or `callers:`,
every sentence ending with its sources as `[path:from-to]`, no number outside the sources, no praise, plain words.

## The check

Before anything is stored, each line of the reply is read as one sentence:

- It must start with a part (`for:`, `owns:`, `callers:`) and end with at least one `[path:from-to]` (`[path:n]` is one line).
- Every source must name a file of the area that has a header, and lie inside that file's lines in `sources`.

A sentence that fails is dropped and counted (`dropped`). A reply with fewer than two checked sentences is refused: nothing is stored and
the reason is printed.

## The store

`<state>/code/summaries.json`, written atomically, per computer:

```
{ v: 1, areas: { <area>: { hash, at, commit, model, effort, cut, text, sentences: [{ part, text, sources: [[file, from, to]] }], dropped,
  tokens: { in, out }, pinned: null | { text, by, at, hash }, heads: { <file>: <hash of its header and exported names> } } } }
```

`heads` (S11) lets a stale card say how many files' headers or exports changed since the text was written: the files whose hash differs
now, added and removed ones too. A text written before S11 has none; its card says "some files".

`text` is the kept sentences in their three parts, each followed by its sources. `tokens` are the prompt's and the reply's counted with
`tokensOf` (Norn's estimate, not the harness's bill). A store of another `v` is read as empty.

## The states

| state | when |
|---|---|
| `missing` | nothing stored for the area (or only an unpinned shell) |
| `fresh` | the stored hash is the input's hash now |
| `stale` | the stored hash is not the input's hash now: the text stays, written before the last changes |
| `pinned` | a person's text, pinned at the input's hash now |
| `pinned-stale` | a person's text, and the area changed since: check it |

## The commands

- `norn code summary [<area>] [--json]`: the areas with their state, age, model and the tokens spent; with an area, its text too.
- `norn code summary input <area> [--json]`: the input as it would be sent and its tokens. No model.
- `norn code summary write <area> [--force]`: one call when the area is missing or stale. Fresh: says so and spends nothing; `--force`
  rewrites a fresh one. Pinned: never written over (unpin first). Exit 1 when refused.
- `norn code summary pin <area> --file F | --text "..."`: a person's own text, stored with `by` and `at` and the hash it was pinned at,
  shown in place of the model's and never overwritten.
- `norn code summary unpin <area>`: gives the area back to the model.

Every command above that reads the facts (all but `unpin`) also stores every area's input in `<state>/code/summary-inputs.json`:

```
{ v: 1, commit, at, areas: { <area>: { hash, files, lines, heads } } }
```

The page and the tick read that file, never the graph: reading the graph and the exported names takes seconds. `commit` says which
commit the hashes are of; a page or a tick after later commits reads the states as of that commit until the next run.

## The tick and the switch (S11)

`policy.code.summary`: `off` (the default) or `on`, in the project's policy. Off: the tick writes nothing; `norn code summary write`
by hand works either way. The owner picked Sonnet 5.5 at medium, at most weekly per area and on ask (DEC-b-199); the switch ships off
because the store is per computer: turn it on at one home only until both homes share the code store (PLAN-code-heat 4.5).

On, each tick (engine/lib/codecli.mjs `tickSummary`):

1. When `summary-inputs.json` is missing or of another commit than HEAD: `norn code summary --json` detached (no model), at most once
   in 15 minutes (mark `<state>/code/summary-inputs.started`).
2. `nextArea` picks at most ONE area: the largest `missing` one, else the `stale` one whose text is the oldest and at least
   `every_days` old. Never a pinned area. Never an area whose write was refused in the last `every_days` (`summary-tried.json`:
   per area `{ at, why }` of the last refusal; a written area loses its mark). It starts `norn code summary write <area>` detached,
   none while one started in the last 15 minutes (mark `<state>/code/summary.started`).

## On the page (S11)

Code > Map, under the map's frame: one card per area of the stored inputs, largest first (`readAreas`, through `/api/code?part=map`'s
`areas` and `summary_switch`). The card names the area, its files and lines, then its text, each sentence's sources as links that open
the file drawer at that file, then one line:

- fresh: "written <date> at <commit> by <model>"
- stale: the text stays readable, marked "written before the last changes: <n> files' headers or exports changed since <date>"
- missing: "not written yet" and the command; with the switch off also "summaries are off (policy.code.summary)"
- pinned: "written by a person on <date>"; pinned-stale adds "the area changed since: check it"

Under a model's text: "wrong? fix the header it cites, or `norn code summary pin <area> --file <f>`". No inputs stored yet: the card
says what reads them.

## How a person corrects a summary

1. Each sentence names its source lines. If the header it cites is wrong, fix the header in the file: the hash changes and the next
   write follows it.
2. If the model misread a right header: `norn code summary pin <area> --file <f>`. `unpin` gives it back.
3. A sentence citing lines that do not exist or lie outside a header never reaches the store: the check drops it.

## What a rewrite costs

Measured on this repo before S10 (PLAN-code-heat section 4.4, measured by the lane's own script, kept with its notes):
engine/lib 65,066 tokens in, engine/dash 14,108, engine/bin 1,688; about 600 out each, so about 81,000 in and 1,800 out for one pass over
the three. Each call also carries the launcher's own context, about 20,500 tokens at the lean launch. At most weekly per area that is
about 348,000 tokens in a month, about $0.77 at Sonnet 5.5's API price; Norn spends it from the subscription's weekly allowance.
`norn code summary input <area>` prints the input's tokens now, and `norn code summary` sums what the stored texts spent.
