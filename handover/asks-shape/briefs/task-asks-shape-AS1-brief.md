# Task asks-shape AS1: an ask with no options never reaches the owner as a bare text box

The owner (12-12) on Sappers' Q-267, Q-268, Q-269: "how come these just want me to type an answer rather than have
a/b/c/d choices with recommendations? Happened yesterday too: a Norn bug?" Cause: engine/lib/runasks.mjs posts every
item of a notes section "Open for the owner or the controller" (laneout.mjs ownerAsks) as an owner question; when the
worker wrote a plain follow-up list (no alternatives), `options` is [] and the Inbox shows a free-text box. Those three
were a follow-up list, a reminder and an FYI, open 12 h; no check-in ruled them.
Fix at the root: a harvested ask with no options is not an owner question yet. Post it addressed to the project's
controller and check-ins to shape (write 2-4 options with a recommendation and the cost and why of each, per the
rules for questions) or to rule it themselves (rule 9), and only a shaped question reaches the owner's Inbox; the
digest lists unshaped asks under the check-in's work. owner_only asks without options likewise go to the controller to
shape first. Tests: runasks on a notes section of plain bullets posts no owner question with empty options; a shaped
question appears in the Inbox with its options and recommendation; the digest row. Docs where questions are described.

Scope: engine/lib/runasks.mjs engine/lib/laneout.mjs engine/lib/qsource.mjs engine/lib/digest.mjs engine/dash/ tests/runasks.test.mjs docs/

Ready.
Tests: `norn tests run tests/runasks.test.mjs`
Done: shaped-only owner questions, tests green, docs updated, PR opened.
