// SPEC dash-owner-1123 s.7 (K1, K2, data side): lib/codeindex.mjs over a synthetic 3-commit repo - lines, growth weeks, churn, fan-in
// exact, importance's Borda order, binaries and vendor/ skipped, every week's rebuilt size equal to `git show <rev>:<file>` - and
// lib/codecli.mjs: `norn code history` writes <state>/code/index.json, codeAt serves its parts, tickCode starts it when the sha moves.
// Sandbox only (mkTmp).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { codeIndex, lineCount } from '../engine/lib/codeindex.mjs';
import { tokensOf, readTokens, TOKENS_V } from '../engine/lib/tokens.mjs';
import { graphAt } from '../engine/lib/codegraph.mjs';
import { rustReady } from './helpers/rust.mjs';
import { codeCmd, codeAt, tickCode, tickRust } from '../engine/lib/codecli.mjs';
import { binOf, CODE_STORE_SCHEMA } from '../engine/lib/rustbin.mjs';

process.env.TZ = 'UTC';   // the index names this PC's days (clock.mjs localDay): pin the zone these expectations are written in
test.after(cleanTmp);
test.before(rustReady);   // fan_in is the code graph's: norn-code built
const DAY = 86400e3, NOW = Date.parse('2026-11-20T12:00:00Z');
const C1 = '2026-07-01T10:00:00Z', C2 = '2026-10-15T10:00:00Z', C3 = '2026-11-10T10:00:00Z';
function world() {
  const d = mkTmp('meta-code-'), repo = path.join(d, 'repo'), state = path.join(d, 'state', 'kestrel');
  const w = (f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); };
  const g = (args, at) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env, ...(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}) } });
  fs.mkdirSync(repo, { recursive: true }); g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']); g(['config', 'core.autocrlf', 'false']);
  w('engine/a.mjs', "import { b } from './b.mjs';\nimport { c } from './c.mjs';\nexport const a = b + c;\n"); w('engine/b.mjs', 'export const b = 1;\n// b\n'); w('engine/c.mjs', 'export const c = 1;\n');
  w('README.md', '# fixture\ntext');   // no final newline: still 2 lines
  w('vendor/lib.js', "import { b } from '../engine/b.mjs';\n1\n2\n3\n4\n"); w('img.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2, 10, 0, 10]));
  w('old/gone.mjs', 'g\n'.repeat(40)); w('vendor/old.js', 'v\n'.repeat(9));   // both deleted in C3
  g(['add', '-A']); g(['commit', '-q', '-m', 'one'], C1);
  w('engine/b.mjs', 'export const b = 2;\n// b\n// more\n// more\n'); w('engine/d.mjs', "import { b } from './b.mjs';\nexport const d = b;\n"); w('old/gone.mjs', 'g\n'.repeat(60));
  g(['add', '-A']); g(['commit', '-q', '-m', 'two'], C2);
  w('engine/a.mjs', "import { b } from './b.mjs';\nimport { c } from './c.mjs';\nexport const a = b + c;\n// one\n// two\n"); w('engine/b.mjs', 'export const b = 3;\n// b\n// more\n// more\n'); for (const f of ['old/gone.mjs', 'vendor/old.js']) fs.rmSync(path.join(repo, f));
  g(['add', '-A']); g(['commit', '-q', '-m', 'three: grow a'], C3);
  return { repo, state, g, sha: g(['rev-parse', '--short=12', 'HEAD']).trim() };
}
const byFile = ix => Object.fromEntries(ix.files.map(f => [f.file, f]));

