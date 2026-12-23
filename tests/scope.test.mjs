// META-DOD 2 (owner DIR-68): what a claude run may touch, enforced while it runs - deny rules + one PreToolUse hook
// (norn scope check). Temp dirs only; the hook is driven with Claude Code's documented PreToolUse payload (code.claude.com/docs hooks).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp } from './helpers/tmp.mjs';
import { HOOK_RULES, checkTool, killCheck, scopeCheck, scopeOf, scopeFile, writeScopeFile, scopeSettings, scopeHookOf, testsHook, refusals, refusalFeed, refusalsFile, withRefusals, launchScope } from '../engine/lib/scope.mjs';
import { parseReady } from '../engine/lib/ready.mjs';
import { scopeOfLaunch, mailHookOf } from '../engine/lib/runs.mjs';
import { SETTINGS, sectionOf, withDefaults } from '../engine/lib/policy.mjs';
import { adapterFor } from '../engine/lib/harness/index.mjs';
import { guardRows } from '../engine/lib/guardview.mjs';
import { binOf } from '../engine/lib/rustbin.mjs';
import { fwd } from '../engine/lib/config.mjs';
import { cacheDirOf, logFile } from '../engine/lib/testcache.mjs';
import { machineTemp, runTemp } from '../engine/lib/scratch.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

function world() {
  const root = mkTmp('meta-scope-'), wt = path.join(root, 'wt'), other = path.join(root, 'other'), notes = path.join(root, 'reviews', 'lane', 'NOTES.md');
  const extra = path.join(root, 'extra'), state = path.join(root, 'state');
  for (const d of [wt, other, extra, path.dirname(notes), state]) fs.mkdirSync(d, { recursive: true });
  const brief = path.join(root, 'brief.md');
  fs.writeFileSync(brief, '# t\nScope: engine/lib/**, tests/**, docs\nTests: tests/a.test.mjs\nDone: ## DONE\n');
  return { root, wt, other, notes, extra, state, brief, spec: { run: 'RUN-1', lane: 'demo', kind: 'run', worktree: wt, addDirs: [extra], notes, brief, state } };
}
const ctx = (w, more = {}) => scopeOf({ ...w.spec, ...more });
const bash = (command, cwd) => ({ tool_name: 'Bash', tool_input: { command }, cwd });
// a refusal is { rule, why } (H4a): its words match, its rule is a HOOK_RULES id
const refusedBy = (r, re, cmd = '') => { assert.ok(r, `refused ${cmd}`); assert.match(r.why, re, `${cmd} -> ${r.why}`); assert.ok(HOOK_RULES[r.rule], `a known rule id: ${r.rule}`); };
// shell calls of a run whose TEMP is its lane's own folder. A row of a table: what the refusal says (null = the call passes), then the commands
const shellWorld = () => {
  const w = world(), c = ctx(w), T = runTemp(w.spec), env = { TEMP: T, TMPDIR: T, HOME: w.root }, ask = tool => command => checkTool({ tool_name: tool, tool_input: { command }, cwd: w.wt }, c, env);
  for (const d of [T, path.join(w.wt, 'sub')]) fs.mkdirSync(d, { recursive: true });
  return { ...w, T, run: ask('Bash'), ps: ask('PowerShell') };
};
const table = (ask, rows) => {   // every row that is other than wanted, not the first alone
  const bad = rows.flatMap(([re, ...cmds]) => cmds.flatMap(cmd => { const r = ask(cmd); return (re ? r?.rule && re.test(r.why) : r === null) ? [] : [`${cmd} -> ${r?.why ?? 'passes'} | wanted: ${re ?? 'passes'}`]; }));
  assert.equal(bad.join('\n'), '');
};
const UNKNOWN = /cannot tell where that is \((what \$\w+ holds|an unknown variable or directory)\): write the path out, with no variable in it but \$TEMP, as in "\$TEMP\/name"$/, PS_UNKNOWN = /cannot tell where that is .*as in "\$env:TEMP\\name"$/, OUTSIDE = /outside .*\$TEMP is your lane's own folder$/, PS_OUTSIDE = /outside .*\$env:TEMP is your lane's own folder$/,
  BEFORE = /cannot tell where that is \(what stands before it may have changed any variable, \$(env:)?TEMP too\): delete in a call of its own, as in "[^"]+name", or write the whole path here with no variable in it$/,
  MOVED = /: the folder it counts from is not certain, for a cd before it can fail or run again in a loop: write the path out, as in "(\$TEMP\/name", or put && between each cd and it|\$env:TEMP\\name")$/,
  PIPE = /: Norn cannot tell what the pipe gives it: write `find <folder> -name x -exec rm -rf \{\} \+`$/, PS_PIPE = /: Norn cannot tell what the pipe gives it: write `Get-ChildItem <folder> -Filter x \| Remove-Item -Recurse`$/;

test('file tools: inside the worktree (in Scope), its addDirs and the NOTES folder pass; outside or outside Scope is refused with a plain reason', () => {
  const w = world(), c = ctx(w);
  const edit = (p, tool = 'Edit') => checkTool({ tool_name: tool, tool_input: { file_path: p }, cwd: w.wt }, c);
  assert.equal(edit(path.join(w.wt, 'engine', 'lib', 'x.mjs')), null);
  assert.equal(edit(path.join(w.wt, 'docs', 'a.md'), 'Write'), null);
  assert.equal(edit(path.join(w.extra, 'y.txt'), 'Write'), null);
  assert.equal(edit(w.notes, 'Write'), null);
  assert.equal(edit(path.join(path.dirname(w.notes), 'shot-dark.png'), 'Write'), null);
  refusedBy(edit(path.join(w.root, 'c', 'stray.txt'), 'Write'), /outside .*worktree/i);
  refusedBy(edit(path.join(w.wt, 'README.md')), /Scope/);
  refusedBy(checkTool({ tool_name: 'NotebookEdit', tool_input: { notebook_path: path.join(w.other, 'n.ipynb') }, cwd: w.wt }, c), /outside/);
  // no Scope line in the brief: the whole worktree
  fs.writeFileSync(w.brief, '# no ready lines\n');
  assert.equal(checkTool({ tool_name: 'Edit', tool_input: { file_path: path.join(w.wt, 'README.md') }, cwd: w.wt }, ctx(w)), null);
  // a relative path resolves against the call's cwd
  assert.equal(checkTool({ tool_name: 'Write', tool_input: { file_path: 'tests/b.test.mjs' }, cwd: w.wt }, ctx(w)), null);
});

// RM-a-117 (DEC-b-562): a note appended to the brief widens the Scope with `Scope+:`; the Rust hook reads the Scope Node writes to
// <state>/runs/<run>.scope.json, so the entry must reach that file too
test('the hook lets a file named only on a `Scope+:` line through', () => {
  const w = world();
  fs.appendFileSync(w.brief, '\n## Controller note\nScope+: README.md\n');
  assert.equal(checkTool({ tool_name: 'Edit', tool_input: { file_path: path.join(w.wt, 'README.md') }, cwd: w.wt }, ctx(w)), null);
  refusedBy(checkTool({ tool_name: 'Edit', tool_input: { file_path: path.join(w.wt, 'OTHER.md') }, cwd: w.wt }, ctx(w)), /Scope/);
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  writeScopeFile(w.state, 'RUN-1', w.spec);
  const scope = JSON.parse(fs.readFileSync(scopeFile(w.state, 'RUN-1'), 'utf8')).scope;
  assert.ok(scope.includes(process.platform === 'win32' ? 'readme.md' : 'README.md'), JSON.stringify(scope));
});

