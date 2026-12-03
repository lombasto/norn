// b86-gaps S6 (gap 5, owner Q-b-92 a): the live dashboard restarts itself after a pull changed engine code, never during a chat turn.
// Fakes only: no git, no real restart, no dashboard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { staleCheck } from '../engine/lib/dashstale.mjs';
import { turnRunning } from '../engine/lib/chat.mjs';

// a fake checkout: head = HEAD now; changed = { '<a>..<b>': [files under engine/] }; every git call is logged
function fake(head, changed = {}) {
  const f = { head, calls: [], restarts: 0, busy: false, seen: new Set() };
  f.o = { dir: '/norn', startHead: 'h0', seen: f.seen, busy: () => f.busy, restart: () => { f.restarts++; },
    git: args => { f.calls.push(args.join(' ')); if (args[0] === 'rev-parse') return f.head; if (args[0] === 'diff') return (changed[`${args[2]}..${args[3]}`] || []).join('\n'); return null; } };
  return f;
}

test('HEAD unchanged: no diff, no restart', () => {
  const f = fake('h0');
  staleCheck(f.o);
  assert.equal(f.restarts, 0);
  assert.deepEqual(f.calls, ['rev-parse HEAD']);
});

test('HEAD moved with only docs/ changed: no restart, that HEAD is not diffed again', () => {
  const f = fake('h1', {});
  staleCheck(f.o); staleCheck(f.o);
  assert.equal(f.restarts, 0);
  assert.equal(f.calls.filter(c => c.startsWith('diff')).length, 1);
  assert.match(f.calls[1], /^diff --name-only h0 h1 -- engine\/$/);
});

test('engine/ changed and a chat turn running: wait; idle the next minute: one restart; the same HEAD again: none', () => {
  const f = fake('h1', { 'h0..h1': ['engine/lib/x.mjs'] });
  f.busy = true;
  staleCheck(f.o);
  assert.equal(f.restarts, 0, 'busy: waits');
  f.busy = false;
  staleCheck(f.o);
  assert.equal(f.restarts, 1, 'idle: restarts');
  staleCheck(f.o); staleCheck(f.o);
  assert.equal(f.restarts, 1, 'once per HEAD');
});

test('a failed git call (no HEAD) does nothing', () => {
  const f = fake(null);
  staleCheck(f.o);
  assert.equal(f.restarts, 0);
});

test('turnRunning: an owner line with no turn after it = busy; a turn, stop or Norn answer after it = idle', () => {
  const seg = { kind: 'segment', n: 1 };
  assert.equal(turnRunning([]), false);
  assert.equal(turnRunning([seg, { kind: 'owner', text: 'hi' }]), true);
  assert.equal(turnRunning([seg, { kind: 'owner', text: 'hi' }, { kind: 'start' }, { kind: 'text', text: '...' }]), true);
  assert.equal(turnRunning([seg, { kind: 'owner', text: 'hi' }, { kind: 'text' }, { kind: 'turn' }]), false);
  assert.equal(turnRunning([seg, { kind: 'owner', text: 'hi' }, { kind: 'stop', why: 'exit' }]), false);
  assert.equal(turnRunning([seg, { kind: 'owner', text: '/model', cmd: 'model' }, { kind: 'norn', text: 'opus', cmd: 'model' }]), false);
  assert.equal(turnRunning([seg, { kind: 'owner', text: 'a' }, { kind: 'turn' }, { kind: 'owner', text: 'b' }]), true);
});
