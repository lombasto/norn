// CI-47296009694 (after dash-speed #425): on Windows the dashboard kept its project's state folder open after close(), and the fixture's
// rmSync failed EPERM on state/kestrel. The machine-wide refresher starts children at boot (`norn deliverables --state`, plan, road, git;
// the deliverables child writes its cache into the state folder) and the store polls hold logs open; close() left both running. Here
// close() must leave no child, no pending fs request and no open file: what Windows refuses to delete under, on every platform.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { loadFolder } from '../engine/lib/folder.mjs';
import { fixture, SID } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { timed } from './helpers/race.mjs';
import { run, endKid } from '../engine/dash/kid.mjs';

// the handles that hold a path open: a child process (its cwd, the files it writes) and an fs request or file handle mid-flight
const holding = () => process.getActiveResourcesInfo().filter(r => /^(ProcessWrap|FSReq|FileHandle)/.test(r));

test('close() ends the refresher children and the store polls: no handle in the state dir after it, rmSync deletes the root', async () => {
  const f = await fixture();
  // the store polled (a GET polls it) while the boot refresh has its children running: close in the middle of both
  assert.equal((await f.get('/api/lanes?project=kestrel')).status, 200);
  await f.app.feeds.close(); await f.app.close();
  await new Promise(r => setTimeout(r, 0));   // an exited child's handle is released in the loop's close phase, after this turn
  assert.deepEqual(holding(), [], 'close() returned with these still open');
  fs.rmSync(f.root, { recursive: true });   // no force, no retry: an open handle under the root fails here on Windows (EPERM)
  assert.equal(fs.existsSync(f.root), false);
});

// CI-47312402564 (feed-activity-dash, Windows): the same EPERM after a replayed feed. An exited claude run with a worktree, a brief and
// notes (feed-activity-dash's claudeRun): its head reads all three and asks git for the worktree's last commit, on the hub's timer
test('close() after a replayed feed (/api/feed?full=1 on an exited run): no handle left, rmSync deletes the root', async () => {
  const f = await fixture({ dash: { feedPollMs: 40, feedLingerMs: 150 } });
  const wt = path.join(f.root, 'wt-act').split(path.sep).join('/'), brief = path.join(f.root, 'brief-act.md'), notes = path.join(f.root, 'NOTES-act.md');
  fs.mkdirSync(wt); fs.writeFileSync(brief, '# task\n## Checklist\n1. **Now**, one sentence\n'); fs.writeFileSync(notes, '- Now: done\n');
  const r = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', session_id: SID, worktree: wt, brief, notes } });
  record(f.pa.state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 0, outcome: 'done' } });
  // the replay ends by itself (the run has ended): the hub's `end` is the stream's last event
  const body = await new Promise((ok, no) => http.get(`${f.url}/api/feed?project=kestrel&run=${r.id}&full=1`, { agent: false }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => ok(t)); }).on('error', no));
  assert.match(body, /event: head/); assert.match(body, /event: end/);
  await f.app.feeds.close(); await f.app.close();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(holding(), [], 'close() returned with these still open');
  fs.rmSync(f.root, { recursive: true });
  assert.equal(fs.existsSync(f.root), false);
});

// dash-close-kids S1 (RM-b-107): a `git` killed ~100-150 ms after its spawn on Windows (the Git\cmd wrapper) leaves its inner git.exe
// suspended holding the child's stdio pipes: Node sends the child's `exit` but never its `close`, and close() waited for `close` with no
// bound. The same on every platform: a node child that hands its stdio to a detached grandchild and waits; the grandchild sleeps
// (CHILD's argv: the file it writes the grandchild's pid to). A row's own timeout is what a hang hits; `after` ends every grandchild
const CHILD = "const { spawn } = require('node:child_process'); const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'inherit' }); require('node:fs').writeFileSync(process.argv[1], String(g.pid)); setInterval(() => {}, 1000);";
const ROUTES = await loadFolder(new URL('../engine/dash/routes/', import.meta.url)), grandkids = new Set();
after(() => { for (const p of grandkids) try { process.kill(p); } catch { /* the row already ended it (ESRCH): the next pid is tried */ } });
const alive = pid => { try { process.kill(pid, 0); return true; } catch { /* signal 0 failed: no such process (ESRCH), so it is gone */ return false; } };
// a fixture whose dashboard hands its context to the row (o.routes: a list in loadFolder's shape), and a grandchild-holding child started
// through cx.kid or cx.run: its promise, the ChildProcess and the grandchild's pid once both run
const withCx = async () => { let cx; const f = await fixture({ dash: { routes: [...ROUTES, { name: 'probe', file: 'probe.mjs', mod: { default: c => { cx = c; return {}; } } }] } }); return { f, cx }; };
const holdingKid = async (start, kids) => {
  const pidFile = path.join(mkTmp('dash-kid-'), 'grandchild.pid'), before = new Set(kids), p = start(process.execPath, ['-e', CHILD, pidFile]).then(v => ({ v }), e => ({ e }));
  const child = [...kids].find(c => !before.has(c));
  while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, 'utf8')) await new Promise(r => setTimeout(r, 20));
  const gpid = Number(fs.readFileSync(pidFile, 'utf8')); grandkids.add(gpid); return { p, child, gpid };
};
// the handles of that child left in this process: the ChildProcess itself and its three stdio pipes
const heldOf = c => process._getActiveHandles().filter(h => h === c || [c.stdin, c.stdout, c.stderr].includes(h)).map(h => h === c ? 'ChildProcess' : h === c.stdin ? 'stdin' : h === c.stdout ? 'stdout' : 'stderr');

