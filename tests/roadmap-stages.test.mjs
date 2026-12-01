// roadmap-stages S1 (DEC-a-790): an item whose linked branches are all on main but which declares a stage no run has carried is not
// shipped / merged - a branch on main proves what was built, not that the declared stages are finished. It reads building (row 10),
// its why the stage count, the branches on main and the next stage. Pure over a synthetic world.
import test from 'node:test';
import assert from 'node:assert/strict';
import { derive, worldOf, renderItem } from '../engine/lib/roadmap.mjs';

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

test('every branch on main, a declared stage never ran: building, the why names the done count, the branch on main and the next stage', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build', 'S3 measure']), W({ items: [S1, S2] }));
  assert.deepEqual([d.row, d.status, d.phase], [10, 'building', 'present']);
  assert.equal(d.why, '2/3 stages DONE, 1 branch on main; next: S3 measure');
  assert.deepEqual(d.progress, { done: 3, total: 4 }, 'the stages and the branch at its target, as for any item');
});

test('the newest run ended badly: row 10 keeps its words for that case', () => {
  const bad = run('RUN-3', 'a', { stage: 'S2', outcome: 'stopped', start: 1, end: 0.5 });
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build', 'S3 measure']), W({ items: [S1, bad] }));
  assert.deepEqual([d.row, d.status], [10, 'building']);
  assert.match(d.why, /^RUN-3 ended stopped/);
});

test('no run at all (a branch link only), stages declared: building, n branches on main; next: the first planned stage', () => {
  const d = derive(node(['branch:feat/a'], ['S1 plan', 'S2 build']), W());
  assert.deepEqual([d.row, d.status, d.phase], [10, 'building', 'present']);
  assert.equal(d.why, '1 branch on main; next: S1 plan');
});

test('a planned stage left and a queued run: queued wins (row 6 / 7); an open question linked: waiting', () => {
  const q = run('RUN-5', 'a', { state: 'queued', start: 0.1 });
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [q] })).row], [6]);
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1, q] }))].map(d => [d.row, d.status])[0], [7, 'building']);
  const d = derive(node(['lane:a', 'branch:feat/a', 'q:Q-1'], ['S1 plan', 'S2 build']), W({ items: [S1, recd('Q-1', 'question', 'open')] }));
  assert.deepEqual([d.row, d.status], [3, 'waiting']);
});

test('an install target: branches on main, not installed, a planned stage left: building, not merged', () => {
  const d = derive(node(['lane:a', 'branch:feat/a'], ['S1 plan', 'S2 build']), W({ items: [S1], install: true }));
  assert.deepEqual([d.row, d.status], [10, 'building']);
  assert.equal(d.why, '1/2 stages DONE, 1 branch on main; next: S2 build');
});

test('no declared stages and every branch on main: shipped (unchanged: nothing is planned)', () => {
  assert.deepEqual([derive(node(['branch:feat/a']), W())].map(d => [d.row, d.status])[0], [4, 'shipped']);
  assert.deepEqual([derive(node(['lane:a', 'branch:feat/a']), W({ items: [S1] }))].map(d => [d.row, d.status])[0], [4, 'shipped']);
});

// stage-landed S1 (DIR-b-36): a stage whose last run ended stopped / handoff and whose work then reached main reads done (landed), whatever
// word its run ended with: the run's end head on main (W.sha), else a deliverable of its lane merged after that run ended
// round 2: only a stage that BUILT something (a run whose start base differs from its end head) can land; the tests' runs start on BASE
const HEAD = 'a57798b46cbb4127923f014f3c9984e71e66584b', BASE = '633a514b0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c';
const ended = (id, stage, outcome, { start = 2, end = 1, head, base = BASE } = {}) => { const r = run(id, 'a', { stage, outcome, start, end });
  return { ...r, data: { ...r.data, ...(base ? { base } : {}) }, end: { outcome, ...(head ? { head } : {}) } }; };
const Wl = ({ items = [], shas = {}, dlv = [] } = {}) => worldOf({ now: NOW, items: Object.fromEntries(items.map(x => [x.id, x])), shas, dlv });
const dlvRow = (id, merged) => ({ id, branch: 'norn/a', lane: 'a', state: 'merged', target: 'main', days: 0, done_utc: iso(NOW - 3 * DAY), merges: merged.map(t => iso(NOW - t * DAY)), prs: [] });
const show = (n, d) => renderItem({ ...n, ...d, flags: { claimed: null, drift: [], idle: null, gone: [] }, children: [] });

