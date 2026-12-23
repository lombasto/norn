// S3 config: ${var} expansion + cycle detection + schema check (META-GENERAL-DESIGN 4.2 / 4.3).
// reads: engine/schema/*.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandVars, expandLate, loadProject, loadMachine, validate, ConfigError, noProjectHint, PROJECT_SCHEMA, MACHINE_SCHEMA } from '../engine/lib/config.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..');
const tmp = () => mkTmp('meta-cfg-');
const H = '/hh/u', M = '/mm/meta';

test('expansion: a cycle is refused and the cycle path is named', () => {
  assert.throws(() => expandVars('${a}', { a: '${b}', b: '${c}', c: '${a}' }), e => e instanceof ConfigError && /cycle: a -> b -> c -> a/.test(e.message));
  assert.throws(() => expandVars('${s}', { s: 'x${s}' }), /cycle: s -> s/);
  assert.throws(() => expandVars('${missing}', {}), /unknown variable \$\{missing\}/);
});

const proj = (over = {}) => ({ schema: 1, name: 'demo', title: 'Demo', root: '${home}/dev/demo',
  vars: { plan: '${root}/plan', notes_root: '${dev}/notes' }, ledger: '${plan}/progress.md',
  lane_defaults: { worktree: '${dev}/demo-${lane}', notes: '${notes_root}/${lane}/NOTES.md' }, ...over });
const write = (dir, obj) => { const f = path.join(dir, 'project.json'); fs.writeFileSync(f, JSON.stringify(obj)); return f; };

test('loadProject: builtins home / meta / state / root, ${dev} defaults to the parent of root, every string expanded', () => {
  const p = loadProject(write(tmp(), proj()), { home: H, meta: M });
  assert.equal(p.root, '/hh/u/dev/demo');
  assert.equal(p.ledger, '/hh/u/dev/demo/plan/progress.md');
  assert.equal(p.vars.notes_root, '/hh/u/dev/notes');
  assert.equal(p.state, '/mm/meta/state/demo');
  assert.equal(p.lane_defaults.worktree, '/hh/u/dev/demo-${lane}');
  assert.equal(expandLate(p.lane_defaults.notes, { lane: 'gen' }), '/hh/u/dev/notes/gen/NOTES.md');
});

test('loadProject: a cycle through root and vars is refused; a var may not shadow a builtin', () => {
  assert.throws(() => loadProject(write(tmp(), proj({ root: '${dev}/demo', vars: { dev: '${root}/..' } })), { home: H, meta: M }), /cycle: (root -> dev -> root|dev -> root -> dev)/);
  assert.throws(() => loadProject(write(tmp(), proj({ vars: { home: '/x' } })), { home: H, meta: M }), /vars\.home shadows a builtin/);
});

test('loadProject (L-05): a subdir outside the repo or absolute is refused, never read as the whole repo', () => {
  for (const subdir of ['web/..', '../x', '/abs']) assert.throws(() => loadProject(write(tmp(), proj({ subdir })), { home: H, meta: M }), e => e instanceof ConfigError && /subdir/.test(e.message), subdir);
  assert.equal(loadProject(write(tmp(), proj({ subdir: 'web' })), { home: H, meta: M }).subdir, 'web');
});

test('schema: required, type, additionalProperties and enum are checked with the json path', () => {
  const { name, ...noName } = proj();
  assert.throws(() => loadProject(write(tmp(), noName), { home: H, meta: M }), /project\.json: \$\.name is required/);
  assert.throws(() => loadProject(write(tmp(), proj({ root: 7 })), { home: H, meta: M }), /\$\.root must be string/);
  assert.throws(() => loadProject(write(tmp(), proj({ rooot: 'x' })), { home: H, meta: M }), /\$\.rooot is not allowed/);
  assert.throws(() => loadProject(write(tmp(), proj({ schema: 2 })), { home: H, meta: M }), /\$\.schema must be one of 1/);
  assert.throws(() => loadProject(write(tmp(), proj({ docs: [{ tab: 'x' }] })), { home: H, meta: M }), /\$\.docs\[0\]\.path is required/);
  assert.deepEqual(validate({ type: 'object', properties: { a: { type: 'integer', minimum: 1 } } }, { a: 0 }), ['$.a must be >= 1']);
});

// the landing and the Done check hand merge.gate.env to the gate (landing.test, dod-gate.test); the file that sets it must load
test('merge.gate.env: the variables of the merge gate, as text', () => {
  const load = env => loadProject(write(tmp(), proj({ merge: { gate: { cmd: 'npm test', env } } })), { home: H, meta: M }).merge.gate.env;
  assert.deepEqual(load({ GPU_LOCK: 'gpu-0' }), { GPU_LOCK: 'gpu-0' });
  assert.throws(() => load({ GPU_LOCK: 0 }), /\$\.merge\.gate\.env\.GPU_LOCK must be string/);
});

