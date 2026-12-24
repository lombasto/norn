// META-ROADMAP S1 (DIR-11; SPEC sec. 1-3, 6): roadmap records (kind item, RM-n, roadmap.jsonl, structure only), the derived
// status (rule rows 1-14, first match wins), the drift detectors D1-D5, the generated view with its hand-edit guard, `norn road`.
// Synthetic records only (never a project's own text); temp dirs only.
process.env.TZ = 'UTC';   // the roadmap's words say this PC's day (clock.mjs): pin the zone these expectations are written in
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, loadState, readEvents, recordsFile, fold, RecordError } from '../engine/lib/records.mjs';
import { loadRoadmap, foldRoadmap, childrenOf, derive, worldOf, detect, unplacedOf, goneLinks, buildTree, treeOf, renderItem, renderTree, renderRoadmapView,
  ROADMAP_HEADER, writeRoadmapView, checkLinks, RoadmapError, linkForm, world } from '../engine/lib/roadmap.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { roadmap as roadmapPage } from '../engine/dash/pages/roadmap.mjs';
import { rmSlim } from '../engine/dash/routes/roadmap.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const meta = (args, env = {}) => {
  const r = spawnSync(process.execPath, [META, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1', ...env } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const rec = (state, ev, data = {}, id, by = 'controller') => record(state, { kind: 'item', ev, id, by, data }, { views: false });
const refused = (fn, re) => assert.throws(fn, e => e instanceof RecordError && re.test(e.message), String(re));

// ---------- piece 1: the record kind ----------
test('item records: own file roadmap.jsonl, RM-n ids, create / edit / move / link / unlink / drop / reopen; loadState unchanged', () => {
  const s = mkTmp('meta-rm-');
  const t = rec(s, 'create', { title: 'Theme A', kind: 'theme' }).id;
  assert.equal(t, 'RM-1');
  assert.ok(fs.existsSync(path.join(s, 'roadmap.jsonl')), 'its own file');
  assert.ok(!fs.existsSync(path.join(s, 'records.jsonl')), 'records.jsonl untouched');
  assert.deepEqual(loadState(s).items, {}, 'loadState does not read the roadmap');
  const a = rec(s, 'create', { title: 'Item a', kind: 'item', parent: t, horizon: 'now', note: 'n', links: [], stages: ['S1 x'] }).id;
  rec(s, 'edit', { title: 'Item a2', caveat: 'default off' }, a);
  rec(s, 'link', { links: ['doc:SPEC.md'] }, a, 'launcher');
  let it = loadRoadmap(s).items[a];
  assert.equal(it.title, 'Item a2'); assert.equal(it.horizon, 'now'); assert.deepEqual(it.links, ['doc:SPEC.md']);
  assert.equal(it.caveat.text, 'default off'); assert.equal(it.caveat.by, 'controller'); assert.ok(it.caveat.ts);
  rec(s, 'unlink', { links: ['doc:SPEC.md'] }, a);
  rec(s, 'drop', { why: 'not wanted', ref: 'DEC-1' }, a, 'owner');
  it = loadRoadmap(s).items[a];
  assert.deepEqual(it.links, []); assert.equal(it.state, 'dropped'); assert.deepEqual([it.dropped.why, it.dropped.ref, it.dropped.by], ['not wanted', 'DEC-1', 'owner']);
  refused(() => rec(s, 'edit', { note: 'x' }, a), /is dropped/);
  rec(s, 'reopen', { why: 'wanted after all' }, a, 'owner');
  assert.equal(loadRoadmap(s).items[a].state, 'open');
  assert.equal(loadRoadmap(s).items[a].dropped, null);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t }, undefined, 'worker'), /role worker may not/);
});

test('item records refuse a typed status, bad links, a drop without a ref, a parentless item and a parented theme', () => {
  const s = mkTmp('meta-rm-');
  const t = rec(s, 'create', { title: 'T', kind: 'theme' }).id;
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t, status: 'shipped' }), /status is derived/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t, phase: 'past' }), /is derived/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t, links: ['RUN-3'] }), /link/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t, links: ['run:abc'] }), /link/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t, links: ['ep:EP-1'] }), /link/);   // epics are gone
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t, horizon: 'soon' }), /horizon/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item' }), /parent/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: 'RM-9' }), /RM-9 does not exist/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'theme', parent: t }), /theme/);
  refused(() => rec(s, 'create', { title: 'x', kind: 'item', parent: t, legacy: { word: 'SHIPPED' } }), /legacy/);
  const a = rec(s, 'create', { title: 'a', kind: 'item', parent: t, links: ['dir:DIR-1', 'lane:x-y', 'run:RUN-2', 'dlv:DLV-3', 'q:Q-4', 'dec:DEC-5', 'branch:feat/x', 'sha:abc1234', 'doc:docs/a b.md'] }).id;
  refused(() => rec(s, 'drop', { why: 'w' }, a), /ref/);
  refused(() => rec(s, 'drop', { why: 'w', ref: 'RUN-1' }, a), /ref/);
  refused(() => rec(s, 'move', { parent: a }, t), /theme/);
  refused(() => rec(s, 'move', { parent: a }, a), /under itself/);
  refused(() => rec(s, 'unlink', { links: ['dir:DIR-9'] }, a), /not linked/);
  // migration may carry a legacy claim
  const m = rec(s, 'create', { title: 'm', kind: 'item', parent: t, legacy: { word: 'SHIPPED', text: 'row', line: 3 } }, undefined, 'migration').id;
  assert.equal(loadRoadmap(s).items[m].legacy.word, 'SHIPPED');
});

test('item order: siblings in after-order (null = first, none = last); move re-parents and re-orders; a batch refers to its own creates as $n', () => {
  const s = mkTmp('meta-rm-');
  const t = rec(s, 'create', { title: 'T', kind: 'theme' }).id;
  const [a, b, c] = ['a', 'b', 'c'].map(x => rec(s, 'create', { title: x, kind: 'item', parent: t }).id);
  const order = p => childrenOf(loadRoadmap(s), p);
  assert.deepEqual(order(t), [a, b, c]);
  rec(s, 'move', { after: null }, c);
  assert.deepEqual(order(t), [c, a, b]);
  rec(s, 'move', { after: b, ref: 'DEC-7' }, a);
  assert.deepEqual(order(t), [c, b, a]);
  const d = rec(s, 'create', { title: 'd', kind: 'item', parent: t, after: c }).id;
  assert.deepEqual(order(t), [c, d, b, a]);
  refused(() => rec(s, 'move', { after: t }, a), /sibling/);
  const t2 = rec(s, 'create', { title: 'T2', kind: 'theme' }).id;
  assert.deepEqual(order(null), [t, t2]);
  rec(s, 'move', { parent: t2 }, b);
  assert.deepEqual([order(t), order(t2)], [[c, d, a], [b]]);
  rec(s, 'move', { parent: b }, a);   // items nest
  assert.deepEqual(order(b), [a]);
  refused(() => rec(s, 'move', { parent: a }, b), /under itself/);
  // a batch: one lock, its creates referred to as $n
  const out = record(s, [
    { kind: 'item', ev: 'create', by: 'controller', data: { title: 'T3', kind: 'theme' } },
    { kind: 'item', ev: 'create', by: 'controller', data: { title: 'x', kind: 'item', parent: '$0' } },
    { kind: 'item', ev: 'drop', id: '$1', by: 'controller', data: { why: 'w', ref: 'DIR-1' } },
  ], { views: false });
  const R = loadRoadmap(s);
  assert.equal(R.items[out[1].id].parent, out[0].id);
  assert.equal(R.items[out[1].id].state, 'dropped');
  // the fold is pure over events
  assert.deepEqual(Object.keys(foldRoadmap(readEvents(path.join(s, 'roadmap.jsonl'))).items), Object.keys(R.items));
  assert.equal(fold(readEvents(path.join(s, 'roadmap.jsonl'))).next.item, 8);
});

// ---------- piece 2: the derived status, rule rows 1-14 (SPEC sec. 2), pure over a synthetic world ----------
const NOW = Date.parse('2030-01-10T12:00:00Z'), DAY = 864e5;
const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
// a run record as loadState folds it: start (or queue) and, when it ended, its end event; start / end = days ago
const runRec = (id, lane, { state = 'exited', outcome = 'done', start = 2, end = 1, stage, kind = 'worker', parent } = {}) => ({
  id, kind: 'run', state, created: iso(NOW - start * DAY), data: { lane, stage, kind, ...(parent ? { parent } : {}) },
  ...(state === 'exited' ? { end: { outcome } } : {}),
  history: [{ ev: state === 'queued' ? 'queue' : 'start', ts: iso(NOW - start * DAY), data: {} },
    ...(['exited', 'lost', 'killed'].includes(state) ? [{ ev: state === 'exited' ? 'end' : state === 'lost' ? 'lost' : 'kill', ts: iso(NOW - end * DAY), data: { outcome } }] : [])] });
const recd = (id, kind, state, data = {}) => ({ id, kind, state, created: iso(NOW - 5 * DAY), data, history: [] });
const byId = xs => Object.fromEntries(xs.map(x => [x.id, x]));
const dlvRow = (id, branch, state, { lane = null, days = 2, superseded = false, dropped = false, reverted = null } = {}) => ({ id, branch, lane, state, target: 'install', record_state: superseded ? 'superseded' : dropped ? 'dropped' : 'open',
  days, done_utc: iso(NOW - days * DAY), merges: [], ...(superseded ? { superseded: { by: 'abc1234', ...superseded } } : {}), ...(dropped ? { dropped: { why: 'not wanted', by: 'owner', at: iso(NOW) } } : {}), ...(reverted ? { reverted } : {}) });
const W = (o = {}) => worldOf({ now: NOW, items: byId(o.items || []), dlv: o.dlv || [], branches: o.branches || {}, shas: o.shas || {}, docs: o.docs || [],
  hasInstall: !!o.install, home: o.home ?? null, waits: o.waits });
const node = (links = [], extra = {}) => ({ id: 'RM-2', kind: 'item', title: 'x', note: '', links, stages: [], horizon: null, caveat: null, legacy: null,
  state: 'open', dropped: null, parent: 'RM-1', created: iso(NOW - 9 * DAY), ...extra });
