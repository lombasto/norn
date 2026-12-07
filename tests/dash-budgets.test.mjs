// dash-speed S2 (PLAN.md section 3): the COUNTS of engine/dash/budgets.json on the shared small fixture. After one warm-up GET each
// (module loads, first folds), every budget route makes 0 process starts, at most its `now ?? log_reads` event-log reads, 0 sleeping
// locks, and its bytes stay within its KB (records: within row_b per row; lanes: no row limit yet, S9 sets it). The counts are the
// watcher's own (speedwatch.mjs, read back through GET /api/speed), so the test and the live alert measure the same thing.
// readable-text S7: the Inbox and Records answers carry no copy of the prose renderer's keys (GET /api/prose is their one source).
// source-speed S1: the code viewer's History and Blame of a file in the fixture's repo (gitRepo: one commit of PLAN.md); a file's first one
// runs git in its own request (no refresher can know which file is opened next), so the cold no-start test leaves them out.
import test from 'node:test';
import assert from 'node:assert/strict';
import dc from 'node:diagnostics_channel';
import http from 'node:http';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fixture, SID } from './helpers/dash-fixture.mjs';
import { timed } from './helpers/race.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { lockSleeps } from '../engine/lib/records.mjs';
import { snap } from '../engine/lib/fsnap.mjs';

// one GET per budget row; `other` stands for every other /api/ GET (plan, projects, docs). /api/guard: the header part, the one every page
// fetches (DEC-b-376; a part is required, guard-speed S2b)
const ROUTES = [['/api/strip', '/api/strip?project=kestrel'], ['/api/lanes', '/api/lanes?project=kestrel'], ['/api/agents', '/api/agents?project=kestrel'],
  ['/api/home', '/api/home?project=kestrel'], ['/api/records', '/api/records?project=kestrel'], ['/api/guard', '/api/guard?project=kestrel&part=header'],
  ['/api/inbox', '/api/inbox?project=kestrel'], ['/api/usage', '/api/usage?project=kestrel'], ['/api/roadmap', '/api/roadmap?project=kestrel'], ['/api/settings', '/api/settings?project=kestrel'],
  ['/api/ledger', '/api/ledger?project=kestrel'], ['/api/dwarves', '/api/dwarves?project=kestrel'], ['/api/adopt', '/api/adopt?project=kestrel'],
  ['/api/deliverables', '/api/deliverables?project=kestrel'], ['/api/branches', '/api/branches?project=kestrel'],   // lanes-size S2
  ['/api/source/history', '/api/source/history?project=kestrel&file=PLAN.md'], ['/api/source/blame', '/api/source/blame?project=kestrel&file=PLAN.md'],
  ['other', '/api/plan'], ['other', '/api/projects'],
  ['other', '/api/docs?project=kestrel'], ['other', '/api/docs?project=kestrel&part=file&file=doc-0'],   // doc-findings-view S1: the Docs list and one file part
  ['other', '/api/docs?project=kestrel&part=rules'], ['other', '/api/docs?project=kestrel&part=guarantors']];   // H3: Docs > Rules and Docs > Guarantors
const lim = (key, k) => BUDGETS.routes[key].now?.[k] ?? BUDGETS.routes[key][k];
const GIT = new Set(['/api/source/history', '/api/source/blame']);
/** the fixture's project root as a git repo of one commit (its PLAN.md), for the History and Blame routes -> f */
function gitRepo(f) {
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...a], { cwd: f.pa.root, windowsHide: true, stdio: 'ignore' });
  git('init', '-q', '-b', 'main'); git('add', 'PLAN.md'); git('commit', '-q', '-m', 'plan');
  return f;
}

test('budgets.json: every route row has its five numbers, the process, alert and decay rows are whole', () => {
  for (const [key, b] of Object.entries(BUDGETS.routes)) {
    for (const k of ['p95_ms', 'max_ms', 'kb', 'starts', 'log_reads']) assert.ok(Number.isFinite(b[k]), `${key} ${k}`);
    for (const [k, v] of Object.entries(b.now ?? {})) assert.ok(v > b[k], `${key} now.${k} ${v} is a ratchet over its target ${b[k]}: delete it once at target`);
  }
  assert.deepEqual(Object.keys(BUDGETS).sort(), ['alert', 'decay', 'paint', 'process', 'routes']);
  assert.deepEqual([BUDGETS.paint.p95_ms, BUDGETS.paint.min_n], [1000, 5], 'perf-decay D5: one tab\'s click-to-paint p95 over 1 s, from 5 switches in the window');
  assert.deepEqual([BUDGETS.alert.window_min, BUDGETS.alert.clear_h], [15, 24]);
  // perf-decay D3: the bench's rule (lib/dashbench.mjs decayOf): 25 % over the 7-day median, judged from 4 days of history; a run is the
  // verdict for 36 h (a missed night keeps it half a day more, then a stale verdict goes)
  assert.deepEqual(BUDGETS.decay, { pct: 25, days: 7, min_days: 4, fresh_h: 36 });
});

