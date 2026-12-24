// What Norn no longer needs on the disk goes by itself (owner, 22 December 2026: Norn fills the hard drive with old builds and other data as time goes on).
// Every store had a writer and nobody who ended its data: on one PC 3.8 GB of finished lanes' worktrees, 4.5 GB of code-graph files no engine reads any more,
// 21 GB of test folders in the temp folder. One pass over the steps below. `norn clean` is a look - what would go, what stays and why, with sizes - and changes
// nothing; --apply removes. The tick starts the pass once an hour in a process of its own (startClean: `norn clean --due`), so it never holds a tick. The
// passes of a state only look until one finds something to remove; that one tells the owner, and the removals begin a day later.
// A step is a generator of rows, each judged just before it is handed out and again by its own remove():
//   { path, why (it stays: the reason) | null, remove() -> null (gone) | what stopped it | { n, bytes, note } (gone, but not as the row said), size() -> { bytes, more }?, note (why
//     it goes), n (files or folders, when the row stands for many), lane, branch, head, risk (it holds work nobody else has), inUse (nothing to look at) }
// <state>/clean.jsonl has a line BEFORE each removal and one after it: what a pass was at when it was killed stands there, and branch + head bring a worktree
// back (git worktree add <path> <branch>). <state>/clean.json is the last pass, for norn doctor and the digest.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeGit } from './dlvgit.mjs';
import { withDefaults } from './policy.mjs';
import { ENGINE, loadMachine, metaRoot } from './config.mjs';
import { ledgerConfig } from './ledger.mjs';
import { withLock } from './records.mjs';
import { testOwner } from './derelict.mjs';
import { lanesHome, scratchRoot } from './scratch.mjs';
import { readJsonS } from './fsnap.mjs';
import { atomicWrite } from './atomic.mjs';
import { jsonLines, appendLines } from './jsonl.mjs';
import { dirSize, human } from './buildprune.mjs';
import { worktreeRows, laneTempRows } from './cleanwt.mjs';
import { HOUSE_H, graphRows, partialRows, logRows, buildRows, toolRows, tempRows, ciLogRows, gitRows } from './cleanstores.mjs';

export class CleanError extends Error {}
const HOUR = 3600e3, DAY = 24 * HOUR;
export const PASS_MS = 600000;   // the tick's pass takes nothing new past this; the next one goes on (what is gone is not asked again)
/** the steps in order. every: how often the tick's pass runs it (none = each pass); machine: the store belongs to every project of this machine, so one project's pass takes it for all;
 *  whole: PASS_MS does not end it between two rows */
export const STEPS = [
  { name: 'worktrees', rows: worktreeRows },
  { name: 'lane-temp', rows: laneTempRows },
  { name: 'graph', rows: graphRows, every: DAY },
  { name: 'partial', rows: partialRows, every: DAY },
  { name: 'logs', rows: logRows, every: DAY },
  { name: 'builds', rows: buildRows, every: DAY, machine: true },
  { name: 'tools', rows: toolRows, every: DAY, machine: true },
  { name: 'temp', rows: tempRows, every: DAY, machine: true },
  { name: 'ci-logs', rows: ciLogRows, every: DAY, machine: true },
  { name: 'git', rows: gitRows, every: DAY, whole: true },   // last: it can take hours, and the second repository would never have its turn after a slow first one
];

// in a state: its last pass; in the state root: the machine's steps (marks)
const cleanFile = dir => path.join(dir, 'clean.json'), logFile = state => path.join(state, 'clean.jsonl'), markFile = state => path.join(state, 'clean.started');
const textOf = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; /* not written yet */ } }, iso = ms => new Date(ms).toISOString();
// is it less than span after that time? One that is missing, cannot be read or lies in the future (a clock that was wrong for a moment) does not count
const within = (t, time, span) => { const d = t - Date.parse(time ?? ''); return d >= 0 && d < span; };
// the log never stops a removal: a full disk is when the space is needed most
const note = (state, row) => { try { appendLines(logFile(state), [row]); } catch { /* the folder goes all the same */ } };
/** the log's removals: [{ ts, step, path, note, bytes, more (true: they are a lower bound), by, lane, branch, head, end (gone | left | null: the pass stopped in it), over (when it ended), why (it was left) }]. Two passes at
 *  once both begin on a path, and one that was killed leaves its start open: until a removal has ended a further start on its path is the same one, and gone ends it whatever else was said */
