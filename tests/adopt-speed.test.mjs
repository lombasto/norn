// adopt-speed S1 (RM-b-82): GET /api/adopt's first call after a start. With no proposal the route ran `norn adopt scan` (a CLI child:
// git over the whole repo) inside the request: 6.9-10.6 s on the live machine (state/norn/notes/adopt-speed/NOTES.md). The refresher now
// scans each project's repo at boot; a GET answers the kept facts. On a repo of a real project's shape: the first GET after a restart,
// once the boot scan landed, answers the facts it kept with no scan awaited, no process start and no sync fs call in its request, within
// its budgets.json row (CI-49938952190: no wall-clock bound - the request's snapshot prime reads the disk a cold runner makes slow); and
// an adopt write (a proposal drafted outside the dashboard, a close through it) is in the next answer.
// reads: engine/dash/routes/adopt.mjs, engine/lib/adopt.mjs, engine/dash/budgets.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fixture } from './helpers/dash-fixture.mjs';
import { snap } from '../engine/lib/fsnap.mjs';
import { adoptStart } from '../engine/lib/adopt.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';

// the non-git answer: one async stat and no child; 1 s is 30x that for a hosted Windows runner, and the brief's target for the live machine (6.9 s before)
const FIRST_MS = 1000;
// a repo of a real project's shape: the live norn repo has ~1,500 tracked files, ~40 branches and a CI file; 400 files over 60 commits and
// 12 branches keep the build under 2 s (one git fast-import) and the scan itself 1-2 s here (git ls-tree, log, for-each-ref, grep, show)
const FILES = 400, COMMITS = 60, BRANCHES = 12;
const CI = 'name: ci\non: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n      - run: npm test\n';
const ROADMAP = '# Roadmap\n\n## Now\n' + Array.from({ length: 20 }, (_, i) => `- [ ] Item ${i}${i < BRANCHES ? ` (branch feat/b${i})` : ''}`).join('\n') + '\n\n## Later\n- [ ] Someday\n';
/** the repo, written by ONE git fast-import: COMMITS commits on main over FILES files, BRANCHES branches off it */
function realRepo(dir) {
  const git = (...a) => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...a], { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  git('init', '-q', '-b', 'main');
  const blob = t => `data ${Buffer.byteLength(t)}\n${t}\n`, out = [], t0 = Math.floor(Date.now() / 1000) - COMMITS * 3600;
  const base = { 'package.json': JSON.stringify({ name: 'kestrel', scripts: { test: 'node --test', lint: 'eslint .' } }, null, 1), '.github/workflows/ci.yml': CI,
    'README.md': '# kestrel\n', 'AGENTS.md': '# agents\nkeep it small\n', 'ROADMAP.md': ROADMAP };
  for (let c = 1; c <= COMMITS; c++) {
    const files = c === 1 ? base : {};
    for (let i = (c - 1) * Math.ceil(FILES / COMMITS); i < Math.min(FILES, c * Math.ceil(FILES / COMMITS)); i++)
      files[i % 5 ? `src/m${i % 17}/f${i}.js` : `tests/f${i}.test.js`] = `// TODO: f${i}\nexport const f${i} = ${i};\n`;
    out.push(`commit refs/heads/main\nmark :${c}\ncommitter t <t@t.test> ${t0 + c * 3600} +0000\n${blob(`c${c}`)}${c > 1 ? `from :${c - 1}\n` : ''}`
      + Object.entries(files).map(([f, t]) => `M 100644 inline ${f}\n${blob(t)}`).join(''));
  }
  for (let b = 0; b < BRANCHES; b++) out.push(`commit refs/heads/feat/b${b}\nmark :${COMMITS + b + 1}\ncommitter t <t@t.test> ${t0 + (COMMITS + b) * 3600} +0000\n${blob(`b${b}`)}from :${COMMITS - b}\nM 100644 inline feat-${b}.js\n${blob(`x${b}\n`)}`);
  cp.execFileSync('git', ['fast-import', '--quiet'], { cwd: dir, input: out.join('\n') + '\n', windowsHide: true });
  git('reset', '-q', '--hard', 'main');   // untracked files (the fixture's progress.md, PLAN.md) stay
}
// the census of tests/usage-speed.test.mjs: every sync fs call and every process start (sync or not) made inside a request's snapshot -
// the refresher's own snapshot (its boot scan) is not the request
const SYNC = ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'readdirSync', 'openSync', 'readSync', 'fstatSync', 'writeFileSync', 'appendFileSync', 'mkdirSync', 'renameSync', 'realpathSync'];
const STARTS = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
function census() {
  const seen = [], orig = new Map(), inReq = () => { const s = snap.getStore(); return !!s && !s.refresher; };
  const spy = (mod, k) => { const fn = mod[k]; orig.set([mod, k], fn); mod[k] = function (...a) { if (inReq()) seen.push(`${k} ${String(a[0]).slice(-80)}`); return fn.apply(this, a); }; };
  for (const k of SYNC) spy(fs, k); for (const k of STARTS) spy(cp, k);
  syncBuiltinESMExports();   // the engine's named imports see the patched forms
  return { seen, undo: () => { for (const [[mod, k], fn] of orig) mod[k] = fn; syncBuiltinESMExports(); } };
}
/** the scan children (`norn adopt scan`) the dashboard starts from now: their count, how many landed and the facts the last one printed */
// CI-49808808130: landed = the child's callback chain settled (metaCli polls every store after the exit, then resolves, and the route
// keeps the facts), counted a macrotask later - a wait on the child's end plus 300 ms let a slow poll put the scan's tail in the timed GET
function scanChildren() {
  const fn = cp.execFile, n = { started: 0, landed: 0, facts: null };
  cp.execFile = function (exe, args, opt, cb) { if (Array.isArray(args) && args.includes('adopt') && args.includes('scan')) { n.started++; const done = cb; cb = (...a) => { try { n.facts = JSON.parse(a[1]); } catch { /* a failed scan: the row's asserts name it */ } const p = done(...a); Promise.resolve(p).finally(() => setImmediate(() => { n.landed++; })); return p; }; } return fn.call(this, exe, args, opt, cb); };
  syncBuiltinESMExports();
  return { n, undo: () => { cp.execFile = fn; syncBuiltinESMExports(); } };
}
async function timedGet(f, r) { const t = performance.now(), x = await f.get(r); return { ...x, ms: performance.now() - t }; }
const msOf = (a, k) => Number(String(a.headers['server-timing'] ?? '').match(new RegExp(`${k};dur=([\\d.]+)`))?.[1] ?? NaN);
const until = async (ok, ms) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await new Promise(r => setTimeout(r, 50)); } return true; };

