// Same-session CLI finals are cumulative; the live transcript is already scoped to the new run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { spendUsd } from '../engine/lib/billing.mjs';

test('subtract the previous session total before the spend window, never from a live leg, new session or reset', () => {
  const root = mkTmp('billing-resume-'), dir = path.join(root, 'p'), transcript = path.join(dir, 'session.jsonl');
  fs.mkdirSync(dir);
  const iso = n => new Date(n * 1000).toISOString();
  const event = (n, ev, data) => fs.appendFileSync(path.join(dir, 'runs.jsonl'), JSON.stringify({ kind: 'run', id: `RUN-${n}`, ts: iso(n), ev, data }) + '\n');
  const start = (n, session_id) => event(n, 'start', { executor: 'claude', session_id, transcript, resume_of: n > 1 ? `RUN-${n - 1}` : null });
  const end = (n, cost_usd) => event(n, 'end', { cost_usd });
  const spend = (since = 0) => spendUsd(root, { since, projectsDir: dir }).usd;
  start(1, 'a'); end(1, 10); start(2, 'a');
  fs.writeFileSync(transcript, [1, 2].map(n => JSON.stringify({ type: 'assistant', timestamp: iso(n), message: {
    id: `m${n}`, model: 'claude-opus-5-5', usage: { output_tokens: 200000 } } })).join('\n') + '\n');
  assert.equal(spend(), 14);
  end(2, 14);
  assert.equal(spend(), 14);
  assert.equal(spend(2000), 4);
  start(3, 'a'); end(3, 3); start(4, 'a'); end(4, 5);
  assert.equal(spend(), 19);
  start(5, 'b'); end(5, 9);
  assert.equal(spend(), 28);
});
