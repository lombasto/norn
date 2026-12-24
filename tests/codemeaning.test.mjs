// reads: engine/lib/codemeaning.mjs, engine/lib/codecli.mjs
// code-heat S9 (PLAN-code-heat 4.1): what a file is for, without a model. headerOf finds a module's first comment block with its line
// range (a `//` header, a `/* */` header, a Python docstring, a Rust `//!` header; code first: none; a marker in a function body never
// in it); meaningOf joins it to what the file owns (the graph's exported top-level names) and what calls into it (importers by area),
// from a synthetic Graph and symbols reader; `norn code meaning` prints the same from a real git repo's blob.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { headerOf, meaningOf, meaningLines, MEANING } from '../engine/lib/codemeaning.mjs';
import { codeCmd } from '../engine/lib/codecli.mjs';
import { areaTable } from '../engine/lib/codemapgraph.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const MARK = 'MARKER_IN_BODY';

test('headerOf: a // header, a /* */ header, a Python docstring and leading # lines, a Rust //! header, each with its lines; code first: none', () => {
  assert.deepEqual(headerOf(`#!/usr/bin/env node\n// The queue: one line.\n// Second line.\nimport fs from 'node:fs';\nfunction f() {\n  // ${MARK}\n}\n`, 'javascript'),
    { from: 2, to: 3, text: 'The queue: one line.\nSecond line.' });
  assert.deepEqual(headerOf(`/*\n * The store.\n * It folds.\n */\nexport const x = 1;\n`, 'typescript'), { from: 1, to: 4, text: 'The store.\nIt folds.' });
  assert.deepEqual(headerOf(`/* one line */\nlet a;\n`, 'javascript'), { from: 1, to: 1, text: 'one line' });
  assert.deepEqual(headerOf(`#!/usr/bin/env python\n"""The game loop.\n\nIt ticks.\n"""\nimport os\ndef f():\n    """${MARK}"""\n`, 'python'), { from: 2, to: 5, text: 'The game loop.\n\nIt ticks.' });
  assert.deepEqual(headerOf(`'''One line.'''\nx = 1\n`, 'python'), { from: 1, to: 1, text: 'One line.' });
  assert.deepEqual(headerOf(`# Settings, read once.\n# Never written.\nimport os\n`, 'python'), { from: 1, to: 2, text: 'Settings, read once.\nNever written.' });
  assert.deepEqual(headerOf(`//! The CLI's flags.\n//! Parsed once.\nuse std::env;\n/// ${MARK}\nfn main() {}\n`, 'rust'), { from: 1, to: 2, text: 'The CLI\'s flags.\nParsed once.' });
  assert.equal(headerOf(`import fs from 'node:fs';\n// ${MARK}\n`, 'javascript'), null, 'code first: no header');
  assert.equal(headerOf(`def f():\n    """${MARK}"""\n`, 'python'), null);
  assert.equal(headerOf(`fn main() {\n    // ${MARK}\n}\n`, 'rust'), null);
  assert.equal(headerOf('', 'javascript'), null);
  assert.equal(headerOf('# Title\n', 'markdown'), null, 'no language read: null');
});

test('headerOf: a marker inside a function body is never in the header text', () => {
  const js = `// What it is for.\nexport function a() {\n  // ${MARK}\n  return 1;\n}\n/* ${MARK} */\n`;
  assert.doesNotMatch(headerOf(js, 'javascript').text, new RegExp(MARK));
  const py = `"""What it is for."""\n\ndef a():\n    # ${MARK}\n    """${MARK}"""\n`;
  assert.doesNotMatch(headerOf(py, 'python').text, new RegExp(MARK));
  const two = `/* What it is for. */\nfunction f() {\n  /* ${MARK} */\n}\n`;
  assert.deepEqual(headerOf(two, 'javascript'), { from: 1, to: 1, text: 'What it is for.' }, 'a block ends at its first */');
  const rs = `//! What it is for.\n\nfn f() {\n    //! ${MARK}\n}\n`;
  assert.doesNotMatch(headerOf(rs, 'rust').text, new RegExp(MARK), 'a blank line ends the // block');
});

