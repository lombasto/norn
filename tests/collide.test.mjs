// lane-collide S1a: the pure collision model (engine/lib/collide.mjs) on synthetic intents - the SPEC's incidents re-told with made-up
// lane and item names, and their near-misses. No git: the judge is pure (the named test reads temp briefs through briefFacts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { collisions, recommend, readScope, staleCaveats, dead, ahead, hitLines, UNREADABLE, ringsOf, holdTerm, holdsOf, absorbedOf } from '../engine/lib/collide.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { parseReady } from '../engine/lib/ready.mjs';
import { briefFacts } from '../engine/lib/intents.mjs';
import { queueOf } from '../engine/lib/runs.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const I = (lane, o = {}) => ({ lane, run: null, stage: 'S1', state: 'running', since: 0, role: 'work', items: [], part_of: null, scope: null, exclusive: [],
  touched: [], commits: 0, branch: `norn/${lane}`, tip: null, dlv: null, stacked_on: [], names: {}, tests: null, done: null, brief: `/briefs/${lane}.md`, ...o });
const kinds = hs => hs.map(h => `${h.kind}${h.grade ? '/' + h.grade : ''}:${h.verdict}:${h.pick?.remedy}`);

test('parseReady reads the Exclusive: line (optional; the Ready gate does not ask for it)', () => {
  const r = parseReady('# b\nScope: web/**\nExclusive: web/app.mjs, `web/pages/**`\nTests: t\nDone: d\n');
  assert.deepEqual(r.exclusive, ['web/app.mjs', 'web/pages/**']);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(parseReady('Scope: a/**\nTests: t\nDone: d\n').exclusive, []);
});

test('readScope: path tokens are the Scope; `none` first claims nothing; prose or no line is not readable', () => {
  assert.deepEqual(readScope(['web/**', 'tests/web.test.mjs']).scope, ['web/**', 'tests/web.test.mjs']);
  assert.deepEqual(readScope(parseReady('Scope: none (a review; no code)').scope).scope, []);
  const prose = readScope(parseReady('Scope: the files PLAN.md gives NAV (web/** at most), tests/**').scope);
  assert.equal(prose.scope, null);
  assert.match(prose.why, /prose/);
  assert.equal(readScope([]).scope, null);
  assert.match(UNREADABLE, /changed files only/);
});

test('first come: running and unlanded work is ahead of queued and new runs; two queued runs by queue time; two running: neither', () => {
  assert.equal(ahead(I('a'), I('b', { state: 'queued' })), true);
  assert.equal(ahead(I('a', { state: 'unlanded' }), I('b', { state: 'new' })), true);
  assert.equal(ahead(I('a', { state: 'queued', since: 1 }), I('b', { state: 'queued', since: 2 })), true);
  assert.equal(ahead(I('a'), I('b')), false);
  assert.equal(ahead(I('b'), I('a')), false);
});

test('first come (work-order W1): two families queued in the same ms keep their order across a re-queue - the tie goes to the older family, not the newer run id', () => {
  const a2 = I('a', { state: 'queued', since: 5, run: 'RUN-9', family: ['RUN-1', 'RUN-9'] }), b = I('b', { state: 'queued', since: 5, run: 'RUN-2', family: ['RUN-2'] });
  assert.equal(ahead(a2, b), true);
  assert.equal(ahead(b, a2), false);
  const ts = '2026-12-03T10:00:00.000Z', run = (id, lane, o = {}) => ({ id, kind: 'run', state: 'queued', created: ts, history: [{ ts }], data: { lane, stage: 'S1', ...o } });
  const runs = [{ ...run('RUN-1', 'a'), state: 'ended' }, run('RUN-2', 'b'), run('RUN-9', 'a', { replaces: 'RUN-1' })];
  assert.deepEqual(queueOf(runs).map(q => q.id), ['RUN-9', 'RUN-2']);
});