test('K1 K2 codeIndex: lines, born, churn, growth weeks and fan-in exact; importance in Borda order; binaries and the graph-excluded files (vendor/) skipped', () => {
  const { repo, state, sha } = world(), ix = codeIndex(repo, { now: NOW, graph: graphAt({ state, repo }) }), f = byFile(ix);
  assert.equal(ix.sha, sha);
  assert.deepEqual(Object.keys(f).sort(), ['README.md', 'engine/a.mjs', 'engine/b.mjs', 'engine/c.mjs', 'engine/d.mjs'], 'img.png (binary) and vendor/ are dropped');
  assert.deepEqual(Object.fromEntries(ix.files.map(x => [x.file, [x.lines, x.commits_90d, x.churn_90d, x.fan_in]])),
    { 'README.md': [2, 0, 0, null], 'engine/a.mjs': [5, 1, 2, 0], 'engine/b.mjs': [4, 2, 6, 2], 'engine/c.mjs': [1, 0, 0, 1], 'engine/d.mjs': [2, 1, 2, 0] }, 'the vendor importer of b is not counted');
  assert.equal(f['README.md'].fan_in_why, 'not a graph language'); assert.equal(f['engine/b.mjs'].fan_in_why, undefined);
  assert.equal(f['engine/b.mjs'].rel_churn, 1.5);
  assert.equal(f['engine/a.mjs'].lang, 'javascript'); assert.equal(f['README.md'].lang, 'markdown');
  assert.equal(f['engine/a.mjs'].born, '2026-07-01'); assert.equal(f['engine/d.mjs'].born, '2026-10-15');
  assert.equal(f['engine/a.mjs'].bytes, fs.statSync(path.join(repo, 'engine/a.mjs')).size);
  assert.equal(ix.net_30d, -58, 'the last 30 days: a +2, b +1 -1, old/gone.mjs -60');
  assert.equal(ix.weeks.length, 26); assert.equal(ix.weeks.at(-1), '2026-11-20'); assert.equal(ix.weeks[0], new Date(NOW - 25 * 7 * DAY).toISOString().slice(0, 10));
  const ends = ix.weeks.map((_, i) => NOW - (25 - i) * 7 * DAY), at = (e, xs) => xs.findLast(([t]) => Date.parse(t) <= e)?.[1] ?? 0;
  assert.deepEqual(f['engine/a.mjs'].growth, ends.map(e => at(e, [[C1, 3], [C3, 5]])));
  assert.deepEqual(f['engine/b.mjs'].growth, ends.map(e => at(e, [[C1, 2], [C2, 4]])));
  assert.deepEqual(f['engine/d.mjs'].growth, ends.map(e => at(e, [[C2, 2]])));
  assert.deepEqual(ix.gone, { old: ends.map(e => at(e, [[C1, 40], [C2, 60], [C3, 0]])) }, 'the lines of a file deleted since, in the weeks it was there; a vendored one is left out as vendor/ is now');
  assert.deepEqual(f['engine/a.mjs'].last.map(c => [c.day, c.subject, c.added, c.deleted]), [['2026-11-10', 'three: grow a', 2, 0], ['2026-07-01', 'one', 3, 0]]);
  // Borda over fan_in (null = 0) and churn_90d, scaled to 0-100: b leads both, README trails both, a / c / d tie
  assert.deepEqual(Object.fromEntries(ix.files.map(x => [x.file, x.importance])), { 'README.md': 19, 'engine/a.mjs': 44, 'engine/b.mjs': 100, 'engine/c.mjs': 44, 'engine/d.mjs': 44 });
});

test('the days of the index are this PC\'s: a commit of 01:00Z is of the evening before in UTC-6, and at 19:00 the last week ends today', () => {
  const { repo, g } = world();
  fs.appendFileSync(path.join(repo, 'engine/d.mjs'), '// more\n'); g(['add', '-A']); g(['commit', '-q', '-m', 'four'], '2026-11-11T01:00:00Z');
  process.env.TZ = 'America/Chicago';
  try {
    const ix = codeIndex(repo, { now: Date.parse('2026-11-21T01:00:00Z') });
    assert.deepEqual([byFile(ix)['engine/d.mjs'].last[0].day, ix.weeks.at(-1), ix.weeks.at(-2)], ['2026-11-10', '2026-11-20', '2026-11-13']);
  } finally { process.env.TZ = 'UTC'; }
});

test('kill check: every week\'s rebuilt size equals the line count of `git show <rev>:<file>` at that week\'s first-parent rev', () => {
  const { repo, g } = world(), ix = codeIndex(repo, { now: NOW }), tree = rev => g(['ls-tree', '-r', '--name-only', rev]).trim().split('\n'), head = new Set(tree('HEAD'));
  ix.weeks.forEach((_, i) => {
    const e = Math.floor((NOW - (25 - i) * 7 * DAY) / 1000), rev = g(['rev-list', '--first-parent', '-1', `--before=@${e}`, 'HEAD']).trim();
    for (const x of ix.files) {
      let n = 0;
      if (rev) { try { n = lineCount(execFileSync('git', ['-C', repo, 'show', `${rev}:${x.file}`], { stdio: ['ignore', 'pipe', 'ignore'] })); } catch { n = 0; /* not there yet */ } }
      assert.equal(x.growth[i], n, `${x.file} week ${ix.weeks[i]}`);
    }
    const gone = {};   // no graph, so nothing is excluded: the vendored file counts as vendor/lib.js does
    for (const f of rev ? tree(rev).filter(x => !head.has(x)) : []) gone[f.split('/')[0]] = lineCount(execFileSync('git', ['-C', repo, 'show', `${rev}:${f}`], { windowsHide: true }));
    assert.deepEqual(Object.fromEntries(Object.entries(ix.gone).map(([a, s]) => [a, s[i]]).filter(([, n]) => n)), gone, `the files gone since, week ${ix.weeks[i]}`);
  });
});

