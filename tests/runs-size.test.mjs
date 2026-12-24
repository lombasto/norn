// runs-size S1 (RM-b-81, TRIAGE-P9 item 1): GET /api/agents, the Runs page's answer, under its budgets.json row (100 KB) on the default
// window. Live on 9 Dec the page's history part of the 2 h window was 105 KB for 34 nodes, 756 KB on 24 h: 29 % of it said twice or read by
// nothing - each row's lane card carried the row's own progress a second time, each row its dwarf's whole look, each progress the brief's
// Done line (a key read by no one). A card now borrows the row's progress on the page, a dwarf is named by id and each look said once
// per answer (dwarves), the Done line is gone. The fixture is home b's live shape, SYNTHETIC: 12 lanes with a roadmap item each, 5 dwarves with
// a look, 200 runs ended (40 in the last 2 h, the rest in the last 24 h): live's mix of check-ins (a brief with no checklist, no lane card) and
// worker runs on a lane, done or stopped, each with a six-item brief and its notes; one in six still states its items, as live ended rows mostly show none.
// S2c: each part says a lane's card once (lane_cards, by project and lane), the page puts it back on the row with the row's stage.
// reads: engine/dash/routes/runs.mjs, engine/dash/routes/lanes.mjs, engine/dash/pages/runs.mjs, engine/dash/cells.mjs, engine/dash/ui.mjs, engine/lib/progress.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { record } from '../engine/lib/records.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { loadTab, loadParts, renderTab } from '../engine/dash/ui.mjs';

