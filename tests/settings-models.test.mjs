// settings-models S5: availability on the page and in the review. The catalogue is built in the test (a model-catalogue.json written
// by hand: no CLI, no network): offered / not offered / not known (no list, a failed refresh), the newer chip, the 48 h rule, the
// list lines and Refresh now (a POST; a GET spawns nothing), the review's flags that refuse nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BUILT_IN, mergeCatalogue, catalogueFile, availability, modelChip, listOf, listWords, notOfferedNow, STALE_MS } from '../engine/lib/models.mjs';
import { settingsView } from '../engine/lib/policy.mjs';
import { settings } from '../engine/dash/pages/settings.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const T0 = Date.parse('2026-11-30T17:19:00Z'), AT = new Date(T0).toISOString();
// the live Claude list of the fixture: every built-in Claude id but Fable 5.2 (so the fable alias and the pinned id are not offered)
const GONE = 'claude-fable-5-2';
const claudeList = () => BUILT_IN.models.filter(m => m.harness === 'claude' && m.id !== GONE).map(m => ({ id: m.id, label: m.label, efforts: ['low', 'medium', 'high'] }));
const live = (o = {}) => ({ refreshed: o.at ?? AT, sources: { claude: { at: o.at ?? AT, ok: o.ok ?? true, cli: 'claude.exe', how: 'x', error: o.error ?? null, models: claudeList(), aliases: {} } } });
const cat = (o = {}) => mergeCatalogue(BUILT_IN, live(o));

test('availability: offered / not offered from a good list, not known without a list, after a failed refresh or for an unknown name; newer only on a pinned id', () => {
  const c = cat();
  assert.equal(availability(c, 'claude-opus-5-5').offered, true);
  assert.equal(availability(c, GONE).offered, false);
  assert.equal(availability(c, 'fable[1m]').offered, false, 'an alias reads its target; the 1M marker is no other model');
  assert.equal(availability(BUILT_IN, GONE).offered, null, 'no list: not known');
  assert.equal(availability(cat({ ok: false, error: 'no answer (ETIMEDOUT)' }), GONE).offered, null, 'a failed refresh never says not offered');
  assert.equal(availability(c, 'claude-mystery-9').offered, null, 'a name the catalogue lacks: not known');
  assert.equal(availability(c, 'claude-opus-5').newer, 'Opus 5.5', 'a pinned id with a newer offered model of its family');
  assert.equal(availability(c, 'opus').newer, null, 'an alias follows: no newer');
  assert.equal(availability(c, 'claude-fable-5-1').newer, null, 'the newer Fable is not offered: no newer chip');
  assert.equal(availability(BUILT_IN, 'claude-opus-5').newer, null, 'offered not known: no chip at all');
  assert.deepEqual(modelChip(c, GONE), { kind: 'warn', text: 'not offered to this account' });
  assert.deepEqual(modelChip(c, 'claude-opus-5'), { kind: 'plain', text: 'newer: Opus 5.5' });
  assert.equal(modelChip(c, 'claude-opus-5-5'), null);
  assert.equal(modelChip(BUILT_IN, GONE), null);
  assert.equal(modelChip(c, ''), null, 'a blank row: no chip');
});

test('the list each harness stands on: live / failed / built-in in words; stale and not good after 48 h without a good refresh', () => {
  const c = cat();
  assert.equal(listWords(c, listOf(c, 'claude', T0)), 'Claude models: live list of 2026-11-30 17:19Z');
  assert.deepEqual([listOf(c, 'claude', T0).good, listOf(c, 'claude', T0).stale], [true, false]);
  assert.deepEqual([listOf(c, 'claude', T0 + STALE_MS + 1).good, listOf(c, 'claude', T0 + STALE_MS + 1).stale], [false, true], '48 h: an old list');
  const f = cat({ ok: false, error: 'exit 1: boom' });
  assert.equal(listWords(f, listOf(f, 'claude', T0)), 'Claude models: list of 2026-11-30 17:19Z (refresh failed: exit 1: boom)');
  assert.deepEqual([listOf(f, 'claude', T0).good, listOf(f, 'claude', T0).stale], [false, true], 'a failed refresh is no good refresh');
  assert.equal(listWords(c, listOf(c, 'codex', T0)), `Codex models: built-in list of ${BUILT_IN.built_in} (never asked on this home)`);
  assert.equal(listOf(c, 'codex', T0).stale, false, 'never asked: no warning');
  // the launch's check: a good list younger than 48 h only
  assert.equal(notOfferedNow(c, GONE, T0).id, GONE);
  assert.equal(notOfferedNow(c, GONE, T0 + STALE_MS + 1), null, 'an old list refuses nothing');
  assert.equal(notOfferedNow(f, GONE, T0), null);
  assert.equal(notOfferedNow(c, 'claude-opus-5-5', T0), null);
});

