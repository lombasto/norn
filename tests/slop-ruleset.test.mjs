// slop-rules-ui S1 (RM-39): the rule list, read-only. One function (check.mjs ruleTable) lists every rule of a project, a disabled one
// too, with its source, its level built-in / here / on the PR job and what the patch changes; `norn slop rules` and Slop > Rules print
// the same rows. Temp dirs (mkTmp) and the shared dash fixture; the 390 px row is a page test (CI).
// S2 (the switch): one writer of overrides.json (overridePlan), the decision first; the route, the record's role check and the CLI verb.
// S4 (the published copy, slop-rules.json): read at the merge base with no project folder, K29, the list's differs mark, the writer.
// reads: engine/bin/cmd/libs.mjs, engine/lib/slop/cli.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRules, ruleTable, overridePlan, slopCheck, KIND_PARAMS, PROJECT_KINDS, RULES_DIR } from '../engine/lib/slop/check.mjs';
import { slopCmd } from '../engine/lib/slop/cli.mjs';
import { checkBranch } from '../engine/lib/slop/runend.mjs';
import { renderRulesCopy, parseRulesCopy } from '../engine/lib/slop/waivers.mjs';
import { NO_TOOL } from './helpers/slop.mjs';
import { hostWrite } from '../engine/lib/slop/host.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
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
  assert.equal(k22.levels, 'BLOCK (watch in ts, py, rs) built-in, BLOCK watch here, BLOCK (watch in ts, py, rs) on the PR job');
});

test('row 2b: a rule that gives its kinds of finding levels of their own says them: short beside the id, by name in the longer line', () => {
  const rows = byId(ruleTable()), pick = id => { const r = rows.get(id); return [r.level, r.base, r.pr, r.levels]; }, all = w => [w, w, w, w];
  assert.deepEqual(pick('LR'), all('BLOCK (no-evidence WARN)'));
  // 24 December: ten rules read BLOCK alone in a project of Python and Rust, whose files they only watch
  const k4 = 'BLOCK (tests-only export WARN, watch in py, rs, ts)'; assert.deepEqual(pick('K4'), ['BLOCK (tests-only export WARN)', 'BLOCK (tests-only export WARN)', k4, k4]);
  assert.deepEqual([pick('K2'), pick('K19')], ['BLOCK', 'WARN'].map(l => [l, l, `${l} (watch in py, rs, ts)`, `${l} (watch in py, rs, ts)`]), 'at any level: the door and the merge\'s report leave out what a rule only watches');
  assert.deepEqual(pick('LJ').slice(0, 3), all('WARN (8 kinds BLOCK)').slice(1));
  assert.match(rows.get('LJ').levels, /^WARN \(no-unused-vars, .*no-console, .*parse, config-changed BLOCK\)$/);
  const line = (id, patch, copy = null) => { const d = mkTmp('slop-2b-'); putIn(d, { 'rules/slop/overrides.json': JSON.stringify({ [id]: patch }) }); return byId(ruleTable({ projectDir: d, copy })).get(id).levels; };
  assert.equal(line('LR', { level: 'WARN' }), 'BLOCK (no-evidence WARN) built-in, WARN here, BLOCK (no-evidence WARN) on the PR job');
  assert.equal(line('LR', { level: 'WARN' }, renderRulesCopy({ LR: { level: 'WARN' } }, {})), 'BLOCK (no-evidence WARN) built-in, WARN here, WARN on the PR job', 'the published copy carries it');
  assert.equal(line('K4', { level: 'TREND' }), `${k4} built-in, TREND (watch in py, rs, ts) here, ${k4} on the PR job`, 'an export only tests use too');
  assert.equal(line('K4', { shadow: true }), `${k4} built-in, BLOCK (tests-only export WARN) watch here, ${k4} on the PR job`);
  assert.equal(line('K2', { params: { shadow_langs: ['ts'] } }), 'BLOCK (watch in py, rs, ts) built-in, BLOCK (watch in ts) here, BLOCK (watch in py, rs, ts) on the PR job', 'two languages promoted here');
  assert.match(line('LJ', { level: 'WARN' }), /^WARN \(no-unused-vars, .*config-changed BLOCK\) built-in, WARN here, WARN \(8 kinds BLOCK\) on the PR job$/);
});

