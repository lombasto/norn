// Shared CLI helpers and project/state resolution for engine/bin/cmd/*.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnOutside } from '../../lib/jobguard.mjs';
import { spawn } from 'node:child_process';
import { record, RecordError, loadState, homeOf } from '../../lib/records.mjs';
import { loadProject, loadMachine, metaRoot, fwd, pickProject, noProjectHint, registeredProjects } from '../../lib/config.mjs';
import { fillLogFile } from '../../lib/fill.mjs';
import { normWt } from '../../lib/wtlock.mjs';
import { RunRefused, RunError } from '../../lib/runerrors.mjs';
import { projectStates } from '../../lib/runfacts.mjs';
import { parseAfter, AfterError } from '../../lib/after.mjs';
import { loadRoadmap, linkForm, roadmapViewPath, refreshRoadView, laneFit, buildTree, itemsOf } from '../../lib/roadmap.mjs';
import { plannedRows, pastStart } from '../../lib/planned.mjs';
import { briefMarker } from '../../lib/mergebrief.mjs';
import { isMergeStage } from '../../lib/usageguard.mjs';
import { cv, cvPart } from '../../lib/cv.mjs';
import { defaultProjectsDir } from '../../lib/billing.mjs';
import { ctxLimits, ctxRole } from '../../lib/ctxlimit.mjs';
import { priceBrief, priceLine } from '../../lib/readprice.mjs';
import { normPath } from '../../lib/declinks.mjs';

export const NORN_BIN = fileURLToPath(new URL('../norn.mjs', import.meta.url));

// W9B: a COMMANDS entry of a command whose code reads its own name from argv[0] (run|stop, status|tick, setup|doctor ...)
export const whole = (name, fn) => (a, e, o, r) => fn([name, ...a], e, o, r);

export class Usage extends Error { constructor(msg, cmd) { super(msg); this.cmd = cmd; } }

// inbox-thread S1b: a RecordError is a refusal by state, role, existence or the current options - no fault of the command line, so the
// error stands alone - unless records.mjs marked it a shape error (a missing or malformed value: the usage lists the flags); a RunRefused
// (a full cap, a held lock) is a refusal too
export const shapeUsage = (e, usage) => ((e instanceof RecordError && !e.shape) || e instanceof RunRefused ? null : usage);

export const csv = v => v === undefined ? undefined : v.split(',').map(s => s.trim()).filter(Boolean);

export const repoCsv = v => csv(v)?.map(normPath);   // RM-a-58: --paths as declinks.mjs keys them (a\b, ./a -> a/b, a)

export const drop = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export function warnViews(v, err) {
  for (const p of v.refused) err(`warning: hand-edited view ${p} was NOT regenerated - the dashboard Inbox offers "Let Norn take it back" (a .bak keeps your text) or "Keep my version"; or revert it`);
}

export const readJsonFile = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// hand-landing G3: verbs that need a project (deliverables, mergeq) take --project / META_PROJECT as a name or a path, as rec does;
// unlike where() none named is no project (never the only registered one: --state alone stays an error there)
export const namedProject = (flags, env) => (flags.project || env.META_PROJECT ? pickProject({ project: flags.project || env.META_PROJECT }, env) : null);

// inside a run (META_RUN_STATE + META_RUN_ID) the run's own state and project (its spec's ctx_from; null = spec unreadable): a worker
// on a machine with several projects registered names neither, and must not need to
function runOwn(env) {
  if (!env.META_RUN_STATE || !env.META_RUN_ID) return null;
  let spec;
  try { spec = JSON.parse(fs.readFileSync(path.join(env.META_RUN_STATE, 'runs', `${env.META_RUN_ID}.spec.json`), 'utf8')); } catch { return null; }   // spec missing or unreadable: not a run's state, where() goes on
  return { project: spec?.ctx_from && fs.existsSync(spec.ctx_from) ? loadProject(spec.ctx_from) : null, state: env.META_RUN_STATE };
}

