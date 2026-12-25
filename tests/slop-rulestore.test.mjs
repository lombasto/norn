// slop-rules-ui S3 (RM-39): the history of a project's slop rule files and the hand-edit notice. Norn keeps the text of each rule file
// (overrides.json, P-*.json) as it last wrote it (<state>/slop/rules-written.json, lib/slop/rulestore.mjs); a file whose bytes differ was
// edited by hand: Slop > Rules says so on the rule's row, Accept records the difference as one decision. A row opens its history - each
// decision in order, who, before, after, why - and Undo writes the earlier state as a new decision through the switch's writer (overridePlan).
// The first run records the files as found (one decision). The shared dash fixture; the page row is a render, the 390 px row a page (CI).
// reads: engine/dash/routes/slop.mjs, engine/dash/routes/guarantor.mjs, engine/dash/guardparts.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadState } from '../engine/lib/records.mjs';
import { loadRules } from '../engine/lib/slop/check.mjs';
import { slopCmd } from '../engine/lib/slop/cli.mjs';
import { registerFile } from '../engine/lib/slop/register.mjs';
import { guarantorAnswer, proposalFile } from '../engine/lib/fixer.mjs';
import { writtenFile } from '../engine/lib/slop/rulestore.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { SUB_CAP } from '../engine/dash/subviews.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

process.env.TZ = 'UTC';   // the page prints the reader's own days (cells.mjs fmtDate): pin the zone these expectations are written in

const HERE = path.dirname(fileURLToPath(import.meta.url)), PROJ = path.join(HERE, 'fixtures', 'slop-project');
const ovFile = dir => path.join(dir, 'rules', 'slop', 'overrides.json'), ovText = dir => fs.readFileSync(ovFile(dir), 'utf8');
const decisions = state => Object.values(loadState(state).items).filter(i => i.kind === 'decision' && ['slop-rules', 'guarantors'].includes(i.data?.lane)).sort((a, b) => a.history[0].seq - b.history[0].seq);
// the dash fixture with tests/fixtures/slop-project's rules in its project folder (K16 WARN, K11 off, K12 exclude, K22 watch; P-hide, P-retired)
async function withStore(fn) {
  const f = await fixture();
  try { fs.cpSync(path.join(PROJ, 'rules'), path.join(f.pa.project_dir, 'rules'), { recursive: true }); return await fn(f, f.pa.project_dir); }
  finally { await f.done(); }
}
const rulesPart = async f => { const r = await f.get('/api/guard?project=kestrel&part=rules'); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.rules; };
const hist = (part, id) => part.files.history[id];
const act = (f, body) => f.post('/api/slop/rules', { project: 'kestrel', why: 'the owner says so', ...body });

