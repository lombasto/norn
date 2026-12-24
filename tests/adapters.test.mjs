// H2 adapter contract (HARNESS-DESIGN sec. 3): engine/lib/harness/{claude,codex,cli,fake}.mjs. The refactor proof is the golden
// matrix (today's command lines, byte-same); the rest is the new surface: harness on executors, normalized usage, headless
// snippets, read-only + no-tools modes, MCP attach.
// reads: tests/golden/commands/matrix.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCommand, queueSpecPath } from '../engine/lib/runs.mjs';
import { pauseRun, resumeRun } from '../engine/lib/pause.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { probeCommand } from '../engine/lib/probe.mjs';
import { ADAPTERS, adapterFor } from '../engine/lib/harness/index.mjs';
import { BASE, CASES, PROBES, MACHINE, GROK, stable } from './helpers/command-matrix.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GOLD = JSON.parse(fs.readFileSync(path.join(HERE, 'golden', 'commands', 'matrix.json'), 'utf8'));
const tmp = () => mkTmp('meta-h2-');
const at = (args, f) => args[args.indexOf(f) + 1];
const O = { ...BASE, executor: 'x' };
const G = { ...BASE, executor: 'grok', provider: GROK };   // grok = DATA (kestrel project.json, type cli) through the cli adapter

test('golden: every executor command line and probe is byte-same with the pre-adapter switch', () => {
  for (const [k, c] of Object.entries(CASES)) assert.deepEqual(stable(buildCommand({ ...BASE, ...c })), GOLD.commands[k], k);
  for (const [k, p] of Object.entries(PROBES)) { const dir = tmp(); assert.deepEqual(stable(probeCommand({ ...p, machine: MACHINE, env: { K: 'secret' }, dir }), dir), GOLD.probes[k], k); }
});

test('modes: read-only and no-tools per family; a mode a family lacks is refused', () => {
  const c = adapterFor('claude');
  assert.deepEqual(c.command({ ...O, mode: 'read-only' }), c.command({ ...O, readonly: true }));
  const nt = c.command({ ...O, mode: 'no-tools', agent: 'kestrel-implementer' }).args;
  assert.equal(at(nt, '--tools'), ''); assert.ok(nt.includes('--strict-mcp-config')); assert.ok(!nt.includes('--agent'));
  const cx = adapterFor('codex');
  assert.equal(at(cx.command({ ...O, mode: 'read-only' }).args, '-s'), 'read-only');
  assert.equal(at(cx.command(O).args, '-s'), 'workspace-write');
  const off = cx.command({ ...O, sandbox: 'off', writable_roots: ['C:/w'] }).args;   // the project turned the OS sandbox off
  assert.equal(at(off, '-s'), 'danger-full-access'); assert.ok(!off.some(a => a.startsWith('sandbox_workspace_write')), off.join(' '));
  assert.equal(at(cx.command({ ...O, mode: 'read-only', sandbox: 'off' }).args, '-s'), 'read-only');   // read-only stays read-only
  assert.throws(() => cx.command({ ...O, mode: 'no-tools' }), /codex.*no-tools/);
  const g = adapterFor('cli');
  for (const mode of ['read-only', 'no-tools']) {
    const args = g.command({ ...G, mode }).args, denied = at(args, '--disallowed-tools').split(',');
    assert.deepEqual(at(args, '--tools').split(',').filter(t => !denied.includes(t)), mode === 'no-tools' ? [] : ['read_file', 'grep', 'list_dir']);
  }
  assert.throws(() => c.command({ ...O, mode: 'sideways' }), /mode/);
});

test('MCP attach: claude by flag (strict, once), codex by -c overrides, cli / fake refuse (config / none)', () => {
  const mcp = { name: 'norn', command: 'C:/Program Files/nodejs/node.exe', args: ['C:/m/norn.mjs', 'mcp', '--profile', 'worker'] };
  const a = adapterFor('claude').command({ ...O, readonly: true, mcp }).args;
  assert.deepEqual(JSON.parse(at(a, '--mcp-config')), { mcpServers: { norn: { command: mcp.command, args: mcp.args } } });
  assert.equal(a.filter(x => x === '--strict-mcp-config').length, 1);
  const x = adapterFor('codex').command({ ...O, mcp }).args;
  assert.ok(x.includes(`mcp_servers.norn.command=${JSON.stringify(mcp.command)}`));
  assert.ok(x.includes(`mcp_servers.norn.args=${JSON.stringify(mcp.args)}`));
  assert.equal(x.at(-1), '-');
  assert.throws(() => adapterFor('cli').command({ ...G, mcp }), /norn harness install --family grok/);
  assert.throws(() => adapterFor('fake').command({ ...O, mcp }), /no MCP/);
});

