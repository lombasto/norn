// dwarves-speed S1 (RM-b-82): GET /api/dwarves (History > Dwarves) inside its budget (engine/dash/budgets.json: no start, no log read).
// Live on 7 Dec: 918-1,491 ms warm (a 304 cost the same: the build ran before the etag), 20 KB, and 2 log reads per GET (each project's
// scope/refusals.jsonl read whole). The cost was the box scores: runstats.mjs bucketed every run by stratum again for each group and
// stat. The route now keeps its build until what it read changes (a build counter: a repeat GET makes none) and follows the refusals by
// offset. The fixture is the live shape, SYNTHETIC: 14 dwarves, a week of 1,200 ended worker runs over 4 configs, 3,000 refusal lines.
// reads: engine/dash/routes/dwarves.mjs, engine/lib/runstats.mjs, engine/dash/budgets.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { refusalsFile } from '../engine/lib/scope.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { dwarvesBuilds } from '../engine/dash/routes/dwarves.mjs';

const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const DWARVES = Array.from({ length: 12 }, (_, i) => [`dw-${i}`, `Dwarf${i} Testbeard`]), MODELS = [['claude-opus-5-5', 'high'], ['claude-opus-5-5', 'medium'], ['claude-sonnet-5-5', 'high'], ['claude-haiku-5-5', 'low']];
const OUT = ['done', 'done', 'done', 'handoff', 'stopped'], RUNS = 1200;
const crewOf = f => path.join(path.dirname(f.pa.state), 'crew', 'crew.jsonl');
const hire = (f, seq, [id, name]) => fs.appendFileSync(crewOf(f), JSON.stringify({ v: 1, seq, at: '2026-10-30T00:00:00Z', id, kind: 'dwarf', ev: 'hire', by: 'launcher', data: { name } }) + '\n');
/** a week of ended worker runs as raw event lines (as the fold reads them), each with its dwarf, config, brief, usage, $, own_diff and slop */
function week(f) {
  const S = f.pa.state, file = path.join(S, 'runs.jsonl'), seq0 = Math.max(0, ...fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).seq)), t0 = Date.now() - 7 * 86400e3, evs = [];
  DWARVES.forEach((d, i) => hire(f, 10 + i, d));
  for (let i = 0; i < RUNS; i++) {
    const id = `RUN-${5000 + i}`, t = t0 + i * 480000, [model, effort] = MODELS[i % 4], lane = `lane${i % 30}`;
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane, stage: `S${1 + (i % 3)}`, dwarf: DWARVES[(i * 7) % 12][0], model, effort,
      class: i % 5 ? 'code' : 'docs', brief_stats: { bytes: 1000 + (i % 9) * 600, items: 3, scope_globs: 2, scope_files: 1 + (i % 12), tests: true }, ...(i % 11 ? {} : { resume_of: `RUN-${4999 + i}` }) } });
    evs.push({ ts: iso(t + 400000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: OUT[(i * 3) % 5], cost_usd: 0.4 + (i % 17) / 10,
      usage: { input_tokens: 2000 + i, cache_creation_input_tokens: 40000, cache_read_input_tokens: 900000 + (i % 13) * 50000, output_tokens: 12000 + (i % 7) * 900 }, own_diff: { files: 1 + (i % 6), added: 40 + (i % 50) * 7, removed: i % 40 }, slop: { block: i % 9 ? 0 : 1, warn: i % 4, info: 1 } } });
  }
  fs.appendFileSync(file, evs.map((e, i) => JSON.stringify({ v: 1, seq: seq0 + 1 + i, ...e }) + '\n').join(''));
  // the refusals: one older line first (every run is counted, none predates the writer), then 3,000 over the week's runs
  fs.mkdirSync(path.dirname(refusalsFile(S)), { recursive: true });
  fs.writeFileSync(refusalsFile(S), [{ at: iso(t0 - 86400e3), run: 'RUN-1', lane: 'seabed', tool: 'Edit', target: 'x', rule: 'scope', why: 'outside the scope' },
    ...Array.from({ length: 3000 }, (_, i) => ({ at: iso(t0 + i * 190000), run: `RUN-${5000 + ((i * 13) % RUNS)}`, lane: 'lane1', tool: 'Edit', target: `engine/x${i}.mjs`, rule: 'scope', why: 'outside the scope', ...(i % 10 ? {} : { watch: true }) }))]
    .map(r => JSON.stringify(r) + '\n').join(''));
}
// the census of dash-async-census.test.mjs (settings-speed's copy): every sync fs call and every process start while a warmed GET is in flight
const SYNC = ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'readdirSync', 'openSync', 'readSync', 'fstatSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'renameSync', 'accessSync', 'realpathSync'];
const STARTS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
function census() {
  const seen = [], orig = new Map();
  const spy = (mod, k) => { const fn = mod[k]; orig.set(`${mod === fs ? 'fs' : 'cp'}.${k}`, [mod, k, fn]); mod[k] = function (...a) { seen.push(`${k} ${String(a[0] ?? '').slice(-80)}`); return fn.apply(this, a); }; };
  for (const k of SYNC) spy(fs, k); for (const k of STARTS) spy(cp, k);
  syncBuiltinESMExports();   // the engine's named imports see the patched forms
  return { seen, undo: () => { for (const [mod, k, fn] of orig.values()) mod[k] = fn; syncBuiltinESMExports(); } };
}
const U = '/api/dwarves?project=kestrel', B = BUDGETS.routes['/api/dwarves'];

