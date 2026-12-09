// pr-pick S1 (DEC-a-794): the pull request pick (`ci-suite --changed BASE --max all`) takes every test file that reaches a changed file
// through the whole import graph; the worker pick (no option) stays one import level. PR #332 changed engine/lib/slop/host.mjs, which
// tests/long-prompt.test.mjs reaches two steps away and tests/done-slop.test.mjs drives through the CLI: neither ran, main went red.
// Pure: a made-up graph handed in through `read`, and one repo fact read from the real files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pickTests, nameStatusOf } from '../engine/lib/cisuite.mjs';

const REPO = path.join(import.meta.dirname, '..');
const G = { graph: true };
const pick = (src, changed, opt, max = Infinity) => pickTests(changed, Object.keys(src).filter(f => f.endsWith('.test.mjs')), f => src[f] ?? null, max, null, opt);

test('graph: a change three imports away picks the test with the option, not without; tests rank by the number of changed files reached', () => {
  const src = { 'tests/deep.test.mjs': "import '../engine/lib/a.mjs';", 'engine/lib/a.mjs': "import { b } from './b.mjs';", 'engine/lib/b.mjs': "import c from './c.mjs';",
    'engine/lib/c.mjs': 'export default 1;', 'tests/both.test.mjs': "import '../engine/lib/b.mjs'; import '../engine/lib/d.mjs';", 'engine/lib/d.mjs': '',
    'tests/none.test.mjs': "import test from 'node:test';" };
  assert.deepEqual(pick(src, ['engine/lib/c.mjs'], G), { run: ['tests/both.test.mjs', 'tests/deep.test.mjs'], left: [] });
  assert.deepEqual(pick(src, ['engine/lib/c.mjs'], undefined), { run: [], left: [] }, 'no option: one level, as before');
  assert.deepEqual(pick(src, ['engine/lib/c.mjs', 'engine/lib/d.mjs'], G, 1), { run: ['tests/both.test.mjs'], left: ['tests/deep.test.mjs'] }, 'both reaches 2 changed files, deep 1');
});

test('graph: through a tests/helpers module into an engine module', () => {
  const src = { 'tests/h.test.mjs': "import { h } from './helpers/h.mjs';", 'tests/helpers/h.mjs': "import { e } from '../../engine/lib/e.mjs';", 'engine/lib/e.mjs': '' };
  assert.deepEqual(pick(src, ['engine/lib/e.mjs'], G).run, ['tests/h.test.mjs']);
  assert.deepEqual(pick(src, ['engine/lib/e.mjs'], {}).run, []);
});

test('graph: a cycle ends, a missing file is no error, a dynamic import counts; each module is read once', () => {
  const src = { 'tests/cy.test.mjs': "import '../engine/lib/a.mjs';", 'engine/lib/a.mjs': "import './b.mjs'; import './gone.mjs';", 'engine/lib/b.mjs': "import './a.mjs'; const x = await import('./x.mjs');",
    'engine/lib/x.mjs': '', 'tests/cy2.test.mjs': "import '../engine/lib/b.mjs';" };
  const reads = {}, read = f => { reads[f] = (reads[f] ?? 0) + 1; return src[f] ?? null; };
  assert.deepEqual(pickTests(['engine/lib/x.mjs'], ['tests/cy.test.mjs', 'tests/cy2.test.mjs'], read, Infinity, null, G), { run: ['tests/cy.test.mjs', 'tests/cy2.test.mjs'], left: [] });
  assert.ok(Object.values(reads).every(n => n === 1), JSON.stringify(reads));
  assert.deepEqual(pick(src, ['engine/lib/gone.mjs'], G).run, ['tests/cy.test.mjs', 'tests/cy2.test.mjs'], 'a changed file that cannot be read is still reached');
});

test('graph: the close picks are the same with and without the option; max still cuts the importers with the option off', () => {
  const src = { 'tests/x.test.mjs': '', 'tests/r.test.mjs': '// reads: docs/x.md\n', 'tests/f.test.mjs': "const F = 'fixtures/fx';",
    'tests/i1.test.mjs': "import '../engine/lib/x.mjs';", 'tests/i2.test.mjs': "import '../engine/lib/x.mjs'; import '../engine/lib/y.mjs';" };
  const ch = ['engine/lib/x.mjs', 'engine/lib/y.mjs', 'docs/x.md', 'tests/fixtures/fx/a.txt'];
  assert.deepEqual(pick(src, ch, G, 0), { run: ['tests/f.test.mjs', 'tests/r.test.mjs', 'tests/x.test.mjs'], left: ['tests/i1.test.mjs', 'tests/i2.test.mjs'] });
  assert.deepEqual(pick(src, ch, undefined, 0), pick(src, ch, G, 0));
  assert.deepEqual(pick(src, ch, undefined, 1), { run: ['tests/f.test.mjs', 'tests/i2.test.mjs', 'tests/r.test.mjs', 'tests/x.test.mjs'], left: ['tests/i1.test.mjs'] });
});

