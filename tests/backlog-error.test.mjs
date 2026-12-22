// backlog-error S2 (RM-b-87 S2): the Lanes page's merge backlog is the deliverables child's count per project. When one project's
// read failed, GET /api/lanes's backlog read a calm 0 (backlogOf took the empty rows and dropped the error) while the merge queue
// could be full. The answer now names the project and the reason (backlog.error), the page says it in words instead of a number,
// and a read still in flight reads pending, no error.
// Any refresher's child that failed (deliverables, roadmap, plan) keeps its last answer beside the error and is asked again by itself.
// reads: engine/dash/routes/lanes.mjs, engine/dash/pages/lanes.mjs, engine/dash/cells.mjs, engine/lib/deliverables.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { record } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { backlogOfParts } from '../engine/dash/routes/lanes.mjs';
import { lanes } from '../engine/dash/pages/lanes.mjs';

const ok = (n = 0) => ({ rows: Array.from({ length: n }, (_, i) => ({ id: `DLV-${i + 1}`, state: 'done', record_state: 'open', done_utc: new Date().toISOString() })), pending: false });

test('backlog-error 1: a project whose deliverables read fails names itself and the reason in GET /api/lanes, not a plain 0', async () => {
  const f = await fixture({ dash: { deliverablesTtlMs: 100 } });
  try {
    // the deliverables child loads the project from its file: a var that shadows a builtin is refused there (the dashboard keeps its
    // loaded copy), so kestrel's read fails from here on and other's goes on
    fs.writeFileSync(f.pa.file, JSON.stringify({ ...JSON.parse(fs.readFileSync(f.pa.file, 'utf8')), vars: { home: 'x' } }));
    let d;
    for (let i = 0; i < 300; i++) { d = (await f.get('/api/deliverables?project=kestrel')).data; if (d.error) break; await wait(100); }
    assert.match(d.error ?? '', /^deliverables: /, 'the deliverables child failed on the broken project file');
    const b = (await f.get('/api/lanes')).data.backlog;
    assert.equal(typeof b.error, 'string', `the backlog carries the error: ${JSON.stringify(b)}`);
    assert.match(b.error, /^kestrel: deliverables: \S/, 'it names the project and the reason');
    assert.doesNotMatch(b.error, /\n|other:/, 'one line; the project that read fine is not named');
    assert.match((await f.get('/api/lanes?project=other')).data.backlog.error ?? 'none', /^none$/, 'a project read fine carries no error');
  } finally { await f.done(); }
});

// A roadmap or plan child that failed once was not asked again until a record or git changed, and its empty tree read "next stage unknown" on
// every landed lane meanwhile. The same broken project file fails the three children; writing it back is no record and no git move
test('a refresher\'s child that failed keeps its last answer, says why, and is asked again by itself', async () => {
  const f = await fixture({ dash: { deliverablesTtlMs: 100, planTtlMs: 100 } }), good = fs.readFileSync(f.pa.file, 'utf8'), S = f.pa.state;
  const item = (title, o = {}) => record(S, { kind: 'item', ev: 'create', by: 'controller', data: { title, kind: 'item', ...o } }, { views: false }).id;
  const ask = async () => { const [road, plan, dlvs] = await Promise.all(['roadmap', 'plan', 'deliverables'].map(async x => (await f.get(`/api/${x}?project=kestrel`)).data)); return { road, plan: plan.parts[0], dlvs }; };
  const titles = t => (t.themes ?? []).flatMap(x => x.children ?? []).map(x => x.title), until = async (what, ok) => { for (let a, i = 0; i < 1500; i++) { a = await ask(); if (ok(a)) return a; await wait(100); } throw new Error(`${what}: never came`); };
  try {
    const parent = item('Theme', { kind: 'theme' }); item('First', { parent });
    record(S, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'owner/demo', branch: 'norn/kept', lane: 'kept', delivers: 'kept' } }, { views: false });
    await until('the three first answers', a => titles(a.road).includes('First') && !a.plan.pending && a.dlvs.rows.some(r => r.branch === 'norn/kept'));
    fs.writeFileSync(f.pa.file, JSON.stringify({ ...JSON.parse(good), vars: { home: 'x' } }));
    item('Second', { parent });
    const bad = await until('the three failures', a => a.road.failed && a.plan.failed && a.dlvs.error);
    assert.match(bad.road.failed, /^roadmap: \S/); assert.equal(bad.road.error, undefined);
    assert.deepEqual(titles(bad.road), ['First'], 'the last good tree stands');
    assert.ok(Array.isArray(bad.plan.upnext), 'the last good plan stands'); assert.equal(bad.plan.error, undefined);
    assert.ok(bad.dlvs.rows.some(r => r.branch === 'norn/kept'), 'the last rows stand beside the error');
    fs.writeFileSync(f.pa.file, good);
    const again = await until('the three retries', a => !a.road.failed && !a.plan.failed && !a.dlvs.error);
    assert.deepEqual(titles(again.road), ['First', 'Second']);
  } finally { await f.done(); }
});

test('backlog-error 1/3: backlogOfParts - an error is named per project, pending alone is pending with no error', () => {
  const e = backlogOfParts([{ name: 'kestrel', d: { rows: [], error: 'deliverables: Command failed\n  bad JSON', pending: false }, max: 5 }, { name: 'other', d: ok(2), max: 5 }]);
  assert.equal(e.error, 'kestrel: deliverables: Command failed bad JSON', 'one line, the project and the reason');
  assert.equal(e.n, 2, 'the projects read still count'); assert.equal(e.pending, false);
  const p = backlogOfParts([{ name: 'kestrel', d: { rows: [], pending: true }, max: 5 }, { name: 'other', d: ok(1), max: 5 }]);
  assert.equal(p.pending, true); assert.equal(p.error, null, 'pending is not an error');
  const g = backlogOfParts([{ name: 'kestrel', d: ok(7), max: 5 }, { name: 'other', d: ok(), max: 9 }]);
  assert.deepEqual([g.n, g.over, g.max, g.error, g.pending], [7, true, 5, null, false], 'no error: the count as before');
});

test('backlog-error 2: the Lanes page says the error in words, not a number; without one the line is unchanged', () => {
  const line = b => /<p class="small backlog">.*?<\/p>/s.exec(lanes({ lanes: [], backlog: b }, {}))?.[0] ?? '';
  const err = line({ n: 0, max: 5, over: false, text: 'done, not merged: 0', pending: false, error: 'kestrel: deliverables: bad <JSON>' });
  assert.match(err, /could not be read/); assert.match(err, /kestrel: deliverables: bad &lt;JSON&gt;/, 'the reason, escaped');
  assert.doesNotMatch(err, /done, not merged: 0/, 'no calm 0'); assert.doesNotMatch(err, /\n/, 'one line');
  const fine = line({ n: 3, max: 5, over: false, text: 'done, not merged: 3 (oldest 2h)', pending: false, error: null });
  assert.match(fine, /done, not merged: 3 \(oldest 2h\)/); assert.doesNotMatch(fine, /could not be read/);
  const wait_ = line({ n: 0, max: 5, over: false, text: 'done, not merged: 0', pending: true, error: null });
  assert.match(wait_, /counting \.\.\./, 'pending still reads counting'); assert.doesNotMatch(wait_, /could not be read/);
});
