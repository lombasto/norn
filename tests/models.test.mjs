// settings-models S2: the model catalogue (engine/lib/models.mjs + engine/presets/models/built-in.json) - what a saved value names,
// the words a row shows, the routing options and the ONE resolver of a blank model. No live call, no cache file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN, loadCatalogue, modelInfo, labelOf, routingModels, defaultModel } from '../engine/lib/models.mjs';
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
  assert.deepEqual(cl.filter(m => m.coordinator).map(m => m.id).sort(), ['claude-opus-5-5', 'claude-sonnet-5-5']);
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

test('routingModels: blank, every Claude alias and id, every listed Codex id (no hidden one)', () => {
  const r = routingModels(cat);
  assert.equal(r[0], '');
  for (const n of ['fable', 'opus', 'default', 'claude-opus-5-5', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'gpt-6.1-terra', 'gpt-5.6-luna']) assert.ok(r.includes(n), n);
  assert.ok(!r.includes('gpt-reserve') && !r.includes('codex-auto-review'));
  assert.equal(r.length, 1 + 5 + 13 + 8);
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