const LANES = 12, DWARVES = 5, RUNS = 200, RECENT = 40, KB = BUDGETS.routes['/api/agents'].kb;
const AIM = 50;   // PLAN-S2 3.5: the 2 h history part under 50 KB after S2c (about 38 live rows before the 100 KB row is near)
const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'), long = (w, n) => `${w}: ${Array.from({ length: n }, (_, i) => `word${i}`).join(' ')}`;
const LOOK = { skin: 'fair', face: 'broad', eyes: 'grey', hair: 'blond', hairstyle: 'long', beard: 'full', moustache: 'walrus', headwear: 'horned', extra: 'earring', clothing: 'purple', armour: 'none', belt: 'red', boots: 'brown', tool: 'none' };
// live 9 Dec 10:58Z (GET part=history, 2 h): 34 rows, 127.8 KB - 20 lane runs (each with a lane card), 8 check-ins (none), 0 merges, 0 runs
// with no lane, and 6 lane runs ended before the window whose work needs a look (no card; the fixture has none: no branches). 8 in 34 are
// check-ins: 9 of the 40 runs, 47 of the 200
const CHECKIN = n => Math.floor((n + 1) * 8 / 34) > Math.floor(n * 8 / 34);
const STATED = n => n % 6 === 0 && !CHECKIN(n);   // live 9 Dec: items 114 B a row against about 750 B for a full list - about one ended run in six shows them
const DONE = `${'x'.repeat(294)} done`, DW = Array.from({ length: DWARVES }, (_, i) => `dwarf-${i}-son-of-somebody`);
/** home b's live shape on the fixture's kestrel: the crew with looks, lanes with a roadmap item each, ended runs with a brief and notes */
function shape(f) {
  const S = f.pa.state, R = e => record(S, e, { views: false }), crew = path.join(path.dirname(S), 'crew', 'crew.jsonl'), now = Date.now();
  fs.appendFileSync(crew, DW.flatMap((id, i) => [{ id, ev: 'hire', data: { name: `Dwarf ${i} son of Somebody` } }, { id, ev: 'look', data: { roll: i, config: LOOK } }])
    .map((e, k) => JSON.stringify({ v: 1, seq: 100 + k, at: '2026-11-01T00:00:00Z', kind: 'dwarf', by: 'launcher', ...e }) + '\n').join(''));
  const th = R({ kind: 'item', ev: 'create', by: 'owner', data: { title: 'Dashboard', kind: 'theme' } }).id;
  for (let l = 0; l < LANES; l++) {
    R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: `lane-${l}`, branch: `norn/b/lane-${l}` } });
    R({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'item', parent: th, title: long(`item ${l}`, 14), links: [`lane:lane-${l}`] } });
  }
  const dir = path.join(S, 'briefs'), nd = path.join(S, 'notes', 'shape'); fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(nd, { recursive: true });
  const runsF = path.join(S, 'runs.jsonl'), seq0 = Math.max(...fs.readFileSync(runsF, 'utf8').trim().split('\n').map(x => JSON.parse(x).seq)), evs = [];
  const fw = p => path.join(p).split('\\').join('/'), ckBrief = fw(path.join(S, 'CHECKIN.rendered.md'));   // a check-in's brief: sections, no checklist, no budget, no Done line
  fs.writeFileSync(ckBrief, `# Check-in\n${[1, 2, 3, 4, 5, 6].map(i => `## ${i}. ${long('step', 12)}\n${long('read', 40)}`).join('\n')}\n`);
  for (let n = 0; n < RUNS; n++) {
    const id = `RUN-${100 + n}`, lane = `lane-${n % LANES}`, done = n % 4 !== 0;
    const end = n < RECENT ? now - (n + 1) * 150000 : now - 2.2 * 3600e3 - (n - RECENT) * 450000, brief = fw(path.join(dir, `task-${lane}-S${n}-brief.md`)), notes = fw(path.join(nd, `NOTES-S${n}.md`));
    if (CHECKIN(n)) {   // live's check-ins: lane `checkin`, no dwarf, no stage, no notes; all ended done
      evs.push({ ts: iso(end - 300000), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'checkin', executor: 'claude', lane: 'checkin', agent_role: 'checkin', model: 'claude-opus-5-5', effort: 'medium', brief: ckBrief } });
      evs.push({ ts: iso(end), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: 'done' } }); continue;
    }
    fs.writeFileSync(brief, `# ${long(`${lane} S${n}`, 8)}\n## Checklist\n${[1, 2, 3, 4, 5, 6].map(i => `${i}. **Item ${i} of S${n}**: ${long('do', 10)}`).join('\n')}\nTime budget 60 min\nDone: ${DONE}\n`);
    // live's share: one ended run in six still shows its items (its notes agree with its record); the rest have notes that no longer do
    fs.writeFileSync(notes, STATED(n) ? `# ${lane} S${n}\n## Checklist\n${[1, 2, 3, 4, 5, 6].map(i => (done || i <= 4 ? `${i}. done - ${long('commit', 6)}` : i === 5 ? `${i}. not done - left for the next stage` : '')).filter(Boolean).join('\n')}\n` : `# ${lane} S${n}\n${long('built', 30)}\n`);
    evs.push({ ts: iso(end - 1500000), id, kind: 'run', ev: 'start', to: 'running', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane, stage: `S${n}`, model: 'claude-opus-5-5', effort: 'high', brief, notes, dwarf: DW[n % DWARVES] } });
    evs.push({ ts: iso(end), id, kind: 'run', ev: 'end', to: 'exited', by: 'launcher', run: null, data: { exit: 0, outcome: done ? 'done' : 'stopped', why: long('ended', 6),
      stated: done ? { done: 6, total: 6, not_done: 0, not_stated: 0 } : { done: 4, total: 6, not_done: 1, not_stated: 1 } } });
  }
  fs.appendFileSync(runsF, evs.map((e, i) => JSON.stringify({ v: 1, seq: seq0 + 1 + i, ...e }) + '\n').join(''));
}
const kb = d => Buffer.byteLength(JSON.stringify(d)) / 1024, said = (d, w) => `${w}: ${kb(d).toFixed(1)} KB for ${d.tree.length} rows`;
// the same answer as main gave it before S1 (the notes' before): the three parts said again - the dwarf whole on its node, the brief's
// Done line in the progress under a key of the old one's length (9 characters; a check-in's brief has none: null), that progress again on the
// card (S2c: the card back on its row from the part's lane_cards, with its stage); no dwarves map, no lane_cards. Byte-exact
const cardIn = (d, n) => { const c = n.lane && n.kind !== 'checkin' && !n.look && !n.readonly ? d.lane_cards?.[n.project]?.[n.lane] : null;
  return c ? { ...c, stage: n.progress ? [n.stage, n.id].filter(Boolean).join(' · ') : null } : null; };
