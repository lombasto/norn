// GAP-4: the check-in types its `norn run` lines, and once invented `--agent worker`. Every value a caller can make up is checked against
// what exists before the run starts or queues (launchargs.mjs), the refusal (exit 2) names the valid choices, and the check-in prompt
// shows them on its launch line. The CLI on temp state with the fake executor.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { fillers } from './helpers/fillers.mjs';
import { waitFor } from './helpers/wait.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { launchParts, profileOf, resolveAtFill, needsOf, syncedPlugins, launchSig } from '../engine/lib/launchpolicy.mjs';
import claude from '../engine/lib/harness/claude.mjs';
import { queueRun, queueSpecPath } from '../engine/lib/runs.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { knownExecutors, knownModels, launchArgsRefusal, modelOfferNote } from '../engine/lib/launchargs.mjs';
import { renderCheckin } from '../engine/lib/tick.mjs';
import { BUILT_IN } from '../engine/lib/models.mjs';
import { META_BIN } from '../engine/lib/rustbin.mjs';
import { fwd } from '../engine/lib/config.mjs';
import { chatReadSettings, chatTools } from '../engine/lib/chatact.mjs';

// CI 47668235636 (ENOTEMPTY in cleanTmp, Windows): a queued `norn run` returns at once and leaves a detached `norn fill` (cmd/shared.mjs
// fillOutside) that writes META-QUEUE.md, mq/fill.json and views/ into the sandbox ~0.6 s later. Every CLI result passes through
// `kept`, which keeps its filler as a process (helpers/fillers.mjs: pid + start time, so a pid reused in the file's 28 s is not read alive); the cleanup waits for every filler to be gone, so nothing writes into the folder it removes.
const fills = fillers();
const kept = r => { fills.keep(r.stdout); return r; };
after(async () => { await waitFor(() => !fills.left().length, { what: 'the requested fills done' }); cleanTmp(); });
const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');