const st = (n, w) => { const d = derive(n, w); return [d.row, d.status, d.phase]; };

/** the Roadmap page over these derived items -> [colour, words] of each row's state chip */
const chips = (...ds) => { const at = i => `RM-${i + 2}`, rows = ds.map((d, i) => ({ ...node([], { id: at(i) }), ...d, children: [], flags: { claimed: null, drift: [], idle: null, gone: [] } }));
  const h = roadmapPage({ project: 'p', generated: iso(NOW), themes: [rmSlim({ id: 'RM-1', kind: 'theme', title: 'T', state: 'open', counts: {}, children: rows })], unplaced: [], counts: {} }, { project: 'p', rm: {}, now: NOW });
  return ds.map((_, i) => /<span class="chip ([^"]+)">([^<]*)</.exec(h.slice(h.indexOf(`id="rm-${at(i)}"`))).slice(1, 3)); };

test('derive rows 1-3: dropped beats live; a live run = building; an open question = waiting; a parked lane = parked', () => {
  const live = runRec('RUN-1', 'a', { state: 'running', start: 0.1 });
  const dropped = node(['lane:a'], { state: 'dropped', dropped: { why: 'no', ref: 'DEC-1', by: 'owner', ts: iso(NOW) } });
  assert.deepEqual(st(dropped, W({ items: [live] })), [1, 'dropped', 'past']);
  const d2 = derive(node(['lane:a', 'q:Q-1']), W({ items: [live, recd('Q-1', 'question', 'open')] }));
  assert.deepEqual([d2.row, d2.status, d2.phase], [2, 'building', 'present'], 'live beats an open question');
  assert.match(d2.why, /RUN-1/);
  assert.deepEqual(st(node(['run:RUN-1']), W({ items: [live] })), [2, 'building', 'present'], 'a linked run counts as a linked lane');
  const merged = { 'feat/a': { exists: true, merged: true, installed: false } };
  const d3 = derive(node(['q:Q-1', 'branch:feat/a']), W({ items: [recd('Q-1', 'question', 'open')], branches: merged }));
  assert.deepEqual([d3.row, d3.status, d3.phase], [3, 'waiting', 'present'], 'an open question beats a shipped branch');
  assert.match(d3.why, /Q-1/);
  assert.deepEqual(st(node(['lane:a']), W({ items: [recd('L:a', 'lane', 'parked', { name: 'a' })] })), [3, 'parked', 'present']);
  assert.deepEqual(st(node(['q:Q-1']), W({ items: [recd('Q-1', 'question', 'answered')] })).slice(1), ['idea', 'future'], 'an answered question is no wait');
});

// 23 December: four finished items read "needs you" for 19 days. Home a had parked their lanes as it handed them over, and home b had run the lanes of those names on and merged them
test('a parked lane holds its item while work is left and nobody took the lane over', () => {
  const park = (id, name, days) => ({ ...recd(id, 'lane', 'parked', { name }), park: { why: 'handed over' }, history: [{ ev: 'park', ts: iso(NOW - days * DAY), data: { why: 'handed over' } }] });
  const own = park('L:a', 'a', 1), s1 = runRec('RUN-1', 'a', { stage: 'S1' }), two = { stages: ['S1 plan', 'S2 build'] }, on = { 'feat/a': { exists: true, merged: true, installed: false } };
  const d = derive(node(['lane:a'], two), W({ items: [own, s1] }));
  assert.deepEqual([d.row, d.status, d.phase, d.why], [3, 'parked', 'present', 'L:a parked: handed over'], 'S2 is left');
  assert.deepEqual(st(node(['lane:a', 'branch:feat/a']), W({ items: [own, s1], branches: on })), [4, 'shipped', 'past'], 'its work is on main: nothing is left to hold');
  assert.deepEqual(st(node(['lane:a']), W({ items: [own, s1] })), [11, 'shipped', 'past'], 'every stage done, no branch linked: the same');
  assert.deepEqual(st(node(['lane:a'], two), W({ items: [own, s1, runRec('RUN-2', 'a', { state: 'queued', stage: 'S2', start: 0.1 })] })), [7, 'building', 'present'], 'a run queued in it starts by itself, the park does not stop it');
  // home b reads home a's lane x as a/x; its own lane x is another lane
  const theirs = [park('L:a/x', 'x', 5), runRec('RUN-a-1', 'a/x', { stage: 'S1', start: 7, end: 6 })], here = (start, o) => runRec('RUN-b-1', 'x', { stage: 'S9', start, end: start - 0.5, ...o });
  const at = (...more) => st(node(['lane:a/x'], two), W({ home: 'b', items: [...theirs, ...more] })).slice(0, 2);
  assert.deepEqual([at(), at(here(6)), at(here(4, { kind: 'checkin' })), at(here(4, { state: 'withdrawn' }))], Array(4).fill([3, 'parked']), 'no work of this home on lane x since the park');
  assert.equal(at(here(4))[0], 10, 'this home ran lane x after the park: the park over there holds nothing');
});

test('the Roadmap says "needs you" of what the Inbox counts and of nothing else', () => {
  const S = runRec('RUN-1', 'a', { stage: 'S1' }), n = node(['lane:a', 'q:Q-1'], { stages: ['S1 plan', 'S2 build'] }), q = (o = {}, days = 5) => ({ ...recd('Q-1', 'question', 'open', o), created: iso(NOW - days * DAY) });
  const of = (item, o) => derive(n, W({ items: [S, item], ...o })), shape = { ask: { run: 'RUN-1', kind: 'ruling' } };
  const d = of(q());
  assert.deepEqual([d.row, d.status, d.why], [3, 'waiting', 'open Q-1']); assert.deepEqual(chips(d), [['needs', 'needs you']]);
  assert.deepEqual(chips(derive(node(['lane:a'], { stages: ['S1 plan', 'S2 build'] }), W({ items: [S, recd('L:a', 'lane', 'parked', { name: 'a' })] }))), [['parked', 'parked']]);
  assert.equal(of(q(), { waits: { 'Q-1': { home: 'a', choice: 'a', ts: iso(NOW - DAY), seq: 3 } } }).row, 10, 'answered here, waiting for its home to write it: the Inbox lists it as resolved');
  assert.deepEqual([of(q(shape, 0.5)).row, of(q(shape, 1.5)).status], [10, 'waiting'], 'a ruling with no options is the controller\'s to shape for 24 h, then yours');
});

test('derive rows 4-5: every branch / DLV at the target = shipped; on main but the install target not reached = merged, not installed', () => {
  const br = { 'feat/a': { exists: true, merged: true, installed: false }, 'feat/b': { exists: true, merged: true, installed: true } };
  assert.deepEqual(st(node(['branch:feat/a']), W({ branches: br })), [4, 'shipped', 'past'], 'no install target: main is the target');
  assert.deepEqual(st(node(['branch:feat/b']), W({ branches: br, install: true })), [4, 'shipped', 'past']);
  assert.deepEqual(st(node(['dlv:DLV-1']), W({ dlv: [dlvRow('DLV-1', 'feat/c', 'installed')], install: true })), [4, 'shipped', 'past']);
  assert.deepEqual(st(node(['dlv:DLV-1']), W({ dlv: [dlvRow('DLV-1', 'feat/c', 'done', { superseded: true })], install: true })), [4, 'shipped', 'past'], 'superseded = landed another way');
  // RM-b-69: dropped = ended, not landed - the item reads as if that deliverable were not there (not shipped, not 'waits for its merge')
  assert.deepEqual(st(node(['dlv:DLV-1']), W({ dlv: [dlvRow('DLV-1', 'feat/c', 'done', { dropped: true })], install: true })), st(node([]), W({ install: true })), 'dropped = not there');
  assert.deepEqual(st(node(['dlv:DLV-1', 'dlv:DLV-2']), W({ dlv: [dlvRow('DLV-1', 'feat/c', 'done', { dropped: true }), dlvRow('DLV-2', 'feat/d', 'installed')], install: true })), [4, 'shipped', 'past'], 'the rest shipped');
  // road-hardening S1: a reverted deliverable (state done) is off main: neither row 4 nor row 5, whatever its branch says in git
  const rv = { commit: 'abcdef0123456789', at: iso(NOW - DAY), why: 'broke main' };
  assert.deepEqual(st(node(['dlv:DLV-1', 'dlv:DLV-2']), W({ dlv: [dlvRow('DLV-1', 'feat/c', 'done', { reverted: rv }), dlvRow('DLV-2', 'feat/d', 'installed')], install: true })), [8, 'built', 'present'], 'one reverted: not shipped');
  // 24 December: with the last stage on main and the next one queued an item read shipped, for up to 56 minutes a time
  const q = runRec('RUN-5', 'a', { state: 'queued', start: 0.1 }), next = items => derive(node(['branch:feat/a', 'lane:a']), W({ items, branches: br }));
  assert.deepEqual([next([q]), next([q, runRec('RUN-4', 'a', { stage: 'S1' })])].map(d => [d.row, d.status, d.why]), [[6, 'queued', 'queued: RUN-5'], [7, 'building', 'queued: RUN-5; 1 earlier run']], 'a queued run beats row 4');
  const d5 = derive(node(['branch:feat/a', 'branch:feat/b']), W({ branches: br, install: true }));
  assert.deepEqual([d5.row, d5.status, d5.phase], [5, 'merged', 'present']);
  assert.match(d5.why, /not installed/);
});

