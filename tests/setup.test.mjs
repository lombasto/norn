// `norn setup` / `norn doctor` / `norn project add`, and what a new machine gets out of the box: the budget a settings profile writes,
// the profiles themselves, and no empty cap anywhere before the owner sets one. Temp meta root, temp home, fake PATH, temp
// CLAUDE_CONFIG_DIR - nothing touches the live ~/.claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp } from './helpers/tmp.mjs';
import { rustReady } from './helpers/rust.mjs';
import { buildStatus } from '../engine/lib/status.mjs';
import { policyLine } from '../engine/lib/tick.mjs';
import { generatedLines, REQUIRED_CAPS, WORK_CLASSES, BASIC_KEYS, STARTER_CAPS, ROLE_AGENTS, settingsView } from '../engine/lib/policy.mjs';
import { loadProfiles, getProfile, profileBudget, profilePolicy, profileChanges, COSTS } from '../engine/lib/profiles.mjs';

test.before(rustReady);   // norn setup builds norn-hook and norn-code: a cold build runs here, never inside a step's time limit

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const WIN = process.platform === 'win32';
const fwd = p => p.replace(/\\/g, '/');

function sandbox({ claude = true, git = true, codex = false, agy = false } = {}) {
  const t = mkTmp('meta-setup-');
  const dirs = { root: path.join(t, 'meta'), home: path.join(t, 'home'), bin: path.join(t, 'bin'), cfg: path.join(t, 'claude-cfg') };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  const exe = n => path.join(dirs.bin, WIN ? n + '.exe' : n);
  if (git) fs.writeFileSync(exe('git'), ''); if (claude) fs.writeFileSync(exe('claude'), '');
  if (codex) fs.writeFileSync(exe('codex'), ''); if (agy) fs.writeFileSync(exe('agy'), '');
  const env = { ...process.env, PATH: dirs.bin, HOME: dirs.home, USERPROFILE: dirs.home, CLAUDE_CONFIG_DIR: dirs.cfg,
    LOCALAPPDATA: path.join(dirs.home, 'AppData', 'Local'), APPDATA: path.join(dirs.home, 'AppData', 'Roaming'), META_ROOT: dirs.root, META_NO_TICK: '1' };
  for (const k of ['NPM_CONFIG_PREFIX', 'npm_config_prefix', 'META_STATE', 'META_PROJECT', 'META_ROLE', 'META_RUN_ID']) delete env[k];
  const runWith = (x, ...args) => { const r = spawnSync(process.execPath, [META, ...args], { env: { ...env, ...x }, encoding: 'utf8', windowsHide: true }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  return { ...dirs, run: (...args) => runWith({}, ...args), runWith, budgetFile: path.join(dirs.root, 'local', 'budget.json'), machine: () => JSON.parse(fs.readFileSync(path.join(dirs.root, 'local', 'machine.json'), 'utf8')) };
}

function project(sb, name = 'demo') {
  const pd = path.join(sb.root, 'projects', name);
  fs.mkdirSync(path.join(pd, 'agents'), { recursive: true }); fs.mkdirSync(path.join(pd, 'skills', `${name}-s`), { recursive: true });
  fs.writeFileSync(path.join(pd, 'agents', `${name}-impl.md`), '# impl\n');
  fs.writeFileSync(path.join(pd, 'skills', `${name}-s`, 'SKILL.md'), '# skill\n');
  fs.mkdirSync(path.join(sb.home, 'dev', name), { recursive: true });
  const f = path.join(pd, 'project.json');
  fs.writeFileSync(f, JSON.stringify({ schema: 1, name, title: name, root: '${home}/dev/' + name,
    install: { agents: `\${norn}/projects/${name}/agents`, skills: `\${norn}/projects/${name}/skills` } }));
  return f;
}

test('setup --non-interactive writes local/machine.json from discovered values', () => {
  const sb = sandbox();
  const r = sb.run('setup', '--non-interactive', '--no-scheduler');
  assert.equal(r.code, 0, r.err + r.out);
  const m = sb.machine();
  assert.equal(m.schema, 1); assert.equal(m.home, fwd(sb.home));
  assert.equal(m.claude.exe, fwd(path.join(sb.bin, WIN ? 'claude.exe' : 'claude')));
  assert.equal(m.claude.config_dir, fwd(sb.cfg)); assert.equal(m.claude.projects_dir, fwd(sb.cfg) + '/projects');
  assert.equal(m.git.exe, fwd(path.join(sb.bin, WIN ? 'git.exe' : 'git')));
  assert.equal(m.node, fwd(process.execPath));
  assert.equal(m.codex, null); assert.ok(!Object.hasOwn(m, 'grok'), 'no grok slot in machine.json');
  assert.match(m.scheduler.name, /^norn-tick-[0-9a-f]{8}$/, 'derived per install (OOTB F-4)'); assert.equal(m.scheduler.interval_min, 15);
  assert.deepEqual(m.dash, { port: 8737, bind: '127.0.0.1' }); assert.deepEqual(m.projects, []);
  assert.match(r.out, /codex: not found \(optional, disabled\)/);
});

test('S9 (e) setup with no agent CLI: one error line, an install line per family that can be the controller, nothing written', () => {
  const sb = sandbox({ claude: false });
  const r = sb.run('setup', '--non-interactive', '--no-scheduler');
  assert.equal(r.code, 1, r.err + r.out);
  assert.match(r.err, /^error: no agent CLI that can be the controller was found: install one of claude, codex, agy\r?$/m);
  for (const f of ['claude', 'codex', 'agy']) assert.match(r.err, new RegExp(`^  ${f}: install: \\S`, 'm'), f);
  assert.match(r.err, /^setup: nothing written\r?$/m);
  for (const f of ['machine.json', 'budget.json']) assert.equal(fs.existsSync(path.join(sb.root, 'local', f)), false, f);
});

test('setup --project registers the project as ${norn}-relative and installs agents / skills with a sha manifest', () => {
  const sb = sandbox(); const f = project(sb);
  const r = sb.run('setup', '--non-interactive', '--no-scheduler', '--project', f);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(sb.machine().projects, [{ name: 'demo', config: '${norn}/projects/demo/project.json' }]);
  assert.equal(fs.readFileSync(path.join(sb.cfg, 'agents', 'demo-impl.md'), 'utf8'), '# impl\n');
  assert.equal(fs.readFileSync(path.join(sb.cfg, 'skills', 'demo-s', 'SKILL.md'), 'utf8'), '# skill\n');
  const man = JSON.parse(fs.readFileSync(path.join(sb.root, 'local', 'install-manifest.json'), 'utf8'));
  assert.deepEqual(man.entries.map(e => [e.project, e.target]).sort(), [['demo', fwd(path.join(sb.cfg, 'agents', 'demo-impl.md'))], ['demo', fwd(path.join(sb.cfg, 'skills', 'demo-s', 'SKILL.md'))]]);
  assert.ok(man.entries.every(e => /^[0-9a-f]{64}$/.test(e.sha256) && e.source.startsWith('${norn}/projects/demo/')));
  // re-run keeps the project list (and the owner's H4 notify opt-in) and is idempotent
  const mf = path.join(sb.root, 'local', 'machine.json');
  fs.writeFileSync(mf, JSON.stringify({ ...sb.machine(), notify: { backend: 'ntfy', topic: 't' } }));
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler').code, 0);
  assert.equal(sb.machine().projects.length, 1);
  assert.deepEqual(sb.machine().notify, { backend: 'ntfy', topic: 't' });
});

// a budget that does not parse is never read as "no caps": that would route to an executor the owner capped
test('a budget.json that does not parse stops norn gen with its name', () => {
  const sb = sandbox(); const f = project(sb);
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler', '--project', f).code, 0);
  fs.writeFileSync(sb.budgetFile, '{"max_codex": 0,');
  const r = sb.run('gen');
  assert.equal(r.code, 1, r.out + r.err); assert.match(r.err, /budget\.json/);
  assert.equal(fs.readFileSync(sb.budgetFile, 'utf8'), '{"max_codex": 0,', 'left for the owner to fix');
});

// ---------- the budget and the settings profiles ----------
// caps exist before anything can start a worker: setup writes the chosen profile's budget, and the profile says whether to schedule
test('setup writes the profile budget when none exists (none named = try-it, the starter caps) and says whether to schedule check-ins', () => {
  const a = sandbox(), r = a.run('setup', '--non-interactive', '--no-scheduler');   // --no-scheduler: the OS scheduler is never queried in a test
  assert.equal(r.code, 0, r.err + r.out);
  const b = JSON.parse(fs.readFileSync(a.budgetFile, 'utf8'));
  assert.deepEqual(b, profileBudget(getProfile('try-it'), { found: ['claude'] }));
  for (const [k, v] of Object.entries(STARTER_CAPS)) assert.equal(b[k], v, `the starter caps are try-it's: ${k}`);
  assert.match(r.out, /wrote .*budget\.json \(starter caps: 1 Claude worker, 0 Codex, weekly stop 50 %, rate cap 0\.3 %\/h/);
  assert.match(r.out, /profile try-it: schedules no check-ins - run `norn tick` by hand/);
  assert.equal(a.machine().scheduler.interval_min, 15, 'no profile named: the discovered interval');
  const s = sandbox(), x = s.run('setup', '--non-interactive', '--no-scheduler', '--profile', 'solo', '--cost', 'cheap');
  assert.equal(x.code, 0, x.err + x.out);
  assert.deepEqual(JSON.parse(fs.readFileSync(s.budgetFile, 'utf8')), profileBudget(getProfile('solo'), { found: ['claude'], cost: 'cheap' }));
  assert.match(x.out, /profile solo, cost cheap/);
  assert.match(x.out, /profile solo: a tick every 15 min, which starts a check-in when one is due - install the scheduler with: norn sched install/);
  assert.equal(s.machine().scheduler.interval_min, 15);
  const t = sandbox();   // a named profile sets a new machine's interval
  assert.equal(t.run('setup', '--non-interactive', '--no-scheduler', '--profile', 'try-it').code, 0);
  assert.equal(t.machine().scheduler.interval_min, 30);
  const again = t.run('setup', '--non-interactive', '--no-scheduler', '--profile', 'heavy');   // an install keeps its interval: the line said the profile's 15
  assert.equal(t.machine().scheduler.interval_min, 30); assert.match(again.out, /profile heavy: a tick every 30 min, which starts a check-in when one is due - install the scheduler with: norn sched install/);
});

test('setup with an existing budget: no --profile = byte-identical ("kept"); an explicit --profile merges only the profile keys and keeps a backup', () => {
  const sb = sandbox();
  fs.mkdirSync(path.dirname(sb.budgetFile), { recursive: true });
  const mine = '{\n "max_claude_workers": 7,\n "reset": "2026-11-16T09:00 local",\n "usd_per_pct": 8.2\n}\n';
  fs.writeFileSync(sb.budgetFile, mine);
  const k = sb.run('setup', '--non-interactive', '--no-scheduler');
  assert.equal(k.code, 0, k.err + k.out); assert.match(k.out, /budget\.json: kept/);
  assert.equal(fs.readFileSync(sb.budgetFile, 'utf8'), mine, 'untouched without a chosen profile');
  const r = sb.run('setup', '--non-interactive', '--no-scheduler', '--profile', 'solo');
  assert.equal(r.code, 0, r.err + r.out);
  const b = JSON.parse(fs.readFileSync(sb.budgetFile, 'utf8'));
  assert.equal(b.max_claude_workers, 2); assert.equal(b.reset, '2026-11-16T09:00 local'); assert.equal(b.usd_per_pct, 8.2);
  assert.equal(fs.readFileSync(sb.budgetFile + '.pre-profile', 'utf8'), mine);
  assert.match(r.out, /max_claude_workers 7 -> 2/);
});

test('setup: an unknown profile / cost is refused before anything is written', () => {
  const sb = sandbox();
  const r = sb.run('setup', '--non-interactive', '--no-scheduler', '--profile', 'nope');
  assert.equal(r.code, 2); assert.match(r.err, /unknown profile nope \(known: try-it, solo, heavy\)/);
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler', '--cost', 'lavish').code, 2);
  assert.ok(!fs.existsSync(path.join(sb.root, 'local')), 'nothing written');
});

test('STATUS, the check-in policy line and the generated check-in line never print an empty cap', () => {
  const t = mkTmp('meta-setup-status-'), state = path.join(t, 'state');
  fs.mkdirSync(state, { recursive: true });
  const s = buildStatus({ state, budget: {}, projectsDir: path.join(t, 'none'), now: new Date('2026-11-12T10:00:00Z') });
  for (const l of s.text.split(/\r?\n/).filter(l => /cap/.test(l))) assert.doesNotMatch(l, /=\s*(;|$)|\bcap\s*(;|->)|\/ cap\s*$/, `empty cap in: ${l}`);
  assert.match(s.text, /max_claude_workers=unset \(no limit\)/);
  assert.doesNotMatch(policyLine({}), / - Claude| - Codex|\(- /);
  assert.match(policyLine({}), /caps unset \(no limit\) Claude/);
  assert.doesNotMatch(generatedLines({}).checkin, /undefined/);
});

const ROLES = ['auto', 'wait', 'opus-xhigh', ...ROLE_AGENTS], CODEX = ['codex-sol', 'codex-astra'];
const routes = pol => [...Object.values(pol.executors).map(e => e.executor), ...Object.values(pol.fallbacks)];

test('profiles are data: try-it (the default), solo, heavy; each sets every required cap, the check-in model / effort and the scheduler', () => {
  const { profiles, cost } = loadProfiles();
  assert.deepEqual(profiles.map(p => p.name), ['try-it', 'solo', 'heavy']);
  assert.deepEqual(profiles.filter(p => p.default).map(p => p.name), ['try-it']);
  for (const p of profiles) {
    for (const k of [...REQUIRED_CAPS, 'checkin_model', 'checkin_effort']) assert.ok({ ...p.budget, ...p.codex }[k] !== undefined, `${p.name} sets ${k}`);
    assert.equal(typeof p.scheduler.on, 'boolean'); assert.ok(Number.isInteger(p.scheduler.interval_min));
    assert.ok(p.label, `${p.name} has a label`);
    for (const c of Object.keys(p.routing)) assert.ok(Object.hasOwn(WORK_CLASSES, c), `${p.name} routes a known class ${c}`);
  }
  assert.deepEqual(Object.keys(cost).sort(), [...COSTS].sort(), 'every cost has its model / effort table');
  assert.throws(() => getProfile('nope'), /unknown profile nope \(known: try-it, solo, heavy\)/);
});

test('every profile x cost routes only to the generic roles + the executors setup found', () => {
  for (const p of loadProfiles().profiles) for (const cost of COSTS) for (const found of [['claude'], ['claude', ...CODEX]]) {
    const pol = profilePolicy(p, { found, cost });
    assert.deepEqual(Object.keys(pol.executors).sort(), Object.keys(WORK_CLASSES).sort(), `${p.name}: every class routed`);
    for (const n of routes(pol)) assert.ok([...ROLES, ...found].includes(n), `${p.name}/${cost}/${found}: ${n}`);
  }
  assert.equal(profilePolicy(getProfile('solo'), { found: ['claude', ...CODEX] }).executors.review.executor, 'codex-sol', 'solo: review on Codex when found');
  assert.equal(profilePolicy(getProfile('solo'), { found: ['claude'] }).executors.review.executor, 'planner', 'solo: a Claude stand-in without Codex');
  // a project with its own role agents: the generic role maps to the project's agent of that role
  const own = profilePolicy(getProfile('heavy'), { found: ['claude'], agents: ['app-implementer', 'app-planner', 'app-runner'] });
  assert.equal(own.executors.planning.executor, 'app-planner'); assert.equal(own.executors.critical_implementation.executor, 'app-implementer');
});

test('--cost changes model / effort only: cheap never Opus and never more effort than balanced, quality never less', () => {
  const rank = e => ['', 'low', 'medium', 'high', 'xhigh'].indexOf(e);
  for (const p of loadProfiles().profiles) {
    const at = cost => ({ pol: profilePolicy(p, { found: ['claude', ...CODEX], cost }), b: profileBudget(p, { found: ['claude', ...CODEX], cost }) });
    const bal = at('balanced'), cheap = at('cheap'), q = at('quality');
    for (const c of Object.keys(WORK_CLASSES)) {
      for (const x of [cheap, q]) assert.equal(x.pol.executors[c].executor, bal.pol.executors[c].executor, `${p.name} ${c}: same executor`);
      assert.doesNotMatch(cheap.pol.executors[c].model, /opus/, `${p.name} ${c} cheap`);
      assert.ok(rank(cheap.pol.executors[c].effort) <= rank(bal.pol.executors[c].effort)); assert.ok(rank(q.pol.executors[c].effort) >= rank(bal.pol.executors[c].effort));
    }
    for (const k of REQUIRED_CAPS) { assert.equal(cheap.b[k], bal.b[k], `${p.name} ${k}`); assert.equal(q.b[k], bal.b[k], `${p.name} ${k}`); }
    assert.equal(cheap.b.checkin_model, 'claude-sonnet-5-5');
    assert.deepEqual(cheap.pol.fallbacks, bal.pol.fallbacks);
  }
  assert.throws(() => profilePolicy(getProfile('solo'), { cost: 'lavish' }), /unknown cost lavish \(known: cheap, balanced, quality\)/);
});

test('profileChanges = Settings keys only (every key a real Settings row) and valid values for them', () => {
  const rows = Object.fromEntries(settingsView({}).map(s => [s.key, s]));
  for (const p of loadProfiles().profiles) {
    const ch = profileChanges(p, { found: ['claude'] });
    for (const [k, v] of Object.entries(ch)) {
      assert.ok(rows[k], `${p.name}: ${k} is a Settings row`);
      if (rows[k].type === 'enum') assert.ok(rows[k].options.includes(v), `${p.name}: ${k}=${v} in ${rows[k].options}`);
    }
  }
  for (const k of BASIC_KEYS) assert.ok(rows[k], `basic ${k} is a Settings row`);
  for (const k of [...REQUIRED_CAPS, 'checkin_model', 'checkin_effort']) assert.ok(BASIC_KEYS.includes(k), `basic has ${k}`);
});

test('install never overwrites an unmanaged file that differs', () => {
  const sb = sandbox(); const f = project(sb);
  fs.mkdirSync(path.join(sb.cfg, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(sb.cfg, 'agents', 'demo-impl.md'), 'mine\n');
  const r = sb.run('setup', '--non-interactive', '--no-scheduler', '--project', f);
  assert.equal(r.code, 1); assert.match(r.err, /demo-impl\.md exists and is not managed by meta: not overwritten/);
  assert.equal(fs.readFileSync(path.join(sb.cfg, 'agents', 'demo-impl.md'), 'utf8'), 'mine\n');
});

test('project add appends to machine.json; needs setup first; a second project with the same name is refused', () => {
  const sb = sandbox(); const f = project(sb);
  let r = sb.run('project', 'add', f);
  assert.equal(r.code, 2); assert.match(r.err, /no machine\.json: run norn setup first/);
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler').code, 0);
  r = sb.run('project', 'add', f); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /demo added/);
  const g = project(sb, 'other'); assert.equal(sb.run('project', 'add', g).code, 0);
  assert.deepEqual(sb.machine().projects.map(p => p.name), ['demo', 'other']);
  const elsewhere = path.join(sb.home, 'demo2.json');
  fs.writeFileSync(elsewhere, JSON.stringify({ schema: 1, name: 'demo', title: 'x', root: '${home}' }));
  r = sb.run('project', 'add', elsewhere); assert.equal(r.code, 2); assert.match(r.err, /a project named demo is already registered/);
  fs.writeFileSync(elsewhere, '{"schema":1,"name":"bad"}');
  r = sb.run('project', 'add', elsewhere); assert.equal(r.code, 2); assert.match(r.err, /\$\.title is required/);
});

test('doctor: ok after setup; reports drift, a stale source, a missing target and a missing project root', () => {
  const sb = sandbox(); const f = project(sb);
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler', '--project', f).code, 0);
  let r = sb.run('doctor'); assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /^doctor: ok/m);
  assert.match(r.out, /^ok norn-hook \S/m); assert.match(r.out, /^ok norn-code \S/m);   // both Rust parts, each on its own line
  fs.writeFileSync(path.join(sb.cfg, 'agents', 'demo-impl.md'), '# impl edited by hand\n');
  fs.writeFileSync(path.join(sb.root, 'projects', 'demo', 'skills', 'demo-s', 'SKILL.md'), '# skill v2\n');
  r = sb.run('doctor'); assert.equal(r.code, 1);
  assert.match(r.out, /PROBLEM .*demo-impl\.md: drift \(edited after install\)/);
  assert.match(r.out, /PROBLEM .*SKILL\.md: stale \(source changed since install/);
  fs.rmSync(path.join(sb.cfg, 'agents', 'demo-impl.md'));
  fs.rmSync(path.join(sb.home, 'dev', 'demo'), { recursive: true });
  r = sb.run('doctor');
  assert.match(r.out, /PROBLEM .*demo-impl\.md: missing/); assert.match(r.out, /PROBLEM demo: root .* does not exist/);
  // project add re-installs the changed source (managed target, same sha as the manifest) -> skill fixed
  fs.mkdirSync(path.join(sb.home, 'dev', 'demo'));
  assert.equal(sb.run('project', 'add', f).code, 0);
  assert.equal(fs.readFileSync(path.join(sb.cfg, 'skills', 'demo-s', 'SKILL.md'), 'utf8'), '# skill v2\n');
  r = sb.run('doctor'); assert.equal(r.code, 0, r.out);
});

test('doctor (win32): reports the resolved codex command (npm .cmd shim -> node + entry, --version runs); an unresolvable shim is a PROBLEM', { skip: !WIN }, () => {
  const sb = sandbox(); const f = project(sb);
  const shim = path.join(sb.bin, 'codex.cmd');
  fs.writeFileSync(shim, '@echo hi\r\n');
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler', '--project', f).code, 0);
  let r = sb.run('doctor'); assert.equal(r.code, 1, r.out);
  assert.match(r.out, /PROBLEM codex: cannot resolve .*codex\.cmd/);
  fs.mkdirSync(path.join(sb.bin, 'node_modules', 'c'), { recursive: true });
  fs.writeFileSync(path.join(sb.bin, 'node_modules', 'c', 'codex.js'), "console.log('codex-cli 9.9.9')");
  fs.writeFileSync(shim, '@ECHO off\r\nSET "_prog=node"\r\n"%_prog%"  "%dp0%\\node_modules\\c\\codex.js" %*\r\n');
  r = sb.run('doctor'); assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^ok codex command .*node(\.exe)? .*node_modules\/c\/codex\.js \(codex-cli 9\.9\.9\)$/m);
});

test('doctor without machine.json says to run setup', () => {
  const sb = sandbox(); const r = sb.run('doctor');
  assert.equal(r.code, 1); assert.match(r.out + r.err, /no machine\.json: run norn setup/);
});

// S8: project sources carry ${...} forms only (lint); install renders the project's builtin vars so the installed agent works
test('install renders ${norn} / ${home} / ${root} / ${name} in agent and skill text; other ${...} kept (the retired ${meta} too: RM-38); doctor ok, stale after a source edit', () => {
  const sb = sandbox(); const f = project(sb);
  const src = path.join(sb.root, 'projects', 'demo', 'agents', 'demo-impl.md');
  fs.writeFileSync(src, '# impl\nrules ${norn}/house-rules.txt, repo ${root}, home ${home}, project ${name}, shell ${HOME} ${lane}, old ${meta}\n');
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler', '--project', f).code, 0);
  assert.equal(fs.readFileSync(path.join(sb.cfg, 'agents', 'demo-impl.md'), 'utf8'),
    `# impl\nrules ${fwd(sb.root)}/house-rules.txt, repo ${fwd(sb.home)}/dev/demo, home ${fwd(sb.home)}, project demo, shell \${HOME} \${lane}, old \${meta}\n`);
  const d = sb.run('doctor'); assert.equal(d.code, 0, d.out); assert.match(d.out, /doctor: ok/);
  fs.appendFileSync(src, 'more\n');
  const d2 = sb.run('doctor'); assert.equal(d2.code, 1); assert.match(d2.out, /demo-impl\.md: stale/);
});

test('setup puts a `norn` shim in ~/.local/bin (design 3.5 "on PATH after setup"); a foreign file is kept (S9)', () => {
  const sb = sandbox();
  const r = sb.run('setup', '--non-interactive', '--no-scheduler', '--force');
  assert.equal(r.code, 0, r.err + r.out);
  const bin = path.join(sb.home, '.local', 'bin');
  const sh = fs.readFileSync(path.join(bin, 'norn'), 'utf8');
  assert.match(sh, /^#!\/bin\/sh\n/); assert.ok(sh.includes(fwd(META)), sh);
  if (WIN) assert.ok(fs.readFileSync(path.join(bin, 'norn.cmd'), 'utf8').includes(META), 'norn.cmd');
  assert.match(r.out, /not on PATH/);  // the sandbox PATH is only the fake bin dir
  const own = spawnSync(WIN ? path.join(bin, 'norn.cmd') : path.join(bin, 'norn'), ['rec', 'list', '--state', path.join(sb.root, 'st')],
    { env: { ...process.env, META_ROLE: 'owner' }, encoding: 'utf8', shell: WIN });
  assert.equal(own.status, 0, own.stderr);
  fs.writeFileSync(path.join(bin, 'norn'), 'mine\n');
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler', '--force').code, 0);
  assert.equal(fs.readFileSync(path.join(bin, 'norn'), 'utf8'), 'mine\n');
});

test('setup writes only the `norn` launcher (norn.cmd beside it on Windows) and it runs engine/bin/norn.mjs (META-RENAME R1)', () => {
  const sb = sandbox();
  const bin = path.join(sb.home, '.local', 'bin');
  const f = sb.run('setup', '--non-interactive', '--no-scheduler', '--force');
  assert.equal(f.code, 0, f.out + f.err);
  assert.match(fs.readFileSync(path.join(bin, 'norn'), 'utf8'), /engine\/bin\/norn\.mjs/, 'norn runs norn.mjs');
  assert.deepEqual(fs.readdirSync(bin).sort(), WIN ? ['norn', 'norn.cmd'] : ['norn']);
  const own = spawnSync(WIN ? path.join(bin, 'norn.cmd') : path.join(bin, 'norn'), ['rec', 'list', '--state', path.join(sb.root, 'st')],
    { env: { ...process.env, META_ROLE: 'owner' }, encoding: 'utf8', shell: WIN });
  assert.equal(own.status, 0, own.stderr);
});

// META-RENAME R1 bug (11-13 01:46Z): a merge worker ran `META_ROOT=<tmp> norn setup` in its worktree; HOME was the owner's, so setup
// pointed the owner's ~/.local/bin/norn(.cmd) at that worktree. A launcher never points at a linked git worktree unless --force.
const fakeInstall = (t, worktreeOf) => {
  const root = path.join(t, worktreeOf ? 'wt' : 'main');
  fs.mkdirSync(path.join(root, 'engine', 'bin'), { recursive: true }); fs.writeFileSync(path.join(root, 'engine', 'bin', 'norn.mjs'), '');
  if (worktreeOf) fs.writeFileSync(path.join(root, '.git'), `gitdir: ${fwd(worktreeOf)}/.git/worktrees/wt\n`);
  else fs.mkdirSync(path.join(root, '.git'));
  return root;
};
test('a launcher is never pointed at a linked git worktree: setup names the main checkout and needs --force; a main checkout / plain copy is written', async () => {
  const { installShim } = await import('../engine/lib/setup.mjs');
  const t = mkTmp('meta-shimwt-'), home = path.join(t, 'home'), main = fakeInstall(t), wt = fakeInstall(t, main), bin = path.join(home, '.local', 'bin');
  let lines = [];
  installShim({ home, root: wt, env: {}, out: s => lines.push(s) });
  assert.equal(fs.existsSync(path.join(bin, 'norn')), false, 'nothing written from a worktree');
  const said = lines.join('\n');
  assert.match(said, /linked git worktree/); assert.match(said, /--force/);
  assert.ok(said.includes(`main checkout is ${fwd(main)} `), said);
  lines = [];
  installShim({ home, root: wt, force: true, env: {}, out: s => lines.push(s) });
  assert.ok(fs.readFileSync(path.join(bin, 'norn'), 'utf8').includes(`${fwd(wt)}/engine/bin/norn.mjs`), 'with --force: written');
  installShim({ home, root: main, env: {}, out: () => {} });
  assert.match(fs.readFileSync(path.join(bin, 'norn'), 'utf8'), /\/main\/engine\/bin\/norn\.mjs/, 'the main checkout takes over a launcher whose worktree is gone or ours');
});

// SHIP-READY R1 (a stranger's Windows install): the "not on PATH" hint was sh syntax (alias norn='...') on Windows too, where
// PowerShell's alias cannot carry arguments. Each OS gets a line its own shell runs.
test('the launcher\'s "not on PATH" hint is in the shell of the OS: PowerShell on Windows, sh elsewhere', async () => {
  const { installShim } = await import('../engine/lib/setup.mjs');
  const said = platform => { const t = mkTmp('meta-shimhint-'), lines = []; installShim({ home: path.join(t, 'home'), root: fakeInstall(t), platform, env: {}, out: s => lines.push(s) }); return { t, s: lines.join('\n') }; };
  const w = said('win32');
  assert.match(w.s, /not on PATH/);
  assert.doesNotMatch(w.s, /alias norn=/, w.s);
  assert.ok(w.s.includes(`function norn { node "${fwd(w.t)}/main/engine/bin/norn.mjs" @args }`), w.s);
  const l = said('linux');
  assert.ok(l.s.includes(`alias norn='node ${fwd(l.t)}/main/engine/bin/norn.mjs'`), l.s);
});

// META-ONBOARD S1 (3-OS smoke, macOS red): the CLI started through a symlinked / junction path (macOS /var -> /private/var) must
// still run - the "am I the main module" check compared the given argv path with the real module path and silently did nothing.
test('the CLI runs when started through a symlinked (junction) engine root: setup writes machine.json', () => {
  const sb = sandbox();
  const repo = path.resolve(path.dirname(META), '..', '..'), link = path.join(path.dirname(sb.root), 'engine-link');
  fs.symlinkSync(repo, link, WIN ? 'junction' : 'dir');
  const r = spawnSync(process.execPath, [path.join(link, 'engine', 'bin', 'norn.mjs'), 'setup', '--non-interactive', '--no-scheduler'],
    { env: { ...process.env, PATH: sb.bin, HOME: sb.home, USERPROFILE: sb.home, CLAUDE_CONFIG_DIR: sb.cfg, META_ROOT: sb.root }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /wrote .*machine\.json/);
  assert.ok(fs.existsSync(path.join(sb.root, 'local', 'machine.json')), 'machine.json written under META_ROOT');
});

test('setup verifies its own write: machine.json that cannot be written is a loud error (exit 1), not a crash or a silent 0', () => {
  const sb = sandbox();
  fs.mkdirSync(path.join(sb.root, 'local', 'machine.json'), { recursive: true });   // a directory where the file must go
  const r = sb.run('setup', '--non-interactive', '--no-scheduler');
  assert.equal(r.code, 1, r.err + r.out);
  assert.match(r.err, /^error: .*machine\.json/m);
  assert.doesNotMatch(r.err, /\n\s+at /, 'no stack trace');
});

// META-ONBOARD S2 (SPEC 3.1): a missing prerequisite is named with this OS's official install line (printed, never run)
const installLine = tool => (WIN ? { git: 'winget install --id Git.Git -e --source winget', claude: 'irm https://claude.ai/install.ps1 | iex', codex: 'npm install -g @openai/codex', gh: 'winget install --id GitHub.cli' }
  : process.platform === 'darwin' ? { git: 'brew install git', claude: 'curl -fsSL https://claude.ai/install.sh | bash', codex: 'npm install -g @openai/codex', gh: 'brew install gh' } : null)?.[tool];

test('setup with a missing git prints error + the install line for this OS and writes nothing', () => {
  const sb = sandbox({ git: false });
  const r = sb.run('setup', '--non-interactive', '--no-scheduler');
  assert.equal(r.code, 1, r.err + r.out);
  assert.match(r.err, /^error: git not found \(required: PATH\)\r?\n {2}install: .+/m);
  if (installLine('git')) assert.ok(r.err.includes('  install: ' + installLine('git')), r.err);
  assert.equal(fs.existsSync(path.join(sb.root, 'local', 'machine.json')), false);
});

test('doctor: a missing required tool is a PROBLEM with its install line (exit 1); missing optional codex / gh are notes (exit 0)', () => {
  const sb = sandbox();
  assert.equal(sb.run('setup', '--non-interactive', '--no-scheduler').code, 0);
  let r = sb.run('doctor');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^note codex not found \(optional\) - install: /m); assert.match(r.out, /^note gh not found \(optional\) - install: /m);
  if (installLine('gh')) assert.ok(r.out.includes(installLine('gh')), r.out);
  assert.match(r.out, /doctor: ok/);
  fs.rmSync(path.join(sb.bin, WIN ? 'claude.exe' : 'claude'));
  r = sb.run('doctor');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^PROBLEM claude: .* does not exist \(rerun norn setup\)\r?\n {2}install: /m);
  if (installLine('claude')) assert.ok(r.out.includes('  install: ' + installLine('claude')), r.out);
});

// RM-b-106 S9: setup needs one agent CLI that can be the controller (harness/index.mjs checkinExecutors), whichever it is. An empty file
// is found but cannot start; runnable() writes one that does: `--version` prints a line, `login status` exits 0 when FAKE_AUTH=in, else 1
function runnable(sb, name) {
  const js = path.join(sb.bin, `${name}-cli.js`);
  fs.writeFileSync(js, `if (process.argv.slice(2).join(' ') === 'login status') process.exit(process.env.FAKE_AUTH === 'in' ? 0 : 1);\nconsole.log('${name} 0.1.0');\n`);
  if (WIN) fs.writeFileSync(path.join(sb.bin, name + '.cmd'), `@"node" "%dp0%\\${name}-cli.js" %*\r\n`);
  else fs.writeFileSync(path.join(sb.bin, name), `#!${process.execPath}\nimport(${JSON.stringify(js)});\n`, { mode: 0o755 });
}
const SETUP = ['setup', '--non-interactive', '--no-scheduler'];
const budgetOf = sb => JSON.parse(fs.readFileSync(sb.budgetFile, 'utf8'));
const oldBudget = sb => { fs.mkdirSync(path.dirname(sb.budgetFile), { recursive: true }); fs.writeFileSync(sb.budgetFile, '{ "max_claude_workers": 1 }\n'); };

test('S9 (f) setup with Codex alone: no claude key, its one check-in executor written to the new budget; a second run keeps the file', () => {
  const sb = sandbox({ claude: false, codex: true }), r = sb.run(...SETUP);
  assert.equal(r.code, 0, r.err + r.out);
  const m = sb.machine();
  assert.equal(Object.hasOwn(m, 'claude'), false); assert.equal(m.codex.exe, fwd(path.join(sb.bin, WIN ? 'codex.exe' : 'codex')));
  assert.match(r.out, /^claude: not found \(optional, disabled\)\r?$/m);
  assert.match(r.out, /^controller executors: codex-sol \(the only agent CLI found here that can run a check-in; written to .*budget\.json; change it in the dashboard Settings › Controller chat\)\r?$/m);
  assert.match(r.out, /^note: Claude Code was not found: the dashboard chat, the starter caps and the starter routing are set up for it/m);
  assert.deepEqual(budgetOf(sb), { ...profileBudget(getProfile('try-it'), { found: ['claude', 'codex-sol', 'codex-astra'] }), controller_executors: ['codex-sol'] });
  const k = sb.run(...SETUP);
  assert.equal(k.code, 0, k.err + k.out); assert.match(k.out, /budget\.json: kept/); assert.doesNotMatch(k.out, /controller executors/i);
});

test('S9 (g) setup with Codex and agy, no Claude Code: two vendors, no list written; the note names the row and the names found', () => {
  const sb = sandbox({ claude: false, codex: true, agy: true }), r = sb.run(...SETUP);
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(Object.hasOwn(budgetOf(sb), 'controller_executors'), false);
  assert.match(r.out, /^note: Controller executors \(claude\) names no agent CLI found here that can run a check-in - set it in the dashboard Settings › Controller chat \(found here: codex-sol, codex-astra, agy\)\r?$/m);
});

test('S9 (h) setup with Codex alone and a budget file from before: the file is kept byte for byte; the note names the row', () => {
  const sb = sandbox({ claude: false, codex: true }); oldBudget(sb);
  const r = sb.run(...SETUP);
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(fs.readFileSync(sb.budgetFile, 'utf8'), '{ "max_claude_workers": 1 }\n');
  assert.match(r.out, /^note: Controller executors \(claude\) names no agent CLI found here that can run a check-in - .*\(found here: codex-sol, codex-astra\)\r?$/m);
  assert.doesNotMatch(r.out, /^controller executors:/m);
});

test('S9 (i) setup with Claude Code: no list in the new budget, no line about it, no note about a missing Claude Code', () => {
  const sb = sandbox(), r = sb.run(...SETUP);
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(Object.hasOwn(budgetOf(sb), 'controller_executors'), false);
  assert.doesNotMatch(r.out, /controller executors/i); assert.doesNotMatch(r.out, /note: Claude Code was not found/);
});

test('S9 (j) setup --project with Codex alone: nothing under the Claude config folder, only Codex packs that name no Claude path, one note', () => {
  const sb = sandbox({ claude: false, codex: true }), f = project(sb);
  const r = sb.run(...SETUP, '--profile', 'solo', '--project', f);
  assert.equal(r.code, 0, r.err + r.out);
  assert.deepEqual(fs.readdirSync(sb.cfg), []);
  const man = JSON.parse(fs.readFileSync(path.join(sb.root, 'local', 'install-manifest.json'), 'utf8'));
  assert.ok(man.entries.length, 'the role has a Codex pack');
  for (const e of man.entries) {
    assert.equal(e.kind, 'pack'); assert.match(e.target, /\.codex\.md$/); assert.ok(fs.existsSync(e.target), e.target);
    const text = fs.readFileSync(e.target, 'utf8');
    assert.ok(!text.includes(fwd(sb.cfg)), 'no Claude config path'); assert.doesNotMatch(text, /^## Skills/m);
  }
  assert.match(r.out, /^note: demo: Claude Code is not on this machine - its agents, skills and resume hook are not installed\r?$/m);
});

test('S9 (k) doctor with Codex alone, signed in: the login of the controller executor is checked; Claude Code is an optional note', () => {
  const sb = sandbox({ claude: false }); runnable(sb, 'codex');
  assert.equal(sb.run(...SETUP).code, 0);
  const r = sb.runWith({ FAKE_AUTH: 'in' }, 'doctor');
  assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /^doctor: ok/m);
  assert.match(r.out, /^ok codex auth: logged in\r?$/m);
  assert.match(r.out, /^note claude not found \(optional\) - install: /m);
  assert.doesNotMatch(r.out, /claude auth/);
});

test('S9 (l) doctor with Codex alone, signed out: a PROBLEM with its login command', () => {
  const sb = sandbox({ claude: false }); runnable(sb, 'codex');
  assert.equal(sb.run(...SETUP).code, 0);
  const r = sb.runWith({ FAKE_AUTH: 'out' }, 'doctor');
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /^PROBLEM codex: not logged in - run: codex login\r?$/m);
});

test('S9 (m) doctor with Codex alone and the default list: one PROBLEM that names the reason, the row and the names found', () => {
  const sb = sandbox({ claude: false, codex: true }); oldBudget(sb);
  assert.equal(sb.run(...SETUP).code, 0);
  const r = sb.run('doctor');
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /^PROBLEM controller executors: no member can run a check-in \(claude: no claude executable \(machine\.json; run norn setup\)\) - install one and run norn setup, or change Settings › Controller chat › Controller executors \(found here: codex-sol, codex-astra\)\r?$/m);
});

test('S9 (n) doctor: a first choice that cannot run is a warning, a later one a note; the member that can run is checked', () => {
  const sb = sandbox({ claude: false }); runnable(sb, 'codex');
  assert.equal(sb.run(...SETUP).code, 0);
  fs.writeFileSync(sb.budgetFile, JSON.stringify({ ...budgetOf(sb), controller_executors: ['claude', 'nope', 'codex-sol'] }));
  const r = sb.runWith({ FAKE_AUTH: 'in' }, 'doctor');
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /^warn controller executors: the first choice claude cannot run a check-in \(no claude executable \(machine\.json; run norn setup\)\): check-ins run on codex-sol\r?$/m);
  assert.match(r.out, /^note controller executors: nope is passed over \(unknown executor\)\r?$/m);
  assert.match(r.out, /^ok codex auth: logged in\r?$/m);
});

test('S9 (o) doctor with agy alone: setup seats it; its login is a note (agy has no local login check)', () => {
  const sb = sandbox({ claude: false }); runnable(sb, 'agy');
  assert.equal(sb.run(...SETUP).code, 0);
  const r = sb.run('doctor');
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /^note agy auth: not checked \(no local login check for agy\)\r?$/m);
});

test('S9 (p) doctor with Claude Code and the default list: no line about the list; the login line of today', () => {
  const sb = sandbox();
  assert.equal(sb.run(...SETUP).code, 0);
  const r = sb.run('doctor');
  assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /^doctor: ok/m);
  assert.doesNotMatch(r.out, /controller executors/i); assert.match(r.out, /^note claude auth: not checked \(/m);
});
