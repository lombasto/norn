// work-order W6 (PLAN 5.3, evidence 4): main fix first. On 5 Dec the check-in queued RUN-b-1751 on lane ci-fix for main's red CI run
// 47466891083 at 02:35Z, behind its own lane's live run RUN-b-1749 (ended 02:42Z) and lane-state's PR (after dlv:DLV-b-162:merged), at the
// default priority. A P1 merge, a P1 and a P2 build started over it; it started at 03:17Z. Replayed here: with main red (the cache file
// ci-main.json, as ciwatch.mjs writes it) the fix is first in the fill order and ready once its own lane's run ended, the door refuses the
// after: on another lane's work, and `norn plan` marks it [fixes main]; with main green it is an ordinary run.
// reads: engine/lib/usageguard.mjs, engine/lib/checkinguards.mjs, engine/lib/prcache.mjs, engine/lib/plan.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { queueRun, readiness } from '../engine/lib/runs.mjs';
import { queueOf, MAIN_FIX_KEY } from '../engine/lib/queueorder.mjs';
import { RunError } from '../engine/lib/runerrors.mjs';
import { loadState, record } from '../engine/lib/records.mjs';
import { fixFacts, mainRed } from '../engine/lib/prcache.mjs';
import { fixesMain, CI_FIX_LANE } from '../engine/lib/usageguard.mjs';
import { mainFixRefusal } from '../engine/lib/checkinguards.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { buildPlan, formatPlan } from '../engine/lib/plan.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const PIN = { free_gb: 64, cpu_pct: 5 };   // the machine's own load never gates these fills
const RED = { conclusion: 'failure', createdAt: '2026-12-05T01:58:02Z', databaseId: 47466891083, headSha: 'f00d', status: 'completed' };
const GREEN = { ...RED, conclusion: 'success', createdAt: '2026-12-05T03:40:00Z', databaseId: 47470000000 };
/** ci-main.json as ciwatch.mjs writes it: the runs newest first */
const ci = (state, ...runs) => fs.writeFileSync(path.join(state, 'ci-main.json'), JSON.stringify({ ts: Date.now(), runs, seen: {}, failed: {} }));

function sandbox() {
  const t = mkTmp('meta-queueorder-'), state = path.join(t, 'state', 'norn'), locks = path.join(t, 'state', 'locks');
  for (const d of [state, locks]) fs.mkdirSync(d, { recursive: true });
  let n = 0;
  const q = (o = {}) => {
    const budget = { max_claude_workers: 4 }, budget_file = path.join(t, `budget-${++n}.json`), wt = path.join(t, `wt${n}`), brief = path.join(t, `b${n}.md`);
    fs.writeFileSync(budget_file, JSON.stringify(budget)); fs.mkdirSync(wt, { recursive: true }); fs.writeFileSync(brief, 'mode: done\n');
    return queueRun({ state, locksDir: locks, executor: 'fake', worktree: wt, notes: path.join(t, 'NOTES.md'), hbMs: 150, staleMs: 3000, policy: { auto_resume_max: 0 }, tick: null, brief, budget, budget_file, ...o }).run;
  };
  const run = (lane, end) => { const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane } }, { views: false }).id;
    if (end) record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false }); return id; };
  const dlv = lane => record(state, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo: 'r', branch: `norn/${lane}`, lane, delivers: 'x' } }, { views: false }).id;
  const runs = () => Object.values(loadState(state).items).filter(i => i.kind === 'run');
  return { t, state, q, run, dlv, runs, order: () => queueOf(runs(), {}, fixFacts(state)).map(x => x.id) };
}
/** the 02:35Z queue: the fix behind its own lane's live run, and the runs that started over it in the next 42 min, queued at their start */
function replay(d) {
  const live = d.run(CI_FIX_LANE, false);   // RUN-b-1749, ci-fix teardown flakes, running until 02:42:42Z
  const fix = d.q({ lane: CI_FIX_LANE, stage: 'CI-47466891083', after: parseAfter(`run:${live}:ended`) });
  const merge = d.q({ lane: 'usage-onereading', stage: 'MERGE', priority: 'P1' }), s5 = d.q({ lane: 'lane-state', stage: 'S5', priority: 'P1' }), s2 = d.q({ lane: 'usage-context', stage: 'S2', priority: 'P2' });
  return { live, fix, merge, s5, s2 };
}

