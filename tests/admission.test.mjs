// Admission at the queue door and at acquisition. Private project, no provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { buildCommand, queueRun, readiness } from '../engine/lib/runs.mjs';
import { fillQueue } from '../engine/lib/fill.mjs';
import { resolveAtFill } from '../engine/lib/launchpolicy.mjs';

function fixture() {
  const t = mkTmp('norn-admit-'), state = path.join(t, 'state', 'demo'), brief = path.join(t, 'brief.md'), file = path.join(t, 'project.json');
  fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(brief, 'mode: done\n');
  const configure = executors => fs.writeFileSync(file, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: t.replace(/\\/g, '/'), executors }));
  configure({});
  const spec = { state, brief, lane: 'work', worktree: t, executor: 'fake', model: 'opus', locksDir: path.join(t, 'locks'),
    budget_file: path.join(t, 'budget.json'), refill: { project_file: file, meta: t, explicit: {} } };
  return { state, spec, configure };
}

test('preview and fill use the current model, worker floor and enabled flag before admission', () => {
  const { state, spec, configure } = fixture();
  const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', lane: 'prior' } }).id;
  record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 1, outcome: 'limit', limit_model: 'sonnet', reset: new Date(Date.now() + 3600000).toISOString() } });
  const q = queueRun(spec).run, row = () => readiness(state)[0];
  configure({ fake: { model: 'sonnet' } });
  assert.match(row().terms.join(), /Sonnet out of quota/);
  assert.deepEqual(fillQueue(state), []);
  fs.writeFileSync(spec.budget_file, JSON.stringify({ worker_min_model: 'claude-opus-5-5' }));
  assert.equal(row().ready, true);
  assert.equal(row().model, 'claude-opus-5-5');
  configure({ fake: { enabled: false } });
  assert.match(row().terms.join(), /disabled/);
  assert.deepEqual(fillQueue(state), []);
  configure({ fake: { model: 'opus' } });
  assert.equal(row().ready, true);
  assert.equal(loadState(state).items[q].state, 'queued');
});

test('the refilled CLI command uses the new executable and arguments together', () => {
  const { spec, configure } = fixture();
  const entry = { type: 'cli', exe: 'old', model: 'test', args: ['old'], modes: { work: { access: 'write', args: [] } } };
  configure({ local: { ...entry, exe: 'new', args: ['new', '{model}'] } });
  const cmd = buildCommand(resolveAtFill({ ...spec, executor: 'local', exe: 'old', provider: entry }).spec);
  assert.deepEqual([cmd.exe, cmd.args], ['new', ['new', 'test']]);
});