// 24 December: five items read "1 branch on main" of a branch that still holds commits main lacks: its deliverable was superseded, the work had landed another way. Most superseded ones did land:
// "its branch merged on main as PR #32; merged work must not show as not merged"
test('derive rows 4, 5 and 10: a superseded branch with commits main lacks is named as superseded, never counted as on main; one that landed is', () => {
  const sup = (id, left = true) => dlvRow(id, `feat/${id}`, 'done', { superseded: { left } }), of = (n, dlv, o = {}) => { const d = derive(node(dlv.map(d => `dlv:${d.id}`), o.node), W({ dlv, install: o.install })); return [n, d.row, d.why]; };
  assert.deepEqual([
    of('one, superseded', [sup('DLV-1')]), of('one that landed', [sup('DLV-1', false)]), of('beside one that merged', [dlvRow('DLV-2', 'feat/b', 'merged'), sup('DLV-1')]), of('two', [sup('DLV-1'), sup('DLV-3')]),
    of('installed', [dlvRow('DLV-2', 'feat/b', 'installed'), sup('DLV-1')], { install: true }), of('not installed', [dlvRow('DLV-2', 'feat/b', 'merged'), sup('DLV-1')], { install: true }),
    of('a stage left', [dlvRow('DLV-2', 'feat/b', 'merged'), sup('DLV-1')], { node: { stages: ['S9'] } })],
  [['one, superseded', 4, '1 branch superseded'], ['one that landed', 4, '1 branch on main'], ['beside one that merged', 4, '1 branch on main, 1 superseded'], ['two', 4, '2 branches superseded'],
    ['installed', 4, '1 branch on main and installed, 1 superseded'], ['not installed', 5, '1 branch on main, not installed, 1 superseded'], ['a stage left', 10, '1 branch on main, 1 superseded; next: S9']]);
});

// 23 December: a shipped item read "built, not merged" for 41 days: its design prototype had been parked at the other home with "never merge", its four builds had merged
test('a deliverable parked at another home counts as a dropped one: it waits for no merge from here; one parked here does, and one that merged all the same is on main', () => {
  const at = (o, more = []) => { const w = W({ dlv: [{ ...dlvRow('DLV-1', 'feat/proto', 'done', { lane: 'z', days: 41 }), record_state: 'parked', home: 'a', readonly: true, ...o }, ...more], items: [runRec('RUN-1', 'z', { stage: 'DESIGN' })] });
    return [chips(derive(node(['dlv:DLV-1', 'dlv:DLV-2']), w))[0][1], unplacedOf([], w).filter(u => u.kind === 'dlv').map(u => u.id)]; };
  const built = dlvRow('DLV-2', 'feat/real', 'merged');
  assert.deepEqual(at({}, [built]), ['shipped', []]);
  assert.deepEqual(at({ home: null, readonly: false }, [built]), ['built, not merged', ['DLV-1']], 'parked here: this home holds it');
  assert.deepEqual(at({ state: 'merged' }), ['shipped', []], 'merged before or after the park');
  assert.deepEqual(at({}), ['idea', []], 'nothing but the prototype');
});

test('derive rows 6-9: queued (none started) / queued after earlier runs / a DLV DONE not on main / an unmerged branch by its last run age', () => {
  const q = runRec('RUN-5', 'a', { state: 'queued', start: 0.1 }), old = runRec('RUN-4', 'a', { start: 3, end: 2 });
  assert.deepEqual(st(node(['lane:a']), W({ items: [q] })), [6, 'queued', 'future']);
  assert.deepEqual(st(node(['lane:a']), W({ items: [q, old] })), [7, 'building', 'present']);
  const d8 = derive(node(['lane:a']), W({ items: [old], dlv: [dlvRow('DLV-3', 'feat/a', 'done', { lane: 'a', days: 4 })] }));
  assert.deepEqual([d8.row, d8.status, d8.phase], [8, 'built', 'present'], 'a linked lane brings its DLVs');
  assert.match(d8.why, /DLV-3 DONE, not on main \(4 d\)/);
  // road-hardening S1: a reverted DLV falls to row 8 and its why names the revert; a DONE one beside it keeps its words
  const rv = { commit: 'abcdef0123456789', at: iso(NOW - DAY), why: 'broke main' };
  const dr = derive(node(['lane:a']), W({ items: [old], dlv: [dlvRow('DLV-4', 'feat/r', 'done', { lane: 'a', reverted: rv })] }));
  assert.deepEqual([dr.row, dr.status, dr.why], [8, 'built', 'DLV-4 reverted on main (abcdef012)']);
  const both = derive(node(['lane:a']), W({ items: [old], dlv: [dlvRow('DLV-4', 'feat/r', 'done', { lane: 'a', reverted: rv }), dlvRow('DLV-3', 'feat/a', 'done', { lane: 'a', days: 4 })] }));
  assert.equal(both.why, 'DLV-4 reverted on main (abcdef012); DLV-3 DONE, not on main (4 d)');
  // 24 December: "DONE, not on main" was also said of a deliverable whose branch is gone, of which the Deliverables list says "cannot tell if merged"
  const lost = o => derive(node(['lane:a']), W({ items: [old], dlv: [dlvRow('DLV-5', 'feat/g', 'unknown', { lane: 'a', days: 9 }), ...o] }));
  assert.deepEqual([lost([]).row, lost([]).status, lost([]).why], [8, 'built', 'DLV-5: cannot tell if merged']);
  assert.equal(lost([dlvRow('DLV-3', 'feat/a', 'done', { lane: 'a', days: 4 })]).why, 'DLV-3 DONE, not on main (4 d); DLV-5: cannot tell if merged');
  const un = { 'feat/u': { exists: true, merged: false, installed: false } };
  assert.deepEqual(st(node(['branch:feat/u', 'lane:a']), W({ items: [runRec('RUN-6', 'a', { start: 2, end: 1 })], branches: un })), [9, 'started', 'present']);
  assert.deepEqual(st(node(['branch:feat/u', 'lane:a']), W({ items: [runRec('RUN-6', 'a', { start: 6, end: 5 })], branches: un })), [9, 'built', 'present']);
  assert.deepEqual(st(node(['branch:feat/u']), W({ branches: un })), [9, 'built', 'present'], 'no run at all: built');
});

test('derive rows 10-14: runs not all DONE = started; all DONE and no branch = shipped / built; a sha on main; planned; idea', () => {
  const stopped = runRec('RUN-7', 'a', { outcome: 'stopped', start: 2, end: 1 });
  const d10 = derive(node(['lane:a']), W({ items: [stopped] }));
  assert.deepEqual([d10.row, d10.status, d10.phase], [10, 'started', 'present']);
  assert.match(d10.why, /RUN-7 ended stopped/);
  // a planned stage with no run yet keeps it open (S1 DONE, S2 planned): 1 / 2
  const s1 = runRec('RUN-8', 'a', { stage: 'S1', start: 2, end: 1 });
  const dS = derive(node(['lane:a'], { stages: ['S1 records', 'S2 tab'] }), W({ items: [s1] }));
  assert.deepEqual([dS.row, dS.status], [10, 'started']);
  assert.deepEqual(dS.progress, { done: 1, total: 2 });
  assert.deepEqual(dS.stages.map(s => [s.key, s.state]), [['S1', 'done'], ['S2 tab', 'planned']], 'a planned stage a run carries is not listed twice');
  // a HANDOFF then its successor DONE on the same stage: the stage is DONE
  const h = runRec('RUN-9', 'a', { outcome: 'handoff', stage: 'S1', start: 3, end: 2.5 }), h2 = runRec('RUN-10', 'a', { stage: 'S1', start: 2.4, end: 2 });
  assert.deepEqual(st(node(['lane:a']), W({ items: [h, h2] })), [11, 'shipped', 'past']);
  assert.deepEqual(st(node(['lane:a']), W({ items: [h, h2], install: true })), [11, 'built', 'present']);
  // a run lost before its successor started, closed by the sweep after that one's DONE: the DONE is the stage's last word
  const lost = runRec('RUN-15', 'a', { outcome: 'crash', stage: 'S1', start: 3, end: 1 }); lost.end.outcome_source = 'sweep'; lost.history.splice(1, 0, { ev: 'lost', ts: iso(NOW - 2.5 * DAY), data: {} });
  assert.deepEqual(derive(node(['lane:a']), W({ items: [lost, h2] })).stages.map(s => [s.key, s.state, s.run]), [['S1', 'done', 'RUN-10']]);
  assert.deepEqual(st(node(['sha:abc1234']), W({ shas: { abc1234: true } })), [12, 'shipped', 'past']);
  assert.deepEqual(st(node(['sha:abc1234']), W({ shas: { abc1234: false } })).slice(1), ['idea', 'future'], 'a sha not on main is no evidence');
  assert.deepEqual(st(node([], { horizon: 'later' }), W()), [13, 'planned', 'future']);
  assert.deepEqual(st(node([], { stages: ['S1'] }), W()), [13, 'planned', 'future']);
  assert.deepEqual(st(node(['doc:SPEC.md']), W({ docs: ['SPEC.md'] })), [13, 'planned', 'future']);
  const d14 = derive(node(['dir:DIR-1']), W({ items: [recd('DIR-1', 'directive', 'active')] }));
  assert.deepEqual([d14.row, d14.status, d14.phase], [14, 'idea', 'future'], 'a directive alone is no evidence');
  // checkin runs and withdrawn / filled queue entries are never the item's work
  assert.deepEqual(st(node(['lane:a']), W({ items: [runRec('RUN-11', 'a', { state: 'running', kind: 'checkin' })] })).slice(1), ['idea', 'future']);
  assert.deepEqual(st(node(['lane:a']), W({ items: [runRec('RUN-12', 'a', { state: 'withdrawn' })] })).slice(1), ['idea', 'future']);
});

// 23 December: 22 items read "building" in the colour of a running run while nothing ran and nothing was queued in either project
test('the Roadmap says "building" of an item with a run live or queued; one that was started and has none reads so, in no running colour', () => {
  const was = runRec('RUN-1', 'a', { stage: 'S1' }), n = node(['lane:a'], { stages: ['S1 x', 'S2 y'] }), at = (...items) => derive(n, W({ items }));
  assert.deepEqual(chips(at(was, runRec('RUN-2', 'a', { state: 'running', start: 0.1 })), at(was, runRec('RUN-2', 'a', { state: 'queued', start: 0.1 })), at(was)),
    [['running', 'building'], ['running', 'building'], ['idle', 'started, nothing running']]);
});

