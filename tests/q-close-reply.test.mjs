// inbox-thread D1 fault 2 (sappers Q-74, 2026-12-02 20:06-20:07Z): the controller ruled Q-74 from the owner's thread sentence
// (`rec add decision --answers Q-74 --owner-words ...`: decision + answer + apply in one call), then `rec reply Q-74` was refused
// ("Q-74 is applied; reply needs open") - the owner waited in that thread for a reply that could not be written there.
// The form chosen (NOTES-D1 DECIDED-2, "close with a comment"): a text-only reply stands on an answered / applied question (a closing
// note; options / proposals stay open-only), and the decision that closes the question can carry that reply in the same act.
import test from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../engine/bin/norn.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { threadOf } from '../engine/lib/qthread.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const ENV = { META_RUN_ID: '' };
const cli = (st, args) => { const err = []; const c = main(['rec', ...args, '--state', st, '--as', 'controller'], ENV, () => {}, x => err.push(x)); return { c, err: err.join('\n') }; };
const OWNER = 'you can pick up other main guns but you equip one in the main gun slot first';
function asked() {
  const st = mkTmp('meta-q-close-');
  record(st, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'items' } });
  record(st, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'more than one main gun?', lane: 'items', options: [{ key: 'one', text: 'one' }, { key: 'any', text: 'any number' }] } });
  record(st, { kind: 'question', ev: 'say', id: 'Q-1', by: 'dashboard', data: { text: OWNER, via: 'dashboard' } });
  return st;
}
const rule = (st, extra = []) => cli(st, ['add', 'decision', '--lane', 'items', '--question', 'main guns', '--choice', 'carry any, use the equipped one', '--why', 'owner words', '--answers', 'Q-1', '--owner-words', OWNER, ...extra]);

test('a text-only reply stands in the thread of a question already applied (the closing note); options or a proposal there stay refused', () => {
  const st = asked();
  assert.equal(rule(st).c, 0);
  assert.equal(loadState(st).items['Q-1'].state, 'applied');
  const r = cli(st, ['reply', 'Q-1', '--text', 'Recorded as DEC-1 in your words.']);
  assert.equal(r.c, 0, `the closing reply is taken: ${r.err.split('\n')[0]}`);
  assert.deepEqual(threadOf(loadState(st).items['Q-1']).filter(x => x.ev === 'reply').map(x => x.text), ['Recorded as DEC-1 in your words.']);
  assert.equal(cli(st, ['reply', 'Q-1', '--text', 'new list', '--option', 'two|two guns|none']).c, 2, 'a revision on a closed question is refused');
});

test('the decision that closes the question carries the reply in the same act: the thread reads say, reply, answer', () => {
  const st = asked(), r = rule(st, ['--reply', 'Recorded as DEC-1 in your words: carry any number, use the one in the slot.']);
  assert.equal(r.c, 0, `one act: ${r.err.split('\n')[0]}`);
  const q = loadState(st).items['Q-1'];
  assert.equal(q.state, 'applied');
  assert.deepEqual(threadOf(q).map(x => x.ev), ['say', 'reply', 'answer']);
});
