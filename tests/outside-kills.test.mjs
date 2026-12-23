// outside-kills S1 (RM-a-120, DEC-a-928): a run's start does not depend on the CLI process that asked for it. A check-in killed its own
// `norn status` (timeout 40) / `norn run --queue --after` (TaskStop) mid-fill, and the supervisor that fill had just started died with
// the killed tree. Temp dirs only; the fake executor stands in for claude.
// reads: engine/lib/jobguard.mjs, engine/lib/jobguard.cs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startRun } from '../engine/lib/runs.mjs';
import { relaunchLost } from '../engine/lib/relaunch.mjs';
import { sweepLost, endLost } from '../engine/lib/lost.mjs';
import { hbPath, pidGone } from '../engine/lib/heartbeat.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { parseAfter } from '../engine/lib/after.mjs';
import { settled } from './helpers/settled.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const META = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fwd = p => p.split(path.sep).join('/');
async function waitFor(fn, ms = 30000, step = 50) {
  const t0 = performance.now();
  for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(step); }
}
function sandbox() {
  const t = mkTmp('meta-okill-');
  const d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks']) fs.mkdirSync(d[k], { recursive: true });
  d.wt = n => { const w = path.join(t, 'wt' + n); fs.mkdirSync(w, { recursive: true }); return w; };
  d.brief = (body, name = 'brief.md') => { const f = path.join(t, name); fs.writeFileSync(f, body); return f; };
  d.item = id => loadState(d.state).items[id];
  d.runs = () => Object.values(loadState(d.state).items).filter(i => i.kind === 'run');
  // no row here measures heartbeat staleness, so the lost sweep keeps the engine's STALE_MS: a 3 s limit judged a held run from the
  // launcher's beat, before its supervisor had started (t3-rows S7, S8)
  d.opts = (o = {}) => ({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt(1), notes: d.notes, hbMs: 150,
    policy: { auto_resume_max: 0 }, budget: { max_claude_workers: 4 }, tick: null, ...o });
  d.q = () => record(d.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'go?', lane: 'demo', options: [{ key: 'a', text: 'A' }], blocks: [] } }, { views: false }).id;
  d.answer = q => record(d.state, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a', via: 'chat' } }, { views: false });
  return d;
}

