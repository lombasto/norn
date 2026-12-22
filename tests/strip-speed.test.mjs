// strip-speed S1 (RM-b-82): GET /api/strip (the header: every page asks it, every poke repaints it) inside its budget
// (engine/dash/budgets.json: 8 KB, p95 50 ms, no start, no log read). Live on 6 Dec: warm 90-317 ms. The costs were the other home's run
// copy folded whole on each answer (6.6 MB on home b), every run of each project walked (and copied, for the pause) several times an
// answer, and the ledger config (an OS host-name call) asked three times. The fixture is the live shape at scale, SYNTHETIC: 3,000 ended
// runs of the project and 4,000 ended runs in home b's copy, a few at work in each.
// reads: engine/dash/routes/shell.mjs, engine/lib/headcount.mjs, engine/dash/routes/context.mjs, engine/dash/routes/settings.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { headcount, kindOf } from '../engine/lib/headcount.mjs';
import { setupBuilds } from '../engine/dash/routes/context.mjs';

const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
/** n ended worker runs as raw event lines (as the fold reads them) appended to a runs log, ids `RUN-<pre><i>`; a start 3 min apart */
function ended(file, n, pre) {
  const seq0 = Math.max(0, ...fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).seq)), t0 = Date.now() - n * 180000 - 3600e3, evs = [];
  for (let i = 0; i < n; i++) {
    const id = `RUN-${pre}${1000 + i}`, t = t0 + i * 180000, lane = `lane${i % 40}`;
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: i % 50 ? 'claude' : 'codex-sol', lane, stage: i % 7 ? 'S1' : 'MERGE', model: 'claude-opus-5-5' } });
    evs.push({ ts: iso(t + 150000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: 'done', why: `done ${lane}`, summary: 'the work' } });
  }
  fs.appendFileSync(file, evs.map((e, i) => JSON.stringify({ v: 1, seq: seq0 + 1 + i, ...e }) + '\n').join(''));
}
/** one more run event appended to home b's copy, as a fetch writes it */
function copyEv(f, e) {
  const file = path.join(f.pa.state, 'homes', 'b', 'copy', 'runs.jsonl'), seq = Math.max(...fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l).seq)) + 1;
  fs.appendFileSync(file, JSON.stringify({ v: 1, seq, ts: iso(Date.now()), run: null, ...e }) + '\n');
}
function big(f) {
  ended(path.join(f.pa.state, 'runs.jsonl'), 3000, '');
  ended(path.join(f.pa.state, 'homes', 'b', 'copy', 'runs.jsonl'), 4000, 'b-');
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
const U = '/api/strip?project=kestrel', B = BUDGETS.routes['/api/strip'];

test('GET /api/strip on the live shape: inside the byte budget, no process start and no sync read in the request, warm well inside its time', async () => {
  const f = await fixture({ synced: true, dash: { speedEvalMs: 0 } });
  try {
    big(f);
    const first = await fetch(f.url + U), text = await first.text();
    assert.equal(first.status, 200, text.slice(0, 300));
    const d = JSON.parse(text);
    assert.equal(d.headcount.homes.find(h => h.home === 'b')?.running.workers, 1, 'home b\'s one running run is counted (RUN-b-1)');
    await (await fetch(f.url + U)).arrayBuffer();
    const c = census(); let st; try { st = (await fetch(f.url + U)).status; } finally { c.undo(); }
    assert.equal(st, 200);
    assert.deepEqual(c.seen, [], 'no sync fs call and no process start while a warmed GET is in flight');
    const ms = [];
    for (let i = 0; i < 9; i++) { const t = performance.now(); await (await fetch(f.url + U)).arrayBuffer(); ms.push(performance.now() - t); }
    const kb = Buffer.byteLength(text) / 1024;
    assert.ok(kb <= B.kb, `${kb.toFixed(1)} KB > the budget's ${B.kb} KB`);
    ms.sort((a, b) => a - b);
    // the budget's p95 is 50 ms on the owner's machine (this fixture: about 20 ms warm there, NOTES); a CI runner is several times slower: 4x as the bound
    assert.ok(ms[4] <= B.p95_ms * 4, `warm median ${ms[4].toFixed(0)} ms (all: ${ms.map(Math.round).join(' ')})`);
  } finally { await f.done(); }
});

test('no strip answer goes stale after a write: a question, a queued run, a landed merge and a run in home b\'s copy each show in the next GET', async () => {
  const f = await fixture({ synced: true });
  try {
    big(f);
    const S = f.pa.state, get = async () => (await f.get(U)).data;
    const a = await get(); await get();   // warm: the counts and the copies are kept now
    record(S, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'a new question', lane: 'gen' } });
    const q = await get();
    assert.equal(q.strip.questions, a.strip.questions + 1, 'the new open question');
    assert.equal(q.needs_you, a.needs_you + 1, 'the needs-you count');
    record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S2' } });
    const r = await get();
    assert.equal(r.strip.queued, a.strip.queued + 1, 'the queued run (the strip)');
    assert.equal(r.headcount.norn.queued, a.headcount.norn.queued + 1, 'the queued run (the head count)');
    const m = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'MERGE' } }).id;
    const live = await get();
    assert.equal(live.headcount.norn.merge.n, a.headcount.norn.merge.n + 1, 'the running merge (a fresh run: its created time is its beat)');
    assert.equal(live.running, a.running + 1, 'n running counts it too');
    record(S, { kind: 'run', ev: 'end', id: m, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    const l = await get();
    assert.equal(l.headcount.norn.merge.n, a.headcount.norn.merge.n, 'it no longer runs');
    const d = record(S, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/gen', lane: 'gen', tip: 'abc1234', run: m, delivers: 'gen' } }).id;
    record(S, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', pr: 7, url: 'https://github.com/o/r/pull/7', merged_at: new Date().toISOString() } });
    assert.equal((await get()).strip.landed_today, a.strip.landed_today + 1, 'its merge landed today');
    copyEv(f, { id: 'RUN-b-9001', kind: 'run', ev: 'start', to: 'running', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'slop', stage: 'S1' } });
    const b = await get(), hb = h => h.headcount.homes.find(x => x.home === 'b');
    assert.equal(hb(b).running.workers, hb(a).running.workers + 1, 'the run home b\'s fetched copy added');
    copyEv(f, { id: 'RUN-b-9001', kind: 'run', ev: 'end', to: 'exited', by: 'launcher', data: { exit: 0, outcome: 'done' } });
    assert.equal(hb(await get()).running.workers, hb(a).running.workers, 'and its end');
  } finally { await f.done(); }
});