// a synthetic Graph (codegraph.mjs's shape: files, edges, prefix) and a symbols reader
const G = (edges, prefix = '') => ({ ok: true, prefix, stamp: { commit: 'c'.repeat(40) }, files: new Map([...new Set(edges.flatMap(([a, b]) => [a, b]))].map(f => [f, { lang: 'javascript', excluded: null }])),
  edges: edges.map(([from, to]) => ({ from, to, kind: 'import', how: 'exact' })) });
const NONE = () => ({ ok: true, rows: [] });   // an empty area table: the folder areas
const def = (name, line, end_line, o = {}) => ({ name, line, end_line, kind: 'function', exported: true, ...o });

test('meaningOf: called_by groups the importers by the map\'s areas (most files first, at most 6); owns: exported top-level names, then +N more', async () => {
  const d = mkTmp('meta-meaning-'), repo = path.join(d, 'repo'); fs.mkdirSync(path.join(repo, 'engine', 'lib'), { recursive: true });
  const T = '// The queue.\nexport function a() {}\n';
  fs.writeFileSync(path.join(repo, 'engine', 'lib', 'q.mjs'), T);
  for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'x']]) execFileSync('git', ['-C', repo, ...a], { windowsHide: true });
  const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(), Q = 'engine/lib/q.mjs';
  const importers = ['engine/lib/b.mjs', 'engine/lib/c.mjs', 'engine/dash/p.mjs', 'engine/dash/q.mjs', 'engine/dash/r.mjs', 'tests/a.test.mjs', 'x.mjs', 'docs/t/a.mjs', 'one/a.mjs', 'two/a.mjs', 'three/a.mjs'];
  const g = G([...importers.map(f => [f, Q]), [Q, 'engine/lib/z.mjs']]);
  const defs = [def('a', 2, 9), def('inner', 3, 4), def('Shape', 10, 20, { kind: 'class' }), def('area', 11, 12, { kind: 'method' }), def('_hidden', 21, 22, { exported: false }),
    ...Array.from({ length: 25 }, (_, i) => def(`e${i}`, 30 + i, 30 + i, { kind: 'const' }))];
  const asked = [];
  const read = { graphAt: o => { asked.push(o); return g; }, symbols: o => { asked.push(o); return { defs: defs.map(x => ({ ...x, file: o.file })) }; }, areas: NONE };
  const m = await meaningOf({ state: path.join(d, 'state'), repo, file: Q, sha, read });
  assert.deepEqual(m.header, { from: 1, to: 1, text: 'The queue.' });
  assert.equal(m.source, `${Q}:1-1`);
  assert.deepEqual(m.called_by.slice(0, 2), [{ area: 'engine/dash', files: 3 }, { area: 'engine/lib', files: 2 }], 'most files first');
  assert.equal(m.called_by.length, MEANING.areas, 'at most 6 areas');
  assert.ok(!m.called_by.some(x => x.area === 'engine/lib' && x.files > 2), 'what it imports is not a caller');
  assert.deepEqual(m.called_by.find(x => x.area === '(root)'), { area: '(root)', files: 1 }, 'a root file: the map\'s (root)');
  assert.equal(m.owns.length, MEANING.owns + 1);
  assert.deepEqual(m.owns.slice(0, 3), ['a', 'Shape', 'e0'], 'top-level exported names only: no nested function, method or private name');
  assert.equal(m.owns.at(-1), '+7 more');
  assert.equal(asked[0].noIndex, true, 'the request path never indexes');
  // no graph: owns and called_by are null, the header still read
  const no = await meaningOf({ state: path.join(d, 'state'), repo, file: Q, sha, read: { graphAt: () => ({ ok: false, why: 'norn-code is not built' }), symbols: () => assert.fail('no graph: no symbols') } });
  assert.deepEqual([no.owns, no.called_by, no.header.text], [null, null, 'The queue.']);
  assert.match(meaningLines(no), /\nOwns: no code graph \(norn-code is not built\)\nCalled by: no code graph \(norn-code is not built\)$/);
  // a monorepo project: the graph's paths carry the prefix; areas are the project's
  const sub = await meaningOf({ state: path.join(d, 'state'), repo, file: Q, sha, read: { graphAt: () => G([['proj/engine/x/a.mjs', `proj/${Q}`]], 'proj/'), symbols: o => { assert.equal(o.file, `proj/${Q}`); return { defs: [] }; }, areas: NONE } });
  assert.deepEqual([sub.called_by, sub.owns], [[{ area: 'engine/x', files: 1 }], []]);
  // a file the graph lacks (another commit's snapshot): no callers known, no guess
  const gone = await meaningOf({ state: path.join(d, 'state'), repo, file: 'engine/lib/new.mjs', sha, read });
  assert.deepEqual([gone.header, gone.called_by, gone.owns], [null, null, null]);
  assert.match(meaningLines(gone), /\nOwns: engine\/lib\/new\.mjs is not in the code graph at c{12}\nCalled by: engine\/lib\/new\.mjs is not in the code graph at c{12}$/, 'the graph is there: never "no code graph"');
  // RM-a-94: the called-by areas are the area table's (read at the graph's commit); a broken table: called_by null with its why, owns still read
  const split = areaTable(JSON.stringify({ v: 1, areas: [{ area: 'engine/dash:ui', files: ['engine/dash/p.mjs', 'engine/dash/q.mjs'] }, { area: 'engine/lib:runs', files: ['engine/lib/b.mjs'] }] }));
  const t = await meaningOf({ state: path.join(d, 'state'), repo, file: Q, sha, read: { ...read, areas: gr => { assert.equal(gr, g, 'the table of the graph read'); return split; } } });
  assert.deepEqual(t.called_by, [['engine/dash:ui', 2], ['(root)', 1], ['docs/t', 1], ['engine/dash', 1], ['engine/lib', 1], ['engine/lib:runs', 1]].map(([area, files]) => ({ area, files })), 'a row splits a folder; a file no row holds keeps its folder');
  const bad = await meaningOf({ state: path.join(d, 'state'), repo, file: Q, sha, read: { ...read, areas: () => areaTable(null, 'c0ffee') } });
  assert.deepEqual([bad.called_by, bad.owns.length], [null, MEANING.owns + 1]);
  assert.match(meaningLines(bad), /\nOwns: a, Shape, [^\n]*\nCalled by: not grouped \(the area table: no code-areas\.json at c0ffee\)$/, 'the graph gave the names above it: only the table is missing');
  // a file the graph holds in a language it does not read (package.json): its names alone are not known
  const data = await meaningOf({ state: path.join(d, 'state'), repo, file: Q, sha, read: { ...read, symbols: () => ({ ok: false, why: `${Q}: not a graph language` }) } });
  assert.match(meaningLines(data), /\nOwns: not known \(engine\/lib\/q\.mjs: not a graph language\)\nCalled by: engine\/dash \(3 files\), /);
});

