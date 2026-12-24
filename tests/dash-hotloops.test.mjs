// dash-speed S1a (RM-b-82, DIR-b-37): the hot loops of /api/lanes stay linear. On a fixture of 200 lanes (half with a worktree that
// does not exist), 150 branch refs and 1,500 runs: one branchesView keys each path once (a realpath per distinct path, not per ref x
// lane), and runClosure over every run indexes the records once (normRepo / idNum per record, not per pair). The answers are the
// ones before the change: a digest of branchesView and every runClosure on the fixture. A lane's own answer is lanestate.mjs's, and
// its cost is tests/lane-state-speed.test.mjs's.
// dash-process P5: the dashboard's build keys its paths on fs.promises first - a GET /api/agents calls no sync realpath.
// Counts, never wall time (docs/TESTING.md T3). Records + temp dirs, no git; S1b's tests below ask the dash fixture's server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mkTmp } from './helpers/tmp.mjs';
import { branchesView, branchesFile, viewCounts, viewKeysA } from '../engine/lib/branches.mjs';
import { runClosure, closureCounts } from '../engine/lib/closure.mjs';
import { record } from '../engine/lib/records.mjs';
import { fixture as dashFixture } from './helpers/dash-fixture.mjs';

const NOW = Date.parse('2026-12-01T12:00:00Z'), AT = '2026-12-01T11:50:00Z', B = 'a'.repeat(40);
const sha = n => String(n).padStart(40, 'c');
const LANES = 200, REFS = 150, RUNS = 1500;