test('W6 red rows: main red - the fix is first in the fill order, its only wait is its own lane\'s run, and once that ended it is ready', () => {
  const d = sandbox(); ci(d.state, RED);
  const { live, fix, merge, s5, s2 } = replay(d);
  assert.deepEqual(d.order(), [fix, merge, s5, s2], 'ahead of the P1 merge and the P1 build');
  let row = readiness(d.state, { resources: () => PIN }).find(r => r.id === fix);
  assert.deepEqual(row.terms, [`after run:${live}:ended unmet`], 'no land-first, no priority: only its own lane\'s live run');
  record(d.state, { kind: 'run', ev: 'end', id: live, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false });
  const rows = readiness(d.state, { resources: () => PIN });
  row = rows.find(r => r.id === fix);
  assert.equal(row.ready, true, row.terms.join('; '));
  assert.equal(rows[0].id, fix);
  assert.deepEqual(row.main_fix, { run: RED.databaseId });
});

test('W6: ahead of everything (owner question Q-b-132 option 1) - a P0 merge and P0 work included; the rank is one constant', () => {
  const d = sandbox(); ci(d.state, RED);
  const p0 = d.q({ lane: 'water', stage: 'BUILD', priority: 'P0' }), m0 = d.q({ lane: 'fog', stage: 'MERGE', priority: 'P0' }), fix = d.q({ lane: CI_FIX_LANE, stage: 'CI-47466891083', priority: 'P3' });
  assert.deepEqual(d.order(), [fix, m0, p0]);
  assert.equal(MAIN_FIX_KEY, -4, 'below a P0 landing run\'s -3: the one place the rank is set');
});

test('W6: main green again - the fix is an ordinary run (its priority, behind the merge), and no row is marked', () => {
  const d = sandbox(); ci(d.state, GREEN, RED);
  const { fix, merge, s5, s2 } = replay(d);
  assert.equal(mainRed(d.state), null, 'a later green run ends the red');
  assert.deepEqual(d.order(), [merge, s5, fix, s2], 'P2 by its queue time: after the P1 runs, before the younger P2');
  assert.equal(queueOf(d.runs(), {}, fixFacts(d.state)).find(x => x.id === fix).main_fix, null);
  assert.equal(fixesMain({ lane: CI_FIX_LANE }, fixFacts(d.state)), false);
});

test('W6: the door refuses a main fix queued --after another lane\'s deliverable or run, with the reason; its own lane\'s run and a green main pass', () => {
  const d = sandbox(); ci(d.state, RED);
  const other = d.dlv('lane-state'), live = d.run(CI_FIX_LANE, false), work = d.run('lane-state', false);
  assert.throws(() => d.q({ lane: CI_FIX_LANE, stage: 'CI-47466891083', after: parseAfter(`run:${live}:ended,dlv:${other}:merged`) }),
    e => e instanceof RunError && e.code === 2 && /^main fix: a run on lane ci-fix while main's CI is red goes ahead of all other work - it waits for no other lane \(after dlv:DLV-\d+:merged is lane lane-state's\)/.test(e.message));
  assert.throws(() => d.q({ lane: CI_FIX_LANE, stage: 'CI-1', after: parseAfter(`run:${work}:ended`) }), /after run:RUN-\d+:ended is lane lane-state's/);
  assert.equal(d.runs().filter(r => r.state === 'queued').length, 0, 'nothing was queued');
  assert.ok(d.q({ lane: CI_FIX_LANE, stage: 'CI-47466891083', after: parseAfter(`run:${live}:ended`) }), 'its own lane\'s live run: allowed (ciFixPlan)');
  assert.ok(d.q({ lane: 'other', stage: 'S1', after: parseAfter(`dlv:${other}:merged`) }), 'not a main fix: the door does not apply');
  ci(d.state, GREEN, RED);
  assert.ok(d.q({ lane: CI_FIX_LANE, stage: 'CI-2', after: parseAfter(`dlv:${other}:merged`) }), 'main green: an ordinary run may wait on anything');
  assert.equal(mainFixRefusal({ lane: CI_FIX_LANE, after: parseAfter('q:Q-1') }, () => 'x'), null, 'a question is no other lane\'s work');
});

test('W6 Done: norn plan marks the main fix [fixes main]', () => {
  const d = sandbox(); ci(d.state, RED);
  const { fix, merge } = replay(d);
  const show = () => formatPlan(buildPlan({ project: 'norn', runs: d.runs(), ready: readiness(d.state, { resources: () => PIN }), prs: fixFacts(d.state) })).split('\n');
  const line = id => show().find(l => l.includes(`(${id})`));
  assert.match(line(fix), /^ {2}1\. .*\(RUN-\d+\) \[fixes main\]/);
  assert.doesNotMatch(line(merge), /fixes main/);
  ci(d.state, GREEN, RED);
  assert.doesNotMatch(line(fix), /fixes main/, 'main green: no mark');
});
