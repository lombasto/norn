// Lane lifecycle (lane norn-lifecycle item 5): no lane sits. The evidence shapes of solve-shack, each red first: a lane a check-in
// created and dispatched elsewhere (docs-fixer-2), an owner lane with a brief and no run (model-tab-visualization), a stopped lane whose
// work landed (run-efficiency), a stopped lane whose work did not, and a done lane archived archive_days after its merged end.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record, loadState, recordsFile } from '../engine/lib/records.mjs';
import { tickLanes, lanesProbe, lanesToActOn, lanePolicy } from '../engine/lib/lifecycle.mjs';
import { tickPaths } from '../engine/lib/lanepaths.mjs';
import { makeGit } from '../engine/lib/dlvgit.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneWorld, lanesState, lanePathsFile, laneRulesFile } from '../engine/lib/lanestate.mjs';
import { refreshBranches } from '../engine/lib/branches.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { queuedRun } from './helpers/run-result.mjs';

const T0 = Date.parse('2026-11-17T10:00:00Z'), H = 3600e3, D = 24 * H;
const at = ms => () => new Date(ms);
const rec = (state, ev, o = {}) => record(state, ev, { views: false, ...o });
const start = (state, lane, ms, extra = {}) => rec(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane, stage: 'FIX', ...extra } }, { now: at(ms) }).id;
const end = (state, id, ms, outcome, why) => rec(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome, ...(why ? { why } : {}) } }, { now: at(ms) });
const lane = (state, name, ms, o = {}) => rec(state, { kind: 'lane', ev: 'create', id: `L:${name}`, by: o.by || 'owner', data: { name } }, { now: at(ms), ...(o.run ? { run: o.run } : {}) });
const archives = (state, name) => loadState(state).items[`L:${name}`].history.filter(h => h.ev === 'archive');
const noGit = () => null;   // no repo: nothing counts merged by git (rulings only)
// branches.json in the scan's shape (as tests/helpers/lane-fixture.mjs b.git writes it): a lane is finished only on a scan read at or after
// its run's end (PLAN 2.5 rule 8); runs = the scan's facts for the runs git must answer for
const scan = (state, ms, runs = {}) => fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ at: new Date(ms).toISOString(), runs, refs: [], worktrees: [] }));
// the real scan (branches.mjs refreshBranches) over a test's own repo, as the tick's `norn branches --refresh`
const realScan = (state, repo, ms) => refreshBranches({ name: 'p', root: repo, state, file: path.join(state, 'project.json'), deliverables: { repo } }, { gh: null, now: ms });
const lane1 = (state, name, now) => lanesState(laneWorld(state, { now })).find(x => x.lane === name);
const said = x => [x.state, x.reason, x.who, x.acts];
const GUARD = 'land that work or rule it dropped first (norn runs drop / norn branches drop), or archive it as the owner with an override (data.override: the why)';

for (const live of ['queued', 'claimed', 'running']) test(`lane-live-work B2: tick reopens an archived lane with a ${live} run already on disk`, () => {
  const state = mkTmp('lc-live-'); lane(state, 'again', T0);
  rec(state, { kind: 'lane', ev: 'archive', id: 'L:again', by: 'controller', data: {} });
  // Old state: bypass today's writer, which must reopen in the queue/start act.
  fs.writeFileSync(recordsFile(state, 'run'), JSON.stringify({ v: 1, seq: 1, ts: new Date(T0).toISOString(), kind: 'run', ev: live === 'running' ? 'start' : 'queue', to: live,
    id: 'RUN-1', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane: 'again' } }) + '\n');
  tickLanes(state, { now: T0 + H, git: noGit, dry: true });
  assert.equal(loadState(state).items['L:again'].state, 'archived', 'dry means no writes');
  tickLanes(state, { now: T0 + H, git: noGit });
  const l = loadState(state).items['L:again']; assert.equal(l.state, 'active');
  assert.equal(l.history.at(-1).ev, 'unarchive'); assert.equal(l.history.at(-1).by, 'launcher'); assert.equal(l.history.at(-1).data.run, 'RUN-1');
});

test('home lane states act on this home\'s lanes only, while keeping own idle lanes and foreign board rows', () => {
  const state = mkTmp('lc-home-rules-'), other = mkTmp('lc-other-home-');
  for (const [dir, id] of [[state, 'a'], [other, 'b']]) {
    fs.writeFileSync(path.join(dir, 'home.json'), JSON.stringify({ id, bare_home: 'a' }) + '\n');
    rec(dir, { kind: 'lane', ev: 'create', id: `L:${id}/quiet`, by: 'owner', data: { name: 'quiet' } }, { now: at(T0) });
  }
  const copy = path.join(state, 'homes', 'b'); fs.mkdirSync(copy, { recursive: true });
  fs.copyFileSync(recordsFile(other, 'lane'), path.join(copy, 'records.jsonl'));
  const st = loadState(state), now = T0 + 7 * H;
  assert.ok(st.items['L:b/quiet'], 'the foreign lane is shared');
  assert.equal(Object.values(st.items).filter(x => x.kind === 'run').length, 0, 'no foreign runs in this home');
  // the foreign lane is `away` (home b moves it): never a lane this home's check-in acts on
  assert.deepEqual(lanesToActOn(lanesState(laneWorld(state, { now })), st.items, 'a'),
    [{ id: 'L:a/quiet', lane: 'quiet', rule: 'new', run: null, why: 'Idle: no run for 7 h - start it, park it or archive it - the controller moves it next' }]);
  const board = laneRows(laneWorld(state, { now }));
  assert.equal(board.find(x => x.id === 'L:a/quiet').st.state, 'new');
  assert.equal(board.find(x => x.id === 'L:b/quiet').st.state, 'away', 'foreign lanes remain visible, said as the other home\'s');
  assert.deepEqual(lanesProbe({}, 'a')({ at: now, items: Object.values(st.items) }), ['lanes:new:L:a/quiet']);
  assert.deepEqual(digest(state, {}, { now, git: noGit }).sections.lanes.map(x => [x.id, x.rule]), [['L:a/quiet', 'new']]);
  assert.deepEqual(tickLanes(state, { now, git: noGit, dry: true }), []);
});

