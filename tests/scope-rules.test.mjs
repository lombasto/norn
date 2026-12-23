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
  assert.match(w.check(bash('git stash', 'PowerShell')).deny ?? '', /^Norn refused this PowerShell call/);
  for (const c of ['git status', 'git log --grep stash', 'echo git stash', 'grep -n stash a.mjs', 'git commit -m "no stash here"']) assert.equal(w.check(bash(c)).deny, null, c);
  const rs = refusals(w.state);
  assert.equal(rs.length, 9);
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
  assert.match(w.check(bash('kill 4242')).deny ?? '', /Git Bash kill/);
  assert.equal(refusals(w.state).at(-1).rule, 'H-tree-kill');
  assert.deepEqual(hookRules(path.join(w.root, 'nowhere')), []);
  assert.deepEqual(hookRules(null), []);
  const other = world({ 'README.md': 'not a rule', 'PH-x.json.bak': '{ torn' });
  assert.equal(other.check(bash('git stash')).deny, null, 'only PH-*.json files are rules');
});

test('every refusal row carries a rule: a built-in HOOK_RULES id or the PH- file id', () => {
  const w = world({ 'PH-no-stash.json': STASH, 'PH-no-lock.json': LOCK }, { dod: { scope: 'on' } });
  for (const p of [bash('git stash'), bash('git push --force'), bash('kill 4242'), bash('node --test tests/a.test.mjs'), file('Write', 'a.lock')]) w.check(p);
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