test('an entry of overrides.json written by hand with no parameters ("params": null) loads', () => {
  const dir = mkTmp('slop-null-'), rows = o => { fs.mkdirSync(path.join(dir, 'rules', 'slop'), { recursive: true }); fs.writeFileSync(ovFile(dir), JSON.stringify(o)); return byId(ruleTable({ projectDir: dir })); };
  assert.equal(rows({ K16: { level: 'BLOCK', params: null } }).get('K16').levels.split(' ')[0], 'BLOCK');
});

test('row 3: a rule the patch disables is a row that says off', () => {
  const k11 = byId(ruleTable({ projectDir: PROJ })).get('K11');
  assert.ok(k11, 'K11 is a row (effectiveRules drops it)');
  assert.deepEqual([k11.state, k11.patch, k11.levels], ['off', ['enabled'], 'BLOCK (watch in ts, py, rs) built-in, off here, BLOCK (watch in ts, py, rs) on the PR job']);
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
    assert.match(text, /^K11 +off +BLOCK \(watch in ts, py, rs\) built-in, off here, BLOCK \(watch in ts, py, rs\) on the PR job · patch: enabled/m);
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
  { id: 'K11', title: 'a new compatibility shim', kind: 'pattern', source: 'built-in', level: 'WARN', base: 'BLOCK', state: 'on', here: 'WARN', patch: ['level'], params: KIND_PARAMS.pattern, pr: 'BLOCK', holds: 'this machine', levels: 'BLOCK built-in, WARN here, BLOCK on the PR job', found: 3, waivers: 1 },
  { id: 'M1', title: 'a catch that hides a failure', kind: 'model', source: 'built-in', level: 'WARN', base: 'WARN', state: 'watch', here: 'WARN watch', patch: [], params: KIND_PARAMS.model, pr: 'WARN watch', holds: 'every check', levels: 'WARN watch', found: 0, waivers: 0, precision: { rated: 20, up: 18, precision: 0.9, suggest: 'BLOCK' } }] });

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

// ---------- slop-rules-ui S2: the switch - one writer (check.mjs overridePlan), one record (a decision of lane slop-rules) ----------
const ovFile = dir => path.join(dir, 'rules', 'slop', 'overrides.json');
const ovText = dir => (fs.existsSync(ovFile(dir)) ? fs.readFileSync(ovFile(dir), 'utf8') : null);
const K16_OUT = loadRules().find(r => r.id === 'K16').exclude;
const slopDecisions = state => Object.values(loadState(state).items).filter(i => i.kind === 'decision' && i.data?.lane === 'slop-rules');
// one POST of the switch on the dash fixture's project folder (a copy of tests/fixtures/slop-project's rules: K16 WARN, K11 off, K12 exclude, K22 watch)
async function switched(body, fn) {
  const f = await fixture();
  try { withRules(f.pa.project_dir); const before = ovText(f.pa.project_dir); const r = await f.post('/api/guarantor', { project: 'kestrel', why: 'the owner says so', ...body }); return await fn(r, { f, before, dir: f.pa.project_dir }); }
  finally { await f.done(); }
}

test('S2 row 1: a parameter the kind does not take is refused in the loader\'s own words; nothing written, no decision', () => switched({ id: 'K1', from: 'on', to: 'on', exclude: ['gen/**'] }, (r, { f, before, dir }) => {
  assert.equal(r.status, 400, JSON.stringify(r.data));
  assert.match(r.data.error, /overrides\.json K1: diff-check takes the params \(none\) \(not exclude\)/);
  assert.equal(ovText(dir), before, 'nothing written'); assert.deepEqual(slopDecisions(f.pa.state), [], 'no decision');
}));

test('S2 row 2: exclude as a string is refused at save, and the loader refuses it too', () => {
  const dir = withRules(mkTmp('slop-s2-str-'));
  assert.throws(() => overridePlan(dir, 'K12', { params: { exclude: 'gen/**' } }), /overrides\.json K12: exclude is a list of globs/);
  fs.writeFileSync(ovFile(dir), JSON.stringify({ K12: { params: { exclude: 'gen/**' } } }));
  assert.throws(() => ruleTable({ projectDir: dir }), /overrides\.json K12: exclude is a list of globs/, 'a hand-written string no longer loads to fail inside every check');
});

