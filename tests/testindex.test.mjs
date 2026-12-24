// SPEC dash-owner-1123 s.1 (T1, T2, T4-T7 data side): `norn tests index` (lib/testindex.mjs) and the Tests tab's parts over it
// (testscli testsPart: suite, case, impact, runtime). A synthetic repo: 3 test files, 1 helper, 4 sources, a fixture folder; a synthetic
// cache log and case log. Sandbox only (mkTmp).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { scanCases, buildIndex, impactOf } from '../engine/lib/testindex.mjs';
import { repoIndex, depsOf, cacheDirOf } from '../engine/lib/testcache.mjs';
import { testsPart, tickTests } from '../engine/lib/testscli.mjs';
import { pickInRepo } from '../engine/lib/testpolicy.mjs';
import { pickTests } from '../engine/lib/cisuite.mjs';
import { CODE_STORE_SCHEMA } from '../engine/lib/rustbin.mjs';

test.after(cleanTmp);
const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const NORN = path.join(REPO, 'engine', 'bin', 'norn.mjs');
const ONE = `import test from 'node:test';
import { a } from '../engine/a.mjs';
test('alpha: reads a ) in a string', async t => {
  const s = ')', r = /\\)/, u = \`(\${'('}\`;   // a ( in a comment
  /* ) */
  await t.test('inner one', () => {});
});
test('plain title', () => {});
`;
const TWO = `import test from 'node:test';
import { h } from './helpers/h.mjs';
import { b } from '../engine/b.mjs';
// the comment line wins
test('two: covers b and c', () => {
});
`;
const THREE = `import test from 'node:test';
import { b } from '../engine/b.mjs';
const data = 'tests/fixtures/fx/data.txt';
test('three: reads its fixture', () => {});
`;
function world() {
  const d = mkTmp('meta-tix-'), repo = path.join(d, 'repo'), state = path.join(d, 'state', 'kestrel'), w = (f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); };
  w('engine/a.mjs', "import { b } from './b.mjs';\nexport const a = b;\n"); w('engine/b.mjs', 'export const b = 1;\n'); w('engine/c.mjs', 'export const c = 1;\n'); w('engine/d.mjs', 'export const d = 1;\n');
  w('tests/helpers/h.mjs', "export { c as h } from '../../engine/c.mjs';\n"); w('tests/fixtures/fx/data.txt', 'x\n');
  w('tests/one.test.mjs', ONE); w('tests/two.test.mjs', TWO); w('tests/three.test.mjs', THREE);
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('add', '-A'); g('commit', '-q', '-m', 'base');
  const cache = cacheDirOf(state), rows = (f, xs) => { fs.mkdirSync(cache, { recursive: true }); fs.writeFileSync(path.join(cache, f), xs.map(x => JSON.stringify(x) + '\n').join('')); };
  const norn = (...a) => spawnSync(process.execPath, [NORN, 'tests', ...a, '--state', state, '--repo', repo], { encoding: 'utf8', cwd: repo });
  const read = f => JSON.parse(fs.readFileSync(path.join(state, 'tests', f), 'utf8'));
  return { repo, state, rows, norn, read, sha: execFileSync('git', ['-C', repo, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim() };
}
const ran = (file, ms, at) => ({ at, run: 'RUN-1', file, key: 'k', how: 'ran', ok: true, ms, saved_ms: 0, by: 'RUN-1' });

test('T1 norn tests index: cases.json (id, line, span, desc), impact.json = the inverse of depsOf minus tests/ and fixtures, times.json medians', () => {
  const w = world();
  w.rows('log.jsonl', [10, 20, 30, 40, 50, 60].map((ms, i) => ran('tests/one.test.mjs', ms, `2026-11-2${i}T00:00:00Z`)).concat([{ ...ran('tests/two.test.mjs', 7, '2026-11-22T00:00:00Z') }, { ...ran('tests/two.test.mjs', 900, '2026-11-22T01:00:00Z'), how: 'reused' }, ran('tests/elsewhere.test.mjs', 5, '2026-11-22T00:00:00Z')]));
  const r = w.norn('index');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /tests index: 5 test cases in 3 files; 3 source files covered, 1 with no importing test found; 2 files timed/);
  const c = w.read('cases.json');
  assert.equal(c.sha, w.sha); assert.ok(c.at);
  const by = Object.fromEntries(c.cases.map(x => [x.id, x]));
  assert.deepEqual(Object.keys(by).sort(), ['tests/one.test.mjs::alpha: reads a ) in a string', 'tests/one.test.mjs::alpha: reads a ) in a string::inner one', 'tests/one.test.mjs::plain title', 'tests/three.test.mjs::three: reads its fixture', 'tests/two.test.mjs::two: covers b and c']);
  const alpha = by['tests/one.test.mjs::alpha: reads a ) in a string'];
  assert.deepEqual([alpha.file, alpha.name, alpha.line, alpha.lines, alpha.desc], ['tests/one.test.mjs', 'alpha: reads a ) in a string', 3, 5, 'reads a ) in a string'], 'the span skips the ) in a string, a regex, a template and comments');
  assert.deepEqual([by['tests/one.test.mjs::alpha: reads a ) in a string::inner one'].line, by['tests/one.test.mjs::plain title'].desc, by['tests/two.test.mjs::two: covers b and c'].desc], [6, 'plain title', 'the comment line wins']);
  assert.deepEqual(c.files['tests/two.test.mjs'], { lines: 7, cases: 1 });
  const im = w.read('impact.json'), ix = repoIndex(w.repo), inv = {};
  for (const t of ['tests/one.test.mjs', 'tests/three.test.mjs', 'tests/two.test.mjs']) for (const f of depsOf(t, ix)) if (!f.startsWith('tests/')) (inv[f] ??= []).push(t);
  assert.deepEqual(im.sources, inv, 'exactly the inverse of depsOf, tests/ (the helper, the fixture) dropped');
  assert.deepEqual(im.sources, { 'engine/a.mjs': ['tests/one.test.mjs'], 'engine/b.mjs': ['tests/one.test.mjs', 'tests/three.test.mjs', 'tests/two.test.mjs'], 'engine/c.mjs': ['tests/two.test.mjs'] });
  assert.deepEqual([im.suite, im.sha, im.uncovered], ['node:test', w.sha, ['engine/d.mjs']]);
  assert.deepEqual(w.read('times.json').files, [{ file: 'tests/one.test.mjs', ms: 40 }, { file: 'tests/two.test.mjs', ms: 7 }], 'the median of the last 5 ran rows; reused rows and other repos\' files left out');
  assert.deepEqual([w.read('times.json').tests, w.read('times.json').test_files], [5, 3], 'the index\'s counts, for the page\'s summary: every file, timed or not');
});

