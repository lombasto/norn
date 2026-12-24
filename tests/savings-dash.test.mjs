// savings S3b (RM-b-23, SAVINGS.md 7.2 / 7.3 / 7.4): the lane's and the run's savings line on the dashboard, from the reading the tick
// stored (<state>/savings.json): GET /api/lane carries saved { line, at } (savings.mjs laneLine), GET /api/run an ended worker run's
// saved (runLine; runs-size S2b: no /api/agents row carries it, the drawer loads it); none, an old reading (no per_run) or a run that is not
// an ended worker run of this home: no line. The Runs drawer's Result block prints it. The dash fixture (temp dirs), no browser.
// reads: engine/dash/routes/spend.mjs, engine/dash/routes/lanes.mjs, engine/dash/routes/runs.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { record } from '../engine/lib/records.mjs';
import { laneLine, runLine, rowOf, savingsFile } from '../engine/lib/savings.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { runsViewOf } from '../engine/dash/pages/runs.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const unit = (lane, ids) => ({ key: `${lane}|S1`, lane, stage: 'S1', sessions: ids.length, runs: ids, actual_usd: 4, plain_usd: 5.5, plain_low: 4.5, plain_high: 7.5, saved_usd: 1.5, peak: 90000, plain_peak: 200000,
  per_run: ids.map((id, i) => ({ id, actual_usd: 2, plain_usd: 2 + i * 1.5, plain_low: 2 + i, plain_high: 2 + i * 3 })) });
const reading = (at, units) => ({ now: at, since: new Date(Date.parse(at) - 7 * 864e5).toISOString(), days: 7, window: 'rolling', method: {},
  projects: [{ project: 'kestrel', runs: 3, actual_usd: 4, units, unmeasured: 0, unmeasured_runs: [] }] });
// the scene on the fixture's kestrel (RUN-1 seabed ended, RUN-2 a codex run): a running worker run, an ended check-in, a worker run that ended after the reading, one of 9 days ago
function scene(f) {
  const S = f.pa.state, days = n => ({ now: () => new Date(Date.now() - n * 864e5) }), start = (data, o) => record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', ...data } }, o).id;
  const end = (id, o) => record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, o);
  const old = start({ kind: 'worker', lane: 'seabed' }, days(9)); end(old, days(8.9));
  const live = start({ kind: 'worker', lane: 'gen' }), ck = start({ kind: 'checkin' }), late = start({ kind: 'worker', lane: 'seabed' });
  for (const id of [ck, late]) end(id);
  return { live, ck, late, old };
}
const store = (f, s) => fs.writeFileSync(savingsFile(f.pa.state), JSON.stringify(s));
const one =async (f, id) => (await f.get(`/api/run?project=kestrel&run=${id}`)).data;

test('GET /api/lane carries saved { line, at } and GET /api/run an ended worker run\'s saved, no /api/agents row; a running run and a check-in none; the drawer prints it', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const { live, ck, late, old } = scene(f), at = new Date(Date.now() - 3600e3).toISOString(), s = reading(at, [unit('seabed', ['RUN-9', 'RUN-1'])]), row = rowOf(s, 'kestrel');
    store(f, s);
    const lane = (await f.get('/api/lane?project=kestrel&lane=seabed')).data;
    assert.deepEqual(lane.saved, { line: laneLine(row, 'seabed'), at }); assert.match(lane.saved.line, /^seabed, last 7 days: 2 sessions, \$4\.00\. /);
    const a = (await f.get('/api/agents?project=kestrel&window=24h')).data, r1 = await one(f, 'RUN-1');
    assert.deepEqual(a.tree.filter(n => 'saved' in n).map(n => n.id), [], 'no /api/agents row carries saved');
    assert.equal(r1.run.saved, runLine(row, 'RUN-1', r1.run));
    assert.match(r1.run.saved, /^RUN-1 \(seabed \| S1, session 2 of 2\): cost \$2\.00; its calls in one plain session about \$3\.50/);
    assert.equal((await one(f, late)).run.saved, `${late}: not read yet (the tick reads the savings hourly)`, 'ended after the reading');
    assert.equal((await one(f, old)).run.saved, `${old}: older than the 7 days this reading covers`);
    for (const id of [live, ck, 'RUN-2']) assert.ok(!('saved' in (await one(f, id)).run), `${id}: no saved key`);
    // the drawer draws the row merged with its loaded run (runs-acts.mjs runLoad keeps it as runDet)
    const ctx = { now: Date.now(), projects: [], project: 'kestrel', runsView: runsViewOf(new URLSearchParams()), runDet: { key: 'kestrel|RUN-1', v: r1 } }, doc = id => { const h = renderTab('runs', a, { ...ctx, run: id }); return h.slice(h.lastIndexOf('<article', h.indexOf('id="run-doc"'))); };
    const res = doc('RUN-1').match(/<section class="rd-sec" id="run-result">[^]*?<\/section>/)?.[0] ?? '';
    assert.match(res, /<span class="mute">ran<\/span>[^]*<span class="mute">saved<\/span><span class="rd-saved">RUN-1 \(seabed \| S1, session 2 of 2\): cost \$2\.00;/, 'one more kv line after ran');
    assert.doesNotMatch(doc(live), /id="run-result"|rd-saved/, 'a live run: no Result block, no line');
  } finally { await f.done(); }
});

test('no savings.json: saved is null on the lane and absent on the run; a reading whose units have no per_run: both routes answer 200 with no line', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    scene(f);
    const none = async () => {
      const l = await f.get('/api/lane?project=kestrel&lane=seabed'), r = await f.get('/api/run?project=kestrel&run=RUN-1');
      assert.deepEqual([l.status, r.status], [200, 200]); assert.equal(l.data.saved, null); assert.ok(!('saved' in r.data.run), 'RUN-1: no saved key');
    };
    await none();
    const s = reading(new Date(Date.now() - 3600e3).toISOString(), [unit('seabed', ['RUN-1'])]); delete s.projects[0].units[0].per_run; delete s.projects[0].unmeasured_runs;
    store(f, s); await none();
  } finally { await f.done(); }
});
