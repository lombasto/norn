// SloppaChoppa 2 S7 (SPEC 4.5): the rule register - its loader, the rule sentences of a rule file, the drift numbers in the daily report,
// K26 (a new rule sentence with no row, on a diff) and the deferrals that came due (4.7). Synthetic temp repos and project folders.
// reads: engine/lib/slop/rules/K22.json, engine/lib/slop/rules/K26.json, engine/lib/slop/rules/R2.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRules, effectiveRules, slopCheck } from '../engine/lib/slop/check.mjs';
import { loadRegister, sentences, uncovered, drift, follow, applyFollow, sourceFiles } from '../engine/lib/slop/register.mjs';
import { migrateRegister } from '../engine/lib/migrate.mjs';
import { renderDaily, dueDeferrals, followRegister } from '../engine/lib/slop/daily.mjs';
import { CLASSES, APART } from '../engine/lib/slop/classes.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const writeTree = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
/** a repo: main = base files, feat/x = head files */
function repoOf(base, head) {
  const dir = mkTmp('meta-reg-');
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  writeTree(dir, base); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/x'); writeTree(dir, head); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', 'head');
  return dir;
}
/** a project folder whose rules/slop/register.json is reg */
function projectWith(reg) {
  const dir = mkTmp('meta-reg-proj-');
  writeTree(dir, { 'rules/slop/register.json': JSON.stringify(reg) });
  return dir;
}

const RULES_MD = [
  '# Working on Kestrel', '', 'Kestrel is a synthetic project used here.', '',
  '## Git', '', '- Never use `git stash`. Its list is shared by every worktree.', '- Commit in small conventional commits (`fix(x): ...`).', '',
  '```', 'Never run this example. It is code.', '```', '<!-- policy:x -->', '| a | table row that is not prose |', '',
  'Follow the code around you: dense one-line\nJavaScript, comments that say why.', ''].join('\n');
const REG = {
  sources: { repo: ['CLAUDE.md'], project: ['rules/team.txt'] },
  prose: { 'CLAUDE.md': ['Kestrel is a synthetic project used here.'] },
  rows: [
    { id: 'D-stash', source: 'CLAUDE.md', text: 'Never use `git stash`.', class: 'mechanical', guarantor: { kind: 'hook', ids: ['H-tests-direct'] } },
    { id: 'D-commits', source: 'CLAUDE.md', text: 'Commit in small conventional commits ...', class: 'unchecked', guarantor: { kind: 'slop', ids: [] } },
    { id: 'D-style', source: 'CLAUDE.md', text: 'Follow the code around you: dense one-line JavaScript, comments that say why.', class: 'voice', guarantor: { kind: 'slop', ids: ['K22', 'K11'] } },
    { id: 'D-gone', source: 'rules/team.txt', text: 'A rule that was deleted.', class: 'proxy' },
  ],
};

test('loadRegister: no file is null; a row needs a unique id, a source its globs match, a quote and a class; its guarantor is { kind, ids } or absent', () => {
  assert.equal(loadRegister(mkTmp('meta-reg-none-')), null);
  const reg = loadRegister(projectWith(REG));
  assert.deepEqual(reg.rows.map(r => r.id), ['D-stash', 'D-commits', 'D-style', 'D-gone']);
  for (const [bad, want] of [[{ class: 'sometimes' }, /D-x: a row needs a class/], [{ guarantor: { kind: 'review', ids: [] } }, /D-x: a row needs a guarantor \{ kind: slop \| hook \| test \| ci, ids: \[\.\.\] \} or none/],
    [{ guarantor: { kind: 'hook' } }, /D-x: a row needs a guarantor/], [{ source: 'README.md' }, /D-x: a row needs a source matched by sources/], [{ text: ' ' }, /D-x: a row needs a quoted text/]]) {
    const row = { id: 'D-x', source: 'CLAUDE.md', text: 'Never use `git stash`.', class: 'mechanical', guarantor: { kind: 'hook', ids: ['H-tests-direct'] }, ...bad };
    assert.throws(() => loadRegister(projectWith({ ...REG, rows: [row] })), want);
  }
  assert.throws(() => loadRegister(projectWith({ ...REG, rows: [REG.rows[0], REG.rows[0]] })), /D-stash: a row needs a unique id/);
  // sources are globs: a row's source is one file they match
  const globbed = { sources: { repo: ['**/CLAUDE.md'], project: [] }, rows: [{ id: 'D-sub', source: 'tests/CLAUDE.md', text: 'Never sleep in a test.', class: 'mechanical' }] };
  assert.deepEqual(loadRegister(projectWith(globbed)).rows.map(r => r.source), ['tests/CLAUDE.md']);
  assert.deepEqual(sourceFiles(loadRegister(projectWith(globbed)), { repo: ['CLAUDE.md', 'tests/CLAUDE.md', 'README.md'] }).repo, ['CLAUDE.md', 'tests/CLAUDE.md']);
});

