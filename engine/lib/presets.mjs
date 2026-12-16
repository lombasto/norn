// Executor PRESETS (META-GTP-HARNESS, GT-PARITY-PLAN sec. 2.5; Gas Town internal/config/agents.go:20-110 - cited, not ported):
// engine/presets/<name>.json = the DATA of a cli-typed executor (exe, args template, modes, caps, limit where known) plus `source`
// (the --help or the official docs page its command line was checked against: tests/fixtures/help/<fixture>). A preset is INERT:
// it runs only when a project lists it (executors.<name> = { "preset": "<preset>", "model": ..., ... }) AND its exe is detected.
// No keys or tokens live in a preset or are read by it. A preset may hold a `chat` block (any-controller S8a, harness/cli.mjs chatCommand): an
// entry's own block replaces it whole, and the entry's caps.chat says whether it is used. grok-support G1: install_dirs = the folders its
// installer uses ({home}), looked in after PATH (presetExe); model_list = how its CLI lists this login's models (models.mjs refreshCatalogue).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findExe } from './paths.mjs';
import { cliProblems, capsProblems, CLI_TYPE, MACHINE_FAMILIES } from './executors.mjs';

export const PRESETS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'presets');
const cache = new Map();

/** { name: preset } of the preset files in `dir` (read once per dir). */
export function loadPresets(dir = PRESETS_DIR) {
  const key = path.resolve(dir);
  if (cache.has(key)) return cache.get(key);
  const out = {};
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort() : [];
  for (const f of files) {
    const name = f.slice(0, -5);
    let p;
    try { p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { throw new Error(`preset ${name}: ${e.message}`); }
    const errs = presetProblems(name, p);
    if (errs.length) throw new Error(`preset ${name}: ${errs.join('; ')}`);
    out[name] = p;
  }
  cache.set(key, out);
  return out;
}

const KEY_FIELDS = ['api_key', 'api_key_env', 'auth_token', 'key', 'token', 'env'];
// Only the measured externalCompat cells, and only literal off. No free-form names, values or substitutions.
const SWITCH = /^GROK_(?:(?:CLAUDE|CURSOR)_(?:MCPS|HOOKS|AGENTS|SKILLS|RULES|SESSIONS)|CODEX_SESSIONS)_ENABLED$/;
const validSwitches = s => s && typeof s === 'object' && !Array.isArray(s) && Object.entries(s).every(([k, v]) => SWITCH.test(k) && v === '0');

/** Child copy only. The entry may override a switch through env; don't forward its other variables to e.g. the chat. */
export function presetEnv(entry, base = process.env) {
  const env = { ...base }, switches = entry?.switches;
  if (!validSwitches(switches)) return env;
  // A differently cased inherited key can win the Windows spawn's deduplication.
  if (process.platform === 'win32') for (const k of Object.keys(env)) if (Object.hasOwn(switches, k.toUpperCase())) delete env[k];
  for (const [k, value] of Object.entries(switches)) {
    const v = Object.hasOwn(entry.env || {}, k) ? entry.env[k] : value;
    if (v === null) delete env[k]; else env[k] = String(v);
  }
  return env;
}

/** Problems with a preset file (refused at load): the cli entry rules (no model: the listing project picks it), full caps, no keys. */
export function presetProblems(name, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['must be a JSON object'];
  const errs = [];
  if (p.type !== CLI_TYPE) errs.push(`type must be ${CLI_TYPE}`);
  if (typeof p.source?.fixture !== 'string') errs.push('source.fixture (the recorded --help it was checked against) is required');
  if (Object.hasOwn(p, 'model')) errs.push('model is the listing project choice, not a preset field');
  const keys = KEY_FIELDS.filter(k => Object.hasOwn(p, k));
  if (keys.length) errs.push(`no keys or env in a preset (${keys.join(', ')})`);
  if (p.switches !== undefined && !validSwitches(p.switches)) errs.push(`switches must map names matching ${SWITCH.source} to the string "0"`);
  if (p.install_dirs !== undefined && !(Array.isArray(p.install_dirs) && p.install_dirs.every(d => typeof d === 'string' && d))) errs.push('install_dirs must be a list of folders');
  if (p.model_list !== undefined) {
    if (Object.hasOwn(MACHINE_FAMILIES, name)) errs.push('model_list shares a source name with a harness');
    errs.push(...modelListProblems(p.model_list));
  }
  const at = 'x', strip = s => s.replace(/^x./, '');
  errs.push(...cliProblems(at, { ...p, model: '-' }).filter(e => !e.startsWith('x.caps') && !/caps.modes lacks/.test(e)).map(strip));
  errs.push(...capsProblems(at, p, { required: true }).map(strip));
  return errs;
}

// model_list { args, line, default }: line = a pattern whose first group is the id of an id line; default = a pattern of the default's line
// An empty first alternative counts all captures without running the pattern or masking a trailing backslash.
const pattern = (s, groups) => { try { return typeof s === 'string' && new RegExp(`|${s}`).exec('').length - 1 >= groups; } catch { return false; } };   // not a pattern: false, so the preset is refused at load
function modelListProblems(l) {
  if (!l || typeof l !== 'object' || Array.isArray(l)) return ['model_list must be { args, line, default }'];
  return [...(Array.isArray(l.args) && l.args.length && l.args.every(a => typeof a === 'string') ? [] : ['model_list.args must be a non-empty list of strings']),
    ...(pattern(l.line, 1) ? [] : ['model_list.line must be a pattern with a group (the id)']), ...(pattern(l.default, 0) ? [] : ['model_list.default must be a pattern (the default\'s line)'])];
}

/** The preset `name`, or null. */
export const presetFor = (name, dir = PRESETS_DIR) => (name && Object.hasOwn(loadPresets(dir), name) ? loadPresets(dir)[name] : null);

/**
 * The project with each executors.<name> = { "preset": "<p>", ...overrides } expanded to the preset's data + the overrides (caps merge
 * key by key; `source` stays in the preset; `preset` stays on the entry - the run's detect gate and capsOf read it). Idempotent.
 * Throws on an unknown preset.
 */
export function expandPresets(obj, dir = PRESETS_DIR) {
  const ex = obj?.executors;
  if (!ex || !Object.values(ex).some(x => x && Object.hasOwn(x, 'preset'))) return obj;
  const out = {};
  for (const [name, x] of Object.entries(ex)) {
    if (!x || !Object.hasOwn(x, 'preset')) { out[name] = x; continue; }
    const p = presetFor(x.preset, dir);
    if (!p) throw new Error(`executors.${name}: unknown preset ${JSON.stringify(x.preset)} (${Object.keys(loadPresets(dir)).join(' | ')})`);
    const { source, ...data } = p;
    out[name] = { ...data, ...x, ...(data.caps || x.caps ? { caps: { ...(data.caps || {}), ...(x.caps || {}) } } : {}) };
    if (data.switches) out[name].switches = data.switches;   // only env overrides a preset switch
  }
  return { ...obj, executors: out };
}

/**
 * The runnable exe of a cli entry. A preset-based entry (entry.preset) is INERT until its exe is detected: an absolute path that
 * exists, else the first hit on PATH (env), else in the preset's install_dirs (paths.mjs findExe) - null = not detected. A hand-written
 * entry keeps its exe as written.
 */
export function presetExe(entry, env = process.env) {
  if (!entry?.preset) return entry?.exe;
  return entry.exe ? findExe(entry.exe, entry.install_dirs, { env }) : null;
}

/** What findExe checked for this entry. A project can override both the program and its install folders. */
export function presetSearch({ exe, install_dirs }, env = process.env) {
  if (path.isAbsolute(exe) || exe.includes('/')) return 'explicit path';
  const home = process.platform === 'win32' ? env.USERPROFILE : env.HOME;
  const dirs = Array.isArray(install_dirs) ? install_dirs.filter(d => typeof d === 'string' && d && (home || !d.includes('{home}'))) : [];
  return ['PATH', ...dirs].join(', ');
}

export const missingPresetExe = (name, entry, env) =>
  `executor ${name}: preset ${entry.preset}: exe ${entry.exe} is not detected (checked ${presetSearch(entry, env)}) - install it or set executors.${name}.exe`;
