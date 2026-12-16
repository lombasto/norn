// grok-support G1: a preset CLI found without PATH (its install_dirs, a {home} placeholder) and the models its login is offered (its
// model_list: args + how a line is read) asked by `norn models refresh`, stored per preset beside the harness sources, shown by `norn models`
// and offered by the Settings routing rows. A fake CLI script stands in for grok (never the real one); the sample is
// tests/fixtures/models/grok-models.txt (grok 2.0.21's `grok models`, its login line made neutral).
// reads: tests/fixtures/models/grok-models.txt, engine/presets/*.json, engine/presets/models/built-in.json
// reads: engine/lib/supervisor.mjs, engine/bin/exit-watch.mjs, engine/prompts/CRITIQUE.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findExe } from '../engine/lib/paths.mjs';
import { presetFor, presetExe, presetProblems, expandPresets, loadPresets } from '../engine/lib/presets.mjs';
import { BUILT_IN, mergeCatalogue, readModelList, refreshCatalogue, refreshDue, catalogueFile, loadCatalogue, sourceLines, routingModels, labelOf, modelInfo, listOf, listWords } from '../engine/lib/models.mjs';
import { doctor } from '../engine/lib/setup.mjs';
import { tickModels } from '../engine/lib/tick.mjs';
import { delegateStart, startRanked } from '../engine/lib/delegate.mjs';
import { buildCommand, queueSpecPath, startRun } from '../engine/lib/runs.mjs';
import { askStart } from '../engine/lib/ask.mjs';
import { readStart } from '../engine/lib/adopt.mjs';
import { record } from '../engine/lib/records.mjs';
import { findingsFile } from '../engine/lib/fixer.mjs';
import { registerFile } from '../engine/lib/slop/register.mjs';
import { emptyRepo } from './helpers/git-fast.mjs';
import { execFileSync } from 'node:child_process';
import { runProbe } from '../engine/lib/probe.mjs';
import { askVoice } from '../engine/lib/slop/voice.mjs';
import { runEnded } from './helpers/wait.mjs';
import { familyOf } from '../engine/lib/usage.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { launchExe, launchParts, resolveAtFill } from '../engine/lib/launchpolicy.mjs';
import { catalogueOf, knownEfforts, knownModels, launchArgsRefusal, launchModels } from '../engine/lib/launchargs.mjs';
import { adapterFor, capsMatrix } from '../engine/lib/harness/index.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = fs.readFileSync(path.join(HERE, 'fixtures', 'models', 'grok-models.txt'), 'utf8');
const W = process.platform === 'win32', fwd = p => p.replace(/\\/g, '/'), T0 = Date.parse('2026-12-15T10:00:00Z');
const GROK = () => ({ preset: 'grok', ...presetFor('grok') });
// a fake `grok` in dir: an npm-style .cmd shim (Windows) or an executable script (POSIX) running `js` -> its path as which() finds it
function fakeGrok(dir, js = 'process.exit(0);') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'grok.js'), js + '\n');
  if (W) { fs.writeFileSync(path.join(dir, 'grok.cmd'), `@ECHO off\r\nnode "%dp0%\\grok.js" %*\r\n`); return fwd(path.join(dir, 'grok.cmd')); }
  fs.writeFileSync(path.join(dir, 'grok'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, 'grok.js')}" "$@"\n`); fs.chmodSync(path.join(dir, 'grok'), 0o755);
  return fwd(path.join(dir, 'grok'));
}
// a temp machine: an empty PATH dir, a home, a state home -> { root, bin, home, state, env (the PATH dir, the home) }
function machine() {
  const root = mkTmp('meta-preset-models-'), bin = path.join(root, 'bin'), home = path.join(root, 'home');
  fs.mkdirSync(bin); fs.mkdirSync(home);
  return { root, bin, home, state: path.join(root, 'state'), env: { PATH: bin, PATHEXT: '.CMD;.EXE', USERPROFILE: home, HOME: home, META_ROOT: root } };
}
const installDir = m => path.join(m.home, '.grok', 'bin');
// The 13 externalCompat cells, independently of what the shipped preset contains. Never dump the child's full env.
const flags = ['CLAUDE', 'CURSOR'].flatMap(v => ['MCPS', 'HOOKS', 'AGENTS', 'SKILLS', 'RULES', 'SESSIONS'].map(s => `GROK_${v}_${s}_ENABLED`)).concat('GROK_CODEX_SESSIONS_ENABLED');
const off = Object.fromEntries(flags.map(k => [k, '0']));
for (const [field, value] of [['switches', { PATH: '0' }], ['switches', { [flags[0]]: '${env:OTHER}' }], ['switches', { [flags[0]]: 0 }], ['env', off]]) {
  test(`preset switches: load refuses ${field} ${JSON.stringify(value).slice(0, 44)}`, () => {
    const dir = mkTmp();
    fs.writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({ ...presetFor('grok'), [field]: value }));
    assert.throws(() => loadPresets(dir), new RegExp(`preset bad: .*${field}`));
  });
}

