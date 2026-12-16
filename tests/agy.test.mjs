// Antigravity CLI (`agy`) first-class harness adapter, discovery, model catalogue, MCP install, live feed, and tracking.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adapterFor, capsOf, capsMatrix } from '../engine/lib/harness/index.mjs';
import { parseModels, parseOutput, finalText, streamEvents } from '../engine/lib/harness/agy.mjs';
import { PROMPT_ARG_MAX } from '../engine/lib/harness/common.mjs';
import { BUILTIN, executorInfo, limitPatterns, authPatterns, runHarness } from '../engine/lib/executors.mjs';
import { BUILT_IN, agyModels, defaultModel, modelInfo, routingModels, refreshCatalogue, loadCatalogue, sourceLines } from '../engine/lib/models.mjs';
import { discover } from '../engine/lib/paths.mjs';
import { installPlan } from '../engine/lib/harness.mjs';
import { buildCommand } from '../engine/lib/runs.mjs';
import { launchArgsRefusal, knownModels, knownEfforts } from '../engine/lib/launchargs.mjs';
import { rowFor, launchParts } from '../engine/lib/launchpolicy.mjs';
import { agentsTree, runTalked, agyInfo } from '../engine/lib/agents.mjs';
import { usageOfRun, costRollup } from '../engine/lib/cost.mjs';
import { agentOf, agentSessions } from '../engine/lib/agentprocs.mjs';
import { readProvider } from '../engine/lib/adopt.mjs';
import { settingsFor, generatedLines } from '../engine/lib/policy.mjs';
import { exClass, exChip } from '../engine/dash/cells.mjs';
import { renderStatus } from '../engine/dash/shell.mjs';
import { spendGroup, spend } from '../engine/dash/pages/spend.mjs';
import { activityOf, sentence } from '../engine/dash/activity.mjs';
import { headcount } from '../engine/lib/headcount.mjs';
import { outsideWords, workersBox, workersList } from '../engine/dash/widgets.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AGY_HELP = fs.readFileSync(path.join(HERE, 'fixtures', 'help', 'agy.txt'), 'utf8');
const AGY_MODELS = fs.readFileSync(path.join(HERE, 'fixtures', 'models', 'agy-models.txt'), 'utf8');

const STREAM_SAMPLE = [
  JSON.stringify({ event: 'init', conversation_id: 'cid-1', init: { model: 'gemini-4-neon', cwd: 'C:/wt', tools: ['run_command'] } }),
  JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'cid-1', step_index: 0, state: 'DONE', step_type: 'user_input' } }),
  JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'cid-1', step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'git commit -m "feat: add agy"' } } } }),
  JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'cid-1', step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'run_command', duration_seconds: 0.4 } }),
  JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'cid-1', step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'All tests passed.' } }),
  JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'cid-1', step_index: 2, state: 'DONE', step_type: 'agent_response', text_delta: '\n', usage: { input_tokens: 10000, output_tokens: 200, thinking_tokens: 50, cache_read_tokens: 4000, total_tokens: 10200 } } }),
  JSON.stringify({ event: 'result', result: { conversation_id: 'cid-1', status: 'SUCCESS', response: 'All tests passed.\n', duration_seconds: 4.2, num_turns: 1, usage: { input_tokens: 10000, output_tokens: 200, thinking_tokens: 50, cache_read_tokens: 4000, total_tokens: 10200 } } }),
].join('\n') + '\n';

