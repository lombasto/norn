# SloppaChoppa rules

A rule is a data file: an id, a level (`BLOCK`, `WARN`, `TREND`, `LIST`), a kind, that kind's parameters and a fixture with a
`hit` and a near-miss `miss` (each a base and a head tree). Every rule, a project's own too, carries `explain`: `what` (the finding in plain
words), `why` (why the rule exists) and `fix` (what to do). A rule without all three does not load. `norn slop check`, the refusal of
`norn done` and the run-end resume prompt show it under the finding, with the one way it may stay as it is: the waiver command, or, for
a finding of the second voice, its author's answer. A finding on a generated
file (a pack `norn gen` writes, a lock file) or a test fixture says so: its line carries `(generated)` / `(fixture)`, `--json` an
`origin`, and one more line says what that means for fixing it (generated: fix the generator or its input, not the file; fixture:
the file is test data on purpose - fix the test or waive). One function decides it from the path: `originOf` in
`engine/lib/slop/classes.mjs`, the same file classes the line counts use. Only new findings count: a finding is fingerprinted at head and at the
merge base, and only a head finding the base did not have is reported. A new `BLOCK` finding holds the branch's merge until it is
fixed or waived (`norn rec add waiver`).

## Where rules live

| Path | What |
|---|---|
| `engine/lib/slop/rules/<ID>.json` | built-in rules (ids `K*`, `T*`, `R*`; `M*` the second voice's questions) |
| `<project folder>/rules/slop/P-<name>.json` | a project's own rule; its id is its file name |
| `<project folder>/rules/slop/overrides.json` | a sparse patch of built-in or project rules, keyed by id |
| `<project folder>/rules/slop/register.json` | the project's rule register (below): one row per rule sentence of its rule files |
| `slop-rules.json` at the project's repo root | the published copy of the patch and the P- rules (below "Rules on the PR job"): what a check with no project folder runs |

`overrides.json` may set `enabled`, `level`, `shadow` and `params` (only the parameters listed for that kind in
`KIND_PARAMS`, `engine/lib/slop/check.mjs`). It never replaces a rule's text: patterns, ast-grep match data, lint rules and fixtures stay
those of the rule file. A parameter replaces the rule file's value whole: an `exclude` names the file's own globs too. `files` and
`exclude` are lists of globs; a string does not load. A `level` is the level of every finding of the rule, also of the kinds its file gives
levels of their own (`levels`, K4's `tests_level`); one kind keeps another level only where `params` names it (`levels` is merged by name).
The finding that a rule could not run is none of them: it is `BLOCK` whatever the level (a model rule's is `WARN`, a growth rule's its own level).

```json
{ "K16": { "level": "WARN" }, "K11": { "enabled": false }, "LJ": { "params": { "levels": { "no-undef": "BLOCK" } } }, "K12": { "params": { "exclude": ["**/vendor/**", "**/third_party/**", "gen/**"] } } }
```

**One writer, one record** (slop-rules-ui S2). Norn writes `overrides.json` in one place, `overridePlan` (`check.mjs`): the switch of
Slop › Rules and of a slop row on Docs › Guarantors (`POST /api/guarantor`), `norn slop rule <id> [--to on|watch|off] [--level L | none]
[--exclude glob,... | none] [--params JSON] --why W --as controller`, and the Install of a slop guarantor proposal. Each change is checked
as the loader checks it, then the patched rule whole, then (when its parameters change) its own fixture, where code can run it: not a
tool rule (its answer is recorded), a model rule or a machine rule. A key equal to the rule file's leaves the patch, so a rule changed
back leaves no entry (`--level none`, and a button on the page, for a file with more than one level). The decision comes first (lane `slop-rules`, `data.slop_rule`: the rule, its state before and after, the whole
file before and after, the why), then the file. Only the owner (the dashboard) or the controller loosens a rule - off, watch, a lower
level, more paths left out (`exclude`) - or sets another parameter of it: the record refuses it from any other role. The same plan carries the project's published copy
(`slop-rules.json`, below "Rules on the PR job"), and each writer writes it beside the patch; until that copy's PR lands, a change holds
on this machine only (Slop › Rules and `norn slop rules` say where, and which rules differ from the copy at main).

## Kinds

| Kind | Parameters | In a project rule? |
|---|---|---|
| `pattern` | `patterns` (regexes: one list for every language, or lists by pack id `js` / `ts` / `py` / `rs`, a file whose pack has none is not read), `files`, `exclude`, `in` (`code` / `comment` / `string`: the other text blanked by the file's pack lexer; a file with no pack, a doc or data file, is all prose), `unless`, `cite`, `shadow_langs` (packs whose findings are shadow) | yes |
| `junk` | name `patterns`, `max_bytes`, `allow` | yes |
| `imports` | `roots` + `forbid` (layers, cycles: the edges of the code graph's reader, [docs/code-graph.md](../../../../docs/code-graph.md), every language it has); `bare`, `manifests`, `vendor` (the dependency lock); `shadow_langs` (packs whose layer / cycle findings are shadow) | yes |
| `lint` | `tool` (`eslint`, `ruff`, `clippy`: the language packs in `lang/`; `sarif`: any analyzer's SARIF 2.1.0 file, below), `config` (ESLint's repo config; ruff's is the nearest `[tool.ruff]` / `ruff.toml` of each file; all read from the merge base for both sides; an edit to it is `<id>/config-changed`), `rules` (ESLint core rules), `source: log` + `log` (path templates `{git}` / `{head}`: clippy and sarif are read from the file a project tool wrote, never run; none for the head is `<id>/no-evidence`; or `scan`: a pinned scanner Norn runs, below), `quote` (`false`: a finding never quotes its line), `levels` (per sub-rule; sarif: then per SARIF level `error` / `warning` / `note` / `none`; `*` for the rest), `shadow_rules` (`*`: every one `levels` does not name), `select` (ruff only: rules Norn adds to the project's own, as `--extend-select`; LP selects ERA001, K12's Python route), `files`, `exclude`; a finding's rule is `<id>/<tool rule>` | yes |
| `shim` | `files`, `exclude` | no |
| `suppress` | `files`, `exclude`, `reason` (words that are no reason): a suppression the file's language pack finds (`# noqa`, `# type: ignore`, `#[allow]`, `eslint-disable`) with no reason on its line | no |
| `ast` | `tool: ast-grep`, `match` by language pack (`js`, `ts`, `py`, `rs`): a list of `{ rule, constraints?, message }` (ast-grep rule data; its `regex` is Rust regex), `shadow_langs` (packs whose findings are shadow, the rule id kept), `reason`, `files`, `exclude`, `allow` (`{ token, listed_in }` of a `key: match` rule: a token that matches `token` and is listed in that file passes; K21 names `^NORN_` and engine/lib/slop/env.md, a project sets its own); the old ESLint `selectors` form does not load | yes |
| `model` | `question` (plain words), `files`, `on` (`code` / `tests`: which branch it reads), `hits` (rule ids whose findings it is sent), `leads` (regexes on one added code line: its hunk goes first, never a finding), `context` (quality files) | no |
| `register` | `files` (the rule files beside the register's repo sources): K26, a new sentence no register row covers | no |
| `companion` | `min_shared`, `min_share` (the rule's threshold, at or over the signals' own), `partners_exclude` (lock and generated files), `files`, `exclude`: a changed file whose usual partner in the code signals is not in the branch (K27) | no |
| `hotpath` | `calls` (external process starts, matched by name in the changed files' code), `handlers` (`file:name` a definition, or `glob:METHOD` every METHOD entry of a route module's table, `'GET /api/x': fn`, its span read from the text), `reads` (whole-log reads, names or patterns), `depth`, `files`, `exclude`: a chain of calls, the code graph's `callers()`, from a handler to a start that the merge base did not have, through a line the branch adds; and a read newly written in a route entry or in a definition of its file that the entry names, depth 1 from the text (HP1, WARN; its explain names what it cannot see, and one more it does not walk: a start in a file the branch leaves unchanged that only an unchanged caller reaches) | no |
| `growth` | `measure` (`function`, `file`, `branch`: which number; never a patch), `threshold`, `grew` (a file over the threshold that grows by more), `files`, `exclude`: a number the branch makes past its threshold, from the measure run (`fnmeasure.mjs`, below "Growth"): G1 a function born at, or climbing to, complexity 30; G2 a code file that crosses 1,500 lines or grows by more than 20 over them; G3 a branch past 600 net code lines (G2 BLOCK, G1 and G3 WARN) | no |
| `waivers` | none: an entry added to `slop-waivers.json` with no matching active waiver record (K28, below "Waivers on CI") | no |
| `rulecopy` | none: an entry of `slop-rules.json` added, changed or dropped with no decision of the same change (K29, below "Rules on the PR job") | no |
| `diff-check`, `command`, `dup`, `exports`, `refs` | engine-only: level, switch and listed parameters through `overrides.json` | no |

An `ast` rule ties two places of one file with an ast-grep metavariable, still data: K21's JavaScript reads `NAME.FOO`, `NAME['FOO']`
and `const { FOO } = NAME` where NAME is the environment (`env`, `x.env`) or a name the file declares as it (`const e = process.env`)
or as an object spreading it (`{ ...process.env }`, also a filtered copy); a name passed through a function call is not followed.

`dup` (K9) and `exports` (K4) read JavaScript with their own scan and TypeScript, Python and Rust through the code graph's reader
(`symbols()` / `references()`, [docs/code-graph.md](../../../../docs/code-graph.md) "Symbols"), never a second parser; no graph is "could not run".
- `exports`: a top-level definition the graph marks `exported` (function, class, struct, enum, trait, const) whose name no identifier
  in `search` names; a use in its own file counts. `shadow_langs` (packs whose findings are shadow).
- `dup`: a function or method of at most `max_lines` lines (3) and `min_tokens` leaf tokens (12) whose normalised body hash a
  definition of another file of its group has (`min_chars` stays JavaScript's). `shadow_langs` as above. The pool (one `defsByHash()`
  of the candidates' hashes, kept to the group's files; a capped answer makes the rule fail, not guess) is read only when the diff
  has a candidate, and the base only when the head has a finding.

K27 (`companion`, WARN, `shadow`, `machine`) reads the project's code signals through their one reader (`readSignals(state)`,
[docs/code-signals.md](../../../../docs/code-signals.md)): for each file the branch changes, each partner with `shared >= min_shared`
and `share >= min_share` that is at head and not in the diff (a rename's old path counts as in it) is one finding, "A usually
changes with B (n of m landings); B is not in this branch (measured from git at <sha>)". With no state or no stored signals it is
"could not run" (shadow: recorded, never held); `--ci` does not run it (a runner has no signals).

R2 (`refs`) excludes changelogs (`**/CHANGELOG*.md`): a changelog line naming a path deleted later is history, not a broken reference.

A rule file never loads code: the engine writes the ESLint config from the rule's data and the merge base's `eslint.config.mjs`
(plain data, core rules only), with inline config comments off. ESLint is the locked tool set in `tools/lint`, installed by
`npm ci --ignore-scripts` into `<state root>/tools/lint/<lock hash>`; a tool that cannot install or run is a BLOCK "could not run".
The merge base side lints only the files with a head-side finding: a base finding only counts against a head one of its file, and
the core rules read one file at a time.
The `ast` rules run on the locked ast-grep set in `tools/ast` (`@ast-grep/cli`, installed the same way into
`<state root>/tools/ast/<lock hash>`): ONE scan per side over every `ast` rule, the platform binary run directly. ast-grep could
not run when it exits other than 0 (8: a rule that does not parse), prints an `ERROR:` line on stderr or prints a line that is not
JSON: each `ast` rule is then one BLOCK "could not run".
ruff and clippy are the project's own tools, never pinned here: ruff runs as `uv run --no-sync --project <the config's folder in the
main checkout> ruff` (VIRTUAL_ENV unset, never `uv sync`) on the touched files in a temp folder; clippy is never started (a build).

## SARIF (`tool: sarif`)

Any analyzer that writes SARIF 2.1.0 plugs into the kind `lint` with no parser of its own (`engine/lib/slop/lang/sarif.mjs`). Choppa
never runs it: the project's own gate writes the file, and the rule's `log` templates name it (`{git}` the repo's common git
folder, `{head}` the commit, `*` in the file name; several files are read as one log). A project adds such a rule; the one built-in sarif
rule, LS, names a pinned scanner Norn runs instead (`scan`, below).

- **The head** reads the templates with `{head}` = the head's sha. No file is `<id>/no-evidence` (give it a `levels` entry: `WARN`).
- **The merge base** reads the same templates with `{head}` = the merge base's sha, so the gate that writes the file at each commit
  of main gives the base side. A result the base file has on the same line text is not new (the line may move). With no file for
  the merge base (a runner in CI never has one), every result on a touched file counts as new, and the check adds one finding
  `<id>/no-base` that says so.
- **A finding** per result of kind `fail` (absent = fail; `pass`, `open`, `review`, `informational`, `notApplicable` are none)
  whose first physical location names a file the branch touches (the uri, through `originalUriBaseIds`; equal, or the file is its
  tail): rule `<id>/<ruleId>` (`ruleId`, `rule.id` or the descriptor `ruleIndex` names), line `region.startLine` (0: the whole
  file), the message (`text`, or `messageStrings` / `globalMessageStrings` by `id`, `{n}` filled from `arguments`). Its level
  is `levels[<ruleId>]`, else `levels[<SARIF level>]`, else `levels["*"]`, else the rule's; the SARIF level is the result's, else
  `none` for a kind other than fail, else the invocation's `ruleConfigurationOverrides`, the descriptor's
  `defaultConfiguration.level`, `warning` (SARIF 3.27.10). A result with no file names nothing the branch touched.
- **Not SARIF 2.1.0** (not JSON, `version` other than `"2.1.0"`, `runs` or a run's `results` not an array - null means the tool's
  results are unknown -, a result with no message or no rule, a level or kind outside the spec's lists, a `startLine` under 1): the
  rule's fail-closed BLOCK "could not run", as any tool that fails.
- In-file `suppressions` are not honoured (as ESLint's inline comments are off): a result that must stay needs a waiver for `<id>/<ruleId>`.

A worked example, `<project folder>/rules/slop/P-scan.json`: the project's gate writes its scanner's SARIF to
`$(git rev-parse --git-common-dir)/norn/sarif/$(git rev-parse HEAD).sarif` at each head and each commit of main.

```json
{ "id": "P-scan", "level": "WARN", "kind": "lint", "tool": "sarif", "source": "log", "log": ["{git}/norn/sarif/{head}*.sarif"],
  "title": "a new result of the project scanner on a file the branch touches",
  "explain": { "what": "The project scanner reports something new on a file the branch touches (P-scan/<its rule>).",
               "why": "The scanner knows what it looks for; only what the branch adds counts.", "fix": "Fix what the message says, or waive P-scan/<rule>." },
  "files": ["**/*.py", "**/*.mjs"],
  "levels": { "error": "BLOCK", "warning": "WARN", "note": "WARN", "none": "TREND", "no-evidence": "WARN", "no-base": "WARN" },
  "fixture": {
    "hit":  { "base": { "src/a.py": "X = 1\n" }, "head": { "src/a.py": "X = 1\nTOKEN = \"t0k\"\n" },
              "recorded": { "base": { "version": "2.1.0", "runs": [{ "tool": { "driver": { "name": "scan" } }, "results": [] }] },
                            "head": { "version": "2.1.0", "runs": [{ "tool": { "driver": { "name": "scan" } }, "results": [
                              { "ruleId": "hardcoded-token", "level": "error", "message": { "text": "a token is written in the code" },
                                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "src/a.py" }, "region": { "startLine": 2 } } }] }] }] } } },
    "miss": { "base": { "src/a.py": "TOKEN = \"t0k\"\n", "src/b.py": "Y = 1\n" }, "head": { "src/a.py": "# moved down a line\nTOKEN = \"t0k\"\n", "src/b.py": "Y = 1\n" },
              "recorded": { "base": { "version": "2.1.0", "runs": [{ "tool": { "driver": { "name": "scan" } }, "results": [
                              { "ruleId": "hardcoded-token", "level": "error", "message": { "text": "a token is written in the code" },
                                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "src/a.py" }, "region": { "startLine": 1 } } }] }] }] },
                            "head": { "version": "2.1.0", "runs": [{ "tool": { "driver": { "name": "scan" } }, "results": [
                              { "ruleId": "hardcoded-token", "level": "error", "message": { "text": "a token is written in the code" },
                                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "src/a.py" }, "region": { "startLine": 2 } } }] },
                              { "ruleId": "hardcoded-token", "level": "error", "message": { "text": "a token is written in the code" },
                                "locations": [{ "physicalLocation": { "artifactLocation": { "uri": "src/b.py" }, "region": { "startLine": 1 } } }] }] }] } } } } }
