// lane-collide S1b: the collision door in startRun and the fill walk, on temp git repos and records (made-up lanes: web-nav restructures,
// web-runs works inside it, base / top are a stacked pair). A run behind an `Exclusive:` holder is queued, named in the walk and starts by
// itself once the holder's work is on main; a stacked run waits for `after (auto)`; two queued runs never wait on each other; `allow`
// releases a hold and its case records it; a warned run starts with the `collide:` lines and the worker's prompt line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkTmp } from './helpers/tmp.mjs';
import { settled } from './helpers/settled.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { startRun, readiness } from '../engine/lib/runs.mjs';
import { fillQueue } from '../engine/lib/fill.mjs';
import { requeueRun } from '../engine/lib/requeue.mjs';
import { readCollideHolds } from '../engine/lib/runio.mjs';
import { fillers } from './helpers/fillers.mjs';
import { casesOf, actionsOf, openCase, caseAction } from '../engine/lib/intents.mjs';
import { mergeQueue } from '../engine/lib/mergeq.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { parseAfter } from '../engine/lib/after.mjs';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd, ...a) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const fwd = p => p.split(path.sep).join('/');
const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const FILES = ['web/app.mjs', 'web/nav.mjs', 'web/pages/runs.mjs', 'web/pages/board.mjs', 'lib/core.mjs', 'lib/util.mjs', 'docs/guide.md'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 30000) { const t0 = performance.now(); for (;;) { const v = fn(); if (v) return v; if (performance.now() - t0 > ms) throw new Error('timeout waiting'); await sleep(50); } }

function fixture({ land_wait_min = 0 } = {}) {
  const t = mkTmp('meta-cdoor-'), origin = path.join(t, 'origin.git'), home = path.join(t, 'home'), state = path.join(t, 'state', 'k'), locks = path.join(t, 'state', 'locks');
  git(t, 'init', '-q', '--bare', '-b', 'main', origin);
  git(t, 'clone', '-q', origin, home);
  git(home, 'checkout', '-q', '-b', 'main');
  for (const f of FILES) put(path.join(home, f), `// ${f}\n`);
  git(home, 'add', '-A'); git(home, 'commit', '-qm', 'base'); git(home, 'push', '-q', 'origin', 'main');
  for (const d of [state, locks]) fs.mkdirSync(d, { recursive: true });
  const pf = path.join(t, 'project.json');
  // land_wait_min 0: these tests are about the door's hold / after / warn, not S1c's land-first wait (collide-tick.test.mjs covers it;
  // the ruling row here turns it on)
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'k', title: 'k', root: fwd(home), ledger: '${root}/L.md', briefs_dir: '${root}', policy: { slop: { enabled: false }, collide: { auto: { land_wait_min } } } }));
  const f = { t, home, state, locks, pf };
  f.lane = (lane, edits = {}, from = 'origin/main') => {
    const wt = path.join(t, 'wt', lane);
    git(home, 'worktree', 'add', '-q', '-b', `norn/${lane}`, wt, from);
    for (const [file, s] of Object.entries(edits)) { put(path.join(wt, file), s); git(wt, 'add', '-A'); git(wt, 'commit', '-qm', `${lane}: ${file}`); }
    return fwd(wt);
  };
  f.brief = (name, text) => { const p = path.join(t, 'briefs', `${name}.md`); put(p, text); return p; };
  /** an ended DONE run of lane L with its open deliverable: the unlanded work every later start is behind */
  f.unlanded = (lane, wt, brief) => {
    const run = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane, stage: 'S1', worktree: wt, brief } }).id;
    record(state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { outcome: 'done', exit: 0 } });
    const tip = git(home, 'rev-parse', `norn/${lane}`);
    return record(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: fwd(home), branch: `norn/${lane}`, tip, lane, run, delivers: lane, source: 'run', done_utc: new Date().toISOString() } }).id;
  };
  /** the lane's work lands: its branch is pushed to main and the home fetches it (origin/main moves) */
  f.land = lane => { git(home, 'push', '-q', 'origin', `norn/${lane}:main`); git(home, 'fetch', '-q', 'origin'); };
  // the run's policy is this one, not project.json's: slop off here too, or every fake run's end does a full slop check (14 s idle,
  // past the 30 s settle wait under CI load on Windows) before its supervisor exits
  f.opts = (o = {}) => ({ state, locksDir: locks, executor: 'fake', notes: path.join(t, `${o.lane}-NOTES.md`), hbMs: 150, staleMs: 60000, ctx_from: pf,
    policy: { auto_resume_max: 0, slop: { enabled: false } }, budget: { max_claude_workers: 4 }, tick: null, ...o });
  f.item = id => loadState(state).items[id];
  f.ended = id => waitFor(() => { const it = f.item(id); return settled(it) && it; });
  f.row = id => readiness(state).find(r => r.id === id);
  f.norn = (...args) => spawnSync(process.execPath, [NORN, ...args, '--project', pf, '--state', state], { encoding: 'utf8', windowsHide: true,
    env: { ...ENV, META_ROOT: t, HOME: t, USERPROFILE: t, META_NO_TICK: '1', META_RUN_ID: '', META_ROLE: '' } });
  return f;
}

