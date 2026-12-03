// lane-state (RM-a-87, notes/lane-state/PLAN.md section 4): one table of lanes, each built across every store a lane row reads
// (tests/helpers/lane-fixture.mjs), and the whole row the owner must see. Each fix of the last two weeks came with a unit test of the one
// reader it patched on input built for that reader; none built one lane and checked the row, so a cell of an older run passed them all.
// Check 1: laneState(laneSnap(world, lane)) equals the row - state, reason, who, run, stage, group, facts (key, run, words) and acts.
// Check 2, on every scenario (2.3 rules 1-2): a fact names its run or is the lane's and says so; a fact of another run than the subject
// is a before / withdrawn fact (or the build's, under a merge subject) and factWords leads with that run. The NEVER words of the plan's
// table are checked on the reason, the facts and the acts here; the other surfaces join in S2a to S5.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { laneFixture, NOW, H } from './helpers/lane-fixture.mjs';
import { laneSnap, laneState, laneWorld, factWords, roadmapLeft } from '../engine/lib/lanestate.mjs';
import { refreshBranches } from '../engine/lib/branches.mjs';
import { isMergeStage } from '../engine/lib/usageguard.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const CAP = 'cap: 3 claude workers running, budget cap=3', DONE3 = '# x S1\n\n## Checklist\n1. done - a\n2. done - b\n3. done - c\n';
// the 3 December lane: S1 landed as PR #414, its notes say 1-3 done; S2 queued behind full slots
const dec3 = b => {
  b.lane('x'); const r1 = b.run('x', 'done'); const d = b.dlv('x', r1); b.pr(d, 414); b.merged(d, 414);
  b.notes('x', DONE3, -9.5); b.brief('x-S2', ['one', 'two', 'three']);
  const r2 = b.queue('x', { stage: 'S2', brief: 'briefs/x-S2.md' }); b.walk(r2, false, [CAP]); b.stages('x', ['S2']); return r2;
};
const parked7 = b => { b.lane('x'); const r1 = b.run('x', 'done'); const d = b.dlv('x', r1); b.pr(d, 12); b.prRow(d, { number: 12, state: 'open', auto: false, approved: false }); b.park('x', 'wait for the design'); return d; };
const done1 = b => { b.lane('x'); return b.run('x', 'done'); };
// facts as [key, run, words]: the words are the fact's own (factWords adds another run's name)
const row = (state, reason, who, run, stage, group, facts = [], acts = []) => ({ state, reason, who, run, stage, group, facts: facts.map(([key, of, words]) => ({ key, run: of, words })), acts });
const NO_GIT = 'not checked against git yet (no git facts read)', OFF = '2 commits not on main: no pull request, no run - open a pull request, or drop them';
const ARCHIVES = ['rule', null, 'the lane archives at the next tick'], SAYS_PARKED = ['record', null, 'the lane record says parked: wait for the design'];

