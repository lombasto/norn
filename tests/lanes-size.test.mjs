// lanes-size S1 (RM-b-82, the dash-speed plan's S9): GET /api/lanes under its budgets.json row (200 KB). Live on 7 Dec norn's answer was
// 487.7 KB (127 rows) and the archived one 649.8 KB (246 rows): every row carried its dwarf's whole look, again on each of its run beads,
// its lane card (a second copy of its driver, line and facts), the lane record's data, its state's facts beside the row's own said, and
// its driver's sources. A row now carries what the closed row paints; a dwarf is sent once per answer (dwarves), the driver and the output
// come with the lane's details (GET /api/lane). The fixture is home b's live shape, SYNTHETIC: 225 lanes (145 archived), 1,000 runs by 12
// dwarves with a look each, 20 roadmap items naming the lanes, a brief per run.
// lanes-size S2: GET /api/deliverables (live 7 Dec: 468 KB, 498 rows: 230 of this home's from the deliverables child, 268 home a's copies)
// and GET /api/branches (198 KB, 278 rows) under their budgets.json rows. The deliverables list is read by no page: the drawer opens one
// deliverable, and now asks for that one (&id=); the list keeps who, where and how far each one is. A branch row is what the Branches /
// Worktrees table paints: no tip, merged flag, live run id, drop ruling or worktree head (the table says them in its why), no empty key.
// reads: engine/dash/routes/lanes.mjs, engine/dash/pages/lanes.mjs, engine/dash/ui.mjs, engine/dash/index.html, engine/lib/lanes.mjs, engine/lib/purpose.mjs
// reads: engine/lib/branches.mjs, engine/lib/deliverables.mjs, engine/dash/budgets.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneWorld } from '../engine/lib/lanestate.mjs';
import { branchesFile, projectBranches } from '../engine/lib/branches.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { loadTab, renderTab, renderDeliverable } from '../engine/dash/ui.mjs';

const LANES = 225, ARCH = 145, RUNS = 1000, DWARVES = 12, ITEMS = 20, KB = 200;
const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'), long = (w, n) => `${w}: ${Array.from({ length: n }, (_, i) => `word${i}`).join(' ')}`;
const LOOK = { skin: 'fair', face: 'broad', eyes: 'grey', hair: 'blond', hairstyle: 'long', beard: 'full', moustache: 'walrus', headwear: 'horned', extra: 'earring', clothing: 'purple', armour: 'none', belt: 'red', boots: 'brown', tool: 'none' };
/** home b's shape at scale on the fixture's kestrel: lanes, the crew, roadmap items naming the lanes, runs with briefs, ended done or stopped */
function shape(f) {
  const S = f.pa.state, R = e => record(S, e, { views: false }), crew = path.join(path.dirname(S), 'crew', 'crew.jsonl'), briefs = path.join(S, 'briefs'), now = Date.now();
  const dw = i => `dwarf-${i}-son-of-somebody`;
  fs.appendFileSync(crew, Array.from({ length: DWARVES }, (_, i) => [{ ev: 'hire', data: { name: `Dwarf ${i} son of Somebody` } }, { ev: 'look', data: { roll: i, config: LOOK } }]).flat()
    .map((e, k) => JSON.stringify({ v: 1, seq: 100 + k, at: '2026-11-01T00:00:00Z', id: dw(Math.floor(k / 2)), kind: 'dwarf', by: 'launcher', ...e }) + '\n').join(''));
  const th = R({ kind: 'item', ev: 'create', by: 'owner', data: { title: 'Dashboard', kind: 'theme' } }).id;
  for (let i = 0; i < ITEMS; i++) R({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'item', parent: th, title: long(`item ${i}`, 12), links: Array.from({ length: LANES }, (_, l) => l).filter(l => l % ITEMS === i).map(l => `lane:lane-${l}`) } });
  for (let l = 0; l < LANES; l++) R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: `lane-${l}`, worktree: `${f.root}/wt/lane-${l}`.split('\\').join('/'), branch: `norn/b/lane-${l}`, notes: `${S}/notes/lane-${l}/NOTES.md`.split('\\').join('/') } });
  fs.mkdirSync(briefs, { recursive: true });
  const runsF = path.join(S, 'runs.jsonl'), seq0 = Math.max(...fs.readFileSync(runsF, 'utf8').trim().split('\n').map(x => JSON.parse(x).seq)), evs = [], t0 = now - RUNS * 600000;
  for (let n = 0; n < RUNS; n++) {
    const id = `RUN-${100 + n}`, lane = `lane-${n % LANES}`, t = t0 + n * 600000, brief = path.join(briefs, `task-${lane}-S${n}-brief.md`).split('\\').join('/');
    fs.writeFileSync(brief, `# ${long(`${lane} S${n}`, 8)}\n## Checklist\n1. one\n`);
    evs.push({ ts: iso(t), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane, stage: `S${n % 5}`, model: 'claude-opus-5-5', effort: 'high', brief, dwarf: dw(n % DWARVES) } });
    evs.push({ ts: iso(t + 300000), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: n % 4 ? 'done' : 'stopped', why: long('ended', 6) } });
  }
  fs.appendFileSync(runsF, evs.map((e, i) => JSON.stringify({ v: 1, seq: seq0 + 1 + i, ...e }) + '\n').join(''));
  for (let l = 0; l < ARCH; l++) R({ kind: 'lane', ev: 'archive', id: `L:lane-${l}`, by: 'owner', data: { override: 'old work' } });
}
const kb = s => Buffer.byteLength(JSON.stringify(s)) / 1024;

