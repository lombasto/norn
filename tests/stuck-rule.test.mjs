// stuck-rule S1 (DEC-a-808): STUCK means work was tried again and again and nothing landed; time alone never makes an item stuck.
// (1) a linked branch on main is a merge of the episode, its time read from main when the deliverable carries none; (2)
// days_without_merge fires only while the episode is alive (a round started inside the window). Pure: hand-built runs and branch rows.
// S3a (RM-37): the replay and the brief read the tree's history (home links, landed stages), the brief's first diagnosis is the
// episode's, and a round that ended DONE with no commit is no round of a stuck episode (DEC-b-354); F1 drives the CLI on two state dirs.
// reads: engine/bin/cmd/planning.mjs
// reads: engine/lib/stuck.mjs
// reads: engine/lib/roadmap.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stuckTimeline, stuckOf, mergesOf, reviewBrief, stuckWords, replayLines } from '../engine/lib/stuck.mjs';
import { worldOf, derive, reach } from '../engine/lib/roadmap.mjs';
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

test('S3a F2: reach gives an item\'s merges to derive and to the replay; a landed stage (a stopped run whose head is on main) is a merge: no crossing after it', () => {
  const rs = [round(0, 'stopped', { stage: 'S1' }), round(2, 'stopped', { stage: 'S1', base: 'b0', head: 'h1' }), round(4, 'stopped', { stage: 'S2' }), round(6, 'stopped', { stage: 'S2' })];
  const W = worldAt(rs, T0 + 10 * H, { shas: { h1: true } });
  assert.deepEqual(reach(item7, W).merges, [T0 + 3 * H + 1], 'the landing: just after the stage\'s run ended');
  const d = derive(item7, W);
  assert.equal(d.stuck.last_merge, iso(T0 + 3 * H + 1)); assert.equal(d.stuck.flag, null); assert.equal(d.stuck.stopped_row, 2);
  assert.deepEqual(replayLines([item7], W, W.stuck, reach), ['RM-7: no threshold crossed (4 runs)'], 'the replay reads the same merges');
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

test('S3a F5: the Settings text of policy.stuck.days_without_merge says the rule as built', () => {
  const s = SETTINGS.find(x => x.key === 'policy.stuck.days_without_merge');
  assert.match(s.help, /and a round of it started in the last that many days/);
});
