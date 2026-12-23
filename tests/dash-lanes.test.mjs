// The Lanes page: the server's rows (each carries lanestate.mjs's answer, check 3), newest first, the filter chips (URL), one-tap
// Archive with Undo, and the owner's archive that "did not take effect" (a guard refusal wiped by the next live re-render).
// Sandbox only: the shared dash fixture (temp dirs), fixture git repos and a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState } from '../engine/lib/records.mjs';
import { laneRows, sortLanes } from '../engine/lib/lanes.mjs';
import { laneWorld, laneSnap, laneState, stateLine } from '../engine/lib/lanestate.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
import { loadTab, renderTab } from '../engine/dash/ui.mjs';
import { setTimeout as wait } from 'node:timers/promises';
import { track } from '../engine/dash/pages/lanes.mjs';

// the PR track is the track of the row's delivery fact (lanestate.mjs: the delivery of the state's own run); queued work has none, and
// the older stage is the row's `before` fact
test('lane-live-work C1/C2: the Lanes API lights the merged delivery, and for queued work names it as the run before without lighting it', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state;
    record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'stages' } });
    const r = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'stages' } }).id;
    record(S, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    const d = record(S, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: f.pa.root, lane: 'stages', branch: 'norn/stages', run: r, delivers: 'first stage' } }).id;
    record(S, { kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'pr', pr: 51 } });
    let delivery;
    for (let i = 0; i < 200; i++) { delivery = (await f.get('/api/deliverables?project=kestrel')).data; if (!delivery.pending) break; await wait(50); }
    assert.equal(delivery.pending, false); assert.equal(delivery.error, null);
    const row = async () => (await f.get('/api/lanes?project=kestrel')).data.lanes.find(l => l.name === 'stages'), trackOf = l => l.said.find(x => x.key === 'delivery')?.track ?? null;
    assert.equal(trackOf(await row())?.step, 'merged', 'C2: the newest work is the merged delivery');
    record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'stages', stage: 'S2' } });
    const queued = await row(); assert.equal(queued.run_state, 'queued');
    assert.equal(trackOf(queued), null, 'queued work has no delivery of its own');
    assert.deepEqual(queued.said.filter(x => x.key === 'before').map(x => x.words), [`before that: ${r} done, landed as PR #51`], `${d}'s merge is the run before, in words`);
    const html = track(trackOf(queued)); assert.doesNotMatch(html, /<i class="on/); assert.equal(html, '<span class="ltrack none"></span>');
  } finally { await f.done(); }
});

// dash-speed S13: the archived lanes were most of norn's /api/lanes answer; they load only when the page's Archived group is shown
test('S13: the default /api/lanes answer leaves the archived lanes out and counts them (archived_n); ?archived=1 answers them alone', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state;
    for (const n of ['gone1', 'gone2']) { record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } }); record(S, { kind: 'lane', ev: 'archive', id: `L:${n}`, by: 'controller', data: {} }); }
    const archived = Object.values(loadState(S).items).filter(i => i.kind === 'lane' && i.state === 'archived').length;
    const d = (await f.get('/api/lanes?project=kestrel')).data;
    assert.ok(d.lanes.length > 0, 'the default answer has the open lanes');
    assert.ok(!d.lanes.some(l => l.state === 'archived' || ['gone1', 'gone2'].includes(l.name)), 'no archived row in the default answer');
    assert.equal(d.archived_n, archived, 'archived_n counts the archived lanes'); assert.ok(d.backlog, 'the default answer keeps the backlog');
    const a = (await f.get('/api/lanes?project=kestrel&archived=1')).data;
    assert.deepEqual(Object.keys(a), ['lanes', 'dwarves', 'rm_titles'], 'the archived answer is the rows alone, with the dwarves and roadmap titles they name (lanes-size S1)');
    assert.deepEqual(a.lanes.map(l => l.name).sort(), Object.values(loadState(S).items).filter(i => i.kind === 'lane' && i.state === 'archived').map(i => i.data.name).sort());
    for (const l of a.lanes) { assert.equal(l.st.group, 'archived', l.name); for (const k of ['lane_type', 'rm', 'st', 'line', 'said']) assert.ok(k in l, `${l.name} has ${k}`); }   // lanes-size S1: the closed row's fields; the driver comes with GET /api/lane
  } finally { await f.done(); }
});