test('the old form (home + checks) does not load: the loader names norn migrate --register; no fallback read of either field', () => {
  for (const old of [{ home: 'slop', checks: ['K16'] }, { home: 'hook' }, { checks: ['K16'] }]) {
    const row = { id: 'D-old', source: 'CLAUDE.md', text: 'Never use `git stash`.', class: 'mechanical', ...old };
    assert.throws(() => loadRegister(projectWith({ ...REG, rows: [row] })), /D-old: the old form \(home \+ checks; guarantor replaces them\): run norn migrate --register --project <name>/);
  }
});

test('norn migrate --register: home + checks -> guarantor { kind, ids }; the old file kept; a second run changes nothing', () => {
  const old = { ...REG, rows: [
    { id: 'D-a', source: 'CLAUDE.md', text: 'Never use `git stash`.', class: 'unchecked', home: 'hook', how: 'nothing refuses it' },
    { id: 'D-b', source: 'CLAUDE.md', text: 'Commit in small conventional commits ...', class: 'mechanical', home: 'slop', checks: ['K16', 'R2'] },
    { id: 'D-c', source: 'CLAUDE.md', text: 'Follow the code around you: dense one-line JavaScript, comments that say why.', class: 'mechanical', home: 'tests' },
    { id: 'D-d', source: 'rules/team.txt', text: 'A rule that was deleted.', class: 'proxy', checks: ['M2'] },
    { id: 'D-e', source: 'rules/team.txt', text: 'A rule with no check at all.', class: 'voice' }] };
  const proj = projectWith(old), f = path.join(proj, 'rules', 'slop', 'register.json');
  assert.throws(() => loadRegister(proj), /norn migrate --register/);
  assert.deepEqual(migrateRegister(proj, { dryRun: true }), { file: f, rows: 5, changed: 4 });
  assert.ok(!fs.existsSync(f + '.pre-migrate'), 'a dry run writes nothing');
  assert.deepEqual(migrateRegister(proj), { file: f, rows: 5, changed: 4 });
  const reg = loadRegister(proj);
  assert.deepEqual(reg.rows.map(r => [r.id, r.guarantor ?? null]), [['D-a', { kind: 'hook', ids: [] }], ['D-b', { kind: 'slop', ids: ['K16', 'R2'] }], ['D-c', { kind: 'test', ids: [] }],
    ['D-d', { kind: 'slop', ids: ['M2'] }], ['D-e', null]]);
  assert.ok(reg.rows.every(r => !('home' in r) && !('checks' in r)));
  assert.equal(reg.rows[0].how, 'nothing refuses it', 'the other fields stay');
  assert.equal(JSON.parse(fs.readFileSync(f + '.pre-migrate', 'utf8')).rows[1].home, 'slop', 'the old file is kept');
  const after = fs.readFileSync(f, 'utf8');
  assert.deepEqual(migrateRegister(proj), { file: f, rows: 5, changed: 0 }, 'the second run changes nothing');
  assert.equal(fs.readFileSync(f, 'utf8'), after);
  assert.deepEqual(migrateRegister(mkTmp('meta-reg-none-')).changed, 0, 'no register: nothing to migrate');
});

test('follow: a moved sentence (same words, another source) is followed and written; an edited one is not, its drift drafts the new quote', () => {
  const reg = { ...REG, sources: { repo: ['**/CLAUDE.md'], project: ['rules/team.txt'] }, rows: [...REG.rows.slice(0, 3), { id: 'D-edit', source: 'rules/team.txt', text: 'Always say which test failed and why.', class: 'voice' }] };
  const moved = RULES_MD.replace('- Never use `git stash`. Its list is shared by every worktree.\n', '');
  const texts = { 'CLAUDE.md': moved, 'tests/CLAUDE.md': '# Tests\n\n- Never use `git stash`.\n', 'rules/team.txt': 'Always say which test broke and why.\n' };
  const proj = projectWith(reg), r = loadRegister(proj);
  assert.deepEqual(follow(r, texts), [{ id: 'D-stash', from: 'CLAUDE.md', to: 'tests/CLAUDE.md', line: 3 }]);
  assert.deepEqual(applyFollow(proj, follow(r, texts)).map(m => m.id), ['D-stash']);
  const after = loadRegister(proj);
  assert.equal(after.rows.find(w => w.id === 'D-stash').source, 'tests/CLAUDE.md', 'register.json now names the new file');
  assert.deepEqual(follow(after, texts), [], 'followed once: nothing moves again');
  const d = drift(after, texts);
  assert.deepEqual(d.rotten.map(w => [w.id, w.draft]), [['D-edit', { line: 1, text: 'Always say which test broke and why.' }]], 'the edited sentence is a finding with its drafted quote');
  assert.match(renderDaily(loc, sw, { day: '2026-01-02', register: { ...d, followed: [{ id: 'D-stash', from: 'CLAUDE.md', to: 'tests/CLAUDE.md', line: 3 }] } }).markdown,
    /^- followed: D-stash moved from CLAUDE\.md to `tests\/CLAUDE\.md:3` \(its source rewritten\)$/m);
});

