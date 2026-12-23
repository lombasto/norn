// doc-findings-view H4a (PLAN-HOMES s.4): a project's own hook rules, <project folder>/rules/hooks/PH-<name>.json - path, command and
// content rules, each hit and miss through the real scopeCheck; commands read per segment (bash -c, cmd /c, env and the other wrappers);
// watch records and passes; a bad rule file fails closed naming the file; every refusal row carries its rule; the needles in the scope file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { runs, shell } from '../engine/lib/shelltext.mjs';
import { HOOK_RULES, hookRules, ruleHook, commandsOf, scopeCheck, refusals, writeScopeFile, scopeFile, refusalFeed } from '../engine/lib/scope.mjs';

const bash = (command, tool = 'Bash') => ({ tool_name: tool, tool_input: { command } });
const STASH = { id: 'PH-no-stash', on: 'command', mode: 'on', rule: 'D-no-stash', program: 'git', args: '^((-C|-c)\\s+\\S+\\s+|-\\S+\\s+)*stash(\\s|$)', needles: ['stash'],
  say: 'git stash is refused (CLAUDE.md, Git)', explain: 'git stash in any segment',
  fixture: { hit: [bash('git stash'), bash('git stash pop'), bash('bash -c "git stash"')], miss: [bash('git status'), bash('git log --grep stash')] } };
const LOCK = { id: 'PH-no-lock', on: 'path', mode: 'on', rule: 'D-lock', paths: ['**/*.lock', 'secrets/**'], needles: ['.lock', 'secrets'], say: 'lock files and secrets/ are written by their tools only', explain: 'a path rule',
  fixture: { hit: [{ tool_name: 'Edit', tool_input: { file_path: 'a/b.lock' } }], miss: [{ tool_name: 'Edit', tool_input: { file_path: 'a/b.mjs' } }] } };
const GUI = { id: 'PH-no-gui', on: 'content', mode: 'on', rule: 'D-gui', pattern: '\\bpyautogui\\b', paths: ['**/*.py'], needles: ['pyautogui'], say: 'no pyautogui in this project\'s code', explain: 'a content rule',
  fixture: { hit: [{ tool_name: 'Write', tool_input: { file_path: 'x.py', content: 'import pyautogui\n' } }], miss: [{ tool_name: 'Write', tool_input: { file_path: 'x.md', content: 'import pyautogui\n' } }] } };

/** a run whose project folder holds the given rule files (name -> object | raw text); its policy (default: the scope guard off) */
function world(files, policy = {}) {
  const root = mkTmp('meta-scoperules-'), wt = path.join(root, 'wt'), proj = path.join(root, 'proj'), state = path.join(root, 'state');
  for (const d of [wt, path.join(proj, 'rules', 'hooks'), path.join(state, 'runs')]) fs.mkdirSync(d, { recursive: true });
  const pj = path.join(proj, 'project.json');
  fs.writeFileSync(pj, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: wt.replace(/\\/g, '/'), policy }));
  for (const [n, j] of Object.entries(files)) fs.writeFileSync(path.join(proj, 'rules', 'hooks', n), typeof j === 'string' ? j : JSON.stringify(j));
  const spec = { run: 'RUN-1', lane: 'demo', kind: 'run', worktree: wt, brief: '-', state, ctx_from: pj };
  fs.writeFileSync(path.join(state, 'runs', 'RUN-1.spec.json'), JSON.stringify(spec));
  const check = payload => scopeCheck({ state, run: 'RUN-1', payload: { cwd: wt, ...payload } });
  return { root, wt, proj, state, spec, check };
}
const file = (tool, file_path, more = {}) => ({ tool_name: tool, tool_input: { file_path, ...more } });

