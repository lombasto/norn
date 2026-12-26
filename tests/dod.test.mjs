// META-DOD 1 (owner DIR-68): the Definition of Ready (a brief's Scope / Tests / Done lines, checked by `norn run` per policy.dod.ready)
// and the Definition of Done (Norn's own check at the run end: a clean tree, every changed path in Scope, the brief's Tests + the
// project's gate run by Norn; a fail resumes the worker once with the evidence, a second fail is STOPPED for the check-in).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readyGate, testCounts, doneCheck, dodPrompt, DOCS_ONLY } from '../engine/lib/dod.mjs';
import { onRunDone, deliverablesView, afterHold, liveAfters } from '../engine/lib/deliverables.mjs';
import { doneCmd } from '../engine/bin/cmd/run.mjs';
import { parseReady, inScope } from '../engine/lib/ready.mjs';
import { scopeRule } from '../engine/lib/scope.mjs';
import { SETTINGS, sectionOf, withDefaults } from '../engine/lib/policy.mjs';
import { loadState, record } from '../engine/lib/records.mjs';
import { agentsTree } from '../engine/lib/agents.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { settled } from './helpers/settled.mjs';
import { waitFor, stateBusy } from './helpers/wait.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const fwd = p => p.split(path.sep).join('/');
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
// policy.tests.mode = changed: the brief's Tests line and the gate as written (light, the default, has its own tests below)
const CHANGED = { mode: 'changed' };
const READY = 'Scope: src/**, README.md\nTests: `node -e "console.log(\'# pass 3\'); console.log(\'# fail 0\')"`\nDone: ## DONE\n';

/** a repo on main + a lane worktree feat/x with one committed change to `file` */
function laneRepo(root, file = 'src/a.mjs') {
  const repo = path.join(root, 'repo'), wt = path.join(root, 'wt');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(repo, 'README.md'), 'r\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'r');
  git(repo, 'worktree', 'add', '-q', '-b', 'feat/x', wt);
  fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true });
  fs.writeFileSync(path.join(wt, file), 'export const a = 1;\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'a');
  return { repo, wt };
}

test('parseReady: the three plain lines (bullets allowed), Scope split into paths / globs, Tests keeps its text; missing ones named', () => {
  const r = parseReady('# brief\n\n- Scope: engine/lib/**, engine/bin/norn.mjs, `tests/**`, docs.\nTests: tests/dod.test.mjs + `node -e 1`\nDone: READY TO MERGE <sha> + ## DONE\n');
  assert.deepEqual(r.scope, ['engine/lib/**', 'engine/bin/norn.mjs', 'tests/**', 'docs']);
  assert.equal(r.tests, 'tests/dod.test.mjs + `node -e 1`');
  assert.equal(r.done, 'READY TO MERGE <sha> + ## DONE');
  assert.deepEqual(r.missing, []);
  assert.deepEqual(parseReady('# brief\nScope: a/**\n').missing, ['Tests:', 'Done:']);
  assert.deepEqual(parseReady('Scope:\nTests: x\nDone: y\n').missing, ['Scope:'], 'an empty line is missing');
  assert.deepEqual(parseReady(null).missing, ['Scope:', 'Tests:', 'Done:']);
  const kind = parseReady('Fix: the queue drops a run\n- Chop: the old meter, and its page\nScope: a/**\nTests: x\nDone: y\n');   // the two kinds the growth limit lets start
  assert.deepEqual([kind.fix, kind.chop, kind.missing], ['the queue drops a run', 'the old meter, and its page', []]);
  assert.deepEqual([parseReady('Fix: none\nChop:\n').fix, parseReady('Fix: none\nChop:\n').chop, parseReady('# b\n').fix], [null, null, null]);
});

// RM-a-117 (DEC-b-562): a note appended to a brief widens its Scope with a `Scope+:` line, which the hook, the Done check and the
// collision judge all read through parseReady
test('parseReady: `Scope+:` lines add to the first `Scope:`', () => {
  const r = parseReady('Scope: a/**\nTests: x\nDone: y\n\n## Controller note\nScope+: b.mjs, `c/**`\n- Scope+: d.md\n');
  assert.deepEqual(r.scope, ['a/**', 'b.mjs', 'c/**', 'd.md']);
  assert.deepEqual(r.missing, []);
});
test('parseReady: a second plain `Scope:` line is still ignored', () => {
  assert.deepEqual(parseReady('Scope: a/**\nTests: x\nDone: y\nScope: b.mjs\n').scope, ['a/**']);
});
test('parseReady: `Scope+:` with no `Scope:` line: Scope is still missing', () => {
  const r = parseReady('Scope+: b.mjs\nTests: x\nDone: y\n');
  assert.deepEqual(r.scope, []);
  assert.deepEqual(r.missing, ['Scope:']);
});

test('inScope: ** / * globs, a bare name = that file or folder, nothing else', () => {
  const s = ['engine/lib/**', 'engine/bin/norn.mjs', 'tests/*.test.mjs', 'docs'];
  for (const p of ['engine/lib/dod.mjs', 'engine/lib/slop/x.mjs', 'engine/bin/norn.mjs', 'tests/dod.test.mjs', 'docs', 'docs/a/b.md']) assert.ok(inScope(p, s), p);
  for (const p of ['engine/bin/x.mjs', 'tests/helpers/x.mjs', 'docsx/a.md', 'README.md', 'engine/libx/a.mjs']) assert.ok(!inScope(p, s), p);
});

