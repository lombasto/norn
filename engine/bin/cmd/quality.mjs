// `norn instructions|audit|critique|fix|guard|models|context|size|cv|usage|runstats|tokens|speed` command handlers.
import fs from 'node:fs';
import path from 'node:path';
import { mkScratch } from '../../lib/scratch.mjs';
import { record, loadState, RecordError, RUN_ID_RE } from '../../lib/records.mjs';
import { NID } from '../../lib/nid.mjs';
import { storedFindings } from '../../lib/advisory.mjs';
import { ConfigError, loadProject, loadMachine, metaRoot, fwd, pickProject } from '../../lib/config.mjs';
import { measuredStanding, instructionsView, formatInstructions, formatSuggest, paragraphs, applySuggestion, discover } from '../../lib/instructions.mjs';
import { auditScope, auditPrompt, auditStamp, writeStamp, auditsDir, auditsView, AUDIT_MODEL, AUDIT_EFFORT } from '../../lib/audit.mjs';
import { FIX_LANE, fixBatch, fixPlan, fixerBrief, fixerPrompt, fixerDir, findingsFile, readRunBrief, fixerSigs, sigsFile, PROPOSE_STAGE, REGISTER_STAGE, KIND_WORDS, jobFile, keepStamp, answerPrompt,
  floorPick, proposalInput, guarantorBrief, keepProposalRun, proposalCard, slopBreaks, registerDraft, registerBrief, keepRegisterRun, openDrafts, draftAnswered } from '../../lib/fixer.mjs';
import { breakChecks } from '../../lib/slop/host.mjs';
import { loadRegister, registerFile, sourceFiles, filesUnder } from '../../lib/slop/register.mjs';
import { guarantorKind } from '../../lib/slop/homes.mjs';
import { effectiveRules, replay } from '../../lib/slop/check.mjs';
import { floorOf } from '../../lib/floor.mjs';
import { subdirOf } from '../../lib/monorepo.mjs';
import { readJsonS, readText } from '../../lib/fsnap.mjs';
import { spawnSync } from 'node:child_process';
import { openCards } from '../../lib/rules.mjs';
import os from 'node:os';
import { critiqueSkip, critiqueFiles, critiquePrompt, classExecutor } from '../../lib/critique.mjs';
import { startRun, duplicateOf } from '../../lib/runs.mjs';
import { readCpu, cpuLogFile } from '../../lib/cpu.mjs';
import { RunRefused, RunError } from '../../lib/runerrors.mjs';
import { profileOf, launchSig, memoryOf, PROFILE_ROLES } from '../../lib/launchpolicy.mjs';
import { setupOf, keepUsed, setupLines, setupDecision } from '../../lib/ctxsetup.mjs';
import { insViewFile, openStore, claudeVersion } from '../../lib/ctxitems.mjs';
import { loadCatalogue, refreshCatalogue, sourceLines, catalogueFile } from '../../lib/models.mjs';
import { atomicWrite } from '../../lib/atomic.mjs';
import { withDefaults } from '../../lib/policy.mjs';
import { cvPart, renderWindow, CV_BY } from '../../lib/cv.mjs';
import { TOKEN_METHOD, TOKEN_WEIGHTS, TOKENS_V } from '../../lib/tokens.mjs';
import { guardScan, guardWatch, openGuards, formatGuard, contextSources, fileReads, GUARD_ACTIONS, SOURCES_METHOD, FILES_METHOD, M as mTok } from '../../lib/guard.mjs';
import { runTranscript, transcriptTrace, contextProbe, probeTable, probeFile } from '../../lib/standing.mjs';
import { sessionTranscripts } from '../../lib/readev.mjs';
import { turnsOf, checkOf, refit, CHECK } from '../../lib/tokencheck.mjs';
import { stageSizes, verdict, sizingThresholds, agentSizes, startupNeed, rowFor, startupLine, chainsOf } from '../../lib/sizing.mjs';
import { ctxLimits } from '../../lib/ctxlimit.mjs';
import { usageWeek, formatUsageWeek, fileLine } from '../../lib/usageweek.mjs';
import { accountCacheFile } from '../../lib/cost.mjs';
import { savingsOf, rowOf, formatSavings, laneLine, runLine, weekLine, weeksFile } from '../../lib/savings.mjs';
import { readingsNow } from '../../lib/calib.mjs';
import { idleReport, formatIdle, findSession, CAP } from '../../lib/idlegaps.mjs';
import { threadFile } from '../../lib/chatact.mjs';
import { speedReport, formatSpeed, writeSpeedReading } from '../../lib/speed.mjs';
import { fail } from '../../lib/clierr.mjs';
import { runStats, formatRunStats, RS_BY } from '../../lib/runstats.mjs';
import { refusals, HOOK_RULES, hookRules } from '../../lib/scope.mjs';
import { mergeRoundsOf } from '../../lib/deliverables.mjs';
import { shapeUsage, readJsonFile, where, machineOf, projectsDirOf, spendSources, cvOf, readPrice, handoffOf } from './shared.mjs';
import { runSpec } from './run.mjs';

// ---------- META-INSTRUCTIONS R1: norn instructions - every file that steers the agents, its load, ~tokens, cost today, hints ----------
export const INS_USAGE = 'norn instructions [--json] | suggest [--json] | confirm <file>#<anchor | L<line>> [--why "..."] [--as role] | apply <S-id> [--dry-run] [--as role]'
  + '    [--project F | --state D] [--machine F]    (the list and suggest are read-only; confirm writes a record, never the file; apply = the owner\'s tap)'
  + '    (the list shows turn 1 beside start-up = turn 1 + the mandatory reads; suggest lists dropped-but-used rows first: a profile drops what runs called)';

export function instructionsCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json' || a === '--dry-run') { flags[a.slice(2)] = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--why', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const [verb, arg, extra] = pos;
    if (verb && !['suggest', 'confirm', 'apply'].includes(verb)) throw new RunError(`unexpected ${verb}`);
    if (extra || (verb === 'suggest' && arg) || ((verb === 'confirm' || verb === 'apply') && !arg)) throw new RunError(verb === 'suggest' || extra ? `unexpected ${extra || arg}` : `norn instructions ${verb} needs ${verb === 'confirm' ? '<file>#<anchor>' : '<S-id>'}`);
    const { project, state } = where(flags, env);
    if (!project) throw new RunError('norn instructions needs --project (the files come from project.json)');
    const role = flags.as || env.META_ROLE || 'owner';
    if (verb === 'confirm') {
      const at = arg.lastIndexOf('#');
      if (at < 1) throw new RunError('confirm needs <file>#<anchor> (p<8 hex>, or L<line>)');
      const file = path.resolve(arg.slice(0, at)), anchor = arg.slice(at + 1), text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
      if (text == null) throw new RunError(`${file} does not exist`);
      const ps = paragraphs(text, null), ln = anchor.match(/^L(\d+)$/)?.[1];
      const p = ln ? ps.find(x => x.line <= Number(ln) && Number(ln) <= x.end) : ps.find(x => x.anchor === anchor);
      if (!p) throw new RunError(`no paragraph ${anchor} in ${file}`);
      const ev = record(state, { kind: 'confirm', ev: 'create', by: role, data: { file: file.replace(/\\/g, '/'), anchor: p.anchor, line: p.line, head: p.head, ...(flags.why ? { why: flags.why } : {}) } });
      out(`${ev.id} confirmed ${file.replace(/\\/g, '/')}#${p.anchor} (line ${p.line}): "${p.head.slice(0, 60)}" - its age restarts today`);
      return 0;
    }
    const mf = flags.machine || path.join(metaRoot(env), 'local', 'machine.json');
    const machine = fs.existsSync(mf) ? loadMachine(mf, { meta: metaRoot(env) }) : null;
    const v = instructionsView({ ...project, state }, { machine, budget: budgetOf(flags, env), home: machine?.home || (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir() });
    if (verb === 'apply') {
      let r;
      try { r = applySuggestion(v, arg, { role, dryRun: !!flags['dry-run'] }); } catch (e) { throw new RunError(e.message); }
      out(`${r.applied ? 'applied' : 'dry run'}: ${r.id} - ${r.removed} line(s) removed from ${r.path}`);
      return 0;
    }
    if (verb === 'suggest') { out(flags.json ? JSON.stringify({ project: v.project, day: v.day, measured: v.measured, stale_days: v.stale_days, suggest: v.suggest }, null, 1) : formatSuggest(v)); return 0; }
    out(flags.json ? JSON.stringify(v, null, 1) : formatInstructions(v));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError) return fail(err, e.message, shapeUsage(e, INS_USAGE));
    throw e;
  }
}

// ---------- META-DOD 3: norn critique --run RUN-n (the plan review; the supervisor calls it when a planning run ends DONE) ----------
const CRITIQUE_USAGE = 'norn critique --run RUN-n --project <name | project.json> [--state D] [--locks D] [--machine F] [--budget F] [--no-tick]    (queues ONE read-only review of the plan run\'s NOTES on the policy review executor, per policy.dod.critique)';

