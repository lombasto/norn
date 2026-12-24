// stuck-rule S1 (DEC-a-808): STUCK means work was tried again and again and nothing landed; time alone never makes an item stuck.
// (1) a linked branch on main is a merge of the episode, its time read from main when the deliverable carries none; (2)
// days_without_merge fires only while the episode is alive (a round started inside the window). Pure: hand-built runs and branch rows.
// S3a (RM-37): the replay and the brief read the tree's history (home links, landed stages), the brief's first diagnosis is the
// episode's, and a round that ended DONE with no commit is no round of a stuck episode (DEC-b-354); F1 drives the CLI on two state dirs.
// S3b (DEC-b-394 'carry'): the item carries its approach reviews - the tree, road show, the brief in full, the notice and the wake.
// S6 (TRIAGE-P9 N2): a done run linked by its run: link alone is ended by the next merge of its lane's deliverable.
// S7 (TRIAGE-P12 3): so is one whose record has no base (unknown counts on both sides of the alarm).
// reads: engine/bin/cmd/planning.mjs
// reads: engine/lib/stuck.mjs
// reads: engine/lib/roadmap.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stuckTimeline, stuckOf, mergesOf, reviewBrief, stuckWords, replayLines, stuckSweep, stuckWake, readStuck } from '../engine/lib/stuck.mjs';
import { worldOf, derive, reach, renderItem } from '../engine/lib/roadmap.mjs';
import { record } from '../engine/lib/records.mjs';
import { SETTINGS } from '../engine/lib/policy.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const H = 36e5, D = 24 * H, T0 = Date.parse('2030-01-06T08:00:00Z');
const iso = t => new Date(t).toISOString();
const POL = { stopped_rounds: 3, runs_without_merge: 8, days_without_merge: 3 };
let n = 0;
/** a synthetic work run: start at h hours after T0, ends 1 h later with outcome */
const run = (h, outcome) => ({ id: `RUN-${++n}`, kind: 'run', state: 'exited', created: iso(T0 + h * H),
  data: { kind: 'worker', lane: 'water', stage: 'FIX', executor: 'claude', model: 'm-a' },
  history: [{ ev: 'start', ts: iso(T0 + h * H) }, { ev: 'end', ts: iso(T0 + (h + 1) * H) }], end: { outcome, ...(outcome === 'stopped' ? { why: `check failed at h${h}` } : {}) } });
/** a branch row as reach builds it: on main, no latched merge, no merge time on its deliverable; main got it at `at` */
const onMain = at => ({ name: 'norn/water', dlv: 'DLV-1', state: 'superseded', on_main: true, at_target: true, days: null, ts: null, merges: [], on_main_ts: at });
const node = s => ({ id: 'RM-7', title: 'water picture', stuck: s });

test('1. a merged deliverable without a merge time is not stuck: main\'s time is its merge, never "last merge never"', () => {
  const rs = [run(-40 * 24, 'done')], at = T0 - 39 * D;
  assert.deepEqual(mergesOf(rs, [onMain(at)]), [at], 'a branch on main yields the time main got it');
  const s = stuckOf(rs, mergesOf(rs, [onMain(at)]), POL, T0);
  assert.equal(s.flag, null); assert.equal(s.last_merge, iso(at));
  assert.doesNotMatch(reviewBrief('RM-7', node(s), rs), /last merge never/);
  assert.doesNotMatch(stuckWords(s), /never/);
  const none = stuckOf(rs, [], POL, T0);
  assert.match(reviewBrief('RM-7', node(none), rs), /last merge never/, 'no merge at all still says never');
});

test('2. a paused item with one old run is idle, not stuck: one round 12 days ago, nothing since, no merge', () => {
  for (const out of ['stopped', 'handoff']) {
    const rs = [run(-12 * 24, out)];
    assert.deepEqual(stuckTimeline(rs, [], POL, T0).fires, [], out);
    assert.equal(stuckOf(rs, [], POL, T0).flag, null, out);
  }
});