test('docs-fixer-2: a lane a check-in created and dispatched nothing on is archived by the tick once that check-in ended and the lane is a day old', () => {
  const state = mkTmp('lc-orphan-');
  lane(state, 'docs-fixer', T0);
  const ck = start(state, 'checkin', T0 + H, { kind: 'checkin' });
  lane(state, 'docs-fixer-2', T0 + H + 1000, { by: 'checkin', run: ck });
  const work = start(state, 'docs-fixer', T0 + H + 2000, { stage: 'fix2' });   // the brief went to the old lane (RUN-26)
  assert.deepEqual(tickLanes(state, { now: T0 + H + 3000, git: noGit }), [], 'not while the check-in runs (it may still dispatch on it)');
  end(state, ck, T0 + H + 60000, 'done');
  // the orphan is state new with the tick's rule fact and archive in its acts (lanestate.mjs noRun); it keeps a day, for the controller still queues on it
  const why = 'No run: its check-in dispatched nothing - by the tick';
  assert.deepEqual(tickLanes(state, { now: T0 + 24 * H, git: noGit }), [], 'the lane is 23 h old: not yet');
  assert.deepEqual(tickLanes(state, { now: T0 + 26 * H, git: noGit }), [{ id: 'L:docs-fixer-2', rule: 'new', why, worktree: 'none' }]);
  const a = archives(state, 'docs-fixer-2');
  assert.equal(a.length, 1); assert.equal(a[0].by, 'tick'); assert.deepEqual(a[0].data, { why, rule: 'new', worktree: 'none' });
  assert.equal(loadState(state).items['L:docs-fixer'].state, 'active', 'the lane that got the work stays');
  assert.equal(loadState(state).items[work].state, 'running');
});

test('model-tab-visualization: an owner lane with no run is idle past policy.idle_lanes.hours - a check-in finding, the Lanes page says idle', () => {
  const state = mkTmp('lc-idle-');
  lane(state, 'model-tab-visualization', T0);
  const toAct = (now, policy = {}) => lanesToActOn(lanesState(laneWorld(state, { now, policy: lanePolicy(policy) })), loadState(state).items);
  assert.deepEqual(toAct(T0 + 5 * H), [], 'young: no finding yet');
  assert.deepEqual(toAct(T0 + 7 * H), [{ id: 'L:model-tab-visualization', lane: 'model-tab-visualization', rule: 'new', run: null,
    why: 'Idle: no run for 7 h - start it, park it or archive it - the controller moves it next' }]);
  assert.deepEqual(lanePolicy({ idle_lanes: { hours: 12 } }).idleH, 12);
  const v = laneRows(laneWorld(state, { now: T0 + 7 * H })).find(l => l.name === 'model-tab-visualization').st;
  assert.equal(v.reason, 'Idle: no run for 7 h - start it, park it or archive it'); assert.equal(v.group, 'old', 'idle by its rule: not Waiting');
  assert.deepEqual(tickLanes(state, { now: T0 + 7 * H, git: noGit }), [], 'never archived by the tick: the check-in decides');
  assert.deepEqual(lanesProbe({})({ at: T0 + 7 * H, items: Object.values(loadState(state).items) }), ['lanes:new:L:model-tab-visualization'], 'a gate wake');
  const d = digest(state, {}, { now: T0 + 7 * H, git: noGit });
  assert.deepEqual(d.sections.lanes.map(x => [x.id, x.rule]), [['L:model-tab-visualization', 'new']], 'a digest row');
  // the policy hours (policy.idle_lanes.hours): at 7 h of 12 the lane is not idle yet - for the digest and for the gate
  assert.deepEqual(toAct(T0 + 7 * H, { idle_lanes: { hours: 12 } }), [], 'the policy hours');
  assert.deepEqual(lanesProbe({ idle_lanes: { hours: 12 } })({ at: T0 + 7 * H, items: Object.values(loadState(state).items) }), [], 'the policy hours: no gate wake');
});

// Work ruled landed with no deliverable ages out as every finished lane does: "you move it next" stood on it in a group nobody opens (22 December)
test('run-efficiency: a stopped lane whose work was ruled landed (norn runs landed) is Finished and archives on its day; a stopped-not-landed lane is the controller\'s and its Archive is refused', () => {
  const state = mkTmp('lc-stopped-');
  lane(state, 'run-efficiency', T0); lane(state, 'stuck-one', T0);
  const a = start(state, 'run-efficiency', T0 + H), b = start(state, 'stuck-one', T0 + H);
  end(state, a, T0 + 2 * H, 'stopped', 'merge conflict'); end(state, b, T0 + 2 * H, 'stopped', 'needs an owner pick');
  rec(state, { kind: 'run', ev: 'landed', id: a, by: 'checkin', data: { why: 'DEC-9: landed as uncle-chucks PR #6' } });
  rec(state, { kind: 'run', ev: 'review', id: a, by: 'checkin', data: { refs: [] } });
  // the scan after both ends: stuck-one's 2 commits are not on main (run-efficiency's ruling answers for its run, not git)
  scan(state, T0 + 2 * H + 60e3, { [b]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } });
  const now = T0 + 3 * H, stuck = `${b} stopped: needs an owner pick; 2 commits not on main: no pull request, no run - open a pull request, or drop them`;
  assert.deepEqual(said(lane1(state, 'run-efficiency', now)), ['finished', `Finished: FIX landed on main (${a}; ruled: DEC-9: landed as uncle-chucks PR #6)`, 'Norn', ['archive']]);
  assert.deepEqual(lanesToActOn(lanesState(laneWorld(state, { now })), loadState(state).items).map(x => [x.id, x.rule, x.why]), [['L:stuck-one', 'off-main', `${stuck} - the controller moves it next`]]);
  assert.deepEqual(tickLanes(state, { now, git: noGit }), [], 'before archive_days: neither lane');
  assert.deepEqual(tickLanes(state, { now: T0 + 30 * D, git: noGit, dry: true }).map(x => x.id), ['L:run-efficiency'], 'past them the ruled one alone: work off main never ages out');
  const v = laneRows(laneWorld(state, { now })).find(l => l.name === 'stuck-one').st;
  assert.deepEqual([v.state, v.who], ['off-main', 'the controller'], 'the Lanes page: the controller moves it next');
  const d = digest(state, {}, { now, git: noGit });
  assert.deepEqual(d.sections.lanes.map(x => [x.id, x.rule]), [['L:stuck-one', 'off-main']]);
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: 'L:stuck-one', by: 'owner', data: { why: 'done with it' } }), { message: `L:stuck-one cannot be archived: ${stuck} - ${GUARD}` });
  rec(state, { kind: 'lane', ev: 'archive', id: 'L:run-efficiency', by: 'owner', data: { why: 'its work landed (DEC-9)' } });
  assert.equal(loadState(state).items['L:run-efficiency'].state, 'archived', 'the owner\'s Archive passes the guard: its acts hold archive');
});

