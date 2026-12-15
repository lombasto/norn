// Page registration: loader, stream dependencies, routes and actions without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TABS, PAGES, loadTab, pageState, pageQuery, changeSubview, selectPage } from '../engine/dash/ui.mjs';
import { PAGE_KEYS, routeTab, pageActions } from '../engine/dash/shell.mjs';
import { acts as inbox } from '../engine/dash/pages/inbox-acts.mjs';

test('every tab and setup page keeps its primary request, project scope and stream inputs', async () => {
  const routes = { lanes: 'lanes', runs: 'agents', spend: 'usage', slop: 'guard', tests: 'tests', code: 'code', context: 'instructions',
    records: 'records', ledger: 'ledger', docs: 'docs', dwarves: 'dwarves', roadmap: 'roadmap', settings: 'settings', adopt: 'adopt' };
  const single = ['records', 'docs', 'context', 'slop', 'ledger', 'settings', 'tests', 'code'];
  assert.deepEqual([...TABS.map(([tab]) => tab), 'adopt'], Object.keys(routes));
  for (const [tab, api] of Object.entries(routes)) {
    assert.equal(routeTab(tab), tab); assert.ok(PAGE_KEYS[tab].length);
    const calls = [], get = async url => { calls.push(url); return { pending: true, themes: [{}], directives: [], decisions: [] }; };
    await loadTab(tab, 'a b', get);
    assert.ok(calls[0].startsWith(`/api/${api}?project=a%20b`), `${tab}: ${calls}`);
    calls.length = 0;
    const d = await loadTab(tab, 'all', get);
    assert.equal(!!d.one, single.includes(tab), tab);
    assert.equal(calls.length === 0, single.includes(tab), tab);
  }
});

test('page queries round-trip and do not apply another page’s filters', () => {
  const queries = { lanes: 'show=planned,old&type=review', runs: 'run=RUN-b-1&lane=two%20words&state=running',
    slop: 'sub=fix&finding=A-2', tests: 'case=unit%3A%3Aa%20b', code: 'file=src%2Fa%20b.mjs', docs: 'sub=files&doc=doc-1&line=42&find=A-2', dwarves: 'dwarf=dw-1' };
  for (const tab of Object.keys(PAGES)) {
    const q = new URLSearchParams(queries[tab]), state = pageState(tab, q), out = new URLSearchParams(pageQuery(state).slice(1));
    assert.deepEqual(Object.fromEntries(out), Object.fromEntries(q), tab);
    assert.deepEqual(pageState(tab, out), state, tab);
  }
  assert.equal(pageState('lanes', new URLSearchParams('lane=abc')).runsView.lane, '');
  assert.equal(pageState('runs', new URLSearchParams('kind=ready')).slopKind, null);
});

test('switching views drops incompatible selections, but a dossier keeps its dwarf until page navigation', () => {
  for (const [tab, key, view] of [['slop', 'finding', 'rules'], ['docs', 'doc', 'rules'], ['tests', 'case', 'runtime'], ['code', 'codeFile', 'map']]) {
    const s = { tab, [key]: 'selected', subLimit: 80, batch: 'one', fixall: {} };
    changeSubview(s, view);
    assert.deepEqual([s.sub, s[key], s.subLimit, s.batch, s.fixall], [view, null, null, null, null]);
    assert.equal(pageQuery(s), `&sub=${view}`);
  }
  const s = { tab: 'dwarves', dwarf: 'dw-1' };
  changeSubview(s, 'runs'); assert.equal(s.dwarf, 'dw-1');
  selectPage(s, 'records'); assert.equal(s.dwarf, null);
});

test('page and window handlers resolve once; a local action cannot silently replace one', () => {
  const counts = [], counter = { count: (...args) => counts.push(args) }, click = {};
  const table = pageActions(counter, { local: (b, c, event) => event });
  const keys = Object.values(PAGES).flatMap(page => Object.keys(page.acts ?? {})).concat(Object.keys(inbox), 'local');
  assert.deepEqual(Object.keys(table).sort(), keys.sort());
  for (const key of keys) assert.equal(typeof table[key], 'function', key);
  assert.throws(() => pageActions(counter, { 'home-names-save'() {} }), /duplicate dashboard action: home-names-save/);
  assert.equal(table.local(null, null, click), click);
  assert.deepEqual(counts, [['/', 'local']]);
});