// lanes-planned S3 (PLAN 5.1, red rows of sec 6 S3): the default /api/lanes answer carries the Planned group - planned.mjs plannedRows over
// the roadmap tree the dashboard holds, each row with its project; null before the first tree (the boot's `road show` child takes seconds,
// the first answer is in-process), none in the ?archived=1 answer, and an item added from the dashboard is in the next answer
test('lanes-planned S3: /api/lanes planned = the open items with work left and no run queued, in order, each with its project; null before the first tree; none with ?archived=1; a dashboard add shows next', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, item = data => record(S, { kind: 'item', ev: 'create', by: 'controller', data }, { views: false }).id;
    assert.equal((await f.get('/api/lanes?project=kestrel')).data.planned, null, 'before the first tree: null, never []');
    record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'old' } }); record(S, { kind: 'lane', ev: 'archive', id: 'L:old', by: 'controller', data: {} });
    record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'q' } });
    record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'q', stage: 'S1' } });
    const th = item({ title: 'Board', kind: 'theme' });
    const a = item({ title: 'Planned on the board', kind: 'item', parent: th, horizon: 'now', stages: ['S1 the rows', 'S2 the page'] });
    const b = item({ title: 'An archived lane\'s item', kind: 'item', parent: th, horizon: 'next', links: ['lane:old'], stages: ['S1 again'] });
    const c = item({ title: 'Queued work', kind: 'item', parent: th, horizon: 'now', links: ['lane:q'], stages: ['S1 queued'] });
    await f.get('/api/roadmap?project=kestrel');   // the tree with the items (the GET awaits an item append's build)
    const d = (await f.get('/api/lanes?project=kestrel')).data;
    assert.deepEqual(d.planned.map(r => [r.item, r.project, r.horizon, r.stage, r.left, r.place]), [[a, 'kestrel', 'now', 'S1', 2, 1], [b, 'kestrel', 'next', 'S1', 1, 2]], `${c} is queued: its lane's row, not planned`);
    assert.equal(d.planned[0].reason, 'no lane yet'); assert.equal(d.planned[1].reason, 'lane old is archived'); assert.deepEqual(d.planned[1].lanes, [{ lane: 'old', group: 'archived' }]);
    assert.ok(!('planned' in (await f.get('/api/lanes?project=kestrel&archived=1')).data), 'the archived answer has no planned');
    assert.deepEqual((await f.get('/api/lanes?project=all')).data.planned.map(r => r.item), [a, b], 'All projects: every project\'s rows (other has no roadmap item)');
    const add = await f.post('/api/roadmap/add', { project: 'kestrel', title: 'Added from the dashboard', parent: th, horizon: 'later' });
    assert.equal(add.status, 200, JSON.stringify(add.data));
    assert.deepEqual((await f.get('/api/lanes?project=kestrel')).data.planned.map(r => r.item), [a, b, add.data.id], 'the added item, in the next answer');
  } finally { await f.done(); }
});

