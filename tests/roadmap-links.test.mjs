// roadmap-links S1: an own item's lane link typed with this home's prefix (lane:b/x on home b) names the same lane as lane:x -
// hereLinks gives every item's lane links in this home's names (own items too), so derive / reach / laneFit reach that lane's
// runs and deliverables. Synthetic records only; temp dirs from mkTmp.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, readEvents, recordsFile } from '../engine/lib/records.mjs';
import { hereLinks, derive, worldOf, laneFit } from '../engine/lib/roadmap.mjs';
import { lookInputs, rowLookHold } from '../engine/lib/look.mjs';
import { loadPlan } from '../engine/lib/plan.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const META = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');
const B = { id: 'b', bare_home: 'a' };
const NOW = Date.parse('2030-01-10T12:00:00Z'), DAY = 864e5;
const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const item = (id, links, extra = {}) => ({ id, kind: 'item', title: id, note: '', links, stages: [], horizon: 'now', caveat: null, legacy: null, state: 'open', dropped: null,
  parent: 'RM-b-1', created: iso(NOW - 9 * DAY), ...extra });
const R = items => ({ items: Object.fromEntries(items.map(n => [n.id, n])), kids: { '': [] } });
const homeDir = () => { const s = mkTmp('rml-'); fs.writeFileSync(path.join(s, 'home.json'), JSON.stringify(B)); record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } }, { views: false });
  return { s, theme: record(s, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'T', kind: 'theme', links: [] } }, { views: false }).id }; };

test("hereLinks on home b: an own lane:b/x reads lane:x (as lane:x does); another home's item still reads lane:a/y; an own item's lane:a/y stays", () => {
  const H = hereLinks(R([item('RM-b-2', ['lane:b/x', 'dir:DIR-b-1']), item('RM-b-3', ['lane:x']), item('RM-a-4', ['lane:y']), item('RM-b-5', ['lane:a/y'])]), B).items;
  assert.deepEqual(H['RM-b-2'].links, ['lane:x', 'dir:DIR-b-1'], "this home's prefix on its own item: the bare name");
  assert.deepEqual(H['RM-b-3'].links, ['lane:x']);
  assert.deepEqual(H['RM-a-4'].links, ['lane:a/y'], "a's item: a's lane in b's names");
  assert.equal(H['RM-a-4'].home, 'a', "another home's item keeps its home chip");
  assert.equal(H['RM-b-2'].home, undefined, 'an own item has no home chip');
  assert.deepEqual(H['RM-b-5'].links, ['lane:a/y'], "an own item naming a's lane keeps a's prefix");
});

test('derive: an own item stored as lane:b/x reads its lane x (a DONE run, a deliverable on main) as its twin stored as lane:x does', () => {
  const run = { id: 'RUN-b-7', kind: 'run', state: 'exited', created: iso(NOW - 3 * DAY), data: { lane: 'x', stage: 'S1', kind: 'worker' }, end: { outcome: 'done' },
    history: [{ ev: 'start', ts: iso(NOW - 3 * DAY), data: {} }, { ev: 'end', ts: iso(NOW - 2 * DAY), data: { outcome: 'done' } }] };
  const dlv = { id: 'DLV-b-3', branch: 'norn/b/x', lane: 'x', state: 'merged', target: 'main', record_state: 'open', days: 2, done_utc: iso(NOW - 2 * DAY), merges: [iso(NOW - DAY)] };
  const W = worldOf({ now: NOW, home: 'b', items: { [run.id]: run }, dlv: [dlv] });
  const H = hereLinks(R([item('RM-b-2', ['lane:b/x'], { stages: ['S1 build'] }), item('RM-b-3', ['lane:x'], { stages: ['S1 build'] })]), B).items;
  const pre = derive(H['RM-b-2'], W), twin = derive(H['RM-b-3'], W);
  assert.equal(twin.status, 'shipped', 'the twin: its branch is on main');
  for (const k of ['row', 'status', 'why', 'stages', 'branches', 'progress']) assert.deepEqual(pre[k], twin[k], k);
});

const norn = (s, ...a) => { const r = spawnSync(process.execPath, [META, ...a, '--state', s], { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_NO_TICK: '1' } });
  assert.equal(r.status, 0, r.stderr); return r.stdout; };

