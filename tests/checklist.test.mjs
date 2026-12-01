// run-closure S2: a brief's checklist is only its "## Checklist" list, a stated NOTES line ticks or skips an item, and an ended run's
// line says what the worker stated, never a guessed part count (engine/lib/progress.mjs briefPlan, checklist, runProgress). Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { briefPlan, workInit, onWork, checklist, runProgress } from '../engine/lib/progress.mjs';

const T0 = Date.parse('2026-11-30T10:00:00Z'), iso = m => new Date(T0 + m * 60000).toISOString();
const READ = '# task demo S2\n## Read first\n1. engine/lib/a.mjs\n2. engine/lib/b.mjs\n3. tests/a.test.mjs\n';
const LIST = '1. **Queue lock**: the queue takes a lock\n2. **Retry backoff**: failed sends retry with backoff\n3. **Digest table**: the digest lists the queue\n'
  + '4. **Settings row**: a setting for the backoff\n5. **Docs**: the README says how\n';
const FIVE = `${READ}\n## Checklist\n${LIST}\n## Tests\n1. one\n2. two\nTime budget 60 min\nDone: ## DONE\n`;
const run = (state, outcome, o = {}) => ({ id: 'RUN-7', kind: 'run', state, created: iso(0), updated: iso(50), history: state === 'running' ? [] : [{ ev: 'end', ts: iso(50) }],
  ...(outcome ? { end: { outcome } } : {}), data: { kind: 'worker', lane: 'demo', stage: 'S2', agent: 'implementer' }, ...o });
const prog = (r, o = {}) => runProgress(r, { runs: { [r.id]: r }, brief: FIVE, now: T0 + 60 * 60000, ...o });
const commit = (sha, subject) => { const w = workInit();
  onWork(w, { type: 'assistant', timestamp: iso(5), message: { content: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: { command: `git commit -m "${subject}"` } }] } });
  onWork(w, { type: 'user', timestamp: iso(6), message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: `[norn/demo ${sha}] ${subject}` }] } });
  return w; };

test('a brief whose first numbered list is under "## Read first" and that has no "## Checklist" has 0 items', () => {
  assert.equal(briefPlan(`${READ}\n## Do\n1. First\n2. Find the cause\n`).items.length, 0);
});

test('a brief with "## Checklist" after a "## Read first" list reads only the checklist\'s items (any level, any case)', () => {
  const p = briefPlan(FIVE);
  assert.deepEqual(p.items.map(x => x.title), ['Queue lock', 'Retry backoff', 'Digest table', 'Settings row', 'Docs']);
  assert.equal(p.budget_min, 60);
  assert.deepEqual(briefPlan(`${READ}### CHECKLIST\n1. **Alpha**: a\n2. **Beta**: b\n`).items.map(x => x.title), ['Alpha', 'Beta']);
});

test('a DONE run with no declared checklist has an empty line and total 0', () => {
  const p = prog(run('exited', 'done'), { brief: READ });
  assert.equal(p.line, '');
  assert.equal(p.total, 0);
});

test('a DONE run with 5 declared items, 4 stated done and 1 stated not done reads "4 of 5 · 1 not done" and carries the why', () => {
  const notes = '# NOTES\n## Checklist\n1. done - 1111111 feat(queue)\n2. done - 2222222\n3. not done - the digest moved to S3 (owner)\n4. done - tests/settings.test.mjs\n5. done - README\n## DONE\n';
  const p = prog(run('exited', 'done'), { notes });
  assert.equal(p.line, '4 of 5 · 1 not done');
  assert.deepEqual([p.done, p.total, p.skipped, p.unstated], [4, 5, 1, 0]);
  assert.deepEqual(p.items[2], { n: 3, title: 'Digest table', state: 'skipped', evidence: 'the digest moved to S3 (owner)', stated: true });
  assert.equal(p.items[0].evidence, '1111111 feat(queue)');
  assert.equal(prog(run('exited', 'done'), { notes: notes.replace('3. not done - the digest moved to S3 (owner)', '3. done - 3333333') }).line, '5 of 5');
});

test('a DONE run with 5 declared items and nothing stated or matched reads "0 of 5 confirmed · 5 not stated"', () => {
  const p = prog(run('exited', 'done'), { notes: '# NOTES\nsome words\n' });
  assert.equal(p.line, '0 of 5 confirmed · 5 not stated');
  assert.deepEqual([p.done, p.skipped, p.unstated], [0, 0, 5]);
});

test('a stopped run with 2 of 5 done reads "stopped at 2 of 5"; a hand-off names its outcome', () => {
  const notes = '## Checklist\n1. done - a\n2. done - b\n';
  assert.equal(prog(run('exited', 'stopped'), { notes }).line, 'stopped at 2 of 5');
  assert.equal(prog(run('exited', 'handoff'), { notes }).line, 'handoff at 2 of 5');
  assert.equal(prog(run('exited', 'stopped'), { brief: READ }).line, '');
});

test('a stated "not done" beats a commit that matches the item', () => {
  const work = commit('1111111', 'feat(queue): the queue takes a lock before the fill');
  const plan = briefPlan(FIVE);
  assert.equal(checklist({ plan, work }).at(0).state, 'done');   // the commit alone ticks it
  const its = checklist({ plan, work, notes: '## Checklist\n1. not done - the lock is S3\n' });
  assert.deepEqual([its[0].state, its[0].evidence], ['skipped', 'the lock is S3']);
});

test('a live run\'s line is what it was before this stage', () => {
  const work = commit('1111111', 'feat(queue): the queue takes a lock before the fill');
  assert.equal(prog(run('running'), { work, now: T0 + 10 * 60000 }).line, '1 of 5 items done');
  assert.equal(prog(run('running'), { brief: READ, now: T0 + 10 * 60000 }).line, 'no numbered items in the brief');
});
