// home-speed S1 (RM-b-82): GET /api/home inside its budget (engine/dash/budgets.json: 200 KB, p95 150 ms, no start, no log read).
// Live on 6 Dec: 224 KB, warm 0.33 s, 2 s for the first call. The fixture is the live shape at scale, SYNTHETIC: 1,500 ended runs by two
// dwarves with stored looks (each thread row carried the whole look: a quarter of the bytes), 500 check-in runs that reviewed them (the
// facts line scanned every history event once per check-in line of the ledger's tail of 400) and a ledger line each with their clauses (the expand's text: a third
// of the bytes, sent for rows that are closed), 14 open questions with bodies.
// reads: engine/dash/routes/controller.mjs, engine/dash/home.mjs, engine/dash/index.html
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { renderThread } from '../engine/dash/home.mjs';

const LOOK = { skin: 'deep', face: 'narrow', eyes: 'amber', hair: 'white', hairstyle: 'bald', beard: 'braided', moustache: 'handlebar', headwear: 'cap', extra: 'none', clothing: 'green', armour: 'leather', belt: 'brown', boots: 'black', tool: 'lantern' };
const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'), DW = ['harvald-marblekeg', 'vondrak-torchgrip'];
const words = (n, w) => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');
/** the live shape: N ended worker runs, a check-in every 5 runs reviewing them, a ledger check-in line for the last 60; raw event lines, as the fold reads them */
function bigHome(f, N = 1500) {
  const S = f.pa.state, crew = path.join(path.dirname(S), 'crew', 'crew.jsonl');
  fs.appendFileSync(crew, DW.map((id, i) => JSON.stringify({ v: 1, seq: 3 + i, at: '2026-10-30T00:01:00Z', id, kind: 'dwarf', ev: 'look', by: 'launcher', data: { config: LOOK } }) + '\n').join(''));
  const runsF = path.join(S, 'runs.jsonl'), seq0 = Math.max(...fs.readFileSync(runsF, 'utf8').trim().split('\n').map(l => JSON.parse(l).seq)), evs = [], ledger = [];
  const t0 = Date.now() - N * 3 * 60000 - 3600e3;   // a run each 3 min, the last an hour ago
  for (let i = 0; i < N; i++) {
    const id = `RUN-${100 + i}`, t = t0 + i * 180000, lane = `lane${i % 40}`;
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', project: 'kestrel', lane, stage: 'S1', model: 'claude-opus-5-5', effort: 'high', dwarf: DW[i % 2] } });
    evs.push({ ts: iso(t + 150000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: 'done', why: `done ${lane}: ${words(18, 'w')}`, summary: words(30, 's') } });
    if (i % 3 === 2) {   // a check-in reviews the three runs before it
      const ck = `RUN-${100 + N + i}`, c = t + 160000;
      evs.push({ ts: iso(c), id: ck, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'checkin', executor: 'claude', project: 'kestrel', lane: 'checkin' } });
      for (let k = 0; k < 3; k++) evs.push({ ts: iso(c + 1000 + k), id: `RUN-${100 + i - k}`, kind: 'run', ev: 'review', by: 'checkin', run: ck, data: { refs: [] } });
      evs.push({ ts: iso(c + 70000), id: ck, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: 'done' } });
      ledger.push(`- meta ${iso(c + 60000).slice(0, 16)}Z: reviewed RUN-${98 + i}..${100 + i} (${words(40, 'h')}); ${Array.from({ length: 12 }, (_, k) => `clause${k} ${words(22, 'c')}`).join('; ')}`);
    }
  }
  evs.sort((a, b) => a.ts.localeCompare(b.ts));
  fs.appendFileSync(runsF, evs.map((e, i) => JSON.stringify({ v: 1, seq: seq0 + 1 + i, ...e }) + '\n').join(''));
  fs.writeFileSync(f.pa.ledger, ledger.join('\n') + '\n');
  for (let q = 0; q < 14; q++) record(S, { kind: 'question', ev: 'create', by: 'controller', data: { title: `question ${q} ${words(8, 't')}`, lane: `lane${q}`, body: words(60, 'b'),
    options: [{ key: 'a', text: words(10, 'a') }, { key: 'b', text: words(10, 'o') }, { key: 'c', text: words(10, 'x') }], recommend: { key: 'a', why: 'cheap' } } }, { views: false });
  return ledger.length;
}
const U = '/api/home?project=kestrel', B = BUDGETS.routes['/api/home'];