// the fixture: lane i has worktree <root>/wt/l<i> (made) when i is even, <root>/gone-l<i> (never made) when odd; lanes below 100 name
// their branch, lanes 100-149 are found by their worktree; runs spread over the lanes, each base the head of the lane's run 200 earlier
function fixture() {
  const root = path.dirname(path.dirname(mkTmp('hotloops-'))).split(path.sep).join('/');
  const wtOf = i => (i % 2 ? `${root}/gone-l${i}` : `${root}/wt/l${i}`);
  for (let i = 0; i < LANES; i += 2) fs.mkdirSync(wtOf(i), { recursive: true });
  const items = {}, ev = (e, data = {}) => ({ ev: e, by: 'controller', ts: AT, data });
  for (let i = 0; i < LANES; i++) items[`L:l${i}`] = { id: `L:l${i}`, kind: 'lane', state: i % 10 === 0 ? 'archived' : i % 7 === 0 ? 'parked' : 'active',
    data: { name: `l${i}`, ...(i < 100 ? { branch: `norn/l${i}` } : {}), worktree: wtOf(i) }, history: [ev('create')] };
  const runs = {};
  for (let n = 1; n <= RUNS; n++) {
    const id = `RUN-${n}`, li = (n * 7) % LANES, state = n > 1495 ? (n === RUNS ? 'queued' : 'running') : n % 37 === 0 ? 'lost' : n % 11 === 0 ? 'killed' : 'exited';
    const r = { id, kind: 'run', state, data: { kind: 'worker', lane: `l${li}`, stage: `S${n % 4}`, ...(n % 50 ? { worktree: wtOf(li) } : {}), ...(n % 13 ? { base: n > 200 ? sha(n - 200) : B } : {}) },
      history: [{ ev: 'start', by: 'launcher', ts: AT, data: {} }] };
    if (!['running', 'queued'].includes(state)) { r.end = { outcome: n % 3 ? 'stopped' : 'done', head: sha(n), branch: n % 17 ? `norn/l${li}` : 'HEAD' }; r.history.push({ ev: 'end', by: 'launcher', ts: AT, data: r.end }); }
    if (n % 4 < 2) { r.review = { refs: n % 4 ? [id] : ['DEC-1'] }; r.history.push({ ev: 'review', by: 'checkin', run: 'RUN-9999', ts: AT, data: r.review }); }
    if (n % 19 === 0) r.resume = { next: `RUN-${n + 200}` };
    if (n % 23 === 0) { r.drop = { why: 'not needed' }; r.history.push({ ev: 'drop', by: 'controller', ts: AT, data: r.drop }); }
    if (r.end && r.data.base) runs[id] = [{ own: 0, on_main: 'none' }, { own: 2, on_main: 'yes', how: 'on main', took: { sha: sha(n + 9000), pr: n } }, { own: 3, on_main: 'no', reachable: true },
      { own: 1, on_main: 'gone' }, { own: null, on_main: 'unknown' }][n % 5];
    items[id] = r;
  }
  items['DEC-1'] = { id: 'DEC-1', kind: 'decision', state: 'in-force', data: { why: 'see RUN-40 and RUN-41', refs: ['RUN-42'] }, history: [ev('create', { on_runs: ['RUN-43'] })] };
  items['DEC-2'] = { id: 'DEC-2', kind: 'decision', state: 'in-force', data: { why: 'parked work', drop: { branch: 'norn/l5', tip: sha(5005) } }, history: [ev('create')] };
  const refs = [];
  for (let i = 0; i < REFS; i++) {
    const tip = { sha: sha(5000 + i), last: NOW - i * 5 * 3600e3, author: 'a', subject: `s${i}` };
    refs.push({ name: `norn/l${i}`, local: i % 9 ? tip : null, remote: i % 3 ? null : { ...tip, sha: i % 6 ? tip.sha : sha(7000 + i) }, ahead: i % 4, behind: i * 3, merged: i % 4 === 0, how: i % 4 ? null : 'merged' });
  }
  const worktrees = [];
  for (let i = 0; i < REFS; i++) if (i % 2 === 0 || i % 5 === 0) worktrees.push({ path: wtOf(i), branch: `norn/l${i}`, dirty: i % 5 === 0 ? 2 : 0, missing: i % 2 === 1, primary: false, head: sha(5000 + i) });
  for (let k = 0; k < 3; k++) worktrees.push({ path: `${root}/mq/x${k}`, branch: null, dirty: 0, missing: false, primary: false, head: sha(8000 + k) });
  const prs = refs.filter((_, i) => i % 6 === 0).map((x, k) => ({ head: x.name, number: 100 + k, state: k % 2 ? 'merged' : 'open', url: `https://example.test/pr/${100 + k}` }));
  const facts = { at: AT, main: 'main', refs, worktrees, prs, runs };
  const dlvs = [{ id: 'DLV-1', kind: 'deliverable', state: 'open', data: { branch: 'norn/l2', lane: 'l2' }, history: [] },
    { id: 'DLV-2', kind: 'deliverable', state: 'parked', data: { branch: 'norn/l100', lane: 'l100' }, history: [{ ev: 'pr', data: { url: 'https://example.test/pr/9', number: 9 } }] }];
  const live = new Set(Object.values(items).filter(r => r.state === 'running').map(r => r.id));
  return { root, items, facts, dlvs, live };
}
const view = f => branchesView({ facts: f.facts, items: f.items, live: f.live, dlvs: f.dlvs, project: 'p', now: NOW });
const ctxOf = (f, v) => ({ items: f.items, facts: f.facts, rows: v.rows, dlvs: f.dlvs, now: NOW, live: f.live });
const runsOf = f => Object.values(f.items).filter(i => i.kind === 'run');

test('one branchesView keys each path once: realpath calls <= refs + lanes + worktrees + 10, not refs x lanes', () => {
  const f = fixture(), orig = fs.realpathSync.native;
  let n = 0;
  fs.realpathSync.native = function (...a) { n++; return orig.apply(this, a); };
  try { view(f); } finally { fs.realpathSync.native = orig; }
  const max = REFS + LANES + f.facts.worktrees.length + 10;
  assert.ok(n <= max, `${n} realpath calls for one branchesView (at most ${max})`);
});

test('runClosure over every run indexes the records once: normRepo <= 4 x (runs + lanes), idNum <= 20 x runs', () => {
  const f = fixture(), ctx = ctxOf(f, view(f));
  closureCounts.key = 0; closureCounts.idNum = 0;
  for (const r of runsOf(f)) runClosure(r, ctx);
  assert.ok(closureCounts.key <= 4 * (RUNS + LANES), `${closureCounts.key} normRepo calls (at most ${4 * (RUNS + LANES)})`);
  assert.ok(closureCounts.idNum <= 20 * RUNS, `${closureCounts.idNum} idNum calls (at most ${20 * RUNS})`);
});