// lane-state check 3 (notes/lane-state/PLAN.md): the server carries lanestate.mjs's one answer - each row's st is laneState over the
// same files, its line stateLine(st) - and no row keeps a field the old lane words had. The rules themselves are tests/lane-state.test.mjs's
const GONE = ['text', 'handoff', 'ended', 'rule', 'path', 'outcome', 'ruled', 'waits', 'land', 'pr', 'shipped', 'dropped', 'says', 'next', 'status_line', 'asks_open', 'cutoff', 'not_queued', 'needs', 'board', 'dlv', 'before', 'closure', 'live', 'build'];
test('check 3 over the server: each /api/lanes row\'s st is laneState over the same files, its line stateLine(st); no gone field', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, R = e => record(S, e);
    for (const n of ['fresh', 'parkd', 'gone', 'mine']) R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
    R({ kind: 'lane', ev: 'park', id: 'L:parkd', by: 'controller', data: { why: 'owner call' } });
    R({ kind: 'lane', ev: 'archive', id: 'L:gone', by: 'controller', data: {} });
    const run = R({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'mine' } }).id;
    R({ kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: 'needs a call' } });
    const q = R({ kind: 'question', ev: 'create', by: 'controller', data: { title: 'which door', lane: 'mine', owner_only: true, options: [{ key: 'a', text: 'left' }, { key: 'b', text: 'right' }] } }).id;
    const rows = [...(await f.get('/api/lanes?project=kestrel')).data.lanes, ...(await f.get('/api/lanes?project=kestrel&archived=1')).data.lanes], by = n => rows.find(l => l.name === n);
    // the world from the same files a moment later; its needs are the lanes' open questions, as the Inbox's lane rows are here (gen,
    // parked by its Q-1 that blocks it, and mine)
    const w = laneWorld(S, { now: Date.now() }), pick = st => ({ state: st.state, reason: st.reason, who: st.who, group: st.group, acts: st.acts }), names = ['gen', 'seabed', 'fresh', 'parkd', 'gone', 'mine'];
    for (const n of names) assert.deepEqual(pick(by(n).st), pick(laneState(laneSnap(w, n))), n);
    assert.deepEqual(Object.fromEntries(names.map(n => [n, [by(n).st.state, by(n).st.who, by(n).st.group, by(n).st.acts]])), {
      gen: ['parked', 'the controller', 'needs', ['answer']], seabed: ['stopped', 'the controller', 'stopped', []], fresh: ['new', 'the controller', 'waiting', []],
      parkd: ['parked', 'the controller', 'parked', []], gone: ['archived', 'nobody', 'archived', []], mine: ['waits-you', 'you', 'needs', ['answer']] });
    assert.equal(by('fresh').st.reason, 'No run yet'); assert.equal(by('parkd').st.reason, 'Parked by the controller, indefinitely: owner call');
    assert.match(by('seabed').st.reason, /^RUN-1 stopped: red test; /); assert.equal(by('mine').st.reason, `Waits for you: ${q} "which door"`);
    assert.match(by('gone').st.reason, /^Archived \d{4}-\d\d-\d\d by controller: no reason given$/);
    for (const l of rows) { assert.equal(l.line, stateLine(l.st), l.name); assert.equal(l.run, l.st.run, l.name); for (const k of GONE) assert.ok(!(k in l), `${l.name} has no ${k}`); }
  } finally { await f.done(); }
});

// lanes-size S1: the driver and the output come with the lane's details (GET /api/lane), its type and roadmap items with its row
test('S13: a lane\'s driver is kept until a change: the same answer twice, a new one after a records change', async () => {
  const f = await fixture();
  try {
    const kept = async () => Object.fromEntries(await Promise.all((await f.get('/api/lanes?project=kestrel')).data.lanes.map(async l => { const d = (await f.get(`/api/lane?project=kestrel&lane=${l.name}`)).data;
      return [l.name, { driver: d.driver, lane_type: l.lane_type, output: d.output, rm: l.rm }]; })));
    const one = await kept();
    assert.deepEqual(await kept(), one, 'nothing changed: the same driver, type and output');
    const dir = record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'dig the seabed deeper', via: 'chat', scope: ['seabed'] } }).id;
    record(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'newcomer' } });
    const two = await kept();
    assert.ok(two.seabed.driver.sources.some(s => s.kind === 'dir' && s.id === dir), 'the records change shows in the driver');
    assert.ok(two.newcomer?.driver, 'a new lane has its driver');
  } finally { await f.done(); }
});

const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
// a deliverable on lane seabed whose branch is not merged into main: archiveGuard refuses `lane archive` on seabed
function unmergedDlv(f) {
  const repo = f.pa.root;
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); commit(repo, 'README.md', 'r', 'init');
  g(repo, 'checkout', '-q', '-b', 'feat/s'); commit(repo, 's.txt', 's', 'feat: s'); g(repo, 'checkout', '-q', 'main');
  record(f.pa.state, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo, branch: 'feat/s', lane: 'seabed', delivers: 'the seabed' } }, { views: false });
}
// wait for the next paint of the Lanes page: a mark on the row is gone once #main is painted again
const repainted = async (pg, lane) => { await pg.ev(`document.querySelector('#lane-${lane}') && (document.querySelector('#lane-${lane}').dataset.mark = '1')`);
  return pg.until(`document.body.dataset.ready === 'lanes' && !document.querySelector('#lane-${lane}[data-mark]')`, 60000); };

test('the browser: a refused Archive keeps its reason on the row through a live re-render (the owner\'s archive that did not take effect)', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    unmergedDlv(f);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('[data-act=archive][data-lane=seabed]')`, 90000), 'Lanes shows seabed with Archive');
    await pg.ev(`window.confirm = () => true; document.querySelector('[data-act=archive][data-lane=seabed]').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#lane-seabed')`, 30000), 'the refused lane is back on the page');
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'poke the stream', via: 'chat' } });
    assert.ok(await repainted(pg, 'seabed'), 'the stream re-renders the page');
    assert.match(await pg.ev(`document.querySelector('#lane-seabed .lane-refused')?.textContent ?? ''`), /cannot be archived/, 'the refusal is still on the row');
  } finally { await pg.close(); await f.done(); }
});

