#!/usr/bin/env node
// norn CLI (META-GENERAL-DESIGN 3.5). Top-level dispatcher for engine/bin/cmd/*.mjs and lib CLIs.
// State dir: --state <dir> or env META_STATE. Role: --as <role> or env META_ROLE. Run id: env META_RUN_ID.
// Exit: 0 ok, 1 integrity / lock / refused view (`rec views`), 2 invalid input (the usage, then the error as the last line) or a
// refusal by state, role or existence (the error alone; clierr.mjs).
import '../lib/gitprof.mjs';   // first: NORN_GIT_PROFILE=<file> counts every git call of this process (git-perf S1); unset, a no-op
import fs from 'node:fs';
import path from 'node:path';
import { launchedHere } from '../lib/records.mjs';
import { countProcess, kindOf } from '../lib/codeuse.mjs';
import { timeProcess } from '../lib/codetime.mjs';
import { sessionProcess } from '../lib/codetimerun.mjs';
import { ConfigError, loadProject, metaRoot } from '../lib/config.mjs';
import { evalCmd, EVAL_USAGE } from '../lib/eval/cli.mjs';
import { isMain } from '../lib/paths.mjs';
import { SHOT_USAGE } from '../lib/shot.mjs';
import { slopCmd } from '../lib/slop/cli.mjs';
import { testsCmd } from '../lib/testscli.mjs';
import { codeCmd } from '../lib/codecli.mjs';
import { versionLine } from '../lib/version.mjs';
import { RELOCATE_USAGE, relocateCmd } from '../lib/relocate.mjs';
import { pickProject, runWhere, where } from './cmd/shared.mjs';
import { ALL_USAGE, recCmd } from './cmd/rec.mjs';
import { RUN_USAGE, runCmd, DONE_USAGE, doneCmd, doneSlop, PAUSE_USAGE, RESUME_USAGE, pauseCmd, SCOPE_USAGE, scopeCmd, MAIL_USAGE, mailCmd, WAIT_USAGE, waitCmdCli } from './cmd/run.mjs';
import { MIGRATE_USAGE, migrateCmd, REGISTER_USAGE, registerCmd, SETUP_USAGE, setupCmd, H1_USAGE, mcpCmd, harnessCmd, EXECUTORS_USAGE, executorsCmd, ADOPT_USAGE, adoptCmd, INIT_USAGE, initCmd } from './cmd/setup.mjs';
import { S5_USAGE, s5Cmd, DASH_USAGE, dashCmd, REMOTE_USAGE, remoteCmd, smokeCmd, BILLING_USAGE, billingCmd, CALIB_USAGE, calibCmd, NOTIFY_USAGE, notifyCmd, shotCmd } from './cmd/ops.mjs';
import { MERGE_USAGE, mergeBriefCmd, LAND_USAGE, mergeLandCmd, DELEGATE_USAGE, delegateCmd, ASK_USAGE, askCmd, DLV_USAGE, deliverablesCmd, LANE_USAGE, LANE_HOLD_USAGE, laneCmd, READY_USAGE, MQ_USAGE, mergeqCmd, readyCmd, PLAN_USAGE, planCmd, CREW_USAGE, crewCmd } from './cmd/lanes.mjs';
import { STUCK_USAGE, stuckCmd, COLLIDE_USAGE, collideCmd, ASKS_USAGE, asksCmd, PROPOSAL_USAGE, proposalCmd, ROAD_USAGE, roadCmd } from './cmd/planning.mjs';
import { INS_USAGE, instructionsCmd, critiqueCmd, AUDIT_USAGE, auditCmd, fixCmd, USAGE_USAGE, usageCmd, tokensCmd, speedCmd, GUARD_USAGE, guardCmd, MODELS_USAGE, modelsCmd, contextCmd, SIZE_USAGE, sizeCmd, CV_USAGE, cvCmd } from './cmd/quality.mjs';
import { CLAIM_USAGE, claimCmd, SYNC_USAGE, syncCmd, LEDGER_USAGE, ledgerCmd } from './cmd/sync.mjs';