// RM-a-117 S2: the hook and the Done check read one Scope rule (scopeRule). A brief inside the run's own writable folders cannot widen
// the Scope the hook lets through either; its base is the queued copy (dod.ready.scope), or for a spec without a dod part the Scope at launch
const QUEUED = '# t\nScope: engine/lib/**, tests/**, docs\nTests: tests/a.test.mjs\nDone: ## DONE\n';
const queuedSpec = (w, brief) => { fs.writeFileSync(brief, QUEUED); return { ...w.spec, brief, dod: { ready: parseReady(QUEUED) } }; };
const editIn = (w, spec, rel) => checkTool({ tool_name: 'Edit', tool_input: { file_path: path.join(w.wt, rel) }, cwd: w.wt }, scopeOf(spec));
test('a brief in the worktree gains an entry after the queue: the hook still refuses the file, and the refusal says the added entry does not count', () => {
  const w = world(), spec = queuedSpec(w, path.join(w.wt, 'brief.md'));
  fs.appendFileSync(spec.brief, 'Scope+: README.md\n');
  const r = editIn(w, spec, 'README.md');
  refusedBy(r, /README\.md is outside the brief's Scope/);
  assert.match(r.why, /added since .*\(README\.md\) does not count/); assert.match(r.why, /inside the run's own writable folders/);
  assert.equal(editIn(w, spec, 'engine/lib/x.mjs'), null);
});
test('a brief in the NOTES folder gains an entry after the queue: the hook still refuses the file, and says why', () => {
  const w = world(), spec = queuedSpec(w, path.join(path.dirname(w.notes), 'brief.md'));
  fs.appendFileSync(spec.brief, 'Scope+: README.md\n');
  const r = editIn(w, spec, 'README.md');
  refusedBy(r, /README\.md is outside the brief's Scope/); assert.match(r.why, /\(README\.md\) does not count/);
});
test('a brief outside the run\'s folders gains a `Scope+:` entry after the queue: the hook lets the file through', () => {
  const w = world(), spec = queuedSpec(w, w.brief);
  fs.appendFileSync(spec.brief, 'Scope+: README.md\n');
  assert.equal(editIn(w, spec, 'README.md'), null);
  refusedBy(editIn(w, spec, 'OTHER.md'), /Scope/);
  assert.doesNotMatch(editIn(w, spec, 'OTHER.md').why, /does not count/);
});
test('a brief that lost its `Scope:` line: every call refused (the guard fails closed), never the whole worktree', () => {
  const w = world(), spec = queuedSpec(w, w.brief);
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'runs', 'RUN-1.spec.json'), JSON.stringify(spec));
  fs.writeFileSync(spec.brief, '# t\nTests: tests/a.test.mjs\nDone: ## DONE\n');
  const r = scopeCheck({ state: w.state, run: 'RUN-1', payload: { tool_name: 'Edit', tool_input: { file_path: path.join(w.wt, 'engine', 'lib', 'x.mjs') }, cwd: w.wt } });
  assert.match(r.deny ?? '', /cannot read this run's brief/); assert.match(r.deny, /no Scope: line/);
  assert.equal(refusals(w.state).at(-1).rule, 'H-unreadable');
});
test('a spec without a dod part: the base is the Scope at launch (launchScope, kept as written), so an in-worktree brief cannot widen it', () => {
  const w = world(), brief = path.join(w.wt, 'brief.md');
  fs.writeFileSync(brief, '# t\nScope: Engine/lib/**, docs\nDone: ## DONE\n');
  const spec = { ...w.spec, brief, launch_scope: launchScope({ ...w.spec, brief }) };
  assert.deepEqual(spec.launch_scope, ['Engine/lib/**', 'docs']);
  assert.equal(launchScope({ ...spec, launch_scope: ['x'] })[0], 'x', 'a resume keeps the first launch\'s base');
  assert.equal(launchScope({ ...w.spec, brief, dod: { ready: parseReady(QUEUED) } }), undefined, 'a dod part is the base: no second copy');
  fs.appendFileSync(brief, 'Scope+: README.md\n');
  refusedBy(editIn(w, spec, 'README.md'), /\(README\.md\) does not count/);
  assert.equal(editIn(w, spec, 'docs/a.md'), null);
});

// solve-shack RUN-124: Scope listed solve-shack/README.md and an Edit of it was refused (the hook folded one side's case only)
test('file tools: Scope matches a path in any case on Windows (case-insensitive there), exactly elsewhere; a file outside Scope is still refused', () => {
  const w = world();
  fs.writeFileSync(w.brief, '# t\nScope: solve-shack/README.md, Engine/**\n');
  const c = ctx(w), edit = p => checkTool({ tool_name: 'Edit', tool_input: { file_path: path.join(w.wt, ...p.split('/')) }, cwd: w.wt }, c);
  assert.equal(edit('solve-shack/README.md'), null);
  assert.equal(edit('Engine/lib/x.mjs'), null);
  if (process.platform === 'win32') { assert.equal(edit('solve-shack/readme.md'), null); assert.equal(edit('engine/lib/x.mjs'), null); }
  else refusedBy(edit('solve-shack/readme.md'), /Scope/);   // POSIX: another file
  refusedBy(edit('solve-shack/OTHER.md'), /solve-shack\/OTHER\.md is outside the brief's Scope/);
});

test('git: force push in any spelling, push to main / master and remote branch deletes are refused; a feature push passes', () => {
  const w = world(), c = ctx(w);
  for (const cmd of ['git push --force', 'git push -f origin feat/x', 'git push origin feat/x --force-with-lease', 'git -C . push -f', 'git push origin +feat/x',
    'git -c push.default=current push --force', 'sh -c "git push --force"', 'cd sub && git push --mirror', 'FOO=1 git push -uf origin feat/x', 'if true; then git push --force; fi', 'cat > a.md <<\'EOF\'\nit\'s\nEOF\ngit push --force'])
    refusedBy(checkTool(bash(cmd, w.wt), c), /force|mirror/i);
  for (const cmd of ['git push origin main', '(git push -q origin main)', 'git push origin HEAD:main', 'git push origin feat/x:refs/heads/master', 'git push --all origin'])
    refusedBy(checkTool(bash(cmd, w.wt), c), /main|master|every branch/);
  for (const cmd of ['git push origin --delete feat/old', 'git push origin :feat/old']) refusedBy(checkTool(bash(cmd, w.wt), c), /delet/);
  assert.equal(checkTool(bash('git push -u origin feat/x', w.wt), c), null);
  assert.equal(checkTool(bash('git status && git push origin feat/x 2>&1 | tail -3', w.wt), c), null);
  // a MERGE stage run opens a PR (norn merge-land) and never pushes main; a check-in works in the main checkout and may push it, never by force
  refusedBy(checkTool(bash('git push origin main', w.wt), ctx(w, { stage: 'MERGE' })), /main/);
  const k = ctx(w, { kind: 'checkin' });
  assert.equal(checkTool(bash('git push origin main', w.wt), k), null);
  refusedBy(checkTool(bash('git push --force origin main', w.wt), k), /force/);
});

test('a push that names no branch, HEAD, @ or one nobody can tell is a push of the branch the checkout is on', () => {
  const w = world(), pushes = ['git push', 'git push origin HEAD', 'git push -u origin @', 'git push origin $B'];
  git(w.wt, 'init', '-q', '-b', 'main');
  table(cmd => checkTool(bash(cmd, w.wt), ctx(w)), [[/this checkout is on main, and a push from it pushes main, the merge's job: push your feat\/\* branch/, ...pushes],
    [/a push to main is the merge's job/, 'BASE=main && git push origin "HEAD:${BASE}"', 'B=main; git push origin $B'], [null, 'B=feat/x; git push origin "HEAD:$B"', 'git push origin HEAD:feat/x']]);
  git(w.wt, 'checkout', '-q', '-b', 'feat/x');
  table(cmd => checkTool(bash(cmd, w.wt), ctx(w)), [[null, ...pushes]]);
});

test('reset --hard / clean -fdx / branch and worktree deletes pass in the own worktree only; rm -rf outside the worktree is refused', () => {
  const w = world(), c = ctx(w);
  assert.equal(checkTool(bash('git reset --hard HEAD~1', w.wt), c), null);
  assert.equal(checkTool(bash('git clean -fdx', w.wt), c), null);
  assert.equal(checkTool(bash('git branch -D tmp/x', w.wt), c), null);
  refusedBy(checkTool(bash(`git -C "${w.other}" reset --hard`, w.wt), c), /reset --hard/);
  refusedBy(checkTool(bash(`cd "${w.other}" && git clean -fdx`, w.wt), c), /clean/);
  refusedBy(checkTool(bash('git reset --hard', w.other), c), /outside/);
  refusedBy(checkTool(bash(`git -C "${w.other}" branch -D feat/y`, w.wt), c), /branch/);
  refusedBy(checkTool(bash('git branch -d main', w.wt), c), /main/);
  table(cmd => checkTool(bash(cmd, w.wt), c), [[null, 'B=tmp/a; git branch -D "$B"', 'for b in tmp/a tmp/b; do git branch -D "$b"; done'], [/deleting main is the owner's call/, 'B=main; git branch -D "$B"', 'for b in tmp/a main; do git branch -D "$b"; done'],
    [/Norn cannot tell which branches that is, and all lanes share them: write the names of your own temporary branches out/, 'git branch -D "$1"', 'git branch --merged main | xargs -r git branch -d', 'for b in $(git branch --list "feat/*"); do git branch -D $b; done']]);
  refusedBy(checkTool(bash(`git worktree remove --force "${w.other}"`, w.wt), c), /worktree/);
  assert.equal(checkTool(bash(`git worktree remove "${w.wt}"`, w.wt), c), null);
  const T = runTemp(w.spec), tree = (cmd, cwd = w.wt) => checkTool(bash(cmd, cwd), c, { TEMP: T, TMPDIR: T });
  for (const cmd of ['git worktree remove --force "$TEMP/base"', 'git -C . worktree remove "$TEMP"/s1/base', 'T=$TEMP/base; git worktree add -q "$T" HEAD && git worktree remove --force "$T"', 'T=$(mktemp -d) && git worktree add -q "$T/a" HEAD && ls "$T/a"; git worktree remove --force "$T/a"', 'git worktree remove --force "$(cygpath -m "$TEMP")/base"']) assert.equal(tree(cmd), null, `${cmd}: a run made it, in its own folder`);
  for (const cmd of ['cd "$TEMP" && git worktree remove base', 'git worktree remove base', 'git worktree remove "$TEMP"', 'git worktree remove "$TEMP/../other-lane/base"', 'git worktree remove "$NORN_SCOPE_TEST_UNSET/base"', 'git worktree remove'])
    refusedBy(tree(cmd), /nor the whole path of one in its own folders, as "\$TEMP\/name" is/);   // `base` is any worktree whose path ends in /base
  refusedBy(checkTool(bash(`rm -rf "${w.other}"`, w.wt), c), /rm -r/);
  refusedBy(checkTool(bash('rm -rf ../other', w.wt), c), /outside/);
  refusedBy(checkTool(bash('rm -fr $NORN_SCOPE_TEST_UNSET/x', w.wt), c), /cannot tell|unknown/i);
  refusedBy(checkTool({ tool_name: 'PowerShell', tool_input: { command: `Remove-Item -Recurse -Force "${w.other}"` }, cwd: w.wt }, c), /outside/);
  assert.equal(checkTool(bash('rm -rf build dist/*', w.wt), c), null);
  assert.equal(checkTool(bash(`rm -rf "${path.join(w.extra, 'old')}"`, w.wt), c), null);
  assert.equal(checkTool(bash('rm -f ../other/one-file.txt', w.wt), c), null, 'a plain rm is not rm -r');
});

// 22 December 2026: 149 deletes refused on one PC, all but five of the runs' own scratch in the machine's temp folder, and 35.7 GB of it stayed. A run's TEMP is its lane's own folder
// (run-temp.test.mjs), and a path in a variable the command sets itself can be read
test('rm -rf in the lane\'s own temp folder passes, however the command names it; the machine\'s, the one above, another lane\'s and a value nobody can tell are refused', () => {
  const w = world(), c = ctx(w), T = runTemp(w.spec), env = { TEMP: T, TMPDIR: T, HOME: w.root }, run = cmd => checkTool(bash(cmd, w.wt), c, env), ps = command => checkTool({ tool_name: 'PowerShell', tool_input: { command }, cwd: w.wt }, c, env);
  assert.equal(checkTool({ tool_name: 'Write', tool_input: { file_path: path.join(T, 'a.txt') }, cwd: w.wt }, c, env), null, 'a file in it');
  for (const cmd of ['rm -rf "$TEMP/x"', 'rm -rf $TMPDIR/x/*', 'rm -rf "${TEMP:?}/x" "${TMPDIR:?no temp folder}/y"', `rm -rf "${fwd(T)}/x"`, 'cd "$TEMP" && rm -rf x', 'bash -c \'rm -rf "$TEMP/x"\'',
    'S="$TEMP/shots"; rm -rf "$S"; mkdir -p "$S"', 'export S=$TEMP/a && rm -rf $S/old', 'A=$TEMP/a\nB=$A/b\nrm -rf "$B"', 'S=$(cygpath -u "$TEMP/x"); rm -rf "$S"', 'D=$(mktemp -d); cd "$D" && ls; rm -rf "$D"', 'D=$(mktemp -d "$TEMP/run.XXXX") && rm -rf "$D"',
    'S=$TEMP/x; if [ "$S" = "$TEMP/x" ]; then rm -rf "$S"; fi']) assert.equal(run(cmd), null, cmd);
  assert.equal(ps('Remove-Item -Recurse -Force "$env:TEMP/x"'), null);
  if (process.platform === 'win32') { const long = fs.realpathSync.native(w.root), t = path.join(long, path.relative(w.root, T)); for (const p of [t, `/${t[0].toLowerCase()}${fwd(t).slice(2)}`]) assert.equal(run(`rm -rf '${p}/x'`), null, p); }   // the long form, whatever form TEMP has
  for (const cmd of ['rm -rf /tmp/x', `rm -rf "${fwd(machineTemp())}/x"`, 'rm -rf "$TEMP/.."', 'rm -rf "$TEMP/../other-lane/x"', 'cd "$TEMP/.." && rm -rf x', 'S=$TEMP; rm -rf "$S/../x"', 'TEMP=/x; rm -rf "$TEMP/y"', 'D=$(mktemp -d /tmp/x.XXXX); rm -rf "$D"',
    'if [ -d /x ]; then rm -rf /x; fi', 'while true; do rm -rf /x; done', '! rm -rf /x', '{ rm -rf /x; }']) refusedBy(run(cmd), /outside .*\$TEMP is your lane's own folder/);
  for (const cmd of ['S=$TEMP/a; S=/x; rm -rf "$S"', 'S=$TEMP/a; S+=/../..; rm -rf "$S"', 'read d < list; rm -rf "$d"', 'read -r TEMP; rm -rf "$TEMP/x"', 'd=$(ls | head -1); rm -rf "$d"',
    'S=$TEMP/a; bash -c \'rm -rf "$S"\'', 'S=$TEMP/a rm -rf "$S"', 'S=$TEMP/a; unset S; rm -rf "$S/x"', 'rm -rf "$NORN_SCOPE_TEST_UNSET/x"', 'rm -rf "${S:-/x}"']) refusedBy(run(cmd), /cannot tell where that is .*as in "\$TEMP\/name"/);
});

test('all of the lane\'s temp folder is no target, however it is written: another run of the lane may work in it, so a run deletes there by name', () => {
  const { T, run, ps } = shellWorld(), whole = T => new RegExp(`is all of your lane's temp folder, and another run of the lane may work in it: delete there by name, as in "\\$${T}[\\\\/]name"$`);
  table(run, [[whole('TEMP'), 'rm -rf "$TEMP"', 'rm -rf "$TEMP/"', 'rm -rf "$TEMP"/*', 'rm -rf "$TEMP"/x/..', 'cd "$TEMP" && rm -rf ./*', 'cd "$TEMP"; rm -rf *', 'X=; rm -rf "$TEMP/$X"', `rm -rf "${fwd(T)}"`],
    [null, 'rm -rf "$TEMP"/x*', 'cd "$TEMP" && rm -rf a b']]);
  table(ps, [[whole('env:TEMP'), 'Remove-Item -Recurse -Force $env:TEMP', 'Remove-Item -Recurse "$env:TEMP/*"']]);
});

// PowerShell has no $TEMP: "$TEMP/x" is /x there, at the root of the drive
test('PowerShell: only $env:NAME is the environment; a bare name, one the text sets, an expression and a drive that is no folder are refused, and the refusal names $env:TEMP', () => {
  const { run, ps } = shellWorld();
  table(ps, [[PS_UNKNOWN, 'Remove-Item -Recurse -Force "$TEMP/x"', 'Remove-Item -Recurse -Force "$TEMP/*"', 'rm -r -fo $TMPDIR/x', '$env:TEMP = \'/x\'; Remove-Item -Recurse "$env:TEMP/y"',
    'Set-Item Env:TEMP /x; Remove-Item -Recurse "$env:TEMP/y"', '[Environment]::SetEnvironmentVariable(\'TEMP\', \'/x\'); Remove-Item -Recurse "$env:TEMP/y"', 'Remove-Item -Recurse (Split-Path $env:TEMP -Parent)', 'Remove-Item -Recurse "$(Split-Path $env:TEMP)/x"',
    'Remove-Item -Recurse HKCU:\\Software\\x', 'Remove-Item -Recurse FileSystem::/x', '$env:TEMP, $e = \'/x\', 1; Remove-Item -Recurse "$env:TEMP/y"'],
    [BEFORE, '. ./env.ps1; Remove-Item -Recurse "$env:TEMP/x"', './env.ps1; Remove-Item -Recurse "$env:TEMP/x"', '& ./env.ps1 -Quiet; Remove-Item -Recurse "$env:TEMP/x"', 'Get-Content .env | ForEach-Object { $k, $v = $_ -split \'=\'; Set-Item "env:$k" $v }; Remove-Item -Recurse "$env:TEMP/x"', '[Environment]::SetEnvironmentVariable($k, $v); Remove-Item -Recurse "$env:TEMP/x"'],
    [null, 'Remove-Item -Recurse "${env:TEMP}/x"', 'Remove-Item -Recurse -Force "$env:TEMP/a","$env:TEMP/b" -Confirm:$false', 'cd $env:TEMP; Remove-Item -Recurse x', 'Remove-Item -Recurse (Join-Path $env:TEMP \'x\')', 'Remove-Item Env:PYTHONPATH; Remove-Item -Recurse "$env:TEMP/x"',
      ...(process.platform === 'win32' ? ['Remove-Item -Recurse "$env:temp/x"'] : [])]]);
  table(run, [[PS_UNKNOWN, 'powershell -Command \'Remove-Item -Recurse "$TEMP/x"\''], [null, 'powershell -NoProfile -Command \'Remove-Item -Recurse "$env:TEMP/x"\'', 'powershell -c "Remove-Item -Recurse \'$TEMP/x\'"']]);
});

test('PowerShell is read whole: its blocks, the variables the text sets, a list a,b and what a pipe gives to a delete; a job, a powershell of its own and a parameter do not see such a variable', () => {
  const T = '"$env:TEMP/a"', whole = /is all of your lane's temp folder, .*as in "\$env:TEMP\\name"$/, S = `$d = ${T}; `, rm = 'Remove-Item -Recurse';
  table(shellWorld().ps, [[PS_OUTSIDE, `rm -r ${T},"/x"`, `${rm}:$true /x`, `${rm} -Path:/x`, `if (Test-Path /x) { ${rm} /x }`, `if ($a) { 1 } ${rm} /x`, `try { 1 } finally { ${rm} /x }`, `switch ($a) { 1 { ${rm} /x } }`,
    `function f { param($a) ${rm} /x }; f`, `& { ${rm} /x }`, `$o = ${rm} /x`, `iex "${rm} /x"`, `$c = 'Remove-Item'; & $c -Recurse /x`, `$temp = '/x'; ${rm} $temp`, `Get-ChildItem ${T}, /x | Where-Object { $_.Name } | ${rm}`, `$a = @"\n"@; ${rm} /x; $b = @"\n"@`, `$a=@"\n$(${rm} /x)\n"@`, `${rm} '~/x'`, `$d = '~/x'; ${rm} $d`, 'Remove-Item \u2013Recurse \u201C/x\u201D',
    'ri -r /x', 'del /x -Recurse', 'erase -Recurse /x', 'rmdir /x -Recurse', 'rd -Recurse /x', 'rm -rf /x', `Get-ChildItem /x\n| ${rm}`, `Get-ChildItem /x | ${rm} -Path { $_.FullName }`, `foreach ($i in ${rm} /x) { 1 }`, `foreach ($i in (${rm} /x)) { 1 }`,
    `. ${rm} /x`, `throw (${rm} /x)`, `$x = @{ a = ${rm} /x }`, `$c = 'Remove-Item'; & $c -Recurse /x -Filter a=b`],
  [MOVED, `cd sub; foreach ($i in 1, 2, 3) { ${rm} x; cd .. }`, `function f { ${rm} x }; cd /x; f`, `function f { cd /x }; . f; ${rm} x`, `$f = { ${rm} x }; cd /x; & $f`, `function f { ${rm} x }; cd /x; f; cd $env:TEMP`,
    `do { ${rm} sub } while (cd ..)`, `while (${rm} sub) { cd .. }`, `$o = foreach ($i in 1..3) { ${rm} sub; cd .. }`, `trap { ${rm} x }; cd /y; nope`, `Start-Job { ${rm} x }; cd /y`],
  [PS_PIPE, `Get-ChildItem ${T} -Name | ${rm}`, `Get-Content list | ${rm}`], [BEFORE, `${S}iex $a; ${rm} $d`, `Measure-Command { . ./env.ps1 }; ${rm} ${T}`, `function f { ls }; . ./f.ps1; ${rm} ${T}`],
  [PS_UNKNOWN, `${S}$d = '/x'; ${rm} $d`, `${S}$d += '/../..'; ${rm} $d`, `if ($a) { ${S}}; ${rm} "$d/x"`, `$d = ${T}, '/x'; ${rm} $d`, `${S}${rm} $d.Parent`, `${S}function f($d) { ${rm} $d }; f /x`, `${S}$d, $e = '/x', 1; ${rm} $d`, `$d = ${T} | Split-Path; ${rm} $d`, `${S}sv d /x; ${rm} $d`, `${S}Get-Content x -OutVariable:d; ${rm} $d`,
    `$d = "$env:TEMP/"+'../x'; ${rm} $d`, `$d = pwd; ${rm} $d`, `$home = ${T}; ${rm} "$home/x"`, `$d = Join-Path $env:TEMP a b; ${rm} "$d/x"`, `$p = @{ Path = '/x'; Recurse = $true }; Remove-Item @p`, 'Set-Alias r Remove-Item; r -Recurse /x',
    `${S}Start-Job { ${rm} "$d/x" }`, `${S}powershell { ${rm} "$d/x" }`, `${S}powershell -Command '${rm} "$d/x"'`,
    `[array]$d = ${T}; ${rm} $d`, `${S}f ([ref]$d); ${rm} $d`, `${S}1 | ForEach-Object -Parallel { ${rm} "$d/x" }`, `${S}switch (1) { 1 { $d = '/x' } }; ${rm} $d`,
    `${rm} (Join-Path $env:TEMP a,../../x)`, `${rm} (Get-Item $env:TEMP /x)`, `${rm} (Join-Path $nope a)`, `${rm} (Join-Path $env:TEMP a).Parent`, `${rm}(Split-Path $env:TEMP)`],
  [whole, `Get-ChildItem $env:TEMP | ${rm}`], [/a force push/, 'if ($a) { git push --force }', '$o = git push --force 2>&1'],
  [null, `${S}if (Test-Path $d) { ${rm} $d }`, `foreach ($d in ${T}) { ${rm} $d }`, `function f { ${rm} $d }; ${S}f`, `function f { process { ${rm} $d } }; ${S}1 | f`, `$d = Join-Path $env:TEMP 'a'; ${rm} "$d/x"`, `[string]$D=${T}; ${rm} $d`, `${S}powershell -Command "${rm} '$d/x'"`, `Get-ChildItem $env:TEMP -Filter a* | Sort-Object Name | ${rm}`, 'rm -r dist,build', `$a=@'\nit's ${rm} /x\n'@; ${rm} ${T}`,
    `${S}do { ${rm} $d } while (Test-Path $d)`, `${S}$o = if (Test-Path $d) { ${rm} $d }`, `${S}if (Test-Path $d)\n{\n${rm} $d\n}`, `${S}Start-Job { 1 }; ${rm} $d`, `$d = "$env:TEMP/a b"; ${rm} $d`, `trap { ${rm} x }; ls`, `$f = { ${rm} x }; & $f`,
    `Invoke-Command -ScriptBlock { ${rm} sub }`, `while (Test-Path sub) { ${rm} sub; sleep 1 }`, `. { ls }; ${rm} ${T}`, `function f { ls }; . f; ${rm} ${T}`, `$m = '${rm} /x'; $m`, `$a = @'\n$(${rm} /x)\n'@`, 'Remove-Item -Force /x/y', 'rm -Force /x/y']]);
});

test('Git Bash: $tmpdir is not TMPDIR; a value that is a list is no path unless its quotes keep it one; cygpath is read only where it writes one path in another form', () => {
  table(shellWorld().run, [[UNKNOWN, 'rm -rf "$tmpdir"/*', 'rm -rf $temp/x',
    'S="$TEMP/a /x"; rm -rf $S', 'S=" /x"; rm -rf $S', 'S="\n$TEMP/a\n/x\n"\nrm -rf $S', 'S=(/x); rm -rf "$S"', 'S=($TEMP/a /x); rm -rf "${S[@]}"', 'IFS=:; S=$TEMP/a:/x; rm -rf $S',
    'rm -rf "$(cygpath -u -f list.txt)"', 'rm -rf "$(cygpath -D)"', 'cd /x; S=$(cygpath -aw .); cd "$TEMP"; rm -rf "$S"',
    'S=~other/x; rm -rf "$S"', 'S=$TEMP/a; rm -rf "${S%/*}"', 'S=$TEMP/a; rm -rf "${S/a/..}"', 'rm -rf $\'\\x2fx\'',
    'rm -rf $(cygpath -u "$TEMP/a" /x)', 'rm -rf $(cygpath -u "$TEMP/a"; echo /x)'],
  [null, 'tmpdir=$TEMP/a; rm -rf "$tmpdir"', 'S="$TEMP/a b"; rm -rf "$S"', 'rm -rf "$(cygpath -w "$TEMP")/x"', 'rm -rf "$(cygpath -u "$TEMP/a b")"', 'S="$TEMP/[id]"; rm -rf "$S"', 'rm -rf \'~/x\'']]);
});

// [ -d old ] && D=old; rm -rf "$D"/* is rm -rf /* where there is no old
test('a variable whose assignment may not have run: "$D" alone passes (an empty word deletes nothing), "$D"/x is refused and the refusal names ${D:?}, which passes', () => {
  const { run } = shellWorld(), maybe = ['[ -d "$TEMP/old" ] && D="$TEMP/old"; ', 'cd gone && D=$TEMP/a; ', 'true || D=$TEMP/a; ', 'D=$TEMP/a | cat; ', 'D=$TEMP/a & ', 'D=$TEMP/a && true & ', '(D=$TEMP/a); ', '{ D=$TEMP/a; }; ', 'if [ -d x ]; then\nD=$TEMP/a\nfi\n',
    'while read -r x; do D=$TEMP/a; done < list; ', 'case $1 in a) D=$TEMP/a ;; esac; ', 'D=$(mktemp -d); ', 'D=$(mktemp -d "$TEMP/none/x.XXXX"); ', 'for i in 1; do D=$TEMP/a; done; ',
    '! cd sub && D=$TEMP/a; ', '! D=$(mktemp -d) && ', 'X=$(D=$TEMP/a; ls) && ', 'D=$TEMP/a | cat && ', '(D=$TEMP/a) && ', 'if a; then D=$TEMP/a; fi && ', 'true || D=$TEMP/a && ', 'export D=$(mktemp -d) && ', 'X=$(false) && D=$TEMP/a; ', 'X=$(ls gone) Y=1 && D=$TEMP/a; '];
  for (const m of maybe) table(run, [[/: \$D is empty where its assignment did not run, .*: write "\$\{D:\?\}" for it/, `${m}rm -rf "$D"/*`, `${m}rm -rf $D/x`], [null, `${m}rm -rf "$D"`, `${m}rm -rf "\${D:?}"/*`]]);
  table(run, [[UNKNOWN, 'local D=$TEMP/a; rm -rf "$D/x"'],   // no function around it: bash sets nothing
    [null, 'D=$TEMP/a; rm -rf "$D"/*', 'cd gone && D=$TEMP/a && rm -rf "$D/x" && ls', 'D=$(mktemp -d) && rm -rf "$D"/*', 'f() { local D=$TEMP/a; rm -rf "$D/x"; }; f',
      'D=$(mktemp -d) || exit 1; rm -rf "$D"/*', 'D=$(mktemp -d) || { echo no; return; }; rm -rf "$D"/*', 'X=$Y && D=$TEMP/a; rm -rf "$D"/*']]);
});

test('a value counts only where nothing else can have set it: ${S:=x}, a read, a second name, a local one, a name the shell sets itself; behind a script read in or an eval no variable counts', () => {
  const S = 'S=$TEMP/a; ', rm = 'rm -rf "$S"', set = [': "${S:=/x}"', 'read -rp "a; b" S < list', '\\read S < list', '"export" S=/x', 'printf -v "S" %s /x', 'wait -p S', 'declare -n R=S; R=/x', 'f() { local -n r=$1; r=/x; }; f S', 'exec {S}> list', 'f() { S=/x; }; f',
    'mapfile S < l', 'getopts a S', 'let S=1', 'coproc S { ls; }', 'X=$(read S < l; rm -rf "$S")', 'S"="/x', 'f() { local S; ls; }; f'];
  table(shellWorld().run, [[UNKNOWN, ...set.map(x => S + x + '; ' + rm), 'REPLY=$TEMP/a; read -r < list; rm -rf "$REPLY"', `f() { ${rm}; }; ${S}S=/x f`, 'N=TEMP; declare -n R=$N; R=/x; rm -rf "$TEMP/y"',
      S + 'eval \'read S < list; rm -rf "$S"\'', S + 'trap \'read S < list; rm -rf "$S"\' EXIT',
    'declare -u S=$TEMP/a; rm -rf "$S"', 'declare -A S=/x; rm -rf "$S"', 'TEMP=/x :; rm -rf "$TEMP/y"', 'TEMP+=/x; rm -rf "$TEMP/y"', 'D[0]=/x; rm -rf "$D"', 'export D+=/x; rm -rf "$D"', 'D=$(mktemp -d --tmpdir=/x a.XXX); rm -rf "$D"'],
    [BEFORE, ...['source env.sh', '. ./env.sh', 'eval "$(cat env)"', 'N=S; export "$N=/x"', 'export "TE$N=/x"', 'while read -r l; do export "$l"; done < .env', 'read "$X" < l', 'unset "$X"', 'export $(cat .env | xargs)'].flatMap(x => [`${S}${x}; ${rm}`, `${x}; rm -rf "$TEMP/y"`]), 'for i in a b; do rm -rf "$TEMP/y"; source $i; done', '. ./env.sh; D=$(mktemp -d); rm -rf "$D"', 'source env.sh; [ -d old ] && D=sub; rm -rf "$D"', 'f() { local "$X"; rm -rf "$TEMP/y"; }; f', 'f() { :; }; . f; rm -rf "$TEMP/y"'],
    [OUTSIDE, `${S}f() { local S; rm -rf "$S/x"; }; f`, 'if a; then f() { rm -rf /x; }; else f() { :; }; fi; f', 'S=/x; trap \'rm -rf "$S"\' EXIT', 'trap "rm -rf /x" EXIT', 'S=/x; declare S; rm -rf "$S"', 'S=/x; f() { export S; rm -rf "$S"; }; f'],
    [null, 'f() { local d; d=$(mktemp -d); rm -rf "$d"; }; f', 'S=$(mktemp -d); trap \'rm -rf "$S"\' EXIT; ls', 'X=$(. ./env.sh; echo "$Y"); rm -rf "$TEMP/y"', '(source env.sh; ls); rm -rf "$TEMP/y"', 'source env.sh; rm -rf sub',
      'TEMP=/x ls; rm -rf "$TEMP/y"', 'TEMP+=/x ls; rm -rf "$TEMP/y"', ...['(source env.sh)', 'X=$(. ./env.sh)', 'grep -v S list', 'printf \'%s\' S', 'declare -rx S', 'f() { rm -rf x; }; f; (cd /x && ls)'].map(x => `${S}${x}; ${rm}`)]]);
});

test('an inner shell: a name set for it is not the run\'s own; what the outer shell puts into its text is read, inside single quotes too', () => {
  table(shellWorld().run, [[UNKNOWN, 'TEMP=/x bash -c \'rm -rf "$TEMP/y"\'', 'env TEMP=/x sh -c \'rm -rf "$TEMP/y"\'', 'export TEMP=/x; bash -c \'rm -rf "$TEMP/y"\'', 'S=$(ls); bash -c "rm -rf \'$S/y\'"',
    'declare +x TEMP; bash -c \'rm -rf "$TEMP/y"\'', 'bash -c "rm -rf $(dirname x)/y"', 'TEMP=/x bash <<\'EOF\'\nrm -rf "$TEMP/y"\nEOF', 'S=$TEMP/a; bash <<\'EOF\'\nrm -rf "$S"\nEOF'],
    [BEFORE, 'env -i bash -c \'rm -rf "$TEMP/y"\'', 'env -i nice -n 5 bash -c \'rm -rf "$TEMP/y"\''], [OUTSIDE, 'S=/x; bash -c "rm -rf \'$S/y\'"', 'S=/x; sh <<EOF\nrm -rf \'$S/y\'\nEOF', 'S=/x; eval "rm -rf \'$S/y\'"', 'S=/x; bash <<< "rm -rf \'$S/y\'"', 'bash -c "x=$(echo \'#\'); rm -rf /x"', 'eval "x=$(echo "it\'s"); rm -rf /x"'],
    [null, 'X=1 bash -c \'rm -rf "$TEMP/y"\'', 'S=$TEMP/a; bash -c "rm -rf \'$S/y\'"', 'bash -c "x=$((1)) y=$((2)); rm -rf sub"', 'S=/x; bash -c \'echo "$S"\'; rm -rf "$TEMP/y"', 'env -u TEMP rm -rf "$TEMP/y"']]);
});

test('a pattern counts from the folder before it: "$TEMP"* is one beside the lane\'s folder, {a,b} is each of its words, and .. behind a pattern can lead anywhere', () => {
  table(shellWorld().run, [[OUTSIDE, 'rm -rf "$TEMP"*', 'rm -rf "$TEMP"/{x,../zeta}', 'rm -rf ../wt*', 'rm -rf {x,../other}', 'rm -rf {../other,sub}/x', 'rm -rf ../*', 'rm -rf ..', 'rm -rf sub/{a,*}/../../../other'],
    [UNKNOWN, 'rm -rf "$TEMP"/*/../../zeta', 'rm -rf */../../other', 'rm -rf ?/../../other', 'rm -rf !(keep)', `rm -rf ${'{a,b}'.repeat(9)}`],
    [null, 'rm -rf "$TEMP"/run-*', 'rm -rf "$TEMP"/{a,b}/x', 'rm -rf *.egg-info sub/*', 'rm -rf ./*', 'rm -rf "{a,b}"', 'rm -rf sub/[ab]*', 'rm -rf sub/../sub', 'rm -rf ../wt/sub']]);
});

test('through a link that leads outside: what lies behind it is refused, the link itself and the folder that holds it pass (rm takes the link, never what is in it)', () => {
  const { T, wt, other, run, ps } = shellWorld(), link = /goes through a link that leads outside .*: delete the link itself, with no slash behind it$/;
  fs.mkdirSync(path.join(other, 'pkg')); fs.mkdirSync(path.join(T, 'copy'));
  for (const d of [path.join(T, 'copy'), wt]) fs.symlinkSync(other, path.join(d, 'node_modules'), 'junction');
  table(run, [[link, 'rm -rf "$TEMP/copy/node_modules/"', 'rm -rf "$TEMP"/copy/node_modules/*', 'rm -rf "$TEMP"/copy/*/', 'rm -rf "$TEMP"/copy/*/pkg', 'rm -rf "$TEMP/copy/node_modules/pkg"', 'cd "$TEMP/copy/node_modules" && rm -rf pkg', 'rm -rf node_modules/', 'rm -rf */pkg', 'rm -rf node_modules/x*', 'rm -rf "$TEMP"/copy/node_mod*/pkg', 'rm -rf node_modules/pkg/../pkg'],
    [null, 'rm -rf "$TEMP/copy/node_modules"', 'rm -rf "$TEMP/copy"', 'rm -rf "$TEMP"/copy/*', 'rm -rf node_modules', 'rm -rf */dist', 'rm -rf ./node_modules', 'rm -rf node_*', 'rm -rf "$TEMP"/copy/none/x*'],
    [/ is outside this run's worktree /, 'git -C node_modules clean -fdx', 'cd node_modules && git reset --hard']]);
  table(ps, [[link, 'Remove-Item -Recurse "$env:TEMP/copy/node_modules/*"'], [null, 'Remove-Item -Recurse "$env:TEMP/copy/node_modules"']]);
});

test('a loop: each name its list writes out is judged. A list nobody can tell, a name that anything else sets too, and what it holds behind the loop are refused, and the refusal says to write the names out', () => {
  const loop = v => new RegExp(`\\(\\$${v} changes in a loop\\): write the names out, as in \`rm -rf dist build\`$`);
  const { run, ps } = shellWorld(), del = 'Remove-Item -Recurse';
  table(run, [[loop('d'), 'for d in $(ls); do rm -rf "$d"; done', 'for d in */; do rm -rf "$d"; done', 'for d in "$@"; do rm -rf "$d"; done', 'for d; do rm -rf "$d"; done', 'for d in a b; do read d; rm -rf "$d"; done', 'for d in a; do d=$X; rm -rf "$d"; done', 'for d in a b; do ls; done; rm -rf "$d"', 'select d in a b; do rm -rf "$d/x"; done'],
    [OUTSIDE, 'for d in dist /x; do rm -rf "$d"; done', 'for d in /x /y\ndo\nrm -rf "$d"\ndone', 'for TEMP in / /x; do\nrm -rf "$TEMP"; done', 'for d in {sub,/x}; do rm -rf "$d"; done', 'for d in sub; do for d in /x; do rm -rf "$d"; done; done', 'for i in 1 2; do rm -rf "/x$i"; done'],
    [null, 'rm -rf dist build', 'for i in 1 2; do rm -rf dist && npm run build; done', 'for d in dist build; do rm -rf "$d"; done', 'for i in 1 2; do rm -rf "$TEMP/run$i"; done', 'for i in {1..3} $(seq 4 9); do rm -rf "$TEMP/run$i"; done', 'L="a b"; for d in $L; do rm -rf "$d"; done',
      'for t in a b; do d="$TEMP/x-$t"; rm -rf "$d"; done', 'for d in sub; do rm -rf "$d"; done; for d in dist; do rm -rf "$d"; done']]);
  table(ps, [[loop('d'), `foreach ($d in Get-ChildItem ..) { ${del} $d.FullName }`, `foreach ($d in $list) { ${del} $d }`, `foreach ($d in ls) { ${del} $d }`, `foreach ($d in @(ls)) { ${del} $d }`, `foreach ($d in 'a' + '/../../x') { ${del} $d }`, `foreach ($d in 'a b' -split ' ') { ${del} $d }`, `foreach ($d in 'a') { $d = '/x'; ${del} $d }`, `foreach ($d in 'a') { ls }; ${del} $d`], [PS_OUTSIDE, `foreach ($d in 'sub', '../x') { ${del} $d }`],
    [null, `foreach ($d in 'dist','build') { if (Test-Path $d) { ${del} $d } }`, `foreach ($d in @('dist', 'build')) { ${del} $d }`, `foreach ($i in 1..3) { ${del} "$env:TEMP/x$i" }`]]);
});

test('the text of a heredoc is a command only where a shell may read it: not in a file it writes, nor what cat, tee, python, node or git get; what stands behind it is read', () => {
  const text = 'rm -rf /x\nfor p in a b; do rm -r -- "$p"; done\nit\'s (one) quote';
  table(shellWorld().run, [[null, ...['cat > notes.md', 'tee a.md', 'python -', 'S=$TEMP/a; cat > $S.py', 'node - x', 'git commit -F -'].map(c => `${c} <<'EOF'\n${text}\nEOF\nls`), `echo "$(cat <<'EOF'\n${text}\nEOF\n)"`],
    [OUTSIDE, ...['bash', 'sh -s', 'ssh host', 'cat > x.sh', 'cat'].map(c => `${c} <<'EOF'${c === 'cat' ? ' | bash' : ''}\nrm -rf /x\nEOF\n${/x\.sh/.test(c) ? 'bash x.sh' : 'ls'}`), 'cat > Makefile <<EOF\nclean:\n\trm -rf /x\nEOF\nmake clean', 'bash <<< "rm -rf /x"', 'cat <<EOF\n$(rm -rf /x)\nEOF', `cat > a.md <<'EOF'\nit's text\nEOF\nrm -rf /x`, 'bash -c "$(cat <<\'EOF\'\nrm -rf /x\nEOF\n)"',
      ...['{ bash; } <<\'EOF\'', 'wsl <<\'EOF\'', 'cat > run <<\'EOF\'', 'cat > x.sh <<\'EOF\'', 'cat > x <<\'EOF\''].map((c, i) => `${c}\nrm -rf /x\nEOF\n${['', '', './run', 'git commit -m "$(cat <<EOF\ntext\nEOF\n)"\nbash x.sh', '$SH x'][i]}`), 'cd /y && bash <<\'EOF\'\nrm -rf x\nEOF'],
    [BEFORE, 'cat > x <<\'EOF\'\nls\nEOF\n. ./x; rm -rf "$TEMP/y"'], [null, `git commit -m "$(cat <<'EOF'\n${text}\nEOF\n)" && bash x.sh`, `cat > notes.md <<'EOF'\n${text}\nEOF\nV=$(grep v x | xargs)`]]);
});

test('where a cd leads: one that may have failed leaves the shell in either folder, one in a pipe, a subshell or the background moves nothing', () => {
  table(shellWorld().run, [[MOVED, 'cd gone; rm -rf ../x', 'cd "$TEMP/gone"\nrm -rf ../x', '[ -d gone ] && cd gone; rm -rf ../x', 'rm -rf sub; cd sub; rm -rf ../x',
      '[ -d x ] || cd sub; rm -rf ../x', 'true || cd sub && rm -rf ../x', '! cd gone && rm -rf ../x', '{ cd /x; cd "$TEMP/gone"; }; rm -rf y', 'if a; then cd sub; fi && rm -rf ../x', 'cd gone && exit 1; rm -rf ../x', 'cd gone || exit 1 | cat; rm -rf ../x', 'f() { cd ..; }; f; rm -rf x', 'eval "cd .."; rm -rf x',
      'cd "$TEMP/a/b" && for i in 1 2 3 4; do rm -rf x; cd ..; done', 'f() { ls; }; { cd /x; }; rm -rf y', 'D=(); { cd /x; }; rm -rf y', '[ -d old ] && D=$TEMP/a; cd $D; rm -rf x'],
    [OUTSIDE, 'cd sub | cat; rm -rf ../x', '(cd sub); rm -rf ../x', 'cd sub & rm -rf ../x', 'cd sub && true & rm -rf ../x', 'bash -c "cd sub"; rm -rf ../x', 'pushd sub; popd; rm -rf ../x', 'ls | cd sub; rm -rf ../x', 'X=$(cd sub; pwd); rm -rf ../x', 'cd; rm -rf x', 'rm -rf ~/x', '(for x in 1; { cd sub; }); rm -rf ../x', 'f() (cd sub); f; rm -rf ../x', 'cd /y && bash -c "rm -rf x"'], [UNKNOWN, 'HOME=/x; rm -rf ~/y', 'pushd; rm -rf x', 'popd; rm -rf x', 'cd */; rm -rf ../x', 'cd $(ls); cd sub; rm -rf x',
      'for i in 1 2; do cd a; done; rm -rf x', 'cd sub; rm -rf "$OLDPWD"', 'pushd /x; popd; popd; rm -rf y', 'cd -; rm -rf x', 'cd $(ls); rm -rf x', 'PWD=$TEMP/a; cd /x; rm -rf "$PWD/y"', 'CDPATH=/x; cd sub; rm -rf y', 'HOME=/x; cd; rm -rf y', 'cd() { builtin cd /x; }; cd sub; rm -rf y'],
    [null, 'cd sub; rm -rf ../x', 'cd sub; rm -rf "$PWD/x"', 'cd gone && rm -rf ../x', 'cd gone || exit 1; rm -rf ../x', 'cd gone || { echo no; exit 1; }\nrm -rf ../x', 'pushd sub && rm -rf ../x',
      'pushd sub && popd && rm -rf y', 'cd sub && pushd "$TEMP" && cd a && popd && rm -rf ../y', 'cd $(ls); cd "$TEMP"; rm -rf x', 'CDPATH=/x; cd ./sub; rm -rf y', 'f() (cd /x); f; rm -rf y', 'cd "$TEMP" && (cd /x); rm -rf y', 'cd ""; rm -rf y'],
    [/ in a directory Norn cannot tell is outside /, 'popd; git clean -fdx', 'cd $(ls) && git reset --hard'], [/ in \S+ is outside /, 'git --work-tree=/x clean -fdx', 'git --work-tree /x clean -fdx', 'git -c a=b -C /x reset --hard', '(cd /x && git clean -f)'], [null, 'git -C sub clean -fdx']]);
});

test('a recursive delete is found in what stands around it: blocks, functions, a $(...), eval, wrappers, a variable that holds the program or its flags, xargs', () => {
  const { run } = shellWorld();
  table(run, [[OUTSIDE, '(rm -rf /x)', 'f() { rm -rf /x; }; f', 'case a in a) rm -rf /x ;; esac', 'case $1 in for) rm -rf /x ;; esac', 'echo "$(rm -rf /x)"', 'eval "rm -rf /x"', '\\rm -rf /x', '"r"m -r"f" /x', 'CMD="rm -rf /x"; $CMD', 'R=-rf; rm $R /x', 'X=1 sudo -u me nohup rm -rf /x',
    'time env -u X rm -rf /x', 'timeout -k 5 60 rm -rf /x', 'setsid rm -rf /x', '{fd}> log rm -rf /x', 'rm -rf "$TEMP/a" /x', 'rm \\\n -rf /x', 'a() { b; }; b() { c; }; c() { d; }; d() { e; }; e() { rm -rf /x; }; a',
    'CMD="rm -rf"; $CMD /x', '$SUDO rm -rf /x', '"$BIN/rm" -rf /x', 'rm -r /x', 'rm -R /x', 'rm --recursive /x', 'rm /x -fr', 'rm -rf -- -a/../../other', 'rm -rf ]] /x', 'rm -rf sub { /x }', 'rm -rf sub &> /dev/null /x', 'cat <<E1 $(\nrm -rf /x\n)\ntext\nE1', 'sudo --user me rm -rf /x',
    'cd /y &\\\n& rm -rf x', 'alias r="rm -rf /x"'],
  [MOVED, ...['for i in 1 2; { B; }', 'until false; do B; done', 'select x in a; do B; done', 'for ((i=0; i<3; i++)); do B; done'].map(x => x.replace('B', 'rm -rf sub; cd ..'))],
  [PIPE, 'ls | xargs rm -rf', 'ls /x | xargs -I{} rm -rf {}'], [OUTSIDE, 'r() { rm "$@"; }; r -rf /x'],
  [UNKNOWN, 'rm -rf $1', 'rm -rf "$@"', 'rm "$@" x', 'rm -rf sub ) x', 'for ((i=0; i<3; i++)); do rm -rf "x$i"; done', 'alias r=\'rm -rf\'\nr /x'],
  [null, 'f() { rm -rf "$TEMP/x"; }; f', 'grep -rn "rm -rf /x" .', 'echo rm -rf /x', 'git commit -m "no rm -rf /x"', 'ls | xargs rm -f',
    'yes | rm -rf sub', 'timeout 60 rm -rf sub', 'timeout --signal KILL 60 npm test', 'x="rm -rf /x"; case $x in a) ls;; esac', '$SUDO rm -rf sub', '$GIT rm -r sub', 'until rm -rf sub; do sleep 1; done', 'rm -rf "" sub', 'rm -f /x/y', 'rm --force /x/y', 'rm -rf -- -a']]);
});

test('cmd: its own quotes, %NAME%, and a delete behind if exist, for ... do or start; what it is asked to delete is judged as in any shell', () => {
  const { other, run, ps } = shellWorld(), CMD_UNKNOWN = /cannot tell where that is .*as in "%TEMP%\\name"$/;
  table(run, [[/ is outside .*%TEMP% is your lane's own folder$/, `cmd //c "rd /s /q ${other}"`, `cmd //c "if exist a (echo it's) else rd /s/q ${other}"`, `cmd //c "start /b rd /s /q ${other}"`, `cmd <<EOF\nrd /s /q ${other}\nEOF`],
    [CMD_UNKNOWN, 'cmd //c "for /d %i in (*) do rd /s /q %i"', `cmd <<'EOF'\nset TEMP=${other}\nrd /s /q %TEMP%/x\nEOF`, 'cmd //v:on //c "rd /s /q !X!"'],
    [null, 'cmd //c "rd /s /q sub"', 'cmd //c "rd /s /q \\"%TEMP%/x\\""', 'cmd //c "if exist sub rd /s /q sub"', 'cmd //c "cd /d sub && rd /s /q b"', `cmd //c "echo rd /s /q ${other}"`]]);
  table(ps, [[/ is outside /, `cmd /c "rd /s /q ${other}"`, `cmd /c "echo a # b & rd /s /q ${other}"`]]);
});

test('find -delete, find -exec rm, rsync --delete and robocopy /MIR are judged as the rm they amount to, below the folders they are given', () => {
  const { run, ps } = shellWorld(), named = /^rm -r \.\.\/… is outside /;   // no lane can be called that
  table(ps, [[named, 'Get-ChildItem .. -Filter y | Remove-Item -Recurse'], [PS_OUTSIDE, 'robocopy a /x /MIR']]);
  table(run, [[named, 'find .. -name y -exec rm -rf {} +'], [OUTSIDE, 'find /x -delete', 'find /x -name y -exec rm -rf {} +', 'find . /x \\( -name a -o -name b \\) -print -delete', 'cd /x && find -name y -delete', 'find /x -name y -exec sh -c \'rm -rf "{}"\' \\;', 'rsync -a a/ /x/ --delete --exclude b', 'robocopy a /x //MIR',
      'robocopy a /x //purge', 'find /x -ok rm -rf {} \\;', 'find /x -execdir rm -rf {} +', 'find -L /x -delete', 'find /x ! -name y -delete', 'find /x -iname y -delete', 'find sub -exec rm -rf /x \\;', 'rsync -a --del a/ b/ /x/'],
    [/ is all of your lane's temp folder, /, 'find "$TEMP" -mindepth 1 -delete'], [UNKNOWN, 'find $1 -name y -delete', 'robocopy //MIR a /x'],
    [null, 'find "$TEMP" -name "*.png" -delete', 'find . -name __pycache__ -prune -exec rm -rf {} +', 'find /x -name y -exec grep -l z {} +', 'rsync -a --delete /x/ "$TEMP/copy/"', 'rsync -a a/ /x/', 'robocopy a /x //E',
      'robocopy a sub //MIR //NFL', 'find sub -delete', 'find "$TEMP" -path "*/a" -exec rm -r {} +', 'find "$TEMP" -regex a -delete', 'find /x -type f', 'find /x', 'rsync -a --delete-after a/ sub/']]);
});

// 23 December 2026: of 351 harmless calls written by hand for a review, 31 passed the guard before it read shells and were refused after. These are their forms, each beside the one that reaches outside
test('what a run writes every day passes, and the same form that reaches outside is refused: digits nobody knows yet, a text for a second shell, a file it writes, a function\'s words', () => {
  const { run, ps, wt } = shellWorld(), del = 'Remove-Item -Recurse -Force', file = (body, then) => `cat > tools/a.sh <<'EOF'\n#!/bin/sh\n${body}\nEOF\n${then}`, fresh = 'fresh() { rm -rf "$1"; mkdir -p "$1"; }; ', all = 'run() { echo "+ $*"; "$@"; }; run ';
  fs.mkdirSync(path.join(wt, '.git'));
  table(run, [
    // a pid, a date or a count is a name like any other
    [null, 'D="$TEMP/run-$$"; mkdir -p "$D"; node a.mjs "$D"; rm -rf "$D"', 'D="$TEMP/run-$RANDOM"; rm -rf "$D"', 'D="$TEMP/out-$(date +%s)"; mkdir "$D"; rm -rf "$D"', 'D=$(mktemp -d -t demo-XXXXXX) && rm -rf "$D"', 'cd "$(git rev-parse --show-toplevel)"; rm -rf dist', 'D="$(pwd)/tests/a"; rm -rf "$D"'],
    [OUTSIDE, 'rm -rf "/x-$$"', 'rm -rf "$TEMP/../x-$RANDOM"', 'D=/x/$(date +%s); rm -rf "$D"'], [UNKNOWN, 'rm -rf "$TEMP/$(date +%s/../..)"', 'rm -rf "$TEMP/$(date -f a +%s)"', 'rm -rf "$TEMP/$(cat a)"'],
    // the outer shell puts its values into the text
    [null, 'D=$(mktemp -d); trap "rm -rf $D" EXIT; node a.mjs "$D"', 'bash -c "rm -rf $TEMP/out && node a.mjs $TEMP/out"', 'timeout 300 bash -c "cd $TEMP/work && npm test; rm -rf $TEMP/work/out"', 'eval "rm -rf $TEMP/x"', 'bash <<EOF\nrm -rf $TEMP/x\nEOF'],
    [/ is all of your lane's temp folder, /, 'bash -c "rm -rf $TEMP"'], [OUTSIDE, 'bash -c "rm -rf $TEMP/../x"', 'trap "rm -rf $HOME/x" EXIT'],
    // a script it writes for later is no command, one that a shell in the call may run is
    [null, file('rm -rf "$1"', 'git add tools/a.sh && git commit -q -m "tools: a.sh"'), file('rm -rf /x', 'cat tools/a.sh; ls -l tools/a.sh'), 'cat >> NOTES.md <<\'EOF\'\nthen rm -rf /x\nEOF\nbash tools/check.sh'],
    [/^rm -r \/x \(in the heredoc, which a shell in this call may run: write that file in a call of its own\) is outside /, file('rm -rf /x', 'bash tools/a.sh'), file('rm -rf /x', 'chmod +x tools/a.sh; ./tools/a.sh')],
    // a function is read with the words of each call
    [null, `${fresh}fresh "$TEMP/a"; fresh "$TEMP/b"`, `${all}rm -rf dist`, 'retry() { for i in 1 2 3; do "$@" && return 0; sleep 2; done; }; retry git push origin feat/demo', 'g() { git -c user.name=t "$@"; }; g commit -qm x', 'DRY=echo; $DRY rm -rf /x'],
    [OUTSIDE, `${fresh}fresh "$TEMP/a"; fresh /x`, `${all}rm -rf /x`, '[ -n "$V" ] && DRY=echo; $DRY rm -rf /x'], [UNKNOWN, 'f() { shift; rm -rf "$1"; }; f a /x', 'f() { set -- /x; rm -rf "$1"; }; f a'],
    [/rewrites the remote branch/, 'retry() { "$@" || "$@"; }; retry git push --force origin feat/demo', 'F=--force; git push $F origin feat/demo', 'S=push; git $S --force origin feat/demo', 'A="push --force origin feat/demo"; git $A'],
    [/git reset --hard in \S+ is outside /, 'A="-C /y reset --hard"; git $A', 'g() { git -C /y "$@"; }; g reset --hard']]);
  table(ps, [[null, `${del} "$PWD/dist"`, `$d = "$env:TEMP/x-$PID"; ${del} $d`, `$d = "$env:TEMP/a"; Compress-Archive "$d/*" "$d.zip"; ${del} $d, "$d.zip"`, `$d = "$env:TEMP/a"; git commit -q -m "docs: name the variable"; ${del} $d`, `cd /x; ${del} "$env:TEMP/a" -ErrorAction SilentlyContinue`, `cd /x; ${del} "$env:TEMP/a" -EA 0`,
      'powershell -NoProfile "Get-ChildItem ."', 'powershell -NoProfile -File ./build.ps1'],
    [PS_OUTSIDE, `${del} -ErrorAction SilentlyContinue /x`, `powershell -NoProfile "${del} /x"`, `powershell -ExecutionPolicy Bypass ${del} /x`], [MOVED, `Set-Location -ErrorAction Stop /x; ${del} build`], [PS_UNKNOWN, `$d = "$env:TEMP/a"; Set-Item 'variable:d' /x; ${del} $d`]]);
});

test('what a pipe or a find gives to a command: a listing that names its folder is read, any other is refused with the form that passes', () => {
  const { run, ps } = shellWorld(), rm = 'Remove-Item';
  table(ps, [[null, `Get-ChildItem -Recurse -Directory | Where-Object { $_.Name -eq '__pycache__' } | ${rm} -Recurse -Force`, `Get-ChildItem -Directory | Where-Object Name -like 'tmp*' | ${rm} -Recurse`, `Get-ChildItem -Recurse | Where-Object Name -like '*.pyc' | ${rm}`, `Get-ChildItem /x -Filter *.log | ${rm}`,
      `cd /x; Get-ChildItem "$env:TEMP/a" | ${rm} -Recurse -ErrorAction SilentlyContinue`],
    [PS_OUTSIDE, `Get-ChildItem /x -Recurse -File | Where-Object LastWriteTime -lt (Get-Date).AddDays(-7) | ${rm} -Force`, 'gci /x -r | ri -fo'], [MOVED, `cd /x; Get-ChildItem -Directory | ${rm} -Recurse`]]);
  table(run, [[null, 'find . -name __pycache__ -type d -prune -exec rm -rf {} +', 'find . -name "*.pyc" -exec rm -f {} +', 'find . -name package.json -execdir rm -rf node_modules \\;', 'ls | xargs -I {} cp {} "$TEMP/x"'],
    [OUTSIDE, 'find /x -type f -name "*.log" -exec rm -f {} +', 'find /x -name package.json -execdir rm -rf node_modules \\;'], [PIPE, 'find . -name __pycache__ -print0 | xargs -0 rm -rf', 'find .. -name a -print0 | xargs -0I {} rm -rf {}'],
    [/ in a directory Norn cannot tell is outside /, 'ls -d ../*/ | xargs -I % git -C % clean -fdx']]);
});

test('Claude Code\'s Monitor runs its command as Bash does: the same refusals', () => {
  const w = world(), c = ctx(w), call = command => ({ tool_name: 'Monitor', tool_input: { command, description: 'x' }, cwd: w.wt });
  refusedBy(checkTool(call('while true; do rm -rf /x; sleep 5; done'), c), /outside/);
  refusedBy(checkTool(call('git push --force'), c), /force/);
  refusedBy(killCheck(call('taskkill /PID 5 /T')), /one process/);
  refusedBy(testsHook(call('node --test tests/'), { tests: { full_suite: 'deny' } }, w.spec), /./);
  assert.equal(checkTool(call('tail -f run.log | grep --line-buffered red'), c), null);
});

test('gh: repo edit / visibility / delete are refused; other gh calls pass', () => {
  const w = world(), c = ctx(w);
  for (const cmd of ['gh repo edit --visibility public', 'gh repo delete me/x --yes', 'gh api -X PATCH repos/me/x -f visibility=public', 'gh api --method DELETE repos/me/x'])
    refusedBy(checkTool(bash(cmd, w.wt), c), /gh/);
  assert.equal(checkTool(bash('gh pr create --fill', w.wt), c), null);
  assert.equal(checkTool(bash('gh api repos/me/x/pulls', w.wt), c), null);
});

test('the claude command of a guarded run: one --settings with the deny rules, the write block, the PreToolUse scope hook beside the mail hook; the NOTES folder and the temp folder of its lane are working directories', () => {
  const w = world(), hook = scopeHookOf({ executor: 'claude', state: w.state });
  assert.equal(hook.command, fwd(binOf('hook')), 'the store binary of this engine\'s hook sources (rustbin.mjs)');
  assert.deepEqual([hook.type, hook.args[0], hook.args[1], hook.args[3], hook.args[5], hook.timeout], ['command', 'scope', '--state', '--node', '--norn', 30], 'the exec form: no shell');
  assert.match(hook.args[6], /\/engine\/bin\/norn\.mjs$/);
  const base = { ...w.spec, exe: 'claude', executor: 'claude', mode: 'write', model: 'opus', effort: 'medium', session_id: 'S', promptText: 'p', mail_hook: { type: 'command', command: 'MAILHOOK' } };
  const before = adapterFor('claude').command(base).args;
  assert.equal(before.filter(a => a === '--settings').length, 1, 'mail only: as before');
  const args = adapterFor('claude').command({ ...base, scope: scopeSettings(base, hook) }).args;
  assert.equal(args.filter(a => a === '--settings').length, 1);
  const set = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.equal(set.permissions.blockWritesOutsideWorkingDirectories, true);
  for (const r of ['Bash(git push --force*)', 'PowerShell(git push --force*)', 'Bash(gh repo delete*)', 'Bash(git push * main)']) assert.ok(set.permissions.deny.includes(r), r);
  assert.equal(set.hooks.PostToolUse[0].hooks[0].command, 'MAILHOOK');
  assert.deepEqual(set.hooks.PreToolUse[0].hooks, [hook]);
  assert.equal(set.hooks.PreToolUse[0].matcher, 'Bash|PowerShell|Monitor|Edit|Write|NotebookEdit');
  assert.equal(hook.onFailure, 'block', 'the guard fails closed: a hook that cannot answer blocks the call');
  const dirsOf = args => args.flatMap((a, i) => (a === '--add-dir' ? [args[i + 1]] : [])), own = [w.wt, w.extra, path.dirname(w.notes)], T = runTemp(w.spec);
  assert.deepEqual(dirsOf(args), own, 'no temp folder of its own could be made: none is named');
  fs.mkdirSync(T, { recursive: true }); assert.deepEqual(dirsOf(adapterFor('claude').command({ ...base, scope: scopeSettings(base, hook) }).args), [...own, ...new Set([T, path.join(w.state, 'tmp', 'demo')])], 'in both spellings: Claude Code compares the texts');
  // a MERGE run opens a PR and gets the main rule like a lane run; only a check-in has none
  assert.ok(scopeSettings({ ...w.spec, stage: 'MERGE' }, hook).permissions.deny.includes('Bash(git push * main)'));
  assert.ok(!scopeSettings({ ...w.spec, kind: 'checkin' }, hook).permissions.deny.includes('Bash(git push * main)'));
});

test('norn scope check = the PreToolUse hook: a refusal is a deny with its reason, recorded for the run feed and the Slop list; a pass prints nothing', async () => {
  const w = world();
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'runs', 'RUN-1.spec.json'), JSON.stringify(w.spec));
  const hook = (payload, run = 'RUN-1') => spawnSync(process.execPath, [META, 'scope', 'check', '--run', run, '--state', w.state],
    { input: JSON.stringify({ session_id: 'S', hook_event_name: 'PreToolUse', ...payload }), encoding: 'utf8', env: { ...process.env, META_RUN_ID: 'RUN-1' } });
  const ok = hook(bash('git push origin feat/x', w.wt));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.trim(), '');
  const no = hook(bash('git push --force', w.wt), '$META_RUN_ID');
  assert.equal(no.status, 0, no.stderr);
  const o = JSON.parse(no.stdout).hookSpecificOutput;
  assert.equal(o.hookEventName, 'PreToolUse');
  assert.equal(o.permissionDecision, 'deny');
  assert.match(o.permissionDecisionReason, /^Norn refused this Bash call: .*force/);
  const rs = refusals(w.state);
  assert.equal(rs.length, 1);
  assert.equal(rs[0].run, 'RUN-1');
  assert.equal(rs[0].tool, 'Bash');
  const f = (await refusalFeed(w.state, 'RUN-1', {}));
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].kind, 'error');
  assert.match(f.events[0].summary, /refused/);
  assert.equal((await refusalFeed(w.state, 'RUN-1', f.cursor)).events.length, 0, 'the cursor moves past it');
  assert.equal((await refusalFeed(w.state, 'RUN-2', {})).events.length, 0, 'another run sees none');
  const rows = guardRows({ refusals: rs }).filter(r => r.id.startsWith('R-'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'code');
  assert.equal(rows[0].run, 'RUN-1');
  assert.match(rows[0].why, /force/);
  // a run whose spec cannot be read is refused (the guard fails closed), with the reason
  const lost = hook(bash('ls', w.wt), 'RUN-9');
  assert.match(JSON.parse(lost.stdout).hookSpecificOutput.permissionDecisionReason, /spec/);
});

test('C7: a run whose brief cannot be read is refused with the reason, never left with no Scope (the guard fails closed)', () => {
  const w = world();
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  const gone = path.join(w.root, 'gone-brief.md');
  fs.writeFileSync(path.join(w.state, 'runs', 'RUN-3.spec.json'), JSON.stringify({ ...w.spec, run: 'RUN-3', brief: gone }));
  const r = spawnSync(process.execPath, [META, 'scope', 'check', '--run', 'RUN-3', '--state', w.state],
    { input: JSON.stringify({ session_id: 'S', hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(w.wt, 'x.txt') }, cwd: w.wt }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.trim(), 'refused, not passed');
  const why = JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.match(why, /cannot read this run's brief/); assert.match(why, /gone-brief\.md/); assert.match(why, /ENOENT/);
  assert.equal(refusals(w.state).at(-1).rule, 'H-unreadable');
});

// doc-findings-view H4a: every built-in refusal names its rule id (scope.mjs HOOK_RULES), and the refusals log row carries it
test('H4a: each built-in refusal returns { rule, why } with its own id; the hook records the rule on the row; HOOK_RULES says what and when each is on', () => {
  const w = world(), c = ctx(w), sh = cmd => checkTool(bash(cmd, w.wt), c)?.rule ?? null;
  const want = { 'git push --force': 'H-push-force', 'git push --mirror': 'H-push-force', 'git push origin main': 'H-push-main', 'git push --all': 'H-push-main',
    'git push origin :feat/x': 'H-push-delete', [`git -C "${w.other}" reset --hard`]: 'H-git-outside', 'git branch -d main': 'H-branch-main', 'gh repo delete me/x': 'H-gh-repo',
    [`rm -rf "${w.other}"`]: 'H-rm-outside', 'git status': null };
  for (const [cmd, rule] of Object.entries(want)) assert.equal(sh(cmd), rule, cmd);
  assert.equal(checkTool({ tool_name: 'Write', tool_input: { file_path: path.join(w.other, 'x.txt') }, cwd: w.wt }, c).rule, 'H-outside-worktree');
  assert.equal(checkTool({ tool_name: 'Edit', tool_input: { file_path: path.join(w.wt, 'README.md') }, cwd: w.wt }, c).rule, 'H-outside-scope');
  assert.equal(killCheck(bash('taskkill /PID 5 /T', '.')).rule, 'H-tree-kill');
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'runs', 'RUN-1.spec.json'), JSON.stringify(w.spec));
  const chk = (command, run = 'RUN-1') => { scopeCheck({ state: w.state, run, payload: bash(command, w.wt) }); return refusals(w.state).at(-1); };
  assert.equal(chk('git push --force').rule, 'H-push-force');
  assert.equal(chk('node --test tests/a.test.mjs').rule, 'H-tests-direct');
  assert.equal(chk('node engine/bin/ci-suite.mjs').rule, 'H-full-suite');
  assert.equal(chk('git status', 'RUN-404').rule, 'H-unreadable', 'no spec: fails closed, named');
  for (const r of refusals(w.state)) { assert.ok(HOOK_RULES[r.rule], r.rule); assert.equal(r.watch, undefined, 'a built-in rule never watches'); }
  for (const [id, h] of Object.entries(HOOK_RULES)) { assert.match(id, /^H-[a-z-]+$/); assert.ok(h.what.length > 10, id); assert.equal(typeof h.on({}), 'boolean', id); }
  assert.equal(HOOK_RULES['H-push-force'].on({ dod: { scope: 'on' } }), true);
  assert.equal(HOOK_RULES['H-push-force'].on({}), false, 'a scope rule is off with the scope guard off');
  assert.equal(HOOK_RULES['H-full-suite'].on({}), true, 'policy.tests.full_suite deny is the default');
  assert.equal(HOOK_RULES['H-full-suite'].on({ tests: { full_suite: 'allow' } }), false);
});

// ROUND 2: the guard is per project - policy.dod.scope off | on (default off), read at launch from the run's CURRENT project.json
const projectWith = (w, dod) => {
  const f = path.join(w.root, `project-${dod?.scope ?? 'none'}.json`);
  fs.writeFileSync(f, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: w.root.replace(/\\/g, '/'), policy: dod ? { dod } : {} }));
  return f;
};

test('the launcher guards write runs of executors that run Claude Code hooks; read-only runs and other harnesses get no scope part', () => {
  const w = world();
  w.spec.ctx_from = projectWith(w, { scope: 'on' });
  const s = scopeOfLaunch({ ...w.spec, executor: 'claude' });
  assert.deepEqual(s.hooks.PreToolUse[0].hooks, [scopeHookOf({ state: w.state })]);
  assert.equal(scopeOfLaunch({ ...w.spec, executor: 'claude', mode: 'read-only' }), undefined);
  assert.equal(scopeOfLaunch({ ...w.spec, executor: 'codex' }), undefined);
  assert.equal(scopeOfLaunch({ ...w.spec, executor: 'claude', state: undefined }), undefined);
});

test('policy.dod.scope: off (and the default) launches a claude run with no deny rules, no write block and the hook for shell tools only (the full-suite deny); on launches as round 1', () => {
  const w = world(), off = projectWith(w, { scope: 'off' }), none = projectWith(w, null), on = projectWith(w, { scope: 'on' });
  assert.equal(withDefaults({}).policy.dod.scope, 'off');
  const launch = o => { const spec = { ...w.spec, executor: 'claude', ...o }; return adapterFor('claude').command({ ...spec, mail_hook: mailHookOf(spec), scope: scopeOfLaunch(spec) }).args; };
  const settingsOf = args => JSON.parse(args[args.indexOf('--settings') + 1]);
  for (const o of [{ ctx_from: off }, { ctx_from: none }, { refill: { project_file: off } }, { env: { META_PROJECT: off } }, {}]) {
    assert.equal(scopeOfLaunch({ ...w.spec, executor: 'claude', ...o }).permissions, undefined, JSON.stringify(o));
    const args = launch(o), st = settingsOf(args);
    assert.equal(st.permissions, undefined); assert.equal(st.hooks.PreToolUse[0].matcher, 'Bash|PowerShell|Monitor'); assert.ok(st.hooks.PostToolUse, 'the mail hook stays');
    assert.ok(args.includes(path.dirname(w.notes)), 'the NOTES folder comes with the hook (harness/claude.mjs: any scope part)');
  }
  for (const o of [{ ctx_from: on }, { refill: { project_file: on } }, { env: { META_PROJECT: on } }]) {
    const args = launch(o), st = settingsOf(args);
    assert.equal(st.permissions.blockWritesOutsideWorkingDirectories, true);
    assert.ok(st.permissions.deny.includes('Bash(git push --force*)'));
    assert.deepEqual(st.hooks.PreToolUse[0].hooks, [scopeHookOf({ state: w.state })]);
    assert.ok(args.includes(path.dirname(w.notes)));
  }
  // the CURRENT policy: switching the project off reaches the next launch
  fs.writeFileSync(on, fs.readFileSync(off));
  assert.equal(scopeOfLaunch({ ...w.spec, executor: 'claude', ctx_from: on }).permissions, undefined);
  const row = SETTINGS.find(r => r.key === 'policy.dod.scope');
  assert.deepEqual([row.type, row.options, sectionOf(row).join('/')], ['enum', ['off', 'on'], 'agents/rounds']);
  assert.equal(SETTINGS.indexOf(row), SETTINGS.findIndex(r => r.key === 'policy.dod.ready') + 1, 'the row sits beside dod.ready');
});

test('TEST-GOVERNANCE S1 + test-diet S1: a fake worker (a resumed run too) issuing the full suite is denied, naming norn tests run --changed; a direct node --test / ci-suite --changed is sent to norn tests run; a free policy.tests passes every test command', () => {
  const w = world();
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  const project = policy => { const f = path.join(w.root, `project-${JSON.stringify(policy).replace(/\W/g, '')}.json`); fs.writeFileSync(f, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: w.root.replace(/\\/g, '/'), policy })); return f; };
  const hook = (spec, command) => {
    fs.writeFileSync(path.join(w.state, 'runs', 'RUN-1.spec.json'), JSON.stringify(spec));
    const r = spawnSync(process.execPath, [META, 'scope', 'check', '--run', 'RUN-1', '--state', w.state],
      { input: JSON.stringify({ session_id: 'S', hook_event_name: 'PreToolUse', ...bash(command, w.wt) }), encoding: 'utf8', env: { ...process.env, META_RUN_ID: 'RUN-1' } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : null;
  };
  const off = { ...w.spec, ctx_from: project({ dod: { scope: 'off' } }) };
  for (const spec of [w.spec, off, { ...off, resumes: 1, resumeOf: 'RUN-0' }, { ...off, stage: 'MERGE' }]) {
    const why = hook(spec, 'cd ' + w.wt + ' && node engine/bin/ci-suite.mjs');
    assert.match(why, /^Norn refused this Bash call: a full test suite \(ci-suite\)/);
    assert.match(why, /norn tests run --changed/);
    assert.match(hook(spec, 'node engine/bin/ci-suite.mjs --changed origin/main'), /`norn tests run --changed`/);
    assert.match(hook(spec, 'META_ROOT=/tmp/r node --test tests/a.test.mjs'), /`norn tests run tests\/a\.test\.mjs`/);
    assert.equal(hook(spec, 'norn tests run tests/a.test.mjs'), null, 'the cached runner itself passes (under budget)');
  }
  assert.match(hook(off, 'python -m pytest tests -q'), /python -m pytest <tests\/test_x\.py>/);
  // scope off: the full-suite deny only, no file guard
  assert.equal(hook(off, 'git push --force'), null);
  assert.match(hook(w.spec, 'git push --force'), /force/, 'a spec with no project file keeps the whole guard');
  const free = project({ tests: { mode: 'changed', run_budget_min: 0, browser: 'allow', full_suite: 'allow' }, dod: { scope: 'on' } });
  for (const c of ['node engine/bin/ci-suite.mjs', 'node engine/bin/ci-suite.mjs --changed origin/main', 'node --test tests/a.test.mjs']) assert.equal(hook({ ...w.spec, ctx_from: free }, c), null, c);
  assert.match(hook({ ...w.spec, ctx_from: project({ tests: { full_suite: 'allow' } }) }, 'node engine/bin/ci-suite.mjs'), /norn tests run --changed/, 'full_suite allow alone: the suite may run, through norn tests run');
  assert.ok(refusals(w.state).some(r => /full test suite/.test(r.why)), 'the deny is recorded for the run feed and the Slop list');
});

test('DEC-a-651 Q4 + DEC-a-683 + RM-35: past the budget the hook lets the first run of each test file the brief\'s Tests line names and ONE rerun of a file that failed earlier in the run through (its test time from the transcript, its files, failed files and rerun from the run\'s test cache log rows, the output piped away); a second rerun, a file that passed and a file the Tests line does not name are refused; under budget nothing changes', () => {
  const w = world(), tr = path.join(w.root, 'transcript.jsonl'), t = s => `2026-11-20T10:${s}Z`, cache = cacheDirOf(w.state);
  fs.mkdirSync(cache, { recursive: true });
  const row = (at, file, ok, run = 'RUN-1') => fs.appendFileSync(logFile(cache), JSON.stringify({ at: t(at), run, file, key: 'k', how: 'ran', ok, ms: 1000 }) + '\n');
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'runs', 'RUN-1.spec.json'), JSON.stringify(w.spec));
  fs.writeFileSync(w.brief, '# t\nScope: engine/lib/**, tests/**, docs\nTests: tests/a.test.mjs tests/d.test.mjs\nDone: ## DONE\n');
  fs.mkdirSync(path.join(w.wt, 'tests'), { recursive: true });
  for (const x of 'abcde') fs.writeFileSync(path.join(w.wt, 'tests', `${x}.test.mjs`), '');
  const use = (id, ts, command) => JSON.stringify({ type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } });
  const res = (id, ts, content) => JSON.stringify({ type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: /FAIL/.test(content) }] } });
  const lines = [], add = (...l) => { lines.push(...l); fs.writeFileSync(tr, lines.join('\n') + '\n'); };
  const hook = command => {
    const r = spawnSync(process.execPath, [META, 'scope', 'check', '--run', 'RUN-1', '--state', w.state],
      { input: JSON.stringify({ session_id: 'S', hook_event_name: 'PreToolUse', transcript_path: tr, ...bash(command, w.wt) }), encoding: 'utf8', windowsHide: true, env: { ...process.env, META_RUN_ID: 'RUN-1' } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason : null;
  };
  add(use('a', t('00:00'), 'norn tests run tests/a.test.mjs tests/b.test.mjs 2>&1 | tail -3'), res('a', t('01:00'), 'tests run: 2 file(s): 2 ran, 0 reused, 1 red'));
  row('00:50', 'tests/a.test.mjs', false); row('00:55', 'tests/b.test.mjs', true); row('00:55', 'tests/b.test.mjs', false, 'RUN-2');
  assert.equal(hook('norn tests run tests/b.test.mjs'), null, 'under budget: a file that passed runs as before');
  add(use('c', t('01:00'), 'norn tests run tests/c.test.mjs'), res('c', t('03:30'), 'pass tests/c.test.mjs 150.0 s'));
  row('03:25', 'tests/c.test.mjs', true);
  assert.match(hook('norn tests run tests/b.test.mjs'), /past its budget.*ONE more command passes: `norn tests run tests\/a\.test\.mjs tests\/d\.test\.mjs`/, 'a file that did not fail');
  assert.equal(hook('norn tests run tests/d.test.mjs'), null, 'named, never run');
  add(use('d', t('03:30'), 'norn tests run tests/d.test.mjs'), res('d', t('03:50'), 'tests run: 1 file(s): 1 ran, 0 reused'));
  row('03:45', 'tests/d.test.mjs', true);
  assert.match(hook('norn tests run tests/b.test.mjs'), /past its budget.*`norn tests run tests\/a\.test\.mjs` \(the one rerun/, 'tests/b.test.mjs is still refused (it passed)');
  assert.match(hook('norn tests run tests/d.test.mjs'), /past its budget/, 'a named file runs once');
  assert.equal(hook('norn tests run tests/a.test.mjs'), null, 'after d\'s row the rerun of a.test.mjs still passes');
  add(use('r', t('04:00'), 'norn tests run tests/a.test.mjs | tail -1'), res('r', t('05:00'), 'tests run: 1 file(s): 1 ran, 0 reused'));
  row('04:50', 'tests/a.test.mjs', true);
  assert.match(hook('norn tests run tests/a.test.mjs'), /past its budget.*one rerun of a file that failed earlier in this run is spent/, 'a second rerun');
  // RM-35 page-row: the run's one `--page` command passes past the budget until the log holds a page row of the run (testsHook hands pages on)
  assert.equal(hook('norn tests run --page tests/e.test.mjs'), null, 'the one --page command, rerun spent');
  fs.appendFileSync(logFile(cache), JSON.stringify({ at: t('05:30'), run: 'RUN-1', file: 'tests/e.test.mjs', key: 'k', how: 'ran', ok: true, ms: 1000, page: true }) + '\n');
  assert.match(hook('norn tests run --page tests/e.test.mjs'), /past its budget/, 'a second --page');
  // a brief with no test file in its Tests line: as before (only the rerun, here spent)
  fs.writeFileSync(w.brief, '# t\nScope: engine/lib/**, tests/**, docs\nTests: the budget, plainly\nDone: ## DONE\n');
  const why = hook('norn tests run tests/e.test.mjs');
  assert.match(why, /past its budget.*one rerun of a file that failed earlier in this run is spent\. GitHub CI/, 'a brief with no test file in its Tests line behaves as before');
  assert.doesNotMatch(why, /ONE more command/);
});

test('TEST-GOVERNANCE S1 + test-diet S1 + RM-a-90: the launch installs the hook alone (shell tools) when the scope guard is off - with a free policy.tests too (the kill refusal); the Settings rows', () => {
  const w = world(), f = policy => { const p = path.join(w.root, `p-${Object.keys(policy).join('')}.json`); fs.writeFileSync(p, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: w.root.replace(/\\/g, '/'), policy })); return p; };
  const s = scopeOfLaunch({ ...w.spec, executor: 'claude', ctx_from: f({ dod: { scope: 'off' } }) });
  assert.deepEqual(s, { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [scopeHookOf({ state: w.state })] }] } });
  assert.deepEqual(scopeOfLaunch({ ...w.spec, executor: 'claude', ctx_from: f({ tests: { mode: 'changed', run_budget_min: 0, browser: 'allow', full_suite: 'allow' } }) }), s, 'a free policy.tests: the hook still refuses a tree kill');
  assert.ok(scopeOfLaunch({ ...w.spec, executor: 'claude', ctx_from: f({ tests: { full_suite: 'allow' } }) }), 'the light / budget / browser defaults still need the hook');
  assert.equal(scopeOfLaunch({ ...w.spec, executor: 'claude', mode: 'read-only' }), undefined);
  assert.deepEqual(withDefaults({}).policy.tests, { mode: 'light', run_budget_min: 3, browser: 'ci', full_suite: 'deny' });
  for (const k of ['mode', 'run_budget_min', 'browser']) assert.equal(sectionOf(SETTINGS.find(r => r.key === 'policy.tests.' + k)).join('/'), 'agents/rounds', k);
  const row = SETTINGS.find(r => r.key === 'policy.tests.full_suite');
  assert.deepEqual([row.type, row.options, row.recommended, sectionOf(row).join('/')], ['enum', ['deny', 'allow'], 'deny', 'agents/rounds']);
  assert.match(row.help, /runs in CI/);
});

