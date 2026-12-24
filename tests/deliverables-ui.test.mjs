// META-DELIVERABLES 6 (DELIVERABLES-SPEC 3): the deliverable drawer, the Lanes row's PR track (its delivery fact's), the /api/deliverables route
// (no Inbox card and no Map since the UI redesign 2026-11-20: Lanes shows finished work). Temp-dir dashboards + fixture git repos only (never the live dash / state).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { renderTab, renderDeliverable } from '../engine/dash/ui.mjs';
import { setPauses } from '../engine/dash/cells.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { fixture as dash } from './helpers/dash-fixture.mjs';
import { pageRow } from './helpers/lane-fixture.mjs';

const GENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (repo, file, text, msg) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
const NOW = Date.parse('2026-11-08T12:00:00Z');
const row = o => ({ id: 'DLV-1', project: 'kestrel', record_state: 'open', state: 'done', target: 'install', at_target: false, repo: 'C:/r', branch: 'feat/shader-cache',
  lane: 'shadercache', run: null, delivers: 'no compile freeze after a Prism change', tip: '6246900bc1234567', done_utc: '2026-10-28T17:00:00Z', days: 10.8, behind: 1002, ahead: 14,
  native: true, native_files: ['engine/prism/prism-core/src/horizon.rs'], park: null, asked: null, due: true, ...o });
const text = r => renderDeliverable(r, { now: NOW }).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('drawer: the deliverable opened - state, tip, behind / ahead, native files, park, question, and the commands that move it', () => {
  const html = renderDeliverable(row({ asked: 'Q-12', record_state: 'parked', park: { why: 'owner: after the door', days: 8, expired: true }, due: false }), { now: NOW });
  for (const s of ['DLV-1', 'feat/shader-cache', '6246900bc', '1002 behind', '14 ahead', 'engine/prism/prism-core/src/horizon.rs', 'owner: after the door', 'expired', 'Q-12',
    'norn deliverables park DLV-1 --why', 'DONE', 'MERGED', 'INSTALLED']) assert.ok(html.includes(s), s);
});

// a merge the tick found through git holds the branch's own last commit: the drawer printed it bare, as a PR's merge commit is. A revert reverted on main holds that revert's commit
test('drawer: the merged line says which commit it names', () => {
  const merged = o => renderDeliverable(row({ state: 'merged', state_word: 'merged', target: 'main', at_target: true, behind: null, due: false, merge_commit: '831e7c5bc1234567', ...o }), { now: NOW }).split('>merged</span><div>')[1].split('</div>')[0].replace(/<[^>]+>/g, '');
  assert.equal(merged({ merged_how: 'git', merge_tip: '831e7c5bc1234567' }), 'merged · its last commit 831e7c5bc');
  assert.equal(merged({ merged_how: 'git', merge_tip: '6246900bc1234567' }), 'merged · merge commit 831e7c5bc');
  assert.equal(merged({ merged_how: 'pr', merge_pr: 7, state_word: 'merged (PR #7)' }), 'merged (PR #7) · merge commit 831e7c5bc');
  assert.equal(merged({ merged_how: 'equivalent', state_word: 'merged (equivalent)', merge_commit: null }), 'merged (equivalent)');
});

// a copy holds no native files, no question and no park reason (roadmap.mjs dlvCopyRow): 268 rows said "no native code" of code nobody had looked at, two parked ones "not parked" (23 December)
test('drawer: another home\'s deliverable says what its copy holds, and offers no command this home cannot give', () => {
  const copy = { id: 'DLV-a-9', project: 'kestrel', home: 'a', readonly: true, record_state: 'parked', state: 'done', target: 'main', at_target: false, ended: false, repo: '/r', branch: 'norn/a/x', lane: 'a/x', run: 'RUN-a-1', delivers: 'x', done_utc: '2026-11-05T12:00:00Z', days: 3, merges: [] };
  assert.match(text(copy), /native not known park parked at home a /); assert.doesNotMatch(text(copy), /question|Move it|norn deliverables/);
  assert.match(text({ ...copy, record_state: 'open' }), /park not parked /);
  assert.match(text(row({ native: null })), /native not known /, 'no native globs, or a tip this repo lost: nobody can say either');
  assert.match(text(row({ native: false })), /native no native code /);
});

