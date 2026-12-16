// `norn deploy` (controller-window H2, RM-a-104): a project's deploy step (deploy.mjs). Plain = its step and its last deploys (a reading,
// tier 0 from the chat); --run deploys main's tip (or --commit) on order, detached (a card from the chat); --exec is the started deploy
// itself, Norn's own (the tick's and --run's child), refused from the chat.
import fs from 'node:fs';
import { loadProject, ConfigError } from '../../lib/config.mjs';
import { RunError } from '../../lib/runerrors.mjs';
import { fail } from '../../lib/clierr.mjs';
import { mainRef } from '../../lib/intents.mjs';
import { deliverableConfig } from '../../lib/deliverables.mjs';
import { deployOf, readDeploys, startDeploy, runDeploy, deployFile } from '../../lib/deploy.mjs';
import { namedProject, NORN_BIN } from './shared.mjs';

export const DEPLOY_USAGE = 'norn deploy [status] [--json] | --run [--commit SHA] | --exec ID   [--project <name | project.json>] [--state D]    (the project\'s deploy step, project.json deploy { cmd, when: landing | order, timeout_min }: plain / status = the step and its last deploys (commit, result, log); --run = deploy main\'s tip (or SHA) now, detached - norn deploy shows its result; --exec = run a queued deploy in the foreground (Norn\'s own: the tick and --run start it))';
const SHOWN = 5;

function flagsOf(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === 'status' && i === 0) continue;
    if (['--json', '--run'].includes(a)) { flags[a.slice(2)] = true; continue; }
    if (!['--project', '--state', '--commit', '--exec'].includes(a)) throw new RunError(`unexpected ${a}`);
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    flags[a.slice(2)] = argv[++i];
  }
  if (flags.run && flags.exec) throw new RunError('--run and --exec do not go together');
  return flags;
}
// --run: main's tip (or --commit) as the deploy repo's remote main, as the tick reads it
function order(p, state, flags, out) {
  if (!deployOf(p)) throw new RunError(`${p.name} has no deploy step: add deploy { cmd, when } to its project.json`);
  const d = deliverableConfig(p), commit = flags.commit ?? (d.repo && fs.existsSync(d.repo) ? mainRef(d.repo, { main: d.main, remote: d.remote }).sha : null);
  if (!commit) throw new RunError(`no main tip in ${d.repo || p.root}: pass --commit SHA`);
  const q = startDeploy(p, state, { commit, by: 'order', metaCmd: NORN_BIN });
  out(`deploy ${q.id} of ${commit.slice(0, 7)} started (pid ${q.spawned ?? '?'}), log ${q.log} - norn deploy shows its result`);
  return 0;
}
const resultOf = x => `${x.result ?? (x.started_at ? 'running' : 'queued')}${Number.isInteger(x.code) ? ` (exit ${x.code})` : ''}`;
function status(p, state, flags, out) {
  const c = deployOf(p), ds = readDeploys(state).slice(-SHOWN).reverse();
  if (flags.json) { out(JSON.stringify({ step: c, deploys: ds, file: deployFile(state) }, null, 1)); return 0; }
  if (!c) { out(`${p.name}: no deploy step (project.json deploy { cmd, when: landing | order, timeout_min })`); return 0; }
  out(`${p.name}: deploy ${Array.isArray(c.cmd) ? JSON.stringify(c.cmd) : c.cmd} - ${c.when === 'landing' ? 'after each landing' : 'on order only'}, limit ${c.timeout_min ?? 30} min`);
  for (const x of ds) out(`${x.id} ${x.commit.slice(0, 7)} ${x.by}: ${resultOf(x)} ${x.ended_at ?? x.started_at ?? x.queued_at} log ${x.log}`);
  if (!ds.length) out('no deploy yet');
  return 0;
}

export function deployCmd(argv, env, out, err) {
  try {
    const flags = flagsOf(argv), pf = namedProject(flags, env);
    if (!pf) throw new RunError('no project: pass --project <name | project.json> or set META_PROJECT');
    const p = loadProject(pf), state = flags.state || p.state;
    if (flags.exec) return runDeploy(p, state, flags.exec).then(r => { out(`deploy ${r.id} of ${r.commit}: ${r.result} (exit ${r.code}), log ${r.log}${r.mail ? `; mailed ${r.mail}` : ''}`); return r.result === 'ok' ? 0 : 1; }, e => fail(err, e.message, null, 1));
    return flags.run ? order(p, state, flags, out) : status(p, state, flags, out);
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, DEPLOY_USAGE);
    throw e;
  }
}

export const COMMANDS = {
  deploy: { run: deployCmd, usage: DEPLOY_USAGE, help: [['Plan and land work', 195, 'norn deploy                      the project\'s deploy step: its last deploys, --run deploys main now']] },
};
