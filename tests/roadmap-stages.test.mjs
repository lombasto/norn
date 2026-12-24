// roadmap-stages S1 (DEC-a-790): an item whose linked branches are all on main but which declares a stage no run has carried is not
// shipped / merged - a branch on main proves what was built, not that the declared stages are finished. It reads started (row 10),
// its why the stage count, the branches on main and the next stage. Pure over a synthetic world; the --stages rows of norn road on a temp state.
// reads: engine/bin/cmd/planning.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { derive, worldOf, renderItem, loadRoadmap, unplacedOf } from '../engine/lib/roadmap.mjs';
import { nextStage, plannedRows } from '../engine/lib/planned.mjs';
import { record } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { roadmap as roadmapPage } from '../engine/dash/pages/roadmap.mjs';
import { rmSlim } from '../engine/dash/routes/roadmap.mjs';

const NOW = Date.parse('2030-01-10T12:00:00Z'), DAY = 864e5;
const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const run = (id, lane, { state = 'exited', outcome = 'done', start = 2, end = 1, stage } = {}) => ({
  id, kind: 'run', state, created: iso(NOW - start * DAY), data: { lane, stage, kind: 'worker' }, ...(state === 'exited' ? { end: { outcome } } : {}),
  history: [{ ev: state === 'queued' ? 'queue' : 'start', ts: iso(NOW - start * DAY), data: {} }, ...(state === 'exited' ? [{ ev: 'end', ts: iso(NOW - end * DAY), data: { outcome } }] : [])] });
const recd = (id, kind, state) => ({ id, kind, state, created: iso(NOW - 5 * DAY), data: {}, history: [] });
const W = (o = {}) => worldOf({ now: NOW, items: Object.fromEntries((o.items || []).map(x => [x.id, x])), branches: o.branches || { 'feat/a': { exists: true, merged: true, installed: false } },
  hasInstall: !!o.install });
const node = (links, stages = []) => ({ id: 'RM-2', kind: 'item', title: 'x', note: '', links, stages, horizon: null, caveat: null, legacy: null, state: 'open', dropped: null,
  parent: 'RM-1', created: iso(NOW - 9 * DAY) });
const S1 = run('RUN-1', 'a', { stage: 'S1', start: 3, end: 2.5 }), S2 = run('RUN-2', 'a', { stage: 'S2', start: 2, end: 1 });

test('every branch on main and every declared stage ran DONE: shipped (unchanged)', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1, S2] }));
  assert.deepEqual([d.row, d.status, d.phase], [4, 'shipped', 'past']);
});

test('every branch on main, a declared stage never ran: started, the why names the done count, the branch on main and the next stage', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build', 'S3 measure']), W({ items: [S1, S2] }));
  assert.deepEqual([d.row, d.status, d.phase], [10, 'started', 'present']);
  assert.equal(d.why, '2/3 stages DONE, 1 branch on main; next: S3 measure');
  assert.deepEqual(d.progress, { done: 3, total: 4 }, 'the stages and the branch at its target, as for any item');
});

// 23 December: "The Controller tab and the Inbox page go" (X2) stood as planned 12 days after X2a to X2f had taken both away. No record says which part is the last: over six weeks of two projects
// every part so far was done 24 times with one still to come (126 h later at most), and six of those times the whole item would have read shipped had the parts ended their stage
test('a declared stage that ran in lettered parts names them in place of "planned", and stays open', () => {
  const part = (id, stage, o) => run(id, 'a', { stage, start: 1.5, end: 1, ...o }), at = (stages, items) => derive(node(['lane:a'], stages), W({ items }));
  const open = d => d.stages.filter(s => s.state === 'planned').map(s => [s.key, s.parts ?? null]), decl = ['S1 plan', 'S2 build'], two = [S1, part('RUN-2', 'S2a'), part('RUN-3', 'S2c', { end: 0.5 })];
  const d = at(decl, two), flags = { claimed: null, drift: [], idle: null, gone: [] };
  assert.deepEqual([d.status, d.why, open(d)], ['started', '3/4 stages DONE; next: S2 build (S2a, S2c done)', [['S2 build', 'S2a, S2c done']]]);
  assert.deepEqual(nextStage(d), { key: 'S2', left: 1 }, 'norn road next');
  assert.ok(renderItem({ ...node([]), ...d, flags, children: [] }).includes('      - S2 build: S2a, S2c done'), 'norn road show');
  const page = roadmapPage({ project: 'p', generated: iso(NOW), themes: [rmSlim({ id: 'RM-1', kind: 'theme', title: 'T', state: 'open', counts: {}, children: [{ ...node([]), ...d, flags, children: [] }] })], unplaced: [], counts: {} }, { project: 'p', rm: {}, now: NOW });
  assert.deepEqual(/title="([^"]*)"><i><\/i>S2 build<small>([^<]*)</.exec(page)?.slice(1), ['2 run(s)', 'S2a, S2c done'], 'the Roadmap page');
  const bad = at(decl, [S1, two[1], part('RUN-3', 'S2c', { end: 0.5, outcome: 'stopped' })]);
  assert.deepEqual([bad.why, open(bad)], ['RUN-3 ended stopped 1 d ago', [['S2 build', 'S2a done, S2c ended stopped']]]);
  assert.deepEqual(open(at(['S2 build', 'S2b review'], [part('RUN-2', 'S2b'), part('RUN-3', 'S20'), part('RUN-4', 'S2plan')])), [['S2 build', null]], 'S2b is declared itself, S20 is another stage');
  assert.deepEqual(open(at(['b/S2 build'], two)), [['S2 build', null]], 'lane b\'s stage has no part on lane a');
});

// 23 December: two finished reviews read "REVIEW next, 4 stages left - lane helper has no record". A read-only helper run stores the word helper where a worker's run names its lane
test('a helper run gives its item no lane: its row names none, the start order says "no lane yet", and it is no unplaced lane', () => {
  const h = (id, o) => { const r = run(id, 'helper', o); return { ...r, data: { ...r.data, kind: 'cli', role: 'helper' } }; }, n = node(['run:RUN-1', 'run:RUN-2'], ['REVIEW read it', 'CHECK each finding']);
  const w = W({ items: [h('RUN-1'), h('RUN-2', { end: 0.5 })] }), d = derive(n, w);
  assert.deepEqual(d.stages.filter(s => s.run).map(s => [s.key, s.lane, s.runs, s.state]), [['RUN-2', null, 2, 'done']]);
  assert.deepEqual(plannedRows([{ ...n, ...d }]).map(r => [r.stage, r.lanes, r.reason]), [['REVIEW', [], 'no lane yet']]);
  assert.deepEqual(unplacedOf([], w), []);
});

// a run started without --item is on no link; the declared row names its lane and stage, and that is the same run
test('a declared <lane>/<stage> finds the run of exactly that lane and stage with no link: not another lane\'s, nor one from before the item', () => {
  const at = (id, lane, stage, o) => run(id, lane, { stage, ...o }), st = (...items) => derive(node([], ['notes/D1 the notes moved']), W({ items })).stages.map(s => [s.key, s.state, s.run ?? null]);
  assert.deepEqual(st(at('RUN-1', 'notes', 'd1')), [['d1', 'done', 'RUN-1']]);
  assert.deepEqual(st(at('RUN-1', 'other', 'D1'), at('RUN-2', 'notes', 'D2'), at('RUN-3', 'notes', 'D1', { start: 20, end: 19 })), [['D1 the notes moved', 'planned', null]]);
});