test('the answers are the ones before the change: branchesView, every runClosure (a digest)', () => {
  const f = fixture(), v = view(f), ctx = ctxOf(f, v);
  const out = { v, runs: runsOf(f).map(r => runClosure(r, ctx)) };
  const text = JSON.stringify(out).split(f.root).join('<T>');
  // taken before the change (red: 10,899 realpath, 4,952,656 normRepo); run-own-commits re-pinned it: the 140 fixture runs with own 0 /
  // on_main none whose base is not their head now read 'made no commit of its own' (was 'made no commit'), nothing else moved;
  // lane-words S1 re-pinned it: laneClosure's ready is nothing_lost (no 'ready for archive' words) and work off main reads what is missing and
  // the act ('N commits not on main: no pull request, no run - open a pull request, or drop them', 'pull request #n is open for them'), nothing else moved;
  // lane-state S3a re-pinned it (was cee127d0...): laneClosure is deleted, so its lane answers left the digest; branchesView and runClosure unchanged;
  // merge-credit MC1-r2 re-pinned it (was 1b017349...): the 130 fixture runs ended without DONE, not reviewed, whose own work is on main read closed,
  // '<head> on main' (was waits-for-review); nothing else moved;
  // the status fixes of 22 December re-pinned it (was 4ce2b3df...): the 21 fixture runs ruled dropped read dropped (was carried or lost), 3 branches of
  // archived lanes read stale (was awaiting merge), PR #9, in no list, has no state (was open: its branch and that lane's 7 runs), and the 14 runs a
  // resume went on from read carried, 'goes on as RUN-n' (was waits-for-review); nothing else moved;
  // the second look of 23 December re-pinned it (was 81f341ec...): a row says whether its PR was read (pr_unread), lane l5's branch, ruled dropped, reads stale (was
  // lost), and the 42 runs of archived lanes no longer wait for a review: 39 closed, 3 with no start commit on record; nothing else moved;
  // the closure's words of 24 December re-pinned it (was a440b9d1...): each answer says whether its run stood on no branch (detached), 48 rulings leave their reviewer to
  // reviewed.by, and 68 runs that ended DONE or closed no longer say 'nothing followed'; nothing else moved
  assert.equal(crypto.createHash('sha256').update(text).digest('hex'), 'a6e2b4b2604b014c622e06ad422d44b436fb34ad93cc994ce98afbde4f35ab90');
});

// dash-process P5: the keys read on fs.promises (viewKeysA) build the same view with no sync realpath
test('branchesView with its keys read beforehand: the same rows, 0 sync realpaths', async () => {
  const f = fixture(), keys = await viewKeysA(f.facts, f.items), orig = fs.realpathSync.native;
  let n = 0, v;
  fs.realpathSync.native = function (...a) { n++; return orig.apply(this, a); };
  try { v = branchesView({ facts: f.facts, items: f.items, live: f.live, dlvs: f.dlvs, project: 'p', now: NOW, keys }); } finally { fs.realpathSync.native = orig; }
  assert.equal(n, 0, `${n} sync realpath calls with the keys handed in`);
  assert.deepEqual(v, view(f));
});

