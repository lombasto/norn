// Harness adapters (HARNESS-DESIGN sec. 3): executorInfo selects a family. Only the adapter implements its operations.
import claude from './claude.mjs';
import codex from './codex.mjs';
import agy from './agy.mjs';
import cli from './cli.mjs';
import fake from './fake.mjs';
import { executorInfo, BUILTIN, machineExecutors, providersOf, isCli } from '../executors.mjs';
import { presetFor, presetExe, loadPresets } from '../presets.mjs';

export const ADAPTERS = Object.fromEntries([claude, codex, agy, cli, fake].map(a => [a.family, a]));

/** The family of executor `name` (entry = its project.json executors.<name>, if any); null = unknown. */
export function harnessOf(name, entry) {
  return executorInfo(name, entry)?.harness ?? null;
}

export function adapterFor(family) {
  if (!Object.hasOwn(ADAPTERS, family)) throw new Error(`unknown harness family ${JSON.stringify(family)} (${Object.keys(ADAPTERS).join(' | ')})`);
  return ADAPTERS[family];
}

/** Whether a run on this family runs Norn's hooks, the mail check and the scope guard: its CLI reads hooks from a settings file and its adapter hands over ours. The launch installs them by it (runs.mjs
 *  mailHookOf); the box score reads it because nothing records a refusal for a run without the guard (runstats.mjs). */
export const nornHooks = family => !!ADAPTERS[family]?.mailHook && ADAPTERS[family].caps.hooks === 'settings';

/**
 * The capability flags of executor `name` (entry = its project.json executors.<name>); null = unknown. A built-in / API type: its
 * family's caps. A cli entry: the cli family's (which claim nothing) < the preset's (entry.preset, else the preset of the same name,
 * as limitPatterns) < the entry's own `caps`. An entry on the fake runner: the fake's < its own `caps`.
 */
export function capsOf(name, entry) {
  const fam = harnessOf(name, entry);
  if (!fam) return null;
  const base = adapterFor(fam).caps;
  if (fam === 'fake' && entry?.caps) return { ...base, ...entry.caps };   // RM-b-106 S2: a runner-fake entry stands in for that executor
  if (fam !== 'cli') return base;
  return { ...base, ...(presetFor(entry?.preset || name)?.caps || {}), ...(entry?.caps || {}) };
}

// Shipped presets are inert until listed. Only the report includes them in their own right.
const configured = (project, presets = {}) => [
  ...machineExecutors().map(([name]) => [name, 'builtin']),
  ...Object.entries(presets).map(([name, p]) => [name, 'preset', p]),
  ...Object.entries(providersOf(project)).filter(([n]) => !Object.hasOwn(BUILTIN, n)).map(([n, x]) => [n, 'project', x]),
];

/**
 * RM-b-106 S1: who may hold the controller chat - computed, never listed by name: every built-in but fake, then the project's typed
 * executors (a typed entry named as a built-in is the built-in), each kept when its caps.chat is not none and its adapter has chatCommand
 * and chatEvents. -> [{ name, family, style (caps.chat), typed }]
 */
export function chatExecutors(project) {
  return configured(project).flatMap(([name, kind, x]) => {
    const family = harnessOf(name, x), a = adapterFor(family), style = capsOf(name, x)?.chat ?? 'none';
    return style !== 'none' && a.chatCommand && a.chatEvents ? [{ name, family, style, typed: kind === 'project' }] : [];
  });
}

/**
 * RM-b-106 S6/S9: "can be the controller", ONE definition, read from the caps (no list of names) - the bar of the check-in seat: a built-in
 * (a project's own executor is not wired for a check-in yet) that runs headless with a write mode. MCP is not needed: the check-in drives
 * norn through a shell. entry = the project's own executor of that name, if any. -> null | the reason. The tick's walk, setup and doctor ask it.
 */
export const checkinBar = (name, entry) => !Object.hasOwn(BUILTIN, name) ? (entry ? 'not a check-in executor yet' : 'unknown executor')
  : (c => c?.noninteractive && c.modes?.includes('write') ? null : 'cannot run a check-in (no headless write mode)')(capsOf(name));
/** The built-ins that pass the bar, in BUILTIN's order: [{ name, family }] (setup needs the program of one of these families). */
export const checkinExecutors = () => machineExecutors().filter(([n]) => !checkinBar(n)).map(([name, b]) => ({ name, family: b.harness }));
/** The words of a member whose family has no program in machine.json (the walk and doctor print one sentence). */
export const noExeWhy = family => `no ${family} executable (machine.json; run norn setup)`;

const CAP_COLS = ['fork', 'hooks', 'resume_style', 'noninteractive', 'chat'];
/**
 * `norn executors --caps`: one row per built-in (not fake), shipped preset and (with a project) typed project executor:
 * { name, kind: builtin | preset | project, family, detected (preset / cli: the exe found; else null), version, listed (preset:
 * the selected project or another registered project lists it), modes, fork, hooks, resume_style, noninteractive, chat }.
 * detect(entry) -> exe | null (default presetExe).
 */
export function capsMatrix({ project = null, others = [], env = process.env, detect, version = (exe, entry) => cli.detect({ ...entry, exe }) } = {}) {
  const listed = new Set();
  for (const p of [project, ...others]) for (const [n, e] of Object.entries(p?.executors || {})) {
    if (e?.preset) listed.add(e.preset);
    else if (isCli(e)) listed.add(n);
  }
  const found = detect || (x => presetExe({ preset: 'x', ...x }, env));
  return configured(project, loadPresets()).map(([name, kind, x]) => {
    const family = harnessOf(name, x), caps = capsOf(name, x), exe = isCli(x) ? found(x) : null;
    return { name, kind, family, detected: isCli(x) ? !!exe : null, version: exe ? version(exe, x)?.version ?? null : null,
      listed: kind === 'preset' ? listed.has(name) : null,
      modes: caps.modes, ...Object.fromEntries(CAP_COLS.map(k => [k, caps[k]])) };
  });
}

/** The matrix as text, then a setup hint for each unused installation. */
export function formatCapsMatrix(rows) {
  const yn = v => (v === null ? '-' : v ? 'yes' : 'no');
  const cells = [['name', 'kind', 'detected', 'listed', 'family', 'modes', ...CAP_COLS, 'version'],
    ...rows.map(r => [r.name, r.kind, yn(r.detected), yn(r.listed), r.family, r.modes.join(','), String(r.fork), r.hooks, r.resume_style, r.noninteractive ?? '-', r.chat ?? 'none', r.version ?? '-'])];
  const w = cells[0].map((_, i) => Math.max(...cells.map(c => c[i].length)));
  const lines = cells.map(c => c.map((s, i) => s.padEnd(w[i])).join('  ').trimEnd());
  for (const r of rows) if (r.kind === 'preset' && r.detected && !r.listed)
    lines.push(`note ${r.name} is installed but no project lists it: add executors.<name> = { "preset": "${r.name}", "model": "<id>" } to a project's project.json`);
  return lines;
}