export function removals(state) {
  const out = [], open = new Map();
  for (const l of jsonLines(textOf(logFile(state)))) {
    const r = open.get(l.path);
    if (l.act !== 'start') { if (r) Object.assign(r, { why: undefined, ...l, ts: r.ts, end: l.act, over: l.ts }); if (l.act === 'gone') open.delete(l.path); } else if (!r || r.end) { const n = { ...l, end: null }; out.push(n); open.set(l.path, n); }
  }
  return out;
}

function settle(x, step, { remove, size, ...r }, { apply, by, sized }) {
  const row = { step, ...r, act: r.why ? 'stays' : 'goes' };
  if (sized || !r.why) Object.assign(row, (size ?? (() => dirSize(r.path)))());
  if (!apply || r.why) return row;
  const ts = () => iso(x.now());
  note(x.state, { ts: ts(), step, path: r.path, act: 'start', note: r.note, bytes: row.bytes, ...(row.more ? { more: true } : {}), ...(r.n ? { n: r.n } : {}), lane: r.lane ?? null, branch: r.branch ?? null, head: r.head ?? null, by });
  let end; try { end = remove(); } catch (e) { end = e.message; }
  const said = typeof end === 'string' ? { act: 'left', why: end } : { act: 'gone', ...end };
  note(x.state, { ts: ts(), path: r.path, ...said });
  return { ...row, ...said };
}

// the GitHub CLI's cache folder, found as gh finds it
const ghCache = ({ XDG_CACHE_HOME: xdg, LOCALAPPDATA: local } = process.env) => (xdg ? path.join(xdg, 'gh') : process.platform === 'win32' && local ? path.join(local, 'GitHub CLI') : path.join(os.homedir(), '.cache', 'gh'));
// the stores of this machine beside the state root: the running engine, Norn's temp folder and the one of all lanes, the GitHub CLI's cache, the records' backup
function machineStores() {
  const meta = metaRoot(), f = path.join(meta, 'local', 'machine.json');
  let ledger = null; try { ledger = fs.existsSync(f) ? ledgerConfig(loadMachine(f, { meta }), { metaRoot: meta })?.dir ?? null : null; } catch { /* norn doctor says what is wrong with it: its logs wait */ }
  return { engine: ENGINE, temp: scratchRoot(), lanes: lanesHome(), gh: ghCache(), ledger };
}
/**
 * One pass. o: { apply, by (the role that removes: no default), sized (what stays gets its size too, for a person who looks: the tick's passes, a look of theirs too, leave
 * out the walk of every kept folder each hour), only ([step names]), due(step) -> bool (asked when its turn comes), until (ms: nothing new after it), now, git, say(row),
 * steps, root (the state root: its locks and the machine's stores), machine (machineStores: none in a test, which must not touch the real ones) } -> { rows (each with act: goes | stays | gone | left), errors: [text], cut (the step the limit stopped) | null, ran: [step names] }
 */
export function cleanPass(p, { apply = false, by = null, sized = !apply, only = null, due = () => true, until = Infinity, now = () => Date.now(), git = makeGit(), say = () => {}, steps = STEPS, root = path.dirname(path.resolve(p.state)),
  machine = process.env.NODE_TEST_CONTEXT || testOwner() ? {} : machineStores() } = {}) {
  if (apply && !by) throw new CleanError('a removal names the role that runs it: no by given');
  const none = (only ?? []).find(n => !steps.some(s => s.name === n));
  if (none) throw new CleanError(`no step ${none} (${steps.map(s => s.name).join(', ')})`);
  const x = { p, state: p.state, root, policy: withDefaults({ policy: p.policy || {} }).policy, git, now, ...machine }, rows = [], errors = [], ran = [];
  let cut = null;
  for (const s of steps) {
    try {
      if (!(only ? only.includes(s.name) : due(s))) continue;
      for (const r of s.rows(x)) {
        if (now() >= until && !s.whole) { cut = s.name; break; }
        const row = settle(x, s.name, r, { apply, by, sized });
        rows.push(row); say(row);
      }
    } catch (e) { errors.push(`${s.name}: ${e.message}`); continue; }   // one step that fails leaves the others to run, and is due again
    if (cut) break;
    ran.push(s.name);
  }
  return { rows, errors, cut, ran };
}