test('norn code meaning <file> [--json] prints the header, its source line, what it owns and who calls it; no header says so', async () => {
  const d = mkTmp('meta-meaning-cli-'), repo = path.join(d, 'repo'), state = path.join(d, 'state'); fs.mkdirSync(path.join(repo, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'lib', 'a.mjs'), '// The thing a is for.\n// It does one job.\nexport function a() {}\n');
  fs.writeFileSync(path.join(repo, 'lib', 'b.mjs'), 'export function b() {}\n');
  for (const a of [['init', '-q'], ['add', '-A'], ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'x']]) execFileSync('git', ['-C', repo, ...a], { windowsHide: true });
  const run = async argv => { const out = [], err = []; const code = await codeCmd(['meaning', ...argv, '--repo', repo, '--state', state], { out: s => out.push(s), err: s => err.push(s), where: f => ({ state: f.state, repo: f.repo }) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
  const t = await run(['lib/a.mjs']);
  assert.equal(t.code, 0, t.err);
  assert.match(t.out, /^What it is for \(lib\/a\.mjs:1-2\)\n {2}The thing a is for\.\n {2}It does one job\.\n/);
  assert.match(t.out, /Owns: (a|no code graph[^\n]*)\nCalled by: /);
  const j = await run(['lib/a.mjs', '--json']);
  assert.equal(j.code, 0, j.err);
  const J = JSON.parse(j.out);
  assert.deepEqual([J.header, J.source], [{ from: 1, to: 2, text: 'The thing a is for.\nIt does one job.' }, 'lib/a.mjs:1-2']);
  const n = await run(['lib/b.mjs']);
  assert.match(n.out, /^this file has no header comment/);
  const u = await run([]);
  assert.equal(u.code, 2); assert.match(u.err, /meaning needs a file/);
});