test('readyGate: policy.dod.ready off | warn | refuse (default off); a MERGE stage brief is Norn\'s own and exempt', () => {
  const t = mkTmp('meta-dod-ready-'), bad = path.join(t, 'bad.md'), good = path.join(t, 'good.md');
  fs.writeFileSync(bad, '# x\nScope: a/**\n'); fs.writeFileSync(good, READY);
  assert.equal(withDefaults({}).policy.dod.ready, 'off');
  assert.deepEqual(readyGate({ brief: bad, policy: {} }).refused, null);
  // off: no refusal, no warning, no dod - norn run (its readyGate call) then prints nothing and records no dod_ready on the run
  assert.deepEqual(readyGate({ brief: bad, policy: { dod: { ready: 'off' } } }), { refused: null, warning: null, dod: null });
  const w = readyGate({ brief: bad, policy: { dod: { ready: 'warn' } } });
  assert.equal(w.refused, null); assert.match(w.warning, /lacks Tests:, Done:/);
  const r = readyGate({ brief: bad, policy: { dod: { ready: 'refuse' } } });
  assert.match(r.refused, /bad\.md lacks Tests:, Done: \(policy\.dod\.ready = refuse\): add the lines Scope: \/ Tests: \/ Done:/);
  assert.equal(readyGate({ brief: bad, policy: { dod: { ready: 'refuse' } }, stage: 'MERGE' }).refused, null);
  const g = readyGate({ brief: good, policy: { dod: { ready: 'refuse' } } });
  assert.equal(g.refused, null); assert.deepEqual(g.dod.ready.scope, ['src/**', 'README.md']); assert.equal(g.dod.ok, true);
  assert.deepEqual(g.dod.tests, { mode: 'light', run_budget_min: 3, browser: 'ci', full_suite: 'deny' }, 'policy.tests rides on the spec');
  assert.deepEqual(readyGate({ brief: good, policy: { dod: { ready: 'warn' }, tests: { mode: 'off', run_budget_min: 9 } } }).dod.tests, { mode: 'off', run_budget_min: 9, browser: 'ci', full_suite: 'deny' });
  assert.match(readyGate({ brief: path.join(t, 'none.md'), policy: { dod: { ready: 'refuse' } } }).refused, /not readable/);
  const row = SETTINGS.find(s => s.key === 'policy.dod.ready');
  assert.deepEqual([row.type, row.options, sectionOf(row).join('/')], ['enum', ['off', 'warn', 'refuse'], 'agents/rounds']);
});

test('testCounts: node test / TAP and pytest summaries; none = null', () => {
  assert.deepEqual(testCounts('ℹ tests 5\nℹ pass 4\nℹ fail 1\n'), { pass: 4, fail: 1 });
  assert.deepEqual(testCounts('# pass 2\n# fail 0\n# pass 3\n# fail 1\n'), { pass: 5, fail: 1 });
  assert.deepEqual(testCounts('==== 12 passed, 2 failed in 3.1s ===='), { pass: 12, fail: 2 });
  assert.equal(testCounts('nothing here'), null);
});

test('doneCheck: green = clean tree, changes in Scope, Tests + gate exit 0 with counts and logs - Norn\'s own record', async () => {
  const t = mkTmp('meta-dod-green-'), { wt } = laneRepo(t);
  const d = await doneCheck({ worktree: wt, dod: { ready: parseReady(READY), tests: CHANGED, gate: { cmd: 'node -e "console.log(\'ℹ pass 7\')"' } }, logDir: path.join(t, 'logs'), run: 'RUN-1' });
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.deepEqual(d.changed, ['src/a.mjs']);
  assert.deepEqual(d.tests.map(x => [x.name, x.code, x.ok, x.counts]), [['tests', 0, true, { pass: 3, fail: 0 }], ['gate', 0, true, { pass: 7, fail: 0 }]]);
  for (const x of d.tests) assert.ok(fs.existsSync(x.log), x.log);
  assert.ok(d.at && d.head);
});

// NORN-RUST-FRESH: the Done check builds the worktree engine's Rust parts (rustbin.mjs ensureParts) before it tests; one that cannot
// be had is its ONE problem and no test runs (the ensure is injected: no real cargo here)
test('doneCheck: the Rust parts are built before any test runs; a part that cannot be had is the one problem and no test runs', async () => {
  const t = mkTmp('meta-dod-rust-'), { wt } = laneRepo(t), mark = fwd(path.join(t, 'built'));
  const ready = parseReady(`Scope: src/**\nTests: \`node -e "process.exit(require('fs').existsSync('${mark}') ? 0 : 3)"\`\nDone: x\n`);
  const order = [];
  const built = async w => { order.push(['ensure', w]); fs.writeFileSync(mark, 'x'); return { ok: true, built: ['/s/bin/norn-code-abc'] }; };
  const d = await doneCheck({ worktree: wt, dod: { ready, tests: CHANGED }, logDir: path.join(t, 'logs'), run: 'RUN-1', ensure: built });
  assert.deepEqual(order, [['ensure', wt]]);
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.deepEqual(d.tests.map(x => [x.name, x.code]), [['tests', 0]], 'the test saw the part built');
  assert.deepEqual(d.rust_built, ['/s/bin/norn-code-abc']);
  const why = 'norn-code (the code graph (docs/code-graph.md)) cannot build: cargo is not on PATH (install Rust: https://rustup.rs); build command: cargo build ...';
  const red = await doneCheck({ worktree: wt, dod: { ready, tests: CHANGED, gate: { cmd: 'node -e 1' } }, logDir: path.join(t, 'logs2'), run: 'RUN-2', ensure: async () => ({ ok: false, built: [], part: 'code', why }) });
  assert.equal(red.ok, false);
  assert.equal(red.rust, why);
  assert.equal(red.why, `Rust part: ${why}`, 'one reason, never a skip');
  assert.deepEqual(red.tests, [], 'no test and no gate runs on a missing part');
});

