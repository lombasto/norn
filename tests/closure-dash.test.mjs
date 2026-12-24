// run-closure S4: the closure on the dashboard - /api/agents carries the closed row's part of it (runs-size S2b; GET /api/run the whole), the Runs row's ahead / behind and work columns
// (look C, Q-a-117), its closure line, "need a look" past the window, the Lanes row's state, line and work facts (lanestate.mjs) and Archive first on a finished lane, the four
// marks by shape. The dash fixture (temp dirs) and a synthetic branches.json; no browser, no git.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record } from '../engine/lib/records.mjs';
import { branchesFile } from '../engine/lib/branches.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { runsViewOf, runStateOf } from '../engine/dash/pages/runs.mjs';
import { LANE_SHOW } from '../engine/dash/pages/lanes.mjs';
import { closureCell, progDetail } from '../engine/dash/cells.mjs';
import { MARKS } from '../engine/lib/closure.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const B = 'a'.repeat(40), H = 'b'.repeat(40);
const ref = (name, o = {}) => ({ name, local: { sha: H, last: Date.now() - 3600e3 }, remote: null, ahead: 0, behind: 2, merged: true, how: 'merged', ...o });
// the scene, on the fixture's kestrel (RUN-1 seabed ended unreviewed, RUN-2 render running):
// RUN-3 gen S1 stopped + reviewed, no commit; RUN-4 gen S1 running (its follower); RUN-5 old S2 2 commits off main, ended 3 days ago;
// RUN-6 seabed reviewed, its worktree 0 ahead with 6 uncommitted files; RUN-7 lane ready ended DONE, no commit, clean, merged, no roadmap item;
// RUN-8 and RUN-9 runs of another program (kind cli): old S1 crashed with no commit, reviewed; old S3 2 commits off main, ended 3 days ago; RUN-10 an audit, ended DONE
function scene(f) {
  const S = f.pa.state, wt = n => path.join(f.root, 'wt', n).split(path.sep).join('/');
  const run = (lane, stage, by = { kind: 'worker', executor: 'claude' }) => record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { ...by, lane, stage, base: B, worktree: wt(lane) } }).id, cli = { kind: 'cli', executor: 'grok-astra' };
  const end = (id, data) => record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, ...data } });
  record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'ready' } });
  const r3 = run('gen', 'S1'); end(r3, { outcome: 'stopped', why: 'duplicate of RUN-1', head: B, branch: 'norn/gen' });
  record(S, { kind: 'run', ev: 'review', id: r3, by: 'checkin', data: { refs: ['DEC-1'], why: 'a duplicate' } });
  const r4 = run('gen', 'S1');
  const r5 = run('old', 'S2'); end(r5, { outcome: 'stopped', why: 'new load reds', head: H, branch: 'norn/old' });
  const r6 = run('seabed', 'S2'); end(r6, { outcome: 'stopped', why: 'red test', head: B, branch: 'norn/seabed' });
  record(S, { kind: 'run', ev: 'review', id: r6, by: 'checkin', data: { refs: ['DEC-1'], why: 'ok' } });
  const r7 = run('ready', 'S1'); end(r7, { outcome: 'done', head: B, branch: 'norn/ready' });
  const r8 = run('old', 'S1', cli); end(r8, { outcome: 'crash', head: B, branch: 'norn/old' });
  record(S, { kind: 'run', ev: 'review', id: r8, by: 'checkin', data: { refs: ['DEC-1'], why: 'ok' } });
  const r9 = run('old', 'S3', cli); end(r9, { outcome: 'stopped', why: 'red test', head: H, branch: 'norn/old' });
  const r10 = run('fixall', 'fixer', { kind: 'audit', executor: 'claude' }); end(r10, { outcome: 'done', head: B, branch: 'main' });
  // RUN-5 and RUN-9 ended 3 days ago: their events moved back in the log
  const file = path.join(S, 'runs.jsonl'), old = new Date(Date.now() - 3 * 864e5).toISOString();
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').map(l => ([r5, r9].some(id => l.includes(`"id":"${id}"`)) ? l.replace(/"ts":"[^"]+"/, `"ts":"${old}"`) : l)).join('\n'));
  fs.writeFileSync(branchesFile(S), JSON.stringify({ at: new Date().toISOString(), main: 'main', refs: [ref('norn/gen'), ref('norn/seabed'), ref('norn/ready'), ref('norn/old', { ahead: 3, behind: 286, merged: false, how: null })],
    worktrees: [['gen', 'norn/gen', 0], ['seabed', 'norn/seabed', 6], ['ready', 'norn/ready', 0], ['old', 'norn/old', 0]].map(([l, b, dirty]) => ({ path: wt(l), branch: b, dirty, missing: false, primary: false, head: B })),
    prs: [], runs: { [r3]: { own: 0, on_main: 'none' }, [r5]: { own: 2, on_main: 'no', reachable: true }, [r6]: { own: 0, on_main: 'none' }, [r7]: { own: 0, on_main: 'none' }, [r8]: { own: 0, on_main: 'none' }, [r9]: { own: 2, on_main: 'no', reachable: true }, [r10]: { own: 0, on_main: 'none' } } }));
  return { r3, r4, r5, r6, r7, r8, r9, r10 };
}
const rowOf = (html, id) => html.match(new RegExp(`<tr class="rrow[^"]*" id="node-${id}"[^]*?<!--/row-->`))?.[0] ?? '';
const cell = (row, label) => row.match(new RegExp(`<td[^>]*data-label="${label}"[^]*?</td>`))?.[0] ?? '';
const laneRow = (html, name) => html.match(new RegExp(`<article class="lrow[^"]*" id="lane-${name}"[^]*?</article>`))?.[0] ?? '';