// dash-speed S1b: the server's closureCtx is memoised per project. /api/lanes, /api/agents and /api/home asked twice with nothing
// changed build each branchesView once; a records append, a branches.json rewrite or a run going live builds it again, and that answer is
// a fresh dashboard's. branchesView's own counter (viewCounts) counts the builds: since P5 the dashboard's build keys no path itself.
// The reused answers equal the built ones (time and temp root scrubbed).
const ROUTES = ['/api/lanes?project=kestrel', '/api/agents?project=kestrel', '/api/home?project=kestrel'];
function hotScene(f) {
  const S = f.pa.state, wt = n => path.join(f.root, 'hotwt', n).split(path.sep).join('/'), H = 'b'.repeat(40);
  for (const n of ['gen', 'seabed', 'hot', 'loose']) fs.mkdirSync(wt(n), { recursive: true });
  // one second apart, so no two records tie on their time (a tie orders rows by chance and the digest moves)
  let t = Date.now(); const R = e => record(S, e, { now: () => new Date(t += 1000) });
  R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'hot', worktree: wt('hot') } });
  const run = (lane, stage) => R({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, stage, base: B, worktree: wt(lane) } }).id;
  const end = (id, data) => R({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, ...data } });
  const r1 = run('gen', 'S1'); end(r1, { outcome: 'stopped', why: 'red', head: B, branch: 'norn/gen' });
  const r2 = run('seabed', 'S2'); end(r2, { outcome: 'done', head: H, branch: 'norn/seabed' });
  const r3 = run('hot', 'S1');   // running, no heartbeat yet: not live
  const ref = (name, o = {}) => ({ name, local: { sha: H, last: Date.now() - 3600e3 }, remote: null, ahead: 1, behind: 2, merged: false, how: null, ...o });
  const facts = ahead => ({ at: new Date().toISOString(), main: 'main', refs: [ref('norn/gen', { ahead }), ref('norn/seabed', { merged: true, how: 'merged' }), ref('norn/hot')],
    worktrees: [['gen', 'norn/gen'], ['seabed', 'norn/seabed'], ['hot', 'norn/hot'], ['loose', null]].map(([l, b]) => ({ path: wt(l), branch: b, dirty: 0, missing: false, primary: false, head: H })),
    prs: [], runs: { [r1]: { own: 0, on_main: 'none' }, [r2]: { own: 1, on_main: 'yes', how: 'on main' } } });
  const writeFacts = ahead => fs.writeFileSync(branchesFile(S), JSON.stringify(facts(ahead)));
  writeFacts(0);
  return { r1, r2, r3, writeFacts };
}
// the routes' answers, with what moves with the clock scrubbed (timestamps, ages) and the temp root as <T>
const scrub = (f, x) => JSON.stringify(x).split(f.root.split(path.sep).join('/')).join('<T>').split(JSON.stringify(f.root).slice(1, -1)).join('<T>')
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<TS>').replace(/"(\w*age\w*|at|now|last|\w*_ms)":-?\d+(\.\d+)?/g, '"$1":0').replace(/"pending":(true|false)/g, '"pending":0')   // pending: the deliverables child's first answer
  .replace(/\d+ (?:d|h|min|s)(?: \d+ (?:h|min|s))? ago/g, '<AGO>');   // "59 s ago" becomes "1 min ago" between two asks
// the roadmap tree first: a lane's next stage is the tree's (server.mjs worldOf reads the `road show` child's last tree, never waits
// for it), so a dashboard that had it said "S2 landed ...; RUN-1 is not closed" and one restarted a moment before, its boot child
// not landed, said "next stage unknown (the roadmap is not read yet)" (CI 47374502151, Windows: a child starts slower there). The
// GET awaits the first tree (roadmapOf); it builds no branchesView, so hotCount's count is the routes' alone
async function askAll(f) { await f.get('/api/roadmap?project=kestrel'); const out = []; for (const r of ROUTES) out.push(scrub(f, (await f.get(r)).data)); return out; }
// S13: every branchesView a request builds counts, closureCtx's or any other (the Lanes rows read lanestate.mjs's world, no closure hook
// of their own); the other project has no branches.json, so its views build nothing
async function hotCount(fn) { const n0 = viewCounts.builds, out = await fn(); return { out, n: viewCounts.builds - n0 }; }

test('lanes, agents and home asked twice with no change build branchesView once; the reused answers are the built ones',{ timeout: 120000 }, async () => {
  const f = await dashFixture();
  try {
    hotScene(f);
    const a = await hotCount(() => askAll(f)), b = await hotCount(() => askAll(f));
    assert.ok(a.n > 0, `the first asks build branchesView (${a.n} builds)`);
    assert.equal(b.n, 0, `the second asks reuse the closure context (${b.n} builds, the first asks made ${a.n})`);
    assert.deepEqual(b.out, a.out, 'the reused answers are the built ones');
    // no digest of the answers here: #389 pinned one to prove the memo changed no byte. It held every field of three whole answers,
    // the words of an age ("2 s ago") among them: it went red on main once (CI 46942646398) on code where it passes elsewhere, and
    // would break with any later change of a route. The byte compare was that pull request's job, not a standing test's
  } finally { await f.done(); }
});

