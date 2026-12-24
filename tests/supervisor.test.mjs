// NORN-WATCH S5 (DIR-83, DEC-683): runs that end badly leave evidence, and a run's whole process tree ends with it. FAKE executor,
// temp dirs and temp git repos only.
// reads: engine/lib/supervisor.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { gitEvidence } from '../engine/lib/gitfacts.mjs';
import { startRun } from '../engine/lib/runs.mjs';
import { sweepLost } from '../engine/lib/lost.mjs';
import { hbPath } from '../engine/lib/heartbeat.mjs';
import { loadState, record } from '../engine/lib/records.mjs';
import { holdGone } from '../engine/lib/jobguard.mjs';
import { timed } from './helpers/race.mjs';
import { jobguardExe, jobguardExeAsync, winQuote } from '../engine/lib/bounded.mjs';
import { killsFile, readKills } from '../engine/lib/kills.mjs';
import { settled } from './helpers/settled.mjs';
import { waitFor, supervisorAlive, childAlive, HANG_CAP_MS } from './helpers/wait.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { rustPart } from './helpers/rust.mjs';

test.before(() => rustPart('hook'));   // the run-start test's stored part is the real norn-hook: a cold build runs here (seconds), never in a step; norn-code is not read, so not built

// RM-a-116 (RUN-a-2741: 3 reds alone on a machine with slow process starts): a wait over a process start waits on its condition while
// its producer lives (helpers/wait.mjs), never a fixed deadline that guesses how long a start takes. The numbers left are under test.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
// a process already sent its kill is gone within 5 s, and every process this waits on would live a minute or more by itself: the bound
// tells killed from exited, so it is the thing under test (no process start inside it)
const dies = async pid => { const t0 = performance.now(); while (alive(pid) && performance.now() - t0 < 5000) await sleep(50); return !alive(pid); };
// a hold given a gone supervisor exits at once, a broken one never: a cap well past any start tells them apart (a hang guard, no guess)
const EXIT_CAP_MS = 60000;
// the run's own record: its supervisor is the producer of every record the run writes, its tail too (the resume, the fallback)
const runWait = (state, id, fn, what) => waitFor(fn, { producer: supervisorAlive(state, () => loadState(state).items[id]), what });
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };

function sandbox() {
  const t = mkTmp('meta-sup-');
  const d = { t, state: path.join(t, 'state', 'demo'), locks: path.join(t, 'state', 'locks'), wt: path.join(t, 'wt'), notes: path.join(t, 'NOTES.md') };
  for (const k of ['state', 'locks', 'wt']) fs.mkdirSync(d[k], { recursive: true });
  d.brief = body => { const f = path.join(t, `brief-${Math.random().toString(36).slice(2)}.md`); fs.writeFileSync(f, body); return f; };
  // staleMs: the default (startRun sweeps with it): a 3 s one marked a run lost whose supervisor was still starting on a slow machine
  d.run = (brief, o = {}) => startRun({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt, notes: d.notes, hbMs: 150,
    policy: { auto_resume_max: 0, trigger_on_exit: false }, budget: {}, brief: d.brief(brief), ...o }).run;
  d.end = async id => runWait(d.state, id, () => { const it = loadState(d.state).items[id]; return settled(it) && it.history.find(h => h.ev === 'end'); }, `${id} ended`);   // + its supervisor gone (FINDING L1)
  return d;
}
function repo(dir) {
  git(dir, 'init', '-q', '-b', 'feat/x'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n'); git(dir, 'add', 'a.txt'); git(dir, 'commit', '-q', '-m', 'a');
}

test('S5 end evidence: exit 143 with no kill event = external_term; a dirty git worktree = counts + branch + head at the end', async () => {
  const d = sandbox();
  repo(d.wt);
  // stat-dirty S1: a size-only file (committed CRLF under eol=lf, then turned back to LF: ` M` with an empty `git diff`) is not counted
  fs.writeFileSync(path.join(d.wt, '.gitattributes'), '* text=auto eol=lf\n'); fs.writeFileSync(path.join(d.wt, 's.txt'), 'a\r\nb\r\n');
  git(d.wt, 'add', '.gitattributes', 's.txt'); git(d.wt, 'commit', '-q', '-m', 'crlf'); fs.writeFileSync(path.join(d.wt, 's.txt'), 'a\nb\n');
  assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: d.wt, encoding: 'utf8', windowsHide: true }).stdout, ' M s.txt\n', 'git status calls it modified');
  fs.writeFileSync(path.join(d.wt, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(d.wt, 'new1.txt'), 'n'); fs.writeFileSync(path.join(d.wt, 'new2.txt'), 'n');
  const head = git(d.wt, 'rev-parse', 'HEAD');
  const e = (await d.end(d.run('mode: term\n'))).data;
  assert.equal(e.exit, 143); assert.equal(e.outcome, 'crash');
  assert.equal(e.external_term, true); assert.equal(e.startup_crash, undefined);
  assert.deepEqual(e.dirty, { files: 1, untracked: 2 });
  assert.equal(e.branch, 'feat/x'); assert.equal(e.head, head);
  const ok = (await d.end(d.run('mode: done\n'))).data;
  assert.equal(ok.external_term, undefined, 'a clean exit is no external kill');
  // run-own-commits S3: the stored diff is the run's own commits' lines (no origin main ref here, no commit in the run: none)
  assert.deepEqual(ok.own_diff, { files: 0, added: 0, removed: 0 }); assert.equal(ok.diff, undefined);
});

