// settings-models S4: the live model lists - the refresh (an injected run: no CLI starts, no network), the cache file per state home,
// mergeCatalogue's offered / not offered / not known, a failed source keeping its last good list, the daily tick step, `norn models`
// and the Settings API serving the merged catalogue. Fixtures: tests/fixtures/models (cut from the two CLIs' answers of 2026-11-30).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILT_IN, mergeCatalogue, loadCatalogue, loadCatalogueA, refreshCatalogue, refreshDue, catalogueFile, sourceLines, routingModels, workerModels, modelInfo } from '../engine/lib/models.mjs';
import { tickModels } from '../engine/lib/tick.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'models');
const CLAUDE_OUT = fs.readFileSync(path.join(FIX, 'claude-initialize.jsonl'), 'utf8'), CODEX_OUT = fs.readFileSync(path.join(FIX, 'codex-debug-models.json'), 'utf8');
const T0 = Date.parse('2026-11-30T17:19:00Z');
// a home with two "CLIs" (existing files; never started: the run is injected) -> { home, machine }
function home() {
  const root = mkTmp('meta-models-'), exe = n => { const f = path.join(root, n); fs.writeFileSync(f, ''); return f; };
  return { root, home: path.join(root, 'state'), machine: { claude: { exe: exe('claude.exe') }, codex: { exe: exe('codex.cmd') } } };
}
const answers = (o = {}) => spec => ({ status: 0, stdout: spec.args.includes('debug') ? o.codex ?? CODEX_OUT : o.claude ?? CLAUDE_OUT, stderr: '', error: null });

test('a refresh asks each CLI the machine has, writes <state home>/model-catalogue.json atomically, and the merge marks offered / not offered / not known', async () => {
  const h = home(), asked = [];
  const r = refreshCatalogue(h.home, { machine: h.machine, env: {}, now: T0, run: s => { asked.push(s); return answers()(s); } });
  assert.deepEqual(asked.map(s => s.exe), [h.machine.claude.exe, h.machine.codex.exe]);
  assert.deepEqual(fs.readdirSync(h.home), ['model-catalogue.json'], 'no temp file left beside it');
  assert.equal(r.refreshed, '2026-11-30T17:19:00.000Z');
  assert.deepEqual(Object.keys(r.sources), ['claude', 'codex']);
  assert.ok(r.sources.claude.ok && r.sources.codex.ok);
  assert.ok(!JSON.stringify(r).includes('account'), 'the Claude answer\'s account block is never stored');
  const cat = loadCatalogue(h.home), m = id => cat.models.find(x => x.id === id);
  assert.deepEqual(await loadCatalogueA(h.home), cat, 'the dashboard\'s async read is the same catalogue');
  assert.equal(cat.sources.claude.at, '2026-11-30T17:19:00.000Z');
  // offered: in the live list (an alias target counts); not offered: built-in id the live list lacks; tiers / coordinator from the built-in entry
  assert.deepEqual([m('claude-opus-5-5').offered, m('claude-opus-5-5').source, m('claude-opus-5-5').coordinator, m('claude-opus-5-5').tiers], [true, 'live', true, ['1m']]);
  assert.equal(m('claude-fable-5-1').seen, '2026-11-30T17:19:00.000Z');
  assert.deepEqual([m('claude-sonnet-4-6').offered, m('claude-sonnet-4-6').source], [false, 'built-in']);
  assert.deepEqual(cat.aliases.claude, { default: 'claude-opus-5-5', fable: 'claude-fable-5-2' }, 'the live alias table replaces the built-in one');
  // Codex: a hidden entry is not offered and not on a routing row; an upgrade is kept; a built-in id the CLI lacks is not offered
  assert.deepEqual([m('gpt-reserve').offered, m('gpt-reserve').visibility], [false, 'hide']);
  assert.equal(m('gpt-5.6-terra').upgrade, 'gpt-6.1-terra');
  assert.equal(m('gpt-6-luna').offered, false);
  assert.ok(!routingModels(cat).includes('gpt-reserve'));
  assert.ok(!workerModels(cat).includes('claude-sonnet-4-6'), 'a worker row offers no model the account is not offered');
  assert.deepEqual(sourceLines(r), ['Claude models: 5 offered (list of 2026-11-30 17:19Z)', 'Codex models: 3 offered (list of 2026-11-30 17:19Z)']);
});