// perf-decay D1 row 5 (RM-b-83): a budget row nothing measures is no budget (parsed_ratio, the stream's CPU per poll and the guard badge
// were listed with no value for days): after the fixture's GETs and one fed loop minute (p99 needs a minute of ticks) every row has one
test("after the fixture's GETs every row of budgets.json has a value; no row is left unmeasured", async () => {
  const f = gitRepo(await fixture({ dash: { speedEvalMs: 0 } }));
  try {
    for (const [, r] of ROUTES) for (let i = 0; i < 2; i++) assert.equal((await f.get(r)).status, 200, r);   // the second: past the warm-up, so its counts are judged
    f.app.speed.evaluate({ count: 6000, p99: 5, max: 5, over: 0 });
    const bs = (await f.get('/api/speed')).data.budgets, want = [...Object.keys(BUDGETS.routes).flatMap(k => ['p95_ms', 'max_ms', 'kb', 'starts', 'log_reads'].map(x => `${k} ${x}`)),
      'loop_p99_ms', 'loop_max_ms', 'loop_over', 'rss_mb', 'lock_sleeps'];
    assert.deepEqual(bs.map(b => b.budget).sort(), want.sort());
    assert.deepEqual(bs.filter(b => b.value === null).map(b => b.budget), [], 'every budget measured');
    assert.deepEqual(Object.keys(BUDGETS.process).sort(), ['lock_sleeps', 'loop_max_ms', 'loop_over_h', 'loop_over_ms', 'loop_over_n', 'loop_p99_ms', 'rss_mb', 'rss_samples']);
  } finally { await f.done(); }
});

test('every budget route after its warm-up: 0 starts, log reads within now ?? log_reads, 0 sleeps, bytes within budget', async () => {
  const f = gitRepo(await fixture({ dash: { speedEvalMs: 0 } }));
  const out = [];
  try {
    for (const [key, r] of ROUTES) {
      await f.get(r);   // warm
      const s0 = lockSleeps.n, x = await f.get(r);
      assert.equal(x.status, 200, `${r}: ${JSON.stringify(x.data).slice(0, 300)}`);
      const v = Object.fromEntries((await f.get('/api/speed')).data.budgets.filter(b => b.route === key).map(b => [b.budget.slice(key.length + 1), b]));
      const bytes = Buffer.byteLength(JSON.stringify(x.data));
      if (v.starts.value !== 0) out.push(`${r}: ${v.starts.value} process starts (budget 0)`);
      if (v.log_reads.value > lim(key, 'log_reads')) out.push(`${r}: ${v.log_reads.value} event-log reads (budget ${lim(key, 'log_reads')})`);
      if (lockSleeps.n !== s0) out.push(`${r}: ${lockSleeps.n - s0} lock sleeps (budget 0)`);
      if (bytes > lim(key, 'kb') * 1024) out.push(`${r}: ${Math.round(bytes / 1024)} KB (budget ${lim(key, 'kb')})`);
      if (key === '/api/records') { const n = x.data.decisions.length + x.data.directives.length;
        if (bytes / n > lim(key, 'row_b')) out.push(`${r}: ${Math.round(bytes / n)} B per row over ${n} rows (budget ${lim(key, 'row_b')})`); }
      if (['/api/inbox', '/api/records'].includes(key) && 'prose' in x.data) out.push(`${r}: a prose key of ${Buffer.byteLength(JSON.stringify(x.data.prose))} B (GET /api/prose has the keys)`);
    }
  } finally { await f.done(); }
  assert.equal(out.length, 0, out.join('\n'));
});

