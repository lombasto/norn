// /api/stream (META-VISUAL-B S1, META-QUEUE "Queued" 4: the #4 push channel): ONE Server-Sent-Events state stream per
// dashboard tab - record / run appends as they land, check-in / QUIET flags on change, a coalesced pulse while runs beat -
// replacing the 15 s full refetch. Silent when nothing changes; Last-Event-ID resumes without repeats.
import test from 'node:test';
import assert from 'node:assert/strict';
import dc from 'node:diagnostics_channel';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { heldEntry } from '../engine/lib/livestate.mjs';
import { readingFile } from '../engine/lib/liveusage.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const DASH = { streamPollMs: 30, streamPulseMs: 200, streamLingerMs: 100 };

function sse(url, headers = {}) {
  const c = { events: [], status: null, lastId: null, closed: false, type: null };
  let buf = '';
  const req = http.get(url, { headers }, res => {
    c.status = res.statusCode; c.type = res.headers['content-type']; res.setEncoding('utf8');
    res.on('data', s => {
      buf += s;
      for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const ev = { event: 'message', data: '' };
        for (const l of block.split('\n')) { const m = l.match(/^(\w+): ?(.*)$/); if (!m) continue; if (m[1] === 'data') ev.data += m[2]; else ev[m[1]] = m[2]; }
        if (ev.id !== undefined) c.lastId = ev.id;
        if (ev.data) { ev.json = JSON.parse(ev.data); c.events.push(ev); }
      }
    });
    res.on('end', () => { c.closed = true; });
  });
  req.on('error', () => { c.closed = true; });
  c.close = () => req.destroy();
  c.wait = async (pred, ms = 3000) => { const t = performance.now(); while (!pred(c)) { if (performance.now() - t > ms) throw new Error('timeout: ' + JSON.stringify(c.events.map(e => e.event))); await new Promise(r => setTimeout(r, 10)); } };
  return c;
}
const settle = ms => new Promise(r => setTimeout(r, ms));
// the refresher's boot runs land as derived events of their own: the deliverables child's rows, and (lane-state S2a: every project's tree
// is built from the start, a lane's next stage reads it) the roadmap child's first tree, which its GET awaits. A test counting derived
// events waits both out
const booted = async f => { while ((await f.get('/api/deliverables?project=kestrel')).data.pending) await settle(50); await f.get('/api/roadmap?project=kestrel'); };
const recs = c => c.events.filter(e => e.event === 'rec').flatMap(e => e.json.records.map(r => r.id ?? r.ev));

test('stream: hello with the flags, then each record append once (records + runs files), silent when idle', async () => {
  const f = await fixture({ dash: DASH });
  await booted(f);   // its derived event is a change: on a slow runner it landed in the idle window
  const c = sse(`${f.url}/api/stream?project=kestrel`);
  try {
    await c.wait(x => x.events.some(e => e.event === 'state'));
    assert.equal(c.status, 200); assert.match(c.type, /text\/event-stream/);
    const st = c.events.find(e => e.event === 'state').json;
    assert.deepEqual([st.project, st.paused, st.quiet, st.tick_locked], ['kestrel', false, false, false]);
    assert.equal(recs(c).length, 0, 'no backlog: the page fetches its tab itself');
    await settle(150);
    const idle = c.events.length;
    await settle(250);
    assert.equal(c.events.length, idle, 'nothing changed -> nothing sent');
    const d = record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'hold', via: 'chat' } });
    const r = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'gen' } });
    await c.wait(x => recs(x).includes(r.id) && recs(x).includes(d.id));
    const ev = c.events.find(e => e.event === 'rec' && e.json.file === 'runs');
    assert.equal(ev.json.project, 'kestrel'); assert.equal(ev.json.records[0].kind, 'run'); assert.equal(ev.json.records[0].ts, r.ts);
    await settle(150);
    assert.equal(recs(c).filter(x => x === d.id).length, 1, 'each append exactly once');
  } finally { c.close(); await f.done(); }
});