test('commandsOf: every command of a line - segments, env and the WRAP words stripped, bash -c / powershell -Command / cmd /c read again', () => {
  const heads = c => commandsOf(c).map(ws => ws.join(' '));
  assert.deepEqual(heads('git status && git stash; echo x | tail -1'), ['git status', 'git stash', 'echo x', 'tail -1']);
  assert.deepEqual(heads('env A=1 sudo git stash pop'), ['git stash pop']);
  assert.deepEqual(heads('bash -c "cd x && git stash"'), ['cd x', 'git stash']);
  assert.deepEqual(heads('cmd /c git stash list'), ['git stash list']);
  assert.deepEqual(heads('powershell -Command "git stash"'), ['git stash']);
});
// [a text, the commands it runs in their order, each as its words]. The reader follows the shell, not a pattern: a command it misses is one the hook never judges
const reads = (ps, rows) => { for (const [text, want] of rows) assert.equal(commandsOf(text, ps).map(ws => ws.join(' ')).join(' / '), want, text); };
test('commandsOf: a Bash line in every layout bash takes: quotes, $(...), arithmetic, blocks, case, functions, redirections, heredocs, wrappers, inner shells; text no shell takes hides nothing', () => {
  reads(false, [
    // words, comments, lines that go on
    ['a b # c; d\ne \\\n f', 'a b / e f'], ['a#b; c', 'a#b / c'], ['a &\\\n& b |\\\n| c', 'a / b / c'], ['a\r\nb \\\r\n c', 'a / b c'], ['a "b\nc" d\ne', 'a b\nc d / e'],
    // quotes
    ['a \'b;c\' "d\\"e;f" g\\ h $\'i;j\' $"k;l" "$\'m;"; n', 'a b;c d"e;f g h i;j k;l $\'m; / n'], ['a it\u2019s; b', 'a it\u2019s / b'], ['a \'\'; b ""', 'a  / b '],
    // what stands in a word
    ['a `b` "`c \\`d\\``" $(e $(f)) "${X:-$(g \'}\')}" \'$(h)\' ${Y:-"i;"}; j', 'b / d / c $(d) / f / e $(f) / g } / a $(b) $(c $(d)) $(e $(f)) ${X:-$(g \'}\')} $(h) ${Y:-"i;"} / j'],
    ['a "${X:-it\'s}"; b "${Y:-\'}\'}"; c "${Z:-it\'s}"; d ${X:-it\'s; e}; f\'}; g', 'a ${X:-it\'s} / b ${Y:-\'}\'} / c ${Z:-it\'s} / d ${X:-it\'s; e}; f\'} / g'], ['a $(b # c)\n) d; e', 'b / a $(b) d / e'],
    ['a "$(b "c)" \')\')"; d', 'b c) ) / a $(b c) )) / d'],
    // arithmetic
    ['((a<<1)) && b $((1<<$(c))) "$((2<<`d`))" $[3] ${#e} ${f[1]}; for ((i=0; i<3; i++)); do g; done\nh', '(( / c / d / b $ $ $[3] ${#e} ${f[1]} / g / h'], ['((a) | b); c', 'a / b / c'], ['if ((a)) then b; fi; c', '(( / b / c'],
    // blocks
    ['if a; then b; elif c; then d; else e; fi; while f; do g; done; until h; do i; done', 'a / b / c / d / e / f / g / h / i'],
    ['for x in j $(k); do l; done; select y in m; do n; done; { o; } && (p) | q; ! r; time s', 'k / l / n / o / p / q / r / s'],
    ['if (a) then { b; } elif [[ c || d ]] then (e) else f fi; g; fi; { { h; } }; for x in 1; do if i; then j; fi done; while ((k)) do l; done; time -p { m; }; n', 'a / b / [[ c d ]] / e / f fi / g / h / i / j / (( / l / m / n'],
    ['for x in a; { b; } && c', 'b / c'], ['for ((;;)) { a; }; b', 'a / b'], ['coproc N { a; }; b; coproc M ( c ); coproc O while d; do e; done; coproc f g; h', 'a / b / c / d / e / f g / h'], ['a && {\n b\n} ; c', 'a / b / c'],
    ['if a\nthen b\nfi | c', 'a / b / c'], ['time -- a; time -p -- b; time; c', 'a / b / c'],
    ['[[ a =~ (b|c) && d ]] && e; [ f ] || g; [[ h\n&& i ]]; j; [[ k # it\'s\n]]; l; [[ $(m) < n ]]; o', '[[ a =~ b c d ]] / e / [ f ] / g / [[ h i ]] / j / [[ k ]] / l / m / [[ $(m) ]] / o'],
    // a case: its patterns are no commands
    ['case $x in a|b) c ;; (d) e ;& *) f; g ;;& h) (i) esac; j; case k in l) m; esac; n', 'c / e / f / g / i / j / m / n'], ['case x in esac; a', 'a'], ['case $(a) in b) c;; $(d)) e;; esac; f', 'a / c / d / e / f'],
    ['x="kill 1"; case $x in\nkill|git) a;; esac', 'a'],
    // words of the shell that are words of a command
    ['a ]] b; c { d }; e [[ f; g if then; h done', 'a ]] b / c { d } / e [[ f / g if then / h done'], ['a case x in y', 'a case x in y'],
    // functions
    ['f() { a; }; function g { b; }; function h() { c; }; k () (d); f; l; { m; }', 'f / a / l / m / b / c / d'], ['function f\n{ a; }\ng ( )\n{ b; }; c', 'c / a / b'], ['f() if a; then b; fi; c', 'c / a / b'],
    // redirections, process substitution
    ['a > b 2>&1 < c &> d; e <<< "$(f)" <(g; h) > >(i); {n}> j k 3<> l; m >| n', 'a / f / g / h / i / e $($) / k / m / $\u2026'], ['> a b; c', 'b / c'], ['a 2>&1 | b >&2 & c', 'a / b / c'],
    // heredocs
    ['cat <<-\'A\' <<B && c\n\ta; b\n\tA\n$(d) `e` \\$(x) "\nB\nf', 'd / e / cat / c / f'], ['x=$(cat <<EOF\nit\'s\nEOF\n); a; y=$(cat <<EOF\nb\nEOF)\nc', 'cat / a / cat / c'], ['cat <<A $(\nb\n)\nc; d\nA\ne', 'b / cat $(b) / e'],
    ['echo "$(a <<\'X\'\nb)\nX\n)"; c', 'a / echo $(a) / c / b $'], ['cat <<\\A\n$(b)\nA\nc', 'cat / c'], ['bash <<A\nb\nA\nc', 'bash / c / b'], ['cat <<A | bash\nb "c;d"\nA\ne', 'cat / bash / e / b c;d'],
    // wrappers, an inner shell, a variable that holds the program, one that nobody can tell
    ['nohup nice -n 5 timeout -k 5 60 a; X=1 exec -a n b; ls | xargs -n 1 c; command d; stdbuf -o L f; sudo -u g -E h; env -i Y=1 i; busybox j', 'a / b / ls / c $(xargs) / d / f / h / i / j'],
    ['ionice -c 2 l; doas -u m n; setsid winpty o; builtin p; time -f x q; timeout --signal KILL 60 r; \\time -o x s', 'l / n / o / p / q / r / s'], ['X+=1 a; A[0]=1 b; A[x==1]=2 c; D=(e f); g', 'a / b / c / e f / g'],
    ['C="a b"; $C c; $C; $D e f; $(g) h', 'a b c / a b / $D e f / e f / g / $(g) h / h'], ['"a"/b/c.exe d; \\e', 'a/b/c.exe d / e'],
    ['sh -c \'a; b\' c; cmd //c "d & e"; eval "f; g" h; bash <<< "i"; bash <<\'EOF\'\nj; $(k)\nEOF\nl; bash -lc "m"; bash n.sh', 'a / b c / d / e / eval f; g h / f / g h / bash / bash / l / m / bash n.sh / i / j / k / $(k)'],
    ['bash -c "x=$(a \'#\'); b"; eval "x=$(c "it\'s"); d"; bash -c "x=${Y:-it\'s}; e"; bash -c "x=$((1 + 2)); f"', 'a # / b / c it\'s / eval x=$(c it\'s); d / d / e / f'],
    ['a {b,c}/{d,e} "{f,g}" {h} {i,j', 'a b/d b/e c/d c/e {f,g} {h} {i,j'], ['a && b || c & d |& e; f;', 'a / b / c / d / e / f'],
    ['trap "a; b" EXIT; alias c="d e"; trap - INT; f', 'trap a; b EXIT / alias c=d e / trap - INT / f / a / b / d e $@'],
    // no shell takes these, and nothing in them may hide what stands behind
    ['& a; ) b } c', 'a / $ / b } c'], ['{ echo }; a; }; b', 'echo } / a / b'], ['a ) b; c', 'a $ / b / c'], ['if a; b', 'a / b'], ['a "b; c', 'a b; c'], ['a $(b', 'b / a $(b)'], ['a ${b; c', 'a ${b; c'], ['case a in b', ''],
    ['a <<', 'a'], ['a <<A\nb', 'a / b'], ['a \\', 'a '], ['((a', 'a'], ['[[ a', '[[ a'], ['fi; done; a', 'fi / done / a'], ['a; } b', 'a / } b']]);
  // cmd has quotes and words of its own
  reads(false, [
    ['cmd //c "echo it\'s & a # b & c"', 'echo it\'s / a # b / c'], ['cmd //c "if exist a (b) else @c /d"', 'b / exist a (b) else c /d / a (b) else c /d / (b) else c /d / else c /d / c /d / /d'],
    ['cmd /c "echo a^&b & c %X% %i"', 'echo a&b / c ${env:X} $i'], ['cmd /c "for %i in (a) do b %i & call c & start /b d"', 'a / (a) do b $i / do b $i / b $i / $i / call c / c / start /b d / /b d / d'],
    ['cmd <<\'EOF\'\n@echo off\na `b\nEOF', 'cmd / echo off / a `b']]);
});
test('commandsOf: a PowerShell line in every layout PowerShell takes: its escapes and quotes, $(...) in a string, blocks, functions, here-strings, what stands behind an = or in a @{...}', () => {
  reads(true, [
    // words
    ['a \'it\'\'s;\' "b ""c;"" `"d;" `; e; f', 'a it\'s; b "c;" "d; ; e / f'], ['<# a\n #> b # c\nd `\n e; f#g', 'b / d e / f#g'], ['a \u2018b;\u2019 \u201cc;\u201d \u2013d; e', 'a b; c; -d / e'], ['a\u0085b; c', 'a b / c'],
    ['a -b:c,d @e; f', 'a -b:c,d @e / f'], ['a b,\nc; d', 'a b, c / d'], ['& a b; & "c d" e; . ./f.ps1; $g h', 'a b / c d e / ./f.ps1 / $g h / h'],
    // what stands in a word
    ['a (b (c d)) "$(e)"; $f.g(h); i', 'c d / b (c d) / e / a (b $(c d)) $(e) / h / $f.g(h) / i'], ['"$(a "`" ; b ; c `"")"; d', 'a  / b / c  / $($) / d'], ['"$(a ""b""; c)"; d', 'a b / c / $($) / d'],
    ['a "${b}$c.d$(e)" ${f g}; h', 'e / a ${b}$c.d$(e) ${f g} / h'],
    // blocks in every layout
    ['if ($a) { b } elseif (c) { d } else { e }; foreach ($x in f) { g }; try { h } catch { i } finally { j }', '$a / b / ($a) / c / d / (c) / e / f / g / ($x in f) / h / i / j'],
    ['do { k } while (l); switch (m) { 1 { n } default { o } }; p', 'k / l / m / n / o / 1 default / (m) / p / n / o'], ['if(a){b}else{c}\ntry{d}catch{e}; f', 'a / b / (a) / c / d / e / f'],
    ['if (a)\n{\nb\n}\nelse\n{ c }\nd', 'a / b / (a) / c / d'], ['while (a) { b } c', 'a / b / (a) / c'], ['do { a } until (b) c', 'a / b / c'], ['for ($i = 0; $i -lt 3; $i++) { a } b', '0 / $i -lt 3 / $i++ / a / ($) / b'],
    ['foreach ($x in a b) { c } d', 'a b / c / ($x in a b) / d'], ['foreach\n($x\nin a) { b } c', 'a / b / ($x in a) / c'], [':o while (a) { b } c', 'a / b / (a) / c'],
    ['try { a } catch [System.Exception], [X] { b } c', 'a / b / [System.Exception], [X] / c'], ['switch -regex (a) { b { c } } d', 'a / c / b / (a) / d / c'], ['$x = if (a) { b } c', 'a / b / c'],
    ['trap { a } b', 'a / trap / b / a'], ['class K { [int] m() { a } } b', 'a / [int] m ($) / class K / b / a / [int] m ($) / a'], ['data { a } b', 'a / data / b / a'],
    ['begin { a } process { b } end { c }', 'a / begin / b / process / c / end'], ['function f { param ($a) b }; filter g($x) { c }; function h() { process { d } }; F; e', '$x / F / $a / b / e / $x / c / d / process'],
    ['function f\n{ a } b', 'b / a'], ['function\nf { a }; b', 'b / a'], ['function f($a, $b = (c)) { d } e', 'c / e / c / d'], ['param($a)\nb', '$a / b'],
    ['[CmdletBinding()] param([int]$a = (b)) c', 'b / [CmdletBinding($)] / c'],
    // here-strings
    ['a @"\n"b"; c $(d)\n"@ e; f @\'\n$(g)\n\'@; h', 'd / a "b"; c $(d) e / f $(g) / h'],
    // pipes
    ['a |\n b\n| c && d || e', 'a / b / c / d / e'], ['a | ForEach-Object { b $_ } | c; Start-Job { d }; & { e } f; . { g }; h', 'a / b $_ / ForEach-Object / c / d / Start-Job / e / f / g / . / h / d'],
    // assignments: what stands behind the = runs
    ['$x = a b; $y = \'c d\'; $z = { e }; $w = (f); [int]$v = g; h', 'a b / e / f / g / h / e'],
    ['$a, $b = c d; $env:X = e; $x.y = f; $h["a=b"] = g; ($i, $j) = k; $l[(m)] += n; $o++; p', 'c d / e / f / g / $i, $j / $j / k / m / n / $o++ / p'], ['[ValidateSet(\'a\', \'b\')] $x = c d', 'a, b / c d'],
    ['$x = $y = a b', 'a b'], ['$x = @{ a = b c; d = e }; f', 'b c / a = b c / e / d = e / f'], ['@{\n a = b\n c = d e\n}\nf', 'b / a = b / d e / c = d e / @ / f'],
    // redirections
    ['a > b 2>&1 *> c; d < e; f', 'a / d < e / f'], ['a b>c; d', 'a b>c / d'],
    // the shell's own words
    ['return a; exit; throw b; c', 'a / b / c'], ['$a -eq b; $c++; "d"; e', '$a -eq b / b / $c++ / d / e'], ['@(a; b) | c', 'a / b / @($) / c'],
    // an inner shell
    ['iex "a; b"; cmd /c "c & d"; powershell -Command "e; f"; powershell { g }; h', 'iex a; b / a / b / c / d / e / f / g / powershell / h / g'], ['bash -c "a; b"; c', 'a / b / c'],
    ['Set-Alias a b; New-Alias c d', 'Set-Alias a b / New-Alias c d / a @args / b @args / c @args / d @args'],
    // no PowerShell takes these
    ['function { a }; b }; c', 'a / b $ / c'], ['a ) b', 'a $ / b'], ['if (a', 'a / (a)'], ['a "b; c', 'a b; c'], ['a \'b; c', 'a b; c'], ['a {b', 'b / a / b'], ['@"\na', '@\na'], ['<# a', '<# a'], ['foreach', ''], ['$x =', ''],
    ['function', 'function']]);
});

