// code-tokens S6: the counter checked against the runs' own counts (engine/lib/tokencheck.mjs, `norn tokens check`). Transcripts are
// built in a mkTmp folder from assistant lines with known usage and tool results of known text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { turnsOf, checkOf, refit } from '../engine/lib/tokencheck.mjs';
import { tokensOf, classCounts } from '../engine/lib/tokens.mjs';
import { record } from '../engine/lib/records.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
test.after(cleanTmp);

const OPUS = 'claude-opus-5-5';
const TEXT = 'abc\n'.repeat(500);   // 500 x (3 x 0.2323 + 0.816 + 1.6578) = 1585.35 -> 1586
let n = 0;
const call = (ctx, out, model = OPUS, more = {}) => ({ type: 'assistant', ...more, message: { id: 'msg' + n++, model, content: [], usage: { input_tokens: 100, cache_creation_input_tokens: 400, cache_read_input_tokens: ctx - 500, output_tokens: out } } });
const result = (text, more = {}) => ({ type: 'user', ...more, message: { content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text }] }] } });
const write = (dir, lines) => { const f = path.join(dir, 'x' + n++ + '.jsonl'); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); return f; };

test('a turn: truth = context(B) - context(A) - output(A), est and counts of the appended text', () => {
  const d = mkTmp(), a = call(10000, 200);
  const f = write(d, [a, { ...a, message: { ...a.message, usage: { ...a.message.usage, output_tokens: 300 } } }, result(TEXT), call(12000, 50)]);   // one message on two lines: its output the larger
  assert.deepEqual(turnsOf(f), [{ model: OPUS, truth: 12000 - 10000 - 300, est: 1586, counts: classCounts(TEXT) }]);
  assert.equal(tokensOf(TEXT), 1586);
  assert.deepEqual(turnsOf(path.join(d, 'none.jsonl')), []);
});

test('each of the five conditions drops a turn; sidechain lines are not the main chain', () => {
  const d = mkTmp(), ok = [call(10000, 200), result(TEXT), call(12000, 50)];
  assert.equal(turnsOf(write(d, ok)).length, 1);
  assert.equal(turnsOf(write(d, [call(10000, 200), result('abc\n'.repeat(400)), call(12000, 50)])).length, 0);   // appended 1,268 < 1,500
  assert.equal(turnsOf(write(d, [call(10000, 1501), result(TEXT), call(13500, 50)])).length, 0);                 // A wrote more than 1,500
  assert.equal(turnsOf(write(d, [call(10000, 200), result(TEXT), { type: 'attachment', attachment: { content: 'x' } }, call(12000, 50)])).length, 0);
  assert.equal(turnsOf(write(d, [call(10000, 200), result(TEXT), call(9000, 50)])).length, 0);                    // B's context smaller (a compaction)
  assert.equal(turnsOf(write(d, [call(10000, 200), result(TEXT), call(12000, 50, 'claude-fable-5-2')])).length, 0);
  const side = [call(10000, 200), call(99999, 5000, OPUS, { isSidechain: true }), result(TEXT), result(TEXT, { isSidechain: true }), call(12000, 50)];
  assert.deepEqual(turnsOf(write(d, side)).map(t => t.truth), [1800]);
});

test('the error table: per model and over all, total, median and 90th centile', () => {
  const t = (model, est, truth) => ({ model, est, truth, counts: {} });
  const c = checkOf([t('a', 110, 100), t('a', 90, 100), t('a', 103, 100), t('b', 200, 200)]);
  assert.deepEqual(Object.keys(c.models), ['a', 'b']);
  assert.equal(c.models.a.turns, 3); assert.ok(Math.abs(c.models.a.total - 3 / 300) < 1e-12);
  assert.ok(Math.abs(c.models.a.median - 0.1) < 1e-12); assert.ok(Math.abs(c.models.a.p90 - 0.1) < 1e-12);
  assert.ok(Math.abs(c.all.median - 0.065) < 1e-12);   // |err| 0, 0.03, 0.1, 0.1: the mean of the middle two
  assert.equal(c.all.drift, null); assert.equal(c.verdict, null);   // fewer than 200 turns: no verdict
});