// RM-a-90 (MAIL-a-470): a tree kill from outside (a worker's Git Bash kill, taskkill /T on a reused parent pid) ended runs 143 that then
// waited for a check-in; the run did nothing wrong, so its resume is started at once, within the auto-resume limit, and reviewed by code
test('RM-a-90: an external exit 143 resumes the run within policy.auto_resume_max (a launcher review names it); the resume past the cap is refused', async () => {
  const d = sandbox();
  const a = d.run('mode: term\n', { policy: { auto_resume_max: 1, trigger_on_exit: false } });
  const e = (await d.end(a)).data;
  assert.equal(e.exit, 143); assert.equal(e.external_term, true);
  const it = loadState(d.state).items[a], res = it.history.find(h => h.ev === 'resume');
  assert.ok(res?.data.next, `resumed: ${JSON.stringify(res?.data)}`); assert.equal(res.data.count, 1);
  assert.match(it.review?.data?.routine ?? it.history.find(h => h.ev === 'review')?.data.routine, /external_resume/);
  const e2 = (await d.end(res.data.next)).data;
  assert.equal(e2.external_term, true);
  const res2 = loadState(d.state).items[res.data.next].history.find(h => h.ev === 'resume');
  assert.match(res2?.data.refused ?? '', /cap 1\/1/, 'the limit holds');
});

// MAIL-a-680: a coordinator waited on its background subagent; the headless CLI stopped it 10 min after the last turn and exited 0
test('a no-result run whose log has the CLI\'s "Background tasks still running ... stopping them" line says so in its why', async () => {
  const d = sandbox();
  const say = 'Background tasks still running 10m after the last turn (subagent "Measure"); stopping them. Set CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 to wait indefinitely.';
  const e = (await d.end(d.run(`mode: no-result\nsay: ${say}\n`))).data;
  assert.equal(e.outcome, 'no-result'); assert.match(e.why ?? '', /stopped waiting on a background subagent/); assert.deepEqual(e.cutoff, ['Measure']);
  const plain = (await d.end(d.run('mode: no-result\n'))).data;
  assert.equal(plain.outcome, 'no-result'); assert.equal(plain.why, undefined, 'no line, no why');
});

test('startup evidence: staged, tracked, untracked, detached, failed status and a clean new commit veto', async () => {
  const d = sandbox(); repo(d.wt);
  const before = gitEvidence(d.wt);
  assert.equal(before.branch, 'feat/x');
  fs.appendFileSync(path.join(d.wt, 'a.txt'), 'b\n');
  assert.equal(gitEvidence(d.wt).dirty.files, 1);
  git(d.wt, 'add', 'a.txt'); assert.equal(gitEvidence(d.wt).dirty.files, 1);
  git(d.wt, 'commit', '-qm', 'changed'); assert.notEqual(gitEvidence(d.wt).head, before.head);
  fs.writeFileSync(path.join(d.wt, 'new'), 'x'); assert.equal(gitEvidence(d.wt).dirty.untracked, 1);
  git(d.wt, 'switch', '--detach'); assert.equal(gitEvidence(d.wt).branch, undefined);
  assert.deepEqual(gitEvidence(d.wt, path.join(d.t, 'no-git')), {});
});

test('S5 end evidence: a worktree git cannot read = no dirty / branch / head fields, the end is still recorded', async () => {
  const d = sandbox();   // d.wt is a plain folder (git fails there, or finds no repo)
  const e = (await d.end(d.run('mode: done\n'))).data;
  assert.equal(e.outcome, 'done');
  for (const k of ['dirty', 'branch', 'head']) assert.equal(e[k], undefined, k);
});

// DEC-1088: the end record keeps WHICH processes were reaped (pid + image), not a count; each has its receipt in kills.jsonl
test('S5 reap: an orphaned grandchild (its parent already exited) dies with the run; the end lists the reaped pids + images, each receipted', { skip: process.platform !== 'win32' && 'job objects: Windows; POSIX = process group' }, async () => {
  const d = sandbox();
  const pids = path.join(d.t, 'pids.json');
  const id = d.run(`mode: orphan\npids: ${pids}\n`);
  const e = (await d.end(id)).data;
  const p = JSON.parse(fs.readFileSync(pids, 'utf8'));
  assert.equal(await dies(p.orphan), true, `orphan ${p.orphan} still alive after the run ended`);
  assert.ok(e.reaped.some(k => k.pid === p.orphan && /^node(\.exe)?$/i.test(k.image)), `reaped ${JSON.stringify(e.reaped)}`);
  const rec = readKills(killsFile(d.state)).find(k => k.pid === p.orphan);
  assert.equal(rec?.action, 'kill'); assert.equal(rec.reason, `reap: ${id} ended`); assert.match(rec.killer, new RegExp(`^${id} supervisor \\d+$`));
  assert.match(rec.job, /^meta-run-/);
});

test('S5 jobguard: a held process keeps itself, reap kills its job; spawnOutside escapes the job', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  assert.ok(jobguardExe(), 'csc.exe of .NET Framework 4 compiles the helper');
  assert.equal(winQuote('a b"c\\'), '"a b\\"c\\\\"');
  const t = mkTmp('meta-jg-'), out = path.join(t, 'out.json');
  const lib = new URL('../engine/lib/jobguard.mjs', import.meta.url).href;
  const src = `import { holdJob, reapJob, spawnOutside } from ${JSON.stringify(lib)};
import { spawn } from 'node:child_process'; import fs from 'node:fs';
const job = await holdJob(process.pid);
const inside = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { detached: true, stdio: 'ignore' }); inside.unref();
const outside = spawnOutside(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { job: job.name });
const after = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { detached: true, stdio: 'ignore' }); after.unref();
const r = reapJob(job);
fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({ error: job.error, inside: inside.pid, after: after.pid, outside, r }));
process.exit(0);`;
  const f = path.join(t, 'held.mjs'); fs.writeFileSync(f, src);
  const c = spawn(process.execPath, [f], { stdio: 'ignore' });
  await new Promise(r => c.on('exit', r));
  const o = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(o.error, undefined);
  assert.ok(o.r.killed.some(k => k.pid === o.inside && /^node.exe$/i.test(k.image)), JSON.stringify(o.r.killed));
  assert.ok(o.r.killed.some(k => k.pid === o.after), 'a child born after spawnOutside is inside again: the breakaway window closed');
  assert.equal(await dies(o.inside), true, `inside ${o.inside} died with its job`);
  assert.equal(o.outside.breakaway, true);
  assert.equal(alive(o.outside.pid), true, 'the breakaway process lives on');
  process.kill(o.outside.pid);
});

