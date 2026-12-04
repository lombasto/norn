// doc-findings-view S2: every finding records its places (all its lines, home first) and nothing else names a file or a line. Pins five
// ids of the 3 December scans (they must not move), check 19 on 30 lines, two copies of a rule in one file, `norn migrate --places` on
// old-form stores (twice: the second run changes nothing), and a grep: no producer or reader of the old form is left.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { advisory, placeOf, storedFindings } from '../engine/lib/advisory.mjs';
import { staticChecks } from '../engine/lib/instrchecks.mjs';
import { ruleLedger } from '../engine/lib/rules.mjs';
import { migratePlaces } from '../engine/lib/migrate.mjs';
import { fixerBrief, briefRows } from '../engine/lib/fixer.mjs';

after(cleanTmp);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const fwd = p => p.replace(/\\/g, '/');
const FIX = { tier: 'card', action: 'x', kind: 'drafts' };
// the scans' paths under a neutral home C:/u (the repo is public: no user name, layout.test.mjs; no home path, lint.test.mjs); each
// pinned id is what the old hash, sha1 of phase|key|path|line|subject, gave these paths
const MEM = 'C:/u/.claude/projects/c--u-Documents-Github-norn-public/memory', NP = 'C:/u/Documents/Github/norn-public';
const RULES_MD = 'C:/u/.norn/projects/norn/rules/RULES.md';

test('five ids of the 3 December scans do not move: the id hashes the first place as it hashed path (+ line without a subject)', () => {
  const instr = (check, file, line, why, also = []) => advisory({ phase: 'P1', check, key: `instr-c${check}`, severity: 'medium', surface: 's', places: [placeOf(file, line), ...also], why, source: 's', subject: `${file.toLowerCase()}|${why.replace(/\d+/g, '#')}`, fix: FIX }).id;
  assert.equal(instr(6, `${MEM}/no-compat-shims.md`, 11, `restates AGENTS.md:7 (${NP}/AGENTS.md)`, [placeOf(`${NP}/AGENTS.md`, 7)]), 'A-d56d6187d6');
  assert.equal(instr(16, RULES_MD, 5, '2 history line(s) in an always-loaded file (dates, run ids, "was X", "no longer"): l.5, 12', [placeOf(RULES_MD, 12)]), 'A-cf433e3eac');
  assert.equal(instr(19, `${MEM}/MEMORY.md`, 2, '1 "never" line(s) name no hook, deny rule, test or gate: l.2'), 'A-f971a8555a');
  assert.equal(instr(11, `${NP}/CLAUDE.md`, 1, 'CLAUDE.md beside AGENTS.md, both hand-written, no import: two sources', [placeOf(`${NP}/AGENTS.md`)]), 'A-a7db4f6e1d');
  assert.equal(advisory({ phase: 'P5', check: 20, key: 'never-read', severity: 'low', surface: 's', places: [placeOf(`${MEM}/api-billing-no-weekly-limit.md`)], why: 'w', source: 's', fix: FIX }).id, 'A-1cddb82ffa');
});

test('the record: places only (no path / line / other); an item with a file is refused; a stored old-form finding names the migration', () => {
  const a = advisory({ key: 'k', severity: 'low', surface: 's', places: [placeOf('C:/r/A.md', 3, 5), { record: 'DIR-4' }], why: 'w', source: 's', fix: FIX });
  assert.deepEqual(a.places, [{ file: 'C:/r/A.md', line: 3, end: 5 }, { record: 'DIR-4' }]);
  for (const k of ['path', 'line', 'other']) assert.ok(!(k in a), k);
  assert.throws(() => advisory({ key: 'k', severity: 'low', surface: 's', places: [], why: 'w', source: 's', items: [{ path: 'C:/x', text: 'a copy' }], fix: FIX }), /quoted texts only/);
  assert.throws(() => storedFindings([{ id: 'A-1', path: 'C:/x', line: 2 }], 'rules.json'), /norn migrate --places/);
  assert.deepEqual(placeOf('records:DIR-43'), { record: 'DIR-43' });
});