// The archive removes the worktree a resume of a stopped run needs, so the tick waits for the check-in's review of it (DEC-99): the rule
// fact's `after` on work a deliverable landed (p2). Work ruled landed (p1) waits for none: the ruling says no resume comes
test('Sappers RUN-87 (DEC-99): a stopped run waits for the check-in\'s review, one a ruling closed does not; then the tick archives its lane on its day', () => {
  const state = mkTmp('lc-review-');
  lane(state, 'p1', T0); const a = start(state, 'p1', T0 + H); end(state, a, T0 + 2 * H, 'done');
  rec(state, { kind: 'run', ev: 'landed', id: a, by: 'checkin', data: { why: 'DEC-1 merged' } });
  const s = start(state, 'p1', T0 + 3 * H); end(state, s, T0 + 4 * H, 'stopped', 'quota');
  // p2: the same stopped stage, its commits taken to main by a deliverable merged after its end (PR #7)
  lane(state, 'p2', T0); const s2 = start(state, 'p2', T0 + 3 * H); end(state, s2, T0 + 4 * H, 'stopped', 'quota');
  const d = rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: path.join(state, 'no-repo'), branch: 'norn/p2', lane: 'p2', tip: 'abc1234', run: s2, delivers: 'p2' } }, { now: at(T0 + 4 * H + 60e3) }).id;
  rec(state, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', pr: 7, url: 'https://github.com/o/r/pull/7', merged_at: new Date(T0 + 5 * H).toISOString() } }, { now: at(T0 + 5 * H) });
  // the scan after the ends: p1's stopped run has 2 commits on main, not reviewed
  scan(state, T0 + 5 * H, { [s]: { own: 2, on_main: 'yes', how: 'patches on main', took: null, reachable: null } });
  const now = T0 + 6 * H, day = T0 + 4 * H + 7 * D, p2 = `Finished: FIX landed as PR #7 (${s2})`;
  assert.deepEqual(said(lane1(state, 'p1', now)), ['stopped', `${s} stopped: quota; its 2 commits are on main (patches on main); waits for the check-in's review`, 'the controller', []]);
  assert.deepEqual(said(lane1(state, 'p2', now)), ['finished', p2, 'the check-in', ['archive']]);
  assert.equal(lane1(state, 'p2', now).facts.find(f => f.key === 'rule').words, `the lane archives once ${s2} is reviewed`);
  rec(state, { kind: 'run', ev: 'landed', id: s, by: 'checkin', data: { why: 'nothing new' } });
  const p1 = ['finished', `Finished: FIX landed on main (${s}; ruled: nothing new)`, 'Norn', ['archive']];
  assert.deepEqual(said(lane1(state, 'p1', now)), p1, 'ruled: no review is waited for');
  assert.deepEqual(tickLanes(state, { now, git: noGit }), [], 'before their day the tick archives nothing');
  assert.deepEqual(tickLanes(state, { now: day, git: noGit, dry: true }).map(x => x.id), ['L:p1'], 'on it p2 still waits for the review of its run');
  for (const id of [s, s2]) rec(state, { kind: 'run', ev: 'review', id, by: 'checkin', data: { refs: [] } });
  assert.deepEqual([said(lane1(state, 'p1', now)), said(lane1(state, 'p2', now))], [p1, ['finished', p2, 'Norn', ['archive']]]);
  assert.deepEqual(tickLanes(state, { now, git: noGit }), [], 'reviewed: its day is still 7 days after its run ended');
  const why = `${p2} - by the tick`;
  assert.deepEqual(tickLanes(state, { now: day, git: noGit }).map(x => [x.id, x.why]), [['L:p1', `${p1[1]} - by the tick`], ['L:p2', why]], 'and then archived');
  assert.deepEqual(archives(state, 'p2')[0].data, { why, rule: 'finished', worktree: 'none' });
});

// a stop as "discarded by DEC-n" is the drop ruling for the run's commits: the lane reads "Finished: dropped", and the tick's own git probe must know
// that tip too, or it refuses at every tick an archive the line promises. A killed run has no end commit on record: the scan names the one it left
test('a run stopped as discarded: on its day the tick archives the lane with the commit it left on its branch; a later commit there still holds it', () => {
  const t = mkTmp('lc-discard-'), { repo, state, tips } = branchRepo(t, { on: ['base'], off: ['b'] });
  lane(state, 'b', T0); const id = start(state, 'b', T0);
  rec(state, { kind: 'run', ev: 'kill', id, by: 'controller', data: { intent: { kind: 'discarded', ruling: 'DEC-9' } } }, { now: at(T0 + H) });
  const on = left => { scan(state, T0 + 2 * H, { [id]: { own: 1, on_main: 'no', how: null, took: null, reachable: true, left } }); return tickLanes(state, { now: T0 + 9 * D, project: { root: repo }, dry: true }).map(x => [x.id, x.rule, !!x.refused]); };
  assert.deepEqual(lane1(state, 'b', T0 + 2 * H).acts, [], 'no scan has read it yet');
  assert.deepEqual(on(tips.b), [['L:b', 'finished', false]]);
  assert.equal(lane1(state, 'b', T0 + 2 * H).reason, `Finished: dropped - discarded by DEC-9 (1 commit off main)`);
  assert.deepEqual(on(tips.base), [['L:b', 'finished', true]], 'the branch went on from the commit the ruling dropped');
});

// RM-a-87 S3a: "merged" is a deliverable merged after the run's done (the tick's rule is for work a deliverable landed), read on a scan
// taken after the end; "unmerged" is a done run whose deliverable awaits its merge
test('a done lane whose work is merged is archived archive_days after its end (by: tick, Undo-able); unmerged or archive_days 0 stays', () => {
  const state = mkTmp('lc-done-');
  for (const n of ['merged', 'unmerged', 'live']) lane(state, n, T0);
  const m = start(state, 'merged', T0), u = start(state, 'unmerged', T0), l = start(state, 'live', T0);
  for (const id of [m, u, l]) end(state, id, T0 + H, 'done');
  const dlv = (name, run) => rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: path.join(state, 'no-repo'), branch: `norn/${name}`, lane: name, tip: 'abc1234', run, delivers: name } }, { now: at(T0 + H + 60e3) }).id;
  const dm = dlv('merged', m); dlv('unmerged', u);
  rec(state, { kind: 'deliverable', ev: 'merged', id: dm, by: 'launcher', data: { how: 'pr', pr: 6, url: 'https://github.com/o/r/pull/6', merged_at: new Date(T0 + 2 * H).toISOString() } }, { now: at(T0 + 2 * H) });
  scan(state, T0 + 2 * H);
  start(state, 'live', T0 + 2 * H);   // a new round is running: never archived
  const fin = `Finished: FIX landed as PR #6 (${m})`, mg = lane1(state, 'merged', T0 + 5 * D);
  assert.deepEqual([...said(mg), mg.facts.find(f => f.key === 'rule').words], ['finished', fin, 'Norn', ['archive'], 'the lane archives in 2 days (24 Nov)']);
  assert.deepEqual(said(lane1(state, 'unmerged', T0 + 5 * D)), ['landing', `${u} done (FIX): awaits its merge`, 'Norn', []]);
  assert.deepEqual(tickLanes(state, { now: T0 + 5 * D, git: noGit }), [], 'before archive_days');
  assert.deepEqual(tickLanes(state, { now: T0 + 8 * D, git: noGit, project: { policy: { done_lanes: { archive_days: 0 } } } }), [], '0 = off');
  const why = `${fin} - by the tick`;
  assert.deepEqual(tickLanes(state, { now: T0 + 8 * D, git: noGit }), [{ id: 'L:merged', rule: 'finished', why, worktree: 'none' }]);
  const st = loadState(state);
  assert.equal(st.items['L:merged'].state, 'archived'); assert.equal(archives(state, 'merged')[0].by, 'tick');
  assert.deepEqual(archives(state, 'merged')[0].data, { why, rule: 'finished', worktree: 'none' });
  assert.equal(st.items['L:unmerged'].state, 'active'); assert.equal(st.items['L:live'].state, 'active');
  rec(state, { kind: 'lane', ev: 'unarchive', id: 'L:merged', by: 'dashboard', data: {} });   // the Lanes page Unarchive
  assert.equal(loadState(state).items['L:merged'].state, 'active');
});