test('stream: PAUSED / QUIET / tick.lock flips arrive as one state event each; a partial line waits for its newline', async () => {
  const f = await fixture({ dash: DASH });
  const quiet = path.join(f.pa.root, '.superpowers', 'QUIET'); fs.mkdirSync(path.dirname(quiet), { recursive: true });
  const c = sse(`${f.url}/api/stream?project=kestrel`);
  try {
    await c.wait(x => x.events.some(e => e.event === 'state'));
    const states = () => c.events.filter(e => e.event === 'state').map(e => e.json);
    fs.writeFileSync(quiet, 'timed run\n');
    await c.wait(() => states().at(-1).quiet === true);
    fs.writeFileSync(path.join(f.pa.state, 'PAUSED'), 'x');
    await c.wait(() => states().at(-1).paused === true);
    fs.writeFileSync(path.join(f.pa.state, 'tick.lock'), 'busy');
    await c.wait(() => states().at(-1).tick_locked === true);
    await settle(120);
    assert.equal(states().length, 4, 'hello + three flips, no repeats');
    const file = path.join(f.pa.state, 'records.jsonl');
    const line = JSON.stringify({ seq: 9999, ts: new Date().toISOString(), kind: 'directive', ev: 'create', id: 'DIR-77', by: 'owner', data: { text: 'x' } });
    fs.appendFileSync(file, line.slice(0, 20));
    await settle(150);
    assert.ok(!recs(c).includes('DIR-77'), 'half a line is not a record yet');
    fs.appendFileSync(file, line.slice(20) + '\n');
    await c.wait(x => recs(x).includes('DIR-77'));
  } finally { c.close(); await f.done(); }
});

test('stream: heartbeats coalesce into at most one pulse per pulse window; Last-Event-ID resumes without repeats', async () => {
  const f = await fixture({ dash: DASH });
  let c = sse(`${f.url}/api/stream?project=kestrel`);
  try {
    await c.wait(x => x.events.some(e => e.event === 'state'));
    const hb = path.join(f.pa.state, 'hb');
    for (let i = 0; i < 6; i++) { fs.writeFileSync(path.join(hb, `x${i}.tmp`), '{}'); fs.renameSync(path.join(hb, `x${i}.tmp`), path.join(hb, 'RUN-2.hb')); await settle(25); }
    await c.wait(x => x.events.some(e => e.event === 'pulse'));
    await settle(260);
    // the property itself, independent of how long the 6 beats took under load: pulses at least one 200 ms window apart (server ts)
    const at = c.events.filter(e => e.event === 'pulse').map(e => Date.parse(e.json.ts));
    assert.ok(at.length >= 1, 'the beats pulse');
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= DASH.streamPulseMs, `pulses ${at[i] - at[i - 1]} ms apart, window ${DASH.streamPulseMs} ms`);
    const a = record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'one', via: 'chat' } });
    await c.wait(x => recs(x).includes(a.id));
    const last = c.lastId; assert.ok(last, 'record events carry an id');
    c.close(); await settle(30);
    const b = record(f.pa.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'two', via: 'chat' } });
    c = sse(`${f.url}/api/stream?project=kestrel`, { 'last-event-id': last });
    await c.wait(x => recs(x).includes(b.id));
    assert.ok(!recs(c).includes(a.id), 'the resumed stream starts after the last seen record');
  } finally { c.close(); await f.done(); }
});