test('RM-a-55 buildIndex: one index - node cases carry runner node:test, a pytest / cargo part joins cases, sources and tests rows (all inferred); a graph n/a is said, never guessed', () => {
  const w = world(), ix = repoIndex(w.repo), tests = ['tests/one.test.mjs', 'tests/three.test.mjs', 'tests/two.test.mjs'];
  const part = { cases: [{ id: 'py/tests/test_a.py::test_a', file: 'py/tests/test_a.py', name: 'test_a', line: 1, lines: 2, desc: 'test_a', runner: 'pytest' }], files: { 'py/tests/test_a.py': { lines: 2, cases: 1 } },
    tests: { 'py/tests/test_a.py': { runner: 'pytest', basis: 'inferred', dir: 'py', id: 'tests/test_a.py' } }, sources: { 'engine/b.mjs': ['py/tests/test_a.py'], 'py/a.py': ['py/tests/test_a.py'] },
    uncovered: ['py/lone.py'], graph: { commit: 'c'.repeat(40), tree: 't'.repeat(40) }, partial: [] };
  const idx = buildIndex({ ix, tests, code: ['engine/d.mjs'], sha: 'abc', graph: part });
  assert.ok(idx.cases.cases.filter(c => c.file.startsWith('tests/')).every(c => c.runner === 'node:test'));
  assert.deepEqual([idx.cases.cases.length, idx.cases.files['py/tests/test_a.py'], idx.impact.suite], [6, { lines: 2, cases: 1 }, 'node:test + pytest']);
  assert.deepEqual(idx.impact.sources['engine/b.mjs'], ['tests/one.test.mjs', 'tests/three.test.mjs', 'tests/two.test.mjs', 'py/tests/test_a.py']);
  assert.deepEqual([idx.impact.sources['py/a.py'], idx.impact.uncovered, idx.impact.graph.commit], [['py/tests/test_a.py'], ['engine/d.mjs', 'py/lone.py'], 'c'.repeat(40)]);
  assert.ok(Object.values(idx.impact.tests).every(r => r.basis === 'inferred') && idx.impact.tests['tests/two.test.mjs'].runner === 'node:test');
  const na = buildIndex({ ix, tests, code: ['engine/d.mjs'], sha: 'abc', graph: { na: 'norn-code is not built' } });
  assert.deepEqual([na.impact.graph, na.impact.suite, na.cases.cases.length], [{ v: CODE_STORE_SCHEMA, na: 'norn-code is not built' }, 'node:test', 5]);
});

