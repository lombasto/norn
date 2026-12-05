// SloppaChoppa stage C (RM-45): the text scanner, the finding-shape changes (value / base_value, key: match, shadow), the project
// rules and overrides.json, and the parts of the new kinds the rule fixtures do not reach. Pure functions and temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { effectiveRules, pairFindings, fingerprint, slopCheck, RULES_DIR } from '../engine/lib/slop/check.mjs';
import { checkBranch } from '../engine/lib/slop/runend.mjs';
import { classify, CODE, COMMENT, STRING, QUOTE, helpers, exportsOf, usesOf, isReason } from '../engine/lib/slop/scan.mjs';
import { masked, commentsIn } from '../engine/lib/slop/lang/index.mjs';
import { depsOf } from '../engine/lib/slop/kinds.mjs';
import { eslintConfig, astGrepOut } from '../engine/lib/slop/tools.mjs';
import { record } from '../engine/lib/records.mjs';
import { guardRows } from '../engine/lib/guardview.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { rustReady } from './helpers/rust.mjs';

test.before(() => rustReady());   // the graph rules read norn-code: a cold build (minutes on a fresh store) runs here, never in a step
const SYNTH = path.join(import.meta.dirname, 'fixtures', 'slop-project');
const at = (t, s, cls) => classify(t)[t.indexOf(s)] === cls;

test('classify: code, comment, string and a quote inside a comment; a regex literal and a template ${} stay code', () => {
  const t = "const a = 'x'; // the user said \"for now\"\nconst r = /'/g, s = `a ${b + 'c'} d`;\n/* block */";
  assert.ok(at(t, 'const a', CODE));
  assert.ok(at(t, "x'", STRING));
  assert.ok(at(t, '// the', COMMENT));
  assert.ok(at(t, 'for now', QUOTE));
  assert.ok(at(t, "/'/g", CODE), 'the quote in a regex literal opens no string');
  assert.ok(at(t, 'b + ', CODE) && at(t, "c'}", STRING) && at(t, ' d`', STRING));
  assert.ok(at(t, 'block', COMMENT));
  const m = masked(t, ['comment'], 'a.mjs');
  assert.equal(m.length, t.length);
  assert.equal(m.split('\n').length, t.split('\n').length, 'newlines kept');
  assert.ok(m.includes('// the user said') && !m.includes('for now') && !m.includes('const'));
  assert.equal(masked('# for now\n', ['comment'], 'README.md'), '# for now\n', 'a doc is all prose');
});

test('helpers, exports and the reason test: the pieces dup (K9), exports (K4) and ast reason (K19) stand on', () => {
  const t = "export const fwd = (p) => String(p).replace(/a/g, 'b');\nfunction iso(d) { return new Date(d).toISOString(); }\nconst x = 1;\nexport class Box {}\n";
  assert.deepEqual(helpers(t).map(h => [h.name, h.body, h.line]), [['fwd', "p => String(p).replace(/a/g, 'b')", 1], ['iso', 'd => new Date(d).toISOString()', 2]]);
  assert.deepEqual(exportsOf(t), [{ name: 'fwd', line: 1 }, { name: 'Box', line: 4 }]);
  assert.equal(usesOf('a$b + a$b + xa$b', 'a$b'), 2, 'a $ in the name is literal, words only');
  assert.equal(commentsIn('a; // one\nb; /* two */\nc;\n', 1, 2, 'a.mjs'), 'one two');
  assert.equal(commentsIn('try:\n    go()\nexcept OSError:  # the cache is optional: a miss rebuilds it\n    pass\n', 3, 4, 'a.py'), 'the cache is optional: a miss rebuilds it', 'a Python reason comment (K2 / K19)');
  assert.equal(commentsIn('let s = "// no"; // gone: the caller retries\n', 1, 1, 'a.rs'), 'gone: the caller retries');
  assert.equal(isReason('gone: the caller retries', ['ignore']).ok, true);
  assert.equal(isReason('ignore: it is fine', ['ignore']).ok, false);
});