test('codecli: history writes <state>/code/index.json; codeAt serves the summary and the files / growth / heat / file / map parts', async () => {
  const { repo, state, sha } = world(), out = [], err = [];
  const where = f => ({ project: null, state: f.state });
  assert.equal(codeCmd(['history', '--repo', repo, '--state', state, '--json'], { out: s => out.push(s), err: s => err.push(s), where, now: NOW }), 0, err.join('\n'));
  const ixf = JSON.parse(fs.readFileSync(path.join(state, 'code', 'index.json'), 'utf8')), T = ixf.files.reduce((n, x) => n + x.tokens, 0);
  assert.deepEqual(JSON.parse(out.join('')).files, 5); assert.equal(JSON.parse(out.join('')).tokens, T);
  assert.equal(ixf.sha, sha); assert.equal(ixf.tokens_v, TOKENS_V);
  const txt = [];
  assert.equal(codeCmd(['history', '--repo', repo, '--state', state], { out: s => txt.push(s), err: s => err.push(s), where, now: NOW }), 0);
  assert.match(txt.join('\n'), new RegExp(`^code history: 5 files, 14 lines, ~${T} tokens \\(0\\.0 x a 1M window; tests 0 %\\) at ${sha} in `));
  assert.equal(codeCmd(['bogus'], { out: () => {}, err: s => err.push(s), where }), 2);
  const p = { name: 'kestrel', state, root: repo }, at = q => codeAt(p, new URL(`http://x/api/code?project=kestrel${q}`));
  assert.deepEqual((await at('')).total, { files: 5, lines: 14, tokens: T, test_tokens: 0, w1m: T / 1e6, w200k: T / 2e5, net_30d: -58, hotspot: 'engine/b.mjs' });
  const ET = ['a', 'b', 'c', 'd'].reduce((n, k) => n + tokensOf(fs.readFileSync(path.join(repo, `engine/${k}.mjs`))), 0);
  assert.deepEqual((await at('&part=files&folder=engine')).list.size, { files: 4, lines: 12, tokens: ET, test_tokens: 0, tests_pct: 0, per_line: Math.round(10 * ET / 12) / 10, w1m: ET / 1e6, w200k: ET / 2e5 }, 'the folder filter\'s total');
  const byTok = (await at('&part=files&sort=tokens')).list.rows;
  assert.deepEqual(byTok.map(r => r.tokens), [...byTok.map(r => r.tokens)].sort((a, b) => b - a)); assert.equal(byTok[0].tokens, Math.max(...ixf.files.map(x => x.tokens)));
  const rd = (await at('&part=file&file=engine/a.mjs')).file, aText = fs.readFileSync(path.join(repo, 'engine/a.mjs'));
  assert.deepEqual([rd.tokens, rd.read_tokens, rd.handoff, rd.read_pct], [tokensOf(aText), readTokens(aText), 300000, 0], 'to read whole against the implementer\'s hand-off line (default 300k)');
  assert.deepEqual((await at('&part=growth')).sizes.map(s => [s.area, s.files, s.lines]), [['engine', 4, 12], ['.', 1, 2]], 'one row per chart area, in its order');
  fs.writeFileSync(path.join(state, 'code', 'index.json'), JSON.stringify({ ...ixf, tokens_v: undefined, files: ixf.files.map(({ tokens, test_tokens, ...x }) => x) }));
  assert.deepEqual([(await at('')).total.tokens, (await at('&part=file&file=engine/a.mjs')).file.read_tokens, (await at('&part=files')).list.size.tokens], [null, null, null], 'no tokens_v: not built yet, never read around');
  fs.writeFileSync(path.join(state, 'code', 'index.json'), JSON.stringify(ixf));
  const fl = await at('&part=files&sort=lines&folder=engine&limit=2');
  assert.deepEqual(fl.list.rows.map(r => [r.file, r.lines, r.delta]), [['engine/a.mjs', 5, 5], ['engine/b.mjs', 4, 4]]);
  assert.deepEqual([fl.list.matched, fl.list.shown, fl.list.sort, fl.list.folder], [4, 2, 'lines', 'engine']);
  assert.deepEqual(fl.list.folders, [['engine', 4]]);
  const gr = await at('&part=growth');
  assert.deepEqual(gr.areas.map(a => [a.key, a.points.at(-1).y]), [['engine', 12], ['.', 2], ['old', 0]]);
  assert.deepEqual(['2026-08-28', '2026-10-30', '2026-11-13'].map(day => gr.areas[2].points.find(p => p.x === day).y), [40, 60, 0], 'an area that is gone stands in the weeks it had lines');
  assert.deepEqual(gr.fastest.map(r => r.file), ['engine/a.mjs', 'engine/b.mjs', 'README.md', 'engine/d.mjs', 'engine/c.mjs']);
  const ht = await at('&part=heat');
  assert.deepEqual(ht.size.find(x => x.id === 'engine/a.mjs'), { id: 'engine/a.mjs', label: 'engine/a.mjs', value: 5 });
  assert.equal(ht.churn.find(x => x.id === 'engine/b.mjs').value, 6);
  const one = await at('&part=file&file=engine/a.mjs');
  assert.equal(one.file.lines, 5); assert.equal(one.file.days.length, 26); assert.equal(one.file.last[0].subject, 'three: grow a');
  assert.equal((await at('&part=file&file=nope.mjs')).file, null);
  const mp = (await at('&part=map')).map;   // history redraws the import-graph map: drawn, or n/a with the reason (no graph tool)
  assert.ok(mp && (mp.sha || mp.na), 'the map part is the import-graph map history drew');
  fs.writeFileSync(path.join(state, 'code', 'index.json'), JSON.stringify({ ...ixf, gone: undefined }));
  assert.deepEqual(await at('&part=growth'), { days: null }, 'an index from before the files gone since were counted: not built yet, never the lower past');
  const none = { name: 'empty', state: path.join(path.dirname(state), 'empty') };
  assert.deepEqual((await codeAt(none, new URL('http://x/api/code'))).index, null);
  assert.deepEqual(await codeAt(none, new URL('http://x/api/code?part=files')), { list: null });
});