// of the 55 files norn's page named, 9 held cargo tests and 28 were fixtures (2026-12-24)
test('"no test found that imports them" names source files alone: no file that holds tests, no helper of a test, no fixture', () => {
  const w = world(), part = { cases: [], files: {}, tests: { 'rs/src/calls.rs': { runner: 'cargo', basis: 'inferred', dir: 'rs' } }, sources: {}, uncovered: ['py/lone.py', 'py/tests/helper.py', 'tests/fixtures/graph/x.py'], graph: { commit: 'c'.repeat(40), tree: 't'.repeat(40) }, partial: [] };
  assert.deepEqual(buildIndex({ ix: repoIndex(w.repo), tests: ['tests/two.test.mjs'], code: ['engine/c.mjs', 'engine/d.mjs', 'rs/src/calls.rs'], sha: 'abc', graph: part }).impact.uncovered, ['engine/d.mjs', 'py/lone.py']);
});

test('T2 pickRun: the new impact.json leaves the light pick unchanged (static deps include every direct import); times.json orders it fastest-first', () => {
  const w = world(), changed = ['engine/a.mjs', 'engine/b.mjs', 'engine/c.mjs'];
  const before = pickInRepo(w.repo, w.state, 'light', changed);
  w.rows('log.jsonl', [ran('tests/two.test.mjs', 7, '2026-11-22T00:00:00Z'), ran('tests/three.test.mjs', 900, '2026-11-22T00:00:00Z')]);
  assert.equal(w.norn('index').status, 0);
  const timed = pickInRepo(w.repo, w.state, 'light', changed);
  fs.rmSync(path.join(w.state, 'tests', 'times.json'));
  const withImpact = pickInRepo(w.repo, w.state, 'light', changed);
  assert.deepEqual(withImpact, before, 'impact.json alone: the same pick');
  assert.deepEqual(before.run, ['tests/one.test.mjs', 'tests/three.test.mjs'], 'untimed: by name');
  assert.deepEqual(timed.run, ['tests/one.test.mjs', 'tests/two.test.mjs'], 'timed: b.mjs takes its fastest importer');
});