test('the walk of a line ends whatever its functions, traps, aliases and loops come back to, and what stands in them is still seen', () => {
  const MOST = 20_000, cwd = mkTmp('scope-walk-');
  const walk = (text, ps = false) => { const it = runs(text, shell({ cwd, ps })), seen = new Set(); let n = 0; for (let x = it.next(); !x.done && n < MOST; x = it.next()) { n++; seen.add(x.value.name); } return { n, seen }; };
  const many = `f() { ${'f; '.repeat(20)}}; f`, loops = 'abcde'.split('').reduce((inner, k) => `for ${k} in 1 2; do ( ${inner} ); cd x; done`, 'rm y');
  for (const c of ['f() { trap f EXIT; rm y; }; f', 'f() { alias x=f; rm y; }; f', 'f() { g() ( f; rm y; ); }; f', `x='trap "$y" EXIT; rm y'; y='trap "$x" EXIT'; trap "$x" EXIT`, `${many}; g() { rm y; }; g`, loops]) {
    const { n, seen } = walk(c);
    assert.ok(n < MOST, `${n} commands: ${c}`);
    assert.ok(seen.has('rm'), c);
  }
  assert.ok(walk('function f { trap { f }; Remove-Item y }; f', true).seen.has('remove-item'));
  for (const c of ['function name\\', 'name\\']) for (const ps of [false, true]) assert.ok(walk(c, ps).n < 3, c);   // a text that ends in a sign that wants one more
});