// 23 December: an item whose three items had shipped read "no spec, no run, no branch". What is under an item does not end it: the owner had ruled that a second one like it stays an idea,
// weeks after the one wish filed under it had shipped
test('an item with no work of its own says so when all that is under it is over, and stays an idea or planned', () => {
  const kid = (id, o) => node([], { id, parent: 'RM-2', history: [], ...o }), done = id => kid(id, { links: ['sha:abc1234'] }), gone = id => kid(id, { state: 'dropped', dropped: { why: 'no', by: 'owner' } });
  const why = (kids, o = {}) => { const xs = [node([], { id: 'RM-1', kind: 'theme', parent: null, history: [] }), node([], { id: 'RM-2', history: [], ...o }), ...kids];
    const p = treeOf({ items: byId(xs), kids: { '': ['RM-1'], 'RM-1': ['RM-2'], 'RM-2': kids.map(k => k.id) } }, W({ shas: { abc1234: true } })).themes[0].children[0]; return [p.status, p.why]; };
  assert.deepEqual(why([done('RM-3'), done('RM-4')]), ['idea', 'no spec, no run, no branch; under it: 2 shipped']);
  assert.deepEqual(why([done('RM-3'), gone('RM-4')], { horizon: 'next' }), ['planned', 'horizon next, no run yet; under it: 1 shipped, 1 dropped']);
  assert.deepEqual(why([done('RM-3'), kid('RM-4')]), ['idea', 'no spec, no run, no branch'], 'one is open: the tree shows it below');
});

test('derive spans (S2 time line): one stretch per started run, oldest first, start -> end (live: open), the run word; first = the oldest start', () => {
  const a = runRec('RUN-1', 'a', { stage: 'S1', start: 5, end: 4 }), b = runRec('RUN-2', 'a', { outcome: 'stopped', start: 3, end: 2.5 });
  const live = runRec('RUN-3', 'a', { state: 'running', start: 0.5 }), q = runRec('RUN-4', 'a', { state: 'queued', start: 0.1 });
  const d = derive(node(['lane:a']), W({ items: [live, b, q, a] }));
  assert.deepEqual(d.spans, [{ run: 'RUN-1', from: iso(NOW - 5 * DAY), to: iso(NOW - 4 * DAY), state: 'done' },
    { run: 'RUN-2', from: iso(NOW - 3 * DAY), to: iso(NOW - 2.5 * DAY), state: 'stopped' }, { run: 'RUN-3', from: iso(NOW - 0.5 * DAY), to: null, state: 'live' }],
  'queued runs are no stretch; a live run is open-ended');
  assert.equal(d.first, iso(NOW - 5 * DAY));
  const p = derive(node([], { stages: ['S1'] }), W());
  assert.deepEqual([p.spans, p.first], [[], null], 'a planned item has no dates (the view draws a stub)');
});

// ---------- piece 3: the drift detectors D1-D5 (SPEC sec. 2 "How drift is detected") ----------
const flagsOf = (n, w) => detect(n, derive(n, w), w);
const legacy = word => ({ word, text: 'a row', line: 7 });
const un = { 'feat/u': { exists: true, merged: false, installed: false }, 'feat/m': { exists: true, merged: true, installed: false } };

test('D1 claimed: a legacy word or a caveat with no evidence behind it is a claim; the status stays derived', () => {
  const n = node([], { legacy: legacy('SHIPPED') });
  const d = derive(n, W());
  assert.equal(d.status, 'idea', 'a legacy word never becomes the status');
  assert.equal(detect(n, d, W()).claimed, 'claimed: SHIPPED');
  assert.equal(flagsOf(node([], { caveat: { text: 'default off', by: 'checkin', ts: iso(NOW - DAY) } }), W()).claimed, 'claimed: default off');
  assert.equal(flagsOf(node(['branch:feat/m'], { legacy: legacy('SHIPPED') }), W({ branches: un })).claimed, null, 'evidence: no claim');
  assert.equal(flagsOf(node(), W()).claimed, null);
});

test('D2 contradiction: the legacy word disagrees with the derived status, or the caveat is older than the newest evidence', () => {
  const a = flagsOf(node(['branch:feat/u'], { legacy: legacy('SHIPPED') }), W({ branches: un }));
  assert.equal(a.drift.length, 1); assert.match(a.drift[0], /legacy says SHIPPED; records say built/);
  assert.match(flagsOf(node(['branch:feat/m'], { legacy: legacy('BUILDING') }), W({ branches: un })).drift[0], /legacy says BUILDING; records say shipped/);
  assert.deepEqual(flagsOf(node(['branch:feat/m'], { legacy: legacy('SHIPPED') }), W({ branches: un })).drift, [], 'agreeing word');
  assert.deepEqual(flagsOf(node(['lane:a'], { legacy: legacy('WIP') }), W({ items: [runRec('RUN-1', 'a', { outcome: 'stopped' })] })).drift, [], 'work in progress is what started work is, a run live or not');
  assert.deepEqual(flagsOf(node([], { legacy: legacy('SHIPPED') }), W()).drift, [], 'no evidence = D1, not D2');
  const r = runRec('RUN-1', 'a', { start: 3, end: 2 });
  const old = flagsOf(node(['lane:a'], { caveat: { text: 'default off', by: 'checkin', ts: iso(NOW - 5 * DAY) } }), W({ items: [r] }));
  assert.match(old.drift[0], /caveat "default off" is older than the newest evidence/);
  assert.deepEqual(flagsOf(node(['lane:a'], { caveat: { text: 'default off', by: 'checkin', ts: iso(NOW - DAY) } }), W({ items: [r] })).drift, []);
  // the days are the reader's: a caveat of the evening of 4 January and a run that ended on the evening of the 7th, both past midnight in UTC
  process.env.TZ = 'America/Chicago';
  try {
    const n = node(['lane:a'], { caveat: { text: 'default off', by: 'checkin', ts: '2030-01-05T03:00:00Z' } }), w = W({ items: [runRec('RUN-1', 'a', { start: 3, end: 2.4 })] }), d = derive(n, w), f = detect(n, d, w);
    assert.deepEqual(renderItem({ ...n, ...d, flags: f, children: [] }).filter(l => l.includes('caveat')).map(l => l.trim()),
      ['! drift: caveat "default off" is older than the newest evidence (2030-01-07)', '! caveat (checkin, 2030-01-04): default off']);
  } finally { process.env.TZ = 'UTC'; }
});

test('D3 unplaced: recent / live lanes, DONE-not-merged DLVs and active directives that no item links', () => {
  const items = [runRec('RUN-1', 'a', { start: 1, end: 0.5 }), runRec('RUN-2', 'u', { state: 'running', start: 0.2 }), runRec('RUN-3', 'old', { start: 12, end: 10 }),
    runRec('RUN-4', 'ck', { state: 'running', kind: 'checkin' }), runRec('RUN-5', 'kid', { state: 'running', parent: 'RUN-2' }), runRec('RUN-6', 'byrun', { state: 'running' }),
    recd('DIR-1', 'directive', 'active', { text: 'do the thing' }), recd('DIR-2', 'directive', 'active'), recd('DIR-3', 'directive', 'done')];
  const dlv = [dlvRow('DLV-1', 'feat/x', 'done', { lane: 'zz' }), dlvRow('DLV-2', 'feat/a', 'done', { lane: 'a' }), dlvRow('DLV-3', 'feat/y', 'merged'), dlvRow('DLV-4', 'feat/z', 'done', { superseded: true }), dlvRow('DLV-5', 'feat/w', 'done', { dropped: true })];
  const w = W({ items, dlv });
  const nodes = [node(['lane:a', 'run:RUN-6']), node(['dir:DIR-2'], { state: 'dropped', dropped: { why: 'w', ref: 'DEC-1' } })];
  const u = unplacedOf(nodes, w);
  assert.deepEqual(u.map(x => x.id).sort(), ['DIR-1', 'DLV-1', 'L:u'].sort());
  assert.match(u.find(x => x.id === 'L:u').why, /live now/);
  assert.match(u.find(x => x.id === 'DLV-1').why, /feat\/x DONE 2 d, not on main/);
  assert.deepEqual(unplacedOf([], W({ dlv: [dlvRow('DLV-6', 'feat/g', 'unknown')] })), [{ kind: 'dlv', id: 'DLV-6', why: 'feat/g: cannot tell if merged' }]);
  assert.deepEqual(unplacedOf([node(['lane:u', 'dlv:DLV-1', 'dir:DIR-1', 'dir:DIR-2', 'lane:a', 'lane:byrun'])], w), []);
});

// 23 December: the page said 5 unplaced, the digest 1. Four were queue entries of the other home, paused since 12 December: "1 run in 3 d", and none had ever started
test('D3 unplaced: this home\'s work only, as the digest lists it (another home places its own), and a queue entry is no run', () => {
  const q = (id, lane) => runRec(id, lane, { state: 'queued', start: 8 }), away = r => ({ ...r, home: 'a' });
  const items = [away(q('RUN-a-1', 'a/x')), away(runRec('RUN-a-2', 'a/y', { state: 'running', start: 0.1 })), q('RUN-b-1', 'wait'), runRec('RUN-b-2', 'mix', { start: 1, end: 0.5 }), q('RUN-b-3', 'mix')];
  const w = W({ home: 'b', items, dlv: [{ ...dlvRow('DLV-a-1', 'feat/far', 'done'), home: 'a', readonly: true }] });
  assert.deepEqual(unplacedOf([], w).map(u => [u.id, u.why]), [['L:b/wait', 'queued since 2 Jan'], ['L:b/mix', '1 run in 3 d; queued since 2 Jan']]);
});

test('D4 idle: a present item with no run for 7 d (horizon now: 3 d); live, queued and future items are never idle', () => {
  const r = days => runRec('RUN-1', 'a', { outcome: 'stopped', start: days + 1, end: days });
  assert.equal(flagsOf(node(['lane:a']), W({ items: [r(8)] })).idle, 8);
  assert.equal(flagsOf(node(['lane:a']), W({ items: [r(5)] })).idle, null);
  assert.equal(flagsOf(node(['lane:a'], { horizon: 'now' }), W({ items: [r(5)] })).idle, 5);
  assert.equal(flagsOf(node(['lane:a'], { horizon: 'now' }), W({ items: [r(2)] })).idle, null);
  assert.equal(flagsOf(node(['lane:a']), W({ items: [r(9), runRec('RUN-2', 'a', { state: 'queued', start: 0.1 })] })).idle, null, 'queued: not idle');
  assert.equal(flagsOf(node(['lane:a']), W({ items: [runRec('RUN-1', 'a', { start: 30, end: 29 })] })).idle, null, 'past (shipped): not idle');
  assert.equal(flagsOf(node(['dlv:DLV-1']), W({ dlv: [dlvRow('DLV-1', 'feat/x', 'done', { days: 9 })] })).idle, 9, 'no run: the DLV DONE date counts');
});

