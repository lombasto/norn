// SloppaChoppa 2 S4 (SPEC 4.1, 4.4 U2): growth and structure numbers - the size line of a branch, the function and file ratchets
// (their moves; RM-42 S3's rules G1-G3 are tests/slop-growth.test.mjs), one point per landing, the week's top merges by growth, hotspots, fan-in and fan-out. Synthetic repos only (the repo is
// public); the ESLint numbers come from a fake tool that writes ESLint's own message shapes (recorded from a real run below).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ratchets, measureDiff, sizeLine, sizeOfNumstat, landingPoints, topMerges, hotspots, fanList, growthOf, renderGrowth, treeNumbers, structurePoint } from '../engine/lib/slop/measure.mjs';
import { functionsOf, MEASURE_RUN } from '../engine/lib/slop/fnmeasure.mjs';
import { graphAt, cycles } from '../engine/lib/codegraph.mjs';
import { hostWrite, slopSeries, slopLandings } from '../engine/lib/slop/host.mjs';
import { renderDaily, dailyReport } from '../engine/lib/slop/daily.mjs';
import { NO_TOOL } from './helpers/slop.mjs';
import { openPrs } from '../engine/lib/mergeland.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { record } from '../engine/lib/records.mjs';
import { checksAnswer } from './helpers/gh-checks.mjs';