export { doneSlop };

// META-RENAME R1 (DIR-22): the commands a person types; the plumbing and the in-run trio are listed by `norn help --all`
const HELP = `Norn - a local controller for headless coding agents. Command: norn.

Start here:
  norn init <repo>                 setup when needed + project new + a drafted roadmap, rules, commands and first task to review
  norn setup                       find node, git, claude (codex, agy); write local/machine.json; add the norn binary to PATH
  norn project new --root <repo>   register a repository as a project (its config lives outside this clone)
  norn doctor                      check the install and every registered project
  norn smoke                       end-to-end self-test in a temp clone (nothing real starts)
  norn dash                        the local dashboard (127.0.0.1)
  norn shot <url> --out <png>      a screenshot / dashboard walk in a private, signed-out headless browser

Every day:
  norn status                      write STATUS.md: runs, caps, usage
  norn runs                        list the runs of a project (review one: norn runs review RUN-n)
  norn tick                        one controller pass now (what the scheduler runs)
  norn run                         start a worker run in a lane worktree
  norn stop                        stop a run (a queued run is withdrawn)
  norn pause                       pause check-ins / hold the queue / pause everything; pause a run safely (it hands off)
  norn resume                      resume a paused hand-off (at the front), or --all: release the pause
  norn requeue                     re-queue a queued run with new conditions or priority (its dependants follow)
  norn rec                         questions, decisions, directives, lanes: the records
  norn digest                      what needs attention now (read-only)
  norn wait                        the controller's wake: block until a run, PR, main, question, the owner or mail moves
  norn notify                      send the owner a notice

Plan and land work:
  norn lane                        a new lane: its worktree / branch (--task: an owner directive + its first brief)
  norn crew                        the dwarves who take the worker runs: list, pin to a lane, retire, recall
  norn road                        the roadmap: themes, items, derived status, audit
  norn stuck                       stuck roadmap items: the flags, the approach-review brief, --replay
  norn collide                     lane collisions: what a run would meet now, and SloppaChoppa's pick (plan)
  norn proposal                    finished planner runs and their stages (the tick queues each in turn); rule one stage queue / later / drop
  norn asks                        post the rulings a lane's notes ask of the owner as Inbox questions (the run end does it by itself)
  norn adopt                       look at a repo and draft its setup: roadmap, rules, commands, caps, a first task
  norn plan                        what happens next, and when (up next, chains, landing, forecast)
  norn instructions                every file that steers the agents: load, ~tokens, cost today, hints, the measured standing context
                                   (turn 1 and start-up: turn 1 + the role's mandatory reads; called but dropped: what a profile drops that runs called)
                                   (suggest: ranked tightening candidates; confirm <file>#<anchor>: "still true"; apply <S-id>: the owner's tap)
  norn usage                        where the week's tokens went: per lane + stage, top 5 spenders (--sources: what fills the contexts, the files read most)
  norn tokens check                 the token counter's error per model against the runs' own counts; whether its weights hold
  norn guard                        the usage guard: live runs vs their peers, open alarms (watch / rule / sources)
  norn speed                        worker speed: tok/s, model / tools / tests / idle per ended run, by workers running (the cap's data)
  norn size                         the sessions of a lane stage: floor, first edit, peak against the marks they ran under, a verdict
  norn tests                        lean tests, measured: per-test time + coverage, mutant kill sets, the merge check, the wave gate
  norn code                         the code history (per tracked file lines, growth, churn, fan-in) and import-graph map: the Code page's data
  norn deliverables                follow finished work to main and to an install
  norn mergeq                      the merge queue of finished branches
  norn cv                          per-executor / model track record

Machine:
  norn project                     add / list / remove / new projects
  norn sched                       show / install / remove the OS scheduler
  norn remote                      reach the dashboard from your phone (Tailscale Serve): setup prints, --apply runs
  norn executors                   which executors are detected (--caps)
  norn models                      the models each harness offers this login, live (refresh: ask the CLIs now)
  norn context probe               what each launch switch takes off turn 1 on this Claude Code version (21 Haiku launches)
  norn ledger                      the git-backed ledger of the state
  norn relocate                    move this install to a new folder (a dry run; --apply moves it, repairs every worktree, runs doctor)
  norn version                     this Norn's version, HEAD sha and commit date (also: norn --version)

norn <command> --help shows its usage. norn help --all adds the in-run and plumbing commands. SETUP.md walks the first setup.`;
// `norn help --all`: the commands agents, hooks and the scheduler call (one line each)
const HELP_ALL = `
Inside a run:
  norn delegate                    hand a side question to a helper run
  norn ask                         ask a run (or a cold helper) a question
  norn mail                        messages between runs, the check-in and the controller
  norn done                        end your run: write its result (done | stopped | handoff + its hand-off text)

Plumbing:
  norn ready                       what can start now
  norn beat                        the scheduler's minute pass: main moved = fetch it, latch the merged PRs, fill
  norn merge-brief                 write the brief of one staged merge
  norn merge-land                  open the PR of a tested merge's lane branch(es) to main (never pushes main)
  norn gen                         regenerate (or --check) the generated agent files
  norn billing                     how the Claude account is paid for: a plan (weekly limit) or API billing
  norn calib                       record a weekly usage reading
  norn harness                     install the Norn tools into an agent CLI
  norn mcp                         the stdio MCP server
  norn claim                       the multi-home work claims (list, allow a pair, release, take over a stale one)
  norn sync                        the multi-home sync (status, publish home/<id>, fetch the other homes' copies)
  norn migrate                     bring local/machine.json (or an old meta dir) to the current shape
  norn register follow             the rule register follows a rule sentence that moved to another file
  norn hook                        the Claude Code session hook
  norn scope                       the PreToolUse hook: what a run may touch
  norn eval                        replay check-ins against a copy of a state dir`;

