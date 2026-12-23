// `norn lane|deliverables|merge-brief|merge-land|mergeq|ready|plan|crew|dwarf|delegate|ask` command handlers.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { record, loadState, KINDS, RecordError, holdOf, holdWho, hhmm, laneId, homeOf } from '../../lib/records.mjs';
import { ConfigError, loadProject, loadMachine, metaRoot, fwd } from '../../lib/config.mjs';
import { loadPlan, formatPlan } from '../../lib/plan.mjs';
import { usageReading } from '../../lib/liveusage.mjs';
import { readiness, laneWriter, crewLoad } from '../../lib/runs.mjs';
import { fillQueue, fillWords } from '../../lib/fill.mjs';
import { RunRefused, RunError } from '../../lib/runerrors.mjs';
import { withCrew, crewState, readCrew, CrewError, CREW_ACTS, lookWords, configWords, actPlan, planDecision, proposeLesson } from '../../lib/crew.mjs';
import { loadCatalogue } from '../../lib/models.mjs';
import { LESSON_VERBS, parseRef, lessonRef } from '../../lib/lessons.mjs';
import { readyWords } from '../../lib/queuewords.mjs';
import { newLane, LaneError } from '../../lib/lanenew.mjs';
import { prunePlan, pruneLines, PruneError } from '../../lib/buildprune.mjs';
import { renderMergeBrief, shotsMode } from '../../lib/mergebrief.mjs';
import { openProjectPrs, prLine, LAND_EXIT, makeGh, holdAutoMerge, lastPrUrl, followerPrs } from '../../lib/mergeland.mjs';
import { tickPaths } from '../../lib/lanepaths.mjs';
import { waitedMergeCli } from '../../lib/tick.mjs';
import { metaCli } from '../../lib/checkins.mjs';
import { readJsonS } from '../../lib/fsnap.mjs';
import { leaderWhy } from '../../lib/claims.mjs';
import { fedOf } from '../../lib/claimsref.mjs';
import { slopOn, syncPolicy } from '../../lib/policy.mjs';
import { delegateStart, delegateWait, ASK_MAX_S } from '../../lib/delegate.mjs';
import { askStart, askWait } from '../../lib/ask.mjs';
import { loadDeliverables, deliverablesView, backfillPlan, applyBackfill, formatBackfill, formatDeliverable, askDeliverable, resolveDeliverable, createResolveWorktree, liveResolve, latchMerged, closeLandedQuestions, verdictHold, verdictRow } from '../../lib/deliverables.mjs';
import { doneTipOf } from '../../lib/dlvmerge.mjs';
import { readPrs } from '../../lib/prcache.mjs';
import { tickLanes, lanePolicy } from '../../lib/lifecycle.mjs';
import { laneWorld, lanesState, lanePathsFile, queueOfWalk, stateLine } from '../../lib/lanestate.mjs';
import { openLanes, openLaneLines, roadItems } from '../../lib/status.mjs';
import { makeGit } from '../../lib/dlvgit.mjs';
import { mergeQueue, formatMq, updatePass, mergeqRun, mqSummary, setBatching, tickMergeq, mergeqOn } from '../../lib/mergeq.mjs';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { fail } from '../../lib/clierr.mjs';
import { findingLine } from '../../lib/slop/host.mjs';
import { doorCheck, doorWhy } from '../../lib/slop/door.mjs';
import { NORN_BIN, Usage, shapeUsage, readJsonFile, namedProject, where, h1Flags } from './shared.mjs';
import { runCmd, runRefusal } from './run.mjs';

// ---------- NORN-WATCH S2: norn merge-brief (the MERGE stage brief; the shots mode from the project policy merge.shots) ----------
export const MERGE_USAGE = 'usage: norn merge-brief --project project.json --lane L --branch B --worktree W --notes F --out F [--ui] [--sha <READY sha>] [--locks D]    (--ui = the branch changes the dash / UI: screenshots; --sha = the staged merge of THAT commit in its merge worktree, the lane worktree untouched - required while the lane worktree holds a live run, exit 3)';

export function mergeBriefCmd(argv, env, out, err) {
  try {
    const f = h1Flags(argv, ['project', 'lane', 'branch', 'worktree', 'notes', 'out', 'sha', 'locks', 'ui!']);
    if (!f.project || !f.out) throw new Usage('--project and --out are required', null);
    const p = loadProject(f.project, { meta: metaRoot(env) });
    if (!f.sha) {   // META-GTP-MERGEQ piece 0 (DEC-5): the rebase brief is refused while the lane writes
      const w = laneWriter({ state: p.state, locksDir: f.locks || path.join(path.dirname(path.resolve(p.state)), 'locks'), lane: f.lane, worktree: f.worktree });
      if (w) { out(`REFUSED: merge-brief ${f.lane}: ${w} - the brief would rebase under it; pass --sha <READY sha> (a staged merge in its merge worktree)`); return 3; }
    }
    // RM-44 D1: the door - the stored slop check of the head it merges (the --sha, else the branch's tip), run now when none fits;
    // open BLOCK findings hold the merge until fixed or waived. META-BETA-PREP: no door while the project's SloppaChoppa switch is off
    if (slopOn(p.policy)) {
      const repo = f.worktree || p.root;
      let d;
      try { d = doorCheck({ state: p.state, repo, branch: f.branch, head: f.sha || `refs/heads/${f.branch}`, projectDir: p.project_dir }); }
      catch (e) { out(`REFUSED: merge-brief ${f.branch}: the slop check could not run (${e.message.split(/\r?\n/)[0]})`); return 3; }
      if (d.open.length) { out(`REFUSED: merge-brief ${f.branch}: ${doorWhy(d).split(': ')[0]}:`); for (const b of d.open) out('  ' + findingLine(b)); return 3; }
    }
    const txt = renderMergeBrief(p, { lane: f.lane, branch: f.branch, worktree: f.worktree, notes: f.notes, ui: !!f.ui, ...(f.sha ? { sha: f.sha } : {}) });
    fs.mkdirSync(path.dirname(path.resolve(f.out)), { recursive: true });
    fs.writeFileSync(f.out, txt);
    out(`merge-brief -> ${fwd(path.resolve(f.out))} (${f.sha ? `staged ${f.sha.slice(0, 7)}, lane worktree untouched; ` : ''}shots ${f.ui ? shotsMode(p) : 'none: no UI change'})`);
    return 0;
  } catch (e) {
    const c = e instanceof Usage || e instanceof ConfigError ? 2 : 1;
    return fail(err, e.message, c === 2 && MERGE_USAGE, c);   // a failed merge (exit 1) is no fault of the command line
  }
}

// ---------- RM-7: norn merge-land (a MERGE run's tested merge goes to main as a PR per lane branch; Norn never pushes main) ----------
export const LAND_USAGE = 'usage: norn merge-land --project project.json --worktree <merge worktree> --branch B [--branch B2 ..]    (exit 0: every branch has its PR to main (PR OPENED / PR ALREADY OPEN <url>), 3 NOT OPENED: some branch has none)';

