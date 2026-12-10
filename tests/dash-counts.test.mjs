// UX review 4: one count per thing. The needs-you count in the status strip (/api/strip), the inbox panel, the page
// title, the controller window's bar count (X2e: the page bar has no badge) and the project picker come from ONE function (engine/dash/terms.mjs needsYou) and agree on the fixture state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { needsCount, pageTitle } from '../engine/dash/ui.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { renderBar } from '../engine/dash/shell.mjs';
import { barParts } from '../engine/dash/cwindow.mjs';
import { isNeed, needsYou } from '../engine/dash/terms.mjs';

test('terms.mjs: a resolved question and an enforce card already asked for are listed in the Inbox but do not need you; every other row does', () => {
  const items = [{ type: 'question' }, { type: 'resolved' }, { type: 'enforce', asked: { id: 'DIR-1' } }, { type: 'enforce' }, { type: 'fixresult' }, { type: 'login' }, { type: 'setup' }];
  assert.equal(needsYou(items), 5); assert.equal(needsYou(null), 0); assert.equal(isNeed(null), false);
});

test('the needs-you count: status strip = inbox panel = page title = controller window = project picker, per project and for all', async () => {
  const f = await fixture();
  try {
    for (const project of ['kestrel', 'all']) {
      const q = `project=${project}`;
      const ov = (await f.get(`/api/strip?${q}`)).data, ib = (await f.get(`/api/inbox?${q}`)).data;
      const n = needsYou(ib.items), qs = ib.items.filter(i => i.type === 'question').length;
      assert.ok(n > 0, `${project}: the fixture has an open question`);
      assert.equal(ov.needs_you, n, `${project}: the strip = Inbox rows that need you`);
      assert.equal(ib.needs_you, n, `${project}: /api/inbox says the same count`);
      const ctx = { project, now: Date.parse(ov.now) };
      // the inbox panel's Needs you draws one card per question: its questions all need you
      assert.equal((inboxPanel('needs', ib, ctx).match(/ id="q-/g) || []).length, qs, `${project}: the panel's questions`);
      // index.html: S.needs = needsCount(the strip) feeds the title and the window's bar (cwin.count); the page bar draws no badge (X2e)
      assert.doesNotMatch(renderBar('lanes', { project, needs: needsCount(ov) }), /class="count"/, `${project}: no bar badge`);
      assert.equal(barParts({ count: needsCount(ov) }).count, String(n), `${project}: the window bar count`);
      assert.match(pageTitle(needsCount(ov), project), new RegExp(`^\\(${n}\\) `), `${project}: page title`);
      if (project === 'all') continue;
      const home = (await f.get(`/api/home?${q}`)).data;
      assert.equal(home.needs_you, n, '/api/home = the same count');
      assert.equal(barParts({ count: needsCount(ov) }).count, String(n), 'the window bar count');
      const picker = (await f.get('/api/projects')).data.projects.find(p => p.name === project);
      assert.equal(picker.needs, n, 'the project picker');
    }
  } finally { await f.done(); }
});

test('a failing Inbox is an error in the project picker, never "nothing needs you"', async () => {
  const f = await fixture();
  try {
    fs.writeFileSync(path.join(f.pa.state, 'adopt.jsonl'), '{not json\n');
    const r = await f.get('/api/projects');
    assert.equal(r.status, 500, JSON.stringify(r.data));
    assert.match(r.data.error, /adopt\.jsonl/);
  } finally { await f.done(); }
});