// wt-project S2: THE order a command finds its project and state: --project / --state; META_PROJECT / META_STATE (a check-in's, from
// the tick); inside a run the run's own (runOwn); the only registered project; else the refusal. norn tests and norn slop each had
// the run step wired by hand in its own order, norn rec its own copy of the rest, and every other command refused a worker once a
// second project was registered. A name given still wins, and norn.mjs scopedEnv then drops the run id and role there (OOTB-R2 N-16)
export function where(flags, env) {
  const named = flags.project || flags.state || env.META_PROJECT || env.META_STATE, run = !named && runOwn(env);
  const pf = run ? null : pickProject(flags, env);
  const project = run ? run.project : pf ? loadProject(pf) : null;
  // --project + --state: --state wins (the project still gives executors / policy), as `norn deliverables` - whose resolve
  // dispatches `norn run --project P --state S`; it was silently dropped before (META-GTP-CI-LINUX FINDING 2)
  const state = run ? run.state : flags.state || (project ? project.state : env.META_STATE);
  if (!state) throw new RunError(`no state dir: pass --project <name | project.json>${noProjectHint(env)} or --state <dir>`);
  return { project, state, locks: flags.locks || path.join(path.dirname(path.resolve(state)), 'locks') };
}

// NORN-WATCH S4: --after / --inputs parse errors are usage errors (exit 2)
export const afterOf = (s, parse = parseAfter) => { try { return parse(s); } catch (e) { if (e instanceof AfterError) throw new RunError(e.message); throw e; } };

// OOTB-R2 N-2 + DEC-a-683: a relative --brief / --notes / --worktree is the caller's (cwd), not the folder the worker or its supervisor runs in ('-' = no brief file)
export const callerPath = f => (f && f !== '-' ? path.resolve(f) : f);

// META-MERGE-MARKER (DEC-275 / DEC-285 / DEC-287): a MERGE run's notes = the NOTES file its brief names (its meta-merge marker, written
// by norn merge-brief --notes) - the worker writes its log there; a --notes naming another file is refused (one home)
export function briefNotes(flags, brief) {
  if (!isMergeStage(flags.stage) || !brief || brief === '-') return null;
  let m;
  try { m = briefMarker(fs.readFileSync(brief, 'utf8')); } catch { return null; }   // brief unreadable: no merge marker notes path, caller uses flags.notes
  if (!m?.notes) return null;
  const own = path.resolve(m.notes), given = callerPath(flags.notes);
  if (given && normWt(given) !== normWt(own)) throw new RunError(`--notes ${fwd(given)}: the MERGE brief ${fwd(brief)} names notes ${fwd(own)} (its worker writes its notes there) - drop --notes or pass that file`);
  return own;
}

// GAP-6: a MERGE brief names the run's merge worktree (runs.mergeSpec makes it the run's worktree whatever --worktree says):
// with no --worktree and no lane default it is the worktree
export function briefMergeWt(flags, brief) {
  if (!isMergeStage(flags.stage) || !brief || brief === '-') return null;
  try { return briefMarker(fs.readFileSync(brief, 'utf8'))?.merge_wt || null; } catch { return null; }   // brief unreadable: no merge worktree override, caller uses flags.worktree
}

// META-ROADMAP S3 (SPEC sec. 3 "Launcher"): `norn run --item RM-n` / `norn rec add lane --item RM-n` link the work to its roadmap
// item. The item must be open; the link is written after the run / lane (a failed link warns: the work shows under Unplaced).
export function openItem(state, id) {
  const it = loadRoadmap(state).items[id];
  if (!it) throw new RunError(`--item ${id} does not exist (norn road list)`);
  if (it.state !== 'open') throw new RunError(`--item ${id} is ${it.state}`);
}