test('GET /api/home on the live shape: inside the byte budget, no process start, no sync log read, warm well inside its time', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } });
  try {
    bigHome(f);
    const first = await fetch(f.url + U), text = await first.text();
    assert.equal(first.status, 200, text.slice(0, 300));
    const d = JSON.parse(text), ms = [];
    assert.ok(d.events.length >= 250, `the thread is full (${d.events.length} rows)`);
    for (let i = 0; i < 6; i++) { const t = performance.now(); await (await fetch(f.url + U)).arrayBuffer(); ms.push(performance.now() - t); }
    const kb = Buffer.byteLength(text) / 1024;
    assert.ok(kb <= B.kb, `${kb.toFixed(0)} KB > the budget's ${B.kb} KB`);
    const sp = (await f.get('/api/speed')).data, c = sp.census?.['/api/home'] ?? {};   // a route with nothing to name has no census row
    assert.ok(sp.census, 'the speed watch counts the answers');
    assert.deepEqual(c.starts ?? [], [], 'no process start in the request');
    assert.deepEqual((c.log_reads ?? []).filter(x => /^sync /.test(x.path ?? x)), [], 'no sync log read in the request');
    ms.sort((a, b) => a - b);
    // the budget's p95 is 150 ms on the owner's machine; a CI runner is several times slower: 4x as the bound (NOTES has the local number)
    assert.ok(ms[3] <= B.p95_ms * 4, `warm median ${ms[3].toFixed(0)} ms (all: ${ms.map(Math.round).join(' ')})`);
  } finally { await f.done(); }
});

test('the thread names a dwarf by id (the answer\'s dwarves map holds each look once); a check-in row is its one line, the expand comes from part=checkin', async () => {
  const f = await fixture();
  try {
    bigHome(f, 200);
    const d = (await f.get(U)).data, runRows = d.events.filter(e => e.kind === 'run-start' || e.kind === 'run-end'), ck = d.events.filter(e => e.kind === 'checkin');
    assert.ok(runRows.length && ck.length);
    assert.ok(runRows.every(e => typeof e.dwarf === 'string' && DW.includes(e.dwarf)), 'a run row carries its dwarf\'s id');
    assert.deepEqual(Object.keys(d.dwarves).sort(), DW);
    assert.deepEqual(d.dwarves[DW[0]], { id: DW[0], name: 'Harvald Marblekeg', look: LOOK });
    assert.ok(ck.every(e => !('headline' in e) && !('subs' in e) && e.line), 'a check-in row: its facts line, not the ledger text');
    const at = ck.at(-1), x = (await f.get(`${U}&part=checkin&ts=${encodeURIComponent(at.ts)}`)).data;
    assert.equal(x.entries.length, 1);
    assert.match(x.entries[0].headline, /^reviewed RUN-/); assert.equal(x.entries[0].subs.length, 12);
    const bad = await f.get(`${U}&part=checkin`); assert.equal(bad.status, 400, 'part=checkin needs its ts');
    assert.equal((await f.get(`${U}&part=nope`)).status, 400, 'an unknown part is refused');
    // the page: a row's dwarf drawn from the map; an open check-in shows its loaded text, a closed one has none to show
    const html = renderThread(d.events, { project: 'kestrel', dwarves: d.dwarves, open: new Set([at.key]), full: new Map([[at.ts, x.entries]]) });
    assert.match(html, /data-dwarf="harvald-marblekeg"><span class="dwarf-tile"/);
    const li = html.slice(html.indexOf(`data-key="${at.key}"`)); assert.match(li.slice(0, li.indexOf('</li>')), /clause11 /);
    const other = ck[0], lo = html.slice(html.indexOf(`data-key="${other.key}"`)); assert.match(lo.slice(0, lo.indexOf('</li>')), /data-ck="/, 'a closed one loads on its first open');
  } finally { await f.done(); }
});