export function critiqueCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--no-tick') { flags['no-tick'] = true; continue; }
      if (!['--run', '--project', '--state', '--locks', '--machine', '--budget'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (!flags.run) throw new RunError('--run RUN-n is required (the plan run)');
    const w = where(flags, env), { project, state } = w;
    if (!project) throw new RunError('norn critique needs --project (the policy and the review executor come from project.json)');
    const items = loadState(state).items, it = items[flags.run], skip = critiqueSkip(it, items, project.policy);
    if (skip) { out(`SKIPPED ${flags.run}: ${skip}`); return 0; }
    const plan = String(it.data.notes).replace(/\\/g, '/'), files = critiqueFiles(plan), pick = classExecutor(project, 'review');
    fs.writeFileSync(files.brief, critiquePrompt({ plan, brief: it.data.brief, filter: project.policy?.dod?.critique_filter, findings: files.findings }));
    const o = runSpec({ executor: pick.executor, agent: pick.agent, model: pick.model, effort: pick.effort, class: 'review', lane: it.data.lane, stage: 'REVIEW',
      brief: files.brief, worktree: it.data.worktree, notes: files.findings, machine: flags.machine, budget: flags.budget, 'no-tick': flags['no-tick'], as: 'launcher' }, env, w);
    const r = startRun({ ...o, readonly: true, critique: { of: it.id, plan }, queue: true });
    out(`${r.queued ? 'QUEUED' : 'STARTED'} ${r.run} review of ${it.id} (${plan}): ${o.executor}${o.agent ? ' ' + o.agent : ''} ${o.model ?? '-'} ${o.effort ?? '-'}, read-only; findings -> ${files.findings}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError || e instanceof RunRefused) return fail(err, e.message, shapeUsage(e, CRITIQUE_USAGE));
    throw e;
  }
}

// ---------- META-TEND P5: norn audit start | list (the vendor prompt audit as a read-only run of kind audit) ----------
export const AUDIT_USAGE = 'norn audit start [--queue] | list [--json]    --project <name | project.json> [--state D] [--machine F] [--budget F]    (start = a read-only claude run of `/doctor prompt-audit <the project steering files>`; its report + diff become hunk cards; nothing is edited)';

export function auditCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json' || a === '--queue') { flags[a.slice(2)] = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--budget', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const [verb, extra] = pos;
    if (!['start', 'list'].includes(verb) || extra) throw new RunError(verb ? `unexpected ${extra || verb}` : 'start or list');
    const w = where(flags, env), { project, state } = w;
    if (!project) throw new RunError('norn audit needs --project (the steering files come from project.json)');
    const mf = flags.machine || path.join(metaRoot(env), 'local', 'machine.json');
    const machine = fs.existsSync(mf) ? loadMachine(mf, { meta: metaRoot(env) }) : null;
    const p = { ...project, state }, home = machine?.home || (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
    const rows = discover(p, { home, machine }), claude = claudeVersion(openStore(state).runs.values());
    if (verb === 'list') {
      const items = loadState(state).items, v = auditsView(p, items, { rows, cards: openCards(state, items), claude });
      if (flags.json) { out(JSON.stringify(v, null, 1)); return 0; }
      out(`${v.rule.mode}: ${v.rule.why}`);
      for (const t of v.triggers) out(`trigger ${t.key}: ${t.why}`);
      for (const a of v.runs) out(`${a.id} ${a.created.slice(0, 16)}Z ${a.state}${a.outcome ? ' ' + a.outcome : ''}: ${a.accepted + a.declined + a.open} hunks (${a.accepted} accepted, ${a.declined} declined, ${a.open} open)`);
      if (!v.runs.length) out('no audit has run yet: ' + v.command);
      return 0;
    }
    const scope = auditScope(rows, p);
    if (!scope.length) throw new RunError(`${project.name}: no steering files in scope (the repo, the project folder, the memory)`);
    fs.mkdirSync(auditsDir(state), { recursive: true });
    const notes = path.join(auditsDir(state), `audit-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '')}.md`);
    const brief = notes.replace(/\.md$/, '.brief.md');   // the record of what ran (the model gets the prompt itself, never this file)
    fs.writeFileSync(brief, `# Audit of ${project.name} (read-only, the vendor prompt audit)\n\nprompt: ${auditPrompt(scope)}\n\nscope (${scope.length} files):\n${scope.map(f => `- ${f}`).join('\n')}\n`);
    const o = runSpec({ executor: 'claude', lane: 'audit', stage: 'audit', brief, worktree: project.root, notes, model: AUDIT_MODEL, effort: AUDIT_EFFORT, machine: flags.machine, budget: flags.budget, as: flags.as }, env, w);
    const r = startRun({ ...o, kind: 'audit', readonly: true, promptText: auditPrompt(scope), ...(flags.queue ? { queue: true } : {}) });
    writeStamp(state, { ...auditStamp(p, rows, { claude, run: r.run }), scope });
    out(`${r.queued ? 'QUEUED' : 'STARTED'} ${r.run} audit of ${project.name}: ${scope.length} steering files, read-only, ${AUDIT_MODEL} ${AUDIT_EFFORT}; report -> ${notes.replace(/\\/g, '/')}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || e instanceof RecordError || e instanceof RunRefused) return fail(err, e.message, shapeUsage(e, AUDIT_USAGE));
    throw e;
  }
}

// ---------- META-UX-BUILD S7: norn fix start DIR-n (the fixer run of a Fix all directive; the tick starts it by code) ----------
const FIX_USAGE = 'norn fix start DIR-n [--queue] [--json] | keep RUN-n    [--project F | --state D] [--machine F] [--budget F] [--as role]   (the tick runs both: start for every active Fix all directive, a check-in never reads the ids; keep at the end of a guarantor proposal / register draft run)';
function launchFlags(argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--queue') { flags[a.slice(2)] = true; continue; }
    if (!a.startsWith('--')) { pos.push(a); continue; }
    if (!['--project', '--state', '--machine', '--budget', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    flags[a.slice(2)] = argv[++i];
  }
  return { flags, pos };
}
// a launch command's own errors are usage errors (exit 2 with its usage); anything else is a bug and throws
const launchFail = (e, err, usage) => { if ([RunError, ConfigError, RecordError, RunRefused].some(E => e instanceof E)) return fail(err, e.message, shapeUsage(e, usage)); throw e; };

export function fixCmd(argv, env, out, err) {
  try {
    const { flags, pos } = launchFlags(argv), [verb, id, extra] = pos;
    if (!['start', 'keep'].includes(verb) || !id || extra) throw new RunError('start DIR-n | keep RUN-n');
    const w = where(flags, env), { project, state } = w;
    if (verb === 'keep') return keepRun({ w, flags, env, out }, id);
    if (!project) throw new RunError('norn fix needs --project (the files the findings name are in its repo)');
    const items = loadState(state).items, d = items[id];
    if (!d || d.kind !== 'directive' || !d.data?.fixall) throw new RunError(`${id} is not a Fix all directive`);
    const batch = fixBatch(withDefaults({ policy: project.policy }).policy), pick = classExecutor(project, 'docs');   // the project policy (Settings): the docs route the dash names
    const plan = fixPlan(d, items, { batch, readBrief: readRunBrief });
    if (!plan.next) { out(`${id}: nothing to start (${plan.live ? `fixer run ${plan.live} is ${items[plan.live]?.state}` : d.state !== 'active' ? `the directive is ${d.state}` : plan.left.length ? `${plan.left.length} left: the tap approved ${plan.approved} run(s), all ran` : 'every finding taken'})`); return 0; }
    const ff = findingsFile(state, id);
    if (!fs.existsSync(ff)) throw new RunError(`${id}: no findings file yet (${ff.replace(/\\/g, '/')}): the dashboard writes it when it draws the guard view`);
    const kept = new Map(storedFindings(readJsonFile(ff).rows, path.basename(ff)).map(r => [r.id, r])), rows = plan.next.map(x => kept.get(x)).filter(Boolean);
    if (!rows.length) throw new RunError(`${id}: none of the next batch's ids is in ${path.basename(ff)}`);
    const dec = items[d.data.fixall], stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
    const notes = path.join(fixerDir(state), `${id}-${stamp}.md`), brief = notes.replace(/\.md$/, '.brief.md');
    const text = fixerBrief({ project: project.name, dir: id, dec: dec?.id ?? d.data.fixall, rows, picks: dec?.data?.picks || [], root: project.root });
    // another directive's fixer holds the lane: refuse before the brief is written (a refused start left an orphan brief per tick)
    const hold = duplicateOf({ state, lane: FIX_LANE, stage: 'fixer', kind: 'audit' });
    if (hold) throw new RunRefused(`${id}: fixer ${hold.id} is ${hold.state} (one fixer run at a time): this one starts after it`, 3);
    fs.mkdirSync(fixerDir(state), { recursive: true });
    fs.writeFileSync(brief, text);
    fs.writeFileSync(sigsFile(brief), JSON.stringify(fixerSigs(rows)));   // each finding's fingerprint as briefed: a decline holds while it matches (fixDeclines)
    const o = runSpec({ executor: pick.executor, agent: pick.agent, model: pick.model, effort: pick.effort, lane: FIX_LANE, stage: 'fixer', class: 'docs', brief, worktree: project.root, notes, machine: flags.machine, budget: flags.budget, as: flags.as }, env, w);
    const r = startRun({ ...o, kind: 'audit', readonly: true, promptText: fixerPrompt(brief), ...(flags.queue ? { queue: true } : {}) });
    const msg = { run: r.run, queued: !!r.queued, directive: id, batch: rows.length, left: plan.left.length - rows.length, brief: brief.replace(/\\/g, '/') };
    out(flags.json ? JSON.stringify(msg) : `${r.queued ? 'QUEUED' : 'STARTED'} ${r.run} fixer of ${id}: ${rows.length} finding(s), read-only, docs class (${[o.executor, o.agent, o.model, o.effort].filter(Boolean).join(' ')}); ${msg.left} left after it; answer -> ${notes.replace(/\\/g, '/')}`);
    return 0;
  } catch (e) { return launchFail(e, err, FIX_USAGE); }
}