test('D5 link gone: a linked branch / record / sha / doc that does not exist, and an old ep: link (epics are gone)', () => {
  const w = W({ items: [recd('DIR-1', 'directive', 'active'), recd('L:a', 'lane', 'active', { name: 'a' }), runRec('RUN-1', 'b')], dlv: [dlvRow('DLV-1', 'feat/x', 'done')],
    branches: un, shas: { abc1234: true }, docs: ['SPEC.md'] });
  const ok = ['dir:DIR-1', 'lane:a', 'lane:b', 'run:RUN-1', 'dlv:DLV-1', 'branch:feat/u', 'branch:feat/x', 'sha:abc1234', 'doc:SPEC.md'];
  assert.deepEqual(flagsOf(node(ok), w).gone, []);
  const bad = ['dir:DIR-9', 'dec:DEC-9', 'q:Q-9', 'lane:zz', 'run:RUN-9', 'dlv:DLV-9', 'ep:EP-9', 'branch:feat/gone', 'sha:fff9999', 'doc:NOPE.md'];
  assert.deepEqual(flagsOf(node(bad), w).gone, bad);
  assert.deepEqual(goneLinks(['lane:zz', 'dir:DIR-1'], w), ['lane:zz']);
});

test('road-hardening S3: buildTree reads policy.roadmap.idle_days from the project - idle_days 1 makes an item 2 days quiet idle; the default 7 does not', () => {
  const s = mkTmp('meta-rm-');
  const id = record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', lane: 'quiet', stage: 'S1' } }, { views: false }).id;
  record(s, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'handoff' } }, { views: false });
  const t = rec(s, 'create', { title: 'T', kind: 'theme' }).id;
  rec(s, 'create', { title: 'Quiet work', kind: 'item', parent: t, links: ['lane:quiet'], stages: ['S1 a', 'S2 b'] });
  const now = Date.now() + 2 * DAY, itemOf = tr => tr.themes[0].children[0];
  assert.equal(itemOf(buildTree({ stateDir: s, project: { name: 'q' }, now })).flags.idle, null, 'default 7 d: not idle');
  assert.equal(itemOf(buildTree({ stateDir: s, project: { name: 'q', policy: { roadmap: { idle_days: 1 } } }, now })).flags.idle, 2, 'idle_days 1: idle 2 d');
});

// ---------- piece 4: the tree over a real state dir, its cache, the generated view and its hand-edit guard ----------
const seedState = () => {
  const s = mkTmp('meta-rm-');
  record(s, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'build the thing', via: 'dashboard', scope: [] } }, { views: false });
  record(s, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'an unplaced wish', via: 'dashboard', scope: [] } }, { views: false });
  record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', lane: 'alpha', stage: 'S1' } }, { views: false });
  const t = rec(s, 'create', { title: 'Theme one', kind: 'theme' }).id;
  rec(s, 'create', { title: 'Alpha work', kind: 'item', parent: t, links: ['lane:alpha', 'dir:DIR-1'], stages: ['S1 first', 'S2 second'] });
  rec(s, 'create', { title: 'Later idea', kind: 'item', parent: t, horizon: 'later' });
  rec(s, 'create', { title: 'Theme two', kind: 'theme' });
  return s;
};

test('buildTree: themes -> items with derived status + flags, counts and unplaced; cached on the records files (0 work when nothing changed)', () => {
  const s = seedState();
  const memo = {};
  const tr = buildTree({ stateDir: s, project: { name: 'demo', title: 'Demo' }, memo });
  assert.deepEqual(tr.themes.map(t => [t.id, t.title, t.children.length]), [['RM-1', 'Theme one', 2], ['RM-4', 'Theme two', 0]]);
  const [a, l] = tr.themes[0].children;
  assert.deepEqual([a.id, a.status, a.phase, a.live.length, a.progress.total], ['RM-2', 'building', 'present', 1, 2]);
  assert.deepEqual([l.status, l.phase], ['planned', 'future']);
  assert.deepEqual(tr.unplaced.map(u => u.id), ['DIR-2']);
  assert.deepEqual([tr.counts.items, tr.counts.present, tr.counts.future, tr.counts.live, tr.counts.unplaced], [2, 1, 1, 1, 1]);
  assert.deepEqual(tr.themes[0].counts, { past: 0, present: 1, future: 1 });
  assert.equal(buildTree({ stateDir: s, project: { name: 'demo' }, memo }), tr, 'nothing changed: the cached tree');
  assert.equal(memo.hits, 1);
  rec(s, 'link', { links: ['dir:DIR-2'] }, 'RM-3');
  const tr2 = buildTree({ stateDir: s, project: { name: 'demo' }, memo });
  assert.notEqual(tr2, tr, 'an append rebuilds');
  assert.deepEqual(tr2.unplaced, []);
  const text = renderTree(tr2);
  assert.match(text, /RM-1 Theme one/); assert.match(text, /RM-2 +building +0\/2 +Alpha work/); assert.match(text, /RUN-1/);
  const md = renderRoadmapView(tr2);
  assert.ok(md.startsWith(ROADMAP_HEADER));
  assert.match(md, /\| building \| RM-2 Alpha work \| 0\/2 \|/);
  assert.match(md, /## Unplaced \(0\)/);
});

// 23 December: "Order (horizon)" listed 154 items under now, 145 of them shipped, and every shipped row still carried its tag now, next or later
test('the horizon is said of open items only: the written view\'s order, norn road show and the page; the record keeps it for the editor', () => {
  const s = seedState(), run = record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', lane: 'beta', stage: 'S1' } }, { views: false }).id;
  record(s, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false });
  const done = rec(s, 'create', { title: 'Shipped work', kind: 'item', parent: 'RM-1', horizon: 'now', links: ['lane:beta'] }).id, open = rec(s, 'create', { title: 'Open work', kind: 'item', parent: 'RM-1', horizon: 'now' }).id;
  const tr = buildTree({ stateDir: s }), page = roadmapPage({ ...tr, themes: tr.themes.map(rmSlim) }, { project: 'p', rm: {}, now: Date.now() });
  assert.match(renderRoadmapView(tr), new RegExp(`\n- now: ${open} Open work\n- next: \\(none\\)\n- later: RM-3 Later idea\n`));
  assert.deepEqual(renderTree(tr).split('\n').flatMap(l => /^ *(RM-\d+) .*\[(\w+)\]$/.exec(l)?.slice(1).join(' ') ?? []), ['RM-3 later', `${open} now`]);
  assert.deepEqual(['RM-3', done, open].map(id => /tg-hz">(\w+)</.exec(page.slice(page.indexOf(`id="rm-${id}"`)).split('class="rmi ')[0])?.[1] ?? null), ['later', null, 'now']);
  assert.deepEqual(tr.themes[0].children.filter(n => n.id === done).map(n => [n.status, n.horizon]), [['shipped', 'now']]);
});

test('the ROADMAP view: written, unchanged, rewritten, and a hand edit refused (the views hash guard)', () => {
  const s = seedState();
  const p = path.join(s, 'views', 'ROADMAP.md');
  assert.equal(writeRoadmapView(s, buildTree({ stateDir: s, now: NOW }), p), 'written');
  assert.ok(fs.readFileSync(p, 'utf8').startsWith(ROADMAP_HEADER)); assert.match(fs.readFileSync(p, 'utf8'), /, as of 2030-01-10; it is never typed\./);
  assert.equal(writeRoadmapView(s, buildTree({ stateDir: s, now: NOW + 3600e3 }), p), 'unchanged', 'the same day: the same bytes');
  rec(s, 'edit', { title: 'Alpha work, renamed' }, 'RM-2');
  assert.equal(writeRoadmapView(s, buildTree({ stateDir: s }), p), 'written');
  assert.match(fs.readFileSync(p, 'utf8'), /Alpha work, renamed/);
  fs.appendFileSync(p, '\nhand edit\n');
  rec(s, 'edit', { title: 'Alpha again' }, 'RM-2');
  assert.equal(writeRoadmapView(s, buildTree({ stateDir: s }), p), 'refused');
  assert.match(fs.readFileSync(p, 'utf8'), /hand edit/, 'the hand edit is kept, never overwritten');
});

test('checkLinks refuses a link to something that does not exist (records, lanes, runs; a branch with no repo to check)', () => {
  const s = seedState();
  checkLinks(s, ['lane:alpha', 'dir:DIR-1', 'run:RUN-1']);
  assert.throws(() => checkLinks(s, ['lane:nope', 'dir:DIR-9']), e => e instanceof RoadmapError && /lane:nope/.test(e.message) && /dir:DIR-9/.test(e.message));
  assert.throws(() => checkLinks(s, ['branch:feat/x']), e => e instanceof RoadmapError && /repo/.test(e.message));
});

test('C8: a deliverables view that fails is that error, never "every dlv: link is gone"', () => {
  const s = seedState(), repo = mkTmp('meta-road-repo-');
  const g = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  g('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); g('add', '-A'); g('commit', '-qm', 'init');
  g('checkout', '-q', '-b', 'feat/x'); fs.writeFileSync(path.join(repo, 'a.txt'), 'b\n'); g('commit', '-qam', 'x'); const tip = g('rev-parse', 'HEAD'); g('checkout', '-q', 'main');
  const id = record(s, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo, branch: 'feat/x', tip, delivers: 'x', done_utc: new Date().toISOString() } }, { views: false }).id;
  const real = makeGit(), broken = (r, args, o) => { if (args[0] === 'cherry') throw new Error('git cherry: boom'); return real(r, args, o); };
  assert.throws(() => checkLinks(s, [`dlv:${id}`], { git: broken }), e => !(e instanceof RoadmapError) && /git cherry: boom/.test(e.message));
  checkLinks(s, [`dlv:${id}`]);   // the same link with a working git: valid
});

// RM-26 S6B-2: a fixture repo (main + an off-main branch + 1200 blobs: two share a 4-hex prefix) and today's per-link answer as the oracle
const shaRepo = () => {
  const repo = mkTmp('meta-road-sha-'), g = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true, input: a.at(-1) === '--stdin-paths' ? g.paths : undefined }).stdout.trim();
  g('init', '-q', '-b', 'main');
  for (let i = 0; i < 6; i++) { fs.writeFileSync(path.join(repo, 'f.txt'), `${i}\n`); g('add', '-A'); g('commit', '-qm', `c${i}`); }
  const on = g('rev-list', 'main').split('\n'), tree = g('rev-parse', 'main^{tree}');
  g('checkout', '-q', '-b', 'feat/off'); fs.writeFileSync(path.join(repo, 'f.txt'), 'off\n'); g('commit', '-qam', 'off'); const off = g('rev-parse', 'HEAD'); g('checkout', '-q', 'main');
  const bd = mkTmp('meta-road-blobs-'); g.paths = Array.from({ length: 1200 }, (_, i) => { const f = path.join(bd, `b${i}`); fs.writeFileSync(f, `blob ${i}\n`); return f; }).join('\n') + '\n';
  const blobs = g('hash-object', '-w', '--stdin-paths').split('\n'), amb = blobs.map(b => b.slice(0, 4)).find((p, i, a) => a.indexOf(p) !== i);
  const today = x => { const full = g('rev-parse', '--verify', '--quiet', x + '^{commit}'); return !full ? null : spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', full, 'main'], { windowsHide: true }).status === 0; };
  return { repo, on, off, tree, amb, today, project: { root: repo, deliverables: { repo, target: 'main' } } };
};

