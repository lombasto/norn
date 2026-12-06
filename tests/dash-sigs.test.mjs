// dash-speed S11b (RM-b-82): the stream's `derived` signatures hash what a page shows minus its clock-derived fields, plus the hour.
// A deliverable row's age (days, park.days, 0.1-day steps), the roadmap tree's idle days and generated stamp and the plan's now moved
// the hash on every refresh only because a clock moved, so `derived` fired for dlv / roadmap / plan with nothing new to show. The hash
// functions are pure (the hour is an argument): routes/lanes.mjs dlvHash, planHash; routes/roadmap.mjs treeHash over rmSlimTree.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dlvHash, planHash } from '../engine/dash/routes/lanes.mjs';
import { treeHash, rmSlimTree } from '../engine/dash/routes/roadmap.mjs';

const H = 493500;   // an hour number (Date.now() / 3600e3, floored)
const row = (o = {}) => ({ id: 'DLV-1', branch: 'norn/x', tip: 'a1', state: 'done', days: 1.2, behind: 0, project: 'kestrel', ...o });

test('sigs: two deliverable row sets that differ only in days / park.days hash equal; a changed tip, error or hour does not', () => {
  const a = [row(), row({ id: 'DLV-2', park: { why: 'later', days: 3.1, expired: false } })];
  const b = [row({ days: 1.3 }), row({ id: 'DLV-2', park: { why: 'later', days: 3.2, expired: false } })];
  assert.equal(dlvHash(a, null, H), dlvHash(b, null, H), 'only the ages moved');
  assert.notEqual(dlvHash(a, null, H), dlvHash([row({ tip: 'b2' }), a[1]], null, H), 'a new tip is a change');
  assert.notEqual(dlvHash(a, null, H), dlvHash(a, 'deliverables: boom', H), 'an error is a change');
  assert.notEqual(dlvHash(a, null, H), dlvHash(a, null, H + 1), 'the hour: a page age word is at most an hour old');
  assert.equal(dlvHash(a, null, H), dlvHash(a, null, H), 'pure');
  assert.deepEqual(a[0].days, 1.2, 'the rows are not changed');
});

test('sigs: the plan hash leaves now out, keeps the rest and the hour', () => {
  const p = { project: 'kestrel', now: '2026-12-06T10:00:00.000Z', upnext: [{ id: 'RUN-1' }] };
  assert.equal(planHash(p, H), planHash({ ...p, now: '2026-12-06T10:01:00.000Z' }, H));
  assert.notEqual(planHash(p, H), planHash({ ...p, upnext: [] }, H));
  assert.notEqual(planHash(p, H), planHash(p, H + 1));
});

const item = (o = {}) => ({ id: 'RM-2', kind: 'item', title: 'door', horizon: 'now', state: 'open', phase: 'future', first: '2026-12-01T00:00:00Z', stages: [], spans: [],
  flags: { claimed: null, drift: [], idle: 5, gone: [] }, children: [], ...o });
const tree = (o = {}, it = {}) => ({ project: 'kestrel', generated: '2026-12-06T10:00:00.000Z', counts: { items: 1, idle: 1 }, unplaced: [],
  themes: [{ id: 'RM-1', kind: 'theme', title: 'Core', state: 'open', counts: { items: 1 }, children: [item(it)] }], ...o });

test('sigs: two roadmap trees that differ only in generated and an idle item\'s day count hash equal; a changed title or the idle flag itself does not', () => {
  const a = rmSlimTree(tree()), b = rmSlimTree(tree({ generated: '2026-12-06T10:05:00.000Z' }, { flags: { claimed: null, drift: [], idle: 6, gone: [] } }));
  assert.equal(treeHash(a, H), treeHash(b, H), 'only the clock moved');
  assert.notEqual(treeHash(a, H), treeHash(rmSlimTree(tree({}, { title: 'new door' })), H), 'a new title is a change');
  assert.notEqual(treeHash(a, H), treeHash(rmSlimTree(tree({ counts: { items: 1, idle: 0 } }, { flags: { claimed: null, drift: [], idle: null, gone: [] } })), H), 'idle set / cleared is a change');
  assert.notEqual(treeHash(a, H), treeHash(a, H + 1), 'the hour');
  assert.equal(a.themes[0].children[0].flags.idle, 5, 'the slim tree the page gets keeps its idle days');
});