test('the newest run ended badly: row 10 keeps its words for that case', () => {
  const bad = run('RUN-3', 'a', { stage: 'S2', outcome: 'stopped', start: 1, end: 0.5 });
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build', 'S3 measure']), W({ items: [S1, bad] }));
  assert.deepEqual([d.row, d.status], [10, 'started']);
  assert.match(d.why, /^RUN-3 ended stopped/);
});

test('no run at all (a branch link only), stages declared: started, n branches on main; next: the first planned stage', () => {
  const d = derive(node(['branch:feat/a'], ['S1 plan', 'S2 build']), W());
  assert.deepEqual([d.row, d.status, d.phase], [10, 'started', 'present']);
  assert.equal(d.why, '1 branch on main; next: S1 plan');
});

test('a planned stage left and a queued run: queued wins (row 6 / 7); an open question linked: waiting', () => {
  const q = run('RUN-5', 'a', { state: 'queued', start: 0.1 });
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [q] })).row], [6]);
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1, q] }))].map(d => [d.row, d.status])[0], [7, 'building']);
  const d = derive(node(['lane:a', 'branch:feat/a', 'q:Q-1'], ['S1 plan', 'S2 build']), W({ items: [S1, recd('Q-1', 'question', 'open')] }));
  assert.deepEqual([d.row, d.status], [3, 'waiting']);
});

test('an install target: branches on main, not installed, a planned stage left: started, not merged', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1], install: true }));
  assert.deepEqual([d.row, d.status], [10, 'started']);
  assert.equal(d.why, '1/2 stages DONE, 1 branch on main; next: S2 build');
});

test('no declared stages and every branch on main: shipped (unchanged: nothing is planned)', () => {
  assert.deepEqual([derive(node(['branch:feat/a']), W())].map(d => [d.row, d.status])[0], [4, 'shipped']);
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a']), W({ items: [S1] }))].map(d => [d.row, d.status])[0], [4, 'shipped']);
});

// stage-landed S1 (DIR-b-36): a stage whose last run ended stopped / handoff and whose work then reached main reads done (landed), whatever
// word its run ended with: its work on main (the branches scan's fact, W.scan; merge-credit MC1), else a deliverable of its lane merged after that run ended
// round 2: only a stage that BUILT something (a run whose start base differs from its end head) can land; the tests' runs start on BASE
const HEAD = 'a57798b46cbb4127923f014f3c9984e71e66584b', BASE = '633a514b0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c';
const ended = (id, stage, outcome, { start = 2, end = 1, head, base = BASE } = {}) => { const r = run(id, 'a', { stage, outcome, start, end });
  return { ...r, data: { ...r.data, ...(base ? { base } : {}) }, end: { outcome, ...(head ? { head } : {}) } }; };
const Wl = ({ items = [], scan = {}, dlv = [] } = {}) => worldOf({ now: NOW, items: Object.fromEntries(items.map(x => [x.id, x])), scan, dlv });
const dlvRow = (id, merged) => ({ id, branch: 'norn/a', lane: 'a', state: 'merged', target: 'main', days: 0, done_utc: iso(NOW - 3 * DAY), merges: merged.map(t => iso(NOW - t * DAY)), prs: [] });
const show = (n, d) => renderItem({ ...n, ...d, flags: { claimed: null, drift: [], idle: null, gone: [] }, children: [] });

test('a stopped stage whose head is on main reads done (landed after a stopped run), counts in n/m stages DONE, the item ships, the stuck row clears', () => {
  for (const out of ['stopped', 'handoff']) {
    const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', out, { head: HEAD })], scan: { 'RUN-2': { own: 1, on_main: 'yes' } } }));
    const s2 = d.stages.find(s => s.key === 'S2');
    assert.equal(s2.state, 'done', out); assert.deepEqual(s2.settled && [s2.settled.after, s2.settled.how], [out, 'a57798b4 on main']);
    assert.deepEqual([d.row, d.status, d.why], [11, 'shipped', 'all 2 stages DONE, no branch linked']);
    assert.deepEqual(d.progress, { done: 2, total: 2 });
    assert.equal(d.stuck.stopped_row, 0, 'the landed stage is a merge of the episode');
    const lines = show(n, d);
    assert.ok(lines.includes(`      - S2 (a): done (landed after a ${out} run: a57798b4 on main) RUN-2`), lines.join('\n'));
    assert.ok(!lines.some(l => /stopped in a row/.test(l)), lines.join('\n'));
  }
});

test('a stopped stage whose lane deliverable merged after it ended reads done, the merge named; the item ships with its branch at the target', () => {
  const d = derive(node(['lane:a'], ['S1 plan', 'S2 build']), Wl({ items: [S1, ended('RUN-2', 'S2', 'stopped', { head: HEAD })], dlv: [dlvRow('DLV-1', [0.5])] }));
  const s2 = d.stages.find(s => s.key === 'S2');
  assert.equal(s2.state, 'done'); assert.equal(s2.settled.how, `DLV-1 merged ${iso(NOW - 0.5 * DAY).slice(0, 16)}Z`);
  assert.deepEqual([d.row, d.status], [4, 'shipped']); assert.deepEqual(d.progress, { done: 3, total: 3 });
});

// 24 December: S2 stopped ("the approach does not work") and its two commits were thrown away, S3 went another way and landed, and S2 read "done (landed after a stopped run: DLV-1
// merged ..)" while the Runs page said "2 commits on no branch"
test('a later merge of the lane does not land a stopped stage whose commits are on no branch any more; the merge of its own tip does', () => {
  const S3 = run('RUN-3', 'a', { stage: 'S3', start: 0.8, end: 0.7 }), stopped = ended('RUN-2', 'S2', 'stopped', { head: HEAD });
  const at = (on_main, dlv = {}) => { const s = derive(node(['lane:a'], ['S1 plan', 'S2 build', 'S3 more']), Wl({ items: [S1, stopped, S3], scan: on_main ? { 'RUN-2': { own: 2, on_main } } : {}, dlv: [{ ...dlvRow('DLV-1', [0.5]), ...dlv }] })).stages.find(s => s.key === 'S2');
    return [s.state, s.settled?.how ?? null]; }, merged = ['done', `DLV-1 merged ${iso(NOW - 0.5 * DAY).slice(0, 16)}Z`];
  assert.deepEqual(at('gone'), ['stopped', null]);
  assert.deepEqual(at('gone', { done_tip: HEAD }), merged, 'a squash of this very tip');
  assert.deepEqual(at('no'), merged, 'off main says every scan before the merge: a stage just merged read stopped until the next one');
  for (const quiet of ['unknown', null]) assert.deepEqual(at(quiet), merged, 'git gave no answer: the merge after it stands');
});

test('a lane carrying stages one after another: an EARLIER merge never marks a later stopped stage done', () => {
  const S2d = run('RUN-2', 'a', { stage: 'S2', start: 2, end: 1.5 }), S3 = ended('RUN-3', 'S3', 'stopped', { start: 1, end: 0.5, head: HEAD });
  const d = derive(node(['lane:a'], ['S1 plan', 'S2 build', 'S3 more']), Wl({ items: [S1, S2d, S3], dlv: [dlvRow('DLV-1', [1.2])], scan: { 'RUN-3': { own: 1, on_main: 'no' } } }));
  const s3 = d.stages.find(s => s.key === 'S3');
  assert.equal(s3.state, 'stopped'); assert.equal(s3.settled, undefined);
  assert.deepEqual([d.status, d.progress], ['started', { done: 3, total: 4 }], 'S1, S2 and the branch; not S3');
});

