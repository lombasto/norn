// Stage LANES (SPEC 4.2): the attention board - the run strip a lane row carries (the Map's lane band folded into beads: hand-off
// joins, helpers, the open question), the PR track (the track of the row's delivery fact, said), and the page (pages/lanes.mjs) over
// rows of laneRows' shape: the groups, tile, now line, the run before (its `before` fact line), the actions. The state and group rules
// themselves are rows of tests/lane-state.test.mjs. Pure over a temp records fold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { record, loadState } from '../engine/lib/records.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneWorld, lanesState } from '../engine/lib/lanestate.mjs';
import { LANE_SHOW, lanes, lanesPage, laneDetail, strip } from '../engine/dash/pages/lanes.mjs';
import { pageActions } from '../engine/dash/shell.mjs';
import { pageState } from '../engine/dash/ui.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const run = (s, lane, extra = {}) => record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, ...extra } }).id;
const end = (s, id, outcome, extra = {}) => record(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, ...extra } });
const rowsOf = (s, o = {}) => laneRows(laneWorld(s), o);

// the PR track is the track of the state's own delivery fact (lanestate.mjs whereOf): S1 done and merged as PR #51 on each lane, then a
// newer S2 queued, running or ended on all but m
test('lane-live-work C: the PR track follows current work, leaving an older delivery in the run-before words', () => {
  const s = mkTmp('lanes-board-'), first = {};
  for (const n of ['m', 'q', 'r', 'x']) {
    record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } }); const b = first[n] = run(s, n, { stage: 'S1' }); end(s, b, 'done');
    const d = record(s, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: `norn/${n}`, lane: n, run: b, delivers: n } }).id;
    record(s, { kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'pr', pr: 51, url: 'https://example.invalid/pr/51' } });
  }
  record(s, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'q', stage: 'S2' } });
  run(s, 'r', { stage: 'S2' }); end(s, run(s, 'x', { stage: 'S2' }), 'stopped', { why: 'red' });
  const rows = rowsOf(s), by = n => rows.find(l => l.name === n), trackOf = l => l.said.find(f => f.key === 'delivery')?.track ?? null;
  assert.deepEqual(trackOf(by('m')), { step: 'merged', pr: 51, url: 'https://example.invalid/pr/51', install: false }, 'C2: newest work is the delivery');
  for (const [n, run_state] of [['q', 'queued'], ['r', 'running'], ['x', 'exited']]) {
    assert.equal(by(n).run_state, run_state, n); assert.equal(trackOf(by(n)), null, `${run_state}: a newer run lights no pip of the stage before`);
    assert.deepEqual(by(n).said.filter(f => f.key === 'before').map(f => f.words), [`before that: ${first[n]} (S1) done, landed as PR #51`], `${run_state}: the older delivery is the run before, in words`);
  }
  assert.match(lanes({ lanes: [{ ...by('q'), project: 'p' }] }, { now: Date.now(), laneShow: LANE_SHOW.map(g => g[0]), laneOpen: new Set() }), /<span class="ltrack none"><\/span>/, 'the page draws no track for it');
});

test('the run strip: oldest left, at most 6, each bead says what it continues (a round of its stage, a hand-off resume), helpers counted, the open question', () => {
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
  // what each bead continues (S4a): one stage, so every run after the first is a later round of it, the resume the next session of
  // the run that handed off - in the same round
  assert.deepEqual(l.runs.map(r => [r.stage, r.link, r.of, r.round]), [...[2, 3, 4, 5, 6].map(n => [null, 'round', ids[0], n]), [null, 'handoff', a, 6]], 'rounds of the stage, then the hand-off resume');
  assert.ok(l.runs.every(r => !('cont' in r)), 'no cont field: the page joins a bead from link and of');
  assert.equal(l.runs.at(-1).helpers, 2, 'the running bead counts its helpers');
  assert.equal(l.runs.at(-1).cls, 'running'); assert.equal(l.runs[0].cls, 'stopped');
  assert.ok(l.runs.every(r => Number.isInteger(r.min) && r.min >= 0), 'each bead has its minutes');
  assert.equal(l.ask, q, 'the open question on the lane');
  assert.equal(l.runs_total, 7, 'the strip says how many runs it left out');
  assert.equal(l.runs.at(-1).by, null, 'started by hand, not by a check-in');
});

// a plan, the tests written from it and, ten hours later, a fix of something else: three runs of one lane that name no stage read "round 2" and "round 3" of the plan (23 December)
test('runs that name no stage are rounds of one work only where they had the same brief; any other is a fresh start on a line of its own', () => {
  const s = mkTmp('lanes-board-'), id = n => `RUN-${n}`; record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'reef' } });
  for (const brief of ['plan.md', 's0.md', 'fix.md', 'fix.md']) end(s, run(s, 'reef', { brief }), 'done');
  const l = { ...rowsOf(s)[0], project: 'p' }, h = lanes({ lanes: [l] }, ctx({ laneShow: LANE_SHOW.map(g => g[0]), laneOpen: new Set(['p:reef']) }));
  assert.deepEqual(l.runs.map(r => [r.id, r.link, r.of, r.round]), [[id(1), null, null, 1], [id(2), null, null, 1], [id(3), null, null, 1], [id(4), 'round', id(3), 2]]);
  assert.deepEqual([...h.matchAll(/<div class="lflow"[^>]*>([^]*?)<\/div>/g)].map(m => [...m[1].matchAll(/(fresh start|round \d of RUN-\d)<|<b>(RUN-\d)</g)].map(x => x[1] ?? x[2]).join(' ')), ['fresh start RUN-1', 'fresh start RUN-2', 'fresh start RUN-3 round 2 of RUN-3 RUN-4']);
});

// a lane lands one pull request after another, and each has its own MERGE run: the run that opened PR #346 read "round 21" of the one that opened PR #212 five days before (21 December)
test('a MERGE or resolve run is a later round only of one whose work had not landed before it started: after a landing it is a fresh start; any other stage is one work, landed or not', () => {
  const s = mkTmp('lanes-board-'), T0 = Date.parse('2026-12-01T00:00:00Z'), at = h => ({ now: () => new Date(T0 + h * 36e5) });
  for (const stage of ['MERGE', 'resolve', 'S1']) {
    const lane = stage.toLowerCase(), go = (h, ev = 'start') => record(s, { kind: 'run', ev, by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, stage } }, at(h)).id;
    record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: lane } }, at(0));
    const d = record(s, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: `norn/${lane}`, lane, delivers: lane } }, at(0)).id, lands = (pr, h) => record(s, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', pr } }, at(h));
    for (const f of [() => go(1), () => lands(1, 2), () => go(3), () => go(4), () => go(5, 'queue'), () => lands(2, 6)]) f();
  }
  const rows = laneRows(laneWorld(s, { now: T0 + 7 * 36e5 })), of = n => { const rs = rows.find(l => l.name === n).runs; return rs.map(r => `${r.link ?? 'fresh start,'} ${r.round}${r.of ? ` of run ${rs.findIndex(x => x.id === r.of) + 1}` : ''}`); };
  for (const n of ['merge', 'resolve']) assert.deepEqual(of(n), ['fresh start, 1', 'fresh start, 1', 'round 2 of run 2', 'fresh start, 1'], `${n}: PR #1 landed before the second run, PR #2 after the third; the queued one starts after both`);
  assert.deepEqual(of('s1'), ['fresh start, 1', 'round 2 of run 1', 'round 3 of run 1', 'round 4 of run 1']);
});

