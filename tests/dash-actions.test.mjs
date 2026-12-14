// The Settings button must reach the same handler through the instrumented shell table.
// reads: engine/dash/index.html
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { ENGINE } from './helpers/dash-fixture.mjs';
import { acts as settingsActs, settings } from '../engine/dash/pages/settings.mjs';

test('Save names resolves through the shell, counts once, and shows success or failure', async t => {
  const html = fs.readFileSync(`${ENGINE}/dash/index.html`, 'utf8');
  const counts = [];
  const registered = vm.runInNewContext(html.slice(html.indexOf('const ACTS ='), html.indexOf('const C = { S, render:')) + 'ACTS;', {
    laneActs: {}, runActs: {}, contextActs: {}, spendActs: {}, slopActs: {}, inboxActs: {}, ledgerActs: {}, dwarfActs: {}, tcActs: {}, settingsActs,
    reloadKeep() {}, remotePair() {}, useCount: { count: (...x) => counts.push(x) },
  });
  const page = settings({ project: 'kestrel', sections: [{ id: 'sync', subs: [{ pane: true, id: 'machine' }] }], settings: [], sync: { home: 'a' } }, {});
  const [, act, project] = /data-act="([^"]+)" data-project="([^"]+)">Save names/.exec(page);
  const b = { dataset: { act, project } }, o = {}, calls = [], S = { project: 'kestrel', syncOut: {} };
  const i = { dataset: { homeName: 'a', orig: '' }, value: ' Desk ' }, was = globalThis.document;
  t.after(() => { if (was === undefined) delete globalThis.document; else globalThis.document = was; });
  globalThis.document = { getElementById: id => id === 'sync-names-out' && o, querySelectorAll: () => [i, { dataset: { orig: 'Kept' }, value: 'Kept' }] };
  let renders = 0;
  const c = { S, render: () => renders++, post: async (...x) => calls.push(x) };
  await registered[act](b, c);
  assert.deepEqual(calls, [['/api/sync/name', { project: 'kestrel', home: 'a', name: 'Desk' }]]);
  assert.deepEqual(counts, [['/pages/settings.mjs', 'home-names-save']]);
  assert.match(o.textContent, /Saved/); assert.equal(S.syncOut.names, o.textContent); assert.equal(renders, 1);
  i.value = 'Other';
  await registered[act](b, { ...c, post: async () => { throw new Error('name refused'); } });
  assert.equal(o.textContent, 'name refused'); assert.equal(b.disabled, false); assert.equal(renders, 1);
});
