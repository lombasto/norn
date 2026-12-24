// RM-a-65 refactoring targets (engine/lib/codetargets.mjs): split-file, break-cycle and extract-function targets from the code graph
// (docs/code-graph.md: symbols, call edges, cycles) and the code signals (docs/code-signals.md: the fix-first rank), no model. A synthetic
// graph and reader in the contract's shapes; the ESLint numbers from a fake measure tool in ESLint's own message shapes. Each target is a
// brief whose Ready lines parse; candidates are judged lazily in rank order, so a short --top reads only what it prints. Sandbox only (mkTmp).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { refactorTargets, targetLines, groupsOf, newFile, readTargets, writeTargets, pageTargets, TARGET_LIMITS } from '../engine/lib/codetargets.mjs';
import { codeCmd } from '../engine/lib/codecli.mjs';
import { parseReady } from '../engine/lib/ready.mjs';
import { FILE_CAP } from '../engine/lib/slop/measure.mjs';
import { MEASURE_RUN } from '../engine/lib/slop/fnmeasure.mjs';

test.after(cleanTmp);
const SHA = 'a'.repeat(40);
const edge = (from, to) => ({ from, to, line: 1, col: 1, kind: 'import', how: 'exact', spec: to, trust: 'unmeasured' });
const def = (file, name, line, end_line, kind = 'function') => ({ id: `${file}#${file}#${name}#0`, file, name, qual: `${file}#${name}`, kind, line, end_line, col: 1, exported: true });
const code = n => Array.from({ length: n }, (_, i) => `x${i};`).join('\n') + '\n';

