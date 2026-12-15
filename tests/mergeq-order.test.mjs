// Merge queue order must not depend on the order of the deliverables view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeQueue } from '../engine/lib/mergeq.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const now = Date.parse('2026-11-08T12:00:00Z');
const row = (id, hours = 1) => ({ id, branch: `feat/${id}`, state: 'done', record_state: 'open', done_utc: new Date(now - hours * 3600e3).toISOString() });
function order(rows) {
  const stateDir = mkTmp('mq-order-'), project = { root: stateDir, policy: { slop: { enabled: false } } };
  return mergeQueue({ stateDir, project, now, view: { rows }, git: () => null }).rows.map(r => r.id);
}

test('higher MR scores come first, then lower bare deliverable numbers', () => {
  assert.deepEqual(order([row('DLV-10'), row('DLV-2'), row('DLV-20', 2)]), ['DLV-20', 'DLV-2', 'DLV-10']);
});

test('equal MR scores: bare and home-qualified deliverables sort by trailing number, then full id', () => {
  const rows = [row('DLV-b2-12'), row('DLV-c-9'), row('DLV-2'), row('DLV-b2-9'), row('DLV-10')];
  const expected = ['DLV-2', 'DLV-b2-9', 'DLV-c-9', 'DLV-10', 'DLV-b2-12'];
  assert.deepEqual(order(rows), expected);
  assert.deepEqual(order(rows.reverse()), expected);
});