test('exclusive: a run behind an Exclusive: holder is queued, the holder lands first in the merge queue, the run starts once it is merged', async () => {
  const f = fixture();
  const nav = f.lane('web-nav', { 'web/nav.mjs': 'moved\n', 'web/app.mjs': 'new nav\n' });
  const dlv = f.unlanded('web-nav', nav, f.brief('nav', '# web-nav NAV - the restructure\nScope: web/**\nExclusive: web/**\nTests: t\nDone: d\n'));
  const other = f.lane('lib-core', { 'lib/core.mjs': 'core\n' });
  const odlv = f.unlanded('lib-core', other, f.brief('core', '# lib-core S1\nScope: lib/**\nTests: t\nDone: d\n'));
  const wt = f.lane('web-runs');
  const r = startRun(f.opts({ lane: 'web-runs', stage: 'RUNS', worktree: wt, brief: f.brief('runs', '# web-runs RUNS\nScope: web/pages/**\nTests: t\nDone: d\nmode: done\n') }));
  assert.equal(r.queued, true, 'held, not started');
  assert.match(r.why, /^collide: territory \(exclusive\) \(COL-1\) - waits for lane web-nav$/);
  assert.match(r.collide.join('\n'), /collide: territory \(exclusive\), hold \(COL-1\) - lane web-nav\. Exclusive: web\/\*\* of lane web-nav/);
  const c = casesOf(f.state)['COL-1'];
  assert.equal(c.data.door, 'run');
  assert.deepEqual(actionsOf(c).map(a => [a.action, a.args.run]), [['hold', r.run]]);
  assert.deepEqual(readCollideHolds(f.state)[r.run].holders, ['web-nav']);
  // the fill re-judges it: still held (the walk names the holder), nothing started, no second case or action
  assert.deepEqual(fillQueue(f.state), []);
  assert.ok(f.row(r.run).terms.includes('collide: territory (exclusive) (COL-1) - waits for lane web-nav'), JSON.stringify(f.row(r.run).terms));
  assert.equal(Object.keys(casesOf(f.state)).length, 1);
  assert.equal(actionsOf(casesOf(f.state)['COL-1']).length, 1);
  // meanwhile the holder's deliverable is first in the merge queue (the older lib-core one would go first without the wait)
  const mq = mergeQueue({ stateDir: f.state, project: loadProject(f.pf) }).rows;
  assert.deepEqual(mq.map(x => [x.id, x.waiters]), [[dlv, 1], [odlv, 0]]);
  // the holder's work lands: the next fill starts the run by itself, the case records the release
  f.land('web-nav');
  const got = fillQueue(f.state);
  assert.deepEqual(got.map(x => x.queued), [r.run]);
  assert.deepEqual(actionsOf(casesOf(f.state)['COL-1']).map(a => a.action), ['hold', 'released']);
  assert.equal(readCollideHolds(f.state)[r.run], undefined);
  await f.ended(got[0].next);
});