// ---------- doc-findings-view H6b (PLAN-HOMES s.4 "How a guarantor is proposed", s.2 "Who creates rows"): the launcher ----------
// `norn register propose <row> | draft` (the register command, setup.mjs, hands both verbs here) start ONE read-only run on the fixer's queue
// path: a generated brief (fixer.mjs guarantorBrief / registerBrief) and its job file in <state>/fixer, lane fixall, kind audit, stage
// guarantor / register (one run per stage at a time), on the docs class's pick held to the worker floor (floorPick: the brief says so).
// Its end is `norn fix keep RUN-n` (the tick spawns it: tickFix): the answer checked by code, ONE card kept or none. A register draft of
// several batches starts its next batch there, so the owner's one start runs every batch, one after another, and never more.
const DAY = 864e5, stampNow = () => new Date().toISOString().replace(/[-:.]/g, '').replace(/Z$/, '');
const pickWords = o => [o.executor, o.agent, o.model, o.effort].filter(Boolean).join(' ');
const budgetOf = (flags, env) => { const bf = flags.budget || path.join(metaRoot(env), 'local', 'budget.json'); return fs.existsSync(bf) ? readJsonFile(bf) : {}; };
// the repo's files are its tracked ones (a register source is a file of the repo, never a build output)
function gitFiles(root) {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new RunError(`git ls-files in ${fwd(root)} failed: ${(r.stderr || r.error?.message || '').trim().split('\n')[0]}`);
  return r.stdout.split('\0').filter(Boolean);
}
// the ids a draft row may name as its guarantor (registerDraft's known): the built-in hook rules, the project's PH- files, the slop rules, the test files that exist
const knownIds = (pdir, tracked) => ({ hook: [...Object.keys(HOOK_RULES), ...hookRules(pdir).map(r => r.id)], slop: effectiveRules({ projectDir: pdir }).map(r => r.id),
  test: tracked.filter(f => /(^|\/)tests?\/|[._]test\.|(^|\/)test_/.test(f) && /\.(?:m?js|cjs|ts|py|rs|go)$/.test(f)), ci: [] });
// the last scan's rule ledger (<state>/instructions/rules.json, a cache): an R- rule is one no register row covers, its found enforcement a found link
const ledgerRules = state => Object.entries(readJsonS(path.join(state, 'instructions', 'rules.json'))?.rules || {}).map(([id, r]) => ({ id, ...r, unregistered: id.startsWith('R-') }));
const sideRoot = (project, side) => (side === 'project' ? project.project_dir : project.root);
function refuseHeld(state, stage, who) {
  const hold = duplicateOf({ state, lane: FIX_LANE, stage, kind: 'audit' });
  if (hold) throw new RunRefused(`${who}: ${stage} run ${hold.id} is ${hold.state} (one at a time): start it again after that run`, 3);
}
/** ONE read-only run of stage on the fixer's queue path (its brief and job file written first) -> { r, o, notes } */
function launchReadOnly({ w, flags, env, stage, brief, text, job, floor }) {
  const pick = floorPick(classExecutor(w.project, 'docs'), floor), notes = brief.replace(/\.brief\.md$/, '.md');
  fs.mkdirSync(path.dirname(brief), { recursive: true }); fs.writeFileSync(brief, text); fs.writeFileSync(jobFile(brief), JSON.stringify(job));
  const o = runSpec({ executor: pick.executor, agent: pick.agent, model: pick.model, effort: pick.effort, lane: FIX_LANE, stage, class: 'docs', brief, worktree: w.project.root, notes, machine: flags.machine, budget: flags.budget, as: flags.as }, env, w);
  return { r: startRun({ ...o, kind: 'audit', readonly: true, promptText: answerPrompt(brief), ...(flags.queue ? { queue: true } : {}) }), o, notes };
}
const started = (r, what, o, notes) => `${r.queued ? 'QUEUED' : 'STARTED'} ${r.run} ${what}, read-only, docs class (${pickWords(o)}); answer -> ${fwd(notes)}`;

