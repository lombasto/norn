// H2 adapter contract (HARNESS-DESIGN sec. 3): engine/lib/harness/{claude,codex,cli,fake}.mjs. The refactor proof is the golden
// matrix (today's command lines, byte-same); the rest is the new surface: harness on executors, normalized usage, headless
// snippets, read-only + no-tools modes, MCP attach, the checkin_executor Settings row.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCommand } from '../engine/lib/runs.mjs';
import { probeCommand } from '../engine/lib/probe.mjs';
import { BUILTIN } from '../engine/lib/executors.mjs';
import { ADAPTERS, adapterFor } from '../engine/lib/harness/index.mjs';
import { settingsFor, withDefaults } from '../engine/lib/policy.mjs';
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
  const gro = at(g.command({ ...G, mode: 'read-only' }).args, '--disallowed-tools').split(',');
  const gnt = at(g.command({ ...G, mode: 'no-tools' }).args, '--disallowed-tools').split(',');
  assert.ok(!gro.includes('read_file') && gnt.includes('read_file') && gnt.includes('grep') && gnt.includes('write'));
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

// CHECKIN-V2 piece 4 (H7 trial): the check-in executors = the built-ins whose adapter attaches MCP (caps.mcp); a non-claude
// check-in runs only under checkin_executor_trial and falls back to claude on a non-DONE tick (recorded: fallback_of)
test('Settings: checkin_executor lists the MCP-capable built-ins (claude, codex-*; not fake); checkin_executor_trial off', () => {
  const rows = Object.fromEntries(settingsFor().map(s => [s.key, s]));
  assert.deepEqual([...rows.checkin_executor.options].sort(), ['claude', 'codex-astra', 'codex-sol']);
  for (const n of rows.checkin_executor.options) assert.notEqual(ADAPTERS[BUILTIN[n].harness].caps.mcp, 'none', n);
  assert.equal(rows.checkin_executor_trial.type, 'bool'); assert.equal(rows.checkin_executor_trial.recommended, 'off');
  assert.equal(withDefaults({}).checkin_executor_trial, false);
});

test('checkinExecutor: claude by default; another executor only under the trial (codex model, meta MCP checkin profile, claude fallback)', async () => {
  const { checkinExecutor } = await import('../engine/lib/tick.mjs');
  // the state dir is absolute ON THIS HOST (checkinExecutor path.resolve()s it; C:/s/... is cwd-relative on Linux)
  const abs = p => path.resolve(p).replace(/\\/g, '/'), ST = abs('/s/state');
  const machine = { claude: { exe: 'claude.exe' }, codex: { exe: 'codex.exe' } }, p = { name: 'demo', file: 'C:/p/project.json', state: ST + '/demo', ledger: 'C:/l/progress.md', briefs_dir: 'C:/b' };
  const B = { checkin_model: 'claude-opus-5-5', checkin_effort: 'medium' };
  assert.deepEqual(checkinExecutor({ B, machine, p }), { executor: 'claude', exe: 'claude.exe', model: 'claude-opus-5-5', effort: 'medium' });
  assert.match(checkinExecutor({ B: { ...B, checkin_executor: 'codex-astra' }, machine, p }).error, /checkin_executor_trial/);
  assert.match(checkinExecutor({ B: { ...B, checkin_executor: 'fake', checkin_executor_trial: true }, machine, p }).error, /not a check-in executor/);
  const c = checkinExecutor({ B: { ...B, checkin_executor: 'codex-astra', checkin_executor_trial: true }, machine, p });
  assert.equal(c.executor, 'codex-astra'); assert.equal(c.trial, 'codex-astra'); assert.equal(c.exe, 'codex.exe');
  assert.equal(c.model, 'gpt-6-astra'); assert.equal(c.effort, 'medium');
  assert.equal(c.mcp.name, 'norn'); assert.deepEqual(c.mcp.args.slice(-4), ['--project', 'C:/p/project.json', '--profile', 'checkin']);
  assert.ok(c.writable_roots.includes(ST), 'records + locks under the state root');
  assert.deepEqual(c.fallback, { executor: 'claude', exe: 'claude.exe', model: 'claude-opus-5-5', effort: 'medium' });
  assert.equal(checkinExecutor({ B: { ...B, checkin_executor: 'codex-sol', checkin_executor_trial: true }, machine, p }).model, 'gpt-6.1-sol');
  assert.match(checkinExecutor({ B: { ...B, checkin_executor: 'codex-sol', checkin_executor_trial: true }, machine: { claude: machine.claude }, p }).error, /no codex executable/);
  const d = checkinExecutor({ B: { ...B, checkin_executor: 'codex-sol', checkin_executor_trial: true }, machine, p, dry: true });
  assert.equal(d.executor, 'fake'); assert.equal(d.trial, 'codex-sol'); assert.equal(d.mcp, undefined, 'fake attaches no MCP'); assert.equal(d.fallback.executor, 'fake');
});

test('the run prompt (oh-handoff S8): a hand-off names its Read-next list; a landing run (MERGE, resolve) is never offered the hand-off; a resume reads the list first', () => {
  const p = c => at(buildCommand({ ...BASE, executor: 'claude', ...c }).args, '-p');
  assert.match(p({}), /norn done --outcome handoff --handoff-file F \(F: .*## Read next.*path\[:from-to\] - why.*- none\)/);
  for (const stage of ['MERGE', 'resolve']) {
    assert.doesNotMatch(p({ stage }), /--outcome handoff/, stage);
    assert.match(p({ stage }), /a landing run never hands off: what you cannot finish, abort the merge and end stopped/, stage);
  }
  assert.match(p({ resumes: 1, handoffFile: '/s/H.md' }), /read its hand-off \/s\/H\.md first, then the files its Read-next list names; re-read other files only when a step needs them/);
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
