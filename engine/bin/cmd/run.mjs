// `norn run|stop|requeue|hook|done|pause|resume|scope|mail|wait` command handlers.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { record, loadState, RecordError, roleAddr, homeOf, RUN_ID_RE, fold, readEvents, recordsFile } from '../../lib/records.mjs';
import { sleepMs } from '../../lib/views.mjs';
import { NID } from '../../lib/nid.mjs';
import { ConfigError, loadMachine, metaRoot, expandLate, fwd } from '../../lib/config.mjs';
import { resultDir, writeResult, ResultError } from '../../lib/result.mjs';
import os from 'node:os';
import { readyGate, landGate } from '../../lib/dod.mjs';
import { critiqueHolds } from '../../lib/critique.mjs';
import { startRun, stageChoice, FILL_DEFAULTS } from '../../lib/runs.mjs';
import { fillWords } from '../../lib/fill.mjs';
import { requeueRun } from '../../lib/requeue.mjs';
import { stopRun } from '../../lib/stop.mjs';
import { parseIntent, intentWords, INTENT_USAGE } from '../../lib/stopintent.mjs';
import { RunRefused, RunError } from '../../lib/runerrors.mjs';
import { parseInputs } from '../../lib/after.mjs';
import { loadRoadmap } from '../../lib/roadmap.mjs';
import { stuckRefusal } from '../../lib/stuck.mjs';
import { lookItemsFor, lookBriefRefusal } from '../../lib/look.mjs';
import { launchParts, launchExe, refillOf } from '../../lib/launchpolicy.mjs';
import { launchArgsRefusal, modelOfferNote } from '../../lib/launchargs.mjs';
import { loginCommand, authClassOf, readAuth } from '../../lib/authguard.mjs';
import { running } from '../../lib/procs.mjs';
import { overlapOn } from '../../lib/overlap.mjs';
import { quietFlag } from '../../lib/tick.mjs';
import { POLICY_DEFAULTS, slopOn } from '../../lib/policy.mjs';
import { CLASS_LABELS, workClass } from '../../lib/workclass.mjs';
import { predictTurns, splitLine } from '../../lib/sizing.mjs';
import { isLandingStage } from '../../lib/usageguard.mjs';
import { delegateWait } from '../../lib/delegate.mjs';
import { mergeConfig } from '../../lib/mergecfg.mjs';
import { subdirOf } from '../../lib/monorepo.mjs';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { sendMail, checkMail, ackMails, listMail, formatMail, injectJson, mailRole, hookWatchdog, clearFlag, qualify, CHECKIN_TAKE_MIN } from '../../lib/mail.mjs';
import { waitCmd, WAKE_KINDS } from '../../lib/wake.mjs';
import { ctxOrder, specPolicy } from '../../lib/ctxlimit.mjs';
import { unstatedItems, checklistCounts } from '../../lib/progress.mjs';
import { fail } from '../../lib/clierr.mjs';
import { endCheck, slopPrompt, projectSlop } from '../../lib/slop/runend.mjs';
import { RUST_PARTS, ensureParts, partsOf, graphReads } from '../../lib/rustbin.mjs';
import { voiceRoute } from '../../lib/slop/voice.mjs';
import { scopeCheck, denyJson } from '../../lib/scope.mjs';
import { runAsks } from '../../lib/runasks.mjs';
import { readRefusal, FILE_RO } from '../../lib/chatact.mjs';
import { PauseError, setPause, pauseRuns, pickHalf, nearEndMin, resumeRun, resumeAll, pausedHandoffs } from '../../lib/pause.mjs';
import { PAUSE_MODES, pauseFiles, readPause } from '../../lib/pausemode.mjs';
import { NORN_BIN, shapeUsage, readJsonFile, where, afterOf, callerPath, briefNotes, briefMergeWt, itemFit, linkItem, roadView, fillOutside, fillIfQueued, readPrice, handoffOf, whole } from './shared.mjs';

// ---------- S4: norn run / norn stop / norn hook session ----------
export const RUN_USAGE = {
  run: 'norn run --executor claude|codex-sol|codex-astra|agy|fake|<configured typed executor name> --lane L --brief F [--parent RUN-n] [--worktree W] [--notes F] [--stage STAGE] [--round N] [--budget-min N] [--agent A] [--model M] [--effort E] [--class C (the work class stamped on the run; with no --model / --effort the run takes the model and effort of that class\'s routing row; else derived: workclass.mjs)] [--project <name | project.json> | --state D] [--locks D] [--machine F] [--budget F] [--no-tick] [--queue] [--json (one dispatch result on stdout)] [--wait (wait up to 24 h including queue time; exit 0 = DONE)] [--after "q:Q-n[:answered|applied],dlv:DLV-n[:merged],run:RUN-n[:done|ended|merged],dir:DIR-n[:done]"] [--inputs DLV-n,..] [--priority P0|P1|P2|P3 (default P2)] [--part-of LANE (a declared part of the item of that lane: no item collision with it)] [--plan-stage RUN-n:S<k> (this run builds stage S<k> of the plan of that planner run: the stage reads launched, whatever the brief path)] [--resume-of RUN-n (a hand-written resume: this run continues that run of the same lane, counted as its next resume)] [--item RM-n [--why W] (links the run to its roadmap item; a lane the item does not link warns, and is refused without --why when the item links other lanes)]    exit 3 = worktree held, 4 = worker or usage cap, 6 = the brief lacks its Ready lines Scope: / Tests: / Done: (policy.dod.ready refuse) (--queue: QUEUED instead, exit 0 unless --wait; --after: always QUEUED, started by the fill once every condition is met, held as "needs a ruling" when one can no longer be met; exit 3 also = a second queued / running run of the same lane + stage + round)',
  stop: `norn stop RUN-n --intent "<${INTENT_USAGE}>" --as owner|dashboard|controller|checkin [--why W (free text beside the intent; required for checkin)] [--project project.json | --state D] [--locks D]    (--intent: what is meant by the stop - Norn records and says it, it does not act on the condition; a queued run is withdrawn; a check-in withdraws only a QUEUED run - a kill stays owner / controller)`,
  requeue: 'norn requeue RUN-n [--after "<conditions as norn run --after> | none"] [--priority P0-P4] [--not-before ISO|none] --why W --as owner|dashboard|controller|checkin [--project project.json | --state D]    (a QUEUED run re-queued with new conditions or priority: same launch args, a flag left out keeps the old value (a MERGE / resolve stays at P1 or above); the old one withdrawn naming the new one; every queued run waiting on it rewired onto it; exit 3 = not queued)',
  hook: 'norn hook session --state D | --project project.json    (Claude Code SessionStart / SessionEnd hook; payload on stdin; always exits 0)',
};

// SHIP-READY minor: a misused `norn run` says the short form, never the full option list with its record-id syntax
const RUN_SHORT = 'norn run --executor E --lane L --brief F [options]    (every option: norn run --help)';

const RUN_FLAGS = ['executor', 'after', 'inputs', 'priority', 'parent', 'via', 'lane', 'brief', 'worktree', 'notes', 'stage', 'round', 'budget-min', 'agent', 'model', 'effort', 'class', 'project', 'state', 'locks', 'machine', 'budget', 'no-tick!', 'queue!', 'json!', 'as', 'why', 'wait!', 'item', 'not-before', 'part-of', 'plan-stage', 'resume-of', 'intent'];

const LIST_FLAGS = ['after', 'inputs'];   // comma lists: a repeated flag adds to the list