// a look that was cut, or in which a step failed, has not listed everything: its count and its size are lower bounds
const partly = ({ cut, errors }) => !!cut || errors.length > 0;
const sum = rows => ({ n: rows.reduce((a, r) => a + (r.n ?? 1), 0), bytes: rows.reduce((a, r) => a + (r.bytes ?? 0), 0), more: rows.some(r => r.more) });
// the machine's steps, in the state root: { begun: { step: when a pass took it }, ran: { step: when one did it to its end } }. edit(them) -> what changes | null
const marks = (root, edit) => withLock(path.join(root, 'clean.lock'), () => {
  const m = { begun: {}, ran: {}, ...readJsonS(cleanFile(root)) }, next = edit(m);
  if (next) atomicWrite(cleanFile(root), JSON.stringify({ ...m, ...next }) + '\n');
  return !!next;
});
// a step of the machine's stores: the project's pass that asks first has it for an hour, and the day is marked when it is done (tickClean), so one that is cut, fails or is killed
// is due again then. On a full disk (or the user's share of it) it is taken without the mark: that is when the space is needed most
function takes(root, s, t) {
  try { return marks(root, m => (within(t, m.ran[s.name], s.every) || within(t, m.begun[s.name], HOUR) ? null : { begun: { ...m.begun, [s.name]: iso(t) } })); }
  catch (e) { if (['ENOSPC', 'EDQUOT'].includes(e.code)) return true; throw e; }
}
/**
 * The tick's pass, in its own process: the steps that are due, with the time limit. The first look that finds something to remove tells it (notice). Until that is a day old
 * every pass only looks, whoever starts it, and marks no step as done: the removals begin with all of them. -> cleanPass's answer + { notice: { title, body } | null }
 */
export function tickClean(p, { now = () => Date.now(), steps = STEPS, root = path.dirname(path.resolve(p.state)), ...o } = {}) {
  const t0 = now(), at = iso(t0), last = readJsonS(cleanFile(p.state)) ?? {}, told = within(t0, last.first, Infinity), looks = !told || within(t0, last.first, DAY);
  const due = s => !s.every || (s.machine ? takes(root, s, t0) : !within(t0, last.ran?.[s.name], s.every));
  const r = cleanPass(p, { ...o, now, steps, root, apply: !looks, sized: false, by: 'tick', until: t0 + PASS_MS, due });
  const goes = sum(r.rows.filter(x => x.act === 'goes')), ended = machine => (looks ? {} : Object.fromEntries(steps.filter(s => !s.machine === !machine && r.ran.includes(s.name)).map(s => [s.name, at])));
  // what a step holds back is what its last whole run said of it
  const held = [...(last.held ?? []).filter(h => !r.ran.includes(h.step)), ...r.rows.filter(x => x.risk && r.ran.includes(x.step)).map(x => ({ step: x.step, path: x.path, lane: x.lane ?? null, why: x.why }))];
  const cur = readJsonS(cleanFile(p.state))?.at, later = cur > at && within(now(), cur, Infinity);   // git can take hours: what a pass that began later has found stands
  let kept = false; try {
    if (!later) atomicWrite(cleanFile(p.state), JSON.stringify({ at, first: told ? last.first : goes.n ? at : null, ms: now() - t0, cut: r.cut, errors: r.errors, held, ran: { ...last.ran, ...ended(false) } }, null, 1) + '\n'); kept = !later;
    const done = ended(true); if (Object.keys(done).length) marks(root, m => ({ ran: { ...m.ran, ...done } }));
  } catch (e) { r.errors.push(`clean.json: ${e.message}`); }   // the work is done all the same: what has no mark is done again
  return { ...r, notice: kept && !told && goes.n ? { title: `Norn will clear ${goes.bytes ? `${human(goes.bytes, goes.more || partly(r))} of ` : ''}old files from tomorrow`,
    body: `${p.name}: work folders of finished lanes, old builds and other leftovers that nothing uses any more. "norn clean --project ${p.name}" lists them with their sizes and says what stays. Settings, "Remove a finished lane's worktree after (days)": 0 keeps the work folders.` } : null };
}

const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'norn.mjs');
/** the tick's step: `norn clean --due` detached, at most once an hour and not in the day after the look that told -> a tick.log line | null. The mark is written before the start, so
 *  two ticks start one pass */
export function startClean(p, state, { spawnFn, now = Date.now() } = {}) {
  if (!p.file || within(now, textOf(markFile(state)), HOUR) || within(now, readJsonS(cleanFile(state))?.first, DAY)) return null;
  try { fs.writeFileSync(markFile(state), iso(now)); } catch { /* a full disk: the pass is needed all the more */ }
  const args = [NORN, 'clean', '--due', '--project', p.file, '--state', state];
  let c = spawnFn ? spawnFn(process.execPath, args) : null;
  if (!c) { c = spawn(process.execPath, args, { cwd: p.root || state, detached: true, stdio: 'ignore', windowsHide: true }); c.unref(); }
  return `clean: started pid ${c.pid ?? '?'}`;
}

