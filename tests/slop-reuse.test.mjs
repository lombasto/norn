// A stored check describes one diff and one rule selection. A reduced check must not pass a full door or run end.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { NO_TOOL } from './helpers/slop.mjs';
import { loadRules, slopCheck } from '../engine/lib/slop/check.mjs';
import { slopCmd } from '../engine/lib/slop/cli.mjs';
import { doorCheck } from '../engine/lib/slop/door.mjs';
import { hostWrite, slopChecks } from '../engine/lib/slop/host.mjs';
import { projectSlop, endCheck } from '../engine/lib/slop/runend.mjs';

test.after(cleanTmp);
test('a reduced machine check and a check against another base both miss; a sufficient check is reused by both readers', () => {
  const repo = mkTmp('slop-bases-'), branch = 'feat/x', projectDir = mkTmp('slop-project-');
  const dir = path.join(projectDir, 'rules', 'slop');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'overrides.json'), JSON.stringify(Object.fromEntries(loadRules().map(r => [r.id, { enabled: ['K15', 'K28'].includes(r.id) }]))));
  const [old, base, head] = fastRepo(repo, [
    { ref: 'old', msg: 'old', files: { a: 'x\n' } },
    { ref: 'main', from: 0, msg: 'main', files: { b: 'y\n' } },
    { ref: branch, from: 1, msg: 'work', files: { c: 'z\n' } },
  ], { head: branch });
  const rules = projectSlop({ projectDir }).rules, reduced = slopCheck({ repo, base, head, rules, machine: false, tool: NO_TOOL }), other = slopCheck({ repo, base: old, head, rules, tool: NO_TOOL });
  const state = mkTmp('slop-door-'), args = { repo, branch, head, state, projectDir, tool: NO_TOOL };
  assert.equal(slopCmd(['check', '--ci', '--repo', repo], { where: () => ({ state, project: { project_dir: projectDir } }), out: () => {} }), 0);
  assert.deepEqual(slopChecks(state), [], 'a state-backed --ci check without --diff does not publish a local check');
  hostWrite(state, { type: 'check', branch, ...reduced });
  const full = doorCheck(args);
  assert.equal(full.ran, true);
  assert.notEqual(full.check.hash, reduced.hash);
  assert.deepEqual([full.check.base, other.base, other.hash], [base, old, full.check.hash]);
  assert.equal(doorCheck(args).ran, false);
  assert.equal(endCheck({ repo, state, projectDir }).result, null);
  for (const stale of [reduced, other]) {
    const fresh = mkTmp('slop-end-'), door = mkTmp('slop-door-');
    for (const s of [fresh, door]) hostWrite(s, { type: 'check', branch, ...stale, blocks: [] });
    assert.deepEqual([1, 2].map(() => doorCheck({ ...args, state: door }).ran), [true, false], 'the door runs its own check once');
    assert.ok(endCheck({ repo, state: fresh, projectDir }).result);
    assert.equal(endCheck({ repo, state: fresh, projectDir }).result, null);
  }
});
