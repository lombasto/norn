// source-speed S1 (RM-b-82): the code viewer's first History and Blame after a dashboard start. On the live norn repo (4,200 commits,
// PR merges) the first GET /api/source/history took 4.3 s and /api/source/blame 1.3 s (speed-closeout REVIEW.md); the cost was
// `git log --follow`, which walks the whole history with no merge pruning (state/norn/notes/source-speed/NOTES.md). gitfile.mjs now walks
// the path as `git log -- file` does and looks a rename up only where the path was added. On a repo of norn's shape (PR branches merged
// --no-ff, the file renamed once): the first History and Blame GET after a start count their work (only git starts, none with --follow,
// within their budgets.json rows; no sync start or sync read of the repo), follow the rename, and a new commit is in the next answer.
// Their time is the speed watch's max_ms (budgets.json, judged live), not this row's: TESTING T3.
// reads: engine/dash/routes/code.mjs, engine/lib/gitfile.mjs, engine/dash/budgets.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import dc from 'node:diagnostics_channel';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers/dash-fixture.mjs';
import { snap } from '../engine/lib/fsnap.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { prRepo } from '../engine/lib/dashbench.mjs';

// the census way (tests/usage-speed.test.mjs): every sync fs call and every SYNC process start made inside a request's snapshot. git
// itself is async here (execFile: the loop answers other requests meanwhile); a sync start or a sync read of the repo would hold the loop
const SYNC = ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'readdirSync', 'openSync', 'readSync', 'fstatSync', 'realpathSync'];
const SYNC_STARTS = ['spawnSync', 'execFileSync', 'execSync'];
// every process start of any kind (the child_process channel, as speedwatch.mjs counts a request's starts) with its whole argument list:
// the speed watch's cmds keep only a name, and --follow is an argument. The arguments are set after the message: read when the census ends
function census() {
  const seen = [], kids = [], orig = new Map(), inReq = () => { const s = snap.getStore(); return !!s && !s.refresher; };
  const spy = (mod, k) => { const fn = mod[k]; orig.set([mod, k], fn); mod[k] = function (...a) { if (inReq()) seen.push(`${k} ${String(a[0])}`); return fn.apply(this, a); }; };
  for (const k of SYNC) spy(fs, k); for (const k of SYNC_STARTS) spy(cp, k);
  syncBuiltinESMExports();   // the engine's named imports see the patched forms
  const onSpawn = m => { if (inReq()) kids.push(m.process); };
  dc.subscribe('child_process', onSpawn);
  // the requests run one after the other: a slice of kids is one request's starts
  const starts = (from, to) => kids.slice(from, to).map(p => ({ exe: path.basename(String(p.spawnfile)).replace(/\.exe$/i, ''), args: p.spawnargs.slice(1) }));
  return { seen, kids, starts, undo: () => { dc.unsubscribe('child_process', onSpawn); for (const [[mod, k], fn] of orig) mod[k] = fn; syncBuiltinESMExports(); } };
}
async function timedGet(f, r) { const t = performance.now(), x = await f.get(r); return { ...x, ms: performance.now() - t }; }