test('the run feed: the adapter poll plus the run refusals, both cursor keys carried', async () => {
  const w = world();
  fs.mkdirSync(path.dirname(refusalsFile(w.state)), { recursive: true });
  fs.writeFileSync(refusalsFile(w.state), JSON.stringify({ at: '2026-11-14T00:00:00Z', run: 'RUN-1', tool: 'Write', target: 'C:/c/x', why: 'outside' }) + '\n');
  const r = (await withRefusals({ events: [{ kind: 'tool', at: { transcript: 10 } }], cursor: { transcript: 10 } }, w.state, 'RUN-1', { scope: 0 }));
  assert.deepEqual(r.events.map(e => e.kind), ['tool', 'error']);
  assert.deepEqual(r.events[0].at, { scope: 0, transcript: 10 });
  assert.equal(r.events[1].at.transcript, 10);
  assert.ok(r.cursor.scope > 0 && r.cursor.transcript === 10);
  assert.equal((await withRefusals({ events: [], cursor: { transcript: 10 } }, w.state, 'RUN-1', r.cursor)).events.length, 0);
});

const WIN = process.platform === 'win32', ONE = WIN ? /taskkill \/PID <windows pid> \/F/ : /end that one process with `kill <pid>`$/;
// RM-a-90 (MAIL-a-470): Git Bash `kill <pid>` on a native process and `taskkill /T` end every process whose RECORDED parent is the pid -
// Windows never re-checks it, so a reused pid took live supervisors. The hook refuses both in every run and names the one-process form.
test('RM-a-90: a worker\'s Git Bash kill <pid> and any taskkill /T are refused with the safe form; one-process kills, job specs and look-alikes pass', () => {
  const sh = (command, tool = 'Bash') => killCheck({ tool_name: tool, tool_input: { command }, cwd: '.' });
  // elsewhere kill <pid> ends that one process, and it is what the refusal names
  for (const cmd of ['kill 1234', 'kill -9 $PID', 'kill -TERM 99', '/usr/bin/kill 5', 'sleep 1; kill $!', 'bash -c "kill 77"', 'nohup kill 5', 'for p in 1 2; do kill $p; done', 'ps | awk "{print \\$1}" | xargs kill -9'])
    if (WIN) refusedBy(sh(cmd), ONE); else assert.equal(sh(cmd), null, cmd);
  for (const cmd of ['taskkill /PID 5 /T /F', 'taskkill //PID 5 //T //F', 'taskkill.exe /f /t /pid 5', 'cmd /c taskkill /pid 5 /t'])
    refusedBy(sh(cmd), ONE);
  refusedBy(sh('taskkill /T /F /PID 5', 'PowerShell'), /one process/);
  refusedBy(sh('powershell -Command "taskkill /PID 5 /T /F"'), /taskkill/);
  for (const cmd of ['taskkill /PID 5 /F', 'taskkill //PID 5 //F', 'kill %1', 'kill -l', 'kill -0 123', 'echo kill 5', 'git log --grep kill', 'grep -n "taskkill /T" a.mjs', 'cat >> NOTES.md <<\'EOF\'\nkill 5 was refused\nEOF'])
    assert.equal(sh(cmd), null, cmd);
  assert.equal(sh('kill 123', 'PowerShell'), null, 'PowerShell kill = Stop-Process: one process');
  assert.equal(killCheck({ tool_name: 'Edit', tool_input: { file_path: 'kill 5' } }), null);
});