const before = ({ dwarves, lane_cards, ...d }) => ({ ...d, tree: d.tree.map(n => { const g = n.progress && { ...n.progress, done_line: n.kind === 'checkin' ? null : DONE }, c = cardIn({ lane_cards }, n);
  return { ...n, dwarf: n.dwarf ? dwarves[n.dwarf] : n.dwarf, ...(g ? { progress: g } : {}), ...(c ? { lane_card: { ...c, progress: g ?? null } } : {}) }; }) });
const nodes = ns => ns.flatMap(n => [n, ...nodes(n.children || [])]);   // every node of a tree at any depth
// runs-size S2b (PLAN-S2 2): an ended row's keys - what the closed row paints, its Lane cell's hover card included; the drawer's are GET /api/run's
const ROW = 'id,project,dwarf,kind_word,agent,priority,kind,executor,lane,stage,model,effort,state,outcome,stop,dod,dod_ready,started,ended,acts,handoff,guard,pause,lane_acts,look,look_more,home,readonly,role,children,progress,closure'.split(',');
const PROG = ['line', 'done', 'total', 'items', 'alarms', 'pace', 'slow'], PACE = ['budget_min', 'handoffs', 'words'], CLOSURE = ['state', 'mark', 'words', 'reviewed', 'followed', 'branch'], BRANCH = ['exists', 'ahead', 'behind'], CHILD = ['id', 'kind', 'state'];
/** the keys of an ended row outside those lists, each with its path ('progress.pace.state') */
const extra = n => { const out = (x, ks, at) => Object.keys(x ?? {}).filter(k => !ks.includes(k)).map(k => at + k);
  return [...out(n, ROW, ''), ...out(n.progress, PROG, 'progress.'), ...out(n.progress?.pace, PACE, 'progress.pace.'), ...out(n.progress?.slow, ['line'], 'progress.slow.'),
    ...out(n.closure, CLOSURE, 'closure.'), ...out(n.closure?.branch, BRANCH, 'closure.branch.'), ...(n.children || []).flatMap(k => out(k, CHILD, `child ${k.id}.`))]; };

