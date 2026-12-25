// scope-prose S1 (RM-a-109): the work claim intents.mjs workOf builds from a brief's Scope line. A line of prose with no path token
// ("(notes and evidence only)") claims its touched files only and says why, never the whole repo: on 4 Dec such a brief held every run of
// the other home (MAIL-a-649, MAIL-a-620). No Scope: line is still the whole repo (SPEC 5, the safe reading); `Scope: none` claims no path.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workOf, gatherIntents, briefIntent, briefFacts } from '../engine/lib/intents.mjs';
import { record, loadShared } from '../engine/lib/records.mjs';
import { relayPass } from '../engine/lib/sync.mjs';
import { overlapOf, wholeRepo, scopeOf, whyOf, collisions } from '../engine/lib/collide.mjs';
import { claimHold, workKey } from '../engine/lib/claims.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const t = mkTmp('meta-intents-');
let k = 0;
/** the work claim of home `home` whose brief has the Scope line `scope` (null: no Scope: line) */
const claim = (home, scope, extra = {}) => {
  const brief = path.join(t, `brief-${k++}.md`);
  fs.writeFileSync(brief, `# task\n${scope === null ? '' : `Scope: ${scope}\n`}Tests: none\nDone: d\n`);
  return { ...workOf({ lane: `l${k}`, brief, state: t, worktree: null }, home, 'demo'), ...extra };
};
const PROSE = '(notes and evidence only)';

test('a Scope line of prose with no path claims only its touched files, never **', () => {
  const a = claim('a', PROSE, { touched: ['docs/n.md'] });
  assert.deepEqual(a.scope, []); assert.equal(a.none, true); assert.equal(wholeRepo(a), false);
  assert.equal(a.scope_why, 'Scope line names no path: touched files only');
  assert.deepEqual(scopeOf(a), ['docs/n.md']);
  assert.equal(overlapOf(claim('b', 'engine/lib/**'), a), null);
  const b = claim('b', 'docs/**'), h = overlapOf(b, a);
  assert.deepEqual(h, { kind: 'scope', what: ['docs/n.md'] });
  // the hold a reader sees names the reason, through the claims pre-check
  const held = claimHold({ [workKey('demo', 'a', a.lane)]: { ...a, kind: 'work' } }, b);
  assert.match(held.why, /scope overlaps a\/l\d+: docs\/n\.md \(Scope line names no path: touched files only\)/);
  assert.match(whyOf({ ...h, home: 'a', lane: 'x', scopeWhy: a.scope_why }), /Scope line names no path/);
});

test('no Scope line still claims the whole repo', () => {
  const a = claim('a', null);
  assert.deepEqual(a.scope, []); assert.ok(!a.none); assert.equal(a.scope_why, undefined); assert.equal(wholeRepo(a), true);
  assert.deepEqual(scopeOf(a), ['**']);
  assert.equal(overlapOf(a, claim('b', 'src/x.mjs'))?.kind, 'scope');
});

test('Scope: none claims no path', () => {
  const a = claim('a', 'none');
  assert.deepEqual(a.scope, []); assert.equal(a.none, true); assert.equal(a.scope_why, undefined); assert.equal(wholeRepo(a), false);
  assert.deepEqual(scopeOf(a), []);
  assert.equal(overlapOf(a, claim('b', 'src/x.mjs')), null);
});

test('a chop holds what it has changed, not the whole tree it may cut in: beside it any other run can start', () => {
  const a = claim('a', '**\nChop: the old meter', { touched: ['lib/meter.mjs'] }), why = 'a chop\'s Scope is where it may cut, not what it holds';
  assert.deepEqual([a.scope, a.none, a.scope_why, scopeOf(a)], [[], true, why, ['lib/meter.mjs']]);
  assert.equal(overlapOf(claim('b', 'src/x.mjs'), a), null);
  assert.deepEqual(overlapOf(claim('b', 'lib/**'), a), { kind: 'scope', what: ['lib/meter.mjs'] });
  const f = path.join(t, 'chop.md'); fs.writeFileSync(f, '# chop\nScope: **\nChop: the old meter\nTests: t\nDone: d\n');
  assert.deepEqual([briefFacts(f).scope, briefFacts(f).why], [null, why], 'the judge of one home reads it the same way: changed files only');
});

