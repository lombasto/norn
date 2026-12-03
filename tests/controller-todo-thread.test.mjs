// inbox-thread D1 fault 4 (2026-12-02): a controller session that wanted "what waits on me" counted the lines "(say|answer) by
// dashboard" in `rec show --full` and was told "the owner wrote" for a plain option tap. The records tell the two apart (say = a
// message to the controller, answer = a pick), but the controller's own feed did not: controllerTodo (norn_inbox, the boot digest's
// to_act) words an open question the same whether or not the owner's message waits for a reply. It says so - the one feed to read.
// reads: engine/lib/qthread.mjs, engine/lib/qshown.mjs, engine/lib/mcp.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, loadState } from '../engine/lib/records.mjs';
import { controllerTodo } from '../engine/lib/mcp.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');

test('controllerTodo: an open question whose owner message waits for a reply says so; a replied one and a plain open one do not', () => {
  const st = mkTmp('meta-todo-thread-');
  record(st, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'p3' } });
  for (const t of ['which ores?', 'which sleeve?']) record(st, { kind: 'question', ev: 'create', by: 'controller', data: { title: t, lane: 'p3', options: [{ key: 'a', text: 'x' }, { key: 'b', text: 'y' }] } });
  record(st, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'need more than 3-4 types', via: 'dashboard' } });
  let v = loadState(st);
  const waiting = controllerTodo(v.items['Q-1'], null, st, v), plain = controllerTodo(v.items['Q-2'], null, st, v);
  assert.equal(plain, 'open question');
  assert.notEqual(waiting, plain, 'a message waiting on the controller is not worded as a plain open question');
  assert.match(waiting, /owner wrote/i);
  record(st, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'controller', data: { text: 'taken in' } });
  v = loadState(st);
  assert.equal(controllerTodo(v.items['Q-1'], null, st, v), 'open question', 'replied: nothing waits on the controller any more');
});

// inbox-thread S4: `norn rec list` marks it too (the controller's CLI feed), the text row and --json; a reply clears the mark
test('norn rec list marks a question whose owner message waits for a reply (text and --json); a reply clears the mark', () => {
  const st = mkTmp('meta-todo-list-'), env = { ...process.env };
  for (const k of ['META_STATE', 'META_PROJECT', 'META_ROLE', 'META_RUN_ID']) delete env[k];
  const list = (...a) => { const r = spawnSync(process.execPath, [META, 'rec', 'list', '--state', st, '--kind', 'Q', ...a], { env, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  record(st, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'p3' } });
  for (const t of ['which ores?', 'which sleeve?']) record(st, { kind: 'question', ev: 'create', by: 'controller', data: { title: t, lane: 'p3', options: [{ key: 'a', text: 'x' }] } });
  record(st, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: 'need more than 3-4 types', via: 'dashboard' } });
  assert.deepEqual(list().trim().split(/\r?\n/), ['Q-1  open - owner wrote: reply in the thread  p3  which ores?', 'Q-2  open  p3  which sleeve?']);
  assert.deepEqual(JSON.parse(list('--json')).map(i => [i.id, i.owner_wrote]), [['Q-1', 1], ['Q-2', 0]], '--json: the owner messages waiting for a reply');
  record(st, { kind: 'question', ev: 'reply', id: 'Q-1', by: 'controller', data: { text: 'taken in' } });
  assert.equal(list().trim().split(/\r?\n/)[0], 'Q-1  open  p3  which ores?', 'replied: no mark');
  assert.equal(JSON.parse(list('--json'))[0].owner_wrote, 0);
});
