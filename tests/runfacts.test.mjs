// DWARVES S2 (DWARVES.md 2.2 R3-R5, R9): the box-score facts a worker run's start and end record - a brief's size, the files its Scope
// holds, git's --shortstat, the slop the run itself added, the done run a new one redoes. Pure: no git, no files.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { briefStats, scopeFiles, shortstat, slopCounts, redoOf } from '../engine/lib/runfacts.mjs';

const BRIEF = ['# lane / S2: a stage', '', 'Read first: NOTES.md', '', '## Build', '1. **engine/lib/a.mjs** (new): pure functions',
  '   - `f(x)` -> y', '   1. a nested step is the item\'s own detail', '2. **Start**: record it', '3) **End**: record that', '', '## Rules',
  '4. not a Build item', '', 'Scope: engine/lib/a.mjs, engine/lib/b/**, tests/a.test.mjs', 'Tests: tests/a.test.mjs', 'Done: both green', ''].join('\n');

test('briefStats: bytes, the numbered Build items, the Scope globs, the Tests line and the sha1 of the text', () => {
  const s = briefStats(BRIEF);
  assert.deepEqual(s, { bytes: Buffer.byteLength(BRIEF), items: 3, scope_globs: 3, tests: true, sha: crypto.createHash('sha1').update(BRIEF).digest('hex') });
  assert.equal(briefStats('é').bytes, 2, 'bytes, not characters');
  const bare = briefStats('# no build\n1. a list elsewhere\nScope: a.mjs\n');
  assert.equal(bare.items, 0); assert.equal(bare.tests, false); assert.equal(bare.scope_globs, 1);
  assert.equal(briefStats('## Build\n1. x\nTests:\n').tests, false, 'an empty Tests line is no Tests line');
});

test('scopeFiles: the files inside the globs (a glob, a bare file, a bare folder)', () => {
  const files = ['engine/lib/a.mjs', 'engine/lib/b/c.mjs', 'engine/lib/b/d/e.mjs', 'engine/lib/z.mjs', 'tests/a.test.mjs', 'docs/x.md'];
  assert.equal(scopeFiles(['engine/lib/a.mjs', 'engine/lib/b/**', 'tests/a.test.mjs'], files), 4);
  assert.equal(scopeFiles(['engine/lib/b'], files), 2, 'a bare folder holds every path under it');
  assert.equal(scopeFiles(['engine/lib/*.mjs'], files), 2);
  assert.equal(scopeFiles([], files), 0);
});

test('shortstat: one file, many files, insertions only, deletions only, an empty diff', () => {
  assert.deepEqual(shortstat(' 1 file changed, 1 insertion(+), 1 deletion(-)\n'), { files: 1, added: 1, removed: 1 });
  assert.deepEqual(shortstat(' 12 files changed, 340 insertions(+), 27 deletions(-)\n'), { files: 12, added: 340, removed: 27 });
  assert.deepEqual(shortstat(' 2 files changed, 9 insertions(+)\n'), { files: 2, added: 9, removed: 0 });
  assert.deepEqual(shortstat(' 1 file changed, 4 deletions(-)\n'), { files: 1, added: 0, removed: 4 });
  assert.deepEqual(shortstat(''), { files: 0, added: 0, removed: 0 });
});

test('slopCounts: per level over the findings the previous check did not have; a rule that could not run is no finding', () => {
  const fs_ = [{ level: 'BLOCK', fp: 'a' }, { level: 'WARN', fp: 'b' }, { level: 'WARN', fp: 'c' }, { level: 'INFO', fp: 'd' }, { level: 'WARN', fp: 'e', unrun: true }];
  assert.deepEqual(slopCounts(fs_), { block: 1, warn: 2, info: 1 });
  assert.deepEqual(slopCounts(fs_, []), { block: 1, warn: 2, info: 1 });
  assert.deepEqual(slopCounts(fs_, ['a', 'c']), { block: 0, warn: 1, info: 1 }, 'the branch had a and c before this run');
  assert.deepEqual(slopCounts([]), { block: 0, warn: 0, info: 0 });
});

test('redoOf: the latest earlier done or landed run of the lane and stage; a resume, another stage or a later run is none', () => {
  const run = (id, data, end = {}, extra = {}) => ({ id, kind: 'run', state: 'exited', data: { lane: 'L', stage: 'S1', ...data }, end, ...extra });
  const runs = [run('RUN-b-1', {}, { outcome: 'done' }), run('RUN-b-2', {}, { outcome: 'handoff' }), run('RUN-b-3', {}, { outcome: 'stopped' }, { landed: { why: 'ported' } }),
    run('RUN-b-4', { stage: 'S2' }, { outcome: 'done' }), run('RUN-b-5', { kind: 'checkin' }, { outcome: 'done' }), run('RUN-b-9', {}, { outcome: 'done' })];
  assert.equal(redoOf(runs, { lane: 'L', stage: 'S1', id: 'RUN-b-6' }), 'RUN-b-3', 'landed counts; the check-in and the later RUN-b-9 do not');
  assert.equal(redoOf(runs.slice(0, 2), { lane: 'L', stage: 'S1', id: 'RUN-b-6' }), 'RUN-b-1', 'done counts; a hand-off does not');
  assert.equal(redoOf(runs, { lane: 'L', stage: 'S1' }), 'RUN-b-9', 'at start every run on record is earlier');
  assert.equal(redoOf(runs, { lane: 'L', stage: 'S1', resumeOf: 'RUN-b-9' }), null, 'a resume continues its run: no redo');
  assert.equal(redoOf(runs, { lane: 'L', stage: 'S3' }), null);
  assert.equal(redoOf(runs, { lane: 'other', stage: 'S1' }), null);
  assert.equal(redoOf([run('RUN-b-1', { stage: undefined }, { outcome: 'done' })], { lane: 'L' }), 'RUN-b-1', 'no stage matches no stage');
});