test('repo: a change of slop/host.mjs picks long-prompt.test.mjs through the graph; slop/check.mjs picks done-slop.test.mjs by its // reads: header', () => {
  const read = f => { try { return fs.readFileSync(path.join(REPO, f), 'utf8'); } catch { return null; } };
  const tests = fs.readdirSync(path.join(REPO, 'tests')).filter(f => f.endsWith('.test.mjs')).map(f => `tests/${f}`);
  assert.ok(pickTests(['engine/lib/slop/host.mjs'], tests, read, Infinity, null, G).run.includes('tests/long-prompt.test.mjs'));
  for (const opt of [undefined, G]) assert.ok(pickTests(['engine/lib/slop/check.mjs'], tests, read, 0, null, opt).run.includes('tests/done-slop.test.mjs'), String(opt));
});

// pick-lists S1 (RM-b-73): PRs #748 and #756 each added an engine/lib file and went green; main went red on tests/codemapgraph.test.mjs,
// which checks the folder's LISTING (every engine/lib file in one code-areas.json row) and which no pick saw
test('// lists: engine/lib/*.mjs picks its test when the change adds, removes or renames a file the glob matches, not when it only edits one', () => {
  const src = { 'tests/rows.test.mjs': "// every module in one row\n// lists: engine/lib/*.mjs\nimport test from 'node:test';", 'tests/late.test.mjs': "import test from 'node:test';\n// lists: engine/lib/*.mjs" };
  const tests = Object.keys(src), read = f => src[f] ?? null, by = ns => { const d = nameStatusOf(ns); return pickTests(d.changed, tests, read, 20, null, { listed: d.listed }).run; };
  for (const ns of ['A\tengine/lib/new.mjs', 'D\tengine/lib/old.mjs', 'R087\tengine/lib/old.mjs\tengine/lib/new.mjs', 'R100\tengine/lib/old.mjs\tdocs/old.mjs', 'R100\tdocs/x.mjs\tengine/lib/x.mjs'])
    assert.deepEqual(by(ns), ['tests/rows.test.mjs'], ns);
  for (const ns of ['M\tengine/lib/x.mjs', 'A\tengine/lib/sub/x.mjs', 'A\tengine/dash/x.mjs', '']) assert.deepEqual(by(ns), [], ns || 'no change');
  assert.deepEqual(pickTests(['engine/lib/new.mjs'], tests, read).run, [], 'no listed paths given: an edit, the header picks nothing');
});

test('nameStatusOf: changed is what --name-only gives (a rename\'s new side); listed holds the adds, deletes, a copy\'s new side and both sides of a rename', () => {
  assert.deepEqual(nameStatusOf('M\ta.mjs\nA\tb\\c.mjs\nD\td.mjs\nR075\te.mjs\tf.mjs\nC100\tg.mjs\th.mjs\nT\ti.mjs\n\n'),
    { changed: ['a.mjs', 'b/c.mjs', 'd.mjs', 'f.mjs', 'h.mjs', 'i.mjs'], listed: ['b/c.mjs', 'd.mjs', 'e.mjs', 'f.mjs', 'h.mjs'] });
  assert.deepEqual(nameStatusOf(''), { changed: [], listed: [] });
});

test('repo replay of PR #756 (added engine/lib/ratelift.mjs): its name-status puts tests/codemapgraph.test.mjs into the PR pick; an edit-only change does not', () => {
  const read = f => { try { return fs.readFileSync(path.join(REPO, f), 'utf8'); } catch { return null; /* a module the pick names that is not on disk: read as one with no imports */ } };
  const tests = fs.readdirSync(path.join(REPO, 'tests')).filter(f => f.endsWith('.test.mjs')).map(f => `tests/${f}`);
  const d = nameStatusOf(['M\tengine/bin/cmd/ops.mjs', 'A\tengine/lib/ratelift.mjs', 'M\tengine/lib/status.mjs', 'M\tengine/lib/tick.mjs', 'M\ttests/fixtures/cli-help/help-all.txt',
    'M\ttests/fixtures/cli-help/help.txt', 'M\ttests/fixtures/cli-help/usages.json', 'A\ttests/ratelift.test.mjs', 'M\ttests/status.test.mjs'].join('\n'));
  assert.ok(pickTests(d.changed, tests, read, Infinity, null, { ...G, listed: d.listed }).run.includes('tests/codemapgraph.test.mjs'));
  assert.ok(!pickTests(['engine/lib/savings.mjs'], tests, read, 20, null, { listed: [] }).run.includes('tests/codemapgraph.test.mjs'), 'an edit of an engine/lib module');
  assert.ok(pickTests(['engine/dash/pages/new-acts.mjs'], tests, read, 0, null, { listed: ['engine/dash/pages/new-acts.mjs'] }).run.includes('tests/docs-views.test.mjs'));
});
