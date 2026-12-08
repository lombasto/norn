// model-limits S3a: the weekly percentage Claude Code reports in the chat stream (engine/lib/liveusage.mjs) - the reading of a
// rate_limit_event, its one path, the freshness rule, and the chat writing it end to end (a scripted claude replays the fixture).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { syncBuiltinESMExports } from 'node:module';
import { readingOf, readLive, writeLive, liveFile, liveNow, liveOf } from '../engine/lib/liveusage.mjs';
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

test('liveFile: <metaRoot>/local/live-usage.json; readLive keeps the 30 min rule; writeLive never steps back in time', async () => {
  const root = mkTmp('liveusage-'), f = liveFile(root);
  assert.equal(f, path.join(root, 'local', 'live-usage.json'));
  assert.equal(readLive(f), null, 'no file');
  const r = readingOf(EV, NOW);
  assert.equal(await writeLive(f, r), true);
  assert.deepEqual(readLive(f, 30, NOW.getTime() + 29 * 60000), r);
  assert.equal(readLive(f, 30, NOW.getTime() + 31 * 60000), null, 'stale');
  assert.deepEqual(readLive(f, 60, NOW.getTime() + 31 * 60000), r);
  assert.equal(await writeLive(f, readingOf(info({ utilization: 0.1 }), new Date(NOW.getTime() - 60000))), false, 'an older reading loses');
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).seven_day_pct, 52);
  fs.writeFileSync(f, JSON.stringify({ seven_day_pct: '52', at_utc: NOW.toISOString() }));
  assert.equal(readLive(f, 30, NOW.getTime()), null, 'not a number');
  fs.writeFileSync(f, '{torn');
  assert.equal(readLive(f), null);
});

// model-limits S3b: the readers' one choice - o.live (a reading or null) when given, else the fresh file under metaRoot(o.env)
// model-limits S3c: liveNow is the readers' one choice - no engine module outside liveusage.mjs picks the file and its age itself
test('readLive: no engine module but liveusage.mjs imports it (the readers take liveNow / liveOf)', () => {
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []);
  const eng = fileURLToPath(new URL('../engine', import.meta.url));
  const users = walk(eng).filter(f => path.basename(f) !== 'liveusage.mjs' && /import\s*\{[^}]*\breadLive\b[^}]*\}\s*from\s*'[^']*liveusage\.mjs'/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(users.map(f => path.relative(eng, f)), []);
});

test('liveNow: o.live wins (null = no reading); else the file under META_ROOT while under 30 min old; liveOf is readLive on a text', () => {
  const root = mkTmp('liveusage-now-'), r = readingOf(EV, NOW), env = { META_ROOT: root }, t = NOW.getTime();
  fs.mkdirSync(path.join(root, 'local'), { recursive: true }); fs.writeFileSync(liveFile(root), JSON.stringify(r));
  assert.deepEqual(liveNow({ env }, t + 60000), r);
  assert.equal(liveNow({ env }, t + 31 * 60000), null, 'stale');
  assert.equal(liveNow({ env, live: null }, t), null, 'o.live null: none, the file unread');
  assert.deepEqual(liveNow({ env: { META_ROOT: mkTmp('liveusage-none-') }, live: r }, t), r);
  assert.equal(liveNow({ env: { META_ROOT: mkTmp('liveusage-none-') } }, t), null, 'no file');
  assert.deepEqual(liveOf(JSON.stringify(r), 30, t), r);
  for (const bad of ['null', '{torn', '', JSON.stringify({ ...r, seven_day_pct: '52' })]) assert.equal(liveOf(bad, 30, t), null, bad);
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
    const got = await landed(liveFile(root));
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

// dash-speed S8: the reading is written on fs.promises - the chat runs on the dashboard's thread. Every sync fs call on a path under
// <META_ROOT>/local while the turn runs is counted (main: readFileSync, mkdirSync, writeFileSync, renameSync)
const SYNC = ['readFileSync', 'statSync', 'existsSync', 'readdirSync', 'openSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'renameSync', 'rmSync'];
const syncCalls = async (dir, fn) => {
  const seen = [], orig = Object.fromEntries(SYNC.map(k => [k, fs[k]])), under = a => typeof a === 'string' && path.resolve(a).startsWith(path.resolve(dir));
  for (const k of SYNC) fs[k] = function (...a) { if (under(a[0])) seen.push(k); return orig[k].apply(this, a); };
  syncBuiltinESMExports();   // the engine's named imports see the patched forms
  try { await fn(); return seen; } finally { Object.assign(fs, orig); syncBuiltinESMExports(); }
};
const landed = async (f, ms = 10000) => { for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 20))) { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch (e) { if (Date.now() > end) throw e; } } };

test('chat: a rate event writes live-usage.json with no sync fs call', async () => {
  const root = mkTmp('liveusage-meta-'), chat = await chatOn(root);
  try {
    const seen = await syncCalls(path.join(root, 'local'), async () => { const t = turn(chat); chat.send('hi'); await t; await landed(liveFile(root)); });
    assert.deepEqual(seen, []);
    assert.equal((await landed(liveFile(root))).seven_day_pct, 52);
  } finally { await chat.close(); }
});

test('writeLive: two rate events in one tick leave the newer reading, either order, with no sync fs call', async () => {
  const root = mkTmp('liveusage-'), f = liveFile(root), older = readingOf(info({ utilization: 0.4 }), new Date(NOW.getTime() - 60000)), newer = readingOf(EV, NOW);
  let got;
  const seen = await syncCalls(root, async () => { got = await Promise.all([writeLive(f, newer), writeLive(f, older)]); });
  assert.deepEqual([seen, got], [[], [true, false]]);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).seven_day_pct, 52, 'newer first: the older one loses');
  const later = readingOf(info({ utilization: 0.6 }), new Date(NOW.getTime() + 60000));
  assert.deepEqual(await Promise.all([writeLive(f, older), writeLive(f, later)]), [false, true]);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).seven_day_pct, 60, 'the newer one written second wins');
  assert.deepEqual(fs.readdirSync(root + '/local'), ['live-usage.json'], 'no tmp file left');
});
