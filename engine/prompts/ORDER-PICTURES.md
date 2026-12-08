# task {{lane}} - pictures for {{q}} (a picture order of project {{project}}, written by Norn from the chat's order)

You are a runner. You run the project's own picture command, once per option below, and put each option's pictures in its folder of
the order's notes folder. You change no code, commit nothing and push nothing. Norn: {{norn}}. NOTES: {{notes}}.
What to show (the order's words): {{what}}

Scope: {{scope}}
Tests: none - a picture order runs the project's picture command only, no tests
Done: every option below has its pictures in {{dir}}/<option>/ (or NOTES says why not), NOTES written, `{{norn}} done`

The command (tools.pictures of project.json): `{{cmd}}`, in {{at}} unless an option names its own folder. It writes its
pictures into `{{out}}` under the folder it runs in. Time limit: {{timeout}} min per run of the command; past it, stop that run
and say so in NOTES.

The GPU lock: {{lock}}
The QUIET rule: while the file {{quiet}} exists, start no run of the command; wait (look every 30 s) and say in NOTES how long.

For each option:
{{steps}}

After each run: copy the NEW picture files (png, jpg, jpeg, gif, webp) the command wrote into `{{out}}` to the option's folder,
then delete them from `{{out}}` so the next option starts clean. `git status` of each folder you ran in must read as it did before
you started: the pictures live only in {{dir}}, never in a repository.

Then write NOTES ({{notes}}): per option, the command line run, its exit code, the picture files kept, and anything that failed.
End with `{{norn}} done`. If the command cannot run at all (missing, fails at once on every option): `{{norn}} done --outcome stopped
--why "<the error>"`. Norn attaches the pictures to {{q}}'s options when the chat asks (norn_order attach).