function runFlags(cmd, argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const s = RUN_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
    if (!s || (s === 'json!' && cmd !== 'run')) throw new RunError(`unknown flag ${a}`);
    if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    const k = a.slice(2), v = argv[++i];
    flags[k] = LIST_FLAGS.includes(k) && flags[k] !== undefined ? `${flags[k]},${v}` : v;   // cli-faults: every --after given counts, not the last
  }
  return { flags, pos };
}

// the launch spec of one run from the norn run flags (norn run, and the review / audit / fix / adopt runs the CLI starts)
// DWARVES S2 R8: a hand-written resume (the check-in's -resumeN brief) links to the run it continues the way an automatic resume does:
// resume_of + resumes (the old run's + 1). A run that is not on record, or ran another lane, is refused
function resumeLink(flags, state) {
  const id = flags['resume-of'];
  if (id === undefined) return {};
  if (!RUN_ID_RE.test(String(id))) throw new RunError(`--resume-of ${JSON.stringify(id)}: want RUN-n (the run this one continues)`);
  const old = loadState(state).items[id];
  if (old?.kind !== 'run') throw new RunError(`--resume-of ${id}: no such run in ${fwd(state)}`);
  if (old.data.lane !== flags.lane) throw new RunError(`--resume-of ${id}: it ran lane ${old.data.lane ?? '(none)'}, not ${flags.lane}`);
  return { resumeOf: id, resumes: (old.data.resumes || 0) + 1 };
}
export function runSpec(flags, env, { project, state, locks, prev }) {
  const ex = flags.executor;
  if (!ex) throw new RunError('--executor is required');
  if (!flags.lane) throw new RunError('--lane is required');
  if (flags['plan-stage'] !== undefined && !new RegExp(`^${NID('RUN')}:S\\d+$`).test(flags['plan-stage'])) throw new RunError(`--plan-stage ${JSON.stringify(flags['plan-stage'])}: want RUN-n:S<k> (a planner run and its stage key)`);
  const root = metaRoot(env);
  const mf = flags.machine || path.join(root, 'local', 'machine.json');
  const machine = flags.machine || fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null;
  const bf = flags.budget || path.join(root, 'local', 'budget.json');
  const budget = flags.budget || fs.existsSync(bf) ? readJsonFile(bf) : {};
  const xc = project?.executors?.[ex] || {};
  if (flags.class !== undefined && !Object.hasOwn(CLASS_LABELS, flags.class)) throw new RunError(`--class ${JSON.stringify(flags.class)}: want ${Object.keys(CLASS_LABELS).join(' | ')}`);
  const late = s => (s ? expandLate(s, { lane: flags.lane }) : undefined);
  // META-QUEUE-SPEC R1: the policy-derived parts (memory, profile, model / effort / agent, class table) - the fill resolves them again
  // RM-b-87 S10: a part not given comes from the stage's earlier run (prev: runs.stageChoice), kept as explicit so the fill never
  // re-defaults it; a --class names its own model / effort (its routing row)
  const taken = Object.fromEntries(['model', 'effort', 'agent'].filter(k => flags[k] === undefined && (k === 'agent' || flags.class === undefined) && prev?.data[k]).map(k => [k, prev.data[k]]));
  const explicit = { model: flags.model ?? taken.model, effort: flags.effort ?? taken.effort, agent: flags.agent ?? taken.agent, class: flags.class };
  const claudeDir = machine?.claude?.config_dir || path.join(os.homedir(), '.claude'), wt = callerPath(flags.worktree) || late(project?.lane_defaults?.worktree);
  const parts = launchParts({ project, budget, executor: ex, lane: flags.lane, stage: flags.stage, explicit, claudeDir, worktree: wt, brief: callerPath(flags.brief) }), prov = parts.provider;
  if (parts.refusal) throw new RunError(parts.refusal);   // context-breakdown S4: a Needs: mcp the policy does not cover
  let exe;
  try { exe = launchExe(ex, prov, machine, env); } catch (e) { throw new RunError(e.message); }
  const cadence = project?.policy?.cadence || {};
  const o = {
    state, locksDir: locks, executor: ex, lane: flags.lane, brief: callerPath(flags.brief), project: project?.name,
    ...(project && subdirOf(project) ? { subdir: subdirOf(project) } : {}),   // a monorepo project: the scope guard keeps a run without Scope: inside it
    worktree: wt || briefMergeWt(flags, callerPath(flags.brief)), notes: briefNotes(flags, callerPath(flags.brief)) || callerPath(flags.notes) || late(project?.lane_defaults?.notes),
    after: afterOf(flags.after), inputs: afterOf(flags.inputs, parseInputs), priority: flags.priority,
    caller: flags.as || env.META_ROLE,   // META-CONTROLLER C4: a check-in's run on a held lane is refused (runs.heldRefusal)
    part_of: flags['part-of'],   // lane-collide SPEC 4.4: this run is a declared part of that lane's item (no item collision with it)
    item: flags.item,   // collide-part S1: the door's judge reads the item as naming this lane; the item links the id this call returns (a queued run: the queue entry - the road follows it to the run that fills it, road-match S2)
    plan_stage: flags['plan-stage'],   // b86 gap 4A: the plan stage this run builds (proposals.mjs reads it launched, a copied brief too)
    ...resumeLink(flags, state),
    parent: flags.parent, via: flags.via, stage: flags.stage, round: flags.round === undefined ? undefined : Number(flags.round), budgetMin: flags['budget-min'] === undefined ? undefined : Number(flags['budget-min']),
    profile: parts.profile, cls: parts.cls, fromRow: parts.fromRow, workPolicy: parts.workPolicy, agent: parts.agent, model: parts.model, effort: parts.effort,
    modelFrom: Object.keys(taken).length ? prev.id : undefined,
    exe, headless: xc.headless ? fs.readFileSync(xc.headless, 'utf8') : undefined, env: parts.env, memory: parts.memory,
    refill: refillOf({ projectFile: project?.file, budgetFile: bf, meta: root, explicit, claudeDir }),
    limit: prov ? undefined : xc.limit, writable_roots: (xc.writable_roots || []).map(late), sandbox: xc.sandbox, provider: prov,
    policy: { startup_retry_max: cadence.startup_retry_max, auto_resume_handoff: cadence.auto_resume_handoff, auto_resume_max: cadence.auto_resume_max, trigger_on_exit: cadence.trigger_on_exit,
      fill: { ...FILL_DEFAULTS, ...(project?.policy?.fill || {}) },   // META-GTP-DAG piece 5: the resource gate of the fill
      mail: { nudge_after_min: project?.policy?.mail?.nudge_after_min ?? POLICY_DEFAULTS.mail.nudge_after_min },   // META-GTP-MAIL piece 3
      slop: { enabled: slopOn(project?.policy), project_dir: project?.project_dir, voice: project ? voiceRoute({ project, machine, author: ex, authorModel: parts.model, env }) : null } },   // META-BETA-PREP (DIR-52): the one switch; RM-45: the run end checks with the project's own rules; RM-43: the second voice's route
    // the nudge waits while these exist: the project's QUIET flag (common-rules.txt line 1) and its GPU lock file (gpu_lock.ps1)
    quiet: project ? quietFlag(project) : undefined, gpu_lock: project?.gpu_lock_file,
    budget, budget_file: path.resolve(bf),   // GAP-2: the fill reads the budget of NOW from here (runs.mjs liveBudget); budget = the copy for a resume
    paused: pauseFiles(state),
    ledger: project?.ledger, projectsDir: machine?.claude?.projects_dir, ...(ledgerConfig(machine, { metaRoot: root, machineFile: mf }) ? { git_ledger: ledgerConfig(machine, { metaRoot: root, machineFile: mf }) } : {}),
    tick: flags['no-tick'] || env.META_NO_TICK ? null : [process.execPath, NORN_BIN, 'tick', '--reason', 'exit', ...(project ? ['--project', project.file] : []), '--state', state],
    // GAP-12: a lane start refreshes the overlap check (detached, by the supervisor); no project / policy off / no tick (tests) = none
    overlap: !project || !overlapOn(project.policy) || flags['no-tick'] || env.META_NO_TICK ? null : [process.execPath, NORN_BIN, 'overlap', '--project', project.file, '--state', state, '--force'],
    ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}),
  };
  // GAP-4: every value a caller can invent (executor, model, effort, stage, lane, round, budget-min, brief; a check-in's paths) checked
  // against what exists before the run starts or queues - the refusal names the valid choices (launchargs.mjs)
  const bad = launchArgsRefusal({ executor: ex, model: flags.model, effort: flags.effort, stage: flags.stage, lane: flags.lane, round: flags.round, budgetMin: flags['budget-min'],
    brief: o.brief, worktree: o.worktree, notes: o.notes, project, budget, state, caller: o.caller });
  if (bad) throw new RunError(bad);
  if (o.caller !== 'checkin') o.offerNote = modelOfferNote({ executor: ex, model: flags.model, project, state }) ?? undefined;   // settings-models S5: the owner's run starts, noted
  if (!o.worktree) throw new RunError('--worktree is required (no project lane_defaults.worktree)');
  if (!o.brief) throw new RunError('--brief is required');
  return o;
}

