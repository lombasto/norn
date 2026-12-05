// doc-findings-view H4b (PLAN-HOMES s.4 "The switch"): POST /api/guarantor switches one hook guarantor - a project's PH- rule by its
// file's mode (on <-> watch: off is watch), a built-in H- id by its policy switch (Settings' save) - each switch ONE file written and ONE
// decision naming the rule, the old and new state and the owner's why. Only the owner switches one off (DEC-b-228, Q-b-116 A): records.mjs
// refuses a decision that does from any other role; the route is the dashboard's (its token). An unknown id is refused by its name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { hookRulesDir } from '../engine/lib/scope.mjs';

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

test('only the owner switches a guarantor off: a non-owner decision that does is refused; the route needs the dashboard token; a stale from is 409', async () => {
  const f = await fixture();
  try {
    putRule(f);
    const data = to => ({ lane: 'guarantors', question: 'guarantor PH-no-stash', choice: `on -> ${to}`, why: 'x', guarantor: { id: 'PH-no-stash', from: 'on', to } });
    for (const by of ['checkin', 'controller', 'worker']) assert.throws(() => record(f.pa.state, { kind: 'decision', ev: 'create', by, data: data('watch') }), /only the owner switches a guarantor off \(DEC-b-228\)/);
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