test('depsOf: package.json and lock packages, TOML dependency sections and arrays, one per line otherwise; a broken manifest is one entry', () => {
  assert.deepEqual(depsOf('package.json', '{ "dependencies": { "a": "1.0" }, "devDependencies": { "b": "^2" } }'), ['a@1.0', 'b@^2']);
  assert.deepEqual(depsOf('x/package-lock.json', '{ "packages": { "": {}, "node_modules/c": { "version": "3.1" } } }'), ['c@3.1']);
  assert.deepEqual(depsOf('pyproject.toml', '[project]\nname = "g"\ndependencies = [\n  "numpy>=2",\n  "ruff",\n]\n[tool.ruff]\nline = 1\n'), ['numpy>=2', 'ruff']);
  assert.deepEqual(depsOf('Cargo.toml', '[package]\nname = "g"\nversion = "1"\n[dependencies]\nserde = "1.0"\n'), ['serde = "1.0"']);
  assert.deepEqual(depsOf('Cargo.lock', '[[package]]\nname = "a"\nversion = "0.1"\nsource = "registry+https://example.invalid/index"\n[[package]]\nname = "b"\nversion = "2"\nsource = "git+https://example.invalid/b#1"\n'), ['a@0.1', 'b@2']);
  assert.deepEqual(depsOf('requirements.txt', 'numpy==2  # pinned\n\nruff\n'), ['numpy==2', 'ruff']);
  assert.deepEqual(depsOf('package.json', '{ nope'), ['(unparsable) package.json']);
  // slop-langs S3 (SPEC 4, the three measured gaps): a multi-line optional extra, PEP 735's dependency groups, a Cargo table of one dependency
  assert.deepEqual(depsOf('pyproject.toml', '[project]\nname = "g"\n[project.optional-dependencies]\ngui = [\n  "pyside6>=6",\n  "pillow",\n]\ndev = ["pytest"]\n'), ['pyside6>=6', 'pillow', 'pytest']);
  assert.deepEqual(depsOf('pyproject.toml', '[dependency-groups]\ndev = [\n  "ruff==0.15",\n]\nlint = ["mypy"]\n[tool.uv]\npackage = true\n'), ['ruff==0.15', 'mypy']);
  assert.deepEqual(depsOf('Cargo.toml', '[dependencies.glam]\nversion = "0.30"\nfeatures = ["serde"]\n[dev-dependencies]\nrand = "0.9"\n'), ['glam = { version = "0.30", features = ["serde"] }', 'rand = "0.9"']);
  // S4F (S4-NOTES fix 5): own code is no dependency - a path dependency (inline, table or multi-line) and a Cargo package with no
  // source (the crate's own [package], a workspace member in the lock); a multi-line inline table is read whole, as one entry
  assert.deepEqual(depsOf('Cargo.toml', '[package]\nname = "g"\nversion = "0.0.0"\n[dependencies]\nown = { path = "../own" }\nwin = { version = "0.58", features = [\n  "Win32_Foundation",\n  "Win32_System",\n] }\nmine = {\n  path = "../mine",\n}\nserde = "1.0"\n[dependencies.local]\npath = "../local"\nversion = "0.1"\n'),
    ['win = { version = "0.58", features = [ "Win32_Foundation", "Win32_System", ] }', 'serde = "1.0"']);
  assert.deepEqual(depsOf('Cargo.lock', '[[package]]\nname = "own"\nversion = "0.0.0"\ndependencies = [\n "half",\n]\n\n[[package]]\nname = "half"\nversion = "2.4.1"\nsource = "registry+https://example.invalid/index"\nchecksum = "ab"\n'), ['half@2.4.1']);
  assert.deepEqual(depsOf('uv.lock', '[[package]]\nname = "numpy"\nversion = "2.1"\n'), ['numpy@2.1'], 'a Python lock keeps its packages');
});

test('finding shape: value and base_value; key: match fingerprints the token tree-wide; a shadow rule is recorded, never held', () => {
  const rule = { id: 'X1', level: 'BLOCK' }, f = (line, snippet, more = {}) => ({ file: 'a.mjs', line, msg: 'm', snippet, ...more });
  const got = pairFindings(rule, { head: [f(3, 'grow', { value: 7 }), f(9, 'born', { value: 2 })], base: [f(1, 'grow', { value: 5 })] });
  assert.deepEqual(got.map(x => [x.line, x.new, x.value, x.base_value]), [[3, false, 7, 5], [9, true, 2, undefined]]);
  const key = { id: 'X2', level: 'BLOCK', key: 'match' };
  const k = pairFindings(key, { head: [f(1, 'line one', { token: 'OLD_A' }), f(2, 'line two', { token: 'OLD_A' }), f(4, 'x', { token: 'NEW_B' })], base: [] }, { inBase: t => t === 'OLD_A' });
  assert.deepEqual(k.map(x => [x.token, x.new]), [['OLD_A', false], ['NEW_B', true]], 'one finding per token; new only when the base tree lacks it');
  assert.equal(k[1].fp, fingerprint('X2', '*', 'NEW_B'), 'the fingerprint is the token, not the file or line');
  const s = pairFindings({ ...rule, shadow: true }, { head: [f(1, 'q')], base: [] });
  assert.equal(s[0].shadow, true);
  assert.equal(pairFindings(rule, { head: [f(1, 'q', { level: 'WARN' })], base: [] })[0].level, 'WARN', 'a finding may carry its own level (K4 tests-only)');
});

