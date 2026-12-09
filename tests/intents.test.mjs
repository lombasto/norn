// scope-prose S1 (RM-a-109): the work claim intents.mjs workOf builds from a brief's Scope line. A line of prose with no path token
// ("(notes and evidence only)") claims its touched files only and says why, never the whole repo: on 4 Dec such a brief held every run of
// the other home (MAIL-a-649, MAIL-a-620). No Scope: line is still the whole repo (SPEC 5, the safe reading); `Scope: none` claims no path.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workOf, gatherIntents } from '../engine/lib/intents.mjs';
import { record } from '../engine/lib/records.mjs';
import { overlapOf, wholeRepo, scopeOf, whyOf } from '../engine/lib/collide.mjs';
import { claimHold, workKey } from '../engine/lib/claims.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const t = mkTmp('meta-intents-');
let k = 0;
/** the work claim of home `home` whose brief has the Scope line `scope` (null: no Scope: line) */
const claim = (home, scope, extra = {}) => {
  const brief = path.join(t, `brief-${k++}.md`);
  fs.writeFileSync(brief, `# task\n${scope === null ? '' : `Scope: ${scope}\n`}Tests: none\nDone: d\n`);
  return { ...workOf({ lane: `l${k}`, brief, state: t, worktree: null }, home, 'demo'), ...extra };
};
const PROSE = '(notes and evidence only)';

test('a Scope line of prose with no path claims only its touched files, never **', () => {
  const a = claim('a', PROSE, { touched: ['docs/n.md'] });
  assert.deepEqual(a.scope, []); assert.equal(a.none, true); assert.equal(wholeRepo(a), false);
  assert.equal(a.scope_why, 'Scope line names no path: touched files only');
  assert.deepEqual(scopeOf(a), ['docs/n.md']);
  assert.equal(overlapOf(claim('b', 'engine/lib/**'), a), null);
  const b = claim('b', 'docs/**'), h = overlapOf(b, a);
  assert.deepEqual(h, { kind: 'scope', what: ['docs/n.md'] });
  // the hold a reader sees names the reason, through the claims pre-check
  const held = claimHold({ [workKey('demo', 'a', a.lane)]: { ...a, kind: 'work' } }, b);
  assert.match(held.why, /scope overlaps a\/l\d+: docs\/n\.md \(Scope line names no path: touched files only\)/);
  assert.match(whyOf({ ...h, home: 'a', lane: 'x', scopeWhy: a.scope_why }), /Scope line names no path/);
});

test('no Scope line still claims the whole repo', () => {
  const a = claim('a', null);
  assert.deepEqual(a.scope, []); assert.ok(!a.none); assert.equal(a.scope_why, undefined); assert.equal(wholeRepo(a), true);
  assert.deepEqual(scopeOf(a), ['**']);
  assert.equal(overlapOf(a, claim('b', 'src/x.mjs'))?.kind, 'scope');
});

test('Scope: none claims no path', () => {
  const a = claim('a', 'none');
  assert.deepEqual(a.scope, []); assert.equal(a.none, true); assert.equal(a.scope_why, undefined); assert.equal(wholeRepo(a), false);
  assert.deepEqual(scopeOf(a), []);
  assert.equal(overlapOf(a, claim('b', 'src/x.mjs')), null);
});

// collide-scope S1 (COL-b-804): a lane keeps one deliverable across its stages; a later stage's `done` names its own run. The unlanded
// intent is that run's (its stage, its Scope) with the newest tip - not the first stage's that created the record.
test('a deliverable created by stage A, merged, then done again by stage B: the unlanded intent carries B\'s run, stage and Scope, and the newest tip', () => {
  const state = path.join(t, 'state-dlv'); fs.mkdirSync(state, { recursive: true });
  const brief = (n, scope) => { const f = path.join(t, `lane-${n}.md`); fs.writeFileSync(f, `# looks ${n}\nScope: ${scope}\nTests: none\nDone: d\n`); return f; };
  const run = (stage, b) => { const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'looks', stage, brief: b } }).id;
    record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0 } }); return id; };
  const a = run('B1', brief('B1', 'web/icons.mjs web/shell.mjs')), b = run('B2', brief('B2', 'web/cwindow.mjs'));
  const d = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'r', branch: 'norn/looks', tip: 'aaa', lane: 'looks', run: a, delivers: 'B1', source: 'run' } }).id;
  record(state, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', tip: 'aaa' } });
  record(state, { kind: 'deliverable', ev: 'done', id: d, by: 'launcher', data: { run: b, tip: 'bbb', delivers: 'B2' } });
  const [x] = gatherIntents({ state, repo: null }).intents.filter(y => y.lane === 'looks');
  assert.deepEqual([x.state, x.dlv, x.run, x.stage, x.scope, x.tip], ['unlanded', d, b, 'B2', ['web/cwindow.mjs'], 'bbb']);
});
