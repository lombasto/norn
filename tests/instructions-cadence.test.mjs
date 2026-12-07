// dash-process P3 (RM-b-82): the instruction scan runs for someone, and not back to back. Its worker thread (63-162 MB) was alive 68 %
// of the time on live state: every project ever read was due again 60 s after its last scan ended. A scan is due only while a page
// that shows it (Context, Docs, the Slop page's lists) asked in the last o.insWantMs; the Inbox, the header and the stream ask nothing.
// The next scan starts no sooner than o.insTtlMs and 10 times the last one's duration after its worker exited; one worker at a time.
// Every Worker the server constructs is watched through the worker_threads export (syncBuiltinESMExports, as instructions-fast's close test);
// the scan's own (lib/guard-scan.mjs, 5-6 s in this fixture) is a stand-in that posts a small view after SCAN_MS, so 10 times a scan is seconds.
// reads: engine/dash/routes/context.mjs, engine/dash/routes/docs.mjs, engine/dash/routes/slop.mjs, engine/dash/routes/inbox.mjs, engine/lib/guard-scan.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import wt from 'node:worker_threads';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers/dash-fixture.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms)), SCAN_MS = 300;
// a held stand-in (workerData.held) starts its SCAN_MS only on the test's go: a timed 300 ms scan can end before a slow runner's next GET
const STAND_IN = `const { parentPort, workerData } = require('node:worker_threads');
const scan = () => setTimeout(() => parentPort.postMessage({ ok: true, at: new Date().toISOString(), hash: 'h' + Date.now(), paras: [], ages: [],
  v: { project: workerData.project.name, rows: [], findings: [], hints: [], suggest: [], rules: { rules: [], advisories: [], counts: {} }, evidence: { files: {} } } }), ${SCAN_MS});
if (workerData.held) parentPort.once('message', scan); else scan();`;
/** the scan workers the server starts: { s: start ms, e: exit ms | null, go } each, and how many ran at once at most; the first `hold` wait for their go() */
function watch({ hold = 0 } = {}) {
  const Real = wt.Worker, log = [], w = { log, most: 0, alive: () => log.filter(x => x.e === null).length };
  wt.Worker = class extends Real { constructor(f, o) { const scan = String(f).includes('guard-scan'), held = scan && log.length < hold, x = { s: Date.now(), e: null };
    super(scan ? STAND_IN : f, scan ? { ...o, eval: true, workerData: { ...o.workerData, held } } : o); if (!scan) return;
    x.go = () => this.postMessage('go'); log.push(x); w.most = Math.max(w.most, w.alive()); this.once('exit', () => { x.e = Date.now(); }); } };
  syncBuiltinESMExports();
  w.done = () => { wt.Worker = Real; syncBuiltinESMExports(); };
  return w;
}
const until = async (f, ms = 120000) => { for (const t = Date.now(); !f() && Date.now() - t < ms;) await sleep(50); assert.ok(f(), 'timed out'); };

test('nobody asked for o.insWantMs: the reads that show no scan start none, and the refresher starts none over 3 scan periods', { timeout: 180000 }, async () => {
  const w = watch(), f = await fixture({ dash: { insTtlMs: 200, insWantMs: 500, refreshMs: 20 } });
  const reads = () => Promise.all([f.get('/api/guard?project=kestrel&part=header'), f.get('/api/inbox?project=kestrel'), f.get('/api/strip?project=kestrel'), f.post('/api/prose/resolve', { project: 'kestrel', paths: ['CLAUDE.md'] })]);
  try {
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), '# Rules\n');
    for (const t = Date.now(); Date.now() - t < 1500;) { await reads(); await sleep(50); }
    assert.equal(w.log.length, 0, 'the header, the Inbox, the strip and a path lookup ask for no scan');
    await f.get('/api/instructions?project=kestrel');   // one ask: one scan
    await until(() => w.log.length === 1 && w.log[0].e !== null);
    const took = w.log[0].e - w.log[0].s, period = Math.max(200, 10 * took), t0 = Date.now();
    while (Date.now() - t0 < 3 * period + 1000) { await reads(); await sleep(100); }
    assert.equal(w.log.length, 1, `no scan once the ask is ${Date.now() - t0} ms old (3 periods of ${period} ms): ${JSON.stringify(w.log)}`);
  } finally { w.done(); await f.done(); }
});

test('asked all the time: the second scan starts no sooner than 10 times the first one\'s duration after it ended', { timeout: 180000 }, async () => {
  const w = watch(), f = await fixture({ dash: { insTtlMs: -1, refreshMs: 20 } });   // -1: always stale, so only the 10x rule holds the second scan back
  try {
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), '# Rules\n');
    for (const t = Date.now(); w.log.length < 2 && Date.now() - t < 60000;) { await f.get('/api/instructions?project=kestrel'); await sleep(50); }
    assert.equal(w.log.length, 2, 'a second scan ran');
    const [a, b] = w.log, took = a.e - a.s;
    assert.ok(b.s - a.e >= 10 * took - 20, `the second scan started ${b.s - a.e} ms after the first ended, which took ${took} ms`);
  } finally { w.done(); await f.done(); }
});

test('two projects due: one scan worker at a time, and the second project is scanned once the first one\'s worker exited', { timeout: 180000 }, async () => {
  const w = watch({ hold: 1 }), f = await fixture({ dash: { insTtlMs: -1, refreshMs: 20 } });   // kestrel's worker runs until its go
  try {
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), '# Rules\n');
    const a = (await f.get('/api/instructions?project=kestrel')).data, b = (await f.get('/api/docs?project=other')).data;
    assert.equal(a.refreshing, true); assert.equal(b.refreshing, false, 'the other project waits while kestrel\'s scan runs');
    w.log[0].go();
    await until(() => w.log.length === 2 && w.log.every(x => x.e !== null));
    assert.equal(w.most, 1, 'never two scan workers at once');
    assert.ok(w.log[1].s >= w.log[0].e, 'the second started after the first exited');
    assert.equal((await f.get('/api/docs?project=other')).data.pending, false, 'the other project has its view');
  } finally { w.done(); await f.done(); }
});