// 24 December: with every branch on main and no declared stage left an item read shipped while its newest stage had stopped or handed off: 20 times in six weeks here, for up to 6 days,
// and every one of them went on
test('every branch on main, and the newest stage stopped or handed off with nothing merged since: started, that run named', () => {
  const at = (r, { merged = 1.2, dlv = {}, scan = {}, shas = {} } = {}) => { const d = derive(node(['lane:a']), worldOf({ now: NOW, items: Object.fromEntries([S1, r].map(x => [x.id, x])), dlv: [{ ...dlvRow('DLV-1', [merged]), ...dlv }], scan, shas })); return [d.row, d.status, d.why]; };
  const S2of = (out, o) => ended('RUN-2', 'S2', out, { start: 1, end: 0.4, head: HEAD, ...o }), shipped = [4, 'shipped', '1 branch on main'];
  for (const [out, w] of [['stopped', 'ended stopped'], ['handoff', 'handed off']]) assert.deepEqual(at(S2of(out), { scan: { 'RUN-2': { own: 1, on_main: 'no' } } }), [10, 'started', `RUN-2 ${w} 0 d ago`]);
  assert.deepEqual(at(S2of('stopped', { head: BASE })), [10, 'started', 'RUN-2 ended stopped 0 d ago'], 'a plan that stopped without a commit');
  assert.deepEqual(at(S2of('stopped'), { merged: 0.2 }), shipped, 'its lane merged after it');
  assert.deepEqual(at({ ...S2of('stopped', { head: BASE }), data: { lane: 'b', stage: 'S2', base: BASE } }, { dlv: { state: 'done', merges: [], superseded: { by: 'DLV-9', at: iso(NOW - 0.2 * DAY) } } }), [4, 'shipped', '1 branch superseded'], 'the work of the item reached main after it by another deliverable');
  const cut = { ...S2of('stopped'), state: 'killed' }; cut.history = [cut.history[0], { ev: 'kill', ts: iso(NOW - 0.4 * DAY), by: 'controller', data: { why: 'a slot for lane y', intent: { kind: 'paused', hand: true } } }];
  assert.deepEqual(at(cut), shipped, 'a run stopped from outside says nothing of its stage');
  for (const step of ['MERGE', 'resolve', 'fix-ci', 'fix-main']) assert.deepEqual(at(ended('RUN-2', step, 'stopped', { start: 1, end: 0.4, head: BASE })), shipped, 'a run that only brings work to main and found nothing left to do');
  assert.deepEqual(at(S2of('stopped', { base: null }), { shas: { [HEAD]: true } }), shipped, 'an old run without its start on record, its commit on main');
});