test('a stopped stage whose head is on main reads done (landed after a stopped run), counts in n/m stages DONE, the item ships, the stuck row clears', () => {
  for (const out of ['stopped', 'handoff']) {
    const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', out, { head: HEAD })], shas: { [HEAD]: true } }));
    const s2 = d.stages.find(s => s.key === 'S2');
    assert.equal(s2.state, 'done', out); assert.deepEqual(s2.landed && [s2.landed.after, s2.landed.how], [out, 'a57798b4 on main']);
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
  assert.equal(s2.state, 'done'); assert.equal(s2.landed.how, `DLV-1 merged ${iso(NOW - 0.5 * DAY).slice(0, 16)}Z`);
  assert.deepEqual([d.row, d.status], [4, 'shipped']); assert.deepEqual(d.progress, { done: 3, total: 3 });
});

test('a lane carrying stages one after another: an EARLIER merge never marks a later stopped stage done', () => {
  const S2d = run('RUN-2', 'a', { stage: 'S2', start: 2, end: 1.5 }), S3 = ended('RUN-3', 'S3', 'stopped', { start: 1, end: 0.5, head: HEAD });
  const d = derive(node(['lane:a'], ['S1 plan', 'S2 build', 'S3 more']), Wl({ items: [S1, S2d, S3], dlv: [dlvRow('DLV-1', [1.2])], shas: { [HEAD]: false } }));
  const s3 = d.stages.find(s => s.key === 'S3');
  assert.equal(s3.state, 'stopped'); assert.equal(s3.landed, undefined);
  assert.deepEqual(d.progress, { done: 3, total: 4 }, 'S1, S2 and the branch; not S3');   // row 4 (a branch on main, no planned stage) is today's rule, apart
});

test('a stopped stage whose work is NOT on main reads as today: stopped, row 10, its run named, one stopped in a row', () => {
  for (const shas of [{ [HEAD]: false }, {}]) {
    const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', 'stopped', { head: HEAD })], shas }));
    assert.equal(d.stages.find(s => s.key === 'S2').state, 'stopped');
    assert.deepEqual([d.row, d.status], [10, 'building']); assert.match(d.why, /^RUN-2 ended stopped/);
    assert.deepEqual(d.progress, { done: 1, total: 2 }); assert.equal(d.stuck.stopped_row, 1);
    assert.ok(show(n, d).includes('      - S2 (a): stopped RUN-2'));
  }
});

test('a stage whose last run ended done reads as today (its head on main or not): done, no landed words', () => {
  const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', 'done', { head: HEAD })], shas: { [HEAD]: true } }));
  const s2 = d.stages.find(s => s.key === 'S2');
  assert.deepEqual([s2.state, s2.landed], ['done', undefined]);
  assert.deepEqual([d.row, d.status, d.why], [11, 'shipped', 'all 2 stages DONE, no branch linked']);
  assert.ok(show(n, d).includes('      - S2 (a): done RUN-2'));
});

// stage-landed S1 round 2: a run that made no commit ends on the commit it started on - on main when its worktree sat there - so
// "the end head is on main" alone would turn a stopped plan, a limit or a no-result into done. A stage lands only when it built something.
const WORDS = ['stopped', 'handoff', 'no-result', 'limit', 'crash', 'killed', 'no-marker'];
test('a stage whose runs made no commit (base = head) keeps its last run word, its head on main or a lane merge after it', () => {
  for (const out of WORDS) {
    const n = node(['run:RUN-1', 'run:RUN-2'], ['S1 plan', 'S2 build']), d = derive(n, Wl({ items: [S1, ended('RUN-2', 'S2', out, { head: BASE })], shas: { [BASE]: true } }));
    const s2 = d.stages.find(s => s.key === 'S2');
    assert.deepEqual([s2.state, s2.landed], [out, undefined], out);
    assert.deepEqual([d.row, d.status], [10, 'building'], out); assert.deepEqual(d.progress, { done: 1, total: 2 }, out);
    const viaLane = derive(node(['lane:a'], ['S1 plan', 'S2 build']), Wl({ items: [S1, ended('RUN-2', 'S2', out, { head: BASE })], dlv: [dlvRow('DLV-1', [0.5])] }));
    assert.equal(viaLane.stages.find(s => s.key === 'S2').state, out, `${out} via a lane merge`);
  }
});

test('commit facts unknown (no base, or no head) prove nothing: the stage keeps its word', () => {
  for (const r of [ended('RUN-2', 'S2', 'stopped', { head: HEAD, base: null }), ended('RUN-2', 'S2', 'stopped')]) {
    const d = derive(node(['lane:a'], ['S1 plan', 'S2 build']), Wl({ items: [S1, r], shas: { [HEAD]: true }, dlv: [dlvRow('DLV-1', [0.5])] }));
    assert.deepEqual(d.stages.filter(s => s.key === 'S2').map(s => [s.state, s.landed]), [['stopped', undefined]]);
  }
});

test('an earlier run of the stage built, its last run made no commit and ended stopped on that work: done (landed)', () => {
  const r1 = ended('RUN-2', 'S2', 'handoff', { start: 2, end: 1.5, head: HEAD }), r2 = ended('RUN-3', 'S2', 'stopped', { start: 1, end: 0.5, head: HEAD, base: HEAD });
  const d = derive(node(['run:RUN-1', 'run:RUN-2', 'run:RUN-3'], ['S1 plan', 'S2 build']), Wl({ items: [S1, r1, r2], shas: { [HEAD]: true } }));
  const s2 = d.stages.find(s => s.key === 'S2');
  assert.deepEqual([s2.state, s2.run, s2.landed?.after], ['done', 'RUN-3', 'stopped']);
});