test('close() returns while a killed child\'s grandchild still holds its pipes (its exit, not its close, ends the wait)', { timeout: 30000 }, async () => {
  const { f, cx } = await withCx(), { gpid } = await holdingKid(cx.kid, cx.kids);
  await f.app.feeds.close(); await f.app.close();
  assert.equal(alive(gpid), true, 'the grandchild was still alive when close() resolved');
  process.kill(gpid); await f.done();
});

test('after that close() the process holds nothing of the child and its promise is rejected, saying the dashboard closed', { timeout: 30000 }, async () => {
  const { f, cx } = await withCx(), { p, child, gpid } = await holdingKid(cx.kid, cx.kids);
  await f.app.feeds.close(); await timed(f.app.close(), 5000);   // bounded: the row above is the one for a close that does not return
  await new Promise(r => setTimeout(r, 0));   // a destroyed pipe's handle is released in the loop's close phase
  assert.deepEqual(heldOf(child), [], 'close() returned with these of the child still open');
  assert.equal(cx.kids.size, 0, 'kids emptied');
  const r = await timed(p, 5000, 'pending');
  assert.notEqual(r, 'pending', 'the helper\'s promise for the child settled'); assert.match(r.e?.message ?? '', /dashboard closed/);
  process.kill(gpid); await f.done();
});

// CI-49230098898: a child that exited 0 but that close()'s endKid cut before its stdout was read is no good answer (an ubuntu runner read
// '' and JSON.parse threw in the roadmap build). The child's stdout is paused at once so its output stays unread at its exit
const SMALL_JSON = "process.stdout.write(JSON.stringify({ rows: Array.from({ length: 20 }, (_, i) => ({ i, t: 'x'.repeat(10) })) }))";
test('CI-49230098898: a child endKid ended after its exit 0, its stdout unread, rejects saying the dashboard closed', { timeout: 30000 }, async () => {
  const mine = new Set(), p = run(process.execPath, ['-e', SMALL_JSON], { kids: mine }).then(v => ({ v }), e => ({ e })), [child] = mine;
  child.stdout.pause(); await new Promise(r => (child.exitCode !== null ? r() : child.once('exit', r)));
  await endKid(child); const r = await timed(p, 5000, 'pending');
  assert.notEqual(r, 'pending'); assert.match(r.e?.message ?? `resolved with ${JSON.stringify(r.v)}`, /dashboard closed/);
});
test('CI-49230098898: the same child with nothing ended resolves with its whole stdout', { timeout: 30000 }, async () => {
  assert.equal(JSON.parse(await run(process.execPath, ['-e', SMALL_JSON])).rows.length, 20);
});

test('run\'s timeout frees the child\'s pipes: no handle of it once its promise rejected, though the grandchild lives', { timeout: 30000 }, async () => {
  const { f, cx } = await withCx(), mine = new Set(), { p, child, gpid } = await holdingKid((exe, args) => cx.run(exe, args, { timeout: 1500, kids: mine }), mine);
  assert.match((await p).e?.message ?? '', /timed out/);
  await timed(new Promise(r => (mine.size ? child.once('close', r) : r())), 5000);   // the pipes are destroyed at exit; their close comes in a turn or two
  await new Promise(r => setTimeout(r, 0));
  assert.equal(alive(gpid), true, 'the grandchild still runs');
  assert.deepEqual(heldOf(child), [], 'the timed-out child\'s handles still open');
  assert.equal(mine.size, 0, 'kids emptied');
  process.kill(gpid); await f.done();
});
