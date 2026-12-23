// settings-speed S1 (RM-b-82): GET /api/settings (the Settings page) inside its budget (engine/dash/budgets.json: no start, no log read).
// Live on 6 Dec: 174 KB, 1.46 s warm. The cost was Settings > Sync's Homes rows: the Ledger page's syncBlocks ran three git children
// (for-each-ref, ls-tree, cat-file) on each answer, for a claims block Settings never shows; then the routing card walked every run.
// The fixture is the live shape at scale, SYNTHETIC: a synced project (home a, home b's copy, the fetch's sync-fetch.json) with 3,000
// ended runs over the work classes and a few hundred settings decisions.
// reads: engine/dash/routes/settings.mjs, engine/dash/pages/settings.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';

const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const STAGES = ['S1', 'S2', 'PLAN', 'REVIEW', 'DIAG', 'DOCS', 'MERGE'], MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
/** n ended worker runs as raw event lines (as the fold reads them) appended to the project's runs log; a start 3 min apart */
function ended(S, n) {
  const file = path.join(S, 'runs.jsonl'), seq0 = Math.max(0, ...fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).seq)), t0 = Date.now() - n * 180000 - 3600e3, evs = [];
  for (let i = 0; i < n; i++) {
    const id = `RUN-${1000 + i}`, t = t0 + i * 180000, lane = `lane${i % 40}`;
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: i % 50 ? 'claude' : 'codex-sol', lane, stage: STAGES[i % 7], model: MODELS[i % 3] } });
    evs.push({ ts: iso(t + 150000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: 'done', why: `done ${lane}`, model: MODELS[i % 3] } });
  }
  fs.appendFileSync(file, evs.map((e, i) => JSON.stringify({ v: 1, seq: seq0 + 1 + i, ...e }) + '\n').join(''));
}
/** machine.json's ledger block (Settings > Sync reads the file, as dash-sync.test writes it) and the fetch's own file (sync.mjs
 *  fetchHomes): the other homes' tips' push times, written after each fetch */
function fetched(f, homes) {
  fs.writeFileSync(path.join(f.root, 'local', 'machine.json'), JSON.stringify({ home: f.root, ledger: { dir: f.ledgerDir, state_root: path.dirname(f.pa.state), remote: 'file:///nowhere-synthetic', home_id: 'a' } }, null, 2) + '\n');
  fs.mkdirSync(f.ledgerDir, { recursive: true });
  fs.writeFileSync(path.join(f.ledgerDir, 'sync-fetch.json'), JSON.stringify({ fetched_at: new Date().toISOString(), fetch_error: null, failed_at: null, gone: [], pushed_at: Object.fromEntries(homes.map(h => [h, iso(Date.now() - 600e3)])) }));
}
function big(f) {
  const S = f.pa.state;
  ended(S, 3000);
  for (let i = 0; i < 300; i++) record(S, { kind: 'decision', ev: 'create', by: 'dashboard', data: i % 3 ? { lane: 'settings', question: 'capacity', choice: `kestrel reserve ${i} -> ${i + 1}`, why: 'saved from Settings > Capacity', from: { 'project_workers.kestrel.reserve_claude_workers': i }, to: { 'project_workers.kestrel.reserve_claude_workers': i + 1 } }
    : { lane: 'settings', question: 'caps profile', choice: 'Heavy (balanced)', why: 'saved from Settings', profile: 'heavy', cost: 'balanced', values: { max_claude_workers: 4 }, own: [] } }, { views: false });
  fetched(f, ['b']);
}
// the census of dash-async-census.test.mjs, in this file: every sync fs call and every process start while a warmed GET is in flight
const SYNC = ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'readdirSync', 'openSync', 'readSync', 'fstatSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'renameSync', 'accessSync', 'realpathSync'];
const STARTS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
function census() {
  const seen = [], orig = new Map();
  const spy = (mod, k) => { const fn = mod[k]; orig.set(`${mod === fs ? 'fs' : 'cp'}.${k}`, [mod, k, fn]); mod[k] = function (...a) { seen.push(`${k} ${String(a[0] ?? '').slice(-80)}`); return fn.apply(this, a); }; };
  for (const k of SYNC) spy(fs, k); for (const k of STARTS) spy(cp, k);
  syncBuiltinESMExports();   // the engine's named imports see the patched forms
  return { seen, undo: () => { for (const [mod, k, fn] of orig.values()) mod[k] = fn; syncBuiltinESMExports(); } };
}
const U = '/api/settings?project=kestrel', B = BUDGETS.routes['/api/settings'];