```

The hit is one BLOCK finding P-scan/hardcoded-token on line 2. The near-miss reports nothing: the result on the touched file is old
(the base had it on the same line text, one line up), and the other file is not touched. `tests/slop-sarif.test.mjs` runs this rule
and its fixture.

### A pinned scanner (`scan`): LS, keys and tokens

A sarif rule may name a scanner Norn runs itself (`scan`, one of `SCANNERS` in `engine/lib/slop/tools.mjs`) instead of `source: log`;
exactly one of the two. LS (BLOCK) names `gitleaks` (MIT): `tools/gitleaks/manifest.json` pins the version and `lock.json` the release
archive of each OS with its sha256 (from the release's checksums file). On first use the archive is downloaded, its sha256 checked
before it is opened, and the binary extracted into `<state root>/tools/gitleaks/<lock hash>/<platform>-<arch>/`; never a
worktree, never imported. No pin for the OS, no network, a wrong checksum or a scanner that exits non-zero is LS's "could not run".

- **Only the branch's added lines** are scanned (`git diff -U0` merge base..head; every other line of a touched file blanked, so lines
  keep their numbers). The merge base side is an empty log: every result is new, and there is no `no-base`.
- **The branch cannot switch it off**: the files are scanned from a folder of their own, so the branch's `.gitleaksignore` and
  `.gitleaks.toml` are not read; `GITLEAKS_*` is unset and `gitleaks:allow` comments are ignored. A false positive is a waiver of
  `LS/<gitleaks rule>`.
- **The key is never printed**: gitleaks runs with `--redact`, each result keeps only its rule, file and lines (no snippet, no
  fingerprints, a fixed message), and `quote: false` makes a finding's snippet `<rule> line <sha256 of the line>` instead of the line
  (the fingerprint still follows a moved line).
- **Fixtures**: a fixture file's text may be a list of parts, joined when the rule loads, so the repo never holds a key in one string
  (the host's push protection blocks even a fake one). LS's fixture and `tests/slop-secrets.test.mjs` build their keys that way.

## The second voice (`model`)

All `model` rules share ONE model call per finished run, at its DONE, in the voice's own empty temp folder, on the route and in
the mode `voiceRoute` picks. Where the adapter supports it, the launch profile turns off MCP servers, user setup, skills and
dynamic system-prompt sections. CLI presets use their own flags and switches. The Grok preset disables external compatibility
but user plugins and shared skills can still reach the reader.
Who reads is chosen, never derived from whatever executor the project has:

- **The default** (`policy.slop.voice_reader` = `default`): the author's own harness family with no tools, at the first model of
  the policy table (the review class first, then the others) other than the author's - a Sonnet row reads an Opus branch and the
  reverse - else the same model. A read never goes to another vendor by default. An author family with no no-tools mode gets no
  route, so its runs get no read: each model rule is the WARN "could not run: no second voice is routed for this run".
- **The setting** (Settings, "Second voice: reader", beside the daily cap): `default`, or an executor name, optionally a space
  and a model (`codex-sol gpt-6.1-sol`; no model = its row of the policy table, else its entry's model). A named reader whose
  family has no no-tools mode reads read-only in the empty folder.
- **The allow rule**: a named reader must be allowed to do `review` work (its allowed classes; a typed executor does chores and
  pass/fail only unless widened). The save is refused otherwise (400, as a class -> executor pairing is), and `voiceRoute` never
  routes one that is not.

A daily cap holds the quota: at most `policy.slop.voice_reads_per_day` calls (15 by
default; Settings, beside the SloppaChoppa switch) per project and day (this PC's), counted from the stored checks (`voice_reads` on a
check line); over it each model rule is the WARN "could not run: daily cap n reached". The input is ranked and capped
(`VOICE`, `engine/lib/slop/voice.mjs`): the hunks other rules hit or a rule's `leads` mark, then code, then tests, then the rest listed by name, plus the
questions, the rule hits and the brief's Scope lines. A docs-only branch is not read; a test-only branch asks only the rules `on`
`tests`. Every finding must quote an added line of its file verbatim, or the engine drops it; its fingerprint is rule + file +
quote, so new-only and waivers work as for every rule. At most 10 findings on a branch. Where no voice is routed by design (the
doors, `norn slop check` and its `--ci` form, a landing's check, a replay, the end of a stopped run or a hand-off) the model rules are
not asked, and only keep what the branch has from its last read; the check's result names them in `unasked`, the CLI prints one row `M1 M2 M3 M4 M5 M6: read at
`norn done`, not here` and its "could not run" list names none of them, and a replay row says "<id> not asked: a replay has no
second voice". The voice reads in the run's own check at `norn done` (`endCheck`, stored with `voice_routed`), or at the run end of a
DONE that came without one; a hand `norn slop check` at the same head never stands in for it.

**Its findings go back to the author** (`secondVoice`, `engine/lib/slop/runend.mjs`). `norn done` refuses a DONE (exit 4) while a
finding is neither fixed nor answered. The run that wrote the line fixes it and commits, or says in one sentence why the code is right:
`norn slop answer <id> --why W` (`<state>/slop/answers.jsonl`). A run is read once, and its findings stay with the branch: each later
check, a hand one and the merge door's too, takes them along (`projectSlop`) and drops one whose quoted line is no longer an added line, so
a fix never draws a new list. A run started to finish another one (its open findings, its red Done check) is not read again, and a landing
(MERGE, resolve) is neither read nor handed a finding: it wrote none of the code. A DONE that left findings open gets one resume with the
list. Nothing here holds a merge: the text of the pull request lists the findings still in the diff, each with its answer or "Not
answered." (`doorWarns`). The rule table (`norn slop rules`, Slop › Rules) counts per model rule the findings of 30 days and what came
of them: fixed, answered, open. Many answers and few fixes say that the rule is often wrong.

A model rule in watch (`shadow`), or under `WARN`, is recorded and handed to nobody. M4 (a hunk the brief does not ask for) ships in
watch: the voice is sent the brief of the last stage only, so on a lane with several stages it reports the work of the stages before. At
`BLOCK` a finding is fixed or waived, as every BLOCK.

**A key never reaches the voice** (`secretLines`, `withhold`, `engine/lib/slop/voice.mjs`). A key sent to the reader's provider has
left the machine and is burnt, whatever the merge does. So the check runs every other rule, LS included, before the model rules, and
before the prompt is built every hunk with an added line LS reported is dropped (matched by file and line, never by the line's
text); the prompt names such a file on one line, `Withheld by the secrets rule: <file>`, and a hunk of the same file without a
finding is shown as before. Another rule's hit on a reported line is left out of the rule hits too (its snippet is the line). Fail
closed: LS on but could not run (no pin, no network, a wrong checksum, no scan of the head) builds no prompt, and each model rule is
the WARN "could not run: the secrets rule LS could not run (<why>)". LS switched off for the project (overrides.json): the voice
reads every hunk as before.

**The risk rank decides which diffs a short day's reads go to** (RM-a-68; `voiceGate`, `engine/lib/slop/voice.mjs`). At each read
`left` = the cap minus today's reads, and `expected` = the finished runs (runs with a check a voice was routed for) a day over the last 7 full UTC
days (`VOICE_GATE.history_days`) times the share of the UTC day still left, rounded up, at least 1 (this diff included). When `left
>= expected` the diff is read. When `left < expected`, the diff is read only when its risk percentile (`norn code risk`,
`engine/lib/coderisk.mjs`: where it stands against the last 100 landings) is at least the bar `100 x (1 - left / expected)`; under
it each model rule is the WARN "could not run: skipped by the risk rank: riskier than p % of the last n landings (...), under the bar
b % (l reads left, ~e diffs expected today)", and no read is spent. A rank that is n/a (no code signals stored, fewer than 10
landings) reads in arrival order with the reason said: the cap alone decides, as before. `endCheck` returns the one-line rank
(`risk`) to the run end, a skipped diff's WARN quotes it, and the PR body (merge-land) prints it as "Risk rank: ...".

**A short day reads shim-like diffs first** (no-shim S1, RM-38; `leadLines`, `engine/lib/slop/voice.mjs`). A model rule's `leads` are
regexes on one added line of code (tests and docs are never a lead). M2's mark the shapes a shim takes: a two-key `??` on one object
(`o.key ?? o.k`), words for an old format ("a log from before the ...", "null on old rows"), a two-name alternation (`(norn|meta)`).
A hunk with a lead goes first into the diff budget, as a rule hit does, and when `left < expected` a diff with a lead is read under
the bar too: "a shim-like line (<file>:<line>), M2 reads it first: read". The cap stays: at the cap a lead buys no read. A lead is
never a finding: only the model makes one.

The rank (`norn code risk <base>..<head> [--json]`): the diff from the merge base to head, and the same numbers for each of the last
100 first-parent landings ending at that merge base - lines and files changed (git), the fixes 365 d of its files summed, their top
`fix_first`, and the companions it leaves out (the code signals through `readSignals`, docs/code-signals.md; an untyped history drops
the two fix numbers and says why). Per number the Borda count over the landings and the diff (ties half), summed; the percentile =
the landings with a lower sum plus half the equal ones. The line names the three numbers standing highest. `RISK_LIMITS`
(engine/lib/coderisk.mjs, the one place): `landings` 100 (the pool), `min_landings` 10 (under it the rank is n/a), `why` 3.


## Test smells (T4, T5)

T4 (a new or changed test with no assertion) and T5 (a test whose every assertion is on a mock it made) are `ast` rules, WARN and
`shadow`. A test is a node:test `test` / `it` / `t.test` call with an inline function, a pytest `def test*` (a method too), or a Rust
`fn` under `#[test]` / `#[tokio::test]` / `#[rstest]`. A test whose match is unchanged from the base is no new finding.

