// CI-47296009694 (after dash-speed #425): on Windows the dashboard kept its project's state folder open after close(), and the fixture's
// rmSync failed EPERM on state/kestrel. The machine-wide refresher starts children at boot (`norn deliverables --state`, plan, road, git;
// the deliverables child writes its cache into the state folder) and the store polls hold logs open; close() left both running. Here
// close() must leave no child, no pending fs request and no open file: what Windows refuses to delete under, on every platform.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { fixture, SID } from './helpers/dash-fixture.mjs';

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