test('S2 row 3: a patch that makes the rule miss its own fixture\'s hit is refused, naming the file', () => {
  const dir = withRules(mkTmp('slop-s2-fx-')), before = ovText(dir);
  assert.throws(() => overridePlan(dir, 'K12', { params: { exclude: ['src/**'] } }), e => /overrides\.json K12: with this patch the rule misses its own fixture: hit src\/a\.mjs, src\/b\.ts, src\/c\.rs finds nothing/.test(e.message) && e.message.includes(ovFile(dir).split(path.sep).join('/')));
  assert.equal(ovText(dir), before);
  const ok = overridePlan(dir, 'K12', { params: { exclude: ['**/vendor/**', '**/third_party/**', 'gen/**'] } });
  assert.deepEqual(JSON.parse(ok.after).K12, { params: { exclude: ['**/vendor/**', '**/third_party/**', 'gen/**'] } }, 'an exclude that keeps the fixture passes');
});

test('S2 row 4: the page\'s from is stale: 409, nothing written', () => switched({ id: 'K16', from: 'watch', to: 'on', why: 'w' }, async (r, { f, before, dir }) => {
  assert.equal(r.status, 409, JSON.stringify(r.data)); assert.match(r.data.error, /K16 is on now, not watch: reload/);
  const lv = await f.post('/api/guarantor', { project: 'kestrel', id: 'K16', from: 'on', was: 'BLOCK', to: 'on', level: 'TREND', why: 'w' });
  assert.equal(lv.status, 409); assert.match(lv.data.error, /K16 is WARN now, not BLOCK: reload/);
  const same = await f.post('/api/guarantor', { project: 'kestrel', id: 'K16', from: 'on', to: 'on', level: 'WARN', why: 'w' });
  assert.equal(same.status, 409); assert.match(same.data.error, /K16 is WARN already/);
  assert.equal(ovText(dir), before); assert.deepEqual(slopDecisions(f.pa.state), []);
}));

test('S2 row 5: the decision holds before and after; the file\'s new text is exactly after; the list shows the new state', () => switched({ id: 'K16', from: 'on', was: 'WARN', to: 'watch', level: 'BLOCK', why: 'K16 back to the built-in level, watching' }, async (r, { f, before, dir }) => {
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [d] = slopDecisions(f.pa.state), s = d.data.slop_rule;
  assert.deepEqual([d.id, d.by, d.data.question, d.data.choice], [r.data.decision, 'dashboard', 'slop rule K16', 'WARN -> BLOCK watch']);
  assert.deepEqual([s.id, s.from, s.to], ['K16', { state: 'on', level: 'WARN', exclude: K16_OUT }, { state: 'watch', level: 'BLOCK', exclude: K16_OUT }], 'the paths the rule leaves out, its file\'s own list too');
  assert.equal(s.before, before); assert.equal(ovText(dir), s.after, 'the file is exactly after');
  assert.deepEqual(JSON.parse(s.after).K16, { shadow: true }, 'the level equals the file\'s: only the shadow stays in the patch');
  const row = byId(ruleTable({ projectDir: dir })).get('K16');
  assert.deepEqual([row.state, row.level, row.patch], ['watch', 'BLOCK', ['shadow']]);
  const back = await f.post('/api/guarantor', { project: 'kestrel', id: 'K16', from: 'watch', was: 'BLOCK', to: 'off', why: 'K16 off for a week' });
  assert.equal(back.status, 200, JSON.stringify(back.data)); assert.equal(byId(ruleTable({ projectDir: dir })).get('K16').state, 'off');
  assert.deepEqual(JSON.parse(ovText(dir)).K16, { enabled: false });
}));

test('S2 row 7: off, watch, a lower level or a new exclude from a role that is not the owner or the controller (the check-in) is refused by the record; tightening is not', () => {
  const state = mkTmp('slop-s2-rec-'), dec = (by, from, to) => () => record(state, { kind: 'decision', ev: 'create', by, data: { lane: 'slop-rules', question: 'slop rule K16', choice: 'x', why: 'w', slop_rule: { id: 'K16', from, to, before: null, after: '{}\n' } } });
  const on = { state: 'on', level: 'BLOCK', exclude: [] };
  for (const to of [{ ...on, state: 'off' }, { ...on, state: 'watch' }, { ...on, level: 'WARN' }, { ...on, exclude: ['gen/**'] }]) assert.throws(dec('checkin', on, to), /only the owner or the controller loosens a slop rule/, JSON.stringify(to));
  assert.doesNotThrow(dec('controller', on, { ...on, level: 'WARN' })); assert.doesNotThrow(dec('dashboard', on, { ...on, state: 'off' }));
  assert.doesNotThrow(dec('checkin', { ...on, level: 'WARN' }, on), 'BLOCK again: the check-in may (a worker writes no decision at all)');
  assert.doesNotThrow(dec('checkin', { ...on, exclude: ['gen/**'] }, on), 'fewer paths left out');
  assert.throws(dec('controller', on, { ...on, exclude: null }), /slop_rule\.to\.exclude must be the list of globs the rule leaves out/);
  assert.throws(dec('controller', on, { ...on, state: 'maybe' }), /slop_rule\.to\.state must be one of on \| watch \| off/);
});

