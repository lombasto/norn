// RM-a-95 S2: engine/dash/usecount.mjs, the dashboard page's own use counter (pure, driven here with a fake clock and send). It counts
// by served URL and function name, posts what it holds at most once per 15 minutes (on a count that comes due) and at pagehide, never
// an empty post; pageFn names every page's render function by its module's served URL, as ui.mjs renderTab renders it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { useCounter, USE_POST_MS } from '../engine/dash/usecount.mjs';
import { pageFn, PAGES } from '../engine/dash/ui.mjs';
import { servedFile } from '../engine/lib/dashserved.mjs';

test('the page\'s counter posts at most once per 15 minutes and on pagehide', () => {
  let t = 1000; const sent = [], c = useCounter({ send: f => sent.push(f), now: () => t });
  assert.equal(USE_POST_MS, 15 * 60000);
  c.count('/pages/lanes.mjs', 'lanesPage'); c.count('/pages/lanes.mjs', 'lanesPage'); c.count('/pages/lanes-acts.mjs', 'lane-open');
  t += USE_POST_MS - 1; c.count('/pages/runs.mjs', 'runs');
  assert.deepEqual(sent, [], 'nothing before 15 minutes');
  t += 1; c.count('/pages/runs.mjs', 'runs');
  assert.deepEqual(sent, [{ '/pages/lanes.mjs': { lanesPage: 2 }, '/pages/lanes-acts.mjs': { 'lane-open': 1 }, '/pages/runs.mjs': { runs: 2 } }], 'one post when a count comes due');
  t += 60000; c.count('/pages/inbox.mjs', 'inbox'); t += 60000; c.count('/pages/inbox.mjs', 'inbox');
  assert.equal(sent.length, 1, 'the next post waits 15 minutes from the last');
  c.hide();
  assert.deepEqual(sent[1], { '/pages/inbox.mjs': { inbox: 2 } }, 'pagehide posts what is held');
  c.hide(); assert.equal(sent.length, 2, 'never an empty post');
  c.count('/pages/code.mjs', 'code'); assert.deepEqual(c.take(), { '/pages/code.mjs': { code: 1 } }); assert.equal(c.take(), null, 'take empties the counts');
});

test('pageFn names, for every page, the function renderTab renders it with and that function\'s served module', async () => {
  assert.ok(Object.keys(PAGES).length > 10);
  for (const [tab, page] of Object.entries(PAGES)) {
    const [u, name] = pageFn(tab), file = servedFile(u);
    assert.ok(file, `${tab}: ${u} is served`);
    assert.equal((await import(`../${file}`))[name], page.render, `${tab}: ${u} exports its renderer`);
  }
});
