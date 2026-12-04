// CI-47296009694 (after dash-speed #425): on Windows the dashboard kept its project's state folder open after close(), and the fixture's
// rmSync failed EPERM on state/kestrel. The machine-wide refresher starts children at boot (`norn deliverables --state`, plan, road, git;
// the deliverables child writes its cache into the state folder) and the store polls hold logs open; close() left both running. Here
// close() must leave no child, no pending fs request and no open file: what Windows refuses to delete under, on every platform.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fixture } from './helpers/dash-fixture.mjs';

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