test('a tree kill of the shell whose norn status asked for the fill leaves the started run alive; it ends with its own end record', { skip: process.platform !== 'win32' && 'taskkill /T: Windows only' }, async () => {
  const d = sandbox();
  // several queued runs, one condition: the fill starts them one by one, so the kill lands while it still runs (a busy box's fill
  // walks every project for minutes - RUN-786, RUN-825)
  const q = d.q(), N = 4, pids = n => path.join(d.t, `pids-${n}.json`);
  const queued = Array.from({ length: N }, (_, n) => startRun(d.opts({ lane: 'l' + n, worktree: d.wt(n + 1), after: parseAfter(`q:${q}`),
    brief: d.brief(`mode: sleep\nms: 6000\npids: ${fwd(pids(n))}\n`, `b${n}.md`) })).run);
  for (const id of queued) assert.equal(d.item(id).state, 'queued');
  d.answer(q);   // met now: the next fill starts them
  const budget = path.join(d.t, 'budget.json'); fs.writeFileSync(budget, JSON.stringify({ max_claude_workers: 4 }));
  const env = { ...process.env, META_HB_MS: '150', META_NO_TICK: '1', CLAUDE_CONFIG_DIR: d.t, META_FILL_SAMPLE: '{"free_gb":64,"cpu_pct":0}' };
  delete env.META_JOB; delete env.META_RUN_ID;
  // a check-in's shell: the norn command, then the shell lives on (as `timeout 40` / a backgrounded task holds its tree)
  const line = `"${process.execPath}" "${META}" status --state "${d.state}" --budget "${budget}" --machine "${path.join(d.t, 'no-machine.json')}" --out "${path.join(d.t, 'STATUS.md')}" & ping -n 60 127.0.0.1 > nul`;
  const sh = spawn(line, { shell: true, env, stdio: 'ignore', windowsHide: true });
  // only while node has not seen the shell end: after that its number may name another process (the likely end of a git push in the test file
  // beside this one, exit 1 without a word at the moment of the clean-up below, 10 s after the shell had gone: CI 51071852344)
  const treeKill = () => (sh.exitCode === null && sh.signalCode === null ? spawnSync('taskkill', ['/PID', String(sh.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true }) : { stdout: '', stderr: 'the shell had ended by itself' });
  try {
    const first = await waitFor(() => d.runs().find(r => queued.includes(r.data.from_queue)), 30000, 10);   // the first start record
    const status = Number(first.data.launcher.for.split(':')[1]);
    // the tree being gone is the check, not taskkill's exit: /T kills the shell's conhost among its children, which ends the shell
    // before taskkill reaches it ("no running instance", exit 255 - CI 47333684887)
    const k = treeKill();
    await waitFor(() => pidGone(sh.pid) && pidGone(status), 5000).catch(() => assert.fail(`the shell ${sh.pid} / norn status ${status} outlived its tree kill: ${k.stdout}${k.stderr}`));
    await sleep(2000);
    const started = d.runs().filter(x => queued.includes(x.data.from_queue));
    for (const r of started) {
      const sup = await waitFor(() => fs.existsSync(hbPath(d.state, r.id)) && JSON.parse(fs.readFileSync(hbPath(d.state, r.id), 'utf8') || '{}').supervisor_pid, 10000);
      assert.ok(!pidGone(sup), `${r.id}: supervisor pid ${sup} survived the kill of its launcher's tree`);
      const n = queued.indexOf(r.data.from_queue), ex = (await waitFor(() => fs.existsSync(pids(n)) && JSON.parse(fs.readFileSync(pids(n), 'utf8')), 15000)).pid;
      assert.ok(!pidGone(ex), `${r.id}: executor pid ${ex} survived the kill of its launcher's tree`);
    }
    for (const r of started) {
      const it = await waitFor(() => { const x = d.item(r.id); return settled(x) && x; }, 30000);
      assert.equal(it.end.outcome, 'done', r.id);
      assert.equal(it.end.swept, undefined, `${r.id}: the supervisor recorded its own end`);
      assert.equal(it.data.launcher.verb, 'fill');
      assert.match(it.data.launcher.for, /^status:\d+$/);
    }
  } finally { treeKill(); }
});

test('the sweep names the launcher of a run lost with no end, and says it was gone by then', () => {
  const d = sandbox();
  const dead = 2 ** 22 + 7, liveLauncher = process.pid;
  const mk = (pid, n) => {
    const ev = record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', executor: 'fake', lane: 'l' + n, worktree: d.wt(n), launcher: { pid, verb: 'status', parent_run: 'RUN-9' } } }, { views: false });
    fs.mkdirSync(path.dirname(hbPath(d.state, ev.id)), { recursive: true });
    fs.writeFileSync(hbPath(d.state, ev.id), JSON.stringify({ run: ev.id, pid: null, supervisor_pid: dead + n, ts: new Date().toISOString() }));
    return ev.id;
  };
  const a = mk(dead, 1), b = mk(liveLauncher, 2);
  const gone = pid => pid !== process.pid;
  const lost = sweepLost(d.state, { by: 'launcher', gone, boot: () => 0 });
  assert.deepEqual(lost.sort(), [a, b].sort());
  const la = d.item(a).lost, lb = d.item(b).lost;
  assert.deepEqual(la.launcher, { pid: dead, verb: 'status', parent_run: 'RUN-9', gone: true });
  assert.equal(la.died_with_launcher, true);
  assert.match(la.why, new RegExp(`launcher pid ${dead} \\(status\\) gone too`));
  assert.equal(lb.launcher.gone, false);
  assert.equal(lb.died_with_launcher, undefined);
  relaunchLost(d.state);   // no spec file: refused, so the sweep may end it
  endLost(d.state, { gone });
  assert.equal(d.item(a).end.died_with_launcher, true);
  assert.deepEqual(d.item(a).end.launcher, la.launcher);
});

test('norn status on a project whose state folder does not exist yet: no fill is started from a missing folder, the command does not crash', () => {
  const t = mkTmp('meta-okill-'), state = path.join(t, 'state', 'fresh');   // CI red (PR #421): the detached fill's cwd was the not-yet-made state folder = spawn ENOENT, an unhandled 'error'
  const r = spawnSync(process.execPath, [META, 'status', '--state', state], { encoding: 'utf8', timeout: 60000, env: { ...process.env, META_JOB: '' } });
  assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stderr + r.stdout, /ENOENT|Unhandled/);
  assert.match(r.stdout, /^status -> /); assert.ok(fs.existsSync(path.join(state, 'STATUS.md')));
});