export function mergeLandCmd(argv, env, out, err) {
  try {
    const branches = [], rest = [];
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] !== '--branch') { rest.push(argv[i]); continue; }
      if (i + 1 >= argv.length) throw new Usage('--branch needs a value', null);
      branches.push(argv[++i]);
    }
    const f = h1Flags(rest, ['project', 'worktree']);
    if (!f.project || !f.worktree || !branches.length) throw new Usage('--project, --worktree and --branch are required', null);
    const p = loadProject(f.project, { meta: metaRoot(env) });
    const rs = openProjectPrs(p, { wt: path.resolve(f.worktree), branches, run: env.META_RUN_ID || null });
    for (const r of rs) out(prLine(r));
    return rs.every(r => r.status !== 'refused') ? LAND_EXIT.opened : LAND_EXIT.refused;
  } catch (e) {
    const c = e instanceof Usage || e instanceof ConfigError ? 2 : 1;
    return fail(err, e.message, c === 2 && LAND_USAGE, c);
  }
}

// ---------- metadelegate S1: norn delegate ask / start / wait (helpers under the caller's run, or top-level with --worktree) ----------
export const DELEGATE_USAGE = 'norn delegate ask|start --q "<question; cite file:line>" | --q-file F [--class chores] [--read a,b] [--executor <typed executor>|fake] [--mode <named mode; default the read-only one>] [--parent RUN-n | --worktree W (no run of your own)] [--max-s 540] [--budget-min 10] [--project project.json | --state D] [--locks D] [--machine F] [--budget F]  |  norn delegate wait RUN-a [RUN-b ...] [--max-s 540]    exit 0 = ended, 5 = still running (call wait again), 4 = cap / depth (do it yourself), 3 = parent lock not held, 2 = usage';

const DELEGATE_FLAGS = ['q', 'q-file', 'class', 'read', 'executor', 'mode', 'parent', 'worktree', 'max-s', 'budget-min', 'project', 'state', 'locks', 'machine', 'budget'];

export function delegateCmd(argv, env, out, err) {
  const [sub, ...rest] = argv;
  try {
    if (!['ask', 'start', 'wait'].includes(sub)) throw new RunError(sub ? `unknown delegate subcommand ${sub}` : 'delegate needs ask | start | wait');
    const flags = {}, pos = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!DELEGATE_FLAGS.includes(a.slice(2))) throw new RunError(`unknown flag ${a}`);
      if (i + 1 >= rest.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = rest[++i];
    }
    const maxS = flags['max-s'] === undefined ? ASK_MAX_S : Number(flags['max-s']);
    if (!(maxS >= 0)) throw new RunError('--max-s must be a number of seconds');
    const { project, state, locks } = where(flags, env);
    if (sub === 'wait') {
      if (!pos.length) throw new RunError('wait needs one or more RUN ids');
      const w = delegateWait({ state, runs: pos, maxS });
      for (const l of w.lines) out(l);
      return w.code;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const root = metaRoot(env);
    const mf = flags.machine || path.join(root, 'local', 'machine.json');
    const machine = flags.machine || fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null;
    const bf = flags.budget || path.join(root, 'local', 'budget.json');
    const budget = flags.budget || fs.existsSync(bf) ? readJsonFile(bf) : {};
    if (flags.q !== undefined && flags['q-file'] !== undefined) throw new RunError('--q and --q-file: give one');
    if (flags['q-file'] !== undefined && !fs.existsSync(flags['q-file'])) throw new RunError(`--q-file not found: ${flags['q-file']}`);
    const q = flags['q-file'] !== undefined ? fs.readFileSync(flags['q-file'], 'utf8') : flags.q;
    const r = delegateStart({ state, locksDir: locks, env, parent: flags.parent, worktree: flags.worktree && path.resolve(flags.worktree), q, cls: flags.class, executor: flags.executor, mode: flags.mode,
      read: flags.read ? flags.read.split(',').map(x => x.trim()).filter(Boolean) : [], project, machine, budget, metaRoot: root, gitLedger: ledgerConfig(machine, { metaRoot: root, machineFile: mf }),
      budgetMin: flags['budget-min'] === undefined ? undefined : Number(flags['budget-min']), ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}) });
    if (sub === 'start') { out(`${r.run} helper ${r.executor}${r.mode ? ` mode ${r.mode}` : ''} out ${fwd(r.out)}`); return 0; }
    const w = delegateWait({ state, runs: [r.run], maxS });
    for (const l of w.lines) out(l);
    return w.code;
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, DELEGATE_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- norn ask (GT-PARITY-PLAN sec. 2.6, GT-6 seance): a question to an ENDED run - a read-only fork of its session, else a cold helper ----------
export const ASK_USAGE = 'norn ask RUN-n --q "<question>" | --q-file F [--max-s 540] [--cold] [--executor <typed executor>|fake (cold helper)] [--budget-min 10] [--project F] [--state D] [--locks D] [--machine F] [--budget F]';

const ASK_FLAGS = ['q', 'q-file', 'executor', 'max-s', 'budget-min', 'project', 'state', 'locks', 'machine', 'budget', 'cold!'];