// collide-scope S1 (COL-b-804): a lane keeps one deliverable across its stages; a later stage's `done` names its own run. The unlanded
// intent is that run's (its stage, its Scope) with the newest tip - not the first stage's that created the record.
test('a deliverable created by stage A, merged, then done again by stage B: the unlanded intent carries B\'s run, stage and Scope, and the newest tip', () => {
  const state = path.join(t, 'state-dlv'); fs.mkdirSync(state, { recursive: true });
  const brief = (n, scope) => { const f = path.join(t, `lane-${n}.md`); fs.writeFileSync(f, `# looks ${n}\nScope: ${scope}\nTests: none\nDone: d\n`); return f; };
  const run = (stage, b) => { const id = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'looks', stage, brief: b } }).id;
    record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0 } }); return id; };
  const a = run('B1', brief('B1', 'web/icons.mjs web/shell.mjs')), b = run('B2', brief('B2', 'web/cwindow.mjs'));
  const d = record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'r', branch: 'norn/looks', tip: 'aaa', lane: 'looks', run: a, delivers: 'B1', source: 'run' } }).id;
  record(state, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', tip: 'aaa' } });
  record(state, { kind: 'deliverable', ev: 'done', id: d, by: 'launcher', data: { run: b, tip: 'bbb', delivers: 'B2' } });
  const [x] = gatherIntents({ state, repo: null }).intents.filter(y => y.lane === 'looks');
  assert.deepEqual([x.state, x.dlv, x.run, x.stage, x.scope, x.tip], ['unlanded', d, b, 'B2', ['web/cwindow.mjs'], 'bbb']);
});

// collide-part S1 (COL-b-811): `linked` - the open items that name the lane (a lane: link, this home's lane:<home>/<lane>, or a run: link
// to any run of the lane); a lane that only names the id in its brief's title holds it in `items`, not in `linked`
test('gatherIntents: a lane the item links, a lane with a linked run, a lane linked as <home>/<lane> carry it in linked; a title-only lane has it in items only; briefIntent with item: in linked', () => {
  const state = path.join(t, 'state-linked'); fs.mkdirSync(state, { recursive: true });
  const brief = (n, title) => { const f = path.join(t, `linked-${n}.md`); fs.writeFileSync(f, `# ${title}\nScope: x/${n}.mjs\nTests: none\nDone: d\n`); return f; };
  const run = (lane, ev = 'start') => record(state, { kind: 'run', ev, by: 'launcher', data: { kind: 'worker', executor: 'fake', lane, stage: 'S1', brief: brief(lane, `task ${lane}`) } }).id;
  const old = run('b'); record(state, { kind: 'run', ev: 'end', id: old, by: 'launcher', data: { outcome: 'done', exit: 0 } });
  const th = record(state, { kind: 'item', ev: 'create', by: 'owner', data: { kind: 'theme', title: 'T' } }).id;
  const rm = record(state, { kind: 'item', ev: 'create', by: 'owner', data: { kind: 'item', title: 'one item', parent: th, links: ['lane:a', `run:${old}`, 'lane:h/d', 'lane:z/e'] } }).id;
  run('a'); run('b', 'queue'); run('d'); run('e');
  const c = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'c', stage: 'S1', brief: brief('c', `task c (${rm})`) } }).id;
  const g = gatherIntents({ state, repo: null, home: 'h' }), of = lane => g.intents.find(x => x.lane === lane);
  for (const l of ['a', 'b', 'd']) assert.deepEqual(of(l).linked, [rm], l);
  assert.deepEqual(of('e').linked, [], 'another home\'s lane name is not this lane');
  assert.deepEqual([of('c').run, of('c').items, of('c').linked], [c, [rm], []]);
  const me = briefIntent({ lane: 'f', brief: brief('f', 'task f'), item: rm, home: 'h' }, g);
  assert.deepEqual([me.items, me.linked], [[rm], [rm]]);
  assert.deepEqual(briefIntent({ lane: 'b', brief: brief('b2', 'task b'), home: 'h' }, g).linked, [rm], 'a new run of a lane whose run the item links');
  record(state, { kind: 'item', ev: 'drop', id: rm, by: 'owner', data: { why: 'not wanted', ref: 'DEC-1' } });
  assert.deepEqual(gatherIntents({ state, repo: null, home: 'h' }).intents.find(x => x.lane === 'a').linked, [], 'a dropped item names no lane');
});