export function registerRunCmd(argv, env, out, err) {
  try {
    const drop = argv.includes('--drop'), { flags, pos } = launchFlags(argv.filter(a => a !== '--drop')), [verb, id, extra] = pos;
    if (!{ draft: !id, propose: !!id && !extra && !drop }[verb]) throw new RunError('propose <row> | draft [--drop]');
    const w = where(flags, env);
    if (!w.project) throw new RunError(`norn register ${verb} needs --project (the register and its sources are the project's)`);
    return verb === 'propose' ? proposeStart({ w, flags, env, out }, id) : drop ? draftDrop({ w, out }) : draftStart({ w, flags, env, out });
  } catch (e) { return launchFail(e, err, 'norn register propose <row> | draft [--drop] [--queue] [--json] [--project P | --state D] [--machine F] [--budget F] [--as role]'); }
}
// a draft known wrong mid-way (H7 r2) is stopped here: its file records the drop, so its next keep chains nothing and keeps no card (keepRegisterRun)
function draftDrop({ w, out }) {
  const { project, state } = w, open = openDrafts(state, project.name);
  if (!open.length) throw new RunError(`register draft of ${project.name}: no open draft to drop`);
  for (const { file, d } of open) { atomicWrite(file, JSON.stringify({ ...d, dropped: new Date().toISOString() }) + '\n'); out(`register draft of ${project.name}: dropped ${path.basename(file)} (${draftAnswered(d)}): no next batch, no card`); }
  return 0;
}
function proposeStart({ w, flags, env, out }, id) {
  const { project, state } = w, reg = loadRegister(project.project_dir), row = reg?.rows.find(x => x.id === id);
  if (!row) throw new RunError(`no register row ${id} in ${fwd(registerFile(project.project_dir))}${reg ? '' : ': draft the register first (norn register draft)'}`);
  refuseHeld(state, PROPOSE_STAGE, `proposal of ${id}`);
  const root = sideRoot(project, sourceFiles(reg, { repo: [row.source] }).repo.length ? 'repo' : 'project'), file = path.join(root, row.source), input = proposalInput(row, file, readText(file));
  // the breaks a record can speak for (homes.mjs joinBreaks): a hook guarantor's scope refusals, a slop guarantor's stored findings; a row
  // with no guarantor id, or one of another kind: not measured (null), never "none recorded"
  const g = row.guarantor, ids = g?.ids || [], since = Date.now() - 30 * DAY, kindOf = ids.length ? g.kind : null;
  const breaks = kindOf === 'hook' ? refusals(state, { since }).filter(x => ids.includes(x.rule)).map(x => ({ run: x.run, at: x.at, tool: x.tool, target: x.target, watch: !!x.watch }))
    : kindOf === 'slop' ? slopBreaks(breakChecks(state), ids, since) : null;
  const floor = floorOf(budgetOf(flags, env)), kind = guarantorKind(row.text);
  const text = guarantorBrief({ project: project.name, row: input.row, places: input.places, breaks, root: project.root, floor });
  const brief = path.join(fixerDir(state), `G-${id.replace(/[^\w-]/g, '_')}-${stampNow()}.brief.md`);
  const { r, o, notes } = launchReadOnly({ w, flags, env, stage: PROPOSE_STAGE, brief, text, job: { kind: 'guarantor', row: input.row }, floor });
  out(flags.json ? JSON.stringify({ run: r.run, queued: !!r.queued, row: id, kind, brief: fwd(brief) }) : started(r, `guarantor proposal of ${id}: ${kind ? KIND_WORDS[kind] : 'no kind (the rule names nothing a check can match: the run may answer not checkable)'}`, o, notes));
  return 0;
}
function draftStart(c) {
  const { w, flags, env, out } = c;
  const { project, state } = w, pdir = project.project_dir, reg = loadRegister(pdir);
  refuseHeld(state, REGISTER_STAGE, 'register draft');
  const [o] = openDrafts(state, project.name);
  if (o) throw new RunRefused(`register draft of ${project.name}: draft ${path.basename(o.file)} is open (${draftAnswered(o.d)}): one draft at a time - start again after its card, or drop it (norn register draft --drop)`, 3);
  // the register's sources; a project with no register yet drafts from the steering files at its own folder's top (a monorepo project's
  // subdir, else the repo's), named repo-relative as sourceFiles matches them later (Apply adds them as its sources)
  const tracked = gitFiles(project.root), sub = subdirOf(project), at = sub ? sub + '/' : '', inSub = f => !sub || f.startsWith(at);
  const src = reg ? sourceFiles(reg, { repo: tracked, project: filesUnder(pdir) }) : { repo: tracked.filter(f => f === at + 'CLAUDE.md' || f === at + 'AGENTS.md'), project: [] };
  const files = ['repo', 'project'].flatMap(side => src[side].map(source => ({ source, side, text: readText(path.join(sideRoot(project, side), source)) ?? '' })));
  if (!files.length) throw new RunError(`register draft of ${project.name}: no source file found (${reg ? `the register's sources ${[...reg.sources.repo, ...reg.sources.project].join(', ') || '(none)'} match no file` : `looked for CLAUDE.md / AGENTS.md at ${at || 'the repo root'}`})`);
  // another project's tests in the same monorepo are no guarantor of this one's rules (and would swell the brief's id list)
  const floor = floorOf(budgetOf(flags, env)), known = knownIds(pdir, tracked.filter(inSub)), batch = fixBatch(withDefaults({ policy: project.policy }).policy);
  const draft = registerDraft({ files, reg, rules: ledgerRules(state), known, batch });
  if (!draft.filled.length && !draft.items.length) { out(`register draft of ${project.name}: nothing to draft (every sentence of ${files.map(f => f.source).join(', ')} has its row or is prose)`); return 0; }
  const f = path.join(fixerDir(state), `register-${stampNow()}.draft.json`), d = { project: project.name, floor, known, draft, answers: {} };
  if (!draft.runs) { const { kept } = keepRegisterRun(state, d, null, '', { readSource: (s, side) => readText(path.join(sideRoot(project, side), s)) }); out(draftChecked(kept)); return 0; }
  return draftBatch(c, f, d, 0);
}
/** start batch k of a register draft (its draft file saved first: the run's end reads it) */
function draftBatch({ w, flags, env, out }, f, d, k) {
  const items = d.draft.batches[k], brief = f.replace(/\.draft\.json$/, `-${k + 1}.brief.md`);
  const text = registerBrief({ project: d.project, items, known: d.known, taken: d.draft.taken, run: k + 1, runs: d.draft.runs, floor: d.floor });
  atomicWrite(f, JSON.stringify(d) + '\n', { dir: true });
  const { r, o, notes } = launchReadOnly({ w, flags, env, stage: REGISTER_STAGE, brief, text, job: { kind: 'register', draft: fwd(f), batch: k }, floor: d.floor });
  out(flags.json ? JSON.stringify({ run: r.run, queued: !!r.queued, draft: fwd(f), batch: k + 1, runs: d.draft.runs }) : started(r, `register draft of ${d.project}: run ${k + 1} of ${d.draft.runs}, ${items.length} sentence(s) of ${items[0].source}`, o, notes));
  return 0;
}
const draftChecked = k => `register draft checked: ${k.rows.length} row(s), ${Object.values(k.prose).flat().length} prose, ${k.dropped.length} dropped: ONE card on Docs > Rules${k.dropped.length ? ` (dropped: ${k.dropped.slice(0, 5).map(x => `${x.id} ${x.why}`).join('; ')})` : ''}`;
/** `norn fix keep RUN-n`: the end of a proposal / register run - its answer checked by code (fixer.mjs keepProposalRun / keepRegisterRun),
 *  ONE card kept or none, the register draft's next batch started; the job file records the check, so a second keep changes nothing */
function keepRun(c, id) {
  const { w, out } = c;
  const { project, state } = w, r = loadState(state).items[id];
  if (r?.kind !== 'run' || r.data?.lane !== FIX_LANE || ![PROPOSE_STAGE, REGISTER_STAGE].includes(r.data.stage)) throw new RunError(`${id} is not a guarantor proposal or register draft run`);
  if (!r.end) throw new RunError(`${id} is ${r.state}: its end runs norn fix keep`);
  const jf = jobFile(r.data.brief), job = readJsonS(jf);
  if (!job) throw new RunError(`${id}: no job file beside its brief (${fwd(jf)})`);
  if (job.checked) { out(`${id}: already checked (${job.checked.at}: ${job.checked.state})`); return 0; }
  const answer = (r.data.notes && readText(r.data.notes)) ?? '', mark = (s, why = null) => atomicWrite(jf, JSON.stringify({ ...job, checked: { at: new Date().toISOString(), state: s, ...(why ? { why } : {}) } }) + '\n');
  // a check that throws (the replay's git, a file it reads) marks the job failed: unchecked, the tick would spawn this keep every 5 minutes without end
  const checked = (what, f) => { try { return f(); } catch (e) { mark('failed', `the check threw: ${e.message}`); fs.rmSync(keepStamp(state, id), { force: true }); out(`${id}: ${what}: the check threw: ${String(e.message).split('\n')[0]} (no card; the job is marked failed)`); return null; } };
  if (job.kind === 'guarantor') {
    // a slop rule is replayed over the last 50 merges of the repo, as the check runs it (check.mjs replay: its new findings per merge)
    const a = checked(`guarantor proposal of ${job.row?.id}`, () => keepProposalRun(state, job, answer, { replay: rule => replay({ repo: project.root, old: rule.id, as: [], rules: [rule] }) }));
    if (!a) return 1;
    mark(a.state, a.why);
    out(a.state === 'card' ? `${id}: guarantor proposal ${a.rule.id} of ${a.row.id}: ONE card on Docs > Guarantors${a.would ? ` (${proposalCard(a).would})` : ''}`
      : a.state === 'not-checkable' ? `${id}: guarantor proposal of ${a.row.id}: not checkable: ${a.why} (no card)` : `${id}: guarantor proposal of ${a.row.id} failed: ${a.why} (no card)`);
  } else {
    const d = readJsonS(job.draft);
    const k = checked(`register draft run ${job.batch + 1}`, () => { if (!d?.draft) throw new Error(`its register draft ${job.draft} is gone`); return keepRegisterRun(state, d, job.batch, answer, { readSource: (s, side) => readText(path.join(sideRoot(project, side), s)) }); });
    if (!k) return 1;
    const { next, kept } = k;
    atomicWrite(job.draft, JSON.stringify(d) + '\n'); mark(kept ? 'card' : d.dropped ? 'dropped' : 'answered');
    out(`${id}: register draft run ${job.batch + 1} of ${d.draft.runs} answered${d.dropped ? '; the draft was dropped: no next batch, no card' : ''}`);
    if (next !== null) draftBatch({ ...c, flags: { ...c.flags, queue: true } }, job.draft, d, next); else if (kept) out(draftChecked(kept));   // the next batch on the queue path, as the tick starts a fixer; a dropped draft: neither
  }
  fs.rmSync(keepStamp(state, id), { force: true });
  return 0;
}

// ---------- META-GTP-MAIL: norn mail send | check [--inject] | ack | list (agent mail; engine/lib/mail.mjs) ----------
// ---------- META-GTP-CV piece 2: norn cv (the worker track record per routing key; read-only but for views/CV.md via `norn rec views`) ----------
// ---------- META-GUARD R1 item 2: norn usage - where the week's tokens went (per lane + stage, top 5 spenders, the context producers) ----------
export const USAGE_USAGE = 'usage: norn usage [--week] [--by lane|model] [--json] [--sources] [--project project.json | --state D] [--machine F] [--budget F] [--now UTC]    (read-only; default the last 7 days to now, --week = the plan week since the budget reset, with the account readings now (weekly + each calibrated model; none on API billing); --by model = one row per model version x window x effort and the lanes that ran on two of them (default lane: per lane + stage); --sources reads every run\'s transcript for its context producers and the files it read)\n'
  + `       norn usage --idle [--session <id>]... [--cap N] [--json] [--project project.json | --state D] [--machine F] [--now UTC]    (read-only: what idle gaps cost a session's prompt cache, from its CLI session log - cold returns per gap, the lifetime its writes were marked with, the replay of a ping every 50 idle minutes at most K in a row (* = --cap, default ${CAP}); no --session = the project's chat sessions; an id or its first characters)`;

/** norn usage's command line -> flags (--session repeats: one report over several sessions) */
function usageFlags(argv) {
  const flags = { session: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--week', '--json', '--sources', '--idle'].includes(a)) { flags[a.slice(2)] = true; continue; }
    if (!['--project', '--state', '--machine', '--budget', '--now', '--session', '--cap', '--by'].includes(a)) throw new RunError(`unexpected ${a}`);
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    if (a === '--session') flags.session.push(argv[++i]); else flags[a.slice(2)] = argv[++i];
  }
  if (!flags.idle && (flags.session.length || flags.cap)) throw new RunError('--session and --cap go with --idle');
  if (flags.by && !['lane', 'model'].includes(flags.by)) throw new RunError(`--by must be lane | model (got ${flags.by})`);
  return flags;
}

export function usageCmd(argv, env, out, err) {
  try {
    const flags = usageFlags(argv);
    if (flags.idle) return idleCmd(flags, env, out, err);
    const m = machineOf(flags, env);
    let targets;
    if (flags.project || flags.state) { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    else if (m.machine?.projects?.length) targets = m.machine.projects.map(p => { const project = loadProject(p.config, { meta: m.root }); return { project, state: project.state }; });
    else { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    const now = flags.now ? Date.parse(flags.now) : Date.now();   // the caller's clock (tests pin it)
    if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
    const B = withDefaults(m.budget || {});
    const readings = flags.week ? readingsNow({ budget: B, ...spendSources(m, env) }, new Date(now)) : null;   // model-limits S2c: the weekly estimate + model readings
    // usage-context S1a / S1b: the sessions outside runs and every ended Claude run's $ read the account cache the dashboard's refresher keeps
    // (the newest of the home's project states: a project first before keeps a stale one; read only, never scanned here)
    const u = usageWeek(targets.map(t => ({ ...cvPart(t.project || {}, { state: t.state }), root: t.project?.root ?? null, state: t.state })), { now, week: !!flags.week, resetAt: B.reset, usdPerPct: B.usd_per_pct ?? null,
      projectsDir: projectsDirOf(m.machine, env), codexDir: path.join(env.USERPROFILE || env.HOME || '', '.codex', 'sessions'), sources: !!flags.sources, lean: true, readings,
      accountFile: accountCacheFile(targets[0].state) });
    out(flags.json ? JSON.stringify(u, null, 1) : formatUsageWeek(u, { by: flags.by }));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, USAGE_USAGE);
    throw e;
  }
}

// savings S1 (RM-b-23): what the hand-offs saved against one plain session per task (lib/savings.mjs), with the check-ins' cost and the net
export const SAVINGS_USAGE = 'usage: norn savings [--project <name | project.json> | --state D | --all] [--lane L | --run RUN-n | --weeks] [--days N] [--json] [--machine F] [--now UTC]    (read-only; the ended runs '
  + 'of the last N days (default 7): their cost against the same model calls as one plain session per task with no hand-off - saved, check-ins, net, each with its range - '
  + 'per lane + stage, the counts priced nowhere, the priced / CLI cost ratio and how it is estimated; --all = every project of machine.json; --lane / --run = that lane\'s or run\'s '
  + 'one line (--json: its unit rows); --weeks = the closed weeks the tick stored, newest first, nothing replayed)';
function savingsFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--all', '--json', '--weeks'].includes(a)) { flags[a.slice(2)] = true; continue; }
    if (!['--project', '--state', '--machine', '--days', '--now', '--lane', '--run'].includes(a)) throw new RunError(`unexpected ${a}`);
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    flags[a.slice(2)] = argv[++i];
  }
  if (['lane', 'run', 'weeks', 'all'].filter(f => flags[f]).length > 1) throw new RunError('--lane, --run, --weeks and --all exclude each other');
  if (flags.all && (flags.project || flags.state)) throw new RunError('--all or --project / --state, not both');
  return flags;
}
// --weeks: the stored rows only, newest first - a past week's transcripts may be gone, and the replay takes seconds
function storedWeeks(flags, env) {
  const { state } = where(flags, env); let rows = [];
  try { rows = fs.readFileSync(weeksFile(state), 'utf8').split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; /* a torn last line */ } }).reverse(); } catch { /* no week stored yet */ }
  return flags.json ? JSON.stringify(rows, null, 1) : rows.length ? rows.map(weekLine).join('\n') : 'no closed week stored yet';
}
export function savingsCmd(argv, env, out, err) {
  try {
    const flags = savingsFlags(argv);
    if (flags.weeks) { out(storedWeeks(flags, env)); return 0; }
    const now = flags.now ? Date.parse(flags.now) : Date.now(), days = flags.days === undefined ? 7 : Number(flags.days);   // the caller's clock (tests pin it)
    if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
    if (!(days > 0)) throw new RunError(`--days must be a number above 0 (got ${flags.days})`);
    const m = machineOf(flags, env);
    if (flags.all && !m.machine?.projects?.length) throw new RunError(`--all needs a machine.json with projects (${m.mf})`);
    const targets = flags.all ? m.machine.projects.map(p => loadProject(p.config, { meta: m.root })).map(p => ({ name: p.name, state: p.state })) : [where(flags, env)].map(t => ({ name: t.project?.name, state: t.state }));
    const parts = targets.map(t => ({ project: t.name || path.basename(path.resolve(t.state)), items: Object.values(loadState(t.state).items), state: t.state }));
    const s = savingsOf(parts, { now, days, projectsDir: projectsDirOf(m.machine, env) }), p = rowOf(s);
    if (flags.lane || flags.run) out(flags.json ? JSON.stringify(p.units.filter(u => (flags.lane ? u.lane === flags.lane : u.runs.includes(flags.run))), null, 1) : flags.lane ? laneLine(p, flags.lane) : runLine(p, flags.run, { started: parts[0].items.find(i => i.id === flags.run)?.created }));
    else out(flags.json ? JSON.stringify(s, null, 1) : formatSavings(s));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, SAVINGS_USAGE);
    throw e;
  }
}