// the MERGE run's DONE says "its PR is open": counted as a merge it took the alarm back while the PR waited
test('a MERGE run that ended DONE is a merge only for a lane no deliverable answers for', () => {
  const m = run(5, 'done'); m.data.stage = 'MERGE';
  const world = dlv => worldOf({ now: T0 + D, items: { [m.id]: m }, dlv, policy: { stuck: POL } }), item = { id: 'RM-7', kind: 'item', title: 'water picture', state: 'open', links: ['lane:water'], stages: [] };
  const row = o => ({ id: 'DLV-1', lane: 'water', branch: 'norn/water', state: 'done', target: 'main', merges: [], prs: [{ number: 7, state: 'OPEN' }], done_utc: iso(T0), ...o });
  assert.deepEqual(reach(item, world([row()])).merges, [], 'its PR waits');
  assert.deepEqual(reach(item, world([row({ state: 'merged', merges: [iso(T0 + 9 * H)] })])).merges, [T0 + 9 * H], 'merged: at the merge, not at the run\'s end');
  assert.deepEqual(reach(item, world([])).merges, [T0 + 6 * H], 'from before deliverables: the run\'s end is all there is');
});

const spin = () => [run(0, 'stopped'), run(24, 'stopped'), run(48, 'stopped'), run(72, 'stopped')];
test('3. a real spin is stuck as today: rounds on day 0, 1, 2 and 3 with no merge fire as main does', () => {
  assert.deepEqual(stuckTimeline(spin(), [], POL, T0 + 3 * D + 2 * H).fires, [
    { ts: iso(T0 + 49 * H), threshold: 'stopped_rounds', value: 3 },
    { ts: iso(T0 + 72 * H), threshold: 'days_without_merge', value: 3 }]);
  const many = Array.from({ length: 8 }, (_, i) => run(i * 2, 'handoff'));
  assert.deepEqual(stuckTimeline(many, [], { ...POL, days_without_merge: 0 }, T0 + 20 * H).fires, [{ ts: iso(T0 + 14 * H), threshold: 'runs_without_merge', value: 8 }]);
});

test('4. an item flagged while alive keeps its flag when it goes quiet: 30 days later, no further run, same first time', () => {
  const s = stuckOf(spin(), [], POL, T0 + 33 * D);
  assert.deepEqual(s.flag, { ts: iso(T0 + 49 * H), why: ['4 stopped in a row', '3 days without a merge'] });
  const h = stuckOf(spin().map(r => ({ ...r, end: { outcome: 'handoff' } })), [], POL, T0 + 33 * D);
  assert.deepEqual(h.flag, { ts: iso(T0 + 72 * H), why: ['3 days without a merge'] }, 'the days flag alone is kept too');
});

test('5. a second stage after a pause: stage one on main on day 0, a new round on day 12, now day 12: no flag', () => {
  const rs = [run(-2, 'done'), run(12 * 24, 'handoff')], now = T0 + 12 * D + 2 * H;
  const s = stuckOf(rs, mergesOf(rs, [onMain(T0)]), POL, now);
  assert.equal(s.flag, null); assert.equal(s.runs, 1); assert.equal(s.first, iso(T0 + 12 * D)); assert.equal(s.last_merge, iso(T0));
});

test('the alive window: a second round inside d days of the first keeps the clock; one after a pause revives it at its start', () => {
  assert.deepEqual(stuckTimeline([run(0, 'handoff'), run(30, 'handoff')], [], POL, T0 + 40 * D).fires, [{ ts: iso(T0 + 72 * H), threshold: 'days_without_merge', value: 3 }]);
  assert.deepEqual(stuckTimeline([run(0, 'handoff'), run(10 * 24, 'handoff')], [], POL, T0 + 10 * D + 2 * H).fires,
    [{ ts: iso(T0 + 10 * D), threshold: 'days_without_merge', value: 3 }], 'tried again after a pause with nothing landed: alive again, 10 days without a merge');
});