export function askCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const s = ASK_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unknown flag ${a}`);
      if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (pos.length !== 1) throw new RunError(pos.length ? `unexpected ${pos[1]}` : 'ask needs one RUN id');
    const maxS = flags['max-s'] === undefined ? ASK_MAX_S : Number(flags['max-s']);
    if (!(maxS >= 0)) throw new RunError('--max-s must be a number of seconds');
    const { project, state, locks } = where(flags, env);
    const root = metaRoot(env);
    const mf = flags.machine || path.join(root, 'local', 'machine.json');
    const machine = flags.machine || fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null;
    const bf = flags.budget || path.join(root, 'local', 'budget.json');
    const budget = flags.budget || fs.existsSync(bf) ? readJsonFile(bf) : {};
    if (flags.q !== undefined && flags['q-file'] !== undefined) throw new RunError('--q and --q-file: give one');
    if (flags['q-file'] !== undefined && !fs.existsSync(flags['q-file'])) throw new RunError(`--q-file not found: ${flags['q-file']}`);
    const q = flags['q-file'] !== undefined ? fs.readFileSync(flags['q-file'], 'utf8') : flags.q;
    const r = askStart({ state, locksDir: locks, env, run: pos[0], q, executor: flags.executor, cold: !!flags.cold, project, machine, budget,
      gitLedger: ledgerConfig(machine, { metaRoot: root, machineFile: mf }), budgetMin: flags['budget-min'] === undefined ? undefined : Number(flags['budget-min']),
      ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}) });
    out(`${r.run} asks ${r.asked}: ${r.mode} (${r.why}) ${r.executor}`);
    const w = askWait({ state, run: r.run, dir: r.dir, maxS });
    for (const l of w.lines.slice(0, 59)) out(l);
    return w.code;
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, ASK_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- norn deliverables (DELIVERABLES-SPEC 6): done work followed to main / the install, any harness ----------
export const DLV_USAGE = 'norn deliverables [--due | --resolve | --all] [--json] | backfill [--apply [--all | --only b1,b2]] [--json] | accept DLV-n --tip <sha> [--why W] | refuse DLV-n --why W [--tip <sha>] | park DLV-n --why W | unpark DLV-n | supersede DLV-n --by <DLV-m | commit sha> --why W | drop DLV-n --why W | revert DLV-n --commit <sha> --why W | ask DLV-n | resolve DLV-n [--executor E] [--dry] [--json] | recheck [--dry]    [--project <name | project.json>] [--state D] [--as role]';

const DLV_FLAGS = ['project', 'state', 'as', 'why', 'by', 'commit', 'tip', 'only', 'executor', 'json!', 'all!', 'due!', 'apply!', 'resolve!', 'dry!'];

export function deliverablesCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const s = DLV_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unknown flag ${a}`);
      if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const pf = namedProject(flags, env);
    if (!pf) throw new RunError('no project: pass --project <name | project.json> or set META_PROJECT (the deliverables repo is project config)');
    const project = loadProject(pf);
    const state = flags.state || project.state;
    const [sub, id, ...more] = pos;
    if (more.length) throw new RunError(`unexpected ${more[0]}`);
    const by = flags.as || env.META_ROLE;
    // RM-a-136: a park, refuse or drop is a deliverable nothing lands at its tip: a run held land-first on it (collide.mjs landWait) is judged
    // again in this fill, not when the next supervisor exit or tick fills (up to the whole land_wait_min)
    const refill = () => { for (const q of fillQueue(state)) out(fillWords(q)); };
    if (!sub) {
      const v = deliverablesView({ stateDir: state, project });
      // --resolve (META-DLV-R2): the rows a check-in may dispatch a resolve run for - flagged, not native, open, none live
      const rows = v.rows.filter(r => flags.all || (flags.resolve ? r.resolve && r.native !== true && r.record_state === 'open' && !liveResolve(state, r.id) : flags.due ? r.due : !r.at_target));
      if (flags.json) { out(JSON.stringify({ rows, install: v.install, git: v.git }, null, 1)); return 0; }
      for (const r of rows) out(formatDeliverable(r));
      if (!rows.length) out(flags.resolve ? 'no deliverable to resolve' : flags.due ? 'no deliverable due' : 'nothing done-not-installed');
      return 0;
    }
    if (sub === 'backfill') {
      if (id) throw new RunError(`unexpected ${id}`);
      const plan = backfillPlan({ stateDir: state, project });
      if (flags.json) out(JSON.stringify(plan, null, 1)); else out(formatBackfill(plan));
      if (!flags.apply) { if (!flags.json) out('DRY RUN - nothing written (--apply creates the "create" rows; --apply --all also the rows without DONE evidence)'); return 0; }
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      for (const m of applyBackfill(state, plan, { by, all: !!flags.all, only: flags.only ? flags.only.split(',').map(s => s.trim()).filter(Boolean) : null })) out(`${m.id} ${m.branch}`);
      return 0;
    }
    if (sub === 'park' || sub === 'unpark') {
      if (!id) throw new RunError(`${sub} needs a DLV-n`);
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const e = record(state, { kind: 'deliverable', ev: sub, id, by, data: sub === 'park' ? { why: flags.why } : {} }, { views: false });
      out(`${e.id} ${sub === 'park' ? 'parked' : 'open'}`);
      if (sub === 'park') refill();
      return 0;
    }
    // A refusal holds until acceptance at a newer DONE tip. Accept names the tip reviewed (--tip); a newer DONE meanwhile refuses it (exit 3).
    if (sub === 'accept' || sub === 'refuse') {
      if (!id) throw new RunError(`${sub} needs a DLV-n`);
      if (sub === 'accept' && !flags.tip) throw new RunError('accept needs --tip <sha>: the tip you reviewed');
      if (sub === 'refuse' && !flags.why) throw new RunError('refuse needs --why W');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      if (!KINDS.deliverable.events[sub].roles.includes(by)) throw new RecordError(`role ${by} may not deliverable ${sub} (allowed: ${KINDS.deliverable.events[sub].roles.join(', ')})`, 2);
      const it = loadDeliverables(state)[id];
      if (!it) throw new RunError(`no deliverable ${id}`);
      const tip = doneTipOf(it);
      if (!tip) { out(`REFUSED: ${id} has no tip recorded at its DONE: nothing to ${sub}`); return 3; }
      if (flags.tip && !(/^[0-9a-f]{7,40}$/.test(flags.tip) && tip.startsWith(flags.tip))) { out(`REFUSED: ${id}'s DONE tip is ${tip.slice(0, 9)}, not ${flags.tip}: a newer DONE needs a new review`); return 3; }
      // an accept of the refused tip would be recorded and never count (verdictOf): say so instead, with nothing recorded
      const was = sub === 'accept' ? verdictRow(it).verdict : null;
      if (was?.ev === 'refuse' && was.tip === tip) { out(`REFUSED: ${id} was refused at ${tip.slice(0, 9)} (${was.why}): it needs a newer DONE, then an accept of that tip`); return 3; }
      const e = record(state, { kind: 'deliverable', ev: sub, id, by, data: { tip, ...(flags.why ? { why: flags.why } : {}) } }, { views: false });
      out(`${e.id} ${sub === 'accept' ? 'accepted' : 'refused'} at ${tip.slice(0, 9)}`);
      const current = loadDeliverables(state)[id], hold = verdictHold(verdictRow(current));
      const url = sub === 'refuse' && hold ? lastPrUrl(current) : null, pst = url ? readPrs(state)[url]?.state : null;
      if (url && pst !== 'MERGED' && pst !== 'CLOSED') {   // critique P1: GitHub could merge it before the next tick: its auto-merge is taken back now
        const h = holdAutoMerge(state, { dlv: id, url, gh: makeGh(), why: hold.why });
        out(`${url}: auto-merge off - ${h.why}`);
      } else if (hold) out(`${id} held: ${hold.why}`);
      if (sub === 'refuse') refill();
      return 0;
    }
    if (sub === 'drop') {   // RM-b-69: the owner does not want the work on main - terminal, ended NOT landed, never asked or merged again
      if (!id) throw new RunError('drop needs a DLV-n');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const e = record(state, { kind: 'deliverable', ev: 'drop', id, by, data: { why: flags.why } }, { views: false });
      out(`${e.id} dropped`);
      refill();
      return 0;
    }
    if (sub === 'revert') {   // road-hardening S1: its merge was reverted on main (git ancestry cannot show it): a person's ruling, the commit checked
      if (!id) throw new RunError('revert needs a DLV-n');
      if (!flags.commit) throw new RunError('revert needs --commit <sha> (the revert commit on main)');
      if (!flags.why) throw new RunError('revert needs --why W');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const r = deliverablesView({ stateDir: state, project }).rows.find(x => x.id === id);
      if (!r) throw new RunError(`no deliverable ${id}`);
      if (!['merged', 'installed'].includes(r.state)) { out(`REFUSED: ${id} does not read merged (${r.state_word}): there is no merge to revert`); return 3; }
      const full = (makeGit()(loadDeliverables(state)[id].data.repo, ['rev-parse', '--verify', '--quiet', flags.commit + '^{commit}'], { allowFail: true }) || '').trim();
      if (!full) throw new RunError(`--commit ${flags.commit}: no such commit in ${r.repo}`);
      const e = record(state, { kind: 'deliverable', ev: 'revert', id, by, data: { how: 'ruling', commit: full, why: flags.why } }, { views: false });
      out(`${e.id} reverted on main (${full.slice(0, 9)})`);
      return 0;
    }
    if (sub === 'supersede') {   // META-GTP-MERGEQ piece 0: terminal; a cited sha must exist in the deliverable's repo
      if (!id) throw new RunError('supersede needs a DLV-n');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const it = loadDeliverables(state)[id];
      if (flags.by && !/^DLV-/.test(flags.by) && it && /^[0-9a-f]{7,40}$/.test(flags.by)) {
        const full = (makeGit()(it.data.repo, ['rev-parse', '--verify', '--quiet', flags.by + '^{commit}'], { allowFail: true }) || '').trim();
        if (!full) throw new RunError(`--by ${flags.by}: no such commit in ${it.data.repo}`);
      }
      const e = record(state, { kind: 'deliverable', ev: 'supersede', id, by, data: { by: flags.by, why: flags.why } }, { views: false });
      out(`${e.id} superseded by ${e.data.by}`);
      return 0;
    }
    if (sub === 'ask') {
      if (!id) throw new RunError('ask needs a DLV-n');
      if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
      const r = askDeliverable(state, id, { project, by });
      if (r.refused) { out('REFUSED: ' + r.refused); return 3; }
      out(r.id);
      return 0;
    }
    if (sub === 'recheck') {   // DLV-MERGED-TRUTH + LANE-TRUTH: the tick's merge and lane steps now, in its order - latch every merge
      // (GitHub, git, rulings), withdraw the questions landed work made moot, then archive the lanes whose work shipped (lifecycle.mjs
      // tickLanes: parked / stopped + shipped at once, a done one once it aged out); the other homes' shipped lanes are listed, never written
      if (id) throw new RunError(`unexpected ${id}`);
      const dry = !!flags.dry, done = latchMerged(state, { project, gh: makeGh(), dry });
      for (const c of done) out(`${c.dlv} ${c.ev} - ${c.why}`);
      const qs = closeLandedQuestions(state, { project, dry });
      for (const c of qs) out(`${c.q} withdrawn - ${c.why}`);
      const ls = tickLanes(state, { project, dry });
      for (const x of ls) out(x.act ? `${x.id} reopened - ${x.why}` : x.refused ? `${x.id} (${x.rule}) not archived: ${x.refused}` : `${x.id} archived (${x.rule}${dry ? '' : `; worktree ${x.worktree}${x.at_risk ? ', at risk: ' + x.at_risk : ''}`}) - ${x.why}`);
      // another home's lane that is over by what this machine holds reads so in its state (lanestate.mjs away: landed there, its branch on main, or taken over here - the Old group)
      const away = lanesState(laneWorld(state, { policy: lanePolicy(project.policy) })).filter(s => s.state === 'away' && s.group === 'old');
      for (const s of away) out(`L:${s.lane} (home ${s.home}: read-only here - for home ${s.home}) ${s.reason}`);
      out(`${dry ? 'DRY RUN - nothing written: ' : ''}${done.length} deliverable change(s), ${qs.length} question(s) withdrawn, ${ls.filter(x => !x.refused && !x.act).length} lane(s) archived, ${ls.filter(x => x.act).length} reopened${ls.some(x => x.refused) ? `, ${ls.filter(x => x.refused).length} refused` : ''}${away.length ? `; ${away.length} other-home lane(s) listed` : ''}`);
      return 0;
    }
    if (sub === 'resolve') {   // META-DLV-R2: a ready resolve brief, dispatched through the normal `norn run` path (--queue)
      if (!id) throw new RunError('resolve needs a DLV-n');
      const r = resolveDeliverable(state, id, { project, executor: flags.executor || 'claude' });
      if (r.refused) return runRefusal(new RunRefused(r.refused, 3), flags.json, out);
      const argv = [...r.run, '--project', pf, '--state', state, ...(flags.json ? ['--json'] : [])];
      if (!flags.json) out(`${id}: ${r.why}; brief ${r.brief}`);
      if (flags.dry && flags.json) { out(JSON.stringify({ status: 'dry', argv, brief: r.brief })); return 0; }
      if (flags.dry) { out(`DRY RUN - nothing dispatched${r.create_worktree ? ` (the worktree ${r.worktree} is made at dispatch)` : ''}: norn ${argv.join(' ')}`); return 0; }
      if (r.create_worktree) createResolveWorktree(r.worktree, r.create_worktree);
      return runCmd(argv, env, out, err);
    }
    throw new RunError(`unknown subcommand ${sub}`);
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, DLV_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- META-OOTB F-1: norn lane new <name> [--task "<text>"] (the lane + its worktree / branch; with a task the owner directive + brief) ----------
const LANE_LAND_USAGE = 'norn lane land <name> --project <project.json> [--state <dir>]    (work-order W5: the supervisor runs it, detached, after a DONE end - the tick\'s path to main for that lane now: its push, then its PR step)';
const LANE_PRUNE_USAGE = 'norn lane prune [<name>] [--apply] [--json] [--as <role>] --project <project.json>    (buildprune: the build_dirs folders of project.json in idle lane worktrees, with their sizes; --apply removes them)';
const LANE_LIST_USAGE = 'norn lane list [--json] (--project <project.json> | --state <dir>)    (every open lane of this home: what it does or waits for and who moves it next, read now - the words of the Lanes page)';
export const LANE_USAGE = 'norn lane new <name> [--task "<what the lane should do>"] [--as owner|controller|checkin] --project <project.json>    (creates the LANE record, its worktree on branch norn/<name>; --task also records an owner directive and writes the lane\'s first brief)\n       ' + LANE_LIST_USAGE + '\n       ' + LANE_LAND_USAGE + '\n       ' + LANE_PRUNE_USAGE;

