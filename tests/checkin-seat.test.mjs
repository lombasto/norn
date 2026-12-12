// RM-b-106 S6 (any-controller, PLAN 3.3): the scheduled check-in walks Settings › Controller executors. The first member that can run a
// check-in (a built-in, headless, with a write mode; its program found) and can run now (the limit gate, then the login gate) takes the
// seat; the members after it that pass the same checks ride in the spec (seats_left). A gate that closes every member is a skip, a list
// with no member that could ever run is an error. Temp state only; every member but Claude Code is proven with the fake (no vendor CLI).
// reads: engine/lib/supervisor.mjs, engine/bin/fake-executor.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from '../engine/lib/tick.mjs';   // a namespace: each test reds on its own while the walk is missing
import { BUILTIN } from '../engine/lib/executors.mjs';
import { markAuthDown, readAuth, authFile } from '../engine/lib/authguard.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), fwd = p => p.replace(/\\/g, '/');
const MACHINE = { claude: { exe: 'claude.exe' }, codex: { exe: 'codex.exe' }, agy: { exe: 'agy.exe' } };
const B = { checkin_model: 'claude-opus-5-5', checkin_effort: 'high', checkin_minor_model: 'claude-sonnet-5-5', checkin_minor_effort: 'low' };
const noProbe = () => assert.fail('the login probe ran for a member that is not about to run');
function sandbox(executors) {
  const t = mkTmp('meta-ckseat-'), state = path.join(t, 'state', 'demo');
  fs.mkdirSync(state, { recursive: true });
  const p = { name: 'demo', root: t, file: path.join(t, 'project.json'), state, ledger: path.join(t, 'ledger', 'progress.md'), briefs_dir: path.join(t, 'briefs'), checkin: { cwd: t }, ...(executors ? { executors } : {}) };
  const walk = (list, o = {}) => T.checkinWalk({ B: { ...B, ...(list ? { controller_executors: list } : {}) }, machine: MACHINE, p, state, probe: noProbe, ...o });
  return { t, state, p, walk };
}
// the limit gate: an ended run of `executor` out of quota until an hour from now (the record the supervisor writes on a limit exit)
const limitShut = (state, executor) => {
  const s = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'codex', executor, lane: 'x' } });
  record(state, { kind: 'run', ev: 'end', id: s.id, by: 'launcher', data: { exit: 1, outcome: 'limit', reset: new Date(Date.now() + 3600e3).toISOString(), limit_line: 'try again later' } });
};
// the login gate: down 11 min ago; its next probe an hour away (no probe) or already due
const loginDown = (state, harness, due = false) => {
  markAuthDown(state, { harness, line: 'Failed to authenticate', run: 'RUN-0', now: Date.now() - 11 * 60000 });
  const e = readAuth(state); e[harness].next_probe = new Date(Date.now() + (due ? -60e3 : 3600e3)).toISOString(); fs.writeFileSync(authFile(state), JSON.stringify(e));
};

test('S6 (a) the default list: Claude Code with the rows\' model and effort (the minor ones on a minor tick), nothing left, nothing passed over', () => {
  const { walk } = sandbox();
  const w = walk();
  assert.equal(w.seat.executor, 'claude'); assert.equal(w.seat.exe, 'claude.exe'); assert.equal(w.seat.model, 'claude-opus-5-5'); assert.equal(w.seat.effort, 'high');
  assert.equal(w.seat.mcp, undefined); assert.equal(w.seat.writable_roots, undefined);
  assert.deepEqual(w.left, []); assert.deepEqual(w.passed, []);
  const m = walk(undefined, { minor: true });
  assert.equal(m.seat.model, 'claude-sonnet-5-5'); assert.equal(m.seat.effort, 'low');
});

test('S6 (b) the list codex-sol, claude: codex-sol sits with its exe, model, the checkin MCP entry and three writable roots; Claude Code rides', () => {
  const { walk, p, state } = sandbox();
  const { seat, left, passed } = walk(['codex-sol', 'claude']);
  assert.equal(seat.executor, 'codex-sol'); assert.equal(seat.exe, 'codex.exe'); assert.equal(seat.model, BUILTIN['codex-sol'].model); assert.equal(seat.effort, 'high');
  assert.equal(seat.mcp.name, 'norn'); assert.deepEqual(seat.mcp.args.slice(-4), ['--project', fwd(p.file), '--profile', 'checkin']);
  assert.deepEqual(seat.writable_roots, [path.dirname(state), path.dirname(p.ledger), p.briefs_dir].map(fwd));
  assert.equal(left.length, 1); assert.equal(left[0].executor, 'claude'); assert.equal(left[0].model, 'claude-opus-5-5'); assert.equal(left[0].mcp, undefined);
  assert.deepEqual(passed, []);
});