test('project rules and overrides.json: P-* rules load (id = file name, project kinds only); a patch switches, relevels, shadows and retunes listed params, never replaces text', () => {
  const builtin = effectiveRules().map(r => r.id);
  const eff = effectiveRules({ projectDir: SYNTH }), by = Object.fromEntries(eff.map(r => [r.id, r]));
  assert.ok(by['P-hide'] && by['P-retired'], 'the project rules join the built-ins');
  assert.equal(eff.length, builtin.length + 2 - 1, 'K11 switched off');
  assert.equal(by.K11, undefined);
  assert.equal(by.K16.level, 'WARN');
  assert.equal(by.K22.shadow, true);
  assert.deepEqual(by.K12.exclude, ['**/vendor/**', 'gen/**']);
  const k12 = JSON.parse(fs.readFileSync(path.join(RULES_DIR, 'K12.json'), 'utf8'));
  assert.deepEqual(by.K12.patterns, k12.patterns, 'the text stays the built-in one');
  const proj = (files) => { const d = mkTmp('slop-proj-'); fs.mkdirSync(path.join(d, 'rules', 'slop'), { recursive: true });
    for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(d, 'rules', 'slop', f), JSON.stringify(v)); return d; };
  const p = JSON.parse(fs.readFileSync(path.join(SYNTH, 'rules', 'slop', 'P-retired.json'), 'utf8'));
  for (const [files, re] of [
    [{ 'overrides.json': { K12: { patterns: ['x'] } } }, /only enabled, level, shadow and params/],
    [{ 'overrides.json': { K12: { title: 'mine' } } }, /only enabled, level, shadow and params/],
    [{ 'overrides.json': { K12: { params: { patterns: ['.'] } } } }, /takes the params/],
    [{ 'overrides.json': { K12: { params: { fixture: {} } } } }, /takes the params/],
    [{ 'overrides.json': { K14: { params: { argv: ['x'] } } } }, /command takes the params \(none\)/],
    [{ 'overrides.json': { K99: { enabled: false } } }, /no rule K99/],
    [{ 'overrides.json': { K12: { level: 'LOUD' } } }, /level is one of/],
    [{ 'P-other.json': p }, /id is its file name/],
    [{ 'P-run.json': { ...p, id: 'P-run', kind: 'command', argv: ['gen'] } }, /kind one of pattern, junk, imports, ast, lint/],
    [{ 'P-lint.json': { ...p, id: 'P-lint', kind: 'lint', tool: 'eslint', rules: { 'some-plugin/rule': 'error' } } }, /core rules only/],
    [{ 'P-ast.json': { ...p, id: 'P-ast', kind: 'ast', tool: 'eslint', selectors: [{ selector: 'Identifier', message: 'x' }] } }, /P-ast\.json: an ast rule is ast-grep match data \(tool ast-grep\): see rules\/README\.md/],
    [{ 'P-ast.json': { ...p, id: 'P-ast', kind: 'ast', tool: 'ast-grep', match: { js: [{ rule: { kind: 'identifier' }, message: 'x' }] }, selectors: [] } }, /an ast rule is ast-grep match data/],
    [{ 'P-ast.json': { ...p, id: 'P-ast', kind: 'ast', tool: 'ast-grep', match: { go: [{ rule: { kind: 'identifier' }, message: 'x' }] } } }, /an ast rule is ast-grep match data/],
    [{ 'P-ast.json': { ...p, id: 'P-ast', kind: 'ast', tool: 'ast-grep', match: { js: [{ rule: { kind: 'identifier' }, message: 'x', text: '^a' }] } } }, /an ast rule is ast-grep match data/],
    [{ 'P-ast.json': { ...p, id: 'P-ast', kind: 'ast', tool: 'ast-grep', match: { js: [{ rule: { kind: 'identifier' }, message: 'x' }] }, shadow_langs: ['py'] } }, /an ast rule is ast-grep match data/],
  ]) assert.throws(() => effectiveRules({ projectDir: proj(files) }), re, JSON.stringify(files).slice(0, 80));
});

test('the ESLint config is written from data: Choppa\'s core rules, the merge base\'s repo config, then inline config comments off', () => {
  const t = eslintConfig({ rules: { 'no-unused-vars': 'error' } });
  const [head, tail] = t.replace(/^export default \[/, '').replace(/\];\n$/, '').split(', ...[], ').map(s => JSON.parse(s));
  assert.deepEqual(head.rules, { 'no-unused-vars': 'error' });
  assert.equal('rules' in tail, false, 'the tail sets no rule: the ast rules run on ast-grep');
  assert.equal(tail.linterOptions.noInlineConfig, true, 'a file under check cannot switch a rule off: last, so no repo block can');
  assert.ok(!/import|plugins/.test(t), 'no code is loaded');
  const r = eslintConfig({ rules: {}, repo: true });
  assert.match(r, /^import repo from '\.\/repo\.eslint\.config\.mjs';\nexport default \[\{.*\}, \.\.\.repo, \{.*\}\];\n$/s, 'the repo config sits between Choppa\'s rules and the tail');
});

