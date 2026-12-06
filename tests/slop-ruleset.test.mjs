// slop-rules-ui S1 (RM-39): the rule list, read-only. One function (check.mjs ruleTable) lists every rule of a project, a disabled one
// too, with its source, its level built-in / here / on the PR job and what the patch changes; `norn slop rules` and Slop > Rules print
// the same rows. Temp dirs (mkTmp) and the shared dash fixture; the 390 px row is a page test (CI).
// reads: engine/bin/cmd/libs.mjs, engine/lib/slop/cli.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRules, ruleTable, KIND_PARAMS, PROJECT_KINDS, RULES_DIR } from '../engine/lib/slop/check.mjs';
import { slopCmd } from '../engine/lib/slop/cli.mjs';
import { hostWrite } from '../engine/lib/slop/host.mjs';
import { record } from '../engine/lib/records.mjs';
import { guardPart, guardSummary } from '../engine/dash/guardparts.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { SUB_CAP } from '../engine/dash/subviews.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), PROJ = path.join(HERE, 'fixtures', 'slop-project'), NORN = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const byId = rows => new Map(rows.map(r => [r.id, r]));
// the fixture's rule folder copied into a project folder (dash fixture: <root>/projects)
const withRules = dir => { fs.cpSync(path.join(PROJ, 'rules'), path.join(dir, 'rules'), { recursive: true }); return dir; };

test('row 1: on the fixture project every built-in and both P- rules are rows, each with its source', () => {
  const rows = ruleTable({ projectDir: PROJ }), built = loadRules().map(r => r.id);
  assert.deepEqual(rows.map(r => r.id), [...built, 'P-hide', 'P-retired'], 'built-ins in file order, then the project rules');
  for (const r of rows) assert.equal(r.source, r.id.startsWith('P-') ? 'project' : 'built-in', r.id);
  const hide = byId(rows).get('P-hide');
  assert.deepEqual([hide.kind, hide.level, hide.pr, hide.holds], ['ast', 'BLOCK', null, 'this machine'], 'a project rule never runs on the PR job');
  assert.equal(hide.levels, 'BLOCK here, not on the PR job');
  assert.deepEqual(hide.params, KIND_PARAMS.ast, 'the parameters its kind lets a project patch');
  const k1 = byId(rows).get('K1');
  assert.deepEqual([k1.patch, k1.pr, k1.levels, k1.holds], [[], k1.level, k1.level, 'every check'], 'an unpatched built-in is the same everywhere');
  assert.equal(ruleTable().length, built.length, 'no project folder: the built-ins');
});

test('row 2: a rule the patch relevels shows both levels and names the patch as the cause', () => {
  const k16 = byId(ruleTable({ projectDir: PROJ })).get('K16');
  assert.deepEqual([k16.base, k16.level, k16.pr, k16.patch, k16.holds], ['BLOCK', 'WARN', 'BLOCK', ['level'], 'this machine']);
  assert.equal(k16.levels, 'BLOCK built-in, WARN here, BLOCK on the PR job');
  const k12 = byId(ruleTable({ projectDir: PROJ })).get('K12');
  assert.deepEqual(k12.patch, ['exclude'], 'a parameter the patch sets is named by its key');
  const k22 = byId(ruleTable({ projectDir: PROJ })).get('K22');
  assert.deepEqual([k22.state, k22.patch], ['watch', ['shadow']]);
  assert.match(k22.levels, /^BLOCK built-in, BLOCK watch here, BLOCK on the PR job$/);
});

test('row 3: a rule the patch disables is a row that says off', () => {
  const k11 = byId(ruleTable({ projectDir: PROJ })).get('K11');
  assert.ok(k11, 'K11 is a row (effectiveRules drops it)');
  assert.deepEqual([k11.state, k11.patch, k11.levels], ['off', ['enabled'], 'BLOCK built-in, off here, BLOCK on the PR job']);
});