// doc-findings-view F5: with no main tip the repo sources hold no text, so every repo row looked moved to a project file with the same
// sentence and the daily wrote that source; no tip = nothing followed (as `norn register follow` refuses a missing tip)
test('followRegister: no main tip = 0 moves, never a repo row moved to a project file that holds the same sentence', () => {
  const repo = repoOf({ 'CLAUDE.md': RULES_MD }, {});
  const proj = projectWith({ sources: { repo: ['CLAUDE.md'], project: ['rules/COPY.md'] }, rows: [REG.rows[0]] });
  writeTree(proj, { 'rules/COPY.md': '# Copy\n\n- Never use `git stash`.\n' });
  assert.deepEqual(followRegister({ repo, projectDir: proj, tip: 'main', dryRun: true }).moves, [], 'tip known: the sentence is still in CLAUDE.md');
  assert.deepEqual(followRegister({ repo, projectDir: proj, tip: null, dryRun: true }).moves, [], 'tip null: nothing is followed');
  assert.equal(loadRegister(proj).rows[0].source, 'CLAUDE.md');
});

test('sentences: prose and list items split into sentences with their line; headings, code fences, comments and tables are no rule text', () => {
  assert.deepEqual(sentences(RULES_MD).map(s => [s.line, s.text]), [
    [3, 'Kestrel is a synthetic project used here.'], [7, 'Never use `git stash`.'], [7, 'Its list is shared by every worktree.'],
    [8, 'Commit in small conventional commits (`fix(x): ...`).'], [16, 'Follow the code around you: dense one-line JavaScript, comments that say why.']]);
  const reg = loadRegister(projectWith(REG));
  // a quote ending in "..." covers the sentences it starts; prose sentences are said once and need no row
  assert.deepEqual(uncovered(reg, 'CLAUDE.md', RULES_MD).map(s => s.text), ['Its list is shared by every worktree.']);
  assert.equal(uncovered(null, 'CLAUDE.md', RULES_MD).length, 5, 'no register: every sentence has no row');
});

test('drift: rules with no check = unchecked rows + sentences with no row; rotten rows; rows with no guarantor; breaches per row from the week of stored checks', () => {
  const reg = loadRegister(projectWith(REG));
  const f = (rule, fp, extra = {}) => ({ rule, fp, new: true, level: 'BLOCK', ...extra });
  const checks = [{ findings: [f('K22', 'a'), f('K11/shim', 'b'), f('K1', 'c')] }, { findings: [f('K22', 'a'), f('K22', 'd'), f('K11', 'e', { shadow: true })] }];
  const d = drift(reg, { 'CLAUDE.md': RULES_MD, 'rules/team.txt': 'Only this rule is left here now.\n' }, checks);
  assert.equal(d.noCheck, 3, 'one unchecked row (D-commits) + two sentences with no row');
  assert.deepEqual(d.noRow.map(s => `${s.source}:${s.line}`), ['CLAUDE.md:7', 'rules/team.txt:1']);
  assert.deepEqual(d.rotten.map(r => r.id), ['D-gone']);
  assert.deepEqual(d.noGuarantor.map(r => r.id), ['D-gone'], 'no guarantor, or one that names no id yet; a row of class unchecked is listed once, as unchecked (F6)');
  assert.deepEqual(d.breaches, [{ id: 'D-style', n: 3, by: { K22: 2, K11: 1 } }], 'one per fingerprint; a shadow finding is no breach');
  assert.deepEqual(drift(reg, { 'CLAUDE.md': RULES_MD, 'rules/team.txt': null }).rotten.map(r => r.id), ['D-gone'], 'a source that is gone: its rows are rotten');
});