// RM-b-87 S10: where a queued run's model came from, in words (null = given and the same as the stage's earlier run, or the policy's
// row / executor entry): taken from the stage's earlier run, the default with no --model, or given over a different earlier choice
function modelWords(flags, o, prev, project) {
  const now = `${o.model} ${o.effort}`;
  if (flags.model === undefined && flags.class === undefined && o.modelFrom && prev.data.model) return `model: ${now} from ${o.modelFrom} (${o.stage}'s newest earlier run; no --model given)`;
  if (flags.model === undefined && !o.fromRow?.parts.includes('model') && !project?.executors?.[o.executor]?.model) return `model: default ${now} (no --model given)`;
  if (flags.model !== undefined && prev?.data.model && `${prev.data.model} ${prev.data.effort}` !== now) return `model: ${now} given (${o.stage}'s earlier ${prev.id} ran ${prev.data.model} ${prev.data.effort})`;
  return null;
}

// usage-context S5: the brief's predicted turns from its peers (sizing.mjs), one split? line over policy.sizing.split_turns - a line, never a
// refusal, never a changed exit code; the class is the one the run record stamps (workclass.mjs). A launch with no --stage has no stage to split: no fold
const splitOf = (state, o, project) => o.stage && splitLine(predictTurns(state, { lane: o.lane, stage: o.stage, agent: o.agent ?? null, cls: workClass(o, o.workPolicy).class }), project?.policy);

/** META-OOTB F-1: how `norn run --wait` says the run item `it` of executor `ex` (entry: its project entry) ended */
export function waitEndWords(state, it, ex, entry) {
  const e = it.end || {};
  return it.state === 'running' ? 'still running' : e.outcome === 'done' ? 'exited: DONE' : e.outcome === 'stopped' ? `exited: STOPPED: ${e.why ?? ''}`.trimEnd()
    : e.outcome === 'handoff' ? 'exited: HANDOFF' : e.outcome === 'auth' ? (authClassOf(it, readAuth(state), entry) === 'vendor' ? 'exited: auth - a vendor outage, not the login (held runs resume by themselves; no login needed)' : `exited: auth - the login is down: run ${loginCommand(ex, entry)} (held runs resume by themselves)`)   // OOTB-R2 N-5
    : `${it.state}: ${e.outcome ?? it.history.at(-1)?.data?.why ?? '?'}`;
}

// One monotonic deadline covers the queue, its fill and the worker. A withdrawal is terminal, even if someone requeues it.
async function waitRun(state, id, project, out, waitMs, alive) {
  const deadline = performance.now() + waitMs, left = () => Math.max(0, deadline - performance.now());
  const read = () => fold(readEvents(recordsFile(state, 'run'))).items[id];
  const failed = why => { out(`${id} --wait: ${why}`); return 1; };
  let it = read();
  while (it?.state === 'queued') {
    if (!left()) return failed('timed out while queued');
    sleepMs(Math.min(250, left()));
    it = read();
  }
  if (it?.state === 'filled') {
    if (!it.fill?.next) return failed('fill has no worker ID');
    id = it.fill.next;
    it = read();
  }
  if (it?.state === 'running') {
    const r = delegateWait({ state, runs: [id], maxS: left() / 1000 });
    if (r.code) return failed('timed out while running');
    it = read();
  }
  if (!it || ['queued', 'filled'].includes(it.state)) return failed('cannot identify the worker');
  // The supervisor writes end before it finishes auth and queue work (CIRED-ba33455).
  // It can be our own child. Yield between probes so libuv can reap it: without /proc even a zombie answers kill(pid, 0).
  const sup = it.end?.supervisor_pid, until = Math.min(deadline, performance.now() + 120000);
  while (sup && alive(sup)) {
    const ms = until - performance.now();
    if (ms <= 0) return failed('timed out waiting for supervisor exit');
    await sleep(Math.min(ms, 100));
  }
  const ex = it.data.executor;
  out(`${id} ${waitEndWords(state, it, ex, project?.executors?.[ex])}`);
  return it.state === 'exited' && it.end?.outcome === 'done' ? 0 : 1;
}

// A resolve refused before dispatch has the same wire result as a refusal at the run door.
export function runRefusal(e, json, out) {
  out(json ? JSON.stringify({ status: 'refused', code: e.code, reason: e.reason }) : 'REFUSED: ' + e.message);
  return e.code;
}