test('stacked: a run on a branch stacked on an unmerged one shows after (auto) and starts when its base merges', async () => {
  const f = fixture();
  const base = f.lane('base', { 'lib/core.mjs': 'base work\n' });
  const dlv = f.unlanded('base', base, f.brief('base', '# base S1\nScope: lib/core.mjs\nTests: t\nDone: d\n'));
  const top = f.lane('top', { 'lib/util.mjs': 'top work\n' }, 'norn/base');
  const r = startRun(f.opts({ lane: 'top', stage: 'S2', worktree: top, brief: f.brief('top', '# top S2\nScope: lib/util.mjs\nTests: t\nDone: d\nmode: done\n') }));
  assert.equal(r.queued, true);
  assert.match(r.why, new RegExp(`^after \\(auto\\): dlv:${dlv}:merged - branch norn/top contains 1 commit of lane base's unmerged branch norn/base$`));
  assert.deepEqual(actionsOf(casesOf(f.state)['COL-1']).map(a => [a.action, a.args.after]), [['after', `dlv:${dlv}:merged`]]);
  assert.deepEqual(fillQueue(f.state), []);
  assert.ok(f.row(r.run).terms.some(x => x.startsWith(`after (auto): dlv:${dlv}:merged`)), JSON.stringify(f.row(r.run).terms));
  f.land('base');
  const got = fillQueue(f.state);
  assert.deepEqual(got.map(x => x.queued), [r.run]);
  await f.ended(got[0].next);
});

test('first come: of two queued runs whose Exclusive: lines meet, only the later one is held - they never wait on each other', () => {
  const f = fixture();
  const q = record(f.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'later', lane: 'x', options: [{ key: 'a', text: 'A' }], blocks: [] } }).id;
  const after = parseAfter(`q:${q}`);
  const a = startRun(f.opts({ lane: 'web-a', stage: 'A', worktree: f.lane('web-a'), after, brief: f.brief('a', '# web-a A\nScope: web/**\nExclusive: web/nav.mjs\nTests: t\nDone: d\n') }));
  const b = startRun(f.opts({ lane: 'web-b', stage: 'B', worktree: f.lane('web-b'), after, brief: f.brief('b', '# web-b B\nScope: web/**\nExclusive: web/app.mjs\nTests: t\nDone: d\n') }));
  assert.deepEqual(fillQueue(f.state), []);
  const terms = id => f.row(id).terms.filter(x => x.startsWith('collide:'));
  assert.deepEqual(terms(a.run), [], 'the first queued run is held by nothing later');
  assert.deepEqual(terms(b.run), ['collide: territory (exclusive) (COL-1) - waits for lane web-a']);
  assert.deepEqual(Object.keys(readCollideHolds(f.state)), [b.run]);
});

test('re-queue (work-order W1): a re-queued run keeps its place and its holds - the first stays free, the held one stays held under its new id', () => {
  const f = fixture();
  const q = record(f.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'later', lane: 'x', options: [{ key: 'a', text: 'A' }], blocks: [] } }).id;
  const after = parseAfter(`q:${q}`);
  const a = startRun(f.opts({ lane: 'web-a', stage: 'A', worktree: f.lane('web-a'), after, brief: f.brief('a', '# web-a A\nScope: web/**\nExclusive: web/nav.mjs\nTests: t\nDone: d\n') }));
  const b = startRun(f.opts({ lane: 'web-b', stage: 'B', worktree: f.lane('web-b'), after, brief: f.brief('b', '# web-b B\nScope: web/**\nExclusive: web/app.mjs\nTests: t\nDone: d\n') }));
  assert.deepEqual(fillQueue(f.state), []);
  const terms = id => f.row(id).terms.filter(x => x.startsWith('collide:'));
  const since = readCollideHolds(f.state)[b.run].since;
  // the first is re-queued: a new id, later in time, still ahead of the held one (its family's first queue time)
  const a2 = requeueRun({ state: f.state, run: a.run, by: 'controller', why: 'DEC-1' }).next;
  assert.deepEqual(fillQueue(f.state), []);
  assert.deepEqual(terms(a2), [], 'the re-queued first run is still held by nothing');
  assert.deepEqual(terms(b.run), ['collide: territory (exclusive) (COL-1) - waits for lane web-a']);
  assert.deepEqual(Object.keys(readCollideHolds(f.state)), [b.run]);
  // the held one is re-queued: its hold moves to the new id, its since kept
  const b2 = requeueRun({ state: f.state, run: b.run, by: 'controller', why: 'DEC-1' }).next;
  assert.deepEqual(Object.keys(readCollideHolds(f.state)), [b2]);
  assert.equal(readCollideHolds(f.state)[b2].since, since);
  assert.deepEqual(fillQueue(f.state), []);
  assert.deepEqual(terms(b2), ['collide: territory (exclusive) (COL-1) - waits for lane web-a']);
  assert.deepEqual(Object.keys(readCollideHolds(f.state)), [b2]);
  assert.equal(readCollideHolds(f.state)[b2].since, since, 'the fill keeps the moved hold, not a new one');
});