// both lanes' work is ruled landed (norn runs landed, no deliverable): the clean one is Finished and goes on its day, its worktree with it;
// the dirty one is off main (its uncommitted file), its Archive refused and its worktree kept
test('lane-live-work A: only the clean landed lane can be archived; a dirty lane and its worktree stay active', async () => {
  // the long spelling of the temp dir (Windows' may be an 8.3 name, LONGNA~1): the scan lists the worktrees as git spells them, long
  const t = fs.realpathSync.native(mkTmp('lc-wt-')), repo = path.join(t, 'repo'), state = path.join(t, 'state', 'p');
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
  const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); fs.writeFileSync(path.join(repo, 'a'), 'a'); g(repo, 'add', 'a'); g(repo, 'commit', '-q', '-m', 'init');
  const clean = path.join(t, 'wt-clean'), dirty = path.join(t, 'wt-dirty');
  g(repo, 'worktree', 'add', '-q', '-b', 'lane/clean', clean); g(repo, 'worktree', 'add', '-q', '-b', 'lane/dirty', dirty);
  fs.writeFileSync(path.join(dirty, 'wip.txt'), 'not committed');
  const ids = {};
  for (const [n, wt] of [['clean', clean], ['dirty', dirty]]) {
    lane(state, n, T0); const id = ids[n] = start(state, n, T0, { worktree: wt }); end(state, id, T0 + H, 'stopped', 'x');
    rec(state, { kind: 'run', ev: 'landed', id, by: 'checkin', data: { why: 'DEC-2' } });
    rec(state, { kind: 'run', ev: 'review', id, by: 'checkin', data: { refs: [] } });   // DEC-99: the check-in reviewed it
  }
  const now = T0 + 2 * H; await realScan(state, repo, now);   // the worktrees read after the runs' end
  assert.deepEqual(said(lane1(state, 'clean', now)), ['finished', `Finished: FIX landed on main (${ids.clean}; ruled: DEC-2)`, 'Norn', ['archive']]);
  const held = `FIX landed on main (${ids.dirty}; ruled: DEC-2); 1 uncommitted file in ${dirty} (wip.txt) at the 12:00Z scan, no run uses it`;   // lane-state S4b: the file the real scan named, and its time
  assert.deepEqual(said(lane1(state, 'dirty', now)), ['off-main', held, 'the controller', []]);
  assert.deepEqual(tickLanes(state, { now, project: { root: repo } }), [], 'before its day the tick archives neither');
  // RM-b-87 S9: the tick's own probe still names the dirty lane's work at risk (lane-rules.json, the claim release's reader)
  assert.deepEqual(JSON.parse(fs.readFileSync(laneRulesFile(state), 'utf8')).unlanded, ['dirty']);
  assert.equal(fs.existsSync(clean), true, 'the tick removes no worktree of a lane it does not archive'); assert.equal(fs.readFileSync(path.join(dirty, 'wip.txt'), 'utf8'), 'not committed');
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: 'L:dirty', by: 'owner', data: { why: 'done' } }), { message: `L:dirty cannot be archived: ${held} - ${GUARD}` });
  assert.equal(archives(state, 'dirty').length, 0); assert.equal(loadState(state).items['L:dirty'].state, 'active');
  assert.deepEqual(tickLanes(state, { now: T0 + 9 * D, project: { root: repo } }).map(x => [x.id, x.worktree]), [['L:clean', 'removed']]);
  assert.deepEqual([loadState(state).items['L:clean'].state, loadState(state).items['L:dirty'].state, fs.existsSync(clean), fs.existsSync(path.join(dirty, 'wip.txt'))], ['archived', 'active', false, true]);
});

test('the gate probe: a lane with a live run is never idle; a lane state wakes the check-in only for its own findings', () => {
  const state = mkTmp('lc-probe-');
  lane(state, 'busy', T0); lane(state, 'quiet', T0);
  start(state, 'busy', T0 + 7 * H);
  const st = loadState(state), items = Object.values(st.items);
  const probe = lanesProbe({})({ at: T0 + 8 * H, items: items.filter(i => i.kind !== 'run'), runs: items.filter(i => i.kind === 'run') });
  assert.deepEqual(probe, ['lanes:new:L:quiet'], 'no run past its idle hours: state new, in the Old group');
});

