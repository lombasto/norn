// RM-a-90 (MAIL-a-470): Windows keeps a process's parent pid after the parent is gone, and `taskkill /T` (and Git Bash `kill`) end
// every process whose recorded parent is the target - a reused pid took live supervisors with it. Norn's tree walk takes a child only
// when it was created after its recorded parent, ends each pid alone, and a run that dies this way says external and is resumed.
// Made-up process lists, throwaway node sleepers this file starts, synthetic records.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { treeOf, killsFile, readKills } from '../engine/lib/kills.mjs';
import { killTree, killTreeAsync } from '../engine/lib/killtree.mjs';
import { procList } from '../engine/lib/jobguard.mjs';
import { sweepLost, relaunchLost, endLost, hbPath, bootPath } from '../engine/lib/runs.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function gone(pid, ms = 5000) { const t0 = performance.now(); while (alive(pid) && performance.now() - t0 < ms) await sleep(50); return !alive(pid); }
const sleeper = marker => spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)', marker], { stdio: 'ignore', windowsHide: true });
const spawned = c => new Promise(r => c.once('spawn', r));
const P = (pid, ppid, created, name = 'node.exe') => ({ pid, ppid, created, name, cmd: name });

test('treeOf: a child older than its recorded parent (the parent pid was reused) is never taken, nor anything below it', () => {
  // 100 = the target, born at 1000; 200 its real child; 300 a live supervisor whose dead starter had pid 100 before; 400 under 300
  const procs = [P(100, 1, 1000), P(200, 100, 1500), P(300, 100, 500), P(400, 300, 600), P(500, 200, 1600)];
  assert.deepEqual(treeOf(100, procs, { strict: true }).map(p => p.pid).sort(), [100, 200, 500]);
  assert.deepEqual(treeOf(100, procs, { strict: false }).map(p => p.pid).sort(), [100, 200, 500], 'the age rule holds wherever both times are known');
  // a creation time that cannot be read: on Windows (strict) the child is not taken - its age is unknown; elsewhere the parent link is real
  const unknown = [P(100, 1, 1000), P(200, 100, null)];
  assert.deepEqual(treeOf(100, unknown, { strict: true }).map(p => p.pid), [100]);
  assert.deepEqual(treeOf(100, unknown, { strict: false }).map(p => p.pid), [100, 200]);
});

test('procList: every row carries its creation time; a child started now is newer than this process', { skip: process.platform !== 'win32' && 'the compiled helper: Windows' }, async () => {
  const c = sleeper('tk-created-marker'); await spawned(c);
  try {
    const rows = procList(), me = rows.find(p => p.pid === process.pid), kid = rows.find(p => p.pid === c.pid);
    assert.equal(typeof me?.created, 'number'); assert.equal(typeof kid?.created, 'number');
    assert.ok(kid.created > me.created, `${kid.created} > ${me.created}`);
    assert.ok(Math.abs(kid.created - Date.now()) < 120e3, 'epoch milliseconds');
  } finally { c.kill(); }
});

for (const [name, kill] of [['killTree', killTree], ['killTreeAsync', killTreeAsync]]) {
  test(`${name}: the kill takes exactly the walked tree, each pid alone - a listed child created after the target dies, an older one lives`, async () => {
    const t = mkTmp('meta-tk-'), state = path.join(t, 'state', 'demo');
    fs.mkdirSync(state, { recursive: true });
    const root = sleeper('tk-root'); await spawned(root);
    const young = sleeper('tk-young'); await spawned(young);
    const old = sleeper('tk-old'); await spawned(old);
    try {
      // the made-up listing: both sleepers name the root as parent (as a reused pid would); only `young` was born after it
      const list = () => [P(root.pid, process.pid, 1000), P(young.pid, root.pid, 2000), P(old.pid, root.pid, 500)];
      const rows = await kill(root.pid, { state, killer: 'tree-kill test', reason: 'walk' }, { list: name === 'killTree' ? list : async () => list() });
      assert.deepEqual(rows.map(r => r.pid).sort(), [root.pid, young.pid].sort());
      assert.equal(await gone(root.pid), true, 'the target');
      assert.equal(await gone(young.pid), true, 'a child born after it: taken by the walk (taskkill /T would not see it: its real parent is this test)');
      assert.equal(alive(old.pid), true, 'a "child" older than its recorded parent lives');
      assert.deepEqual(readKills(killsFile(state)).map(k => k.pid).sort(), [root.pid, young.pid].sort(), 'one receipt per walked pid, none for the older one');
    } finally { for (const c of [root, young, old]) try { c.kill(); } catch { /* already gone (killed by the walk): the next sleeper is ended */ } }
  });
}