export function runCmd(argv, env, out, err, { waitMs = 24 * 3600e3, alive = running } = {}) {
  const [cmd, ...rest] = argv;
  let json = false;
  try {
    if (cmd === 'hook') return hookCmd(rest, env, err);
    const { flags, pos } = runFlags(cmd, rest);
    json = flags.json;
    if (flags['not-before'] !== undefined && cmd !== 'requeue') throw new RunError('--not-before is a norn requeue flag');
    if (flags.intent !== undefined && cmd !== 'stop') throw new RunError('--intent is a norn stop flag');
    const { project, state, locks } = where(flags, env);
    if (cmd === 'requeue') {   // META-AUTONOMY R1
      if (pos.length !== 1) throw new RunError('requeue needs one RUN id');
      const nb = flags['not-before'];
      if (flags.after === undefined && flags.priority === undefined && nb === undefined) throw new RunError('requeue needs --after, --priority or --not-before (what changes)');
      const r = requeueRun({ state, run: pos[0], after: flags.after === undefined ? undefined : flags.after === 'none' ? [] : afterOf(flags.after), by: flags.as || env.META_ROLE, why: flags.why,
        notBefore: nb === 'none' ? null : nb, priority: flags.priority });
      const what = [flags.after !== undefined ? `after ${flags.after}` : 'its after: kept', ...(nb ? [`not before: ${nb}`] : []), ...(flags.priority ? [`priority ${r.priority}`] : [])];
      out(`REQUEUED ${r.run} -> ${r.next} (${what.join('; ')})${r.rewired.length ? `; rewired ${r.rewired.join(', ')}` : ''}`);
      fillOutside(state, 'requeue', out);   // met now = starts now (as norn run --after)
      roadView(state, project, err);   // issue #87
      return 0;
    }
    if (cmd === 'stop') {
      if (pos.length !== 1) throw new RunError('stop needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as <role>');
      // lane-state S4b: a stop says what is meant by it; none given = refused with the usage, as an unknown flag is (the caller below).
      // after-chain S1: the words name the flag - "one of: superseded-by ..." alone read as if the intent were a positional word
      if (typeof flags.intent !== 'string') throw new RunError(`stop needs --intent: a stop says what is meant by it - --intent "<${INTENT_USAGE}>"`);
      let intent; try { intent = parseIntent(flags.intent); } catch (e) { throw e instanceof RunError ? new RunError(`--intent ${JSON.stringify(flags.intent)}: ${e.message}`) : e; }
      const ev = stopRun({ state, locksDir: locks, run: pos[0], by, intent, why: flags.why });
      out(`${pos[0]} ${ev.ev === 'withdraw' ? 'withdrawn' : 'killed'}: ${intentWords(intent)}`);
      fillIfQueued(state, 'stop', out);   // work-order W3: the slot a kill frees, the run:X:ended a withdraw meets
      roadView(state, project, err);   // issue #87
      return 0;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const prev = flags.stage ? stageChoice(state, { lane: flags.lane, stage: flags.stage, executor: flags.executor }) : null;   // RM-b-87 S10
    const o = runSpec(flags, env, { project, state, locks, prev }), ex = o.executor;
    // META-OOTB F-1: a lane with no worktree = ONE line naming the command that creates it (exit 2); never a guess at who makes it
    if (!flags.queue && !fs.existsSync(o.worktree)) {
      const wt = String(o.worktree).replace(/\\/g, '/');
      err(flags.worktree ? `error: worktree not found: ${wt}` : `error: lane ${o.lane} has no worktree (${wt}): create it with: norn lane new ${o.lane} --project ${project ? project.file.replace(/\\/g, '/') : '<project.json>'}`);
      return 2;
    }
    // META-DOD 1 (DIR-68): the Definition of Ready - a brief without Scope: / Tests: / Done: is refused (exit 6) or warned per policy.dod.ready
    const rg = readyGate({ brief: o.brief, policy: project?.policy, stage: o.stage, gate: project ? mergeConfig(project).gate : null });
    if (rg.refused) throw new RunRefused(rg.refused, 6);
    if (rg.dod) o.dod = { ...rg.dod, ...(o.notes ? { notes: o.notes } : {}) };
    const fit = flags.item ? itemFit(state, flags.item, o.lane, flags.why) : null;   // META-ROADMAP S3 + issue #87: refuse before any run is recorded
    // META-CATCH S2: a look item's round >= 2 / MERGE / INSTALL brief names its before / after sheet (Look:) or is refused (exit 6)
    const looks = lookItemsFor(loadRoadmap(state), { item: flags.item, lane: o.lane });
    if (looks.length) {
      let text = null;
      try { text = o.brief && o.brief !== '-' ? fs.readFileSync(o.brief, 'utf8') : null; } catch { /* unreadable: no Look: line */ }
      const lr = lookBriefRefusal({ items: looks, text, brief: o.brief, stage: o.stage, round: o.round, policy: project?.policy });
      if (lr) throw new RunRefused(lr, 6);
    }
    // META-CATCH S1: a stuck item (stuck.json, the tick's flags) takes no further round until its approach review (exit 7)
    const sr = stuckRefusal(state, { lane: o.lane, item: flags.item, stage: o.stage, executor: ex, model: o.model });
    if (sr) throw new RunRefused(sr, 7);
    // META-DOD 3: a brief naming a plan whose review is not settled waits for it (critique.mjs; met now = no condition)
    const holds = critiqueHolds(state, o.brief);
    if (holds.length) o.after = [...(o.after || []), ...holds];
    const r = startRun(flags.queue ? { ...o, queue: true } : o);
    if (flags.item) { if (fit) err(`warning: ${fit.warn}`); linkItem(state, flags.item, 'run:' + r.run, 'launcher', err, { why: fit?.why, project }); }
    if (json) out(JSON.stringify({ status: r.queued ? 'queued' : 'started', run: r.run }));
    else if (r.queued) {
      out(`QUEUED ${r.run} lane ${o.lane} ${ex} ${o.model} ${o.effort} position ${r.position} (${r.why})`);
      const ml = modelWords(flags, o, prev, project); if (ml) out(ml);   // RM-b-87 S10: a check-in / controller sees where the model came from
      const rp = readPrice(o.brief, o.worktree, handoffOf(project?.policy, o)); if (rp) out(rp.line);   // code-tokens S5: the reading list's price, never a gate
      const sp = splitOf(state, o, project); if (sp) out(sp);
      for (const l of r.collide || []) out(l);   // lane-collide S1b: the hold's evidence and SloppaChoppa's pick (SPEC 5.2)
      for (const c of holds) out(`WAITS ${r.run} for the plan review ${c.id} (after run:${c.id}:reviewed: a clean review releases it, findings wait for the check-in's review)`);
    } else {
      out(`STARTED ${r.run} lane ${o.lane} ${ex}${o.model === ex ? '' : ' ' + o.model} ${o.effort} supervisor pid ${r.pid} log ${r.log}`);
      const rp = readPrice(o.brief, o.worktree, handoffOf(project?.policy, o)); if (rp) out(rp.line);
      const sp = splitOf(state, o, project); if (sp) out(sp);
      for (const w of r.warnings || []) out(`WARNING ${r.run}: ${w}`);   // NORN-WATCH S5 durable lane output
      for (const l of r.collide || []) out(l);   // lane-collide S1b: one collide: line per warn hit (SPEC 5.3)
    }
    const log = json ? err : out;
    if (r.queued && o.after?.length) fillOutside(state, 'run', log);   // S4: met now = starts now
    return flags.wait ? waitRun(state, r.run, project, log, waitMs, alive).catch(onError) : 0;
  } catch (e) { return onError(e); }
  function onError(e) {
    if (e instanceof RunRefused) return runRefusal(e, json, out);
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, cmd === 'run' ? RUN_SHORT : RUN_USAGE[cmd] || RUN_USAGE.run));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// Claude Code hook: SessionStart registers a RUN kind interactive, SessionEnd ends it. Never fails the session (exit 0).
function hookCmd(argv, env, err) {
  try {
    if (argv[0] !== 'session') throw new RunError('hook needs: session');
    const { flags } = runFlags('hook', argv.slice(1));
    const { state } = where(flags, env);
    const p = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!p.session_id || !p.hook_event_name) throw new RunError('payload lacks session_id / hook_event_name');
    const live = Object.values(loadState(state).items).find(i => i.kind === 'run' && i.state === 'running' && i.data.kind === 'interactive' && i.data.session_id === p.session_id);
    if (p.hook_event_name === 'SessionStart' && !live) {
      record(state, { kind: 'run', ev: 'start', by: 'launcher', data: Object.fromEntries(Object.entries({ kind: 'interactive', session_id: p.session_id,
        transcript: p.transcript_path, worktree: p.cwd, source: p.source, model: p.model }).filter(([, v]) => v !== undefined && v !== null)) });
    } else if (p.hook_event_name === 'SessionEnd' && live) {
      record(state, { kind: 'run', ev: 'end', id: live.id, by: 'launcher', data: { exit: null, outcome: 'ended', ...(p.reason ? { reason: p.reason } : {}) } });
    }
  } catch (e) { err(`norn hook: ${e.message} (ignored)`); }
  return 0;
}