test('a transcript whose usage is 1.3 times the estimate drifts; refit recovers the weights that built a set', () => {
  const d = mkTmp(), lines = [];
  let ctx = 10000;
  lines.push(call(ctx, 100));
  for (let i = 0; i < 210; i++) { const text = TEXT + 'x'.repeat(i); lines.push(result(text)); ctx += 100 + Math.round(1.3 * tokensOf(text)); lines.push(call(ctx, 100)); }
  const turns = turnsOf(write(d, lines)), c = checkOf(turns);
  assert.equal(turns.length, 210);
  assert.ok(Math.abs(c.all.total + 0.3 / 1.3) < 0.01); assert.equal(c.all.drift, true); assert.equal(c.verdict, 'drift');
  const hold = checkOf(turns.map(t => ({ ...t, truth: t.est })));
  assert.equal(hold.verdict, 'hold'); assert.equal(hold.all.median, 0);
  const W = { letters: 0.3, words: 0.7, digits: 0.9, punct: 0.8, newlines: 1.5, blanks: 0.05 }, rnd = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
  const set = Array.from({ length: 300 }, () => { const k = { letters: 0, words: 0, digits: 0, punct: 0, newlines: 0, blanks: 0, other: 0 }; for (const c of Object.keys(W)) k[c] = Math.floor(rnd() * 2000); return { model: OPUS, counts: k, est: 0, truth: Object.keys(W).reduce((v, c) => v + k[c] * W[c], 0) }; });
  const w = refit(set);
  assert.deepEqual(Object.keys(w), Object.keys(W));   // `other` was never seen: left out
  for (const c of Object.keys(W)) assert.ok(Math.abs(w[c] - W[c]) < 1e-6, c);
  const neg = set.map(t => ({ ...t, truth: t.truth - 0.2 * t.counts.blanks * (1 + rnd()) }));   // blanks pulled below 0: dropped, the rest refit
  assert.equal(refit(neg).blanks, undefined);
});

test('norn tokens check: the table and the verdict from a run\'s transcript; too few turns, no verdict; it writes nothing', () => {
  const state = mkTmp(), base = path.dirname(path.dirname(state)), f = write(base, [call(10000, 200), result(TEXT), call(12000, 50)]);
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', transcript: f } });
  const list = d => fs.readdirSync(d, { recursive: true }).sort(), before = list(base), stat = fs.statSync(f).mtimeMs;
  const env = { ...process.env, META_ROOT: base, CLAUDE_CONFIG_DIR: base, META_STATE: '', META_PROJECT: '' };
  const r = spawnSync(process.execPath, [META, 'tokens', 'check', '--state', state], { encoding: 'utf8', env, windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^1 transcripts of the last 14 days, 1 turns/);
  assert.match(r.stdout, /claude-opus-5-5\s+1\s+-11\.9 %\s+11\.9 %\s+11\.9 %/);   // 1586 against 1800
  assert.match(r.stdout, /the sample is too small for a verdict: 1 turns, 200 wanted/);
  assert.deepEqual(list(base), before); assert.equal(fs.statSync(f).mtimeMs, stat);
  const j = JSON.parse(spawnSync(process.execPath, [META, 'tokens', 'check', '--state', state, '--json'], { encoding: 'utf8', env, windowsHide: true }).stdout);
  assert.equal(j.verdict, null); assert.equal(j.all.truth, 1800); assert.equal(j.refit, null);
  const bad = spawnSync(process.execPath, [META, 'tokens', 'nope'], { encoding: 'utf8', env, windowsHide: true });
  assert.equal(bad.status, 2); assert.match(bad.stderr, /usage: norn tokens check/);
});