export const LANE_HOLD_USAGE = 'norn lane claim <name> [--min 30] [--why W] | norn lane release <name> [--why W]    [--as controller|owner] (--project <project.json> | --state <dir>)    (META-CONTROLLER C4: a hold - check-ins skip the lane until it expires or is released; their writes on it exit 5)';

const LANE_FLAGS = { new: ['task', 'project', 'as'], list: ['project', 'state', 'json!'], claim: ['project', 'state', 'as', 'min', 'why', 'via'], release: ['project', 'state', 'as', 'why', 'via'], land: ['project', 'state'], prune: ['project', 'as', 'apply!', 'json!'] };

export function laneCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {}, pos = [], allowed = LANE_FLAGS[sub] || LANE_FLAGS.new, usage = ['claim', 'release'].includes(sub) ? LANE_HOLD_USAGE : LANE_USAGE;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    if (allowed.includes(a.slice(2) + '!')) { f[a.slice(2)] = true; continue; }   // a switch: no value
    if (!allowed.includes(a.slice(2)) || i + 1 >= rest.length) return fail(err, i + 1 >= rest.length && allowed.includes(a.slice(2)) ? `${a} needs a value` : `unknown flag ${a}`, usage);
    f[a.slice(2)] = rest[++i];
  }
  if (sub === 'list') return laneListCmd(pos, f, env, out, err);
  if (sub === 'claim' || sub === 'release') return laneHold(sub, pos, f, env, out, err);
  if (sub === 'land') return laneLandCmd(pos, f, env, out, err);
  if (sub === 'prune') return lanePruneCmd(pos, f, env, out, err);
  if (sub !== 'new' || pos.length !== 1) return fail(err, sub !== 'new' ? (sub ? `unknown lane subcommand ${sub}` : 'missing subcommand') : 'lane new needs one lane name', LANE_USAGE);
  const pf = f.project || env.META_PROJECT;
  if (!pf) return fail(err, 'no project: pass --project <project.json>', LANE_USAGE);
  try {
    const p = loadProject(pf), name = pos[0];
    const r = newLane(p, { name, task: f.task, by: f.as || 'owner' });
    out(`lane ${name}: worktree ${r.worktree} on branch ${r.branch} (${r.worktree_created ? (r.base ? `created from ${r.base}` : 'created on the existing branch') : 'exists, kept'})`);
    out(`record ${r.lane}: ${r.created ? 'created' : 'exists'}`);
    if (r.directive) out(`directive ${r.directive}: ${f.task.trim()}`);
    if (f.task !== undefined) out(`brief ${r.brief} (${r.brief_created ? 'written' : 'exists, kept'})`);
    out(`next: norn run --executor claude --lane ${name} --brief ${r.brief} --project ${p.file.replace(/\\/g, '/')}`);
    return 0;
  } catch (e) {
    if (e instanceof LaneError || e instanceof ConfigError || e instanceof RecordError) { err('error: ' + e.message); return e.code || 2; }
    throw e;
  }
}