// a lane of 27 runs drew six conflict fixes: they were the end of its chain, and the builds of the same day stood before them. Its opened row said nothing of the other 21 (23 December)
test('a lane with more than six runs: the strip holds its six newest, by stage, and the opened row says how many ran before them', () => {
  const s = mkTmp('lanes-board-'), id = n => `RUN-${n}`; record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'reef' } });
  for (const stage of ['resolve', 'S1', 'resolve', 'S2', 'resolve', 'S3', 'resolve', 'resolve', 'resolve']) end(s, run(s, 'reef', { stage }), 'done');
  const l = { ...rowsOf(s).find(x => x.name === 'reef'), project: 'p' }, ran = x => text(/<div class="ls-ran"><dt>Ran<\/dt><dd>([^]*?)<\/dd>/.exec(lanes({ lanes: [x] }, ctx({ laneShow: LANE_SHOW.map(g => g[0]), laneOpen: new Set(['p:reef']) })))[1]);
  assert.deepEqual([l.runs.map(r => r.id), l.runs_total], [[4, 6, 5, 7, 8, 9].map(id), 9], 'S2, S3, then the resolve runs since');
  assert.match(ran(l), /^3 earlier runs not shown/); assert.match(strip(l), /title="3 more runs before these">\+3</);
  assert.doesNotMatch(ran({ ...l, runs_total: 6 }), /earlier run/, 'all of them drawn: nothing to say');
});

test('the run strip: a killed or lost run\'s minutes stop where it ended, a running one\'s go on', () => {
  const s = mkTmp('lanes-board-'), at = min => ({ now: () => new Date(Date.now() - min * 60000) }), rec = (ev, id, min, data) => record(s, { kind: 'run', ev, ...(id ? { id } : {}), by: ev === 'kill' ? 'controller' : 'launcher', data }, at(min)).id;
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'reef' } }, at(200));
  const go = min => rec('start', null, min, { kind: 'worker', executor: 'claude', lane: 'reef' }), k = go(180), l = (rec('kill', k, 150, { why: 'w', intent: { kind: 'withdrawn' } }), go(120)); rec('lost', l, 100, { cause: 'gone', why: 'supervisor gone' }); go(30);
  const min = rowsOf(s).find(x => x.name === 'reef').runs.map(r => r.min);
  assert.deepEqual(min.slice(0, 2), [30, 20]); assert.ok(min[2] >= 30, `${min[2]}`);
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

// away-lanes S1: home b's state dir with home a's lanes ship (a landed DLV copy), open (an open one) and wait (its one run still queued there)
function awayDir() {
  const S = mkTmp('away-b-'), A = mkTmp('away-a-');
  for (const [dir, id] of [[S, 'b'], [A, 'a']]) fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify({ id, bare_home: 'a' }) + '\n');
  const ship = record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'ship' } }).id;
  record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'open' } });
  const d = record(A, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'o/r', branch: 'feat/ship-x', lane: 'ship', delivers: 'ship' } }).id;
  record(A, { kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'pr', pr: 51 } });
  record(A, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'o/r', branch: 'feat/open-x', lane: 'open', delivers: 'open' } });
  for (const stage of ['S1', 'MERGE']) end(A, run(A, 'ship', { stage }), 'done');
  record(A, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'wait' } });
  record(A, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'wait', stage: 'S1' } });
  record(A, { kind: 'run', ev: 'withdraw', id: record(A, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'ship', stage: 'S2' } }).id, by: 'controller', data: { why: 'not now', intent: { kind: 'withdrawn' } } });
  const to = path.join(S, 'homes', 'a');
  for (const [from, rel] of [['home.json', 'home.json'], ['records.jsonl', 'records.jsonl'], ['deliverables.jsonl', 'copy/deliverables.jsonl'], ['runs.jsonl', 'copy/runs.jsonl']]) {
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true }); fs.copyFileSync(path.join(A, from), path.join(to, rel));
  }
  return { S, ship };
}
// the lanes `norn deliverables recheck` lists as landed at another home: the away rows of the Old group (lanestate.mjs away)
test('away-lanes S1: another home\'s lane reads landed there by its deliverable copies, in this home\'s lane name', () => {
  const { S, ship } = awayDir();
  assert.ok(loadState(S).items[ship], 'home a\'s lane is shared');
  const old = lanesState(laneWorld(S)).filter(s => s.state === 'away' && s.group === 'old').map(s => ({ lane: s.lane, home: s.home, reason: s.reason, group: s.group }));
  assert.deepEqual(old, [{ lane: 'a/ship', home: 'a', reason: 'At home a: landed there as PR #51', group: 'old' }], 'the landed copy lands it; the open one does not');
});

// 45 open lanes of another home read "no runs" and "no Claude spend"; 39 of them had run there, and their notes were named in a folder this PC does not have (23 December). Four whose
// only run still waited in that home's queue then read "1 run at home a"
test('a lane of another home: its runs are counted there, and its opened row says that cost, pull requests and notes are there, never that there are none', () => {
  const rows = rowsOf(awayDir().S).map(l => ({ ...l, project: 'p', home: 'a' })), by = n => rows.find(l => l.name === n);
  const det = { project: 'p', lane: 'a/ship', home: 'a', dir: null, outputs: [], written: [], asks: [], prs: [], output: null, saved: null, driver: null };
  const h = lanes({ lanes: rows }, ctx({ laneShow: LANE_SHOW.map(g => g[0]), laneOpen: new Set(['p:a/ship', 'p:a/open']), laneDetail: 'p:a/ship', laneDet: det }));
  const line = (n, k) => text(new RegExp(`<div class="ls-${k}"><dt>\\w+</dt><dd>([^]*?)</dd>`).exec(rowHtml(h, n))[1]);
  assert.deepEqual(['a/ship', 'a/open', 'a/wait'].map(n => [by(n).runs_total, text(strip(by(n)))]), [[2, '2 runs at home a'], [0, 'no runs'], [0, 'no runs']]);
  assert.deepEqual(['asked', 'ran', 'cost', 'landed'].map(k => line('a/ship', k)), ['at home a, not read here', '2 runs at home a, none here', 'at home a, not counted here', 'at home a, not listed here']);
  assert.deepEqual(['a/open', 'a/wait'].map(n => line(n, 'ran')), Array(2).fill('no run here: a lane of home a'));
  const d = text(/<section class="lane-det" id="lane-det">([^]*?)<\/section>/.exec(rowHtml(h, 'a/ship'))[1]).replace(/\s+/g, ' ').trim();
  assert.equal(d, 'FindingsThe lane\'s notes and outputs are at home a, not on this PC.');
});

