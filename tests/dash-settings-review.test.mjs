// Settings review/save with a deferred reply and inert form controls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { acts, invalidateReview } from '../engine/dash/pages/settings.mjs';

function form(t) {
  const field = { value: '2', dataset: { key: 'cap', type: 'int', orig: '1' } }, was = globalThis.document;
  globalThis.document = { querySelectorAll: () => [field] };
  t.after(() => { if (was === undefined) delete globalThis.document; else globalThis.document = was; });
  const S = { project: 'p', tab: 'settings', setDirty: 1, setProfile: { name: 'A', cost: 'cheap' }, setVersion: 'v' };
  const box = {}, save = {}, writes = [], errors = [], replies = [], sent = Promise.withResolvers();
  const $ = id => ({ '#settings-diff': box, '#settings-save': save })[id];
  const post = (url, body) => {
    if (url === '/api/settings/review') { const r = Promise.withResolvers(); replies.push(r); return r.promise; }
    writes.push([url, body]); return sent.promise;
  };
  const review = () => acts['settings-review']({ dataset: { project: 'p', version: 'v' } }, { S, $, post, act: fn => fn(), err: m => errors.push(m) });
  const edit = () => { field.value = '3'; S.setProfile = { name: 'B', cost: 'quality' }; invalidateReview(S, $); };
  return { S, box, save, review, edit, replies, writes, errors, sent, field };
}
const answer = text => ({ lines: [{ text, flags: [] }] });
test('late review A cannot replace B; Save sends B once with the reviewed project, version and profile', async t => {
  const f = form(t), a = f.review(); f.edit(); const b = f.review();
  f.replies[1].resolve(answer('cap B')); await b;
  f.replies[0].resolve(answer('cap A')); await a;
  assert.match(f.box.innerHTML, /cap B/); assert.doesNotMatch(f.box.innerHTML, /cap A/);
  const click = f.save.onclick, saving = click(); click();
  f.sent.resolve(); await saving;
  assert.deepEqual(f.writes, [['/api/settings', { project: 'p', version: 'v', changes: { cap: 3 }, profile: { name: 'B', cost: 'quality' } }]]);
  assert.equal(f.S.setDirty, 0);
});

test('editing drops an existing Save, and a late review error cannot paint or report', async t => {
  const f = form(t), a = f.review(); f.replies[0].resolve(answer('A')); await a;
  const click = f.save.onclick; f.edit(); click();
  const b = f.review(); f.edit(); f.replies[1].reject(new Error('obsolete')); await b;
  assert.equal(f.box.innerHTML, ''); assert.deepEqual(f.errors, []); assert.deepEqual(f.writes, []);
});

test('Save rechecks the displayed project, disk version, profile and values even without an input event', async t => {
  const f = form(t), a = f.review(); f.replies[0].resolve(answer('A')); await a;
  for (const [obj, key, other] of [[f.S, 'project', 'q'], [f.S, 'setVersion', 'w'], [f.S.setProfile, 'name', 'other'], [f.field, 'value', '4']]) {
    const before = obj[key]; obj[key] = other; f.save.onclick(); obj[key] = before;
    assert.deepEqual(f.writes, [], key);
  }
});

test('an earlier save finishing cannot discard subsequent edits', async t => {
  const f = form(t), a = f.review(); f.replies[0].resolve(answer('A')); await a;
  const saving = f.save.onclick(); f.edit(); f.sent.resolve(); await saving;
  assert.equal(f.S.setDirty, 1); assert.equal(f.S.setProfile.name, 'B');
});