test('normalized usage: { session_id, model, is_error, usage { input, cache_read, cache_write, output }, cost_usd }', () => {
  const cj = JSON.stringify({ session_id: 's1', is_error: false, total_cost_usd: 0.5, modelUsage: { 'claude-opus-5-5': {} },
    usage: { input_tokens: 10, cache_read_input_tokens: 200, cache_creation_input_tokens: 30, output_tokens: 4 } });
  assert.deepEqual(adapterFor('claude').parse(cj), { session_id: 's1', model: 'claude-opus-5-5', is_error: false,
    usage: { input: 10, cache_read: 200, cache_write: 30, output: 4 }, cost_usd: 0.5 });
  assert.deepEqual(adapterFor('fake').parse(cj), adapterFor('claude').parse(cj));
  assert.deepEqual(adapterFor('claude').parse('not json'), { session_id: null, model: null, is_error: null, usage: null, cost_usd: null });
  const log = 'OpenAI Codex\n--------\nmodel: gpt-6.1-sol\nreasoning effort: medium\nsession id: abc\n--------\nwork\ntokens used\n12,345\n';
  assert.deepEqual(adapterFor('codex').parse(log), { session_id: 'abc', model: 'gpt-6.1-sol', is_error: null,
    usage: { input: null, cache_read: null, cache_write: null, output: null, total: 12345 }, cost_usd: null });
  assert.deepEqual(adapterFor('cli').parse('plain text answer'), { session_id: null, model: null, is_error: null, usage: null, cost_usd: null });
});

test("end-record fields: claude usage + cost_usd + the resolved model when the final names one, codex tokens / model / effort / codex_session", () => {
  const d = tmp(), final = path.join(d, 'f.json'), log = path.join(d, 'l.log');
  fs.writeFileSync(final, JSON.stringify({ session_id: 's', total_cost_usd: 0.25, is_error: false, usage: { input_tokens: 1 } }));
  fs.writeFileSync(log, 'x\n--------\nmodel: gpt-6-astra\nreasoning effort: xhigh\nsession id: q9\n--------\ntokens used\n77\n');
  assert.deepEqual(adapterFor('claude').endData({ final, log }), { usage: { input_tokens: 1 }, cost_usd: 0.25 });
  assert.deepEqual(adapterFor('codex').endData({ final, log }), { tokens: 77, usage: { tokens: 77 }, model: 'gpt-6-astra', effort: 'xhigh', codex_session: 'q9' });
  assert.deepEqual(adapterFor('cli').endData({ final, log }), {});
  assert.deepEqual(adapterFor('claude').endData({ final: path.join(d, 'missing'), log }), { usage: null });
  // settings-models S6: the id the run resolved to, kept on the end record (no costUSD anywhere: the first key)
  fs.writeFileSync(final, JSON.stringify({ usage: { input_tokens: 1 }, modelUsage: { 'claude-fable-5-2[1m]': { inputTokens: 1 }, 'claude-haiku-5': { inputTokens: 2 } } }));
  const row = input => ({ usd: 0, input, cache_read: 0, cache_create: 0, output: 0, thinking: 0 });
  assert.deepEqual(adapterFor('claude').endData({ final, log }), { usage: { input_tokens: 1 }, model: 'claude-fable-5-2[1m]', models: { 'claude-fable-5-2[1m]': row(1), 'claude-haiku-5': row(2) } });
  fs.writeFileSync(final, JSON.stringify({ usage: null, modelUsage: {} }));
  assert.deepEqual(adapterFor('claude').endData({ final, log }), { usage: null }, 'an empty modelUsage names no model');
});