const loc = { series: [], ref: 'main', head: 'abc1234def', totals: Object.fromEntries(CLASSES.map(c => [c, 1])), apart: Object.fromEntries(APART.map(c => [c, 0])), areas: {}, landings: [] };
const sw = { main: 'main', real: [], empty: [], unrelated: [], dead: [], at_risk: [], remote_merged: [] };
test('the daily report: "rules with no check: n" in the report and its line, the rows behind it and the deferrals that came due', () => {
  const reg = loadRegister(projectWith(REG)), d = drift(reg, { 'CLAUDE.md': RULES_MD, 'rules/team.txt': null }, []);
  const due = [{ file: 'src/a.mjs', line: 3, snippet: '// remove once RM-12 lands', ids: ['RM-12 is done'] }];
  const { markdown, line } = renderDaily(loc, sw, { day: '2026-01-02', register: { ...d, due } });
  assert.match(markdown, /^## Rule register: rules with no check: 2$/m);
  assert.match(markdown, /^- no row: `CLAUDE\.md:7` Its list is shared by every worktree\.$/m);
  assert.match(markdown, /^- unchecked: D-commits /m);
  assert.match(markdown, /^- rotten: D-gone \(rules\/team\.txt\)/m);
  assert.match(markdown, /^- no guarantor: D-gone$/m);
  assert.match(markdown, /^- `src\/a\.mjs:3` RM-12 is done: do the deferred removal \(\/\/ remove once RM-12 lands\)$/m);
  assert.match(line, /; rules with no check: 2$/);
  assert.match(renderDaily(loc, sw, { day: '2026-01-02', register: { error: 'no register (rules/slop/register.json)' } }).markdown, /^## Rule register: no register \(rules\/slop\/register\.json\)$/m);
});

test('K26 on a diff: a new sentence in CLAUDE.md with no row is a WARN; a sentence with a row, an old one and a README sentence are none', () => {
  const k26 = proj => effectiveRules({ projectDir: proj }).filter(r => r.id === 'K26');
  const base = { 'CLAUDE.md': RULES_MD, 'README.md': 'Read me.\n' };
  const head = { 'CLAUDE.md': RULES_MD + '- Never push main yourself.\n- Always say why.\n', 'README.md': 'Read me. A new readme sentence is here.\n' };
  const repo = repoOf(base, head), proj = projectWith({ ...REG, rows: [...REG.rows, { id: 'D-push', source: 'CLAUDE.md', text: 'Never push main yourself.', class: 'mechanical', guarantor: { kind: 'hook', ids: [] } }] });
  const r = slopCheck({ repo, base: 'main', head: 'HEAD', rules: k26(proj) });
  assert.deepEqual(r.ran, ['K26']);
  assert.deepEqual(r.findings.filter(f => f.new).map(f => [f.level, f.file, f.line, f.snippet]), [['WARN', 'CLAUDE.md', 19, 'Always say why.']]);
  assert.match(r.findings.find(f => f.new).msg, /say how it is checked .*or mark it unchecked/);
  assert.equal(r.blocks.length, 0);
  assert.ok(loadRules().some(x => x.id === 'K26' && x.level === 'WARN'), 'K26 is a built-in WARN rule');
});

test('dueDeferrals: a deferral whose cited record is done or dropped is due; one citing an open or an unknown record is not', () => {
  const repo = repoOf({ 'src/a.mjs': '// remove once RM-12 lands\nexport const a = 1; // a stop-gap until RM-13 lands\n// for now off (DEC-9)\nexport const t = 2;\n' }, {});
  const states = { 'RM-12': 'done', 'RM-13': 'open', 'DEC-9': null };
  const due = dueDeferrals(repo, 'main', loadRules().find(r => r.id === 'K22'), id => states[id] ?? null);
  assert.deepEqual(due.map(d => [d.file, d.line, d.ids]), [['src/a.mjs', 1, ['RM-12 is done']]]);
});

// W9B: a norn command is a key of a cmd module's COMMANDS at that side (the registry norn.mjs loads), not a quoted word of norn.mjs
test('R2 reads the norn commands from the COMMANDS of engine/bin/cmd/*.mjs at each side; a quoted word in norn.mjs is no command', () => {
  const r2 = loadRules().filter(r => r.id === 'R2'), cmd = keys => `const f = () => 0;\nexport const COMMANDS = {\n${keys.map(k => `  ${k}: { run: f },`).join('\n')}\n};\n`;
  const bin = "// loads: engine/bin/cmd/*.mjs\nconst H = ['zap'];\n";
  const base = { 'engine/bin/norn.mjs': bin, 'engine/bin/cmd/a.mjs': cmd(['run', "'merge-land'"]), 'docs/guide.md': '# Guide\n' };
  const head = { 'engine/bin/cmd/b.mjs': cmd(['hello']), 'docs/guide.md': '# Guide\n\nRun `norn run`, `norn merge-land`, `norn hello`, `norn help`, `norn zap`.\n' };
  const r = slopCheck({ repo: repoOf(base, head), base: 'main', head: 'HEAD', rules: r2 });
  assert.deepEqual(r.ran, ['R2']);
  assert.deepEqual(r.findings.filter(f => f.new).map(f => [f.file, f.snippet]), [['docs/guide.md', 'norn zap']]);
});
