// tick-speed S1: the tick's phase timings - one tick.log line per tick (`phases total=ms <phase>=ms ...`), a full pass and a lock-held exit
// alike, so the next slow phase is visible. Temp dirs only; the fake executor stands in for claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadState, record } from '../engine/lib/records.mjs';
import { tick, phaseClock, writeController } from '../engine/lib/tick.mjs';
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