function sandbox(policy) {
  const t = mkTmp('meta-launch-args-');
  const d = { t, state: path.join(t, 'state', 'p'), wt: path.join(t, 'wt'), brief: path.join(t, 'brief.md'), project: path.join(t, 'project.json') };
  fs.mkdirSync(d.state, { recursive: true }); fs.mkdirSync(d.wt); fs.mkdirSync(path.join(t, 'local'));
  fs.writeFileSync(d.brief, 'mode: done\n');
  fs.writeFileSync(d.project, JSON.stringify({ schema: 1, name: 'p', title: 'P', root: t.replace(/\\/g, '/'), executors: {}, ...(policy ? { policy } : {}) }));
  record(d.state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'work' } }, { views: false });
  d.gate = record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', lane: 'gate', worktree: d.wt } }, { views: false }).id;
  // every launch waits on the open gate run: one that passes the checks only QUEUES (nothing is spawned)
  d.cli = (args, { executor = 'fake', brief = d.brief, worktree = d.wt } = {}) => {
    const r = kept(spawnSync(process.execPath, [NORN, 'run', '--executor', executor, '--project', d.project, '--state', d.state, '--brief', brief, '--worktree', worktree,
      '--no-tick', '--after', `run:${d.gate}:done`, ...args],
      { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROOT: t, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' } }));
    return { code: r.status, out: (r.stdout + r.stderr).trim() };
  };
  return d;
}

test('norn run refuses an invented executor / model / effort / stage / lane / number / brief, naming the valid choices (exit 2)', () => {
  const d = sandbox(), lane = ['--lane', 'work'];
  const refused = (r, re) => { assert.equal(r.code, 2, r.out); assert.match(r.out, re); assert.doesNotMatch(r.out, /QUEUED|STARTED/); };
  refused(d.cli(lane, { executor: 'worker' }), /unknown executor "worker" \(known here: claude, fake, codex-sol, codex-astra, agy\)/);
  const claudeIds = BUILT_IN.models.filter(m => m.harness === 'claude').map(m => m.id);
  refused(d.cli([...lane, '--model', 'gpt-6'], { executor: 'claude' }), new RegExp(`--model gpt-6: not a model of executor claude \\(known: ${claudeIds.join(', ')}, default, opus, fable, sonnet, haiku; or leave --model out`));
  refused(d.cli([...lane, '--model', 'claude-opus-5-5'], { executor: 'codex-sol' }), /--model claude-opus-5-5: not a model of executor codex-sol \(known: gpt-6\.1-sol, gpt-6-sol, gpt-5\.6-sol;/);
  // caps count by executor (max_sol / max_astra): a codex executor refuses another line's model
  refused(d.cli([...lane, '--model', 'gpt-6-astra'], { executor: 'codex-sol' }), /--model gpt-6-astra: not a model of executor codex-sol/);
  refused(d.cli([...lane, '--model', 'gpt-6.1-sol'], { executor: 'codex-astra' }), /--model gpt-6\.1-sol: not a model of executor codex-astra \(known: gpt-6-astra;/);
  assert.ok(knownModels('codex-sol').includes('gpt-6-sol'), 'an older Sol id of its own line is taken');
  refused(d.cli([...lane, '--model', 'claude-opus-5-5[1m]', '--effort', 'extreme'], { executor: 'claude' }), /--effort extreme: not an effort of executor claude \(known: low, medium, high, xhigh;/);
  refused(d.cli([...lane, '--stage', 'stage two']), /--stage "stage two": a stage name is letters, digits/);
  refused(d.cli(['--lane', 'my lane']), /--lane "my lane": not a lane name \(lanes here: work; a new lane name is/);
  refused(d.cli([...lane, '--round', 'two']), /--round two: a whole number/);
  refused(d.cli([...lane, '--budget-min', '-5']), /--budget-min -5: a whole number/);
  refused(d.cli(lane, { brief: path.join(d.t, 'task-work-S1-brief.md') }), /--brief .*task-work-S1-brief\.md: no such file \(write the brief first\)/);
  refused(d.cli([...lane, '--after', 'soon']), /error: /);   // --after parses (after.mjs) or is a usage error
  // a value that exists passes: a known model with its context suffix, a new lane name, the fake executor's free model
  const ok = d.cli(['--lane', 'new-lane', '--stage', 'S1', '--round', '2', '--model', 'claude-opus-5-5[1m]', '--effort', 'high'], { executor: 'fake' });
  assert.equal(ok.code, 0, ok.out); assert.match(ok.out, /QUEUED/);
});

test('a check-in\'s --worktree / --notes must lie inside the project\'s folders; the owner may point anywhere', () => {
  const d = sandbox(), out = mkTmp('meta-launch-args-out-'), as = ['--as', 'checkin', '--lane', 'work'];
  let r = d.cli(as, { worktree: out });
  assert.equal(r.code, 2, r.out); assert.match(r.out, /--worktree .*: outside the project's folders \(.*\); leave it out for the lane's own worktree/);
  r = d.cli([...as, '--notes', path.join(out, 'NOTES.md')]);
  assert.equal(r.code, 2, r.out); assert.match(r.out, /--notes .*NOTES\.md: outside the project's folders/);
  r = d.cli([...as, '--notes', path.join(d.t, 'notes', 'NOTES.md')]);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /QUEUED/);
  r = d.cli(['--lane', 'other'], { worktree: out });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /QUEUED/);
});

// DEC-a-683: a relative --worktree is the caller's folder, as --brief / --notes; the supervisor runs elsewhere and spawned in a cwd
// that did not exist there (`spawn <exe> ENOENT`)
test('a relative --worktree is resolved against the caller: the run starts and queues with the absolute folder and ends as its executor', () => {
  const d = sandbox(), env = { ...process.env, META_ROOT: d.t, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' };
  const cli = args => kept(spawnSync(process.execPath, [NORN, 'run', '--executor', 'fake', '--project', d.project, '--state', d.state, '--brief', d.brief, '--worktree', 'wt', '--no-tick', ...args],
    { cwd: d.t, encoding: 'utf8', windowsHide: true, env }));
  const recOf = lane => Object.values(loadState(d.state).items).find(i => i.kind === 'run' && i.data.lane === lane);
  const q = cli(['--lane', 'later', '--after', `run:${d.gate}:done`]);
  assert.equal(q.status, 0, q.stdout + q.stderr); assert.match(q.stdout, /QUEUED/);
  assert.equal(recOf('later').data.worktree, d.wt, 'the queue record keeps the absolute worktree (its fill runs from the tick\'s folder)');
  const r = cli(['--lane', 'work', '--wait']), out = r.stdout + r.stderr;
  assert.match(out, /STARTED/); assert.doesNotMatch(out, /ENOENT/);
  const it = recOf('work');
  assert.equal(it.data.worktree, d.wt); assert.ok(path.isAbsolute(it.data.worktree));
  assert.equal(it.end?.outcome, 'done', JSON.stringify(it.end)); assert.equal(it.end.error, undefined); assert.equal(r.status, 0, out);
});

test('the value lists: typed executors join, disabled ones leave; a Claude model the budget names is known; fake / typed models are free', () => {
  const p = { executors: { glm: { type: 'claude-compatible', base_url: 'https://x', api_key_env: 'K', model: 'glm-5' }, old: { type: 'cli', exe: 'x', model: 'm', enabled: false }, 'codex-astra': { enabled: false } } };
  assert.deepEqual(knownExecutors(p), ['claude', 'fake', 'codex-sol', 'agy', 'glm']);
  assert.deepEqual(knownExecutors(p, { fake: false }), ['claude', 'codex-sol', 'agy', 'glm']);
  assert.ok(knownModels('claude', { budget: { claude_model: 'claude-opus-4-7' } }).includes('claude-opus-4-7'));
  assert.equal(knownModels('fake'), null); assert.equal(knownModels('glm', { project: p }), null);
  const base = { lane: 'work', state: mkTmp('meta-launch-args-st-'), budget: {}, project: p };
  assert.equal(launchArgsRefusal({ ...base, executor: 'glm', model: 'anything', effort: 'any' }), null);
  assert.equal(launchArgsRefusal({ ...base, executor: 'codex-astra' }), null, 'a disabled executor: norn run names it disabled, not unknown');
  assert.equal(launchArgsRefusal({ ...base, executor: 'claude', model: '', effort: '' }), null, 'blank = the policy\'s');
});

test('the check-in prompt names the valid executors, models and efforts on its launch line', () => {
  const state = mkTmp('meta-launch-args-ck-');
  const prev = process.env.CLAUDE_CONFIG_DIR; process.env.CLAUDE_CONFIG_DIR = mkTmp('meta-launch-args-empty-');
  try {
    const txt = fs.readFileSync(renderCheckin({ name: 'p', root: state, state, executors: { glm: { type: 'claude-compatible', base_url: 'https://x', api_key_env: 'K', model: 'glm-5' } } }, { budget: {} }), 'utf8');
    assert.match(txt, /--executor <x> \[--agent <a>\] --model <m>/);
    assert.match(txt, /<x> = claude \| codex-sol \| codex-astra \| agy \| glm;/);
    assert.match(txt, /<m> per executor = claude: claude-fable-5-2, [^;]*; codex-sol: gpt-6\.1-sol, gpt-6-sol, gpt-5\.6-sol; codex-astra: gpt-6-astra; agy: gemini-4-neon, [^;]*; glm: the model of its entry \(leave --model out\);/);
    assert.match(txt, /<e> = low \| medium \| high \| xhigh;/);
    assert.doesNotMatch(txt, /\{\{\w+\}\}/);
  } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev; }
});

// overhead-audit S1 (owner Q-45): norn launches lean for worker / merge / check-in / chat (project policy, as Settings writes it); a
// project without policy.launch (solve-shack) stays full. Every run's record names the profile it launched with, full included.
const LEAN = { launch: { roles: { worker: 'lean', merge: 'lean', checkin: 'lean', chat: 'lean' } } };
const LEAN_FLAGS = ['--strict-mcp-config', '--setting-sources', '--exclude-dynamic-system-prompt-sections'];
const argsOf = profile => claude.command({ exe: 'claude', promptText: 'x', model: 'claude-opus-5-5', effort: 'medium', session_id: 's', worktree: 'w', profile }).args;

test('under a lean project policy a worker, merge or check-in launch carries the lean flags; a project without one launches full', () => {
  const lean = { policy: LEAN }, full = { policy: {} };
  for (const [lane, role] of [['work', 'worker'], ['merge-work', 'merge']]) {
    const p = launchParts({ project: lean, executor: 'claude', lane }).profile;
    assert.equal(p.name, 'lean', role);
    const a = argsOf(p);
    for (const fl of LEAN_FLAGS) assert.ok(a.includes(fl), `${role}: ${fl}`);
    assert.equal(a[a.indexOf('--setting-sources') + 1], 'project,local');
    assert.deepEqual(a[a.indexOf('--disallowedTools') + 1].split(','), ['Artifact', 'Workflow', 'ScheduleWakeup', 'ReportFindings']);
    assert.ok(!a.includes('--bare'));
    const fp = launchParts({ project: full, executor: 'claude', lane }).profile;
    assert.equal(fp.name, 'full'); assert.deepEqual(argsOf(fp), argsOf(undefined), 'full = the launch without a profile, byte-same');
  }
  for (const role of ['checkin', 'chat']) { assert.equal(profileOf(LEAN, role).name, 'lean'); assert.equal(profileOf({}, role).name, 'full'); }
  const ck = argsOf(profileOf(LEAN, 'checkin'));
  for (const fl of LEAN_FLAGS) assert.ok(ck.includes(fl), `checkin: ${fl}`);
});

test('every run record names its launch profile: lean under the lean policy, full without one (worker, merge, check-in)', () => {
  const recOf = (d, lane, kind) => Object.values(loadState(d.state).items).find(i => i.kind === 'run' && i.data.lane === lane && (!kind || i.data.kind === kind))?.data;
  for (const [policy, want] of [[LEAN, 'lean'], [undefined, 'full']]) {
    const d = sandbox(policy);
    for (const [args, lane, kind] of [[['--lane', 'work'], 'work'], [['--lane', 'merge-work'], 'merge-work']]) {
      const r = d.cli(args);
      assert.equal(r.code, 0, r.out); assert.match(r.out, /QUEUED/);
      assert.equal(recOf(d, lane, kind)?.launch_profile, want, `${lane}: ${want}`);
    }
    // a check-in starts from the tick (tick.mjs: profile = profileOf(policy, 'checkin')); its queue record goes through the same fields
    queueRun({ state: d.state, locksDir: path.join(d.t, 'locks'), lock: false, executor: 'fake', kind: 'checkin', lane: 'checkin', worktree: d.wt, brief: d.brief, promptText: 'x', budget: {}, budget_file: path.join(d.t, 'local', 'budget.json'),
      profile: profileOf(policy, 'checkin'), after: parseAfter(`run:${d.gate}:done`) });
    assert.equal(recOf(d, 'checkin', 'checkin')?.launch_profile, want, `checkin: ${want}`);
  }
});

// settings-models S2: a blank model resolves in models.mjs defaultModel - the launch and the Settings rows read the same function
test('launchParts takes its model default from defaultModel; the effort defaults stay', async () => {
  const { defaultModel } = await import('../engine/lib/models.mjs');
  const project = { executors: { grok: { type: 'cli', model: 'grok-4.7', exe: 'grok' } } }, budget = { claude_model: 'claude-sonnet-5-5', codex_sol_effort: 'high' };
  for (const executor of ['claude', 'codex-sol', 'codex-astra', 'fake', 'grok']) {
    const p = launchParts({ project, budget, executor, lane: 'x' });
    assert.equal(p.model, defaultModel(executor, { project, budget }).model, executor);
  }
  assert.equal(launchParts({ project, budget, executor: 'claude', lane: 'x' }).model, 'claude-sonnet-5-5');
  assert.equal(launchParts({ project, budget, executor: 'codex-sol', lane: 'x' }).effort, 'high');
  assert.equal(launchParts({ project, budget, executor: 'grok', lane: 'x' }).effort, 'medium');
  assert.equal(launchParts({ project, budget, executor: 'claude', lane: 'x', explicit: { model: 'opus' } }).model, 'opus', 'an explicit model wins');
});

// settings-models S5: a --model the good live list of its harness (younger than 48 h) does not offer - a check-in caller is refused with the
// offered models and the fallback named; an owner's run starts and its record carries the note. An old or a failed list refuses nothing.
// The catalogue is written in the test (<state home>/model-catalogue.json), no CLI asked.
const GONE = 'claude-fable-5-2';
function liveCat(home, { at = new Date().toISOString(), ok = true } = {}) {
  const models = BUILT_IN.models.filter(m => m.harness === 'claude' && m.id !== GONE && m.id !== 'claude-sonnet-4-6').map(m => ({ id: m.id, label: m.label, efforts: ['medium'] }));
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'model-catalogue.json'), JSON.stringify({ refreshed: at, sources: { claude: { at, ok, cli: 'c', how: 'h', error: ok ? null : 'exit 1: boom', models, aliases: {} } } }));
}
test('a check-in caller\'s --model the live list does not offer is refused (offered models and the fallback named); an owner\'s is not; an old or failed list refuses nothing', () => {
  const root = mkTmp('meta-launch-args-offer-'), state = path.join(root, 'state', 'p'), base = { lane: 'work', state, budget: {}, project: { policy: { fallbacks: { fable_unavailable: 'codex-sol' } } }, executor: 'claude' };
  fs.mkdirSync(state, { recursive: true });
  liveCat(path.join(root, 'state'));
  const no = launchArgsRefusal({ ...base, caller: 'checkin', model: GONE });
  assert.match(no, /^--model claude-fable-5-2: not offered to this account \(claude list of [^;]+; offered: default, opus, fable, sonnet, haiku, claude-fable-5-1, [^)]*\); a run that asks for it takes policy\.fallbacks\.fable_unavailable \(codex-sol\), or leave --model out for the policy's$/);
  assert.doesNotMatch(no.split('offered: ')[1], /claude-fable-5-2/, 'the offered list leaves it out');
  assert.match(launchArgsRefusal({ ...base, caller: 'checkin', model: 'fable[1m]' }), /not offered to this account/, 'the alias and its 1M marker read the same model');
  assert.equal(launchArgsRefusal({ ...base, caller: 'checkin', model: 'claude-opus-5-5' }), null, 'an offered model');
  assert.equal(launchArgsRefusal({ ...base, model: GONE }), null, 'an owner caller is not refused');
  assert.match(modelOfferNote({ ...base, model: GONE }), /^--model claude-fable-5-2: not offered to this account \(claude list of .*\); started as asked - a run that asks for it takes policy\.fallbacks\.fable_unavailable \(codex-sol\)$/);
  assert.equal(modelOfferNote({ ...base, model: 'claude-opus-5-5' }), null);
  // a non-Fable model has no fallback key: the text says to pick an offered model
  assert.match(launchArgsRefusal({ ...base, caller: 'checkin', model: 'claude-sonnet-4-6' }), /; no fallback setting covers it: pick an offered model, or leave --model out/);
  // 48 h: an old list refuses and notes nothing; a failed refresh neither
  liveCat(path.join(root, 'state'), { at: new Date(Date.now() - 49 * 3600e3).toISOString() });
  assert.equal(launchArgsRefusal({ ...base, caller: 'checkin', model: GONE }), null, 'a list older than 48 h');
  assert.equal(modelOfferNote({ ...base, model: GONE }), null);
  liveCat(path.join(root, 'state'), { ok: false });
  assert.equal(launchArgsRefusal({ ...base, caller: 'checkin', model: GONE }), null, 'a failed refresh');
  fs.rmSync(path.join(root, 'state', 'model-catalogue.json'));
  assert.equal(launchArgsRefusal({ ...base, caller: 'checkin', model: GONE }), null, 'no list');
});

test('norn run: a check-in\'s not-offered --model exits 2; the owner\'s queues as asked and its record carries the note (the model is not swapped)', () => {
  const d = sandbox(), lane = ['--lane', 'work'];
  liveCat(path.dirname(d.state));
  const fw = s => s.replace(/\\/g, '/');   // a machine with a claude (never started: the run only queues)
  fs.writeFileSync(path.join(d.t, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: fw(d.t), node: fw(process.execPath), claude: { exe: fw(process.execPath), config_dir: fw(path.join(d.t, 'cfg')), projects_dir: fw(path.join(d.t, 'cfg', 'projects')) },
    codex: null, scheduler: { kind: 'cron', name: 'x', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' }, projects: [] }));
  const ck = kept(spawnSync(process.execPath, [NORN, 'run', '--executor', 'claude', '--project', d.project, '--state', d.state, '--brief', d.brief, '--worktree', d.wt, '--no-tick', '--after', `run:${d.gate}:done`, '--as', 'checkin', ...lane, '--model', GONE],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROOT: d.t, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1' } }));
  assert.equal(ck.status, 2, ck.stdout + ck.stderr); assert.match(ck.stderr + ck.stdout, /not offered to this account/);
  const r = d.cli([...lane, '--model', GONE], { executor: 'claude' });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /QUEUED/);
  const q = Object.values(loadState(d.state).items).find(i => i.kind === 'run' && i.data.lane === 'work').data;
  assert.equal(q.model, GONE, 'nothing swapped');
  assert.ok(q.warnings?.some(w => /^--model claude-fable-5-2: not offered to this account .*started as asked/.test(w)), JSON.stringify(q.warnings));
});

test('the check-in launch line lists offered models only and names a routing / worker / merge model not offered today with its fallback', async () => {
  const { launchValues } = await import('../engine/lib/tick.mjs');
  const { mergeCatalogue } = await import('../engine/lib/models.mjs');
  const at = new Date().toISOString(), models = BUILT_IN.models.filter(m => m.harness === 'claude' && m.id !== GONE).map(m => ({ id: m.id, label: m.label, efforts: [] }));
  const cat = mergeCatalogue(BUILT_IN, { sources: { claude: { at, ok: true, models, aliases: {} } } });
  const p = { name: 'p', state: mkTmp('meta-launch-args-lv-'), executors: {}, policy: { executors: { planning: { executor: 'planner', model: GONE } }, checkin: { merge_model: 'claude-opus-5-5' } } };
  const v = launchValues(p, { claude_model: 'claude-sonnet-4-6' }, { cat });
  const claudeLine = v.models.split('; ')[0];
  assert.doesNotMatch(claudeLine, /claude-fable-5-2|(^|[ ,])fable(,|$)/, 'neither the id nor the alias that names it');
  assert.match(claudeLine, /claude-opus-5-5/);
  assert.match(v.models, /; not offered today: claude-fable-5-2 \(fallback: policy\.fallbacks\.fable_unavailable = opus-xhigh\)$/);
  // offered not known (the built-in list): every model listed, nothing named
  const b = launchValues(p, {}, { cat: BUILT_IN });
  assert.match(b.models, /claude: claude-fable-5-2,/); assert.doesNotMatch(b.models, /not offered today/);
  // an old list: nothing filtered
  assert.doesNotMatch(launchValues(p, {}, { cat, now: Date.now() + 49 * 3600e3 }).models, /not offered today/);
});

// settings-models S8 (Q-a-113): a launch with a work class (--class) and no --model / --effort takes the class's routing row; an
// explicit flag wins; a blank cell resolves as before; a row written for the other model family is not taken; a queued run reads
// the row in force when it fills; the worker floor still raises what comes out. The start record names the row (from_row).
const rowPol = executors => ({ policy: { executors }, executors: {} });
test('a launch with a class and no --model / --effort takes the routing row; explicit flags win; a blank cell resolves as before', () => {
  const project = rowPol({ docs: { executor: 'runner', model: 'claude-haiku-5-5', effort: 'low' }, chores: { executor: 'auto', model: '', effort: '' }, review: { executor: 'claude', model: '', effort: 'xhigh' } });
  const budget = { claude_model: 'claude-sonnet-5-5', claude_effort: 'high' }, on = (explicit, executor = 'claude') => launchParts({ project, budget, executor, lane: 'x', explicit });
  const row = on({ class: 'docs' });
  assert.equal(row.model, 'claude-haiku-5-5'); assert.equal(row.effort, 'low'); assert.deepEqual(row.fromRow, { class: 'docs', parts: ['model', 'effort'] });
  const m = on({ class: 'docs', model: 'opus' });
  assert.equal(m.model, 'opus', 'an explicit --model wins'); assert.equal(m.effort, 'low'); assert.deepEqual(m.fromRow, { class: 'docs', parts: ['effort'] });
  const e = on({ class: 'docs', effort: 'max' });
  assert.equal(e.model, 'claude-haiku-5-5'); assert.equal(e.effort, 'max', 'an explicit --effort wins'); assert.deepEqual(e.fromRow, { class: 'docs', parts: ['model'] });
  const both = on({ class: 'docs', model: 'opus', effort: 'max' });
  assert.equal(both.model, 'opus'); assert.equal(both.effort, 'max'); assert.equal(both.fromRow, undefined, 'nothing came from the row');
  const blank = on({ class: 'chores' });
  assert.equal(blank.model, 'claude-sonnet-5-5', 'a blank model cell: what resolves today'); assert.equal(blank.effort, 'high'); assert.equal(blank.fromRow, undefined);
  const half = on({ class: 'review' });
  assert.equal(half.model, 'claude-sonnet-5-5', 'a blank model cell beside a set effort'); assert.equal(half.effort, 'xhigh'); assert.deepEqual(half.fromRow, { class: 'review', parts: ['effort'] });
  const none = on({});
  assert.equal(none.model, 'claude-sonnet-5-5', 'no --class: as before'); assert.equal(none.effort, 'high'); assert.equal(none.fromRow, undefined);
  assert.equal(on({ class: 'checkin_major' }).fromRow, undefined, 'a coordinator class has no row');
});

test('a routing row of the other model family is not taken: a Claude row never reaches a Codex executor, and the reverse', () => {
  const project = rowPol({ docs: { executor: 'runner', model: 'claude-haiku-5-5', effort: 'low' }, review: { executor: 'codex-sol', model: 'gpt-6.1-sol', effort: 'xhigh' },
    diagnosis: { executor: 'codex-sol', model: '', effort: 'xhigh' }, images: { executor: 'codex-astra', model: 'gpt-6-astra', effort: 'low' } });
  const budget = { claude_model: 'claude-sonnet-5-5', claude_effort: 'high', codex_sol_effort: 'medium' }, on = (cls, executor) => launchParts({ project, budget, executor, lane: 'x', explicit: { class: cls } });
  const a = on('docs', 'codex-sol');
  assert.equal(a.model, 'gpt-6.1-sol', 'a Claude row on a Codex executor: the executor default'); assert.equal(a.effort, 'medium'); assert.equal(a.fromRow, undefined);
  const b = on('review', 'claude');
  assert.equal(b.model, 'claude-sonnet-5-5', 'a Codex row on the Claude executor: the worker model'); assert.equal(b.effort, 'high'); assert.equal(b.fromRow, undefined);
  const c = on('diagnosis', 'claude');
  assert.equal(c.effort, 'high', 'a blank model on a Codex executor\'s row: still the other family'); assert.equal(c.fromRow, undefined);
  const d = on('review', 'codex-sol');
  assert.equal(d.model, 'gpt-6.1-sol'); assert.equal(d.effort, 'xhigh'); assert.deepEqual(d.fromRow, { class: 'review', parts: ['model', 'effort'] });
  assert.equal(on('images', 'codex-sol').fromRow, undefined, 'an astra row is not a codex-sol model');
  const f = on('docs', 'fake');
  assert.equal(f.model, 'fake', 'the fake executor brings its own model'); assert.equal(f.fromRow, undefined);
});

test('a queued run with a class takes the row in force when it fills; the worker floor still raises it; the record names the row', () => {
  const d = sandbox({ executors: { docs: { executor: 'runner', model: 'claude-haiku-5-5', effort: 'low' } } }), fw = s => s.replace(/\\/g, '/');
  fs.writeFileSync(path.join(d.t, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: fw(d.t), node: fw(process.execPath), claude: { exe: fw(process.execPath), config_dir: fw(path.join(d.t, 'cfg')), projects_dir: fw(path.join(d.t, 'cfg', 'projects')) },
    codex: null, scheduler: { kind: 'cron', name: 'x', interval_min: 15 }, dash: { port: 8737, bind: '127.0.0.1' }, projects: [] }));
  const recs = () => Object.values(loadState(d.state).items).filter(i => i.kind === 'run' && i.data.lane === 'work');
  const r = d.cli(['--lane', 'work', '--class', 'docs'], { executor: 'claude' });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /QUEUED/);
  const q = recs()[0], spec = JSON.parse(fs.readFileSync(queueSpecPath(d.state, q.id), 'utf8'));
  assert.equal(q.data.model, 'claude-haiku-5-5'); assert.equal(q.data.effort, 'low'); assert.equal(q.data.class, 'docs');
  assert.deepEqual(q.data.from_row, { class: 'docs', parts: ['model', 'effort'] }, 'the record names the row as the source');
  // the row changes while the run waits: the fill reads the row in force then
  const pj = JSON.parse(fs.readFileSync(d.project, 'utf8'));
  fs.writeFileSync(d.project, JSON.stringify({ ...pj, policy: { executors: { docs: { executor: 'runner', model: 'claude-sonnet-5-5', effort: '' } } } }));
  const f = resolveAtFill(spec);
  assert.equal(f.spec.model, 'claude-sonnet-5-5'); assert.deepEqual(f.spec.fromRow, { class: 'docs', parts: ['model'] }); assert.deepEqual(f.at_fill.explicit, ['class']);
  fs.writeFileSync(d.project, JSON.stringify({ ...pj, policy: { executors: { docs: { executor: 'runner', model: '', effort: '' } } } }));
  assert.equal(resolveAtFill(spec).spec.fromRow, undefined, 'a row blanked while the run waited: no stale source');
  // the worker floor raises the row's model and effort; the record keeps both facts
  fs.writeFileSync(d.project, JSON.stringify(pj));
  fs.writeFileSync(path.join(d.t, 'local', 'budget.json'), JSON.stringify({ worker_min_model: 'claude-sonnet-5-5', worker_min_effort: 'medium' }));
  const r2 = d.cli(['--lane', 'work', '--class', 'docs'], { executor: 'claude' });
  assert.equal(r2.code, 0, r2.out);
  const q2 = recs().find(i => i.id !== q.id).data;
  assert.equal(q2.model, 'claude-sonnet-5-5'); assert.equal(q2.effort, 'medium');
  assert.deepEqual(q2.floor, { model: ['claude-haiku-5-5', 'claude-sonnet-5-5'], effort: ['low', 'medium'] });
  assert.deepEqual(q2.from_row, { class: 'docs', parts: ['model', 'effort'] });
});

// context-breakdown S4 (PLAN 4.2, the golden test): a project without the new policy.launch keys (items, claude_md_excludes, lanes) launches
// byte-same with the launch before them, full and lean, every role. The lists are literal: the launch of 2026-12-03 (4a47ccf5).
const GOLD_O = { exe: 'claude', promptText: 'x', model: 'claude-opus-5-5', effort: 'medium', session_id: 's', worktree: 'W', mail_hook: { type: 'command', command: 'norn-hook mail' } };
const GOLD_SETTINGS = '{"hooks":{"PostToolUse":[{"matcher":"^(?!(?:Read|Grep|Glob)$)","hooks":[{"type":"command","command":"norn-hook mail"}]}]},"attribution":{"commit":"","pr":""}}';
const GOLD_RUN = ['-p', 'x', '--model', 'claude-opus-5-5', '--effort', 'medium', '--session-id', 's', '--permission-mode', 'bypassPermissions', '--output-format', 'json', '--add-dir', 'W', '--settings', GOLD_SETTINGS];
const GOLD_LEAN = ['--strict-mcp-config', '--setting-sources', 'project,local', '--exclude-dynamic-system-prompt-sections', '--disallowedTools', 'Artifact,Workflow,ScheduleWakeup,ReportFindings'];
// the chat row carries --include-partial-messages since controller-window L1 (the live channel) and --replay-user-messages since W3; the run rows stay as of 4a47ccf5
const GOLD_CHAT = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages', '--model', 'm', '--effort', 'e', '--session-id', 's', '--disallowedTools'];
// chat-read-guard S1: every chat carries the read hook in its one --settings; its program names this machine's node and Norn (<node>, <norn>)
const GOLD_HOOK = ['--settings', '{"hooks":{"PreToolUse":[{"matcher":"Read|Grep|Glob|LS|NotebookRead","hooks":[{"type":"command","command":"<node>","args":["<norn>","read-guard"],"timeout":30,"onFailure":"block"}]}]}}'];
// any-controller S7 (F6): every chat names the built-in tools its CLI may offer, with one --tools (chatact chatTools; raw shell off)
const GOLD_TOOLS = ['--tools', 'Read,Grep,Glob,LS,NotebookRead,WebFetch,WebSearch'];
const placed = args => args.map(a => a.split(fwd(process.execPath)).join('<node>').split(fwd(META_BIN)).join('<norn>'));
const GOLD = {
  full: { work: GOLD_RUN, 'merge-work': GOLD_RUN, checkin: GOLD_RUN, chat: [...GOLD_CHAT, 'Bash,PowerShell,Edit,Write,NotebookEdit,Agent', ...GOLD_TOOLS, '--strict-mcp-config', ...GOLD_HOOK] },
  lean: { work: [...GOLD_RUN, ...GOLD_LEAN], 'merge-work': [...GOLD_RUN, ...GOLD_LEAN], checkin: [...GOLD_RUN, ...GOLD_LEAN],
    chat: [...GOLD_CHAT, 'Bash,PowerShell,Edit,Write,NotebookEdit,Agent,Artifact,Workflow,ScheduleWakeup,ReportFindings', ...GOLD_TOOLS, '--strict-mcp-config', '--setting-sources', 'project,local', '--exclude-dynamic-system-prompt-sections', ...GOLD_HOOK] },
};
test('golden: a project without the new launch keys gets byte-same arguments for full and lean (worker, merge, check-in, chat)', () => {
  const claudeDir = mkTmp('meta-launch-gold-'), worktree = mkTmp('meta-launch-gold-wt-');
  for (const [name, policy] of [['full', {}], ['lean', LEAN]]) {
    for (const lane of ['work', 'merge-work']) {
      const profile = launchParts({ project: { policy }, executor: 'claude', lane, claudeDir, worktree }).profile;
      assert.deepEqual(claude.command({ ...GOLD_O, profile }).args, GOLD[name][lane], `${name} ${lane}`);
    }
    assert.deepEqual(claude.command({ ...GOLD_O, profile: profileOf(policy, 'checkin') }).args, GOLD[name].checkin, `${name} checkin`);
    assert.deepEqual(placed(claude.chatCommand({ exe: 'claude', model: 'm', effort: 'e', session_id: 's', profile: profileOf(policy, 'chat'), readGuard: chatReadSettings(), tools: chatTools() }).args), GOLD[name].chat, `${name} chat`);
  }
});

// context-breakdown S4 (PLAN 4.1 / 4.2): each new key gives its Claude Code switch and nothing else; plugins and user agents come from
// the owner's config dir (made-up names: heron@marsh, otter@marsh, scout)
function claudeCfg() {
  const c = mkTmp('meta-launch-cfg-'), heron = path.join(c, 'plugins', 'cache', 'marsh', 'heron', '1.0');
  fs.mkdirSync(heron, { recursive: true }); fs.mkdirSync(path.join(c, 'agents'));
  fs.writeFileSync(path.join(c, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'heron@marsh': [{ scope: 'user', installPath: heron }], 'otter@marsh': [{ scope: 'user', installPath: path.join(c, 'o') }] } }));
  fs.writeFileSync(path.join(c, 'settings.json'), JSON.stringify({ enabledPlugins: { 'otter@marsh': true, 'heron@marsh': false } }));
  fs.writeFileSync(path.join(c, 'agents', 'scout.md'), '---\nname: scout\ndescription: looks\n---\nLook.\n');
  return { c, heron: heron.replace(/\\/g, '/') };
}
const keyArgs = (policy, claudeDir, o = {}) => claude.command({ ...GOLD_O, profile: launchParts({ project: { policy }, executor: 'claude', lane: 'work', claudeDir, worktree: claudeDir, ...o }).profile }).args;
test('each new launch key gives the flag of PLAN 4.1 and nothing else', () => {
  const { c, heron } = claudeCfg(), DROP = 'Artifact,Workflow,ScheduleWakeup,ReportFindings';
  const lean = items => ({ launch: { roles: { worker: 'lean' }, ...items } }), base = keyArgs(lean({}), c);
  assert.deepEqual(base, GOLD.lean.work, 'no new key: the golden lean list');
  const swap = (from, to) => base.map(a => (a === from ? to : a)), withSettings = extra => swap(GOLD_SETTINGS, JSON.stringify({ ...JSON.parse(GOLD_SETTINGS), ...extra }));
  assert.deepEqual(keyArgs(lean({ items: { worker: { tools_off: ['PowerShell'] } } }), c), swap(DROP, DROP + ',PowerShell'), 'tools_off -> --disallowedTools');
  assert.deepEqual(keyArgs(lean({ items: { worker: { agent_types_off: ['Plan', 'web-fetch'] } } }), c), swap(DROP, DROP + ',Agent(Plan),Agent(web-fetch)'), 'agent_types_off -> Agent(type)');
  assert.deepEqual(keyArgs(lean({ items: { worker: { skills: false } } }), c), base.flatMap(a => (a === 'project,local' ? [a, '--disable-slash-commands'] : [a])), 'skills: false -> --disable-slash-commands');
  assert.deepEqual(keyArgs(lean({ items: { worker: { skills_off: ['dataviz'] } } }), c), withSettings({ skillOverrides: { dataviz: 'off' } }), 'skills_off -> skillOverrides');
  assert.deepEqual(keyArgs(lean({ claude_md_excludes: ['**/x/CLAUDE.md'] }), c), withSettings({ claudeMdExcludes: ['**/x/CLAUDE.md'] }), 'claude_md_excludes -> claudeMdExcludes');
  assert.deepEqual(keyArgs(lean({ items: { worker: { plugins: ['heron@marsh'] } } }), c), [...base, '--plugin-dir', heron], 'plugins without the user setup -> --plugin-dir');
  const agents = keyArgs(lean({ items: { worker: { agents: ['scout'] } } }), c);
  assert.deepEqual(agents.slice(0, -2), base); assert.equal(agents.at(-2), '--agents'); assert.deepEqual(Object.keys(JSON.parse(agents.at(-1))), ['scout'], 'agents -> --agents inline');
  // with the user setup (full): plugins = the only ones loaded -> every other enabled one off, a listed disabled one on
  const full = items => ({ launch: { ...items } });
  assert.deepEqual(keyArgs(full({ items: { worker: { plugins: ['heron@marsh'] } } }), c), GOLD.full.work.map(a => (a === GOLD_SETTINGS ? JSON.stringify({ ...JSON.parse(GOLD_SETTINGS), enabledPlugins: { 'otter@marsh': false, 'heron@marsh': true } }) : a)));
  assert.deepEqual(keyArgs(full({ items: { worker: { agents: ['scout'], skills_off: [] } } }), c), GOLD.full.work, 'a user agent with the user setup: it loads anyway');
  // a lane's additions win over the off-lists; the lane glob matches
  assert.deepEqual(keyArgs(lean({ items: { worker: { tools_off: ['PowerShell'], skills_off: ['dataviz'] } }, lanes: { 'wo*': { tools: ['Workflow', 'PowerShell'], skills: ['dataviz'] } } }), c),
    swap(DROP, 'Artifact,ScheduleWakeup,ReportFindings'));
  assert.deepEqual(keyArgs(lean({ lanes: { 'ansys-*': { plugins: ['heron@marsh'] } } }), c), base, "another lane's glob adds nothing");
  assert.deepEqual(keyArgs(lean({ lanes: { work: { plugins: ['heron@marsh', 'gone@marsh'] } } }), c), [...base, '--plugin-dir', heron]);
  assert.deepEqual(launchParts({ project: { policy: lean({ lanes: { work: { plugins: ['gone@marsh'] } } }) }, executor: 'claude', lane: 'work', claudeDir: c }).profile.plugins_missing, ['gone@marsh'], 'not on this PC: reported');
});

// Claude Code 2.1.335 (measured): an organisation plugin lives in plugins/synced/<bucket>/ (not installed_plugins.json), enabledPlugins
// does not switch a required one off, skillOverrides does not reach a plugin's skill - such a switch is no_switch, never passed silently
test('a synced plugin resolves to its live folder; a switch without effect is a no_switch entry, not a flag, and not in launch_sig', () => {
  const { c } = claudeCfg(), synced = path.join(c, 'plugins', 'synced'), bucket = path.join(synced, 'b1');
  for (const d of ['cfs-security', 'cfs-security~g2']) { fs.mkdirSync(path.join(bucket, d, '.claude-plugin'), { recursive: true }); fs.writeFileSync(path.join(bucket, d, '.claude-plugin', 'plugin.json'), '{}'); }
  fs.writeFileSync(path.join(bucket, 'manifest.json'), JSON.stringify({ plugins: [{ name: 'cfs-security', installationPreference: 'required' }], staleDirs: ['cfs-security'] }));
  fs.writeFileSync(path.join(synced, '.bucket-x'), '');
  const live = path.join(bucket, 'cfs-security~g2').replace(/\\/g, '/');
  assert.deepEqual(syncedPlugins(c), [{ name: 'cfs-security', dir: live, required: true }], 'the ~g2 copy; the stale one and the .bucket- file are no copies');
  const lean = it => ({ launch: { roles: { worker: 'lean' }, items: { worker: it } } }), full = it => ({ launch: { items: { worker: it } } });
  const pl = profileOf(lean({ plugins: ['cfs-security@synced'] }), 'worker', { claudeDir: c });
  assert.deepEqual(claude.profileArgs(pl).slice(-2), ['--plugin-dir', live]); assert.equal(pl.plugins_missing, undefined);
  const pf = profileOf(full({ plugins: ['heron@marsh'] }), 'worker', { claudeDir: c });
  assert.deepEqual(pf.no_switch, [{ key: 'plugins', name: 'cfs-security@synced', why: pf.no_switch[0].why }]); assert.match(pf.no_switch[0].why, /user_setup: false/);
  assert.deepEqual(claude.profileSettings(pf).enabledPlugins, { 'otter@marsh': false, 'heron@marsh': true }, 'no enabledPlugins key for the synced plugin');
  const pk = profileOf(full({ plugins: ['heron@marsh', 'cfs-security@synced'] }), 'worker', { claudeDir: c });
  assert.equal(pk.no_switch, undefined, 'listed: nothing to switch'); assert.deepEqual(pk.plugins_missing, undefined); assert.ok(!('cfs-security@synced' in claude.profileSettings(pk).enabledPlugins));
  const ps = profileOf(lean({ skills_off: ['dataviz', 'cfs-streng:streng', 'anthropic-skills:docx'] }), 'worker', { claudeDir: c });
  assert.deepEqual(claude.profileSettings(ps).skillOverrides, { dataviz: 'off', 'anthropic-skills:docx': 'off' });
  assert.deepEqual(ps.no_switch.map(x => [x.key, x.name]), [['skills_off', 'cfs-streng:streng']]); assert.match(ps.no_switch[0].why, /policy\.launch\.items\.worker\.plugins/);
  assert.equal(launchSig(ps), launchSig(profileOf(lean({ skills_off: ['dataviz', 'anthropic-skills:docx'] }), 'worker', { claudeDir: c })), 'same flags, same signature');
});

test("the brief's Needs: line adds to the launch, refuses an MCP server the policy does not cover, and is recorded as launch_needs", () => {
  const { c, heron } = claudeCfg(), t = mkTmp('meta-launch-needs-'), brief = path.join(t, 'brief.md');
  assert.deepEqual(needsOf('# x\nScope: a\nNeeds: plugin heron@marsh, skill dataviz, mcp ansys\n'), { plugins: ['heron@marsh'], skills: ['dataviz'], agents: [], tools: [], mcp: ['ansys'] });
  assert.equal(needsOf('Scope: a\n'), null);
  assert.deepEqual(needsOf('Needs: plugin\n').bad, ['plugin']);
  const pol = { launch: { roles: { worker: 'lean' }, items: { worker: { skills_off: ['dataviz'] } } } };
  fs.writeFileSync(brief, 'Needs: plugin heron@marsh, skill dataviz\n');
  const p = launchParts({ project: { policy: pol }, executor: 'claude', lane: 'work', claudeDir: c, brief });
  assert.equal(p.refusal, null); assert.deepEqual(p.profile.plugin_dirs, [heron]); assert.equal(p.profile.skills_off, undefined, 'a needed skill wins over skills_off');
  assert.deepEqual(p.profile.needs, { plugins: ['heron@marsh'], skills: ['dataviz'] });
  fs.writeFileSync(brief, 'Needs: mcp ansys\n');
  assert.match(launchParts({ project: { policy: pol }, executor: 'claude', lane: 'work', claudeDir: c, brief }).refusal, /^Needs: mcp ansys: the policy names no such MCP server for lane work .*"work":\{"mcp_servers":\["ansys"\]\}/);
  assert.equal(launchParts({ project: { policy: { launch: { ...pol.launch, lanes: { 'wo*': { mcp_servers: ['ansys'] } } } } }, executor: 'claude', lane: 'work', claudeDir: c, brief }).refusal, null, 'the lane names it');
  // the CLI refuses before the run queues; a Needs: the policy covers queues and records launch_needs + launch_sig
  const d = sandbox(pol), nb = path.join(d.t, 'needs.md');
  fs.writeFileSync(nb, 'mode: done\nNeeds: mcp ansys\n');
  const r = d.cli(['--lane', 'work'], { brief: nb });
  assert.equal(r.code, 2, r.out); assert.match(r.out, /Needs: mcp ansys: the policy names no such MCP server/);
  fs.writeFileSync(nb, 'mode: done\nNeeds: tool Workflow\n');
  const ok = d.cli(['--lane', 'work'], { brief: nb });
  assert.equal(ok.code, 0, ok.out);
  const rec = Object.values(loadState(d.state).items).find(i => i.kind === 'run' && i.data.lane === 'work').data;
  assert.deepEqual(rec.launch_needs, { tools: ['Workflow'] }); assert.match(rec.launch_sig, /^[0-9a-f]{10}$/);
});

test('launch_sig on every run: the same switches one signature, another switch another; the queue fill resolves the new keys from the project.json of now', () => {
  const d = sandbox(), qr = (lane, profile, memory) => queueRun({ state: d.state, locksDir: path.join(d.t, 'locks'), lock: false, executor: 'fake', kind: 'worker', lane, worktree: d.wt, brief: d.brief,
    promptText: 'x', budget: {}, budget_file: path.join(d.t, 'local', 'budget.json'), profile, memory, after: parseAfter(`run:${d.gate}:done`) });
  qr('a', undefined); qr('b', profileOf({}, 'worker')); qr('c', profileOf({ launch: { items: { worker: { skills_off: ['dataviz'] } } } }, 'worker')); qr('e', undefined, 'off');
  const sig = lane => Object.values(loadState(d.state).items).find(i => i.kind === 'run' && i.data.lane === lane).data.launch_sig;
  assert.match(sig('a'), /^[0-9a-f]{10}$/); assert.equal(sig('a'), sig('b'), 'no profile = full'); assert.notEqual(sig('c'), sig('a')); assert.notEqual(sig('e'), sig('a'), 'the memory switch counts');
  // the fill: the spec keeps its refill; a key added to project.json while it waited reaches the launch
  const spec = { executor: 'claude', lane: 'work', worktree: d.wt, brief: d.brief, budget: {}, refill: { project_file: d.project, explicit: {}, claude_dir: claudeCfg().c } };
  assert.equal(resolveAtFill(spec).spec.profile.skills_off, undefined);
  const pj = JSON.parse(fs.readFileSync(d.project, 'utf8'));
  fs.writeFileSync(d.project, JSON.stringify({ ...pj, policy: { launch: { items: { worker: { skills_off: ['dataviz'] } }, claude_md_excludes: ['**/x/CLAUDE.md'] } } }));
  const f = resolveAtFill(spec).spec.profile;
  assert.deepEqual([f.skills_off, f.claude_md_excludes], [['dataviz'], ['**/x/CLAUDE.md']]);
  fs.writeFileSync(d.brief, 'mode: done\nNeeds: mcp ansys\n');
  assert.throws(() => resolveAtFill(spec), /Needs: mcp ansys/, 'a Needs: the policy no longer covers keeps the run queued');
});