// lanes-planned S6 (PLAN 5.3 step 2, DEC-b-345): the start order binds here - an item's first run (no run linked yet) past the first
// START_FREE startable rows of plannedRows, the order `norn road next` prints, is refused without --why and keeps the why on its link.
// Only a first run builds the tree (seconds on a large roadmap); a started item is its lane's to go on. The order reads no lane state
// (lanes give a row's reason, never its place). The tree needs the project as `norn road next` reads it: an item whose sha is on main
// reads shipped only with the repo (itemFit is given none, so the registered project whose state this is; none = a bare state dir)
const projectAt = state => { for (const p of registeredProjects(process.env)) { try { const P = loadProject(p.config); if (path.resolve(P.state) === path.resolve(state)) return P; } catch { /* a project that does not load: not this state's */ } } return {}; };
const orderPast = (state, id) => ((loadRoadmap(state).items[id]?.links || []).some(l => String(l).startsWith('run:')) ? null
  : pastStart(plannedRows(itemsOf(buildTree({ stateDir: state, project: projectAt(state) })), { here: homeOf(state)?.id ?? null }), id));

// issue #87: a run of a lane the item does not link (nor an earlier run of that lane) is linked with a why and a warning; refused
// without --why when the item links other lanes (a perf lane's runs must not drive a look item's status) -> null | { warn, why }
export function itemFit(state, id, lane, why) {
  openItem(state, id);
  const past = orderPast(state, id), at = past && `${id} is place ${past.place} in the start order (the first three: ${past.first.join(', ')}; norn road next)`;
  if (past && !why) throw new RunError(`${at}: pass --why W to start it before them, or bring it forward (norn road edit ${id} --horizon now)`);
  const f = laneFit(state, id, lane);
  if (!f) return past ? { warn: `${at}: started with a why`, why } : null;
  const warn = `lane ${lane} is not linked to ${id}${f.lanes.length ? ` (its lanes: ${f.lanes.join(', ')})` : ' (it links no lane yet)'}`;
  if (f.lanes.length && !why) throw new RunError(`${warn}: pass --why W to link this run anyway, or link the lane first (norn road link ${id} lane:${lane})`);
  return { warn: `${warn}: linked${why ? '' : ' as its first lane'}`, why: why || `the first run of lane ${lane} on ${id} (no lane linked)` };
}

export function linkItem(state, id, term, by, err, { why, project } = {}) {
  try { record(state, { kind: 'item', ev: 'link', id, by, data: { links: [linkForm(term, id, homeOf(state))], ...(why ? { why } : {}) } }, { views: false }); }
  catch (e) { if (!(e instanceof RecordError)) throw e; err(`warning: ${term} not linked to ${id}: ${e.message} (it shows under Unplaced)`); return; }
  roadView(state, project, err);
}

// issue #87: a linked run's state change renders the roadmap view again (refreshRoadView: only when a linked run's state moved)
export function roadView(state, project, err) {
  try { if (refreshRoadView(state, project || {}) === 'refused') err(`warning: ${roadmapViewPath(state, project || {})} was edited by hand - not rewritten (edit with norn road)`); }
  catch (e) { err(`warning: roadmap view not rendered: ${e.message}`); }
}

export function machineOf(flags, env) {
  const root = metaRoot(env);
  const mf = flags.machine || path.join(root, 'local', 'machine.json');
  const bf = flags.budget || path.join(root, 'local', 'budget.json');
  return { root, mf, machine: fs.existsSync(mf) ? loadMachine(mf, { meta: root }) : null, budgetFile: bf,
    budget: fs.existsSync(bf) ? JSON.parse(fs.readFileSync(bf, 'utf8').replace(/^\uFEFF/, '')) : {} };
}

export const projectsDirOf = (machine, env) => machine?.claude?.projects_dir || defaultProjectsDir(env);

// usage-priced S1: the sources the priced spend sums (status.accountSpend) - transcripts, check-in / chat result jsons
export const spendSources = (m, env) => ({ projectsDir: projectsDirOf(m.machine, env), usageJson: m.machine?.usage || {}, stateRoot: path.join(m.root, 'state'), env });