test('a command rule: git stash in any segment and behind any wrapper is refused with its say and recorded with its rule; look-alikes pass', () => {
  const w = world({ 'PH-no-stash.json': STASH });
  for (const c of ['git stash', 'git stash pop', 'bash -c "git stash"', 'env GIT_X=1 git stash push -m wip', 'cmd /c git stash', 'git status && git stash', 'git -C ../x stash list', 'nohup git stash']) {
    const r = w.check(bash(c));
    assert.equal(r.deny, 'Norn refused this Bash call: git stash is refused (CLAUDE.md, Git).', c);
  }
  for (const tool of ['PowerShell', 'Monitor']) assert.match(w.check(bash('git stash', tool)).deny ?? '', new RegExp(`^Norn refused this ${tool} call`));
  for (const c of ['git status', 'git log --grep stash', 'echo git stash', 'grep -n stash a.mjs', 'git commit -m "no stash here"']) assert.equal(w.check(bash(c)).deny, null, c);
  const rs = refusals(w.state);
  assert.equal(rs.length, 10);
  for (const r of rs) { assert.equal(r.rule, 'PH-no-stash'); assert.equal(r.watch, undefined); assert.equal(r.lane, 'demo'); }
});

test('a path rule: an Edit / Write / NotebookEdit of a matching file (globs from the worktree) is refused; other files and other tools pass', () => {
  const w = world({ 'PH-no-lock.json': LOCK });
  assert.match(w.check(file('Edit', 'pkg/yarn.lock')).deny ?? '', /lock files and secrets/);
  assert.match(w.check(file('Write', path.join(w.wt, 'secrets', 'key.txt'))).deny ?? '', /secrets/);
  assert.match(w.check({ tool_name: 'NotebookEdit', tool_input: { notebook_path: 'secrets/n.ipynb' } }).deny ?? '', /secrets/);
  for (const p of [file('Edit', 'pkg/yarn.mjs'), file('Edit', path.join(w.root, 'other', 'a.lock')), bash('cat secrets/key.txt')]) assert.equal(w.check(p).deny, null, JSON.stringify(p));
  assert.deepEqual(refusals(w.state).map(r => r.rule), ['PH-no-lock', 'PH-no-lock', 'PH-no-lock']);
});