// the lanes' lines as STATUS.md has them, read now: that file is as old as the last tick, and an agent asked "how is lane X doing" had no command to
// read one with (`norn status` writes the file; norn_status showed its first 60 lines, the lanes stand below them). Reads the files and git, writes nothing
function laneListCmd(pos, f, env, out, err) {
  if (pos.length) return fail(err, `unexpected ${pos[0]}`, LANE_USAGE);
  try {
    const { project, state } = where(f, env), now = Date.now();
    const rows = openLanes(state, { now, policy: project?.policy, queue: queueOfWalk(now, readiness(state, { now })), roadmap: roadItems(state, project ?? {}) });
    if (f.json) out(JSON.stringify({ lanes: rows.map(st => ({ lane: st.lane, state: st.state, run: st.run, stage: st.stage, who: st.who, since: st.since, line: stateLine(st) })) }, null, 1));
    else for (const l of openLaneLines(rows)) out(l);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError) return fail(err, e.message, e instanceof RunError && LANE_USAGE);
    throw e;
  }
}

// work-order W5 (PLAN 5.2 piece 2, RM-a-113): the run's end takes its work to main. DONE -> PR took a median 16.8 min, all of it Norn
// waiting for its own ticks (the push in one tick's paths phase, the PR in a later tick's merge queue pass). After a DONE end the supervisor
// starts this, detached, for the run's lane; it runs the tick's own steps for that one lane, so nothing has a second copy: tickPaths (the
// push; a MERGE stage where no merge queue lands), then - the lane's row says its open deliverable is pushed - the PR: the merge queue pass
// (tickMergeq; its landing opens the PR and asks for auto-merge) on a home that leads or is not synced, followerPrs on a home that only opens
// PRs (as the tick: merge queue projects only). The tick keeps calling them all: the sweep for what an end missed.
/** landLane(p, state, { lane, leader (claimsPass's { leader, why } | null = not synced), git, gh, door, cli, spawnMergeq, now }) -> [lines] */
export function landLane(p, state, { lane, leader = null, git, gh, door, cli = null, spawnMergeq, now = Date.now() } = {}) {
  const lines = tickPaths(state, { project: p, lane, now, cli, ...(git ? { git } : {}) }).map(x => `path to main ${x.id}: ${x.act} - ${x.note}`);
  if (readJsonS(lanePathsFile(state))?.paths?.[lane]?.state !== 'pr' || !mergeqOn(p)) return lines;
  if (leader && !leader.leader) return [...lines, ...followerPrs(p, state, { lane, ...(git ? { git } : {}), ...(gh ? { gh } : {}), ...(door !== undefined ? { door } : {}) }).map(x => `${x.lane}: ${prLine(x)}`)];
  const m = tickMergeq(p, state, { metaCmd: NORN_BIN, spawnFn: spawnMergeq, leader });
  return m ? [...lines, m] : lines;
}
function laneLandCmd(pos, f, env, out, err) {
  if (pos.length !== 1) return fail(err, 'lane land needs one lane name', LANE_USAGE);
  try {
    const pf = namedProject(f, env);
    if (!pf) return fail(err, 'no project: pass --project <project.json>', LANE_USAGE);
    const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json'), p = loadProject(pf), state = f.state || p.state;
    // the merge leader as claimsPass reads it, local only (runs.mjs leaderRefusal): a synced home that does not lead only opens PRs
    const fed = homeOf(state) ? fedOf(ledgerConfig(fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, { metaRoot: root, machineFile: mf })) : null;
    const why = fed ? leaderWhy(state, fed, { project: path.basename(path.resolve(state)), pol: syncPolicy(p.policy) }) : null;
    const lines = landLane({ ...p, state }, state, { lane: pos[0], leader: fed ? { leader: !why, why: why?.text ?? null } : null, cli: waitedMergeCli(state, metaCli(NORN_BIN)) });   // the tick's cli
    for (const l of lines) out(l);
    if (!lines.length) out(`lane ${pos[0]}: nothing on its path to main`);
    return 0;
  } catch (e) {
    if (e instanceof ConfigError || e instanceof RecordError) { err('error: ' + e.message); return e.code || 2; }
    throw e;
  }
}

// buildprune BP1: norn lane prune - a look by default; --apply removes (lib/buildprune.mjs plans, checks and removes; here flags and print)
function lanePruneCmd(pos, f, env, out, err) {
  if (pos.length > 1) return fail(err, `unexpected ${pos[1]}`, LANE_USAGE);
  const by = f.as || env.META_ROLE;   // the removal's line names who ran it: a tick or a controller must not pass for the owner
  if (!by) return fail(err, 'no role: pass --as <role> or set META_ROLE', LANE_USAGE);
  try {
    const pf = namedProject(f, env);
    if (!pf) return fail(err, 'no project: pass --project <project.json>', LANE_USAGE);
    const p = loadProject(pf, { meta: metaRoot(env) }), r = prunePlan(p, { name: pos[0] ?? null, apply: !!f.apply, by });
    if (f.json) out(JSON.stringify({ dirs: r.dirs, rows: r.rows }, null, 1)); else for (const l of pruneLines(p, r)) out(l);
    return r.code;
  } catch (e) {
    if (e instanceof PruneError || e instanceof ConfigError) { err('error: ' + e.message); return 2; }
    throw e;
  }
}