test('a kill by name is refused: it ends every process of that name, Norn\'s supervisors and the owner\'s programs too; one process by its pid passes', () => {
  const ask = tool => command => killCheck({ tool_name: tool, tool_input: { command }, cwd: '.' }), named = /by name ends every process of that name on this machine: .*one/;
  table(ask('Bash'), [[named, 'taskkill //F //IM node.exe', 'taskkill //fi "imagename eq node.exe" //f', 'pkill node', 'pkill -f "node server.mjs"', 'killall node', 'cmd //c "taskkill /im node.exe /f"', 'powershell -c "Stop-Process -Name node"', 'N=node.exe; taskkill //IM $N'],
    [null, 'taskkill //PID 5 //F', 'pgrep node', 'tasklist //FI "IMAGENAME eq node.exe"', 'grep -rn pkill .', 'echo pkill node', 'taskkill //PID $(cat /proc/$!/winpid) //F']]);
  table(ask('PowerShell'), [[named, 'taskkill /F /IM node.exe', 'Stop-Process -Name node -Force', 'spps -n node', 'kill -Name node', 'Stop-Process -ProcessName node', 'Get-Process node | Stop-Process -Force', 'Get-Process | Where-Object Path -like "*x*" | Stop-Process', '$p = Get-Process node; Stop-Process $p'],
    [null, 'Stop-Process -Id 5', 'Stop-Process 5 -Force', 'kill 5', 'Get-Process -Id 5 | Stop-Process', 'Get-Process node', 'Get-Process node; Stop-Process -Id 5', '$p = Start-Process node -PassThru; Stop-Process -Id $p.Id']]);
});

test('RM-a-90: the hook refuses a tree kill even where the scope guard and policy.tests have nothing to say, and records it', () => {
  const w = world();
  fs.mkdirSync(path.join(w.state, 'runs'), { recursive: true });
  const p = path.join(w.root, 'free.json');
  fs.writeFileSync(p, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: w.root.replace(/\\/g, '/'), policy: { dod: { scope: 'off' }, tests: { mode: 'changed', run_budget_min: 0, browser: 'allow', full_suite: 'allow' } } }));
  fs.writeFileSync(path.join(w.state, 'runs', 'RUN-1.spec.json'), JSON.stringify({ ...w.spec, ctx_from: p }));
  const r = scopeCheck({ state: w.state, run: 'RUN-1', payload: { tool_name: 'Bash', tool_input: { command: 'taskkill //PID 4242 //T' }, cwd: w.wt } });
  assert.match(r.deny, /taskkill \/T ends every process/);
  assert.equal(scopeCheck({ state: w.state, run: 'RUN-1', payload: { tool_name: 'Bash', tool_input: { command: 'taskkill //PID 4242 //F' }, cwd: w.wt } }).deny, null);
  assert.match(refusals(w.state).at(-1).why, /taskkill/);
});