// ---------- stuck-rule S3a (RM-37): the alarm reads one history, and a finished plan is not a spin ----------
const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
/** a work run with the S3a facts: stage, the base it started on, the head it ended on (o.state: lost / killed, no end) */
const round = (h, outcome, o = {}) => ({ id: `RUN-${++n}`, kind: 'run', state: o.state || 'exited', created: iso(T0 + h * H),
  data: { kind: 'worker', lane: 'water', stage: o.stage || 'FIX', executor: 'claude', model: 'm-a', ...(o.base ? { base: o.base } : {}) },
  history: [{ ev: 'start', ts: iso(T0 + h * H) }, ...(o.state ? [] : [{ ev: 'end', ts: iso(T0 + (h + 1) * H) }])],
  end: o.state ? undefined : { outcome, ...(o.head ? { head: o.head } : {}), ...(outcome === 'stopped' ? { why: o.why || `check failed at h${h}` } : {}) } });
const item7 = { id: 'RM-7', kind: 'item', title: 'water picture', state: 'open', links: ['lane:water'], stages: [] };
const worldAt = (rs, now, o = {}) => worldOf({ now, items: Object.fromEntries(rs.map(r => [r.id, r])), policy: { stuck: POL }, ...o });

test('S3a F1: on home b, norn stuck --replay and norn stuck brief reach the runs of home a\'s item as the tree does (its lane link read in b\'s names)', () => {
  const t = mkTmp('stuck-f1-'), A = path.join(t, 'a'), B = path.join(t, 'b'), at = h => ({ now: () => new Date(Date.now() - h * H), views: false });
  for (const [d, id] of [[A, 'a'], [B, 'b']]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'home.json'), JSON.stringify({ id, bare_home: 'a' })); }
  const theme = record(A, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'T', kind: 'theme', links: [] } }, at(20)).id;
  const it = record(A, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'water', kind: 'item', parent: theme, links: ['lane:x'] } }, at(20)).id;
  const ids = [10, 6].map(h => { const id = record(A, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', lane: 'x', stage: 'FIX', executor: 'claude', model: 'm-a' } }, at(h)).id;
    record(A, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: `the diagnosis at ${h} h` } }, at(h - 1)); return id; });
  fs.mkdirSync(path.join(B, 'homes', 'a', 'copy'), { recursive: true });
  fs.copyFileSync(path.join(A, 'roadmap.jsonl'), path.join(B, 'homes', 'a', 'roadmap.jsonl'));
  fs.copyFileSync(path.join(A, 'runs.jsonl'), path.join(B, 'homes', 'a', 'copy', 'runs.jsonl'));
  const env = { ...process.env, META_ROOT: t, HOME: t, USERPROFILE: t, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1' };
  const norn = (...a) => spawnSync(process.execPath, [NORN, 'stuck', ...a, '--state', B], { encoding: 'utf8', windowsHide: true, env });
  const r = norn('--replay', it);
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout.trim(), `${it}: no threshold crossed (2 runs)`);
  const b = norn('brief', it);
  assert.equal(b.status, 0, b.stderr); assert.match(b.stdout, new RegExp(`## The first diagnosis\\n${ids[0]} \\(FIX, stopped\\): the diagnosis at 10 h`));
});

test('S3a F2: reach gives an item\'s merges to derive and to the replay; a landed stage (a stopped run whose work is on main) is a merge: no crossing after it', () => {
  const rs = [round(0, 'stopped', { stage: 'S1' }), round(2, 'stopped', { stage: 'S1', base: 'b0', head: 'h1' }), round(4, 'stopped', { stage: 'S2' }), round(6, 'stopped', { stage: 'S2' })];
  const W = worldAt(rs, T0 + 10 * H, { scan: id => (id === rs[1].id ? { own: 1, on_main: 'yes' } : null) });   // the scan: its work on main (MC1)
  assert.deepEqual(reach(item7, W).merges, [T0 + 3 * H + 1], 'the landing: just after the stage\'s run ended');
  const d = derive(item7, W);
  assert.equal(d.stuck.last_merge, iso(T0 + 3 * H + 1)); assert.equal(d.stuck.flag, null); assert.equal(d.stuck.stopped_row, 2);
  assert.deepEqual(replayLines([item7], W, W.stuck, reach), ['RM-7: no threshold crossed (4 runs)'], 'the replay reads the same merges');
});