test('incident 1 (one item, many lanes): a second work lane on RM-7 while lane brook holds it -> item, warn; pick fold (no commits) / wait (commits) / part (apart)', () => {
  const brook = I('brook', { run: 'RUN-11', items: ['RM-7'], touched: ['game/brook/flow.py'], commits: 3 });
  const me = I('brook-shape', { state: 'new', items: ['RM-7'], scope: ['game/brook/**'] });
  assert.deepEqual(kinds(collisions(me, [brook])), ['item:warn:fold', 'territory/covers:warn:narrow'], 'its Scope also covers what brook changed');
  assert.deepEqual(kinds(collisions({ ...me, scope: null }, [brook])), ['item:warn:fold'], 'an unreadable Scope cannot be a part');
  assert.equal(collisions({ ...me, commits: 2 }, [brook])[0].pick.remedy, 'wait');
  const apart = collisions({ ...me, scope: ['game/banks/**'] }, [brook]);
  assert.deepEqual(kinds(apart), ['item:warn:part']);
  assert.deepEqual(apart[0].pick.args, { of: 'brook' });
  const lines = hitLines(collisions(me, [brook])[0], me);
  assert.match(lines[0], /^collide: item, warn - lane brook\. RM-7: lane brook holds it \(RUN-11 running\)/);
  assert.match(lines[1], /SloppaChoppa: fold +continue on lane brook: norn run --lane brook --stage S1 --brief \/briefs\/brook-shape\.md/);
});

test('item near-misses: a declared part, a MERGE stage, a review, a helper; the same lane never collides with itself', () => {
  const brook = I('brook', { items: ['RM-7'], touched: ['game/brook/flow.py'] });
  assert.deepEqual(collisions(I('x', { state: 'new', items: ['RM-7'], part_of: 'brook' }), [brook]), []);
  assert.deepEqual(collisions(I('x', { state: 'new', items: ['RM-7'], role: 'landing', stage: 'MERGE' }), [brook]), []);
  assert.deepEqual(collisions(I('x', { state: 'new', items: ['RM-7'], role: 'review' }), [brook]), []);
  assert.deepEqual(collisions(I('x', { state: 'new', items: ['RM-7'], role: 'helper', scope: ['game/brook/**'] }), [brook]), []);
  assert.deepEqual(collisions(I('brook', { state: 'new', items: ['RM-7'], scope: ['game/brook/**'] }), [brook]), []);
});

// collide-part S1 (COL-b-811): an item that names both lanes (links each lane or a run of it) runs them on purpose - no item case; a lane
// that holds the item only through its brief's title warns, and the why names that lane and the link that ends it
test('item: both intents carry it in linked -> no hit; one side does not -> item, warn, its why names that lane and norn road link; neither has linked -> as today', () => {
  const brook = I('brook', { run: 'RUN-11', items: ['RM-7'], linked: ['RM-7'], touched: ['game/brook/flow.py'] });
  const me = I('brook-shape', { state: 'new', items: ['RM-7'], scope: ['game/banks/**'] });
  assert.deepEqual(collisions({ ...me, linked: ['RM-7'] }, [brook]), []);
  const [h] = collisions({ ...me, linked: [] }, [brook]);
  assert.deepEqual(kinds([h]), ['item:warn:part']);
  assert.match(h.why, /^RM-7: lane brook holds it \(RUN-11 running\); RM-7 does not link lane brook-shape: norn road link RM-7 lane:brook-shape, or the part remedy$/);
  assert.doesNotMatch(h.why, /declared part/);
  assert.match(collisions(me, [{ ...brook, linked: [] }])[0].why, /does not link lane brook-shape or lane brook: norn road link RM-7 lane:brook-shape, norn road link RM-7 lane:brook, or the part remedy$/);
  const today = collisions(me, [{ ...brook, linked: undefined }]);
  assert.deepEqual(kinds(today), ['item:warn:part']);
  assert.equal(today[0].items[0], 'RM-7');
});

