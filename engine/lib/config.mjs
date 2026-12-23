// project.json / machine.json loading (META-GENERAL-DESIGN 4.2 / 4.3): schema check, then ${var} expansion with cycle detection.
// Builtins: home, norn (engine root), name, root, state (= ${norn}/state/<name>), dev (default: parent of root; a project var may set it),
// project_dir (the directory of the project.json: a project's own files, wherever it lives - META-ONBOARD 3.2).
// ${lane} is late-bound (lane_defaults): it survives loading and is filled by expandLate at use.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite, atomicWriteAsync } from './atomic.mjs';
import { providerProblems } from './executors.mjs';
import { expandPresets } from './presets.mjs';
import { readText } from './fsnap.mjs';
import { normSubdir } from './monorepo.mjs';

export class ConfigError extends Error {}

export const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');   // the running engine folder (codeuse.mjs: the project that holds it counts)
const readSchema = n => JSON.parse(fs.readFileSync(path.join(ENGINE, 'schema', n), 'utf8'));
export const PROJECT_SCHEMA = readSchema('project.schema.json');
export const MACHINE_SCHEMA = readSchema('machine.schema.json');
export const fwd = p => String(p).replace(/\\/g, '/');
// The canonical path: realpath of the deepest existing ancestor + the rest (a path need not exist yet). A path as given may name the
// same place as git's / the OS's answer in another spelling - a Windows 8.3 short name (the hosted runners' TEMP is
// under the user dir's short name RUNNER~1), a junction, a symlink (macOS /var -> /private/var): compare paths by this, never raw (CI-RED-7E52345).
export function realPath(p) {
  const abs = path.resolve(String(p)), rest = [];
  for (let cur = abs; ;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest); } catch { /* not there yet: try its parent */ }
    const up = path.dirname(cur);
    if (up === cur) return abs;
    rest.unshift(path.basename(cur)); cur = up;
  }
}
// dash-process P5 (RM-b-82): realPath on fs.promises (libuv's realpath, = realpathSync.native) - a dashboard request keys its paths on
// the threadpool: 252 sync realpaths in one closure context held the loop 2.2 s in 248 s
export async function realPathA(p) {
  const abs = path.resolve(String(p)), rest = [];
  for (let cur = abs; ;) {
    try { return path.join(await fs.promises.realpath(cur), ...rest); } catch { /* not there yet: try its parent */ }
    const up = path.dirname(cur);
    if (up === cur) return abs;
    rest.unshift(path.basename(cur)); cur = up;
  }
}
const keyOfReal = r => { const a = fwd(r).replace(/(.)\/+$/, '$1'); return process.platform === 'win32' ? a.toLowerCase() : a; };
/** a path's identity for comparing / keying: canonical, forward slashes, no trailing slash, case-folded on Windows */
export const pathKey = p => keyOfReal(realPath(p));
/** pathKey on fs.promises */
export const pathKeyA = async p => keyOfReal(await realPathA(p));
export const metaRoot = (env = process.env) => fwd(env.META_ROOT || path.resolve(ENGINE, '..'));
/** the state folder whose machine-wide stores (locks, testcache, tools) the calling process shares: its run's (META_RUN_STATE's parent: a
 *  worker on the engine of its own worktree would make a second set there, 162 MB of checker tools in each of 13), else <metaRoot>/state */
export const stateRootOf = (env = process.env) => (env.META_RUN_STATE ? path.dirname(path.resolve(env.META_RUN_STATE)) : path.join(metaRoot(env), 'state'));
export const homeDir = () => fwd(os.homedir());
const BUILTINS = ['home', 'norn', 'state', 'name', 'root', 'lane', 'project_dir'];
const LATE = ['lane'];
const VAR = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

