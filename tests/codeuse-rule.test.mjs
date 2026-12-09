// RM-a-92 code-use S1: the rule that tells a real project from a fixture (codeuse.mjs useHome, PLAN 4.5). A layout under a mkTmp folder
// with `tmp` pointed elsewhere counts; each condition broken alone gives null. hook-cost S1: the answer kept in local/code-rule.json.
// RM-a-95 S5: rustUse, the one choice of a Rust part's binary (release or cov variant) and its profile's env, under the same rule.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanTmp } from './helpers/tmp.mjs';
import { useLayout } from './helpers/codeuse-fixture.mjs';
import { useHome, rustUse, RUST_USE } from '../engine/lib/codeuse.mjs';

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

// every fs.readFileSync of this process from now on, by path (config.mjs reads the machine and project files through it): n(file) -> the count
function readSpy() {
  const real = fs.readFileSync, seen = [];
  fs.readFileSync = (p, ...a) => { seen.push(String(p).split(path.sep).join('/')); return real(p, ...a); };
  return { n: f => seen.filter(x => x === f).length, reset: () => { seen.length = 0; }, done: () => { fs.readFileSync = real; } };
}

test('the rule answers from its cache: a second call with machine.json and the project files unchanged reads no project file', () => {
  const L = setup(), cache = L.root + '/local/code-rule.json', spy = readSpy();
  try {
    const first = home(L);
    assert.equal(spy.n(L.projectFile), 1);
    assert.ok(fs.existsSync(cache), 'the answer is kept in local/code-rule.json');
    spy.reset();
    assert.deepEqual(home(L), first);
    assert.equal(spy.n(L.projectFile), 0, 'a hit reads no project file');
    // the project file changed (policy.code.use off, a new mtime): a miss that reads it and answers from it
    const p = JSON.parse(fs.readFileSync(L.projectFile, 'utf8')), later = new Date(Date.now() + 60e3);
    fs.writeFileSync(L.projectFile, JSON.stringify({ ...p, policy: { code: { use: false } } }, null, 2) + '\n'); fs.utimesSync(L.projectFile, later, later);
    spy.reset();
    assert.equal(home(L), null, 'policy.code.use is off');
    assert.equal(spy.n(L.projectFile), 1);
    spy.reset();
    assert.equal(home(L), null);
    assert.equal(spy.n(L.projectFile), 0, 'the new answer is kept too');
    // a test process and a META_ROOT under the temp folder answer before the cache: no read of it, no write
    fs.rmSync(cache); spy.reset();
    assert.equal(home(L, { NODE_TEST_CONTEXT: 'child-v8' }), null);
    assert.equal(home(L, {}, [], { tmp: L.base }), null);
    assert.deepEqual([spy.n(cache), spy.n(L.projectFile), fs.existsSync(cache)], [0, 0, false]);
  } finally { spy.done(); }
});

// RM-a-95 S5: a cov variant beside the release binary in a store under the layout (no build: the files are empty, only their names count)
function rustSetup(o = {}) {
  const L = setup(o), bin = L.base + '/store/bin', sha = 'abcdef012345';
  fs.mkdirSync(bin, { recursive: true });
  const release = bin + `/norn-hook-${sha}.exe`, cov = bin + `/norn-hook-${sha}-cov.exe`;
  fs.writeFileSync(release, ''); fs.writeFileSync(cov, '');
  return { ...L, release, cov, sha };
}
const use = (L, o = {}) => rustUse('hook', { release: L.release, cov: L.cov, env: { META_ROOT: L.root }, argv: [], rule: { tmp: L.tmp, engine: L.engine }, rand: () => 0, ...o });

test('rustUse: a counted run of a part runs its cov variant with LLVM_PROFILE_FILE under <home state>/code/use/rust/<part>, one run in N', () => {
  const L = rustSetup(), u = use(L), N = RUST_USE.hook.every;
  assert.equal(u.exe, L.cov);
  assert.equal(u.counting, true);
  assert.deepEqual(u.env, { LLVM_PROFILE_FILE: `${L.state}/code/use/rust/hook/${L.sha}-%p-%m.profraw` }, 'named by the variant (export reads it against that binary), one file per process and module');
  assert.ok(fs.statSync(L.state + '/code/use/rust/hook').isDirectory(), 'its folder is made');
  assert.ok(N > 1);
  assert.equal(use(L, { rand: () => 1 / N - 1e-9 }).exe, L.cov, 'drawn: under 1 / N');
  const not = use(L, { rand: () => 1 / N });
  assert.deepEqual([not.exe, not.env, not.counting, not.why], [L.release, null, false, `not drawn (one run in ${N})`]);
  assert.equal(rustUse('jobguard', { release: 'r', cov: 'c', rand: () => 0 }).exe, 'r', 'a part with no rate is never counted');
});

test('rustUse: an uncounted run, a test, a fixture state or a lane worktree\'s engine get the release binary and no env', () => {
  const L = rustSetup();
  for (const [o, why] of [[{ env: { META_ROOT: L.root, NODE_TEST_CONTEXT: 'child-v8' } }, 'a test process'], [{ argv: ['--state', L.tmp + '/state/x'] }, 'its state is under the temp folder'],
    [{ rule: { tmp: L.tmp, engine: L.base + '/worktree/engine' } }, 'no project root holds this engine (a lane worktree)']]) {
    const u = use(L, o);
    assert.deepEqual([u.exe, u.env, u.counting, u.why], [L.release, null, false, why]);
  }
  assert.equal(fs.existsSync(L.state + '/code/use/rust'), false, 'nothing written for an uncounted run');
});

test('rustUse: a cov variant not built is never built: the release binary, and one reason kept for norn code use', () => {
  const L = rustSetup();
  fs.rmSync(L.cov);
  const u = use(L), kept = L.state + '/code/use/rust/hook/unbuilt';
  assert.deepEqual([u.exe, u.env, u.counting], [L.release, null, false]);
  assert.match(u.why, /hook part's cov variant is not built for its source .*: norn code use rust build hook$/);
  assert.equal(fs.readFileSync(kept, 'utf8'), u.why + '\n', 'one line');
  assert.deepEqual(fs.readdirSync(L.base + '/store/bin'), [path.basename(L.release)], 'no build: the store holds the release binary only');
  fs.writeFileSync(L.cov, '');
  assert.equal(use(L).exe, L.cov);
  assert.equal(fs.existsSync(kept), false, 'built since: the reason is gone');
});