test('tickTests also starts tests index, detached, when impact.json is not at HEAD and no index started in the last 10 min', () => {
  const w = world(), calls = [], spawnFn = (exe, args) => (calls.push(args.slice(1, 3).join(' ')), { pid: 1 }), p = { file: 'p.json', root: w.repo }, now = Date.parse('2026-11-22T12:00:00Z'); // midday UTC: now + 30 min stays on git-history's day
  fs.mkdirSync(path.join(w.state, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'tests', 'git-history.json'), JSON.stringify({ at: new Date(now).toISOString(), points: [] }));
  assert.match(tickTests(p, w.state, { metaCmd: 'norn.mjs', spawnFn, now }), /tests index: started pid 1/);
  assert.equal(tickTests(p, w.state, { metaCmd: 'norn.mjs', spawnFn, now: now + 60e3 }), null, 'not again within 10 min');
  assert.match(tickTests(p, w.state, { metaCmd: 'norn.mjs', spawnFn, now: now + 11 * 60e3 }), /tests index: started/);
  fs.writeFileSync(path.join(w.state, 'tests', 'impact.json'), JSON.stringify({ at: 'x', sha: w.sha, sources: {} }));
  assert.equal(tickTests(p, w.state, { metaCmd: 'norn.mjs', spawnFn, now: now + 30 * 60e3 }), null, 'the map is at HEAD: nothing to start');
  assert.deepEqual(calls, ['tests index', 'tests index']);
  // the map of a pytest / cargo suite comes from the code graph: one that an older norn-code gave is made again, though HEAD stands still
  const at = graph => { fs.writeFileSync(path.join(w.state, 'tests', 'impact.json'), JSON.stringify({ at: 'x', sha: w.sha, sources: {}, graph })); fs.rmSync(path.join(w.state, 'tests', 'index.started'), { force: true }); return tickTests(p, w.state, { metaCmd: 'norn.mjs', spawnFn, now: now + 60 * 60e3 }); };
  assert.deepEqual([at({ v: CODE_STORE_SCHEMA }), at({ v: CODE_STORE_SCHEMA, na: 'norn-code cannot build' }), at({ commit: w.sha })], [null, null, 'tests index: started pid 1']);
});

// pytest-reader S1: a pytest suite (Solve Shack) gets its first index from the tick too; before, only a node:test suite or an existing impact.json did
test('tickTests starts tests index for a pytest suite with no impact.json yet; not again within 10 min', () => {
  const d = mkTmp('meta-tix-py-'), repo = path.join(d, 'repo'), state = path.join(d, 'state'), now = Date.parse('2026-11-22T12:00:00Z'), calls = [];
  const spawnFn = (exe, args) => (calls.push(args.slice(1, 3).join(' ')), { pid: 1 }), p = { file: 'p.json', root: repo };
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true }); fs.writeFileSync(path.join(repo, 'tests', 'test_x.py'), 'def test_x():\n    assert 1\n');
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore', windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('add', '-A'); g('commit', '-q', '-m', 'base');
  fs.mkdirSync(path.join(state, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(state, 'tests', 'git-history.json'), JSON.stringify({ at: new Date(now).toISOString(), points: [] }));
  assert.equal(tickTests(p, state, { metaCmd: 'norn.mjs', spawnFn, now }), 'tests index: started pid 1');
  assert.equal(tickTests(p, state, { metaCmd: 'norn.mjs', spawnFn, now: now + 60e3 }), null, 'not again within 10 min');
  assert.deepEqual(calls, ['tests index']);
  // ci-junit-tests: a project with `ci` also gets `norn tests ci-sync` (its CI runs' junit), at most once per 10 min
  const ci = { ...p, ci: { repo: 'o/mono' } };
  assert.equal(tickTests(ci, state, { metaCmd: 'norn.mjs', spawnFn, now: now + 2 * 60e3 }), 'tests ci-sync: started pid 1');
  assert.equal(tickTests(ci, state, { metaCmd: 'norn.mjs', spawnFn, now: now + 5 * 60e3 }), null);
  assert.equal(tickTests(ci, state, { metaCmd: 'norn.mjs', spawnFn, now: now + 13 * 60e3 }), 'tests index: started pid 1; tests ci-sync: started pid 1');
});

const caseRow = (id, ms, at, o = {}) => ({ at, run: o.run ?? 'RUN-a-1', state: o.state ?? 'kestrel', file: id.split('::')[0], id, ms, ok: o.ok ?? true });
function indexed() {
  const w = world();
  assert.equal(w.norn('index').status, 0);
  const A = 'tests/one.test.mjs::alpha: reads a ) in a string', P = 'tests/one.test.mjs::plain title', T = 'tests/two.test.mjs::two: covers b and c';
  w.rows('cases.jsonl', [caseRow(A, 10, '2026-11-22T10:00:00Z'), caseRow(A, 30, '2026-11-22T11:00:00Z', { ok: false }), caseRow(A, 12, '2026-11-22T12:00:00Z', { run: 'RUN-a-9' }),
    caseRow(P, 2, '2026-11-22T10:00:00Z'), caseRow(T, 500, '2026-11-22T09:00:00Z'), caseRow(T, 700, '2026-11-22T09:30:00Z', { state: 'other-project' })]);
  return { ...w, A, P, T, now: Date.parse('2026-11-23T00:00:00Z') };
}