const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const put = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const commit = (dir, files, msg) => { put(dir, files); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', msg); return git(dir, 'rev-parse', 'HEAD'); };
function repo() {
  const dir = mkTmp('meta-slop-measure-');
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  return dir;
}
const lines = (n, s = 'x') => Array.from({ length: n }, (_, i) => `const ${s}${i} = ${i};`).join('\n') + '\n';

// a fake ESLint for the measure run: each `function NAME(` line with a `// m c=C l=L d=D p=P` tail reports as the real rules do
// (head position, the numbers in the message); depth D is one max-depth report per level on the function's second line. A method
// with a quoted name (`'+'(a) {`) reports as ESLint does: "Method '+'"
function fakeEslint(run, side, { texts }) {
  assert.equal(run.id, MEASURE_RUN.id);
  return JSON.stringify([...texts].map(([f, text]) => ({ filePath: f, messages: text.split('\n').flatMap((l, i) => {
    const m = /(?:function (\w*)|'[^']+')\(.*\/\/ m c=(\d+) l=(\d+) d=(\d+) p=(\d+)/.exec(l), q = /'([^']+)'\(/.exec(l)?.[1];
    if (!m) return [];
    const at = { line: i + 1, column: l.search(/function|'/) + 1, endLine: i + 1, endColumn: l.indexOf('(') + 1 }, fn = q ? `Method '${q}'` : m[1] ? `Function '${m[1]}'` : 'Function';
    return [{ ruleId: 'max-lines-per-function', message: `${fn} has too many lines (${m[3]}). Maximum allowed is 0.`, ...at },
      ...(Number(m[5]) ? [{ ruleId: 'max-params', message: `${fn} has too many parameters (${m[5]}). Maximum allowed is 0.`, ...at }] : []),
      { ruleId: 'complexity', message: `${fn} has a complexity of ${m[2]}. Maximum allowed is 0.`, ...at },
      ...Array.from({ length: Number(m[4]) }, (_, d) => ({ ruleId: 'max-depth', message: `Blocks are nested too deeply (${d + 1}). Maximum allowed is 0.`, line: i + 2, column: 3 + d, endLine: i + 2, endColumn: 5 + d }))];
  }) })));
}
const fn = (name, { c = 1, l = 3, d = 0, p = 0, body = '' } = {}) => `export function ${name}(a) { // m c=${c} l=${l} d=${d} p=${p}\n${body}  return a;\n}\n`;
// one side of a file for `ratchets`: its text and its functions as the fake reports them
const at = (text, file = 'a.mjs') => ({ text, fns: functionsOf(JSON.parse(fakeEslint(MEASURE_RUN, 'head', { texts: new Map([[file, text]]) }))[0].messages.map(m => ({ file, rule: m.ruleId, line: m.line, column: m.column, endLine: m.endLine, endColumn: m.endColumn, msg: m.message })), text) });
const fnr = r => r.filter(x => x.ratchet === 'function').map(x => [x.name, x.metrics]);

test('functionsOf reads the numbers out of ESLint\'s messages (recorded from a real run): name, span, complexity, lines, depth, params', () => {
  const text = 'export function foo(a, b) {\n  if (a) {\n    for (const x of b) {\n      if (x) return 1;\n    }\n  }\n  return 2;\n}\nconst bar = (p) =>\n  p + 1;\n';
  const raw = [['max-lines-per-function', 1, 8, 20, "Function 'foo' has too many lines (8). Maximum allowed is 0."], ['max-params', 1, 8, 20, "Function 'foo' has too many parameters (2). Maximum allowed is 0."],
    ['max-statements', 1, 8, 20, "Function 'foo' has too many statements (4). Maximum allowed is 0."], ['complexity', 1, 8, 20, "Function 'foo' has a complexity of 4. Maximum allowed is 0."],
    ['max-depth', 2, 3, 5, 'Blocks are nested too deeply (1). Maximum allowed is 0.'], ['max-depth', 3, 5, 8, 'Blocks are nested too deeply (2). Maximum allowed is 0.'],
    ['max-depth', 4, 7, 9, 'Blocks are nested too deeply (3). Maximum allowed is 0.'], ['max-lines-per-function', 9, 13, 19, 'Arrow function has too many lines (2). Maximum allowed is 0.'],
    ['max-params', 9, 13, 19, 'Arrow function has too many parameters (1). Maximum allowed is 0.'], ['complexity', 9, 13, 19, 'Arrow function has a complexity of 1. Maximum allowed is 0.']]
    .map(([rule, line, column, endColumn, msg]) => ({ file: 'a.mjs', rule, line, column, endLine: line, endColumn, msg }));
  const fs2 = functionsOf(raw, text);
  assert.deepEqual(fs2.map(f => [f.key, f.line, f.end, f.complexity, f.lines, f.depth, f.params, f.statements]), [['foo#1', 1, 8, 4, 8, 3, 2, 4], ['bar#1', 9, 10, 1, 2, 0, 1, 0]]);
  assert.deepEqual(fs2[0].extract, [2, 6], 'the largest nested block: the if at depth 1 and its closing brace');
});

test('function ratchet: over a cap and grew, or newly crossing, is a move with base and head numbers; under the caps or not grown is none', () => {
  const body = '  a++;\n'.repeat(87);   // a real 90-line span: a span over the next functions would nest them
  const base = at(fn('big', { c: 25, l: 90, body }) + fn('small', { c: 3 }) + fn('cross', { c: 19 }) + fn('same', { c: 30 }));
  const head = at(fn('big', { c: 27, l: 90, body }) +fn('small', { c: 4 }) + fn('cross', { c: 21, d: 5, l: 6, body: '  if (a) {\n    a++;\n  }\n' }) + fn('same', { c: 30 }) + fn('fresh', { p: 7 }));
  const r = ratchets({ file: 'a.mjs', base, head });
  assert.deepEqual(r.map(x => [x.ratchet, x.name, x.metrics]), [
    ['function', 'big', { complexity: [25, 27] }], ['function', 'cross', { complexity: [19, 21], depth: [0, 5] }], ['function', 'fresh', { params: [null, 7] }]]);
  assert.ok(r.every(x => !('shadow' in x) && !('msg' in x)), 'RM-42 S3: a move is counted (movesOf), never printed: no shadow line, no text');
});

test('function ratchet: a new helper with one caller is its own function (G1\'s "extract lines a-b" clears it); a cut into two both over is two functions', () => {
  const caller = (name, c, help) => `export function ${name}(a) { // m c=${c} l=4 d=0 p=1\n  ${help}(a);\n  return a;\n}\n`, helper = (name, c) => `function ${name}(a) { // m c=${c} l=3 d=0 p=1\n  return a;\n}\n`;
  const grown = ratchets({ file: 'a.mjs', base: at(fn('main', { c: 27, l: 4 })), head: at(caller('main', 25, 'part') + helper('part', 5)) });
  assert.deepEqual(grown, [], 'main 27 gains 2 and gives a block of 5 to part: 25 and 5, no line (the fold said 27 -> 29)');
  const born = ratchets({ file: 'a.mjs', base: at(fn('other')), head: at(fn('other') + caller('feat', 9, 'help') + helper('help', 14)) });
  assert.deepEqual(born, [], 'a new function of 9 with a new helper of 14: no line (the fold said new -> 22)');
  const cut = ratchets({ file: 'a.mjs', base: at(fn('big', { c: 30 })), head: at(caller('big', 24, 'big2') + helper('big2', 28)) });
  assert.deepEqual(fnr(cut), [['big2', { complexity: [null, 28] }]]);
});

test('function ratchet: a function whose name is not a word (a method \'+\') is measured, the branch keeps its lines', () => {
  const dir = repo();
  commit(dir, { 'engine/a.mjs': fn('big', { c: 25 }) }, 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/x');
  const head = commit(dir, { 'engine/a.mjs': fn('big', { c: 27 }) + "export const ops = {\n  '+'(a) { // m c=2 l=3 d=0 p=1\n    return a;\n  },\n};\n" }, 'head');
  const m = measureDiff({ repo: dir, base: 'main', head, tool: fakeEslint });
  assert.equal(m.error, undefined, 'no "ratchets could not run"');
  assert.deepEqual(fnr(m.ratchets), [['big', { complexity: [25, 27] }]]);
});

test('function ratchet: a function moved to another file pairs with its old self there (moved unchanged: no line; moved and grown: its own base number)', () => {
  const mv = c => `export function mv(a) { // m c=${c} l=6 d=0 p=1\n  a.one();\n  a.two();\n  a.three();\n  return a;\n}\n`;
  const dir = repo();
  commit(dir, { 'engine/a.mjs': fn('keep') + mv(30), 'engine/c.mjs': fn('stay') + mv(30).replace('mv', 'gone') }, 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/x');
  const same = commit(dir, { 'engine/a.mjs': fn('keep'), 'engine/b.mjs': mv(30) }, 'moved');
  assert.deepEqual(measureDiff({ repo: dir, base: 'main', head: same, tool: fakeEslint }).ratchets, [], 'moved unchanged into a new file: no function line, no excess line');
  git(dir, 'rm', '-q', 'engine/c.mjs');
  const grown = commit(dir, { 'engine/b.mjs': mv(33), 'engine/d.mjs': mv(30).replace('mv', 'gone').replace('two', 'twice') }, 'grown');
  const r = measureDiff({ repo: dir, base: 'main', head: grown, tool: fakeEslint }).ratchets;
  assert.deepEqual(r.map(x => [x.file, x.name, x.metrics]), [['engine/b.mjs', 'mv', { complexity: [30, 33] }]], 'moved and grown: 30 -> 33, not new; gone moved out of a deleted file: no line');
});

test('lines metric: a function\'s own code lines (its nested functions\' lines are theirs, a comment or blank line nobody\'s); the span still ends where ESLint says', () => {
  const inner = (k, l) => `  function n${k}(a) { // m c=2 l=${l} d=0 p=1\n${'    a++;\n'.repeat(l - 2)}  }\n`;
  const closure = (grow, why = '') => `export function createX(a) { // m c=3 l=${300 + grow + (why ? 2 : 0)} d=0 p=1\n${Array.from({ length: 10 }, (_, k) => (k === 4 ? why : '') + inner(k, k === 4 ? 28 + grow : 28)).join('')}${'  a++;\n'.repeat(18)}}\n`;
  const base = at(closure(0)), head = at(closure(2)), x = head.fns.find(f => f.name === 'createX');
  assert.deepEqual([x.lines, x.span, x.line, x.end], [20, 302, 1, 302], 'own lines 302 - 10 nested (282), the span to the closing brace');
  assert.deepEqual(ratchets({ file: 'a.mjs', base, head }), [], 'a nested function grows by 2: the closure\'s own lines do not move');
  assert.deepEqual(ratchets({ file: 'a.mjs', base, head: at(closure(0, '\n  // why n4 is here\n')) }), [], 'a blank and a comment line above a nested function: the closure\'s own lines do not move');
  const big = l => at(fn('big', { l, body: '  a++;\n'.repeat(l - 3) }));
  assert.deepEqual(fnr(ratchets({ file: 'a.mjs', base: big(120), head: big(122) })), [['big', { lines: [120, 122] }]], 'a function of 120 own lines grows: a line, as before');
});

test('function ratchet pairing: an anonymous or same-named function pairs with itself, not with its neighbour, when one is added or removed above it', () => {
  const anon = (word, c, l = 3) => `run(function (a) { // m c=${c} l=${l} d=0 p=1\n${Array.from({ length: l - 2 }, (_, i) => `  ${word}${i}(a);\n`).join('')}});\n`;
  const fnr = r => r.filter(x => x.ratchet === 'function').map(x => [x.name, x.line, x.metrics]);
  const big = anon('keep', 30, 5), small = anon('small', 2), other = anon('other', 26, 4);
  assert.equal(at(small + big).fns.map(f => f.name).join(), '(anonymous),(anonymous)', 'the fake reports unnamed functions');
  assert.deepEqual(fnr(ratchets({ file: 'a.mjs', base: at(other + big), head: at(small + other + big) })), [], 'one added above: the unchanged ones pair with themselves');
  assert.deepEqual(fnr(ratchets({ file: 'a.mjs', base: at(small + other + big), head: at(other + big) })), [], 'one removed above: no ratchet');
  assert.deepEqual(fnr(ratchets({ file: 'a.mjs', base: at(other + big), head: at(small + other + anon('keep', 32, 6)) })), [['(anonymous)', 8, { complexity: [30, 32] }]], 'a real growth keeps its own base number');
  const cls = (n, c, l) => `class ${n} {\n  run(a) { // m c=${c} l=${l} d=0 p=1\n${Array.from({ length: l - 2 }, (_, i) => `    ${n}${i}(a);\n`).join('')}  }\n}\n`;
  const meth = text => text.replace(/  run\(a\) \{/g, '  function run(a) {');   // the fake reads `function NAME(`: the same name twice in one file
  assert.deepEqual(fnr(ratchets({ file: 'a.mjs', base: at(meth(cls('A', 22, 4) + cls('B', 25, 5))), head: at(meth(cls('B', 25, 5))) })), [], 'two methods run, the first removed: the other is not reported');
});

test('function ratchet pairing: two unnamed functions on one line pair with themselves by their numbers when one is added above', () => {
  const fn = (n, line, complexity) => ({ name: '(anonymous)', key: `(anonymous)#${n}`, line, end: line, complexity, lines: 1, depth: 0, params: 1, statements: 1, extract: null });
  const fnr = r => r.filter(x => x.ratchet === 'function').map(x => [x.name, x.line, x.metrics]);
  const row = 'xs.filter(a => (a.p ? a.q : a.r)).map(b => b.id);', base = { text: `${row}\n`, fns: [fn(1, 1, 25), fn(2, 1, 2)] };
  const head = c => ({ text: `ys.forEach(z => z());\n${row}\n`, fns: [fn(1, 1, 1), fn(2, 2, c), fn(3, 2, 2)] });
  assert.deepEqual(fnr(ratchets({ file: 'a.mjs', base, head: head(25) })), [], 'unchanged, one added above: the neighbour on the same line is not its partner');
  assert.deepEqual(fnr(ratchets({ file: 'a.mjs', base, head: head(27) })), [['(anonymous)', 2, { complexity: [25, 27] }]], 'a real growth keeps its own base number');
});

test('file ratchet: a file over 1,500 lines that grew by more than 20 net lines; 20 lines is no finding', () => {
  const big = lines(1501);
  assert.deepEqual(ratchets({ file: 'b.mjs', base: { text: big, fns: [] }, head: { text: big + lines(21, 'y'), fns: [] } }).map(x => [x.ratchet, x.metrics]), [['file', { lines: [1501, 1522] }]]);
  assert.deepEqual(ratchets({ file: 'b.mjs', base: { text: big, fns: [] }, head: { text: big + lines(20, 'y'), fns: [] } }), []);
  assert.deepEqual(ratchets({ file: 'n.mjs', base: null, head: { text: lines(1600), fns: [] } }).map(x => x.metrics), [{ lines: [0, 1600] }], 'a new big file grew from nothing');
});

test('size line: net code lines by area, tests apart, from numstat and the loc classes; no WARN word (a branch past 600 is G3)', () => {
  const dir = repo();
  commit(dir, { 'engine/lib/a.mjs': lines(10), 'README.md': 'r\n' }, 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/x');
  const head = commit(dir, { 'engine/lib/a.mjs': lines(5), 'engine/dash/p.mjs': lines(12, 'p'), 'tests/a.test.mjs': lines(4, 't'), 'docs/x.md': 'd\nd\n' }, 'head');
  const size = sizeOfNumstat(git(dir, 'diff', '--numstat', '-z', '-M', 'main', head));
  assert.deepEqual(size, { code: 7, tests: 4, docs: 2, config: 0, areas: { 'engine/dash': 12, 'engine/lib': -5 } });
  assert.equal(sizeLine(size), 'size: code +7 net (engine/dash +12, engine/lib -5), tests +4, docs +2');
  assert.equal(sizeLine({ ...size, code: 601 }), 'size: code +601 net (engine/dash +12, engine/lib -5), tests +4, docs +2');
  assert.deepEqual(sizeOfNumstat('3\t1\tengine/lib/a.mjs\0-\t-\tbin.png\0' + '2\t0\t\0old.mjs\0engine/new.mjs\0').areas, { 'engine/lib': 2, engine: 2 }, 'a rename counts at its new path; a binary not at all');
});

test('measureDiff: the ratchets over the touched JS files of both sides (renames carried); a tool that fails is said, never a crash', () => {
  const dir = repo();
  commit(dir, { 'engine/a.mjs': fn('big', { c: 25 }), 'engine/old.mjs': fn('mv', { c: 21 }) }, 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/x'); git(dir, 'mv', 'engine/old.mjs', 'engine/new.mjs');
  const head = commit(dir, { 'engine/a.mjs': fn('big', { c: 26 }) }, 'head');
  const m = measureDiff({ repo: dir, base: 'main', head, tool: fakeEslint });
  assert.deepEqual(m.ratchets.filter(x => x.ratchet === 'function').map(x => [x.file, x.name]), [['engine/a.mjs', 'big']], 'mv kept its numbers through the rename');
  const bad = measureDiff({ repo: dir, base: 'main', head, tool: () => { throw new Error('no eslint'); } });
  assert.equal(bad.error, 'no eslint'); assert.deepEqual(bad.ratchets, []);
});

test('landing points: one per first-parent landing { sha, branch, item, code_net, tests_net, moves }; the week\'s top five merges by code growth', () => {
  const dir = repo();
  commit(dir, { 'a.mjs': lines(2) }, 'base');
  const grow = [30, 5, 50, 10, 40, 20];
  grow.forEach((n, k) => {
    git(dir, 'checkout', '-q', '-b', `norn/a/l${k}`, 'main'); commit(dir, { [`m${k}.mjs`]: lines(n), [`tests/t${k}.test.mjs`]: lines(k) }, `l${k}`);
    git(dir, 'checkout', '-q', 'main'); git(dir, 'merge', '-q', '--no-ff', '-m', `Merge pull request #${k + 1} from someone/norn/a/l${k}`, `norn/a/l${k}`);
  });
  const pts = landingPoints(dir, 'main', '2000-01-01', { tool: fakeEslint, items: { 'norn/a/l2': 'DLV-9' } });
  assert.equal(pts.length, 7, 'six merges and the base commit');
  const l2 = pts.find(p => p.branch === 'norn/a/l2');
  assert.deepEqual({ ...l2, sha: 0, day: 0 }, { sha: 0, day: 0, branch: 'norn/a/l2', item: 'DLV-9', subject: 'Merge pull request #3 from someone/norn/a/l2', code_net: 50, tests_net: 2, moves: { new: 0, crossed: 0, grew: 0, file: 0, added: [] } });
  assert.deepEqual(topMerges(pts).map(p => [p.branch, p.code_net]), [['norn/a/l2', 50], ['norn/a/l4', 40], ['norn/a/l0', 30], ['norn/a/l5', 20], ['norn/a/l3', 10]]);
  const known = new Set(pts.slice(2).map(p => p.sha));
  assert.equal(landingPoints(dir, 'main', '2000-01-01', { tool: fakeEslint, skip: known }).length, 2, 'a stored point is not measured again');
});

test('RM-42 S2 row 2: a landing that adds one function over a cap and grows one giant says new 1, grew 1 (the excess line is no move)', () => {
  const dir = repo(), land = (b, files, n) => { git(dir, 'checkout', '-q', '-b', b, 'main'); commit(dir, files, b); git(dir, 'checkout', '-q', 'main'); git(dir, 'merge', '-q', '--no-ff', '-m', `Merge pull request #${n} from someone/${b}`, b); };
  commit(dir, { 'engine/a.mjs': fn('giant', { c: 40 }) + fn('low', { c: 19 }) }, 'base');
  land('norn/a/s2', { 'engine/a.mjs': fn('giant', { c: 43 }) + fn('low', { c: 19 }), 'engine/b.mjs': fn('born', { c: 31 }) }, 9);
  land('norn/a/s3', { 'engine/a.mjs': fn('giant', { c: 43 }) + fn('low', { c: 22 }) }, 10);
  const by = Object.fromEntries(landingPoints(dir, 'main', '2000-01-01', { tool: fakeEslint }).map(p => [p.branch, p]));
  assert.deepEqual(by['norn/a/s2'].moves, { new: 1, crossed: 0, grew: 1, file: 0, added: ['engine/b.mjs born'] });
  assert.deepEqual(by['norn/a/s3'].moves, { new: 0, crossed: 1, grew: 0, file: 0, added: ['engine/a.mjs low'] }, '19 -> 22 crossed the cap');
  assert.equal(by['norn/a/s2'].over_cap, undefined, 'the one count is gone');
});

// one commit at a time and day (the daily's loc series cuts days by the committer date)
const commitAt = (dir, iso, files, msg) => { put(dir, files); git(dir, 'add', '-A'); const r = spawnSync('git', ['commit', '-q', '-m', msg], { cwd: dir, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso } }); assert.equal(r.status, 0, r.stderr); return git(dir, 'rev-parse', 'HEAD'); };

test('RM-42 S2 rows 1, 4, 6: the daily stores the day\'s structure numbers from ONE measure pass over the tree, fills a missed day from git, and its Structure section names the top function and file', () => {
  const state = mkTmp('meta-slop-struct-'), dir = path.join(path.dirname(path.dirname(state)), 'repo');
  fs.mkdirSync(dir); git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  commitAt(dir, '2026-11-07T10:00:00Z', { 'engine/a.mjs': fn('big', { c: 25 }) }, 'day one');
  commitAt(dir, '2026-11-08T10:00:00Z', { 'engine/a.mjs': fn('big', { c: 27 }), 'engine/b.mjs': fn('fresh', { c: 31 }) + fn('ok'), 'tests/b.test.mjs': lines(4, 't') }, 'day two');
  let passes = [];
  const tool = (run, side, o) => (run.id === MEASURE_RUN.id ? (passes.push(side), fakeEslint(run, side, o)) : NO_TOOL(run));
  dailyReport({ repo: dir, state, now: Date.parse('2026-11-08T20:00:00Z'), tool });
  const days = slopSeries(state).days, pick = s => s && { functions: s.functions, over_any: s.over_any, complexity: s.over.complexity, excess: s.excess, files_over: s.files_over.length };
  assert.deepEqual(pick(days['2026-11-08'].structure), { functions: 3, over_any: 2, complexity: 2, excess: 18, files_over: 0 }, 'the day\'s point holds the counts (27 and 31 over 20)');
  assert.equal(days['2026-11-08'].structure.tests_per_code, 0.44, '4 test lines per 9 code lines');
  assert.deepEqual([pick(days['2026-11-07'].structure), days['2026-11-07'].filled], [{ functions: 1, over_any: 1, complexity: 1, excess: 5, files_over: 0 }, true], 'the day the daily missed is filled from git');
  assert.equal(passes.filter(s => s === 'tree').length, 2, 'one pass per day measured: today and the missed day');
  passes = [];
  const { file } = dailyReport({ repo: dir, state, now: Date.parse('2026-11-09T20:00:00Z'), tool });
  assert.deepEqual(passes, ['tree'], 'nothing missed, every landing stored: ONE measure pass over the tree, the hotspots make none of their own');
  const md = fs.readFileSync(file, 'utf8');
  assert.match(md, /## Hotspots[^]*1\. `engine\/a\.mjs` 54 = 2 commits x complexity 27/, 'the hotspots read the tree pass');
  assert.match(md, /## Structure: [^]*\| over a cap \(any\) \| 2 \| \+1 \|[^]*\| summed excess over the caps \| 18 \| \+13 \|/, 'the numbers with their change against the week\'s first day');
  assert.match(md, /most excess over the caps:\n\n1\. `engine\/b\.mjs:1` fresh 11\n2\. `engine\/a\.mjs:1` big 7\n/, 'the top function');
  assert.match(md, /The five files with the most excess:\n\n1\. `engine\/b\.mjs` 11\n/, 'the top file');
  assert.match(md, /Merges in 7 d that added a function over a cap: 1\n\n- `[0-9a-f]{7}` day two: 1 new over a cap, 1 over a cap grew \(`engine\/b\.mjs fresh`\)/);
});

// the report of 24 December, 00:01, said "code -121 in 7 d" where seven days gave +2,206: a past day's point is taken at that day's END, and the end of the 17th was six days before
test('"7 d" in the daily report is seven days, in a day\'s first minute and late in it: the lines, the areas, the landings, the growth and the structure compare with the one commit that stood then, and the report names its day', () => {
  const state = mkTmp('meta-slop-week-'), dir = path.join(path.dirname(path.dirname(state)), 'repo'), clock = (d, h, m) => new Date(2026, 10, d, h, m), tool = (run, side, o) => (run.id === MEASURE_RUN.id ? fakeEslint(run, side, o) : NO_TOOL(run));
  fs.mkdirSync(dir); git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  // a landing at noon of the 1st, 2nd, 3rd and 9th: one file of three lines, one function over a cap. A daily stores its day's structure in the day's first minute: the 2nd holds the 1st's commit, the 3rd the 2nd's
  const land = d => commitAt(dir, clock(d, 12, 0).toISOString(), { [`engine/m${d}.mjs`]: fn(`f${d}`, { c: 21 }) }, `day ${d}`), sha = [1, 2, 3, 9].map(land);
  for (const n of [1, 2]) hostWrite(state, { type: 'daily', day: `2026-11-0${n + 1}`, report: '', line: '', point: { loc: {}, sweep: {}, structure: structurePoint(treeNumbers(dir, sha[n - 1], { tool }), { code: 3 * n, tests: 0 }) } });
  const report = (...at) => { const r = dailyReport({ repo: dir, state, now: clock(...at).getTime(), tool }), md = fs.readFileSync(r.file, 'utf8'), is = re => re.exec(md)?.[1];
    return { line: /^slop \S+: (code [^,]*), tests/.exec(r.line)[1], against: is(/^Lines of code [^;]*; the change is against (.*)\.$/m), code: is(/^\| code \| \d+ \| (.*) \|$/m), area: is(/^\| engine \| \d+ \| ([^|]*) \| 0/m), landings: is(/^## Landings in 7 d: (\d+)/m),
      growth: [is(/^## Growth: .* in 7 d \(since (.*)\)$/m), is(/^\| engine \| \d+ \| ([^|]*) \| 100 %/m)], structure: [is(/^## Structure: .*; the change is against (.*)\)$/m), is(/^\| over a cap \(any\) \| \d+ \| (.*) \|$/m)] }; };
  const says = (day, d, pct, n) => ({ line: `code 12 +${d} (+${pct} %) in 7 d`, against: `the end of ${day}`, code: `+${d} (+${pct} %)`, area: `+${d} (+${pct} %)`, landings: `${n}`, growth: [`the end of ${day}`, `+${d} (+${pct} %)`], structure: [`the end of ${day}`, `+${n}`] });
  assert.deepEqual(report(10, 0, 1), says('2026-11-02', 6, '100.0', 2));
  assert.deepEqual(report(10, 23, 30), says('2026-11-03', 3, '33.3', 1), 'no stored point holds that commit: it is measured');
});

test('a project with no JavaScript: the daily measured no function, so it stores no structure numbers and its section says why - never a table of zeros', () => {
  const state = mkTmp('meta-slop-nojs-'), dir = path.join(path.dirname(path.dirname(state)), 'repo');
  fs.mkdirSync(dir); git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  commitAt(dir, '2026-11-07T10:00:00Z', { 'app/a.py': 'x = 1\n' }, 'day one'); commitAt(dir, '2026-11-08T10:00:00Z', { 'app/a.py': 'x = 2\n' }, 'day two');
  const { file } = dailyReport({ repo: dir, state, now: Date.parse('2026-11-08T20:00:00Z'), tool: NO_TOOL });
  const md = fs.readFileSync(file, 'utf8'), days = slopSeries(state).days;
  assert.match(md, /^## Structure: not measured \(it counts the functions of JavaScript code files, and there are none\)$/m);
  assert.doesNotMatch(md, /over a cap \(any\)/);
  assert.deepEqual([days['2026-11-08'].structure, days['2026-11-07'].structure], [null, undefined]);
});

test('host: landing points are stored once per sha; a missed daily day is filled from git, never over a real point', () => {
  const state = mkTmp('meta-slop-measure-st-');
  hostWrite(state, { type: 'landings', points: [{ sha: 'a1', code_net: 3 }, { sha: 'b2', code_net: 4 }] });
  hostWrite(state, { type: 'landings', points: [{ sha: 'b2', code_net: 4 }, { sha: 'c3', code_net: 5 }] });
  assert.deepEqual(slopLandings(state).map(p => p.sha), ['a1', 'b2', 'c3']);
  hostWrite(state, { type: 'daily', day: '2026-11-03', report: '#\n', line: 'l', point: { loc: { totals: { code: 9 } }, sweep: {} }, fill: { '2026-11-01': { loc: { totals: { code: 7 } }, filled: true }, '2026-11-03': { loc: { totals: { code: 1 } }, filled: true } } });
  assert.deepEqual(Object.entries(slopSeries(state).days).map(([d, p]) => [d, p.loc.totals.code, !!p.filled]).sort(), [['2026-11-01', 7, true], ['2026-11-03', 9, false]]);
  hostWrite(state, { type: 'daily', day: '2026-11-04', report: '#\n', line: 'l', point: { loc: { totals: { code: 10 } }, sweep: {} }, fill: { '2026-11-03': { loc: { totals: { code: 1 } }, filled: true, structure: { over_any: 4 } } } });
  assert.deepEqual(slopSeries(state).days['2026-11-03'], { loc: { totals: { code: 9 } }, sweep: {}, structure: { over_any: 4 } }, 'RM-42 S2: a day with no structure gets one from git; its own point stays (not marked filled)');
  hostWrite(state, { type: 'landings', rebuild: true, points: [{ sha: 'b2', moves: { new: 1 } }, { sha: 'c3', moves: null }] });
  assert.deepEqual(slopLandings(state), [{ sha: 'b2', moves: { new: 1 } }, { sha: 'c3', moves: null }], 'rebuild: the file is the points measured again from git');
});

test('hotspots: commits in 30 days times the file\'s complexity sum, top five; graph: fan-in and fan-out over the tree, cycles as before', () => {
  const dir = repo();
  commit(dir, { 'engine/a.mjs': fn('fa', { c: 10 }) + fn('fb', { c: 5 }), 'engine/b.mjs': fn('fc', { c: 40 }), 'engine/c.mjs': fn('fd', { c: 2 }), 'README.md': 'r\n' }, 'one');
  for (let k = 0; k < 3; k++) commit(dir, { 'engine/a.mjs': fn('fa', { c: 10 }) + fn('fb', { c: 5 }) + `// ${k}\n` }, `a${k}`);
  commit(dir, { 'engine/c.mjs': fn('fd', { c: 2 }) + '// c\n', 'README.md': 'r2\n' }, 'c');
  const hs = hotspots(dir, 'main', { complexity: treeNumbers(dir, 'main', { tool: fakeEslint }).complexity, now: Date.now() });
  assert.deepEqual(hs.map(h => [h.file, h.commits, h.complexity, h.score]), [['engine/a.mjs', 4, 15, 60], ['engine/b.mjs', 1, 40, 40], ['engine/c.mjs', 2, 2, 4]]);
  const state = mkTmp('fan-state-');
  assert.deepEqual(fanList(dir, 'main', { state }).in, [], 'no imports in that tree: no fan rows');
  commit(dir, { 'e/a.mjs': "import './b.mjs';\nimport './c.mjs';\n", 'e/b.mjs': "import './c.mjs';\n", 'e/c.mjs': "import './a.mjs';\n", 'e/d.mjs': "import './c.mjs';\n" }, 'graph');
  const fl = fanList(dir, 'main', { state });   // the code graph (codegraph.mjs) at main
  assert.deepEqual(fl.in.map(r => [r.file, r.in, r.out]), [['e/c.mjs', 3, 1], ['e/a.mjs', 1, 2], ['e/b.mjs', 1, 1]]);
  assert.deepEqual(fl.out.map(r => [r.file, r.out]), [['e/a.mjs', 2], ['e/b.mjs', 1], ['e/c.mjs', 1], ['e/d.mjs', 1]]);
  assert.deepEqual(cycles(graphAt({ state, repo: dir, at: 'main' }), { within: ['e/**'] }).cycles, [['e/a.mjs', 'e/b.mjs', 'e/c.mjs']]);
  assert.match(fanList(dir, 'no-such-ref', { state }).why, /unknown rev/, 'no graph: n/a with the why, never a guess');
});

test('the daily report names the five merges that grew the code most this week, the five hotspots, fan-in / fan-out and each area\'s share of the growth', () => {
  const day = '2026-11-08', then = { day: '2026-11-01', totals: { code: 100, tests: 0, docs: 0, config: 0 }, areas: { 'engine/lib': { code: 80 }, 'engine/dash': { code: 20 } } };
  const loc = { ref: 'main', head: 'abcdef0123', totals: { code: 160, tests: 0, docs: 0, config: 0 }, apart: { generated: 0, vendored: 0, fixtures: 0 },
    areas: { 'engine/lib': { code: 125 }, 'engine/dash': { code: 35 } }, languages: {}, series: [], landings: [] };
  const merges = Array.from({ length: 6 }, (_, k) => ({ sha: `${k}`.repeat(8), day: '2026-11-05', branch: `norn/a/l${k}`, item: null, subject: `Merge pull request #${k}`, code_net: 10 * k, tests_net: k, moves: k % 2 ? { new: 1, crossed: 0, grew: 2, file: 0, added: ['engine/x.mjs f'] } : null }));
  const growth = growthOf({ loc, then, points: merges, hotspots: [{ file: 'engine/a.mjs', commits: 4, complexity: 15, score: 60 }], fan: { in: [{ file: 'engine/c.mjs', in: 3, out: 1 }], out: [{ file: 'engine/a.mjs', in: 1, out: 16 }] } });
  const md = renderGrowth(growth).join('\n');
  assert.match(md, /## Growth: the five merges that grew the code most in 7 d/);
  assert.deepEqual([...md.matchAll(/^\d\. `([0-9]{7})` (norn\/a\/l\d) code \+(\d+)/gm)].map(m => [m[2], Number(m[3])]), [['norn/a/l5', 50], ['norn/a/l4', 40], ['norn/a/l3', 30], ['norn/a/l2', 20], ['norn/a/l1', 10]]);
  assert.match(md, /\| engine\/lib \| 125 \| \+45 \(\+56\.3 %\) \| 75 % \|/, 'the area share: 45 of the week\'s 60 lines');
  assert.match(md, /norn\/a\/l5 code \+50, tests \+5, 1 new over a cap, 2 over a cap grew:/, 'a merge says its moves by kind');
  assert.match(md, /## Hotspots[\s\S]*1\. `engine\/a\.mjs` 60 = 4 commits x complexity 15/);
  assert.match(md, /fan-out[\s\S]*`engine\/a\.mjs` imports 16 \(over 15\)/);
  const sw = { real: [], empty: [], dead: [], at_risk: [], remote_merged: [], unrelated: [] };
  const { markdown } = renderDaily(loc, sw, { day, then, growth });
  assert.ok(markdown.includes(md), 'the daily carries the growth section');
  assert.match(renderDaily(loc, sw, { day }).markdown, /; nothing earlier to compare with\.$/m, 'the first day of a repo');
  assert.match(renderDaily(loc, sw, { day, growth: { error: 'boom' } }).markdown, /## Growth: could not run\n\nboom/);
});

test('merge-land: the PR body carries the size line of the branch (its merge base with main to its tip)', () => {
  const root = mkTmp('meta-slop-measure-ml-'), origin = path.join(root, 'origin'), dir = path.join(root, 'repo'), wt = path.join(root, 'mwt');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, dir); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'checkout', '-q', '-b', 'main');
  commit(dir, { 'base.txt': 'b\n' }, 'base'); git(dir, 'push', '-q', '-u', 'origin', 'main');
  git(dir, 'checkout', '-q', '-b', 'feat/ok'); commit(dir, { 'engine/ok.mjs': lines(3) }, 'ok'); git(dir, 'push', '-q', 'origin', 'feat/ok');
  git(dir, 'checkout', '-q', 'main'); git(dir, 'worktree', 'add', '-q', '--detach', wt, 'main'); git(wt, 'merge', '-q', '--no-ff', '-m', 'merge', 'origin/feat/ok');
  const ghGit = makeGit((cwd, args) => (args[0] === 'remote' && args[1] === 'get-url' ? 'https://github.com/o/r.git\n' : git(cwd, ...args) + '\n'));
  let body = null; const merges = [], head = git(dir, 'rev-parse', 'feat/ok');
  const gh = args => {
    const k = checksAnswer(args, { head }); if (k) return k;   // land-waits-for-checks: no required check
    if (args[1] === 'list') return { code: 0, out: '[]', err: '' };
    if (args[1] === 'merge') { merges.push(args.slice(2)); return { code: 0, out: '', err: '' }; }   // pr-ask S4: merge-land turns auto-merge on (policy.pr.auto_merge)
    if (args[1] !== 'create') return { code: 1, out: '', err: 'unexpected gh call' };
    body =fs.readFileSync(args[args.indexOf('--body-file') + 1], 'utf8'); return { code: 0, out: 'https://github.com/o/r/pull/1\n', err: '' }; };
  const door = (branch, tip) => ({ check: { head: tip, findings: [] }, open: [], asks: [] });
  const stateDir = mkTmp('meta-slop-measure-dlv-');
  record(stateDir, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: dir, branch: 'feat/ok', tip: head, delivers: 'work' } }, { views: false });
  const [r] = openPrs({ repo: dir, wt, stateDir, branches: ['feat/ok'], git: ghGit, gh, door });
  assert.equal(r.status, 'opened', r.why);
  assert.match(body, /^size: code \+3 net \(engine \+3\)$/m);
  assert.deepEqual(merges, [['https://github.com/o/r/pull/1', '--auto', '--merge', '--match-head-commit', head]], 'auto-merge asked for the opened PR');
  assert.equal(r.auto, 'on');
});