export const SCENARIOS = [
  ['1 the 3 December lane: S2 queued behind the slots, S1 landed', dec3,
    row('held', 'Queued: RUN-2 (stage S2), waits for a free slot', 'Norn', 'RUN-2', 'S2', 'waiting', [['hold', 'RUN-2', 'waits for a free slot'], ['before', 'RUN-1', 'done, landed as PR #414']])],
  ['2 the same lane after RUN-2 is withdrawn (ci-fix today)', b => { const r2 = dec3(b); b.withdraw(r2, 'fixed by #424'); },
    row('idle', 'Awaiting queue assignment by the controller: stage S2; S1 landed as PR #414 (RUN-1)', 'the controller', 'RUN-1', 'S1', 'waiting', [['delivery', 'RUN-1', 'landed as PR #414'], ['withdrawn', 'RUN-2', 'fixed by #424']])],
  ['3 another home\'s lane never run here', b => b.awayLane('x', 'a'),
    row('away', 'At home a: no run of it known here', 'home a', null, null, 'away'), 'a/x'],
  ['4 a rewritten branch: PR #9 merged after the done, git says no branch', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 9); b.merged(d, 9);
    b.git(-5, { [r1]: { own: 3, on_main: 'gone', how: null, took: null, reachable: false } }); b.stages('x', []); },
  row('finished', 'Finished: S1 landed as PR #9 (RUN-1; its branch was rewritten before the merge)', 'Norn', 'RUN-1', 'S1', 'today',
    [['delivery', 'RUN-1', 'landed as PR #9 (its branch was rewritten before the merge)'], ARCHIVES], ['archive'])],
  ['5 stopped, 2 commits, the branch deleted, no PR', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'tests red', branch: 'norn/b/x' });
    b.git(-5, { [r1]: { own: 2, on_main: 'gone', how: null, took: null, reachable: false } }); },
  row('off-main', 'RUN-1 stopped: tests red; 2 commits on no branch (reset or deleted)', 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', '2 commits on no branch (reset or deleted)']])],
  ['6a stopped, its commits cherry-picked to main, not reviewed', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'tests red' });
    b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'patches on main', took: null, reachable: null } }); },
  row('stopped', 'RUN-1 stopped: tests red; its 2 commits are on main (patches on main); waits for the check-in\'s review', 'the controller', 'RUN-1', 'S1', 'stopped',
    [['work', 'RUN-1', 'its 2 commits are on main (patches on main); waits for the check-in\'s review']])],
  ['6b the same after a review that cites a ruling', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'tests red' });
    b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'patches on main', took: null, reachable: null } }); b.review(r1, ['DEC-b-9']); b.noRoadmap(); },
  row('idle', 'Idle: S1 landed on main (RUN-1, stopped; DEC-b-9); next stage unknown (the roadmap is not read yet)', 'the controller', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', 'landed on main (stopped; DEC-b-9)']])],
  ['7a a parked lane with an open PR, auto-merge off', parked7,
    row('parked', 'Parked by the controller, indefinitely: wait for the design', 'the controller', 'RUN-1', 'S1', 'parked', [['delivery', 'RUN-1', 'PR #12 open, awaits your approval']])],
  ['7b the same while the Inbox holds the approval', b => { const d = parked7(b); b.needs('x', [d]); },
    row('parked', 'Parked by the controller, indefinitely: wait for the design', 'the controller', 'RUN-1', 'S1', 'needs', [['delivery', 'RUN-1', 'PR #12 open, awaits your approval']])],
  ['8 the same lane once PR #12 merged', b => { const d = parked7(b); b.merged(d, 12, -0.5); b.stages('x', []); b.git(-0.4, {}); },
    row('finished', 'Finished: S1 landed as PR #12 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed as PR #12'], ARCHIVES, SAYS_PARKED], ['archive'])],
  ['9 a reused lane between stages (claim-orphan)', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 5); b.merged(d, 5);
    const r2 = b.run('x', 'stopped', { stage: 'S2', why: 'out of budget', h: -3 }); b.git(-1, { [r2]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('off-main', `RUN-2 stopped: out of budget; ${OFF}`, 'the controller', 'RUN-2', 'S2', 'stopped', [['work', 'RUN-2', OFF], ['before', 'RUN-1', 'done, landed as PR #5']], ['open-pr'])],
  ['10 the lane record says parked, a run is running', b => { done1(b); b.run('x', 'stopped', { why: 'tests red', h: -5 }); const r3 = b.run('x', null, { stage: 'S2', h: -0.3 });
    b.park('x', 'wait for the design', { h: -0.2 }); b.live(r3, { hb_age_ms: 5000 }); },
  row('running', 'RUN-3 running stage S2 (claude opus high)', 'nobody', 'RUN-3', 'S2', 'running', [['before', 'RUN-2', `stopped: tests red; ${NO_GIT}`], SAYS_PARKED])],
  ['11 a queued merge after a done build, 3 of 3 stated', b => { b.lane('x'); b.brief('x-S1', ['one', 'two', 'three']); b.run('x', 'done', { brief: 'briefs/x-S1.md' }); b.notes('x', DONE3, -9.6); b.queue('x', { stage: 'MERGE' }); },
    row('landing', 'RUN-1 done (S1); its merge RUN-2 is queued', 'Norn', 'RUN-2', 'MERGE', 'land', [['progress', 'RUN-1', '3 of 3']])],
  ['12a done, PR open with auto-merge', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); b.prRow(d, { number: 7, state: 'open', auto: true, approved: false }); },
    row('landing', 'RUN-1 done (S1): PR #7 merges when its checks pass', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7 merges when its checks pass']])],
  ['12b the same with no GitHub answer yet', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); b.noPrRows(); },
    row('landing', 'RUN-1 done (S1): PR #7: state not read from GitHub yet', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7: state not read from GitHub yet']])],
  ['13a running, heartbeat late with CPU evidence', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.live(r1, { hb_age_ms: 95e3, late: { cpu: 40 } }); },
    row('running', 'RUN-1 running stage S1 (claude opus high) - heartbeat late (95 s, CPU 40 %)', 'nobody', 'RUN-1', 'S1', 'running')],
  ['13b running, heartbeat stale with no evidence', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.live(r1, { hb_age_ms: 420e3, late: null }); },
    row('failed', 'RUN-1 lost: no heartbeat for 7 min', 'the controller', 'RUN-1', 'S1', 'stopped')],
  ['14a a hand-off, its resume queued', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -3 }); const r2 = b.queue('x', { data: { resume_of: r1, resumes: 1 }, h: -2 }); b.resume(r1, r2, -2); b.walk(r2, true); },
    row('starting', 'Hand-off in progress - session 2 queued', 'Norn', 'RUN-2', 'S1', 'waiting')],
  ['14b the resume running, its session silent', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -3 }); const r2 = b.run('x', null, { data: { resume_of: r1, resumes: 1 }, h: -0.1 }); b.resume(r1, r2, -2); b.live(r2, { hb_age_ms: 3000, talked: false }); },
    row('running', 'Hand-off in progress - session 2 starting', 'nobody', 'RUN-2', 'S1', 'running')],
  ['15 a queued run only you can clear', b => { done1(b); const q = b.question('x', 'which of the two layouts?'); const r2 = b.queue('x', { stage: 'S2' }); b.walk(r2, false, [`after q:${q}:answered unmet`]); b.needs('x', [q]); },
    row('held', 'Queued: RUN-2 (stage S2), waits for your answer to Q-1', 'you', 'RUN-2', 'S2', 'needs',
      [['hold', 'RUN-2', 'waits for your answer to Q-1'], ['before', 'RUN-1', `done, ${NO_GIT}`], ['ask', null, 'the lane asks you Q-1 "which of the two layouts?"']], ['answer'])],
  ['16 parked on a question you answered', b => { done1(b); const q = b.question('x', 'which of the two layouts?'); b.park('x', 'waits for Q-1', { q, h: -1.5 }); b.answer(q, 'b'); },
    row('applying', 'Your ruling is being applied: you chose b on Q-1; parked by the controller until the next check-in applies it', 'the check-in', 'RUN-1', 'S1', 'parked', [['work', 'RUN-1', NO_GIT]])],
  ['17 done, the git facts older than the run\'s end', b => { b.lane('x'); const r1 = b.run('x', 'done', { h: -4.5, end: -(3 + 55 / 60) });
    b.git(-(3 + 58 / 60), { [r1]: { own: 1, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('idle', 'Idle: S1 done (RUN-1); not checked against git yet (git facts from 14:02, the run ended 14:05)', 'Norn (the next scan)', 'RUN-1', 'S1', 'waiting',
    [['work', 'RUN-1', 'not checked against git yet (git facts from 14:02, the run ended 14:05)']])],
  ['18 merged, then reverted on main; git ancestry still says merged', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 8); b.merged(d, 8); b.revert(d, 'abc1234def');
    b.git(-1, { [r1]: { own: 2, on_main: 'yes', how: 'PR merged', took: { pr: 8 }, reachable: null } }); },
  row('off-main', 'RUN-1 done (S1): PR #8 merged, then reverted on main (abc1234)', 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #8 merged, then reverted on main (abc1234)']])],
  ['19 a drop ruling on a stopped run with commits on its branch', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'tests red', branch: 'norn/b/x', h: -40 }); b.drop(r1, 'superseded by b/dash-store'); b.stages('x', []);
    b.git(-1, { [r1]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('finished', 'Finished: dropped - superseded by b/dash-store (kept on branch norn/b/x)', 'you', 'RUN-1', 'S1', 'old', [['work', 'RUN-1', 'dropped - superseded by b/dash-store (kept on branch norn/b/x)']], ['archive'])],
  ['20a a new lane, no run', b => b.lane('x', { h: -1 }),
    row('new', 'No run yet', 'the controller', null, null, 'waiting')],
  ['20b a lane its check-in made and dispatched nothing on', b => { const c = b.checkin(-2); b.lane('x', { h: -1.9, run: c }); },
    row('new', 'No run: its check-in dispatched nothing - archives at the next tick', 'Norn', null, null, 'waiting', [['rule', null, 'the lane archives at the next tick: its check-in dispatched nothing']])],
  ['20c a lane with no run for 8 h', b => b.lane('x', { h: -8.5 }),
    row('new', 'Idle: no run for 8 h - start it, park it or archive it', 'the controller', null, null, 'old')],
  ['21 landed, 6 uncommitted files in its worktree, no run uses it', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 3); b.merged(d, 3);
    b.git(-1, { [r1]: { own: 1, on_main: 'yes', how: 'PR merged', took: { pr: 3 }, reachable: null } }, { worktrees: [{ path: 'wt/x', dirty: 6 }] }); },
  row('off-main', 'S1 landed as PR #3 (RUN-1); 6 uncommitted files in wt/x, no run uses it', 'the controller', 'RUN-1', 'S1', 'stopped',
    [['delivery', 'RUN-1', 'landed as PR #3'], ['work', 'RUN-1', '6 uncommitted files in wt/x, no run uses it']])],
  ['22 a brand-new lane\'s queued run, a 2-item brief, empty notes', b => { b.lane('x', { h: -1 }); b.brief('x-S1', ['one', 'two']); b.notes('x', '', -0.6); const r1 = b.queue('x', { brief: 'briefs/x-S1.md' }); b.walk(r1, true); },
    row('starting', 'Queued: RUN-1 (stage S1), starts at the next fill', 'Norn', 'RUN-1', 'S1', 'waiting')],
  // MAIL-b-388 (the owner, 3 Dec, solve-shack view3d-wgpu-plan): S1-S3 landed as PR #75; S4 ended DONE today, its branch held by the controller
  // for checks, no PR yet. The row is S4's ("Done, not merged" and "shipped PR #75" at once was the bug); PR #75 is the stage before's fact
  ['23 S4 done and held for its checks after S1-S3 landed as PR #75', b => { b.lane('x'); const r1 = b.run('x', 'done', { stage: 'S3', h: -30 }); const d = b.dlv('x', r1, { h: -29 }); b.pr(d, 75, -28); b.merged(d, 75, -26);
    const r2 = b.run('x', 'done', { stage: 'S4', h: -3 }); b.done(d, r2, -2.4); b.claim('x', 'checks before the PR', 480, -2); },
  row('landing', 'RUN-2 done (S4): awaits its merge - held by the controller until 00:00Z (checks before the PR)', 'the controller', 'RUN-2', 'S4', 'land',
    [['delivery', 'RUN-2', 'awaits its merge'], ['hold', null, 'the lane is held by the controller until 00:00Z (checks before the PR)'], ['before', 'RUN-1', 'done, landed as PR #75']])],
  // DEC-b-224 (the owner, 3 Dec): a pause names who, how long, why and the follow-up
  ['24 a queued run behind a PAUSED file you set', b => { b.lane('x', { h: -3 }); const r1 = b.queue('x'); b.walk(r1, false, ['PAUSED queue (C:/s/PAUSED)']); b.pause('owner', 'release freeze'); },
    row('paused', 'Paused by you until you resume (norn resume): release freeze; then RUN-1 (stage S1) starts at a fill', 'you', 'RUN-1', 'S1', 'waiting',
      [['hold', null, 'the lane\'s queued run waits behind the PAUSED file (mode queue)']], ['resume'])],
];

// the plan's "never" column, as far as the reason, the facts and the acts can show it (the page's row joins in S2b)
const NEVER = { 1: [/stopped at/, /3 of 3/, /^(?!.*RUN-1).*(merged|PR #414)/], 2: [/queued/, /no runs/], 3: [/ready for archive/i, /finished/i, /archive/i, /waiting/i], 4: [/\blost\b/, /on no branch/],
  5: [/finished/i, /idle/i, /archive/i], '6a': [/off main/, /landed/, /archive/], '7a': [/shipped/], '7b': [/shipped/], 8: [/^Parked/], 9: [/shipped/, /RUN-2.*landed/], 10: [/^Parked/i], 11: [/^Queued/, /RUN-2.*\d of \d/],
  '12a': [/merged/, /approval/], '12b': [/merged/, /approval/], '13b': [/running/], '14a': [/exited/i], 15: [/Norn resumes/, /Parked/], 16: [/Waits for you/], 17: [/finished/i, /archive/i], 18: [/landed/, /finished/i],
  19: [/off main/], '20a': [/stopped/, /\d of \d/], '20b': [/stopped/, /\d of \d/], '20c': [/stopped/, /\d of \d/], 21: [/finished/i, /archive/i], 22: [/stopped at/, /\d of \d/] };
function checkRow(st, want, name) {
  assert.deepEqual({ ...Object.fromEntries(Object.keys(want).map(k => [k, st[k]])), facts: st.facts.map(({ key, run, words }) => ({ key, run, words })) }, want);
  for (const f of st.facts) {
    assert.ok(f.src && 'at' in f && 'stage' in f, `${f.key}: a fact carries its source and its time`);
    if (f.run === null) assert.match(f.words, /the lane/, `${f.key}: a fact with no run is the lane's and says so`);
    else if (f.run === st.run) assert.equal(factWords(f, st), f.words, `${f.key}: the subject's own fact needs no name`);
    else { assert.ok(['before', 'withdrawn'].includes(f.key) || isMergeStage(st.stage), `${f.key} of ${f.run}: another run's fact is a before / withdrawn fact`);
      assert.ok(factWords(f, st).includes(f.run), `${f.key}: another run's fact is printed with its run`); }
  }
  for (const re of NEVER[name.split(' ')[0]] ?? []) for (const l of [st.reason, ...st.facts.map(f => factWords(f, st)), ...st.acts]) assert.doesNotMatch(l, re, 'the plan\'s never column');
}
for (const [name, build, want, lane = 'x'] of SCENARIOS) test(`lane state ${name}`, () => checkRow(laneState(laneSnap(laneFixture(build).world, lane)), want, name));

test('the gates (2.5 rules 8-9): finished and its archive act need git read after the subject\'s end; as_of is the oldest source the state rests on', () => {
  const lane4 = git => b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 9); b.merged(d, 9); b.stages('x', []); if (git != null) b.git(git, { [r1]: { own: 3, on_main: 'gone', how: null, took: null, reachable: false } }); };
  const st = h => laneState(laneSnap(laneFixture(lane4(h)).world, 'x'));
  const ok = st(-5), stale = st(-9.8), unread = st(null);
  assert.deepEqual([ok.state, ok.acts, Date.parse(ok.as_of)], ['finished', ['archive'], NOW - 6 * H], 'the merge (6 h ago) is older than the scan (5 h ago)');
  assert.deepEqual([stale.state, stale.acts, stale.who], ['idle', [], 'Norn (the next scan)']);
  assert.equal(stale.reason, 'Idle: S1 landed as PR #9 (RUN-1); its worktree is not checked yet (git facts from 08:12, the run ended 08:30)');
  assert.deepEqual([unread.state, unread.acts], ['idle', []]); assert.match(unread.reason, /its worktree is not checked yet \(no git facts read\)$/);
  // every other ended run of the lane closed too: an older stopped stage with commits off main keeps the lane idle, named
  const open = laneState(laneSnap(laneFixture(b => { b.lane('x'); const r0 = b.run('x', 'stopped', { stage: 'S0', why: 'tests red', h: -20 }); const r1 = b.run('x', 'done'); b.stages('x', []);
    b.git(-5, { [r0]: { own: 2, on_main: 'no', how: null, took: null, reachable: true }, [r1]: { own: 1, on_main: 'yes', how: 'on main', took: null, reachable: true } }); }).world, 'x'));
  assert.deepEqual([open.state, open.acts], ['idle', []]); assert.match(open.reason, /RUN-1 \(S0\) is not closed: 2 commits not on main/);
  assert.ok(ok.valid_until && Date.parse(ok.valid_until) === NOW + 18 * H, 'Done today turns Old a day after the merge');
});

test('laneWorld reads the files once: the fixture\'s world from its state dir, an unread source null', () => {
  let r1, r2, brief;
  const fx = laneFixture(b => {
    b.lane('x'); r1 = b.run('x', 'done'); const d = b.dlv('x', r1); b.pr(d, 414); b.merged(d, 414);
    b.git(-5, { [r1]: { own: 1, on_main: 'yes', how: 'on main', took: null, reachable: true } }); b.pause('owner');
    brief = b.brief('x-s2', ['one', 'two']); r2 = b.run('x', null, { stage: 'S2', h: -0.3, brief });
  });
  const w = laneWorld(fx.state, { now: NOW });
  for (const k of ['items', 'dlvs', 'briefs', 'pause']) assert.deepEqual(w[k], fx.world[k], k);
  assert.deepEqual([w.git.at, w.git.runs, w.git.worktrees, w.git.branches], [fx.world.git.at, fx.world.git.runs, [], []]);
  assert.deepEqual([w.dlv_rows, w.queue, w.paths, w.probe], [null, null, null, null], 'the PR rows are GitHub\'s, the fill walk\'s rows are on no file, the tick wrote no paths or rules yet');
  assert.deepEqual(Object.keys(w.live), [r2], 'live: the running run only');
  assert.equal(w.live[r2].hb_age_ms, 0.3 * H, 'no .hb yet: its age runs from the start, as the sweep reads it');
  assert.deepEqual(w.roadmap, {}, 'no roadmap item: nothing left on any lane');
  assert.equal(laneState(laneSnap(w, 'x')).run, r2);
  // the roadmap's lanes are the caller's (the tree asks git): its derived items -> what is left per lane, another home's link under its full name
  assert.deepEqual(roadmapLeft([{ id: 'RM-1', links: ['lane:x'], status: 'building' }, { id: 'RM-2', links: ['lane:b/y', 'doc:z'], status: 'shipped' }, { id: 'RM-3', links: ['lane:a/x'], status: 'planned' }], 'b'), { x: ['RM-1'], y: [], 'a/x': ['RM-3'] });
});

// scenarios 4 and 6 again over a real repo and the real scan (branches.mjs refreshBranches), so their hand-written git facts cannot drift
// from what the scan writes. realLane(n, land, build): main c0, n commits on norn/b/x, land(repo, c0) rewrites or lands them, build(b, o)
// records the lane with o = the run's base and head; world.git = laneWorld's reading of the branches.json the scan wrote over those records
const GENV = { ...process.env, GIT_AUTHOR_NAME: 'ann', GIT_AUTHOR_EMAIL: 'a@t', GIT_COMMITTER_NAME: 'ann', GIT_COMMITTER_EMAIL: 'a@t', GIT_CONFIG_NOSYSTEM: '1' };
const g = (repo, ...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', env: GENV, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const commit = (repo, file, text, msg) => { fs.writeFileSync(path.join(repo, file), text); g(repo, 'add', file); g(repo, 'commit', '-q', '-m', msg); return g(repo, 'rev-parse', 'HEAD'); };
async function realLane(n, land, build) {
  const root = mkTmp('ls-real-'), repo = path.join(root, 'repo'); fs.mkdirSync(repo); g(repo, 'init', '-q', '-b', 'main'); g(repo, 'config', 'commit.gpgsign', 'false');
  const base = commit(repo, 'r.txt', 'root\n', 'root'); g(repo, 'checkout', '-q', '-b', 'norn/b/x');
  const head = Array.from({ length: n }, (_, i) => commit(repo, `x${i}.txt`, `x${i}\n`, `feat: x${i}`)).at(-1); land(repo, base);
  const fx = laneFixture(b => build(b, { data: { base }, head }));
  await refreshBranches({ name: 'p', root: repo, state: fx.state, file: path.join(root, 'project.json'), deliverables: { repo } }, { gh: null, now: NOW - 5 * H });   // after the run's end (NOW - 9.5 h)
  fx.world.git = laneWorld(fx.state, { now: NOW }).git; return fx;
}
const want = p => { const s = SCENARIOS.find(x => x[0].startsWith(p)); return [s[2], s[0]]; };

test('lane state 4 over a real repo and the real scan: the branch squashed before its PR merge, the old commits on no branch = gone', async () => {
  // squashed with one more line (no old patch-id matches), merged by a PR merge commit, the branch deleted as GitHub does
  const fx = await realLane(3, (repo, c0) => { g(repo, 'reset', '-q', '--soft', c0); fs.writeFileSync(path.join(repo, 'x0.txt'), 'x0\nmore\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'feat: x squashed');
    g(repo, 'checkout', '-q', 'main'); g(repo, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #9 from o/norn/b/x', 'norn/b/x'); g(repo, 'branch', '-q', '-D', 'norn/b/x'); },
  (b, o) => { b.lane('x'); const r1 = b.run('x', 'done', o); const d = b.dlv('x', r1); b.pr(d, 9); b.merged(d, 9); b.stages('x', []); });
  assert.deepEqual(fx.world.git.runs['RUN-1'], { own: 3, on_main: 'gone', how: null, took: null, reachable: false });
  checkRow(laneState(laneSnap(fx.world, 'x')), ...want('4 '));
});

test('lane state 6 over a real repo and the real scan: a stopped run\'s 2 commits cherry-picked onto main = patches on main (6a, 6b)', async () => {
  for (const [p, more] of [['6a', () => {}], ['6b', (b, r1) => { b.review(r1, ['DEC-b-9']); b.noRoadmap(); }]]) {
    const fx = await realLane(2, repo => { const hd = g(repo, 'rev-parse', 'HEAD'); g(repo, 'checkout', '-q', 'main'); commit(repo, 'm.txt', 'm\n', 'main moves'); g(repo, 'cherry-pick', `${hd}~1`, hd); },
      (b, o) => { b.lane('x'); more(b, b.run('x', 'stopped', { why: 'tests red', ...o })); });
    assert.deepEqual(fx.world.git.runs['RUN-1'], { own: 2, on_main: 'yes', how: 'patches on main', took: null, reachable: null }, p);
    checkRow(laneState(laneSnap(fx.world, 'x')), ...want(p));
  }
});
