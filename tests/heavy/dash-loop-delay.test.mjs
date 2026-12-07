// dash-speed S7's timing half, tier H (Q-b-162 "heavy", docs/TESTING.md T3): while another process holds the records locks 500 ms, the
// dashboard's event loop's max own delay (a late tick the process spent its CPU on: speedwatch.mjs perf-decay D1) stays under 50 ms
// through POST /api/requeue and POST /api/chat/send. A wall-clock ceiling, so it runs only nightly, alone on the runner (nightly.yml):
// RUN-b-2108 saw a loaded ubuntu shard leave the thread unscheduled 137 ms with no blocking step behind it. The lock and no-sleep facts
// are tests/dash-write-async.test.mjs, in the main suite; both run tests/heavy/dash-hold.mjs's scenario. The header names no hub
// (records.mjs: DEC-a-803 rule 4); dash-hold.mjs imports it, so the import graph picks this file on its change.
// reads: engine/dash/routes/runs.mjs, engine/dash/routes/controller.mjs, engine/lib/chat.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { holdScenario } from './dash-hold.mjs';

// the loop's lateness split the way the dashboard's own watcher splits it (speedwatch.mjs perf-decay D1, DEC-b-356): a 10 ms tick late
// by l is the process's own block when it used at least l / 2 of CPU over it (a sync step, a spawn, GC), else the machine held the CPU
// from it (starved). A sleeping lock wait uses no CPU and reads as starved: the scenario's lockSleeps count covers that one
function loopWatch(RES = 10) {
  const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; }, w = { own: 0, starved: 0 };
  let at = performance.now(), c0 = cpu();
  const iv = setInterval(() => { const t = performance.now(), c = cpu(), l = t - at - RES, used = c - c0; at = t; c0 = c; if (used >= l / 2) w.own = Math.max(w.own, l); else w.starved = Math.max(w.starved, l); }, RES);
  return () => { clearInterval(iv); return w; };
}

test('S7 heavy: a records lock held by another process 500 ms: requeue and chat send never block the loop (max own delay < 50 ms)', async () => {
  // CI-47562019340: on a loaded machine Windows leaves a normal-priority process runnable but unscheduled 100+ ms, so the hold runs at
  // high priority and the max delay counts the dashboard's own blocking (a sync step holds the loop at any priority). Linux / macOS
  // refuse the raise without privilege; there loopWatch counts starvation apart
  const late = await holdScenario(() => {
    const prio = os.getPriority(); try { os.setPriority(os.constants.priority.PRIORITY_HIGH); } catch { /* no privilege: normal priority, see above */ }
    const stop = loopWatch();
    return () => { const w = stop(); try { os.setPriority(prio); } catch { /* never raised: nothing to restore */ } return w; };
  });
  assert.ok(late.own < 50, `the event loop's max own delay over the hold was ${Math.round(late.own)} ms (ceiling 50 ms; starved by the machine: ${Math.round(late.starved)} ms)`);
});