test('codeIndex fan_in for every graph language (.mjs, .py, .rs, Cargo.toml) with paths of a monorepo subfolder; no graph: n/a with its reason', () => {
  const d = mkTmp('meta-code-langs-'), repo = path.join(d, 'repo'), sub = path.join(repo, 'proj'), state = path.join(d, 'state');
  const w = (f, t) => { fs.mkdirSync(path.dirname(path.join(sub, f)), { recursive: true }); fs.writeFileSync(path.join(sub, f), t); };
  const g = args => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true });
  fs.mkdirSync(repo, { recursive: true }); g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']); g(['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'top.md'), 'outside the project\n');
  w('pyproject.toml', '[project]\nname = "pkg"\n'); w('pkg/__init__.py', ''); w('pkg/m.py', 'from . import n\n'); w('pkg/n.py', 'X = 1\n'); w('pkg/o.py', 'import pkg.n\n');
  w('crates/c/Cargo.toml', '[package]\nname = "c"\n'); w('crates/c/src/lib.rs', 'mod k;\n'); w('crates/c/src/k.rs', 'pub fn f() {}\n');
  w('web/a.mjs', "import './b.mjs';\n"); w('web/b.mjs', 'export {};\n'); w('notes.md', 'n\n');
  g(['add', '-A']); g(['commit', '-q', '-m', 'one']);
  const f = byFile(codeIndex(sub, { now: NOW, graph: graphAt({ state, repo: sub }) }));
  assert.deepEqual(Object.keys(f).sort(), ['crates/c/Cargo.toml', 'crates/c/src/k.rs', 'crates/c/src/lib.rs', 'notes.md', 'pkg/__init__.py', 'pkg/m.py', 'pkg/n.py', 'pkg/o.py', 'pyproject.toml', 'web/a.mjs', 'web/b.mjs'], 'the folder\'s own paths');
  assert.deepEqual(Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.fan_in])), { 'crates/c/Cargo.toml': 0, 'crates/c/src/k.rs': 1, 'crates/c/src/lib.rs': 0, 'notes.md': null, 'pkg/__init__.py': 0,
    'pkg/m.py': 0, 'pkg/n.py': 2, 'pkg/o.py': 0, 'pyproject.toml': 0, 'web/a.mjs': 0, 'web/b.mjs': 1 }, 'package-init edges are no fan-in; the rest is');
  assert.equal(f['notes.md'].fan_in_why, 'not a graph language');
  const none = byFile(codeIndex(sub, { now: NOW, graph: { ok: false, why: 'norn-code is not built (x)' } }));
  assert.deepEqual([none['web/b.mjs'].fan_in, none['web/b.mjs'].fan_in_why], [null, 'norn-code is not built (x)'], 'no graph: n/a, never a guess');
});