// one lane per place on the track; in's project installs (the deliverables child's row: install, installed) - the fourth pip
test('the PR track: done -> PR -> merged -> installed with the delivery\'s PR number; dropped is off it; newer open work is not the dropped one', () => {
  const s = mkTmp('lanes-track-'), stage = (n, st = 'S1') => { const r = run(s, n, { stage: st }); end(s, r, 'done'); return r; };
  const dlv = (n, r) => record(s, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: `norn/${n}`, lane: n, run: r, delivers: n } }).id;
  const ev = (ev, id, data) => record(s, { kind: 'deliverable', ev, id, by: 'checkin', data });
  for (const n of ['dn', 'pr', 'in', 'dp', 'nw', 'sp']) record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  dlv('dn', stage('dn'));
  ev('pr', dlv('pr', stage('pr')), { url: 'https://github.com/o/r/pull/9', number: 9 });
  const inst = dlv('in', stage('in')); ev('merged', inst, { how: 'pr', pr: 3 });
  const dp = dlv('dp', stage('dp')); ev('pr', dp, { url: 'https://github.com/o/r/pull/8', number: 8 }); ev('drop', dp, { why: 'w' });   // RM-b-69 S3
  ev('drop', dlv('nw', stage('nw')), { why: 'w' }); dlv('nw', stage('nw', 'S2'));
  ev('supersede', dlv('sp', stage('sp')), { by: 'c0ffee1', why: 'its branch merged on main as PR #9 (c0ffee1)' });   // by: the commit that carries it (a DLV id must exist)
  const rows = laneRows(laneWorld(s, { dlv_rows: { at: new Date().toISOString(), rows: { [inst]: { install: true, installed: true } } } }));
  const track = n => rows.find(l => l.name === n).said.find(f => f.key === 'delivery')?.track;
  assert.deepEqual(track('dn'), { step: 'done', pr: null, url: null, install: false });
  assert.deepEqual(track('pr'), { step: 'pr', pr: 9, url: 'https://github.com/o/r/pull/9', install: false });
  assert.deepEqual(track('in'), { step: 'installed', pr: 3, url: null, install: true });
  assert.deepEqual(track('dp'), { step: 'dropped', pr: 8, url: 'https://github.com/o/r/pull/8', install: false }, 'dropped: its PR number kept for the words, never pr / done');
  assert.equal(track('nw').step, 'done', 'newer open work: as if the dropped one were not there');
  assert.deepEqual(track('sp'), { step: 'superseded', pr: null, url: null, install: false }, 'superseded: its own word off the track - other work carries it, so neither dropped nor merged');
});

test('lane-live-work R2: a DONE merge run keeps its own delivery current', () => {
  const s = mkTmp('lanes-merge-');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'merge' } });
  const build = run(s, 'merge', { stage: 'S1' }); end(s, build, 'done');
  const merge = run(s, 'merge', { stage: 'MERGE' }); end(s, merge, 'done');
  const d = record(s, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/merge', lane: 'merge', run: build, delivers: 'merge' } }).id;
  record(s, { kind: 'deliverable', ev: 'merged', id: d, by: 'controller', data: { how: 'pr', pr: 1 } });
  const lane = rowsOf(s)[0];
  // the merge subject's work is its build's: the build's delivery is the row's, never a stage before
  assert.equal(lane.run, merge); assert.equal(lane.said.find(f => f.key === 'delivery')?.track.step, 'merged');
  assert.ok(!lane.said.some(f => f.key === 'before'), 'the build it lands is no run before');
});

// ---------- the page over rows of GET /api/lanes' shape (lanes[]; lanes-size S1: st as the page reads it, no facts): st is built by hand ----------
const NOW = Date.parse('2026-11-20T12:00:00Z');
const ST = o => ({ state: 'idle', group: 'waiting', reason: 'Idle', who: 'you', run: null, stage: null, acts: [], ...o });
const ROW = (name, { run = null, ...st }, o = {}) => ({ name, id: `LANE-${name}`, state: 'active', created: '2026-11-19T10:00:00Z', project: 'p', run, run_state: null, runs: [], runs_total: 0, ask: null,
  st: ST({ run, ...st }), line: `${st.reason ?? 'Idle'} - ${st.who ?? 'you'} moves it next`, said: [], ...o });
const ALL = LANE_SHOW.map(g => g[0]), ctx = (o = {}) => ({ now: NOW, laneShow: ALL, laneOpen: new Set(), ...o });
const rowHtml = (h, name) => { const i = h.lastIndexOf('<article', h.indexOf(`id="lane-${name}"`)); assert.ok(i >= 0, name); return h.slice(i, h.indexOf('</article>', i)); };
const actsOf = r => [...r.split('<div class="rowacts">')[1].split('</div>')[0].matchAll(/<(?:button|a)([^>]*)>([^<]*)</g)].map(m => [m[2], /class="[^"]*primary/.test(m[1])]);

