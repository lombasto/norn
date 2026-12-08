// collide-named S3 (RM-a-50, DEC-a-484 stage S3): the Lanes chip - each open case of <state>/collide.json (the tick's collidePass writes
// it) shows on the rows of both its lanes as one small chip: `collides with <the other lane>`, warn or bad by the verdict, the case in
// its title. The route joins the file onto the rows (GET /api/lanes on the dash fixture); the chip is pure (collideChips); a new or
// closed case (collide.jsonl, the stream's `collide` key) refetches the page.
// reads: engine/dash/routes/lanes.mjs, engine/dash/pages/lanes.mjs, engine/dash/shell.mjs, engine/lib/intents.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixture } from './helpers/dash-fixture.mjs';
import { collideChips } from '../engine/dash/pages/lanes.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { refetchFor } from '../engine/dash/shell.mjs';
import { record, laneId } from '../engine/lib/records.mjs';
import { collideFile } from '../engine/lib/intents.mjs';

const caseRow = (o = {}) => ({ col: 'COL-a-1', kind: 'territory', grade: 'same-files', verdict: 'warn', lane: 'seabed', run: 'RUN-a-2', state: 'running', other: 'render', other_run: 'RUN-a-1',
  other_state: 'running', other_dlv: null, why: 'both change src/a.js', files: ['src/a.js'], files_n: 1, after: null, land: null, pick: { remedy: 'wait', args: { lane: 'render' }, why: 'landing lane render\'s work removes the collision' }, ...o });
const put = (state, rows) => fs.writeFileSync(collideFile(state), JSON.stringify({ at: new Date().toISOString(), rows, handled: [{ col: 'COL-a-9', lane: 'gen' }], wide: [], demoted: [] }));
const lanesOf = async (A, q = '') => (await A.get(`/api/lanes?project=kestrel${q}`)).data.lanes.filter(l => l.project === 'kestrel');
const titleOf = html => (html.match(/title="([^"]*)"/) || [])[1]?.replace(/&#10;|\n/g, '\n').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&') ?? '';

test('a collide.json row puts one chip on the row of its lane and one on the row of its other lane, through GET /api/lanes', { timeout: 60000 }, async () => {
  const A = await fixture();
  try {
    put(A.pa.state, [caseRow()]);
    const ans = (await A.get('/api/lanes?project=kestrel')).data, rows = ans.lanes.filter(l => l.project === 'kestrel'), by = n => rows.find(l => l.name === n);
    assert.deepEqual(by('seabed').collide.map(c => [c.col, c.side, c.other, c.verdict, c.kind, c.grade]), [['COL-a-1', 'lane', 'render', 'warn', 'territory', 'same-files']]);
    assert.deepEqual(by('render').collide.map(c => [c.col, c.side, c.other]), [['COL-a-1', 'other', 'seabed']]);
    assert.deepEqual(by('render').collide[0].files, ['src/a.js']); assert.equal(by('render').collide[0].pick.remedy, 'wait');
    assert.equal(by('gen').collide, undefined, 'a handled row is no chip: gen has none');
    assert.equal((collideChips(by('seabed').collide).match(/collides with render/g) || []).length, 1);
    const html = renderTab('lanes', ans, {});
    assert.match(html, /id="lane-seabed"[^]*?<div class="lhead">[^]*?class="chip warn lane-collide"[^>]*>collides with render</, 'the chip sits in the row head');
    assert.match(html, /id="lane-render"[^]*?<div class="lhead">[^]*?>collides with seabed</);
  } finally { await A.done(); }
});

test('no collide.json, an empty rows, policy.collide.enabled false, or an archived lane: no chip', { timeout: 60000 }, async () => {
  const A = await fixture();
  try {
    put(A.pa.state, []); let rows = await lanesOf(A);
    assert.ok(rows.every(l => l.collide === undefined), 'an empty rows: no chip');
    fs.rmSync(collideFile(A.pa.state)); rows = await lanesOf(A);
    assert.ok(rows.every(l => l.collide === undefined), 'no collide.json: no chip');
    // policy.collide.enabled false: the file is not read
    put(A.pa.state, [caseRow()]);
    const pj = JSON.parse(fs.readFileSync(A.pa.file, 'utf8')), was = JSON.stringify(pj, null, 2) + '\n';
    fs.writeFileSync(A.pa.file, JSON.stringify({ ...pj, policy: { ...pj.policy, collide: { enabled: false } } }, null, 2) + '\n');
    rows = await lanesOf(A);
    assert.ok(rows.every(l => l.collide === undefined), 'policy.collide.enabled false: no chip');
    fs.writeFileSync(A.pa.file, was);
    // an archived lane's row carries none
    put(A.pa.state, [caseRow({ col: 'COL-a-3', lane: 'gen', other: 'seabed' })]);
    record(A.pa.state, { kind: 'lane', ev: 'archive', id: laneId('gen', A.pa.state), by: 'owner', data: { why: 'test' } });
    const arch = await lanesOf(A, '&archived=1');
    assert.ok(arch.some(l => l.name === 'gen'), 'gen is archived');
    assert.equal(arch.find(l => l.name === 'gen').collide, undefined, 'an archived lane: no chip');
  } finally { await A.done(); }
});