test('S6B-2 sha links: N links answer in 2 git cold (one cat-file, one rev-list), 0 warm (the sha memo); every kind of id answers as today', () => {
  const R = shaRepo(), s = seedState();
  assert.ok(R.amb, 'the fixture has an ambiguous prefix');
  const stored = [...R.on, R.off, R.on[2].slice(0, 7), 'f'.repeat(40)];
  rec(s, 'link', { links: stored.map(x => 'sha:' + x) }, 'RM-2');
  let git = makeGit(), W = world({ stateDir: s, project: R.project, git });
  assert.deepEqual(stored.map(x => W.sha(x)), stored.map(R.today));
  assert.deepEqual([W.sha(R.on[0]), W.sha(R.off), W.sha(R.on[2].slice(0, 7)), W.sha('f'.repeat(40))], [true, false, true, null]);
  assert.equal(git.calls, 2, 'every stored link in one batch');
  const odd = [R.amb, R.tree, R.off.slice(0, 9), 'main', 'feat/off', 'fff9999', '', 'a b'];
  assert.deepEqual(odd.map(x => W.sha(x)), odd.map(R.today), 'ambiguous, non-commit, short, a ref name, missing: as today');
  assert.equal(W.sha(R.amb), null);
  git = makeGit(); W = world({ stateDir: s, project: R.project, git });
  assert.deepEqual(R.on.map(x => W.sha(x)), R.on.map(() => true));
  assert.equal(git.calls, 1, 'warm: the memo answers every full id on main; the rest (short, off main, missing) is one cat-file');
  const s2 = seedState(); rec(s2, 'link', { links: R.on.map(x => 'sha:' + x) }, 'RM-2');
  git = makeGit(); W = world({ stateDir: s2, project: R.project, git });
  assert.deepEqual(R.on.map(x => W.sha(x)), R.on.map(() => true));
  assert.equal(git.calls, 0, 'warm, every link a full id on main: no git');
});

test('S6B-2 checkLinks: a sha link being added goes into the first batch (a real commit: valid; a missing one: refused as today)', () => {
  const R = shaRepo(), s = seedState();
  rec(s, 'link', { links: ['sha:' + R.on[1]] }, 'RM-2');
  const git = makeGit();
  assert.deepEqual(checkLinks(s, ['sha:' + R.off], { project: R.project, git }), ['sha:' + R.off]);
  assert.equal(git.calls, 2, 'the stored link and the new one: one cat-file, one rev-list');
  assert.deepEqual(checkLinks(s, ['sha:' + R.on[4].slice(0, 8)], { project: R.project }), ['sha:' + R.on[4].slice(0, 8)]);
  assert.throws(() => checkLinks(s, ['sha:' + 'e'.repeat(40)], { project: R.project }), e => e instanceof RoadmapError && /link to something that does not exist: sha:e{40}$/.test(e.message));
  assert.throws(() => checkLinks(s, ['sha:' + R.tree], { project: R.project }), e => e instanceof RoadmapError && /does not exist: sha:/.test(e.message), 'a tree is no commit');
});

// 22 December: a run the scan had no line for cost two git children, a DONE one too (from January on some 500 runs of project norn: the tree did not
// end within its time limit), and the ids of the one batch stood on the command line, which takes about 800 of them on Windows: the call then
// failed and every one of them read "not on main"
/** a repo of 900 commits in one line, main at the 450th -> { repo, shas, project } */
const longRepo = () => {
  const repo = mkTmp('meta-road-long-'), marks = path.join(mkTmp('meta-road-marks-'), 'm'), git = (a, input) => assert.equal(spawnSync('git', ['-C', repo, ...a], { input, windowsHide: true }).status, 0, a[0]);
  git(['init', '-q', '-b', 'main']);
  git(['fast-import', '--quiet', '--export-marks=' + marks], Array.from({ length: 900 }, (_, i) => `commit refs/heads/side\nmark :${i + 1}\ncommitter t <t@t> ${1700000000 + i} +0000\ndata 1\nx\nM 100644 inline f\ndata ${String(i).length}\n${i}\n`).join('\n') + '\nreset refs/heads/main\nfrom :450\n\n');
  const by = new Map(fs.readFileSync(marks, 'utf8').trim().split('\n').map(l => l.slice(1).split(' '))), shas = Array.from({ length: 900 }, (_, i) => by.get(String(i + 1)));
  return { repo, shas, project: { root: repo, deliverables: { repo, target: 'main' } } };
};
/** the git of world(), each call's subcommand noted */
const noted = () => { const real = makeGit(), calls = []; return { calls, git: Object.assign((r, a, o) => { calls.push(a[0]); return real(r, a, o); }, { calls: 0, failed: 0, real: true }) }; };
/** runs as raw event lines (the fold reads them), one lane and stage each: [{ lane, base, head, outcome }] -> RUN-1.. */
const runLines = (s, rows) => fs.writeFileSync(path.join(s, 'runs.jsonl'), rows.flatMap((r, i) => { const id = `RUN-${i + 1}`, ts = '2026-10-01T00:00:00Z';
  return [{ ev: 'start', to: 'running', data: { kind: 'worker', executor: 'claude', lane: r.lane, stage: 'S1', base: r.base } }, { ev: 'end', to: 'exited', data: { exit: 0, outcome: r.outcome, head: r.head } }].map((e, k) => JSON.stringify({ v: 1, seq: i * 2 + k + 1, ts, id, kind: 'run', by: 'launcher', run: null, ...e })); }).join('\n') + '\n');

test('the heads of 899 stopped runs the scan has no line for are one question to git, whatever its length; a DONE run is no question', () => {
  const R = longRepo(), s = mkTmp('meta-rm-'), t = rec(s, 'create', { title: 'T', kind: 'theme' }).id, n = noted();
  const id = rec(s, 'create', { title: 'a', kind: 'item', parent: t, links: R.shas.slice(1).map((_, i) => `lane:l${i}`) }).id;
  runLines(s, R.shas.slice(1).map((head, i) => ({ lane: `l${i}`, base: R.shas[i], head, outcome: 'stopped' })));
  const states = derive(loadRoadmap(s).items[id], world({ stateDir: s, project: R.project, git: n.git })).stages.map(x => x.state);
  assert.deepEqual([states.length, states.filter(x => x === 'done').length, states.filter(x => x === 'stopped').length], [899, 449, 450]);
  assert.deepEqual([n.calls.filter(c => c === 'rev-list').length, n.calls.filter(c => c === 'cat-file').length], [1, 1], n.calls.slice(0, 20).join(' '));
  runLines(s, R.shas.slice(1).map((head, i) => ({ lane: `l${i}`, base: R.shas[i], head, outcome: 'done' })));
  const d = noted(); assert.equal(derive(loadRoadmap(s).items[id], world({ stateDir: s, project: R.project, git: d.git })).stages.filter(x => x.state === 'done').length, 899);
  assert.deepEqual(d.calls.filter(c => c === 'rev-list' || c === 'cat-file'), [], 'nothing about a DONE run is asked');
});

test('a stopped run past the scan\'s window: its head on main reads done, unless the scan had found no commit of its own (branches.json none)', () => {
  const R = longRepo(), s = mkTmp('meta-rm-'), t = rec(s, 'create', { title: 'T', kind: 'theme' }).id, id = rec(s, 'create', { title: 'a', kind: 'item', parent: t, links: ['lane:x'] }).id;
  runLines(s, [{ lane: 'x', base: R.shas[0], head: R.shas[9], outcome: 'stopped' }]);
  const state = b => { fs.writeFileSync(path.join(s, 'branches.json'), JSON.stringify(b)); return derive(loadRoadmap(s).items[id], world({ stateDir: s, project: R.project })).stages[0].state; };
  assert.equal(state({ runs: {} }), 'done'); assert.equal(state({ runs: {}, none: ['RUN-1'] }), 'stopped');
});

