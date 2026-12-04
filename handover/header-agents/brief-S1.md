> HOLD (controller, 2026-11-30, DEC-a-757): DROPPED (DEC-a-758). The separate project picker goes: it becomes the Workers combobox of the new S5 (DIR-a-94).

# Norn / lane `header-agents` / S1: the project picker shows the project's name only, as wide as the picked name

Directive DIR-a-88, roadmap item RM-a-77. Agent: implementer. From the plan of RUN-a-2316
(`~/dev/sdd-codex-reviews/header-agents/PLAN-header-agents.md`; the why is in `SPEC-header-agents.md` section 8).
This stage does not wait for the owner's pick of the line's form.

## The owner's words

"we could gain a lot of real estate by making the project selection combobox shorter and just list the project name - right now
it's autofitting the longest item in the combobox which is 'norn - Norn - the meta controller (sdd-codex engine, dash, rules)'. just
report the official project name here, maybe status text or tooltips could give more detailed information."

## What is there today (read these lines, not the files whole)

- `engine/dash/index.html` l.24 `<select aria-label="Project" id="project">`; l.803-812 `loadProjects`: l.808 writes each option as
  `name - title`, then `All projects` (more than one project) and `+ Add a project`; l.880-883 the change handler.
- `engine/dash/css/base.css` l.26-27: `header #project{min-width:14em}` and its comment; l.347 and l.422 the phone rules
  (`header select{min-width:0;max-width:100%}`, `header #project{flex:1 1 9ch;min-width:9ch;width:auto}`).
- `engine/dash/server.mjs` l.2070 `/api/projects`: `{ name, title, needs }` per project. The project object has `root` (used at l.476).
- Before pictures: `~/dev/sdd-codex-reviews/header-agents/shots/live-norn-1440-light.png`, `live-norn-1440-dark.png`
  (the picker is 245 px wide and the agent line beside it wraps onto two lines), `live-norn-phone-light.png`.

## What to build

1. Each project option's text is the name only: `norn`, `kestrel`, `sappers`. `All projects` and `+ Add a project` stay as they are.
2. Title and folder move into tooltips: each project `<option>` gets `title="<title> · <folder>"`, and the select's own `title` is
   `<name> - <title> · <folder>` for the picked project (`All projects`: "every project on this computer"), set on load and on change.
   `/api/projects` gains `root`. The `aria-label` stays "Project".
3. The control is as wide as the **picked** name, not the longest option. A native select sizes to its longest option
   (`+ Add a project`), so set the width from the picked label on load and on change. Set a CSS variable on the select and let the
   stylesheet use it (`header #project{width:var(--pw)}`), so the phone rule at l.422 still wins without `!important`. Do not use
   `field-sizing` alone: Firefox and Safari do not have it.
4. Delete `header #project{min-width:14em}` and its comment (l.26-27).
5. Put the option and tooltip HTML in a pure exported function (`engine/dash/shell.mjs`, next to the other header renderers) so a
   test can prove it without a browser; `loadProjects` calls it.
6. Change every reader of the old `name - title` text (Grep `#project` and `- ${esc(p.title)}` in `engine/dash` and `tests`).

## Limits

- No change to which project is picked, to `localStorage meta-project`, or to the URL.
- The agent line (`#pool`, `poolLine`) is not touched in this stage: with the picker short it gets its row back by itself.
- Do not restart or change the live dashboard on port 8737. Pictures come from a dashboard started on a fixture
  (`tests/helpers/dash-fixture.mjs`) or from your worktree on another port.

## Look check

`norn shot` at `--size 1440x260` and `--phone`, light and dark (`--theme`), with a project whose title is long, saved as
`~/dev/sdd-codex-reviews/header-agents/shots/after-S1-1440-light.png`, `after-S1-1440-dark.png`, `after-S1-phone-light.png`,
`after-S1-phone-dark.png`. Look at them beside the before pictures and say in your notes what you see: the picker is as wide as
the name, the agent line is on one row at 1440 px, nothing scrolls sideways at 390 px.

Work in your worktree `~/dev/sdd-codex-header-agents` on branch `norn/a/header-agents`.

Scope: engine/dash/index.html engine/dash/shell.mjs engine/dash/server.mjs engine/dash/css/base.css engine/dash/README.md tests/dash-picker.test.mjs tests/project-new.test.mjs tests/adopt-dash.test.mjs tests/dash-shell-1123.test.mjs ~/dev/sdd-codex-reviews/header-agents/**
Done: the picker lists project names only and is as wide as the picked name; title and folder are in the option and select tooltips; `/api/projects` carries `root`; the `min-width:14em` rule is gone; a test proves the option text, the tooltips and the width variable; after pictures saved and described in the notes
Tests: tests/dash-picker.test.mjs tests/project-new.test.mjs tests/dash-shell-1123.test.mjs
