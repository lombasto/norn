# Task merge-credit MC1: a lane whose work reaches main by any route counts as merged

The owner (12-12) saw Sappers' RM-100 marked "STUCK: 10 runs without a merge" while most of its stages were on
main: the controller landed them by hand (merging each stage's tip after the project's full gate), and Codex runs
under the old sandbox ended "no-result" (no `norn done`). Norn credits a merge only through its merge step.
Fix at the root: a stage's run counts as landed when its tip commit (or the lane branch at the run's end) is an
ancestor of the project's main, whatever merged it; the roadmap's stuck counter, the digest's "Finished, not on main"
and the run's state read that. A "no-result" run whose tip reached main shows as landed, not stuck. Tests on a
fixture repo: a hand merge of a lane tip; a no-result run whose tip landed; one whose tip did not.

Scope: engine/lib/ engine/bin/cmd/ tests/ docs/

Ready.
Tests: `norn tests run --changed`
Done: landed-by-ancestry in the roadmap, digest and runs, tests green, docs, PR opened.
