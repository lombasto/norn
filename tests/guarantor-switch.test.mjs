// doc-findings-view H4b (PLAN-HOMES s.4 "The switch"): POST /api/guarantor switches one hook guarantor - a project's PH- rule by its
// file's mode (on <-> watch: off is watch), a built-in H- id by its policy switch (Settings' save) - each switch ONE file written and ONE
// decision naming the rule, the old and new state and the owner's why. Only the owner switches one off (DEC-b-228, Q-b-116 A): records.mjs
// refuses a decision that does from any other role; the route is the dashboard's (its token). An unknown id is refused by its name. H4b r2: the Docs > Guarantors button's act (context-acts.mjs)
// drives the route through the page's own POST (createPost: the token header).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { hookRulesDir } from '../engine/lib/scope.mjs';
import { guarantorSwitch } from '../engine/lib/rules.mjs';
import { acts } from '../engine/dash/pages/context-acts.mjs';
import { createPost } from '../engine/dash/home.mjs';

const RULE = { id: 'PH-no-stash', on: 'command', mode: 'on', rule: 'D-no-stash', program: 'git', args: '^stash( |$)', needles: ['stash'], say: 'no git stash in a run', explain: 'git stash is refused: its list is shared by every worktree',
  fixture: { hit: [{ tool_name: 'Bash', tool_input: { command: 'git stash' } }], miss: [{ tool_name: 'Bash', tool_input: { command: 'git status' } }] } };
const ruleFile = f => path.join(hookRulesDir(f.pa.project_dir), 'PH-no-stash.json');
const putRule = (f, x = {}) => { fs.mkdirSync(path.dirname(ruleFile(f)), { recursive: true }); fs.writeFileSync(ruleFile(f), JSON.stringify({ ...RULE, ...x }, null, 2) + '\n'); };
const switches = f => Object.values(loadState(f.pa.state).items).filter(i => i.kind === 'decision' && i.data?.guarantor);
const policyOf = f => JSON.parse(fs.readFileSync(f.pa.file, 'utf8')).policy;

test('a PH- rule: on -> watch writes the file\'s mode and one decision naming the rule, from, to and the why; watch -> on back', async () => {
  const f = await fixture();
  try {
    putRule(f);
    const r = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'on', to: 'watch', why: 'measure it a week first' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const j = JSON.parse(fs.readFileSync(ruleFile(f), 'utf8'));
    assert.equal(j.mode, 'watch'); assert.deepEqual({ ...j, mode: 'on' }, RULE, 'only the mode changed');
    const d = switches(f); assert.equal(d.length, 1);
    assert.deepEqual(d[0].data.guarantor, { id: 'PH-no-stash', from: 'on', to: 'watch' }); assert.equal(d[0].data.why, 'measure it a week first'); assert.equal(d[0].by, 'dashboard');
    assert.equal(r.data.decision, d[0].id); assert.deepEqual(r.data.written, [ruleFile(f).split('\\').join('/')]); assert.equal(r.data.state, 'watch');
    const b = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'watch', to: 'on', why: 'it held' });
    assert.equal(b.status, 200, JSON.stringify(b.data)); assert.equal(JSON.parse(fs.readFileSync(ruleFile(f), 'utf8')).mode, 'on'); assert.equal(switches(f).length, 2);
    const off = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'on', to: 'off', why: 'x' });
    assert.equal(off.status, 400); assert.match(off.data.error, /PH-no-stash[^]*on or watch/);
  } finally { await f.done(); }
});

