// lane-state (RM-a-87, notes/lane-state/PLAN.md section 4): one table of lanes, each built across every store a lane row reads
// (tests/helpers/lane-fixture.mjs), and the whole row the owner must see. Each fix of the last two weeks came with a unit test of the one
// reader it patched on input built for that reader; none built one lane and checked the row, so a cell of an older run passed them all.
// Check 1: laneState(laneSnap(world, lane)) equals the row - state, reason, who, run, stage, group, facts (key, run, words) and acts.
// Check 2, on every scenario (2.3 rules 1-2): a fact names its run or is the lane's and says so; a fact of another run than the subject
// is a before / withdrawn fact (or the build's, under a merge subject) and factWords leads with that run. The NEVER words of the plan's
// table are checked on the reason, the facts and the acts here; the other surfaces join in S2a to S5.
// Check 3 (S2a), on every scenario: the Lanes row is that answer and nothing else - lanes.mjs laneRows carries laneState's own state,
// reason, who, group and acts (st), its line is stateLine's, its `said` every fact's words through factWords, and the page's row
// prints them in the lane's group. S2b: the row's fact cells are those facts - every fact line, the work cell with the mark of its
// tone, the PR track of the delivery fact - and the NEVER words are checked on the line, on every fact the row says and on every
// text the row's article prints (but the run strip and the buttons: each run's own word, the page's offers). The same over the real
// server: tests/dash-lanes.test.mjs.
// Check 4 (S3a, archive), on every scenario: the tick's act is that answer and nothing else (2.5 rule 9) - the real tickLanes over the
// fixture's own state dir archives the lane exactly when tickArchives says so of its state, and never without the archive act.
// Check 4 (S3b, claims and the to-do), on every scenario: the tick's claim release (tick.mjs claimFree) frees a lane as landed only
// where its state is idle or finished on a landing of its subject run - the list is written out, each verdict read - and the
// controller's to-do (mcp.mjs controllerTodo over todoLanes) lists the lane's parked record and its unreviewed runs exactly when the
// state says the controller or its check-in moves the lane next and the lane is not idle.
// Check 5 (S5), on every scenario: the other surfaces say that one state and one reason and nothing of their own - the Runs page's
// lane cell (the card of the lane's row), the strip's counts (the builders the routes call: dash/routes/lanes.mjs cardOf,
// laneCounts), STATUS.md's lane line and the digest's lane row over the fixture's own state dir.
// The routes themselves (/api/lanes, /api/lane, /api/agents and its live part, /api/strip) are asked of three lanes over one real
// server; a server per scenario would cost the file a minute. And the Runs row of a run stopped from outside says the intent of its
// stop as its lane line does, never a bare "killed" (CHECK-C2 section 3 item 8).
// reads: engine/lib/result.mjs, engine/lib/progress.mjs, engine/lib/deliverables.mjs
process.env.TZ = 'UTC';   // the lane's words say this PC's day and time (clock.mjs): pin the zone these expectations are written in
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { laneFixture, NOW, H, iso } from './helpers/lane-fixture.mjs';
import { laneSnap, laneState, lanesState, laneWorld, factWords, roadmapLeft, stateLine, tickArchives, archiveHeld, workOn } from '../engine/lib/lanestate.mjs';
import { tickLanes } from '../engine/lib/lifecycle.mjs';
import { claimFree } from '../engine/lib/tick.mjs';
import { controllerTodo, todoLanes } from '../engine/lib/mcp.mjs';
import { copyFile, loadState, laneName, record } from '../engine/lib/records.mjs';
import { refreshBranches } from '../engine/lib/branches.mjs';
import { runClosure } from '../engine/lib/closure.mjs';
import { isMergeStage } from '../engine/lib/usageguard.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { lanes as lanesPart } from '../engine/dash/pages/lanes.mjs';
import { esc, chip, laneCard } from '../engine/dash/cells.mjs';
import { runs as runsPart } from '../engine/dash/pages/runs.mjs';
import { proseLine } from '../engine/dash/prose.mjs';
import * as dash from '../engine/dash/routes/lanes.mjs';
import { createDashboard } from '../engine/dash/server.mjs';
import { buildStatus } from '../engine/lib/status.mjs';
import { digest } from '../engine/lib/digest.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { projectFile } from './helpers/dash-fixture.mjs';
import { readResult } from '../engine/lib/result.mjs';
import { noteAutoTry } from '../engine/lib/deliverables.mjs';
import { noteMqWhy } from '../engine/lib/mqwhy.mjs';
import { runProgress } from '../engine/lib/progress.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);
const CAP = 'cap: 3 claude workers running, budget cap=3', DONE3 = '# x S1\n\n## Checklist\n1. done - a\n2. done - b\n3. done - c\n';
// S4a: a run ended DONE through the real `norn done` - its spec names its brief, its notes and its stage (no worktree: the branch check
// has nothing to read), the command writes what the notes state of the brief's checklist into result.json, and the run's end keeps the
// count readResult reads back. The count is a function of those three texts alone, so a fixture built again (each check builds its own)
// takes the first spawn's answer: one spawn per text, not one per check. This run's own META_* would make `norn done` refuse another id
const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs'), counted = new Map();
const NORN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['META_RUN_ID', 'META_RUN_STATE', 'META_RESULT', 'META_RESULT_DIR'].includes(k)));
function doneByNorn(b, lane, { brief, items, notes, notes_h, stage = 'S1', h = -10 }) {
  const id = b.run(lane, null, { stage, brief: `briefs/${brief}.md`, h }), spec = { brief: b.brief(brief, items), notes: b.notes(lane, notes, notes_h), stage }, k = JSON.stringify([items, notes, stage]);
  if (!counted.has(k)) { fs.mkdirSync(path.join(b.state, 'runs'), { recursive: true }); fs.writeFileSync(path.join(b.state, 'runs', `${id}.spec.json`), JSON.stringify(spec));
    execFileSync(process.execPath, [NORN, 'done', '--run', id, '--state', b.state], { env: NORN_ENV, stdio: 'ignore', windowsHide: true }); counted.set(k, readResult(path.join(b.state, 'results', id), { run: id })?.stated); }
  b.end(id, 'done', h + 0.5, { stated: counted.get(k) }); return id;
}
// the 3 December lane: S1 landed as PR #414, its notes say 1-3 done (RUN-1's `norn done` counted them); S2 queued behind full slots
const dec3 = b => {
  b.lane('x'); const r1 = doneByNorn(b, 'x', { brief: 'x-S1', items: ['one', 'two', 'three'], notes: DONE3, notes_h: -9.5 }); const d = b.dlv('x', r1); b.pr(d, 414); b.merged(d, 414);
  b.brief('x-S2', ['one', 'two', 'three']);
  const r2 = b.queue('x', { stage: 'S2', brief: 'briefs/x-S2.md' }); b.walk(r2, false, [CAP]); b.stages('x', ['S2'], 'RM-1'); return r2;
};
const parked7 = b => { b.policy({ pr: { auto_merge: false } }); b.lane('x'); const r1 = b.run('x', 'done'); const d = b.dlv('x', r1); b.pr(d, 12); b.prRow(d, { auto: false }); b.park('x', 'wait for the design'); return d; };
const done1 = (b, o) => { b.lane('x'); return b.run('x', 'done', o); };
// lane-pr-wait: a DONE run's PR #12 open, GitHub auto-merge not on, not approved, with GitHub's answer (said: prRow's) under the project's pr policy
// the owner's answer on q, then the check-in's apply citing the decision it wrote -> the decision's id (the 5 Dec acts on Q-b-135 / 136)
const rule = (b, q, choice, h) => { b.answer(q, choice, h); const at = { views: false, now: () => new Date(NOW + (h + 0.01) * H) };
  const dec = record(b.state, { kind: 'decision', ev: 'create', by: 'checkin', data: { lane: 'x', question: q, choice, why: `the owner chose ${choice}` } }, at).id;
  record(b.state, { kind: 'question', ev: 'apply', id: q, by: 'checkin', data: { refs: [dec] } }, at); return dec; };
const prWait = (b, said, pr = null) => { if (pr) b.policy({ pr }); const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 12); b.prRow(d, said); return d; };
// Norn's auto-merge ask GitHub refused, as merge-land stores it (deliverables.mjs AUTO_FILE, noteAutoTry)
const FAILED12 = 'required check tests concluded FAILURE: not merged', CLEAN = 'Pull request is in clean status', NOT_ALLOWED = 'Auto merge is not allowed for this repository', AGAIN12 = `PR #12 open: GitHub refused the merge (${CLEAN}), Norn asks again within the hour`, DRAFT12 = 'PR #12 is a draft: Norn merges it once it is marked ready';
const refuseAuto = (b, n, why = CLEAN) => noteAutoTry(b.state, `https://github.com/o/r/pull/${n}`, { head: null, on: false, why, merge_state: null, at: iso(-0.2) });
// look-pr S4b: Norn's auto-merge held for the look verdict, as mergeland.mjs holdAutoMerge stores it (held: true, the hold's why) - GitHub never asked
const LOOK_HOLD = 'RM-2 look: no look verdict newer than its head', HELD12 = `PR #12 open: auto-merge held (${LOOK_HOLD})`;
const holdAuto = (b, n) => noteAutoTry(b.state, `https://github.com/o/r/pull/${n}`, { head: null, on: false, held: true, why: LOOK_HOLD, at: iso(-0.2) });
const RED12 = 'PR #12: checks red, the controller queues its fix run';
const REFUSED1 = 'its merge is refused by the controller until a newer done commit is accepted: the empty file is not handled';
const HELD_UP = '2 commits on norn/b/x not pushed because of 1 uncommitted file in wt/x';
const NO_COMMIT = { own: 0, on_main: 'none', how: null, took: null, reachable: true };
const CONFLICT1 = 'merge conflict at abc1234: merging norn/b/x abc1234 into main conflicts in CHANGELOG.md', UNPUSHED1 = 'not pushed at abc1234: the tick\'s path to main pushes it, or the lane\'s line says why not',
  AFTER2 = 'lands after DLV-2 (lane y): CHANGELOG.md - their tips conflict (git merge-tree): the automatic after of its DONE', AFTER3 = AFTER2.split('DLV-2 (lane y)').join('DLV-3 (lane z)');
const SLOP1 = `slop BLOCK at abc1234: 8 open slop BLOCK finding(s) at abc1234 - fix them or waive each: ${'K25 a.py:1 a suppression with no reason on it; '.repeat(8)}no run is queued for it`;
const landed418 = b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 418); b.merged(d, 418); b.stages('x', []); b.git(-5, {}); };
// 65: a stage done and its PR #352 open, a second run (how) that only brings it to main, then the merge -> that run
const carried = (b, stage, how) => { b.lane('x'); const d = b.dlv('x', b.run('x', 'done', { stage, h: -10 })); b.pr(d, 352, -8); const r2 = b.run('x', 'done', { stage: how, h: -5 }); b.done(d, r2, -4.4); b.merged(d, 352, -3); return r2; };
// 33c: S1 landed as PR #4, S2 stopped at commit head (it started at c1), and a merge run that opened PR #5 -> the stopped run
const stopThenMerge = (b, head) => { b.lane('x'); const d = b.dlv('x', b.run('x', 'done', { h: -40 }), { h: -39.4 }); b.pr(d, 4, -39); b.merged(d, 4, -38);
  const r2 = b.run('x', 'stopped', { stage: 'S2', why: 'culprit not named', h: -5, data: { base: 'c1' }, head }); b.pr(d, 5, -3.6, b.run('x', 'done', { stage: 'MERGE', h: -4, end: -3.5 })); b.prRow(d, { checks: 'pending' }); return r2; };
// 64: lane y's S1 done with a deliverable, and lane x's S2 queued behind it with the walk's one term
const took7 = (pr, h = -0.1) => ({ own: 2, on_main: 'yes', how: 'on main', took: { sha: '1234567890abcdef', at: iso(h), pr } });
const bothIn7 = (b, scan) => { const r1 = done1(b), d = b.dlv('x', r1), r2 = b.run('x', 'done', { stage: 'S2', h: -3 }); b.done(d, r2, -2.4); b.pr(d, 7, -2); b.prRow(d, { checks: 'pending' }); b.git(-0.05, scan(r1)); };
const doneY = b => { b.lane('y'); return b.dlv('y', b.run('y', 'done')); }, waitsY = (b, term) => { b.lane('x'); b.walk(b.queue('x', { stage: 'S2' }), false, [term]); };
// 57: a done build whose queued merge the walk holds by one term
const mergeHeld = (b, term) => { b.dlv('x', done1(b)); b.walk(b.queue('x', { stage: 'MERGE' }), false, [term]); };
const MERGE_HELD = (why, who) => row('landing', `RUN-1 done (S1); its merge RUN-2 is queued, ${why}`, who, 'RUN-2', 'MERGE', 'land', [['delivery', 'RUN-1', 'awaits its merge'], ['hold', 'RUN-2', why]]);
const HELD64 = (why, who) => row('held', `Queued: RUN-2 (stage S2), ${why}`, who, 'RUN-2', 'S2', 'waiting', [['hold', 'RUN-2', why]]);
// facts as [key, run, words]: the words are the fact's own (factWords adds another run's name)
// a run that exited on auth (class login | vendor) and the launcher's re-queue of it -> the queued run
const authRequeue = (b, cls) => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.end(r1, 'auth', -0.5, { exit: 1, auth_class: cls }); return b.queue('x', { data: { requeue_of: r1 }, h: -0.4 }); };
const row = (state, reason, who, run, stage, group, facts = [], acts = []) => ({ state, reason, who, run, stage, group, facts: facts.map(([key, of, words]) => ({ key, run: of, words })), acts });
const APPROVE12 = row('waits-you', 'Waits for you: approve PR #12 (RUN-1, S1)', 'you', 'RUN-1', 'S1', 'needs', [['delivery', 'RUN-1', 'PR #12 open, awaits your approval']]);
const DIRTY6 = '6 uncommitted files in wt/x (a.rs, b.rs, c.rs, ...) at the 17:00Z scan, no run uses it';
const NO_GIT = 'not checked against git yet (no git facts read)', OFF = '2 commits not on main: no pull request, no run - open a pull request, or drop them';
// the tick's rule (the rule fact lifecycle.mjs tickLanes acts on): a finished lane archives 7 days after its run's end, whatever became of its work; a check-in's orphan at the next tick
const ARCHIVES = ['rule', null, 'the lane archives at the next tick'], IN = (n, day) => ['rule', null, `the lane archives in ${n} days (${day} Dec)`], IN7 = IN(7, 10);
const SAYS_PARKED = ['record', null, 'the lane record says parked by the controller: wait for the design'];
// C1's faults (CHECK-C1.md section 7): a run the controller paused, with its why
const SLOT = 'free a slot for lane y', paused1 = b => { b.lane('x'); const r1 = b.run('x', null, { h: -0.4 }); b.pauseRun(r1, SLOT, -0.3); return r1; };
// scenario 28 (dash-speed): S5 = RUN-1 stopped, RUN-2 handoff, RUN-3 its resume stopped, RUN-6 queued (round 3); S13 = RUN-4 stopped by
// Norn (claim taken over, the sweep's crash end), RUN-5 a queue entry filled by RUN-7, RUN-7 running. The ids interleave the stages
const chain28 = b => { b.lane('x', { h: -12 }); b.run('x', 'stopped', { stage: 'S5', why: 'tests red', h: -11, end: -10.5 }); const r2 = b.run('x', 'handoff', { stage: 'S5', h: -10, end: -9.5 });
  const r3 = b.run('x', 'stopped', { stage: 'S5', resume_of: r2, why: 'tests red', h: -9.4, end: -9 }); b.resume(r2, r3, -9.4);
  const r4 = b.run('x', null, { stage: 'S13', h: -8 }); b.lost(r4, `claim taken over on ${iso(-7.5)}`, -7.49); b.end(r4, 'crash', -7.1, { exit: null, outcome_source: 'sweep', why: 'lost: claim taken over' });
  const q = b.queue('x', { stage: 'S13', h: -7 }); b.queue('x', { stage: 'S5', h: -6 }); const r7 = b.run('x', null, { stage: 'S13', data: { from_queue: q }, h: -0.5 }); b.fill(q, r7, -0.5); b.live(r7, { hb_age_ms: 5000 }); };
// scenario 29 (context-breakdown): the lane's first run ends handoff, its resume runs
// S4b (CHECK-C2.md section 3): RUN-1 of lane x, started an hour ago and stopped by the controller half an hour ago with the intent
// intentOf() builds (it may first make the run the intent names: other); scan = branches.json read at 17:48Z, after the stop
const other = (b, stage) => { b.lane('y'); return b.run('y', null, { h: -0.8, ...(stage === 'audit' ? { stage: null, data: { kind: 'audit' } } : { stage }) }); };
const kill1 = (b, intentOf, o = {}) => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.kill(r1, intentOf(), o); return r1; };
const scan = (b, runs, wt = { path: 'wt/x', dirty: 0 }) => b.git(-0.2, Object.fromEntries(Object.entries(runs).map(([r, [own, on_main]]) => [r, { own, on_main, how: null, took: null, reachable: null }])), { worktrees: [wt] });
const NOTHING = 'stopped before it did anything; nothing lost', DIRTY2 = 'it made no commit; 2 uncommitted files in wt/x (src/a.rs, src/b.rs) at the 17:48Z scan', DIRTY1 = 'it made no commit; 1 uncommitted file in wt/x (NOTES.md) at the 17:48Z scan';
const sappers = (b, wt) => { b.lane('x'); const r1 = b.run('x', 'handoff', { stage: 'A1r', h: -3, end: -2 }), au = other(b, 'audit'), r3 = b.run('x', null, { stage: 'A1r', resume_of: r1, data: { resumes: 1 }, h: -1 });
  b.resume(r1, r3, -1); b.kill(r3, { kind: 'paused', run: au }, { why: 'the Fable audit goes first', h: -0.995 }); scan(b, { [r1]: [3, 'no'], [r3]: [0, 'none'] }, wt); };
const first29 = b => { b.lane('x', { h: -3 }); const r1 = b.run('x', 'handoff', { h: -2, end: -1.5 }); const r2 = b.run('x', null, { resume_of: r1, data: { resumes: 1 }, h: -1.4 }); b.resume(r1, r2, -1.4); b.live(r2, { hb_age_ms: 5000 }); };

const PARKED45 = 'S1 is a report only; the pings (S2 and S3) go back to the owner after a week of its readings, which is about 13 December.\nUntil then nothing starts';