test('allow: `norn collide allow` releases the hold, the fill it requests starts the run and the case records allow + released', async () => {
  const f = fixture();
  const nav = f.lane('web-nav', { 'web/nav.mjs': 'moved\n' });
  f.unlanded('web-nav', nav, f.brief('nav', '# web-nav NAV\nScope: web/**\nExclusive: web/**\nTests: t\nDone: d\n'));
  const r = startRun(f.opts({ lane: 'web-runs', stage: 'RUNS', worktree: f.lane('web-runs'), brief: f.brief('runs', '# web-runs RUNS\nScope: web/pages/**\nTests: t\nDone: d\nmode: done\n') }));
  assert.equal(r.queued, true);
  const no = f.norn('collide', 'allow', 'COL-1', '--as', 'checkin', '--why', 'they touch other files');
  assert.equal(no.status, 3, no.stdout + no.stderr);
  assert.match(no.stderr, /an allow past territory \(exclusive\) is the controller's/);
  const ok = f.norn('collide', 'allow', 'COL-1', '--as', 'controller', '--why', 'the restructure leaves web/pages alone');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^COL-1: allow web-nav\+web-runs for territory - the pair is no longer held \(DEC-\d+\)\r?\nfill requested: norn fill pid \d+/);   // work-order W3: no tick
  const next = await waitFor(() => f.item(r.run).fill?.next);
  const acts = actionsOf(casesOf(f.state)['COL-1']);
  assert.deepEqual(acts.map(a => [a.action, a.by]), [['hold', 'launcher'], ['allow', 'controller'], ['released', 'launcher']]);
  const { dec, ...args } = acts[1].args;   // S2a: an allow is a recorded decision, the case names it
  assert.deepEqual(args, { pair: 'web-nav+web-runs', kinds: ['territory'] });
  assert.match(dec, /^DEC-/);
  await f.ended(next);
});

test('a queued run held land-first on a deliverable starts in the same fill when `norn deliverables park` is recorded', async () => {
  // RM-a-136: nothing lands a parked deliverable, so the park itself re-judges the queue - not the next supervisor exit or tick
  const f = fixture({ land_wait_min: 45 });
  const ux = f.lane('web-ux', { 'web/app.mjs': 'ux\n' });
  const dlv = f.unlanded('web-ux', ux, f.brief('ux', '# web-ux S1\nScope: web/app.mjs\nTests: t\nDone: d\n'));
  const r = startRun(f.opts({ lane: 'web-all', stage: 'S1', worktree: f.lane('web-all'), brief: f.brief('all', '# web-all S1\nScope: web/**\nTests: t\nDone: d\nmode: done\n') }));
  assert.equal(r.queued, true);
  assert.match(readCollideHolds(f.state)[r.run].why, new RegExp(`land-first: waits up to 45 min for ${dlv}`));
  const p = f.norn('deliverables', 'park', dlv, '--as', 'checkin', '--why', 'after the release');
  assert.equal(p.status, 0, p.stdout + p.stderr);
  assert.equal(readCollideHolds(f.state)[r.run], undefined, 'released in the park\'s own fill');
  assert.deepEqual(actionsOf(casesOf(f.state)['COL-1']).map(a => a.action), ['hold', 'released', 'told'], 'it starts with the covers warn');
  const next = Object.values(loadState(f.state).items).find(x => x.kind === 'run' && x.data?.lane === 'web-all' && x.id !== r.run);
  assert.ok(next, 'started');
  await f.ended(next.id);
});

// work-order W2: the rings the landing order cannot prevent - a ruled wait against it, hand-written after: conditions on each other.
// alpha's work was done first, so beta's run waits land-first for alpha; a check-in's wait makes alpha wait for beta: a ring.
function ringFixture(f) {
  const q = record(f.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'later', lane: 'x', options: [{ key: 'a', text: 'A' }], blocks: [] } }).id;
  const wa = f.lane('alpha', { 'web/app.mjs': 'alpha\n' }), wb = f.lane('beta', { 'web/app.mjs': 'beta\n' });
  const da = f.unlanded('alpha', wa, f.brief('alpha1', '# alpha S1\nScope: web/app.mjs\nTests: t\nDone: d\n'));
  const db = f.unlanded('beta', wb, f.brief('beta1', '# beta S1\nScope: web/app.mjs\nTests: t\nDone: d\n'));
  return { q, wa, wb, da, db };
}