// JSON-schema subset: type (incl. lists, "integer"), enum, required, properties, additionalProperties (bool | schema), items, minimum, pattern.
export function validate(schema, v, at = '$') {
  const errs = [];
  const typeOf = x => (x === null ? 'null' : Array.isArray(x) ? 'array' : Number.isInteger(x) ? 'integer' : typeof x);
  if (schema.enum && !schema.enum.some(e => e === v)) return [`${at} must be one of ${schema.enum.join(', ')}`];
  if (schema.type) {
    const want = [].concat(schema.type), t = typeOf(v);
    if (!want.some(w => w === t || (w === 'number' && t === 'integer'))) return [`${at} must be ${want.join(' or ')}`];
  }
  if (typeof v === 'number' && schema.minimum !== undefined && v < schema.minimum) errs.push(`${at} must be >= ${schema.minimum}`);
  if (typeof v === 'string' && schema.pattern && !new RegExp(schema.pattern).test(v)) errs.push(`${at} must match ${schema.pattern}`);
  if (Array.isArray(v) && schema.items) v.forEach((x, i) => errs.push(...validate(schema.items, x, `${at}[${i}]`)));
  if (v && typeOf(v) === 'object') {
    for (const r of schema.required || []) if (!(r in v)) errs.push(`${at}.${r} is required`);
    for (const [k, x] of Object.entries(v)) {
      const ps = schema.properties?.[k];
      if (ps) errs.push(...validate(ps, x, `${at}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${at}.${k} is not allowed`);
      else if (typeof schema.additionalProperties === 'object') errs.push(...validate(schema.additionalProperties, x, `${at}.${k}`));
    }
  }
  return errs;
}

// vars: name -> template string (or a function returning one). Resolution is memoised; a revisit on the stack is a cycle.
function resolver(vars, late) {
  const done = new Map();
  const get = (name, stack) => {
    if (done.has(name)) return done.get(name);
    if (stack.includes(name)) throw new ConfigError(`cycle: ${[...stack.slice(stack.indexOf(name)), name].join(' -> ')}`);
    if (!Object.hasOwn(vars, name)) throw new ConfigError(`unknown variable \${${name}}`);
    const raw = typeof vars[name] === 'function' ? vars[name](n => get(n, [...stack, name])) : vars[name];
    const v = sub(raw, [...stack, name]);
    done.set(name, v);
    return v;
  };
  const sub = (s, stack) => String(s).replace(VAR, (m, n) => (late.includes(n) && !Object.hasOwn(vars, n) ? m : get(n, stack)));
  return s => sub(s, []);
}

export function expandVars(str, vars, { late = [] } = {}) { return resolver(vars, late)(str); }

export function expandLate(str, vars) {
  return String(str).replace(VAR, (m, n) => { if (!Object.hasOwn(vars, n)) throw new ConfigError(`unknown variable \${${n}}`); return String(vars[n]); });
}

function walk(v, f, at = '$') {
  if (typeof v === 'string') { try { return f(v); } catch (e) { throw new ConfigError(`${at}: ${e.message}`); } }
  if (Array.isArray(v)) return v.map((x, i) => walk(x, f, `${at}[${i}]`));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, f, `${at}.${k}`)]));
  return v;
}

function readJson(file) {
  const label = path.basename(file);
  let obj;
  try {   // META-DASH-ASYNC R1: snapshot-aware (lib/fsnap.mjs; BOM stripped): a lookup inside a primed dash request
    const t = readText(file); if (t === null) throw Object.assign(new Error('not found'), { code: 'ENOENT' });
    obj = JSON.parse(t);
  } catch (e) { throw new ConfigError(`${label}: ${e.code === 'ENOENT' ? 'not found: ' + fwd(file) : e.message}`); }
  return { label, obj };
}

/** The project checked, with its preset-based executors expanded (presets.mjs) -> the expanded project; any problem is a ConfigError. */
export function checkProject(raw, label = 'project.json') {
  let obj;
  try { obj = expandPresets(raw); } catch (e) { throw new ConfigError(`${label}: ${e.message}`); }
  const errs = validate(PROJECT_SCHEMA, obj);
  if (errs.length) throw new ConfigError(`${label}: ${errs.join('; ')}`);
  for (const k of Object.keys(obj.vars || {})) if (BUILTINS.includes(k)) throw new ConfigError(`${label}: vars.${k} shadows a builtin`);
  const pe = providerProblems(obj);
  if (pe.length) throw new ConfigError(`${label}: ${pe.join('; ')}`);
  try { normSubdir(obj.subdir); } catch (e) { throw new ConfigError(`${label}: ${e.message}`); }
  return obj;
}

export function loadProject(file, { home = homeDir(), meta = metaRoot() } = {}) {
  // wt-project S1: a bare value (no slash, no .json) that is no file was a name pickProject did not find: say where it was looked up,
  // here where the old "not found" was thrown, so every verb keeps its catch and exit code
  if (!/[\\/]|\.json$/i.test(file) && !isFileAt(file)) throw new ConfigError(unknownProject(file, { META_ROOT: meta }));
  const { label, obj: raw } = readJson(file);
  const obj = checkProject(raw, label);
  const vars = { ...obj.vars, home: fwd(home), norn: fwd(meta), name: obj.name, root: obj.root, state: '${norn}/state/${name}', project_dir: fwd(path.dirname(path.resolve(file))) };
  if (!Object.hasOwn(vars, 'dev')) vars.dev = get => get('root').replace(/\/+$/, '').replace(/\/[^/]*$/, '');
  const exp = resolver(vars, LATE);
  let out;
  try { out = walk(obj, exp); } catch (e) { throw new ConfigError(`${label}: ${e.message}`); }
  return { ...out, state: exp('${state}'), dev: exp('${dev}'), meta: fwd(meta), file: fwd(path.resolve(file)), project_dir: exp('${project_dir}') };
}