// three questions, two askers: the tick's code asks about a PR that is closed or stuck and about a merge nobody can tell, a check-in asks "merge, batch or park?". The drawer named the
// check-in for all three, and its last line said that only a 'cannot tell' asks
const q = r => renderDeliverable(r, { now: NOW }).match(/<span class="chip open">([^<]*)<\/span>(.*?asks)/)?.slice(1).map(s => s.replace(/<[^>]+>/g, '')).join(' |'), pr = o => ({ number: 7, url: 'https://github.com/o/r/pull/7', ...o }), UNKNOWN = { state: 'unknown', due: false, unknown_why: 'no PR is on record' };
test('drawer: a question that is due names who asks it', () => {
  assert.equal(q(row()), 'question due | the next check-in asks', 'two words in the chip, which never wraps: the whole sentence in it was wider than a phone');
  assert.equal(q(row({ pr: pr({ state: 'closed' }) })), 'question due | the next tick asks');
  assert.equal(q(row({ pr: pr({ state: 'open', stuck: true }) })), 'question due | the next tick asks');
  assert.match(text(row(UNKNOWN)), /merged\? cannot tell no PR is on record · the next tick asks you/);
  assert.doesNotMatch(text(row()), /asks you|\(the check-in/);
});

// a paused tick asks nothing. The drawer opens over all projects too, where the strip's own pause is the first paused project's
test('drawer: under Pause everything of its own project the first tick after the pause asks, whatever another project is under', t => {
  t.after(() => setPauses([]));
  const say = () => [q(row({ pr: pr({ state: 'closed' }) })), q(row()), / · (the .* asks you)/.exec(text(row(UNKNOWN)))?.[1]];
  setPauses([{ project: 'atlas', pause: 'all' }, { project: 'kestrel', pause: 'checkins' }]);
  assert.deepEqual(say(), ['question due | the next tick asks', 'question due | the next check-in asks', 'the next tick asks you']);
  setPauses([{ project: 'atlas', pause: null }, { project: 'kestrel', pause: 'all' }]);
  assert.deepEqual(say(), ['question due | the first tick after the pause asks', 'question due | the next check-in asks', 'the first tick after the pause asks you']);
});

test('lanes: the row draws its delivery fact\'s PR track (what the step is: tests/lane-state.test.mjs)', () => {
  const said = (tone, words, track) => [{ key: 'delivery', tone, words, track }];
  const lane = pageRow('gen', { state: 'landing', group: 'land', run: 'RUN-1', stage: 'S1', reason: 'RUN-1 done (S1): awaits its merge', who: 'Norn' },
    { project: 'kestrel', run_state: 'exited', said: said('blue', 'awaits its merge', { step: 'done', pr: null, url: null, install: true }) });
  const html = renderTab('lanes', { lanes: [lane] }, { project: 'kestrel', now: NOW, laneShow: ['land'] });
  assert.match(html, /id="lane-gen"[^]*class="ltrack" role="img" aria-label="PR track: done"/);
  assert.equal((html.match(/class="ltrack"[^]*?<span class="small">/)[0].match(/<i /g) || []).length, 4, 'an install target draws the installed pip');
  const main = renderTab('lanes', { lanes: [{ ...lane, said: said('green', 'landed on main', { step: 'merged', pr: null, url: null, install: false }) }] }, { project: 'kestrel', now: NOW, laneShow: ['land', 'old', 'done'] });
  const pips = main.match(/class="ltrack"[^]*?<span class="small">/)?.[0] ?? '';
  assert.equal((pips.match(/<i /g) || []).length, 3, 'a main target ends at merged: no fourth pip that can never fill');
  assert.equal((pips.match(/<i class="on/g) || []).length, 3, 'a merged main-target lane has every pip on');
});

test('server: /api/deliverables (git-derived, cached child CLI); a lane whose run is live lights no PR pip', async () => {
  const f = await dash();
  try {
    const repo = f.pa.root;
    g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
    commit(repo, 'README.md', 'r', 'init');
    g(repo, 'checkout', '-q', '-b', 'feat/a'); const a = commit(repo, 'src/a.rs', 'a', 'feat(a): a'); g(repo, 'checkout', '-q', 'main');
    g(repo, 'update-ref', 'refs/remotes/origin/feat/a', a);
    record(f.pa.state, { kind: 'deliverable', ev: 'create', by: 'controller', data: { repo, branch: 'feat/a', lane: 'render', delivers: 'the a layer', done_utc: new Date(Date.now() - 3 * 864e5).toISOString() } }, { views: false });
    // the first call never waits for git: it answers pending and starts the child; the cached rows follow
    const first = await f.get('/api/deliverables?project=kestrel');
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.pending, true); assert.deepEqual(first.data.rows, []);
    let r = first;
    for (let i = 0; i < 240 && r.data.pending; i++) { await new Promise(res => setTimeout(res, 250)); r = await f.get('/api/deliverables?project=kestrel'); }
    assert.equal(r.data.pending, false);
    assert.equal(r.data.rows.length, 1); assert.equal(r.data.rows[0].branch, 'feat/a'); assert.equal(r.data.rows[0].state, 'done'); assert.equal(r.data.rows[0].project, 'kestrel');
    assert.equal((await f.get('/api/deliverables?project=all')).data.rows.length, 1);
    const lanes = (await f.get('/api/lanes?project=kestrel')).data.lanes;
    // render has a live run (the fixture's codex RUN-2): the track is the delivery of the state's own run, and a running run has none -
    // DLV-1 names no run of render, so no pip lights and no fact says it
    const render = lanes.find(l => l.name === 'render');
    assert.equal(render.st.run, 'RUN-2'); assert.equal(render.said.find(f => f.key === 'delivery'), undefined, 'a running lane lights no PR pip');
    g(repo, 'merge', '-q', '--no-ff', '-m', 'merge a', 'feat/a');
    void loadState;
  } finally { await f.done(); }
});