test('GET /api/dwarves on a week of runs: no process start, no sync read and no log read in the request, a repeat GET builds nothing, warm well inside its time', { timeout: 180000 }, async () => {
  assert.ok(B, 'budgets.json has a /api/dwarves row');
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    week(f);
    const first = await fetch(f.url + U), text = await first.text();
    assert.equal(first.status, 200, text.slice(0, 300));
    const d = JSON.parse(text);
    assert.equal(d.crew.length, 14, 'the fixture\'s two dwarves and the 12 hired');
    assert.equal(d.box.dwarves.length, 13, 'a box row per dwarf with an ended run');
    assert.equal(d.box.configs.length, 5, 'the 4 configs and the fixture\'s run with none');
    assert.ok(d.box.dwarves.some(g => g.stats.scope.shown), 'SCOPE+ is counted from the refusals');
    await (await fetch(f.url + U)).arrayBuffer();
    const n = dwarvesBuilds.n, c = census(); let st; try { st = (await fetch(f.url + U)).status; } finally { c.undo(); }
    assert.equal(st, 200);
    assert.deepEqual(c.seen, [], 'no sync fs call and no process start while a warmed GET is in flight');
    assert.equal(dwarvesBuilds.n - n, 0, 'a repeat GET builds nothing');
    const v = Object.fromEntries((await f.get('/api/speed')).data.budgets.filter(b => b.route === '/api/dwarves').map(b => [b.budget.slice('/api/dwarves '.length), b.value]));
    assert.deepEqual([v.starts, v.log_reads], [0, 0], 'the watcher counts no start and no event-log read');
    const ms = [];
    for (let i = 0; i < 9; i++) { const t = performance.now(); await (await fetch(f.url + U)).arrayBuffer(); ms.push(performance.now() - t); }
    const kb = Buffer.byteLength(text) / 1024;
    assert.ok(kb <= B.kb, `${kb.toFixed(1)} KB > the budget's ${B.kb} KB`);
    ms.sort((a, b) => a - b);
    // the budget's p95 is 150 ms; this fixture answers in ~10 ms warm on the owner's machine (NOTES); a CI runner is several times slower: 4x as the bound
    assert.ok(ms[4] <= B.p95_ms * 4, `warm median ${ms[4].toFixed(0)} ms (all: ${ms.map(Math.round).join(' ')})`);
  } finally { await f.done(); }
});

test('no dwarves answer goes stale: a new refusal, an ended run, a crew hire and a running run each show in the next GET', { timeout: 180000 }, async () => {
  const f = await fixture();
  try {
    week(f);
    const S = f.pa.state, get = async (q = '') => (await f.get(U + q)).data, row = (a, id) => a.box.dwarves.find(g => g.id === id);
    const a = await get(); await get();
    fs.appendFileSync(refusalsFile(S), Array.from({ length: 40 }, () => JSON.stringify({ at: iso(Date.now()), run: 'RUN-5000', lane: 'lane0', tool: 'Write', target: 'x', rule: 'scope', why: 'outside' }) + '\n').join(''));
    const b = await get();
    assert.ok(row(b, 'dw-0').stats.scope.index < row(a, 'dw-0').stats.scope.index, `40 more refusals of dw-0's run lower its SCOPE+ (${row(a, 'dw-0').stats.scope.index} -> ${row(b, 'dw-0').stats.scope.index})`);
    const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'fresh', stage: 'S1', dwarf: 'dw-1', model: 'claude-opus-5-5', effort: 'high' } }).id;
    const r = await get(), card = (x, k) => x.crew.find(c => c.id === k);
    assert.deepEqual(card(r, 'dw-1').busy, { run: id, project: 'kestrel', lane: 'fresh' }, 'the running run shows its dwarf working');
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', cost_usd: 2 } });
    const e = await get('&dwarf=dw-1');
    assert.equal(card(e, 'dw-1').G, card(a, 'dw-1').G + 1, 'the ended run is counted');
    assert.equal(card(e, 'dw-1').busy, null, 'and its dwarf is free');
    assert.equal(e.dossier.career.rows[0].id, id, 'the newest run heads the career');
    assert.equal(e.box.runs, a.box.runs + 1);
    hire(f, 40, ['dw-new', 'Newly Hiredson']);
    assert.ok(card(await get(), 'dw-new'), 'a hire shows its card');
  } finally { await f.done(); }
});