// dash-speed S11g: the strip's setup gaps (context.mjs setupOf) are built once per their inputs, not on every answer (3-4 ms of each live
// warm strip); each input still shows in the next answer
test('a repeat strip builds setupOf 0 times; a settings save, a roadmap item and a new rules file each show in the next GET', async () => {
  const f = await fixture();
  try {
    const get = async () => (await f.get(U)).data.setup;
    const a = await get(); await get();
    const n = setupBuilds.n, b = await get();
    assert.equal(setupBuilds.n - n, 0, 'a repeat GET builds setupOf 0 times');
    assert.deepEqual(b, a);
    const version = (await f.get('/api/settings?project=kestrel')).data.version, saved = await f.post('/api/settings', { project: 'kestrel', version, changes: { max_claude_workers: 3 } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const s = await get();
    assert.ok(setupBuilds.n > n, 'the save built it again (the counter is the strip\'s own)');
    assert.notEqual(s.version, a.version, 'the save\'s settings version');
    assert.equal(s.caps.max_claude_workers, 3, 'the saved cap');
    assert.equal((await f.post('/api/roadmap/add', { project: 'kestrel', title: 'S11g theme', kind: 'theme' })).status, 200);
    assert.equal((await get()).roadmap, a.roadmap + 1, 'the new open roadmap item');
    fs.writeFileSync(path.join(f.pa.root, 'AGENTS.md'), '# rules\n');
    const r = await get();
    assert.ok(r.agent_files.includes('AGENTS.md') && r.rules_from.includes('AGENTS.md') && r.rules, `the new rules file: ${JSON.stringify(r.rules_from)}`);
    const m = setupBuilds.n; await get();
    assert.equal(setupBuilds.n - m, 0, 'kept again after');
  } finally { await f.done(); }
});

test('headcount over the runs at work and the named own executors answers as over every run', () => {
  const run = (id, state, data) => ({ id, kind: 'run', state, created: iso(Date.now() - 60000), data: { kind: 'worker', ...data } });
  const runs = [run('RUN-1', 'exited', { executor: 'gemini' }), run('RUN-2', 'running', { executor: 'claude', stage: 'S1' }), run('RUN-3', 'queued', { executor: 'claude', stage: 'S1' }),
    run('RUN-4', 'exited', { executor: 'claude' }), run('RUN-5', 'running', { executor: 'grok' }), run('RUN-6', 'exited', { executor: 'codex-sol' })];
  const at = runs.filter(r => r.state === 'running' || r.state === 'queued'), executors = [...new Set(runs.filter(r => kindOf(r.data) === 'own').map(r => r.data.executor))];
  const base = { now: Date.now(), staleMs: 600000, budget: { max_claude_workers: 3, max_gemini: 1 }, homes: [], sync: null, sessions: null, me: null };
  const all = headcount({ ...base, projects: [{ name: 'p', runs, beats: {}, share: null, pause: null, synced: false }] });
  const kept = headcount({ ...base, projects: [{ name: 'p', runs: at, executors, beats: {}, share: null, pause: null, synced: false }] });
  assert.deepEqual({ ...kept, at: null }, { ...all, at: null });
  assert.deepEqual(all.norn.own.map(o => o.name), ['gemini', 'grok'], 'an own executor with no run at work is still listed');
});

// AS4-r2: the strip's questions count leaves out an unshaped question (a run's ruling with no options, under 24 h) as the Inbox does
test('AS4-r2 (a) the strip\'s questions: an unshaped and a shaped question count 1; a reply with options makes it 2; an unshaped one 25 h old counts', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, n = async () => (await f.get(U)).data.strip.questions, ask = { run: 'RUN-5', kind: 'ruling' }, two = [{ key: 'a', text: 'oak' }, { key: 'b', text: 'pine' }];
    const q = (options, ago = 0) => record(S, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'gen: Which wood for the shelf?', lane: 'gen', options, ask } }, { now: () => new Date(Date.now() - ago) }).id;
    const base = await n(), id = q([]); q(two);
    assert.equal(await n(), base + 1, 'the shaped one only');
    record(S, { kind: 'question', ev: 'reply', id, by: 'checkin', data: { text: 'shaped', options: two, recommend: { key: 'a', why: 'it lasts' } } });
    assert.equal(await n(), base + 2, 'shaped by a reply');
    q([], 25 * 3600e3); assert.equal(await n(), base + 3, 'never hidden past 24 h');
  } finally { await f.done(); }
});