// proc-hygiene (1): 84 tail.exe / grep.exe watchers outlived their runs - Git Bash starts children with CREATE_BREAKAWAY_FROM_JOB,
// and the job allowed breakaway. It no longer does: a watcher a worker starts from Git Bash is in the job, and the reap kills it.
const bashExe = process.platform === 'win32' ? ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files\\Git\\usr\\bin\\bash.exe'].find(f => fs.existsSync(f)) : null;
test('proc-hygiene: a tail -f a Git Bash starts inside the run\'s job stays in it and is reaped by name', { skip: !bashExe && 'Windows + Git Bash only' }, async () => {
  const t = mkTmp('meta-jgb-'), out = path.join(t, 'out.json'), pidf = path.join(t, 'tail.pid');
  const lib = new URL('../engine/lib/jobguard.mjs', import.meta.url).href;
  const src = `import { holdJob, reapJob } from ${JSON.stringify(lib)};
import { spawn } from 'node:child_process'; import fs from 'node:fs';
const job = await holdJob(process.pid);
const b = spawn(${JSON.stringify(bashExe)}, ['-c', 'tail -f /dev/null & cat /proc/$!/winpid > "$1"; sleep 1', 'x', ${JSON.stringify(pidf.replace(/\\/g, '/'))}], { stdio: 'ignore', windowsHide: true });
await new Promise(r => b.on('exit', r));
const r = reapJob(job);
fs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({ error: job.error, r }));
process.exit(0);`;
  const f = path.join(t, 'held.mjs'); fs.writeFileSync(f, src);
  const c = spawn(process.execPath, [f], { stdio: 'ignore' });
  await new Promise(r => c.on('exit', r));
  const o = JSON.parse(fs.readFileSync(out, 'utf8')), tail = Number(fs.readFileSync(pidf, 'utf8').trim());
  try {
    assert.equal(o.error, undefined);
    assert.ok(tail > 0, 'the tail started');
    assert.ok(o.r.killed.some(k => k.pid === tail && /^tail\.exe$/i.test(k.image)), `tail ${tail} reaped: ${JSON.stringify(o.r.killed)}`);
    assert.equal(await dies(tail), true, 'the watcher is dead');
  } finally { if (tail > 0 && alive(tail)) process.kill(tail); }
});

// proc-hygiene (2): the orphaned git / powershell were children of a killed child (suspended at birth). boundedSync's timeout kills
// the whole tree - the grandchild too - and keeps spawnSync's shape (exit code, stdout, input, ETIMEDOUT, ENOENT).
// The kid starts a detached grandchild, writes its pid to the file named by its argument, and lives on; both live KID_LIFE_MS by themselves
const KID_LIFE_MS = 120000;
const KID = `const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(()=>{},${KID_LIFE_MS})'], { detached: true, stdio: 'ignore' }); require('fs').writeFileSync(process.argv[1], String(c.pid)); setTimeout(()=>{},${KID_LIFE_MS});`;
const pidIn = f => { try { return Number(fs.readFileSync(f, 'utf8')) || 0; } catch { return 0; /* not written yet: 0 = no pid, the caller waits or asserts on it */ } };
// RM-a-116 (RUN-a-2741: ENOENT g.pid at a 1.5 s timeout): the timeout must fire after the kid has started the grandchild it tests, and a
// node start is 0.1 s on one machine and seconds on a loaded one. So the same kid is started once unbounded, its start (the pid file
// written) waited on while it lives, and the bounded call's timeout is 3x that start, never under 1.5 s. The bound itself (the call gives
// up at its timeout and kills the tree) is under test, not its number.
async function kidTimeout(t) {
  const f = path.join(t, 'probe.pid'), t0 = performance.now(), c = spawn(process.execPath, ['-e', KID, f], { stdio: 'ignore', windowsHide: true });
  try { await waitFor(() => pidIn(f), { producer: childAlive(c), what: 'the unbounded kid wrote its grandchild pid' }); return Math.max(1500, Math.ceil(3 * (performance.now() - t0))); }
  finally { c.kill(); const g = pidIn(f); if (g && alive(g)) process.kill(g); }
}
test('proc-hygiene: boundedSync kills the whole tree at its timeout; exit code, output and input pass through', { skip: process.platform !== 'win32' && 'job objects: Windows only' }, async () => {
  const { boundedSync } = await import('../engine/lib/bounded.mjs');
  const t = mkTmp('meta-bsy-'), gpid = path.join(t, 'g.pid'), timeout = await kidTimeout(t);
  const t0 = performance.now();
  const r = boundedSync(process.execPath, ['-e', KID, gpid], { timeout });
  assert.ok(performance.now() - t0 < KID_LIFE_MS, 'bounded: back before the kid would have ended by itself');
  assert.equal(r.error?.code, 'ETIMEDOUT'); assert.equal(r.status, null);
  const g = pidIn(gpid);
  assert.ok(g > 0, `the kid wrote its grandchild pid inside the ${timeout} ms timeout`);
  try { assert.equal(await dies(g), true, `grandchild ${g} died with the timeout`); } finally { if (alive(g)) process.kill(g); }
  // the timeouts below are hang guards only: these calls end by themselves (exit 3, ENOENT)
  const ok = boundedSync(process.execPath, ['-e', 'process.stdin.pipe(process.stdout); process.stdin.on("end", () => process.exit(3))'], { timeout: HANG_CAP_MS, input: 'a "b" c' });
  assert.equal(ok.status, 3); assert.equal(ok.stdout, 'a "b" c');
  assert.equal(boundedSync('no-such-program-zz', [], { timeout: HANG_CAP_MS }).error?.code, 'ENOENT');
});

