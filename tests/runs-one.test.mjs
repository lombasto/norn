// runs-size S2a (RM-b-104, PLAN-S2 3.1): GET /api/run - one run's whole node for the Runs drawer, as lanes-size's GET /api/lane is a
// lane's details for its opened row. Any age (no window), built for that run alone; a run that is no record of this home is a 404. The
// page loads it when the drawer of an ended run opens (data-need, pages/runs-acts.mjs runLoad) and shows it loading, failed (Retry) or
// merged over the row; a run the window does not hold is drawn from it alone. The dash fixture (temp dirs), a synthetic branches.json; no browser.
// reads: engine/dash/routes/runs.mjs, engine/dash/pages/runs.mjs, engine/dash/pages/runs-acts.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadFolder } from '../engine/lib/folder.mjs';
import { record } from '../engine/lib/records.mjs';
import { branchesFile } from '../engine/lib/branches.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { runsViewOf } from '../engine/dash/pages/runs.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const B = 'a'.repeat(40), H = 'b'.repeat(40);
const ref = name => ({ name, local: { sha: H, last: Date.now() - 3600e3 }, remote: null, ahead: 0, behind: 2, merged: true, how: 'merged' });
// on the fixture's kestrel (RUN-1 seabed ended, RUN-2 render running): RUN-3 lane ready S1 ended DONE with its worktree, a dwarf and an
// ended helper RUN-4 under it; RUN-5 gen S0 ended 3 days ago, closed (no commit of its own: no look row past the window)
function scene(f) {
  const S = f.pa.state, wt = n => path.join(f.root, 'wt', n).split(path.sep).join('/');
  const run = data => record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', base: B, ...data } }).id;
  const end = (id, data) => record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, head: B, ...data } });
  record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'ready' } });
  const brief = path.join(S, 'briefs', 'task-ready-S1-brief.md').split(path.sep).join('/');   // a run has progress against its brief (Lanes' progressOf)
  fs.mkdirSync(path.dirname(brief), { recursive: true }); fs.writeFileSync(brief, '# ready S1\n## Checklist\n1. one\n2. two\n');
  const r3 = run({ lane: 'ready', stage: 'S1', worktree: wt('ready'), dwarf: 'harvald-marblekeg', brief });
  const r4 = run({ lane: 'helper', role: 'helper', parent: r3 }); end(r4, { outcome: 'done' });
  end(r3, { outcome: 'done', branch: 'norn/ready' });
  const r5 = run({ lane: 'gen', stage: 'S0', worktree: wt('gen') }); end(r5, { outcome: 'done', branch: 'norn/gen' });
  const file = path.join(S, 'runs.jsonl'), old = new Date(Date.now() - 3 * 864e5).toISOString();
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').map(l => (l.includes(`"id":"${r5}"`) ? l.replace(/"ts":"[^"]+"/, `"ts":"${old}"`) : l)).join('\n'));
  fs.writeFileSync(branchesFile(S), JSON.stringify({ at: new Date().toISOString(), main: 'main', refs: [ref('norn/ready'), ref('norn/gen')],
    worktrees: [['ready', 'norn/ready'], ['gen', 'norn/gen']].map(([l, b]) => ({ path: wt(l), branch: b, dirty: 0, missing: false, primary: false, head: B })),
    prs: [], runs: { [r3]: { own: 0, on_main: 'none' }, [r5]: { own: 0, on_main: 'none' } } }));
  return { r3, r4, r5 };
}
const view = () => runsViewOf(new URLSearchParams());
const docOf = h => h.slice(h.indexOf('<article class="rdoc drawer" id="run-doc"'));
const result = h => docOf(h).match(/<section class="rd-sec" id="run-result">[^]*?<\/section>/)?.[0] ?? '';
const facts = h => docOf(h).match(/<section class="rd-sec"><h3>Facts<\/h3>[^]*?<\/section>/)?.[0] ?? '';
const LOADING = '<p class="small mute rd-loading">loading its details ...</p>';

