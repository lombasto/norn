// `norn setup|doctor|project|gen|migrate|register|mcp|harness|executors|adopt|init` command handlers.
import fs from 'node:fs';
import path from 'node:path';
import { record, loadState, RecordError } from '../../lib/records.mjs';
import { readSources, runMigration, migrateMachine, MigrationError, planRunBase, planRunModels, splitOff, migratePlaces, migrateBudgetPriced, migrateRegister } from '../../lib/migrate.mjs';
import { mainTip } from '../../lib/slop/runend.mjs';
import { followRegister } from '../../lib/slop/daily.mjs';
import { setup, doctor, projectAdd, projectNew, projectList, projectRemove, gen, SetupError, readLineSync } from '../../lib/setup.mjs';
import { ConfigError, loadProject, loadMachine, metaRoot, MOVED_SLOTS, fwd, registeredProjects, pickProject, noProjectHint } from '../../lib/config.mjs';
import { RunRefused, RunError } from '../../lib/runerrors.mjs';
import { RoadmapError } from '../../lib/roadmap.mjs';
import { scan, adoptStart, adoptDecide, adoptApply, adoptClose, proposalOf, renderProposal, AdoptError, interviewOf, laneNameOf, readExecutor, readStart, readWait, consentLine, ANSWER_KEYS } from '../../lib/adopt.mjs';
import { capsMatrix, formatCapsMatrix } from '../../lib/harness/index.mjs';
import { openLimits, limitKey, limitLines } from '../../lib/limitgate.mjs';
import { runProbe } from '../../lib/probe.mjs';
import { serve, refusal } from '../../lib/mcp.mjs';
import { installPlan, applyPlan, FAMILIES } from '../../lib/harness.mjs';
import { lanePaths, LaneError } from '../../lib/lanenew.mjs';
import { subdirOf, splitRepo, projectHome } from '../../lib/monorepo.mjs';
import { fail } from '../../lib/clierr.mjs';
import { versionLine } from '../../lib/version.mjs';
import { NORN_BIN, Usage, shapeUsage, where, machineOf, spendSources, h1Flags, whole } from './shared.mjs';
import { runSpec } from './run.mjs';
import { registerRunCmd } from './quality.mjs';

export const MIGRATE_USAGE = 'usage: norn migrate [--machine F] [--dry-run]    (local/machine.json -> the current shape)\n       norn migrate --places [--state D] [--dry-run]    (doc-findings-view S2: every stored finding names its places - instructions/rules.json cards, tests/advisories.json, the active fixer/<DIR>.findings.json; deletes the cache instructions-view.json)\n       norn migrate --run-base [--state D] [--now UTC] [--dry-run]    (run-closure: data.base on the ended runs of the last 30 days that recorded a Done-check base; never inferred)\n       norn migrate --run-models [--state D] [--dry-run]    (usage-context S7a: end.models, the per-model split, + the largest-$ main model on each ended run that has none, from its final JSON; counts the runs whose split is off total_cost_usd by > 0.5 %)\n       norn migrate --src <old meta controller dir> [--decisions DECISIONS-LOG.md] --state <empty dir> [--budget-out F] [--project-out F] [--project NAME] [--now UTC] [--dry-run]\n       norn migrate --budget-priced [--budget F] [--machine F] [--dry-run]    (usage-priced S1: the budget\'s cache-read calibration cacheR_per_pct -> usd_per_pct, list-price $ per 1 %: the stored ratio x the $ per cache read of its reading\'s week; the tick runs it once too)\n       norn migrate --register [--project P] [--dry-run]    (doc-findings-view H1: the rule register\'s rows from home + checks to guarantor { kind, ids }; a second run changes nothing)';

