// run-closure S2: a brief's checklist is only its "## Checklist" list, a stated NOTES line ticks or skips an item, and an ended run's
// line says what the worker stated, never a guessed part count (engine/lib/progress.mjs briefPlan, checklist, runProgress). Pure.
// lane-state S4a: an ended run's count is its record's (end.stated, what `norn done` counted at its end), never the lane's notes
// as they read today; a running run reads the notes only when they were written since its chain started (notes_at).
import test from 'node:test';
import assert from 'node:assert/strict';
import { briefPlan, workInit, onWork, checklist, runProgress, statedTicks, stageNotes, notesFiles, laneStages } from '../engine/lib/progress.mjs';

const T0 = Date.parse('2026-11-30T10:00:00Z'), iso = m => new Date(T0 + m * 60000).toISOString();
const READ = '# task demo S2\n## Read first\n1. engine/lib/a.mjs\n2. engine/lib/b.mjs\n3. tests/a.test.mjs\n';
const LIST = '1. **Queue lock**: the queue takes a lock\n2. **Retry backoff**: failed sends retry with backoff\n3. **Digest table**: the digest lists the queue\n'
  + '4. **Settings row**: a setting for the backoff\n5. **Docs**: the README says how\n';
const FIVE = `${READ}\n## Checklist\n${LIST}\n## Tests\n1. one\n2. two\nTime budget 60 min\nDone: ## DONE\n`;
// count = the record's end.stated [done, total, not_done, not_stated] (none = `norn done` counted nothing)
const run = (state, outcome, o = {}, count = null) => ({ id: 'RUN-7', kind: 'run', state, created: iso(0), updated: iso(50), history: state === 'running' ? [] : [{ ev: 'end', ts: iso(50) }],
  ...(outcome ? { end: { outcome, ...(count ? { stated: { done: count[0], total: count[1], not_done: count[2], not_stated: count[3] } } : {}) } } : {}),
  data: { kind: 'worker', lane: 'demo', stage: 'S2', agent: 'implementer' }, ...o });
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
  const notes = '# NOTES\n## S2\n## Checklist\n1. done - 1111111 feat(queue)\n2. done - 2222222\n3. not done - the digest moved to S3 (owner)\n4. done - tests/settings.test.mjs\n5. done - README\n## DONE\n';
  const p = prog(run('exited', 'done', {}, [4, 5, 1, 0]), { notes });
  assert.equal(p.line, '4 of 5 · 1 not done');
  assert.deepEqual([p.done, p.total, p.skipped, p.unstated], [4, 5, 1, 0]);
  assert.deepEqual(p.items[2], { n: 3, title: 'Digest table', state: 'skipped', evidence: 'the digest moved to S3 (owner)', stated: true });
  assert.equal(p.items[0].evidence, '1111111 feat(queue)');
  assert.equal(prog(run('exited', 'done', {}, [5, 5, 0, 0]), { notes: notes.replace('3. not done - the digest moved to S3 (owner)', '3. done - 3333333') }).line, '5 of 5');
});

test('a DONE run with 5 declared items and nothing stated or matched reads "0 of 5 · 5 not stated"', () => {
  const p = prog(run('exited', 'done', {}, [0, 5, 0, 5]), { notes: '# NOTES\nsome words\n' });
  assert.equal(p.line, '0 of 5 · 5 not stated');
  assert.deepEqual([p.done, p.skipped, p.unstated], [0, 0, 5]);
});

test('a stopped run with 2 of 5 done reads "stopped at 2 of 5 · 3 not stated"; a hand-off names its outcome; no count in its record = no line', () => {
  const notes = '## S2\n## Checklist\n1. done - a\n2. done - b\n';
  assert.equal(prog(run('exited', 'stopped', {}, [2, 5, 0, 3]), { notes }).line, 'stopped at 2 of 5 · 3 not stated');
  assert.equal(prog(run('exited', 'handoff', {}, [2, 5, 0, 3]), { notes }).line, 'handoff at 2 of 5 · 3 not stated');
  assert.equal(prog(run('exited', 'stopped'), { brief: READ }).line, '');
  // the notes alone never make an ended run's line: `norn done` counted nothing into its record
  const none = prog(run('exited', 'stopped'), { notes });
  assert.deepEqual([none.line, none.items], ['', []]);
  // the lane's notes moved on after its end (a later round stated item 3): the line stays the record's, and the items that no longer
  // count as the record does are not shown
  const later = prog(run('exited', 'stopped', {}, [2, 5, 0, 3]), { notes: `${notes}3. done - c\n` });
  assert.deepEqual([later.line, later.items, later.done, later.unstated], ['stopped at 2 of 5 · 3 not stated', [], 2, 3]);
});