test('a records append, a branches.json rewrite and a run going live each build it again: the answer is a fresh dashboard\'s', { timeout: 180000 }, async () => {
  const f = await dashFixture();
  try {
    const s = hotScene(f);
    await askAll(f);
    for (const [what, change] of [['records append', () => record(f.pa.state, { kind: 'run', ev: 'review', id: s.r1, by: 'checkin', data: { refs: ['DEC-1'], why: 'ok' } })],
      ['branches.json rewrite', () => s.writeFacts(4)],
      ['a run going live', () => fs.writeFileSync(path.join(f.pa.state, 'hb', `${s.r3}.hb`), '{}')],
      ['a run ending', () => record(f.pa.state, { kind: 'run', ev: 'end', id: s.r3, by: 'launcher', data: { exit: 0, outcome: 'done', head: B, branch: 'norn/hot' } })]]) {
      change();
      const c = await hotCount(() => askAll(f));
      assert.ok(c.n > 0, `${what}: branchesView built again`);
      await f.restart();
      assert.deepEqual(c.out, await askAll(f), `${what}: the answer is a fresh dashboard's`);
    }
  } finally { await f.done(); }
});

// dash-process P5 (RM-b-82): the closure context's paths are keyed on fs.promises before the build. 30 lane worktrees (half made, half
// gone), a run in each, branches.json naming them: after a records append (a new fold, so the GET builds the context again), one
// GET /api/agents?part=live calls fs.realpathSync (either form) 0 times while it is in flight, and it did build a branchesView
test('GET /api/agents?part=live on 30 lane worktrees builds the closure context with no sync realpath', { timeout: 120000 }, async () => {
  const f = await dashFixture();
  try {
    const S = f.pa.state, wt = n => path.join(f.root, 'p5wt', n).split(path.sep).join('/'), H = 'b'.repeat(40);
    let t = Date.now(); const R = e => record(S, e, { now: () => new Date(t += 1000) });
    const names = Array.from({ length: 30 }, (_, i) => `w${i}`);
    names.forEach((n, i) => { if (i % 2 === 0) fs.mkdirSync(wt(n), { recursive: true });
      R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: n, branch: `norn/${n}`, worktree: wt(n) } });
      const id = R({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: n, stage: 'S1', base: B, worktree: wt(n) } }).id;
      R({ kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', head: H, branch: `norn/${n}` } }); });
    fs.writeFileSync(branchesFile(S), JSON.stringify({ at: new Date().toISOString(), main: 'main', prs: [], runs: {},
      refs: names.map(n => ({ name: `norn/${n}`, local: { sha: H, last: Date.now() - 3600e3 }, remote: null, ahead: 1, behind: 0, merged: false, how: null })),
      worktrees: names.map(n => ({ path: wt(n), branch: `norn/${n}`, dirty: 0, missing: false, primary: false, head: H })) }));
    await f.get('/api/agents?project=kestrel&part=live');   // the boot build and the first one: the next GET's build is the one counted
    R({ kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a new fold', via: 'chat' } });
    const sync = fs.realpathSync, native = fs.realpathSync.native, n0 = viewCounts.builds; let n = 0;
    const count = fn => function (...a) { n++; return fn.apply(this, a); };
    fs.realpathSync = Object.assign(count(sync), { native: count(native) });
    let r; try { r = await f.get('/api/agents?project=kestrel&part=live'); } finally { fs.realpathSync = sync; }
    assert.equal(r.status, 200);
    assert.ok(viewCounts.builds > n0, 'the GET built the closure context again');
    assert.equal(n, 0, `${n} sync realpath calls inside the GET`);
  } finally { await f.done(); }
});
