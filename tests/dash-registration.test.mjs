// Page registration: loader, stream dependencies, routes and actions without a browser.
// reads: engine/dash/index.html, engine/dash/pages/*.mjs, engine/dash/norn/*.mjs
// reads: engine/dash/ui.mjs, engine/dash/docs.mjs, engine/dash/prose.mjs, engine/dash/ledger.mjs, engine/dash/adopt.mjs, engine/dash/home.mjs
// reads: engine/dash/shell.mjs, engine/dash/cells.mjs, engine/dash/cards.mjs, engine/dash/widgets.mjs, engine/dash/insparts.mjs, engine/dash/subviews.mjs
// reads: engine/dash/guardparts.mjs, engine/dash/docparts.mjs, engine/dash/activity.mjs, engine/dash/testparts.mjs, engine/dash/srchistory.mjs, engine/dash/diffview.mjs
// reads: engine/dash/goto.mjs, engine/dash/confirm.mjs, engine/dash/chatview.mjs, engine/dash/cwindow.mjs, engine/dash/icons.mjs, engine/dash/usecount.mjs, engine/dash/pics.mjs, engine/dash/picview.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SERVED } from '../engine/lib/dashserved.mjs';
import { TABS, PAGES, loadTab, pageState, pageQuery, changeSubview, selectPage } from '../engine/dash/ui.mjs';
import { PAGE_KEYS, routeTab, pageActions, refetchFor, keysOf } from '../engine/dash/shell.mjs';
import { acts as inbox } from '../engine/dash/pages/inbox-acts.mjs';
import { masked } from '../engine/lib/slop/lang/index.mjs';
import lint from '../eslint.config.mjs';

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

test('each stream source refreshes its consumers even when it also refreshes the strip', () => {
  const parts = 'runs spend slop tests context code settings adopt';
  for (const [event, key, pages] of [
    ['rec', 'runs', 'lanes runs spend slop tests records dwarves roadmap settings adopt'],
    ['rec', 'records', 'lanes runs spend slop tests context records dwarves roadmap settings adopt'],
    ['rec', 'adopt', 'adopt'], ['rec', 'waivers', 'slop'],
    ['rec', 'deliverables', 'lanes runs dwarves roadmap'], ['rec', 'mail', 'lanes runs records'], ['rec', 'collide', 'lanes'],
    ['derived', 'ledger', parts + ' records ledger'], ['derived', 'docs', parts + ' docs'], ['derived', 'ins', parts + ' docs'],
    ['derived', 'dlv', parts + ' lanes'], ['derived', 'branches', parts + ' lanes'],
    ['derived', 'reading', parts], ['derived', 'live', parts], ['derived', 'account', parts],
    ['derived', 'roadmap', parts + ' lanes roadmap'], ['derived', 'plan', parts + ' lanes'], ['derived', 'lanes', parts + ' lanes'], ['derived', 'guard', parts], ['state', '', 'lanes settings'],
  ]) {
    const why = keysOf(event, { file: key + '.jsonl', parts: [key] });
    for (const tab of Object.keys(PAGES)) assert.equal(refetchFor(tab, why).page, pages.split(' ').includes(tab), `${event} ${key}: ${tab}`);
  }
});

test('Docs reads proposal runs on Rules, not when reading a file', () => {
  const why = keysOf('rec', { file: 'runs.jsonl' });
  assert.equal(refetchFor('docs', why, 'rules').page, true);
  assert.equal(refetchFor('docs', why, 'files').page, false);
});