// S6 (TRIAGE-P9 N2): `norn run --item` links the RUN to the item, not its lane; the lane's deliverable is linked nowhere
/** a run of lane `lane` (default sea) that ended o.outcome (default done) on a commit of its own (base b0, head h1) */
const laneRun = (h, o = {}) => { const r = round(h, o.outcome || 'done', { stage: 'S1', base: 'b0', head: 'h1', ...o }); r.data.lane = o.lane || 'sea'; return r; };
const seaDlv = at => ({ id: 'DLV-9', branch: 'norn/sea', lane: 'sea', done_tip: 'h1', state: 'merged', merges: [iso(at)] });
const byRun = (rs, links = []) => ({ id: 'RM-8', kind: 'item', title: 'sea', state: 'open', links: [...links, ...rs.map(r => `run:${r.id}`)], stages: [] });

test('S6: a done run linked by run: alone whose lane\'s deliverable merged after it: reach(item, W).merges holds that merge and derive shows no runs_without_merge flag after it', () => {
  const rs = [laneRun(0), ...[3, 5, 7, 9, 11, 13, 15].map(h => laneRun(h, { outcome: 'handoff', lane: 'shore' }))], now = T0 + 20 * H, it = byRun(rs);
  assert.ok(derive(it, worldAt(rs, now)).stuck.flag, 'the control: 8 runs and no merge reached is a flag');
  const W = worldAt(rs, now, { dlv: [seaDlv(T0 + 2 * H)] });
  assert.deepEqual(reach(it, W).merges, [T0 + 2 * H], 'the first merge of its lane\'s deliverable after the run ended');
  const s = derive(it, W).stuck;
  assert.equal(s.flag, null); assert.equal(s.last_merge, iso(T0 + 2 * H)); assert.equal(s.runs, 7);
});

test('S6: the same deliverable merged BEFORE the run ended: no merge for the item; nor for a done run with no commit of its own', () => {
  const r = laneRun(0);
  assert.deepEqual(reach(byRun([r]), worldAt([r], T0 + 5 * H, { dlv: [seaDlv(T0 + H / 2)] })).merges, [], 'a lane carries stages one after another: an earlier merge is an earlier stage\'s');
  const p = laneRun(0, { head: 'b0' });
  assert.deepEqual(reach(byRun([p]), worldAt([p], T0 + 5 * H, { dlv: [seaDlv(T0 + 2 * H)] })).merges, [], 'a plan that ended where it started built nothing that merged');
});

test('S6: the item\'s branches and status are the same with and without that deliverable (the rule adds a merge time only)', () => {
  const rs = [laneRun(0)], it = byRun(rs), a = worldAt(rs, T0 + 5 * H), b = worldAt(rs, T0 + 5 * H, { dlv: [seaDlv(T0 + 2 * H)] });
  assert.deepEqual(reach(it, b).branches, reach(it, a).branches);
  const [da, db] = [derive(it, a), derive(it, b)];
  assert.equal(db.status, da.status); assert.deepEqual(db.branches, da.branches); assert.deepEqual(db.stages, da.stages);
  assert.equal(db.stuck.last_merge, iso(T0 + 2 * H));
});