test('W2: a ring through a ruled wait - the first run in fill order is released with a ring action; undo puts its wait back, the other run goes and starts', async () => {
  const f = fixture({ land_wait_min: 45 }), { q, wa, wb } = ringFixture(f), after = parseAfter(`q:${q}`);
  const col = openCase(f.state, { kind: 'territory', grade: 'same-files', verdict: 'warn', other: 'beta', files: ['web/app.mjs'], why: 'both change web/app.mjs', pick: null }, { lane: 'alpha' }, { lane: 'beta' }, { door: 'run' });
  caseAction(f.state, col, 'wait', { by: 'checkin', args: { pair: 'alpha+beta', kinds: ['territory'], waiter: 'alpha', holder: 'beta' }, why: 'beta first' });
  const a = startRun(f.opts({ lane: 'alpha', stage: 'S2', worktree: wa, after, brief: f.brief('alpha2', '# alpha S2\nScope: web/app.mjs\nTests: t\nDone: d\nmode: done\n') }));
  const b = startRun(f.opts({ lane: 'beta', stage: 'S2', worktree: wb, after, brief: f.brief('beta2', '# beta S2\nScope: web/app.mjs\nTests: t\nDone: d\nmode: done\n') }));
  assert.deepEqual(fillQueue(f.state), []);
  const terms = id => f.row(id).terms.filter(x => x.startsWith('collide:'));
  const acts = () => actionsOf(casesOf(f.state)[col]);
  const ring = acts().find(x => x.action === 'ring');
  assert.ok(ring, 'the fill that wrote the ring broke it in its next pass');
  assert.deepEqual(ring.args, { run: a.run, lane: 'beta', cycle: ['alpha', 'beta'] });
  assert.match(ring.why, new RegExp(`a ring of waits: lanes alpha, beta wait on each other; ${a.run} goes first`));
  assert.deepEqual(terms(a.run), [], 'alpha (first in fill order) waits for nothing now');
  assert.match(terms(b.run).join(), /land-first: waits up to 45 min for DLV-1 of lane alpha/, 'beta still waits for alpha: the order points one way');
  assert.deepEqual(Object.keys(readCollideHolds(f.state)), [b.run]);
  // undo: the ruled wait is back, and the walk does not release it again - the ring now goes through beta's run
  // findIndex on one read: actionsOf builds fresh objects per call, so an indexOf across two reads is -1 (`--action 0`)
  const n = acts().findIndex(x => x.action === 'ring') + 1, u = f.norn('collide', 'undo', col, '--action', String(n), '--as', 'checkin', '--why', 'alpha must wait');
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.match(u.stdout, new RegExp(`the ring release of ${a.run} is undone`));
  // CI-47636836545: the undo asks for a detached `norn fill` (fillIfQueued) and returns; on a loaded runner that filler's pass came after
  // the answer below - it started beta's run itself, or held queue.lock so this fill returned [] (a loser leaves the flag to the holder).
  // The fills below are this test's own: the requested one is gone first (kept as a process: helpers/fillers.mjs), so each one is the
  // only filler of its moment
  assert.match(u.stdout, /fill requested: norn fill pid \d+/);
  const fills = fillers(); fills.keep(u.stdout);
  await waitFor(() => !fills.left().length);
  assert.deepEqual(fillQueue(f.state), []);
  assert.match(terms(a.run).join(), /waits for lane beta \(a wait, COL-\d+\)/);
  assert.equal(acts().filter(x => x.action === 'ring').length, 1, 'never released twice');
  assert.deepEqual(terms(b.run), [], 'beta\'s run goes instead');
  record(f.state, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'a', via: 'chat' } });
  const got = fillQueue(f.state);
  assert.deepEqual(got.map(x => x.queued), [b.run]);
  await f.ended(got[0].next);
});