test('the page: every row sits in its st.group, the groups in LANE_SHOW order with their counts', () => {
  assert.deepEqual(ALL, ['needs', 'running', 'stopped', 'waiting', 'planned', 'land', 'away', 'parked', 'today', 'old', 'archived']);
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
  const late = ROW('a', { group: 'running', state: 'running', run: 'RUN-2', reason: 'Running claude for 30 min - heartbeat late (12 min)' }, { line: 'Running claude for 30 min - heartbeat late (12 min) - Norn watches it', said: [{ key: 'before', tone: 'muted', words: 'before that: RUN-1 (S1) done, landed as PR #8' }] });
  const plain = ROW('b', { group: 'waiting', state: 'held', run: 'RUN-3', reason: 'Queued: RUN-3 (stage S2), waits for a free slot' }, { line: 'Queued: RUN-3 (stage S2), waits for a free slot - Norn resumes it by itself' });
  const h = lanes({ lanes: [late, plain] }, ctx()), a = rowHtml(h, 'a'), b = rowHtml(h, 'b');
  // readable-text S4: the line's body is the inline renderer's (its marks: the S4 row below); its words and its title as written
  const words = h => h.replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ');
  assert.match(a, /<div class="lnow small" title="Running claude for 30 min - heartbeat late \(12 min\) - Norn watches it"><span class="prose pinline">[^]*?<\/span><\/div><div class="lfact small mute" data-fact="before">before that: RUN-1 \(S1\) done, landed as PR #8<\/div>/);
  assert.match(words(a), /Running claude for 30 min - heartbeat late \(12 min\) - Norn watches it/);
  assert.match(a, /aria-label="Running, heartbeat late"/);
  const quiet = ROW('q', { group: 'running', state: 'running', run: 'RUN-4', reason: 'RUN-4 running stage S1 (claude opus high) - no heartbeat for 7 min; Norn\'s sweep judges it at the next tick' });
  assert.match(rowHtml(lanes({ lanes: [quiet] }, ctx()), 'q'), /aria-label="Running, no heartbeat"/);
  assert.match(words(b), /Queued: RUN-3 \(stage S2\), waits for a free slot - Norn resumes it by itself/);
  assert.doesNotMatch(b, /class="lfact/, 'no run before: no second line'); assert.doesNotMatch(b, /heartbeat late/);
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

test('the page: an open row\'s story counts the questions beside the one it names from its ask facts (said), and says a lane at another home runs there', () => {
  const ask = q => ({ key: 'ask', tone: 'needs', words: `the lane asks you ${q} "which"` }), asks = ROW('a', { group: 'needs', state: 'waits-you' }, { ask: 'Q-2', said: [ask('Q-12'), ask('Q-2')] });
  const away = ROW('b', { group: 'away', state: 'away', reason: 'At home b: no run of it known here' }, { home: 'b' });
  const h = lanes({ lanes: [asks, away] }, ctx({ laneOpen: new Set(['p:a', 'p:b']) }));
  assert.match(rowHtml(h, 'a'), />Q-2<\/a> open question · <button [^>]*>1 more open question<\/button><\/dd>/);
  assert.match(rowHtml(h, 'a'), /<li class="bd t-needs ask" title="Q-2: open question">/, 'a question parks no lane by itself: a running lane has one too');
  assert.match(rowHtml(h, 'b'), /no run here: a lane of home b/); assert.match(rowHtml(h, 'b'), /At home b: no run of it known here/, 'the facts line says st.reason');
});

// savings S3b (SAVINGS.md 7.2): the lane's savings line (GET /api/lane saved, worded by the route) inside the story's Cost line, under the $ figure
const DET = { project: 'p', lane: 'a', dir: 'notes/a', outputs: [], written: [], asks: [], prs: [], output: null };
test('savings S3b: an open row whose details carry saved prints the line in the story\'s Cost line; the story\'s labels stay six', () => {
  const r = ROW('a', { group: 'today', state: 'finished', run: 'RUN-1' }, { usd: { total: 3.5, runs: 2, est: 0, no_cost: 0 } }), line = 'a, last 7 days: 3 sessions, $1.20. As one plain session per stage about $0.80 <b>';
  const h = rowHtml(lanes({ lanes: [r] }, ctx({ laneOpen: new Set(['p:a']), laneDetail: 'p:a', laneDet: { ...DET, saved: { line, at: '2026-11-20T09:00:00.000Z' } } })), 'a');
  const cost = h.match(/<div class="ls-cost"><dt>Cost<\/dt><dd>([^]*?)<\/dd><\/div>/)?.[1] ?? '';
  assert.match(cost, /\$3\.50 to date, all Claude runs<\/span><div class="ls-saved small mute" title="[^"]*read 3 h 00 ago[^"]*">a, last 7 days: 3 sessions, \$1\.20\. As one plain session per stage about \$0\.80 &lt;b&gt;<\/div>$/, 'a second block under the $ figure, escaped, the reading\'s age in its title');
  assert.deepEqual([...h.matchAll(/<dt>([^<]+)<\/dt>/g)].map(m => m[1]), ['Asked', 'Ran', 'Cost', 'Landed', 'Decided', 'Open']);
});
test('savings S3b: saved null, and details not loaded: no savings text in the row', () => {
  const r = ROW('a', { group: 'today', state: 'finished', run: 'RUN-1' });
  for (const c of [{ laneDetail: 'p:a', laneDet: { ...DET, saved: null } }, {}, { laneDetail: 'p:a', laneDet: null }]) assert.doesNotMatch(rowHtml(lanes({ lanes: [r] }, ctx({ laneOpen: new Set(['p:a']), ...c })), 'a'), /ls-saved|sessions?,/);
});

// lanes-planned S2 (G6): every row's head - the closed row too - links the lane's roadmap item: the dashboard's id chip of the driver's first
// roadmap source, titled with the item's title, "+n" for the others; no roadmap source (a brief only, or no driver) = no chip. lanes-size S1:
// the row names them by id (rm), the answer titles them once (rm_titles)
test('lanes-planned S2: a row whose driver has a roadmap source has one a[data-rid] in its head, titled with the item; two: the first and "+1"; none: no chip', () => {
  const rm_titles = { 'RM-a-96': 'Planned work on the board', 'RM-7': 'Item A', 'RM-8': 'Item <B>' };
  const one = ROW('one', { group: 'running', state: 'running', run: 'RUN-1' }, { rm: ['RM-a-96'] }), two = ROW('two', { group: 'waiting' }, { rm: ['RM-7', 'RM-8'] });
  const none = ROW('none', { group: 'waiting' }, { rm: [] }), bare = ROW('bare', { group: 'old' });
  const h = lanes({ lanes: [one, two, none, bare], rm_titles }, ctx()), head = n => rowHtml(h, n).split('<div class="lhead">')[1].split('<div class="lnow')[0];
  const rids = n => [...head(n).matchAll(/<a [^>]*data-rid="([^"]+)"[^>]*>/g)];
  assert.doesNotMatch(rowHtml(h, 'one'), /aria-expanded="true"/, 'the row is closed');
  assert.equal(rids('one').length, 1); assert.match(rids('one')[0][0], /class="rid r-rm lane-rm" data-rid="RM-a-96" data-project="p" data-lane="one" href="\?project=p&amp;tab=roadmap#rm-RM-a-96" title="Planned work on the board"/);
  assert.equal(rids('two').length, 1, 'two sources: one chip'); assert.match(rids('two')[0][0], /data-rid="RM-7"[^>]*title="Item A"/);
  assert.match(head('two'), /<span class="lane-rm-more small mute" title="RM-8: Item &lt;B&gt;">\+1<\/span>/, 'the others as "+1", their ids and titles in its title');
  assert.equal(rids('none').length, 0, 'a brief is no roadmap item'); assert.doesNotMatch(head('none'), /lane-rm/);
  assert.equal(rids('bare').length, 0, 'no driver: no chip');
  assert.equal([...lanes({ lanes: [one], rm_titles }, ctx({ laneOpen: new Set(['p:one']) })).split('<div class="lnow')[0].matchAll(/class="rid r-rm lane-rm"/g)].length, 1, 'open, the head keeps the one chip');
});

// lanes-planned S3 (PLAN 5.1 and 5.3 step 1, red rows of sec 6 S3): the Planned group after Waiting over GET /api/lanes planned (planned.mjs
// plannedRows' shape + project) - its count and order line, horizon now drawn and next / no horizon / later folded with their counts, S2's
// item chip and L: lane chips on each row, the filter chip, the text filter's words, the roadmap not read yet, All projects' order
const PR = (item, horizon, place, o = {}) => ({ item, title: `title of ${item}`, parent: 'RM-1', horizon, rev: 3, status: 'planned', stage: 'S1', says: 'S1', left: 1, lanes: [], reason: 'no lane yet', startable: true, place, next: place === 1, project: 'p', ...o });
const PLANNED = [PR('RM-10', 'now', 1, { stage: 'S2', says: 'S2', left: 3, lanes: [{ lane: 'seabed', group: 'archived' }, { lane: 'gen', group: 'needs' }], reason: 'lane seabed is archived' }), PR('RM-11', 'now', 2, { stage: 'Owner', says: '"Owner pastes the checklist"', left: 2 }),
  PR('RM-12', 'next', 3), PR('RM-13', 'next', 4), PR('RM-14', null, 5, { stage: null, says: null, left: 0 }), PR('RM-15', 'later', 6)];
const groupHtml = (h, k) => { const i = h.indexOf(`<section class="lgroup g-${k}"`); assert.ok(i >= 0, k); return h.slice(i, h.indexOf('</section>', i)); };
const text = h => h.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');

test('lanes-planned S3: Planned after Waiting with its count and order line; now drawn, next / no horizon / later folded with counts; each row the item chip and its L: chips', () => {
  const rows = [ROW('w', { group: 'waiting', state: 'held' }, { position: 1 }), ROW('l', { group: 'land', state: 'landing' })], h = lanes({ lanes: rows, planned: PLANNED }, ctx());
  assert.deepEqual([...h.matchAll(/<section class="lgroup g-(\w+)"/g)].map(m => m[1]), ['waiting', 'planned', 'land'], 'Planned right after Waiting');
  const g = groupHtml(h, 'planned');
  // S6 (5.3 step 2): the order binds, so the heading says start order and the first startable row is marked next
  assert.match(g, /<h2 class="lgh" id="lg-planned">Planned <b>6<\/b><\/h2><p class="lorder small mute">in start order: horizon now first, then the roadmap&#39;s order\. Not queued: Norn queues the next stage of a finished plan; the controller or a check-in starts any other, unless it waits on a person or another home; a first run past place 3 needs a why<\/p>/);
  assert.deepEqual([...g.matchAll(/id="plan-p\.(RM-\d+)"[^]*?<\/article>/g)].filter(m => /class="chip ok plan-next"/.test(m[0])).map(m => m[1]), ['RM-10'], 'the first row marked next, no other');
  assert.match(g, /<span class="chip ok plan-next" title="the first row in the start order \(norn road next marks it\)">next<\/span>/, 'its next stage can be a person\'s own step: nothing to start');
  assert.match(groupHtml(h, 'waiting'), /<p class="lorder small mute">in fill order: a fix for a red main, then priority \(landing first\), then oldest<\/p>/);
  const drawn = g.split('<details')[0];
  assert.deepEqual([...drawn.matchAll(/<article class="lrow lplan" id="plan-p\.(RM-\d+)"/g)].map(m => m[1]), ['RM-10', 'RM-11'], 'horizon now drawn');
  assert.deepEqual([...g.matchAll(/<details class="lplan-fold" data-hz="(\w+)"><summary class="small">([^<]+) <b>(\d+)<\/b><\/summary>/g)].map(m => `${m[1]}:${m[2]}:${m[3]}`), ['next:next:2', 'none:no horizon:1', 'later:later:1'], 'the rest folded, one line each with its count');
  const r10 = g.slice(g.indexOf('id="plan-p.RM-10"'), g.indexOf('id="plan-p.RM-11"'));
  assert.equal([...r10.matchAll(/<a class="rid r-rm plan-rm" data-rid="RM-10" data-project="p" href="\?project=p&amp;tab=roadmap#rm-RM-10" title="title of RM-10">RM-10<\/a>/g)].length, 1, 'S2\'s item chip, titled');
  assert.match(r10, /<a class="rid r-l" href="#" data-rid="L:seabed" data-project="p" title="lane seabed: archived">L:seabed<\/a> <a class="rid r-l" href="#" data-rid="L:gen" data-project="p" title="lane gen: needs">L:gen<\/a>/, 'its lanes as L: chips of its project (prose.mjs idChip), the group in the title');
  assert.match(r10, /<div class="lnow small" title="S2 next, 3 stages left - lane seabed is archived">/, 'the next stage, how many left, why not started');
  assert.match(g, /id="plan-p\.RM-11"[^]*?<div class="lnow small" title="&quot;Owner pastes the checklist&quot; next, 2 stages left - no lane yet">/, 'a stage without a code, whole');
  assert.match(g, /id="plan-p\.RM-14"[^]*?no stage named - no lane yet/);
  assert.doesNotMatch(g, /class="rowacts"|class="lstrip|class="ltrack/, 'no LANE record: no action, strip or track');
  assert.match(lanes({ lanes: [] }, ctx()), /<b>Planned<\/b> = roadmap items, not lanes, with work left and no run queued or running; a row names the lanes its item has\./, 'the help line of 5.1');
  assert.deepEqual([...g.matchAll(/aria-label="(Planned, [^"]+)" title="([^"]+)"/g)].map(m => [m[1], m[2]]).at(-2), ['Planned, no horizon', 'Planned, no horizon']);
});

// eleven lanes with nothing queued stood under "in fill order: ... then priority (landing first), then oldest", newest activity first (23 December)
test('the page: the line over Waiting says the order its rows stand in - the fill order of the queued ones, newest activity first for the rest', () => {
  const queued = (n, position) => ROW(n, { group: 'waiting', state: 'held', run: 'RUN-1' }, { position }), idle = n => ROW(n, { group: 'waiting', state: 'idle' });
  const over = rows => { const g = groupHtml(lanes({ lanes: rows }, ctx()), 'waiting'); return [g.match(/<p class="lorder small mute">([^<]*)<\/p>/)[1], [...g.matchAll(/id="lane-(\w+)"/g)].map(m => m[1])]; };
  assert.deepEqual(over([idle('c'), idle('a'), idle('b')]), ['none is queued: newest activity first', ['c', 'a', 'b']]);
  assert.deepEqual(over([queued('b', 2), queued('a', 1)]), ['in fill order: a fix for a red main, then priority (landing first), then oldest', ['a', 'b']]);
  assert.deepEqual(over([idle('d'), queued('b', 2), idle('c'), queued('a', 1)]), ['the queued ones first, in fill order: a fix for a red main, then priority (landing first), then oldest; then the others, newest activity first', ['a', 'b', 'd', 'c']]);
});

// one open question held eleven lanes for two days: the page said "Needs you 0" beside the header's "2 need you", and each lane's story "nothing open" (23 December).
// The question names no lane it holds, so it is a row of its own, once, and the lanes stay under Waiting
test('a question every idle lane waits for is one row under Needs you, counted once, and the Open line of each lane it holds names it', () => {
  const s = mkTmp('lanes-board-'); for (const n of ['reef', 'kelp']) record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  const q = record(s, { kind: 'question', ev: 'create', by: 'controller', data: { lane: 'gone', title: 'What runs next?', options: [{ key: 'a', text: 'reef' }, { key: 'b', text: 'kelp' }] } }).id;
  const draw = () => { const rows = rowsOf(s).map(l => ({ ...l, project: 'p' })), h = lanes({ lanes: rows }, ctx({ now: Date.now(), laneOpen: new Set(['p:reef', 'p:kelp']) })); return { h, groups: ['reef', 'kelp'].map(n => rows.find(l => l.name === n).st.group), open: ['reef', 'kelp'].map(n => text(/<div class="ls-open"><dt>Open<\/dt><dd>([^]*?)<\/dd>/.exec(rowHtml(h, n))[1])) }; };
  const a = draw(), g = groupHtml(a.h, 'needs');
  assert.deepEqual(a.groups, ['waiting', 'waiting'], 'the lanes stay where they are');
  assert.match(g, /<h2 class="lgh" id="lg-needs">Needs you <b>1<\/b><\/h2>/); assert.match(a.h, /data-show="needs"[^>]*>[^]*?Needs you[^]*?1/, 'and its chip');
  assert.equal(text(g.slice(g.indexOf('<div class="lmain">'))).replace(/\s+/g, ' '), `${q} What runs next? 2 lanes wait for this answer: nothing runs or is queued Answer`);
  assert.match(g, new RegExp(`<button class="primary" data-act="cw-panel" data-id="${q}">Answer</button>`));
  assert.deepEqual(a.open, Array(2).fill(`${q} open question: every idle lane waits for it`));
  record(s, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'a', via: 'chat' } });
  const b = draw(); assert.doesNotMatch(b.h, /g-needs/, 'answered: no row'); assert.deepEqual(b.open, ['nothing open', 'nothing open']);
  const own = record(s, { kind: 'question', ev: 'create', by: 'controller', data: { lane: 'reef', title: 'Which reef?', options: [{ key: 'a', text: 'north' }, { key: 'b', text: 'south' }] } }).id, c = draw(), needs = groupHtml(c.h, 'needs');
  assert.deepEqual([c.groups, [...needs.matchAll(/<article [^>]*id="([^"]+)"/g)].map(m => m[1])], [['needs', 'waiting'], ['lane-reef']], 'a lane that asks it is its row: no second one');
  assert.match(needs, /Needs you <b>1<\/b>/); assert.match(c.open[0], new RegExp(`^${own} open question`)); assert.equal(c.open[1], 'nothing open', 'it is about that lane: no other waits for it');
});

test('lanes-planned S3: the Planned chip hides and shows the group (on by default, in &show=); the text filter reads title, id and lanes; null = not read yet; never "No LANE records." alone', () => {
  const run = ROW('go', { group: 'running', state: 'running', run: 'RUN-1' }, { run_state: 'running' }), two = PLANNED.slice(0, 2);
  const h = lanes({ lanes: [run], planned: two }, ctx());
  assert.match(h, /data-act="lane-show" data-show="planned"[^>]*>[^]*?Planned[^]*?2/, 'the filter chip with its count');
  assert.equal((h.match(/<article class="lrow/g) || []).length, 3, 'one running lane and two planned items: three rows');
  const off = lanes({ lanes: [run], planned: two }, ctx({ laneShow: ALL.filter(k => k !== 'planned') }));
  assert.doesNotMatch(off, /g-planned|lplan/, 'the chip off: no Planned group'); assert.match(off, /data-show="planned" aria-pressed="false"/);
  assert.deepEqual([...pageState('lanes', new URLSearchParams(`show=${ALL.join(',')},bogus`)).laneShow], ALL, '&show= keeps every LANE_SHOW id, planned among them');
  assert.match(lanes({ lanes: [], planned: two }, { now: NOW, laneOpen: new Set() }), /g-planned/, 'on by default');
  // index.html applyFilters hides a [data-rows="lanes"] .lrow whose text lacks the filter: a planned row is one, with its title, id and lanes in its text
  const board = h.slice(h.indexOf('data-rows="lanes"')), r = text(board.slice(board.indexOf('id="plan-p.RM-10"'), board.indexOf('</article>', board.indexOf('id="plan-p.RM-10"'))));
  for (const w of ['title of RM-10', 'RM-10', 'L:seabed', 'L:gen']) assert.ok(r.includes(w), w);
  const none = lanes({ lanes: [], planned: null }, ctx());
  assert.match(none, /<h2 class="lgh" id="lg-planned">Planned <b>\?<\/b><\/h2>[^]*?The roadmap is not read yet\./); assert.doesNotMatch(none, /No LANE records|nothing planned/i);
  assert.doesNotMatch(lanes({ lanes: [], planned: two }, ctx()), /No LANE records/, 'planned rows and no lane: the rows, not "No LANE records."');
  assert.match(lanes({ lanes: [], planned: [] }, ctx()), /No LANE records\./, 'no lane and nothing planned: as before');
});

test('lanes-planned S3: under All projects the Planned rows go by horizon, then project, then place; each row tags its project', () => {
  const rows = [PR('RM-a-2', 'next', 2, { project: 'zeta' }), PR('RM-b-1', 'now', 1, { project: 'kestrel' }), PR('RM-a-1', 'now', 1, { project: 'zeta' }), PR('RM-b-3', 'next', 3, { project: 'kestrel' }), PR('RM-b-2', 'now', 2, { project: 'kestrel' })];
  const g = groupHtml(lanes({ lanes: [], planned: rows }, ctx({ project: 'all' })), 'planned');
  assert.deepEqual([...g.matchAll(/id="plan-(\w+)\.(RM-[\w-]+)"/g)].map(m => `${m[1]}.${m[2]}`), ['kestrel.RM-b-1', 'kestrel.RM-b-2', 'zeta.RM-a-1', 'kestrel.RM-b-3', 'zeta.RM-a-2']);
  assert.match(g, /id="plan-zeta\.RM-a-1"[^]*?<div class="lhead"><span class="id">zeta<\/span> <a class="rid r-rm plan-rm" data-rid="RM-a-1" data-project="zeta"/, 'the project tag first, as on a lane row');
});

// lanes-planned S4 (PLAN 5.4, DEC-b-345): the horizon select on a planned row of one project - one POST /api/roadmap/edit with the row's rev,
// the row moved from the reply's tree; a refusal said on the row and the rows reloaded; none clears; no control under All projects
const TREE = hz => ({ themes: [{ kind: 'theme', id: 'RM-1', children: ['RM-10', 'RM-11', 'RM-12', 'RM-13', 'RM-14', 'RM-15'].map((id, i) => ({ kind: 'item', id, horizon: id in hz ? hz[id] : PLANNED[i].horizon, rev: id in hz ? 9 : 3, children: [] })) }] });
const planC = (post, planned = PLANNED) => { const n = { post: [], render: 0, repaint: 0 }, S = { last: { lanes: [], planned: planned.map(r => ({ ...r })) }, laneRefused: {} };
  return { n, S, c: { S, post: (u, b) => { n.post.push([u, b]); return post(u, b); }, render: async () => { n.render++; }, lanesRepaint: () => { n.repaint++; } } }; };
const sel = (item, value, project = 'p') => ({ dataset: { project, item, rev: '3' }, value });

test('lanes-planned S4: a planned row of one project has a horizon select (now / next / later / none) with its rev; none under All projects', () => {
  const g = groupHtml(lanes({ lanes: [], planned: PLANNED }, ctx({ project: 'p' })), 'planned'), r11 = g.slice(g.indexOf('id="plan-p.RM-11"'), g.indexOf('</article>', g.indexOf('id="plan-p.RM-11"')));
  assert.match(r11, /<select class="plan-hz" data-act="plan-hz" data-project="p" data-item="RM-11" data-rev="3" aria-label="horizon of RM-11"[^>]*>/);
  assert.deepEqual([...r11.matchAll(/<option value="(\w*)"( selected)?>(\w+)<\/option>/g)].map(m => `${m[1]}:${m[3]}${m[2] ? '*' : ''}`), ['now:now*', 'next:next', 'later:later', ':none']);
  const r14 = g.slice(g.indexOf('id="plan-p.RM-14"')); assert.match(r14, /<option value="" selected>none<\/option>/, 'no horizon: none selected');
  assert.equal((g.match(/<select class="plan-hz"/g) || []).length, PLANNED.length, 'one per row, folded rows too');
  assert.doesNotMatch(lanes({ lanes: [], planned: PLANNED }, ctx({ project: 'all' })), /plan-hz/, 'under All projects no control (the Roadmap draws no edit there)');
});

test('lanes-planned S4: a change posts { id, rev, horizon } once to /api/roadmap/edit; the row moves to its new place from the reply\'s tree; none clears', async () => {
  const { planHz } = await import('../engine/dash/pages/lanes-acts.mjs');
  let done; const { n, S, c } = planC(() => new Promise(r => { done = r; }));
  const a = planHz(sel('RM-11', 'later'), c), b = planHz(sel('RM-11', 'later'), c);
  assert.equal(n.post.length, 1, 'a second change while the first is out posts nothing');
  assert.deepEqual(n.post[0], ['/api/roadmap/edit', { project: 'p', id: 'RM-11', rev: 3, horizon: 'later' }]);
  done({ ok: true, id: 'RM-11', seq: 9, tree: TREE({ 'RM-11': 'later' }) }); await a; await b;
  const r11 = S.last.planned.find(r => r.item === 'RM-11'); assert.deepEqual([r11.horizon, r11.rev], ['later', 9], 'horizon and rev from the reply\'s tree');
  assert.deepEqual(S.last.planned.map(r => r.item), ['RM-10', 'RM-12', 'RM-13', 'RM-14', 'RM-11', 'RM-15'], 'the roadmap order: now, next, none, later, each in tree order');
  assert.equal(n.repaint, 1); assert.equal(n.render, 0, 'repainted from the reply, nothing reloaded');
  const g = groupHtml(lanes(S.last, ctx({ project: 'p' })), 'planned'), later = g.slice(g.indexOf('data-hz="later"'));
  assert.match(later, /id="plan-p\.RM-11"[^]*?data-rev="9"/, 'drawn in the later fold with its new rev'); assert.doesNotMatch(g.split('<details')[0], /RM-11/, 'gone from horizon now');
  const z = planC(async () => ({ ok: true, tree: TREE({ 'RM-12': null }) }));
  await planHz(sel('RM-12', ''), z.c); assert.equal(z.n.post[0][1].horizon, '', 'none posts the empty horizon (the route stores null)');
  assert.deepEqual(z.S.last.planned.filter(r => r.horizon === null).map(r => r.item), ['RM-12', 'RM-14'], 'cleared: with the no-horizon rows, in tree order');
  const unchanged = planC(async () => ({})); await planHz(sel('RM-10', 'now'), unchanged.c); assert.equal(unchanged.n.post.length, 0, 'the same horizon posts nothing');
});

test('lanes-planned S4: a 409 shows its reason on the row and the rows reload', async () => {
  const { planHz } = await import('../engine/dash/pages/lanes-acts.mjs'), why = 'RM-13 changed elsewhere (seq 7; the page saw 3). Reload and edit again.';
  const { n, S, c } = planC(async () => { throw Object.assign(new Error(why), { status: 409 }); });
  await planHz(sel('RM-13', 'now'), c);
  assert.equal(n.render, 1, 'the rows reload'); assert.equal(S.last.planned.find(r => r.item === 'RM-13').horizon, 'next', 'nothing moved');
  const h = lanes(S.last, ctx({ project: 'p', laneRefused: S.laneRefused })), r13 = h.slice(h.indexOf('id="plan-p.RM-13"'), h.indexOf('</article>', h.indexOf('id="plan-p.RM-13"')));
  assert.match(r13, /<div class="lane-refused small">RM-13 changed elsewhere \(seq 7; the page saw 3\)\. Reload and edit again\.<\/div>/);
  const ok = planC(async () => ({ ok: true, tree: TREE({ 'RM-13': 'now' }) })); ok.S.laneRefused = { ...S.laneRefused };
  await planHz(sel('RM-13', 'now'), ok.c); assert.deepEqual(ok.S.laneRefused, {}, 'a later edit that lands clears the refusal');
});

test('lanes-planned S4 (the S3 gap): a planned row\'s item chip carries its project under All projects (index.html passes data-project to ridGo); the select posts on change', () => {
  const html = fs.readFileSync(fileURLToPath(new URL('../engine/dash/index.html', import.meta.url)), 'utf8');
  assert.match(html, /const rid = e\.target\.closest\('a\[data-rid\]'\);[^\n]*\n\s*if \(rid\) \{ e\.preventDefault\(\); ridGo\(rid\.dataset\.rid, rid\.dataset\.project\); return; \}/);
  assert.match(html, /ACTS\[e\.target\.dataset\.act\]\(e\.target, C, e\)/);
  const b = { tagName: 'SELECT' };
  const table = pageActions({ count: () => assert.fail('opening a select is not an edit') });
  table['plan-hz'](b, {}, { type: 'click' });
});

// readable-text S4 (PLAN section 5, RM-b-30): a lane's texts go through the one renderer (prose.mjs) - the row's line, the story's rulings and
// the run's status line inline, its Findings as a block in place of the Docs markdown (one renderer, the same marks); the row's title stays
// plain text, and the story's id chips are prose.mjs idChip (no page builds the anchor)
test('readable-text S4: the row line, the rulings and the status line inline; Findings through renderProse; the title plain; the chips are idChip', () => {
  const line = 'RUN-b-12 failed: tests/dash-latency.test.mjs:82 red, 2 !== 1 - the controller moves it next';
  const r = ROW('a', { group: 'needs', state: 'waits-you', run: 'RUN-b-12' }, { line, ask: 'Q-b-8' });
  const det = { asks: [{ id: 'Q-b-7', open: false, title: 'Merge PR #12 for lane ci-fix?', answer: { by: 'owner', at: '2026-11-19T11:00:00Z', choice: 'a', text: 'yes, after RUN-b-9 DONE' } }], prs: [], plan: null, outputs: [], dir: 'notes/a', findings: null };
  const cx = ctx({ prose: { p: { lanes: ['ci-fix'], repo: 'o/r' } }, laneOpen: new Set(['p:a']), laneDetail: 'p:a', laneDet: det }), h = rowHtml(lanes({ lanes: [r] }, cx), 'a');
  const now = h.match(/<div class="lnow small" title="([^"]*)">([^]*?)<\/div>(?=<div class="l|<div class="rowacts|$)/);
  assert.equal(now?.[1], 'RUN-b-12 failed: tests/dash-latency.test.mjs:82 red, 2 !== 1 - the controller moves it next', 'the title: the line as plain text');
  assert.match(now?.[2] ?? '', /^<span class="prose pinline"><a class="rid r-run" href="#" data-rid="RUN-b-12" data-project="p">RUN-b-12<\/a> failed: <span class="ppath" data-path="tests\/dash-latency\.test\.mjs" data-project="p" data-line="82">/);
  assert.match(now?.[2] ?? '', /<span class="pop pmono">!==<\/span>/);
  const decided = h.match(/<div class="ls-decided"><dt>Decided<\/dt><dd>([^]*?)<\/dd><\/div>/)?.[1] ?? '';
  assert.match(decided, /^<span class="ls-item"><a class="rid r-q" href="#" data-rid="Q-b-7" data-project="p" title="owner, [^"]+">Q-b-7<\/a> <span class="prose pinline">Merge <a class="rid r-pr" href="https:\/\/github\.com\/o\/r\/pull\/12"[^]*lane <a class="rid r-l" href="#" data-rid="L:ci-fix" data-project="p">ci-fix<\/a>/);
  assert.match(decided, /<span class="mute">→ <span class="prose pinline">\(a\) yes, after <a class="rid r-run" href="#" data-rid="RUN-b-9" data-project="p">RUN-b-9<\/a> <span class="chip done">DONE<\/span>/);
  assert.match(h.match(/<div class="ls-open">[^]*?<\/div>/)?.[0] ?? '', /<a class="rid r-q" href="#" data-rid="Q-b-8" data-project="p">Q-b-8<\/a> open question/, 'the open question: an idChip');
  const findings = '## Summary\n\n- **D-06 fixed.** `Pause` refused home-prefixed run ids (RUN-b-12) with a 400; see engine/dash/routes/runs.mjs:263.';
  const d = laneDetail({ findings: { text: findings, file: 'NOTES.md', at: '2026-12-02T10:00:00Z', run: 'RUN-b-12' }, outputs: [], dir: 'notes/a', status_line: 'RM-b-9 contract: K16 31->0, tests green; pushed bc77b18' }, { project: 'p', prose: { p: { repo: 'o/r' } } });
  const find = d.match(/<div class="lane-find">([^]*?)<\/div><\/div>\s*<div class="lane-det-sec" id="lane-outputs">/)?.[1] ?? '';
  assert.match(find, /^<div class="prose"><p class="ph"><b>Summary<\/b><\/p>/, 'Findings: the renderer, a heading as a bold line');
  assert.match(find, /<li><strong>D-06 fixed\.<\/strong> <code>Pause<\/code> refused home-prefixed run ids <span class="pnb">\(<a class="rid r-run" href="#" data-rid="RUN-b-12" data-project="p">RUN-b-12<\/a><\/span>\)/);
  assert.match(find, /data-path="engine\/dash\/routes\/runs\.mjs" data-project="p" data-line="263"/, 'a path with its line');
  assert.doesNotMatch(d, /class="md lane-find"/, 'not the Docs markdown');
  assert.match(d, /<div class="lane-status small mute" title="the run's own last summary line"><span class="prose pinline"><a class="rid r-rm"[^]*<span class="pba"[^]*pushed <a class="rid r-sha"/, 'the status line inline');
  const src = fs.readFileSync(new URL('../engine/dash/pages/lanes.mjs', import.meta.url), 'utf8');
  assert.match(src, /import \{[^}]*\bidChip\b[^}]*\} from '\.\.\/prose\.mjs'/); assert.doesNotMatch(src, /ridLink|<a data-rid=/, 'no hand-built story chip');
});
