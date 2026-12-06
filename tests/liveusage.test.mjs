// model-limits S3a: the weekly percentage Claude Code reports in the chat stream (engine/lib/liveusage.mjs) - the reading of a
// rate_limit_event, its one path, the freshness rule, and the chat writing it end to end (a scripted claude replays the fixture).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readingOf, readLive, writeLive, liveFile } from '../engine/lib/liveusage.mjs';
import { adapterFor } from '../engine/lib/harness/index.mjs';
import { createChat } from '../engine/lib/chat.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const FX = new URL('./fixtures/chat/claude-stream.jsonl', import.meta.url);
const rows = fs.readFileSync(FX, 'utf8').split('\n').filter(Boolean);
const EV = JSON.parse(rows[9]);   // claude-stream.jsonl:10, the real rate_limit_event
const NOW = new Date('2026-12-02T10:00:00Z');
const info = x => ({ ...EV, rate_limit_info: { ...EV.rate_limit_info, ...x } });

test('readingOf: the real seven_day event -> 52 %, the reset in UTC, now', () => {
  assert.deepEqual(readingOf(EV, NOW), { seven_day_pct: 52, resets_at_utc: new Date(1795010400 * 1000).toISOString(), at_utc: NOW.toISOString() });
});

test('readingOf: another window, a bad utilization, another event: null; unifiedWindows.seven_day when the top level is another window', () => {
  assert.equal(readingOf(info({ rateLimitType: 'five_hour', unifiedWindows: {} }), NOW), null);
  assert.equal(readingOf(info({ rateLimitType: 'five_hour', unifiedWindows: undefined }), NOW), null);
  for (const u of [undefined, '0.5', NaN, -0.1, 1.6]) assert.equal(readingOf(info({ utilization: u }), NOW), null, String(u));
  assert.equal(readingOf({ type: 'assistant' }, NOW), null);
  assert.equal(readingOf(null, NOW), null);
  const r = readingOf(info({ rateLimitType: 'five_hour', utilization: 0.9, unifiedWindows: { seven_day: { utilization: 0.781, resetsAt: 1795010400 } } }), NOW);
  assert.equal(r.seven_day_pct, 78.1);
  assert.equal(readingOf(info({ utilization: 1.2 }), NOW).seven_day_pct, 120, 'overage up to 1.5 is a reading');
});

test('liveFile: <metaRoot>/local/live-usage.json; readLive keeps the 30 min rule; writeLive never steps back in time', () => {
  const root = mkTmp('liveusage-'), f = liveFile(root);
  assert.equal(f, path.join(root, 'local', 'live-usage.json'));
  assert.equal(readLive(f), null, 'no file');
  const r = readingOf(EV, NOW);
  assert.equal(writeLive(f, r), true);
  assert.deepEqual(readLive(f, 30, NOW.getTime() + 29 * 60000), r);
  assert.equal(readLive(f, 30, NOW.getTime() + 31 * 60000), null, 'stale');
  assert.deepEqual(readLive(f, 60, NOW.getTime() + 31 * 60000), r);
  assert.equal(writeLive(f, readingOf(info({ utilization: 0.1 }), new Date(NOW.getTime() - 60000))), false, 'an older reading loses');
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).seven_day_pct, 52);
  fs.writeFileSync(f, JSON.stringify({ seven_day_pct: '52', at_utc: NOW.toISOString() }));
  assert.equal(readLive(f, 30, NOW.getTime()), null, 'not a number');
  fs.writeFileSync(f, '{torn');
  assert.equal(readLive(f), null);
});

test('chatEvents claude: the rate_limit_event is handed on as a rate event (the stream fixture has exactly one)', () => {
  const evs = rows.flatMap(l => adapterFor('claude').chatEvents(l)).filter(e => e.kind === 'rate');
  assert.deepEqual(evs, [{ kind: 'rate', event: EV }]);
});

// a scripted claude: on the first message it replays the fixture's first turn (lines 1-11, the rate_limit_event included) or, with
// NO_RATE, the same turn without it
const SCRIPT = `const rows = require('fs').readFileSync(process.argv[1], 'utf8').split('\\n').filter(Boolean).slice(0, 11).filter(r => !process.env.NO_RATE || !r.includes('rate_limit_event'));
process.stdin.once('data', () => process.stdout.write(rows.join('\\n') + '\\n')); process.stdin.on('end', () => process.exit(0));`;
const chatOn = (root, extra = {}) => {
  const state = mkTmp('liveusage-chat-', 'p'), p = { name: 'p', state, root: path.dirname(state) };
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, META_ROOT: root, ...extra };
  const spawnFn = (...a) => spawn(process.execPath, ['-e', SCRIPT, fileURLToPath(FX)], { ...a[2], windowsHide: true });   // a = exe, args, opts: only the spawn options carry over
  return createChat({ project: p, executor: 'claude', exe: '/x/claude', model: 'claude-opus-5-5', effort: 'high', idleMs: 60000, spawnFn, env });
};
const turn = chat => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no turn')), 15000); const off = chat.subscribe(l => { if (l.kind === 'turn') { clearTimeout(t); off(); res(l); } }); });

test('chat: a stream that carries the rate_limit_event leaves <META_ROOT>/local/live-usage.json at 52 % and fresh', async () => {
  const root = mkTmp('liveusage-meta-'), chat = await chatOn(root), t0 = Date.now();
  try {
    const t = turn(chat); chat.send('hi'); await t;
    const got = JSON.parse(fs.readFileSync(path.join(root, 'local', 'live-usage.json'), 'utf8'));
    assert.equal(got.seven_day_pct, 52);
    assert.ok(Date.parse(got.at_utc) >= t0 - 1000 && Date.parse(got.at_utc) <= Date.now(), 'fresh');
    assert.deepEqual(readLive(liveFile(root)), got);
  } finally { await chat.close(); }
});

test('chat: a turn with no rate_limit_event writes nothing and removes nothing', async () => {
  const root = mkTmp('liveusage-meta-'), chat = await chatOn(root, { NO_RATE: '1' }), f = liveFile(root);
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{"seven_day_pct":40,"at_utc":"2026-01-01T00:00:00.000Z"}');
  try {
    const t = turn(chat); chat.send('hi'); await t;
    assert.equal(fs.readFileSync(f, 'utf8'), '{"seven_day_pct":40,"at_utc":"2026-01-01T00:00:00.000Z"}');
  } finally { await chat.close(); }
});
