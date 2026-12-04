// Stage LANES (SPEC 4.2): the attention board - the run strip a lane row carries (the Map's lane band folded into beads: hand-off
// joins, helpers, the open question), the PR track step (prStep), and the page (pages/lanes.mjs) over rows of laneRows' shape: the
// groups, tile, now line, the run before, the actions. The state and group rules themselves are rows of tests/lane-state.test.mjs.
// Pure over a temp records fold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, loadState, copyItems } from '../engine/lib/records.mjs';
import { laneRows, prStep } from '../engine/lib/lanes.mjs';
import { laneWorld } from '../engine/lib/lanestate.mjs';
import { othersShipped } from '../engine/lib/lifecycle.mjs';
import { LANE_SHOW, lanes, lanesPage } from '../engine/dash/pages/lanes.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const run = (s, lane, extra = {}) => record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, ...extra } }).id;
const end = (s, id, outcome, extra = {}) => record(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, ...extra } });
const rowsOf = (s, o = {}) => laneRows(laneWorld(s), o);

test('lane-live-work C: the PR track follows current work, leaving an older delivery in words', () => {
  const rows = [{ id: 'DLV-7', run: 'RUN-10', state: 'merged', merge_pr: 51, target: 'main', pr: { number: 51, url: 'https://example.invalid/pr/51' } }];
  for (const run_state of ['queued', 'claimed', 'running', 'exited']) {
    const d = prStep(rows, { run: 'RUN-11', run_state });
    assert.equal(d.step, null, run_state); assert.equal(d.last, 'last delivery DLV-7 merged, PR #51');
  }
  assert.equal(prStep(rows, { run: 'RUN-10', run_state: 'exited' }).step, 'merged', 'C2: newest work is the delivery');
  assert.equal(prStep(rows, { run: 'RUN-10', run_state: 'running' }).step, null, 'any live run clears the older track');
});

test('the run strip: oldest left, at most 6, joined on a hand-off chain, a gap on a fresh start, helpers counted, the open question', () => {
  const s = mkTmp('lanes-board-');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'reef' } });
  const ids = [];
  for (let i = 0; i < 5; i++) { const id = run(s, 'reef'); end(s, id, 'stopped', { why: 'red' }); ids.push(id); }
  const a = run(s, 'reef'); end(s, a, 'handoff'); ids.push(a);
  const b = run(s, 'reef', { resume_of: a }); ids.push(b);   // the hand-off resume, running
  run(s, null, { role: 'helper', parent: b }); run(s, null, { role: 'helper', parent: b });
  const q = record(s, { kind: 'question', ev: 'create', by: 'controller', data: { lane: 'reef', title: 'which tile?' } }).id;
  const l = rowsOf(s).find(x => x.name === 'reef');
  assert.deepEqual(l.runs.map(r => r.id), ids.slice(-6), 'the last 6 runs, oldest first');
  assert.deepEqual(l.runs.map(r => r.cont), [false, false, false, false, false, true], 'only the resume joins its predecessor');
  assert.equal(l.runs.at(-1).helpers, 2, 'the running bead counts its helpers');
  assert.equal(l.runs.at(-1).cls, 'running'); assert.equal(l.runs[0].cls, 'stopped');
  assert.ok(l.runs.every(r => Number.isInteger(r.min) && r.min >= 0), 'each bead has its minutes');
  assert.equal(l.ask, q, 'the open question on the lane');
  assert.equal(l.runs_total, 7, 'the strip says how many runs it left out');
  assert.equal(l.runs.at(-1).by, null, 'started by hand, not by a check-in');
});