// git-perf S1: the async twin (branches.mjs / the sync loop's git) - the same tree kill and the same shape, off the event loop
test('proc-hygiene: boundedAsync kills the whole tree at its timeout; exit code and output pass through', { skip: process.platform !== 'win32' && 'job objects: Windows only' }, async () => {
  const { boundedAsync } = await import('../engine/lib/bounded.mjs');
  const exe = jobguardExe();
  assert.ok(exe, 'the helper compiles');
  const t = mkTmp('meta-bas-'), gpid = path.join(t, 'g.pid'), timeout = await kidTimeout(t);   // RM-a-116: the timeout follows this machine's start
  const t0 = performance.now();
  const r = await boundedAsync(process.execPath, ['-e', KID, gpid], { timeout, exe });
  assert.ok(performance.now() - t0 < KID_LIFE_MS, 'bounded: back before the kid would have ended by itself');
  assert.equal(r.error?.code, 'ETIMEDOUT'); assert.equal(r.status, null);
  const g = pidIn(gpid);
  assert.ok(g > 0, `the kid wrote its grandchild pid inside the ${timeout} ms timeout`);
  try { assert.equal(await dies(g), true, `grandchild ${g} died with the timeout`); } finally { if (alive(g)) process.kill(g); }
  // hang guards only: these calls end by themselves (exit 3, ENOENT)
  const ok = await boundedAsync(process.execPath, ['-e', 'process.stdout.write("a \\"b\\" c"); process.exit(3)'], { timeout: HANG_CAP_MS, exe });
  assert.equal(ok.status, 3); assert.equal(ok.stdout, 'a "b" c');
  assert.equal((await boundedAsync('no-such-program-zz', [], { timeout: HANG_CAP_MS, exe })).error?.code, 'ENOENT');
});