test('a real tree: the target and the grandchild it started die through the walk', async () => {
  const t = mkTmp('meta-tk-'), state = path.join(t, 'state', 'demo'), out = path.join(t, 'kid.pid');
  fs.mkdirSync(state, { recursive: true });
  // the pid is written aside and renamed in: writeFileSync creates the file before its bytes land, and a test that read it empty took
  // Number('') = 0 as the grandchild - process.kill(0, 0) always succeeds on Windows, so it "never died" (CI 47162164054)
  const src = `const fs = require('fs'), c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)', 'tk-grand'], { stdio: 'ignore' }); fs.writeFileSync(${JSON.stringify(out + '.tmp')}, String(c.pid)); fs.renameSync(${JSON.stringify(out + '.tmp')}, ${JSON.stringify(out)}); setTimeout(()=>{},60000);`;
  const p = spawn(process.execPath, ['-e', src, 'tk-parent'], { stdio: 'ignore', windowsHide: true });
  const t0 = performance.now(); while (!fs.existsSync(out) && performance.now() - t0 < 15000) await sleep(50);
  const kid = Number(fs.readFileSync(out, 'utf8'));
  killTree(p.pid, { state, killer: 'tree-kill test', reason: 'real tree' });
  assert.equal(await gone(p.pid), true); assert.equal(await gone(kid), true);
  assert.ok(readKills(killsFile(state)).some(k => k.pid === kid), 'the grandchild has its receipt');
});

test('no tree kill in engine/ or the tests helper spawns taskkill with /T: every one goes through the one walk (killtree.mjs)', () => {
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f); } else if (/\.(mjs|js|cjs)$/.test(e.name)) files.push(f); } };
  walk(path.join(REPO, 'engine')); walk(path.join(REPO, 'tests', 'helpers'));
  const hit = files.filter(f => /taskkill(\.exe)?['"]\s*,\s*\[[^\]]*['"][/-]T['"]/i.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(REPO, f));
  assert.deepEqual(hit, []);
});

// ---------- the end: a run killed from outside says so and is resumed ----------
function sandbox() {
  const t = mkTmp('meta-tk-'), state = path.join(t, 'state', 'demo');
  fs.mkdirSync(path.join(state, 'hb'), { recursive: true }); fs.mkdirSync(path.join(state, 'runs'), { recursive: true });
  const item = id => loadState(state).items[id];
  const log = path.join(t, 'logs', 'run.log');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const start = (data = {}) => record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'demo', log, ...data } }).id;
  const hb = (id, o) => fs.writeFileSync(hbPath(state, id), JSON.stringify({ run: id, ts: new Date().toISOString(), ...o }));
  const spec = (id, o = {}) => fs.writeFileSync(path.join(state, 'runs', id + '.spec.json'), JSON.stringify({ state, run: id, executor: 'fake', lane: 'demo', brief: 'b.md', resumes: 0, policy: { auto_resume_max: 2 }, ...o }));
  return { t, state, item, start, hb, spec, log };
}
const deadPid = () => spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;

test('lost: a supervisor gone with nothing said (empty or no boot log) is external; its resume is started and its end says external', () => {
  const d = sandbox(), logB = d.log.replace(/run\.log$/, 'b.log'), a = d.start(), b = d.start({ log: logB });
  d.hb(a, { supervisor_pid: deadPid() }); d.spec(a);
  d.hb(b, { supervisor_pid: deadPid() }); d.spec(b);
  fs.writeFileSync(bootPath(d.log), '');
  fs.writeFileSync(bootPath(logB), 'FATAL ERROR: Reached heap limit\n');
  sweepLost(d.state);
  assert.equal(d.item(a).lost.cause, 'gone'); assert.equal(d.item(a).lost.external_term, true, 'killed from outside: no word from node');
  assert.equal(d.item(b).lost.cause, 'gone'); assert.equal(d.item(b).lost.external_term, undefined, 'node said why it died: no external kill');
  const started = [];
  const rows = relaunchLost(d.state, { start: s => { started.push(s); return { run: `RUN-next-${started.length}` }; } });
  assert.equal(rows.find(r => r.id === a)?.next, 'RUN-next-1', 'the external death is resumed within the auto-resume limit');
  endLost(d.state);
  const end = d.item(a).history.find(h => h.ev === 'end');
  assert.equal(end?.data.external_term, true, 'the end record says external');
});
