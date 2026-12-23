// `norn clean`: what Norn no longer needs on the disk (lib/clean.mjs has the steps and their rules; here the flags and the print). A look changes nothing;
// --apply removes and needs a role; --due is the tick's own pass (startClean), which also sends the one notice before the first removals.
import fs from 'node:fs';
import path from 'node:path';
import { loadProject, loadMachine, metaRoot, pickProject, noProjectHint, ConfigError } from '../../lib/config.mjs';
import { fail } from '../../lib/clierr.mjs';
import { cleanPass, tickClean, cleanLine, cleanEnd, CleanError, STEPS } from '../../lib/clean.mjs';
import { csv } from './shared.mjs';

const CLEAN_USAGE = `norn clean [--apply [--as <role>]] [--only <step>[,<step>]] [--json] | --due    [--project <name | project.json>] [--state <dir>]    (what Norn no longer needs on the disk, with sizes, and what stays and why; --apply removes it. Steps: ${STEPS.map(s => s.name).join(', ')}. --due is the tick's hourly pass)`;
const VALUED = ['project', 'state', 'only', 'as'], SWITCHES = ['apply', 'json', 'due'];

function flagsOf(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (argv[i].startsWith('--') && SWITCHES.includes(k)) { f[k] = true; continue; }
    if (!argv[i].startsWith('--') || !VALUED.includes(k)) throw new CleanError(`unexpected ${argv[i]}`);
    if (i + 1 >= argv.length) throw new CleanError(`${argv[i]} needs a value`);
    f[k] = argv[++i];
  }
  if (f.due && (f.apply || f.only || f.as)) throw new CleanError('--due is the tick\'s own pass: it takes no --apply, --only or --as');
  return f;
}
// the look's own flags again, for its last line: the command there removes what the look showed
const typed = (f, name) => Object.entries({ project: f.project ?? name, state: f.state, only: f.only }).filter(([, v]) => v).map(([k, v]) => `--${k} ${/\s/.test(v) ? `"${v}"` : v}`).join(' ');
// the notice before the first removals, over the machine's own backend
async function tell(p, notice, env) {
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json'), { notify } = await import('../../lib/notify.mjs');
  await notify({ ...notice, machine: fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, state: p.state, env });
}

export function cleanCmd(argv, env, out, err) {
  try {
    const f = flagsOf(argv), pf = pickProject(f, env), by = f.as || env.META_ROLE;
    if (!pf) return fail(err, `no project: pass --project <name | project.json>${noProjectHint(env)}`, CLEAN_USAGE);
    if (f.apply && !by) return fail(err, 'no role: pass --as <role> or set META_ROLE', CLEAN_USAGE);   // the log says who removed what
    const p0 = loadProject(pf, { meta: metaRoot(env) }), p = { ...p0, state: f.state || p0.state }, say = f.json ? undefined : r => { const l = cleanLine(r); if (l) out(l); };
    const r = f.due ? tickClean(p, { say }) : cleanPass(p, { apply: !!f.apply, by, only: csv(f.only) ?? null, say }), code = r.errors.length || r.rows.some(x => x.act === 'left') ? 1 : 0;
    if (f.json) out(JSON.stringify({ rows: r.rows, errors: r.errors, cut: r.cut }, null, 1)); else for (const l of cleanEnd(r, typed(f, p.name))) out(l);
    return r.notice ? tell(p, r.notice, env).then(() => code, e => { err(`notice not sent: ${e.message}`); return code; }) : code;
  } catch (e) {
    if (e instanceof CleanError || e instanceof ConfigError) return fail(err, e.message, CLEAN_USAGE);
    throw e;
  }
}

export const COMMANDS = {
  clean: { run: cleanCmd, usage: CLEAN_USAGE, help: [['Machine', 45, 'norn clean                       what Norn no longer needs on the disk, with sizes (--apply removes it)']] },
};
