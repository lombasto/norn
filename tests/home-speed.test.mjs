// home-speed S1 (RM-b-82): GET /api/home inside its budget (engine/dash/budgets.json: 200 KB, p95 150 ms, no start, no log read).
// Live on 6 Dec: 224 KB, warm 0.33 s, 2 s for the first call. The fixture is the live shape at scale, SYNTHETIC: 1,500 ended runs by two
// dwarves with stored looks (each thread row carried the whole look: a quarter of the bytes), 500 check-in runs that reviewed them (the
// facts line scanned every history event once per check-in line of the ledger's tail of 400) and a ledger line each with their clauses (the expand's text: a third
// of the bytes, sent for rows that are closed), 14 open questions with bodies.
// home-speed S2: the first call under max_ms (live 1.08 s: the Now column built the whole Runs answer - lane rows, closure context with a
// realpath per lane worktree - for three fields) and no whole read of a long chat thread per answer (it is read on from its last line).
// reads: engine/dash/routes/controller.mjs, engine/dash/routes/runs.mjs, engine/lib/chat.mjs, engine/dash/home.mjs, engine/dash/index.html
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { renderThread } from '../engine/dash/home.mjs';
import { branchesFile } from '../engine/lib/branches.mjs';
import { threadFile } from '../engine/lib/chatact.mjs';
import { snap } from '../engine/lib/fsnap.mjs';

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
    const at = ck.at(-1), x = (await f.get(`${U}&part=checkin&ts=${encodeURIComponent(at.entry)}`)).data;
    assert.equal(x.entries.length, 1);
    assert.match(x.entries[0].headline, /^reviewed RUN-/); assert.equal(x.entries[0].subs.length, 12);
    const bad = await f.get(`${U}&part=checkin`); assert.equal(bad.status, 400, 'part=checkin needs its ts');
    assert.equal((await f.get(`${U}&part=nope`)).status, 400, 'an unknown part is refused');
    // the page: a row's dwarf drawn from the map; an open check-in shows its loaded text, a closed one has none to show
    const html = renderThread(d.events, { project: 'kestrel', dwarves: d.dwarves, open: new Set([at.key]), full: new Map([[at.entry, x.entries]]) });
    assert.match(html, /data-dwarf="harvald-marblekeg"><span class="dwarf-tile"/);
    const li = html.slice(html.indexOf(`data-key="${at.key}"`)); assert.match(li.slice(0, li.indexOf('</li>')), /clause11 /);
    const other = ck[0], lo = html.slice(html.indexOf(`data-key="${other.key}"`)); assert.match(lo.slice(0, lo.indexOf('</li>')), /data-ck="/, 'a closed one loads on its first open');
  } finally { await f.done(); }
});

/** S2: L lanes with a worktree each (made) and a branches.json naming them, R running worker runs on them (heartbeat, brief, notes) */
function liveLanes(f, L = 60, R = 8) {
  const S = f.pa.state, wt = i => path.join(f.root, 'wt', `l${i}`).split(path.sep).join('/'), H = 'b'.repeat(40), B0 = 'a'.repeat(40);
  for (let i = 0; i < L; i++) { fs.mkdirSync(wt(i), { recursive: true }); record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: `l${i}`, worktree: wt(i) } }, { views: false }); }
  for (let i = 0; i < R; i++) { const brief = path.join(f.root, `brief-${i}.md`), notes = path.join(wt(i), 'NOTES.md');
    fs.writeFileSync(brief, `# l${i} S1\n## Done\n1. one\n2. two\n`); fs.writeFileSync(notes, '## S1\n- [x] 1. one\n');
    const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: `l${i}`, stage: 'S1', base: B0, worktree: wt(i), brief, notes, dwarf: DW[i % 2] } }, { views: false }).id;
    fs.writeFileSync(path.join(S, 'hb', `${id}.hb`), '{}'); }
  const ref = i => ({ name: `norn/l${i}`, local: { sha: H, last: Date.now() - 3600e3 }, remote: null, ahead: 1, behind: 2, merged: false, how: null });
  fs.writeFileSync(branchesFile(S), JSON.stringify({ at: new Date().toISOString(), main: 'main', refs: Array.from({ length: L }, (_, i) => ref(i)),
    worktrees: Array.from({ length: L }, (_, i) => ({ path: wt(i), branch: `norn/l${i}`, dirty: 0, missing: false, primary: false, head: H })), prs: [], runs: {} }));
}