const USAGES = {
  rec: ALL_USAGE, migrate: MIGRATE_USAGE, register: REGISTER_USAGE, ...SETUP_USAGE, ...RUN_USAGE, ...S5_USAGE, dash: DASH_USAGE,
  smoke: 'norn smoke [--keep] [--update-goldens]', calib: CALIB_USAGE, billing: BILLING_USAGE, notify: NOTIFY_USAGE,
  'merge-brief': MERGE_USAGE, 'merge-land': LAND_USAGE, ...H1_USAGE, executors: EXECUTORS_USAGE, delegate: DELEGATE_USAGE,
  ask: ASK_USAGE, eval: EVAL_USAGE, deliverables: DLV_USAGE, ready: READY_USAGE, plan: PLAN_USAGE, instructions: INS_USAGE,
  audit: AUDIT_USAGE, mergeq: MQ_USAGE, crew: CREW_USAGE, road: ROAD_USAGE, stuck: STUCK_USAGE, collide: COLLIDE_USAGE,
  proposal: PROPOSAL_USAGE, asks: ASKS_USAGE, pause: PAUSE_USAGE, resume: RESUME_USAGE, adopt: ADOPT_USAGE, init: INIT_USAGE,
  cv: CV_USAGE, guard: GUARD_USAGE, size: SIZE_USAGE, models: MODELS_USAGE, usage: USAGE_USAGE, mail: MAIL_USAGE,
  wait: WAIT_USAGE, scope: SCOPE_USAGE, claim: CLAIM_USAGE, sync: SYNC_USAGE, done: DONE_USAGE, ledger: LEDGER_USAGE,
  remote: REMOTE_USAGE, relocate: RELOCATE_USAGE, lane: LANE_USAGE + '\n       ' + LANE_HOLD_USAGE, shot: SHOT_USAGE,
};
const usageOf = c => (USAGES[c] ? 'usage: ' + USAGES[c].replace(/^usage: /, '') : undefined);