test('S6: a lane-linked item counts each merge once (a lane: and a run: link reach the deliverable; two runs of the lane before one merge)', () => {
  const rs = [laneRun(0), laneRun(0.5)], W = worldAt(rs, T0 + 5 * H, { dlv: [seaDlv(T0 + 2 * H)] });
  assert.deepEqual(reach(byRun(rs, ['lane:sea']), W).merges, [T0 + 2 * H]);
  assert.deepEqual(reach(byRun(rs), W).merges, [T0 + 2 * H]);
});

// S7 (TRIAGE-P12 3, RM-43): a run record of before 1 Dec has no base, so madeCommit cannot tell (null). The round rule counts it as a
// round; its lane's merge must count against the alarm alike - only a run PROVEN to have built nothing brings no merge
test('S7: a done run with no base on its record, linked by run: alone, whose lane\'s deliverable merged after it: reach(item, W).merges holds that merge', () => {
  const r = laneRun(0, { base: null });
  assert.equal(r.data.base, undefined);
  assert.deepEqual(reach(byRun([r]), worldAt([r], T0 + 5 * H, { dlv: [seaDlv(T0 + 2 * H)] })).merges, [T0 + 2 * H]);
});

test('S7: RM-43\'s shape - three rounds on day 0 (a hand-off, two stops), two done runs with no base on day 6 whose lanes\' deliverables merged after them, now day 20: no flag, last_merge the later merge', () => {
  const shore = ['handoff', 'stopped', 'stopped'].map((outcome, i) => laneRun(2 * i, { outcome, lane: 'shore', base: null }));
  const sea = laneRun(6 * 24, { base: null }), bay = laneRun(6 * 24 + 3, { base: null, lane: 'bay' }), rs = [...shore, sea, bay], it = byRun(rs), now = T0 + 20 * D;
  const bayDlv = at => ({ id: 'DLV-10', branch: 'norn/bay', lane: 'bay', done_tip: 'h1', state: 'merged', merges: [iso(at)] });
  assert.deepEqual(derive(it, worldAt(rs, now)).stuck.flag?.why, ['3 days without a merge'], 'the control: the flag of today');
  const s = derive(it, worldAt(rs, now, { dlv: [seaDlv(T0 + (6 * 24 + 2) * H), bayDlv(T0 + (6 * 24 + 5) * H)] })).stuck;
  assert.equal(s.flag, null); assert.equal(s.last_merge, iso(T0 + (6 * 24 + 5) * H));
});

test('S3a F3: the brief\'s first diagnosis is the first ended round since the last merge, not of the item\'s whole history', () => {
  const rs = [round(0, 'stopped', { why: 'the old episode' }), round(4, 'stopped', { why: 'the new episode' }), round(6, 'stopped'), round(8, 'stopped')];
  const s = stuckOf(rs, [T0 + 3 * H], POL, T0 + 10 * H);
  assert.ok(s.flag);
  assert.match(reviewBrief('RM-7', node(s), rs), new RegExp(`## The first diagnosis\\n${rs[1].id} \\(FIX, stopped\\): the new episode`));
});

test('S3a F4 (DEC-b-354): a round that ended DONE with no commit is no round of a stuck episode; one stopped, lost or killed round makes them count again; unknown base / head counts', () => {
  const plans = () => [0, 48, 96].map(h => round(h, 'done', { base: 'b0', head: 'b0' }));
  const now = T0 + 4 * D + 2 * H, days = { ts: iso(T0 + 72 * H), threshold: 'days_without_merge', value: 3 };
  assert.deepEqual(stuckTimeline(plans(), [], POL, now).fires, [], 'three finished plans over four days: no flag');
  assert.equal(stuckOf(plans(), [], POL, now).runs, 0);
  const rs = plans(), d = derive(item7, worldAt(rs, now));
  assert.equal(d.stuck.runs, 0, 'road show counts 0 runs for them'); assert.equal(d.stuck.flag, null);
  assert.deepEqual(stuckTimeline([...plans(), round(24, 'stopped')], [], POL, now).fires, [days], 'one stopped round among them: counted as today');
  assert.equal(stuckOf([...plans(), round(24, 'stopped')], [], POL, now).runs, 4);
  for (const state of ['lost', 'killed']) assert.deepEqual(stuckTimeline([...plans(), round(24, null, { state })], [], POL, now).fires, [days], state);
  assert.deepEqual(stuckTimeline([0, 48, 96].map(h => round(h, 'done')), [], POL, now).fires, [days], 'base and head unknown: counted as today');
  assert.deepEqual(stuckTimeline([0, 48, 96].map(h => round(h, 'done', { base: 'b0', head: 'c1' })), [], POL, now).fires, [days], 'a done round with a commit: as today');
  assert.deepEqual(stuckTimeline([round(-10, 'stopped'), ...plans()], [T0 - 5 * H], POL, now).fires, [], 'a stopped round before the merge is another episode\'s');
});