test('tickCode: starts `norn code history` (which redraws the map too) detached when the sha moved, not again within 10 minutes, not when the index is at HEAD', () => {
  const { repo, state, g } = world(), calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 7 }; };
  const p = { file: path.join(repo, 'kestrel.json'), root: repo };
  assert.equal(tickCode(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW }), 'code history: started pid 7');
  assert.deepEqual(calls.map(a => a.slice(1, 4)), [['code', 'history', '--project']], 'no separate map start: history draws it');
  assert.deepEqual(calls[0], ['norn.mjs', 'code', 'history', '--project', p.file, '--state', state]);
  assert.equal(tickCode(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 5 * 60e3 }), null, 'one started 5 min ago');
  fs.mkdirSync(path.join(state, 'code'), { recursive: true });
  const rk = path.join(state, 'code', 'rank.json'), later = new Date(Date.now() + 86400e3);   // a rank newer than every index below: no rank start (coderank.test.mjs covers tickRank)
  fs.writeFileSync(rk, '{}'); fs.utimesSync(rk, later, later);
  const head = g(['rev-parse', '--short=12', 'HEAD']).trim(), ixAt = o => fs.writeFileSync(path.join(state, 'code', 'index.json'), JSON.stringify({ sha: head, files: [], ...o }));
  const graph_v = CODE_STORE_SCHEMA;
  ixAt({ tokens_v: TOKENS_V, graph_v });
  assert.equal(tickCode(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 60 * 60e3 }), null, 'the index is at HEAD');
  assert.equal(calls.length, 1, 'history once');
  ixAt({ tokens_v: 'bc6-00000000', graph_v });
  assert.equal(tickCode(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 120 * 60e3 }), 'code history: started pid 7', 'another counter version: history again');
  ixAt({ graph_v });
  assert.equal(tickCode(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 180 * 60e3 }), 'code history: started pid 7', 'no tokens_v (an index from before the tokens): history again');
  ixAt({ tokens_v: TOKENS_V, graph_v: graph_v - 1 });
  assert.equal(tickCode(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 240 * 60e3 }), 'code history: started pid 7', 'the graph of an older norn-code: history again, though HEAD stands still');
});

// nothing else builds it before the next run starts, and a commit is indexed once: after an update the pages said "run norn setup", also when somebody had
test('code history builds norn-code first when its sources changed since; a build that fails is the reason its fan-in gives', () => {
  const { repo, state } = world(), said = [], ran = [];
  const build = { store: path.join(state, 'rust'), cc: () => null, run: (cmd, args) => { ran.push([cmd, args[0]]); return { status: 101, stdout: '', stderr: 'error: no toolchain here' }; } };
  assert.equal(codeCmd(['history', '--repo', repo, '--state', state], { out: () => {}, err: s => said.push(s), where: f => ({ project: null, state: f.state }), now: NOW, build }), 0);
  assert.deepEqual([ran, said[0]], [[['cargo', 'build']], 'building norn-code: its sources changed (a cold build takes minutes)']);
  const ix = JSON.parse(fs.readFileSync(path.join(state, 'code', 'index.json'), 'utf8'));
  assert.equal(ix.graph_v, CODE_STORE_SCHEMA, 'the tick does not try the same commit again');
  for (const x of ix.files) assert.match(`${x.fan_in} ${x.fan_in_why}`, /^null norn-code .* did not build \(cargo exit 101: error: no toolchain here\)/, x.file);
});