test('agy caps and command flags match recorded agy --help', () => {
  const c = capsOf('agy');
  assert.deepEqual(c.modes, ['write', 'read-only']);
  assert.equal(c.mcp, 'config');
  assert.equal(c.fork, false);
  assert.equal(c.hooks, 'settings');
  assert.equal(c.resume_style, 'flag');
  assert.equal(c.noninteractive, '-p');
  assert.ok(AGY_HELP.includes('-p'));
  assert.ok(AGY_HELP.includes('--resume'));
  assert.ok(AGY_HELP.includes('--settings'));
  assert.ok(AGY_HELP.includes('--dangerously-skip-permissions'));
  assert.ok(AGY_HELP.includes('--mode'));
  assert.ok(AGY_HELP.includes('--output-format'));
  assert.ok(AGY_HELP.includes('--disable-slash-commands'));
  assert.ok(AGY_HELP.includes('--add-dir'));
  const row = capsMatrix().find(r => r.name === 'agy');
  assert.equal(row.kind, 'builtin'); assert.equal(row.family, 'agy');
});

test('agy command: write, read-only, resume, effort suffix, no-tools and per-run mcp refused', () => {
  const a = adapterFor('agy');
  const base = { exe: 'C:/agy/agy.exe', brief: 'C:/wt/brief.md', worktree: 'C:/wt', model: 'gemini-4-neon', effort: 'high' };
  const w = a.command(base);
  assert.equal(w.exe, 'C:/agy/agy.exe');
  assert.equal(w.stdout, 'final');
  assert.equal(w.parse, 'agy');
  assert.ok(w.args.includes('-p') && w.args.includes('--dangerously-skip-permissions'));
  assert.ok(w.args.includes('--model') && w.args[w.args.indexOf('--model') + 1] === 'gemini-4-neon');
  assert.ok(w.args.includes('--effort') && w.args[w.args.indexOf('--effort') + 1] === 'high');
  assert.ok(w.args.includes('--output-format') && w.args[w.args.indexOf('--output-format') + 1] === 'stream-json');
  assert.ok(w.args.includes('--add-dir') && w.args[w.args.indexOf('--add-dir') + 1] === 'C:/wt');

  const ro = a.command({ ...base, mode: 'read-only', resumeSid: 'cid-9', profile: { skills: false } });
  assert.ok(ro.args.includes('--mode') && ro.args[ro.args.indexOf('--mode') + 1] === 'plan');
  assert.ok(!ro.args.includes('--dangerously-skip-permissions'));
  assert.ok(ro.args.includes('--resume') && ro.args[ro.args.indexOf('--resume') + 1] === 'cid-9');
  assert.ok(ro.args.includes('--disable-slash-commands'));

  const suf = a.command({ ...base, model: 'gemini-4-neon-high', effort: 'high' });
  assert.ok(!suf.args.includes('--effort'), 'effort-suffixed model omits duplicate --effort');

  assert.throws(() => a.command({ ...base, mode: 'no-tools' }), /agy has no no-tools mode/);
  assert.throws(() => a.command({ ...base, mcp: { name: 'norn', command: 'node', args: [] } }), /norn harness install --family agy/);
});

// RM-b-121: `-p` takes the prompt as its value; a bare `-p` takes the next flag (`--model`) as the prompt and agy exits 2
const after = (c, f) => c.args[c.args.indexOf(f) + 1];
const AGY = { exe: 'C:/agy/agy.exe', brief: 'C:/wt/brief.md', worktree: 'C:/wt', model: 'gemini-4-neon', effort: 'high', resultDir: 'C:/state/results/RUN-1' };
test('agy (a) a prompt of exactly PROMPT_ARG_MAX characters is the argument after -p, with no input', () => {
  const t = 'a'.repeat(PROMPT_ARG_MAX), c = adapterFor('agy').command({ ...AGY, promptText: t });
  assert.equal(after(c, '-p'), t); assert.equal(c.input, undefined);
});
test('agy (b) a prompt of PROMPT_ARG_MAX + 1 characters: the argument after -p is no flag', () => {
  const c = adapterFor('agy').command({ ...AGY, promptText: 'b'.repeat(PROMPT_ARG_MAX + 1) });
  assert.ok(!after(c, '-p').startsWith('-'), `after -p: ${after(c, '-p')}`);
});
test('agy (c) for each agent the launcher builds a non-empty argument after -p, for a short and a long prompt', () => {
  const t = mkTmp('agy-launch-'), brief = path.join(t, 'brief.md'); fs.writeFileSync(brief, '# a made-up brief\n');
  for (const agent of ['planner', 'implementer', 'runner']) for (const promptText of ['Fix the made-up widget.', 'c'.repeat(PROMPT_ARG_MAX + 445)]) {
    const parts = launchParts({ project: {}, executor: 'agy', lane: 'demo', explicit: { agent }, worktree: t, brief });
    const v = after(buildCommand({ ...AGY, ...parts, executor: 'agy', brief, worktree: t, promptText }), '-p');
    assert.ok(v?.trim() && !v.startsWith('-'), `${agent} ${promptText.length}: after -p: ${v}`);
  }
});
test('agy (d) an empty prompt and a prompt of spaces: the agy and the claude builder throw "empty prompt"', () => {
  for (const family of ['agy', 'claude']) for (const promptText of ['', '   ']) {
    assert.throws(() => adapterFor(family).command({ ...AGY, session_id: 's', lane: 'l', promptText }), /empty prompt/, `${family} ${JSON.stringify(promptText)}`);
  }
});