// run-own-commits S2 (RM-b-89): a plan that merged origin/main first and committed nothing ends on a head other than its base; the
// branches scan's own count (runs[RUN-n].own, gitfacts ownRevs) says it has none of its own - no round, as base = head is
test('S2 (RM-b-89): three plans that ended done on a moved head with no commit of their own are no rounds: no flag, runs 0; with one stopped round in the episode they count again; with no line in the scan they count as today', () => {
  const plans = () => [0, 48, 96].map(h => round(h, 'done', { base: 'b0', head: 'm1' }));
  const now = T0 + 4 * D + 2 * H, days = { ts: iso(T0 + 72 * H), threshold: 'days_without_merge', value: 3 }, none = id => (/^RUN-/.test(id) ? 0 : null);
  assert.deepEqual(stuckTimeline(plans(), [], POL, now, { own: none }).fires, [], 'three plans that took main: no flag');
  assert.equal(stuckOf(plans(), [], POL, now, { own: none }).runs, 0);
  const rs = plans(), d = derive(item7, worldAt(rs, now, { own: Object.fromEntries(rs.map(r => [r.id, 0])) }));
  assert.deepEqual([d.stuck.runs, d.stuck.flag], [0, null], 'road show counts 0 runs for them (the counts given to worldOf as a map)');
  const st = round(24, 'stopped'), own = id => (id === st.id ? null : 0);
  assert.deepEqual(stuckTimeline([...plans(), st], [], POL, now, { own }).fires, [days], 'one stopped round among them: counted as today');
  assert.equal(stuckOf([...plans(), st], [], POL, now, { own }).runs, 4);
  assert.deepEqual(stuckTimeline(plans(), [], POL, now, { own: () => null }).fires, [days], 'no line in the scan: counted as today');
  assert.deepEqual(stuckTimeline(plans(), [], POL, now, { own: () => 1 }).fires, [days], 'one commit of its own: counted as today');
});

test('S3a F5: the Settings text of policy.stuck.days_without_merge says the rule as built', () => {
  const s = SETTINGS.find(x => x.key === 'policy.stuck.days_without_merge');
  assert.match(s.help, /and a round of it started in the last that many days/);
});

// ---------- stuck-rule S3b (RM-37, DEC-b-394 'carry'): the item carries its reviews ----------
/** an approach-review decision as the fold keeps it (created = h hours after T0) */
const review = (id, h, choice, o = {}) => ({ id, kind: 'decision', state: 'in-force', by: o.by || 'checkin', created: iso(T0 + h * H), ...(o.run ? { run: o.run } : {}),
  data: { lane: 'water', question: `${o.of || 'RM-7'} approach review`, choice, why: o.why || `why ${id}`, ...(o.plain ? {} : { approach_review: o.of || 'RM-7' }) } });
const stops = () => [round(0, 'stopped'), round(2, 'stopped'), round(4, 'stopped')];
const LONG = 'kept: the double strip fetch (on main, fix unlanded); never touched: the dod handover. ' + 'x'.repeat(900);