// DWARVES S1: every page that names a run shows the dwarf who ran it (the server row's dwarf: { id, name }); a run with no dwarf shows its kind word
// UI redesign 2026-11-20 (ui-inbox-ledger): the Inbox holds questions and owner cards only - an unreviewed run shows in Lanes
test('Lanes and Runs show the dwarf who ran it, the unreviewed stopped run in its Lanes row too; a run with no dwarf shows its kind word, never data.name', async () => {
  const f = await fixture();
  try {
    const get = async p => (await f.get(p)).data;
    const { lanes, dwarves } = (await f.get('/api/lanes?project=kestrel')).data;   // lanes-size S1: a row names its dwarf by id, the answer who that is once
    assert.deepEqual(dwarves[lanes.find(l => l.name === 'render').dwarf], { id: 'vondrak-torchgrip', name: 'Vondrak Torchgrip' }, 'the name from the crew store');
    assert.ok(!lanes.some(l => 'run_name' in l), 'no run_name any more');
    const oin = '<a class="aname" href="?tab=dwarves&amp;dwarf=vondrak-torchgrip" data-dwarf="vondrak-torchgrip">Vondrak Torchgrip</a>';
    for (const tab of ['runs', 'lanes']) assert.ok(renderTab(tab, await loadTab(tab, 'kestrel', get), { project: 'kestrel' }).includes(oin), tab);
    assert.match(renderTab('lanes', await loadTab('lanes', 'kestrel', get), { project: 'kestrel' }), /<span class="fl-run t-stopped">[\s\S]{0,200}?<b>RUN-1<\/b> <a class="aname" href="\?tab=dwarves&amp;dwarf=harvald-marblekeg" data-dwarf="harvald-marblekeg">Harvald Marblekeg<\/a>/, 'lanes: the unreviewed stopped run');
    record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude', lane: 'seabed', name: 'tawny-falcon' } });
    const html = renderTab('lanes', await loadTab('lanes', 'kestrel', get), { project: 'kestrel' });
    assert.ok(html.includes('<span class="mute">check-in</span>'), 'no dwarf: the kind word');
    assert.ok(!html.includes('tawny-falcon'), 'a run\'s old data.name is never read');
  } finally { await f.done(); }
});

