// claim-scope S1: a work claim's scope is the PATH TOKENS of its brief's Scope line (collide.mjs readScope), never its words. `Scope: none`
// claims no path (none: true) and overlaps no claim by scope; a prose remark beside the paths adds no glob; prose alone or no line is the
// whole repo, as before; touched still counts. The case of 2026-12-01: a generated review brief held by another home's review stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workOf } from '../engine/lib/intents.mjs';
import { overlapOf, wholeRepo } from '../engine/lib/collide.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const t = mkTmp('meta-claim-scope-');
let k = 0;
/** the work claim of home `home` whose brief has the Scope line `scope` (null: no Scope: line) */
const claim = (home, scope, extra = {}) => {
  const brief = path.join(t, `brief-${k++}.md`);
  fs.writeFileSync(brief, `# task\n${scope === null ? '' : `Scope: ${scope}\n`}Tests: none\nDone: d\n`);
  return { ...workOf({ lane: `l${k}`, brief, state: t, worktree: null }, home, 'demo'), ...extra };
};
const NONE = 'none (a review; no code)';

test('Scope: none claims no path: two such claims do not overlap by scope, a shared item still overlaps', () => {
  const a = claim('a', NONE), b = claim('b', NONE);
  assert.deepEqual(a.scope, []); assert.equal(a.none, true); assert.equal(wholeRepo(a), false);
  assert.equal(overlapOf(a, b), null);
  assert.deepEqual(overlapOf({ ...a, items: ['RM-1'] }, { ...b, items: ['RM-1'] }), { kind: 'item', what: ['RM-1'] });
});

test('a prose remark beside the paths adds no glob: the claim holds the path tokens only', () => {
  const a = claim('a', 'docs/x/** (a review; no code)');
  assert.deepEqual(a.scope, ['docs/x/**']); assert.ok(!a.none);
  assert.equal(overlapOf(a, claim('b', NONE)), null);
  assert.deepEqual(overlapOf(claim('b', 'docs/x/a.md'), a), { kind: 'scope', what: ['docs/x/**'] });
  assert.deepEqual(overlapOf(a, claim('b', 'docs/x/a.md')), { kind: 'scope', what: ['docs/x/a.md'] });
});

test('no Scope: line, or a Scope line of prose with no path token: the whole repo, as before', () => {
  for (const s of [null, 'the files the plan gives']) {
    const a = claim('a', s);
    assert.deepEqual(a.scope, []); assert.ok(!a.none); assert.equal(wholeRepo(a), true, String(s));
    assert.equal(overlapOf(a, claim('b', 'src/x.mjs'))?.kind, 'scope');
  }
});

test('a none claim whose worktree touched a file overlaps by that file', () => {
  const a = claim('a', NONE, { touched: ['engine/lib/a.mjs'] });
  assert.deepEqual(overlapOf(claim('b', 'engine/lib/**'), a), { kind: 'scope', what: ['engine/lib/a.mjs'] });
});

test('2026-12-01: the generated review brief against a review stage of another home: no overlap', () => {
  const gen = claim('b', NONE), rev = claim('a', 'D:/reviews/run-closure/** (a review; no code)');
  assert.deepEqual(rev.scope, ['D:/reviews/run-closure/**']);
  assert.equal(overlapOf(gen, rev), null); assert.equal(overlapOf(rev, gen), null);
});