// META-CONTROLLER C4 (SPEC sec. 2): norn lane claim / release - the hold as a record (the controller or the owner; never a check-in)
function laneHold(sub, pos, f, env, out, err) {
  if (pos.length !== 1) return fail(err, `lane ${sub} needs one lane name`, LANE_HOLD_USAGE);
  const min = f.min === undefined ? 30 : Number(f.min);
  if (!(Number.isFinite(min) && min > 0 && min <= 24 * 60)) return fail(err, '--min must be minutes, 1..1440', LANE_HOLD_USAGE);
  try {
    const { state } = where(f, env), by = f.as || env.META_ROLE || 'owner', id = laneId(pos[0], state);
    const data = { ...(f.why ? { why: f.why } : {}), ...(f.via ? { via: f.via } : {}) };
    if (sub === 'claim') data.until = new Date(Date.now() + min * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    record(state, { kind: 'lane', ev: sub, id, by, data });
    const h = holdOf(loadState(state).items[id]);
    out(sub === 'claim' ? `${id} held by ${holdWho(h)} until ${hhmm(h.until)} (${min} min): check-ins skip it` : `${id} released: the check-ins may act on it again`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, LANE_HOLD_USAGE);
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- META-GTP-DAG piece 3: norn ready - every queued run, ready | blocked + its unmet terms (the fill's own walk, dry; read-only) ----------
export const READY_USAGE = 'norn ready [--json] [--project F | --state D] [--locks D]';

// ---------- META-GTP-MERGEQ: norn mergeq - the merge queue (MR score order; code only, no LLM) ----------
export const MQ_USAGE = 'norn mergeq [--json] [--update | --run | --batching on|off --why W] [--project <name | project.json>] [--state D] [--locks D]    (DONE-not-merged deliverables in Gas Town MR-score order: score, priority, gate kind door | batch | stage, merge rehearsal, behind, target; --update merges main into every idle branch behind it and pushes - never a force-push; --run = --update + one batch where merge.gate.fast: build mq/batch-<n>, gate, retry once, bisect, the MERGE brief / fix ask; else the mechanical landing: merge the top clean pushed row in a merge worktree, run the quick check (syntax + its changed test files), open its PR - a conflict, red check or slop block queues its MERGE run; --batching = the kill switch)';

export function mergeqCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (['--json', '--update', '--run'].includes(a)) { flags[a.slice(2)] = true; continue; }
      if (!['--project', '--state', '--locks', '--batching', '--why'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const pf = namedProject(flags, env);
    if (!pf) throw new RunError('no project: pass --project <name | project.json> or set META_PROJECT');
    const project = loadProject(pf);
    const state = flags.state || project.state;
    if (flags.batching) {   // the kill switch (piece 3): off with a why; on resets the unpinned count
      if (!['on', 'off'].includes(flags.batching)) throw new RunError('--batching takes on | off');
      if (flags.batching === 'off' && !flags.why) throw new RunError('--batching off needs --why');
      const m = setBatching(state, flags.batching === 'on', flags.why);
      out(`batching ${m.batching.off ? 'OFF: ' + m.batching.why : 'on'}`);
      return 0;
    }
    if (flags.run) {   // piece 3: one merge-queue pass (async: the gate runs)
      // MERGE-FIRST (3): a landing's fallback MERGE (norn run --queue) and its notice go through this CLI, in a child (as the tick's routine stage)
      const cli = metaCli(NORN_BIN, { ...process.env, ...env });
      return mergeqRun({ stateDir: state, project, locksDir: flags.locks, cli }).then(r => {
        if (flags.json) { out(JSON.stringify(r, null, 1)); return 0; }
        for (const u of r.updates) if (u.action !== 'skip') out(`${u.id} ${u.branch} update ${u.action}: ${u.why}`);
        for (const id of r.land?.landed || []) out(`PR OPENED ${id}`);
        for (const f of r.land?.fallback || []) out(`${f.stage} ${f.id} (${f.kind}): ${f.queued || 'not queued'}`);
        out(`mergeq: ${r.why}`);
        if (r.batch?.dispatch && r.batch.status === 'green') out(`MERGE: norn ${r.batch.dispatch.join(' ')}`);
        if (r.fix) out(`FIX ${r.fix.id}: norn ${r.fix.run.join(' ')}`);
        // a green batch / fix ask is a check-in fact (mqProbe): tick now, as a run exit does (META_NO_TICK: none)
        if (!env.META_NO_TICK && ((r.batch?.status === 'green' && r.batch.done_at) || r.fix)) {
          const c = spawn(process.execPath, [NORN_BIN, 'tick', '--reason', 'mergeq', '--project', project.file, '--state', state], { detached: true, stdio: 'ignore', windowsHide: true });
          c.unref();
          out('tick: started (the check-in sees the batch / fix ask)');
        }
        return 0;
      });
    }
    if (flags.update) {   // piece 2: auto-update (code only)
      const res = updatePass({ stateDir: state, project, locksDir: flags.locks });
      if (flags.json) { out(JSON.stringify({ update: res }, null, 1)); return 0; }
      for (const r of res) out(`${r.id} ${r.branch} update ${r.action}: ${r.why}`);
      if (!res.length) out('merge queue empty');
      return 0;
    }
    const q = mergeQueue({ stateDir: state, project });
    const s = mqSummary(state);
    if (flags.json) { out(JSON.stringify({ rows: q.rows, held: q.held.map(({ row, ...h }) => h), gate: q.cfg.gate, batch_max: q.cfg.batch_max, mq: s.mq, batch: s.batch }, null, 1)); return 0; }
    if (q.cfg.gate?.fast) for (const l of s.lines) out(l);
    for (const r of q.rows) out(formatMq(r));
    if (!q.rows.length) out('merge queue empty');
    for (const h of q.held) out(`HELD ${h.id} ${h.branch}: ${h.why}`);   // META-CATCH S2: a look item's row waits for its picture proof
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, MQ_USAGE);
    throw e;
  }
}

export function readyCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--project', '--state', '--locks'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { state } = where(flags, env);
    const rows = readiness(state);
    if (flags.json) { out(JSON.stringify(rows.map(({ reasons, ...row }) => row), null, 1)); return 0; }
    for (const r of rows) out(`${r.id}  lane ${r.lane ?? '-'}${r.stage ? ' ' + r.stage : ''}  ${r.priority ?? '-'}  ${readyWords(r)}`);
    if (!rows.length) out('no queued run');
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, READY_USAGE);
    throw e;
  }
}

// ---------- META-PLAN R1: norn plan - up next, chains, landing next, forecast (engine/lib/plan.mjs; read-only) ----------
export const PLAN_USAGE = 'norn plan [--json] [--project F | --state D] [--budget F]';

export function planCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--project', '--state', '--budget'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { project, state } = where(flags, env);
    const bf = flags.budget || path.join(metaRoot(env), 'local', 'budget.json');
    const budget = fs.existsSync(bf) ? readJsonFile(bf) : {};
    // usage-onereading S3: the account's one reading (every project under the state root shares it), never the project's STATUS.md
    const p = loadPlan({ state, project, budget, reading: usageReading(path.dirname(path.resolve(state)), budget) });
    out(flags.json ? JSON.stringify(p, null, 1) : formatPlan(p));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, PLAN_USAGE);
    throw e;
  }
}