test('S2 tokens: per file tokens (tokensOf of the blob) and test_tokens (a test file all; a Rust file its #[cfg(test)] items, not to EOF; a `#[cfg(test)] mod x;` file all); tokens_v on top', () => {
  const d = mkTmp('meta-code-tok-'), repo = path.join(d, 'repo');
  const w = (f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); };
  const g = args => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true });
  fs.mkdirSync(repo, { recursive: true }); g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']); g(['config', 'core.autocrlf', 'false']);
  const lib = ['pub fn a() -> u32 { 1 }', '#[cfg(test)]', 'mod tests {', '    #[test]', '    fn t() { assert_eq!(super::a(), 1); }', '}', 'pub fn after() -> u32 { 2 }', 'pub fn more(x: u32) -> u32 { x * 3 + after() }', ''];
  w('src/lib.rs', lib.join('\n')); w('src/m.rs', 'pub fn m() {}\n#[cfg(test)]\nmod t;\n'); w('src/m/t.rs', '#[test]\nfn x() { assert!(true); }\n');
  w('crates/core/tests/large.rs', '#[test]\nfn big() {}\n'); w('crates/core/src/tests.rs', 'use super::*;\nfn helper() {}\n'); w('engine/a.mjs', 'export const a = 1;\n'); w('tests/a.test.mjs', 'test(1);\n');
  g(['add', '-A']); g(['commit', '-q', '-m', 'one']);
  const ix = codeIndex(repo, { now: NOW }), f = byFile(ix), body = (a, b) => lib.slice(a - 1, b).map(l => l + '\n').join('');
  assert.equal(ix.tokens_v, TOKENS_V);
  for (const x of ix.files) assert.equal(x.tokens, tokensOf(fs.readFileSync(path.join(repo, x.file))), x.file);
  assert.equal(f['src/lib.rs'].test_tokens, tokensOf(body(2, 6)), 'the #[cfg(test)] item only');
  assert.ok(f['src/lib.rs'].test_tokens < tokensOf(body(2, 8)), 'the production code after the test block is not tests');
  assert.equal(f['src/m.rs'].test_tokens, tokensOf('#[cfg(test)]\nmod t;\n'));
  for (const k of ['src/m/t.rs', 'crates/core/tests/large.rs', 'crates/core/src/tests.rs', 'tests/a.test.mjs']) assert.equal(f[k].test_tokens, f[k].tokens, `${k}: all tests`);
  assert.equal(f['engine/a.mjs'].test_tokens, 0);
});

// RM-a-95 S5: the tick hands a Rust part's waiting profiles over (`norn code use rust export <part>`, detached) at most once a fold; a profile
// whose variant the store does not hold is what the export would only name again: it starts nothing. A store under mkTmp, empty files
test('tickRust: the tick exports waiting profiles once per fold, per part; none waiting or only orphans: nothing', () => {
  const state = mkTmp('meta-tickrust-'), st = mkTmp('meta-tickrust-store-'), sha = 'abcdef012345', calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 9 }; };
  const p = { file: path.join(state, 'norn.json'), root: state }, tick = now => tickRust(p, state, { metaCmd: 'norn.mjs', spawnFn, now, rust: { store: st } });
  const hook = path.join(state, 'code', 'use', 'rust', 'hook'), cov = binOf('hook', { store: st, cov: true, source: sha });
  assert.equal(tick(NOW), null, 'no folder');
  fs.mkdirSync(hook, { recursive: true }); fs.writeFileSync(path.join(hook, `${sha}-4242-123.profraw`), '');
  assert.equal(tick(NOW), null, 'its variant is not in the store: an orphan');
  fs.mkdirSync(path.dirname(cov), { recursive: true }); fs.writeFileSync(cov, '');
  assert.equal(tick(NOW), 'code use rust export hook: started pid 9');
  assert.deepEqual(calls, [['norn.mjs', 'code', 'use', 'rust', 'export', 'hook', '--project', p.file, '--state', state]]);
  assert.equal(tick(NOW + 5 * 60e3), null, 'one started 5 min ago: not again within the fold');
  assert.equal(tick(NOW + 16 * 60e3), 'code use rust export hook: started pid 9', 'the next fold');
  fs.rmSync(path.join(hook, `${sha}-4242-123.profraw`));
  assert.equal(tick(NOW + 40 * 60e3), null, 'taken: nothing waits');
});
