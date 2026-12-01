// The live-cost price table (engine/presets/prices/claude.json) against Anthropic's published pricing (RM-b-13): what usageUsd computes
// for the cases the table got wrong or did not model (5.1 cache reads, the Haiku 5.5 prompt tier, fast mode), and the table's invariants
// so a later edit cannot drift. Pure: no temp dir, no dashboard. The numbers themselves live in the table, not here a second time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { priceOf, usageUsd, PRICES } from '../engine/lib/livecost.mjs';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} != ${b}`);
const M = 1e6;

test('5.1 cache reads are $0.25 per million; 5 and 5.2 stay apart by the longest prefix', () => {
  const r = { cache_read_input_tokens: M };
  near(usageUsd(r, 'claude-fable-5-1'), 0.25, 'fable 5.1');
  near(usageUsd(r, 'claude-mythos-5-1'), 0.25, 'mythos 5.1');
  near(usageUsd(r, 'claude-fable-5'), 1, 'fable 5');
  near(usageUsd(r, 'claude-fable-5-2'), 0.2, 'fable 5.2');
});

test('Haiku 5.5: a prompt of 100,000 tokens is the lower tier, 100,001 the higher one, cache writes included', () => {
  const lo = { input_tokens: 50000, cache_read_input_tokens: 40000, cache_creation_input_tokens: 10000, output_tokens: 1000 };
  near(usageUsd(lo, 'claude-haiku-5-5'), (50000 * 0.1 + 40000 * 0.01 + 10000 * 0.1 * 2 + 1000 * 0.5) / M, 'exactly 100,000');
  const hi = { input_tokens: 50001, cache_read_input_tokens: 40000, cache_creation_input_tokens: 10000, cache_creation: { ephemeral_5m_input_tokens: 4000 }, output_tokens: 1000 };
  // over: input 0.5, output 2.5, cache read 0.05, 5-minute write 0.625, 1-hour write 1
  near(usageUsd(hi, 'claude-haiku-5-5'), (50001 * 0.5 + 40000 * 0.05 + 4000 * 0.625 + 6000 * 1 + 1000 * 2.5) / M, '100,001');
  near(usageUsd({ input_tokens: 200000 }, 'claude-haiku-4-5'), 200000 * 1 / M, 'a row without a tier keeps its price');
});

test('fast mode: twice the price on Fable 5.2 (cache read and write too); a row without a fast price and speed "standard" change nothing', () => {
  const u = { input_tokens: 1000, output_tokens: 2000, cache_read_input_tokens: 100000, cache_creation_input_tokens: 10000, cache_creation: { ephemeral_5m_input_tokens: 3000 } };
  const std = usageUsd(u, 'claude-fable-5-2');
  near(usageUsd({ ...u, speed: 'fast' }, 'claude-fable-5-2'), 2 * std, 'fable 5.2 fast');
  near(usageUsd({ cache_read_input_tokens: M, speed: 'fast' }, 'claude-fable-5-2'), 0.4, 'fast cache read = cache_read x fast.input / input');
  near(usageUsd({ ...u, speed: 'fast' }, 'claude-sonnet-5-5'), usageUsd(u, 'claude-sonnet-5-5'), 'no fast price');
  near(usageUsd({ ...u, speed: 'standard' }, 'claude-fable-5-2'), std, 'standard');
  assert.equal(priceOf('claude-opus-5-5').fast.input, 8, 'priceOf carries the row fields');
});

test('the table\'s shape: positive prices, published cache-read multipliers, output = 5 x input, retired ids gone, source recorded', () => {
  const ok = (row, where, keys = ['input', 'output', 'cache_read']) => {
    for (const k of keys) assert.ok(Number.isFinite(row[k]) && row[k] > 0, `${where} ${k}`);
    near(row.output / row.input, 5, `${where} output/input`);
    if ('cache_read' in row) assert.ok([0.025, 0.05, 0.1].some(x => Math.abs(row.cache_read / row.input - x) < 1e-9), `${where} cache_read/input ${row.cache_read / row.input}`);
  };
  for (const [id, row] of Object.entries(PRICES.models)) {
    ok(row, `${id} row`);
    if (row.over) { assert.ok(row.over.prompt_tokens > 0, `${id} over.prompt_tokens`); ok(row.over, `${id} over`); }
    if (row.fast) ok(row.fast, `${id} fast`, ['input', 'output']);
  }
  for (const id of ['claude-3-7-sonnet-20250219', 'claude-3-5-haiku-20241022']) assert.equal(priceOf(id).model, PRICES.default, id);
  assert.match(PRICES.verified, /^\d{4}-\d{2}-\d{2}\b/);
  assert.ok(PRICES.verified.includes('https://platform.claude.com/docs/en/about-claude/pricing'), PRICES.verified);
});