// ---------- DWARVES S1: norn crew (the machine's dwarves, crew.mjs): list | show | pin | unpin | retire | recall | look ----------
// Each act writes its crew event and a DEC by the caller (dwarf in its links) under the crew lock; retire drops the pins in the same DEC.
// look (S3, DWARVES 3.4): --reroll the next roll, --pick one layer, --back the look before; the event holds the full config and the one it replaced.
// fork / reset / restore (S5, DWARVES 1.5): an apprentice with a copy of the memory and config; the memory archived as one snapshot; that snapshot back.
// config (S4b, DWARVES 1.5): each flag sets its part of the config (none / any clears it), the rest stays; --restore the config before.
export const CREW_USAGE = "norn crew list [--json] | show <id> [--json] | pin <id> --lane <project>/<lane> [--why W] | unpin <id> [--why W] | retire <id> --why W | recall <id> [--why W] | look <id> --reroll | --pick <layer>=<option> | --back [--why W] | config <id> [--roles implementer,planner,runner|any] [--model M|none] [--effort E|none] [--prompt \"text\"|none] | --restore [--why W] | fork <id> [--why W] | reset <id> [--why W] | restore <id> [--why W]    [--project F | --state D] [--as role]    (the dwarves who take the worker runs, machine-wide; a pinned dwarf takes only its lanes' runs; a look is the icon and figure's config; config is the role limit, the model / effort override - used only on runs whose model no brief or flag fixed - and prompt additions of at most 400 characters; fork hires an apprentice with a copy of the config and memory, reset archives the memory as one snapshot, restore brings it back)";

const CREW_FLAGS = ['project', 'state', 'as', 'lane', 'why', 'pick', 'roles', 'model', 'effort', 'prompt', 'json!', 'reroll!', 'back!', 'restore!'];
const CONFIG_FLAGS = ['roles', 'model', 'effort', 'prompt'];
// the config act's options: --restore alone, else the dwarf's config with the given parts over it (checked in the live model list)
function configOpts(d, flags, state) {
  const given = CONFIG_FLAGS.filter(k => flags[k] !== undefined);
  if (flags.restore && given.length) throw new RunError(`config --restore takes no --${given[0]}`);
  if (flags.restore) return { restore: true };
  return given.length ? { config: { ...d?.config, ...Object.fromEntries(given.map(k => [k, flags[k]])) }, cat: loadCatalogue(path.dirname(path.resolve(state))) } : {};
}
// the crew and dwarf commands' arguments: --flag <value>, a switch (name!) alone, the rest positional -> { flags, pos }
function crewArgs(argv, known) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const k = known.find(x => x.replace(/!$/, '') === a.slice(2));
    if (!k) throw new RunError(`unknown flag ${a}`);
    if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    flags[a.slice(2)] = argv[++i];
  }
  return { flags, pos };
}