// 24 December: "no list of the project's own" was compared, not the paths left out: a check-in could not take back what the project left out on top of the file's list
test('S2 row 7b: a check-in may have fewer paths left out than now, never more: the rule file\'s own list counts on both sides', () => {
  const dir = withRules(mkTmp('slop-s2-lists-')), state = mkTmp('slop-s2-lists-rec-'), own = ['**/vendor/**', '**/third_party/**'];
  const change = (id, now, exclude, by = 'checkin') => () => {
    fs.writeFileSync(ovFile(dir), JSON.stringify(now ? { [id]: { params: { exclude: now } } } : {}));
    const { from, to, before, after } = overridePlan(dir, id, { params: { exclude } });
    record(state, { kind: 'decision', ev: 'create', by, data: { lane: 'slop-rules', question: `slop rule ${id}`, choice: 'x', why: 'w', slop_rule: { id, from, to, before, after } } });
  };
  assert.deepEqual(loadRules().filter(r => ['K2', 'T3'].includes(r.id)).map(r => [r.id, r.exclude ?? null]), [['K2', own], ['T3', null]]);
  assert.doesNotThrow(change('T3', ['gen/**'], null), 'the file leaves nothing out: gen/ is read again');
  assert.doesNotThrow(change('K2', [...own, 'gen/**'], null), 'back to the file\'s two folders: gen/ is read again');
  assert.doesNotThrow(change('K2', null, []), 'nothing left out any more');
  for (const list of [null, own]) assert.throws(change('K2', [], list), /may not take K2 from on BLOCK to on BLOCK with exclude \*\*\/vendor\/\*\*, \*\*\/third_party\/\*\*;/, 'the file\'s two folders are left out again');
  assert.throws(change('T3', null, ['gen/**']), /with exclude gen\/\*\*;/); assert.doesNotThrow(change('K2', [], null, 'controller'));
});

test('S2: norn slop rule <id> is the controller\'s path - the same check, a decision by --as, then the file', () => {
  const root = mkTmp('slop-s2-cli-'), dir = withRules(path.join(root, 'projects', 'kestrel')), file = path.join(dir, 'project.json');
  fs.mkdirSync(path.join(root, 'repo'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ schema: 1, name: 'kestrel', title: 'k', root: path.join(root, 'repo').split(path.sep).join('/'), ledger: '${root}/L.md', policy: {} }));
  const env = { ...process.env, META_ROOT: root }; delete env.META_STATE; delete env.META_PROJECT; delete env.META_ROLE;
  const norn = (...a) => spawnSync(process.execPath, [NORN, 'slop', 'rule', ...a, '--project', file], { env, encoding: 'utf8', windowsHide: true });
  const r = norn('K16', '--level', 'BLOCK', '--as', 'controller', '--why', 'back to its file');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /slop rule K16: WARN -> BLOCK \(DEC-[\w-]+\)/);
  assert.equal(JSON.parse(ovText(dir)).K16, undefined, 'the patch entry is gone: BLOCK is the file\'s level');
  const w = norn('K16', '--to', 'off', '--as', 'checkin', '--why', 'x');
  assert.equal(w.status, 2); assert.match(w.stderr, /only the owner or the controller loosens a slop rule/); assert.equal(JSON.parse(ovText(dir)).K16, undefined, 'refused: nothing written');
  assert.match(norn('K16', '--level', 'WARN', '--as', 'controller').stderr, /--why is required/);
});