test('CI reds on main: two successive reds -> one lane (ci-fix), two runs; the second resets the branch from main once the first landed', async () => {
  const { ciFixPlan } = await import('../engine/lib/lifecycle.mjs');
  const state = mkTmp('lc-ci-');
  const p1 = ciFixPlan(loadState(state), { run: 101 });
  assert.deepEqual([p1.lane, p1.stage, p1.round, p1.create, p1.reset], ['ci-fix', 'CI-101', 1, true, false]);
  lane(state, p1.lane, T0, { by: 'checkin' });
  const a = start(state, p1.lane, T0, { stage: p1.stage, round: p1.round });
  const mid = ciFixPlan(loadState(state), { run: 102 });
  assert.equal(mid.live, a, 'a red while the fix runs waits for it (one writer)'); assert.match(mid.line, new RegExp(`after run:${a}:ended`));
  end(state, a, T0 + H, 'done');
  rec(state, { kind: 'run', ev: 'landed', id: a, by: 'checkin', data: { why: 'DEC-3 merged' } });
  const p2 = ciFixPlan(loadState(state), { run: 102 });
  assert.deepEqual([p2.lane, p2.stage, p2.round, p2.create, p2.reset, p2.live], ['ci-fix', 'CI-102', 1, false, true, null]);
  assert.match(p2.line, /reset the lane branch from main/);
  const b = start(state, p2.lane, T0 + 2 * H, { stage: p2.stage, round: p2.round });
  const st = loadState(state), lanes = Object.values(st.items).filter(i => i.kind === 'lane');
  assert.deepEqual(lanes.map(l => l.id), ['L:ci-fix'], 'one lane');
  assert.equal(Object.values(st.items).filter(i => i.kind === 'run' && i.data.lane === 'ci-fix').length, 2, 'two runs');
  assert.equal(ciFixPlan(st, { run: 102 }).round, 2, 'the same red again = the next round of its stage');
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: 'L:ci-fix', by: 'tick', data: { why: 'earlier run landed' } }), /cannot be archived.*running/);
  end(state, b, T0 + 3 * H, 'done');
  rec(state, { kind: 'run', ev: 'landed', id: b, by: 'checkin', data: { why: 'DEC-4 merged' } });
  rec(state, { kind: 'lane', ev: 'archive', id: 'L:ci-fix', by: 'tick', data: { why: 'done, merged, old' } });
  assert.match(ciFixPlan(loadState(state), { run: 103 }).line, /META rec unarchive L:ci-fix/, 'archived by the rules: unarchived, never a new lane');
});

// ---------- item 9 (MAIL-20): finished work always reaches a PR, by code ----------
// a bare origin, its clone, and one lane worktree per name on branch lane/<name> with `n` commits off main (pushed or not)
function originFixture(t) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
  const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const origin = path.join(t, 'origin.git'), repo = path.join(t, 'repo');
  fs.mkdirSync(origin, { recursive: true }); g(origin, 'init', '-q', '--bare', '-b', 'main');
  fs.mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false'); g(repo, 'remote', 'add', 'origin', origin);
  fs.writeFileSync(path.join(repo, 'a'), 'a'); g(repo, 'add', 'a'); g(repo, 'commit', '-q', '-m', 'init'); g(repo, 'push', '-q', 'origin', 'main'); g(repo, 'fetch', '-q', 'origin');
  const wt = (name, n, { push = true } = {}) => {
    const w = path.join(t, `wt-${name}`); g(repo, 'worktree', 'add', '-q', '-b', `lane/${name}`, w);
    for (let i = 0; i < n; i++) { fs.writeFileSync(path.join(w, `${name}-${i}.txt`), String(i)); g(w, 'add', '.'); g(w, 'commit', '-q', '-m', `${name} ${i}`); }
    if (push) { g(w, 'push', '-q', 'origin', `lane/${name}`); g(w, 'fetch', '-q', 'origin'); }
    return w;
  };
  return { g, origin, repo, wt };
}
// a lane whose one worker run ended DONE on its worktree's branch (the launcher's start: base = main; the supervisor's end: branch + head;
// the scan counts the run's own commits from base to head)
function doneLane(state, f, name, w, ms) {
  lane(state, name, ms); const id = start(state, name, ms, { worktree: w, base: f.g(f.repo, 'rev-parse', 'main') });
  rec(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', branch: `lane/${name}`, head: f.g(w, 'rev-parse', 'HEAD') } }, { now: at(ms + H) });
  return id;
}
// the meta CLI as the tick calls it: merge-brief writes nothing, run --queue records a queued MERGE run on the lane
const fakeCli = (state, calls) => args => {
  calls.push(args);
  if (args[0] === 'merge-brief') return { code: 0, out: 'merge-brief -> x', stdout: 'merge-brief -> x' };
  const ln = args[args.indexOf('--lane') + 1];
  assert.ok(args.includes('--json'));
  return queuedRun(rec(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: ln, stage: 'MERGE', queued: true } }).id);
};
const flag = (a, k) => a[a.indexOf(k) + 1];

test('dash-latency: a lane DONE with pushed commits not on main and no merge run gets its MERGE stage queued (P1) by the tick, once', () => {
  const t = mkTmp('lc-path-'), state = path.join(t, 'state', 'p'), f = originFixture(t); fs.mkdirSync(state, { recursive: true });
  const w = f.wt('dash-latency', 4); doneLane(state, f, 'dash-latency', w, T0);
  doneLane(state, f, 'design', f.wt('design', 0), T0);   // a planner run with no commits: no path to main, no merge
  const calls = [], project = { name: 'p', file: path.join(t, 'project.json'), root: f.repo, briefs_dir: path.join(t, 'briefs') };
  const out = tickPaths(state, { project, now: T0 + 2 * H, cli: fakeCli(state, calls) });
  assert.deepEqual(out.map(x => [x.id, x.act]), [['L:dash-latency', 'staged']]);
  const q = calls.find(a => a[0] === 'run'), b = calls.find(a => a[0] === 'merge-brief');
  assert.equal(flag(q, '--stage'), 'MERGE'); assert.equal(flag(q, '--priority'), 'P1'); assert.equal(flag(b, '--sha'), f.g(w, 'rev-parse', 'HEAD'));
  assert.deepEqual(tickPaths(state, { project, now: T0 + 3 * H, cli: fakeCli(state, calls) }), [], 'the queued MERGE run is the record: not queued twice');
});

test('unpushed at the end: a DONE lane\'s unpushed commits are pushed, then staged; a dirty worktree is work at risk, red, and its lane cannot be archived', async () => {
  const t = mkTmp('lc-push-'), state = path.join(t, 'state', 'p'), f = originFixture(t); fs.mkdirSync(state, { recursive: true });
  const w = f.wt('rm9', 1, { push: false }); doneLane(state, f, 'rm9', w, T0);
  const d = f.wt('rm26', 2, { push: false }); fs.writeFileSync(path.join(d, 'wip.txt'), 'half'); doneLane(state, f, 'rm26', d, T0);
  const calls = [], project = { name: 'p', file: path.join(t, 'project.json'), root: f.repo, briefs_dir: path.join(t, 'briefs') };
  const out = tickPaths(state, { project, now: T0 + 4 * H, cli: fakeCli(state, calls) });
  assert.deepEqual(out.map(x => [x.id, x.act]).sort(), [['L:rm26', 'at_risk'], ['L:rm9', 'pushed'], ['L:rm9', 'staged']]);
  assert.equal(f.g(f.origin, 'rev-parse', 'lane/rm9'), f.g(w, 'rev-parse', 'HEAD'), 'a plain push: origin has the lane head');
  assert.equal(calls.filter(a => a[0] === 'run').length, 1, 'the dirty lane is not staged');
  // the archive guard reads the lane's state on the scan taken after the run's end: its 2 commits are on no PR and not on main
  await realScan(state, f.repo, T0 + 4 * H);
  const held = { message: `L:rm26 cannot be archived: RUN-2 done (FIX); 2 commits not on main: no pull request, no run - open a pull request, or drop them - ${GUARD}` };
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: 'L:rm26', by: 'tick', data: { why: 'x' } }), held);
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: 'L:rm26', by: 'dashboard', data: {} }), held, 'the dashboard\'s Archive with no override');
  rec(state, { kind: 'lane', ev: 'archive', id: 'L:rm26', by: 'owner', data: { override: 'the owner dropped this work' } });
  assert.equal(loadState(state).items['L:rm26'].state, 'archived', 'the owner\'s explicit override archives it');
});

