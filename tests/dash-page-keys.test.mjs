// A strip update must not mask a missing page refresh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keysOf, refetchFor } from '../engine/dash/shell.mjs';

for (const [page, files, parts] of [['records', ['records', 'runs', 'mail'], ['ledger']], ['roadmap', ['roadmap', 'runs', 'records', 'deliverables'], ['roadmap']]]) {
  const sources = [...files.map(k => ['rec', k, { file: k + '.jsonl' }]), ...parts.map(k => ['derived', k, { parts: [k] }])];
  for (const [event, key, data] of sources) test(`${page} refreshes on ${event} ${key} alone`, () => {
    const keys = keysOf(event, data);
    assert.equal(refetchFor(page, keys).page, true);
    assert.equal(refetchFor('docs', keys).page, false);
    assert.equal(refetchFor(page, keysOf('derived', { parts: ['docs'] })).page, false);
  });
}