test('GET /api/run answers one ended run whole, of any age; no such run: 404; no run: 400', { timeout: 120000 }, async t => {
  // CI 50195370185: hold the first road show result until the drawer has answered. Read each request's own kept world.
  const gate = Promise.withResolvers(), worlds = {};
  const routes = await loadFolder(new URL('../engine/dash/routes/', import.meta.url));
  const road = routes.find(m => m.name === 'roadmap'), buildRoad = road.mod.default;
  road.mod = { default: cx => buildRoad(Object.assign(Object.create(cx), {
    kid: async (...args) => { const out = await cx.kid(...args); await gate.promise; return out; }
  })) };
  const runs = routes.find(m => m.name === 'runs'), buildRuns = runs.mod.default;
  runs.mod = { default: cx => {
    const m = buildRuns(cx);
    for (const key of ['GET /api/run', 'GET /api/agents']) {
      const get = m.routes[key];
      m.routes[key] = async req => { const answer = await get(req); worlds[key] = cx.use('lanes').worldOf(cx.one(req.url)); return answer; };
    }
    return m;
  } };
  const f = await fixture({ dash: { routes } });
  try {
    const { r3, r4, r5 } = scene(f);
    const x = await f.get(`/api/run?project=kestrel&run=${r3}`), d = x.data;
    assert.equal(x.status, 200, JSON.stringify(d));
    assert.deepEqual(Object.keys(d).sort(), ['dwarves', 'project', 'run']); assert.equal(d.project, 'kestrel');
    const n = d.run, c = n.closure;
    assert.equal(n.id, r3);
    assert.ok(c && c.own && c.worktree && c.checked_at, `its closure with own / worktree / checked_at: ${JSON.stringify(c)}`);
    assert.equal(c.worktree.path, path.join(f.root, 'wt', 'ready').split(path.sep).join('/'));
    assert.ok(n.progress, 'its progress'); assert.equal(n.lane_card?.stage, `S1 · ${r3}`, 'its lane card with its stage (cardOf: the stage and its run)');
    assert.equal(n.dwarf, 'harvald-marblekeg', 'the dwarf by id'); assert.deepEqual(Object.keys(d.dwarves), ['harvald-marblekeg'], 'named once');
    assert.equal(d.dwarves['harvald-marblekeg'].id, 'harvald-marblekeg');
    assert.deepEqual(n.children.map(k => k.id), [r4], 'its helper, whole, under it');
    assert.match(n.lane_card.line, /the roadmap is not read yet/);
    gate.resolve();
    await f.get('/api/roadmap?project=kestrel');
    // every key of its row in GET /api/agents (no part; the ended row is cut, runs-size S2b) is in the answer, and no other node is
    const a = (await f.get('/api/agents?project=kestrel')).data, row = a.tree.find(m => m.id === r3);
    const cold = worlds['GET /api/run'], warm = worlds['GET /api/agents'];
    assert.deepEqual([cold.roadmap, warm.roadmap], [null, {}]);
    assert.deepEqual(cold.git, warm.git); assert.ok(Date.parse(cold.git.at) >= Date.parse(n.ended));
    assert.deepEqual(cold.dlv_rows, warm.dlv_rows);
    assert.deepEqual(row.lane_acts, ['archive']);
    t.diagnostic(`${n.lane_card.line} -> ${a.lane_cards.kestrel.ready.line}; git ${cold.git.at}, end ${n.ended}`);
    assert.deepEqual(Object.keys(row).filter(k => !(k in n)), [], 'the keys of its row');
    assert.deepEqual(Object.keys(row.children[0]).filter(k => !(k in n.children[0])), [], 'its helper\'s keys');
    for (const id of ['RUN-1', 'RUN-2', r5]) assert.ok(!JSON.stringify(d).includes(`"id":"${id}"`), `${id} is not in the answer`);
    t.diagnostic(`one /api/run answer on the fixture: ${Buffer.byteLength(JSON.stringify(d))} B`);
    // a run that ended before the window (the 2 h default): answered; the window's answer does not hold it
    assert.ok(!a.tree.some(m => m.id === r5), `${r5} ended 3 days ago: not in the 2 h window`);
    const o = await f.get(`/api/run?project=kestrel&run=${r5}`);
    assert.equal(o.status, 200, JSON.stringify(o.data)); assert.equal(o.data.run.id, r5); assert.equal(o.data.run.closure.state, 'closed');
    const no = await f.get('/api/run?project=kestrel&run=RUN-999');
    assert.deepEqual([no.status, no.data.error], [404, 'No run RUN-999']);
    assert.equal((await f.get('/api/run?project=kestrel')).status, 400, 'no run');
    assert.equal((await f.get('/api/run?project=kestrel&run=seabed')).status, 400, 'a bad run');
  } finally { gate.resolve(); await f.done(); }
});