// land-push: the run end records a deliverable for every DONE branch; its open record stopped the step before the push, so ui-shell,
// dwarf-names and ui-runs-lanes sat unpushed on home b (no PR, no landing). The push comes first, on every home.
test('a DONE lane with an open deliverable and unpushed commits is pushed by the tick; its deliverable is in the merge queue', () => {
  const t = mkTmp('lc-dlvpush-'), state = path.join(t, 'state', 'p'), f = originFixture(t); fs.mkdirSync(state, { recursive: true });
  const w = f.wt('ui-shell', 2, { push: false }), run = doneLane(state, f, 'ui-shell', w, T0), head = f.g(w, 'rev-parse', 'HEAD');
  rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: f.repo, branch: 'lane/ui-shell', tip: head, lane: 'ui-shell', run } });
  const calls = [], project = { name: 'p', file: path.join(t, 'project.json'), root: f.repo, briefs_dir: path.join(t, 'briefs') };
  assert.deepEqual(tickPaths(state, { project, now: T0 + 2 * H, cli: fakeCli(state, calls) }).map(x => [x.id, x.act]), [['L:ui-shell', 'pushed']]);
  assert.equal(f.g(f.origin, 'rev-parse', 'lane/ui-shell'), head, 'a plain push: origin has the lane head');
  assert.deepEqual(calls, [], 'its deliverable is in the merge queue: no MERGE stage');
  assert.deepEqual(tickPaths(state, { project, now: T0 + 3 * H, cli: fakeCli(state, calls) }), [], 'pushed once');
});

// DLV-a-237 (DEC-a-683): a reused ci-fix lane runs while archived, so the step before followerPrs takes the same archived lanes: a DONE
// run newer than the lane's last archive is pushed and gets its path row; a lane archived after its DONE run costs no git call.
test('a DONE run on an archived lane is pushed and gets its path row; a lane archived after its DONE run is skipped with no git call', () => {
  const t = mkTmp('lc-arch-'), state = path.join(t, 'state', 'p'), f = originFixture(t); fs.mkdirSync(state, { recursive: true });
  // the owner's override: old's DONE commits are not on main, and the archive guard holds any other archive of it (RM-a-87 S3a)
  const archive = (name, ms) => rec(state, { kind: 'lane', ev: 'archive', id: `L:${name}`, by: 'owner', data: { why: 'test', override: 'the test archives it as it stands' } }, { now: at(ms) });
  const w = f.wt('late', 1, { push: false }), head = f.g(w, 'rev-parse', 'HEAD');
  lane(state, 'late', T0); archive('late', T0 + H);
  const id = start(state, 'late', T0 + 2 * H, { worktree: w });
  rec(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', branch: 'lane/late', head } }, { now: at(T0 + 3 * H) });
  rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: f.repo, branch: 'lane/late', tip: head, lane: 'late', run: id } });
  const o = f.wt('old', 1, { push: false }); doneLane(state, f, 'old', o, T0); archive('old', T0 + 4 * H);
  const dirs = [], git = (dir, args, opt) => { dirs.push(dir); try { return f.g(dir, ...args); } catch (e) { if (opt?.allowFail) return null; throw e; } };
  const project = { name: 'p', file: path.join(t, 'project.json'), root: f.repo, briefs_dir: path.join(t, 'briefs') };
  assert.deepEqual(tickPaths(state, { project, now: T0 + 5 * H, git, cli: fakeCli(state, []) }).map(x => [x.id, x.act]), [['L:late', 'pushed']]);
  assert.equal(f.g(f.origin, 'rev-parse', 'lane/late'), head, 'the archived lane\'s DONE branch is on origin');
  const paths = JSON.parse(fs.readFileSync(lanePathsFile(state), 'utf8')).paths;
  assert.deepEqual(Object.keys(paths), ['late']); assert.equal(paths.late.state, 'pr');
  assert.ok(!dirs.includes(o), 'no git call for the lane archived after its DONE run');
});

// RM-a-87 S3a: the digest's lane row is the lane's state (off-main), read on the scan taken after the run's end
test('work not on main with no merge step is a red finding in the digest', async () => {
  const t = mkTmp('lc-stuck-'), state = path.join(t, 'state', 'p'), f = originFixture(t); fs.mkdirSync(state, { recursive: true });
  const id = doneLane(state, f, 'rm28', f.wt('rm28', 2), T0);
  const project = { name: 'p', root: f.repo };   // no project file: nothing can queue a merge step
  assert.deepEqual(tickPaths(state, { project, now: T0 + 4 * H }).map(x => x.act), ['stuck']);
  await realScan(state, f.repo, T0 + 4 * H);
  const dg = digest(state, project, { now: T0 + 4 * H });
  assert.deepEqual(dg.sections.lanes?.filter(x => x.rule === 'off-main'), [{ id: 'L:rm28', lane: 'rm28', rule: 'off-main', run: id,
    why: `${id} done (FIX); 2 commits not on main: no pull request, no run - open a pull request, or drop them - the controller moves it next` }], JSON.stringify(dg.sections.lanes));
});