test('the payloads, the Runs row and the need-a-look rows past the window, the Lanes row and Archive first on a finished lane', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const { r3, r4, r5, r6, r7, r8, r9, r10 } = scene(f);
    const a = (await f.get('/api/agents?project=kestrel&window=2h')).data, node = id => a.tree.find(n => n.id === id);
    assert.equal(node(r3).closure.state, 'closed'); assert.equal(node(r4).closure, undefined, 'a running run has no closure');
    assert.equal(node(r6).closure.state, 'dirty');
    assert.ok(node(r5), 'the off-main run is in the payload although it ended 3 days ago (window 2 h)'); assert.equal(node(r5).closure.state, 'off-main');
    assert.ok(!a.tree.some(n => n.look_more), "fewer than 50 look rows: no n more");
    // a run of another program has its closure like a Claude run: RUN-b-3402 stopped, went on and landed, and its row said "failed" with an empty work cell
    assert.deepEqual([node(r8).closure?.state, runStateOf(node(r8))], ['closed', 'finished'], 'the crashed cli run'); assert.equal(node(r9)?.closure.state, 'off-main', 'the cli run off main, past the window');
    // an audit reads only, and the next one answers another question: 31 of the 34 of another project would read "followed by" it
    assert.equal(node(r10).state, 'exited'); assert.equal(node(r10).closure, undefined, 'an audit has no work to tell of');
    // runs-size S2b: an ended row's closure is what the closed row paints (its mark, words, review, follower, ahead / behind); its own
    // commits, worktree, check time and the branch's name are GET /api/run's, the drawer's load
    for (const id of [r3, r5, r6]) assert.deepEqual(Object.keys(node(id).closure).sort(), ['branch', 'followed', 'mark', 'reviewed', 'state', 'words'], `${id}: the closed row's closure`);
    assert.deepEqual(node(r6).closure.branch, { exists: true, ahead: 0, behind: 2 });
    const det = (await f.get(`/api/run?project=kestrel&run=${r6}`)).data.run.closure;
    assert.deepEqual([det.state, det.own?.n, det.worktree?.dirty, det.branch?.name, !!det.checked_at], ['dirty', 0, 6, 'norn/seabed', true], `${r6}: /api/run's closure whole`);
    const html = renderTab('runs', a, { now: Date.now(), projects: [], runsView: runsViewOf(new URLSearchParams()) });
    // a stopped, reviewed run with no commit: the check, "made no commit", the review ref and its follower (a button that opens it)
    const r = rowOf(html, r3), work = cell(r, 'work');
    assert.match(work, /data-shape="check-ring"/); assert.match(work, /made no commit/);
    assert.match(cell(r, 'pace'), /duplicate of <a class="rid r-run"[^>]*>RUN-1<\/a>[^]*reviewed by a check-in \(names <a class="rid r-dec"[^>]*>DEC-1<\/a>\)[^]*data-act="run-open" data-run="RUN-4"/);
    assert.match(cell(r, 'ahead \/ behind'), /\+0 \/ -2/);
    // off main, nothing after it: the triangle, counted under "need a look"
    assert.match(cell(rowOf(html, r5), 'work'), /data-shape="triangle"[^]*2 commits not on main/);
    assert.match(html, /data-show="look" aria-pressed="true">need a look <b>3<\/b>/, 'the two off-main runs and the dirty one');
    // 0 ahead with 6 uncommitted files: the square, never the check
    assert.match(cell(rowOf(html, r6), 'work'), /data-shape="square"[^]*6 uncommitted files/); assert.doesNotMatch(cell(rowOf(html, r6), 'work'), /check-ring/);
    assert.equal(rowOf(html, 'RUN-2').match(/data-label="work"[^>]*><\/td>/)?.length, 1, 'a running row shows nothing in work');
    // the lanes: one state per row, where its work is = its work facts (said; lane-state S2b: no closure beside the state); finished (the roadmap
    // read, nothing next, nothing off main) = the archive act, Archive first and primary; seabed (6 files) keeps its files in view and never offers Archive first; no "ready for archive"
    await f.get('/api/roadmap?project=kestrel');   // the roadmap tree read once (a cold Lanes ask never waits on its child)
    const l = (await f.get('/api/lanes?project=kestrel')).data, lane = n => l.lanes.find(x => x.name === n), tones = n => lane(n).said.filter(x => x.key === 'work').map(x => x.tone);
    for (const x of l.lanes.filter(x => x.project === 'kestrel')) assert.ok(x.st && x.line && Array.isArray(x.said) && !('closure' in x), `${x.name} carries its state, its line and its facts, no closure`);
    assert.deepEqual([tones('ready'), tones('seabed')], [['green'], ['green', 'amber']], 'ready: nothing lost; seabed: its 6 uncommitted files');
    assert.deepEqual([lane('ready').st.state, lane('ready').st.acts.includes('archive'), lane('seabed').st.acts.includes('archive')], ['finished', true, false]);
    assert.deepEqual([lane('gen').st.state, lane('gen').st.who], ['running', 'nobody']);
    assert.ok(lane('ready').line.startsWith(`${lane('ready').st.reason} - Norn archives it in `), `the server joins the line: the page imports no engine/lib module - ${lane('ready').line}`);
    // CI PR #407: lanes.mjs imported ../../lib/closure.mjs, a 404 to the browser - no page painted. Every import the served page makes is served
    const src = await (await fetch(`${f.url}/pages/lanes.mjs`)).text(), deps = [...src.matchAll(/^import [^;]*? from '([^']+)'/gm)].map(m => new URL(m[1], `${f.url}/pages/lanes.mjs`).pathname);
    for (const d of deps) assert.equal((await fetch(`${f.url}${d}`)).status, 200, `the page's import ${d} is served`);
    const lh = renderTab('lanes', l, { now: Date.now(), projects: [], laneShow: LANE_SHOW.map(([k]) => k) });
    const ready = laneRow(lh, 'ready'), sea = laneRow(lh, 'seabed');
    assert.ok(ready.replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ').includes(lane('ready').line), 'the row prints its line (readable-text S4: through the inline renderer)');
    assert.match(ready, /<div class="rowacts"><button class="primary" data-act="archive"/, 'Archive is the first, primary act');
    assert.match(sea, /data-shape="square"[^]*6 uncommitted files/); assert.doesNotMatch(lh, /ready for archive/);
    assert.doesNotMatch(sea, /<div class="rowacts"><button class="primary" data-act="archive"/);
    // the Runs row of the finished lane's run offers Archive lane (posts /api/lane/archive, runs-acts.mjs)
    const html2 = renderTab('runs', (await f.get('/api/agents?project=kestrel&window=2h')).data, { now: Date.now(), projects: [], runsView: runsViewOf(new URLSearchParams()) });
    assert.match(cell(rowOf(html2, r7), 'work'), /data-act="run-lane-archive" data-project="kestrel" data-lane="ready"/);
    // the lanes' GitHub answers reach the runs too: the off-main run's pull request, closed without a merge
    const S = f.pa.state, url = 'https://github.com/o/r/pull/5', d = record(S, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: 'C:/r', branch: 'norn/old', lane: 'old', run: r5, delivers: 'x', tip: H } }).id;
    record(S, { kind: 'deliverable', ev: 'pr', id: d, by: 'launcher', data: { url, number: 5, head: 'norn/old', base: 'main' } });
    fs.writeFileSync(path.join(S, 'deliverables-pr.json'), JSON.stringify({ [url]: { at: new Date().toISOString(), state: 'CLOSED', closed_at: new Date().toISOString() } }));
    assert.equal((await f.get(`/api/run?project=kestrel&run=${r5}`)).data.run.closure.words, '2 commits not on main: PR #5 closed without a merge: reopen, park or drop it');
  } finally { await f.done(); }
});

test('the marks are four different shapes (the SVG differs), so they read without colour; dropped is the muted ring', () => {
  const svg = s => closureCell({ state: s, mark: MARKS[s], words: s }).match(/<svg[^]*?<\/svg>/)[0].replace(/class="[^"]*"|data-[a-z]+="[^"]*"/g, '');
  const four = ['closed', 'carried', 'off-main', 'dirty'].map(svg);
  assert.equal(new Set(four).size, 4); assert.equal(svg('lost'), svg('off-main'), 'lost and off main share the triangle');
  assert.ok(!four.includes(svg('dropped')));
  assert.doesNotMatch(closureCell({ state: 'waits-for-review', mark: null, words: 'waits for review' }), /<svg/, 'words only');
});

test('a skipped checklist item has its own mark in the Lanes open row (never "undefined")', () => {
  const h = progDetail({ items: [{ title: 'a', state: 'done' }, { title: 'b', state: 'skipped', evidence: 'out of scope' }], pace: { words: 'on track' } });
  assert.doesNotMatch(h, /undefined/);
});