// 25 December: only the tree read a lane: link in this home's names; every other reader compared it as its item's home had typed it. A look item of home a on a's own lane x held back this home's pull
// request of lane x, named its queued run in the plan and was the item of its finished plan; an own item in the older form lane:b/y reached none of the three
test("two homes with a lane of one name: another home's item is not this lane's, an own item in the older form is - in the look hold, the plan and the proposals", () => {
  const dir = id => { const s = mkTmp(`rml-${id}-`); fs.writeFileSync(path.join(s, 'home.json'), JSON.stringify({ id, bare_home: 'a' })); return s; };
  const W = (s, kind, ev, data, id) => record(s, { kind, ev, id, by: kind === 'run' ? 'launcher' : 'controller', data }, { views: false }).id, a = dir('a'), b = dir('b');
  const look = (s, title, link) => W(s, 'item', 'edit', { proof: 'look', views: ['front'] }, W(s, 'item', 'create', { title, kind: 'item', parent: W(s, 'item', 'create', { title: 'T', kind: 'theme', links: [] }), links: [link] }));
  look(a, 'Their door', 'lane:x'); const own = look(b, 'Own door', 'lane:b/y'), to = path.join(b, 'homes', 'a');
  fs.mkdirSync(to, { recursive: true }); for (const f of ['home.json', 'roadmap.jsonl']) fs.copyFileSync(path.join(a, f), path.join(to, f));
  const hold = lane => !!rowLookHold({ id: 'DLV-b-9', branch: `norn/b/${lane}`, lane, runs: [], tip: null }, { ...lookInputs(b), git: () => null, repo: b });
  assert.deepEqual([hold('x'), hold('y')], [false, true]);
  for (const lane of ['x', 'y']) {
    const n = path.join(b, 'notes', lane), notes = path.join(n, 'NOTES.md'); fs.mkdirSync(n, { recursive: true }); fs.writeFileSync(notes, '# n\n\n## DONE\n'); fs.writeFileSync(path.join(n, 'brief-S1.md'), '# S1: do it\n');
    W(b, 'run', 'end', { exit: 0, outcome: 'done' }, W(b, 'run', 'start', { kind: 'worker', executor: 'fake', lane, stage: 'plan', agent: 'planner', notes }));
    W(b, 'run', 'queue', { kind: 'worker', executor: 'fake', lane, stage: 'S2', brief: 'b' });
  }
  assert.deepEqual(loadPlan({ state: b }).upnext.map(u => u.label), ['X S2', 'Own door S2']);
  assert.deepEqual(JSON.parse(norn(b, 'proposal', 'list', '--json')).map(p => [p.lane, p.item]).sort(), [['x', null], ['y', own]]);
});

test('norn road unlink takes off a link in the older form lane:b/x by the name the item shows (lane:x); one the item does not hold is refused as typed', () => {
  const { s, theme } = homeDir(), links = () => readEvents(recordsFile(s, 'item')).at(-1);
  const id = record(s, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'I', kind: 'item', parent: theme, links: ['lane:b/x', 'dir:DIR-b-1'] } }, { views: false }).id;
  norn(s, 'road', 'unlink', id, 'lane:x', '--as', 'controller');
  assert.deepEqual([links().ev, links().data.links], ['unlink', ['lane:b/x']]);
  assert.throws(() => norn(s, 'road', 'unlink', id, 'lane:x', '--as', 'controller'), new RegExp(`lane:x is not linked to ${id}`));
});

test('norn road add on home b stores --links lane:b/x as lane:x (the form norn road link stores)', () => {
  const { s, theme } = homeDir();
  norn(s, 'road', 'add', '--title', 'I', '--theme', theme, '--links', 'lane:b/x', '--as', 'controller');
  assert.deepEqual(readEvents(recordsFile(s, 'item')).filter(e => e.ev === 'create' && e.data.kind === 'item').map(e => e.data.links), [['lane:x']]);
});

// the link was stored as typed, lane:foo: on an item of home a that is a's lane foo, as soon as home a has taken the change over
test("norn rec add lane --item on an item of another home stores this home's lane with its home, as norn road link does", () => {
  const { s } = homeDir(), a = mkTmp('rml-a-'), to = path.join(s, 'homes', 'a'), W = data => record(a, { kind: 'item', ev: 'create', by: 'controller', data }, { views: false }).id;
  fs.writeFileSync(path.join(a, 'home.json'), JSON.stringify({ id: 'a', bare_home: 'a' }));
  const parent = W({ title: 'T', kind: 'theme', links: [] }), [one, two] = ['I', 'J'].map(title => W({ title, kind: 'item', parent, links: [] }));
  fs.mkdirSync(to, { recursive: true }); for (const f of ['home.json', 'roadmap.jsonl']) fs.copyFileSync(path.join(a, f), path.join(to, f));
  norn(s, 'rec', 'add', 'lane', '--name', 'foo', '--item', one, '--as', 'controller'); norn(s, 'road', 'link', two, 'lane:foo', '--as', 'controller');
  assert.deepEqual(readEvents(recordsFile(s, 'item')).filter(e => e.ev === 'link').map(e => [e.id, e.data.links]), [[one, ['lane:b/foo']], [two, ['lane:b/foo']]]);
});

test('laneFit: a run of lane x on an own item stored as lane:b/x fits (the lane is linked)', () => {
  const { s, theme } = homeDir();
  const id = record(s, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'I', kind: 'item', parent: theme, links: ['lane:b/x'] } }, { views: false }).id;
  assert.equal(id, 'RM-b-2');
  assert.equal(laneFit(s, id, 'x'), null);
  assert.deepEqual(laneFit(s, id, 'z'), { lanes: ['x'] }, 'another lane: the linked one named as this home types it');
  const helper = record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'cli', lane: 'helper', role: 'helper' } }, { views: false }).id;
  const read = record(s, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'J', kind: 'item', parent: theme, links: [`run:${helper}`] } }, { views: false }).id;
  assert.deepEqual(laneFit(s, read, 'z'), { lanes: [] }, 'only a read-only helper ran on it: no lane yet, so its first lane needs no why');
});