// machine.json slots that moved out (META-AGNOSTIC-EXEC: grok -> the project's executors.grok); `norn migrate` drops them
export const MOVED_SLOTS = ['grok'];
export function loadMachine(file, { home = homeDir(), meta = metaRoot() } = {}) {
  const { label, obj } = readJson(file);
  const errs = validate(MACHINE_SCHEMA, obj).map(e => (MOVED_SLOTS.some(k => e === `$.${k} is not allowed`) ? `${e} - run \`norn migrate\`` : e));
  if (errs.length) throw new ConfigError(`${label}: ${errs.join('; ')}`);
  const exp = resolver({ home: fwd(obj.home || home), norn: fwd(meta) }, []);
  try { return walk(obj, exp); } catch (e) { throw new ConfigError(`${label}: ${e.message}`); }
}

// OOTB F-7: --project takes a project.json path or a registered NAME; none given (no --state / META_PROJECT / META_STATE either)
// = the only registered project. -> the project.json path, or null. Here beside loadProject, so norn.mjs's scopedEnv and every
// command module resolve a project the same way without norn.mjs importing a command module (W9B).
export const registeredProjects = env => {
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  try { return fs.existsSync(mf) ? loadMachine(mf, { meta: root }).projects : []; } catch { return []; }   // a broken machine.json: paths only
};

const isFileAt = v => { try { return fs.statSync(v).isFile(); } catch { return false; } };   // stat failed (missing path): no file there

export function pickProject(flags, env) {
  // OOTB-R2 N-3: a file (a project.json) is a path; else a registered name wins over a same-named folder in the cwd
  const named = v => (isFileAt(v) ? v : registeredProjects(env).find(p => p.name === v)?.config ?? v);
  if (flags.project) return named(flags.project);
  if (flags.state) return null;
  if (env.META_PROJECT) return named(env.META_PROJECT);
  if (env.META_STATE) return null;
  const reg = registeredProjects(env);
  return reg.length === 1 ? reg[0].config : null;
}

// wt-project S1: local/ is git-ignored, so a linked worktree's own engine (its .git a file) has no machine file and knows no name; the
// registry stays the install's (unmerged engine code must not find live state by name), so the refusal points at the installed norn
const LANE_COPY = "this engine is a lane worktree's copy with no machine file: use the norn on PATH, or pass --project <path to project.json>";
const laneCopy = root => isFileAt(path.join(root, '.git')) && !fs.existsSync(path.join(root, 'local', 'machine.json'));
export const noProjectHint = env => {
  if (laneCopy(metaRoot(env))) return ` (${LANE_COPY})`;
  const n = registeredProjects(env).map(p => p.name); return n.length ? ` (registered: ${n.join(', ')})` : ' (none registered: norn project new --root <repo>)';
};
/** the one-line refusal of a project value that is neither a file nor a registered name: the machine file read and what it registers */
const unknownProject = (v, env) => {
  const root = metaRoot(env), n = registeredProjects(env).map(p => p.name);
  return `project ${v} is no project.json path and no registered name (looked up in ${fwd(path.join(root, 'local', 'machine.json'))}: ${n.length ? `registered ${n.join(', ')}` : 'none registered'}${laneCopy(root) ? `; ${LANE_COPY}` : ''})`;
};

// issue #104: THE write path of local/machine.json, a read-modify-write. edit(raw) gets the stored file (unexpanded, BOM stripped; {} when
// there is none) and returns the top-level keys its writer owns; a key returned as undefined is dropped on purpose; every other key (ledger
// with its doorbell secret, usage, fed, any unknown one) is carried over unchanged, in its place. An unreadable file throws (never replaced
// blind). Atomic: a pid tmp file + rename. -> the object written. updateMachineAsync is the same write on fs.promises, for the dashboard's
// thread (phone access on / off, dash-speed S8); both make the file through nextMachine, so the two cannot drift.
const nextMachine = (text, edit) => {   // the stored text (null: no file) -> the object to write
  const raw = text == null ? {} : JSON.parse(text.replace(/^\uFEFF/, '')), next = { ...raw, ...edit(structuredClone(raw)) };
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  return next;
};
const machineText = next => JSON.stringify(next, null, 1) + '\n';
export function updateMachine(file, edit) {
  const next = nextMachine(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, edit);
  atomicWrite(file, machineText(next), { dir: true });
  return next;
}
// one async write at a time: each must read what the one before it wrote
let machineQ = Promise.resolve();
export function updateMachineAsync(file, edit) {
  const p = machineQ.then(async () => {
    const next = nextMachine(await fs.promises.readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return null; throw e; }), edit);
    await atomicWriteAsync(file, machineText(next), { dir: true });
    return next;
  });
  machineQ = p.catch(() => { /* the caller of this write gets its error from p; the next write still runs */ });
  return p;
}

// the stored (unexpanded) form of a path: ${norn}/... when under the engine root, else absolute with forward slashes
export function portable(p, { meta = metaRoot() } = {}) {
  const a = fwd(path.resolve(p)), m = fwd(meta).replace(/\/+$/, '');
  const same = process.platform === 'win32' ? a.toLowerCase().startsWith(m.toLowerCase() + '/') : a.startsWith(m + '/');
  return same ? '${norn}' + a.slice(m.length) : a;
}