// The first call's time is the speed watch's max_ms (live, budgets.json), not this test's: a wall-clock bound here (TESTING T3) went red on
// the Windows runner (3.3 s, CI 47690878519) from the boot refresher's child starts that land in the same loop turns, not from the Home
test('S2: the first call after a start builds no Runs rows (no closure context: no realpath of a lane worktree) and starts no process', { timeout: 120000 }, async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), orig = fs.realpathSync.native;
  // branchesView keys each worktree path by a sync realpath: the closure context's cost, counted as dash-hotloops counts it. A request's
  // only: agents-speed S1's boot build of the Runs answer (routes/runs.mjs warmA, in the refresher's flagged snapshot) builds one at boot
  let n = 0;
  fs.realpathSync.native = function (p, ...a) { if (String(p).split('\\').join('/').includes('/wt/l') && /at branchesView /.test(new Error().stack) && !snap.getStore()?.refresher) n++; return orig.call(this, p, ...a); };
  try {
    bigHome(f); liveLanes(f);
    const d = (await f.get(U)).data;
    assert.equal(n, 0, `the Home built the closure context (${n} lane worktree realpaths)`);
    const c = (await f.get('/api/speed')).data.census?.['/api/home'] ?? {};   // a route with nothing to name has no census row
    assert.deepEqual(c.starts ?? [], [], 'no process start in the first call (the refresher\'s boot children are its own)');
    // the Now column still has what it shows: every running run with its minutes, context and hand-off step
    const now = new Map(d.side.now.map(x => [x.run, x]));
    assert.equal(now.size, 9); assert.equal(now.get('RUN-2').ctx, 32522, 'a running run\'s context from its transcript');
    assert.ok([...now.values()].every(x => x.state === 'running' && Number.isInteger(x.ran_min) && 'handoff' in x));
  } finally { fs.realpathSync.native = orig; await f.done(); }
});

test('S2: a thread of 5,000 lines is read once; a repeat GET reads none of it; an appended line is in the next answer; a shorter thread starts over', { timeout: 120000 }, async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), tf = threadFile(f.pa.state), P = fs.promises, o = { readFile: P.readFile, open: P.open, sync: fs.readFileSync, openSync: fs.openSync };
  const reads = { whole: 0, open: 0 }, mine = p => typeof p === 'string' && path.resolve(p) === path.resolve(tf);
  P.readFile = function (p, ...a) { if (mine(p)) reads.whole++; return o.readFile.call(this, p, ...a); };
  P.open = function (p, ...a) { if (mine(p)) reads.open++; return o.open.call(this, p, ...a); };
  fs.readFileSync = function (p, ...a) { if (mine(p)) reads.whole++; return o.sync.call(this, p, ...a); };
  fs.openSync = function (p, ...a) { if (mine(p)) reads.open++; return o.openSync.call(this, p, ...a); };
  const line = (i, text) => JSON.stringify({ ts: new Date(Date.now() - 3600e3 + i).toISOString(), seg: 1, kind: i % 2 ? 'text' : 'owner', text }) + '\n';
  try {
    fs.mkdirSync(path.dirname(tf), { recursive: true });
    fs.writeFileSync(tf, Array.from({ length: 5000 }, (_, i) => line(i, `said ${i} ${words(20, 'w')}`)).join(''));
    const said = d => d.events.filter(e => e.kind === 'you' || e.kind === 'controller').map(e => e.text);
    const a = (await f.get(U)).data, first = { ...reads };
    assert.ok(said(a).at(-1).startsWith('said 4999 '), 'the thread\'s last line is shown');
    assert.ok(first.whole + first.open >= 1, 'the first answer read the thread');
    for (let i = 0; i < 3; i++) await f.get(U);
    assert.deepEqual(reads, first, `a repeat GET read the thread again (first answer: ${JSON.stringify(first)}, after 3 more: ${JSON.stringify(reads)})`);
    const c = (await f.get('/api/speed')).data.census?.['/api/home'] ?? {};
    assert.deepEqual((c.log_reads ?? []).filter(x => /thread\.jsonl$/.test(x.path)), [], 'the census counts no thread read');
    fs.appendFileSync(tf, line(5000, 'fresh line'));
    assert.equal(said((await f.get(U)).data).at(-1), 'fresh line', 'the appended line is in the next answer');
    assert.equal(reads.whole, first.whole, 'the appended line came without a whole read');
    fs.writeFileSync(tf, line(1, 'a new thread'));
    assert.deepEqual(said((await f.get(U)).data), ['a new thread'], 'a shorter thread is read from its start');
  } finally { Object.assign(P, { readFile: o.readFile, open: o.open }); Object.assign(fs, { readFileSync: o.sync, openSync: o.openSync }); await f.done(); }
});