// cache-warm S1: norn usage --idle - the before / after reading of the keep-warm rule (lib/idlegaps.mjs). The sessions: the ids given, else
// every vendor session of the project's chat thread (its segment lines); a segment whose session never began has no log and is skipped
function idleCmd(flags, env, out, err) {
  const now = flags.now ? Date.parse(flags.now) : Date.now(), cap = flags.cap === undefined ? CAP : Number(flags.cap);
  if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
  if (!Number.isInteger(cap) || cap < 1 || cap > 24) throw new RunError(`--cap ${flags.cap}: a whole number of pings, 1 to 24`);
  const dir = projectsDirOf(machineOf(flags, env).machine, env), files = [];
  if (flags.session.length) for (const sid of flags.session) { const f = findSession(dir, sid); if (!f) return fail(err, `no session log ${sid} in the CLI's projects folder`, null); files.push(f); }
  else {
    const tf = threadFile(where(flags, env).state), rows = (fs.existsSync(tf) ? fs.readFileSync(tf, 'utf8') : '').split('\n');
    const sids = [...new Set(rows.flatMap(r => { try { const l = JSON.parse(r); return l.kind === 'segment' && l.session_id ? [l.session_id] : []; } catch { return []; } }))];   // a torn line (the chat writing it) names no segment
    for (const sid of sids) { const f = findSession(dir, sid); if (f) files.push(f); }
    if (!files.length) { out(`no chat session with a log yet (${sids.length} segment${sids.length === 1 ? '' : 's'} in the thread); name one with --session <id>`); return 0; }
  }
  const r = idleReport(files.map(f => ({ sid: path.basename(f, '.jsonl'), text: fs.readFileSync(f, 'utf8') })), { now, cap });
  out(flags.json ? JSON.stringify(r, (k, v) => (v === Infinity ? 'all' : v), 1) : formatIdle(r));
  return 0;
}