// owner 2026-11-18: the Lanes row's Log opened /log (the supervisor's plain-text tail, a line with a file path) in a new browser
// tab. ui-pass S5 (owner on RM-b-38): a Lanes row's Feed opens the lane's story with its latest run's live feed inside that row, on the
// Lanes page; the row's link (&lane=) keeps it open on a reload.
test('the browser: a lane row\'s Feed opens its run\'s live feed inside the row (no page change, no new tab, no /log link)', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('[data-act=lane-feed]')`, 90000), 'a lane row has Feed');
    assert.equal(await pg.ev(`document.querySelectorAll('#main a[href^="/log"]').length`), 0, 'no /log link left on the page');
    const run = await pg.ev(`document.querySelector('[data-act=lane-feed]').dataset.run`);
    await pg.ev(`document.querySelector('[data-act=lane-feed]').click()`);
    assert.ok(await pg.until(`!!document.querySelector('.lrow .lexp:not([hidden]) #run-feed #feed-head')?.textContent.includes('${run}')`, 30000), `the row shows the feed of ${run}`);
    assert.equal(await pg.ev(`document.body.dataset.tab`), 'lanes', 'no page change');
    assert.ok(await pg.ev(`!!new URL(location.href).searchParams.get('lane')`), 'the URL names the open lane, so a reload keeps it open');
  } finally { await pg.close(); await f.done(); }
});

test('laneRows: at (a live run\'s start, else since when the state holds), an archived lane only with all; sortLanes is newest first', () => {
  const s = mkTmp('rm19-lanes-');
  for (const n of ['run', 'stop', 'idle', 'gone']) record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'stop' } });
  record(s, { kind: 'run', ev: 'end', id: 'RUN-1', by: 'launcher', data: { exit: 0, outcome: 'stopped', why: 'red' } });
  record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'run' } });
  record(s, { kind: 'lane', ev: 'archive', id: 'L:gone', by: 'controller', data: {} });
  const st = loadState(s), v = laneRows(laneWorld(s), { all: true }), by = n => v.find(l => l.name === n);
  assert.equal(by('stop').at, by('stop').st.since, 'an ended lane sorts by since when its state holds');
  assert.equal(by('run').at, st.items['RUN-2'].created, 'a live lane sorts by the start of its run');
  assert.deepEqual(laneRows(laneWorld(s)).map(l => l.name).sort(), ['idle', 'run', 'stop'], 'without all: no archived lane');
  const rows = [{ name: 'd1', at: '2026-01-01' }, { name: 'a', at: '2026-12-01' }, { name: 'd2', at: '2026-02-01' }, { name: 'r', at: '2025-01-01' }];
  assert.deepEqual(sortLanes(rows).map(r => r.name), ['a', 'd2', 'd1', 'r']);
});

// fair-slots item 3 (owner 2026-11-19): each queued / running lane says its run's priority (none = the default P2, marked) and a
// queued one its place in the fill order.
test('laneRows: the run priority on every lane with a run (P2 default marked, live while queued / running), the fill position; who runs it', () => {
  const s = mkTmp('fair-lanes-');
  for (const n of ['mrg', 'prd', 'fast', 'live', 'red']) record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  const run = (lane, extra = {}, outcome) => { const e = record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, ...extra } });
    if (outcome) record(s, { kind: 'run', ev: 'end', id: e.id, by: 'launcher', data: { exit: 0, outcome } }); return e.id; };
  const queue = (lane, extra = {}) => record(s, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, ...extra } });
  run('mrg', {}, 'done'); queue('mrg', { stage: 'MERGE' });         // build DONE, its MERGE queued (no priority: P2)
  run('prd', {}, 'done'); run('prd', { stage: 'MERGE', priority: 'P1' }, 'done');   // merged by merge-land: a PR is open
  queue('fast', { priority: 'P1' });                                // a queued build at P1: after the P2 MERGEs (MERGE-FIRST)
  run('live', { priority: 'P0', agent: 'kestrel-implementer', model: 'claude-opus-5-5', effort: 'medium' });   // running at P0
  run('red', {}, 'stopped'); queue('red', { stage: 'MERGE' });      // the build did not finish: its queued MERGE is plain queued
  const v = laneRows(laneWorld(s)), by = n => v.find(l => l.name === n);
  assert.deepEqual(by('mrg').priority, { p: 'P2', dflt: true, live: true }, 'no priority: the default P2, marked as the default');
  assert.deepEqual(by('fast').priority, { p: 'P1', dflt: false, live: true }); assert.deepEqual(by('live').priority, { p: 'P0', dflt: false, live: true });
  assert.deepEqual(by('prd').priority, { p: 'P1', dflt: false, live: false }, 'an ended run keeps its priority (not changeable)');
  assert.deepEqual([by('live').agent, by('live').model, by('live').effort], ['kestrel-implementer', 'claude-opus-5-5', 'medium'], 'who runs it');
  assert.deepEqual([by('fast').agent, by('fast').model, by('fast').effort], [null, null, null]);
  // MERGE-FIRST (queueorder.mjs fillKey): a landing run outranks the runs of one priority level above, so the two P2 MERGEs go before the P1 build
  assert.deepEqual([by('mrg').position, by('red').position, by('fast').position], [1, 2, 3], 'the fill order: landing first (FIFO), then the P1 build');
  assert.equal(by('live').position, null, 'a running run has no queue position');
});

test('the browser: the filter chips survive a live re-render and a reload (the URL); the phone has no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('[data-act=lane-show][data-show=old]')`, 90000), 'Lanes shows the chips');
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on Lanes at 390 px');
    assert.equal(await pg.ev(`!!document.querySelector('[data-act=lanes-all]')`), false, 'the old checkbox is gone');
    assert.equal(await pg.ev(`document.querySelector('[data-show=old]').getAttribute('aria-pressed')`), 'false');
    await pg.ev(`document.querySelector('[data-act=lane-show][data-show=old]').click()`);
    assert.ok(await pg.until(`document.querySelector('[data-show=old]')?.getAttribute('aria-pressed') === 'true'`, 30000), 'the tap turns Old on');
    assert.match(decodeURIComponent(await pg.ev('location.search')), /show=needs,running,stopped,waiting,planned,land,old(&|$)/, 'the groups are in the URL');
    record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'poke the stream', via: 'chat' } });
    assert.ok(await repainted(pg, 'seabed'), 'the stream re-renders the page');
    assert.equal(await pg.ev(`document.querySelector('[data-show=old]').getAttribute('aria-pressed')`), 'true', 'Old is still on after a re-render');
    // the old document is marked: reload() returns before the navigation, and the old page already met the wait below (PR #297's red:
    // the Needs-you click landed on the page being torn down, and the new one kept needs on)
    await pg.ev('window.preReload = true; location.reload()');
    assert.ok(await pg.until(`!window.preReload && document.body.dataset.ready === 'lanes' && document.querySelector('[data-show=old]')?.getAttribute('aria-pressed') === 'true'`, 90000), 'Old is still on after a reload');
    // gen (its open Q-1) is the Needs-you lane; seabed's unreviewed stopped run is Stopped - no Inbox row names it since ui-inbox-ledger
    await pg.ev(`document.querySelector('[data-act=lane-show][data-show=needs]').click()`);
    assert.ok(await pg.until(`document.querySelector('[data-show=needs]')?.getAttribute('aria-pressed') === 'false' && !document.querySelector('#lane-gen') && !!document.querySelector('#lane-seabed')`, 30000), 'Needs you off hides its lanes');
  } finally { await pg.close(); await f.done(); }
});