test('agy parse, finalText, endData, streamEvents and live feed work on stream-json and single json', async () => {
  const a = adapterFor('agy');
  const p = a.parse(STREAM_SAMPLE);
  assert.equal(p.session_id, 'cid-1');
  assert.equal(p.model, 'gemini-4-neon');
  assert.equal(p.is_error, false);
  assert.deepEqual(p.usage, { input: 10000, cache_read: 4000, cache_write: null, output: 200, total: 14250 });
  assert.equal(finalText(STREAM_SAMPLE), 'All tests passed.\n');

  const single = JSON.stringify({ conversation_id: 'cid-2', status: 'SUCCESS', response: 'ok\n', usage: { input_tokens: 100, output_tokens: 10, thinking_tokens: 0, cache_read_tokens: 50, total_tokens: 110 } });
  assert.equal(a.parse(single).session_id, 'cid-2');
  assert.equal(a.parse(single).usage.total, 160);
  assert.equal(finalText(single), 'ok\n');
  assert.equal(parseOutput('not json').result, null);

  const d = mkTmp('meta-agy-');
  const fin = path.join(d, 'run.jsonl');
  fs.writeFileSync(fin, STREAM_SAMPLE);
  assert.deepEqual(a.endData({ final: fin }), {
    usage: { input_tokens: 10000, output_tokens: 200, thinking_tokens: 50, cache_read_tokens: 4000, total_tokens: 10200 },
    tokens: 14250, model: 'gemini-4-neon', agy_session: 'cid-1',
  });

  const evs = STREAM_SAMPLE.trim().split('\n').flatMap(streamEvents);
  assert.ok(evs.some(e => e.kind === 'tool' && e.name === 'run_command'));
  assert.ok(evs.some(e => e.kind === 'tool' && e.done === true));
  assert.ok(evs.some(e => e.kind === 'text' && e.summary === 'All tests passed.'));
  assert.ok(evs.some(e => e.kind === 'usage' && e.ctx === 14000));

  const f1 = await a.feed({ data: { final: fin } }, {});
  assert.ok(f1.events.length >= 4);
  const f2 = await a.feed({ data: { final: fin } }, f1.cursor);
  assert.equal(f2.events.length, 0, 'incremental tail reads nothing twice');
});