export function migrateCmd(argv, env, out, err) {
  const f = {};
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], name = a.replace(/^--/, '');
      if (name === 'dry-run' || name === 'run-base' || name === 'run-models' || name === 'places' || name === 'budget-priced' || name === 'register') { f[name] = true; continue; }
      if (!a.startsWith('--') || !['src', 'decisions', 'state', 'budget-out', 'project-out', 'project', 'now', 'machine', 'budget'].includes(name)) throw new MigrationError(`unknown argument ${a}`);
      if (i + 1 >= argv.length) throw new MigrationError(`${a} needs a value`);
      f[name] = argv[++i];
    }
    if (f.places) {   // doc-findings-view S2: the stored findings of one project to `places` (a second run changes nothing)
      const other = Object.keys(f).filter(k => !['places', 'dry-run', 'state'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --places flag`);
      const state = f.state || env.META_STATE;
      if (!state) throw new MigrationError('no state dir: pass --state <dir> or set META_STATE');
      const res = migratePlaces(state, { dryRun: !!f['dry-run'] }), dry = f['dry-run'] ? ' (dry run)' : '';
      for (const x of res) out(`${fwd(x.file)}: ${x.deleted ? 'deleted (the next scan writes it)' : `${x.changed} finding${x.changed === 1 ? '' : 's'} ${f['dry-run'] ? 'to rewrite' : 'rewritten'}`}${dry}`);
      out(`places: ${res.reduce((n, x) => n + x.changed, 0)} finding(s) of the old form${f['dry-run'] ? ' would be' : ''} rewritten${dry}`);
      return 0;
    }
    if (f.register) {   // doc-findings-view H1: the project's register.json to guarantor (the loader refuses the old form, naming this)
      const other = Object.keys(f).filter(k => !['register', 'dry-run', 'project'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --register flag`);
      const pf = pickProject({ project: f.project }, env);
      if (!pf) throw new MigrationError(`no project: pass --project <name | project.json>${noProjectHint(env)}`);
      const p = loadProject(pf), res = migrateRegister(p.project_dir, { dryRun: !!f['dry-run'] }), dry = f['dry-run'] ? ' (dry run)' : '';
      out(`${fwd(res.file)}: ${res.rows} row${res.rows === 1 ? '' : 's'}, ${res.changed} ${f['dry-run'] ? 'to migrate' : 'migrated'}${res.changed && !f['dry-run'] ? ' (old file: register.json.pre-migrate)' : ''}${dry}`);
      return 0;
    }
    if (f['run-base']) {   // run-closure S3 (S1's planRunBase): the start commit of the ended runs of the last 30 days, from a recorded Done-check base only
      const other = Object.keys(f).filter(k => !['run-base', 'dry-run', 'state', 'now'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --run-base flag`);
      const state = f.state || env.META_STATE, now = f.now ? Date.parse(f.now) : Date.now();
      if (!state) throw new MigrationError('no state dir: pass --state <dir> or set META_STATE');
      if (!Number.isFinite(now)) throw new MigrationError(`--now ${f.now} is not a date`);
      const plan = planRunBase(loadState(state).items, { now });
      for (const x of plan) { if (!f['dry-run']) record(state, { kind: 'run', ev: 'base', id: x.id, by: 'migration', data: { base: x.base } }); out(`${x.id} base ${x.base.slice(0, 12)}${f['dry-run'] ? ' (dry run)' : ''}`); }
      out(`run-base: ${plan.length} run${plan.length === 1 ? '' : 's'}${f['dry-run'] ? ' would get' : ' got'} a start commit`);
      return 0;
    }
    if (f['run-models']) {   // usage-context S7a: the per-model split of the ended runs, from their final JSONs (--dry-run: the kill count, nothing written)
      const other = Object.keys(f).filter(k => !['run-models', 'dry-run', 'state'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --run-models flag`);
      const state = f.state || env.META_STATE;
      if (!state) throw new MigrationError('no state dir: pass --state <dir> or set META_STATE');
      const plan = planRunModels(loadState(state).items), dry = f['dry-run'] ? ' (dry run)' : '', off = plan.filter(splitOff), priced = plan.filter(x => x.total !== null);
      for (const x of plan) { if (!f['dry-run']) record(state, { kind: 'run', ev: 'models', id: x.id, by: 'migration', data: { models: x.models, model: x.model } }); out(`${x.id} model ${x.model}, ${Object.keys(x.models).length} models, $${x.usd.toFixed(2)}${splitOff(x) ? ` (total_cost_usd $${x.total.toFixed(2)})` : ''}${dry}`); }
      out(`run-models: ${plan.length} run${plan.length === 1 ? '' : 's'}${f['dry-run'] ? ' would get' : ' got'} models; ${off.length} of ${priced.length} off its total_cost_usd by > 0.5 %`);
      return 0;
    }
    if (f['budget-priced']) {   // usage-priced S1: local/budget.json off the cache-read calibration (the tick runs it once too)
      const other = Object.keys(f).filter(k => !['budget-priced', 'dry-run', 'budget', 'machine'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} is not a --budget-priced flag`);
      const m = machineOf({ budget: f.budget, machine: f.machine }, env);
      for (const l of migrateBudgetPriced(fwd(m.budgetFile), spendSources(m, env), { dryRun: !!f['dry-run'] })) out(l);
      return 0;
    }
    if (f.budget) throw new MigrationError('--budget goes with --budget-priced');
    if (!f.src) {   // no --src: the machine file (default <META_ROOT>/local/machine.json)
      const other = Object.keys(f).filter(k => !['machine', 'dry-run'].includes(k));
      if (other.length) throw new MigrationError(`--${other[0]} needs --src`);
      const mf = fwd(f.machine || path.join(metaRoot(env), 'local', 'machine.json'));
      for (const l of migrateMachine(mf, { dryRun: !!f['dry-run'], moved: MOVED_SLOTS })) out(l);
      return 0;
    }
    if (f.machine) throw new MigrationError('--machine and --src are separate migrations');
    const state = f.state || env.META_STATE;
    if (!state && !f['dry-run']) throw new MigrationError('no state dir: pass --state <dir> or set META_STATE');
    const now = f.now ? new Date(f.now) : new Date();
    if (Number.isNaN(now.getTime())) throw new MigrationError(`--now ${f.now} is not a date`);
    const res = runMigration(readSources(f.src, { decisions: f.decisions }), { state, budgetOut: f['budget-out'], projectOut: f['project-out'], project: f.project || (state ? path.basename(state) : 'legacy'), now: () => now, dryRun: !!f['dry-run'] });
    out(res.table.trimEnd());
    return 0;
  } catch (e) {
    if (e instanceof MigrationError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2) || e.code === 'ENOENT') return fail(err, e.message, shapeUsage(e, MIGRATE_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- doc-findings-view H1: norn register follow (PLAN-HOMES s.2 step 3) ----------
export const REGISTER_USAGE = 'norn register follow [--project P] [--dry-run]    (a rule sentence that moved to another source file, same words: its row\'s source is rewritten in rules/slop/register.json; an edited sentence is a finding of the daily report, never followed)\n'
  + '       norn register draft [--drop] | propose <row> [--queue] [--json] [--project P | --state D] [--machine F] [--budget F] [--as role]    (doc-findings-view H6b: ONE read-only run on the fixer\'s queue path, held to the worker floor - draft: the register\'s uncovered sentences classed in batches, one run after another, one open draft per project (--drop: the open draft chains no next batch and keeps no card); propose: a guarantor rule file for one row. Its end (norn fix keep, by the tick) checks the answer by code and keeps ONE card on Docs > Rules / Guarantors; nothing in the repo)';

export function registerCmd(argv, env, out, err) {
  const [sub, ...rest] = argv, f = {};
  if (sub === 'draft' || sub === 'propose') return registerRunCmd(argv, env, out, err);   // H6b: the launcher lives beside norn fix (quality.mjs)
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--dry-run') { f.dry = true; continue; }
    if (rest[i] !== '--project' || rest[i + 1] === undefined) return fail(err, `unexpected ${rest[i]}`, REGISTER_USAGE);
    f.project = rest[++i];
  }
  if (sub !== 'follow') return fail(err, sub ? `unknown register subcommand ${sub}` : 'missing subcommand', REGISTER_USAGE);
  try {
    const pf = pickProject({ project: f.project }, env);
    if (!pf) return fail(err, `no project: pass --project <name | project.json>${noProjectHint(env)}`, REGISTER_USAGE);
    const p = loadProject(pf), tip = mainTip(p.root, { main: p.deliverables?.main, remote: p.deliverables?.remote });
    if (!tip) { err(`error: no main tip in ${fwd(p.root)}: the repo sources are read at main`); return 1; }
    const { moves, reg } = followRegister({ repo: p.root, projectDir: p.project_dir, tip, dryRun: !!f.dry });
    if (!reg) { out(`no register (${fwd(p.project_dir)}/rules/slop/register.json)`); return 0; }
    for (const m of moves) out(`${m.id}: ${m.from} -> ${m.to}:${m.line}${f.dry ? ' (dry run)' : ''}`);
    out(`register: ${moves.length} row${moves.length === 1 ? '' : 's'} ${f.dry ? 'would be followed' : 'followed'}`);
    return 0;
  } catch (e) {
    err('error: ' + e.message);
    return e instanceof ConfigError ? 2 : 1;
  }
}

export const SETUP_USAGE = {
  setup: 'norn setup [--non-interactive] [--project <project.json>]... [--no-scheduler] [--profile try-it|solo|heavy] [--cost cheap|balanced|quality] [--notify ntfy|toast|desktop|pushover|none [--ntfy-server URL] [--no-test-ping]] [--force (write the launchers even from a linked git worktree)]    (engine root: env META_ROOT, default this repo)',
  doctor: 'norn doctor | norn doctor --probe <executor> [--project <project.json>]',
  project: 'norn project add <project.json> | norn project list [--json] | norn project remove <name> [--purge-state] [--dry-run] | norn project new [--root <repo | a folder of it>] [--subdir <folder>] [--name n] [--title t] [--branch b] [--ci owner/repo|none] [--executors a,b] [--profile p] [--cost c] [--dir D] [--notify ntfy|toast|desktop|pushover|none [--ntfy-server URL] [--no-test-ping]] [--non-interactive] [--no-register] [--print]',
  gen: 'norn gen [--check] [--project <project.json>]    (regenerate / drift-check every harness target)',
};

// metaexec X1: one minimal request through <name>'s command line; the entry comes from --project or the first machine project naming it
function probeCmd(args, env, out) {
  const [name, ...more] = args;
  if (!name || name.startsWith('-')) throw new SetupError('--probe needs an executor name');
  let pf = null;
  if (more.length) { if (more[0] !== '--project' || more.length !== 2) throw new SetupError('unexpected ' + more[0]); pf = more[1]; }
  const meta = metaRoot(env), mf = path.join(meta, 'local', 'machine.json');
  const machine = fs.existsSync(mf) ? loadMachine(mf, { meta }) : null;
  const files = pf ? [pf] : (machine?.projects || []).map(p => p.config);
  const entry = files.map(f => loadProject(f, { meta }).executors?.[name]).find(Boolean) || {};
  return runProbe({ name, entry, machine, env, out });
}

export function setupCmd(argv, env, out, err) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === 'setup') {
      const o = { nonInteractive: false, noScheduler: false, projects: [] };
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === '--non-interactive') o.nonInteractive = true;
        else if (a === '--no-scheduler') o.noScheduler = true;
        else if (a === '--project' && i + 1 < rest.length) o.projects.push(rest[++i]);
        else if ((a === '--profile' || a === '--cost' || a === '--notify') && i + 1 < rest.length) o[a.slice(2)] = rest[++i];
        else if (a === '--ntfy-server' && i + 1 < rest.length) o.ntfyServer = rest[++i];
        else if (a === '--no-test-ping') o.noTestPing = true;
        else if (a === '--force') o.force = true;
        else throw new SetupError('unexpected ' + a);
      }
      return setup({ ...o, env, out, err });
    }
    if (cmd === 'doctor' && rest[0] === '--probe') return probeCmd(rest.slice(1), env, out);
    if (cmd === 'gen') {
      const o = { check: false, project: null };
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--check') o.check = true;
        else if (rest[i] === '--project' && i + 1 < rest.length) o.project = rest[++i];
        else throw new SetupError('unexpected ' + rest[i]);
      }
      return gen({ ...o, env, out, err });
    }
    if (cmd === 'doctor') { if (rest.length) throw new SetupError('unexpected ' + rest[0]); return doctor({ env, out }); }
    if (rest[0] === 'new') {
      const NEW = ['root', 'subdir', 'name', 'title', 'branch', 'ci', 'executors', 'dir', 'profile', 'cost', 'notify', 'ntfy-server'], o = { nonInteractive: false, register: true, print: false };
      for (let i = 1; i < rest.length; i++) {
        const a = rest[i], k = a.replace(/^--/, '');
        if (a === '--non-interactive') o.nonInteractive = true;
        else if (a === '--no-register') o.register = false;
        else if (a === '--print') o.print = true;
        else if (a === '--no-test-ping') o.noTestPing = true;
        else if (a.startsWith('--') && NEW.includes(k) && i + 1 < rest.length) o[k] = rest[++i];
        else throw new SetupError('unexpected ' + a);
      }
      return projectNew({ ...o, env, out, err });
    }
    if (rest[0] === 'list') {
      if (rest.length > 2 || (rest[1] && rest[1] !== '--json')) throw new SetupError('unexpected ' + rest[1]);
      return projectList({ json: rest[1] === '--json', env, out });
    }
    if (rest[0] === 'remove') {
      const o = { name: null, purgeState: false, dryRun: false };
      for (const a of rest.slice(1)) {
        if (a === '--purge-state') o.purgeState = true; else if (a === '--dry-run') o.dryRun = true;
        else if (!a.startsWith('-') && !o.name) o.name = a; else throw new SetupError('unexpected ' + a);
      }
      if (!o.name) throw new SetupError('project remove needs a name');
      return projectRemove({ ...o, env, out, err });
    }
    if (rest[0] !== 'add' || rest.length !== 2) throw new SetupError('project needs: add <project.json> | new [flags] | list [--json] | remove <name> [--purge-state] [--dry-run]');
    return projectAdd(rest[1], { env, out, err });
  } catch (e) {
    if (!(e instanceof SetupError || e instanceof ConfigError)) throw e;
    return fail(err, e.message, (e.code ?? 2) === 2 && SETUP_USAGE[cmd], e.code ?? 2);
  }
}

// ---------- H1: norn mcp (stdio MCP server) / norn harness install ----------
export const H1_USAGE = {
  mcp: 'norn mcp --project <project.json> | --state <dir>  --profile controller|checkin|worker|chat (chat: the Norn chat only - controller tools + norn_show / norn_cli / norn_approve, by tier) | (machine-scoped, no project) --profile setup [--client <name> (stamps via chat:<name>; default mcp)]',
  harness: 'norn harness install --family claude|codex|opencode|agy|<configured cli name> --project <project.json> | --state <dir> [--profile controller|checkin|worker] | --profile setup (machine-scoped: no project; server norn-setup) [--scope local|user|project] [--codex-config F] [--opencode-config F] [--dry-run]',
};

export function mcpCmd(argv, env, out, err, cli) {
  let f;
  try {
    f = h1Flags(argv, ['project', 'state', 'profile', 'client']);
    // META-ADOPT A4: the setup profile serves the machine (machine.json and every project), never one project
    if (f.profile === 'setup' && (f.project || f.state)) throw new Usage('profile setup is machine-scoped: no --project / --state', null);
    if (f.profile !== 'setup' && !f.project && !f.state) throw new Usage('--project or --state is required (never taken from the environment)', null);
    const client = f.client || 'mcp';
    if (!/^[a-z0-9][a-z0-9._-]{0,30}$/.test(client)) throw new Usage(`--client must match [a-z0-9._-] (got ${JSON.stringify(client)})`, null);
    const project = f.project ? loadProject(f.project, { meta: metaRoot(env) }) : null, state = project ? project.state : f.state;
    const why = refusal(f.profile, env, state);
    if (why) throw new Usage(why, null);
    serve({ state, project, profile: f.profile, client, env, cli }).then(c => { process.exitCode = c; });
    return undefined;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, H1_USAGE.mcp);
    throw e;
  }
}

export function harnessCmd(argv, env, out, err) {
  try {
    if (argv[0] !== 'install') throw new Usage('harness needs: install', null);
    const f = h1Flags(argv.slice(1), ['family', 'project', 'state', 'profile', 'scope', 'codex-config', 'opencode-config', 'dry-run!']);
    const plan = installPlan({ family: f.family, node: fwd(process.execPath), meta: fwd(NORN_BIN), project: f.project && fwd(path.resolve(f.project)), state: f.state && fwd(path.resolve(f.state)),
      profile: f.profile || 'controller', scope: f.scope, codexConfig: f['codex-config'], opencodeConfig: f['opencode-config'], home: env.USERPROFILE || env.HOME || '',
      executors: f.project && !FAMILIES.includes(f.family) ? loadProject(f.project).executors : undefined });
    applyPlan(plan, { dry: !!f['dry-run'], out });
    out(`${f['dry-run'] ? 'would register' : 'registered'} MCP server "${plan.name}" (${f.profile || 'controller'}) for ${plan.family}`);
    return 0;
  } catch (e) {
    if (e instanceof Usage || !(e.status || e.code)) return fail(err, e.message, H1_USAGE.harness);
    err('error: ' + e.message); return 1;
  }
}

// ---------- META-GTP-HARNESS: norn executors --caps [--json] [--project P] - the capability matrix (detected yes / no per preset) ----------
export const EXECUTORS_USAGE = 'norn executors --caps [--json] [--project project.json]';

// Only the selected project contributes executor rows, but any registered project can list a preset.
function otherProjects(project, env) {
  const projects = [];
  for (const { config } of registeredProjects(env)) {
    if (fwd(path.resolve(config)) === project?.file) continue;
    try { projects.push(loadProject(config, { meta: metaRoot(env) })); } catch { /* doctor reports a broken registration; keep the other projects' rows */ }
  }
  return projects;
}

export function executorsCmd(argv, env, out, err) {
  try {
    const f = h1Flags(argv, ['caps!', 'json!', 'project']);
    if (!f.caps) throw new Usage('executors needs --caps', null);
    const pf = f.project || env.META_PROJECT;
    const project = pf ? loadProject(pf, { meta: metaRoot(env) }) : null;
    const rows = capsMatrix({ project, env, others: otherProjects(project, env) });
    // META-LIMIT-GATE: an executor out of quota (the project's run records) shows its reset; norn run refuses it until that reset
    const now = Date.now(), lim = project?.state && fs.existsSync(project.state) ? openLimits(project.state, { now }) : {};
    for (const r of rows) { const l = lim[limitKey(r.name)]; if (l) r.out_of_quota_until = l.reset; }
    if (f.json) out(JSON.stringify(rows, null, 1));
    else {
      for (const l of formatCapsMatrix(rows)) out(l);
      for (const r of rows) if (r.out_of_quota_until) out(`${r.name}: out of quota until ${r.out_of_quota_until} (${lim[limitKey(r.name)].run}) - norn run refuses it (exit 4) until reset`);
      // model-limits stage 1b: then each model entry (key `<family>:<model>`) in STATUS's words; limitLines walks the same entries in order
      const lines = Object.keys(lim).length ? limitLines(project.state, { now }) : [];
      Object.keys(lim).forEach((k, i) => k.includes(':') && out(lines[i]));
    }
    return 0;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, EXECUTORS_USAGE);
    throw e;
  }
}

// ---------- META-ADOPT A1: norn adopt (scan, the facts-only draft, review, apply; engine/lib/adopt.mjs, records kind proposal) ----------
export const ADOPT_USAGE = 'norn adopt scan [--root <repo> | --project P] [--json] (writes nothing) | draft --project P (--read [--executor X] [--model M] [--wait] | --no-read) [--answer k=v ..] '
  + '| show --project P [--part <id>] [--json] | approve <part> [--off <line,..>] [--on <line,..>] [--pick <line>] [--edit <file.json: { line: text }>] --project P | skip <part> --project P | apply --project P [--dry-run] '
  + '| close --project P --why "..."    [--as role]  (parts: profile, commands, rules, instructions, roadmap, first; answers: ' + ANSWER_KEYS.join(', ')
  + '; --read = one read-only agent run, capped, ingested at its end; --no-read = the free facts-only draft)';

const ADOPT_FLAGS = ['project', 'state', 'as', 'root', 'json!', 'no-read!', 'read!', 'wait!', 'part', 'off', 'on', 'pick', 'edit', 'why', 'dry-run!', 'answer*', 'executor', 'model'];

export async function adoptCmd(argv, env, out, err) {
  try {
    const flags = { answer: [] }, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = ADOPT_FLAGS.find(x => x.replace(/[!*]$/, '') === a.slice(2));
      if (!k) throw new RunError(`unknown flag ${a}`);
      if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      if (k.endsWith('*')) flags[a.slice(2)].push(argv[++i]); else flags[a.slice(2)] = argv[++i];
    }
    const [sub, part, ...more] = pos;
    if (more.length) throw new RunError(`unexpected ${more[0]}`);
    if (sub === 'scan') {
      if (part) throw new RunError(`unexpected ${part}`);
      const sp = flags.root ? splitRepo(flags.root) : null, pr = !flags.root && (flags.project || env.META_PROJECT) ? where(flags, env).project : null;
      const root = sp?.root || flags.root || pr?.root;
      if (!root) throw new RunError('scan needs --root <repo> or --project P');
      const f = scan(root, { subdir: sp ? sp.subdir : subdirOf(pr) });
      if (flags.json) { out(JSON.stringify(f, null, 1)); return 0; }
      printFacts(f, out);
      for (const q of interviewOf(f)) out(`question ${q.id}: ${q.text} (--answer ${q.id}=...; ${q.why})`);
      out(`scan took ${f.scan_ms} ms; nothing was written`);
      return 0;
    }
    const W = ['draft', 'show', 'approve', 'skip', 'apply', 'close'];
    // META-ADOPT A5: `norn adopt <repo>` / `norn adopt --project P` with no verb = the guided chain of the verbs (SPEC sec. 5)
    if (!W.includes(sub) && (sub ? !part && fs.existsSync(sub) && fs.statSync(sub).isDirectory() : !!flags.project)) {
      let pf = flags.project;
      if (sub) { pf = projectAtRoot(sub, env)?.config; if (!pf) throw new RunError(`${fwd(path.resolve(sub))} is not a project yet: norn init ${sub} (setup when needed, project new, then this chain)`); }
      return await adoptGuided(pickProject({ project: pf }, env), flags, env, out, err);
    }
    if (!W.includes(sub)) throw new RunError(sub ? `unknown subcommand ${sub}` : 'missing subcommand');
    const { project, state, locks } = where(flags, env);
    if (sub === 'show') {
      const p = proposalOf(state);
      if (flags.json) out(JSON.stringify(p, null, 1)); else out(renderProposal(p, { part: flags.part || part }).join('\n'));
      return 0;
    }
    const by = flags.as || env.META_ROLE;
    if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
    if (!project) throw new RunError(`adopt ${sub} needs --project (its project.json is where approved parts go)`);
    if (sub === 'draft') {
      if (part) throw new RunError(`unexpected ${part}`);
      if (flags['no-read'] && flags.read) throw new RunError('--read or --no-read, not both');
      const answers = {};
      for (const a of flags.answer) { const i = a.indexOf('='); if (i < 1) throw new RunError(`--answer ${a}: want key=value`); answers[a.slice(0, i)] = a.slice(i + 1); }
      if (!flags['no-read']) {
        // META-ADOPT A2: the read starts only on an explicit choice that states the executor, the cap, the cost and who sees the files
        const pick = flags.executor ? { executor: flags.executor } : readExecutor(project);
        const launch = runSpec({ executor: pick.executor, lane: 'adopt', model: flags.model || pick.model, effort: pick.effort, worktree: project.root, brief: '-', 'no-tick': true }, env, { project, state, locks });
        delete launch.brief; delete launch.notes;
        if (!flags.read) { err('error: choose: ' + consentLine(launch)); return 2; }
        const r = readStart(state, { project, by, answers, launch });
        out(`${r.id} read ${r.run} started: ${launch.executor} ${launch.model ?? ''}, read-only, lane adopt; its answer is checked and drafted when it ends (norn adopt show)`);
        if (!flags.wait) return 0;
        const w = readWait(state, { id: r.id, run: r.run });
        if (!w.source) { out(`${r.id}: ${w.run} not ingested yet${w.why ? ` (${w.why})` : ''}`); return 1; }
        out(/^RUN-/.test(w.source) ? `${r.id} drafted from ${w.source}` : `${r.id}: the read gave no valid draft (${w.run}): drafted facts-only - ${proposalOf(state).draft.note}`);
        out(renderProposal(proposalOf(state)).slice(-1)[0]);
        return 0;
      }
      const r = adoptStart(state, { project, by, answers });
      out(`${r.id} ${r.created ? 'opened' : 're-drafted'} from the facts: ${r.parts.map(x => `${x.id} ${x.lines.length}`).join(', ')}`);
      out(renderProposal(proposalOf(state)).slice(-1)[0]);
      return 0;
    }
    if (sub === 'approve' || sub === 'skip') {
      if (!part) throw new RunError(`${sub} needs a part`);
      let edits;
      if (flags.edit) { try { edits = JSON.parse(fs.readFileSync(flags.edit, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { throw new RunError(`--edit ${flags.edit}: ${e.message}`); } }
      const r = adoptDecide(state, { part, verdict: sub, by, ...(edits ? { edits } : {}), ...(flags.off ? { off: flags.off.split(',').map(x => x.trim()).filter(Boolean) } : {}), ...(flags.on ? { on: flags.on.split(',').map(x => x.trim()).filter(Boolean) } : {}), ...(flags.pick ? { pick: flags.pick } : {}) });
      out(`${r.id} ${part}: ${sub === 'approve' ? 'approved' : 'skipped'}`);
      return 0;
    }
    if (part) throw new RunError(`unexpected ${part}`);
    if (sub === 'close') { if (!flags.why) throw new RunError('close needs --why'); out(`${adoptClose(state, { why: flags.why, by }).id} closed`); return 0; }
    const r = await adoptApply(state, { project, by, dryRun: !!flags['dry-run'], metaRoot: metaRoot(env) });
    for (const l of r.lines) out((r.dryRun ? 'would write ' : '') + l);
    if (!r.dryRun) out(`${r.id} ${r.complete ? 'applied' : 'partly applied (parts left to review: norn adopt show)'}`);
    if (!r.dryRun) for (const l of rehearsalLines(project, project.file, proposalOf(state), { applied: true })) out(l);
    return 0;
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }   // META-ADOPT A2: the read's start met a full cap / a held lock
    if (e instanceof RunError || e instanceof AdoptError || e instanceof RoadmapError || e instanceof ConfigError || e instanceof LaneError || (e instanceof RecordError && e.code === 2)) {
      return fail(err, e.message, shapeUsage(e, ADOPT_USAGE));
    }
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

/** OOTB-R2 N-2: the free rehearsal + the real run of the first lane (the 'first' part's first new line that is not unticked) -> lines */
function rehearsalLines(project, pf, P, { applied }) {
  const fp = P?.parts?.find(x => x.id === 'first');
  if (!fp || (applied ? !fp.applied : fp.status === 'skipped')) return [];
  const fl = fp.lines.find(l => !l.already && !(fp.decision?.off || []).includes(l.id));
  if (!fl) return [];
  const lane = laneNameOf(fl.text), at = lanePaths(project, lane), when = applied ? '' : ' (after norn adopt apply)';
  return [`first lane ${lane}${when}: rehearse it for free: norn run --executor fake --lane ${lane} --brief ${fwd(at.brief)} --project ${fwd(pf)} --wait`,
    `then the real run: norn run --executor claude --lane ${lane} --brief ${fwd(at.brief)} --project ${fwd(pf)} (or Start the run in norn dash)`];
}

// ---------- META-ADOPT A5: the guided chain (norn adopt <repo>) and norn init (setup + project new + the chain; SPEC meta-adopt sec. 5) ----------
function printFacts(f, out) {
  out(`${f.root}: ${f.path} (${f.path_why})`);
  out(`commands: ${f.commands.map(c => `${c.id} ${c.cmd} [${c.source}${c.ci ? '; CI ' + c.ci : ''}]`).join('; ') || 'none found'}`);
  out(`plans: ${f.plans.map(x => `${x.file} (${x.items} items)`).join(', ') || 'none'}; agent files: ${f.agent_files.map(x => x.file).join(', ') || 'none'}; branches in flight: ${f.branches.filter(b => !b.merged).length}`);
}

/** the registered project whose root is this repo -> { name, config } | null */
// the project of a folder: its root (+ subdir for a monorepo project) is that folder
function projectAtRoot(root, env) {
  const want = fwd(path.resolve(root)).replace(/\/+$/, ''), same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  for (const p of registeredProjects(env)) { try { if (same(projectHome(loadProject(p.config)).replace(/\/+$/, ''), want)) return p; } catch { /* a broken project: not this one */ } }
  return null;
}

const guidedInteractive = (flags, env) => !flags['non-interactive'] && (!!process.stdin.isTTY || env.META_INTERACTIVE === '1');

/**
 * The guided chain over the verbs (scan -> answers -> the read or the facts -> each part -> apply), one question at a time. An open
 * proposal is resumed, never re-drafted. Not interactive: it drafts and names the review commands; nothing is approved for the human,
 * except the profile the human named with --profile. Every step is the verb a terminal, the dashboard or MCP calls.
 */
async function adoptGuided(pf, flags, env, out, err, { ask = readLineSync } = {}) {
  const interactive = guidedInteractive(flags, env), by = flags.as || env.META_ROLE || 'owner';
  const verb = args => adoptCmd([...args, '--project', pf, '--as', by], env, out, err);
  const project = loadProject(pf), state = project.state;
  const facts = scan(project.root, { subdir: subdirOf(project) });
  printFacts(facts, out);
  let P = fs.existsSync(state) ? proposalOf(state) : null;
  if (P?.state === 'open' && P.draft) out(`${P.id} is open: resuming its review (norn adopt close --project ${fwd(pf)} --why "..." drops it)`);
  else {
    const answers = {};
    for (const a of flags.answer || []) { const i = a.indexOf('='); if (i < 1) throw new RunError(`--answer ${a}: want key=value`); answers[a.slice(0, i)] = a.slice(i + 1); }
    if (interactive) for (const q of interviewOf(facts)) {
      if (answers[q.id] !== undefined) continue;
      out(`${q.text} (${q.why}; blank = skip)`);
      const l = ask();
      if (l && l.trim()) answers[q.id] = l.trim();
    }
    let read = !!flags.read;
    if (!flags.read && !flags['no-read'] && interactive) {
      const pick = flags.executor ? { executor: flags.executor } : readExecutor(project);
      out(`Read it and draft? ${consentLine(pick).replace(/\. Choose --read.*$/, '')}. [y = read it / N = draft from the facts only, free]`);
      read = /^y/i.test((ask() || '').trim());
    }
    const rc = await verb(['draft', ...Object.entries(answers).flatMap(([k, v]) => ['--answer', `${k}=${v}`]),
      ...(read ? ['--read', '--wait', ...(flags.executor ? ['--executor', flags.executor] : []), ...(flags.model ? ['--model', flags.model] : [])] : ['--no-read'])]);
    if (rc) return rc;
  }
  P = proposalOf(state);
  // --profile on the command line IS the human's pick of the money part (it is never drafted as decided)
  if (flags.profile && P.parts.find(x => x.id === 'profile')?.status === 'to review') { const rc = await verb(['approve', 'profile', '--pick', flags.profile]); if (rc) return rc; P = proposalOf(state); }
  if (!interactive) {
    out(`review: norn adopt show --project ${fwd(pf)}; then norn adopt approve | skip <part> --project ${fwd(pf)} for each part (${P.undecided.join(', ') || 'none left'}); then norn adopt apply --project ${fwd(pf)}`);
    out('or review it in a terminal (norn adopt <repo>) or in the dashboard (norn dash)');
    for (const l of rehearsalLines(project, pf, P, { applied: false })) out(l);
    return 0;
  }
  for (const x of P.parts.filter(y => y.status === 'to review')) {
    out(`--- ${x.title} (${x.id}) ---`);
    for (const l of renderProposal(P, { part: x.id }).filter(t => /^ {2}\S| {4}\S/.test(t) && !/^ {2}(note|summary|goal|checked|question|unsure):?\s/.test(t))) out(l);
    const ids = x.lines.map(l => l.id).join(' | ');
    for (;;) {
      out(x.pick ? `pick one: p <${ids}> | s = skip | blank = later` : `a = approve | a -<id,id> = approve with those lines off (${ids || 'no lines'}) | s = skip | blank = later`);
      const l = ask(), t = (l ?? '').trim();
      if (!t) break;
      let args = null;
      if (/^s$/i.test(t)) args = ['skip', x.id];
      else if (x.pick && /^p\s+\S+$/i.test(t)) args = ['approve', x.id, '--pick', t.split(/\s+/)[1]];
      else if (!x.pick && /^a(\s+-\S+)?$/i.test(t)) { const off = t.split(/\s+-/)[1]; args = ['approve', x.id, ...(off ? ['--off', off] : [])]; }
      if (args && !(await verb(args))) break;
    }
  }
  P = proposalOf(state);
  if (P.undecided.length) out(`left to review: ${P.undecided.join(', ')} (norn adopt <repo> again, or the dashboard)`);
  if (!P.parts.some(x => x.status === 'approved' && !x.applied)) return 0;
  out('Apply the approved parts now? (norn adopt apply --dry-run lists every write) [y/N]');
  if (!/^y/i.test((ask() || '').trim())) { out(`not applied: norn adopt apply --project ${fwd(pf)} when ready`); return 0; }
  return await verb(['apply']);   // apply prints the first lane's rehearsal (OOTB-R2 N-2)
}

export const INIT_USAGE = 'norn init [<repo> (default: the current folder)] [--non-interactive] [--profile try-it|solo|heavy] [--cost cheap|balanced|quality] [--name N] '
  + '[--answer k=v ..] [--read [--executor X] [--model M] | --no-read] [--as role]    (setup when this machine has none, project new when the repo is not a project, '
  + 'then the guided norn adopt: scan, answers, the draft, each part, apply; --non-interactive stops after the draft and names the review commands)';

export async function initCmd(argv, env, out, err) {
  const F = ['non-interactive!', 'profile', 'cost', 'name', 'answer*', 'read!', 'no-read!', 'executor', 'model', 'as'];
  try {
    const flags = { answer: [] }, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = F.find(x => x.replace(/[!*]$/, '') === a.slice(2));
      if (!k) throw new RunError(`unknown flag ${a}`);
      if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      if (k.endsWith('*')) flags[a.slice(2)].push(argv[++i]); else flags[a.slice(2)] = argv[++i];
    }
    if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
    if (flags.read && flags['no-read']) throw new RunError('--read or --no-read, not both');
    const repo = path.resolve(pos[0] || '.');
    if (!fs.existsSync(repo)) throw new RunError(`${fwd(repo)} does not exist`);
    const mf = path.join(metaRoot(env), 'local', 'machine.json'), fresh = !fs.existsSync(mf);
    if (fresh) {
      const rc = setup({ nonInteractive: !!flags['non-interactive'], askProjects: false, profile: flags.profile, cost: flags.cost, env, out, err });
      if (rc) return rc;
    }
    else out(`setup: done before (${fwd(mf)})`);
    let p = projectAtRoot(repo, env);
    if (p) out(`project ${p.name}: registered before (${fwd(p.config)})`);
    else {
      // the notify question was setup's when it ran just now: asked once
      const rc = projectNew({ root: repo, nonInteractive: !!flags['non-interactive'], name: flags.name, profile: flags.profile, cost: flags.cost, askNotify: !fresh, env, out, err });
      if (rc) return rc;
      p = projectAtRoot(repo, env);
      if (!p) throw new RunError(`project new registered no project for ${fwd(repo)}`);
    }
    return await adoptGuided(p.config, flags, env, out, err);
  } catch (e) {
    if (e instanceof RunRefused) { out('REFUSED: ' + e.message); return e.code; }
    if (e instanceof RunError || e instanceof AdoptError || e instanceof ConfigError || e instanceof LaneError || e instanceof SetupError || (e instanceof RecordError && e.code === 2)) {
      return fail(err, e.message, shapeUsage(e, INIT_USAGE));
    }
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  setup: { run: whole('setup', setupCmd), usage: SETUP_USAGE.setup, help: [['Start here', 20, 'norn setup                       find node, git and one agent CLI that can be the controller (claude, codex or agy); write local/machine.json; add the norn binary to PATH']] },
  doctor: { run: whole('doctor', setupCmd), usage: SETUP_USAGE.doctor, help: [['Start here', 40, 'norn doctor                      check the install and every registered project']] },
  project: { run: whole('project', setupCmd), usage: SETUP_USAGE.project, help: [['Start here', 30, 'norn project new --root <repo>   register a repository as a project (its config lives outside this clone)'], ['Machine', 10, 'norn project                     add / list / remove / new projects']] },
  gen: { run: whole('gen', setupCmd), usage: SETUP_USAGE.gen, help: [['Plumbing', 50, 'norn gen                         regenerate (or --check) the generated agent files']] },
  migrate: { run: migrateCmd, usage: MIGRATE_USAGE, help: [['Plumbing', 120, 'norn migrate                     bring local/machine.json (or an old meta dir) to the current shape']] },
  register: { run: registerCmd, usage: REGISTER_USAGE, help: [['Plumbing', 130, 'norn register follow             the rule register follows a rule sentence that moved to another file\n                                   (draft / propose <row>: a read-only run drafts the register or one row\'s guarantor, checked into ONE card)']] },
  mcp: { run: mcpCmd, usage: H1_USAGE.mcp, help: [['Plumbing', 90, 'norn mcp                         the stdio MCP server']] },
  harness: { run: harnessCmd, usage: H1_USAGE.harness, help: [['Plumbing', 80, 'norn harness                     install the Norn tools into an agent CLI']] },
  executors: { run: executorsCmd, usage: EXECUTORS_USAGE, help: [['Machine', 40, 'norn executors                   which executors are detected (--caps)']] },
  adopt: { run: adoptCmd, usage: ADOPT_USAGE, help: [['Plan and land work', 80, 'norn adopt                       look at a repo and draft its setup: roadmap, rules, commands, caps, a first task']] },
  init: { run: initCmd, usage: INIT_USAGE, help: [['Start here', 10, 'norn init <repo>                 setup when needed + project new + a drafted roadmap, rules, commands and first task to review']] },
  version: { run: (_a, _e, o) => { o(versionLine()); return 0; }, help: [['Machine', 90, 'norn version                     this Norn\'s version, HEAD sha and commit date (also: norn --version)']], flag: '--version' },
};