// seabed's stopped RUN-1 as a scan read after its end has it (branches.json in the scan's shape, branches.mjs scanRuns): it made no commit,
// so nothing of the lane is off main and its Archive needs no override. With no scan its work is not checked against git and the guard
// refuses the tap (records.mjs archiveGuard, lanestate.mjs archiveHeld; tests/dashboard.test.mjs has that 409)
const scanned = f => fs.writeFileSync(path.join(f.pa.state, 'branches.json'), JSON.stringify({ at: new Date().toISOString(), main: 'main', refs: [], worktrees: [], prs: [],
  runs: { 'RUN-1': { own: 0, on_main: 'none', how: null, took: null, reachable: true } } }));

test('Archive over the server: a stopped run that made no commit, by a scan read after its end, holds nothing - archived with no override, and unarchived', async () => {
  const f = await fixture();
  try {
    scanned(f);
    assert.equal(stateLine(laneState(laneSnap(laneWorld(f.pa.state), 'seabed'))), "RUN-1 stopped: red test; it made no commit; waits for the controller's ruling - the controller moves it next");
    assert.equal((await f.post('/api/lane/archive', { project: 'kestrel', lane: 'seabed' })).status, 200);
    assert.equal(loadState(f.pa.state).items['L:seabed'].state, 'archived');
    assert.equal((await f.post('/api/lane/archive', { project: 'kestrel', lane: 'seabed', unarchive: true })).status, 200);
    assert.equal(loadState(f.pa.state).items['L:seabed'].state, 'active');
  } finally { await f.done(); }
});

test('the browser: Archive acts on the tap - the row leaves at once, an Undo shows, Undo brings it back', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(), pg = await openPage();
  try {
    scanned(f);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && !!document.querySelector('[data-act=archive][data-lane=seabed]')`, 90000), 'Lanes shows seabed with Archive');
    const gone = await pg.ev(`window.confirm = () => { throw new Error('no confirm on Archive'); }; document.querySelector('[data-act=archive][data-lane=seabed]').click(); !document.querySelector('#lane-seabed')`);
    assert.equal(gone, true, 'the row leaves on the tap, before the server answers');
    assert.ok(await pg.until(`!!document.querySelector('#lane-undo [data-act=lane-undo]')`, 30000), 'the Undo shows');
    assert.equal(loadState(f.pa.state).items['L:seabed'].state, 'archived');
    assert.equal(await pg.ev(`!!document.querySelector('#lane-seabed')`), false, 'still gone after the archive lands');
    await pg.ev(`document.querySelector('#lane-undo [data-act=lane-undo]').click()`);
    assert.ok(await pg.until(`!!document.querySelector('#lane-seabed') && !document.querySelector('#lane-undo')`, 30000), 'Undo brings the row back');
    assert.equal(loadState(f.pa.state).items['L:seabed'].state, 'active');
  } finally { await pg.close(); await f.done(); }
});