test('agy models: parseModels groups Gemini effort slugs, keeps non-Gemini verbatim, integrates with catalogue refresh', () => {
  const parsed = parseModels(AGY_MODELS);
  assert.ok(parsed);
  const neon = parsed.models.find(m => m.id === 'gemini-4-neon');
  assert.deepEqual(neon, { id: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'], hidden: false });
  assert.ok(parsed.models.some(m => m.id === 'gemini-4-carbon' && m.efforts.join(',') === 'low,medium,high'));
  assert.ok(parsed.models.some(m => m.id === 'gemini-pro-orchestrator-neon'));
  assert.ok(parsed.models.some(m => m.id === 'claude-opus-5-5-high'), 'non-Gemini slugs stay distinct from claude harness ids');
  assert.equal(parseModels('Fetching available models...\n'), null);

  assert.equal(BUILTIN.agy.model, 'gemini-4-neon');
  assert.equal(defaultModel('agy', {}).model, 'gemini-4-neon');
  assert.equal(defaultModel('agy', { budget: { agy_model: 'gemini-4-carbon' } }).model, 'gemini-4-carbon');
  assert.ok(agyModels(BUILT_IN).includes('gemini-4-neon'));
  assert.ok(routingModels(BUILT_IN).includes('gemini-4-neon'));
  assert.equal(modelInfo(BUILT_IN, 'gemini-4-neon').harness, 'agy');

  const root = mkTmp('meta-agy-models-'), exe = path.join(root, 'agy.exe');
  fs.writeFileSync(exe, '');
  const r = refreshCatalogue(path.join(root, 'state'), { machine: { agy: { exe } }, env: {}, now: Date.parse('2026-12-04T12:00:00Z'), run: () => ({ status: 0, stdout: AGY_MODELS, stderr: '', error: null }) });
  assert.equal(r.sources.agy.ok, true);
  assert.match(sourceLines(r)[0], /^Antigravity models: \d+ offered/);
  const cat = loadCatalogue(path.join(root, 'state'));
  assert.equal(cat.models.find(m => m.id === 'gemini-4-neon').offered, true);
});

test('discovery, MCP install, launch args, policy settings, agentsTree, cost and process tracking', () => {
  const files = new Set(['C:/bin/git.exe', 'C:/bin/claude.exe', 'C:/h/u/AppData/Local/agy/bin/agy.exe'].map(p => p.toLowerCase()));
  const vfs = { isFile: p => files.has(p.replace(/\\/g, '/').toLowerCase()), listDir: () => [], mtimeMs: () => 0, readText: () => '' };
  const d = discover({ platform: 'win32', home: 'C:\\h\\u', env: { PATH: 'C:\\bin', LOCALAPPDATA: 'C:\\h\\u\\AppData\\Local' }, fs: vfs, execPath: 'C:/node.exe', nodeVersion: '22.0.0', probe: () => '1.5.24' });
  assert.equal(d.agy.exe, 'C:/h/u/AppData/Local/agy/bin/agy.exe');
  assert.equal(d.agy.version, '1.5.24');
  assert.equal(d.agy.optional, true);

  const plan = installPlan({ family: 'agy', node: 'C:/node/node.exe', meta: 'C:/m/norn.mjs', project: 'C:/p/project.json', profile: 'controller' });
  assert.deepEqual(plan.commands, [['agy', 'mcp', 'add', 'norn', '--', 'C:/node/node.exe', 'C:/m/norn.mjs', 'mcp', '--project', 'C:/p/project.json', '--profile', 'controller', '--client', 'agy']]);
  assert.deepEqual(plan.files, []);

  assert.equal(executorInfo('agy').harness, 'agy');
  assert.deepEqual([{ executor: 'claude' }, { executor: 'codex-sol' }, { kind: 'agy', executor: 'agy' }, { kind: 'cli', executor: 'grok' }, { executor: 'fake' }].map(runHarness), ['claude', 'codex', 'agy', 'cli', 'fake']);
  for (const fam of ['claude', 'codex', 'agy', 'cli', 'fake']) {
    const a = adapterFor(fam);
    assert.equal(typeof a.finalExt, 'string', fam);
    assert.equal(typeof a.needsSessionId, 'boolean', fam);
    assert.equal(typeof a.hasCtxMarks, 'boolean', fam);
    assert.equal(typeof a.finalText, 'function', fam);
  }
  assert.equal(adapterFor('claude').finalText(JSON.stringify({ result: 'hi' })), 'hi');
  assert.equal(adapterFor('claude').finalText('not json'), null);
  assert.ok(limitPatterns('agy').match.length >= 2);
  assert.equal(authPatterns('agy').login, 'agy');
  assert.equal(readProvider('agy'), 'Google');

  assert.ok(knownModels('agy').includes('gemini-4-neon'));
  assert.ok(knownEfforts('agy').includes('high'));
  const t = mkTmp('meta-agy-launch-'), brief = path.join(t, 'b.md');
  fs.writeFileSync(brief, '# b\n');
  assert.equal(launchArgsRefusal({ executor: 'agy', model: 'gemini-4-neon', effort: 'high', lane: 'l1', brief, state: t }), null);
  assert.match(launchArgsRefusal({ executor: 'agy', model: 'not-a-model', lane: 'l1', brief, state: t }), /not a model of executor agy/);
  assert.deepEqual(rowFor({ executors: { implementation: { executor: 'agy', model: 'gemini-4-carbon', effort: 'medium' } } }, 'implementation', 'agy'), { model: 'gemini-4-carbon', effort: 'medium' });
  assert.equal(launchParts({ executor: 'agy', lane: 'l1', budget: { agy_model: 'gemini-4-hydrogen', agy_effort: 'xhigh' } }).model, 'gemini-4-hydrogen');
  const setKeys = new Set(settingsFor().map(s => s.key));
  for (const k of ['max_agy', 'agy_model', 'agy_effort']) assert.ok(setKeys.has(k), k);

  const fin = path.join(t, 'run.jsonl');
  fs.writeFileSync(fin, STREAM_SAMPLE);
  const run = { id: 'RUN-1', kind: 'run', state: 'running', created: new Date().toISOString(), updated: new Date().toISOString(),
    data: { kind: 'agy', executor: 'agy', lane: 'l1', model: 'gemini-4-neon', effort: 'high', final: fin } };
  assert.equal(runTalked(run), true);
  assert.equal(agyInfo(fin).acts.commits, 1);
  const tree = agentsTree([run]);
  assert.equal(tree[0].ctx, 14000);
  assert.equal(tree[0].tokens, 14250);
  assert.equal(tree[0].acts.tools, 1);
  assert.equal(usageOfRun(run).family, 'agy');
  assert.equal(usageOfRun(run).total, 14250);
  assert.equal(costRollup([run]).totals.agy.tokens, 14250);

  assert.equal(agentOf({ name: 'agy.exe', cmd: 'agy.exe -p hi' }), 'agy');
  assert.deepEqual(agentSessions([{ pid: 1, ppid: 0, name: 'agy.exe', cmd: 'agy.exe' }, { pid: 2, ppid: 0, name: 'agy.exe', cmd: 'agy.exe' }], { norn: new Set([1]) }).agy, { norn: 1, other: 1 });
});

test('dashboard UI: agy chip, status strip, spend view, live activity tools, outside sessions and policy line', () => {
  assert.equal(exClass('agy'), 'agy');
  assert.match(exChip('agy', 'gemini-4-neon', 'high'), /class="chip agy".*agy gemini-4-neon · high/);
  assert.match(renderStatus({ running: { claude: { n: 1 }, codex: { n: 0 }, agy: { n: 2 } }, usage: {}, checkin: {} }, { look: 'classic', project: 'p' }), /3 running/);

  const rows = [
    { lane: 'l1', stage: 'S1', executor: 'agy', day: '2026-12-04', family: 'agy', runs: 2, running: 1, tokens: 24000, cache_read: null, cache_create: null, input: null, output: null, weighted: null, pct: null },
  ];
  const [g] = spendGroup(rows, ['lane']);
  assert.equal(g.agy, 24000);
  const part = { project: 'p', days: 7, window: 'week', since: '2026-12-01T00:00:00Z', rows, calib: { usd_per_pct: null },
    totals: { claude: { runs: 0, cache_read: 0, cache_create: 0, input: 0, output: 0, usd: 0, pct: null }, codex: { runs: 0, tokens: 0 }, agy: { runs: 2, tokens: 24000 }, provider: { runs: 0, tokens: 0 }, unmeasured: 0 },
    cost: { runs: 2, ms: 1.2, bytesRead: 512 }, checkins: { ticks: 0 } };
  const sMain = spend({ parts: [part], sub: null }, { project: 'p' });
  assert.match(sMain, /2 Antigravity/);
  const sTok = spend({ parts: [part], sub: 'tokens' }, { project: 'p' });
  assert.match(sTok, /Antigravity tokens[\s\S]*2 runs · 24k tokens/);
  const sCli = spend({ parts: [part], sub: 'cli' }, { project: 'p' });
  assert.match(sCli, /class="chip agy">agy<\/span>[\s\S]*24k/);

  assert.equal(sentence({ name: 'read_file', input: { Path: 'C:/wt/a.mjs', StartLine: 10, EndLine: 20 } }, 'C:/wt'), 'Reading a.mjs, lines 10-20');
  assert.equal(sentence({ name: 'edit_file', input: { Path: 'C:/wt/a.mjs' } }, 'C:/wt'), 'Editing a.mjs');
  assert.equal(sentence({ name: 'write_file', input: { Path: 'C:/wt/b.mjs' } }, 'C:/wt'), 'Writing b.mjs');
  assert.match(sentence({ name: 'run_command', input: { CommandLine: 'git commit -m "feat: agy"' } }, 'C:/wt'), /^Committing: feat: agy/);
  const act = activityOf([
    { kind: 'tool', id: '1', name: 'read_file', input: { Path: 'C:/wt/a.mjs' }, ts: '2026-12-04T10:00:00Z' },
    { kind: 'tool', id: '1', done: true, ts: '2026-12-04T10:00:01Z' },
    { kind: 'tool', id: '2', name: 'edit_file', input: { Path: 'C:/wt/a.mjs', Target: 'old', Replacement: 'new' }, ts: '2026-12-04T10:00:02Z' },
    { kind: 'tool', id: '2', done: true, ts: '2026-12-04T10:00:03Z' },
    { kind: 'tool', id: '3', name: 'run_command', input: { CommandLine: 'git commit -m "feat: agy"', toolSummary: 'Commit' }, ts: '2026-12-04T10:00:04Z' },
    { kind: 'tool', id: '3', done: true, text: '[feat/agy 1234567] feat: agy\n', ts: '2026-12-04T10:00:05Z' },
  ], { root: 'C:/wt' });
  assert.equal(act.files.edited.length, 1);
  assert.equal(act.files.edited[0].rel, 'a.mjs');
  assert.equal(act.commits.length, 1);
  assert.equal(act.commits[0].sha, '1234567');

  const hc = headcount({ now: Date.parse('2026-12-04T12:00:00Z'), staleMs: 60000, budget: { max_claude_workers: 2, max_agy: 3 },
    projects: [{ name: 'norn', synced: true, runs: [
      { id: 'RUN-1', kind: 'run', state: 'running', created: '2026-12-04T11:59:30Z', data: { kind: 'agy', executor: 'agy', model: 'gemini-4-neon', lane: 'l1' } },
      { id: 'RUN-2', kind: 'run', state: 'running', created: '2026-12-04T11:59:30Z', data: { kind: 'worker', executor: 'claude', model: 'opus', lane: 'l2' } },
    ], beats: { 'RUN-1': Date.parse('2026-12-04T11:59:55Z'), 'RUN-2': Date.parse('2026-12-04T11:59:55Z') } }],
    sessions: { sample: { claude: { norn: 0, other: 1 }, codex: { norn: 0, other: 0 }, agy: { norn: 0, other: 2 } }, at: '2026-12-04T11:59:00Z' } });
  assert.equal(hc.outside.agy, 2);
  assert.match(outsideWords(hc.outside), /Claude 1, Codex 0, Antigravity 2/);
  assert.doesNotMatch(outsideWords({ claude: 1, codex: 0 }), /Antigravity/);
  const wb = workersBox(hc, { project: 'norn', order: ['norn', 'other'] });
  assert.match(wb.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /Total 2\/5 merge 0\/1 queue 0/);
  assert.equal((wb.match(/<i class="use claude"><\/i>/g) || []).length, 2, 'Total + project row each draw 1 Claude-colored slot');
  assert.equal((wb.match(/<i class="use agy"><\/i>/g) || []).length, 2, 'Total + project row each draw 1 Antigravity-colored slot');
  const wl = workersList(hc, { project: 'norn', order: ['norn', 'other'] });
  assert.match(wl, /class="chip agy">Antigravity 1\/3<\/span>/);
  assert.match(wl, /class="chip agy">agy gemini-4-neon<\/span>/);
  assert.match(wl, /class="chip claude">claude opus<\/span>/);
  // project with a Claude ceiling + running Gemini workers counts only active non-Claude pools (not idle Codex cap)
  const hcCap = headcount({ now: Date.parse('2026-12-04T12:00:00Z'), staleMs: 60000, budget: { max_claude_workers: 8, max_codex: 2, max_agy: 2 },
    projects: [{ name: 'sappers', synced: false, share: { reserve: 0, ceiling: 3 }, runs: [
      { id: 'RUN-1', kind: 'run', state: 'running', created: '2026-12-04T11:59:30Z', data: { kind: 'worker', executor: 'claude', model: 'opus', lane: 'l1' } },
      { id: 'RUN-2', kind: 'run', state: 'running', created: '2026-12-04T11:59:30Z', data: { kind: 'worker', executor: 'claude', model: 'opus', lane: 'l2' } },
      { id: 'RUN-3', kind: 'run', state: 'running', created: '2026-12-04T11:59:30Z', data: { kind: 'worker', executor: 'claude', model: 'opus', lane: 'l3' } },
      { id: 'RUN-4', kind: 'run', state: 'running', created: '2026-12-04T11:59:30Z', data: { kind: 'agy', executor: 'agy', model: 'gemini-4-neon', lane: 'l4' } },
      { id: 'RUN-5', kind: 'run', state: 'running', created: '2026-12-04T11:59:30Z', data: { kind: 'agy', executor: 'agy', model: 'gemini-4-neon', lane: 'l5' } },
    ], beats: { 'RUN-1': Date.parse('2026-12-04T11:59:55Z'), 'RUN-2': Date.parse('2026-12-04T11:59:55Z'), 'RUN-3': Date.parse('2026-12-04T11:59:55Z'), 'RUN-4': Date.parse('2026-12-04T11:59:55Z'), 'RUN-5': Date.parse('2026-12-04T11:59:55Z') } }] });
  const wbCap = workersBox(hcCap, { project: 'sappers', order: ['sappers'] });
  const rowCap = wbCap.match(/<button[^>]*id="wk-row"[\s\S]*?<\/button>/)[0];
  assert.match(rowCap.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /sappers 5\/5 max merge 0 queue 0/, 'ceiling 3 + active agy cap 2 = 5/5 (idle codex cap excluded)');
  assert.equal((rowCap.match(/<i class="use claude"><\/i>/g) || []).length, 3, '3 Claude slots in Claude color');
  assert.equal((rowCap.match(/<i class="use agy"><\/i>/g) || []).length, 2, '2 Gemini slots in Antigravity color');
  assert.equal((rowCap.match(/<i><\/i>/g) || []).length, 0, 'all 5 slots filled');
  assert.match(generatedLines({ max_claude_workers: 2, max_codex: 1, max_agy: 3 }).checkin, /3 Antigravity/);
});