test('incident 2/3 (a restructure): Exclusive: of a running lane meets my Scope -> territory/exclusive, hold; pick wait; two running lanes only warn', () => {
  const nav = I('web-nav', { run: 'RUN-20', scope: ['web/**'], exclusive: ['web/app.mjs', 'web/pages/**'], touched: ['web/app.mjs'] });
  const me = I('web-cap', { state: 'new', scope: ['web/pages/board.mjs', 'web/css/board.css'] });
  const [h] = collisions(me, [nav]);
  assert.deepEqual(kinds([h]), ['territory/exclusive:hold:wait']);
  assert.match(h.why, /Exclusive: web\/app\.mjs web\/pages\/\*\* of lane web-nav meets this run's Scope web\/pages\/board\.mjs/);
  assert.equal(h.pick.args.after, 'run:RUN-20:merged');
  assert.deepEqual(kinds(collisions({ ...me, state: 'running' }, [nav])), ['territory/exclusive:warn:wait'], 'running beside it: neither holds the other');
  assert.deepEqual(kinds(collisions({ ...me, state: 'running', scope: ['web/pages/board.mjs'], exclusive: [] }, [{ ...nav, state: 'queued' }])),
    ['territory/exclusive:warn:wait'], 'a queued holder is behind a running run: no hold');
});

test('covers: my Scope covers files an unlanded branch changes -> warn; pick wait (landing it removes the collision)', () => {
  const cap = I('capacity', { state: 'unlanded', dlv: 'DLV-4', touched: ['web/app.mjs', 'web/widgets.mjs', 'tests/web.test.mjs'] });
  const [h] = collisions(I('web-nav', { state: 'new', scope: ['web/**', 'tests/**'] }), [cap]);
  assert.deepEqual(kinds([h]), ['territory/covers:warn:wait']);
  assert.deepEqual(h.files, ['web/app.mjs', 'web/widgets.mjs'], 'tests/** is commons');
  assert.equal(h.pick.args.after, 'dlv:DLV-4:merged');
});

// collide-scope S1 (COL-b-804): an unlanded side is ended work; no run is left that could write in its Scope, so it holds by its changed
// files only. A queued or running side's Scope holds as before; my Scope over the unlanded branch's changed files holds as before.
test('an unlanded side holds by its changed files only: its Scope covers nothing and shares no Scope (COL-b-804)', () => {
  const looks = I('cw-looks', { state: 'unlanded', dlv: 'DLV-8', scope: ['web/icons.mjs', 'web/shell.mjs', 'web/cwindow.mjs'], touched: ['web/cwindow.mjs'] });
  const me = I('rate', { state: 'new', scope: ['web/rate.mjs'], touched: ['web/shell.mjs'] });
  assert.deepEqual(collisions(me, [looks]), [], 'its Scope covers a file I change, its changed files do not: no hold');
  for (const state of ['queued', 'running']) assert.deepEqual(kinds(collisions(me, [{ ...looks, state }])).map(k => k.split(':')[0]), ['territory/covers'], `a ${state} side's Scope still covers`);
  assert.deepEqual(kinds(collisions({ ...me, scope: ['web/cwindow.mjs'], touched: [] }, [looks])), ['territory/covers:warn:wait'], 'my Scope covers a file the unlanded branch changes: the hold stays');
  const tracked = ['web/icons.mjs', 'web/shell.mjs', 'web/cwindow.mjs', 'web/rate.mjs'], wide = { ...me, scope: ['web/**'], touched: [] }, bare = { ...looks, touched: [] };
  assert.deepEqual(collisions(wide, [bare], { tracked }), [], 'two Scopes that share tracked files, one side unlanded: no scopes grade');
  assert.deepEqual(collisions({ ...bare, state: 'unlanded' }, [{ ...wide, state: 'queued' }], { tracked }), [], 'the unlanded side judged as me: its Scope shares nothing either');
  assert.deepEqual(kinds(collisions(wide, [{ ...bare, state: 'running' }], { tracked })).map(k => k.split(':')[0]), ['territory/scopes'], 'a running side: the scopes grade stays');
});

test('incident 4 (two lanes on one area): readable Scopes that share tracked files -> territory/scopes, warn; pick narrow, or wait when the task is the other\'s files', () => {
  const tracked = ['web/app.mjs', 'web/nav.mjs', 'web/pages/runs.mjs', 'web/css/runs.css', 'tests/web.test.mjs'];
  const nav = I('web-nav', { run: 'RUN-30', scope: ['web/**'] });
  const me = I('web-runs', { state: 'queued', scope: ['web/**'], tests: 'tests/web.test.mjs', done: 'the runs page lists runs' });
  const [h] = collisions(me, [nav], { tracked });
  assert.deepEqual(kinds([h]), ['territory/scopes:warn:narrow']);
  assert.equal(h.files.length, 4);
  assert.deepEqual(h.pick.args.drop, ['web/**']);
  const told = collisions(me, [{ ...nav, touched: ['web/nav.mjs'] }], { tracked });
  assert.deepEqual(kinds(told), ['territory/covers:warn:narrow']);
  assert.deepEqual(told[0].pick.args.drop, ['web/nav.mjs']);
  assert.equal(collisions({ ...me, done: 'web/nav.mjs shows the runs entry' }, [{ ...nav, touched: ['web/nav.mjs'] }], { tracked })[0].pick.remedy, 'wait');
  assert.match(hitLines(h, me)[1], /SloppaChoppa: narrow leave out of this Scope the files lane web-nav holds: web\/\*\* \(both run now\)/);
});

test('the pick reads the project commons too: one item in files apart but for a project common -> part, not fold (C14)', () => {
  const brook = I('brook', { items: ['RM-7'], touched: ['shared/util.py'] });
  const me = I('brook-shape', { state: 'new', items: ['RM-7'], scope: ['shared/**', 'game/shape/**'] });
  assert.deepEqual(kinds(collisions(me, [brook])), ['item:warn:fold', 'territory/covers:warn:narrow'], 'shared/** is no common by default');
  assert.deepEqual(kinds(collisions(me, [brook], { policy: { commons: ['shared/**'] } })), ['item:warn:part']);
});

test('territory near-misses: tests/** only, Scope: none, a prose Scope, a helper, wide Scopes that only touch', () => {
  const tracked = Array.from({ length: 40 }, (_, i) => `src/m${i}.mjs`).concat(['tests/a.test.mjs', 'docs/x.md']);
  const a = I('a', { scope: ['src/m1.mjs', 'tests/**', 'docs/**'], touched: ['src/m1.mjs', 'tests/a.test.mjs'] });
  assert.deepEqual(collisions(I('b', { state: 'new', scope: ['src/m2.mjs', 'tests/**'] }), [a], { tracked }), [], 'commons only');
  assert.deepEqual(collisions(I('b', { state: 'new', scope: [] }), [a], { tracked }), [], 'Scope: none writes nothing');
  assert.deepEqual(collisions(I('b', { state: 'new', scope: null }), [a], { tracked }), [], 'prose: changed files only, and b changed none');
  assert.deepEqual(collisions(I('b', { state: 'new', role: 'helper', scope: ['src/**'] }), [a], { tracked }), []);
  const wide = I('w', { scope: ['src/**'] }), half = I('h', { state: 'new', scope: Array.from({ length: 30 }, (_, i) => `src/m${i}.mjs`).concat(['lib/**']) });
  assert.equal(collisions(half, [wide], { tracked, policy: { narrow_files: 25 } }).length, 1, 'inside the other: counted');
  assert.deepEqual(collisions({ ...half, scope: [...half.scope, 'src/extra/**'] }, [{ ...wide, scope: Array.from({ length: 35 }, (_, i) => `src/m${i + 4}.mjs`) }], { tracked }), [],
    '26 shared files of 30 and 35, neither inside: past narrow_files, too wide to mean anything');
});

test('order/stacked: my branch contains commits of an unmerged lane -> hold with the derived condition; planned and named', () => {
  const base = I('base-lane', { state: 'unlanded', dlv: 'DLV-9', run: 'RUN-40', branch: 'norn/base-lane' });
  const me = I('top', { state: 'new', stacked_on: [{ lane: 'base-lane', n: 4 }] });
  const [h] = collisions(me, [base]);
  assert.deepEqual(kinds([h]), ['order/stacked:hold:wait']);
  assert.equal(h.after, 'dlv:DLV-9:merged');
  assert.match(h.why, /contains 4 commits of lane base-lane's unmerged branch norn\/base-lane/);
  assert.match(hitLines(h, me).join('\n'), /waits for dlv:DLV-9:merged/);
  const items = { 'RM-3': { stages: ['S1', 'S2'] } };
  const s1 = I('s1', { run: 'RUN-41', stage: 'S1', items: ['RM-3'], part_of: null }), s2 = I('s2', { state: 'new', stage: 'S2', items: ['RM-3'], part_of: 's1' });
  assert.deepEqual(kinds(collisions(s2, [s1], { items })), ['order/planned:hold:wait']);
  assert.deepEqual(collisions({ ...s2, stage: 'S1' }, [{ ...s1, stage: 'S2' }], { items }), [], 'the earlier stage waits for nothing');
  assert.deepEqual(kinds(collisions(I('n', { state: 'new', names: { runs: ['RUN-41'] } }), [s1])), ['order/named:warn:wait']);
});

test('stale: a caveat naming an ended run as running is found; a run that handed off to a live successor, a fresh heartbeat, an open deliverable are alive', () => {
  const ev = (id, state, o = {}) => ({ id, kind: 'run', state, data: { lane: 'brook', stage: 'S2', kind: 'worker' }, history: [{ ts: '2026-11-19T22:10:00Z' }], ...o });
  const runs = { 'RUN-5': ev('RUN-5', 'exited', { end: { outcome: 'stopped' } }) };
  const items = { 'RM-2': { id: 'RM-2', state: 'open', caveat: { text: 'RUN-5 running the bank pass; do not start another' } } };
  const [h] = staleCaveats(items, { runs });
  assert.equal(h.kind, 'stale');
  assert.match(h.why, /RM-2's caveat names RUN-5 as running; RUN-5 ended 2026-11-19 22:10Z \(stopped\)/);
  assert.equal(h.pick.remedy, 'correct');
  const handed = { 'RUN-5': ev('RUN-5', 'exited', { end: { outcome: 'handoff' } }), 'RUN-6': ev('RUN-6', 'running') };
  assert.deepEqual(staleCaveats(items, { runs: handed }), [], 'continues as RUN-6');
  assert.equal(dead('RUN-5', { runs, hbAge: () => 1000, staleMs: 120000 }), null, 'a fresh heartbeat');
  assert.equal(dead('RUN-5', { runs, openDlvRuns: new Set(['RUN-5']) }), null, 'its deliverable is open');
  assert.deepEqual(staleCaveats({ 'RM-2': { ...items['RM-2'], caveat: { text: 'RUN-5 found the bank bug' } } }, { runs }), [], 'no live word: not a claim that it runs');
});

test('recommend is the first SPEC 4A.2 row that fits: territory against a DONE branch waits; a running run is never narrowed', () => {
  const a = I('a', { state: 'unlanded', run: 'RUN-1', touched: ['x/a.mjs'] }), b = I('b', { state: 'running', scope: ['x/**'] });
  assert.equal(recommend({ kind: 'territory', grade: 'covers' }, b, a).remedy, 'wait');
  assert.equal(recommend({ kind: 'territory', grade: 'covers' }, b, { ...a, state: 'running' }).why, 'a running run is never stopped for a file overlap');
});

// DEC-a-683: a brief that only cites other work is not held as building on it. A flag value is not a named lane; the Ready line
// `Builds on:` (none, or a list) replaces the text search; without it the text is searched as before and the why says the way out.
test('named: a --lane flag value is not a lane; "Builds on: none" names nothing; a Builds on: list is the only names; no line = searched', () => {
  const dir = mkTmp('meta-collide-named-'), facts = (n, body) => { const f = path.join(dir, n + '.md'); fs.writeFileSync(f, `# ${n}\nScope: a/**\nTests: t\nDone: d\n${body}\n`); return briefFacts(f); };
  const other = I('other', { state: 'unlanded', dlv: 'DLV-9', run: 'RUN-40' }), third = I('third', { state: 'unlanded', run: 'RUN-50' });
  const cited = facts('cited', 'It failed after `norn run --lane other --worktree C:/wt/other`.');
  assert.deepEqual(cited.names.lanes, [], 'the flag value is not a named lane');
  assert.deepEqual(parseReady('Scope: a\nTests: t\nDone: d\n').builds_on, null);
  assert.deepEqual(parseReady('Builds on: None\n').builds_on, []);
  assert.deepEqual(parseReady('- Builds on: `DLV-9`, lane-x.\n').builds_on, ['DLV-9', 'lane-x']);
  assert.deepEqual(parseReady('Builds on: none\n').missing, ['Scope:', 'Tests:', 'Done:'], 'never missing itself');
  const none = facts('none', 'Builds on: none\nThe open PR of lane other changes this file, do not touch it (DLV-9, RUN-40).');
  assert.deepEqual(collisions(I('me', { state: 'new', names: none.names }), [other]).filter(h => h.grade === 'named'), []);
  const list = facts('list', 'Builds on: DLV-9\nLane third is evidence only: see lane third and RUN-50.');
  assert.deepEqual(list.names.lanes, []);
  const [h] = collisions(I('me', { state: 'new', names: list.names }), [other]);
  assert.deepEqual(kinds([h]), ['order/named:warn:wait']);
  assert.match(h.why, /the brief builds on DLV-9 \(its Builds on: line\)/);
  assert.deepEqual(collisions(I('me', { state: 'new', names: list.names }), [third]).filter(x => x.grade === 'named'), [], 'the third lane is only cited');
  const plain = facts('plain', 'This continues lane other, as its notes say.');
  assert.deepEqual(plain.names.lanes, ['other']);
  const [g] = collisions(I('me', { state: 'new', names: plain.names }), [other]);
  assert.deepEqual(kinds([g]), ['order/named:warn:wait']);
  assert.match(g.why, /the brief names lane other .*; if the brief only cites it, add the line "Builds on: none"$/);
});

// work-order W2: no rings. Two lanes with DONE work not merged and a queued run each held each other land-first (COL-b-353 / 354: two
// resolve runs, 17 and 19 min). One landing order - by when the DONE work was done - makes every wait point the same way.
const T2 = Date.UTC(2026, 11, 5, 12), SHARED = ['engine/lib/migrate.mjs'];
const done = (lane, at, dlv, o = {}) => I(lane, { state: 'unlanded', since: T2 - at * 6e4, dlv, touched: SHARED, ...o });
const queued = (lane, run, o = {}) => I(lane, { state: 'queued', run, family: [run], since: T2 - 6e4, touched: SHARED, ...o });
const waitsOf = (me, all, ctx = {}) => collisions(me, all, { now: T2, ...ctx }).filter(h => h.verdict === 'hold').map(h => h.other);

test('W2: two lanes with DONE work and a queued run each - exactly one waits: the lane whose work was done later', () => {
  const all = [done('alpha', 90, 'DLV-2'), done('beta', 30, 'DLV-1'), queued('alpha', 'RUN-1'), queued('beta', 'RUN-2')];
  assert.deepEqual(waitsOf(all[2], all), [], 'alpha\'s work was done first: its run waits for nothing');
  assert.deepEqual(waitsOf(all[3], all), ['alpha'], 'beta waits land-first for alpha\'s DLV-2');
  const tie = [done('alpha', 30, 'DLV-9'), done('beta', 30, 'DLV-1'), queued('alpha', 'RUN-1'), queued('beta', 'RUN-2')];
  assert.deepEqual([waitsOf(tie[2], tie), waitsOf(tie[3], tie)], [['beta'], []], 'done in the same ms: the older deliverable lands first');
  assert.deepEqual(waitsOf(queued('gamma', 'RUN-3'), all), ['alpha', 'beta'], 'a lane with no DONE work still waits for both (today\'s land-first)');
});

test('W2: two resolve runs whose tips merge clean - neither waits; whose tips conflict - only the younger DONE waits', () => {
  const all = [done('alpha', 90, 'DLV-2', { tip: 'a1' }), done('beta', 30, 'DLV-1', { tip: 'b1' }),
    queued('alpha', 'RUN-1', { stage: 'resolve', role: 'landing', tip: 'a1' }), queued('beta', 'RUN-2', { stage: 'resolve', role: 'landing', tip: 'b1' })];
  for (const conflicts of [{}, { 'a1 b1': { conflict: false, files: [] } }]) assert.deepEqual([waitsOf(all[2], all, { conflicts }), waitsOf(all[3], all, { conflicts })], [[], []], 'a shared file is no reason for a landing run to wait');
  const conflicts = { 'a1 b1': { conflict: true, files: SHARED } };
  assert.deepEqual([waitsOf(all[2], all, { conflicts }), waitsOf(all[3], all, { conflicts })], [[], ['alpha']]);
  const [h] = collisions(all[3], all, { now: T2, conflicts }).filter(x => x.verdict === 'hold');
  assert.equal(h.grade, 'conflict');
  assert.equal(h.land.dlv, 'DLV-2');
});

test('W2: a ring release frees that run (or its re-queue) from its holds on that lane only; the hit stays a warn', () => {
  const all = [done('alpha', 90, 'DLV-2'), done('gamma', 60, 'DLV-3'), queued('beta', 'RUN-7', { family: ['RUN-5', 'RUN-7'] })];
  assert.deepEqual(waitsOf(all[2], all), ['alpha', 'gamma']);
  const hits = collisions(all[2], all, { now: T2, rings: { 'RUN-5': { alpha: 'COL-4' } } });
  assert.deepEqual(hits.map(h => [h.other, h.verdict, h.ring ?? null, !!h.land]), [['alpha', 'warn', 'COL-4', false], ['gamma', 'hold', null, true]]);
});

test('W2 ringsOf: a ring through a derived hold releases the first run in fill order; one a person put back is skipped; hand after: only is a ruling', () => {
  const e = (run, lane, holder, hand = false) => ({ run, lane, holder, hand });
  const ruled = [e('RUN-1', 'alpha', 'beta'), e('RUN-2', 'beta', 'alpha'), e('RUN-3', 'gamma', 'alpha')];
  assert.deepEqual(ringsOf(ruled, ['RUN-2', 'RUN-1', 'RUN-3']), { release: [{ run: 'RUN-2', holders: ['alpha'], cycle: ['alpha', 'beta'] }], ruling: [] }, 'gamma waits, it is no part of the ring');
  assert.deepEqual(ringsOf(ruled, ['RUN-2', 'RUN-1'], new Set(['RUN-2>alpha'])).release.map(x => x.run), ['RUN-1'], 'undone: that wait stays, the next run goes');
  assert.deepEqual(ringsOf(ruled, ['RUN-2', 'RUN-1'], new Set(['RUN-2>alpha', 'RUN-1>beta'])).release, [], 'both put back: nothing released');
  const three = [e('RUN-1', 'a', 'b'), e('RUN-2', 'b', 'c', true), e('RUN-3', 'c', 'a')];
  assert.deepEqual(ringsOf(three, ['RUN-3', 'RUN-2', 'RUN-1']).release, [{ run: 'RUN-3', holders: ['a'], cycle: ['a', 'b', 'c'] }], 'a hand condition in the ring is never the one released');
  assert.deepEqual(ringsOf([e('RUN-1', 'a', 'b', true), e('RUN-2', 'b', 'a', true)], ['RUN-1', 'RUN-2']), { release: [], ruling: [{ run: 'RUN-1', cycle: ['a', 'b'] }, { run: 'RUN-2', cycle: ['a', 'b'] }] });
  assert.deepEqual(ringsOf([e('RUN-1', 'a', 'b'), e('RUN-2', 'b', 'c')], ['RUN-1', 'RUN-2']), { release: [], ruling: [] }, 'a chain is no ring');
});

// work-order W6: main fix first. The intents of 5 Dec 02:35Z (home b's records): the check-in queued RUN-b-1751 on lane ci-fix for the red
// CI run 47466891083, with the Scope of its brief; usage-onereading had DONE work not merged (DLV-b-172) changing engine/dash/server.mjs, and
// COL-b-346 held the fix land-first on it for 30 min. lane-state's S5 (queued later that hour) changes a file in the fix's Scope.
const T6 = Date.parse('2026-12-05T02:39:10Z');
const FIX_SCOPE = ['engine/dash/**', 'tests/run-progress-dash.test.mjs', 'tests/dash-budgets.test.mjs', 'tests/helpers/**', 'state/norn/notes/ci-fix/**'];
const fix6 = (red = true) => I('ci-fix', { state: 'queued', run: 'RUN-b-1751', family: ['RUN-b-1751'], stage: 'CI-47466891083', since: Date.parse('2026-12-05T02:35:07Z'), place: 1, scope: FIX_SCOPE, ...(red ? { fixes_main: true } : {}) });
const dlv172 = I('usage-onereading', { state: 'unlanded', dlv: 'DLV-b-172', since: Date.parse('2026-12-05T02:38:18Z'), touched: ['engine/dash/server.mjs', 'engine/lib/waitwords.mjs'] });
const s5 = I('lane-state', { state: 'queued', run: 'RUN-b-1759', family: ['RUN-b-1759'], stage: 'S5', since: Date.parse('2026-12-05T03:18:31Z'), place: 2, touched: ['engine/dash/pages/lanes.mjs'] });
const holdsOn = (me, all) => collisions(me, all, { now: T6 }).filter(h => h.verdict === 'hold');

test('W6: the 02:35Z queue - main red: the fix is not held land-first (COL-b-346 was); main green: the same intents hold it as before', () => {
  assert.deepEqual(holdsOn(fix6(), [fix6(), dlv172, s5]), [], 'main red: nothing holds the fix');
  const was = holdsOn(fix6(false), [fix6(false), dlv172, s5]);
  assert.deepEqual(was.map(h => [h.other, h.grade, h.land?.dlv]), [['usage-onereading', 'covers', 'DLV-b-172']], 'main green: an ordinary run, held land-first');
  assert.equal(ahead(fix6(), dlv172), true, 'main red: the fix is ahead of unlanded work');
  assert.equal(ahead(fix6(false), dlv172), false);
});

test('W6: a queued run that shares the fix\'s files waits for it, whatever policy.collide.kinds says; main green: a warn as today', () => {
  const [h, ...more] = holdsOn(s5, [fix6(), s5]);
  assert.equal(more.length, 0);
  assert.deepEqual([h.other, h.kind, h.grade, h.main], ['ci-fix', 'territory', 'covers', 'RUN-b-1751']);
  assert.match(holdTerm(h), /^collide: territory \(covers\) main first: waits for the main fix RUN-b-1751 of lane ci-fix$/);
  assert.equal(holdsOf([h]).length, 1, 'a main hold is held without an automatic reaction switched on');
  assert.deepEqual(holdsOn(s5, [fix6(false), s5]), [], 'main green: two queued runs on shared files only warn');
  assert.deepEqual(holdsOn(I('lane-state', { state: 'running', touched: ['engine/dash/pages/lanes.mjs'] }), [fix6()]), [], 'a running run is never held');
  const ex = I('moves', { state: 'running', exclusive: ['engine/dash/**'] });
  assert.deepEqual(holdsOn(fix6(), [fix6(), ex]), [], 'an Exclusive: of running work does not hold the fix either');
});

// ---------- work-order W7 (PLAN 5.4 item 1): the case records which side absorbed the other ----------
test('W7: a closed case records which side absorbed the other - the side that landed last and how; a fold: the kept lane; one side not merged: none', () => {
  const a = { lane: 'a', merged_at: 1 }, b = { lane: 'b', merged_at: 2 };
  assert.deepEqual(absorbedOf({ a, b, merge: 'clean', ports: { b: 1 } }), { by: 'b', of: 'a', how: 'port' }, 'the later worker merged main itself (what norn done asks)');
  assert.deepEqual(absorbedOf({ a, b, merge: 'conflict', resolve_runs: 1, ports: { b: 1 } }), { by: 'b', of: 'a', how: 'resolve' });
  assert.deepEqual(absorbedOf({ a, b, merge: 'conflict' }), { by: 'b', of: 'a', how: 'landing' }, 'the landing run met the conflict, no resolve run');
  assert.deepEqual(absorbedOf({ a, b, merge: 'clean' }), { by: 'b', of: 'a', how: 'clean' });
  assert.deepEqual(absorbedOf({ a: { lane: 'a', merged_at: 5 }, b, merge: 'clean', ports: { a: 2, b: 0 } }), { by: 'a', of: 'b', how: 'port' }, 'a landed last: its own ports count, not b\'s');
  assert.deepEqual(absorbedOf({ a, b: { lane: 'b', merged_at: null }, merge: 'clean', folded: 'b' }), { by: 'a', of: 'b', how: 'fold' });
  assert.equal(absorbedOf({ a, b: { lane: 'b', merged_at: null }, merge: 'none' }), null, 'one side never landed: nothing absorbed');
});