test('S3b: the tree\'s item carries reviews [{ id, ts, by, verdict }], oldest first, folded once per world from the decisions; a decision without approach_review is none', () => {
  const ds = [review('DEC-9', 30, 'keep the approach'), review('DEC-5', 10, 'change: one fix stage per red'), review('DEC-6', 20, 'Drop it'), review('DEC-7', 25, 'keep', { plain: true }), review('DEC-8', 26, 'keep', { of: 'RM-8' })];
  const W = worldAt([...stops(), ...ds], T0 + 40 * H);
  assert.deepEqual(derive(item7, W).reviews, [{ id: 'DEC-5', ts: iso(T0 + 10 * H), by: 'checkin', verdict: 'change' }, { id: 'DEC-6', ts: iso(T0 + 20 * H), by: 'checkin', verdict: 'other' },
    { id: 'DEC-9', ts: iso(T0 + 30 * H), by: 'checkin', verdict: 'keep' }]);
  assert.equal(derive(item7, W).reviews, W.reviews['RM-7'], 'one fold per world: derive reads it, never folds it again');
  assert.deepEqual(Object.keys(W.reviews).sort(), ['RM-7', 'RM-8']);
  assert.deepEqual(derive({ ...item7, id: 'RM-9' }, W).reviews, [], 'an item with no review');
});

