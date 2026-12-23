// A run the sweep closed late (its machine went down and took the supervisor along) stopped when it was recorded lost. Every table that tells how
// long a run ran, or when it stopped, reads that one rule (runchain.mjs runEnd): on 22 December one run ran 15 min on the Runs page and 2,671 min
// in its lane's row, its lane's total and the run statistics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { record, loadState } from '../engine/lib/records.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneWorld } from '../engine/lib/lanestate.mjs';
import { runsTotal } from '../engine/lib/cost.mjs';
import { cvWindow } from '../engine/lib/cv.mjs';
import { runRows } from '../engine/lib/runstats.mjs';
import { renderQueue } from '../engine/lib/views.mjs';
import { mkTmp } from './helpers/tmp.mjs';

test('a run lost after 15 min and closed by the sweep two days later ran 15 min in every table, and stands in the recent ends where it stopped', () => {
  const state = mkTmp('norn-run-end-'), at = min => Date.parse('2026-12-20T08:00:00Z') + min * 60e3, now = at(3000);
  const rec = (ev, id, min, data) => record(state, { kind: 'run', ev, ...(id ? { id } : {}), by: 'launcher', data }, { now: () => new Date(at(min)), run: null, views: false }).id;
  const start = (min, data) => rec('start', null, min, { executor: 'claude', model: 'claude-opus-5-5', effort: 'high', kind: 'worker', lane: 'gen', stage: 'S1', ...data });
  const sweep = { outcome: 'crash', exit: null, outcome_source: 'sweep', usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } };
  record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } }, { now: () => new Date(at(0)), run: null, views: false });
  const gone = start(0), ck = start(1, { kind: 'checkin', lane: 'checkin' });
  rec('lost', gone, 15, { why: 'machine rebooted' }); rec('lost', ck, 16, { why: 'machine rebooted' });
  const other = start(60, { lane: 'dash' }); rec('end', other, 90, { outcome: 'done', exit: 0 });
  for (const id of [gone, ck]) rec('end', id, 2671, sweep);
  const items = loadState(state).items, run = items[gone], o = { now, sessions: new Map(), projectsDir: state, codexDir: state };
  const lane = laneRows(laneWorld(state, { now }), { all: true }).find(l => l.name === 'gen');
  assert.deepEqual({ lane: lane.runs.map(b => b.min), total: runsTotal([run], o).min, stats: runRows({ runs: [run] })[0].minutes,
    cv: cvWindow([{ project: 'demo', items: [run], dlvs: [], state }], { now, days: 7, usdPerPct: 1 }).rows[0].wall_min.median }, { lane: [15], total: 15, stats: 15, cv: 15 });
  assert.deepEqual(renderQueue(loadState(state)).split('## Recent ends')[1].match(/RUN-\d+/g), [other, ck, gone], 'the newest stop first');
});