test('dash-speed S13: pick builds rows only for the lanes it takes, the same rows as the unpicked view filtered', () => {
  const s = mkTmp('lanes-board-');
  for (const n of ['reef', 'kelp', 'tide']) record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  run(s, 'reef'); end(s, run(s, 'kelp'), 'stopped', { why: 'red' });
  const w = laneWorld(s), seen = [];
  const picked = laneRows(w, { pick: (l, name) => { seen.push(l.kind); return name !== 'kelp'; } });
  assert.deepEqual(picked.map(l => l.name).sort(), ['reef', 'tide']);
  assert.deepEqual(picked, laneRows(w).filter(l => l.name !== 'kelp'));
  assert.ok(seen.length === 3 && seen.every(k => k === 'lane'), 'pick is asked once per lane record');
});

// away-lanes S1: home b's state dir with home a's lanes ship (a landed DLV copy) and open (an open one)
function awayDir() {
  const S = mkTmp('away-b-'), A = mkTmp('away-a-');
  for (const [dir, id] of [[S, 'b'], [A, 'a']]) fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify({ id, bare_home: 'a' }) + '\n');
  const ship = record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'ship' } }).id;
  record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'open' } });
  const d = record(A, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'o/r', branch: 'feat/ship-x', lane: 'ship', delivers: 'ship' } }).id;
  record(A, { kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'pr', pr: 51 } });
  record(A, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'o/r', branch: 'feat/open-x', lane: 'open', delivers: 'open' } });
  const to = path.join(S, 'homes', 'a');
  for (const [from, rel] of [['home.json', 'home.json'], ['records.jsonl', 'records.jsonl'], ['deliverables.jsonl', 'copy/deliverables.jsonl']]) {
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true }); fs.copyFileSync(path.join(A, from), path.join(to, rel));
  }
  return { S, ship, d };
}
test('away-lanes S1: othersShipped finds another home\'s lane by its deliverable copies, in this home\'s lane name', () => {
  const { S, ship, d } = awayDir();
  assert.ok(loadState(S).items[ship], 'home a\'s lane is shared');
  assert.deepEqual(othersShipped(S), [{ id: ship, home: 'a', state: 'active', why: `${d} PR #51` }], 'the landed copy ships it; the open one does not');
});
test('away-lanes S2: othersShipped over a passed fold and copies answers as over the dir, and reads neither from the dir', () => {
  const { S, ship, d } = awayDir(), st = loadState(S), copies = copyItems(S, 'deliverable');
  assert.deepEqual(othersShipped(S, { st, copies }), othersShipped(S), 'the server\'s cached fold gives the same answer');
  const parked = { ...st, items: { ...st.items, [ship]: { ...st.items[ship], state: 'parked' } } };
  assert.deepEqual(othersShipped(S, { st: parked, copies }), [{ id: ship, home: 'a', state: 'parked', why: `${d} PR #51` }], 'the passed fold, not the dir\'s');
  assert.deepEqual(othersShipped(S, { st, copies: [] }), [], 'the passed copies, not the dir\'s');
});

test('prStep: done -> PR -> merged -> installed, with the PR number of the newest deliverable', () => {
  assert.equal(prStep([]), null);
  assert.deepEqual(prStep([{ id: 'DLV-1', state: 'done' }]), { step: 'done', install: false, pr: null, url: null, branch: null });
  assert.deepEqual(prStep([{ id: 'DLV-1', state: 'done', pr: { number: 9, url: 'https://github.com/o/r/pull/9' } }]), { step: 'pr', install: false, pr: 9, url: 'https://github.com/o/r/pull/9', branch: null });
  assert.equal(prStep([{ id: 'DLV-2', state: 'merged', merge_pr: 4 }, { id: 'DLV-1', state: 'done' }]).step, 'merged');
  assert.deepEqual(prStep([{ id: 'DLV-3', state: 'installed', pr: { number: 3 } }]), { step: 'installed', install: false, pr: 3, url: null, branch: null });
  // RM-b-69 S3: the newest deliverable dropped - step dropped (its PR number kept for the words), never pr / done
  assert.deepEqual(prStep([{ id: 'DLV-4', state: 'done', pr: { number: 8, url: 'https://github.com/o/r/pull/8' }, dropped: { why: 'w' } }]), { step: 'dropped', install: false, pr: 8, url: 'https://github.com/o/r/pull/8', branch: null });
  assert.equal(prStep([{ id: 'DLV-5', state: 'done' }, { id: 'DLV-4', state: 'done', dropped: { why: 'w' } }]).step, 'done', 'newer open work: as if the dropped one were not there');
});