T4 reads "a call that can fail the test" as the brief says it (DEC-a-599): any call can throw, raise or panic, so a test whose one
check is "this does not throw" checks something. T4 fires only on a test with no assertion that calls nothing but print / log and
constructors.

| | an assertion | a call or read that can fail the test (T4 silent) | print / log / constructor (T4 still fires) |
|---|---|---|---|
| js | a callee naming `assert`, `expect`, `should`, `check`, `verify`, `ensure` or `must` (`assert.equal`, `t.assert.ok`, `assertRow`), `t.plan`, `*.fail`, `throw` | any other call | `console.*`, `new X()` |
| py | `assert`, `raise`, a call named as in js plus `fail`, `raises`, `warns`, `deprecated_call` (`self.assertEqual`, `pytest.raises`) | any other call, an import, an attribute read | `print`, `logging.*` / `logger.*` / `log.*`, a `Capitalised()` call |
| rs | an `assert*!` / `panic!` / `unreachable!` / `todo!` macro, `.unwrap()` / `.expect()` / `_err` forms, `?`, `#[should_panic]`, a call named as in js | any other call or macro, a call inside a print macro's arguments | `println!` / `eprintln!` / `print!` / `dbg!` / `format!` / `vec!`, `log` / `tracing` macros, `Type::new()` / `Type::default()` / `Type(..)` |