test('S2: a level set for a rule whose kinds have levels of their own is a change also when it is the word of its file; none is the way back, and only the owner or the controller may take either', () => {
  const root = mkTmp('slop-s2-kinds-'), dir = path.join(root, 'projects', 'kestrel'), state = path.join(root, 'state'), said = [];
  fs.mkdirSync(path.dirname(ovFile(dir)), { recursive: true }); fs.mkdirSync(state);
  const rule = (as, ...a) => slopCmd(['rule', ...a, '--as', as, '--why', 'w'], { env: {}, out: s => said.push(s), err: s => said.push(s), where: () => ({ project: { name: 'kestrel', project_dir: dir, root: null }, state }) });
  const last = () => said.at(-1), entry = id => JSON.parse(ovText(dir))[id], levels = () => { const s = slopDecisions(state).at(-1).data.slop_rule; return [s.from.level, s.to.level]; };
  assert.equal(rule('checkin', 'LR', '--level', 'WARN'), 2); assert.match(last(), /only the owner or the controller loosens a slop rule/, 'every clippy diagnostic from BLOCK to WARN');
  assert.equal(rule('controller', 'LR', '--level', 'WARN'), 0, last()); assert.match(last(), /^slop rule LR: BLOCK \(no-evidence WARN\) -> WARN \(DEC-/);
  assert.deepEqual([entry('LR'), levels()], [{ level: 'WARN' }, ['BLOCK', 'WARN']], 'the record holds the kind that loses most');
  assert.equal(rule('controller', 'LR', '--level', 'BLOCK'), 0, last()); assert.deepEqual(entry('LR'), { level: 'BLOCK' }, 'no-evidence too');
  assert.equal(rule('checkin', 'LR', '--level', 'none'), 2, 'back to its file: no-evidence from BLOCK to WARN');
  assert.equal(rule('checkin', 'LJ', '--params', '{"shadow_rules":["no-console","*"]}'), 2, 'a kind of finding that holds a merge put in watch'); assert.match(last(), /only the owner or the controller changes the parameters of a slop rule/);
  assert.equal(entry('LJ'), undefined, 'refused: nothing written'); assert.equal(rule('controller', 'LJ', '--params', '{"shadow_rules":["no-console","*"]}'), 0, last());
  assert.equal(rule('controller', 'LR', '--level', 'none'), 0, last()); assert.match(last(), /^slop rule LR: BLOCK -> BLOCK \(no-evidence WARN\) \(DEC-/);
  assert.equal(entry('LR'), undefined, 'the rule file\'s own levels: no entry');
  assert.equal(rule('controller', 'LS', '--level', 'WARN'), 0, last()); assert.equal(rule('controller', 'LS', '--level', 'BLOCK'), 0, last());
  assert.equal(entry('LS'), undefined, 'a rule whose kinds all have the level goes back by its name, as a plain rule does');
});

test('S2: each row of Slop > Rules carries its Change - the other states and levels on the switch act, what the row shows as from / was', async () => {
  const html = renderTab('slop', { project: 'kestrel', counts: {}, labels: {}, sub: 'rules', limit: SUB_CAP, rules: tablePart(), parts_loading: false }, { project: 'kestrel' });
  const k11 = html.slice(html.indexOf('id="slop-rule-K11"'), html.indexOf('id="slop-rule-M1"'));
  for (const [to, level] of [['watch'], ['off'], ['on', 'BLOCK'], ['on', 'TREND'], ['on', 'LIST']]) assert.match(k11, new RegExp(`data-act="slop-rule" data-id="K11" data-from="on" data-was="WARN" data-to="${to}"${level ? ` data-level="${level}"` : '>'}`));
  assert.doesNotMatch(k11, /data-to="on">|data-level="WARN"/, 'not the state or level it has');
  const { acts } = await import('../engine/dash/pages/slop-acts.mjs');
  assert.equal(typeof acts['slop-rule'], 'function', 'the act is in the page\'s acts table');
  // the real rows: LR's kinds have two levels, so both are a change; LP's have one; a level set here has a way back to the file's own levels
  const dir = mkTmp('slop-s2-page-'); putIn(dir, { 'rules/slop/overrides.json': JSON.stringify({ LJ: { level: 'WARN' }, K1: { level: 'WARN' } }) });
  const all = renderTab('slop', { project: 'kestrel', counts: {}, labels: {}, sub: 'rules', limit: SUB_CAP, rules: { ...tablePart(), table: ruleTable({ projectDir: dir }) }, parts_loading: false }, { project: 'kestrel' });
  const row = id => { const s = all.slice(all.indexOf(`id="slop-rule-${id}"`)); return s.slice(0, s.indexOf('</tr>')); }, offers = id => [...row(id).matchAll(/data-level="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(['LR', 'LP', 'K2', 'LJ', 'K1'].map(id => [id, ...offers(id)]), [['LR', 'BLOCK', 'WARN', 'TREND', 'LIST'], ['LP', 'WARN', 'TREND', 'LIST'], ['K2', 'WARN', 'TREND', 'LIST'], ['LJ', 'BLOCK', 'TREND', 'LIST', 'none'], ['K1', 'BLOCK', 'TREND', 'LIST']]);
  assert.match(row('LJ'), /data-level="none">the file&#39;s own levels</);
  assert.match(all, /Its level is the one its findings get; brackets name the kinds of finding with another level, and the languages in whose files it only watches\./, 'the table\'s help reads the brackets');
  assert.match(all, /A rule that is on and fails while it runs holds the merge whatever its level; a model rule does not, a growth rule only at BLOCK\./, 'as check.mjs couldNotRun');
  assert.deepEqual(['K2', 'LR'].map(id => row(id).replace(/<details[^]*/, '').replace(/^[^]*<\/td>/, '').replace(/<[^>]+>/g, '').trim()), ['BLOCK (watch in py, rs, ts)', 'BLOCK (no-evidence WARN)'], 'an unpatched row says its level once');
});

// ---------- slop-rules-ui S4: the published copy (slop-rules.json) - read at the merge base, guarded by K29, a row on the list ----------
const gitIn = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const putIn = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
// a repo: main = base files, feat/x = head files
function copyRepo(base, head, dir = mkTmp('slop-s4-repo-')) {
  gitIn(dir, 'init', '-q', '-b', 'main'); putIn(dir, base); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
  gitIn(dir, 'checkout', '-q', '-b', 'feat/x'); putIn(dir, head); gitIn(dir, 'add', '-A'); gitIn(dir, 'commit', '-q', '--allow-empty', '-m', 'head');
  return dir;
}
const rawRule = id => JSON.parse(fs.readFileSync(path.join(PROJ, 'rules', 'slop', `${id}.json`), 'utf8'));
const k29 = () => loadRules().filter(r => r.id === 'K29');
const slopDec = (state, id, after, by = 'controller') => record(state, { kind: 'decision', ev: 'create', by, data: { lane: 'slop-rules', question: `slop rule ${id}`, choice: 'x', why: 'w',
  slop_rule: { id, from: { state: 'on', level: 'BLOCK', exclude: [] }, to: { state: 'on', level: 'WARN', exclude: [] }, before: null, after } } });

test('S4 row 1: a check with no project folder runs the copy at the merge base - its patch and its P- rules; a branch\'s own copy does not count', () => {
  const copy = renderRulesCopy({ K1: { level: 'WARN' } }, { 'P-retired': rawRule('P-retired') }), head = { 'notes.txt': 'a line \n', 'docs/guide.md': '# Guide\n\nRun `oldtool stop`.\n' };
  const found = (repo, o = {}) => { const c = checkBranch({ repo, tool: NO_TOOL, machine: false, ...o }); return id => c.result.findings.filter(f => f.rule === id && f.new).map(f => f.level); };
  const pub = found(copyRepo({ 'slop-rules.json': copy, 'docs/guide.md': '# Guide\n' }, { ...head, 'slop-rules.json': renderRulesCopy({ K1: { enabled: false } }, {}) }));
  assert.deepEqual(pub('K1'), ['WARN'], 'the base copy relevels K1; the branch\'s copy (K1 off) is not read');
  assert.deepEqual(pub('P-retired'), ['BLOCK'], 'a P- rule of the copy runs with no project folder');
  const self = copyRepo({ 'docs/guide.md': '# Guide\n' }, { ...head, 'slop-rules.json': copy }), own = found(self);
  assert.deepEqual([own('K1'), own('P-retired')], [['BLOCK'], []], 'a copy the branch adds counts once it is on the merge base, not before');
  const lint = (run, side) => (run.tool === 'eslint' && side === 'head' ? JSON.stringify([{ filePath: 'a.mjs', messages: [{ ruleId: 'no-console', line: 1, column: 1, message: 'Unexpected console statement.' }] }]) : NO_TOOL(run));
  const lj = found(copyRepo({ 'slop-rules.json': renderRulesCopy({ LJ: { level: 'WARN' } }, {}), 'a.mjs': 'export {};\n' }, { 'a.mjs': 'console.log(1);\n' }), { tool: lint });
  assert.deepEqual(lj('LJ/no-console'), ['WARN'], 'a level in the copy is the level of every finding of its rule, one its file gives BLOCK too');
  const folder = found(self, { projectDir: PROJ });
  assert.deepEqual([folder('K1'), folder('P-retired')], [['BLOCK'], ['BLOCK']], 'with a project folder the folder is the source');
});

test('S4 row 2: K29 holds a branch that changes slop-rules.json with no decision of the same change; a decided entry passes', () => {
  const state = mkTmp('slop-s4-k29-');
  slopDec(state, 'K16', '{ "K16": { "level": "WARN" }, "K12": { "enabled": false } }\n');
  const repo = copyRepo({ 'slop-rules.json': renderRulesCopy({ K22: { shadow: true } }, {}) }, { 'slop-rules.json': renderRulesCopy({ K11: { enabled: false }, K16: { level: 'WARN' } }, { 'P-retired': rawRule('P-retired') }) });
  const held = st => slopCheck({ repo, base: 'main', rules: k29(), state: st, tool: NO_TOOL }).findings.filter(f => f.new).map(f => `${f.snippet} :${f.line}`).sort();
  assert.deepEqual(held(state), ['rule copy overrides/K11 :2', 'rule copy overrides/K22 :1', 'rule copy rules/P-retired :5'], 'K16 is backed by its decision; K11 added, K22 dropped and P-retired added are not');
  assert.deepEqual(held(null), ['rule copy overrides/K11 :2', 'rule copy overrides/K16 :3', 'rule copy overrides/K22 :1', 'rule copy rules/P-retired :5'], 'no state: every changed entry');
  assert.equal(slopCheck({ repo, base: 'main', rules: k29(), state, tool: NO_TOOL, machine: false }).findings.length, 0, 'machine: --ci does not run it');
  const same = copyRepo({ 'slop-rules.json': '{ "overrides": { "K16": { "level": "WARN" } }, "rules": {} }\n' }, { 'slop-rules.json': renderRulesCopy({ K16: { level: 'WARN' } }, {}) });
  assert.equal(slopCheck({ repo: same, base: 'main', rules: k29(), tool: NO_TOOL }).findings.length, 0, 'a new layout of the same entries is no change');
});

test('S4 row 3: the copy and the folder disagreeing is a row on norn slop rules - which rule differs, what the PR job runs', () => {
  const copy = renderRulesCopy({ K16: { level: 'WARN' }, K22: { shadow: true }, K12: { params: { exclude: ['**/vendor/**', 'gen/**'] } }, K2: { level: 'WARN' } }, { 'P-hide': rawRule('P-hide'), 'P-gone': { ...rawRule('P-retired'), id: 'P-gone' } });
  const rows = byId(ruleTable({ projectDir: PROJ, copy })), pick = id => { const r = rows.get(id); return [r.copy, r.pr, r.holds, r.levels]; };
  assert.deepEqual(pick('K16'), ['same', 'WARN', 'every check', 'BLOCK built-in, WARN here, WARN on the PR job'], 'the copy carries the patch: the PR job runs it too');
  assert.deepEqual(pick('K11').slice(0, 3), ['differs', 'BLOCK (watch in ts, py, rs)', 'this machine'], 'off in the folder, not in the copy');
  assert.equal(rows.get('K2').copy, 'differs'); assert.equal(rows.get('K2').pr, 'WARN (watch in py, rs, ts)'); assert.match(rows.get('K2').levels, /, WARN \(watch in py, rs, ts\) on the PR job$/);
  assert.deepEqual(pick('P-hide'), ['same', 'BLOCK', 'every check', 'BLOCK here, BLOCK on the PR job'], 'a P- rule in the copy runs on the PR job');
  assert.deepEqual(pick('P-retired'), ['differs', null, 'this machine', 'BLOCK here, not on the PR job']);
  assert.deepEqual([rows.get('P-gone').state, ...pick('P-gone')], ['off', 'differs', 'BLOCK', 'the PR job', 'not in the project folder, BLOCK on the PR job'], 'a P- rule only the copy has is a row');
  assert.equal(rows.get('K1').copy, 'same');
  assert.ok(ruleTable({ projectDir: PROJ }).every(r => r.copy === null), 'no copy: null on every row');
  // the CLI reads the copy at main's tip of the project's repo
  const repo = copyRepo({ 'slop-rules.json': copy }, {});
  let text = ''; assert.equal(slopCmd(['rules'], { out: s => { text += s + '\n'; }, err: s => assert.fail(s), where: () => ({ project: { name: 'k', project_dir: PROJ, root: repo }, state: null }) }), 0);
  assert.match(text, /^K11 +off +BLOCK \(watch in ts, py, rs\) built-in, off here, BLOCK \(watch in ts, py, rs\) on the PR job · patch: enabled .*· differs from slop-rules\.json at main$/m);
  assert.doesNotMatch(text.split('\n').find(l => l.startsWith('K16 ')), /differs/);
  assert.match(text, /the PR job runs slop-rules\.json at main; 4 differ from it \(K11 K2 P-retired P-gone\): they hold here until the copy's PR lands/);
});

test('S4 row 4: the one writer - overridePlan carries the copy beside the patch; norn slop rule writes both, and K29 passes the copy it wrote', () => {
  const root = mkTmp('slop-s4-w-'), dir = withRules(path.join(root, 'projects', 'kestrel')), repo = path.join(root, 'repo'), state = path.join(root, 'state'), fwd = p => p.split(path.sep).join('/');
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(state, { recursive: true }); gitIn(repo, 'init', '-q', '-b', 'main'); gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'root');
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ schema: 1, name: 'kestrel', title: 'k', root: fwd(repo), ledger: '${root}/L.md', policy: {} }));
  const s = overridePlan(dir, 'K16', { level: 'BLOCK' });
  assert.deepEqual([s.copy.file, s.copy.before, s.copy.changed], [fwd(path.join(repo, 'slop-rules.json')), null, true]);
  assert.deepEqual(parseRulesCopy(s.copy.after), { overrides: JSON.parse(s.after), rules: { 'P-hide': rawRule('P-hide'), 'P-retired': rawRule('P-retired') } }, 'the new patch and the P- files as written');
  assert.equal(overridePlan(withRules(mkTmp('slop-s4-bare-')), 'K16', { level: 'BLOCK' }).copy, null, 'no project.json: no repo, no copy');
  const err = []; gitIn(repo, 'checkout', '-q', '-b', 'feat/rules');
  assert.equal(slopCmd(['rule', 'K16', '--level', 'BLOCK', '--as', 'controller', '--why', 'K16 back to its file'], { env: {}, out: () => {}, err: e => err.push(e), where: () => ({ project: { name: 'kestrel', project_dir: dir, root: fwd(repo) }, state }) }), 0, err.join('\n'));
  assert.equal(fs.readFileSync(path.join(repo, 'slop-rules.json'), 'utf8'), s.copy.after, 'the CLI wrote the plan\'s copy');
  const again = () => slopCmd(['rule', 'K16', '--level', 'BLOCK', '--as', 'controller', '--why', 'publish'], { env: {}, out: () => {}, err: () => {}, where: () => ({ project: { name: 'kestrel', project_dir: dir, root: fwd(repo) }, state }) });
  const decs = slopDecisions(state).length;
  assert.equal(again(), 2, 'nothing changes and the copy is current: refused as before');
  fs.rmSync(path.join(repo, 'slop-rules.json')); assert.equal(again(), 0, 'nothing changes, the copy is behind: the copy alone');
  assert.equal(fs.readFileSync(path.join(repo, 'slop-rules.json'), 'utf8'), s.copy.after); assert.equal(slopDecisions(state).length, decs, 'no decision for a copy of the folder as it is');
  gitIn(repo, 'add', '-A'); gitIn(repo, 'commit', '-q', '-m', 'the copy');
  const held = () => slopCheck({ repo, base: 'main', rules: k29(), state, tool: NO_TOOL }).findings.filter(f => f.new).map(f => f.snippet).sort();
  assert.deepEqual(held(), ['rule copy overrides/K11', 'rule copy overrides/K12', 'rule copy overrides/K22', 'rule copy rules/P-hide', 'rule copy rules/P-retired'], 'the first copy carries entries no decision of this home made');
  const text = f => fs.readFileSync(path.join(dir, 'rules', 'slop', f), 'utf8');
  record(state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'slop-rules', question: 'slop rule files as found', choice: 'as found', why: 'the first run', store: 'found',
    rule_files: Object.fromEntries(['overrides.json', 'P-hide.json', 'P-retired.json'].map(f => [f, { before: null, after: text(f) }])) } });
  assert.deepEqual(held(), [], 'S3\'s found decision backs them: the copy Norn wrote passes K29');
});
