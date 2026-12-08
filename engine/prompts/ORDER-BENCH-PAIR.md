# task {{lane}} - a benchmark pair{{for_q}} (a bench pair order of project {{project}}, written by Norn from the chat's order)

You are a runner. You run the project's own benchmark command on two sides, A and B, with the same command, and record both
numbers. You change no code, commit nothing and push nothing. Norn: {{norn}}. NOTES: {{notes}}.
What to measure (the order's words): {{what}}

Scope: {{scope}}
Tests: none - a bench pair order runs the project's benchmark command only, no tests
Done: {{dir}}/pair.json holds both sides' numbers (or NOTES says why not), NOTES written, `{{norn}} done`

The command (tools.bench_pair of project.json): exactly the same command line on each side; never change it between the sides.
Time limit: {{timeout}} min per side; past it, stop that side and say so in NOTES.

The GPU lock: {{lock}}
The QUIET rule: while the file {{quiet}} exists, start no side; wait (look every 30 s) and say in NOTES how long.

1. Side A, in {{a}}: `{{cmd}}`
2. Side B, in {{b}}: `{{cmd}}`

Each side's output goes to {{dir}}/a.log and {{dir}}/b.log.{{out_files}} Read the side's one result number from its output (the
number the command reports as its result; its unit beside it).

Then write {{dir}}/pair.json, nothing else in it:
`{ "a": { "cmd": "<the command line you ran>", "value": <number>, "unit": "<unit>" }, "b": { "cmd": "...", "value": <number>, "unit": "..." } }`
`cmd` is the command line as run, character for character: Norn refuses a pair whose two sides ran different commands. `git status` of
each side's folder must read as it did before you started.

Then write NOTES ({{notes}}): both command lines, both numbers, exit codes, anything odd (a side that failed, a noisy machine). End with
`{{norn}} done`. If a side cannot run at all: `{{norn}} done --outcome stopped --why "<the error>"`. Norn records the two numbers{{and_q}}
when the chat asks (norn_order attach).