// collide-part S2 (RM-a-50): in a synced dir the judge reads the shared fold of the item log, so an item of the other home (created in its
// log, of which this home's file holds only its own link events) names the lanes of this home its links name. Home b is this home (bare
// home a); "the fetch" copies a home's shared logs verbatim under the other's homes/<h>/, and relayPass at a commits b's link there with
// from_home (foldhomes.test's way). A link b wrote that a has not relayed yet is pending in b's fold and counts too; another home's does not.
const SHARED = ['records.jsonl', 'roadmap.jsonl', 'relay.jsonl'];
const copyHome = (from, h, to) => { for (const f of SHARED) if (fs.existsSync(path.join(from, f))) { fs.mkdirSync(path.join(to, 'homes', h), { recursive: true }); fs.copyFileSync(path.join(from, f), path.join(to, 'homes', h, f)); } };
/** homes a and b of one project; bare: home a's item is created before its cut (an unprefixed id RM-n). -> { A, B, I (the item of a), RA, RB, run, brief, relay, gather } */
function twoHomes(name, { bare = false, links = [] } = {}) {
  const root = path.join(t, `homes-${name}`), A = path.join(root, 'a'), B = path.join(root, 'b'), t0 = Date.parse('2026-12-09T08:00:00Z');
  let n = 0; const now = () => new Date(t0 + 1000 * n++), RA = e => record(A, e, { now, views: false }), RB = e => record(B, e, { now, views: false });
  for (const d of [A, B]) fs.mkdirSync(d, { recursive: true });
  const cut = h => fs.writeFileSync(path.join(h === 'a' ? A : B, 'home.json'), JSON.stringify({ id: h, bare_home: 'a', cut_at: '2026-12-01T00:00:00Z' }) + '\n');
  if (!bare) cut('a');
  const th = RA({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'theme', title: 'T' } }).id;
  const I = RA({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'item', title: 'home a item', parent: th, links } }).id;
  if (bare) cut('a');
  cut('b'); copyHome(A, 'a', B);
  const brief = (lane, title) => { const f = path.join(root, `brief-${lane}.md`); fs.writeFileSync(f, `# ${title}\nScope: x/${lane}.mjs\nTests: none\nDone: d\n`); return f; };
  const run = (lane, title = `task ${lane}`) => RB({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane, stage: 'S1', brief: brief(lane, title) } }).id;
  const relay = () => { copyHome(B, 'b', A); relayPass(A, { now, views: false }); copyHome(A, 'a', B); };
  const gather = () => { const g = gatherIntents({ state: B, repo: null, home: 'b' }); return { g, of: lane => g.intents.find(x => x.lane === lane) }; };
  return { A, B, I, RA, RB, run, brief, relay, gather };
}
const itemHits = (me, o) => collisions(me, [o]).filter(h => h.kind === 'item');

test('an item of the other home: a lane of this home it links (lane:b/x, relayed) holds it and carries it in linked; a lane whose run this home linked a minute ago (pending) does too; no item hit between them', () => {
  const { B, I, RB, run, relay, gather } = twoHomes('linked');
  run('x'); const y = run('y');
  RB({ kind: 'item', ev: 'link', id: I, by: 'controller', data: { links: ['lane:b/x'] } }); relay();
  RB({ kind: 'item', ev: 'link', id: I, by: 'controller', data: { links: [`run:${y}`] } });
  assert.deepEqual(loadShared(B, 'item').pending[I].map(e => [e.home, e.ev]), [['b', 'link']], 'the run link is pending: home a has not relayed it');
  const { of } = gather();
  for (const l of ['x', 'y']) assert.deepEqual([of(l).items, of(l).linked], [[I], [I]], l);
  assert.deepEqual(itemHits(of('x'), of('y')), []);
});