function switchedCli(t, preset, env = {}) {
  const m = machine(), got = path.join(m.bin, 'got.json'), executor = 'scout', model = 'local';
  // A test launched by a worker may already have the switches.
  for (const k of flags) if (Object.hasOwn(process.env, k)) {
    const v = process.env[k]; delete process.env[k]; t.after(() => { process.env[k] = v; });
  }
  const exe = fakeGrok(m.bin, `const env = Object.fromEntries(${JSON.stringify(flags)}.map(k => [k, process.env[k]]));
    require('fs').writeFileSync(${JSON.stringify(got)}, JSON.stringify({ env, args: process.argv.slice(2) }));
    console.log('  * local (default)\\n## DONE');`);
  const project = expandPresets({ name: 'demo', executors: { scout: { preset, model, exe: process.execPath, env, brief: 'file',
    args: [path.join(m.bin, 'grok.js'), '{mode}'], modes: GROK().modes } } });
  const entry = project.executors.scout, check = access => {
    const child = JSON.parse(fs.readFileSync(got, 'utf8'));
    assert.deepEqual(child.env, preset === 'grok' ? { ...off, ...env } : {});
    if (preset === 'grok' && access) checkTools(child.args, access);
  };
  return { m, project, entry, exe, check, executor, model };
}

for (const preset of ['grok', 'qwen-code']) {
  for (const mode of ['run', 'ro', 'no-tools']) test(`preset switches: ${preset} ${mode} child`, async t => {
    const { m, project, entry, executor, check } = switchedCli(t, preset);
    const opts = { state: m.state, worktree: m.home, locksDir: path.join(m.root, 'locks'), executor, budget: {} };
    const brief = path.join(m.root, 'brief.md'); fs.writeFileSync(brief, 'example');
    const r = mode === 'run' ? startRun({ ...opts, ...launchParts({ project, executor }), exe: entry.exe, brief, lane: 'demo', tick: null })
      : delegateStart({ ...opts, project, q: 'example', mode });
    await runEnded(m.state, r.run);
    check({ ro: 'read-only', 'no-tools': 'no-tools' }[mode]);
  });
  for (const site of ['models', 'probe', 'voice', 'caps', 'detect']) test(`preset switches: ${preset} ${site} child`, t => {
    const { m, project, entry, exe, executor, model, check } = switchedCli(t, preset);
    if (site === 'models') refreshCatalogue(m.state, { machine: {}, env: m.env, presets: { [preset]: { ...presetFor(preset), exe, model_list: GROK().model_list } } });
    if (site === 'probe') assert.equal(runProbe({ name: executor, entry, out: () => {} }), 0);
    if (site === 'voice') askVoice({ entry, executor, model, family: 'cli', mode: 'no-tools', exe: entry.exe }, 'example');
    if (site === 'caps') capsMatrix({ project, detect: x => x === entry ? exe : null });
    if (site === 'detect') adapterFor('cli').detect({ ...entry, exe });
    check({ probe: 'read-only', voice: 'no-tools' }[site]);
  });
}
test('preset switches: a project entry wins for just one name', t => {
  const { entry, executor, check } = switchedCli(t, 'grok', { [flags[0]]: '1' });
  assert.equal(runProbe({ name: executor, entry, out: () => {} }), 0);
  check();
});

// The MCP bridge survives --tools. An empty allow argument also leaves tools, so subtract the sole allowed reader.
function checkTools(args, access) {
  const none = access === 'no-tools', values = flag => args.flatMap((a, i) => a === flag ? [args[i + 1]] : []);
  assert.deepEqual(values('--tools'), [none ? 'read_file' : 'read_file,grep,list_dir']);
  assert.deepEqual(values('--disallowed-tools'), [(none ? 'read_file,' : '') + 'CallMcpTool,GetMcpTools,FetchMcpResource,ListMcpResources']);
  assert.deepEqual(values('--permission-mode'), ['dontAsk']);
  for (const flag of ['--no-subagents', '--disable-web-search']) assert.ok(args.includes(flag), flag);
}
for (const mode of ['read-only', 'no-tools']) test(`preset access: grok ${mode} on both routes`, () => {
  for (const model of ['gpt-6.3-astra', 'grok-4.7']) {
    const o = { provider: GROK(), executor: 'scout', exe: 'unused', model, effort: 'low', worktree: '/w', brief: '/b' };
    checkTools(buildCommand({ ...o, mode }).args, mode);
    assert.ok(!buildCommand(o).args.includes('--tools'));
  }
});

function endedPlan(m) {
  const notes = path.join(m.root, 'plan.md'), brief = path.join(m.root, 'brief.md');
  for (const f of [notes, brief]) fs.writeFileSync(f, 'example');
  const { id } = record(m.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', session_id: 'example',
    class: 'planning', lane: 'demo', worktree: m.home, notes, brief } });
  record(m.state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
  return id;
}
for (const via of ['ask', 'adopt']) test(`preset access: grok ${via} child`, async t => {
  const { m, project, executor, entry, check } = switchedCli(t, 'grok');
  const opts = { state: m.state, locksDir: path.join(m.root, 'locks'), executor, budget: {} };
  if (via === 'adopt') project.root = emptyRepo(path.join(m.root, 'repo'));
  const r = via === 'ask' ? askStart({ ...opts, project, run: endedPlan(m), q: 'example' })
    : readStart(m.state, { project, by: 'owner', launch: { ...opts, ...launchParts({ project, executor }), exe: entry.exe } });
  await runEnded(m.state, r.run);
  check('read-only');
});