test('a home id (L:<home>/<name>): the lane state, the Lanes page, the probe, the digest and the archive guard read the lane name, not id.slice(2)', () => {
  const state = mkTmp('lc-home-');
  fs.writeFileSync(path.join(state, 'home.json'), JSON.stringify({ id: 'a' }) + '\n');
  const l = rec(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'stuck-one' } }, { now: at(T0) }).id;
  assert.equal(l, 'L:a/stuck-one');
  const r = start(state, 'stuck-one', T0 + H); end(state, r, T0 + 2 * H, 'stopped', 'needs an owner pick');
  const st = loadState(state), now = T0 + 3 * H;
  const stopped = `${r} stopped: needs an owner pick; not checked against git yet (no git facts read)`;
  assert.deepEqual(lanesToActOn(lanesState(laneWorld(state, { now })), st.items, 'a'), [{ id: l, lane: 'stuck-one', rule: 'stopped', run: r, why: `${stopped} - the controller moves it next` }], 'its run, not "no run: idle"');
  const v = laneRows(laneWorld(state, { now })).find(x => x.id === l);
  assert.equal(v.name, 'stuck-one'); assert.equal(v.run, r); assert.equal(v.st.state, 'stopped');
  assert.deepEqual(lanesProbe({}, 'a')({ at: now, items: Object.values(st.items) }), [`lanes:stopped:${l}`]);
  assert.deepEqual(digest(state, {}, { now, git: noGit }).sections.lanes.map(x => [x.id, x.lane, x.rule]), [[l, 'stuck-one', 'stopped']]);
  // the archive guard reads the lane's state under its name: its stopped run, not yet read by git, holds the archive (by id.slice(2) it
  // would find no run and let it through)
  assert.throws(() => rec(state, { kind: 'lane', ev: 'archive', id: l, by: 'tick', data: { why: 'x' } }), { message: `L:a/stuck-one cannot be archived: ${r} (FIX): not checked against git yet (no git facts read) - ${GUARD}` });
});

test('F-09: a broken deliverables log or an unwritable lane-rules cache fails loudly (the tick logs it), never "not shipped" in silence', () => {
  const state = mkTmp('lc-loud-');
  lane(state, 'rm30', T0); const r = start(state, 'rm30', T0 + H); end(state, r, T0 + 2 * H, 'stopped', 'x');
  fs.writeFileSync(path.join(state, 'deliverables.jsonl'), '{"torn":');
  assert.throws(() => laneWorld(state), /integrity error/);
  fs.rmSync(path.join(state, 'deliverables.jsonl'));
  fs.mkdirSync(path.join(state, 'lane-rules.json'));   // a directory: the cache write fails
  assert.throws(() => tickLanes(state, { now: T0 + 3 * H, git: noGit }), /EISDIR|EPERM/);
});

// Sappers fault 7 (MAIL-a-357): RUN-198 ended STOPPED with a red commit, a notes-only planner RUN-202 then ended DONE on the lane -
// the path to main pushed the STOPPED run's commits and the code landing merged them. Only a DONE run's own commits are landable.
test('a STOPPED run\'s commits, then a no-commit DONE run on the lane: no push, no MERGE staged - the lane is stuck for the controller', () => {
  const t = mkTmp('lc-stopped-'), state = path.join(t, 'state', 'p'), f = originFixture(t); fs.mkdirSync(state, { recursive: true });
  const w = f.wt('p2', 2, { push: false }), head = f.g(w, 'rev-parse', 'HEAD');
  lane(state, 'p2', T0);
  const stopped = start(state, 'p2', T0, { worktree: w });
  rec(state, { kind: 'run', ev: 'end', id: stopped, by: 'launcher', data: { exit: 0, outcome: 'stopped', branch: 'lane/p2', head } }, { now: at(T0 + H) });
  const notes = start(state, 'p2', T0 + 2 * H, { worktree: w });
  rec(state, { kind: 'run', ev: 'end', id: notes, by: 'launcher', data: { exit: 0, outcome: 'done', branch: 'lane/p2', head } }, { now: at(T0 + 3 * H) });
  const calls = [], project = { name: 'p', file: path.join(t, 'project.json'), root: f.repo, briefs_dir: path.join(t, 'briefs') };
  const out = tickPaths(state, { project, now: T0 + 4 * H, cli: fakeCli(state, calls) });
  assert.deepEqual(out.map(x => [x.id, x.act]), [['L:p2', 'stuck']]);
  assert.match(out[0].note, new RegExp(`${stopped}'s, which ended stopped`));
  assert.throws(() => f.g(f.origin, 'rev-parse', '--verify', 'lane/p2'), 'not pushed');
  assert.deepEqual(calls, [], 'no MERGE staged');
});

// ---------- tick-limit S2 (RM-a-124): the lanes walk asks only what can change its answer, and ends at the tick's limit ----------
// git as the tick asks it, every call counted (repo, args); answer: real git (makeGit) or a stand-in
const counted = (answer = () => null) => { const calls = []; const git = (repo, args, o) => { calls.push([repo, args]); return answer(repo, args, o); }; git.calls = calls; return git; };
const asked = (git, sha) => git.calls.some(([, args]) => args.some(a => String(a).includes(sha)));
// a repo whose branches norn/<name> hold each lane's work (laneBranchNames): `on` names at a commit of main, `off` names one commit past it
function branchRepo(t, { on = [], off = [] } = {}) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_NOSYSTEM: '1' };
  const g = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const repo = path.join(t, 'repo'), state = path.join(t, 'state', 'p'), tips = {};
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  for (const n of on) { fs.writeFileSync(path.join(repo, n), n); g(repo, 'add', n); g(repo, 'commit', '-q', '-m', n); g(repo, 'branch', `norn/${n}`); tips[n] = g(repo, 'rev-parse', 'HEAD'); }
  for (const n of off) { g(repo, 'checkout', '-q', '-b', `norn/${n}`); fs.writeFileSync(path.join(repo, n), n); g(repo, 'add', n); g(repo, 'commit', '-q', '-m', n); tips[n] = g(repo, 'rev-parse', 'HEAD'); g(repo, 'checkout', '-q', 'main'); }
  return { repo, state, tips };
}
// per lane of branchRepo a worker run ended stopped, its work ruled landed and reviewed - Finished, its archive day ahead, by a ruling's word alone: probed every walk
// data: a lane's runs, one per start data given
function probedLanes(t, { on = [], off = [], data = {} } = {}) {
  const { repo, state, tips } = branchRepo(t, { on, off });
  for (const n of [...on, ...off]) {
    lane(state, n, T0);
    for (const x of data[n] ?? [{}]) {
      const id = start(state, n, T0 + H, x); end(state, id, T0 + 2 * H, 'stopped', 'x');
      rec(state, { kind: 'run', ev: 'landed', id, by: 'checkin', data: { why: 'DEC-9' } }); rec(state, { kind: 'run', ev: 'review', id, by: 'checkin', data: { refs: [] } });
    }
  }
  scan(state, T0 + 2 * H + 60e3);
  return { state, repo, tips, project: { root: repo }, now: T0 + 3 * H, file: () => JSON.parse(fs.readFileSync(laneRulesFile(state), 'utf8')) };
}
// stop as the tick hands it in (tick.mjs phaseClock past): (lanes reached, lanes in the walk) -> past the limit; calls kept
const stopAfter = k => { const calls = []; const stop = (i, n) => { calls.push([i, n]); return i >= k; }; stop.calls = calls; return stop; };