test('GET /api/lanes on home b\'s live shape answers at most 200 KB, the archived answer at most its share; the page lists the same rows, groups and counts', { timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    shape(f);
    const get = async p => (await f.get(p)).data, d = await get('/api/lanes?project=kestrel'), a = await get('/api/lanes?project=kestrel&archived=1');
    const open = d.lanes.filter(l => /^lane-/.test(l.name)).length, gone = a.lanes.filter(l => /^lane-/.test(l.name)).length;
    assert.deepEqual([open, gone, d.archived_n], [LANES - ARCH, ARCH, ARCH], 'every lane in one of the two answers; the default one counts the archived');
    assert.ok(kb(d) <= KB, `the default answer: ${kb(d).toFixed(1)} KB for ${d.lanes.length} rows (budget ${KB} KB)`);
    const share = KB * a.lanes.length / d.lanes.length;
    assert.ok(kb(a) <= share, `the archived answer: ${kb(a).toFixed(1)} KB for ${a.lanes.length} rows (its share ${share.toFixed(0)} KB: the same KB a row)`);
    // the same rows as the CLI's reading of the records (lanes.mjs laneRows over lanestate.mjs laneWorld): names, state, group, reason, line, run chain
    const want = laneRows(laneWorld(f.pa.state), { all: true }).filter(l => /^lane-/.test(l.name)), by = new Map([...d.lanes, ...a.lanes].map(l => [l.name, l]));
    for (const w of want) { const l = by.get(w.name);
      assert.deepEqual([l.id, l.st.state, l.st.group, l.st.reason, l.line, l.run, l.runs_total, l.runs.map(r => r.id), l.ask], [w.id, w.st.state, w.st.group, w.st.reason, w.line, w.run, w.runs_total, w.runs.map(r => r.id), w.ask], w.name);
      assert.deepEqual(l.said, w.said, `${w.name}: the facts as the row says them`); }
    // the page: every group's count, each row's dwarf (the tile drawn from its look) and its roadmap chip
    const html = renderTab('lanes', await loadTab('lanes', 'kestrel', get, { laneShow: ['needs', 'running', 'stopped', 'waiting', 'planned', 'land', 'away', 'parked', 'today', 'old', 'archived'] }), { project: 'kestrel', now: Date.now(),
      laneShow: ['needs', 'running', 'stopped', 'waiting', 'planned', 'land', 'away', 'parked', 'today', 'old', 'archived'] });
    const groups = new Map(); for (const l of [...d.lanes, ...a.lanes]) groups.set(l.st.group, (groups.get(l.st.group) ?? 0) + 1);
    for (const [g, n] of groups) assert.match(html, new RegExp(`id="lg-${g}">[^<]*<b>${n}</b>`), `group ${g}: ${n} rows`);
    for (const w of want) { const row = html.match(new RegExp(`<article class="lrow[^"]*" id="lane-${w.name}"[^]*?</article>`))?.[0] ?? '';
      assert.ok(row.includes(`data-dwarf="${w.dwarf.id}"><span class="dwarf-tile"`), `${w.name}: its dwarf with the tile of its look`);
      assert.match(row, /<a class="rid r-rm lane-rm" data-rid="RM-\d+"[^>]*title="item \d+: word0/, `${w.name}: its roadmap chip, titled`); }
  } finally { await f.done(); }
});

// lanes-size S2: the live row counts, SYNTHETIC: 230 deliverables of this home (two in three merged by a PR) and 268 home b's copies;
// 278 branches in the cached scan (branches.json: a third merged, a third with a worktree, three in four with a PR, 2 detached merge
// worktrees), half of them a lane's, a fifth with a deliverable
const OWN = 230, AWAY = 268, BRANCHES = 278, kbOf = r => BUDGETS.routes[r].kb;
function dlvShape(f) {
  const S = f.pa.state, B = path.join(f.root, 'home-b', 'kestrel'), now = Date.now();
  for (let n = 0; n < OWN; n++) {
    const id = record(S, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'owner/demo', branch: `norn/b/lane-${n}`, lane: `lane-${n}`, run: `RUN-${100 + n}`, delivers: long(`lane-${n} / S${n % 5}`, 14), done_utc: iso(now - n * 3600e3) } }, { views: false }).id;
    if (n % 3) record(S, { kind: 'deliverable', ev: 'merged', id, by: 'controller', data: { how: 'pr', pr: 100 + n } }, { views: false });
  }
  for (let n = 0; n < AWAY; n++) record(B, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'owner/demo', branch: `feat/away-${n}`, lane: `away-${n}`, run: `RUN-${n}`, delivers: long(`task away-${n}`, 14), done_utc: iso(now - n * 7200e3) } }, { views: false });
  fs.copyFileSync(path.join(B, 'deliverables.jsonl'), path.join(S, 'homes', 'b', 'copy', 'deliverables.jsonl'));
}
function brShape(f) {
  const S = f.pa.state, sha = n => n.toString(16).padStart(40, '0'), t = Date.now(), wt = n => `${f.root}/wt/${n}`.split('\\').join('/');
  const refs = [], prs = [], worktrees = [{ path: f.pa.root.split('\\').join('/'), branch: 'main', head: sha(1), dirty: 0, missing: false, primary: true }];
  for (let n = 0; n < BRANCHES; n++) {
    const name = `norn/b/lane-${n}`, merged = n % 3 === 0, tip = { sha: sha(1000 + n), last: t - n * 6 * 3600e3, author: 'Somebody', subject: long(`feat(lane-${n})`, 10) };
    if (n % 2) record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: `lane-${n}`, branch: name } }, { views: false });
    refs.push({ name, local: n % 4 !== 3 ? tip : null, remote: n % 4 ? tip : null, ahead: merged ? 0 : 1 + n % 7, behind: n % 11, merged, how: merged ? (n % 9 ? 'on main' : 'patches on main') : null });
    if (n % 3 === 1 && n % 4 !== 3) worktrees.push({ path: wt(`lane-${n}`), branch: name, head: tip.sha, dirty: n % 2, missing: false, primary: false });
    if (n % 5 === 0) record(S, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'owner/branches', branch: name, lane: `lane-${n}`, delivers: `lane-${n}` } }, { views: false });
    if (n % 4 !== 2) prs.push({ head: name, number: 100 + n, state: merged ? 'merged' : 'open', url: `https://github.com/owner/demo/pull/${100 + n}` });
  }
  for (const k of [1, 2]) worktrees.push({ path: wt(`mq/merge-${k}`), branch: null, head: sha(k), dirty: 0, missing: false, primary: false });
  fs.writeFileSync(branchesFile(S), JSON.stringify({ at: new Date().toISOString(), main: 'main', remote: 'origin', github: 'owner/demo', main_sha: sha(1), refs, worktrees, prs, memo: {} }));
}
const ready = async f => { let d; for (let i = 0; i < 480; i++) { d = (await f.get('/api/deliverables?project=kestrel')).data; if (!d.pending) return d; await new Promise(r => setTimeout(r, 250)); } assert.fail('the deliverables child never answered'); };