// the Runs page's answer is the one before S2 (taken on main): every part's fields, per node, as the page shows them
// Audit finding 27: report the run's resolved harness, or 'unknown' when its records cannot identify it.
const NODE = 'acts,agent,budget_min,burn30,cacheR,children,critique,ctx,ctx_hard,ctx_limit,ctx_peak,ctx_role,dod,dod_ready,dwarf,effort,ended,executor,handoff,harness,id,kind,kind_word,lane,model,outcome,priority,project,ran_min,stage,started,state,stop,tokens,tokens_src';
// runs-size S1: + dwarves in each part (its nodes name their dwarves by id). S2b: an ended row (RUN-1, in the history part and the no-part
// answer) carries what the closed row paints, the drawer's keys are GET /api/run's; a running row (RUN-2) keeps its fields. S2c: + lane_cards
// in each part (each lane's card once), no node carries lane_card
const RUN1 = 'acts,agent,children,closure,dod,dod_ready,dwarf,effort,ended,executor,handoff,id,kind,kind_word,lane,model,outcome,priority,project,stage,started,state,stop', RUN2 = [...NODE.split(','), 'pause'].sort().join(',');
const RUNS_PAGE = { live: { top: 'at,counts,dwarves,lane_cards,part,queue,tree,window', nodes: { 'RUN-2': RUN2 } }, history: { top: 'at,counts,dwarves,lane_cards,part,tree,window', nodes: { 'RUN-1': RUN1 } },
  all: { top: 'at,counts,dwarves,lane_cards,queue,tree,window', nodes: { 'RUN-1': RUN1, 'RUN-2': RUN2 } } };
test('S2: GET /api/agents answers every part with the fields it had (the Home\'s light reader took nothing from the Runs page)', async () => {
  const f = await fixture();
  try {
    for (const [part, want] of Object.entries(RUNS_PAGE)) {
      const d = (await f.get(`/api/agents${part === 'all' ? '' : `?part=${part}`}`)).data, keys = x => Object.keys(x).sort().join(',');
      assert.equal(keys(d), want.top, `${part}: the answer's fields`);
      assert.deepEqual(Object.fromEntries(d.tree.map(n => [n.id, keys(n)])), want.nodes, `${part}: each node's fields`);
      if (part !== 'history') { const n = d.tree.find(x => x.id === 'RUN-2'); assert.ok(d.lane_cards.kestrel?.[n.lane] && n.ctx === 32522, `${part}: the running run's lane card (the part's lane_cards) and context`); }
    }
  } finally { await f.done(); }
});