test('check 19 on 30 "never" lines gives 30 places, the why keeps the count and lists no line', () => {
  const dir = mkTmp('meta-places-'), f = w(path.join(dir, 'CLAUDE.md'), ['# Rules', ...Array.from({ length: 30 }, (_, i) => `- Never do thing ${i + 1} in the tree.`), ''].join('\n'));
  const rows = [{ id: 'f1', path: f, kind: 'repo', name: 'CLAUDE.md', exists: true, chars: fs.statSync(f).size, loads: [{ class: 'session' }] }];
  const c19 = staticChecks(rows, { project: { root: dir } }).find(x => x.check === 19);
  assert.equal(c19.places.length, 30);
  assert.deepEqual(c19.places.map(p => p.line), Array.from({ length: 30 }, (_, i) => i + 2));
  assert.ok(c19.places.every(p => p.file === fwd(f)));
  assert.match(c19.why, /^30 "never" line\(s\)/);
  assert.doesNotMatch(c19.why, /l\.\d/);
});

test('two copies of a rule in one file are two places of the several-homes finding, home first', () => {
  const dir = mkTmp('meta-places-'), RULE = 'Never push a branch to main without the owner reading the diff first';
  const a = w(path.join(dir, 'AGENTS.md'), `# A\n- ${RULE}.\n`), b = w(path.join(dir, 'docs', 'RULES.md'), `# B\n- ${RULE}.\n\nOther text.\n\n- ${RULE}.\n`);
  const rows = [a, b].map((p, i) => ({ id: `r${i}`, path: p, kind: 'repo', name: path.basename(p), exists: true, chars: fs.statSync(p).size }));
  const sev = ruleLedger(rows, { tracked: () => true }).advisories.find(x => x.key === 'rule-several-homes');
  assert.ok(sev, 'the several-homes finding');
  assert.deepEqual(sev.places.map(p => [path.basename(p.file), p.line, p.note]), [['AGENTS.md', 2, 'home'], ['RULES.md', 2, 'copy'], ['RULES.md', 6, 'copy']]);
  assert.match(sev.why, /in 3 places/);
  assert.ok(!sev.items, 'no copy is an item any more');
});

test('the fixer brief keeps file: path:line for the first place and adds also at: with every other place', () => {
  const t = fixerBrief({ project: 'p', dir: 'DIR-1', dec: 'DEC-1', root: 'C:/r', readFile: () => null,
    rows: [{ id: 'A-1', key: 'k', places: [placeOf('C:/r/CLAUDE.md', 19), placeOf('C:/r/docs/RULES.md', 7, 9), { record: 'DIR-4' }], why: 'same rule', action: 'fold' }] });
  assert.match(t, /^- id: A-1\n {2}file: CLAUDE\.md:19\n {2}also at: docs\/RULES\.md:7-9, DIR-4$/m);
  assert.deepEqual(briefRows(t), [{ id: 'A-1', file: 'CLAUDE.md', line: 19 }]);
});