// S5: every child (deliverables, roadmap, plan, the origin's repo) starts from the server's one refresher, in its own flagged snapshot;
// a GET, cold included, and a stream held through its kicks start none
test('no GET (cold or warm) and no stream held through 2 kicks starts a process: the refresher starts them all', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0, deliverablesTtlMs: 100, streamPollMs: 30 } });
  const starts = [], on = () => { if (!snap.getStore()?.refresher) starts.push(new Error('start').stack.split('\n').slice(2, 9).join(' | ')); };
  // CI-47466891083: the stream's answer came after the hold had ended (a loaded runner); the hub's first stat of the hb dir waits 600 ms here, so it always does
  const pst = fs.promises.stat, hb = path.join(f.pa.state, 'hb'); let late = false;
  fs.promises.stat = async (p, ...r) => { if (late && path.resolve(String(p)) === path.resolve(hb)) { late = false; await new Promise(z => setTimeout(z, 600)); } return pst.call(fs.promises, p, ...r); };
  dc.subscribe('child_process', on);
  try {
    for (const [, r] of ROUTES.filter(([k]) => !GIT.has(k)))assert.equal((await f.get(r)).status, 200, r);
    late = true;
    // the hold starts at the answer: the hub's kicks run only once it opened, and a request cut before its answer is an 'error' (socket hang up)
    const res = await new Promise((ok, no) => http.get(`${f.url}/api/stream?project=kestrel`, ok).on('error', no)), t0 = Date.now();
    assert.equal(res.statusCode, 200);
    await new Promise(r => setTimeout(r, 450));   // deriveMs = deliverablesTtlMs (100): 3 kicks or more
    res.destroy();
    assert.ok(Date.now() - t0 >= 400);
  } finally { fs.promises.stat = pst; dc.unsubscribe('child_process', on); await f.done(); }
  assert.deepEqual(starts, []);
});

// CI-47601162502: a stream kick mid-read when close() starts must start nothing after it - its account worker wrote
// state/<p>/account-usage.json after close resolved, under the fixture's rmSync (ENOTEMPTY on Windows). The kick's primeFor read of
// the project file is held until close() began (armed once the stream answered: its own request reads that file too); any worker
// started from then on is the leak.
test('a stream kick in flight at close starts no worker after it: nothing writes the state dir past close', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0, deliverablesTtlMs: 100, streamPollMs: 30 } }), late = [];
  let gate = null, closing = false, release;
  const go = new Promise(r => { release = r; });
  const rf = fs.promises.readFile, onW = () => { if (closing) late.push(new Error('worker').stack.split('\n').slice(2, 7).join(' | ')); };
  fs.promises.readFile = async (p, ...r) => { if (gate && path.resolve(String(p)) === path.resolve(f.pa.file) && !snap.getStore()?.refresher) { const g = gate; gate = null; g(); await go; } return rf.call(fs.promises, p, ...r); };
  dc.subscribe('worker_threads', onW);
  try {
    const res = await new Promise((ok, no) => http.get(`${f.url}/api/stream?project=kestrel`, ok).on('error', no));
    assert.equal(res.statusCode, 200); res.resume();
    assert.ok(await timed(new Promise(r => { gate = () => r(true); }), 10000, false), 'a stream kick read the project file');   // deriveMs 100: a kick is in its primeFor
    const app = f.app, close = app.close;   // the kick goes on once close() began: its sync part (closing, the modules' close hooks) has run
    app.close = () => { closing = true; const c = close(); release(); return c; };
    await f.done();
  } finally { fs.promises.readFile = rf; dc.unsubscribe('worker_threads', onW); release(); }
  assert.deepEqual(late, []);
});

// S13: findTranscript stats <sid>.jsonl under every folder of the Claude projects dir; the server keeps a found path (txs)
test('S13: a run\'s transcript is searched once: the second /api/agents answer stats no other folder of the projects dir', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), dir = path.join(f.root, 'claude-projects');
  for (let i = 0; i < 6; i++) fs.mkdirSync(path.join(dir, `C--other-${i}`), { recursive: true });
  const seen = [], pst = fs.promises.stat, sst = fs.statSync, note = p => { if (String(p).endsWith(`${SID}.jsonl`)) seen.push(path.basename(path.dirname(String(p)))); };
  fs.promises.stat = (p, ...r) => { note(p); return pst.call(fs.promises, p, ...r); }; fs.statSync = (p, ...r) => { note(p); return sst.call(fs, p, ...r); };
  try {
    assert.equal((await f.get('/api/agents?project=kestrel')).status, 200);
    const first = seen.splice(0).filter(d => d !== 'C--fx-wt');
    assert.ok(first.length >= 6, `the first answer searches every folder: ${first.join(', ')}`);
    assert.equal((await f.get('/api/agents?project=kestrel')).status, 200);
    assert.deepEqual(seen.filter(d => d !== 'C--fx-wt'), [], 'the second answer reads the kept path');
  } finally { fs.promises.stat = pst; fs.statSync = sst; await f.done(); }
});