// ---------- gap #3: norn done (a run's own result: the ONLY source of its outcome; NOTES are its free-form log) ----------
export const DONE_USAGE = 'norn done [--outcome done|stopped|handoff] [--why "<why>" (stopped: required)] [--handoff-file F | --handoff "<text>" (handoff: required)] [--summary "<one line>"] [--look <image> (done: the picture proof of a look item)] [--run RUN-n --state D (default: $META_RUN_ID, $META_RUN_STATE)]'
  + '   (inside a run, as its last step: writes $META_RESULT_DIR = <state>/results/RUN-n/ (result.json, HANDOFF.md); a run that never runs it ends no-result; a DONE refused: exit 4 = open slop BLOCKs, 5 = checklist lines missing, 6 = the tip conflicts with main, 7 = a question with options names no pick)';

// oh-handoff S8 (Q-b-44): a landing run never hands off - the merge queue or the check-in queues a fresh landing run instead
function refuseLandingHandoff(run, specFile, outcome) {
  if (outcome !== 'handoff') return;
  let stage = null;
  try { stage = readJsonFile(specFile).stage; } catch { /* no stage: a work run */ }
  if (isLandingStage(stage)) throw new RunError(`${run} is a landing run (stage ${stage}): it never hands off - finish the landing, or abort the merge and end stopped (--outcome stopped --why "<why>")`);
}