test('T4 suite part: every case with lines, last and median ms, runs; "not run here" = no row; sort, filter, the cap', () => {
  const w = indexed(), part = o => testsPart(w.state, 'suite', { now: w.now, ...o }).list;
  const s = part();
  assert.deepEqual([s.total, s.files, s.sort, s.shown], [5, 3, 'slowest', 5]);
  assert.deepEqual(s.rows.map(r => [r.id, r.last, r.median, r.runs]), [[w.T, 500, 500, 1], [w.A, 12, 12, 3], [w.P, 2, 2, 1],
    ['tests/one.test.mjs::alpha: reads a ) in a string::inner one', null, null, 0], ['tests/three.test.mjs::three: reads its fixture', null, null, 0]], 'slowest median first; another project\'s row is not ours; unrun last');
  assert.deepEqual(part({ sort: 'longest' }).rows.slice(0, 2).map(r => [r.id, r.lines]), [[w.A, 5], ['tests/two.test.mjs::two: covers b and c', 2]]);
  assert.deepEqual(part({ sort: 'file' }).rows.map(r => r.file), ['tests/one.test.mjs', 'tests/one.test.mjs', 'tests/one.test.mjs', 'tests/three.test.mjs', 'tests/two.test.mjs']);
  assert.deepEqual(part({ sort: 'newest' }).rows.slice(0, 2).map(r => r.id), [w.A, w.P], 'the latest run first');
  assert.deepEqual(part({ q: 'TWO.test' }).rows.map(r => r.id), [w.T], 'the filter matches name or file, any case');
  const capped = part({ limit: 2 });
  assert.deepEqual([capped.rows.length, capped.shown, capped.matched], [2, 2, 5]);
  assert.equal(testsPart(mkTmp('meta-tix-none-'), 'suite', {}).list, null, 'no index yet');
});

test('T5 case part: its runs newest first, its file\'s sole-guard sources, the alerts whose title starts with its id', () => {
  const w = indexed(), alerts = [{ id: 'Q-7', title: `${w.A} failed 3 times under load` }, { id: 'Q-8', title: `${w.P} failed` }];
  const c = testsPart(w.state, 'case', { case: w.A, alerts, now: w.now }).case;
  assert.deepEqual([c.id, c.line, c.lines, c.desc], [w.A, 3, 5, 'reads a ) in a string']);
  assert.deepEqual(c.runs.map(r => [r.run, r.ms, r.ok]), [['RUN-a-9', 12, true], ['RUN-a-1', 30, false], ['RUN-a-1', 10, true]]);
  assert.deepEqual([c.median, c.max, c.fails], [12, 30, 1]);
  assert.deepEqual([c.reaches, c.sole], [['engine/a.mjs', 'engine/b.mjs'], ['engine/a.mjs']]);
  assert.deepEqual(c.alerts.map(a => a.id), ['Q-7']);
  assert.equal(testsPart(w.state, 'case', { case: 'tests/nope.test.mjs::x' }).case, null);
});