export function crewCmd(argv, env, out, err) {
  try {
    const { flags, pos } = crewArgs(argv, CREW_FLAGS);
    const { state } = where(flags, env);
    const [sub, id, ...more] = pos;
    if (more.length) throw new RunError(`unexpected ${more[0]}`);
    if (sub === 'list' || sub === 'show') {
      if (sub === 'list' && id) throw new RunError(`unexpected ${id}`);
      const st = crewState(readCrew(state)), { busy, past } = crewLoad(state);
      const row = d => ({ ...d, busy: busy[d.id] ?? null, runs: past.filter(p => p.dwarf === d.id).length });
      const line = r => `${r.id}  ${r.name}  ${r.state}${r.state === 'active' ? `  ${r.busy ? `on ${r.busy}` : 'free'}` : `  ${r.why ?? ''}`}  ${r.runs} run${r.runs === 1 ? '' : 's'}${r.pins.length ? `  pinned ${r.pins.join(', ')}` : ''}`;
      if (sub === 'list') {
        const rows = Object.values(st.dwarves).sort((a, b) => a.order - b.order).map(row);
        if (flags.json) out(JSON.stringify(rows, null, 1)); else if (!rows.length) out('no dwarf hired yet: the first worker run hires one'); else for (const r of rows) out(line(r));
        return 0;
      }
      if (!id || !st.dwarves[id]) throw new RunError(id ? `no dwarf ${id} in the crew (norn crew list)` : 'show needs a dwarf id');
      const r = { ...row(st.dwarves[id]), career: past.filter(p => p.dwarf === id).sort((a, b) => String(a.at).localeCompare(String(b.at))) };
      if (flags.json) { out(JSON.stringify(r, null, 1)); return 0; }
      out(`${line(r)}\n  hired ${r.hired}${r.retired ? `, retired ${r.retired}` : ''}\n  look ${lookWords(r.look)}\n  config ${configWords(r.config)}`);
      for (const p of r.career) out(`  ${p.at}  ${p.project}/${p.lane ?? '-'}  ${p.run}  ${p.state}`);
      return 0;
    }
    if (!CREW_ACTS.includes(sub) || sub === 'lesson') throw new RunError(sub ? `unknown subcommand ${sub}${sub === 'lesson' ? ' (norn dwarf lesson)' : ''}` : 'missing subcommand');
    if (!id) throw new RunError(`${sub} needs a dwarf id (norn crew list)`);
    const by = actorOf(flags, env);
    if (sub === 'pin') pinTarget(state, flags.lane);
    if (sub === 'retire' && !String(flags.why ?? '').trim()) throw new RunError('retire needs --why');
    const r = crewAct(state, by, c => actPlan(c.state, id, sub, { lane: flags.lane, why: flags.why, how: flags, ...(sub === 'fork' ? { fork: c.draw() } : {}), ...(sub === 'config' ? configOpts(c.state.dwarves[id], flags, state) : {}) }), sub, flags.why || `norn crew ${sub}`);
    out(`${r.dec}: ${r.what}`);
    return 0;
  } catch (e) {
    if (e instanceof CrewError) return fail(err, e.message, e.code === 2 && CREW_USAGE, e.code);
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, CREW_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// the role an act is recorded by: it is a decision, so a role that may write one
function actorOf(flags, env) {
  const by = flags.as || env.META_ROLE;
  if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
  if (!KINDS.decision.events.create.roles.includes(by)) throw new RunError(`role ${by} may not act on the crew: the act is a decision (${KINDS.decision.events.create.roles.join(', ')})`);
  return by;
}
// one act under the crew lock (crew.mjs actPlan: the one plan of an act, the Dwarves page's too): the plan checked whole before anything is
// written, the DEC, then a promote's owner question (a role that may ask; the owner promoting decides it himself), then the events with both ids
function crewAct(state, by, planOf, act, why) {
  return withCrew(state, c => {
    const plan = planOf(c);
    c.stage(plan, by);   // refused before anything is written
    const dec = record(state, { kind: 'decision', ev: 'create', by, data: planDecision(plan, act, why) });
    const q = plan.question && KINDS.question.events.create.roles.includes(by)
      ? record(state, { kind: 'question', ev: 'create', by, data: { ...plan.question, lane: lessonLane(state, c.state.dwarves[plan.id], plan), owner_only: true } }).id : null;
    for (const [ev, data, eid = plan.id] of plan.evs) c.act(ev, eid, by, { ...data, dec: dec.id, ...(q && data.act === 'promote' ? { q } : {}) });
    return { dec: dec.id, what: plan.what, ...(q ? { q } : {}) };
  });
}
// the lane a promote's question stands on: the lane of the run that wrote the lesson, else crew
function lessonLane(state, d, plan) {
  const n = plan.evs.find(([, x]) => x.act === 'promote')?.[1].n, from = d.memory.lessons.find(l => l.n === n)?.from;
  return (from && loadState(state).items[from]?.data?.lane) || 'crew';
}

// ---------- DWARVES S5: norn dwarf lesson (a dwarf's personal memory, lessons.mjs) ----------
// A worker proposes a lesson about its own work (stored pending, read by no run); the check-in's review (CHECKIN.md 2) or the owner rules
// each: accept / promote (--doc: the owner's question "add this line to <doc>") / reject (--why) / drop / restore (an archived one). A ruling
// is a decision (a DEC, the dwarf in its links) and an Undo on the Dwarves page.
export const DWARF_USAGE = 'norn dwarf lesson "<text>" --where lane|project|any    (a worker run: a lesson for its own dwarf, one line of at most 200 characters; pending until reviewed)\n       norn dwarf lesson list [<dwarf>] [--pending] [--run RUN-n] [--json]  |  norn dwarf lesson accept|promote|reject|drop|restore <dwarf>#<n> [--why W] [--doc <repo path> (promote)] [--as checkin|controller|owner]    [--project F | --state D]';
const DWARF_FLAGS = ['project', 'state', 'as', 'where', 'why', 'doc', 'run', 'json!', 'pending!'];

export function dwarfCmd(argv, env, out, err) {
  try {
    const { flags, pos } = crewArgs(argv, DWARF_FLAGS);
    const [sub, ...rest] = pos;
    if (sub !== 'lesson') throw new RunError(sub ? `unknown subcommand ${sub}` : 'missing subcommand');
    const { state } = where(flags, env);
    if (rest[0] === 'list' && rest.length <= 2) return lessonList(state, rest[1], flags, out);
    if (LESSON_VERBS.includes(rest[0]) && rest.length === 2) {
      const ref = parseRef(rest[1]);
      if (!ref) throw new RunError(`${rest[0]} wants <dwarf>#<n> (norn dwarf lesson list; got ${JSON.stringify(rest[1])})`);
      const by = actorOf(flags, env);
      const r = crewAct(state, by, c => actPlan(c.state, ref.id, 'lesson', { lesson: { verb: rest[0], n: ref.n, why: flags.why, doc: flags.doc } }), 'lesson', flags.why || `norn dwarf lesson ${rest[0]}`);
      out(`${r.dec}: ${r.what}${r.q ? ` (asked the owner: ${r.q})` : ''}`);
      return 0;
    }
    if (rest.length !== 1) throw new RunError(rest.length ? `unexpected ${rest[1]}` : 'lesson needs its text (or list | accept | promote | reject | drop | restore)');
    if (!flags.where) throw new RunError('a lesson needs --where lane|project|any');
    const r = proposeLesson(state, { run: env.META_RUN_ID, text: rest[0], scope: flags.where });
    out(`${r.ref} pending (${r.where}): ${r.name} reads it once the check-in's review accepts it`);
    return 0;
  } catch (e) {
    if (e instanceof CrewError) return fail(err, e.message, e.code === 2 && DWARF_USAGE, e.code);
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, DWARF_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}
// the lessons of every dwarf (or one), each with its ref, state, where, run, and who ruled it
function lessonList(state, id, flags, out) {
  const st = crewState(readCrew(state));
  if (id && !st.dwarves[id]) throw new RunError(`no dwarf ${id} in the crew (norn crew list)`);
  const rows = Object.values(st.dwarves).filter(d => !id || d.id === id).flatMap(d => d.memory.lessons.map(l => ({ ref: lessonRef(d.id, l.n), dwarf: d.id, name: d.name, ...l })))
    .filter(l => (!flags.pending || l.state === 'pending') && (!flags.run || l.from === flags.run));
  if (flags.json) { out(JSON.stringify(rows, null, 1)); return 0; }
  if (!rows.length) { out(flags.pending ? 'no pending lesson' : 'no lesson yet'); return 0; }
  for (const l of rows) out(`${l.ref}  ${l.state}  ${l.where}  ${l.from ?? '-'}${l.of ? `  from ${l.of}` : ''}${l.by ? `  by ${l.by} ${l.at}` : ''}${l.why ? `  (${l.why})` : ''}  ${l.text}`);
  return 0;
}

// a pin names <project>/<lane>: the project is a state dir of this machine (a sibling of this one), the lane one of its lanes
function pinTarget(state, lane) {
  const m = String(lane ?? '').match(/^([^/\s]+)\/(.+)$/);
  if (!m) throw new RunError(`pin needs --lane <project>/<lane> (got ${JSON.stringify(lane ?? '')})`);
  const dir = path.join(path.dirname(path.resolve(state)), m[1]);
  if (!fs.existsSync(path.join(dir, 'records.jsonl'))) throw new RunError(`no project ${m[1]} on this machine (no state dir ${fwd(dir)})`);
  if (!loadState(dir).items['L:' + m[2]]) throw new RunError(`project ${m[1]} has no lane ${m[2]}`);
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  'merge-brief': { run: mergeBriefCmd, usage: MERGE_USAGE, help: [['Plumbing', 30, 'norn merge-brief                 write the brief of one staged merge']] },
  'merge-land': { run: mergeLandCmd, usage: LAND_USAGE, help: [['Plumbing', 40, 'norn merge-land                  open the PR of a tested merge\'s lane branch(es) to main (never pushes main)']] },
  delegate: { run: delegateCmd, usage: DELEGATE_USAGE, help: [['Inside a run', 10, 'norn delegate                    hand a side question to a helper run']] },
  ask: { run: askCmd, usage: ASK_USAGE, help: [['Inside a run', 20, 'norn ask                         ask a run (or a cold helper) a question']] },
  deliverables: { run: deliverablesCmd, usage: DLV_USAGE, help: [['Plan and land work', 180, 'norn deliverables                follow finished work to main and to an install']] },
  lane: { run: laneCmd, usage: LANE_USAGE + '\n       ' + LANE_HOLD_USAGE, help: [['Plan and land work', 10, 'norn lane                        a new lane: its worktree / branch (--task: an owner directive + its first brief)']] },
  mergeq: { run: mergeqCmd, usage: MQ_USAGE, help: [['Plan and land work', 190, 'norn mergeq                      the merge queue of finished branches']] },
  ready: { run: readyCmd, usage: READY_USAGE, help: [['Plumbing', 10, 'norn ready                       what can start now']] },
  plan: { run: planCmd, usage: PLAN_USAGE, help: [['Plan and land work', 90, 'norn plan                        what happens next, and when (up next, chains, landing, forecast)']] },
  crew: { run: crewCmd, usage: CREW_USAGE, help: [['Plan and land work', 20, 'norn crew                        the dwarves who take the worker runs: list, pin to a lane, retire, recall, their look, config, fork, memory']] },
  dwarf: { run: dwarfCmd, usage: DWARF_USAGE, help: [['Inside a run', 30, 'norn dwarf lesson                propose a lesson for your dwarf\'s memory (reviewed by the check-in before any run reads it)']] },
};