/**
 * OOTB-R2 N-16: a `norn` run inside a Norn-launched agent inherits META_RUN_ID / META_ROLE (and META_RUN_STATE / META_STATE: the state
 * that launched it). They speak for THAT state only: --project / --state naming another one drops them (the role must then be given
 * with --as; records.mjs leaves the run unstamped there).
 */
function scopedEnv(argv, env) {
  if (!env.META_RUN_ID && !env.META_ROLE) return env;
  if (!(env.META_RUN_STATE || env.META_STATE)) return env;
  const at = f => { const i = argv.indexOf(f); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined; };
  let target = at('--state');
  if (!target && at('--project')) { try { target = loadProject(pickProject({ project: at('--project') }, env)).state; } catch { return env; } }
  if (!target || launchedHere(target, env)) return env;
  const { META_RUN_ID: _r, META_ROLE: _o, ...rest } = env;
  return rest;
}

// slop, tests, and code call back into where(): a ConfigError (bad --project) is exit 2 and one error line, never a stack trace
function delegateLib(run, err) {
  const configExit = e => { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; };
  try { const c = run(); return c instanceof Promise ? c.catch(configExit) : c; } catch (e) { return configExit(e); }
}

const DISPATCH = {
  'deliverables': (a, e, o, r) => deliverablesCmd(a, e, o, r),
  'mcp': (a, e, o, r) => mcpCmd(a, e, o, r, main),
  'lane': (a, e, o, r) => laneCmd(a, e, o, r),
  'harness': (a, e, o, r) => harnessCmd(a, e, o, r),
  'executors': (a, e, o, r) => executorsCmd(a, e, o, r),
  'delegate': (a, e, o, r) => delegateCmd(a, e, o, r),
  'ask': (a, e, o, r) => askCmd(a, e, o, r),
  'eval': (a, e, o, r) => {
    const sd = path.join(metaRoot(e), 'state');
    const live = fs.existsSync(sd) ? fs.readdirSync(sd).map(x => path.join(sd, x)) : [];
    return evalCmd(a, { out: o, err: r, liveStates: [...live, ...(e.META_STATE ? [e.META_STATE] : [])] });
  },
  'migrate': (a, e, o, r) => migrateCmd(a, e, o, r),
  'register': (a, e, o, r) => registerCmd(a, e, o, r),
  'dash': (a, e, o, r) => dashCmd(a, e, o, r),
  'remote': (a, e, o, r) => remoteCmd(a, e, o, r),
  'relocate': (a, e, o, r) => relocateCmd(a, e, o, r),
  'shot': (a, _e, o, r) => shotCmd(a, o, r),
  'smoke': (a, e, o, r) => smokeCmd(a, e, o, r),
  'calib': (a, e, o, r) => calibCmd(a, e, o, r),
  'billing': (a, e, o, r) => billingCmd(a, e, o, r),
  'notify': (a, e, o, r) => notifyCmd(a, e, o, r),
  'merge-brief': (a, e, o, r) => mergeBriefCmd(a, e, o, r),
  'merge-land': (a, e, o, r) => mergeLandCmd(a, e, o, r),
  'ledger': (a, e, o, r) => ledgerCmd(a, e, o, r),
  'claim': (a, e, o, r) => claimCmd(a, e, o, r),
  'sync': (a, e, o, r) => syncCmd(a, e, o, r),
  'crew': (a, e, o, r) => crewCmd(a, e, o, r),
  'road': (a, e, o, r) => roadCmd(a, e, o, r),
  'stuck': (a, e, o, r) => stuckCmd(a, e, o, r),
  'collide': (a, e, o, r) => collideCmd(a, e, o, r),
  'proposal': (a, e, o, r) => proposalCmd(a, e, o, r),
  'asks': (a, e, o, r) => asksCmd(a, e, o, r),
  'pause': (a, e, o, r) => pauseCmd(a, e, o, r),
  'resume': (a, e, o, r) => pauseCmd(a, e, o, r, { resume: true }),
  'adopt': (a, e, o, r) => adoptCmd(a, e, o, r),
  'init': (a, e, o, r) => initCmd(a, e, o, r),
  'ready': (a, e, o, r) => readyCmd(a, e, o, r),
  'plan': (a, e, o, r) => planCmd(a, e, o, r),
  'instructions': (a, e, o, r) => instructionsCmd(a, e, o, r),
  'audit': (a, e, o, r) => auditCmd(a, e, o, r),
  'fix': (a, e, o, r) => fixCmd(a, e, o, r),
  'done': (a, e, o, r) => doneCmd(a, e, o, r),
  'critique': (a, e, o, r) => critiqueCmd(a, e, o, r),
  'mergeq': (a, e, o, r) => mergeqCmd(a, e, o, r),
  'mail': (a, e, o, r) => mailCmd(a, e, o, r),
  'wait': (a, e, o, r) => waitCmdCli(a, e, o, r),
  'scope': (a, e, o, r) => scopeCmd(a, e, o, r),
  'cv': (a, e, o, r) => cvCmd(a, e, o, r),
  'guard': (a, e, o, r) => guardCmd(a, e, o, r),
  'size': (a, e, o, r) => sizeCmd(a, e, o, r),
  'models': (a, e, o, r) => modelsCmd(a, e, o, r),
  'context': (a, e, o, r) => contextCmd(a, e, o, r),
  'slop': (a, e, o, r) => delegateLib(() => slopCmd(a, { env: e, out: o, err: r, where: f => (f.project || f.state || e.META_STATE || e.META_PROJECT ? where(f, e) : null) }), r),
  'tests': (a, e, o, r) => delegateLib(() => testsCmd(a, { out: o, err: r, env: e, where: f => runWhere(f, e) ?? where(f, e) }), r),
  'code': (a, e, o, r) => delegateLib(() => codeCmd(a, { out: o, err: r, where: f => where(f, e) }), r),
  'usage': (a, e, o, r) => usageCmd(a, e, o, r),
  'tokens': (a, e, o, r) => tokensCmd(a, e, o, r),
  'speed': (a, e, o, r) => speedCmd(a, e, o, r),
  'rec': (a, e, o, r) => recCmd(a, e, o, r),
};