export async function doneCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!['--outcome', '--why', '--summary', '--handoff', '--handoff-file', '--look', '--run', '--state'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    // a run speaks for itself: inside a run (META_RUN_ID) --run may only repeat its own id
    if (flags.run && env.META_RUN_ID && flags.run !== env.META_RUN_ID) throw new RunError(`--run ${flags.run}: a run ends itself only (META_RUN_ID=${env.META_RUN_ID})`);
    const run = flags.run || env.META_RUN_ID, state = flags.state || env.META_RUN_STATE;
    if (!run) throw new RunError('no run: give --run RUN-n (inside a run, $META_RUN_ID names it)');
    if (!state) throw new RunError('no state: give --state D (inside a run, $META_RUN_STATE names it)');
    const specFile = path.join(state, 'runs', `${run}.spec.json`);
    if (!fs.existsSync(specFile)) throw new RunError(`${run} is not a run of ${fwd(state)} (no runs/${run}.spec.json)`);
    refuseLandingHandoff(run, specFile, flags.outcome);
    // look-pr S1 (RUN-b-2652 named a sheet path from inside its worktree that only exists in the main checkout; the queue then held the lane
    // on "unproven done" with nothing to lift it): the image must exist where it resolves, or nothing is recorded
    if (flags.look !== undefined && !fs.existsSync(path.resolve(flags.look))) throw new RunError(`--look ${flags.look}: ${fwd(path.resolve(flags.look))} does not exist (resolved from ${fwd(process.cwd())}): name the image by an absolute path, or one from here`);
    if (flags.handoff !== undefined && flags['handoff-file'] !== undefined) throw new RunError('--handoff and --handoff-file: give one');
    let handoff = flags.handoff;
    if (flags['handoff-file'] !== undefined) { try { handoff = fs.readFileSync(flags['handoff-file'], 'utf8'); } catch (e) { throw new RunError(`--handoff-file ${flags['handoff-file']}: ${e.code || e.message}`); } }
    const spec = readJsonFile(specFile), stated = { brief: fileText(spec.brief), notes: fileText(spec.notes) };
    if ((flags.outcome ?? 'done') === 'done' && doneChecklist(spec, stated, run, out)) return 5;
    if (doneAsks(state, run, flags.outcome ?? 'done', out)) return 7;
    if ((flags.outcome ?? 'done') === 'done' && landGate(spec, run, state, out)) return 6;   // work-order W7: a tip that conflicts with main merges it first (once)
    // SloppaChoppa 2 S2: a DONE is checked in the worker's own session (a fix costs it a few turns; a resume round costs a new process);
    // open BLOCK findings refuse it: the list, no result, exit 4. stopped and handoff are never refused (the run end checks them).
    if ((flags.outcome ?? 'done') === 'done' && await doneSlop(state, run, out, err)) return 4;
    // the supervisor's directory when it is this run's (META_RESULT_DIR), else the state's
    const dir = (env.META_RESULT_DIR && env.META_RUN_ID === run ? env.META_RESULT_DIR : null) || resultDir(state, run);
    // lane-state S4a: the count of what the notes state of the brief's checklist now, whatever the outcome - the run's end record keeps
    // it, so its progress is its own once the lane's notes file goes on to another stage (none declared: no count)
    const r = writeResult(dir, { run, outcome: flags.outcome, why: flags.why, summary: flags.summary, handoff, look: flags.look, checklist: checklistCounts(stated.brief, stated.notes, spec.stage) ?? undefined });
    out(`${run} ${r.outcome.toUpperCase()}${r.why ? `: ${r.why}` : ''} -> ${fwd(path.join(dir, 'result.json'))}${r.handoff ? ` + ${r.handoff}` : ''}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ResultError) return fail(err, e.message, DONE_USAGE);
    throw e;
  }
}

// run-closure S5 (Q-a-118): the checklist gate of a DONE -> true = refused. A brief that declares a "## Checklist" asks for one stated
// line per item in the NOTES section "Checklist" under the run's stage heading (progress.mjs statedTicks); the project's CURRENT policy.dod.checklist decides:
// refuse = the missing numbers, no result, exit 5 (the worker adds the lines: one turn, not a resumed run) | warn = the same words, the
// result written | off. No brief or no declared checklist = nothing to state; a NOTES file that cannot be read states nothing.
// stated = the run's brief and notes text, read once for the gate and for the count the result keeps
const CHECK_MODES = ['off', 'warn', 'refuse'];

const fileText = f => { try { return f ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; /* a brief or NOTES file that cannot be read states nothing: the gate and the count go on with no text */ } };

function doneChecklist(spec, stated, run, out) {
  let mode;
  try { mode = specPolicy(spec).dod?.checklist; } catch { /* a project file that does not load: the default holds */ }
  if (!CHECK_MODES.includes(mode)) mode = POLICY_DEFAULTS.dod.checklist;
  if (mode === 'off') return false;
  const miss = unstatedItems(stated.brief, stated.notes, spec.stage);
  if (!miss.length) return false;
  const one = miss.length === 1, names = miss.map(it => `${it.n} (${it.title})`).join(', '), where = spec.notes ? fwd(spec.notes) : 'your notes file';
  const words = `checklist ${one ? 'item' : 'items'} ${names} ${one ? 'has' : 'have'} no stated line in ${where}. Under \`## Checklist\` there, one line per item: \`N. done - <evidence>\` or \`N. not done - <why>\``;
  if (mode === 'warn') { out(`${run}: ${words} (policy.dod.checklist = warn: the result is written).`); return false; }
  out(`${run} DONE refused: ${words}. No result written (policy.dod.checklist = refuse). Add the lines and run \`norn done\` again, or end with \`norn done --outcome stopped --why "<the reason>"\`.`);
  return true;
}

// asks-shape AS1 (RM-b-111): the Inbox draws the star only from a question's recommend key, and a worker told no form left it off. So a
// DONE whose asks hold a question with two or more options and no pick - no one (recommended) option, no "No recommendation: <why>" - is
// refused here, where one turn of the worker fixes it: one line per miss (the file's name and line), no result, exit 7. AS2: the asks are
// exactly the ones the launcher would post for this run now (runasks.mjs runAsks: every file of the notes folder the run wrote, less what
// the lane has on record), never a second reading. stopped / handoff print the same words and write the result: a run stopping on a blocker must stop.
// AS4 (RM-b-122): a ruling with no options is refused the same way: the owner would get a bare text box (a follow-up or a reminder is no choice)
function doneAsks(state, run, outcome, out) {
  const miss = runAsks(loadState(state).items, run).filter(({ a, opts }) => a.kind === 'ruling' && (!opts.length || (opts.length >= 2 && !a.no_rec && !opts.some(x => x.rec))));
  if (!miss.length) return false;
  const words = w => (w.length > 80 ? `${w.slice(0, 79)}~` : w), refuse = outcome === 'done';
  for (const { a, opts: o, name } of miss) { const m = o.filter(x => x.marked).length;
    out(`${run}${refuse ? ' DONE refused' : ''}: question "${words(a.words)}" (${name} line ${a.line}) has ${!o.length ? 'no options' : `${o.length} options and ${a.two_answers ? 'both a (recommended) option and a "No recommendation:" line: keep one' : m > 1 ? `${m} of them are marked: mark exactly one` : 'no recommended one'}`}.`); }
  const how = [miss.some(x => x.opts.length) && 'Put (recommended) after the text of exactly one option, or write "No recommendation: <why>" in the question.',
    miss.some(x => !x.opts.length) && 'A question with no options: give it 2 to 4 options with (recommended) after the text of one, or, if it is not a choice (a follow-up, a reminder, a note), move it out of the questions section to `## Found while reading`.'].filter(Boolean).join(' ');
  out(refuse ? `${how} No result written. Fix the notes and run \`norn done\` again, or end with \`norn done --outcome stopped --why "<the reason>"\`.` : `${how} (the result is written)`);
  return refuse;
}

// the branch check of a DONE (endCheck: stored, so the run end does not run it again) -> true = refused (the list is printed).
// The skips are the run end's (supervisor slopEnd); a check that throws does not refuse: the run end checks again and holds the branch.
// NORN-DONE-FRESH: `norn done` is the engine on PATH (the main checkout's). When the check reads the code graph (rustbin graphReads, the
// supervisor's condition), norn-code of THIS engine is ensured first: a pull mid-run names a new binary nothing has built yet, and K10
// would store "could not run". A part that cannot be had refuses the DONE on rustbin's ONE reason and stores no check: a check that
// cannot run is no pass and no K10 finding. parts / rust: the list and the ensureParts options (tests inject a temp store and cargo)
export async function doneSlop(state, run, out, err, { parts = null, rust = {} } = {}) {
  const spec = readJsonFile(path.join(state, 'runs', `${run}.spec.json`)), pd = spec.policy?.slop?.project_dir;
  if (spec.kind === 'checkin' || spec.role === 'helper' || spec.readonly || !spec.worktree || !slopOn(spec.policy)) return false;
  let reads = false;
  try { reads = graphReads(projectSlop({ projectDir: pd }).rules, spec.worktree); } catch { /* the rules do not load: endCheck below names it */ }
  if (reads) {
    const start = p => out(`norn done: building ${RUST_PARTS[p].bin} (${RUST_PARTS[p].why}) for this engine's sources before the branch check; a first build takes minutes`);
    let r;
    try { r = await ensureParts(parts ?? partsOf({ parts: ['code'] }), { err, start, ...rust }); }
    catch (e) { r = { ok: false, why: `the Rust parts could not be checked: ${e.message.split('\n')[0]}` }; }
    if (!r.ok) {
      err(r.why);
      out(`${run} DONE refused: the branch check cannot run (${r.why}). No check is stored and no result written. Make the part buildable and run \`norn done\` again, or end with \`norn done --outcome stopped --why "<the reason>"\`.`);
      return true;
    }
  }
  let c, brief = null;
  try { brief = spec.brief ? fs.readFileSync(spec.brief, 'utf8') : null; } catch { /* the model rules read without it, as at the run end */ }
  try { c = endCheck({ repo: spec.worktree, state, projectDir: pd, voice: spec.policy?.slop?.voice ?? null, brief, lane: spec.lane, run }); }
  catch (e) { err(`slop: could not check (${e.message.split('\n')[0]}): the run end checks the branch again`); return false; }
  if (!c?.open.length) return false;
  out(slopPrompt(c.open, null, { projectDir: pd }));
  out(`${run} DONE refused: ${c.open.length} open slop BLOCK finding(s) on ${c.branch}, no result written. Fix them, commit, and run \`norn done\` again.`);
  return true;
}

// ---------- META-ROADMAP S1: norn road (roadmap records in roadmap.jsonl; status is derived, never typed; engine/lib/roadmap.mjs) ----------
// ---------- META-CATCH S1: norn stuck (stuck.mjs) ----------
// RM-37 (pause.mjs): `norn pause` - the pause modes, the safe pause of running runs, pause half; `norn resume` - a paused hand-off, or all
export const PAUSE_USAGE = `norn pause [--mode checkins|queue|all [--why W]] | RUN-n... [--until RUN-n|Q-n|"PR #n"|<ISO time> (what the pause waits for: recorded and said, never acted on; none = until resumed by hand)] [--why W] | --half [--n N]    [--as owner|controller] [--project F | --state D]
       (no argument: the pause in force, the runs asked to pause, the paused hand-offs; --half prints the pick and the command that confirms it)`;

export const RESUME_USAGE = 'norn resume RUN-n [--priority P0..P4] | --all    [--as owner|controller] [--project F | --state D]    (RUN-n: a paused hand-off, queued at the front; --all: the pause released, every paused hand-off queued, merges first)';

export function pauseCmd(argv, env, out, err, { resume = false } = {}) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if ((resume ? ['all'] : ['half']).includes(k)) { flags[k] = true; continue; }
      if (!['project', 'state', 'why', 'as', ...(resume ? ['priority'] : ['mode', 'n', 'until'])].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    const { project, state } = where(flags, env), by = flags.as || env.META_ROLE || 'owner';
    if (resume) {
      if (flags.all) {
        const r = resumeAll(state, { by });
        out(r.cleared ? `RELEASED ${r.cleared.label}` : 'no pause of this project to release');
        if (r.still) out(`still paused: ${r.still.label} (${r.still.file}) - the machine-level file; delete it to release every project`);
        for (const x of r.resumed) out(x.next ? `RESUME ${x.run} queued as ${x.next}` : `${x.run}: ${x.error}`);
        for (const q of r.started) out(fillWords(q, path.basename(state)));
        return 0;
      }
      if (pos.length !== 1) throw new RunError('resume needs one RUN id, or --all');
      const r = resumeRun(state, { run: pos[0], by, priority: flags.priority || 'P0' });
      out(`RESUME ${r.run} queued as ${r.next} (${flags.priority || 'P0'})`);
      fillOutside(state, 'resume', out);
      return 0;
    }
    if (flags.half) {
      if (pos.length || flags.mode) throw new RunError('--half takes no RUN id and no --mode');
      const n = flags.n === undefined ? undefined : Number(flags.n);
      if (n !== undefined && !(Number.isInteger(n) && n >= 0)) throw new RunError('--n must be a whole number');
      const pk = pickHalf(state, { n, nearEnd: nearEndMin(project?.policy) });
      out(pk.line);
      if (pk.pick.length) out(`confirm: norn pause ${pk.pick.map(r => r.id).join(' ')} --why "pause half"`);
      return 0;
    }
    if (pos.length) {
      if (flags.mode) throw new RunError('pause a run or set a mode, not both');
      // lane-state S4b: --until is the paused intent's object, typed as norn stop --intent types it
      const { kind: _k, ...until } = flags.until === undefined ? {} : parseIntent(`paused-until ${flags.until}`);
      let bad = 0;
      for (const x of pauseRuns(state, pos, { by, why: flags.why, until: flags.until === undefined ? null : until })) { if (x.error) { bad++; err(`error: ${x.error}`); } else out(`PAUSE ${x.run}: order ${x.mail} sent (urgent) - it commits, hands off and ends at its next clean point`); }
      return bad ? 2 : 0;
    }
    if (flags.mode) { const p = setPause(state, { mode: flags.mode, by, why: flags.why }); out(`PAUSED: ${p.label} - ${PAUSE_MODES[p.mode].says}`); return 0; }
    const p = readPause(pauseFiles(state)), items = Object.values(loadState(state).items).filter(i => i.kind === 'run');
    out(p ? `pause: ${p.label}${p.by ? ` by ${p.by}` : ''}${p.at ? ` since ${p.at}` : ''}${p.why ? ` (${p.why})` : ''} [${p.file}] - ${PAUSE_MODES[p.mode].says}` : 'pause: none');
    for (const r of items.filter(i => i.state === 'running' && i.pause)) out(`asked to pause: ${r.id} (${r.data.lane}) - ${r.pause.mail}`);
    for (const r of pausedHandoffs(state)) out(`paused hand-off: ${r.id} (${r.data.lane}) - resume it: norn resume ${r.id}`);
    return 0;
  } catch (e) {
    if (e instanceof PauseError || e instanceof RunError || e instanceof RunRefused || e instanceof RecordError) { err(`error: ${e.message}`); return Number.isInteger(e.code) ? e.code : 2; }
    throw e;
  }
}

