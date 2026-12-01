// RM-a-92 code-use S1: the rule that tells a real project from a fixture (codeuse.mjs useHome, PLAN 4.5). A layout under a mkTmp folder
// with `tmp` pointed elsewhere counts; each condition broken alone gives null.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanTmp } from './helpers/tmp.mjs';
import { useLayout } from './helpers/codeuse-fixture.mjs';
import { useHome } from '../engine/lib/codeuse.mjs';

after(cleanTmp);

// a repo folder of the layout holds the engine the rule is given; the real env is not used (it carries the test marks)
function setup(o = {}) {
  const L = useLayout({ repo: base => base + '/repo', ...o }), repo = L.base + '/repo';
  fs.mkdirSync(repo + '/engine', { recursive: true });
  return { ...L, engine: repo + '/engine', repo };
}
const home = (L, env = {}, argv = [], o = {}) => useHome({ META_ROOT: L.root, ...env }, argv, { tmp: L.tmp, engine: L.engine, ...o });

test('everything holds -> the home project: its name, state, repo root and project file', () => {
  const L = setup();
  assert.deepEqual(home(L), { name: 'norn', state: L.state, root: L.repo, file: L.projectFile });
  assert.deepEqual(home(L, { META_STATE: L.base + '/real-state' }, ['--state', L.base + '/other']), { name: 'norn', state: L.state, root: L.repo, file: L.projectFile });
});

test('each condition alone -> null', () => {
  const L = setup();
  assert.equal(home(L, { NODE_TEST_CONTEXT: 'child-v8' }), null, 'node --test');
  assert.equal(home(L, { META_TEST_OWNER: '1:2' }), null, 'a process a test started');
  assert.equal(home(L, {}, [], { tmp: L.base }), null, 'META_ROOT under the temp folder');
  const empty = L.base + '/empty-root';
  fs.mkdirSync(empty);
  assert.equal(home(L, { META_ROOT: empty }), null, 'no machine file');
  assert.equal(home(L, {}, ['rec', 'list', '--state', L.tmp + '/state/x']), null, '--state under the temp folder');
  assert.equal(home(L, { META_STATE: L.tmp + '/state/x' }), null, 'META_STATE under the temp folder');
  assert.equal(home(L, { META_RUN_STATE: L.tmp + '/state/x' }), null, 'META_RUN_STATE under the temp folder');
  assert.equal(home(L, {}, [], { engine: L.base + '/worktree/engine' }), null, 'the engine outside every project root (a lane worktree)');
  const off = setup({ policy: { code: { use: false } } });
  assert.equal(home(off), null, 'policy.code.use false');
  assert.notEqual(home(setup({ policy: { code: { use: true } } })), null, 'policy.code.use true');
});

test('a project whose state is under the temp folder is not a home', () => {
  const L = setup();
  assert.equal(home(L, {}, [], { tmp: path.dirname(L.state) }), null);
});
