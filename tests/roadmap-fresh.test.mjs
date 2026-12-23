// issue #87: the generated roadmap view follows a linked run's state change (start / end / requeue / kill) - a run that ended never
// reads "live" in the file - and `norn run --item RM-n` checks that the run's lane belongs to the item (warn + why, or refuse
// without --why when another lane is linked). Synthetic records only; temp dirs only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, loadState } from '../engine/lib/records.mjs';
import { loadRoadmap, refreshRoadView, roadmapViewPath } from '../engine/lib/roadmap.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const meta = args => {
  const r = spawnSync(process.execPath, [META, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1' } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const item = (S, ev, data, id) => record(S, { kind: 'item', ev, id, by: 'controller', data }, { views: false });
const start = (S, lane) => record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, stage: 'S1' } }, { views: false }).id;
const end = (S, id) => record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'handoff' } }, { views: false });

test('refreshRoadView: a linked run that ends re-renders the view (no longer live); no change or an unlinked run renders nothing', () => {
  const s = mkTmp('meta-rmfresh-'), view = roadmapViewPath(s);
  assert.equal(refreshRoadView(s), 'fresh', 'no roadmap: nothing to render');
  assert.equal(fs.existsSync(view), false);
  const r1 = start(s, 'alpha'), r2 = start(s, 'beta');
  const th = item(s, 'create', { title: 'Theme', kind: 'theme' }).id;
  item(s, 'create', { title: 'Alpha work', kind: 'item', parent: th, links: ['lane:alpha', 'run:' + r1], stages: ['S1 a', 'S2 b'] });
  assert.equal(refreshRoadView(s), 'written');
  assert.match(fs.readFileSync(view, 'utf8'), new RegExp(`live: ${r1}`), 'the linked run reads live while it runs');
  assert.equal(refreshRoadView(s), 'fresh', 'nothing changed: no render');
  end(s, r2);
  assert.equal(refreshRoadView(s), 'fresh', 'an unlinked run ended: no render');
  end(s, r1);
  assert.equal(refreshRoadView(s), 'written', 'the linked run ended: the view is rendered again');
  assert.doesNotMatch(fs.readFileSync(view, 'utf8'), new RegExp(`run live|live: ${r1}`), 'an ended run never reads live');
  assert.equal(refreshRoadView(s), 'fresh');
});

// one project, 21 December: RM-86 read "built, DLV-102 DONE, not on main (0 d)" in ROADMAP.md for a day after its merge - a merge ends no run
test('refreshRoadView: a deliverable that lands re-renders the view, one that is only DONE does not', () => {
  const s = mkTmp('meta-rmfresh-land-'), d = (ev, data, id) => record(s, { kind: 'deliverable', ev, id, by: 'launcher', data }, { views: false }).id, view = roadmapViewPath(s);
  const r = start(s, 'alpha'), th = item(s, 'create', { title: 'Theme', kind: 'theme' }).id;
  record(s, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { views: false });
  item(s, 'create', { title: 'Alpha work', kind: 'item', parent: th, links: ['lane:alpha'], stages: ['S1 a'] });
  assert.equal(refreshRoadView(s), 'written');
  const id = d('create', { repo: 'C:/r', branch: 'norn/alpha', lane: 'alpha', delivers: 'alpha', run: r });
  assert.equal(refreshRoadView(s), 'fresh');
  d('merged', { how: 'pr', pr: 7, merged_at: new Date().toISOString() }, id);
  assert.equal(refreshRoadView(s), 'written');
  assert.match(fs.readFileSync(view, 'utf8'), /\| shipped \| RM-2 Alpha work/);
  assert.equal(refreshRoadView(s), 'fresh');
});

const sandbox = () => {
  const t = mkTmp('meta-rmfresh-cli-'), state = path.join(t, 'state', 'demo'), locks = path.join(t, 'state', 'locks'), wt = path.join(t, 'wt');
  for (const d of [state, locks, wt]) fs.mkdirSync(d, { recursive: true });
  const brief = path.join(t, 'brief.md'); fs.writeFileSync(brief, 'mode: done\n');
  const th = item(state, 'create', { title: 'Core', kind: 'theme' }).id;
  const look = item(state, 'create', { title: 'Look work', kind: 'item', parent: th }).id, bare = item(state, 'create', { title: 'Bare', kind: 'item', parent: th }).id;
  record(state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'looks' } }, { views: false });
  item(state, 'link', { links: ['lane:looks'] }, look);
  const dir = record(state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'go', via: 'chat' } }, { views: false }).id;
  const run = (lane, id, ...more) => meta(['run', '--executor', 'fake', '--lane', lane, '--brief', brief, '--worktree', wt, '--locks', locks, '--after', `dir:${dir}`, '--state', state, '--item', id, ...more]);
  return { state, look, bare, run };
};
const runs = S => Object.values(loadState(S).items).filter(i => i.kind === 'run').length;
const lastLink = (S, id) => loadRoadmap(S).items[id].history.at(-1);