// 23 December: RUN-b-3466 stopped after 2 min with no commit and showed "5 of 5", each item done by a commit of 8 December: the ticks of another
// stage, whose checklist stood last in the lane's notes. Its own notes were in NOTES-CI-51071852344.md, which no reader looked at
test('a stage that states no checklist of its own never shows another stage\'s: not live, not at its end, not from a count kept before the rule', () => {
  const notes = '## S1\n## Checklist\n1. done - 22feac07\n2. done - f601f482\n3. done - a734728b\n4. done - x\n5. done - y\n## S2\n- the queue takes a lock: done\nread the log, found no cause\n';
  const live = prog(run('running'), { notes, notes_at: iso(5), now: T0 + 10 * 60000 });
  assert.deepEqual([live.line, live.items.map(x => x.state)], ['0 of 5 items done', ['doing', 'todo', 'todo', 'todo', 'todo']], 'its own line is evidence, the ticks of S1 are not');
  const old = run('exited', 'stopped'); old.end.checklist = { done: 5, total: 5, not_done: 0, not_stated: 0 };
  assert.deepEqual([prog(old, { notes }).line, prog(old, { notes }).items], ['', []]);
});

test('whose lines: the heading that names the stage, up to a heading of its rank that names another stage of the lane; the stage\'s own NOTES-<stage>.md', () => {
  const stages = ['S1', 'S2', 'S20', 'H1-CHECK', 'fix'], ticks = (notes, stage) => [...statedTicks(notes, stage, stages).ticks.keys()];
  const at = (h, rest = '') => `## S1\n## Checklist\n1. done - a\n${h}\n${rest}## Checklist\n2. done - b\n`;
  for (const h of ['## S2', '## S2 (RUN-7)', '# demo / S2 notes', '# NOTES: demo S2, 5 December']) assert.deepEqual(ticks(at(h), 'S2'), [2], h);
  assert.deepEqual(ticks(at('## S2', '## What was built\n### Open for S1\n## Fix (3036fdb4)\n## Tests\n'), 'S2'), [2], 'plain headings, a deeper one that names S1 and one that is a stage called by a plain word do not end it');
  assert.deepEqual(ticks(at('## S20'), 'S2'), [], 'S20 is not S2');
  // 24 December: 14 finished stages would have been refused, their lane's title names its first stage ("# ci-fix CI-47024227428 round 1") and ended every part below it
  const titled = '# demo / S1 notes\n## Checklist\n1. done - a\n## S2\n## Checklist\n2. done - b\n';
  assert.deepEqual([ticks(titled, 'S1'), ticks(titled, 'S2')], [[1], [2]], 'a title that names S1 does not take S2\'s part');
  assert.deepEqual(ticks('# demo S2 (after S1)\n## S1\n## Checklist\n1. done - a\n', 'S2'), [], 'a title that names S2 does not make S1\'s part S2\'s');
  assert.deepEqual(ticks(at('### S2'), 'S2'), [2], 'S2 under S1');
  assert.deepEqual(ticks(at('## S2', '## Left from S1\n## For H1-CHECK\n'), 'S2'), [2], 'a heading that mentions another stage further on does not end it');
  assert.deepEqual(ticks('## S1\n### For S2\n## Read next (S2)\n## Checklist\n1. done - a\n', 'S2'), [], 'nor does a mention of S2 start its part');
  assert.deepEqual(ticks(at('## S2 no checklist yet\n## H1-CHECK'), 'S2'), [], 'the next checklist is H1-CHECK\'s');
  assert.deepEqual(ticks(at('## S2') + '## S1 round 2\n## Checklist\n3. done - c\n## S2 (resumed)\nmore\n', 'S2'), [2], 'a resumed part with no checklist: the one before it');
  assert.deepEqual(ticks(at('## S2')), [2], 'no stage: the last one');
  const files = { 'n/NOTES.md': at('## S1 round 2'), 'n/NOTES-S2.md': '# what I found\n## Checklist\n3. done - c\n', 'n/NOTES-S20.md': 'no list\n' }, read = f => files[f] ?? null;
  assert.deepEqual(notesFiles('n\\NOTES.md', 'S2'), ['n\\NOTES.md', 'n/NOTES-S2.md']); assert.deepEqual([notesFiles(null, 'S2'), notesFiles('n/NOTES.md')], [[], ['n/NOTES.md']]);
  const own = stageNotes('n/NOTES.md', 'S2', read); assert.deepEqual([own.file, own.stage, ticks(own.notes, own.stage)], ['n/NOTES-S2.md', null, [3]]);
  const lane = stageNotes('n/NOTES.md', 'S20', read); assert.deepEqual([lane.file, lane.stage, ticks(lane.notes, lane.stage)], ['n/NOTES.md', 'S20', []], 'its own file holds no checklist: the lane\'s, by its heading');
  assert.deepEqual(laneStages({ a: { kind: 'run', data: { lane: 'x', stage: 'S1' } }, b: { kind: 'run', data: { lane: 'x', stage: 'S1' } }, c: { kind: 'run', data: { lane: 'y', stage: 'S9' } }, d: { kind: 'run', data: { lane: 'x' } } }, 'x'), ['S1']);
});