// the owner's kestrel project.json (ledger, views) is asserted in norn-projects tests/owner-config.test.mjs (META-ONBOARD S6)
test('the demo fixture project.json validates and expands with no unresolved variable but ${lane} and spawn-time ${env:*}', () => {
  const dir = path.join(REPO, 'tests', 'fixtures', 'projects', 'demo');
  const p = loadProject(path.join(dir, 'project.json'), { home: H, meta: M });
  assert.equal(p.name, 'demo');
  assert.equal(p.root, '/hh/u/dev/demo-repo');
  assert.equal(p.state, '/mm/meta/state/demo');
  assert.equal(p.install.agents, dir.replace(/\\/g, '/') + '/agents');
  assert.equal(p.install.resume_hook, '/mm/meta/state/demo/resume-hook.json');
  const left = JSON.stringify(p).match(/\$\{[^}]*\}/g) || [];
  assert.deepEqual([...new Set(left)].filter(v => !v.startsWith('${env:')), ['${lane}']);
});

test('machine.json: schema checked, ${norn} / ${home} expanded in project configs', () => {
  const d = tmp(), f = path.join(d, 'machine.json');
  const m = { schema: 1, home: H, claude: { exe: '/bin/claude', version: null, projects_dir: H + '/.claude/projects', config_dir: H + '/.claude' },
    node: '/bin/node', scheduler: { kind: 'cron', name: 'norn-tick', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' },
    projects: [{ name: 'demo', config: '${norn}/projects/demo/project.json' }] };
  fs.writeFileSync(f, JSON.stringify(m));
  assert.equal(loadMachine(f, { meta: M }).projects[0].config, '/mm/meta/projects/demo/project.json');
  fs.writeFileSync(f, JSON.stringify({ ...m, dash: { port: 'x', bind: '127.0.0.1' } }));
  assert.throws(() => loadMachine(f, { meta: M }), /machine\.json: \$\.dash\.port must be integer/);
  fs.writeFileSync(f, JSON.stringify({ ...m, scout: { exe: '/bin/scout' } }));
  assert.throws(() => loadMachine(f, { meta: M }), /machine\.json: \$\.scout is not allowed/, 'an executor has no slot here: its exe lives in the project\'s executors');
  assert.equal(PROJECT_SCHEMA.properties.name.type, 'string');
  // RM-b-106 S9: no agent CLI is required by name - a machine.json with no claude entry loads
  const bare = { ...m }; delete bare.claude; fs.writeFileSync(f, JSON.stringify(bare));
  assert.equal(loadMachine(f, { meta: M }).claude, undefined); assert.equal(MACHINE_SCHEMA.required.includes('claude'), false);
});

test('META-ONBOARD S3: ${project_dir} = the directory of the project.json (a builtin; a var may not shadow it)', () => {
  const d = tmp(), f = write(d, proj({ rules_read_whole: ['${project_dir}/rules/R.md'], vars: { plan: '${root}/plan', notes_root: '${dev}/notes', mine: '${project_dir}/x' }, checkin_extra: '${mine}' }));
  const p = loadProject(f, { home: H, meta: M });
  const pd = path.resolve(d).split(path.sep).join('/');
  assert.equal(p.project_dir, pd);
  assert.deepEqual(p.rules_read_whole, [pd + '/rules/R.md']); assert.equal(p.checkin_extra, pd + '/x');
  assert.throws(() => loadProject(write(tmp(), proj({ vars: { project_dir: '/x' } })), { home: H, meta: M }), /vars\.project_dir shadows a builtin/);
});

test('META-ONBOARD S3: machine.json may carry projects_home (${home} expands)', () => {
  const d = tmp(), f = path.join(d, 'machine.json');
  const m = { schema: 1, home: H, claude: { exe: '/c', version: null, config_dir: '/c', projects_dir: '/c/p' }, node: '/n',
    scheduler: { kind: 'cron', name: 'x', interval_min: 15 }, dash: { port: 1, bind: '127.0.0.1' }, projects: [], projects_home: '${home}/.norn/projects' };
  fs.writeFileSync(f, JSON.stringify(m));
  assert.equal(loadMachine(f, { home: H, meta: M }).projects_home, H + '/.norn/projects');
});

test('wt-project S1: a bare name that is no file and no registered name is refused naming the machine file; a lane worktree copy says so', () => {
  const meta = tmp(), mf = path.join(meta, 'local', 'machine.json').replace(/\\/g, '/');
  assert.throws(() => loadProject('gamma', { meta }), e => e instanceof ConfigError && e.message === `project gamma is no project.json path and no registered name (looked up in ${mf}: none registered)`);
  assert.equal(noProjectHint({ META_ROOT: meta }), ' (none registered: norn project new --root <repo>)');
  fs.writeFileSync(path.join(meta, '.git'), 'gitdir: x\n');
  const lane = "this engine is a lane worktree's copy with no machine file: use the norn on PATH, or pass --project <path to project.json>";
  assert.throws(() => loadProject('gamma', { meta }), e => e.message.endsWith(`none registered; ${lane})`));
  assert.equal(noProjectHint({ META_ROOT: meta }), ` (${lane})`);
  assert.throws(() => loadProject(path.join(meta, 'nope.json'), { meta }), /nope\.json: not found: /);
});
