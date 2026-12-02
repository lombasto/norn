// The executor chip on the Lanes and Runs pages names a run's model by its version, whether it was launched on an alias or an id.
import test from 'node:test';
import assert from 'node:assert/strict';
import { exChip, setModelAliases } from '../engine/dash/cells.mjs';
import { BUILT_IN } from '../engine/lib/models.mjs';

test('exChip: an alias run (fable[1m]) shows its version like a pinned run (claude-opus-5-5[1m])', () => {
  setModelAliases(BUILT_IN.aliases.claude);
  const fable = BUILT_IN.aliases.claude.fable.replace(/^claude-/, '');
  assert.match(exChip('claude', 'fable[1m]', 'medium'), new RegExp(`claude ${fable}\\[1m\\] · medium`));
  assert.match(exChip('claude', 'fable', 'high'), new RegExp(`claude ${fable} · high`));
  assert.match(exChip('claude', 'claude-opus-5-5[1m]', 'xhigh'), /claude opus-5-5\[1m\] · xhigh/);
  assert.match(exChip('codex-sol', 'gpt-6.1-sol', 'medium'), /codex-sol gpt-6\.1-sol · medium/);
  setModelAliases({});
  assert.match(exChip('claude', 'fable[1m]', 'medium'), /claude fable\[1m\] · medium/);   // no catalogue: shown as given
});