// Hold the actual review and audit launches queued, then build the command from the spec the fill will use.
for (const site of ['critique', 'fix', 'propose', 'draft']) test(`preset access: grok ${site} queue`, () => {
  const m = machine(), file = path.join(m.root, 'project.json'), budget = path.join(m.root, 'budget.json'), model = 'gpt-6.3-astra';
  const rule = 'Never edit generated files.', source = 'CLAUDE.md', id = 'D-generated';
  const repo = emptyRepo(path.join(m.root, 'repo'));
  fs.writeFileSync(path.join(repo, source), `${rule}\n\nAlways test the change.\n`);
  if (site === 'draft') execFileSync('git', ['add', source], { cwd: repo, stdio: 'ignore', windowsHide: true });
  const row = { executor: 'scout', model, effort: 'low' }, policy = { dod: { critique: 'on' }, executors: { docs: row, review: row } };
  fs.writeFileSync(file, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: fwd(repo), policy, executors: { scout: { preset: 'grok', model, exe: fakeGrok(m.bin) } } }));
  fs.writeFileSync(budget, JSON.stringify({ max_scout: 0 }));
  let args;
  if (site === 'critique') args = ['critique', '--run', endedPlan(m), '--no-tick'];
  else if (site === 'fix') {
    const findings = ['I-1'], create = (kind, data) => record(m.state, { kind, ev: 'create', by: 'dashboard', data: { ...data, findings } }).id;
    const fixall = create('decision', { lane: 'fixall', question: 'Fix all', choice: 'send', why: 'tap' });
    const dir = create('directive', { text: 'Fix all', via: 'dashboard', fixall });
    fs.mkdirSync(path.join(m.state, 'fixer'), { recursive: true });
    fs.writeFileSync(findingsFile(m.state, dir), JSON.stringify({ rows: [{ id: findings[0], key: 'k', places: [{ file: source, line: 1 }], why: 'w', action: 'a' }] }));
    args = ['fix', 'start', dir, '--queue'];
  } else {
    const reg = registerFile(m.root);
    fs.mkdirSync(path.dirname(reg), { recursive: true });
    fs.writeFileSync(reg, JSON.stringify({ sources: { repo: [source] }, rows: [{ id, source, text: rule, class: 'mechanical' }] }));
    args = ['register', site, ...(site === 'propose' ? [id] : []), '--queue'];
  }
  const log = [], say = s => log.push(s);
  assert.equal(main([...args, '--project', file, '--state', m.state, '--budget', budget], { META_ROOT: m.root, META_ROLE: 'owner', META_NO_TICK: '1' }, say, say), 0, log.join('\n'));
  const run = /QUEUED (RUN-\d+)/.exec(log.join('\n'))?.[1];
  assert.ok(run, log.join('\n'));
  const spec = JSON.parse(fs.readFileSync(queueSpecPath(m.state, run), 'utf8'));
  checkTools(buildCommand(resolveAtFill(spec).spec).args, 'read-only');
});