test('GET /api/settings on the live shape: inside the byte budget, no process start and no sync read in the request, warm well inside its time', async () => {
  assert.ok(B, 'budgets.json has a /api/settings row');
  const f = await fixture({ synced: true, dash: { speedEvalMs: 0 } });
  try {
    big(f);
    const first = await fetch(f.url + U), text = await first.text();
    assert.equal(first.status, 200, text.slice(0, 300));
    const d = JSON.parse(text);
    assert.equal(d.sync.home, 'a');
    assert.deepEqual(d.sync.homes.map(h => h.home), ['b'], 'Settings > Sync lists the other home the fetch saw');
    assert.ok(Date.parse(d.sync.homes[0].newest_at) <= Date.now(), 'with the copy\'s newest record time (the page counts the lag)');
    assert.ok(Object.values(d.routing_runs).some(r => r.n === 20), 'the routing card counts the last 20 runs of a class');
    await (await fetch(f.url + U)).arrayBuffer();
    const c = census(); let st; try { st = (await fetch(f.url + U)).status; } finally { c.undo(); }
    assert.equal(st, 200);
    assert.deepEqual(c.seen, [], 'no sync fs call and no process start while a warmed GET is in flight');
    const ms = [];
    for (let i = 0; i < 9; i++) { const t = performance.now(); await (await fetch(f.url + U)).arrayBuffer(); ms.push(performance.now() - t); }
    const kb = Buffer.byteLength(text) / 1024;
    assert.ok(kb <= B.kb, `${kb.toFixed(1)} KB > the budget's ${B.kb} KB`);
    ms.sort((a, b) => a - b);
    // the budget's p95 is 150 ms on the owner's machine (this fixture: 20-30 ms warm there, NOTES); a CI runner is several times slower: 4x as the bound
    assert.ok(ms[4] <= B.p95_ms * 4, `warm median ${ms[4].toFixed(0)} ms (all: ${ms.map(Math.round).join(' ')})`);
  } finally { await f.done(); }
});

test('no settings answer goes stale after a write: a save, an ended run, a capacity change, a caps profile and a fetch each show in the next GET', async () => {
  const f = await fixture({ synced: true });
  try {
    const S = f.pa.state, get = async () => (await f.get(U)).data;
    const a = await get(); await get();   // warm: what the answer keeps is kept now (machine.json comes last: the save path loads it whole)
    const save = await f.post('/api/settings', { project: 'kestrel', version: a.version, changes: { max_claude_workers: 4 } });
    assert.equal(save.status, 200, JSON.stringify(save.data));
    const s = await get();
    assert.notEqual(s.version, a.version, 'the save\'s new version');
    assert.equal(s.settings.find(x => x.key === 'max_claude_workers').value, 4, 'the saved value');
    assert.equal(s.capacity.cap, 4, 'the capacity card\'s cap');
    const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S3', class: 'docs', model: 'claude-haiku-5-5' } }).id;
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', model: 'claude-haiku-5-5' } });
    const r = await get();
    assert.equal(r.routing_runs.docs.n, a.routing_runs.docs.n + 1, 'the ended docs run is counted');
    assert.ok(r.routing_runs.docs.runs.some(x => /haiku/i.test(JSON.stringify(x))), JSON.stringify(r.routing_runs.docs));
    const cap = await f.post('/api/settings', { project: 'kestrel', version: r.version, changes: { 'project_workers.kestrel.reserve_claude_workers': 1 } });
    assert.equal(cap.status, 200, JSON.stringify(cap.data));
    const u = await get();
    assert.equal(u.capacity_undo?.id, cap.data.capacity, 'the capacity change offers its Undo');
    assert.equal(u.capacity.rows.find(x => x.project === 'kestrel').reserved, 1);
    record(S, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'settings', question: 'caps profile', choice: 'Heavy (balanced)', why: 'saved from Settings', profile: 'heavy', cost: 'balanced', values: {}, own: [] } });
    assert.equal((await get()).profile_now.name, 'heavy', 'the profile in force');
    fetched(f, ['b']);
    assert.deepEqual((await get()).sync.homes.map(h => h.home), ['b'], 'the ledger on: the home the fetch saw');
    fetched(f, ['b', 'c']);
    assert.deepEqual((await get()).sync.homes.map(h => h.home), ['b', 'c'], 'the home the next fetch saw');
    fs.writeFileSync(f.rules, 'D. new <!-- policy:checkin -->\r\nold <!-- policy:iteration -->\r\nsee <!-- policy:executors --> above\r\nE. <!-- policy:context.controller -->\r\n');
    assert.deepEqual((await get()).targets.find(t => t.file === f.rules).markers, ['checkin', 'context.controller'], 'a policy target edited by hand: the lines a Save rewrites, not one whose marker the policy no longer writes or one with a marker inside it');
  } finally { await f.done(); }
});