test('S3b: norn stuck brief prints "## Earlier reviews" before the stop reasons, every review in full; question 2 then asks after each earlier cause; none = the brief as today', () => {
  const rs = stops(), s = stuckOf(rs, [], POL, T0 + 10 * H), ds = [review('DEC-5', -30, 'change: one fix stage per red', { why: LONG, run: 'RUN-r1' }), review('DEC-6', -20, 'keep', { by: 'owner' })];
  const b = reviewBrief('RM-7', node(s), rs, ds);
  const at = k => b.indexOf(k);
  assert.ok(at('## The first diagnosis') < at('## Earlier reviews') && at('## Earlier reviews') < at('## The last stop reasons'), b);
  assert.ok(b.includes(LONG), 'the why as recorded, not shortened');
  assert.match(b, /## Earlier reviews\nDEC-5, 2030-01-05 02:00Z, by checkin \(RUN-r1\)\nChoice: change: one fix stage per red\nWhy: kept: /);
  assert.ok(at('DEC-5,') < at('DEC-6,'), 'oldest first'); assert.match(b, /\n\nDEC-6, 2030-01-05 12:00Z, by owner\nChoice: keep\nWhy: why DEC-6\n\n## The last stop reasons/);
  assert.match(b, /\n2\. For each cause an earlier review named: removed, kept or never touched\? Then the new ones\.\n/);
  const none = reviewBrief('RM-7', node(s), rs, []);
  assert.doesNotMatch(none, /Earlier reviews/); assert.match(none, /\n2\. Which diagnosed cause is still open\?/);
  assert.equal(reviewBrief('RM-7', node(s), rs), none, 'no reviews passed reads as today');
});

test('S3b: road show prints the item\'s reviews on one line; the notice and the wake text of a new flag on an item reviewed before name the latest one', () => {
  const W = worldAt([...stops(), review('DEC-b-55', -14 * 24, 'change: land first'), review('DEC-b-56', -13 * 24, 'keep')], T0 + 10 * H);
  const d = derive(item7, W), nd = { ...item7, ...d, flags: { claimed: null, drift: [], idle: null, gone: [] }, children: [] };
  assert.ok(renderItem(nd).includes('      reviews: DEC-b-55 change 23 Dec, DEC-b-56 keep 24 Dec'), renderItem(nd).join('\n'));
  assert.ok(!renderItem({ ...nd, reviews: [] }).some(l => /reviews:/.test(l)), 'no review: no line');
  const t = mkTmp('stuck-s3b-'), flag = { ts: iso(T0 + 5 * H), why: ['3 stopped in a row'] };
  const it = { id: 'RM-7', title: 'water picture', links: ['lane:water'], reviews: d.reviews, stuck: { ...d.stuck, flag } };
  const sw = stuckSweep(t, [it]);
  assert.match(sw.notices[0].body, /^RM-7 water picture: 3 rounds without a merge, the first 0 d ago, 3 stopped in a row; since the last merge 3 ended runs, \? tokens, \$\?; reviewed before: DEC-b-56 keep 24 Dec\. Further rounds/);
  assert.match(stuckWake(t, 'changed: stuck:RM-7'), /RM-7 stuck \(3 stopped in a row; 3 rounds without a merge, the first 0 d ago, 3 stopped in a row; since the last merge 3 ended runs, \? tokens, \$\?; reviewed before: DEC-b-56 keep 24 Dec\); last stops:/);
  const late = { ...it, reviews: [...d.reviews, { id: 'DEC-b-57', ts: iso(T0 + 6 * H), by: 'owner', verdict: 'keep' }], stuck: { ...it.stuck, flag: { ...flag, ts: iso(T0 + 4 * H) } } };
  const t2 = mkTmp('stuck-s3b-');
  assert.match(stuckSweep(t2, [late]).notices[0].body, /reviewed before: DEC-b-56 keep/, 'a review after the flag is not "before"');
  const t3 = mkTmp('stuck-s3b-'), plain = stuckSweep(t3, [{ ...it, reviews: [] }]);
  assert.match(plain.notices[0].body, /^RM-7 water picture: 3 rounds without a merge, the first 0 d ago, 3 stopped in a row; since the last merge 3 ended runs, \? tokens, \$\?\. Further rounds/, 'never reviewed: no review clause, the S4a cost clause as on every notice');
  assert.equal('review' in readStuck(t3)['RM-7'], false, 'stuck.json as today');
});

test('S3b: the CLI - norn stuck brief and norn road show read the item\'s approach reviews from the records', () => {
  const t = mkTmp('stuck-s3b-cli-'), S = path.join(t, 'state'), at = h => ({ now: () => new Date(Date.now() - h * H), views: false });
  fs.mkdirSync(S, { recursive: true });
  const theme = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'T', kind: 'theme', links: [] } }, at(40)).id;
  const it = record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'water', kind: 'item', parent: theme, links: ['lane:x'] } }, at(40)).id;
  for (const h of [30, 20, 10]) { const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', lane: 'x', stage: 'FIX', executor: 'claude', model: 'm-a' } }, at(h)).id;
    record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'stopped', why: `stop at ${h} h` } }, at(h - 1)); }
  const dec = (h, choice, why) => record(S, { kind: 'decision', ev: 'create', by: 'owner', data: { lane: 'x', question: `${it} approach review`, choice, why, approach_review: it } }, at(h)).id;
  const d1 = dec(25, 'change: smaller stages', 'the first why, in full'), d2 = dec(15, 'keep', 'the second why');
  record(S, { kind: 'decision', ev: 'create', by: 'owner', data: { lane: 'x', question: 'unrelated', choice: 'keep', why: 'not a review' } }, at(12));
  const env = { ...process.env, META_ROOT: t, HOME: t, USERPROFILE: t, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1' };
  const norn = (...a) => spawnSync(process.execPath, [NORN, ...a, '--state', S], { encoding: 'utf8', windowsHide: true, env });
  const b = norn('stuck', 'brief', it);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, new RegExp(`## Earlier reviews\\n${d1}, .* by owner\\nChoice: change: smaller stages\\nWhy: the first why, in full\\n\\n${d2}, .* by owner\\nChoice: keep\\nWhy: the second why\\n\\n## The last stop reasons`));
  const r = norn('road', 'show', it);
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, new RegExp(`\\n {6}reviews: ${d1} change \\d+ \\w{3}, ${d2} keep \\d+ \\w{3}\\n`));
  assert.doesNotMatch(r.stdout, /unrelated/);
});