test('GET /api/agents on home b\'s live shape: each part inside its KB, a lane card without the row\'s progress, a dwarf by id, no Done line; the page draws the same', { timeout: 240000 }, async t => {
  const f = await fixture();
  try {
    shape(f);
    const get = async p => (await f.get(p)).data, h2 = await get('/api/agents?project=kestrel&part=history'), h24 = await get('/api/agents?project=kestrel&part=history&window=24h'), live = await get('/api/agents?project=kestrel&part=live');
    const ours = d => d.tree.filter(n => /^RUN-[12]\d\d$/.test(n.id) && Number(n.id.slice(4)) >= 100 && Number(n.id.slice(4)) < 100 + RUNS);
    t.diagnostic(`${said(h2, '2 h')}; ${said(h24, '24 h')} - before S1: ${said(before(h2), '2 h')}; ${said(before(h24), '24 h')}; a row of the 24 h answer: ${(1024 * kb(h24) / h24.tree.length).toFixed(0)} B`);
    assert.deepEqual([ours(h2).length, ours(h24).length], [RECENT, RUNS], 'the shape\'s runs in each window');
    const one = ours(h2).find(n => STATED(Number(n.id.slice(4)) - 100)), perKey = Object.entries(one).map(([k, v]) => [k, Buffer.byteLength(JSON.stringify(v ?? null)) + k.length + 4]).sort((a, b) => b[1] - a[1]);
    t.diagnostic(`${one.id}: ${Buffer.byteLength(JSON.stringify(one))} B - ${perKey.map(([k, b]) => `${k} ${b}`).join(', ')}`);   // stage S2's table: the bytes per key of one row
    // the history part of the default window answers at most the route's KB; the 24 h one at most its share (the same KB a row)
    t.diagnostic(`S2c: 2 h ${kb(h2).toFixed(1)} KB, 24 h ${kb(h24).toFixed(1)} KB (lane_cards ${kb(h2.lane_cards ?? {}).toFixed(1)} / ${kb(h24.lane_cards ?? {}).toFixed(1)} KB) - PLAN-S2's model after S2c about 48 / 191 KB`);
    assert.ok(kb(h2) <= KB, `${said(h2, 'the 2 h history part')} (budget ${KB} KB)`);
    assert.ok(kb(h2) <= AIM, `${said(h2, 'the 2 h history part')} (PLAN-S2's aim ${AIM} KB)`);
    const share = KB * h24.tree.length / h2.tree.length;
    assert.ok(kb(h24) <= share, `${said(h24, 'the 24 h history part')} (its share ${share.toFixed(0)} KB: the same KB a row); ${said(h2, '2 h')}`);
    // S2c (PLAN-S2 3.3): no node carries a lane card; each part says each lane's card once (lane_cards, by project and lane), without the
    // row's stage - the page makes that from the row - and without its progress
    for (const [w, x] of [['2 h', h2], ['24 h', h24], ['live', live]]) {
      assert.deepEqual(nodes(x.tree).filter(n => 'lane_card' in n).map(n => n.id), [], `${w}: no node has lane_card`);
      // the shape's lanes have a record each (a card); the dash fixture's own runs may name a lane with none (no card, as before)
      const lanes = new Set(x.tree.filter(n => n.lane && n.kind !== 'checkin' && !n.look && !n.readonly).map(n => n.lane)), named = Object.keys(x.lane_cards?.kestrel ?? {});
      assert.deepEqual(named.filter(l => !lanes.has(l)), [], `${w}: lane_cards names only lanes of its rows`);
      assert.deepEqual([...lanes].filter(l => /^lane-\d+$/.test(l) && !named.includes(l)), [], `${w}: lane_cards names each lane of its rows once`);
      assert.ok(w === 'live' || named.length >= LANES, `${w}: the shape's ${LANES} lanes (${named.join(' ')})`);
      for (const [l, c] of Object.entries(x.lane_cards?.kestrel ?? {})) assert.deepEqual([c.lane, 'stage' in c, 'progress' in c], [l, false, false], `${w} ${l}: its card, no stage, no progress`);
    }
    assert.ok(h2.lane_cards?.kestrel?.[one.lane] && one.progress?.items.length === 6, `${one.id}: its lane's card and its own six-item progress`);
    // the page's card of a row still prints the lane, its stage (S<n> · RUN-<id>), the checklist and the Pace line (the row's own progress)
    const page = await loadTab('runs', 'kestrel', get), d = { ...page, ...(await loadParts('runs', 'kestrel', page, get)), parts_loading: false }, now = Date.now();
    const html = renderTab('runs', d, { project: 'kestrel', now }), row = html.split('id="node-').find(x => x.startsWith(`${one.id}"`)) ?? '', card = row.match(/<div class="lcard"[^]*?<\/div><\/span>/)?.[0] ?? '';
    assert.match(card, new RegExp(`aria-label="Lane ${one.lane}">\\s*<div><b>${one.lane}</b>`), `${one.id}: the card's lane`); assert.match(card, new RegExp(`<b>${one.stage} · ${one.id}</b>: `), `${one.id}: the card's stage`);
    assert.match(card, /<ol class="prog-items small"><li class="prog-done">/, `${one.id}: the card's checklist`); assert.match(card, /<b>Pace<\/b>/, `${one.id}: the card's Pace line`);
    const drawer = renderTab('runs', d, { project: 'kestrel', now, run: one.id }), head = drawer.slice(drawer.indexOf('id="run-doc"'));
    assert.match(head, new RegExp(`<div class="small rd-sub">[^]*?<b>${one.stage} · ${one.id}</b>: [^]*?<ol class="prog-items small">[^]*?<b>Pace</b>`), `${one.id}: the drawer's card too`);
    // a node's dwarf is an id (a subagent node carries no dwarf key: skipped), each answer names each of its dwarves once with its look; the page draws the row's dwarf tile
    for (const [w, x] of [['2 h', h2], ['24 h', h24], ['live', live]]) {
      for (const n of [...nodes(x.tree), ...(x.queue || [])].filter(n => 'dwarf' in n)) assert.ok(n.dwarf === null || typeof n.dwarf === 'string', `${w} ${n.id}: its dwarf by id (${JSON.stringify(n.dwarf)})`);
      for (const n of nodes(x.tree).filter(n => n.dwarf)) assert.ok(x.dwarves?.[n.dwarf], `${w} ${n.id}: its dwarf ${n.dwarf} is in the answer's dwarves`);
    }
    for (const x of [h2, h24]) assert.deepEqual(Object.keys(x.dwarves ?? {}).filter(id => DW.includes(id)).sort(), DW, 'each of the 5 once');
    for (const id of DW) assert.deepEqual(h24.dwarves[id], { id, name: `Dwarf ${DW.indexOf(id)} son of Somebody`, look: LOOK }, `${id}: its name and its look`);
    assert.ok(row.includes(`data-dwarf="${one.dwarf}"><span class="dwarf-tile"`), `${one.id}: its dwarf with the tile of its look`);
    // the brief's Done line: read by no one, sent by no one
    for (const [w, x] of [['2 h', h2], ['24 h', h24], ['live', live]]) assert.ok(!JSON.stringify(x).includes(DONE), `${w}: no brief's Done line in the answer`);
    // S2b: an ended row of either history part carries no key outside the closed row's lists (every root of a history part is ended)
    t.diagnostic(`S2b: 2 h ${kb(h2).toFixed(1)} KB, 24 h ${kb(h24).toFixed(1)} KB - S1 measured 91.0 / 435.6 KB (NOTES-S1), PLAN-S2's model after S2b about 62 / 291 KB`);
    for (const [w, x] of [['2 h', h2], ['24 h', h24]]) assert.deepEqual(x.tree.filter(n => extra(n).length).map(n => `${n.id}: ${extra(n).join(' ')}`).slice(0, 3), [], `${w}: an ended row's keys are the closed row's`);
    // ... and the drawer's keys are in GET /api/run's answer for that run: the closure whole, speed and saved when it has them, the Facts keys
    const full = (await get(`/api/run?project=kestrel&run=${one.id}`)).run;
    assert.deepEqual(['own', 'worktree', 'checked_at', 'why', 'carried_by'].filter(k => !(k in (full.closure ?? {}))), [], `${one.id}: /api/run's closure whole`);
    assert.deepEqual(['ctx', 'ctx_peak', 'ctx_limit', 'ctx_hard', 'tokens', 'tokens_src', 'cacheR', 'burn30', 'critique', 'ran_min', 'budget_min'].filter(k => !(k in full)), [], `${one.id}: /api/run's Facts keys`);
    assert.ok(!('speed' in full) || typeof full.speed.line === 'string', `${one.id}: speed or none`); assert.ok(!('saved' in full) || typeof full.saved === 'string', `${one.id}: saved or none`);
    // S2b round 2: the drawer of the CUT row in its three states. Loading (no details) and not loaded (an error): the closure's work /
    // reviewed / followed from the row and S2a's line where the rest goes - no own commits, branch or worktree that is only not loaded yet.
    // Loaded: those from the details
    const key = `kestrel|${one.id}`, result = h => h.slice(h.indexOf('id="run-doc"')).match(/<section class="rd-sec" id="run-result">[^]*?<\/section>/)?.[0] ?? '';
    const open = runDet => renderTab('runs', d, { project: 'kestrel', now, run: one.id, runDet });
    for (const [w, runDet, line] of [['loading', undefined, /rd-loading/], ['not loaded', { key, v: { error: 'the server is gone' } }, /not loaded<\/span>[^]*?Retry/]]) {
      const h = open(runDet), res = result(h);
      for (const k of ['work', 'reviewed', 'followed']) assert.match(res, new RegExp(`<span class="mute">${k}</span>`), `${w}: the closure's ${k}`);
      assert.match(res, line, `${w}: S2a's line`);
      assert.deepEqual(['undefined', 'own commits', 'worktree', '>branch<', '>checked<'].filter(x => res.includes(x)), [], `${w}: nothing that is only not loaded yet`);
      assert.ok(!h.slice(h.indexOf('id="run-doc"')).includes('undefined'), `${w}: no undefined in the drawer`);
    }
    const res = result(open({ key, v: await get(`/api/run?project=kestrel&run=${one.id}`) })), fb = full.closure.branch;
    assert.match(res, /<span class="mute">own commits<\/span><span>[^<]+<\/span>/, 'loaded: own commits from the details');
    assert.match(res, fb ? new RegExp(`<span class="mute">branch</span><span><span class="mono">${fb.name}`) : /<span class="mute">branch<\/span><span>not recorded/, 'loaded: the branch with its name, or that its end names none');
    assert.match(res, /<span class="mute">worktree<\/span>/, 'loaded: the worktree'); assert.ok(!res.includes('undefined') && !res.includes('rd-loading'), 'loaded: no undefined, no loading line');
  } finally { await f.done(); }
});

