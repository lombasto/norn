// X1a: one turn on the project's chat, from the hand controller's file. The hub owns the thread and its lease.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { fail } from '../../lib/clierr.mjs';
import { loadProject, metaRoot } from '../../lib/config.mjs';
import { HANDOFF_HEADINGS } from '../../lib/ctxlimit.mjs';
import { createChat, readThread, turnRunning, chatWalk, toolsWhy, breachOf } from '../../lib/chat.mjs';
import { chatExecutors, capsOf } from '../../lib/harness/index.mjs';
import { BUILTIN, typedExe, isCli, providerEnv } from '../../lib/executors.mjs';
import { presetExe } from '../../lib/presets.mjs';
import { withDefaults } from '../../lib/policy.mjs';
import { machineOf, namedProject } from './shared.mjs';

const usage = 'norn chat carry --project P --file F    (start a fresh chat segment from a hand-off; P: name or project.json; see docs/CARRY.md)';

function settings(p, env) {
  const { budget, machine } = machineOf({}, env), b = withDefaults({ ...budget, policy: p.policy });
  const list = b.controller_executors, rawShell = b.chat_raw_shell;
  const executors = chatExecutors(p).map(({ name, family, typed }) => {
    const x = typed ? p.executors[name] : undefined;
    const exe = family === 'fake' ? process.execPath : isCli(x) ? presetExe(x, env) : (x ? typedExe(x, machine ?? {}) : machine?.[family]?.exe) || family;
    const model = x ? x.model : name === 'claude' ? b.chat_model || b.checkin_model : BUILTIN[name].model;
    const missing = x?.api_key_env && providerEnv(x, env).missing;
    const why = toolsWhy(capsOf(name, x).chat_tools, rawShell, breachOf(p, name))
      ?? (!exe ? 'no executable' : missing ? `its key variable ${missing} is not set` : null);
    return { name, label: name, model, exe, ok: !why, why };
  });
  const { seat, why } = chatWalk(list, executors);
  return { list, executor: seat?.name ?? null, exe: seat?.exe, model: seat?.model, why, choices: { executors },
    effort: b.chat_effort || b.checkin_effort, rawShell, context: b.policy.context.controller };
}

async function chatCmd([verb, ...args], env, out, err) {
  try {
    const { values } = parseArgs({ args, options: { project: { type: 'string' }, file: { type: 'string' } } });
    if (verb !== 'carry' || !values.project || !values.file) return fail(err, 'chat carry needs --project P and --file F', usage);
    const project = loadProject(namedProject(values, env), { meta: metaRoot(env) });
    if (turnRunning(readThread(project.state).items)) return fail(err, 'a chat turn is running; wait for it to end');
    const md = fs.readFileSync(values.file, 'utf8');
    if (!md.trim()) return fail(err, `${values.file} is empty`);
    const lines = new Set(md.split(/\r?\n/).map(s => s.trim())), missing = HANDOFF_HEADINGS.filter(h => !lines.has(h));
    if (missing.length) return fail(err, `missing hand-off headings: ${missing.join(', ')}`);
    const cfg = settings(project, env);
    const chat = await createChat({ project, env, config: () => cfg, oneTurn: true });
    try { out(`Started chat segment ${await chat.carry(md)} for ${project.name}.`); }
    finally { await chat.close(); }
    return 0;
  } catch (e) { return fail(err, e.message); }
}

export const COMMANDS = {
  chat: { run: chatCmd, usage, help: [['Start here', 65, 'norn chat carry                  start a fresh chat segment from a hand-off (docs/CARRY.md)']] },
};