test('S3: the first run records the rule files as found - one decision; before it, no notice and no history', () => withStore(async (f, dir) => {
  const none = await rulesPart(f);
  assert.deepEqual([none.files.recorded, none.files.notices], [false, []], 'nothing recorded yet: no notice');
  const r = await act(f, { act: 'found' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [d] = decisions(f.pa.state);
  assert.deepEqual([d.id, d.by, d.data.lane, d.data.store], [r.data.decision, 'dashboard', 'slop-rules', 'found']);
  assert.deepEqual(Object.keys(d.data.rule_files).sort(), ['P-hide.json', 'P-retired.json', 'overrides.json']);
  assert.deepEqual(d.data.rule_files['overrides.json'], { before: null, after: ovText(dir) });
  assert.ok(fs.existsSync(writtenFile(f.pa.state)), 'the hash file is in this machine\'s state');
  const part = await rulesPart(f);
  assert.deepEqual([part.files.recorded, part.files.notices], [true, []]);
  for (const id of ['K16', 'K11', 'K12', 'K22', 'P-hide']) assert.deepEqual(hist(part, id).map(h => [h.dec, h.what]), [[d.id, 'found']], id);
  assert.equal(hist(part, 'K1'), undefined, 'an unpatched built-in has no history');
  assert.equal(part.table.find(r => r.id === 'K16').history, undefined, 'the table rows stay the rows of norn slop rules --json');
  assert.equal((await act(f, { act: 'found' })).status, 409, 'found once');
}));

test('S3 row 1: a file changed outside Norn shows the notice on its rows; Accept clears it and leaves one decision with the difference', () => withStore(async (f, dir) => {
  await act(f, { act: 'found' });
  const was = ovText(dir), edited = JSON.stringify({ ...JSON.parse(was), K16: { level: 'TREND' } }, null, 2) + '\n';
  fs.writeFileSync(ovFile(dir), edited);
  const part = await rulesPart(f), at = new Date(fs.statSync(ovFile(dir)).mtimeMs).toISOString();
  assert.deepEqual(part.files.notices, [{ file: 'overrides.json', at, rules: ['K16'] }]);
  assert.deepEqual(part.files.edited.K16, { file: 'overrides.json', at }, 'the notice is on the rule\'s row, with the time of the edit');
  assert.equal(part.files.edited.K11, undefined, 'an entry the edit left alone has no notice');
  const n = decisions(f.pa.state).length, r = await act(f, { act: 'accept', file: 'overrides.json', why: 'I set K16 to TREND by hand' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const all = decisions(f.pa.state), d = all.at(-1);
  assert.equal(all.length, n + 1, 'one decision');
  assert.deepEqual([d.data.store, d.data.rule_files['overrides.json'], d.data.rules], ['accept', { before: was, after: edited }, ['K16']]);
  assert.equal(ovText(dir), edited, 'Accept writes no rule file');
  const after = await rulesPart(f);
  assert.deepEqual([after.files.notices, after.files.edited], [[], {}]);
  assert.deepEqual(hist(after, 'K16').at(-1), { ...hist(after, 'K16').at(-1), dec: d.id, what: 'accept', from: '{"level":"WARN"}', to: '{"level":"TREND"}', undo: true });
  assert.equal((await act(f, { act: 'accept', file: 'overrides.json' })).status, 409, 'nothing left to accept');
  fs.writeFileSync(path.join(dir, 'rules', 'slop', 'P-hide.json'), '{ "id": "P-hide" }');
  assert.match((await act(f, { act: 'accept', file: 'P-hide.json' })).data.error, /P-hide\.json/, 'a file that does not load is not accepted');
}));

test('S3 row 2: Norn\'s own write - the switch, the CLI verb - shows no notice', () => withStore(async f => {
  await act(f, { act: 'found' });
  const sw = await f.post('/api/guarantor', { project: 'kestrel', id: 'K16', from: 'on', was: 'WARN', to: 'on', level: 'BLOCK', why: 'back to its file' });
  assert.equal(sw.status, 200, JSON.stringify(sw.data));
  assert.deepEqual((await rulesPart(f)).files.notices, [], 'the switch');
  const out = [], err = [], code = slopCmd(['rule', 'K12', '--exclude', 'none', '--as', 'controller', '--why', 'the file\'s own list'], { out: s => out.push(s), err: s => err.push(s), where: () => ({ project: f.pa, state: f.pa.state }) });
  assert.equal(code, 0, err.join('\n'));
  const part = await rulesPart(f);
  assert.deepEqual(part.files.notices, [], 'the CLI verb (it writes its decision\'s after)');
  assert.deepEqual(hist(part, 'K12').map(h => h.what), ['found', 'change']);
}));

test('S3 row 3: Undo restores the earlier bytes and adds a decision; the history lists both', () => withStore(async (f, dir) => {
  await act(f, { act: 'found' });
  const was = ovText(dir), sw = await f.post('/api/guarantor', { project: 'kestrel', id: 'K16', from: 'on', was: 'WARN', to: 'watch', level: 'BLOCK', why: 'watch it' });
  assert.equal(sw.status, 200, JSON.stringify(sw.data));
  assert.notEqual(ovText(dir), was);
  const r = await act(f, { act: 'undo', id: 'K16', dec: sw.data.decision, why: 'too soon' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(ovText(dir), was, 'the earlier bytes');
  const d = decisions(f.pa.state).at(-1), s = d.data.slop_rule, out = loadRules().find(x => x.id === 'K16').exclude;
  assert.deepEqual([d.id, d.data.undo, s.id, s.from, s.to, s.after], [r.data.decision, sw.data.decision, 'K16', { state: 'watch', level: 'BLOCK', exclude: out }, { state: 'on', level: 'WARN', exclude: out }, was]);
  const part = await rulesPart(f), h = hist(part, 'K16');
  assert.deepEqual(h.map(x => [x.dec, x.what]), [[decisions(f.pa.state)[0].id, 'found'], [sw.data.decision, 'change'], [d.id, 'undo']]);
  assert.deepEqual([h[1].from, h[1].to, h[1].by, h[1].why], ['{"level":"WARN"}', '{"shadow":true}', 'dashboard', 'watch it']);
  assert.deepEqual(part.files.notices, [], 'the undo is Norn\'s write');
  assert.equal((await act(f, { act: 'undo', id: 'K16', dec: sw.data.decision })).status, 409, 'undone already: K16 is as it was before it');
  assert.equal((await act(f, { act: 'undo', id: 'K16', dec: decisions(f.pa.state)[0].id })).status, 400, 'found has no earlier state');
}));

test('S3: a level set for a rule with levels of its own: the Linters card shows it, and Undo goes back to its file\'s levels with no entry left', () => withStore(async (f, dir) => {
  await act(f, { act: 'found' });
  const was = ovText(dir), seen = async () => { const part = await rulesPart(f), lv = part.linters.tools.find(t => t.tool === 'eslint').levels; return { level: part.table.find(r => r.id === 'LJ').level, card: Object.keys(lv).filter(l => lv[l].includes('no-console')) }; };
  assert.deepEqual(await seen(), { level: 'WARN (8 kinds BLOCK)', card: ['BLOCK'] });
  const sw = await f.post('/api/guarantor', { project: 'kestrel', id: 'LJ', from: 'on', was: 'WARN (8 kinds BLOCK)', to: 'on', level: 'WARN', why: 'a trial' });
  assert.equal(sw.status, 200, JSON.stringify(sw.data));
  assert.deepEqual(await seen(), { level: 'WARN', card: ['WARN'] });
  const r = await act(f, { act: 'undo', id: 'LJ', dec: sw.data.decision, why: 'the trial is over' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(ovText(dir), was); assert.deepEqual(await seen(), { level: 'WARN (8 kinds BLOCK)', card: ['BLOCK'] });
  assert.equal(decisions(f.pa.state).at(-1).data.choice, `undo ${sw.data.decision}: WARN -> WARN (8 kinds BLOCK)`);
}));

// fixer.test.mjs's slop proposal: a pattern rule from a register row (the card guarantorAnswer checks), kept where the route reads it
const ROW = { id: 'D-no-pyautogui', source: 'CLAUDE.md', class: 'mechanical', text: 'No `pyautogui` import in the repository.' };
const RULE = { id: 'P-no-pyautogui', level: 'BLOCK', kind: 'pattern', title: 'pyautogui imported', patterns: ['(?<=^|\\n)\\s*(?:import|from)\\s+pyautogui\\b'], rule: 'D-no-pyautogui',
  explain: { what: 'a pyautogui import', why: 'CLAUDE.md: no pyautogui import', fix: 'drive the app through its test hooks' }, fixture: { hit: { head: { 'a.py': 'import pyautogui\n' } }, miss: { head: { 'a.py': '# pyautogui is not used\n' } } } };
const propose = (f, rule) => { const a = guarantorAnswer(`\`\`\`json\n${JSON.stringify(rule, null, 2)}\n\`\`\`\n`, { row: ROW, replay: () => [] }); assert.equal(a.state, 'card', a.why);
  fs.mkdirSync(path.dirname(proposalFile(f.pa.state, ROW.id)), { recursive: true }); fs.writeFileSync(proposalFile(f.pa.state, ROW.id), JSON.stringify(a)); };

test('S3 row 4: a P- file replaced by a second proposal keeps its earlier text in the decision', () => withStore(async (f, dir) => {
  fs.writeFileSync(registerFile(dir), JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [ROW] }));
  await act(f, { act: 'found' });
  const pf = path.join(dir, 'rules', 'slop', 'P-no-pyautogui.json'), install = () => f.post('/api/guarantor', { project: 'kestrel', id: RULE.id, from: 'proposed', to: 'watch', why: 'watch it first' });
  propose(f, RULE);
  const one = await install();
  assert.equal(one.status, 200, JSON.stringify(one.data));
  const first = fs.readFileSync(pf, 'utf8');
  assert.deepEqual((await rulesPart(f)).files.notices, [], 'Install is Norn\'s write');
  propose(f, { ...RULE, title: 'pyautogui imported (any form)' });
  const two = await install();
  assert.equal(two.status, 200, JSON.stringify(two.data));
  assert.notEqual(fs.readFileSync(pf, 'utf8'), first, 'the second proposal replaced the file');
  const d = decisions(f.pa.state).find(x => x.id === two.data.decision);
  assert.equal(d.data.rule_files['P-no-pyautogui.json'].before, first, 'the earlier text is in the decision');
  assert.equal(decisions(f.pa.state).find(x => x.id === one.data.decision).data.rule_files['P-no-pyautogui.json'].before, null, 'the first install had none');
  const part = await rulesPart(f);
  assert.deepEqual(part.files.notices, []);
  assert.deepEqual(hist(part, 'P-no-pyautogui').map(h => [h.dec, h.what]), [[one.data.decision, 'install'], [two.data.decision, 'install']]);
}));

// the page: the notice with its Accept, a row's history with its Undo, the one Record as found before the first run (data-act slop-store)
const tablePart = files => ({ ledger: null, rows: [], n: 0, linters: null, table: [
  { id: 'K11', title: 'a new compatibility shim', kind: 'pattern', source: 'built-in', level: 'WARN', base: 'BLOCK', state: 'on', here: 'WARN', patch: ['level'], params: [], pr: 'BLOCK', holds: 'this machine', levels: 'BLOCK built-in, WARN here, BLOCK on the PR job', found: 0, waivers: 0 }],
  files: { ...files, edited: files.notices.length ? { K11: { file: 'overrides.json', at: '2026-12-06T02:10:00Z' } } : {}, made: { K11: 'DEC-b-351' },
    history: { K11: [{ dec: 'DEC-b-400', at: '2026-12-06T03:00:00Z', by: 'dashboard', what: 'found', from: 'no patch', to: '{"level":"WARN"}', why: 'first run', cite: 'DEC-b-351', undo: false },
      { dec: 'DEC-b-401', at: '2026-12-06T11:00:00Z', by: 'controller', what: 'change', from: '{"level":"WARN"}', to: 'no patch', why: 'back', undo: true }] } } });
const page = files => renderTab('slop', { project: 'kestrel', counts: {}, labels: {}, sub: 'rules', limit: SUB_CAP, rules: tablePart(files), parts_loading: false }, { project: 'kestrel' });

test('S3 page: a row says it was edited by hand (Accept), opens its history (Undo on a change), and Record as found comes before the first run', async () => {
  const F = { recorded: true, notices: [{ file: 'overrides.json', at: '2026-12-06T02:10:00Z', rules: ['K11'] }, { file: 'P-old.json', at: '2026-12-06T02:10:00Z', rules: ['P-old'] }] }, html = page(F), k11 = html.slice(html.indexOf('id="slop-rule-K11"'));
  assert.match(k11, /edited by hand 2026-12-06[^]*data-act="slop-store" data-store="accept" data-file="overrides\.json"/);
  assert.match(k11, /id="slop-hist-K11"[^]*DEC-b-400[^]*as found[^]*DEC-b-351[^]*DEC-b-401[^]*controller/);
  assert.match(k11, /data-act="slop-store" data-store="undo" data-id="K11" data-dec="DEC-b-401"/);
  assert.doesNotMatch(k11, /data-dec="DEC-b-400"/, 'as found has no earlier state to go back to');
  assert.doesNotMatch(html, /data-store="found"/);
  process.env.TZ = 'America/Chicago';
  try { const days = [...page(F).matchAll(/edited by hand (\S+?)<|DEC-b-40\d<\/span> (\S+) ·/g)].map(m => m[1] ?? m[2]); assert.deepEqual(days, ['2026-12-05', '2026-12-05', '2026-12-05', '2026-12-06'], 'the evening of the 5th is the 5th: the file with no row, the row, its first decision'); }
  finally { process.env.TZ = 'UTC'; }
  assert.match(page({ recorded: false, notices: [] }), /data-act="slop-store" data-store="found"/);
  const { acts } = await import('../engine/dash/pages/slop-acts.mjs');
  assert.equal(typeof acts['slop-store'], 'function');
});

test('S3 page row: at 390 px Slop > Rules with a hand-edit notice and an open history does not scroll sideways', { skip: skipWhy, timeout: 180000 }, () => withStore(async (f, dir) => {
  let pg;
  try {
    await act(f, { act: 'found' });
    fs.writeFileSync(ovFile(dir), JSON.stringify({ ...JSON.parse(ovText(dir)), K12: { params: { exclude: ['**/vendor/**', '**/third_party/**', 'gen/**', 'a/very/long/generated/folder/name/that/does/not/break/**'] } } }, null, 2) + '\n');
    pg = await openPage([390, 844]);
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=slop&sub=rules`);
    assert.ok(await pg.until(`!!document.querySelector('#slop-rule-K12 .srule-edit') && !!document.querySelector('#slop-hist-K12')`, 60000), 'the notice and the history painted');
    await pg.ev(`document.querySelectorAll('.srule-hist').forEach(d => { d.open = true; })`);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on a phone');
  } finally { await pg?.close(); }
}));
