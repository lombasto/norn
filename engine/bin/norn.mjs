#!/usr/bin/env node
// norn CLI (META-GENERAL-DESIGN 3.5). The dispatcher of the command modules: each engine/bin/cmd/*.mjs exports COMMANDS
// { <name>: { run(args, env, out, err, main), usage?, help?: [[heading, at, text], ..], flag?, server? } } (W9B, PLAN-W9 3.3). This
// file loads the folder and names no command, so two lanes adding one each share no line of it. It keeps the help frame (the
// headings), --help, the unknown-command error and scopedEnv.
// loads: engine/bin/cmd/*.mjs
// State dir: --state <dir> or env META_STATE. Role: --as <role> or env META_ROLE. Run id: env META_RUN_ID.
// Exit: 0 ok, 1 integrity / lock / refused view (`rec views`), 2 invalid input (the usage, then the error as the last line) or a
// refusal by state, role or existence (the error alone; clierr.mjs).
import '../lib/gitprof.mjs';   // first: NORN_GIT_PROFILE=<file> counts every git call of this process (git-perf S1); unset, a no-op
import { launchedHere } from '../lib/records.mjs';
import { countProcess, kindOf } from '../lib/codeuse.mjs';
import { timeProcess } from '../lib/codetime.mjs';
import { sessionProcess } from '../lib/codetimerun.mjs';
import { loadProject, pickProject } from '../lib/config.mjs';
import { isMain } from '../lib/paths.mjs';
import { loadFolder } from '../lib/folder.mjs';
import { noHousekeeping } from '../lib/bounded.mjs';

/** the folder's modules ([{ file, mod }], loadFolder) -> Map name -> entry. A module with no COMMANDS (shared.mjs) adds none; a name two
 *  modules export stops the load naming both files, so a collision of two lanes' commands fails the first run, not the second caller. */
export function mergeCommands(mods) {
  const out = new Map(), from = new Map();
  for (const { file, mod } of mods) for (const [name, c] of Object.entries(mod.COMMANDS ?? {})) {
    if (out.has(name)) throw new Error(`norn: the command ${name} is in two modules: ${from.get(name)} and ${file}`);
    out.set(name, c); from.set(name, file);
  }
  return out;
}
const COMMANDS = mergeCommands(await loadFolder(new URL('./cmd/', import.meta.url)));
const FLAGS = new Map([...COMMANDS.values()].filter(c => c.flag).map(c => [c.flag, c]));

// META-RENAME R1 (DIR-22): the commands a person types under the first four headings; `norn help --all` adds the in-run and plumbing
// ones. A heading's lines are its commands' help lines, by `at`, then by name
const HEADINGS = ['Start here', 'Every day', 'Plan and land work', 'Machine'], ALL_HEADINGS = ['Inside a run', 'Plumbing'];
const LINES = [...COMMANDS].flatMap(([name, c]) => (c.help ?? []).map(([heading, at, text]) => ({ heading, at, name, text })));
const section = h => `${h}:\n` + LINES.filter(l => l.heading === h).sort((a, b) => a.at - b.at || a.name.localeCompare(b.name)).map(l => '  ' + l.text).join('\n');
const HELP = 'Norn - a local controller for headless coding agents. Command: norn.\n\n' + HEADINGS.map(section).join('\n\n')
  + '\n\nnorn <command> --help shows its usage. norn help --all adds the in-run and plumbing commands. SETUP.md walks the first setup.';
const HELP_ALL = '\n' + ALL_HEADINGS.map(section).join('\n\n');
const usageOf = c => (COMMANDS.get(c)?.usage ? 'usage: ' + COMMANDS.get(c).usage.replace(/^usage: /, '') : undefined);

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

export function main(argv, env = process.env, out = s => process.stdout.write(s + '\n'), err = s => process.stderr.write(s + '\n')) {
  env = scopedEnv(argv, env);
  if (!argv.length || ['help', '--help', '-h'].includes(argv[0])) {
    if (argv[1] === '--all') { out(HELP + '\n' + HELP_ALL); return 0; }
    if (argv[0] === 'help' && argv[1]) { const u = usageOf(argv[1]); if (u) { out(u); return 0; } err(`error: unknown command ${argv[1]} - see norn help`); return 2; }
    out(HELP); return 0;
  }
  if (usageOf(argv[0]) && (argv.includes('--help') || argv[1] === '-h')) { out(usageOf(argv[0])); return 0; }
  const c = COMMANDS.get(argv[0]) ?? FLAGS.get(argv[0]);
  if (c) return c.run(argv.slice(1), env, out, err, main);
  err(`error: unknown command ${argv[0]} - see norn help`);
  return 2;
}

if (isMain(import.meta.url)) {
  noHousekeeping(process.env);   // every git of this process and of the runs it starts
  // a long-lived server (`server: true`) is not timed or counted as one command
  if (!sessionProcess() && !COMMANDS.get(process.argv[2])?.server) { const kind = kindOf(process.argv.slice(2)), use = countProcess({ kind, cmd: process.argv[2], entry: import.meta.url }); timeProcess({ kind, cmd: process.argv[2], counted: use.counting }); }
  const code = main(process.argv.slice(2));
  if (code instanceof Promise) code.then(c => { process.exitCode = c; }); else process.exitCode = code;
}