test('the chip of a warn is `chip warn`, of a hold or refuse `chip bad`; its words name the other lane', () => {
  assert.equal(collideChips([]), ''); assert.equal(collideChips(undefined), '');
  const c = v => ({ col: 'COL-a-1', side: 'lane', other: 'render', verdict: v, kind: 'territory', grade: 'same-files', why: 'w', files: [], files_n: 0, pick: null });
  assert.match(collideChips([c('warn')]), /<span class="chip warn lane-collide"[^>]*>collides with render<\/span>/);
  for (const v of ['hold', 'refuse']) assert.match(collideChips([c(v)]), /<span class="chip bad lane-collide"[^>]*>collides with render<\/span>/, v);
  assert.match(collideChips([{ ...c('warn'), other: '<x>' }]), /collides with &lt;x&gt;/, 'the lane name is escaped');
});

test('the chip\'s title: the case id, kind and grade, the why, at most 8 files then +N more, and SloppaChoppa\'s pick', () => {
  const files = Array.from({ length: 10 }, (_, i) => `src/f${i}.js`);
  const t = titleOf(collideChips([{ col: 'COL-a-7', side: 'other', other: 'seabed', verdict: 'hold', kind: 'exclusive', grade: 'conflict', why: 'both change the parser', files, files_n: 25,
    pick: { remedy: 'wait', args: {}, why: 'landing lane seabed\'s work removes the collision' } }]));
  assert.match(t, /COL-a-7/); assert.match(t, /exclusive \(conflict\)/); assert.match(t, /both change the parser/);
  for (const f of files.slice(0, 8)) assert.ok(t.includes(f), f);
  assert.ok(!t.includes('src/f8.js'), 'the 9th file is not listed');
  assert.match(t, /\+17 more/);
  assert.match(t, /SloppaChoppa: wait \(landing lane seabed's work removes the collision\)/);
  const none = titleOf(collideChips([{ col: 'COL-a-8', side: 'lane', other: 'x', verdict: 'warn', kind: 'order', grade: null, why: 'w', files: [], files_n: 0, pick: null }]));
  assert.doesNotMatch(none, /SloppaChoppa|more|null/, 'no pick, no files, no grade: none said');
});

test('three or more cases on one lane: two chips and one +N chip whose title names the rest', () => {
  const c = (col, other) => ({ col, side: 'lane', other, verdict: 'warn', kind: 'territory', grade: 'covers', why: 'w', files: [], files_n: 0, pick: null });
  const two = collideChips([c('COL-a-1', 'a'), c('COL-a-2', 'b')]);
  assert.equal((two.match(/collides with/g) || []).length, 2); assert.doesNotMatch(two, />\+\d/);
  const four = collideChips([c('COL-a-1', 'a'), c('COL-a-2', 'b'), c('COL-a-3', 'c'), c('COL-a-4', 'd')]);
  assert.equal((four.match(/>collides with/g) || []).length, 2, 'two chips');
  const more = four.match(/<span class="chip warn lane-collide-more" title="([^"]*)">\+2<\/span>/);
  assert.ok(more, four);
  assert.match(more[1], /COL-a-3[^]*lane c/); assert.match(more[1], /COL-a-4[^]*lane d/); assert.doesNotMatch(more[1], /COL-a-1|COL-a-2/);
  const bad = collideChips([c('COL-a-1', 'a'), c('COL-a-2', 'b'), { ...c('COL-a-3', 'c'), verdict: 'hold' }]);
  assert.match(bad, /<span class="chip bad lane-collide-more"/, 'the +N chip is bad when a case it holds is');
});

test('a new case event (collide.jsonl) makes the Lanes page refetch', () => {
  assert.equal(refetchFor('lanes', ['collide']).page, true);
});
