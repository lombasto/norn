// backlog-error S2 (RM-b-87 S2): the Lanes page's merge backlog is the deliverables child's count per project. When one project's
// read failed, GET /api/lanes's backlog read a calm 0 (backlogOf took the empty rows and dropped the error) while the merge queue
// could be full. The answer now names the project and the reason (backlog.error), the page says it in words instead of a number,
// and a read still in flight reads pending, no error.
// reads: engine/dash/routes/lanes.mjs, engine/dash/pages/lanes.mjs, engine/dash/cells.mjs, engine/lib/deliverables.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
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