test('the page: an ended run\'s drawer loads its details (data-need, loading, loaded, not loaded with Retry); a running run\'s never asks; a run the window does not hold', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const { r3, r5 } = scene(f);
    const a = (await f.get('/api/agents?project=kestrel')).data, one = (await f.get(`/api/run?project=kestrel&run=${r3}`)).data;
    const page = (run, runDet) => renderTab('runs', a, { now: Date.now(), projects: [], project: 'kestrel', runsView: view(), run, runDet });
    // not asked: the mark, and the loading line at the end of the Result block and at the top of Facts; the row's own keys show
    const none = page(r3);
    assert.match(docOf(none), new RegExp(`^<article class="rdoc drawer" id="run-doc" data-run="${r3}" data-project="kestrel"[^>]* data-need="1"`));
    assert.match(result(none), new RegExp(`outcome[^]*${LOADING.replace(/[.()]/g, '\\$&')}</section>$`), 'the end of the Result block');
    assert.match(facts(none), new RegExp(`^<section class="rd-sec"><h3>Facts</h3>${LOADING.replace(/[.()]/g, '\\$&')}`), 'the top of Facts');
    const asked = page(r3, { key: `kestrel|${r3}`, v: null });
    assert.doesNotMatch(asked, /data-need/, 'asked: no second ask'); assert.ok(asked.includes(LOADING), 'loading');
    // loaded: no mark, no loading line; the Result block's own commits and worktree
    const got = page(r3, { key: `kestrel|${r3}`, v: one }), res = result(got);
    assert.doesNotMatch(got, /data-need|rd-loading/);
    assert.match(res, /own commits<\/span><span>none of its own/); assert.match(res, /worktree<\/span><span><span class="mono">[^<]*wt\/ready · clean/);
    // another run's details are not this one's
    assert.match(page(r3, { key: 'kestrel|RUN-1', v: one }), /data-need="1"/);
    // failed: not loaded, its words, Retry
    const bad = page(r3, { key: `kestrel|${r3}`, v: { error: 'the dashboard is restarting' } });
    assert.doesNotMatch(bad, /data-need|rd-loading/);
    for (const h of [result(bad), facts(bad)]) assert.match(h, new RegExp(`<span class="chip bad"[^>]*>not loaded</span> <span class="small">the dashboard is restarting</span> <button class="lnk" data-act="run-detail" data-run="${r3}" data-project="kestrel">Retry</button>`));
    // a running run: its row alone, never the mark
    assert.doesNotMatch(docOf(page('RUN-2')), /data-need|rd-loading/, 'a running run');
    // a &run= the tree does not hold: Loading RUN-n ..., then drawn from runDet alone; a 404 answer says so
    const miss = docOf(page(r5));
    assert.match(miss, new RegExp(`^<article class="rdoc drawer" id="run-doc" data-run="${r5}" data-project="kestrel"[^>]* data-need="1"`)); assert.match(miss, new RegExp(`Loading ${r5} \\.\\.\\.`));
    const old = (await f.get(`/api/run?project=kestrel&run=${r5}`)).data, drawn = page(r5, { key: `kestrel|${r5}`, v: old });
    assert.doesNotMatch(drawn, /data-need|rd-loading|Loading/); assert.match(result(drawn), /outcome[^]*done[^]*own commits/, 'its Result block, from the details');
    const gone = (await f.get('/api/run?project=kestrel&run=RUN-999')).data;
    assert.match(docOf(page('RUN-999', { key: 'kestrel|RUN-999', v: { error: gone.error } })), /No run RUN-999 in kestrel\./);
  } finally { await f.done(); }
});