// LEAK RED (CI 44141688462 mergelock, 43996467416 queue, Windows): a `jobguard hold` was alive after its test file, its supervisor
// gone. The hold now ends with the held process itself, not only at stdin EOF: here its stdin stays open in THIS process (as an
// inherited pipe end would), the held process exits, and the hold must follow. And holdGone(job) resolves once the hold has exited.
test('jobguard hold: ends when the held process exits even while its stdin stays open; holdGone waits for its exit', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const exe = jobguardExe({ dir: mkTmp('meta-jgh-') });
  assert.ok(exe, 'csc.exe of .NET Framework 4 compiles the helper');
  const held = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore', windowsHide: true });
  await new Promise(r => held.once('spawn', r));
  const hold = spawn(exe, ['hold', String(held.pid), `meta-test-${held.pid}-${Date.now()}`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  try {
    let out = '';
    await new Promise((res, rej) => { hold.stdout.on('data', d => { out += d; if (/^ok/m.test(out)) res(); if (/^err/m.test(out)) rej(new Error(out)); }); hold.once('exit', c => rej(new Error(`hold exited ${c}: ${out}`))); });
    const gone = new Promise(r => hold.once('exit', r));
    held.kill();   // the held process ends; the hold's stdin is still open here
    assert.equal(await timed(gone.then(() => true), 20000, false), true, 'the hold exited with the held process');   // a started hold's reaction: no start inside the bound
  } finally { try { hold.kill(); } catch { /* gone */ } try { held.kill(); } catch { /* gone */ } }
  // CI 44343850063 (queue: a stop right after the start): the supervisor died while its hold started. A hold given a pid that is gone
  // (or reused by a later process) refuses with "err" and exits, its stdin still open here - it never waits on a stranger
  const dead = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  await new Promise(r => dead.once('exit', r));
  const late = spawn(exe, ['hold', String(dead.pid), `meta-test-${dead.pid}-${Date.now()}`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  try {
    let out = ''; late.stdout.on('data', d => { out += d; });
    const code = await timed(new Promise(r => late.once('exit', r)), EXIT_CAP_MS, 'alive');   // its start is inside this wait
    assert.equal(code, 1, `the hold of a gone pid exits 1 (${out.trim()})`); assert.match(out, /^err /m);
  } finally { late.kill(); }   // a no-op (false) once it has exited
  const p = spawn(process.execPath, ['-e', 'process.stdin.resume(); process.stdin.on("end", () => setTimeout(() => process.exit(0), 200))'], { stdio: ['pipe', 'ignore', 'ignore'] });
  await new Promise(r => p.once('spawn', r));
  assert.equal(await holdGone({ proc: p }), true, 'holdGone ends its stdin and resolves at its exit');
  assert.ok(p.exitCode !== null, 'exited before holdGone resolved');
});

// CI-RED-D5B3788 (agnostic delegate --mode, Windows): holdJob compiled the helper with a blocking spawnSync (csc, cap 60 s) right after
// the supervisor's first beat - in a fresh TEMP (every ci-suite file's first run) its heartbeat stopped for the whole compile and a
// 3 s staleMs sweep marked the live parent lost. The compile is async: the event loop (the beat timer) runs through it.
test('jobguard: the first-use csc compile does not block the event loop (the heartbeat beats through it)', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const dir = mkTmp('meta-jgc-');
  let ticks = 0;
  const iv = setInterval(() => { ticks++; }, 5);
  const p = jobguardExeAsync({ dir });
  assert.ok(p instanceof Promise, 'async: returns before the compile ends');
  const exe = await p;
  clearInterval(iv);
  assert.ok(exe && fs.existsSync(exe), 'compiled into the given dir');
  assert.ok(ticks >= 3, `the timer ran ${ticks} time(s) during the compile`);
  assert.equal(await jobguardExeAsync({ dir }), exe, 'cached: the same exe, no second compile');
  assert.equal(jobguardExe({ dir }), exe, 'the sync lookup finds the same cache');
});

// CI-RED-7D65D2D (DEC-383, Windows LEAK RED): a `hold` outlived its supervisor - it waited only for stdin EOF, and while anything
// still held the write end of its stdin it never saw one. The hold also waits on the supervisor's process handle (SYNCHRONIZE) and
// exits on whichever comes first; a supervisor already gone at start = exit at once.
test('jobguard hold exits when its supervisor dies even while its stdin write end stays open elsewhere', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const exe = jobguardExe({ dir: mkTmp('meta-jgp-') });
  assert.ok(exe, 'csc.exe of .NET Framework 4 compiles the helper');
  const sup = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'ignore', windowsHide: true });
  const hold = spawn(exe, ['hold', String(sup.pid), `meta-jgp-${sup.pid}-${Date.now()}`], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const exited = new Promise(r => hold.on('exit', r));
  try {
    let out = '';
    await new Promise((res, rej) => { hold.stdout.on('data', d => { out += d; if (/^(ok|err)/m.test(out)) res(); }); hold.on('exit', () => rej(new Error(`hold exited: ${out}`))); });
    assert.match(out, /^ok/m);
    sup.kill();   // the supervisor dies; this test still holds the hold's stdin write end open
    const r = await timed(exited.then(() => 'exited'), 5000, 'alive');   // a started hold's reaction (it said ok above): no start inside the bound
    assert.equal(r, 'exited', `hold ${hold.pid} still alive 5 s after its supervisor ${sup.pid} died`);
    const gone = spawn(exe, ['hold', String(sup.pid), `meta-jgp-gone-${Date.now()}`], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    const r2 = await timed(new Promise(res => gone.on('exit', () => res('exited'))), EXIT_CAP_MS, 'alive');   // its start is inside this wait
    if (r2 !== 'exited') gone.kill();
    assert.equal(r2, 'exited', 'a hold whose supervisor is already gone exits at once');
  } finally { try { hold.stdin.end(); } catch { /* the hold already exited and closed its stdin: nothing to end, the kills below still run */ } if (hold.exitCode === null) hold.kill(); if (sup.exitCode === null) sup.kill(); }
});

test('K3 round 2: a run the supervisor starts itself (auto-resume) breaks away from the supervisor\'s own job', { skip: process.platform !== 'win32' && 'job objects: Windows only' }, async () => {
  const d = sandbox();
  const id = d.run('mode: handoff-once\nms: 300\n', { policy: { auto_resume_max: 1, trigger_on_exit: false } });
  const next = await runWait(d.state, id, () => loadState(d.state).items[id]?.resume?.next, `${id} resumed`);
  await d.end(next);
  const log = fs.readFileSync(loadState(d.state).items[id].data.log, 'utf8');
  assert.match(log, new RegExp(`auto-resume -> ${next} \\(1/1\\) breakaway`), log);
});

// proc-hygiene (5): the census families under the sweep's evidence rules - parent gone (a reused pid counts as gone), no live run above,
// older than 2 h - each with its evidence; a suspended-at-birth one says so
test('proc-hygiene derelicts: orphaned watchers, git, scans, kill helpers, Claude shells, hooks, job guards; a live parent, a live run, youth or another program spare it', async () => {
  const { derelicts, derelictLine } = await import('../engine/lib/strays.mjs');
  const now = Date.parse('2026-11-19T16:40:00Z'), h = n => now - n * 3600e3;
  const procs = [
    { pid: 1, ppid: 0, name: 'explorer.exe', created: h(50), cmd: 'explorer' },
    { pid: 10, ppid: 999, name: 'tail.exe', created: h(30), cmd: 'tail -n 0 -f C:/Temp/lp-suite.log' },
    { pid: 11, ppid: 999, name: 'grep.exe', created: h(30), cmd: 'grep --line-buffered -E exit=|ALLDONE' },
    { pid: 12, ppid: 998, name: 'git.exe', created: h(5), cmd: 'git -C C:/r rev-parse abc^{tree}', threads: 1, cpu: 0 },
    { pid: 13, ppid: 997, name: 'powershell.exe', created: h(3), cmd: 'powershell.exe -Command "Get-CimInstance Win32_Process | ..."' },
    { pid: 14, ppid: 996, name: 'getprocaddr64.exe', created: h(3), cmd: 'getprocaddr64 ExitProcess 143 5' },
    { pid: 15, ppid: 995, name: 'node.exe', created: h(20), cmd: '"C:/n/node.exe" "C:/norn/engine/bin/norn.mjs" mail check --inject --run RUN-1 --state "C:/s"' },
    { pid: 16, ppid: 994, name: 'bash.exe', created: h(4), cmd: 'bash -c -l source C:/h/.claude/shell-snapshots/snapshot-bash-1.sh' },
    { pid: 17, ppid: 993, name: 'norn-jobguard-0123456789ab.exe', created: h(9), cmd: '"C:\\norn\\bin\\norn-jobguard-0123456789ab.exe" run 120000 - "git ls-tree HEAD"', threads: 1, cpu: 0 },   // the child of a bounded git call
    { pid: 18, ppid: 992, name: 'meta-jobguard-0123456789ab.exe', created: h(9), cmd: 'C:\\norn\\meta-jobguard-0123456789ab.exe run 30000 C:\\r "git status"' },   // the same, the C# helper
    { pid: 20, ppid: 1, name: 'git.exe', created: h(9), cmd: 'git fetch' },   // parent alive
    { pid: 21, ppid: 999, name: 'git.exe', created: h(1), cmd: 'git status' },   // young
    { pid: 22, ppid: 999, name: 'grep.exe', created: h(9), cmd: 'grep foo' },   // not a watcher
    { pid: 23, ppid: 999, name: 'Code.exe', created: h(9), cmd: 'code' },   // not a family
    { pid: 24, ppid: 999, name: 'meta-jobguard-0123456789ab.exe', created: h(9), cmd: 'C:\\norn\\meta-jobguard-0123456789ab.exe hold 31 meta-run-31-1' },   // holds a run's job
    { pid: 30, ppid: 31, name: 'tail.exe', created: h(9), cmd: 'tail -f x' },   // under a live run
    { pid: 31, ppid: 999, name: 'node.exe', created: h(9), cmd: 'supervisor.mjs' },
    { pid: 40, ppid: 41, name: 'git.exe', created: h(9), cmd: 'git log' },   // its parent pid now names a YOUNGER process: reused = gone
    { pid: 41, ppid: 1, name: 'notepad.exe', created: h(1), cmd: 'notepad' },
  ];
  const d = derelicts(procs, { live: new Set([31]), now, self: -1 });
  assert.deepEqual(d.map(x => [x.pid, x.kind]), [[10, 'watcher'], [11, 'watcher'], [12, 'git'], [13, 'process-scan'], [14, 'kill-helper'], [15, 'mail-hook'], [16, 'shell'], [17, 'jobguard'], [18, 'jobguard'], [40, 'git']]);
  assert.match(derelictLine(d.find(x => x.pid === 12)), /^derelict git pid 12 git\.exe: parent 998 gone, no live run above it, 5\.0 h old, suspended at birth \(1 thread, no CPU\): stop it \(taskkill \/PID 12 \/F \| kill 12\)$/, 'the advice ends one process, never taskkill /T (RM-a-90)');
  assert.match(derelictLine(d.find(x => x.pid === 17)), /^derelict jobguard pid 17 norn-jobguard-0123456789ab\.exe: parent 993 gone, .*, suspended at birth \(1 thread, no CPU\): stop it/);
  assert.doesNotMatch(d.find(x => x.pid === 10).evidence, /suspended/);
});

test('S5 doctor strays: old headless browsers / node in an ended run\'s worktree with no live run above them; live, young or unrelated ones are not', async () => {
  const { strays, strayLine } = await import('../engine/lib/strays.mjs');
  const now = Date.parse('2026-11-09T12:00:00Z'), h = n => now - n * 3600e3;
  const procs = [
    { pid: 1, ppid: 0, name: 'explorer.exe', created: h(50), cmd: 'explorer' },
    { pid: 10, ppid: 999, name: 'msedge.exe', created: h(10), cmd: 'msedge.exe --headless=new --user-data-dir=X' },        // orphan: stray
    { pid: 11, ppid: 10, name: 'msedge.exe', created: h(10), cmd: 'msedge.exe --type=renderer --headless' },                // its child: stray too
    { pid: 12, ppid: 1, name: 'msedge.exe', created: h(10), cmd: 'msedge.exe' },                                              // a person's browser
    { pid: 20, ppid: 30, name: 'msedge.exe', created: h(10), cmd: 'msedge.exe --headless' },                                 // under a live run
    { pid: 30, ppid: 1, name: 'node.exe', created: h(10), cmd: 'node supervisor.mjs' },
    { pid: 40, ppid: 999, name: 'node.exe', created: h(9), cmd: 'node C:\\wt\\vis\\tools\\shot.mjs' },                         // ended run's worktree
    { pid: 41, ppid: 999, name: 'node.exe', created: h(9), cmd: 'node C:\\meta\\engine\\bin\\norn.mjs dash' },                // the dash: not a run's
    { pid: 42, ppid: 999, name: 'node.exe', created: h(9), cmd: 'node C:\\wt\\vis-dlv\\x.mjs' },                              // another worktree (prefix only)
    { pid: 50, ppid: 999, name: 'msedge.exe', created: h(2), cmd: 'msedge.exe --headless' },                                 // young
  ];
  const s = strays(procs, { live: new Set([30]), ended: [{ run: 'RUN-7', worktree: 'c:/wt/vis', ts: 'x' }], now, self: -1 });
  assert.deepEqual(s.map(x => [x.pid, x.kind, x.run]), [[10, 'browser', null], [11, 'browser', null], [40, 'node', 'RUN-7']]);
  assert.match(strayLine(s[2]), /pid 40 node\.exe 9 h old, no live run \(worktree of ended RUN-7\): stop it \(taskkill \/PID 40 \/F \| kill 40\)$/);
});

test('S5 durable lane output: a --notes path under a gitignored folder of the worktree = a recorded start warning; elsewhere none', async () => {
  const d = sandbox();
  repo(d.wt);
  fs.writeFileSync(path.join(d.wt, '.gitignore'), 'ux/\n'); fs.mkdirSync(path.join(d.wt, 'ux'));
  const notes = path.join(d.wt, 'ux', 'NOTES.md');
  const r = startRun({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt, notes, hbMs: 150,
    policy: { auto_resume_max: 0, trigger_on_exit: false }, budget: {}, brief: d.brief('mode: done\n') });
  assert.match(r.warnings?.[0] || '', /gitignored.*worktree remove/);
  await d.end(r.run);
  assert.deepEqual(loadState(d.state).items[r.run].data.warnings, r.warnings);
  const ok = d.run('mode: done\n');   // notes outside the worktree
  await d.end(ok);
  assert.equal(loadState(d.state).items[ok].data.warnings, undefined);
});

// RM-b-106 S6: a check-in that ends non-DONE (crash / limit / an empty final) is run again at once on the first member of its seats_left,
// which carries the rest; the new run records fallback_of and becomes the gate baseline. A DONE check-in, or one with nothing left, is not run again.
const ckRun = (d, brief, left) => d.run(brief, { kind: 'checkin', lane: 'checkin', lock: false, notes: undefined, ...(left ? { seats_left: left } : {}) });
const seat = (d, model, brief) => ({ executor: 'fake', model, effort: 'medium', brief: d.brief(brief) });   // the fake stands in for every member
const reRunOf = (d, id) => runWait(d.state, id, () => Object.values(loadState(d.state).items).find(i => i.kind === 'run' && i.data.fallback_of === id), `the re-run of ${id}`);
const reRuns = (d, id) => Object.values(loadState(d.state).items).filter(i => i.kind === 'run' && i.data.fallback_of === id).length;

test('S6 (j) a check-in that crashes is run again on the first member left: fallback_of, the rest carried, the gate baseline moved', async () => {
  const { readGate, noteCheckin } = await import('../engine/lib/gate.mjs');
  const d = sandbox();
  const id = ckRun(d, 'mode: crash\n', [seat(d, 'm-two', 'mode: done\n'), seat(d, 'm-three', 'mode: done\n')]);
  const started = Date.parse(loadState(d.state).items[id].created) - 40 * 60000, wait = 76 * 60000;   // as if it had run 40 minutes when it crashed
  noteCheckin(d.state, { run: id, start: new Date(started).toISOString(), live: { band: 1 }, budget: { max_codex: 2 }, forced: true, quiet_n: 1, mail: ['mail:MAIL-1'], due: new Date(started + wait).toISOString() });
  assert.equal((await d.end(id)).data.outcome, 'crash');
  const fb = await reRunOf(d, id);
  assert.equal(fb.data.kind, 'checkin'); assert.equal(fb.data.model, 'm-two');
  const spec = await runWait(d.state, fb.id, () => { try { return JSON.parse(fs.readFileSync(path.join(d.state, 'runs', fb.id + '.spec.json'), 'utf8')); } catch { return null; } }, `${fb.id}'s spec`);   // its supervisor writes it: not there yet, or half written
  assert.deepEqual(spec.seats_left.map(s => s.model), ['m-three']);
  assert.equal((await d.end(fb.id)).data.outcome, 'done');
  const g = readGate(d.state);
  assert.equal(g.run, fb.id); assert.deepEqual(g.live, { band: 1 }); assert.deepEqual(g.caps, { max_codex: 2 }); assert.equal(g.quiet_n, 1); assert.deepEqual(g.mail, ['mail:MAIL-1']);
  assert.equal(Date.parse(g.last.due) - Date.parse(g.start), wait, 'the wait for the next one counts from the run that is the baseline now');
  assert.equal(reRuns(d, fb.id), 0, 'it ended done: no third run');
});

test('S6 (k) a second failure goes on to the next member', async () => {
  const d = sandbox();
  const id = ckRun(d, 'mode: crash\n', [seat(d, 'm-two', 'mode: crash\n'), seat(d, 'm-three', 'mode: done\n')]);
  const two = await reRunOf(d, id);
  assert.equal(two.data.model, 'm-two'); assert.equal((await d.end(two.id)).data.outcome, 'crash');
  const three = await reRunOf(d, two.id);
  assert.equal(three.data.model, 'm-three'); assert.equal((await d.end(three.id)).data.outcome, 'done');
});

test('S6 (l) a check-in that ends done with a final starts no re-run', async () => {
  const d = sandbox();
  const ok = ckRun(d, 'mode: done\n', [seat(d, 'm-two', 'mode: done\n')]);
  await d.end(ok);   // its supervisor is gone: a re-run it would start is on disk by now
  assert.equal(reRuns(d, ok), 0);
});

test('S6 (m) with nothing left a failed check-in starts no re-run', async () => {
  const d = sandbox();
  const id = ckRun(d, 'mode: crash\n');
  assert.equal((await d.end(id)).data.outcome, 'crash');
  assert.equal(reRuns(d, id), 0);
});

test('S6 (n) a member left whose start is refused (its limit opened since the tick read it) is passed over: the one after it runs the check-in', async () => {
  const d = sandbox();
  // codex-sol out of quota for an hour (the record a limit exit writes): startRun refuses it before anything starts
  const s = record(d.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'codex', executor: 'codex-sol', lane: 'x' } });
  record(d.state, { kind: 'run', ev: 'end', id: s.id, by: 'launcher', data: { exit: 1, outcome: 'limit', reset: new Date(Date.now() + 3600e3).toISOString(), limit_line: 'try again later' } });
  const id = ckRun(d, 'mode: crash\n', [{ ...seat(d, 'm-two', 'mode: done\n'), executor: 'codex-sol' }, seat(d, 'm-three', 'mode: done\n')]);
  const first = await d.end(id);
  assert.equal(first.data.outcome, 'crash');
  const next = await reRunOf(d, id);
  assert.equal(next.data.model, 'm-three'); assert.equal(next.data.executor, 'fake');
  assert.equal((await d.end(next.id)).data.outcome, 'done');
  assert.equal(reRuns(d, id), 1, 'one re-run: the refused member started nothing');
  const log = fs.readFileSync(loadState(d.state).items[id].data.log, 'utf8');   // its supervisor is gone (d.end): the log is whole
  assert.match(log, /check-in on fake crash: the run again on codex-sol failed: limit: codex-sol out of quota until /);
  assert.ok(log.includes(`check-in on fake crash -> run again on fake ${next.id}`), log);
});

