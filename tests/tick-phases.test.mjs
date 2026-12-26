// tick-speed S1: the tick's phase timings - one tick.log line per tick (`phases total=ms <phase>=ms ...`), a full pass and a lock-held exit
// alike, so the next slow phase is visible. Temp dirs only; the fake executor stands in for claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadState, record } from '../engine/lib/records.mjs';
import { writeGuarded } from '../engine/lib/views.mjs';
import { tick, phaseClock, writeController, CAN_WAIT } from '../engine/lib/tick.mjs';
import { bootText, BOOT_TOKENS } from '../engine/lib/mcp.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('phaseClock: each lap adds the time since the last lap to its phase; the line leaves 0 ms phases out', () => {
  let t = 1000; const ph = phaseClock(() => t);
  t += 40; ph.lap('fill'); ph.lap('lock'); t += 5; ph.lap('claims'); t += 7; ph.lap('fill');
  assert.deepEqual(ph.ms, { fill: 47, lock: 0, claims: 5 });
  t += 3;
  assert.equal(ph.line(), 'phases total=55 fill=47 claims=5');
});

test('a tick writes one phase line to tick.log: a full pass and a lock-held exit', async () => {
  const t = mkTmp('meta-tickphases-'), state = path.join(t, 'state', 'demo'), root = path.join(t, 'root');
  for (const d of [state, root]) fs.mkdirSync(d, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^﻿/, ''));
  const base = { project: { name: 'demo', root, state, ledger: path.join(t, 'progress.md'), briefs_dir: t, checkin: { cwd: root } },
    machine: { claude: { exe: 'x', projects_dir: path.join(t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString() },
    budgetFile: path.join(t, 'budget.json'), dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 };
  const phaseLines = () => fs.readFileSync(path.join(state, 'tick.log'), 'utf8').split('\n').filter(l => / phases /.test(l));
  assert.equal(tick({ ...base, reason: 'schedule' }).code, 0);
  let lines = phaseLines();
  assert.equal(lines.length, 1, 'one line for the full pass');
  assert.match(lines[0], /^\S+ tick demo \(schedule\): phases total=\d+( [a-z]+=\d+)+$/);
  assert.match(lines[0], / status=\d+/, 'the full pass names its steps');
  const lockF = path.join(state, 'tick.lock');
  fs.writeFileSync(lockF, JSON.stringify({ pid: process.pid, host: os.hostname(), ts: new Date().toISOString(), start: 0, reason: 'schedule' }));
  assert.match(tick({ ...base, reason: 'exit' }).msg, /lock held/);
  lines = phaseLines();
  assert.equal(lines.length, 2, 'one line for the lock-held exit');
  assert.match(lines[1], /^\S+ tick demo \(exit\): phases total=\d+( [a-z]+=\d+)*$/);
  assert.doesNotMatch(lines[1], / status=/, 'the held exit ran no upkeep');
  fs.unlinkSync(lockF);
  for (const r of Object.values(loadState(state).items).filter(i => i.kind === 'run')) {   // the fake check-in the full pass started
    for (const t0 = performance.now(); !settled(loadState(state).items[r.id]) && performance.now() - t0 < 20000;) await sleep(50);
  }
});

// tool-wait S2: the daily speed reading is its own phase; a dry tick starts no `norn speed` unless o.spawnSpeed stands in for it
test('a dry tick starts no speed reading unless o.spawnSpeed; the speed phase is its own lap', async () => {
  const t = mkTmp('meta-tickspeed-'), state = path.join(t, 'state', 'demo'), root = path.join(t, 'root');
  for (const d of [state, root]) fs.mkdirSync(d, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^\uFEFF/, ''));
  const base = { project: { name: 'demo', root, state, ledger: path.join(t, 'progress.md'), briefs_dir: t, checkin: { cwd: root } },
    machine: { claude: { exe: 'x', projects_dir: path.join(t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString() },
    budgetFile: path.join(t, 'budget.json'), dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 };
  const mark = path.join(t, 'state', 'speed-reading.started');
  assert.equal(tick({ ...base, reason: 'schedule' }).code, 0);
  assert.ok(!fs.existsSync(mark), 'a dry tick: no speed child, no mark');
  const calls = [];
  assert.equal(tick({ ...base, reason: 'schedule', spawnSpeed: (exe, args) => { calls.push(args); return { pid: 7 }; } }).code, 0);
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].slice(1), ['speed', '--hours', '168']);
  assert.match(fs.readFileSync(path.join(state, 'tick.log'), 'utf8'), /speed reading: started pid 7/);
  for (const r of Object.values(loadState(state).items).filter(i => i.kind === 'run')) {   // the fake check-ins the passes started
    for (const t0 = performance.now(); !settled(loadState(state).items[r.id]) && performance.now() - t0 < 20000;) await sleep(50);
  }
});

