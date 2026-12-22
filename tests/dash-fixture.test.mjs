// The dashboard fixture's own contract: its get / post reach the in-process server however long the test process stalls between them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fixture } from './helpers/dash-fixture.mjs';
import { timed } from './helpers/race.mjs';
import { waitFor } from './helpers/wait.mjs';

// CI-44593815866: the server shares this process's event loop; a step that stalls it past the server's keep-alive timeout (5 s; a
// sync record on a starved Windows runner) left fetch's pooled socket due for the server's close, so the next request was reset
// (ECONNRESET). Two stalled rounds: the race hits the round whose socket was reused.
test('the fixture: requests after the loop stalled past the server keep-alive timeout still reach the server (no pooled socket)', async () => {
  const f = await fixture(), stall = () => { const t = Date.now(); while (Date.now() - t < f.app.server.keepAliveTimeout + 1000) { /* a stalled loop */ } };
  try {
    for (let i = 0; i < 2; i++) {
      assert.equal((await f.get(`/api/home?project=${f.pa.name}`)).status, 200);
      stall();
      assert.equal((await f.post('/api/chat/approve', { project: f.pa.name, id: 'AP-00000000', verdict: 'approve' })).status, 404);
    }
  } finally { await f.done(); }
});

// 22 December: a page open on a thread with an owner line keeps its chat warm, and the fixture named no program: the page rows started the `claude` of PATH
test('the fixture starts no vendor CLI: the page that warms a chat finds no program, as on a CI runner', { timeout: 60000 }, async () => {
  const f = await fixture(), thread = path.join(f.pa.state, 'chat', 'thread.jsonl'), ac = new AbortController();
  const stop = () => fs.readFileSync(thread, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).find(l => l.kind === 'stop');
  fs.mkdirSync(path.dirname(thread), { recursive: true }); fs.writeFileSync(thread, JSON.stringify({ kind: 'owner', text: 'hello' }) + '\n');
  try {
    assert.equal((await f.get('/api/chat/tail?project=kestrel')).status, 200, 'the tail makes the chat');
    const page = await fetch(f.url + '/api/stream?project=kestrel', { signal: ac.signal }); assert.equal(page.status, 200);
    await waitFor(stop, { what: 'the stop line of the warm start' });
    assert.equal(stop().why, 'spawn'); assert.match(stop().err, /no-vendor-cli/);
  } finally { ac.abort(); await f.done(); }
});

// fixture-bounds S1 (CI 47894681053): inbox-live ran into its 240 s timeout with no message, then held its file past the 600 s cap: the
// feed hub's close, awaited without a bound in restart and done(), waited on a tick or join that never settled. Each fails in its bound
// naming what was open, and done() still closes the server (its listener held the file).
test('the fixture: a feed hub close that never settles fails restart and done within the bound, naming what was open, the server closed', async () => {
  const f = await fixture({ closeMs: 500 }), feeds = f.app.feeds, real = feeds.close, app = f.app, close = app.close; let release, closed;
  feeds.close = () => new Promise(() => { /* a tick or join that never settles */ });
  // CI-49851104273: the dashboard's own close outlasts the bound too (a boot refresher's road show child on a slow runner): held here, so done() names both, the feed hub first
  const held = new Promise(r => { release = r; }); app.close = () => (closed = held.then(close));
  try {
    const r = await timed(f.restart().then(() => 'restarted', e => e.message), 10000, 'HUNG');
    assert.equal(r, 'restart: the feed hub did not close within 0.5 s: a tick or join still mid-read (0 tailer(s) polling, 0 feed client(s) when the close began)');
    const d = await timed(f.done().then(() => 'done', e => e.message), 10000, 'HUNG');
    assert.match(d, /^done: the feed hub did not close within 0\.5 s: a tick or join still mid-read.*; done: the dashboard did not close within 0\.5 s/, d);
    assert.equal(f.app.server.listening, false, 'done() closed the server all the same');
  } finally { feeds.close = real; app.close = close; release(); await real(); await closed; if (f.app.server.listening) await f.app.close(); fs.rmSync(f.root, { recursive: true, force: true }); }
});

// dash-close-kids S1 (RM-b-107): done() awaited app.close() with no bound (restart bounded it): a close held by a child that never sent
// `close` sat to the file's 600 s cap and named no row. It fails in closeMs naming the children still in the dashboard's kids, by their
// command, and the connections still open, and closes the server all the same.
test('the fixture: an app.close that never settles fails done within the bound, naming the children and connections, the server closed', async () => {
  const f = await fixture({ closeMs: 500 }), real = f.app.close, c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore', windowsHide: true });
  f.app.kids.add(c); f.app.close = () => new Promise(() => { /* a child whose close never comes */ });
  try {
    const d = await timed(f.done().then(() => 'done', e => e.message), 10000, 'HUNG');
    // the boot refresher's own children (norn deliverables, road) may still be in kids beside the row's: the count is not fixed
    assert.match(d, /^done: the dashboard did not close within 0\.5 s: \d+ child\(ren\) still running \(.*node -e setTimeout/, d);
    assert.match(d, /, \d+ connection\(s\) still open on it$/, d);
    assert.equal(f.app.server.listening, false, 'done() closed the server all the same');
  } finally { c.kill(); f.app.kids.delete(c); f.app.close = real; await real(); fs.rmSync(f.root, { recursive: true, force: true }); }
});
