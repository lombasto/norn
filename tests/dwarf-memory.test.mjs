// DWARVES S5 (DWARVES.md 1.4, 1.5): a dwarf's personal memory. A worker proposes a lesson (pending: no run reads it); the check-in's
// review accepts, promotes or rejects it (each a DEC; the owner overrides on the Memory sub-view); an accepted lesson is loaded at the
// next start of that dwarf where its `where` matches (any / project:<p> / lane:<p>/<l>), as a short block appended to the headless line
// (a prompt prefix on a harness with no system-prompt flag); promote opens the owner's question and the lesson leaves the memory once the
// doc edit lands; the 13th accepted lesson archives the oldest; Reset archives all as one snapshot and Restore brings it back; Fork hires
// a new dwarf with a copy of the memory, each lesson marked "from <name>". Claude's own auto memory stays off for workers.
// The pure plans on hand-made crew events; the CLI, the launch and the MCP tool on a temp state dir (the fake executor stands in).
// reads: engine/lib/lessons.mjs, engine/lib/crew.mjs, engine/bin/cmd/lanes.mjs, engine/lib/mcp.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { crewState, actPlan, stagePlan, undoPlan, withCrew } from '../engine/lib/crew.mjs';
import { lessonAdd, memoryBlock, withMemory, landedLessons, sinceLesson, FAULT_KINDS, MEMORY_CAP, LESSON_MAX } from '../engine/lib/lessons.mjs';
import { memoryOf, memoryEnv } from '../engine/lib/launchpolicy.mjs';
import claude from '../engine/lib/harness/claude.mjs';
import { startRun } from '../engine/lib/runs.mjs';
import { stopRun } from '../engine/lib/stop.mjs';
import { loadState, record, crewFile } from '../engine/lib/records.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NORN = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const norn = (args, env = {}) => {
  const r = spawnSync(process.execPath, [NORN, ...args], { encoding: 'utf8', windowsHide: true, env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_STATE: '', META_RUN_ID: '', META_NO_TICK: '1', ...env } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
test.after(() => cleanTmp());

// ---------- pure: crew events made by hand, each plan staged onto them (crew.mjs stagePlan: checked as it lands) ----------
let tick = 0;
const now = () => new Date(Date.parse('2026-12-01T00:00:00Z') + (tick++) * 1000);
const hired = (ids = ['brakdun']) => ids.map((id, i) => ({ v: 1, seq: i + 1, at: '2026-11-30T00:00:00Z', id, kind: 'dwarf', ev: 'hire', by: 'launcher', data: { name: `${id[0].toUpperCase()}${id.slice(1)} Stonebeard` } }));
const step = (evs, plan, by = 'checkin', dec = null) => [...evs, ...stagePlan(evs, plan, by, now()).map(e => (dec ? { ...e, data: { ...e.data, dec } } : e))];
const D = (evs, id = 'brakdun') => crewState(evs).dwarves[id];
const add = (evs, text, where = 'any', from = 'RUN-1', id = 'brakdun') => step(evs, { id, evs: [lessonAdd(D(evs, id), { text, where, from })] }, 'worker');
const rule = (evs, verb, n, o = {}, by = 'checkin', dec = null, id = 'brakdun') => step(evs, actPlan(crewState(evs), id, 'lesson', { lesson: { verb, n, ...o } }), by, dec);
const lesson = (evs, n, id = 'brakdun') => D(evs, id).memory.lessons.find(l => l.n === n);
const HERE_RUN = { project: 'norn', lane: 'dwarves' };

test('a proposed lesson is pending and no run reads it; a lesson is one line of at most 200 characters, its where one of three forms', () => {
  const evs = add(hired(), 'run one test file with norn tests run, never node --test tests/', 'lane:norn/dwarves');
  const l = lesson(evs, 1);
  assert.equal(l.state, 'pending'); assert.equal(l.from, 'RUN-1'); assert.equal(l.where, 'lane:norn/dwarves');
  assert.equal(memoryBlock(D(evs), HERE_RUN), '', 'no run reads a pending lesson');
  assert.equal(LESSON_MAX, 200);
  assert.throws(() => add(evs, 'x'.repeat(201)), /200/);
  assert.throws(() => add(evs, 'two\nlines'), /one line/);
  assert.throws(() => add(evs, 'fine', 'lane:norn'), /where/);
  assert.throws(() => add(evs, '   '), /text/);
});

test('an accepted lesson is loaded at the next start of its dwarf only where its where matches, as a block appended to the headless line', () => {
  let evs = hired();
  for (const [t, w] of [['A: any lesson', 'any'], ['B: a norn lesson', 'project:norn'], ['C: a dwarves-lane lesson', 'lane:norn/dwarves'], ['D: another lane', 'lane:norn/other']]) evs = add(evs, t, w);
  for (const n of [1, 2, 3, 4]) evs = rule(evs, 'accept', n, { why: 'concrete and checkable' });
  const l = lesson(evs, 2);
  assert.equal(l.state, 'accepted'); assert.equal(l.by, 'checkin'); assert.ok(l.at, 'when it was accepted');
  const here = memoryBlock(D(evs), HERE_RUN);
  for (const t of ['A: any', 'B: a norn', 'C: a dwarves-lane']) assert.ok(here.includes(t), t);
  assert.ok(!here.includes('D: another lane'), 'a lane lesson stays on its lane');
  assert.match(here, /Brakdun Stonebeard/);
  const solve = memoryBlock(D(evs), { project: 'solve', lane: 'gen' });
  assert.ok(solve.includes('A: any') && !solve.includes('B: a norn') && !solve.includes('C: a dwarves'), 'another project reads the any lessons only');
  // the block rides the headless line (claude: --append-system-prompt), else the prompt's head
  assert.equal(withMemory({ headless: 'H' }, here, true).headless, `H\n\n${here}`);
  assert.equal(withMemory({}, here, true).headless, here);
  assert.equal(withMemory({ promptText: 'P' }, here, false).promptText, `${here}\n\nP`);
  const o = { headless: 'H' };
  assert.equal(withMemory(o, '', true), o, 'no lesson: the spec unchanged');
  assert.equal(claude.appendsSystem, true);
  const c = claude.command({ exe: 'claude', promptText: 'p', model: 'm', effort: 'e', session_id: 's', worktree: HERE, headless: withMemory({}, here, true).headless });
  assert.equal(c.args[c.args.indexOf('--append-system-prompt') + 1], here);
});

test('the block stays short: 12 lessons of 200 characters is about 600 tokens', () => {
  let evs = hired();
  for (let i = 0; i < MEMORY_CAP; i++) { evs = add(evs, `${i}`.padEnd(LESSON_MAX, 'x')); evs = rule(evs, 'accept', i + 1); }
  assert.ok(memoryBlock(D(evs), HERE_RUN).length <= 2700, 'about 600 tokens at 4 characters a token');
});

test('promote opens an owner question "add this line to <doc>"; the lesson stays loaded until the doc edit lands, then leaves the memory', () => {
  let evs = add(hired(), 'the dashboard tests use tests/helpers/dash-fixture.mjs', 'project:norn');
  assert.throws(() => actPlan(crewState(evs), 'brakdun', 'lesson', { lesson: { verb: 'promote', n: 1 } }), /--doc/);
  const plan = actPlan(crewState(evs), 'brakdun', 'lesson', { lesson: { verb: 'promote', n: 1, doc: 'docs/TESTING.md', why: 'a project fact' } });
  assert.match(plan.question.title, /add this line to docs\/TESTING\.md/);
  assert.ok(plan.question.body.includes('the dashboard tests use tests/helpers/dash-fixture.mjs'));
  evs = step(evs, plan);
  assert.equal(lesson(evs, 1).state, 'promoted'); assert.equal(lesson(evs, 1).doc, 'docs/TESTING.md');
  assert.ok(memoryBlock(D(evs), HERE_RUN).includes('dash-fixture'), 'loaded until the doc edit lands');
  const root = mkTmp('meta-mem-doc-');
  fs.mkdirSync(path.join(root, 'docs'));
  fs.writeFileSync(path.join(root, 'docs', 'TESTING.md'), '# Testing\n');
  assert.deepEqual(landedLessons(D(evs), root), []);
  fs.appendFileSync(path.join(root, 'docs', 'TESTING.md'), '- The dashboard tests use  tests/helpers/dash-fixture.mjs.\n');
  assert.deepEqual(landedLessons(D(evs), root), [1], 'the line is in the doc (case, spaces and a full stop aside)');
  evs = step(evs, { id: 'brakdun', evs: [['lesson', { act: 'land', n: 1, prev: 'promoted' }]] }, 'launcher');
  assert.equal(lesson(evs, 1).state, 'landed'); assert.equal(memoryBlock(D(evs), HERE_RUN), '');
  assert.equal(D(evs).memory.counts.docs, 1);
});

test('reject keeps the why; the owner overrides a ruling (accept a rejected lesson); Undo of a ruling puts it back', () => {
  let evs = add(hired(), 'be careful');
  assert.throws(() => rule(evs, 'reject', 1), /why/);
  evs = rule(evs, 'reject', 1, { why: 'not checkable' });
  assert.equal(lesson(evs, 1).state, 'rejected'); assert.equal(lesson(evs, 1).why, 'not checkable'); assert.equal(lesson(evs, 1).text, 'be careful');
  evs = rule(evs, 'accept', 1, {}, 'dashboard', 'DEC-7');
  assert.equal(lesson(evs, 1).state, 'accepted'); assert.equal(lesson(evs, 1).by, 'dashboard');
  evs = step(evs, undoPlan(crewState(evs), evs, 'DEC-7'), 'dashboard');
  assert.equal(lesson(evs, 1).state, 'rejected', 'the undo of the override');
  assert.deepEqual(D(evs).memory.counts, { accepted: 1, rejected: 1, docs: 0, archived: 0, pending: 0 });
});

// S5b: Edit on the Memory view - the owner changes the text, the where or the fault kind of a pending or loaded lesson (not its state)
const edit = (evs, n, o, dec = null) => step(evs, actPlan(crewState(evs), 'brakdun', 'lesson', { lesson: { verb: 'edit', n, ...o } }), 'dashboard', dec);
test('Edit: the text, where and fault kind of a pending or loaded lesson change, its ruling stays; the next block reads the new text; Undo puts the old back', () => {
  let evs = add(hired(), 'run tests one by one', 'lane:norn/dwarves');
  evs = edit(evs, 1, { text: 'run one test file with norn tests run', where: 'project:norn', fault: 'scope' });
  assert.deepEqual([lesson(evs, 1).text, lesson(evs, 1).where, lesson(evs, 1).fault, lesson(evs, 1).state], ['run one test file with norn tests run', 'project:norn', 'scope', 'pending'], 'a pending one stays pending');
  evs = rule(evs, 'accept', 1);
  const at = lesson(evs, 1).at;
  evs = edit(evs, 1, { text: 'run one test file with norn tests run, never node --test' }, 'DEC-9');
  assert.equal(lesson(evs, 1).state, 'accepted'); assert.equal(lesson(evs, 1).at, at, 'an edit is no ruling: the accept time stays'); assert.ok(lesson(evs, 1).edited);
  assert.ok(memoryBlock(D(evs), HERE_RUN).includes('never node --test'), 'the next start reads the new text');
  evs = step(evs, undoPlan(crewState(evs), evs, 'DEC-9'), 'dashboard');
  assert.equal(lesson(evs, 1).text, 'run one test file with norn tests run', 'Undo: the old text back'); assert.equal(lesson(evs, 1).fault, 'scope');
  evs = edit(evs, 1, { fault: '' });
  assert.equal(lesson(evs, 1).fault, null, 'an empty fault kind unties it');
  const plan = actPlan(crewState(evs), 'brakdun', 'lesson', { lesson: { verb: 'edit', n: 1, where: 'any' } });
  assert.match(plan.what, /^edit Brakdun Stonebeard's lesson brakdun#1/); assert.match(plan.what, /where project:norn -> any/);
  for (const [o, why] of [[{ text: 'x'.repeat(201) }, /200/], [{ text: 'a\nb' }, /one line/], [{ where: 'lane:norn' }, /where/], [{ fault: 'typo' }, /fault kind/], [{ text: lesson(evs, 1).text }, /nothing to change/]])
    assert.throws(() => edit(evs, 1, o), why);
  evs = rule(evs, 'drop', 1);
  assert.throws(() => edit(evs, 1, { text: 'new' }), /dropped; edit needs pending \| accepted \| promoted/, 'only a pending or loaded lesson is edited');
});

// S5b: "since this lesson: <n> repeats in <m> runs" (DWARVES 1.4) - a lesson tied to a fault kind against the dwarf's runs after its accept
test('since this lesson: the dwarf\'s runs started after the accept that recorded the fault, and how many hit it; no fault kind = no line', () => {
  assert.deepEqual(Object.keys(FAULT_KINDS), ['scope', 'red', 'slop', 'question']);
  const l = { n: 1, fault: 'scope', at: '2026-12-02T00:00:00Z', state: 'accepted' };
  const row = (at, o) => ({ at, refusals: 0, reds: 0, slop: { block: 0, warn: 0 }, questions: 0, ...o });
  const rows = [row('2026-12-01T00:00:00Z', { refusals: 4 }), row('2026-12-02T10:00:00Z', { refusals: 2 }), row('2026-12-03T10:00:00Z'), row('2026-12-04T10:00:00Z', { refusals: null })];
  assert.deepEqual(sinceLesson(l, rows), { fault: 'scope', repeats: 1, runs: 2 }, 'before the accept left out; a run that did not record it left out (never 0)');
  assert.deepEqual(sinceLesson({ ...l, fault: 'slop' }, [row('2026-12-03T00:00:00Z', { slop: { block: 1, warn: 0 } }), row('2026-12-03T01:00:00Z', { slop: null })]), { fault: 'slop', repeats: 1, runs: 1 });
  assert.equal(sinceLesson({ ...l, fault: null }, rows), null, 'no fault kind: no line');
  assert.equal(sinceLesson({ ...l, at: null, state: 'pending' }, rows), null, 'not accepted yet: no line');
});

test('the 13th accepted lesson archives the oldest: kept, not loaded, restorable', () => {
  let evs = hired();
  for (let i = 1; i <= MEMORY_CAP + 1; i++) evs = add(evs, `lesson ${i}`);
  for (let i = 1; i <= MEMORY_CAP; i++) evs = rule(evs, 'accept', i);
  const plan = actPlan(crewState(evs), 'brakdun', 'lesson', { lesson: { verb: 'accept', n: 13 } });
  assert.deepEqual(plan.evs.map(([, x]) => [x.act, x.n]), [['accept', 13], ['archive', 1]]);
  evs = step(evs, plan);
  assert.equal(lesson(evs, 1).state, 'archived'); assert.equal(lesson(evs, 1).text, 'lesson 1');
  const block = memoryBlock(D(evs), HERE_RUN);
  assert.ok(!block.includes('lesson 1\n') && !block.endsWith('lesson 1') && block.includes('lesson 13'));
  assert.equal(block.split('\n').filter(l => l.startsWith('- ')).length, MEMORY_CAP);
  evs = rule(evs, 'restore', 1);
  assert.equal(lesson(evs, 1).state, 'accepted'); assert.equal(lesson(evs, 2).state, 'archived', 'the restore archives the then-oldest');
});

test('Reset archives every accepted lesson as one snapshot (pending ones rejected "memory reset"); Restore brings it back; Undo of Reset is Restore', () => {
  let evs = hired();
  for (const t of ['one', 'two', 'three', 'four']) evs = add(evs, t);
  for (const n of [1, 2, 3]) evs = rule(evs, 'accept', n);
  const reset = actPlan(crewState(evs), 'brakdun', 'reset', {});
  evs = step(evs, reset, 'dashboard', 'DEC-1');
  const m = D(evs).memory;
  assert.deepEqual(m.lessons.map(l => l.state), ['archived', 'archived', 'archived', 'rejected']);
  assert.equal(lesson(evs, 4).why, 'memory reset');
  assert.equal(m.snapshots.length, 1); assert.deepEqual(m.snapshots[0].ns, [1, 2, 3]); assert.equal(m.snapshots[0].restored, false);
  assert.equal(memoryBlock(D(evs), HERE_RUN), '', 'the next run starts with none');
  assert.throws(() => actPlan(crewState(evs), 'brakdun', 'reset', {}), /no lesson/);
  evs = step(evs, actPlan(crewState(evs), 'brakdun', 'restore', {}), 'dashboard', 'DEC-2');
  assert.deepEqual(D(evs).memory.lessons.map(l => l.state), ['accepted', 'accepted', 'accepted', 'rejected']);
  assert.equal(D(evs).memory.snapshots[0].restored, true);
  assert.throws(() => actPlan(crewState(evs), 'brakdun', 'restore', {}), /no snapshot/);
  evs = step(evs, actPlan(crewState(evs), 'brakdun', 'reset', {}), 'dashboard', 'DEC-3');
  evs = step(evs, undoPlan(crewState(evs), evs, 'DEC-3'), 'dashboard');
  assert.deepEqual(D(evs).memory.lessons.slice(0, 3).map(l => l.state), ['accepted', 'accepted', 'accepted'], 'the undo of a reset restores it');
});

test('Fork hires a new dwarf with a copy of the memory (each lesson marked "from <name>") and its own look; Undo retires the fork', () => {
  let evs = hired();
  for (const t of ['kept one', 'kept two', 'still pending']) evs = add(evs, t, 'project:norn', 'RUN-5');
  evs = rule(evs, 'accept', 1); evs = rule(evs, 'accept', 2);
  const plan = actPlan(crewState(evs), 'brakdun', 'fork', { fork: { id: 'oddal-ironfist', name: 'Oddal Ironfist' } });
  assert.match(plan.what, /fork Brakdun Stonebeard/); assert.match(plan.what, /Oddal Ironfist/);
  evs = step(evs, plan, 'dashboard', 'DEC-4');
  const f = D(evs, 'oddal-ironfist');
  assert.equal(f.state, 'active'); assert.equal(f.of, 'brakdun'); assert.ok(f.look?.config, 'a look of its own');
  assert.notDeepEqual(f.look.config, D(evs).look?.config ?? null);
  assert.deepEqual(f.memory.lessons.map(l => [l.text, l.state, l.of, l.from, l.by]), [['kept one', 'accepted', 'Brakdun Stonebeard', 'RUN-5', 'checkin'], ['kept two', 'accepted', 'Brakdun Stonebeard', 'RUN-5', 'checkin']]);
  assert.ok(memoryBlock(f, HERE_RUN).includes('kept one'));
  assert.equal(lesson(evs, 3).state, 'pending', 'the original keeps its own');
  evs = step(evs, undoPlan(crewState(evs), evs, 'DEC-4'), 'dashboard');
  assert.equal(D(evs, 'oddal-ironfist').state, 'retired');
});

test('S4b Fork copies the config (role limit, override, prompt additions): the apprentice starts as the experiment\'s copy', () => {
  let evs = step(hired(), actPlan(crewState(hired()), 'brakdun', 'config', { config: { roles: ['implementer'], model: 'opus', effort: 'high', prompt: 'Say what you checked.' } }), 'owner', 'DEC-1');
  assert.deepEqual(D(evs).config, { roles: ['implementer'], model: 'opus', harness: 'claude', effort: 'high', prompt: 'Say what you checked.' });
  const plan = actPlan(crewState(evs), 'brakdun', 'fork', { fork: { id: 'oddal-ironfist', name: 'Oddal Ironfist' } });
  assert.match(plan.what, /and its config/);
  evs = step(evs, plan, 'owner', 'DEC-2');
  assert.deepEqual(D(evs, 'oddal-ironfist').config, D(evs).config);
  assert.equal(D(evs, 'oddal-ironfist').prev_config, null, 'a fresh config: no Restore before its own first change');
  // the copy changes on its own; the original keeps its config; Undo of a config is the config before it
  evs = step(evs, actPlan(crewState(evs), 'oddal-ironfist', 'config', { config: { ...D(evs, 'oddal-ironfist').config, effort: 'low' } }), 'owner', 'DEC-3');
  assert.equal(D(evs, 'oddal-ironfist').config.effort, 'low'); assert.equal(D(evs).config.effort, 'high');
  evs = step(evs, undoPlan(crewState(evs), evs, 'DEC-3'), 'owner');
  assert.equal(D(evs, 'oddal-ironfist').config.effort, 'high');
  assert.equal(actPlan(crewState(hired()), 'brakdun', 'fork', { fork: { id: 'oddal-ironfist', name: 'Oddal Ironfist' } }).evs.some(([ev]) => ev === 'config'), false, 'no config: none copied');
});

test('Claude\'s own auto memory stays off for workers (the dwarf\'s memory is Norn\'s, reviewed and scoped)', () => {
  assert.equal(memoryOf(undefined, 'worker'), 'off');
  assert.equal(memoryEnv({}, memoryOf(undefined, 'worker')).CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
});

// ---------- the CLI, the launch and the MCP tool on a temp state dir ----------
function sandbox() {
  const t = mkTmp('meta-mem-'), state = path.join(t, 'state', 'demo'), locks = path.join(t, 'state', 'locks');
  for (const d of [state, locks]) fs.mkdirSync(d, { recursive: true });
  record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'demo' } });
  const id = withCrew(state, c => c.hire(), { home: 'mem' });
  const run = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', lane: 'demo', dwarf: id } }).id;
  return { t, state, locks, id, run, dwarf: () => crewState(fs.readFileSync(crewFile(state), 'utf8').trim().split('\n').map(l => JSON.parse(l))).dwarves[id] };
}