// CI-RED-18A9C0A R2 (a helper run on CI: "RUN-2 lost (heartbeat 5 s old)"): the supervisor's OS start-time probe (a PowerShell
// spawn on Windows, 0.5-2.4 s on a slow runner) ran SYNC before its first beat - until it returned only the launcher's birth hb
// existed and a 3 s staleMs sweep marked the healthy run lost. META_TEST_PROBE_DELAY_MS makes the probe slower than staleMs.
// RM-a-116 (RUN-a-2741): a sweep from the run's start also timed the supervisor's own node start, seconds on a loaded machine. The fix is
// an order - the first beat before the probe's end - so the test waits on that order, and sweeps only from the first beat on.
test('a slow start-time probe: the supervisor beats before its probe ends - no lost sweep while it runs; the end names the start time once known', async () => {
  const d = sandbox();
  const prev = process.env.META_TEST_PROBE_DELAY_MS;
  process.env.META_TEST_PROBE_DELAY_MS = '4500';
  let id;
  try { id = d.run('mode: done\n'); } finally { if (prev === undefined) delete process.env.META_TEST_PROBE_DELAY_MS; else process.env.META_TEST_PROBE_DELAY_MS = prev; }
  // the launcher writes the hb once with the supervisor's pid; every other write is the supervisor's own beat. A beat with no
  // supervisor_started came before the probe ended (a probe run sync before the first beat made every beat carry it)
  const early = new Set(), hb = () => { try { return JSON.parse(fs.readFileSync(hbPath(d.state, id), 'utf8')); } catch { return null; /* no hb (removed at the end) or a torn read: the next poll looks again */ } };
  await runWait(d.state, id, () => { const h = hb(); if (h?.supervisor_pid && h.supervisor_started === undefined) early.add(h.ts); return early.size >= 2; }, `${id}: a supervisor beat before its probe ended`);
  // the staleMs is under test: below the probe's 4.5 s, so a probe that stopped the beats would go stale
  const swept = [];
  const it = await runWait(d.state, id, () => { swept.push(...sweepLost(d.state, { staleMs: 3000 })); const x = loadState(d.state).items[id]; return settled(x) && x; }, `${id} settled`);
  assert.deepEqual(swept, [], 'never swept lost while its probe ran');
  const end = it.history.find(h => h.ev === 'end')?.data;
  assert.equal(end?.outcome, 'done', JSON.stringify(it.history.map(h => h.ev)));
  assert.ok(Number.isFinite(end.supervisor_started), 'the end waits for the start time and names it');
});