// ---------- code-tokens S6: norn tokens check - the counter against the counts in the runs' transcripts (a report: exit 0, writes nothing) ----------
// ---------- DWARVES S2: norn runstats - per ended worker run its box-score facts, per group the 2.4 index (runstats.mjs) ----------
export const RUNSTATS_USAGE = 'usage: norn runstats [--json] [--project P | --state D] [--since YYYY-MM-DD | Nd] [--by lane|config|dwarf] [--machine F]    (read-only: one row per ended worker run, one index row per group (default dwarf) against the crew\'s runs like its own; a field a run lacks reads "not recorded", never 0; no --project / --state = every project in machine.json)';
const RUNSTATS_FLAGS = ['json!', 'project', 'state', 'since', 'by', 'machine'];
// --since YYYY-MM-DD | Nd -> ms (none = every run)
function sinceOf(v) {
  if (v === undefined) return 0;
  const d = /^(\d+)d$/.exec(v), ms = d ? Date.now() - Number(d[1]) * 86400e3 : /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : NaN;
  if (!Number.isFinite(ms)) throw new RunError(`--since must be YYYY-MM-DD or Nd, e.g. 30d (got ${v})`);
  return ms;
}
export function runstatsCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], s = a.startsWith('--') && RUNSTATS_FLAGS.find(x => x.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unexpected ${a}`);
      if (s.endsWith('!')) { flags[s.slice(0, -1)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[s] = argv[++i];
    }
    const by = flags.by ?? 'dwarf';
    if (!RS_BY.includes(by)) throw new RunError(`--by must be ${RS_BY.join(' | ')} (got ${flags.by})`);
    const since = sinceOf(flags.since);
    const m = machineOf(flags, env);
    const targets = flags.project || flags.state || !m.machine?.projects?.length ? [where(flags, env)]
      : m.machine.projects.map(p => { const project = loadProject(p.config, { meta: m.root }); return { project, state: project.state }; });
    const src = { runs: [], refusals: [], questions: [], merged: [] };
    for (const { project, state } of targets) {
      const name = project?.name ?? path.basename(path.resolve(state));
      for (const i of Object.values(loadState(state).items)) if (i.kind === 'run' || i.kind === 'question') src[i.kind === 'run' ? 'runs' : 'questions'].push({ ...i, project: name });
      for (const r of refusals(state)) src.refusals.push({ ...r, project: name });
      for (const x of mergeRoundsOf(state)) if (x.merged_at) for (const run of x.runs) src.merged.push({ project: name, run });
    }
    const v = runStats(src, { by, since });
    out(flags.json ? JSON.stringify(v, null, 1) : formatRunStats(v));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, RUNSTATS_USAGE);
    throw e;
  }
}

const TOKENS_USAGE = 'usage: norn tokens check [--project P | --state D] [--days N] [--json] [--machine F] [--now UTC]    (read-only; default the last 14 days)';

const pctS = v => (v === null ? '-' : (v * 100).toFixed(1) + ' %'), pctT = v => (v === null ? '-' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + ' %');

export function tokensCmd(argv, env, out, err) {
  try {
    const flags = {};
    if (argv[0] !== 'check') throw new RunError(argv[0] ? `unexpected ${argv[0]}` : 'tokens needs check');
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--project', '--state', '--days', '--machine', '--now'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const days = flags.days === undefined ? 14 : Number(flags.days);
    if (!(days > 0)) throw new RunError(`--days ${flags.days}: want a number > 0`);
    const now = flags.now ? Date.parse(flags.now) : Date.now();
    if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
    const { state } = where(flags, env), m = machineOf(flags, env);
    const files = sessionTranscripts(state, loadState(state).items, { projectsDir: projectsDirOf(m.machine, env), now, days });
    const turns = files.flatMap(turnsOf), c = checkOf(turns), w = c.verdict === 'drift' ? refit(turns) : null;
    if (flags.json) { out(JSON.stringify({ days, transcripts: files.length, ...c, refit: w, weights: TOKEN_WEIGHTS, version: TOKENS_V }, null, 1)); return 0; }
    out(`${files.length} transcripts of the last ${days} days, ${turns.length} turns (counter ${TOKENS_V})`);
    out(`${'model'.padEnd(26)} ${'turns'.padStart(6)} ${'total error'.padStart(12)} ${'median'.padStart(8)} ${'90th'.padStart(8)}`);
    for (const [k, r] of [...Object.entries(c.models), ['all', c.all]])
      out(`${k.padEnd(26)} ${String(r.turns).padStart(6)} ${pctT(r.total).padStart(12)} ${pctS(r.median).padStart(8)} ${pctS(r.p90).padStart(8)}${r.drift ? '  drift' : ''}`);
    if (c.verdict === null) out(`the sample is too small for a verdict: ${turns.length} turns, ${CHECK.min_turns} wanted (try --days)`);
    else if (c.verdict === 'hold') out(`the weights hold (total within ${CHECK.total_pct} %, median within ${CHECK.median_pct} %)`);
    else {
      out(`DRIFT: the counter is off beyond ${CHECK.total_pct} % in total or ${CHECK.median_pct} % per turn at the median`);
      out('refit weights (now -> refit): ' + Object.keys(TOKEN_WEIGHTS).map(k => `${k} ${TOKEN_WEIGHTS[k]} -> ${w?.[k] === undefined ? '-' : w[k].toFixed(4)}`).join(', '));
      out('Changing them is a code change to engine/lib/tokens.mjs, with a new TOKENS_V; this check writes nothing.');
    }
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, TOKENS_USAGE);
    throw e;
  }
}

// ---------- worker-speed: norn speed - tok/s and the wall split of each ended worker run, by the number of workers running beside it ----------
const SPEED_USAGE = 'usage: norn speed [--hours N] [--json] [--project project.json | --state D] [--machine F] [--now UTC]    (default the last 24 h; no --project / --state = every project in machine.json; writes only <state root>/speed-reading.json, the verdict STATUS shows)';

export function speedCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!['--hours', '--project', '--state', '--machine', '--now'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const hours = flags.hours === undefined ? 24 : Number(flags.hours);
    if (!(hours > 0)) throw new RunError(`--hours ${flags.hours}: want a number > 0`);
    const now = flags.now ? Date.parse(flags.now) : Date.now();
    if (!Number.isFinite(now)) throw new RunError(`--now ${flags.now} is not a date`);
    const m = machineOf(flags, env);
    let targets;
    if (flags.project || flags.state) { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    else if (m.machine?.projects?.length) targets = m.machine.projects.map(p => { const project = loadProject(p.config, { meta: m.root }); return { project, state: project.state }; });
    else { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    const parts = targets.map(t => ({ project: t.project?.name || path.basename(path.resolve(t.state)), items: Object.values(loadState(t.state).items) }));
    // tool-wait S1: each project's GPU lock (gpu_lock_file, the file gpu_lock.ps1 holds) is a lock its runs' shell results may name
    const gpuLocks = [...new Set(targets.map(t => t.project?.gpu_lock_file).filter(Boolean).map(g => path.basename(g)))];
    const rep = speedReport(parts, { now, hours, gpuLocks, projectsDir: projectsDirOf(m.machine, env), cpu: readCpu({ file: cpuLogFile(m.root), from: now - (hours + 48) * 3600000, to: now }) });
    out(flags.json ? JSON.stringify(rep, null, 1) : formatSpeed(rep));
    writeSpeedReading(path.dirname(path.resolve(targets[0].state)), rep);   // the state root of the projects: STATUS reads it there
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, SPEED_USAGE);
    throw e;
  }
}

// ---------- META-GUARD R1: norn guard - the live usage guard (runaway / over the hand-off line / tool spam), alarms as GRD records ----------
export const GUARD_USAGE = 'usage: norn guard [--json]    (read-only: every live run vs its peers + the open GRD alarms)\n'
  + '       norn guard watch [--json]    (the tick runs it: raise a GRD record per new alarm, close those of ended runs)\n'
  + '       norn guard rule GRD-n --action let-run|mail|stop --why W [--as role]    (the check-in ruling; Norn never kills a run by itself)\n'
  + '       norn guard sources RUN-n [--json]    (a run\'s context growth by source: tool output by tool, its own text, injected text; the files it read most)\n'
  + '       [--project project.json | --state D] [--machine F]';

export function guardCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--action', '--why', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const [verb, arg, extra] = pos;
    if (verb && !['watch', 'rule', 'sources'].includes(verb)) throw new RunError(`unexpected ${verb}`);
    if (extra || (!verb || verb === 'watch') && arg) throw new RunError(`unexpected ${extra || arg}`);
    const { project, state } = where(flags, env), p = project || {}, m = machineOf(flags, env), o = { projectsDir: projectsDirOf(m.machine, env) };
    if (verb === 'rule') {
      if (!new RegExp(`^${NID('GRD')}$`).test(arg || '')) throw new RunError('rule needs GRD-n');
      if (!GUARD_ACTIONS.includes(flags.action)) throw new RunError(`--action must be ${GUARD_ACTIONS.join(' | ')}`);
      if (!flags.why) throw new RunError('rule needs --why');
      record(state, { kind: 'guard', ev: 'rule', id: arg, by: flags.as || env.META_ROLE || 'controller', data: { action: flags.action, why: flags.why } });
      out(`${arg} ruled: ${flags.action}${flags.action === 'let-run' ? '' : flags.action === 'mail' ? ' (send it: NORN mail send --to RUN-n)' : ' (stop it: NORN stop RUN-n)'}`);
      return 0;
    }
    if (verb === 'sources') {
      const r = loadState(state).items[arg];
      if (!r || r.kind !== 'run') throw new RunError(`no run ${arg}`);
      const file = runTranscript(r, o), t = file ? transcriptTrace(file) : null, s = t ? contextSources(t) : null, files = t ? fileReads(t) : [];
      if (!s) throw new RunError(`${arg}: no transcript found`);
      const { ctx: _ctx, ...v } = s;
      if (flags.json) { out(JSON.stringify({ run: arg, ...v, files_read: files, method: SOURCES_METHOD, files_method: FILES_METHOD }, null, 1)); return 0; }
      const pc = x => (x === null ? '-' : Math.round(x * 100) + ' %');
      out(`${arg}: ${s.turns} calls, cache reads ${mTok(s.cache_read)}; standing context ${mTok(s.standing.tokens)} = ${pc(s.standing.share)} of them`);
      for (const x of s.sources) out(`- ${x.key.replace(/^tool:/, 'tool ')}: ~${mTok(x.tokens)} tokens -> ${mTok(x.reread)} cache reads (${pc(x.share)})`);
      if (s.max) out(`largest tool result: ${s.max.tool} ~${mTok(s.max.tokens)} tokens (call ${s.max.at})`);
      out(SOURCES_METHOD);
      if (files.length) { out('files read most (the ten whose reads caused the most cache reads; --json: all):'); for (const z of files.slice(0, 10)) out(fileLine(z)); out(FILES_METHOD); }
      return 0;
    }
    if (verb === 'watch') {
      const r = guardWatch(state, p, { ...o, by: flags.as || env.META_ROLE || 'launcher' });
      if (flags.json) { out(JSON.stringify({ raised: r.raised, closed: r.closed, scan: r.scan }, null, 1)); return 0; }
      out(`guard: ${r.scan.runs.length} live run(s); raised ${r.raised.map(x => `${x.id} ${x.run} ${x.cls}`).join(', ') || 'none'}; closed ${r.closed.join(', ') || 'none'}`);
      return 0;
    }
    const sc = guardScan(state, p, o), open = openGuards(state);
    if (flags.json) out(JSON.stringify({ ...sc, open }, null, 1)); else out(formatGuard(sc, open));
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, GUARD_USAGE));
    throw e;
  }
}

// ---------- settings-models S4: norn models - the model catalogue of a state home (the live lists merged over the built-in list) ----------
export const MODELS_USAGE = 'usage: norn models [--json] [--project P | --state D] [--machine F]    (the merged catalogue: per harness its source and the date of its list; per model offered yes / no / ? (not known))\n'
  + '       norn models refresh [--project P | --state D] [--machine F]    (ask each harness CLI of this machine for the models its login is offered - no prompt, no plan usage - and write <state home>/model-catalogue.json; the tick does it once a day)';

export function modelsCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (pos.length > 1 || (pos.length && pos[0] !== 'refresh')) throw new RunError(`unexpected ${pos[pos.length - 1]}`);
    const home = path.dirname(path.resolve(where(flags, env).state));
    if (pos[0] === 'refresh') {
      if (flags.json) throw new RunError('--json goes with the list (norn models --json)');
      const r = refreshCatalogue(home, { machine: machineOf(flags, env).machine, env });
      const lines = sourceLines(r);
      for (const l of lines.length ? lines : ['no harness CLI on this machine (machine.json): the built-in list stands']) out(l);
      out(`written ${fwd(catalogueFile(home))}`);
      return Object.values(r.sources).some(s => !s.ok) ? 1 : 0;
    }
    const cat = loadCatalogue(home);
    if (flags.json) { out(JSON.stringify(cat, null, 1)); return 0; }
    const yn = v => (v === true ? 'yes' : v === false ? 'no' : '?');
    for (const h of [...new Set(cat.models.map(m => m.harness))]) {
      const s = cat.sources?.[h];
      out(`${h}: ${s?.at ? `live list of ${s.at.slice(0, 16).replace('T', ' ')}Z (${s.how})` : `built-in list of ${cat.built_in}`}${s && !s.ok ? ` - last refresh failed: ${s.error}` : ''}`);
      if (h === 'claude') out(`  aliases: ${Object.entries(cat.aliases?.claude || {}).map(([a, id]) => `${a} -> ${id}`).join(', ')}`);
      for (const m of cat.models.filter(x => x.harness === h)) out(`  ${m.id.padEnd(28)} ${m.label.padEnd(16)} offered ${yn(m.offered)}${m.visibility === 'hide' ? ' (hidden)' : ''}${m.upgrade ? ` (upgrade: ${m.upgrade})` : ''}`);
    }
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, MODELS_USAGE);
    throw e;
  }
}

// ---------- context-breakdown S4: norn context probe - the launch switches of PLAN 4.1 measured on this PC's Claude Code ----------
const CONTEXT_USAGE = 'usage: norn context use | setup | probe\n'
  + '       norn context use [--role R] [--project P] [--json]    (what each role called in the window; loaded, never called)\n'
  + '       norn context setup --role R [--keep-used] [--dry] [--as WHO] [--project P] [--json]    (the review of the Context page\'s "Review the setup": '
  + 'the change in words, the predicted turn 1 range, what has no switch; --keep-used: Keep what the runs used; without --dry a change is saved: '
  + 'project.json policy.launch + a "context setup" decision)\n'
  + '       norn context probe [--cwd D] [--exe F] [--project P | --state D] [--machine F] [--json]    (21 one-word Claude Code launches on Haiku, '
  + 'no session kept, about $0.03: what each switch of the launch policy takes off turn 1 on this CLI version; writes <state home>/context-probe.json. '
  + '--cwd: the folder the launches start in (default the project root, else this folder); --exe: the claude CLI (default machine.json claude.exe))';

export function contextCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (['--json', '--keep-used', '--dry'].includes(a)) { flags[a.slice(2)] = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--project', '--state', '--machine', '--exe', '--cwd', '--role', '--as'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (pos.length === 1 && pos[0] === 'use') return contextUse(flags, env, out);
    if (pos.length === 1 && pos[0] === 'setup') return contextSetup(flags, env, out, err);
    if (pos.length !== 1 || pos[0] !== 'probe') throw new RunError(pos.length ? `unexpected ${pos[pos.length - 1]}` : 'want: norn context probe | use | setup');
    const w = where(flags, env), home = path.dirname(path.resolve(w.state)), { machine } = machineOf(flags, env);
    const exe = flags.exe ? path.resolve(flags.exe) : machine?.claude?.exe;
    if (!exe || !fs.existsSync(exe)) throw new RunError(`no Claude Code CLI to probe (${exe || 'machine.json names no claude.exe'}): pass --exe`);
    const cwd = path.resolve(flags.cwd || w.project?.root || process.cwd()), emptyDir = mkScratch('context-');
    try {
      const r = contextProbe(home, { exe, cwd, emptyDir, claudeDir: machine?.claude?.config_dir });
      if (flags.json) out(JSON.stringify(r, null, 1)); else { for (const l of probeTable(r)) out(l); out(`written ${fwd(probeFile(home))}`); }
      return r.rows.some(x => !x.skipped && (x.exit || x.turn1 == null)) ? 1 : 0;
    } finally { fs.rmSync(emptyDir, { recursive: true, force: true }); }
  } catch (e) {
    if (e instanceof RunError) return fail(err, e.message, CONTEXT_USAGE, 2);
    throw e;
  }
}

// context-breakdown S6 (PLAN 4.3): `norn context use` (what each role called in the window, and what it loaded and never called) and
// `norn context setup --role r [--keep-used] [--dry]` (the review the Context page's "Review the setup" gives, from the same ctxsetup
// functions; without --dry a change is saved as the caller --as: project.json's policy.launch and one "context setup" decision, as the page)
/** the measured items the Context page shows: the dashboard's kept view (instructions-view.json), so the command prints the page's numbers;
 *  no view kept yet (no dashboard ran on this state): measured now from the runs' transcripts */
function ctxMeasured(w, machine) {
  try { const b = JSON.parse(fs.readFileSync(insViewFile(w.state), 'utf8')); if (b?.v?.measured) return { m: b.v.measured, from: `the Context view of ${b.at}` }; } catch { /* no view kept: measured now */ }
  return { m: measuredStanding(w.project || { state: w.state }, { machine, home: machine?.home }), from: 'measured now' };
}

function contextUse(flags, env, out) {
  const w = where(flags, env), { machine } = machineOf(flags, env), { m, from } = ctxMeasured(w, machine);
  if (flags.role && !PROFILE_ROLES.includes(flags.role)) throw new RunError(`--role must be one of ${PROFILE_ROLES.join(', ')}`);
  const roles = (flags.role ? [flags.role] : PROFILE_ROLES).filter(r => m?.items?.[r]);
  if (flags.json) { out(JSON.stringify({ from, roles: Object.fromEntries(roles.map(r => [r, m.items[r]])) }, null, 1)); return 0; }
  out(`from ${from}`);
  if (!roles.length) out('no role measured in the window');
  for (const r of roles) {
    const x = m.items[r], n = x.use?.runs ?? 0, used = (x.items || []).filter(i => i.called_in > 0).sort((a, b) => b.called_in - a.called_in || b.calls - a.calls);
    out(`${r}: ${x.runs} runs, ${n} ended · called ${used.length} item(s)`);
    for (const i of used) out(`  ${i.kind} ${i.name}: called in ${i.called_in} of ${n} runs, ${i.calls} call(s) · ${i.tokens} tokens`);
    for (const c of x.use?.cells || []) out(`  loaded, never called (${c.profile}, ${c.runs} runs): ${c.never_tokens} tokens per run · $${(c.usd_week ?? 0).toFixed(2)} / week · ${c.never.map(i => `${i.name} ${i.tokens}`).join(', ') || 'none'}`);
  }
  return 0;
}

function contextSetup(flags, env, out) {
  const role = flags.role;
  if (!PROFILE_ROLES.includes(role)) throw new RunError(`--role must be one of ${PROFILE_ROLES.join(', ')}`);
  const w = where(flags, env);
  if (!w.project?.file) throw new RunError('norn context setup needs --project: its project.json is what a save writes');
  const { machine } = machineOf(flags, env), { m, from } = ctxMeasured(w, machine), claudeDir = machine?.claude?.config_dir;
  const proj = JSON.parse(fs.readFileSync(w.project.file, 'utf8')), policy = proj.policy ?? {};
  const part = m?.items?.[role] ?? null, cells = (m?.roles || []).find(r => r.key === role)?.cells ?? [];
  const keep = flags['keep-used'] ? keepUsed({ part, policy, role }) : null;
  if (keep?.none) { if (flags.json) out(JSON.stringify({ none: keep.none, runs: keep.runs, from })); else { out(`from ${from}`); out(keep.none); } return 1; }
  const r = setupOf({ part, cells, policy, role, profile: profileOf(policy, role, { claudeDir }), ticks: keep });
  let saved = null;
  if (!flags.dry && r.changed) {
    atomicWrite(w.project.file, JSON.stringify({ ...proj, policy: r.next }, null, 2) + '\n');
    const sig = pol => launchSig(profileOf(pol, role, { claudeDir }), memoryOf(pol, role));
    saved = record(w.state, setupDecision(r, { sigBefore: sig(policy), sigAfter: sig(r.next), by: flags.as || env.META_ROLE || 'owner' })).id;
  }
  if (flags.json) out(JSON.stringify({ ...r, next: undefined, say: setupLines(r), why: keep?.why ?? null, from, saved }, null, 1));
  else {
    out(`from ${from}`); for (const l of setupLines(r)) out(l); if (keep?.why) out(keep.why);
    out(saved ? `saved ${fwd(w.project.file)} · ${saved} (Undo: Context > Review the setup)` : r.changed ? 'dry: nothing written' : 'nothing to save');
  }
  return 0;
}

// ---------- WORK-SIZING S1 (RM-25): norn size - the sessions of a lane stage, their size against the marks they ran under, a verdict ----------
export const SIZE_USAGE = 'usage: norn size [RUN-n | --lane L [--stage STAGE]] [--json] [--project project.json | --state D] [--machine F]    (read-only: RUN-n = the stage of that run; '
  + 'no --stage = the lane\'s last stage)\n       norn size --brief F [--agent A] [--model M] [--json] [--project project.json]    (read-only: one brief priced, no run; '
  + 'its relative paths against the current folder)\n'
  + 'reading list: the paths under a brief\'s "## Read first" / "## Read next" heading (path or path:from-to), each priced as the Read tool hands '
  + 'it over, the file whole or the named lines, against the hand-off line of the run\'s role (policy.context; --agent / --model pick it for --brief). '
  + 'Shown per session (the brief as it is on disk now, its paths against the run\'s worktree) beside the measured floor, first edit and peak; '
  + 'norn run prints it at a launch. It prices the list read whole once: it knows nothing of what else the run reads, nor how often a file is read '
  + 'again. A folder, a missing file or a binary is not priced; at most the first 200 entries. A line, never a gate: nothing is refused or stored. '
  + 'start-up need: the p75 of the first-edit context of the ended sessions of the stage + their median growth after it (no peer in the stage: '
  + 'the last 20 runs of the agent), against the no-new-step mark of the row of the role in the project policy now; below it, the smallest row '
  + 'of the role (then its _1m row) whose mark covers it. '
  + 'churn (what a hand-off costs beyond the work): the context of a continuation summed before its first work edit + that of its predecessor summed at or '
  + 'past the no-new-step mark the predecessor ran under; a first session has none; a chain line sums its continuations. '
  + 'Counted as: ' + TOKEN_METHOD;

export function sizeCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json') { flags.json = true; continue; }
      if (!a.startsWith('--')) { pos.push(a); continue; }
      if (!['--lane', '--stage', '--project', '--state', '--machine', '--brief', '--agent', '--model'].includes(a)) throw new RunError(`unexpected ${a}`);
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    if (flags.brief) {   // code-tokens S5: one brief priced before any run, for a controller still writing it
      if (pos.length || flags.lane || flags.stage) throw new RunError('--brief prices one brief: no RUN-n, --lane or --stage with it');
      if (!fs.existsSync(flags.brief)) throw new RunError(`no brief ${flags.brief}`);
      const pf = pickProject(flags, env), policy = pf ? loadProject(pf).policy : null;
      const rp = readPrice(path.resolve(flags.brief), process.cwd(), handoffOf(policy, { agent: flags.agent, model: flags.model }));
      out(flags.json ? JSON.stringify({ brief: flags.brief, read_price: rp }, null, 1) : rp?.line ?? 'reading list: brief unreadable');
      return 0;
    }
    if (flags.agent || flags.model) throw new RunError('--agent / --model go with --brief');
    if (pos.length > 1 || (pos.length && flags.lane) || (!pos.length && !flags.lane)) throw new RunError('name one run (RUN-n) or one --lane');
    if (pos.length && !RUN_ID_RE.test(pos[0])) throw new RunError(`unexpected ${pos[0]}`);
    const { project, state } = where(flags, env), m = machineOf(flags, env);
    let at = { lane: flags.lane, stage: flags.stage };
    if (pos.length) {
      const r = loadState(state).items[pos[0]];
      if (!r || r.kind !== 'run') throw new RunError(`no run ${pos[0]}`);
      at = { lane: r.data.lane, stage: r.data.stage ?? null };
    }
    const s = stageSizes(state, at, { projectsDir: projectsDirOf(m.machine, env) }), items = loadState(state).items;
    // usage-context S4: the stage's start-up need beside the mark its role starts under now (the agent's runs when the stage has no peer)
    const need = s.role && startupNeed(s.sessions, agentSizes(state, s.agent)), line = need ? startupLine(need, project?.policy, s.role) : null;
    const raise = line && need.need_k > ctxLimits(project?.policy, s.role).no_new_step_k, v = verdict(s.sessions, sizingThresholds(project?.policy), raise ? line : null);
    const startup = need ? { ...need, role: s.role, row: rowFor(need.need_k, project?.policy, s.role), line } : null;
    for (const x of s.sessions) { const d = items[x.run]?.data || {}; x.read_price = readPrice(d.brief, d.worktree, x.marks?.handoff_k ?? handoffOf(project?.policy, d)); }
    const chains = chainsOf(s.sessions);
    if (flags.json) { out(JSON.stringify({ ...s, verdict: v, startup, chains }, null, 1)); return 0; }
    const k = n => (Number.isFinite(n) ? `${Math.round(n / 1000)}k` : '-'), byRun = new Map(s.sessions.map(x => [x.run, x]));
    // usage-context S3: the churn part of a session - a continuation's start-up + its predecessor's context past the mark that one ran under
    const churnWords = x => { const c = x.churn; if (!c) return 'churn not measured'; if (!x.resume_of) return 'churn 0 (no predecessor)';
      const pm = (byRun.get(x.resume_of)?.marks ?? items[x.resume_of]?.data?.ctx_marks)?.no_new_step_k;
      return `churn ${mTok(c.churn)} = start-up ${mTok(c.startup_cr)} + ${x.resume_of} ${pm ? `past ${pm}k ${mTok(c.tail_cr)}` : 'marks not recorded'}`; };
    out(`${s.lane}${s.stage ? ' / ' + s.stage : ''}: ${s.sessions.length} session(s)`);
    for (const x of s.sessions) {
      const z = x.size || {}, mk = x.marks ? `${x.marks.no_new_step_k}/${x.marks.handoff_k}/${x.marks.hard_max_k}k` : 'not recorded';
      out(`- ${x.run} ${x.outcome || '-'}: floor ${k(z.floor)}, first edit ${k(z.first_edit)}, peak ${k(z.peak)}; marks ${mk}; orders ${x.orders.join(', ') || 'none'}; commits ${z.commits ?? '-'}; ${churnWords(x)}`);
      out(`  ${x.read_price?.line ?? 'reading list: no brief file'}`);
    }
    for (const c of chains) out(`chain ${c.runs.join(' -> ')}: churn ${mTok(c.churn)} (${c.runs.slice(1).map(r => `${r} ${mTok(byRun.get(r).churn?.churn)}`).join(', ')})`);
    out(`verdict: ${v.words}`);
    if (line && !(raise && v.code === 'thrashing')) out(line);   // a thrashing verdict already ends with it
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, SIZE_USAGE));
    throw e;
  }
}

export const CV_USAGE = 'usage: norn cv [--by executor|model|agent|lane] [--since Nd] [--json] [--project project.json | --state D] [--machine F] [--budget F]    (no --project / --state = every project in machine.json; default windows 7 d + 30 d)';

const CV_FLAGS = ['by', 'since', 'json!', 'project', 'state', 'machine', 'budget'];

export function cvCmd(argv, env, out, err) {
  try {
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], s = a.startsWith('--') && CV_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
      if (!s) throw new RunError(`unexpected ${a}`);
      if (s.endsWith('!')) { flags[s.slice(0, -1)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[s] = argv[++i];
    }
    const by = flags.by ?? 'key';
    if (!CV_BY.includes(by) || by === 'key' && flags.by) throw new RunError(`--by must be executor | model | agent | lane (got ${flags.by})`);
    let days;
    if (flags.since !== undefined) { const x = /^(\d+)d$/.exec(flags.since); if (!x || !Number(x[1])) throw new RunError(`--since must be Nd, e.g. 7d (got ${flags.since})`); days = Number(x[1]); }
    const m = machineOf(flags, env);
    let targets;
    if (flags.project || flags.state) { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    else if (m.machine?.projects?.length) targets = m.machine.projects.map(p => { const project = loadProject(p.config, { meta: m.root }); return { project, state: project.state }; });
    else { const { project, state } = where(flags, env); targets = [{ project, state }]; }
    const c = cvOf(targets, { m, env, by, days });
    if (flags.json) out(JSON.stringify(c, null, 1));
    else out(c.windows.map(w => renderWindow(w)).join('\n').trimEnd());
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, CV_USAGE);
    throw e;
  }
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  instructions: { run: instructionsCmd, usage: INS_USAGE, help: [['Plan and land work', 100, 'norn instructions                every file that steers the agents: load, ~tokens, cost today, hints, the measured standing context\n                                   (turn 1 and start-up: turn 1 + the role\'s mandatory reads; called but dropped: what a profile drops that runs called)\n                                   (suggest: ranked tightening candidates; confirm <file>#<anchor>: "still true"; apply <S-id>: the owner\'s tap)']] },
  critique: { run: critiqueCmd },
  audit: { run: auditCmd, usage: AUDIT_USAGE },
  fix: { run: fixCmd },
  usage: { run: usageCmd, usage: USAGE_USAGE, help: [['Plan and land work', 110, 'norn usage                        where the week\'s tokens went: per lane + stage, top 5 spenders (--sources: what fills the contexts, the files read most)\n                                   (--idle: what idle gaps cost a session\'s prompt cache, the replay of a capped keep-warm ping)']] },
  savings: { run: savingsCmd, usage: SAVINGS_USAGE, help: [['Plan and land work', 112, 'norn savings                      what the hand-offs saved against one plain session per task: saved, check-ins, net, with ranges']] },
  runstats: { run: runstatsCmd, usage: RUNSTATS_USAGE, help: [['Plan and land work', 115, 'norn runstats                     the box score: per ended worker run its facts, per lane / config / dwarf an index against the crew']] },
  tokens: { run: tokensCmd, help: [['Plan and land work', 120, 'norn tokens check                 the token counter\'s error per model against the runs\' own counts; whether its weights hold']] },
  speed: { run: speedCmd, help: [['Plan and land work', 140, 'norn speed                        worker speed: tok/s, the wall split (model, tests, build, git, agent, lock waits, tools, idle) by workers running, the lock verdict']] },
  guard: { run: guardCmd, usage: GUARD_USAGE, help: [['Plan and land work', 130, 'norn guard                        the usage guard: live runs vs their peers, open alarms (watch / rule / sources)']] },
  models: { run: modelsCmd, usage: MODELS_USAGE, help: [['Machine', 50, 'norn models                      the models each harness offers this login, live (refresh: ask the CLIs now)']] },
  context: { run: contextCmd, help: [['Machine', 60, 'norn context probe               what each launch switch takes off turn 1 on this Claude Code version (21 Haiku launches)']] },
  size: { run: sizeCmd, usage: SIZE_USAGE, help: [['Plan and land work', 150, 'norn size                         the sessions of a lane stage: floor, first edit, peak against the marks they ran under, a verdict']] },
  cv: { run: cvCmd, usage: CV_USAGE, help: [['Plan and land work', 200, 'norn cv                          per-executor / model track record']] },
};