A helper is recognised by its name (it counts as an assertion); any other helper is a call, so T4 is silent on it, never loud.

T5 reads the test's one mock: node:test `mock.fn`, `unittest.mock` / `mocker` `Mock` / `MagicMock` / `AsyncMock` / `create_autospec`,
mockall's `Mock<T>::new()`, bound to a name (`const` / `=` / `let`). It fires when every assertion is on that mock (`<fn>.mock` in the
assertion, its `assert_called*` methods or an `assert` on `called`, `call_count`, `call_args`, ..., an `assert*!` naming it) and the
mock never reaches other code: it is silent when the mock is an argument of a call, put into an object or struct, assigned, its member
passed, or when the test makes a second mock (a mock handed to real code makes asserting what it saw a real interaction test). A
patch (`patch*`, `mock.method`) replaces a dependency of real code, so it is no mock the test made; a mock from a decorator, a fixture,
a hook or a shared variable is no finding either. A helper call that does not take the mock is silent too (a
function of the file, a name imported from a `help` / `support` / `fixture` / `common` / `util` / `conftest` module, a test argument,
a `fn` of the test's module or a `*test*` / `*util*` path).

## Growth (G1 to G4)

RM-42 S3: the shadow ratchet lines `norn slop check` printed (a function, file or excess "ratchet" line on 60 % of merges, stored nowhere,
holding nothing) are three rules of kind `growth`, stored, counted, waivable and replayed like every other rule. S4: the owner's
answer to Q-b-160 ("files") makes G2 BLOCK at every door (`norn slop check`, the run end, the PR job); G1 and G3 stay WARN. A file
over the cap before G2 held carries a waiver with an end date (`slop-waivers.json`), its why naming the split. A measure that could not
run is a finding at the rule's own level.

| Rule | Level | Fires on | Threshold (`overrides.json` may change it) |
|---|---|---|---|
| G1 | WARN | a function this branch adds at complexity `threshold` or more, or takes there from under it; the message names its largest nested block. Complexity only, JavaScript only (the measure run is ESLint's size rules at zero, so G1 is a tool rule: `noToolRules` and `norn slop fixtures` treat it as one). A function moved from another file of the diff pairs with its old self (`pairDiff`) and is not new. | 30 |
| G2 | BLOCK | a code file that crosses `threshold` non-blank lines, or grows by more than `grew` while over it | 1,500, grew 20 |
| G3 | WARN | a branch whose net code lines (the size line's code number: tests, docs, config apart) pass `threshold`; one finding, file `*` | 600 |
| G4 | BLOCK | a chop (the brief of the branch's lane has a `Chop:` line, `chop.mjs`) that changes the code and takes out fewer net lines of it than `threshold`; one finding, file `*`. Every check on this machine knows it from the records (`projectSlop`); the PR job has none and finds nothing | 1 |

A function or file already over that grows a little is not a finding: the daily keeps the standing numbers per day (`series.json`
`structure`, Slop > Growth) and counts each landing's moves (new, crossed, grew, file). The size line is a plain line with no WARN word.
G1's fingerprint is its file and function name (an unnamed one: its first line), not its numbers, so a waiver outlives an edit of the
body; G2's is the file; G3's the branch. Their share of merges: `norn slop replay G1 --as G1,G2,G3 --last 50 --budget`; their new findings in
30 days: `norn slop rules`.

## Machine rules

`machine: true` marks a rule that reads this machine's state rather than the diff's trees (K14: `norn gen --check`, called in the
check's own process, reads the generated harness files on this machine). `norn slop check --ci` (the pull-request job) and the daily's check of a landing do not run such a
rule (it is not in the summary's `ran:` list); every other check runs it. The flag is the rule's data, never a project override.

## Finding shape

- `key: "match"` keys a pattern or `ast` rule on the matched token instead of the line: a token is new only when no file of the
  base tree has it (a new environment name, a retired term), so editing an old line is no finding.
- Fail-closed (SPEC 3.4): a rule whose detector throws (no npx, a cold tool cache, ESLint exit 2, an ast-grep exit other than 0 or an `ERROR:` line on its stderr) is ONE BLOCK finding of that
  rule, `<rule> * could not run: <why>` (fingerprint rule + could-not-run), so it holds, resumes and is waived as any finding; a file
  ESLint cannot parse is one BLOCK `does not parse: <parser message>` of the first held lint rule. A run-end check that throws holds
  the branch `check * could not check: <why>` (the digest lists it); the door runs its own check.
- `--diff base..head` starts at the merge base of the two (as every door); the summary names the commits, the files and the rules
  that ran and could not; an empty range says `nothing to check`; `a...b` is a usage error (exit 2).
- `shadow: true` runs the rule and records its findings; they never hold a merge.
- `value` / `base_value` carry a measured number at head and at base (a finding of `dup` carries the count of copies).

## The rule register

`register.json` (SPEC 4.5, `engine/lib/slop/register.mjs`) writes down how each rule sentence of a project's rule files is checked:

```json
{ "sources": { "repo": ["CLAUDE.md"], "project": ["rules/team-rules.txt"] },
  "prose": { "CLAUDE.md": ["This file is read by every worker."] },
  "rows": [{ "id": "D-no-shims", "source": "CLAUDE.md", "text": "Never keep old or deprecated behaviour alive through ...",
             "class": "mechanical", "guarantor": { "kind": "slop", "ids": ["K11A", "K16", "K11"] }, "how": "the shapes by K11A and K16, the words by K11" }] }
```

- `sources`: globs of the rule files, `repo` from the repo's top (read at main's tip), `project` from the project folder. A row's
  `source` is one file they match: the rule's home, the file it is written in. A sentence is a sentence of prose or of a list
  item; headings, code fences, HTML comments and tables are no rule text.
- A row's `text` quotes its source: it covers every sentence it holds, and a quote ending in `...` covers the sentence it starts.
  `prose` quotes the sentences that state no rule. A row is a rule whether or not its sentence says must or never.
- `class`: `mechanical` (a deterministic check says yes or no), `proxy` (a signal that often goes with a breach; it never blocks
  alone), `voice` (only a reader can tell), `unchecked` (nothing checks it: said out loud). A row without a class does not load.
- `guarantor`: the check that stops a breach, `{ kind, ids }`. `kind`: `slop` (ids: slop rule ids; their findings are its breaches),
  `hook` (what an agent does in a run; ids: the scope hook's rule ids, a built-in one of `HOOK_RULES` in `engine/lib/scope.mjs`, e.g.
  `H-tests-direct`, or a project hook rule `PH-<name>`, below), `test` (ids: test files from the repo's top), `ci` (ids: workflow
  files). `ids: []` names the kind a rule needs while nothing guarantees it yet; no `guarantor` = none. Whether it is on is read from
  its own switch (a slop rule enabled and not shadow, a built-in hook rule's policy, a PH- rule's `mode`, a tracked file), never
  stored here. The rule ledger (`engine/lib/rules.mjs`) reads the register: a
  rule is a row (its id; enforced when its guarantor is on) or a must / never line no row covers (unregistered).
- The old form (`home` + `checks`) does not load: the loader names `norn migrate --register --project <name>`, which rewrites
  register.json once (the old file kept as register.json.pre-migrate; a second run changes nothing).
- A sentence that moved to another source file with the same words is followed: `norn register follow [--project P]` (and the
  daily report) rewrites its row's `source`. An edited sentence is a finding (`row-rotten`) with the drafted new quote.
- The drift as advisory records of the ledger, each with places: `rule-unregistered` (a source sentence with no row), `row-rotten`
  (its quote is gone), `guarantor-gone` (an id that resolves to nothing), `guarantor-found` (the scan finds an enforcement a row
  with no guarantor id does not name).
- The daily report's "Rule register" section: `rules with no check: n` (rows of class `unchecked` + sentences with no row, each
  listed), the rows it followed, the rotten rows (a quote no longer in its source, with the edited sentence when one is near), the
  rows with no guarantor, the breaches per row in 7 days (the new findings of its slop guarantor in the week's stored checks, one
  per fingerprint, less the BLOCK findings that came to main as they were: a waiver let them in, or the check was wrong) and
  the deferrals that came due: a K22 deferral in the tree whose cited record is done or dropped, each with its brief "do the
  deferred removal". The digest line ends `rules with no check: n`.
- K26 (WARN) on a diff: a new sentence in a `CLAUDE.md`, an `AGENTS.md` or a repo source that no row covers. Say how it is checked
  (a row), or mark it unchecked. With no register every new sentence is one; the register's rows enter the rule-set hash.

## Hook rules a project declares (`<project folder>/rules/hooks/PH-<name>.json`)

The scope hook (`engine/lib/scope.mjs`) refuses an act in a Norn claude run before it happens. Besides its built-in rules (`HOOK_RULES`),
a project's own are data, one file each, the last link of `scopeCheck`. Every refusal is recorded (`<state>/scope/refusals.jsonl`)
with its rule id.

- `id` (the file name), `on`: `command` (`program`: a base name, `args`: a regex over its arguments joined by one space; matched per
  command of the line, `engine/lib/shelltext.mjs`: past `env` / `sudo` and the like, in blocks, functions and `$(...)`, and in what
  `bash -c`, `eval`, `find -exec`, a heredoc to a shell, `powershell -Command` and `cmd /c` run), `path` (`paths`: globs from the worktree;
  Edit / Write / NotebookEdit targets) or `content` (`pattern`: a regex over the text written, Write `content` / Edit `new_string` /
  NotebookEdit `new_source`; `paths` optional).
- `mode`: `on` (refused) or `watch` (recorded with `watch: true`, the call passes: off is watch, never gone). `say`: the refusal's
  words. `rule`: the register row it guarantees. `explain`: what it matches, in words.
- `needles`: plain ASCII substrings, any case, that a hit must hold. `norn-hook` hands a call to Node only when its input holds one,
  so a call with none keeps the fast path.
- `fixture`: `{ hit: [payload], miss: [payload] }`, Claude Code PreToolUse payloads (`{ tool_name, tool_input }`). It is checked at
  every load. A file that does not parse, breaks this shape or fails its fixture fails closed: every call the hook judges is refused,
  naming the file.
- A `path` or `content` rule acts only where the scope guard is on (`policy.dod.scope`): only there does the hook see Edit / Write.
  The register reads such a rule as off elsewhere.

## Fixed by code (`fix`)

A rule's `fix` list names the findings code may fix (SPEC 3.5); nothing else is ever edited. K1: `{ "msg": "trailing whitespace" }`,
`{ "msg": "new blank line at EOF" }` (git's message; the line git names). A lint rule on ESLint: `{ "sub": "<core rule>" }` applies
ESLint's own `fix` object of the message; `"suggestion": "<messageId>"` applies that suggestion instead; `"in": "import"` only when the
edit lies inside an import declaration (LJ's `no-unused-vars`: an unused import specifier, never an unused local, whose initialiser
may have an effect). A file the worktree changed since HEAD is not edited.

- `norn slop fix [--lane L]` applies the fixes to the open BLOCK findings of the branch in the worktree, prints each one, commits nothing.
- The run end applies the same fixes, commits them on the lane branch as `style(slop): autofix N findings (LJ/no-unused-vars 3, K1 2)`
  (nothing is pushed) and checks the new head; only what is left goes into the resume. If the Done check is red on the fixed head
  and green on the unfixed one, the branch goes back to the unfixed head and the findings go to the resume (`reverted`).
- `<state>/slop/outcomes.jsonl` keeps one line per finding with its action: `autofix`, `reverted`, `resume`. A class (a finding's
  rule) with 2 reverts in its last 10 fixes is switched off (no more fixes by code) and the digest's slop line says so once.

## Proving a rule

Each rule's fixtures run in `tests/slop.test.mjs` (tool rules from their recorded output); `norn slop fixtures` runs the real tools on
them. Before a rule or a language of it blocks, it meets the false-positive budget on a replay of the last 50 merges of main.

The budget is `PROVE` in `check.mjs`, the one place it lives:

| level | merges of the window with a finding | findings rated real |
|---|---|---|
| BLOCK | at most 2 % (1 of 50) | at least 90 % |
| WARN | at most 10 % (5 of 50) | - |

More than that stays shadow, or the rule's data is fixed.

- `norn slop replay <R> --as <R> --last 50 --budget [--ratings FILE] [--json]` runs the real check (every filter) on each merge's
  branch and prints one line per rule x language: `K2 py: merges 1 of 50 (2 %), real 1 of 1 (100 %): BLOCK pass, WARN pass`.
  The languages are the rule's packs (`match`, `patterns` by pack, `shadow_langs`) and any a finding has; a sub-rule is its own row
  (`--as LP/ERA001`).
- A replay cannot rate. The real share comes from the ratings file, a person's: JSON `{ "<fingerprint>": "real" | "wrong" }`.
  Each unrated finding is listed under its row as `rate <fingerprint> <file>:<line> <snippet>`, and BLOCK reads
  `n/a: k of n findings not rated` until every finding is rated. A rule with no finding meets both.
- A merge the rule could not run on makes the row `n/a: could not run on k of n merges`, never a pass.
- Nothing promotes itself. When a rule x language meets the budget on BOTH projects, the controller changes the patch with
  `norn slop rule <id> --params '{"shadow_langs": [...]}'` (the language dropped from `shadow_langs`, or the sub-rule from
  `shadow_rules`), its `--why` citing the replay. The owner may veto.

## On a pull request

Every pull request runs the `slop` job of the PR check (`.github/workflows/pr.yml`): `norn slop check --ci --diff <merge base>..HEAD`, the same
rules a lane's run end uses, on the PR's diff against its merge base with the target branch. A new BLOCK finding fails it (exit 1)
and the job lists each finding (`BLOCK <rule> <file>:<line> ...`). `--ci` skips the rules flagged `machine` in their data (K14 reads
the generated harness files of the machine it runs on; a runner has none) and leaves them out of `ran:`.

### Waivers on CI: `slop-waivers.json`

A runner has no state, so no waiver records (WVR-n live in the private synced ledger; Norn's repo is public and its CI gets no
secret). Their published copy is `slop-waivers.json` at the root of the checked repo, one entry per line:
`{ "waivers": [ {"id":"WVR-n","rule":"K20","scope":"<fingerprint | path glob>","why":"...","by":"controller","at":"<ISO>","until":"<ISO>"?} ] }`.
Every `norn slop check` (local and `--ci`) waives a block an entry covers exactly as a record would (`covers`, `waivers.mjs`), but
reads the copy **at the merge base only**: a branch never waives its own findings, so a waiver for a PR lands on main first. The
records stay the source of truth on a machine; past its `until` an entry no longer counts.

- The writer is `norn rec add waiver` (and `norn rec revoke WVR-n`): it rewrites the copy in the checkout the finding is on (the
  worktree of the lane whose held or checked finding has the scope's fingerprint, else the project's repo) and says to commit it.
  A revoked or expired waiver drops out of the copy at the next write.
- K28 (`waivers`, BLOCK, `machine`) guards the copy: an entry a branch adds or changes with no active record of the same id, rule and
  scope is a BLOCK (no state: every added entry). A run therefore cannot waive itself: it cannot write a record, and a hand-written
  entry fails its run end and `norn merge-land`. `--ci` does not run K28 (no records to match); the owner reviews the PR diff.

### Rules on the PR job: `slop-rules.json`

A runner has no project folder either, so a patch and a P- rule would hold on the machine only (K11 a WARN here, a BLOCK on the PR job).
The project folder stays the source; Norn publishes a copy of it at the root of the project's repo (slop-rules-ui S4, owner Q-b-158),
one entry per line, ids sorted: `{ "overrides": { "<id>": <its overrides.json entry> }, "rules": { "P-<name>": <the rule file> } }`.

- The writer is `overridePlan` (above "One writer, one record"): its plan carries the copy's new text (`copy`), made from the new patch,
  the P- files and a rule Install is about to write, and each writer (the switch, `norn slop rule`, Install, Undo) writes it after the
  patch, into project.json's `root` when it is a git checkout (no checkout: no copy). Commit it in a PR: it counts once it is on main.
  A `norn slop rule` that changes nothing while the copy is behind the folder (the first copy) writes the copy alone, with no decision.
- A check with no project folder (`norn slop check` with no `--project`, so the PR job's `--ci --diff <merge base>..HEAD`) runs the
  built-ins with the copy's patch and P- rules, read **at the merge base** (`runend.mjs` checkBranch): a branch cannot loosen its own
  gate. A check with a project folder runs the folder, as before.
- K29 (`rulecopy`, BLOCK, `machine`) guards the copy: an entry a branch adds, changes or drops with no decision of the same change -
  `data.slop_rule` (the rule's entry in its `after`), `data.rule_files` (found / accept: every entry of a file's `after`) or a slop
  proposal's Install (`data.proposal`) - is a BLOCK (no state: every changed entry). `--ci` does not run it (no decisions to match).
  Run Slop › Rules' Record as found once before the first copy, so the entries the folder already holds are backed by a decision.
- The rule list reads the copy at main's tip: a rule whose patch entry or P- file differs from it says `differs from slop-rules.json
  at main` on its row (and its PR-job level is the copy's); a P- rule only the copy has is a row, off here.

### Make it a required status (owner, once)

The job only blocks a merge when the branch protection asks for it. In the repo's Settings > Rules > Rulesets, in the ruleset
that targets the default branch, turn on "Require status checks to pass" and add the check `slop` (source: GitHub Actions). This
is a repository setting: no file in the repo can make it required.

pr.yml has no path filter on purpose: a required status whose workflow a filter skips stays "expected" and blocks the PR.

### What else covers main

- `norn merge-land` opens no PR for a lane branch with open BLOCK findings at its pushed head, and writes the WARN findings of
  that head's stored check into the PR body. The merge doors and run end reuse a check only for the same branch, resolved
  base and head commits, and selected rules. A run with a routed voice also requires a routed check. `--ci` skips machine
  rules and never replaces a local branch check or clears its holds, even with `--project` and no `--diff`.
- An admin merge or a direct push cannot be stopped from here. The daily report lists every first-parent landing on main since
  the last report that has no stored check, with its findings ("Landed unchecked"); its digest line carries
  `LANDED UNCHECKED n`.
- What the gate could not see: over the last 7 days of runs, each by its last stored check (door and `norn slop check` checks
  have no voice by design), the daily report and its digest line say `second voice: could not run k of n (<count> <kind>, ...)` - every reason, most
  first, a kind being the why up to its first ":" or "(" with its numbers out (`277 skipped by the risk rank, 128 daily cap
  reached`) - and
  `Rust unchecked: k of n run ends touched *.rs with no clippy log` (LR/no-evidence), each only when its k > 0.