test('S6 (c) the first member closed by the limit gate: the second sits; passed holds the first with the gate\'s words', () => {
  const { walk, state } = sandbox();
  limitShut(state, 'codex-sol');
  const w = walk(['codex-sol', 'claude']);
  assert.equal(w.seat.executor, 'claude'); assert.deepEqual(w.left, []);
  assert.equal(w.passed.length, 1); assert.equal(w.passed[0].name, 'codex-sol'); assert.match(w.passed[0].why, /^limit: .*out of quota until/);
});

test('S6 (d) the first member\'s login down: the second sits; the probe runs only for the member about to run', () => {
  const { walk, state } = sandbox();
  loginDown(state, 'claude'); loginDown(state, 'agy', true);   // agy's probe is due, but it only rides: it is read dry
  const w = walk(['claude', 'codex-sol', 'agy']);
  assert.equal(w.seat.executor, 'codex-sol'); assert.deepEqual(w.left, [], 'agy is closed: it does not ride');
  assert.equal(w.passed.length, 1); assert.equal(w.passed[0].name, 'claude'); assert.match(w.passed[0].why, /^auth: claude login down/);
  const asked = [], b = sandbox();
  loginDown(b.state, 'codex', true);
  const s = b.walk(['codex-sol', 'claude'], { probe: spec => { asked.push(spec.executor); return true; } });
  assert.equal(s.seat.executor, 'codex-sol', 'its probe passed: it takes the canary and starts'); assert.deepEqual(asked, ['codex-sol']);
});

test('S6 (e) an unknown member, fake, a project\'s own executor and one with no executable are each passed over with their own reason', () => {
  const { walk } = sandbox({ mine: { type: 'cli', exe: 'mine.exe' } });
  const w = walk(['nope', 'fake', 'mine', 'codex-astra', 'claude'], { machine: { claude: MACHINE.claude } });
  assert.equal(w.seat.executor, 'claude');
  const why = Object.fromEntries(w.passed.map(x => [x.name, x.why]));
  assert.deepEqual(Object.keys(why), ['nope', 'fake', 'mine', 'codex-astra']);
  assert.match(why.nope, /unknown executor/); assert.match(why.fake, /cannot run a check-in/); assert.match(why.mine, /not a check-in executor yet/); assert.match(why['codex-astra'], /no codex executable/);
});

test('S6 (f) every member closed by a gate: a skip with every reason; none that could ever run: an error (code 2) with every reason', () => {
  const { walk, state } = sandbox();
  limitShut(state, 'codex-sol'); loginDown(state, 'claude');
  const w = walk(['codex-sol', 'claude']);
  assert.equal(w.error, undefined); assert.match(w.skip, /codex-sol: limit: .*claude: auth: /);
  const e = walk(['nope', 'codex-sol'], { machine: { claude: MACHINE.claude } });
  assert.equal(e.skip, undefined); assert.match(e.error, /nope: unknown executor.*codex-sol: no codex executable/);
  const d = sandbox(), r = T.tick(dryTick(d, ['nope']));
  assert.equal(r.code, 2, r.msg); assert.match(r.msg, /nope: unknown executor/);
});

test('S6 (g) each member\'s env is its own entry\'s', () => {
  const { walk } = sandbox({ claude: { env: { ONLY_CLAUDE: '1' } }, 'codex-sol': { env: { ONLY_CODEX: '2' } } });
  const { seat, left } = walk(['codex-sol', 'claude']);
  assert.equal(seat.env.ONLY_CODEX, '2'); assert.equal(seat.env.ONLY_CLAUDE, undefined); assert.equal(seat.env.META_ROLE, 'checkin');
  assert.equal(left[0].env.ONLY_CLAUDE, '1'); assert.equal(left[0].env.ONLY_CODEX, undefined); assert.equal(left[0].env.META_ROLE, 'checkin');
});