test('GET /api/deliverables on the live counts lists every deliverable within its KB; the drawer reads one row whole (&id=)', { timeout: 240000 }, async t => {
  const f = await fixture({ synced: true });
  try {
    dlvShape(f);
    const d = await ready(f), ids = d.rows.map(r => r.id);
    t.diagnostic(`${kb(d).toFixed(1)} KB, ${d.rows.length} rows`);
    assert.ok(d.rows.length >= OWN + AWAY, `${d.rows.length} rows`);
    assert.equal(new Set(d.rows.map(r => `${r.home ?? ''}|${r.id}`)).size, d.rows.length, 'each deliverable once');
    assert.ok(kb(d) <= kbOf('/api/deliverables'), `${kb(d).toFixed(1)} KB for ${d.rows.length} rows (budget ${kbOf('/api/deliverables')} KB)`);
    // the drawer's part: the whole row, as the deliverables child and the home's copy give it; the list row is the same row's who and where
    for (const id of [ids[0], ids[OWN >> 1], d.rows.find(r => r.home === 'b')?.id]) {
      const p = (await f.get(`/api/deliverables?project=kestrel&id=${encodeURIComponent(id)}`)).data, row = p.row, li = d.rows.find(r => r.id === id);
      assert.ok(row?.delivers && row.repo && 'done_utc' in row, `${id}: the whole row: ${JSON.stringify(row)}`);
      for (const [k, v] of Object.entries(li)) assert.deepEqual(row[k], v, `${id}: the list's ${k} is the row's`);
      assert.match(renderDeliverable(row, { now: Date.now() }), new RegExp(`<span class="id">${id}</span>[^]*${row.delivers.slice(0, 30)}`), `${id}: the drawer paints it`);
    }
    assert.equal((await f.get('/api/deliverables?project=kestrel&id=DLV-nope')).data.row, null, 'an unknown id: no row (the drawer says not found)');
    const html = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'index.html'), 'utf8');
    assert.match(html, /async function openDlv\([^]*?fetch\(`\/api\/deliverables\?project=[^`]*&id=\$\{encodeURIComponent\(id\)\}`\)[^]*?renderDeliverable\(r\.row,/, 'the drawer asks for its one row');
  } finally { await f.done(); }
});

test('GET /api/branches on the live counts is within its KB; the Branches and Worktrees views paint the same rows, chips and counts as over the whole rows', { timeout: 240000 }, async t => {
  const f = await fixture();
  try {
    brShape(f);
    const d = (await f.get('/api/branches?project=kestrel')).data, full = projectBranches(f.pa);
    t.diagnostic(`${kb(d).toFixed(1)} KB, ${d.rows.length} rows`);
    assert.ok(d.rows.length >= BRANCHES, `${d.rows.length} rows`);
    assert.ok(kb(d) <= kbOf('/api/branches'), `${kb(d).toFixed(1)} KB for ${d.rows.length} rows (budget ${kbOf('/api/branches')} KB)`);
    const now = Date.now(), whole = { rows: full.rows.map(r => ({ ...r, project: 'kestrel', ...(r.acts.includes('pr') ? { pr_new: d.rows.find(x => x.name === r.name)?.pr_new } : {}) })), states: d.states, scans: d.scans };
    assert.ok(whole.rows.some(r => r.pr_new) && whole.rows.some(r => r.worktree) && whole.rows.some(r => r.kind === 'worktree') && whole.rows.some(r => r.dlv) && whole.rows.some(r => r.lane), 'every kind of cell');
    for (const sub of ['branches', 'worktrees']) for (const br of [{}, { states: new Set(['stale', 'merged']) }, { where: 'remote' }, { lane: '-' }, { lane: 'lane-7' }]) {
      const page = x => renderTab('lanes', { ...x, sub, limit: 1000 }, { project: 'kestrel', now, br });
      assert.equal(page(d), page(whole), `${sub} ${JSON.stringify({ ...br, states: br.states && [...br.states] })}: the same page`);
    }
  } finally { await f.done(); }
});

test('GET /api/deliverables and GET /api/branches: no process start and no sync log read in the request', { timeout: 240000 }, async () => {
  const f = await fixture({ synced: true, dash: { speedEvalMs: 0 } });
  try {
    dlvShape(f); brShape(f); await ready(f);
    for (const u of ['/api/deliverables?project=kestrel', '/api/deliverables?project=kestrel&id=DLV-1', '/api/branches?project=kestrel']) for (let i = 0; i < 3; i++) assert.equal((await f.get(u)).status, 200, u);
    const census = (await f.get('/api/speed')).data.census ?? {};
    for (const r of ['/api/deliverables', '/api/branches']) { const c = census[r] ?? {};
      assert.ok(BUDGETS.routes[r], `${r} has its budgets.json row (the census counts it by name)`);
      assert.deepEqual(c.starts ?? [], [], `${r}: no process start`);
      assert.deepEqual((c.log_reads ?? []).filter(x => /^sync /.test(x.path ?? x)), [], `${r}: no sync log read`); }
  } finally { await f.done(); }
});
