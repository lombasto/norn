// settings-models S2: the model catalogue (engine/lib/models.mjs + engine/presets/models/built-in.json) - what a saved value names,
// the words a row shows, the routing options and the ONE resolver of a blank model. No live call, no cache file.
// lists: engine/presets/profiles/*
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BUILT_IN, loadCatalogue, modelInfo, labelOf, routingModels, defaultModel, workerModels, coordinatorModels, isCoordinatorModel, newestPerFamily, codexModels } from '../engine/lib/models.mjs';
import { BUILTIN } from '../engine/lib/executors.mjs';

const cat = BUILT_IN;

test('the built-in list: the 14 Claude names of 2026-11-30, the 8 listed Codex models, defaults = the executors\' built-in models', () => {
  assert.equal(cat.built_in, '2026-11-30');
  assert.deepEqual(Object.keys(cat.aliases.claude), ['default', 'opus', 'fable', 'sonnet', 'haiku']);
  const cl = cat.models.filter(m => m.harness === 'claude'), cx = cat.models.filter(m => m.harness === 'codex');
  assert.equal(cl.length, 13, '9 pinned ids + the 4 the aliases resolve to');
  for (const id of Object.values(cat.aliases.claude)) assert.ok(cl.some(m => m.id === id), id);
  assert.deepEqual(cx.map(m => m.id), ['gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna']);
  assert.ok(cx.every(m => m.visibility === 'list'));
  assert.deepEqual(cl.filter(m => m.coordinator).map(m => m.id).sort(), ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual(cl.filter(m => !m.tiers.includes('1m')).map(m => m.id), ['claude-haiku-4-5-20251001']);
  assert.equal(cat.defaults.claude, BUILTIN.claude.model); assert.equal(cat.defaults['codex-sol'], BUILTIN['codex-sol'].model);
  assert.equal(cat.defaults['codex-astra'], BUILTIN['codex-astra'].model);
  assert.equal(loadCatalogue(undefined), BUILT_IN, 'no state home = the built-in list');
});

test('modelInfo reads an alias, a pinned id, the [1m] tier, a Codex id and an unknown name', () => {
  assert.deepEqual(modelInfo(cat, 'fable'), { id: 'claude-fable-5-2', alias: 'fable', tier: null, family: 'fable', harness: 'claude', label: 'Fable 5.2', follows: true, offered: null, source: 'built-in', seen: null, newer: null });
  const o = modelInfo(cat, 'claude-opus-5-5');
  assert.equal(o.label, 'Opus 5.5'); assert.equal(o.alias, null); assert.equal(o.follows, false); assert.equal(o.newer, null);
  assert.equal(modelInfo(cat, 'claude-opus-5').newer, 'Opus 5.5', 'a pinned id names the newer model of its family');
  const t = modelInfo(cat, 'fable[1m]');
  assert.equal(t.tier, '1m'); assert.equal(t.id, 'claude-fable-5-2'); assert.equal(t.follows, true);
  const g = modelInfo(cat, 'gpt-6.1-sol');
  assert.equal(g.harness, 'codex'); assert.equal(g.family, 'sol'); assert.equal(g.label, 'GPT-6.1-Sol'); assert.equal(g.follows, false);
  assert.equal(modelInfo(cat, 'gpt-6-sol').newer, 'GPT-6.1-Sol');
  const u = modelInfo(cat, 'grok-4.7');
  assert.equal(u.label, 'grok-4.7'); assert.equal(u.source, null); assert.equal(u.harness, null); assert.equal(u.follows, false);
});

test('labelOf: name, version, follows or pinned (and the 1M marks)', () => {
  assert.equal(labelOf(cat, 'fable'), 'Fable 5.2 · follows the newest Fable');
  assert.equal(labelOf(cat, 'claude-opus-5-5'), 'Opus 5.5 · pinned');
  assert.equal(labelOf(cat, 'fable[1m]'), 'Fable 5.2 · follows the newest Fable · 1M context marks');
  assert.equal(labelOf(cat, 'gpt-6.1-sol'), 'GPT-6.1-Sol · pinned');
  assert.equal(labelOf(cat, 'grok-4.7'), 'grok-4.7 · not in the model list');
});

test('routingModels: blank, every Claude alias and id, every listed Codex id (no hidden one), every offered Antigravity id', () => {
  const r = routingModels(cat);
  assert.equal(r[0], '');
  for (const n of ['fable', 'opus', 'default', 'claude-opus-5-5', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'gpt-6.1-terra', 'gpt-5.6-luna', 'gemini-4-neon']) assert.ok(r.includes(n), n);
  assert.ok(!r.includes('gpt-reserve') && !r.includes('codex-auto-review'));
  assert.equal(r.length, 1 + 5 + 13 + 8 + 6);
});

test('defaultModel: what a blank resolves to, with the words the page shows', () => {
  assert.deepEqual(defaultModel('claude', {}), { model: 'claude-opus-5-5', from: 'the Claude worker model (claude_model)' });
  assert.equal(defaultModel('claude', { budget: { claude_model: 'claude-sonnet-5-5' } }).model, 'claude-sonnet-5-5');
  assert.equal(defaultModel('kestrel-implementer', {}).from, 'the Claude worker model (claude_model)', 'a role agent runs as a Claude worker');
  assert.deepEqual(defaultModel('codex-sol', {}), { model: 'gpt-6.1-sol', from: 'the codex-sol executor' });
  assert.deepEqual(defaultModel('codex-astra', {}), { model: 'gpt-6-astra', from: 'the codex-astra executor' });
  const project = { executors: { grok: { type: 'cli', model: 'grok-4.7' } } };
  assert.deepEqual(defaultModel('grok', { project }), { model: 'grok-4.7', from: 'the grok executor (project.json)' });
  const a = defaultModel('auto', { budget: { claude_model: 'claude-opus-5-5' } });
  assert.equal(a.model, 'claude-opus-5-5'); assert.match(a.from, /Claude worker model .*check-in picks a Claude worker/);
});

test('the row lists: workerModels (every Claude alias and id), coordinatorModels (coordinator: true), newestPerFamily (family order)', () => {
  const w = workerModels(cat);
  assert.deepEqual(w.slice(0, 5), ['default', 'opus', 'fable', 'sonnet', 'haiku']);
  assert.equal(w.length, 5 + 13); assert.ok(w.includes('claude-fable-5-2') && w.includes('claude-haiku-4-5-20251001') && !w.includes('gpt-6.1-sol'));
  assert.deepEqual(coordinatorModels(cat), ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5'], 'Q-a-112: Fable offered too');
  assert.ok(isCoordinatorModel(cat, 'claude-sonnet-5-5') && isCoordinatorModel(cat, 'claude-fable-5-2') && !isCoordinatorModel(cat, 'claude-fable-5-1') && !isCoordinatorModel(cat, 'opus'));
  assert.deepEqual(newestPerFamily(cat), ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2']);
  const off = { ...cat, models: cat.models.map(m => (m.id === 'claude-opus-4-6' ? { ...m, offered: false } : m)) };
  assert.ok(!workerModels(off).includes('claude-opus-4-6'), 'a model the live list no longer offers is not offered');
});

test('codexModels: a codex executor takes the listed ids of its own model line only (caps count by executor)', () => {
  assert.deepEqual(codexModels(cat, 'codex-sol'), ['gpt-6.1-sol', 'gpt-6-sol', 'gpt-5.6-sol']);
  assert.deepEqual(codexModels(cat, 'codex-astra'), ['gpt-6-astra']);
  assert.deepEqual(codexModels(cat, 'claude'), []);
});

test('modelInfo reads a label in prose too ("Fable 5.2", "opus 5.5")', () => {
  assert.equal(modelInfo(cat, 'Fable 5.2').id, 'claude-fable-5-2');
  assert.equal(modelInfo(cat, 'opus 5.5').id, 'claude-opus-5-5');
  assert.equal(modelInfo(cat, 'opus-5.5').id, 'claude-opus-5-5');
  assert.equal(modelInfo(cat, 'Fable 4').source, null);
});

test('every model a preset names is in the built-in catalogue (profiles, advice, the price table\'s default and aliases)', () => {
  const P = new URL('../engine/presets/', import.meta.url), read = f => JSON.parse(fs.readFileSync(new URL(f, P), 'utf8')), names = [];
  const walk = (o, k = '') => { if (typeof o === 'string') { if (/(^|_)model$/.test(k) && o) names.push([k, o]); } else if (o && typeof o === 'object') for (const [kk, v] of Object.entries(o)) walk(v, Array.isArray(o) ? k : kk); };
  for (const f of fs.readdirSync(new URL('profiles/', P))) walk(read(`profiles/${f}`));
  walk(read('advice/models.json'));
  assert.ok(names.length >= 8, names.length);
  for (const [k, v] of names) assert.ok(modelInfo(cat, v).source, `${k}: ${v}`);
  const pr = read('prices/claude.json');
  for (const v of [pr.default, ...Object.entries(pr.aliases).filter(([a]) => a !== 'opusplan').map(([, v]) => v)]) assert.ok(cat.models.some(m => m.id === v), v);
  for (const a of Object.keys(cat.aliases.claude).filter(a => a !== 'default')) assert.equal(pr.aliases[a], cat.aliases.claude[a], `price alias ${a}`);
  for (const m of cat.models.filter(m => m.harness === 'claude')) assert.ok(Object.keys(pr.models).some(p => m.id.startsWith(p)), `a price for ${m.id}`);
});

test('Q-a-112: a live refresh keeps Fable 5.2 a coordinator model (the flag comes from the built-in entry)', async () => {
  const { mergeCatalogue } = await import('../engine/lib/models.mjs');
  const models = BUILT_IN.models.filter(m => m.harness === 'claude').map(m => ({ id: m.id, label: m.label, efforts: [] }));
  const live = mergeCatalogue(BUILT_IN, { sources: { claude: { at: '2026-12-01T00:00:00Z', ok: true, models, aliases: {} } } });
  assert.deepEqual(coordinatorModels(live), ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5']);
});

// usage-context S7b: one key per run - the version it ran on, the window it asked for, its effort
test('runKey: `fable[1m]` that ran on claude-fable-5-1 keys as Fable 5.1, 1M; an alias, an id and a label of one model are one key', async () => {
  const { runKey } = await import('../engine/lib/models.mjs');
  const run = (data, end) => ({ kind: 'run', data, ...(end ? { end } : {}) });
  const ran51 = { model: 'claude-fable-5-1', models: { 'claude-fable-5-1': { usd: 3, input: 0, cache_read: 0, cache_create: 0, output: 0, thinking: 0 } } };
  assert.deepEqual(runKey(run({ model: 'fable[1m]', effort: 'high' }, ran51)), { model: 'claude-fable-5-1', family: 'fable', label: 'Fable 5.1 1M', window: '1m', effort: 'high' });
  const k = d => runKey(run({ effort: 'medium', ...d }, { model: 'claude-fable-5-2' }));
  assert.deepEqual([k({ model: 'fable' }), k({ model: 'claude-fable-5-2' }), k({ model: 'Fable 5.2' })].map(x => x.label), ['Fable 5.2', 'Fable 5.2', 'Fable 5.2']);
  assert.equal(runKey(run({ model: 'fable[1m]' })).model, 'claude-fable-5-2', 'never started a model: the request through the catalogue');
  assert.equal(runKey(run({ model: 'fable' }), { ran: 'claude-fable-5-1' }).model, 'claude-fable-5-1', 'no final: the transcript model the caller read');
  assert.equal(runKey(run({ model: 'claude-fable-5-2' }, { model: 'claude-opus-5-5' })).family, 'opus', 'what it ran on, not what it asked for');
  assert.equal(runKey(run({ model: 'fable[1m]' }, { model: 'claude-opus-5-5' }), { ran: 'claude-fable-5-2' }).label, 'Fable 5.2 1M', 'the model its own thread ran on, read by the caller, before the end record\'s: that can name its subagents\'');
  assert.deepEqual(runKey(run({ model: 'claude-fable-5-3', effort: 'low' })), { model: 'claude-fable-5-3', family: 'fable', label: 'claude-fable-5-3', window: 'std', effort: 'low' }, 'an id the list lacks: family from the id');
  assert.deepEqual(runKey(run({ executor: 'fake' })), { model: null, family: null, label: null, window: 'std', effort: null });
});
