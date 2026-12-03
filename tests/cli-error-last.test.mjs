// inbox-thread D1 fault 6 (owner 2026-12-02, hit four times that day): a refused `norn rec reply` / `norn mail send` printed the real
// error FIRST and the long usage line LAST, so a caller reading the tail (`| tail -1`) saw only the usage. The error is the last line.
// Fault 5's refusal (a --propose key that is no option) also names the proper form: an empty key, a ruling that picks no one option.
import test from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../engine/bin/norn.mjs';
import { record } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const ENV = { META_RUN_ID: '' };
async function cli(args) { const err = []; const c = await main(args, ENV, () => {}, x => err.push(...String(x).split(/\r?\n/))); return { c, err: err.filter(l => l.trim()) }; }
function state() {
  const st = mkTmp('meta-cli-err-');
  record(st, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } });
  record(st, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which ore?', lane: 'gen', options: [{ key: 'split', text: 'two families' }, { key: 'both', text: 'one list' }] } });
  return st;
}

test('rec reply: a refused --propose key ends stderr with the error (not the usage), and the error names the empty key', async () => {
  const st = state(), r = await cli(['rec', 'reply', 'Q-1', '--text', 'here is your rule', '--propose', 'ab|a and b together', '--state', st, '--as', 'controller']);
  assert.equal(r.c, 2);
  assert.match(r.err.at(-1), /^error: .*propose\.key/, `the last line is the error: ${JSON.stringify(r.err.at(-1)).slice(0, 160)}`);
  assert.match(r.err.at(-1), /empty/, 'the refusal names the form that works: an empty key = a ruling that picks no one option');
});

test('mail send: a subject over its limit ends stderr with the error, not the usage', async () => {
  const st = state(), r = await cli(['mail', 'send', '--to', 'role:checkin', '--subject', 'S'.repeat(121), '--body', 'b', '--state', st, '--as', 'controller']);
  assert.equal(r.c, 2);
  assert.match(r.err.at(-1), /^error: .*subject/, `the last line is the error: ${JSON.stringify(r.err.at(-1)).slice(0, 160)}`);
});

// inbox-thread S1b (DIAG point 6, NOTES-S1 PROPOSED a): a refusal by state, role, existence or the current options is no fault of the
// command line, so it prints the error alone; a shape error (a missing or malformed flag value) keeps the usage, which lists the flags
test('rec: a refusal by role, existence or state prints the error alone; a shape error keeps the usage, the error last', async () => {
  const refusals = [
    ['rec', 'add', 'directive', '--text', 'x', '--via', 'chat', '--as', 'checkin'],                // role
    ['rec', 'answer', 'Q-9', '--text', 'x', '--via', 'chat', '--as', 'owner'],                      // existence
    ['rec', 'show', 'Q-9', '--as', 'checkin'],                                                       // existence (rec show)
    ['rec', 'reply', 'Q-1', '--text', 'x', '--propose', 'ab|x', '--as', 'controller'],              // the current options
  ];
  for (const a of refusals) {
    const r = await cli([...a, '--state', state()]);
    assert.equal(r.c, 2, a.join(' '));
    assert.deepEqual(r.err.filter(l => /^usage: /.test(l)), [], `${a.join(' ')}: no usage on a refusal: ${r.err.join(' | ').slice(0, 300)}`);
    assert.match(r.err.at(-1), /^error: /, a.join(' '));
  }
  const shape = await cli(['rec', 'add', 'question', '--lane', 'gen', '--state', state(), '--as', 'checkin']);   // missing --title
  assert.equal(shape.c, 2);
  assert.match(shape.err[0], /^usage: norn rec add question/, 'a shape error keeps the usage, first');
  assert.match(shape.err.at(-1), /^error: title is required/);
});

test('code, code use, code graph, eval, slop and tests: a refused command line ends stderr with the error, after the usage', async () => {
  const cases = [['code', 'frob'], ['code', 'use', '--bogus'], ['code', 'graph', 'frob'], ['code', 'signals'], ['eval', 'nope'], ['eval', 'report', '--bogus'],
    ['slop', 'frob'], ['tests', 'frob']];
  for (const a of cases) {
    const r = await cli(a);
    assert.equal(r.c, 2, a.join(' '));
    assert.ok(r.err.some(l => /^usage: /.test(l)), `${a.join(' ')}: the usage is printed: ${r.err.join(' | ').slice(0, 200)}`);
    assert.match(r.err.at(-1), /^error: /, `${a.join(' ')}: the last line is the error: ${JSON.stringify(r.err.at(-1)).slice(0, 160)}`);
  }
});