test('T6 impact part: per test file what it reaches and is the sole guard of; the sources no test reaches', () => {
  const w = indexed(), im = testsPart(w.state, 'impact', {});
  assert.deepEqual(im.files.map(f => [f.file, f.reaches, f.sole]), [['tests/one.test.mjs', 2, ['engine/a.mjs']], ['tests/two.test.mjs', 2, ['engine/c.mjs']], ['tests/three.test.mjs', 1, []]]);
  assert.deepEqual(im.files[0].areas, [['engine', 2]]);
  assert.deepEqual(im.uncovered, ['engine/d.mjs']);
  assert.deepEqual(im.impact.sources, ['engine/a.mjs', 'engine/b.mjs', 'engine/c.mjs'], 'the existing Impact fields stay');
  const f = path.join(w.state, 'tests', 'impact.json'), map = w.read('impact.json');
  fs.writeFileSync(f, JSON.stringify({ ...map, sources: { ...map.sources, 'docs/p.md': ['tests/two.test.mjs'], 'docs/p.png': ['tests/two.test.mjs'] } }));
  const { covered, sources } = testsPart(w.state, 'impact', {}).impact;
  assert.deepEqual([covered, sources.length], [3, 5], 'a doc and a picture a header names can be picked: no source file the suite covers');
});

test('T7 runtime part: per case its median and max over the last 7 days, for outliers()', () => {
  const w = indexed(), rt = testsPart(w.state, 'runtime', { now: w.now });
  assert.deepEqual(rt.medians.map(c => [c.id, c.value, c.max, c.runs]), [[w.T, 500, 500, 1], [w.A, 12, 30, 3], [w.P, 2, 2, 1]]);
  assert.equal(rt.medians[1].label, 'alpha: reads a ) in a string');
  assert.deepEqual(testsPart(w.state, 'runtime', { now: w.now + 8 * 86400e3 }).medians, [], 'older than 7 days: gone');
});

// ci-junit-tests: a row with `ci` ran on a CI runner (ciwatch.mjs ciJunit): its times sit beside this machine's, never in one median
const ciRow = (id, ms, at, run, o = {}) => ({ ...caseRow(id, ms, at, { run: null, ok: o.ok }), ci: { run, sha: `${run}abcdef`, branch: o.branch ?? 'main', event: o.event ?? 'push' } });
function withCi() {
  const w = indexed(), { A, P, T } = w;
  fs.appendFileSync(path.join(cacheDirOf(w.state), 'cases.jsonl'), [ciRow(A, 4000, '2026-11-22T13:00:00Z', 11), ciRow(T, 9000, '2026-11-22T13:00:00Z', 11), ciRow(P, 50, '2026-11-22T13:00:00Z', 11),
    ciRow(A, 5000, '2026-11-22T14:00:00Z', 12, { ok: false }), ciRow(T, 8000, '2026-11-22T14:00:00Z', 12),
    ciRow(T, 99000, '2026-11-22T15:00:00Z', 13, { event: 'pull_request', branch: 'fix-x' })].map(r => JSON.stringify(r) + '\n').join(''));
  return w;
}
test('CI rows: the suite part keeps this machine\'s last / median / runs and puts the runner\'s apart (ci); sort ci = slowest in CI', () => {
  const w = withCi(), s = testsPart(w.state, 'suite', { now: w.now }).list;
  const row = id => s.rows.find(r => r.id === id);
  assert.deepEqual([row(w.A).last, row(w.A).median, row(w.A).runs], [12, 12, 3], 'local numbers: unchanged by the CI rows');
  assert.deepEqual(row(w.A).ci, { runs: 2, last: 5000, ok: false, at: '2026-11-22T14:00:00Z', run: 12, median: 4500 });
  assert.deepEqual([row(w.T).last, row(w.T).median, row(w.T).ci.median, row(w.T).ci.last], [500, 500, 9000, 99000], 'T: 500 here; 8000 / 9000 / 99000 on the runner, never one median');
  assert.equal(s.none, null);
  assert.deepEqual(testsPart(w.state, 'suite', { sort: 'ci', now: w.now }).list.rows.slice(0, 3).map(r => r.id), [w.T, w.A, w.P]);
  const c = testsPart(w.state, 'case', { case: w.A, now: w.now }).case;
  assert.deepEqual([c.median, c.max, c.fails, c.runs.length], [12, 30, 1, 3], 'the drawer\'s runs here: local rows only');
  assert.deepEqual([c.ci.count, c.ci.median, c.ci.max, c.ci.fails], [2, 4500, 5000, 1]);
  assert.deepEqual(c.ci.runs.map(r => [r.run, r.ms, r.ok, r.branch, r.event]), [[12, 5000, false, 'main', 'push'], [11, 4000, true, 'main', 'push']], 'newest first');
  const rt = testsPart(w.state, 'runtime', { now: w.now });
  assert.deepEqual(rt.medians.map(x => [x.id, x.value, x.runs]), [[w.T, 500, 1], [w.A, 12, 3], [w.P, 2, 1]], 'Slowest tests: this machine\'s medians only');
  assert.deepEqual({ ...rt.ci_main, slow: rt.ci_main.slow.map(x => [x.id, x.ms, x.ok]) }, { run: 12, sha: '12abcdef', branch: 'main', at: '2026-11-22T14:00:00Z', cases: 2, ms: 13000, fails: 1,
    slow: [[w.T, 8000, true], [w.A, 5000, false]], files: [{ file: 'tests/two.test.mjs', ms: 8000, cases: 1 }, { file: 'tests/one.test.mjs', ms: 5000, cases: 1 }] }, 'the last run of main (a pull request\'s run is not main), slowest first');
  assert.equal(rt.ci_main.slow[1].label, 'alpha: reads a ) in a string');
});