test('the first History and Blame GET after a start: their git starts within budget and no --follow on a PR-shaped repo, no sync start or repo read in the request, the rename followed; a new commit is in the next answer', async t => {
  const f = await fixture();
  try {   // prRepo (dashbench.mjs, the bench's repo too): 60 PR branches of 4 commits merged --no-ff, 301 commits; the file renamed once
    const repo = f.pa.root, { commits, touched, file: FILE } = prRepo(repo);
    await f.restart();   // a new dashboard: nothing kept but what gitfile.mjs keeps per HEAD (a new repo: a new key)
    const q = `project=kestrel&file=${FILE}`, c = census(); let h, b;
    try { h = await timedGet(f, `/api/source/history?${q}`); h.n = c.kids.length; b = await timedGet(f, `/api/source/blame?${q}`); } finally { c.undo(); }
    assert.equal(h.status, 200, JSON.stringify(h.data).slice(0, 300)); assert.equal(b.status, 200, JSON.stringify(b.data).slice(0, 300));
    const kb = x => Buffer.byteLength(JSON.stringify(x.data)) / 1024, inRepo = c.seen.filter(s => path.resolve(s.split(' ').slice(1).join(' ')).startsWith(path.resolve(repo)));
    h.starts = c.starts(0, h.n); b.starts = c.starts(h.n);
    t.diagnostic(`${commits} commits, ${touched} on the file: first History ${Math.round(h.ms)} ms (${Math.round(kb(h))} KB, ${h.starts.length} starts), first Blame ${Math.round(b.ms)} ms (${Math.round(kb(b))} KB, ${b.starts.length} starts); ${c.seen.length} sync call(s) in the requests`);
    assert.equal(h.data.commits.length, touched, 'every commit that changed the file, across the rename');
    assert.deepEqual([...new Set(h.data.commits.map(x => x.path))], [FILE, 'lib/core.js'], 'the rename followed: the old name before it');
    assert.equal(h.data.truncated, false); assert.ok(h.data.commits.every(x => Number.isInteger(x.added)), 'no merge (no diff of its own) listed');
    assert.equal(b.data.lines, 200); assert.ok(b.data.groups.length > 10);
    // History: the walk, the rename look-up, the walk under the old name; Blame: one blame. No --follow (the walk S1 removed: gitfile.mjs)
    for (const [r, x, n] of [['/api/source/history', h, 3], ['/api/source/blame', b, 1]]) {
      // each start as exe and arguments, its -C <repo> left out (a temp path, the same for all)
      const max = BUDGETS.routes[r].starts, said = `${r}: ${x.starts.length} starts (${n} on this repo, budgets.json row ${max}): ${JSON.stringify(x.starts.map(s => [s.exe, ...s.args.filter((a, i, all) => a !== '-C' && all[i - 1] !== '-C')].join(' ').slice(0, 120)))}`;
      assert.ok(x.starts.length <= max, said); assert.equal(x.starts.length, n, said);
      assert.deepEqual(x.starts.filter(s => s.exe !== 'git'), [], `${r}: a start that is not git: ${said}`);
      assert.deepEqual(x.starts.filter(s => s.args.includes('--follow')), [], `${r}: git log --follow: ${said}`);
    }
    assert.deepEqual(c.seen.filter(s => SYNC_STARTS.includes(s.split(' ')[0])), [], 'no sync process start in the requests');
    assert.deepEqual(inRepo, [], 'no sync read of the repo in the requests');
    for (const [r, x] of [['/api/source/history', h], ['/api/source/blame', b]]) assert.ok(kb(x) < BUDGETS.routes[r].kb, `${r} within its budgets.json row: ${Math.round(kb(x))} KB`);
    // a commit made outside the dashboard: HEAD moved, so the next answers are the new ones
    fs.appendFileSync(path.join(repo, FILE), 'a new last line\n');
    const git = (...a) => cp.execFileSync('git', ['-c', 'user.name=Bo', '-c', 'user.email=b@b.test', ...a], { cwd: repo, encoding: 'utf8', windowsHide: true }).trim();
    git('commit', '-q', '-am', 'a new commit'); const head = git('rev-parse', 'HEAD');
    h = await f.get(`/api/source/history?${q}`); b = await f.get(`/api/source/blame?${q}`);
    assert.equal(h.data.head, head); assert.equal(h.data.commits[0].hash, head); assert.equal(h.data.commits[0].subject, 'a new commit'); assert.equal(h.data.commits.length, touched + 1);
    assert.deepEqual(b.data.groups.at(-1), { ...b.data.groups.at(-1), from: 201, to: 201, hash: head, author: 'Bo' });
  } finally { await f.done(); }
});
