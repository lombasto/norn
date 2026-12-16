// A saved run outlives its executor entry. Exercise the launcher's writes without starting a supervisor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkTmp } from './helpers/tmp.mjs';
import { startRun, queueRun } from '../engine/lib/runs.mjs';
import { loadState } from '../engine/lib/records.mjs';
import { capsOfRun, runHarness } from '../engine/lib/executors.mjs';
import { agentsTree, primeAgents, runTalked } from '../engine/lib/agents.mjs';
import { costRollup, primeUsage, usageOfRun } from '../engine/lib/cost.mjs';

function launch(executor, entry) {
  const state = mkTmp('run-harness-'), worktree = path.join(state, 'wt'), brief = path.join(state, 'brief.md'), config = path.join(state, 'project.json');
  fs.mkdirSync(worktree); fs.writeFileSync(brief, 'test');
  fs.writeFileSync(config, JSON.stringify({ executors: { [executor]: entry } }));
  const provider = JSON.parse(fs.readFileSync(config, 'utf8')).executors[executor];
  const spec = { state, locksDir: path.join(state, 'locks'), brief, worktree, executor, provider, exe: process.execPath, model: entry.model, budget: {} };
  const spawn = cp.spawn;
  cp.spawn = () => ({ pid: process.pid, unref() {} }); syncBuiltinESMExports();
  let start;
  try { start = startRun({ ...spec, lane: 'first' }); } finally { cp.spawn = spawn; syncBuiltinESMExports(); }
  const queue = queueRun({ ...spec, lane: 'second', worktree: state });
  fs.unlinkSync(config);
  const { items } = loadState(state);
  return { state, run: items[start.run], queued: items[queue.run] };
}

const api = { type: 'openai-compatible', api_key_env: 'PATH', base_url: 'https://example.invalid', model: 'local' };
const cli = { type: 'cli', exe: process.execPath, model: 'local', args: ['{mode}'], modes: { write: { access: 'write', args: [] } } };

test('saved harness: starts and queues keep their resolved adapter and own cap after removal', () => {
  const rows = [launch('acme', api), launch('codex-custom', cli)].flatMap(({ run, queued }) => [run, queued]);
  assert.deepEqual(rows.map(r => [r.state, r.data.kind, r.data.harness, runHarness(r.data), ...capsOfRun(r.data)]), [
    ['running', 'provider', 'codex', 'codex', 'max_acme'], ['queued', 'provider', 'codex', 'codex', 'max_acme'],
    ['running', 'cli', 'cli', 'cli', 'max_codex-custom'], ['queued', 'cli', 'cli', 'cli', 'max_codex-custom'],
  ]);
});

test('saved harness: acme reads the Codex rollout but bills the provider after removal', async () => {
  const { state, run } = launch('acme', api), day = path.join(state, '2026', '12', '14'), file = path.join(day, 'rollout-test-sid.jsonl');
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(run.data.log, '--------\nsession id: sid\n--------\n');
  fs.writeFileSync(file, JSON.stringify({ type: 'event_msg', timestamp: run.created, payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 42 } } } }) + '\n');
  const o = { codexDir: state, cache: new Map(), memo: new Map() };
  await primeAgents([run], o);
  assert.ok(o.cache.has(file));
  assert.equal(runTalked(run, o), true);
  const [node] = agentsTree([run], o);
  assert.deepEqual([node.harness, node.billing, node.tokens, node.burn30], ['codex', 'acme', 42, null]);
  await primeUsage([run], o);
  fs.unlinkSync(file);
  const live = usageOfRun(run, o);
  assert.deepEqual([live.family, live.harness, live.total], ['provider', 'codex', 42]);
  const ended = { ...run, state: 'exited', end: { tokens: 46 } };
  const { totals, rows } = costRollup([ended], o);
  assert.deepEqual([rows[0].harness, totals.provider.tokens, totals.codex.tokens, totals.claude.runs], ['codex', 46, 0, 0]);
});