// usage-context S7a: the run's main model is the modelUsage entry with the largest $ (not the first key); end.models keeps every
// model's row, keyed by its canonicalModel. parse reads the same rule (one function)
test('a final whose modelUsage lists Haiku first and Opus with the larger $ records model claude-opus-5-5 and both rows', () => {
  const d = tmp(), final = path.join(d, 'f.json'), log = path.join(d, 'l.log');
  const mu = { 'claude-haiku-5-5': { inputTokens: 5, outputTokens: 40, cacheReadInputTokens: 900, cacheCreationInputTokens: 70, thinkingTokens: 12, costUSD: 0.01, canonicalModel: 'claude-haiku-5-5' },
    'claude-opus-5-5': { inputTokens: 8, outputTokens: 300, cacheReadInputTokens: 50000, cacheCreationInputTokens: 4000, thinkingTokens: 120, costUSD: 1.25, canonicalModel: 'claude-opus-5-5' } };
  fs.writeFileSync(final, JSON.stringify({ session_id: 's', total_cost_usd: 1.26, usage: { input_tokens: 13 }, modelUsage: mu }));
  assert.deepEqual(adapterFor('claude').endData({ final, log }), { usage: { input_tokens: 13 }, cost_usd: 1.26, model: 'claude-opus-5-5', models: {
    'claude-haiku-5-5': { usd: 0.01, input: 5, cache_read: 900, cache_create: 70, output: 40, thinking: 12 },
    'claude-opus-5-5': { usd: 1.25, input: 8, cache_read: 50000, cache_create: 4000, output: 300, thinking: 120 } } });
  assert.equal(adapterFor('claude').parse(fs.readFileSync(final, 'utf8')).model, 'claude-opus-5-5', 'parse names the same main model');
  // 21 December: a run on Fable whose Opus subagents cost more stood as an Opus run on every page: the main model is the one it was started on
  const main = model => adapterFor('claude').endData({ final, log, model }).model;
  assert.deepEqual(['haiku', 'claude-haiku-5-5', 'haiku[1m]', 'opus'].map(main), ['claude-haiku-5-5', 'claude-haiku-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'], 'the billed model it was started on, whatever its subagents cost');
  assert.deepEqual(['fable', 'default', null].map(main), ['claude-opus-5-5', 'claude-opus-5-5', 'claude-opus-5-5'], 'none of the billed ones: the largest $');
  // two keys of one canonical model (a window alias) add up in one row; the main model stays the key the run resolved to
  fs.writeFileSync(final, JSON.stringify({ usage: null, modelUsage: { 'claude-fable-5-2[1m]': { inputTokens: 1, costUSD: 2, canonicalModel: 'claude-fable-5-2' }, 'claude-fable-5-2': { inputTokens: 3, costUSD: 1, canonicalModel: 'claude-fable-5-2' } } }));
  assert.deepEqual(adapterFor('claude').endData({ final, log }), { usage: null, model: 'claude-fable-5-2[1m]', models: { 'claude-fable-5-2': { usd: 3, input: 4, cache_read: 0, cache_create: 0, output: 0, thinking: 0 } } });
});

test('detect: exe + version from the machine, null when the family has no exe', () => {
  assert.equal(adapterFor('claude').detect({}), null);
  const r = adapterFor('cli').detect({ ...GROK, exe: process.execPath });   // a cli entry names its own exe
  assert.equal(r.exe, process.execPath); assert.match(r.version, /^v\d+\./);
  assert.equal(adapterFor('fake').detect({}).version, 'fake');
});