/** in the day before the first removals, the words for it | null (norn doctor, the digest): the notice reaches nobody on a machine that sends none */
export function cleanBegins(state, name, now = Date.now()) {
  const first = readJsonS(cleanFile(state))?.first;
  return within(now, first, DAY) ? `removals begin ${iso(Date.parse(first) + DAY).slice(0, 16)}Z: norn clean --project ${name} lists them` : null;
}
/** the worktrees of archived lanes that hold work nobody else has, as the last pass found them: [{ path, lane, why }] (the digest) */
export const heldWork = state => (readJsonS(cleanFile(state))?.held ?? []).filter(h => fs.existsSync(h.path));

const SAYS = { goes: r => `would go: ${r.note}`, gone: r => `removed: ${r.note}`, stays: r => `stays: ${r.why}`, left: r => `not removed: ${r.why}` };
/** a row as a line | null (in use: nothing to look at; the end counts them) */
export const cleanLine = r => (r.inUse ? null : `${r.step}  ${r.path}  ${r.bytes === undefined ? '-' : human(r.bytes, r.more)}  ${SAYS[r.act](r)}`);
/** the pass's last lines: the sums, a step that failed, the limit. flags: the look's own, for the command that removes what it showed */
export function cleanEnd({ rows, errors, cut }, flags) {
  const of = act => rows.filter(r => r.act === act && !r.inUse), goes = sum(of('goes')), gone = sum(of('gone')), part = partly({ cut, errors }), used = rows.filter(r => r.inUse).length;
  const parts = [goes.n && `${part ? 'at least ' : ''}${goes.n} would go (${human(goes.bytes, goes.more || part)})`, gone.n && `${gone.n} removed (${human(gone.bytes, gone.more)})`, of('left').length && `${of('left').length} not removed`, of('stays').length && `${of('stays').length} stay${of('stays').length === 1 ? 's' : ''}`, used && `${used} in use`].filter(Boolean);
  return [parts.length ? `${parts.join(', ')}${goes.n ? `; norn clean ${flags} --apply --as owner removes ${goes.n === 1 ? 'it' : 'them'}` : ''}` : part ? 'nothing found so far' : 'nothing to clean up', ...errors.map(e => `failed: ${e}`), ...(cut ? [`stopped at the time limit in ${cut}: the next pass goes on`] : [])];
}

/** norn doctor's line for a project: the last pass, what went in 7 days, when the first removals begin, what git did not do, the folders that hold work */
export function cleanDoctorLines(p, now = Date.now()) {
  const last = readJsonS(cleanFile(p.state)), at = Date.parse(last?.at), days = withDefaults({ policy: p.policy || {} }).policy.clean.worktree_days;
  if (Number.isNaN(at)) return [{ level: 'ok', text: `${p.name}: clean-up: no pass yet (the tick starts it; norn clean --project ${p.name} looks)` }];
  const all = removals(p.state), wk = sum(all.filter(r => r.end === 'gone' && within(now, r.over, 7 * DAY))), held = heldWork(p.state).length;
  // a housekeeping that was cut begins at zero the next day, and nothing else says so; one without an end was killed with its pass. A run of the step after it that had nothing to do
  // ends it too; the ones that met its lock began before it was over
  const undone = [...new Map(all.filter(r => r.step === 'git').map(r => [r.path, r])).values()]
    .filter(r => (r.end ? r.end === 'left' : !within(now, r.ts, HOUSE_H * HOUR)) && !(Date.parse(r.over ?? r.ts) < Date.parse(last.ran?.git)));
  return [{ level: last.errors?.length || undone.length ? 'warn' : 'ok', text: [
    `${p.name}: clean-up: last pass ${iso(at).slice(0, 16)}Z${last.errors?.length ? `, failed: ${last.errors.join('; ')}` : ''}`, `${wk.n} removed in 7 days (${human(wk.bytes, wk.more)})`,
    cleanBegins(p.state, p.name, now), ...undone.map(r => `git's housekeeping failed in ${r.path}: ${r.why ?? `begun ${r.ts.slice(0, 16)}Z, and its pass was killed`}`), !(days > 0) && `finished lanes keep their worktrees (policy.clean.worktree_days ${days})`,
    held && `${held} worktree${held === 1 ? '' : 's'} of finished lanes ${held === 1 ? 'holds' : 'hold'} work that is nowhere else (norn clean --project ${p.name} names it)`,
  ].filter(Boolean).join('; ') }];
}