// RUN-1063 / RUN-1072 (11-15): a README + 2 pictures branch stopped twice - the full-suite gate timed out at 997 pass, 0 fail.
// CI runs no suite for such a push and the docs-only MERGE runs none either: the Done check skips its gate the same way.
test('doneCheck: a docs-only branch (the CI paths-ignore) skips the gate, its Tests still run; one code file brings the gate back', async () => {
  const t = mkTmp('meta-dod-docs-'), { wt } = laneRepo(t, 'docs/img/a.png');
  fs.writeFileSync(path.join(wt, 'README.md'), 'r2\n'); git(wt, 'commit', '-q', '-am', 'readme');
  const tests = 'Tests: `node -e "console.log(\'# pass 1\')"`\nDone: ## DONE\n', gate = { cmd: 'node -e "process.exit(1)"' };
  const d = await doneCheck({ worktree: wt, dod: { ready: parseReady(`Scope: README.md, docs/**\n${tests}`), tests: CHANGED, gate }, logDir: path.join(t, 'logs'), run: 'RUN-1' });
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.deepEqual(d.tests.map(x => x.name), ['tests'], 'no gate job');
  assert.match(d.gate_skipped, /docs-only/);
  fs.writeFileSync(path.join(wt, 'a.mjs'), 'x\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'code');
  const c = await doneCheck({ worktree: wt, dod: { ready: parseReady(`Scope: README.md, docs/**, a.mjs\n${tests}`), tests: CHANGED, gate }, logDir: path.join(t, 'logs'), run: 'RUN-2' });
  assert.deepEqual(c.tests.map(x => [x.name, x.ok]), [['tests', true], ['gate', false]], 'a code change runs the gate');
  assert.equal(c.gate_skipped, undefined);
});

test('DOCS_ONLY is the paths-ignore of .github/workflows/ci.yml (push to main)', () => {
  const yml = fs.readFileSync(path.join(import.meta.dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
  const lists = [...yml.matchAll(/paths-ignore:\n((?:\s+- .+\n)+)/g)].map(m => [...m[1].matchAll(/- '([^']+)'/g)].map(x => x[1]));
  assert.equal(lists.length, 1);
  for (const l of lists) assert.deepEqual(l, DOCS_ONLY);
});

test('doneCheck: an untracked file, a path outside Scope and a red test each fail with the evidence', async () => {
  const t = mkTmp('meta-dod-red-'), { wt } = laneRepo(t, 'lib/b.mjs');
  fs.writeFileSync(path.join(wt, 'stray.txt'), 'x');
  const ready = parseReady('Scope: src/**\nTests: tests/a.test.mjs\nDone: ## DONE\n');
  fs.mkdirSync(path.join(wt, 'tests')); fs.writeFileSync(path.join(wt, 'tests', 'a.test.mjs'), '');
  git(wt, 'add', 'tests'); git(wt, 'commit', '-q', '-m', 't');
  const d = await doneCheck({ worktree: wt, dod: { ready, tests: CHANGED, test_cmd: 'node -e "process.exit(3)" -- {files}' }, logDir: path.join(t, 'logs'), run: 'RUN-2' });
  assert.equal(d.ok, false);
  assert.deepEqual(d.dirty, ['stray.txt']);
  assert.deepEqual(d.out_of_scope, ['lib/b.mjs', 'tests/a.test.mjs']);
  assert.deepEqual(d.tests.map(x => [x.name, x.cmd, x.code, x.ok]), [['tests', 'node -e "process.exit(3)" -- tests/a.test.mjs', 3, false]]);
  assert.match(d.why, /1 uncommitted \/ untracked file\(s\); 2 changed path\(s\) outside Scope; tests exit 3/);
  assert.match(dodPrompt(d, 'B.md'), /stray\.txt[\s\S]*lib\/b\.mjs[\s\S]*exit 3[\s\S]*B\.md/);
  const none = await doneCheck({ worktree: wt, dod: { ready: parseReady('Scope: **\nTests: the suite\nDone: x\n'), tests: CHANGED }, logDir: path.join(t, 'l2'), run: 'RUN-3' });
  assert.match(none.why, /Tests: nothing runnable/);
});

// stat-dirty S2: f.txt written with CRLF under `eol=lf`, added, then turned back to LF is ` M` to `git status` beside an empty `git diff`
// (RUN-b-2687): no uncommitted file, the check is not red for it; a content change beside it is named as before
test('doneCheck: a size-only file (line ends turned back) is not uncommitted; a content change is', async () => {
  const t = mkTmp('meta-dod-eol-'), { wt } = laneRepo(t);
  fs.writeFileSync(path.join(wt, '.gitattributes'), '* text=auto eol=lf\n'); fs.writeFileSync(path.join(wt, 'src', 'f.txt'), 'a\r\nb\r\n');
  git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'crlf'); fs.writeFileSync(path.join(wt, 'src', 'f.txt'), 'a\nb\n');
  assert.equal(git(wt, 'status', '--porcelain'), 'M src/f.txt', 'git calls it modified'); assert.equal(git(wt, 'diff', '--name-only'), '', 'its content is the index blob');
  const ready = parseReady('Scope: src/**, .gitattributes\nTests: `node -e "console.log(\'# pass 1\')"`\nDone: ## DONE\n');
  const d = await doneCheck({ worktree: wt, dod: { ready, tests: CHANGED }, logDir: path.join(t, 'logs'), run: 'RUN-1' });
  assert.deepEqual(d.dirty, [], JSON.stringify(d)); assert.equal(d.ok, true, d.why); assert.doesNotMatch(String(d.why), /uncommitted/);
  fs.writeFileSync(path.join(wt, 'src', 'a.mjs'), 'export const a = 2;\n');
  const e = await doneCheck({ worktree: wt, dod: { ready, tests: CHANGED }, logDir: path.join(t, 'l2'), run: 'RUN-2' });
  assert.deepEqual(e.dirty, ['src/a.mjs']); assert.match(e.why, /^1 uncommitted \/ untracked file\(s\)/);
});

test('doneCheck: the NOTES file and its shots are allowed beside Scope', async () => {
  const t = mkTmp('meta-dod-notes-'), { wt } = laneRepo(t, 'src/a.mjs');
  fs.mkdirSync(path.join(wt, 'notes')); fs.writeFileSync(path.join(wt, 'notes', 'N.md'), 'n'); fs.writeFileSync(path.join(wt, 'notes', 'v-dark.png'), 'p');
  fs.writeFileSync(path.join(wt, 'notes', 'other.mjs'), 'o');
  git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'n');
  const d = await doneCheck({ worktree: wt, dod: { ready: parseReady(READY), notes: path.join(wt, 'notes', 'N.md') }, logDir: path.join(t, 'logs'), run: 'RUN-4' });
  assert.deepEqual(d.out_of_scope, ['notes/other.mjs']);
});

// RM-a-117 (RUN-a-2740): the hook reads the brief at every call, so the Done check reads it again too - the queued copy (dod.ready) is
// only the base the result measures the growth from. A lane that changed src/a.mjs and lib/b.mjs; the brief was queued with src/** only.
function grownLane(t) {
  const { wt } = laneRepo(t);
  fs.mkdirSync(path.join(wt, 'lib')); fs.writeFileSync(path.join(wt, 'lib', 'b.mjs'), 'b\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'b');
  const queued = 'Scope: src/**\nTests: tests/a.test.mjs\nDone: x\n';   // policy.tests off: no test runs, the Scope alone decides
  return { wt, queued, dod: { ready: parseReady(queued), tests: { mode: 'off' } }, dirs: [wt, path.join(t, 'notes')] };
}
test('doneCheck: a brief widened after the queue: the file is in Scope, the result lists it under scope_added', async () => {
  const t = mkTmp('meta-dod-grown-'), g = grownLane(t), brief = path.join(t, 'brief.md');
  fs.writeFileSync(brief, g.queued + '\n## Fix note\nScope+: lib/b.mjs\n');
  const d = await doneCheck({ worktree: g.wt, dod: g.dod, brief, dirs: g.dirs, logDir: path.join(t, 'logs'), run: 'RUN-5' });
  assert.equal(d.ok, true, d.why);
  assert.deepEqual(d.out_of_scope, []);
  assert.deepEqual(d.scope_added, ['lib/b.mjs']);
  assert.equal(d.scope_added_why, undefined);
});
test('doneCheck: a brief that is gone at check time: one problem naming it, not green', async () => {
  const t = mkTmp('meta-dod-gone-'), g = grownLane(t), brief = path.join(t, 'gone.md');
  const d = await doneCheck({ worktree: g.wt, dod: g.dod, brief, dirs: g.dirs, logDir: path.join(t, 'logs'), run: 'RUN-6' });
  assert.equal(d.ok, false);
  assert.equal(d.problems.length, 1);
  assert.match(d.problems[0], /gone\.md/); assert.match(d.problems[0], /its Scope is unknown/);
  assert.deepEqual(d.out_of_scope, [], 'never measured against the old copy');
});
test('doneCheck: a brief inside the run\'s NOTES folder, widened: the added entry does not count and the result says so', async () => {
  const t = mkTmp('meta-dod-self-'), g = grownLane(t), brief = path.join(t, 'notes', 'brief.md');
  fs.mkdirSync(path.dirname(brief)); fs.writeFileSync(brief, g.queued + 'Scope+: lib/b.mjs\n');
  const d = await doneCheck({ worktree: g.wt, dod: g.dod, brief, dirs: g.dirs, logDir: path.join(t, 'logs'), run: 'RUN-7' });
  assert.equal(d.ok, false);
  assert.deepEqual(d.out_of_scope, ['lib/b.mjs']);
  assert.deepEqual(d.scope_added, ['lib/b.mjs']);
  assert.match(d.scope_added_why, /inside the run's own writable folders/);
});
test('doneCheck: a brief inside the run\'s own folders: the check gives the answer of scope.mjs scopeRule, the one rule the hook reads too', async () => {
  const t = mkTmp('meta-dod-rule-'), g = grownLane(t), brief = path.join(t, 'notes', 'brief.md');
  fs.mkdirSync(path.dirname(brief)); fs.writeFileSync(brief, g.queued + 'Scope+: lib/b.mjs\n');
  const r = scopeRule(g.dod.ready.scope, brief, g.dirs);
  const d = await doneCheck({ worktree: g.wt, dod: g.dod, brief, dirs: g.dirs, logDir: path.join(t, 'logs'), run: 'RUN-10' });
  assert.deepEqual(r.scope, ['src/**']);
  assert.deepEqual([d.scope_added, d.scope_added_why], [r.added, r.why]);
  assert.deepEqual(d.out_of_scope, ['lib/b.mjs'].filter(p => !inScope(p, r.scope)));
});
test('doneCheck: a brief not changed: scope_added is empty and the result is as before', async () => {
  const t = mkTmp('meta-dod-same-'), g = grownLane(t), brief = path.join(t, 'brief.md');
  fs.writeFileSync(brief, g.queued);
  const was = await doneCheck({ worktree: g.wt, dod: g.dod, logDir: path.join(t, 'l1'), run: 'RUN-8' });
  const d = await doneCheck({ worktree: g.wt, dod: g.dod, brief, dirs: g.dirs, logDir: path.join(t, 'l2'), run: 'RUN-9' });
  assert.deepEqual(d.scope_added, []);
  assert.deepEqual([d.ok, d.why, d.out_of_scope, d.problems], [was.ok, was.why, was.out_of_scope, was.problems]);
  assert.deepEqual(d.out_of_scope, ['lib/b.mjs']);
});

// test-diet S1: the Done check follows policy.tests. A lane that changed src/a.mjs (tests/a.test.mjs covers it) and src/b.mjs (no test).
function lightLane(t, { red = false } = {}) {
  const { wt } = laneRepo(t);
  fs.mkdirSync(path.join(wt, 'tests'));
  fs.writeFileSync(path.join(wt, 'tests', 'a.test.mjs'), `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a } from '../src/a.mjs';\ntest('a', () => assert.equal(a, ${red ? 2 : 1}));\n`);
  fs.writeFileSync(path.join(wt, 'tests', 'z.test.mjs'), "import test from 'node:test';\ntest('z', () => {});\n");
  fs.writeFileSync(path.join(wt, 'src', 'b.mjs'), 'export const b = 1;\n');
  git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'tests');
  return { wt, cache: path.join(t, 'cache'), logDir: path.join(t, 'logs') };
}
const LIGHT_READY = parseReady('Scope: src/**, tests/**\nTests: light (policy.tests)\nDone: ## DONE\n'), GATE = { cmd: 'node -e "process.exit(1)"' };

test('doneCheck light: the light set runs through the test cache (a second check reuses it), no gate, the uncovered module named; a red fails', async () => {
  const t = mkTmp('meta-dod-light-'), { wt, cache, logDir } = lightLane(t);
  const d = await doneCheck({ worktree: wt, dod: { ready: LIGHT_READY, gate: GATE }, logDir, run: 'RUN-1', cache });
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.deepEqual(d.tests.map(x => [x.name, x.cmd, x.ok, x.cached]), [['tests/a.test.mjs', 'norn tests run tests/a.test.mjs', true, 'ran'], ['tests/z.test.mjs', 'norn tests run tests/z.test.mjs', true, 'ran']]);
  assert.deepEqual(d.tests[0].counts, { pass: 1, fail: 0 });
  assert.match(d.gate_skipped, /light set replaces the gate; CI runs the rest/);
  assert.deepEqual(d.tests_uncovered, ['src/b.mjs']);
  assert.match(fs.readFileSync(d.tests[0].log, 'utf8'), /pass tests\/a\.test\.mjs ran/);
  const again = await doneCheck({ worktree: wt, dod: { ready: LIGHT_READY, gate: GATE }, logDir, run: 'RUN-2', cache });
  assert.deepEqual(again.tests.map(x => [x.cached, x.by]), [['reused', 'RUN-1'], ['reused', 'RUN-1']], 'the same content: no second run');
  const u = mkTmp('meta-dod-light-red-'), r = lightLane(u, { red: true });
  const red = await doneCheck({ worktree: r.wt, dod: { ready: LIGHT_READY }, logDir: r.logDir, run: 'RUN-3', cache: r.cache });
  assert.equal(red.ok, false);
  assert.match(red.why, /tests\/a\.test\.mjs exit 1/);
  assert.match(fs.readFileSync(red.tests[0].log, 'utf8'), /FAIL tests\/a\.test\.mjs ran[\s\S]*strictly equal/, 'a red\'s output tail in the log');
});

test('doneCheck light: the Tests line\'s node test files join the set, its other commands run as written; past run_budget_min nothing more starts - left to CI, not red', async () => {
  const t = mkTmp('meta-dod-budget-'), { wt, cache, logDir } = lightLane(t);
  // the first job outlasts the 0.002 min (120 ms) budget below on any machine (CI 44913677296: a fast Linux runner finished it inside)
  fs.appendFileSync(path.join(wt, 'tests', 'a.test.mjs'), "test('a outlasts the budget', () => new Promise(r => setTimeout(r, 400)));\n");
  git(wt, 'commit', '-qam', 'slow a');
  const ready = parseReady('Scope: src/**, tests/**\nTests: `node --test tests/z.test.mjs` and `node -e "console.log(\'# pass 1\')"`\nDone: x\n');
  const all = await doneCheck({ worktree: wt, dod: { ready, tests: { run_budget_min: 0 } }, logDir, run: 'RUN-1', cache });
  assert.equal(all.ok, true, JSON.stringify(all));
  assert.deepEqual(all.tests.map(x => x.name), ['tests/a.test.mjs', 'tests/z.test.mjs', 'tests'], 'budget 0 = none: every job runs');
  assert.equal(all.tests[2].cmd, 'node -e "console.log(\'# pass 1\')"');
  const cut = await doneCheck({ worktree: wt, dod: { ready, tests: { run_budget_min: 0.002 } }, logDir, run: 'RUN-2', cache: path.join(t, 'cache2') });
  assert.equal(cut.ok, true, 'what the budget left is unknown, not red');
  assert.deepEqual(cut.tests.map(x => x.name), ['tests/a.test.mjs']);
  assert.deepEqual(cut.tests_left, ['tests/z.test.mjs', 'node -e "console.log(\'# pass 1\')"']);
  assert.match(cut.tests_left_why, /run_budget_min = 0\.002 spent in the Done check: left to CI \(unknown, not a pass\)/);
});

test('doneCheck off: no tests and no gate, said so; Tests: none still holds a writing run to its word', async () => {
  const t = mkTmp('meta-dod-off-'), { wt, cache, logDir } = lightLane(t);
  const d = await doneCheck({ worktree: wt, dod: { ready: LIGHT_READY, gate: GATE, tests: { mode: 'off' } }, logDir, run: 'RUN-1', cache });
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.deepEqual(d.tests, []);
  assert.match(d.tests_off, /policy\.tests\.mode = off: the Done check runs no tests and no gate/);
  assert.match(d.gate_skipped, /mode = off/);
  const none = await doneCheck({ worktree: wt, dod: { ready: parseReady('Scope: **\nTests: none - a design\nDone: x\n'), tests: { mode: 'off' } }, logDir, run: 'RUN-2', cache });
  assert.match(none.why, /the brief declares no tests/);
});

// the fill's resource gate is not under test here. The Done resume starts through it (supervisor fixEnd -> startRun with queue), so a
// busy box (CI-45229791934, windows: CPU > fill.max_cpu_pct in ci-suite's parallel phase) held it queued, the supervisor's own fill
// was held the same way, and --no-tick left nothing to start it. normRun pins an idle sample over the caller's env (the MAIL-98 pattern).
const IDLE = '{"free_gb":64,"cpu_pct":0}', BUSY = '{"free_gb":64,"cpu_pct":99}';

/** a sandboxed project + `norn run --executor fake` on the lane worktree (base: the caller's env); -> { r, state } */
function normRun(t, wt, repo, { brief, policy, gate, base = process.env }) {
  const state = path.join(t, 'state', 'kestrel'), pf = path.join(t, 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'k', root: fwd(repo), ledger: '${root}/L.md', briefs_dir: '${root}', policy, ...(gate ? { merge: { gate } } : {}) }));
  const bf = path.join(t, 'brief.md'); fs.writeFileSync(bf, brief);
  const env = { ...base, META_ROOT: t, HOME: t, USERPROFILE: t, META_HB_MS: '150', META_FILL_SAMPLE: IDLE };
  const r = spawnSync(process.execPath, [NORN, 'run', '--executor', 'fake', '--project', pf, '--state', state, '--locks', path.join(t, 'locks'), '--lane', 'x',
    '--brief', bf, '--worktree', wt, '--notes', path.join(t, 'NOTES.md'), '--no-tick'], { encoding: 'utf8', env });
  return { r, state };
}

// off is the same norn run wiring with a different readyGate answer: its keeper is the readyGate unit case above
test('norn run refuses a brief without the Ready lines (refuse, exit 6), warns (warn)', async () => {
  const t = mkTmp('meta-dod-run-'), { repo, wt } = laneRepo(t);
  const a = normRun(t, wt, repo, { brief: 'mode: done\n', policy: { dod: { ready: 'refuse' } } });
  assert.equal(a.r.status, 6, a.r.stdout + a.r.stderr);
  assert.match(a.r.stdout, /^REFUSED: brief .*brief\.md lacks Scope:, Tests:, Done: \(policy\.dod\.ready = refuse\)/m);
  assert.ok(!fs.existsSync(a.state) || !Object.keys(loadState(a.state).items).some(k => /^RUN-/.test(k)), 'no run recorded');
  const t2 = mkTmp('meta-dod-run-warn-'), l = laneRepo(t2), b = normRun(t2, l.wt, l.repo, { brief: 'mode: done\n', policy: { dod: { ready: 'warn' } } });
  assert.equal(b.r.status, 0, b.r.stdout + b.r.stderr);
  assert.match(b.r.stdout, /^STARTED RUN-1 /m);
  assert.match(b.r.stdout, /^WARNING RUN-1: brief .*brief\.md lacks Scope:, Tests:, Done: \(policy\.dod\.ready = warn\)/m);
  assert.deepEqual(loadState(b.state).items['RUN-1'].data.dod_ready, { mode: 'warn', ok: false, missing: ['Scope:', 'Tests:', 'Done:'] });
  await waitFor(() => settled(loadState(b.state).items['RUN-1']), { what: 'the run ends' });
});

test('run end: a DONE whose Done check fails is STOPPED, resumed once with the evidence; the second fail stays STOPPED for the check-in', async () => {
  const t = mkTmp('meta-dod-end-'), { repo, wt } = laneRepo(t);
  fs.writeFileSync(path.join(wt, 'stray.txt'), 'left behind');
  // from a busy caller env (the CI runner's state): the pin wins, so the resume starts instead of waiting queued with no tick
  const { r, state } = normRun(t, wt, repo, { brief: `mode: done\n${READY}`, policy: { dod: { ready: 'refuse' }, slop: { enabled: false } }, gate: { cmd: 'node -e ""' }, base: { ...process.env, META_FILL_SAMPLE: BUSY } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const runs = () => Object.values(loadState(state).items).filter(i => i.kind === 'run').sort((a, b) => a.id.localeCompare(b.id));
  await waitFor(() => runs().length === 2 && runs().every(settled), { producer: stateBusy(state), what: 'the run + its one Done resume end' });
  const [first, second] = runs();
  assert.equal(first.data.dod_ready.ok, true, 'Ready recorded at dispatch');
  assert.equal(first.end.outcome, 'stopped'); assert.match(first.end.why, /^Done check failed: 1 uncommitted/);
  assert.deepEqual(first.end.dod.dirty, ['stray.txt']);
  assert.equal(first.resume.next ?? first.history.find(h => h.ev === 'resume')?.data?.next, second.id);
  assert.equal(second.data.dod_of, first.id);
  assert.equal(second.end.outcome, 'stopped', 'the second fail is the check-in\'s');
  assert.equal(runs().length, 2, 'no second resume');
});

test('run end: a green Done check keeps DONE and records the evidence (exit codes, counts, logs)', async () => {
  const t = mkTmp('meta-dod-ok-'), { repo, wt } = laneRepo(t);
  const go = path.join(t, 'go');
  const { r, state } = normRun(t, wt, repo, { brief: `mode: done\nuntil: ${go}\n${READY}`, policy: { dod: { ready: 'refuse' }, slop: { enabled: false } }, gate: { cmd: 'node -e ""' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const id = 'RUN-1', log = JSON.parse(fs.readFileSync(path.join(state, 'runs', `${id}.spec.json`), 'utf8')).log;
  // NORN-DOD-NOCOMMIT: the run's changed set starts at its start HEAD - the run commits src/b.mjs, laneRepo's earlier src/a.mjs is not its
  await waitFor(() => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes(`start ${id} executor=`), { what: 'the supervisor took its start HEAD' });
  fs.writeFileSync(path.join(wt, 'src', 'b.mjs'), 'export const b = 1;\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'b');
  fs.writeFileSync(go, '');
  await waitFor(() => settled(loadState(state).items[id]), { what: 'the run ends' });
  const e = loadState(state).items[id].end;
  assert.equal(e.outcome, 'done'); assert.equal(e.dod.ok, true);
  // policy.tests at its default (light): the brief's `node -e` command runs as written, the light set replaces the gate
  assert.deepEqual(e.dod.tests.map(x => [x.name, x.code]), [['tests', 0]]);
  assert.match(e.dod.gate_skipped, /policy\.tests\.mode = light: the light set replaces the gate/);
  assert.equal(e.dod.tests_policy, 'policy.tests: mode light, budget 3 min, browser ci, full suite deny');
  assert.deepEqual(e.dod.tests_uncovered, ['src/b.mjs'], 'no test covers the changed module: named, left to CI');
  assert.deepEqual(e.dod.changed, ['src/b.mjs'], 'measured from the start HEAD: the lane\'s earlier commit is not this run\'s');
});

test('Agents shows Ready and Done with the evidence', () => {
  const now = Date.now(), at = new Date(now - 60000).toISOString();
  const runs = [
    { id: 'RUN-1', kind: 'run', state: 'ended', created: at, data: { lane: 'x', executor: 'fake', dod_ready: { mode: 'refuse', ok: true, missing: [] } },
      end: { outcome: 'done', dod: { ok: true, why: null, tests: [{ name: 'tests', code: 0, counts: { pass: 3, fail: 0 }, log: 'L1' }, { name: 'gate', code: 0, counts: null, log: 'L2' }] } }, history: [] },
    { id: 'RUN-2', kind: 'run', state: 'ended', created: at, data: { lane: 'y', executor: 'fake', dod_ready: { mode: 'warn', ok: false, missing: ['Tests:'] } },
      end: { outcome: 'stopped', dod: { ok: false, why: '1 uncommitted / untracked file(s)', tests: [] } }, history: [] }];
  const tree = agentsTree(runs, { now });
  assert.deepEqual(tree.map(n => [n.dod_ready?.ok, n.dod?.ok]), [[true, true], [false, false]]);
  // the Runs page shows the evidence in the open run's document (the list rows carry none): open each run in turn
  const one = renderTab('runs', { tree }, { now, projects: [], run: 'RUN-1' }), two = renderTab('runs', { tree }, { now, projects: [], run: 'RUN-2' });
  assert.match(one, /Ready ✓/); assert.match(one, /Done ✓/); assert.match(two, /Ready ✗/); assert.match(two, /Done ✗/);
  assert.match(one, /tests exit 0, 3 pass 0 fail/); assert.match(two, /1 uncommitted \/ untracked file/); assert.match(two, /lacks Tests:/);
});

// ---------- work-order W7 (PLAN 5.4 item 1): land in order ----------
const SHARED_F = 'src/shared.mjs', T7 = Date.UTC(2026, 11, 5, 12);
const put = (cwd, file, text) => { fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); fs.writeFileSync(path.join(cwd, file), text); };
/** a commit that replaces `from` with `to` in `file` -> the new tip */
const change = (cwd, file, from, to) => { const p = path.join(cwd, file); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split(from).join(to)); git(cwd, 'commit', '-qam', `edit ${file}`); return git(cwd, 'rev-parse', 'HEAD'); };
/** an origin, its clone on main (pushed) and a worktree on branch norn/<l>/w per lane */
function landRepo(root, lanes) {
  const origin = path.join(root, 'origin.git'), repo = path.join(root, 'repo'), wt = {};
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  fs.mkdirSync(repo); git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  put(repo, SHARED_F, 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n'); put(repo, 'src/other.mjs', 'o\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'base');
  git(repo, 'remote', 'add', 'origin', origin); git(repo, 'push', '-q', '-u', 'origin', 'main');
  for (const l of lanes) { wt[l] = path.join(root, `wt-${l}`); git(repo, 'worktree', 'add', '-q', '-b', `norn/${l}/w`, wt[l]); }
  return { origin, repo, wt };
}
/** `norn done` of a run whose spec names this worktree and lane -> { code, text } */
async function normDone(state, run, lane, worktree) {
  const f = path.join(state, 'runs', `${run}.spec.json`), o = [];
  if (!fs.existsSync(f)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ worktree, lane, policy: { slop: { enabled: false } } })); }
  const code = await doneCmd(['--run', run, '--state', state], {}, l => o.push(l), l => o.push(l));
  return { code, text: o.join('\n') };
}
/** a lane's run that ended DONE in its worktree, `min` minutes before T7 -> its run id */
const runEnded = (state, lane, worktree, min) => {
  const s = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'codex-sol', lane, worktree } }, { now: () => new Date(T7 - (min + 1) * 6e4), views: false });
  record(state, { kind: 'run', ev: 'end', id: s.id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { now: () => new Date(T7 - min * 6e4), views: false });
  return s.id;
};

