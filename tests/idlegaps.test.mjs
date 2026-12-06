// cache-warm S1 (RM-a-118): `norn usage --idle` - what idle gaps cost a session's prompt cache, from its CLI session log
// (engine/lib/idlegaps.mjs). Synthetic logs only: a call is an owner line, an api-request line and an assistant line with its usage.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { callsOf, idleReport, formatIdle, rowOf } from '../engine/lib/idlegaps.mjs';
import { main } from '../engine/bin/norn.mjs';

after(cleanTmp);
const T0 = Date.parse('2026-11-20T08:00:00Z'), MIN = 60000;
// the table given: round prices, so a ping's $ is checked by hand and never comes from the shipped table
const PRICES = { cache_write_5m_x: 1.25, cache_write_1h_x: 2, default: 'm-x', aliases: {}, models: { 'm-x': { input: 10, output: 100, cache_read: 1 }, 'm-y': { input: 10, output: 100, cache_read: 1 } } };

/** calls [{ at (min from T0), read, write, w5?, model?, before?: extra log rows }] -> a session log's text */
function logOf(calls) {
  const rows = [];
  calls.forEach((c, i) => {
    const ts = new Date(T0 + c.at * MIN).toISOString();
    rows.push(...(c.before || []).map(r => JSON.stringify({ timestamp: ts, ...r })));
    rows.push(JSON.stringify({ type: 'user', timestamp: ts, origin: { kind: 'human' }, message: { role: 'user', content: `question ${i}` } }));
    rows.push(JSON.stringify({ type: 'api-request', timestamp: ts, querySource: 'repl_main_thread' }));
    rows.push(JSON.stringify({ type: 'assistant', timestamp: new Date(T0 + c.at * MIN + 2000).toISOString(), version: '2.1.337', message: { id: `msg_${i}`, model: c.model || 'm-x', content: [{ type: 'text', text: 'ok' }],
      usage: { input_tokens: 10, cache_read_input_tokens: c.read, cache_creation_input_tokens: c.write, output_tokens: 50, cache_creation: { ephemeral_5m_input_tokens: c.w5 || 0, ephemeral_1h_input_tokens: c.write - (c.w5 || 0) } } } }));
  });
  return rows.join('\n') + '\n';
}
// calls 4, 30, 70 and 600 minutes apart: the first two read the cache, the last two write it whole
const GAPS = [{ at: 0, read: 0, write: 100000 }, { at: 4, read: 100000, write: 1000 }, { at: 34, read: 101000, write: 500 }, { at: 104, read: 1000, write: 100500 }, { at: 704, read: 1000, write: 101000 }];
const bucket = (r, lo) => r.buckets.find(b => b.lo === lo);

test('calls 4, 30, 70 and 600 minutes apart: 2 warm and 2 cold, each with its tokens', () => {
  const { calls } = callsOf(logOf(GAPS));
  assert.deepEqual(calls.map(c => c.gap), [null, 4, 30, 70, 600], 'the gap runs from the request line, start to start');
  const r = idleReport([{ sid: 'aaaa1111-x', text: logOf(GAPS) }], { prices: PRICES, now: T0 + 704 * MIN });
  assert.deepEqual([0, 15, 65, 480].map(lo => [bucket(r, lo).calls, bucket(r, lo).cold]), [[1, 0], [1, 0], [1, 1], [1, 1]]);
  assert.deepEqual([bucket(r, 0).read, bucket(r, 0).write, bucket(r, 65).read, bucket(r, 65).write, bucket(r, 480).write], [100000, 1000, 1000, 100500, 101000]);
  assert.equal(bucket(r, 65).coldBy.owner, 1, 'he woke it');
  assert.equal(r.lifetime.over, 2); assert.equal(r.lifetime.overCold, 2); assert.equal(r.lifetime.edgeCold, 0);
  const txt = formatIdle(r);
  assert.match(txt, /65 to 120 min\s+1\s+1\s/); assert.match(txt, /8 h and more\s+1\s+1\s/); assert.match(txt, /15 to 55 min\s+1\s+0\s/);
});

test('a call after a compaction line, or after a model change, counts under its reason and never as cold', () => {
  const log = logOf([{ at: 0, read: 0, write: 100000 }, { at: 3, read: 0, write: 40000, before: [{ type: 'system', subtype: 'compact_boundary' }] }, { at: 6, read: 0, write: 41000, model: 'm-y' }]);
  const r = idleReport([{ sid: 'bbbb2222', text: log }], { prices: PRICES, now: T0 + 6 * MIN });
  assert.deepEqual(callsOf(log).calls.map(c => c.reason), [null, 'compact', 'model']);
  assert.equal(r.buckets.reduce((s, b) => s + b.cold, 0), 0, 'a rewrite for a reason is no cold return');
  assert.equal(bucket(r, 0).calls, 0, 'and left out of the gap table');
  assert.deepEqual([r.reasons.compact.calls, r.reasons.compact.write, r.reasons.model.calls, r.reasons.model.write], [1, 40000, 1, 41000]);
  assert.match(formatIdle(r), /rewrites for another reason: compact 1 calls, 0\.04 Mtok written, \$0\.80; model 1 calls, 0\.04 Mtok written, \$0\.82/);
});