test('switching away from Lanes clears the row targeted by the URL', () => {
  const s = { tab: 'lanes', sub: 'lanes', place: { tab: 'lanes', id: 'a' }, placeGo: true };
  changeSubview(s, 'lanes'); assert.equal(s.place.id, 'a');
  changeSubview(s, 'branches'); assert.equal(s.place, null); assert.ok(!s.placeGo);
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

test('each page owns its handlers; a second page cannot replace a page or window action', () => {
  const counter = { count() {} }, table = pageActions(counter);
  for (const [id, page] of Object.entries(PAGES)) {
    assert.ok(Object.keys(page.acts).length, id);
    for (const key of Object.keys(page.acts)) assert.equal(typeof table[key], 'function', key);
  }
  for (const key of Object.keys(inbox)) assert.equal(typeof table[key], 'function', key);
  for (const key of ['home-names-save', 'answer', 'sub']) assert.throws(() => pageActions(counter, { ...PAGES, extra: { acts: { [key]() {} } } }), /duplicate dashboard action/);
});

test('every emitted dashboard action has one counted handler, including change controls and generated buttons', () => {
  const dash = new URL('../engine/dash/', import.meta.url), pages = fs.readdirSync(new URL('pages/', dash)).map(f => `pages/${f}`);
  const files = ['index.html', ...SERVED.root, ...SERVED.norn.map(f => `norn/${f}`), ...pages];
  const emitted = new Set(['open-file', 'open-doc']);   // prose.mjs builds the action and its file or doc attribute together
  for (const f of files.filter(f => /\.(html|mjs)$/.test(f))) {
    const source = fs.readFileSync(new URL(f, dash), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const [, key] of source.matchAll(/(?:(?<!\[)data-act=(?:"|&quot;)|\.dataset\.act = '|retryBtn\('|[{,] act: ')([\w-]+)(?:"|&quot;|')/g)) emitted.add(key);
    if (f === 'pages/lanes.mjs') for (const [, key] of source.matchAll(/btn\('([\w-]+)'/g)) emitted.add(key);
  }
  const table = pageActions({ count() {} });
  assert.deepEqual(Object.keys(table).sort(), [...emitted].sort());
  const html = fs.readFileSync(new URL('index.html', dash), 'utf8');
  assert.doesNotMatch(html, /\.act\s*===|\.act\?\.startsWith/, 'no second dispatcher after the table');
});

// The page's script stands in index.html, where no lint reads it: a merge of 19 November kept a call of adoptForm() without the function, and the
// setup page, the first one of a new install, was never drawn. masked() blanks the comments and the strings (a template's ${ } stays); a name counts as
// there when anything in the script declares it, whatever its scope
test('every function the page script calls is declared in it, imported or the browser\'s own', () => {
  const html = fs.readFileSync(new URL('../engine/dash/index.html', import.meta.url), 'utf8'), code = masked(/<script type="module">([^]*)<\/script>/.exec(html)[1], ['code'], 'page.mjs');
  const there = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'async', 'await', ...Object.getOwnPropertyNames(globalThis), ...Object.keys(lint.find(c => c.files[0] === 'engine/dash/**').languageOptions.globals)]);
  // a function, an import list, a name set with =, a parameter list or a destructuring
  for (const re of [/\bfunction\s+([\w$]+)/g, /\bimport\s*\{([^}]*)\}/g, /(?<![\w$.])([\w$]+)\s*=(?![=>])/g, /[({]([^(){}]*)[)}]\s*=/g]) for (const m of code.matchAll(re)) for (const n of m[1].match(/[\w$]+/g) ?? []) there.add(n);
  const calls = new Set([...code.matchAll(/(?<![\w$]|(?<!\.\.)\.)([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]));
  assert.ok(calls.size > 200 && calls.has('paintMain') && calls.has('renderTab'), `${calls.size} names read`);
  assert.deepEqual([...calls].filter(n => !there.has(n)), []);
});

test('Set it on the setup card posts the found gate once, with the project and version on the card', async () => {
  const calls = [], counts = [], table = pageActions({ count: (...a) => counts.push(a) });
  const dataset = { act: 'setup-gate', project: 'p', cmd: 'npm test', version: 'v1' };
  assert.equal(typeof table[dataset.act], 'function');
  await table[dataset.act]({ dataset }, { S: { project: 'all' }, act: fn => fn(), post: (...a) => calls.push(a) });
  assert.deepEqual(calls, [['/api/adopt/gate', { project: 'p', cmd: 'npm test', version: 'v1' }]]);
  assert.deepEqual(counts, [['/pages/adopt-acts.mjs', 'setup-gate']]);
});

test('opening a picker does not submit it; the change runs and counts just once', () => {
  const calls = [], counts = [], table = pageActions({ count: (...a) => counts.push(a) });
  const b = { dataset: { project: 'k', run: 'RUN-1' }, tagName: 'SELECT', value: 'P1' };
  const c = { act: fn => fn(), post: (...a) => calls.push(a) };
  table.prio(b, c, { type: 'click' }); assert.deepEqual(calls, []); assert.deepEqual(counts, []);
  table.prio(b, c, { type: 'change' });
  assert.deepEqual(calls, [['/api/requeue', { project: 'k', run: 'RUN-1', priority: 'P1' }]]);
  assert.deepEqual(counts, [['/pages/lanes-acts.mjs', 'prio']]);
});

test('subview dispatch clears the open detail, records the new URL and counts only the shell action', t => {
  const pushed = [], counts = [], table = pageActions({ count: (...a) => counts.push(a) });
  const S = pageState('tests', new URLSearchParams('sub=suite&case=unit')), old = globalThis.history;
  t.after(() => { if (old === undefined) delete globalThis.history; else globalThis.history = old; });
  globalThis.history = { pushState: (a, b, url) => pushed.push(url) };
  let paints = 0;
  table.sub({ dataset: { sub: 'runtime' } }, { S, tabUrl: () => pageQuery(S), render: () => paints++ });
  assert.equal(S.case, null); assert.deepEqual(pushed, ['&sub=runtime']); assert.equal(paints, 1);
  assert.deepEqual(counts, [['/shell.mjs', 'sub']]);
});

test('the code drawer receives the chosen view and commit, not just the first two arguments', () => {
  const calls = [], table = pageActions({ count() {} }), c = { S: { src: { file: 'a', line: 3 } }, openSrc: (...a) => calls.push(a) };
  table['src-view']({ dataset: { view: 'blame' } }, c); table['src-commit']({ dataset: { hash: 'abcd' } }, c);
  assert.deepEqual(calls, [['a', 3, 'blame'], ['a', 3, 'history', 'abcd']]);
});
