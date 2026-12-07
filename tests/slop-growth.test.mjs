// RM-42 S3: the ratchets become rules, kind `growth` (G1-G3). G1 a function born at, or climbing to, its complexity threshold (30, a
// parameter); G2 a file that crosses the file cap or grows by more than `grew` while over it; G3 a branch past its net code lines.
// RM-42 S4: the owner's answer to Q-b-160 ("files") makes G2 BLOCK at every door; G1 and G3 stay WARN. Their findings come from the measure run (measure.mjs), are stored
// with the check, fingerprinted and so waivable; `norn slop check` prints no shadow ratchet line. Synthetic repos only; the ESLint
// numbers come from a fake tool that writes ESLint's own message shapes (as tests/slop-measure.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRules, slopCheck, ruleTable, overridePlan, explainOf, KIND_PARAMS } from '../engine/lib/slop/check.mjs';
import * as measure from '../engine/lib/slop/measure.mjs';
import { MEASURE_RUN } from '../engine/lib/slop/fnmeasure.mjs';
import { slopCmd } from '../engine/lib/slop/cli.mjs';
import { hostWrite, slopChecks } from '../engine/lib/slop/host.mjs';
import { covers } from '../engine/lib/slop/waivers.mjs';
import { noToolRules } from './helpers/slop.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const { sizeLine } = measure;
const G = Object.fromEntries(loadRules().filter(r => /^G[123]$/.test(r.id)).map(r => [r.id, r]));
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const put = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const commit = (dir, files, msg) => { put(dir, files); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', msg); return git(dir, 'rev-parse', 'HEAD'); };
/** a repo: main = base files, feat/x = head files */
function repo(base, head) {
  const dir = mkTmp('meta-slop-growth-');
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  commit(dir, base, 'base'); git(dir, 'checkout', '-q', '-b', 'feat/x'); commit(dir, head, 'head');
  return dir;
}
const lines = (n, s = 'x') => Array.from({ length: n }, (_, i) => `const ${s}${i} = ${i};`).join('\n') + '\n';
// the fake ESLint of the measure run: each `function NAME(` line with a `// m c=C l=L d=D` tail reports as the real rules do; depth D is
// one max-depth report per level on the function's second line
function fakeEslint(run, side, { texts }) {
  assert.equal(run.id, MEASURE_RUN.id, 'the growth rules ask the measure run only');
  return JSON.stringify([...texts].map(([f, text]) => ({ filePath: f, messages: text.split('\n').flatMap((l, i) => {
    const m = /function (\w+)\(.*\/\/ m c=(\d+) l=(\d+) d=(\d+)/.exec(l);
    if (!m) return [];
    const at = { line: i + 1, column: l.indexOf('function') + 1, endLine: i + 1, endColumn: l.indexOf('(') + 1 }, fn = `Function '${m[1]}'`;
    return [{ ruleId: 'max-lines-per-function', message: `${fn} has too many lines (${m[3]}). Maximum allowed is 0.`, ...at }, { ruleId: 'complexity', message: `${fn} has a complexity of ${m[2]}. Maximum allowed is 0.`, ...at },
      ...Array.from({ length: Number(m[4]) }, (_, d) => ({ ruleId: 'max-depth', message: `Blocks are nested too deeply (${d + 1}). Maximum allowed is 0.`, line: i + 2, column: 3 + d, endLine: i + 2, endColumn: 5 + d }))];
  }) })));
}
// a function of complexity c; with a block (d 1) its largest nested block is lines 2-4 of it
const fn = (name, c, { block = false, tail = '' } = {}) => block ? `export function ${name}(a) { // m c=${c} l=5 d=1\n  if (a) {\n    a++;${tail}\n  }\n  return a;\n}\n` : `export function ${name}(a) { // m c=${c} l=3 d=0\n  return a;${tail}\n}\n`;
const check = (dir, ids = ['G1', 'G2', 'G3'], tool = fakeEslint) => slopCheck({ repo: dir, base: 'main', rules: ids.map(id => G[id]), tool });
const of = (r, id) => r.findings.filter(f => f.rule === id && f.new);
const T = () => G.G1.threshold;

test('row 1: a function born at the threshold + 1 is one G1 WARN, stored with the check, its explain text and the largest nested block named; born 5 under it: none', () => {
  const dir = repo({ 'src/a.mjs': fn('keep', 2) }, { 'src/a.mjs': fn('keep', 2) + fn('born', T() + 1, { block: true }) + fn('low', T() - 5) });
  const r = check(dir), g = of(r, 'G1');
  assert.equal(G.G1.level, 'WARN'); assert.equal(G.G1.kind, 'growth');
  assert.deepEqual(g.map(f => [f.level, f.file, f.line]), [['WARN', 'src/a.mjs', 4]], 'one finding, on born; low is none');
  assert.match(g[0].msg, new RegExp(`born .*complexity new -> ${T() + 1}.*extract lines 5-7 \\(its largest nested block\\)`));
  assert.match(g[0].fp, /^[0-9a-f]{16}$/); assert.deepEqual(r.blocks, [], 'a warning holds nothing');
  const e = explainOf('G1');
  assert.ok(e.what && e.why && /largest nested block/.test(e.fix), 'the explain text names the largest nested block');
  const state = mkTmp('meta-slop-growth-st-');
  hostWrite(state, { type: 'check', branch: 'feat/x', base: r.base, head: r.head, hash: r.hash, blocks: r.blocks, findings: r.findings });
  assert.deepEqual(slopChecks(state).at(-1).findings.filter(f => f.rule === 'G1').map(f => f.fp), [g[0].fp], 'stored in the check');
  const down = check(dir, ['G1'], () => { throw new Error('no eslint'); }).findings;
  assert.deepEqual(down.map(f => [f.rule, f.level, !!f.unrun]), [['G1', 'WARN', true]], 'a measure that could not run is said, at the rule\'s level: it holds no more than the rule does');
});

test('row 2: 19 -> the threshold is G1 (it crossed the cap and reached it); 45 -> 60 is none (a giant that grows is in the series only)', () => {
  const dir = repo({ 'src/a.mjs': fn('climb', 19) + fn('giant', 45) }, { 'src/a.mjs': fn('climb', T(), { tail: '\n  a++;' }) + fn('giant', 60, { tail: '\n  a--;' }) });
  const g = of(check(dir), 'G1');
  assert.deepEqual(g.map(f => f.snippet), ['function climb']);
  assert.match(g[0].msg, new RegExp(`complexity 19 -> ${T()}`));
});

test('row 3: a file 1,490 -> 1,510 code lines is G2; one at 1,700 that grows by 10 is none, by 25 is G2', () => {
  const dir = repo({ 'src/a.mjs': lines(1490), 'src/b.mjs': lines(1700), 'src/c.mjs': lines(1700) }, { 'src/a.mjs': lines(1510), 'src/b.mjs': lines(1710), 'src/c.mjs': lines(1725) });
  const r = check(dir);
  assert.deepEqual(of(r, 'G2').map(f => [f.level, f.file]), [['BLOCK', 'src/a.mjs'], ['BLOCK', 'src/c.mjs']]);
  assert.match(of(r, 'G2')[0].msg, /1,490 -> 1,510 code lines/);
  assert.deepEqual(of(r, 'G3'), [], '55 net lines: no G3');
});

test('row 4: a branch of 601 net code lines is G3, 600 is none; the size line carries no WARN', () => {
  const r = check(repo({ 'src/a.mjs': lines(10), 'docs/a.md': 'd\n' }, { 'src/a.mjs': lines(611), 'docs/a.md': lines(900) }));
  assert.deepEqual(of(r, 'G3').map(f => [f.level, f.file]), [['WARN', '*']]);
  assert.match(of(r, 'G3')[0].msg, /code \+601 net lines \(past 600\)/);
  assert.deepEqual(of(check(repo({ 'src/a.mjs': lines(10) }, { 'src/a.mjs': lines(610) })), 'G3'), [], '600 net lines');
  const s = { code: 601, tests: 0, docs: 0, config: 0, areas: { src: 601 } };
  assert.equal(sizeLine(s), 'size: code +601 net (src +601)');
});

test('row 5: a waiver on a G1 fingerprint silences that function and no other, across a later edit of its body', () => {
  const dir = repo({ 'src/a.mjs': fn('keep', 2) }, { 'src/a.mjs': fn('keep', 2) + fn('one', T() + 2) + fn('two', T() + 3) });
  const [one, two] = of(check(dir), 'G1'), w = { id: 'WVR-1', data: { rule: 'G1', scope: one.fp } };
  assert.deepEqual([covers(w, one), covers(w, two)], [true, false]);
  commit(dir, { 'src/a.mjs': fn('keep', 2) + fn('one', T() + 4, { tail: '\n  a += 2;' }) + fn('two', T() + 3) }, 'edit');
  assert.equal(of(check(dir), 'G1').find(f => f.snippet === 'function one').fp, one.fp, 'the fingerprint names the function, not its numbers');
});

test('row 6: `norn slop rules` lists G1 to G3; a patch may change G1\'s threshold and no key its kind does not list', () => {
  const rows = ruleTable().filter(r => /^G[123]$/.test(r.id));
  assert.deepEqual(rows.map(r => [r.id, r.kind, r.level, r.state]), [['G1', 'growth', 'WARN', 'on'], ['G2', 'growth', 'BLOCK', 'on'], ['G3', 'growth', 'WARN', 'on']]);
  assert.ok(rows.every(r => r.params.includes('threshold') && !r.params.includes('measure')));
  const out = []; slopCmd(['rules'], { out: s => out.push(s) });
  for (const id of ['G1', 'G2', 'G3']) assert.ok(out.some(l => l.startsWith(`${id} `) && l.includes('growth')), `${id} in the list`);
  const dir = mkTmp('meta-slop-growth-pd-'), p = overridePlan(dir, 'G1', { params: { threshold: 35 } });
  assert.deepEqual(JSON.parse(p.after), { G1: { params: { threshold: 35 } } });
  assert.throws(() => overridePlan(dir, 'G1', { params: { measure: 'file' } }), /G1: growth takes the params .*\(not measure\)/);
  assert.throws(() => overridePlan(dir, 'G1', { params: { threshold: 'high' } }), /G1/, 'a threshold is a number');
  assert.ok(KIND_PARAMS.growth.includes('threshold'));
});

test('row 7: norn slop check prints no shadow ratchet line and its JSON no measure; no code exports measureReplay', () => {
  assert.equal('measureReplay' in measure, false);
  const dir = repo({ 'src/a.mjs': fn('big', 25) }, { 'src/a.mjs': fn('big', 27, { tail: '\n  a++;' }) + lines(700) }), pdir = noToolRules(mkTmp('meta-slop-growth-proj-'));
  const run = (...a) => { const out = []; const code = slopCmd(['check', '--ci', '--diff', 'main..HEAD', '--repo', dir, ...a], { out: s => out.push(s), err: s => out.push(s), where: () => ({ project: { name: 'k', project_dir: pdir }, state: null }) }); return { code, o: out.join('\n') }; };
  const t = run();
  assert.equal(t.code, 0, t.o);
  assert.doesNotMatch(t.o, /^shadow \w+ ratchet/m); assert.doesNotMatch(t.o, /ratchets could not run/);
  assert.match(t.o, /^WARN G3 /m, 'the branch size is a G3 row'); assert.match(t.o, /^size: code \+70\d net/m, 'the size line stays, with no WARN word');
  const j = JSON.parse(run('--json').o);
  assert.equal('measure' in j, false); assert.equal(j.size.code > 600, true);
});

// RM-42 S4: the file cap holds. The PR job's door (`norn slop check --ci`: no state, so its waivers are the copy at the merge base only)
const ci = dir => { const out = [], pdir = noToolRules(mkTmp('meta-slop-growth-proj-')); const code = slopCmd(['check', '--ci', '--diff', 'main..HEAD', '--repo', dir], { out: s => out.push(s), err: s => out.push(s), where: () => ({ project: { name: 'k', project_dir: pdir }, state: null }) }); return { code, o: out.join('\n') }; };
const waiverCopy = until => JSON.stringify({ waivers: [{ id: 'WVR-1', rule: 'G2', scope: 'src/a.mjs', why: 'over the cap before G2 held: split it by the end date', by: 'controller', at: '2026-12-07T00:00:00Z', until }] });

test('S4 row 1: a branch that takes a file over the cap is a G2 BLOCK that holds, and its explain text proposes the split', () => {
  const r = check(repo({ 'src/a.mjs': lines(1490) }, { 'src/a.mjs': lines(1510) }), ['G2']);
  assert.equal(G.G2.level, 'BLOCK');
  assert.deepEqual(r.blocks.map(f => [f.rule, f.file]), [['G2', 'src/a.mjs']]);
  assert.match(r.blocks[0].msg, /1,490 -> 1,510 code lines \(crossed the cap of 1,500\): split it/);
  assert.match(explainOf('G2').fix, /^Split the file along its groups \(`norn code targets` proposes the cut/, 'the fix names the split proposal');
  assert.doesNotMatch(explainOf('G2').why, /until then it warns/, 'the owner answered Q-b-160');
});

test('S4 row 2: a waiver of the file with an end date: no BLOCK until that date, the BLOCK again after it', () => {
  const at = until => ci(repo({ 'src/a.mjs': lines(1600), 'slop-waivers.json': waiverCopy(until) }, { 'src/a.mjs': lines(1650) }));
  const live = at('2099-01-01T00:00:00Z'), past = at('2020-01-01T00:00:00Z');
  assert.equal(live.code, 0, live.o); assert.doesNotMatch(live.o, /^BLOCK G2 /m);
  assert.equal(past.code, 1, past.o); assert.match(past.o, /^BLOCK G2 `src\/a\.mjs`/m, 'past its until the waiver no longer counts');
});

test('S4 row 3: the PR job holds the same branch: G2 is built-in and reads no machine state, so --ci runs it', () => {
  assert.ok(!G.G2.machine, 'not a machine rule: the PR job and the daily run it');
  const t = ci(repo({ 'src/a.mjs': lines(1490) }, { 'src/a.mjs': lines(1510) }));
  assert.equal(t.code, 1, t.o);
  assert.match(t.o, /^BLOCK G2 `src\/a\.mjs`/m); assert.match(t.o, /fix: +Split the file along its groups \(`norn code targets`/);
});
