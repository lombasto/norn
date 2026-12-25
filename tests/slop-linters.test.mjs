// NORN-DASH-1123 item 8 (SPEC 8, S1-S3): Slop's Linters section - per tool of slop/tools.mjs TOOLS, its pinned version + lock hash, its
// rules by level (BLOCK / WARN / shadow), its open findings and its could-not-run findings; the Rules part carries it and the page
// renders it inside the Rules view (still four views). Synthetic rows only; the rules dir and tools/ are the repo's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { lintersView } from '../engine/lib/slop/linters.mjs';
import { loadRules, effectiveRules } from '../engine/lib/slop/check.mjs';
import { guardRows, guardView } from '../engine/lib/guardview.mjs';
import { GUARD_SUBS, guardPart, guardSummary } from '../engine/dash/guardparts.mjs';
import { slopPage } from '../engine/dash/pages/slop.mjs';

const hold = blocks => ({ branch: 'norn/a/demo', run: 'RUN-a-1', lane: 'demo', blocks });
const ROWS = () => guardRows({ holds: [hold([
  { fp: 'f1', rule: 'LJ/no-console', file: 'src/a.mjs', line: 3, msg: 'Unexpected console statement.' },
  { fp: 'f2', rule: 'LJ/no-console', file: 'src/b.mjs', line: 1, msg: 'Unexpected console statement.' },
  { fp: 'f3', rule: 'LJ', file: '*', line: 0, msg: 'could not run: the eslint install failed (no network)' },
  { fp: 'f4', rule: 'K1', file: 'src/c.mjs', line: 2, msg: 'a stray token' }])] });

test('lintersView (S1): the real rules dir lists eslint 10.15.0 from tools/lint with a lock hash and LJ\'s levels', () => {
  const [t, ...more] = lintersView([]).tools;
  assert.deepEqual(more.map(m => m.tool), ['ast-grep', 'gitleaks'], 'the tool sets of TOOLS, then the pinned scanners (slop-secrets.test.mjs)');
  assert.deepEqual([t.tool, t.set, t.version, t.rules], ['eslint', 'lint', '10.15.0', ['G1', 'LJ']], 'G1 measures each function with it');
  assert.match(t.lock, /^[0-9a-f]{12}$/);
  for (const r of ['no-unused-vars', 'no-duplicate-imports', 'no-debugger', 'no-console', 'no-warning-comments', 'no-restricted-properties']) assert.ok(t.levels.BLOCK.includes(r), r);
  assert.deepEqual([t.levels.WARN, t.levels.shadow], [['G1'], ['*']], 'every other rule is in watch: it stands there alone, never under WARN too');
  assert.deepEqual([t.open.n, t.could_not_run], [0, []]);
});

// the card's rules are the project's: a change of the table shows, and only kinds that the tool has
test('lintersView: a rule set to watch has every kind there, a level set for the project is a row of its own, and gitleaks gets no kind of eslint\'s', () => {
  const dir = mkTmp('slop-linters-'), file = path.join(dir, 'rules', 'slop', 'overrides.json'); fs.mkdirSync(path.dirname(file), { recursive: true });
  const card = (patch, tool) => { fs.writeFileSync(file, JSON.stringify(patch)); const { levels } = lintersView([], { rules: effectiveRules({ projectDir: dir }) }).tools.find(t => t.tool === tool); return Object.fromEntries(Object.entries(levels).filter(([, xs]) => xs.length).map(([l, xs]) => [l, xs.length > 2 ? xs.length : xs])); };
  assert.deepEqual(card({ LJ: { shadow: true } }, 'eslint'), { WARN: ['G1'], shadow: 9 });
  assert.deepEqual(card({ LJ: { level: 'TREND' } }, 'eslint'), { WARN: ['G1'], TREND: 8, shadow: ['*'] });
  assert.deepEqual(card({ LS: { level: 'WARN' } }, 'gitleaks'), { WARN: ['*'] });
  const page = slopPage({ sub: 'rules', rules: { rows: [], n: 0, linters: { tools: [{ tool: 'eslint', set: 'lint', version: '1', lock: null, rules: ['LJ'], levels: { TREND: ['no-console'], LIST: ['no-debugger'] }, open: { n: 0, by: {}, ids: [] }, could_not_run: [] }] } } });
  assert.match(page, /<dt><span class="chip idle">TREND<\/span><\/dt>[^]*<dt><span class="chip idle">LIST<\/span><\/dt>/);
});

// "ast-grep not pinned · rule none" stood there: npm calls the tool @ast-grep/cli, and the rules that run it are of kind ast, not lint
test('the ast-grep set: its pinned version and every rule that runs it, each rule under its own level', () => {
  const v = lintersView([{ id: 'S-a1', rule: 'K2', msg: 'an empty catch' }]), t = v.tools.find(x => x.tool === 'ast-grep');
  const pinned = JSON.parse(fs.readFileSync(new URL('../tools/ast/package.json', import.meta.url), 'utf8')).dependencies['@ast-grep/cli'], ids = loadRules().filter(r => r.tool === 'ast-grep').map(r => r.id);
  assert.deepEqual([t.version, t.rules, t.open.n], [pinned, ids, 1]); assert.ok(ids.length > 1);
  assert.deepEqual([t.levels.BLOCK.includes('K2'), t.levels.WARN.includes('K19'), t.levels.shadow.includes('T4')], [true, true, true]);
  const li = slopPage({ sub: 'rules', rules: { rows: [], n: 0, linters: v } }).split('id="slop-lint-ast-grep"')[1].split('id="slop-lint-gitleaks"')[0].replace(/<[^>]+>/g, '');
  assert.match(li, new RegExp(`ast-grep ${pinned.replaceAll('.', '\\.')} \\(tools/ast, lock [0-9a-f]{8} · rules ${ids.join(', ')}\\)`));
});

test('lintersView (S2): a could-not-run row lands under its tool with its why; its other findings count per rule; a rule that runs no tool stays out', () => {
  const t = lintersView(ROWS()).tools[0];
  assert.deepEqual(t.could_not_run, [{ id: 'S-f3', rule: 'LJ', why: 'the eslint install failed (no network)', branch: 'norn/a/demo' }]);
  assert.equal(t.open.n, 2);
  assert.deepEqual(t.open.by, { 'no-console': 2 });
  assert.deepEqual(t.open.ids, ['S-f1', 'S-f2']);
});

test('guard view + Rules part (S3): the rules part carries linters (routes/slop.mjs ruleRows makes them, with the rule table); the page renders it in the Rules view; four views', () => {
  const g = { ...guardView(ROWS()), linters: lintersView(ROWS()), project: 'demo' };
  const P = guardPart(g, 'rules');
  assert.deepEqual(P.rules.linters, g.linters);
  assert.equal(GUARD_SUBS.length, 4);
  const html = slopPage({ ...guardSummary(g), sub: 'rules', rules: P.rules });
  const sec = html.slice(html.indexOf('id="slop-linters"'));
  assert.ok(html.includes('id="slop-linters"'), 'the Linters section');
  assert.match(sec, /<h2>Linters/);
  assert.match(sec, /eslint 10\.15\.0/);
  assert.match(sec, /tools\/lint/);
  assert.match(sec, /BLOCK[\s\S]*no-unused-vars/);
  assert.match(sec, /shadow[\s\S]*every other rule/);
  assert.match(sec, /2 open/);
  assert.match(sec, /could not run: 1/);
  assert.match(sec, /the eslint install failed \(no network\)/);
  assert.doesNotMatch(html, /="linters"/, 'no fifth view');
});