test('saved harness: codex-custom stays a CLI, never a Claude session or Codex bill', () => {
  const { run } = launch('codex-custom', cli);
  assert.equal(runTalked(run), true);
  assert.equal(agentsTree([run])[0].tokens, '-');
  for (const state of ['running', 'exited']) assert.equal(usageOfRun({ ...run, state }).family, 'cli');
});

test('the interactive SessionStart hook identifies a Claude session without an executor', () => {
  const data = { kind: 'interactive', session_id: 'sid' };
  assert.equal(runHarness(data), 'claude');
  assert.equal(usageOfRun({ state: 'exited', data }).family, 'claude');
});

test('saved harness: old providers need adapter evidence; a reused name cannot combine their costs', () => {
  const data = Object.freeze({ kind: 'provider', executor: 'acme' }), created = new Date().toISOString();
  const old = { kind: 'run', id: 'RUN-1', data, state: 'exited', created, end: {} };
  const cx = { ...old, id: 'RUN-2', end: { codex_session: 'sid', tokens: 12 } };
  const cl = { ...old, id: 'RUN-3', end: { usage: { cache_read_input_tokens: 5 } } };
  const runs = [old, cx, cl];
  assert.equal(runHarness(data), null);
  assert.deepEqual(agentsTree(runs).map(n => n.harness).sort(), ['claude', 'codex', 'unknown']);
  const { rows, totals } = costRollup(runs);
  assert.deepEqual(rows.map(x => [x.family, x.harness, x.tokens]), [['provider', 'codex', 12], ['provider', 'claude', 5], ['provider', 'unknown', 0]]);
  assert.equal(totals.unmeasured, 1);
});

const unstamped = end => ({ kind: 'run', id: 'RUN-1', state: 'exited', created: new Date().toISOString(), data: { kind: 'provider', executor: 'acme' }, end });

test('unstamped provider: usage without cache fields supplies Claude end tokens', () => {
  const run = unstamped({ usage: { input_tokens: 100, output_tokens: 20 } });
  const [node] = agentsTree([run]);
  assert.deepEqual([runHarness(run.data, run.end), node.tokens, node.tokens_src], ['claude', 120, 'end']);
});

test('unstamped provider: usage without cache fields counts once on the provider account', () => {
  const run = unstamped({ usage: { input_tokens: 100, output_tokens: 20 } });
  const { rows: [row], totals } = costRollup([run]);
  assert.deepEqual([row.input, row.output, totals.provider.tokens, totals.claude.tokens, totals.unmeasured], [100, 20, 120, 0, 0]);
});

test('unstamped provider: a single Claude counter is evidence even at zero', () => {
  for (const key of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens']) {
    const run = unstamped({ usage: { [key]: 0 } });
    assert.equal(runHarness(run.data, run.end), 'claude', key);
    assert.equal(usageOfRun(run).total, 0, key);
  }
});

test('unstamped provider: Codex evidence wins over Claude counters', () => {
  const usage = { input_tokens: 100, output_tokens: 20 };
  for (const end of [{ usage: { ...usage, tokens: 42 } }, { usage, codex_session: 'sid', tokens: 42 }]) {
    const run = unstamped(end), [node] = agentsTree([run]), { rows: [row], totals } = costRollup([run]);
    assert.deepEqual([runHarness(run.data, end), node.tokens, row.input, totals.provider.tokens], ['codex', 42, null, 42]);
  }
});

test('unstamped provider: no usage or transcript leaves the adapter unknown and tokens unmeasured', () => {
  const run = unstamped({}), [node] = agentsTree([run]), u = usageOfRun(run);
  assert.equal(runHarness(run.data, run.end), null);
  assert.deepEqual([node.harness, node.tokens, node.tokens_src, u.harness, u.tokens, u.total], ['unknown', null, null, 'unknown', null, null]);
});