test('the 30-day counts: new findings (distinct, by rule and its sub-rules) and the waivers in force', () => {
  const now = Date.parse('2026-12-06T09:00:00Z'), day = d => new Date(now - d * 864e5).toISOString();
  const f = (rule, fp, extra = {}) => ({ rule, level: 'BLOCK', file: 'a.mjs', line: 1, msg: 'm', snippet: 's', fp, new: true, ...extra });
  const checks = [{ at: day(40), findings: [f('K16', 'old')] }, { at: day(3), findings: [f('K16', 'a'), f('K16', 'b'), f('LJ/no-console', 'c'), f('K1', 'x', { unrun: true })] }, { at: day(1), findings: [f('K16', 'a')] }];
  const rows = byId(ruleTable({ projectDir: PROJ, checks, waivers: [{ id: 'WVR-1', kind: 'waiver', state: 'active', data: { rule: 'K16', scope: 'tools/**' } }], now }));
  assert.deepEqual([rows.get('K16').found, rows.get('K16').waivers], [2, 1], 'a and b in 30 days; the 40-day-old one is out; a twice is one');
  assert.equal(rows.get('LJ').found, 1, 'a sub-rule finding counts for its rule');
  assert.equal(rows.get('K1').found, 0, 'a could-not-run finding is no finding of the code');
});

test('row 4: `norn slop rules --json` and the Rules part of /api/guard hold the same rows; the text names each patch', async () => {
  const f = await fixture();
  try {
    withRules(f.pa.project_dir);
    hostWrite(f.pa.state, { type: 'check', branch: 'feat/x', base: 'b'.repeat(40), head: 'h'.repeat(40), hash: 'x', blocks: [], findings: [{ rule: 'K16', level: 'WARN', file: 'a.mjs', line: 1, msg: 'm', snippet: 's', fp: 'f'.repeat(16), new: true }] });
    record(f.pa.state, { kind: 'waiver', ev: 'create', by: 'owner', data: { rule: 'K16', scope: 'tools/**', why: 'a generated folder' } });
    let out = ''; const where = () => ({ project: f.pa, state: f.pa.state });
    assert.equal(slopCmd(['rules', '--json'], { out: s => { out += s; }, err: s => assert.fail(s), where }), 0);
    const cli = JSON.parse(out), part = (await f.get('/api/guard?project=kestrel&part=rules')).data.rules;
    assert.ok(Array.isArray(part.table) && part.table.length > 30, 'the part carries the rule table');
    assert.deepEqual(part.table, cli.rows, 'the same rows');
    assert.deepEqual([byId(cli.rows).get('K16').found, byId(cli.rows).get('K16').waivers], [1, 1], 'the stored check and the waiver record');
    let text = ''; slopCmd(['rules'], { out: s => { text += s + '\n'; }, err: s => assert.fail(s), where });
    assert.match(text, /^K16 +WARN +BLOCK built-in, WARN here, BLOCK on the PR job · patch: level/m);
    assert.match(text, /^K11 +off +BLOCK built-in, off here, BLOCK on the PR job · patch: enabled/m);
    assert.match(text, /^P-hide +BLOCK +BLOCK here, not on the PR job/m);
    assert.match(text, /slop rules: \d+ rules \(\d+ built-in, 2 project\), 4 patched \(K11 K12 K16 K22\), 1 off/);
  } finally { await f.done(); }
});