// ---------- piece 5: norn road (SPEC sec. 3) ----------
test('norn road add | edit | move | link | unlink | drop | reopen | list | show; roles; refused links; the view follows every edit', () => {
  const s = seedState();
  const r = (...a) => meta(['road', ...a, '--state', s, '--as', 'controller']);
  let o = meta(['road', 'show', '--state', s]);
  assert.equal(o.code, 0, o.err);
  assert.match(o.out, /RM-2 +building +0\/2 +Alpha work/);
  assert.match(o.out, /Unplaced \(1\)\n +DIR-2/);
  o = meta(['road', 'add', '--title', 'x', '--theme', 'RM-1', '--state', s]);
  assert.equal(o.code, 2); assert.match(o.err, /role/);
  assert.equal(meta(['road', 'add', '--title', 'x', '--theme', 'RM-1', '--state', s, '--as', 'worker']).code, 2, 'workers write no roadmap records');
  o = r('add', '--title', 'New one', '--theme', 'RM-4', '--horizon', 'next', '--links', 'lane:alpha', '--stages', 'S1 one;S2 two');
  assert.equal(o.code, 0, o.err); assert.equal(o.out, 'RM-5');
  assert.equal(r('add', '--kind', 'theme', '--title', 'Theme three').out, 'RM-6');
  o = r('add', '--from', 'DIR-2', '--theme', 'RM-4');
  assert.equal(o.out, 'RM-7');
  let R = loadRoadmap(s);
  assert.deepEqual([R.items['RM-7'].title, R.items['RM-7'].links], ['an unplaced wish', ['dir:DIR-2']]);
  assert.deepEqual(R.items['RM-5'].stages, ['S1 one', 'S2 two']);
  o = r('add', '--title', 'bad', '--theme', 'RM-4', '--links', 'lane:nope');
  assert.equal(o.code, 2); assert.match(o.err, /does not exist: lane:nope/);
  assert.equal(r('add', '--title', 'bad', '--theme', 'RM-4', '--status', 'shipped').code, 2, 'no status flag');
  assert.equal(r('edit', 'RM-5', '--note', 'a note', '--caveat', 'default off', '--horizon', 'none').code, 0);
  R = loadRoadmap(s);
  assert.deepEqual([R.items['RM-5'].note, R.items['RM-5'].caveat.text, R.items['RM-5'].horizon], ['a note', 'default off', null]);
  assert.equal(r('move', 'RM-7', '--first', '--ref', 'DEC-3').code, 0);
  assert.deepEqual(childrenOf(loadRoadmap(s), 'RM-4'), ['RM-7', 'RM-5']);
  assert.equal(r('move', 'RM-5', '--theme', 'RM-6').code, 0);
  assert.deepEqual(childrenOf(loadRoadmap(s), 'RM-6'), ['RM-5']);
  assert.equal(r('link', 'RM-5', 'dir:DIR-1', 'run:RUN-1').code, 0);
  assert.equal(r('link', 'RM-5', 'run:RUN-9').code, 2);
  assert.equal(r('unlink', 'RM-5', 'run:RUN-1').code, 0);
  assert.deepEqual(loadRoadmap(s).items['RM-5'].links, ['lane:alpha', 'dir:DIR-1']);
  assert.match(r('drop', 'RM-5', '--why', 'w').err, /ref/);
  assert.match(r('drop', 'RM-5', '--why', 'w', '--ref', 'DIR-9').err, /dir:DIR-9/);
  assert.equal(r('drop', 'RM-5', '--why', 'not now', '--ref', 'DIR-1').code, 0);
  assert.equal(loadRoadmap(s).items['RM-5'].state, 'dropped');
  assert.equal(r('reopen', 'RM-5', '--why', 'back').code, 0);
  const list = JSON.parse(meta(['road', 'list', '--json', '--state', s]).out);
  assert.deepEqual(list.map(i => [i.id, i.status]).slice(0, 2), [['RM-2', 'building'], ['RM-3', 'planned']]);
  const one = JSON.parse(meta(['road', 'show', 'RM-2', '--json', '--state', s]).out);
  assert.deepEqual([one.id, one.status, one.row, one.live], ['RM-2', 'building', 2, ['RUN-1']]);
  assert.match(meta(['road', 'show', 'RM-2', '--state', s]).out, /RM-2 +building/);
  const view = fs.readFileSync(path.join(s, 'views', 'ROADMAP.md'), 'utf8');
  assert.match(view, /Theme three/, 'the view was regenerated by the edits');
});

test('norn road audit prints D1-D5 and exits 1 while the Unplaced list is not empty; norn road apply writes a whole plan under one lock', () => {
  const s = seedState();
  let o = meta(['road', 'audit', '--state', s]);
  assert.equal(o.code, 1);
  assert.match(o.out, /D3 unplaced \(1\)\n +DIR-2/);
  assert.match(o.out, /D1 claimed \(0\)/); assert.match(o.out, /D5 link gone \(0\)/);
  const plan = path.join(s, '..', 'plan.json');
  fs.writeFileSync(plan, JSON.stringify({ title: 'a plan', themes: [{ title: 'Applied', items: [
    { title: 'one', lanes: ['alpha'], stages: ['S1 a'], caveat: 'default off' },
    { title: 'two', dir: ['DIR-2'], horizon: 'later', items: [{ title: 'two.child', note: 'n' }] },
    { title: 'gone', dropped: { why: 'no', ref: 'DIR-1' } }] }] }));
  const before = fs.readFileSync(path.join(s, 'roadmap.jsonl'), 'utf8');
  fs.writeFileSync(path.join(s, '..', 'bad.json'), JSON.stringify({ themes: [{ title: 'B', items: [{ title: 'x', lanes: ['nope'] }] }] }));
  o = meta(['road', 'apply', path.join(s, '..', 'bad.json'), '--state', s, '--as', 'controller']);
  assert.equal(o.code, 2); assert.match(o.err, /lane:nope/);
  assert.equal(fs.readFileSync(path.join(s, 'roadmap.jsonl'), 'utf8'), before, 'a refused plan writes nothing');
  o = meta(['road', 'apply', plan, '--state', s, '--as', 'controller']);
  assert.equal(o.code, 0, o.err);
  assert.match(o.out, /applied 5 nodes \(1 theme, 4 items\)/);
  const R = loadRoadmap(s), th = childrenOf(R, null).at(-1);
  assert.equal(R.items[th].title, 'Applied');
  const [one, two, gone] = childrenOf(R, th).map(id => R.items[id]);
  assert.deepEqual([one.title, one.caveat.text, two.title, gone.state, R.items[childrenOf(R, two.id)[0]].title], ['one', 'default off', 'two', 'dropped', 'two.child']);
  o = meta(['road', 'audit', '--state', s, '--json']);
  assert.equal(o.code, 0, 'DIR-2 placed: unplaced is empty');
  assert.equal(JSON.parse(o.out).counts.unplaced, 0);
});

// lanes-planned S5 (notes/lanes-planned/PLAN.md 5.3 and section 6 S5): the one start order, plannedRows, read on the command line
test('norn road next: the planned rows in order, one line each, the first startable marked; --json = plannedRows; no roadmap: one line, exit 0', () => {
  const s = seedState();
  rec(s, 'create', { title: 'Now work', kind: 'item', parent: 'RM-1', horizon: 'now', stages: ['S1 build it', 'S2 wire it'] });
  rec(s, 'create', { title: 'On alpha', kind: 'item', parent: 'RM-4', links: ['lane:alpha'] });   // alpha runs RUN-1: a running item, no row
  rec(s, 'create', { title: 'Plain item', kind: 'item', parent: 'RM-4' });
  rec(s, 'create', { title: 'By hand', kind: 'item', parent: 'RM-1', horizon: 'next', stages: ['Owner pastes the setup checklist', 'S2 read it'] });
  let o = meta(['road', 'next', '--state', s]);
  assert.equal(o.code, 0, o.err);
  assert.deepEqual(o.out.split('\n'), [
    '> 1  now    RM-5  S1 (2 left)       no lane yet  Now work',
    '  2  next   RM-8  "Owner pastes the setup checklist" (2 left)  no lane yet  By hand',
    '  3  none   RM-7  -                 no lane yet  Plain item',
    '  4  later  RM-3  -                 no lane yet  Later idea'], 'RM-2 and RM-6 run: no row; horizon now, next, none, later; the first startable marked; a stage without a code whole, and no other row padded to it');
  o = meta(['road', 'next', '--json', '--state', s]);
  const rows = JSON.parse(o.out);
  assert.deepEqual(rows.map(r => [r.place, r.item, r.horizon, r.stage, r.left, r.next, r.reason]), [[1, 'RM-5', 'now', 'S1', 2, true, 'no lane yet'], [2, 'RM-8', 'next', 'Owner', 2, false, 'no lane yet'],
    [3, 'RM-7', null, null, 0, false, 'no lane yet'], [4, 'RM-3', 'later', null, 0, false, 'no lane yet']]);
  assert.deepEqual([rows[0].title, rows[0].parent, rows[0].lanes, rows[0].startable], ['Now work', 'RM-1', [], true]);
  assert.equal(meta(['road', 'next', 'RM-5', '--state', s]).code, 2, 'next takes no id');
  const e = mkTmp('meta-rm-none-');
  o = meta(['road', 'next', '--state', e]);
  assert.deepEqual([o.code, o.out, o.err], [0, 'no roadmap: nothing planned (norn road add starts one)', '']);
  assert.deepEqual(JSON.parse(meta(['road', 'next', '--json', '--state', e]).out), []);
});

