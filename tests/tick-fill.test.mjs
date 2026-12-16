// tick-speed S1: the fill does not wait behind the tick's upkeep. A tick fills the queue (under the queue lock of each project) before
// it takes the tick lock, so an exit tick that finds a long schedule tick holding the lock still starts the queued run into the slot
// the ended run freed, within the same call. Temp dirs only; the fake executor stands in for claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startRun } from '../engine/lib/runs.mjs';
import { stopRun } from '../engine/lib/stop.mjs';
import { loadState } from '../engine/lib/records.mjs';
import { tick } from '../engine/lib/tick.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 20000) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); }
}

test('an exit tick while a long tick holds the tick lock starts the queued run into the freed slot in the same call', async () => {
  const t = mkTmp('meta-tickfill-'), state = path.join(t, 'state', 'demo'), locks = path.join(t, 'state', 'locks');
  for (const d of [state, locks]) fs.mkdirSync(d, { recursive: true });
  const wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  const brief = (body, name) => { const f = path.join(t, name); fs.writeFileSync(f, body); return f; };
  const budget = { max_claude_workers: 1 }, budget_file = path.join(t, 'budget-run.json'); fs.writeFileSync(budget_file, JSON.stringify(budget));
  const opts = o => ({ state, locksDir: locks, executor: 'fake', lane: 'demo', notes: path.join(t, 'NOTES.md'), hbMs: 150, staleMs: 3000,
    policy: { auto_resume_max: 0 }, tick: null, budget, budget_file, ...o });
  const item = id => loadState(state).items[id];
  const holder = startRun(opts({ brief: brief('mode: sleep\nms: 60000\n', 'hold.md'), worktree: wt(1) })).run;
  const q = startRun(opts({ brief: brief('mode: done\n', 'b.md'), worktree: wt(2), queue: true })).run;
  assert.equal(item(q).state, 'queued', 'the slot is taken: the run waits');
  stopRun({ state, locksDir: locks, run: holder, by: 'controller', intent: { kind: 'withdrawn' }, why: 'test' });   // the slot is free; nobody filled it yet
  // the long schedule tick: a live holder on this machine, taken 7 minutes ago (tick.log 2026-12-03 22:25Z)
  const lockF = path.join(state, 'tick.lock'), lockText = JSON.stringify({ pid: process.pid, host: os.hostname(), ts: new Date().toISOString(), start: 0, reason: 'schedule' });
  fs.writeFileSync(lockF, lockText); const at = new Date(Date.now() - 7 * 60000); fs.utimesSync(lockF, at, at);
  const root = wt('root');
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), 'utf8').replace(/^﻿/, ''));
  const r = tick({ project: { name: 'demo', root, state, ledger: path.join(t, 'progress.md'), briefs_dir: t, checkin: { cwd: root } },
    machine: { claude: { exe: 'x', projects_dir: path.join(t, 'none') } }, budget: { ...fixture, max_claude_workers: 1, calib_time_utc: new Date().toISOString() },
    budgetFile: path.join(t, 'budget.json'), reason: 'exit', dry: true, hbMs: 150, staleMs: 3000, fakeMs: 200 });
  assert.equal(r.code, 0, r.msg);
  assert.match(r.msg, /lock held \(7 min\) - exit/, 'the upkeep stays behind the tick lock');
  assert.equal(fs.readFileSync(lockF, 'utf8'), lockText, "the long tick's lock is untouched");
  const next = item(q).fill?.next;
  assert.ok(next, 'the exit tick started the queued run');
  assert.match(fs.readFileSync(path.join(state, 'tick.log'), 'utf8'), new RegExp(`tick demo \\(exit\\): queue: ${q} -> STARTED ${next}`));
  assert.ok(!Object.values(loadState(state).items).some(i => i.data?.kind === 'checkin'), 'no check-in: that is the upkeep');
  await waitFor(() => { const i = item(next); return settled(i) && i; });
  assert.equal(item(next).end.outcome, 'done');
  fs.unlinkSync(lockF);
});