// outside-kills S1 (DEC-a-928): a CLI command never fills the queue in its own process tree. A check-in that killed its norn command mid-fill
// (`timeout 40`, TaskStop: both tree kills) took the supervisors that fill had just started with it (RUN-786, RUN-825). The fill runs in a
// detached `norn fill` outside the caller's tree and job (jobguard spawn; elsewhere its own session) and the command returns at once; a
// fill that cannot leave the caller's job is the tick's next beat.
export function fillOutside(state, verb, out) {
  // no state folder = nothing queued (nothing to say), and the folder is the filler's cwd: spawning there is ENOENT (PR #421 CI red, a fresh project's status)
  if (!fs.existsSync(path.resolve(state))) return;
  const args = [NORN_BIN, 'fill', '--state', path.resolve(state), '--for', `${verb}:${process.pid}`];
  const away = spawnOutside(process.execPath, args, { cwd: path.resolve(state), strict: !!process.env.META_JOB });
  if (away?.refused) return out(`fill: left to the tick (${away.refused})`);
  let pid = away?.pid;
  if (!pid) { const c = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: path.resolve(state) });
    c.once('error', e => out(`fill: norn fill did not start (${e.code || e.message}); the tick's next beat fills`)); c.unref(); pid = c.pid;
    if (!pid) return;   // the 'error' event reports it
  }
  out(`fill requested: norn fill pid ${pid} (its starts: ${fillLogFile(path.resolve(state)).replace(/\\/g, '/')})`);
}

// work-order W3: a ruling that can make a queued run ready (a stop frees a slot, a collide remedy lifts a hold, a landed or dropped run, an
// answer an after: names) asks for the fill itself: the run starts now, not at the next run end or tick (28 Nov - 5 Dec: 15 starts waited
// for a hand `norn status`). Only while a run is queued (fillAll's projects; pick narrows the runs): a ruling with nothing waiting spawns no filler
export function fillIfQueued(state, verb, out, pick = () => true) {
  const items = s => { try { return Object.values(loadState(s).items); } catch { return []; /* a sibling state that does not read: its own events fill it */ } };
  const waits = projectStates(state).some(s => items(s).some(r => r.kind === 'run' && r.state === 'queued' && pick(r)));
  if (waits) fillOutside(state, verb, out);
}

export function h1Flags(argv, names) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const s = names.find(f => '--' + f.replace(/!$/, '') === argv[i]);
    if (!s) throw new Usage(`unexpected ${argv[i]}`, null);
    if (s.endsWith('!')) { flags[s.slice(0, -1)] = true; continue; }
    if (i + 1 >= argv.length) throw new Usage(`${argv[i]} needs a value`, null);
    flags[s] = argv[++i];
  }
  return flags;
}

/** The CV of the given state(s): o { projects: [{ project, state }] } + the machine's budget calibration and transcript roots. */
export function cvOf(targets, { m, env, by, days }) {
  const parts = targets.map(t => cvPart(t.project || {}, { state: t.state }));
  return cv(parts, { by, days, usdPerPct: m.budget.usd_per_pct ?? null, projectsDir: projectsDirOf(m.machine, env),
    codexDir: path.join(env.USERPROFILE || env.HOME || '', '.codex', 'sessions') });
}

// code-tokens S5: a brief file's reading list priced against a hand-off line (k tokens) -> { ...price, handoff_k, line }, the price null
// when the brief has no list; null = no brief file / unreadable. A line, never a gate: it never throws into a launch or a report
export function readPrice(brief, root, handoffK) {
  if (!brief || brief === '-') return null;
  try { const p = priceBrief(fs.readFileSync(brief, 'utf8'), { root }); return { ...p, handoff_k: handoffK, line: priceLine(p, handoffK) }; } catch { return null; }   // brief missing or unreadable: advisory price line is omitted
}

export const handoffOf = (policy, d) => ctxLimits(policy, ctxRole(d)).handoff_k;