test('a stated "not done" beats a commit that matches the item', () => {
  const work = commit('1111111', 'feat(queue): the queue takes a lock before the fill');
  const plan = briefPlan(FIVE);
  assert.equal(checklist({ plan, work }).at(0).state, 'doing');   // the commit alone is evidence: doing, not done
  const its = checklist({ plan, work, notes: '## Checklist\n1. not done - the lock is S3\n' });
  assert.deepEqual([its[0].state, its[0].evidence], ['skipped', 'the lock is S3']);
});

test('a live run\'s line counts the items its NOTES state done: a commit alone ticks none (Q-b-129 a)', () => {
  const work = commit('1111111', 'feat(queue): the queue takes a lock before the fill'), p = prog(run('running'), { work, now: T0 + 10 * 60000 });
  assert.deepEqual([p.line, p.items[0].state, p.items[0].evidence], ['0 of 5 items done', 'doing', 'commit 1111111 "feat(queue): the queue takes a lock before the fill"']);
  assert.equal(prog(run('running'), { brief: READ, now: T0 + 10 * 60000 }).line, 'no numbered items in the brief');
});

test('a live run reads the notes only when they were written since its chain started (notes_at, ms or ISO); not given = they say nothing', () => {
  const notes = '## S2\n## Checklist\n1. done - a\n2. done - b\n', live = o => prog(run('running'), { notes, now: T0 + 10 * 60000, ...o }).line;
  assert.equal(live({ notes_at: iso(5) }), '2 of 5 items done');
  assert.equal(live({ notes_at: T0 }), '2 of 5 items done', 'written at its start counts');
  assert.equal(live({ notes_at: T0 - 1 }), '0 of 5 items done', 'written before it started: another run\'s notes');
  assert.equal(live({}), '0 of 5 items done');
  // a resumed session: its chain started with the session it resumes, so notes written in that session speak for it
  const r6 = run('exited', 'handoff', { id: 'RUN-6', created: iso(-30), history: [{ ev: 'end', ts: iso(-1) }] });
  const r7 = run('running', null, { data: { kind: 'worker', lane: 'demo', stage: 'S2', agent: 'implementer', resume_of: 'RUN-6' } }), runs = { 'RUN-6': r6, 'RUN-7': r7 };
  assert.equal(runProgress(r7, { runs, brief: FIVE, notes, notes_at: iso(-20), now: T0 + 10 * 60000 }).line, '2 of 5 items done');
  assert.equal(runProgress(r7, { runs, brief: FIVE, notes, notes_at: iso(-31), now: T0 + 10 * 60000 }).line, '0 of 5 items done');
});