// the answer of `grok models`: the recorded sample, its argv written beside it (what was asked)
const answers = `require('fs').writeFileSync(require('path').join(__dirname, 'argv.json'), JSON.stringify(process.argv.slice(2))); process.stdout.write(${JSON.stringify(SAMPLE)});`;
const HARNESS = { claude: { at: '2026-12-14T08:00:00.000Z', ok: true, cli: 'C:/c/claude.exe', how: 'claude -p stream-json initialize', error: null, models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }], aliases: {} },
  codex: { at: '2026-12-14T08:00:00.000Z', ok: true, cli: 'C:/c/codex.exe', how: 'codex debug models', error: null, models: [{ id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' }], aliases: {} },
  agy: { at: '2026-12-14T08:00:00.000Z', ok: true, cli: 'C:/c/agy.exe', how: 'agy models', error: null, models: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon' }], aliases: {} } };
const seed = m => { fs.mkdirSync(m.state, { recursive: true }); fs.writeFileSync(catalogueFile(m.state), JSON.stringify({ refreshed: '2026-12-14T08:00:00.000Z', sources: HARNESS })); };

function register(m, entries) {
  const projects = Object.entries(entries).map(([name, executors]) => {
    const config = path.join(m.root, name + '.json');
    fs.writeFileSync(config, JSON.stringify({ schema: 1, name, title: name, root: fwd(m.root), executors }));
    fs.mkdirSync(path.join(m.state, name), { recursive: true });
    return { name, config };
  });
  fs.mkdirSync(path.join(m.root, 'local'));
  fs.writeFileSync(path.join(m.root, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: fwd(m.home), node: process.execPath, projects,
    scheduler: { kind: 'cron', name: '', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' } }));
  return projects[0].config;
}

test('preset discovery: doctor asks the install_dirs CLI and prints the stored list without a project listing', async () => {
  const m = machine(), out = [], exe = fakeGrok(installDir(m), answers);
  register(m, { demo: {} });
  await doctor({ env: m.env, out: l => out.push(l) });   // no controller on this machine; only the model check matters
  const s = JSON.parse(fs.readFileSync(catalogueFile(m.state), 'utf8')).presets?.grok;
  assert.equal(s?.cli, exe);
  assert.deepEqual(s.models, readModelList(SAMPLE, GROK().model_list).models);
  assert.match(out.join('\n'), /^ok grok models: 56 offered .*default grok-4\.7$/m);
});

test('preset discovery: refresh defaults to the shipped lists and isolates a timeout from a successful preset', () => {
  const m = machine(), exe = fakeGrok(installDir(m)), asked = [];
  const run = s => { asked.push(s); return s.exe === exe ? { status: 0, stdout: SAMPLE } : { error: 'ETIMEDOUT' }; };
  const r = refreshCatalogue(m.state, { machine: { codex: { exe: fakeGrok(m.bin) } }, env: { ...m.env, PATH: '' }, run });
  assert.equal(r.sources.codex.ok, false);
  assert.equal(r.presets?.grok.ok, true);
  assert.deepEqual(asked.map(s => s.timeout_ms), [20000, 20000]);
});

test('preset discovery: a new install is due after a fresh refresh without it; success and failure both wait a day', () => {
  const m = machine(), due = now => refreshDue(m.state, now, { env: m.env });
  const refresh = run => refreshCatalogue(m.state, { machine: {}, env: m.env, now: T0, run });
  refresh();
  assert.equal(due(T0), false);
  fakeGrok(installDir(m), answers);
  assert.equal(due(T0), true);
  assert.equal(fs.existsSync(path.join(installDir(m), 'argv.json')), false, 'checking due never starts the CLI');
  for (const result of [{ status: 1 }, { status: 0, stdout: SAMPLE }]) {
    const s = refresh(() => result).presets.grok;
    assert.equal(s.ok, result.status === 0);
    assert.equal(due(T0 + 1), false);
    assert.equal(due(T0 + 24 * 3600e3), true);
  }
});

test('preset discovery: tick sees a missing row through the process env but respects its 30 minute start mark', () => {
  const m = machine(), state = path.join(m.state, 'demo'), env = process.env;
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(catalogueFile(m.state), JSON.stringify({ refreshed: new Date(T0).toISOString(), sources: HARNESS, presets: { other: { ok: true } } }));
  fakeGrok(installDir(m));
  const tick = now => tickModels(m, state, { now, spawnFn: () => ({ pid: 7 }) });
  try {
    process.env = m.env;
    assert.equal(tick(T0), 'models refresh: started pid 7');
    assert.equal(tick(T0 + 29 * 60e3), null);
    assert.equal(tick(T0 + 30 * 60e3), 'models refresh: started pid 7');
  } finally { process.env = env; }
});

test('preset discovery: caps names an unlisted install only until another registered project lists it', () => {
  const m = machine(), selected = register(m, { demo: {}, second: {} });
  fakeGrok(installDir(m), 'console.log("1.0.0");');
  const caps = (...args) => {
    const out = [];
    assert.equal(main(['executors', '--caps', '--project', selected, ...args], m.env, l => out.push(l), assert.fail), 0);
    return out.join('\n');
  };
  const note = /^note grok is installed but no project lists it: .*executors\.<name>.*"preset": "grok"/m;
  assert.match(caps(), note);
  fs.writeFileSync(path.join(m.root, 'second.json'), JSON.stringify({ schema: 1, name: 'second', title: 'Second', root: fwd(m.root), executors: { scout: { preset: 'grok', model: 'local' } } }));
  assert.doesNotMatch(caps(), note);
  const rows = JSON.parse(caps('--json'));
  assert.equal(rows.find(r => r.name === 'grok').listed, true);
  assert.ok(!rows.some(r => r.name === 'scout'), 'only the selected project contributes executor rows');
});

test('preset discovery: launch and delegate name the same locations checked for a missing program', () => {
  const m = machine(), env = m.env;
  for (const [p, where] of [[GROK(), 'PATH, {home}/.grok/bin'], [{ ...GROK(), exe: fwd(path.join(m.bin, 'absent')) }, 'explicit path'], [{ ...GROK(), install_dirs: [] }, 'PATH']]) {
    const message = `executor scout: preset grok: exe ${p.exe} is not detected (checked ${where}) - install it or set executors.scout.exe`;
    assert.throws(() => launchExe('scout', p, {}, env), { message });
    assert.throws(() => startRanked({ candidates: ['scout'], providers: { scout: p }, env }, assert.fail), { message });
  }
});

// The project calls its executor scout, not the name of its preset. Only the state home's file supplies the second model.
function presetLaunch() {
  const m = machine(), file = path.join(m.root, 'project.json'), exe = fakeGrok(m.bin);
  const executors = { scout: { preset: 'grok', model: 'local', effort: 'low', exe }, other: { preset: 'amp', model: 'own' } };
  const row = { executor: 'scout', model: 'kimi-k3', effort: 'high' };
  fs.writeFileSync(file, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: fwd(m.root), executors, policy: { executors: { review: row } } }));
  const project = loadProject(file, { meta: m.root }), { state } = project, spec = { project, executor: 'scout', lane: 'work', state };
  fs.mkdirSync(state, { recursive: true });
  const store = (source = {}) => fs.writeFileSync(catalogueFile(m.state), JSON.stringify({ sources: HARNESS, presets: {
    grok: { at: new Date(T0).toISOString(), ok: true, models: [{ id: 'kimi-k3' }, { id: 'claude-opus-5-5' }], ...source },
    amp: { at: new Date(T0).toISOString(), ok: true, models: [{ id: 'foreign' }] },
  } }));
  const parts = (cells = {}, flags = {}, executor = 'scout') => {
    project.policy.executors.review = { ...row, ...cells };
    return launchParts({ project, executor, lane: 'work', explicit: { class: 'review', ...flags } });
  };
  const known = (executor = 'scout') => knownModels(executor, { project, cat: catalogueOf(state) });
  const refuse = (model, caller = 'owner') => launchArgsRefusal({ ...spec, model, caller });
  return { m, file, project, spec, store, parts, known, refuse };
}

test('preset launch: a stored id reaches the command at dispatch and the current list is read again at fill', () => {
  const { m, file, spec, store, parts } = presetLaunch();
  store();
  const p = parts(), cmd = adapterFor('cli').command({ ...p, exe: p.provider.exe, worktree: m.root, brief: 'brief.md' });
  assert.deepEqual(cmd.args.slice(-4), ['--reasoning-effort', 'high', '-m', 'kimi-k3']);
  const queued = { ...spec, provider: p.provider, refill: { project_file: file, meta: m.root, explicit: { class: 'review' } } };
  assert.equal(resolveAtFill(queued).spec.model, 'kimi-k3');
  store({ models: [{ id: 'different' }] });
  assert.equal(resolveAtFill(queued).spec.model, 'local');
});

test('preset launch: blank and own model take the effort even before refresh', () => {
  const { parts } = presetLaunch(), blank = parts({ model: '' }), own = parts({ model: 'local' });
  assert.deepEqual([blank.model, blank.effort, blank.fromRow], ['local', 'high', { class: 'review', parts: ['effort'] }]);
  assert.deepEqual([own.model, own.effort, own.fromRow], ['local', 'high', { class: 'review', parts: ['model', 'effort'] }]);
});

test('preset launch: each flag beats its cell, then the entry and default supply blank cells', () => {
  const { project, store, parts } = presetLaunch();
  store();
  const model = parts({}, { model: 'local' }), effort = parts({}, { effort: 'custom' });
  assert.deepEqual([model.model, model.effort, model.fromRow.parts], ['local', 'high', ['effort']]);
  assert.deepEqual([effort.model, effort.effort, effort.fromRow.parts], ['kimi-k3', 'custom', ['model']]);
  assert.equal(parts({ effort: '' }).effort, 'low');
  delete project.executors.scout.effort;
  assert.equal(parts({ effort: '' }).effort, 'medium');
});

test('preset launch: only the named executor takes a shared id, never another row, auto or an outside id', () => {
  const { store, parts } = presetLaunch();
  store();
  const pick = cells => { const p = parts(cells); return [p.model, p.effort]; };
  const own = ['local', 'low'];
  assert.deepEqual([{ executor: 'other' }, { executor: 'auto' }, { model: 'foreign' }, { model: 'gpt-6.1-sol' }, { model: 'claude-opus-5-5' }].map(pick),
    [own, own, own, own, ['claude-opus-5-5', 'high']]);
});

test('preset launch: a listed CLI takes its row, a hand-written CLI and fake do not, built-in family routing stays', () => {
  const { project, store, parts } = presetLaunch();
  store();
  project.executors.plain = { type: 'cli', model: 'kimi-k3' };
  const fromRow = executor => parts({ executor }, {}, executor).fromRow?.parts;
  assert.deepEqual([fromRow('plain'), fromRow('fake'), fromRow('scout')], [undefined, undefined, ['model', 'effort']]);
  assert.equal(parts({ executor: 'auto', model: 'opus' }, {}, 'claude').model, 'opus');
});

test('preset launch: known and launch models are its own list plus the entry once, efforts stay free', () => {
  const { store, spec, known, refuse } = presetLaunch();
  store();
  const ids = ['kimi-k3', 'claude-opus-5-5', 'local'];
  assert.deepEqual(known(), ids);
  assert.deepEqual(launchModels('scout', { project: spec.project, cat: catalogueOf(spec.state) }), ids);
  assert.equal(knownEfforts('scout'), null);
  for (const id of ids) assert.equal(refuse(id, 'checkin'), null);
  store({ models: [{ id: 'local' }] });
  assert.deepEqual(known(), ['local']);
});

test('preset launch: a typo gets the unknown-model exit 2 and names the dated preset list', async () => {
  const { m, file, spec, store } = presetLaunch(), err = [];
  store();
  // where loads the project with the process's META_ROOT. Point the check at this fixture's state; no worktree or brief can start.
  const code = await main(['run', '--project', file, '--state', spec.state, '--executor', 'scout', '--lane', 'work', '--model', 'typo'], m.env, () => {}, s => err.push(s));
  assert.equal(code, 2, err.join('\n'));
  assert.match(err.join('\n'), /--model typo: not a model of executor scout \(known: kimi-k3, claude-opus-5-5, local; .*or leave --model out for the policy's/);
  assert.match(err.join('\n'), /grok models, live list of 2026-12-15 10:00Z/);
});

test('preset launch: unchecked until an id is stored, and never checked without model_list', () => {
  const { store, known, refuse, parts } = presetLaunch();
  assert.equal(known(), null);
  assert.equal(parts().fromRow, undefined);
  store({ ok: false, at: null, models: [], error: 'not detected' });
  assert.equal(known(), null);
  assert.equal(refuse('free'), null);
  store();
  assert.equal(known('other'), null);
  assert.match(refuse('foreign'), /not a model of executor scout/);
});

test('preset launch: stale and retained lists still check exact ids, including the entry model', () => {
  const { project, store, refuse } = presetLaunch();
  project.executors.scout.model = 'local[custom]';
  for (const ok of [true, false]) {
    store({ at: '2001-01-01T00:00:00Z', ok });
    assert.equal(refuse('local[custom]'), null);
    assert.equal(refuse('kimi-k3'), null);
    assert.match(refuse('kimi-k3[typo]', 'checkin'), /not a model of executor scout/);
    assert.match(refuse('typo'), /grok models, live list of 2001-01-01 00:00Z/);
  }
});

test('(a) presetExe: a PATH hit wins over the preset\'s install folder', () => {
  const m = machine(), onPath = fakeGrok(m.bin), inHome = fakeGrok(installDir(m));
  assert.equal(presetExe(GROK(), { ...m.env, PATH: '' }), inHome, 'the install folder copy is detectable on its own');
  assert.equal(presetExe(GROK(), m.env), onPath);
});

test('(b) presetExe: no PATH hit, the program in the preset\'s install folder under the home: detected, that path', () => {
  const m = machine(), inHome = fakeGrok(installDir(m));
  assert.equal(presetExe(GROK(), m.env), inHome);
  assert.deepEqual(presetFor('grok').install_dirs, ['{home}/.grok/bin']);
});

test('(c) presetExe: neither on PATH nor in the install folder: null; no home in the env: the install folder is not looked in', () => {
  const m = machine();
  assert.equal(presetExe(GROK(), m.env), null);
  fakeGrok(installDir(m));
  assert.equal(presetExe(GROK(), { PATH: m.bin, PATHEXT: '.CMD;.EXE' }), null);
});

test('(d) presetExe: a hand-written entry (no preset) keeps its exe as written, install_dirs or not', () => {
  const m = machine();
  fakeGrok(installDir(m));
  assert.equal(presetExe({ type: 'cli', exe: 'C:/x/grok.exe' }, m.env), 'C:/x/grok.exe');
  assert.equal(presetExe({ type: 'cli', exe: 'grok', install_dirs: ['{home}/.grok/bin'] }, m.env), 'grok');
});

test('a bad install_dirs override cannot break PATH lookup or supply a folder', () => {
  const m = machine(), exe = fakeGrok(m.bin);
  for (const install_dirs of [null, m.bin, {}, [null]]) {
    const entry = { ...GROK(), install_dirs };
    assert.ok(presetProblems('grok', entry).some(e => e.includes('install_dirs')));
    assert.equal(presetExe(entry, m.env), exe);
    assert.equal(presetExe(entry, { PATH: '' }), null);
  }
});

test('install folders stay whole even when the home contains the PATH separator', () => {
  for (const platform of ['linux', 'win32']) {
    const win = platform === 'win32', home = win ? 'C:/a;b' : '/a:b', exe = `${home}/bin/tool${win ? '.cmd' : ''}`;
    const env = { [win ? 'USERPROFILE' : 'HOME']: home, PATHEXT: '.CMD' }, fs = { isFile: p => fwd(p) === exe };
    assert.equal(findExe('tool', ['{home}/bin'], { platform, env, fs }), exe);
    assert.equal(findExe('tool', ['{home}/other', home + '/bin'], { platform, env: {}, fs }), exe);
  }
});

test('an absolute preset exe names the same file for detection and refresh, never a directory or PATH substitute', () => {
  const m = machine(), exe = fakeGrok(installDir(m)), p = { ...GROK(), exe };
  fakeGrok(m.bin);
  assert.equal(presetExe(p, m.env), exe);
  const r = refreshCatalogue(m.state, { machine: {}, env: m.env, presets: { grok: p }, run: () => ({ status: 0, stdout: SAMPLE }) });
  assert.deepEqual([r.presets.grok.cli, presetExe({ ...p, exe: m.bin }, m.env)], [exe, null]);
  assert.equal(presetExe({ ...p, exe: path.join(m.home, 'missing') }, m.env), null);
});

test('model_list validation counts captures without changing the pattern it checks', () => {
  const p = GROK(), problems = line => presetProblems('grok', { ...p, model_list: { ...p.model_list, line } });
  assert.deepEqual(problems('^(?:id: )(?<id>.+)$'), []);
  for (const line of ['(?:id)', '\\(id\\)', '(id)|^$|\\']) assert.ok(problems(line).some(e => e.includes('model_list.line')), line);
});

test('a preset model list cannot overwrite a harness source of the same name', () => {
  assert.ok(presetProblems('codex', GROK()).some(e => e.includes('harness')));
});

test('(e) the model-list reader on a recorded `grok models`: every id, the default, nothing from the header lines', () => {
  const got = readModelList(SAMPLE, presetFor('grok').model_list), ids = got.models.map(x => x.id);
  assert.equal(ids.length, 56);
  assert.deepEqual([ids[0], ids[1], ids.at(-1)], ['auto-smart', 'grok-4.7', 'muse-ember-1.1']);
  assert.equal(got.default, 'grok-4.7');
  assert.ok(ids.every(id => /^[a-z0-9][a-z0-9.-]*$/.test(id)), ids.join(' '));
  assert.ok(!ids.some(id => /logged|example|default|model/i.test(id)), 'no id from "You are logged in ..." or "Default model: ..."');
  assert.equal(readModelList('You are logged in with example.com.\nDefault model: grok-4.7\n', presetFor('grok').model_list), null, 'no id line: nothing readable');
});

test('a matching line without an id is not a model', () => {
  const list = { line: '^header$|^id:(.*)$', default: '^id:' };
  assert.deepEqual(readModelList('header\nid:\nid:one', list), { models: [{ id: 'one' }], default: 'one' });
});

test('a cached row without an id cannot break label lookup or appear in routing', () => {
  const cat = mergeCatalogue(BUILT_IN, { presets: { tool: { models: [{}, { id: 'one' }] } } });
  assert.equal(labelOf(cat, 'missing'), 'missing · not in the model list');
  assert.ok(routingModels(cat).every(id => typeof id === 'string'));
});

test('a failed read preserves the last good ids, default and time even if stdout looks usable', () => {
  const m = machine(), p = GROK();
  fakeGrok(m.bin);
  const ask = (run, line = p.model_list.line) => refreshCatalogue(m.state, { machine: {}, env: m.env, now: T0 + 1, run,
    presets: { grok: { ...p, model_list: { ...p.model_list, line } } } }).presets.grok;
  const good = refreshCatalogue(m.state, { machine: {}, env: m.env, now: T0, run: () => ({ status: 0, stdout: SAMPLE }), presets: { grok: p } }).presets.grok;
  const failed = [ask(() => { throw new Error('spawn failed'); }), ask(() => ({ status: null, error: 'ETIMEDOUT' })),
    ask(() => ({ status: 0, stdout: 'header' }), '^header$|^id:(.+)$'), ask(() => ({ status: 0, error: 'ENOBUFS', stdout: '  - partial' }))];
  assert.deepEqual(failed.map(s => s.ok), [false, false, false, false]);
  for (const s of failed) assert.deepEqual([s.at, s.models, s.default], [good.at, good.models, good.default]);
});

test('a preset-only Claude version keeps its calibrated family for the usage meter', () => {
  const cat = mergeCatalogue(BUILT_IN, { presets: { grok: readModelList(SAMPLE, GROK().model_list) } });
  assert.equal(modelInfo(cat, 'claude-haiku-4-5').harness, 'grok');
  assert.equal(familyOf('claude-haiku-4-5', cat), 'haiku');
  assert.equal(familyOf('grok-4.7', cat), null);
});

test('Settings: a preset has no built-in list to fall back on after its first failure', () => {
  const cat = mergeCatalogue(BUILT_IN, { presets: { grok: { ok: false, error: 'not detected', models: [] } } });
  const l = listOf(cat, 'grok');
  assert.equal(l.kind, 'failed');
  assert.equal(listWords(cat, l), 'grok models: no list yet (refresh failed: not detected)');
});

test('(f) refresh with a fake preset CLI: its source is written with ids and default; the claude, codex and agy sources are untouched', () => {
  const m = machine(), exe = fakeGrok(m.bin, answers);
  seed(m);
  const r = refreshCatalogue(m.state, { machine: {}, env: m.env, presets: { grok: presetFor('grok') }, now: T0 });
  const file = JSON.parse(fs.readFileSync(catalogueFile(m.state), 'utf8'));
  assert.deepEqual(file.sources, HARNESS, 'the harness sources as they were');
  const s = file.presets.grok;
  assert.deepEqual([s.ok, s.at, s.cli, s.how, s.error, s.default, s.models.length], [true, '2026-12-15T10:00:00.000Z', exe, 'grok models', null, 'grok-4.7', 56]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(m.bin, 'argv.json'), 'utf8')), ['models'], 'asked with the list args only: no prompt');
  assert.deepEqual(r, file);
  assert.ok(sourceLines(r).includes('grok models: 56 offered (list of 2026-12-15 10:00Z), default grok-4.7'), sourceLines(r).join('\n'));
  const cat = loadCatalogue(m.state);
  assert.equal(modelInfo(cat, 'grok-4.7').harness, 'grok');
  assert.equal(modelInfo(cat, 'claude-opus-5-5').harness, 'claude', 'an id two lists share stays its harness\'s');
  assert.equal(labelOf(cat, 'grok-4.7'), 'grok-4.7 (default) · pinned');
  assert.equal(labelOf(cat, 'grok-9'), 'grok-9 · not in the model list', 'an id the list lacks: as an unlisted Claude id');
  const opts = routingModels(cat);
  assert.ok(opts.includes('grok-4.7') && opts.includes('kimi-k3'), 'a routing row offers the preset\'s ids');
  assert.equal(opts.length, new Set(opts).size, 'each id once');
});

test('(g) the fake CLI exits 1: an error row for that source, its last list kept, the others untouched; norn models refresh still exits 0', () => {
  const m = machine();
  seed(m);
  fakeGrok(m.bin, answers);
  refreshCatalogue(m.state, { machine: {}, env: m.env, presets: { grok: presetFor('grok') }, now: T0 });
  fakeGrok(m.bin, 'process.stderr.write("not logged in\\n"); process.exit(1);');
  const state = path.join(m.state, 'kestrel'); fs.mkdirSync(state);
  const o = [], e = [], code = main(['models', 'refresh', '--state', state], m.env, s => o.push(s), s => e.push(s));
  assert.equal(code, 0, e.join('\n'));
  const file = JSON.parse(fs.readFileSync(catalogueFile(m.state), 'utf8')), s = file.presets.grok;
  assert.deepEqual(file.sources, HARNESS);
  assert.deepEqual([s.ok, s.error, s.at, s.models.length, s.default], [false, 'exit 1: not logged in', '2026-12-15T10:00:00.000Z', 56, 'grok-4.7']);
  assert.match(o.join('\n'), /^grok models: refresh failed: exit 1: not logged in \(list of 2026-12-15 10:00Z kept, 56 offered\)$/m);
  // not detected: an error row too
  fs.rmSync(path.join(m.bin, W ? 'grok.cmd' : 'grok'));
  const r = refreshCatalogue(m.state, { machine: {}, env: m.env, presets: { grok: presetFor('grok') }, now: T0 + 1 });
  assert.match(r.presets.grok.error, /^grok not detected \(PATH, \{home\}\/\.grok\/bin\)$/);
  assert.ok(sourceLines(r).includes('grok models: refresh failed: grok not detected (PATH, {home}/.grok/bin) (list of 2026-12-15 10:00Z kept, 56 offered)'), sourceLines(r).join('\n'));
  assert.deepEqual(sourceLines({ presets: { grok: { ok: false, at: null, error: 'x', models: [] } } }), ['grok models: refresh failed: x (no list yet)']);
  assert.deepEqual(r.sources, HARNESS);
});

test('(h) norn models prints the preset\'s block in the form of the others, the default named', () => {
  const m = machine();
  seed(m);
  fakeGrok(m.bin, answers);
  refreshCatalogue(m.state, { machine: {}, env: m.env, presets: { grok: presetFor('grok') }, now: T0 });
  const state = path.join(m.state, 'kestrel'); fs.mkdirSync(state);
  const o = [], code = main(['models', '--state', state], m.env, s => o.push(s), () => {});
  assert.equal(code, 0);
  const out = o.join('\n');
  assert.match(out, /^grok: live list of 2026-12-15 10:00Z \(grok models\)$/m);
  assert.match(out, /^ {2}grok-4\.7 +grok-4\.7 \(default\) +offered yes$/m);
  assert.match(out, /^ {2}auto-smart +auto-smart +offered yes$/m);
  assert.match(out, /^claude: live list of 2026-12-14 08:00Z/m, 'the harness blocks stay');
});

test('the Settings API lists the preset\'s model list and a routing row offers its ids', async () => {
  const { fixture } = await import('./helpers/dash-fixture.mjs');
  const f = await fixture();
  try {
    const m = machine(), stateHome = path.dirname(path.resolve(f.pa.state));
    fakeGrok(m.bin);
    refreshCatalogue(stateHome, { machine: {}, env: m.env, presets: { grok: presetFor('grok') }, now: T0, run: () => ({ status: 0, stdout: SAMPLE, stderr: '', error: null }) });
    const d = (await f.get('/api/settings?project=kestrel')).data, row = d.settings.find(s => /^policy\.executors\.[a-z_]+\.model$/.test(s.key));
    assert.ok(row.options.includes('grok-4.7'), row.key);
    assert.ok(d.model_lists.some(l => l.harness === 'grok' && /^grok models: live list of /.test(l.text)), JSON.stringify(d.model_lists));
  } finally { await f.done(); }
});