test('a content rule: the text written (Write content, Edit new_string) matching its pattern in its paths is refused; elsewhere or other text passes', () => {
  const w = world({ 'PH-no-gui.json': GUI });
  assert.match(w.check(file('Write', 'tools/click.py', { content: 'import pyautogui\npyautogui.click()\n' })).deny ?? '', /no pyautogui/);
  assert.match(w.check(file('Edit', 'tools/click.py', { old_string: 'x', new_string: 'import pyautogui' })).deny ?? '', /no pyautogui/);
  assert.equal(w.check(file('Write', 'docs/click.md', { content: 'import pyautogui' })).deny, null, 'outside its paths');
  assert.equal(w.check(file('Write', 'tools/click.py', { content: 'import os' })).deny, null, 'no match');
  assert.equal(w.check(file('Write', 'tools/click.py', { content: 'import pyautoguide' })).deny, null, 'a needle, but no pattern match');
});

test('mode watch: the would-be refusal is recorded with watch: true and its rule, and the call passes; an on rule that also hits wins', () => {
  const w = world({ 'PH-no-stash.json': { ...STASH, mode: 'watch' } });
  assert.equal(w.check(bash('git stash')).deny, null);
  const r = refusals(w.state).at(-1);
  assert.deepEqual([r.rule, r.watch, r.target], ['PH-no-stash', true, 'git stash']);
  assert.equal(w.check(bash('git status')).deny, null);
  assert.equal(refusals(w.state).length, 1, 'a miss records nothing');
  const both = world({ 'PH-a-watch.json': { ...STASH, id: 'PH-a-watch', mode: 'watch' }, 'PH-no-stash.json': STASH });
  assert.match(both.check(bash('git stash')).deny ?? '', /refused/);
  assert.equal(refusals(both.state).at(-1).rule, 'PH-no-stash');
  assert.deepEqual(ruleHook(bash('git stash'), hookRules(w.proj), w.wt), { rule: 'PH-no-stash', why: STASH.say, watch: true });
});