// 24 December: "RUN-1 was killed", "S1 killed" stood on the Roadmap for a run the controller had paused; its Runs row and its lane's line say stopped ("killed" had read as work discarded, RM-a-134)
test('a run stopped from outside reads stopped in the why, on the stage and on the time line, as on the Runs page; one that died reads lost', () => {
  const at = (state, ...evs) => { const r = run('RUN-1', 'a', { stage: 'S1', state, start: 2 }), h = { claimed: null, drift: [], idle: null, gone: [] }, n = node(['lane:a'], ['S1 plan', 'S2 build']);
    Object.assign(r, { history: [r.history[0], ...evs.map(([ev, data]) => ({ ev, ts: iso(NOW - DAY), by: 'controller', data }))], end: state === 'exited' ? { outcome: 'crash', outcome_source: 'sweep' } : undefined });
    const d = derive(n, W({ items: [r] })), row = roadmapPage({ project: 'p', generated: iso(NOW), themes: [rmSlim({ id: 'RM-1', kind: 'theme', title: 'T', state: 'open', counts: {}, children: [{ ...n, ...d, flags: h, children: [] }] })], unplaced: [], counts: {} }, { project: 'p', rm: {}, now: NOW });
    return [d.why, /<i><\/i>S1<small>([^<]*)</.exec(row)[1], /title="(RUN-1 [a-z]+) /.exec(row)[1], /class="rmtlw"><b class="sg-[a-z]+">([^<]*)</.exec(row)[1], show(n, d).find(l => /- S1/.test(l)).trim()]; };
  const said = ['RUN-1 ended stopped 1 d ago', 'stopped', 'RUN-1 stopped', 'stopped', '- S1 (a): stopped RUN-1'];
  assert.deepEqual(at('killed', ['kill', { why: 'a slot for lane y', intent: { kind: 'paused', hand: true } }]), said);
  assert.deepEqual(at('exited', ['lost', { why: 'its claim was taken over' }], ['end', { outcome: 'crash' }]), said, 'Norn stopped it itself, and the sweep closed it');
  assert.deepEqual(at('exited', ['lost', { why: 'heartbeat 878 s old', supervisor_pid: 41312 }], ['end', { outcome: 'crash' }])[0], 'RUN-1 ended crash 1 d ago', 'a death the sweep found, from before it wrote causes');
  assert.deepEqual(at('lost', ['lost', { why: 'heartbeat 400 s old', cause: 'reboot' }]), ['RUN-1 was lost 1 d ago', 'lost', 'RUN-1 lost', 'lost', '- S1 (a): lost RUN-1']);
});

test('a stopped stage whose work is NOT on main reads as today: stopped, row 10, its run named, one stopped in a row', () => {
  for (const scan of [{ 'RUN-2': { own: 1, on_main: 'no' } }, {}]) {
    const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', 'stopped', { head: HEAD })], scan }));
    assert.equal(d.stages.find(s => s.key === 'S2').state, 'stopped');
    assert.deepEqual([d.row, d.status], [10, 'started']); assert.match(d.why, /^RUN-2 ended stopped/);
    assert.deepEqual(d.progress, { done: 1, total: 2 }); assert.equal(d.stuck.stopped_row, 1);
    assert.ok(show(n, d).includes('      - S2 (a): stopped RUN-2'));
  }
});

test('a stage whose last run ended done reads as today (its head on main or not): done, no landed words', () => {
  const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', 'done', { head: HEAD })], scan: { 'RUN-2': { own: 1, on_main: 'yes' } } }));
  const s2 = d.stages.find(s => s.key === 'S2');
  assert.deepEqual([s2.state, s2.settled], ['done', undefined]);
  assert.deepEqual([d.row, d.status, d.why], [11, 'shipped', 'all 2 stages DONE, no branch linked']);
  assert.ok(show(n, d).includes('      - S2 (a): done RUN-2'));
});

// merge-credit MC2: a stage whose last run ended DONE with commits the scan says are not on main, and no merge of its lane after it, is
// open: the item reads built (its pull request can still fail), not shipped. Unknown (no line, none, own 0) reads as before.
const done1 = (id = 'RUN-1', stage = 'S1', start = 3, end = 2.5) => ended(id, stage, 'done', { start, end, head: HEAD });
const notOn = { own: 2, on_main: 'no' }, dlvDone = { ...dlvRow('DLV-1', []), state: 'done' };
const mc2 = (o = {}) => derive(node(o.links || ['run:RUN-1'], o.stages || ['S1 x']), Wl({ items: o.items || [done1()], scan: o.scan ?? { 'RUN-1': notOn }, dlv: o.dlv || [dlvDone] }));
const rsw = d => [d.row, d.status, d.why];
test('MC2 (a): one stage DONE, 2 own commits not on main, its lane deliverable done and not merged: built, the run named', () => {
  assert.deepEqual(rsw(mc2()), [11, 'built', 'all 1 stage DONE; RUN-1 (a) not on main']);
});
test('MC2 (b): the same after the merge (the scan says yes): shipped', () => {
  assert.deepEqual(rsw(mc2({ scan: { 'RUN-1': { own: 2, on_main: 'yes' } } })), [11, 'shipped', 'all 1 stage DONE, no branch linked']);
});
test('MC2 (c): the scan says no, the deliverable of this DONE tip merged (a squash): shipped', () => {
  const dlv = [{ ...dlvRow('DLV-1', [1]), done_tip: HEAD }];
  assert.deepEqual(rsw(mc2({ dlv })), [11, 'shipped', 'all 1 stage DONE, no branch linked']);
  const viaLane = mc2({ links: ['lane:a'], dlv });   // a lane link reaches the deliverable: its merge closes the stage too
  assert.deepEqual([viaLane.row, viaLane.status, 'on_main' in viaLane.stages[0]], [4, 'shipped', false]);
  assert.equal(mc2({ links: ['lane:a'], dlv: [{ ...dlv[0], done_tip: BASE }] }).status, 'built');
});
test('MC2 (d): no scan line for the run: shipped, as today', () => {
  assert.deepEqual(rsw(mc2({ scan: {} })), [11, 'shipped', 'all 1 stage DONE, no branch linked']);
});
test('MC2 (e): the run made no commit (on_main none): shipped, as today', () => {
  assert.deepEqual(rsw(mc2({ scan: { 'RUN-1': { own: 0, on_main: 'none' } } })), [11, 'shipped', 'all 1 stage DONE, no branch linked']);
});
test('MC2 (f): two stages, the first on main, the second not: built, only the second run named', () => {
  const d = mc2({ links: ['run:RUN-1', 'run:RUN-2'], stages: ['S1 x', 'S2 y'], items: [done1(), done1('RUN-2', 'S2', 2, 1.5)], scan: { 'RUN-1': { own: 1, on_main: 'yes' }, 'RUN-2': notOn } });
  assert.deepEqual(rsw(d), [11, 'built', 'all 2 stages DONE; RUN-2 (a) not on main']);
});
test('MC2 (g): two open stages: the why names both runs in stage order', () => {
  const d = mc2({ links: ['run:RUN-2', 'run:RUN-1'], stages: ['S1 x', 'S2 y'], items: [done1('RUN-2', 'S2', 2, 1.5), done1()], scan: { 'RUN-1': notOn, 'RUN-2': notOn } });
  assert.deepEqual(rsw(d), [11, 'built', 'all 2 stages DONE; RUN-1 (a), RUN-2 (a) not on main']);
});
test('MC2 (h): road show ends an open stage line ", not on main"; the json row carries on_main false; neither once on main', () => {
  const n = node(['run:RUN-1'], ['S1 x']), a = mc2(), b = mc2({ scan: { 'RUN-1': { own: 2, on_main: 'yes' } } });
  assert.ok(show(n, a).includes('      - S1 (a): done RUN-1, not on main'), show(n, a).join('\n'));
  assert.equal(JSON.parse(JSON.stringify(a.stages))[0].on_main, false);
  assert.ok(show(n, b).includes('      - S1 (a): done RUN-1')); assert.ok(!('on_main' in b.stages[0]));
});
test('MC2 (i): an open item is present, and the stuck fold at its defaults raises no flag for its one DONE run', () => {
  const d = mc2({ items: [done1('RUN-1', 'S1', 5, 4)] });
  assert.deepEqual([d.status, d.phase, d.stuck.flag], ['built', 'present', null]);
});

// 22 December: 45 items whose work had merged weeks before read 'building' or 'built': the scan keeps a run's line for 30 days, and after that an
// earlier stage's tip counted as open for as long as its branch had a deliverable at a later tip
test('MC2 (j): no scan line, the branch went on to a later tip: open until that deliverable merges, shipped from then on', () => {
  const r = done1(), items = [{ ...r, end: { ...r.end, branch: 'norn/a' } }], at = o => mc2({ items, scan: {}, dlv: [{ ...dlvDone, done_tip: BASE, ...o }] });
  assert.deepEqual(rsw(at({})), [11, 'built', 'all 1 stage DONE; RUN-1 (a) not on main']);
  assert.deepEqual(rsw(at({ state: 'merged', merges: [iso(NOW - DAY)] })), [11, 'shipped', 'all 1 stage DONE, no branch linked']);
  assert.equal(at({ merges: [iso(NOW - DAY)] }).status, 'shipped', 'merged after this run, open again for a newer round');
  assert.equal(at({ merges: [iso(NOW - 4 * DAY)] }).status, 'built', 'a merge before this run ended is an earlier round');
});
// 23 December: an item whose work had merged on 18 November read 'building' and was called stuck without a merge four times since: the run that finished its
// stage had no row of its own, and the next one crashed on that same commit two seconds later
test('MC2 (k): the merge of a later tip is the merge of the run before it, and a run that fell over without adding anything leaves the stage done', () => {
  const on = x => ({ ...x, end: { ...x.end, branch: 'norn/a' } }), fell = (outcome = 'crash', o = {}) => ended('RUN-2', 'S1', outcome, { start: 7, end: 6.9, head: HEAD, base: HEAD, ...o });
  const at = (merged, last = fell(), stages = ['S1 x']) => mc2({ links: ['run:RUN-1', 'run:RUN-2'], stages, items: [on(done1('RUN-1', 'S1', 8, 7.1)), on(last)], scan: {}, dlv: [{ ...dlvDone, done_tip: BASE, merges: merged.map(d => iso(NOW - d * DAY)) }] });
  const of = d => [d.status, d.stages[0].state, d.stages[0].run, d.stages[0].runs, d.stuck.flag?.why ?? null];
  assert.deepEqual(of(at([6])), ['shipped', 'done', 'RUN-1', 2, null]);
  assert.deepEqual(of(at([])), ['built', 'done', 'RUN-1', 2, ['3 days without a merge']], 'not merged: open, and the days count');
  assert.deepEqual(of(at([6], fell(), ['S1 x', 'S2 y'])), ['started', 'done', 'RUN-1', 2, null], 'a stage is left to do: the merge ended the days all the same');
  assert.deepEqual(of(at([6], fell('crash', { head: BASE }))).slice(0, 3), ['started', 'crash', 'RUN-2'], 'it did commit: what it left is not finished');
  assert.deepEqual(of(at([6], fell('stopped'))).slice(0, 3), ['started', 'stopped', 'RUN-2'], 'a worker that stopped said that something is missing');
});

// stage-landed S1 round 2: a run that made no commit ends on the commit it started on - on main when its worktree sat there - so
// "the end head is on main" alone would turn a stopped plan, a limit or a no-result into done. A stage lands only when it built something.
const WORDS = ['stopped', 'handoff', 'no-result', 'limit', 'crash', 'killed', 'no-marker'];
test('a stage whose runs made no commit (base = head) keeps its last run word, its head on main or a lane merge after it', () => {
  for (const out of WORDS) {
    const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', out, { head: BASE })], scan: { 'RUN-2': { own: 0, on_main: 'none' } } }));
    const s2 = d.stages.find(s => s.key === 'S2');
    assert.deepEqual([s2.state, s2.settled], [out, undefined], out);
    assert.deepEqual([d.row, d.status], [10, 'started'], out); assert.deepEqual(d.progress, { done: 1, total: 2 }, out);
    const viaLane = derive(node(['lane:a'], ['S1 plan', 'S2 build']), Wl({ items: [S1, ended('RUN-2', 'S2', out, { head: BASE })], dlv: [dlvRow('DLV-1', [0.5])] }));
    assert.equal(viaLane.stages.find(s => s.key === 'S2').state, out, `${out} via a lane merge`);
  }
});

// run-own-commits S2 (RM-b-89, RUN-b-2555): a run that merged origin/main first and committed nothing ends on a head other than its base,
// that head a commit of main. The branches scan's own count (runs[RUN-n].own) says it built nothing: its stage keeps its word.
const MAINC = 'c0ffee0c0ffee0c0ffee0c0ffee0c0ffee0c0ffe';
const took = (out, own, scan = {}) => { const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']);
  return derive(n, worldOf({ now: NOW, items: Object.fromEntries([S1, ended('RUN-2', 'S2', out, { head: MAINC })].map(x => [x.id, x])), shas: { [MAINC]: true }, own, scan })); };
test('S2 (RM-b-89): a stopped stage whose run took main (base other than head, the head on main) and has no commit of its own keeps its word stopped: no landed words, and the item\'s stuck row is not cleared by it', () => {
  for (const out of ['stopped', 'handoff']) {
    const d = took(out, { 'RUN-2': 0 }), s2 = d.stages.find(s => s.key === 'S2');
    assert.deepEqual([s2.state, s2.settled], [out, undefined], out);
    assert.deepEqual([d.row, d.status], [10, 'started'], out); assert.deepEqual(d.progress, { done: 1, total: 2 }, out);
    assert.equal(d.stuck.stopped_row, out === 'stopped' ? 1 : 0, `${out}: no landed time ends the episode`);
    assert.equal(d.stuck.runs, 2, out);
    assert.equal(took(out, id => (id === 'RUN-2' ? 0 : null)).stages.find(s => s.key === 'S2').state, out, `${out}: the counts as a function`);
  }
});
test('S2 (RM-b-89): the same run with one commit of its own reads done (landed after a stopped run), as today', () => {
  for (const out of ['stopped', 'handoff']) {
    const d = took(out, { 'RUN-2': 1 }, { 'RUN-2': { own: 1, on_main: 'yes' } }), s2 = d.stages.find(s => s.key === 'S2');
    assert.deepEqual([s2.state, s2.settled?.after, s2.settled?.how], ['done', out, 'c0ffee0c on main'], out);
    assert.deepEqual([d.row, d.status], [11, 'shipped'], out); assert.equal(d.stuck.stopped_row, 0, out);
  }
});
test('S2 (RM-b-89): the same run with no line in the scan reads as today (landed)', () => {
  for (const own of [{}, () => null, undefined]) {
    const d = took('stopped', own), s2 = d.stages.find(s => s.key === 'S2');
    assert.deepEqual([s2.state, s2.settled?.how], ['done', 'c0ffee0c on main']); assert.deepEqual([d.row, d.status], [11, 'shipped']);
  }
});

test('commit facts unknown (no base, or no head) prove nothing: the stage keeps its word', () => {
  for (const r of [ended('RUN-2', 'S2', 'stopped', { head: HEAD, base: null }), ended('RUN-2', 'S2', 'stopped')]) {
    const d = derive(node(['lane:a'], ['S1 plan', 'S2 build']), Wl({ items: [S1, r], scan: { 'RUN-2': { own: 1, on_main: 'yes' } }, dlv: [dlvRow('DLV-1', [0.5])] }));
    assert.deepEqual(d.stages.filter(s => s.key === 'S2').map(s => [s.state, s.settled]), [['stopped', undefined]]);
  }
});

test('an earlier run of the stage built, its last run made no commit and ended stopped on that work: done (landed)', () => {
  const r1 = ended('RUN-2', 'S2', 'handoff', { start: 2, end: 1.5, head: HEAD }), r2 = ended('RUN-3', 'S2', 'stopped', { start: 1, end: 0.5, head: HEAD, base: HEAD });
  const d = derive(node(['run:RUN-1', 'run:RUN-2', 'run:RUN-3'], ['S1 plan', 'S2 build']), Wl({ items: [S1, r1, r2], scan: { 'RUN-2': { own: 1, on_main: 'yes' }, 'RUN-3': { own: 0, on_main: 'none' } } }));
  const s2 = d.stages.find(s => s.key === 'S2');
  assert.deepEqual([s2.state, s2.run, s2.settled?.after], ['done', 'RUN-3', 'stopped']);
});

// 23 December: "next:" named the first stage that was not done - one that had stopped five weeks before, one another run had finished, or a run
// without a stage ("next: (run)"); `norn road next` named the first declared stage that is open, or no row at all
test('next is the first declared stage that is still open, as `norn road next` names it; with none open the why says what is left', () => {
  const S2x = run('RUN-2', 'a', { stage: 'S2', outcome: 'stopped', start: 2.4, end: 2 }), S3 = run('RUN-3', 'a', { stage: 'S3', start: 1.5, end: 1 }), items = [S1, S2x, S3];
  const at = stages => derive(node(['lane:a'], stages), Wl({ items }));
  assert.equal(at(['S1 plan', 'S2 build', 'S3 measure', 'S4 write it down']).why, '2/4 stages DONE; next: S4 write it down');
  assert.equal(nextStage(at(['S1 plan', 'S2 build', 'S3 measure', 'S4 write it down'])).key, 'S4');
  assert.equal(at(['S1 plan', 'S2 build', 'S3 measure']).why, '2/3 stages DONE; S2 ended stopped');
  assert.equal(nextStage(at(['S1 plan', 'S2 build', 'S3 measure'])).key, null);
});

test('a run without a stage goes by its own id, a later run of its lane that ended done finished it, and a declared <lane>/(run) finds it', () => {
  const free = run('RUN-1', 'a', { outcome: 'handoff', start: 3, end: 2.5 }), wire = run('RUN-2', 'a', { stage: 'wire', start: 2, end: 1.5 }), other = run('RUN-3', 'z', { stage: 'S9', start: 1, end: 0.5 });
  const at = (items, stages = []) => derive(node(items.map(r => 'run:' + r.id), stages), Wl({ items })), keys = d => d.stages.map(s => [s.key, s.state]);
  assert.deepEqual([at([free, wire], ['S2 more']).why, keys(at([free, wire], ['S2 more']))], ['2/3 stages DONE; next: S2 more', [['RUN-1', 'done'], ['wire', 'done'], ['S2 more', 'planned']]]);
  assert.deepEqual(rsw(at([run('RUN-1', 'a')], ['a/(run) a faster drag'])), [11, 'shipped', 'all 1 stage DONE, no branch linked']);
  assert.equal(at([free, wire], ['a/(run) a faster drag']).why, '1/2 stages DONE; RUN-1 handed off', 'declared: it waits for a run of its own');
  assert.deepEqual([at([free, other]).why, keys(at([free, other]))], ['1/2 stages DONE; RUN-1 handed off', [['RUN-1', 'handoff'], ['S9', 'done']]], 'another lane\'s run does not go on with it');
  const n = node(['run:RUN-1', 'run:RUN-2']), lines = show(n, derive(n, Wl({ items: [free, wire] })));
  assert.ok(lines.includes('      - RUN-1 (a): done (after a handoff run: RUN-2 went on and is done)'), lines.join('\n'));
});

// 24 December: "RUN-a-1733 went on and is done" stood on a stopped run's stage: RUN-a-1733 was the approach review of that stop, and the run that went on came four hours later
test('a review, a merge and a run that made no commit do not go on with a stopped run: the next run that built something does', () => {
  const free = run('RUN-1', 'a', { outcome: 'stopped', start: 4, end: 3.5 }), b = (id, stage, end, head = BASE) => ended(id, stage, 'done', { start: end + 0.2, end, head });
  const after = (...rs) => { const items = [free, ...rs], s = derive(node(items.map(r => 'run:' + r.id)), Wl({ items })).stages[0]; return [s.key, s.state, s.settled?.how ?? null]; };
  const not = [b('RUN-2', 'APPROACH-REVIEW', 3, HEAD), b('RUN-3', 'S1-REVIEW', 2.5, HEAD), b('RUN-4', 'MERGE', 2, HEAD), b('RUN-5', 'LOOK', 1.5)];
  for (const r of not) assert.deepEqual(after(r), ['RUN-1', 'stopped', null], r.data.stage);
  assert.deepEqual(after(...not, b('RUN-6', 'KIT', 1, HEAD)), ['RUN-1', 'done', 'RUN-6 went on and is done']);
});

test('a stopped stage that a recorded decision settles is not open: dropped, ruled landed, or counted done at the commit it ended on', () => {
  const S2x = o => ({ ...ended('RUN-2', 'S2', 'stopped', { head: HEAD, base: null }), ...o }), n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), dec = (choice, o = {}) => ({ ...recd('DEC-7', 'decision', 'in-force'), data: { choice }, ...o });
  const lineOf = (n, ...items) => { const d = derive(n, Wl({ items: [S1, ...items] })); return [d.status, d.why, show(n, d).find(l => /- S2/.test(l)).trim()]; }, line = (...items) => lineOf(n, ...items);
  const cut = S2x({ drop: { why: 'nothing to land' } }), row = '- S2 (a): dropped (after a stopped run: nothing to land) RUN-2';
  assert.deepEqual(lineOf({ ...n, stages: ['S1 plan'] }, cut), ['shipped', 'all 1 stage DONE, no branch linked', row]);
  assert.deepEqual(line(cut).slice(1), ['1/2 stages DONE; next: S2 build', row], 'a stage the item declares is still to do: its first try was given up, not the stage');
  const land = S2x({ landed: { why: 'PR #5' } }); land.history = [...land.history, { ev: 'landed', ts: iso(NOW - DAY / 2), data: land.landed }];
  assert.deepEqual(line(land), ['shipped', 'all 2 stages DONE, no branch linked', '- S2 (a): done (landed after a stopped run: PR #5) RUN-2']);
  const cites = S2x({ review: { refs: ['DEC-7'] } }), open = ['RUN-2 ended stopped 1 d ago', '- S2 (a): stopped RUN-2'];
  assert.deepEqual(line(cites, dec('Count S2 DONE at a57798b4, merge it')), ['shipped', 'all 2 stages DONE, no branch linked', '- S2 (a): done (after a stopped run: DEC-7 counts it done) RUN-2']);
  // the third is an order to run the command `norn done` again at that commit (DEC-a-545): it counted its stage done
  for (const d of [dec('S2 is not done at a57798b4'), dec('S2 done at 1234567'), dec('widen the Scope; resume once only to re-run norn done at a57798b4, no new code'), dec('S2 done at a57798b4', { state: 'superseded' })]) assert.deepEqual(line(cites, d).slice(1), open, d.data.choice);
  assert.deepEqual(line(S2x(), dec('S2 done at a57798b4')).slice(1), open, 'a decision that is not on this run');
  const only = derive(node(['run:RUN-2']), Wl({ items: [S2x({ drop: { why: 'x' } })] }));
  assert.deepEqual([only.status, only.phase], ['idea', 'future'], 'dropped work alone ships nothing');
});

test('a stopped stage another run finished is not open: the run its review names when it left no commit, or the one its stopper put in its place', () => {
  const S5 = (o = {}) => ({ ...ended('RUN-2', 'S5', 'stopped', { head: BASE }), review: { refs: ['RUN-3'] }, ...o }), b = (outcome = 'done') => run('RUN-3', 'a', { stage: 'S5b', outcome, start: 0.9, end: 0.5 });
  const at = (r, next = b(), stages = [], more = []) => { const n = node(['run:RUN-1', 'run:RUN-2', 'run:RUN-3'], stages), d = derive(n, Wl({ items: [S1, r, next, ...more] })); return [d.status, show(n, d).find(l => /- S5 /.test(l)).trim()]; };
  assert.deepEqual(at(S5()), ['shipped', '- S5 (a): done (after a stopped run: RUN-3 went on and is done) RUN-2']);
  assert.equal(at(S5(), b('stopped'))[1], '- S5 (a): stopped RUN-2', 'the run that went on did not finish it');
  assert.equal(at(S5(), run('RUN-3', 'a', { stage: 'APPROACH-REVIEW', start: 0.9, end: 0.5 }))[1], '- S5 (a): stopped RUN-2', 'a review of the stop did not go on with it');
  assert.equal(at(S5({ end: { outcome: 'stopped', head: HEAD } }))[1], '- S5 (a): stopped RUN-2', 'it made a commit: what it left is not finished by another run');
  assert.equal(at(S5(), b(), ['S5 the watch'])[1], '- S5 (a): stopped RUN-2', 'a stage the item declares waits for a run of its own');
  const S5x = S5({ end: { outcome: 'stopped', head: HEAD }, review: { refs: [] } }), by = { ...S5x, history: S5x.history.map(h => (h.ev === 'end' ? { ...h, data: { ...h.data, intent: { kind: 'superseded', run: 'RUN-3' } } } : h)) };
  assert.equal(at(by, b(), ['S5 the watch'])[1], '- S5 (a): done (after a stopped run: RUN-3 went on and is done) RUN-2');
});

test('a done run whose deliverable was dropped waits for no merge: its stage reads dropped, and the item ships with the rest', () => {
  const items = [done1(), done1('RUN-2', 'fix', 2, 1.5)], cut = { ...dlvRow('DLV-1', []), state: 'done', record_state: 'dropped', dropped: { why: 'a twin landed' }, run: 'RUN-2', done_tip: HEAD };
  const d = mc2({ links: ['run:RUN-1', 'run:RUN-2'], items, scan: { 'RUN-1': { own: 1, on_main: 'yes' }, 'RUN-2': notOn }, dlv: [cut] });
  assert.deepEqual([rsw(d), d.stages.map(s => [s.key, s.state])], [[11, 'shipped', 'all 1 stage DONE, no branch linked'], [['S1', 'done'], ['fix', 'dropped']]]);
  assert.ok(show(node([]), d).includes('      - fix (a): dropped (after a done run: DLV-1 dropped) RUN-2'), show(node([]), d).join('\n'));
});

// 24 December: an item with 2 of its 4 stages done read "3/5 stages DONE": a merge, a resolve and a fix of a red check counted as stages, in 35 of 377 items of two projects
test('the runs that only brought an item\'s work to main are no stages of it: the count, the bar and what is left leave them out', () => {
  const at = (stages, ...rs) => derive(node(['lane:a'], stages), Wl({ items: [S1, ...rs.map(([stage, outcome], i) => run(`RUN-${i + 2}`, 'a', { stage, outcome, start: 2 - i / 4, end: 1.9 - i / 4 }))] }));
  const steps = [['MERGE', 'done'], ['resolve', 'done'], ['fix-ci', 'done'], ['fixci-pr747', 'done']], d = at(['S1 plan', 'S2 build', 'S3 measure'], ...steps);
  assert.deepEqual([d.status, d.why, d.progress], ['started', '1/3 stages DONE; next: S2 build', { done: 1, total: 3 }]);
  assert.deepEqual(d.stages.map(s => s.key), ['S1', 'MERGE', 'resolve', 'fix-ci', 'fixci-pr747', 'S2 build', 'S3 measure'], 'its row still shows them');
  const listed = ['S1 plan', 'a/resolve', 'S2 build'];
  assert.deepEqual([at(listed), at(listed, ...steps)].map(x => x.why), ['1/3 stages DONE; next: resolve', '2/3 stages DONE; next: S2 build'], 'one that the item lists is a stage of it, before it ran and after');
  assert.deepEqual([...rsw(at([], ...steps)).slice(1), at([], ...steps).progress], ['shipped', 'all 1 stage DONE, no branch linked', { done: 1, total: 1 }]);
  assert.equal(at(['S1 plan', 'S2 build'], ['S2', 'stopped'], ['resolve', 'crash']).why, '1/2 stages DONE; S2 ended stopped', 'a resolve that fell over is no stage left to do');
  const fix = derive(node(['run:RUN-9']), Wl({ items: [run('RUN-9', 'ci', { stage: 'fix-main' })] }));
  assert.deepEqual([rsw(fix), fix.progress], [[11, 'shipped', 'all 1 stage DONE, no branch linked'], { done: 1, total: 1 }], 'a fix that is all the item has is its work');
});

// road-match S1 (RM-b-87 S1): a declared row may name the lane that builds it, <lane>/<stage> <words>. Words alone cannot tell lane
// bg-wait's own S1 from the item's S1: a row with a lane is carried only by that lane's run of that stage; a row with no lane as before
const by = (id, lane, stage, o = {}) => run(id, lane, { stage, ...o });
const left = d => d.stages.filter(s => s.state === 'planned').map(s => [s.lane, s.key]);

test('a declared row x/S1 words stays planned while only lane y has run S1, and reads done when lane x\'s S1 landed', () => {
  const n = node(['lane:x', 'lane:y'], ['x/S1 claim allow lasts']);
  let d = derive(n, W({ items: [by('RUN-1', 'y', 'S1')] }));
  assert.deepEqual(left(d), [['x', 'S1 claim allow lasts']], 'lane y\'s S1 is not the item\'s S1');
  assert.deepEqual([d.row, d.status], [10, 'started']);
  d = derive(n, W({ items: [by('RUN-1', 'y', 'S1'), by('RUN-2', 'x', 's1', { start: 1, end: 0.5 })] }));
  assert.deepEqual(left(d), [], 'lane x ran its S1 (any case): the row is carried');
  assert.equal(d.stages.find(s => s.lane === 'x').state, 'done');
  const Wh = worldOf({ now: NOW, home: 'b', items: { 'RUN-2': by('RUN-2', 'x', 'S1') } });
  assert.deepEqual(left(derive(node(['lane:x'], ['b/x/S1 words']), Wh)), [], 'b/x names this home\'s lane x: the lane compare W.lane');
  assert.deepEqual(left(derive(node(['lane:x'], ['c/x/S1 words']), Wh)), [['c/x', 'S1 words']], 'home c\'s lane x is another lane');
});

test('a declared row with no lane is hidden by any lane\'s S1 (as before)', () => {
  assert.deepEqual(left(derive(node(['lane:x', 'lane:y'], ['S1 claim allow', 'S2 more']), W({ items: [by('RUN-1', 'y', 'S1')] }))), [[null, 'S2 more']]);
});

test('four rows a/BUILD .. d/BUILD: one lane\'s BUILD run hides its own row only', () => {
  const d = derive(node(['lane:a', 'lane:b', 'lane:c', 'lane:d'], ['a/BUILD', 'b/BUILD', 'c/BUILD', 'd/BUILD']), W({ items: [by('RUN-1', 'b', 'BUILD')] }));
  assert.deepEqual(left(d), [['a', 'BUILD'], ['c', 'BUILD'], ['d', 'BUILD']]);
  assert.equal(d.why, '1/4 stages DONE; next: BUILD');
});

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const norn = (...a) => { const r = spawnSync(process.execPath, [META, ...a], { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1' } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const roadState = () => { const s = mkTmp('meta-road-match-'), put = (data, id) => record(s, { kind: 'item', ev: id ? 'edit' : 'create', id, by: 'controller', data }, { views: false });
  put({ title: 'Theme', kind: 'theme' }); put({ title: 'Item', kind: 'item', parent: 'RM-1' }); return s; };

test('road edit --stages "BUILD a;BUILD b" is refused and names the form; "a/BUILD;b/BUILD" is taken', () => {
  const s = roadState(), edit = v => norn('road', 'edit', 'RM-2', '--stages', v, '--state', s, '--as', 'controller');
  for (const v of ['BUILD a;BUILD b', 'a/BUILD x;a/build y']) {
    const o = edit(v);
    assert.equal(o.code, 2, v); assert.match(o.err, /name each row's lane, <lane>\/<stage> <words>/);
  }
  assert.equal(norn('road', 'add', '--title', 'x', '--theme', 'RM-1', '--stages', 'S1 a;s1 b', '--state', s, '--as', 'controller').code, 2, 'add refuses as edit');
  assert.deepEqual(loadRoadmap(s).items['RM-2'].stages, [], 'nothing written');
  const o = edit('a/BUILD;b/BUILD;S1 plan');
  assert.equal(o.code, 0, o.err);
  assert.deepEqual(loadRoadmap(s).items['RM-2'].stages, ['a/BUILD', 'b/BUILD', 'S1 plan']);
});

test('road show prints the lane of a declared row', () => {
  const s = roadState();
  assert.equal(norn('road', 'edit', 'RM-2', '--stages', 'claim-allow/S1 claim allow lasts;S2 more', '--state', s, '--as', 'controller').code, 0);
  const o = norn('road', 'show', 'RM-2', '--state', s);
  assert.equal(o.code, 0, o.err);
  assert.match(o.out, /- S1 claim allow lasts \(claim-allow\): planned/);
  assert.match(o.out, /- S2 more: planned/);
  const n = node([], ['x/S1 words']);
  assert.ok(show(n, derive(n, W())).some(l => /- S1 words \(x\): planned$/.test(l)), 'renderItem: as a ran row');
});

// look-pr S5 (RM-b-99: B10 was queued with --item as RUN-b-2801 and filled into RUN-b-2806; reach dropped the filled run and never
// followed it, so norn road show RM-b-99 had no B10 row): a run: link reaches the run it became - its fill, on through a lost relaunch
test('a run: link to a queued run that was filled reaches the run the fill started: its stage row names that run; a chain reaches its end', () => {
  const q = (id, next, stage) => ({ id, kind: 'run', state: 'filled', created: iso(NOW - 3 * DAY), data: { lane: 'cw', stage, kind: 'worker' }, history: [{ ev: 'queue', ts: iso(NOW - 3 * DAY), data: {} }], fill: { next } });
  const B9 = run('RUN-9', 'cw', { stage: 'B9', start: 3, end: 2.5 }), B10 = run('RUN-11', 'cw', { stage: 'B10', start: 2, end: 1 });
  const d = derive(node(['lane:looks', 'run:RUN-9', 'run:RUN-10']), W({ items: [B9, q('RUN-10', 'RUN-11', 'B10'), B10] }));
  assert.deepEqual(d.stages.map(s => [s.key, s.run, s.state]), [['B9', 'RUN-9', 'done'], ['B10', 'RUN-11', 'done']]);
  const lost = { ...run('RUN-12', 'cw', { state: 'lost', stage: 'B10', start: 2.5 }), resume: { next: 'RUN-11' } };
  const c = derive(node(['run:RUN-10']), W({ items: [q('RUN-10', 'RUN-12', 'B10'), lost, B10] }));
  assert.deepEqual(c.stages.map(s => [s.key, s.run, s.state]), [['B10', 'RUN-11', 'done']], 'filled into a run that was lost and relaunched: the relaunch');
});

// road-match S2 (RM-b-104 read "building 7/9" with all its work on main): a run: link names the queue entry the run was queued under;
// the work goes on under the run that filled it, a resume, a re-queue - the link brings the whole chain. A further round (S2b-r2) is a
// run of its stage, not a stage of its own: the row is S2b, its state the last round's
const entry = (id, next, lane, stage, how = 'fill') => ({ id, kind: 'run', state: how === 'fill' ? 'filled' : 'withdrawn', created: iso(NOW - 4 * DAY), data: { lane, stage, kind: 'worker' },
  history: [{ ev: 'queue', ts: iso(NOW - 4 * DAY), data: {} }], ...(how === 'fill' ? { fill: { next } } : { withdraw: next ? { next } : {} }) });
const wd = (r, o) => ({ ...r, data: { ...r.data, ...o } });
const rows = d => d.stages.map(s => [s.key, s.runs, s.state]);

test('an item that links a queue entry reaches the run that filled it: the declared row S2c reads done, and the entry is no row', () => {
  const d = derive(node(['run:RUN-20'], ['x/S2c words']), W({ items: [entry('RUN-20', 'RUN-21', 'x', 'S2c'), wd(run('RUN-21', 'x', { stage: 'S2c' }), { from_queue: 'RUN-20' })] }));
  assert.deepEqual(d.stages.map(s => [s.key, s.run, s.state]), [['S2c', 'RUN-21', 'done']]);
});

test('a linked run that ended handoff brings its resume: the stage reads done by the resume\'s end', () => {
  const h = { ...wd(run('RUN-31', 'x', { stage: 'S1', outcome: 'handoff', start: 3, end: 2.5 }), { from_queue: 'RUN-30' }), resume: { next: 'RUN-32' } };
  const items = [entry('RUN-30', 'RUN-31', 'x', 'S1'), h, wd(run('RUN-32', 'x', { stage: 'S1', start: 2, end: 1 }), { resume_of: 'RUN-31' })];
  const d = derive(node(['run:RUN-30'], ['x/S1 words']), W({ items }));
  assert.deepEqual(d.stages.map(s => [s.key, s.runs, s.run, s.state]), [['S1', 2, 'RUN-32', 'done']], 'the queue entry, its handoff run and the resume: 2 runs, done by the resume');
});

test('runs S2b (stopped), S2b-r2 (done) and S2b-r3 (done) are one stage row S2b: 3 runs, done by the last, and the declared row x/S2b words is carried', () => {
  const items = [run('RUN-40', 'x', { stage: 'S2b', outcome: 'stopped', start: 4, end: 3.5 }), run('RUN-41', 'x', { stage: 'S2b-r2', start: 3, end: 2.5 }), run('RUN-42', 'x', { stage: 'S2b-r3', start: 2, end: 1 })];
  const d = derive(node(['run:RUN-40', 'run:RUN-41', 'run:RUN-42'], ['x/S2b words']), W({ items }));
  assert.deepEqual(d.stages.map(s => [s.key, s.lane, s.runs, s.run, s.state]), [['S2b', 'x', 3, 'RUN-42', 'done']]);
});

test('RM-b-104\'s shape: rows S1, P2, S2a, S2b, S2c; links to the queue entries of S2b and S2c and to S2b-r2 and S2b-r3: nothing planned, six rows with S2d, all done', () => {
  const r = (id, stage, start, o = {}) => wd(run(id, 'rs', { stage, start, end: start - 0.2, ...o }), o.data || {});
  const items = [r('RUN-1', 'S1', 8), r('RUN-2', 'P2', 7), r('RUN-3', 'S2a', 6), entry('RUN-4', 'RUN-5', 'rs', 'S2b'), r('RUN-5', 'S2b', 5, { outcome: 'stopped', data: { from_queue: 'RUN-4' } }),
    r('RUN-6', 'S2b-r2', 4.5, { outcome: 'stopped' }), r('RUN-7', 'S2b-r3', 4), entry('RUN-8', 'RUN-9', 'rs', 'S2c'), r('RUN-9', 'S2c', 3, { data: { from_queue: 'RUN-8' } }), r('RUN-10', 'S2d', 2)];
  const d = derive(node(['run:RUN-1', 'run:RUN-2', 'run:RUN-3', 'run:RUN-4', 'run:RUN-6', 'run:RUN-7', 'run:RUN-8', 'run:RUN-10'], ['rs/S1 a', 'rs/P2 b', 'rs/S2a c', 'rs/S2b d', 'rs/S2c e']), W({ items }));
  assert.deepEqual(rows(d), [['S1', 1, 'done'], ['P2', 1, 'done'], ['S2a', 1, 'done'], ['S2b', 3, 'done'], ['S2c', 1, 'done'], ['S2d', 1, 'done']]);
});

test('a fix key fixci-pr823 is its own row and carries no declared row', () => {
  const items = [run('RUN-50', 'x', { stage: 'fixci-pr823', start: 3, end: 2.5 }), run('RUN-51', 'x', { stage: 'fixci-pr789', start: 2.4, end: 2.2 }), run('RUN-52', 'x', { stage: 'fixci-pr789-r2', start: 2, end: 1 })];
  const d = derive(node(['lane:x'], ['x/fixci-p words']), W({ items }));
  assert.deepEqual(rows(d), [['fixci-pr823', 1, 'done'], ['fixci-pr789', 2, 'done'], ['fixci-p words', 0, 'planned']], 'no round mark in pr823: the key stays whole');
});

test('a withdrawn entry with no next run brings nothing', () => {
  const d = derive(node(['run:RUN-60'], ['x/S1 words']), W({ items: [entry('RUN-60', null, 'x', 'S1', 'withdraw')] }));
  assert.deepEqual(rows(d), [['S1 words', 0, 'planned']]);
});