// ---------- META-DOD 2: norn scope check --run RUN-n --state D (the PreToolUse hook; payload on stdin) ----------
export const SCOPE_USAGE = 'norn scope check --run RUN-n --state D    (the PreToolUse hook of a guarded run: the payload on stdin; a refusal prints the deny JSON with its reason; exit 0)';

export function scopeCmd(argv, env, out, err) {
  const f = {};
  for (let i = 1; i < argv.length; i += 2) { const k = { '--run': 'run', '--state': 'state' }[argv[i]]; if (!k || argv[i + 1] === undefined) return fail(err, 'unexpected ' + argv[i], SCOPE_USAGE); f[k] = argv[i + 1]; }
  if (argv[0] !== 'check' || !f.state) return fail(err, argv[0] !== 'check' ? 'scope needs: check' : 'check needs --state', SCOPE_USAGE);
  // the hook's --run $META_RUN_ID: a shell that did not expand it leaves the literal - the env names the run then
  const run = f.run && RUN_ID_RE.test(f.run) ? f.run : env.META_RUN_ID;
  let payload;
  try { payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch (e) { payload = { tool_name: '?', tool_input: {}, unreadable: e.message }; }
  const r = scopeCheck({ state: path.resolve(f.state), run: run || '-', payload, env });
  if (r.deny) out(denyJson(r.deny));
  return 0;
}

// ---------- chat-read-guard S1: norn read-guard (the chat's PreToolUse hook on the CLI's read tools; payload on stdin) ----------
export const READ_GUARD_USAGE = 'norn read-guard    (the PreToolUse hook of the controller chat: the payload on stdin; a read of a secret place, or a call it cannot read, prints the deny JSON with its reason; any other read prints ask, for norn_approve; exit 0)';

// the CLI asks no leave for a read inside its working folders, so norn_approve never sees it: this hook judges every call by the same
// rule (readRefusal). No state, project or run: the payload's cwd is the chat's. Fails closed: a call it cannot read is refused.
// chat-read-guard S2: any other read is answered ask - the CLI hands it to its permission prompt, norn_approve, which knows the state and
// holds the read to the Norn tool roots (promptTier); the hook stays stateless, and the roots are walked in one place
const READ_ASK = "the chat's reads are held to the Norn tool roots: norn_approve judges this one";
export function readGuardCmd(argv, env, out) {
  let p; try { p = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { p = null; }   // stdin unreadable or no JSON: no payload, refused below
  if (p?.tool_name && !FILE_RO.has(p.tool_name)) return 0;   // not a read tool: not this check's
  const why = !p?.tool_name ? 'the read check could not read the call (the hook payload is no JSON or names no tool) - refused, as keys and tokens are never reachable from a chat'
    : readRefusal(p.tool_name, p.tool_input ?? {}, p.cwd || process.cwd());
  out(why ? denyJson(why) : JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: READ_ASK } }));
  return 0;
}

export const MAIL_USAGE = 'norn mail send --to RUN-n|lane:L|role:checkin|role:controller --subject S (--body B (<= 2 KB) | --body-file F) [--urgent] [--as checkin|controller]'
  + '  |  norn mail check [--inject] [--run RUN-n (your own run) | --to role:controller]  |  norn mail ack MAIL-n [MAIL-m ...]  |  norn mail list [--to X] [--open] [--json]'
  + '    [--project project.json | --state D]    (a run speaks as itself: META_RUN_ID; --inject = the PostToolUse hook output, always exit 0;'
  + ' check with no --run / --to reads your own box: a run its run, else this home\'s controller; a check-in takes controller mail older than policy.mail.checkin_take_min, 15 min; the controller session waits for mail with norn wait --for mail; ack takes several ids, one line each, the exit code of the first refusal)';

const MAIL_FLAGS = ['project', 'state', 'to', 'subject', 'body', 'body-file', 'as', 'run', 'urgent!', 'inject!', 'open!', 'json!'];

