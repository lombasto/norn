// ledger-speed S1 (RM-b-82): GET /api/ledger inside its budget (engine/dash/budgets.json: no start, no log read, its KB). Live on 6 Dec:
// 119 KB, 1.48 s first and 1.49 s warm - each answer started 3 git children on the ledger repo (the Homes and Claims blocks: 450-500 ms a
// start on Windows). The git part is now kept in memory per ledger repo and rebuilt by the refresher when the repo's ref files move.
// The fixture is the live shape, SYNTHETIC: a synced project (home a) with an 851-line ledger whose lines run as long as the live
// one's (median 1.2 KB, max 2.1 KB), a ledger repo with two other homes' fetched heads, 9 work claims over two projects and a leader.
// reads: engine/dash/routes/ledger.mjs, engine/dash/pages/ledger.mjs, engine/dash/budgets.json
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import dc from 'node:diagnostics_channel';
import { fixture } from './helpers/dash-fixture.mjs';
import { BUDGETS } from '../engine/dash/speedwatch.mjs';
import { renderTab } from '../engine/dash/ui.mjs';

const U = '/api/ledger?project=kestrel', B = BUDGETS.routes['/api/ledger'], NOW = Date.now(), iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, args, input) => execFileSync('git', args, { env: { ...GENV, GIT_DIR: dir }, input, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const tree = (L, files) => git(L, ['mktree'], Object.entries(files).map(([n, v]) => typeof v === 'string' ? `040000 tree ${v}\t${n}` : `100644 blob ${git(L, ['hash-object', '-w', '--stdin'], JSON.stringify(v))}\t${n}`).join('\n') + '\n');
const work = (project, home, lane, n) => ({ v: 1, kind: 'work', project, home, lane, branch: `norn/${home}/${lane}`, items: [`RM-${home}-${n}`], scope: [`engine/${lane}/**`], touched: [], run: `RUN-${home}-${100 + n}`,
  nonce: `n-${lane}`, n, claimed_at: iso(NOW - 3600e3), renewed_at: iso(NOW - 60e3), lease_s: 3600 });
/** refs/sync/claims: `lanes` = [project, home, lane] work claims + kestrel's merge leader on a; a commit per call (a renew moves the ref) */
function claimsAt(L, lanes, msg) {
  const by = {};
  lanes.forEach(([p, h, l], i) => { ((by[p] ??= {})[h] ??= {})[`${l}.json`] = work(p, h, l, i + 1); });
  const w = Object.fromEntries(Object.entries(by).map(([p, hs]) => [p, tree(L, Object.fromEntries(Object.entries(hs).map(([h, fs]) => [h, tree(L, fs)])))]));
  const leader = { v: 1, kind: 'leader', role: 'merge', project: 'kestrel', home: 'a', nonce: 'n-l', n: 9, claimed_at: iso(NOW - 600e3), renewed_at: iso(NOW - 60e3), lease_s: 3600 };
  git(L, ['update-ref', 'refs/sync/claims', git(L, ['commit-tree', tree(L, { work: tree(L, w), leader: tree(L, { kestrel: tree(L, { 'merge.json': leader }) }) }), '-m', msg])]);
}
const LANES = [['kestrel', 'a', 'gen'], ['kestrel', 'b', 'slop'], ['kestrel', 'b', 'docs'], ['kestrel', 'c', 'ui'], ['kestrel', 'c', 'mail'], ['kestrel', 'a', 'render'], ['other', 'b', 'x'], ['other', 'c', 'y'], ['other', 'a', 'z']];
const homeAt = (L, h, msg) => git(L, ['update-ref', `refs/sync/home/${h}`, git(L, ['commit-tree', tree(L, { 'x.json': { msg } }), '-m', msg])]);
// the live ledger's shape: 851 lines, check-in / minor / auto / meta, a line's length drawn around the live median (1.2 KB, max 2.1 KB)
const KINDS = ['- check-in', '- minor', '- auto', '- meta'];
const ledgerLine = i => { const len = 120 + ((i * 7919) % 100 < 50 ? 1000 + (i * 31) % 300 : (i * 131) % 2000), head = `${KINDS[i % 4]} ${iso(NOW - (900 - i) * 600e3).slice(0, 16)}Z: RUN-b-${2000 + i} lane l${i % 40} `;
  return head + Array.from({ length: Math.ceil(len / 8) }, (_, k) => `w${(i + k) % 997}`).join(' ').slice(0, Math.max(0, len - head.length)); };
async function fx() {
  const f = await fixture({ synced: true, dash: { speedEvalMs: 0 } }), L = f.ledgerDir;
  fs.writeFileSync(path.join(f.pa.root, 'progress.md'), Array.from({ length: 851 }, (_, i) => ledgerLine(i)).join('\n') + '\n');
  execFileSync('git', ['init', '-q', '--bare', L], { env: GENV, windowsHide: true });
  claimsAt(L, LANES, 'claims'); homeAt(L, 'b', 'b1'); homeAt(L, 'c', 'c1'); homeAt(L, 'a', 'a1');
  fs.writeFileSync(path.join(L, 'sync-fetch.json'), JSON.stringify({ fetched_at: iso(NOW - 30e3), fetch_error: null, failed_at: null, gone: [] }));
  return f;
}
const kb = s => Buffer.byteLength(s) / 1024;

test('GET /api/ledger on the live shape: the 100 lines and both blocks, inside its KB, no process start, no sync log read, warm well inside its time', { timeout: 300000 }, async () => {
  assert.ok(B, 'budgets.json has a /api/ledger row');
  const f = await fx();
  try {
    const first = await fetch(f.url + U), text = await first.text();
    assert.equal(first.status, 200, text.slice(0, 300));
    const d = JSON.parse(text), ms = [];
    assert.deepEqual([d.ledger.length, d.total, d.more], [100, 851, true], 'the page shows 100 lines, "Show older" for the rest');
    assert.deepEqual(d.homes.rows.map(r => r.home).sort(), ['b', 'c'], 'the other homes\' heads');
    assert.deepEqual(d.claims.work.map(w => w.lane).sort(), ['docs', 'gen', 'mail', 'render', 'slop', 'ui'], 'kestrel\'s claims only');
    assert.equal(d.claims.leader?.home, 'a');
    for (let i = 0; i < 7; i++) { const t = performance.now(); await (await fetch(f.url + U)).arrayBuffer(); ms.push(performance.now() - t); }
    // the KB limit: what the page draws (100 lines in full + the two blocks); 100 live-length lines are ~120 KB
    const k = kb(text), h = renderTab('ledger', d, { now: NOW, project: 'kestrel' });
    assert.ok(k <= B.kb, `${k.toFixed(0)} KB > the budget's ${B.kb} KB`);
    assert.ok(/id="ledger-homes"/.test(h) && /id="ledger-claims"/.test(h) && (h.match(/<tr id="led-/g) ?? []).length === 100, 'the page draws all of it');
    const sp = (await f.get('/api/speed')).data, c = sp.census?.['/api/ledger'] ?? {};   // a route with nothing to name has no census row
    assert.ok(sp.census, 'the speed watch counts the answers');
    assert.deepEqual(c.starts ?? [], [], 'no process start in the request');
    assert.deepEqual((c.log_reads ?? []).filter(x => /^sync /.test(x.path ?? x)), [], 'no sync log read in the request');
    assert.deepEqual(c.sync_reads ?? [], [], 'no sync file read in the request');
    ms.sort((a, b) => a - b);
    // the budget's p95 is 150 ms; warm 18 ms median on the owner's live state (NOTES): 2x the p95 holds on a slower CI runner
    assert.ok(ms[3] <= B.p95_ms * 2, `warm median ${ms[3].toFixed(0)} ms (all: ${ms.map(Math.round).join(' ')})`);
  } finally { await f.done(); }
});

test('no answer goes stale after a write: a claim renewed, a claim gone, a home\'s new head, a ledger line appended - the next GET shows each', { timeout: 300000 }, async () => {
  const f = await fx(), L = f.ledgerDir;
  try {
    const d0 = (await f.get(U)).data, b0 = d0.homes.rows.find(r => r.home === 'b').head;
    assert.ok(d0.claims.work.some(w => w.lane === 'slop'));
    claimsAt(L, LANES.filter(([, , l]) => l !== 'slop').concat([['kestrel', 'b', 'fresh']]), 'renew');
    const d1 = (await f.get(U)).data, lanes = d1.claims.work.map(w => w.lane);
    assert.ok(lanes.includes('fresh') && !lanes.includes('slop'), `the claims at the new tip: ${lanes.join(' ')}`);
    homeAt(L, 'b', 'b2');
    const d2 = (await f.get(U)).data, b2 = d2.homes.rows.find(r => r.home === 'b').head;
    assert.notEqual(b2, b0, 'b\'s new head'); assert.equal(b2, git(L, ['rev-parse', `refs/sync/home/${'b'}`]));
    git(L, ['pack-refs', '--all']);   // a pack moves every loose ref into packed-refs: the same answer
    assert.deepEqual((await f.get(U)).data.claims, d2.claims);
    homeAt(L, 'c', 'c2');   // a loose ref over a packed one
    assert.equal((await f.get(U)).data.homes.rows.find(r => r.home === 'c').head, git(L, ['rev-parse', `refs/sync/home/${'c'}`]));
    fs.appendFileSync(path.join(f.pa.root, 'progress.md'), '- minor 2026-12-06T23:00Z: the line just written\n');
    const d3 = (await f.get(U)).data;
    assert.deepEqual([d3.total, d3.ledger.at(-1)], [852, '- minor 2026-12-06T23:00Z: the line just written']);
    // the refresher's own turn picks a move up without a GET; the GET after it starts nothing and waits for nothing
    claimsAt(L, LANES, 'renew 2');
    await new Promise(r => setTimeout(r, 2500));
    const t = performance.now(), d4 = (await f.get(U)).data;
    assert.ok(d4.claims.work.some(w => w.lane === 'slop'), 'the refresher\'s rebuild');
    assert.ok(performance.now() - t < 1000, 'served from memory');
  } finally { await f.done(); }
});

// ledger-speed S2: the first GET after a start awaited the cold build in the request: 909 ms (S1's NOTES), 1,521 ms (speed-closeout's
// REVIEW). The refresher's boot turn now builds a synced project's git part, so the first GET finds it kept. The builds are counted on the
// child_process channel by their arguments (this process is the dashboard's): homes = the for-each-ref of the home refs, claims = the ls-tree.
test('the first GET after a start answers from the boot build: under 500 ms, one build per part, a GET during the build waits for it, never stale', { timeout: 300000 }, async () => {
  const f = await fx(), L = f.ledgerDir, built = { homes: [], claims: [], bodies: [] };
  const kind = a => a.includes(`refs/sync/${'home'}/`) ? 'homes' : a.includes('refs/sync/claims^{commit}') ? 'claims' : a.includes('--batch') && a.includes('cat-file') ? 'bodies' : null;
  const onSpawn = m => queueMicrotask(() => { const c = m?.process, k = kind(c?.spawnargs ?? []); if (!k) return; const e = { closed: false }; built[k].push(e); c.once('close', () => { e.closed = true; }); });
  const until = async (ok, what) => { const t0 = Date.now(); while (!ok()) { assert.ok(Date.now() - t0 < 20000, `waited 20 s for ${what}`); await new Promise(r => setTimeout(r, 20)); } };
  const reset = () => { for (const k in built) built[k].length = 0; };
  const fresh = d => [d.claims.work.map(w => w.lane).sort(), d.homes.rows.map(r => [r.home, r.head]).sort()];
  dc.subscribe('child_process', onSpawn);
  try {
    const want = fresh((await f.get(U)).data);
    // 1. a GET once the boot build landed: from memory, no build of its own
    reset(); await f.restart();
    await until(() => built.homes[0]?.closed && built.bodies[0]?.closed, 'the boot build');
    await new Promise(r => setTimeout(r, 50));   // its result is kept a few microtasks after the children close
    const t = performance.now(), d1 = (await f.get(U)).data, ms = performance.now() - t;
    assert.deepEqual(fresh(d1), want);
    // the bound: a memory answer is 10-15 ms here (warm 18 ms live); 500 ms (the brief's target) is 30x for a hosted Windows runner
    assert.ok(ms < 500, `first GET after the boot build: ${ms.toFixed(0)} ms`);
    assert.deepEqual([built.homes.length, built.claims.length], [1, 1], 'the boot build only');
    // 2. a GET while the boot build runs waits for it: the same answer, never a second build
    reset(); await f.restart();
    await until(() => built.homes.length || built.claims.length, 'the boot build to start');
    assert.deepEqual(fresh((await f.get(U)).data), want);
    assert.deepEqual([built.homes.length, built.claims.length], [1, 1], 'one build per part');
    // 3. the refs move under a running boot build: the GET reads the new refs, so it waits for their build - never the boot's stale one
    reset(); await f.restart();
    await until(() => built.claims.length, 'the boot claims build to start');
    claimsAt(L, LANES.filter(([, , l]) => l !== 'slop').concat([['kestrel', 'b', 'fresh']]), 'renew under the build'); homeAt(L, 'b', 'b3');
    const d3 = (await f.get(U)).data, lanes = d3.claims.work.map(w => w.lane);
    assert.ok(lanes.includes('fresh') && !lanes.includes('slop'), `the claims at the new tip: ${lanes.join(' ')}`);
    assert.equal(d3.homes.rows.find(r => r.home === 'b').head, git(L, ['rev-parse', `refs/sync/${'home'}/b`]));
  } finally { dc.unsubscribe('child_process', onSpawn); await f.done(); }
});