test('norn dwarf lesson: a worker proposes (pending), the check-in lists and accepts (a DEC) with policy.crew.memory off; the next start of that dwarf reads it only once it is on', async () => {
  const s = sandbox();
  const p = norn(['dwarf', 'lesson', 'run the syntax check before the tests', '--where', 'lane'], { META_RUN_ID: s.run, META_STATE: s.state });
  assert.equal(p.code, 0, p.err); assert.match(p.out, new RegExp(`${s.id}#1 pending`));
  assert.equal(s.dwarf().memory.lessons[0].where, 'lane:demo/demo');
  assert.equal(norn(['dwarf', 'lesson', 'x', '--where', 'lane'], { META_STATE: s.state }).code, 2, 'no run of its own: refused');
  assert.equal(norn(['dwarf', 'lesson', 'x', '--where', 'everywhere'], { META_RUN_ID: s.run, META_STATE: s.state }).code, 2);
  const ls = norn(['dwarf', 'lesson', 'list', '--pending', '--run', s.run, '--state', s.state]);
  assert.equal(ls.code, 0, ls.err); assert.match(ls.out, new RegExp(`${s.id}#1 +pending +lane:demo/demo +${s.run}`));
  const a = norn(['dwarf', 'lesson', 'accept', `${s.id}#1`, '--why', 'concrete', '--state', s.state, '--as', 'checkin']);
  assert.equal(a.code, 0, a.err); assert.match(a.out, /^DEC-\S+: accept/);
  assert.equal(s.dwarf().memory.lessons[0].state, 'accepted'); assert.equal(s.dwarf().memory.lessons[0].by, 'checkin');
  const dec = loadState(s.state).items[a.out.split(':')[0]];
  assert.ok(dec.data.links.includes(`dwarf:${s.id}`));
  assert.equal(norn(['dwarf', 'lesson', 'reject', `${s.id}#1`, '--state', s.state, '--as', 'checkin']).code, 2, 'reject needs --why');
  // the next start of that dwarf on this lane: the fake harness has no system-prompt flag, so the block heads its prompt. The proposing
  // run ends first: left running (no heartbeat) it counts as live until staleMs, its dwarf busy, and the pick hires instead - a race
  // with the clock (the CLI calls above take under 3 s on a fast runner, over on Windows)
  record(s.state, { kind: 'run', ev: 'end', id: s.run, by: 'launcher', data: { exit: 0, outcome: 'done' } });
  const budget_file = path.join(s.t, 'budget.json'), brief = path.join(s.t, 'brief.md'), wt = path.join(s.t, 'wt');
  fs.writeFileSync(budget_file, JSON.stringify({ max_claude_workers: 8 })); fs.writeFileSync(brief, 'mode: done\n'); fs.mkdirSync(wt);
  // S5b: policy.crew.memory (default off) holds the load: the accepted lesson is not in the spec until the project turns it on
  const pf = path.join(s.t, 'project.json'), proj = memory => fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'demo', title: 'Demo', root: s.t.replace(/\\/g, '/'), policy: { crew: { memory } } }));
  const start = ctx_from => startRun({ state: s.state, locksDir: s.locks, executor: 'fake', lane: 'demo', worktree: wt, notes: path.join(s.t, 'NOTES.md'), hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, tick: null, brief, budget: { max_claude_workers: 8 }, budget_file, ctx_from });
  const specOf = r => JSON.parse(fs.readFileSync(path.join(s.state, 'runs', `${r.run}.spec.json`), 'utf8'));
  const stop = r => stopRun({ state: s.state, locksDir: s.locks, run: r.run, by: 'owner', intent: { kind: 'withdrawn' }, why: 'test over' });
  proj(false);
  for (const ctx_from of [undefined, pf]) {   // no project file, and one that says off
    const r = start(ctx_from);
    try {
      const d = loadState(s.state).items[r.run].data;
      assert.equal(d.dwarf, s.id, 'the dwarf that last worked the lane');
      assert.doesNotMatch(specOf(r).promptText ?? '', /Your memory/, 'switch off: no block in the spec');
      assert.deepEqual(d.dwarf_memory, { on: false }, 'the start says the switch held the load');
    } finally { stop(r); }
  }
  proj(true);
  const r = start(pf);
  try {
    const spec = specOf(r), d = loadState(s.state).items[r.run].data;
    assert.equal(d.dwarf, s.id);
    assert.match(spec.promptText, /^Your memory/); assert.ok(spec.promptText.includes('run the syntax check before the tests'), 'switch on: the accepted lesson is loaded');
    assert.deepEqual(d.dwarf_memory, { on: true, lessons: 1, chars: memoryBlock(s.dwarf(), { project: 'demo', lane: 'demo' }).length });
  } finally { stop(r); }
});