test('the first /api/adopt after a restart answers the boot scan: its kept facts, no scan awaited, no start and no sync fs call in its request; an adopt write is never answered stale', async t => {
  const f = await fixture();
  let kids = null;
  try {
    realRepo(f.pa.root);
    kids = scanChildren();
    await f.restart();   // a new dashboard: no scan kept
    // the boot scan is the refresher's child; its answer lands after the child ends (the stores' poll, then the cache): wait for that
    const landed = await until(() => kids.n.landed > 0, 60000);   // CI-49808808130: on the landed answer, not the end + 300 ms
    const inFlight = kids.n.started - kids.n.landed, c = census(); let a;
    try { a = await timedGet(f, '/api/adopt?project=kestrel'); } finally { c.undo(); }
    assert.equal(a.status, 200, JSON.stringify(a.data).slice(0, 300));
    const bytes = Buffer.byteLength(JSON.stringify(a.data)), starts = c.seen.filter(s => STARTS.includes(s.split(' ')[0])), logs = c.seen.filter(s => /\.jsonl$/.test(s));
    t.diagnostic(`first GET after the restart: ${Math.round(a.ms)} ms, ${Math.round(bytes / 1024)} KB, ${kids.n.started} scan child(ren), ${starts.length} start(s) and ${c.seen.length} sync fs call(s) in the request; server ${Math.round(msOf(a, 'app'))} ms, of it the snapshot prime ${Math.round(msOf(a, 'prime'))} ms`);   // CI-49938952190: where a slow GET's time went
    assert.ok(landed, 'the refresher scanned the repo at boot');
    assert.equal(a.data.scan_error, null); assert.equal(a.data.facts.name, 'repo-kestrel'); assert.equal(a.data.facts.size.files, FILES + 5);
    assert.equal(a.data.facts.branches.length, BRANCHES); assert.ok(a.data.interview.length > 0);
    // CI-49938952190: the state the speed rests on, not a wall-clock bound (1798 ms on CI with no scan, start or sync call: the snapshot prime and the loop it shares):
    // no scan was in flight, the answer is the facts the boot scan printed, and no GET started one (below)
    assert.equal(inFlight, 0, 'no scan in flight when the GET came: the answer cannot await one'); assert.deepEqual(a.data.facts, kids.n.facts, 'the answer is the boot scan\'s kept facts');
    assert.deepEqual(starts, [], 'no process start in the request');
    assert.deepEqual(logs, [], 'no sync event-log read in the request');
    assert.equal(kids.n.started, 1, 'one scan: the boot one');
    assert.ok(bytes < BUDGETS.routes['/api/adopt'].kb * 1024, `within its budgets.json row: ${Math.round(bytes / 1024)} KB`);
    // a proposal drafted outside the dashboard (the CLI's adopt draft, in-process here): the next answer has it and the facts it saw
    const st = adoptStart(f.pa.state, { project: f.pa, by: 'owner' });
    let b = await f.get('/api/adopt?project=kestrel');
    assert.equal(b.data.proposal?.id, st.id); assert.equal(b.data.proposal.state, 'open'); assert.equal(b.data.facts.name, 'repo-kestrel');
    // a close through the dashboard: the next answer is closed
    assert.equal((await f.post('/api/adopt/close', { project: 'kestrel', why: 'not now' })).status, 200);
    b = await f.get('/api/adopt?project=kestrel');
    assert.equal(b.data.proposal.state, 'closed');
    assert.equal(kids.n.started, 1, 'no GET started a scan');
  } finally { kids?.undo(); await f.done(); }
});

test('a project whose root is no git repo: GET /api/adopt says so with no scan child, at once', async () => {
  const f = await fixture();
  const kids = scanChildren();
  try {
    const a = await timedGet(f, '/api/adopt?project=kestrel');
    assert.equal(a.status, 200); assert.equal(a.data.facts, null); assert.match(a.data.scan_error, /is not a git repo/);
    assert.ok(a.ms < FIRST_MS, `${Math.round(a.ms)} ms`);
    assert.equal(kids.n.started, 0, 'no scan child for a folder with no .git');
  } finally { kids.undo(); await f.done(); }
});