test('no time at all: the suite part says why in one line (no CI read / CI read without the artifact / a gh error)', () => {
  const w = world();
  assert.equal(w.norn('index').status, 0);
  const none = () => testsPart(w.state, 'suite', {}).list.none;
  assert.match(none(), /^no run recorded: no test of this project ran on this machine .* no CI run was read/);
  const memo = path.join(w.state, 'tests', 'ci-junit.json');
  fs.writeFileSync(memo, JSON.stringify({ error: 'gh exited 4: not logged in', runs: {} }));
  assert.match(none(), /reading its CI failed: gh exited 4: not logged in/);
  fs.writeFileSync(memo, JSON.stringify({ error: null, runs: { 1: { how: 'none' }, 2: { how: 'none' } } }));
  assert.equal(none(), 'no run recorded: this project\'s suite runs in GitHub CI and its workflow uploads no junit artifact (2 run(s) read, none with a norn-junit artifact: docs/TESTING.md, Test times from CI)');
  w.rows('cases.jsonl', [caseRow('tests/one.test.mjs::plain title', 2, '2026-11-22T10:00:00Z')]);
  assert.equal(none(), null, 'one timed case: the rows show');
});

test('scanCases: describe and it make a title path; a title with ${} has no static id', () => {
  const cs = scanCases('tests/x.test.mjs', "describe('d', () => {\n  it('x', () => {});\n  for (const n of [1]) test(`n ${n}`, () => { it('in', () => {}); });\n});\n");
  assert.deepEqual(cs.map(c => [c.name, c.line, c.lines]), [['d::x', 2, 1]]);
});

// task-NORN-TEST-READS (DEC-a-648): a `// reads:` header is an edge from a non-code file to the test that declares it - `norn tests for`
// names the test - but no coverage of code: a `**` header changes neither a module's covering tests nor `uncovered`
test('impact: a non-code file a // reads: header matches names its declaring tests; a ** header leaves code coverage and uncovered unchanged', () => {
  const w = world(), put = (f, t) => { fs.mkdirSync(path.dirname(path.join(w.repo, f)), { recursive: true }); fs.writeFileSync(path.join(w.repo, f), t); };
  put('.github/workflows/pr.yml', 'on: pull_request\n'); put('docs/x.md', '# x\n');
  put('tests/ci.test.mjs', "// the workflows\n// reads: .github/workflows/*.yml\nimport test from 'node:test';\ntest('ci', () => {});\n");
  put('tests/lint.test.mjs', "// reads: **\nimport test from 'node:test';\ntest('lint', () => {});\n");
  const base = ['tests/one.test.mjs', 'tests/three.test.mjs', 'tests/two.test.mjs'], code = ['engine/a.mjs', 'engine/b.mjs', 'engine/c.mjs', 'engine/d.mjs'];
  const before = impactOf(repoIndex(w.repo), base, code), after = impactOf(repoIndex(w.repo), [...base, 'tests/ci.test.mjs', 'tests/lint.test.mjs'], code);
  assert.deepEqual([after.sources['.github/workflows/pr.yml'], after.sources['docs/x.md']], [['tests/ci.test.mjs', 'tests/lint.test.mjs'], ['tests/lint.test.mjs']]);
  assert.deepEqual(Object.fromEntries(code.filter(f => f in after.sources).map(f => [f, after.sources[f]])), before.sources, 'a module\'s covering tests: the same');
  assert.deepEqual(after.uncovered, before.uncovered, 'uncovered: the same (engine/d.mjs)');
  assert.ok(!Object.keys(after.sources).some(f => f.startsWith('tests/')), 'tests/ files are no sources');
  assert.equal(w.norn('index').status, 0);
  const r = w.norn('for', '.github/workflows/pr.yml');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\.github\/workflows\/pr\.yml: tests\/ci\.test\.mjs tests\/lint\.test\.mjs/);
});