test('norn crew fork / reset / restore: each a DEC; the fork carries the copied lessons', () => {
  const s = sandbox();
  norn(['dwarf', 'lesson', 'keep the diff small', '--where', 'any'], { META_RUN_ID: s.run, META_STATE: s.state });
  norn(['dwarf', 'lesson', 'accept', `${s.id}#1`, '--state', s.state, '--as', 'checkin']);
  const f = norn(['crew', 'fork', s.id, '--state', s.state, '--as', 'owner']);
  assert.equal(f.code, 0, f.err); assert.match(f.out, /^DEC-\S+: fork /);
  const kid = Object.values(crewState(fs.readFileSync(crewFile(s.state), 'utf8').trim().split('\n').map(l => JSON.parse(l))).dwarves).find(d => d.of === s.id);
  assert.ok(kid, 'the apprentice'); assert.equal(kid.memory.lessons[0].of, s.dwarf().name);
  const r = norn(['crew', 'reset', s.id, '--state', s.state, '--as', 'owner']);
  assert.equal(r.code, 0, r.err); assert.equal(s.dwarf().memory.lessons[0].state, 'archived');
  const b = norn(['crew', 'restore', s.id, '--state', s.state, '--as', 'owner']);
  assert.equal(b.code, 0, b.err); assert.equal(s.dwarf().memory.lessons[0].state, 'accepted');
});