test('the run prompt (oh-handoff S8): a hand-off names its Read-next list; a landing run (MERGE, resolve) is never offered the hand-off; a resume reads the list first', () => {
  const p = c => at(buildCommand({ ...BASE, executor: 'claude', ...c }).args, '-p');
  assert.match(p({}), /norn done --outcome handoff --handoff-file F \(F: .*## Read next.*path\[:from-to\] - why.*- none\)/);
  for (const stage of ['MERGE', 'resolve']) {
    assert.doesNotMatch(p({ stage }), /--outcome handoff/, stage);
    assert.match(p({ stage }), /a landing run never hands off: what you cannot finish, abort the merge and end stopped/, stage);
  }
  assert.match(p({ resumes: 1, handoffFile: '/s/H.md' }), /read its hand-off \/s\/H\.md first, then the files its Read-next list names; re-read other files only when a step needs them/);
  assert.doesNotMatch(p({ resumes: 1 }), /previous agent's hand-off/);
});

test('a first-session pause queues its hand-off without spending an automatic retry, even with an existing prompt', () => {
  const state = tmp(), brief = path.join(state, 'brief.md'), handoff = path.join(state, 'handoff.md');
  fs.writeFileSync(brief, 'The task'); fs.writeFileSync(handoff, '## Read next\n- none\n');
  const spec = { state, worktree: state, locksDir: path.join(state, 'locks'), lane: 'demo', brief, executor: 'claude', exe: 'inert',
    model: 'm', effort: 'high', resumes: 0, policy: { auto_resume_max: 2 }, budget: {}, promptText: 'Check the evidence.' };
  const run = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: spec.lane, worktree: state, brief } }).id;
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  fs.writeFileSync(path.join(state, 'runs', `${run}.spec.json`), JSON.stringify(spec));
  const { mail } = pauseRun(state, { run, by: 'owner' });
  record(state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'handoff', paused: { mail }, handoff } });
  const { next } = resumeRun(state, { run, by: 'owner' }), q = JSON.parse(fs.readFileSync(queueSpecPath(state, next), 'utf8'));
  assert.equal(loadState(state).items[run].resume.count, 0);
  assert.deepEqual([q.resumes, q.policy.auto_resume_max, q.handoffFile], [0, 2, handoff]);
  const resultDir = path.join(state, 'results', next);
  for (const executor of ['claude', 'agy', 'codex-sol', 'custom']) {
    const c = buildCommand({ ...q, resultDir, executor, ...(executor === 'custom' ? { provider: GROK } : {}) });
    const text = c.input ?? at(c.args, '-p');
    assert.ok(text.includes(spec.promptText) && text.includes(`read its hand-off ${handoff} first`), executor);
    assert.doesNotMatch(text, /AUTO-RESUME/);
    const again = buildCommand({ ...q, executor: 'claude', promptText: `${text}\nA new warning.` });
    assert.equal(at(again.args, '-p').split(handoff).length, 2);
  }
  assert.ok(at(buildCommand({ ...q, promptText: undefined }).args, '-p').includes(`read its hand-off ${handoff} first`));
});

// settings-models S4: models(o) = the command that lists a login's models without a turn; parseModels = its answer (fixtures cut from 2026-11-30)
test('models / parseModels: claude initialize (lean flags, no user message) and codex debug models (never --bundled); an unknown shape is null', () => {
  const F = path.join(HERE, 'fixtures', 'models'), cl = ADAPTERS.claude, cx = ADAPTERS.codex;
  const c = cl.models({ exe: 'C:/bin/claude.exe' });
  assert.deepEqual(c.args, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence',
    '--strict-mcp-config', '--disable-slash-commands', '--settings', '{"disableAllHooks":true}']);
  assert.deepEqual(JSON.parse(c.stdin), { type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }, 'one control request: no user message');
  assert.equal(c.timeout_ms, 20000);
  assert.deepEqual(cx.models({ exe: 'C:/bin/codex.cmd' }), { exe: 'C:/bin/codex.cmd', args: ['debug', 'models'], timeout_ms: 20000 });
  assert.throws(() => cx.probe({}), /not probed/, 'the Codex probe stays refused');
  const text = fs.readFileSync(path.join(F, 'claude-initialize.jsonl'), 'utf8'), p = cl.parseModels('{"type":"system","subtype":"hook_started"}\nnot json\n' + text);
  assert.deepEqual(p.aliases, { default: 'claude-opus-5-5', fable: 'claude-fable-5-2' });
  assert.deepEqual(p.models.find(m => m.id === 'fable'), { id: 'fable', label: 'Fable 5.2', alias_of: 'claude-fable-5-2', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], hidden: false });
  assert.deepEqual(p.models.find(m => m.id === 'claude-haiku-4-5-20251001'), { id: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5', efforts: [], hidden: false }, 'a pinned id without effort levels');
  const withAccount = text.replace('"commands":[]', '"commands":[],"account":{"email":"x@y.z"}');
  assert.ok(!JSON.stringify(cl.parseModels(withAccount)).includes('x@y.z'), 'only models is read');
  const q = cx.parseModels(fs.readFileSync(path.join(F, 'codex-debug-models.json'), 'utf8'));
  assert.deepEqual(q.models.map(m => [m.id, m.hidden, m.upgrade ?? null]), [['gpt-6.1-sol', false, null], ['gpt-6-astra', false, null], ['gpt-reserve', true, null], ['gpt-5.6-terra', false, 'gpt-6.1-terra']]);
  assert.deepEqual(q.models[0].efforts, ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  for (const bad of ['', 'garbage', '{"type":"control_response","response":{"response":{"models":{}}}}', '{"type":"control_response","response":{"response":{"models":[{"displayName":"x"}]}}}'])
    assert.equal(cl.parseModels(bad), null, bad);
  for (const bad of ['', '{}', '{"models":[]}', '{"models":[{"display_name":"x"}]}', '[1]']) assert.equal(cx.parseModels(bad), null, bad);
});