export function main(argv, env = process.env, out = s => process.stdout.write(s + '\n'), err = s => process.stderr.write(s + '\n')) {
  env = scopedEnv(argv, env);
  if (!argv.length || ['help', '--help', '-h'].includes(argv[0])) {
    if (argv[1] === '--all') { out(HELP + '\n' + HELP_ALL); return 0; }
    if (argv[0] === 'help' && argv[1]) { const u = usageOf(argv[1]); if (u) { out(u); return 0; } err(`error: unknown command ${argv[1]} - see norn help`); return 2; }
    out(HELP); return 0;
  }
  if (usageOf(argv[0]) && (argv.includes('--help') || argv[1] === '-h')) { out(usageOf(argv[0])); return 0; }
  if (argv[0] === 'version' || argv[0] === '--version') { out(versionLine()); return 0; }
  if (['run', 'stop', 'requeue', 'hook'].includes(argv[0])) return runCmd(argv, env, out, err);
  if (['status', 'fill', 'tick', 'beat', 'runs', 'sched', 'digest', 'overlap', 'branches'].includes(argv[0])) return s5Cmd(argv, env, out, err);
  if (['setup', 'doctor', 'project', 'gen'].includes(argv[0])) return setupCmd(argv, env, out, err);
  const fn = DISPATCH[argv[0]];
  if (fn) return fn(argv.slice(1), env, out, err);
  err(`error: unknown command ${argv[0]} - see norn help`);
  return 2;
}

if (isMain(import.meta.url)) {
  if (!sessionProcess() && process.argv[2] !== 'dash') { const kind = kindOf(process.argv.slice(2)), use = countProcess({ kind, cmd: process.argv[2], entry: import.meta.url }); timeProcess({ kind, cmd: process.argv[2], counted: use.counting }); }
  const code = main(process.argv.slice(2));
  if (code instanceof Promise) code.then(c => { process.exitCode = c; }); else process.exitCode = code;
}