// a few JSON-RPC lines to `norn mcp` (worker profile) and the answers by id
function mcp(args, env, msgs) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [NORN, 'mcp', ...args], { env: { ...process.env, META_ROLE: '', META_PROJECT: '', META_NO_TICK: '1', ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let buf = ''; const got = {}, want = msgs.filter(m => m.id !== undefined).length;
    const t = setTimeout(() => { p.kill(); reject(new Error(`mcp: no answer (${buf})`)); }, 30000);
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l.trim()) continue; const m = JSON.parse(l); if (m.id !== undefined) got[m.id] = m; }
      if (Object.keys(got).length >= want) { clearTimeout(t); p.stdin.end(); p.kill(); resolve(got); } });
    for (const m of msgs) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  });
}

test('the MCP tool norn_dwarf_lesson: offered to a worker run with a dwarf, it proposes a pending lesson', async () => {
  const s = sandbox();
  const init = { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } };
  const got = await mcp(['--state', s.state, '--profile', 'worker'], { META_RUN_ID: s.run, META_STATE: s.state }, [init, { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' }, { id: 3, method: 'tools/call', params: { name: 'norn_dwarf_lesson', arguments: { text: 'read by line range', where: 'project' } } }]);
  assert.ok(got[2].result.tools.some(t => t.name === 'norn_dwarf_lesson'));
  assert.ok(!got[3].result.isError, JSON.stringify(got[3]));
  assert.deepEqual(s.dwarf().memory.lessons.map(l => [l.text, l.state, l.where, l.from]), [['read by line range', 'pending', 'project:demo', s.run]]);
});