// NORN-RUST-FRESH + NORN-PART-START: the Rust parts a run reads are built before the executor starts; the supervisor's PATH has no
// cargo, so no real cargo runs. This engine's own part that cannot be had is the run's ONE reason and the executor is never spawned:
// a copy of this engine outside git has its own empty store, so its norn-hook (a mail-hook run reads it) is missing. A lane worktree's
// own part is that branch's business: a Norn checkout whose engine/hook-rs differs from this engine's, its entry the real norn-hook of
// this store answering another source (a branch behind main's part contract), starts its run; the Done check at the end still names
// that part as its problem. The real norn-hook is built in the file's test.before, never inside the step
const noCargo = fn => {
  const sep = process.platform === 'win32' ? ';' : ':', old = process.env.PATH;
  const hasCargo = dir => ['cargo', 'cargo.exe'].some(n => fs.existsSync(path.join(dir.replace(/"/g, ''), n)));
  try { process.env.PATH = old.split(sep).filter(x => x && !hasCargo(x)).join(sep); return fn(); } finally { process.env.PATH = old; }
};
test('run start: this engine\'s own Rust part that cannot be had = stopped on ONE reason, no executor', async () => {
  const d = sandbox(), eng = path.join(d.t, 'copy', 'engine');
  fs.cpSync(path.join(import.meta.dirname, '..', 'engine'), eng, { recursive: true, filter: f => path.basename(f) !== 'target' });
  const { startRun: startCopy } = await import(pathToFileURL(path.join(eng, 'lib', 'runs.mjs')).href);
  const id = noCargo(() => startCopy({ state: d.state, locksDir: d.locks, executor: 'fake', lane: 'demo', worktree: d.wt, notes: d.notes, hbMs: 150, mail_hook: true,
    policy: { auto_resume_max: 0, trigger_on_exit: false, slop: { enabled: false } }, budget: {}, brief: d.brief('mode: done\n') }).run);
  const e = (await d.end(id)).data;
  assert.equal(e.outcome, 'stopped');
  assert.match(e.why, /^the run did not start: norn-hook \(the per-tool-call hooks of every claude run\) cannot build: cargo is not on PATH \(install Rust: https:\/\/rustup\.rs\); build command: cargo build --release --locked /);
  assert.equal(e.rust, e.why.replace('the run did not start: ', ''));
  assert.equal(e.pid, null, 'the executor was never spawned');
});
test('run start: a lane worktree\'s part behind main\'s contract is logged and the run starts; its Done check names that part', async () => {
  const { partsOf, srcOf, binOf } = await import('../engine/lib/rustbin.mjs');
  const d = sandbox();
  repo(d.wt);
  const src = srcOf('hook', path.join(d.wt, 'engine'));
  fs.cpSync(srcOf('hook'), src, { recursive: true, filter: f => path.basename(f) !== 'target' });
  fs.writeFileSync(path.join(src, 'OLDER.txt'), 'a branch behind main\n');
  const [part] = partsOf({ parts: [], worktree: d.wt });
  assert.notEqual(path.basename(part.exe), path.basename(binOf('hook')), 'the worktree part has other sources');
  fs.mkdirSync(path.dirname(part.exe), { recursive: true }); fs.copyFileSync(binOf('hook'), part.exe);   // its own temp store, never the shared one
  const id = noCargo(() => d.run('mode: done\n', { policy: { auto_resume_max: 0, trigger_on_exit: false, slop: { enabled: false } }, dod: { ready: { scope: ['**'], tests: '`node -e 0`' } }, dodOf: 'RUN-0' }));
  const e = (await d.end(id)).data;
  assert.ok(Number.isInteger(e.pid), `the executor ran: ${JSON.stringify(e)}`);
  assert.equal(e.rust, undefined, 'the worktree part is no start reason');
  const log = fs.readFileSync(loadState(d.state).items[id].data.log, 'utf8');
  assert.match(log, /rust: norn-hook .*the run starts without that worktree part/s);
  assert.equal(e.outcome, 'stopped');
  assert.match(e.dod.rust, /norn-hook/, 'the Done check names the wrong part');
  assert.match(e.why, /^Done check failed: .*Rust part: norn-hook/);
});

// controller-window H1b (D6, W5 GAP 2, RUN-b-1876): the run-end `norn lane land` ran with its output ignored, so the run log said only
// "land triggered" and a landing that did not happen could be read nowhere. Its lines (path to main: pushed / held / stuck, mergeq
// started, an error) and its exit are now in the run log
test('a DONE lane run\'s end land: its output lines and its exit are in the run log', async () => {
  const d = sandbox(), pf = path.join(d.t, 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'demo', title: 'demo', root: d.wt }));
  const id = d.run('mode: done\n', { tick: [process.execPath, '-e', ''], ctx_from: pf });
  await d.end(id);
  const log = () => fs.readFileSync(JSON.parse(fs.readFileSync(path.join(d.state, 'runs', `${id}.spec.json`), 'utf8')).log, 'utf8');
  const pid = Number(log().match(/lane demo land triggered pid (\d+)/)?.[1]);
  assert.ok(pid, log());
  await waitFor(() => /lane demo land: exit \d+/.test(log()), { producer: () => alive(pid), what: 'the land\'s lines in the run log' });
  assert.match(log(), /Z lane demo land: lane demo: nothing on its path to main\r?\n.*Z lane demo land: exit 0\r?\n/s);
});