test('W7 norn done: a tip that conflicts with main (fetched) is refused once with the files and "merge origin/main, then done"; a clean tip is not', async () => {
  const t = mkTmp('meta-dod-land-'), { origin, wt } = landRepo(t, ['b', 'c']), state = path.join(t, 'state'), other = path.join(t, 'other');
  git(t, 'clone', '-q', origin, other); git(other, 'config', 'user.email', 't@t'); git(other, 'config', 'user.name', 't');
  change(other, SHARED_F, 'one', 'one (main)'); git(other, 'push', '-q', 'origin', 'main');   // main moves where the lanes have not fetched it
  change(wt.b, SHARED_F, 'one', 'one (b)'); change(wt.c, 'src/other.mjs', 'o', 'o (c)');
  const first = await normDone(state, 'RUN-1', 'b', wt.b);
  assert.equal(first.code, 6, first.text);
  assert.match(first.text, /RUN-1 DONE refused \(once\): .*src\/shared\.mjs/);
  assert.match(first.text, /merge origin\/main, then done/);
  assert.ok(!fs.existsSync(path.join(state, 'results', 'RUN-1', 'result.json')), 'no result written');
  const second = await normDone(state, 'RUN-1', 'b', wt.b);
  assert.equal(second.code, 0, `refused once only: ${second.text}`);
  assert.ok(fs.existsSync(path.join(state, 'results', 'RUN-1', 'result.json')));
  const clean = await normDone(state, 'RUN-2', 'c', wt.c);
  assert.equal(clean.code, 0, clean.text);
  assert.doesNotMatch(clean.text, /refused|lands after/);
});