test('norn run --item: another lane linked to the item refuses without --why (no run); with --why it warns and records the why', () => {
  const d = sandbox(), before = runs(d.state);
  let o = d.run('perf', d.look);
  assert.equal(o.code, 2, o.out + o.err);
  assert.match(o.err, /lane perf is not linked to RM-2.*looks.*--why/);
  assert.equal(runs(d.state), before, 'a refused --item records no run');
  o = d.run('perf', d.look, '--why', 'the perf pass measures the look item');
  assert.equal(o.code, 0, o.err);
  assert.match(o.err, /warning: lane perf is not linked to RM-2/);
  const id = /QUEUED (RUN-\d+)/.exec(o.out)[1];
  assert.deepEqual(lastLink(d.state, d.look).data, { links: ['run:' + id], why: 'the perf pass measures the look item' });
  assert.ok(fs.existsSync(roadmapViewPath(d.state)), 'the link re-renders the view');
  o = d.run('looks', d.look);
  assert.equal(o.code, 0, o.err);
  assert.doesNotMatch(o.err, /warning/, 'the linked lane: no warning');
  assert.equal(lastLink(d.state, d.look).data.why, undefined);
});

test('norn run --item: an item with no lane linked warns and records a why; a later run of that lane is quiet', () => {
  const d = sandbox();
  let o = d.run('w', d.bare);
  assert.equal(o.code, 0, o.err);
  assert.match(o.err, /warning: lane w is not linked to RM-3/);
  assert.match(lastLink(d.state, d.bare).data.why, /lane w/);
  o = d.run('w', d.bare);
  assert.equal(o.code, 0, o.err);
  assert.doesNotMatch(o.err, /warning/, 'an earlier run of lane w is linked: quiet');
  assert.equal(lastLink(d.state, d.bare).data.why, undefined);
});

// lanes-planned S6 (PLAN 5.3 step 2 and sec 6 S6, DEC-b-345): the start order binds at this door - an item's first run past the first
// three startable rows of plannedRows (`norn road next`) is refused, naming the three and --why; with --why it starts and the link keeps
// the why; an item that already has a run, a run with no --item, and an item among the three are never asked; --queue is asked the same
const orderBox = () => {
  const d = sandbox(), th = Object.values(loadRoadmap(d.state).items).find(i => i.kind === 'theme').id;
  const mk = (title, horizon) => item(d.state, 'create', { title, kind: 'item', parent: th, ...(horizon ? { horizon } : {}) }).id;
  return { ...d, a: mk('A', 'now'), b: mk('B', 'now'), c: mk('C', 'next'), e: mk('E', 'later') };   // order: A, B, C, look, bare, E
};

test('norn run --item: a first run past place 3 of the start order is refused naming the three and --why; with --why it starts and the link keeps the why', () => {
  const d = orderBox(), before = runs(d.state);
  let o = d.run('e', d.e);
  assert.equal(o.code, 2, o.out + o.err);
  assert.match(o.err, new RegExp(`${d.e} is place 6 in the start order.*the first three: ${d.a}, ${d.b}, ${d.c}.*norn road next.*--why`));
  assert.equal(runs(d.state), before, 'a refused first run records no run');
  o = d.run('e', d.e, '--why', 'the owner asked for E today');
  assert.equal(o.code, 0, o.err);
  const id = /QUEUED (RUN-\d+)/.exec(o.out)[1];
  assert.deepEqual(lastLink(d.state, d.e).data, { links: ['run:' + id], why: 'the owner asked for E today' });
  o = d.run('e', d.e);
  assert.equal(o.code, 0, 'the item has a run: never asked again\n' + o.err);
});

test('norn run --item: the first three are never asked; a run with no --item is never asked; --queue is asked the same', () => {
  const d = orderBox();
  for (const [lane, id] of [['a', d.a], ['c', d.c]]) { const o = d.run(lane, id); assert.equal(o.code, 0, o.err); assert.doesNotMatch(o.err, /start order/); }
  let o = d.run('e', d.e, '--queue');
  assert.equal(o.code, 2, o.out + o.err); assert.match(o.err, /start order.*--why/);
  o = meta(['run', '--executor', 'fake', '--lane', 'z', '--brief', path.join(d.state, '..', '..', 'brief.md'), '--worktree', path.join(d.state, '..', '..', 'wt'), '--locks', path.join(d.state, '..', 'locks'), '--queue', '--state', d.state]);
  assert.equal(o.code, 0, 'no --item: never asked\n' + o.err);
});