test('lane-live-work R2: a DONE merge run keeps its own delivery current', () => {
  const s = mkTmp('lanes-merge-');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'merge' } });
  const build = run(s, 'merge', { stage: 'S1' }); end(s, build, 'done');
  const merge = run(s, 'merge', { stage: 'MERGE' }); end(s, merge, 'done');
  const lane = rowsOf(s)[0];
  const d = prStep([{ id: 'DLV-1', run: build, state: 'merged', merge_pr: 1 }], lane);
  assert.equal(d.step, 'merged'); assert.equal(d.last, undefined);
});

// ---------- the page over rows of laneRows' shape (GET /api/lanes lanes[]): st is built by hand ----------
const NOW = Date.parse('2026-11-20T12:00:00Z');
const ST = o => ({ lane: 'x', home: null, state: 'idle', reason: 'Idle', who: 'you', run: null, stage: null, group: 'waiting', since: null, as_of: null, facts: [], acts: [], valid_until: null, ...o });
const ROW = (name, st, o = {}) => ({ name, id: `LANE-${name}`, state: 'active', data: {}, created: '2026-11-19T10:00:00Z', project: 'p', run: st.run ?? null, run_state: null, runs: [], runs_total: 0, ask: null,
  st: ST({ lane: name, ...st }), line: `${st.reason ?? 'Idle'} - ${st.who ?? 'you'} moves it next`, before: null, ...o });
const ALL = LANE_SHOW.map(g => g[0]), ctx = (o = {}) => ({ now: NOW, laneShow: ALL, laneOpen: new Set(), ...o });
const rowHtml = (h, name) => { const i = h.lastIndexOf('<article', h.indexOf(`id="lane-${name}"`)); assert.ok(i >= 0, name); return h.slice(i, h.indexOf('</article>', i)); };
const actsOf = r => [...r.split('<div class="rowacts">')[1].split('</div>')[0].matchAll(/<(?:button|a)([^>]*)>([^<]*)</g)].map(m => [m[2], /class="[^"]*primary/.test(m[1])]);