// S2b round 2: another home's ended helper run keeps `role` on its cut row - runKindOf reads it - so the page draws it as a helper
test('GET /api/agents: another home\'s ended helper run keeps role; the page draws it as a helper (the agent cell, the kind chip\'s count)', { timeout: 120000 }, async () => {
  const f = await fixture({ synced: true });
  try {
    const B = path.join(f.root, 'home-b', 'kestrel'), R = e => record(B, e, { views: false });
    const id = R({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'slop', role: 'helper' } }).id;
    R({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    fs.copyFileSync(path.join(B, 'runs.jsonl'), path.join(f.pa.state, 'homes', 'b', 'copy', 'runs.jsonl'));
    const h = (await f.get('/api/agents?project=kestrel&part=history')).data, n = h.tree.find(x => x.id === id);
    assert.deepEqual([n?.home, !!n?.ended, n?.role], ['b', true, 'helper'], `${id}: b's ended helper run with its role (${JSON.stringify(n)})`);
    const html = renderTab('runs', h, { project: 'kestrel', now: Date.now() }), row = html.match(new RegExp(`<tr class="rrow[^"]*" id="node-${id}"[^]*?<!--/row-->`))?.[0] ?? '';
    assert.match(row, /<td class="ragent" data-label="agent"><span class="small mute">helper<\/span>/, `${id}: its agent cell says helper`);
    const helpers = h.tree.filter(x => x.kind === 'helper' || x.id === id).length;   // the fixture's own helpers and b's
    assert.match(html, new RegExp(`data-show="helper" aria-pressed="[a-z]+">helper <b>${helpers}</b>`), `the helper chip counts ${id}`);
  } finally { await f.done(); }
});