test('a log with a 5-minute write shows it in the lifetime line', () => {
  const r = idleReport([{ sid: 'cccc3333', text: logOf([{ at: 0, read: 0, write: 100000 }, { at: 2, read: 100000, write: 4000, w5: 4000 }]) }], { prices: PRICES, now: T0 });
  assert.equal(r.lifetime.w5, 4000);
  assert.match(formatIdle(r), /written 0\.10 Mtok: 1 h 0\.10 Mtok \(96\.2 %\), 5 min 0\.00 Mtok/);
  const big = idleReport([{ sid: 'cccc3333', text: logOf([{ at: 0, read: 0, write: 100000, w5: 100000 }]) }], { prices: PRICES, now: T0 });
  assert.match(formatIdle(big), /written 0\.10 Mtok: 1 h 0\.00 Mtok \(0\.0 %\), 5 min 0\.10 Mtok/);
});

test('the replay at K = 1 keeps the 70-minute return warm, not the 600-minute one, and prices a ping from the table given', () => {
  const r = idleReport([{ sid: 'aaaa1111', text: logOf(GAPS) }], { prices: PRICES, now: T0 + 704 * MIN, cap: 1 }), k1 = r.replay.find(d => d.K === 1);
  assert.equal(k1.coldLeft, 1, 'the 600-minute return stays cold');
  assert.equal(k1.pings, 2, 'one ping in each gap of 50 minutes and more');
  // a ping reads the context before the gap (101,510 + its 50 output) and writes 150 output tokens
  const ping = (101560 * 1 + 150 * 100) / 1e6;
  assert.ok(Math.abs(k1.pingUsd - 2 * ping) < 1e-9, `${k1.pingUsd}`);
  assert.ok(Math.abs(k1.saved - (100500 * 2 * 10 - 100500 * 1) / 1e6) < 1e-9, 'saved: the 70-minute write less a read of it');
  assert.equal(r.replay.find(d => d.K === 0).coldLeft, 2);
  assert.ok(rowOf(PRICES, 'claude-opus-5-5') === PRICES.models['m-x'], 'a model the table lacks takes its default');
  assert.match(formatIdle(r), /\n1\*\s+2\s+1\s/, 'the cap row is marked');
});

function cliFixture() {
  const st = mkTmp('meta-idle-'), base = path.dirname(path.dirname(st)), cfg = path.join(base, 'claude'), dir = path.join(cfg, 'projects', 'C--work-x');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'aaaa1111-2222-3333-4444-555566667777.jsonl'), logOf(GAPS));
  return { st, env: { ...process.env, META_ROOT: path.dirname(st), CLAUDE_CONFIG_DIR: cfg } };
}

test('norn usage --idle --session <id> prints the table and exits 0; an unknown session exits 2 with one line', () => {
  const { st, env } = cliFixture(), o = [], e = [];
  assert.equal(main(['usage', '--idle', '--session', 'aaaa1111', '--state', st, '--now', new Date(T0 + 704 * MIN).toISOString()], env, s => o.push(s), s => e.push(s)), 0, e.join('\n'));
  assert.match(o.join('\n'), /## B\. Cache read and write/); assert.match(o.join('\n'), /65 to 120 min\s+1\s+1\s/); assert.match(o.join('\n'), /\n4\*\s/);
  const j = [];
  assert.equal(main(['usage', '--idle', '--json', '--session', 'aaaa1111-2222-3333-4444-555566667777', '--state', st, '--cap', '2'], env, s => j.push(s), () => {}), 0);
  assert.equal(JSON.parse(j.join('')).opts.cap, 2);
  const e2 = [];
  assert.equal(main(['usage', '--idle', '--session', 'ffff9999', '--state', st], env, () => {}, s => e2.push(s)), 2);
  assert.equal(e2.length, 1); assert.match(e2[0], /no session log ffff9999/);
  assert.equal(main(['usage', '--session', 'aaaa1111', '--state', st], env, () => {}, () => {}), 2, '--session without --idle');
  assert.equal(main(['usage', '--idle', '--cap', '0', '--state', st], env, () => {}, () => {}), 2, 'a cap under 1');
});

test('norn usage --idle without --session reads the project chat thread: the logs of its segments', () => {
  const { st, env } = cliFixture(), o = [];
  assert.equal(main(['usage', '--idle', '--state', st], env, s => o.push(s), () => {}), 0);
  assert.match(o.join('\n'), /no chat session with a log yet \(0 segments/);
  fs.mkdirSync(path.join(st, 'chat'), { recursive: true });
  fs.writeFileSync(path.join(st, 'chat', 'thread.jsonl'), [{ kind: 'segment', n: 1, session_id: 'aaaa1111-2222-3333-4444-555566667777', why: 'first' }, { kind: 'segment', n: 2, session_id: 'never-began', why: 'first' }].map(l => JSON.stringify(l)).join('\n') + '\n');
  const o2 = [];
  assert.equal(main(['usage', '--idle', '--state', st], env, s => o2.push(s), () => {}), 0);
  assert.match(o2.join('\n'), /1 sessions, 5 API calls/); assert.match(o2.join('\n'), /aaaa1111 /);
});