test('the page: every row sits in its st.group, the groups in LANE_SHOW order with their counts', () => {
  assert.deepEqual(ALL, ['needs', 'running', 'stopped', 'waiting', 'land', 'away', 'parked', 'today', 'old', 'archived']);
  const rows = [ROW('a', { group: 'running', state: 'running', run: 'RUN-1', reason: 'Running claude opus high for 12 min / budget 90' }), ROW('b', { group: 'needs', state: 'waits-you' }),
    ROW('c', { group: 'old', state: 'finished' }), ROW('d', { group: 'old', state: 'stopped' }), ROW('e', { group: 'waiting', state: 'held' })];
  const h = lanes({ lanes: rows }, ctx());
  const order = [...h.matchAll(/<section class="lgroup g-(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(order, ['needs', 'running', 'waiting', 'old']);
  assert.match(h, /<h2 class="lgh" id="lg-old">Old <b>2<\/b><\/h2>/);
  assert.match(h, /data-act="lane-show" data-show="old" aria-pressed="true">Old <b>2<\/b>/);
  assert.match(rowHtml(h, 'a'), /class="lrow b-running"/);
  // the tile: group old is done iff the lane finished, else stopped
  assert.match(rowHtml(h, 'c'), /ltile t-done/); assert.match(rowHtml(h, 'd'), /ltile t-stopped/);
  assert.match(lanes({ lanes: rows }, ctx({ laneShow: ['running'] })), /lane-a/); assert.doesNotMatch(lanes({ lanes: rows }, ctx({ laneShow: ['running'] })), /lane-b"/, 'a hidden group shows no row');
  assert.match(lanesPage({ lanes: rows }, ctx()), /lane-e/);
});

test('the page: the now line prints row.line, the run before under it only when there is one, a late heartbeat in the tile', () => {
  const late = ROW('a', { group: 'running', state: 'running', run: 'RUN-2', reason: 'Running claude for 30 min - heartbeat late (12 min)' }, { line: 'Running claude for 30 min - heartbeat late (12 min) - Norn watches it', before: 'RUN-1 (S1): done, landed as PR #8' });
  const plain = ROW('b', { group: 'waiting', state: 'held', run: 'RUN-3', reason: 'Queued: RUN-3 (stage S2), waits for a free slot' }, { line: 'Queued: RUN-3 (stage S2), waits for a free slot - Norn resumes it by itself' });
  const h = lanes({ lanes: [late, plain] }, ctx()), a = rowHtml(h, 'a'), b = rowHtml(h, 'b');
  assert.match(a, /<div class="lnow small" title="Running claude for 30 min - heartbeat late \(12 min\) - Norn watches it">Running claude for 30 min - heartbeat late \(12 min\) - Norn watches it<\/div><div class="lbefore small mute">RUN-1 \(S1\): done, landed as PR #8<\/div>/);
  assert.match(a, /aria-label="Running, heartbeat late"/);
  assert.match(b, />Queued: RUN-3 \(stage S2\), waits for a free slot - Norn resumes it by itself<\/div>/);
  assert.doesNotMatch(b, /lbefore/, 'no run before: no second line'); assert.doesNotMatch(b, /heartbeat late/);
});

test('the page: Archive leads, primary, iff st.acts holds archive; otherwise the group\'s own actions', () => {
  const fin = ROW('a', { group: 'today', state: 'finished', run: 'RUN-1', acts: ['archive'] }), old = ROW('b', { group: 'old', state: 'stopped', run: 'RUN-2' });
  const arch = ROW('c', { group: 'archived', state: 'archived', run: 'RUN-3' }), run = ROW('d', { group: 'running', state: 'running', run: 'RUN-4' }, { run_state: 'running' });
  const h = lanes({ lanes: [fin, old, arch, run] }, ctx());
  assert.deepEqual(actsOf(rowHtml(h, 'a')), [['Archive', true], ['Feed', false]], 'one Archive, the primary first');
  assert.deepEqual(actsOf(rowHtml(h, 'b')), [['Feed', false], ['Archive', false]], 'no archive act: Archive is a ghost, never first');
  assert.deepEqual(actsOf(rowHtml(h, 'c')), [['Feed', false], ['Unarchive', false]]);
  assert.deepEqual(actsOf(rowHtml(h, 'd')).map(x => x[0]), ['Feed', 'Stop']);
});

test('the page: an open row\'s story counts the open rulings from st.facts and says a lane at another home runs there', () => {
  const asks = ROW('a', { group: 'needs', state: 'waits-you', facts: [{ key: 'ask', run: null, stage: null, at: null, src: 'Q-1', words: 'Q-1 open', tone: 'needs' }, { key: 'ask', run: null, stage: null, at: null, src: 'Q-2', words: 'Q-2 open', tone: 'needs' }] });
  const away = ROW('b', { group: 'away', state: 'away', home: 'b', reason: 'At home b: no run of it known here' }, { home: 'b' });
  const h = lanes({ lanes: [asks, away] }, ctx({ laneOpen: new Set(['p:a', 'p:b']) }));
  assert.match(rowHtml(h, 'a'), /2 open rulings/);
  assert.match(rowHtml(h, 'b'), /no run here: it runs at home b/); assert.match(rowHtml(h, 'b'), /At home b: no run of it known here/, 'the facts line says st.reason');
});