// NORN-IMPACT-READS: a fresh stored pass's recorded reads are read edges from the non-code files it read to its test - `norn tests for`
// names the test with its basis (recorded, the pass's key and age); a stale pass or one of a gone test gives none; code files keep their
// static edges and uncovered stays the deps'
test('impact: a stored pass whose reads name a doc gives doc -> test (recorded, with basis); stale / gone-test records give none; code untouched', () => {
  const w = world(), put = (f, t) => fs.writeFileSync(path.join(w.repo, f), t);
  fs.mkdirSync(path.join(w.repo, 'docs')); put('docs/p.md', '# p\n'); put('docs/q.md', '# q\n');
  assert.equal(w.norn('index').status, 0);
  const before = w.read('impact.json');
  const cache = cacheDirOf(w.state), res = (k, r) => fs.writeFileSync(path.join(cache, `${k.repeat(40)}.json`), JSON.stringify({ ok: true, ms: 5, run: 'RUN-1', counts: {}, cases: [], ...r }));
  fs.mkdirSync(cache, { recursive: true });
  const now = new Date().toISOString(), files = { 'docs/p.md': 'h', 'engine/d.mjs': 'h', 'tests/fixtures/fx/data.txt': 'h' };
  res('a', { at: now, file: 'tests/one.test.mjs', reads: { files, dirs: {} } });
  res('b', { at: new Date(Date.now() - 25 * 3600e3).toISOString(), file: 'tests/two.test.mjs', reads: { files: { 'docs/q.md': 'h' }, dirs: {} } });
  res('c', { at: now, file: 'tests/gone.test.mjs', reads: { files: { 'docs/q.md': 'h' }, dirs: {} } });
  const r = w.norn('index');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /; 3 source files covered, 1 with no importing test found; [^\n]*1 non-code files with recorded readers/);
  const im = w.read('impact.json');
  assert.deepEqual(im.sources['docs/p.md'], ['tests/one.test.mjs']);
  assert.deepEqual(im.recorded, { 'docs/p.md': { 'tests/one.test.mjs': { basis: 'recorded', key: 'a'.repeat(40), at: now } } });
  assert.ok(!('docs/q.md' in im.sources), 'a stale pass and a gone test give no edge');
  assert.deepEqual([im.sources, im.uncovered], [{ ...before.sources, 'docs/p.md': ['tests/one.test.mjs'] }, before.uncovered], 'code edges and uncovered: unchanged (engine/d.mjs stays uncovered)');
  const f = w.norn('for', 'docs/p.md');
  assert.equal(f.status, 0, f.stderr);
  assert.match(f.stdout, /docs\/p\.md: tests\/one\.test\.mjs\n {2}recorded reads: tests\/one\.test\.mjs \(pass a{12}, 0 min old\)/);
  assert.match(f.stdout, /1 test file\(s\) to run, inferred \+ recorded/);
  assert.deepEqual(pickTests(['docs/p.md'], ['tests/one.test.mjs', 'tests/two.test.mjs'], f => fs.readFileSync(path.join(w.repo, f), 'utf8'), 20, im).run, ['tests/one.test.mjs'], 'the pick reads the edge');
});