test('on the other home\'s item a bare lane:x is that home\'s lane: this home\'s lane x neither holds it nor is named by it', () => {
  const { I, RB, run, relay, gather } = twoHomes('theirs', { links: ['lane:x'] });
  run('x'); run('y');
  RB({ kind: 'item', ev: 'link', id: I, by: 'controller', data: { links: ['lane:b/y'] } }); relay();
  const { g, of } = gather();
  assert.deepEqual([of('x').items, of('x').linked], [[], []], 'lane:x on an item of home a is a/x');
  assert.deepEqual([of('y').items, of('y').linked], [[I], [I]]);
  assert.deepEqual([...g.itemLanes[I]], ['y']);
});

test('an unprefixed item id belongs to the bare home: read from the copy, the same two results', () => {
  const { I, RB, run, relay, gather } = twoHomes('bare', { bare: true, links: ['lane:x'] });
  assert.equal(I, 'RM-2');
  run('x'); const w = run('w'); run('y');
  RB({ kind: 'item', ev: 'link', id: I, by: 'controller', data: { links: ['lane:b/y'] } }); relay();
  RB({ kind: 'item', ev: 'link', id: I, by: 'controller', data: { links: [`run:${w}`] } });
  const { of } = gather();
  assert.deepEqual([of('x').items, of('x').linked], [[], []]);
  for (const l of ['y', 'w']) assert.deepEqual([of(l).items, of(l).linked], [[I], [I]], l);
  assert.deepEqual(itemHits(of('y'), of('w')), []);
});

test('this home\'s pending unlink after its relayed link: the lane is no longer named, and a title-only pair warns as today', () => {
  const { I, RB, run, relay, gather } = twoHomes('unlink');
  run('x', `task x (${I})`); run('z', `task z (${I})`);
  RB({ kind: 'item', ev: 'link', id: I, by: 'controller', data: { links: ['lane:b/x'] } }); relay();
  assert.deepEqual(gather().of('x').linked, [I], 'the relayed link names x');
  RB({ kind: 'item', ev: 'unlink', id: I, by: 'controller', data: { links: ['lane:b/x'] } });
  const { of } = gather();
  assert.deepEqual([of('x').items, of('x').linked], [[I], []]);
  const [h] = itemHits(of('x'), of('z'));
  assert.equal(h?.verdict, 'warn');
  assert.match(h.why, new RegExp(`${I} does not link lane x or lane z`));
});

test('another home\'s pending link on this home\'s item is not read', () => {
  const { A, B, RA, RB, run, gather } = twoHomes('foreign');
  const th = RB({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'theme', title: 'B' } }).id;
  const mine = RB({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'item', title: 'home b item', parent: th } }).id;
  run('x');
  copyHome(B, 'b', A);
  RA({ kind: 'item', ev: 'link', id: mine, by: 'controller', data: { links: ['lane:x'] } });
  copyHome(A, 'a', B);
  assert.deepEqual(loadShared(B, 'item').pending[mine].map(e => e.home), ['a']);
  const { of } = gather();
  assert.deepEqual([of('x').items, of('x').linked], [[], []]);
});

test('workOf in the synced fixture: the claim\'s items are what they were (the other home\'s item is not in them)', () => {
  const { B, I, RB, relay, brief } = twoHomes('claim');
  const th = RB({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'theme', title: 'B' } }).id;
  const mine = RB({ kind: 'item', ev: 'create', by: 'owner', data: { kind: 'item', title: 'home b item', parent: th, links: ['lane:x'] } }).id;
  RB({ kind: 'item', ev: 'link', id: I, by: 'controller', data: { links: ['lane:b/x'] } }); relay();
  assert.deepEqual(workOf({ lane: 'x', brief: brief('x', 'task x'), state: B, worktree: null }, 'b', 'demo').items, [mine]);
});