// lib/big.mjs: over the file ratchet; a1-a3 call each other, b1-b3 call each other, main calls a1 and b1, b2 reads the const K;
// lib/user.mjs calls b2. lib/x.mjs <-> lib/y.mjs: x calls y.f and y.g, y calls x.h only (the cheap edge). lib/long.mjs: one JS function
// over the caps; lib/p.py: one Python function of 120 lines.
function world() {
  const B = 'lib/big.mjs', X = 'lib/x.mjs', Y = 'lib/y.mjs', U = 'lib/user.mjs', L = 'lib/long.mjs', P = 'lib/p.py';
  const defs = {
    [B]: [def(B, 'a1', 1, 400), def(B, 'a2', 401, 800), def(B, 'inner', 402, 410), def(B, 'a3', 801, 1000), def(B, 'b1', 1001, 1200), def(B, 'b2', 1201, 1400), def(B, 'b3', 1401, 1500), def(B, 'main', 1501, 1600), def(B, 'K', 1601, 1601, 'const')],
    [X]: [def(X, 'h', 1, 5), def(X, 'useY', 6, 10)], [Y]: [def(Y, 'f', 1, 5), def(Y, 'g', 6, 8), def(Y, 'useX', 9, 12)],
    [U]: [def(U, 'u', 1, 3)], [L]: [def(L, 'huge', 1, 120)], [P]: [def(P, 'long_one', 1, 120), def(P, 'short', 121, 125)],
  };
  const site = (file, caller, line) => ({ file, line, col: 3, how: 'local', candidates: 1, caller: caller && def(file, caller, 0, 0), depth: 1, trust: 'unmeasured' });
  const calls = {   // callee -> its call sites
    [`${B}:a1`]: [site(B, 'a3', 900), site(B, 'main', 1510), site(B, 'main', 1515)], [`${B}:a2`]: [site(B, 'a1', 10), site(B, 'a1', 20)], [`${B}:a3`]: [site(B, 'a2', 500), site(B, 'inner', 405)],
    [`${B}:b1`]: [site(B, 'b3', 1450), site(B, 'main', 1520)], [`${B}:b2`]: [site(B, 'b1', 1010), site(U, 'u', 2)], [`${B}:b3`]: [site(B, 'b2', 1300)],
    [`${Y}:f`]: [site(X, 'useY', 7)], [`${Y}:g`]: [site(X, 'useY', 8), site(Y, 'useX', 10)], [`${X}:h`]: [site(Y, 'useX', 11)],
  };
  const refs = { [`${B}:K`]: [{ file: B, line: 1250, col: 5, name: 'K' }, { file: B, line: 1601, col: 7, name: 'K' }] };
  const asked = [];
  const read = {
    symbols: ({ file }) => (asked.push(`symbols ${file}`), defs[file] ? { stamp: { commit: SHA }, file, defs: defs[file] } : { ok: false, why: `unknown file ${file}` }),
    callers: ({ symbol }) => { asked.push(`callers ${symbol}`); const d = Object.values(defs).flat().find(x => x.id === symbol); return { stamp: { commit: SHA }, symbol: d, rows: calls[`${d.file}:${d.name}`] || [], truncated: 0 }; },
    references: ({ name, file }) => (asked.push(`refs ${name}`), { stamp: { commit: SHA }, name, defs: [], rows: refs[`${file}:${name}`] || [], truncated: 0 }),
  };
  const texts = { [B]: code(FILE_CAP.lines + 101), [X]: code(10), [Y]: code(12), [U]: code(3), [P]: code(125),
    [L]: 'export function huge(a) { // c=30 l=120 d=5\n' + code(30) + '  if (a) {\n' + code(40) + '  }\n' + code(48) + '}\n' };
  const files = new Map([B, X, Y, U, L, P].map(f => [f, { lang: f.endsWith('.py') ? 'python' : 'javascript', excluded: null }]));
  const graph = { ok: true, stamp: { commit: SHA, tree: 'b'.repeat(40), indexed_at: '2026-11-20T10:00:00Z', age_s: 60, asked: 'HEAD', exact: true, worktree: false }, root: '/r', prefix: '',
    files, edges: [edge(X, Y), edge(Y, X), edge(U, B)], unresolved: [], indexed: null };
  const signals = { sha: 'c'.repeat(12), at: '2026-11-20T10:00:00Z', basis: 'measured', fixes: { status: 'measured' },
    files: { [L]: { fix_first: 90 }, [B]: { fix_first: 70 }, [X]: { fix_first: 50 }, [Y]: { fix_first: 60 }, [P]: { fix_first: 10 }, [U]: { fix_first: 5 } } };
  const impact = { sha: 'e'.repeat(12), at: '2026-11-20T09:00:00Z', sources: { [B]: ['tests/big.test.mjs'], [U]: ['tests/user.test.mjs'] } };
  // the fake measure run: a `// c= l= d=` tail on a function line reports as ESLint's rules do; depth = one max-depth per level on the `if` line
  const tool = (run, side, { texts: ts }) => {
    assert.equal(run.id, MEASURE_RUN.id); asked.push(`measure ${[...ts.keys()].join(',')}`);
    return JSON.stringify([...ts].map(([f, t]) => ({ filePath: f, messages: t.split('\n').flatMap((l, i) => {
      const m = /function (\w+)\(.*\/\/ c=(\d+) l=(\d+) d=(\d+)/.exec(l);
      if (!m) return [];
      const at = { line: i + 1, column: 8, endLine: i + 1, endColumn: 20 }, fn = `Function '${m[1]}'`, ifLine = t.split('\n').findIndex(x => /^\s+if \(/.test(x)) + 1;
      return [{ ruleId: 'max-lines-per-function', message: `${fn} has too many lines (${m[3]}). Maximum allowed is 0.`, ...at }, { ruleId: 'complexity', message: `${fn} has a complexity of ${m[2]}. Maximum allowed is 0.`, ...at },
        ...Array.from({ length: Number(m[4]) }, (_, d) => ({ ruleId: 'max-depth', message: `Blocks are nested too deeply (${d + 1}). Maximum allowed is 0.`, line: ifLine, column: 3, endLine: ifLine, endColumn: 5 }))];
    }) })));
  };
  return { read, asked, graph, signals, impact, tool, text: f => texts[f] ?? null };
}
const run = (w, o = {}) => refactorTargets({ state: null, repo: '/r', graph: w.graph, read: w.read, signals: w.signals, impact: w.impact, tool: w.tool, text: w.text, ...o });

test('the three kinds, ranked by the fix-first rank of their file, each with the exact symbols', async () => {
  const w = world(), r = await run(w, { top: 10 });
  assert.deepEqual(r.targets.map(t => [t.kind, t.rank]), [['extract', 90], ['split', 70], ['cycle', 60], ['extract', 10]]);
  const [ex, sp, cy, py] = r.targets;
  assert.equal(ex.file, 'lib/long.mjs'); assert.equal(ex.name, 'huge'); assert.deepEqual(ex.metrics, { complexity: 30, lines: 120, depth: 5 });
  assert.deepEqual(ex.block, [32, 73], 'the largest nested block the size numbers point at');
  assert.equal(sp.file, 'lib/big.mjs'); assert.equal(sp.groups.length, 1, 'one group moves, the larger one stays');
  assert.deepEqual(sp.groups[0].symbols, ['b1', 'b2', 'b3', 'K']); assert.deepEqual(sp.stays.symbols, ['a1', 'a2', 'a3', 'main']);
  assert.deepEqual(sp.groups[0].importers, ['lib/user.mjs'], 'the files that import a moving symbol change their import');
  assert.equal(sp.cut.edges, 1, 'one call edge (main -> b1) crosses');
  assert.deepEqual(cy.cycle, ['lib/x.mjs', 'lib/y.mjs']); assert.deepEqual([cy.edge.from, cy.edge.to], ['lib/y.mjs', 'lib/x.mjs'], 'the edge with the fewest symbols crossing');
  assert.deepEqual(cy.symbols, ['h']); assert.equal(cy.move.to, 'lib/y.mjs', 'h is used only by y: it moves into y');
  assert.equal(py.file, 'lib/p.py'); assert.equal(py.name, 'long_one'); assert.deepEqual(py.metrics, { lines: 120 }); assert.equal(py.block, null);
  assert.match(py.block_na, /JS only/);
  assert.equal(r.basis, 'inferred'); assert.equal(r.stamp.graph, SHA.slice(0, 12)); assert.equal(r.stamp.signals, 'c'.repeat(12));
});

test('each target is a brief: title, the symbols that move, Ready lines that parse (Scope the files touched, Tests from the index)', async () => {
  const w = world(), r = await run(w, { top: 10 }), sp = r.targets.find(t => t.kind === 'split');
  for (const t of r.targets) { const rd = parseReady(t.text); assert.deepEqual(rd.missing, [], `${t.kind} ${t.file}: ${t.text}`); assert.match(t.text, /^## /); assert.match(t.text, /nothing is edited/); }
  assert.deepEqual(parseReady(sp.text).scope, ['lib/big.mjs', sp.groups[0].to, 'lib/user.mjs']);
  assert.match(sp.text, /b1, b2, b3, K/); assert.match(parseReady(sp.text).tests, /tests\/big\.test\.mjs/); assert.match(parseReady(sp.text).tests, /tests\/user\.test\.mjs/);
  const py = r.targets.find(t => t.file === 'lib/p.py');
  assert.match(parseReady(py.text).tests, /^none known/, 'no test the index knows covers it: said, never guessed');
});

test('the proposal line reads the Caller.trust of the call edges each target was weighed on; one that weighed none says so', async () => {
  const w = world(), callers = w.read.callers;
  w.read.callers = o => { const a = callers(o); return { ...a, rows: a.rows.map((x, i) => ({ ...x, trust: i ? 1 : 'below bar' })) }; };
  const r = await run(w, { top: 10 }), by = k => r.targets.find(t => t.kind === k).text;
  assert.match(by('split'), /from the code graph at \w+ \(call edges inferred: 12 weighed, 6 trust 1, 6 below bar\): nothing is edited/);
  assert.match(by('cycle'), /\(call edges inferred: 4 weighed, 3 below bar, 1 trust 1\): nothing is edited/);
  assert.match(by('extract'), /\(no call edge weighed\): nothing is edited/);
  for (const t of r.targets) assert.doesNotMatch(t.text, /trust unmeasured/);
});

test('lazy in rank order: --top 1 measures only the top file and asks the graph for no call edges', async () => {
  const w = world(), r = await run(w, { top: 1 });
  assert.deepEqual(r.targets.map(t => t.file), ['lib/long.mjs']);
  assert.deepEqual(w.asked, ['measure lib/long.mjs']);
});

test('no stored signals: every rank reads n/a with the reason, the targets still listed (biggest file first)', async () => {
  const w = world(), r = await run(w, { top: 10, signals: null });
  assert.ok(r.targets.every(t => t.rank === null)); assert.match(r.rank_na, /no code signals stored/);
  assert.equal(r.targets[0].file, 'lib/big.mjs'); assert.match(r.targets[0].text, /fix first n\/a/);
});

test('a measure run that fails: JS extract targets are n/a with its reason, nothing guessed', async () => {
  const w = world(), r = await run(w, { top: 10, tool: () => { throw new Error('no eslint here'); } });
  assert.ok(!r.targets.some(t => t.file === 'lib/long.mjs')); assert.match(r.na.find(x => x.file === 'lib/long.mjs').why, /no eslint here/);
});

test('a file with many functions over the caps gives its per_file largest, the rest counted; a long Tests list keeps the tests named for it', async () => {
  const w = world(), L = 'lib/long.mjs', many = Array.from({ length: TARGET_LIMITS.per_file + 2 }, (_, i) => `export function f${i}(a) { // c=${30 + i} l=10 d=0\n  return a;\n}\n`).join('');
  const tests = [...Array.from({ length: TARGET_LIMITS.tests + 4 }, (_, i) => `tests/other${i}.test.mjs`), 'tests/long.test.mjs', 'tests/long-edge.test.mjs'];
  const r = await run(w, { top: 10, text: f => (f === L ? many : w.text(f)), impact: { sha: 'e'.repeat(12), sources: { [L]: tests } } });
  const mine = r.targets.filter(t => t.file === L);
  assert.deepEqual(mine.map(t => t.name), [`f${TARGET_LIMITS.per_file + 1}`, `f${TARGET_LIMITS.per_file}`, `f${TARGET_LIMITS.per_file - 1}`], 'largest excess first');
  assert.match(mine.at(-1).text, /2 more function\(s\)/);
  assert.equal(parseReady(mine[0].text).tests, `tests/long-edge.test.mjs, tests/long.test.mjs +${TARGET_LIMITS.tests + 4} more (\`norn tests for lib/long.mjs\` lists all ${tests.length})`);
});

test('a cycle is cut where the fewest symbols move: the ones used and what they call in their own file', async () => {
  const w = world(), X = 'lib/x.mjs', Y = 'lib/y.mjs', base = w.read.callers;
  // h now calls x's useY: moving h means moving useY too (2), while x -> y moves f and g (2, but f, g call nothing): ties go to fewer used
  w.read.callers = q => { const r = base(q); return r.symbol.name === 'useY' && r.symbol.file === X ? { ...r, rows: [{ file: X, line: 3, col: 3, how: 'local', candidates: 1, caller: def(X, 'h', 1, 5), depth: 1 }] } : r; };
  const cy = (await run(w, { top: 10 })).targets.find(t => t.kind === 'cycle');
  assert.deepEqual([cy.edge.from, cy.edge.to], [Y, X]); assert.deepEqual(cy.move.symbols, ['h', 'useY']); assert.equal(cy.move.to, Y, 'nothing else in x uses h or useY: both move into y');
});

test('a cut whose moving symbols use another file of the cycle is not a cut: the cycle would close again through them', async () => {
  // x -> y -> z -> x. z -> x moves only h (the cheapest), but h calls y.g: wherever h goes it imports y again, so the cycle stays
  const w = world(), X = 'lib/x.mjs', Y = 'lib/y.mjs', Z = 'lib/z.mjs', B = 'lib/big.mjs', U = 'lib/user.mjs', base = { ...w.read };
  const site = (file, caller, line) => ({ file, line, col: 3, how: 'local', candidates: 1, caller: def(file, caller, 0, 0), depth: 1, trust: 'unmeasured' });
  const zd = [def(Z, 'k', 1, 3), def(Z, 'm', 4, 6), def(Z, 'useX', 7, 10)], zc = { k: [site(Y, 'useX', 10)], m: [site(Y, 'useX', 11)], useX: [] };
  w.read.symbols = q => (q.file === Z ? { stamp: { commit: SHA }, file: Z, defs: zd } : base.symbols(q));
  w.read.callers = q => {
    const z = zd.find(d => d.id === q.symbol); if (z) return { stamp: { commit: SHA }, symbol: z, rows: zc[z.name], truncated: 0 };
    const r = base.callers(q);
    return r.symbol.file === X && r.symbol.name === 'h' ? { ...r, rows: [site(Z, 'useX', 8)] } : r.symbol.file === Y && r.symbol.name === 'g' ? { ...r, rows: [...r.rows, site(X, 'h', 3)] } : r;
  };
  w.graph.files.set(Z, { lang: 'javascript', excluded: null }); w.graph.edges = [edge(X, Y), edge(Y, Z), edge(Z, X), edge(U, B)]; w.signals.files[Z] = { fix_first: 55 };
  const text = w.text; w.text = f => (f === Z ? code(10) : text(f));
  const cy = (await run(w, { top: 10 })).targets.find(t => t.kind === 'cycle');
  assert.deepEqual([cy.edge.from, cy.edge.to], [X, Y], 'z -> x is passed over'); assert.deepEqual(cy.move.symbols, ['f', 'g']);
  // every edge drags a cycle file: no cut, said with the reason
  zc.k = [...zc.k, site(Y, 'f', 3)];   // y.f calls z.k: moving f drags z
  w.read.callers = (c => q => { const r = c(q); return r.symbol?.file === X && r.symbol.name === 'useY' ? { ...r, rows: [site(Z, 'k', 2)] } : r; })(w.read.callers);   // z.k calls x.useY: moving k drags x
  const r = await run(w, { top: 10 });
  assert.ok(!r.targets.some(t => t.kind === 'cycle')); assert.match(r.na.find(x => x.kind === 'cycle').why, /no single import cut breaks the cycle/);
});

test('a proposed file is named for a symbol it gets: Python and Rust in snake_case (a valid module name), JS kebab, at most 4 words', () => {
  assert.equal(newFile('lib/big.mjs', 'readyWords'), 'lib/big-ready-words.mjs');
  assert.equal(newFile('src/render.rs', 'DenoiseState'), 'src/render_denoise_state.rs');
  assert.equal(newFile('pkg/capture.py', '_first_hit_cells'), 'pkg/capture_first_hit_cells.py');
  assert.equal(newFile('src/waves_tests.rs', 'foam_texture_uses_integrated_drift_instead_of_velocity'), 'src/waves_tests_foam_texture_uses_integrated.rs');
});

test('groupsOf: greedy modularity keeps tight groups apart and leaves units with no edge where they are', () => {
  const g = groupsOf(['a', 'b', 'c', 'd', 'e', 'f', 'lone'], [['a', 'b', 1], ['b', 'c', 1], ['c', 'a', 1], ['d', 'e', 1], ['e', 'f', 1], ['f', 'd', 1], ['c', 'd', 1]]);
  assert.deepEqual(g.map(x => [...x].sort()), [['a', 'b', 'c'], ['d', 'e', 'f'], ['lone']]);
});

test('stored for the Slop page and printed by `norn code targets`', async () => {
  const d = mkTmp('meta-targets-'), state = path.join(d, 'state'); fs.mkdirSync(state, { recursive: true });
  const w = world(), r = await run(w, { top: 3 });
  writeTargets(state, r); assert.deepEqual(readTargets(state).targets.map(t => t.kind), ['extract', 'split', 'cycle']);
  assert.equal(readTargets(path.join(d, 'none')), null);
  const pg = pageTargets(state);   // the Slop page's slice: at most TARGET_LIMITS.page, each with the brief text it copies
  assert.ok(pg.list.length <= TARGET_LIMITS.page); assert.deepEqual(pg.list.map(t => t.text), r.targets.slice(0, TARGET_LIMITS.page).map(t => t.text));
  assert.deepEqual(Object.keys(pg.list[0]).sort(), ['kind', 'rank', 'scope', 'text', 'title']); assert.equal(pageTargets(path.join(d, 'none')), null);
  // older than the code index: of another commit and made before it (warn.json carries the index's commit)
  const older = (sha, at) => { fs.writeFileSync(path.join(state, 'code', 'warn.json'), JSON.stringify({ sha, at, files: {} })); return pageTargets(state).older; };
  assert.deepEqual([pg.older, older('fedcba987654', '2099-01-01T00:00:00.000Z'), older(r.stamp.graph, '2099-01-01T00:00:00.000Z'), older('fedcba987654', '2020-01-01T00:00:00.000Z')], [false, true, false, false]);
  const out = [], err = [];
  const code = await codeCmd(['targets', '--top', 'x'], { out: s => out.push(s), err: s => err.push(s), where: () => ({ state }) });
  assert.equal(code, 2); assert.match(err.join('\n'), /--top/);
  assert.ok(TARGET_LIMITS.top >= 1 && TARGET_LIMITS.page >= 1);
});

// code-heat S12: the targets read the ranked list (docs/code-rank.md) through readRank and nothing else of it. A rank fixture in the
// stored object's shape: lib/dead.mjs reads delete and only its test imports it; lib/long.mjs is hot (use step 4).
const DEAD = 'lib/dead.mjs', DEAD_TEST = 'tests/dead.test.mjs';
const useRow = o => ({ listed: false, source: 'node', runs: 900, called_in: 0, loaded_in: 0, calls: 0, step: 0, last: null, fns_total: null, fns_never: null, data_only: null, browser: false, since: '2026-10-01', ...o });
const rankRow = (file, readings, o = {}) => ({ file, lines: 300, tokens: null, readings, use: useRow(), time: null, change: null, hot_fns: [], unexplained: [], why: null, ...o });
const rankOf = (rows, commit = SHA.slice(0, 12)) => ({ v: 1, commit, as_of: '2026-11-20T10:00:00Z',
  measured: { files: rows.length, not_measured: 0, why: {}, use: { since: '2026-10-01', as_of: '2026-11-20', days: 50, runs: { node: 900 } }, time: null, signals: null, graph: commit, why_none: [] }, rows });
function deadWorld(importer = null) {
  const w = world(), text = w.text;
  w.graph.files.set(DEAD, { lang: 'javascript', excluded: null }); w.graph.files.set(DEAD_TEST, { lang: 'javascript', excluded: null });
  w.graph.edges.push(edge(DEAD_TEST, DEAD), ...(importer ? [edge(importer, DEAD)] : []));
  w.text = f => (f === DEAD ? code(300) : f === DEAD_TEST ? code(5) : text(f));
  w.impact.sources[DEAD] = [DEAD_TEST];
  return w;
}
const deadRank = (o = {}) => rankOf([rankRow('lib/long.mjs', [], { lines: 120, use: useRow({ called_in: 300, step: 4, calls: 5000 }) }), rankRow(DEAD, ['delete'], o)]);
const TODAY = [['extract', 90], ['split', 70], ['cycle', 60], ['extract', 10]];   // the first test's expectation: today's targets

test('a delete file only tests import is one remove target: its lines, never called since, the tests, the checks first; after the hot file', async () => {
  const d = mkTmp('meta-targets-'), state = path.join(d, 'state'); fs.mkdirSync(path.join(state, 'code'), { recursive: true });
  fs.writeFileSync(path.join(state, 'code', 'rank.json'), JSON.stringify(deadRank()));
  const w = deadWorld(), r = await run(w, { top: 10, state });   // through readRank: the stored rank.json
  const rm = r.targets.filter(t => t.kind === 'remove');
  assert.equal(rm.length, 1); const [t] = rm;
  assert.equal(t.file, DEAD); assert.equal(t.lines, 300); assert.deepEqual(t.tests_importing, [DEAD_TEST]);
  assert.match(t.text, /^## Remove lib\/dead\.mjs/); assert.match(t.text, /300 lines/); assert.match(t.text, /never called since 2026-10-01, when the use store began \(50 days, 900 runs of node in the last 7 of them; this computer;/);
  assert.match(t.text, /tests\/dead\.test\.mjs/); assert.match(t.text, /`norn code graph dependents lib\/dead\.mjs`/); assert.match(t.text, /`git log -1 -- lib\/dead\.mjs`/);
  assert.deepEqual(parseReady(t.text).missing, []); assert.deepEqual(parseReady(t.text).scope, [DEAD, DEAD_TEST]);
  const late = (await run(deadWorld(), { top: 10, rank: deadRank({ use: useRow({ since: '2026-11-01' }) }) })).targets.find(x => x.kind === 'remove');
  assert.match(late.text, /never called since 2026-11-01, when the file came \(19 days, 900 runs of node in the last 7 of them;/, 'younger than the store: its own first day');
  assert.deepEqual(r.targets.map(x => [x.kind, x.rank]), [['extract', 90], ['remove', null], ...TODAY.slice(1)], 'after the hot file (long.mjs), before the cold ones');
  assert.equal(r.stamp.use, SHA.slice(0, 12)); assert.match(targetLines(r)[0], /use from the rank at a{12}/);
});

test('a delete file something still imports is no target; nor one whose use was not measured', async () => {
  const imp = await run(deadWorld('lib/user.mjs'), { top: 10, rank: deadRank() });
  assert.ok(!imp.targets.some(t => t.kind === 'remove')); assert.match(imp.na.find(x => x.kind === 'remove').why, /imported by lib\/user\.mjs/);
  const nul = await run(deadWorld(), { top: 10, rank: deadRank({ use: null, why: 'no counted process imports it' }) });
  assert.ok(!nul.targets.some(t => t.kind === 'remove'));
});

test('a split target whose file reads split carries the rank\'s hot functions and says to keep them together; use null gives none', async () => {
  const hot = [['a1', 1, 600, null], ['b2', 1201, 320, null]];
  const R = use => rankOf([rankRow('lib/big.mjs', ['split'], { lines: 1600, use, hot_fns: hot })]);
  const sp = (await run(world(), { top: 10, rank: R(useRow({ called_in: 50, step: 2, calls: 1000, fns_total: 12, fns_never: 9 })) })).targets.find(t => t.kind === 'split');
  assert.deepEqual(sp.hot_fns, [{ name: 'a1', line: 1, calls: 600, self_us: null }, { name: 'b2', line: 1201, calls: 320, self_us: null }]);
  assert.match(sp.text, /these 2 functions hold 92 % of the file's calls: keep them in one module, move the rest/); assert.match(sp.text, /a1:1, b2:1201/);
  assert.deepEqual(sp.groups[0].symbols, ['b1', 'b2', 'b3', 'K'], 'the grouping is unchanged');
  const no = (await run(world(), { top: 10, rank: R(null) })).targets.find(t => t.kind === 'split');
  assert.equal(no.hot_fns, undefined); assert.doesNotMatch(no.text, /functions hold/);
});

test('no rank.json, or one of another commit than the graph: exactly today\'s targets, and the stamp line says use: not read', async () => {
  const base = await run(world(), { top: 10 });
  assert.deepEqual(base.targets.map(t => [t.kind, t.rank]), TODAY); assert.match(targetLines(base)[0], /use: not read \(no rank\.json/);
  const other = await run(deadWorld(), { top: 10, rank: { ...deadRank(), commit: 'f'.repeat(12) } });
  assert.deepEqual(other.targets.map(t => [t.kind, t.rank]), TODAY); assert.deepEqual(other.targets.map(t => t.text), base.targets.map(t => t.text));
  assert.match(targetLines(other)[0], /use: not read \(the rank is of f{12}, the graph of a{12}\)/);
});