export function mailCmd(argv, env, out, err) {
  const [sub, ...rest] = argv;
  const inject = sub === 'check' && rest.includes('--inject');
  if (inject) hookWatchdog();   // proc-hygiene: the hook ends in bounded time (mail.mjs)
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const s = MAIL_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unknown flag ${a}`);
      if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= rest.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = rest[++i];
    }
    if (!['send', 'check', 'ack', 'list'].includes(sub)) throw new RunError(sub ? `unknown mail subcommand ${sub}` : 'missing subcommand');
    if (sub === 'ack' ? !pos.length : pos.length) throw new RunError(sub === 'ack' ? 'ack needs a MAIL-n' : `unexpected ${pos[0]}`);
    if (flags.as !== undefined && !['checkin', 'controller'].includes(flags.as)) throw new RunError('--as must be checkin | controller');
    const { state, project } = where(flags, env);
    const by = mailRole(state, env, flags.as);
    if (flags.as && env.META_RUN_ID) throw new RunError(`--as: a run (META_RUN_ID=${env.META_RUN_ID}) speaks as itself`);
    const run = env.META_RUN_ID || null;
    if (sub === 'send') {
      if (flags.body !== undefined && flags['body-file'] !== undefined) throw new RunError('--body and --body-file: give one');
      const bodyFile = flags['body-file'] !== undefined ? path.resolve(flags['body-file']) : undefined;
      if (bodyFile && !fs.existsSync(bodyFile)) throw new RunError(`--body-file not found: ${flags['body-file']}`);
      const e = sendMail(state, { by, run, to: flags.to, subject: flags.subject, body: flags.body, body_file: bodyFile, urgent: !!flags.urgent });
      out(`${e.id} queued -> ${e.data.to}${e.data.urgent ? ' URGENT' : ''}`);
      return 0;
    }
    if (sub === 'check') {
      // the hook's --run $META_RUN_ID: a shell that did not expand it leaves the literal - the env names the run then
      // HOME-MAIL S2: no --run / --to = the reader's own box (a run's, else the controller's); a bare role address is this home's
      const reader = flags.run !== undefined && !RUN_ID_RE.test(flags.run) && run ? run : flags.run ?? (flags.to === undefined && run ? run : undefined);
      if (inject && !reader) throw new RunError('--inject is the hook of a run: it needs --run RUN-n');
      if (reader && flags.to !== undefined) throw new RunError('check needs one of --run RUN-n | --to role:controller');
      if (reader && reader !== run) throw new RunError(`--run ${reader}: a run takes delivery of its own mail only (META_RUN_ID=${run || '-'}); read others with norn mail list --to ${reader}`);
      const to = reader ? undefined : qualify(flags.to ?? 'role:controller', homeOf(state)?.id), ctl = roleAddr('controller', state);
      if (to && to !== ctl && !(to === roleAddr('checkin', state) && by === 'checkin')) throw new RunError(`--to: the controller's session reads ${ctl} (a run reads with --run)`);
      // DEC-a-581: a check-in (the only thing that runs unattended on each home) takes controller mail once it waited past the take age
      const takeMin = to === ctl && by === 'checkin' ? (project?.policy?.mail?.checkin_take_min ?? CHECKIN_TAKE_MIN) : null, now = Date.now();
      if (inject && reader) clearFlag(state, reader);   // hook-fast S1: down before the read (mail.mjs flagFile): a mail that lands meanwhile raises it again
      const got = checkMail(state, { by, run: reader || null, to, via: inject ? 'hook' : 'cli', ...(takeMin !== null ? { before: now - takeMin * 60000, now } : {}) });
      // META-CTX-ENFORCE R1: the same hook delivers the run's context order (ctxlimit.mjs; once per level)
      if (inject) { const o = reader ? ctxOrder(state, reader) : null; const j = injectJson(got, o?.text); if (j) out(j); return 0; }
      const left = takeMin !== null ? got.left : [];
      if (!got.length && left.length) throw new RunError(`${left.map(l => `${l.id} is ${l.age_min} min old`).join(', ')}: a check-in takes controller mail after ${takeMin} min (DEC-a-581); the controller reads it first`);
      out(got.length ? got.map(formatMail).join('\n\n') : 'no new mail');
      if (left.length) out(`left for the controller: ${left.map(l => `${l.id} (${l.age_min} min)`).join(', ')}`);
      return 0;
    }
    if (sub === 'ack') return ackMails(state, { by, run, ids: pos, out, err });
    const rows = listMail(state, { to: flags.to, open: !!flags.open });
    if (flags.json) out(JSON.stringify(rows, null, 1));
    else for (const m of rows) out(`${m.id} ${m.state} ${m.from} -> ${m.to}${m.urgent ? ' URGENT' : ''} ${m.subject}${m.where !== m.state ? `  (${m.where})` : ''}`);
    return 0;
  } catch (e) {
    // the hook never fails the tool call it follows: its errors go to stderr, exit 0
    if (inject) { err(`norn mail check --inject: ${e.message}`); return 0; }
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, MAIL_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- orphan-loops S1: norn wait, the controller's one wake call (wake.mjs) ----------
export const WAIT_USAGE = `norn wait [--for ${WAKE_KINDS.join(',')}] [--timeout-min N] [--project P | --state D]    (the controller session's wake: blocks until the first event of the asked kinds (default all) - a run changes state, a PR opens / moves / merges, main moves, an owner question opens or closes, the owner writes in a question's thread, mail for this home's controller (other homes' too, as the sync brings it) - and prints one line per event that came together (mail as norn mail check prints it, delivered), exit 0. Nothing in N min: "nothing happened in N min", exit 2; policy.wake.cap_min (60) caps N. One waiter per project and home: a new one replaces the older ("replaced by pid N", exit 3); it also ends when its parent process is gone. Reads Norn's state files only. Not for a run (its hook) or a check-in (it must not block))`;

export function waitCmdCli(argv, env, out, err) {
  try {
    const flags = {}, FL = ['project', 'state', 'for', 'timeout-min'];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--') || !FL.includes(a.slice(2))) throw new RunError(a.startsWith('--') ? `unknown flag ${a}` : `unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { state, project } = where(flags, env);
    const r = waitCmd(state, { by: mailRole(state, env), run: env.META_RUN_ID || null, kinds: flags.for, timeoutMin: flags['timeout-min'], project, env, out, err });
    return r instanceof Promise ? r.catch(e => { if (!(e instanceof RecordError)) throw e; err('error: ' + e.message); return e.code; }) : r;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, WAIT_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  run: { run: whole('run', runCmd), usage: RUN_USAGE.run, help: [['Every day', 40, 'norn run                         start a worker run in a lane worktree']] },
  stop: { run: whole('stop', runCmd), usage: RUN_USAGE.stop, help: [['Every day', 50, 'norn stop                        stop a run (a queued run is withdrawn)']] },
  requeue: { run: whole('requeue', runCmd), usage: RUN_USAGE.requeue, help: [['Every day', 80, 'norn requeue                     re-queue a queued run with new conditions or priority (its dependants follow)']] },
  hook: { run: whole('hook', runCmd), usage: RUN_USAGE.hook, help: [['Plumbing', 140, 'norn hook                        the Claude Code session hook']] },
  done: { run: doneCmd, usage: DONE_USAGE, help: [['Inside a run', 40, 'norn done                        end your run: write its result (done | stopped | handoff + its hand-off text)']] },
  pause: { run: (a, e, o, r) => pauseCmd(a, e, o, r), usage: PAUSE_USAGE, help: [['Every day', 60, 'norn pause                       pause check-ins / hold the queue / pause everything; pause a run safely (it hands off)']] },
  resume: { run: (a, e, o, r) => pauseCmd(a, e, o, r, { resume: true }), usage: RESUME_USAGE, help: [['Every day', 70, 'norn resume                      resume a paused hand-off (at the front), or --all: release the pause']] },
  scope: { run: scopeCmd, usage: SCOPE_USAGE, help: [['Plumbing', 150, 'norn scope                       the PreToolUse hook: what a run may touch']] },
  'read-guard': { run: readGuardCmd, usage: READ_GUARD_USAGE, help: [['Plumbing', 155, 'norn read-guard                  the chat\'s PreToolUse hook: no read of a key or token']] },
  mail: { run: mailCmd, usage: MAIL_USAGE, help: [['Inside a run', 30, 'norn mail                        messages between runs, the check-in and the controller']] },
  wait: { run: waitCmdCli, usage: WAIT_USAGE, help: [['Every day', 110, 'norn wait                        the controller\'s wake: block until a run, PR, main, question, the owner or mail moves']] },
};
