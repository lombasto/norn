// RM-a-95 S2: the dashboard page's own use (engine/dash/usecount.mjs) handed over as the source browser. countBrowser turns one post
// into one hand-over line (src browser, kind page, unit line), each name on the line of the code graph's definition of it (a stub of
// the graph's symbols here; an act handler on its property's line inside the acts object), a name the graph does not have left out and
// counted; under the counting rule (a layout whose temp folder is elsewhere, tests/helpers/codeuse-fixture.mjs). POST /api/code/use on a
// fixture dashboard: refused without the token, from another origin, or for a file the dashboard does not serve.
// reads: engine/dash/routes/codeuse.mjs, engine/lib/dashserved.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanTmp } from './helpers/tmp.mjs';
import { useLayout, countedEnv, spoolLines, REPO } from './helpers/codeuse-fixture.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { countBrowser } from '../engine/lib/codeuse.mjs';

after(cleanTmp);

// the acts object of lanes-acts.mjs as the graph gives it (a const over its lines), the line of its 'lane-open' property, a render function
const ACTS = 'engine/dash/pages/lanes-acts.mjs', text = fs.readFileSync(path.join(REPO, ACTS), 'utf8').split('\n');
const actsAt = text.findIndex(l => /^export const acts = \{/.test(l)) + 1, openAt = text.findIndex(l => /^\s*'lane-open':/.test(l)) + 1;
const GRAPH = { files: { 'engine/dash/pages/lanes.mjs': { defs: [{ name: 'lanesPage', kind: 'function', line: 40, end_line: 90 }, { name: 'LANE_SHOW', kind: 'const', line: 10, end_line: 10 }] },
  [ACTS]: { defs: [{ name: 'acts', kind: 'const', line: actsAt, end_line: actsAt + 200 }] } } };
const counted = (L, o = {}) => ({ env: countedEnv(L), rule: { tmp: L.tmp }, defsOf: async () => GRAPH, ...o });
const POST = { files: { '/pages/lanes.mjs': { lanesPage: 3 }, '/pages/lanes-acts.mjs': { 'lane-open': 2 } } };

test('a posted count becomes one hand-over line of src browser, kind page, unit line, the functions on their lines', async () => {
  assert.ok(actsAt > 0 && openAt > actsAt, 'lanes-acts.mjs has its acts object and a lane-open act');
  const L = useLayout(), r = await countBrowser(POST, counted(L, { now: () => Date.UTC(2026, 11, 8, 9, 20) }));
  assert.equal(r.counted, true, r.why);
  const lines = spoolLines(L.state);
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], { v: 1, src: 'browser', kind: 'page', cmd: 'page', entry: 'engine/dash/index.html', at: Date.UTC(2026, 11, 8, 9, 20), w: 1, unit: 'line',
    files: { 'engine/dash/pages/lanes.mjs': { f: [['lanesPage', 40, 3]] }, [ACTS]: { f: [['lane-open', openAt, 2]] } }, skipped: 0 });
});

test('a function the graph does not have is skipped and counted', async () => {
  const L = useLayout(), r = await countBrowser({ files: { '/pages/lanes.mjs': { lanesPage: 1, gonePage: 4, LANE_SHOW: 1 }, '/pages/runs.mjs': { runs: 2 } } }, counted(L));
  assert.equal(r.counted, true, r.why);
  const [line] = spoolLines(L.state);
  assert.deepEqual(line.files, { 'engine/dash/pages/lanes.mjs': { f: [['lanesPage', 40, 1]] } }, 'a name of no definition, a const that is no function, a file the graph does not have: left out');
  assert.equal(line.skipped, 3);
});

test('with policy.code.use off, or a fixture state, nothing is written', async () => {
  const off = useLayout({ policy: { code: { use: false } } });
  const a = await countBrowser(POST, counted(off));
  assert.deepEqual([a.counted, spoolLines(off.state)], [false, []]);
  assert.match(a.why, /policy\.code\.use is off/);
  const L = useLayout();
  for (const o of [{ rule: {} }, { env: { ...countedEnv(L), NODE_TEST_CONTEXT: 'child-v8' } }]) {
    const b = await countBrowser(POST, counted(L, o));
    assert.equal(b.counted, false, JSON.stringify(o));
  }
  assert.deepEqual(spoolLines(L.state), [], 'a layout under the temp folder, a test process: no line');
});

test('a post naming a file servedFile does not serve is refused', async () => {
  const L = useLayout();
  for (const files of [{ '/server.mjs': { createDashboard: 1 } }, { '/lib/codetime.mjs': { x: 1 } }, { '/pages/../server.mjs': { x: 1 } }, { '/pages/lanes.mjs': { 'a b': 1 } }, { '/pages/lanes.mjs': { lanesPage: -1 } }]) {
    await assert.rejects(countBrowser({ files }, counted(L)), e => e.status === 400, JSON.stringify(files));
  }
  await assert.rejects(countBrowser({}, counted(L)), e => e.status === 400, 'no files');
  assert.deepEqual(spoolLines(L.state), []);
});

test('a post with another origin or no token is refused', async () => {
  const L = useLayout(), f = await fixture({ dash: { env: countedEnv(L), codeUse: { rule: { tmp: L.tmp }, defsOf: async () => GRAPH } } });
  try {
    assert.equal((await f.post('/api/code/use', POST, { 'x-dash-token': '' })).status, 403, 'no token');
    assert.equal((await f.post('/api/code/use', POST, { origin: 'http://evil.example' })).status, 403, 'another origin');
    assert.equal((await f.post('/api/code/use', { files: { '/server.mjs': { x: 1 } } })).status, 400, 'a file the dashboard does not serve');
    assert.deepEqual(spoolLines(L.state), [], 'nothing written for a refused post');
    const ok = await f.post('/api/code/use', POST);
    assert.deepEqual([ok.status, ok.data.counted], [200, true], JSON.stringify(ok.data));
    assert.equal(spoolLines(L.state).length, 1, 'the page\'s own post: one line');
  } finally { await f.done(); }
});
