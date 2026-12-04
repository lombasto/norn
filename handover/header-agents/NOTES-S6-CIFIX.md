# NOTES S6-CIFIX: PR #396 red on tests/dash-nav.test.mjs:93

## Cause
The design moved the merge slot on purpose; the test was left behind. Lane commit f2972875 ("the status strip keeps n running and
no longer repeats cap · reserve · merge (header-agents S6, SPEC F7)") removed the merge text from `fields()` in engine/dash/shell.mjs,
following SPEC-header-agents.md l.22 (F7) and l.122 ("The status strip's Verdandi field drops `cap · reserve · merge` (F7): the header
says it"). The SPEC's section 10 (form D) puts merge in the Workers box: Totals `merge n/cap` (l.213) and the combobox row `merge n` (l.214).
f2972875 updated dash-shell-1123 and dash-strip but not the merge-slot assert in dash-nav.test.mjs (added by 1085100a from main).

## Fix
tests/dash-nav.test.mjs only (no code change): the strip with a merge pool shows `2 running` and no `merge`; the Workers box
(`workersBox` from widgets.mjs) shows `Total 2/8 merge 1/1` and the project row `p 2 merge 1` - the merge slot counted apart from the
lane workers, where it now shows. No shim, no KNOWN-REDS entry, no retry/timeout. Commit: see `git log` "test(dash): the merge slot is asserted in the Workers box".

## Checklist
1. done - reproduced: `norn tests run tests/dash-nav.test.mjs` red at :93, strip text `2 runningusage 40.0 % ...`, no merge.
2. done - cause: the design moved it on purpose (SPEC F7, l.122; commit f2972875); the test now asserts it in the Workers box.
3. done - dash-nav 10/10 pass (ran); dash-strip, dash-shell-1123, workers-box, workers-why pass (reused passes on the same content).
   No code file changed, so no other covering tests. Committed on norn/a/header-agents; nothing pushed to main.

## Not verified
CI on PR #396 (the branch is not pushed by this run).