test('row 4b: the CLI itself: norn slop rules --project <file> lists the project folder beside that project.json; --help prints the usage', () => {
  const root = mkTmp('slop-ruleset-cli-'), dir = withRules(path.join(root, 'projects', 'kestrel')), file = path.join(dir, 'project.json');
  fs.mkdirSync(path.join(root, 'repo'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ schema: 1, name: 'kestrel', title: 'k', root: path.join(root, 'repo').split(path.sep).join('/'), ledger: '${root}/L.md', policy: {} }));
  const env = { ...process.env, META_ROOT: root }; delete env.META_STATE; delete env.META_PROJECT;
  const r = spawnSync(process.execPath, [NORN, 'slop', 'rules', '--json', '--project', file], { env, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const rows = JSON.parse(r.stdout).rows;
  assert.deepEqual(rows.filter(x => x.source === 'project').map(x => x.id), ['P-hide', 'P-retired']);
  const h = spawnSync(process.execPath, [NORN, 'slop', '--help'], { env, encoding: 'utf8', windowsHide: true });
  assert.match(h.stdout, /^usage: norn slop check .*\| rules \[--json\]/);
});

test('row 5: the "In a project rule?" column of rules/README.md equals PROJECT_KINDS, and names every kind', () => {
  const md = fs.readFileSync(path.join(RULES_DIR, 'README.md'), 'utf8'), table = md.slice(md.indexOf('| Kind | Parameters | In a project rule? |'));
  const rows = table.split('\n').slice(2).filter(l => l.startsWith('| `')).map(l => { const c = l.split(' | '); return { kinds: [...c[0].matchAll(/`([\w-]+)`/g)].map(m => m[1]), yes: c.at(-1).trim().replace(/ \|$/, '') }; });
  const yes = rows.filter(r => r.yes === 'yes').flatMap(r => r.kinds).sort(), named = rows.flatMap(r => r.kinds);
  assert.ok(rows.every(r => ['yes', 'no'].includes(r.yes)), 'each row says yes or no');
  assert.deepEqual(yes, [...PROJECT_KINDS].sort());
  assert.deepEqual(Object.keys(KIND_PARAMS).filter(k => !named.includes(k)), [], 'every kind is a row');
});

// a rules part as the route answers it: two rows of the table, the model one with its thumbs
const tablePart = () => ({ ledger: null, rows: [], n: 0, linters: null, table: [
  { id: 'K11', title: 'a new compatibility shim', kind: 'pattern', source: 'built-in', level: 'WARN', base: 'BLOCK', state: 'on', patch: ['level'], params: KIND_PARAMS.pattern, pr: 'BLOCK', holds: 'this machine', levels: 'BLOCK built-in, WARN here, BLOCK on the PR job', found: 3, waivers: 1 },
  { id: 'M1', title: 'a catch that hides a failure', kind: 'model', source: 'built-in', level: 'WARN', base: 'WARN', state: 'watch', patch: [], params: KIND_PARAMS.model, pr: 'WARN watch', holds: 'every check', levels: 'WARN watch', found: 0, waivers: 0, precision: { rated: 20, up: 18, precision: 0.9, suggest: 'BLOCK' } }] });

test('row 6: Slop > Rules shows the table; the second-voice card is gone, its numbers are in the model rows', () => {
  const html = renderTab('slop', { project: 'kestrel', counts: {}, labels: {}, sub: 'rules', limit: SUB_CAP, rules: tablePart(), parts_loading: false }, { project: 'kestrel' });
  assert.match(html, /id="slop-ruletable"/);
  assert.ok(!html.includes('id="slop-voice"'), 'no second-voice card');
  const k11 = html.slice(html.indexOf('id="slop-rule-K11"'), html.indexOf('id="slop-rule-M1"'));
  assert.match(k11, /BLOCK built-in, WARN here, BLOCK on the PR job/);
  assert.match(k11, /patch: level/);
  assert.match(k11, /3 new in 30 d/); assert.match(k11, /1 waiver/);
  const m1 = html.slice(html.indexOf('id="slop-rule-M1"'));
  assert.match(m1.slice(0, m1.indexOf('</tr>')), /90 % <span class="mute small">\(18 of 20\)<\/span>[^]*may go to BLOCK/);
  assert.equal(guardPart({ rows: [], table: tablePart().table }, 'rules').rules.table.length, 2, 'the part carries the table');
  assert.equal(guardSummary({ rows: [] }).counts.rules, 0);
});

test('row 6b: at 390 px Slop > Rules does not scroll sideways', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(); let pg;
  try {
    withRules(f.pa.project_dir);
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=slop&sub=rules`);
    assert.ok(await pg.until(`!!document.querySelector('#slop-ruletable #slop-rule-K11')`, 60000), 'the table painted');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on a phone');
  } finally { await pg?.close(); await f.done(); }
});