test('W7 land in order: a tip that conflicts with DONE work ahead gains the automatic after, the worker\'s line names the files; a clean pair: nothing', async () => {
  const t = mkTmp('meta-dod-after-'), { repo, wt } = landRepo(t, ['a', 'b', 'c']), state = path.join(t, 'state');
  change(wt.a, SHARED_F, 'three', 'three (a)'); change(wt.b, SHARED_F, 'three', 'three (b)');
  change(wt.c, SHARED_F, 'seven', 'seven (c)');   // c shares the file with both, and merges clean with each
  const da = onRunDone(state, runEnded(state, 'a', wt.a, 30), { now: () => new Date(T7 - 30 * 6e4) });
  assert.equal(da.id, 'DLV-1'); assert.equal(da.data.after, undefined, 'nothing ahead of the first');
  const told = await normDone(state, 'RUN-9', 'b', wt.b);
  assert.equal(told.code, 0, told.text);
  assert.match(told.text, /RUN-9: your tip conflicts with DLV-1 \(lane a, DONE, not merged\) in src\/shared\.mjs: it lands after DLV-1 \(automatic after\)/);
  const db = onRunDone(state, runEnded(state, 'b', wt.b, 20), { now: () => new Date(T7 - 20 * 6e4) });
  assert.deepEqual(db.data.after, [{ dlv: 'DLV-1', lane: 'a', files: [SHARED_F] }]);
  const dc = onRunDone(state, runEnded(state, 'c', wt.c, 10), { now: () => new Date(T7 - 10 * 6e4) });
  assert.equal(dc.data.after, undefined, 'a clean pair: no after');
  const rows = () => Object.fromEntries(deliverablesView({ stateDir: state, project: { root: repo }, now: T7 }).rows.map(r => [r.id, r]));
  const v = rows();
  assert.deepEqual(v['DLV-2'].after, [{ dlv: 'DLV-1', lane: 'a', files: [SHARED_F] }]);
  assert.equal(afterHold(v['DLV-2']).kind, 'after');
  assert.match(afterHold(v['DLV-2']).why, /lands after DLV-1 \(lane a\): src\/shared\.mjs/);
  assert.equal(afterHold(v['DLV-1']), null); assert.equal(afterHold(v['DLV-3']), null);
});

