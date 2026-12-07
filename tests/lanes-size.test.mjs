// lanes-size S1 (RM-b-82, the dash-speed plan's S9): GET /api/lanes under its budgets.json row (200 KB). Live on 7 Dec norn's answer was
// 487.7 KB (127 rows) and the archived one 649.8 KB (246 rows): every row carried its dwarf's whole look, again on each of its run beads,
// its lane card (a second copy of its driver, line and facts), the lane record's data, its state's facts beside the row's own said, and
// its driver's sources. A row now carries what the closed row paints; a dwarf is sent once per answer (dwarves), the driver and the output
// come with the lane's details (GET /api/lane). The fixture is home b's live shape, SYNTHETIC: 225 lanes (145 archived), 1,000 runs by 12
// dwarves with a look each, 20 roadmap items naming the lanes, a brief per run.
// reads: engine/dash/routes/lanes.mjs, engine/dash/pages/lanes.mjs, engine/dash/ui.mjs, engine/lib/lanes.mjs, engine/lib/purpose.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneWorld } from '../engine/lib/lanestate.mjs';
import { loadTab, renderTab } from '../engine/dash/ui.mjs';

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