// ---------- META-ROADMAP S4 (SPEC sec. 5): a plan's legacy words, and the view at the path of a hand-kept file ----------
test('norn road apply --as migration: a legacy word is a claim in the audit; the view never overwrites a hand-kept file, takes its path once it is moved away, refuses a hand edit', () => {
  const s = seedState(), root = path.join(s, '..', 'repo'), old = path.join(root, 'ROADMAP.md'), pj = path.join(s, '..', 'project.json'), plan = path.join(s, '..', 'plan.json');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(old, '# ROADMAP, kept by hand\n');
  fs.writeFileSync(pj, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root, views: { roadmap: old } }));
  const row = (title, word, line, links = []) => ({ title, links, legacy: { word, text: `| ${title} | ${word} |`, line, file: 'ROADMAP.md' } });
  fs.writeFileSync(plan, JSON.stringify({ themes: [{ title: 'Installs and doors', items: [row('TIDE CACHE', 'SHIPPED', 14, ['run:RUN-1']), row('Watch app', 'MERGED DEFAULT OFF', 35)] }] }));
  let o = meta(['road', 'apply', plan, '--project', pj, '--state', s, '--as', 'migration']);
  assert.equal(o.code, 0, o.err);
  assert.match(o.out, /applied 3 nodes \(1 theme, 2 items\)/);
  assert.match(o.err, /edited by hand - not rewritten/, 'the hand-kept file is never overwritten before it is frozen');
  assert.equal(fs.readFileSync(old, 'utf8'), '# ROADMAP, kept by hand\n');
  const R = loadRoadmap(s), tide = Object.values(R.items).find(i => i.title === 'TIDE CACHE');
  assert.deepEqual([tide.legacy.word, tide.legacy.line, tide.by, R.items[tide.parent].title], ['SHIPPED', 14, 'migration', 'Installs and doors']);
  fs.renameSync(old, path.join(root, 'ROADMAP-LEGACY.md'));   // the freeze: nothing deleted
  o = meta(['road', 'audit', '--project', pj, '--state', s, '--json']);
  const a = JSON.parse(o.out);
  assert.ok(a.claimed.some(c => c.title === 'Watch app' && /MERGED DEFAULT OFF/.test(c.claim)), 'a legacy word with no evidence is a claim');
  assert.ok(a.drift.some(d => d.title === 'TIDE CACHE' && /legacy says SHIPPED; records say building/.test(d.drift)), 'drift: the row says SHIPPED, a run is live');
  const md = fs.readFileSync(old, 'utf8');
  assert.ok(md.startsWith(ROADMAP_HEADER), 'the generated view now sits at the old path');
  assert.match(md, /^## Now \(present\)$/m); assert.match(md, /^## Built, not at the target$/m); assert.match(md, /^## Order \(horizon\)$/m);
  fs.appendFileSync(old, '\nhand edit\n');
  o = meta(['road', 'edit', tide.id, '--note', 'n', '--project', pj, '--state', s, '--as', 'controller']);
  assert.equal(o.code, 0, o.err); assert.match(o.err, /edited by hand/);
});

test('OOTB-R2 N-4: a fake-executor run (a rehearsal) never counts toward the derived status: a DONE rehearsal does not ship an item', () => {
  const fake = r => ({ ...r, data: { ...r.data, executor: 'fake' } });
  const reh = fake(runRec('RUN-1', 'a', { stage: 'IMPLEMENT' }));
  assert.deepEqual(st(node(['lane:a']), W({ items: [reh] })), [14, 'idea', 'future'], 'only a rehearsal: no evidence');
  assert.equal(derive(node(['lane:a']), W({ items: [reh] })).evidence, false);
  assert.deepEqual(st(node(['lane:a']), W({ items: [fake(runRec('RUN-2', 'a', { state: 'running', start: 0.1 }))] })), [14, 'idea', 'future'], 'a live rehearsal is not building');
  const real = { ...runRec('RUN-3', 'a', { stage: 'IMPLEMENT' }), data: { lane: 'a', stage: 'IMPLEMENT', kind: 'worker', executor: 'claude' } };
  assert.deepEqual(st(node(['lane:a']), W({ items: [reh, real] })), [11, 'shipped', 'past'], 'a real run still counts');
});

test("ROAD-LINK-FORM: a lane link stores one form - the item home's typing; an unknown lane is refused; the audit places either typed form", () => {
  const A = { id: 'a', bare_home: 'a' };
  assert.equal(linkForm('lane:a/x', 'RM-a-1', A), 'lane:x', "this home's prefix on its own item: stored bare");
  assert.equal(linkForm('lane:x', null, A), 'lane:x', "a new item is this home's");
  assert.equal(linkForm('lane:b/x', 'RM-a-1', A), 'lane:b/x', "another home's lane stays that home's");
  assert.equal(linkForm('lane:b/y', 'RM-b-4', A), 'lane:y', "on b's item, b's lane as b types it");
  assert.equal(linkForm('lane:x', 'RM-b-4', A), 'lane:a/x', "on b's item, this home's lane keeps its home");
  assert.equal(linkForm('lane:a/x', 'RM-1', null), 'lane:a/x', 'a solo dir: as typed');
  assert.equal(linkForm('dir:DIR-a-1', 'RM-a-1', A), 'dir:DIR-a-1');
  const s = mkTmp('rlf-');
  fs.writeFileSync(path.join(s, 'home.json'), JSON.stringify(A));
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } }, { views: false });
  assert.deepEqual(checkLinks(s, ['lane:a/x', 'lane:x']), ['lane:x', 'lane:x']);
  assert.deepEqual(checkLinks(s, ['lane:a/x'], { item: 'RM-b-4' }), ['lane:a/x']);
  assert.throws(() => checkLinks(s, ['lane:a/nope']), e => e instanceof RoadmapError && /lane:a\/nope.*a\/x for this home's, b\/x for home b's/.test(e.message));
  assert.throws(() => checkLinks(s, ['lane:zz/x']), e => e instanceof RoadmapError && /lane:zz\/x/.test(e.message), 'no home zz: refused, never stored');
  const w = worldOf({ now: NOW, home: 'a', items: byId([runRec('RUN-a-1', 'x', { state: 'running', start: 0.2 })]) });
  assert.deepEqual(unplacedOf([node([])], w).map(u => u.id), ['L:a/x']);
  for (const typed of ['lane:a/x', 'lane:x']) assert.deepEqual(unplacedOf([node([linkForm(typed, 'RM-a-2', A)])], w), [], typed + ' places lane x');
});

test('ROAD-LINK-FORM: norn road link / add / apply store the one form - lane:a/x on home a bare, a foreign lane:b/x kept', () => {
  const s = mkTmp('rlf-cli-');
  fs.writeFileSync(path.join(s, 'home.json'), JSON.stringify({ id: 'a', bare_home: 'a' }));
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } }, { views: false });
  const b = mkTmp('rlf-b-');   // home b's own lane x, seen here through its copy
  fs.writeFileSync(path.join(b, 'home.json'), JSON.stringify({ id: 'b', bare_home: 'a' }));
  record(b, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } }, { views: false });
  fs.mkdirSync(path.join(s, 'homes', 'b'), { recursive: true });
  fs.copyFileSync(path.join(b, 'records.jsonl'), path.join(s, 'homes', 'b', 'records.jsonl'));
  const r = (...a) => meta(['road', ...a, '--state', s, '--as', 'controller']);
  const t = r('add', '--title', 'T', '--kind', 'theme');
  assert.equal(t.code, 0, t.err);
  const linksOf = id => readEvents(recordsFile(s, 'item')).filter(e => e.id === id && e.data?.links).map(e => e.data.links);
  const add = r('add', '--title', 'I', '--theme', t.out, '--links', 'lane:a/x');
  assert.equal(add.code, 0, add.err);
  assert.deepEqual(linksOf(add.out), [['lane:x']], 'road add: own prefix stored bare');
  let o = r('link', add.out, 'lane:a/x', 'lane:b/x');
  assert.equal(o.code, 0, o.err);
  assert.deepEqual(linksOf(add.out).at(-1), ['lane:x', 'lane:b/x'], "road link: own prefix bare, another home's lane kept");
  o = r('unlink', add.out, 'lane:a/x');
  assert.equal(o.code, 0, o.err);
  assert.deepEqual(linksOf(add.out).at(-1), ['lane:x'], 'road unlink matches the stored form');
  const plan = path.join(s, 'plan.json');
  fs.writeFileSync(plan, JSON.stringify({ themes: [{ title: 'P', items: [{ title: 'Q', links: ['lane:a/x', 'lane:b/x'] }] }] }));
  o = r('apply', plan);
  assert.equal(o.code, 0, o.err);
  assert.deepEqual(readEvents(recordsFile(s, 'item')).filter(e => e.data?.title === 'Q').map(e => e.data.links), [['lane:x', 'lane:b/x']], 'road apply: the same form');
});

// stuck-rule S4a (RM-37, DEC-b-395 'show'): the Roadmap row's muted line adds the item's $, the split in its title; the GET carries it
test('S4a: the Roadmap row adds the item $ to its muted line, the split (runs, not priced, since the last merge) in its title; no ended run = nothing', () => {
  const now = Date.parse('2030-01-10T12:00:00Z'), cost = (runs, usd, usd_runs) => ({ runs, usd, usd_runs, tokens: 1e6, token_runs: runs });
  const item = (id, o) => ({ id, kind: 'item', title: `item ${id}`, phase: 'present', status: 'building', why: `why ${id}`, links: [], live: [], queued: [], stages: [], branches: [], spans: [],
    first: null, progress: { done: 0, total: 0 }, flags: { claimed: null, drift: [], idle: null, gone: [] }, children: [], ...o });
  const zero = cost(0, 0, 0), th = { id: 'RM-1', kind: 'theme', title: 'T', state: 'open', counts: { past: 0, present: 3, future: 0 },
    children: [item('RM-2', { cost: cost(5, 7.2, 3), stuck: { runs: 3, days: 1, stopped_row: 1, flag: null, cost: cost(3, 1.5, 1) } }),
      item('RM-3', { cost: cost(2, 0, 0), stuck: { runs: 0, days: 0, stopped_row: 0, flag: null, cost: zero } }), item('RM-4', { cost: zero, stuck: { runs: 0, days: 0, stopped_row: 0, flag: null, cost: zero } })] };
  const slim = rmSlim(th);
  assert.deepEqual([slim.children[0].cost, slim.children[0].stuck.cost, slim.children[2].cost], [{ runs: 5, usd: 7.2, usd_runs: 3 }, { runs: 3, usd: 1.5, usd_runs: 1 }, undefined], 'the GET carries $, runs and priced runs; none for no ended run');
  const h = roadmapPage({ project: 'p', title: 'P', generated: new Date(now).toISOString(), themes: [slim], unplaced: [], counts: { items: 3, past: 0, present: 3, future: 0, live: 0, drift: 0, claimed: 0, idle: 0, gone: 0, unplaced: 0 } },
    { project: 'p', look: 'norn', rm: {}, now }), row = id => h.slice(h.indexOf(`id="rm-${id}"`)).split('data-rm-row')[1];
  assert.match(row('RM-2'), / · 3 rounds without a merge, the first 1 d ago, 1 stopped in a row · /);
  assert.match(row('RM-2'), / · <span title="\$7 over 5 ended runs, 2 not priced; since the last merge \$2 over 3">\$7<\/span><\/span>/);
  assert.match(row('RM-3'), / · <span title="\$\? over 2 ended runs, 2 not priced">\$\?<\/span>/, 'none priced: $?, never $0');
  assert.doesNotMatch(row('RM-4'), /\$/, 'no ended run: no $');
});