test('norn migrate --places rewrites the old-form stores, deletes the scan cache; a second run changes nothing', () => {
  const state = mkTmp('meta-places-st-');
  w(path.join(state, 'instructions', 'rules.json'), JSON.stringify({ at: 'x', rules: {}, retired: {}, cards: [{ id: 'A-c', key: 'rule-repeated', path: 'records:DIR-9', line: null, items: [{ text: 'DIR-3: said' }] }] }));
  w(path.join(state, 'tests', 'advisories.json'), JSON.stringify({ at: 'x', list: [{ id: 'A-t', key: 'tests-copy-paste', path: 'tests/a.test.mjs', line: null, items: [{ line: 4, text: 'same as tests/b.test.mjs' }] }] }));
  w(path.join(state, 'fixer', 'DIR-7.findings.json'), JSON.stringify({ directive: 'DIR-7', rows: [{ id: 'A-f', key: 'k', path: 'C:/r/M.md', line: 11, other: 'C:/r/AGENTS.md' }] }));
  w(path.join(state, 'instructions-view.json'), '{}');
  const items = { 'DIR-7': { id: 'DIR-7', kind: 'directive', state: 'active', data: { fixall: 'DEC-1' } } };
  const one = migratePlaces(state, { items });
  assert.equal(one.reduce((n, x) => n + x.changed, 0), 3);
  assert.ok(!fs.existsSync(path.join(state, 'instructions-view.json')));
  const rd = f => JSON.parse(fs.readFileSync(path.join(state, f), 'utf8'));
  assert.deepEqual(rd('instructions/rules.json').cards[0].places, [{ record: 'DIR-9' }]);
  assert.deepEqual(rd('instructions/rules.json').cards[0].items, [{ text: 'DIR-3: said' }]);
  assert.deepEqual(rd('tests/advisories.json').list[0].places, [{ file: 'tests/a.test.mjs', line: null }, { file: 'tests/a.test.mjs', line: 4 }]);
  const row = rd('fixer/DIR-7.findings.json').rows[0];
  assert.deepEqual(row.places, [{ file: 'C:/r/M.md', line: 11 }, { file: 'C:/r/AGENTS.md', line: null }]);
  for (const k of ['path', 'line', 'other']) assert.ok(!(k in row), k);
  const before = ['instructions/rules.json', 'tests/advisories.json', 'fixer/DIR-7.findings.json'].map(f => fs.readFileSync(path.join(state, f), 'utf8'));
  const two = migratePlaces(state, { items });
  assert.equal(two.reduce((n, x) => n + x.changed, 0), 0);
  assert.deepEqual(['instructions/rules.json', 'tests/advisories.json', 'fixer/DIR-7.findings.json'].map(f => fs.readFileSync(path.join(state, f), 'utf8')), before);
  storedFindings(rd('fixer/DIR-7.findings.json').rows, 'DIR-7.findings.json');
});

test('no producer passes path / line / other to advisory(), and no reader reads .other or items[].path', () => {
  // the producers and readers of findings (migrate.mjs reads the old form on purpose: it rewrites it)
  const files = ['lib/advisory.mjs', 'lib/instrchecks.mjs', 'lib/rules.mjs', 'lib/readev.mjs', 'lib/audit.mjs', 'lib/testscli.mjs', 'lib/instructions.mjs', 'lib/guardview.mjs', 'lib/fixer.mjs', 'lib/mcp.mjs',
    'dash/server.mjs', 'dash/docparts.mjs', 'dash/insparts.mjs', 'dash/guardparts.mjs', 'dash/cards.mjs', 'dash/cells.mjs', 'dash/pages/docs.mjs', 'dash/pages/slop.mjs', 'dash/pages/context.mjs', 'dash/pages/tests.mjs']
    .map(f => [f, fs.readFileSync(path.join(ROOT, 'engine', f), 'utf8')]);
  for (const [f, t] of files) {
    for (const m of t.matchAll(/advisory\(\{[^;]*?\}\)/gs)) assert.doesNotMatch(m[0].slice(0, 400), /\b(?:path|line|other):/, `${f}: advisory() with path / line / other`);
    assert.doesNotMatch(t, /\.other\b(?!\s*=)/, `${f}: reads .other`);
    // an item's path: items[i].path, or a callback over items reading its argument's .path (not `{ items, file: r.path }`)
    if (f !== 'lib/advisory.mjs') assert.doesNotMatch(t, /items\??\.?\[\w*\]\??\.path\b|items\??\.\w+\(\s*\(?(\w+)\)?\s*=>[^;\n]{0,60}\b\1\??\.path\b/, `${f}: reads items[].path`);   // advisory() refuses such an item
  }
});
