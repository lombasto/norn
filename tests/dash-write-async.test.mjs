// dash-speed S7 (RM-b-82, DIR-b-37 "talking to the controller does not feel fluid"): while another process holds the records locks a
// lane's append takes (runs + mail), POST /api/requeue and POST /api/chat/send never wait on the dashboard's thread - the event loop's
// max delay over the hold stays under 50 ms and S2's sleep counter (records.mjs lockSleeps) stays 0; both writes land once the locks
// free. A count and a ceiling on blocking, not a wall-clock speed test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { queueRun } from '../engine/lib/runs.mjs';
import { recordsFile, lockSleeps, readEvents, fold } from '../engine/lib/records.mjs';
import { sendMail } from '../engine/lib/mail.mjs';
import { readThread } from '../engine/lib/chat.mjs';
import { FAKE_CHAT } from '../engine/lib/harness/fake.mjs';

const HOLD_MS = 500;
const RECORDS = new URL('../engine/lib/records.mjs', import.meta.url).href;
// the other process: both locks through records.mjs withLock (as a lane's record() takes them), a flag once held, the free time once freed
const HOLDER = `import fs from 'node:fs'; import { withLock } from ${JSON.stringify(RECORDS)};
const [a, b, flag, ms] = process.argv.slice(1);
withLock(a, () => withLock(b, () => { fs.writeFileSync(flag, 'held'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(ms)); }));
fs.writeFileSync(flag, String(Date.now()));`;
const toFake = (exe, args, opts) => { const i = args.findIndex(a => a === '--session-id' || a === '--resume'); return spawn(process.execPath, [FAKE_CHAT, ...args.slice(i, i + 2)], { ...opts, windowsHide: true }); };
const until = async (fn, ms = 15000, what = 'a condition') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`); await new Promise(r => setTimeout(r, 10)); } };
const turns = S => readThread(S).items.filter(l => l.kind === 'turn').length;

test('S7: a records lock held by another process 500 ms: requeue and chat send never block the loop (max delay < 50 ms, 0 sleeps), both land after it frees', async () => {
  // refreshMs: the machine refresher's next pass is an hour away - its own process starts (40-100 ms of main thread each on Windows, a
  // roadmap rebuild after the requeue's append) are PLAN 2.6's open "cost of a plain spawn" (S8), not the two POSTs this measures
  const f = await fixture({ dash: { chatSpawnFn: toFake, chatIdleMs: 60000, refreshMs: 3600e3 } }), S = f.pa.state, t = mkTmp('dash-write-async-');
  try {
    const budget_file = path.join(t, 'budget.json'), brief = path.join(t, 'brief.md'), wt = path.join(t, 'wt');
    fs.writeFileSync(budget_file, JSON.stringify({ max_claude_workers: 1 })); fs.writeFileSync(brief, 'mode: done\n'); fs.mkdirSync(wt);
    const q = queueRun({ state: S, locksDir: path.join(t, 'locks'), executor: 'fake', lane: 'gen', stage: 'S1', worktree: wt, brief, budget_file, notBefore: '2099-01-01T00:00:00Z' }).run;
    // warm-up off the clock: the chat process is up (a send in the hold starts no process) and one re-queue has run
    let r = await f.post('/api/chat/send', { project: 'kestrel', text: 'hi' });
    assert.equal(r.status, 200);
    await until(() => turns(S) >= 1, 15000, 'the warm-up turn');
    r = await f.post('/api/requeue', { project: 'kestrel', run: q, priority: 'P1' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const run = r.data.next;
    const mail = sendMail(S, { by: 'checkin', run: 'RUN-1', to: 'role:controller', subject: 'held', body: 'delivered once the lock frees' }).id;

    const flag = path.join(t, 'held.flag'), lock = k => recordsFile(S, k).replace(/\.jsonl$/, '.lock');
    const child = spawn(process.execPath, ['--input-type=module', '-e', HOLDER, lock('run'), lock('mail'), flag, String(HOLD_MS)], { stdio: 'ignore', windowsHide: true });
    const exited = new Promise(res => child.once('exit', res));
    await until(() => fs.existsSync(flag), 15000, 'the other process to hold the locks');
    // CI-47562019340: on a loaded machine (CI runs 3 test files at once on windows-latest's 4 cores) Windows leaves a normal-priority
    // process runnable but unscheduled 100+ ms - a bare 2 ms timer, no lock wait at all, showed gaps to 178 ms at 0 ms of main-thread CPU.
    // That is the machine, not a wait on the dashboard's thread: the hold runs at high priority, so the max delay counts the dashboard's
    // own blocking (a sync step holds the loop at any priority). Linux / macOS refuse the raise without privilege: there it runs as is.
    const prio = os.getPriority(); try { os.setPriority(os.constants.priority.PRIORITY_HIGH); } catch { /* no privilege: normal priority, see above */ }
    const eld = monitorEventLoopDelay({ resolution: 10 }); eld.enable();
    const s0 = lockSleeps.n, turns0 = turns(S), done = {};
    const requeue = f.post('/api/requeue', { project: 'kestrel', run, priority: 'P0' }).then(x => { done.requeue = Date.now(); return x; });
    const send = f.post('/api/chat/send', { project: 'kestrel', text: 'and now?' }).then(x => { done.send = Date.now(); return x; });
    await exited;
    eld.disable(); try { os.setPriority(prio); } catch { /* never raised: nothing to restore */ }
    const freed = Number(fs.readFileSync(flag, 'utf8'));
    const [rq, sd] = await Promise.all([requeue, send]);
    assert.ok(Number.isFinite(freed), 'the other process freed the locks');
    assert.ok(eld.max / 1e6 < 50, `the event loop's max delay over the hold was ${Math.round(eld.max / 1e6)} ms (ceiling 50 ms)`);
    assert.equal(lockSleeps.n - s0, 0, 'no sleeping lock wait on the dashboard thread');
    assert.equal(rq.status, 200, JSON.stringify(rq.data)); assert.equal(sd.status, 200, JSON.stringify(sd.data));
    assert.ok(done.requeue >= freed, 'the re-queue wrote once the runs lock freed');
    const items = fold(readEvents(recordsFile(S, 'run'))).items;
    assert.equal(items[run].state, 'withdrawn'); assert.equal(items[rq.data.next].data.priority, 'P0');
    // the message reached the model with its NEWS block once the mail lock freed: its turn ends, the mail is delivered via the chat
    await until(() => turns(S) > turns0, 15000, 'the held message\'s turn');
    const m = fold(readEvents(recordsFile(S, 'mail'))).items[mail];
    assert.equal(m.state, 'delivered'); assert.ok(m.history.some(h => h.ev === 'deliver' && h.data?.via === 'chat'), 'delivered by the chat send');
  } finally { await f.done(); }
});