function dryTick(d, list) {
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^\uFEFF/, ''));
  return { project: d.p, machine: { claude: { exe: 'x', projects_dir: path.join(d.t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString(), controller_executors: list },
    budgetFile: path.join(d.t, 'budget.json'), reason: 'test', dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 };
}
test('S6 (h) a dry tick on codex-sol, claude with codex-sol out of quota: one check-in on fake, no seats_left, the line names the member passed over', async () => {
  const d = sandbox();
  limitShut(d.state, 'codex-sol');
  const r = T.tick(dryTick(d, ['codex-sol', 'claude']));
  assert.equal(r.code, 0, r.msg); assert.match(r.msg, /check-in RUN-\d+ fake .*\(passed over codex-sol: limit: /);
  const runs = Object.values(loadState(d.state).items).filter(i => i.kind === 'run' && i.data.kind === 'checkin');
  assert.equal(runs.length, 1); assert.equal(runs[0].data.executor, 'fake');
  const spec = JSON.parse(fs.readFileSync(path.join(d.state, 'runs', runs[0].id + '.spec.json'), 'utf8'));   // written by tick() itself, before it returned
  assert.equal(spec.seats_left, undefined);
  for (const t0 = performance.now(); !settled(loadState(d.state).items[runs[0].id]);) { if (performance.now() - t0 > 60000) assert.fail('the check-in never ended'); await new Promise(z => setTimeout(z, 50)); }
});

test('S12 (k) a dry tick on codex-sol alone: one check-in on fake with codex-sol\'s model; its decision is stamped not judged', async () => {
  const d = sandbox(), ID = BUILTIN['codex-sol'].model;
  const r = T.tick(dryTick(d, ['codex-sol']));
  assert.equal(r.code, 0, r.msg);
  const runs = Object.values(loadState(d.state).items).filter(i => i.kind === 'run' && i.data.kind === 'checkin');
  assert.equal(runs.length, 1); assert.equal(runs[0].data.executor, 'fake'); assert.equal(runs[0].data.model, ID);
  const dec = record(d.state, { kind: 'decision', ev: 'create', by: 'checkin', data: { lane: 'gen', question: 'q', choice: 'c', why: 'w', cost: '', source: 's' } }, { run: runs[0].id });
  assert.deepEqual(loadState(d.state).items[dec.id].data.made_under, { executor: 'fake', model: ID, effort: runs[0].data.effort, judged: 'none' });
  for (const t0 = performance.now(); !settled(loadState(d.state).items[runs[0].id]);) { if (performance.now() - t0 > 60000) assert.fail('the check-in never ended'); await new Promise(z => setTimeout(z, 50)); }
});

test('S6 (i) a budget that still holds the old trial keys and no list: Claude Code sits, no error', () => {
  const { p, state } = sandbox(), old = 'checkin_' + 'executor';
  const w = T.checkinWalk({ B: { ...B, [old]: 'codex-sol', [old + '_trial']: true }, machine: MACHINE, p, state, probe: noProbe });
  assert.equal(w.error, undefined); assert.equal(w.seat.executor, 'claude'); assert.deepEqual(w.left, []); assert.deepEqual(w.passed, []);
});

// RM-b-106 S9: the machine `norn tick` builds when machine.json has no Claude entry (ops.mjs: a claude object with projects_dir alone)
test('S9 (q) no Claude Code on the machine: a dry tick on codex-sol runs one check-in on fake; the walk seats codex-sol, the default list errs', async () => {
  const d = sandbox(), machine = { codex: { exe: 'codex.exe' }, claude: { projects_dir: path.join(d.t, 'none') } };
  const r = T.tick({ ...dryTick(d, ['codex-sol']), machine });
  assert.equal(r.code, 0, r.msg);
  const runs = Object.values(loadState(d.state).items).filter(i => i.kind === 'run' && i.data.kind === 'checkin');
  assert.equal(runs.length, 1); assert.equal(runs[0].data.executor, 'fake');
  assert.equal(d.walk(['codex-sol'], { machine }).seat.executor, 'codex-sol');
  assert.match(d.walk(undefined, { machine }).error, /claude: no claude executable/);
  for (const t0 = performance.now(); !settled(loadState(d.state).items[runs[0].id]);) { if (performance.now() - t0 > 60000) assert.fail('the check-in never ended'); await new Promise(z => setTimeout(z, 50)); }
});
