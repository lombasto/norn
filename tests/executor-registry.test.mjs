// The same executor from discovery to the adapter command and the caps report. No CLI is started.
// reads: engine/presets/*.json, engine/presets/models/built-in.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { cycles } from '../engine/lib/codegraph.mjs';
import { BUILTIN, capsOfRun, executorInfo, runHarness } from '../engine/lib/executors.mjs';
import { adapterFor, capsMatrix, capsOf, chatExecutors, checkinBar, checkinExecutors } from '../engine/lib/harness/index.mjs';
import { knownExecutors, knownModels } from '../engine/lib/launchargs.mjs';
import { launchExe, launchParts, rowFor } from '../engine/lib/launchpolicy.mjs';
import { defaultModel } from '../engine/lib/models.mjs';
import { expandPresets } from '../engine/lib/presets.mjs';
import { plan } from '../engine/lib/setup.mjs';

const project = expandPresets({ policy: { launch: { default: 'lean' } }, executors: {
  relay: { type: 'openai-compatible', model: 'custom', base_url: 'https://example.invalid', api_key_env: 'RELAY_KEY' },
  scout: { preset: 'grok', model: 'local', exe: process.execPath, effort: 'low', caps: { fork: false } },
} });
const machine = { claude: { exe: 'cl' }, codex: { exe: 'cx' } };
const matrix = () => capsMatrix({ project, detect: x => x.exe === process.execPath ? x.exe : null, version: () => ({ version: '1' }) });
function launch(executor, budget = {}) {
  const entry = project.executors[executor], info = executorInfo(executor, entry), adapter = adapterFor(info.harness);
  const parts = launchParts({ project, executor, budget, lane: 'one' }), exe = launchExe(executor, parts.provider, machine);
  assert.ok(knownExecutors(project).includes(executor));
  assert.equal(parts.refusal, null);
  assert.equal(parts.profile.name, 'lean');
  assert.equal(parts.model, defaultModel(executor, { project, budget }).model);
  assert.deepEqual(capsOfRun({ executor }), info.caps);
  const row = matrix().find(r => r.name === executor);
  assert.equal(row.family, info.harness);
  const cmd = adapter.command({ ...parts, executor, exe, brief: 'brief.md', worktree: 'wt', final: 'final', session_id: 'sid' });
  assert.ok(cmd.args.includes(parts.model));
  return { parts, adapter, row, cmd };
}

test('the model catalogue has no static import cycle through the registry, adapters or presets', () => {
  // Walk the worktree, not a graph cached at HEAD: two branches can close a cycle only when merged.
  const files = new Set(['engine/lib/models.mjs']), edges = [];
  for (const from of files) {
    const text = fs.readFileSync(new URL(`../${from}`, import.meta.url), 'utf8');
    for (const [, spec] of text.matchAll(/^\s*(?:import|export)\s+(?:[^;]*?\bfrom\s*)?['"](\.\.?\/[^'"]+\.mjs)['"]/gm)) {
      const to = path.posix.join(path.posix.dirname(from), spec);
      files.add(to); edges.push({ from, to, kind: 'import' });
    }
  }
  assert.deepEqual(cycles({ edges }).cycles, []);
});

test('built-in: worker budget, lean flags, controller and capability report agree', () => {
  const { parts, row, cmd } = launch('claude', { claude_model: 'sonnet', claude_effort: 'high' });
  assert.deepEqual([parts.model, parts.effort, cmd.exe, cmd.parse], ['sonnet', 'high', 'cl', 'claude']);
  assert.ok(cmd.args.includes('--setting-sources'));
  assert.deepEqual([row.kind, row.chat, checkinBar('claude')], ['builtin', 'stream', null]);
  assert.ok(chatExecutors(project).some(x => x.name === 'claude'));
});

test('typed API: own model on the machine CLI, no profile switches, check-in or chat', () => {
  const { parts, row, adapter, cmd } = launch('relay', { codex_sol_effort: 'high' });
  assert.deepEqual([parts.model, parts.effort, cmd.exe, cmd.parse], ['custom', 'medium', 'cx', 'codex']);
  assert.ok(cmd.args.includes('model_provider="relay"'));
  assert.deepEqual(adapter.profileArgs(parts.profile), []);
  assert.ok(adapter.profileGap);
  assert.deepEqual([row.kind, row.chat, row.detected], ['project', 'none', null]);
  assert.ok(checkinBar('relay', parts.provider));
  assert.ok(!chatExecutors(project).some(x => x.name === 'relay'));
});

test('listed preset: detection, template, modes, exit watch and cap override survive expansion', () => {
  const { parts, row, adapter, cmd } = launch('scout');
  assert.deepEqual([parts.model, parts.effort, cmd.exe, cmd.parse], ['local', 'low', process.execPath, 'none']);
  assert.ok(cmd.args.includes('brief.md') && cmd.args.includes('250') && cmd.args.includes('low'));
  assert.equal(parts.provider.exit_after_s, 600);
  assert.deepEqual(adapter.profileArgs(parts.profile), []);
  assert.ok(adapter.profileGap);
  assert.deepEqual([row.kind, row.detected, row.version, row.fork, row.chat], ['project', true, '1', false, 'turns']);
  assert.ok(matrix().some(r => r.name === 'grok' && r.kind === 'preset' && r.listed && r.fork));
  assert.ok(checkinBar('scout', parts.provider));
  // S11: the preset grok has a chat block (caps.chat turns), so it is listed; at chat_tools none the seat holds it unless Settings > Chat raw shell is on
  assert.deepEqual(chatExecutors(project).filter(x => x.name === 'scout').map(x => [x.style, capsOf('scout', project.executors.scout).chat_tools]), [['turns', 'none']]);
});

test('one new built-in definition inherits its family, model line, routing, setup pack and controller limits', t => {
  BUILTIN.orbit = { ...BUILTIN['codex-sol'], caps: ['max_codex', 'max_orbit'] };
  t.after(() => { delete BUILTIN.orbit; });
  const { parts, row, cmd } = launch('orbit');
  assert.deepEqual([parts.model, parts.effort, cmd.exe, row.family], ['gpt-6.1-sol', 'medium', 'cx', 'codex']);
  assert.ok(knownModels('orbit').includes(parts.model));
  const route = model => rowFor({ executors: { review: { executor: 'orbit', model, effort: 'high' } } }, 'review', 'orbit');
  assert.deepEqual(route(parts.model), { model: parts.model, effort: 'high' });
  assert.equal(route('gpt-6-astra'), null);
  assert.ok(checkinExecutors().some(x => x.name === 'orbit'));
  assert.ok(!chatExecutors(project).some(x => x.name === 'orbit'));
  const meta = mkTmp('registry-'), roles = path.join(meta, 'roles');
  fs.mkdirSync(roles); fs.writeFileSync(path.join(roles, 'role.md'), 'worker');
  fs.mkdirSync(path.join(meta, 'local'));
  const packs = max_orbit => {
    fs.writeFileSync(path.join(meta, 'local', 'budget.json'), JSON.stringify({ max_sol: 0, max_astra: 0, max_orbit }));
    return plan({ meta, state: meta, install: { roles } }, machine).items.map(i => path.basename(i.target));
  };
  assert.deepEqual(packs(1), ['role.codex.md']);
  assert.deepEqual(packs(0), []);
});

test('an executor name prefix cannot turn a CLI run into an account run', () => {
  assert.equal(runHarness({ kind: 'cli', executor: 'codex-local' }), 'cli');
  assert.equal(runHarness({ kind: 'provider', executor: 'codex-local' }), null);
});