test('W2: a ring of hand-written after: conditions only - each run is a ruling row, nothing is released', () => {
  const f = fixture(), { wa, wb, da, db } = ringFixture(f);
  const a = startRun(f.opts({ lane: 'alpha', stage: 'S2', worktree: wa, after: parseAfter(`dlv:${db}:merged`), brief: f.brief('alpha2', '# alpha S2\nScope: lib/core.mjs\nTests: t\nDone: d\n') }));
  const b = startRun(f.opts({ lane: 'beta', stage: 'S2', worktree: wb, after: parseAfter(`dlv:${da}:merged`), brief: f.brief('beta2', '# beta S2\nScope: lib/util.mjs\nTests: t\nDone: d\n') }));
  assert.deepEqual(fillQueue(f.state), []);
  for (const id of [a.run, b.run]) assert.deepEqual(f.row(id).terms, ['needs a ruling: a ring of waits: lanes alpha, beta wait on each other: hand-written after: conditions only, Norn breaks none - change one']);
  assert.ok(Object.values(casesOf(f.state)).every(c => !actionsOf(c).some(x => x.action === 'ring')));
  assert.equal(loadState(f.state).items[a.run].hold?.why ?? loadState(f.state).items[a.run].hold, 'a ring of waits: lanes alpha, beta wait on each other: hand-written after: conditions only, Norn breaks none - change one');
});

test('warn: a Scope that covers another lane\'s changed files starts with the collide: line, the hits on its record and the worker\'s prompt line', async () => {
  const f = fixture();
  const ux = f.lane('web-ux', { 'web/app.mjs': 'ux\n' });
  f.unlanded('web-ux', ux, f.brief('ux', '# web-ux S1\nScope: web/app.mjs\nTests: t\nDone: d\n'));
  const r = startRun(f.opts({ lane: 'web-all', stage: 'S1', worktree: f.lane('web-all'), brief: f.brief('all', '# web-all S1\nScope: web/**\nTests: t\nDone: d\nmode: done\n') }));
  assert.ok(r.run && !r.queued, 'started');
  assert.match(r.collide[0], /^collide: territory \(covers\), warn \(COL-1\) - lane web-ux\. Scope web\/\*\* covers 1 file lane web-ux changes/);
  assert.deepEqual(f.item(r.run).data.collide, [{ kind: 'territory', grade: 'covers', other: 'web-ux', verdict: 'warn', col: 'COL-1' }]);
  const spec = JSON.parse(fs.readFileSync(path.join(f.state, 'runs', `${r.run}.spec.json`), 'utf8'));
  assert.match(spec.promptText, /\n\nOther open work in your Scope: lane web-ux changes web\/app\.mjs \(not merged\)\. Do not move or rewrite those files wholesale\./);
  assert.deepEqual(actionsOf(casesOf(f.state)['COL-1']).map(a => a.action), ['told']);
  await f.ended(r.run);
});

test('exempt: no project file, a helper or a check-in never meets the door', async () => {
  const f = fixture();
  const nav = f.lane('web-nav', { 'web/nav.mjs': 'moved\n' });
  f.unlanded('web-nav', nav, f.brief('nav', '# web-nav NAV\nScope: web/**\nExclusive: web/**\nTests: t\nDone: d\n'));
  const r = startRun(f.opts({ lane: 'web-runs', stage: 'RUNS', ctx_from: undefined, worktree: f.lane('web-runs'), brief: f.brief('runs', '# web-runs RUNS\nScope: web/pages/**\nmode: done\n') }));
  assert.ok(r.run && !r.queued);
  assert.deepEqual(casesOf(f.state), {});
  await f.ended(r.run);
});

test('the tick queues the MERGE stage of a lane that held runs wait for at P0, every other lane at P1', async () => {
  const { waitedMergeCli } = await import('../engine/lib/tick.mjs');
  const f = fixture();
  const q = record(f.state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'web-runs', worktree: '/w' } }).id;
  fs.writeFileSync(path.join(f.state, 'collide-holds.json'), JSON.stringify({ [q]: { cols: ['COL-1'], holders: ['web-nav'], since: new Date().toISOString(), why: 'x' } }));
  const cli = waitedMergeCli(f.state, args => args);
  const run = lane => ['run', '--queue', '--lane', lane, '--stage', 'MERGE', '--priority', 'P1'];
  assert.deepEqual(cli(run('web-nav')), ['run', '--queue', '--lane', 'web-nav', '--stage', 'MERGE', '--priority', 'P0']);
  assert.deepEqual(cli(run('lib-core')), run('lib-core'));
  assert.deepEqual(cli(['merge-brief', '--lane', 'web-nav']), ['merge-brief', '--lane', 'web-nav'], 'only the queued stage');
  record(f.state, { kind: 'run', ev: 'withdraw', id: q, by: 'controller', data: { why: 'not needed' } });
  assert.deepEqual(cli(run('web-nav')), run('web-nav'), 'the wait is over: P1 again');
});