test('W7 land in order: the earlier work dropped or merged, the after goes; two that name each other hold neither (no ring)', () => {
  const t = mkTmp('meta-dod-after-go-'), { repo, wt } = landRepo(t, ['a', 'b', 'd', 'e']), state = path.join(t, 'state');
  change(wt.a, SHARED_F, 'three', 'three (a)'); change(wt.b, SHARED_F, 'three', 'three (b)'); change(wt.d, SHARED_F, 'five', 'five (d)'); change(wt.e, SHARED_F, 'five', 'five (e)');
  onRunDone(state, runEnded(state, 'a', wt.a, 40), { now: () => new Date(T7 - 40 * 6e4) });
  onRunDone(state, runEnded(state, 'd', wt.d, 35), { now: () => new Date(T7 - 35 * 6e4) });
  const db = onRunDone(state, runEnded(state, 'b', wt.b, 30), { now: () => new Date(T7 - 30 * 6e4) }), de = onRunDone(state, runEnded(state, 'e', wt.e, 25), { now: () => new Date(T7 - 25 * 6e4) });
  assert.deepEqual([db.data.after?.map(x => x.dlv), de.data.after?.map(x => x.dlv)], [['DLV-1'], ['DLV-2']]);
  record(state, { kind: 'deliverable', ev: 'drop', id: 'DLV-1', by: 'owner', data: { why: 'not wanted' } }, { now: () => new Date(T7), views: false });
  record(state, { kind: 'deliverable', ev: 'merged', id: 'DLV-2', by: 'owner', data: { how: 'ruling', why: 'landed by hand' } }, { now: () => new Date(T7), views: false });
  const v = Object.fromEntries(deliverablesView({ stateDir: state, project: { root: repo }, now: T7 }).rows.map(r => [r.id, r]));
  assert.deepEqual([v['DLV-3'].after, afterHold(v['DLV-3'])], [[], null], 'DLV-1 dropped: the after goes');
  assert.deepEqual([v['DLV-4'].after, afterHold(v['DLV-4'])], [[], null], 'DLV-2 merged: the after goes');
  // a ring (two DONE rounds that each found the other ahead) holds neither: one order or none, never two branches stuck
  const ring = [{ id: 'DLV-8', lane: 'x', record_state: 'open', state: 'done', after: [{ dlv: 'DLV-9', lane: 'y', files: [SHARED_F] }] }, { id: 'DLV-9', lane: 'y', record_state: 'open', state: 'done', after: [{ dlv: 'DLV-8', lane: 'x', files: [SHARED_F] }] }];
  assert.deepEqual(liveAfters(ring).map(r => r.after), [[], []]);
});