test('mergeCatalogue: no live list = the built-in list (offered not known); a live id the built-in list lacks reads its family and version from the id', () => {
  assert.equal(mergeCatalogue(BUILT_IN, null).models, BUILT_IN.models);
  assert.ok(mergeCatalogue(BUILT_IN, { sources: {} }).models.every(x => x.offered === null));
  const live = { sources: { codex: { at: 'T', ok: true, models: [{ id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low'], hidden: false }] } } };
  const cat = mergeCatalogue(BUILT_IN, live), n = cat.models.find(x => x.id === 'gpt-6.2-sol');
  assert.deepEqual([n.family, n.version, n.offered, n.visibility, n.coordinator, n.tiers], ['sol', [6, 2], true, 'list', false, []]);
  assert.equal(modelInfo(cat, 'gpt-6.1-sol').newer, 'GPT-6.2-Sol', 'the newer model of a pinned id\'s line is named');
  assert.ok(cat.models.filter(x => x.harness === 'claude').every(x => x.offered === null), 'a harness with no list stays not known');
});

test('mergeCatalogue: absent or empty presets leave the built-in array and harness source keys alone', () => {
  const sources = { codex: { ok: false, models: [] } };
  for (const live of [{ sources }, { sources, presets: {} }]) {
    const cat = mergeCatalogue(BUILT_IN, live);
    assert.equal(cat.models, BUILT_IN.models);
    assert.deepEqual(Object.keys(cat.sources), ['codex']);
  }
});

test('a failed source (no answer, an unknown shape, a throw) keeps its last good list and its time, with the error - never an empty offered list', () => {
  const h = home();
  refreshCatalogue(h.home, { machine: h.machine, env: {}, now: T0, run: answers() });
  const later = T0 + 26 * 3600e3;
  const r = refreshCatalogue(h.home, { machine: h.machine, env: {}, now: later, run: s => (s.args.includes('debug') ? { status: 0, stdout: '{"data":[]}', stderr: '', error: null } : { status: null, stdout: '', stderr: '', error: 'ETIMEDOUT' }) });
  assert.equal(r.refreshed, new Date(later).toISOString());
  assert.deepEqual([r.sources.claude.ok, r.sources.claude.at, r.sources.claude.error], [false, '2026-11-30T17:19:00.000Z', 'no answer (ETIMEDOUT)']);
  assert.deepEqual([r.sources.codex.ok, r.sources.codex.error], [false, 'an answer of an unknown shape']);
  const cat = loadCatalogue(h.home);
  assert.equal(cat.models.find(x => x.id === 'claude-fable-5-1').offered, true, 'the last good list stands');
  assert.equal(cat.models.find(x => x.id === 'claude-sonnet-4-6').offered, false);
  assert.match(sourceLines(r)[0], /^Claude models: refresh failed: no answer \(ETIMEDOUT\) \(list of 2026-11-30 17:19Z kept, 5 offered\)$/);
  // a first refresh that fails: nothing known, the built-in list stands
  const g = home();
  const f = refreshCatalogue(g.home, { machine: { claude: g.machine.claude }, env: {}, now: T0, run: () => { throw new Error('spawn EPERM'); } });
  assert.deepEqual(Object.keys(f.sources), ['claude'], 'a CLI the machine lacks is not asked');
  assert.equal(sourceLines(f)[0], 'Claude models: refresh failed: spawn EPERM (the built-in list stands)');
  assert.ok(loadCatalogue(g.home).models.every(x => x.offered === null));
  fs.writeFileSync(catalogueFile(g.home), '{not json');
  assert.equal(loadCatalogue(g.home), BUILT_IN, 'a broken cache file reads as the built-in list');
});

test('the tick: a detached norn models refresh once a day per state home with no new installs', t => {
  const h = home(), state = path.join(h.home, 'kestrel'), spawned = [];
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { META_ROOT: h.root, PATH: '' };
  fs.mkdirSync(state, { recursive: true });
  const spawnFn = (exe, args) => { spawned.push(args.slice(1)); return { pid: 7 }; };
  assert.equal(tickModels({ root: h.root }, state, { spawnFn, now: T0 }), 'models refresh: started pid 7');
  assert.deepEqual(spawned, [['models', 'refresh', '--state', state]]);
  assert.equal(tickModels({ root: h.root }, state, { spawnFn, now: T0 + 60e3 }), null, 'a start in the last 30 min holds a second one off');
  refreshCatalogue(h.home, { machine: h.machine, now: T0, run: answers() });
  assert.equal(refreshDue(h.home, T0 + 23 * 3600e3), false);
  assert.equal(tickModels({ root: h.root }, state, { spawnFn, now: T0 + 23 * 3600e3 }), null, 'refreshed under 24 h ago');
  assert.equal(refreshDue(h.home, T0 + 25 * 3600e3), true);
  assert.match(tickModels({ root: h.root }, state, { spawnFn, now: T0 + 25 * 3600e3 }), /started/);
  assert.equal(spawned.length, 2);
});

test('norn models lists the merged catalogue with source and date; norn models refresh on a machine without CLIs says so and writes the file', () => {
  const h = home(), state = path.join(h.home, 'kestrel'), env = { META_ROOT: h.root };
  fs.mkdirSync(state, { recursive: true });
  const run = argv => { const o = [], e = []; const code = main(argv, env, s => o.push(s), s => e.push(s)); return { code, out: o.join('\n'), err: e.join('\n') }; };
  let r = run(['models', '--state', state]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^claude: built-in list of 2026-11-30$/m);
  assert.match(r.out, /claude-opus-5-5 +Opus 5\.5 +offered \?/);
  r = run(['models', 'refresh', '--state', state]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^no harness CLI on this machine/m);
  assert.ok(fs.existsSync(catalogueFile(h.home)));
  refreshCatalogue(h.home, { machine: h.machine, env, now: T0, run: answers() });
  r = run(['models', '--state', state]);
  assert.match(r.out, /^claude: live list of 2026-11-30 17:19Z \(claude -p stream-json initialize\)$/m);
  assert.match(r.out, /claude-sonnet-4-6 +Sonnet 4\.6 +offered no/);
  assert.match(r.out, /gpt-reserve +GPT-Reserve +offered no \(hidden\)/);
  const j = JSON.parse(run(['models', '--json', '--state', state]).out);
  assert.equal(j.sources.codex.how, 'codex debug models');
  assert.equal(run(['models', 'bogus', '--state', state]).code, 2);
});

test('the Settings API serves the merged catalogue of the project\'s state home (extra.catalogue): a routing row offers a live-only id, never a hidden one', async () => {
  const { fixture } = await import('./helpers/dash-fixture.mjs');
  const f = await fixture();
  try {
    const stateHome = path.dirname(path.resolve(f.pa.state)), codex = JSON.parse(CODEX_OUT);
    codex.models.push({ ...codex.models[0], slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol' });
    refreshCatalogue(stateHome, { machine: { codex: { exe: f.budgetFile } }, env: {}, now: T0, run: answers({ codex: JSON.stringify(codex) }) });
    const rows = (await f.get('/api/settings?project=kestrel')).data.settings, row = rows.find(s => /^policy\.executors\.[a-z_]+\.model$/.test(s.key));
    assert.ok(row.options.includes('gpt-6.2-sol'), row.key);
    assert.ok(!row.options.includes('gpt-reserve'));
  } finally { await f.done(); }
});