test('a built-in H- id switches by its policy (one project file, one decision); one with no switch of its own is refused', async () => {
  const f = await fixture();
  try {
    const r = await f.post('/api/guarantor', { project: 'kestrel', id: 'H-tests-browser', from: 'on', to: 'off', why: 'page tests in runs for a week' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(policyOf(f).tests.browser, 'allow'); assert.equal(r.data.state, 'off');
    assert.deepEqual(r.data.written, [f.pa.file.split('\\').join('/')]);
    const d = switches(f); assert.equal(d.length, 1); assert.deepEqual(d[0].data.guarantor, { id: 'H-tests-browser', from: 'on', to: 'off' });
    const b = await f.post('/api/guarantor', { project: 'kestrel', id: 'H-tests-browser', from: 'off', to: 'on', why: 'back' });
    assert.equal(b.status, 200, JSON.stringify(b.data)); assert.equal(policyOf(f).tests.browser, 'ci');
    const k = await f.post('/api/guarantor', { project: 'kestrel', id: 'H-tree-kill', from: 'on', to: 'off', why: 'x' });
    assert.equal(k.status, 400); assert.match(k.data.error, /H-tree-kill has no switch/); assert.equal(switches(f).length, 2);
  } finally { await f.done(); }
});

test('the scope guard of a project in a subfolder of its repository: Settings and a guarantor say on with nothing stored, and each stores off; a project of a whole repository says off as before', async () => {
  const f = await fixture({ project: { subdir: 'apps/alpha' } }), key = 'policy.dod.scope';
  const row = async (project = 'kestrel') => { const d = (await f.get('/api/settings?project=' + project)).data, s = d.settings.find(x => x.key === key); return { version: d.version, says: [s.value, s.default, s.modified] }; };
  const send = async (route, to) => f.post(route, { project: 'kestrel', version: (await row()).version, changes: { [key]: to } });
  try {
    assert.deepEqual((await row()).says, ['on', 'on', false]); assert.deepEqual((await row('other')).says, ['off', 'off', false]);
    assert.match((await send('/api/settings/review', 'off')).data.lines[0].text, /: on -> off$/);
    const r = await send('/api/settings', 'off'); assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(policyOf(f).dod?.scope, 'off', 'off in words: the folder alone does not say it'); assert.deepEqual((await row()).says, ['off', 'on', true]);
    await send('/api/settings', 'on'); assert.deepEqual((await row()).says, ['on', 'on', false]);
    assert.equal(policyOf(f).dod, undefined, 'back to nothing stored: a stored "on" reads the same here and guards the check-ins too, which the folder alone does not');
    const alpha = { subdir: 'apps/alpha', policy: {} };
    assert.deepEqual(guarantorSwitch(alpha, 'H-rm-outside', 'off', { from: 'on' }), { id: 'H-rm-outside', from: 'on', to: 'off', key, value: 'off' });
    assert.throws(() => guarantorSwitch({ policy: {} }, 'H-rm-outside', 'off'), /H-rm-outside is off already/);
  } finally { await f.done(); }
});

test('only the owner switches a guarantor off: a non-owner decision that does is refused; the route needs the dashboard token; a stale from is 409', async () => {
  const f = await fixture();
  try {
    putRule(f);
    const data = to => ({ lane: 'guarantors', question: 'guarantor PH-no-stash', choice: `on -> ${to}`, why: 'x', guarantor: { id: 'PH-no-stash', from: 'on', to } });
    for (const by of ['checkin', 'controller']) assert.throws(() => record(f.pa.state, { kind: 'decision', ev: 'create', by, data: data('watch') }), /only the owner switches a guarantor off \(DEC-b-228\)/);
    assert.ok(record(f.pa.state, { kind: 'decision', ev: 'create', by: 'checkin', data: { ...data('on'), guarantor: { id: 'PH-no-stash', from: 'watch', to: 'on' } } }).id, 'switching one on is anyone\'s');
    assert.throws(() => record(f.pa.state, { kind: 'decision', ev: 'create', by: 'owner', data: { ...data('on'), guarantor: { id: 'PH-no-stash', from: 'on', to: 'gone' } } }), /guarantor\.to must be one of/);
    const n = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'on', to: 'watch', why: 'x' }, { 'x-dash-token': 'not-the-token' });
    assert.equal(n.status, 403); assert.equal(JSON.parse(fs.readFileSync(ruleFile(f), 'utf8')).mode, 'on');
    const s = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'watch', to: 'on', why: 'x' });
    assert.equal(s.status, 409); assert.match(s.data.error, /PH-no-stash is on now/);
    const w = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'on', to: 'watch' });
    assert.equal(w.status, 400); assert.match(w.data.error, /why/);
    assert.equal(switches(f).length, 1, 'nothing refused wrote a decision (the one is the check-in\'s switch on above)');
  } finally { await f.done(); }
});

test('an unknown id is refused naming it, a built-in and a PH- one alike; nothing written', async () => {
  const f = await fixture();
  try {
    for (const id of ['H-no-such', 'PH-no-such']) {
      const r = await f.post('/api/guarantor', { project: 'kestrel', id, from: 'on', to: 'watch', why: 'x' });
      assert.equal(r.status, 400); assert.match(r.data.error, new RegExp(`no hook guarantor ${id}`));
    }
    assert.equal(switches(f).length, 0);
  } finally { await f.done(); }
});

test('the Guarantors switch button (data-act guarantor-switch): asks the why, POSTs { project, id, from, to, why } with the page token, refreshes the view; a refusal shown by its message; no why, no POST', async () => {
  const f = await fixture(), seen = [], errs = [], asked = [], was = globalThis.prompt;
  const { post } = createPost({ fetch: (u, o) => { seen.push({ u, o }); return fetch(f.url + u, o); }, token: f.app.token });
  const S = { project: 'kestrel', parts: { docs: { key: 'k', data: {} } } }; let renders = 0;
  const c = { S, post, err: m => errs.push(m), render: () => { renders++; } }, btn = (to, from) => ({ dataset: { id: 'PH-no-stash', from, to }, disabled: false });
  let say = 'measure it a week first'; globalThis.prompt = q => { asked.push(q); return say; };
  try {
    putRule(f);
    const b = btn('watch', 'on'); await acts['guarantor-switch'](b, c);
    assert.match(asked[0], /PH-no-stash on -> watch/); assert.equal(seen.length, 1, String(errs));
    assert.equal(seen[0].u, '/api/guarantor'); assert.equal(seen[0].o.headers['x-dash-token'], f.app.token);
    assert.deepEqual(JSON.parse(seen[0].o.body), { project: 'kestrel', id: 'PH-no-stash', from: 'on', to: 'watch', why: 'measure it a week first' });
    assert.equal(JSON.parse(fs.readFileSync(ruleFile(f), 'utf8')).mode, 'watch'); assert.deepEqual(errs, []);
    assert.equal(S.parts.docs, undefined, 'the Docs part is fetched again'); assert.equal(renders, 1);
    const s = btn('on', 'on'); await acts['guarantor-switch'](s, c);   // stale from: 409
    assert.equal(errs.length, 1); assert.match(errs[0], /PH-no-stash is watch now/); assert.equal(s.disabled, false, 'a refused button can be pressed again'); assert.equal(renders, 1);
    await acts['guarantor-switch'](btn('off', 'watch'), c);   // a PH- rule has no off: 400
    assert.equal(errs.length, 2); assert.match(errs[1], /PH-no-stash[^]*on or watch/);
    for (say of [null, '  ']) await acts['guarantor-switch'](btn('on', 'watch'), c);
    assert.equal(seen.length, 3, 'a cancelled or empty why posts nothing'); assert.equal(JSON.parse(fs.readFileSync(ruleFile(f), 'utf8')).mode, 'watch');
  } finally { globalThis.prompt = was; await f.done(); }
});
