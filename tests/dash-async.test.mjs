// META-DASH-ASYNC R1 (DEC-338): the dash server does no sync I/O on its request / stream paths - a stalled fs read delays only its
// own request, never the event loop that serves every other request (the Windows-CI stall: readFileSync in openCards via
// /api/projects blocked the loop 1041 ms). Node docs (fs): the sync forms block the event loop; fs.promises runs on the threadpool.
// Toy: the read of one file is stalled (sync form = the thread blocks 1 s, promise form = the promise waits on a gate the test holds);
// a concurrent request to another route must answer while the gate is still shut, and the stalled read must be a promise read.
// dash-async-load S1: the claims are judged by the order of events and the stall's own counters, not by the runner's clock (PR #565
// and CI 47615250519: "/ui.mjs answered in 103 ms (171 ms after...)", limits of 100 / 400 ms a loaded runner's real loop missed).
// Sandbox only: the shared dash fixture (temp dirs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './helpers/dash-fixture.mjs';
import { timed } from './helpers/race.mjs';
import { record } from '../engine/lib/records.mjs';

const STALL_MS = 1000;
// a backstop only, never the measure: a serialised server would leave the concurrent request waiting on the gate for ever, so the
// wait is cut here to turn that hang into a red. A loaded runner serves a static file or a small JSON in well under 30 s.
const HANG_MS = 30000;
/** stall every read (sync or promise) of a path for which hit(path) is true; returns the counters, the gate and the undo. A sync read
 * cannot wait on a promise, so it blocks the thread STALL_MS (what a sync read on a slow disk does); a promise read waits until the
 * test calls open(). entered settles at the first stalled read. dash-speed S5: a log is read by the dashboard's state store
 * (livestate.mjs: fs.promises.open, then the appended bytes), so the promise open stalls too */
function stallReads(hit) {
  const sync = fs.readFileSync, prom = fs.promises.readFile, open = fs.promises.open, n = { sync: 0, async: 0 };
  let go, at; const gate = new Promise(r => { go = r; }), entered = new Promise(r => { at = r; });
  const is = p => typeof p === 'string' && hit(path.resolve(p));
  fs.readFileSync = function (p, ...a) {
    if (is(p)) { n.sync++; at(); const end = Date.now() + STALL_MS; while (Date.now() < end) { /* a blocked syscall */ } }
    return sync.call(this, p, ...a);
  };
  fs.promises.readFile = async function (p, ...a) {
    if (is(p)) { n.async++; at(); await gate; }
    return prom.call(this, p, ...a);
  };
  fs.promises.open = async function (p, ...a) {
    if (is(p)) { n.async++; at(); await gate; }
    return open.call(this, p, ...a);
  };
  return { n, entered, open: go, undo: () => { go(); fs.readFileSync = sync; fs.promises.readFile = prom; fs.promises.open = open; } };
}

const CASES = [
  // [the stalled route, the file whose read stalls (under the kestrel state), the concurrent route]
  ['/api/projects', s => path.join(s, 'instructions', 'rules.json'), '/ui.mjs'],
  ['/api/inbox?project=kestrel', s => path.join(s, 'records.jsonl'), '/api/timing'],
  ['/api/inbox?project=kestrel', s => path.join(s, 'records.jsonl'), '/ui.mjs'],
];

for (const [slow, fileOf, fast] of CASES) {
  test(`a stalled read in ${slow} does not delay a concurrent ${fast}`, async () => {
    const f = await fixture();
    const rules = path.join(f.pa.state, 'instructions', 'rules.json');
    fs.mkdirSync(path.dirname(rules), { recursive: true });
    fs.writeFileSync(rules, JSON.stringify({ at: new Date().toISOString(), rules: [], retired: [], cards: [] }));
    const target = path.resolve(fileOf(f.pa.state));
    assert.ok(fs.existsSync(target), `fixture has ${target}`);
    try {
      await fetch(f.url + slow).then(r => r.text()); await fetch(f.url + fast).then(r => r.text());   // warm (module / JIT)
      // a new record: the server's cached fold is stale, so the stalled request must read the records file again
      record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a fresh record', via: 'chat' } });
      const s = stallReads(p => p.toLowerCase() === target.toLowerCase());
      try {
        let released = false, slowDone = false;
        const a = fetch(f.url + slow).then(async r => { const body = await r.text(); slowDone = true; return { status: r.status, body, afterOpen: released }; });
        // the slow request is inside its stalled read once entered settles (or it answered without reading the file: judged below)
        await Promise.race([s.entered, a]);
        assert.ok(s.n.sync + s.n.async >= 1, `the stalled file was read by ${slow}`);
        const b = await timed(fetch(f.url + fast).then(async r => ({ status: r.status, body: await r.text(), slowWasOpen: !slowDone })), HANG_MS, null);
        const shown = `(sync reads ${s.n.sync}, async ${s.n.async})`;
        assert.ok(b, `${fast} did not answer in ${HANG_MS} ms while ${slow} was stalled ${shown}`);
        assert.equal(b.status, 200, b.body.slice(0, 300));
        // the order: the concurrent request answered while the stalled one was still waiting (its read is shut until the test opens it)
        assert.ok(b.slowWasOpen, `${fast} answered only after ${slow} finished: the stalled read did not hold ${slow} ${shown}`);
        // the counters: the stalled read was a promise read, never a sync read that blocks the loop every other request runs on
        assert.equal(s.n.sync, 0, `${slow} read the stalled file with a sync read, which blocks the event loop ${shown}`);
        released = true; s.open();
        const ra = await timed(a, HANG_MS, null);
        assert.ok(ra, `${slow} did not answer in ${HANG_MS} ms after its stalled read was released`);
        assert.equal(ra.status, 200, ra.body.slice(0, 300));
        assert.ok(ra.afterOpen, `${slow} did wait on its own stalled read: it answered before the read was released ${shown}`);
        // and none later in the request either (a sync read after the gate blocks the loop for the next request, not this one)
        assert.equal(s.n.sync, 0, `${slow} read the stalled file with a sync read after its promise read (sync reads ${s.n.sync}, async ${s.n.async})`);
      } finally { s.undo(); }
    } finally { await f.done(); }
  });
}