// slop-langs S1 (SPEC 3.4): the kind ast on ast-grep - match data per pack, shadow_langs, fail-closed
const fxRepo = ({ base, head }) => {
  const repo = mkTmp('slop-ast-'), git = (...a) => { const r = spawnSync('git', a, { cwd: repo, encoding: 'utf8', windowsHide: true }); if (r.status) throw new Error(r.stderr); };
  const put = fs2 => { for (const [f, t] of Object.entries(fs2)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); } };
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't'); git('config', 'core.autocrlf', 'false');
  put(base); git('add', '-A'); git('commit', '-qm', 'base'); git('checkout', '-qb', 'feat/x'); put(head); git('add', '-A'); git('commit', '-qm', 'head');
  return repo;
};
const AST = effectiveRules().filter(r => r.kind === 'ast');
test('ast-grep: K2 and K19 find their lines in Python, Rust and TypeScript (shadow); the JS hits stay held; one scan per side, ids <rule>.<pack>.<n>.<language>', () => {
  const want = { K2: { 'src/io.mjs': [1, 2, 4, 6], 'src/io.py': [4, 11, 18], 'src/io.rs': [2, 7, 11], 'src/io.ts': [1, 2, 4] },
    K19: { 'src/a.mjs': [1, 2, 4], 'src/a.py': [4, 12, 20], 'src/a.rs': [4, 11, 18], 'src/a.ts': [1, 2, 4] } };
  for (const rule of AST.filter(r => want[r.id])) {
    const fx = rule.fixture.hit, runs = [], tool = (run, side) => { runs.push([side, run]); return fx.recorded[side] === undefined ? null : JSON.stringify(fx.recorded[side]); };
    const r = slopCheck({ repo: fxRepo(fx), base: 'main', rules: [rule], tool }), got = {};
    for (const f of r.findings.filter(x => x.new)) { (got[f.file] ||= []).push(f.line); assert.equal(!!f.shadow, !f.file.endsWith('.mjs'), `${rule.id} ${f.file}: shadow by language`); }
    assert.deepEqual(got, want[rule.id]);
    assert.deepEqual(runs.map(([s, run]) => [s, run.tool]), [['head', 'ast-grep'], ['base', 'ast-grep']], 'one scan per side');
    assert.ok(runs[0][1].rules.some(x => x.id === `${rule.id}.py.0.Python` && x.language === 'Python') && runs[0][1].rules.some(x => x.id === `${rule.id}.ts.0.TypeScript`));
    assert.ok(r.blocks.every(b => b.file.endsWith('.mjs')), 'a shadow language holds nothing');
  }
});
// slop-langs S2: K11A, K21, T3 in py / rs / ts (shadow); T3's test.only( / it.skip( shape (js held); T3 reaches nested Python tests,
// Rust integration tests and an inline #[cfg(test)] module; a bare #[ignore] hits, a reasoned one passes (DEC-a-579 Q2 A)
test('ast-grep S2: K11A, K21 and T3 find their lines in every language (shadow but JS); each miss finds none after the engine filters', () => {
  const want = { K11A: { 'src/a.mjs': [1, 3], 'src/a.py': [1, 9, 13], 'src/a.rs': [2, 3, 4], 'src/a.ts': [1, 3] },
    K21: { 'engine/lib/a.mjs': [2, 3, 4, 4, 6, 8, 10, 11, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19], 'engine/lib/a.py': [3, 4, 5], 'engine/lib/a.rs': [1, 2, 3], 'engine/lib/a.ts': [1, 2] },
    T3: { 'tests/a.test.mjs': [2, 3, 4, 5, 6], 'pkg/tests/unit/test_a.py': [6, 11, 17], 'pkg/test_b.py': [4], 'crates/core/tests/it.rs': [2], 'crates/core/src/lib.rs': [6], 'tests/a.test.ts': [2, 3, 4, 5] } };
  for (const rule of AST.filter(r => want[r.id])) {
    for (const which of ['hit', 'miss']) {
      const fx = rule.fixture[which], tool = (run, side) => (fx.recorded[side] === undefined ? null : JSON.stringify(fx.recorded[side]));
      const r = slopCheck({ repo: fxRepo(fx), base: 'main', rules: [rule], tool }), got = {};
      for (const f of r.findings.filter(x => x.new)) { (got[f.file] ||= []).push(f.line); assert.equal(!!f.shadow, !f.file.endsWith('.mjs'), `${rule.id} ${f.file}: shadow by language`); }
      assert.deepEqual(got, which === 'hit' ? want[rule.id] : {}, `${rule.id} ${which}`);
      assert.ok(r.blocks.every(b => b.file.endsWith('.mjs')), 'a shadow language holds nothing');
    }
    assert.deepEqual(Object.keys(rule.match).sort(), ['js', 'py', 'rs', 'ts']);
  }
  const t3 = AST.find(r => r.id === 'T3'), only = slopCheck({ repo: fxRepo(t3.fixture.hit), base: 'main', rules: [t3], tool: (run, side) => JSON.stringify(t3.fixture.hit.recorded[side]) });
  assert.deepEqual(only.blocks.filter(b => b.line >= 5).map(b => b.msg), [t3.match.js[2].message, t3.match.js[2].message], 'a JS test.only( / describe.skip( is held');
});
// slop-langs S6: K10 (layers, cycles), K4 (exports) and K9 (copied helpers) in py / rs / ts through the code graph's reader only; the
// new languages are shadow (K10's py / ts were live since S3); the JS findings and fingerprints are those of the JS files alone
test('graph rules S6: K10, K4 and K9 find their lines in all four languages (shadow by shadow_langs); each miss finds none; JS is unchanged', () => {
  const want = { K10: { 'engine/lib/a.mjs': [1], 'engine/lib/pa.py': [1], 'engine/lib/ta.ts': [1], 'engine/lib/src/lib.rs': [1] },
    K4: { 'engine/lib/a.mjs': [2], 'engine/lib/pa.py': [5], 'engine/lib/ta.ts': [2], 'engine/core/src/util.rs': [2] },
    K9: { 'engine/lib/b.mjs': [1], 'engine/lib/pb.py': [1], 'engine/lib/tb.ts': [1], 'engine/lib/b.rs': [1] } };
  const jsOnly = files => Object.fromEntries(Object.entries(files).filter(([f]) => !/\.(?:py|rs|ts|toml)$/.test(f)));
  for (const rule of effectiveRules().filter(r => want[r.id])) {
    for (const which of ['hit', 'miss']) {
      const fx = rule.fixture[which], r = slopCheck({ repo: fxRepo(fx), base: 'main', rules: [rule], tool: () => null }), got = {};
      assert.deepEqual(r.ran, [rule.id]);
      for (const f of r.findings.filter(x => x.new && x.level === rule.level)) { (got[f.file] ||= []).push(f.line); assert.equal(!!f.shadow, rule.shadow_langs.some(p => f.file.endsWith(`.${p}`)), `${rule.id} ${f.file}: shadow by language`); }
      assert.deepEqual(got, which === 'hit' ? want[rule.id] : {}, `${rule.id} ${which}: ${JSON.stringify(r.findings)}`);
      const js = slopCheck({ repo: fxRepo({ base: jsOnly(fx.base), head: jsOnly(fx.head) }), base: 'main', rules: [rule], tool: () => null }), fps = x => x.findings.filter(f => f.file.endsWith('.mjs')).map(f => f.fp);
      assert.deepEqual(fps(r), fps(js), `${rule.id} ${which}: the JS findings and fingerprints do not move`);
    }
  }
  const d = mkTmp('slop-s6-rules-'); fs.writeFileSync(path.join(d, 'K4.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(RULES_DIR, 'K4.json'), 'utf8')), shadow_langs: ['cobol'] }));
  assert.throws(() => effectiveRules({ dir: d }), /shadow_langs names packs/);
});
// doc-findings-view S6: a code finding that names a second place carries it as data (places, advisory.mjs's shape): K9's copy (the JS
// scanner and the graph), K10's import cycle and layer edge, K27's partner; msg keeps its words and every fingerprint is the pre-S6 one
test('S6 places: K9, K10 and K27 carry every place they name as data; msg and fingerprints are unchanged', () => {
  const rule = id => effectiveRules().find(r => r.id === id), run = (id, fx, o = {}) => slopCheck({ repo: fxRepo(fx), base: 'main', rules: [rule(id)], tool: () => null, ...o }).findings
    .map(f => ({ file: f.file, fp: f.fp, places: f.places, msg: f.msg }));
  const p = (file, line = null) => ({ file, line });
  const k9 = run('K9', { base: { 'engine/lib/a.mjs': 'export const a = 1;\n' }, head: { 'engine/lib/a.mjs': "export const fwd = p => String(p).replace(/\\\\/g, '/');\n",
    'engine/lib/b.mjs': "const toSlash = (p) => String(p).replace(/\\\\/g, '/');\nexport const b = q => toSlash(q) + '/';\n",
    'engine/lib/pa.py': 'def fwd_py(p):\n    return str(p).replace("-", "_")\n', 'engine/lib/pb.py': 'X = 1\n\ndef to_snake(p):\n    return str(p).replace("-", "_")\n' } });
  assert.deepEqual(k9.map(({ msg, ...f }) => f), [
    { file: 'engine/lib/a.mjs', fp: '8ae926572dc81ea4', places: [p('engine/lib/a.mjs', 1), p('engine/lib/b.mjs', 1)] },
    { file: 'engine/lib/b.mjs', fp: 'aea4529cec3f28fb', places: [p('engine/lib/b.mjs', 1), p('engine/lib/a.mjs', 1)] },
    { file: 'engine/lib/pa.py', fp: 'd83f3acebe5e337a', places: [p('engine/lib/pa.py', 1), p('engine/lib/pb.py', 3)] },
    { file: 'engine/lib/pb.py', fp: 'ab7a9cfd76e9c1cf', places: [p('engine/lib/pb.py', 3), p('engine/lib/pa.py', 1)] }]);
  assert.equal(k9[0].msg, 'fwd is a copy of toSlash in engine/lib/b.mjs: import that one');
  const k10 = run('K10', { base: { 'engine/lib/a.mjs': 'export const a = 1;\n', 'engine/lib/b.mjs': 'export const b = 2;\n', 'engine/bin/x.mjs': 'export const x = 1;\n' },
    head: { 'engine/lib/a.mjs': "import { b } from './b.mjs';\nexport const a = () => b();\n", 'engine/lib/b.mjs': "export const z = 0;\nimport { a } from './a.mjs';\nimport { x } from '../bin/x.mjs';\nexport const b = () => a() + x;\n" } });
  assert.deepEqual(k10.map(({ msg, ...f }) => f), [
    { file: 'engine/lib/b.mjs', fp: 'bffde15a878cafcf', places: [p('engine/lib/b.mjs', 3), p('engine/bin/x.mjs')] },
    { file: 'engine/lib/a.mjs', fp: '05d4d625363da5af', places: [p('engine/lib/a.mjs', 1), p('engine/lib/b.mjs', 2)] }], 'a cycle: each member at its import of the next');
  assert.equal(k10[1].msg, 'import cycle: engine/lib/a.mjs -> engine/lib/b.mjs');
  const fx = rule('K27').fixture.hit, state = mkTmp('slop-s6-state-');
  fs.mkdirSync(path.join(state, 'code')); fs.writeFileSync(path.join(state, 'code', 'signals.json'), JSON.stringify({ sha: 'abcdef012345', at: '2026-01-02T00:00:00.000Z', basis: 'measured', files: fx.signals }));
  assert.deepEqual(run('K27', fx, { state }), [{ file: 'src/a.mjs', fp: '5d368a47786ff0a4', places: [p('src/a.mjs'), p('src/b.mjs')],
    msg: 'src/a.mjs usually changes with src/b.mjs (5 of 6 landings); src/b.mjs is not in this branch (measured from git at abcdef012345)' }]);
  // the Slop page's rows (guardRows): a held block and a second-voice finding list the places the finding carries; one naming none has its own
  const one = { rule: 'K1', file: 'engine/lib/c.mjs', line: 4, msg: 'x', fp: 'f0' }, rows = guardRows({ holds: [{ branch: 'feat/x', blocks: [{ rule: 'K10', ...k10[1] }, one] }], voice: [{ branch: 'feat/x', findings: [{ rule: 'M1', ...k9[0] }] }] });
  assert.deepEqual(rows.map(r => [r.id, r.places]), [['S-05d4d625363da5af', k10[1].places], ['S-f0', [p('engine/lib/c.mjs', 4)]], ['V-8ae926572dc81ea4', k9[0].places]]);
});
// slop-env-ci S1 (DEC-a-843): K21 sees a read through another name for the environment in the same file - a copy (`{ ...process.env }`,
// also a filtered one, mergeq's runGate), a reference (`const e = process.env`) and a destructuring - and nothing new on an object that
// is not the environment. The recorded lines are ast-grep's own (`norn slop fixtures` compares them with the real tool nightly).
test('K21 JS: a copy, a reference and a destructuring of the environment are read like process.env; cfg / opts / a class constant are not', () => {
  const k21 = AST.find(r => r.id === 'K21'), js = (which, f = 'engine/lib/a.mjs') => k21.fixture[which].head[f].split('\n');
  const tokens = which => {
    const fx = k21.fixture[which], tool = (run, side) => JSON.stringify(fx.recorded[side]);
    return slopCheck({ repo: fxRepo(fx), base: 'main', rules: [k21], tool }).findings.filter(f => f.new && f.file === 'engine/lib/a.mjs').map(f => `${js(which)[f.line - 1].trim()} -> ${f.token}`);
  };
  assert.deepEqual(tokens('hit'), [
    'export const t = process.env.META_NEW_SWITCH; -> META_NEW_SWITCH',
    "export const u = env => env['NORN_UNLISTED']; -> NORN_UNLISTED",
    'export const v = (env, cfg) => [env.META_ENV_SWITCH, cfg.env.META_MEMBER_SWITCH]; -> META_ENV_SWITCH',
    'export const v = (env, cfg) => [env.META_ENV_SWITCH, cfg.env.META_MEMBER_SWITCH]; -> META_MEMBER_SWITCH',
    'export const c = base.META_COPY_SWITCH; -> META_COPY_SWITCH',
    'export const k = kept.META_KEPT_SWITCH; -> META_KEPT_SWITCH',
    'export const r = e.META_REF_SWITCH; -> META_REF_SWITCH',
    "export const q = e['META_REF_COMPUTED']; -> META_REF_COMPUTED",
    'const { META_DESTR_SWITCH, META_DESTR_PAIR: pair, META_DESTR_DEFAULT = \'1\' } = process.env; -> META_DESTR_SWITCH',
    'const { META_DESTR_SWITCH, META_DESTR_PAIR: pair, META_DESTR_DEFAULT = \'1\' } = process.env; -> META_DESTR_PAIR',
    'const { META_DESTR_SWITCH, META_DESTR_PAIR: pair, META_DESTR_DEFAULT = \'1\' } = process.env; -> META_DESTR_DEFAULT',
    'export const d = env => { const { NORN_DESTR_UNLISTED } = env; return NORN_DESTR_UNLISTED; }; -> NORN_DESTR_UNLISTED',
    'const { META_ALIAS_DESTR } = e; -> META_ALIAS_DESTR',
    'export const g = env => { const o = env; return o.META_ENV_REF; }; -> META_ENV_REF',
    'export function h() { const pe = process.env; return () => pe.META_OUTER_SCOPE; } -> META_OUTER_SCOPE',
    'export const xe = process.env; export const x = xe.META_EXPORTED_REF; -> META_EXPORTED_REF',
    "let le = { ...process.env }; export const l = le['META_LET_COPY']; -> META_LET_COPY",
    'export const dd = () => { const fe = process.env; const { META_FN_DESTR } = fe; return META_FN_DESTR; }; -> META_FN_DESTR',
  ], 'today\'s four shapes and the three new ones, the alias in a function or an enclosing scope, exported, let; each token is held (no NORN_* row)');
  const miss = js('miss');
  for (const l of ['cfg.META_NOT_ENV', 'opts.MAX', "cfg['META_NOT_ENV_TOO']", 'K.NAME', '{ META_NOT_ENV_DESTR } = cfg', 'p.LENGTH', '{ NORN_LISTED } = process.env']) assert.ok(miss.some(x => x.includes(l)), `the miss reads ${l}`);
  assert.deepEqual(tokens('miss'), [], 'an object that is not the environment finds nothing; a listed NORN_* name destructured passes');
});
test('K21: allow is a param - a project\'s overrides.json names its own token and env table, and the listed names follow it', () => {
  const d = mkTmp('slop-k21-'); fs.mkdirSync(path.join(d, 'rules', 'slop'), { recursive: true });
  fs.writeFileSync(path.join(d, 'rules', 'slop', 'overrides.json'), JSON.stringify({ K21: { params: { allow: { token: '^HL_', listed_in: 'docs/env.md' } } } }));
  const own = effectiveRules({ projectDir: d }).find(r => r.id === 'K21'), built = AST.find(r => r.id === 'K21');
  assert.deepEqual(own.allow, { token: '^HL_', listed_in: 'docs/env.md' });
  const src = 'export const a = process.env.NORN_LISTED;\nexport const b = process.env.HL_LISTED;\n';
  const repo = fxRepo({ base: { 'a.mjs': 'export const a = 1;\n' }, head: { 'a.mjs': src, 'engine/lib/slop/env.md': '| NORN_LISTED | x |\n', 'docs/env.md': '| HL_LISTED | x |\n' } });
  const hit = (line, name) => ({ file: 'a.mjs', ruleId: 'K21.js.0.JavaScript', line, column: 18, endLine: line, text: `process.env.${name}` });
  const tool = (run, side) => JSON.stringify(side === 'head' ? [hit(1, 'NORN_LISTED'), hit(2, 'HL_LISTED')] : []);
  const names = rule => slopCheck({ repo, base: 'main', rules: [rule], tool }).findings.filter(f => f.new).map(f => f.token);
  assert.deepEqual(names(built), ['HL_LISTED'], 'built-in: NORN_* listed in engine/lib/slop/env.md');
  assert.deepEqual(names(own), ['NORN_LISTED'], 'the project\'s: HL_* listed in docs/env.md');
  fs.writeFileSync(path.join(d, 'rules', 'slop', 'overrides.json'), JSON.stringify({ K21: { params: { allow: { token: '^HL_' } } } }));
  assert.throws(() => effectiveRules({ projectDir: d }), /overrides\.json K21: allow is \{ token \(a regex\), listed_in \(a file\) \}/);
});
test('ast-grep fails closed: exit 8 (a rule that does not parse), an ERROR: line at exit 0, output that is not JSON; each is ONE BLOCK could not run per ast rule', () => {
  assert.throws(() => astGrepOut({ status: 8, stdout: '', stderr: 'Error: Cannot parse rule rules.yml\nHelp: x\n╰▻ Kind `no_such_kind` is invalid.\n' }, 'd', 'd/t'), /^Error: ast-grep exited 8: Error: Cannot parse rule rules\.yml \.\.\. ╰▻ Kind `no_such_kind` is invalid\.$/);
  assert.throws(() => astGrepOut({ status: 0, stdout: '', stderr: 'ERROR: nope: The system cannot find the file specified. (os error 2)\n' }, 'd', 'd/t'), /ast-grep exited 0: ERROR: nope/);
  assert.throws(() => astGrepOut({ status: 0, stdout: 'not json\n', stderr: '' }, 'd', 'd/t'), /ast-grep output is not JSON/);
  const m = (file, line, col, id) => JSON.stringify({ text: 'x', file, ruleId: id, range: { start: { line, column: col }, end: { line, column: col + 1 } } });
  assert.deepEqual(JSON.parse(astGrepOut({ status: 0, stdout: [m('t/b.py', 3, 0, 'K2.py.0.Python'), m('t/a.mjs', 0, 4, 'K2.js.0.JavaScript')].join('\n') + '\n', stderr: '' }, 'd', 'd/t')),
    [{ file: 'a.mjs', ruleId: 'K2.js.0.JavaScript', line: 1, column: 5, endLine: 1, text: 'x' }, { file: 'b.py', ruleId: 'K2.py.0.Python', line: 4, column: 1, endLine: 4, text: 'x' }], 'sorted, 1-based, relative');
  const repo = fxRepo({ base: { 'a.mjs': 'export const a = 1;\n' }, head: { 'a.mjs': 'export const a = 2;\n', 'tests/a.test.mjs': 'export const b = 1;\n' } });
  const exit8 = () => astGrepOut({ status: 8, stdout: '', stderr: 'Error: Cannot parse rule rules.yml\n' }, 'd', 'd/t');
  const r = slopCheck({ repo, base: 'main', rules: AST, tool: exit8 });
  const why = x => [x.id, '*', 'could not run: ast-grep exited 8: Error: Cannot parse rule rules.yml'];
  assert.deepEqual(r.blocks.map(b => [b.rule, b.file, b.msg]), AST.filter(x => !x.shadow).map(why));
  assert.deepEqual(r.findings.filter(f => f.unrun && f.shadow).map(b => [b.rule, b.file, b.msg]), AST.filter(x => x.shadow).map(why), 'a shadow ast rule (T4, T5) is recorded, never held');
  assert.deepEqual(r.ran, []);
});

test('checkBranch: the rules of the project folder join the check; K22 passes a cited open id and holds a closed one', () => {
  const repo = mkTmp('slop-branch-'), git = (...a) => { const r = spawnSync('git', a, { cwd: repo, encoding: 'utf8', windowsHide: true }); if (r.status) throw new Error(r.stderr); };
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't'); git('config', 'core.autocrlf', 'false');
  fs.mkdirSync(path.join(repo, 'docs')); fs.writeFileSync(path.join(repo, 'docs', 'guide.md'), '# Guide\n'); git('add', '-A'); git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feat/x');
  fs.writeFileSync(path.join(repo, 'docs', 'guide.md'), '# Guide\n\nThen `oldtool stop`.\n');
  fs.writeFileSync(path.join(repo, 'a.mjs'), '// for now the retry is off (RM-1)\n// a stop-gap until RM-2 lands\nexport const a = 1;\n');
  git('add', '-A'); git('commit', '-qm', 'head');
  const c = checkBranch({ repo, projectDir: SYNTH, tool: () => null });
  assert.ok(c.result.ran.includes('P-retired') && !c.result.ran.includes('K11'), c.result.ran.join(' '));
  assert.deepEqual(c.result.findings.filter(f => f.rule === 'P-retired').map(f => [f.token, f.new]), [['oldtool stop', true]]);
  assert.equal(c.result.findings.filter(f => f.rule === 'K22').every(f => f.shadow), true, 'the synthetic overrides put K22 in shadow');
  const states = { 'RM-1': 'open', 'RM-2': 'dropped' };
  const r = slopCheck({ repo, base: 'main', rules: effectiveRules().filter(x => x.id === 'K22'), resolve: id => states[id] ?? null });
  assert.deepEqual(r.blocks.map(b => b.line), [2], 'line 1 cites an open item');
  assert.match(r.blocks[0].msg, /RM-2 is dropped$/);
  // the project's own state resolves RM ids from the roadmap's item events (they are not in the records fold): open passes, dropped holds
  const state = mkTmp('slop-state-'), item = (ev, id, data) => record(state, { kind: 'item', ev, id, by: 'controller', data }, { views: false });
  const theme = item('create', undefined, { title: 'T', kind: 'theme' }).id;
  const one = item('create', undefined, { title: 'one', kind: 'item', parent: theme }).id, two = item('create', undefined, { title: 'two', kind: 'item', parent: theme }).id;
  item('drop', two, { why: 'w', ref: 'DEC-1' });
  fs.writeFileSync(path.join(repo, 'a.mjs'), `// for now the retry is off (${one})\n// a stop-gap until ${two} lands\nexport const a = 1;\n`);
  git('add', '-A'); git('commit', '-qm', 'cite the state ids');
  const s = checkBranch({ repo, state, rules: effectiveRules().filter(x => x.id === 'K22'), tool: () => null });
  assert.deepEqual(s.result.blocks.map(b => [b.line, b.msg.split(': ').pop()]), [[2, `${two} is dropped`]], `${one} resolves open from the state`);
});