test('the run feed says a watch row would have refused, and names the rule of each row', async () => {
  const w = world({ 'PH-no-stash.json': { ...STASH, mode: 'watch' } });
  w.check(bash('git stash'));
  const f = await refusalFeed(w.state, 'RUN-1', {});
  assert.match(f.events[0].summary, /^Norn would have refused \(watch\) \(PH-no-stash\): git stash is refused/);
});

test('a bad rule file fails closed: every call the earlier links pass is refused, naming the file and what is wrong (parse, schema, its own fixture)', () => {
  const cases = {
    'PH-torn.json': [/PH-torn\.json/, '{ torn'],
    'PH-mode.json': [/PH-mode\.json \(mode must be on \| watch\)/, { ...STASH, id: 'PH-mode', mode: 'maybe' }],
    'PH-id.json': [/PH-id\.json \(id "PH-no-stash" is not its file name PH-id\)/, STASH],
    'PH-needle.json': [/needles must be/, { ...STASH, id: 'PH-needle', needles: [] }],
    'PH-regex.json': [/a command rule needs program/, { ...STASH, id: 'PH-regex', args: '(' }],
    'PH-fixture.json': [/PH-fixture\.json \(fixture: hit .*git stash pop.* does not hit/, { ...STASH, id: 'PH-fixture', args: '^stash$' }],
    'PH-miss.json': [/fixture: miss .*git log --grep stash.* hits/, { ...STASH, id: 'PH-miss', args: 'stash' }],
    'PH-noneedle.json': [/fixture: hit .* does not hit/, { ...STASH, id: 'PH-noneedle', needles: ['pop'] }],
  };
  for (const [name, [re, body]] of Object.entries(cases)) {
    const w = world({ [name]: body });
    const r = w.check(bash('echo hello'));
    assert.match(r.deny ?? '', /^Norn refused this Bash call: Norn's scope hook cannot load this project's hook rule /, name);
    assert.match(r.deny, re, name);
    assert.match(r.deny, new RegExp(w.proj.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the full path');
    assert.equal(refusals(w.state).at(-1).rule, 'H-rule-bad');
    assert.throws(() => hookRules(w.proj), e => e.ruleFile.endsWith(name), name);
  }
  // a built-in refusal comes first; no rules folder at all = no rules
  const w = world({ 'PH-torn.json': '{ torn' });
  assert.match(w.check(bash('taskkill //PID 4242 //T')).deny ?? '', /taskkill \/T ends/);
  assert.equal(refusals(w.state).at(-1).rule, 'H-tree-kill');
  assert.deepEqual(hookRules(path.join(w.root, 'nowhere')), []);
  assert.deepEqual(hookRules(null), []);
  const other = world({ 'README.md': 'not a rule', 'PH-x.json.bak': '{ torn' });
  assert.equal(other.check(bash('git stash')).deny, null, 'only PH-*.json files are rules');
});

test('every refusal row carries a rule: a built-in HOOK_RULES id or the PH- file id', () => {
  const w = world({ 'PH-no-stash.json': STASH, 'PH-no-lock.json': LOCK }, { dod: { scope: 'on' } });
  for (const p of [bash('git stash'), bash('git push --force'), bash('pkill node'), bash('node --test tests/a.test.mjs'), file('Write', 'a.lock')]) w.check(p);
  const rs = refusals(w.state);
  assert.deepEqual(rs.map(r => r.rule), ['PH-no-stash', 'H-push-force', 'H-tree-kill', 'H-tests-direct', 'PH-no-lock']);
  for (const r of rs) assert.ok(HOOK_RULES[r.rule] || /^PH-/.test(r.rule), r.rule);
});

test('writeScopeFile: the needles of the loaded rules, lowercased and once each; null when a rule file does not load; [] with none', () => {
  const read = w => { writeScopeFile(w.state, 'RUN-1', w.spec); return JSON.parse(fs.readFileSync(scopeFile(w.state, 'RUN-1'), 'utf8')).needles; };
  assert.deepEqual(read(world({ 'PH-no-stash.json': { ...STASH, needles: ['Stash', 'stash'] }, 'PH-no-lock.json': LOCK })).sort(), ['.lock', 'secrets', 'stash']);
  assert.equal(read(world({ 'PH-torn.json': '{ torn' })), null);
  assert.deepEqual(read(world({})), []);
  const bare = world({});
  assert.deepEqual(read({ ...bare, spec: { ...bare.spec, ctx_from: undefined } }), [], 'a spec with no project file: no project rules');
});