test('Settings rows carry their one chip: a routing row on a not-offered model, a single row on a pinned id with a newer model; none without a list', () => {
  const b = { claude_model: 'claude-opus-5', policy: { executors: { planning: { executor: 'planner', model: GONE, effort: 'xhigh' } } } };
  const rows = settingsView(b, { catalogue: cat() }), by = k => rows.find(s => s.key === k);
  assert.deepEqual(by('policy.executors.planning.model').chip, { kind: 'warn', text: 'not offered to this account' });
  assert.deepEqual(by('claude_model').chip, { kind: 'plain', text: 'newer: Opus 5.5' });
  assert.equal(by('policy.executors.implementation.model').chip, null, 'a blank routing model: no chip');
  assert.equal(settingsView(b, {}).find(s => s.key === 'policy.executors.planning.model').chip, null, 'the built-in list: offered not known');
});

test('Settings > Executors & models: the list lines and Refresh now (a POST that reads the catalogue again; a GET spawns nothing), the chips on the page', async () => {
  const calls = [];
  const f = await fixture({ project: { policy: { lanes: {}, executors: { planning: { executor: 'planner', model: GONE, effort: 'xhigh' } } } },
    dash: { refreshModels: async p => { calls.push(p.name); fs.writeFileSync(catalogueFile(path.dirname(path.resolve(p.state))), JSON.stringify(live({ at: new Date().toISOString() }))); return { code: 0, out: '', err: '' }; } } });
  try {
    let d = (await f.get('/api/settings?project=kestrel')).data;
    assert.deepEqual(d.model_lists.map(l => l.text), [`Claude models: built-in list of ${BUILT_IN.built_in} (never asked on this home)`, `Codex models: built-in list of ${BUILT_IN.built_in} (never asked on this home)`]);
    assert.equal(d.settings.find(s => s.key === 'policy.executors.planning.model').chip, null, 'no list yet: no chip');
    assert.deepEqual(calls, [], 'a GET spawns nothing');
    const r = await f.post('/api/models/refresh', { project: 'kestrel' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(calls, ['kestrel']);
    assert.match(r.data.lists[0].text, /^Claude models: live list of \d{4}-\d\d-\d\d \d\d:\d\dZ$/);
    d = (await f.get('/api/settings?project=kestrel')).data;
    assert.deepEqual(d.settings.find(s => s.key === 'policy.executors.planning.model').chip, { kind: 'warn', text: 'not offered to this account' });
    const h = settings(d, { setCat: 'executors' });
    assert.match(h, /id="set-model-lists"[^]*Claude models: live list of [^]*data-act="models-refresh"[^>]*>Refresh now/);
    assert.match(h, /id="set-policy\.executors\.planning\.model"[^]*?<span class="mchip"><span class="chip warn">not offered to this account<\/span><\/span>/);
    // an old list warns on its line
    fs.writeFileSync(catalogueFile(path.dirname(path.resolve(f.pa.state))), JSON.stringify(live({ at: new Date(Date.now() - STALE_MS - 60e3).toISOString() })));
    d = (await f.get('/api/settings?project=kestrel')).data;
    assert.equal(d.model_lists[0].stale, true);
    assert.match(settings(d, { setCat: 'executors' }), /<li data-harness="claude">Claude models: live list of [^<]*<span class="chip warn">no good refresh in 48 h<\/span>/);
  } finally { await f.done(); }
});

test('the settings review flags a change to a not-offered model (the fallback named) and lists the rows already on one; Save is not refused', async () => {
  const f = await fixture({ project: { policy: { lanes: {}, executors: { planning: { executor: 'planner', model: GONE, effort: 'xhigh' } } } } });
  try {
    fs.writeFileSync(catalogueFile(path.dirname(path.resolve(f.pa.state))), JSON.stringify(live({ at: new Date().toISOString() })));
    const g = (await f.get('/api/settings?project=kestrel')).data;
    const r = (await f.post('/api/settings/review', { project: 'kestrel', version: g.version, changes: { claude_model: 'fable' } })).data;
    assert.equal(r.ok, true);
    assert.ok(r.lines[0].flags.some(x => /^Fable 5\.2 is not offered to this account \(list of [^)]+\); a run that asks for it takes policy\.fallbacks\.fable_unavailable \(opus-xhigh\)$/.test(x)), JSON.stringify(r.lines[0].flags));
    assert.match(r.not_offered, /^In force on a model not offered: Planning: model: Fable 5\.2 is not offered to this account .*policy\.fallbacks\.fable_unavailable \(opus-xhigh\)$/i);
    const ok = (await f.post('/api/settings/review', { project: 'kestrel', version: g.version, changes: { claude_model: 'claude-opus-5-5' } })).data;
    assert.deepEqual(ok.lines[0].flags, []);
    const s = await f.post('/api/settings', { project: 'kestrel', version: g.version, changes: { claude_model: 'fable' } });
    assert.equal(s.status, 200, 'the save is not refused');
    assert.equal(JSON.parse(fs.readFileSync(f.budgetFile, 'utf8')).claude_model, 'fable', 'nothing is swapped');
  } finally { await f.done(); }
});