test('stream: "all" watches every project; unknown project 404; the page no longer polls on a 15 s timer', async () => {
  const f = await fixture({ dash: DASH });
  const c = sse(`${f.url}/api/stream?project=all`);
  try {
    await c.wait(x => x.events.filter(e => e.event === 'state').length === 2);
    const q = record(f.pb.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'other', lane: 'x' } });
    await c.wait(x => recs(x).includes(q.id));
    assert.equal(c.events.find(e => e.event === 'rec').json.project, 'other');
    assert.equal((await fetch(`${f.url}/api/stream?project=nope`)).status, 404);
    const html = await (await fetch(f.url + '/')).text();
    assert.ok(!/setInterval\(\s*render/.test(html), 'no full refetch timer');
    assert.match(html, /new EventSource\(`\/api\/stream/);
  } finally { c.close(); await f.done(); }
});

// dash-speed S11a (RM-b-82): the event names the parts that changed since the last one sent, so a tab refetches only for what it reads
test('stream: a change the tabs show that is not a record (ledger, the account usage reading) arrives as one coalesced derived event naming its parts', async () => {
  const f = await fixture({ dash: DASH });
  await booted(f);
  const c = sse(`${f.url}/api/stream?project=kestrel`);
  try {
    await c.wait(x => x.events.some(e => e.event === 'hello'));
    await settle(250);
    const ds = () => c.events.filter(e => e.event === 'derived').map(e => e.json);
    assert.equal(ds().length, 0, 'nothing changed -> no derived event');
    fs.appendFileSync(f.pa.ledger, 'p30\n');
    await c.wait(() => ds().length === 1);
    assert.deepEqual(ds()[0].parts, ['ledger'], 'a ledger append is the ledger part alone');
    assert.equal(ds()[0].project, 'kestrel'); assert.ok(Date.parse(ds()[0].ts));
    fs.appendFileSync(f.pa.ledger, 'p31\n'); fs.appendFileSync(readingFile(path.dirname(f.pa.state)), '\n');   // inside the window the first took
    await c.wait(() => ds().length === 2);
    await settle(250);
    assert.equal(ds().length, 2, 'two file changes in one window -> one event');
    assert.deepEqual(ds()[1].parts.sort(), ['ledger', 'reading'], 'it names both');
    fs.writeFileSync(path.join(f.pa.state, 'branches.json'), '{}');   // a branch scan landing (Scan now / the tick) repaints the Branches view
    await c.wait(() => ds().length === 3);
    assert.deepEqual(ds()[2].parts, ['branches']);
  } finally { c.close(); await f.done(); }
});

// dash-speed S11b: a row's days is a clock word (0.1-day steps), not news - the dlv signature leaves it out (plus the hour), so the
// refresh after the clock moved it sends nothing; the page shows the new age on its next fetch for any other reason
test('stream (S11b): a deliverables refresh that moves only a row\'s days sends no derived event', async () => {
  const f = await fixture({ dash: { ...DASH, deliverablesTtlMs: 100 } });
  const DAY = 864e5, flip = Date.now() + 10000, hour = () => Math.floor(Date.now() / 3600e3);   // toFixed(1) reads 0.0 until flip, 0.1 after
  record(f.pa.state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'owner/demo', branch: 'norn/age', lane: 'age', delivers: 'age', done_utc: new Date(flip - DAY / 20).toISOString() } }, { views: false });
  const days = async () => (await f.get('/api/deliverables?project=kestrel')).data.rows.find(r => r.branch === 'norn/age')?.days;
  let c;
  try {
    await booted(f);
    while (await days() === undefined) await settle(50);
    assert.equal(await days(), 0, 'the row came in before its days moved');
    await settle(500);   // the append's own changes (the roadmap's rebuild behind it) land before the stream opens
    c = sse(`${f.url}/api/stream?project=kestrel`);
    await c.wait(x => x.events.some(e => e.event === 'hello'));
    const h0 = hour();
    while (await days() !== 0.1) { assert.ok(Date.now() < flip + 15000, 'the refresh never showed the row\'s days move'); await settle(100); }
    await settle(400);   // the stream's poll after that refresh
    if (hour() !== h0) return;   // the hour turned inside the window: the signature changes on purpose
    // the dlv part only: the account usage's first reading (its worker, from boot) may land in the window on its own
    assert.deepEqual(c.events.filter(e => e.event === 'derived' && e.json.parts.includes('dlv')).map(e => e.json.parts), [], 'only days moved -> no derived dlv');
  } finally { c?.close(); await f.done(); }
});

// a lane's state changes by the clock alone too, and no file says so: the page kept its old words until some record came
test('stream: a running run that goes silent, and a time a lane waits for that comes, each send the derived part lanes', async () => {
  const f = await fixture({ dash: DASH }), S = f.pa.state, hb = path.join(S, 'hb', 'RUN-2.hb'), lane = async n => (await f.get('/api/lanes?project=kestrel')).data.lanes.find(l => l.name === n)?.st;
  let c;
  try {
    record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'later' } }, { views: false });
    const id = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'later' } }, { views: false }).id;
    record(S, { kind: 'run', ev: 'kill', id, by: 'controller', data: { why: 'the audit goes first', intent: { kind: 'paused', at: new Date(Date.now() + 5000).toISOString() } } }, { views: false });
    await booted(f);
    c = sse(`${f.url}/api/stream?project=kestrel`);
    await c.wait(x => x.events.some(e => e.event === 'hello'));
    const lapses = () => c.events.filter(e => e.event === 'derived' && e.json.parts.includes('lanes')).length;
    assert.equal((await lane('later')).state, 'paused'); assert.equal((await lane('render')).state, 'running');
    fs.utimesSync(hb, new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
    await c.wait(() => lapses() >= 1, 20000);
    assert.match((await lane('render')).reason, /heartbeat/);
    const n = lapses();
    await c.wait(() => lapses() > n, 20000);
    assert.equal((await lane('later')).state, 'stopped', 'its time came: the lane is its stopper\'s to move');
  } finally { c?.close(); await f.done(); }
});

test('stream (META-ROADMAP S2): a roadmap append arrives as a rec event (file roadmap) and /api/roadmap shows it on the refetch; one road show start by the event and none after the refetch', async () => {
  const f = await fixture({ dash: DASH });
  const c = sse(`${f.url}/api/stream?project=kestrel`);
  // every process start (the stream's poll starts the rebuild, not a request: no filter); its arguments are set after the message
  const kids = [], onSpawn = m => kids.push(m.process), shows = () => kids.filter(k => ['road', 'show', '--json'].every(a => k.spawnargs.includes(a)));
  try {
    await c.wait(x => x.events.some(e => e.event === 'hello'));
    const t = record(f.pa.state, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'Core', kind: 'theme' } }, { views: false });
    // the theme's own rebuild may still run (a build asked for meanwhile is chained behind it): its rec and a GET first, then count
    await c.wait(x => recs(x).includes(t.id));
    assert.equal((await f.get('/api/roadmap?project=kestrel')).data.counts.items, 0);
    dc.subscribe('child_process', onSpawn);
    const i = record(f.pa.state, { kind: 'item', ev: 'create', by: 'dashboard', data: { title: 'Seen live', kind: 'item', parent: t.id } }, { views: false });
    await c.wait(x => recs(x).includes(i.id));
    // the stream starts the append's rebuild before it sends the rec (roadmap.mjs rmAppended): one road show by the event
    assert.equal(shows().length, 1, `road show starts by the rec: ${JSON.stringify(kids.map(k => k.spawnargs))}`);
    const ev = c.events.find(e => e.event === 'rec' && e.json.records.some(r => r.id === i.id));
    assert.equal(ev.json.file, 'roadmap');
    const d = (await f.get('/api/roadmap?project=kestrel')).data;
    assert.deepEqual(d.themes[0].children.map(x => x.title), ['Seen live']);
    assert.equal(shows().length, 1, `the GET answered from that build, none started or chained: ${JSON.stringify(kids.map(k => k.spawnargs))}`);
  } finally { dc.unsubscribe('child_process', onSpawn); c.close(); await f.done(); }
});

test('stream (DEC-341): an urgent() sig change goes out at once, outside the pulse window an earlier derived took; one event per change', async () => {
  const { createStreams } = await import('../engine/dash/stream.mjs');
  const dir = mkTmp('norn-urgent-');
  const s = createStreams({ pollMs: 20, pulseMs: 60000, lingerMs: 50 });
  const out = [], parts = [];
  const res = { destroyed: false, writeHead() {}, on() {}, end() {}, write(t) { const m = /event: (\w+)/.exec(t); if (m) out.push(m[1]); if (m?.[1] === 'derived') parts.push(JSON.parse(/data: (.*)/.exec(t)[1]).parts); return true; } };
  let sig = 'a', urgent = 'u0';
  try {
    assert.equal(await s.join('k', [{ project: 'p', files: {}, flags: () => ({}), hbDir: path.join(dir, 'hb'), sig: () => ({ dlv: sig, plan: 'p' }), urgent: () => ({ ins: urgent }) }], res), true);
    const n = () => out.filter(e => e === 'derived').length;
    const until = async (pred, ms) => { const t = performance.now(); while (!pred()) { if (performance.now() - t > ms) return false; await settle(10); } return true; };
    sig = 'b';   // an early cache landing takes the (60 s) window
    assert.ok(await until(() => n() === 1, 2000), 'the first change goes out (the window was free)');
    sig = 'c';   // an ordinary change inside the window waits for it
    await settle(150);
    assert.equal(n(), 1, 'an ordinary change inside the window waits');
    urgent = 'u1';   // the end of a rebuild the page shows as refreshing
    assert.ok(await until(() => n() === 2, 1000), `the urgent change goes out within ~pollMs, not after the window (${out.join(',')})`);
    await settle(150);
    assert.equal(n(), 2, 'one event per urgent change; the pending ordinary change rode on it');
    assert.deepEqual(parts, [['dlv'], ['dlv', 'ins']], 'each event names its changed parts (dash-speed S11a), never the unchanged plan');
  } finally { s.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// CI 43999056272 (Windows): the Last-Event-ID resume above lost a record. A poll snapshots its clients, then awaits the records
// file's size / lines; a tab resuming DURING those awaits read the hub's not-yet-advanced cursor (no catch-up) and was not in the
// poll's snapshot (no live send): the record appended before the resume reached it by neither path. A join's catch-up now runs
// between polls, never inside one. Deterministic: the poll is held inside its stat while the tab resumes.
test('stream: a resume that lands while a poll is reading the records file gets the record exactly once (no lost append)', async () => {
  const { createStreams } = await import('../engine/dash/stream.mjs');
  const dir = mkTmp('norn-resume-'), f = path.join(dir, 'records.jsonl'), hb = path.join(dir, 'hb');
  fs.mkdirSync(hb); fs.writeFileSync(f, JSON.stringify({ id: 'DIR-1' }) + '\n');
  const s = createStreams({ pollMs: 10, pulseMs: 60000, lingerMs: 50 });
  const sink = () => { const out = []; return { out, res: { destroyed: false, writeHead() {}, on() {}, end() {}, write(t) {
    const e = /event: (\w+)/.exec(t)?.[1], d = /data: (.*)/.exec(t)?.[1], id = /id: (.*)/.exec(t)?.[1]; if (e) out.push({ e, d: d && JSON.parse(d), id }); return true; } } }; };
  const src = [{ project: 'p', files: { records: f }, flags: () => ({}), hbDir: hb }];
  const stat = fs.promises.stat;
  let gate = null, held = null;
  fs.promises.stat = async (p, ...a) => { if (gate && path.resolve(String(p)) === path.resolve(f)) { const g = gate; gate = null; held(); await g; } return stat(p, ...a); };
  try {
    const a = sink();
    assert.equal(await s.join('k', src, a.res), true);
    const cursor = a.out.find(x => x.e === 'hello').id;
    let release; const g = new Promise(r => { release = r; }), inPoll = new Promise(r => { held = r; });
    gate = g;
    fs.appendFileSync(f, JSON.stringify({ id: 'DIR-2' }) + '\n');
    await inPoll;   // a poll is now inside its stat of the records file, its client list already taken
    const b = sink(), { decodeCursor } = await import('../engine/dash/feed.mjs');
    const joined = s.join('k', src, b.res, decodeCursor(cursor));
    await settle(30);
    release();
    await joined;
    const got = () => b.out.filter(x => x.e === 'rec').flatMap(x => x.d.records.map(r => r.id));
    const t0 = performance.now();
    while (!got().includes('DIR-2') && performance.now() - t0 < 2000) await settle(10);
    await settle(60);
    assert.deepEqual(got(), ['DIR-2'], 'the resumed tab gets the record appended before it resumed, once');
    assert.deepEqual(a.out.filter(x => x.e === 'rec').flatMap(x => x.d.records.map(r => r.id)), ['DIR-2'], 'the first tab too, once');
  } finally { fs.promises.stat = stat; s.close(); }
});

// CI 47591473406 (Windows, pause-dash): the dashboard closed while a poll was inside its awaits - close() ended the tab's response,
// the poll's client list still held it, and its next write was ERR_STREAM_WRITE_AFTER_END: Node reports that through the
// response's 'error' event, not a throw, so write's try/catch never saw it. Deterministic: the poll is held inside urgent() while
// the stream closes.
test('stream: a poll whose client was ended during its awaits (the dashboard closing) writes nothing more to it, no write after end', async () => {
  const { createStreams } = await import('../engine/dash/stream.mjs');
  const dir = mkTmp('norn-ended-'), s = createStreams({ pollMs: 10, pulseMs: 60000, lingerMs: 50 }), errs = [];
  let urgent = 'u0', gate = null, held = null, joined;
  const src = [{ project: 'p', files: {}, flags: () => ({}), hbDir: path.join(dir, 'hb'), urgent: async () => { if (gate) { const g = gate; gate = null; held(); await g; } return { ins: urgent }; } }];
  const server = http.createServer((req, res) => { res.on('error', e => errs.push(e)); joined = s.join('k', src, res); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let req;
  try {
    const hello = new Promise((ok, no) => { req = http.get(`http://127.0.0.1:${server.address().port}/`, res => { res.setEncoding('utf8'); res.on('data', d => { if (d.includes('event: hello')) ok(); }); res.on('error', () => {}); }); req.on('error', no); });
    await hello; assert.equal(await joined, true);
    let release; const g = new Promise(r => { release = r; }), inPoll = new Promise(r => { held = r; });
    gate = g;
    await inPoll;   // a poll is inside urgent(), its client list already taken
    urgent = 'u1';  // the poll will send a derived event when urgent() returns
    s.close();      // the dashboard closes: the tab's response is ended
    release();
    await settle(100);
    assert.deepEqual(errs.map(e => e.code), [], 'no write to the ended response');
  } finally { req?.destroy(); await new Promise(r => server.close(r)); }
});

// inbox-hang S2 (PR #757, CI 48201374648, Windows, dash-lanes: the fixture's rmSync of state/kestrel failed EPERM after its feed hub
// and app.close() had both ended): close() ended the tabs and stopped the hubs but left a poll already in its awaits running, and app.close
// awaited nothing of it - a records read (readLines' open file), a flags or sig read under the state dir outlived the close. Deterministic:
// the poll is held inside urgent() while the stream closes.
test('stream: close() settles only once a poll in flight has ended (its reads under the state dir done)', async () => {
  const { createStreams } = await import('../engine/dash/stream.mjs');
  const dir = mkTmp('norn-closewait-'), s = createStreams({ pollMs: 10, pulseMs: 60000, lingerMs: 50 });
  const res = { destroyed: false, writeHead() {}, on() {}, end() {}, write() { return true; } };
  let gate = null, held = null;
  const src = [{ project: 'p', files: {}, flags: () => ({}), hbDir: path.join(dir, 'hb'), urgent: async () => { if (gate) { const g = gate; gate = null; held(); await g; } return {}; } }];
  assert.equal(await s.join('k', src, res), true);
  let release; const g = new Promise(r => { release = r; }), inPoll = new Promise(r => { held = r; });
  gate = g;
  await inPoll;   // a poll is inside urgent()
  let closed = false; const c = Promise.resolve(s.close()).then(() => { closed = true; });
  await settle(50);
  assert.equal(closed, false, 'close() waits for the poll still reading');
  release(); await c;
  assert.equal(closed, true, 'and settles once it ended');
});

// a failed flags read (the PAUSED / QUIET files) is no news: the tabs keep the last flags, never a state that drops paused
test('stream: a flags read that fails sends no state; the paused flag holds until a read succeeds', async () => {
  const { createStreams } = await import('../engine/dash/stream.mjs');
  const dir = mkTmp('norn-flags-'), s = createStreams({ pollMs: 10, pulseMs: 60000, lingerMs: 50 }), out = [];
  const res = { destroyed: false, writeHead() {}, on() {}, end() {}, write(t) { const e = /event: (\w+)/.exec(t)?.[1], d = /data: (.*)/.exec(t)?.[1]; if (e === 'state') out.push(JSON.parse(d)); return true; } };
  let broken = false;
  const flags = () => { if (broken) throw new Error('EBUSY: PAUSED'); return { paused: true }; };
  try {
    assert.equal(await s.join('k', [{ project: 'p', files: {}, flags, hbDir: path.join(dir, 'hb') }], res), true);
    assert.deepEqual(out, [{ project: 'p', paused: true }]);
    broken = true; await settle(100);
    assert.deepEqual(out, [{ project: 'p', paused: true }], 'no state without paused while the read fails');
  } finally { s.close(); }
});

test('stream (dash-speed S5): a parity mismatch rebuilds the project store and resets its tabs; the rebuilt store agrees', async () => {
  const f = await fixture({ dash: DASH });
  const c = sse(`${f.url}/api/stream?project=kestrel`);
  try {
    await c.wait(x => x.events.some(e => e.event === 'hello'));
    assert.deepEqual(await f.app.parity(), [], 'a store that follows its logs agrees with the plain read');
    const file = ['roadmap', 'runs', 'records'].map(n => path.join(f.pa.state, n + '.jsonl')).find(x => heldEntry(x)?.events?.length), e = heldEntry(file);
    assert.ok(e, 'the fixture has a held log with events');
    e.events = e.events.slice(0, -1); e.version++;   // the fold in memory goes wrong: one event lost
    const bad = await f.app.parity();
    assert.deepEqual(bad.map(b => b.project), ['kestrel']);
    assert.notEqual(bad[0].store, bad[0].disk);
    await c.wait(x => x.events.some(ev => ev.event === 'reset' && ev.json.project === 'kestrel' && ev.json.file === '*'));
    const open = (await f.get('/api/speed')).data.open.filter(b => b.budget === 'parity');
    assert.deepEqual(open.map(b => [b.project, b.value, b.limit, b.unit]), [['kestrel', 1, 0, 'n']], 'the mismatch is an open parity breach');
    assert.equal((await f.get('/api/strip?project=kestrel')).status, 200);   // the GET's poll builds the new store
    assert.notEqual(heldEntry(file), e);
    assert.deepEqual(await f.app.parity(), [], 'the rebuilt store agrees');
  } finally { c.close(); await f.done(); }
});