// S13: scope/refusals.jsonl and slop/checks.jsonl were read and parsed whole in every /api/guard and /api/records answer (1.8 MB
// of checks on a live project); S13 read them once per change, guard-speed S1 (RM-b-82) not at all: the server follows them in memory
// by their appended bytes (lib/slop/store.mjs). Counted by the census, which sees a read whole, not a follow.
test('S13, guard-speed S1: the Guard and Records answers read neither scope/refusals.jsonl nor slop/checks.jsonl, an append included', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), S = f.pa.state, ref = path.join(S, 'scope', 'refusals.jsonl'), chk = path.join(S, 'slop', 'checks.jsonl');
  const row = why => JSON.stringify({ at: new Date().toISOString(), run: 'RUN-1', lane: 'seabed', tool: 'Edit', target: 'a.mjs', why }) + '\n';
  const GETS = ['/api/guard?project=kestrel&part=header', '/api/records?project=kestrel'];
  // how often each of the two logs was read, over both routes' answers so far
  const reads = async () => { const c = (await f.get('/api/speed')).data.census, n = { 'refusals.jsonl': 0, 'checks.jsonl': 0 };
    for (const k of ['/api/guard', '/api/records']) for (const r of c[k]?.log_reads ?? []) if (path.basename(r.path) in n) n[path.basename(r.path)] += r.n;
    return n; };
  try {
    for (const r of GETS) assert.equal((await f.get(r)).status, 200, r);   // each route's first answer is its warm-up: the census leaves it out
    for (const x of [ref, chk]) fs.mkdirSync(path.dirname(x), { recursive: true });
    fs.writeFileSync(ref, row('outside Scope (DIR-1)')); fs.writeFileSync(chk, JSON.stringify({ branch: 'norn/seabed', base: 'a', head: 'b', hash: 'h', at: new Date().toISOString(), findings: [] }) + '\n');
    for (let i = 0; i < 3; i++) for (const r of GETS) assert.equal((await f.get(r)).status, 200, r);
    const a = await reads();
    assert.deepEqual(a, { 'refusals.jsonl': 0, 'checks.jsonl': 0 }, '6 answers read neither log');
    fs.appendFileSync(ref, row('outside Scope again (DIR-1)'));
    for (const r of GETS) assert.equal((await f.get(r)).status, 200, r);
    assert.deepEqual(await reads(), { 'refusals.jsonl': 0, 'checks.jsonl': 0 }, 'an append is followed, not read whole');
  } finally { await f.done(); }
});

// guard-speed S2 (RM-b-82): the header (index.html guardHeader), Runs and Settings fetched the full Guard view - live 185 KB on norn,
// 118 KB of it the 125 unrated second-voice rows (why, quote, source each). Each now reads the header part: on 200 such rows, sized as
// the live ones, every /api/guard answer they fetch stays within the route's KB
test('guard-speed S2: the header, Runs and Settings read a Guard answer within its KB on 200 unrated second-voice rows', async () => {
  const f = await fixture({ dash: { speedEvalMs: 0 } }), chk = path.join(f.pa.state, 'slop', 'checks.jsonl'), at = new Date().toISOString();
  const vf = i => ({ rule: `M${i % 7}`, level: 'WARN', file: `engine/lib/mod${i % 40}.mjs`, line: i + 1, msg: `a model finding ${i}: `.padEnd(210, 'why it reads as slop, said at the live length. '),
    snippet: `const x${i} = `.padEnd(130, 'y'), fp: createHash('sha1').update(String(i)).digest('hex').slice(0, 16), new: true, shadow: true, voice: true });
  fs.mkdirSync(path.dirname(chk), { recursive: true });
  fs.writeFileSync(chk, JSON.stringify({ branch: 'norn/b/seabed', base: 'a', head: 'b', hash: 'h', run: 'RUN-1', at, findings: Array.from({ length: 200 }, (_, i) => vf(i)) }) + '\n');
  const { loadTab, guardHeadUrl } = await import('../engine/dash/ui.mjs'), html = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'index.html'), 'utf8');
  const kb = {}, get = async u => { const x = await f.get(u); if (u.startsWith('/api/guard')) kb[u] = Buffer.byteLength(JSON.stringify(x.data)) / 1024; return x.data; };
  try {
    const runs = await loadTab('runs', 'kestrel', get), set = await loadTab('settings', 'kestrel', get);
    for (const [u, n] of Object.entries(kb)) assert.ok(n <= BUDGETS.routes['/api/guard'].kb, `${u}: ${Math.round(n)} KB (budget ${BUDGETS.routes['/api/guard'].kb})`);
    assert.equal(runs.guard.rows.filter(r => r.id.startsWith('V-')).length, 200, 'every second-voice row reaches the chips');
    assert.ok(set.guard.rows.length >= 200);
    assert.match(html, /function guardHeader\(\) \{[^]*?shared\(guardHeadUrl\(/, 'the header fetches the same part');
    assert.deepEqual([guardHeadUrl('project=kestrel'), ...Object.keys(kb)], Array(2).fill('/api/guard?project=kestrel&part=header'), 'the three read one answer (joined in the page)');
  } finally { await f.done(); }
});