// usage-context S6: the tick keeps <state>/CONTROLLER.rendered.md current beside CHECKIN.rendered.md; an unchanged text is not rewritten
test('the tick rewrites the controller file when the digest changed', async () => {
  const t = mkTmp('meta-tickctl-'), state = path.join(t, 'state', 'demo'), root = path.join(t, 'root');
  for (const d of [state, root]) fs.mkdirSync(d, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^\uFEFF/, ''));
  const p = { name: 'demo', root, state, ledger: path.join(t, 'progress.md'), briefs_dir: t, checkin: { cwd: root } };
  const base = { project: p, machine: { claude: { exe: 'x', projects_dir: path.join(t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString() },
    budgetFile: path.join(t, 'budget.json'), dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200, boot: bootText };
  const f = path.join(state, 'CONTROLLER.rendered.md');
  assert.equal(tick({ ...base, reason: 'schedule' }).code, 0);
  assert.match(fs.readFileSync(f, 'utf8'), /^# NORN CONTROLLER - you steer the demo project[\s\S]*## State digest[\s\S]*Questions \(0\)/);
  for (const r of Object.values(loadState(state).items).filter(i => i.kind === 'run')) {   // the fake check-in: its end changes last_checkin
    for (const t0 = performance.now(); !settled(loadState(state).items[r.id]) && performance.now() - t0 < 20000;) await sleep(50);
  }
  assert.equal(writeController(state, p, bootText).written, true, 'the check-in ended: the text changed');
  assert.equal(writeController(state, p, bootText).written, false, 'nothing changed: the file is not rewritten');
  record(state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'which way', lane: 'gen' } });
  const w = writeController(state, p, bootText);
  assert.equal(w.written, true); assert.ok(w.tokens > 0 && w.tokens <= BOOT_TOKENS, `${w.tokens} tokens`);
  assert.match(fs.readFileSync(f, 'utf8'), /Questions \(1\)\n- Q-\S+ open .*which way/);
});