export const SCENARIOS = [
  ['1 the 3 December lane: S2 queued behind the slots, S1 landed', dec3,
    row('held', 'Queued: RUN-2 (stage S2), waits for a free slot', 'Norn', 'RUN-2', 'S2', 'waiting', [['hold', 'RUN-2', 'waits for a free slot'], ['before', 'RUN-1', 'done, landed as PR #414']])],
  ['2 the same lane after RUN-2 is withdrawn (ci-fix today)', b => { const r2 = dec3(b); b.withdraw(r2, 'fixed by #424'); },
    row('idle', 'Awaiting queue assignment by the controller: stage S2 of RM-1; S1 landed as PR #414 (RUN-1)', 'the controller', 'RUN-1', 'S1', 'waiting',
      [['progress', 'RUN-1', '3 of 3'], ['delivery', 'RUN-1', 'landed as PR #414'], ['withdrawn', 'RUN-2', 'for good - fixed by #424']])],
  ['3 another home\'s lane never run here', b => b.awayLane('x', 'a'),
    row('away', 'At home a: no run of it known here', 'home a', null, null, 'away'), 'a/x'],
  ['3b the same, a run of it ended there', b => { b.awayLane('x', 'a'); b.awayRun('x', 'a', 'done'); },
    row('away', 'At home a: its newest run there, RUN-1 (S1), ended done on 3 Dec', 'home a', null, null, 'away'), 'a/x'],
  ['3c the same, it handed off', b => { b.awayLane('x', 'a'); b.awayRun('x', 'a', 'handoff'); },
    row('away', 'At home a: its newest run there, RUN-1 (S1), handed off on 3 Dec', 'home a', null, null, 'away'), 'a/x'],
  ['4 a rewritten branch: PR #9 merged after the done, git says no branch', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 9); b.merged(d, 9);
    b.git(-5, { [r1]: { own: 3, on_main: 'gone', how: null, took: null, reachable: false } }); b.stages('x', []); },
  row('finished', 'Finished: S1 landed as PR #9 (RUN-1; its branch was rewritten before the merge)', 'Norn', 'RUN-1', 'S1', 'today',
    [['delivery', 'RUN-1', 'landed as PR #9 (its branch was rewritten before the merge)'], IN7], ['archive'])],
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
    row('parked', 'Parked by the controller: wait for the design', 'the controller', 'RUN-1', 'S1', 'parked', [['delivery', 'RUN-1', 'PR #12 open, awaits your approval']])],
  ['7b the same while the Inbox holds the approval', b => { const d = parked7(b); b.needs('x', [d]); },
    row('parked', 'Parked by the controller: wait for the design', 'the controller', 'RUN-1', 'S1', 'needs', [['delivery', 'RUN-1', 'PR #12 open, awaits your approval']])],
  ['8 the same lane once PR #12 merged', b => { const d = parked7(b); b.merged(d, 12, -0.5); b.stages('x', []); b.git(-0.4, {}); },
    row('finished', 'Finished: S1 landed as PR #12 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed as PR #12'], IN7, SAYS_PARKED], ['archive'])],
  ['9 a reused lane between stages (claim-orphan)', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 5); b.merged(d, 5);
    const r2 = b.run('x', 'stopped', { stage: 'S2', why: 'out of budget', h: -3 }); b.git(-1, { [r2]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('off-main', `RUN-2 stopped: out of budget; ${OFF}`, 'the controller', 'RUN-2', 'S2', 'stopped', [['work', 'RUN-2', OFF], ['before', 'RUN-1', 'done, landed as PR #5']], ['open-pr'])],
  ['10 the lane record says parked, a run is running', b => { done1(b); b.run('x', 'stopped', { why: 'tests red', h: -5 }); const r3 = b.run('x', null, { stage: 'S2', h: -0.3 });
    b.park('x', 'wait for the design', { h: -0.2 }); b.live(r3, { hb_age_ms: 5000 }); },
  row('running', 'RUN-3 running stage S2 (claude opus high)', 'nobody', 'RUN-3', 'S2', 'running', [['before', 'RUN-2', `stopped: tests red; ${NO_GIT}`], SAYS_PARKED])],
  ['11 a queued merge after a done build, 3 of 3 stated', b => { b.lane('x'); doneByNorn(b, 'x', { brief: 'x-S1', items: ['one', 'two', 'three'], notes: DONE3, notes_h: -9.6 }); b.queue('x', { stage: 'MERGE' }); },
    row('landing', 'RUN-1 done (S1); its merge RUN-2 is queued', 'Norn', 'RUN-2', 'MERGE', 'land', [['progress', 'RUN-1', '3 of 3']])],
  ['12a done, PR open with auto-merge', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); b.prRow(d, { auto: true }); },
    row('landing', 'RUN-1 done (S1): PR #7 merges when its checks pass', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7 merges when its checks pass']])],
  // S6: no answer read - it may wait for you or merge by itself, so no one is named to move it (C3 section 3: "Norn resumes it by itself")
  ['12b the same with no GitHub answer yet', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); },
    row('landing', 'RUN-1 done (S1): PR #7: state not read from GitHub yet', 'unknown', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7: state not read from GitHub yet']])],
  // the next stage ends while the lane's PR is still open: that PR takes its commits along, and "awaits its merge" is not all Norn knows
  ['12c the next stage done while PR #7 is open', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); const r2 = b.run('x', 'done', { stage: 'S2', h: -3 }); b.done(d, r2, -2.4); b.prRow(d, { checks: 'pending' }); },
    row('landing', 'RUN-2 done (S2): PR #7: checks running, merges when they pass', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'PR #7: checks running, merges when they pass'], ['before', 'RUN-1', 'done, PR #7: checks running, merges when they pass']])],
  ['12d PR #7 opened by the run before its own done', b => { b.lane('x'); const r1 = b.run('x', 'done', { h: -3 }); const d = b.dlv('x', r1, { h: -2.9 }); b.pr(d, 7, -2.6); b.done(d, r1, -2.4); b.prRow(d, { checks: 'green' }); },
    row('landing', 'RUN-1 done (S1): PR #7: checks green, Norn merges it on its next tick', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7: checks green, Norn merges it on its next tick']])],
  // the latch is for the newest DONE alone: no event names a merge that came once the next stage had ended, GitHub's kept answer does (deliverables.mjs prRows late)
  ['12o PR #7 merged once the next stage had ended, PR #8 open', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); const r2 = b.run('x', 'done', { stage: 'S2', h: -3 }); b.done(d, r2, -2.4); b.prRow(d, { state: 'merged', merged: -2.3 }); b.pr(d, 8, -2); b.prRow(d, { checks: 'pending' }); },
    row('landing', 'RUN-2 done (S2): PR #8: checks running, merges when they pass', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'PR #8: checks running, merges when they pass'], ['before', 'RUN-1', 'done, landed as PR #7']])],
  // the scan then names the PR that took S1's commits: "S1 done, PR #978 merges when its checks pass" stood for 44 min after PR #977 had brought them to main (17 December)
  // the scan saw PR #7 merged before the records did, and names it for one stage only. It took the other along, unless that one's commits are not on main
  ['12o3 both stages in PR #7, its merge seen by the scan alone', b => bothIn7(b, r1 => ({ [r1]: took7(null), 'RUN-2': took7(7) })),
    row('finished', 'Finished: S2 landed as PR #7 (RUN-2)', 'Norn', 'RUN-2', 'S2', 'today', [['delivery', 'RUN-2', 'landed as PR #7'], IN7, ['before', 'RUN-1', 'done, landed as PR #7']], ['archive'])],
  ['12o4 the same, but the scan finds the commits of S2 off main', b => bothIn7(b, r1 => ({ [r1]: took7(7), 'RUN-2': { own: 1, on_main: 'no' } })),
    row('landing', 'RUN-2 done (S2): PR #7: checks running, merges when they pass', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'PR #7: checks running, merges when they pass'], ['before', 'RUN-1', 'done, landed as PR #7']])],
  // a standing lane's stage that ended after that merge made no commit: PR #7 brought nothing of it, and a squash merge has no time to compare with
  ['12o5 PR #7 merged before S2 ended without a commit', b => bothIn7(b, r1 => ({ [r1]: took7(7, -2.6), 'RUN-2': NO_COMMIT })),
    row('landing', 'RUN-2 done (S2): PR #7: checks running, merges when they pass', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'PR #7: checks running, merges when they pass'], ['before', 'RUN-1', 'done, landed as PR #7']])],
  ['12o6 the same, PR #7 squashed', b => bothIn7(b, r1 => ({ [r1]: { ...took7(7), how: 'PR merged', took: { sha: null, at: null, pr: 7 } }, 'RUN-2': NO_COMMIT })),
    row('landing', 'RUN-2 done (S2): PR #7: checks running, merges when they pass', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'PR #7: checks running, merges when they pass'], ['before', 'RUN-1', 'done, landed as PR #7']])],
  ['12o7 both stages in PR #7, squashed, seen by the scan alone: it finds no commit of S1 on main', b => bothIn7(b, r1 => ({ [r1]: { own: 2, on_main: 'no', how: null, took: null, reachable: true }, 'RUN-2': { ...took7(7), how: 'PR merged', took: { sha: null, at: null, pr: 7 } } })),
    row('finished', 'Finished: S2 landed as PR #7 (RUN-2)', 'Norn', 'RUN-2', 'S2', 'today', [['delivery', 'RUN-2', 'landed as PR #7'], IN7, ['before', 'RUN-1', 'done, landed as PR #7']])],   // no Archive yet: the time of that merge is not known
  ['12o2 the same once git has named PR #7 for S1', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); const r2 = b.run('x', 'done', { stage: 'S2', h: -3 }); b.done(d, r2, -2.4); b.prRow(d, { state: 'merged', merged: -2.3 }); b.pr(d, 8, -2); b.prRow(d, { checks: 'pending' });
    b.git(-0.2, { [r1]: { own: 2, on_main: 'yes', how: 'PR merged', took: { pr: 7, at: iso(-2.3) }, reachable: true }, [r2]: { own: 1, on_main: 'no', how: null, took: null, reachable: true } }); },
    row('landing', 'RUN-2 done (S2): PR #8: checks running, merges when they pass', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'PR #8: checks running, merges when they pass'], ['before', 'RUN-1', 'done, landed as PR #7']])],
  // DLV-b-107 (27 November): a merge latched from git that was none; the owner ruled it still open, and the lane read "landed" for 7.8 h more
  ['12p a latched merge the owner ruled still open, PR #7 green', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.mergedGit(d, 'fedcba9'); b.stillOpen(d); b.pr(d, 7, -2); b.prRow(d, { checks: 'green' }); },
    row('landing', 'RUN-1 done (S1): PR #7: checks green, Norn merges it on its next tick', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7: checks green, Norn merges it on its next tick']])],
  ['12e PR #7 closed on GitHub without a merge', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); b.prRow(d, { state: 'closed' }); },
    row('landing', 'RUN-1 done (S1): PR #7 closed without a merge: reopen, park or drop it', 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7 closed without a merge: reopen, park or drop it']])],
  // parked by hand: nothing merges it until it is unparked, so it does not "await its merge" and Norn does not move it
  ['12f done, its deliverable parked before a PR', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.parkDlv(d, 'my own check first'); },
    row('landing', 'RUN-1 done (S1): its merge is parked by the controller until it is unparked: my own check first', 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'its merge is parked by the controller until it is unparked: my own check first']])],
  ['12g the same with PR #7 open, parked by the owner', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); b.prRow(d, { auto: true }); b.parkDlv(d, 'not before the demo', -3, 'owner'); },
    row('landing', 'RUN-1 done (S1): PR #7 is parked by you until it is unparked: not before the demo', 'you', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7 is parked by you until it is unparked: not before the demo']])],
  ['12h unparked again', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.parkDlv(d, 'my own check first'); b.unparkDlv(d); },
    row('landing', 'RUN-1 done (S1): awaits its merge', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'awaits its merge']])],
  // 22 December: a refusal holds the merge until a newer done commit is accepted (dlvmerge.mjs verdictOf), and Norn moves nothing meanwhile
  ['12i done, its merge refused by the controller', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.refuseDlv(d, 'the empty file is not handled'); },
    row('landing', `RUN-1 done (S1): ${REFUSED1}`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', REFUSED1]])],
  ['12j the same with PR #7 green', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); b.prRow(d, { checks: 'green' }); b.refuseDlv(d, 'the empty file is not handled'); },
    row('landing', `RUN-1 done (S1): ${REFUSED1.replace('its merge', 'PR #7')}`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', REFUSED1.replace('its merge', 'PR #7')]])],
  ['12k a newer commit done and accepted', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.refuseDlv(d, 'the empty file is not handled'); const r2 = b.run('x', 'done', { h: -2.5 }); b.done(d, r2, -1.9, 'd'.repeat(40)); b.acceptDlv(d, 'd'.repeat(40)); },
    row('landing', 'RUN-2 done (S1): awaits its merge', 'Norn', 'RUN-2', 'S1', 'land', [['delivery', 'RUN-2', 'awaits its merge']])],
  // ---- the tick's last look found its branch not on the way to main: "awaits its merge - Norn merges it by itself" stood for 48 min over a branch Norn never pushed, one stray notes file
  // beside it, until a run removed the file (21 December)
  ['12q S1 and S2 done, a file nobody committed beside their commits', b => { const d = b.dlv('x', done1(b)), r2 = b.run('x', 'done', { stage: 'S2', h: -1 }); b.done(d, r2, -0.45); b.path('x', r2, 'at_risk', HELD_UP); },
    row('landing', `RUN-2 done (S2): its merge is held up: ${HELD_UP}`, 'the controller', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', `its merge is held up: ${HELD_UP}`], ['before', 'RUN-1', 'done, awaits its merge']])],
  ['12r done, its push refused: the tick tries again', b => { const r1 = done1(b); b.dlv('x', r1); b.path('x', r1, 'at_risk', '2 commits on norn/b/x not pushed because the push was refused', { again: true }); },
    row('landing', 'RUN-1 done (S1): its merge is held up: 2 commits on norn/b/x not pushed because the push was refused; Norn tries again at its next tick', 'Norn', 'RUN-1', 'S1', 'land',
      [['delivery', 'RUN-1', 'its merge is held up: 2 commits on norn/b/x not pushed because the push was refused; Norn tries again at its next tick']])],
  ['12s its merge queued since that look', b => { const r1 = done1(b); b.dlv('x', r1); b.path('x', r1, 'at_risk', HELD_UP, { h: -1 }); b.queue('x', { stage: 'MERGE' }); },
    row('landing', 'RUN-1 done (S1); its merge RUN-2 is queued', 'Norn', 'RUN-2', 'MERGE', 'land', [['delivery', 'RUN-1', 'awaits its merge']])],
  // ---- the merge queue judged the work and left it (mqwhy.mjs): its why, as the Deliverables row says it, and who clears that. "awaits its merge - Norn merges it by itself" stood for 656 min
  // over a conflict no run was queued for (2 December)
  ['12t done, the merge queue met a conflict and queued nothing', b => { b.skip(b.dlv('x', done1(b)), 'conflict', `${CONFLICT1}; no run is queued for it`); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${CONFLICT1}; no run is queued for it`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', `its merge is held up: ${CONFLICT1}; no run is queued for it`]])],
  // its branch not pushed at that look: the same tick pushes it a moment later, and holds nothing up. "held up: not pushed" stood on after the push, 26 h in all in December, up to 43 min
  // at a time; a push that cannot go is said by the tick's own look (12q, 12r)
  ['12u done, its branch not pushed yet', b => { b.skip(b.dlv('x', done1(b)), 'unpushed', UNPUSHED1); }, row('landing', 'RUN-1 done (S1): awaits its merge', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'awaits its merge']])],
  // somebody took the lane after that look (norn lane claim): Norn merges nothing under the hold, and its holder moves it - "Norn merges it by itself" stood there, or the controller under your hold
  ...[['12u2', 'other merges were at work', 'busy', 'the 4 merge slot(s) are busy'], ['12u3', 'it lands after other work', 'after', AFTER2]].map(([id, what, kind, why]) =>
    [`${id} ${what} at that look, the lane held since`, b => { b.skip(b.dlv('x', done1(b)), kind, why); b.claim('x', 'my own look', 480, -2); },
      row('landing', 'RUN-1 done (S1): awaits its merge - held by the controller until 00:00Z (my own look)', 'the controller', 'RUN-1', 'S1', 'land',
        [['delivery', 'RUN-1', 'awaits its merge'], ['hold', null, 'the lane is held by the controller until 00:00Z (my own look)']])]),
  // the holder accepted the work: Norn lands it under the hold (landing.mjs). A landing that failed there keeps its words, and the holder moves it
  ['12u4 a conflict at that look, the lane held since', b => { b.skip(b.dlv('x', done1(b)), 'conflict', `${CONFLICT1}; no run is queued for it`); b.claim('x', 'my own look', 480, -2); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${CONFLICT1}; no run is queued for it - the lane is held by the controller until 00:00Z (my own look)`, 'the controller', 'RUN-1', 'S1', 'land',
      [['delivery', 'RUN-1', `its merge is held up: ${CONFLICT1}; no run is queued for it`], ['hold', null, 'the lane is held by the controller until 00:00Z (my own look)']])],
  ['12u7 the lane held, its work accepted by the holder', b => { const d = b.dlv('x', done1(b)); b.done(d, 'RUN-1', -8.9, 'd'.repeat(40)); b.claim('x', 'my own look', 480, -2); b.acceptDlv(d, 'd'.repeat(40)); },
    row('landing', 'RUN-1 done (S1): awaits its merge - the lane is held by the controller until 00:00Z (my own look)', 'Norn', 'RUN-1', 'S1', 'land',
      [['delivery', 'RUN-1', 'awaits its merge'], ['hold', null, 'the lane is held by the controller until 00:00Z (my own look)']])],
  // it lands after another lane's work: whoever clears that work's way moves this one too ("Norn merges it by itself" stood over a conflict there that waited for the controller, 16 December)
  ['12u5 it lands after work that nothing holds up', b => { b.skip(b.dlv('x', done1(b)), 'after', AFTER2); b.lane('y'); b.dlv('y', b.run('y', 'done')); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${AFTER2}`, 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', `its merge is held up: ${AFTER2}`]])],
  ['12u6 it lands after work whose merge met a conflict', b => { b.skip(b.dlv('x', done1(b)), 'after', AFTER2); b.lane('y'); b.skip(b.dlv('y', b.run('y', 'done')), 'conflict', `${CONFLICT1}; no run is queued for it`); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${AFTER2}; DLV-2: its merge is held up: ${CONFLICT1}; no run is queued for it`, 'the controller', 'RUN-1', 'S1', 'land',
      [['delivery', 'RUN-1', `its merge is held up: ${AFTER2}; DLV-2: its merge is held up: ${CONFLICT1}; no run is queued for it`]])],
  ['12u8 it lands after work that has landed since that look', b => { b.skip(b.dlv('x', done1(b)), 'after', AFTER2); b.lane('y'); b.mergedGit(b.dlv('y', b.run('y', 'done')), 'fedcba9', -0.2); },
    row('landing', 'RUN-1 done (S1): awaits its merge', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'awaits its merge']])],
  // each step of a chain says what the next one waits for: "Norn starts it by itself" stood for 32 min on two lanes over a conflict two steps on that waited for the controller (16 December)
  ['12u9 it lands after work that lands after a conflict', b => { b.skip(b.dlv('x', done1(b)), 'after', AFTER2); b.lane('y'); b.skip(b.dlv('y', b.run('y', 'done')), 'after', AFTER3); b.lane('z'); b.skip(b.dlv('z', b.run('z', 'done')), 'conflict', `${CONFLICT1}; no run is queued for it`); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${AFTER2}; DLV-2: its merge is held up: ${AFTER3}; DLV-3: its merge is held up: ${CONFLICT1}; no run is queued for it`, 'the controller', 'RUN-1', 'S1', 'land',
      [['delivery', 'RUN-1', `its merge is held up: ${AFTER2}; DLV-2: its merge is held up: ${AFTER3}; DLV-3: its merge is held up: ${CONFLICT1}; no run is queued for it`]])],
  ['12u10 a ring: that work lands after this one', b => { b.skip(b.dlv('x', done1(b)), 'after', AFTER2); b.lane('y'); b.skip(b.dlv('y', b.run('y', 'done')), 'after', AFTER3.split('DLV-3 (lane z)').join('DLV-1 (lane x)')); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${AFTER2}`, 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', `its merge is held up: ${AFTER2}`]])],
  // the queue looks at what work lands after before it looks at the holder's accept (mergeq.mjs verdictHold, afterHold): that work is in the way of accepted work too
  ['12u11 the lane held and its work accepted, it lands after work on a lane its holder has not let go', b => { const d = b.dlv('x', done1(b)); b.done(d, 'RUN-1', -8.9, 'd'.repeat(40)); b.claim('x', 'my own look', 480, -2); b.acceptDlv(d, 'd'.repeat(40)); b.skip(d, 'after', AFTER2); doneY(b); b.claim('y', 'my own look', 480, -2); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${AFTER2}; DLV-2: its lane is held by the controller until 00:00Z - the lane is held by the controller until 00:00Z (my own look)`, 'the controller', 'RUN-1', 'S1', 'land',
      [['delivery', 'RUN-1', `its merge is held up: ${AFTER2}; DLV-2: its lane is held by the controller until 00:00Z`], ['hold', null, 'the lane is held by the controller until 00:00Z (my own look)']])],
  ['12v the conflict\'s MERGE queued', b => { b.skip(b.dlv('x', done1(b)), 'conflict', `${CONFLICT1}; its MERGE RUN-2 is queued`); b.queue('x', { stage: 'MERGE' }); },
    row('landing', 'RUN-1 done (S1); its merge RUN-2 is queued', 'Norn', 'RUN-2', 'MERGE', 'land', [['delivery', 'RUN-1', `its merge is held up: ${CONFLICT1}; its MERGE RUN-2 is queued`]])],
  ['12w a newer commit done since that look', b => { const d = b.dlv('x', done1(b)); b.skip(d, 'conflict', `${CONFLICT1}; no run is queued for it`, -3); b.done(d, b.run('x', 'done', { h: -1 }), -0.45); },
    row('landing', 'RUN-2 done (S1): awaits its merge', 'Norn', 'RUN-2', 'S1', 'land', [['delivery', 'RUN-2', 'awaits its merge']])],
  ['12z the queue\'s word is a list of slop findings', b => { b.skip(b.dlv('x', done1(b)), 'slop', SLOP1); },
    row('landing', `RUN-1 done (S1): its merge is held up: ${SLOP1.slice(0, 297)}...`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', `its merge is held up: ${SLOP1.slice(0, 297)}...`]])],
  // a hold on the lane is said from its record, which knows when it ends
  ['12x that look met a hold that is over', b => { b.skip(b.dlv('x', done1(b)), 'held', 'lane x is held by the controller until 17:55Z (it gates and lands it): not landed'); },
    row('landing', 'RUN-1 done (S1): awaits its merge', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'awaits its merge']])],
  ['12y the merge that look saw at work has stopped since', b => { b.skip(b.dlv('x', done1(b)), 'busy', 'landing run RUN-2 is live', -1); b.run('x', 'stopped', { stage: 'MERGE', why: 'the check is red', h: -1.5, end: -0.5 }); },
    row('stopped', 'RUN-1 done (S1); its merge RUN-2 stopped: the check is red; awaits its merge', 'the controller', 'RUN-2', 'MERGE', 'stopped', [['delivery', 'RUN-1', 'awaits its merge']])],
  // ---- the run's own end speaks until its deliverable is recorded or a scan has read it (dlvmerge.mjs ownSays)
  ['12l done 30 s ago with 3 files changed, no deliverable yet', b => { b.lane('x'); b.run('x', 'done', { h: -1, end: -30 / 3600, files: 3 }); },
    row('landing', 'RUN-1 done (S1): its delivery is being recorded', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'its delivery is being recorded']])],
  ['12m the same 6 min after the end', b => { b.lane('x'); b.run('x', 'done', { h: -1, end: -0.1, files: 3 }); },
    row('idle', `Idle: S1 done (RUN-1); ${NO_GIT}`, 'Norn (the next scan)', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', NO_GIT]])],
  ['12n done 30 s ago, nothing changed, S2 planned', b => { b.lane('x'); b.run('x', 'done', { h: -1, end: -30 / 3600, files: 0 }); b.stages('x', ['S2'], 'RM-1'); },
    row('idle', 'Awaiting queue assignment by the controller: stage S2 of RM-1; S1 done (RUN-1), no commit', 'the controller', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', 'no commit']])],
  ['13a running, heartbeat late with CPU evidence', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.live(r1, { hb_age_ms: 95e3, late: { cpu: 40 } }); },
    row('running', 'RUN-1 running stage S1 (claude opus high) - heartbeat late (95 s, CPU 40 %)', 'nobody', 'RUN-1', 'S1', 'running')],
  ['13b running, heartbeat stale with no evidence', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.live(r1, { hb_age_ms: 420e3, late: null }); },
    row('running', 'RUN-1 running stage S1 (claude opus high) - no heartbeat for 7 min; Norn\'s sweep judges it at the next tick', 'nobody', 'RUN-1', 'S1', 'running')],
  ['14a a hand-off, its resume queued', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -3 }); const r2 = b.queue('x', { data: { resume_of: r1, resumes: 1 }, h: -2 }); b.resume(r1, r2, -2); b.walk(r2, true); },
    row('starting', 'Hand-off in progress - session 2 queued', 'Norn', 'RUN-2', 'S1', 'waiting')],
  ['14b the resume running, its session silent', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -3 }); const r2 = b.run('x', null, { data: { resume_of: r1, resumes: 1 }, h: -0.1 }); b.resume(r1, r2, -2); b.live(r2, { hb_age_ms: 3000, talked: false }); },
    row('running', 'Hand-off in progress - session 2 starting', 'nobody', 'RUN-2', 'S1', 'running')],
  // 52 of 57 resumes of one project start under an id of their own (the queue entry is filled), and one no walk has reached yet still is the next session
  ['14b2 the resume queued as RUN-2 runs as RUN-3, its session silent', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -3 }); const r2 = b.queue('x', { data: { resume_of: r1, resumes: 1 }, h: -2 }); b.resume(r1, r2, -2);
    const r3 = b.run('x', null, { data: { resume_of: r1, resumes: 1, from_queue: r2 }, h: -0.1 }); b.fill(r2, r3, -0.1); b.live(r3, { hb_age_ms: 3000, talked: false }); },
  row('running', 'Hand-off in progress - session 2 starting', 'nobody', 'RUN-3', 'S1', 'running')],
  ['14b3 the resume queued since the last walk', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -3 }); const r2 = b.queue('x', { data: { resume_of: r1, resumes: 1 }, h: -2 }); b.resume(r1, r2, -2); },
    row('starting', 'Hand-off in progress - session 2 queued', 'Norn', 'RUN-2', 'S1', 'waiting')],
  // the owner, 22 December: "shows stopped when it really is in the middle of handing off". Between a session's end and its supervisor's verdict
  // (norn: 23 s at the median, 231 s at worst) no record names the next session: the hand-off goes on, it is no stop - also over a park, an
  // open question and the next stage queued behind it. Refused, or undecided past the wait, the controller starts the next session
  ['14c a hand-off just ended, the next session not started yet', b => { b.lane('x'); b.run('x', 'handoff', { h: -1, end: -0.03 }); },
    row('starting', 'Hand-off in progress - session 2 next', 'Norn', 'RUN-1', 'S1', 'running', [['work', 'RUN-1', NO_GIT]])],
  ['14d the same with the next stage queued behind it, on a parked lane', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -1, end: -0.03, data: { resumes: 1 } }); const r2 = b.queue('x', { stage: 'S2', h: -0.8, data: { after: [{ kind: 'run', id: r1, state: 'merged' }] } });
    b.walk(r2, false, ['after run:RUN-1:merged unmet']); b.park('x', 'wait for the design', { h: -0.9 }); },
  row('starting', 'Hand-off in progress - session 3 next', 'Norn', 'RUN-1', 'S1', 'running', [['work', 'RUN-1', NO_GIT], ['queued', 'RUN-2', 'since 17:12Z'], SAYS_PARKED])],
  ['14e a hand-off whose next session Norn does not start: its limit is reached', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -1, end: -0.2, data: { resumes: 2 } }); b.refuse(r1, 'cap 2/2', -0.19); b.git(-0.1, { [r1]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); },
    row('handoff', 'Awaiting queue assignment by the controller: session 4 of S1; RUN-1 handed off, not resumed by itself (cap 2/2)', 'the controller', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', '2 commits on its branch, not on main yet: its next session goes on from them']])],
  ['14f a hand-off no supervisor decided on', b => { b.lane('x'); b.run('x', 'handoff', { h: -1, end: -0.5, stage: null }); },
    row('handoff', 'Awaiting queue assignment by the controller: session 2; RUN-1 handed off at 17:30Z and nothing started it (norn resume RUN-1)', 'the controller', 'RUN-1', null, 'waiting', [['work', 'RUN-1', NO_GIT]], ['resume'])],
  ['15 a queued run only you can clear', b => { done1(b); const q = b.question('x', 'which of the two layouts?', -2, { owner_only: true }); const r2 = b.queue('x', { stage: 'S2' }); b.walk(r2, false, [`after q:${q}:answered unmet`]); b.needs('x', [q]); },
    row('held', 'Queued: RUN-2 (stage S2), waits for your answer to Q-1', 'you', 'RUN-2', 'S2', 'needs',
      [['hold', 'RUN-2', 'waits for your answer to Q-1'], ['before', 'RUN-1', `done, ${NO_GIT}`], ['ask', null, 'the lane asks you Q-1 "which of the two layouts?"']], ['answer'])],
  ['15b the same, a question a check-in may rule', b => { done1(b); const q = b.question('x', 'which of the two layouts?'); const r2 = b.queue('x', { stage: 'S2' }); b.walk(r2, false, [`after q:${q}:answered unmet`]); },
    row('held', 'Queued: RUN-2 (stage S2), waits for the answer to Q-1', 'you or the controller', 'RUN-2', 'S2', 'needs',
      [['hold', 'RUN-2', 'waits for the answer to Q-1'], ['before', 'RUN-1', `done, ${NO_GIT}`], ['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"']], ['answer'])],
  // a lane under Needs you says what is asked, whatever its run waits for: the question stood only in a fact beside the line (4,110 of the sampled minutes, 17 to 22 December)
  ['15e a queued run that waits for a slot, a question open on its lane', b => { done1(b); b.question('x', 'which of the two layouts?'); const r2 = b.queue('x', { stage: 'S2' }); b.walk(r2, false, [CAP]); },
    row('held', 'Queued: RUN-2 (stage S2), waits for a free slot; Q-1 "which of the two layouts?" is open', 'Norn', 'RUN-2', 'S2', 'needs',
      [['hold', 'RUN-2', 'waits for a free slot'], ['before', 'RUN-1', `done, ${NO_GIT}`], ['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"']], ['answer'])],
  ['15c answered, the run waits until it is applied', b => { done1(b); const q = b.question('x', 'which of the two layouts?', -2, { owner_only: true }); const r2 = b.queue('x', { stage: 'S2' }); b.walk(r2, false, [`after q:${q}:applied unmet`]); b.answer(q, 'b', -0.1); },
    row('held', 'Queued: RUN-2 (stage S2), waits for the check-in to apply your answer to Q-1', 'the check-in', 'RUN-2', 'S2', 'waiting', [['hold', 'RUN-2', 'waits for the check-in to apply your answer to Q-1'], ['before', 'RUN-1', `done, ${NO_GIT}`]])],
  ['15d answered since the walk', b => { done1(b); const q = b.question('x', 'which of the two layouts?', -2, { owner_only: true }); const r2 = b.queue('x', { stage: 'S2' }); b.walk(r2, false, [`after q:${q}:answered unmet`]); b.answer(q, 'b', -0.1); },
    row('held', 'Queued: RUN-2 (stage S2), Q-1 is answered: it starts at the next fill', 'Norn', 'RUN-2', 'S2', 'waiting', [['hold', 'RUN-2', 'Q-1 is answered: it starts at the next fill'], ['before', 'RUN-1', `done, ${NO_GIT}`]])],
  // the walk's row names all it waited for: what is met since is no reason any more, what is left is
  ['15f one of its two answers came since the walk', b => { done1(b); const [q, q2] = ['which of the two layouts?', 'which size?'].map(t => b.question('x', t, -2, { owner_only: true })), r2 = b.queue('x', { stage: 'S2' });
    b.walk(r2, false, [`after q:${q}:answered unmet`, `after q:${q2}:answered unmet`]); b.answer(q, 'b', -0.1); },
    row('held', 'Queued: RUN-2 (stage S2), waits for your answer to Q-2', 'you', 'RUN-2', 'S2', 'needs', [['hold', 'RUN-2', 'waits for your answer to Q-2'], ['before', 'RUN-1', `done, ${NO_GIT}`], ['ask', null, 'the lane asks you Q-2 "which size?"']], ['answer'])],
  ['16 parked on a question you answered', b => { done1(b); const q = b.question('x', 'which of the two layouts?'); b.park('x', 'waits for Q-1', { q, h: -1.5 }); b.answer(q, 'b'); },
    row('applying', 'Your ruling is being applied: you chose b on Q-1; parked by the controller until the next check-in applies it', 'the check-in', 'RUN-1', 'S1', 'parked', [['work', 'RUN-1', NO_GIT]])],
  ['17 done, the git facts older than the run\'s end', b => { b.lane('x'); const r1 = b.run('x', 'done', { h: -4.5, end: -(3 + 55 / 60) });
    b.git(-(3 + 58 / 60), { [r1]: { own: 1, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('idle', 'Idle: S1 done (RUN-1); not checked against git yet (git facts from 14:02, the run ended 14:05)', 'Norn (the next scan)', 'RUN-1', 'S1', 'waiting',
    [['work', 'RUN-1', 'not checked against git yet (git facts from 14:02, the run ended 14:05)']])],
  // the stage's own outcome, not its merge run's: "S2 done" stood over a stage that had stopped (9 December)
  ['17b a stopped stage whose merge run is done, no scan since', b => { b.lane('x'); b.run('x', 'stopped', { why: 'tests red', h: -4 }); b.run('x', 'done', { stage: 'MERGE', h: -2 }); },
    row('idle', `Idle: RUN-1 stopped: tests red; its merge RUN-2 done; ${NO_GIT}`, 'Norn (the next scan)', 'RUN-2', 'MERGE', 'waiting', [['work', 'RUN-1', NO_GIT]])],
  ['18 merged, then reverted on main; git ancestry still says merged', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 8); b.merged(d, 8); b.revert(d, 'abc1234def');
    b.git(-1, { [r1]: { own: 2, on_main: 'yes', how: 'PR merged', took: { pr: 8 }, reachable: null } }); },
  row('off-main', 'RUN-1 done (S1): PR #8 merged, then reverted on main (abc1234)', 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #8 merged, then reverted on main (abc1234)']])],
  // the commit on main that brought it back is no commit of the run's: "its last commit fffffff" stood for it
  ['18b a merge with no PR reverted, and that revert reverted', b => { const d = b.dlv('x', done1(b)); b.mergedGit(d, '8e221c6'); b.revert(d, 'abc1234def'); b.reland(d, 'fffffff2345'); b.stages('x', []); b.git(-0.5, {}); },
    row('finished', 'Finished: S1 landed on main (RUN-1; merge fffffff)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed on main (merge fffffff)'], IN7], ['archive'])],
  ['19 a drop ruling on a stopped run with commits on its branch', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'tests red', branch: 'norn/b/x', h: -40 }); b.drop(r1, 'superseded by b/dash-store'); b.stages('x', []);
    b.git(-1, { [r1]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('finished', 'Finished: dropped - superseded by b/dash-store (kept on branch norn/b/x)', 'Norn', 'RUN-1', 'S1', 'old', [['work', 'RUN-1', 'dropped - superseded by b/dash-store (kept on branch norn/b/x)'], IN(6, 9)], ['archive'])],
  ['20a a new lane, no run', b => b.lane('x', { h: -1 }),
    row('new', 'No run yet', 'the controller', null, null, 'waiting')],
  ['20b a lane its check-in made and dispatched nothing on', b => { const c = b.checkin(-2); b.lane('x', { h: -1.9, run: c }); },
    row('new', 'No run: its check-in dispatched nothing', 'Norn', null, null, 'waiting', [['rule', null, 'the lane archives in 1 day (4 Dec)']], ['archive'])],
  ['20b2 the same a day later', b => { const c = b.checkin(-27); b.lane('x', { h: -26, run: c }); },
    row('new', 'No run: its check-in dispatched nothing', 'Norn', null, null, 'waiting', [ARCHIVES], ['archive'])],
  ['20c a lane with no run for 8 h', b => b.lane('x', { h: -8.5 }),
    row('new', 'Idle: no run for 8 h - start it, park it or archive it', 'the controller', null, null, 'old')],
  ['21 landed, 6 uncommitted files in its worktree, no run uses it', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 3); b.merged(d, 3);
    b.git(-1, { [r1]: { own: 1, on_main: 'yes', how: 'PR merged', took: { pr: 3 }, reachable: null } }, { worktrees: [{ path: 'wt/x', dirty: 6, files: ['a.rs', 'b.rs', 'c.rs'] }] }); },
  row('off-main', `S1 landed as PR #3 (RUN-1); ${DIRTY6}`, 'the controller', 'RUN-1', 'S1', 'stopped', [['delivery', 'RUN-1', 'landed as PR #3'], ['work', 'RUN-1', DIRTY6]])],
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
  // ---- C1's faults (CHECK-C1.md section 7; PLAN section 4 rows 25 to 41), each a lane of home b's live state on 3 December ----
  // F14, MAIL-b-405 (dash-speed): the age is RUN-3's own - no minute of round 1 or of the 4 h its queue entry waited
  ['25 a run\'s age is its own: round 1 stopped, round 2\'s queue entry filled into RUN-3', b => { b.lane('x'); b.run('x', 'stopped', { stage: 'S13', why: 'tests red', h: -5, end: -4.6 });
    const q = b.queue('x', { stage: 'S13', h: -4.5 }); const r3 = b.run('x', null, { stage: 'S13', h: -0.5 }); b.fill(q, r3, -0.5); b.live(r3, { hb_age_ms: 5000 }); },
  { ...row('running', 'RUN-3 running stage S13 (claude opus high)', 'nobody', 'RUN-3', 'S13', 'running'), since: '2026-12-03T17:30:00Z' }],
  // F9, MAIL-b-405 (RUN-b-1471): who paused it, how long, why and what follows (DEC-b-224) - while it runs, once it handed off, and when
  // the sweep recorded lost before the hand-off was
  ['26a a run the controller paused, still running', b => { const r1 = paused1(b); b.live(r1, { hb_age_ms: 420e3, late: null }); },
    row('running', `Paused by the controller until resumed (norn resume RUN-1): ${SLOT}; RUN-1 hands off, then resumes at the front`, 'nobody', 'RUN-1', 'S1', 'running')],
  ['26b the same once it handed off', b => { const r1 = paused1(b); b.end(r1, 'handoff', -0.1, { handoff: 'C:/s/results/RUN-1/HANDOFF.md', paused: { mail: 'MAIL-1', why: SLOT } }); },
    row('paused', `RUN-1 paused by the controller until resumed (norn resume RUN-1): ${SLOT}; nothing queued: it resumes from HANDOFF.md at the front`, 'the controller', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', NO_GIT]], ['resume'])],
  ['26c the same when the sweep recorded it lost first', b => { const r1 = paused1(b); b.lost(r1, 'heartbeat 201 s old', -0.1, 'stale'); },
    row('paused', `RUN-1 paused by the controller: ${SLOT}; its hand-off was not recorded (its heartbeat stopped at 17:54Z); nothing queued: the controller decides`, 'the controller', 'RUN-1', 'S1', 'waiting',
      [['work', 'RUN-1', NO_GIT]], ['resume'])],
  // F15, MAIL-b-406 (RUN-b-1438): the tick stopped it for its claim, the sweep wrote the end 23 min later as a crash
  ['27 a run Norn stopped: its claim taken over, the sweep\'s end says crash', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.lost(r1, `claim taken over on ${iso(-0.3)}`, -0.29);
    b.end(r1, 'crash', -0.01, { exit: null, outcome_source: 'sweep', why: `lost: claim taken over on ${iso(-0.3)}; supervisor and executor gone, no end record` }); },
  { ...row('blocked', `RUN-1 stopped by Norn: blocked on lane x - claim taken over (17:42Z); ${NO_GIT}`, 'the controller', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', NO_GIT]]), since: '2026-12-03T17:42:36Z' }],
  // MAIL-b-407 (dash-speed), the run chain: two stages on one lane, a hand-off inside S5's second round, S13's queue entry filled
  // by its round 2. Its chain is checked on its own below (lane chain 28)
  ['28 two stages on one lane: S5 three rounds, S13 stopped by Norn and refilled', chain28,
    row('running', 'RUN-7 running stage S13 (claude opus high)', 'nobody', 'RUN-7', 'S13', 'running', [['queued', 'RUN-6', 'since 12:00Z'], ['before', 'RUN-3', `stopped: tests red; ${NO_GIT}`]])],
  // MAIL-b-407 (context-breakdown RUN-b-1453): the lane's first run handed off, its resume runs
  ['29 a first run that handed off, its resume running', first29, row('running', 'RUN-2 running stage S1 (claude opus high)', 'nobody', 'RUN-2', 'S1', 'running')],
  // CHECK-C1 6.9 (dash-speed): the lane's other live run is said, as its own
  ['30 a second live run on the lane: S13 running, S5 queued since noon', b => { b.lane('x'); b.queue('x', { stage: 'S5', h: -6 }); const r2 = b.run('x', null, { stage: 'S13', h: -0.5 }); b.live(r2, { hb_age_ms: 5000 }); },
    row('running', 'RUN-2 running stage S13 (claude opus high)', 'nobody', 'RUN-2', 'S13', 'running', [['queued', 'RUN-1', 'since 12:00Z']])],
  // jobctl-now, 21 December: RUN-2027 ran 14:44-15:16Z while the lane read "Queued: RUN-2030 (stage B2)" - the newest live run by id was the
  // subject. The run that runs is; a stage queued behind it is a fact beside it, and so is a second run running on the lane (its merge)
  ['30b a running stage with the next one queued behind it', b => { b.lane('x'); const r1 = b.run('x', null, { stage: 'B1', h: -0.5 }); b.queue('x', { stage: 'B2', h: -0.4, data: { after: [{ kind: 'run', id: r1, state: 'merged' }] } }); b.live(r1, { hb_age_ms: 5000 }); },
    row('running', 'RUN-1 running stage B1 (claude opus high)', 'nobody', 'RUN-1', 'B1', 'running', [['queued', 'RUN-2', 'since 17:36Z']])],
  ['30c two runs running on the lane: the newest is the subject, the other is said', b => { b.lane('x'); const r1 = b.run('x', null, { stage: 'MERGE', h: -0.3 }), r2 = b.run('x', null, { stage: 'S2', h: -0.1 }); for (const r of [r1, r2]) b.live(r, { hb_age_ms: 5000 }); },
    row('running', 'RUN-2 running stage S2 (claude opus high)', 'nobody', 'RUN-2', 'S2', 'running', [['running', 'RUN-1', 'since 17:42Z']])],
  // the owner, 22 December: "handing off to another lane": a run of another lane that continues this lane's run is its next stage, and the lane is no stopped lane while that run goes on with
  // its work. A run that only had to wait for this one is no stage of it: "the next stage is in lane y (RUN-2042)" stood over the lane x for 30 min on 21 December, and 146
  // of 171 such gates of two projects join lanes that no roadmap item holds together. It is said as what comes after it
  ['31a done and landed, a run of another lane waits for its merge', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 418); b.merged(d, 418); b.stages('x', []); b.git(-5, {});
    b.lane('y'); b.queue('y', { stage: 'S2', h: -9, data: { after: [{ kind: 'run', id: r1, state: 'merged' }] } }); },
  row('finished', 'Finished: S1 landed as PR #418 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed as PR #418'], IN7, ['after', 'RUN-2', 'in lane y, queued since 09:00Z']], ['archive'])],
  ['31b the same before the roadmap is read: the lane\'s own next stage is not known', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 418); b.merged(d, 418); b.noRoadmap(); b.git(-5, {});
    b.lane('y'); b.run('y', null, { stage: 'S2', h: -5, data: { after: [{ kind: 'dlv', id: d, state: 'merged' }] } }); },
  row('idle', 'Idle: S1 landed as PR #418 (RUN-1); next stage unknown (the roadmap is not read yet)', 'the controller', 'RUN-1', 'S1', 'waiting', [['delivery', 'RUN-1', 'landed as PR #418'], ['after', 'RUN-2', 'in lane y, running since 13:00Z']])],
  ['31c stopped with commits, another lane goes on from them', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'the design changed', h: -3 }); b.git(-1, { [r1]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } });
    b.lane('y'); b.run('y', null, { stage: 'S1', h: -0.5, data: { parent: r1 } }); },
  row('idle', 'Idle: RUN-1 stopped: the design changed; its work goes on in lane y (RUN-2)', 'RUN-2', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', OFF], ['next', 'RUN-2', 'in lane y, running since 17:30Z']])],
  ['31d done and landed, a run of another lane goes on from it, before the roadmap is read', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 418); b.merged(d, 418); b.noRoadmap(); b.git(-5, {});
    b.lane('y'); b.run('y', null, { stage: 'S2', h: -5, data: { parent: r1 } }); },
  row('idle', 'Idle: S1 landed as PR #418 (RUN-1); the next stage is in lane y (RUN-2)', 'RUN-2', 'RUN-1', 'S1', 'waiting', [['delivery', 'RUN-1', 'landed as PR #418'], ['next', 'RUN-2', 'in lane y, running since 13:00Z']])],
  // F2 (ci-fix): the tick latched the merge from git - no PR number, and the commit it holds is the branch's own last one, not the merge: "landed on main (merge 6d08b1b)" stood for PR #553, and on eleven
  // more lanes (23 December). The scan knows what took the run: its PR, or the commit of main
  ['32 landed by git, no PR', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.mergedGit(d, '8e221c6aa6434d4110f24655bf376e79074fd107'); b.stages('x', []); b.git(-5, {}); },
    row('finished', 'Finished: S1 landed on main (RUN-1; its last commit 8e221c6)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed on main (its last commit 8e221c6)'], IN7], ['archive'])],
  ['32b the same, the scan knows the PR', b => { const r1 = done1(b, { head: '8e221c6' }); const d = b.dlv('x', r1); b.mergedGit(d, '8e221c6'); b.stages('x', []);
    b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'on main', took: { sha: '7ecb520d', at: iso(-6), pr: 553 }, reachable: true } }); },
    row('finished', 'Finished: S1 landed as PR #553 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed as PR #553'], IN7], ['archive'])],
  ['32c the same, a merge that names no PR', b => { const r1 = done1(b, { head: '8e221c6' }); const d = b.dlv('x', r1); b.mergedGit(d, '8e221c6'); b.stages('x', []);
    b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'on main', took: { sha: '7ecb520d', at: iso(-6), pr: null }, reachable: true } }); },
    row('finished', 'Finished: S1 landed on main (RUN-1; merge 7ecb520)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed on main (merge 7ecb520)'], IN7], ['archive'])],
  ['32d the same, main fast-forwarded to it', b => { const r1 = done1(b, { head: '8e221c6' }); const d = b.dlv('x', r1); b.mergedGit(d, '8e221c6'); b.stages('x', []);
    b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'on main', took: { sha: '8e221c6', at: iso(-6), pr: null }, reachable: true } }); },
    row('finished', 'Finished: S1 landed on main (RUN-1; its last commit 8e221c6)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed on main (its last commit 8e221c6)'], IN7], ['archive'])],
  ['32e merged by hand after GitHub closed its pull request', b => { const d = b.dlv('x', done1(b)); b.pr(d, 5); b.prRow(d, { state: 'closed' }); b.mergedGit(d, '8e221c6'); b.stages('x', []); b.git(-5, {}); },
    row('finished', 'Finished: S1 landed on main (RUN-1; its last commit 8e221c6)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed on main (its last commit 8e221c6)'], IN7], ['archive'])],
  // F4 (stuck-rule): no event names the MERGE run, so its work is the build's - the deliverable S2's done names, ruled dropped
  ['33 an ended merge run over a dropped deliverable', b => { b.lane('x', { h: -70 }); const r1 = b.run('x', 'done', { h: -60 }); const d = b.dlv('x', r1, { h: -59 }); b.pr(d, 352, -58); b.merged(d, 352, -57);
    const r2 = b.run('x', 'done', { stage: 'S2', h: -50 }); b.done(d, r2, -49.4); b.pr(d, 363, -49); const r3 = b.run('x', 'done', { stage: 'MERGE', h: -48 }); b.dropDlv(d, 'DEC-a-840: S2 dropped, PR #363 closed', -40); b.stages('x', []);
    b.git(-1, { [r3]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('finished', 'Finished: dropped - DEC-a-840: S2 dropped, PR #363 closed (kept on branch norn/b/x)', 'Norn', 'RUN-3', 'MERGE', 'old',
    [['delivery', 'RUN-2', 'dropped - DEC-a-840: S2 dropped, PR #363 closed (kept on branch norn/b/x)'], IN(5, 8), ['before', 'RUN-1', 'done, landed as PR #352']], ['archive'])],
  // 2 and 10 December, two projects: no event names a stopped stage, the `pr` event names the merge run that took its commits to PR #75. The line said "no pull request, no run - open a pull request,
  // or drop them" for the 230 min that PR stood open and merged by itself
  ['33c a stopped stage whose merge run opened its pull request', b => { const r2 = stopThenMerge(b, 'c2'); scan(b, { 'RUN-1': [2, 'yes'], [r2]: [2, 'no'] }); },
    row('landing', 'RUN-2 stopped: culprit not named; its merge RUN-3 done: PR #5: checks running, merges when they pass', 'Norn', 'RUN-3', 'MERGE', 'land', [['delivery', 'RUN-2', 'PR #5: checks running, merges when they pass'], ['before', 'RUN-1', 'done, landed as PR #4']])],
  ['33d the same, the stopped stage made no commit: the pull request is not its work', b => { const r2 = stopThenMerge(b, 'c1'); scan(b, { 'RUN-1': [2, 'yes'], [r2]: [0, 'none'] }); },
    row('stopped', "RUN-2 stopped: culprit not named; its merge RUN-3 done; it made no commit; waits for the controller's ruling", 'the controller', 'RUN-3', 'MERGE', 'stopped', [['work', 'RUN-2', "it made no commit; waits for the controller's ruling"], ['before', 'RUN-1', 'done, landed as PR #4']])],
  // 5 December: no `merged` event ever named PR #486, for no done came after the round before it: git's own line tells of its merge
  ['33e the stopped stage\'s commits on main, its pull request\'s merge on no record', b => { const r2 = stopThenMerge(b, 'c2'); b.review(r2, ['DEC-1'], -3.9); b.stages('x', []); b.git(-1, { [r2]: { own: 2, on_main: 'yes', how: 'on main', took: { sha: 'c5', at: iso(-2), pr: 5 }, reachable: true } }); },
    row('finished', 'Finished: S2 landed as PR #5 (RUN-2, stopped; DEC-1)', 'Norn', 'RUN-3', 'MERGE', 'today', [['work', 'RUN-2', 'landed as PR #5 (stopped; DEC-1)'], IN7, ['before', 'RUN-1', 'done, landed as PR #4']], ['archive'])],
  // the PR that took a run's commits, where its lane has several (26 runs were shown with a later one: 24 December)
  ['33f S1 landed as PR #9, and PR #10 was opened before S2 ended', b => { const d = b.dlv('x', done1(b)); b.pr(d, 9); b.merged(d, 9); b.pr(d, 10, -5); b.prRow(d, { state: 'merged', merged: -2.6 }); b.done(d, b.run('x', 'done', { stage: 'S2', h: -3 }), -2.4); },
    row('landing', 'RUN-2 done (S2): awaits its merge', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'awaits its merge'], ['before', 'RUN-1', 'done, landed as PR #9']])],
  ['33g a stopped stage that git finds in the pull request that was open while it ran', b => { const d = b.dlv('x', done1(b)); b.pr(d, 9); const r2 = b.run('x', 'stopped', { stage: 'S1b', why: 'its test is red', h: -7.5 }); b.merged(d, 9);
    b.done(d, b.run('x', 'done', { stage: 'S2', h: -4 }), -3.4); b.pr(d, 10, -3); b.merged(d, 10, -2); b.stages('x', []); b.git(-1, { [r2]: { own: 2, on_main: 'yes', how: 'on main', took: { sha: 'c5', at: iso(-6), pr: 9 }, reachable: true } }); },
    row('finished', 'Finished: S2 landed as PR #10 (RUN-3)', 'Norn', 'RUN-3', 'S2', 'today', [['delivery', 'RUN-3', 'landed as PR #10'], IN7, ['before', 'RUN-2', 'stopped: its test is red; landed as PR #9']], ['archive'])],
  ['33h a stopped stage whose pull request the tick opened: it merged, and the next one after it', b => { const d = b.dlv('x', done1(b)); b.pr(d, 4); b.merged(d, 4); b.run('x', 'stopped', { stage: 'S2', why: 'culprit not named', h: -5.5, data: { base: 'c1' }, head: 'c2' });
    b.pr(d, 5, -4.5); b.prRow(d, { state: 'merged', merged: -4.2 }); b.pr(d, 6, -4); b.prRow(d, { state: 'merged', merged: -3.5 }); b.done(d, b.run('x', 'done', { stage: 'S3', h: -3 }), -2.4); },
    row('landing', 'RUN-3 done (S3): awaits its merge', 'Norn', 'RUN-3', 'S3', 'land', [['delivery', 'RUN-3', 'awaits its merge'], ['before', 'RUN-2', 'stopped: culprit not named; landed as PR #5']])],
  // F5 (capacity-ux): RUN-1 is named by DLV-1, superseded; the later DLV-2's merge is RUN-2's alone
  ['34 two deliverables: RUN-1\'s superseded by the one RUN-2 landed', b => { b.lane('x', { h: -80 }); const r1 = b.run('x', 'done', { stage: 'refresh', h: -70 }); const d1 = b.dlv('x', r1, { h: -69 });
    const r2 = b.run('x', 'done', { stage: 'S1b', h: -50 }); const d2 = b.dlv('x', r2, { h: -49, branch: 'norn/b/x-s1b' }); b.pr(d2, 284, -48); b.merged(d2, 284, -47); b.supersede(d1, d2, 'ruled: PR #284 carries it', -46); b.stages('x', []); b.git(-1, {}); },
  row('finished', 'Finished: S1b landed as PR #284 (RUN-2)', 'Norn', 'RUN-2', 'S1b', 'old',
    [['delivery', 'RUN-2', 'landed as PR #284'], ['rule', null, 'the lane archives in 5 days (8 Dec)'], ['before', 'RUN-1', 'done, superseded by DLV-2: ruled: PR #284 carries it']], ['archive'])],
  // F7: eight live lanes read "archives at the next tick" while the tick's own rule said "in 7 days"
  ['36 a done lane, landed, nothing left: the rule is the tick\'s date', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 418); b.merged(d, 418); b.stages('x', []); b.git(-5, {}); },
    row('finished', 'Finished: S1 landed as PR #418 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed as PR #418'], IN7], ['archive'])],
  // F10 (21 lanes of home a): this machine holds the copy of the other home's merged deliverable, or of its queued run
  ['37a another home\'s lane that landed there', b => { b.awayLane('x', 'a'); b.awayLanded('x', 'a', 420); },
    row('away', 'At home a: landed there as PR #420', 'nobody', null, null, 'old'), 'a/x'],
  ['37b another home\'s lane with a run queued there', b => { b.awayLane('x', 'a'); b.awayQueue('x', 'a'); },
    row('away', 'At home a: 1 run queued there', 'home a', null, null, 'away'), 'a/x'],
  // 22 December: home a was paused for ten days and its waiting stages had run here, on this home's lane of the same name; its lanes read "1 run
  // queued there - home a moves it next" on. The same stage here, later, takes it over; another stage does not
  ['37c the same, its stage run here since', b => { b.awayLane('x', 'a'); b.awayQueue('x', 'a', -5); b.lane('x'); b.run('x', 'done', { h: -4 }); },
    row('away', 'Taken over here: lane x, RUN-1 (S1); RUN-1 still waits in home a\'s queue: withdraw it there before that home runs again', 'nobody', null, null, 'away'), 'a/x'],
  ['37d the same, only another stage run here since', b => { b.awayLane('x', 'a'); b.awayQueue('x', 'a', -5); b.lane('x'); b.run('x', 'done', { stage: 'S2', h: -4 }); },
    row('away', 'At home a: 1 run queued there', 'home a', null, null, 'away'), 'a/x'],
  ['37e another home\'s lane parked there', b => { b.awayLane('x', 'a'); b.awayRun('x', 'a', 'stopped', { h: -3 }); b.awayPark('x', 'a', 'waits for the summer'); },
    row('away', 'At home a: parked by the controller: waits for the summer', 'nobody', null, null, 'away'), 'a/x'],
  ['37f the same, this home ran on its lane of that name after the park', b => { b.awayLane('x', 'a'); b.awayPark('x', 'a', 'moves to home b', -6); b.lane('x'); b.run('x', 'done', { stage: 'S2', h: -4 }); },
    row('away', 'Taken over here: lane x, RUN-1 (S2)', 'nobody', null, null, 'old'), 'a/x'],
  ['37g a run queued there by a copy nine days old', b => { b.awayLane('x', 'a', -230); b.awayQueue('x', 'a', -220); },
    row('away', 'At home a: 1 run queued there (no run or delivery from there later than 24 Nov is known here)', 'home a', null, null, 'away'), 'a/x'],
  // 24 December: "its newest run there ended done on 2 Dec - home a moves it next" stood over a lane of a home that had written nothing for ten days
  ['37g2 its newest run there, by a copy nine days old', b => { b.awayLane('x', 'a', -230); b.awayRun('x', 'a', 'done', { h: -220 }); },
    row('away', 'At home a: its newest run there, RUN-1 (S1), ended done on 24 Nov (no run or delivery from there later than 24 Nov is known here)', 'home a', null, null, 'away'), 'a/x'],
  // 23 December: eleven lanes of home a from before the deliverables read "home a moves it next" over work merged as PR #18 to #71: the scan has their newest run that built on main
  // (its line: branches.mjs builtThere). Their MERGE run's end commit was never pushed, and a run that ended where it started built nothing
  ['37h another home\'s lane whose newest run that built is on main, by no deliverable', b => { b.awayLane('x', 'a'); b.awayRun('x', 'a', 'stopped', { h: -9, head: 'ace9ece' }); b.awayRun('x', 'a', 'done', { stage: 'MERGE', h: -8, head: 'fffffff' });
    b.git(-5, { 'RUN-1': { own: null, on_main: 'yes', how: 'on main', took: { sha: 'faba3be6', at: iso(-8), pr: 71 }, reachable: true } }); },
    row('away', 'At home a: landed there as PR #71', 'nobody', null, null, 'old'), 'a/x'],
  ['37i the same, taken by a merge that names no pull request', b => { b.awayLane('x', 'a'); b.awayRun('x', 'a', 'stopped', { h: -9, head: 'ace9ece' });
    b.git(-5, { 'RUN-1': { own: null, on_main: 'yes', how: 'on main', took: { sha: 'faba3be6', at: iso(-8), pr: null }, reachable: true } }); },
    row('away', 'At home a: landed there on main (merge faba3be)', 'nobody', null, null, 'old'), 'a/x'],
  ['37j the same, the scan has no answer for that run', b => { b.awayLane('x', 'a'); b.awayRun('x', 'a', 'done', { h: -9, head: 'ace9ece' }); b.git(-5, { 'RUN-1': { own: null, on_main: 'unknown', how: null, took: null, reachable: null } }); },
    row('away', 'At home a: its newest run there, RUN-1 (S1), ended done on 3 Dec', 'home a', null, null, 'away'), 'a/x'],
  // three lanes of home a read "landed there on main (merge 831e7c5)": the commit is the branch's own, PR #449 took it
  ['37l another home\'s lane whose merge was latched from git, the scan knows the PR', b => { b.awayLane('x', 'a'); const r = b.awayRun('x', 'a', 'done', { h: -9, head: '831e7c5' }); b.awayMergedGit('x', 'a', r, '831e7c5');
    b.git(-5, { 'RUN-1': { own: null, on_main: 'yes', how: 'on main', took: { sha: 'e18207bf', at: iso(-8.2), pr: 449 }, reachable: true } }); },
    row('away', 'At home a: landed there as PR #449', 'nobody', null, null, 'old'), 'a/x'],
  ['37m the same, no scan of that run', b => { b.awayLane('x', 'a'); const r = b.awayRun('x', 'a', 'done', { h: -9, head: '831e7c5' }); b.awayMergedGit('x', 'a', r, '831e7c5'); },
    row('away', 'At home a: landed there on main (its last commit 831e7c5)', 'nobody', null, null, 'old'), 'a/x'],
  // 1 December: "landed there as PR #334" stood over a lane whose next stage was done there, and whose PR #335 a run had just fixed
  ['37n another home\'s lane with a stage done there since its merge, and a fix of that stage\'s red checks', b => { b.awayLane('x', 'a'); b.awayLanded('x', 'a', 420); b.awayRun('x', 'a', 'done', { stage: 'S2', h: -9, base: 'c1', head: 'c2' }); b.awayRun('x', 'a', 'done', { stage: 'fix-ci', h: -5, base: 'c2', head: 'c3' }); },
    row('away', 'At home a: its newest run there, RUN-3 (fix-ci), ended done on 3 Dec', 'home a', null, null, 'away'), 'a/x'],
  ['37o the same, the scan finds them on main', b => { b.awayLane('x', 'a'); b.awayLanded('x', 'a', 420); b.awayRun('x', 'a', 'done', { stage: 'S2', h: -5, base: 'c1', head: 'c2' });
    b.git(-1, { 'RUN-2': { own: null, on_main: 'yes', how: 'on main', took: { sha: 'e18207bf', at: iso(-2), pr: 421 }, reachable: true } }); },
    row('away', 'At home a: landed there as PR #421', 'nobody', null, null, 'old'), 'a/x'],
  ['37p another home\'s lane whose pull request merged half a minute before the run that fixed its checks ended', b => { b.awayLane('x', 'a'); b.awayLanded('x', 'a', 420); b.awayRun('x', 'a', 'done', { stage: 'fix-ci', h: -29.4, base: 'c1', head: 'c2' }); },
    row('away', 'At home a: landed there as PR #420', 'nobody', null, null, 'old'), 'a/x'],
  // F3 (land-waits-for-checks, ci-junit-tests): a run with no stage is named by its id alone
  ['38a a queued run with no stage', b => { b.lane('x', { h: -1 }); const r1 = b.queue('x', { stage: null }); b.walk(r1, false, [CAP]); },
    row('held', 'Queued: RUN-1, waits for a free slot', 'Norn', 'RUN-1', null, 'waiting', [['hold', 'RUN-1', 'waits for a free slot']])],
  ['38b a landed run with no stage', b => { b.lane('x'); const r1 = b.run('x', 'done', { stage: null }); const d = b.dlv('x', r1); b.pr(d, 408); b.merged(d, 408); b.stages('x', []); b.git(-5, {}); },
    row('finished', 'Finished: RUN-1 landed as PR #408', 'Norn', 'RUN-1', null, 'today', [['delivery', 'RUN-1', 'landed as PR #408'], IN7], ['archive'])],
  // F8 (worker-mcp-servers): the owner withdrew the lane's only run
  ['39 a lane whose only run was withdrawn', b => { b.lane('x', { h: -3 }); const r1 = b.queue('x', { h: -2 }); b.withdraw(r1, 'the owner: not needed', -1); },
    row('new', 'No run: RUN-1 withdrawn: for good - the owner: not needed', 'the controller', null, null, 'waiting')],
  // F11: a hand-off's resume withdrawn before it started is bookkeeping, never the subject
  ['40 a hand-off whose queued resume was withdrawn', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -3 }); const r2 = b.queue('x', { data: { resume_of: r1, resumes: 1 }, h: -2 }); b.resume(r1, r2, -2); b.withdraw(r2, 'the stage is cut', -1); },
    row('stopped', `RUN-1 handed off; ${NO_GIT}`, 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT], ['withdrawn', 'RUN-2', 'for good - the stage is cut']])],
  // F12 (PLAN 2.4 row 4): a login failure is yours, a vendor outage clears by itself
  ['41a a run that ended on a login failure', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.end(r1, 'auth', -0.5, { exit: 1, auth_class: 'login' }); },
    row('failed', 'RUN-1 failed: login needed - run `claude auth login`', 'you', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  ['41b a run that ended on a vendor outage', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.end(r1, 'auth', -0.5, { exit: 1, auth_class: 'vendor' }); },
    row('failed', 'RUN-1 failed: a vendor outage, no login needed', 'Norn', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  // OOTB-R2 N-5: its re-queue waits for that login whatever else the walk's row names first (the walk asks the login gate last); a
  // vendor outage clears by itself; a row the walk calls ready has passed the gate
  ['41c a run re-queued after a login failure, held by a cap in the walk', b => { const r2 = authRequeue(b, 'login'); b.walk(r2, false, [CAP]); },
    row('held', 'Queued: RUN-2 (stage S1), held for login (RUN-1 exited: auth) - run `claude auth login`', 'you', 'RUN-2', 'S1', 'waiting', [['hold', 'RUN-2', 'held for login (RUN-1 exited: auth) - run `claude auth login`']])],
  ['41d a run re-queued after a vendor outage, no row in the walk yet', b => { authRequeue(b, 'vendor'); },
    row('held', 'Queued: RUN-2 (stage S1), held for a vendor outage (RUN-1 exited: auth), no login needed', 'Norn', 'RUN-2', 'S1', 'waiting', [['hold', 'RUN-2', 'held for a vendor outage (RUN-1 exited: auth), no login needed']])],
  ['41e a run re-queued after a login failure, ready in the walk', b => { const r2 = authRequeue(b, 'login'); b.walk(r2, true); },
    row('starting', 'Queued: RUN-2 (stage S1), starts at the next fill', 'Norn', 'RUN-2', 'S1', 'waiting')],
  // F10 left (a/hand-landing): no copy of a run or a deliverable here, only the scan's row of its branch, on main
  ['42b another home\'s lane whose branch stands at a commit of main\'s own line: no work of it is on main', b => { b.awayLane('x', 'a'); b.git(-1, {}, { branches: [{ name: 'norn/a/x', local: null, remote: { sha: 'a'.repeat(40), last: NOW - 50 * H }, merged: true, how: 'on main', trunk: true, ahead: 0, behind: 0 }] }); },
    row('away', 'At home a: no run of it known here', 'home a', null, null, 'away'), 'a/x'],
  ['43 another home\'s lane known only by its branch on main', b => { b.awayLane('x', 'a');
    b.git(-1, {}, { branches: [{ name: 'norn/a/x', local: null, remote: { sha: 'abc1234', last: NOW - 30 * H }, ahead: 0, behind: 3, merged: true, how: 'ancestor' }] }); },
    row('away', 'At home a: its branch norn/a/x is on main', 'nobody', null, null, 'old'), 'a/x'],
  // F16 (rate-override): the check-in reviewed the stopped run (git: its commits on main), then parked the lane - the park stands; its
  // work landed, so Norn has it and no to-do lists it (LANE-TRUTH, Q-b-122 b)
  ['44 a lane parked after its stopped run was reviewed', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'prerequisite missing', h: -2 });
    b.git(-1, { [r1]: { own: 164, on_main: 'yes', how: 'on main', took: null, reachable: true } }); b.review(r1, ['DEC-1'], -0.2); b.park('x', 'waits for lane-words S1 on main', { h: -0.1, by: 'checkin' }); b.stages('x', []); },
    row('parked', 'Parked by the check-in: waits for lane-words S1 on main; its work is on main', 'Norn', 'RUN-1', 'S1', 'parked', [['work', 'RUN-1', 'landed on main (stopped; DEC-1)']])],
  // F17 (speed-inbox): parked by the check-in with no run, before and after the idle rule's hour
  ['45a a parked lane with no run, 2 h after it was made', b => { b.lane('x', { h: -2 }); b.park('x', 'waits for dash-speed S13', { h: -1.9, by: 'checkin' }); b.stages('x', ['S13'], 'RM-b-82'); },
    row('parked', 'Parked by the check-in: waits for dash-speed S13', 'the controller', null, null, 'parked')],
  ['45b the same 10 h after it was made', b => { b.lane('x', { h: -10 }); b.park('x', 'waits for dash-speed S13', { h: -9.9, by: 'checkin' }); b.stages('x', ['S13'], 'RM-b-82'); },
    row('parked', 'Parked by the check-in: waits for dash-speed S13', 'the controller', null, null, 'parked')],
  // 22 December, cache-warm: "Parked by the check-in, indefinitely: ... go back to the owner after a week of nor..." - the end of a park's reason is what it waits for, here a date ten days past
  ['45c a park whose reason names what it waits for at its end: the whole of it, in one line', b => { b.lane('x', { h: -10 }); b.park('x', PARKED45, { h: -9.9, by: 'checkin' }); },
    row('parked', 'Parked by the check-in: S1 is a report only; the pings (S2 and S3) go back to the owner after a week of its readings, which is about 13 December. Until then nothing starts', 'the controller', null, null, 'parked')],
  ['45d the same park, set beside a run that runs', b => { b.lane('x', { h: -10 }); b.live(b.run('x', null, { h: -0.5 }), { hb_age_ms: 5000 }); b.park('x', PARKED45, { h: -0.4, by: 'checkin' }); },
    row('running', 'RUN-1 running stage S1 (claude opus high)', 'nobody', 'RUN-1', 'S1', 'running',
      [['record', null, 'the lane record says parked by the check-in: S1 is a report only; the pings (S2 and S3) go back to the owner after a week of its readings, which is about 13 December. Until then nothing starts']])],
  // ---- S2a (PLAN section 7, checklist items 2 and 4 to 7): F18 and lane-words' rules (closure.mjs laneSays, PR #407; CHECK-C1 R6) moved here ----
  // F18 (stuck-rule): the drop is stamped before the MERGE run's end - a record's event time, never a probe's read time, so Archive is offered
  ['33b the same, the drop stamped before the merge run\'s end (F18)', b => { b.lane('x', { h: -70 }); const r1 = b.run('x', 'done', { h: -60 }); const d = b.dlv('x', r1, { h: -59 }); b.pr(d, 352, -58); b.merged(d, 352, -57);
    const r2 = b.run('x', 'done', { stage: 'S2', h: -50 }); b.done(d, r2, -49.4); b.pr(d, 363, -49); const r3 = b.run('x', 'done', { stage: 'MERGE', h: -48 }); b.dropDlv(d, 'DEC-a-840: S2 dropped, PR #363 closed', -47.8); b.stages('x', []);
    b.git(-1, { [r3]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); },
  row('finished', 'Finished: dropped - DEC-a-840: S2 dropped, PR #363 closed (kept on branch norn/b/x)', 'Norn', 'RUN-3', 'MERGE', 'old',
    [['delivery', 'RUN-2', 'dropped - DEC-a-840: S2 dropped, PR #363 closed (kept on branch norn/b/x)'], IN(5, 8), ['before', 'RUN-1', 'done, landed as PR #352']], ['archive'])],
  // the queued run that starts next is the subject (2.2), whatever its id: the one the walk puts first, and never one that waits for another run
  // of the lane; the later stages are facts beside it. The newest id named S3 as next while S2 was (11 lanes, 319 min in five days of logs)
  ['46a two queued runs: the one that starts next is the subject, the other is said', b => { b.lane('x', { h: -3 }); const r1 = b.queue('x', { h: -2 }); b.walk(r1, false, [CAP]); b.queue('x', { stage: 'S2', h: -1 }); },
    row('held', 'Queued: RUN-1 (stage S1), waits for a free slot', 'Norn', 'RUN-1', 'S1', 'waiting', [['hold', 'RUN-1', 'waits for a free slot'], ['queued', 'RUN-2', 'since 17:00Z']])],
  ['46a2 a chain queued out of order: the run whose gate names the lane\'s other queued run is not next', b => { b.lane('x', { h: -3 }); b.queue('x', { stage: 'S3', h: -2, data: { after: [{ kind: 'run', id: 'RUN-2', state: 'done' }] } }); const r2 = b.queue('x', { stage: 'S2', h: -1 }); b.walk(r2, true); b.walk('RUN-1', false, ['after run:RUN-2:done unmet']); },
    row('starting', 'Queued: RUN-2 (stage S2), starts at the next fill', 'Norn', 'RUN-2', 'S2', 'waiting', [['queued', 'RUN-1', 'since 16:00Z']])],
  ['46a3 two queued runs, the walk puts the newer one first', b => { b.lane('x', { h: -3 }); const r1 = b.queue('x', { stage: 'S9', h: -2 }), r2 = b.queue('x', { stage: 'S2', h: -1, data: { priority: 'P1' } }); b.walk(r2, true, [], 1); b.walk(r1, false, ['cap max_claude_workers: kept for RUN-2 (fill order per cap)'], 2); },
    row('starting', 'Queued: RUN-2 (stage S2), starts at the next fill', 'Norn', 'RUN-2', 'S2', 'waiting', [['queued', 'RUN-1', 'since 16:00Z']])],
  // R6 row 4: the machine's CPU / memory gate (waitwords code busy) is a slot wait
  ['46b a queued run behind the CPU gate', b => { b.lane('x', { h: -1 }); const r1 = b.queue('x'); b.walk(r1, false, ['resources: CPU busy 97 % > fill.max_cpu_pct 90']); },
    row('held', 'Queued: RUN-1 (stage S1), waits for a free slot', 'Norn', 'RUN-1', 'S1', 'waiting', [['hold', 'RUN-1', 'waits for a free slot']])],
  // R6 rows 5 and 7: the walk's row says paused though no PAUSED file was read; a PAUSED file that names no one
  ['46c the fill walk says paused, no PAUSED file read', b => { b.lane('x', { h: -3 }); const r1 = b.queue('x'); b.walk(r1, false, ['PAUSED queue (C:/s/PAUSED)']); },
    row('paused', 'Paused (the PAUSED file names no one) until resumed (norn resume): no reason given; then RUN-1 (stage S1) starts at a fill', 'whoever set the PAUSED file', 'RUN-1', 'S1', 'waiting',
      [['hold', null, 'the lane\'s queued run waits behind the PAUSED file']], ['resume'])],
  ['46d a PAUSED file that names no one', b => { b.lane('x', { h: -3 }); const r1 = b.queue('x'); b.walk(r1, false, ['PAUSED queue (C:/s/PAUSED)']); b.pause(null, 'release freeze'); },
    row('paused', 'Paused (the PAUSED file names no one) until resumed (norn resume): release freeze; then RUN-1 (stage S1) starts at a fill', 'whoever set the PAUSED file', 'RUN-1', 'S1', 'waiting',
      [['hold', null, 'the lane\'s queued run waits behind the PAUSED file (mode queue)']], ['resume'])],
  // R6 rows 10 and 11: a DIR id with no home letter is a ruling; a review that acted (it cites more than the run and its reviewer) rules too
  ['47a a review that cites a DIR id', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'tests red' }); b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'patches on main', took: null, reachable: null } }); b.review(r1, ['DIR-12']); b.noRoadmap(); },
    row('idle', 'Idle: S1 landed on main (RUN-1, stopped; DIR-12); next stage unknown (the roadmap is not read yet)', 'the controller', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', 'landed on main (stopped; DIR-12)']])],
  ['47b a review that acted, citing no ruling id', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'tests red' }); b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'patches on main', took: null, reachable: null } }); b.review(r1, ['MAIL-b-7']); b.noRoadmap(); },
    row('idle', 'Idle: S1 landed on main (RUN-1, stopped); next stage unknown (the roadmap is not read yet)', 'the controller', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', 'landed on main (stopped)']])],
  // R6 row 12 (rate-override once the scan is fixed): stopped before it made a commit, ruled - closed
  ['47c a stopped run that made no commit, ruled', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'prerequisite missing' }); b.git(-5, { [r1]: { own: 0, on_main: 'none', how: null, took: null, reachable: true } }); b.review(r1, ['DEC-b-238']); b.stages('x', []); },
    row('finished', 'Finished: S1 made no commit (RUN-1, stopped; DEC-b-238)', 'Norn', 'RUN-1', 'S1', 'today', [['work', 'RUN-1', 'made no commit (stopped; DEC-b-238)'], IN7], ['archive'])],
  // R6 row 13: a git landing names what took it - the PR, else the commit (8 characters)
  ['47d landed by git: the commit that took it', b => { const r1 = done1(b); b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'on main', took: { sha: '29902d64aa6434d4110f24655bf376e79074fd10', at: iso(-6), pr: null }, reachable: true } }); b.stages('x', []); },
    row('finished', 'Finished: S1 landed as 29902d64 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['work', 'RUN-1', 'landed as 29902d64'], IN7], ['archive'])],
  ['47e landed by git: the PR that took it', b => { const r1 = done1(b); b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'PR merged', took: { sha: null, at: null, pr: 8 }, reachable: null } }); b.stages('x', []); },
    row('finished', 'Finished: S1 landed as PR #8 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['work', 'RUN-1', 'landed as PR #8'], IN7], ['archive'])],
  ['47f landed by git: the merge of a PR', b => { const r1 = done1(b); b.git(-5, { [r1]: { own: 2, on_main: 'yes', how: 'on main', took: { sha: '29902d64aa6434d4110f24655bf376e79074fd10', at: iso(-6), pr: 9 }, reachable: true } }); b.stages('x', []); },
    row('finished', 'Finished: S1 landed as PR #9 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['work', 'RUN-1', 'landed as PR #9'], IN7], ['archive'])],
  // R6 row 14: only a question marked owner_only waits for you; a check-in rules any other (DIR-47), so it waits for the controller
  ['48a a stopped run, an open question a check-in may rule', b => { b.lane('x'); b.run('x', 'stopped', { why: 'tests red' }); b.question('x', 'which of the two layouts?'); },
    row('stopped', `RUN-1 stopped: tests red; ${NO_GIT}; Q-1 "which of the two layouts?" is open`, 'the controller', 'RUN-1', 'S1', 'needs', [['work', 'RUN-1', NO_GIT], ['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"']], ['answer'])],
  ['48b the same question marked owner_only', b => { b.lane('x'); b.run('x', 'stopped', { why: 'tests red' }); b.question('x', 'which of the two layouts?', -2, { owner_only: true }); },
    row('waits-you', 'Waits for you: Q-1 "which of the two layouts?"', 'you', 'RUN-1', 'S1', 'needs', [['work', 'RUN-1', NO_GIT], ['ask', null, 'the lane asks you Q-1 "which of the two layouts?"']], ['answer'])],
  // R6 row 15: a brief the run wrote and nobody queued (an open question of ask kind not-queued) is a next stage: never finished
  ['48c landed, an open not-queued ask', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 418); b.merged(d, 418); b.stages('x', []); b.git(-5, {});
    b.question('x', 'S2 is written, not queued', -2, { ask: { kind: 'not-queued', briefs: ['task-x-S2-brief.md'] } }); },
  row('idle', 'Awaiting queue assignment by the controller: task-x-S2-brief.md (Q-1: written, not queued); S1 landed as PR #418 (RUN-1)', 'the controller', 'RUN-1', 'S1', 'needs',
    [['delivery', 'RUN-1', 'landed as PR #418'], ['ask', null, 'the lane asks you or the controller Q-1 "S2 is written, not queued"']], ['answer'])],
  // the owner, 22 December: a lane whose question is open is not finished (files-view: "Finished ... Norn archives it by itself" for 34.6 h under three open questions)
  ['48c2 landed, an open owner_only question', b => { landed418(b); b.question('x', 'which of the two layouts?', -2, { owner_only: true }); },
    row('waits-you', 'Waits for you: Q-1 "which of the two layouts?"; S1 landed as PR #418 (RUN-1)', 'you', 'RUN-1', 'S1', 'needs', [['delivery', 'RUN-1', 'landed as PR #418'], ['ask', null, 'the lane asks you Q-1 "which of the two layouts?"']], ['answer'])],
  ['48c3 landed, two open questions a check-in may rule', b => { landed418(b); b.question('x', 'which of the two layouts?'); b.question('x', 'one file or two?', -1); },
    row('idle', 'Idle: S1 landed as PR #418 (RUN-1); Q-2 "one file or two?" (+ 1 more) is open', 'you or the controller', 'RUN-1', 'S1', 'needs',
      [['delivery', 'RUN-1', 'landed as PR #418'], ['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"'], ['ask', null, 'the lane asks you or the controller Q-2 "one file or two?"']], ['answer'])],
  ['48c4 the same with S2 planned', b => { landed418(b); b.question('x', 'which of the two layouts?'); b.stages('x', ['S2'], 'RM-1'); },
    row('idle', 'Awaiting queue assignment by the controller: stage S2 of RM-1; S1 landed as PR #418 (RUN-1); Q-1 "which of the two layouts?" is open', 'the controller', 'RUN-1', 'S1', 'needs',
      [['delivery', 'RUN-1', 'landed as PR #418'], ['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"']], ['answer'])],
  ['48c5 landed, the question answered', b => { landed418(b); const q = b.question('x', 'which of the two layouts?', -2, { owner_only: true }); b.answer(q, 'b'); },
    row('finished', 'Finished: S1 landed as PR #418 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'today', [['delivery', 'RUN-1', 'landed as PR #418'], IN7], ['archive'])],
  ['48d parked on an open question a check-in may rule', b => { done1(b); const q = b.question('x', 'which of the two layouts?'); b.park('x', 'waits for Q-1', { q, h: -1.5 }); },
    row('parked', 'Parked by the controller until Q-1 is ruled: "which of the two layouts?"; then the next check-in applies it', 'the controller', 'RUN-1', 'S1', 'needs',
      [['work', 'RUN-1', NO_GIT], ['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"']], ['answer'])],
  ['48e parked on an open owner_only question', b => { done1(b); const q = b.question('x', 'which of the two layouts?', -2, { owner_only: true }); b.park('x', 'waits for Q-1', { q, h: -1.5 }); },
    row('waits-you', 'Waits for you: Q-1 "which of the two layouts?"; parked by the controller until you answer, then the next check-in applies it', 'you', 'RUN-1', 'S1', 'needs',
      [['work', 'RUN-1', NO_GIT], ['ask', null, 'the lane asks you Q-1 "which of the two layouts?"']], ['answer'])],
  // AS4 (RM-b-122): an owner_only ruling a run posted with no options (unshaped) is the controller's to shape first, not yours
  ['48f parked on an unshaped owner_only question', b => { done1(b); const q = b.question('x', 'tighten the hinges later', -2, { owner_only: true, options: [], ask: { run: 'RUN-1', kind: 'ruling' } }); b.park('x', 'waits for Q-1', { q, h: -1.5 }); },
    row('parked', 'Parked by the controller until Q-1 is ruled: "tighten the hinges later"; then the next check-in applies it', 'the controller', 'RUN-1', 'S1', 'parked',
      [['work', 'RUN-1', NO_GIT], ['ask', null, 'the lane asks the controller Q-1 "tighten the hinges later"']], ['answer'])],
  // R6 row 20: a why is one line of at most 100 characters
  ['49 a why of two lines and 130 characters', b => { b.lane('x'); b.run('x', 'stopped', { why: `${'tests red '.repeat(13)}\nand a second line` }); },
    row('stopped', `RUN-1 stopped: ${'tests red '.repeat(13).slice(0, 97)}...; ${NO_GIT}`, 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  // ---- S4b (RM-a-134, the owner reading the runs list; CHECK-C2.md section 3): a stop says its intent - how the run ended, then what
  // is meant by it, then the free why; superseded, withdrawn and discarded are not failed, paused and blocked wait for what clears them
  ['50a stopped by the controller, superseded by a run of another lane; no scan has read it yet', b => kill1(b, () => ({ kind: 'superseded', run: other(b, 'S2') })),
    row('idle', `Idle: RUN-1 stopped by the controller: superseded by RUN-2 (S2); ${NO_GIT}`, 'Norn (the next scan)', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', NO_GIT]])],
  ['50b withdrawn for good before it did anything: no commit, a clean worktree, both read after its end', b => { const r1 = kill1(b, () => ({ kind: 'withdrawn' }), { why: 'the item is cut' }); scan(b, { [r1]: [0, 'none'] }); },
    row('finished', `Finished: RUN-1 stopped by the controller: withdrawn for good - the item is cut; ${NOTHING}`, 'Norn', 'RUN-1', 'S1', 'today', [['work', 'RUN-1', NOTHING], IN7], ['archive'])],
  // Q-b-126 (a): the discard's ruling is the drop ruling for the run's commits off main - nothing asks to open a PR or drop them
  ['50c discarded by a ruling, 2 commits off main: the ruling drops them', b => { const r1 = kill1(b, () => ({ kind: 'discarded', ruling: 'DEC-b-12' })); scan(b, { [r1]: [2, 'no'] }); },
    row('finished', 'Finished: dropped - discarded by DEC-b-12 (2 commits off main)', 'Norn', 'RUN-1', 'S1', 'today', [['work', 'RUN-1', 'dropped - discarded by DEC-b-12 (2 commits off main)'], IN7], ['archive'])],
  // paused until a run ends: Norn says it and who clears it, and says so once that run ended - it resumes nothing by itself (the brief's ruling)
  ['51a paused until an audit on another lane ends: the audit still runs', b => kill1(b, () => ({ kind: 'paused', run: other(b, 'audit') }), { why: 'the audit goes first' }),
    row('paused', `RUN-1 stopped by the controller: paused until RUN-2 (audit) ends - the audit goes first; ${NO_GIT}`, 'RUN-2', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', NO_GIT]])],
  ['51b the same once the audit ended', b => { kill1(b, () => ({ kind: 'paused', run: other(b, 'audit') }), { why: 'the audit goes first' }); b.end('RUN-2', 'done', -0.2); },
    row('stopped', `RUN-1 stopped by the controller: paused until RUN-2 (audit) ends - the audit goes first; RUN-2 ended 17:48Z (done); ${NO_GIT}`, 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  ['52a blocked on a question of its lane that a check-in may rule', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.kill(r1, { kind: 'blocked', q: b.question('x', 'which of the two layouts?', -0.6) }); },
    row('blocked', `RUN-1 stopped by the controller: blocked on Q-1 "which of the two layouts?"; ${NO_GIT}`, 'the controller', 'RUN-1', 'S1', 'needs',
      [['work', 'RUN-1', NO_GIT], ['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"']], ['answer'])],
  ['52b the same once the question is answered', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }), q = b.question('x', 'which of the two layouts?', -0.6); b.kill(r1, { kind: 'blocked', q }); b.answer(q, 'b', -0.2); },
    row('stopped', `RUN-1 stopped by the controller: blocked on Q-1 "which of the two layouts?"; Q-1 is answered; ${NO_GIT}`, 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  // a record older than this stage has no intent: it says so, and never a guessed one
  ['53a a kill recorded with no intent', b => kill1(b, () => null, { why: 'wrong brief' }),
    row('failed', 'RUN-1 stopped by the controller: wrong brief (no intent recorded); nothing queued: the controller decides', 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  ['53b a withdraw recorded with no intent', b => { b.lane('x', { h: -3 }); const r1 = b.queue('x', { h: -2 }); b.withdraw(r1, 'the owner: not needed', -1, null); },
    row('new', 'No run: RUN-1 withdrawn: the owner: not needed (no intent recorded)', 'the controller', null, null, 'waiting')],
  // "dirty" names the files and the scan that saw them (the page cannot ask git: 0 process starts)
  ['54 withdrawn for good with no commit, 2 uncommitted files left in its worktree', b => { const r1 = kill1(b, () => ({ kind: 'withdrawn' })); scan(b, { [r1]: [0, 'none'] }, { path: 'wt/x', dirty: 2, files: ['src/a.rs', 'src/b.rs'] }); },
    row('stopped', `RUN-1 stopped by the controller: withdrawn for good; ${DIRTY2}`, 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', DIRTY2]])],
  // the case behind RM-a-134 (Sappers RUN-1062 bots, RUN-1064 botnav, as the owner's mail tells it): the auto-resume of a hand-off, killed
  // by the controller 18 s after its start because a Fable audit (RUN-1066) goes first. It made no commit - the work is the hand-off
  // run's, on the lane's branch - yet the rows read "killed / waits-for-review" and "killed / dirty (1 uncommitted file)"
  ['55a Sappers RUN-1062: an auto-resume stopped 18 s in until an audit ends, a clean worktree', b => sappers(b, { path: 'wt/x', dirty: 0 }),
    row('paused', `RUN-3 stopped by the controller: paused until RUN-2 (audit) ends - the Fable audit goes first; ${NOTHING}`, 'RUN-2', 'RUN-3', 'A1r', 'waiting', [['work', 'RUN-3', NOTHING]])],
  ['55b Sappers RUN-1064: the same with 1 uncommitted file at the scan', b => sappers(b, { path: 'wt/x', dirty: 1, files: ['NOTES.md'] }),
    row('paused', `RUN-3 stopped by the controller: paused until RUN-2 (audit) ends - the Fable audit goes first; ${DIRTY1}`, 'RUN-2', 'RUN-3', 'A1r', 'waiting', [['work', 'RUN-3', DIRTY1]])],
  // norn pause --until: the pause order's own intent, while the run still runs
  ['56 a run paused until an audit ends, still running', b => { b.lane('x'); const r1 = b.run('x', null, { h: -0.4 }); b.pauseRun(r1, SLOT, -0.3, 'controller', { run: other(b, 'audit') }); b.live(r1, { hb_age_ms: 5000 }); },
    row('running', `Paused by the controller until RUN-2 (audit) ends (then norn resume RUN-1): ${SLOT}; RUN-1 hands off, then resumes at the front`, 'nobody', 'RUN-1', 'S1', 'running')],
  // ---- S6 (CHECK-C3 section 6): every reader gets the PR's state - the row the owner must see where a PR waits for them (usage-context
  // and doc-findings-view on 5 December: the page said approve PR #501, STATUS.md "Norn resumes it by itself"), the project's lane rules
  ['57 done, PR #12 open, policy.pr.auto_merge off, not parked', b => { prWait(b, {}, { auto_merge: false }); }, APPROVE12],
  // lane-pr-wait (owner, 8 Dec, code-heat's PR #749: "says open inbox but no message in inbox"): an open PR whose GitHub auto-merge Norn has
  // not asked for yet (its checks red, then running) under policy.pr.auto_merge on is Norn's - it merges the PR once its checks pass
  // (mergeland.mjs autoMergeOpen, the tick) - or, red, its fix run's. It waits for you only where Norn will not merge it: the policy
  // off (57), GitHub refused Norn's ask, a draft (Norn leaves drafts alone)
  ['57a done, PR #12 checks red, auto-merge not asked, the policy on', b => prWait(b, { checks: 'red' }),
    row('landing', `RUN-1 done (S1): ${RED12}`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', RED12]])],
  ['57b the same, its checks running', b => prWait(b, { checks: 'pending' }),
    row('landing', 'RUN-1 done (S1): PR #12: checks running, merges when they pass', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #12: checks running, merges when they pass']])],
  ['57c the same, its checks green', b => prWait(b, { checks: 'green' }),
    row('landing', 'RUN-1 done (S1): PR #12: checks green, Norn merges it on its next tick', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #12: checks green, Norn merges it on its next tick']])],
  // a refusal that names no setting is GitHub's of the moment: Norn asks again on a new head, or within the hour (mergeland.mjs askAgain). It read "Waits for you: approve"
  ['57d the same once GitHub refused Norn\'s auto-merge ask', b => { prWait(b, { checks: 'green' }); refuseAuto(b, 12); },
    row('landing', `RUN-1 done (S1): ${AGAIN12}`, 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', AGAIN12]])],
  // ... and one the repository does not allow is yours: no ask of Norn's will ever pass
  ['57d4 the same, auto-merge not allowed in the repository', b => { prWait(b, { checks: 'green' }); refuseAuto(b, 12, NOT_ALLOWED); },
    row('waits-you', 'Waits for you: merge PR #12 (RUN-1, S1)', 'you', 'RUN-1', 'S1', 'needs', [['delivery', 'RUN-1', `PR #12 open: auto-merge refused (${NOT_ALLOWED}) - merge it on GitHub`]])],
  // GitHub refuses the ask over a failed required check too: that PR needs its fix run, not your approval (buildprune's PR #921: 12.4 h, 14 December)
  ['57d1 the same refusal over red checks', b => { prWait(b, { checks: 'red' }); refuseAuto(b, 12, FAILED12); },
    row('landing', `RUN-1 done (S1): ${RED12}`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', RED12]])],
  ['57d3 checks red with GitHub auto-merge on', b => prWait(b, { checks: 'red', auto: true }),
    row('landing', `RUN-1 done (S1): ${RED12}`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', RED12]])],
  // PR #349, 21 December: the failed check was run again and GitHub said so, the refusal over it still named a fix run for 28 min; an answer from before the refusal says nothing (57d1)
  ['57d5 its failed check run again since the refusal', b => { const d = prWait(b, { checks: 'red' }); refuseAuto(b, 12, FAILED12); b.prRow(d, { checks: 'pending' }, -0.1); },
    row('landing', 'RUN-1 done (S1): PR #12: checks running, merges when they pass', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #12: checks running, merges when they pass']])],
  // look-pr S4: a hold is no refusal - the controller's or the look verdict moves it, not you, and Norn does not merge it on its next tick
  ['57d2 the same once Norn held its auto-merge for the look verdict', b => { prWait(b, { checks: 'green' }); holdAuto(b, 12); },
    row('landing', `RUN-1 done (S1): ${HELD12}`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', HELD12]])],
  // Norn leaves a draft alone until it is marked ready: the controller's look, not your approval
  ['57e a draft PR, its checks green', b => prWait(b, { checks: 'green', draft: true }),
    row('landing', `RUN-1 done (S1): ${DRAFT12}`, 'the controller', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', DRAFT12]])],
  // a claim on the lane (norn lane claim) holds no open PR: Norn merges it under the hold, and the line says both
  ['57f the lane held for a check, its PR open with the checks running', b => { prWait(b, { checks: 'pending' }); b.claim('x', 'my own look', 480, -2); },
    row('landing', 'RUN-1 done (S1): PR #12: checks running, merges when they pass - the lane is held by the controller until 00:00Z (my own look)', 'Norn', 'RUN-1', 'S1', 'land',
      [['delivery', 'RUN-1', 'PR #12: checks running, merges when they pass'], ['hold', null, 'the lane is held by the controller until 00:00Z (my own look)']])],
  // a merge queued for work the controller holds back: nothing merges it, whatever is queued for it
  ['57g a merge queued for a parked deliverable', b => { const r1 = done1(b); b.parkDlv(b.dlv('x', r1), 'my own check first'); b.queue('x', { stage: 'MERGE' }); },
    row('landing', 'RUN-1 done (S1); its merge RUN-2 is queued; its merge is parked by the controller until it is unparked: my own check first', 'the controller', 'RUN-2', 'MERGE', 'land',
      [['delivery', 'RUN-1', 'its merge is parked by the controller until it is unparked: my own check first']])],
  // a queued merge waits for what the walk says, as any queued run: "its merge RUN-2 is queued - Norn merges it by itself" stood over a login only you can renew
  ['57h a queued merge behind a login', b => mergeHeld(b, 'auth: claude login down since 2026-12-03T17:00:00Z (HTTP 401)'), MERGE_HELD('held: the claude login is down since 2026-12-03 17:00Z; run claude auth login', 'you')],
  ['57i a queued merge that needs a ruling', b => mergeHeld(b, 'needs a ruling: its base is gone'), MERGE_HELD('needs a ruling (the check-in repairs it): its base is gone', 'the controller')],
  ['57j a queued merge that waits for a slot', b => mergeHeld(b, CAP), MERGE_HELD('waits for a free slot', 'Norn')],
  ['57k a queued merge that ended without its login', b => { b.dlv('x', done1(b)); const r2 = b.run('x', null, { stage: 'MERGE', h: -1 }); b.end(r2, 'auth', -0.5, { exit: 1, auth_class: 'login' }); b.queue('x', { stage: 'MERGE', data: { requeue_of: r2 }, h: -0.4 }); },
    row('landing', 'RUN-1 done (S1); its merge RUN-3 is queued, held for login (RUN-2 exited: auth) - run `claude auth login`', 'you', 'RUN-3', 'MERGE', 'land',
      [['delivery', 'RUN-1', 'awaits its merge'], ['hold', 'RUN-3', 'held for login (RUN-2 exited: auth) - run `claude auth login`']])],
  // RUN-b-387 stood queued for 37 min after its build had landed: nothing is left to merge
  ['57l a merge still queued once its build has landed', b => { const d = b.dlv('x', done1(b)); b.pr(d, 5); b.merged(d, 5, -0.2); b.queue('x', { stage: 'MERGE' }); },
    row('held', 'RUN-1 done (S1), landed as PR #5; its merge RUN-2 is queued', 'Norn', 'RUN-2', 'MERGE', 'waiting', [['delivery', 'RUN-1', 'landed as PR #5']])],
  ['58 no run for 5 h in a project whose lanes idle after 4', b => { b.policy({ idle_lanes: { hours: 4 } }); b.lane('x', { h: -5.5 }); },
    row('new', 'Idle: no run for 5 h - start it, park it or archive it', 'the controller', null, null, 'old')],
  // the pin rows: right today by CHECK-C3's probes, held from here (section 2, instances 12, 18 and 11). 59: a done lane that made no
  // commit ages out after the policy's archive days, as before S3a (Q-b-128 a; inbox-pictures, ask-options)
  ['59 a DONE run with no commit, read by the scan after its end', b => { const r1 = done1(b); b.git(-5, { [r1]: { own: 0, on_main: 'none', how: null, took: null, reachable: true } }); b.stages('x', []); },
    row('finished', 'Finished: S1 done (RUN-1), no commit', 'Norn', 'RUN-1', 'S1', 'today', [['work', 'RUN-1', 'no commit'], IN7], ['archive'])],
  ['59b the same 8 days after its end', b => { b.lane('x', { h: -200 }); const r1 = b.run('x', 'done', { h: -194 }); b.git(-5, { [r1]: { own: 0, on_main: 'none', how: null, took: null, reachable: true } }); b.stages('x', []); },
    row('finished', 'Finished: S1 done (RUN-1), no commit', 'Norn', 'RUN-1', 'S1', 'old', [['work', 'RUN-1', 'no commit'], ARCHIVES], ['archive'])],
  ['60a a run the sweep recorded lost 20 min ago', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.lost(r1, 'heartbeat 201 s old', -1 / 3, 'stale'); },
    row('failed', `RUN-1 lost: heartbeat 201 s old; nothing queued: the controller decides`, 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  ['60b the same 30 h ago', b => { b.lane('x', { h: -40 }); const r1 = b.run('x', null, { h: -31 }); b.lost(r1, 'heartbeat 201 s old', -30, 'stale'); },
    row('failed', `RUN-1 lost: heartbeat 201 s old; nothing queued: the controller decides`, 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  // 22 December: a run whose supervisor is gone is relaunched by the next tick; until then it is no failure and asks nobody. Refused, it is the controller's
  ['60c a run whose supervisor process is gone, 3 min ago', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.lost(r1, 'its supervisor (pid 77) is gone', -0.05, 'gone'); },
    row('starting', 'RUN-1 lost: its supervisor (pid 77) is gone; Norn relaunches it at its next tick, or says why not', 'Norn', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', NO_GIT]])],
  ['60c2 the same while you paused everything: the tick does not look', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.lost(r1, 'its supervisor (pid 77) is gone', -0.05, 'gone'); b.pause('owner', 'release freeze', 'all'); },
    row('paused', 'Paused by you until you resume (norn resume): release freeze; then Norn relaunches RUN-1 (lost: its supervisor (pid 77) is gone), or says why not', 'you', 'RUN-1', 'S1', 'waiting', [['work', 'RUN-1', NO_GIT]], ['resume'])],
  ['60d the same, its relaunch refused', b => { b.lane('x'); const r1 = b.run('x', null, { h: -1 }); b.lost(r1, 'its supervisor (pid 77) is gone', -0.05, 'gone'); b.refuse(r1, 'the weekly guard holds starts', -0.03); },
    row('failed', 'RUN-1 lost: its supervisor (pid 77) is gone; not relaunched (the weekly guard holds starts): the controller decides', 'the controller', 'RUN-1', 'S1', 'stopped', [['work', 'RUN-1', NO_GIT]])],
  ['60e a silent run while you paused everything', b => { b.lane('x'); b.live(b.run('x', null, { h: -1 }), { hb_age_ms: 30 * 60e3 }); b.pause('owner', 'release freeze', 'all'); },
    row('running', "RUN-1 running stage S1 (claude opus high) - no heartbeat for 30 min; Norn's sweep judges it once the pause ends", 'nobody', 'RUN-1', 'S1', 'running')],
  ['60f a finished lane past its day, the same pause', b => { b.lane('x', { h: -300 }); const r1 = b.run('x', 'done', { h: -200 }); const d = b.dlv('x', r1, { h: -199 }); b.pr(d, 9, -198); b.merged(d, 9, -197); b.stages('x', []); b.git(-1, {}); b.pause('owner', 'release freeze', 'all'); },
    row('finished', 'Finished: S1 landed as PR #9 (RUN-1)', 'Norn', 'RUN-1', 'S1', 'old', [['delivery', 'RUN-1', 'landed as PR #9'], ['rule', null, 'the lane archives once the pause ends']], ['archive'])],
  ['60g a done build with no pull request yet, the same pause', b => { b.dlv('x', done1(b)); b.pause('owner', 'release freeze', 'all'); },
    row('paused', 'Paused by you until you resume (norn resume): release freeze; then Norn merges RUN-1 (S1)', 'you', 'RUN-1', 'S1', 'waiting', [['delivery', 'RUN-1', 'awaits its merge']], ['resume'])],
  ['60g2 the same on a held lane, accepted by its holder', b => { const d = b.dlv('x', done1(b)); b.done(d, 'RUN-1', -8.9, 'd'.repeat(40)); b.claim('x', 'my own look', 480, -2); b.acceptDlv(d, 'd'.repeat(40)); b.pause('owner', 'release freeze', 'all'); },
    row('paused', 'Paused by you until you resume (norn resume): release freeze; then Norn merges RUN-1 (S1)', 'you', 'RUN-1', 'S1', 'waiting', [['delivery', 'RUN-1', 'awaits its merge'], ['hold', null, 'the lane is held by the controller until 00:00Z (my own look)']], ['resume'])],
  ['60h the same with PR #7, which GitHub merges without Norn', b => { const d = b.dlv('x', done1(b)); b.pr(d, 7); b.prRow(d, { auto: true }); b.pause('owner', 'release freeze', 'all'); },
    row('landing', 'RUN-1 done (S1): PR #7 merges when its checks pass', 'Norn', 'RUN-1', 'S1', 'land', [['delivery', 'RUN-1', 'PR #7 merges when its checks pass']])],
  ['61 S1 landed, S2 stopped with no commit, not reviewed', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 5); b.merged(d, 5); const r2 = b.run('x', 'stopped', { stage: 'S2', why: 'tests red', h: -2 });
    b.git(-1, { [r2]: { own: 0, on_main: 'none', how: null, took: null, reachable: true } }); b.stages('x', []); },
    row('stopped', "RUN-2 stopped: tests red; it made no commit; waits for the controller's ruling", 'the controller', 'RUN-2', 'S2', 'stopped', [['work', 'RUN-2', "it made no commit; waits for the controller's ruling"], ['before', 'RUN-1', 'done, landed as PR #5']])],
  // one project, 21 December: "Finished: resolve landed as PR #352 (RUN-2072)" stood for stage B2. The line names the work; the facts, the claim and the archive stay the newest run's
  ['65a B2 done, its conflict resolved by a second run, merged', b => { const r2 = carried(b, 'B2', 'resolve'); scan(b, { [r2]: [1, 'yes'] }); b.stages('x', []); },
    row('finished', 'Finished: B2 landed as PR #352 (RUN-1)', 'Norn', 'RUN-2', 'resolve', 'today', [['delivery', 'RUN-2', 'landed as PR #352'], IN7], ['archive'])],
  ['65b the same after the fix of its red checks, a stage left', b => { carried(b, 'B2', 'fixci-pr352-r2'); b.stages('x', ['B3'], 'RM-1'); },
    row('idle', 'Awaiting queue assignment by the controller: stage B3 of RM-1; B2 landed as PR #352 (RUN-1)', 'the controller', 'RUN-2', 'fixci-pr352-r2', 'waiting', [['delivery', 'RUN-2', 'landed as PR #352']])],
  ['65c five stages on one pull request', b => { b.lane('x'); let d; for (let i = 1; i <= 5; i++) { const r = b.run('x', 'done', { stage: `S${i}`, h: -20 + 3 * i }); if (d) b.done(d, r, -19.4 + 3 * i); else d = b.dlv('x', r, { h: -16.4 }); } b.pr(d, 9, -4); b.merged(d, 9, -3); b.stages('x', ['S6'], 'RM-1'); },
    row('idle', 'Awaiting queue assignment by the controller: stage S6 of RM-1; S3, S4, S5 and 2 earlier landed as PR #9 (RUN-3, RUN-4, RUN-5)', 'the controller', 'RUN-5', 'S5', 'waiting', [['delivery', 'RUN-5', 'landed as PR #9']])],
  // one project, 17 December: PR #977 merged with STOP1 once STOP1b had ended, so no event names that merge, and "STOP1, STOP1b landed as PR #978" credited the next PR with both
  ['65d PR #7 merged once the next stage had ended, PR #8 merged with that stage', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); const r2 = b.run('x', 'done', { stage: 'S2', h: -3 }); b.done(d, r2, -2.4); b.prRow(d, { state: 'merged', merged: -2.3 }); b.pr(d, 8, -2); b.merged(d, 8, -1); scan(b, { [r2]: [1, 'yes'] }); b.stages('x', []); },
    row('finished', 'Finished: S2 landed as PR #8 (RUN-2)', 'Norn', 'RUN-2', 'S2', 'today', [['delivery', 'RUN-2', 'landed as PR #8'], IN7, ['before', 'RUN-1', 'done, landed as PR #7']], ['archive'])],
  // one project, 23 December: "before that: RUN-2064 (MERGE)" stood under "B2 landed as PR #352 (RUN-2059)", though it ran after RUN-2059; on two more lanes it was a run the line names (65a, 65c)
  ['65e S1 and its merge run, then B2, its merge run and its resolve', b => { b.lane('x'); const d = b.dlv('x', b.run('x', 'done', { h: -20 }), { h: -19.4 }), m1 = b.run('x', 'done', { stage: 'MERGE', h: -19 }); b.pr(d, 7, -18.4); b.merged(d, 7, -18);
    b.done(d, b.run('x', 'done', { stage: 'B2', h: -10 }), -9.4); const m2 = b.run('x', 'done', { stage: 'MERGE', h: -8 }); b.pr(d, 8, -7.4); const r5 = b.run('x', 'done', { stage: 'resolve', h: -5 }); b.done(d, r5, -4.4); b.merged(d, 8, -3);
    scan(b, { [m1]: [0, 'none'], [m2]: [0, 'none'], [r5]: [1, 'yes'] }); b.stages('x', []); },
    row('finished', 'Finished: B2 landed as PR #8 (RUN-3)', 'Norn', 'RUN-5', 'resolve', 'today', [['delivery', 'RUN-5', 'landed as PR #8'], IN7, ['before', 'RUN-1', 'done, landed as PR #7']], ['archive'])],
  // two projects, 23 December: "before that: RUN-b-1947 (S0) done, landed on main (its last commit 6d08b1b)" named the next stage's commit (66a), "RUN-1968 done, landed as PR #332" the run's before it
  // (66b). Neither had made one, and the Runs page said so
  ['66a a probe stage that made no commit, then one whose merge git found', b => { b.lane('x'); const r1 = b.run('x', 'done', { stage: 'S0', h: -12 }), r2 = b.run('x', 'done', { h: -10, head: '6d08b1b' }); b.mergedGit(b.dlv('x', r2), '6d08b1b');
    b.git(-5, { [r1]: NO_COMMIT, [r2]: { own: 4, on_main: 'yes', how: 'on main', took: { sha: '7ecb520d', at: iso(-6), pr: 553 }, reachable: true } }); b.stages('x', []); },
    row('finished', 'Finished: S1 landed as PR #553 (RUN-2)', 'Norn', 'RUN-2', 'S1', 'today', [['delivery', 'RUN-2', 'landed as PR #553'], IN7, ['before', 'RUN-1', 'done, no commit']], ['archive'])],
  ['66b a stage that only looked after the one PR #7 landed, then S2', b => { b.lane('x'); const d = b.dlv('x', b.run('x', 'done', { h: -12 }), { h: -11.4 }), r2 = b.run('x', 'done', { stage: 'S1b', h: -11 }); b.done(d, r2, -10.4); b.pr(d, 7, -10); b.merged(d, 7, -9.5);
    b.done(d, b.run('x', 'done', { stage: 'S2', h: -8 }), -7.4); b.pr(d, 8, -7); b.merged(d, 8, -6); scan(b, { 'RUN-1': [1, 'yes'], [r2]: [0, 'none'], 'RUN-3': [1, 'yes'] }); b.stages('x', []); },
    row('finished', 'Finished: S2 landed as PR #8 (RUN-3)', 'Norn', 'RUN-3', 'S2', 'today', [['delivery', 'RUN-3', 'landed as PR #8'], IN7, ['before', 'RUN-2', 'done, no commit']], ['archive'])],
  ['66c the merge\'s own line names the stage that made a commit', b => { b.lane('x'); const r1 = b.run('x', 'done', { stage: 'S0', h: -12 }), d = b.dlv('x', r1, { h: -11.4 }), r2 = b.run('x', 'done', { h: -10 }); b.done(d, r2, -9.4); b.pr(d, 5); b.merged(d, 5);
    scan(b, { [r1]: [0, 'none'], [r2]: [2, 'yes'] }); b.stages('x', []); },
    row('finished', 'Finished: S1 landed as PR #5 (RUN-2)', 'Norn', 'RUN-2', 'S1', 'today', [['delivery', 'RUN-2', 'landed as PR #5'], IN7, ['before', 'RUN-1', 'done, no commit']], ['archive'])],
  // the lane's own line goes on to ask the deliverable for such a run: the branch still waits for its merge (66d), or landed with a stopped run's commit that the stage's second run accepted (66e)
  ['66d S1 waits for its merge, S2 made no commit', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 7); const r2 = b.run('x', 'done', { stage: 'S2', h: -3 }); b.done(d, r2, -2.4); b.prRow(d, { checks: 'pending' }); scan(b, { [r1]: [2, 'no'], [r2]: [0, 'none'] }); },
    row('landing', 'RUN-2 done (S2): PR #7: checks running, merges when they pass', 'Norn', 'RUN-2', 'S2', 'land', [['delivery', 'RUN-2', 'PR #7: checks running, merges when they pass'], ['before', 'RUN-1', 'done, PR #7: checks running, merges when they pass']])],
  ['66e S1 stopped after its commit, its second run accepted that commit and made none', b => { b.lane('x'); const r1 = b.run('x', 'stopped', { why: 'the wording is mine', h: -10 }), r2 = b.run('x', 'done', { h: -8 }), d = b.dlv('x', r2, { h: -7.4 }); b.pr(d, 344, -7); b.merged(d, 344, -6);
    scan(b, { [r1]: [1, 'yes'], [r2]: [0, 'none'] }); b.review(r1, ['DEC-1']); b.stages('x', []); },
    row('finished', 'Finished: S1 landed as PR #344 (RUN-2)', 'Norn', 'RUN-2', 'S1', 'today', [['delivery', 'RUN-2', 'landed as PR #344'], IN7], ['archive'])],
  // a stage handed off after its commits and its next session only checked them (or accepted them, 66e): 37 stages of two projects by 24 December. The stage before is not "done, no commit" then
  ['66f S1 handed off after its commits, its next session made none, S2 runs', b => { b.lane('x'); const r1 = b.run('x', 'handoff', { h: -12 }), r2 = b.run('x', 'done', { h: -11, resume_of: r1 }), d = b.dlv('x', r2, { h: -10.4 }); b.pr(d, 231, -10); b.merged(d, 231, -9);
    b.live(b.run('x', null, { stage: 'S2', h: -1 }), { hb_age_ms: 5000 }); scan(b, { [r1]: [2, 'yes'], [r2]: [0, 'none'] }); },
    row('running', 'RUN-3 running stage S2 (claude opus high)', 'nobody', 'RUN-3', 'S2', 'running', [['before', 'RUN-2', 'done, landed as PR #231']])],
  // ---- S7 (DEC-b-328, the owner's answers of 5 December). LANE-TRUTH (Q-b-122 b, lane-truth rm29): a lane the check-in or the controller
  // parked after its PR merged moves to Norn and asks nothing (only those two may park: records.mjs refuses the owner's role); its PR
  // still open, the park is its parker's to lift (7a)
  ['62a parked by the check-in after its PR merged', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 29); b.merged(d, 29, -1); b.park('x', 'r2 brief ready', { h: -0.5, by: 'checkin' }); b.stages('x', []); },
    row('parked', 'Parked by the check-in: r2 brief ready; its work is on main', 'Norn', 'RUN-1', 'S1', 'parked', [['delivery', 'RUN-1', 'landed as PR #29']])],
  ['62b the same parked by the controller', b => { const r1 = done1(b); const d = b.dlv('x', r1); b.pr(d, 29); b.merged(d, 29, -1); b.park('x', 'r2 brief ready', { h: -0.5 }); b.stages('x', []); },
    row('parked', 'Parked by the controller: r2 brief ready; its work is on main', 'Norn', 'RUN-1', 'S1', 'parked', [['delivery', 'RUN-1', 'landed as PR #29']])],
  // ---- S2 (lane-pr-wait): a park that names its questions only in its why (no data.q; ctx-1m on 9 Dec, "waits on the owner's Q-b-135
  // ... and Q-b-136", both ruled on 5 Dec) says they are ruled, with the records that ruled them - the parker un-parks or archives it, the
  // owner waits on nothing. One still open keeps today's words; an id no question of the lane has changes nothing
  ['63a parked by the check-in on two questions its why names, both ruled since', b => { b.lane('x', { h: -30 }); const q1 = b.question('x', 'close RM-1?', -29), q2 = b.question('x', 'interim runs?', -29);
    b.park('x', `waits on the owner's ${q1} and ${q2}`, { h: -28, by: 'checkin' }); rule(b, q1, 'a', -5); rule(b, q2, 'b', -5); b.stages('x', ['S2'], 'RM-1'); },
    row('parked', 'Parked by the check-in: waits on the owner\'s Q-1 and Q-2; Q-1 and Q-2 are ruled (DEC-1, DEC-2)', 'the controller', null, null, 'parked')],
  ['63b the same, its why naming one open question', b => { b.lane('x', { h: -30 }); const q = b.question('x', 'which of the two layouts?', -29); b.park('x', `waits for ${q}`, { h: -28, by: 'checkin' }); b.stages('x', ['S2'], 'RM-1'); },
    row('parked', 'Parked by the check-in: waits for Q-1', 'the controller', null, null, 'needs', [['ask', null, 'the lane asks you or the controller Q-1 "which of the two layouts?"']], ['answer'])],
  ['63c the same, one question answered on the dashboard and an id the lane has no question of', b => { b.lane('x', { h: -30 }); const q = b.question('x', 'which of the two layouts?', -29);
    b.park('x', `waits for ${q} and Q-99`, { h: -28, by: 'checkin' }); b.answer(q, 'b', -5); b.stages('x', ['S2'], 'RM-1'); },
    row('parked', 'Parked by the check-in: waits for Q-1 and Q-99; Q-1 is ruled', 'the controller', null, null, 'parked')],
  // ---- 22 December: what a queued stage waits for, by the run it is now and what holds its merge (lanestate.mjs waitsOf)
  ['64a a stage that waits for the merge of another lane, parked', b => { const d = doneY(b); b.parkDlv(d, 'my own check first'); waitsY(b, 'after run:RUN-1:merged unmet'); },
    HELD64('waits for RUN-1 (S1) of lane y to merge; its merge is parked by the controller until it is unparked: my own check first', 'the controller')],
  ['64b the same by its deliverable, refused', b => { const d = doneY(b); b.refuseDlv(d, 'the empty file is not handled'); waitsY(b, 'after dlv:DLV-1:merged unmet'); }, HELD64(`waits for finished work DLV-1 to reach main; ${REFUSED1}`, 'the controller')],
  ['64c the same with nothing in the way', b => { doneY(b); waitsY(b, 'after run:RUN-1:merged unmet'); }, HELD64('waits for RUN-1 (S1) of lane y to merge', 'Norn')],
  ['64d parked by hand, but the stage waits only for the run to be reviewed', b => { const d = doneY(b); b.parkDlv(d, 'my own check first'); waitsY(b, 'after run:RUN-1:reviewed unmet'); }, HELD64('waits for RUN-1 (S1) of lane y to be reviewed', 'Norn')],
  ['64e an automatic lane order behind a parked merge', b => { const d = doneY(b); b.parkDlv(d, 'my own check first'); waitsY(b, 'after (auto): run:RUN-1:merged - 3 files overlap'); },
    HELD64('waits for RUN-1 (S1) of lane y to merge first (an automatic lane order: 3 files overlap); its merge is parked by the controller until it is unparked: my own check first', 'the controller')],
  ['64f the queue entry it waits for runs as RUN-3', b => { b.lane('y'); const q = b.queue('y', { h: -2 }); waitsY(b, `after run:${q}:done unmet`); const r3 = b.run('y', null, { data: { from_queue: q }, h: -0.4 }); b.fill(q, r3, -0.4); }, HELD64('waits for RUN-3 (S1) of lane y to finish', 'Norn')],
  // what the pull request waited for needs, and who does it: "Norn starts it by itself" stood there whatever it was
  ...[['64g', 'closed', { state: 'closed' }, ' closed without a merge: reopen, park or drop it', 'the controller'], ['64h', 'red', { checks: 'red' }, ': checks red, the controller queues its fix run', 'the controller'],
    ['64i', 'yours to approve', {}, ' open, awaits your approval', 'you', { pr: { auto_merge: false } }]].map(([id, what, said, words, who, policy = {}]) =>
    [`${id} a stage that waits for a merge whose PR is ${what}`, b => { b.policy(policy); const d = doneY(b); b.pr(d, 9); b.prRow(d, said); waitsY(b, 'after run:RUN-1:merged unmet'); }, HELD64(`waits for RUN-1 (S1) of lane y to merge; PR #9${words}`, who)]),
  ['64j the same red, by its deliverable, the fix run queued', b => { const d = doneY(b); b.pr(d, 9); b.prRow(d, { checks: 'red' }); waitsY(b, 'after dlv:DLV-1:merged unmet'); b.queue('y', { stage: 'fix-ci' }); }, HELD64('waits for finished work DLV-1 to reach main', 'Norn')],
  // "Norn starts it by itself" stood for 290 min over a merge whose lane was held (3 December): nothing lands there before its holder lets it go
  ['64l a stage that waits for a merge whose lane is held', b => { doneY(b); b.claim('y', 'my own look', 480, -2); waitsY(b, 'after dlv:DLV-1:merged unmet'); },
    HELD64('waits for finished work DLV-1 to reach main; its lane is held by the controller until 00:00Z', 'the controller')],
  // the holder's word to land it lifts that wait
  ['64n the same, accepted by the holder', b => { const d = doneY(b); b.done(d, 'RUN-1', -8.9, 'd'.repeat(40)); b.claim('y', 'my own look', 480, -2); b.acceptDlv(d, 'd'.repeat(40)); waitsY(b, 'after dlv:DLV-1:merged unmet'); }, HELD64('waits for finished work DLV-1 to reach main', 'Norn')],
  // a merge or a repair run on that lane does not: the hold outlasts it. "Norn starts it by itself" stood for 31 min over a CI fix there, and the holder let the lane go 27 min after that run (4 December)
  ...[['64o', 'its merge', 'MERGE'], ['64p', 'its CI fix', 'fix-ci']].map(([id, what, stage]) => [`${id} the same, ${what} queued`, b => { doneY(b); b.claim('y', 'my own look', 480, -2); waitsY(b, 'after dlv:DLV-1:merged unmet'); b.queue('y', { stage }); },
    HELD64('waits for finished work DLV-1 to reach main; its lane is held by the controller until 00:00Z', 'the controller')]),
  ['64m the same with its PR open: GitHub merges it under the hold', b => { const d = doneY(b); b.pr(d, 9); b.prRow(d, { checks: 'pending' }); b.claim('y', 'my own look', 480, -2); waitsY(b, 'after dlv:DLV-1:merged unmet'); },
    HELD64('waits for finished work DLV-1 to reach main', 'Norn')],
  ['64k a stage that waits for a merge the queue met a conflict in', b => { b.skip(doneY(b), 'conflict', `${CONFLICT1}; no run is queued for it`); waitsY(b, 'after dlv:DLV-1:merged unmet'); },
    HELD64(`waits for finished work DLV-1 to reach main; its merge is held up: ${CONFLICT1}; no run is queued for it`, 'the controller')],
];

test('the line of a stage that waits for the merge of a held lane is asked again when that hold ends', () => {
  const { world } = laneFixture(b => { doneY(b); b.claim('y', 'my own look', 480, -2); waitsY(b, 'after dlv:DLV-1:merged unmet'); });
  assert.equal(Date.parse(laneState(laneSnap(world, 'x')).valid_until), NOW + 6 * H);
});

// the plan's "never" column, as far as the reason, the facts and the acts can show it (the page's row joins in S2b)
// S4b: a stop that says its intent is never a bare "killed", never "failed", and never says no intent was recorded
const STOP_NEVER = [/killed/, /failed/, /no intent recorded/];
const NEVER = { 1: [/stopped at/, /3 of 3/, /^(?!.*RUN-1).*(merged|PR #414)/], 2: [/queued/, /no runs/], 3: [/ready for archive/i, /finished/i, /archive/i, /waiting/i], 4: [/\blost\b/, /on no branch/],
  5: [/finished/i, /idle/i, /archive/i], '6a': [/off main/, /landed/, /archive/], '7a': [/shipped/], '7b': [/shipped/], 8: [/^Parked/], 9: [/shipped/, /RUN-2.*landed/], 10: [/^Parked/i], 11: [/^Queued/, /RUN-2.*\d of \d/],
  '12a': [/merged/, /approval/], '12b': [/merged/, /approval/, /Norn resumes/, /moves it/], '12f': [/awaits/], '12g': [/awaits/, /merges when/], '12h': [/parked/], '12i': [/awaits/, /Norn/], '12j': [/awaits/, /merges it/], '12k': [/refused/], '12l': [/not checked/], '12n': [/not checked/], '13b': [/\blost\b/, /the controller/], '14a': [/exited/i], 15: [/Norn resumes/, /Parked/], 16: [/Waits for you/], 17: [/finished/i, /archive/i], 18: [/landed/, /finished/i],
  19: [/off main/], '20a': [/stopped/, /\d of \d/], '20b': [/stopped/, /\d of \d/], '20c': [/stopped/, /\d of \d/], 21: [/finished/i, /archive/i], 22: [/stopped at/, /\d of \d/],
  '26a': [/\blost\b/, /no heartbeat/, /stopped/i], '26b': [/\blost\b/, /no heartbeat/, /stopped/i], '26c': [/\blost\b/, /no heartbeat/], 27: [/crash/, /\blost\b/, /ended without a result/, /failed/], 28: [/RUN-5/], 32: [/#null/], 33: [/no pull request/, /open-pr/],
  34: [/RUN-1.*landed/], 36: [/next tick/], '37a': [/no run of it known here/], '37b': [/no run of it known here/], '3b': [/no run of it known here/], '37c': [/queued/, /moves it next/], '37e': [/queued/, /ended/], '37f': [/parked/i], '60c': [/the controller/, /failed/], '60d': [/relaunches it/], '38a': [/no stage/, /\(stage/], '38b': [/no stage/], 39: [/No run yet/, /^then /],
  43: [/no run of it known here/, /At another home/], 44: [/Finished/, /archive/], '45a': [/Idle: no run/, /park it/, /Awaiting queue assignment/], '45b': [/Idle: no run/, /park it/, /Awaiting queue assignment/],
  '48c2': [/Finished/, /archive/], '48c3': [/Finished/, /archive/, /Awaiting/], '48c4': [/Finished/, /archive/], '57d': [/approve|you/i], '57d1': [/approve/i], '57d3': [/merges when/], '57e': [/approve|you/i], '57g': [/Norn/], '64a': [/Norn/], '64b': [/Norn/], '64c': [/parked|refused/], '64d': [/parked/], '64f': [/RUN-1\b/],
  '50a': STOP_NEVER, '50b': [...STOP_NEVER, /waits for/], '50c': [...STOP_NEVER, /open a pull request/, /open-pr/], '51a': [...STOP_NEVER, /the controller decides/], '51b': STOP_NEVER, '52a': STOP_NEVER, '52b': STOP_NEVER, '53a': [/killed/, /paused|blocked|superseded|withdrawn|discarded/],
  '53b': [/for good/], 54: STOP_NEVER, '55a': [...STOP_NEVER, /review/, /uncommitted/], '55b': [...STOP_NEVER, /review/, /dirty/],
  57: [/Norn resumes/, /not read/], 58: [/No run yet/, /Awaiting/], 59: [/landed/], '59b': [/landed/], '62a': [/Norn resumes/, /moves it/], '62b': [/Norn resumes/, /moves it/], '60a': [/crash/, /^(?!.*heartbeat 201).*lost/], '60b': [/crash/], 61: [/Finished/, /landed as PR #5;/],
  '63a': [/waits for you/i, /until Q-/], '63c': [/Q-99 is ruled|Q-1 and Q-99 are ruled/] };
function checkRow(st, want, name) {
  assert.deepEqual({ ...Object.fromEntries(Object.keys(want).map(k => [k, st[k]])), facts: st.facts.map(({ key, run, words }) => ({ key, run, words })) }, want);
  for (const f of st.facts) {
    assert.ok(f.src && 'at' in f && 'stage' in f, `${f.key}: a fact carries its source and its time`);
    if (f.run === null) assert.match(f.words, /the lane/, `${f.key}: a fact with no run is the lane's and says so`);
    else if (f.run === st.run) assert.equal(factWords(f, st), f.words, `${f.key}: the subject's own fact needs no name`);
    else { assert.ok(['before', 'withdrawn', 'running', 'queued', 'next', 'after'].includes(f.key) || isMergeStage(st.stage), `${f.key} of ${f.run}: another run's fact is a before / withdrawn / running / queued / next / after fact`);
      assert.ok(factWords(f, st).includes(f.run), `${f.key}: another run's fact is printed with its run`); }
  }
  for (const re of NEVER[name.split(' ')[0]] ?? []) for (const l of [st.reason, ...st.facts.map(f => factWords(f, st)), ...st.acts]) assert.doesNotMatch(l, re, 'the plan\'s never column');
}
for (const [name, build, want, lane = 'x'] of SCENARIOS) test(`lane state ${name}`, () => checkRow(laneState(laneSnap(laneFixture(build).world, lane)), want, name));
const said = ({ state, reason, who, group, acts }) => ({ state, reason, who, group, acts });
for (const [name, build, , lane = 'x'] of SCENARIOS) test(`lane row ${name}: the Lanes row carries the lane's state and the page prints it (check 3)`, () => {
  const { world } = laneFixture(build), st = laneState(laneSnap(world, lane)), row = laneRows(world, { all: true }).find(l => l.name === lane);
  assert.deepEqual(said(row.st), said(st));
  assert.deepEqual([row.line, row.run, row.said.map(f => [f.key, f.words])], [stateLine(st), st.run, st.facts.map(f => [f.key, factWords(f, st)])]);
  const html = lanesPart({ lanes: [{ ...row, project: 'p' }] }, { laneShow: [st.group], now: NOW }), line = /<div class="lnow small" title="([^"]*)"><span class="prose pinline">/.exec(html)?.[1];
  assert.equal(line, esc(row.line), 'the now line is the state line (readable-text S4: its body through the inline renderer, its title as written)');
  assert.match(html, new RegExp(`<section class="lgroup g-${st.group}"`), 'the row sits in the group of its state');
  // S2b: every fact is on the row in factWords' words, but one the line already says in the same words (the subject's own hold); a work or
  // delivery fact sits in the work cell, and only one with a tone has a mark; no pip is lit but by the state's own delivery fact
  for (const f of row.said) if (!f.in_line || ['work', 'delivery'].includes(f.key)) assert.ok(html.includes(esc(f.words)), `the ${f.key} fact is printed: ${f.words}`);
  const cell = row.said.filter(f => ['work', 'delivery'].includes(f.key));
  assert.equal((html.match(/<div class="lwork small">/g) ?? []).length, cell.length, 'one work cell per work / delivery fact');
  assert.equal((html.match(/class="cmark"/g) ?? []).length, cell.filter(f => f.tone).length, 'a mark only on a work / delivery fact with a tone');
  assert.equal(/<i class="on/.test(html), row.said.some(f => f.track && !['dropped', 'superseded', 'reverted'].includes(f.track.step)), 'the PR track is the delivery fact\'s');
  assert.doesNotMatch(html, /stopped at \d+ of \d|items done/, 'no line of another reader of progress');
  assert.equal(/class="primary" data-act="archive"/.test(html), st.acts.includes('archive'), 'Archive leads only when it is an act of the state');
  // the never column on the whole row: every text the row's article prints, piece by piece (a regex of the column is written for one
  // line), closed and open. Two parts are not the state's and are left out: the run strip and the story's Ran flow print each run's own
  // word ("lost", "crash", "running" of a run are true of that run; the chain is checked on its own by scenarios 28 and 29), and the buttons - an act is
  // checked above as st.acts and the leading Archive, and the ghost Archive is the page's offer on every row that is not archived
  // readable-text S4: the renderer's inline marks (a value, an id) are part of the text they sit in, so they are unwrapped first:
  // "lost: heartbeat <span class="pv">201 s</span> old" is one text, never the piece "lost: heartbeat"
  const art = /<article[^]*<\/article>/.exec(html)[0].replace(/<ol class="lstrip"[^]*?<\/ol>|<div class="lflow"[^]*?<\/div>|<button[^]*?<\/button>|<a class="btn[^]*?<\/a>/g, '')
    .replace(/<span class="pv">([^<]*)<\/span>|<a class="rid [^>]*>([^<]*)<\/a>/g, (m, v, id) => v ?? id);
  const texts = [row.line, ...row.said.map(f => f.words), ...art.split(/<[^>]*>/).map(t => t.trim()).filter(Boolean)];
  for (const re of NEVER[name.split(' ')[0]] ?? []) for (const l of texts) assert.doesNotMatch(l, re, `the never column of the plan, on every text of the row: ${l}`);
});

// lane-pr-wait: the Lanes row of a lane in Needs you names its Inbox row (the world's needs) and its button opens that row; a PR that
// waits for your approval with no Inbox row opens the PR - never an Open Inbox onto an Inbox that holds nothing of the lane
test('lane-pr-wait: a Needs you row opens its Inbox row when the Inbox holds one, else the PR to approve', () => {
  const acts = fx => { const l = laneRows(fx.world, { all: true }).find(x => x.name === 'x'); return [l.inbox, /<div class="rowacts">([^]*?)<\/div>/.exec(rowHtml(fx.world))[1]]; };
  const [none, pr] = acts(laneFixture(b => prWait(b, {}, { auto_merge: false })));
  assert.equal(none, null, 'no Inbox row of the lane');
  assert.match(pr, /^<a class="btn primary" href="https:\/\/github\.com\/o\/r\/pull\/12" target="_blank" rel="noopener">Open PR<\/a>/, 'approve PR #12: Open PR first');
  assert.doesNotMatch(pr, /Open Inbox|cw-panel/, 'no Open Inbox');
  let d; const [id, inbox] = acts(laneFixture(b => { d = prWait(b, {}, { auto_merge: false }); b.needs('x', [d]); }));
  assert.equal(id, d, 'the row names the Inbox row');
  assert.match(inbox, new RegExp(`^<button class="primary" data-act="cw-panel" data-id="${d}">Open Inbox</button>`), 'Open Inbox, on that row of the window\'s panel');
});

test('lane state 63a at a home whose id holds a digit: the questions its why names (Q-b2-n) are read like any other', () => {
  const world = JSON.parse(JSON.stringify(laneFixture(SCENARIOS.find(s => s[0].startsWith('63a '))[1]).world).replace(/\b(Q|DEC|RM)-(?=\d)/g, '$1-b2-'));
  world.home.id = 'b2';
  assert.equal(laneState(laneSnap(world, 'x')).reason, 'Parked by the check-in: waits on the owner\'s Q-b2-1 and Q-b2-2; Q-b2-1 and Q-b2-2 are ruled (DEC-b2-1, DEC-b2-2)');
});

// S4a (PLAN 2.3 rules 3 to 5): a run's progress is its own. An ended run's count is the one its `norn done` wrote into its result and
// its end record keeps; a queued run has none, whatever the lane's one notes file says (the 3 December row); the notes are never asked
// for an ended run, so a later stage that rewrites them changes nothing of it
const progOf = world => laneState(laneSnap(world, 'x')).facts.filter(f => f.key === 'progress').map(f => [f.run, f.words, f.src]);
const fileOf = (fx, rel) => fs.readFileSync(path.join(fx.state, rel), 'utf8'), built = n => laneFixture(SCENARIOS.find(s => s[0].startsWith(`${n} `))[1]);
const rowHtml = world => { const row = laneRows(world, { all: true }).find(l => l.name === 'x'); return lanesPart({ lanes: [{ ...row, project: 'p' }] }, { laneShow: [laneState(laneSnap(world, 'x')).group], now: NOW }); };
test('lane state 1, 11, 22: a run\'s count is its own record\'s - none for a queued run, the done run\'s kept when the notes go on to S2 (S4a)', () => {
  // 1: RUN-1's `norn done` counted 3 of 3 into its result and its end; RUN-2, queued with a 3-item brief on the same notes, has no count
  const one = built(1), its = one.world.items;
  assert.deepEqual([its['RUN-1'].end.stated, its['RUN-2'].end ?? null], [{ done: 3, total: 3, not_done: 0, not_stated: 0 }, null]);
  assert.deepEqual(progOf(one.world), []);
  assert.doesNotMatch(rowHtml(one.world), /stopped at|\d of \d/, 'the lane row says no count, of RUN-2 or of RUN-1');
  const p2 = runProgress(its['RUN-2'], { runs: its, brief: fileOf(one, 'briefs/x-S2.md'), notes: fileOf(one, 'notes/x/NOTES.md'), notes_at: iso(-9.5), now: NOW });
  assert.deepEqual([p2.line, p2.items], ['', []], 'a queued run has no progress line');
  // 2 with the notes rewritten for S2 after RUN-2 was withdrawn: RUN-1 is the subject again and its count is still its record's
  const S2 = '# x S2\n\n## Checklist\n1. done - one\n', two = laneFixture(b => { const r2 = dec3(b); b.withdraw(r2, 'fixed by #424'); b.notes('x', S2, -0.1); }), its2 = two.world.items;
  assert.deepEqual(progOf(two.world), [['RUN-1', '3 of 3', 'records']]);
  const p1 = runProgress(its2['RUN-1'], { runs: its2, brief: fileOf(two, 'briefs/x-S1.md'), notes: S2, notes_at: iso(-0.1), now: NOW });
  assert.deepEqual([p1.line, p1.items], ['3 of 3', []], 'the line is the record\'s; notes that no longer state its items show none');
  // 11: the merge's row says the build's count, read from the build's record
  assert.deepEqual(progOf(built(11).world), [['RUN-1', '3 of 3', 'records']]);
  // 22: a brand-new lane's queued run, a 2-item brief, empty notes - no count, never "stopped at 0 of 2"
  const nn = built(22), r22 = nn.world.items['RUN-1'], p22 = runProgress(r22, { runs: nn.world.items, brief: fileOf(nn, 'briefs/x-S1.md'), notes: '', notes_at: iso(-0.6), now: NOW });
  assert.deepEqual([progOf(nn.world), p22.line, p22.items], [[], '', []]);
  assert.doesNotMatch(rowHtml(nn.world), /stopped at|\d of \d/);
});

// S4a (PLAN rows 28 and 29, C1 8.4): the lane's run chain by stage (lanes.mjs stripsOf). A bead says what it continues - link handoff |
// round, of, round - and a filled queue entry is no bead; the Ran flow (pages/lanes.mjs flow) marks each run's start before its id,
// "fresh start" for a run that continues none, and draws the run's own shape at its end
const chainOf = build => { const { world } = laneFixture(build), row = laneRows(world, { all: true }).find(l => l.name === 'x');
  return { row, runs: row.runs.map(r => [r.id, r.stage, r.link, r.of, r.round]), html: rowHtml(world) }; };
// each Ran line: its stage and, per run, the start mark before it and its id; each strip bead: its id and whether it is joined to the one before
const flowsOf = html => [...html.matchAll(/<div class="lflow" aria-label="Lane flow, stage ([^"]+)">([^]*?)<\/div>/g)].map(([, stage, h]) => [stage, [...h.matchAll(/<span class="fl-j[^"]*"[^>]*>([^<]*)<\/span><span class="fl-run[^"]*"><b>([^<]+)<\/b>/g)].map(m => [m[1], m[2]])]);
const beadsOf = html => [.../<ol class="lstrip"[^]*?<\/ol>/.exec(html)[0].matchAll(/<li class="bd t-[a-z]+( cont)?" title="(RUN-\d+)/g)].map(m => [m[2], !!m[1]]);
test('lane chain 28: two stages on one lane, a line each - the rounds counted, the hand-off joined, the filled queue entry no bead (S4a)', () => {
  const { row, runs, html } = chainOf(chain28);
  assert.deepEqual(runs, [['RUN-1', 'S5', null, null, 1], ['RUN-2', 'S5', 'round', 'RUN-1', 2], ['RUN-3', 'S5', 'handoff', 'RUN-2', 2], ['RUN-6', 'S5', 'round', 'RUN-1', 3],
    ['RUN-4', 'S13', null, null, 1], ['RUN-7', 'S13', 'round', 'RUN-4', 2]], 'S5 then S13 (each stage by its newest run), RUN-5 filled into RUN-7 is none');
  assert.deepEqual(row.runs.filter(r => r.min == null).map(r => [r.id, r.word]), [['RUN-6', 'queued']], 'a queued run has run no minute');
  assert.deepEqual(flowsOf(html), [['S5', [['· fresh start', 'RUN-1'], ['· round 2 of RUN-1', 'RUN-2'], ['⇢ hand-off', 'RUN-3'], ['· round 3 of RUN-1', 'RUN-6']]],
    ['S13', [['· fresh start', 'RUN-4'], ['· round 2 of RUN-4', 'RUN-7']]]]);
  assert.deepEqual(beadsOf(html), [['RUN-1', false], ['RUN-2', false], ['RUN-3', true], ['RUN-6', false], ['RUN-4', false], ['RUN-7', false]]);
  assert.doesNotMatch(html, /RUN-5/, 'the queue entry is no run of the row');
});
test('lane chain 29: a first run that handed off - no hand-off before its id, its hand-off mark at its end, joined to its resume (S4a)', () => {
  const { runs, html } = chainOf(first29);
  assert.deepEqual(runs, [['RUN-1', 'S1', null, null, 1], ['RUN-2', 'S1', 'handoff', 'RUN-1', 1]]);
  assert.deepEqual(flowsOf(html), [['S1', [['· fresh start', 'RUN-1'], ['⇢ hand-off', 'RUN-2']]]]);
  assert.deepEqual(beadsOf(html), [['RUN-1', false], ['RUN-2', true]]);
  // the hand-off shape as the page draws it (RUN-1's bead): in the flow it stands after RUN-1's id, and only the hand-off into RUN-2 follows it
  const ho = /<li class="bd t-handoff"[^>]*>[^]*?(<svg[^]*?<\/svg>)/.exec(html)[1], flow = /<div class="lflow"[^>]*>([^]*?)<\/div>/.exec(html)[1], at = flow.indexOf('<b>RUN-1</b>'), end = flow.indexOf(ho);
  assert.ok(at > 0 && end > at, 'RUN-1\'s mark is at its end'); assert.doesNotMatch(flow.slice(0, at), /<svg|hand-off/, 'no mark, no hand-off at RUN-1\'s left');
  assert.equal(flow.slice(end + ho.length, flow.indexOf('<b>RUN-2</b>')), '</span><span class="fl-j cont" title="the next session of RUN-1">⇢ hand-off</span><span class="fl-run t-running">');
});

// Check 4 (S3a, archive): the tick's act on a lane is the lane's answer (PLAN 2.5 rule 9). The real tick runs on the fixture's own
// state dir - its records, its branches.json, the roadmap as the fixture set it; git answers nothing (no repo is behind a fixture) -
// and archives the lane exactly when tickArchives says so of its state, never without the archive act: now, and 8 days on, when every
// archive day has passed. An archive is a record, so each tick gets a fresh fixture. Fixtures only: no tick here runs on a live state
const ticked = (build, lane, now) => { const fx = laneFixture(build), out = tickLanes(fx.state, { now, git: () => null, roadmap: fx.world.roadmap });
  return { st: laneState(laneSnap({ ...fx.world, now }, lane)), out, archived: loadState(fx.state).items[`L:${lane}`]?.state === 'archived' }; };
for (const [name, build, , lane = 'x'] of SCENARIOS) test(`lane tick ${name}: the tick archives the lane exactly when its state says Norn does (check 4)`, () => {
  for (const now of [NOW, NOW + 8 * 24 * H]) {
    const { st, out, archived } = ticked(build, lane, now);
    assert.equal(archived, tickArchives(st, now), `${st.state}: ${st.reason} -> the tick: ${JSON.stringify(out)}`);
    assert.ok(!archived || st.acts.includes('archive'), 'the tick archives only a lane whose state has the archive act');
  }
});
test('the tick archives no lane on a state that rests on a scan older than its run\'s end (2.5 rule 9)', () => {
  // scenario 8's lane - parked, its PR merged: finished - on its archive day, with the scan read after the run's end, and before it
  const lane8 = h => b => { const d = parked7(b); b.merged(d, 12, -0.5); b.stages('x', []); b.git(h, {}); };
  const fresh = ticked(lane8(-0.4), 'x', NOW + 7 * 24 * H), stale = ticked(lane8(-9.8), 'x', NOW), later = ticked(lane8(-9.8), 'x', NOW + 8 * 24 * H);
  assert.deepEqual([fresh.st.state, fresh.st.acts, fresh.archived], ['finished', ['archive'], true]);
  assert.deepEqual(fresh.out, [{ id: 'L:x', rule: 'finished', why: 'Finished: S1 landed as PR #12 (RUN-1) - by the tick' }]);
  assert.deepEqual([stale.st.state, stale.st.acts, stale.archived, stale.out], ['idle', [], false, []]);
  assert.equal(stale.st.reason, 'Idle: S1 landed as PR #12 (RUN-1); its worktree is not checked yet (git facts from 08:12, the run ended 08:30)');
  assert.deepEqual([later.st.state, later.archived, later.out], ['idle', false, []], 'no archive day turns a scan from before the run\'s end into an archive');
  // tickArchives itself: the act, and a rule fact with nothing left to wait for - no act, no rule, a review still due or a day ahead is no archive
  const rule = more => ({ key: 'rule', ...more }), at = (acts, ...facts) => tickArchives({ acts, facts }, NOW);
  assert.deepEqual([at(['archive'], rule()), at([], rule()), at(['archive']), at(['archive'], rule({ after: 'review' })), at(['archive'], rule({ due: iso(1) })), at(['archive'], rule({ due: iso(-1) }))], [true, false, false, false, false, true]);
});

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
  // F7: the rule fact carries the tick's date (the run's end + 7 days), and the answer changes when its day count drops: at the next midnight, for the row counts calendar days
  assert.equal(ok.facts.find(f => f.key === 'rule').due, iso(-9.5 + 7 * 24)); assert.equal(Date.parse(ok.valid_until), NOW + 6 * H);
  // the rule counts days as the calendar does: a due hour later today is said by its hour, one past the next midnight is one day away
  const due = h => laneState(laneSnap(laneFixture(b => { b.lane('x', { h: -200 }); const r1 = b.run('x', 'done', { h: h - 7 * 24 - 1, end: h - 7 * 24 }); const d = b.dlv('x', r1, { h: h - 7 * 24 }); b.pr(d, 9, -100); b.merged(d, 9, -99); b.stages('x', []); b.git(-1, {}); }).world, 'x'));
  assert.deepEqual([2, 8, -1].map(h => { const st = due(h); return [st.facts.find(f => f.key === 'rule').words, stateLine(st).split(' - ')[1], st.valid_until == null ? null : (Date.parse(st.valid_until) - NOW) / H]; }),
    [['the lane archives today at 20:00', 'Norn archives it today at 20:00', 2], ['the lane archives in 1 day (4 Dec)', 'Norn archives it in 1 day (4 Dec)', 6], ['the lane archives at the next tick', 'Norn archives it at the next tick', null]]);
  // ... on the reader's calendar: 02:00Z on 4 December is 20:00 on the 3rd in UTC-6 (23 December: "today at 07:58Z" stood there for 01:58 the next morning), and
  // so is the day a lane was archived. Its line gives the whole recorded reason ("... archived 7 d after its end (policy.done_lanes.archive_days) ..." stood on 137 rows) and names who did it as every other line does
  process.env.TZ = 'America/Chicago';
  try {
    assert.deepEqual([8, 14].map(h => stateLine(due(h)).split(' - ')[1]), ['Norn archives it today at 20:00', 'Norn archives it in 1 day (4 Dec)']);
    const why = 'created by check-in RUN-9, which ended with no run on it (its work went to another lane or nowhere) - by the tick';
    const gone = by => laneFixture(b => { b.lane('x'); record(b.state, { kind: 'lane', ev: 'archive', id: 'L:x', by, data: { why } }, { views: false, now: () => new Date('2026-12-03T01:01:50Z') }); });
    assert.deepEqual(['tick', 'checkin', 'owner'].map(by => laneState(laneSnap(gone(by).world, 'x')).reason), ['Norn', 'the check-in', 'you'].map(who => `Archived 2026-12-02 by ${who}: ${why}`));
  } finally { process.env.TZ = 'UTC'; }
  // F5: an older run whose own deliverable is neither merged, dropped nor superseded keeps the lane idle - a later deliverable's merge is not its
  const two = laneState(laneSnap(laneFixture(b => { b.lane('x', { h: -80 }); const r1 = b.run('x', 'done', { stage: 'refresh', h: -70 }); b.dlv('x', r1, { h: -69 });
    const r2 = b.run('x', 'done', { stage: 'S1b', h: -50 }); const d2 = b.dlv('x', r2, { h: -49, branch: 'norn/b/x-s1b' }); b.pr(d2, 284, -48); b.merged(d2, 284, -47); b.stages('x', []); b.git(-1, {}); }).world, 'x'));
  assert.deepEqual([two.state, two.acts], ['idle', []]); assert.match(two.reason, /RUN-1 \(refresh\) is not closed: awaits its merge$/);
});

// Check 4 (S3b, claims): with no live and no queued run the tick releases a lane's claim as landed where claimFree says so of its
// state (tick.mjs freeWhy; the real pass over a ledger: tests/claim-orphan.test.mjs, tests/claim-release.test.mjs). The scenarios it
// frees, each read against the plan's table and the rule it replaces (the records' shipped rule with its own newest-run guard): the
// subject's work landed by its merged deliverable (2, 4, 8, 32, 34, 36, 38b, 48c), by the scan's commit or PR on main for a done run
// (47d, 47e), by a stopped run's commits on main once a review ruled or acted on it (6b, 47a, 47b). Two verdicts are new: 2 (the old
// guard took the withdrawn queue entry RUN-2 for new work and kept the claim to the lease) and the reviewed git landings (the old
// rule knew a stopped run's landing only by a `runs landed` ruling). Never freed as landed: a lane whose next stage is queued,
// running or ended after an older landing (1, 9, 30), landed work beside uncommitted files (21), a reverted merge (18), work
// dropped (19, 33), a run with no commit (47c), work no scan has read (17), a park that stands over the landing (44, 48d), another
// home's lane (3, 37, 43) - the lease frees those that sit. An open question stands over no landing: its answer starts a new run,
// which claims the lane again (48c2 the owner's, 48c3, 48c4 one the controller may rule)
const FREED = ['2 idle: RUN-1 (S1) landed as PR #414', '4 finished: RUN-1 (S1) landed as PR #9 (its branch was rewritten before the merge)', '6b idle: RUN-1 (S1) landed on main (stopped; DEC-b-9)',
  '8 finished: RUN-1 (S1) landed as PR #12', '12o3 finished: RUN-2 (S2) landed as PR #7', '12o7 finished: RUN-2 (S2) landed as PR #7', '18b finished: RUN-1 (S1) landed on main (merge fffffff)', '31a finished: RUN-1 (S1) landed as PR #418', '31b idle: RUN-1 (S1) landed as PR #418', '31d idle: RUN-1 (S1) landed as PR #418', '32 finished: RUN-1 (S1) landed on main (its last commit 8e221c6)',
  '32b finished: RUN-1 (S1) landed as PR #553', '32c finished: RUN-1 (S1) landed on main (merge 7ecb520)', '32d finished: RUN-1 (S1) landed on main (its last commit 8e221c6)', '32e finished: RUN-1 (S1) landed on main (its last commit 8e221c6)', '33e finished: RUN-2 (S2) landed as PR #5 (stopped; DEC-1)', '33g finished: RUN-3 (S2) landed as PR #10', '34 finished: RUN-2 (S1b) landed as PR #284', '36 finished: RUN-1 (S1) landed as PR #418', '38b finished: RUN-1 landed as PR #408',
  '47a idle: RUN-1 (S1) landed on main (stopped; DIR-12)', '47b idle: RUN-1 (S1) landed on main (stopped)', '47d finished: RUN-1 (S1) landed as 29902d64', '47e finished: RUN-1 (S1) landed as PR #8', '47f finished: RUN-1 (S1) landed as PR #9', '48c idle: RUN-1 (S1) landed as PR #418',
  '48c2 waits-you: RUN-1 (S1) landed as PR #418', '48c3 idle: RUN-1 (S1) landed as PR #418', '48c4 idle: RUN-1 (S1) landed as PR #418', '48c5 finished: RUN-1 (S1) landed as PR #418',
  '60f finished: RUN-1 (S1) landed as PR #9', '65a finished: RUN-2 (resolve) landed as PR #352', '65b idle: RUN-2 (fixci-pr352-r2) landed as PR #352', '65c idle: RUN-5 (S5) landed as PR #9', '65d finished: RUN-2 (S2) landed as PR #8', '65e finished: RUN-5 (resolve) landed as PR #8',
  '66a finished: RUN-2 (S1) landed as PR #553', '66b finished: RUN-3 (S2) landed as PR #8', '66c finished: RUN-2 (S1) landed as PR #5', '66e finished: RUN-2 (S1) landed as PR #344'];
test('lane claim: a claim is released as landed exactly where nothing is left but a next stage or an answer after a landing of its subject run (check 4, claims)', () => {
  const sts = SCENARIOS.map(([name, build, , lane = 'x']) => [name.split(' ')[0], laneState(laneSnap(laneFixture(build).world, lane))]);
  assert.deepEqual(sts.filter(([, st]) => claimFree(st)).map(([n, st]) => `${n} ${st.state}: ${claimFree(st)}`), FREED);
  for (const [n, st] of sts) if (claimFree(st)) {
    assert.ok(['idle', 'finished', 'waits-you'].includes(st.state) && !st.acts.includes('open-pr') && !st.acts.includes('resume'), `${n}: freed only with nothing left to open or resume`);
    assert.ok(claimFree(st).startsWith(`${st.run} `) || isMergeStage(st.stage), `${n}: the landing is the subject run's own (or the build's a merge subject lands)`);
  }
  // scenario 9 by name (claim-orphan): S1 landed as PR #5, S2's run stopped with commits off main - the claim is not released
  const nine = sts.find(([n]) => n === '9')[1];
  assert.deepEqual([nine.state, nine.run, claimFree(nine)], ['off-main', 'RUN-2', null]);
  // the fact's `where` decides, never its words or its tone (C2 4.5): a green fact that is no landing (a run that made no commit), words
  // that say landed on a fact that is none (commits on main that wait for the review), a landing under another state or another key
  const fact = (where, words, more = {}) => ({ key: 'work', run: 'RUN-1', stage: 'S1', tone: 'green', where, words, ...more }), st = (state, ...facts) => claimFree({ state, facts });
  assert.deepEqual([st('finished', fact('landed', 'landed as PR #5')), st('idle', fact('landed', 'landed on main', { stage: null })), st('finished', fact('none', 'no commit')), st('finished', fact('dropped', 'dropped - why', { tone: 'muted' })),
    st('finished', fact('review', 'landed on main')), st('stopped', fact('landed', 'landed as PR #5')), st('parked', fact('landed', 'landed as PR #5')), st('finished', fact('landed', 'landed as PR #5', { key: 'before' })),
    st('idle', fact('unchecked', 'not checked against git yet', { tone: 'amber' }))],
  ['RUN-1 (S1) landed as PR #5', 'RUN-1 landed on main', null, null, null, null, null, null, null]);
  // and the real facts carry it: every lane the pass frees holds a work or delivery fact that is landed
  for (const [n, s] of sts) if (claimFree(s)) assert.ok(s.facts.some(f => ['work', 'delivery'].includes(f.key) && f.where === 'landed'), `${n}: freed on a landed fact`);
});

// Check 4 (S3b, the to-do): norn_inbox and the boot digest's to_act (mcp.mjs controllerTodo) over the fixture's own state dir list a
// lane's parked record and each of its unreviewed ended runs exactly when the lane's state - the same one the Lanes row prints, over
// the files the server reads (laneWorld) - says the controller or its check-in moves the lane next, and never while it is idle (its
// work is on main and it waits for a next stage: nothing to rule on, no park to lift)
// The scenarios that ask, written out and each read against PLAN 2.4's "who moves it next": a run that stopped, failed or left work
// off main (the controller rules), a lane parked by the controller or the check-in (its parker lifts it; 45) - not once its work
// landed (44, 62a: Norn has it, LANE-TRUTH), a ruling the check-in applies (16), a hold or a pause the controller set (23, 26b, 26c). Never asked: a lane that runs,
// is queued or lands by itself, one that waits for you (a question, your Archive), dropped work (19, 33, 50c: Finished), another home's
// lane. The states are read over the fixture's files at its own clock, as the server reads a state dir: the heartbeats are files (S6),
// so a running run reads running there too. S6: a run the sweep recorded lost (60a, 60b) and a stop with no commit (61) ask; lane-pr-wait:
// an open PR whose checks are red under the auto-merge policy (57a, 57d1, 57d3: the controller queues its fix run) or whose auto-merge Norn holds for
// its look verdict (57d2), a merge the controller refused (12i, 12j: the next round is its to start), one that a file nobody committed holds up (12q) or that the queue gave up on (12t, or 12u6: the work it lands after),
// and one under the controller's own hold (12u2 to 12u4)
const ASKS = ['5 off-main, the controller: unreviewed run', '6a stopped, the controller: unreviewed run', '7a parked, the controller: parked lane + unreviewed run', '7b parked, the controller: parked lane + unreviewed run',
  '9 off-main, the controller: unreviewed run', '12e landing, the controller: unreviewed run', '12f landing, the controller: unreviewed run', '12i landing, the controller: unreviewed run', '12j landing, the controller: unreviewed run', '12q landing, the controller: unreviewed run', '12t landing, the controller: unreviewed run', '12u2 landing, the controller: unreviewed run', '12u3 landing, the controller: unreviewed run', '12u4 landing, the controller: unreviewed run', '12u6 landing, the controller: unreviewed run', '12u9 landing, the controller: unreviewed run', '12u11 landing, the controller: unreviewed run', '12z landing, the controller: unreviewed run', '12y stopped, the controller: unreviewed run', '14e handoff, the controller: unreviewed run', '14f handoff, the controller: unreviewed run', '16 applying, the check-in: parked lane + unreviewed run',
  '18 off-main, the controller: unreviewed run', '21 off-main, the controller: unreviewed run', '23 landing, the controller: unreviewed run', '26b paused, the controller: unreviewed run', '26c paused, the controller: unreviewed run',
  '27 blocked, the controller: unreviewed run', '33d stopped, the controller: unreviewed run', '40 stopped, the controller: unreviewed run', '45a parked, the controller: parked lane', '45b parked, the controller: parked lane', '45c parked, the controller: parked lane',
  '48a stopped, the controller: unreviewed run', '48d parked, the controller: parked lane + unreviewed run', '48f parked, the controller: parked lane + unreviewed run', '49 stopped, the controller: unreviewed run',
  // S4b: a stop that waits on a run (51a, 55) or is closed with nothing lost (50b) asks nothing; one whose condition came about, whose commits are off main or that has no intent does
  '51b stopped, the controller: unreviewed run', '52a blocked, the controller: unreviewed run', '52b stopped, the controller: unreviewed run', '53a failed, the controller: unreviewed run',
  '54 stopped, the controller: unreviewed run', '57a landing, the controller: unreviewed run', '57d1 landing, the controller: unreviewed run', '57d3 landing, the controller: unreviewed run', '57d2 landing, the controller: unreviewed run', '57e landing, the controller: unreviewed run', '57g landing, the controller: unreviewed run', '60a failed, the controller: unreviewed run', '60b failed, the controller: unreviewed run', '60d failed, the controller: unreviewed run', '61 stopped, the controller: unreviewed run',
  // lane-pr-wait S2: a park on questions its why names, ruled or not, is its parker's to lift
  '63a parked, the controller: parked lane', '63b parked, the controller: parked lane', '63c parked, the controller: parked lane'];
test('lane to-do: the controller\'s to-do names a lane\'s parked record and unreviewed runs exactly when its state says the controller or the check-in moves it next, an idle lane never (check 4)', () => {
  const MINE = ['the controller', 'the check-in'], seen = { asks: 0, quiet: 0, idle: 0 }, asked = [];
  for (const [name, build, , lane = 'x'] of SCENARIOS) {
    const fx = laneFixture(build), sts = todoLanes(fx.state, { now: NOW }), st = sts.get(lane), items = Object.values(loadState(fx.state).items);
    const mine = items.filter(i => (i.kind === 'lane' && i.state === 'parked' && laneName(i.id, fx.state) === lane) || (i.kind === 'run' && i.data?.lane === lane && ['exited', 'lost', 'killed'].includes(i.state) && !i.review));
    const got = mine.map(i => controllerTodo(i, sts, fx.state)).filter(Boolean);
    if (got.length) asked.push(`${name.split(' ')[0]} ${st.state}, ${st.who}: ${[...new Set(got)].sort().join(' + ')}`);
    for (const i of mine) {
      const want = MINE.includes(st.who) && st.state !== 'idle' ? (i.kind === 'lane' ? 'parked lane' : 'unreviewed run') : null;
      assert.equal(controllerTodo(i, sts, fx.state), want, `${name}: ${i.id} under "${stateLine(st)}"`);
      seen[want ? 'asks' : st.state === 'idle' && MINE.includes(st.who) ? 'idle' : 'quiet']++;
    }
    // with no states handed in, every such record asks (a caller that has no lane answer)
    for (const i of mine) assert.ok(controllerTodo(i), `${name}: ${i.id} asks when no lane state is given`);
  }
  assert.deepEqual(asked, ASKS);
  assert.ok(seen.asks > 10 && seen.quiet > 10 && seen.idle > 0, `every verdict is met: ${JSON.stringify(seen)}`);
});

// Check 5 (S5): one state and one reason per lane on every surface. A real server over one lane had its Lanes row say "lost",
// /api/overview's row "Running" and the strip count it "parked": each had its own rule. Here every scenario's lane is asked of the
// builders the dashboard's routes call - the Runs page's lane cell is the card of the lane's row and prints its one line; the strip
// counts the lane as running or parked exactly where the table's row puts it - and of the two readers of a state dir: STATUS.md's lane line is the table's row's line (another
// home's lane and an archived one have none), and the digest's lane row (the check-in's "act this pass") is that state and that line
// exactly when the controller moves a stopped, failed, off-main or idle-by-rule lane next. S6: both read the fixture's files at its
// clock as the tick hands them over - GitHub's PR answers (deliverables-pr.json), the heartbeats, the project's lane rules, the fill
// walk as the digest's queued rows, the roadmap's items as status.mjs roadItems derives them - and never the table's world. What no
// file holds is named here with the reason, never guessed; there STATUS.md's line names no other who than the row's
const HELD_NOT = { '13a': 'the sweep\'s evidence of a late beat (CPU, output moving): the dashboard asks it live (heartbeat.mjs hbLate)',
  '14b': 'whether a resumed session talked yet: its transcript, read live (handoffs.mjs handoffOf)', '14b2': 'the same of a resume that runs under an id of its own' };
// landings that wait for the controller: a PR closed, red, held for a verdict or a draft, a merge refused, or held up by a file nobody committed or a conflict, its own or that of the work it lands after. Not one they park (12f, 57g) or hold (23) themselves
const ACT_STATES = ['stopped', 'failed', 'off-main', 'handoff'], ACT_LANDS = ['12e', '12i', '12j', '12q', '12t', '12u6', '12u9', '12z', '57a', '57d1', '57d2', '57d3', '57e'], noGit = () => null, crlf = /\r?\n/;
for (const [name, build, want, lane = 'x'] of SCENARIOS) test(`lane surfaces ${name}: the Runs lane cell, the strip, STATUS.md and the digest say the lane's one state (check 5)`, () => {
  const fx = laneFixture(build), st = laneState(laneSnap(fx.world, lane)), line = stateLine(st), rows = laneRows(fx.world, { all: true }).map(l => ({ ...l, project: 'p' })), row = rows.find(l => l.name === lane);
  const card = dash.cardOf(row, null);
  assert.deepEqual([card.state, card.line], [st.state, line], 'the lane card carries the state id and the one line of the row');
  assert.ok(laneCard(card, 'x').includes(`<div class="small lc-line">${esc(line)}</div>`), 'and the Runs page\'s lane cell prints that line');
  if (card.last) assert.ok(laneCard(card, 'x').includes(`<div class="small mute">${esc(card.last)}`), 'and the run before it in the row\'s own words, which begin "before that"');
  assert.deepEqual(dash.laneCounts(lanesState(fx.world, { all: true }).filter(s => s.lane === lane)), { running: +(want.state === 'running'), parked: +(want.group === 'parked') }, 'the strip counts the lane where the table\'s row puts it');
  // the state dir's two readers, over the files at the fixture's clock (no sweep: a silent run stays the record's; the boot is before every
  // run - a CI runner boots minutes before the job, after the fixture's 3 December runs). The digest's queued rows carry the fixture's
  // walk (the tick's digest hands STATUS.md its own walk the same way); a queued run the walk has no row for has none there either
  const items = loadState(fx.state).items, full = digest(fx.state, { policy: fx.policy }, { now: NOW, git: noGit }), walk = fx.world.queue?.rows ?? {};
  const fed = { ...full, sections: { ...full.sections, queued: (full.sections.queued || []).map(({ ready, terms, ...r }) => ({ ...r, ...walk[r.id] })) } };
  const text = buildStatus({ state: fx.state, project: 'p', policy: fx.policy, digest: fed, roadmap: fx.roadItems, budget: {}, now: new Date(NOW), staleMs: 1e15, sweep: { boot: () => 0 }, projectsDir: path.join(fx.state, 'no-projects'), usageJson: {}, cacheFile: path.join(fx.state, 'usage-cache.json') }).text.split(crlf);
  const at = text.findIndex(l => l.startsWith('## Lanes')), mine = text.slice(at + 1, text.indexOf('', at)).filter(l => l.startsWith(`- ${lane}: `)), k = name.split(' ')[0];
  const listed = !['archived', 'away'].includes(st.state);
  if (!HELD_NOT[k]) assert.deepEqual(mine, listed ? [`- ${lane}: ${line}`] : [], 'STATUS.md says the row\'s line and no other');
  else { const fst = lanesState(laneWorld(fx.state, { now: NOW, policy: fx.world.policy }), { all: true }).find(s => s.lane === lane);
    assert.deepEqual([mine, fst.who], [[`- ${lane}: ${stateLine(fst)}`], st.who], `STATUS.md cannot hold ${HELD_NOT[k]}: its line names the row's who`); }
  const asked = st.who === 'the controller' && (ACT_STATES.includes(st.state) || (st.state === 'new' && st.group === 'old') || ACT_LANDS.includes(k));
  const dg = (full.sections.lanes || []).filter(r => items[r.id]?.kind === 'lane' && r.lane === lane && r.rule !== 'at-risk');
  assert.deepEqual(dg.map(r => [r.rule, r.why]), asked ? [[st.state, line]] : [], 'the digest\'s lane row is the row\'s state and line');
});

// The routes themselves, over one real server (dash/server.mjs createDashboard) and state dirs written at today's clock by the records'
// own writer: the routes read the real clock, and a fixture's runs of 3 December are out of every window of the Runs page.
// liveLane() -> { S, lane, park, run (started min minutes ago), beat (a heartbeat now), ev }
function liveLane() {
  const S = mkTmp('lane-s5-', 'norn'), ev = (kind, e, data, { id, by = 'launcher', min = 0 } = {}) => record(S, { kind, ev: e, ...(id ? { id } : {}), by, data }, { views: false, now: () => new Date(Date.now() - min * 60e3) }).id;
  return { S, ev, lane: n => ev('lane', 'create', { name: n }, { id: `L:${n}`, by: 'controller', min: 120 }), park: (n, why) => ev('lane', 'park', { why }, { id: `L:${n}`, by: 'controller', min: 100 }),
    run: (lane, min, stage = 'S1') => ev('run', 'start', { kind: 'worker', executor: 'claude', model: 'opus', effort: 'high', lane, stage, worktree: `wt/${lane}` }, { min }),
    beat: r => { fs.mkdirSync(path.join(S, 'hb'), { recursive: true }); fs.writeFileSync(path.join(S, 'hb', `${r}.hb`), '{}'); } };
}
// dirs: { project name: its state dir } -> { get (a route's JSON), close }
async function served(dirs) {
  const root = mkTmp('lane-s5-dash-'), budgetFile = path.join(root, 'budget.json'); fs.writeFileSync(budgetFile, '{"max_claude_workers":3}\n');
  const projects = Object.entries(dirs).map(([n, state]) => ({ ...loadProject(projectFile(root, n), { home: root, meta: root }), state }));
  const app = createDashboard({ projects, machine: { home: root }, budgetFile, projectsDir: path.join(root, 'claude-projects'), codexDir: path.join(root, 'codex-sessions') });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const get = r => new Promise((res, rej) => { http.get(url + r, { agent: false }, x => { let s = ''; x.setEncoding('utf8'); x.on('data', c => { s += c; }); x.on('end', () => { try { res(JSON.parse(s)); } catch { rej(new Error(`${r}: ${s.slice(0, 200)}`)); } }); }).on('error', rej); });
  return { get, close: async () => { await app.feeds.close(); await app.close(); } };
}
test('lane routes: over a real server /api/lanes, /api/lane, the Runs lane cell (all and live) and /api/strip say one state and one reason of a lane (check 5)', async () => {
  // the lane record says parked and a run runs on it (scenario 10): with a heartbeat now, and silent for an hour (13b: it runs until the sweep judges it); a parked lane with no run (45)
  const mk = (min, beat) => { const b = liveLane(); b.lane('x'); b.park('x', 'wait for the design'); const r = b.run('x', min, 'S2'); if (beat) b.beat(r); return b.S; };
  const quiet = liveLane(); quiet.lane('x'); quiet.park('x', 'wait for the design');
  // and a done lane whose merge met a conflict: the server's own world holds the merge queue's word (mq/why.json) like the state dir's
  const stuck = liveLane(); stuck.lane('x'); const r1 = stuck.run('x', 60); stuck.ev('run', 'end', { exit: 0, outcome: 'done' }, { id: r1, min: 30 });
  stuck.ev('deliverable', 'create', { repo: 'C:/r', branch: 'norn/x', lane: 'x', tip: 'abc1234', run: r1, delivers: 'x' }, { min: 29 }); noteMqWhy(stuck.S, { 'norn/x': { tip: 'abc1234', kind: 'conflict', why: CONFLICT1 } });
  const d = await served({ runs: mk(5, true), silent: mk(60, false), parked: quiet.S, stuck: stuck.S });
  try {
    const WANT = { runs: ['running', { running: 1, parked: 0 }], silent: ['running', { running: 1, parked: 0 }], parked: ['parked', { running: 0, parked: 1 }], stuck: ['landing', { running: 0, parked: 0 }] }, flat = s => s.replace(/\d+ min/, 'n min');
    assert.equal((await d.get('/api/lanes?project=stuck')).lanes[0].line, `RUN-1 done (S1): its merge is held up: ${CONFLICT1} - the controller moves it next`);
    for (const [p, [state, counts]] of Object.entries(WANT)) {
      const q = `project=${p}`, [lanes, lane, agents, live, strip] = await Promise.all([`/api/lanes?${q}`, `/api/lane?${q}&lane=x`, `/api/agents?${q}&window=24h`, `/api/agents?${q}&part=live`, `/api/strip?${q}`].map(d.get));
      const row = lanes.lanes.find(l => l.name === 'x'), one = [row.st.state, flat(row.st.reason), flat(row.line)];
      assert.equal(row.st.state, state, `${p}: the Lanes row - ${row.line}`);
      assert.deepEqual([lane.st.state, flat(lane.st.reason), flat(lane.line)], one, `${p}: /api/lane`);
      const nodes = agents.tree.filter(n => n.lane === 'x'), on = nodes.filter(n => n.state === 'running'), listed = live.tree.filter(n => n.lane === 'x' && n.state === 'running');
      assert.equal(nodes.length, p === 'parked' ? 0 : 1, `${p}: the lane's run is on the Runs page`);
      const card = a => a.lane_cards?.[p]?.x;   // runs-size S2c: each part says the lane's card once, its nodes none
      assert.ok(nodes.every(n => !('lane_card' in n)) && listed.every(n => !('lane_card' in n)), `${p}: no node carries a card`);
      for (const n of nodes) assert.deepEqual([card(agents).state, flat(card(agents).line)], [one[0], one[2]], `${p}: the Runs page's lane cell of ${n.id}`);
      assert.equal(listed.length, on.length, `${p}: the Runs page's live part lists the lane's live run`);   // dash-speed S16: it holds the running runs the gone /api/overview listed
      for (const l of listed) assert.deepEqual([card(live).state, flat(card(live).line)], [one[0], one[2]], `${p}: the live part's lane cell of ${l.id}`);
      assert.deepEqual({ running: strip.strip.running, parked: strip.strip.parked }, counts, `${p}: /api/strip counts the lane as the Lanes page groups it (${row.st.group})`);
    }
  } finally { await d.close(); }
});
test('the Runs row of a run stopped from outside says what is meant by its stop, as its lane line does - never a bare "killed" (S5; CHECK-C2 section 3 item 8; S7 26c)', async () => {
  // paused: RUN-1 killed by the controller until RUN-2 of lane y ends (scenario 51a); bare: a kill whose record holds no intent (53a: a
  // record older than S4b); norn: Norn's own stop for the lane's claim, then the sweep's crash end (27); held: RUN-1 paused by the
  // controller, then recorded lost by the sweep before its hand-off was (26c, Q-b-127 a: the lane's words, chip paused, never "lost")
  const a = liveLane(); a.lane('x'); a.lane('y'); const a1 = a.run('x', 30), a2 = a.run('y', 20, 'S2'); a.beat(a2); a.ev('run', 'kill', { intent: { kind: 'paused', run: a2 }, why: 'the audit goes first' }, { id: a1, by: 'controller', min: 10 });
  const o = liveLane(); o.lane('x'); o.ev('run', 'kill', { why: 'wrong brief' }, { id: o.run('x', 30), by: 'controller', min: 10 });
  const n = liveLane(); n.lane('x'); const n1 = n.run('x', 30); n.ev('run', 'lost', { intent: { kind: 'blocked', lane: 'x' }, why: 'claim taken over' }, { id: n1, min: 10 });
  n.ev('run', 'end', { exit: null, outcome: 'crash', outcome_source: 'sweep', why: 'lost: claim taken over; supervisor and executor gone, no end record' }, { id: n1, min: 9 });
  const h = liveLane(); h.lane('x'); const h1 = h.run('x', 30); h.ev('run', 'pause', { mail: 'MAIL-1', intent: { kind: 'paused', hand: true }, why: SLOT }, { id: h1, by: 'controller', min: 10 });
  h.ev('run', 'lost', { why: 'heartbeat 201 s old', cause: 'stale' }, { id: h1, min: 9 });
  // again: RUN-2 did the stage of the withdrawn RUN-1, so nothing was withdrawn for good
  const g = liveLane(); g.lane('x'); g.ev('run', 'kill', { intent: { kind: 'withdrawn' }, why: 'queued again behind DLV-9' }, { id: g.run('x', 40), by: 'controller', min: 35 }); g.ev('run', 'end', { exit: 0, outcome: 'done' }, { id: g.run('x', 30), min: 5 });
  const d = await served({ paused: a.S, bare: o.S, norn: n.S, held: h.S, again: g.S });
  try {
    // [the Runs row's words, the same intent in the lane's line, the row's chip]
    const WANT = { paused: ['stopped: paused until RUN-2 ends - the audit goes first · by controller', 'stopped by the controller: paused until RUN-2 (S2) ends - the audit goes first'],
      bare: ['stopped: wrong brief (no intent recorded) · by controller', 'stopped by the controller: wrong brief (no intent recorded)'], norn: ['stopped: blocked on lane x - claim taken over', 'stopped by Norn: blocked on lane x - claim taken over'],
      held: [`paused by the controller: ${SLOT}`, 'paused by the controller', ['parked', 'paused']], again: ['stopped; done again by RUN-2 - queued again behind DLV-9 · by controller', 'RUN-2'] };
    for (const [p, [words, laneSays, ch = ['stopped', 'stopped']]] of Object.entries(WANT)) {
      const q = `project=${p}`, [agents, lanes] = await Promise.all([`/api/agents?${q}&window=24h`, `/api/lanes?${q}`].map(d.get)), node = agents.tree.find(x => x.id === 'RUN-1');
      assert.equal(node.stop.says, words.split(' · ')[0], `${p}: the run's node says its stop's intent`);
      assert.ok(lanes.lanes.find(l => l.name === 'x').st.reason.includes(laneSays), `${p}: the lane line says the same intent - ${lanes.lanes.find(l => l.name === 'x').st.reason}`);
      const html = runsPart({ tree: agents.tree, queue: agents.queue, window: agents.window }, { now: Date.now(), project: p }), tr = /<tr class="rrow[^"]*" id="node-RUN-1"[^]*?<!--\/row-->/.exec(html)[0];
      assert.ok(tr.includes(`<td class="rstate" data-label="state">${chip(...ch)}</td>`), `${p}: the row's state chip says ${ch[1]}`);
      if (p === 'held') assert.ok(lanes.lanes.find(l => l.name === 'x').st.reason.includes(SLOT), 'held: the lane line names the same why');
      assert.ok(tr.includes(`<span>${proseLine(words, { project: p })}</span>`), `${p}: the row says (readable-text S4: through the inline renderer) "${words}" - ${tr.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')}`);
      assert.doesNotMatch(tr.replace(/<[^>]+>/g, ' '), /killed|crash|\blost\b/i, `${p}: never a bare "killed", nor the sweep's word for a stop Norn made`);
    }
  } finally { await d.close(); }
});

// "stopped: withdrawn for good - ... Queued again to start after DLV-b-318 has merged" stood on RUN-b-3288, whose stage RUN-b-3291 had done; 9 more still said what they waited for (a run, a lane,
// a resume by hand) after a later run had done the work (23 December)
test('a stopped run whose stage a later run went on with names that run, and a wait is over once the run is dropped', () => {
  const says = (intent, then = () => {}, stage = 'S1') => { const { items } = laneFixture(b => { b.lane('x'); const r1 = b.run('x', null, { stage, h: -2 }); b.kill(r1, intent, { why: 'a slot for lane y', h: -1.5 }); then(b, r1); }).world;
    return dash.stopSaid(items['RUN-1'], runClosure(items['RUN-1'], { items }).followed).says; };
  const next = (outcome, stage = 'S1') => b => { b.run('x', outcome, { stage, h: -1, end: -0.5 }); }, gone = { kind: 'withdrawn' }, hand = { kind: 'paused', hand: true };
  assert.equal(says(gone, next('done')), 'stopped; done again by RUN-2 - a slot for lane y');
  assert.equal(says(hand, next(null)), 'stopped; started again as RUN-2 - a slot for lane y');
  assert.equal(says(hand, b => { b.queue('x', { stage: 'S1', h: -1 }); }), 'stopped; queued again as RUN-2 - a slot for lane y');   // it waits: 83 min once
  assert.equal(says(hand, (b, r) => b.drop(r, 'the item is cut', -1)), 'stopped; dropped later - a slot for lane y');
  // the words stand while nothing went on: no later run, one of another stage, the lane's next merge (it lands other work)
  for (const then of [undefined, next('done', 'S2')]) assert.equal(says(gone, then), 'stopped: withdrawn for good - a slot for lane y');
  assert.equal(says(hand, next('done', 'MERGE'), 'MERGE'), 'stopped: paused until resumed by hand - a slot for lane y');
  assert.equal(says({ kind: 'discarded', ruling: 'DEC-7' }, next('done')), 'stopped: discarded by DEC-7 - a slot for lane y');
});

// the lane rule had the deliverable answer for a run that made no commit, the Runs page did not: 336 runs of two projects read "landed" by the one and "made no commit" by the other (23 December)
test('a run that made no commit: the Runs page says so, and a plan\'s stage (workOn) unless one before it on its stage made some, whatever its lane\'s deliverable says; not reviewed yet, both add that its lane landed', () => {
  const { items, dlvs, git, ...w } = laneFixture(b => { b.lane('x'); const r1 = b.run('x', 'done', { h: -12, data: { base: 'aaaaaaa' }, head: 'aaaaaaa' }), r2 = b.run('x', 'stopped', { stage: 'S2', why: 'moot', h: -11, data: { base: 'aaaaaaa' }, head: 'aaaaaaa' }), r3 = b.run('x', 'stopped', { stage: 'S3', why: 'moot', h: -10, data: { base: 'aaaaaaa' }, head: 'aaaaaaa' });
    const r4 = b.run('x', 'done', { h: -9, data: { base: 'aaaaaaa' }, head: 'ccccccc' }), d = b.dlv('x', r1, { h: -8.4 }); b.done(d, r4, -8.3); b.pr(d, 7, -8); b.merged(d, 7, -7); b.review(r2, ['DEC-1'], -6);
    const r5 = b.run('x', 'handoff', { stage: 'S5', h: -6.9, data: { base: 'ddddddd' }, head: 'eeeeeee' }), r6 = b.run('x', 'done', { stage: 'S5', h: -6.3, resume_of: r5, data: { base: 'eeeeeee' }, head: 'eeeeeee' }); b.done(d, r6, -5.7); b.pr(d, 8, -5.6);
    b.git(-5, { [r1]: NO_COMMIT, [r2]: NO_COMMIT, [r3]: NO_COMMIT, [r4]: { own: 1, on_main: 'yes', how: 'on main', took: { sha: 'ddddddd', at: iso(-7), pr: 7 }, reachable: true }, [r5]: { own: 1, on_main: 'no', how: null, took: null, reachable: true }, [r6]: NO_COMMIT }); }).world;
  const work = workOn({ ...w, items, dlvs, git }), page = r => runClosure(r, { items, facts: git, dlvs: Object.values(dlvs), now: NOW }).words;
  assert.deepEqual(['RUN-1', 'RUN-2', 'RUN-3', 'RUN-4'].map(id => [work(items[id]).what, page(items[id])]), [['no commit', 'made no commit'], ['made no commit', 'made no commit'], ['made no commit; its lane landed as PR #7', 'made no commit; its lane landed as PR #7'], ['landed as PR #7', '1 commit on main, taken by PR #7']]);
  // a stage whose session before the hand-off made the commits: they are the stage's, and its plan's row said "done, no commit" over an open pull request. RUN-1 above, S1's first round,
  // made none: the later round's are not its
  assert.deepEqual([[work(items['RUN-6']).where, work(items['RUN-6']).made_by], page(items['RUN-6'])], [['pr', 'RUN-5'], 'made no commit']);
});

// the archive guard's answer (records.mjs archiveGuard asks archiveHeld before every lane archive the owner did not override). The fold
// reads git itself the tick a lane's run ended, before any scan has that run (lifecycle.mjs applyFold): its read answers for the runs of
// the worktree it read, and opens nothing else
test('archiveHeld: a run not checked against git holds the archive; a caller\'s own read of its worktree (onMain) answers for that run only, never over work found off main', () => {
  const held = (build, onMain) => archiveHeld(laneSnap(laneFixture(build).world, 'x'), onMain), unread = 'RUN-1 (S1): not checked against git yet (no git facts read)';
  assert.equal(held(done1), unread);
  assert.equal(held(done1, ['wt/x']), null, 'the caller read wt/x: no commit that main lacks');
  assert.equal(held(done1, ['WT\\x']), null, 'one path, however it is spelled');
  assert.deepEqual([held(done1, ['wt/y']), held(done1, [null]), held(done1, [])], [unread, unread, unread], 'another worktree, or none read, answers nothing');
  // an older run of another worktree stays not checked
  const two = b => { b.lane('x'); b.run('x', 'stopped', { stage: 'S0', worktree: 'wt/old', why: 'tests red', h: -20 }); b.run('x', 'done'); };
  assert.equal(held(two, ['wt/x']), 'RUN-1 (S0): not checked against git yet (no git facts read)');
  assert.equal(held(two, ['wt/x', 'wt/old']), null);
  // what the scan or a record finds off main holds whatever the caller read
  const off = b => { const r1 = done1(b); b.git(-5, { [r1]: { own: 2, on_main: 'no', how: null, took: null, reachable: true } }); };
  assert.match(held(off, ['wt/x']), /2 commits not on main/);
  assert.equal(held(b => { const r1 = done1(b); b.dlv('x', r1); }, ['wt/x']), 'RUN-1 (S1): awaits its merge');
  // a merge step has no work of its own, its build's answers: RUN-b-1757 crashed 4 s after its start and left no end commit, and 287 ticks of three days refused what the lane's line promised
  const merge = own => b => { const r1 = done1(b), d = b.dlv('x', r1); b.pr(d, 9); b.merged(d, 9); b.noRoadmap(); const m = b.run('x', 'crash', { stage: 'MERGE', h: -5 }); b.review(m, ['RUN-1']); b.git(-1, { [m]: { how: null, took: null, reachable: null, ...own } }); };
  assert.equal(held(merge({ own: null, on_main: 'unknown' })), null, 'git cannot tell of it: nothing of the lane is off main');
  assert.match(held(merge({ own: 1, on_main: 'no' })), /^RUN-2 \(MERGE\): 1 commit not on main/, 'a commit of it that main lacks holds the lane');
});

// R6 row 23: the reason and who moves it next, one line - the Lanes row and STATUS.md print this and nothing else
// a parked lane names its parker and the reason, and that says what it waits for: "it asks no one" stood over one whose question to the owner was ten days due, "the controller moves it
// next" over one that waited for a red test to come back (22 December)
test('stateLine joins the reason and who moves it next (R6 row 23), and names no one after a park', () => {
  const line = (state, who) => stateLine({ state, who, reason: 'R' });
  assert.deepEqual([line('parked', 'the controller'), line('parked', 'Norn'), line('parked', 'you')], ['R', 'R', 'R']);
  assert.deepEqual([line('running', 'nobody'), line('held', 'Norn'), line('stopped', 'the controller'), line('waits-you', 'you'), line('paused', 'whoever set the PAUSED file')],
    ['R', 'R - Norn starts it by itself', 'R - the controller moves it next', 'R - you move it next', 'R - whoever set the PAUSED file resumes it']);
  assert.deepEqual([line('paused', 'you'), line('paused', 'the controller'), line('finished', 'Norn'), line('finished', 'you'), line('idle', 'Norn (the next scan)'), line('away', 'home a'), line('applying', 'the check-in')],
    ['R - you resume it', 'R - the controller resumes it', 'R - Norn archives it by itself', 'R - you move it next', 'R - Norn checks it at the next scan', 'R - home a moves it next', 'R - the check-in moves it next']);
  const fx = laneFixture(dec3);
  assert.equal(stateLine(laneState(laneSnap(fx.world, 'x'))), 'Queued: RUN-2 (stage S2), waits for a free slot - Norn starts it by itself');
});

test('lane state 31: a run that names a lane no record has is no row (F1)', () => {
  const fx = laneFixture(b => { b.lane('x'); b.run('x', 'done'); b.run('ghost', 'done', { h: -5 }); b.run('checkin', null, { h: -1 }); });
  assert.deepEqual(lanesState(fx.world).map(x => x.lane), ['x']);
});

// F6 (RM-b-87: lost-false S7, repeat-detect S8, merge-only-branch S11): the item nodes are roadmap.mjs derive's ({ stages: [{ key, lane, run,
// ts, state }, the planned ones with lane null] }), hand-built here - the tree asks git. Since S1b round 3 (C1 round 2 R7) an item whose
// stages ran on several lanes leaves its planned stage to none of them: z, the lane of the newest run, is finished too
test('lane state 35: one roadmap item, a lane per stage - no lane that ran awaits the next stage, a linked lane with no run does, and it is named (F6)', () => {
  const ids = {}, L = [['x', 'S7', 409, -30], ['y', 'S8', 406, -20], ['z', 'S11', 429, -10]];
  const fx = laneFixture(b => { for (const l of ['x', 'y', 'z']) b.lane(l, { h: -72 });
    for (const [l, stage, n, h] of L) { const r = ids[l] = b.run(l, 'done', { stage, h }); const d = b.dlv(l, r, { h: h + 0.6 }); b.pr(d, n, h + 0.7); b.merged(d, n, h + 0.8); } b.lane('w', { h: -1 }); b.git(-1, {}); });
  const stages = [...L.map(([l, key]) => ({ key, lane: l, runs: 1, state: 'done', run: ids[l], ts: fx.world.items[ids[l]].created })), { key: 'S12', lane: null, runs: 0, state: 'planned' }];
  const left = roadmapLeft([{ id: 'RM-b-87', status: 'building', links: ['lane:x', 'lane:b/y', 'lane:z', 'lane:w', 'doc:d'], stages }], 'b'), st = l => laneState(laneSnap({ ...fx.world, roadmap: left }, l));
  assert.deepEqual(left, { x: [], y: [], z: [], w: [{ item: 'RM-b-87', stage: 'S12' }] });
  assert.deepEqual([st('x').state, st('x').reason, st('x').acts], ['finished', 'Finished: S7 landed as PR #409 (RUN-1)', ['archive']]);
  assert.deepEqual([st('y').state, st('y').reason], ['finished', 'Finished: S8 landed as PR #406 (RUN-2)']);
  assert.deepEqual([st('z').state, st('z').reason], ['finished', 'Finished: S11 landed as PR #429 (RUN-3)']);
  assert.equal(st('w').reason, 'Awaiting queue assignment by the controller: stage S12 of RM-b-87; no run yet');
  for (const l of ['x', 'y', 'z', 'w']) assert.doesNotMatch(st(l).reason, /the next stage of/, 'an item id where a stage is known');
  // every stage done and the item still open (it waits for its install): nothing is left to queue on the lanes that ran
  assert.deepEqual(roadmapLeft([{ id: 'RM-1', status: 'merged', links: ['lane:x', 'lane:w'], stages: stages.slice(0, 1) }], 'b'), { x: [], w: [{ item: 'RM-1', stage: null }] });
});

// F6 left (C1 round 2 R7): stage-model (RM-b-87) was told it awaits "S1 claim allow ..." - another lane's stopped S1, by the declared
// line's whole key; stuck-rule (RM-37) a stage of a/meta-catch's though its own work was ruled dropped. Only a planned stage is left,
// named by its first word, to a linked lane with no run or to the one lane that ran the item's stages
test('lane state 42: a planned stage only, by its first word, never to a lane of a many-lane item; a dropped work is finished (F6)', () => {
  const ids = {};
  const fx = laneFixture(b => { for (const l of ['x', 'v', 'y', 'z', 'd']) b.lane(l, { h: -72 }); b.lane('w', { h: -1 });
    for (const [l, stage, n, h] of [['x', 'S7', 409, -30], ['v', 'S1', null, -20], ['y', 'S10', 443, -10], ['z', 'S1b', 437, -8]]) {
      const r = ids[l] = b.run(l, n ? 'done' : 'stopped', { stage, h, why: n ? undefined : 'prerequisite missing' });
      if (n) { const d = b.dlv(l, r, { h: h + 0.6 }); b.pr(d, n, h + 0.7); b.merged(d, n, h + 0.8); } }
    ids.d = b.run('d', 'stopped', { stage: 'S2', why: 'tests red', h: -40 }); b.drop(ids.d, 'DEC-a-840: S2 dropped, no second round', -30); b.git(-1, {}); });
  const ran = (l, key, state) => ({ key, lane: l, runs: 1, state, run: ids[l], ts: fx.world.items[ids[l]].created }), plan = key => ({ key, lane: null, runs: 0, state: 'planned' });
  const left = roadmapLeft([
    { id: 'RM-b-87', status: 'building', links: ['lane:x', 'lane:y', 'lane:v', 'lane:w'], stages: [ran('x', 'S7', 'done'), ran('v', 'S1', 'stopped'), ran('y', 'S10', 'done'), plan('S9 split the guard from the allow list')] },
    { id: 'RM-a-87', status: 'building', links: ['lane:z'], stages: [ran('z', 'S1b', 'done'), plan('S2a wire the reader into the dashboard'), plan('S2b the page prints it')] },
    { id: 'RM-37', status: 'building', links: ['lane:d'], stages: [ran('d', 'S2', 'stopped'), plan('S3 claim allow lasts for the lane pair until one lane is archived')] }], 'b');
  assert.deepEqual(left, { x: [], y: [], v: [], w: [{ item: 'RM-b-87', stage: 'S9' }], z: [{ item: 'RM-a-87', stage: 'S2a' }, { item: 'RM-a-87', stage: 'S2b' }], d: [{ item: 'RM-37', stage: 'S3' }] });
  const st = l => laneState(laneSnap({ ...fx.world, roadmap: left }, l));
  assert.deepEqual([st('x').state, st('x').reason, st('x').acts], ['finished', 'Finished: S7 landed as PR #409 (RUN-1)', ['archive']]);
  assert.deepEqual([st('y').state, st('y').reason], ['finished', 'Finished: S10 landed as PR #443 (RUN-3)']);
  assert.deepEqual([st('z').state, st('z').reason, st('z').group], ['idle', 'Awaiting queue assignment by the controller: one of the 2 stages left of RM-a-87 (S2a, S2b); S1b landed as PR #437 (RUN-4)', 'waiting']);
  assert.equal(st('w').reason, 'Awaiting queue assignment by the controller: stage S9 of RM-b-87; no run yet');
  assert.deepEqual([st('d').state, st('d').reason], ['finished', 'Finished: dropped - DEC-a-840: S2 dropped, no second round']);
  for (const l of ['x', 'y']) assert.doesNotMatch(st(l).reason, /Awaiting queue assignment/);
  for (const l of ['x', 'y', 'z', 'w', 'd']) assert.doesNotMatch(st(l).reason, /stage S1 of|split the guard|wire the reader|claim allow/, 'a stage that ran on another lane, or a declared stage\'s whole line');
});

// proposals.mjs tickProposals queues the next open stage of a finished plan at its next pass, and a lane somebody holds waits
test('a finished plan goes on inside its lane: until the tick has looked, the line says that Norn queues its next stage; a hold, another stage and a tick that has looked end that', () => {
  const NOTES = 'state/notes/x/NOTES.md', plan = b => { b.lane('x'); const r = b.run('x', 'done', { stage: 'PLAN', h: -12, data: { agent: 'planner', notes: NOTES } }); b.git(-1, { [r]: NO_COMMIT }); return r; };
  // S1 of that plan (its brief, or --plan-stage beside another brief), landed 6 h ago
  const stage = data => b => { const p = plan(b), r = b.run('x', 'done', { h: -9, data }), d = b.dlv('x', r, { h: -8.4 }); b.pr(d, 7, -8); b.merged(d, 7, -6); b.git(-1, { [p]: NO_COMMIT }); };
  const line = (build, then = () => {}) => stateLine(laneState(laneSnap(laneFixture(b => { build(b); then(b); }).world, 'x'))), next = "; Norn queues the plan's next stage at its next tick, if one is left";
  const S1 = stage({ brief: 'state/notes/x/brief-S1.md' }), LANDED = 'S1 landed as PR #7 (RUN-2)';
  assert.equal(line(plan), `Idle: PLAN done (RUN-1), no commit${next}`);
  assert.equal(line(S1), `Idle: ${LANDED}${next}`);
  assert.equal(line(stage({ brief: 'state/briefs/own.md', plan_stage: 'RUN-1:S1' }), b => b.looked(-10)), `Idle: ${LANDED}${next}`);   // the tick's last look was before the stage's run ended
  assert.equal(line(S1, b => b.stages('x', ['S2'], 'RM-1')), `Idle: ${LANDED}${next}`);
  const FINISHED = `Finished: ${LANDED} - Norn archives it in 7 days (10 Dec)`;
  assert.equal(line(S1, b => b.looked(-1)), FINISHED);
  assert.equal(line(S1, b => b.claim('x', 'I queue its stages by hand', 120)), FINISHED);
  assert.equal(line(S1, b => b.park('x', 'waits for the next release', { h: -7 })), FINISHED);
  assert.equal(line(stage({ brief: 'state/briefs/own.md' })), FINISHED);
});

test('nothing runs or is queued and the controller has asked since the last run ended: an idle lane names that question and who answers it; a live run, an answer or a run since ends that', () => {
  const rows = (more = () => {}) => { const fx = laneFixture(b => { for (const l of ['x', 'own', 'off', 'sits']) b.lane(l, { h: -72 }); b.lane('new', { h: -1 }); b.run('off', 'stopped', { why: 'red test', h: -40 });
    for (const [l, n] of [['x', 7], ['own', 8]]) { const r = b.run(l, 'done', { h: -30 }), d = b.dlv(l, r, { h: -29.4 }); b.pr(d, n, -29.3); b.merged(d, n, -29.2); }
    b.git(-1, {}); b.asks('replan', 'what runs next?', -20); b.question('own', 'which colour?', -18); b.withdraw(b.queue('off', { h: -15 }), 'not now', -14); b.checkin(-3, { lane: 'checkin' }); more(b); });
    return Object.fromEntries(lanesState({ ...fx.world, roadmap: { x: [{ item: 'RM-1', stage: 'S2' }], new: [{ item: 'RM-1', stage: 'S3' }] } }).map(s => [s.lane, stateLine(s)])); };
  const asked = '; nothing runs or is queued, and Q-1 is open - you or the controller moves it next', all = rows();
  assert.equal(all.x, `Awaiting queue assignment by the controller: stage S2 of RM-1; S1 landed as PR #7 (RUN-2)${asked}`);
  assert.equal(all.new, `Awaiting queue assignment by the controller: stage S3 of RM-1; no run yet${asked}`);
  assert.match(all.off, /^RUN-1 .*red test.* - the controller moves it next$/, 'a stopped run is the controller\'s, whatever it has asked');
  assert.match(all.sits, /start it, park it or archive it - the controller moves it next$/, 'so is a lane that sits');
  assert.match(all.own, /S1 landed as PR #8 \(RUN-3\); [^;]*which colour[^;]* is open - you or the controller moves it next$/, 'its own question is what it waits for');
  for (const [what, more] of [['a queued run', b => b.queue('off')], ['an answer', b => b.answer('Q-1', 'a')], ['a run since', b => b.run('off', 'stopped', { why: 'red test', h: -5 })]])
    assert.match(rows(more).x, /S1 landed as PR #7 \(RUN-2\) - the controller moves it next$/, what);
  // a later question on an open lane is about that lane: it holds no other
  const two = rows(b => b.asks('x', 'which word for the drag?', -10));
  assert.equal(two.new, all.new, 'still the question about what runs next');
  assert.match(two.x, /; Q-3 "which word for the drag\?" is open; /, 'its own lane names it');
});

test('factWords: another run\'s fact leads with its run, and with its stage only when it has one (F3); a second queued run reads "also queued" (scenario 30), the stage before "before that", a run of another lane that waited for this one "after it"', () => {
  const st = { run: 'RUN-2' }, f = (key, stage, words) => factWords({ key, run: 'RUN-1', stage, words }, st);
  assert.deepEqual([f('before', null, 'done, no commit'), f('before', 'S1', 'done, no commit')], ['before that: RUN-1 done, no commit', 'before that: RUN-1 (S1) done, no commit']); assert.equal(f('landed', 'S1', 'landed as PR #5'), 'RUN-1 (S1): landed as PR #5');
  assert.deepEqual([f('queued', 'S5', 'since 12:00Z'), f('queued', null, 'since 12:00Z')], ['also queued: RUN-1 (S5) since 12:00Z', 'also queued: RUN-1 since 12:00Z']);
  assert.equal(f('withdrawn', 'S1', 'fixed by #424'), 'then RUN-1 withdrawn: fixed by #424');
  assert.deepEqual([f('next', 'S2', 'in lane y, queued since 09:00Z'), f('after', 'S2', 'in lane y, queued since 09:00Z')], ['next: RUN-1 (S2) in lane y, queued since 09:00Z', 'after it: RUN-1 (S2) in lane y, queued since 09:00Z']);
});

test('laneWorld reads the other homes\' copies once (F10): away = { home: { runs, dlvs } }, each with its lane as this home names it', () => {
  const fx = laneFixture(b => { b.lane('y'); b.awayLane('x', 'a'); b.awayLanded('x', 'a', 420); b.awayQueue('x', 'a'); });
  fs.writeFileSync(path.join(fx.state, 'home.json'), JSON.stringify({ id: 'b' }));
  for (const kind of ['run', 'deliverable']) { const to = copyFile(fx.state, 'a', kind); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(fx.homes.a, path.basename(to)), to); }
  const w = laneWorld(fx.state, { now: NOW }), a = w.away.a;
  assert.deepEqual([Object.keys(w.away), a.runs.map(r => [r.state, r.home, r.data.lane]), a.dlvs.map(d => [d.home, d.data.lane, d.history.at(-1).data.pr])], [['a'], [['exited', 'a', 'a/x'], ['queued', 'a', 'a/x']], [['a', 'a/x', 420]]]);
  // the lane's own row over those copies: a run queued there outranks what landed there
  assert.equal(laneState(laneSnap({ ...fx.world, away: w.away }, 'a/x')).reason, 'At home a: 1 run queued there');
});

test('laneWorld reads the files once: the fixture\'s world from its state dir, an unread source null', () => {
  let r1, r2, brief;
  const fx = laneFixture(b => {
    b.lane('x'); r1 = b.run('x', 'done'); const d = b.dlv('x', r1); b.pr(d, 414); b.merged(d, 414); b.skip(d, 'unpushed', UNPUSHED1);
    b.git(-5, { [r1]: { own: 1, on_main: 'yes', how: 'on main', took: null, reachable: true } }); b.pause('owner');
    brief = b.brief('x-s2', ['one', 'two']); r2 = b.run('x', null, { stage: 'S2', h: -0.3, brief });
  });
  const w = laneWorld(fx.state, { now: NOW });
  for (const k of ['items', 'dlvs', 'briefs', 'pause', 'mq']) assert.deepEqual(w[k], fx.world[k], k);
  assert.deepEqual([w.git.at, w.git.runs, w.git.worktrees, w.git.branches], [fx.world.git.at, fx.world.git.runs, [], []]);
  assert.deepEqual([w.dlv_rows, w.queue, w.paths, w.probe], [{ rows: {} }, null, null, null], 'no PR answer stored (deliverables-pr.json), the fill walk\'s rows are on no file, the tick wrote no paths or rules yet');
  assert.deepEqual(Object.keys(w.live), [r2], 'live: the running run only');
  assert.equal(w.live[r2].hb_age_ms, 0.3 * H, 'no .hb yet: its age runs from the start, as the sweep reads it');
  assert.deepEqual(w.roadmap, {}, 'no roadmap item: nothing left on any lane');
  assert.equal(laneState(laneSnap(w, 'x')).run, r2);
  // the roadmap's lanes are the caller's (the tree asks git): its derived items -> what is left per lane, another home's link under its full name
  assert.deepEqual(roadmapLeft([{ id: 'RM-1', links: ['lane:x'], status: 'building' }, { id: 'RM-2', links: ['lane:b/y', 'doc:z'], status: 'shipped' }, { id: 'RM-3', links: ['lane:a/x'], status: 'planned' }], 'b'),
    { x: [{ item: 'RM-1', stage: null }], y: [], 'a/x': [{ item: 'RM-3', stage: null }] }, 'an item that names no stage: the item is all there is to name');
  assert.deepEqual(w.away, {}, 'no home.json: a solo dir has no copies');
  assert.deepEqual(w.auth, {}, 'no auth-down.json: no auth episode (LC2: an open one words a run that ended auth, tests/auth-vendor.test.mjs)');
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