test('no lane due, roadmap with items: a done lane whose archive day is ahead asks git nothing', () => {
  const t = mkTmp('lc-ahead-'), { state, repo } = branchRepo(t, { on: ['base'] });
  lane(state, 'merged', T0); const m = start(state, 'merged', T0); end(state, m, T0 + H, 'done');
  const dm = rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo, branch: 'norn/base', lane: 'merged', tip: 'abc1234', run: m, delivers: 'merged' } }, { now: at(T0 + H + 60e3) }).id;
  rec(state, { kind: 'deliverable', ev: 'merged', id: dm, by: 'launcher', data: { how: 'pr', pr: 6, url: 'https://github.com/o/r/pull/6', merged_at: new Date(T0 + 2 * H).toISOString() } }, { now: at(T0 + 2 * H) });
  scan(state, T0 + 2 * H);
  rec(state, { kind: 'item', ev: 'create', by: 'controller', data: { title: 'a theme', kind: 'theme' } }, { now: at(T0) });   // laneWorld cannot derive what is left
  const now = T0 + 5 * D, git = counted();
  assert.deepEqual(tickLanes(state, { now, git }), [], 'its archive day is 3 days ahead: nothing is due');
  assert.deepEqual(git.calls, [], 'the roadmap is built with no lane due: the rule fact says the day is ahead, so the probe skips the lane');
  const fallback = counted();
  tickLanes(state, { now, git: fallback, roadmap: null });   // a tree that did not build: the probe of every quiet lane, as before
  assert.ok(fallback.calls.length > 0, 'with the roadmap unread the lane is probed');
});

test('stop after the first probed lane: lane-rules.json keeps the unlanded entry of a lane not reached', () => {
  const r = probedLanes(mkTmp('lc-stop-'), { on: ['a', 'c'], off: ['b'] });
  tickLanes(r.state, { now: r.now, project: r.project });
  assert.deepEqual(r.file().unlanded, ['b'], 'the whole walk finds b\'s commit off main');
  const git = counted(makeGit()), stop = stopAfter(1);
  assert.deepEqual(tickLanes(r.state, { now: r.now, project: r.project, git, stop }), []);
  assert.deepEqual(stop.calls, [[0, 3], [1, 3]], 'checked at the top of each lane: stopped after 1 of 3');
  assert.equal(asked(git, r.tips.b), false, 'b is not reached');
  assert.deepEqual(r.file().unlanded, ['b'], 'b\'s entry is the last file\'s: its claim is not released');
});

// one project's walk asked git 39 questions for 7 lanes at every tick: each worktree twice (C:/... on one run, C:\\... on the next), and whether a tip landed although main stood still
test('the walk reads a worktree once whatever its spelling, and asks whether a tip landed again only once main moved', () => {
  const t = mkTmp('lc-once-'), wt = path.join(t, 'wt-b'), r = probedLanes(t, { on: ['a'], off: ['b'], data: { b: [{ worktree: wt }, { worktree: `${wt.split(path.sep).join('/')}/` }] } });
  const g = (...a) => execFileSync('git', ['-C', r.repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { windowsHide: true, stdio: 'pipe' });
  g('worktree', 'add', '-q', wt, 'norn/b');
  const git = Object.assign(counted(makeGit()), { real: true }), asks = () => { git.calls.length = 0; tickLanes(r.state, { now: r.now, project: r.project, git }); return git.calls.map(([, a]) => a[0]); };
  const first = asks();
  assert.equal(first.filter(a => a === 'status').length, 1, first.join(' ')); assert.ok(first.includes('merge-base'), first.join(' '));
  assert.deepEqual(asks(), ['status'], 'only what can have changed: the folder');
  assert.deepEqual(r.file().unlanded, ['b']);
  g('commit', '-q', '--allow-empty', '-m', 'next');
  assert.ok(asks().includes('merge-base'), 'main moved: asked again');
});

test('the next call starts after the last lane reached', () => {
  const r = probedLanes(mkTmp('lc-rotate-'), { on: ['a', 'c'], off: ['b'] }), reached = [];
  for (let i = 0; i < 4; i++) { tickLanes(r.state, { now: r.now, project: r.project, stop: stopAfter(1) }); reached.push(r.file().cursor); }
  assert.deepEqual(reached, ['a', 'b', 'c', 'a'], 'one lane a call, each after the last: the walk rotates');
  assert.deepEqual(r.file().unlanded, ['b'], 'b found once, kept while the walk does not reach it');
});

test('a due lane not reached is archived by the next call', () => {
  const state = mkTmp('lc-due-stop-');
  for (const n of ['m1', 'm2']) {
    lane(state, n, T0); const id = start(state, n, T0); end(state, id, T0 + H, 'done');
    const d = rec(state, { kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: path.join(state, 'no-repo'), branch: `norn/${n}`, lane: n, tip: 'abc1234', run: id, delivers: n } }, { now: at(T0 + H + 60e3) }).id;
    rec(state, { kind: 'deliverable', ev: 'merged', id: d, by: 'launcher', data: { how: 'pr', pr: 6, url: 'https://github.com/o/r/pull/6', merged_at: new Date(T0 + 2 * H).toISOString() } }, { now: at(T0 + 2 * H) });
  }
  scan(state, T0 + 2 * H);
  const now = T0 + 8 * D, first = tickLanes(state, { now, git: noGit, stop: stopAfter(1) });
  assert.deepEqual(first.map(x => x.id), ['L:m1'], 'stopped after the first lane: one archive, whole');
  assert.equal(loadState(state).items['L:m2'].state, 'active');
  assert.deepEqual(tickLanes(state, { now, git: noGit }).map(x => x.id), ['L:m2'], 'the next call archives the lane not reached');
});

test('the unarchive loop runs although stop is true from the start', () => {
  const state = mkTmp('lc-unarch-stop-'); lane(state, 'again', T0);
  rec(state, { kind: 'lane', ev: 'archive', id: 'L:again', by: 'controller', data: {} });
  // a run on disk under the archived lane (as lane-live-work B2: today's start act would reopen it itself)
  fs.writeFileSync(recordsFile(state, 'run'), JSON.stringify({ v: 1, seq: 1, ts: new Date(T0).toISOString(), kind: 'run', ev: 'start', to: 'running',
    id: 'RUN-1', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane: 'again' } }) + '\n');
  const stop = stopAfter(0), out = tickLanes(state, { now: T0 + 2 * H, git: noGit, stop });
  assert.deepEqual(out.map(x => [x.id, x.act]), [['L:again', 'unarchive']]);
  assert.equal(loadState(state).items['L:again'].state, 'active');
});