// savings S2 (RM-b-23): the tick stores the savings reading the Spend page reads - its own phase, at most once an hour (a dry tick only with o.savings)
test('a tick writes savings.json at most once an hour, timed as its own phase', async () => {
  const t = mkTmp('meta-ticksavings-'), state = path.join(t, 'state', 'demo'), root = path.join(t, 'root');
  for (const d of [state, root]) fs.mkdirSync(d, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^\uFEFF/, ''));
  const base = { project: { name: 'demo', root, state, ledger: path.join(t, 'progress.md'), briefs_dir: t, checkin: { cwd: root } },
    machine: { claude: { exe: 'x', projects_dir: path.join(t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString() },
    budgetFile: path.join(t, 'budget.json'), dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 };
  const f = path.join(state, 'savings.json'), T = Date.now(), at = ms => () => new Date(T + ms), stored = () => JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(tick({ ...base, reason: 'schedule' }).code, 0);
  assert.ok(!fs.existsSync(f), 'a dry tick: no replay unless o.savings');
  assert.equal(tick({ ...base, reason: 'schedule', savings: true, now: at(0) }).code, 0);
  assert.deepEqual([stored().now, stored().projects.map(p => p.project)], [new Date(T).toISOString(), ['demo']], 'the tick\'s project, read at the tick\'s clock');
  const log = () => fs.readFileSync(path.join(state, 'tick.log'), 'utf8').split('\n');
  assert.match(log().filter(l => / phases /.test(l)).at(-1), / savings=\d+/, 'its own phase in the tick\'s phase line');
  assert.equal(tick({ ...base, reason: 'schedule', savings: true, now: at(59 * 60e3) }).code, 0);
  assert.equal(stored().now, new Date(T).toISOString(), 'under an hour old: not read again');
  assert.equal(tick({ ...base, reason: 'schedule', savings: true, now: at(61 * 60e3) }).code, 0);
  assert.equal(stored().now, new Date(T + 61 * 60e3).toISOString(), 'an hour old: read again');
  assert.equal(log().filter(l => /: savings: /.test(l)).length, 2, 'one tick.log line per reading');
  for (const r of Object.values(loadState(state).items).filter(i => i.kind === 'run')) {   // the fake check-ins the passes started
    for (const t0 = performance.now(); !settled(loadState(state).items[r.id]) && performance.now() - t0 < 20000;) await sleep(50);
  }
});

// tick-limit S1 (RM-a-124): a tick that meets the lock names who holds it; past policy.tick.limit_min the phases that can wait one tick
// are skipped at the next phase border (one tick.log line names them, the phases line ends `late`), every other phase still runs
const limitBase = (prefix, policy) => {
  const t = mkTmp(prefix), state = path.join(t, 'state', 'demo'), root = path.join(t, 'root');
  for (const d of [state, root]) fs.mkdirSync(d, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^\uFEFF/, ''));
  return { state, base: { project: { name: 'demo', root, state, ledger: path.join(t, 'progress.md'), briefs_dir: t, checkin: { cwd: root }, ...(policy ? { policy } : {}) },
    machine: { claude: { exe: 'x', projects_dir: path.join(t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString() },
    budgetFile: path.join(t, 'budget.json'), dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 } };
};
const logOf = state => fs.readFileSync(path.join(state, 'tick.log'), 'utf8').split('\n').filter(Boolean);
const settle = async state => {   // the fake check-in a full pass started
  for (const r of Object.values(loadState(state).items).filter(i => i.kind === 'run')) {
    for (const t0 = performance.now(); !settled(loadState(state).items[r.id]) && performance.now() - t0 < 20000;) await sleep(50);
  }
};
const CAN_WAIT_ORDER = 'derelicts prs fix slop models tests speed code bench branches clean overlap deploy prq paths plans lanes collide fold savings prune';

// F45: a lap happens even when its job did not run. Trace the actual calls as well, including which side of the lock they ran on.
const FULL_PASS = 'pause growth fill remind lock lost orphans derelicts guard claims mergeq prs fix slop models tests speed code bench branches clean routine overlap latch deploy questions prq automerge asks paths plans lanes collide fold refill stuck status controller views rest savings prune notices';
const UPKEEP = 'derelicts mergeq slop models tests speed branches clean controller prune:unlocked';
for (const [mode, calls] of [['normal', UPKEEP], ['paused', ''], ['dry', 'mergeq speed controller'], ['skipped', 'mergeq controller'], ['failure', UPKEEP]]) {
  test(`maintenance trace: ${mode} pass`, t => {
    // Make even the shortest lap visible; the skipped pass crosses the limit before the first optional job.
    let ms = 0;
    t.mock.method(performance, 'now', () => ++ms);
    const { state, base } = limitBase('meta-ticktrace-', { tick: { limit_min: mode === 'skipped' ? 1 / 60000 : 0 } });
    const seen = [], has = name => fs.existsSync(path.join(state, name)), paused = mode === 'paused', dry = mode === 'dry';
    const trace = name => seen.push(has('tick.lock') ? name : `${name}:unlocked`);
    const spawn = (exe, args) => {
      trace(args[1]);
      if (mode === 'failure' && args[1] === 'models') throw new Error('no refresh');
      return { pid: 7 };
    };
    const pause = mode => fs.writeFileSync(path.join(state, 'PAUSED'), JSON.stringify({ mode }));
    if (paused) pause('all');
    const project = { ...base.project, file: path.join(base.project.root, 'project.json'), build_dirs: ['target'] };
    const r = tick({ ...base, project, reason: 'schedule', dry, code: false, gh: () => null,
      spawnMergeq: spawn, spawnSpeed: spawn, spawnModels: spawn, models: !dry,
      ...(!dry && { listProcs: () => { trace('derelicts'); return []; }, spawnFix: spawn, spawnSlop: spawn, spawnTests: spawn,
        spawnBench: spawn, spawnBranches: spawn, spawnClean: spawn, spawnDeploy: spawn,
        prune: { load: () => { trace('prune'); return { items: {} }; } } }),
      boot: () => { trace('controller'); pause('checkins'); return { text: 'controller' }; } });   // stop only the final check-in launch
    assert.equal(r.code, 0, r.msg);
    assert.equal(seen.join(' '), calls);
    const log = logOf(state), line = log.find(l => l.includes(' phases total='));
    assert.equal([...line.matchAll(/ (\w+)=\d+/g)].slice(1).map(m => m[1]).join(' '), paused ? 'rest savings prune notices' : FULL_PASS);
    assert.equal(has('STATUS.md'), !paused);
    assert.equal(has('tick.lock'), false);
    assert.equal(has('savings.json'), calls === UPKEEP);
    if (calls === UPKEEP) assert.ok(log.some(l => l.includes('tick demo: savings: stored')));
    if (mode === 'skipped') assert.ok(log.some(l => l.endsWith(`after orphans: skipped ${CAN_WAIT_ORDER}`)));
    if (mode === 'failure') assert.equal(log.filter(l => l.endsWith('tick demo (schedule): models refresh: no refresh')).length, 1);
  });
}

// "landed" was told when the PR opened, and nothing at the merge: the pass that records a merge hands its caller the notice (ops.mjs sends it), once
test('a pass that records a merge hands on one notice of it, the next pass none', () => {
  const { state, base } = limitBase('meta-tickmerged-'), url = 'https://github.com/o/r/pull/7', tip = 'a'.repeat(40);
  fs.writeFileSync(path.join(state, 'PAUSED'), JSON.stringify({ mode: 'checkins' }));   // no check-in at the end of the pass
  const rec = e => record(state, e, { views: false });
  rec({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } });
  const run = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', lane: 'x', stage: 'S1', executor: 'fake', model: 'm' } }).id;
  rec({ kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', head: tip } });
  const dlv = rec({ kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: base.project.root, branch: 'norn/x', tip, lane: 'x', run } }).id;
  rec({ kind: 'deliverable', ev: 'pr', id: dlv, by: 'launcher', data: { url, number: 7 } });
  let answer = { state: 'OPEN', headRefOid: tip };
  const pass = () => tick({ ...base, project: { ...base.project, policy: { pr: { auto_merge: false } } }, dry: false, reason: 'schedule', code: false, models: false, savings: false, mergeq: false, fix: false, slop: false, overlap: false, listProcs: () => [],
    spawnSpeed: () => ({ pid: 7 }), spawnBranches: () => ({ pid: 7 }), gh: () => ({ code: 0, out: JSON.stringify(answer), err: '' }) });
  assert.equal(pass().merge_notices, undefined, 'its PR is open: nothing is on main');
  answer = { state: 'MERGED', headRefOid: tip, mergedAt: new Date().toISOString(), mergeCommit: { oid: 'b'.repeat(40) } };
  fs.rmSync(path.join(state, 'deliverables-pr.json'), { force: true });   // the kept answer is younger than ten minutes: not asked again before
  assert.deepEqual(pass().merge_notices, [{ title: 'PR #7 merged: lane x, S1', body: `${dlv} is on main: ${url}` }]);
  assert.equal(pass().merge_notices, undefined, 'told once');
});

// three ticks of December 2026 ended at a refused STATUS.md: the lock stayed, the projects after it were not looked at
test('a STATUS.md that refuses the write is said in tick.log: the pass goes on without a check-in, its lock is let go, and the next pass writes it', () => {
  const { state, base } = limitBase('meta-tickrefused-'), out = path.join(state, 'STATUS.md');
  fs.mkdirSync(path.join(out, 'x'), { recursive: true });   // a folder of that name: the rename is refused on every system
  const r = tick({ ...base, reason: 'schedule', boot: bootText });
  assert.equal(r.code, 1); assert.match(r.msg, /^tick demo \(schedule\): the status was not written \(tick\.log says why\) - no check-in/);
  assert.equal(logOf(state).filter(l => / tick demo \(schedule\): status: E/.test(l)).length, 1);
  assert.ok(fs.existsSync(path.join(state, 'CONTROLLER.rendered.md')), 'the steps after it ran');
  assert.ok(!fs.existsSync(path.join(state, 'tick.lock')), 'the lock is let go');
  assert.deepEqual(Object.values(loadState(state).items).filter(i => i.kind === 'run'), [], 'no check-in on an old status');
  assert.deepEqual(fs.readdirSync(state).filter(f => f.endsWith('.tmp')), [], 'no half file left');
  fs.rmSync(out, { recursive: true });
  fs.writeFileSync(path.join(state, 'PAUSED'), JSON.stringify({ mode: 'checkins' }));
  assert.equal(tick({ ...base, reason: 'schedule' }).code, 0); assert.ok(fs.statSync(out).isFile());
});

// 23 December: DIRECTIVES.md called 145 orders active while STATUS.md said 115, and ROADMAP.md called a shipped item "building": the rule had changed, no record since
test('a pass writes a generated view again when its words changed and no record did; the same words and a hand edit are left alone', () => {
  const { state, base } = limitBase('meta-tickviews-'), V = f => path.join(state, 'views', f), read = f => fs.readFileSync(V(f), 'utf8');
  const files = ['DIRECTIVES.md', 'DECISIONS-LOG.md', 'OWNER-QUESTIONS.md', 'ROADMAP.md'], at = () => files.map(f => fs.statSync(V(f)).mtimeMs), pass = () => assert.equal(tick({ ...base, reason: 'schedule' }).code, 0);
  const add = (kind, data) => record(state, { kind, ev: 'create', by: 'controller', data }, { views: false }).id;
  record(state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'small commits', via: 'chat' } }, { views: false });
  add('item', { title: 'Alpha work', kind: 'item', parent: add('item', { title: 'Core', kind: 'theme' }) });
  for (const f of files) writeGuarded(V(f === 'ROADMAP.md' ? 'roadmap-hashes.json' : 'hashes.json'), V(f), 'as last week\'s engine wrote it\n');
  fs.writeFileSync(path.join(state, 'PAUSED'), JSON.stringify({ mode: 'checkins' }));   // no check-in at the end of the pass
  pass();
  assert.match(read('DIRECTIVES.md'), /^## Active \(1\)\n\n- DIR-1 /m); assert.match(read('ROADMAP.md'), /^\| idea \| RM-2 Alpha work \|/m);
  for (const f of files) assert.doesNotMatch(read(f), /last week/, f);
  fs.appendFileSync(V('DIRECTIVES.md'), 'my note\n');
  const was = at(); pass();
  assert.deepEqual(at(), was); assert.match(read('DIRECTIVES.md'), /my note$/m);
  assert.deepEqual(logOf(state).filter(l => /: views: /.test(l)), [], 'the Inbox tells of a hand edit, not every pass');
});

test('a pass mends a record log that ends in half a line before anything reads it, and hands on one notice', () => {
  const { state, base } = limitBase('meta-tickmend-'), runs = path.join(state, 'runs.jsonl');
  fs.writeFileSync(path.join(state, 'PAUSED'), JSON.stringify({ mode: 'checkins' }));
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', lane: 'x' } });
  const whole = fs.readFileSync(runs, 'utf8');
  fs.appendFileSync(runs, '{"seq":2,"ki');
  const r = tick({ ...base, reason: 'schedule' });
  assert.equal(r.code, 0, r.msg); assert.ok(fs.readFileSync(runs, 'utf8').startsWith(whole)); assert.equal(fs.readFileSync(runs + '.torn', 'utf8'), '{"seq":2,"ki\n');
  assert.deepEqual(r.mended_notices.map(n => n.title), ['runs.jsonl ended in half a line']); assert.match(r.mended_notices[0].body, /12 bytes were cut off and kept in .*runs\.jsonl\.torn/);
  assert.ok(logOf(state).some(l => /: runs\.jsonl ended in half a line .*12 bytes cut off/.test(l)));
  assert.equal(tick({ ...base, reason: 'schedule' }).mended_notices, undefined, 'told once');
});

test("takeLock's held line names the holder's pid, reason and since when", () => {
  const { state, base } = limitBase('meta-ticklockwho-'), ts = new Date(Date.now() - 3 * 60000 - 5000).toISOString();
  fs.writeFileSync(path.join(state, 'tick.lock'), JSON.stringify({ pid: process.pid, host: os.hostname(), ts, start: 0, reason: 'schedule' }));
  const want = `lock held (0 min) - exit; holder pid ${process.pid} (schedule) since ${ts} (3 min ago)`;
  assert.equal(tick({ ...base, reason: 'exit' }).msg, `tick demo (exit): ${want}`);
  assert.ok(logOf(state).some(l => l.endsWith(`tick demo (exit): ${want}`)), 'the tick.log line names the holder too');
  fs.writeFileSync(path.join(state, 'tick.lock'), 'held');
  assert.match(tick({ ...base, reason: 'exit' }).msg, /: lock held \(0 min\) - exit; no holder record$/);
});

test('past the limit the phases on the table are skipped and one line names them', async () => {
  const { state, base } = limitBase('meta-ticklimit-', { tick: { limit_min: 1e-9 } }), calls = [];
  assert.equal(tick({ ...base, reason: 'schedule', spawnSpeed: (exe, args) => { calls.push(args); return { pid: 7 }; } }).code, 0);
  const over = logOf(state).filter(l => / over the limit /.test(l));
  assert.equal(over.length, 1, 'ONE line');
  assert.match(over[0], new RegExp(`tick demo \\(schedule\\): over the limit \\(0 min\\) after orphans: skipped ${CAN_WAIT_ORDER}$`));
  assert.equal(calls.length, 0, 'the speed reading waits a tick');
  assert.match(logOf(state).filter(l => / phases /.test(l)).at(-1), / late$/, 'the phases line ends late');
  await settle(state);
});

test('past the limit after routine: automerge still runs between skipped PR questions and lane walks', () => {
  let t = 0; const ph = phaseClock(() => t, 15 * 60e3);
  t += 18 * 60e3; ph.lap('routine');
  assert.equal(ph.skip('overlap'), true);
  assert.equal(ph.skip('deploy'), true);
  assert.equal(ph.skip('prq'), true);
  assert.equal(ph.skip('automerge'), false);
  assert.equal(ph.skip('paths'), true);
  assert.equal(ph.over(), 'over the limit (18 min) after routine: skipped overlap deploy prq paths');
});

test('a phase that is never skipped runs past the limit', async () => {
  const { state, base } = limitBase('meta-ticklimitrun-', { tick: { limit_min: 1e-9 } });
  assert.equal(tick({ ...base, reason: 'schedule', boot: bootText }).code, 0);
  assert.ok(fs.existsSync(path.join(state, 'STATUS.md')), 'the status is written');
  assert.ok(fs.existsSync(path.join(state, 'CONTROLLER.rendered.md')), 'the controller step ran');
  const line = logOf(state).filter(l => / phases /.test(l)).at(-1);
  assert.match(line, / status=\d+/); assert.match(line, / late$/);
  assert.doesNotMatch(line, / (lanes|paths|speed)=/);
  assert.ok(!fs.existsSync(path.join(state, 'tick.lock')), 'the lock is let go');
  await settle(state);
});

test('limit 0: nothing is skipped', async () => {
  const { state, base } = limitBase('meta-ticklimit0-', { tick: { limit_min: 0 } }), calls = [];
  assert.equal(tick({ ...base, reason: 'schedule', spawnSpeed: (exe, args) => { calls.push(args); return { pid: 7 }; } }).code, 0);
  assert.equal(calls.length, 1, 'the speed reading ran');
  assert.ok(!logOf(state).some(l => / over the limit /.test(l)));
  assert.doesNotMatch(logOf(state).filter(l => / phases /.test(l)).at(-1), / late$/);
  await settle(state);
});

test('a tick inside the limit writes no such line', async () => {
  const { state, base } = limitBase('meta-ticklimitin-'), calls = [];
  assert.equal(tick({ ...base, reason: 'schedule', spawnSpeed: (exe, args) => { calls.push(args); return { pid: 7 }; } }).code, 0);
  assert.equal(calls.length, 1, 'the default limit (15 min) skips nothing in a short tick');
  assert.ok(!logOf(state).some(l => / over the limit /.test(l)));
  assert.doesNotMatch(logOf(state).filter(l => / phases /.test(l)).at(-1), / late$/);
  await settle(state);
});

// tick-limit S2 (RM-a-124): the limit inside the walks over every lane - past(name) is the stop tickPaths / tickLanes check at the top
// of each lane, (lanes reached, lanes in the walk); a stop records no skip, the over line names where the walk stopped
test('past the limit inside lanes: the over line says `lanes: stopped after n of m`', () => {
  let t = 0; const ph = phaseClock(() => t, 15 * 60e3);
  t += 10 * 60e3; ph.lap('paths');
  const stop = ph.past('lanes');
  assert.equal(stop(0, 40), false, 'inside the limit: the walk goes on'); t += 6 * 60e3;
  assert.equal(stop(12, 40), true, 'past it: the walk stops before its 13th lane');
  ph.lap('lanes');
  assert.equal(ph.skip('collide'), true, 'the next phase that can wait is skipped');
  assert.equal(ph.over(), 'over the limit (16 min) after lanes: skipped collide; lanes: stopped after 12 of 40');
  assert.match(ph.line(), / late$/);
});

test('limit 0: the walks are whole', () => {
  let t = 0; const ph = phaseClock(() => t, 0);
  t += 600 * 60e3;
  const stop = ph.past('paths');
  assert.equal(stop(5, 9), false); assert.equal(ph.skip('lanes'), false);
  assert.equal(ph.over(), null);
});

// buildprune BP2: the idle lanes' build folders go in the tick's own phase prune - after the lock, at most once an hour (buildprune.mjs tickPrune)
test('BP2 (i) prune can wait a tick (CAN_WAIT; the limit test above skips it last); a dry tick removes nothing', async () => {
  assert.ok(CAN_WAIT.has('prune'));
  const { state, base } = limitBase('meta-tickprune-');
  assert.equal(tick({ ...base, project: { ...base.project, build_dirs: ['target'] }, reason: 'schedule' }).code, 0);
  assert.ok(!fs.existsSync(path.join(state, 'buildprune.started')), 'a dry tick: no prune pass, no mark');
  await settle(state);
});

test('BP2 (n) a reader that throws: one tick.log line prune: <message>, a normal tick', async () => {
  const { state, base } = limitBase('meta-tickprunethrow-');
  const r = tick({ ...base, project: { ...base.project, build_dirs: ['target'] }, reason: 'schedule', prune: { load: () => { throw new Error('no read'); } } });
  assert.equal(r.code, 0);
  assert.deepEqual(logOf(state).filter(l => /: prune: /.test(l)).map(l => l.replace(/^\S+ /, '')), ['tick demo: prune: no read']);
  assert.equal(logOf(state).filter(l => / phases total=/.test(l)).length, 1, 'the tick ends with its phases line');   // prune's lap is under 1 ms here: left out
  await settle(state);
});
